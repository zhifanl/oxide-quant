use crate::backtest::{compute_performance_metrics, run_backtest};
use crate::catalog::lookup_instrument_meta;
use crate::types::{
    Candle, EquityPoint, ExecutionRiskConfig, PerformanceMetrics, StrategyId, StrategyParameters,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PortfolioAllocationMode {
    InverseVolatility,
    EqualWeight,
    MomentumTilted,
    StrategyOverlay,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetSeriesInput {
    pub symbol: String,
    pub candles: Vec<Candle>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetAttributionRow {
    pub symbol: String,
    pub name: String,
    pub sector_label: String,
    pub weight_pct: f64,
    pub asset_return_pct: f64,
    pub annualized_volatility_pct: f64,
    pub standalone_sharpe: f64,
    pub return_contribution_pct: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortfolioBacktestReport {
    pub allocation_mode: PortfolioAllocationMode,
    pub aligned_bars: usize,
    pub symbols: Vec<String>,
    pub metrics: PerformanceMetrics,
    pub weighted_avg_asset_vol_pct: f64,
    pub diversification_benefit_pct: f64,
    pub attributions: Vec<AssetAttributionRow>,
    pub correlation_matrix: Vec<Vec<f64>>,
    pub equity_curve: Vec<EquityPoint>,
}

/// Synchronized Multi-Asset Portfolio Risk-Parity & Strategy-Sleeve Engine.
/// Aligns assets by UTC calendar day (`timestamp / 86_400 * 86_400`) so equities,
/// mutual funds, passive ETFs, and 24/7 digital assets align cleanly on common dates.
pub fn run_multi_asset_portfolio(
    assets: &[AssetSeriesInput],
    mode: PortfolioAllocationMode,
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> Result<PortfolioBacktestReport, String> {
    if assets.len() < 2 {
        return Err(
            "Select at least 2 securities to construct a multi-asset portfolio.".to_string(),
        );
    }

    // 1. Bucket each asset's candles by UTC day key
    let mut day_maps: Vec<HashMap<i64, Candle>> = Vec::with_capacity(assets.len());
    let mut common_days: Option<BTreeSet<i64>> = None;

    for asset in assets {
        let mut map = HashMap::with_capacity(asset.candles.len());
        for c in &asset.candles {
            if c.close > 0.0 {
                let day_ts = (c.timestamp / 86_400) * 86_400;
                map.insert(
                    day_ts,
                    Candle {
                        timestamp: day_ts,
                        ..*c
                    },
                );
            }
        }
        let keys: BTreeSet<i64> = map.keys().copied().collect();
        common_days = Some(match common_days {
            None => keys,
            Some(prev) => prev.intersection(&keys).copied().collect(),
        });
        day_maps.push(map);
    }

    let aligned_timestamps: Vec<i64> = common_days.unwrap_or_default().into_iter().collect();
    if aligned_timestamps.len() < 40 {
        return Err(format!(
            "Insufficient overlapping trading dates across selected securities ({} common bars; need >= 40).",
            aligned_timestamps.len()
        ));
    }

    let m_assets = assets.len();
    let n_bars = aligned_timestamps.len();

    let mut aligned_candles: Vec<Vec<Candle>> = vec![Vec::with_capacity(n_bars); m_assets];
    for (a_idx, map) in day_maps.iter().enumerate() {
        for &ts in &aligned_timestamps {
            aligned_candles[a_idx].push(map[&ts]);
        }
    }

    // 2. Compute each sleeve's daily return stream (either raw underlying or active strategy sleeve)
    let mut sleeve_returns: Vec<Vec<f64>> = vec![vec![0.0; n_bars]; m_assets];
    let mut buy_hold_returns: Vec<Vec<f64>> = vec![vec![0.0; n_bars]; m_assets];
    let mut standalone_vols = vec![0.0_f64; m_assets];
    let mut standalone_sharpes = vec![0.0_f64; m_assets];
    let mut sleeve_total_rets = vec![0.0_f64; m_assets];

    for a_idx in 0..m_assets {
        let sym = &assets[a_idx].symbol;
        let series = &aligned_candles[a_idx];
        for t in 1..n_bars {
            let prev = series[t - 1].close.max(1e-9);
            buy_hold_returns[a_idx][t] = (series[t].close - prev) / prev;
        }

        if mode == PortfolioAllocationMode::StrategyOverlay {
            let bt = run_backtest(
                sym,
                "1d",
                "Portfolio Sleeve",
                series,
                strategy_id,
                params,
                risk,
            );
            for (t, ret_slot) in sleeve_returns[a_idx]
                .iter_mut()
                .enumerate()
                .take(n_bars)
                .skip(1)
            {
                let prev = bt.equity_curve[t - 1].equity.max(1e-9);
                *ret_slot = (bt.equity_curve[t].equity - prev) / prev;
            }
            standalone_vols[a_idx] = bt.metrics.annualized_volatility_pct.max(1.0);
            standalone_sharpes[a_idx] = bt.metrics.sharpe_ratio;
            sleeve_total_rets[a_idx] = bt.metrics.total_return_pct;
        } else {
            sleeve_returns[a_idx].clone_from(&buy_hold_returns[a_idx]);
            let rets = &sleeve_returns[a_idx][1..];
            let mean = rets.iter().sum::<f64>() / rets.len() as f64;
            let var = rets.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / rets.len() as f64;
            let std = var.sqrt();
            let ann_vol = (std * 252.0_f64.sqrt() * 100.0).max(1.5);
            let rf_bar = (risk.risk_free_rate_pct / 100.0) / 252.0;
            let sr = if std > 1e-12 {
                ((mean - rf_bar) / std) * 252.0_f64.sqrt()
            } else {
                0.0
            };
            let tot = ((series[n_bars - 1].close / series[0].close.max(1e-9)) - 1.0) * 100.0;
            standalone_vols[a_idx] = round2(ann_vol);
            standalone_sharpes[a_idx] = round2(sr);
            sleeve_total_rets[a_idx] = round2(tot);
        }
    }

    // 3. Determine portfolio weights (rolling/static per allocation mode)
    let weights = compute_target_weights(mode, &aligned_candles, &standalone_vols);

    // 4. Compound daily rebalanced portfolio equity vs Equal-Weight Buy & Hold benchmark
    let initial_capital = risk.initial_capital.max(100.0);
    let mut port_eq = initial_capital;
    let mut bench_eq = initial_capital;
    let mut peak_eq = initial_capital;
    let mut max_dd = 0.0_f64;
    let mut equity_curve = Vec::with_capacity(n_bars);
    let eq_w = 1.0 / (m_assets as f64);

    // Deduct initial allocation commission once
    let fee_frac = (risk.commission_bps + risk.spread_bps) / 10_000.0;
    let total_fees_usd = initial_capital * fee_frac;
    port_eq -= total_fees_usd;

    equity_curve.push(EquityPoint {
        timestamp: aligned_timestamps[0],
        equity: round2(port_eq),
        benchmark_equity: round2(bench_eq),
        drawdown_pct: 0.0,
        position_value: round2(port_eq),
    });

    for t in 1..n_bars {
        let mut bar_port_ret = 0.0;
        let mut bar_bench_ret = 0.0;
        for a_idx in 0..m_assets {
            bar_port_ret += weights[a_idx] * sleeve_returns[a_idx][t];
            bar_bench_ret += eq_w * buy_hold_returns[a_idx][t];
        }
        port_eq *= 1.0 + bar_port_ret;
        bench_eq *= 1.0 + bar_bench_ret;
        if port_eq > peak_eq {
            peak_eq = port_eq;
        }
        let dd = if peak_eq > 0.0 {
            ((peak_eq - port_eq) / peak_eq) * 100.0
        } else {
            0.0
        };
        if dd > max_dd {
            max_dd = dd;
        }

        equity_curve.push(EquityPoint {
            timestamp: aligned_timestamps[t],
            equity: round2(port_eq),
            benchmark_equity: round2(bench_eq),
            drawdown_pct: round2(dd),
            position_value: round2(port_eq),
        });
    }

    let metrics = compute_performance_metrics(
        "SPY",
        initial_capital,
        risk.risk_free_rate_pct,
        &aligned_candles[0],
        &equity_curve,
        &[],
        max_dd,
        n_bars,
        total_fees_usd,
        false,
    );

    let weighted_avg_vol: f64 = weights
        .iter()
        .zip(standalone_vols.iter())
        .map(|(w, v)| w * v)
        .sum();
    let div_benefit = if weighted_avg_vol > 1e-6 {
        ((weighted_avg_vol - metrics.annualized_volatility_pct) / weighted_avg_vol * 100.0).max(0.0)
    } else {
        0.0
    };

    // 5. Cross-Asset N x N Pearson Correlation Matrix on underlying daily returns
    let correlation_matrix = compute_correlation_matrix(&buy_hold_returns);

    let attributions: Vec<AssetAttributionRow> = (0..m_assets)
        .map(|i| {
            let sym = assets[i].symbol.to_uppercase();
            let (name, sector_label, _) = lookup_instrument_meta(&sym);
            let w_pct = weights[i] * 100.0;
            AssetAttributionRow {
                symbol: sym,
                name,
                sector_label,
                weight_pct: round2(w_pct),
                asset_return_pct: sleeve_total_rets[i],
                annualized_volatility_pct: standalone_vols[i],
                standalone_sharpe: standalone_sharpes[i],
                return_contribution_pct: round2(weights[i] * sleeve_total_rets[i]),
            }
        })
        .collect();

    Ok(PortfolioBacktestReport {
        allocation_mode: mode,
        aligned_bars: n_bars,
        symbols: assets.iter().map(|a| a.symbol.to_uppercase()).collect(),
        metrics,
        weighted_avg_asset_vol_pct: round2(weighted_avg_vol),
        diversification_benefit_pct: round2(div_benefit),
        attributions,
        correlation_matrix,
        equity_curve,
    })
}

fn compute_target_weights(
    mode: PortfolioAllocationMode,
    aligned_candles: &[Vec<Candle>],
    standalone_vols: &[f64],
) -> Vec<f64> {
    let m = aligned_candles.len();
    let raw: Vec<f64> = match mode {
        PortfolioAllocationMode::EqualWeight | PortfolioAllocationMode::StrategyOverlay => {
            vec![1.0; m]
        }
        PortfolioAllocationMode::InverseVolatility => {
            standalone_vols.iter().map(|&v| 1.0 / v.max(2.0)).collect()
        }
        PortfolioAllocationMode::MomentumTilted => (0..m)
            .map(|i| {
                let c = &aligned_candles[i];
                let n = c.len();
                let lookback = 60.min(n.saturating_sub(1)).max(1);
                let mom = (c[n - 1].close / c[n - 1 - lookback].close.max(1e-9)) - 1.0;
                let tilt = (1.0 + mom * 1.8).clamp(0.35, 2.5);
                tilt / standalone_vols[i].max(2.0)
            })
            .collect(),
    };

    let sum: f64 = raw.iter().sum();
    if sum <= 1e-12 {
        vec![1.0 / m as f64; m]
    } else {
        raw.into_iter().map(|w| w / sum).collect()
    }
}

fn compute_correlation_matrix(returns_by_asset: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let m = returns_by_asset.len();
    let mut mat = vec![vec![1.0; m]; m];
    for i in 0..m {
        for j in (i + 1)..m {
            let r_i = &returns_by_asset[i][1..];
            let r_j = &returns_by_asset[j][1..];
            let len = r_i.len().min(r_j.len());
            if len < 5 {
                continue;
            }
            let mean_i = r_i.iter().sum::<f64>() / len as f64;
            let mean_j = r_j.iter().sum::<f64>() / len as f64;
            let mut cov = 0.0;
            let mut var_i = 0.0;
            let mut var_j = 0.0;
            for k in 0..len {
                let di = r_i[k] - mean_i;
                let dj = r_j[k] - mean_j;
                cov += di * dj;
                var_i += di * di;
                var_j += dj * dj;
            }
            let denom = (var_i * var_j).sqrt();
            let corr = if denom > 1e-12 {
                (cov / denom).clamp(-1.0, 1.0)
            } else {
                0.0
            };
            let c_round = round2(corr);
            mat[i][j] = c_round;
            mat[j][i] = c_round;
        }
    }
    mat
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
    fn test_multi_asset_portfolio_alignment_and_correlations() {
        let a1 = generate_stress_scenario_candles("STRESS-REGIME", "1d", 220, 42, 1_750_000_000);
        let a2 = generate_stress_scenario_candles("STRESS-BEAR", "1d", 220, 99, 1_750_000_000);
        let a3 = generate_stress_scenario_candles("STRESS-CHOP", "1d", 220, 1337, 1_750_000_000);

        let inputs = vec![
            AssetSeriesInput {
                symbol: "SPY".to_string(),
                candles: a1,
            },
            AssetSeriesInput {
                symbol: "FXAIX".to_string(),
                candles: a2,
            },
            AssetSeriesInput {
                symbol: "TLT".to_string(),
                candles: a3,
            },
        ];

        let report = run_multi_asset_portfolio(
            &inputs,
            PortfolioAllocationMode::InverseVolatility,
            StrategyId::RegimeEnsemble,
            &StrategyParameters::default(),
            &ExecutionRiskConfig::default(),
        )
        .expect("portfolio run should succeed");

        assert_eq!(report.symbols.len(), 3);
        assert_eq!(report.aligned_bars, 220);
        assert_eq!(report.correlation_matrix.len(), 3);
        for i in 0..3 {
            assert!((report.correlation_matrix[i][i] - 1.0).abs() < 1e-6);
            for j in 0..3 {
                assert!(
                    (report.correlation_matrix[i][j] - report.correlation_matrix[j][i]).abs()
                        < 1e-6
                );
                assert!((-1.0..=1.0).contains(&report.correlation_matrix[i][j]));
            }
        }
        let weight_sum: f64 = report.attributions.iter().map(|a| a.weight_pct).sum();
        assert!((weight_sum - 100.0).abs() < 0.25);
        assert!(report.diversification_benefit_pct >= 0.0);
    }
}
