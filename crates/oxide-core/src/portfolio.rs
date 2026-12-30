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
    #[serde(alias = "hrp")]
    HierarchicalRiskParity,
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
    #[serde(default)]
    pub risk_contribution_pct: f64,
    #[serde(default)]
    pub marginal_vol_pct: f64,
    pub asset_return_pct: f64,
    pub annualized_volatility_pct: f64,
    pub standalone_sharpe: f64,
    pub return_contribution_pct: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EfficientFrontierPoint {
    pub id: String,
    pub label: String,
    pub expected_return_pct: f64,
    pub annualized_volatility_pct: f64,
    pub sharpe_ratio: f64,
    pub is_special: bool,
    pub weights_pct: Vec<f64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct PortfolioFundamentalsSummary {
    pub weighted_forward_pe: Option<f64>,
    pub weighted_roe_pct: Option<f64>,
    pub weighted_net_margin_pct: Option<f64>,
    pub weighted_dividend_yield_pct: Option<f64>,
    pub weighted_beta: Option<f64>,
    pub fundamental_coverage_pct: f64,
    pub effective_constituents: f64,
    pub hhi_concentration: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortfolioStressScenario {
    pub id: String,
    pub name: String,
    pub description: String,
    pub estimated_return_shock_pct: f64,
    pub stressed_volatility_pct: f64,
    pub estimated_max_drawdown_pct: f64,
    #[serde(default)]
    pub is_historical_replay: bool,
    #[serde(default)]
    pub recovery_days: Option<usize>,
    #[serde(default)]
    pub window_label: Option<String>,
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
    #[serde(default)]
    pub efficient_frontier: Vec<EfficientFrontierPoint>,
    #[serde(default)]
    pub portfolio_fundamentals: PortfolioFundamentalsSummary,
    #[serde(default)]
    pub stress_scenarios: Vec<PortfolioStressScenario>,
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
            let mean = rets.iter().sum::<f64>() / rets.len().max(1) as f64;
            let denom = (rets.len().saturating_sub(1)).max(1) as f64;
            let var = rets.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / denom;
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
    let (term_mu, term_cov) = compute_ledoit_wolf_covariance(&sleeve_returns, n_bars);
    let (risk_contrib_pcts, marginal_vols) =
        compute_marginal_risk_contributions(&terminal_weights, &term_cov);
    let efficient_frontier = build_efficient_frontier(
        assets,
        &aligned_candles,
        &sleeve_returns,
        &term_mu,
        &term_cov,
        &terminal_weights,
        mode,
        min_warmup,
        risk.risk_free_rate_pct,
    );
    let portfolio_fundamentals = compute_portfolio_fundamentals(assets, &terminal_weights);
    let stress_scenarios = compute_portfolio_stress_scenarios(
        assets,
        &terminal_weights,
        &term_cov,
        &correlation_matrix,
        metrics.annualized_volatility_pct,
        &equity_curve,
    );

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
                risk_contribution_pct: round2(risk_contrib_pcts[i]),
                marginal_vol_pct: round2(marginal_vols[i]),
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
        efficient_frontier,
        portfolio_fundamentals,
        stress_scenarios,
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
                    let denom = (window.len().saturating_sub(1)).max(1) as f64;
                    let var = window.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / denom;
                    let ann_vol = (var.sqrt() * 252.0_f64.sqrt() * 100.0).max(2.0);
                    1.0 / ann_vol
                })
                .collect();
            normalize_weights(&raw)
        }
        PortfolioAllocationMode::HierarchicalRiskParity => {
            let (_, cov) = compute_ledoit_wolf_covariance(sleeve_returns, end_excl);
            compute_hrp_weights(&cov)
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
                    let denom = (window.len().saturating_sub(1)).max(1) as f64;
                    let var = window.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / denom;
                    let ann_vol = (var.sqrt() * 252.0_f64.sqrt() * 100.0).max(2.0);
                    tilt / ann_vol
                })
                .collect();
            normalize_weights(&raw)
        }
        PortfolioAllocationMode::MaxSharpe | PortfolioAllocationMode::MinVariance => {
            let (mu, cov) = compute_ledoit_wolf_covariance(sleeve_returns, end_excl);
            let rf = risk_free_rate_pct / 100.0;
            // When all assets have negative excess returns over T-bills, tangency objective is inverted -> fall back to MinVariance
            let effective_min_var = mode == PortfolioAllocationMode::MinVariance
                || mu.iter().all(|&m_i| m_i <= rf + 1e-4);
            solve_markowitz_box_simplex(&mu, &cov, rf, effective_min_var, None)
        }
    }
}

/// Analytical Ledoit & Wolf (2004) Constant-Correlation Covariance Shrinkage Estimator:
/// Shrinks sample covariance `S` toward constant-correlation matrix `F` (`F_ii = S_ii`, `F_ij = r_bar * sigma_i * sigma_j`)
/// with data-driven asymptotic Frobenius shrinkage intensity `delta in [0.05, 0.95]`, annualized by `252.0`.
#[allow(clippy::needless_range_loop)]
fn compute_ledoit_wolf_covariance(
    sleeve_returns: &[Vec<f64>],
    end_excl: usize,
) -> (Vec<f64>, Vec<Vec<f64>>) {
    let m = sleeve_returns.len();
    let end = end_excl.min(sleeve_returns.first().map(|v| v.len()).unwrap_or(0));
    let t_obs = end.saturating_sub(1).max(1);
    let dof = (t_obs.saturating_sub(1)).max(1) as f64;

    let mut means = vec![0.0_f64; m];
    let mut mu_ann = vec![0.0_f64; m];
    for i in 0..m {
        let sum: f64 = sleeve_returns[i][1..end].iter().sum();
        means[i] = sum / t_obs as f64;
        mu_ann[i] = means[i] * 252.0;
    }

    let mut s_daily = vec![vec![0.0_f64; m]; m];
    for i in 0..m {
        for j in i..m {
            let mut acc = 0.0;
            for k in 1..end {
                acc += (sleeve_returns[i][k] - means[i]) * (sleeve_returns[j][k] - means[j]);
            }
            let c = if i == j {
                (acc / dof).max(1e-8)
            } else {
                acc / dof
            };
            s_daily[i][j] = c;
            s_daily[j][i] = c;
        }
    }

    let stds: Vec<f64> = (0..m).map(|i| s_daily[i][i].sqrt().max(1e-4)).collect();
    let mut corr_sum = 0.0_f64;
    let mut corr_pairs = 0_usize;
    for i in 0..m {
        for j in (i + 1)..m {
            let r_ij = (s_daily[i][j] / (stds[i] * stds[j])).clamp(-0.99, 0.99);
            corr_sum += r_ij;
            corr_pairs += 1;
        }
    }
    let r_bar = if corr_pairs > 0 {
        (corr_sum / corr_pairs as f64).clamp(-0.50, 0.95)
    } else {
        0.0
    };

    let mut f_target = vec![vec![0.0_f64; m]; m];
    let mut gamma = 0.0_f64;
    for i in 0..m {
        for j in 0..m {
            f_target[i][j] = if i == j {
                s_daily[i][i]
            } else {
                r_bar * stds[i] * stds[j]
            };
            let diff = f_target[i][j] - s_daily[i][j];
            gamma += diff * diff;
        }
    }

    // Asymptotic variance term pi_hat = (1 / T) * sum_t || (x_t - mean)(x_t - mean)' - S ||_F^2
    let mut pi_hat = 0.0_f64;
    if t_obs >= 4 {
        for k in 1..end {
            for i in 0..m {
                let di = sleeve_returns[i][k] - means[i];
                for j in 0..m {
                    let dj = sleeve_returns[j][k] - means[j];
                    let err = di * dj - s_daily[i][j];
                    pi_hat += err * err;
                }
            }
        }
        pi_hat /= t_obs as f64;
    }

    let delta = if gamma > 1e-16 && t_obs >= 4 {
        ((pi_hat / t_obs as f64) / gamma).clamp(0.05, 0.95)
    } else {
        0.25
    };

    let mut cov_ann = vec![vec![0.0_f64; m]; m];
    for i in 0..m {
        for j in 0..m {
            let shrunk = (1.0 - delta) * s_daily[i][j] + delta * f_target[i][j];
            let ridge = if i == j { 1e-5 } else { 0.0 };
            cov_ann[i][j] = shrunk * 252.0 + ridge;
        }
    }

    (mu_ann, cov_ann)
}

/// Projected gradient solver on the box-constrained simplex `{w : sum(w) == 1, min_w <= w_i <= max_w}`.
/// Supports Minimum Variance, Maximum Sharpe (Tangency), or target risk-aversion lambda trade-off points.
fn solve_markowitz_box_simplex(
    mu: &[f64],
    cov: &[Vec<f64>],
    rf: f64,
    min_variance_only: bool,
    risk_aversion_tilt: Option<f64>,
) -> Vec<f64> {
    let m = mu.len();
    if m == 0 {
        return Vec::new();
    }
    if m == 1 {
        return vec![1.0];
    }
    let min_w = (0.15 / m as f64).min(0.03);
    let max_w = (2.4 / m as f64).clamp(0.40, 0.75);
    let mut w = vec![1.0 / m as f64; m];

    for step in 0..180 {
        let lr = 0.14 / (1.0 + 0.02 * step as f64);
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

        if let Some(alpha) = risk_aversion_tilt {
            // Smooth frontier parameterization: alpha = 0 -> Min-Var, alpha = 1 -> Max-Return
            for i in 0..m {
                let grad = alpha * mu[i] - (1.0 - alpha).max(0.05) * 2.0 * sigma_w[i];
                w[i] += lr * grad;
            }
        } else if min_variance_only {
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
                let d_sr =
                    ((mu[i] - rf) * port_vol - excess_ret * (sigma_w[i] / port_vol)) / port_var;
                w[i] += lr * d_sr;
            }
        }
        project_bounded_simplex(&mut w, min_w, max_w);
    }
    w
}

/// López de Prado (2016) Hierarchical Risk Parity (`HRP`):
/// 1. Correlation-distance single-linkage agglomerative tree clustering (`d_ij = sqrt(0.5 * (1 - rho_ij))`)
/// 2. Dendrogram quasi-diagonalization of leaf asset ordering
/// 3. Recursive bisection allocating inversely to cluster inverse-variance risk
fn compute_hrp_weights(cov: &[Vec<f64>]) -> Vec<f64> {
    let m = cov.len();
    if m == 0 {
        return Vec::new();
    }
    if m == 1 {
        return vec![1.0];
    }
    let stds: Vec<f64> = (0..m).map(|i| cov[i][i].max(1e-8).sqrt()).collect();
    let mut dist = vec![vec![0.0_f64; m]; m];
    for i in 0..m {
        for j in (i + 1)..m {
            let rho = (cov[i][j] / (stds[i] * stds[j])).clamp(-1.0, 1.0);
            let d = (0.5 * (1.0 - rho)).max(0.0).sqrt();
            dist[i][j] = d;
            dist[j][i] = d;
        }
    }

    // Single-linkage agglomerative clustering into binary tree nodes:
    // Nodes 0..m are leaf assets; nodes m..(2m-1) are merged internal clusters `(left, right)`.
    let mut active_clusters: Vec<(usize, Vec<usize>)> = (0..m).map(|i| (i, vec![i])).collect();
    let mut children: Vec<Option<(usize, usize)>> = vec![None; 2 * m];
    let mut next_node_id = m;

    while active_clusters.len() > 1 {
        let mut best_pair = (0_usize, 1_usize);
        let mut best_dist = f64::INFINITY;
        for a in 0..active_clusters.len() {
            for b in (a + 1)..active_clusters.len() {
                let mut linkage_d = f64::INFINITY;
                for &ia in &active_clusters[a].1 {
                    for &ib in &active_clusters[b].1 {
                        if dist[ia][ib] < linkage_d {
                            linkage_d = dist[ia][ib];
                        }
                    }
                }
                if linkage_d < best_dist {
                    best_dist = linkage_d;
                    best_pair = (a, b);
                }
            }
        }
        let right_cluster = active_clusters.remove(best_pair.1);
        let left_cluster = active_clusters.remove(best_pair.0);
        children[next_node_id] = Some((left_cluster.0, right_cluster.0));
        let mut combined_members = left_cluster.1;
        combined_members.extend(right_cluster.1);
        active_clusters.push((next_node_id, combined_members));
        next_node_id += 1;
    }

    let root_id = active_clusters[0].0;
    let mut sort_ix = Vec::with_capacity(m);
    let mut stack = vec![root_id];
    while let Some(node) = stack.pop() {
        if let Some((l, r)) = children[node] {
            stack.push(r);
            stack.push(l);
        } else {
            sort_ix.push(node);
        }
    }

    // Recursive bisection using inverse-variance intra-cluster weighting
    let cluster_variance = |items: &[usize]| -> f64 {
        let inv_vars: Vec<f64> = items
            .iter()
            .map(|&idx| 1.0 / cov[idx][idx].max(1e-8))
            .collect();
        let inv_sum: f64 = inv_vars.iter().sum::<f64>().max(1e-12);
        let local_w: Vec<f64> = inv_vars.iter().map(|v| v / inv_sum).collect();
        let mut c_var = 0.0_f64;
        for (a, &ia) in items.iter().enumerate() {
            for (b, &ib) in items.iter().enumerate() {
                c_var += local_w[a] * cov[ia][ib] * local_w[b];
            }
        }
        c_var.max(1e-8)
    };

    let mut weights = vec![1.0_f64; m];
    let mut queue: Vec<Vec<usize>> = vec![sort_ix];
    while let Some(segment) = queue.pop() {
        if segment.len() <= 1 {
            continue;
        }
        let mid = segment.len() / 2;
        let left = segment[..mid].to_vec();
        let right = segment[mid..].to_vec();
        let var_l = cluster_variance(&left);
        let var_r = cluster_variance(&right);
        let alpha = (1.0 - var_l / (var_l + var_r)).clamp(0.05, 0.95);
        for &idx in &left {
            weights[idx] *= alpha;
        }
        for &idx in &right {
            weights[idx] *= 1.0 - alpha;
        }
        if left.len() > 1 {
            queue.push(left);
        }
        if right.len() > 1 {
            queue.push(right);
        }
    }

    normalize_weights(&weights)
}

fn compute_marginal_risk_contributions(
    weights: &[f64],
    cov_ann: &[Vec<f64>],
) -> (Vec<f64>, Vec<f64>) {
    let m = weights.len();
    if m == 0 {
        return (Vec::new(), Vec::new());
    }
    let mut sigma_w = vec![0.0_f64; m];
    for i in 0..m {
        for j in 0..m {
            sigma_w[i] += cov_ann[i][j] * weights[j];
        }
    }
    let port_var: f64 = weights
        .iter()
        .zip(sigma_w.iter())
        .map(|(wi, swi)| wi * swi)
        .sum::<f64>()
        .max(1e-10);
    let port_vol = port_var.sqrt();

    let rc_pcts: Vec<f64> = (0..m)
        .map(|i| ((weights[i] * sigma_w[i]) / port_var) * 100.0)
        .collect();
    let marginal_vols: Vec<f64> = (0..m).map(|i| (sigma_w[i] / port_vol) * 100.0).collect();
    (rc_pcts, marginal_vols)
}

#[allow(clippy::too_many_arguments)]
fn build_efficient_frontier(
    assets: &[AssetSeriesInput],
    aligned_candles: &[Vec<Candle>],
    sleeve_returns: &[Vec<f64>],
    mu: &[f64],
    cov: &[Vec<f64>],
    active_weights: &[f64],
    active_mode: PortfolioAllocationMode,
    min_warmup: usize,
    risk_free_rate_pct: f64,
) -> Vec<EfficientFrontierPoint> {
    let m = mu.len();
    if m < 2 {
        return Vec::new();
    }
    let rf = risk_free_rate_pct / 100.0;
    let eval_point =
        |id: &str, label: &str, w: &[f64], is_special: bool| -> EfficientFrontierPoint {
            let exp_ret: f64 = w.iter().zip(mu.iter()).map(|(wi, mi)| wi * mi).sum();
            let mut p_var = 0.0_f64;
            for i in 0..m {
                for j in 0..m {
                    p_var += w[i] * cov[i][j] * w[j];
                }
            }
            let vol = p_var.max(1e-8).sqrt();
            let sr = (exp_ret - rf) / vol;
            EfficientFrontierPoint {
                id: id.to_string(),
                label: label.to_string(),
                expected_return_pct: round2(exp_ret * 100.0),
                annualized_volatility_pct: round2(vol * 100.0),
                sharpe_ratio: round2(sr),
                is_special,
                weights_pct: w.iter().map(|wi| round2(wi * 100.0)).collect(),
            }
        };

    let mut pts = Vec::with_capacity(14);
    for k in 0..9 {
        let alpha = (k as f64) / 8.0;
        let w = solve_markowitz_box_simplex(mu, cov, rf, false, Some(alpha));
        pts.push(eval_point(
            &format!("frontier_{k}"),
            &format!("Frontier Node #{}", k + 1),
            &w,
            false,
        ));
    }
    pts.sort_by(|a, b| {
        a.annualized_volatility_pct
            .partial_cmp(&b.annualized_volatility_pct)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let last_bar = sleeve_returns[0].len().saturating_sub(1);
    let min_var_w = solve_markowitz_box_simplex(mu, cov, rf, true, None);
    let max_sr_w =
        solve_markowitz_box_simplex(mu, cov, rf, mu.iter().all(|&m_i| m_i <= rf + 1e-4), None);
    let hrp_w = compute_hrp_weights(cov);
    let eq_w = vec![1.0 / m as f64; m];
    let inv_vol_w = compute_causal_target_weights(
        PortfolioAllocationMode::InverseVolatility,
        last_bar,
        min_warmup,
        assets,
        aligned_candles,
        sleeve_returns,
        risk_free_rate_pct,
        None,
    );

    pts.push(eval_point("min_variance", "Min Variance", &min_var_w, true));
    pts.push(eval_point("max_sharpe", "Max Sharpe", &max_sr_w, true));
    pts.push(eval_point("hrp", "Hierarchical Risk Parity", &hrp_w, true));
    pts.push(eval_point(
        "equal_weight",
        "Equal Weight (1/N)",
        &eq_w,
        true,
    ));
    pts.push(eval_point(
        "inv_vol",
        "Inverse Volatility",
        &inv_vol_w,
        true,
    ));
    pts.push(eval_point(
        "active_portfolio",
        match active_mode {
            PortfolioAllocationMode::HierarchicalRiskParity => "Active (HRP)",
            PortfolioAllocationMode::MaxSharpe => "Active (Max Sharpe)",
            PortfolioAllocationMode::MinVariance => "Active (Min Variance)",
            PortfolioAllocationMode::CustomWeights => "Active (Custom Weights)",
            PortfolioAllocationMode::InverseCvar => "Active (Inverse CVaR)",
            PortfolioAllocationMode::MomentumTilted => "Active (Momentum Parity)",
            PortfolioAllocationMode::EqualWeight => "Active (Equal Weight)",
            PortfolioAllocationMode::StrategyOverlay => "Active (Strategy Overlay)",
            PortfolioAllocationMode::InverseVolatility => "Active (Inverse Vol)",
        },
        active_weights,
        true,
    ));
    pts
}

fn compute_portfolio_fundamentals(
    assets: &[AssetSeriesInput],
    weights: &[f64],
) -> PortfolioFundamentalsSummary {
    let mut hhi = 0.0_f64;
    let mut fpe_num = 0.0_f64;
    let mut fpe_w = 0.0_f64;
    let mut roe_num = 0.0_f64;
    let mut roe_w = 0.0_f64;
    let mut nm_num = 0.0_f64;
    let mut nm_w = 0.0_f64;
    let mut div_num = 0.0_f64;
    let mut div_w = 0.0_f64;
    let mut beta_num = 0.0_f64;
    let mut beta_w = 0.0_f64;
    let mut covered_w = 0.0_f64;

    for (asset, &w) in assets.iter().zip(weights.iter()) {
        let w_pct = w * 100.0;
        hhi += w_pct * w_pct;
        if let Some(f) = &asset.fundamentals {
            let mut has_any = false;
            if let Some(pe) = f
                .forward_pe
                .or(f.trailing_pe)
                .filter(|&v| v > 0.0 && v < 200.0)
            {
                // Harmonic aggregation (earnings yield weighting) is the institutional standard for portfolio P/E
                fpe_num += w / pe;
                fpe_w += w;
                has_any = true;
            }
            if let Some(roe) = f.roe_pct.filter(|v| v.is_finite()) {
                roe_num += w * roe;
                roe_w += w;
                has_any = true;
            }
            if let Some(nm) = f.net_margin_pct.filter(|v| v.is_finite()) {
                nm_num += w * nm;
                nm_w += w;
                has_any = true;
            }
            if let Some(dy) = f.dividend_yield_pct.filter(|&v| v.is_finite() && v >= 0.0) {
                div_num += w * dy;
                div_w += w;
                has_any = true;
            }
            if let Some(b) = f.beta.filter(|v| v.is_finite()) {
                beta_num += w * b;
                beta_w += w;
                has_any = true;
            }
            if has_any {
                covered_w += w;
            }
        }
    }

    let eff_n = if hhi > 1e-6 { 10_000.0 / hhi } else { 0.0 };

    PortfolioFundamentalsSummary {
        weighted_forward_pe: if fpe_w > 0.05 && fpe_num > 1e-9 {
            Some(round2(fpe_w / fpe_num))
        } else {
            None
        },
        weighted_roe_pct: if roe_w > 0.05 {
            Some(round2(roe_num / roe_w))
        } else {
            None
        },
        weighted_net_margin_pct: if nm_w > 0.05 {
            Some(round2(nm_num / nm_w))
        } else {
            None
        },
        weighted_dividend_yield_pct: if div_w > 0.05 {
            Some(round2(div_num / div_w))
        } else {
            None
        },
        weighted_beta: if beta_w > 0.05 {
            Some(round2(beta_num / beta_w))
        } else {
            None
        },
        fundamental_coverage_pct: round2((covered_w * 100.0).clamp(0.0, 100.0)),
        effective_constituents: round2(eff_n),
        hhi_concentration: round2(hhi),
    }
}

fn compute_historical_crisis_replays(equity_curve: &[EquityPoint]) -> Vec<PortfolioStressScenario> {
    if equity_curve.len() < 30 {
        return Vec::new();
    }
    // Real historical market crisis windows (UTC Unix timestamps)
    let crises: &[(&str, &str, &str, i64, i64)] = &[
        (
            "hist_dotcom_2000",
            "2000–2002 Dot-Com Bust (Actual Replay)",
            "Mar 2000 – Oct 2002",
            951_868_800,
            1_036_022_400,
        ),
        (
            "hist_gfc_2008",
            "2008–2009 Global Financial Crisis (Actual Replay)",
            "Oct 2007 – Mar 2009",
            1_191_196_800,
            1_238_457_600,
        ),
        (
            "hist_covid_2020",
            "2020 COVID-19 Crash (Actual Replay)",
            "Feb 2020 – Apr 2020",
            1_581_724_800,
            1_588_204_800,
        ),
        (
            "hist_rates_2022",
            "2022 Rate-Hike Bear Market (Actual Replay)",
            "Jan 2022 – Oct 2022",
            1_640_995_200,
            1_667_174_400,
        ),
    ];

    let mut out = Vec::new();
    for &(id, name, label, start_ts, end_ts) in crises {
        let indices: Vec<usize> = equity_curve
            .iter()
            .enumerate()
            .filter(|(_, p)| p.timestamp >= start_ts && p.timestamp <= end_ts)
            .map(|(idx, _)| idx)
            .collect();
        if indices.len() < 15 {
            continue;
        }
        let first_i = indices[0];
        let last_i = *indices.last().unwrap();
        let start_eq = equity_curve[first_i].equity.max(1e-6);
        let end_eq = equity_curve[last_i].equity.max(1e-6);
        let win_ret_pct = ((end_eq / start_eq) - 1.0) * 100.0;

        let mut peak = start_eq;
        let mut trough_idx = first_i;
        let mut peak_for_trough = start_eq;
        let mut max_dd = 0.0_f64;
        let mut rets = Vec::with_capacity(indices.len());

        for w in indices.windows(2) {
            let prev = equity_curve[w[0]].equity.max(1e-6);
            let cur = equity_curve[w[1]].equity.max(1e-6);
            rets.push((cur - prev) / prev);
        }
        for &idx in &indices {
            let eq = equity_curve[idx].equity.max(1e-6);
            if eq > peak {
                peak = eq;
            }
            let dd = ((peak - eq) / peak) * 100.0;
            if dd > max_dd {
                max_dd = dd;
                trough_idx = idx;
                peak_for_trough = peak;
            }
        }

        let mean_r = rets.iter().sum::<f64>() / rets.len().max(1) as f64;
        let var_r = rets.iter().map(|r| (r - mean_r).powi(2)).sum::<f64>()
            / rets.len().saturating_sub(1).max(1) as f64;
        let stressed_vol = var_r.sqrt() * 252.0_f64.sqrt() * 100.0;

        let recovery_days = equity_curve
            .iter()
            .enumerate()
            .skip(trough_idx + 1)
            .find(|(_, p)| p.equity >= peak_for_trough)
            .map(|(rec_i, _)| rec_i - trough_idx);

        let rec_note = match recovery_days {
            Some(d) => format!("Recovered pre-crisis peak in {d} trading sessions."),
            None => "Did not fully reclaim pre-crisis peak within sample horizon.".to_string(),
        };

        out.push(PortfolioStressScenario {
            id: id.to_string(),
            name: name.to_string(),
            description: format!(
                "Real realized portfolio path over {label} ({} sessions). {rec_note}",
                indices.len()
            ),
            estimated_return_shock_pct: round2(win_ret_pct),
            stressed_volatility_pct: round2(stressed_vol),
            estimated_max_drawdown_pct: round2(max_dd),
            is_historical_replay: true,
            recovery_days,
            window_label: Some(label.to_string()),
        });
    }
    out
}

fn compute_portfolio_stress_scenarios(
    assets: &[AssetSeriesInput],
    weights: &[f64],
    cov_ann: &[Vec<f64>],
    corr_mat: &[Vec<f64>],
    base_vol_pct: f64,
    equity_curve: &[EquityPoint],
) -> Vec<PortfolioStressScenario> {
    let m = weights.len();
    let stds: Vec<f64> = (0..m).map(|i| cov_ann[i][i].max(1e-8).sqrt()).collect();

    // 1. Broad Market -20% Beta Shock (uses live quote beta when available, else empirical correlation * vol ratio)
    let avg_vol = (stds.iter().sum::<f64>() / m.max(1) as f64).max(0.12);
    let mut crash_ret = 0.0_f64;
    for i in 0..m {
        let sym_up = assets[i].symbol.to_uppercase();
        let avg_corr_i = if m > 1 {
            corr_mat[i]
                .iter()
                .enumerate()
                .filter(|&(j, _)| j != i)
                .map(|(_, &c)| c)
                .sum::<f64>()
                / (m - 1) as f64
        } else {
            1.0
        };
        let empirical_beta = (avg_corr_i * (stds[i] / avg_vol)).clamp(-0.4, 2.2);
        let asset_beta = assets[i]
            .fundamentals
            .as_ref()
            .and_then(|f| f.beta)
            .filter(|b| b.is_finite() && *b > -1.0 && *b < 4.0)
            .unwrap_or_else(|| {
                if sym_up.ends_with("-USD") {
                    empirical_beta.max(1.35)
                } else {
                    empirical_beta
                }
            });
        crash_ret += weights[i] * (-20.0 * asset_beta);
    }

    // 2. Contagion Correlation Spike (all off-diagonal correlations jump toward 0.85)
    let mut corr_spike_var = 0.0_f64;
    for i in 0..m {
        for j in 0..m {
            let rho_ij = if i == j {
                1.0
            } else {
                corr_mat[i][j].max(0.85)
            };
            corr_spike_var += weights[i] * weights[j] * rho_ij * stds[i] * stds[j];
        }
    }
    let corr_spike_vol_pct = corr_spike_var.max(1e-8).sqrt() * 100.0;
    let corr_spike_dd = (corr_spike_vol_pct * 0.72).max(base_vol_pct * 0.60);

    // 3. 2x Volatility & Tail-Expansion Regime (1-month 99% Gaussian/fat-tail shock)
    let vol_2x_pct = base_vol_pct.max(4.0) * 2.0;
    let tail_1m_shock = -(vol_2x_pct / 12.0_f64.sqrt()) * 2.58;

    let mut scenarios = compute_historical_crisis_replays(equity_curve);
    scenarios.extend(vec![
        PortfolioStressScenario {
            id: "equity_crash_20".to_string(),
            name: "Market -20% Beta Shock (Parametric)".to_string(),
            description: "Applies a -20% equity index drawdown scaled by each holding's live or empirical beta.".to_string(),
            estimated_return_shock_pct: round2(crash_ret.min(-1.0)),
            stressed_volatility_pct: round2(base_vol_pct * 1.45),
            estimated_max_drawdown_pct: round2(crash_ret.abs().max(base_vol_pct * 0.55)),
            is_historical_replay: false,
            recovery_days: None,
            window_label: Some("Forward Shock".to_string()),
        },
        PortfolioStressScenario {
            id: "correlation_spike_85".to_string(),
            name: "Liquidity Contagion (Corr -> 0.85)".to_string(),
            description: "Forces cross-asset correlations up to 0.85 to measure diversification breakdown in systemic panics.".to_string(),
            estimated_return_shock_pct: round2(-(corr_spike_vol_pct / 12.0_f64.sqrt()) * 1.96),
            stressed_volatility_pct: round2(corr_spike_vol_pct),
            estimated_max_drawdown_pct: round2(corr_spike_dd),
            is_historical_replay: false,
            recovery_days: None,
            window_label: Some("Forward Shock".to_string()),
        },
        PortfolioStressScenario {
            id: "volatility_regime_2x".to_string(),
            name: "2x Volatility & Tail Expansion".to_string(),
            description: "Doubles asset return volatilities and evaluates a 2.58-sigma monthly tail-loss shock.".to_string(),
            estimated_return_shock_pct: round2(tail_1m_shock),
            stressed_volatility_pct: round2(vol_2x_pct),
            estimated_max_drawdown_pct: round2((vol_2x_pct * 0.85).max(tail_1m_shock.abs())),
            is_historical_replay: false,
            recovery_days: None,
            window_label: Some("Forward Shock".to_string()),
        },
    ]);
    scenarios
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

/// Exact Euclidean projection onto the box-constrained simplex `{w : sum(w) == 1, min_w <= w_i <= max_w}`
/// via bisection on the unique KKT Lagrange multiplier `lambda` (`w_i(lambda) = clamp(y_i - lambda, min_w, max_w)`).
fn project_bounded_simplex(w: &mut [f64], min_w: f64, max_w: f64) {
    let m = w.len();
    if m == 0 {
        return;
    }
    let lo_feas = min_w.min(1.0 / m as f64);
    let hi_feas = max_w.max(1.0 / m as f64);
    for wi in w.iter_mut() {
        if !wi.is_finite() {
            *wi = 1.0 / m as f64;
        }
    }
    let min_y = w.iter().copied().fold(f64::INFINITY, f64::min);
    let max_y = w.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let mut low = min_y - hi_feas;
    let mut high = max_y - lo_feas;

    for _ in 0..52 {
        let mid = 0.5 * (low + high);
        let sum: f64 = w.iter().map(|&yi| (yi - mid).clamp(lo_feas, hi_feas)).sum();
        if (sum - 1.0).abs() < 1e-12 {
            low = mid;
            high = mid;
            break;
        }
        if sum > 1.0 {
            low = mid;
        } else {
            high = mid;
        }
    }
    let lambda = 0.5 * (low + high);
    for wi in w.iter_mut() {
        *wi = (*wi - lambda).clamp(lo_feas, hi_feas);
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
            PortfolioAllocationMode::HierarchicalRiskParity,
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
            let risk_sum: f64 = report
                .attributions
                .iter()
                .map(|a| a.risk_contribution_pct)
                .sum();
            assert!((weight_sum - 100.0).abs() < 0.35);
            assert!((risk_sum - 100.0).abs() < 0.5);
            assert!(report.diversification_benefit_pct >= 0.0);
            assert!(!report.efficient_frontier.is_empty());
            assert_eq!(report.stress_scenarios.len(), 3);
        }
    }
}
