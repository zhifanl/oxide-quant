import test from "node:test";
import assert from "node:assert/strict";
import {
  build13fInterpretation,
  compute13fLagMetrics,
} from "../web/src/services/filing13fBrief.js";

const SAMPLE_REPORT = {
  institution_name: "Berkshire Hathaway Inc",
  cik: "0001067983",
  report_period: "2026-09-30",
  filing_date: "2026-11-14",
  total_reported_value_usd: 285_000_000_000,
  qoq_aum_change_pct: 4.2,
  total_positions_count: 41,
  new_buys_count: 2,
  exited_positions_count: 1,
  call_option_positions_count: 0,
  put_option_positions_count: 1,
  concentration_metrics: {
    top5_weight_pct: 68.4,
    top10_weight_pct: 84.1,
    hhi_index: 1250,
  },
  empirical_factor_profile: {
    weighted_forward_pe: 17.8,
    weighted_roe_pct: 28.5,
    weighted_beta: 0.91,
  },
  holdings: [
    { symbol: "AAPL", weight_pct: 26.2, qoq_action: "TRIMMED" },
    { symbol: "AXP", weight_pct: 15.1, qoq_action: "HELD" },
    { symbol: "BAC", weight_pct: 11.4, qoq_action: "TRIMMED" },
    { symbol: "DPZ", weight_pct: 0.45, qoq_action: "NEW_BUY" },
    { symbol: "CB", weight_pct: 2.3, qoq_action: "ADDED" },
  ],
  top_new_buys: [{ symbol: "DPZ", weight_pct: 0.45 }],
  exited_positions: [{ symbol: "ULTA", prior_weight_pct: 0.12 }],
};

test("compute13fLagMetrics calculates filing delay, elapsed days, and freshness bands", () => {
  const fresh = compute13fLagMetrics(SAMPLE_REPORT, new Date("2026-11-18T00:00:00Z"));
  assert.equal(fresh.filingDelayDays, 45);
  assert.equal(fresh.daysSinceQuarterEnd, 49);
  assert.equal(fresh.band, "fresh");

  const aging = compute13fLagMetrics(SAMPLE_REPORT, new Date("2026-12-30T00:00:00Z"));
  assert.equal(aging.daysSinceQuarterEnd, 91);
  assert.equal(aging.band, "aging");

  const stale = compute13fLagMetrics(SAMPLE_REPORT, new Date("2027-02-01T00:00:00Z"));
  assert.equal(stale.band, "stale");

  const missing = compute13fLagMetrics({}, new Date("2026-12-30T00:00:00Z"));
  assert.equal(missing.band, "unknown");
  assert.equal(missing.filingDelayDays, null);
});

test("build13fInterpretation produces grounded Chinese and English briefs without advice", () => {
  const zh = build13fInterpretation(SAMPLE_REPORT, {
    lang: "zh",
    nowDate: new Date("2026-12-30T00:00:00Z"),
  });
  assert.equal(zh.lang, "zh");
  assert.match(zh.lag.badgeText, /距季末滞后 91 天/);
  assert.match(zh.lag.badgeText, /季后第 45 天披露/);
  assert.equal(zh.conviction.styleLabel, "高度集中重仓");
  assert.match(zh.conviction.text, /68\.4%/);
  assert.match(zh.conviction.text, /AAPL/);
  assert.match(zh.moves.text, /DPZ/);
  assert.match(zh.moves.text, /ULTA/);
  assert.match(zh.moves.text, /1 笔 Put/);
  assert.match(zh.factors.text, /17\.8x/);
  assert.match(zh.factors.text, /不构成跟随买卖建议/);
  assert.match(zh.markdownBrief, /13F 中文结构化解读/);

  const en = build13fInterpretation(SAMPLE_REPORT, {
    lang: "en",
    nowDate: new Date("2026-11-18T00:00:00Z"),
  });
  assert.equal(en.lang, "en");
  assert.match(en.lag.badgeText, /49d Since Quarter-End/);
  assert.equal(en.conviction.styleLabel, "High-Conviction Concentrated");
  assert.match(en.moves.text, /\+2 new buys/);
  assert.match(en.moves.text, /-1 full exits/);
  assert.match(en.factors.text, /not a copy-trade/i);
  assert.match(en.markdownBrief, /Form 13F-HR Brief/);
});
