import test from "node:test";
import assert from "node:assert/strict";
import {
  BASKET_BENCHMARKS,
  GAP_BASE_RATES,
  GENERAL_MARKET_BASKET,
  HIGH_BETA_LEADERS,
  TOP_CAP_LEADERS,
  VIX_REGIME_BASE_RATES,
  buildCalendarEvents,
  buildMorningBrief,
  chunkSymbols,
  classifyBasketTier,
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
        extended_volume: 1_200_000,
        extended_type: "Pre",
        volume: 55_000_000,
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
      "TSLA",
      {
        name: "Tesla Inc",
        last: 250.0,
        change_pct: 3.1,
        volume: 15_000,
      },
    ],
    [
      "MSTR",
      {
        name: "Strategy Inc",
        last: 380.0,
        change_pct: 5.4,
        volume: 900_000,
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
    [
      "USER_PRIVATE_TICKER",
      {
        name: "Private Holding",
        last: 10.0,
        change_pct: 19.5,
        volume: 5_000_000,
        next_earnings_date: "2026-06-15",
      },
    ],
  ]);
}

test("GENERAL_MARKET_BASKET expands to 95 deduplicated benchmarks, top-cap, and liquid high-beta leaders", () => {
  assert.equal(BASKET_BENCHMARKS.length, 5);
  assert.equal(TOP_CAP_LEADERS.length, 43);
  assert.equal(HIGH_BETA_LEADERS.length, 47);
  assert.equal(GENERAL_MARKET_BASKET.length, 95);
  assert.equal(new Set(GENERAL_MARKET_BASKET).size, 95);

  assert.equal(classifyBasketTier("SPY").key, "benchmark");
  assert.equal(classifyBasketTier("SMH").key, "benchmark");
  assert.equal(classifyBasketTier("AAPL").key, "top_cap");
  assert.equal(classifyBasketTier("TSM").key, "top_cap");
  assert.equal(classifyBasketTier("MSTR").key, "high_beta");
  assert.equal(classifyBasketTier("CRDO").key, "high_beta");
  assert.equal(classifyBasketTier("VST").key, "high_beta");
  assert.equal(classifyBasketTier("UNKNOWN").key, "market");

  const chunks = chunkSymbols(GENERAL_MARKET_BASKET, 25);
  assert.equal(chunks.length, 4);
  assert.equal(chunks[0].length, 25);
  assert.equal(chunks[1].length, 25);
  assert.equal(chunks[2].length, 25);
  assert.equal(chunks[3].length, 20);
});

test("nextTradingDayIso handles weekdays and skips weekends (Fri/Sat/Sun -> Mon)", () => {
  assert.equal(nextTradingDayIso("2026-06-15"), "2026-06-16");
  assert.equal(nextTradingDayIso("2026-06-19"), "2026-06-22");
  assert.equal(nextTradingDayIso("2026-06-20"), "2026-06-22");
  assert.equal(nextTradingDayIso("2026-06-21"), "2026-06-22");
});

test("classifyPreMarketVolumeQuality distinguishes real money, moderate, thin book, extended_volume, and unreported", () => {
  assert.equal(classifyPreMarketVolumeQuality({ volume: 600_000, last: 20 }).tier, "real_money");
  assert.equal(classifyPreMarketVolumeQuality({ volume: 80_000, extended_last: 400 }).tier, "real_money");
  assert.equal(
    classifyPreMarketVolumeQuality({
      extended_change_pct: 1.5,
      extended_volume: 10_000,
      extended_last: 20,
      volume: 50_000_000,
    }).tier,
    "thin_noise"
  );
  assert.equal(classifyPreMarketVolumeQuality({ volume: 120_000, last: 20 }).tier, "moderate");
  assert.equal(classifyPreMarketVolumeQuality({ volume: 20_000, last: 300 }).tier, "moderate");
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

test("extractPreMarketMovers draws strictly from general basket with basketTier and ignores private tickers", () => {
  const movers = extractPreMarketMovers(makeQuotesMap(), GENERAL_MARKET_BASKET, 6);
  assert.equal(movers.length, 5);
  assert.ok(!movers.some((m) => m.symbol === "USER_PRIVATE_TICKER"));
  assert.equal(movers[0].symbol, "MSTR"); // 5.4% high_beta
  assert.equal(movers[0].basketTier.key, "high_beta");
  assert.equal(movers[0].volumeQuality.tier, "real_money");
  assert.equal(movers[1].symbol, "TSLA"); // 3.1%
  assert.equal(movers[1].basketTier.key, "high_beta");
  assert.equal(movers[1].volumeQuality.tier, "thin_noise");
  assert.equal(movers[2].symbol, "NVDA"); // +2.45% Pre
  assert.equal(movers[2].basketTier.key, "top_cap");
  assert.equal(movers[2].isExtended, true);
  assert.equal(movers[2].volumeQuality.tier, "real_money");

  const objMovers = extractPreMarketMovers({ SPY: { last: 500, change_pct: 0.9, volume: 900_000 } }, ["SPY"], 2);
  assert.equal(objMovers.length, 1);
  assert.equal(objMovers[0].basketTier.key, "benchmark");
  assert.equal(objMovers[0].volumeQuality.tier, "real_money");
});

test("buildMorningBrief supports today vs preview_tomorrow and excludes private tickers", () => {
  const quotes = makeQuotesMap();

  const todayBrief = buildMorningBrief({
    marketPulse: SAMPLE_PULSE,
    quotesMap: quotes,
    lang: "en",
    mode: "today",
    todayIso: "2026-06-15",
  });
  assert.equal(todayBrief.mode, "today");
  assert.equal(todayBrief.referenceIso, "2026-06-15");
  assert.equal(todayBrief.calendar[0].symbol, "NVDA");
  assert.equal(todayBrief.calendar[0].daysAway, 0);
  assert.ok(!todayBrief.calendar.some((c) => c.symbol === "USER_PRIVATE_TICKER"));
  assert.equal("memberHoldings" in todayBrief, false);

  const tomorrowBrief = buildMorningBrief({
    marketPulse: SAMPLE_PULSE,
    quotesMap: quotes,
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

  assert.match(shareEn, /n=8,530/);
  assert.match(shareEn, /1994-2025/);
  assert.match(shareEn, /High Beta/);
  assert.ok(!shareEn.includes("USER_PRIVATE_TICKER"));
  assert.ok(!shareZh.includes("USER_PRIVATE_TICKER"));
  assert.match(shareZh, /明日预览/);
  assert.match(shareZh, /高贝塔/);
  assert.match(shareZh, /不构成走势预测/);
  assert.ok(!/\p{Extended_Pictographic}/u.test(shareEn));
  assert.ok(!/\p{Extended_Pictographic}/u.test(shareZh));
});

test("buildCalendarEvents filters general basket by horizonDays cleanly", () => {
  const events = buildCalendarEvents({
    quotesMap: makeQuotesMap(),
    symbols: GENERAL_MARKET_BASKET,
    referenceIso: "2026-06-15",
    horizonDays: 2,
  });
  assert.equal(events.length, 2); // NVDA 0d, AAPL 1d (MSFT 3d & USER_PRIVATE_TICKER excluded)
});
