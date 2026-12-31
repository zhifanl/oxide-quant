import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  fetchCachedIntel,
  fetchEdgeBatchFundamentals,
  fetchEdgeFundamentals,
  fetchEdgeLiveQuote,
  fetchEdgeMarketPulse,
  fetchEdgeNews,
  fetchEdgeSectorTrends,
  fetchEdgeWatchlistQuotes,
  fetchLiveSpotQuote,
  getKvBudgetSnapshot,
  loadEdgeMarketCandles,
} from "../cloudflare/marketData.mjs";

const origFetch = globalThis.fetch;
const origCaches = globalThis.caches;
const origDateNow = Date.now;
const origConsoleWarn = console.warn;

afterEach(() => {
  globalThis.fetch = origFetch;
  globalThis.caches = origCaches;
  Date.now = origDateNow;
  console.warn = origConsoleWarn;
});

function createMockEdgeCache() {
  const store = new Map();
  const putMeta = [];
  return {
    store,
    putMeta,
    default: {
      async match(req) {
        const key = typeof req === "string" ? req : req.url;
        const entry = store.get(key);
        return entry ? entry.clone() : undefined;
      },
      async put(req, resp) {
        const key = typeof req === "string" ? req : req.url;
        putMeta.push({ key, cacheControl: resp.headers.get("Cache-Control") || "" });
        store.set(key, resp.clone());
      },
    },
  };
}

function createMockKv(initial = {}) {
  const map = new Map(Object.entries(initial));
  const puts = [];
  return {
    map,
    puts,
    async get(key, format) {
      if (!map.has(key)) return null;
      const val = map.get(key);
      if (format === "json") return typeof val === "string" ? JSON.parse(val) : val;
      return val;
    },
    async put(key, val, opts) {
      puts.push({ key, val, opts });
      map.set(key, val);
    },
  };
}

function makeCnbcBars(count = 60, startMs = Date.UTC(2025, 11, 1, 14, 30), stepMs = 86_400_000) {
  const bars = [];
  for (let i = 0; i < count; i++) {
    const px = 100 + i * 0.4;
    bars.push({
      tradeTimeinMills: String(startMs + i * stepMs),
      open: String(px - 0.3),
      high: String(px + 0.7),
      low: String(px - 0.6),
      close: String(px),
      volume: String(1_000_000 + i * 1000),
    });
  }
  return bars;
}

function makeMockWasm() {
  return {
    wasm_generate_stress_candles_json(sym, _tf, limit) {
      const n = Math.min(limit, 50);
      const out = [];
      for (let i = 0; i < n; i++) {
        out.push({
          timestamp: 1_750_000_000 + i * 86400,
          open: 100 + i,
          high: 102 + i,
          low: 99 + i,
          close: 101 + i,
          volume: 5000,
        });
      }
      return JSON.stringify(out);
    },
  };
}

test("fetchEdgeLiveQuote covers Binance, Coinbase fallback, CNBC regular/extended/closed TTL, and Edge Cache hit", async () => {
  const cache = createMockEdgeCache();
  globalThis.caches = cache;

  // Invalid / STRESS symbols short-circuit with 0 network calls
  assert.deepEqual(await fetchEdgeLiveQuote(""), { symbol: "", available: false });
  assert.deepEqual(await fetchEdgeLiveQuote("STRESS-CRASH"), {
    symbol: "STRESS-CRASH",
    available: false,
  });

  // 1. Crypto via Binance 24h + 5s Edge Cache hit on repeat
  let fetchCount = 0;
  globalThis.fetch = async (url) => {
    fetchCount += 1;
    const parsedUrl = new URL(url);
    assert.equal(parsedUrl.hostname, "data-api.binance.vision");
    assert.equal(parsedUrl.pathname + parsedUrl.search, "/api/v3/ticker/24hr?symbol=BTCUSDT");
    return new Response(
      JSON.stringify({
        lastPrice: "96500.25",
        priceChange: "1200.25",
        priceChangePercent: "1.26",
        openPrice: "95300",
        highPrice: "97000",
        lowPrice: "94800",
        prevClosePrice: "95300",
        volume: "22500",
      }),
      { status: 200 }
    );
  };
  const btc1 = await fetchEdgeLiveQuote("BTC-USD");
  assert.equal(btc1.available, true);
  assert.equal(btc1.cache_hit, false);
  assert.equal(btc1.source, "Binance Spot");
  assert.equal(btc1.last, 96500.25);
  assert.equal(cache.putMeta.at(-1).cacheControl, "public, max-age=5");

  const btc2 = await fetchEdgeLiveQuote("BTC-USD");
  assert.equal(btc2.cache_hit, true);
  assert.equal(fetchCount, 1);

  // 2. Crypto Coinbase fallback when Binance fails
  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "data-api.binance.vision") return new Response("blocked", { status: 451 });
    if (url.includes("/products/ETH-USD/ticker")) {
      return new Response(JSON.stringify({ price: "3300", volume: "9000", time: "2026-03-10T10:00:00Z" }), {
        status: 200,
      });
    }
    if (url.includes("/products/ETH-USD/stats")) {
      return new Response(JSON.stringify({ open: "3000", high: "3400", low: "2950", volume: "9500" }), {
        status: 200,
      });
    }
    return new Response("not found", { status: 404 });
  };
  const eth = await fetchEdgeLiveQuote("ETH-USD");
  assert.equal(eth.available, true);
  assert.equal(eth.source, "Coinbase Spot");
  assert.equal(eth.change, 300);
  assert.equal(eth.change_pct, 10);

  // 3. Equity regular + extended hours via CNBC
  globalThis.fetch = async (url) => {
    assert.ok(url.includes("symbols=NVDA"));
    return new Response(
      JSON.stringify({
        FormattedQuoteResult: {
          FormattedQuote: [
            {
              symbol: "NVDA",
              last: "142.50",
              change: "+2.50",
              change_pct: "1.79%",
              open: "140.10",
              high: "143.00",
              low: "139.80",
              previous_day_closing: "140.00",
              volume: "45,000,000",
              curmktstatus: "REG_MKT",
              last_time: "2026-03-10T15:30:00Z",
              source: "NASDAQ Last Sale",
              ExtendedMktQuote: {
                last: "143.10",
                change: "+0.60",
                change_pct: "+0.42%",
                type: "POST_MKT",
              },
            },
          ],
        },
      }),
      { status: 200 }
    );
  };
  const nvda = await fetchEdgeLiveQuote("NVDA");
  assert.equal(nvda.available, true);
  assert.equal(nvda.market_status, "REG_MKT");
  assert.equal(nvda.extended_last, 143.1);
  assert.equal(nvda.extended_type, "POST_MKT");
  assert.equal(cache.putMeta.at(-1).cacheControl, "public, max-age=5");

  // 4. Closed equity uses 30s TTL, derives change from prevClose when change is "--", and uses ctx.waitUntil
  const waitPromises = [];
  const ctx = { waitUntil: (p) => waitPromises.push(p) };
  globalThis.fetch = async (url) => {
    assert.ok(url.includes("symbols=BRK.B"));
    return new Response(
      JSON.stringify({
        FormattedQuoteResult: {
          FormattedQuote: {
            symbol: "BRK.B",
            last: "404.00",
            change: "--",
            change_pct: "N/A",
            previous_day_closing: "400.00",
            curmktstatus: "CLOSED",
          },
        },
      }),
      { status: 200 }
    );
  };
  const brk = await fetchEdgeLiveQuote("BRK-B", ctx);
  await Promise.all(waitPromises);
  assert.equal(brk.available, true);
  assert.equal(brk.change, 4);
  assert.equal(brk.change_pct, 1);
  assert.equal(cache.putMeta.at(-1).cacheControl, "public, max-age=30");

  // 5. Upstream failure returns available: false
  globalThis.fetch = async () => new Response("err", { status: 500 });
  assert.deepEqual(await fetchEdgeLiveQuote("FAILSYM"), { symbol: "FAILSYM", available: false });
});

test("fetchLiveSpotQuote resolves crypto Coinbase/Binance fallback and CNBC equity quotes", async () => {
  assert.equal(await fetchLiveSpotQuote(""), null);
  assert.equal(await fetchLiveSpotQuote("STRESS-1"), null);

  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "api.exchange.coinbase.com") return new Response(JSON.stringify({ price: "91000.5" }), { status: 200 });
    return new Response("err", { status: 500 });
  };
  assert.equal(await fetchLiveSpotQuote("BTC-USD"), 91000.5);

  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "api.exchange.coinbase.com") return new Response("err", { status: 503 });
    if (new URL(url).hostname === "data-api.binance.vision") return new Response(JSON.stringify({ price: "3100.25" }), { status: 200 });
    return new Response("err", { status: 500 });
  };
  assert.equal(await fetchLiveSpotQuote("ETH-USD"), 3100.25);

  globalThis.fetch = async () => new Response("err", { status: 503 });
  assert.equal(await fetchLiveSpotQuote("SOL-USD"), null);

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ FormattedQuoteResult: { FormattedQuote: [{ last: "225.75" }] } }),
      { status: 200 }
    );
  assert.equal(await fetchLiveSpotQuote("AAPL"), 225.75);

  globalThis.fetch = async () => new Response("err", { status: 500 });
  assert.equal(await fetchLiveSpotQuote("AAPL"), null);
});

test("loadEdgeMarketCandles handles STRESS, Edge Cache, Binance pagination + Coin Metrics backfill, Coinbase, TwelveData, CNBC Harmony, and WASM fallback", async () => {
  const cache = createMockEdgeCache();
  globalThis.caches = cache;
  const wasm = makeMockWasm();

  // 1. STRESS-* bypasses network
  const stress = await loadEdgeMarketCandles(wasm, "STRESS-CRASH", "1d", 100);
  assert.equal(stress.source, "Controlled Multi-Regime Stress Scenario");
  assert.equal(stress.candles.length, 50);

  // 2. Crypto via Binance Vision multi-page + deep-history Coin Metrics backfill + Edge Cache hit
  const nowSec = Math.floor(Date.now() / 1000);
  let binancePages = 0;
  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "data-api.binance.vision" && new URL(url).pathname === "/api/v3/klines") {
      binancePages += 1;
      const startSec = binancePages === 1 ? nowSec - 100 * 86400 : nowSec - 180 * 86400;
      const count = binancePages === 1 ? 60 : 50;
      const rows = Array.from({ length: count }, (_, i) => [
        (startSec + i * 86400) * 1000,
        "90000",
        "91000",
        "89000",
        String(90100 + i),
        "1000",
      ]);
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (new URL(url).hostname === "ts-api.cnbc.com" && new URL(url).pathname.startsWith("/harmony/app/bars/BTC.CM%3D")) {
      // Older genesis bars before Binance start + fresher forward bar after Binance tail
      const oldBars = makeCnbcBars(45, (nowSec - 500 * 86400) * 1000, 86_400_000);
      oldBars.push({
        tradeTimeinMills: String((nowSec - 86400) * 1000),
        open: "95000",
        high: "96000",
        low: "94500",
        close: "95500",
        volume: "2000",
      });
      return new Response(
        JSON.stringify({ barData: { companyName: "Bitcoin", priceBars: oldBars } }),
        { status: 200 }
      );
    }
    return new Response("err", { status: 404 });
  };

  const btcDeep = await loadEdgeMarketCandles(wasm, "BTC-USD", "1d", 5500, 0, null, null, false);
  assert.ok(btcDeep.source.includes("Coin Metrics Historical Archive"));
  assert.ok(btcDeep.candles.length >= 100);

  // Repeat hits Edge Cache
  const prevPages = binancePages;
  const btcCached = await loadEdgeMarketCandles(wasm, "BTC-USD", "1d", 5500, 0, null, null, false);
  assert.equal(binancePages, prevPages);
  assert.equal(btcCached.candles.length, btcDeep.candles.length);

  // 3. Crypto Coinbase Exchange fallback with 4h bucket aggregation
  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "data-api.binance.vision") return new Response("geo blocked", { status: 451 });
    if (new URL(url).hostname === "api.exchange.coinbase.com" && new URL(url).pathname === "/products/ETH-USD/candles") {
      const rows = Array.from({ length: 200 }, (_, i) => [
        nowSec - (200 - i) * 3600,
        2900,
        3100,
        2950,
        3000 + i,
        50,
      ]);
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    return new Response("err", { status: 404 });
  };
  const eth4h = await loadEdgeMarketCandles(wasm, "ETH-USD", "4h", 60, 0, null, null, true);
  assert.equal(eth4h.source, "Coinbase Exchange Live Spot Feed");
  assert.ok(eth4h.candles.length >= 35);

  // 4. Crypto Coin Metrics standalone fallback when Binance & Coinbase fail
  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "ts-api.cnbc.com" && new URL(url).pathname.startsWith("/harmony/app/bars/SOL.CM%3D")) {
      return new Response(
        JSON.stringify({
          barData: { companyName: "Solana", priceBars: makeCnbcBars(60, (nowSec - 65 * 86400) * 1000) },
        }),
        { status: 200 }
      );
    }
    return new Response("down", { status: 503 });
  };
  const sol = await loadEdgeMarketCandles(wasm, "SOL-USD", "1d", 60, 0, null, null, true);
  assert.equal(sol.source, "Solana · Live Spot Reference Feed");

  // 5. Equity via server-side Twelve Data key (env only)
  globalThis.fetch = async (url) => {
    assert.equal(new URL(url).hostname, "api.twelvedata.com");
    assert.equal(new URL(url).pathname, "/time_series");
    assert.ok(url.includes("interval=1h"));
    assert.ok(url.includes("apikey=unit-test-server-td-key"));
    const values = Array.from({ length: 50 }, (_, i) => ({
      datetime: `2026-01-${String(1 + Math.floor(i / 24)).padStart(2, "0")} ${String(i % 24).padStart(
        2,
        "0"
      )}:00:00`,
      open: "200",
      high: "205",
      low: "198",
      close: String(201 + i * 0.2),
      volume: "50000",
    }));
    return new Response(JSON.stringify({ values }), { status: 200 });
  };
  const tdEq = await loadEdgeMarketCandles(wasm, "AAPL", "1h", 60, 0, null, { TWELVE_DATA_API_KEY: "unit-test-server-td-key" }, true);
  assert.equal(tdEq.source, "Twelve Data Live Adjusted Feed");
  assert.equal(tdEq.candles.length, 50);

  // 5b. A user-supplied key string is ignored: no Twelve Data call, CNBC fallback serves
  globalThis.fetch = async (url) => {
    assert.notEqual(new URL(url).hostname, "api.twelvedata.com");
    return new Response(
      JSON.stringify({ barData: { companyName: "Apple Inc", priceBars: makeCnbcBars(70) } }),
      { status: 200 }
    );
  };
  const userKeyEq = await loadEdgeMarketCandles(wasm, "AAPL", "1d", 60, 0, null, "user-supplied-key", true);
  assert.ok(userKeyEq.source.includes("Apple Inc"));

  // 6. Equity via CNBC Harmony: 15m (5M->15m bucket), 4h (session-safe 4h), 1w deep, and Mutual Fund forced 1d
  let seenUrl = "";
  globalThis.fetch = async (url) => {
    seenUrl = url;
    const is5m = url.includes("/5M/");
    const is60m = url.includes("/60M/");
    const bars = is5m
      ? makeCnbcBars(150, Date.UTC(2026, 2, 1, 14, 30), 300_000)
      : is60m
      ? makeCnbcBars(160, Date.UTC(2026, 1, 1, 14, 30), 3_600_000)
      : makeCnbcBars(70);
    return new Response(
      JSON.stringify({ barData: { companyName: "NVIDIA Corp", priceBars: bars } }),
      { status: 200 }
    );
  };
  const eq15m = await loadEdgeMarketCandles(wasm, "NVDA", "15m", 60, 0, null, null, true);
  assert.ok(seenUrl.includes("/5M/"));
  assert.ok(eq15m.source.includes("NVIDIA Corp"));

  const eq4h = await loadEdgeMarketCandles(wasm, "NVDA", "4h", 60, 0, null, null, true);
  assert.ok(seenUrl.includes("/60M/"));
  assert.ok(eq4h.candles.length >= 35);

  const mf = await loadEdgeMarketCandles(wasm, "FXAIX", "15m", 60, 0, null, null, true);
  assert.equal(mf.timeframe, "1d");
  assert.ok(seenUrl.includes("/1D/"));

  const eq1w = await loadEdgeMarketCandles(wasm, "NVDA", "1w", 1600, 0, null, null, true);
  assert.ok(seenUrl.includes("/1W/19700101000000/"));
  assert.ok(eq1w.candles.length >= 35);

  // 7. All upstreams unreachable -> controlled WASM fallback series
  globalThis.fetch = async () => new Response("down", { status: 503 });
  const fb = await loadEdgeMarketCandles(wasm, "MSFT", "1d", 80, 7, null, null, true);
  assert.equal(fb.source, "Controlled Fallback Series (Upstream Unreachable)");
  assert.equal(fb.candles.length, 50);
});

test("fetchEdgeBatchFundamentals, fetchEdgeFundamentals, and fetchEdgeNews handle chunking, fallbacks, and caching", async () => {
  const cache = createMockEdgeCache();
  globalThis.caches = cache;

  // 1. Batch fundamentals chunks >25 symbols and filters crypto/STRESS
  const symbols = [
    ...Array.from({ length: 27 }, (_, i) => `SYM${i}`),
    "BTC-USD",
    "STRESS-1",
    "BRK-B",
  ];
  let batchCalls = 0;
  globalThis.fetch = async (url) => {
    batchCalls += 1;
    const m = url.match(/symbols=([^&]+)/);
    const reqSyms = decodeURIComponent(m[1]).split("|");
    const quotes = reqSyms.map((s) => ({
      symbol: s,
      name: `${s} Holdings`,
      last: "150.00",
      change_pct: "1.2%",
      pe: "25.4",
      fpe: "22.1",
      ROETTM: "31.5",
      ROA: "12.2",
      GROSMGNTTM: "65.0",
      NETPROFTTM: "24.0",
      DEBTEQTYQ: "45.0",
      dividendyield: "0.8",
      beta: "1.15",
      yrhiprice: "180.00",
      yrloprice: "110.00",
      EventData: { next_earnings_date: "2026-05-01", div_ex_date: "2026-04-10" },
      ExtendedMktQuote: { last: "151.00", change_pct: "+0.67%", type: "POST_MKT" },
    }));
    return new Response(JSON.stringify({ FormattedQuoteResult: { FormattedQuote: quotes } }), {
      status: 200,
    });
  };
  const batchMap = await fetchEdgeBatchFundamentals(symbols);
  assert.equal(batchCalls, 2);
  assert.equal(batchMap.get("BRK-B").forward_pe, 22.1);
  assert.equal(batchMap.get("BRK-B").next_earnings_date, "2026-05-01");
  assert.equal(batchMap.has("BTC-USD"), false);

  // 2. fetchEdgeFundamentals short-circuits crypto and caches equity
  assert.deepEqual(await fetchEdgeFundamentals("BTC-USD"), { symbol: "BTC-USD" });
  const prevBatchCalls = batchCalls;
  const f1 = await fetchEdgeFundamentals("BRK-B");
  assert.equal(f1.roe_pct, 31.5);
  assert.equal(batchCalls, prevBatchCalls + 1);
  const f2 = await fetchEdgeFundamentals("BRK-B");
  assert.equal(f2.roe_pct, 31.5);
  assert.equal(batchCalls, prevBatchCalls + 1);

  // 3. fetchEdgeNews combines CNBC Queryly + Yahoo RSS fallback (<2 articles), strips HTML, deduplicates, caches
  assert.deepEqual(await fetchEdgeNews("STRESS-1"), []);
  let newsFetches = 0;
  globalThis.fetch = async (url) => {
    newsFetches += 1;
    if (new URL(url).hostname === "api.queryly.com") {
      return new Response(
        JSON.stringify({
          results: [
            {
              "cn:title": "<b>Visa &amp; Global Payments Surge</b>",
              description: "Strong &quot;volume&quot; growth&nbsp;in Q1",
              datePublished: "2026-03-10T12:00:00Z",
              "cn:liveURL": "https://www.cnbc.com/visa-q1",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (new URL(url).hostname === "api.rss2json.com") {
      return new Response(
        JSON.stringify({
          items: [
            {
              title: "Visa &amp; Global Payments Surge", // duplicate title (case-insensitive)
              description: "Dup",
              pubDate: "2026-03-10 12:00:00",
              link: "https://finance.yahoo.com/dup",
            },
            {
              title: "Visa expands cross-border rails",
              description: "<i>New corridor</i> launch",
              pubDate: "2026-03-09 18:00:00",
              link: "https://finance.yahoo.com/visa-2",
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("err", { status: 404 });
  };
  const news1 = await fetchEdgeNews("V", "Visa Inc");
  assert.equal(news1.length, 2);
  assert.equal(news1[0].title, "Visa & Global Payments Surge");
  assert.equal(news1[0].source, "CNBC");
  assert.equal(news1[1].source, "Yahoo Finance");
  assert.equal(news1[1].summary, "New corridor launch");

  const news2 = await fetchEdgeNews("V", "Visa Inc");
  assert.equal(news2.length, 2);
  assert.equal(newsFetches, 2);
});

test("fetchEdgeSectorTrends, fetchEdgeMarketPulse, and fetchEdgeWatchlistQuotes compose sector discovery, macro yields, trends, and sparklines", async () => {
  const cache = createMockEdgeCache();
  globalThis.caches = cache;
  const wasm = makeMockWasm();

  const coreEtfs = [
    { symbolName: "XLK", companyName: "Select Sector SPDR Trust - Technology Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLF", companyName: "Select Sector SPDR Trust - Financial Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLV", companyName: "State Street Health Care Select Sector SPDR ETF", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLY", companyName: "Select Sector SPDR Trust - Consumer Disc Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLC", companyName: "Select Sector SPDR Trust - Comm Services Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLE", companyName: "Select Sector SPDR Trust - Energy Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLI", companyName: "Select Sector SPDR Trust - Industrial Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLP", companyName: "Select Sector SPDR Trust - Consumer Staples Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLU", companyName: "Select Sector SPDR Trust - Utilities Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLB", companyName: "Select Sector SPDR Trust - Materials Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    { symbolName: "XLRE", companyName: "Select Sector SPDR Trust - Real Estate Select Sector SPDR Fund", countryCode: "US", issueType: "ETF" },
    // Filtered noise: leveraged 2x and non-US
    { symbolName: "UXLK", companyName: "2x Ultra Select Sector SPDR", countryCode: "US", issueType: "ETF" },
    { symbolName: "CADX", companyName: "Select Sector SPDR Canada", countryCode: "CA", issueType: "ETF" },
  ];

  const thematicByPrefix = new Map([
    ["VanEck Semiconductor", [{ symbolName: "SMH", companyName: "VanEck Semiconductor ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares Expanded Tech-Software", [{ symbolName: "IGV", companyName: "iShares Expanded Tech-Software ETF", countryCode: "US", issueType: "ETF" }]],
    ["SPDR S&P Biotech", [{ symbolName: "XBI", companyName: "SPDR S&P Biotech ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares U.S. Medical Devices", [{ symbolName: "IHI", companyName: "iShares U.S. Medical Devices ETF", countryCode: "US", issueType: "ETF" }]],
    ["SPDR S&P Regional Banking", [{ symbolName: "KRE", companyName: "SPDR S&P Regional Banking ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares U.S. Aerospace", [{ symbolName: "ITA", companyName: "iShares U.S. Aerospace & Defense ETF", countryCode: "US", issueType: "ETF" }]],
    ["SPDR S&P Homebuilders", [{ symbolName: "XHB", companyName: "SPDR S&P Homebuilders ETF", countryCode: "US", issueType: "ETF" }]],
    ["Retail ETF", [{ symbolName: "XRT", companyName: "SPDR S&P Retail ETF", countryCode: "US", issueType: "ETF" }]],
    [
      "SPDR S&P Oil",
      [
        { symbolName: "XES", companyName: "SPDR S&P Oil & Gas Equipment ETF", countryCode: "US", issueType: "ETF" },
        { symbolName: "XOP", companyName: "SPDR S&P Oil & Gas Exploration & Production ETF", countryCode: "US", issueType: "ETF" },
      ],
    ],
    ["SPDR S&P Metals", [{ symbolName: "XME", companyName: "SPDR S&P Metals & Mining ETF", countryCode: "US", issueType: "ETF" }]],
    ["VanEck Gold Miners", [{ symbolName: "GDX", companyName: "VanEck Gold Miners ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares U.S. Transportation", [{ symbolName: "IYT", companyName: "iShares U.S. Transportation ETF", countryCode: "US", issueType: "ETF" }]],
    ["First Trust NASDAQ Cybersecurity", [{ symbolName: "CIBR", companyName: "First Trust NASDAQ Cybersecurity ETF", countryCode: "US", issueType: "ETF" }]],
    ["Global X Robotics", [{ symbolName: "BOTZ", companyName: "Global X Robotics & AI ETF", countryCode: "US", issueType: "ETF" }]],
    ["Global X Uranium", [{ symbolName: "URA", companyName: "Global X Uranium ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares Global Clean Energy", [{ symbolName: "ICLN", companyName: "iShares Global Clean Energy ETF", countryCode: "US", issueType: "ETF" }]],
    ["Invesco Solar", [{ symbolName: "TAN", companyName: "Invesco Solar ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares Russell 2000 ETF", [{ symbolName: "IWM", companyName: "iShares Russell 2000 ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares MSCI Emerging Markets ETF", [{ symbolName: "EEM", companyName: "iShares MSCI Emerging Markets ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares MSCI EAFE ETF", [{ symbolName: "EFA", companyName: "iShares MSCI EAFE ETF", countryCode: "US", issueType: "ETF" }]],
    ["iShares 20+ Year Treasury", [{ symbolName: "TLT", companyName: "iShares 20+ Year Treasury Bond ETF", countryCode: "US", issueType: "ETF" }]],
  ]);

  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "symlookup.cnbc.com") {
      const prefix = new URL(url).searchParams.get("prefix");
      if (prefix.includes("Select Sector") || prefix.includes("Sel Sect") || prefix.includes("Health Care")) {
        return new Response(JSON.stringify([{ header: true }, ...coreEtfs]), { status: 200 });
      }
      const rows = thematicByPrefix.get(prefix) || [];
      return new Response(JSON.stringify([{ header: true }, ...rows]), { status: 200 });
    }
    if (new URL(url).hostname === "ts-api.cnbc.com" && new URL(url).pathname.startsWith("/harmony/app/bars/")) {
      return new Response(
        JSON.stringify({ barData: { companyName: "Sector ETF", priceBars: makeCnbcBars(80) } }),
        { status: 200 }
      );
    }
    if (new URL(url).hostname === "quote.cnbc.com" && new URL(url).pathname.startsWith("/quote-html-webservice/restQuote")) {
      const m = url.match(/symbols=([^&]+)/);
      const syms = decodeURIComponent(m[1]).split("|");
      const quotes = syms.map((s) => {
        if (s === ".SPX") return { symbol: ".SPX", last: "5900.25", change_pct: "0.65%", curmktstatus: "REG_MKT" };
        if (s === "US3M") return { symbol: "US3M", last: "4.32", change_pct: "0.01" };
        if (s === "US2Y") return { symbol: "US2Y", last: "4.10", change_pct: "-0.02" };
        if (s === "US10Y") return { symbol: "US10Y", last: "4.45", change_pct: "0.03" };
        return {
          symbol: s,
          name: `${s} Name`,
          last: "120.50",
          change_pct: "0.85%",
          yrhiprice: "130.00",
          yrloprice: "90.00",
          fpe: "21.5",
          dividendyield: "1.4",
          curmktstatus: "REG_MKT",
          EventData: { next_earnings_date: "2026-05-05" },
        };
      });
      return new Response(JSON.stringify({ FormattedQuoteResult: { FormattedQuote: quotes } }), {
        status: 200,
      });
    }
    return new Response("err", { status: 404 });
  };

  // 1. Sector trends discovers all 32 ETFs (including XOP via preferRe), computes horizons, and caches
  const trends1 = await fetchEdgeSectorTrends();
  assert.equal(trends1.count, 32);
  assert.ok(trends1.trends.XOP, "preferRe should pick XOP (Exploration) over XES");
  assert.equal(trends1.trends.XLY.name, "Consumer Discretionary");
  assert.equal(trends1.trends.XLC.name, "Communication Services");

  // Cached hit on repeat
  const trends2 = await fetchEdgeSectorTrends();
  assert.equal(trends2.count, 32);

  // Explicit requestedSymbols list
  const customTrends = await fetchEdgeSectorTrends(null, ["XLK", "XLF", "BAD SYMBOL!"]);
  assert.equal(customTrends.count, 2);

  // 2. Market pulse merges cached sector-etfs + cached sector-trends + live benchmarks & yield curve
  const pulse1 = await fetchEdgeMarketPulse();
  assert.equal(pulse1.market_status, "REG_MKT");
  assert.equal(pulse1.risk_free_rate_pct, 4.32);
  assert.equal(pulse1.spread_10y_2y_bps, 35);
  assert.equal(pulse1.sectors.length, 32);
  assert.ok(pulse1.sectors[0].ret_30d != null, "cached multi-horizon trends attached");

  // Repeat hits Edge Cache
  const pulse2 = await fetchEdgeMarketPulse();
  assert.equal(pulse2.sectors.length, 32);

  // 3. Watchlist quotes (empty + equities + crypto + sparklines)
  const emptyWl = await fetchEdgeWatchlistQuotes(wasm, ["STRESS-1"]);
  assert.deepEqual(emptyWl.quotes, []);

  const wl = await fetchEdgeWatchlistQuotes(wasm, ["AAPL", "BTC-USD", "AAPL"], true);
  assert.equal(wl.quotes.length, 2);
  assert.equal(wl.quotes[0].symbol, "AAPL");
  assert.equal(wl.quotes[0].range_52w_pct, 76.3);
  assert.ok(Array.isArray(wl.quotes[0].sparkline) && wl.quotes[0].sparkline.length === 20);
  assert.equal(wl.quotes[1].symbol, "BTC-USD");
});

test("fetchCachedIntel covers Edge Cache hit, KV hit, analyst_targets SvelteKit parsing, upstream proxy/fallback, and KV hourly write budget cap + 80% warning", async () => {
  const cache = createMockEdgeCache();
  globalThis.caches = cache;
  const kv = createMockKv({
    "xbrl:v2:MSFT": { symbol: "MSFT", annual: [{ fy: 2025, revenue: 250_000_000_000 }] },
  });
  const env = { OXIDE_INTEL_KV: kv };

  // 1. KV hit populates Edge Cache -> subsequent call is HIT-EDGE-CACHE
  const kvHit = await fetchCachedIntel(env, null, "xbrl_financials", new URLSearchParams({ symbol: "MSFT" }));
  assert.equal(kvHit.cacheStatus, "HIT-KV");
  assert.equal(kvHit.data.symbol, "MSFT");

  const edgeHit = await fetchCachedIntel(env, null, "xbrl_financials", new URLSearchParams({ symbol: "MSFT" }));
  assert.equal(edgeHit.cacheStatus, "HIT-EDGE-CACHE");

  // 2. analyst_targets SvelteKit devalue unflatten + estimates + ratings dedupe + STRESS short-circuit
  const stressAnalyst = await fetchCachedIntel(
    env,
    null,
    "analyst_targets",
    new URLSearchParams({ symbol: "STRESS-1" })
  );
  assert.equal(stressAnalyst.data.available, false);

  globalThis.fetch = async (url) => {
    if (url.includes("/stocks/nvda/forecast/__data.json")) {
      const flat = [
        { priceTargets: 1, targets: 2, currentRatings: 3, recommendations: 4, estimates: 5, ratings: 6 },
        { avg: 7, median: 8, high: 9, low: 10, numPriceTargets: 11, currency: 12 },
        { average: 7, updated: 13, chart: 14 },
        { consensus: 15, score: 16, count: 17, strongBuy: 18, buy: 19, hold: 20, sell: 21, strongSell: 21 },
        [22],
        { table: 23, stats: 24, epsBasis: 25 },
        [26],
        "$180.00",
        182,
        220,
        140,
        42,
        "USD",
        "2026-03-09",
        [27],
        "Strong Buy",
        4.7,
        42,
        32,
        8,
        2,
        0,
        { month: 28, strongBuy: 18, buy: 19, hold: 20, sell: 21, strongSell: 21, total: 17 },
        { annual: 29, quarterly: 29 },
        { annual: 30, quarterly: 30 },
        "normalized",
        {
          firm: 31,
          analyst: 32,
          date: 33,
          action_pt: 34,
          rating_new: 35,
          rating_old: 35,
          pt_old: 36,
          pt_now: 37,
          scores: 38,
        },
        { t: 33, c: 37 },
        "2026-03",
        {
          dates: 39,
          lastDate: 21,
          fiscalYear: 40,
          fiscalQuarter: 41,
          revenue: 42,
          revenueGrowth: 43,
          adjustedEps: 44,
          adjustedEpsGrowth: 45,
          netIncome: 46,
          grossMargin: 47,
          freeCashFlow: 48,
          dps: 49,
          peForward: 50,
          analysts: 51,
        },
        { revenueThis: 52, revenueNext: 52, epsThis: 52, epsNext: 52 },
        "Goldman Sachs",
        "Toshiya Hari",
        "2026-03-08",
        "Raises Target",
        "Buy",
        160,
        190,
        { stars: 5 },
        [53, 54],
        [55, 56],
        [57, 58],
        [59, 60],
        [61, 61],
        [62, 62],
        [61, 61],
        [63, 63],
        [64, 64],
        [65, 65],
        [66, 66],
        [67, 67],
        [68, 68],
        { this: 59, last: 63, growth: 61 },
        "2026-01-31",
        "2027-01-31",
        "2026",
        "2027",
        "[PRO]",
        "Q1",
        130_000_000_000,
        "[PRO]",
        "45.0%",
        3.25,
        75_000_000_000,
        74.5,
        65_000_000_000,
        0.04,
        29.5,
        40,
      ];
      return new Response(JSON.stringify({ nodes: [{}, {}, { data: flat }] }), { status: 200 });
    }
    if (url.includes("/stocks/nvda/ratings/__data.json")) {
      return new Response("not found", { status: 404 });
    }
    return new Response("err", { status: 500 });
  };
  const analystRes = await fetchCachedIntel(
    env,
    null,
    "analyst_targets",
    new URLSearchParams({ symbol: "NVDA" })
  );
  assert.equal(analystRes.cacheStatus, "MISS");
  assert.equal(analystRes.data.available, true);
  assert.equal(analystRes.data.price_targets.average, 180);
  assert.equal(analystRes.data.individual_ratings[0].pt_change_pct, 18.8);
  assert.equal(analystRes.data.forward_estimates.length, 2);

  // 3. Upstream failure fallback -> 502 when both primary & Supabase fail
  globalThis.fetch = async () => new Response("down", { status: 503 });
  const failRes = await fetchCachedIntel(
    env,
    null,
    "analyst_targets",
    new URLSearchParams({ symbol: "BROKEN" })
  );
  assert.equal(failRes.status, 502);
  assert.ok(failRes.data.error);

  // 4. Preview environment skips KV writes
  globalThis.fetch = async (url) => {
    assert.ok(url.includes("live-intel?action=insider_flow"));
    return new Response(JSON.stringify({ symbol: "AAPL", transactions: [] }), { status: 200 });
  };
  const prevPuts = kv.puts.length;
  await fetchCachedIntel(
    { OXIDE_INTEL_KV: kv, OXIDE_ENV: "preview" },
    null,
    "insider_flow",
    new URLSearchParams({ symbol: "AAPL" })
  );
  assert.equal(kv.puts.length, prevPuts);

  // 5. KV write hourly budget cap (35/hr) + 80% warning callback (at 28th write) + hourly reset
  let fakeNow = Date.now() + 3 * 3_600_000;
  Date.now = () => fakeNow;
  console.warn = () => {};

  const freshCache = createMockEdgeCache();
  globalThis.caches = freshCache;
  const budgetKv = createMockKv();
  const budgetEnv = { OXIDE_INTEL_KV: budgetKv };

  globalThis.fetch = async (url) => {
    const u = new URL(url);
    return new Response(JSON.stringify({ symbol: u.searchParams.get("symbol"), ok: true }), {
      status: 200,
    });
  };

  const warnings = [];
  for (let i = 0; i < 37; i++) {
    await fetchCachedIntel(
      budgetEnv,
      null,
      "xbrl_financials",
      new URLSearchParams({ symbol: `BUD${i}` }),
      (info) => warnings.push(info)
    );
  }
  assert.equal(budgetKv.puts.length, 35, "KV writes must cap at MAX_KV_WRITES_PER_HOUR=35");
  assert.equal(warnings.length, 1, "80% warning callback fires exactly once per hour bucket");
  assert.equal(warnings[0].writes_this_hour, 28);
  assert.equal(getKvBudgetSnapshot().edge_cache_only_fallback, true);
  assert.equal(getKvBudgetSnapshot().writes_this_hour, 35);

  // Advancing 1 hour resets the KV budget bucket
  fakeNow += 3_600_000;
  const resetSnap = getKvBudgetSnapshot();
  assert.equal(resetSnap.writes_this_hour, 0);
  assert.equal(resetSnap.edge_cache_only_fallback, false);
});
