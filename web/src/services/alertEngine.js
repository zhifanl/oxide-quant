/**
 * Non-Expiring Alerts Engine (Price, IV/Volatility, Earnings, Valuation & Technicals).
 * 100% deterministic, zero-cost client-side evaluator with snooze & re-arm support so alerts
 * never silently expire unless explicitly paused or deleted by the user.
 */

import { daysBetweenIso } from "./portfolioHealth.js";

export const ALERT_CONDITION_TYPES = [
  "price_below",
  "price_above",
  "iv_above",
  "iv_below",
  "earnings_within_days",
  "pe_below",
  "rsi_below",
  "rsi_above",
  "resistance_break",
  "support_break",
];

export const NO_THRESHOLD_CONDITIONS = new Set(["resistance_break", "support_break"]);

export function describeAlertCondition(conditionType, thresholdValue = null) {
  const hasThr =
    thresholdValue !== null &&
    thresholdValue !== undefined &&
    thresholdValue !== "" &&
    Number.isFinite(Number(thresholdValue));
  const thr = hasThr ? Number(thresholdValue) : null;

  switch (conditionType) {
    case "price_above":
      return hasThr ? `Price >= $${thr.toFixed(2)}` : "Price Above";
    case "price_below":
      return hasThr ? `Price <= $${thr.toFixed(2)}` : "Price Below";
    case "iv_above":
      return hasThr ? `IV / Vol >= ${thr.toFixed(1)}%` : "IV / Vol Above";
    case "iv_below":
      return hasThr ? `IV / Vol <= ${thr.toFixed(1)}%` : "IV / Vol Below";
    case "earnings_within_days":
      return hasThr ? `Earnings <= ${Math.round(thr)}d` : "Earnings Approaching";
    case "pe_below":
      return hasThr ? `Fwd P/E <= ${thr.toFixed(1)}x` : "Fwd P/E Below";
    case "rsi_below":
      return hasThr ? `RSI(14) <= ${Math.round(thr)}` : "RSI(14) Below";
    case "rsi_above":
      return hasThr ? `RSI(14) >= ${Math.round(thr)}` : "RSI(14) Above";
    case "resistance_break":
      return "20D Resistance Break";
    case "support_break":
      return "20D Support Break";
    default:
      return String(conditionType || "").replace(/_/g, " ");
  }
}

export function extractIsoDateFromText(text) {
  const m = String(text || "").match(/\b(\d{4}-\d{2}-\d{2})\b/);
  return m ? m[1] : "";
}

export function isAlertSnoozed(alert, nowMs = Date.now()) {
  if (!alert?.snoozed_until) return false;
  const untilMs = Date.parse(alert.snoozed_until);
  return Number.isFinite(untilMs) && untilMs > nowMs;
}

export function snoozeAlert(alert, hours = 24, nowMs = Date.now()) {
  const safeHours = Math.max(1, Math.min(720, Number(hours) || 24));
  const untilIso = new Date(nowMs + safeHours * 3_600_000).toISOString();
  return {
    ...alert,
    is_active: true,
    persistent: alert?.persistent !== false,
    triggered_at: new Date(nowMs).toISOString(),
    snoozed_until: untilIso,
  };
}

export function rearmAlert(alert) {
  return {
    ...alert,
    is_active: true,
    snoozed_until: null,
    triggered_at: null,
  };
}

function getQuote(quotesMap, symbol) {
  if (!quotesMap || !symbol) return null;
  if (typeof quotesMap.get === "function") return quotesMap.get(symbol) || null;
  return quotesMap[symbol] || null;
}

function fmtPx(n) {
  return `$${Number(n).toFixed(2)}`;
}

/**
 * Evaluate active, non-snoozed alerts against live quotes and active dossier telemetry.
 */
export function evaluateAlerts({
  alerts = [],
  quotesMap = null,
  dossier = null,
  todayIso = new Date().toISOString().slice(0, 10),
  nowMs = Date.now(),
} = {}) {
  const hits = [];

  for (const a of alerts || []) {
    if (!a || a.is_active === false) continue;
    if (isAlertSnoozed(a, nowMs)) continue;

    const sym = String(a.symbol || "").trim().toUpperCase();
    if (!sym) continue;

    const q = getQuote(quotesMap, sym);
    const dos = dossier?.symbol === sym ? dossier : null;
    const price = q?.last ?? dos?.last_price ?? null;
    const pe = q?.forward_pe ?? dos?.fundamentals?.forward_pe ?? null;
    const rsi = dos?.rsi_14 ?? null;
    const srCode = dos?.technical_guide?.sr_status_code || "";
    const ivPct =
      q?.iv_pct ??
      q?.implied_volatility_pct ??
      q?.annualized_vol_pct ??
      dos?.implied_volatility_pct ??
      dos?.annualized_volatility_pct ??
      dos?.volatility_pct ??
      null;
    const earningsDate =
      q?.earnings_date ||
      q?.next_earnings_date ||
      dos?.earnings_date ||
      dos?.fundamentals?.earnings_date ||
      extractIsoDateFromText(a.note);

    const hasThr =
      a.threshold_value !== null &&
      a.threshold_value !== undefined &&
      a.threshold_value !== "" &&
      Number.isFinite(Number(a.threshold_value));
    const thr = hasThr ? Number(a.threshold_value) : NaN;

    let matched = false;
    let detail = "";
    let category = "price";

    if (a.condition_type === "price_above" && price != null && hasThr && price >= thr) {
      matched = true;
      detail = `${sym} @ ${fmtPx(price)} >= ${fmtPx(thr)}`;
    } else if (a.condition_type === "price_below" && price != null && hasThr && price <= thr) {
      matched = true;
      detail = `${sym} @ ${fmtPx(price)} <= ${fmtPx(thr)}`;
    } else if (a.condition_type === "iv_above" && ivPct != null && hasThr && Number(ivPct) >= thr) {
      matched = true;
      category = "volatility";
      detail = `${sym} IV/Vol ${Number(ivPct).toFixed(1)}% >= ${thr.toFixed(1)}%`;
    } else if (a.condition_type === "iv_below" && ivPct != null && hasThr && Number(ivPct) > 0 && Number(ivPct) <= thr) {
      matched = true;
      category = "volatility";
      detail = `${sym} IV/Vol ${Number(ivPct).toFixed(1)}% <= ${thr.toFixed(1)}%`;
    } else if (a.condition_type === "earnings_within_days" && earningsDate && hasThr) {
      const daysUntil = daysBetweenIso(todayIso, earningsDate);
      if (daysUntil != null && daysUntil >= 0 && daysUntil <= thr) {
        matched = true;
        category = "earnings";
        detail = `${sym} earnings in ${daysUntil}d (${earningsDate.slice(0, 10)})`;
      }
    } else if (a.condition_type === "pe_below" && pe != null && hasThr && pe > 0 && pe <= thr) {
      matched = true;
      category = "valuation";
      detail = `${sym} Fwd P/E ${Number(pe).toFixed(1)}x <= ${thr.toFixed(1)}x`;
    } else if (a.condition_type === "rsi_below" && rsi != null && hasThr && rsi <= thr) {
      matched = true;
      category = "technical";
      detail = `${sym} RSI(14) ${Number(rsi).toFixed(1)} <= ${thr.toFixed(0)}`;
    } else if (a.condition_type === "rsi_above" && rsi != null && hasThr && rsi >= thr) {
      matched = true;
      category = "technical";
      detail = `${sym} RSI(14) ${Number(rsi).toFixed(1)} >= ${thr.toFixed(0)}`;
    } else if (a.condition_type === "resistance_break" && srCode === "PRIOR_RESISTANCE_BROKEN") {
      matched = true;
      category = "technical";
      detail = `${sym} broke above prior 20D resistance`;
    } else if (a.condition_type === "support_break" && srCode === "PRIOR_SUPPORT_BROKEN") {
      matched = true;
      category = "technical";
      detail = `${sym} broke below prior 20D support`;
    }

    if (matched) {
      hits.push({
        alert: a,
        detail,
        category,
        persistent: a.persistent !== false,
      });
    }
  }

  return hits;
}
