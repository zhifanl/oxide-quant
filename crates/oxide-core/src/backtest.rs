use crate::analytics::{compute_walk_forward, run_monte_carlo_bootstrap};
use crate::domain::{
    BacktestResult, Candle, EquityPoint, IndicatorPoint, OpenPosition, PerformanceMetrics,
    RiskConfig, SignalAction, StrategyComparisonEntry, StrategyComparisonResult, StrategyId,
    StrategyParams, TradeRecord,
};
use crate::indicators::build_indicators;
use crate::strategies::{evaluate_signal, strategy_catalog};

/// Size a position using Turtle / Volatility-Targeted ATR Risk Parity:
/// `units = min( (equity * risk_pct) / (ATR * stop_mult) , (equity * max_pos_pct) / fill_price )`
pub fn calculate_atr_position_size(
    equity: f64,
    fill_price: f64,
    atr: f64,
    stop_atr_mult: f64,
    risk: &RiskConfig,
) -> (f64, f64) {
    let stop_distance = (atr * stop_atr_mult).max(fill_price * 0.004);
    let stop_loss = (fill_price - stop_distance).max(fill_price * 0.05);
    let risk_dollars = equity * (risk.risk_per_trade_pct / 100.0).clamp(0.001, 0.25);
    let risk_units = risk_dollars / stop_distance;

    let fee_rate = risk.fee_bps / 10_000.0;
    let max_notional =
        equity * (risk.max_position_pct / 100.0).clamp(0.05, 0.99) / (1.0 + fee_rate);
    let cap_units = max_notional / fill_price.max(1e-9);

    let units = risk_units.min(cap_units).max(0.0);
    (units, stop_loss)
}

pub fn run_backtest(
    symbol: &str,
    timeframe: &str,
    data_source: &str,
    candles: &[Candle],
    strategy_id: StrategyId,
    params: &StrategyParams,
    risk: &RiskConfig,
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
    params: &StrategyParams,
    risk: &RiskConfig,
) -> BacktestResult {
    let initial_capital = risk.initial_capital.max(100.0);
    let mut cash = initial_capital;
    let mut open_pos: Option<OpenPosition> = None;
    let mut trades: Vec<TradeRecord> = Vec::new();
    let mut equity_curve: Vec<EquityPoint> = Vec::with_capacity(candles.len());
    let mut peak_equity = initial_capital;
    let mut max_drawdown_pct = 0.0_f64;
    let mut bars_in_market = 0_usize;
    let mut total_fees_usd = 0.0_f64;
    let mut circuit_breaker_triggered = false;

    let fee_rate = (risk.fee_bps / 10_000.0).max(0.0);
    let slip_rate = (risk.slippage_bps / 10_000.0).max(0.0);
    let kill_switch_dd = risk.max_drawdown_circuit_breaker_pct.clamp(5.0, 95.0);

    let first_close = candles.first().map(|c| c.close.max(1e-9)).unwrap_or(1.0);

    for (idx, candle) in candles.iter().enumerate() {
        let ind = &indicators[idx];

        // 1. Intrabar protective Stop-Loss & Take-Profit checks + ratcheting ATR stop
        if let Some(mut pos) = open_pos.take() {
            bars_in_market += 1;
            let mut closed_info: Option<(f64, String)> = None;

            if candle.low <= pos.stop_loss {
                let raw_exit = pos.stop_loss.min(candle.open);
                let fill_exit = raw_exit * (1.0 - slip_rate);
                let label = if pos.trailing_stop && pos.stop_loss > pos.entry_price {
                    format!("Trailing ATR profit-lock stop hit @ {:.2}", pos.stop_loss)
                } else {
                    format!("Protective ATR stop-loss hit @ {:.2}", pos.stop_loss)
                };
                closed_info = Some((fill_exit, label));
            } else if let Some(tp) = pos.take_profit {
                if candle.high >= tp {
                    let raw_exit = tp.max(candle.open);
                    let fill_exit = raw_exit * (1.0 - slip_rate);
                    closed_info = Some((
                        fill_exit,
                        format!("Take-profit ATR target reached @ {:.2}", tp),
                    ));
                }
            }

            if let Some((exit_price, exit_reason)) = closed_info {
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
                    exit_reason,
                );
            } else {
                if candle.high > pos.highest_price {
                    pos.highest_price = candle.high;
                }
                if pos.trailing_stop {
                    if let Some(atr) = ind.atr {
                        let candidate_stop = pos.highest_price - pos.stop_atr_mult * atr;
                        if candidate_stop > pos.stop_loss {
                            pos.stop_loss = candidate_stop;
                        }
                    }
                }
                open_pos = Some(pos);
            }
        }

        // 2. Strategy signal evaluation at bar close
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
                if let Some(pos) = open_pos.take() {
                    let fill_exit = candle.close * (1.0 - slip_rate);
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
                        reason,
                    );
                }
            }
            SignalAction::EnterLong {
                reason,
                stop_atr_mult,
                target_atr_mult,
                trailing_stop,
                ..
            } => {
                if open_pos.is_none() && idx + 1 < candles.len() && !circuit_breaker_triggered {
                    if let Some(atr) = ind.atr {
                        let fill_entry = candle.close * (1.0 + slip_rate);
                        let (qty, stop_loss) =
                            calculate_atr_position_size(cash, fill_entry, atr, stop_atr_mult, risk);
                        let notional = qty * fill_entry;
                        let entry_fee = notional * fee_rate;

                        if qty > 0.0 && notional + entry_fee <= cash && notional >= 10.0 {
                            cash -= notional + entry_fee;
                            total_fees_usd += entry_fee;
                            let take_profit = target_atr_mult.map(|m| fill_entry + m * atr);
                            open_pos = Some(OpenPosition {
                                entry_time: candle.timestamp,
                                entry_bar: idx,
                                entry_price: fill_entry,
                                quantity: qty,
                                stop_loss,
                                take_profit,
                                highest_price: candle.high.max(fill_entry),
                                trailing_stop,
                                stop_atr_mult,
                                entry_fee,
                                entry_reason: reason,
                            });
                        }
                    }
                }
            }
            SignalAction::Hold => {}
        }

        // 3. Mark-to-market portfolio snapshot & circuit breaker evaluation
        let mut position_value = open_pos
            .as_ref()
            .map(|p| p.quantity * candle.close)
            .unwrap_or(0.0);
        let mut equity = cash + position_value;
        if equity > peak_equity {
            peak_equity = equity;
        }
        let drawdown_pct = if peak_equity > 0.0 {
            ((peak_equity - equity) / peak_equity) * 100.0
        } else {
            0.0
        };
        if drawdown_pct > max_drawdown_pct {
            max_drawdown_pct = drawdown_pct;
        }

        if drawdown_pct >= kill_switch_dd && !circuit_breaker_triggered {
            circuit_breaker_triggered = true;
            if let Some(pos) = open_pos.take() {
                let fill_exit = candle.close * (1.0 - slip_rate);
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
                    format!(
                        "Portfolio Max-DD Circuit Breaker triggered (-{:.1}% >= -{:.1}%)",
                        drawdown_pct, kill_switch_dd
                    ),
                );
                position_value = 0.0;
                equity = cash;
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

    let metrics = compute_performance_metrics(
        initial_capital,
        candles,
        &equity_curve,
        &trades,
        max_drawdown_pct,
        bars_in_market,
        total_fees_usd,
        circuit_breaker_triggered,
    );

    let walk_forward = compute_walk_forward(initial_capital, candles, &equity_curve, &trades);
    let monte_carlo = run_monte_carlo_bootstrap(initial_capital, &trades, 250);

    BacktestResult {
        symbol: symbol.to_string(),
        timeframe: timeframe.to_string(),
        data_source: data_source.to_string(),
        strategy_id,
        strategy_name: strategy_id.display_name().to_string(),
        metrics,
        walk_forward,
        monte_carlo,
        candles: candles.to_vec(),
        indicators: indicators.to_vec(),
        equity_curve,
        trades,
    }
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
    exit_reason: String,
) {
    let gross_proceeds = pos.quantity * exit_price;
    let exit_fee = gross_proceeds * fee_rate;
    *cash += gross_proceeds - exit_fee;
    *total_fees_usd += exit_fee;

    let entry_notional = pos.quantity * pos.entry_price;
    let gross_pnl = gross_proceeds - entry_notional;
    let fees_paid = pos.entry_fee + exit_fee;
    let net_pnl = gross_pnl - fees_paid;
    let return_pct = if entry_notional > 0.0 {
        (net_pnl / entry_notional) * 100.0
    } else {
        0.0
    };

    trades.push(TradeRecord {
        id: trades.len() + 1,
        strategy: strategy_id.display_name().to_string(),
        entry_time: pos.entry_time,
        exit_time,
        entry_price: pos.entry_price,
        exit_price,
        quantity: pos.quantity,
        notional: entry_notional,
        gross_pnl,
        fees_paid,
        net_pnl,
        return_pct,
        bars_held: exit_bar.saturating_sub(pos.entry_bar).max(1),
        entry_reason: pos.entry_reason,
        exit_reason,
    });
}

#[allow(clippy::too_many_arguments)]
pub fn compute_performance_metrics(
    initial_capital: f64,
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

    let bar_seconds = if candles.len() >= 3 {
        (candles[2].timestamp - candles[1].timestamp).abs().max(60) as f64
    } else {
        3600.0
    };
    let bars_per_year = (365.25 * 86_400.0 / bar_seconds).clamp(252.0, 525_600.0);

    let n_bars = equity_curve.len().max(1) as f64;
    let years = (n_bars / bars_per_year).max(1.0 / 365.25);
    let cagr_pct = if final_equity > 0.0 {
        ((final_equity / initial_capital).powf(1.0 / years) - 1.0) * 100.0
    } else {
        -100.0
    };

    let mut bar_returns = Vec::with_capacity(equity_curve.len());
    for i in 1..equity_curve.len() {
        let prev = equity_curve[i - 1].equity.max(1e-9);
        bar_returns.push((equity_curve[i].equity - prev) / prev);
    }

    let (sharpe_ratio, sortino_ratio) = if bar_returns.len() >= 5 {
        let mean_ret = bar_returns.iter().sum::<f64>() / bar_returns.len() as f64;
        let var = bar_returns
            .iter()
            .map(|r| {
                let d = r - mean_ret;
                d * d
            })
            .sum::<f64>()
            / bar_returns.len() as f64;
        let std = var.sqrt();

        let downside_var = bar_returns
            .iter()
            .map(|r| if *r < 0.0 { r * r } else { 0.0 })
            .sum::<f64>()
            / bar_returns.len() as f64;
        let downside_std = downside_var.sqrt();

        let sharpe = if std > 1e-12 {
            (mean_ret / std) * bars_per_year.sqrt()
        } else {
            0.0
        };
        let sortino = if downside_std > 1e-12 {
            (mean_ret / downside_std) * bars_per_year.sqrt()
        } else if mean_ret > 0.0 {
            sharpe * 1.4
        } else {
            0.0
        };
        (sharpe, sortino)
    } else {
        (0.0, 0.0)
    };

    let calmar_ratio = if max_drawdown_pct > 0.05 {
        cagr_pct / max_drawdown_pct
    } else {
        0.0
    };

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

    let exposure_pct = if !candles.is_empty() {
        (bars_in_market as f64 / candles.len() as f64) * 100.0
    } else {
        0.0
    };

    PerformanceMetrics {
        total_return_pct: round2(total_return_pct),
        benchmark_return_pct: round2(benchmark_return_pct),
        alpha_pct: round2(alpha_pct),
        cagr_pct: round2(cagr_pct),
        sharpe_ratio: round2(sharpe_ratio),
        sortino_ratio: round2(sortino_ratio),
        calmar_ratio: round2(calmar_ratio),
        max_drawdown_pct: round2(max_drawdown_pct),
        win_rate_pct: round2(win_rate_pct),
        profit_factor: round2(profit_factor),
        expectancy_usd: round2(expectancy_usd),
        avg_win_pct: round2(avg_win_pct),
        avg_loss_pct: round2(avg_loss_pct),
        total_trades,
        exposure_pct: round2(exposure_pct),
        final_equity: round2(final_equity),
        total_fees_usd: round2(total_fees_usd),
        circuit_breaker_triggered,
    }
}

pub fn compare_all_strategies(
    symbol: &str,
    timeframe: &str,
    data_source: &str,
    candles: &[Candle],
    params: &StrategyParams,
    risk: &RiskConfig,
) -> StrategyComparisonResult {
    let indicators = build_indicators(candles, params, risk);
    let catalog = strategy_catalog();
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
        symbol: symbol.to_string(),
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
    use crate::synthetic::generate_synthetic_candles;

    #[test]
    fn test_all_five_strategies_and_validation_engines() {
        let candles = generate_synthetic_candles("QUANT-MULTI", "1h", 420, 42, 1_765_000_000);
        let params = StrategyParams::default();
        let risk = RiskConfig::default();

        let comparison = compare_all_strategies(
            "QUANT-MULTI",
            "1h",
            "Markov Multi-Regime",
            &candles,
            &params,
            &risk,
        );
        assert_eq!(comparison.entries.len(), 5);

        let bt = run_backtest(
            "QUANT-MULTI",
            "1h",
            "Markov Multi-Regime",
            &candles,
            StrategyId::RegimeEnsemble,
            &params,
            &risk,
        );
        assert!(bt.metrics.final_equity > 0.0);
        assert_eq!(bt.monte_carlo.simulations, 250);
        assert!(bt.walk_forward.split_index > 200);
    }
}
