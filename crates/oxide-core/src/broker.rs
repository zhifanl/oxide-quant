use crate::backtest::{
    calculate_position_size_for_mode, estimate_execution_friction_bps, infer_bars_per_year,
};
use crate::indicators::build_indicators;
use crate::prng::DeterministicRng;
use crate::strategies::evaluate_signal;
use crate::stress_scenarios::{step_rehearsal_tick, timeframe_to_seconds};
use crate::types::{
    Candle, EquityPoint, ExecutionRiskConfig, IndicatorPoint, LiveFeedMode, MarketRegime,
    OpenPosition, PendingOrder, SignalAction, StrategyId, StrategyParameters, TradeRecord,
};
use serde::Serialize;
use std::collections::VecDeque;

#[derive(Debug, Clone, Serialize)]
pub struct BotActivityLog {
    pub timestamp: i64,
    pub level: &'static str,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LiveBotSnapshot {
    pub running: bool,
    pub feed_mode: LiveFeedMode,
    pub speed_multiplier: u32,
    pub symbol: String,
    pub timeframe: String,
    pub data_source: String,
    pub strategy_id: StrategyId,
    pub strategy_name: String,
    pub cash: f64,
    pub equity: f64,
    pub initial_capital: f64,
    pub total_return_pct: f64,
    pub unrealized_pnl: f64,
    pub unrealized_pnl_pct: f64,
    pub realized_pnl: f64,
    pub max_drawdown_pct: f64,
    pub win_rate_pct: f64,
    pub last_price: f64,
    pub current_regime: MarketRegime,
    pub current_regime_label: String,
    pub ticks_processed: u64,
    pub has_pending_order: bool,
    pub open_position: Option<OpenPosition>,
    pub latest_indicator: Option<IndicatorPoint>,
    pub candles: Vec<Candle>,
    pub indicators: Vec<IndicatorPoint>,
    pub equity_curve: Vec<EquityPoint>,
    pub trades: Vec<TradeRecord>,
    pub logs: Vec<BotActivityLog>,
}

/// Platform-agnostic stateful Paper-Trading Broker shared identically by
/// `oxide-server` (Tokio multi-threaded server) and `oxide-wasm` (Browser WebAssembly).
pub struct PaperBroker {
    pub running: bool,
    pub feed_mode: LiveFeedMode,
    pub speed_multiplier: u32,
    pub symbol: String,
    pub timeframe: String,
    pub data_source: String,
    pub strategy_id: StrategyId,
    pub params: StrategyParameters,
    pub risk: ExecutionRiskConfig,
    pub cash: f64,
    pub peak_equity: f64,
    pub max_drawdown_pct: f64,
    pub benchmark_base_price: f64,
    pub pending_order: Option<PendingOrder>,
    pub open_position: Option<OpenPosition>,
    pub candles: Vec<Candle>,
    pub indicators: Vec<IndicatorPoint>,
    pub equity_curve: Vec<EquityPoint>,
    pub trades: Vec<TradeRecord>,
    pub logs: VecDeque<BotActivityLog>,
    pub ticks_processed: u64,
    pub subticks_in_bar: u32,
    pub rng: DeterministicRng,
}

impl PaperBroker {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        symbol: String,
        timeframe: String,
        data_source: String,
        candles: Vec<Candle>,
        strategy_id: StrategyId,
        params: StrategyParameters,
        risk: ExecutionRiskConfig,
        seed: u64,
    ) -> Self {
        let indicators = build_indicators(&candles, &params, &risk);
        let base_price = candles.last().map(|c| c.close).unwrap_or(100.0);
        let now_ts = candles.last().map(|c| c.timestamp).unwrap_or(1_765_000_000);

        let mut logs = VecDeque::with_capacity(60);
        logs.push_front(BotActivityLog {
            timestamp: now_ts,
            level: "info",
            message: format!(
                "Paper broker armed on {} ({}) with ${:.0} capital via {}",
                symbol, timeframe, risk.initial_capital, data_source
            ),
        });

        let equity_curve = vec![EquityPoint {
            timestamp: now_ts,
            equity: risk.initial_capital,
            benchmark_equity: risk.initial_capital,
            drawdown_pct: 0.0,
            position_value: 0.0,
        }];

        Self {
            running: false,
            feed_mode: LiveFeedMode::SimulatedTicks,
            speed_multiplier: 4,
            symbol,
            timeframe,
            data_source,
            strategy_id,
            params,
            cash: risk.initial_capital,
            peak_equity: risk.initial_capital,
            max_drawdown_pct: 0.0,
            benchmark_base_price: base_price,
            pending_order: None,
            open_position: None,
            candles,
            indicators,
            equity_curve,
            trades: Vec::new(),
            logs,
            ticks_processed: 0,
            subticks_in_bar: 0,
            risk,
            rng: DeterministicRng::from_seed(seed),
        }
    }

    pub fn restore_cloud_account(
        &mut self,
        cash: f64,
        open_position: Option<OpenPosition>,
        trades: Vec<TradeRecord>,
    ) {
        if cash.is_finite() && cash >= 0.0 {
            self.cash = cash;
        }
        self.open_position = open_position;
        self.trades = trades;
        let last_px = self.candles.last().map(|c| c.close).unwrap_or(100.0);
        let pos_val = self
            .open_position
            .as_ref()
            .map(|p| p.quantity * last_px)
            .unwrap_or(0.0);
        let eq = self.cash + pos_val;
        if eq > self.peak_equity {
            self.peak_equity = eq;
        }
        self.push_log(
            "info",
            format!("Restored cloud paper account state (Equity: ${:.2})", eq),
        );
    }

    pub fn reload_market(
        &mut self,
        symbol: String,
        timeframe: String,
        data_source: String,
        candles: Vec<Candle>,
    ) {
        self.symbol = symbol;
        self.timeframe = timeframe;
        self.data_source = data_source;
        self.candles = candles;
        self.indicators = build_indicators(&self.candles, &self.params, &self.risk);
        self.cash = self.risk.initial_capital;
        self.peak_equity = self.risk.initial_capital;
        self.max_drawdown_pct = 0.0;
        self.benchmark_base_price = self.candles.last().map(|c| c.close).unwrap_or(1.0);
        self.pending_order = None;
        self.open_position = None;
        self.trades.clear();
        self.ticks_processed = 0;
        self.subticks_in_bar = 0;

        let now_ts = self
            .candles
            .last()
            .map(|c| c.timestamp)
            .unwrap_or(1_765_000_000);
        self.equity_curve = vec![EquityPoint {
            timestamp: now_ts,
            equity: self.risk.initial_capital,
            benchmark_equity: self.risk.initial_capital,
            drawdown_pct: 0.0,
            position_value: 0.0,
        }];

        self.logs.clear();
        self.push_log(
            "info",
            format!(
                "Session reset: {} ({}) | Strategy: {} | Capital: ${:.2}",
                self.symbol,
                self.timeframe,
                self.strategy_id.display_name(),
                self.risk.initial_capital
            ),
        );
    }

    pub fn push_log(&mut self, level: &'static str, message: String) {
        let ts = self
            .candles
            .last()
            .map(|c| c.timestamp)
            .unwrap_or(1_765_000_000);
        self.logs.push_front(BotActivityLog {
            timestamp: ts,
            level,
            message,
        });
        while self.logs.len() > 50 {
            self.logs.pop_back();
        }
    }

    pub fn step_simulated(&mut self, force_new_bar: bool) {
        let Some(curr_last) = self.candles.last().copied() else {
            return;
        };
        let tf_secs = timeframe_to_seconds(&self.timeframe);
        let is_new_bar = if force_new_bar {
            self.subticks_in_bar = 0;
            true
        } else {
            self.subticks_in_bar += 1;
            if self.subticks_in_bar >= 3 {
                self.subticks_in_bar = 0;
                true
            } else {
                false
            }
        };
        let next_c = step_rehearsal_tick(&mut self.rng, &curr_last, is_new_bar, tf_secs);
        self.process_incoming_candle(next_c, is_new_bar);
    }

    pub fn ingest_live_spot_tick(&mut self, price: f64, now_unix_secs: i64) {
        let Some(last) = self.candles.last().copied() else {
            return;
        };
        let tf_secs = timeframe_to_seconds(&self.timeframe);
        let bucket = (now_unix_secs / tf_secs) * tf_secs;
        let is_new = bucket > last.timestamp;
        let next_c = if is_new {
            self.subticks_in_bar = 0;
            Candle {
                timestamp: bucket,
                open: last.close,
                high: last.close.max(price),
                low: last.close.min(price),
                close: price,
                volume: 1_200.0,
            }
        } else {
            self.subticks_in_bar += 1;
            Candle {
                timestamp: last.timestamp,
                open: last.open,
                high: last.high.max(price),
                low: last.low.min(price),
                close: price,
                volume: last.volume + 350.0,
            }
        };
        self.data_source = "Live Exchange Real-Time Quote Feed".to_string();
        self.process_incoming_candle(next_c, is_new);
    }

    pub fn process_incoming_candle(&mut self, updated_candle: Candle, is_new_bar: bool) {
        if is_new_bar {
            self.candles.push(updated_candle);
            if self.candles.len() > 280 {
                self.candles.remove(0);
                if let Some(pos) = self.open_position.as_mut() {
                    pos.entry_bar = pos.entry_bar.saturating_sub(1);
                }
            }
        } else if let Some(last) = self.candles.last_mut() {
            *last = updated_candle;
        }

        self.ticks_processed += 1;
        self.indicators = build_indicators(&self.candles, &self.params, &self.risk);

        let idx = self.candles.len().saturating_sub(1);
        let candle = self.candles[idx];
        let ind = self.indicators[idx].clone();
        let fee_rate = (self.risk.commission_bps / 10_000.0).max(0.0);

        // 1. Execute queued pending order on new bar open (T+1 Open parity with backtester!)
        if is_new_bar {
            if let Some(order) = self.pending_order.take() {
                match order {
                    PendingOrder::ExitLong { reason, .. } => {
                        if let Some(pos) = self.open_position.take() {
                            let impact_bps = estimate_execution_friction_bps(
                                pos.quantity,
                                candle.open,
                                candle.volume,
                                ind.atr,
                                &self.risk,
                            );
                            let fill =
                                candle.open * (1.0 - (impact_bps / 10_000.0).clamp(0.0, 0.05));
                            self.execute_close(
                                pos,
                                candle.timestamp,
                                idx,
                                fill,
                                fee_rate,
                                impact_bps,
                                format!("{reason} (T+1 Open)"),
                            );
                        }
                    }
                    PendingOrder::EnterLong {
                        signal_time,
                        signal_atr,
                        reason,
                        confidence,
                        stop_atr_multiplier,
                        target_atr_multiplier,
                        trailing_stop,
                    } => {
                        if self.open_position.is_none() {
                            let bars_per_year = infer_bars_per_year(&self.symbol, &self.candles);
                            let (est_qty, _) = calculate_position_size_for_mode(
                                self.cash,
                                candle.open,
                                signal_atr,
                                stop_atr_multiplier,
                                bars_per_year,
                                &self.trades,
                                &self.risk,
                            );
                            let impact_bps = estimate_execution_friction_bps(
                                est_qty,
                                candle.open,
                                candle.volume,
                                Some(signal_atr),
                                &self.risk,
                            );
                            let fill =
                                candle.open * (1.0 + (impact_bps / 10_000.0).clamp(0.0, 0.05));
                            let (qty, stop_loss) = calculate_position_size_for_mode(
                                self.cash,
                                fill,
                                signal_atr,
                                stop_atr_multiplier,
                                bars_per_year,
                                &self.trades,
                                &self.risk,
                            );
                            let notional = qty * fill;
                            let fee = notional * fee_rate;
                            if qty > 0.0 && notional + fee <= self.cash && notional >= 10.0 {
                                self.cash -= notional + fee;
                                let tp = target_atr_multiplier.map(|m| fill + m * signal_atr);
                                self.open_position = Some(OpenPosition {
                                    signal_time,
                                    entry_time: candle.timestamp,
                                    entry_bar: idx,
                                    entry_price: fill,
                                    quantity: qty,
                                    stop_loss,
                                    take_profit: tp,
                                    highest_price: candle.high.max(fill),
                                    trailing_stop,
                                    stop_atr_multiplier,
                                    entry_commission: fee,
                                    entry_impact_bps: impact_bps,
                                    entry_reason: reason.clone(),
                                });
                                self.push_log(
                                    "buy",
                                    format!(
                                        "FILLED T+1 OPEN: BUY {:.4} {} @ ${:.2} (${:.0}) | Stop ${:.2} | Conf {:.0}% — {}",
                                        qty,
                                        self.symbol,
                                        fill,
                                        notional,
                                        stop_loss,
                                        confidence * 100.0,
                                        reason
                                    ),
                                );
                            }
                        }
                    }
                }
            }
        }

        // 2. Check intrabar protective stops & targets
        if let Some(mut pos) = self.open_position.take() {
            let impact_bps = estimate_execution_friction_bps(
                pos.quantity,
                candle.close,
                candle.volume,
                ind.atr,
                &self.risk,
            );
            let slip_frac = (impact_bps / 10_000.0).clamp(0.0, 0.05);
            let mut closed: Option<(f64, f64, String)> = None;

            if candle.low <= pos.stop_loss {
                let raw = pos.stop_loss.min(candle.open);
                closed = Some((
                    raw * (1.0 - slip_frac),
                    impact_bps,
                    format!("Live ATR stop triggered @ ${:.2}", pos.stop_loss),
                ));
            } else if let Some(tp) = pos.take_profit {
                if candle.high >= tp {
                    let spread_frac = (self.risk.spread_bps / 10_000.0).max(0.0);
                    closed = Some((
                        tp * (1.0 - spread_frac),
                        self.risk.spread_bps,
                        format!("Live take-profit target hit @ ${:.2}", tp),
                    ));
                }
            }

            if let Some((exit_price, imp, reason)) = closed {
                self.execute_close(
                    pos,
                    candle.timestamp,
                    idx,
                    exit_price,
                    fee_rate,
                    imp,
                    reason,
                );
            } else {
                if candle.high > pos.highest_price {
                    pos.highest_price = candle.high;
                }
                if pos.trailing_stop {
                    if let Some(atr) = ind.atr {
                        let new_stop = pos.highest_price - pos.stop_atr_multiplier * atr;
                        if new_stop > pos.stop_loss {
                            pos.stop_loss = new_stop;
                        }
                    }
                }
                self.open_position = Some(pos);
            }
        }

        // 3. Evaluate bar-close signal -> Queue pending order for next bar open
        if (is_new_bar || self.subticks_in_bar >= 2) && self.pending_order.is_none() {
            let signal = evaluate_signal(
                self.strategy_id,
                idx,
                &self.candles,
                &self.indicators,
                &self.params,
                &self.risk,
                self.open_position.as_ref(),
            );

            match signal {
                SignalAction::ExitLong { reason } => {
                    if self.open_position.is_some() {
                        self.push_log("info", format!("Signal queued for T+1 Open EXIT: {reason}"));
                        self.pending_order = Some(PendingOrder::ExitLong {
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
                    if self.open_position.is_none() {
                        if let Some(atr) = ind.atr {
                            self.push_log(
                                "info",
                                format!("Signal queued for T+1 Open BUY: {reason}"),
                            );
                            self.pending_order = Some(PendingOrder::EnterLong {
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
                SignalAction::Hold => {}
            }
        }

        let pos_val = self
            .open_position
            .as_ref()
            .map(|p| p.quantity * candle.close)
            .unwrap_or(0.0);
        let equity = self.cash + pos_val;
        if equity > self.peak_equity {
            self.peak_equity = equity;
        }
        let dd = if self.peak_equity > 0.0 {
            ((self.peak_equity - equity) / self.peak_equity) * 100.0
        } else {
            0.0
        };
        if dd > self.max_drawdown_pct {
            self.max_drawdown_pct = dd;
        }
        let bench =
            self.risk.initial_capital * (candle.close / self.benchmark_base_price.max(1e-9));

        let point = EquityPoint {
            timestamp: candle.timestamp,
            equity,
            benchmark_equity: bench,
            drawdown_pct: dd,
            position_value: pos_val,
        };

        if is_new_bar || self.equity_curve.is_empty() {
            self.equity_curve.push(point);
            if self.equity_curve.len() > 280 {
                self.equity_curve.remove(0);
            }
        } else if let Some(last_eq) = self.equity_curve.last_mut() {
            *last_eq = point;
        }
    }

    pub fn flatten_position(&mut self) -> bool {
        self.pending_order = None;
        let Some(pos) = self.open_position.take() else {
            return false;
        };
        let Some(candle) = self.candles.last().copied() else {
            return false;
        };
        let idx = self.candles.len().saturating_sub(1);
        let fee_rate = (self.risk.commission_bps / 10_000.0).max(0.0);
        let impact_bps = (self.risk.spread_bps + self.risk.slippage_bps).max(0.0);
        let fill = candle.close * (1.0 - impact_bps / 10_000.0);
        self.execute_close(
            pos,
            candle.timestamp,
            idx,
            fill,
            fee_rate,
            impact_bps,
            "Manual operator flatten / risk override".to_string(),
        );
        true
    }

    #[allow(clippy::too_many_arguments)]
    fn execute_close(
        &mut self,
        pos: OpenPosition,
        exit_time: i64,
        exit_bar: usize,
        exit_price: f64,
        fee_rate: f64,
        exit_impact_bps: f64,
        reason: String,
    ) {
        let proceeds = pos.quantity * exit_price;
        let exit_fee = proceeds * fee_rate;
        self.cash += proceeds - exit_fee;

        let notional = pos.quantity * pos.entry_price;
        let gross_pnl = proceeds - notional;
        let fees = pos.entry_commission + exit_fee;
        let net_pnl = gross_pnl - fees;
        let ret_pct = if notional > 0.0 {
            (net_pnl / notional) * 100.0
        } else {
            0.0
        };

        self.trades.push(TradeRecord {
            id: self.trades.len() + 1,
            strategy: self.strategy_id.display_name().to_string(),
            signal_time: pos.signal_time,
            entry_time: pos.entry_time,
            exit_time,
            entry_price: pos.entry_price,
            exit_price,
            quantity: pos.quantity,
            notional,
            gross_pnl: round2(gross_pnl),
            fees_paid: round2(fees),
            slippage_impact_bps: round2(0.5 * (pos.entry_impact_bps + exit_impact_bps)),
            net_pnl: round2(net_pnl),
            return_pct: round2(ret_pct),
            bars_held: exit_bar.saturating_sub(pos.entry_bar).max(1),
            entry_reason: pos.entry_reason,
            exit_reason: reason.clone(),
        });

        let sign = if net_pnl >= 0.0 { "+" } else { "" };
        self.push_log(
            if net_pnl >= 0.0 {
                "sell_win"
            } else {
                "sell_loss"
            },
            format!(
                "EXIT {:.4} {} @ ${:.2} | PnL: {}${:.2} ({}{:.2}%) — {}",
                pos.quantity, self.symbol, exit_price, sign, net_pnl, sign, ret_pct, reason
            ),
        );
    }

    pub fn snapshot(&self) -> LiveBotSnapshot {
        let last_price = self.candles.last().map(|c| c.close).unwrap_or(0.0);
        let pos_val = self
            .open_position
            .as_ref()
            .map(|p| p.quantity * last_price)
            .unwrap_or(0.0);
        let equity = self.cash + pos_val;
        let initial = self.risk.initial_capital.max(1.0);
        let total_return_pct = ((equity - initial) / initial) * 100.0;

        let (unrealized_pnl, unrealized_pnl_pct) = if let Some(p) = &self.open_position {
            let cost = p.quantity * p.entry_price;
            let pnl = pos_val - cost - p.entry_commission;
            let pct = if cost > 0.0 {
                (pnl / cost) * 100.0
            } else {
                0.0
            };
            (pnl, pct)
        } else {
            (0.0, 0.0)
        };

        let realized_pnl: f64 = self.trades.iter().map(|t| t.net_pnl).sum();
        let wins = self.trades.iter().filter(|t| t.net_pnl > 0.0).count();
        let win_rate_pct = if !self.trades.is_empty() {
            (wins as f64 / self.trades.len() as f64) * 100.0
        } else {
            0.0
        };

        let latest_ind = self.indicators.last().cloned();
        let regime = latest_ind
            .as_ref()
            .map(|i| i.regime)
            .unwrap_or(MarketRegime::Ranging);

        let tail_start = self.candles.len().saturating_sub(150);

        LiveBotSnapshot {
            running: self.running,
            feed_mode: self.feed_mode,
            speed_multiplier: self.speed_multiplier,
            symbol: self.symbol.clone(),
            timeframe: self.timeframe.clone(),
            data_source: self.data_source.clone(),
            strategy_id: self.strategy_id,
            strategy_name: self.strategy_id.display_name().to_string(),
            cash: round2(self.cash),
            equity: round2(equity),
            initial_capital: round2(initial),
            total_return_pct: round2(total_return_pct),
            unrealized_pnl: round2(unrealized_pnl),
            unrealized_pnl_pct: round2(unrealized_pnl_pct),
            realized_pnl: round2(realized_pnl),
            max_drawdown_pct: round2(self.max_drawdown_pct),
            win_rate_pct: round2(win_rate_pct),
            last_price,
            current_regime: regime,
            current_regime_label: regime.label().to_string(),
            ticks_processed: self.ticks_processed,
            has_pending_order: self.pending_order.is_some(),
            open_position: self.open_position.clone(),
            latest_indicator: latest_ind,
            candles: self.candles[tail_start..].to_vec(),
            indicators: self.indicators[tail_start..].to_vec(),
            equity_curve: self.equity_curve.clone(),
            trades: self.trades.iter().rev().cloned().collect(),
            logs: self.logs.iter().cloned().collect(),
        }
    }
}

fn round2(v: f64) -> f64 {
    if v.is_finite() {
        (v * 100.0).round() / 100.0
    } else {
        0.0
    }
}
