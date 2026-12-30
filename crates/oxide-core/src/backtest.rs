use crate::analytics::{
    compute_monthly_returns, compute_parameter_sensitivity, compute_psr_and_dsr,
    compute_rolling_metrics, compute_validation_badge, compute_walk_forward, percentile_sorted,
    run_monte_carlo_bootstrap,
};
use crate::catalog::{infer_sector_for_symbol, lookup_instrument_meta};
use crate::indicators::{build_indicators, estimate_hurst_exponent, estimate_ou_half_life};
use crate::strategies::{evaluate_signal, strategy_catalog};
use crate::types::{
    AssetSector, BacktestResult, Candle, EquityPoint, ExecutionRiskConfig, IndicatorPoint,
    MarketRegime, OpenPosition, PendingOrder, PerformanceMetrics, PositionSizingMode, SignalAction,
    StrategyComparisonEntry, StrategyComparisonResult, StrategyId, StrategyParameters,
    TradeDirectionMode, TradeRecord,
};

/// Institutional Position Sizing supporting 3 methodologies:
/// 1. `AtrRiskParity`: Turtle stop-distance risk parity `(equity * risk_pct) / (ATR * stop_mult)`
/// 2. `VolatilityTarget`: Scales notional inversely to annualized asset volatility `target_vol / asset_vol`
/// 3. `HalfKelly`: Empirical Half-Kelly fraction from realized prior trades (causal warmup via ATR Risk Parity)
pub fn calculate_volatility_adjusted_size(
    equity: f64,
    reference_price: f64,
    atr: f64,
    stop_atr_multiplier: f64,
    risk: &ExecutionRiskConfig,
) -> (f64, f64) {
    calculate_position_size_for_mode(
        equity,
        reference_price,
        atr,
        stop_atr_multiplier,
        252.0,
        &[],
        risk,
    )
}

pub fn calculate_position_size_for_mode(
    equity: f64,
    reference_price: f64,
    atr: f64,
    stop_atr_multiplier: f64,
    bars_per_year: f64,
    prior_trades: &[TradeRecord],
    risk: &ExecutionRiskConfig,
) -> (f64, f64) {
    if !equity.is_finite()
        || equity <= 0.0
        || !reference_price.is_finite()
        || reference_price <= 0.0
        || !atr.is_finite()
        || atr <= 0.0
        || !stop_atr_multiplier.is_finite()
        || stop_atr_multiplier <= 0.0
        || !bars_per_year.is_finite()
        || bars_per_year <= 0.0
    {
        return (0.0, 0.0);
    }
    let safe_equity = equity;
    let safe_price = reference_price;
    let stop_distance = (atr * stop_atr_multiplier)
        .max(safe_price * 0.004)
        .max(1e-9);
    let stop_loss = (safe_price - stop_distance).max(safe_price * 0.05);
    let fee_rate = (risk.commission_bps / 10_000.0).max(0.0);
    let max_notional =
        safe_equity * (risk.max_position_pct / 100.0).clamp(0.0, 0.99) / (1.0 + fee_rate);
    let cap_units = max_notional / safe_price;

    let raw_units = match risk.position_sizing_mode {
        PositionSizingMode::AtrRiskParity => {
            let risk_dollars = safe_equity * (risk.risk_per_trade_pct / 100.0).clamp(0.0, 0.25);
            risk_dollars / stop_distance
        }
        PositionSizingMode::VolatilityTarget => {
            // Scale ATR/price by 1 / 1.253 (expected true-range-to-sigma ratio) for unbiased return volatility
            let bar_vol_frac = ((atr / safe_price) / 1.253).clamp(0.002, 0.20);
            let ann_vol_pct = bar_vol_frac * bars_per_year.max(12.0).sqrt() * 100.0;
            let target_vol = risk.target_volatility_pct.clamp(4.0, 60.0);
            let alloc_frac = (target_vol / ann_vol_pct.max(3.0)).clamp(0.0, 0.98);
            (safe_equity * alloc_frac) / safe_price
        }
        PositionSizingMode::HalfKelly => {
            if prior_trades.len() < 5 {
                let risk_dollars = safe_equity * (risk.risk_per_trade_pct / 100.0).clamp(0.0, 0.25);
                risk_dollars / stop_distance
            } else {
                let wins: Vec<f64> = prior_trades
                    .iter()
                    .filter(|t| t.return_pct > 0.0)
                    .map(|t| t.return_pct)
                    .collect();
                let losses: Vec<f64> = prior_trades
                    .iter()
                    .filter(|t| t.return_pct <= 0.0)
                    .map(|t| t.return_pct.abs())
                    .collect();
                // Laplace/Beta(1,1) Bayesian shrinkage prior prevents 100% win streaks from jumping to 50% Kelly
                let p_win = (wins.len() as f64 + 1.0) / (prior_trades.len() as f64 + 2.0);
                let implied_stop_pct = ((stop_distance / safe_price) * 100.0).clamp(0.5, 25.0);
                let avg_win = if wins.is_empty() {
                    implied_stop_pct
                } else {
                    wins.iter().sum::<f64>() / wins.len() as f64
                };
                let avg_loss = if losses.len() < 2 {
                    let obs_sum: f64 = losses.iter().sum();
                    ((obs_sum + implied_stop_pct * 2.0) / (losses.len() as f64 + 2.0)).max(0.35)
                } else {
                    (losses.iter().sum::<f64>() / losses.len() as f64).max(0.35)
                };
                let payoff_b = (avg_win / avg_loss).clamp(0.3, 6.0);
                let full_kelly = p_win - ((1.0 - p_win) / payoff_b);
                let half_kelly_frac = (0.5 * full_kelly).clamp(0.0, 0.95);
                (safe_equity * half_kelly_frac) / safe_price
            }
        }
        PositionSizingMode::CvarTailParity => {
            if prior_trades.len() < 4 {
                let risk_dollars = safe_equity * (risk.risk_per_trade_pct / 100.0).clamp(0.0, 0.25);
                risk_dollars / stop_distance
            } else {
                let mut rets: Vec<f64> =
                    prior_trades.iter().map(|t| t.return_pct / 100.0).collect();
                let implied_stop_frac = (stop_distance / safe_price).clamp(0.008, 0.25);
                if rets.len() < 12 {
                    rets.push(-implied_stop_frac);
                }
                rets.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let tail_n = ((rets.len() as f64) * 0.05).ceil() as usize;
                let worst = &rets[..tail_n.max(1).min(rets.len())];
                let cvar_loss = (worst.iter().map(|r| (-*r).max(0.005)).sum::<f64>()
                    / worst.len() as f64)
                    .clamp(0.008, 0.35);
                let target_tail_budget = (risk.risk_per_trade_pct / 100.0).clamp(0.0, 0.15) * 1.6;
                let alloc_frac = (target_tail_budget / cvar_loss).clamp(0.0, 0.95);
                (safe_equity * alloc_frac) / safe_price
            }
        }
    };

    let units = if raw_units.is_finite() && cap_units.is_finite() {
        raw_units.min(cap_units).max(0.0)
    } else {
        0.0
    };
    (units, stop_loss)
}

/// Almgren-Chriss square-root market impact model with half-spread per leg:
/// `leg_adverse_bps = 0.5 * spread_bps + slippage_bps + coeff * (atr / price) * sqrt(qty / adv_volume) * 10_000`
pub fn estimate_execution_friction_bps(
    order_quantity: f64,
    reference_price: f64,
    bar_volume: f64,
    atr: Option<f64>,
    risk: &ExecutionRiskConfig,
) -> f64 {
    let base_bps = (0.5 * risk.spread_bps + risk.slippage_bps).max(0.0);
    if bar_volume <= 1e-6 || order_quantity <= 0.0 || risk.market_impact_coeff <= 0.0 {
        return base_bps;
    }
    let atr_frac = atr
        .map(|a| (a / reference_price.max(1e-9)).clamp(0.002, 0.12))
        .unwrap_or(0.015);
    let participation = (order_quantity / bar_volume).clamp(0.0, 0.25);
    let impact_bps =
        (risk.market_impact_coeff * atr_frac * participation.sqrt() * 10_000.0).clamp(0.0, 45.0);
    base_bps + impact_bps
}

fn causal_reference_adv(candles: &[Candle], upto_idx: usize) -> f64 {
    if candles.is_empty() {
        return 10_000.0;
    }
    let end = upto_idx.min(candles.len() - 1);
    let start = end.saturating_sub(20);
    let mut sum = 0.0_f64;
    let mut cnt = 0_usize;
    for c in &candles[start..=end] {
        if c.volume.is_finite() && c.volume > 2_500.0 {
            sum += c.volume;
            cnt += 1;
        }
    }
    if cnt > 0 {
        sum / cnt as f64
    } else {
        candles[end].volume.max(10_000.0)
    }
}

/// Fast core-only run used for 3x3 parameter sensitivity sweeps (skips recursive sensitivity).
pub fn run_backtest_core_only(
    symbol: &str,
    candles: &[Candle],
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> PerformanceMetrics {
    let indicators = build_indicators(candles, params, risk);
    run_backtest_core_from_index(symbol, candles, &indicators, 0, strategy_id, params, risk)
}

/// Core-only run starting simulated execution at `start_idx` using causal indicators warmed up on `0..start_idx`.
/// Used for Out-of-Sample walk-forward evaluation without losing macro SMA/EMA/ADX warmup history.
pub fn run_backtest_core_from_index(
    symbol: &str,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    start_idx: usize,
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> PerformanceMetrics {
    let safe_start = start_idx.min(candles.len().saturating_sub(1));
    let (equity_curve, trades, max_dd, bars_in_mkt, fees_usd, cash_interest_usd, cb_hit) =
        simulate_execution_loop_from(
            symbol,
            candles,
            indicators,
            safe_start,
            strategy_id,
            params,
            risk,
        );
    let mut metrics = compute_performance_metrics(
        symbol,
        risk.initial_capital.max(100.0),
        risk.risk_free_rate_pct,
        &candles[safe_start..],
        &equity_curve,
        &trades,
        max_dd,
        bars_in_mkt,
        fees_usd,
        cb_hit,
    );
    metrics.cash_interest_usd = round2(cash_interest_usd);
    metrics
}

pub fn run_backtest(
    symbol: &str,
    timeframe: &str,
    data_source: &str,
    candles: &[Candle],
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> BacktestResult {
    let indicators = build_indicators(candles, params, risk);
    run_backtest_with_indicators(
        symbol,
        timeframe,
        data_source,
        candles,
        &indicators,
        strategy_id,
        params,
        risk,
        true,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn run_backtest_with_indicators(
    symbol: &str,
    timeframe: &str,
    data_source: &str,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
    include_sensitivity: bool,
) -> BacktestResult {
    let initial_capital = risk.initial_capital.max(100.0);
    let (instrument_name, sector_label, _) = lookup_instrument_meta(symbol);

    let (
        equity_curve,
        trades,
        max_drawdown_pct,
        bars_in_market,
        total_fees_usd,
        cash_interest_usd,
        cb_triggered,
    ) = simulate_execution_loop(symbol, candles, indicators, strategy_id, params, risk);

    let mut metrics = compute_performance_metrics(
        symbol,
        initial_capital,
        risk.risk_free_rate_pct,
        candles,
        &equity_curve,
        &trades,
        max_drawdown_pct,
        bars_in_market,
        total_fees_usd,
        cb_triggered,
    );
    metrics.cash_interest_usd = round2(cash_interest_usd);

    let walk_forward = compute_walk_forward(
        symbol,
        initial_capital,
        risk.risk_free_rate_pct,
        candles,
        &equity_curve,
        &trades,
    );
    let monte_carlo = run_monte_carlo_bootstrap(initial_capital, &trades, 250);
    let monthly_returns = compute_monthly_returns(&equity_curve);
    let bars_per_year = infer_bars_per_year(symbol, candles);
    let rolling_metrics =
        compute_rolling_metrics(&equity_curve, bars_per_year, risk.risk_free_rate_pct);

    let sensitivity = if include_sensitivity {
        compute_parameter_sensitivity(symbol, candles, strategy_id, params, risk)
    } else {
        crate::types::ParameterSensitivityReport {
            cells: Vec::new(),
            profitable_neighbors_pct: 0.0,
            plateau_verdict: "SKIPPED".to_string(),
        }
    };

    let validation_badge = compute_validation_badge(
        data_source,
        candles.len(),
        &metrics,
        &walk_forward,
        &sensitivity,
        risk.commission_bps.max(0.0) + risk.spread_bps.max(0.0) + risk.slippage_bps.max(0.0),
    );

    BacktestResult {
        symbol: symbol.to_uppercase(),
        instrument_name,
        sector_label,
        timeframe: timeframe.to_string(),
        data_source: data_source.to_string(),
        execution_model: "T+1 Next-Bar Open + Spread & Sqrt Volume Impact".to_string(),
        strategy_id,
        strategy_name: strategy_id.display_name().to_string(),
        metrics,
        validation_badge,
        walk_forward,
        monte_carlo,
        sensitivity,
        monthly_returns,
        rolling_metrics,
        candles: candles.to_vec(),
        indicators: indicators.to_vec(),
        equity_curve,
        trades,
    }
}

fn simulate_execution_loop(
    symbol: &str,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> (
    Vec<EquityPoint>,
    Vec<TradeRecord>,
    f64,
    usize,
    f64,
    f64,
    bool,
) {
    simulate_execution_loop_from(symbol, candles, indicators, 0, strategy_id, params, risk)
}

fn simulate_execution_loop_from(
    symbol: &str,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    start_idx: usize,
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> (
    Vec<EquityPoint>,
    Vec<TradeRecord>,
    f64,
    usize,
    f64,
    f64,
    bool,
) {
    let initial_capital = risk.initial_capital.max(100.0);
    let mut cash = initial_capital;
    let mut cash_interest_usd = 0.0_f64;
    let mut open_pos: Option<OpenPosition> = None;
    let mut pending_order: Option<PendingOrder> = None;
    let mut trades: Vec<TradeRecord> = Vec::new();
    let safe_start = start_idx.min(candles.len());
    let mut equity_curve: Vec<EquityPoint> =
        Vec::with_capacity(candles.len().saturating_sub(safe_start));
    let mut peak_equity = initial_capital;
    let mut max_drawdown_pct = 0.0_f64;
    let mut bars_in_market = 0_usize;
    let mut total_fees_usd = 0.0_f64;
    let mut circuit_breaker_triggered = false;

    let fee_rate = (risk.commission_bps / 10_000.0).max(0.0);
    let half_spread_bps = (0.5 * risk.spread_bps).max(0.0);
    let kill_switch_dd = risk.max_drawdown_circuit_breaker_pct.clamp(5.0, 95.0);
    let first_close = candles
        .get(safe_start)
        .or_else(|| candles.first())
        .map(|c| c.close.max(1e-9))
        .unwrap_or(1.0);
    let bars_per_year = infer_bars_per_year(symbol, candles);
    let short_borrow_per_bar =
        (risk.short_borrow_bps.max(0.0) / 10_000.0) / bars_per_year.max(12.0);
    let cash_sweep_rate = if risk.risk_free_rate_pct > 0.0 {
        (1.0 + risk.risk_free_rate_pct / 100.0).powf(1.0 / bars_per_year.max(12.0)) - 1.0
    } else {
        0.0
    };

    for (idx, candle) in candles.iter().enumerate().skip(safe_start) {
        if idx > safe_start && cash > 0.0 && cash_sweep_rate > 0.0 {
            // Uninvested brokerage cash sweeps at compound risk-free T-bill rate
            let interest = cash * cash_sweep_rate;
            cash += interest;
            cash_interest_usd += interest;
        }
        let ind = &indicators[idx];
        let prev_atr = if idx > 0 {
            indicators[idx - 1].atr
        } else {
            ind.atr
        };
        let ref_volume = causal_reference_adv(candles, idx.saturating_sub(1));

        // STEP 1: Execute orders queued at bar `idx - 1` strictly at `candle.open` (T+1 Open!)
        if let Some(order) = pending_order.take() {
            match order {
                PendingOrder::ExitLong { reason, .. } => {
                    if let Some(pos) = open_pos.take() {
                        if !pos.is_short {
                            let exit_impact_bps = estimate_execution_friction_bps(
                                pos.quantity,
                                candle.open,
                                ref_volume,
                                prev_atr,
                                risk,
                            );
                            let fill_exit =
                                candle.open * (1.0 - (exit_impact_bps / 10_000.0).clamp(0.0, 0.05));
                            finalize_exit(
                                &mut cash,
                                &mut total_fees_usd,
                                &mut trades,
                                strategy_id,
                                pos,
                                candle.timestamp,
                                idx,
                                fill_exit,
                                fee_rate,
                                exit_impact_bps,
                                format!("{reason} (Filled T+1 Open)"),
                            );
                        } else {
                            open_pos = Some(pos);
                        }
                    }
                }
                PendingOrder::ExitShort { reason, .. } => {
                    if let Some(pos) = open_pos.take() {
                        if pos.is_short {
                            let exit_impact_bps = estimate_execution_friction_bps(
                                pos.quantity,
                                candle.open,
                                ref_volume,
                                prev_atr,
                                risk,
                            );
                            let fill_exit =
                                candle.open * (1.0 + (exit_impact_bps / 10_000.0).clamp(0.0, 0.05));
                            finalize_exit(
                                &mut cash,
                                &mut total_fees_usd,
                                &mut trades,
                                strategy_id,
                                pos,
                                candle.timestamp,
                                idx,
                                fill_exit,
                                fee_rate,
                                exit_impact_bps,
                                format!("{reason} (Short Cover T+1 Open)"),
                            );
                        } else {
                            open_pos = Some(pos);
                        }
                    }
                }
                PendingOrder::EnterLong {
                    signal_time,
                    signal_atr,
                    reason,
                    stop_atr_multiplier,
                    target_atr_multiplier,
                    trailing_stop,
                    ..
                } => {
                    if open_pos.is_none() && !circuit_breaker_triggered {
                        let (est_qty, _) = calculate_position_size_for_mode(
                            cash,
                            candle.open,
                            signal_atr,
                            stop_atr_multiplier,
                            bars_per_year,
                            &trades,
                            risk,
                        );
                        let entry_impact_bps = estimate_execution_friction_bps(
                            est_qty,
                            candle.open,
                            ref_volume,
                            Some(signal_atr),
                            risk,
                        );
                        let fill_entry =
                            candle.open * (1.0 + (entry_impact_bps / 10_000.0).clamp(0.0, 0.05));
                        let (qty, stop_loss) = calculate_position_size_for_mode(
                            cash,
                            fill_entry,
                            signal_atr,
                            stop_atr_multiplier,
                            bars_per_year,
                            &trades,
                            risk,
                        );
                        let notional = qty * fill_entry;
                        let entry_commission = notional * fee_rate;

                        if qty > 0.0 && notional + entry_commission <= cash && notional >= 10.0 {
                            cash -= notional + entry_commission;
                            total_fees_usd += entry_commission;
                            let take_profit =
                                target_atr_multiplier.map(|m| fill_entry + m * signal_atr);
                            open_pos = Some(OpenPosition {
                                signal_time,
                                entry_time: candle.timestamp,
                                entry_bar: idx,
                                entry_price: fill_entry,
                                quantity: qty,
                                stop_loss,
                                take_profit,
                                highest_price: fill_entry,
                                trailing_stop,
                                stop_atr_multiplier,
                                entry_commission,
                                entry_impact_bps,
                                entry_reason: reason,
                                is_short: false,
                            });
                        }
                    }
                }
                PendingOrder::EnterShort {
                    signal_time,
                    signal_atr,
                    reason,
                    stop_atr_multiplier,
                    target_atr_multiplier,
                    trailing_stop,
                    ..
                } => {
                    if open_pos.is_none() && !circuit_breaker_triggered {
                        let (est_qty, _) = calculate_position_size_for_mode(
                            cash,
                            candle.open,
                            signal_atr,
                            stop_atr_multiplier,
                            bars_per_year,
                            &trades,
                            risk,
                        );
                        let entry_impact_bps = estimate_execution_friction_bps(
                            est_qty,
                            candle.open,
                            ref_volume,
                            Some(signal_atr),
                            risk,
                        );
                        let fill_entry =
                            candle.open * (1.0 - (entry_impact_bps / 10_000.0).clamp(0.0, 0.05));
                        let (qty, _) = calculate_position_size_for_mode(
                            cash,
                            fill_entry,
                            signal_atr,
                            stop_atr_multiplier,
                            bars_per_year,
                            &trades,
                            risk,
                        );
                        let notional = qty * fill_entry;
                        let entry_commission = notional * fee_rate;
                        let stop_dist = (signal_atr * stop_atr_multiplier)
                            .max(fill_entry * 0.004)
                            .max(1e-9);
                        let stop_loss = fill_entry + stop_dist;

                        if qty > 0.0 && notional + entry_commission <= cash && notional >= 10.0 {
                            // 1x fully collateralized short: lock notional + commission from cash
                            cash -= notional + entry_commission;
                            total_fees_usd += entry_commission;
                            let take_profit = target_atr_multiplier
                                .map(|m| (fill_entry - m * signal_atr).max(fill_entry * 0.15));
                            open_pos = Some(OpenPosition {
                                signal_time,
                                entry_time: candle.timestamp,
                                entry_bar: idx,
                                entry_price: fill_entry,
                                quantity: qty,
                                stop_loss,
                                take_profit,
                                highest_price: fill_entry, // tracks lowest price for short trailing
                                trailing_stop,
                                stop_atr_multiplier,
                                entry_commission,
                                entry_impact_bps,
                                entry_reason: reason,
                                is_short: true,
                            });
                        }
                    }
                }
            }
        }

        // STEP 2: Intrabar protective Stop-Loss & Take-Profit with PESSIMISTIC tie-breaking
        if let Some(mut pos) = open_pos.take() {
            bars_in_market += 1;
            if pos.is_short && short_borrow_per_bar > 0.0 && pos.entry_bar < idx {
                let borrow_fee = pos.quantity * candle.close * short_borrow_per_bar;
                cash -= borrow_fee;
                total_fees_usd += borrow_fee;
                pos.entry_commission += borrow_fee;
            }
            let mut closed_info: Option<(f64, f64, String)> = None;
            let exit_impact_bps = estimate_execution_friction_bps(
                pos.quantity,
                candle.close,
                ref_volume,
                prev_atr,
                risk,
            );
            let slip_frac = (exit_impact_bps / 10_000.0).clamp(0.0, 0.05);

            if !pos.is_short {
                if pos.entry_bar < idx {
                    if let Some(tp) = pos.take_profit {
                        if candle.open >= tp {
                            let fill_exit = candle.open * (1.0 - (half_spread_bps / 10_000.0));
                            closed_info = Some((
                                fill_exit,
                                half_spread_bps,
                                format!("Gap-open above take-profit target @ {:.2}", tp),
                            ));
                        }
                    }
                }
                if closed_info.is_none() {
                    if candle.low <= pos.stop_loss {
                        let raw_exit = if pos.entry_bar < idx && candle.open < pos.stop_loss {
                            candle.open
                        } else {
                            pos.stop_loss
                        };
                        let fill_exit = raw_exit * (1.0 - slip_frac);
                        let label = if pos.trailing_stop && pos.stop_loss > pos.entry_price {
                            format!("Trailing ATR profit-lock stop hit @ {:.2}", pos.stop_loss)
                        } else {
                            format!("Protective ATR stop-loss hit @ {:.2}", pos.stop_loss)
                        };
                        closed_info = Some((fill_exit, exit_impact_bps, label));
                    } else if let Some(tp) = pos.take_profit {
                        if candle.high >= tp {
                            let fill_exit = tp * (1.0 - (half_spread_bps / 10_000.0));
                            closed_info = Some((
                                fill_exit,
                                half_spread_bps,
                                format!("Take-profit ATR target reached @ {:.2}", tp),
                            ));
                        }
                    }
                }
            } else {
                // Short position intrabar protection: stop-loss is ABOVE entry, take-profit is BELOW entry
                if pos.entry_bar < idx {
                    if let Some(tp) = pos.take_profit {
                        if candle.open <= tp {
                            let fill_exit = candle.open * (1.0 + (half_spread_bps / 10_000.0));
                            closed_info = Some((
                                fill_exit,
                                half_spread_bps,
                                format!("Short gap-open below take-profit target @ {:.2}", tp),
                            ));
                        }
                    }
                }
                if closed_info.is_none() {
                    if candle.high >= pos.stop_loss {
                        let raw_exit = if pos.entry_bar < idx && candle.open > pos.stop_loss {
                            candle.open
                        } else {
                            pos.stop_loss
                        };
                        let fill_exit = raw_exit * (1.0 + slip_frac);
                        let label = if pos.trailing_stop && pos.stop_loss < pos.entry_price {
                            format!("Short trailing ATR profit-lock stop @ {:.2}", pos.stop_loss)
                        } else {
                            format!("Short protective ATR stop-loss hit @ {:.2}", pos.stop_loss)
                        };
                        closed_info = Some((fill_exit, exit_impact_bps, label));
                    } else if let Some(tp) = pos.take_profit {
                        if candle.low <= tp {
                            let fill_exit = tp * (1.0 + (half_spread_bps / 10_000.0));
                            closed_info = Some((
                                fill_exit,
                                half_spread_bps,
                                format!("Short take-profit target reached @ {:.2}", tp),
                            ));
                        }
                    }
                }
            }

            if let Some((exit_price, impact_bps, exit_reason)) = closed_info {
                finalize_exit(
                    &mut cash,
                    &mut total_fees_usd,
                    &mut trades,
                    strategy_id,
                    pos,
                    candle.timestamp,
                    idx,
                    exit_price,
                    fee_rate,
                    impact_bps,
                    exit_reason,
                );
            } else {
                if !pos.is_short {
                    let observed_high = if pos.entry_bar == idx {
                        candle.close
                    } else {
                        candle.high
                    };
                    if observed_high > pos.highest_price {
                        pos.highest_price = observed_high;
                    }
                    if pos.trailing_stop {
                        if let Some(atr) = ind.atr {
                            let candidate_stop = pos.highest_price - pos.stop_atr_multiplier * atr;
                            if candidate_stop > pos.stop_loss {
                                pos.stop_loss = candidate_stop;
                            }
                        }
                    }
                } else {
                    let observed_low = if pos.entry_bar == idx {
                        candle.close
                    } else {
                        candle.low
                    };
                    if observed_low < pos.highest_price {
                        pos.highest_price = observed_low;
                    }
                    if pos.trailing_stop {
                        if let Some(atr) = ind.atr {
                            let candidate_stop = pos.highest_price + pos.stop_atr_multiplier * atr;
                            if candidate_stop < pos.stop_loss {
                                pos.stop_loss = candidate_stop;
                            }
                        }
                    }
                }
                open_pos = Some(pos);
            }
        }

        // STEP 3: Evaluate strategy signal at bar `idx` CLOSE -> Queue for `idx + 1` OPEN
        if idx + 1 < candles.len() {
            let allow_short = risk.trade_direction_mode == TradeDirectionMode::LongShort;
            if let Some(pos) = open_pos.as_ref().filter(|p| p.is_short) {
                // Short exit rule: trend recovers above slow EMA, RSI oversold bounce, or bull regime flip
                let ema_slow = ind.ema_slow.unwrap_or(candle.close);
                let rsi_v = ind.rsi.unwrap_or(50.0);
                if ind.regime == MarketRegime::TrendingBull
                    || candle.close > ema_slow
                    || rsi_v <= params.rsi_oversold
                {
                    let _ = pos;
                    pending_order = Some(PendingOrder::ExitShort {
                        signal_time: candle.timestamp,
                        reason: "Bear trend exhausted / macro recovery cover".to_string(),
                    });
                }
            } else {
                let signal = evaluate_signal(
                    strategy_id,
                    idx,
                    candles,
                    indicators,
                    params,
                    risk,
                    open_pos.as_ref(),
                );

                match signal {
                    SignalAction::ExitLong { reason } => {
                        if open_pos.is_some() {
                            pending_order = Some(PendingOrder::ExitLong {
                                signal_time: candle.timestamp,
                                reason,
                            });
                        }
                    }
                    SignalAction::EnterLong {
                        reason,
                        confidence,
                        stop_atr_multiplier,
                        target_atr_multiplier,
                        trailing_stop,
                    } => {
                        if open_pos.is_none() && !circuit_breaker_triggered {
                            if let Some(atr) = ind.atr {
                                pending_order = Some(PendingOrder::EnterLong {
                                    signal_time: candle.timestamp,
                                    signal_atr: atr,
                                    reason,
                                    confidence,
                                    stop_atr_multiplier,
                                    target_atr_multiplier,
                                    trailing_stop,
                                });
                            }
                        }
                    }
                    SignalAction::Hold => {
                        if allow_short && open_pos.is_none() && !circuit_breaker_triggered {
                            if let (Some(atr), Some(ef), Some(es), Some(rsi_v)) =
                                (ind.atr, ind.ema_fast, ind.ema_slow, ind.rsi)
                            {
                                if ind.regime == MarketRegime::TrendingBear
                                    && ef < es
                                    && candle.close < ef
                                    && rsi_v < 48.0
                                    && rsi_v > params.rsi_oversold + 4.0
                                {
                                    pending_order = Some(PendingOrder::EnterShort {
                                        signal_time: candle.timestamp,
                                        signal_atr: atr,
                                        reason: "Causal Bear-Regime Trend Short (EMA Fast < Slow)"
                                            .to_string(),
                                        confidence: 0.72,
                                        stop_atr_multiplier: risk.atr_stop_multiplier,
                                        target_atr_multiplier: risk.take_profit_atr_multiplier,
                                        trailing_stop: true,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }

        // STEP 4: Mark-to-market portfolio valuation & Max-Drawdown Circuit Breaker
        let mut position_value = open_pos
            .as_ref()
            .map(|p| {
                if p.is_short {
                    (p.quantity * p.entry_price + p.quantity * (p.entry_price - candle.close))
                        .max(0.0)
                } else {
                    p.quantity * candle.close
                }
            })
            .unwrap_or(0.0);
        let mut equity = cash + position_value;
        if equity > peak_equity {
            peak_equity = equity;
        }
        let mut drawdown_pct = if peak_equity > 0.0 {
            ((peak_equity - equity) / peak_equity) * 100.0
        } else {
            0.0
        };
        if drawdown_pct > max_drawdown_pct {
            max_drawdown_pct = drawdown_pct;
        }

        if drawdown_pct >= kill_switch_dd && !circuit_breaker_triggered {
            circuit_breaker_triggered = true;
            pending_order = None;
            if let Some(pos) = open_pos.take() {
                let impact_bps = estimate_execution_friction_bps(
                    pos.quantity,
                    candle.close,
                    ref_volume,
                    ind.atr,
                    risk,
                );
                let slip = (impact_bps / 10_000.0).clamp(0.0, 0.05);
                let fill_exit = if pos.is_short {
                    candle.close * (1.0 + slip)
                } else {
                    candle.close * (1.0 - slip)
                };
                finalize_exit(
                    &mut cash,
                    &mut total_fees_usd,
                    &mut trades,
                    strategy_id,
                    pos,
                    candle.timestamp,
                    idx,
                    fill_exit,
                    fee_rate,
                    impact_bps,
                    format!(
                        "Portfolio Max-DD Circuit Breaker triggered (-{:.1}% >= -{:.1}%)",
                        drawdown_pct, kill_switch_dd
                    ),
                );
                position_value = 0.0;
                equity = cash;
                drawdown_pct = if peak_equity > 0.0 {
                    ((peak_equity - equity) / peak_equity) * 100.0
                } else {
                    0.0
                };
                if drawdown_pct > max_drawdown_pct {
                    max_drawdown_pct = drawdown_pct;
                }
            }
        }

        // End-of-test mark-to-market liquidation so trade ledger reconciles cleanly with terminal equity
        if idx + 1 == candles.len() {
            if let Some(pos) = open_pos.take() {
                let impact_bps = estimate_execution_friction_bps(
                    pos.quantity,
                    candle.close,
                    ref_volume,
                    ind.atr,
                    risk,
                );
                let slip = (impact_bps / 10_000.0).clamp(0.0, 0.05);
                let fill_exit = if pos.is_short {
                    candle.close * (1.0 + slip)
                } else {
                    candle.close * (1.0 - slip)
                };
                finalize_exit(
                    &mut cash,
                    &mut total_fees_usd,
                    &mut trades,
                    strategy_id,
                    pos,
                    candle.timestamp,
                    idx,
                    fill_exit,
                    fee_rate,
                    impact_bps,
                    "End-of-test mark-to-market close".to_string(),
                );
                position_value = 0.0;
                equity = cash;
                drawdown_pct = if peak_equity > 0.0 {
                    ((peak_equity - equity) / peak_equity) * 100.0
                } else {
                    0.0
                };
                if drawdown_pct > max_drawdown_pct {
                    max_drawdown_pct = drawdown_pct;
                }
            }
        }

        let benchmark_equity = initial_capital * (candle.close / first_close);
        equity_curve.push(EquityPoint {
            timestamp: candle.timestamp,
            equity,
            benchmark_equity,
            drawdown_pct,
            position_value,
        });
    }

    (
        equity_curve,
        trades,
        max_drawdown_pct,
        bars_in_market,
        total_fees_usd,
        cash_interest_usd,
        circuit_breaker_triggered,
    )
}

#[allow(clippy::too_many_arguments)]
fn finalize_exit(
    cash: &mut f64,
    total_fees_usd: &mut f64,
    trades: &mut Vec<TradeRecord>,
    strategy_id: StrategyId,
    pos: OpenPosition,
    exit_time: i64,
    exit_bar: usize,
    exit_price: f64,
    fee_rate: f64,
    exit_impact_bps: f64,
    exit_reason: String,
) {
    let entry_notional = pos.quantity * pos.entry_price;
    let gross_proceeds = pos.quantity * exit_price;
    let exit_fee = gross_proceeds * fee_rate;
    let gross_pnl = if pos.is_short {
        entry_notional - gross_proceeds
    } else {
        gross_proceeds - entry_notional
    };
    if pos.is_short {
        *cash += entry_notional + gross_pnl - exit_fee;
    } else {
        *cash += gross_proceeds - exit_fee;
    }
    *total_fees_usd += exit_fee;

    let fees_paid = pos.entry_commission + exit_fee;
    let net_pnl = gross_pnl - fees_paid;
    let return_pct = if entry_notional > 0.0 {
        (net_pnl / entry_notional) * 100.0
    } else {
        0.0
    };

    trades.push(TradeRecord {
        id: trades.len() + 1,
        strategy: strategy_id.display_name().to_string(),
        signal_time: pos.signal_time,
        entry_time: pos.entry_time,
        exit_time,
        entry_price: pos.entry_price,
        exit_price,
        quantity: pos.quantity,
        notional: entry_notional,
        gross_pnl: round2(gross_pnl),
        fees_paid: round2(fees_paid),
        slippage_impact_bps: round2(0.5 * (pos.entry_impact_bps + exit_impact_bps)),
        net_pnl: round2(net_pnl),
        return_pct: round2(return_pct),
        bars_held: exit_bar.saturating_sub(pos.entry_bar).max(1),
        entry_reason: pos.entry_reason,
        exit_reason,
        is_short: pos.is_short,
    });
}

/// Infer accurate annualization factor (`252` trading days for equities vs `365.25` for 24/7 crypto).
pub fn infer_bars_per_year(symbol: &str, candles: &[Candle]) -> f64 {
    let sector = infer_sector_for_symbol(symbol);
    let trading_days = sector.trading_days_per_year();

    if candles.len() < 3 {
        return trading_days;
    }
    let mut deltas: Vec<i64> = candles
        .windows(2)
        .map(|w| (w[1].timestamp - w[0].timestamp).abs())
        .filter(|&d| d > 0)
        .collect();
    if deltas.is_empty() {
        return trading_days;
    }
    deltas.sort_unstable();
    let median_sec = deltas[deltas.len() / 2] as f64;
    let min_intraday_sec = deltas
        .iter()
        .copied()
        .find(|&d| d >= 60)
        .unwrap_or(deltas[0]) as f64;

    if min_intraday_sec < 43_200.0 && sector != AssetSector::CryptoSpot {
        // US session-anchored bars (e.g. 4h emits 2 bars/day = 504/yr even though half the deltas are overnight)
        let max_sec = *deltas.last().unwrap_or(&0) as f64;
        if max_sec >= 36_000.0 {
            let mut distinct_days = 1_usize;
            let mut prev_day = (candles[0].timestamp - 18_000).div_euclid(86_400);
            for c in candles.iter().skip(1) {
                let d = (c.timestamp - 18_000).div_euclid(86_400);
                if d != prev_day {
                    distinct_days += 1;
                    prev_day = d;
                }
            }
            if distinct_days >= 3 {
                let bars_per_session = (candles.len() as f64 / distinct_days as f64)
                    .round()
                    .clamp(1.0, 96.0);
                return (trading_days * bars_per_session).clamp(252.0, 105_120.0);
            }
        }
    }

    if median_sec >= 2_000_000.0 {
        12.0
    } else if median_sec >= 400_000.0 {
        52.0
    } else if median_sec >= 70_000.0 {
        trading_days
    } else {
        let bars_per_day = if sector == AssetSector::CryptoSpot {
            ((24.0 * 3600.0) / median_sec).clamp(1.0, 96.0)
        } else if (10_800.0..=21_600.0).contains(&median_sec) {
            ((6.5 * 3600.0) / median_sec).ceil().clamp(1.0, 8.0)
        } else {
            ((6.5 * 3600.0) / median_sec).clamp(1.0, 96.0)
        };
        (trading_days * bars_per_day).clamp(252.0, 105_120.0)
    }
}

#[allow(clippy::too_many_arguments)]
pub fn compute_performance_metrics(
    symbol: &str,
    initial_capital: f64,
    risk_free_rate_pct: f64,
    candles: &[Candle],
    equity_curve: &[EquityPoint],
    trades: &[TradeRecord],
    max_drawdown_pct: f64,
    bars_in_market: usize,
    total_fees_usd: f64,
    circuit_breaker_triggered: bool,
) -> PerformanceMetrics {
    let final_equity = equity_curve
        .last()
        .map(|e| e.equity)
        .unwrap_or(initial_capital);
    let final_bench = equity_curve
        .last()
        .map(|e| e.benchmark_equity)
        .unwrap_or(initial_capital);

    let total_return_pct = ((final_equity - initial_capital) / initial_capital) * 100.0;
    let benchmark_return_pct = ((final_bench - initial_capital) / initial_capital) * 100.0;
    let alpha_pct = total_return_pct - benchmark_return_pct;

    let bars_per_year = infer_bars_per_year(symbol, candles);
    let n_bars = equity_curve.len().max(1) as f64;
    let n_intervals = equity_curve.len().saturating_sub(1).max(1) as f64;
    let years = (n_intervals / bars_per_year).max(1.0 / 52.0);
    let cagr_pct = if final_equity > 0.0 && initial_capital > 0.0 {
        let raw_cagr = ((final_equity / initial_capital.max(1.0)).powf(1.0 / years) - 1.0) * 100.0;
        if raw_cagr.is_finite() {
            raw_cagr.clamp(-99.99, 9_999.99)
        } else {
            total_return_pct.clamp(-99.99, 9_999.99)
        }
    } else {
        -100.0
    };

    // Drawdown duration & Ulcer Index
    let mut cur_dd_dur = 0_usize;
    let mut max_dd_dur = 0_usize;
    let mut dd_sq_sum = 0.0_f64;
    for pt in equity_curve {
        dd_sq_sum += pt.drawdown_pct * pt.drawdown_pct;
        if pt.drawdown_pct > 0.01 {
            cur_dd_dur += 1;
            if cur_dd_dur > max_dd_dur {
                max_dd_dur = cur_dd_dur;
            }
        } else {
            cur_dd_dur = 0;
        }
    }
    let ulcer_index = (dd_sq_sum / n_bars).sqrt();

    let mut strat_rets = Vec::with_capacity(equity_curve.len());
    let mut bench_rets = Vec::with_capacity(equity_curve.len());
    for i in 1..equity_curve.len() {
        let p_eq = equity_curve[i - 1].equity.max(1e-9);
        let p_bm = equity_curve[i - 1].benchmark_equity.max(1e-9);
        strat_rets.push((equity_curve[i].equity - p_eq) / p_eq);
        bench_rets.push((equity_curve[i].benchmark_equity - p_bm) / p_bm);
    }

    let rf_per_bar = (risk_free_rate_pct / 100.0) / bars_per_year;

    let (
        ann_vol_pct,
        sharpe_ratio,
        psr_pct,
        dsr_pct,
        sortino_ratio,
        omega_ratio,
        tail_ratio,
        beta,
        info_ratio,
        var_95_pct,
        cvar_95_pct,
        skewness,
        excess_kurtosis,
    ) = if strat_rets.len() >= 8 {
        let m = strat_rets.len() as f64;
        let denom = (m - 1.0).max(1.0);
        let mean_r = strat_rets.iter().sum::<f64>() / m;
        let mean_b = bench_rets.iter().sum::<f64>() / m;

        let var = strat_rets.iter().map(|r| (r - mean_r).powi(2)).sum::<f64>() / denom;
        let std = var.sqrt();
        let ann_vol = std * bars_per_year.sqrt() * 100.0;

        let mut upside_sum = 0.0_f64;
        let mut downside_sum = 0.0_f64;
        let downside_var = strat_rets
            .iter()
            .map(|&r| {
                let diff = r - rf_per_bar;
                if diff >= 0.0 {
                    upside_sum += diff;
                    0.0
                } else {
                    downside_sum += -diff;
                    diff * diff
                }
            })
            .sum::<f64>()
            / m;
        let downside_std = downside_var.sqrt();
        let omega = if downside_sum > 1e-12 {
            (upside_sum / downside_sum).clamp(0.0, 9.99)
        } else if upside_sum > 0.0 {
            9.99
        } else {
            1.0
        };

        let non_ann_sr = if std > 1e-12 {
            (mean_r - rf_per_bar) / std
        } else {
            0.0
        };
        let sharpe = non_ann_sr * bars_per_year.sqrt();
        let sortino = if downside_std > 1e-12 {
            ((mean_r - rf_per_bar) / downside_std) * bars_per_year.sqrt()
        } else if mean_r > rf_per_bar {
            sharpe * 1.4
        } else {
            0.0
        };

        // Skewness & Excess Kurtosis
        let (skew, kurt) = if std > 1e-12 {
            let m3 = strat_rets
                .iter()
                .map(|r| ((r - mean_r) / std).powi(3))
                .sum::<f64>()
                / m;
            let m4 = strat_rets
                .iter()
                .map(|r| ((r - mean_r) / std).powi(4))
                .sum::<f64>()
                / m;
            (m3, m4 - 3.0)
        } else {
            (0.0, 0.0)
        };

        let (psr, dsr) = compute_psr_and_dsr(
            non_ann_sr,
            strat_rets.len(),
            skew,
            kurt,
            StrategyId::all().len(),
        );

        // Beta & Information Ratio vs Asset Buy & Hold
        let bench_var = bench_rets.iter().map(|b| (b - mean_b).powi(2)).sum::<f64>() / denom;
        let cov = strat_rets
            .iter()
            .zip(bench_rets.iter())
            .map(|(r, b)| (r - mean_r) * (b - mean_b))
            .sum::<f64>()
            / denom;
        let beta_val = if bench_var > 1e-12 {
            cov / bench_var
        } else {
            0.0
        };

        let active_rets: Vec<f64> = strat_rets
            .iter()
            .zip(bench_rets.iter())
            .map(|(r, b)| r - b)
            .collect();
        let mean_active = active_rets.iter().sum::<f64>() / m;
        let tracking_err = (active_rets
            .iter()
            .map(|a| (a - mean_active).powi(2))
            .sum::<f64>()
            / denom)
            .sqrt();
        let ir = if tracking_err > 1e-12 {
            (mean_active / tracking_err) * bars_per_year.sqrt()
        } else {
            0.0
        };

        // Historical 95% VaR, CVaR (Expected Shortfall) & Tail Ratio (|P95| / |P5|)
        let mut sorted_r = strat_rets.clone();
        sorted_r.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let q05 = percentile_sorted(&sorted_r, 0.05);
        let q95 = percentile_sorted(&sorted_r, 0.95);
        let tail_count = ((sorted_r.len() as f64) * 0.05).ceil() as usize;
        let tail_slice = &sorted_r[..tail_count.max(1).min(sorted_r.len())];
        let cvar = tail_slice.iter().sum::<f64>() / tail_slice.len() as f64;
        let tail_rat = if q05.abs() > 1e-9 {
            (q95.abs() / q05.abs()).clamp(0.0, 9.99)
        } else if q95 > 1e-9 {
            9.99
        } else {
            1.0
        };

        (
            ann_vol,
            sharpe,
            psr,
            dsr,
            sortino,
            omega,
            tail_rat,
            beta_val,
            ir,
            (q05 * 100.0).min(0.0),
            (cvar * 100.0).min(0.0),
            skew,
            kurt,
        )
    } else {
        (
            0.0, 0.0, 50.0, 50.0, 0.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
        )
    };

    let calmar_ratio = if max_drawdown_pct > 0.05 {
        cagr_pct / max_drawdown_pct
    } else {
        0.0
    };
    let martin_ratio = if ulcer_index > 0.05 {
        (cagr_pct - risk_free_rate_pct) / ulcer_index
    } else {
        0.0
    };

    let closes_only: Vec<f64> = candles.iter().map(|c| c.close).collect();
    let hurst_exponent = estimate_hurst_exponent(&closes_only);
    let half_life_bars = estimate_ou_half_life(&closes_only);

    let total_trades = trades.len();
    let wins: Vec<&TradeRecord> = trades.iter().filter(|t| t.net_pnl > 0.0).collect();
    let losses: Vec<&TradeRecord> = trades.iter().filter(|t| t.net_pnl <= 0.0).collect();

    let win_rate_pct = if total_trades > 0 {
        (wins.len() as f64 / total_trades as f64) * 100.0
    } else {
        0.0
    };
    let gross_profit: f64 = wins.iter().map(|t| t.net_pnl).sum();
    let gross_loss_abs: f64 = losses.iter().map(|t| t.net_pnl.abs()).sum();
    let profit_factor = if gross_loss_abs > 1e-9 {
        gross_profit / gross_loss_abs
    } else if gross_profit > 0.0 {
        9.99
    } else {
        0.0
    };

    let expectancy_usd = if total_trades > 0 {
        trades.iter().map(|t| t.net_pnl).sum::<f64>() / total_trades as f64
    } else {
        0.0
    };
    let avg_win_pct = if !wins.is_empty() {
        wins.iter().map(|t| t.return_pct).sum::<f64>() / wins.len() as f64
    } else {
        0.0
    };
    let avg_loss_pct = if !losses.is_empty() {
        losses.iter().map(|t| t.return_pct).sum::<f64>() / losses.len() as f64
    } else {
        0.0
    };
    let avg_impact_bps = if total_trades > 0 {
        trades.iter().map(|t| t.slippage_impact_bps).sum::<f64>() / total_trades as f64
    } else {
        0.0
    };
    let exposure_pct = if !candles.is_empty() {
        (bars_in_market as f64 / candles.len() as f64) * 100.0
    } else {
        0.0
    };

    let kelly_fraction_pct = if total_trades >= 3 && avg_loss_pct.abs() > 1e-6 && avg_win_pct > 0.0
    {
        let p_w = win_rate_pct / 100.0;
        let b_payoff = (avg_win_pct / avg_loss_pct.abs()).clamp(0.1, 10.0);
        ((p_w - (1.0 - p_w) / b_payoff) * 100.0).clamp(-100.0, 100.0)
    } else {
        0.0
    };

    PerformanceMetrics {
        total_return_pct: round2(total_return_pct),
        benchmark_return_pct: round2(benchmark_return_pct),
        alpha_pct: round2(alpha_pct),
        beta: round2(beta),
        information_ratio: round2(info_ratio),
        cagr_pct: round2(cagr_pct),
        annualized_volatility_pct: round2(ann_vol_pct),
        sharpe_ratio: round2(sharpe_ratio),
        probabilistic_sharpe_pct: psr_pct,
        deflated_sharpe_pct: dsr_pct,
        sortino_ratio: round2(sortino_ratio),
        calmar_ratio: round2(calmar_ratio),
        omega_ratio: round2(omega_ratio),
        martin_ratio: round2(martin_ratio),
        tail_ratio: round2(tail_ratio),
        hurst_exponent: round2(hurst_exponent),
        half_life_bars: round2(half_life_bars),
        kelly_fraction_pct: round2(kelly_fraction_pct),
        max_drawdown_pct: round2(max_drawdown_pct),
        max_drawdown_duration_bars: max_dd_dur,
        ulcer_index: round2(ulcer_index),
        var_95_pct: round2(var_95_pct),
        cvar_95_pct: round2(cvar_95_pct),
        return_skewness: round2(skewness),
        excess_kurtosis: round2(excess_kurtosis),
        win_rate_pct: round2(win_rate_pct),
        profit_factor: round2(profit_factor),
        expectancy_usd: round2(expectancy_usd),
        avg_win_pct: round2(avg_win_pct),
        avg_loss_pct: round2(avg_loss_pct),
        total_trades,
        exposure_pct: round2(exposure_pct),
        final_equity: round2(final_equity),
        cash_interest_usd: 0.0,
        total_fees_usd: round2(total_fees_usd),
        avg_impact_bps: round2(avg_impact_bps),
        circuit_breaker_triggered,
    }
}

pub fn compare_all_strategies(
    symbol: &str,
    timeframe: &str,
    data_source: &str,
    candles: &[Candle],
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> StrategyComparisonResult {
    let indicators = build_indicators(candles, params, risk);
    let catalog = strategy_catalog();
    let (instrument_name, _, _) = lookup_instrument_meta(symbol);
    let mut entries = Vec::new();
    let mut benchmark_return_pct = 0.0;

    for &strat_id in StrategyId::all() {
        let res = run_backtest_with_indicators(
            symbol,
            timeframe,
            data_source,
            candles,
            &indicators,
            strat_id,
            params,
            risk,
            false,
        );
        benchmark_return_pct = res.metrics.benchmark_return_pct;
        let category = catalog
            .iter()
            .find(|m| m.id == strat_id)
            .map(|m| m.category.to_string())
            .unwrap_or_default();

        entries.push(StrategyComparisonEntry {
            strategy_id: strat_id,
            strategy_name: res.strategy_name,
            category,
            metrics: res.metrics,
            oos_sharpe: res.walk_forward.out_of_sample_metrics.sharpe_ratio,
            oos_return_pct: res.walk_forward.out_of_sample_metrics.total_return_pct,
            equity_curve: res.equity_curve,
        });
    }

    entries.sort_by(|a, b| {
        b.metrics
            .sharpe_ratio
            .partial_cmp(&a.metrics.sharpe_ratio)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    StrategyComparisonResult {
        symbol: symbol.to_uppercase(),
        instrument_name,
        timeframe: timeframe.to_string(),
        data_source: data_source.to_string(),
        benchmark_return_pct,
        entries,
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

    fn synthetic_spaced_candles(step_sec: i64, n: usize) -> Vec<Candle> {
        (0..n)
            .map(|i| Candle {
                timestamp: 1_700_000_000 + (i as i64) * step_sec,
                open: 100.0,
                high: 101.0,
                low: 99.0,
                close: 100.5,
                volume: 10_000.0,
            })
            .collect()
    }

    #[test]
    fn test_infer_bars_per_year_supports_weekly_monthly_daily_and_intraday() {
        assert!(
            (infer_bars_per_year("AAPL", &synthetic_spaced_candles(86_400, 30)) - 252.0).abs()
                < 1e-6
        );
        assert!(
            (infer_bars_per_year("BTC-USD", &synthetic_spaced_candles(86_400, 30)) - 365.25).abs()
                < 1e-6
        );
        assert!(
            (infer_bars_per_year("AAPL", &synthetic_spaced_candles(604_800, 30)) - 52.0).abs()
                < 1e-6
        );
        assert!(
            (infer_bars_per_year("BTC-USD", &synthetic_spaced_candles(604_800, 30)) - 52.0).abs()
                < 1e-6
        );
        assert!(
            (infer_bars_per_year("AAPL", &synthetic_spaced_candles(2_629_746, 30)) - 12.0).abs()
                < 1e-6
        );
        let eq_1h = infer_bars_per_year("AAPL", &synthetic_spaced_candles(3_600, 30));
        assert!(eq_1h > 252.0 && eq_1h < 2_000.0);
    }

    #[test]
    fn test_end_of_test_close_reconciles_trade_ledger_with_final_equity() {
        let bars = generate_stress_scenario_candles("STRESS-REGIME", "1d", 260, 77, 1_750_000_000);
        let risk = ExecutionRiskConfig {
            risk_free_rate_pct: 0.0,
            max_drawdown_circuit_breaker_pct: 90.0,
            ..Default::default()
        };
        let bt = run_backtest(
            "SYNTH_EQUITY",
            "1d",
            "UnitTest",
            &bars,
            StrategyId::DonchianTurtle,
            &StrategyParameters::default(),
            &risk,
        );
        assert_eq!(
            bt.equity_curve
                .last()
                .map(|p| p.position_value)
                .unwrap_or(1.0),
            0.0
        );
        let realized: f64 = bt.trades.iter().map(|t| t.net_pnl).sum();
        let expected = risk.initial_capital + realized;
        let tol = 0.05 * (bt.trades.len().max(1) as f64);
        assert!((bt.metrics.final_equity - expected).abs() <= tol);
    }

    #[test]
    fn test_position_sizing_rejects_non_finite_inputs() {
        let risk = ExecutionRiskConfig::default();
        assert_eq!(
            calculate_position_size_for_mode(100_000.0, 100.0, f64::NAN, 2.5, 252.0, &[], &risk),
            (0.0, 0.0)
        );
        assert_eq!(
            calculate_position_size_for_mode(f64::INFINITY, 100.0, 2.0, 2.5, 252.0, &[], &risk),
            (0.0, 0.0)
        );
    }
}
