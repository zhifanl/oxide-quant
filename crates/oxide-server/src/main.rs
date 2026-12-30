mod assets;
mod gemini_ai;
mod market_provider;
mod middleware;
mod sec_edgar;
mod state;
mod ws_broker;

use assets::{
    serve_apple_icon_png, serve_coach_visual_jpg, serve_css, serve_favicon_png,
    serve_hero_banner_jpg, serve_hero_pulse_art_jpg, serve_index, serve_logo_128_png,
    serve_logo_512_png, serve_logo_64_png, serve_lwc_js, serve_manifest_json, serve_pkg_asset,
    serve_src_module, serve_supabase_js,
};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderValue, Method, StatusCode},
    middleware as axum_mw,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use gemini_ai::{api_ai_insight, api_ai_models, api_ai_status};
use market_provider::{
    fetch_fundamental_snapshot, fetch_live_quote_detail, fetch_live_universe, fetch_ticker_news,
    load_market_candles,
};
use middleware::security_and_telemetry_middleware;
use oxide_core::{
    backtest::{compare_all_strategies, run_backtest},
    catalog::{default_catalog, infer_sector_for_symbol},
    comparator::{
        run_relative_comparator, ComparatorSeriesInput, RelativeComparatorReport,
        RelativeComparatorRequest,
    },
    income::{compute_drip_income_projection, DripProjectionReport, DripProjectionRequest},
    investor_hub::{
        build_investor_dossier_with_source, evaluate_portfolio_disciplines_with_context,
        InvestorDossierReport, PortfolioDisciplineVerdict, PortfolioFundamentalContext,
    },
    optimizer::{
        run_walk_forward_optimization, OptimizationObjective, WalkForwardOptimizationReport,
    },
    portfolio::{
        run_multi_asset_portfolio_with_options, AssetSeriesInput, PortfolioAllocationMode,
        PortfolioBacktestReport, RebalanceCadence,
    },
    screener::{run_multi_factor_screener, ScreenerReport},
    types::{
        BacktestResult, Candle, CatalogResponse, EngineValidationReport, ExecutionRiskConfig,
        MarketInstrument, StrategyComparisonResult, StrategyId, StrategyParameters,
    },
    validation::run_engine_validation_suite,
    valuation::{compute_dcf_and_reverse_dcf, DcfReport, DcfRequest},
};
use sec_edgar::api_intel;
use serde::{Deserialize, Serialize};
use state::{AppState, DeskRegistry, ServerTelemetry, TtlJsonCache};
use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinSet;
use tower_http::{
    compression::CompressionLayer,
    cors::{AllowOrigin, CorsLayer},
};
use ws_broker::{api_live_control, api_live_status, api_live_ws};

#[derive(Serialize)]
struct HealthCapabilities {
    durable_object_sqlite_24_7: bool,
    websocket_streaming: bool,
    kv_13f_cache: bool,
    turnstile_siteverify: bool,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    engine: &'static str,
    version: &'static str,
    turnstile_sitekey: Option<String>,
    capabilities: HealthCapabilities,
}

#[derive(Serialize)]
struct MetricsResponse {
    status: &'static str,
    engine: &'static str,
    version: &'static str,
    started_at: String,
    uptime_seconds: u64,
    total_requests: u64,
    api_requests: u64,
    api_errors: u64,
    intel_cache_entries: usize,
    intel_cache_hits: u64,
    intel_cache_misses: u64,
    active_desks: usize,
    active_websockets: usize,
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
    #[serde(default)]
    weighted_forward_pe: Option<f64>,
    #[serde(default)]
    weighted_roe_pct: Option<f64>,
    #[serde(default)]
    weighted_dividend_yield_pct: Option<f64>,
    #[serde(default)]
    portfolio_return_pct: Option<f64>,
}

#[derive(Deserialize)]
struct CandlesQuery {
    #[serde(default)]
    symbol: String,
    #[serde(default = "default_timeframe")]
    timeframe: String,
    #[serde(default = "default_limit")]
    limit: usize,
    seed: Option<u64>,
    twelve_data_key: Option<String>,
}

#[derive(Deserialize)]
struct CompareTickersRequest {
    symbols: Vec<String>,
    #[serde(default = "default_compare_limit")]
    limit: usize,
    #[serde(default = "default_rf_pct")]
    risk_free_rate_pct: f64,
    twelve_data_key: Option<String>,
}

fn default_compare_limit() -> usize {
    1260
}
fn default_rf_pct() -> f64 {
    4.0
}

#[derive(Deserialize)]
struct TurnstileVerifyRequest {
    #[serde(rename = "cf-turnstile-response", default)]
    cf_turnstile_response: String,
    #[serde(default)]
    token: String,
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
        .user_agent(concat!(
            "OxideQuant-Rust-Engine/",
            env!("CARGO_PKG_VERSION")
        ))
        .pool_max_idle_per_host(12)
        .timeout(Duration::from_secs(15))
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

    tracing::info!("Running 20-point quantitative engine validation audit...");
    let audit = run_engine_validation_suite();
    tracing::info!(
        "Engine audit passed: {}/{} mathematical & execution checks",
        audit.passed_count,
        audit.total_checks
    );
    assert!(
        audit.all_passed,
        "Startup validation invariant failure: refusing to start server"
    );

    let desks = DeskRegistry::new(http_client.clone()).await;
    let app_state = AppState {
        http_client,
        desks,
        intel_cache: Arc::new(TtlJsonCache::new()),
        telemetry: Arc::new(ServerTelemetry::new()),
    };

    let app = build_app_router(app_state);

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

    tracing::info!(
        "OxideQuant v{} Modular Rust Server listening on http://{}",
        env!("CARGO_PKG_VERSION"),
        addr
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("Server error");
}

async fn api_not_found(Path(path): Path<String>) -> Response {
    (
        StatusCode::NOT_FOUND,
        Json(serde_json::json!({
            "error": "api_route_not_found",
            "path": format!("/api/{path}"),
        })),
    )
        .into_response()
}

pub fn build_app_router(app_state: AppState) -> Router {
    Router::new()
        // Multi-Page SPA Routes
        .route("/", get(serve_index))
        .route("/investor", get(serve_index))
        .route("/investor/{symbol}", get(serve_index))
        .route("/masters", get(serve_index))
        .route("/institutions", get(serve_index))
        .route("/ideas", get(serve_index))
        .route("/screener", get(serve_index))
        .route("/terminal", get(serve_index))
        .route("/terminal/{symbol}", get(serve_index))
        .route("/portfolio", get(serve_index))
        .route("/coach", get(serve_index))
        .route("/research", get(serve_index))
        .route("/broker", get(serve_index))
        .route("/workspace", get(serve_index))
        .route("/audit", get(serve_index))
        .route("/auth", get(serve_index))
        // Static Assets, Modular ES Sources, Local WASM Pkg & Vendored Bundles
        .route("/styles.css", get(serve_css))
        .route("/src/{*path}", get(serve_src_module))
        .route("/pkg/{*path}", get(serve_pkg_asset))
        .route("/favicon.png", get(serve_favicon_png))
        .route("/favicon.ico", get(serve_favicon_png))
        .route("/apple-touch-icon.png", get(serve_apple_icon_png))
        .route("/site.webmanifest", get(serve_manifest_json))
        .route("/assets/logo-64.png", get(serve_logo_64_png))
        .route("/assets/logo-128.png", get(serve_logo_128_png))
        .route("/assets/logo-512.png", get(serve_logo_512_png))
        .route("/assets/hero-banner.jpg", get(serve_hero_banner_jpg))
        .route("/assets/hero-pulse-art.jpg", get(serve_hero_pulse_art_jpg))
        .route("/assets/coach-visual.jpg", get(serve_coach_visual_jpg))
        .route(
            "/vendor/lightweight-charts.standalone.production.js",
            get(serve_lwc_js),
        )
        .route("/vendor/supabase.min.js", get(serve_supabase_js))
        // Quantitative, SEC EDGAR 13F, Observability & Multi-Desk WebSocket APIs
        .route("/api/health", get(api_health))
        .route("/api/metrics", get(api_metrics))
        .route("/api/intel", get(api_intel))
        .route("/api/ai/status", get(api_ai_status))
        .route("/api/ai/models", get(api_ai_models))
        .route("/api/ai/insight", post(api_ai_insight))
        .route("/api/turnstile/verify", post(api_turnstile_verify))
        .route("/api/catalog", get(api_catalog))
        .route("/api/quote", get(api_quote))
        .route("/api/candles", get(api_candles))
        .route("/api/valuation/dcf", post(api_valuation_dcf))
        .route("/api/income/drip", post(api_income_drip))
        .route("/api/compare/tickers", post(api_compare_tickers))
        .route("/api/psychology/analyze", post(api_psychology_analyze))
        .route("/api/tax/canada", post(api_tax_canada))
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
        .route("/api/live/ws", get(api_live_ws))
        .route("/api/live/status", get(api_live_status))
        .route("/api/live/control", post(api_live_control))
        .route("/api/{*path}", axum::routing::any(api_not_found))
        .fallback(get(serve_index))
        .layer(axum_mw::from_fn_with_state(
            app_state.clone(),
            security_and_telemetry_middleware,
        ))
        .layer(CompressionLayer::new())
        .layer(
            CorsLayer::new()
                .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
                .allow_headers([
                    axum::http::header::CONTENT_TYPE,
                    axum::http::header::AUTHORIZATION,
                    axum::http::HeaderName::from_static("x-oxide-desk"),
                    axum::http::HeaderName::from_static("x-oxide-ai-key"),
                    axum::http::HeaderName::from_static("x-turnstile-token"),
                ])
                .allow_origin(AllowOrigin::predicate(|origin: &HeaderValue, _| {
                    let Ok(s) = origin.to_str() else {
                        return false;
                    };
                    s.starts_with("http://localhost:")
                        || s.starts_with("http://127.0.0.1:")
                        || s == "https://oxide-quant.zhifanli2000.workers.dev"
                        || s == "https://zhifanl.github.io"
                        || (s.starts_with("https://") && s.ends_with(".zhifanli2000.workers.dev"))
                })),
        )
        .with_state(app_state)
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("Received shutdown signal — draining active connections gracefully.");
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

    println!("==============================================================================================================");
    println!(
        " OXIDEQUANT v{} — 8-MODEL LIVE QUANTITATIVE RESEARCH REPORT",
        env!("CARGO_PKG_VERSION")
    );
    println!(
        " Validation Suite: {}/{} PASSED | Execution: Strict T+1 Open + Spread & Almgren-Chriss Sqrt Volume Impact",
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
    println!("==============================================================================================================");
    println!(
        "{:<4} {:<33} {:>9} {:>7} {:>7} {:>7} {:>8} {:>7} {:>7} {:>6}",
        "Rank",
        "Strategy",
        "Net Ret",
        "Sharpe",
        "Omega",
        "DSR%",
        "Max DD",
        "Hurst",
        "OOS Shp",
        "Trades"
    );
    println!("--------------------------------------------------------------------------------------------------------------");
    for (idx, e) in cmp.entries.iter().enumerate() {
        println!(
            "#{:<3} {:<33} {:>+8.2}% {:>7.2} {:>6.2}x {:>6.1}% {:>7.2}% {:>7.2} {:>7.2} {:>6}",
            idx + 1,
            e.strategy_name,
            e.metrics.total_return_pct,
            e.metrics.sharpe_ratio,
            e.metrics.omega_ratio,
            e.metrics.deflated_sharpe_pct,
            e.metrics.max_drawdown_pct,
            e.metrics.hurst_exponent,
            e.oos_sharpe,
            e.metrics.total_trades
        );
    }
    println!("==============================================================================================================");

    if !audit.all_passed {
        std::process::exit(1);
    }
}

fn flag_value(args: &[String], flag: &str) -> Option<String> {
    args.windows(2).find(|w| w[0] == flag).map(|w| w[1].clone())
}

#[derive(Deserialize)]
struct QuoteQuery {
    symbol: Option<String>,
}

async fn api_quote(
    State(state): State<AppState>,
    Query(q): Query<QuoteQuery>,
) -> impl IntoResponse {
    let raw = q.symbol.unwrap_or_default().trim().to_uppercase();
    if raw.is_empty() || raw.len() > 18 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "valid symbol query parameter required" })),
        )
            .into_response();
    }
    let detail = fetch_live_quote_detail(&state.http_client, &raw).await;
    Json(detail).into_response()
}

async fn api_health() -> Json<HealthResponse> {
    let sitekey = std::env::var("TURNSTILE_SITEKEY")
        .ok()
        .filter(|s| !s.trim().is_empty());
    let has_secret = std::env::var("TURNSTILE_SECRET")
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let ts_enabled = sitekey.is_some() && has_secret;
    Json(HealthResponse {
        status: "ok",
        engine: "oxide-server-native",
        version: env!("CARGO_PKG_VERSION"),
        turnstile_sitekey: if ts_enabled { sitekey } else { None },
        capabilities: HealthCapabilities {
            durable_object_sqlite_24_7: true,
            websocket_streaming: true,
            kv_13f_cache: true,
            turnstile_siteverify: ts_enabled,
        },
    })
}

async fn api_metrics(State(state): State<AppState>) -> Json<MetricsResponse> {
    Json(MetricsResponse {
        status: "ok",
        engine: "oxide-server-native",
        version: env!("CARGO_PKG_VERSION"),
        started_at: state.telemetry.started_iso.clone(),
        uptime_seconds: state.telemetry.started_at.elapsed().as_secs(),
        total_requests: state.telemetry.total_requests.load(Ordering::Relaxed),
        api_requests: state.telemetry.api_requests.load(Ordering::Relaxed),
        api_errors: state.telemetry.api_errors.load(Ordering::Relaxed),
        intel_cache_entries: state.intel_cache.len().await,
        intel_cache_hits: state.telemetry.cache_hits.load(Ordering::Relaxed),
        intel_cache_misses: state.telemetry.cache_misses.load(Ordering::Relaxed),
        active_desks: state.desks.active_desk_count().await,
        active_websockets: state.telemetry.active_websockets.load(Ordering::Relaxed),
    })
}

async fn api_turnstile_verify(
    State(state): State<AppState>,
    Json(req): Json<TurnstileVerifyRequest>,
) -> Response {
    let secret = std::env::var("TURNSTILE_SECRET").unwrap_or_default();
    let hostnames_raw = std::env::var("TURNSTILE_HOSTNAMES").unwrap_or_default();
    let allowed_hosts: HashSet<&str> = hostnames_raw
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    let token = if !req.cf_turnstile_response.is_empty() {
        req.cf_turnstile_response.trim()
    } else {
        req.token.trim()
    };

    if secret.is_empty() || token.is_empty() || token.len() > 2048 || allowed_hosts.is_empty() {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "verified": false,
                "reason": "missing_or_invalid_turnstile_input",
                "error_codes": [],
            })),
        )
            .into_response();
    }

    let resp = state
        .http_client
        .post("https://challenges.cloudflare.com/turnstile/v0/siteverify")
        .form(&[("secret", secret.as_str()), ("response", token)])
        .timeout(Duration::from_secs(10))
        .send()
        .await;

    let Ok(r) = resp else {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "verified": false,
                "reason": "siteverify_upstream_error",
                "error_codes": [],
            })),
        )
            .into_response();
    };
    if !r.status().is_success() {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "verified": false,
                "reason": "siteverify_upstream_http_error",
                "error_codes": [],
            })),
        )
            .into_response();
    }

    let Ok(body) = r.json::<serde_json::Value>().await else {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "verified": false,
                "reason": "siteverify_invalid_json",
                "error_codes": [],
            })),
        )
            .into_response();
    };

    let success = body["success"].as_bool().unwrap_or(false);
    let action = body["action"].as_str().unwrap_or("");
    let hostname = body["hostname"].as_str().unwrap_or("");
    let error_codes = body
        .get("error-codes")
        .cloned()
        .unwrap_or_else(|| serde_json::json!([]));

    if !success || action != "auth_submit" || !allowed_hosts.contains(hostname) {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "verified": false,
                "reason": "turnstile_verification_failed",
                "error_codes": error_codes,
            })),
        )
            .into_response();
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "verified": true,
            "action": action,
            "hostname": hostname,
        })),
    )
        .into_response()
}

async fn api_catalog(State(state): State<AppState>) -> Json<CatalogResponse> {
    let mut cat = default_catalog();
    let live_universe = fetch_live_universe(&state.http_client).await;
    cat.instruments = live_universe.instruments;
    Json(cat)
}

async fn api_candles(
    State(state): State<AppState>,
    Query(q): Query<CandlesQuery>,
) -> Json<serde_json::Value> {
    let sym = resolve_symbol_or_live_default(&state.http_client, &q.symbol).await;
    let lim = q.limit.clamp(60, 12_000);
    let ds = load_market_candles(
        &state.http_client,
        &sym,
        &q.timeframe,
        lim,
        q.seed,
        q.twelve_data_key.as_deref(),
    )
    .await;
    Json(serde_json::json!({
        "symbol": ds.symbol,
        "timeframe": ds.timeframe,
        "source": ds.source,
        "candles": ds.candles,
    }))
}

async fn api_valuation_dcf(Json(req): Json<DcfRequest>) -> Json<DcfReport> {
    Json(compute_dcf_and_reverse_dcf(&req))
}

async fn api_income_drip(Json(req): Json<DripProjectionRequest>) -> Json<DripProjectionReport> {
    Json(compute_drip_income_projection(&req))
}

async fn api_compare_tickers(
    State(state): State<AppState>,
    Json(req): Json<CompareTickersRequest>,
) -> Result<Json<RelativeComparatorReport>, (StatusCode, Json<serde_json::Value>)> {
    let mut seen = HashSet::new();
    let syms: Vec<String> = req
        .symbols
        .into_iter()
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty() && seen.insert(s.clone()))
        .take(5)
        .collect();
    if syms.len() < 2 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Select at least 2 distinct tickers to compare." })),
        ));
    }
    let lim = req.limit.clamp(60, 5_000);
    let mut set = JoinSet::new();
    for (idx, sym) in syms.into_iter().enumerate() {
        let client = state.http_client.clone();
        let td = req.twelve_data_key.clone();
        set.spawn(async move {
            let ds = load_market_candles(&client, &sym, "1d", lim, None, td.as_deref()).await;
            (idx, ds)
        });
    }
    let mut loaded = Vec::new();
    while let Some(res) = set.join_next().await {
        if let Ok(pair) = res {
            loaded.push(pair);
        }
    }
    loaded.sort_by_key(|(idx, _)| *idx);
    let assets: Vec<ComparatorSeriesInput> = loaded
        .into_iter()
        .map(|(_, ds)| ComparatorSeriesInput {
            name: ds.symbol.clone(),
            symbol: ds.symbol,
            candles: ds.candles,
        })
        .collect();
    let rf = req.risk_free_rate_pct;
    let rep = tokio::task::spawn_blocking(move || {
        run_relative_comparator(&RelativeComparatorRequest {
            assets,
            risk_free_rate_pct: rf,
        })
    })
    .await
    .map_err(|_| internal_task_error("compare_tickers"))?
    .map_err(|msg| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": msg })),
        )
    })?;
    Ok(Json(rep))
}

async fn api_portfolio_disciplines(
    Json(req): Json<PortfolioDisciplinesRequest>,
) -> Json<Vec<PortfolioDisciplineVerdict>> {
    let ctx = PortfolioFundamentalContext {
        weighted_forward_pe: req.weighted_forward_pe,
        weighted_roe_pct: req.weighted_roe_pct,
        weighted_dividend_yield_pct: req.weighted_dividend_yield_pct,
        portfolio_return_pct: req.portfolio_return_pct,
    };
    Json(evaluate_portfolio_disciplines_with_context(
        &req.symbols,
        req.portfolio_vol_pct,
        req.portfolio_sharpe,
        req.diversification_benefit_pct,
        &ctx,
    ))
}

fn internal_task_error(label: &str) -> (StatusCode, Json<serde_json::Value>) {
    tracing::error!("Blocking compute task failed: {label}");
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({ "error": format!("Internal compute error ({label})") })),
    )
}

async fn api_investor_dossier(
    State(state): State<AppState>,
    Json(req): Json<InvestorDossierRequest>,
) -> Result<Json<InvestorDossierReport>, (StatusCode, Json<serde_json::Value>)> {
    let sym = resolve_symbol_or_live_default(&state.http_client, &req.symbol).await;
    let lim = req.limit.clamp(160, 12_000);

    if let Some(mut candles) = req.custom_candles.filter(|c| c.len() >= 30) {
        if candles.len() > 12_000 {
            candles = candles.split_off(candles.len() - 12_000);
        }
        let fund = fetch_fundamental_snapshot(&state.http_client, &sym).await;
        let news = fetch_ticker_news(&state.http_client, &sym, fund.name.as_deref()).await;
        let src = req
            .custom_source
            .unwrap_or_else(|| "Imported OHLCV CSV".to_string());
        let rep = tokio::task::spawn_blocking(move || {
            build_investor_dossier_with_source(&sym, &src, &candles, &fund, &news)
        })
        .await
        .map_err(|_| internal_task_error("dossier"))?;
        return Ok(Json(rep));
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

    let rep = tokio::task::spawn_blocking(move || {
        build_investor_dossier_with_source(
            &dataset.symbol,
            &dataset.source,
            &dataset.candles,
            &fund,
            &news,
        )
    })
    .await
    .map_err(|_| internal_task_error("dossier"))?;
    Ok(Json(rep))
}

async fn api_validate(
) -> Result<Json<EngineValidationReport>, (StatusCode, Json<serde_json::Value>)> {
    let rep = tokio::task::spawn_blocking(run_engine_validation_suite)
        .await
        .map_err(|_| internal_task_error("validation"))?;
    Ok(Json(rep))
}

async fn api_backtest(
    State(state): State<AppState>,
    Json(req): Json<BacktestRequest>,
) -> Result<Json<BacktestResult>, (StatusCode, Json<serde_json::Value>)> {
    let sym = resolve_symbol_or_live_default(&state.http_client, &req.symbol).await;

    let (symbol, timeframe, source, candles) =
        if let Some(mut c) = req.custom_candles.filter(|c| c.len() >= 30) {
            if c.len() > 12_000 {
                c = c.split_off(c.len() - 12_000);
            }
            let src = req
                .custom_source
                .unwrap_or_else(|| "Imported OHLCV CSV".to_string());
            (sym, req.timeframe, src, c)
        } else {
            let ds = load_market_candles(
                &state.http_client,
                &sym,
                &req.timeframe,
                req.limit,
                req.seed,
                req.twelve_data_key.as_deref(),
            )
            .await;
            (ds.symbol, ds.timeframe, ds.source, ds.candles)
        };

    let strategy_id = req.strategy_id;
    let params = req.params;
    let risk = req.risk;
    let res = tokio::task::spawn_blocking(move || {
        run_backtest(
            &symbol,
            &timeframe,
            &source,
            &candles,
            strategy_id,
            &params,
            &risk,
        )
    })
    .await
    .map_err(|_| internal_task_error("backtest"))?;
    Ok(Json(res))
}

async fn api_compare(
    State(state): State<AppState>,
    Json(req): Json<CompareRequest>,
) -> Result<Json<StrategyComparisonResult>, (StatusCode, Json<serde_json::Value>)> {
    let sym = resolve_symbol_or_live_default(&state.http_client, &req.symbol).await;

    let (symbol, timeframe, source, candles) =
        if let Some(mut c) = req.custom_candles.filter(|c| c.len() >= 30) {
            if c.len() > 12_000 {
                c = c.split_off(c.len() - 12_000);
            }
            let src = req
                .custom_source
                .unwrap_or_else(|| "Imported OHLCV CSV".to_string());
            (sym, req.timeframe, src, c)
        } else {
            let ds = load_market_candles(
                &state.http_client,
                &sym,
                &req.timeframe,
                req.limit,
                req.seed,
                req.twelve_data_key.as_deref(),
            )
            .await;
            (ds.symbol, ds.timeframe, ds.source, ds.candles)
        };

    let params = req.params;
    let risk = req.risk;
    let cmp = tokio::task::spawn_blocking(move || {
        compare_all_strategies(&symbol, &timeframe, &source, &candles, &params, &risk)
    })
    .await
    .map_err(|_| internal_task_error("compare"))?;
    Ok(Json(cmp))
}

async fn api_optimize(
    State(state): State<AppState>,
    Json(req): Json<OptimizeRequest>,
) -> Result<Json<WalkForwardOptimizationReport>, (StatusCode, Json<serde_json::Value>)> {
    let sym = resolve_symbol_or_live_default(&state.http_client, &req.symbol).await;

    let candles = if let Some(mut c) = req.custom_candles.filter(|c| c.len() >= 50) {
        if c.len() > 2_520 {
            c = c.split_off(c.len() - 2_520);
        }
        c
    } else {
        load_market_candles(
            &state.http_client,
            &sym,
            &req.timeframe,
            req.limit.clamp(250, 2_520),
            None,
            req.twelve_data_key.as_deref(),
        )
        .await
        .candles
    };

    let strategy_id = req.strategy_id;
    let params = req.params;
    let risk = req.risk;
    let objective = req.objective;
    let rep = tokio::task::spawn_blocking(move || {
        run_walk_forward_optimization(&sym, &candles, strategy_id, &params, &risk, objective, 3)
    })
    .await
    .map_err(|_| internal_task_error("optimize"))?;
    Ok(Json(rep))
}

async fn api_portfolio(
    State(state): State<AppState>,
    Json(req): Json<PortfolioRequest>,
) -> Result<Json<PortfolioBacktestReport>, (StatusCode, Json<serde_json::Value>)> {
    let mut seen = HashSet::new();
    let unique_syms: Vec<String> = req
        .symbols
        .into_iter()
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty() && seen.insert(s.clone()))
        .take(10)
        .collect();

    if unique_syms.len() < 2 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Select at least 2 distinct securities." })),
        ));
    }

    let universe = fetch_live_universe(&state.http_client).await;
    let meta_map: HashMap<String, MarketInstrument> = universe
        .instruments
        .into_iter()
        .map(|i| (i.symbol.to_uppercase(), i))
        .collect();

    let limit = req.limit.clamp(120, 12_000);
    let fund_fut =
        market_provider::fetch_batch_fundamental_snapshots(&state.http_client, &unique_syms);
    let mut set = JoinSet::new();
    for sym in unique_syms.clone() {
        let client = state.http_client.clone();
        let td_key = req.twelve_data_key.clone();
        set.spawn(async move {
            load_market_candles(&client, &sym, "1d", limit, None, td_key.as_deref()).await
        });
    }

    let mut by_sym = HashMap::new();
    while let Some(Ok(ds)) = set.join_next().await {
        by_sym.insert(ds.symbol.to_uppercase(), ds);
    }
    let mut batch_funds = fund_fut.await;

    let mut assets = Vec::with_capacity(unique_syms.len());
    for sym in unique_syms {
        if let Some(ds) = by_sym.remove(&sym) {
            let meta = meta_map.get(&sym);
            assets.push(AssetSeriesInput {
                symbol: sym.clone(),
                name: meta.map(|m| m.name.clone()),
                universe: meta.map(|m| m.universe.clone()),
                issuer_or_industry: meta.map(|m| m.issuer_or_industry.clone()),
                fundamentals: batch_funds.remove(&sym),
                candles: ds.candles,
            });
        }
    }

    let allocation_mode = req.allocation_mode;
    let rebalance_cadence = req.rebalance_cadence;
    let custom_weights = req.custom_weights;
    let strategy_id = req.strategy_id;
    let params = req.params;
    let risk = req.risk;
    let res = tokio::task::spawn_blocking(move || {
        run_multi_asset_portfolio_with_options(
            &assets,
            allocation_mode,
            rebalance_cadence,
            custom_weights.as_ref(),
            strategy_id,
            &params,
            &risk,
        )
    })
    .await
    .map_err(|_| internal_task_error("portfolio"))?;

    match res {
        Ok(rep) => Ok(Json(rep)),
        Err(e) => Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e })),
        )),
    }
}

async fn api_screener(
    State(state): State<AppState>,
    Json(req): Json<ScreenerRequest>,
) -> Json<ScreenerReport> {
    let universe = fetch_live_universe(&state.http_client).await;
    let meta_map: HashMap<String, MarketInstrument> = universe
        .instruments
        .iter()
        .map(|i| (i.symbol.to_uppercase(), i.clone()))
        .collect();

    let syms: Vec<String> = req
        .symbols
        .filter(|v| !v.is_empty())
        .map(|v| v.into_iter().take(84).collect())
        .unwrap_or_else(|| {
            if !universe.screener_symbols.is_empty() {
                universe.screener_symbols.into_iter().take(70).collect()
            } else {
                universe
                    .instruments
                    .iter()
                    .take(48)
                    .map(|i| i.symbol.clone())
                    .collect()
            }
        });

    let fund_fut = market_provider::fetch_batch_fundamental_snapshots(&state.http_client, &syms);

    let sem = Arc::new(tokio::sync::Semaphore::new(12));
    let mut set = JoinSet::new();
    for sym_ref in &syms {
        let sym = sym_ref.clone();
        let client = state.http_client.clone();
        let td_key = req.twelve_data_key.clone();
        let sem_cl = Arc::clone(&sem);
        set.spawn(async move {
            let _permit = sem_cl.acquire_owned().await;
            load_market_candles(&client, &sym, "1d", 160, None, td_key.as_deref()).await
        });
    }

    let mut raw_datasets = Vec::new();
    while let Some(Ok(ds)) = set.join_next().await {
        raw_datasets.push(ds);
    }
    let mut batch_funds = fund_fut.await;

    let mut assets = Vec::with_capacity(raw_datasets.len());
    for ds in raw_datasets {
        let sym_up = ds.symbol.to_uppercase();
        let meta = meta_map.get(&sym_up);
        let fallback_sector = infer_sector_for_symbol(&sym_up);
        let fund = batch_funds.remove(&sym_up);
        assets.push(AssetSeriesInput {
            symbol: sym_up.clone(),
            name: meta.map(|m| m.name.clone()),
            universe: meta
                .map(|m| m.universe.clone())
                .or_else(|| Some(fallback_sector.label().to_string())),
            issuer_or_industry: meta.map(|m| m.issuer_or_industry.clone()),
            fundamentals: fund,
            candles: ds.candles,
        });
    }

    let strategy_id = req.strategy_id;
    let params = req.params;
    let risk = req.risk;
    let report = tokio::task::spawn_blocking(move || {
        run_multi_factor_screener(&assets, strategy_id, &params, &risk)
    })
    .await
    .unwrap_or_else(|_| ScreenerReport {
        scanned_count: 0,
        bull_regime_count: 0,
        squeeze_count: 0,
        actionable_signals_count: 0,
        rows: Vec::new(),
    });

    Json(report)
}

async fn api_psychology_analyze(
    Json(req): Json<oxide_core::psychology::PsychologyAnalysisRequest>,
) -> Json<oxide_core::psychology::TradingPsychologyReport> {
    let report = tokio::task::spawn_blocking(move || {
        oxide_core::psychology::analyze_trading_psychology(&req)
    })
    .await
    .unwrap_or_else(|_| {
        oxide_core::psychology::analyze_trading_psychology(
            &oxide_core::psychology::PsychologyAnalysisRequest::default(),
        )
    });
    Json(report)
}

async fn api_tax_canada(
    Json(req): Json<oxide_core::tax_canada::CanadianTaxReportRequest>,
) -> Json<oxide_core::tax_canada::CanadianTaxReport> {
    let report = tokio::task::spawn_blocking(move || {
        oxide_core::tax_canada::build_canadian_tax_report(&req)
    })
    .await
    .unwrap_or_else(|_| {
        oxide_core::tax_canada::build_canadian_tax_report(
            &oxide_core::tax_canada::CanadianTaxReportRequest::default(),
        )
    });
    Json(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn spawn_test_server() -> String {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let app_state = AppState {
            desks: DeskRegistry::new_for_test(client.clone()),
            http_client: client,
            intel_cache: Arc::new(TtlJsonCache::new()),
            telemetry: Arc::new(ServerTelemetry::new()),
        };
        let app = build_app_router(app_state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn test_http_health_validate_404_json_intel_guard_and_cors() {
        let base = spawn_test_server().await;
        let client = reqwest::Client::new();

        // 1. /api/health returns JSON + security headers + Edge CSP allowlist
        let health_resp = client
            .get(format!("{base}/api/health"))
            .send()
            .await
            .unwrap();
        assert_eq!(health_resp.status(), StatusCode::OK);
        let csp = health_resp
            .headers()
            .get("Content-Security-Policy")
            .unwrap()
            .to_str()
            .unwrap();
        assert!(csp.contains("https://oxide-quant.zhifanli2000.workers.dev"));
        assert_eq!(
            health_resp.headers().get("X-Frame-Options").unwrap(),
            "DENY"
        );
        let health: serde_json::Value = health_resp.json().await.unwrap();
        assert_eq!(health["status"], "ok");

        // 2. /api/validate passes all 20 invariants
        let val: serde_json::Value = client
            .get(format!("{base}/api/validate"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(val["all_passed"], true);
        assert_eq!(val["total_checks"], 20);

        // 3. Unknown /api/* returns JSON 404 (never falls through to index.html)
        let nf = client
            .get(format!("{base}/api/does-not-exist"))
            .send()
            .await
            .unwrap();
        assert_eq!(nf.status(), StatusCode::NOT_FOUND);
        let nf_body: serde_json::Value = nf.json().await.unwrap();
        assert_eq!(nf_body["error"], "api_route_not_found");

        // 4. Unknown /api/intel action returns 400 JSON (never falls through to universe)
        let bad_intel = client
            .get(format!("{base}/api/intel?action=nonexistent_action"))
            .send()
            .await
            .unwrap();
        assert_eq!(bad_intel.status(), StatusCode::BAD_REQUEST);
        let bad_body: serde_json::Value = bad_intel.json().await.unwrap();
        assert_eq!(bad_body["error"], "unsupported_intel_action");

        // 5. CORS enforces https:// on workers.dev preview wildcard
        let good_cors = client
            .get(format!("{base}/api/health"))
            .header("Origin", "https://pr-42.zhifanli2000.workers.dev")
            .send()
            .await
            .unwrap();
        assert_eq!(
            good_cors
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("https://pr-42.zhifanli2000.workers.dev")
        );

        let bad_cors = client
            .get(format!("{base}/api/health"))
            .header("Origin", "http://evil.zhifanli2000.workers.dev")
            .send()
            .await
            .unwrap();
        assert!(bad_cors
            .headers()
            .get("access-control-allow-origin")
            .is_none());

        // 6. Canadian tax ACB + superficial-loss endpoint computes pooled CAD report
        let tax_resp = client
            .post(format!("{base}/api/tax/canada"))
            .json(&serde_json::json!({
                "fills": [
                    { "account_label": "Personal", "symbol": "RY.TO", "side": "buy", "quantity": 100.0, "price": 100.0, "currency": "CAD", "executed_at": "2026-01-05" },
                    { "account_label": "Margin", "symbol": "RY.TO", "side": "buy", "quantity": 100.0, "price": 120.0, "currency": "CAD", "executed_at": "2026-02-05" },
                    { "account_label": "Personal", "symbol": "RY.TO", "side": "sell", "quantity": 50.0, "price": 130.0, "currency": "CAD", "executed_at": "2026-06-01" }
                ],
                "as_of_date": "2026-12-30"
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(tax_resp.status(), StatusCode::OK);
        let tax_body: serde_json::Value = tax_resp.json().await.unwrap();
        assert_eq!(tax_body["tax_year"], 2026);
        assert_eq!(tax_body["summary"]["net_capital_gain_cad"], 1000.0);
        assert_eq!(tax_body["summary"]["taxable_capital_gain_cad"], 500.0);
    }
}
