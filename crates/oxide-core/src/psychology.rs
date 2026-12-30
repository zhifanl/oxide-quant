use crate::indicators::build_indicators;
use crate::types::{Candle, ExecutionRiskConfig, StrategyParameters};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, VecDeque};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SyncedTradeFill {
    pub id: String,
    pub broker: String,
    pub account_label: String,
    pub symbol: String,
    pub side: String, // "buy" | "sell" | "dividend" | "drip"
    pub quantity: f64,
    pub price: f64,
    pub fee: f64,
    pub currency: String,
    pub executed_at: String, // ISO-8601 date or timestamp e.g. "2026-04-12" or "2026-04-12T14:32:00Z"
    pub emotion_tag: Option<String>,
    pub notes: String,
}

impl Default for SyncedTradeFill {
    fn default() -> Self {
        Self {
            id: String::new(),
            broker: "Wealthsimple".to_string(),
            account_label: "Personal".to_string(),
            symbol: String::new(),
            side: "buy".to_string(),
            quantity: 0.0,
            price: 0.0,
            fee: 0.0,
            currency: "USD".to_string(),
            executed_at: String::new(),
            emotion_tag: None,
            notes: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct JournalCrossCheck {
    pub symbol: String,
    pub stance: String,
    pub title: String,
    pub target_price: Option<f64>,
    pub snapshot_price: Option<f64>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct PsychologyAnalysisRequest {
    pub fills: Vec<SyncedTradeFill>,
    pub market_series: BTreeMap<String, Vec<Candle>>,
    pub journal_entries: Vec<JournalCrossCheck>,
    pub lot_method: String, // "fifo" | "acb"
}

impl Default for PsychologyAnalysisRequest {
    fn default() -> Self {
        Self {
            fills: Vec::new(),
            market_series: BTreeMap::new(),
            journal_entries: Vec::new(),
            lot_method: "fifo".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoundTripTradeAnalysis {
    pub id: usize,
    pub broker: String,
    pub account_label: String,
    pub symbol: String,
    pub currency: String,
    pub entry_date: String,
    pub exit_date: String,
    pub hold_days: f64,
    pub quantity: f64,
    pub entry_price: f64,
    pub exit_price: f64,
    pub notional_entry: f64,
    pub fees_paid: f64,
    pub net_pnl: f64,
    pub return_pct: f64,
    pub mae_pct: Option<f64>,
    pub mfe_pct: Option<f64>,
    pub mfe_capture_pct: Option<f64>,
    pub entry_rsi_14: Option<f64>,
    pub entry_dist_sma50_pct: Option<f64>,
    pub entry_range_52w_pct: Option<f64>,
    pub exit_rsi_14: Option<f64>,
    pub post_exit_10d_pct: Option<f64>,
    pub post_exit_30d_pct: Option<f64>,
    pub post_exit_60d_pct: Option<f64>,
    pub hours_since_prior_loss: Option<f64>,
    pub emotion_tag: String,
    pub behavior_tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenBehavioralPosition {
    pub broker: String,
    pub account_label: String,
    pub symbol: String,
    pub currency: String,
    pub shares: f64,
    pub avg_cost: f64,
    pub latest_price: f64,
    pub market_value: f64,
    pub unrealized_pnl: f64,
    pub unrealized_pct: f64,
    pub hold_days: f64,
    pub avg_down_falling_knife_count: usize,
    pub latest_rsi_14: Option<f64>,
    pub above_sma120: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BehavioralBiasCard {
    pub id: String,
    pub title: String,
    pub severity: String, // "healthy" | "watch" | "critical"
    pub score_0_to_100: f64,
    pub headline_metric: String,
    pub estimated_dollar_impact: f64,
    pub evidence: String,
    pub coaching_rule: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EdgeSegmentRow {
    pub label: String,
    pub trades: usize,
    pub win_rate_pct: f64,
    pub avg_return_pct: f64,
    pub net_pnl: f64,
    pub profit_factor: f64,
    pub avg_hold_days: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonthlyActivityPoint {
    pub month: String,
    pub trades: usize,
    pub buys: usize,
    pub sells: usize,
    pub net_pnl: f64,
    pub fees: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThesisAlignmentItem {
    pub symbol: String,
    pub stance: String,
    pub title: String,
    pub journal_date: String,
    pub status: String, // "ALIGNED" | "DRIFT" | "UNACTED"
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BehavioralSummaryMetrics {
    pub total_fills: usize,
    pub buy_fills: usize,
    pub sell_fills: usize,
    pub dividend_events: usize,
    pub total_dividends_usd: f64,
    pub closed_round_trips: usize,
    pub open_positions_count: usize,
    pub win_rate_pct: f64,
    pub profit_factor: f64,
    pub realized_net_pnl: f64,
    pub unrealized_net_pnl: f64,
    pub total_net_pnl: f64,
    pub total_fees_paid: f64,
    pub avg_winner_pct: f64,
    pub avg_loser_pct: f64,
    pub payoff_ratio: f64,
    pub avg_winner_hold_days: f64,
    pub avg_loser_hold_days: f64,
    pub disposition_hold_ratio: f64,
    pub avg_mfe_capture_pct: Option<f64>,
    pub avg_mae_pct: Option<f64>,
    pub tilt_trade_count: usize,
    pub tilt_win_rate_pct: f64,
    pub calm_win_rate_pct: f64,
    pub tilt_net_pnl: f64,
    pub fomo_trade_count: usize,
    pub fomo_win_rate_pct: f64,
    pub pullback_win_rate_pct: f64,
    pub fomo_net_pnl: f64,
    pub panic_exit_count: usize,
    pub avg_post_exit_30d_after_loss_pct: Option<f64>,
    pub avg_post_exit_30d_after_win_pct: Option<f64>,
    pub estimated_panic_regret_usd: f64,
    pub zero_churn_hold_pnl: f64,
    pub churn_alpha_vs_hold_usd: f64,
    pub sizing_cv_pct: f64,
    pub post_loss_size_ratio: f64,
    pub falling_knife_buys: usize,
    pub market_enriched_trades: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TradingPsychologyReport {
    pub lot_method: String,
    pub discipline_score: f64,
    pub discipline_grade: String,
    pub trader_archetype: String,
    pub headline_diagnosis: String,
    pub summary: BehavioralSummaryMetrics,
    pub bias_cards: Vec<BehavioralBiasCard>,
    pub by_horizon: Vec<EdgeSegmentRow>,
    pub by_day_of_week: Vec<EdgeSegmentRow>,
    pub by_account: Vec<EdgeSegmentRow>,
    pub by_broker: Vec<EdgeSegmentRow>,
    pub by_symbol: Vec<EdgeSegmentRow>,
    pub by_emotion: Vec<EdgeSegmentRow>,
    pub monthly_activity: Vec<MonthlyActivityPoint>,
    pub thesis_audit: Vec<ThesisAlignmentItem>,
    pub recommended_guardrails: Vec<String>,
    pub round_trips: Vec<RoundTripTradeAnalysis>,
    pub open_positions: Vec<OpenBehavioralPosition>,
}

/// Parses ISO-8601 date (`YYYY-MM-DD`) or timestamp (`YYYY-MM-DDTHH:MM:SS...` / `YYYY-MM-DD HH:MM:SS`)
/// into UTC unix seconds without external date-crate overhead.
pub fn parse_iso_timestamp_secs(raw: &str) -> i64 {
    let s = raw.trim();
    if s.len() < 10 {
        return 0;
    }
    let b = s.as_bytes();
    let parse_2 = |i: usize| -> Option<i64> {
        if i + 2 > b.len() {
            return None;
        }
        std::str::from_utf8(&b[i..i + 2]).ok()?.parse::<i64>().ok()
    };
    let parse_4 = |i: usize| -> Option<i64> {
        if i + 4 > b.len() {
            return None;
        }
        std::str::from_utf8(&b[i..i + 4]).ok()?.parse::<i64>().ok()
    };
    let year = match parse_4(0) {
        Some(y) if (1970..=2150).contains(&y) => y,
        _ => return 0,
    };
    let month = match parse_2(5) {
        Some(m) if (1..=12).contains(&m) => m,
        _ => return 0,
    };
    let day = match parse_2(8) {
        Some(d) if (1..=31).contains(&d) => d,
        _ => return 0,
    };
    // Howard Hinnant civil-from-days inverse algorithm (exact proleptic Gregorian days since 1970-01-01)
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;

    let mut secs_of_day = 16 * 3600; // default market close UTC if date-only
    if s.len() >= 16 && (b[10] == b'T' || b[10] == b' ') {
        let hh = parse_2(11).unwrap_or(16).clamp(0, 23);
        let mm = parse_2(14).unwrap_or(0).clamp(0, 59);
        let ss = if s.len() >= 19 {
            parse_2(17).unwrap_or(0).clamp(0, 59)
        } else {
            0
        };
        secs_of_day = hh * 3600 + mm * 60 + ss;
    }
    days * 86_400 + secs_of_day
}

fn day_of_week_label(unix_secs: i64) -> &'static str {
    // 1970-01-01 was Thursday (index 4 where Sun=0, Mon=1, ..., Sat=6)
    let days = unix_secs.div_euclid(86_400);
    match (days + 4).rem_euclid(7) {
        1 => "Mon",
        2 => "Tue",
        3 => "Wed",
        4 => "Thu",
        5 => "Fri",
        6 => "Sat",
        _ => "Sun",
    }
}

struct MarketContextSeries {
    candles: Vec<Candle>,
    rsi_14: Vec<Option<f64>>,
    sma_50: Vec<Option<f64>>,
    sma_120: Vec<Option<f64>>,
}

impl MarketContextSeries {
    fn build(mut candles: Vec<Candle>) -> Self {
        candles.sort_by_key(|c| c.timestamp);
        candles.dedup_by_key(|c| c.timestamp);
        let params = StrategyParameters::default();
        let risk = ExecutionRiskConfig::default();
        let inds = if candles.len() >= 15 {
            build_indicators(&candles, &params, &risk)
        } else {
            Vec::new()
        };
        let mut rsi_14 = Vec::with_capacity(candles.len());
        let mut sma_50 = Vec::with_capacity(candles.len());
        let mut sma_120 = Vec::with_capacity(candles.len());
        for i in 0..candles.len() {
            if let Some(ind) = inds.get(i) {
                rsi_14.push(ind.rsi);
                sma_50.push(ind.ema_slow);
                sma_120.push(ind.sma_regime);
            } else {
                rsi_14.push(None);
                sma_50.push(None);
                sma_120.push(None);
            }
        }
        Self {
            candles,
            rsi_14,
            sma_50,
            sma_120,
        }
    }

    fn nearest_index(&self, ts: i64) -> Option<usize> {
        if self.candles.is_empty() || ts <= 0 {
            return None;
        }
        let pos = self.candles.partition_point(|c| c.timestamp <= ts);
        let idx = if pos == 0 {
            0
        } else if pos >= self.candles.len() {
            self.candles.len() - 1
        } else {
            let before = self.candles[pos - 1].timestamp;
            let after = self.candles[pos].timestamp;
            if (ts - before).abs() <= (after - ts).abs() {
                pos - 1
            } else {
                pos
            }
        };
        // Reject candle matches more than 10 calendar days away from trade date
        if (self.candles[idx].timestamp - ts).abs() <= 10 * 86_400 {
            Some(idx)
        } else {
            None
        }
    }

    fn range_52w_pct(&self, idx: usize) -> Option<f64> {
        if idx >= self.candles.len() || idx < 20 {
            return None;
        }
        let start = idx.saturating_sub(252);
        let mut hi = f64::NEG_INFINITY;
        let mut lo = f64::INFINITY;
        for c in &self.candles[start..=idx] {
            if c.high > hi {
                hi = c.high;
            }
            if c.low < lo {
                lo = c.low;
            }
        }
        if hi > lo {
            Some((((self.candles[idx].close - lo) / (hi - lo)) * 100.0).clamp(0.0, 100.0))
        } else {
            None
        }
    }

    fn dist_sma50_pct(&self, idx: usize) -> Option<f64> {
        let s50 = self.sma_50.get(idx).copied().flatten()?;
        let px = self.candles.get(idx)?.close;
        if s50 > 0.0 {
            Some(((px - s50) / s50) * 100.0)
        } else {
            None
        }
    }

    fn mae_mfe_pct(&self, entry_idx: usize, exit_idx: usize, entry_px: f64) -> Option<(f64, f64)> {
        if entry_px <= 0.0 || self.candles.is_empty() {
            return None;
        }
        let lo_i = entry_idx.min(exit_idx).min(self.candles.len() - 1);
        let hi_i = entry_idx.max(exit_idx).min(self.candles.len() - 1);
        let mut min_px = entry_px;
        let mut max_px = entry_px;
        for c in &self.candles[lo_i..=hi_i] {
            if c.low < min_px {
                min_px = c.low;
            }
            if c.high > max_px {
                max_px = c.high;
            }
        }
        let mae = ((min_px - entry_px) / entry_px) * 100.0; // <= 0
        let mfe = ((max_px - entry_px) / entry_px) * 100.0; // >= 0
        Some((mae, mfe))
    }

    fn post_exit_drift_pct(&self, exit_idx: usize, exit_px: f64, ahead_bars: usize) -> Option<f64> {
        if exit_px <= 0.0 || exit_idx + ahead_bars >= self.candles.len() {
            return None;
        }
        let fwd = self.candles[exit_idx + ahead_bars].close;
        if fwd > 0.0 {
            Some(((fwd - exit_px) / exit_px) * 100.0)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone)]
struct OpenLot {
    broker: String,
    account_label: String,
    symbol: String,
    currency: String,
    shares: f64,
    unit_cost: f64,
    fee_per_share: f64,
    entry_ts: i64,
    entry_date: String,
    emotion_tag: String,
    hours_since_prior_loss: Option<f64>,
    was_oversized_after_loss: bool,
    was_falling_knife_add: bool,
}

#[derive(Debug, Clone)]
struct AcbPool {
    broker: String,
    account_label: String,
    symbol: String,
    currency: String,
    shares: f64,
    total_cost: f64,
    total_fees: f64,
    weighted_entry_ts: f64,
    first_entry_date: String,
    latest_emotion: String,
    latest_hours_since_loss: Option<f64>,
    latest_oversized_after_loss: bool,
    falling_knife_adds: usize,
}

fn build_segment_rows(
    groups: HashMap<String, Vec<&RoundTripTradeAnalysis>>,
) -> Vec<EdgeSegmentRow> {
    let mut rows: Vec<EdgeSegmentRow> = groups
        .into_iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(label, trades)| {
            let n = trades.len();
            let wins = trades.iter().filter(|t| t.net_pnl > 0.0).count();
            let gross_win: f64 = trades
                .iter()
                .filter(|t| t.net_pnl > 0.0)
                .map(|t| t.net_pnl)
                .sum();
            let gross_loss: f64 = trades
                .iter()
                .filter(|t| t.net_pnl < 0.0)
                .map(|t| t.net_pnl.abs())
                .sum();
            let net_pnl: f64 = trades.iter().map(|t| t.net_pnl).sum();
            let avg_ret = trades.iter().map(|t| t.return_pct).sum::<f64>() / n as f64;
            let avg_hold = trades.iter().map(|t| t.hold_days).sum::<f64>() / n as f64;
            let pf = if gross_loss > 1e-9 {
                (gross_win / gross_loss).min(99.0)
            } else if gross_win > 0.0 {
                99.0
            } else {
                0.0
            };
            EdgeSegmentRow {
                label,
                trades: n,
                win_rate_pct: (wins as f64 / n as f64) * 100.0,
                avg_return_pct: avg_ret,
                net_pnl,
                profit_factor: pf,
                avg_hold_days: avg_hold,
            }
        })
        .collect();
    rows.sort_by(|a, b| {
        b.net_pnl
            .partial_cmp(&a.net_pnl)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    rows
}

fn median_f64(vals: &[f64]) -> f64 {
    if vals.is_empty() {
        return 0.0;
    }
    let mut s = vals.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = s.len() / 2;
    if s.len().is_multiple_of(2) {
        (s[mid - 1] + s[mid]) * 0.5
    } else {
        s[mid]
    }
}

pub fn analyze_trading_psychology(req: &PsychologyAnalysisRequest) -> TradingPsychologyReport {
    let use_acb = req.lot_method.eq_ignore_ascii_case("acb");
    let lot_method_label = if use_acb { "acb" } else { "fifo" }.to_string();

    // Build market context lookup keyed by upper-case symbol
    let mut mkt_map: HashMap<String, MarketContextSeries> = HashMap::new();
    for (sym, candles) in &req.market_series {
        if !candles.is_empty() {
            mkt_map.insert(
                sym.trim().to_uppercase(),
                MarketContextSeries::build(candles.clone()),
            );
        }
    }

    // Sanitize & chronologically sort fills (buys before sells on identical timestamp)
    let mut fills: Vec<(i64, usize, SyncedTradeFill)> = req
        .fills
        .iter()
        .enumerate()
        .filter_map(|(i, f)| {
            let sym = f.symbol.trim().to_uppercase();
            if sym.is_empty() || !f.quantity.is_finite() || !f.price.is_finite() {
                return None;
            }
            let side = f.side.trim().to_lowercase();
            if !matches!(side.as_str(), "buy" | "sell" | "dividend" | "drip") {
                return None;
            }
            if side != "dividend" && (f.quantity <= 0.0 || f.price < 0.0) {
                return None;
            }
            let ts = parse_iso_timestamp_secs(&f.executed_at);
            let mut clean = f.clone();
            clean.symbol = sym;
            clean.side = side;
            clean.fee = if f.fee.is_finite() { f.fee.abs() } else { 0.0 };
            if clean.account_label.trim().is_empty() {
                clean.account_label = "Primary".to_string();
            }
            if clean.broker.trim().is_empty() {
                clean.broker = "Manual / CSV".to_string();
            }
            if clean.currency.trim().is_empty() {
                clean.currency = if clean.symbol.ends_with(".TO") || clean.symbol.ends_with(".V") {
                    "CAD".to_string()
                } else {
                    "USD".to_string()
                };
            }
            Some((ts, i, clean))
        })
        .collect();

    fills.sort_by(|a, b| {
        let side_ord = |s: &str| match s {
            "buy" | "drip" => 0,
            "dividend" => 1,
            _ => 2,
        };
        a.0.cmp(&b.0)
            .then_with(|| side_ord(&a.2.side).cmp(&side_ord(&b.2.side)))
            .then_with(|| a.1.cmp(&b.1))
    });

    let mut buy_fills = 0usize;
    let mut sell_fills = 0usize;
    let mut dividend_events = 0usize;
    let mut total_dividends_usd = 0.0f64;
    let mut total_fees_paid = 0.0f64;
    let mut falling_knife_buys = 0usize;
    let mut buy_notionals: Vec<f64> = Vec::new();
    let mut post_loss_notionals: Vec<f64> = Vec::new();
    let mut post_win_notionals: Vec<f64> = Vec::new();

    // Zero-churn counterfactual: track every buy fill as if held to latest market price
    let mut zero_churn_buys: Vec<(String, f64, f64, f64)> = Vec::new(); // (sym, qty, price, fee)

    // Lot books keyed by (account_label, symbol)
    let mut fifo_books: HashMap<(String, String), VecDeque<OpenLot>> = HashMap::new();
    let mut acb_books: HashMap<(String, String), AcbPool> = HashMap::new();

    let mut last_loss_ts: Option<i64> = None;
    let mut last_closed_was_loss: Option<bool> = None;

    let mut round_trips: Vec<RoundTripTradeAnalysis> = Vec::new();
    let mut monthly_map: BTreeMap<String, MonthlyActivityPoint> = BTreeMap::new();
    let mut latest_price_by_sym: HashMap<String, f64> = HashMap::new();
    let mut latest_ts_seen: i64 = 0;

    for (ts, _, fill) in &fills {
        if *ts > latest_ts_seen {
            latest_ts_seen = *ts;
        }
        if fill.price > 0.0 {
            latest_price_by_sym.insert(fill.symbol.clone(), fill.price);
        }
        let month_prefix: String = fill.executed_at.chars().take(7).collect();
        let month_key = if month_prefix.chars().count() == 7 {
            month_prefix
        } else {
            "Unknown".to_string()
        };
        let m_entry = monthly_map
            .entry(month_key.clone())
            .or_insert(MonthlyActivityPoint {
                month: month_key,
                trades: 0,
                buys: 0,
                sells: 0,
                net_pnl: 0.0,
                fees: 0.0,
            });

        if fill.side == "dividend" {
            dividend_events += 1;
            let div_amt = if fill.price > 0.0 {
                fill.quantity.max(1.0) * fill.price
            } else {
                fill.quantity
            };
            total_dividends_usd += div_amt.max(0.0);
            continue;
        }

        total_fees_paid += fill.fee;
        m_entry.fees += fill.fee;

        let book_key = (fill.account_label.clone(), fill.symbol.clone());

        if fill.side == "buy" || fill.side == "drip" {
            buy_fills += 1;
            m_entry.buys += 1;
            m_entry.trades += 1;

            let notional = fill.quantity * fill.price;
            let rolling_med = median_f64(&buy_notionals);
            let hours_since_loss = last_loss_ts.map(|lt| ((*ts - lt).max(0) as f64) / 3600.0);
            let oversized_after_loss = hours_since_loss.is_some_and(|h| h <= 72.0)
                && rolling_med > 10.0
                && notional >= rolling_med * 1.35;

            if fill.side == "buy" && notional > 0.0 {
                buy_notionals.push(notional);
                if last_closed_was_loss == Some(true) {
                    post_loss_notionals.push(notional);
                } else if last_closed_was_loss == Some(false) {
                    post_win_notionals.push(notional);
                }
                zero_churn_buys.push((fill.symbol.clone(), fill.quantity, fill.price, fill.fee));
            }

            // Detect averaging down into a downtrend (falling knife)
            let mut is_falling_knife = false;
            if fill.side == "buy" {
                let existing_underwater = if use_acb {
                    acb_books.get(&book_key).is_some_and(|p| {
                        p.shares > 1e-9 && fill.price < (p.total_cost / p.shares) * 0.95
                    })
                } else {
                    fifo_books.get(&book_key).is_some_and(|lots| {
                        let sh: f64 = lots.iter().map(|l| l.shares).sum();
                        let cost: f64 = lots.iter().map(|l| l.shares * l.unit_cost).sum();
                        sh > 1e-9 && fill.price < (cost / sh) * 0.95
                    })
                };
                if existing_underwater {
                    if let Some(mkt) = mkt_map.get(&fill.symbol) {
                        if let Some(idx) = mkt.nearest_index(*ts) {
                            if let Some(s120) = mkt.sma_120.get(idx).copied().flatten() {
                                if mkt.candles[idx].close < s120 {
                                    is_falling_knife = true;
                                    falling_knife_buys += 1;
                                }
                            }
                        }
                    }
                }
            }

            let emotion = fill
                .emotion_tag
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Untagged".to_string());

            if use_acb {
                let pool = acb_books.entry(book_key).or_insert(AcbPool {
                    broker: fill.broker.clone(),
                    account_label: fill.account_label.clone(),
                    symbol: fill.symbol.clone(),
                    currency: fill.currency.clone(),
                    shares: 0.0,
                    total_cost: 0.0,
                    total_fees: 0.0,
                    weighted_entry_ts: *ts as f64,
                    first_entry_date: fill.executed_at.chars().take(10).collect(),
                    latest_emotion: emotion.clone(),
                    latest_hours_since_loss: hours_since_loss,
                    latest_oversized_after_loss: oversized_after_loss,
                    falling_knife_adds: 0,
                });
                let new_shares = pool.shares + fill.quantity;
                if new_shares > 0.0 {
                    pool.weighted_entry_ts = (pool.weighted_entry_ts * pool.shares
                        + (*ts as f64) * fill.quantity)
                        / new_shares;
                }
                pool.shares = new_shares;
                pool.total_cost += fill.quantity * fill.price;
                pool.total_fees += fill.fee;
                pool.latest_emotion = emotion;
                pool.latest_hours_since_loss = hours_since_loss;
                pool.latest_oversized_after_loss = oversized_after_loss;
                if is_falling_knife {
                    pool.falling_knife_adds += 1;
                }
            } else {
                fifo_books.entry(book_key).or_default().push_back(OpenLot {
                    broker: fill.broker.clone(),
                    account_label: fill.account_label.clone(),
                    symbol: fill.symbol.clone(),
                    currency: fill.currency.clone(),
                    shares: fill.quantity,
                    unit_cost: fill.price,
                    fee_per_share: if fill.quantity > 0.0 {
                        fill.fee / fill.quantity
                    } else {
                        0.0
                    },
                    entry_ts: *ts,
                    entry_date: fill.executed_at.chars().take(10).collect(),
                    emotion_tag: emotion,
                    hours_since_prior_loss: hours_since_loss,
                    was_oversized_after_loss: oversized_after_loss,
                    was_falling_knife_add: is_falling_knife,
                });
            }
            continue;
        }

        // SELL fill — match against FIFO queue or Canadian ACB pool
        sell_fills += 1;
        m_entry.sells += 1;
        m_entry.trades += 1;

        let exit_date: String = fill.executed_at.chars().take(10).collect();
        let sell_fee_per_share = if fill.quantity > 0.0 {
            fill.fee / fill.quantity
        } else {
            0.0
        };
        let sell_emotion = fill.emotion_tag.clone().filter(|s| !s.trim().is_empty());

        struct MatchedLotSlice {
            qty: f64,
            entry_px: f64,
            entry_fee: f64,
            entry_ts: i64,
            entry_date: String,
            emotion_tag: String,
            hours_since_prior_loss: Option<f64>,
            was_oversized_after_loss: bool,
            was_falling_knife: bool,
        }

        let mut matched_slices: Vec<MatchedLotSlice> = Vec::new();

        if use_acb {
            if let Some(pool) = acb_books.get_mut(&book_key) {
                if pool.shares > 1e-9 {
                    let take_qty = fill.quantity.min(pool.shares);
                    let ratio = take_qty / pool.shares;
                    let avg_cost = pool.total_cost / pool.shares;
                    let alloc_fee = pool.total_fees * ratio;
                    matched_slices.push(MatchedLotSlice {
                        qty: take_qty,
                        entry_px: avg_cost,
                        entry_fee: alloc_fee,
                        entry_ts: pool.weighted_entry_ts.round() as i64,
                        entry_date: pool.first_entry_date.clone(),
                        emotion_tag: sell_emotion
                            .clone()
                            .unwrap_or_else(|| pool.latest_emotion.clone()),
                        hours_since_prior_loss: pool.latest_hours_since_loss,
                        was_oversized_after_loss: pool.latest_oversized_after_loss,
                        was_falling_knife: pool.falling_knife_adds > 0,
                    });
                    pool.shares -= take_qty;
                    pool.total_cost -= take_qty * avg_cost;
                    pool.total_fees -= alloc_fee;
                    if pool.shares <= 1e-9 {
                        pool.shares = 0.0;
                        pool.total_cost = 0.0;
                        pool.total_fees = 0.0;
                    }
                }
            }
        } else if let Some(lots) = fifo_books.get_mut(&book_key) {
            let mut remaining = fill.quantity;
            let mut agg_qty = 0.0;
            let mut agg_cost = 0.0;
            let mut agg_entry_fee = 0.0;
            let mut weighted_ts = 0.0;
            let mut first_date = String::new();
            let mut lot_emotion = "Untagged".to_string();
            let mut hours_loss: Option<f64> = None;
            let mut oversized = false;
            let mut knife = false;

            while remaining > 1e-9 {
                let Some(front) = lots.front_mut() else {
                    break;
                };
                let take = remaining.min(front.shares);
                if first_date.is_empty() {
                    first_date = front.entry_date.clone();
                    lot_emotion = front.emotion_tag.clone();
                    hours_loss = front.hours_since_prior_loss;
                }
                oversized |= front.was_oversized_after_loss;
                knife |= front.was_falling_knife_add;
                agg_qty += take;
                agg_cost += take * front.unit_cost;
                agg_entry_fee += take * front.fee_per_share;
                weighted_ts += (front.entry_ts as f64) * take;
                front.shares -= take;
                remaining -= take;
                if front.shares <= 1e-9 {
                    lots.pop_front();
                }
            }
            if agg_qty > 1e-9 {
                matched_slices.push(MatchedLotSlice {
                    qty: agg_qty,
                    entry_px: agg_cost / agg_qty,
                    entry_fee: agg_entry_fee,
                    entry_ts: (weighted_ts / agg_qty).round() as i64,
                    entry_date: first_date,
                    emotion_tag: sell_emotion.clone().unwrap_or(lot_emotion),
                    hours_since_prior_loss: hours_loss,
                    was_oversized_after_loss: oversized,
                    was_falling_knife: knife,
                });
            }
        }

        for MatchedLotSlice {
            qty,
            entry_px,
            entry_fee,
            entry_ts,
            entry_date,
            emotion_tag,
            hours_since_prior_loss,
            was_oversized_after_loss,
            was_falling_knife,
        } in matched_slices
        {
            let notional_entry = qty * entry_px;
            let exit_fee = qty * sell_fee_per_share;
            let fees = entry_fee + exit_fee;
            let gross_pnl = (fill.price - entry_px) * qty;
            let net_pnl = gross_pnl - fees;
            let return_pct = if notional_entry > 1e-9 {
                (net_pnl / notional_entry) * 100.0
            } else {
                0.0
            };
            let hold_days = ((*ts - entry_ts).max(0) as f64 / 86_400.0).max(0.0);

            // Market-candle context enrichment
            let mut mae_pct = None;
            let mut mfe_pct = None;
            let mut mfe_capture_pct = None;
            let mut entry_rsi_14 = None;
            let mut entry_dist_sma50_pct = None;
            let mut entry_range_52w_pct = None;
            let mut exit_rsi_14 = None;
            let mut post_exit_10d_pct = None;
            let mut post_exit_30d_pct = None;
            let mut post_exit_60d_pct = None;

            if let Some(mkt) = mkt_map.get(&fill.symbol) {
                let e_idx = mkt.nearest_index(entry_ts);
                let x_idx = mkt.nearest_index(*ts);
                if let Some(ei) = e_idx {
                    entry_rsi_14 = mkt.rsi_14.get(ei).copied().flatten();
                    entry_dist_sma50_pct = mkt.dist_sma50_pct(ei);
                    entry_range_52w_pct = mkt.range_52w_pct(ei);
                }
                if let Some(xi) = x_idx {
                    exit_rsi_14 = mkt.rsi_14.get(xi).copied().flatten();
                    post_exit_10d_pct = mkt.post_exit_drift_pct(xi, fill.price, 10);
                    post_exit_30d_pct = mkt.post_exit_drift_pct(xi, fill.price, 30);
                    post_exit_60d_pct = mkt.post_exit_drift_pct(xi, fill.price, 60);
                }
                if let (Some(ei), Some(xi)) = (e_idx, x_idx) {
                    if let Some((mae, mfe)) = mkt.mae_mfe_pct(ei, xi, entry_px) {
                        mae_pct = Some(mae);
                        mfe_pct = Some(mfe);
                        if mfe > 1.0 && net_pnl > 0.0 {
                            mfe_capture_pct = Some(((return_pct / mfe) * 100.0).clamp(0.0, 150.0));
                        }
                    }
                }
            }

            let mut tags: Vec<String> = Vec::new();
            let is_fomo = entry_rsi_14.is_some_and(|r| r >= 68.0)
                || entry_dist_sma50_pct.is_some_and(|d| d >= 12.0)
                || entry_range_52w_pct.is_some_and(|p| p >= 92.0);
            if is_fomo {
                tags.push("FOMO_CHASE".to_string());
            }
            if hours_since_prior_loss.is_some_and(|h| h <= 48.0) || was_oversized_after_loss {
                tags.push("REVENGE_TILT".to_string());
            }
            if net_pnl < 0.0
                && exit_rsi_14.is_some_and(|r| r <= 35.0)
                && post_exit_30d_pct.is_none_or(|d| d >= 4.0)
            {
                tags.push("PANIC_CAPITULATION".to_string());
            }
            if was_falling_knife {
                tags.push("FALLING_KNIFE_AVG_DOWN".to_string());
            }

            m_entry.net_pnl += net_pnl;
            if net_pnl < 0.0 {
                last_loss_ts = Some(*ts);
                last_closed_was_loss = Some(true);
            } else {
                last_closed_was_loss = Some(false);
            }

            round_trips.push(RoundTripTradeAnalysis {
                id: round_trips.len() + 1,
                broker: fill.broker.clone(),
                account_label: fill.account_label.clone(),
                symbol: fill.symbol.clone(),
                currency: fill.currency.clone(),
                entry_date,
                exit_date: exit_date.clone(),
                hold_days,
                quantity: qty,
                entry_price: entry_px,
                exit_price: fill.price,
                notional_entry,
                fees_paid: fees,
                net_pnl,
                return_pct,
                mae_pct,
                mfe_pct,
                mfe_capture_pct,
                entry_rsi_14,
                entry_dist_sma50_pct,
                entry_range_52w_pct,
                exit_rsi_14,
                post_exit_10d_pct,
                post_exit_30d_pct,
                post_exit_60d_pct,
                hours_since_prior_loss,
                emotion_tag,
                behavior_tags: tags,
            });
        }
    }

    // Second pass for relative-hold-duration behavioral tags (Disposition Effect: Early Cut vs Baghold)
    let winner_holds: Vec<f64> = round_trips
        .iter()
        .filter(|t| t.net_pnl > 0.0)
        .map(|t| t.hold_days)
        .collect();
    let loser_holds: Vec<f64> = round_trips
        .iter()
        .filter(|t| t.net_pnl < 0.0)
        .map(|t| t.hold_days)
        .collect();
    let avg_winner_hold_days = if winner_holds.is_empty() {
        0.0
    } else {
        winner_holds.iter().sum::<f64>() / winner_holds.len() as f64
    };
    let avg_loser_hold_days = if loser_holds.is_empty() {
        0.0
    } else {
        loser_holds.iter().sum::<f64>() / loser_holds.len() as f64
    };

    for t in &mut round_trips {
        if t.net_pnl > 0.0 {
            let low_capture = t.mfe_capture_pct.is_some_and(|c| c < 48.0);
            let left_upside = t.post_exit_30d_pct.is_some_and(|d| d >= 8.0);
            if low_capture || (left_upside && t.hold_days < avg_loser_hold_days.max(10.0)) {
                t.behavior_tags.push("EARLY_PROFIT_CUT".to_string());
            }
        } else if t.net_pnl < 0.0
            && avg_winner_hold_days > 0.5
            && t.hold_days >= avg_winner_hold_days * 1.6
            && t.return_pct <= -7.0
        {
            t.behavior_tags.push("LOSS_AVERSION_BAGHOLD".to_string());
        }
        if t.behavior_tags.is_empty() {
            t.behavior_tags.push("DISCIPLINED".to_string());
        }
    }

    // Build open positions summary
    let mut open_positions: Vec<OpenBehavioralPosition> = Vec::new();
    let ref_now_ts = mkt_map
        .values()
        .filter_map(|m| m.candles.last().map(|c| c.timestamp))
        .max()
        .unwrap_or(latest_ts_seen);

    if use_acb {
        for pool in acb_books.values() {
            if pool.shares <= 1e-6 {
                continue;
            }
            let avg_cost = pool.total_cost / pool.shares;
            let mkt = mkt_map.get(&pool.symbol);
            let latest_px = mkt
                .and_then(|m| m.candles.last().map(|c| c.close))
                .or_else(|| latest_price_by_sym.get(&pool.symbol).copied())
                .unwrap_or(avg_cost);
            let mv = pool.shares * latest_px;
            let unrl = mv - pool.total_cost - pool.total_fees;
            let unrl_pct = if pool.total_cost > 1e-9 {
                (unrl / pool.total_cost) * 100.0
            } else {
                0.0
            };
            let hold_days =
                ((ref_now_ts - pool.weighted_entry_ts.round() as i64).max(0) as f64) / 86_400.0;
            let latest_rsi = mkt.and_then(|m| m.rsi_14.last().copied().flatten());
            let above_sma120 = mkt.and_then(|m| {
                let s120 = m.sma_120.last().copied().flatten()?;
                let px = m.candles.last()?.close;
                Some(px >= s120)
            });
            open_positions.push(OpenBehavioralPosition {
                broker: pool.broker.clone(),
                account_label: pool.account_label.clone(),
                symbol: pool.symbol.clone(),
                currency: pool.currency.clone(),
                shares: pool.shares,
                avg_cost,
                latest_price: latest_px,
                market_value: mv,
                unrealized_pnl: unrl,
                unrealized_pct: unrl_pct,
                hold_days,
                avg_down_falling_knife_count: pool.falling_knife_adds,
                latest_rsi_14: latest_rsi,
                above_sma120,
            });
        }
    } else {
        for lots in fifo_books.values() {
            let total_sh: f64 = lots.iter().map(|l| l.shares).sum();
            if total_sh <= 1e-6 {
                continue;
            }
            let first = &lots[0];
            let total_cost: f64 = lots.iter().map(|l| l.shares * l.unit_cost).sum();
            let total_fee: f64 = lots.iter().map(|l| l.shares * l.fee_per_share).sum();
            let avg_cost = total_cost / total_sh;
            let weighted_ts: f64 = lots
                .iter()
                .map(|l| (l.entry_ts as f64) * l.shares)
                .sum::<f64>()
                / total_sh;
            let knife_cnt = lots.iter().filter(|l| l.was_falling_knife_add).count();
            let mkt = mkt_map.get(&first.symbol);
            let latest_px = mkt
                .and_then(|m| m.candles.last().map(|c| c.close))
                .or_else(|| latest_price_by_sym.get(&first.symbol).copied())
                .unwrap_or(avg_cost);
            let mv = total_sh * latest_px;
            let unrl = mv - total_cost - total_fee;
            let unrl_pct = if total_cost > 1e-9 {
                (unrl / total_cost) * 100.0
            } else {
                0.0
            };
            let hold_days = ((ref_now_ts - weighted_ts.round() as i64).max(0) as f64) / 86_400.0;
            let latest_rsi = mkt.and_then(|m| m.rsi_14.last().copied().flatten());
            let above_sma120 = mkt.and_then(|m| {
                let s120 = m.sma_120.last().copied().flatten()?;
                let px = m.candles.last()?.close;
                Some(px >= s120)
            });
            open_positions.push(OpenBehavioralPosition {
                broker: first.broker.clone(),
                account_label: first.account_label.clone(),
                symbol: first.symbol.clone(),
                currency: first.currency.clone(),
                shares: total_sh,
                avg_cost,
                latest_price: latest_px,
                market_value: mv,
                unrealized_pnl: unrl,
                unrealized_pct: unrl_pct,
                hold_days,
                avg_down_falling_knife_count: knife_cnt,
                latest_rsi_14: latest_rsi,
                above_sma120,
            });
        }
    }
    open_positions.sort_by(|a, b| {
        b.market_value
            .partial_cmp(&a.market_value)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    // Zero-churn counterfactual: if every buy fill had been held until latest spot price
    let mut zero_churn_hold_pnl = 0.0f64;
    for (sym, qty, buy_px, fee) in &zero_churn_buys {
        let latest_px = mkt_map
            .get(sym)
            .and_then(|m| m.candles.last().map(|c| c.close))
            .or_else(|| latest_price_by_sym.get(sym).copied())
            .unwrap_or(*buy_px);
        zero_churn_hold_pnl += (latest_px - *buy_px) * *qty - *fee;
    }

    // Core aggregate stats
    let closed_n = round_trips.len();
    let winners: Vec<&RoundTripTradeAnalysis> =
        round_trips.iter().filter(|t| t.net_pnl > 0.0).collect();
    let losers: Vec<&RoundTripTradeAnalysis> =
        round_trips.iter().filter(|t| t.net_pnl < 0.0).collect();
    let win_rate_pct = if closed_n > 0 {
        (winners.len() as f64 / closed_n as f64) * 100.0
    } else {
        0.0
    };
    let gross_win: f64 = winners.iter().map(|t| t.net_pnl).sum();
    let gross_loss: f64 = losers.iter().map(|t| t.net_pnl.abs()).sum();
    let profit_factor = if gross_loss > 1e-9 {
        (gross_win / gross_loss).min(99.0)
    } else if gross_win > 0.0 {
        99.0
    } else {
        0.0
    };
    let realized_net_pnl: f64 = round_trips.iter().map(|t| t.net_pnl).sum();
    let unrealized_net_pnl: f64 = open_positions.iter().map(|p| p.unrealized_pnl).sum();
    let total_net_pnl = realized_net_pnl + unrealized_net_pnl;
    let churn_alpha_vs_hold_usd = total_net_pnl - zero_churn_hold_pnl;

    let avg_winner_pct = if winners.is_empty() {
        0.0
    } else {
        winners.iter().map(|t| t.return_pct).sum::<f64>() / winners.len() as f64
    };
    let avg_loser_pct = if losers.is_empty() {
        0.0
    } else {
        losers.iter().map(|t| t.return_pct).sum::<f64>() / losers.len() as f64
    };
    let payoff_ratio = if avg_loser_pct.abs() > 1e-6 {
        avg_winner_pct / avg_loser_pct.abs()
    } else if avg_winner_pct > 0.0 {
        5.0
    } else {
        0.0
    };
    let disposition_hold_ratio = if avg_winner_hold_days > 0.05 {
        avg_loser_hold_days / avg_winner_hold_days
    } else if avg_loser_hold_days > 0.0 {
        avg_loser_hold_days
    } else {
        1.0
    };

    let mfe_caps: Vec<f64> = round_trips
        .iter()
        .filter_map(|t| t.mfe_capture_pct)
        .collect();
    let avg_mfe_capture_pct = if mfe_caps.is_empty() {
        None
    } else {
        Some(mfe_caps.iter().sum::<f64>() / mfe_caps.len() as f64)
    };
    let maes: Vec<f64> = round_trips.iter().filter_map(|t| t.mae_pct).collect();
    let avg_mae_pct = if maes.is_empty() {
        None
    } else {
        Some(maes.iter().sum::<f64>() / maes.len() as f64)
    };

    // Tilt / Revenge stats
    let tilt_trades: Vec<&RoundTripTradeAnalysis> = round_trips
        .iter()
        .filter(|t| t.behavior_tags.iter().any(|b| b == "REVENGE_TILT"))
        .collect();
    let calm_trades: Vec<&RoundTripTradeAnalysis> = round_trips
        .iter()
        .filter(|t| !t.behavior_tags.iter().any(|b| b == "REVENGE_TILT"))
        .collect();
    let tilt_win_rate_pct = if tilt_trades.is_empty() {
        0.0
    } else {
        (tilt_trades.iter().filter(|t| t.net_pnl > 0.0).count() as f64 / tilt_trades.len() as f64)
            * 100.0
    };
    let calm_win_rate_pct = if calm_trades.is_empty() {
        0.0
    } else {
        (calm_trades.iter().filter(|t| t.net_pnl > 0.0).count() as f64 / calm_trades.len() as f64)
            * 100.0
    };
    let tilt_net_pnl: f64 = tilt_trades.iter().map(|t| t.net_pnl).sum();

    // FOMO stats
    let fomo_trades: Vec<&RoundTripTradeAnalysis> = round_trips
        .iter()
        .filter(|t| t.behavior_tags.iter().any(|b| b == "FOMO_CHASE"))
        .collect();
    let pullback_trades: Vec<&RoundTripTradeAnalysis> = round_trips
        .iter()
        .filter(|t| t.entry_rsi_14.is_some() && !t.behavior_tags.iter().any(|b| b == "FOMO_CHASE"))
        .collect();
    let fomo_win_rate_pct = if fomo_trades.is_empty() {
        0.0
    } else {
        (fomo_trades.iter().filter(|t| t.net_pnl > 0.0).count() as f64 / fomo_trades.len() as f64)
            * 100.0
    };
    let pullback_win_rate_pct = if pullback_trades.is_empty() {
        0.0
    } else {
        (pullback_trades.iter().filter(|t| t.net_pnl > 0.0).count() as f64
            / pullback_trades.len() as f64)
            * 100.0
    };
    let fomo_net_pnl: f64 = fomo_trades.iter().map(|t| t.net_pnl).sum();

    // Panic selling & post-exit regret
    let panic_exits: Vec<&RoundTripTradeAnalysis> = round_trips
        .iter()
        .filter(|t| t.behavior_tags.iter().any(|b| b == "PANIC_CAPITULATION"))
        .collect();
    let loss_post30: Vec<f64> = losers.iter().filter_map(|t| t.post_exit_30d_pct).collect();
    let win_post30: Vec<f64> = winners.iter().filter_map(|t| t.post_exit_30d_pct).collect();
    let avg_post_exit_30d_after_loss_pct = if loss_post30.is_empty() {
        None
    } else {
        Some(loss_post30.iter().sum::<f64>() / loss_post30.len() as f64)
    };
    let avg_post_exit_30d_after_win_pct = if win_post30.is_empty() {
        None
    } else {
        Some(win_post30.iter().sum::<f64>() / win_post30.len() as f64)
    };
    let estimated_panic_regret_usd: f64 = panic_exits
        .iter()
        .map(|t| {
            let rebound = t.post_exit_30d_pct.unwrap_or(0.0).max(0.0) / 100.0;
            t.quantity * t.exit_price * rebound
        })
        .sum();

    // Position sizing CV & post-loss size escalation
    let mean_notional = if buy_notionals.is_empty() {
        0.0
    } else {
        buy_notionals.iter().sum::<f64>() / buy_notionals.len() as f64
    };
    let sizing_cv_pct = if buy_notionals.len() >= 2 && mean_notional > 1e-6 {
        let var = buy_notionals
            .iter()
            .map(|x| (x - mean_notional).powi(2))
            .sum::<f64>()
            / buy_notionals.len() as f64;
        (var.sqrt() / mean_notional) * 100.0
    } else {
        0.0
    };
    let avg_post_loss_notional = if post_loss_notionals.is_empty() {
        mean_notional
    } else {
        post_loss_notionals.iter().sum::<f64>() / post_loss_notionals.len() as f64
    };
    let avg_post_win_notional = if post_win_notionals.is_empty() {
        mean_notional
    } else {
        post_win_notionals.iter().sum::<f64>() / post_win_notionals.len() as f64
    };
    let post_loss_size_ratio = if avg_post_win_notional > 1e-6 {
        avg_post_loss_notional / avg_post_win_notional
    } else {
        1.0
    };

    let market_enriched_trades = round_trips
        .iter()
        .filter(|t| t.entry_rsi_14.is_some() || t.mfe_pct.is_some())
        .count();

    // Build 6 Behavioral Bias Cards with deterministic 0-100 health scores
    let mut bias_cards: Vec<BehavioralBiasCard> = Vec::new();
    let mut guardrails: Vec<String> = Vec::new();

    // 1. Disposition Effect
    let disp_score = if closed_n < 2 {
        75.0
    } else {
        let hold_pen = ((disposition_hold_ratio - 1.0).max(0.0) * 26.0).min(55.0);
        let payoff_pen = ((1.2 - payoff_ratio).max(0.0) * 35.0).min(35.0);
        let mfe_pen = avg_mfe_capture_pct
            .map(|c| ((60.0 - c).max(0.0) * 0.6).min(20.0))
            .unwrap_or(0.0);
        (100.0 - hold_pen - payoff_pen - mfe_pen).clamp(10.0, 100.0)
    };
    let early_cut_drag: f64 = round_trips
        .iter()
        .filter(|t| t.behavior_tags.iter().any(|b| b == "EARLY_PROFIT_CUT"))
        .map(|t| {
            let extra_pct = t
                .mfe_pct
                .map(|m| (m * 0.70 - t.return_pct).max(0.0))
                .or_else(|| t.post_exit_30d_pct.map(|d| d.max(0.0)))
                .unwrap_or(0.0);
            t.notional_entry * (extra_pct / 100.0)
        })
        .sum();
    bias_cards.push(BehavioralBiasCard {
        id: "disposition_effect".to_string(),
        title: "Disposition Effect (Cut Winners / Hold Losers)".to_string(),
        severity: if disp_score >= 70.0 {
            "healthy"
        } else if disp_score >= 45.0 {
            "watch"
        } else {
            "critical"
        }
        .to_string(),
        score_0_to_100: disp_score,
        headline_metric: format!(
            "Losers held {:.1}d vs Winners {:.1}d ({:.2}x ratio)",
            avg_loser_hold_days, avg_winner_hold_days, disposition_hold_ratio
        ),
        estimated_dollar_impact: -early_cut_drag,
        evidence: format!(
            "Avg Win {:+.1}% vs Avg Loss {:.1}% (Payoff {:.2}x){}.",
            avg_winner_pct,
            avg_loser_pct,
            payoff_ratio,
            avg_mfe_capture_pct
                .map(|c| format!(" · Captured {:.0}% of intra-trade MFE", c))
                .unwrap_or_default()
        ),
        coaching_rule: if disposition_hold_ratio > 1.35 || payoff_ratio < 1.0 {
            let r = format!(
                "Use an ATR trailing stop on winners instead of taking fixed early profits, and cap losing holds before {:.0} days.",
                (avg_winner_hold_days * 1.25).max(14.0)
            );
            guardrails.push(r.clone());
            r
        } else {
            "Healthy asymmetry — winners are allowed sufficient room relative to losing exits."
                .to_string()
        },
    });

    // 2. Revenge Trading & Tilt Clusters
    let tilt_score = if closed_n == 0 {
        85.0
    } else {
        let rate = tilt_trades.len() as f64 / closed_n.max(1) as f64;
        let loss_pen = if tilt_net_pnl < 0.0 { 22.0 } else { 0.0 };
        let size_pen = ((post_loss_size_ratio - 1.15).max(0.0) * 40.0).min(25.0);
        (100.0 - rate * 140.0 - loss_pen - size_pen).clamp(10.0, 100.0)
    };
    bias_cards.push(BehavioralBiasCard {
        id: "revenge_tilt".to_string(),
        title: "Revenge Trading & Post-Loss Tilt".to_string(),
        severity: if tilt_score >= 75.0 {
            "healthy"
        } else if tilt_score >= 50.0 {
            "watch"
        } else {
            "critical"
        }
        .to_string(),
        score_0_to_100: tilt_score,
        headline_metric: format!(
            "{} tilt re-entries ({:.0}% win vs {:.0}% calm)",
            tilt_trades.len(),
            tilt_win_rate_pct,
            calm_win_rate_pct
        ),
        estimated_dollar_impact: tilt_net_pnl.min(0.0),
        evidence: format!(
            "Rapid <=48h or oversized entries after losses generated {:+.2} net P&L; post-loss trade size is {:.2}x post-win size.",
            tilt_net_pnl, post_loss_size_ratio
        ),
        coaching_rule: if !tilt_trades.is_empty() && tilt_net_pnl < 0.0 {
            let r = "Enforce a mandatory 48-hour cooling-off rule after any closed loss and cap next-trade size at 75% of baseline notional.".to_string();
            guardrails.push(r.clone());
            r
        } else {
            "No statistically harmful post-loss revenge clustering detected.".to_string()
        },
    });

    // 3. FOMO / Chasing Extended Breakouts
    let fomo_score = if closed_n == 0 {
        85.0
    } else {
        let rate = fomo_trades.len() as f64 / closed_n.max(1) as f64;
        let underperf = (pullback_win_rate_pct - fomo_win_rate_pct).max(0.0) * 0.45;
        let pnl_pen = if fomo_net_pnl < 0.0 { 15.0 } else { 0.0 };
        (100.0 - rate * 110.0 - underperf - pnl_pen).clamp(10.0, 100.0)
    };
    bias_cards.push(BehavioralBiasCard {
        id: "fomo_chasing".to_string(),
        title: "FOMO & Chasing Overextended Rallies".to_string(),
        severity: if fomo_score >= 75.0 {
            "healthy"
        } else if fomo_score >= 50.0 {
            "watch"
        } else {
            "critical"
        }
        .to_string(),
        score_0_to_100: fomo_score,
        headline_metric: format!(
            "{} chased buys (RSI>=68 or >12% above 50D)",
            fomo_trades.len()
        ),
        estimated_dollar_impact: fomo_net_pnl.min(0.0),
        evidence: format!(
            "FOMO entries won {:.0}% ({:+.2} P&L) compared to {:.0}% win rate on non-extended pullback buys.",
            fomo_win_rate_pct, fomo_net_pnl, pullback_win_rate_pct
        ),
        coaching_rule: if !fomo_trades.is_empty() && (fomo_net_pnl < 0.0 || fomo_win_rate_pct < pullback_win_rate_pct) {
            let r = "Stage limit alerts inside the Researcher Accumulation Band instead of market-buying when RSI(14) >= 68 or >12% above 50D SMA.".to_string();
            guardrails.push(r.clone());
            r
        } else {
            "Entry timing shows disciplined restraint against chasing parabolic spikes.".to_string()
        },
    });

    // 4. Panic Selling & Post-Exit Regret
    let panic_score = if closed_n == 0 {
        85.0
    } else {
        let rate = panic_exits.len() as f64 / closed_n.max(1) as f64;
        let rebound_pen = avg_post_exit_30d_after_loss_pct
            .map(|r| (r.max(0.0) * 2.2).min(30.0))
            .unwrap_or(0.0);
        (100.0 - rate * 150.0 - rebound_pen).clamp(10.0, 100.0)
    };
    bias_cards.push(BehavioralBiasCard {
        id: "panic_capitulation".to_string(),
        title: "Panic Selling & Post-Exit Regret".to_string(),
        severity: if panic_score >= 75.0 {
            "healthy"
        } else if panic_score >= 50.0 {
            "watch"
        } else {
            "critical"
        }
        .to_string(),
        score_0_to_100: panic_score,
        headline_metric: format!(
            "{} oversold exits · 30D post-loss drift {}",
            panic_exits.len(),
            avg_post_exit_30d_after_loss_pct
                .map(|v| format!("{:+.1}%", v))
                .unwrap_or_else(|| "N/A".to_string())
        ),
        estimated_dollar_impact: -estimated_panic_regret_usd,
        evidence: format!(
            "Estimated 30-day rebound left behind on oversold capitulation exits: {:.2}.",
            estimated_panic_regret_usd
        ),
        coaching_rule: if !panic_exits.is_empty() || avg_post_exit_30d_after_loss_pct.is_some_and(|v| v >= 6.0) {
            let r = "Pre-define thesis invalidation stops BEFORE entering; avoid panic liquidating at RSI <= 35 unless fundamentals broke.".to_string();
            guardrails.push(r.clone());
            r
        } else {
            "Exits rarely occur at panic-oversold capitulation troughs.".to_string()
        },
    });

    // 5. Overtrading & Zero-Churn Counterfactual
    let churn_score = if buy_fills == 0 {
        85.0
    } else {
        let lag_pen = if churn_alpha_vs_hold_usd < 0.0 {
            let base = zero_churn_hold_pnl.abs().max(mean_notional.max(500.0));
            ((churn_alpha_vs_hold_usd.abs() / base) * 65.0).min(55.0)
        } else {
            0.0
        };
        let fee_pen = if total_fees_paid > 0.0 && realized_net_pnl.abs() > 1.0 {
            ((total_fees_paid / realized_net_pnl.abs().max(250.0)) * 30.0).min(25.0)
        } else {
            0.0
        };
        (100.0 - lag_pen - fee_pen).clamp(15.0, 100.0)
    };
    bias_cards.push(BehavioralBiasCard {
        id: "overtrading_churn".to_string(),
        title: "Overtrading vs. Zero-Churn Buy & Hold".to_string(),
        severity: if churn_score >= 70.0 {
            "healthy"
        } else if churn_score >= 45.0 {
            "watch"
        } else {
            "critical"
        }
        .to_string(),
        score_0_to_100: churn_score,
        headline_metric: format!(
            "Active {:+.0} vs Zero-Churn Hold {:+.0} ({:+.0} diff)",
            total_net_pnl, zero_churn_hold_pnl, churn_alpha_vs_hold_usd
        ),
        estimated_dollar_impact: churn_alpha_vs_hold_usd.min(0.0),
        evidence: format!(
            "{} total fills across {} months incurred {:.2} in commissions/fees.",
            fills.len(),
            monthly_map.len().max(1),
            total_fees_paid
        ),
        coaching_rule: if churn_alpha_vs_hold_usd < -50.0 {
            let r = "Active churn lagged simply holding your own original buys — separate a Core Long-Term sleeve (no short-term selling) from a capped <=15% Tactical sleeve.".to_string();
            guardrails.push(r.clone());
            r
        } else {
            "Active timing & risk exits added value or tracked efficiently against zero-churn holding.".to_string()
        },
    });

    // 6. Position Sizing Consistency & Averaging Down
    let sizing_score = {
        let cv_pen = ((sizing_cv_pct - 45.0).max(0.0) * 0.55).min(38.0);
        let knife_pen = (falling_knife_buys as f64 * 12.0).min(36.0);
        (100.0 - cv_pen - knife_pen).clamp(15.0, 100.0)
    };
    bias_cards.push(BehavioralBiasCard {
        id: "sizing_discipline".to_string(),
        title: "Position Sizing & Falling-Knife Discipline".to_string(),
        severity: if sizing_score >= 75.0 {
            "healthy"
        } else if sizing_score >= 50.0 {
            "watch"
        } else {
            "critical"
        }
        .to_string(),
        score_0_to_100: sizing_score,
        headline_metric: format!(
            "Size CV {:.0}% · {} falling-knife adds",
            sizing_cv_pct, falling_knife_buys
        ),
        estimated_dollar_impact: 0.0,
        evidence: format!(
            "Post-loss buy size averaged {:.2}x post-win buy size; {} repeat buys added to underwater losers below 120D SMA.",
            post_loss_size_ratio, falling_knife_buys
        ),
        coaching_rule: if sizing_cv_pct > 65.0 || falling_knife_buys >= 2 {
            let r = "Standardize initial position sizing via ATR Risk Parity (equal dollar risk per stop) and forbid averaging down below the 120-day moving average.".to_string();
            guardrails.push(r.clone());
            r
        } else {
            "Position sizing remains consistent without reckless martingale escalation.".to_string()
        },
    });

    if guardrails.is_empty() {
        guardrails.push(
            "Maintain pre-trade thesis notes in your Investment Journal before every new entry and review monthly MFE capture.".to_string(),
        );
    }

    let discipline_score = (disp_score * 0.24
        + tilt_score * 0.20
        + fomo_score * 0.18
        + panic_score * 0.14
        + churn_score * 0.14
        + sizing_score * 0.10)
        .clamp(0.0, 100.0);

    let discipline_grade = match discipline_score {
        s if s >= 90.0 => "A+",
        s if s >= 82.0 => "A",
        s if s >= 74.0 => "B+",
        s if s >= 66.0 => "B",
        s if s >= 56.0 => "C+",
        s if s >= 46.0 => "C",
        s if s >= 35.0 => "D",
        _ => "F",
    }
    .to_string();

    let worst_bias = bias_cards.iter().min_by(|a, b| {
        a.score_0_to_100
            .partial_cmp(&b.score_0_to_100)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let trader_archetype = if closed_n == 0 && !open_positions.is_empty() {
        "Long-Term Accumulator (Zero Closed Churn)".to_string()
    } else if discipline_score >= 78.0 {
        "Disciplined Process Executor".to_string()
    } else {
        match worst_bias.map(|b| b.id.as_str()) {
            Some("disposition_effect") => "Premature Profit-Taker / Loss Holder".to_string(),
            Some("revenge_tilt") => "Post-Loss Tilt Re-Entrant".to_string(),
            Some("fomo_chasing") => "Breakout FOMO Chaser".to_string(),
            Some("panic_capitulation") => "Volatility-Sensitive Capitulator".to_string(),
            Some("overtrading_churn") => "High-Churn Active Rotator".to_string(),
            _ => "Developing Systematic Investor".to_string(),
        }
    };

    let headline_diagnosis = if fills.is_empty() {
        "Import your brokerage activity CSV (Wealthsimple, Questrade, IBKR, Fidelity, Schwab, Robinhood, or Coinbase) to run your full quantitative trading psychology audit.".to_string()
    } else if closed_n == 0 {
        format!(
            "Analyzed {} buy fills across {} open positions ({:+.2} unrealized P&L). Close trades or import historical sells to unlock full Disposition Effect and MAE/MFE attribution.",
            buy_fills,
            open_positions.len(),
            unrealized_net_pnl
        )
    } else if let Some(wb) = worst_bias {
        format!(
            "Discipline Score {:.0}/100 ({}) across {} closed round-trips ({:.1}% win rate, {:.2}x PF). Primary psychological leak: {} — {}.",
            discipline_score,
            discipline_grade,
            closed_n,
            win_rate_pct,
            profit_factor,
            wb.title,
            wb.headline_metric
        )
    } else {
        format!(
            "Discipline Score {:.0}/100 ({}) across {} closed round-trips.",
            discipline_score, discipline_grade, closed_n
        )
    };

    // Segmented Edge Tables
    let mut horizon_groups: HashMap<String, Vec<&RoundTripTradeAnalysis>> = HashMap::new();
    let mut dow_groups: HashMap<String, Vec<&RoundTripTradeAnalysis>> = HashMap::new();
    let mut acct_groups: HashMap<String, Vec<&RoundTripTradeAnalysis>> = HashMap::new();
    let mut broker_groups: HashMap<String, Vec<&RoundTripTradeAnalysis>> = HashMap::new();
    let mut sym_groups: HashMap<String, Vec<&RoundTripTradeAnalysis>> = HashMap::new();
    let mut emo_groups: HashMap<String, Vec<&RoundTripTradeAnalysis>> = HashMap::new();

    for t in &round_trips {
        let h_lbl = if t.hold_days < 5.0 {
            "Swing (< 5D)"
        } else if t.hold_days < 30.0 {
            "Short-Term (5–30D)"
        } else if t.hold_days < 180.0 {
            "Intermediate (30–180D)"
        } else {
            "Core Long-Term (> 180D)"
        };
        horizon_groups.entry(h_lbl.to_string()).or_default().push(t);
        let entry_ts = parse_iso_timestamp_secs(&t.entry_date);
        dow_groups
            .entry(day_of_week_label(entry_ts).to_string())
            .or_default()
            .push(t);
        acct_groups
            .entry(t.account_label.clone())
            .or_default()
            .push(t);
        broker_groups.entry(t.broker.clone()).or_default().push(t);
        sym_groups.entry(t.symbol.clone()).or_default().push(t);
        emo_groups.entry(t.emotion_tag.clone()).or_default().push(t);
    }

    // Thesis-vs-Action Drift Audit
    let mut thesis_audit: Vec<ThesisAlignmentItem> = Vec::new();
    for j in &req.journal_entries {
        let j_sym = j.symbol.trim().to_uppercase();
        if j_sym.is_empty() {
            continue;
        }
        let j_ts = parse_iso_timestamp_secs(&j.created_at);
        let sym_fills: Vec<&SyncedTradeFill> = fills
            .iter()
            .filter(|(ts, _, f)| f.symbol == j_sym && *ts >= j_ts - 7 * 86_400)
            .map(|(_, _, f)| f)
            .collect();
        let has_buy = sym_fills.iter().any(|f| f.side == "buy");
        let has_sell = sym_fills.iter().any(|f| f.side == "sell");
        let (status, detail) = if j.stance == "buy_thesis" {
            if has_buy && !has_sell {
                (
                    "ALIGNED",
                    format!("Executed buy fill(s) on {j_sym} consistent with written buy thesis."),
                )
            } else if has_sell {
                ("DRIFT", format!("Recorded a Buy thesis on {j_sym} but subsequently sold shares — review whether thesis broke or emotions intervened."))
            } else {
                (
                    "UNACTED",
                    format!("Buy thesis logged for {j_sym} with no synced fills yet."),
                )
            }
        } else if j.stance == "trim_sell" {
            if has_sell {
                (
                    "ALIGNED",
                    format!("Executed trim/sell on {j_sym} matching written exit plan."),
                )
            } else if has_buy {
                (
                    "DRIFT",
                    format!(
                        "Logged trim/exit rationale on {j_sym} but bought more shares instead."
                    ),
                )
            } else {
                (
                    "UNACTED",
                    format!("Trim note logged for {j_sym}; no synced sell yet."),
                )
            }
        } else if !sym_fills.is_empty() {
            (
                "ALIGNED",
                format!(
                    "{} synced execution(s) recorded on {j_sym} around journal review.",
                    sym_fills.len()
                ),
            )
        } else {
            (
                "UNACTED",
                format!("Monitoring note on {j_sym}; no trades executed."),
            )
        };
        thesis_audit.push(ThesisAlignmentItem {
            symbol: j_sym,
            stance: j.stance.clone(),
            title: j.title.clone(),
            journal_date: j.created_at.chars().take(10).collect(),
            status: status.to_string(),
            detail,
        });
    }

    TradingPsychologyReport {
        lot_method: lot_method_label,
        discipline_score,
        discipline_grade,
        trader_archetype,
        headline_diagnosis,
        summary: BehavioralSummaryMetrics {
            total_fills: fills.len(),
            buy_fills,
            sell_fills,
            dividend_events,
            total_dividends_usd,
            closed_round_trips: closed_n,
            open_positions_count: open_positions.len(),
            win_rate_pct,
            profit_factor,
            realized_net_pnl,
            unrealized_net_pnl,
            total_net_pnl,
            total_fees_paid,
            avg_winner_pct,
            avg_loser_pct,
            payoff_ratio,
            avg_winner_hold_days,
            avg_loser_hold_days,
            disposition_hold_ratio,
            avg_mfe_capture_pct,
            avg_mae_pct,
            tilt_trade_count: tilt_trades.len(),
            tilt_win_rate_pct,
            calm_win_rate_pct,
            tilt_net_pnl,
            fomo_trade_count: fomo_trades.len(),
            fomo_win_rate_pct,
            pullback_win_rate_pct,
            fomo_net_pnl,
            panic_exit_count: panic_exits.len(),
            avg_post_exit_30d_after_loss_pct,
            avg_post_exit_30d_after_win_pct,
            estimated_panic_regret_usd,
            zero_churn_hold_pnl,
            churn_alpha_vs_hold_usd,
            sizing_cv_pct,
            post_loss_size_ratio,
            falling_knife_buys,
            market_enriched_trades,
        },
        bias_cards,
        by_horizon: build_segment_rows(horizon_groups),
        by_day_of_week: build_segment_rows(dow_groups),
        by_account: build_segment_rows(acct_groups),
        by_broker: build_segment_rows(broker_groups),
        by_symbol: build_segment_rows(sym_groups),
        by_emotion: build_segment_rows(emo_groups),
        monthly_activity: monthly_map.into_values().collect(),
        thesis_audit,
        recommended_guardrails: guardrails,
        round_trips,
        open_positions,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_fill(
        sym: &str,
        side: &str,
        qty: f64,
        price: f64,
        fee: f64,
        date: &str,
    ) -> SyncedTradeFill {
        SyncedTradeFill {
            broker: "Wealthsimple".to_string(),
            account_label: "TFSA".to_string(),
            symbol: sym.to_string(),
            side: side.to_string(),
            quantity: qty,
            price,
            fee,
            currency: "CAD".to_string(),
            executed_at: date.to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn fifo_and_canadian_acb_conserve_exact_pnl_and_cost_basis() {
        let fills = vec![
            mk_fill("VFV.TO", "buy", 10.0, 100.0, 0.0, "2025-01-05"),
            mk_fill("VFV.TO", "buy", 10.0, 120.0, 0.0, "2025-02-05"),
            mk_fill("VFV.TO", "sell", 10.0, 130.0, 0.0, "2025-03-05"),
        ];
        // FIFO sells first 10 @ 100 -> +300 realized, remaining 10 @ 120
        let fifo = analyze_trading_psychology(&PsychologyAnalysisRequest {
            fills: fills.clone(),
            lot_method: "fifo".to_string(),
            ..Default::default()
        });
        assert!((fifo.summary.realized_net_pnl - 300.0).abs() < 1e-6);
        assert_eq!(fifo.open_positions.len(), 1);
        assert!((fifo.open_positions[0].avg_cost - 120.0).abs() < 1e-6);

        // Canadian ACB averages cost to 110 -> selling 10 @ 130 yields +200 realized, remaining 10 @ 110
        let acb = analyze_trading_psychology(&PsychologyAnalysisRequest {
            fills,
            lot_method: "acb".to_string(),
            ..Default::default()
        });
        assert!((acb.summary.realized_net_pnl - 200.0).abs() < 1e-6);
        assert_eq!(acb.open_positions.len(), 1);
        assert!((acb.open_positions[0].avg_cost - 110.0).abs() < 1e-6);
    }

    #[test]
    fn detects_disposition_effect_and_revenge_tilt_monotonically() {
        let fills = vec![
            // Quick winner cut in 2 days (+3%)
            mk_fill("SYNTH_A", "buy", 10.0, 100.0, 0.0, "2025-01-02"),
            mk_fill("SYNTH_A", "sell", 10.0, 103.0, 0.0, "2025-01-04"),
            // Loser held 30 days (-15%)
            mk_fill("SYNTH_B", "buy", 10.0, 100.0, 0.0, "2025-01-10"),
            mk_fill("SYNTH_B", "sell", 10.0, 85.0, 0.0, "2025-02-09"),
            // Immediate oversized revenge re-entry 1 day after loss -> loses again
            mk_fill("SYNTH_B", "buy", 25.0, 85.0, 0.0, "2025-02-10"),
            mk_fill("SYNTH_B", "sell", 25.0, 80.0, 0.0, "2025-02-12"),
        ];
        let rep = analyze_trading_psychology(&PsychologyAnalysisRequest {
            fills,
            lot_method: "fifo".to_string(),
            ..Default::default()
        });
        assert!(rep.summary.disposition_hold_ratio > 5.0);
        assert!(rep.summary.tilt_trade_count >= 1);
        assert!(rep.summary.tilt_net_pnl < 0.0);
        assert!(rep.discipline_score < 70.0);
    }
}
