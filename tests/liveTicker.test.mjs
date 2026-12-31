import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { state } from "../web/src/store.js";
import { isCryptoSymbol } from "../web/src/utils/format.js";
import {
  formatTickTimeLabel,
  isMutualFundSymbol,
  resolvePollIntervalMs,
  subscribeLiveTicker,
} from "../web/src/services/liveTicker.js";

const origFetch = globalThis.fetch;
const origWebSocket = globalThis.WebSocket;
const origDocument = globalThis.document;
const origSetTimeout = globalThis.setTimeout;
const origClearTimeout = globalThis.clearTimeout;
const origDateNow = Date.now;
const origRuntimeMode = state.runtimeMode;
const origIsCfEdge = state.isCloudflareEdge;

function installFakeClock(startMs = 1_750_000_000_000) {
  let now = startMs;
  let nextId = 1;
  const timers = new Map();

  Date.now = () => now;
  globalThis.setTimeout = (fn, delay = 0) => {
    const id = nextId++;
    timers.set(id, { id, fn, delay: Number(delay) || 0, due: now + Math.max(0, Number(delay) || 0) });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };

  return {
    get now() {
      return now;
    },
    pending() {
      return Array.from(timers.values()).sort((a, b) => a.due - b.due);
    },
    advance(ms) {
      const target = now + ms;
      while (true) {
        const next = Array.from(timers.values())
          .filter((t) => t.due <= target)
          .sort((a, b) => a.due - b.due || a.id - b.id)[0];
        if (!next) break;
        timers.delete(next.id);
        now = next.due;
        next.fn();
      }
      now = target;
    },
  };
}

function installMockDocument(initialVisibility = "visible") {
  const listeners = new Map();
  const doc = {
    visibilityState: initialVisibility,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    setVisibility(nextState) {
      doc.visibilityState = nextState;
      for (const fn of listeners.get("visibilitychange") || []) fn();
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
  };
  globalThis.document = doc;
  return doc;
}

function installMockWebSocket({ throwOnConstruct = false } = {}) {
  const instances = [];
  class MockWebSocket {
    constructor(url) {
      if (throwOnConstruct) throw new Error("ws_blocked");
      this.url = url;
      this.sent = [];
      this.closed = false;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      instances.push(this);
    }
    send(data) {
      this.sent.push(data);
    }
    close() {
      this.closed = true;
    }
    emitOpen() {
      this.onopen?.({});
    }
    emitMessage(payload) {
      const data = typeof payload === "string" ? payload : JSON.stringify(payload);
      this.onmessage?.({ data });
    }
    emitError() {
      this.onerror?.(new Error("ws_err"));
    }
    emitClose() {
      this.onclose?.({});
    }
  }
  globalThis.WebSocket = MockWebSocket;
  return instances;
}

async function flushMicrotasks() {
  await new Promise((resolve) => origSetTimeout(resolve, 10));
}

afterEach(() => {
  globalThis.fetch = origFetch;
  globalThis.WebSocket = origWebSocket;
  globalThis.document = origDocument;
  globalThis.setTimeout = origSetTimeout;
  globalThis.clearTimeout = origClearTimeout;
  Date.now = origDateNow;
  state.runtimeMode = origRuntimeMode;
  state.isCloudflareEdge = origIsCfEdge;
});

test("liveTicker classifiers, adaptive cadence resolver, and tick time label formatter", () => {
  assert.equal(isCryptoSymbol("BTC-USD"), true);
  assert.equal(isCryptoSymbol("ETHUSDT"), true);
  assert.equal(isCryptoSymbol("NVDA"), false);

  assert.equal(isMutualFundSymbol("FXAIX"), true);
  assert.equal(isMutualFundSymbol("vtsax"), true);
  assert.equal(isMutualFundSymbol("NVDA"), false);
  assert.equal(isMutualFundSymbol(""), false);

  assert.equal(resolvePollIntervalMs("", "REG_MKT"), null);
  assert.equal(resolvePollIntervalMs("STRESS-CRASH", "REG_MKT"), null);
  assert.equal(resolvePollIntervalMs("FXAIX", "REG_MKT"), null);
  assert.equal(resolvePollIntervalMs("AAPL", "REG_MKT"), 8_000);
  assert.equal(resolvePollIntervalMs("AAPL", "OPEN"), 8_000);
  assert.equal(resolvePollIntervalMs("AAPL", "PRE_MKT"), 15_000);
  assert.equal(resolvePollIntervalMs("AAPL", "POST_MKT"), 15_000);
  assert.equal(resolvePollIntervalMs("AAPL", "PRE_OPEN"), 15_000);
  assert.equal(resolvePollIntervalMs("AAPL", "CLOSED"), null);
  assert.equal(resolvePollIntervalMs("BTC-USD", "LIVE_24_7"), 8_000);
  assert.equal(resolvePollIntervalMs("AAPL", "UNKNOWN"), 15_000);

  assert.equal(formatTickTimeLabel(""), "");
  assert.equal(formatTickTimeLabel("not-a-timestamp"), "");
  const label = formatTickTimeLabel("2026-03-10T14:35:09Z");
  assert.match(label, /^\d{2}:\d{2}:\d{2}$/);
});

test("crypto WebSocket streams Coinbase ticks with 650ms throttle coalescing and fails over to Binance WS", async () => {
  const clock = installFakeClock();
  const doc = installMockDocument("visible");
  const sockets = installMockWebSocket();

  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "api.exchange.coinbase.com") {
      return new Response(
        JSON.stringify({
          price: "95000.5",
          open_24h: "94000",
          high_24h: "96000",
          low_24h: "93500",
          volume: "1234.5",
          time: "2026-03-10T12:00:00Z",
        }),
        { status: 200 }
      );
    }
    return new Response("not found", { status: 404 });
  };

  const ticks = [];
  const statuses = [];
  const sub = subscribeLiveTicker("BTC-USD", {
    onTick: (t) => ticks.push(t),
    onStatus: (s) => statuses.push(s),
  });

  await flushMicrotasks();
  // Seeded by 1 REST tick + opened Coinbase WS
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].source, "Coinbase Spot");
  assert.equal(ticks[0].last, 95000.5);
  assert.equal(sockets.length, 1);
  const wsHost0 = new URL(sockets[0].url).hostname;
  assert.ok(wsHost0 === "coinbase.com" || wsHost0.endsWith(".coinbase.com"));

  sockets[0].emitOpen();
  assert.equal(sockets[0].sent.length, 1);
  const subMsg = JSON.parse(sockets[0].sent[0]);
  assert.equal(subMsg.type, "subscribe");
  assert.deepEqual(subMsg.product_ids, ["BTC-USD"]);
  assert.equal(statuses.at(-1).transport, "ws");

  // Ignore non-ticker, invalid price, and malformed JSON messages
  sockets[0].emitMessage({ type: "subscriptions" });
  sockets[0].emitMessage({ type: "ticker", price: "0" });
  sockets[0].emitMessage("{bad json");
  assert.equal(ticks.length, 1);

  // First valid WS tick emits immediately
  sockets[0].emitMessage({
    type: "ticker",
    price: "95100",
    open_24h: "94000",
    high_24h: "96000",
    low_24h: "93500",
    volume_24h: "5000",
    time: "2026-03-10T12:00:01Z",
  });
  assert.equal(ticks.length, 2);
  assert.equal(ticks[1].source, "Coinbase Live WS");
  assert.equal(ticks[1].last, 95100);

  // Rapid burst within 650ms coalesces to the latest tick only
  clock.advance(100);
  sockets[0].emitMessage({ type: "ticker", price: "95200", open_24h: "94000" });
  clock.advance(100);
  sockets[0].emitMessage({ type: "ticker", price: "95300", open_24h: "94000" });
  assert.equal(ticks.length, 2);

  clock.advance(500);
  assert.equal(ticks.length, 3);
  assert.equal(ticks[2].last, 95300);

  // Coinbase error message triggers immediate failover to Binance WS
  sockets[0].emitMessage({ type: "error", message: "product unavailable" });
  assert.equal(sockets[0].closed, true);
  assert.equal(sockets.length, 2);
  assert.equal(new URL(sockets[1].url).hostname, "stream.binance.com");
  assert.ok(sockets[1].url.includes("btcusdt@miniTicker"));

  sockets[1].emitOpen();
  sockets[1].emitError();
  clock.advance(1000);
  sockets[1].emitMessage({ c: "95450", o: "94000", h: "96200", l: "93000", v: "9000", E: 1750000002000 });
  assert.equal(ticks.length, 4);
  assert.equal(ticks[3].source, "Binance Live WS");
  assert.equal(ticks[3].last, 95450);

  // Invalid Binance messages ignored
  sockets[1].emitMessage({ c: "-5" });
  sockets[1].emitMessage("not-json");
  assert.equal(ticks.length, 4);

  // Tab hidden closes socket and stops timers; tab visible restarts
  doc.setVisibility("hidden");
  assert.equal(sockets[1].closed, true);
  doc.setVisibility("visible");
  assert.equal(sockets.length, 3);

  // Closing an already-opened socket schedules 4000ms reconnect
  sockets[2].emitOpen();
  sockets[2].emitClose();
  assert.equal(clock.pending().some((t) => t.delay === 4_000), true);
  clock.advance(4_000);
  assert.equal(sockets.length, 4);

  sub.destroy();
  assert.equal(doc.listenerCount("visibilitychange"), 0);
});

test("crypto WebSocket close before message fails over to Binance, then REST polling when WS is blocked", async () => {
  const clock = installFakeClock();
  installMockDocument("visible");
  const sockets = installMockWebSocket();

  let binanceRestCalls = 0;
  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === "api.exchange.coinbase.com") {
      return new Response("down", { status: 503 });
    }
    if (new URL(url).hostname === "data-api.binance.vision") {
      binanceRestCalls += 1;
      return new Response(
        JSON.stringify({
          lastPrice: "3200.5",
          priceChange: "50.5",
          priceChangePercent: "1.6",
          openPrice: "3150",
          highPrice: "3250",
          lowPrice: "3100",
          prevClosePrice: "3150",
          volume: "45000",
        }),
        { status: 200 }
      );
    }
    return new Response("err", { status: 404 });
  };

  const ticks = [];
  const sub = subscribeLiveTicker("ETH-USD", { onTick: (t) => ticks.push(t) });
  await flushMicrotasks();

  // Coinbase REST failed -> Binance REST fallback seeded initial tick
  assert.equal(binanceRestCalls, 1);
  assert.equal(ticks[0].source, "Binance Spot");
  assert.equal(ticks[0].last, 3200.5);

  // Coinbase WS closes without receiving a message -> switches to Binance after 600ms
  sockets[0].emitClose();
  assert.equal(clock.pending().some((t) => t.delay === 600), true);
  clock.advance(600);
  assert.equal(sockets.length, 2);
  assert.ok(sockets[1].url.includes("ethusdt@miniTicker"));

  // Binance WS closes without ever opening -> falls back smoothly to REST polling
  sockets[1].emitClose();
  await flushMicrotasks();
  assert.equal(binanceRestCalls, 2);
  assert.equal(clock.pending().some((t) => t.delay === 8_000), true);

  sub.destroy();

  // Constructor throw also falls back directly to REST polling
  installMockWebSocket({ throwOnConstruct: true });
  const sub2 = subscribeLiveTicker("SOL-USD", { onTick: (t) => ticks.push(t) });
  await flushMicrotasks();
  assert.ok(binanceRestCalls >= 4);
  sub2.destroy();
});

test("equity adaptive polling respects 8s open / 15s extended / stopped closed, pause/resume/refreshNow, and mutual funds", async () => {
  const clock = installFakeClock();
  installMockDocument("visible");
  state.runtimeMode = "server";
  state.isCloudflareEdge = false;

  const responses = [
    { available: true, last: 185.2, market_status: "REG_MKT", last_time: "2026-03-10T15:00:00Z" },
    { available: true, last: 186.1, market_status: "POST_MKT", last_time: "2026-03-10T21:05:00Z" },
    { available: true, last: 186.0, market_status: "CLOSED", last_time: "2026-03-10T22:00:00Z" },
    { available: true, last: 187.5, market_status: "REG_MKT", last_time: "2026-03-11T14:30:00Z" },
  ];
  let respIdx = 0;
  let fetchedUrls = [];
  globalThis.fetch = async (url) => {
    fetchedUrls.push(String(url));
    // Simulate first local /api/quote failing once so fallback to CLOUDFLARE_EDGE_API_BASE is exercised
    if (fetchedUrls.length === 1) {
      return new Response("local busy", { status: 502 });
    }
    const body = responses[Math.min(respIdx++, responses.length - 1)];
    return new Response(JSON.stringify(body), { status: 200 });
  };

  const ticks = [];
  const statuses = [];
  const sub = subscribeLiveTicker("NVDA", {
    onTick: (t) => ticks.push(t),
    onStatus: (s) => statuses.push(s),
  });
  await flushMicrotasks();

  // First poll: local failed -> fell back to edge URL -> REG_MKT -> scheduled 8s poll
  assert.equal(fetchedUrls.length, 2);
  assert.ok(fetchedUrls[1].includes("/api/quote?symbol=NVDA"));
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].transport, "poll");
  assert.equal(clock.pending()[0].delay, 8_000);

  // Advance 8s -> POST_MKT -> schedules 15s poll
  clock.advance(8_000);
  await flushMicrotasks();
  assert.equal(ticks.length, 2);
  assert.equal(clock.pending()[0].delay, 15_000);

  // Advance 15s -> CLOSED -> stops polling (0 timers pending)
  clock.advance(15_000);
  await flushMicrotasks();
  assert.equal(ticks.length, 3);
  assert.equal(statuses.at(-1).mode, "closed");
  assert.equal(clock.pending().length, 0);

  // Pause / isPaused / refreshNow while paused / resume (and no-op resume when active)
  sub.pause();
  assert.equal(sub.isPaused(), true);
  assert.equal(statuses.at(-1).mode, "paused");

  await sub.refreshNow();
  assert.equal(ticks.length, 4);
  assert.equal(statuses.at(-1).mode, "paused");

  sub.resume();
  assert.equal(sub.isPaused(), false);
  // Second resume is a safe no-op
  sub.resume();
  await flushMicrotasks();
  assert.equal(ticks.length, 5);

  sub.destroy();
  // refreshNow after destroy is a no-op
  const beforeDestroyRefresh = ticks.length;
  await sub.refreshNow();
  assert.equal(ticks.length, beforeDestroyRefresh);

  // Failed quote fetch enters idle mode and retries in 15s
  globalThis.fetch = async () => new Response("err", { status: 500 });
  const idleStatuses = [];
  const subErr = subscribeLiveTicker("MSFT", { onStatus: (s) => idleStatuses.push(s) });
  await flushMicrotasks();
  assert.equal(idleStatuses.at(-1).mode, "idle");
  assert.equal(clock.pending().some((t) => t.delay === 15_000), true);
  subErr.destroy();

  // Mutual fund fetches once and emits NAV closed status with 0 repeating timers
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ available: true, last: 192.4, market_status: "CLOSED", last_time: "2026-03-10" }),
      { status: 200 }
    );
  const mfTicks = [];
  const mfStatuses = [];
  const subMf = subscribeLiveTicker("FXAIX", {
    onTick: (t) => mfTicks.push(t),
    onStatus: (s) => mfStatuses.push(s),
  });
  await flushMicrotasks();
  assert.equal(mfTicks.length, 1);
  assert.equal(mfStatuses.at(-1).marketStatus, "NAV");
  assert.equal(clock.pending().length, 0);
  subMf.destroy();

  // STRESS-* symbol does not poll at all
  let stressFetches = 0;
  globalThis.fetch = async () => {
    stressFetches += 1;
    return new Response("{}", { status: 200 });
  };
  const subStress = subscribeLiveTicker("STRESS-REGIME");
  await subStress.refreshNow();
  assert.equal(stressFetches, 0);
  subStress.destroy();
});
