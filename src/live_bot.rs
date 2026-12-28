use crate::backtest::calculate_atr_position_size;
use crate::domain::{
    Candle, EquityPoint, IndicatorPoint, MarketRegime, OpenPosition, RiskConfig, SignalAction,
    StrategyId, StrategyParams, TradeRecord,
};
use crate::indicators::build_indicators;
use crate::market_data::{
    fetch_live_spot_price, load_market_candles, step_simulated_tick, timeframe_to_seconds,
};
use crate::strategies::evaluate_signal;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::Arc;
use tokio::sync::RwLock;
use tokio::time::{sleep, Duration};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LiveFeedMode {
    SimulatedAccel,
    CoinbaseLive,
}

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
    pub open_position: Option<OpenPosition>,
    pub latest_indicator: Option<IndicatorPoint>,
    pub candles: Vec<Candle>,
    pub indicators: Vec<IndicatorPoint>,
    pub equity_curve: Vec<EquityPoint>,
    pub trades: Vec<TradeRecord>,
    pub logs: Vec<BotActivityLog>,
}

pub struct LiveBotState {
    pub running: bool,
    pub feed_mode: LiveFeedMode,
    pub speed_multiplier: u32,
    pub symbol: String,
    pub timeframe: String,
    pub data_source: String,
    pub strategy_id: StrategyId,
    pub params: StrategyParams,
    pub risk: RiskConfig,
    pub cash: f64,
    pub peak_equity: f64,
    pub max_drawdown_pct: f64,
    pub benchmark_base_price: f64,
    pub open_position: Option<OpenPosition>,
    pub candles: Vec<Candle>,
    pub indicators: Vec<IndicatorPoint>,
    pub equity_curve: Vec<EquityPoint>,
    pub trades: Vec<TradeRecord>,
    pub logs: VecDeque<BotActivityLog>,
    pub ticks_processed: u64,
    pub subticks_in_bar: u32,
}

impl LiveBotState {
    pub async fn initialize(client: &reqwest::Client) -> Self {
        let symbol = "BTC-USD".to_string();
        let timeframe = "1h".to_string();
        let params = StrategyParams::default();
        let risk = RiskConfig::default();
        let dataset = load_market_candles(client, &symbol, &timeframe, 180, None).await;
        let indicators = build_indicators(&dataset.candles, &params, &risk);
        let base_price = dataset
            .candles
            .last()
            .map(|c| c.close)
            .unwrap_or(65_000.0);
        let now_ts = dataset
            .candles
            .last()
            .map(|c| c.timestamp)
            .unwrap_or_else(|| chrono::Utc::now().timestamp());

        let mut logs = VecDeque::with_capacity(60);
        logs.push_front(BotActivityLog {
            timestamp: now_ts,
            level: "info",
            message: format!(
                "Paper-trading engine initialized on {} ({}) with ${:.0} capital via {}",
                dataset.symbol, dataset.timeframe, risk.initial_capital, dataset.source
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
            feed_mode: LiveFeedMode::SimulatedAccel,
            speed_multiplier: 4,
            symbol: dataset.symbol,
            timeframe: dataset.timeframe,
            data_source: dataset.source,
            strategy_id: StrategyId::RegimeEnsemble,
            params,
            risk: risk.clone(),
            cash: risk.initial_capital,
            peak_equity: risk.initial_capital,
            max_drawdown_pct: 0.0,
            benchmark_base_price: base_price,
            open_position: None,
            candles: dataset.candles,
            indicators,
            equity_curve,
            trades: Vec::new(),
            logs,
            ticks_processed: 0,
            subticks_in_bar: 0,
        }
    }

    pub fn push_log(&mut self, level: &'static str, message: String) {
        let ts = self
            .candles
            .last()
            .map(|c| c.timestamp)
            .unwrap_or_else(|| chrono::Utc::now().timestamp());
        self.logs.push_front(BotActivityLog {
            timestamp: ts,
            level,
            message,
        });
        while self.logs.len() > 50 {
            self.logs.pop_back();
        }
    }

    pub async fn reset_session(
        &mut self,
        client: &reqwest::Client,
        symbol: Option<String>,
        timeframe: Option<String>,
        strategy_id: Option<StrategyId>,
        feed_mode: Option<LiveFeedMode>,
    ) {
        if let Some(s) = symbol {
            self.symbol = s.to_uppercase();
        }
        if let Some(tf) = timeframe {
            self.timeframe = tf;
        }
        if let Some(st) = strategy_id {
            self.strategy_id = st;
        }
        if let Some(fm) = feed_mode {
            self.feed_mode = fm;
        }

        let dataset = load_market_candles(client, &self.symbol, &self.timeframe, 180, None).await;
        self.data_source = dataset.source;
        self.candles = dataset.candles;
        self.indicators = build_indicators(&self.candles, &self.params, &self.risk);
        self.cash = self.risk.initial_capital;
        self.peak_equity = self.risk.initial_capital;
        self.max_drawdown_pct = 0.0;
        self.benchmark_base_price = self.candles.last().map(|c| c.close).unwrap_or(1.0);
        self.open_position = None;
        self.trades.clear();
        self.ticks_processed = 0;
        self.subticks_in_bar = 0;

        let now_ts = self
            .candles
            .last()
            .map(|c| c.timestamp)
            .unwrap_or_else(|| chrono::Utc::now().timestamp());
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

    /// Process one incoming tick (either accelerated simulation or live Coinbase spot tick).
    pub fn process_incoming_candle(&mut self, updated_candle: Candle, is_new_bar: bool) {
        if is_new_bar {
            self.candles.push(updated_candle);
            if self.candles.len() > 260 {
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

        let fee_rate = (self.risk.fee_bps / 10_000.0).max(0.0);
        let slip_rate = (self.risk.slippage_bps / 10_000.0).max(0.0);

        // 1. Check active position protective stops / targets
        if let Some(mut pos) = self.open_position.take() {
            let mut closed: Option<(f64, String)> = None;
            if candle.low <= pos.stop_loss {
                let fill = pos.stop_loss * (1.0 - slip_rate);
                closed = Some((
                    fill,
                    format!("Live ATR stop triggered @ ${:.2}", pos.stop_loss),
                ));
            } else if let Some(tp) = pos.take_profit {
                if candle.high >= tp {
                    let fill = tp * (1.0 - slip_rate);
                    closed = Some((fill, format!("Live take-profit target hit @ ${:.2}", tp)));
                }
            }

            if let Some((exit_price, reason)) = closed {
                self.execute_close(pos, candle.timestamp, idx, exit_price, fee_rate, reason);
            } else {
                if candle.high > pos.highest_price {
                    pos.highest_price = candle.high;
                }
                if pos.trailing_stop {
                    if let Some(atr) = ind.atr {
                        let new_stop = pos.highest_price - pos.stop_atr_mult * atr;
                        if new_stop > pos.stop_loss {
                            pos.stop_loss = new_stop;
                        }
                    }
                }
                self.open_position = Some(pos);
            }
        }

        // 2. Evaluate strategy signal on completed bar (or high-priority intrabar signal)
        if is_new_bar || self.subticks_in_bar >= 2 {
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
                    if let Some(pos) = self.open_position.take() {
                        let fill = candle.close * (1.0 - slip_rate);
                        self.execute_close(pos, candle.timestamp, idx, fill, fee_rate, reason);
                    }
                }
                SignalAction::EnterLong {
                    reason,
                    confidence,
                    stop_atr_mult,
                    target_atr_mult,
                    trailing_stop,
                } => {
                    if self.open_position.is_none() {
                        if let Some(atr) = ind.atr {
                            let fill = candle.close * (1.0 + slip_rate);
                            let (qty, stop_loss) = calculate_atr_position_size(
                                self.cash,
                                fill,
                                atr,
                                stop_atr_mult,
                                &self.risk,
                            );
                            let notional = qty * fill;
                            let fee = notional * fee_rate;
                            if qty > 0.0 && notional + fee <= self.cash && notional >= 10.0 {
                                self.cash -= notional + fee;
                                let tp = target_atr_mult.map(|m| fill + m * atr);
                                self.open_position = Some(OpenPosition {
                                    entry_time: candle.timestamp,
                                    entry_bar: idx,
                                    entry_price: fill,
                                    quantity: qty,
                                    stop_loss,
                                    take_profit: tp,
                                    highest_price: candle.high.max(fill),
                                    trailing_stop,
                                    stop_atr_mult,
                                    entry_fee: fee,
                                    entry_reason: reason.clone(),
                                });
                                self.push_log(
                                    "buy",
                                    format!(
                                        "BUY {:.4} {} @ ${:.2} (${:.0}) | Stop ${:.2} | Conf {:.0}% — {}",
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
                SignalAction::Hold => {}
            }
        }

        // 3. Update mark-to-market equity curve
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
        let bench = self.risk.initial_capital * (candle.close / self.benchmark_base_price.max(1e-9));

        let point = EquityPoint {
            timestamp: candle.timestamp,
            equity,
            benchmark_equity: bench,
            drawdown_pct: dd,
            position_value: pos_val,
        };

        if is_new_bar || self.equity_curve.is_empty() {
            self.equity_curve.push(point);
            if self.equity_curve.len() > 260 {
                self.equity_curve.remove(0);
            }
        } else if let Some(last_eq) = self.equity_curve.last_mut() {
            *last_eq = point;
        }
    }

    pub fn flatten_position(&mut self) -> bool {
        let Some(pos) = self.open_position.take() else {
            return false;
        };
        let Some(candle) = self.candles.last().copied() else {
            return false;
        };
        let idx = self.candles.len().saturating_sub(1);
        let fee_rate = (self.risk.fee_bps / 10_000.0).max(0.0);
        let slip_rate = (self.risk.slippage_bps / 10_000.0).max(0.0);
        let fill = candle.close * (1.0 - slip_rate);
        self.execute_close(
            pos,
            candle.timestamp,
            idx,
            fill,
            fee_rate,
            "Manual operator flatten / risk override".to_string(),
        );
        true
    }

    fn execute_close(
        &mut self,
        pos: OpenPosition,
        exit_time: i64,
        exit_bar: usize,
        exit_price: f64,
        fee_rate: f64,
        reason: String,
    ) {
        let proceeds = pos.quantity * exit_price;
        let exit_fee = proceeds * fee_rate;
        self.cash += proceeds - exit_fee;

        let notional = pos.quantity * pos.entry_price;
        let gross_pnl = proceeds - notional;
        let fees = pos.entry_fee + exit_fee;
        let net_pnl = gross_pnl - fees;
        let ret_pct = if notional > 0.0 {
            (net_pnl / notional) * 100.0
        } else {
            0.0
        };

        self.trades.push(TradeRecord {
            id: self.trades.len() + 1,
            strategy: self.strategy_id.display_name().to_string(),
            entry_time: pos.entry_time,
            exit_time,
            entry_price: pos.entry_price,
            exit_price,
            quantity: pos.quantity,
            notional,
            gross_pnl,
            fees_paid: fees,
            net_pnl,
            return_pct: ret_pct,
            bars_held: exit_bar.saturating_sub(pos.entry_bar).max(1),
            entry_reason: pos.entry_reason,
            exit_reason: reason.clone(),
        });

        let sign = if net_pnl >= 0.0 { "+" } else { "" };
        self.push_log(
            if net_pnl >= 0.0 { "sell_win" } else { "sell_loss" },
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
            let pnl = pos_val - cost - p.entry_fee;
            let pct = if cost > 0.0 { (pnl / cost) * 100.0 } else { 0.0 };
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

        // Send recent 140 bars for fast UI rendering
        let tail_start = self.candles.len().saturating_sub(140);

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

pub fn spawn_live_bot_worker(state: Arc<RwLock<LiveBotState>>, client: reqwest::Client) {
    tokio::spawn(async move {
        loop {
            let (running, feed_mode, speed, symbol, tf_secs, last_candle, subticks) = {
                let guard = state.read().await;
                (
                    guard.running,
                    guard.feed_mode,
                    guard.speed_multiplier.clamp(1, 20),
                    guard.symbol.clone(),
                    timeframe_to_seconds(&guard.timeframe),
                    guard.candles.last().copied(),
                    guard.subticks_in_bar,
                )
            };

            if !running {
                sleep(Duration::from_millis(250)).await;
                continue;
            }

            let Some(last) = last_candle else {
                sleep(Duration::from_millis(500)).await;
                continue;
            };

            match feed_mode {
                LiveFeedMode::SimulatedAccel => {
                    let delay_ms = (1200 / speed as u64).max(80);
                    sleep(Duration::from_millis(delay_ms)).await;

                    let mut guard = state.write().await;
                    if !guard.running {
                        continue;
                    }
                    guard.subticks_in_bar += 1;
                    let new_bar = guard.subticks_in_bar >= 3;
                    if new_bar {
                        guard.subticks_in_bar = 0;
                    }
                    if let Some(curr_last) = guard.candles.last().copied() {
                        let next_c = step_simulated_tick(&curr_last, new_bar, tf_secs);
                        guard.process_incoming_candle(next_c, new_bar);
                    }
                }
                LiveFeedMode::CoinbaseLive => {
                    sleep(Duration::from_millis(2000)).await;
                    let spot = fetch_live_spot_price(&client, &symbol).await;
                    let mut guard = state.write().await;
                    if !guard.running {
                        continue;
                    }

                    match spot {
                        Ok((price, _vol)) => {
                            let now_bucket = (chrono::Utc::now().timestamp() / tf_secs) * tf_secs;
                            let is_new = now_bucket > last.timestamp;
                            let next_c = if is_new {
                                guard.subticks_in_bar = 0;
                                Candle {
                                    timestamp: now_bucket,
                                    open: last.close,
                                    high: last.close.max(price),
                                    low: last.close.min(price),
                                    close: price,
                                    volume: 12.5,
                                }
                            } else {
                                guard.subticks_in_bar = subticks + 1;
                                Candle {
                                    timestamp: last.timestamp,
                                    open: last.open,
                                    high: last.high.max(price),
                                    low: last.low.min(price),
                                    close: price,
                                    volume: last.volume + 4.2,
                                }
                            };
                            guard.data_source = "Coinbase Exchange Real-Time Ticker".to_string();
                            guard.process_incoming_candle(next_c, is_new);
                        }
                        Err(_) => {
                            // Seamless fallback tick if pair is synthetic or offline
                            guard.subticks_in_bar += 1;
                            let new_bar = guard.subticks_in_bar >= 3;
                            if new_bar {
                                guard.subticks_in_bar = 0;
                            }
                            if let Some(curr_last) = guard.candles.last().copied() {
                                let next_c = step_simulated_tick(&curr_last, new_bar, tf_secs);
                                guard.process_incoming_candle(next_c, new_bar);
                            }
                        }
                    }
                }
            }
        }
    });
}

fn round2(v: f64) -> f64 {
    if v.is_finite() {
        (v * 100.0).round() / 100.0
    } else {
        0.0
    }
}
