import {
  ASSET_PREFIX,
  CLOUDFLARE_EDGE_API_BASE,
  edgeFetch,
  LIVE_INTEL_URL,
  notifyStore,
  state,
} from "../store.js";
import { isCryptoSymbol, normalizeCnbcEquitySymbol, showToast } from "../utils/format.js";

function buildIntelUrl(queryString) {
  if (state.runtimeMode === "server" || state.isCloudflareEdge) {
    return `${ASSET_PREFIX}api/intel?${queryString}`;
  }
  if (
    queryString.startsWith("action=analyst_targets") ||
    queryString.startsWith("action=universe") ||
    queryString.startsWith("action=discover_institutions")
  ) {
    return `${CLOUDFLARE_EDGE_API_BASE}/api/intel?${queryString}`;
  }
  return `${LIVE_INTEL_URL}?${queryString}`;
}

const SECTOR_EXCLUDE_RE =
  /(2x|3x|short|inverse|leveraged|ultra|covered call|equal weight|prem in|premium income|hedged)/i;

function normalizeDiscoveredSectorName(rawName) {
  let shortName = String(rawName || "")
    .replace(/^Select Sector SPDR Trust\s*-\s*/i, "")
    .replace(/^State Street\s*/i, "")
    .replace(/\s*(Select\s+Sector|Sel\s+Sect)\s+SPDR.*$/i, "")
    .trim();
  if (/^Consumer Disc$/i.test(shortName)) shortName = "Consumer Discretionary";
  if (/^Comm Services$/i.test(shortName)) shortName = "Communication Services";
  return shortName || String(rawName || "").trim();
}

async function discoverBrowserLiveSectorEtfs() {
  const discovered = new Map();
  const queries = [
    { prefix: "Select Sector SPDR", max: 40 },
    { prefix: "Sel Sect SPDR", max: 25 },
    { prefix: "State Street Health Care", max: 15 },
  ];
  const responses = await Promise.all(
    queries.map(async ({ prefix, max }) => {
      try {
        const resp = await fetch(
          `https://symlookup.cnbc.com/symservice/symlookup.do?prefix=${encodeURIComponent(
            prefix
          )}&maxresults=${max}`
        );
        if (!resp.ok) return [];
        const arr = await resp.json();
        return Array.isArray(arr) && arr.length > 1 ? arr.slice(1) : [];
      } catch (_) {
        return [];
      }
    })
  );
  for (const rows of responses) {
    for (const item of rows) {
      const sym = String(item?.symbolName || "").trim().toUpperCase();
      const name = String(item?.companyName || "").trim();
      const cc = String(item?.countryCode || "").trim().toUpperCase();
      if (!sym || sym.includes("-") || sym.includes(".") || sym.length > 5) continue;
      if (cc && cc !== "US") continue;
      if (!/(select\s+sector|sel\s+sect)/i.test(name)) continue;
      if (!/(spdr|state street)/i.test(name)) continue;
      if (SECTOR_EXCLUDE_RE.test(name)) continue;
      if (!discovered.has(sym)) {
        discovered.set(sym, { symbol: sym, name: normalizeDiscoveredSectorName(name) });
      }
    }
  }
  return Array.from(discovered.values()).slice(0, 12);
}

let lastIntel429ToastAt = 0;
function recordEdgeCacheHeader(resp) {
  if (resp?.status === 429) {
    const retrySec = Number(resp.headers?.get?.("Retry-After") || 15);
    const now = Date.now();
    if (now - lastIntel429ToastAt > 4000) {
      lastIntel429ToastAt = now;
      showToast(`Live data rate limit reached — retrying available in ${Math.max(1, Math.round(retrySec))}s.`);
    }
    return;
  }
  const status = resp?.headers?.get?.("X-Oxide-Edge-Cache");
  if (status) {
    state.lastIntelCacheStatus = status;
    notifyStore("edge_cache");
  }
}

function parseCleanFloat(val) {
  if (val == null) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const cleaned = String(val).trim().replace(/%$/, "").replace(/,/g, "");
  if (!cleaned || cleaned === "--" || cleaned === "N/A" || cleaned === "UNCH") return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

const HTML_ENTITY_MAP = {
  "&amp;": "&",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

function stripHtml(raw) {
  return String(raw || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|quot|#39|nbsp);/g, (m) => HTML_ENTITY_MAP[m] || m)
    .replace(/\s+/g, " ")
    .trim();
}

export function aggregateHourlyToSession4h(hourly) {
  const out = [];
  let dayBuf = [];
  let currentUtcDay = null;

  const flushDay = () => {
    for (let i = 0; i < dayBuf.length; i += 4) {
      const chunk = dayBuf.slice(i, i + 4);
      if (!chunk.length) continue;
      const first = chunk[0];
      const last = chunk[chunk.length - 1];
      let high = first.high;
      let low = first.low;
      let volume = 0;
      for (const c of chunk) {
        if (c.high > high) high = c.high;
        if (c.low < low) low = c.low;
        volume += c.volume || 0;
      }
      out.push({
        timestamp: first.timestamp,
        open: first.open,
        high: Math.max(high, first.open, last.close),
        low: Math.min(low, first.open, last.close),
        close: last.close,
        volume,
      });
    }
    dayBuf = [];
  };

  for (const c of hourly || []) {
    const sessionDay = Math.floor((c.timestamp - 18000) / 86400);
    if (currentUtcDay !== sessionDay) {
      if (dayBuf.length) flushDay();
      currentUtcDay = sessionDay;
    }
    dayBuf.push(c);
  }
  if (dayBuf.length) flushDay();
  return out;
}

export function dedupSortCandles(arr) {
  const byTs = new Map();
  for (const c of arr) {
    if (c && Number.isFinite(c.timestamp) && Number.isFinite(c.close) && c.close > 0) {
      const open = Number.isFinite(c.open) && c.open > 0 ? c.open : c.close;
      const high = Number.isFinite(c.high) && c.high > 0 ? c.high : c.close;
      const low = Number.isFinite(c.low) && c.low > 0 ? c.low : c.close;
      byTs.set(c.timestamp, {
        timestamp: c.timestamp,
        open,
        high: Math.max(high, open, c.close),
        low: Math.min(low, open, c.close),
        close: c.close,
        volume: Number.isFinite(c.volume) ? Math.max(0, c.volume) : 0,
      });
    }
  }
  return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
}

export function indexCatalogInstruments() {
  if (!state.catalog || !Array.isArray(state.catalog.instruments)) return;
  for (const inst of state.catalog.instruments) {
    state.instrumentMap.set(inst.symbol.toUpperCase(), inst);
  }
}

export function getInstrumentMeta(symbol) {
  const upper = String(symbol || "").toUpperCase();
  const found = state.instrumentMap.get(upper);
  if (found) return found;
  const isCrypto = isCryptoSymbol(upper);
  const isMf = upper.length === 5 && upper.endsWith("X");
  return {
    symbol: upper,
    name: `${upper} (Live Exchange Security)`,
    universe: isCrypto ? "Crypto Spot" : isMf ? "Mutual Funds" : "Listed Equities",
    issuer_or_industry: isCrypto
      ? "Digital Asset"
      : isMf
      ? "Open-End Mutual Fund"
      : "Live Market Series",
    sector: isCrypto ? "crypto_spot" : isMf ? "mutual_fund" : "listed_equity",
    sector_label: isCrypto ? "Digital Assets (24/7)" : isMf ? "Mutual Funds" : "Listed Equities",
    trading_days_per_year: isCrypto ? 365.25 : 252,
  };
}

export async function fetchLiveMarketUniverse() {
  try {
    const primaryUrl = buildIntelUrl("action=universe");
    let resp = await edgeFetch(primaryUrl);
    if (!resp.ok && primaryUrl !== `${LIVE_INTEL_URL}?action=universe`) {
      resp = await fetch(`${LIVE_INTEL_URL}?action=universe`);
    }
    if (resp.ok) {
      recordEdgeCacheHeader(resp);
      const data = await resp.json();
      if (data && Array.isArray(data.instruments) && data.instruments.length > 0) {
        return data;
      }
    }
  } catch (_) {}
  return {
    fetched_at: new Date().toISOString(),
    total_sec_equities_indexed: 0,
    instruments: [],
    default_watchlist: [],
    default_portfolio: [],
    screener_symbols: [],
    screener_cohorts: {},
  };
}

export function hydrateStateFromLiveUniverse(liveUni) {
  state.liveUniverse = liveUni;
  if (state.catalog) {
    const merged = new Map();
    for (const inst of state.catalog.instruments || []) {
      merged.set(inst.symbol.toUpperCase(), inst);
    }
    for (const inst of liveUni.instruments || []) {
      merged.set(inst.symbol.toUpperCase(), inst);
    }
    state.catalog.instruments = Array.from(merged.values());
  }
  indexCatalogInstruments();

  if (!state.watchlist || state.watchlist.length === 0) {
    state.watchlist = [...(liveUni.default_watchlist || [])];
  }
  if (!state.symbol) {
    state.symbol =
      state.defaultStartupSymbol ||
      state.watchlist[0] ||
      liveUni.default_watchlist?.[0] ||
      state.catalog?.instruments?.[0]?.symbol ||
      "STRESS-REGIME";
  }
  if (!state.defaultStartupSymbol) {
    state.defaultStartupSymbol = state.symbol;
  }
  if (!state.portfolioSymbols || state.portfolioSymbols.length < 2) {
    state.portfolioSymbols = [...(liveUni.default_portfolio || state.watchlist.slice(0, 5))];
  }
}

export async function searchLiveSymbols(query) {
  const q = String(query || "").trim();
  if (!q) return [];
  const resp = await edgeFetch(buildIntelUrl(`action=search&q=${encodeURIComponent(q)}`));
  if (!resp.ok) return [];
  recordEdgeCacheHeader(resp);
  const json = await resp.json();
  const results = Array.isArray(json.results) ? json.results : [];
  for (const item of results) {
    if (item.symbol) state.instrumentMap.set(item.symbol.toUpperCase(), item);
  }
  return results;
}

export async function fetchDiscoveredInstitutions(query = "", opts = {}) {
  const category = opts.category || state.inst13fCategory || "superstar_funds";
  const page = Number(opts.page ?? state.inst13fPage ?? 0) || 0;
  const days = Number(opts.days ?? state.inst13fDays ?? 365) || 365;
  const qs = `action=discover_institutions&q=${encodeURIComponent(
    query
  )}&category=${encodeURIComponent(category)}&page=${page}&days=${days}`;
  const primaryUrl = buildIntelUrl(qs);
  let resp = await edgeFetch(primaryUrl).catch(() => null);
  if ((!resp || !resp.ok) && primaryUrl !== `${LIVE_INTEL_URL}?${qs}`) {
    resp = await fetch(`${LIVE_INTEL_URL}?${qs}`);
  }
  if (!resp || !resp.ok) throw new Error(`SEC EDGAR discovery HTTP ${resp?.status || "err"}`);
  recordEdgeCacheHeader(resp);
  const json = await resp.json();
  state.inst13fMeta = {
    category: json.category || category,
    category_label: json.category_label || "Superstar Funds & Legends",
    page: Number(json.page ?? page),
    total_estimate: Number(json.total_estimate ?? (json.institutions?.length || 0)),
    has_more: Boolean(json.has_more),
  };
  return Array.isArray(json.institutions) ? json.institutions : [];
}

export async function fetchInstitution13FReport(cik, limit = state.inst13fLimit || 25) {
  const qs = `action=institution_13f&cik=${encodeURIComponent(cik)}&limit=${Number(limit) || 25}`;
  let resp = await edgeFetch(buildIntelUrl(qs));
  if (!resp.ok && state.runtimeMode === "server" && !state.isCloudflareEdge) {
    resp = await fetch(`${LIVE_INTEL_URL}?${qs}`);
  }
  recordEdgeCacheHeader(resp);
  const data = await resp.json();
  if (!resp.ok || data.error) {
    throw new Error(data.error || `SEC 13F HTTP ${resp.status}`);
  }
  for (const h of data.holdings || []) {
    if (h.symbol && /^[A-Z.\-]{1,6}$/.test(h.symbol) && !state.instrumentMap.has(h.symbol)) {
      state.instrumentMap.set(h.symbol, {
        symbol: h.symbol,
        name: h.name || h.symbol,
        universe: "SEC 13F Holding",
        issuer_or_industry: `CUSIP ${h.cusip || "—"}`,
        sector: "listed_equity",
        sector_label: "SEC 13F Equity",
        trading_days_per_year: 252,
      });
    }
  }
  return data;
}

export async function fetchCompanyFilings(symbol) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) {
    return { symbol: upper, cik: null, filings: [] };
  }
  const cached = state.companyFilingsCache.get(upper);
  if (cached && Date.now() - cached.ts < 5 * 60_000) {
    return cached.data;
  }
  const qs = `action=company_filings&symbol=${encodeURIComponent(upper)}`;
  try {
    let resp = await fetch(buildIntelUrl(qs));
    if (!resp.ok && state.runtimeMode === "server" && !state.isCloudflareEdge) {
      resp = await fetch(`${LIVE_INTEL_URL}?${qs}`);
    }
    if (resp.ok) {
      recordEdgeCacheHeader(resp);
      const data = await resp.json();
      if (data && Array.isArray(data.filings)) {
        state.companyFilingsCache.set(upper, { ts: Date.now(), data });
        return data;
      }
    }
  } catch (_) {}
  return { symbol: upper, cik: null, filings: [] };
}

export async function fetchLiveSectorPeers(symbol, maxPeers = 5) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-")) {
    return { sectorLabel: "Stress Scenario", rows: [] };
  }
  const cached = state.peerBenchmarksCache.get(upper);
  if (cached && Date.now() - cached.ts < 2 * 60_000) {
    return cached.data;
  }

  const targetMeta = getInstrumentMeta(upper);
  const allInstruments = state.catalog?.instruments || state.liveUniverse?.instruments || [];
  const sameSector = [];
  const sameUniverse = [];
  for (const inst of allInstruments) {
    const s = String(inst?.symbol || "").trim().toUpperCase();
    if (!s || s === upper || s.startsWith("STRESS-")) continue;
    if (targetMeta.sector && inst.sector === targetMeta.sector) {
      sameSector.push(inst);
    } else if (targetMeta.universe && inst.universe === targetMeta.universe) {
      sameUniverse.push(inst);
    }
  }
  const peerInsts = [...sameSector, ...sameUniverse].slice(0, maxPeers);
  const peerSyms = peerInsts.map((i) => i.symbol.toUpperCase());
  const allSyms = [upper, ...peerSyms];

  if (isCryptoSymbol(upper)) {
    try {
      const resp = await fetch("https://data-api.binance.vision/api/v3/ticker/24hr");
      if (resp.ok) {
        const list = await resp.json();
        const byPair = new Map();
        for (const r of list || []) {
          if (r?.symbol) byPair.set(String(r.symbol).toUpperCase(), r);
        }
        const rows = allSyms
          .map((sym) => {
            const pair = sym.endsWith("-USD") ? `${sym.slice(0, -4)}USDT` : sym;
            const tk = byPair.get(pair);
            const meta = getInstrumentMeta(sym);
            const last = parseCleanFloat(tk?.lastPrice);
            const hi = parseCleanFloat(tk?.highPrice);
            const lo = parseCleanFloat(tk?.lowPrice);
            const rangePct =
              last != null && hi != null && lo != null && hi > lo
                ? ((last - lo) / (hi - lo)) * 100
                : null;
            return {
              symbol: sym,
              name: meta.name || sym,
              isTarget: sym === upper,
              lastPrice: last,
              dayChangePct: parseCleanFloat(tk?.priceChangePercent),
              marketCap: tk?.quoteVolume
                ? `$${(Number(tk.quoteVolume) / 1e6).toFixed(0)}M 24h Vol`
                : "24/7 Spot",
              forwardPe: null,
              roePct: null,
              netMarginPct: null,
              dividendYieldPct: null,
              range52wPct: rangePct,
            };
          })
          .filter((r) => r.lastPrice != null || r.isTarget);
        const res = {
          sectorLabel: targetMeta.sector_label || "Digital Assets (24/7)",
          rows,
        };
        state.peerBenchmarksCache.set(upper, { ts: Date.now(), data: res });
        return res;
      }
    } catch (_) {}
    return { sectorLabel: targetMeta.sector_label || "Digital Assets", rows: [] };
  }

  // Batch-fetch live quotes & fundamentals for target + same-sector peers (Edge-backed, CORS-safe)
  const batchFund = await fetchWasmBatchFundamentals(allSyms);
  const rows = [];
  for (const sym of allSyms) {
    const snap = batchFund.get(sym);
    const meta = getInstrumentMeta(sym);
    const lastPrice = snap?.last ?? null;
    if (lastPrice == null && !snap && sym !== upper) continue;
    const hi52 = snap?.high_52w ?? null;
    const lo52 = snap?.low_52w ?? null;
    const range52wPct =
      lastPrice != null && hi52 != null && lo52 != null && hi52 > lo52
        ? Math.max(0, Math.min(100, ((lastPrice - lo52) / (hi52 - lo52)) * 100))
        : null;
    rows.push({
      symbol: sym,
      name: snap?.name || meta.name || sym,
      isTarget: sym === upper,
      lastPrice,
      dayChangePct: snap?.change_pct ?? null,
      marketCap: snap?.market_cap_view || "—",
      forwardPe: snap?.forward_pe ?? snap?.trailing_pe ?? null,
      roePct: snap?.roe_pct ?? null,
      netMarginPct: snap?.net_margin_pct ?? null,
      dividendYieldPct: snap?.dividend_yield_pct ?? null,
      range52wPct,
    });
  }

  const payload = {
    sectorLabel: targetMeta.sector_label || targetMeta.universe || "Sector Peers",
    rows,
  };
  state.peerBenchmarksCache.set(upper, { ts: Date.now(), data: payload });
  return payload;
}

export async function fetchMarketPulse(force = false) {
  if (
    !force &&
    state.marketPulse &&
    state.marketPulse.sectors?.length > 0 &&
    state.marketPulseFetchedAt &&
    Date.now() - state.marketPulseFetchedAt < 60_000
  ) {
    return state.marketPulse;
  }

  const commitPulse = (data) => {
    state.marketPulse = data;
    state.marketPulseFetchedAt = Date.now();
    if (Number.isFinite(data.risk_free_rate_pct)) {
      state.liveRiskFreeRatePct = data.risk_free_rate_pct;
    }
    notifyStore("market_pulse");
    return data;
  };

  // Tier 1: Same-origin server / Edge API
  if (state.runtimeMode === "server" || state.isCloudflareEdge) {
    try {
      const resp = await fetch(`${ASSET_PREFIX}api/market-pulse`);
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.sectors?.length > 0 && (data.benchmarks?.length || data.yield_curve?.length)) {
          return commitPulse(data);
        }
      }
    } catch (_) {}
  }

  // Tier 2: CORS-enabled live Edge Market Pulse API (powers static WASM mirror & local Rust server)
  try {
    const resp = await edgeFetch(`${CLOUDFLARE_EDGE_API_BASE}/api/market-pulse`);
    if (resp.ok) {
      const data = await resp.json();
      if (data && (data.sectors?.length || data.benchmarks?.length || data.yield_curve?.length)) {
        return commitPulse(data);
      }
    }
  } catch (_) {}

  // Tier 3: Zero-backend CORS-safe browser fallback (symlookup.cnbc.com + ts-api.cnbc.com both allow '*')
  try {
    const sectorEtfs = await discoverBrowserLiveSectorEtfs();
    const benchDefs = [
      [".SPX", "S&P 500", "SPY", "index"],
      [".IXIC", "Nasdaq Composite", "QQQ", "index"],
      [".RUT", "Russell 2000", "IWM", "index"],
      [".VIX", "CBOE VIX", "VIXY", "vol"],
      ["@GC.1", "Gold Futures", "GLD", "commodity"],
      ["@CL.1", "WTI Crude Oil", "USO", "commodity"],
      ["BTC.CM=", "Bitcoin Spot", "BTC-USD", "crypto"],
      ["ETH.CM=", "Ethereum Spot", "ETH-USD", "crypto"],
    ];

    const [sectorRows, benchRows] = await Promise.all([
      Promise.all(
        sectorEtfs.map(async (s) => {
          try {
            const res = await fetchWasmCnbcHarmonyCandles(s.symbol, "1d", 260);
            const bars = res?.candles || [];
            if (bars.length < 2) return null;
            const latest = bars[bars.length - 1];
            const prev = bars[bars.length - 2];
            const hi52 = Math.max(...bars.map((b) => b.high));
            const lo52 = Math.min(...bars.map((b) => b.low));
            return {
              symbol: s.symbol,
              name: s.name,
              last: latest.close,
              change_pct:
                prev.close > 0 ? Number((((latest.close - prev.close) / prev.close) * 100).toFixed(2)) : 0,
              range_52w_pct:
                hi52 > lo52 ? Number((((latest.close - lo52) / (hi52 - lo52)) * 100).toFixed(1)) : null,
            };
          } catch (_) {
            return null;
          }
        })
      ),
      Promise.all(
        benchDefs.map(async ([cnbc, label, inspect_symbol, kind]) => {
          try {
            const res = await fetchWasmCnbcHarmonyCandles(cnbc, "1d", 45);
            const bars = res?.candles || [];
            if (bars.length < 2) return null;
            const latest = bars[bars.length - 1];
            const prev = bars[bars.length - 2];
            return {
              symbol: cnbc,
              inspect_symbol,
              label,
              kind,
              last: latest.close,
              change_pct:
                prev.close > 0 ? Number((((latest.close - prev.close) / prev.close) * 100).toFixed(2)) : 0,
              market_status: "LIVE",
            };
          } catch (_) {
            return null;
          }
        })
      ),
    ]);

    const sectors = sectorRows
      .filter(Boolean)
      .sort((a, b) => (b.change_pct || 0) - (a.change_pct || 0));
    const benchmarks = benchRows.filter(Boolean);

    if (sectors.length > 0 || benchmarks.length > 0) {
      return commitPulse({
        fetched_at: new Date().toISOString(),
        market_status: "LIVE",
        risk_free_rate_pct: state.liveRiskFreeRatePct || 4.25,
        spread_10y_2y_bps: null,
        yield_curve: [],
        benchmarks,
        sectors,
      });
    }
  } catch (_) {}
  return null;
}

function classifyBrowserSectorTrend(ret5d, ret30d) {
  if (ret30d == null || ret5d == null) return { code: "neutral", label: "Live" };
  if (ret30d >= 3.0 && ret5d >= 0.0) return { code: "leading", label: "Leading" };
  if (ret5d >= 1.0 && ret30d < 3.0) return { code: "rotating_in", label: "Rotating In" };
  if (ret30d >= 3.0 && ret5d <= -0.5) return { code: "pullback", label: "Pullback" };
  if (ret30d <= -2.0 && ret5d <= 0.0) return { code: "lagging", label: "Lagging" };
  return { code: "neutral", label: "Rangebound" };
}

function mergeTrendsIntoMarketPulse(trendsObj) {
  if (!trendsObj || typeof trendsObj !== "object") return;
  state.sectorTrends = trendsObj;
  state.sectorTrendsFetchedAt = Date.now();
  if (state.marketPulse && Array.isArray(state.marketPulse.sectors)) {
    state.marketPulse.sectors = state.marketPulse.sectors.map((s) => {
      const tr = trendsObj[s.symbol];
      if (!tr) return s;
      return {
        ...s,
        ret_1d: s.ret_1d ?? s.change_pct ?? tr.ret_1d ?? null,
        ret_3d: tr.ret_3d ?? s.ret_3d ?? null,
        ret_5d: tr.ret_5d ?? s.ret_5d ?? null,
        ret_30d: tr.ret_30d ?? s.ret_30d ?? null,
        ret_90d: tr.ret_90d ?? s.ret_90d ?? null,
        ret_ytd: tr.ret_ytd ?? s.ret_ytd ?? null,
        trend_code: tr.trend_code ?? s.trend_code ?? null,
        trend_label: tr.trend_label ?? s.trend_label ?? null,
        range_52w_pct: s.range_52w_pct ?? tr.range_52w_pct ?? null,
      };
    });
  }
  notifyStore("market_pulse");
}

export async function fetchSectorTrends(force = false) {
  if (
    !force &&
    state.sectorTrends &&
    Object.keys(state.sectorTrends).length >= 10 &&
    Date.now() - state.sectorTrendsFetchedAt < 5 * 60_000
  ) {
    mergeTrendsIntoMarketPulse(state.sectorTrends);
    return state.sectorTrends;
  }

  const syms = (state.marketPulse?.sectors || [])
    .map((s) => s.symbol)
    .filter(Boolean)
    .slice(0, 32);
  const qs = syms.length ? `?symbols=${encodeURIComponent(syms.join(","))}` : "";

  const endpoints = [];
  if (state.runtimeMode === "server" || state.isCloudflareEdge) {
    endpoints.push(`${ASSET_PREFIX}api/sector-trends${qs}`);
  }
  endpoints.push(`${CLOUDFLARE_EDGE_API_BASE}/api/sector-trends${qs}`);

  for (const endpoint of endpoints) {
    try {
      const resp = await edgeFetch(endpoint);
      if (resp.ok) {
        const data = await resp.json();
        if (data?.trends && Object.keys(data.trends).length >= 8) {
          mergeTrendsIntoMarketPulse(data.trends);
          return data.trends;
        }
      }
    } catch (_) {}
  }

  if (syms.length) {
    const trends = {};
    await Promise.all(
      syms.slice(0, 24).map(async (sym) => {
        try {
          const res = await fetchWasmCnbcHarmonyCandles(sym, "1d", 260);
          const bars = res?.candles || [];
          if (bars.length < 6) return;
          const lastBar = bars[bars.length - 1];
          const lastClose = lastBar.close;
          const pctFrom = (n) => {
            const ref = bars[Math.max(0, bars.length - 1 - n)]?.close;
            return ref > 0 ? Number((((lastClose - ref) / ref) * 100).toFixed(2)) : null;
          };
          const lastYear = new Date(lastBar.timestamp * 1000).getUTCFullYear();
          let ytdRef = bars[0]?.close;
          for (let i = bars.length - 1; i >= 0; i--) {
            if (new Date(bars[i].timestamp * 1000).getUTCFullYear() < lastYear) {
              ytdRef = bars[i].close;
              break;
            }
          }
          const ret5d = pctFrom(5);
          const ret30d = pctFrom(21);
          const tr = classifyBrowserSectorTrend(ret5d, ret30d);
          trends[sym] = {
            symbol: sym,
            ret_1d: pctFrom(1),
            ret_3d: pctFrom(3),
            ret_5d: ret5d,
            ret_30d: ret30d,
            ret_90d: pctFrom(63),
            ret_ytd: ytdRef > 0 ? Number((((lastClose - ytdRef) / ytdRef) * 100).toFixed(2)) : null,
            trend_code: tr.code,
            trend_label: tr.label,
          };
        } catch (_) {}
      })
    );
    if (Object.keys(trends).length > 0) {
      mergeTrendsIntoMarketPulse(trends);
      return trends;
    }
  }
  return null;
}

export async function fetchWatchlistQuotes(symbols, includeSparklines = false) {
  const maxBatch = includeSparklines ? 25 : 100;
  const unique = Array.from(
    new Set(
      (symbols || [])
        .map((s) => String(s || "").trim().toUpperCase())
        .filter((s) => s && !s.startsWith("STRESS-"))
    )
  ).slice(0, maxBatch);
  if (!unique.length) return [];

  const endpoints = [];
  if (state.runtimeMode === "server" || state.isCloudflareEdge) {
    endpoints.push(`${ASSET_PREFIX}api/watchlist-quotes`);
  }
  endpoints.push(`${CLOUDFLARE_EDGE_API_BASE}/api/watchlist-quotes`);

  for (const endpoint of endpoints) {
    try {
      const resp = await edgeFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbols: unique, include_sparklines: includeSparklines }),
      });
      if (resp.ok) {
        const json = await resp.json();
        const quotes = Array.isArray(json.quotes) ? json.quotes : [];
        if (quotes.some((q) => q?.last != null)) {
          for (const q of quotes) {
            if (q?.symbol) {
              const prev = state.watchlistQuotes.get(q.symbol);
              state.watchlistQuotes.set(q.symbol, {
                ...(prev || {}),
                ...q,
                sparkline: q.sparkline?.length ? q.sparkline : prev?.sparkline || null,
              });
            }
          }
          if (json.market_status) state.marketStatus = json.market_status;
          notifyStore("watchlist_quotes");
          return quotes;
        }
      }
    } catch (_) {}
  }

  // Zero-backend CORS-safe bar fallback via ts-api.cnbc.com
  const quotes = [];
  await Promise.all(
    unique.slice(0, 12).map(async (sym) => {
      try {
        const cSym = isCryptoSymbol(sym)
          ? toCoinMetricsCnbcSymbol(sym)
          : normalizeCnbcEquitySymbol(sym);
        const res = await fetchWasmCnbcHarmonyCandles(cSym, "1d", 45);
        const bars = res?.candles || [];
        if (bars.length >= 2) {
          const latest = bars[bars.length - 1];
          const prev = bars[bars.length - 2];
          const item = {
            symbol: sym,
            name: res?.companyName || getInstrumentMeta(sym).name || sym,
            last: latest.close,
            change_pct:
              prev.close > 0 ? Number((((latest.close - prev.close) / prev.close) * 100).toFixed(2)) : 0,
            market_status: "LIVE",
            extended_last: null,
            extended_change_pct: null,
            extended_type: null,
            forward_pe: null,
            dividend_yield_pct: null,
            dividend_per_share: null,
            market_cap_view: null,
            next_earnings_date: null,
            div_ex_date: null,
            sparkline: includeSparklines ? bars.slice(-20).map((b) => Number(b.close.toFixed(4))) : null,
          };
          state.watchlistQuotes.set(sym, item);
          quotes.push(item);
        }
      } catch (_) {}
    })
  );
  if (quotes.length) notifyStore("watchlist_quotes");
  return quotes;
}

export async function fetchAnalystTargets(symbol) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) {
    return { symbol: upper, available: false, individual_ratings: [], monthly_recommendations: [] };
  }
  const cached = state.analystTargetsCache.get(upper);
  if (cached && Date.now() - cached.ts < 30 * 60_000) return cached.data;
  try {
    const resp = await edgeFetch(
      buildIntelUrl(`action=analyst_targets&symbol=${encodeURIComponent(upper)}`)
    );
    recordEdgeCacheHeader(resp);
    if (resp.ok) {
      const data = await resp.json();
      if (data && !data.error && Array.isArray(data.individual_ratings)) {
        state.analystTargetsCache.set(upper, { ts: Date.now(), data });
        return data;
      }
    }
  } catch (_) {}
  return { symbol: upper, available: false, individual_ratings: [], monthly_recommendations: [] };
}

export async function fetchXbrlFinancials(symbol) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) return null;
  const cached = state.xbrlCache.get(upper);
  if (cached && Date.now() - cached.ts < 15 * 60_000) return cached.data;
  try {
    const resp = await fetch(buildIntelUrl(`action=xbrl_financials&symbol=${encodeURIComponent(upper)}`));
    recordEdgeCacheHeader(resp);
    if (resp.ok) {
      const data = await resp.json();
      if (data && !data.error && Array.isArray(data.annual)) {
        state.xbrlCache.set(upper, { ts: Date.now(), data });
        return data;
      }
    }
  } catch (_) {}
  return null;
}

export async function fetchInsiderFlow(symbol) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) return null;
  const cached = state.insiderFlowCache.get(upper);
  if (cached && Date.now() - cached.ts < 15 * 60_000) return cached.data;
  try {
    const resp = await fetch(buildIntelUrl(`action=insider_flow&symbol=${encodeURIComponent(upper)}`));
    recordEdgeCacheHeader(resp);
    if (resp.ok) {
      const data = await resp.json();
      if (data && !data.error && Array.isArray(data.transactions)) {
        state.insiderFlowCache.set(upper, { ts: Date.now(), data });
        return data;
      }
    }
  } catch (_) {}
  return null;
}

export async function fetchReverse13fHolders(symbol, companyName = "") {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) return null;
  const cached = state.reverse13fCache.get(upper);
  if (cached && Date.now() - cached.ts < 15 * 60_000) return cached.data;
  try {
    const qs = `action=reverse_13f&symbol=${encodeURIComponent(upper)}${
      companyName ? `&q=${encodeURIComponent(companyName)}` : ""
    }`;
    const resp = await fetch(buildIntelUrl(qs));
    recordEdgeCacheHeader(resp);
    if (resp.ok) {
      const data = await resp.json();
      if (data && !data.error && Array.isArray(data.holders)) {
        state.reverse13fCache.set(upper, { ts: Date.now(), data });
        return data;
      }
    }
  } catch (_) {}
  return null;
}

export async function fetchWasmBatchFundamentals(symbols) {
  const out = new Map();
  const missing = [];

  for (const raw of symbols || []) {
    const upper = String(raw || "").trim().toUpperCase();
    if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) continue;
    const cached = state.wasmFundCache.get(upper);
    if (cached && Date.now() - cached.ts < 120_000) {
      out.set(upper, cached.data);
      continue;
    }
    if (!missing.includes(upper)) missing.push(upper);
  }

  if (!missing.length) return out;

  // Prefer CORS-enabled Edge batch fundamentals endpoint (avoids browser CORS block on quote.cnbc.com)
  const endpoints = [];
  if (state.isCloudflareEdge) endpoints.push(`${ASSET_PREFIX}api/fundamentals/batch`);
  endpoints.push(`${CLOUDFLARE_EDGE_API_BASE}/api/fundamentals/batch`);

  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    let chunkLoaded = false;
    for (const endpoint of endpoints) {
      try {
        const resp = await edgeFetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ symbols: chunk }),
        });
        if (!resp.ok) continue;
        const json = await resp.json();
        const fundObj = json?.fundamentals || {};
        for (const orig of chunk) {
          const snap = fundObj[orig];
          if (snap) {
            state.wasmFundCache.set(orig, { ts: Date.now(), data: snap });
            out.set(orig, snap);
            chunkLoaded = true;
          }
        }
        if (chunkLoaded) break;
      } catch (_) {}
    }
  }

  return out;
}

export async function fetchWasmFundamentals(symbol) {
  const upper = symbol.trim().toUpperCase();
  if (upper.startsWith("STRESS-") || isCryptoSymbol(upper)) {
    return { symbol: upper };
  }
  const map = await fetchWasmBatchFundamentals([upper]);
  return map.get(upper) || { symbol: upper };
}

export async function fetchWasmNews(symbol) {
  const upper = symbol.trim().toUpperCase();
  if (upper.startsWith("STRESS-")) return [];
  const cached = state.wasmNewsCache.get(upper);
  if (cached && Date.now() - cached.ts < 120_000) return cached.data;

  const meta = getInstrumentMeta(upper);
  const shortWords = (meta.name || "").split(/\s+/).slice(0, 2).join(" ");
  const queryTerm =
    upper.length <= 2 || (upper.length === 5 && upper.endsWith("X"))
      ? `${upper} ${shortWords}`
      : upper.replace("-USD", " crypto");

  const articles = [];
  try {
    const qUrl = `https://api.queryly.com/cnbc/json.aspx?queryly_key=31a35d40a9a64ab3&query=${encodeURIComponent(
      queryTerm
    )}&endindex=0&batchsize=6&callback=&showfaceted=false&timezoneoffset=420&facetedfields=formats&facetedkey=formats%7C&facetedvalue=!Press%20Release%7C&additionalindexes=4cd6f71fbf22424d,937d600b0d0d4e23,3bfbe40caee7443e,626fdfcd96444f28`;
    const resp = await fetch(qUrl);
    if (resp.ok) {
      const json = await resp.json();
      for (const item of (json.results || []).slice(0, 6)) {
        const title = stripHtml(item["cn:title"] || item.title);
        if (!title) continue;
        articles.push({
          title,
          summary: stripHtml(item.description || item.summary),
          source: "CNBC",
          published_at: String(item.datePublished || item._pubDate || "").slice(0, 16),
          url: item["cn:liveURL"] || item.url || "https://www.cnbc.com",
        });
      }
    }
  } catch (_) {}

  if (articles.length < 2) {
    try {
      const ySym = upper.replace(/\./g, "-");
      const rssTarget = encodeURIComponent(
        `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${ySym}&region=US&lang=en-US`
      );
      const r2 = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${rssTarget}`);
      if (r2.ok) {
        const j2 = await r2.json();
        for (const item of (j2.items || []).slice(0, 6)) {
          const title = stripHtml(item.title);
          if (!title || articles.some((a) => a.title.toLowerCase() === title.toLowerCase())) {
            continue;
          }
          articles.push({
            title,
            summary: stripHtml(item.description),
            source: "Yahoo Finance",
            published_at: String(item.pubDate || "").slice(0, 16),
            url: item.link || "https://finance.yahoo.com",
          });
        }
      }
    } catch (_) {}
  }

  const finalNews = articles.slice(0, 6);
  state.wasmNewsCache.set(upper, { ts: Date.now(), data: finalNews });
  return finalNews;
}

function aggregateFixedBucketCandles(candles, bucketSec) {
  const byBucket = new Map();
  for (const c of candles) {
    const b = Math.floor(c.timestamp / bucketSec) * bucketSec;
    const cur = byBucket.get(b);
    if (!cur) {
      byBucket.set(b, { ...c, timestamp: b });
    } else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume || 0;
    }
  }
  return Array.from(byBucket.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function toCoinMetricsCnbcSymbol(upper) {
  const base = upper.endsWith("-USD")
    ? upper.slice(0, -4)
    : upper.endsWith("USDT")
    ? upper.slice(0, -4)
    : upper.split("-")[0];
  return `${base}.CM=`;
}

async function fetchWasmCnbcHarmonyCandles(cnbcSym, effectiveTf, safeLimit) {
  const iv =
    effectiveTf === "15m"
      ? "5M"
      : effectiveTf === "1h" || effectiveTf === "4h"
      ? "60M"
      : effectiveTf === "1w"
      ? "1W"
      : "1D";
  const fmtStamp = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
  let startStr;
  if (effectiveTf === "1d" && safeLimit >= 5_000) {
    startStr = "19700101000000";
  } else if (effectiveTf === "1w" && safeLimit >= 1_500) {
    startStr = "19700101000000";
  } else {
    const lookbackDays =
      effectiveTf === "15m"
        ? Math.min(95, Math.max(25, Math.ceil(safeLimit / 24)))
        : effectiveTf === "1h" || effectiveTf === "4h"
        ? 365
        : effectiveTf === "1w"
        ? Math.min(20_000, Math.max(1825, safeLimit * 8))
        : Math.min(20_000, Math.max(540, Math.ceil((safeLimit * 375) / 240)));
    const startMs = Math.max(0, Date.now() - lookbackDays * 86400_000);
    startStr = `${fmtStamp(new Date(startMs))}000000`;
  }
  const endStr = `${fmtStamp(new Date(Date.now() + 86400_000))}235959`;
  const resp = await fetch(
    `https://ts-api.cnbc.com/harmony/app/bars/${encodeURIComponent(
      cnbcSym
    )}/${iv}/${startStr}/${endStr}/adjusted/EST5EDT.json`
  );
  if (!resp.ok) return null;
  const json = await resp.json();
  const bd = json.barData || {};
  let candles = dedupSortCandles(
    (bd.priceBars || [])
      .map((b) => ({
        timestamp: Math.floor(Number(b.tradeTimeinMills) / 1000),
        open: parseFloat(b.open),
        high: parseFloat(b.high),
        low: parseFloat(b.low),
        close: parseFloat(b.close),
        volume: parseFloat(b.volume || 0),
      }))
      .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestamp))
  );
  if (effectiveTf === "15m") {
    candles = aggregateFixedBucketCandles(candles, 900);
  } else if (effectiveTf === "4h") {
    candles = aggregateHourlyToSession4h(candles);
  }
  candles = candles.slice(-safeLimit);
  if (candles.length < 40) return null;
  return { companyName: bd.companyName || "", candles };
}
export async function loadWasmMarketDataset(
  symbol,
  timeframe,
  limit,
  { allowSynthetic = true } = {}
) {
  const safeLimit = Math.max(60, Math.min(12_000, Number(limit) || 2_520));
  const upper = symbol.trim().toUpperCase();
  const nowSec = Math.floor(Date.now() / 1000);

  if (upper.startsWith("STRESS-")) {
    if (!allowSynthetic || !state.wasm) return null;
    const candles = JSON.parse(
      state.wasm.wasm_generate_stress_candles_json(
        upper,
        timeframe,
        safeLimit,
        state.seed || 0,
        nowSec
      )
    );
    return {
      symbol: upper,
      timeframe,
      source: "Controlled Multi-Regime Stress Scenario",
      candles,
    };
  }

  const cacheKey = `${upper}:${timeframe}:${safeLimit}:${state.twelveDataKey ? "td" : "pub"}`;
  const cached = state.wasmCandleCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 90_000) {
    return cached.dataset;
  }

  if (isCryptoSymbol(upper)) {
    let dataset = null;
    try {
      const pair = upper.endsWith("-USD") ? `${upper.slice(0, -4)}USDT` : upper.replace("-", "");
      const interval =
        timeframe === "15m"
          ? "15m"
          : timeframe === "1h"
          ? "1h"
          : timeframe === "4h"
          ? "4h"
          : timeframe === "1w"
          ? "1w"
          : "1d";
      const maxPages = Math.min(6, Math.max(1, Math.ceil(safeLimit / 1000)));
      const collected = [];
      let cursorEndMs = null;

      for (let page = 0; page < maxPages; page++) {
        const remaining = safeLimit - collected.length;
        if (remaining <= 0) break;
        const pageLim = Math.min(1000, Math.max(200, remaining));
        let bUrl = `https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${pageLim}`;
        if (cursorEndMs != null) bUrl += `&endTime=${cursorEndMs}`;
        let rows = null;
        try {
          const resp = await fetch(bUrl);
          if (resp.ok) rows = await resp.json();
        } catch (_) {
          break;
        }
        if (!Array.isArray(rows) || rows.length === 0) break;
        for (const r of rows) {
          collected.push({
            timestamp: Math.floor(r[0] / 1000),
            open: parseFloat(r[1]),
            high: parseFloat(r[2]),
            low: parseFloat(r[3]),
            close: parseFloat(r[4]),
            volume: parseFloat(r[5]),
          });
        }
        const firstMs = Number(rows[0]?.[0]);
        if (!Number.isFinite(firstMs) || rows.length < pageLim) break;
        cursorEndMs = firstMs - 1;
      }

      const candles = dedupSortCandles(collected).slice(-safeLimit);
      if (candles.length >= 50) {
        dataset = {
          symbol: upper,
          timeframe,
          source: "Binance Vision Spot Market Feed",
          candles,
        };
      }
    } catch (_) {}

    const wantDeep =
      (timeframe === "1d" && safeLimit > 2_500 && (!dataset || dataset.candles.length < Math.min(safeLimit, 4_000))) ||
      (timeframe === "1w" && safeLimit > 450 && (!dataset || dataset.candles.length < Math.min(safeLimit, 700)));
    if (!dataset || wantDeep) {
      try {
        const cmRes = await fetchWasmCnbcHarmonyCandles(
          toCoinMetricsCnbcSymbol(upper),
          timeframe,
          safeLimit
        );
        if (cmRes && cmRes.candles.length >= 40) {
          if (dataset && dataset.candles.length >= 50) {
            const earliest = dataset.candles[0].timestamp;
            const latest = dataset.candles[dataset.candles.length - 1].timestamp;
            const backfill = cmRes.candles.filter((c) => c.timestamp < earliest - 43_200);
            const forwardFill = cmRes.candles.filter((c) => c.timestamp > latest + 43_200);
            if (backfill.length > 0 || forwardFill.length > 0) {
              dataset = {
                symbol: upper,
                timeframe,
                source: `${dataset.source} + Coin Metrics Historical Archive`,
                candles: dedupSortCandles([
                  ...backfill,
                  ...dataset.candles,
                  ...forwardFill,
                ]).slice(-safeLimit),
              };
            }
          } else {
            const prefix = cmRes.companyName ? `${cmRes.companyName} · ` : "";
            dataset = {
              symbol: upper,
              timeframe,
              source: `${prefix}Live Spot Reference Feed`,
              candles: cmRes.candles,
            };
          }
        }
      } catch (_) {}
    }

    if (dataset) {
      state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset });
      return dataset;
    }
  } else {
    try {
      const cnbcSym = normalizeCnbcEquitySymbol(upper);
      const isMutualFund =
        (upper.length === 5 && upper.endsWith("X")) ||
        getInstrumentMeta(upper).sector === "mutual_fund";
      const effectiveTf = isMutualFund && timeframe !== "1w" ? "1d" : timeframe;
      const eqRes = await fetchWasmCnbcHarmonyCandles(cnbcSym, effectiveTf, safeLimit);
      if (eqRes) {
        const name = eqRes.companyName ? `${eqRes.companyName} · ` : "";
        const ds = {
          symbol: upper,
          timeframe: effectiveTf,
          source: `${name}Live Split/Dividend-Adjusted Feed`,
          candles: eqRes.candles,
        };
        state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
        return ds;
      }
    } catch (_) {}
  }

  if (!allowSynthetic || !state.wasm) return null;

  const fallback = JSON.parse(
    state.wasm.wasm_generate_stress_candles_json(upper, timeframe, safeLimit, 0, nowSec)
  );
  return {
    symbol: upper,
    timeframe,
    source: "SYNTHETIC OFFLINE FALLBACK — NOT REAL MARKET DATA",
    isSynthetic: true,
    candles: fallback,
  };
}
