import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCoachCitations,
  buildCoachDeepDiveBrief,
  buildCoachOneLineVerdict,
  enforceCoachBriefGrounding,
  extractCoachUserNumbers,
  fmtBriefUsd,
  fmtUnsignedUsd,
} from "../web/src/services/coachBrief.js";

function makeAuditedReport(overrides = {}) {
  return {
    lot_method: "acb",
    discipline_score: 52,
    discipline_grade: "C",
    trader_archetype: "Impulse Chaser",
    summary: {
      total_fills: 34,
      closed_round_trips: 14,
      open_positions_count: 3,
      win_rate_pct: 42.9,
      profit_factor: 0.84,
      total_net_pnl: -1840.5,
      realized_net_pnl: -2150.0,
      unrealized_net_pnl: 309.5,
      total_fees_paid: 112.4,
      total_dividends_usd: 48.0,
      zero_churn_hold_pnl: 960.0,
      churn_alpha_vs_hold_usd: -2800.5,
      disposition_hold_ratio: 2.35,
      avg_winner_hold_days: 4.2,
      avg_loser_hold_days: 9.9,
      avg_winner_pct: 6.4,
      avg_loser_pct: -8.9,
      avg_mfe_capture_pct: 44,
      avg_mae_pct: -11.2,
      tilt_trade_count: 4,
      tilt_net_pnl: -1420.0,
      tilt_win_rate_pct: 25,
      calm_win_rate_pct: 60,
      post_loss_size_ratio: 1.65,
      fomo_trade_count: 3,
      fomo_net_pnl: -680.0,
      fomo_win_rate_pct: 33,
      pullback_win_rate_pct: 58,
      market_enriched_trades: 12,
    },
    by_symbol: [
      { label: "NVDA", net_pnl: 1250.0, trades: 5, win_rate_pct: 80 },
      { label: "TSLA", net_pnl: -2310.0, trades: 6, win_rate_pct: 17 },
      { label: "AAPL", net_pnl: -780.5, trades: 3, win_rate_pct: 33 },
    ],
    by_horizon: [
      { label: "Swing (5-20d)", net_pnl: 1140.0, trades: 6, win_rate_pct: 67 },
      { label: "Intraday (0-1d)", net_pnl: -1950.0, trades: 5, win_rate_pct: 20 },
    ],
    by_emotion: [
      { label: "Untagged", net_pnl: -9999.0, trades: 2, win_rate_pct: 0 },
      { label: "FOMO", net_pnl: -890.0, trades: 3, win_rate_pct: 33 },
      { label: "Calm", net_pnl: 1050.0, trades: 7, win_rate_pct: 71 },
    ],
    round_trips: [
      {
        symbol: "TSLA",
        entry_date: "2026-02-02",
        exit_date: "2026-02-14",
        hold_days: 12.0,
        net_pnl: -1120.4,
        return_pct: -14.8,
        behavior_tags: ["revenge_tilt"],
      },
      {
        symbol: "NVDA",
        entry_date: "2026-01-10",
        exit_date: "2026-01-24",
        hold_days: 14.0,
        net_pnl: 980.0,
        return_pct: 18.2,
        mfe_capture_pct: 78,
        behavior_tags: [],
      },
    ],
    ...overrides,
  };
}

test("fmtBriefUsd and fmtUnsignedUsd format compact and exact USD amounts cleanly", () => {
  assert.equal(fmtBriefUsd(0), "$0.00");
  assert.equal(fmtBriefUsd(45.5), "+$45.50");
  assert.equal(fmtBriefUsd(-45.5), "-$45.50");
  assert.equal(fmtBriefUsd(1250), "+$1,250");
  assert.equal(fmtBriefUsd(-1840.5), "-$1,841");
  assert.equal(fmtBriefUsd(25400), "+$25.4K");
  assert.equal(fmtBriefUsd(-1_250_000), "-$1.25M");
  assert.equal(fmtBriefUsd(Number.NaN), "$0.00");

  assert.equal(fmtUnsignedUsd(0), "$0.00");
  assert.equal(fmtUnsignedUsd(-75.25), "$75.25");
  assert.equal(fmtUnsignedUsd(-450), "$450");
  assert.equal(fmtUnsignedUsd(14500), "$14.5K");
  assert.equal(fmtUnsignedUsd(2_500_000), "$2.50M");
});

test("extractCoachUserNumbers ranks behavioral dollar leaks and ignores untagged emotion rows", () => {
  const empty = extractCoachUserNumbers(null);
  assert.equal(empty.totalFills, 0);
  assert.equal(empty.closedTrades, 0);
  assert.equal(empty.primaryLeak, null);
  assert.equal(empty.worstSymbol, null);
  assert.equal(empty.bestSymbol, null);

  const report = makeAuditedReport();
  const u = extractCoachUserNumbers(report);
  assert.equal(u.lotMethod, "ACB");
  assert.equal(u.closedTrades, 14);
  assert.equal(u.worstSymbol.symbol, "TSLA");
  assert.equal(u.worstSymbol.net_pnl, -2310);
  assert.equal(u.bestSymbol.symbol, "NVDA");
  assert.equal(u.bestSymbol.net_pnl, 1250);
  assert.equal(u.worstTrade.symbol, "TSLA");
  assert.equal(u.worstTrade.net_pnl, -1120.4);
  assert.equal(u.bestTrade.symbol, "NVDA");
  assert.equal(u.bestTrade.mfe_capture_pct, 78);
  assert.equal(u.bestHorizon.label, "Swing (5-20d)");
  assert.equal(u.worstEmotion.label, "FOMO");

  // Ranked descending by dollarCost: churn ($2,800.5) > tilt ($1,420) > fomo ($680) > fees ($112.4) > disposition ($0)
  assert.deepEqual(
    u.rankedLeaks.map((l) => l.code),
    ["churn", "tilt", "fomo", "fees", "disposition"]
  );
  assert.equal(u.primaryLeak.code, "churn");
});

test("buildCoachCitations produces 5-6 verified clickable citations in EN and zh across ledger shapes", () => {
  const enCits = buildCoachCitations(makeAuditedReport(), "en");
  assert.equal(enCits.length, 6);
  assert.ok(enCits.every((c) => c.verified === true && c.targetId));
  assert.ok(enCits.some((c) => c.label === "Tilt Re-Entries" && c.value.includes("-$1,420")));
  assert.ok(enCits.some((c) => c.label === "Largest Drag Ticker" && c.value.includes("TSLA")));

  const zhCits = buildCoachCitations(makeAuditedReport(), "zh");
  assert.equal(zhCits.length, 6);
  assert.ok(zhCits.some((c) => c.label === "纪律评分"));
  assert.ok(zhCits.some((c) => c.label === "最大回撤标的" && c.value.includes("TSLA")));

  // No tilt, FOMO present, only profitable symbol
  const fomoOnly = makeAuditedReport({
    summary: {
      ...makeAuditedReport().summary,
      tilt_trade_count: 0,
      tilt_net_pnl: 0,
      profit_factor: 99,
    },
    by_symbol: [{ label: "MSFT", net_pnl: 900, trades: 4, win_rate_pct: 100 }],
  });
  const fomoCits = buildCoachCitations(fomoOnly, "en");
  assert.ok(fomoCits.some((c) => c.label === "FOMO Entries"));
  assert.ok(fomoCits.some((c) => c.label === "Top Contributor" && c.value.includes("MSFT")));
  assert.ok(fomoCits.some((c) => c.value.includes("∞")));

  // Clean ledger: 0 tilt, 0 fomo
  const clean = makeAuditedReport({
    summary: {
      ...makeAuditedReport().summary,
      tilt_trade_count: 0,
      fomo_trade_count: 0,
    },
  });
  const cleanEn = buildCoachCitations(clean, "en");
  const cleanZh = buildCoachCitations(clean, "zh");
  assert.ok(cleanEn.some((c) => c.value === "0 tilt / 0 FOMO"));
  assert.ok(cleanZh.some((c) => c.value === "0 笔情绪追单"));
});

test("buildCoachOneLineVerdict always cites user own numbers across all edge states (EN & zh)", () => {
  // Empty fills
  assert.ok(buildCoachOneLineVerdict({ summary: { total_fills: 0 } }, "en").includes("No synced fills"));
  assert.ok(buildCoachOneLineVerdict({ summary: { total_fills: 0 } }, "zh").includes("尚未导入成交记录"));

  // Open positions only (0 closed round-trips)
  const openOnly = {
    summary: { total_fills: 4, closed_round_trips: 0, open_positions_count: 2, unrealized_net_pnl: 320, total_fees_paid: 12 },
  };
  const openEn = buildCoachOneLineVerdict(openOnly, "en");
  const openZh = buildCoachOneLineVerdict(openOnly, "zh");
  assert.ok(openEn.includes("4 fills") && openEn.includes("+$320"));
  assert.ok(openZh.includes("4 笔成交") && openZh.includes("+$320"));

  // Primary dollar leak + worst ticker
  const report = makeAuditedReport();
  const vEn = buildCoachOneLineVerdict(report, "en");
  const vZh = buildCoachOneLineVerdict(report, "zh");
  assert.ok(vEn.includes("-$1,841") && vEn.includes("14 closed trades") && vEn.includes("TSLA"));
  assert.ok(vZh.includes("-$1,841") && vZh.includes("14 笔已平仓交易") && vZh.includes("TSLA"));

  // Disposition-only leak (dollarCost === 0)
  const dispOnly = makeAuditedReport({
    summary: {
      ...makeAuditedReport().summary,
      total_net_pnl: 500,
      zero_churn_hold_pnl: 400,
      churn_alpha_vs_hold_usd: 100,
      total_fees_paid: 10,
      tilt_trade_count: 0,
      tilt_net_pnl: 0,
      fomo_trade_count: 0,
      fomo_net_pnl: 0,
      disposition_hold_ratio: 2.1,
    },
  });
  assert.ok(buildCoachOneLineVerdict(dispOnly, "en").includes("2.10x"));
  assert.ok(buildCoachOneLineVerdict(dispOnly, "zh").includes("2.10x"));

  // Clean disciplined ledger (0 leaks)
  const clean = makeAuditedReport({
    discipline_score: 88,
    discipline_grade: "A",
    summary: {
      ...makeAuditedReport().summary,
      total_net_pnl: 3200,
      zero_churn_hold_pnl: 2800,
      churn_alpha_vs_hold_usd: 400,
      total_fees_paid: 18,
      tilt_trade_count: 0,
      tilt_net_pnl: 0,
      fomo_trade_count: 0,
      fomo_net_pnl: 0,
      disposition_hold_ratio: 1.05,
    },
  });
  const cEn = buildCoachOneLineVerdict(clean, "en");
  const cZh = buildCoachOneLineVerdict(clean, "zh");
  assert.ok(cEn.includes("88/100") && cEn.includes("+$3,200") && cEn.includes("NVDA"));
  assert.ok(cZh.includes("88/100") && cZh.includes("+$3,200") && cZh.includes("NVDA"));
});

test("buildCoachDeepDiveBrief answers every follow-up intent in EN and zh with zero emojis and no advice", () => {
  const report = makeAuditedReport();
  const questions = [
    ["", "en"],
    ["", "zh"],
    ["Where is my biggest dollar leak?", "en"],
    ["我最大的资金漏损在哪里？", "zh"],
    ["How much did revenge tilt cost?", "en"],
    ["报复性交易亏了多少？", "zh"],
    ["Am I chasing FOMO entries?", "en"],
    ["追高 FOMO 买入表现如何？", "zh"],
    ["Am I cutting winners early (disposition MFE)?", "en"],
    ["处置效应和止盈情况如何？", "zh"],
    ["Did active trading beat zero-churn hold?", "en"],
    ["频繁折腾跑赢原地持有吗？", "zh"],
  ];

  const emojiRe = /\p{Extended_Pictographic}/u;
  for (const [question, lang] of questions) {
    const brief = buildCoachDeepDiveBrief(report, { lang, question });
    assert.equal(brief.scope, "psychology");
    assert.equal(brief.user_numbers_cited, true);
    assert.ok(brief.headline.length > 20);
    assert.ok(brief.executive_summary.length > 30);
    assert.ok(brief.key_drivers.length >= 2);
    assert.ok(brief.risk_watchpoints.length >= 1);
    assert.ok(brief.citations.length >= 5);
    const fullText = [
      brief.headline,
      brief.executive_summary,
      ...brief.key_drivers,
      ...brief.risk_watchpoints,
      brief.action_plan,
    ].join(" ");
    assert.equal(emojiRe.test(fullText), false, `Found emoji in ${lang} brief for "${question}"`);
  }

  // Tone mapping across score bands + clean ledger checkpoints + open-only summary
  const cleanHigh = buildCoachDeepDiveBrief(
    makeAuditedReport({
      discipline_score: 84,
      summary: {
        ...makeAuditedReport().summary,
        total_net_pnl: 2400,
        zero_churn_hold_pnl: 2000,
        churn_alpha_vs_hold_usd: 400,
        total_fees_paid: 15,
        tilt_trade_count: 0,
        fomo_trade_count: 0,
        disposition_hold_ratio: 1.0,
      },
      by_symbol: [{ label: "NVDA", net_pnl: 2400, trades: 4, win_rate_pct: 100 }],
      by_emotion: [],
      round_trips: [{ symbol: "NVDA", entry_date: "2026-01-01", exit_date: "2026-01-10", hold_days: 9, net_pnl: 2400, return_pct: 12 }],
    }),
    { lang: "en", question: "Where is my biggest leak?" }
  );
  assert.equal(cleanHigh.stance_tone, "bullish");
  assert.ok(cleanHigh.executive_summary.includes("No material behavioral dollar leak"));
  assert.ok(cleanHigh.action_plan.includes("not financial advice"));

  const midNeutral = buildCoachDeepDiveBrief(makeAuditedReport({ discipline_score: 62 }), { lang: "en" });
  assert.equal(midNeutral.stance_tone, "neutral");

  const lowBearish = buildCoachDeepDiveBrief(makeAuditedReport({ discipline_score: 32 }), { lang: "zh" });
  assert.equal(lowBearish.stance_tone, "bearish");

  const openOnlyBrief = buildCoachDeepDiveBrief(
    { summary: { total_fills: 3, closed_round_trips: 0, open_positions_count: 1, unrealized_net_pnl: 150, total_fees_paid: 5 } },
    { lang: "en" }
  );
  assert.ok(openOnlyBrief.executive_summary.includes("3 synced fills"));
  const openOnlyZh = buildCoachDeepDiveBrief(
    { summary: { total_fills: 3, closed_round_trips: 0, open_positions_count: 1, unrealized_net_pnl: 150, total_fees_paid: 5 } },
    { lang: "zh" }
  );
  assert.ok(openOnlyZh.executive_summary.includes("3 笔成交"));
});

test("enforceCoachBriefGrounding replaces generic AI headlines with exact user-number verdict", () => {
  const report = makeAuditedReport();

  // Null input falls back cleanly
  const fromNull = enforceCoachBriefGrounding(null, report, "en");
  assert.equal(fromNull.user_numbers_cited, true);
  assert.ok(fromNull.headline.includes("-$1,841"));

  // Generic Gemini headline without user numbers -> replaced by engine verdict
  const genericAi = {
    scope: "psychology",
    source_mode: "gemini_live",
    model: "gemini-2.5-flash",
    headline: "Your trading discipline shows room for improvement over time",
    executive_summary: "Some trades lost money.",
    citations: [],
  };
  const grounded = enforceCoachBriefGrounding(genericAi, report, "en");
  assert.equal(grounded.headline_grounded_by_engine, true);
  assert.ok(grounded.headline.includes("-$1,841"));
  assert.ok(grounded.headline.includes("14 closed trades"));
  assert.equal(grounded.citations.length, 6);

  // Grounded Gemini headline citing >= 2 user numbers -> preserved verbatim
  const specificAi = {
    scope: "psychology",
    source_mode: "gemini_live",
    model: "gemini-2.5-flash",
    headline: "Verdict: -$1,841 net across 14 closed trades (42.9% win), with TSLA down -$2,310.",
    executive_summary: "Detailed ledger breakdown.",
    citations: [],
  };
  const kept = enforceCoachBriefGrounding(specificAi, report, "en");
  assert.equal(kept.headline_grounded_by_engine, false);
  assert.equal(kept.headline, specificAi.headline);
  assert.equal(kept.citations.length, 6);
});
