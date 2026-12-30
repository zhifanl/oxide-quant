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
    tax_canada::{build_canadian_tax_report, CanadianTaxReportRequest},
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

fn core_run_backtest_json(request_json: &str) -> Result<String, String> {
    let req: WasmBacktestInput =
        serde_json::from_str(request_json).map_err(|e| format!("Invalid backtest payload: {e}"))?;

    let result = run_backtest(
        &req.symbol,
        &req.timeframe,
        &req.data_source,
        &req.candles,
        req.strategy_id,
        &req.params,
        &req.risk,
    );
    serde_json::to_string(&result).map_err(|e| e.to_string())
}

fn core_compare_strategies_json(request_json: &str) -> Result<String, String> {
    let req: WasmCompareInput =
        serde_json::from_str(request_json).map_err(|e| format!("Invalid compare payload: {e}"))?;

    let result = compare_all_strategies(
        &req.symbol,
        &req.timeframe,
        &req.data_source,
        &req.candles,
        &req.params,
        &req.risk,
    );
    serde_json::to_string(&result).map_err(|e| e.to_string())
}

fn core_optimize_strategy_json(request_json: &str) -> Result<String, String> {
    let req: WasmOptimizeInput =
        serde_json::from_str(request_json).map_err(|e| format!("Invalid optimize payload: {e}"))?;

    let report = run_walk_forward_optimization(
        &req.symbol,
        &req.candles,
        req.strategy_id,
        &req.params,
        &req.risk,
        req.objective,
        3,
    );
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn core_run_portfolio_json(request_json: &str) -> Result<String, String> {
    let req: WasmPortfolioInput = serde_json::from_str(request_json)
        .map_err(|e| format!("Invalid portfolio payload: {e}"))?;

    let report = run_multi_asset_portfolio_with_options(
        &req.assets,
        req.allocation_mode,
        req.rebalance_cadence,
        req.custom_weights.as_ref(),
        req.strategy_id,
        &req.params,
        &req.risk,
    )?;

    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn core_run_screener_json(request_json: &str) -> Result<String, String> {
    let req: WasmScreenerInput =
        serde_json::from_str(request_json).map_err(|e| format!("Invalid screener payload: {e}"))?;

    let report = run_multi_factor_screener(&req.assets, req.strategy_id, &req.params, &req.risk);
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn core_build_investor_dossier_json(request_json: &str) -> Result<String, String> {
    let req: WasmDossierInput =
        serde_json::from_str(request_json).map_err(|e| format!("Invalid dossier payload: {e}"))?;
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
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn core_evaluate_portfolio_disciplines_json(request_json: &str) -> Result<String, String> {
    let req: WasmPortfolioDisciplinesInput = serde_json::from_str(request_json)
        .map_err(|e| format!("Invalid portfolio disciplines payload: {e}"))?;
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
    serde_json::to_string(&verdicts).map_err(|e| e.to_string())
}

fn core_compute_dcf_json(request_json: &str) -> Result<String, String> {
    let req: DcfRequest =
        serde_json::from_str(request_json).map_err(|e| format!("Invalid DCF payload: {e}"))?;
    let report = compute_dcf_and_reverse_dcf(&req);
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn core_analyze_trading_psychology_json(request_json: &str) -> Result<String, String> {
    let req: PsychologyAnalysisRequest = serde_json::from_str(request_json)
        .map_err(|e| format!("Invalid psychology payload: {e}"))?;
    let report = analyze_trading_psychology(&req);
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn core_build_canadian_tax_report_json(request_json: &str) -> Result<String, String> {
    let req: CanadianTaxReportRequest = serde_json::from_str(request_json)
        .map_err(|e| format!("Invalid tax report payload: {e}"))?;
    let report = build_canadian_tax_report(&req);
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn core_compute_drip_json(request_json: &str) -> Result<String, String> {
    let req: DripProjectionRequest =
        serde_json::from_str(request_json).map_err(|e| format!("Invalid DRIP payload: {e}"))?;
    let report = compute_drip_income_projection(&req);
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

fn core_run_comparator_json(request_json: &str) -> Result<String, String> {
    let req: RelativeComparatorRequest = serde_json::from_str(request_json)
        .map_err(|e| format!("Invalid comparator payload: {e}"))?;
    let report = run_relative_comparator(&req)?;
    serde_json::to_string(&report).map_err(|e| e.to_string())
}

#[wasm_bindgen]
pub fn wasm_run_backtest_json(request_json: &str) -> Result<String, JsValue> {
    core_run_backtest_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_compare_strategies_json(request_json: &str) -> Result<String, JsValue> {
    core_compare_strategies_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_optimize_strategy_json(request_json: &str) -> Result<String, JsValue> {
    core_optimize_strategy_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_run_portfolio_json(request_json: &str) -> Result<String, JsValue> {
    core_run_portfolio_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_run_screener_json(request_json: &str) -> Result<String, JsValue> {
    core_run_screener_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_build_investor_dossier_json(request_json: &str) -> Result<String, JsValue> {
    core_build_investor_dossier_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_evaluate_portfolio_disciplines_json(request_json: &str) -> Result<String, JsValue> {
    core_evaluate_portfolio_disciplines_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_compute_dcf_json(request_json: &str) -> Result<String, JsValue> {
    core_compute_dcf_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_analyze_trading_psychology_json(request_json: &str) -> Result<String, JsValue> {
    core_analyze_trading_psychology_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_build_canadian_tax_report_json(request_json: &str) -> Result<String, JsValue> {
    core_build_canadian_tax_report_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_compute_drip_json(request_json: &str) -> Result<String, JsValue> {
    core_compute_drip_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn wasm_run_comparator_json(request_json: &str) -> Result<String, JsValue> {
    core_run_comparator_json(request_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub struct WasmPaperBroker {
    inner: PaperBroker,
}

impl WasmPaperBroker {
    fn from_init_json(init_json: &str) -> Result<WasmPaperBroker, String> {
        let init: WasmBrokerInit =
            serde_json::from_str(init_json).map_err(|e| format!("Invalid broker init: {e}"))?;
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

    fn reload_market_inner(&mut self, init_json: &str) -> Result<String, String> {
        let init: WasmBrokerInit =
            serde_json::from_str(init_json).map_err(|e| format!("Invalid reload payload: {e}"))?;
        let seed = init
            .seed
            .unwrap_or_else(|| default_seed_for(&init.symbol, &init.timeframe));
        self.inner.strategy_id = init.strategy_id;
        self.inner.params = init.params;
        self.inner.risk = init.risk;
        self.inner.set_seed(seed);
        self.inner
            .reload_market(init.symbol, init.timeframe, init.data_source, init.candles);
        Ok(self.snapshot_json())
    }

    fn restore_cloud_state_inner(&mut self, payload_json: &str) -> Result<String, String> {
        let data: WasmBrokerCloudRestore = serde_json::from_str(payload_json)
            .map_err(|e| format!("Invalid cloud state payload: {e}"))?;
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

    fn configure_inner(&mut self, cfg_json: &str) -> Result<String, String> {
        let cfg: WasmBrokerConfigUpdate =
            serde_json::from_str(cfg_json).map_err(|e| format!("Invalid config payload: {e}"))?;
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
}

#[wasm_bindgen]
impl WasmPaperBroker {
    #[wasm_bindgen(constructor)]
    pub fn new(init_json: &str) -> Result<WasmPaperBroker, JsValue> {
        Self::from_init_json(init_json).map_err(|e| JsValue::from_str(&e))
    }

    pub fn reload_market(&mut self, init_json: &str) -> Result<String, JsValue> {
        self.reload_market_inner(init_json)
            .map_err(|e| JsValue::from_str(&e))
    }

    pub fn restore_cloud_state(&mut self, payload_json: &str) -> Result<String, JsValue> {
        self.restore_cloud_state_inner(payload_json)
            .map_err(|e| JsValue::from_str(&e))
    }

    pub fn configure(&mut self, cfg_json: &str) -> Result<String, JsValue> {
        self.configure_inner(cfg_json)
            .map_err(|e| JsValue::from_str(&e))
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
        if !price.is_finite() || price <= 0.0 {
            return self.snapshot_json();
        }
        let fallback_ts = self
            .inner
            .candles
            .last()
            .map(|c| c.timestamp + 60)
            .unwrap_or(1_765_000_000);
        let ts = if now_unix_secs.is_finite() && now_unix_secs > 0.0 {
            if now_unix_secs > 1e11 {
                (now_unix_secs / 1000.0) as i64
            } else {
                now_unix_secs as i64
            }
        } else {
            fallback_ts
        };
        self.inner.ingest_live_spot_tick(price, ts);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_wasm_catalog_validation_and_stress_json_exports() {
        let cat: serde_json::Value = serde_json::from_str(&wasm_catalog_json()).unwrap();
        assert_eq!(cat["strategies"].as_array().unwrap().len(), 8);
        assert_eq!(cat["instruments"].as_array().unwrap().len(), 0);

        let val: serde_json::Value =
            serde_json::from_str(&wasm_run_validation_suite_json()).unwrap();
        assert_eq!(val["all_passed"], serde_json::json!(true));
        assert_eq!(val["total_checks"], serde_json::json!(20));

        let stress: Vec<Candle> = serde_json::from_str(&wasm_generate_stress_candles_json(
            "STRESS-REGIME",
            "1d",
            220,
            42.0,
            1_765_000_000.0,
        ))
        .unwrap();
        assert_eq!(stress.len(), 220);
    }

    #[test]
    fn test_wasm_core_json_endpoints_and_error_paths() {
        let candles =
            generate_stress_scenario_candles("STRESS-REGIME", "1d", 240, 42, 1_765_000_000);

        let bt_payload = serde_json::json!({
            "symbol": "STRESS-REGIME",
            "timeframe": "1d",
            "data_source": "Test",
            "candles": candles,
            "strategy_id": "regime_ensemble",
        })
        .to_string();
        let bt_out: serde_json::Value =
            serde_json::from_str(&core_run_backtest_json(&bt_payload).unwrap()).unwrap();
        assert_eq!(bt_out["symbol"], "STRESS-REGIME");

        let cmp_out: serde_json::Value =
            serde_json::from_str(&core_compare_strategies_json(&bt_payload).unwrap()).unwrap();
        assert_eq!(cmp_out["entries"].as_array().unwrap().len(), 8);

        let opt_out: serde_json::Value =
            serde_json::from_str(&core_optimize_strategy_json(&bt_payload).unwrap()).unwrap();
        assert!(opt_out["combinations_evaluated"].as_u64().unwrap() > 0);

        let dcf_payload = serde_json::json!({
            "symbol": "AAPL",
            "current_price": 200.0,
            "fcf_ttm": 100_000_000_000.0,
            "cash_and_equivalents": 50_000_000_000.0,
            "total_debt": 90_000_000_000.0,
            "diluted_shares": 15_000_000_000.0,
            "wacc_pct": 9.0,
            "fcf_growth_pct": 10.0,
            "terminal_growth_pct": 2.75,
            "target_margin_of_safety_pct": 20.0
        })
        .to_string();
        let dcf_out: serde_json::Value =
            serde_json::from_str(&core_compute_dcf_json(&dcf_payload).unwrap()).unwrap();
        assert!(dcf_out["fair_value_per_share"].as_f64().unwrap() > 0.0);

        let drip_payload = serde_json::json!({
            "initial_investment_usd": 25000.0,
            "monthly_contribution_usd": 250.0,
            "starting_yield_pct": 3.5,
            "dividend_growth_pct": 6.0,
            "price_growth_pct": 5.0,
            "years": 10,
            "reinvest_dividends": true,
            "dividend_tax_rate_pct": 15.0
        })
        .to_string();
        let drip_out: serde_json::Value =
            serde_json::from_str(&core_compute_drip_json(&drip_payload).unwrap()).unwrap();
        assert!(drip_out["final_value_drip_usd"].as_f64().unwrap() > 25000.0);

        // Minimal serde-default payloads for DRIP and DCF exercise all serde default helpers
        let drip_defaults_out: serde_json::Value = serde_json::from_str(
            &core_compute_drip_json(r#"{"initial_investment_usd":10000,"starting_yield_pct":3.0}"#)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(drip_defaults_out["years"], 20);
        let dcf_defaults_out: serde_json::Value = serde_json::from_str(
            &core_compute_dcf_json(
                r#"{"symbol":"MSFT","current_price":400,"fcf_ttm":70000000000,"cash_and_equivalents":80000000000,"total_debt":40000000000,"diluted_shares":7500000000}"#,
            )
            .unwrap(),
        )
        .unwrap();
        assert!(dcf_defaults_out["fair_value_per_share"].as_f64().unwrap() > 0.0);

        // Portfolio, Screener, Comparator, Investor Dossier, Portfolio Disciplines, and Psychology
        let c2 = generate_stress_scenario_candles("STRESS-BULL", "1d", 240, 88, 1_765_000_000);
        let port_payload = serde_json::json!({
            "assets": [
                { "symbol": "AAA", "name": "Alpha", "candles": candles },
                { "symbol": "BBB", "name": "Beta", "candles": c2 }
            ]
        })
        .to_string();
        let port_out: serde_json::Value =
            serde_json::from_str(&core_run_portfolio_json(&port_payload).unwrap()).unwrap();
        assert_eq!(port_out["attributions"].as_array().unwrap().len(), 2);

        let scr_out: serde_json::Value =
            serde_json::from_str(&core_run_screener_json(&port_payload).unwrap()).unwrap();
        assert_eq!(scr_out["rows"].as_array().unwrap().len(), 2);

        let cmp_rel_payload = serde_json::json!({
            "assets": [
                { "symbol": "AAA", "name": "Alpha", "candles": candles },
                { "symbol": "BBB", "name": "Beta", "candles": c2 }
            ],
            "risk_free_rate_pct": 4.25
        })
        .to_string();
        let cmp_rel_out: serde_json::Value =
            serde_json::from_str(&core_run_comparator_json(&cmp_rel_payload).unwrap()).unwrap();
        assert_eq!(cmp_rel_out["summaries"].as_array().unwrap().len(), 2);

        let dossier_default_src = serde_json::json!({
            "symbol": "AAPL",
            "candles": candles,
            "fundamentals": { "symbol": "AAPL", "name": "Apple Inc.", "forward_pe": 26.0, "roe_pct": 45.0 }
        })
        .to_string();
        let d_out: serde_json::Value =
            serde_json::from_str(&core_build_investor_dossier_json(&dossier_default_src).unwrap())
                .unwrap();
        assert_eq!(d_out["data_source"], "Live Market Feed");

        let dossier_custom_src = serde_json::json!({
            "symbol": "MSFT",
            "data_source": "Edge Yahoo",
            "candles": candles
        })
        .to_string();
        let d_out2: serde_json::Value =
            serde_json::from_str(&core_build_investor_dossier_json(&dossier_custom_src).unwrap())
                .unwrap();
        assert_eq!(d_out2["data_source"], "Edge Yahoo");

        let disc_payload = serde_json::json!({
            "symbols": ["AAPL", "VOO", "BTC-USD"],
            "portfolio_vol_pct": 18.5,
            "portfolio_sharpe": 1.3,
            "diversification_benefit_pct": 12.0,
            "weighted_forward_pe": 22.0,
            "weighted_roe_pct": 24.0,
            "weighted_dividend_yield_pct": 1.8,
            "portfolio_return_pct": 19.0
        })
        .to_string();
        let disc_out: serde_json::Value =
            serde_json::from_str(&core_evaluate_portfolio_disciplines_json(&disc_payload).unwrap())
                .unwrap();
        assert_eq!(disc_out.as_array().unwrap().len(), 10);

        let psych_payload = serde_json::json!({
            "lot_method": "acb",
            "fills": [
                { "id": "f1", "broker": "Wealthsimple", "account_label": "TFSA", "symbol": "NVDA", "side": "buy", "quantity": 5.0, "price": 100.0, "fee": 0.0, "currency": "USD", "executed_at": "2026-01-05" },
                { "id": "f2", "broker": "Wealthsimple", "account_label": "TFSA", "symbol": "NVDA", "side": "sell", "quantity": 5.0, "price": 125.0, "fee": 0.0, "currency": "USD", "executed_at": "2026-01-25" }
            ],
            "market_series": {},
            "journal_entries": []
        })
        .to_string();
        let psych_out: serde_json::Value =
            serde_json::from_str(&core_analyze_trading_psychology_json(&psych_payload).unwrap())
                .unwrap();
        assert_eq!(psych_out["lot_method"], "acb");
        assert_eq!(psych_out["summary"]["closed_round_trips"], 1);

        let tax_payload = serde_json::json!({
            "fills": [
                { "account_label": "Personal", "symbol": "RY.TO", "side": "buy", "quantity": 10.0, "price": 100.0, "currency": "CAD", "executed_at": "2026-01-05" },
                { "account_label": "Personal", "symbol": "RY.TO", "side": "sell", "quantity": 10.0, "price": 110.0, "currency": "CAD", "executed_at": "2026-03-05" }
            ],
            "as_of_date": "2026-12-30"
        })
        .to_string();
        let tax_out: serde_json::Value =
            serde_json::from_str(&core_build_canadian_tax_report_json(&tax_payload).unwrap())
                .unwrap();
        assert_eq!(tax_out["tax_year"], 2026);
        assert_eq!(tax_out["summary"]["net_capital_gain_cad"], 100.0);
        assert!(wasm_build_canadian_tax_report_json(&tax_payload).is_ok());
        assert!(core_build_canadian_tax_report_json("{bad").is_err());

        // Zero seed triggers default_seed_for fallback
        let default_seed_stress: Vec<Candle> = serde_json::from_str(
            &wasm_generate_stress_candles_json("STRESS-BULL", "1d", 100, 0.0, 1_765_000_000.0),
        )
        .unwrap();
        assert_eq!(default_seed_stress.len(), 120); // clamped from 100 -> 120

        // Malformed JSON payloads return clean Err strings across all core endpoints
        assert!(core_run_backtest_json("{bad json").is_err());
        assert!(core_compare_strategies_json("{bad json").is_err());
        assert!(core_optimize_strategy_json("{bad json").is_err());
        assert!(core_run_portfolio_json("{}").is_err());
        assert!(core_run_screener_json("{bad").is_err());
        assert!(core_build_investor_dossier_json("{bad").is_err());
        assert!(core_evaluate_portfolio_disciplines_json("{bad").is_err());
        assert!(core_compute_dcf_json("{}").is_err());
        assert!(core_analyze_trading_psychology_json("{bad").is_err());
        assert!(core_compute_drip_json("{bad").is_err());
        assert!(core_run_comparator_json("{}").is_err());
    }

    #[test]
    fn test_wasm_paper_broker_lifecycle_seed_and_tick_guards() {
        let candles =
            generate_stress_scenario_candles("STRESS-REGIME", "1h", 140, 42, 1_765_000_000);
        let init_json = serde_json::json!({
            "symbol": "TEST-USD",
            "timeframe": "1h",
            "data_source": "UnitTest",
            "candles": candles,
            "seed": 777
        })
        .to_string();
        assert!(WasmPaperBroker::from_init_json("{bad").is_err());

        // Omit seed to cover default_seed_for fallback on both init and reload
        let init_no_seed = serde_json::json!({
            "symbol": "TEST-USD",
            "timeframe": "1h",
            "data_source": "UnitTest",
            "candles": candles
        })
        .to_string();
        let mut broker = WasmPaperBroker::from_init_json(&init_no_seed).unwrap();
        let started: serde_json::Value = serde_json::from_str(&broker.set_running(true)).unwrap();
        assert_eq!(started["running"], true);
        let paused: serde_json::Value = serde_json::from_str(&broker.set_running(false)).unwrap();
        assert_eq!(paused["running"], false);

        // Flatten when no open position logs info without failing
        let flat_empty: serde_json::Value = serde_json::from_str(&broker.flatten()).unwrap();
        assert!(flat_empty["open_position"].is_null());

        let snap1: serde_json::Value = serde_json::from_str(&broker.step_simulated(false)).unwrap();
        let before_px = snap1["last_price"].as_f64().unwrap();

        // NaN, negative, seconds, milliseconds, and fallback-timestamp tick paths
        let nan_snap: serde_json::Value =
            serde_json::from_str(&broker.ingest_spot_tick(f64::NAN, 1_765_500_000.0)).unwrap();
        assert_eq!(nan_snap["last_price"].as_f64().unwrap(), before_px);
        let neg_snap: serde_json::Value =
            serde_json::from_str(&broker.ingest_spot_tick(-10.0, 1_765_500_000.0)).unwrap();
        assert_eq!(neg_snap["last_price"].as_f64().unwrap(), before_px);

        let sec_snap: serde_json::Value =
            serde_json::from_str(&broker.ingest_spot_tick(before_px * 1.005, 1_765_500_000.0))
                .unwrap();
        assert!((sec_snap["last_price"].as_f64().unwrap() - before_px * 1.005).abs() < 1e-6);

        let fallback_ts_snap: serde_json::Value =
            serde_json::from_str(&broker.ingest_spot_tick(before_px * 1.008, 0.0)).unwrap();
        assert!(
            (fallback_ts_snap["last_price"].as_f64().unwrap() - before_px * 1.008).abs() < 1e-6
        );

        let ms_snap: serde_json::Value =
            serde_json::from_str(&broker.ingest_spot_tick(before_px * 1.01, 1_765_510_000_000.0))
                .unwrap();
        assert!((ms_snap["last_price"].as_f64().unwrap() - before_px * 1.01).abs() < 1e-6);

        // Reload honors seed and resets session cleanly; malformed reload returns Err
        assert!(broker.reload_market_inner("{bad").is_err());
        let reloaded: serde_json::Value =
            serde_json::from_str(&broker.reload_market_inner(&init_no_seed).unwrap()).unwrap();
        assert_eq!(reloaded["ticks_processed"], 0);
        let reloaded_seeded: serde_json::Value =
            serde_json::from_str(&broker.reload_market_inner(&init_json).unwrap()).unwrap();
        assert_eq!(reloaded_seeded["ticks_processed"], 0);

        // Restore cloud state + hibernation metadata + malformed error path
        assert!(broker.restore_cloud_state_inner("{bad").is_err());
        let restore_payload = serde_json::json!({
            "cash": 42_500.0,
            "open_position": null,
            "trades": [],
            "pending_order": null,
            "subticks_in_bar": 2,
            "ticks_processed": 75,
            "circuit_breaker_triggered": false,
            "max_drawdown_pct": 4.2,
            "peak_equity": 45_000.0,
            "benchmark_base_price": 100.0
        })
        .to_string();
        let restored: serde_json::Value =
            serde_json::from_str(&broker.restore_cloud_state_inner(&restore_payload).unwrap())
                .unwrap();
        assert_eq!(restored["ticks_processed"], 75);
        assert!((restored["cash"].as_f64().unwrap() - 42_500.0).abs() < 1e-6);

        // Configure params, risk, feed_mode, speed_multiplier, strategy_id + malformed error path
        assert!(broker.configure_inner("{bad").is_err());
        let full_cfg = serde_json::json!({
            "params": StrategyParameters::default(),
            "risk": ExecutionRiskConfig { initial_capital: 50.0, ..ExecutionRiskConfig::default() },
            "speed_multiplier": 99,
            "feed_mode": "live_exchange_quote",
            "strategy_id": "ema_regime"
        })
        .to_string();
        let cfg_snap: serde_json::Value =
            serde_json::from_str(&broker.configure_inner(&full_cfg).unwrap()).unwrap();
        assert_eq!(cfg_snap["speed_multiplier"], 20); // clamped to 20
        assert_eq!(cfg_snap["strategy_id"], "ema_regime");

        let bought: serde_json::Value =
            serde_json::from_str(&broker.place_manual_order("buy", 1000.0)).unwrap();
        assert!(bought["open_position"].is_object());
        let flat: serde_json::Value = serde_json::from_str(&broker.flatten()).unwrap();
        assert!(flat["open_position"].is_null());
    }
}
