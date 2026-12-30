import { ASSET_PREFIX, CLOUDFLARE_EDGE_API_BASE, state } from "../store.js";
import { isCryptoSymbol } from "../utils/format.js";

const COINBASE_WS_URL = "wss://ws-feed.exchange.coinbase.com";
const REGULAR_POLL_MS = 8_000;
const EXTENDED_POLL_MS = 15_000;
const WS_THROTTLE_MS = 650;

export function isMutualFundSymbol(symbol) {
  const s = String(symbol || "").trim().toUpperCase();
  return /^[A-Z]{5}$/.test(s) && s.endsWith("X");
}

/**
 * Determines optimal zero-cost polling cadence for non-WebSocket quotes:
 * - Mutual funds (once-daily NAV) & closed US sessions: null (auto-paused, 0 requests)
 * - Regular market hours: 8s
 * - Pre-market / After-hours: 15s
 */
export function resolvePollIntervalMs(symbol, marketStatus) {
  if (!symbol || String(symbol).startsWith("STRESS-") || isMutualFundSymbol(symbol)) {
    return null;
  }
  const st = String(marketStatus || "").toUpperCase();
  if (st === "REG_MKT" || st === "OPEN") return REGULAR_POLL_MS;
  if (st === "PRE_MKT" || st === "POST_MKT" || st.includes("PRE") || st.includes("POST")) {
    return EXTENDED_POLL_MS;
  }
  if (st === "CLOSED") return null;
  if (st === "LIVE_24_7") return REGULAR_POLL_MS;
  return EXTENDED_POLL_MS;
}

export function formatTickTimeLabel(rawTime) {
  if (!rawTime) return "";
  const d = new Date(rawTime);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

async function fetchDirectCryptoTick(symbol) {
  const upper = symbol.toUpperCase();
  try {
    const resp = await fetch(
      `https://api.exchange.coinbase.com/products/${encodeURIComponent(upper)}/ticker`,
      { signal: AbortSignal.timeout(4_500) }
    );
    if (resp.ok) {
      const j = await resp.json();
      const last = Number(j?.price);
      if (Number.isFinite(last) && last > 0) {
        const open = Number(j?.open_24h);
        const hasOpen = Number.isFinite(open) && open > 0;
        return {
          symbol: upper,
          available: true,
          last,
          change: hasOpen ? last - open : null,
          change_pct: hasOpen ? ((last - open) / open) * 100 : null,
          open: hasOpen ? open : null,
          high: Number.isFinite(Number(j?.high_24h)) ? Number(j.high_24h) : null,
          low: Number.isFinite(Number(j?.low_24h)) ? Number(j.low_24h) : null,
          prev_close: hasOpen ? open : null,
          volume: Number.isFinite(Number(j?.volume)) ? Number(j.volume) : null,
          market_status: "LIVE_24_7",
          last_time: j?.time || new Date().toISOString(),
          source: "Coinbase Spot",
          transport: "rest",
        };
      }
    }
  } catch (_) {}

  try {
    const pair = upper.endsWith("-USD") ? `${upper.slice(0, -4)}USDT` : upper.replace("-", "");
    const resp = await fetch(
      `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(pair)}`,
      { signal: AbortSignal.timeout(4_500) }
    );
    if (resp.ok) {
      const j = await resp.json();
      const last = Number(j?.lastPrice);
      if (Number.isFinite(last) && last > 0) {
        return {
          symbol: upper,
          available: true,
          last,
          change: Number.isFinite(Number(j?.priceChange)) ? Number(j.priceChange) : null,
          change_pct: Number.isFinite(Number(j?.priceChangePercent))
            ? Number(j.priceChangePercent)
            : null,
          open: Number.isFinite(Number(j?.openPrice)) ? Number(j.openPrice) : null,
          high: Number.isFinite(Number(j?.highPrice)) ? Number(j.highPrice) : null,
          low: Number.isFinite(Number(j?.lowPrice)) ? Number(j.lowPrice) : null,
          prev_close: Number.isFinite(Number(j?.prevClosePrice)) ? Number(j.prevClosePrice) : null,
          volume: Number.isFinite(Number(j?.volume)) ? Number(j.volume) : null,
          market_status: "LIVE_24_7",
          last_time: new Date().toISOString(),
          source: "Binance Spot",
          transport: "rest",
        };
      }
    }
  } catch (_) {}
  return null;
}

async function fetchEdgeQuoteOnce(symbol) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-")) return null;
  if (isCryptoSymbol(upper)) {
    return fetchDirectCryptoTick(upper);
  }

  const urls = [];
  if (state.runtimeMode === "server" || state.isCloudflareEdge) {
    urls.push(`${ASSET_PREFIX}api/quote?symbol=${encodeURIComponent(upper)}`);
  }
  const edgeUrl = `${CLOUDFLARE_EDGE_API_BASE}/api/quote?symbol=${encodeURIComponent(upper)}`;
  if (!urls.includes(edgeUrl)) urls.push(edgeUrl);

  for (const url of urls) {
    try {
      const resp = await fetch(url, {
        credentials: url.startsWith("http") ? "omit" : "same-origin",
        signal: AbortSignal.timeout(5_500),
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      if (data?.available && Number.isFinite(Number(data.last)) && Number(data.last) > 0) {
        return { ...data, transport: "poll" };
      }
    } catch (_) {}
  }
  return null;
}

/**
 * Subscribes a symbol to real-time price updates at $0.00/mo:
 * - Crypto: Direct Coinbase/Binance public WebSocket (0 backend requests)
 * - Equities/ETFs: Visibility-aware adaptive polling of 5s Edge-cached /api/quote
 */
export function subscribeLiveTicker(rawSymbol, { onTick, onStatus } = {}) {
  const symbol = String(rawSymbol || "").trim().toUpperCase();
  let destroyed = false;
  let paused = false;
  let ws = null;
  let pollTimer = null;
  let reconnectTimer = null;
  let throttleTimer = null;
  let pendingWsTick = null;
  let lastEmitAt = 0;
  let lastStatus = "";
  let wsMode = "coinbase"; // "coinbase" | "binance"

  const emitStatus = (st) => {
    if (destroyed) return;
    onStatus?.(st);
  };

  const clearTimers = () => {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (throttleTimer) {
      clearTimeout(throttleTimer);
      throttleTimer = null;
    }
  };

  const closeSocket = () => {
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      } catch (_) {}
      ws = null;
    }
  };

  const isTabVisible = () =>
    typeof document === "undefined" || document.visibilityState !== "hidden";

  const emitThrottledTick = (tick) => {
    if (destroyed || paused || !tick) return;
    const now = Date.now();
    const wait = WS_THROTTLE_MS - (now - lastEmitAt);
    if (wait <= 0) {
      lastEmitAt = now;
      pendingWsTick = null;
      onTick?.(tick);
      return;
    }
    pendingWsTick = tick;
    if (!throttleTimer) {
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        if (!destroyed && !paused && pendingWsTick) {
          lastEmitAt = Date.now();
          const t = pendingWsTick;
          pendingWsTick = null;
          onTick?.(t);
        }
      }, wait);
    }
  };

  const scheduleNextPoll = (marketStatus) => {
    if (destroyed || paused || !isTabVisible()) return;
    if (pollTimer) clearTimeout(pollTimer);
    const delay = resolvePollIntervalMs(symbol, marketStatus);
    if (delay == null) {
      emitStatus({ mode: "closed", marketStatus: marketStatus || "CLOSED" });
      return;
    }
    pollTimer = setTimeout(runPollOnce, delay);
  };

  const runPollOnce = async () => {
    if (destroyed || paused || !isTabVisible()) return;
    const tick = await fetchEdgeQuoteOnce(symbol);
    if (destroyed || paused) return;
    if (tick) {
      lastStatus = tick.market_status || lastStatus;
      onTick?.(tick);
      emitStatus({
        mode: lastStatus === "CLOSED" ? "closed" : "live",
        transport: tick.transport || "poll",
        marketStatus: lastStatus,
        lastTime: tick.last_time,
      });
      scheduleNextPoll(lastStatus);
    } else {
      emitStatus({ mode: "idle", marketStatus: lastStatus || "UNKNOWN" });
      pollTimer = setTimeout(runPollOnce, EXTENDED_POLL_MS);
    }
  };

  const connectCryptoWs = () => {
    if (destroyed || paused || !isTabVisible() || typeof WebSocket === "undefined") return;
    closeSocket();
    let openedOnce = false;
    let receivedMsg = false;

    try {
      if (wsMode === "coinbase") {
        ws = new WebSocket(COINBASE_WS_URL);
        ws.onopen = () => {
          if (destroyed || !ws) return;
          openedOnce = true;
          ws.send(
            JSON.stringify({
              type: "subscribe",
              product_ids: [symbol],
              channels: ["ticker"],
            })
          );
          emitStatus({ mode: "live", transport: "ws", marketStatus: "LIVE_24_7" });
        };
        ws.onmessage = (ev) => {
          if (destroyed || paused) return;
          try {
            const m = JSON.parse(ev.data);
            if (m.type === "error") {
              wsMode = "binance";
              closeSocket();
              connectCryptoWs();
              return;
            }
            if (m.type !== "ticker") return;
            const last = Number(m.price);
            if (!Number.isFinite(last) || last <= 0) return;
            receivedMsg = true;
            const open = Number(m.open_24h);
            const hasOpen = Number.isFinite(open) && open > 0;
            emitThrottledTick({
              symbol,
              available: true,
              last,
              change: hasOpen ? last - open : null,
              change_pct: hasOpen ? ((last - open) / open) * 100 : null,
              open: hasOpen ? open : null,
              high: Number.isFinite(Number(m.high_24h)) ? Number(m.high_24h) : null,
              low: Number.isFinite(Number(m.low_24h)) ? Number(m.low_24h) : null,
              prev_close: hasOpen ? open : null,
              volume: Number.isFinite(Number(m.volume_24h)) ? Number(m.volume_24h) : null,
              market_status: "LIVE_24_7",
              last_time: m.time || new Date().toISOString(),
              source: "Coinbase Live WS",
              transport: "ws",
            });
          } catch (_) {}
        };
      } else {
        const pair = (symbol.endsWith("-USD") ? `${symbol.slice(0, -4)}USDT` : symbol.replace("-", "")).toLowerCase();
        ws = new WebSocket(`wss://stream.binance.com:9443/ws/${pair}@miniTicker`);
        ws.onopen = () => {
          if (destroyed) return;
          openedOnce = true;
          emitStatus({ mode: "live", transport: "ws", marketStatus: "LIVE_24_7" });
        };
        ws.onmessage = (ev) => {
          if (destroyed || paused) return;
          try {
            const m = JSON.parse(ev.data);
            const last = Number(m.c);
            const open = Number(m.o);
            if (!Number.isFinite(last) || last <= 0) return;
            receivedMsg = true;
            const hasOpen = Number.isFinite(open) && open > 0;
            emitThrottledTick({
              symbol,
              available: true,
              last,
              change: hasOpen ? last - open : null,
              change_pct: hasOpen ? ((last - open) / open) * 100 : null,
              open: hasOpen ? open : null,
              high: Number.isFinite(Number(m.h)) ? Number(m.h) : null,
              low: Number.isFinite(Number(m.l)) ? Number(m.l) : null,
              prev_close: hasOpen ? open : null,
              volume: Number.isFinite(Number(m.v)) ? Number(m.v) : null,
              market_status: "LIVE_24_7",
              last_time: m.E ? new Date(Number(m.E)).toISOString() : new Date().toISOString(),
              source: "Binance Live WS",
              transport: "ws",
            });
          } catch (_) {}
        };
      }

      ws.onerror = () => {};
      ws.onclose = () => {
        if (destroyed || paused || !isTabVisible()) return;
        if (!receivedMsg && wsMode === "coinbase") {
          wsMode = "binance";
          reconnectTimer = setTimeout(connectCryptoWs, 600);
        } else if (!openedOnce) {
          // WebSocket blocked by network/proxy -> fall back smoothly to direct REST polling
          runPollOnce();
        } else {
          reconnectTimer = setTimeout(connectCryptoWs, 4_000);
        }
      };
    } catch (_) {
      runPollOnce();
    }
  };

  const start = () => {
    if (destroyed || paused || !symbol || symbol.startsWith("STRESS-")) return;
    if (isCryptoSymbol(symbol)) {
      // Seed immediately with 1 fast REST tick while WS connects
      fetchDirectCryptoTick(symbol).then((t) => {
        if (t && !destroyed && !paused) onTick?.(t);
      });
      connectCryptoWs();
    } else if (isMutualFundSymbol(symbol)) {
      // Single fresh quote fetch for mutual fund NAV; no repeating loop
      fetchEdgeQuoteOnce(symbol).then((t) => {
        if (t && !destroyed) {
          onTick?.(t);
          emitStatus({ mode: "closed", marketStatus: "NAV", lastTime: t.last_time });
        }
      });
    } else {
      runPollOnce();
    }
  };

  const handleVisibility = () => {
    if (destroyed || paused) return;
    if (isTabVisible()) {
      start();
    } else {
      clearTimers();
      closeSocket();
    }
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibility);
  }

  start();

  return {
    pause() {
      paused = true;
      clearTimers();
      closeSocket();
      emitStatus({ mode: "paused", marketStatus: lastStatus });
    },
    resume() {
      if (!paused) return;
      paused = false;
      start();
    },
    isPaused() {
      return paused;
    },
    async refreshNow() {
      if (destroyed) return;
      const tick = await fetchEdgeQuoteOnce(symbol);
      if (tick && !destroyed) {
        lastStatus = tick.market_status || lastStatus;
        onTick?.(tick);
        emitStatus({
          mode: paused ? "paused" : lastStatus === "CLOSED" ? "closed" : "live",
          transport: tick.transport || "poll",
          marketStatus: lastStatus,
          lastTime: tick.last_time,
        });
      }
    },
    destroy() {
      destroyed = true;
      clearTimers();
      closeSocket();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    },
  };
}
