use oxide_core::{
    backtest::{
        calculate_position_size_for_mode, compare_all_strategies, estimate_execution_friction_bps,
        run_backtest, run_backtest_core_only,
    },
    broker::PaperBroker,
    comparator::{run_relative_comparator, ComparatorSeriesInput, RelativeComparatorRequest},
    income::{compute_drip_income_projection, DripProjectionRequest},
    indicators::{
        build_indicators, build_indicators_from_base, build_shared_base_indicators, compute_adx,
        compute_atr, compute_ema, compute_rsi, compute_sma,
    },
    investor_hub::{
        build_investor_dossier_with_source, evaluate_portfolio_disciplines,
        evaluate_portfolio_disciplines_with_context, FundamentalSnapshot, NewsArticleInput,
        PortfolioFundamentalContext,
    },
    optimizer::{run_walk_forward_optimization, OptimizationObjective},
    portfolio::{
        run_multi_asset_portfolio, run_multi_asset_portfolio_with_options, AssetSeriesInput,
        PortfolioAllocationMode, RebalanceCadence,
    },
    prng::DeterministicRng,
    psychology::{
        analyze_trading_psychology, parse_iso_timestamp_secs, JournalCrossCheck,
        PsychologyAnalysisRequest, SyncedTradeFill,
    },
    screener::run_multi_factor_screener,
    strategies::evaluate_signal,
    stress_scenarios::{default_seed_for, generate_stress_scenario_candles},
    types::{
        AssetSector, Candle, ExecutionRiskConfig, MarketRegime, OpenPosition, PendingOrder,
        PositionSizingMode, SignalAction, StrategyId, StrategyParameters, TradeDirectionMode,
        TradeRecord,
    },
    valuation::{compute_dcf_and_reverse_dcf, DcfRequest},
};
use std::collections::{BTreeMap, HashMap};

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

#[test]
fn test_optimizer_all_strategy_grids_objectives_and_relaxation_fallback() {
    let candles = generate_stress_scenario_candles("STRESS-REGIME", "1d", 320, 42, 1_750_000_000);
    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();

    let cases = [
        (
            StrategyId::BbRsiReversion,
            OptimizationObjective::CalmarRatio,
            54,
        ),
        (
            StrategyId::DonchianTurtle,
            OptimizationObjective::SortinoRatio,
            54,
        ),
        (
            StrategyId::VwapInstitutional,
            OptimizationObjective::OmegaRatio,
            54,
        ),
        (
            StrategyId::RegimeEnsemble,
            OptimizationObjective::DeflatedSharpe,
            54,
        ),
    ];
    for (strat, obj, expected_grid) in cases {
        let rep = run_walk_forward_optimization("STRESS", &candles, strat, &params, &risk, obj, 1);
        assert_eq!(rep.combinations_evaluated, expected_grid);
        assert_eq!(rep.strategy_id, strat);
        assert_eq!(rep.objective, obj);
        for c in &rep.top_candidates {
            assert!(c.objective_score.is_finite());
            assert!(!c.robustness_verdict.is_empty());
        }
    }

    // Impossibly high min_in_sample_trades triggers automatic relaxation fallback to min_trades=1
    let relaxed = run_walk_forward_optimization(
        "STRESS",
        &candles,
        StrategyId::EmaRegime,
        &params,
        &risk,
        OptimizationObjective::SharpeRatio,
        500,
    );
    assert_eq!(relaxed.combinations_evaluated, 54);
    assert!(!relaxed.top_candidates.is_empty());
}

#[test]
fn test_broker_full_lifecycle_hibernation_stops_targets_and_circuit_breaker() {
    let mut base_candles = make_trending_candles(280, 100.0, 0.25);
    // Align timestamps to exact UTC midnight (multiple of 86_400) for daily bucket checks
    for (i, c) in base_candles.iter_mut().enumerate() {
        c.timestamp = 1_700_006_400 + (i as i64) * 86_400;
    }
    let mut broker = PaperBroker::new(
        "NVDA".into(),
        "1d".into(),
        "UnitTest".into(),
        base_candles.clone(),
        StrategyId::EmaRegime,
        StrategyParameters::default(),
        ExecutionRiskConfig {
            initial_capital: 50_000.0,
            max_drawdown_circuit_breaker_pct: 12.0,
            ..ExecutionRiskConfig::default()
        },
        42,
    );

    // 1. Push >50 logs to exercise ring buffer eviction
    for i in 0..55 {
        broker.push_log("info", format!("Log entry {i}"));
    }
    assert_eq!(broker.logs.len(), 50);

    // 2. Restore unsorted trades + open position + full hibernation metadata
    let t_later = TradeRecord {
        id: 99,
        strategy: "EMA".into(),
        signal_time: 200,
        entry_time: 200,
        exit_time: 300,
        entry_price: 100.0,
        exit_price: 105.0,
        quantity: 2.0,
        notional: 200.0,
        gross_pnl: 10.0,
        fees_paid: 0.2,
        slippage_impact_bps: 2.0,
        net_pnl: 9.8,
        return_pct: 4.9,
        bars_held: 2,
        entry_reason: "later".into(),
        exit_reason: "tp".into(),
        is_short: false,
    };
    let mut t_earlier = t_later.clone();
    t_earlier.id = 5;
    t_earlier.entry_time = 100;
    let restored_pos = OpenPosition {
        signal_time: 1_700_000_000,
        entry_time: 1_700_000_000,
        entry_bar: 10,
        entry_price: 150.0,
        quantity: 10.0,
        stop_loss: 140.0,
        take_profit: Some(200.0),
        highest_price: 150.0,
        trailing_stop: true,
        stop_atr_multiplier: 2.0,
        entry_commission: 1.0,
        entry_impact_bps: 2.0,
        entry_reason: "Cloud restore".into(),
        is_short: false,
    };
    broker.restore_cloud_account(50_000.0, Some(restored_pos), vec![t_later, t_earlier]);
    assert_eq!(broker.trades[0].entry_time, 100);
    assert_eq!(broker.trades[0].id, 1);
    assert_eq!(broker.trades[1].id, 2);

    let last_ts = broker.candles.last().unwrap().timestamp;
    broker.restore_hibernation_metadata(
        Some(PendingOrder::ExitLong {
            signal_time: last_ts,
            reason: "Queued exit".into(),
        }),
        Some(5), // clamped to 2
        Some(123),
        Some(false),
        Some(3.5),
        Some(52_000.0),
        Some(120.0),
    );
    assert_eq!(broker.subticks_in_bar, 2);
    assert_eq!(broker.ticks_processed, 123);
    assert!(broker.pending_order.is_some());

    // 3. Process malformed OHLCV candles & stale timestamps (all safely rejected)
    let ticks_before = broker.ticks_processed;
    broker.process_incoming_candle(
        Candle {
            timestamp: last_ts + 86_400,
            open: f64::NAN,
            high: 180.0,
            low: 170.0,
            close: 175.0,
            volume: 1000.0,
        },
        true,
        false,
    );
    broker.process_incoming_candle(
        Candle {
            timestamp: last_ts, // stale for new bar
            open: 175.0,
            high: 180.0,
            low: 170.0,
            close: 176.0,
            volume: 1000.0,
        },
        true,
        false,
    );
    broker.process_incoming_candle(
        Candle {
            timestamp: last_ts + 86_400, // mismatched ts for intrabar update
            open: 175.0,
            high: 180.0,
            low: 170.0,
            close: 176.0,
            volume: 1000.0,
        },
        false,
        false,
    );
    assert_eq!(broker.ticks_processed, ticks_before);

    // 4. New valid bar executes queued T+1 Open ExitLong and evicts >280 bars
    let next_ts = last_ts + 86_400;
    broker.process_incoming_candle(
        Candle {
            timestamp: next_ts,
            open: 172.0,
            high: 175.0,
            low: 171.0,
            close: 174.0,
            volume: 150_000.0,
        },
        true,
        false,
    );
    assert!(broker.open_position.is_none());
    assert_eq!(broker.trades.len(), 3);
    assert_eq!(broker.candles.len(), 280);

    // 5. Queue PendingOrder::EnterLong, fill on T+1 Open, test trailing stop ratchet + gap-open TP
    broker.pending_order = Some(PendingOrder::EnterLong {
        signal_time: next_ts,
        signal_atr: 2.0,
        reason: "Breakout".into(),
        confidence: 0.85,
        stop_atr_multiplier: 2.0,
        target_atr_multiplier: Some(3.0),
        trailing_stop: true,
    });
    let ts2 = next_ts + 86_400;
    broker.process_incoming_candle(
        Candle {
            timestamp: ts2,
            open: 175.0,
            high: 178.0,
            low: 174.0,
            close: 177.5,
            volume: 120_000.0,
        },
        true,
        false,
    );
    assert!(broker.open_position.is_some());
    let stop_after_entry = broker.open_position.as_ref().unwrap().stop_loss;
    // Post-entry bar rallies without hitting TP -> trailing stop ratchets upward
    let ts3 = ts2 + 86_400;
    broker.process_incoming_candle(
        Candle {
            timestamp: ts3,
            open: 177.5,
            high: 180.5,
            low: 177.0,
            close: 180.0,
            volume: 120_000.0,
        },
        true,
        false,
    );
    assert!(broker.open_position.as_ref().unwrap().stop_loss >= stop_after_entry);

    // Gap-open above TP closes at gap open
    let ts4 = ts3 + 86_400;
    broker.process_incoming_candle(
        Candle {
            timestamp: ts4,
            open: 195.0,
            high: 196.0,
            low: 194.0,
            close: 195.5,
            volume: 120_000.0,
        },
        true,
        false,
    );
    assert!(broker.open_position.is_none());
    assert!(broker
        .trades
        .last()
        .unwrap()
        .exit_reason
        .contains("Gap-open above take-profit"));

    // 6. Test intrabar TP hit and intrabar stop-loss hit + live spot tick ingestion (same-bar & new-bar)
    assert!(broker.place_manual_order("buy", 5_000.0));
    if let Some(pos) = broker.open_position.as_mut() {
        pos.take_profit = Some(pos.entry_price + 3.0);
        pos.stop_loss = pos.entry_price - 5.0;
    }
    let tp_px = broker.open_position.as_ref().unwrap().take_profit.unwrap() + 0.5;
    broker.ingest_live_spot_tick(f64::NAN, ts4 + 60); // ignored
    broker.ingest_live_spot_tick(tp_px, ts4 - 86_400); // stale bucket ignored
    broker.ingest_live_spot_tick(tp_px, ts4 + 60); // same-bar tick triggers intrabar TP!
    assert!(broker.open_position.is_none());
    assert!(broker
        .trades
        .last()
        .unwrap()
        .exit_reason
        .contains("Live take-profit"));

    // Gap-down through stop-loss on new bar via ingest_live_spot_tick
    assert!(broker.place_manual_order("buy", 5_000.0));
    let sl_px = broker.open_position.as_ref().unwrap().stop_loss - 4.0;
    let ts5 = ts4 + 86_400;
    broker.ingest_live_spot_tick(sl_px, ts5);
    assert!(broker.open_position.is_none());
    assert!(broker
        .trades
        .last()
        .unwrap()
        .exit_reason
        .contains("Live ATR stop"));

    // 7. Trigger Max-Drawdown Circuit Breaker by holding large position into severe crash
    broker.risk.max_drawdown_circuit_breaker_pct = 10.0;
    broker.peak_equity = broker.cash;
    assert!(broker.place_manual_order("buy", broker.cash * 0.90));
    if let Some(pos) = broker.open_position.as_mut() {
        // Put stop far below so crash hits circuit breaker directly at mark-to-market
        pos.stop_loss = 1.0;
    }
    let crash_px = broker.candles.last().unwrap().close * 0.72;
    broker.process_incoming_candle(
        Candle {
            timestamp: ts5 + 86_400,
            open: crash_px,
            high: crash_px + 0.5,
            low: crash_px - 0.5,
            close: crash_px,
            volume: 500.0, // low volume exercises fallback path
        },
        true,
        false,
    );
    assert!(broker.circuit_breaker_triggered);
    assert!(broker.open_position.is_none());

    // 8. Empty broker ingest_live_spot_tick + force_new_bar step on normal broker
    let mut empty = PaperBroker::new(
        "EMPTY".into(),
        "1d".into(),
        "Test".into(),
        Vec::new(),
        StrategyId::EmaRegime,
        StrategyParameters::default(),
        ExecutionRiskConfig::default(),
        1,
    );
    empty.ingest_live_spot_tick(100.0, 1_765_000_000);
    assert!(empty.candles.is_empty());

    // Step simulated across >= 60 bars on a volatile regime series to exercise live signal generation
    let regime_bars =
        generate_stress_scenario_candles("STRESS-REGIME", "1h", 140, 42, 1_765_000_000);
    let mut sim_broker = PaperBroker::new(
        "BTC-USD".into(),
        "1h".into(),
        "Sim".into(),
        regime_bars,
        StrategyId::EmaRegime,
        StrategyParameters::default(),
        ExecutionRiskConfig::default(),
        77,
    );
    sim_broker.step_simulated(true);
    for _ in 0..45 {
        sim_broker.step_simulated(false);
    }
    assert!(sim_broker.ticks_processed >= 46);
    base_candles.truncate(5);
    assert_eq!(base_candles.len(), 5);
}

#[test]
fn test_backtest_all_position_sizing_modes_circuit_breaker_and_core_only() {
    let synthetic_trades: Vec<TradeRecord> = [4.5, -2.1, 6.2, -1.8, 3.4, -2.5, 5.1]
        .iter()
        .enumerate()
        .map(|(i, &ret)| TradeRecord {
            id: i + 1,
            strategy: "Test".into(),
            signal_time: 100,
            entry_time: 100,
            exit_time: 200,
            entry_price: 100.0,
            exit_price: 100.0 + ret,
            quantity: 10.0,
            notional: 1000.0,
            gross_pnl: ret * 10.0,
            fees_paid: 0.5,
            slippage_impact_bps: 2.0,
            net_pnl: ret * 10.0 - 0.5,
            return_pct: ret,
            bars_held: 5,
            entry_reason: "e".into(),
            exit_reason: "x".into(),
            is_short: false,
        })
        .collect();

    for mode in [
        PositionSizingMode::AtrRiskParity,
        PositionSizingMode::VolatilityTarget,
        PositionSizingMode::HalfKelly,
        PositionSizingMode::CvarTailParity,
    ] {
        let risk = ExecutionRiskConfig {
            position_sizing_mode: mode,
            ..ExecutionRiskConfig::default()
        };
        let (u_warm, sl_warm) = calculate_position_size_for_mode(
            100_000.0,
            100.0,
            2.5,
            2.0,
            252.0,
            &synthetic_trades[..2],
            &risk,
        );
        let (u_full, sl_full) = calculate_position_size_for_mode(
            100_000.0,
            100.0,
            2.5,
            2.0,
            252.0,
            &synthetic_trades,
            &risk,
        );
        assert!(u_warm > 0.0 && sl_warm < 100.0);
        assert!(u_full > 0.0 && sl_full < 100.0);
    }

    // HalfKelly with all-wins (<2 losses) exercises Bayesian shrinkage branch
    let all_wins: Vec<TradeRecord> = synthetic_trades
        .iter()
        .cloned()
        .map(|mut t| {
            t.return_pct = t.return_pct.abs().max(1.5);
            t
        })
        .collect();
    let hk_risk = ExecutionRiskConfig {
        position_sizing_mode: PositionSizingMode::HalfKelly,
        ..ExecutionRiskConfig::default()
    };
    let (u_hk_wins, _) =
        calculate_position_size_for_mode(100_000.0, 100.0, 2.5, 2.0, 252.0, &all_wins, &hk_risk);
    assert!(u_hk_wins > 0.0);

    // Zero volume / zero impact returns base friction cleanly
    let base_bps = estimate_execution_friction_bps(100.0, 100.0, 0.0, Some(2.0), &hk_risk);
    assert!((base_bps - (0.5 * hk_risk.spread_bps + hk_risk.slippage_bps)).abs() < 1e-9);

    // Run full backtests with Crash scenario + tight 6% drawdown breaker to trigger circuit breaker
    let crash_bars = generate_stress_scenario_candles("STRESS-CRASH", "1d", 260, 19, 1_750_000_000);
    let tight_breaker = ExecutionRiskConfig {
        max_drawdown_circuit_breaker_pct: 5.0,
        position_sizing_mode: PositionSizingMode::VolatilityTarget,
        trade_direction_mode: TradeDirectionMode::LongShort,
        ..ExecutionRiskConfig::default()
    };
    let m_core = run_backtest_core_only(
        "CRASH",
        &crash_bars,
        StrategyId::EmaRegime,
        &StrategyParameters::default(),
        &tight_breaker,
    );
    assert!(m_core.final_equity.is_finite());

    let cvar_risk = ExecutionRiskConfig {
        position_sizing_mode: PositionSizingMode::CvarTailParity,
        trade_direction_mode: TradeDirectionMode::LongShort,
        ..ExecutionRiskConfig::default()
    };
    let bt_ls = run_backtest(
        "CRASH",
        "1d",
        "Test",
        &crash_bars,
        StrategyId::BbRsiReversion,
        &StrategyParameters::default(),
        &cvar_risk,
    );
    assert!(bt_ls.metrics.final_equity.is_finite());

    // Low-volume candles exercise causal_reference_adv fallback
    let low_vol: Vec<Candle> = crash_bars
        .iter()
        .map(|c| Candle {
            volume: 100.0,
            ..*c
        })
        .collect();
    let lv_metrics = run_backtest_core_only(
        "LOWVOL",
        &low_vol,
        StrategyId::DonchianTurtle,
        &StrategyParameters::default(),
        &ExecutionRiskConfig::default(),
    );
    assert!(lv_metrics.final_equity.is_finite());
}

#[test]
fn test_portfolio_strategy_overlay_fundamentals_validation_and_crisis_replays() {
    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();

    // Error paths: < 2 securities and < 40 overlapping bars
    let short_c = make_trending_candles(25, 100.0, 0.5);
    let one_asset = vec![AssetSeriesInput {
        symbol: "ONLY".into(),
        name: None,
        universe: None,
        issuer_or_industry: None,
        fundamentals: None,
        candles: short_c.clone(),
    }];
    assert!(run_multi_asset_portfolio(
        &one_asset,
        PortfolioAllocationMode::EqualWeight,
        StrategyId::EmaRegime,
        &params,
        &risk,
    )
    .is_err());

    let two_short = vec![
        one_asset[0].clone(),
        AssetSeriesInput {
            symbol: "TWO".into(),
            name: None,
            universe: None,
            issuer_or_industry: None,
            fundamentals: None,
            candles: short_c,
        },
    ];
    assert!(run_multi_asset_portfolio(
        &two_short,
        PortfolioAllocationMode::EqualWeight,
        StrategyId::EmaRegime,
        &params,
        &risk,
    )
    .is_err());

    // Long series spanning 2020 COVID crash (1_581_724_800..1_588_204_800) and 2022 bear market (1_640_995_200..1_667_174_400)
    // Start at 2019-10-01 (1_569_888_000) for 1200 daily bars (~3.3 years) -> covers both crisis replay windows!
    let start_ts = 1_569_888_000_i64;
    let make_hist = |seed_shift: f64, crash_mult: f64| -> Vec<Candle> {
        (0..1200)
            .map(|i| {
                let ts = start_ts + (i as i64) * 86_400;
                // Introduce realistic dip during 2020 COVID and 2022 rate hike
                let covid_dip = if (1_581_724_800..=1_588_204_800).contains(&ts) {
                    1.0 - 0.25
                        * crash_mult
                        * (((ts - 1_581_724_800) as f64) / 6_480_000.0).sin().abs()
                } else {
                    1.0
                };
                let bear_2022 = if (1_640_995_200..=1_667_174_400).contains(&ts) {
                    0.82
                } else {
                    1.0
                };
                let trend =
                    100.0 + (i as f64) * 0.08 + ((i as f64 * 0.13 + seed_shift).sin() * 4.0);
                let px = (trend * covid_dip * bear_2022).max(10.0);
                Candle {
                    timestamp: ts,
                    open: px * 0.995,
                    high: px * 1.015,
                    low: px * 0.985,
                    close: px,
                    volume: 250_000.0,
                }
            })
            .collect()
    };

    let assets = vec![
        AssetSeriesInput {
            symbol: "AAPL".into(),
            name: Some("Apple Inc.".into()),
            universe: Some("S&P 500".into()),
            issuer_or_industry: Some("Technology".into()),
            fundamentals: Some(FundamentalSnapshot {
                symbol: "AAPL".into(),
                forward_pe: Some(26.0),
                roe_pct: Some(120.0),
                net_margin_pct: Some(25.0),
                dividend_yield_pct: Some(0.55),
                beta: Some(1.18),
                ..FundamentalSnapshot::default()
            }),
            candles: make_hist(0.0, 1.0),
        },
        AssetSeriesInput {
            symbol: "BTC-USD".into(),
            name: Some("Bitcoin".into()),
            universe: Some("Crypto".into()),
            issuer_or_industry: Some("Digital Assets".into()),
            fundamentals: None,
            candles: make_hist(1.7, 1.4),
        },
        AssetSeriesInput {
            symbol: "JNJ".into(),
            name: Some("Johnson & Johnson".into()),
            universe: Some("S&P 500".into()),
            issuer_or_industry: Some("Healthcare".into()),
            fundamentals: Some(FundamentalSnapshot {
                symbol: "JNJ".into(),
                trailing_pe: Some(16.0),
                roe_pct: Some(22.0),
                net_margin_pct: Some(19.0),
                dividend_yield_pct: Some(3.1),
                beta: Some(0.62),
                ..FundamentalSnapshot::default()
            }),
            candles: make_hist(3.1, 0.5),
        },
    ];

    // StrategyOverlay via backward-compatible wrapper + fundamentals + historical crisis replays
    let overlay = run_multi_asset_portfolio(
        &assets,
        PortfolioAllocationMode::StrategyOverlay,
        StrategyId::EmaRegime,
        &params,
        &risk,
    )
    .expect("StrategyOverlay should succeed");
    assert!(overlay.portfolio_fundamentals.weighted_forward_pe.is_some());
    assert!(overlay.portfolio_fundamentals.weighted_roe_pct.is_some());
    assert!(overlay
        .portfolio_fundamentals
        .weighted_dividend_yield_pct
        .is_some());
    assert!(overlay.portfolio_fundamentals.weighted_beta.is_some());
    assert!(overlay.portfolio_fundamentals.fundamental_coverage_pct > 20.0);
    let hist_replays: Vec<_> = overlay
        .stress_scenarios
        .iter()
        .filter(|s| s.is_historical_replay)
        .collect();
    assert!(
        hist_replays.len() >= 2,
        "expected >=2 historical crisis replays (2020 & 2022), got {}",
        hist_replays.len()
    );

    // CustomWeights with Daily and DriftThreshold rebalancing cadences
    let mut cw = HashMap::new();
    cw.insert("AAPL".to_string(), 50.0);
    cw.insert("BTC-USD".to_string(), 20.0);
    cw.insert("JNJ".to_string(), 30.0);
    for cadence in [RebalanceCadence::Daily, RebalanceCadence::DriftThreshold] {
        let rep = run_multi_asset_portfolio_with_options(
            &assets,
            PortfolioAllocationMode::CustomWeights,
            cadence,
            Some(&cw),
            StrategyId::RegimeEnsemble,
            &params,
            &risk,
        )
        .expect("custom weights portfolio should succeed");
        let w_sum: f64 = rep.attributions.iter().map(|a| a.weight_pct).sum();
        assert!((w_sum - 100.0).abs() < 0.25);
    }
}

#[test]
fn test_psychology_market_context_biases_dividends_journal_drift_and_empty() {
    // 1. ISO timestamp parser edge cases
    assert_eq!(parse_iso_timestamp_secs("short"), 0);
    assert_eq!(parse_iso_timestamp_secs("1800-01-01"), 0);
    assert_eq!(parse_iso_timestamp_secs("2026-13-01"), 0);
    assert_eq!(parse_iso_timestamp_secs("2026-01-45"), 0);
    let t_date = parse_iso_timestamp_secs("2026-03-10");
    let t_iso = parse_iso_timestamp_secs("2026-03-10T14:30:15Z");
    let t_space = parse_iso_timestamp_secs("2026-03-10 14:30");
    assert!(t_date > 0 && t_iso > 0 && t_space > 0);
    assert_eq!(t_iso - t_space, 15);

    // 2. Empty fills report returns clean onboarding diagnosis
    let empty_rep = analyze_trading_psychology(&PsychologyAnalysisRequest::default());
    assert_eq!(empty_rep.summary.total_fills, 0);
    assert!(empty_rep
        .headline_diagnosis
        .contains("Import your brokerage"));

    // 3. Open-only fills report (zero closed round trips)
    let open_only = analyze_trading_psychology(&PsychologyAnalysisRequest {
        lot_method: "acb".into(),
        fills: vec![SyncedTradeFill {
            id: "o1".into(),
            broker: "".into(),        // defaults to Manual / CSV
            account_label: "".into(), // defaults to Primary
            symbol: "VFV.TO".into(),
            side: "buy".into(),
            quantity: 10.0,
            price: 120.0,
            fee: -1.5,           // abs sanitized
            currency: "".into(), // auto-detected CAD from .TO
            executed_at: "2026-01-10".into(),
            emotion_tag: Some("".into()),
            notes: String::new(),
        }],
        market_series: BTreeMap::new(),
        journal_entries: Vec::new(),
    });
    assert_eq!(open_only.summary.open_positions_count, 1);
    assert_eq!(open_only.open_positions[0].currency, "CAD");
    assert!(open_only.trader_archetype.contains("Long-Term Accumulator"));

    // 4. Build 260-day market series with a parabolic spike (FOMO), deep selloff (falling knife + panic exit),
    //    and strong post-exit rebound (panic regret + early profit cut)
    let start_ts = parse_iso_timestamp_secs("2025-06-01");
    let mut candles = Vec::with_capacity(260);
    for i in 0..260 {
        let px = if i < 120 {
            100.0 + (i as f64) * 0.25 // steady rise to 130
        } else if i < 145 {
            130.0 + ((i - 120) as f64) * 2.4 // parabolic rally to 190 -> high RSI >= 70 & >12% above 50D
        } else if i < 185 {
            190.0 - ((i - 145) as f64) * 2.5 // crash down to 90 -> well below 120D SMA & RSI <= 30
        } else {
            90.0 + ((i - 185) as f64) * 1.4 // rebound back to 195 -> strong 30D post-exit drift!
        };
        candles.push(Candle {
            timestamp: start_ts + (i as i64) * 86_400,
            open: px * 0.99,
            high: px * 1.03,
            low: px * 0.97,
            close: px,
            volume: 200_000.0,
        });
    }
    let iso_day = |bar_idx: usize| -> String {
        // Construct exact calendar dates by adding days from 2025-06-01
        let days_from_epoch = (start_ts / 86_400) + (bar_idx as i64);
        // Civil-from-days (Howard Hinnant)
        let z = days_from_epoch + 719_468;
        let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
        let doe = (z - era * 146_097) as u64;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
        let y = (yoe as i64) + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let yr = y + if m <= 2 { 1 } else { 0 };
        format!("{yr:04}-{m:02}-{d:02}")
    };

    let mut market_series = BTreeMap::new();
    market_series.insert("NVDA".to_string(), candles.clone());
    // Also insert short series (< 15 bars) to hit short MarketContextSeries branch
    market_series.insert("SHORT".to_string(), candles[..10].to_vec());

    let fills = vec![
        // Invalid fills ignored cleanly
        SyncedTradeFill {
            symbol: "".into(),
            side: "buy".into(),
            quantity: 1.0,
            price: 10.0,
            ..SyncedTradeFill::default()
        },
        SyncedTradeFill {
            symbol: "NVDA".into(),
            side: "wire".into(),
            quantity: 1.0,
            price: 10.0,
            ..SyncedTradeFill::default()
        },
        SyncedTradeFill {
            symbol: "NVDA".into(),
            side: "buy".into(),
            quantity: -5.0,
            price: 10.0,
            ..SyncedTradeFill::default()
        },
        // Dividend & DRIP
        SyncedTradeFill {
            id: "div1".into(),
            broker: "Wealthsimple".into(),
            account_label: "TFSA".into(),
            symbol: "NVDA".into(),
            side: "dividend".into(),
            quantity: 10.0,
            price: 2.5,
            fee: 0.0,
            currency: "USD".into(),
            executed_at: iso_day(110),
            emotion_tag: None,
            notes: String::new(),
        },
        SyncedTradeFill {
            id: "div2".into(),
            broker: "Wealthsimple".into(),
            account_label: "TFSA".into(),
            symbol: "NVDA".into(),
            side: "dividend".into(),
            quantity: 18.0,
            price: 0.0,
            fee: 0.0,
            currency: "USD".into(),
            executed_at: iso_day(112),
            emotion_tag: None,
            notes: String::new(),
        },
        SyncedTradeFill {
            id: "drip1".into(),
            broker: "Wealthsimple".into(),
            account_label: "TFSA".into(),
            symbol: "NVDA".into(),
            side: "drip".into(),
            quantity: 0.5,
            price: candles[115].close,
            fee: 0.0,
            currency: "USD".into(),
            executed_at: iso_day(115),
            emotion_tag: None,
            notes: String::new(),
        },
        // Pure FOMO chase round-trip at parabolic top (buy bar 142, sell bar 145)
        SyncedTradeFill {
            id: "fomo_b".into(),
            broker: "Wealthsimple".into(),
            account_label: "Personal".into(),
            symbol: "NVDA".into(),
            side: "buy".into(),
            quantity: 10.0,
            price: candles[142].close,
            fee: 2.0,
            currency: "USD".into(),
            executed_at: iso_day(142),
            emotion_tag: Some("fomo".into()),
            notes: String::new(),
        },
        SyncedTradeFill {
            id: "fomo_s".into(),
            broker: "Wealthsimple".into(),
            account_label: "Personal".into(),
            symbol: "NVDA".into(),
            side: "sell".into(),
            quantity: 10.0,
            price: candles[145].close,
            fee: 2.0,
            currency: "USD".into(),
            executed_at: iso_day(145),
            emotion_tag: Some("fomo".into()),
            notes: String::new(),
        },
        // Falling-knife add below 120D SMA (bar 150 -> underwater add bar 178) -> panic sell at bottom (bar 182)
        SyncedTradeFill {
            id: "b1".into(),
            broker: "Wealthsimple".into(),
            account_label: "TFSA".into(),
            symbol: "NVDA".into(),
            side: "buy".into(),
            quantity: 10.0,
            price: candles[150].close,
            fee: 5.0,
            currency: "USD".into(),
            executed_at: iso_day(150),
            emotion_tag: Some("confident".into()),
            notes: String::new(),
        },
        SyncedTradeFill {
            id: "b2".into(),
            broker: "Wealthsimple".into(),
            account_label: "TFSA".into(),
            symbol: "NVDA".into(),
            side: "buy".into(),
            quantity: 15.0,
            price: candles[178].close,
            fee: 5.0,
            currency: "USD".into(),
            executed_at: iso_day(178),
            emotion_tag: Some("revenge".into()),
            notes: String::new(),
        },
        SyncedTradeFill {
            id: "s1".into(),
            broker: "Wealthsimple".into(),
            account_label: "TFSA".into(),
            symbol: "NVDA".into(),
            side: "sell".into(),
            quantity: 25.5,
            price: candles[182].close,
            fee: 5.0,
            currency: "USD".into(),
            executed_at: iso_day(182),
            emotion_tag: Some("panic".into()),
            notes: String::new(),
        },
        // Revenge tilt oversized buy within 24h after loss (bar 183) -> quick early profit cut (bar 186) before big rebound
        SyncedTradeFill {
            id: "b3".into(),
            broker: "IBKR".into(),
            account_label: "Margin".into(),
            symbol: "NVDA".into(),
            side: "buy".into(),
            quantity: 60.0,
            price: candles[183].close,
            fee: 10.0,
            currency: "USD".into(),
            executed_at: iso_day(183),
            emotion_tag: Some("revenge".into()),
            notes: String::new(),
        },
        SyncedTradeFill {
            id: "s2".into(),
            broker: "IBKR".into(),
            account_label: "Margin".into(),
            symbol: "NVDA".into(),
            side: "sell".into(),
            quantity: 60.0,
            price: candles[186].close,
            fee: 10.0,
            currency: "USD".into(),
            executed_at: iso_day(186),
            emotion_tag: Some("anxious".into()),
            notes: String::new(),
        },
    ];

    let journals = vec![
        JournalCrossCheck {
            symbol: "".into(),
            stance: "buy_thesis".into(),
            title: "Skip".into(),
            created_at: iso_day(140),
            ..JournalCrossCheck::default()
        },
        JournalCrossCheck {
            symbol: "NVDA".into(),
            stance: "buy_thesis".into(),
            title: "Buy AI leader".into(),
            created_at: iso_day(140),
            ..JournalCrossCheck::default()
        },
        JournalCrossCheck {
            symbol: "MSFT".into(),
            stance: "buy_thesis".into(),
            title: "Unacted buy".into(),
            created_at: iso_day(140),
            ..JournalCrossCheck::default()
        },
        JournalCrossCheck {
            symbol: "NVDA".into(),
            stance: "trim_sell".into(),
            title: "Trim risk".into(),
            created_at: iso_day(180),
            ..JournalCrossCheck::default()
        },
        JournalCrossCheck {
            symbol: "MSFT".into(),
            stance: "trim_sell".into(),
            title: "Unacted trim".into(),
            created_at: iso_day(180),
            ..JournalCrossCheck::default()
        },
        JournalCrossCheck {
            symbol: "NVDA".into(),
            stance: "watch".into(),
            title: "Monitor earnings".into(),
            created_at: iso_day(140),
            ..JournalCrossCheck::default()
        },
        JournalCrossCheck {
            symbol: "AAPL".into(),
            stance: "watch".into(),
            title: "Idle watch".into(),
            created_at: iso_day(140),
            ..JournalCrossCheck::default()
        },
    ];

    for method in ["fifo", "acb"] {
        let rep = analyze_trading_psychology(&PsychologyAnalysisRequest {
            lot_method: method.into(),
            fills: fills.clone(),
            market_series: market_series.clone(),
            journal_entries: journals.clone(),
        });
        assert_eq!(rep.summary.dividend_events, 2);
        assert!((rep.summary.total_dividends_usd - 43.0).abs() < 1e-6);
        assert!(rep.summary.closed_round_trips >= 2);
        assert!(rep.summary.market_enriched_trades >= 2);
        assert_eq!(rep.bias_cards.len(), 6);
        assert_eq!(rep.thesis_audit.len(), 6);
        let all_tags: Vec<&str> = rep
            .round_trips
            .iter()
            .flat_map(|t| t.behavior_tags.iter().map(|s| s.as_str()))
            .collect();
        assert!(all_tags.contains(&"FOMO_CHASE"), "tags: {all_tags:?}");
        assert!(all_tags.contains(&"REVENGE_TILT"), "tags: {all_tags:?}");
        assert!(
            all_tags.contains(&"PANIC_CAPITULATION"),
            "tags: {all_tags:?}"
        );
        assert!(
            all_tags.contains(&"FALLING_KNIFE_AVG_DOWN"),
            "tags: {all_tags:?}"
        );
    }
}

#[test]
fn test_investor_hub_portfolio_disciplines_and_all_market_regimes() {
    // 1. Portfolio disciplines default & with full context across low & high vol
    let syms = vec![
        "AAPL".to_string(),
        "VOO".to_string(),
        "FXAIX".to_string(),
        "BTC-USD".to_string(),
        "".to_string(),
    ];
    let default_disc = evaluate_portfolio_disciplines(&syms, 16.5, 1.4, 14.0);
    assert_eq!(default_disc.len(), 10);
    let ctx = PortfolioFundamentalContext {
        weighted_forward_pe: Some(18.5),
        weighted_roe_pct: Some(26.0),
        weighted_dividend_yield_pct: Some(2.8),
        portfolio_return_pct: Some(22.0),
    };
    let high_vol_disc = evaluate_portfolio_disciplines_with_context(&syms, 31.0, 0.35, 4.0, &ctx);
    assert_eq!(high_vol_disc.len(), 10);
    assert!(default_disc[0].alignment_score > high_vol_disc[0].alignment_score);

    // 2. Strong uptrend + accumulation volume + overbought RSI + breakout + strong fundamentals
    let bull_bars: Vec<Candle> = (0..180)
        .map(|i| {
            let px = 100.0
                + (i as f64) * 0.65
                + if i >= 170 {
                    (i - 169) as f64 * 2.2
                } else {
                    0.0
                };
            Candle {
                timestamp: 1_700_000_000 + (i as i64) * 86_400,
                open: px - 0.8,
                high: px + 1.2,
                low: px - 1.1,
                close: px,
                volume: if i >= 165 { 500_000.0 } else { 150_000.0 },
            }
        })
        .collect();
    let strong_fund = FundamentalSnapshot {
        symbol: "NVDA".into(),
        name: Some("NVIDIA Corp".into()),
        trailing_pe: Some(42.0),
        forward_pe: Some(24.0),
        trailing_eps: Some(3.0),
        forward_eps: Some(4.8),
        price_to_sales: Some(12.0),
        gross_margin_pct: Some(74.0),
        net_margin_pct: Some(52.0),
        roe_pct: Some(85.0),
        debt_to_equity_pct: Some(18.0),
        dividend_yield_pct: Some(0.1),
        beta: Some(1.6),
        ..FundamentalSnapshot::default()
    };
    let bull_news = vec![NewsArticleInput {
        title: "NVIDIA beats earnings with record AI guidance surge".into(),
        summary: "Strong margin expansion and raised revenue outlook.".into(),
        source: "Newswire".into(),
        published_at: "2026-12-20".into(),
        url: "https://example.com/1".into(),
    }];
    let bull_dossier = build_investor_dossier_with_source(
        "NVDA",
        "Live Yahoo",
        &bull_bars,
        &strong_fund,
        &bull_news,
    );
    assert_eq!(bull_dossier.factor_disciplines.len(), 10);
    assert_eq!(bull_dossier.technical_guide.indicator_signals.len(), 4);
    assert!(!bull_dossier.bull_case.is_empty());

    // 3. Sharp downtrend + heavy distribution volume + oversold RSI + breakdown + weak fundamentals
    let bear_bars: Vec<Candle> = (0..180)
        .map(|i| {
            let px = (240.0
                - (i as f64) * 0.75
                - if i >= 165 {
                    (i - 164) as f64 * 2.0
                } else {
                    0.0
                })
            .max(20.0);
            Candle {
                timestamp: 1_700_000_000 + (i as i64) * 86_400,
                open: px + 1.0,
                high: px + 1.4,
                low: px - 1.2,
                close: px,
                volume: if i >= 165 { 600_000.0 } else { 180_000.0 },
            }
        })
        .collect();
    let weak_fund = FundamentalSnapshot {
        symbol: "WEAK".into(),
        name: Some("Weak Cyclical Inc.".into()),
        trailing_pe: Some(18.0),
        forward_pe: Some(36.0),
        trailing_eps: Some(2.0),
        forward_eps: Some(1.4), // negative implied growth
        net_margin_pct: Some(2.5),
        roe_pct: Some(4.0),
        debt_to_equity_pct: Some(220.0),
        dividend_yield_pct: Some(0.0),
        ..FundamentalSnapshot::default()
    };
    let bear_dossier = build_investor_dossier_with_source(
        "WEAK",
        "Live Yahoo",
        &bear_bars,
        &weak_fund,
        &[NewsArticleInput {
            title: "Company misses revenue amid downgrade and probe".into(),
            summary: "Guidance cut triggers heavy selloff.".into(),
            source: "Newswire".into(),
            published_at: "2026-12-20".into(),
            url: "https://example.com/2".into(),
        }],
    );
    assert!(!bear_dossier.bear_risks.is_empty());
    assert_eq!(bear_dossier.technical_guide.indicator_signals.len(), 4);

    // 4. NAV zero-volume mutual fund (FXAIX) with pullback inside uptrend + squeeze / mid-channel
    let mut mf_bars: Vec<Candle> = (0..180)
        .map(|i| {
            let px = if i < 155 {
                100.0 + (i as f64) * 0.4
            } else {
                162.0 - ((i - 155) as f64) * 0.35
            };
            Candle {
                timestamp: 1_700_000_000 + (i as i64) * 86_400,
                open: px,
                high: px + 0.15,
                low: px - 0.15,
                close: px,
                volume: 0.0,
            }
        })
        .collect();
    let mf_dossier = build_investor_dossier_with_source(
        "FXAIX",
        "Live NAV",
        &mf_bars,
        &FundamentalSnapshot {
            symbol: "FXAIX".into(),
            security_subtype: Some("Mutual Fund".into()),
            dividend_yield_pct: Some(1.4),
            ..FundamentalSnapshot::default()
        },
        &[],
    );
    assert_eq!(
        mf_dossier.technical_guide.indicator_signals[0].direction_badge,
        "NAV PRICING"
    );

    // 5. Flat volatility squeeze coil testing support floor
    for (i, c) in mf_bars.iter_mut().enumerate().skip(130) {
        let base = if i < 160 { 150.0 } else { 148.5 };
        c.open = base;
        c.high = base + 0.08;
        c.low = base - 0.08;
        c.close = base;
        c.volume = 100_000.0;
    }
    let sq_dossier = build_investor_dossier_with_source(
        "COIL",
        "Live Yahoo",
        &mf_bars,
        &FundamentalSnapshot::default(),
        &[],
    );
    assert!(sq_dossier.price_zones.support_level > 0.0);
}

#[test]
fn test_types_income_valuation_and_screener_edge_cases() {
    // Exercise all AssetSector & MarketRegime labels and trading_days_per_year
    let sectors = [
        AssetSector::PassiveEtf,
        AssetSector::FixedIncomeCommodity,
        AssetSector::MutualFund,
        AssetSector::InformationTechnology,
        AssetSector::TechnologySemis,
        AssetSector::Healthcare,
        AssetSector::Consumer,
        AssetSector::Financials,
        AssetSector::IndustrialsEnergy,
        AssetSector::CommunicationUtilities,
        AssetSector::RealEstateMaterials,
        AssetSector::CryptoSpot,
        AssetSector::StressScenario,
        AssetSector::ListedEquity,
    ];
    for s in sectors {
        assert!(!s.label().is_empty());
        assert!(s.trading_days_per_year() >= 252.0);
    }
    assert_eq!(AssetSector::CryptoSpot.trading_days_per_year(), 365.25);

    for r in [
        MarketRegime::TrendingBull,
        MarketRegime::TrendingBear,
        MarketRegime::Ranging,
        MarketRegime::VolatilitySqueeze,
        MarketRegime::HighVolatility,
    ] {
        assert!(!r.label().is_empty());
    }

    // Zero-capital DRIP edge case + negative FCF / extreme DCF check
    let drip_zero = compute_drip_income_projection(&DripProjectionRequest {
        initial_investment_usd: 0.0,
        monthly_contribution_usd: 0.0,
        starting_yield_pct: 4.0,
        dividend_growth_pct: 6.5,
        price_growth_pct: 6.0,
        years: 20,
        reinvest_dividends: true,
        dividend_tax_rate_pct: 0.0,
        fcf_payout_ratio_pct: None,
    });
    assert_eq!(drip_zero.years, 20);
    assert_eq!(drip_zero.final_yield_on_cost_pct, 0.0);

    let dcf_rep = compute_dcf_and_reverse_dcf(&DcfRequest {
        symbol: "TEST".into(),
        current_price: 100.0,
        fcf_ttm: 500_000_000.0,
        cash_and_equivalents: 0.0,
        total_debt: 0.0,
        diluted_shares: 10_000_000.0,
        wacc_pct: 9.0,
        fcf_growth_pct: 10.0,
        terminal_growth_pct: 2.75,
        target_margin_of_safety_pct: 20.0,
    });
    assert!(dcf_rep.fair_value_per_share > 0.0);

    // Multi-factor screener across equity, mutual fund, passive ETF, crypto, and short/missing bars
    let c_bull = generate_stress_scenario_candles("STRESS-BULL", "1d", 200, 11, 1_765_000_000);
    let c_crash = generate_stress_scenario_candles("STRESS-CRASH", "1d", 200, 22, 1_765_000_000);
    let c_side = generate_stress_scenario_candles("STRESS-SIDEWAYS", "1d", 200, 33, 1_765_000_000);
    let screener_assets = vec![
        AssetSeriesInput {
            symbol: "NVDA".into(),
            name: Some("NVIDIA".into()),
            universe: Some("NASDAQ 100".into()),
            issuer_or_industry: Some("Semis".into()),
            fundamentals: Some(FundamentalSnapshot {
                symbol: "NVDA".into(),
                forward_pe: Some(25.0),
                trailing_pe: Some(40.0),
                roe_pct: Some(80.0),
                net_margin_pct: Some(48.0),
                dividend_yield_pct: Some(0.1),
                beta: Some(1.6),
                ..FundamentalSnapshot::default()
            }),
            candles: c_bull.clone(),
        },
        AssetSeriesInput {
            symbol: "JNJ".into(),
            name: Some("Johnson & Johnson".into()),
            universe: Some("S&P 500".into()),
            issuer_or_industry: Some("Healthcare".into()),
            fundamentals: Some(FundamentalSnapshot {
                symbol: "JNJ".into(),
                forward_pe: Some(14.5),
                roe_pct: Some(22.0),
                net_margin_pct: Some(20.0),
                dividend_yield_pct: Some(3.4),
                beta: Some(0.55),
                ..FundamentalSnapshot::default()
            }),
            candles: c_side,
        },
        AssetSeriesInput {
            symbol: "BTC-USD".into(),
            name: Some("Bitcoin".into()),
            universe: Some("Crypto".into()),
            issuer_or_industry: Some("Digital".into()),
            fundamentals: None,
            candles: c_crash,
        },
        AssetSeriesInput {
            symbol: "FXAIX".into(),
            name: Some("Fidelity 500".into()),
            universe: Some("Mutual Fund".into()),
            issuer_or_industry: Some("Fidelity".into()),
            fundamentals: None,
            candles: c_bull,
        },
        AssetSeriesInput {
            symbol: "TINY".into(),
            name: None,
            universe: None,
            issuer_or_industry: None,
            fundamentals: None,
            candles: make_trending_candles(10, 50.0, 0.2), // skipped (< min bars)
        },
    ];
    let scr = run_multi_factor_screener(
        &screener_assets,
        StrategyId::RegimeEnsemble,
        &StrategyParameters::default(),
        &ExecutionRiskConfig::default(),
    );
    assert_eq!(scr.rows.len(), 4);
    assert_eq!(scr.scanned_count, 4);
}
