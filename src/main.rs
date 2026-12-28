mod backtest;
mod domain;
mod indicators;
mod live_bot;
mod market_data;
mod strategies;

use axum::{
    extract::State,
    http::{header, StatusCode},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use backtest::{compare_all_strategies, run_backtest};
use domain::{RiskConfig, StrategyId, StrategyMeta, StrategyParams};
use live_bot::{spawn_live_bot_worker, LiveBotState, LiveFeedMode};
use market_data::{load_market_candles, step_simulated_tick, timeframe_to_seconds};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::Arc;
use strategies::strategy_catalog;
use tokio::sync::RwLock;
use tower_http::cors::CorsLayer;

const INDEX_HTML_EMBED: &str = include_str!("../static/index.html");
const STYLES_CSS_EMBED: &str = include_str!("../static/styles.css");
const APP_JS_EMBED: &str = include_str!("../static/app.js");

#[derive(Clone)]
struct AppState {
    http_client: reqwest::Client,
    live_bot: Arc<RwLock<LiveBotState>>,
}

#[derive(Serialize)]
struct SymbolOption {
    symbol: &'static str,
    name: &'static str,
    kind: &'static str,
}

#[derive(Serialize)]
struct CatalogResponse {
    strategies: Vec<StrategyMeta>,
    default_params: StrategyParams,
    default_risk: RiskConfig,
    symbols: Vec<SymbolOption>,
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
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "oxide_quant=info".into()),
        )
        .init();

    let http_client = reqwest::Client::builder()
        .user_agent("OxideQuant-Rust-Engine/0.1")
        .build()
        .expect("Failed to build HTTP client");

    tracing::info!("Initializing OxideQuant live paper-trading engine...");
    let initial_bot = LiveBotState::initialize(&http_client).await;
    let live_bot = Arc::new(RwLock::new(initial_bot));
    spawn_live_bot_worker(Arc::clone(&live_bot), http_client.clone());

    let app_state = AppState {
        http_client,
        live_bot,
    };

    let app = Router::new()
        .route("/", get(serve_index))
        .route("/styles.css", get(serve_css))
        .route("/app.js", get(serve_js))
        .route("/api/catalog", get(api_catalog))
        .route("/api/backtest", post(api_backtest))
        .route("/api/compare", post(api_compare))
        .route("/api/live/status", get(api_live_status))
        .route("/api/live/control", post(api_live_control))
        .layer(CorsLayer::permissive())
        .with_state(app_state);

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3030);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));

    tracing::info!("🚀 OxideQuant Terminal running at http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app).await.expect("Server error");
}

async fn serve_index() -> Html<String> {
    let html = tokio::fs::read_to_string("static/index.html")
        .await
        .unwrap_or_else(|_| INDEX_HTML_EMBED.to_string());
    Html(html)
}

async fn serve_css() -> Response {
    let css = tokio::fs::read_to_string("static/styles.css")
        .await
        .unwrap_or_else(|_| STYLES_CSS_EMBED.to_string());
    ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], css).into_response()
}

async fn serve_js() -> Response {
    let js = tokio::fs::read_to_string("static/app.js")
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

async fn api_catalog() -> Json<CatalogResponse> {
    Json(CatalogResponse {
        strategies: strategy_catalog(),
        default_params: StrategyParams::default(),
        default_risk: RiskConfig::default(),
        symbols: vec![
            SymbolOption {
                symbol: "BTC-USD",
                name: "Bitcoin / USD",
                kind: "Live Exchange",
            },
            SymbolOption {
                symbol: "ETH-USD",
                name: "Ethereum / USD",
                kind: "Live Exchange",
            },
            SymbolOption {
                symbol: "SOL-USD",
                name: "Solana / USD",
                kind: "Live Exchange",
            },
            SymbolOption {
                symbol: "QUANT-MULTI",
                name: "Markov Multi-Regime Benchmark",
                kind: "Synthetic Sim",
            },
            SymbolOption {
                symbol: "QUANT-TREND",
                name: "Momentum & Pullback Benchmark",
                kind: "Synthetic Sim",
            },
            SymbolOption {
                symbol: "QUANT-RANGE",
                name: "Mean-Reverting Range Benchmark",
                kind: "Synthetic Sim",
            },
        ],
    })
}

async fn api_backtest(
    State(state): State<AppState>,
    Json(req): Json<BacktestRequest>,
) -> Json<domain::BacktestResult> {
    let dataset = load_market_candles(
        &state.http_client,
        &req.symbol,
        &req.timeframe,
        req.limit,
        req.seed,
    )
    .await;

    let result = run_backtest(
        &dataset.symbol,
        &dataset.timeframe,
        &dataset.source,
        &dataset.candles,
        req.strategy_id,
        &req.params,
        &req.risk,
    );
    Json(result)
}

async fn api_compare(
    State(state): State<AppState>,
    Json(req): Json<CompareRequest>,
) -> Json<domain::StrategyComparisonResult> {
    let dataset = load_market_candles(
        &state.http_client,
        &req.symbol,
        &req.timeframe,
        req.limit,
        req.seed,
    )
    .await;

    let result = compare_all_strategies(
        &dataset.symbol,
        &dataset.timeframe,
        &dataset.source,
        &dataset.candles,
        &req.params,
        &req.risk,
    );
    Json(result)
}

async fn api_live_status(State(state): State<AppState>) -> Json<live_bot::LiveBotSnapshot> {
    let guard = state.live_bot.read().await;
    Json(guard.snapshot())
}

async fn api_live_control(
    State(state): State<AppState>,
    Json(req): Json<LiveControlRequest>,
) -> Result<Json<live_bot::LiveBotSnapshot>, (StatusCode, String)> {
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
            let strat_name = guard.strategy_id.display_name();
            let sym = guard.symbol.clone();
            guard.push_log(
                "info",
                format!("Live execution loop STARTED ({} on {})", strat_name, sym),
            );
        }
        "pause" => {
            guard.running = false;
            guard.push_log("info", "Live execution loop PAUSED".to_string());
        }
        "step" => {
            let tf_secs = timeframe_to_seconds(&guard.timeframe);
            if let Some(last) = guard.candles.last().copied() {
                let next_c = step_simulated_tick(&last, true, tf_secs);
                guard.subticks_in_bar = 0;
                guard.process_incoming_candle(next_c, true);
            }
        }
        "flatten" => {
            if !guard.flatten_position() {
                guard.push_log("info", "Flatten requested — no open position".to_string());
            }
        }
        "reset" => {
            let was_running = guard.running;
            guard.running = false;
            guard
                .reset_session(
                    &state.http_client,
                    req.symbol,
                    req.timeframe,
                    req.strategy_id,
                    req.feed_mode,
                )
                .await;
            guard.running = was_running;
        }
        "configure" => {
            // If symbol or timeframe changed, reload market series cleanly
            let symbol_changed = req
                .symbol
                .as_ref()
                .map(|s| !s.eq_ignore_ascii_case(&guard.symbol))
                .unwrap_or(false);
            let tf_changed = req
                .timeframe
                .as_ref()
                .map(|t| t != &guard.timeframe)
                .unwrap_or(false);

            if symbol_changed || tf_changed {
                let was_running = guard.running;
                guard.running = false;
                guard
                    .reset_session(
                        &state.http_client,
                        req.symbol,
                        req.timeframe,
                        req.strategy_id,
                        req.feed_mode,
                    )
                    .await;
                guard.running = was_running;
            }
        }
        other => {
            return Err((
                StatusCode::BAD_REQUEST,
                format!("Unknown control action: {}", other),
            ));
        }
    }

    Ok(Json(guard.snapshot()))
}
