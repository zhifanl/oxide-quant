use crate::backtest::{compute_performance_metrics, run_backtest};
use crate::catalog::lookup_instrument_meta;
use crate::investor_hub::FundamentalSnapshot;
use crate::types::{
    Candle, EquityPoint, ExecutionRiskConfig, PerformanceMetrics, StrategyId, StrategyParameters,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PortfolioAllocationMode {
    #[default]
    InverseVolatility,
    InverseCvar,
    EqualWeight,
    MomentumTilted,
    MaxSharpe,
    MinVariance,
    CustomWeights,
    StrategyOverlay,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum RebalanceCadence {
    Daily,
    #[default]
    Monthly,
    Quarterly,
    DriftThreshold,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetSeriesInput {
    pub symbol: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub universe: Option<String>,
    #[serde(default)]
    pub issuer_or_industry: Option<String>,
    #[serde(default)]
    pub fundamentals: Option<FundamentalSnapshot>,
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
    pub rebalance_cadence: RebalanceCadence,
    pub total_rebalances: usize,
    pub turnover_fees_usd: f64,
    pub aligned_bars: usize,
    pub symbols: Vec<String>,
    pub metrics: PerformanceMetrics,
    pub weighted_avg_asset_vol_pct: f64,
    pub diversification_benefit_pct: f64,
    pub attributions: Vec<AssetAttributionRow>,
    pub correlation_matrix: Vec<Vec<f64>>,
    pub equity_curve: Vec<EquityPoint>,
}

/// Backward-compatible entry point using Monthly rebalancing and no custom weights.
pub fn run_multi_asset_portfolio(
    assets: &[AssetSeriesInput],
    mode: PortfolioAllocationMode,
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> Result<PortfolioBacktestReport, String> {
    run_multi_asset_portfolio_with_options(
        assets,
        mode,
        RebalanceCadence::Monthly,
        None,
        strategy_id,
        params,
        risk,
    )
}

/// Synchronized Multi-Asset Portfolio Engine supporting:
/// - Markowitz Mean-Variance Maximum Sharpe (Tangency) & Minimum Variance projected-simplex solvers
/// - Inverse-Volatility Risk Parity, Momentum-Tilted Risk Parity, Equal Weight, Custom Weights & Strategy Overlay
/// - Realistic periodic rebalancing (`Daily`, `Monthly`, `Quarterly`, `DriftThreshold 5%`) with turnover transaction costs
pub fn run_multi_asset_portfolio_with_options(
    assets: &[AssetSeriesInput],
    mode: PortfolioAllocationMode,
    cadence: RebalanceCadence,
    custom_weights_map: Option<&HashMap<String, f64>>,
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> Result<PortfolioBacktestReport, String> {
    if assets.len() < 2 {
        return Err(
            "Select at least 2 securities to construct a multi-asset portfolio.".to_string(),
        );
    }

    // 1. Bucket each asset's candles by UTC calendar day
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

    // 2. Compute each sleeve's daily return stream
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

    // 3. Causal Rolling Walk-Forward Portfolio Simulation:
    //    Target weights are computed strictly causally at `t` from trailing history `0..=t`
    //    (using Equal-Weight during initial warmup `t < min_warmup` for statistical estimators).
    let initial_capital = risk.initial_capital.max(100.0);
    let fee_frac =
        ((risk.commission_bps + risk.spread_bps + risk.slippage_bps) / 10_000.0).max(0.0);
    let mut total_fees_usd = initial_capital * fee_frac;
    let start_net = initial_capital - total_fees_usd;

    let eq_w = 1.0 / (m_assets as f64);
    let min_warmup = 25.min(n_bars / 3).max(5);
    let mut target_weights = compute_causal_target_weights(
        mode,
        0,
        min_warmup,
        assets,
        &aligned_candles,
        &sleeve_returns,
        risk.risk_free_rate_pct,
        custom_weights_map,
    );

    let mut sleeve_values: Vec<f64> = target_weights.iter().map(|w| start_net * w).collect();
    let mut sleeve_pnl_contrib: Vec<f64> = vec![0.0; m_assets];
    let mut bench_eq = initial_capital;
    let mut peak_eq = start_net;
    let mut max_dd = 0.0_f64;
    let mut total_rebalances = 0_usize;
    let mut equity_curve = Vec::with_capacity(n_bars);

    equity_curve.push(EquityPoint {
        timestamp: aligned_timestamps[0],
        equity: round2(start_net),
        benchmark_equity: round2(bench_eq),
        drawdown_pct: 0.0,
        position_value: round2(start_net),
    });

    for t in 1..n_bars {
        let mut bar_bench_ret = 0.0;
        for a_idx in 0..m_assets {
            let prev_val = sleeve_values[a_idx];
            let new_val = prev_val * (1.0 + sleeve_returns[a_idx][t]);
            sleeve_pnl_contrib[a_idx] += new_val - prev_val;
            sleeve_values[a_idx] = new_val;
            bar_bench_ret += eq_w * buy_hold_returns[a_idx][t];
        }
        bench_eq *= 1.0 + bar_bench_ret;

        let mut port_eq: f64 = sleeve_values.iter().sum();

        // Check whether rebalance triggers on bar `t` (plus first post-warmup transition)
        let warmup_transition = t == min_warmup
            && !matches!(
                mode,
                PortfolioAllocationMode::EqualWeight
                    | PortfolioAllocationMode::StrategyOverlay
                    | PortfolioAllocationMode::CustomWeights
            );
        let should_rebalance = warmup_transition
            || match cadence {
                RebalanceCadence::Daily => true,
                RebalanceCadence::Monthly => t % 21 == 0,
                RebalanceCadence::Quarterly => t % 63 == 0,
                RebalanceCadence::DriftThreshold => {
                    if port_eq > 1e-9 {
                        sleeve_values
                            .iter()
                            .zip(target_weights.iter())
                            .any(|(val, &tw)| ((val / port_eq) - tw).abs() >= 0.05)
                    } else {
                        false
                    }
                }
            };

        if should_rebalance && port_eq > 1e-9 {
            target_weights = compute_causal_target_weights(
                mode,
                t,
                min_warmup,
                assets,
                &aligned_candles,
                &sleeve_returns,
                risk.risk_free_rate_pct,
                custom_weights_map,
            );
            let one_way_turnover: f64 = sleeve_values
                .iter()
                .zip(target_weights.iter())
                .map(|(val, &tw)| ((val / port_eq) - tw).abs())
                .sum::<f64>()
                * 0.5;
            if one_way_turnover > 0.002 {
                let reb_fee = port_eq * one_way_turnover * fee_frac * 2.0;
                port_eq = (port_eq - reb_fee).max(0.0);
                total_fees_usd += reb_fee;
                if cadence != RebalanceCadence::Daily || t % 21 == 0 {
                    total_rebalances += 1;
                }
            }
            for a_idx in 0..m_assets {
                sleeve_values[a_idx] = port_eq * target_weights[a_idx];
            }
        }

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

    // Current point-in-time causal target weights as of terminal bar `n_bars - 1`
    let terminal_weights = compute_causal_target_weights(
        mode,
        n_bars.saturating_sub(1),
        min_warmup,
        assets,
        &aligned_candles,
        &sleeve_returns,
        risk.risk_free_rate_pct,
        custom_weights_map,
    );

    let metrics = compute_performance_metrics(
        "PORTFOLIO",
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

    let weighted_avg_vol: f64 = terminal_weights
        .iter()
        .zip(standalone_vols.iter())
        .map(|(w, v)| w * v)
        .sum();
    let div_benefit = if weighted_avg_vol > 1e-6 {
        ((weighted_avg_vol - metrics.annualized_volatility_pct) / weighted_avg_vol * 100.0).max(0.0)
    } else {
        0.0
    };

    let correlation_matrix = compute_correlation_matrix(&buy_hold_returns);

    let attributions: Vec<AssetAttributionRow> = (0..m_assets)
        .map(|i| {
            let sym = assets[i].symbol.to_uppercase();
            let (fallback_name, fallback_sector, _) = lookup_instrument_meta(&sym);
            let name = assets[i]
                .name
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(fallback_name);
            let sector_label = assets[i]
                .universe
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(fallback_sector);
            let w_pct = terminal_weights[i] * 100.0;
            AssetAttributionRow {
                symbol: sym,
                name,
                sector_label,
                weight_pct: round2(w_pct),
                asset_return_pct: sleeve_total_rets[i],
                annualized_volatility_pct: standalone_vols[i],
                standalone_sharpe: standalone_sharpes[i],
                return_contribution_pct: round2(
                    (sleeve_pnl_contrib[i] / initial_capital.max(1.0)) * 100.0,
                ),
            }
        })
        .collect();

    Ok(PortfolioBacktestReport {
        allocation_mode: mode,
        rebalance_cadence: cadence,
        total_rebalances,
        turnover_fees_usd: round2(total_fees_usd),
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

#[allow(clippy::too_many_arguments)]
fn compute_causal_target_weights(
    mode: PortfolioAllocationMode,
    at_bar: usize,
    min_warmup: usize,
    assets: &[AssetSeriesInput],
    aligned_candles: &[Vec<Candle>],
    sleeve_returns: &[Vec<f64>],
    risk_free_rate_pct: f64,
    custom_weights_map: Option<&HashMap<String, f64>>,
) -> Vec<f64> {
    let m = aligned_candles.len();
    let end_excl = (at_bar + 1).min(sleeve_returns[0].len());
    match mode {
        PortfolioAllocationMode::EqualWeight | PortfolioAllocationMode::StrategyOverlay => {
            vec![1.0 / m as f64; m]
        }
        PortfolioAllocationMode::CustomWeights => {
            if let Some(map) = custom_weights_map {
                let raw: Vec<f64> = assets
                    .iter()
                    .map(|a| {
                        let v = map.get(&a.symbol.to_uppercase()).copied().unwrap_or(1.0);
                        if v.is_finite() {
                            v.max(0.0)
                        } else {
                            0.0
                        }
                    })
                    .collect();
                normalize_weights(&raw)
            } else {
                vec![1.0 / m as f64; m]
            }
        }
        _ if at_bar < min_warmup || end_excl <= 2 => {
            vec![1.0 / m as f64; m]
        }
        PortfolioAllocationMode::InverseVolatility => {
            let raw: Vec<f64> = (0..m)
                .map(|i| {
                    let window = &sleeve_returns[i][1..end_excl];
                    let mean = window.iter().sum::<f64>() / window.len().max(1) as f64;
                    let var = window.iter().map(|r| (r - mean).powi(2)).sum::<f64>()
                        / window.len().max(1) as f64;
                    let ann_vol = (var.sqrt() * 252.0_f64.sqrt() * 100.0).max(2.0);
                    1.0 / ann_vol
                })
                .collect();
            normalize_weights(&raw)
        }
        PortfolioAllocationMode::InverseCvar => {
            let raw: Vec<f64> = (0..m)
                .map(|i| {
                    let mut rets: Vec<f64> = sleeve_returns[i][1..end_excl].to_vec();
                    rets.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                    let tail_n = ((rets.len() as f64) * 0.05).ceil() as usize;
                    let tail = &rets[..tail_n.max(1).min(rets.len())];
                    let cvar_loss = (tail.iter().map(|r| (-*r).max(0.002)).sum::<f64>()
                        / tail.len().max(1) as f64)
                        .max(0.004);
                    1.0 / cvar_loss
                })
                .collect();
            normalize_weights(&raw)
        }
        PortfolioAllocationMode::MomentumTilted => {
            let raw: Vec<f64> = (0..m)
                .map(|i| {
                    let c = &aligned_candles[i];
                    let cur_idx = at_bar.min(c.len().saturating_sub(1));
                    let lookback = 60.min(cur_idx).max(1);
                    let mom = (c[cur_idx].close / c[cur_idx - lookback].close.max(1e-9)) - 1.0;
                    let tilt = (1.0 + mom * 1.8).clamp(0.35, 2.5);
                    let window = &sleeve_returns[i][1..end_excl];
                    let mean = window.iter().sum::<f64>() / window.len().max(1) as f64;
                    let var = window.iter().map(|r| (r - mean).powi(2)).sum::<f64>()
                        / window.len().max(1) as f64;
                    let ann_vol = (var.sqrt() * 252.0_f64.sqrt() * 100.0).max(2.0);
                    tilt / ann_vol
                })
                .collect();
            normalize_weights(&raw)
        }
        PortfolioAllocationMode::MaxSharpe | PortfolioAllocationMode::MinVariance => {
            // Strictly causal trailing mean vector & Ledoit-Wolf shrunk covariance over `1..=at_bar`
            let len = (end_excl - 1).max(1);

            let mut mu = vec![0.0_f64; m];
            for i in 0..m {
                let sum: f64 = sleeve_returns[i][1..end_excl].iter().sum();
                mu[i] = (sum / len as f64) * 252.0;
            }

            let mut cov = vec![vec![0.0_f64; m]; m];
            for i in 0..m {
                let mean_i = mu[i] / 252.0;
                for j in i..m {
                    let mean_j = mu[j] / 252.0;
                    let mut acc = 0.0;
                    for (&ri, &rj) in sleeve_returns[i][1..end_excl]
                        .iter()
                        .zip(sleeve_returns[j][1..end_excl].iter())
                    {
                        acc += (ri - mean_i) * (rj - mean_j);
                    }
                    let mut c_ij = (acc / len as f64) * 252.0;
                    // Ledoit-Wolf style diagonal ridge shrinkage for numerical stability
                    if i == j {
                        c_ij = c_ij.max(1e-4) * 1.08 + 1e-4;
                    } else {
                        c_ij *= 0.92;
                    }
                    cov[i][j] = c_ij;
                    cov[j][i] = c_ij;
                }
            }

            let min_w = (0.15 / m as f64).min(0.03);
            let max_w = (2.4 / m as f64).clamp(0.40, 0.70);
            let mut w = vec![1.0 / m as f64; m];
            let rf = risk_free_rate_pct / 100.0;

            // Projected gradient solver on the bounded simplex
            for step in 0..160 {
                let lr = 0.12 / (1.0 + 0.015 * step as f64);
                let mut sigma_w = vec![0.0_f64; m];
                for i in 0..m {
                    for j in 0..m {
                        sigma_w[i] += cov[i][j] * w[j];
                    }
                }
                let port_var: f64 = w
                    .iter()
                    .zip(sigma_w.iter())
                    .map(|(wi, swi)| wi * swi)
                    .sum::<f64>()
                    .max(1e-8);

                if mode == PortfolioAllocationMode::MinVariance {
                    for i in 0..m {
                        w[i] -= lr * 2.0 * sigma_w[i];
                    }
                } else {
                    let port_vol = port_var.sqrt();
                    let excess_ret: f64 = w
                        .iter()
                        .zip(mu.iter())
                        .map(|(wi, mui)| wi * (mui - rf))
                        .sum();
                    for i in 0..m {
                        let d_sr = ((mu[i] - rf) * port_vol - excess_ret * (sigma_w[i] / port_vol))
                            / port_var;
                        w[i] += lr * d_sr;
                    }
                }
                project_bounded_simplex(&mut w, min_w, max_w);
            }
            w
        }
    }
}

fn normalize_weights(raw: &[f64]) -> Vec<f64> {
    let m = raw.len().max(1);
    let sum: f64 = raw
        .iter()
        .copied()
        .filter(|v| v.is_finite() && *v > 0.0)
        .sum();
    if !sum.is_finite() || sum <= 1e-12 {
        vec![1.0 / m as f64; m]
    } else {
        raw.iter()
            .map(|&w| {
                if w.is_finite() && w > 0.0 {
                    w / sum
                } else {
                    0.0
                }
            })
            .collect()
    }
}

fn project_bounded_simplex(w: &mut [f64], min_w: f64, max_w: f64) {
    for _ in 0..16 {
        for wi in w.iter_mut() {
            *wi = wi.clamp(min_w, max_w);
        }
        let sum: f64 = w.iter().sum();
        let diff = 1.0 - sum;
        if diff.abs() < 1e-7 {
            break;
        }
        let free: usize = w
            .iter()
            .filter(|&&wi| (diff > 0.0 && wi < max_w - 1e-7) || (diff < 0.0 && wi > min_w + 1e-7))
            .count();
        if free == 0 {
            for wi in w.iter_mut() {
                *wi /= sum.max(1e-9);
            }
            break;
        }
        let adj = diff / free as f64;
        for wi in w.iter_mut() {
            if (diff > 0.0 && *wi < max_w - 1e-7) || (diff < 0.0 && *wi > min_w + 1e-7) {
                *wi = (*wi + adj).clamp(min_w, max_w);
            }
        }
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
    fn test_multi_asset_portfolio_alignment_and_markowitz_solvers() {
        let a1 = generate_stress_scenario_candles("STRESS-REGIME", "1d", 220, 42, 1_750_000_000);
        let a2 = generate_stress_scenario_candles("STRESS-BEAR", "1d", 220, 99, 1_750_000_000);
        let a3 = generate_stress_scenario_candles("STRESS-CHOP", "1d", 220, 1337, 1_750_000_000);

        let inputs = vec![
            AssetSeriesInput {
                symbol: "SERIES_A".to_string(),
                name: None,
                universe: None,
                issuer_or_industry: None,
                fundamentals: None,
                candles: a1,
            },
            AssetSeriesInput {
                symbol: "SERIES_B".to_string(),
                name: None,
                universe: None,
                issuer_or_industry: None,
                fundamentals: None,
                candles: a2,
            },
            AssetSeriesInput {
                symbol: "SERIES_C".to_string(),
                name: None,
                universe: None,
                issuer_or_industry: None,
                fundamentals: None,
                candles: a3,
            },
        ];

        for mode in [
            PortfolioAllocationMode::InverseVolatility,
            PortfolioAllocationMode::MaxSharpe,
            PortfolioAllocationMode::MinVariance,
        ] {
            let report = run_multi_asset_portfolio_with_options(
                &inputs,
                mode,
                RebalanceCadence::Monthly,
                None,
                StrategyId::RegimeEnsemble,
                &StrategyParameters::default(),
                &ExecutionRiskConfig::default(),
            )
            .expect("portfolio run should succeed");

            assert_eq!(report.symbols.len(), 3);
            assert_eq!(report.aligned_bars, 220);
            let weight_sum: f64 = report.attributions.iter().map(|a| a.weight_pct).sum();
            assert!((weight_sum - 100.0).abs() < 0.35);
            assert!(report.diversification_benefit_pct >= 0.0);
        }
    }
}
