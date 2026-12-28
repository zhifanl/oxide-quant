mod exchange;

use axum::{
    extract::State,
    http::{header, StatusCode},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use exchange::{fetch_live_spot_price, load_market_candles};
use oxide_core::{
    backtest::{compare_all_strategies, run_backtest},
    broker::{LiveBotSnapshot, PaperBroker},
    domain::{
        BacktestResult, CatalogResponse, LiveFeedMode, RiskConfig, StrategyComparisonResult,
        StrategyId, StrategyParams,
    },
    strategies::default_catalog,
    synthetic::default_seed_for,
};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::RwLock;
use tokio::time::{sleep, Duration};
use tower_http::cors::CorsLayer;

const INDEX_HTML_EMBED: &str = include_str!("../../../web/index.html");
const STYLES_CSS_EMBED: &str = include_str!("../../../web/styles.css");
const APP_JS_EMBED: &str = include_str!("../../../web/app.js");

#[derive(Clone)]
struct AppState {
    http_client: reqwest::Client,
    live_bot: Arc<RwLock<PaperBroker>>,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    engine: &'static str,
    version: &'static str,
}

#[derive(Deserialize)]
struct BacktestRequest {
    #[serde(default = "default_symbol")]
    symbol: String,
    #[serde(default = "default_timeframe")]
    timeframe: String,
    #[serde(default = "default_limit")]
    limit: usize,
    seed: Option<u64>,
    #[serde(default = "default_strategy")]
    strategy_id: StrategyId,
    #[serde(default)]
    params: StrategyParams,
    #[serde(default)]
    risk: RiskConfig,
}

#[derive(Deserialize)]
struct CompareRequest {
    #[serde(default = "default_symbol")]
    symbol: String,
    #[serde(default = "default_timeframe")]
    timeframe: String,
    #[serde(default = "default_limit")]
    limit: usize,
    seed: Option<u64>,
    #[serde(default)]
    params: StrategyParams,
    #[serde(default)]
    risk: RiskConfig,
}

#[derive(Deserialize)]
struct LiveControlRequest {
    action: String,
    symbol: Option<String>,
    timeframe: Option<String>,
    strategy_id: Option<StrategyId>,
    feed_mode: Option<LiveFeedMode>,
    speed_multiplier: Option<u32>,
    params: Option<StrategyParams>,
    risk: Option<RiskConfig>,
}

fn default_symbol() -> String {
    "BTC-USD".to_string()
}
fn default_timeframe() -> String {
    "1h".to_string()
}
fn default_limit() -> usize {
    360
}
fn default_strategy() -> StrategyId {
    StrategyId::RegimeEnsemble
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let http_client = reqwest::Client::builder()
        .user_agent("OxideQuant-Rust-Engine/0.2")
        .build()
        .expect("Failed to build HTTP client");

    if args.iter().any(|a| a == "--cli") {
        run_headless_cli(&http_client, &args).await;
        return;
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "oxide_quant=info,oxide_server=info".into()),
        )
        .init();

    tracing::info!("Initializing OxideQuant v0.2 paper-trading broker...");
    let init_ds = load_market_candles(&http_client, "BTC-USD", "1h", 180, None).await;
    let broker = PaperBroker::new(
        init_ds.symbol,
        init_ds.timeframe,
        init_ds.source,
        init_ds.candles,
        StrategyId::RegimeEnsemble,
        StrategyParams::default(),
        RiskConfig::default(),
        default_seed_for("BTC-USD", "1h"),
    );
    let live_bot = Arc::new(RwLock::new(broker));
    spawn_live_worker(Arc::clone(&live_bot), http_client.clone());

    let app_state = AppState {
        http_client,
        live_bot,
    };

    let app = Router::new()
        .route("/", get(serve_index))
        .route("/styles.css", get(serve_css))
        .route("/app.js", get(serve_js))
        .route("/api/health", get(api_health))
        .route("/api/catalog", get(api_catalog))
        .route("/api/backtest", post(api_backtest))
        .route("/api/compare", post(api_compare))
        .route("/api/live/status", get(api_live_status))
        .route("/api/live/control", post(api_live_control))
        .layer(CorsLayer::permissive())
        .with_state(app_state);

    let env_port = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok());
    let port = env_port.unwrap_or(3030);
    let bind_ip = if std::env::var("HOST").as_deref() == Ok("0.0.0.0") || env_port.is_some() {
        [0, 0, 0, 0]
    } else {
        [127, 0, 0, 1]
    };
    let addr = SocketAddr::from((bind_ip, port));

    tracing::info!("🚀 OxideQuant Terminal running at http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app).await.expect("Server error");
}

async fn run_headless_cli(client: &reqwest::Client, args: &[String]) {
    let symbol = flag_value(args, "--symbol").unwrap_or_else(|| "QUANT-MULTI".to_string());
    let timeframe = flag_value(args, "--timeframe").unwrap_or_else(|| "1h".to_string());
    let limit: usize = flag_value(args, "--limit")
        .and_then(|v| v.parse().ok())
        .unwrap_or(400);

    let ds = load_market_candles(client, &symbol, &timeframe, limit, Some(42)).await;
    let params = StrategyParams::default();
    let risk = RiskConfig::default();
    let cmp = compare_all_strategies(
        &ds.symbol,
        &ds.timeframe,
        &ds.source,
        &ds.candles,
        &params,
        &risk,
    );

    println!("==========================================================================================");
    println!(
        " OXIDEQUANT v{} — HEADLESS QUANTITATIVE RESEARCH REPORT",
        env!("CARGO_PKG_VERSION")
    );
    println!(
        " Market: {} ({}) | Bars: {} | Source: {}",
        cmp.symbol,
        cmp.timeframe,
        ds.candles.len(),
        cmp.data_source
    );
    println!(
        " Buy & Hold Benchmark: {:+.2}% | Capital: ${:.0} | Friction: {:.0}+{:.0} bps",
        cmp.benchmark_return_pct, risk.initial_capital, risk.fee_bps, risk.slippage_bps
    );
    println!("==========================================================================================");
    println!(
        "{:<4} {:<27} {:>10} {:>9} {:>8} {:>9} {:>9} {:>8}",
        "Rank", "Strategy", "Net Ret", "Sharpe", "Max DD", "WinRate", "OOS Shp", "Trades"
    );
    println!("------------------------------------------------------------------------------------------");
    for (idx, e) in cmp.entries.iter().enumerate() {
        println!(
            "#{:<3} {:<27} {:>+9.2}% {:>9.2} {:>7.2}% {:>8.1}% {:>9.2} {:>8}",
            idx + 1,
            e.strategy_name,
            e.metrics.total_return_pct,
            e.metrics.sharpe_ratio,
            e.metrics.max_drawdown_pct,
            e.metrics.win_rate_pct,
            e.oos_sharpe,
            e.metrics.total_trades
        );
    }
    println!("==========================================================================================");
}

fn flag_value(args: &[String], flag: &str) -> Option<String> {
    args.windows(2).find(|w| w[0] == flag).map(|w| w[1].clone())
}

fn spawn_live_worker(state: Arc<RwLock<PaperBroker>>, client: reqwest::Client) {
    tokio::spawn(async move {
        loop {
            let (running, feed_mode, speed, symbol) = {
                let guard = state.read().await;
                (
                    guard.running,
                    guard.feed_mode,
                    guard.speed_multiplier.clamp(1, 20),
                    guard.symbol.clone(),
                )
            };

            if !running {
                sleep(Duration::from_millis(250)).await;
                continue;
            }

            match feed_mode {
                LiveFeedMode::SimulatedAccel => {
                    let delay_ms = (1200 / speed as u64).max(80);
                    sleep(Duration::from_millis(delay_ms)).await;
                    let mut guard = state.write().await;
                    if guard.running {
                        guard.step_simulated(false);
                    }
                }
                LiveFeedMode::CoinbaseLive => {
                    sleep(Duration::from_millis(2000)).await;
                    let spot = fetch_live_spot_price(&client, &symbol).await;
                    let mut guard = state.write().await;
                    if !guard.running {
                        continue;
                    }
                    match spot {
                        Ok(price) => {
                            guard.ingest_live_spot_tick(price, chrono::Utc::now().timestamp());
                        }
                        Err(_) => {
                            guard.step_simulated(false);
                        }
                    }
                }
            }
        }
    });
}

async fn serve_index() -> Html<String> {
    let html = tokio::fs::read_to_string("web/index.html")
        .await
        .unwrap_or_else(|_| INDEX_HTML_EMBED.to_string());
    Html(html)
}

async fn serve_css() -> Response {
    let css = tokio::fs::read_to_string("web/styles.css")
        .await
        .unwrap_or_else(|_| STYLES_CSS_EMBED.to_string());
    ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], css).into_response()
}

async fn serve_js() -> Response {
    let js = tokio::fs::read_to_string("web/app.js")
        .await
        .unwrap_or_else(|_| APP_JS_EMBED.to_string());
    (
        [(
            header::CONTENT_TYPE,
            "application/javascript; charset=utf-8",
        )],
        js,
    )
        .into_response()
}

async fn api_health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        engine: "oxide-server-native",
        version: env!("CARGO_PKG_VERSION"),
    })
}

async fn api_catalog() -> Json<CatalogResponse> {
    Json(default_catalog())
}

async fn api_backtest(
    State(state): State<AppState>,
    Json(req): Json<BacktestRequest>,
) -> Json<BacktestResult> {
    let dataset = load_market_candles(
        &state.http_client,
        &req.symbol,
        &req.timeframe,
        req.limit,
        req.seed,
    )
    .await;

    Json(run_backtest(
        &dataset.symbol,
        &dataset.timeframe,
        &dataset.source,
        &dataset.candles,
        req.strategy_id,
        &req.params,
        &req.risk,
    ))
}

async fn api_compare(
    State(state): State<AppState>,
    Json(req): Json<CompareRequest>,
) -> Json<StrategyComparisonResult> {
    let dataset = load_market_candles(
        &state.http_client,
        &req.symbol,
        &req.timeframe,
        req.limit,
        req.seed,
    )
    .await;

    Json(compare_all_strategies(
        &dataset.symbol,
        &dataset.timeframe,
        &dataset.source,
        &dataset.candles,
        &req.params,
        &req.risk,
    ))
}

async fn api_live_status(State(state): State<AppState>) -> Json<LiveBotSnapshot> {
    let guard = state.live_bot.read().await;
    Json(guard.snapshot())
}

async fn api_live_control(
    State(state): State<AppState>,
    Json(req): Json<LiveControlRequest>,
) -> Result<Json<LiveBotSnapshot>, (StatusCode, String)> {
    // Pre-fetch dataset outside write lock if symbol/timeframe reset is requested
    let needs_reload = match req.action.as_str() {
        "reset" => true,
        "configure" => {
            let guard = state.live_bot.read().await;
            let sym_changed = req
                .symbol
                .as_ref()
                .map(|s| !s.eq_ignore_ascii_case(&guard.symbol))
                .unwrap_or(false);
            let tf_changed = req
                .timeframe
                .as_ref()
                .map(|t| t != &guard.timeframe)
                .unwrap_or(false);
            sym_changed || tf_changed
        }
        _ => false,
    };

    let reloaded_ds = if needs_reload {
        let (target_sym, target_tf) = {
            let guard = state.live_bot.read().await;
            (
                req.symbol
                    .clone()
                    .unwrap_or_else(|| guard.symbol.clone())
                    .to_uppercase(),
                req.timeframe
                    .clone()
                    .unwrap_or_else(|| guard.timeframe.clone()),
            )
        };
        Some(load_market_candles(&state.http_client, &target_sym, &target_tf, 180, None).await)
    } else {
        None
    };

    let mut guard = state.live_bot.write().await;

    if let Some(params) = req.params {
        guard.params = params;
    }
    if let Some(risk) = req.risk {
        guard.risk = risk;
    }
    if let Some(speed) = req.speed_multiplier {
        guard.speed_multiplier = speed.clamp(1, 20);
    }
    if let Some(fm) = req.feed_mode {
        guard.feed_mode = fm;
    }
    if let Some(st) = req.strategy_id {
        if guard.strategy_id != st {
            guard.strategy_id = st;
            guard.push_log(
                "info",
                format!("Switched active live strategy to {}", st.display_name()),
            );
        }
    }

    match req.action.as_str() {
        "start" => {
            guard.running = true;
            let msg = format!(
                "Live execution loop STARTED ({} on {})",
                guard.strategy_id.display_name(),
                guard.symbol
            );
            guard.push_log("info", msg);
        }
        "pause" => {
            guard.running = false;
            guard.push_log("info", "Live execution loop PAUSED".to_string());
        }
        "step" => {
            guard.step_simulated(true);
        }
        "flatten" => {
            if !guard.flatten_position() {
                guard.push_log("info", "Flatten requested — no open position".to_string());
            }
        }
        "reset" | "configure" => {
            if let Some(ds) = reloaded_ds {
                guard.reload_market(ds.symbol, ds.timeframe, ds.source, ds.candles);
            }
        }
        other => {
            return Err((
                StatusCode::BAD_REQUEST,
                format!("Unknown control action: {other}"),
            ));
        }
    }

    Ok(Json(guard.snapshot()))
}
