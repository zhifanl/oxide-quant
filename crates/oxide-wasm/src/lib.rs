use oxide_core::{
    backtest::{compare_all_strategies, run_backtest},
    broker::PaperBroker,
    catalog::default_catalog,
    comparator::{run_relative_comparator, RelativeComparatorRequest},
    income::{compute_drip_income_projection, DripProjectionRequest},
    investor_hub::{
        build_investor_dossier_with_source, evaluate_portfolio_disciplines_with_context,
        FundamentalSnapshot, NewsArticleInput, PortfolioFundamentalContext,
    },
    optimizer::{run_walk_forward_optimization, OptimizationObjective},
    portfolio::{
        run_multi_asset_portfolio_with_options, AssetSeriesInput, PortfolioAllocationMode,
        RebalanceCadence,
    },
    psychology::{analyze_trading_psychology, PsychologyAnalysisRequest},
    screener::run_multi_factor_screener,
    stress_scenarios::{default_seed_for, generate_stress_scenario_candles},
    types::{
        Candle, ExecutionRiskConfig, LiveFeedMode, OpenPosition, PendingOrder, StrategyId,
        StrategyParameters, TradeRecord,
    },
    validation::run_engine_validation_suite,
    valuation::{compute_dcf_and_reverse_dcf, DcfRequest},
};
use serde::Deserialize;
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
struct WasmBacktestInput {
    symbol: String,
    timeframe: String,
    data_source: String,
    candles: Vec<Candle>,
    strategy_id: StrategyId,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
}

#[derive(Deserialize)]
struct WasmCompareInput {
    symbol: String,
    timeframe: String,
    data_source: String,
    candles: Vec<Candle>,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
}

#[derive(Deserialize)]
struct WasmOptimizeInput {
    symbol: String,
    candles: Vec<Candle>,
    strategy_id: StrategyId,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
    #[serde(default = "default_objective")]
    objective: OptimizationObjective,
}

#[derive(Deserialize)]
struct WasmPortfolioInput {
    assets: Vec<AssetSeriesInput>,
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
struct WasmScreenerInput {
    assets: Vec<AssetSeriesInput>,
    #[serde(default = "default_strategy")]
    strategy_id: StrategyId,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
}

#[derive(Deserialize)]
struct WasmDossierInput {
    symbol: String,
    #[serde(default)]
    data_source: String,
    candles: Vec<Candle>,
    #[serde(default)]
    fundamentals: FundamentalSnapshot,
    #[serde(default)]
    news: Vec<NewsArticleInput>,
}

#[derive(Deserialize)]
struct WasmPortfolioDisciplinesInput {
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
struct WasmBrokerInit {
    symbol: String,
    timeframe: String,
    data_source: String,
    candles: Vec<Candle>,
    #[serde(default = "default_strategy")]
    strategy_id: StrategyId,
    #[serde(default)]
    params: StrategyParameters,
    #[serde(default)]
    risk: ExecutionRiskConfig,
    seed: Option<u64>,
}

#[derive(Deserialize)]
struct WasmBrokerConfigUpdate {
    strategy_id: Option<StrategyId>,
    feed_mode: Option<LiveFeedMode>,
    speed_multiplier: Option<u32>,
    params: Option<StrategyParameters>,
    risk: Option<ExecutionRiskConfig>,
}

#[derive(Deserialize)]
struct WasmBrokerCloudRestore {
    cash: f64,
    open_position: Option<OpenPosition>,
    #[serde(default)]
    trades: Vec<TradeRecord>,
    #[serde(default)]
    pending_order: Option<PendingOrder>,
    #[serde(default)]
    subticks_in_bar: Option<u32>,
    #[serde(default)]
    ticks_processed: Option<u64>,
    #[serde(default)]
    circuit_breaker_triggered: Option<bool>,
    #[serde(default)]
    max_drawdown_pct: Option<f64>,
    #[serde(default)]
    peak_equity: Option<f64>,
    #[serde(default)]
    benchmark_base_price: Option<f64>,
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

#[wasm_bindgen]
pub fn wasm_catalog_json() -> String {
    serde_json::to_string(&default_catalog()).unwrap_or_else(|_| "{}".to_string())
}

#[wasm_bindgen]
pub fn wasm_run_validation_suite_json() -> String {
    serde_json::to_string(&run_engine_validation_suite()).unwrap_or_else(|_| "{}".to_string())
}

#[wasm_bindgen]
pub fn wasm_generate_stress_candles_json(
    scenario: &str,
    timeframe: &str,
    limit: usize,
    seed: f64,
    anchor_ts: f64,
) -> String {
    let upper = scenario.to_uppercase();
    let opt_seed = if seed > 0.0 { Some(seed as u64) } else { None };
    let actual_seed = opt_seed.unwrap_or_else(|| default_seed_for(&upper, timeframe));
    let candles = generate_stress_scenario_candles(
        &upper,
        timeframe,
        limit.clamp(120, 800),
        actual_seed,
        anchor_ts as i64,
    );
    serde_json::to_string(&candles).unwrap_or_else(|_| "[]".to_string())
}

#[wasm_bindgen]
pub fn wasm_run_backtest_json(request_json: &str) -> Result<String, JsValue> {
    let req: WasmBacktestInput = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid backtest payload: {e}")))?;

    let result = run_backtest(
        &req.symbol,
        &req.timeframe,
        &req.data_source,
        &req.candles,
        req.strategy_id,
        &req.params,
        &req.risk,
    );
    serde_json::to_string(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_compare_strategies_json(request_json: &str) -> Result<String, JsValue> {
    let req: WasmCompareInput = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid compare payload: {e}")))?;

    let result = compare_all_strategies(
        &req.symbol,
        &req.timeframe,
        &req.data_source,
        &req.candles,
        &req.params,
        &req.risk,
    );
    serde_json::to_string(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_optimize_strategy_json(request_json: &str) -> Result<String, JsValue> {
    let req: WasmOptimizeInput = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid optimize payload: {e}")))?;

    let report = run_walk_forward_optimization(
        &req.symbol,
        &req.candles,
        req.strategy_id,
        &req.params,
        &req.risk,
        req.objective,
        3,
    );
    serde_json::to_string(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_run_portfolio_json(request_json: &str) -> Result<String, JsValue> {
    let req: WasmPortfolioInput = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid portfolio payload: {e}")))?;

    let report = run_multi_asset_portfolio_with_options(
        &req.assets,
        req.allocation_mode,
        req.rebalance_cadence,
        req.custom_weights.as_ref(),
        req.strategy_id,
        &req.params,
        &req.risk,
    )
    .map_err(|e| JsValue::from_str(&e))?;

    serde_json::to_string(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_run_screener_json(request_json: &str) -> Result<String, JsValue> {
    let req: WasmScreenerInput = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid screener payload: {e}")))?;

    let report = run_multi_factor_screener(&req.assets, req.strategy_id, &req.params, &req.risk);
    serde_json::to_string(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_build_investor_dossier_json(request_json: &str) -> Result<String, JsValue> {
    let req: WasmDossierInput = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid dossier payload: {e}")))?;
    let src = if req.data_source.is_empty() {
        "Live Market Feed"
    } else {
        req.data_source.as_str()
    };
    let report = build_investor_dossier_with_source(
        &req.symbol,
        src,
        &req.candles,
        &req.fundamentals,
        &req.news,
    );
    serde_json::to_string(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_evaluate_portfolio_disciplines_json(request_json: &str) -> Result<String, JsValue> {
    let req: WasmPortfolioDisciplinesInput = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid portfolio disciplines payload: {e}")))?;
    let ctx = PortfolioFundamentalContext {
        weighted_forward_pe: req.weighted_forward_pe,
        weighted_roe_pct: req.weighted_roe_pct,
        weighted_dividend_yield_pct: req.weighted_dividend_yield_pct,
        portfolio_return_pct: req.portfolio_return_pct,
    };
    let verdicts = evaluate_portfolio_disciplines_with_context(
        &req.symbols,
        req.portfolio_vol_pct,
        req.portfolio_sharpe,
        req.diversification_benefit_pct,
        &ctx,
    );
    serde_json::to_string(&verdicts).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_compute_dcf_json(request_json: &str) -> Result<String, JsValue> {
    let req: DcfRequest = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid DCF payload: {e}")))?;
    let report = compute_dcf_and_reverse_dcf(&req);
    serde_json::to_string(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_analyze_trading_psychology_json(request_json: &str) -> Result<String, JsValue> {
    let req: PsychologyAnalysisRequest = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid psychology payload: {e}")))?;
    let report = analyze_trading_psychology(&req);
    serde_json::to_string(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_compute_drip_json(request_json: &str) -> Result<String, JsValue> {
    let req: DripProjectionRequest = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid DRIP payload: {e}")))?;
    let report = compute_drip_income_projection(&req);
    serde_json::to_string(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_run_comparator_json(request_json: &str) -> Result<String, JsValue> {
    let req: RelativeComparatorRequest = serde_json::from_str(request_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid comparator payload: {e}")))?;
    let report = run_relative_comparator(&req).map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub struct WasmPaperBroker {
    inner: PaperBroker,
}

#[wasm_bindgen]
impl WasmPaperBroker {
    #[wasm_bindgen(constructor)]
    pub fn new(init_json: &str) -> Result<WasmPaperBroker, JsValue> {
        let init: WasmBrokerInit = serde_json::from_str(init_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid broker init: {e}")))?;
        let seed = init
            .seed
            .unwrap_or_else(|| default_seed_for(&init.symbol, &init.timeframe));

        Ok(WasmPaperBroker {
            inner: PaperBroker::new(
                init.symbol,
                init.timeframe,
                init.data_source,
                init.candles,
                init.strategy_id,
                init.params,
                init.risk,
                seed,
            ),
        })
    }

    pub fn reload_market(&mut self, init_json: &str) -> Result<String, JsValue> {
        let init: WasmBrokerInit = serde_json::from_str(init_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid reload payload: {e}")))?;
        self.inner.strategy_id = init.strategy_id;
        self.inner.params = init.params;
        self.inner.risk = init.risk;
        self.inner
            .reload_market(init.symbol, init.timeframe, init.data_source, init.candles);
        Ok(self.snapshot_json())
    }

    pub fn restore_cloud_state(&mut self, payload_json: &str) -> Result<String, JsValue> {
        let data: WasmBrokerCloudRestore = serde_json::from_str(payload_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid cloud state payload: {e}")))?;
        self.inner
            .restore_cloud_account(data.cash, data.open_position, data.trades);
        self.inner.restore_hibernation_metadata(
            data.pending_order,
            data.subticks_in_bar,
            data.ticks_processed,
            data.circuit_breaker_triggered,
            data.max_drawdown_pct,
            data.peak_equity,
            data.benchmark_base_price,
        );
        Ok(self.snapshot_json())
    }

    pub fn configure(&mut self, cfg_json: &str) -> Result<String, JsValue> {
        let cfg: WasmBrokerConfigUpdate = serde_json::from_str(cfg_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid config payload: {e}")))?;
        let mut rebuild_indicators = false;
        if let Some(params) = cfg.params {
            self.inner.params = params;
            rebuild_indicators = true;
        }
        if let Some(mut risk) = cfg.risk {
            risk.initial_capital = risk.initial_capital.max(100.0);
            self.inner.risk = risk;
            rebuild_indicators = true;
        }
        if rebuild_indicators && !self.inner.candles.is_empty() {
            self.inner.indicators = oxide_core::indicators::build_indicators(
                &self.inner.candles,
                &self.inner.params,
                &self.inner.risk,
            );
        }
        if let Some(speed) = cfg.speed_multiplier {
            self.inner.speed_multiplier = speed.clamp(1, 20);
        }
        if let Some(fm) = cfg.feed_mode {
            self.inner.feed_mode = fm;
        }
        if let Some(st) = cfg.strategy_id {
            if self.inner.strategy_id != st {
                self.inner.strategy_id = st;
                self.inner.push_log(
                    "info",
                    format!("Switched active strategy to {}", st.display_name()),
                );
            }
        }
        Ok(self.snapshot_json())
    }

    pub fn set_running(&mut self, running: bool) -> String {
        self.inner.running = running;
        let msg = if running {
            format!(
                "Paper Broker STARTED ({} on {})",
                self.inner.strategy_id.display_name(),
                self.inner.symbol
            )
        } else {
            "Paper Broker PAUSED".to_string()
        };
        self.inner.push_log("info", msg);
        self.snapshot_json()
    }

    pub fn step_simulated(&mut self, force_new_bar: bool) -> String {
        self.inner.step_simulated(force_new_bar);
        self.snapshot_json()
    }

    pub fn ingest_spot_tick(&mut self, price: f64, now_unix_secs: f64) -> String {
        self.inner
            .ingest_live_spot_tick(price, now_unix_secs as i64);
        self.snapshot_json()
    }

    pub fn place_manual_order(&mut self, side: &str, notional_usd: f64) -> String {
        self.inner.place_manual_order(side, notional_usd);
        self.snapshot_json()
    }

    pub fn flatten(&mut self) -> String {
        if !self.inner.flatten_position() {
            self.inner
                .push_log("info", "Flatten requested — no open position".to_string());
        }
        self.snapshot_json()
    }

    pub fn snapshot_json(&self) -> String {
        serde_json::to_string(&self.inner.snapshot()).unwrap_or_else(|_| "{}".to_string())
    }
}
