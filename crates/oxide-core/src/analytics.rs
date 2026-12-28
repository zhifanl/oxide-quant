use crate::backtest::compute_performance_metrics;
use crate::domain::{
    Candle, EquityPoint, MonteCarloFan, MonteCarloReport, TradeRecord, WalkForwardReport,
};
use crate::prng::DeterministicRng;

/// Compute 70% In-Sample vs 30% Out-of-Sample Walk-Forward validation metrics
/// to quantify parameter stability and guard against historical curve-fitting.
pub fn compute_walk_forward(
    initial_capital: f64,
    candles: &[Candle],
    equity_curve: &[EquityPoint],
    trades: &[TradeRecord],
) -> WalkForwardReport {
    let n = candles.len();
    let split_idx = ((n as f64) * 0.70).round() as usize;
    let split_idx = split_idx.clamp(1, n.saturating_sub(1).max(1));
    let split_ts = candles
        .get(split_idx)
        .map(|c| c.timestamp)
        .unwrap_or_default();

    let is_candles = &candles[..split_idx];
    let oos_candles = if split_idx < n {
        &candles[split_idx..]
    } else {
        candles
    };

    let is_eq = &equity_curve[..split_idx.min(equity_curve.len())];
    let oos_eq_raw = if split_idx < equity_curve.len() {
        &equity_curve[split_idx..]
    } else {
        equity_curve
    };

    // Normalize OOS equity curve starting from OOS split capital
    let oos_start_cap = oos_eq_raw
        .first()
        .map(|e| e.equity.max(1.0))
        .unwrap_or(initial_capital);
    let oos_start_bench = oos_eq_raw
        .first()
        .map(|e| e.benchmark_equity.max(1.0))
        .unwrap_or(initial_capital);

    let mut oos_peak = oos_start_cap;
    let mut oos_max_dd = 0.0_f64;
    let mut oos_bars_in_mkt = 0_usize;
    let oos_eq: Vec<EquityPoint> = oos_eq_raw
        .iter()
        .map(|pt| {
            if pt.equity > oos_peak {
                oos_peak = pt.equity;
            }
            let dd = if oos_peak > 0.0 {
                ((oos_peak - pt.equity) / oos_peak) * 100.0
            } else {
                0.0
            };
            if dd > oos_max_dd {
                oos_max_dd = dd;
            }
            if pt.position_value > 0.0 {
                oos_bars_in_mkt += 1;
            }
            EquityPoint {
                timestamp: pt.timestamp,
                equity: pt.equity,
                benchmark_equity: oos_start_cap * (pt.benchmark_equity / oos_start_bench),
                drawdown_pct: dd,
                position_value: pt.position_value,
            }
        })
        .collect();

    let is_max_dd = is_eq.iter().map(|e| e.drawdown_pct).fold(0.0_f64, f64::max);
    let is_bars_in_mkt = is_eq.iter().filter(|e| e.position_value > 0.0).count();

    let is_trades: Vec<TradeRecord> = trades
        .iter()
        .filter(|t| t.exit_time < split_ts)
        .cloned()
        .collect();
    let oos_trades: Vec<TradeRecord> = trades
        .iter()
        .filter(|t| t.exit_time >= split_ts)
        .cloned()
        .collect();

    let is_fees: f64 = is_trades.iter().map(|t| t.fees_paid).sum();
    let oos_fees: f64 = oos_trades.iter().map(|t| t.fees_paid).sum();

    let is_metrics = compute_performance_metrics(
        initial_capital,
        is_candles,
        is_eq,
        &is_trades,
        is_max_dd,
        is_bars_in_mkt,
        is_fees,
        false,
    );

    let oos_metrics = compute_performance_metrics(
        oos_start_cap,
        oos_candles,
        &oos_eq,
        &oos_trades,
        oos_max_dd,
        oos_bars_in_mkt,
        oos_fees,
        false,
    );

    let (verdict, stability_score, summary) = evaluate_wf_verdict(&is_metrics, &oos_metrics);

    WalkForwardReport {
        split_index: split_idx,
        split_timestamp: split_ts,
        in_sample_ratio_pct: 70.0,
        in_sample_metrics: is_metrics,
        out_of_sample_metrics: oos_metrics,
        stability_score,
        verdict,
        summary,
    }
}

fn evaluate_wf_verdict(
    is_m: &crate::domain::PerformanceMetrics,
    oos_m: &crate::domain::PerformanceMetrics,
) -> (String, f64, String) {
    if is_m.total_trades == 0 && oos_m.total_trades == 0 {
        return (
            "LOW_SAMPLE".to_string(),
            50.0,
            "No trades triggered across either window; widen horizon or relax signal thresholds."
                .to_string(),
        );
    }

    let oos_positive = oos_m.total_return_pct > 0.0;
    let oos_beats_bh = oos_m.alpha_pct >= 0.0;

    if oos_m.sharpe_ratio >= 0.8 && oos_positive {
        let score = (78.0 + (oos_m.sharpe_ratio * 7.5)).clamp(78.0, 98.0);
        (
            "ROBUST_EDGE".to_string(),
            round1(score),
            format!(
                "Out-of-Sample Sharpe ({:.2}) and net return ({:+.2}%) confirm strong unseen-data generalization.",
                oos_m.sharpe_ratio, oos_m.total_return_pct
            ),
        )
    } else if oos_positive || (oos_beats_bh && oos_m.max_drawdown_pct < 8.0) {
        (
            "CONSISTENT".to_string(),
            72.0,
            format!(
                "Strategy preserved edge in unseen Out-of-Sample testing (Return {:+.2}%, Alpha {:+.2}% vs B&H).",
                oos_m.total_return_pct, oos_m.alpha_pct
            ),
        )
    } else if is_m.sharpe_ratio > 1.2 && oos_m.sharpe_ratio < -0.5 {
        (
            "OVERFIT_WARNING".to_string(),
            32.0,
            format!(
                "Strong In-Sample Sharpe ({:.2}) degraded sharply Out-of-Sample ({:.2}) — reduce parameter complexity.",
                is_m.sharpe_ratio, oos_m.sharpe_ratio
            ),
        )
    } else {
        (
            "REGIME_SHIFT".to_string(),
            54.0,
            format!(
                "Unseen window exhibited adverse market regime (OOS Return {:+.2}%, Max DD -{:.2}%).",
                oos_m.total_return_pct, oos_m.max_drawdown_pct
            ),
        )
    }
}

/// Run 250 bootstrapped Monte Carlo trade-sequence simulations with replacement
/// to estimate tail drawdown (`P95 Max DD`) and 90% equity confidence bands (`P5..P95`).
pub fn run_monte_carlo_bootstrap(
    initial_capital: f64,
    trades: &[TradeRecord],
    simulations: usize,
) -> MonteCarloReport {
    let simulations = simulations.clamp(50, 500);
    if trades.is_empty() {
        return MonteCarloReport {
            simulations,
            horizon_trades: 0,
            median_final_equity: initial_capital,
            p5_final_equity: initial_capital,
            p95_final_equity: initial_capital,
            median_return_pct: 0.0,
            p95_max_drawdown_pct: 0.0,
            prob_profit_pct: 0.0,
            fan: MonteCarloFan {
                p5: vec![initial_capital],
                p25: vec![initial_capital],
                p50: vec![initial_capital],
                p75: vec![initial_capital],
                p95: vec![initial_capital],
            },
        };
    }

    // Express each trade's portfolio-level return relative to equity
    let portfolio_returns: Vec<f64> = trades
        .iter()
        .map(|t| (t.net_pnl / initial_capital.max(1.0)).clamp(-0.35, 0.80))
        .collect();

    let horizon = trades.len().clamp(8, 60);
    let steps = horizon + 1;
    let mut rng = DeterministicRng::from_seed(0x517c_c1b7_2722_0a95 ^ (trades.len() as u64));

    let mut paths: Vec<Vec<f64>> = Vec::with_capacity(simulations);
    let mut max_dds: Vec<f64> = Vec::with_capacity(simulations);
    let mut final_equities: Vec<f64> = Vec::with_capacity(simulations);

    for _ in 0..simulations {
        let mut eq = initial_capital;
        let mut peak = initial_capital;
        let mut max_dd = 0.0_f64;
        let mut path = Vec::with_capacity(steps);
        path.push(eq);

        for _ in 0..horizon {
            let pick = rng.next_usize(portfolio_returns.len());
            let r = portfolio_returns[pick];
            eq = (eq * (1.0 + r)).max(initial_capital * 0.05);
            if eq > peak {
                peak = eq;
            }
            let dd = ((peak - eq) / peak) * 100.0;
            if dd > max_dd {
                max_dd = dd;
            }
            path.push(round2(eq));
        }

        final_equities.push(eq);
        max_dds.push(max_dd);
        paths.push(path);
    }

    final_equities.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    max_dds.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));

    let profitable = final_equities
        .iter()
        .filter(|&&e| e > initial_capital)
        .count();
    let prob_profit_pct = (profitable as f64 / simulations as f64) * 100.0;

    let median_final = percentile_sorted(&final_equities, 0.50);
    let p5_final = percentile_sorted(&final_equities, 0.05);
    let p95_final = percentile_sorted(&final_equities, 0.95);
    let p95_dd = percentile_sorted(&max_dds, 0.95);
    let median_ret = ((median_final - initial_capital) / initial_capital) * 100.0;

    let mut p5_curve = Vec::with_capacity(steps);
    let mut p25_curve = Vec::with_capacity(steps);
    let mut p50_curve = Vec::with_capacity(steps);
    let mut p75_curve = Vec::with_capacity(steps);
    let mut p95_curve = Vec::with_capacity(steps);
    let mut col = Vec::with_capacity(simulations);

    for s in 0..steps {
        col.clear();
        for path in &paths {
            col.push(path[s]);
        }
        col.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        p5_curve.push(round2(percentile_sorted(&col, 0.05)));
        p25_curve.push(round2(percentile_sorted(&col, 0.25)));
        p50_curve.push(round2(percentile_sorted(&col, 0.50)));
        p75_curve.push(round2(percentile_sorted(&col, 0.75)));
        p95_curve.push(round2(percentile_sorted(&col, 0.95)));
    }

    MonteCarloReport {
        simulations,
        horizon_trades: horizon,
        median_final_equity: round2(median_final),
        p5_final_equity: round2(p5_final),
        p95_final_equity: round2(p95_final),
        median_return_pct: round2(median_ret),
        p95_max_drawdown_pct: round2(p95_dd),
        prob_profit_pct: round1(prob_profit_pct),
        fan: MonteCarloFan {
            p5: p5_curve,
            p25: p25_curve,
            p50: p50_curve,
            p75: p75_curve,
            p95: p95_curve,
        },
    }
}

fn percentile_sorted(sorted: &[f64], q: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() - 1) as f64 * q.clamp(0.0, 1.0)).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

fn round1(v: f64) -> f64 {
    if v.is_finite() {
        (v * 10.0).round() / 10.0
    } else {
        0.0
    }
}

fn round2(v: f64) -> f64 {
    if v.is_finite() {
        (v * 100.0).round() / 100.0
    } else {
        0.0
    }
}
