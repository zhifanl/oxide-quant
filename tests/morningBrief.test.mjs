import test from "node:test";
import assert from "node:assert/strict";
import {
  GAP_BASE_RATES,
  VIX_REGIME_BASE_RATES,
  buildCalendarEvents,
  buildMemberHoldingsBrief,
  buildMorningBrief,
  classifyGapBaseRate,
  classifyPreMarketVolumeQuality,
  classifyVixRegime,
  computeMarketTemperatureProxy,
  extractPreMarketMovers,
  formatMorningBriefShareText,
  nextTradingDayIso,
} from "../web/src/services/morningBrief.js";

const SAMPLE_PULSE = {
  fetched_at: "2026-12-31T14:00:00Z",
  market_status: "PRE_MKT",
  spread_10y_2y_bps: 25,
  benchmarks: [
    { label: "S&P 500", symbol: ".SPX", inspect_symbol: "SPY", last: 595.4, change_pct: 1.25, kind: "index" },
    { label: "Nasdaq Composite", symbol: ".IXIC", inspect_symbol: "QQQ", last: 515.1, change_pct: 1.62, kind: "index" },
    { label: "CBOE VIX", symbol: ".VIX", inspect_symbol: "VIXY", last: 18.4, change_pct: -4.1, kind: "vol" },
    { label: "Gold Futures", symbol: "@GC.1", inspect_symbol: "GLD", last: 245.2, change_pct: 0.35, kind: "commodity" },
  ],
  sectors: [
    { symbol: "XLK", change_pct: 1.5, ret_1d: 1.5 },
    { symbol: "XLF", change_pct: 0.8, ret_1d: 0.8 },
    { symbol: "XLE", change_pct: -0.4, ret_1d: -0.4 },
    { symbol: "XLV", change_pct: 0.2, ret_1d: 0.2 },
  ],
};

function makeQuotesMap() {
  return new Map([
    [
      "NVDA",
      {
        name: "NVIDIA Corp",
        last: 142.5,
        change_pct: 1.1,
        extended_last: 146.0,
        extended_change_pct: 2.45,
        extended_type: "Pre",
        volume: 1_200_000,
        next_earnings_date: "2026-06-15",
      },
    ],
    [
      "AAPL",
      {
        name: "Apple Inc",
        last: 230.0,
        change_pct: -0.8,
        extended_last: 228.5,
        extended_change_pct: -0.65,
        extended_type: "Pre",
        volume: 120_000,
        div_ex_date: "2026-06-16",
        dividend_yield_pct: 0.44,
      },
    ],
    [
      "SMCI",
      {
        name: "Super Micro",
        last: 40.0,
        change_pct: 3.1,
        volume: 15_000,
      },
    ],
    [
      "MSFT",
      {
        name: "Microsoft",
        last: 450.0,
        change_pct: 0.4,
        volume: null,
        next_earnings_date: "2026-06-18",
      },
    ],
  ]);
}

test("nextTradingDayIso handles weekdays and skips weekends (Fri/Sat/Sun -> Mon)", () => {
  assert.equal(nextTradingDayIso("2026-06-15"), "2026-06-16"); // Mon -> Tue
  assert.equal(nextTradingDayIso("2026-06-19"), "2026-06-22"); // Fri -> Mon
  assert.equal(nextTradingDayIso("2026-06-20"), "2026-06-22"); // Sat -> Mon
  assert.equal(nextTradingDayIso("2026-06-21"), "2026-06-22"); // Sun -> Mon
});

test("classifyPreMarketVolumeQuality distinguishes real money, moderate, thin book, and unreported", () => {
  assert.equal(classifyPreMarketVolumeQuality({ volume: 600_000, last: 20 }).tier, "real_money");
  assert.equal(classifyPreMarketVolumeQuality({ volume: 80_000, extended_last: 400 }).tier, "real_money"); // $32M
  assert.equal(classifyPreMarketVolumeQuality({ volume: 120_000, last: 20 }).tier, "moderate");
  assert.equal(classifyPreMarketVolumeQuality({ volume: 20_000, last: 300 }).tier, "moderate"); // $6M
  assert.equal(classifyPreMarketVolumeQuality({ volume: 5_000, last: 20 }).tier, "thin_noise");
  assert.equal(classifyPreMarketVolumeQuality({ volume: 0, last: 20 }).tier, "unreported");
  assert.equal(classifyPreMarketVolumeQuality({}).tier, "unreported");
});

test("classifyVixRegime and classifyGapBaseRate always include n and period", () => {
  for (const lvl of [12.5, 17.2, 24.8, 35.1, null]) {
    const r = classifyVixRegime(lvl);
    assert.ok(r.n > 0);
    assert.equal(r.period, VIX_REGIME_BASE_RATES.period);
    assert.match(r.noteEn, /n=8,530/);
    assert.match(r.noteZh, /n=8,530/);
  }
  assert.equal(classifyVixRegime(12.5).key, "low");
  assert.equal(classifyVixRegime(17.2).key, "normal");
  assert.equal(classifyVixRegime(24.8).key, "elevated");
  assert.equal(classifyVixRegime(35.1).key, "stress");
  assert.equal(classifyVixRegime(null).missing, true);

  const up = classifyGapBaseRate(1.4);
  assert.equal(up.bucket, "gap_up_1pct");
  assert.equal(up.n, GAP_BASE_RATES.gapUp1Pct.n);
  assert.equal(up.period, "1994-2025");

  const down = classifyGapBaseRate(-1.6);
  assert.equal(down.bucket, "gap_down_1pct");
  assert.equal(down.n, GAP_BASE_RATES.gapDown1Pct.n);

  const flat = classifyGapBaseRate(0.25);
  assert.equal(flat.bucket, "normal_gap");
  assert.equal(flat.n, 8054);

  const missing = classifyGapBaseRate(undefined);
  assert.equal(missing.bucket, "unavailable");
  assert.equal(missing.n, 8054);
});

test("computeMarketTemperatureProxy computes transparent score and discloses missing #21 inputs", () => {
  const empty = computeMarketTemperatureProxy(null);
  assert.equal(empty.score, null);
  assert.equal(empty.isProxy, true);
  assert.ok(empty.missingInputs.length >= 3);

  const emptyFields = computeMarketTemperatureProxy({ benchmarks: [], sectors: [] });
  assert.equal(emptyFields.score, null);

  const warm = computeMarketTemperatureProxy(SAMPLE_PULSE);
  assert.ok(warm.score >= 60 && warm.score <= 100);
  assert.equal(warm.inputs.vix, 18.4);
  assert.equal(warm.inputs.breadthPct, 75);
  assert.equal(warm.inputs.spread10y2yBps, 25);

  const cold = computeMarketTemperatureProxy({
    benchmarks: [{ kind: "vol", last: 36 }],
    sectors: [
      { symbol: "XLK", change_pct: -2.1 },
      { symbol: "XLF", change_pct: -1.8 },
    ],
    spread_10y_2y_bps: -60,
  });
  assert.equal(cold.regime, "cold");
  assert.ok(cold.score <= 35);

  const cool = computeMarketTemperatureProxy({
    benchmarks: [{ kind: "vol", last: 24 }],
    sectors: [
      { symbol: "XLK", change_pct: -0.5 },
      { symbol: "XLF", change_pct: 0.1 },
      { symbol: "XLE", change_pct: -0.3 },
    ],
    spread_10y_2y_bps: -10,
  });
  assert.equal(cool.regime, "cool");
});

test("extractPreMarketMovers prefers extended_change_pct and attaches volume quality", () => {
  const movers = extractPreMarketMovers(makeQuotesMap(), ["NVDA", "AAPL", "SMCI", "MSFT"], 4);
  assert.equal(movers.length, 4);
  assert.equal(movers[0].symbol, "SMCI"); // 3.1%
  assert.equal(movers[0].volumeQuality.tier, "thin_noise");
  assert.equal(movers[1].symbol, "NVDA"); // +2.45% Pre
  assert.equal(movers[1].isExtended, true);
  assert.equal(movers[1].volumeQuality.tier, "real_money");

  // Also works with plain object map
  const objMovers = extractPreMarketMovers({ SPY: { last: 500, change_pct: 0.9, volume: 900_000 } }, ["SPY"], 2);
  assert.equal(objMovers.length, 1);
  assert.equal(objMovers[0].volumeQuality.tier, "real_money");
});

test("buildMemberHoldingsBrief gates guests and surfaces member earnings, expiries, and ITM shorts", () => {
  const quotes = makeQuotesMap();
  const lots = [
    { symbol: "NVDA", shares: 50, cost_basis_per_share: 120, trade_date: "2025-01-10", side: "buy" },
    { symbol: "AAPL", shares: 100, cost_basis_per_share: 200, trade_date: "2025-02-10", side: "buy" },
  ];
  const contracts = [
    { symbol: "NVDA", strategy: "csp", strike: 150, expiry: "2026-06-19", contracts: 1, premium_per_share: 2.5, status: "open" },
    { symbol: "AAPL", strategy: "cc", strike: 250, expiry: "2026-07-17", contracts: 1, premium_per_share: 1.8, status: "open" },
  ];

  const guest = buildMemberHoldingsBrief({
    lots,
    contracts,
    quotesMap: quotes,
    referenceIso: "2026-06-15",
    isMember: false,
  });
  assert.equal(guest.locked, true);
  assert.equal(guest.earningsWatch.length, 0);
  assert.equal(guest.urgentOptions.length, 0);

  const member = buildMemberHoldingsBrief({
    lots,
    contracts,
    quotesMap: quotes,
    referenceIso: "2026-06-15",
    isMember: true,
  });
  assert.equal(member.locked, false);
  assert.equal(member.positionCount, 2);
  assert.equal(member.earningsWatch.length, 1);
  assert.equal(member.earningsWatch[0].symbol, "NVDA");
  assert.equal(member.exDivWatch.length, 1);
  assert.equal(member.urgentOptions.length, 1); // 4 DTE
  assert.equal(member.itmShortOptions.length, 1); // CSP 150 vs spot 142.5

  const emptyMember = buildMemberHoldingsBrief({
    lots: [],
    contracts: [],
    quotesMap: quotes,
    referenceIso: "2026-06-15",
    isMember: true,
  });
  assert.match(emptyMember.summaryEn, /No holdings or open options/);

  const clearMember = buildMemberHoldingsBrief({
    lots: [{ symbol: "SMCI", shares: 10, cost_basis_per_share: 35, trade_date: "2025-01-10", side: "buy" }],
    contracts: [],
    quotesMap: quotes,
    referenceIso: "2026-06-15",
    isMember: true,
  });
  assert.match(clearMember.summaryEn, /clear/);
});

test("buildMorningBrief supports today vs preview_tomorrow and formatMorningBriefShareText excludes member holdings", () => {
  const quotes = makeQuotesMap();
  const lots = [
    { symbol: "SECRET_HOLDING_XYZ", shares: 100, cost_basis_per_share: 50, trade_date: "2025-01-10", side: "buy" },
  ];

  const todayBrief = buildMorningBrief({
    marketPulse: SAMPLE_PULSE,
    watchlistQuotes: quotes,
    watchlist: ["NVDA", "AAPL", "SMCI", "MSFT"],
    portfolioLots: lots,
    isMember: true,
    lang: "en",
    mode: "today",
    todayIso: "2026-06-15",
  });
  assert.equal(todayBrief.mode, "today");
  assert.equal(todayBrief.referenceIso, "2026-06-15");
  assert.equal(todayBrief.calendar[0].symbol, "NVDA");
  assert.equal(todayBrief.calendar[0].daysAway, 0);

  const tomorrowBrief = buildMorningBrief({
    marketPulse: SAMPLE_PULSE,
    watchlistQuotes: quotes,
    watchlist: ["NVDA", "AAPL", "SMCI", "MSFT"],
    portfolioLots: lots,
    isMember: true,
    lang: "zh",
    mode: "preview_tomorrow",
    todayIso: "2026-06-15",
  });
  assert.equal(tomorrowBrief.mode, "preview_tomorrow");
  assert.equal(tomorrowBrief.referenceIso, "2026-06-16");
  assert.equal(tomorrowBrief.calendar[0].symbol, "AAPL");
  assert.equal(tomorrowBrief.calendar[0].daysAway, 0);
  assert.match(tomorrowBrief.sessionLabel.zh, /明日简报预览/);

  const shareEn = formatMorningBriefShareText(todayBrief, "en");
  const shareZh = formatMorningBriefShareText(tomorrowBrief, "zh");

  // Must cite n & period, never leak private holdings, never contain Unicode emojis or buy/sell calls
  assert.match(shareEn, /n=8,530/);
  assert.match(shareEn, /1994-2025/);
  assert.ok(!shareEn.includes("SECRET_HOLDING_XYZ"));
  assert.ok(!shareZh.includes("SECRET_HOLDING_XYZ"));
  assert.match(shareZh, /明日预览/);
  assert.match(shareZh, /不构成走势预测/);
  assert.ok(!/\p{Extended_Pictographic}/u.test(shareEn));
  assert.ok(!/\p{Extended_Pictographic}/u.test(shareZh));
});

test("buildCalendarEvents filters by horizonDays cleanly", () => {
  const events = buildCalendarEvents({
    watchlistQuotes: makeQuotesMap(),
    watchlist: ["NVDA", "AAPL", "MSFT"],
    referenceIso: "2026-06-15",
    horizonDays: 2,
  });
  assert.equal(events.length, 2); // NVDA 0d, AAPL 1d (MSFT 3d excluded)
});
