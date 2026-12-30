import { ASSET_PREFIX, LIVE_INTEL_URL, notifyStore, state } from "../store.js";
import { isCryptoSymbol, normalizeCnbcEquitySymbol } from "../utils/format.js";

function buildIntelUrl(queryString) {
  if (state.runtimeMode === "server" || state.isCloudflareEdge) {
    return `${ASSET_PREFIX}api/intel?${queryString}`;
  }
  return `${LIVE_INTEL_URL}?${queryString}`;
}

function recordEdgeCacheHeader(resp) {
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

function parseCleanString(val) {
  if (typeof val !== "string") return null;
  const s = val.trim();
  return !s || s === "--" || s === "N/A" ? null : s;
}

function stripHtml(raw) {
  return String(raw || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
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
    let resp = await fetch(primaryUrl);
    if (!resp.ok && state.isCloudflareEdge) {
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
  const resp = await fetch(buildIntelUrl(`action=search&q=${encodeURIComponent(q)}`));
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
  const category = opts.category || state.inst13fCategory || "all_recent";
  const page = Number(opts.page ?? state.inst13fPage ?? 0) || 0;
  const days = Number(opts.days ?? state.inst13fDays ?? 365) || 365;
  const qs = `action=discover_institutions&q=${encodeURIComponent(
    query
  )}&category=${encodeURIComponent(category)}&page=${page}&days=${days}`;
  let resp = await fetch(buildIntelUrl(qs));
  if (!resp.ok && state.runtimeMode === "server" && !state.isCloudflareEdge) {
    resp = await fetch(`${LIVE_INTEL_URL}?${qs}`);
  }
  if (!resp.ok) throw new Error(`SEC EDGAR discovery HTTP ${resp.status}`);
  recordEdgeCacheHeader(resp);
  const json = await resp.json();
  state.inst13fMeta = {
    category: json.category || category,
    category_label: json.category_label || "All Live SEC 13F Filers",
    page: Number(json.page ?? page),
    total_estimate: Number(json.total_estimate ?? (json.institutions?.length || 0)),
    has_more: Boolean(json.has_more),
  };
  return Array.isArray(json.institutions) ? json.institutions : [];
}

export async function fetchInstitution13FReport(cik, limit = state.inst13fLimit || 25) {
  const qs = `action=institution_13f&cik=${encodeURIComponent(cik)}&limit=${Number(limit) || 25}`;
  let resp = await fetch(buildIntelUrl(qs));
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

  // Batch-fetch live quotes & fundamentals for target + same-sector peers in 1 HTTP call
  const aliasToOrig = new Map();
  const cnbcSyms = [];
  for (const sym of allSyms) {
    const cSym = normalizeCnbcEquitySymbol(sym);
    if (!aliasToOrig.has(cSym)) {
      aliasToOrig.set(cSym, []);
      cnbcSyms.push(cSym);
    }
    aliasToOrig.get(cSym).push(sym);
  }

  const quoteByOrig = new Map();
  try {
    const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
      cnbcSyms.join("|")
    )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json`;
    const resp = await fetch(url);
    if (resp.ok) {
      const json = await resp.json();
      const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
      const list = Array.isArray(rawFq) ? rawFq : rawFq ? [rawFq] : [];
      for (const q of list) {
        const qSym = String(q?.symbol ?? "").trim().toUpperCase();
        if (!qSym) continue;
        for (const orig of aliasToOrig.get(qSym) || []) {
          quoteByOrig.set(orig, q);
        }
      }
    }
  } catch (_) {}

  const rows = [];
  for (const sym of allSyms) {
    const q = quoteByOrig.get(sym);
    const meta = getInstrumentMeta(sym);
    const lastPrice = parseCleanFloat(q?.last);
    if (lastPrice == null && !q && sym !== upper) continue;
    const hi52 = parseCleanFloat(q?.yrhiprice);
    const lo52 = parseCleanFloat(q?.yrloprice);
    const range52wPct =
      lastPrice != null && hi52 != null && lo52 != null && hi52 > lo52
        ? Math.max(0, Math.min(100, ((lastPrice - lo52) / (hi52 - lo52)) * 100))
        : null;
    rows.push({
      symbol: sym,
      name: parseCleanString(q?.name) || meta.name || sym,
      isTarget: sym === upper,
      lastPrice,
      dayChangePct: parseCleanFloat(q?.change_pct),
      marketCap: parseCleanString(q?.mktcapView) || parseCleanString(q?.mktcap) || "—",
      forwardPe: parseCleanFloat(q?.fpe) ?? parseCleanFloat(q?.pe),
      roePct: parseCleanFloat(q?.ROETTM),
      netMarginPct: parseCleanFloat(q?.NETPROFTTM),
      dividendYieldPct: parseCleanFloat(q?.dividendyield),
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
    state.marketPulseFetchedAt &&
    Date.now() - state.marketPulseFetchedAt < 60_000
  ) {
    return state.marketPulse;
  }

  if (state.runtimeMode === "server" || state.isCloudflareEdge) {
    try {
      const resp = await fetch(`${ASSET_PREFIX}api/market-pulse`);
      if (resp.ok) {
        const data = await resp.json();
        if (data && (data.benchmarks?.length || data.yield_curve?.length)) {
          state.marketPulse = data;
          state.marketPulseFetchedAt = Date.now();
          if (Number.isFinite(data.risk_free_rate_pct)) {
            state.liveRiskFreeRatePct = data.risk_free_rate_pct;
          }
          notifyStore("market_pulse");
          return data;
        }
      }
    } catch (_) {}
  }

  // Direct public fallback for browser-only WASM mode
  try {
    const syms = ".SPX|.IXIC|.RUT|.VIX|.DXY|@GC.1|@CL.1|BTC.CM=|ETH.CM=|US1M|US3M|US6M|US1Y|US2Y|US5Y|US10Y|US30Y";
    const resp = await fetch(
      `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        syms
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json`
    );
    if (resp.ok) {
      const json = await resp.json();
      const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
      const list = Array.isArray(rawFq) ? rawFq : rawFq ? [rawFq] : [];
      const bySym = new Map(list.map((q) => [String(q?.symbol || "").toUpperCase(), q]));
      const benchDefs = [
        [".SPX", "S&P 500", "SPY", "index"],
        [".IXIC", "Nasdaq Composite", "QQQ", "index"],
        [".RUT", "Russell 2000", "IWM", "index"],
        [".VIX", "CBOE VIX", "VIXY", "vol"],
        [".DXY", "US Dollar Index", "UUP", "fx"],
        ["@GC.1", "Gold Futures", "GLD", "commodity"],
        ["@CL.1", "WTI Crude Oil", "USO", "commodity"],
        ["BTC.CM=", "Bitcoin Spot", "BTC-USD", "crypto"],
        ["ETH.CM=", "Ethereum Spot", "ETH-USD", "crypto"],
      ];
      const benchmarks = benchDefs
        .map(([cnbc, label, inspect_symbol, kind]) => {
          const q = bySym.get(cnbc);
          return {
            symbol: cnbc,
            inspect_symbol,
            label,
            kind,
            last: parseCleanFloat(q?.last),
            change_pct: parseCleanFloat(q?.change_pct),
            market_status: parseCleanString(q?.curmktstatus),
          };
        })
        .filter((b) => b.last != null);
      const tenors = ["1M", "3M", "6M", "1Y", "2Y", "5Y", "10Y", "30Y"];
      const yield_curve = tenors
        .map((tenor) => {
          const q = bySym.get(`US${tenor}`);
          return {
            tenor,
            symbol: `US${tenor}`,
            yield_pct: parseCleanFloat(q?.last),
            change_pct: parseCleanFloat(q?.change_pct),
          };
        })
        .filter((t) => t.yield_pct != null);
      const y2 = yield_curve.find((t) => t.tenor === "2Y")?.yield_pct ?? null;
      const y10 = yield_curve.find((t) => t.tenor === "10Y")?.yield_pct ?? null;
      const y3m = yield_curve.find((t) => t.tenor === "3M")?.yield_pct ?? null;
      const data = {
        fetched_at: new Date().toISOString(),
        market_status: parseCleanString(bySym.get(".SPX")?.curmktstatus) || "CLOSED",
        risk_free_rate_pct: y3m ?? y10 ?? 4.25,
        spread_10y_2y_bps: y10 != null && y2 != null ? Math.round((y10 - y2) * 100) : null,
        yield_curve,
        benchmarks,
        sectors: [],
      };
      state.marketPulse = data;
      state.marketPulseFetchedAt = Date.now();
      state.liveRiskFreeRatePct = data.risk_free_rate_pct;
      notifyStore("market_pulse");
      return data;
    }
  } catch (_) {}
  return null;
}

export async function fetchWatchlistQuotes(symbols, includeSparklines = false) {
  const unique = Array.from(
    new Set(
      (symbols || [])
        .map((s) => String(s || "").trim().toUpperCase())
        .filter((s) => s && !s.startsWith("STRESS-"))
    )
  ).slice(0, 25);
  if (!unique.length) return [];

  if (state.runtimeMode === "server" || state.isCloudflareEdge) {
    try {
      const resp = await fetch(`${ASSET_PREFIX}api/watchlist-quotes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbols: unique, include_sparklines: includeSparklines }),
      });
      if (resp.ok) {
        const json = await resp.json();
        const quotes = Array.isArray(json.quotes) ? json.quotes : [];
        for (const q of quotes) {
          if (q?.symbol) state.watchlistQuotes.set(q.symbol, q);
        }
        if (json.market_status) state.marketStatus = json.market_status;
        notifyStore("watchlist_quotes");
        return quotes;
      }
    } catch (_) {}
  }

  // Fallback direct batch CNBC quote in local WASM mode
  const aliasToOrig = new Map();
  const cnbcSyms = [];
  for (const sym of unique) {
    const cSym = isCryptoSymbol(sym)
      ? toCoinMetricsCnbcSymbol(sym)
      : normalizeCnbcEquitySymbol(sym);
    if (!aliasToOrig.has(cSym)) {
      aliasToOrig.set(cSym, []);
      cnbcSyms.push(cSym);
    }
    aliasToOrig.get(cSym).push(sym);
  }
  const quotes = [];
  try {
    const resp = await fetch(
      `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        cnbcSyms.join("|")
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`
    );
    if (resp.ok) {
      const json = await resp.json();
      const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
      const list = Array.isArray(rawFq) ? rawFq : rawFq ? [rawFq] : [];
      for (const q of list) {
        const qSym = String(q?.symbol || "").trim().toUpperCase();
        const ev = q?.EventData || {};
        const ext = q?.ExtendedMktQuote || {};
        for (const orig of aliasToOrig.get(qSym) || []) {
          const item = {
            symbol: orig,
            name: parseCleanString(q?.name) || orig,
            last: parseCleanFloat(q?.last),
            change_pct: parseCleanFloat(q?.change_pct),
            market_status: parseCleanString(q?.curmktstatus),
            extended_last: parseCleanFloat(ext?.last),
            extended_change_pct: parseCleanFloat(ext?.change_pct),
            extended_type: parseCleanString(ext?.type),
            forward_pe: parseCleanFloat(q?.fpe) ?? parseCleanFloat(q?.pe),
            dividend_yield_pct: parseCleanFloat(q?.dividendyield),
            dividend_per_share: parseCleanFloat(q?.dividend),
            market_cap_view: parseCleanString(q?.mktcapView) || parseCleanString(q?.mktcap),
            next_earnings_date: parseCleanString(ev?.next_earnings_date),
            div_ex_date: parseCleanString(ev?.div_ex_date),
            sparkline: null,
          };
          state.watchlistQuotes.set(orig, item);
          quotes.push(item);
        }
      }
      notifyStore("watchlist_quotes");
    }
  } catch (_) {}
  return quotes;
}

export async function fetchAnalystTargets(symbol) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper) || upper.includes(".")) {
    return { symbol: upper, available: false, individual_ratings: [], monthly_recommendations: [] };
  }
  const cached = state.analystTargetsCache.get(upper);
  if (cached && Date.now() - cached.ts < 30 * 60_000) return cached.data;
  try {
    const resp = await fetch(
      buildIntelUrl(`action=analyst_targets&symbol=${encodeURIComponent(upper)}`)
    );
    if (resp.ok) {
      recordEdgeCacheHeader(resp);
      const data = await resp.json();
      if (data && !data.error) {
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
    if (resp.ok) {
      recordEdgeCacheHeader(resp);
      const data = await resp.json();
      if (data && !data.error) {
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
    if (resp.ok) {
      recordEdgeCacheHeader(resp);
      const data = await resp.json();
      if (data && !data.error) {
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
    if (resp.ok) {
      recordEdgeCacheHeader(resp);
      const data = await resp.json();
      if (data && !data.error) {
        state.reverse13fCache.set(upper, { ts: Date.now(), data });
        return data;
      }
    }
  } catch (_) {}
  return null;
}

function mapWasmQuoteToSnap(upper, q) {
  const ev = q?.EventData || {};
  return {
    symbol: upper,
    name: parseCleanString(q?.name),
    security_subtype: parseCleanString(q?.subType),
    exchange: parseCleanString(q?.exchange),
    market_cap_view: parseCleanString(q?.mktcapView) || parseCleanString(q?.mktcap),
    trailing_pe: parseCleanFloat(q?.pe),
    forward_pe: parseCleanFloat(q?.fpe),
    trailing_eps: parseCleanFloat(q?.eps),
    forward_eps: parseCleanFloat(q?.feps),
    price_to_sales: parseCleanFloat(q?.psales),
    forward_price_to_sales: parseCleanFloat(q?.fpsales),
    revenue_ttm: parseCleanString(q?.revenuettm),
    gross_margin_pct: parseCleanFloat(q?.GROSMGNTTM),
    net_margin_pct: parseCleanFloat(q?.NETPROFTTM),
    roe_pct: parseCleanFloat(q?.ROETTM),
    debt_to_equity_pct: parseCleanFloat(q?.DEBTEQTYQ),
    dividend_yield_pct: parseCleanFloat(q?.dividendyield),
    beta: parseCleanFloat(q?.beta),
    high_52w: parseCleanFloat(q?.yrhiprice),
    low_52w: parseCleanFloat(q?.yrloprice),
    next_earnings_date: parseCleanString(ev.next_earnings_date),
    div_ex_date: parseCleanString(ev.div_ex_date),
  };
}

export async function fetchWasmBatchFundamentals(symbols) {
  const out = new Map();
  const aliasToOrig = new Map();
  const querySyms = [];

  for (const raw of symbols || []) {
    const upper = String(raw || "").trim().toUpperCase();
    if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) continue;
    const cached = state.wasmFundCache.get(upper);
    if (cached && Date.now() - cached.ts < 120_000) {
      out.set(upper, cached.data);
      continue;
    }
    const cnbcSym = normalizeCnbcEquitySymbol(upper);
    if (!aliasToOrig.has(cnbcSym)) {
      aliasToOrig.set(cnbcSym, []);
      querySyms.push(cnbcSym);
    }
    aliasToOrig.get(cnbcSym).push(upper);
  }

  for (let i = 0; i < querySyms.length; i += 25) {
    const chunk = querySyms.slice(i, i + 25);
    try {
      const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        chunk.join("|")
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const json = await resp.json();
      const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
      const list = Array.isArray(rawFq) ? rawFq : rawFq ? [rawFq] : [];
      for (const q of list) {
        const qSym = String(q?.symbol ?? "").trim().toUpperCase();
        if (!qSym) continue;
        for (const orig of aliasToOrig.get(qSym) || []) {
          const snap = mapWasmQuoteToSnap(orig, q);
          state.wasmFundCache.set(orig, { ts: Date.now(), data: snap });
          out.set(orig, snap);
        }
      }
    } catch (_) {}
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
export async function loadWasmMarketDataset(symbol, timeframe, limit) {
  const safeLimit = Math.max(60, Math.min(12_000, Number(limit) || 2_520));
  const upper = symbol.trim().toUpperCase();
  const nowSec = Math.floor(Date.now() / 1000);

  if (upper.startsWith("STRESS-")) {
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
