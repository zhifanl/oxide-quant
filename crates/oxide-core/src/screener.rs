use crate::catalog::market_instruments;
use crate::indicators::build_indicators;
use crate::portfolio::AssetSeriesInput;
use crate::strategies::evaluate_signal;
use crate::types::{
    ExecutionRiskConfig, MarketRegime, SignalAction, StrategyId, StrategyParameters,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenerRow {
    pub symbol: String,
    pub name: String,
    pub universe: String,
    pub issuer_or_industry: String,
    pub last_price: f64,
    pub return_1d_pct: f64,
    pub return_20d_pct: f64,
    pub return_60d_pct: f64,
    pub annualized_volatility_pct: f64,
    pub rsi_14: f64,
    pub adx_14: f64,
    pub z_score_20: f64,
    pub bb_bandwidth_pct: f64,
    pub is_squeeze: bool,
    pub regime: MarketRegime,
    pub regime_label: String,
    pub signal_badge: String,
    pub composite_alpha_score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenerReport {
    pub scanned_count: usize,
    pub bull_regime_count: usize,
    pub squeeze_count: usize,
    pub actionable_signals_count: usize,
    pub rows: Vec<ScreenerRow>,
}

/// Default representative cross-asset universe for the Market Pulse & Factor Screener.
pub fn default_screener_symbols() -> &'static [&'static str] {
    &[
        "SPY", "QQQM", "VOO", "SCHD", "SOXX", "XLK", "XLV", "XLF", "TLT", "GLD", "FXAIX", "FCNTX",
        "FKDNX", "FKIQX", "OPPAX", "VFIAX", "NVDA", "MSFT", "AAPL", "AVGO", "COST", "NFLX", "PANW",
        "LLY", "UNH", "JPM", "BRK.B", "CAT", "XOM", "BTC-USD", "ETH-USD", "SOL-USD",
    ]
}

/// Cross-Sectional Multi-Factor & Regime Screener:
/// Computes point-in-time momentum (1D/20D/60D), annualized volatility, Wilder RSI & ADX,
/// Bollinger Bandwidth Squeeze state, Z-score, and active signal conviction across a basket of securities.
pub fn run_multi_factor_screener(
    assets: &[AssetSeriesInput],
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> ScreenerReport {
    let catalog = market_instruments();
    let mut rows = Vec::with_capacity(assets.len());
    let mut bull_regime_count = 0_usize;
    let mut squeeze_count = 0_usize;
    let mut actionable_signals_count = 0_usize;

    for asset in assets {
        let candles = &asset.candles;
        if candles.len() < 35 {
            continue;
        }
        let n = candles.len();
        let sym = asset.symbol.trim().to_uppercase();

        let (name, universe, issuer, ann_days) =
            if let Some(inst) = catalog.iter().find(|i| i.symbol == sym) {
                (
                    inst.name.to_string(),
                    inst.universe.to_string(),
                    inst.issuer_or_industry.to_string(),
                    inst.trading_days_per_year,
                )
            } else {
                let days = if sym.ends_with("-USD") || sym.ends_with("USDT") {
                    365.25
                } else {
                    252.0
                };
                (
                    format!("{sym} (Custom Security)"),
                    "Custom".to_string(),
                    "Live Market Feed".to_string(),
                    days,
                )
            };

        let indicators = build_indicators(candles, params, risk);
        let last_c = &candles[n - 1];
        let last_ind = &indicators[n - 1];

        let prev_1 = candles[n.saturating_sub(2)].close.max(1e-9);
        let prev_20 = candles[n.saturating_sub(21)].close.max(1e-9);
        let prev_60 = candles[n.saturating_sub(61)].close.max(1e-9);

        let ret_1d = ((last_c.close / prev_1) - 1.0) * 100.0;
        let ret_20d = ((last_c.close / prev_20) - 1.0) * 100.0;
        let ret_60d = ((last_c.close / prev_60) - 1.0) * 100.0;

        // Trailing 30-bar annualized volatility
        let start_v = n.saturating_sub(31);
        let mut rets = Vec::with_capacity(30);
        for i in (start_v + 1)..n {
            let p0 = candles[i - 1].close.max(1e-9);
            rets.push((candles[i].close - p0) / p0);
        }
        let mean = if rets.is_empty() {
            0.0
        } else {
            rets.iter().sum::<f64>() / rets.len() as f64
        };
        let var = if rets.is_empty() {
            0.0
        } else {
            rets.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / rets.len() as f64
        };
        let ann_vol = (var.sqrt() * ann_days.sqrt() * 100.0).max(1.0);

        let rsi = last_ind.rsi.unwrap_or(50.0);
        let adx = last_ind.adx.unwrap_or(18.0);
        let z_score = last_ind.z_score.unwrap_or(0.0);
        let bb_bw = last_ind.bb_bandwidth_pct.unwrap_or(4.0);
        let is_squeeze = last_ind.is_squeeze;

        if last_ind.regime == MarketRegime::TrendingBull {
            bull_regime_count += 1;
        }
        if is_squeeze {
            squeeze_count += 1;
        }

        let sig = evaluate_signal(strategy_id, n - 1, candles, &indicators, params, risk, None);
        let signal_badge = match sig {
            SignalAction::EnterLong { .. } => {
                actionable_signals_count += 1;
                "ENTRY_SIGNAL".to_string()
            }
            SignalAction::ExitLong { .. } => "TAKE_PROFIT_WARN".to_string(),
            SignalAction::Hold => {
                if is_squeeze && ret_20d >= 0.0 {
                    actionable_signals_count += 1;
                    "SQUEEZE_COIL".to_string()
                } else if rsi <= 34.0 && z_score <= -1.4 {
                    actionable_signals_count += 1;
                    "OVERSOLD_SETUP".to_string()
                } else if last_ind.regime == MarketRegime::TrendingBull && adx >= 25.0 {
                    "TREND_LEADER".to_string()
                } else {
                    "NEUTRAL".to_string()
                }
            }
        };

        // Risk-adjusted composite factor score (-100 .. +100)
        let vol_norm = ann_vol.max(8.0);
        let mom_factor = ((0.55 * ret_20d + 0.45 * ret_60d) / vol_norm) * 28.0;
        let trend_bonus = match last_ind.regime {
            MarketRegime::TrendingBull => 14.0 + (adx - 20.0).clamp(0.0, 20.0) * 0.4,
            MarketRegime::VolatilitySqueeze => 10.0,
            MarketRegime::Ranging => 0.0,
            MarketRegime::TrendingBear => -15.0,
            MarketRegime::HighVolatility => -10.0,
        };
        let reversion_adj = if rsi < 33.0 {
            8.0
        } else if rsi > 76.0 {
            -6.0
        } else {
            0.0
        };
        let alpha_score = (mom_factor + trend_bonus + reversion_adj).clamp(-99.0, 99.0);

        rows.push(ScreenerRow {
            symbol: sym,
            name,
            universe,
            issuer_or_industry: issuer,
            last_price: round2(last_c.close),
            return_1d_pct: round2(ret_1d),
            return_20d_pct: round2(ret_20d),
            return_60d_pct: round2(ret_60d),
            annualized_volatility_pct: round2(ann_vol),
            rsi_14: round2(rsi),
            adx_14: round2(adx),
            z_score_20: round2(z_score),
            bb_bandwidth_pct: round2(bb_bw),
            is_squeeze,
            regime: last_ind.regime,
            regime_label: last_ind.regime.label().to_string(),
            signal_badge,
            composite_alpha_score: round2(alpha_score),
        });
    }

    rows.sort_by(|a, b| {
        b.composite_alpha_score
            .partial_cmp(&a.composite_alpha_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    ScreenerReport {
        scanned_count: rows.len(),
        bull_regime_count,
        squeeze_count,
        actionable_signals_count,
        rows,
    }
}

fn round2(v: f64) -> f64 {
    if v.is_finite() {
        (v * 100.0).round() / 100.0
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stress_scenarios::generate_stress_scenario_candles;

    #[test]
    fn test_multi_factor_screener_ranks_assets() {
        let inputs = vec![
            AssetSeriesInput {
                symbol: "NVDA".to_string(),
                candles: generate_stress_scenario_candles(
                    "STRESS-REGIME",
                    "1d",
                    180,
                    42,
                    1_750_000_000,
                ),
            },
            AssetSeriesInput {
                symbol: "FXAIX".to_string(),
                candles: generate_stress_scenario_candles(
                    "STRESS-CHOP",
                    "1d",
                    180,
                    99,
                    1_750_000_000,
                ),
            },
        ];

        let report = run_multi_factor_screener(
            &inputs,
            StrategyId::RegimeEnsemble,
            &StrategyParameters::default(),
            &ExecutionRiskConfig::default(),
        );
        assert_eq!(report.scanned_count, 2);
        assert!(report.rows[0].composite_alpha_score >= report.rows[1].composite_alpha_score);
    }
}
