use crate::analytics::compute_psr_and_dsr;
use crate::backtest::{infer_bars_per_year, run_backtest_core_from_index};
use crate::indicators::{build_indicators_from_base, build_shared_base_indicators};
use crate::types::{Candle, ExecutionRiskConfig, StrategyId, StrategyParameters};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OptimizationObjective {
    SharpeRatio,
    CalmarRatio,
    SortinoRatio,
    OmegaRatio,
    DeflatedSharpe,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OptimizerCandidate {
    pub rank: usize,
    pub params: StrategyParameters,
    pub atr_stop_multiplier: f64,
    pub objective_score: f64,
    pub in_sample_return_pct: f64,
    pub in_sample_sharpe: f64,
    pub in_sample_max_dd_pct: f64,
    pub in_sample_trades: usize,
    pub out_of_sample_return_pct: f64,
    pub out_of_sample_sharpe: f64,
    pub out_of_sample_max_dd_pct: f64,
    pub out_of_sample_trades: usize,
    pub robustness_verdict: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalkForwardOptimizationReport {
    pub symbol: String,
    pub strategy_id: StrategyId,
    pub strategy_name: String,
    pub objective: OptimizationObjective,
    pub combinations_evaluated: usize,
    pub split_index: usize,
    pub top_candidates: Vec<OptimizerCandidate>,
}

/// Institutional Walk-Forward Grid Optimizer:
/// 1. Splits the historical series into 70% In-Sample Training and 30% Unseen Out-of-Sample Validation.
/// 2. Evaluates a 54-point multi-dimensional grid (`fast_ema` x `slow_ema` x `atr_stop` x `rsi_oversold`)
///    STRICTLY on the 70% In-Sample window so Out-of-Sample data is never snooped during selection.
/// 3. Evaluates the Top 8 In-Sample configurations on the unseen 30% Out-of-Sample window to verify generalization.
pub fn run_walk_forward_optimization(
    symbol: &str,
    candles: &[Candle],
    strategy_id: StrategyId,
    base_params: &StrategyParameters,
    base_risk: &ExecutionRiskConfig,
    objective: OptimizationObjective,
    min_in_sample_trades: usize,
) -> WalkForwardOptimizationReport {
    let n = candles.len();
    if n < 120 {
        return WalkForwardOptimizationReport {
            symbol: symbol.to_uppercase(),
            strategy_id,
            strategy_name: strategy_id.display_name().to_string(),
            objective,
            combinations_evaluated: 0,
            split_index: 0,
            top_candidates: Vec::new(),
        };
    }
    let split_idx = (((n as f64) * 0.70).round() as usize).clamp(40, n.saturating_sub(20).max(40));
    let embargo_bars = 3.min(n / 25);
    let is_candles = &candles[..split_idx.min(n)];
    let oos_start_idx = if split_idx + embargo_bars < n {
        split_idx + embargo_bars
    } else if split_idx < n {
        split_idx
    } else {
        0
    };

    let stop_grid = [2.0_f64, 2.8, 3.5];
    let mut candidate_configs: Vec<(StrategyParameters, f64)> = Vec::with_capacity(54);

    match strategy_id {
        StrategyId::BbRsiReversion | StrategyId::VwapInstitutional => {
            let bb_periods = [14_usize, 20, 28];
            let bb_stds = [1.75_f64, 2.0, 2.35];
            let rsi_os_grid = [30.0_f64, 36.0];
            for &bb_p in &bb_periods {
                for &bb_sd in &bb_stds {
                    for &stop_m in &stop_grid {
                        for &rsi_os in &rsi_os_grid {
                            let mut p = base_params.clone();
                            p.bollinger_period = bb_p;
                            p.bollinger_std_dev = bb_sd;
                            p.rsi_oversold = rsi_os;
                            candidate_configs.push((p, stop_m));
                        }
                    }
                }
            }
        }
        StrategyId::DonchianTurtle => {
            let dc_periods = [14_usize, 20, 32];
            let macro_periods = [80_usize, 120, 160];
            let adx_grid = [20.0_f64, 25.0];
            for &dc_p in &dc_periods {
                for &mac_p in &macro_periods {
                    for &stop_m in &stop_grid {
                        for &adx_th in &adx_grid {
                            let mut p = base_params.clone();
                            p.donchian_period = dc_p;
                            p.macro_sma_period = mac_p;
                            p.adx_trend_threshold = adx_th;
                            candidate_configs.push((p, stop_m));
                        }
                    }
                }
            }
        }
        _ => {
            let fast_grid = [12_usize, 20, 30];
            let slow_grid = [40_usize, 60, 90];
            let rsi_os_grid = [30.0_f64, 36.0];
            for &fast_p in &fast_grid {
                for &slow_p in &slow_grid {
                    if slow_p <= fast_p + 8 {
                        continue;
                    }
                    for &stop_m in &stop_grid {
                        for &rsi_os in &rsi_os_grid {
                            let mut p = base_params.clone();
                            p.fast_ema_period = fast_p;
                            p.slow_ema_period = slow_p;
                            p.donchian_period = fast_p;
                            p.rsi_oversold = rsi_os;
                            candidate_configs.push((p, stop_m));
                        }
                    }
                }
            }
        }
    }

    let evaluated = candidate_configs.len();
    let mut scored = Vec::with_capacity(evaluated);
    let bars_per_year_sqrt = infer_bars_per_year(symbol, candles).sqrt();
    let is_shared_base = build_shared_base_indicators(is_candles, base_params, base_risk);

    for (p, stop_m) in candidate_configs {
        let mut r = base_risk.clone();
        r.atr_stop_multiplier = stop_m;

        let is_indicators = build_indicators_from_base(&is_shared_base, is_candles, &p, &r);
        let is_m = run_backtest_core_from_index(
            symbol,
            is_candles,
            &is_indicators,
            0,
            strategy_id,
            &p,
            &r,
        );
        if is_m.total_trades < min_in_sample_trades {
            continue;
        }

        let score = match objective {
            OptimizationObjective::SharpeRatio => is_m.sharpe_ratio,
            OptimizationObjective::CalmarRatio => is_m.calmar_ratio,
            OptimizationObjective::SortinoRatio => is_m.sortino_ratio,
            OptimizationObjective::OmegaRatio => is_m.omega_ratio,
            OptimizationObjective::DeflatedSharpe => {
                let non_ann_sr = is_m.sharpe_ratio / bars_per_year_sqrt;
                let (_, dsr_k) = compute_psr_and_dsr(
                    non_ann_sr,
                    is_candles.len().saturating_sub(1),
                    is_m.return_skewness,
                    is_m.excess_kurtosis,
                    evaluated.max(2),
                );
                dsr_k / 10.0
            }
        };

        scored.push((score, p, stop_m, is_m));
    }

    // If strict min_trades filtered everything on a quiet asset, relax to >= 1 trade
    if scored.is_empty() && min_in_sample_trades > 1 {
        return run_walk_forward_optimization(
            symbol,
            candles,
            strategy_id,
            base_params,
            base_risk,
            objective,
            1,
        );
    }

    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    scored.truncate(8);

    let full_shared_base = build_shared_base_indicators(candles, base_params, base_risk);
    let mut top_candidates = Vec::with_capacity(scored.len());
    for (idx, (score, p, stop_m, is_m)) in scored.into_iter().enumerate() {
        let mut r = base_risk.clone();
        r.atr_stop_multiplier = stop_m;
        let full_indicators = build_indicators_from_base(&full_shared_base, candles, &p, &r);
        let oos_m = run_backtest_core_from_index(
            symbol,
            candles,
            &full_indicators,
            oos_start_idx,
            strategy_id,
            &p,
            &r,
        );

        let verdict = if oos_m.total_trades == 0 {
            "LOW_OOS_SAMPLE"
        } else if oos_m.total_return_pct > 0.0 && oos_m.sharpe_ratio >= 0.4 {
            "VALIDATED"
        } else if oos_m.total_return_pct >= -1.5 {
            "MODERATE"
        } else {
            "OVERFIT_RISK"
        };

        top_candidates.push(OptimizerCandidate {
            rank: idx + 1,
            params: p,
            atr_stop_multiplier: stop_m,
            objective_score: round2(score),
            in_sample_return_pct: is_m.total_return_pct,
            in_sample_sharpe: is_m.sharpe_ratio,
            in_sample_max_dd_pct: is_m.max_drawdown_pct,
            in_sample_trades: is_m.total_trades,
            out_of_sample_return_pct: oos_m.total_return_pct,
            out_of_sample_sharpe: oos_m.sharpe_ratio,
            out_of_sample_max_dd_pct: oos_m.max_drawdown_pct,
            out_of_sample_trades: oos_m.total_trades,
            robustness_verdict: verdict.to_string(),
        });
    }

    WalkForwardOptimizationReport {
        symbol: symbol.to_uppercase(),
        strategy_id,
        strategy_name: strategy_id.display_name().to_string(),
        objective,
        combinations_evaluated: evaluated,
        split_index: split_idx,
        top_candidates,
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
    fn test_walk_forward_grid_optimizer_evaluates_54_combinations() {
        let candles =
            generate_stress_scenario_candles("STRESS-REGIME", "1d", 320, 42, 1_750_000_000);
        let report = run_walk_forward_optimization(
            "SYNTH_EQUITY",
            &candles,
            StrategyId::EmaRegime,
            &StrategyParameters::default(),
            &ExecutionRiskConfig::default(),
            OptimizationObjective::SharpeRatio,
            2,
        );

        assert_eq!(report.combinations_evaluated, 54);
        assert!(!report.top_candidates.is_empty());
        assert!(report.top_candidates.len() <= 8);
        for pair in report.top_candidates.windows(2) {
            assert!(pair[0].objective_score >= pair[1].objective_score);
        }
    }

    #[test]
    fn test_optimizer_refuses_small_sample_overlap() {
        let candles =
            generate_stress_scenario_candles("STRESS-REGIME", "1d", 50, 42, 1_750_000_000);
        let report = run_walk_forward_optimization(
            "SYNTH_EQUITY",
            &candles,
            StrategyId::EmaRegime,
            &StrategyParameters::default(),
            &ExecutionRiskConfig::default(),
            OptimizationObjective::SharpeRatio,
            1,
        );
        assert_eq!(report.combinations_evaluated, 0);
        assert!(report.top_candidates.is_empty());
    }
}
