use oxide_core::{
    backtest::{compare_all_strategies, run_backtest},
    broker::PaperBroker,
    comparator::{run_relative_comparator, ComparatorSeriesInput, RelativeComparatorRequest},
    income::{compute_drip_income_projection, DripProjectionRequest},
    indicators::{
        build_indicators, build_indicators_from_base, build_shared_base_indicators, compute_adx,
        compute_atr, compute_ema, compute_rsi, compute_sma,
    },
    portfolio::{
        run_multi_asset_portfolio_with_options, AssetSeriesInput, PortfolioAllocationMode,
        RebalanceCadence,
    },
    prng::DeterministicRng,
    psychology::{analyze_trading_psychology, PsychologyAnalysisRequest, SyncedTradeFill},
    strategies::evaluate_signal,
    stress_scenarios::{default_seed_for, generate_stress_scenario_candles},
    types::{
        Candle, ExecutionRiskConfig, SignalAction, StrategyId, StrategyParameters,
        TradeDirectionMode,
    },
    valuation::{compute_dcf_and_reverse_dcf, DcfRequest},
};
use std::collections::BTreeMap;

fn make_trending_candles(n: usize, start_px: f64, step_px: f64) -> Vec<Candle> {
    (0..n)
        .map(|i| {
            let base = start_px + step_px * (i as f64);
            Candle {
                timestamp: 1_700_000_000 + (i as i64) * 86_400,
                open: base,
                high: base + 1.5,
                low: (base - 0.8).max(0.5),
                close: base + 0.6,
                volume: 100_000.0 + (i as f64) * 500.0,
            }
        })
        .collect()
}

#[test]
fn test_indicators_adx_wilder_start_index_and_empty_safety() {
    let empty: Vec<Candle> = Vec::new();
    assert!(compute_sma(&[], 14).is_empty());
    assert!(compute_ema(&[], 14).is_empty());
    assert!(compute_rsi(&[], 14).is_empty());
    assert!(compute_atr(&empty, 14).is_empty());
    assert!(compute_adx(&empty, 14).is_empty());

    let period = 14;
    let candles = make_trending_candles(60, 100.0, 1.2);
    let adx = compute_adx(&candles, period);
    // Canonical Wilder ADX begins at index 2*period - 1 (averaging dx[period..=2*period-1])
    assert!(adx[period * 2 - 2].is_none());
    let first = adx[period * 2 - 1].expect("first ADX value must be present at 2*period-1");
    assert!(
        first.is_finite() && (0.0..=100.0).contains(&first),
        "ADX out of bounds: {first}"
    );
    assert!(
        first > 50.0,
        "expected strong uptrend ADX > 50, got {first}"
    );

    let ind = build_indicators(
        &candles,
        &StrategyParameters::default(),
        &ExecutionRiskConfig::default(),
    );
    for pt in ind.iter().skip(20) {
        assert!(pt.bb_upper.unwrap() >= pt.bb_middle.unwrap());
        assert!(pt.bb_middle.unwrap() >= pt.bb_lower.unwrap());
    }
}

#[test]
fn test_build_indicators_from_base_handles_mismatched_lengths_without_panic() {
    let candles = make_trending_candles(80, 50.0, 0.4);
    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();
    let base = build_shared_base_indicators(&candles[..50], &params, &risk);
    // Passing longer candles slice than base.closes must truncate safely, never panic
    let built = build_indicators_from_base(&base, &candles, &params, &risk);
    assert_eq!(built.len(), 50);
}

#[test]
fn test_strategies_bounds_safety_and_all_variants() {
    let candles = generate_stress_scenario_candles("STRESS-REGIME", "1d", 260, 42, 1_765_000_000);
    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();
    let indicators = build_indicators(&candles, &params, &risk);

    let all_strats = [
        StrategyId::RegimeEnsemble,
        StrategyId::EmaRegime,
        StrategyId::BbRsiReversion,
        StrategyId::DonchianTurtle,
        StrategyId::MacdSqueeze,
        StrategyId::KamaAdaptive,
        StrategyId::VwapInstitutional,
        StrategyId::HurstMomentum,
    ];
    for strat in all_strats {
        // Out-of-bounds indicator slice must return Hold safely instead of panicking
        assert!(matches!(
            evaluate_signal(
                strat,
                100,
                &candles,
                &indicators[..10],
                &params,
                &risk,
                None
            ),
            SignalAction::Hold
        ));
        assert!(matches!(
            evaluate_signal(strat, 1, &candles, &indicators, &params, &risk, None),
            SignalAction::Hold
        ));
    }

    let cmp = compare_all_strategies("STRESS-REGIME", "1d", "Test", &candles, &params, &risk);
    assert_eq!(cmp.entries.len(), all_strats.len());
}

#[test]
fn test_broker_manual_order_guards_low_cash_nan_and_empty_candles() {
    let candles = make_trending_candles(60, 100.0, 0.5);
    let mut broker = PaperBroker::new(
        "TEST".to_string(),
        "1d".to_string(),
        "UnitTest".to_string(),
        candles,
        StrategyId::EmaRegime,
        StrategyParameters::default(),
        ExecutionRiskConfig::default(),
        7,
    );

    // NaN / negative / zero notionals must return false and preserve cash
    let initial_cash = broker.cash;
    assert!(!broker.place_manual_order("buy", f64::NAN));
    assert!(!broker.place_manual_order("buy", f64::INFINITY));
    assert!(!broker.place_manual_order("buy", -500.0));
    assert!(!broker.place_manual_order("buy", 0.0));
    assert_eq!(broker.cash, initial_cash);
    assert!(broker.open_position.is_none());

    // Cash below $25 minimum order must return false without panicking in clamp()
    broker.cash = 10.0;
    assert!(!broker.place_manual_order("buy", 500.0));
    assert_eq!(broker.cash, 10.0);

    // Valid buy then sell/flatten works cleanly
    broker.cash = 5_000.0;
    assert!(broker.place_manual_order("buy", 1_000.0));
    assert!(broker.open_position.is_some());
    assert!(broker.cash.is_finite() && broker.cash < 4_000.0);
    assert!(broker.place_manual_order("sell", 0.0));
    assert!(broker.open_position.is_none());
    assert_eq!(broker.trades.len(), 1);

    // Empty candles broker never panics on step/manual order/flatten
    let mut empty_broker = PaperBroker::new(
        "EMPTY".to_string(),
        "1d".to_string(),
        "UnitTest".to_string(),
        Vec::new(),
        StrategyId::EmaRegime,
        StrategyParameters::default(),
        ExecutionRiskConfig::default(),
        9,
    );
    assert!(!empty_broker.place_manual_order("buy", 500.0));
    assert!(!empty_broker.flatten_position());
    empty_broker.step_simulated(true);
}

#[test]
fn test_broker_set_seed_reproducibility() {
    let base_candles =
        generate_stress_scenario_candles("STRESS-REGIME", "1h", 120, 42, 1_765_000_000);
    let mut b1 = PaperBroker::new(
        "REPRO".into(),
        "1h".into(),
        "Test".into(),
        base_candles.clone(),
        StrategyId::RegimeEnsemble,
        StrategyParameters::default(),
        ExecutionRiskConfig::default(),
        1234,
    );
    let mut b2 = PaperBroker::new(
        "REPRO".into(),
        "1h".into(),
        "Test".into(),
        base_candles,
        StrategyId::RegimeEnsemble,
        StrategyParameters::default(),
        ExecutionRiskConfig::default(),
        9999,
    );
    b2.set_seed(1234);
    for _ in 0..10 {
        b1.step_simulated(false);
        b2.step_simulated(false);
    }
    assert!((b1.snapshot().last_price - b2.snapshot().last_price).abs() < 1e-12);
}

#[test]
fn test_income_no_drip_mode_never_produces_negative_compounding_bonus() {
    let req = DripProjectionRequest {
        initial_investment_usd: 50_000.0,
        monthly_contribution_usd: 500.0,
        starting_yield_pct: 4.0,
        dividend_growth_pct: 6.0,
        price_growth_pct: 5.0,
        years: 15,
        reinvest_dividends: false,
        dividend_tax_rate_pct: 15.0,
        fcf_payout_ratio_pct: Some(55.0),
    };
    let report = compute_drip_income_projection(&req);
    assert!(
        report.drip_compounding_bonus_usd.abs() < 0.02,
        "when reinvest_dividends=false, drip and no-drip paths must match (got bonus {})",
        report.drip_compounding_bonus_usd
    );
    assert!((report.final_value_drip_usd - report.final_value_no_drip_usd).abs() < 0.02);
    assert!(report.payout_safety_badge.contains("WELL-COVERED"));
}

#[test]
fn test_valuation_reverse_dcf_roundtrip_above_50pct_and_negative_fcf() {
    let base = DcfRequest {
        symbol: "HYPER".to_string(),
        current_price: 100.0,
        fcf_ttm: 1_000_000_000.0,
        cash_and_equivalents: 500_000_000.0,
        total_debt: 100_000_000.0,
        diluted_shares: 100_000_000.0,
        wacc_pct: 10.0,
        fcf_growth_pct: 55.0,
        terminal_growth_pct: 3.0,
        target_margin_of_safety_pct: 20.0,
    };
    let rep1 = compute_dcf_and_reverse_dcf(&base);
    let at_fair = DcfRequest {
        current_price: rep1.fair_value_per_share,
        ..base.clone()
    };
    let rep2 = compute_dcf_and_reverse_dcf(&at_fair);
    let implied = rep2
        .reverse_dcf_implied_cagr_pct
        .expect("must solve implied CAGR");
    assert!(
        (implied - 55.0).abs() < 0.25,
        "expected reverse-DCF implied CAGR ~55.0%, got {implied}"
    );
    assert_eq!(rep2.sensitivity_matrix.len(), 5);

    let neg_fcf = compute_dcf_and_reverse_dcf(&DcfRequest {
        fcf_ttm: -200_000_000.0,
        ..base
    });
    assert!(neg_fcf.reverse_dcf_implied_cagr_pct.is_none());
    assert!(neg_fcf.fair_value_per_share.is_finite());
}

#[test]
fn test_comparator_includes_final_bar_when_downsampled() {
    // 1204 bars => step = 2 and (1203 % 2 != 0), verifying final bar is explicitly appended
    let c1 = make_trending_candles(1204, 100.0, 0.12);
    let c2 = make_trending_candles(1204, 50.0, 0.04);
    let expected_last_ts = c1.last().unwrap().timestamp;

    let report = run_relative_comparator(&RelativeComparatorRequest {
        assets: vec![
            ComparatorSeriesInput {
                symbol: "AAA".into(),
                name: "Alpha Corp".into(),
                candles: c1,
            },
            ComparatorSeriesInput {
                symbol: "BBB".into(),
                name: "Beta Corp".into(),
                candles: c2,
            },
        ],
        risk_free_rate_pct: 4.0,
    })
    .expect("comparator should succeed");

    let pair = report.primary_pair.expect("primary pair present");
    assert_eq!(
        pair.relative_strength_series.last().unwrap().0,
        expected_last_ts,
        "downsampled relative_strength_series must always include final aligned bar"
    );
    assert_eq!(report.correlation_matrix.len(), 2);
    assert!((report.correlation_matrix[0][0] - 1.0).abs() < 1e-6);
}

#[test]
fn test_psychology_handles_multibyte_utf8_executed_at_without_panic() {
    let req = PsychologyAnalysisRequest {
        lot_method: "fifo".to_string(),
        fills: vec![
            SyncedTradeFill {
                id: "1".into(),
                broker: "Wealthsimple".into(),
                account_label: "TFSA".into(),
                symbol: "NVDA".into(),
                side: "buy".into(),
                quantity: 10.0,
                price: 100.0,
                fee: 0.0,
                currency: "USD".into(),
                executed_at: "2026年01月05日".into(),
                emotion_tag: None,
                notes: String::new(),
            },
            SyncedTradeFill {
                id: "2".into(),
                broker: "Wealthsimple".into(),
                account_label: "TFSA".into(),
                symbol: "NVDA".into(),
                side: "sell".into(),
                quantity: 10.0,
                price: 120.0,
                fee: 0.0,
                currency: "USD".into(),
                executed_at: "2026年01月20日".into(),
                emotion_tag: Some("disciplined".into()),
                notes: String::new(),
            },
        ],
        market_series: BTreeMap::new(),
        journal_entries: Vec::new(),
    };
    let report = analyze_trading_psychology(&req);
    assert_eq!(report.summary.total_fills, 2);
    assert!(report.discipline_score <= 100.0);
}

#[test]
fn test_portfolio_all_allocation_modes_and_stress_scenarios() {
    for scen in [
        "STRESS-REGIME",
        "STRESS-BULL",
        "STRESS-CRASH",
        "STRESS-SIDEWAYS",
    ] {
        let bars = generate_stress_scenario_candles(
            scen,
            "1d",
            200,
            default_seed_for(scen, "1d"),
            1_765_000_000,
        );
        assert_eq!(bars.len(), 200);
        for b in &bars {
            assert!(
                b.low > 0.0
                    && b.high >= b.open
                    && b.high >= b.close
                    && b.low <= b.open
                    && b.low <= b.close
            );
        }
    }

    let c1 = generate_stress_scenario_candles("STRESS-REGIME", "1d", 220, 11, 1_765_000_000);
    let c2 = generate_stress_scenario_candles("STRESS-BULL", "1d", 220, 22, 1_765_000_000);
    let c3 = generate_stress_scenario_candles("STRESS-SIDEWAYS", "1d", 220, 33, 1_765_000_000);
    let assets = vec![
        AssetSeriesInput {
            symbol: "A".into(),
            name: Some("Asset A".into()),
            universe: None,
            issuer_or_industry: None,
            fundamentals: None,
            candles: c1,
        },
        AssetSeriesInput {
            symbol: "B".into(),
            name: Some("Asset B".into()),
            universe: None,
            issuer_or_industry: None,
            fundamentals: None,
            candles: c2,
        },
        AssetSeriesInput {
            symbol: "C".into(),
            name: Some("Asset C".into()),
            universe: None,
            issuer_or_industry: None,
            fundamentals: None,
            candles: c3,
        },
    ];

    let modes = [
        PortfolioAllocationMode::EqualWeight,
        PortfolioAllocationMode::InverseVolatility,
        PortfolioAllocationMode::InverseCvar,
        PortfolioAllocationMode::MinVariance,
        PortfolioAllocationMode::MaxSharpe,
        PortfolioAllocationMode::HierarchicalRiskParity,
        PortfolioAllocationMode::MomentumTilted,
    ];
    for mode in modes {
        let rep = run_multi_asset_portfolio_with_options(
            &assets,
            mode,
            RebalanceCadence::Quarterly,
            None,
            StrategyId::RegimeEnsemble,
            &StrategyParameters::default(),
            &ExecutionRiskConfig::default(),
        )
        .expect("portfolio mode should succeed");
        let w_sum: f64 = rep.attributions.iter().map(|a| a.weight_pct).sum();
        assert!(
            (w_sum - 100.0).abs() < 0.25,
            "mode {:?} weights sum to {w_sum}, expected ~100%",
            mode
        );
    }

    let bt_bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 260, 77, 1_765_000_000);
    let ls_risk = ExecutionRiskConfig {
        trade_direction_mode: TradeDirectionMode::LongShort,
        ..ExecutionRiskConfig::default()
    };
    let bt = run_backtest(
        "LS_TEST",
        "1d",
        "Test",
        &bt_bars,
        StrategyId::EmaRegime,
        &StrategyParameters::default(),
        &ls_risk,
    );
    assert!(bt.metrics.final_equity.is_finite());
    assert!(bt.monte_carlo.p5_final_equity <= bt.monte_carlo.median_final_equity);
    assert!(bt.monte_carlo.median_final_equity <= bt.monte_carlo.p95_final_equity);

    let mut r1 = DeterministicRng::from_seed(42);
    let mut r2 = DeterministicRng::from_seed(42);
    for _ in 0..20 {
        assert_eq!(r1.next_u64(), r2.next_u64());
    }
}
