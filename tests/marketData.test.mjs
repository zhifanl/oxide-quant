import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateHourlyToSession4h,
  classifySectorTrend,
  computeBarHorizonReturns,
  dedupSortCandles,
  normalizeCnbcEquitySymbol,
  parseAnalystNum,
  unflattenSvelteKitData,
} from "../cloudflare/marketData.mjs";

test("unflattenSvelteKitData decodes negative sentinel values without leaking raw -1/-2/-3", () => {
  const flat = [
    { avg: 1, median: -1, high: 2, missing: -2, nanVal: -3, nested: 3 },
    245.5,
    290,
    [1, -1, 2],
  ];
  const decoded = unflattenSvelteKitData(flat, 0);
  assert.equal(decoded.avg, 245.5);
  assert.equal(decoded.median, undefined);
  assert.equal(decoded.high, 290);
  assert.equal(decoded.missing, null);
  assert.equal(decoded.nanVal, null);
  assert.deepEqual(decoded.nested, [245.5, undefined, 290]);
});

test("parseAnalystNum cleans currency/percent/pro placeholders safely", () => {
  assert.equal(parseAnalystNum("$245.50"), 245.5);
  assert.equal(parseAnalystNum("1,250.25"), 1250.25);
  assert.equal(parseAnalystNum("[PRO]"), null);
  assert.equal(parseAnalystNum("—"), null);
  assert.equal(parseAnalystNum(null), null);
});

test("classifySectorTrend covers all momentum states with zero dead zone", () => {
  assert.equal(classifySectorTrend(1.5, 4.2).code, "leading");
  assert.equal(classifySectorTrend(1.2, 1.0).code, "rotating_in");
  // Regression test: -0.2% 5D during a +4% 30D run must classify as pullback (not dead zone)
  assert.equal(classifySectorTrend(-0.2, 4.0).code, "pullback");
  assert.equal(classifySectorTrend(-1.0, -3.5).code, "lagging");
  assert.equal(classifySectorTrend(0.3, 0.8).code, "neutral");
});

test("computeBarHorizonReturns computes 1D/3D/5D/30D/90D/YTD returns and 52W range", () => {
  const bars = [];
  const startTs = Date.UTC(2025, 11, 1) / 1000; // Dec 1, 2025 -> crosses into 2026
  for (let i = 0; i < 80; i++) {
    const px = 100 + i * 0.5;
    bars.push({
      timestamp: startTs + i * 86400,
      open: px - 0.2,
      high: px + 0.5,
      low: px - 0.5,
      close: px,
      volume: 10000,
    });
  }
  const out = computeBarHorizonReturns(bars);
  assert.ok(out);
  assert.equal(out.last, 139.5);
  assert.ok(out.ret_1d > 0);
  assert.ok(out.ret_3d > out.ret_1d);
  assert.ok(out.ret_5d > out.ret_3d);
  assert.ok(out.ret_30d > out.ret_5d);
  assert.ok(out.ret_90d > out.ret_30d);
  assert.ok(out.ret_ytd > 0);
  assert.equal(out.trend_code, "leading");
});

test("normalizeCnbcEquitySymbol, dedupSortCandles, and aggregateHourlyToSession4h", () => {
  assert.equal(normalizeCnbcEquitySymbol("BRK-B"), "BRK.B");
  assert.equal(normalizeCnbcEquitySymbol("RY.TO"), "RY-CA");
  assert.equal(normalizeCnbcEquitySymbol("BTC-USD"), "BTC-USD");

  const deduped = dedupSortCandles([
    { timestamp: 200, open: 10, high: 12, low: 9, close: 11, volume: 5 },
    { timestamp: 100, open: 8, high: 9, low: 7, close: 8.5, volume: 3 },
    { timestamp: 200, open: 10, high: 13, low: 9, close: 12, volume: 7 },
    { timestamp: 300, open: 0, high: 0, low: 0, close: -1, volume: 1 },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].timestamp, 100);
  assert.equal(deduped[1].close, 12);

  // Bars across 2 distinct NYSE session days must never merge into one 4H candle
  const day1 = Date.UTC(2026, 2, 2, 14, 30) / 1000;
  const day2 = Date.UTC(2026, 2, 3, 14, 30) / 1000;
  const bars4h = aggregateHourlyToSession4h([
    { timestamp: day1, open: 100, high: 102, low: 99, close: 101, volume: 10 },
    { timestamp: day1 + 3600, open: 101, high: 103, low: 100, close: 102, volume: 20 },
    { timestamp: day2, open: 105, high: 106, low: 104, close: 105.5, volume: 30 },
  ]);
  assert.equal(bars4h.length, 2);
  assert.equal(bars4h[0].volume, 30);
  assert.equal(bars4h[1].volume, 30);
});
