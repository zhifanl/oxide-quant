import assert from "node:assert/strict";
import test from "node:test";
import {
  ALERT_CONDITION_TYPES,
  describeAlertCondition,
  evaluateAlerts,
  extractIsoDateFromText,
  isAlertSnoozed,
  rearmAlert,
  snoozeAlert,
} from "../web/src/services/alertEngine.js";

test("describeAlertCondition and extractIsoDateFromText cover all alert condition types", () => {
  assert.equal(ALERT_CONDITION_TYPES.length, 10);
  assert.equal(describeAlertCondition("price_above", 250), "Price >= $250.00");
  assert.equal(describeAlertCondition("price_below", 180.5), "Price <= $180.50");
  assert.equal(describeAlertCondition("iv_above", 45), "IV / Vol >= 45.0%");
  assert.equal(describeAlertCondition("iv_below", 20), "IV / Vol <= 20.0%");
  assert.equal(describeAlertCondition("earnings_within_days", 7), "Earnings <= 7d");
  assert.equal(describeAlertCondition("pe_below", 18.5), "Fwd P/E <= 18.5x");
  assert.equal(describeAlertCondition("rsi_below", 30), "RSI(14) <= 30");
  assert.equal(describeAlertCondition("rsi_above", 70), "RSI(14) >= 70");
  assert.equal(describeAlertCondition("resistance_break"), "20D Resistance Break");
  assert.equal(describeAlertCondition("support_break"), "20D Support Break");
  assert.equal(describeAlertCondition("custom_rule"), "custom rule");
  assert.equal(extractIsoDateFromText("Q1 earnings on 2026-04-30 after close"), "2026-04-30");
  assert.equal(extractIsoDateFromText("no date here"), "");
});

test("snoozeAlert and rearmAlert keep non-expiring alerts armed while muting during snooze window", () => {
  const nowMs = Date.UTC(2026, 2, 15, 12, 0, 0);
  const base = { id: "a1", symbol: "NVDA", condition_type: "price_below", threshold_value: 150, is_active: true, persistent: true };

  assert.equal(isAlertSnoozed(base, nowMs), false);
  const snoozed = snoozeAlert(base, 24, nowMs);
  assert.equal(snoozed.is_active, true);
  assert.equal(snoozed.persistent, true);
  assert.equal(isAlertSnoozed(snoozed, nowMs + 3_600_000), true);
  assert.equal(isAlertSnoozed(snoozed, nowMs + 25 * 3_600_000), false);

  const rearmed = rearmAlert({ ...snoozed, is_active: false });
  assert.equal(rearmed.is_active, true);
  assert.equal(rearmed.snoozed_until, null);
  assert.equal(rearmed.triggered_at, null);
});

test("evaluateAlerts evaluates price, IV/vol, earnings, valuation, technicals, and snooze", () => {
  const nowMs = Date.UTC(2026, 2, 15, 16, 0, 0);
  const quotes = new Map([
    ["NVDA", { last: 145, forward_pe: 28, iv_pct: 52.4, earnings_date: "2026-03-20" }],
    ["AAPL", { last: 215, forward_pe: 24, annualized_vol_pct: 18.2 }],
  ]);
  const dossier = {
    symbol: "NVDA",
    last_price: 145,
    rsi_14: 28.4,
    technical_guide: { sr_status_code: "PRIOR_RESISTANCE_BROKEN" },
  };

  const alerts = [
    { id: "1", symbol: "NVDA", condition_type: "price_below", threshold_value: 150, is_active: true, persistent: true },
    { id: "2", symbol: "AAPL", condition_type: "price_above", threshold_value: 210, is_active: true, persistent: true },
    { id: "3", symbol: "NVDA", condition_type: "iv_above", threshold_value: 45, is_active: true, persistent: true },
    { id: "4", symbol: "AAPL", condition_type: "iv_below", threshold_value: 20, is_active: true, persistent: true },
    { id: "5", symbol: "NVDA", condition_type: "earnings_within_days", threshold_value: 7, is_active: true, persistent: true },
    { id: "6", symbol: "MSFT", condition_type: "earnings_within_days", threshold_value: 10, note: "2026-03-22 Q3 earnings", is_active: true },
    { id: "7", symbol: "AAPL", condition_type: "pe_below", threshold_value: 25, is_active: true },
    { id: "8", symbol: "NVDA", condition_type: "rsi_below", threshold_value: 30, is_active: true },
    { id: "9", symbol: "NVDA", condition_type: "resistance_break", threshold_value: null, is_active: true },
    { id: "10", symbol: "NVDA", condition_type: "price_below", threshold_value: 160, is_active: true, snoozed_until: new Date(nowMs + 3_600_000).toISOString() },
    { id: "11", symbol: "NVDA", condition_type: "price_below", threshold_value: 160, is_active: false },
  ];

  const hits = evaluateAlerts({
    alerts,
    quotesMap: quotes,
    dossier,
    todayIso: "2026-03-15",
    nowMs,
  });

  assert.equal(hits.length, 9);
  assert.ok(hits.some((h) => h.alert.id === "3" && h.category === "volatility" && h.detail.includes("52.4%")));
  assert.ok(hits.some((h) => h.alert.id === "4" && h.category === "volatility" && h.detail.includes("18.2%")));
  assert.ok(hits.some((h) => h.alert.id === "5" && h.category === "earnings" && h.detail.includes("in 5d")));
  assert.ok(hits.some((h) => h.alert.id === "6" && h.category === "earnings" && h.detail.includes("2026-03-22")));
  assert.ok(!hits.some((h) => h.alert.id === "10" || h.alert.id === "11"));

  const techHits = evaluateAlerts({
    alerts: [
      { id: "t1", symbol: "TSLA", condition_type: "rsi_above", threshold_value: 70, is_active: true },
      { id: "t2", symbol: "TSLA", condition_type: "support_break", is_active: true },
    ],
    dossier: { symbol: "TSLA", rsi_14: 74.2, technical_guide: { sr_status_code: "PRIOR_SUPPORT_BROKEN" } },
    todayIso: "2026-03-15",
    nowMs,
  });
  assert.equal(techHits.length, 2);
});
