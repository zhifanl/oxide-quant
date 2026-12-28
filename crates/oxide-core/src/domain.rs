use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Candle {
    pub timestamp: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarketRegime {
    TrendingBull,
    TrendingBear,
    Ranging,
    VolatilitySqueeze,
    HighVolatility,
}

impl MarketRegime {
    pub fn label(&self) -> &'static str {
        match self {
            MarketRegime::TrendingBull => "Trending Bull",
            MarketRegime::TrendingBear => "Trending Bear",
            MarketRegime::Ranging => "Ranging / Mean-Reverting",
            MarketRegime::VolatilitySqueeze => "Volatility Squeeze (Coiling)",
            MarketRegime::HighVolatility => "High-Volatility Shock",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StrategyId {
    RegimeEnsemble,
    EmaRegime,
    BbRsiReversion,
    DonchianTurtle,
    MacdSqueeze,
}

impl StrategyId {
    pub fn all() -> &'static [StrategyId] {
        &[
            StrategyId::RegimeEnsemble,
            StrategyId::EmaRegime,
            StrategyId::BbRsiReversion,
            StrategyId::DonchianTurtle,
            StrategyId::MacdSqueeze,
        ]
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            StrategyId::RegimeEnsemble => "Adaptive Regime Ensemble",
            StrategyId::EmaRegime => "Dual EMA + Macro Regime",
            StrategyId::BbRsiReversion => "Bollinger + RSI Reversion",
            StrategyId::DonchianTurtle => "Donchian ATR Breakout",
            StrategyId::MacdSqueeze => "MACD Volatility Squeeze",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct StrategyMeta {
    pub id: StrategyId,
    pub name: &'static str,
    pub category: &'static str,
    pub summary: &'static str,
    pub entry_rule: &'static str,
    pub exit_rule: &'static str,
    pub expected_profile: &'static str,
    pub ideal_regime: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct SymbolOption {
    pub symbol: &'static str,
    pub name: &'static str,
    pub kind: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct CatalogResponse {
    pub engine_version: &'static str,
    pub strategies: Vec<StrategyMeta>,
    pub default_params: StrategyParams,
    pub default_risk: RiskConfig,
    pub symbols: Vec<SymbolOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct StrategyParams {
    pub fast_period: usize,
    pub slow_period: usize,
    pub regime_period: usize,
    pub rsi_period: usize,
    pub rsi_oversold: f64,
    pub rsi_overbought: f64,
    pub bb_period: usize,
    pub bb_std_dev: f64,
    pub donchian_period: usize,
    pub adx_period: usize,
    pub adx_trend_threshold: f64,
}

impl Default for StrategyParams {
    fn default() -> Self {
        Self {
            fast_period: 20,
            slow_period: 50,
            regime_period: 120,
            rsi_period: 14,
            rsi_oversold: 32.0,
            rsi_overbought: 68.0,
            bb_period: 20,
            bb_std_dev: 2.0,
            donchian_period: 20,
            adx_period: 14,
            adx_trend_threshold: 23.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct RiskConfig {
    pub initial_capital: f64,
    pub risk_per_trade_pct: f64,
    pub max_position_pct: f64,
    pub atr_period: usize,
    pub atr_stop_mult: f64,
    pub take_profit_atr_mult: Option<f64>,
    pub fee_bps: f64,
    pub slippage_bps: f64,
    pub max_drawdown_circuit_breaker_pct: f64,
}

impl Default for RiskConfig {
    fn default() -> Self {
        Self {
            initial_capital: 10_000.0,
            risk_per_trade_pct: 1.5,
            max_position_pct: 95.0,
            atr_period: 14,
            atr_stop_mult: 2.2,
            take_profit_atr_mult: Some(4.5),
            fee_bps: 5.0,
            slippage_bps: 2.0,
            max_drawdown_circuit_breaker_pct: 22.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum SignalAction {
    Hold,
    EnterLong {
        reason: String,
        confidence: f64,
        stop_atr_mult: f64,
        target_atr_mult: Option<f64>,
        trailing_stop: bool,
    },
    ExitLong {
        reason: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndicatorPoint {
    pub timestamp: i64,
    pub ema_fast: Option<f64>,
    pub ema_slow: Option<f64>,
    pub sma_regime: Option<f64>,
    pub bb_upper: Option<f64>,
    pub bb_middle: Option<f64>,
    pub bb_lower: Option<f64>,
    pub bb_bandwidth_pct: Option<f64>,
    pub is_squeeze: bool,
    pub donchian_upper: Option<f64>,
    pub donchian_lower: Option<f64>,
    pub macd_line: Option<f64>,
    pub macd_signal: Option<f64>,
    pub macd_hist: Option<f64>,
    pub rsi: Option<f64>,
    pub atr: Option<f64>,
    pub adx: Option<f64>,
    pub z_score: Option<f64>,
    pub regime: MarketRegime,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenPosition {
    pub entry_time: i64,
    pub entry_bar: usize,
    pub entry_price: f64,
    pub quantity: f64,
    pub stop_loss: f64,
    pub take_profit: Option<f64>,
    pub highest_price: f64,
    pub trailing_stop: bool,
    pub stop_atr_mult: f64,
    pub entry_fee: f64,
    pub entry_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TradeRecord {
    pub id: usize,
    pub strategy: String,
    pub entry_time: i64,
    pub exit_time: i64,
    pub entry_price: f64,
    pub exit_price: f64,
    pub quantity: f64,
    pub notional: f64,
    pub gross_pnl: f64,
    pub fees_paid: f64,
    pub net_pnl: f64,
    pub return_pct: f64,
    pub bars_held: usize,
    pub entry_reason: String,
    pub exit_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EquityPoint {
    pub timestamp: i64,
    pub equity: f64,
    pub benchmark_equity: f64,
    pub drawdown_pct: f64,
    pub position_value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PerformanceMetrics {
    pub total_return_pct: f64,
    pub benchmark_return_pct: f64,
    pub alpha_pct: f64,
    pub cagr_pct: f64,
    pub sharpe_ratio: f64,
    pub sortino_ratio: f64,
    pub calmar_ratio: f64,
    pub max_drawdown_pct: f64,
    pub win_rate_pct: f64,
    pub profit_factor: f64,
    pub expectancy_usd: f64,
    pub avg_win_pct: f64,
    pub avg_loss_pct: f64,
    pub total_trades: usize,
    pub exposure_pct: f64,
    pub final_equity: f64,
    pub total_fees_usd: f64,
    pub circuit_breaker_triggered: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalkForwardReport {
    pub split_index: usize,
    pub split_timestamp: i64,
    pub in_sample_ratio_pct: f64,
    pub in_sample_metrics: PerformanceMetrics,
    pub out_of_sample_metrics: PerformanceMetrics,
    pub stability_score: f64,
    pub verdict: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonteCarloFan {
    pub p5: Vec<f64>,
    pub p25: Vec<f64>,
    pub p50: Vec<f64>,
    pub p75: Vec<f64>,
    pub p95: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonteCarloReport {
    pub simulations: usize,
    pub horizon_trades: usize,
    pub median_final_equity: f64,
    pub p5_final_equity: f64,
    pub p95_final_equity: f64,
    pub median_return_pct: f64,
    pub p95_max_drawdown_pct: f64,
    pub prob_profit_pct: f64,
    pub fan: MonteCarloFan,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacktestResult {
    pub symbol: String,
    pub timeframe: String,
    pub data_source: String,
    pub strategy_id: StrategyId,
    pub strategy_name: String,
    pub metrics: PerformanceMetrics,
    pub walk_forward: WalkForwardReport,
    pub monte_carlo: MonteCarloReport,
    pub candles: Vec<Candle>,
    pub indicators: Vec<IndicatorPoint>,
    pub equity_curve: Vec<EquityPoint>,
    pub trades: Vec<TradeRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StrategyComparisonEntry {
    pub strategy_id: StrategyId,
    pub strategy_name: String,
    pub category: String,
    pub metrics: PerformanceMetrics,
    pub oos_sharpe: f64,
    pub oos_return_pct: f64,
    pub equity_curve: Vec<EquityPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StrategyComparisonResult {
    pub symbol: String,
    pub timeframe: String,
    pub data_source: String,
    pub benchmark_return_pct: f64,
    pub entries: Vec<StrategyComparisonEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LiveFeedMode {
    SimulatedAccel,
    CoinbaseLive,
}
