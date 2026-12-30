use serde::{Deserialize, Serialize};

/// Standard OHLCV market bar (Unix timestamp in UTC seconds).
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
pub enum AssetSector {
    PassiveEtf,
    FixedIncomeCommodity,
    MutualFund,
    InformationTechnology,
    TechnologySemis,
    Healthcare,
    Consumer,
    Financials,
    IndustrialsEnergy,
    CommunicationUtilities,
    RealEstateMaterials,
    CryptoSpot,
    StressScenario,
    #[serde(alias = "equities", other)]
    ListedEquity,
}

impl AssetSector {
    pub fn label(&self) -> &'static str {
        match self {
            AssetSector::PassiveEtf => "Broad & Thematic ETFs",
            AssetSector::FixedIncomeCommodity => "Fixed Income, Treasury & Commodity ETFs",
            AssetSector::MutualFund => "Open-End Mutual Funds",
            AssetSector::InformationTechnology => "Software & IT Services",
            AssetSector::TechnologySemis => "Semiconductors & AI Hardware",
            AssetSector::Healthcare => "Healthcare, Biotech & MedTech",
            AssetSector::Consumer => "Consumer Discretionary & Staples",
            AssetSector::Financials => "Financials, Banks & Capital Markets",
            AssetSector::IndustrialsEnergy => "Industrials, Aerospace & Energy",
            AssetSector::CommunicationUtilities => "Media, Telecom & Utilities",
            AssetSector::RealEstateMaterials => "Real Estate (REITs) & Materials",
            AssetSector::CryptoSpot => "Digital Assets (24/7)",
            AssetSector::StressScenario => "Controlled Stress Lab",
            AssetSector::ListedEquity => "Listed Equities",
        }
    }

    /// Standard trading days per year used for Sharpe/Sortino/Volatility annualization.
    pub fn trading_days_per_year(&self) -> f64 {
        match self {
            AssetSector::CryptoSpot => 365.25,
            _ => 252.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketInstrument {
    pub symbol: String,
    pub name: String,
    pub universe: String,
    pub issuer_or_industry: String,
    pub sector: AssetSector,
    pub sector_label: String,
    #[serde(default)]
    pub provider: String,
    pub trading_days_per_year: f64,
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
    KamaAdaptive,
    VwapInstitutional,
    HurstMomentum,
}

impl StrategyId {
    pub fn all() -> &'static [StrategyId] {
        &[
            StrategyId::RegimeEnsemble,
            StrategyId::EmaRegime,
            StrategyId::BbRsiReversion,
            StrategyId::DonchianTurtle,
            StrategyId::MacdSqueeze,
            StrategyId::KamaAdaptive,
            StrategyId::VwapInstitutional,
            StrategyId::HurstMomentum,
        ]
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            StrategyId::RegimeEnsemble => "Adaptive Regime Ensemble",
            StrategyId::EmaRegime => "Dual EMA + Macro Regime",
            StrategyId::BbRsiReversion => "Bollinger + RSI Reversion",
            StrategyId::DonchianTurtle => "Donchian ATR Breakout",
            StrategyId::MacdSqueeze => "MACD Volatility Squeeze",
            StrategyId::KamaAdaptive => "Kaufman Adaptive (KAMA) Trend",
            StrategyId::VwapInstitutional => "Rolling VWAP Institutional Reclaim",
            StrategyId::HurstMomentum => "Fractal Hurst & OU Regime Filter",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct StrategyMetadata {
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
pub struct CatalogResponse {
    pub engine_version: &'static str,
    pub execution_model: &'static str,
    pub strategies: Vec<StrategyMetadata>,
    pub default_params: StrategyParameters,
    pub default_risk: ExecutionRiskConfig,
    pub instruments: Vec<MarketInstrument>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct StrategyParameters {
    #[serde(alias = "fast_period")]
    pub fast_ema_period: usize,
    #[serde(alias = "slow_period")]
    pub slow_ema_period: usize,
    #[serde(alias = "regime_period")]
    pub macro_sma_period: usize,
    pub rsi_period: usize,
    pub rsi_oversold: f64,
    pub rsi_overbought: f64,
    #[serde(alias = "bb_period")]
    pub bollinger_period: usize,
    #[serde(alias = "bb_std_dev")]
    pub bollinger_std_dev: f64,
    pub donchian_period: usize,
    pub adx_period: usize,
    pub adx_trend_threshold: f64,
}

impl Default for StrategyParameters {
    fn default() -> Self {
        Self {
            fast_ema_period: 20,
            slow_ema_period: 50,
            macro_sma_period: 120,
            rsi_period: 14,
            rsi_oversold: 34.0,
            rsi_overbought: 68.0,
            bollinger_period: 20,
            bollinger_std_dev: 2.0,
            donchian_period: 20,
            adx_period: 14,
            adx_trend_threshold: 23.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PositionSizingMode {
    #[default]
    AtrRiskParity,
    VolatilityTarget,
    HalfKelly,
    CvarTailParity,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum TradeDirectionMode {
    #[default]
    LongOnly,
    LongShort,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ExecutionRiskConfig {
    pub initial_capital: f64,
    pub risk_per_trade_pct: f64,
    pub max_position_pct: f64,
    pub atr_period: usize,
    #[serde(alias = "atr_stop_mult")]
    pub atr_stop_multiplier: f64,
    #[serde(alias = "take_profit_atr_mult")]
    pub take_profit_atr_multiplier: Option<f64>,
    #[serde(alias = "fee_bps")]
    pub commission_bps: f64,
    pub spread_bps: f64,
    pub slippage_bps: f64,
    pub market_impact_coeff: f64,
    pub risk_free_rate_pct: f64,
    pub max_drawdown_circuit_breaker_pct: f64,
    pub position_sizing_mode: PositionSizingMode,
    pub target_volatility_pct: f64,
    pub trade_direction_mode: TradeDirectionMode,
    pub short_borrow_bps: f64,
}

impl Default for ExecutionRiskConfig {
    fn default() -> Self {
        Self {
            initial_capital: 10_000.0,
            risk_per_trade_pct: 2.0,
            max_position_pct: 95.0,
            atr_period: 14,
            atr_stop_multiplier: 2.8,
            take_profit_atr_multiplier: Some(5.0),
            commission_bps: 4.0,
            spread_bps: 1.5,
            slippage_bps: 1.5,
            market_impact_coeff: 12.0,
            risk_free_rate_pct: 3.5,
            max_drawdown_circuit_breaker_pct: 22.0,
            position_sizing_mode: PositionSizingMode::AtrRiskParity,
            target_volatility_pct: 15.0,
            trade_direction_mode: TradeDirectionMode::LongOnly,
            short_borrow_bps: 50.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum SignalAction {
    Hold,
    EnterLong {
        reason: String,
        confidence: f64,
        stop_atr_multiplier: f64,
        target_atr_multiplier: Option<f64>,
        trailing_stop: bool,
    },
    ExitLong {
        reason: String,
    },
}

/// Order generated at the close of bar `T` and queued for execution at `bar[T + 1].open`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum PendingOrder {
    EnterLong {
        signal_time: i64,
        signal_atr: f64,
        reason: String,
        confidence: f64,
        stop_atr_multiplier: f64,
        target_atr_multiplier: Option<f64>,
        trailing_stop: bool,
    },
    ExitLong {
        signal_time: i64,
        reason: String,
    },
    EnterShort {
        signal_time: i64,
        signal_atr: f64,
        reason: String,
        confidence: f64,
        stop_atr_multiplier: f64,
        target_atr_multiplier: Option<f64>,
        trailing_stop: bool,
    },
    ExitShort {
        signal_time: i64,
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
    #[serde(default)]
    pub kama: Option<f64>,
    #[serde(default)]
    pub efficiency_ratio: Option<f64>,
    #[serde(default)]
    pub rolling_vwap: Option<f64>,
    #[serde(default)]
    pub hurst_exponent: Option<f64>,
    #[serde(default)]
    pub ou_half_life: Option<f64>,
    pub regime: MarketRegime,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenPosition {
    pub signal_time: i64,
    pub entry_time: i64,
    pub entry_bar: usize,
    pub entry_price: f64,
    pub quantity: f64,
    pub stop_loss: f64,
    pub take_profit: Option<f64>,
    pub highest_price: f64,
    pub trailing_stop: bool,
    pub stop_atr_multiplier: f64,
    pub entry_commission: f64,
    pub entry_impact_bps: f64,
    pub entry_reason: String,
    #[serde(default)]
    pub is_short: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TradeRecord {
    pub id: usize,
    pub strategy: String,
    pub signal_time: i64,
    pub entry_time: i64,
    pub exit_time: i64,
    pub entry_price: f64,
    pub exit_price: f64,
    pub quantity: f64,
    pub notional: f64,
    pub gross_pnl: f64,
    pub fees_paid: f64,
    pub slippage_impact_bps: f64,
    pub net_pnl: f64,
    pub return_pct: f64,
    pub bars_held: usize,
    pub entry_reason: String,
    pub exit_reason: String,
    #[serde(default)]
    pub is_short: bool,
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
pub struct RollingMetricPoint {
    pub timestamp: i64,
    pub rolling_sharpe: Option<f64>,
    pub rolling_volatility_pct: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonthlyReturnRow {
    pub year: i32,
    pub months: [Option<f64>; 12],
    pub ytd_pct: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct PerformanceMetrics {
    pub total_return_pct: f64,
    pub benchmark_return_pct: f64,
    pub alpha_pct: f64,
    pub beta: f64,
    pub information_ratio: f64,
    pub cagr_pct: f64,
    pub annualized_volatility_pct: f64,
    pub sharpe_ratio: f64,
    pub probabilistic_sharpe_pct: f64,
    pub deflated_sharpe_pct: f64,
    pub sortino_ratio: f64,
    pub calmar_ratio: f64,
    pub omega_ratio: f64,
    pub martin_ratio: f64,
    pub tail_ratio: f64,
    pub hurst_exponent: f64,
    pub half_life_bars: f64,
    pub kelly_fraction_pct: f64,
    pub max_drawdown_pct: f64,
    pub max_drawdown_duration_bars: usize,
    pub ulcer_index: f64,
    pub var_95_pct: f64,
    pub cvar_95_pct: f64,
    pub return_skewness: f64,
    pub excess_kurtosis: f64,
    pub win_rate_pct: f64,
    pub profit_factor: f64,
    pub expectancy_usd: f64,
    pub avg_win_pct: f64,
    pub avg_loss_pct: f64,
    pub total_trades: usize,
    pub exposure_pct: f64,
    pub final_equity: f64,
    #[serde(default)]
    pub cash_interest_usd: f64,
    pub total_fees_usd: f64,
    pub avg_impact_bps: f64,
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
pub struct ParameterSensitivityCell {
    pub fast_ema_period: usize,
    pub atr_stop_multiplier: f64,
    pub total_return_pct: f64,
    pub sharpe_ratio: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParameterSensitivityReport {
    pub cells: Vec<ParameterSensitivityCell>,
    pub profitable_neighbors_pct: f64,
    pub plateau_verdict: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ValidationCheckResult {
    pub id: String,
    pub name: String,
    pub category: String,
    pub passed: bool,
    pub measured_value: String,
    pub standard_requirement: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineValidationReport {
    pub all_passed: bool,
    pub passed_count: usize,
    pub total_checks: usize,
    pub checks: Vec<ValidationCheckResult>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ValidationBadgeCheck {
    pub label: String,
    pub status: String, // pass | warn | fail
    pub detail: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ValidationBadge {
    pub grade: String,
    pub score: f64,
    pub summary: String,
    pub bars: usize,
    pub total_trades: usize,
    pub oos_trades: usize,
    pub oos_sharpe: f64,
    pub deflated_sharpe_pct: f64,
    pub dsr_trials_assumed: usize,
    pub profitable_neighbors_pct: f64,
    pub friction_bps: f64,
    pub synthetic_data: bool,
    pub checks: Vec<ValidationBadgeCheck>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacktestResult {
    pub symbol: String,
    pub instrument_name: String,
    pub sector_label: String,
    pub timeframe: String,
    pub data_source: String,
    pub execution_model: String,
    pub strategy_id: StrategyId,
    pub strategy_name: String,
    pub metrics: PerformanceMetrics,
    #[serde(default)]
    pub validation_badge: ValidationBadge,
    pub walk_forward: WalkForwardReport,
    pub monte_carlo: MonteCarloReport,
    pub sensitivity: ParameterSensitivityReport,
    pub monthly_returns: Vec<MonthlyReturnRow>,
    pub rolling_metrics: Vec<RollingMetricPoint>,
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
    pub instrument_name: String,
    pub timeframe: String,
    pub data_source: String,
    pub benchmark_return_pct: f64,
    pub entries: Vec<StrategyComparisonEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LiveFeedMode {
    SimulatedTicks,
    LiveExchangeQuote,
}
