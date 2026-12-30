use crate::backtest::{compute_performance_metrics, run_backtest_core_from_index};
use crate::indicators::{build_indicators_from_base, build_shared_base_indicators};
use crate::prng::DeterministicRng;
use crate::types::{
    Candle, EquityPoint, ExecutionRiskConfig, MonteCarloFan, MonteCarloReport, MonthlyReturnRow,
    ParameterSensitivityCell, ParameterSensitivityReport, PerformanceMetrics, RollingMetricPoint,
    StrategyId, StrategyParameters, TradeRecord, ValidationBadge, ValidationBadgeCheck,
    WalkForwardReport,
};

/// Standard normal CDF approximation (Abramowitz & Stegun 7.1.26, max error < 1.5e-7).
pub fn normal_cdf(x: f64) -> f64 {
    if x == f64::INFINITY {
        return 1.0;
    }
    if x == f64::NEG_INFINITY {
        return 0.0;
    }
    if x.is_nan() {
        return 0.5;
    }
    let sign = if x < 0.0 { -1.0 } else { 1.0 };
    let z = x.abs() / std::f64::consts::SQRT_2;
    let t = 1.0 / (1.0 + 0.3275911 * z);
    let poly = t
        * (0.254829592
            + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
    let erf = 1.0 - poly * (-z * z).exp();
    0.5 * (1.0 + sign * erf)
}

/// Inverse standard normal quantile (Beasley-Springer-Moro rational approximation).
pub fn normal_inv_cdf(p: f64) -> f64 {
    let p = p.clamp(1e-9, 1.0 - 1e-9);
    // Acklam's approximation for central & tail regions
    let a = [
        -3.969_683_028_665_376e1,
        2.209_460_984_245_205e2,
        -2.759_285_104_469_687e2,
        1.383_577_518_672_69e2,
        -3.066_479_806_614_716e1,
        2.506_628_277_459_239,
    ];
    let b = [
        -5.447_609_879_822_406e1,
        1.615_858_368_580_409e2,
        -1.556_989_798_598_866e2,
        6.680_131_188_771_972e1,
        -1.328_068_155_288_572e1,
    ];
    let c = [
        -7.784_894_002_430_293e-3,
        -3.223_964_580_411_365e-1,
        -2.400_758_277_161_838,
        -2.549_732_539_343_734,
        4.374_664_141_464_968,
        2.938_163_982_698_783,
    ];
    let d = [
        7.784_695_709_041_462e-3,
        3.224_671_290_700_398e-1,
        2.445_134_137_142_996,
        3.754_408_661_907_416,
    ];

    let p_low = 0.02425;
    let p_high = 1.0 - p_low;

    if p < p_low {
        let q = (-2.0 * p.ln()).sqrt();
        (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
            / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1.0)
    } else if p <= p_high {
        let q = p - 0.5;
        let r = q * q;
        (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
            / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1.0)
    } else {
        let q = (-2.0 * (1.0 - p).ln()).sqrt();
        -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
            / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1.0)
    }
}

/// Bailey & López de Prado (2014) Probabilistic Sharpe Ratio (PSR %) and
/// Deflated Sharpe Ratio (DSR %) penalizing short samples, skewness, fat tails, and K trials.
pub fn compute_psr_and_dsr(
    non_annualized_sr: f64,
    sample_len: usize,
    skewness: f64,
    excess_kurtosis: f64,
    num_trials: usize,
) -> (f64, f64) {
    if sample_len < 8
        || !non_annualized_sr.is_finite()
        || !skewness.is_finite()
        || !excess_kurtosis.is_finite()
    {
        return (50.0, 50.0);
    }
    let t_minus_1 = (sample_len - 1) as f64;
    // Bailey & Lopez de Prado variance term uses raw kurtosis:
    // 1 - skew*SR + ((excess_kurtosis + 2) / 4) * SR^2.
    let inner = (1.0 - skewness * non_annualized_sr
        + ((excess_kurtosis + 2.0) / 4.0) * non_annualized_sr * non_annualized_sr)
        .max(1e-6);
    let sr_std_err = (inner / t_minus_1).sqrt();

    let psr = normal_cdf(non_annualized_sr / sr_std_err) * 100.0;

    let k = num_trials.max(2) as f64;
    #[allow(clippy::approx_constant)]
    let euler_gamma = 0.577_215_664_9_f64;
    let e_const = std::f64::consts::E;
    let expected_max_z = (1.0 - euler_gamma) * normal_inv_cdf(1.0 - 1.0 / k)
        + euler_gamma * normal_inv_cdf(1.0 - 1.0 / (k * e_const));
    let sr_benchmark = (1.0 / t_minus_1).sqrt() * expected_max_z.max(0.0);

    let dsr = normal_cdf((non_annualized_sr - sr_benchmark) / sr_std_err) * 100.0;
    (round1(psr), round1(dsr))
}

/// Convert Unix UTC seconds to `(year, month_1_to_12)` via Howard Hinnant's civil-from-days algorithm.
pub fn unix_to_year_month(unix_secs: i64) -> (i32, usize) {
    let days = unix_secs.div_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = (y + if m <= 2 { 1 } else { 0 }) as i32;
    (year, (m as usize).clamp(1, 12))
}

/// Build QuantStats-style `Year x Month + YTD` return matrix from the portfolio equity curve.
pub fn compute_monthly_returns(equity_curve: &[EquityPoint]) -> Vec<MonthlyReturnRow> {
    if equity_curve.len() < 2 {
        return Vec::new();
    }

    let mut rows: Vec<MonthlyReturnRow> = Vec::new();
    let mut current_ym = unix_to_year_month(equity_curve[0].timestamp);
    let mut month_start_eq = equity_curve[0].equity.max(1e-9);
    let mut last_eq = month_start_eq;

    let record_month =
        |rows: &mut Vec<MonthlyReturnRow>, ym: (i32, usize), start_eq: f64, end_eq: f64| {
            let ret = ((end_eq - start_eq) / start_eq.max(1e-9)) * 100.0;
            let row = if let Some(r) = rows.iter_mut().find(|r| r.year == ym.0) {
                r
            } else {
                rows.push(MonthlyReturnRow {
                    year: ym.0,
                    months: [None; 12],
                    ytd_pct: 0.0,
                });
                rows.last_mut().expect("just pushed")
            };
            row.months[ym.1 - 1] = Some(round2(ret));
        };

    for pt in equity_curve.iter().skip(1) {
        let ym = unix_to_year_month(pt.timestamp);
        if ym != current_ym {
            record_month(&mut rows, current_ym, month_start_eq, last_eq);
            current_ym = ym;
            month_start_eq = last_eq;
        }
        last_eq = pt.equity.max(1e-9);
    }
    record_month(&mut rows, current_ym, month_start_eq, last_eq);

    for row in &mut rows {
        let compounded = row
            .months
            .iter()
            .flatten()
            .fold(1.0_f64, |acc, &m_pct| acc * (1.0 + m_pct / 100.0));
        row.ytd_pct = round2((compounded - 1.0) * 100.0);
    }
    rows.sort_by_key(|r| r.year);
    rows
}

/// Compute 60-bar rolling annualized Sharpe and annualized Volatility (%) series.
pub fn compute_rolling_metrics(
    equity_curve: &[EquityPoint],
    bars_per_year: f64,
    risk_free_rate_pct: f64,
) -> Vec<RollingMetricPoint> {
    let n = equity_curve.len();
    let window = 50_usize.min(n.saturating_sub(2)).max(12);
    let mut out = Vec::with_capacity(n);
    if n == 0 {
        return out;
    }

    let rf_per_bar = (risk_free_rate_pct / 100.0) / bars_per_year.max(1.0);
    let mut rets = vec![0.0; n];
    for i in 1..n {
        let prev = equity_curve[i - 1].equity.max(1e-9);
        rets[i] = (equity_curve[i].equity - prev) / prev;
    }

    for i in 0..n {
        if i < window {
            out.push(RollingMetricPoint {
                timestamp: equity_curve[i].timestamp,
                rolling_sharpe: None,
                rolling_volatility_pct: None,
            });
            continue;
        }
        let slice = &rets[(i + 1 - window)..=i];
        let mean = slice.iter().sum::<f64>() / window as f64;
        let denom = (window.saturating_sub(1)).max(1) as f64;
        let var = slice
            .iter()
            .map(|r| {
                let d = r - mean;
                d * d
            })
            .sum::<f64>()
            / denom;
        let std = var.sqrt();
        let vol_pct = std * bars_per_year.sqrt() * 100.0;
        let r_sharpe = if std > 1e-10 {
            Some(round2(((mean - rf_per_bar) / std) * bars_per_year.sqrt()))
        } else {
            Some(0.0)
        };
        out.push(RollingMetricPoint {
            timestamp: equity_curve[i].timestamp,
            rolling_sharpe: r_sharpe,
            rolling_volatility_pct: Some(round2(vol_pct)),
        });
    }

    out
}

/// Evaluate a 3x3 parameter perturbation neighborhood around `(fast_ema_period, atr_stop_multiplier)`
/// to check whether performance sits on a stable plateau vs. an overfit parameter spike.
pub fn compute_parameter_sensitivity(
    symbol: &str,
    candles: &[Candle],
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> ParameterSensitivityReport {
    let base_fast = match strategy_id {
        StrategyId::BbRsiReversion | StrategyId::VwapInstitutional => {
            params.bollinger_period.max(8)
        }
        StrategyId::DonchianTurtle => params.donchian_period.max(8),
        _ => params.fast_ema_period.max(6),
    };
    let fast_grid = [
        ((base_fast as f64) * 0.80).round() as usize,
        base_fast,
        ((base_fast as f64) * 1.25).round() as usize,
    ];
    let stop_grid = [
        round2((risk.atr_stop_multiplier * 0.85).max(1.0)),
        round2(risk.atr_stop_multiplier),
        round2(risk.atr_stop_multiplier * 1.15),
    ];

    let shared_base = build_shared_base_indicators(candles, params, risk);
    let mut cells = Vec::with_capacity(9);
    let mut profitable = 0_usize;

    for &f_p in &fast_grid {
        let mut p = params.clone();
        match strategy_id {
            StrategyId::BbRsiReversion | StrategyId::VwapInstitutional => {
                p.bollinger_period = f_p.max(6);
            }
            StrategyId::DonchianTurtle => {
                p.donchian_period = f_p.max(6);
            }
            _ => {
                p.fast_ema_period = f_p.max(4);
                if p.slow_ema_period <= p.fast_ema_period + 4 {
                    p.slow_ema_period = p.fast_ema_period + 10;
                }
            }
        }
        let indicators = build_indicators_from_base(&shared_base, candles, &p, risk);

        for &s_m in &stop_grid {
            let mut r = risk.clone();
            r.atr_stop_multiplier = s_m;

            let metrics =
                run_backtest_core_from_index(symbol, candles, &indicators, 0, strategy_id, &p, &r);
            if metrics.total_return_pct > 0.0 {
                profitable += 1;
            }
            let swept_period = match strategy_id {
                StrategyId::BbRsiReversion | StrategyId::VwapInstitutional => p.bollinger_period,
                StrategyId::DonchianTurtle => p.donchian_period,
                _ => p.fast_ema_period,
            };
            cells.push(ParameterSensitivityCell {
                fast_ema_period: swept_period,
                atr_stop_multiplier: s_m,
                total_return_pct: metrics.total_return_pct,
                sharpe_ratio: metrics.sharpe_ratio,
            });
        }
    }

    let pct = round1((profitable as f64 / cells.len().max(1) as f64) * 100.0);
    let verdict = if pct >= 75.0 {
        "ROBUST_PLATEAU"
    } else if pct >= 44.0 {
        "MODERATE_STABILITY"
    } else {
        "FRAGILE_PARAMETER_REGION"
    };

    ParameterSensitivityReport {
        cells,
        profitable_neighbors_pct: pct,
        plateau_verdict: verdict.to_string(),
    }
}

/// Transparent anti-overfit badge shown next to every backtest result.
/// It does not claim the strategy will work live; it grades how much
/// evidence the backtest itself carries.
#[allow(clippy::too_many_arguments)]
pub fn compute_validation_badge(
    data_source: &str,
    bars: usize,
    metrics: &PerformanceMetrics,
    walk_forward: &WalkForwardReport,
    sensitivity: &ParameterSensitivityReport,
    friction_bps: f64,
) -> ValidationBadge {
    let upper = data_source.to_uppercase();
    let synthetic_data = upper.contains("SYNTHETIC")
        || upper.contains("STRESS")
        || upper.contains("OFFLINE FALLBACK");
    let oos = &walk_forward.out_of_sample_metrics;
    let mut checks = Vec::new();
    let mut score = 0.0_f64;
    let mut add = |label: &str,
                   status: &str,
                   detail: String,
                   points: f64,
                   checks: &mut Vec<ValidationBadgeCheck>| {
        score += points;
        checks.push(ValidationBadgeCheck {
            label: label.to_string(),
            status: status.to_string(),
            detail,
        });
    };
    if synthetic_data {
        add(
            "Data",
            "fail",
            format!("Synthetic/offline series ({bars} bars) — not market evidence"),
            0.0,
            &mut checks,
        );
    } else if bars >= 250 {
        add(
            "Data",
            "pass",
            format!("{bars} bars of market data"),
            15.0,
            &mut checks,
        );
    } else if bars >= 120 {
        add(
            "Data",
            "warn",
            format!("Only {bars} bars — short sample"),
            8.0,
            &mut checks,
        );
    } else {
        add(
            "Data",
            "fail",
            format!("Only {bars} bars — too short to judge"),
            0.0,
            &mut checks,
        );
    }
    if metrics.total_trades >= 30 {
        add(
            "Trades",
            "pass",
            format!("{} round-trips", metrics.total_trades),
            15.0,
            &mut checks,
        );
    } else if metrics.total_trades >= 10 {
        add(
            "Trades",
            "warn",
            format!("{} round-trips — thin sample", metrics.total_trades),
            8.0,
            &mut checks,
        );
    } else {
        add(
            "Trades",
            "fail",
            format!("{} round-trips — not enough trades", metrics.total_trades),
            0.0,
            &mut checks,
        );
    }
    if oos.total_trades >= 10 && oos.sharpe_ratio > 0.0 {
        add(
            "Out-of-sample",
            "pass",
            format!(
                "{} OOS trades, Sharpe {:.2}",
                oos.total_trades, oos.sharpe_ratio
            ),
            25.0,
            &mut checks,
        );
    } else if oos.total_trades >= 5 {
        add(
            "Out-of-sample",
            "warn",
            format!(
                "{} OOS trades, Sharpe {:.2}",
                oos.total_trades, oos.sharpe_ratio
            ),
            12.0,
            &mut checks,
        );
    } else {
        add(
            "Out-of-sample",
            "fail",
            format!(
                "{} OOS trades, Sharpe {:.2}",
                oos.total_trades, oos.sharpe_ratio
            ),
            0.0,
            &mut checks,
        );
    }
    if metrics.deflated_sharpe_pct >= 95.0 {
        add(
            "Deflated Sharpe",
            "pass",
            format!(
                "DSR {:.0}% (K=8 trials assumed)",
                metrics.deflated_sharpe_pct
            ),
            20.0,
            &mut checks,
        );
    } else if metrics.deflated_sharpe_pct >= 80.0 {
        add(
            "Deflated Sharpe",
            "warn",
            format!(
                "DSR {:.0}% (K=8 trials assumed)",
                metrics.deflated_sharpe_pct
            ),
            10.0,
            &mut checks,
        );
    } else {
        add(
            "Deflated Sharpe",
            "fail",
            format!(
                "DSR {:.0}% (K=8 trials assumed)",
                metrics.deflated_sharpe_pct
            ),
            0.0,
            &mut checks,
        );
    }
    if sensitivity.plateau_verdict == "SKIPPED" {
        add(
            "Parameter plateau",
            "warn",
            "Sensitivity sweep skipped".to_string(),
            5.0,
            &mut checks,
        );
    } else if sensitivity.profitable_neighbors_pct >= 60.0 {
        add(
            "Parameter plateau",
            "pass",
            format!(
                "{:.0}% of neighboring parameters profitable",
                sensitivity.profitable_neighbors_pct
            ),
            15.0,
            &mut checks,
        );
    } else if sensitivity.profitable_neighbors_pct >= 40.0 {
        add(
            "Parameter plateau",
            "warn",
            format!(
                "{:.0}% of neighboring parameters profitable",
                sensitivity.profitable_neighbors_pct
            ),
            8.0,
            &mut checks,
        );
    } else {
        add(
            "Parameter plateau",
            "fail",
            format!(
                "Only {:.0}% of neighboring parameters profitable",
                sensitivity.profitable_neighbors_pct
            ),
            0.0,
            &mut checks,
        );
    }
    if friction_bps > 0.0 {
        add(
            "Friction",
            "pass",
            format!("{friction_bps:.1} bps commission+spread+slippage modeled"),
            10.0,
            &mut checks,
        );
    } else {
        add(
            "Friction",
            "fail",
            "No trading friction modeled".to_string(),
            0.0,
            &mut checks,
        );
    }
    let insufficient = synthetic_data || bars < 120 || metrics.total_trades < 10;
    let grade = if synthetic_data {
        "SYNTHETIC"
    } else if insufficient {
        "INSUFFICIENT"
    } else if score >= 80.0 {
        "A"
    } else if score >= 65.0 {
        "B"
    } else if score >= 50.0 {
        "C"
    } else {
        "D"
    }
    .to_string();
    let summary = format!(
        "Grade {grade} ({score:.0}/100): {} trades, {} OOS trades (Sharpe {:.2}), DSR {:.0}% at K=8, {:.0}% profitable neighbors, {friction_bps:.1} bps friction.",
        metrics.total_trades,
        oos.total_trades,
        oos.sharpe_ratio,
        metrics.deflated_sharpe_pct,
        sensitivity.profitable_neighbors_pct
    );
    ValidationBadge {
        grade,
        score: round1(score),
        summary,
        bars,
        total_trades: metrics.total_trades,
        oos_trades: oos.total_trades,
        oos_sharpe: round2(oos.sharpe_ratio),
        deflated_sharpe_pct: metrics.deflated_sharpe_pct,
        dsr_trials_assumed: 8,
        profitable_neighbors_pct: sensitivity.profitable_neighbors_pct,
        friction_bps: round1(friction_bps.max(0.0)),
        synthetic_data,
        checks,
    }
}

pub fn compute_walk_forward(
    symbol: &str,
    initial_capital: f64,
    risk_free_rate_pct: f64,
    candles: &[Candle],
    equity_curve: &[EquityPoint],
    trades: &[TradeRecord],
) -> WalkForwardReport {
    let n = candles.len();
    let split_idx = (((n as f64) * 0.70).round() as usize).clamp(1, n.saturating_sub(1).max(1));
    let embargo_bars = if n >= 50 { 3.min(n / 25) } else { 0 };
    let oos_start_idx = (split_idx + embargo_bars).min(n.saturating_sub(1));
    let split_ts = candles
        .get(split_idx)
        .map(|c| c.timestamp)
        .unwrap_or_default();
    let oos_start_ts = candles
        .get(oos_start_idx)
        .map(|c| c.timestamp)
        .unwrap_or(split_ts);

    let is_candles = &candles[..split_idx];
    let oos_candles = if oos_start_idx < n {
        &candles[oos_start_idx..]
    } else {
        candles
    };

    let is_eq = &equity_curve[..split_idx.min(equity_curve.len())];
    let oos_eq_raw = if oos_start_idx < equity_curve.len() {
        &equity_curve[oos_start_idx..]
    } else {
        equity_curve
    };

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
    // Purge overlap trades opened in In-Sample so OOS reflects strictly unseen entries
    let oos_trades: Vec<TradeRecord> = trades
        .iter()
        .filter(|t| t.entry_time >= oos_start_ts && t.exit_time >= oos_start_ts)
        .cloned()
        .collect();

    let is_fees: f64 = is_trades.iter().map(|t| t.fees_paid).sum();
    let oos_fees: f64 = oos_trades.iter().map(|t| t.fees_paid).sum();
    let is_cb = is_trades
        .iter()
        .any(|t| t.exit_reason.contains("Circuit Breaker"));
    let oos_cb = oos_trades
        .iter()
        .any(|t| t.exit_reason.contains("Circuit Breaker"));

    let is_metrics = compute_performance_metrics(
        symbol,
        initial_capital,
        risk_free_rate_pct,
        is_candles,
        is_eq,
        &is_trades,
        is_max_dd,
        is_bars_in_mkt,
        is_fees,
        is_cb,
    );

    let oos_metrics = compute_performance_metrics(
        symbol,
        oos_start_cap,
        risk_free_rate_pct,
        oos_candles,
        &oos_eq,
        &oos_trades,
        oos_max_dd,
        oos_bars_in_mkt,
        oos_fees,
        oos_cb,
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

pub fn evaluate_wf_verdict(
    is_m: &PerformanceMetrics,
    oos_m: &PerformanceMetrics,
) -> (String, f64, String) {
    if is_m.total_trades == 0 || oos_m.total_trades == 0 {
        let detail = if is_m.total_trades == 0 && oos_m.total_trades == 0 {
            "No trades triggered across either partition; widen lookback or relax thresholds."
                .to_string()
        } else if oos_m.total_trades == 0 {
            format!(
                "Zero trades executed in unseen Out-of-Sample window ({} In-Sample trades); idle cash yield cannot validate signal generalization.",
                is_m.total_trades
            )
        } else {
            format!(
                "Zero In-Sample training trades ({} Out-of-Sample trades); insufficient calibration history.",
                oos_m.total_trades
            )
        };
        return ("LOW_SAMPLE".to_string(), 45.0, detail);
    }

    let oos_positive = oos_m.total_return_pct > 0.0;
    let oos_beats_bh = oos_m.alpha_pct >= 0.0;

    if oos_m.sharpe_ratio >= 0.75 && oos_positive {
        let score = (78.0 + (oos_m.sharpe_ratio * 7.5)).clamp(78.0, 98.0);
        (
            "ROBUST_EDGE".to_string(),
            round1(score),
            format!(
                "Unseen Out-of-Sample Sharpe ({:.2}) and net return ({:+.2}%) confirm strong generalization.",
                oos_m.sharpe_ratio, oos_m.total_return_pct
            ),
        )
    } else if oos_positive || (oos_beats_bh && oos_m.max_drawdown_pct < 10.0) {
        (
            "CONSISTENT".to_string(),
            73.0,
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
                "In-Sample Sharpe ({:.2}) degraded Out-of-Sample ({:.2}) — check parameter sensitivity matrix.",
                is_m.sharpe_ratio, oos_m.sharpe_ratio
            ),
        )
    } else {
        (
            "REGIME_SHIFT".to_string(),
            55.0,
            format!(
                "Unseen 30% window exhibited adverse sector regime (OOS Return {:+.2}%, Max DD -{:.2}%).",
                oos_m.total_return_pct, oos_m.max_drawdown_pct
            ),
        )
    }
}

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

    // Normalize each trade's net P&L by the running account equity at trade entry (not static initial capital)
    // so geometric compounding does not distort later trades after significant gains or drawdowns.
    let mut running_eq = initial_capital.max(1.0);
    let mut portfolio_returns: Vec<f64> = Vec::with_capacity(trades.len());
    for t in trades {
        portfolio_returns.push((t.net_pnl / running_eq.max(1.0)).clamp(-0.35, 0.80));
        running_eq = (running_eq + t.net_pnl).max(initial_capital * 0.05);
    }

    let n_rets = portfolio_returns.len();
    let horizon = trades.len().clamp(8, 60);
    let steps = horizon + 1;
    // Politis & Romano (1994) Stationary Block Bootstrap: preserves serial win/loss streak clustering
    let expected_block_len = (n_rets as f64).cbrt().floor().clamp(2.0, 6.0);
    let restart_prob = if n_rets >= 6 {
        1.0 / expected_block_len
    } else {
        1.0
    };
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
        let mut block_cursor = rng.next_usize(n_rets);

        for step_idx in 0..horizon {
            if step_idx > 0 {
                if rng.next_f64() < restart_prob {
                    block_cursor = rng.next_usize(n_rets);
                } else {
                    block_cursor = (block_cursor + 1) % n_rets;
                }
            }
            let r = portfolio_returns[block_cursor];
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

pub fn percentile_sorted(sorted: &[f64], q: f64) -> f64 {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stress_scenarios::generate_stress_scenario_candles;

    #[test]
    fn test_parameter_sensitivity_sweeps_active_period_for_donchian() {
        let bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 260, 42, 1_750_000_000);
        let report = compute_parameter_sensitivity(
            "SYNTH_EQUITY",
            &bars,
            StrategyId::DonchianTurtle,
            &StrategyParameters::default(),
            &ExecutionRiskConfig::default(),
        );
        assert_eq!(report.cells.len(), 9);
        let unique_periods: std::collections::BTreeSet<usize> =
            report.cells.iter().map(|c| c.fast_ema_period).collect();
        assert_eq!(unique_periods.len(), 3);
    }

    #[test]
    fn test_monte_carlo_normalizes_by_running_equity() {
        let make_trade = |id: usize, pnl: f64| TradeRecord {
            id,
            strategy: "test".to_string(),
            signal_time: 1000,
            entry_time: 2000,
            exit_time: 3000,
            entry_price: 100.0,
            exit_price: 110.0,
            quantity: 1.0,
            notional: 100.0,
            gross_pnl: pnl,
            fees_paid: 0.0,
            slippage_impact_bps: 0.0,
            net_pnl: pnl,
            return_pct: 10.0,
            bars_held: 1,
            entry_reason: String::new(),
            exit_reason: String::new(),
            is_short: false,
        };
        let trades = vec![make_trade(1, 5_000.0), make_trade(2, 7_500.0)];
        let report = run_monte_carlo_bootstrap(10_000.0, &trades, 100);
        assert!(report.median_final_equity.is_finite());
        assert!(report.median_final_equity > 10_000.0);
        // True fractional equity returns are both +50%, so 8 steps -> 10000 * 1.5^8 = 256,289.06
        // whereas dividing trade #2 by static initial_capital would have produced +75% per draw.
        assert!((report.median_final_equity - 256_289.06).abs() < 1.0);
    }

    #[test]
    fn test_normal_cdf_infinities_and_psr_finite_guards() {
        assert_eq!(normal_cdf(f64::INFINITY), 1.0);
        assert_eq!(normal_cdf(f64::NEG_INFINITY), 0.0);
        assert_eq!(
            compute_psr_and_dsr(0.1, 100, f64::NAN, 0.0, 10),
            (50.0, 50.0)
        );
    }

    #[test]
    fn test_validation_badge_grades_evidence_and_flags_synthetic() {
        let metrics = PerformanceMetrics {
            total_trades: 40,
            deflated_sharpe_pct: 97.0,
            ..Default::default()
        };
        let wf = WalkForwardReport {
            split_index: 280,
            split_timestamp: 0,
            in_sample_ratio_pct: 70.0,
            in_sample_metrics: PerformanceMetrics::default(),
            out_of_sample_metrics: PerformanceMetrics {
                total_trades: 12,
                sharpe_ratio: 1.1,
                ..Default::default()
            },
            stability_score: 80.0,
            verdict: "CONSISTENT".to_string(),
            summary: String::new(),
        };
        let sens = ParameterSensitivityReport {
            cells: Vec::new(),
            profitable_neighbors_pct: 75.0,
            plateau_verdict: "STABLE_PLATEAU".to_string(),
        };
        let badge = compute_validation_badge("Live Feed", 400, &metrics, &wf, &sens, 7.0);
        assert_eq!(badge.grade, "A");
        assert_eq!(badge.checks.len(), 6);
        let synth =
            compute_validation_badge("SYNTHETIC OFFLINE FALLBACK", 400, &metrics, &wf, &sens, 7.0);
        assert_eq!(synth.grade, "SYNTHETIC");
        assert!(synth.synthetic_data);
    }
}
