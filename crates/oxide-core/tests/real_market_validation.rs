use oxide_core::{
    backtest::{compare_all_strategies, run_backtest},
    stress_scenarios::generate_stress_scenario_candles,
    types::{ExecutionRiskConfig, StrategyId, StrategyParameters},
    validation::run_engine_validation_suite,
};

#[test]
fn test_causal_t_plus_1_execution_and_tearsheet_invariants() {
    let bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 420, 42, 1_750_000_000);
    assert_eq!(bars.len(), 420);

    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();

    let cmp = compare_all_strategies(
        "SERIES_BENCH",
        "1d",
        "Controlled Verification Series",
        &bars,
        &params,
        &risk,
    );
    assert_eq!(cmp.entries.len(), 8);

    for entry in &cmp.entries {
        assert!(entry.metrics.final_equity > 0.0);
        assert!(entry.metrics.max_drawdown_pct >= 0.0 && entry.metrics.max_drawdown_pct <= 100.0);
        assert!(entry.metrics.omega_ratio >= 0.0);
        assert!((0.05..=0.95).contains(&entry.metrics.hurst_exponent));
        assert!(
            (0.0..=100.0).contains(&entry.metrics.deflated_sharpe_pct),
            "DSR out of bounds"
        );
    }

    let bt = run_backtest(
        "SERIES_BENCH",
        "1d",
        "Controlled Verification Series",
        &bars,
        StrategyId::RegimeEnsemble,
        &params,
        &risk,
    );
    for tr in &bt.trades {
        assert!(
            tr.entry_time > tr.signal_time,
            "Look-ahead violation on trade #{}: entry {} <= signal {}",
            tr.id,
            tr.entry_time,
            tr.signal_time
        );
    }
    assert!(!bt.monthly_returns.is_empty());
    assert_eq!(bt.sensitivity.cells.len(), 9);

    let audit = run_engine_validation_suite();
    assert!(audit.all_passed);
}
