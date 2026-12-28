use oxide_core::{
    backtest::{compare_all_strategies, run_backtest},
    types::{Candle, ExecutionRiskConfig, StrategyId, StrategyParameters},
    validation::run_engine_validation_suite,
};

fn load_real_spy_fixture() -> Vec<Candle> {
    let csv = include_str!("../../../fixtures/spy_daily_real.csv");
    csv.lines()
        .skip(1)
        .filter_map(|line| {
            let parts: Vec<&str> = line.split(',').collect();
            if parts.len() < 6 {
                return None;
            }
            Some(Candle {
                timestamp: parts[0].parse().ok()?,
                open: parts[1].parse().ok()?,
                high: parts[2].parse().ok()?,
                low: parts[3].parse().ok()?,
                close: parts[4].parse().ok()?,
                volume: parts[5].parse().ok()?,
            })
        })
        .collect()
}

#[test]
fn test_real_spy_daily_market_execution_and_tearsheet() {
    let spy_bars = load_real_spy_fixture();
    assert!(
        spy_bars.len() >= 350,
        "Expected >= 350 real SPY daily bars, got {}",
        spy_bars.len()
    );

    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();

    let cmp = compare_all_strategies("SPY", "1d", "Real SPY Fixture", &spy_bars, &params, &risk);
    assert_eq!(cmp.entries.len(), 5);

    for entry in &cmp.entries {
        assert!(entry.metrics.final_equity > 0.0);
        assert!(entry.metrics.max_drawdown_pct >= 0.0 && entry.metrics.max_drawdown_pct <= 100.0);
        assert!(
            (0.0..=100.0).contains(&entry.metrics.deflated_sharpe_pct),
            "DSR out of bounds"
        );
    }

    let bt = run_backtest(
        "SPY",
        "1d",
        "Real SPY Fixture",
        &spy_bars,
        StrategyId::RegimeEnsemble,
        &params,
        &risk,
    );
    // Verify 100% of trades executed strictly after signal bar (T+1 Open causality)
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
