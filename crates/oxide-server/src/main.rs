mod market_provider;

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use market_provider::{
    fetch_fundamental_snapshot, fetch_live_spot_price, fetch_live_universe, fetch_ticker_news,
    load_market_candles,
};
use oxide_core::{
    backtest::{compare_all_strategies, run_backtest},
    broker::{LiveBotSnapshot, PaperBroker},
    catalog::default_catalog,
    investor_hub::{
        build_investor_dossier_with_source, evaluate_portfolio_disciplines, InvestorDossierReport,
        PortfolioDisciplineVerdict,
    },
    optimizer::{
        run_walk_forward_optimization, OptimizationObjective, WalkForwardOptimizationReport,
    },
    portfolio::{
        run_multi_asset_portfolio_with_options, AssetSeriesInput, PortfolioAllocationMode,
        PortfolioBacktestReport, RebalanceCadence,
    },
    screener::{run_multi_factor_screener, ScreenerReport},
    stress_scenarios::default_seed_for,
    types::{
        BacktestResult, Candle, CatalogResponse, EngineValidationReport, ExecutionRiskConfig,
        LiveFeedMode, OpenPosition, StrategyComparisonResult, StrategyId, StrategyParameters,
        TradeRecord,
    },
    validation::run_engine_validation_suite,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::RwLock;
use tokio::task::JoinSet;
use tokio::time::{sleep, Duration};
use tower_http::cors::CorsLayer;

const INDEX_HTML_EMBED: &str = include_str!("../../../web/index.html");
const STYLES_CSS_EMBED: &str = include_str!("../../../web/styles.css");
const LWC_JS_EMBED: &str =
    include_str!("../../../web/vendor/lightweight-charts.standalone.production.js");
const SUPABASE_JS_EMBED: &str = include_str!("../../../web/vendor/supabase.min.js");
const MANIFEST_JSON_EMBED: &str = include_str!("../../../web/site.webmanifest");
const FAVICON_PNG_EMBED: &[u8] = include_bytes!("../../../web/favicon.png");
const APPLE_ICON_PNG_EMBED: &[u8] = include_bytes!("../../../web/apple-touch-icon.png");
const LOGO_64_PNG_EMBED: &[u8] = include_bytes!("../../../web/assets/logo-64.png");
const LOGO_128_PNG_EMBED: &[u8] = include_bytes!("../../../web/assets/logo-128.png");
const LOGO_512_PNG_EMBED: &[u8] = include_bytes!("../../../web/assets/logo-512.png");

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
    #[serde(default)]
    symbol: String,
    #[serde(default = "default_timeframe")]
    timeframe: String,
    #[serde(default = "default_limit")]
    limit: usize,
    seed: Option<u64>,
    twelve_data_key: Option<String>,
    custom_candles: Option<Vec<Candle>>,
    custom_source: Option<String>,
    #[serde(default = "default_strategy")]
    strategy_id: StrategyId,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
}

#[derive(Deserialize)]
struct CompareRequest {
    #[serde(default)]
    symbol: String,
    #[serde(default = "default_timeframe")]
    timeframe: String,
    #[serde(default = "default_limit")]
    limit: usize,
    seed: Option<u64>,
    twelve_data_key: Option<String>,
    custom_candles: Option<Vec<Candle>>,
    custom_source: Option<String>,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
}

#[derive(Deserialize)]
struct OptimizeRequest {
    #[serde(default)]
    symbol: String,
    #[serde(default = "default_timeframe")]
    timeframe: String,
    #[serde(default = "default_limit")]
    limit: usize,
    twelve_data_key: Option<String>,
    custom_candles: Option<Vec<Candle>>,
    #[serde(default = "default_strategy")]
    strategy_id: StrategyId,
    #[serde(default = "default_objective")]
    objective: OptimizationObjective,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
}

#[derive(Deserialize)]
struct PortfolioRequest {
    symbols: Vec<String>,
    #[serde(default = "default_limit")]
    limit: usize,
    twelve_data_key: Option<String>,
    #[serde(default = "default_alloc_mode")]
    allocation_mode: PortfolioAllocationMode,
    #[serde(default)]
    rebalance_cadence: RebalanceCadence,
    custom_weights: Option<HashMap<String, f64>>,
    #[serde(default = "default_strategy")]
    strategy_id: StrategyId,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
}

#[derive(Deserialize)]
struct ScreenerRequest {
    symbols: Option<Vec<String>>,
    twelve_data_key: Option<String>,
    #[serde(default = "default_strategy")]
    strategy_id: StrategyId,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
}

#[derive(Deserialize)]
struct InvestorDossierRequest {
    #[serde(default)]
    symbol: String,
    #[serde(default = "default_limit")]
    limit: usize,
    twelve_data_key: Option<String>,
    custom_candles: Option<Vec<Candle>>,
    custom_source: Option<String>,
}

#[derive(Deserialize)]
struct PortfolioDisciplinesRequest {
    symbols: Vec<String>,
    #[serde(default)]
    portfolio_vol_pct: f64,
    #[serde(default)]
    portfolio_sharpe: f64,
    #[serde(default)]
    diversification_benefit_pct: f64,
}

#[derive(Deserialize)]
struct LiveControlRequest {
    action: String,
    symbol: Option<String>,
    timeframe: Option<String>,
    strategy_id: Option<StrategyId>,
    feed_mode: Option<LiveFeedMode>,
    speed_multiplier: Option<u32>,
    twelve_data_key: Option<String>,
    params: Option<StrategyParameters>,
    risk: Option<ExecutionRiskConfig>,
    cloud_cash: Option<f64>,
    cloud_open_position: Option<OpenPosition>,
    cloud_trades: Option<Vec<TradeRecord>>,
}

fn default_timeframe() -> String {
    "1d".to_string()
}
fn default_limit() -> usize {
    400
}
fn default_strategy() -> StrategyId {
    StrategyId::RegimeEnsemble
}
fn default_objective() -> OptimizationObjective {
    OptimizationObjective::SharpeRatio
}
fn default_alloc_mode() -> PortfolioAllocationMode {
    PortfolioAllocationMode::InverseVolatility
}

async fn resolve_symbol_or_live_default(client: &reqwest::Client, requested: &str) -> String {
    let trimmed = requested.trim().to_uppercase();
    if !trimmed.is_empty() {
        return trimmed;
    }
    let universe = fetch_live_universe(client).await;
    universe
        .default_watchlist
        .first()
        .cloned()
        .or_else(|| universe.instruments.first().map(|i| i.symbol.clone()))
        .unwrap_or_else(|| "STRESS-REGIME".to_string())
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let http_client = reqwest::Client::builder()
        .user_agent("OxideQuant-Rust-Engine/4.1")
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

    tracing::info!("Running 8-point quantitative engine validation audit...");
    let audit = run_engine_validation_suite();
    tracing::info!(
        "Engine audit passed: {}/{} industry-standard checks",
        audit.passed_count,
        audit.total_checks
    );

    let live_universe = fetch_live_universe(&http_client).await;
    let init_symbol = live_universe
        .instruments
        .iter()
        .find(|i| i.symbol.ends_with("-USD"))
        .or_else(|| live_universe.instruments.first())
        .map(|i| i.symbol.clone())
        .unwrap_or_else(|| "STRESS-REGIME".to_string());

    let init_ds = load_market_candles(&http_client, &init_symbol, "1h", 200, None, None).await;
    let broker = PaperBroker::new(
        init_ds.symbol,
        init_ds.timeframe,
        init_ds.source,
        init_ds.candles,
        StrategyId::RegimeEnsemble,
        StrategyParameters::default(),
        ExecutionRiskConfig::default(),
        default_seed_for(&init_symbol, "1h"),
    );
    let live_bot = Arc::new(RwLock::new(broker));
    spawn_live_worker(Arc::clone(&live_bot), http_client.clone());

    let app_state = AppState {
        http_client,
        live_bot,
    };

    let app = Router::new()
        // Multi-Page SPA Routes (Investor Hub, Live Institutional 13F Hub, Advanced Mode & Pure Quant Lab)
        .route("/", get(serve_index))
        .route("/investor", get(serve_index))
        .route("/investor/:symbol", get(serve_index))
        .route("/masters", get(serve_index))
        .route("/institutions", get(serve_index))
        .route("/ideas", get(serve_index))
        .route("/screener", get(serve_index))
        .route("/terminal", get(serve_index))
        .route("/terminal/:symbol", get(serve_index))
        .route("/portfolio", get(serve_index))
        .route("/research", get(serve_index))
        .route("/broker", get(serve_index))
        .route("/workspace", get(serve_index))
        .route("/audit", get(serve_index))
        .route("/auth", get(serve_index))
        // Static Assets, Modular ES Sources & Vendored Bundles
        .route("/styles.css", get(serve_css))
        .route("/src/*path", get(serve_src_module))
        .route("/favicon.png", get(serve_favicon_png))
        .route("/favicon.ico", get(serve_favicon_png))
        .route("/apple-touch-icon.png", get(serve_apple_icon_png))
        .route("/site.webmanifest", get(serve_manifest_json))
        .route("/assets/logo-64.png", get(serve_logo_64_png))
        .route("/assets/logo-128.png", get(serve_logo_128_png))
        .route("/assets/logo-512.png", get(serve_logo_512_png))
        .route(
            "/vendor/lightweight-charts.standalone.production.js",
            get(serve_lwc_js),
        )
        .route("/vendor/supabase.min.js", get(serve_supabase_js))
        // Live Quantitative & Dossier JSON APIs (Zero Hardcoded Securities or Institutions)
        .route("/api/health", get(api_health))
        .route("/api/catalog", get(api_catalog))
        .route(
            "/api/disciplines/portfolio",
            post(api_portfolio_disciplines),
        )
        .route("/api/masters/portfolio", post(api_portfolio_disciplines))
        .route("/api/investor/dossier", post(api_investor_dossier))
        .route("/api/validate", get(api_validate))
        .route("/api/backtest", post(api_backtest))
        .route("/api/compare", post(api_compare))
        .route("/api/optimize", post(api_optimize))
        .route("/api/portfolio", post(api_portfolio))
        .route("/api/screener", post(api_screener))
        .route("/api/live/status", get(api_live_status))
        .route("/api/live/control", post(api_live_control))
        .fallback(get(serve_index))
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

    tracing::info!("OxideQuant Live Terminal running at http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app).await.expect("Server error");
}

async fn run_headless_cli(client: &reqwest::Client, args: &[String]) {
    let raw_sym = flag_value(args, "--symbol").unwrap_or_default();
    let symbol = resolve_symbol_or_live_default(client, &raw_sym).await;
    let timeframe = flag_value(args, "--timeframe").unwrap_or_else(|| "1d".to_string());
    let limit: usize = flag_value(args, "--limit")
        .and_then(|v| v.parse().ok())
        .unwrap_or(400);

    let audit = run_engine_validation_suite();
    let ds = load_market_candles(client, &symbol, &timeframe, limit, Some(42), None).await;
    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();
    let cmp = compare_all_strategies(
        &ds.symbol,
        &ds.timeframe,
        &ds.source,
        &ds.candles,
        &params,
        &risk,
    );

    println!("==================================================================================================");
    println!(
        " OXIDEQUANT v{} — LIVE QUANTITATIVE RESEARCH REPORT",
        env!("CARGO_PKG_VERSION")
    );
    println!(
        " Validation Suite: {}/{} PASSED | Execution: T+1 Next-Bar Open + Spread & Sqrt Volume Impact",
        audit.passed_count, audit.total_checks
    );
    println!(
        " Market: {} ({}) | Bars: {} | Source: {}",
        cmp.symbol,
        cmp.timeframe,
        ds.candles.len(),
        cmp.data_source
    );
    println!(
        " Buy & Hold Benchmark: {:+.2}% | Capital: ${:.0} | Rf: {:.1}% | Fee+Spread: {:.1}+{:.1} bps",
        cmp.benchmark_return_pct,
        risk.initial_capital,
        risk.risk_free_rate_pct,
        risk.commission_bps,
        risk.spread_bps
    );
    println!("==================================================================================================");
    println!(
        "{:<4} {:<27} {:>9} {:>8} {:>8} {:>8} {:>8} {:>8} {:>7}",
        "Rank", "Strategy", "Net Ret", "Sharpe", "DSR%", "Max DD", "WinRate", "OOS Shp", "Trades"
    );
    println!("--------------------------------------------------------------------------------------------------");
    for (idx, e) in cmp.entries.iter().enumerate() {
        println!(
            "#{:<3} {:<27} {:>+8.2}% {:>8.2} {:>7.1}% {:>7.2}% {:>7.1}% {:>8.2} {:>7}",
            idx + 1,
            e.strategy_name,
            e.metrics.total_return_pct,
            e.metrics.sharpe_ratio,
            e.metrics.deflated_sharpe_pct,
            e.metrics.max_drawdown_pct,
            e.metrics.win_rate_pct,
            e.oos_sharpe,
            e.metrics.total_trades
        );
    }
    println!("==================================================================================================");

    if !audit.all_passed {
        std::process::exit(1);
    }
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
                LiveFeedMode::SimulatedTicks => {
                    let delay_ms = (1200 / speed as u64).max(80);
                    sleep(Duration::from_millis(delay_ms)).await;
                    let mut guard = state.write().await;
                    if guard.running {
                        guard.step_simulated(false);
                    }
                }
                LiveFeedMode::LiveExchangeQuote => {
                    sleep(Duration::from_millis(2500)).await;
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
    let raw = tokio::fs::read_to_string("web/index.html")
        .await
        .unwrap_or_else(|_| INDEX_HTML_EMBED.to_string());
    let html = if raw.contains("<base ") {
        raw
    } else {
        raw.replacen("<head>", "<head>\n  <base href=\"/\" />", 1)
    };
    Html(html)
}

async fn serve_css() -> Response {
    let css = tokio::fs::read_to_string("web/styles.css")
        .await
        .unwrap_or_else(|_| STYLES_CSS_EMBED.to_string());
    ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], css).into_response()
}

fn embedded_src_module(rel: &str) -> Option<&'static str> {
    match rel {
        "main.js" => Some(include_str!("../../../web/src/main.js")),
        "router.js" => Some(include_str!("../../../web/src/router.js")),
        "store.js" => Some(include_str!("../../../web/src/store.js")),
        "utils/format.js" => Some(include_str!("../../../web/src/utils/format.js")),
        "services/liveIntel.js" => Some(include_str!("../../../web/src/services/liveIntel.js")),
        "services/engine.js" => Some(include_str!("../../../web/src/services/engine.js")),
        "services/cloudSync.js" => Some(include_str!("../../../web/src/services/cloudSync.js")),
        "charts/theme.js" => Some(include_str!("../../../web/src/charts/theme.js")),
        "charts/gestures.js" => Some(include_str!("../../../web/src/charts/gestures.js")),
        "charts/canvases.js" => Some(include_str!("../../../web/src/charts/canvases.js")),
        "charts/terminalCharts.js" => {
            Some(include_str!("../../../web/src/charts/terminalCharts.js"))
        }
        "components/shell.js" => Some(include_str!("../../../web/src/components/shell.js")),
        "components/commandModal.js" => {
            Some(include_str!("../../../web/src/components/commandModal.js"))
        }
        "components/parameterRail.js" => {
            Some(include_str!("../../../web/src/components/parameterRail.js"))
        }
        "pages/investorPage.js" => Some(include_str!("../../../web/src/pages/investorPage.js")),
        "pages/institutionsPage.js" => {
            Some(include_str!("../../../web/src/pages/institutionsPage.js"))
        }
        "pages/ideasPage.js" => Some(include_str!("../../../web/src/pages/ideasPage.js")),
        "pages/screenerPage.js" => Some(include_str!("../../../web/src/pages/screenerPage.js")),
        "pages/portfolioPage.js" => Some(include_str!("../../../web/src/pages/portfolioPage.js")),
        "pages/terminalPage.js" => Some(include_str!("../../../web/src/pages/terminalPage.js")),
        "pages/researchPage.js" => Some(include_str!("../../../web/src/pages/researchPage.js")),
        "pages/brokerPage.js" => Some(include_str!("../../../web/src/pages/brokerPage.js")),
        "pages/workspacePage.js" => Some(include_str!("../../../web/src/pages/workspacePage.js")),
        "pages/auditPage.js" => Some(include_str!("../../../web/src/pages/auditPage.js")),
        "pages/authPage.js" => Some(include_str!("../../../web/src/pages/authPage.js")),
        _ => None,
    }
}

async fn serve_src_module(Path(path): Path<String>) -> Response {
    let clean = path.trim_start_matches('/');
    if clean.is_empty() || clean.contains("..") || !clean.ends_with(".js") {
        return (StatusCode::NOT_FOUND, "Module not found").into_response();
    }
    let disk_path = format!("web/src/{clean}");
    if let Ok(js) = tokio::fs::read_to_string(&disk_path).await {
        return (
            [(
                header::CONTENT_TYPE,
                "application/javascript; charset=utf-8",
            )],
            js,
        )
            .into_response();
    }
    if let Some(embedded) = embedded_src_module(clean) {
        return (
            [(
                header::CONTENT_TYPE,
                "application/javascript; charset=utf-8",
            )],
            embedded,
        )
            .into_response();
    }
    (StatusCode::NOT_FOUND, "Module not found").into_response()
}

async fn serve_lwc_js() -> Response {
    let js = tokio::fs::read_to_string("web/vendor/lightweight-charts.standalone.production.js")
        .await
        .unwrap_or_else(|_| LWC_JS_EMBED.to_string());
    (
        [(
            header::CONTENT_TYPE,
            "application/javascript; charset=utf-8",
        )],
        js,
    )
        .into_response()
}

async fn serve_supabase_js() -> Response {
    let js = tokio::fs::read_to_string("web/vendor/supabase.min.js")
        .await
        .unwrap_or_else(|_| SUPABASE_JS_EMBED.to_string());
    (
        [(
            header::CONTENT_TYPE,
            "application/javascript; charset=utf-8",
        )],
        js,
    )
        .into_response()
}

async fn serve_manifest_json() -> Response {
    let json = tokio::fs::read_to_string("web/site.webmanifest")
        .await
        .unwrap_or_else(|_| MANIFEST_JSON_EMBED.to_string());
    (
        [(
            header::CONTENT_TYPE,
            "application/manifest+json; charset=utf-8",
        )],
        json,
    )
        .into_response()
}

async fn serve_png_asset(disk_path: &str, embedded: &'static [u8]) -> Response {
    let bytes = tokio::fs::read(disk_path)
        .await
        .unwrap_or_else(|_| embedded.to_vec());
    ([(header::CONTENT_TYPE, "image/png")], bytes).into_response()
}

async fn serve_favicon_png() -> Response {
    serve_png_asset("web/favicon.png", FAVICON_PNG_EMBED).await
}

async fn serve_apple_icon_png() -> Response {
    serve_png_asset("web/apple-touch-icon.png", APPLE_ICON_PNG_EMBED).await
}

async fn serve_logo_64_png() -> Response {
    serve_png_asset("web/assets/logo-64.png", LOGO_64_PNG_EMBED).await
}

async fn serve_logo_128_png() -> Response {
    serve_png_asset("web/assets/logo-128.png", LOGO_128_PNG_EMBED).await
}

async fn serve_logo_512_png() -> Response {
    serve_png_asset("web/assets/logo-512.png", LOGO_512_PNG_EMBED).await
}

async fn api_health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        engine: "oxide-server-native",
        version: env!("CARGO_PKG_VERSION"),
    })
}

async fn api_catalog(State(state): State<AppState>) -> Json<CatalogResponse> {
    let mut cat = default_catalog();
    let live_universe = fetch_live_universe(&state.http_client).await;
    cat.instruments = live_universe.instruments;
    Json(cat)
}

async fn api_portfolio_disciplines(
    Json(req): Json<PortfolioDisciplinesRequest>,
) -> Json<Vec<PortfolioDisciplineVerdict>> {
    Json(evaluate_portfolio_disciplines(
        &req.symbols,
        req.portfolio_vol_pct,
        req.portfolio_sharpe,
        req.diversification_benefit_pct,
    ))
}

async fn api_investor_dossier(
    State(state): State<AppState>,
    Json(req): Json<InvestorDossierRequest>,
) -> Json<InvestorDossierReport> {
    let sym = resolve_symbol_or_live_default(&state.http_client, &req.symbol).await;
    let lim = req.limit.clamp(160, 650);

    if let Some(candles) = req.custom_candles.filter(|c| c.len() >= 30) {
        let fund = fetch_fundamental_snapshot(&state.http_client, &sym).await;
        let news = fetch_ticker_news(&state.http_client, &sym, fund.name.as_deref()).await;
        let src = req
            .custom_source
            .unwrap_or_else(|| "Imported OHLCV CSV".to_string());
        return Json(build_investor_dossier_with_source(
            &sym, &src, &candles, &fund, &news,
        ));
    }

    let (dataset, fund) = tokio::join!(
        load_market_candles(
            &state.http_client,
            &sym,
            "1d",
            lim,
            None,
            req.twelve_data_key.as_deref()
        ),
        fetch_fundamental_snapshot(&state.http_client, &sym),
    );
    let news = fetch_ticker_news(&state.http_client, &sym, fund.name.as_deref()).await;

    Json(build_investor_dossier_with_source(
        &dataset.symbol,
        &dataset.source,
        &dataset.candles,
        &fund,
        &news,
    ))
}

async fn api_validate() -> Json<EngineValidationReport> {
    Json(run_engine_validation_suite())
}

async fn api_backtest(
    State(state): State<AppState>,
    Json(req): Json<BacktestRequest>,
) -> Json<BacktestResult> {
    let sym = resolve_symbol_or_live_default(&state.http_client, &req.symbol).await;

    if let Some(candles) = req.custom_candles.filter(|c| c.len() >= 30) {
        let src = req
            .custom_source
            .unwrap_or_else(|| "Imported OHLCV CSV".to_string());
        return Json(run_backtest(
            &sym,
            &req.timeframe,
            &src,
            &candles,
            req.strategy_id,
            &req.params,
            &req.risk,
        ));
    }

    let dataset = load_market_candles(
        &state.http_client,
        &sym,
        &req.timeframe,
        req.limit,
        req.seed,
        req.twelve_data_key.as_deref(),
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
    let sym = resolve_symbol_or_live_default(&state.http_client, &req.symbol).await;

    if let Some(candles) = req.custom_candles.filter(|c| c.len() >= 30) {
        let src = req
            .custom_source
            .unwrap_or_else(|| "Imported OHLCV CSV".to_string());
        return Json(compare_all_strategies(
            &sym,
            &req.timeframe,
            &src,
            &candles,
            &req.params,
            &req.risk,
        ));
    }

    let dataset = load_market_candles(
        &state.http_client,
        &sym,
        &req.timeframe,
        req.limit,
        req.seed,
        req.twelve_data_key.as_deref(),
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

async fn api_optimize(
    State(state): State<AppState>,
    Json(req): Json<OptimizeRequest>,
) -> Json<WalkForwardOptimizationReport> {
    let sym = resolve_symbol_or_live_default(&state.http_client, &req.symbol).await;

    let candles = if let Some(c) = req.custom_candles.filter(|c| c.len() >= 50) {
        c
    } else {
        load_market_candles(
            &state.http_client,
            &sym,
            &req.timeframe,
            req.limit,
            None,
            req.twelve_data_key.as_deref(),
        )
        .await
        .candles
    };

    Json(run_walk_forward_optimization(
        &sym,
        &candles,
        req.strategy_id,
        &req.params,
        &req.risk,
        req.objective,
        3,
    ))
}

async fn api_portfolio(
    State(state): State<AppState>,
    Json(req): Json<PortfolioRequest>,
) -> Result<Json<PortfolioBacktestReport>, (StatusCode, String)> {
    let mut unique_syms: Vec<String> = Vec::new();
    for s in &req.symbols {
        let u = s.trim().to_uppercase();
        if !u.is_empty() && !unique_syms.contains(&u) {
            unique_syms.push(u);
        }
    }
    unique_syms.truncate(8);

    if unique_syms.len() < 2 {
        return Err((
            StatusCode::BAD_REQUEST,
            "Select at least 2 distinct symbols for a multi-asset portfolio.".to_string(),
        ));
    }

    let live_universe = fetch_live_universe(&state.http_client).await;
    let meta_map: HashMap<String, (String, String, String)> = live_universe
        .instruments
        .into_iter()
        .map(|i| (i.symbol, (i.name, i.universe, i.issuer_or_industry)))
        .collect();

    let mut set = JoinSet::new();
    for sym in unique_syms {
        let client = state.http_client.clone();
        let td_key = req.twelve_data_key.clone();
        let lim = req.limit.clamp(120, 750);
        let meta = meta_map.get(&sym).cloned();
        set.spawn(async move {
            let ds = load_market_candles(&client, &sym, "1d", lim, None, td_key.as_deref()).await;
            let (name, universe, issuer_or_industry) = match meta {
                Some((n, u, iss)) => (Some(n), Some(u), Some(iss)),
                None => {
                    let f = fetch_fundamental_snapshot(&client, &sym).await;
                    (f.name, f.exchange, f.security_subtype)
                }
            };
            AssetSeriesInput {
                symbol: ds.symbol,
                name,
                universe,
                issuer_or_industry,
                candles: ds.candles,
            }
        });
    }

    let mut assets = Vec::new();
    while let Some(Ok(item)) = set.join_next().await {
        assets.push(item);
    }
    assets.sort_by_key(|a| {
        req.symbols
            .iter()
            .position(|s| s.eq_ignore_ascii_case(&a.symbol))
            .unwrap_or(999)
    });

    let report = run_multi_asset_portfolio_with_options(
        &assets,
        req.allocation_mode,
        req.rebalance_cadence,
        req.custom_weights.as_ref(),
        req.strategy_id,
        &req.params,
        &req.risk,
    )
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    Ok(Json(report))
}

async fn api_screener(
    State(state): State<AppState>,
    Json(req): Json<ScreenerRequest>,
) -> Json<ScreenerReport> {
    let live_universe = fetch_live_universe(&state.http_client).await;
    let syms: Vec<String> = match req.symbols {
        Some(list) if !list.is_empty() => list
            .into_iter()
            .map(|s| s.trim().to_uppercase())
            .filter(|s| !s.is_empty())
            .take(36)
            .collect(),
        _ => live_universe
            .screener_symbols
            .iter()
            .take(32)
            .cloned()
            .collect(),
    };

    let meta_map: HashMap<String, (String, String, String)> = live_universe
        .instruments
        .into_iter()
        .map(|i| (i.symbol, (i.name, i.universe, i.issuer_or_industry)))
        .collect();

    let mut set = JoinSet::new();
    for sym in syms {
        let client = state.http_client.clone();
        let td_key = req.twelve_data_key.clone();
        let meta = meta_map.get(&sym).cloned();
        set.spawn(async move {
            let ds = load_market_candles(&client, &sym, "1d", 160, None, td_key.as_deref()).await;
            let (name, universe, issuer_or_industry) = match meta {
                Some((n, u, iss)) => (Some(n), Some(u), Some(iss)),
                None => (None, None, None),
            };
            AssetSeriesInput {
                symbol: ds.symbol,
                name,
                universe,
                issuer_or_industry,
                candles: ds.candles,
            }
        });
    }

    let mut assets = Vec::new();
    while let Some(Ok(item)) = set.join_next().await {
        assets.push(item);
    }

    Json(run_multi_factor_screener(
        &assets,
        req.strategy_id,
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
        Some(
            load_market_candles(
                &state.http_client,
                &target_sym,
                &target_tf,
                200,
                None,
                req.twelve_data_key.as_deref(),
            )
            .await,
        )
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
        "restore_cloud" => {
            let cash = req.cloud_cash.unwrap_or(guard.cash);
            let trades = req.cloud_trades.unwrap_or_default();
            guard.restore_cloud_account(cash, req.cloud_open_position, trades);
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
