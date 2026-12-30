//! Canadian capital-gains ledger for imported broker fills.
//!
//! Implements the CRA rules a self-directed investor needs at tax season:
//! - Adjusted cost base (ACB) pooled per identical property across **all**
//!   non-registered accounts of the taxpayer (not per account, not FIFO).
//! - Registered accounts (TFSA / RRSP / RRIF / FHSA / RESP / LIRA) never create
//!   capital gains or losses and never carry an ACB.
//! - Every amount converted to CAD at the Bank of Canada daily average rate of
//!   the trade date (most recent prior business day when the date has no rate).
//! - Superficial loss (Income Tax Act s.54): a loss is denied when identical
//!   property is acquired in the 61-day window (30 days before to 30 days after
//!   the sale) in any of the taxpayer's accounts and is still held at the end
//!   of the window. Denied = loss x min(S, P, B) / S. The denied part is added
//!   to the ACB of the substituted shares when they sit in a non-registered
//!   account; when they were bought inside a registered account it is lost.
//!
//! The engine is a calculation aid. It only sees the accounts the user imported
//! (affiliated persons such as a spouse are out of scope) and flags every row
//! it cannot compute with certainty instead of guessing.

use crate::psychology::SyncedTradeFill;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const EPS: f64 = 1e-9;
const SUPERFICIAL_WINDOW_DAYS: i64 = 30;
const FX_LOOKBACK_DAYS: i64 = 7;
const CAPITAL_GAINS_INCLUSION_RATE: f64 = 0.5;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct CanadianTaxReportRequest {
    pub fills: Vec<SyncedTradeFill>,
    /// Tax year to summarise. 0 = latest year that has a disposition.
    pub tax_year: i32,
    /// Bank of Canada daily USD/CAD (CAD per 1 USD), keyed by "YYYY-MM-DD".
    pub usd_cad_rates: BTreeMap<String, f64>,
    /// Optional user overrides: account_label -> account kind id.
    pub account_types: BTreeMap<String, String>,
    /// "YYYY-MM-DD" reference date for open superficial-loss windows.
    pub as_of_date: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountKind {
    NonRegistered,
    Tfsa,
    Rrsp,
    Fhsa,
    Resp,
    OtherRegistered,
}

impl AccountKind {
    pub fn id(self) -> &'static str {
        match self {
            AccountKind::NonRegistered => "non_registered",
            AccountKind::Tfsa => "tfsa",
            AccountKind::Rrsp => "rrsp",
            AccountKind::Fhsa => "fhsa",
            AccountKind::Resp => "resp",
            AccountKind::OtherRegistered => "other_registered",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        match id.trim().to_ascii_lowercase().as_str() {
            "non_registered" => Some(AccountKind::NonRegistered),
            "tfsa" => Some(AccountKind::Tfsa),
            "rrsp" => Some(AccountKind::Rrsp),
            "fhsa" => Some(AccountKind::Fhsa),
            "resp" => Some(AccountKind::Resp),
            "other_registered" => Some(AccountKind::OtherRegistered),
            _ => None,
        }
    }

    pub fn is_registered(self) -> bool {
        self != AccountKind::NonRegistered
    }
}

/// Infer the account kind from a broker account label such as
/// "TFSA", "Wealthsimple RRSP", "Non-Registered", "Margin", "CELI".
pub fn infer_account_kind(label: &str) -> AccountKind {
    let up = label.to_ascii_uppercase();
    let compact: String = up.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    if compact.contains("NONREG") || compact.contains("UNREGISTERED") {
        return AccountKind::NonRegistered;
    }
    if compact.contains("FHSA") || compact.contains("CELIAPP") {
        return AccountKind::Fhsa;
    }
    if compact.contains("TFSA") || compact.contains("CELI") {
        return AccountKind::Tfsa;
    }
    if compact.contains("RRSP")
        || compact.contains("RRIF")
        || compact.contains("LIRA")
        || compact.contains("REER")
        || compact.contains("FERR")
        || compact.contains("SPOUSALRSP")
    {
        return AccountKind::Rrsp;
    }
    if compact.contains("RESP") || compact.contains("REEE") {
        return AccountKind::Resp;
    }
    if compact.contains("REGISTERED") {
        return AccountKind::OtherRegistered;
    }
    AccountKind::NonRegistered
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AccountClassification {
    pub account_label: String,
    pub kind: String,
    pub inferred: bool,
    pub fills: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TaxDispositionRow {
    pub date: String,
    pub symbol: String,
    pub broker: String,
    pub account_label: String,
    pub currency: String,
    pub quantity: f64,
    pub fx_rate: f64,
    pub proceeds_cad: f64,
    pub outlays_cad: f64,
    pub acb_cad: f64,
    pub gain_cad: f64,
    pub superficial_denied_cad: f64,
    pub denied_added_to_acb_cad: f64,
    pub denied_permanent_cad: f64,
    pub allowable_gain_cad: f64,
    pub superficial_window_open: bool,
    pub is_option: bool,
    pub needs_review: bool,
    pub review_reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct TaxYearSummary {
    pub tax_year: i32,
    pub dispositions: usize,
    pub proceeds_cad: f64,
    pub acb_and_outlays_cad: f64,
    pub gross_gains_cad: f64,
    pub gross_losses_cad: f64,
    pub superficial_denied_cad: f64,
    pub net_capital_gain_cad: f64,
    pub taxable_capital_gain_cad: f64,
    pub net_capital_loss_cad: f64,
    pub rows_needing_review: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OpenAcbPosition {
    pub symbol: String,
    pub shares: f64,
    pub acb_total_cad: f64,
    pub acb_per_share_cad: f64,
    pub incomplete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RepurchaseWindow {
    pub symbol: String,
    pub loss_sale_date: String,
    pub loss_cad: f64,
    pub window_closes: String,
    pub days_remaining: i64,
    pub currently_denied_cad: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CanadianTaxReport {
    pub tax_year: i32,
    pub available_years: Vec<i32>,
    pub summary: TaxYearSummary,
    pub year_summaries: Vec<TaxYearSummary>,
    pub dispositions: Vec<TaxDispositionRow>,
    pub open_positions: Vec<OpenAcbPosition>,
    pub repurchase_windows: Vec<RepurchaseWindow>,
    pub accounts: Vec<AccountClassification>,
    pub registered_fills_excluded: usize,
    pub inclusion_rate: f64,
    pub fx_source: String,
    pub warnings: Vec<String>,
}

// ---------------------------------------------------------------------------
// Date helpers (proleptic Gregorian, days since 1970-01-01)
// ---------------------------------------------------------------------------

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Parse the leading "YYYY-MM-DD" of an ISO date / timestamp.
pub fn parse_iso_day(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.len() < 10 {
        return None;
    }
    let b = s.as_bytes();
    if b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let y: i64 = s.get(0..4)?.parse().ok()?;
    let m: i64 = s.get(5..7)?.parse().ok()?;
    let d: i64 = s.get(8..10)?.parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let days = days_from_civil(y, m, d);
    // Reject impossible dates such as 2026-02-31 by round-tripping
    if civil_from_days(days) != (y, m, d) {
        return None;
    }
    Some(days)
}

pub fn format_iso_day(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

fn year_of(days: i64) -> i32 {
    civil_from_days(days).0 as i32
}

fn round_cents(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// OCC-style option symbol, e.g. "NBIS261113P00160000" or "AAPL 260116C00200000".
pub fn looks_like_option_symbol(sym: &str) -> bool {
    let compact: String = sym.chars().filter(|c| !c.is_whitespace()).collect();
    let b = compact.as_bytes();
    if b.len() < 16 {
        return false;
    }
    let tail = &b[b.len() - 15..];
    let date_ok = tail[0..6].iter().all(|c| c.is_ascii_digit());
    let cp_ok = tail[6] == b'C' || tail[6] == b'P';
    let strike_ok = tail[7..15].iter().all(|c| c.is_ascii_digit());
    let root = &b[..b.len() - 15];
    let root_ok = !root.is_empty()
        && root.len() <= 6
        && root.iter().all(|c| c.is_ascii_uppercase() || *c == b'.');
    date_ok && cp_ok && strike_ok && root_ok
}

struct FxTable {
    usd: Vec<(i64, f64)>,
}

impl FxTable {
    fn new(rates: &BTreeMap<String, f64>) -> Self {
        let mut usd: Vec<(i64, f64)> = rates
            .iter()
            .filter_map(|(k, v)| {
                let d = parse_iso_day(k)?;
                (v.is_finite() && *v > 0.0).then_some((d, *v))
            })
            .collect();
        usd.sort_by_key(|(d, _)| *d);
        Self { usd }
    }

    /// CAD per one unit of `currency` on `day` (latest prior business day within the lookback).
    fn rate(&self, currency: &str, day: i64) -> Option<f64> {
        match currency.trim().to_ascii_uppercase().as_str() {
            "CAD" | "" => Some(1.0),
            "USD" => {
                let idx = self.usd.partition_point(|(d, _)| *d <= day);
                if idx == 0 {
                    return None;
                }
                let (d, r) = self.usd[idx - 1];
                (day - d <= FX_LOOKBACK_DAYS).then_some(r)
            }
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
struct NormFill {
    idx: usize,
    day: i64,
    sort_key: String,
    broker: String,
    account_label: String,
    kind: AccountKind,
    symbol: String,
    side: Side,
    quantity: f64,
    price: f64,
    fee: f64,
    currency: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Side {
    Acquire,
    Dispose,
}

#[derive(Debug, Default, Clone)]
struct Pool {
    shares: f64,
    cost_cad: f64,
    incomplete: bool,
}

pub fn build_canadian_tax_report(req: &CanadianTaxReportRequest) -> CanadianTaxReport {
    let fx = FxTable::new(&req.usd_cad_rates);
    let mut warnings: Vec<String> = Vec::new();

    // 1. Classify accounts (user override wins over label inference)
    let mut account_stats: BTreeMap<String, (AccountKind, bool, usize)> = BTreeMap::new();
    for f in &req.fills {
        let label = f.account_label.trim().to_string();
        let entry = account_stats.entry(label.clone()).or_insert_with(|| {
            match req
                .account_types
                .get(&label)
                .and_then(|id| AccountKind::from_id(id))
            {
                Some(kind) => (kind, false, 0),
                None => (infer_account_kind(&label), true, 0),
            }
        });
        entry.2 += 1;
    }

    // 2. Normalise fills (skip cash dividends; DRIP is an acquisition)
    let mut fills: Vec<NormFill> = Vec::new();
    let mut bad_dates = 0usize;
    for (idx, f) in req.fills.iter().enumerate() {
        let side = match f.side.trim().to_ascii_lowercase().as_str() {
            "buy" | "drip" => Side::Acquire,
            "sell" => Side::Dispose,
            _ => continue,
        };
        let qty = f.quantity.abs();
        if !(qty.is_finite() && qty > EPS) || f.symbol.trim().is_empty() {
            continue;
        }
        let Some(day) = parse_iso_day(&f.executed_at) else {
            bad_dates += 1;
            continue;
        };
        let label = f.account_label.trim().to_string();
        let kind = account_stats
            .get(&label)
            .map(|(k, _, _)| *k)
            .unwrap_or(AccountKind::NonRegistered);
        fills.push(NormFill {
            idx,
            day,
            sort_key: f.executed_at.trim().to_string(),
            broker: f.broker.clone(),
            account_label: label,
            kind,
            symbol: f.symbol.trim().to_ascii_uppercase(),
            side,
            quantity: qty,
            price: if f.price.is_finite() {
                f.price.abs()
            } else {
                0.0
            },
            fee: if f.fee.is_finite() { f.fee.abs() } else { 0.0 },
            currency: f.currency.trim().to_ascii_uppercase(),
        });
    }
    if bad_dates > 0 {
        warnings.push(format!(
            "{bad_dates} fill(s) skipped because the trade date could not be read."
        ));
    }
    // Chronological; acquisitions before dispositions on the same timestamp keep pools non-negative
    fills.sort_by(|a, b| {
        a.day
            .cmp(&b.day)
            .then_with(|| a.sort_key.cmp(&b.sort_key))
            .then_with(|| (a.side == Side::Dispose).cmp(&(b.side == Side::Dispose)))
            .then_with(|| a.idx.cmp(&b.idx))
    });

    // 3. Per-symbol acquisition list & signed position deltas across ALL accounts (incl. registered)
    let mut acquisitions: HashMap<String, Vec<(i64, f64, bool)>> = HashMap::new(); // (day, qty, registered)
    let mut deltas: HashMap<String, Vec<(i64, f64, bool)>> = HashMap::new(); // (day, signed_qty, registered)
    for f in &fills {
        let signed = if f.side == Side::Acquire {
            f.quantity
        } else {
            -f.quantity
        };
        let is_reg = f.kind.is_registered();
        deltas
            .entry(f.symbol.clone())
            .or_default()
            .push((f.day, signed, is_reg));
        if f.side == Side::Acquire {
            acquisitions
                .entry(f.symbol.clone())
                .or_default()
                .push((f.day, f.quantity, is_reg));
        }
    }
    let holdings_at_end_of = |symbol: &str, day: i64| -> (f64, f64) {
        let (all, nonreg) = deltas
            .get(symbol)
            .map(|v| {
                v.iter()
                    .filter(|(d, _, _)| *d <= day)
                    .fold((0.0, 0.0), |(tot, nr), (_, q, is_reg)| {
                        (tot + q, if *is_reg { nr } else { nr + q })
                    })
            })
            .unwrap_or((0.0, 0.0));
        (all.max(0.0), nonreg.max(0.0))
    };

    let as_of_day = parse_iso_day(&req.as_of_date)
        .or_else(|| fills.iter().map(|f| f.day).max())
        .unwrap_or(0);

    // 4. Walk non-registered fills chronologically through pooled ACB books
    let mut pools: BTreeMap<String, Pool> = BTreeMap::new();
    let mut all_rows: Vec<(i64, TaxDispositionRow)> = Vec::new();
    let mut windows: Vec<RepurchaseWindow> = Vec::new();
    let mut registered_excluded = 0usize;
    let mut fx_missing = 0usize;
    let mut unsupported_ccy: BTreeSet<String> = BTreeSet::new();

    for f in &fills {
        if f.kind.is_registered() {
            registered_excluded += 1;
            continue;
        }
        let is_option = looks_like_option_symbol(&f.symbol);
        let rate = fx.rate(&f.currency, f.day);
        if rate.is_none() {
            if f.currency == "USD" {
                fx_missing += 1;
            } else {
                unsupported_ccy.insert(f.currency.clone());
            }
        }
        let pool = pools.entry(f.symbol.clone()).or_default();

        match f.side {
            Side::Acquire => {
                pool.shares += f.quantity;
                match rate {
                    Some(r) => pool.cost_cad += (f.quantity * f.price + f.fee) * r,
                    None => pool.incomplete = true,
                }
            }
            Side::Dispose => {
                let mut reasons: Vec<String> = Vec::new();
                let r = rate.unwrap_or(0.0);
                if rate.is_none() {
                    reasons.push(if f.currency == "USD" {
                        "missing_fx_rate".to_string()
                    } else {
                        "unsupported_currency".to_string()
                    });
                }
                if is_option {
                    reasons.push("option_contract_multiplier".to_string());
                }
                let held = pool.shares;
                let acb_out = if held > EPS {
                    pool.cost_cad * (f.quantity.min(held) / held)
                } else {
                    0.0
                };
                if f.quantity > held + 1e-6 {
                    reasons.push("sold_more_than_imported_history".to_string());
                }
                if pool.incomplete {
                    reasons.push("acb_incomplete".to_string());
                }
                pool.cost_cad = (pool.cost_cad - acb_out).max(0.0);
                pool.shares = (held - f.quantity).max(0.0);
                if pool.shares <= EPS {
                    pool.shares = 0.0;
                }

                let proceeds = f.quantity * f.price * r;
                let outlays = f.fee * r;
                let gain = proceeds - outlays - acb_out;

                // Superficial loss test
                let mut denied = 0.0;
                let mut denied_to_acb = 0.0;
                let mut denied_permanent = 0.0;
                let window_end = f.day + SUPERFICIAL_WINDOW_DAYS;
                let window_open = window_end > as_of_day;
                if gain < -EPS {
                    let (p_total, p_nonreg) = acquisitions
                        .get(&f.symbol)
                        .map(|v| {
                            v.iter()
                                .filter(|(d, _, _)| {
                                    *d >= f.day - SUPERFICIAL_WINDOW_DAYS && *d <= window_end
                                })
                                .fold((0.0, 0.0), |(t, nr), (_, q, is_reg)| {
                                    (t + q, if *is_reg { nr } else { nr + q })
                                })
                        })
                        .unwrap_or((0.0, 0.0));
                    let (b_end, b_end_nonreg) = holdings_at_end_of(&f.symbol, window_end);
                    let matched = f.quantity.min(p_total).min(b_end);
                    if matched > EPS {
                        denied = -gain * (matched / f.quantity);
                        let matched_nonreg = matched.min(p_nonreg).min(b_end_nonreg);
                        denied_to_acb = denied * (matched_nonreg / matched);
                        denied_permanent = denied - denied_to_acb;
                        pool.cost_cad += denied_to_acb;
                    }
                    if window_open {
                        windows.push(RepurchaseWindow {
                            symbol: f.symbol.clone(),
                            loss_sale_date: format_iso_day(f.day),
                            loss_cad: round_cents(-gain),
                            window_closes: format_iso_day(window_end),
                            days_remaining: (window_end - as_of_day).max(0),
                            currently_denied_cad: round_cents(denied),
                        });
                    }
                }

                if pool.shares <= EPS && pool.cost_cad <= EPS {
                    pool.incomplete = false;
                }

                all_rows.push((
                    f.day,
                    TaxDispositionRow {
                        date: format_iso_day(f.day),
                        symbol: f.symbol.clone(),
                        broker: f.broker.clone(),
                        account_label: f.account_label.clone(),
                        currency: if f.currency.is_empty() {
                            "CAD".to_string()
                        } else {
                            f.currency.clone()
                        },
                        quantity: f.quantity,
                        fx_rate: r,
                        proceeds_cad: round_cents(proceeds),
                        outlays_cad: round_cents(outlays),
                        acb_cad: round_cents(acb_out),
                        gain_cad: round_cents(gain),
                        superficial_denied_cad: round_cents(denied),
                        denied_added_to_acb_cad: round_cents(denied_to_acb),
                        denied_permanent_cad: round_cents(denied_permanent),
                        allowable_gain_cad: round_cents(gain + denied),
                        superficial_window_open: window_open && gain < -EPS,
                        is_option,
                        needs_review: !reasons.is_empty(),
                        review_reasons: reasons,
                    },
                ));
            }
        }
    }

    if fx_missing > 0 {
        warnings.push(format!(
            "{fx_missing} USD fill(s) have no Bank of Canada rate within {FX_LOOKBACK_DAYS} days; those rows are flagged for review."
        ));
    }
    if !unsupported_ccy.is_empty() {
        warnings.push(format!(
            "Currencies without a CAD conversion yet: {}. Rows in those currencies are flagged for review.",
            unsupported_ccy.into_iter().collect::<Vec<_>>().join(", ")
        ));
    }

    // 5. Year summaries
    let mut by_year: BTreeMap<i32, TaxYearSummary> = BTreeMap::new();
    for (day, row) in &all_rows {
        let y = year_of(*day);
        let s = by_year.entry(y).or_insert_with(|| TaxYearSummary {
            tax_year: y,
            ..Default::default()
        });
        s.dispositions += 1;
        s.proceeds_cad += row.proceeds_cad;
        s.acb_and_outlays_cad += row.acb_cad + row.outlays_cad;
        if row.allowable_gain_cad >= 0.0 {
            s.gross_gains_cad += row.allowable_gain_cad;
        } else {
            s.gross_losses_cad += row.allowable_gain_cad;
        }
        s.superficial_denied_cad += row.superficial_denied_cad;
        if row.needs_review {
            s.rows_needing_review += 1;
        }
    }
    for s in by_year.values_mut() {
        s.proceeds_cad = round_cents(s.proceeds_cad);
        s.acb_and_outlays_cad = round_cents(s.acb_and_outlays_cad);
        s.gross_gains_cad = round_cents(s.gross_gains_cad);
        s.gross_losses_cad = round_cents(s.gross_losses_cad);
        s.superficial_denied_cad = round_cents(s.superficial_denied_cad);
        s.net_capital_gain_cad = round_cents(s.gross_gains_cad + s.gross_losses_cad);
        if s.net_capital_gain_cad > 0.0 {
            s.taxable_capital_gain_cad =
                round_cents(s.net_capital_gain_cad * CAPITAL_GAINS_INCLUSION_RATE);
        } else {
            s.net_capital_loss_cad =
                round_cents(-s.net_capital_gain_cad * CAPITAL_GAINS_INCLUSION_RATE);
        }
    }
    let available_years: Vec<i32> = by_year.keys().rev().copied().collect();
    let tax_year = if req.tax_year > 0 {
        req.tax_year
    } else {
        available_years.first().copied().unwrap_or(0)
    };
    let summary = by_year.get(&tax_year).cloned().unwrap_or(TaxYearSummary {
        tax_year,
        ..Default::default()
    });
    let dispositions: Vec<TaxDispositionRow> = all_rows
        .into_iter()
        .filter(|(d, _)| year_of(*d) == tax_year)
        .map(|(_, r)| r)
        .collect();

    let open_positions: Vec<OpenAcbPosition> = pools
        .into_iter()
        .filter(|(_, p)| p.shares > EPS)
        .map(|(symbol, p)| OpenAcbPosition {
            acb_per_share_cad: round_cents(p.cost_cad / p.shares * 100.0) / 100.0,
            acb_total_cad: round_cents(p.cost_cad),
            shares: p.shares,
            incomplete: p.incomplete,
            symbol,
        })
        .collect();

    windows.sort_by(|a, b| a.window_closes.cmp(&b.window_closes));

    CanadianTaxReport {
        tax_year,
        available_years,
        summary,
        year_summaries: by_year.into_values().rev().collect(),
        dispositions,
        open_positions,
        repurchase_windows: windows,
        accounts: account_stats
            .into_iter()
            .map(
                |(account_label, (kind, inferred, n))| AccountClassification {
                    account_label,
                    kind: kind.id().to_string(),
                    inferred,
                    fills: n,
                },
            )
            .collect(),
        registered_fills_excluded: registered_excluded,
        inclusion_rate: CAPITAL_GAINS_INCLUSION_RATE,
        fx_source: "Bank of Canada daily average exchange rate (FXUSDCAD)".to_string(),
        warnings,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(
        acct: &str,
        sym: &str,
        side: &str,
        qty: f64,
        price: f64,
        date: &str,
        ccy: &str,
    ) -> SyncedTradeFill {
        SyncedTradeFill {
            id: format!("{acct}-{sym}-{side}-{date}"),
            broker: "Wealthsimple".to_string(),
            account_label: acct.to_string(),
            symbol: sym.to_string(),
            side: side.to_string(),
            quantity: qty,
            price,
            fee: 0.0,
            currency: ccy.to_string(),
            executed_at: date.to_string(),
            emotion_tag: None,
            notes: String::new(),
        }
    }

    fn req(fills: Vec<SyncedTradeFill>) -> CanadianTaxReportRequest {
        CanadianTaxReportRequest {
            fills,
            as_of_date: "2027-06-30".to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn date_helpers_round_trip_and_reject_invalid() {
        let d = parse_iso_day("2026-03-01T14:32:00Z").unwrap();
        assert_eq!(format_iso_day(d), "2026-03-01");
        assert_eq!(
            parse_iso_day("2024-02-29"),
            Some(days_from_civil(2024, 2, 29))
        );
        assert_eq!(parse_iso_day("2026-02-31"), None);
        assert_eq!(parse_iso_day("2026/03/01"), None);
        assert_eq!(parse_iso_day("bad"), None);
        assert_eq!(parse_iso_day("2026-13-01"), None);
        assert_eq!(format_iso_day(0), "1970-01-01");
        assert_eq!(format_iso_day(days_from_civil(1969, 12, 31)), "1969-12-31");
    }

    #[test]
    fn account_kinds_are_inferred_from_labels_and_ids() {
        assert_eq!(infer_account_kind("TFSA"), AccountKind::Tfsa);
        assert_eq!(infer_account_kind("Wealthsimple RRSP"), AccountKind::Rrsp);
        assert_eq!(infer_account_kind("Spousal RRSP"), AccountKind::Rrsp);
        assert_eq!(infer_account_kind("RRIF"), AccountKind::Rrsp);
        assert_eq!(infer_account_kind("CELI"), AccountKind::Tfsa);
        assert_eq!(infer_account_kind("FHSA"), AccountKind::Fhsa);
        assert_eq!(infer_account_kind("CELIAPP"), AccountKind::Fhsa);
        assert_eq!(infer_account_kind("Family RESP"), AccountKind::Resp);
        assert_eq!(
            infer_account_kind("Non-Registered"),
            AccountKind::NonRegistered
        );
        assert_eq!(infer_account_kind("Personal"), AccountKind::NonRegistered);
        assert_eq!(infer_account_kind("Margin"), AccountKind::NonRegistered);
        assert_eq!(
            infer_account_kind("Locked-in Registered"),
            AccountKind::OtherRegistered
        );
        for k in [
            AccountKind::NonRegistered,
            AccountKind::Tfsa,
            AccountKind::Rrsp,
            AccountKind::Fhsa,
            AccountKind::Resp,
            AccountKind::OtherRegistered,
        ] {
            assert_eq!(AccountKind::from_id(k.id()), Some(k));
        }
        assert_eq!(AccountKind::from_id("unknown"), None);
    }

    #[test]
    fn option_symbols_are_detected() {
        assert!(looks_like_option_symbol("NBIS261113P00160000"));
        assert!(looks_like_option_symbol("AAPL 260116C00200000"));
        assert!(looks_like_option_symbol("BRK.B270115C00500000"));
        assert!(!looks_like_option_symbol("AAPL"));
        assert!(!looks_like_option_symbol("SHOP.TO"));
        assert!(!looks_like_option_symbol("1234567261113P00160000"));
    }

    #[test]
    fn acb_is_pooled_across_non_registered_accounts() {
        let r = build_canadian_tax_report(&req(vec![
            fill(
                "Personal",
                "RY.TO",
                "buy",
                100.0,
                100.0,
                "2026-01-05",
                "CAD",
            ),
            fill("Margin", "RY.TO", "buy", 100.0, 120.0, "2026-02-05", "CAD"),
            fill(
                "Personal",
                "RY.TO",
                "sell",
                50.0,
                130.0,
                "2026-06-01",
                "CAD",
            ),
        ]));
        assert_eq!(r.tax_year, 2026);
        assert_eq!(r.dispositions.len(), 1);
        let row = &r.dispositions[0];
        // Pooled ACB = 22,000 / 200 = 110 per share
        assert_eq!(row.acb_cad, 5_500.0);
        assert_eq!(row.proceeds_cad, 6_500.0);
        assert_eq!(row.gain_cad, 1_000.0);
        assert!(!row.needs_review);
        assert_eq!(r.open_positions[0].shares, 150.0);
        assert_eq!(r.open_positions[0].acb_total_cad, 16_500.0);
        assert_eq!(r.open_positions[0].acb_per_share_cad, 110.0);
        assert_eq!(r.summary.net_capital_gain_cad, 1_000.0);
        assert_eq!(r.summary.taxable_capital_gain_cad, 500.0);
        assert_eq!(r.inclusion_rate, 0.5);
    }

    #[test]
    fn registered_accounts_never_create_gains() {
        let r = build_canadian_tax_report(&req(vec![
            fill("TFSA", "XEQT.TO", "buy", 10.0, 30.0, "2026-01-05", "CAD"),
            fill("TFSA", "XEQT.TO", "sell", 10.0, 40.0, "2026-05-05", "CAD"),
            fill("RRSP", "VFV.TO", "buy", 10.0, 100.0, "2026-01-05", "CAD"),
        ]));
        assert!(r.dispositions.is_empty());
        assert_eq!(r.registered_fills_excluded, 3);
        assert!(r.open_positions.is_empty());
        assert_eq!(r.tax_year, 0);
        assert!(r.accounts.iter().all(|a| a.kind != "non_registered"));
    }

    #[test]
    fn usd_trades_convert_at_bank_of_canada_rate_with_weekend_fallback() {
        let mut q = req(vec![
            fill("Personal", "NVDA", "buy", 10.0, 100.0, "2026-01-02", "USD"),
            // Saturday -> uses Friday 2026-03-06 rate
            fill("Personal", "NVDA", "sell", 10.0, 150.0, "2026-03-07", "USD"),
        ]);
        q.usd_cad_rates.insert("2026-01-02".to_string(), 1.40);
        q.usd_cad_rates.insert("2026-03-06".to_string(), 1.35);
        let r = build_canadian_tax_report(&q);
        let row = &r.dispositions[0];
        assert_eq!(row.fx_rate, 1.35);
        assert_eq!(row.acb_cad, 1_400.0);
        assert_eq!(row.proceeds_cad, 2_025.0);
        assert_eq!(row.gain_cad, 625.0);
        assert!(!row.needs_review);
    }

    #[test]
    fn missing_fx_and_unsupported_currency_are_flagged() {
        let r = build_canadian_tax_report(&req(vec![
            fill("Personal", "NVDA", "buy", 1.0, 100.0, "2026-01-02", "USD"),
            fill("Personal", "NVDA", "sell", 1.0, 110.0, "2026-02-02", "USD"),
            fill("Personal", "SAP", "buy", 1.0, 100.0, "2026-01-02", "EUR"),
            fill("Personal", "SAP", "sell", 1.0, 110.0, "2026-02-02", "EUR"),
        ]));
        assert_eq!(r.dispositions.len(), 2);
        assert!(r.dispositions.iter().all(|d| d.needs_review));
        assert!(r.dispositions[0]
            .review_reasons
            .contains(&"missing_fx_rate".to_string()));
        assert!(r.dispositions[1]
            .review_reasons
            .contains(&"unsupported_currency".to_string()));
        assert!(r.dispositions[0]
            .review_reasons
            .contains(&"acb_incomplete".to_string()));
        assert_eq!(r.warnings.len(), 2);
        assert_eq!(r.summary.rows_needing_review, 2);
    }

    #[test]
    fn superficial_loss_rebuy_in_non_registered_is_added_to_acb() {
        let r = build_canadian_tax_report(&req(vec![
            fill(
                "Personal",
                "SHOP.TO",
                "buy",
                100.0,
                10.0,
                "2026-01-02",
                "CAD",
            ),
            fill(
                "Personal",
                "SHOP.TO",
                "sell",
                100.0,
                8.0,
                "2026-03-01",
                "CAD",
            ),
            fill("Margin", "SHOP.TO", "buy", 100.0, 8.5, "2026-03-15", "CAD"),
        ]));
        let row = &r.dispositions[0];
        assert_eq!(row.gain_cad, -200.0);
        assert_eq!(row.superficial_denied_cad, 200.0);
        assert_eq!(row.denied_added_to_acb_cad, 200.0);
        assert_eq!(row.denied_permanent_cad, 0.0);
        assert_eq!(row.allowable_gain_cad, 0.0);
        assert!(!row.superficial_window_open);
        // Substituted shares carry the denied loss: 850 + 200
        assert_eq!(r.open_positions[0].acb_total_cad, 1_050.0);
        assert_eq!(r.summary.superficial_denied_cad, 200.0);
        assert_eq!(r.summary.net_capital_gain_cad, 0.0);
        assert!(r.repurchase_windows.is_empty());
    }

    #[test]
    fn superficial_loss_rebuy_in_tfsa_is_permanently_denied() {
        let r = build_canadian_tax_report(&req(vec![
            fill("Personal", "TD.TO", "buy", 100.0, 80.0, "2026-01-02", "CAD"),
            fill(
                "Personal",
                "TD.TO",
                "sell",
                100.0,
                70.0,
                "2026-04-01",
                "CAD",
            ),
            fill("TFSA", "TD.TO", "buy", 100.0, 71.0, "2026-04-10", "CAD"),
        ]));
        let row = &r.dispositions[0];
        assert_eq!(row.superficial_denied_cad, 1_000.0);
        assert_eq!(row.denied_permanent_cad, 1_000.0);
        assert_eq!(row.denied_added_to_acb_cad, 0.0);
        assert!(r.open_positions.is_empty());
        assert_eq!(r.summary.gross_losses_cad, 0.0);
    }

    #[test]
    fn partial_rebuy_denies_proportional_loss() {
        let r = build_canadian_tax_report(&req(vec![
            fill(
                "Personal",
                "BNS.TO",
                "buy",
                100.0,
                60.0,
                "2026-01-02",
                "CAD",
            ),
            fill(
                "Personal",
                "BNS.TO",
                "sell",
                100.0,
                50.0,
                "2026-05-01",
                "CAD",
            ),
            fill("Personal", "BNS.TO", "buy", 40.0, 51.0, "2026-05-20", "CAD"),
        ]));
        let row = &r.dispositions[0];
        assert_eq!(row.gain_cad, -1_000.0);
        assert_eq!(row.superficial_denied_cad, 400.0);
        assert_eq!(row.allowable_gain_cad, -600.0);
        assert_eq!(r.open_positions[0].acb_total_cad, 2_440.0);
        assert_eq!(r.summary.net_capital_gain_cad, -600.0);
        assert_eq!(r.summary.net_capital_loss_cad, 300.0);
        assert_eq!(r.summary.taxable_capital_gain_cad, 0.0);
    }

    #[test]
    fn rebuy_sold_before_window_end_is_not_superficial() {
        let r = build_canadian_tax_report(&req(vec![
            fill(
                "Personal",
                "ENB.TO",
                "buy",
                100.0,
                50.0,
                "2026-01-02",
                "CAD",
            ),
            fill(
                "Personal",
                "ENB.TO",
                "sell",
                100.0,
                45.0,
                "2026-06-01",
                "CAD",
            ),
            fill(
                "Personal",
                "ENB.TO",
                "buy",
                100.0,
                46.0,
                "2026-06-05",
                "CAD",
            ),
            fill(
                "Personal",
                "ENB.TO",
                "sell",
                100.0,
                47.0,
                "2026-06-20",
                "CAD",
            ),
        ]));
        assert_eq!(r.dispositions[0].superficial_denied_cad, 0.0);
        assert_eq!(r.dispositions[0].allowable_gain_cad, -500.0);
        assert_eq!(r.dispositions[1].gain_cad, 100.0);
    }

    #[test]
    fn loss_without_rebuy_is_fully_allowed() {
        let r = build_canadian_tax_report(&req(vec![
            fill("Personal", "CNQ.TO", "buy", 10.0, 50.0, "2026-01-02", "CAD"),
            fill(
                "Personal",
                "CNQ.TO",
                "sell",
                10.0,
                40.0,
                "2026-09-01",
                "CAD",
            ),
        ]));
        assert_eq!(r.dispositions[0].allowable_gain_cad, -100.0);
        assert_eq!(r.dispositions[0].superficial_denied_cad, 0.0);
    }

    #[test]
    fn open_window_is_reported_as_provisional() {
        let mut q = req(vec![
            fill("Personal", "AC.TO", "buy", 100.0, 20.0, "2026-11-02", "CAD"),
            fill(
                "Personal",
                "AC.TO",
                "sell",
                100.0,
                15.0,
                "2026-12-20",
                "CAD",
            ),
        ]);
        q.as_of_date = "2026-12-30".to_string();
        let r = build_canadian_tax_report(&q);
        let row = &r.dispositions[0];
        assert!(row.superficial_window_open);
        assert_eq!(r.repurchase_windows.len(), 1);
        let w = &r.repurchase_windows[0];
        assert_eq!(w.window_closes, "2027-01-19");
        assert_eq!(w.days_remaining, 20);
        assert_eq!(w.loss_cad, 500.0);
        assert_eq!(w.currently_denied_cad, 0.0);
    }

    #[test]
    fn oversell_and_options_are_flagged_for_review() {
        let r = build_canadian_tax_report(&req(vec![
            fill("Personal", "MSFT", "sell", 5.0, 400.0, "2026-02-02", "CAD"),
            fill(
                "Personal",
                "NBIS261113P00160000",
                "sell",
                1.0,
                3.2,
                "2026-02-03",
                "CAD",
            ),
        ]));
        assert!(r.dispositions[0]
            .review_reasons
            .contains(&"sold_more_than_imported_history".to_string()));
        assert!(r.dispositions[1].is_option);
        assert!(r.dispositions[1]
            .review_reasons
            .contains(&"option_contract_multiplier".to_string()));
        assert_eq!(r.summary.rows_needing_review, 2);
    }

    #[test]
    fn overrides_years_drip_fees_and_dividends() {
        let mut fees = fill("Joint", "XIC.TO", "buy", 10.0, 30.0, "2025-03-03", "CAD");
        fees.fee = 9.99;
        let mut sell_fee = fill("Joint", "XIC.TO", "sell", 20.0, 40.0, "2026-03-03", "CAD");
        sell_fee.fee = 5.0;
        let mut q = req(vec![
            fees,
            fill("Joint", "XIC.TO", "drip", 10.0, 32.0, "2025-06-01", "CAD"),
            fill(
                "Joint",
                "XIC.TO",
                "dividend",
                0.0,
                12.0,
                "2025-06-01",
                "CAD",
            ),
            fill("Joint", "XIC.TO", "sell", 0.0, 40.0, "2025-07-01", "CAD"),
            fill("Joint", "", "buy", 1.0, 1.0, "2025-07-01", "CAD"),
            fill("Joint", "XIC.TO", "buy", 1.0, 1.0, "not-a-date", "CAD"),
            sell_fee,
        ]);
        q.account_types
            .insert("Joint".to_string(), "non_registered".to_string());
        q.tax_year = 2025;
        let r = build_canadian_tax_report(&q);
        assert_eq!(r.tax_year, 2025);
        assert!(r.dispositions.is_empty());
        assert_eq!(r.available_years, vec![2026]);
        assert!(!r.accounts[0].inferred);
        assert!(r.warnings.iter().any(|w| w.contains("could not be read")));

        q.tax_year = 0;
        let r = build_canadian_tax_report(&q);
        assert_eq!(r.tax_year, 2026);
        let row = &r.dispositions[0];
        // ACB = 300 + 9.99 + 320 = 629.99 ; proceeds 800 ; outlays 5
        assert_eq!(row.acb_cad, 629.99);
        assert_eq!(row.outlays_cad, 5.0);
        assert_eq!(row.gain_cad, 165.01);
        assert_eq!(r.summary.acb_and_outlays_cad, 634.99);
        assert_eq!(r.year_summaries.len(), 1);
    }

    #[test]
    fn presale_nonreg_buy_then_tfsa_rebuy_does_not_orphan_acb() {
        // Bought in Personal 10 days before loss sale, sold all Personal shares, rebought in TFSA.
        // At window_end, 0 shares remain in non-registered accounts, so 100% of denied loss is permanent.
        let r = build_canadian_tax_report(&req(vec![
            fill("Personal", "TD.TO", "buy", 100.0, 80.0, "2026-03-20", "CAD"),
            fill(
                "Personal",
                "TD.TO",
                "sell",
                100.0,
                70.0,
                "2026-04-01",
                "CAD",
            ),
            fill("TFSA", "TD.TO", "buy", 100.0, 71.0, "2026-04-10", "CAD"),
            // Unrelated buy much later should not inherit orphaned ACB
            fill("Personal", "TD.TO", "buy", 10.0, 75.0, "2026-10-01", "CAD"),
        ]));
        let row = &r.dispositions[0];
        assert_eq!(row.superficial_denied_cad, 1_000.0);
        assert_eq!(row.denied_permanent_cad, 1_000.0);
        assert_eq!(row.denied_added_to_acb_cad, 0.0);
        assert_eq!(r.open_positions[0].shares, 10.0);
        assert_eq!(r.open_positions[0].acb_total_cad, 750.0);
    }

    #[test]
    fn full_close_resets_incomplete_pool_flag_for_later_clean_buys() {
        let mut q = req(vec![
            // Missing FX on first round-trip
            fill("Personal", "NVDA", "buy", 1.0, 100.0, "2025-01-02", "USD"),
            fill("Personal", "NVDA", "sell", 1.0, 110.0, "2025-02-02", "USD"),
            // Fresh clean position in 2026 with FX provided
            fill("Personal", "NVDA", "buy", 2.0, 120.0, "2026-03-02", "USD"),
        ]);
        q.usd_cad_rates.insert("2026-03-02".to_string(), 1.35);
        let r = build_canadian_tax_report(&q);
        assert_eq!(r.open_positions.len(), 1);
        assert!(!r.open_positions[0].incomplete);
        assert_eq!(r.open_positions[0].acb_total_cad, 324.0);
    }

    #[test]
    fn empty_request_returns_empty_report() {
        let r = build_canadian_tax_report(&CanadianTaxReportRequest::default());
        assert_eq!(r.tax_year, 0);
        assert!(r.dispositions.is_empty());
        assert!(r.accounts.is_empty());
        assert_eq!(r.summary, TaxYearSummary::default());
    }
}
