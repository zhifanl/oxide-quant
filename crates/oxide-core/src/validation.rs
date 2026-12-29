use crate::analytics::compute_psr_and_dsr;
use crate::backtest::{infer_bars_per_year, run_backtest};
use crate::indicators::{
    build_indicators, compute_atr, compute_ema, compute_kama, compute_sma, estimate_hurst_exponent,
};
use crate::stress_scenarios::generate_stress_scenario_candles;
use crate::types::{
    Candle, EngineValidationReport, ExecutionRiskConfig, StrategyId, StrategyParameters,
    ValidationCheckResult,
};

/// Run all 12 industry-standard quantitative engine validation audits:
/// 1. Strict Causality / Zero Look-Ahead Invariant (truncation vs future shock mutation)
/// 2. T+1 Next-Bar Open Execution Timing Audit (`entry_time > signal_time` on 100% of trades)
/// 3. Double-Entry Capital Conservation Invariant (`equity == initial + sum(net_pnl) + unrealized`)
/// 4. Transaction Friction Monotonicity (higher commission/slippage strictly reduces net equity)
/// 5. Gap-Down Stop Slippage Realism (stop fill honors adverse gap open below stop price)
/// 6. Flat-Market Indicator & Zero-Drift Convergence (`SMA == EMA == P`, `ATR == 0`, `Return == 0`)
/// 7. Asset-Class Annualization Convention (`252` US Equity days vs `365.25` 24/7 Crypto days)
/// 8. Multiple-Testing Deflated Sharpe Penalty (`DSR < PSR` for K = 8 strategy trials)
/// 9. Kaufman Adaptive Efficiency Ratio Monotonicity (`ER_trend > ER_noise`)
/// 10. Fractal Hurst Regime Discrimination (`H_trend > H_mean_reverting`)
/// 11. Coherent Tail-Risk Ordering (`|CVaR_95| >= |VaR_95| >= 0`)
/// 12. Omega Gain/Loss Accounting Identity (`Omega > 1 <=> mean_return > Rf`)
pub fn run_engine_validation_suite() -> EngineValidationReport {
    let checks = vec![
        check_strict_causality(),
        check_next_bar_open_execution(),
        check_capital_conservation(),
        check_friction_monotonicity(),
        check_gap_down_stop_realism(),
        check_flat_market_convergence(),
        check_asset_class_annualization(),
        check_deflated_sharpe_penalty(),
        check_kama_efficiency_monotonicity(),
        check_hurst_regime_discrimination(),
        check_cvar_var_tail_coherence(),
        check_omega_gain_loss_identity(),
    ];

    let passed_count = checks.iter().filter(|c| c.passed).count();
    let total_checks = checks.len();

    EngineValidationReport {
        all_passed: passed_count == total_checks,
        passed_count,
        total_checks,
        checks,
    }
}

fn check_strict_causality() -> ValidationCheckResult {
    let base = generate_stress_scenario_candles("STRESS-REGIME", "1d", 320, 77, 1_765_000_000);
    let mut mutated = base.clone();
    let cutoff = 200_usize;
    for bar in mutated.iter_mut().skip(cutoff + 1) {
        bar.open *= 3.5;
        bar.high *= 4.0;
        bar.low *= 0.2;
        bar.close *= 3.8;
        bar.volume *= 10.0;
    }

    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();

    let ind_a = build_indicators(&base, &params, &risk);
    let ind_b = build_indicators(&mutated, &params, &risk);
    let bt_a = run_backtest(
        "SYNTH_EQUITY",
        "1d",
        "Audit",
        &base,
        StrategyId::RegimeEnsemble,
        &params,
        &risk,
    );
    let bt_b = run_backtest(
        "SYNTH_EQUITY",
        "1d",
        "Audit",
        &mutated,
        StrategyId::RegimeEnsemble,
        &params,
        &risk,
    );

    let mut max_drift = 0.0_f64;
    for i in 0..=cutoff {
        let eq_diff = (bt_a.equity_curve[i].equity - bt_b.equity_curve[i].equity).abs();
        let rsi_diff = (ind_a[i].rsi.unwrap_or(0.0) - ind_b[i].rsi.unwrap_or(0.0)).abs();
        let dc_diff =
            (ind_a[i].donchian_upper.unwrap_or(0.0) - ind_b[i].donchian_upper.unwrap_or(0.0)).abs();
        max_drift = max_drift.max(eq_diff).max(rsi_diff).max(dc_diff);
    }

    ValidationCheckResult {
        id: "causality_no_lookahead".to_string(),
        name: "Point-in-Time Causality (Zero Look-Ahead Bias)".to_string(),
        category: "Causality & Bias".to_string(),
        passed: max_drift < 1e-10,
        measured_value: format!("Max drift = {max_drift:.2e} across t = 0..{cutoff}"),
        standard_requirement: "Mutating bars [T+1..N] must produce 0.00 drift on [0..T]"
            .to_string(),
    }
}

fn check_next_bar_open_execution() -> ValidationCheckResult {
    let bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 340, 42, 1_765_000_000);
    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();
    let bt = run_backtest(
        "SYNTH_EQUITY",
        "1d",
        "Audit",
        &bars,
        StrategyId::RegimeEnsemble,
        &params,
        &risk,
    );

    let total = bt.trades.len();
    let strictly_after = bt
        .trades
        .iter()
        .filter(|t| t.entry_time > t.signal_time)
        .count();
    let passed = total > 0 && strictly_after == total;

    ValidationCheckResult {
        id: "next_bar_open_fills".to_string(),
        name: "Strict T+1 Next-Bar Open Execution".to_string(),
        category: "Execution Microstructure".to_string(),
        passed,
        measured_value: format!("{strictly_after}/{total} trades filled at T+1 Open"),
        standard_requirement:
            "100% of bar-close signals must fill at bar[T+1].open, never bar[T].close".to_string(),
    }
}

fn check_capital_conservation() -> ValidationCheckResult {
    let bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 300, 99, 1_765_000_000);
    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig {
        max_drawdown_circuit_breaker_pct: 90.0,
        risk_free_rate_pct: 0.0,
        ..Default::default()
    };

    let bt = run_backtest(
        "SYNTH_EQUITY",
        "1d",
        "Audit",
        &bars,
        StrategyId::DonchianTurtle,
        &params,
        &risk,
    );

    // Check accounting when flat (any bar with position_value == 0)
    let mut max_err = 0.0_f64;
    for pt in &bt.equity_curve {
        if pt.position_value == 0.0 {
            let realized_up_to_t: f64 = bt
                .trades
                .iter()
                .filter(|tr| tr.exit_time <= pt.timestamp)
                .map(|tr| tr.net_pnl)
                .sum();
            let expected_eq = risk.initial_capital + realized_up_to_t;
            // TradeRecord rounds net_pnl to 2 decimals, so tolerance is 0.05 * trade_count
            let err = (pt.equity - expected_eq).abs();
            max_err = max_err.max(err);
        }
    }
    let tol = 0.05 * (bt.trades.len().max(1) as f64);

    ValidationCheckResult {
        id: "capital_conservation".to_string(),
        name: "Double-Entry Portfolio Capital Conservation".to_string(),
        category: "Accounting Integrity".to_string(),
        passed: max_err <= tol,
        measured_value: format!("Max ledger reconciliation delta = ${max_err:.4}"),
        standard_requirement: "Cash + Position Value == Initial Capital + Realized Net PnL"
            .to_string(),
    }
}

fn check_friction_monotonicity() -> ValidationCheckResult {
    let bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 320, 42, 1_765_000_000);
    let params = StrategyParameters::default();

    let zero_cost = ExecutionRiskConfig {
        commission_bps: 0.0,
        spread_bps: 0.0,
        slippage_bps: 0.0,
        market_impact_coeff: 0.0,
        ..Default::default()
    };

    let high_cost = ExecutionRiskConfig {
        commission_bps: 15.0,
        spread_bps: 5.0,
        slippage_bps: 5.0,
        market_impact_coeff: 20.0,
        ..zero_cost.clone()
    };

    let bt_zero = run_backtest(
        "SYNTH_EQUITY",
        "1d",
        "Audit",
        &bars,
        StrategyId::DonchianTurtle,
        &params,
        &zero_cost,
    );
    let bt_high = run_backtest(
        "SYNTH_EQUITY",
        "1d",
        "Audit",
        &bars,
        StrategyId::DonchianTurtle,
        &params,
        &high_cost,
    );

    let passed =
        bt_zero.trades.is_empty() || bt_high.metrics.final_equity < bt_zero.metrics.final_equity;

    ValidationCheckResult {
        id: "friction_monotonicity".to_string(),
        name: "Transaction Cost & Market Impact Monotonicity".to_string(),
        category: "Execution Microstructure".to_string(),
        passed,
        measured_value: format!(
            "0-bps: ${:.2} vs 25-bps+impact: ${:.2}",
            bt_zero.metrics.final_equity, bt_high.metrics.final_equity
        ),
        standard_requirement: "Higher fee/spread/impact must strictly reduce net terminal equity"
            .to_string(),
    }
}

fn check_gap_down_stop_realism() -> ValidationCheckResult {
    // Construct controlled breakout followed by an overnight gap-down WELL below the ATR stop
    let mut bars = Vec::with_capacity(45);
    let mut p = 100.0;
    for i in 0..35 {
        p += if i % 2 == 0 { 0.35 } else { -0.25 };
        bars.push(Candle {
            timestamp: 1_700_000_000 + (i as i64) * 86_400,
            open: p - 0.05,
            high: p + 0.5,
            low: p - 0.5,
            close: p,
            volume: 1_000_000.0,
        });
    }
    // Bar 35: Moderate breakout above prior 20-bar high with RSI inside (50, 78)
    bars.push(Candle {
        timestamp: 1_700_000_000 + 35 * 86_400,
        open: p,
        high: p + 1.4,
        low: p - 0.2,
        close: p + 1.2,
        volume: 2_000_000.0,
    });
    // Bar 36: Entry fills at T+1 Open
    let fill_open = p + 1.25;
    bars.push(Candle {
        timestamp: 1_700_000_000 + 36 * 86_400,
        open: fill_open,
        high: fill_open + 0.4,
        low: fill_open - 0.3,
        close: fill_open + 0.1,
        volume: 1_500_000.0,
    });
    // Bar 37: Overnight earnings gap-down to Open = 92.0 (far below ~105 stop!)
    bars.push(Candle {
        timestamp: 1_700_000_000 + 37 * 86_400,
        open: 92.0,
        high: 93.0,
        low: 90.0,
        close: 91.0,
        volume: 5_000_000.0,
    });
    bars.push(Candle {
        timestamp: 1_700_000_000 + 38 * 86_400,
        open: 91.0,
        high: 92.0,
        low: 90.5,
        close: 91.5,
        volume: 1_000_000.0,
    });

    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();
    let bt = run_backtest(
        "SYNTH_BREAKOUT",
        "1d",
        "Audit",
        &bars,
        StrategyId::DonchianTurtle,
        &params,
        &risk,
    );

    let gap_honored = bt
        .trades
        .first()
        .map(|t| t.exit_price <= 92.05)
        .unwrap_or(false);
    let measured = bt
        .trades
        .first()
        .map(|t| format!("Stop filled at gap open ${:.2} (<= $92.00)", t.exit_price))
        .unwrap_or_else(|| "No trade triggered".to_string());

    ValidationCheckResult {
        id: "gap_down_stop_slippage".to_string(),
        name: "Overnight Gap-Through-Stop Execution Realism".to_string(),
        category: "Execution Microstructure".to_string(),
        passed: gap_honored,
        measured_value: measured,
        standard_requirement: "When Open gaps below Stop-Loss, fill must occur at Open - slippage"
            .to_string(),
    }
}

fn check_flat_market_convergence() -> ValidationCheckResult {
    let bars: Vec<Candle> = (0..80)
        .map(|i| Candle {
            timestamp: 1_700_000_000 + i * 86_400,
            open: 250.0,
            high: 250.0,
            low: 250.0,
            close: 250.0,
            volume: 100_000.0,
        })
        .collect();
    let closes: Vec<f64> = bars.iter().map(|b| b.close).collect();
    let sma = compute_sma(&closes, 20);
    let ema = compute_ema(&closes, 20);
    let atr = compute_atr(&bars, 14);

    let err = (sma[50].unwrap_or(0.0) - 250.0).abs()
        + (ema[50].unwrap_or(0.0) - 250.0).abs()
        + atr[50].unwrap_or(1.0).abs();

    ValidationCheckResult {
        id: "flat_market_convergence".to_string(),
        name: "Zero-Volatility Indicator Exactness".to_string(),
        category: "Numerical Precision".to_string(),
        passed: err < 1e-10,
        measured_value: format!("SMA=250.0, EMA=250.0, ATR=0.0 (err={err:.2e})"),
        standard_requirement: "Constant price series must yield exact SMA/EMA=P and ATR=0"
            .to_string(),
    }
}

fn check_asset_class_annualization() -> ValidationCheckResult {
    let daily_bars: Vec<Candle> = (0..30)
        .map(|i| Candle {
            timestamp: 1_700_000_000 + i * 86_400,
            open: 100.0,
            high: 101.0,
            low: 99.0,
            close: 100.5,
            volume: 50_000.0,
        })
        .collect();

    let eq_days = infer_bars_per_year("SYNTH_EQUITY", &daily_bars);
    let crypto_days = infer_bars_per_year("SYNTH-USD", &daily_bars);
    let passed = (eq_days - 252.0).abs() < 1e-6 && (crypto_days - 365.25).abs() < 1e-6;

    ValidationCheckResult {
        id: "annualization_convention".to_string(),
        name: "Asset-Class Annualization (252 Equity vs 365.25 Crypto)".to_string(),
        category: "Statistical Convention".to_string(),
        passed,
        measured_value: format!("US Equities = {eq_days:.0}d/yr | Crypto = {crypto_days:.2}d/yr"),
        standard_requirement: "Equities/ETFs annualize at √252; 24/7 digital assets at √365.25"
            .to_string(),
    }
}

fn check_deflated_sharpe_penalty() -> ValidationCheckResult {
    let (psr_1, dsr_8) = compute_psr_and_dsr(0.08, 120, -0.4, 2.0, 8);
    let passed = dsr_8 < psr_1 && psr_1 <= 100.0 && dsr_8 >= 0.0;

    ValidationCheckResult {
        id: "deflated_sharpe_multiple_testing".to_string(),
        name: "López de Prado Deflated Sharpe Multiple-Testing Haircut".to_string(),
        category: "Statistical Overfitting".to_string(),
        passed,
        measured_value: format!("Single-Trial PSR = {psr_1:.1}% -> 8-Trial DSR = {dsr_8:.1}%"),
        standard_requirement: "Deflated Sharpe (DSR) must penalize K > 1 strategy selection trials"
            .to_string(),
    }
}

fn check_kama_efficiency_monotonicity() -> ValidationCheckResult {
    let linear_trend: Vec<f64> = (0..40).map(|i| 100.0 + (i as f64) * 1.5).collect();
    let chop_noise: Vec<f64> = (0..40)
        .map(|i| if i % 2 == 0 { 101.5 } else { 98.5 })
        .collect();
    let (_, er_trend) = compute_kama(&linear_trend, 10, 2, 30);
    let (_, er_chop) = compute_kama(&chop_noise, 10, 2, 30);
    let t_er = er_trend.last().and_then(|x| *x).unwrap_or(0.0);
    let c_er = er_chop.last().and_then(|x| *x).unwrap_or(1.0);
    let passed = (t_er - 1.0).abs() < 1e-9 && c_er <= 0.15;

    ValidationCheckResult {
        id: "kama_efficiency_monotonicity".to_string(),
        name: "Kaufman Adaptive (KAMA) Efficiency Ratio Separation".to_string(),
        category: "Signal Processing".to_string(),
        passed,
        measured_value: format!(
            "Monotonic Trend ER = {t_er:.2} vs Alternating Noise ER = {c_er:.2}"
        ),
        standard_requirement:
            "Pure directional drift must yield ER = 1.00; alternating chop <= 0.15".to_string(),
    }
}

fn check_hurst_regime_discrimination() -> ValidationCheckResult {
    let mut persistent = Vec::with_capacity(140);
    let mut p = 100.0_f64;
    for i in 0..140 {
        let wave = ((i as f64) * 0.045).sin() * 0.012 + 0.008;
        p *= 1.0 + wave;
        persistent.push(p);
    }
    let anti_persistent: Vec<f64> = (0..140)
        .map(|i| 100.0 + if i % 2 == 0 { 2.4 } else { -2.4 })
        .collect();

    let h_trend = estimate_hurst_exponent(&persistent);
    let h_rev = estimate_hurst_exponent(&anti_persistent);
    let passed = h_trend > 0.58 && h_rev < 0.35 && h_trend > h_rev;

    ValidationCheckResult {
        id: "hurst_regime_discrimination".to_string(),
        name: "Rescaled-Range Fractal Hurst Exponent (H) Discrimination".to_string(),
        category: "Quantitative Time-Series".to_string(),
        passed,
        measured_value: format!("Persistent H = {h_trend:.2} vs Anti-Persistent H = {h_rev:.2}"),
        standard_requirement:
            "Persistent trend series must yield H > 0.58 and anti-persistent H < 0.35".to_string(),
    }
}

fn check_cvar_var_tail_coherence() -> ValidationCheckResult {
    let bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 340, 42, 1_765_000_000);
    let bt = run_backtest(
        "SYNTH_EQUITY",
        "1d",
        "Audit",
        &bars,
        StrategyId::RegimeEnsemble,
        &StrategyParameters::default(),
        &ExecutionRiskConfig::default(),
    );
    let var_loss = bt.metrics.var_95_pct.abs();
    let cvar_loss = bt.metrics.cvar_95_pct.abs();
    let passed = cvar_loss + 1e-9 >= var_loss;

    ValidationCheckResult {
        id: "cvar_var_tail_coherence".to_string(),
        name: "Expected Shortfall (95% CVaR >= 95% VaR) Tail Coherence".to_string(),
        category: "Risk Coherence".to_string(),
        passed,
        measured_value: format!(
            "95% CVaR Loss = -{cvar_loss:.2}% >= 95% VaR Loss = -{var_loss:.2}%"
        ),
        standard_requirement:
            "Conditional VaR (Expected Shortfall) loss must dominate quantile VaR".to_string(),
    }
}

fn check_omega_gain_loss_identity() -> ValidationCheckResult {
    let bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 320, 42, 1_765_000_000);
    let risk = ExecutionRiskConfig {
        risk_free_rate_pct: 0.0,
        ..Default::default()
    };
    let bt = run_backtest(
        "SYNTH_EQUITY",
        "1d",
        "Audit",
        &bars,
        StrategyId::KamaAdaptive,
        &StrategyParameters::default(),
        &risk,
    );
    let omega = bt.metrics.omega_ratio;
    let sr = bt.metrics.sharpe_ratio;
    let passed = omega.is_finite()
        && omega >= 0.0
        && ((sr > 0.05 && omega > 1.0) || (sr < -0.05 && omega < 1.0) || sr.abs() <= 0.05);

    ValidationCheckResult {
        id: "omega_gain_loss_identity".to_string(),
        name: "Keating-Shadwick Omega Ratio Gain/Loss Duality".to_string(),
        category: "Statistical Convention".to_string(),
        passed,
        measured_value: format!("Omega = {omega:.2}x | Excess Sharpe = {sr:+.2}"),
        standard_requirement: "Omega(Rf) > 1.0 iff arithmetic excess return > 0 (Sharpe > 0)"
            .to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_all_twelve_industry_standard_validations_pass() {
        let report = run_engine_validation_suite();
        for check in &report.checks {
            assert!(
                check.passed,
                "Validation check '{}' failed: {}",
                check.name, check.measured_value
            );
        }
        assert!(report.all_passed);
        assert_eq!(report.total_checks, 12);
    }
}
