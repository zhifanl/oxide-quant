import {
  ASSET_PREFIX,
  buildParamsPayload,
  buildRiskPayload,
  notifyStore,
  state,
} from "../store.js";
import { $, showToast } from "../utils/format.js";
import {
  fetchLiveMarketUniverse,
  fetchWasmBatchFundamentals,
  fetchWasmFundamentals,
  fetchWasmNews,
  getInstrumentMeta,
  hydrateStateFromLiveUniverse,
  loadWasmMarketDataset,
} from "./liveIntel.js";

const requestTokens = new Map();
function nextRequestToken(key) {
  const token = (requestTokens.get(key) || 0) + 1;
  requestTokens.set(key, token);
  return token;
}
function isCurrentRequest(key, token) {
  return requestTokens.get(key) === token;
}
let lastRateLimitToastAt = 0;
async function fetchJson(url, options = {}) {
  const resp = await fetch(url, options);
  let data = null;
  try {
    data = await resp.json();
  } catch (_) {}
  if (resp.status === 429) {
    const retrySec = Number(resp.headers.get("Retry-After") || data?.retry_after_sec || 15);
    const now = Date.now();
    if (now - lastRateLimitToastAt > 4000) {
      lastRateLimitToastAt = now;
      showToast(`Rate limit reached — cooling down for ${Math.max(1, Math.round(retrySec))}s.`);
    }
    throw new Error(data?.message || data?.error || `Rate limited (retry in ${retrySec}s)`);
  }
  if (!resp.ok) {
    throw new Error(data?.error || `Request failed (${resp.status})`);
  }
  if (!data || typeof data !== "object") throw new Error("Invalid server response");
  return data;
}
async function brokerAuthHeaders(extra = {}) {
  const headers = { ...extra };
  try {
    const { data } = (await state.sb?.auth?.getSession?.()) || {};
    const token = data?.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch (_) {}
  return headers;
}

export function getActiveBrokerDeskId() {
  if (state.user?.id) {
    return `user_${String(state.user.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`;
  }
  return state.brokerDeskId;
}

export async function connectBrokerWebSocket() {
  if (state.runtimeMode !== "server" || !state.edgeCapabilities?.websocket_streaming) return;
  if (
    state.brokerWs &&
    (state.brokerWs.readyState === WebSocket.OPEN ||
      state.brokerWs.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  const deskId = getActiveBrokerDeskId();
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const symParam = state.symbol ? `&symbol=${encodeURIComponent(state.symbol)}` : "";
  const wsUrl = `${proto}//${window.location.host}${ASSET_PREFIX}api/live/ws?desk=${encodeURIComponent(
    deskId
  )}${symParam}`;

  try {
    const headers = await brokerAuthHeaders();
    const token = headers.Authorization?.replace(/^Bearer\s+/, "");
    const ws = token ? new WebSocket(wsUrl, ["oxide-auth", token]) : new WebSocket(wsUrl);
    state.brokerWs = ws;

    ws.addEventListener("open", () => {
      state.brokerWsConnected = true;
      notifyStore("broker_ws");
    });

    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "snapshot" && msg.snapshot) {
          state.liveSnapshot = msg.snapshot;
          updateHeaderBrokerPill();
          notifyStore("broker");
        }
      } catch (_) {}
    });

    ws.addEventListener("close", () => {
      state.brokerWsConnected = false;
      state.brokerWs = null;
      notifyStore("broker_ws");
      if (state.brokerWsReconnectTimer) clearTimeout(state.brokerWsReconnectTimer);
      if (state.activeRoute === "broker" || state.liveSnapshot?.running) {
        state.brokerWsReconnectTimer = setTimeout(connectBrokerWebSocket, 2500);
      }
    });

    ws.addEventListener("error", () => {
      try {
        ws.close();
      } catch (_) {}
    });
  } catch (_) {}
}

export function disconnectBrokerWebSocket() {
  if (state.brokerWsReconnectTimer) {
    clearTimeout(state.brokerWsReconnectTimer);
    state.brokerWsReconnectTimer = null;
  }
  if (state.brokerWs) {
    try {
      state.brokerWs.close(1000, "Client navigation");
    } catch (_) {}
    state.brokerWs = null;
  }
  state.brokerWsConnected = false;
}

let browserWasmPromise = null;
let wasmWorker = null;
let wasmWorkerBroken = false;
let wasmWorkerReqSeq = 0;
const wasmWorkerPending = new Map();

function getWasmWorker() {
  if (wasmWorkerBroken || typeof Worker === "undefined") return null;
  if (!wasmWorker) {
    try {
      const workerUrl = new URL("../workers/wasmWorker.js?v=6.11.0", import.meta.url);
      wasmWorker = new Worker(workerUrl, { type: "module" });
      wasmWorker.onmessage = (ev) => {
        const { id, ok, result, error } = ev.data || {};
        const entry = wasmWorkerPending.get(id);
        if (!entry) return;
        wasmWorkerPending.delete(id);
        if (ok) entry.resolve(result);
        else entry.reject(new Error(error || "WASM Worker execution error"));
      };
      wasmWorker.onerror = () => {
        wasmWorkerBroken = true;
        for (const [, entry] of wasmWorkerPending) {
          entry.reject(new Error("WASM Worker unavailable — falling back to main thread"));
        }
        wasmWorkerPending.clear();
        try {
          wasmWorker.terminate();
        } catch (_) {}
        wasmWorker = null;
      };
    } catch (_) {
      wasmWorkerBroken = true;
      return null;
    }
  }
  return wasmWorker;
}

async function ensureBrowserWasm() {
  if (state.wasm) return state.wasm;
  if (!browserWasmPromise) {
    const wasmEntryUrl = new URL("../../pkg/oxide_wasm.js?v=6.11.0", import.meta.url).href;
    browserWasmPromise = import(wasmEntryUrl)
      .then(async (mod) => {
        await mod.default();
        state.wasm = mod;
        return mod;
      })
      .catch((err) => {
        browserWasmPromise = null;
        throw err;
      });
  }
  return browserWasmPromise;
}

/**
 * Executes heavy Rust-WASM compute inside a non-blocking Web Worker when supported,
 * with automatic zero-config fallback to main-thread WASM.
 */
async function callBrowserWasmJson(fnName, payloadObj) {
  const payloadJson = payloadObj === undefined ? undefined : JSON.stringify(payloadObj);
  const worker = getWasmWorker();
  if (worker) {
    try {
      const raw = await new Promise((resolve, reject) => {
        const id = ++wasmWorkerReqSeq;
        wasmWorkerPending.set(id, { resolve, reject });
        worker.postMessage({ id, fnName, payloadJson });
      });
      return JSON.parse(raw);
    } catch (_) {
      // Fall back transparently to main-thread WASM if worker fails
    }
  }
  const wasm = await ensureBrowserWasm();
  const fn = wasm[fnName];
  const raw = payloadJson === undefined ? fn() : fn(payloadJson);
  return JSON.parse(raw);
}

async function fetchEdgeCandlesForOffload(symbol, timeframe, limit) {
  const qs = new URLSearchParams({
    symbol,
    timeframe,
    limit: String(limit),
  });
  if (state.seed) qs.set("seed", String(state.seed));
  if (state.twelveDataKey) qs.set("twelve_data_key", state.twelveDataKey);
  return fetchJson(`${ASSET_PREFIX}api/candles?${qs.toString()}`);
}

export async function initRuntimeEngine() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1800);
    const res = await fetch(`${ASSET_PREFIX}api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const health = await res.json();
      if (health && health.status === "ok") {
        state.runtimeMode = "server";
        state.isCloudflareEdge = health.engine === "cloudflare-edge-rust-wasm";
        state.edgeColo = health.edge_colo || null;
        state.turnstileSitekey = health.turnstile_sitekey || null;
        state.edgeCapabilities = health.capabilities || null;
        state.edgeRateLimits = health.rate_limits || null;
        state.edgeCostGuard = health.cost_guard || null;

        const [catRes, valRes, liveUni] = await Promise.all([
          fetch(`${ASSET_PREFIX}api/catalog`),
          fetch(`${ASSET_PREFIX}api/validate`),
          fetchLiveMarketUniverse(),
        ]);
        state.catalog = await catRes.json();
        state.validationReport = await valRes.json();
        hydrateStateFromLiveUniverse(liveUni);
        return;
      }
    }
  } catch (_) {}

  const wasmEntryUrl = new URL("../../pkg/oxide_wasm.js?v=6.11.0", import.meta.url).href;
  const [wasmMod, liveUni] = await Promise.all([
    import(wasmEntryUrl),
    fetchLiveMarketUniverse(),
  ]);
  await wasmMod.default();
  state.wasm = wasmMod;
  state.runtimeMode = "wasm";

  state.catalog = JSON.parse(wasmMod.wasm_catalog_json());
  state.validationReport = JSON.parse(wasmMod.wasm_run_validation_suite_json());
  hydrateStateFromLiveUniverse(liveUni);

  const brokerInitSym =
    state.symbol ||
    state.catalog.instruments[0]?.symbol ||
    "STRESS-REGIME";
  const liveInitDs = await loadWasmMarketDataset(brokerInitSym, "1h", 200);
  state.wasmBroker = new wasmMod.WasmPaperBroker(
    JSON.stringify({
      symbol: liveInitDs.symbol,
      timeframe: liveInitDs.timeframe,
      data_source: liveInitDs.source,
      candles: liveInitDs.candles,
      strategy_id: state.strategyId,
      params: buildParamsPayload(),
      risk: buildRiskPayload(),
    })
  );
  state.liveSnapshot = JSON.parse(state.wasmBroker.snapshot_json());
}

function formatCandleHistorySpan(candles, unitLabel = "bars") {
  if (!Array.isArray(candles) || candles.length === 0) return `0 ${unitLabel}`;
  const firstYear = new Date(candles[0].timestamp * 1000).getUTCFullYear();
  const lastYear = new Date(candles[candles.length - 1].timestamp * 1000).getUTCFullYear();
  const span =
    Number.isFinite(firstYear) && Number.isFinite(lastYear)
      ? `${firstYear}–${lastYear} · `
      : "";
  return `${span}${candles.length.toLocaleString()} ${unitLabel}`;
}

export async function executeInvestorDossier() {
  const reqToken = nextRequestToken("dossier");
  const reqSymbol = state.symbol;
  let dossier;
  if (state.runtimeMode === "server") {
    dossier = await fetchJson(`${ASSET_PREFIX}api/investor/dossier`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol: state.symbol,
        limit: 12000,
        twelve_data_key: state.twelveDataKey || null,
        custom_candles: state.customCandles,
        custom_source: state.customSource,
      }),
    });
  } else {
    const [ds, fundamentals, news] = await Promise.all([
      state.customCandles && state.customCandles.length >= 30
        ? Promise.resolve({
            symbol: state.symbol,
            source: state.customSource || "Imported OHLCV CSV",
            candles: state.customCandles,
          })
        : loadWasmMarketDataset(state.symbol, "1d", 12000),
      fetchWasmFundamentals(state.symbol),
      fetchWasmNews(state.symbol),
    ]);
    dossier = JSON.parse(
      state.wasm.wasm_build_investor_dossier_json(
        JSON.stringify({
          symbol: state.symbol,
          data_source: ds.source,
          candles: ds.candles,
          fundamentals,
          news,
        })
      )
    );
  }

  if (!isCurrentRequest("dossier", reqToken) || state.symbol !== reqSymbol) return null;
  state.investorDossier = dossier;
  if ($("header-regime-val")) {
    $("header-regime-val").textContent = dossier.regime_label || "Evaluated";
  }
  notifyStore("dossier");
  return dossier;
}

export async function executeBacktest() {
  const reqToken = nextRequestToken("backtest");
  const reqSymbol = state.symbol;
  const params = buildParamsPayload();
  const risk = buildRiskPayload();
  let resData;

  const offloadHeavyToBrowser =
    state.runtimeMode === "server" &&
    state.isCloudflareEdge &&
    (state.limit > 1260 || (state.customCandles && state.customCandles.length > 1260));

  if (state.runtimeMode === "server" && !offloadHeavyToBrowser) {
    resData = await fetchJson(`${ASSET_PREFIX}api/backtest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol: state.symbol,
        timeframe: state.timeframe,
        limit: state.limit,
        seed: state.seed,
        twelve_data_key: state.twelveDataKey || null,
        custom_candles: state.customCandles,
        custom_source: state.customSource,
        strategy_id: state.strategyId,
        params,
        risk,
      }),
    });
  } else {
    let candles = state.customCandles;
    let source = state.customSource || "Imported OHLCV CSV";
    if (!candles || candles.length < 30) {
      const ds = offloadHeavyToBrowser
        ? await fetchEdgeCandlesForOffload(state.symbol, state.timeframe, state.limit)
        : await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);
      candles = ds.candles;
      source = ds.source;
    }
    resData = await callBrowserWasmJson("wasm_run_backtest_json", {
      symbol: state.symbol,
      timeframe: state.timeframe,
      data_source: source,
      candles,
      strategy_id: state.strategyId,
      params,
      risk,
    });
  }

  if (!isCurrentRequest("backtest", reqToken) || state.symbol !== reqSymbol) return null;
  state.backtestResult = resData;
  const lastInd = resData.indicators?.[resData.indicators.length - 1];
  if (lastInd && $("header-regime-val")) {
    const regMap = {
      trending_bull: "Trending Bull",
      trending_bear: "Trending Bear",
      ranging: "Mean-Reverting Range",
      volatility_squeeze: "Volatility Squeeze",
      high_volatility: "High-Vol Shock",
    };
    $("header-regime-val").textContent = regMap[lastInd.regime] || lastInd.regime;
  }
  notifyStore("backtest");
  return resData;
}

export async function executeArenaComparison() {
  const reqToken = nextRequestToken("compare");
  const reqSymbol = state.symbol;
  const params = buildParamsPayload();
  const risk = buildRiskPayload();
  let cmp;

  const offloadHeavyToBrowser =
    state.runtimeMode === "server" &&
    state.isCloudflareEdge &&
    (state.limit > 756 || (state.customCandles && state.customCandles.length > 756));

  if (state.runtimeMode === "server" && !offloadHeavyToBrowser) {
    cmp = await fetchJson(`${ASSET_PREFIX}api/compare`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol: state.symbol,
        timeframe: state.timeframe,
        limit: state.limit,
        twelve_data_key: state.twelveDataKey || null,
        custom_candles: state.customCandles,
        custom_source: state.customSource,
        params,
        risk,
      }),
    });
  } else {
    let candles = state.customCandles;
    let source = state.customSource || "Imported OHLCV CSV";
    if (!candles || candles.length < 30) {
      const ds = offloadHeavyToBrowser
        ? await fetchEdgeCandlesForOffload(state.symbol, state.timeframe, state.limit)
        : await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);
      candles = ds.candles;
      source = ds.source;
    }
    cmp = await callBrowserWasmJson("wasm_compare_strategies_json", {
      symbol: state.symbol,
      timeframe: state.timeframe,
      data_source: source,
      candles,
      params,
      risk,
    });
  }
  if (!isCurrentRequest("compare", reqToken) || state.symbol !== reqSymbol) return null;
  state.arenaResult = cmp;
  notifyStore("arena");
  return cmp;
}

export async function executeOptimizer() {
  const reqToken = nextRequestToken("optimizer");
  const reqSymbol = state.symbol;
  const params = buildParamsPayload();
  const risk = buildRiskPayload();
  let report;

  const offloadHeavyToBrowser =
    state.runtimeMode === "server" && state.isCloudflareEdge;

  if (state.runtimeMode === "server" && !offloadHeavyToBrowser) {
    report = await fetchJson(`${ASSET_PREFIX}api/optimize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbol: state.symbol,
        timeframe: state.timeframe,
        limit: state.limit,
        twelve_data_key: state.twelveDataKey || null,
        custom_candles: state.customCandles,
        strategy_id: state.strategyId,
        objective: state.optimizerObjective,
        params,
        risk,
      }),
    });
  } else {
    let candles = state.customCandles;
    if (!candles || candles.length < 50) {
      const optLim = Math.min(2520, Math.max(252, state.limit || 1260));
      const ds = offloadHeavyToBrowser
        ? await fetchEdgeCandlesForOffload(state.symbol, state.timeframe, optLim)
        : await loadWasmMarketDataset(state.symbol, state.timeframe, optLim);
      candles = ds.candles;
    }
    report = await callBrowserWasmJson("wasm_optimize_strategy_json", {
      symbol: state.symbol,
      candles,
      strategy_id: state.strategyId,
      objective: state.optimizerObjective,
      params,
      risk,
    });
  }
  if (!isCurrentRequest("optimizer", reqToken) || state.symbol !== reqSymbol) return null;
  state.optimizerReport = report;
  notifyStore("optimizer");
  return report;
}

export function resolveScreenerCohortSymbols(cohortKey = state.screenerCohort || "broad_multi_cap") {
  const cohorts = state.liveUniverse?.screener_cohorts || {};
  if (cohortKey === "my_watchlist") {
    const mine = Array.from(
      new Set([
        ...(state.watchlist || []),
        ...(state.portfolioLots || []).map((l) => String(l.symbol || "").trim().toUpperCase()),
      ])
    ).filter((s) => s && !s.startsWith("STRESS-"));
    if (mine.length >= 1) return mine.slice(0, 100);
  }
  if (cohortKey === "active_13f_holdings") {
    const held = (state.active13fReport?.holdings || [])
      .map((h) => String(h.symbol || "").trim().toUpperCase())
      .filter((s) => /^[A-Z.\-]{1,6}$/.test(s));
    const uniqueHeld = Array.from(new Set(held)).slice(0, 100);
    if (uniqueHeld.length >= 3) return uniqueHeld;
  }

  if (Array.isArray(cohorts[cohortKey]) && cohorts[cohortKey].length > 0) {
    return cohorts[cohortKey].slice(0, 500);
  }

  const allInst = state.catalog?.instruments || state.liveUniverse?.instruments || [];
  if (cohortKey === "mega_large_leaders") {
    const top = allInst
      .filter((i) => i.market_tier === "Mega-Cap" || i.market_tier === "Large-Cap")
      .map((i) => i.symbol)
      .slice(0, 150);
    if (top.length >= 15) return top;
  } else if (cohortKey === "mid_cap_specialists") {
    const mid = allInst
      .filter((i) => i.market_tier === "Mid-Cap" || i.market_tier === "Large-Cap")
      .map((i) => i.symbol)
      .slice(0, 120);
    if (mid.length >= 10) return mid;
  } else if (cohortKey === "emerging_growth") {
    const emg = allInst
      .filter((i) => i.market_tier === "Emerging Cap" || i.market_tier === "Mid-Cap")
      .slice(-120)
      .map((i) => i.symbol);
    if (emg.length >= 10) return emg;
  } else if (cohortKey === "etfs_funds_income") {
    const funds = allInst
      .filter(
        (i) =>
          i.universe === "Passive ETFs" ||
          i.universe === "Bond & Commodity ETFs" ||
          i.universe === "Mutual Funds"
      )
      .map((i) => i.symbol)
      .slice(0, 80);
    if (funds.length >= 6) return funds;
  } else if (cohortKey === "deep_sec_500") {
    const eq = allInst
      .filter((i) => i.market_tier)
      .map((i) => i.symbol)
      .slice(0, 500);
    if (eq.length >= 50) return eq;
  }

  return state.liveUniverse?.screener_symbols?.length > 0
    ? state.liveUniverse.screener_symbols.slice(0, 250)
    : allInst.slice(0, 250).map((i) => i.symbol);
}

async function fetchScreenerDatasetsPooled(syms, reqToken, concurrency = 16) {
  const results = new Array(syms.length);
  let nextIdx = 0;
  let doneCount = 0;
  const total = syms.length;

  state.screenerProgress = { done: 0, total, phase: "fetching" };
  notifyStore("screener_progress");

  const workerCount = Math.min(concurrency, Math.max(1, total));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < total) {
        if (!isCurrentRequest("screener", reqToken)) return;
        const i = nextIdx++;
        try {
          results[i] = await loadWasmMarketDataset(syms[i], "1d", 160, {
            allowSynthetic: false,
          });
        } catch (_) {
          results[i] = null;
        }
        doneCount += 1;
        if (doneCount === total || doneCount % 8 === 0) {
          if (isCurrentRequest("screener", reqToken)) {
            state.screenerProgress = { done: doneCount, total, phase: "fetching" };
            notifyStore("screener_progress");
          }
        }
      }
    })
  );

  return results.filter((ds) => ds && !ds.isSynthetic && Array.isArray(ds.candles) && ds.candles.length >= 40);
}

export async function executeScreener(opts = {}) {
  if (opts.cohort) {
    state.screenerCohort = opts.cohort;
  }
  const activeCohort = state.screenerCohort || "broad_multi_cap";
  const params = buildParamsPayload();
  const risk = buildRiskPayload();
  const syms = Array.from(
    new Set(
      (
        Array.isArray(opts.symbols) && opts.symbols.length > 0
          ? opts.symbols
          : resolveScreenerCohortSymbols(activeCohort)
      )
        .map((s) => String(s || "").trim().toUpperCase())
        .filter((s) => s && !s.startsWith("STRESS-"))
    )
  ).slice(0, 500);

  const reqToken = nextRequestToken("screener");
  state.screenerLoading = true;
  state.screenerProgress = { done: 0, total: syms.length, phase: "fetching" };
  notifyStore("screener_loading");
  notifyStore("screener_progress");
  let report;

  try {
    // Use local native Rust server when running locally; offload Cloudflare Edge & GitHub Pages
    // large multi-cap scans (up to 500 tickers) to Browser-WASM Web Worker at 0ms server CPU ($0.00 cost).
    const useLocalNativeServer =
      state.runtimeMode === "server" && !state.isCloudflareEdge && syms.length <= 75;

    if (useLocalNativeServer) {
      report = await fetchJson(`${ASSET_PREFIX}api/screener`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbols: syms.length ? syms : undefined,
          twelve_data_key: state.twelveDataKey || null,
          strategy_id: state.strategyId,
          params,
          risk,
        }),
      });
      if (report) report.cohort = activeCohort;
    } else {
      const [datasets, fundMap] = await Promise.all([
        fetchScreenerDatasetsPooled(syms, reqToken, 16),
        fetchWasmBatchFundamentals(syms),
      ]);
      if (!isCurrentRequest("screener", reqToken)) return null;

      state.screenerProgress = { done: syms.length, total: syms.length, phase: "scoring" };
      notifyStore("screener_progress");

      const assets = datasets.map((ds) => {
        const meta = getInstrumentMeta(ds.symbol);
        return {
          symbol: ds.symbol,
          name: meta.name,
          universe: meta.universe,
          issuer_or_industry: meta.issuer_or_industry,
          fundamentals: fundMap.get(ds.symbol) || null,
          candles: ds.candles,
        };
      });
      try {
        report = await callBrowserWasmJson("wasm_run_screener_json", {
          assets,
          strategy_id: state.strategyId,
          params,
          risk,
        });
      } catch (wasmErr) {
        if (state.runtimeMode === "server" && !state.isCloudflareEdge) {
          report = await fetchJson(`${ASSET_PREFIX}api/screener`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              symbols: syms.slice(0, 75),
              twelve_data_key: state.twelveDataKey || null,
              strategy_id: state.strategyId,
              params,
              risk,
            }),
          });
        } else {
          throw wasmErr;
        }
      }
      if (report) report.cohort = activeCohort;
    }
  } finally {
    if (isCurrentRequest("screener", reqToken)) {
      state.screenerLoading = false;
      state.screenerProgress = null;
      notifyStore("screener_loading");
      notifyStore("screener_progress");
    }
  }

  if (!isCurrentRequest("screener", reqToken)) return null;
  state.screenerReport = report;
  notifyStore("screener");
  return report;
}

export async function executePortfolio() {
  if (state.portfolioSymbols.length < 2) return null;
  const reqToken = nextRequestToken("portfolio");
  const params = buildParamsPayload();
  const risk = buildRiskPayload();
  const customWeights =
    state.portfolioMode === "custom_weights" ? state.portfolioCustomWeights || null : null;
  let report;

  const offloadPortfolioToWorker =
    state.runtimeMode === "server" &&
    state.isCloudflareEdge &&
    (state.limit > 1260 || state.portfolioSymbols.length >= 6);

  if (state.runtimeMode === "server" && !offloadPortfolioToWorker) {
    report = await fetchJson(`${ASSET_PREFIX}api/portfolio`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbols: state.portfolioSymbols,
        limit: state.limit,
        twelve_data_key: state.twelveDataKey || null,
        allocation_mode: state.portfolioMode,
        rebalance_cadence: state.portfolioCadence,
        custom_weights: customWeights,
        strategy_id: state.strategyId,
        params,
        risk,
      }),
    });
  } else {
    const [datasets, fundMap] = await Promise.all([
      Promise.all(
        state.portfolioSymbols.map((sym) =>
          offloadPortfolioToWorker
            ? fetchEdgeCandlesForOffload(sym, "1d", state.limit)
            : loadWasmMarketDataset(sym, "1d", state.limit)
        )
      ),
      fetchWasmBatchFundamentals(state.portfolioSymbols),
    ]);
    report = await callBrowserWasmJson("wasm_run_portfolio_json", {
      assets: datasets.map((ds) => {
        const meta = getInstrumentMeta(ds.symbol);
        return {
          symbol: ds.symbol,
          name: meta.name,
          universe: meta.universe,
          issuer_or_industry: meta.issuer_or_industry,
          fundamentals: fundMap.get(ds.symbol) || null,
          candles: ds.candles,
        };
      }),
      allocation_mode: state.portfolioMode,
      rebalance_cadence: state.portfolioCadence,
      custom_weights: customWeights,
      strategy_id: state.strategyId,
      params,
      risk,
    });
  }

  if (!isCurrentRequest("portfolio", reqToken)) return null;
  state.portfolioReport = report;
  notifyStore("portfolio");
  await executePortfolioDisciplines();
  return report;
}

export async function executePortfolioDisciplines() {
  if (!state.portfolioSymbols || state.portfolioSymbols.length === 0) return [];
  const vol = state.portfolioReport?.metrics?.annualized_volatility_pct ?? 16.5;
  const sharpe = state.portfolioReport?.metrics?.sharpe_ratio ?? 0.95;
  const divBenefit = state.portfolioReport?.diversification_benefit_pct ?? 14.0;
  const pf = state.portfolioReport?.portfolio_fundamentals || {};
  const payload = {
    symbols: state.portfolioSymbols,
    portfolio_vol_pct: vol,
    portfolio_sharpe: sharpe,
    diversification_benefit_pct: divBenefit,
    weighted_forward_pe: pf.weighted_forward_pe ?? null,
    weighted_roe_pct: pf.weighted_roe_pct ?? null,
    weighted_dividend_yield_pct: pf.weighted_dividend_yield_pct ?? null,
    portfolio_return_pct: state.portfolioReport?.metrics?.total_return_pct ?? null,
  };

  let verdicts = [];
  if (state.runtimeMode === "server") {
    verdicts = await fetchJson(`${ASSET_PREFIX}api/disciplines/portfolio`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } else {
    verdicts = JSON.parse(
      state.wasm.wasm_evaluate_portfolio_disciplines_json(JSON.stringify(payload))
    );
  }
  state.portfolioDisciplineVerdicts = verdicts;
  notifyStore("portfolio_disciplines");
  return verdicts;
}

export async function executeValidationAudit() {
  if (state.runtimeMode === "server") {
    state.validationReport = await fetchJson(`${ASSET_PREFIX}api/validate`);
  } else {
    state.validationReport = JSON.parse(state.wasm.wasm_run_validation_suite_json());
  }
  notifyStore("audit");
  return state.validationReport;
}

export async function pollServerBrokerStatus() {
  if (state.runtimeMode !== "server") return;
  try {
    const deskId = getActiveBrokerDeskId();
    const symParam = state.symbol ? `&symbol=${encodeURIComponent(state.symbol)}` : "";
    const res = await fetch(
      `${ASSET_PREFIX}api/live/status?desk=${encodeURIComponent(deskId)}${symParam}`,
      { headers: await brokerAuthHeaders({ "X-Oxide-Desk": deskId }) }
    );
    if (res.ok) {
      state.liveSnapshot = await res.json();
      updateHeaderBrokerPill();
      notifyStore("broker");
    }
  } catch (_) {}
}

export function updateHeaderBrokerPill() {
  const pill = $("nav-live-pill");
  if (!pill || !state.liveSnapshot) return;
  pill.textContent = state.liveSnapshot.running ? "LIVE" : "IDLE";
  pill.classList.toggle("live-on", state.liveSnapshot.running);
}

function syncWasmLiveTimer() {
  if (state.wasmLiveLoopTimer) {
    clearInterval(state.wasmLiveLoopTimer);
    state.wasmLiveLoopTimer = null;
  }
  if (state.runtimeMode !== "wasm" || !state.liveSnapshot?.running) return;
  const speed = state.liveSnapshot.speed_multiplier || 4;
  const ms =
    state.liveSnapshot.feed_mode === "live_exchange_quote"
      ? 2500
      : Math.max(90, Math.floor(1100 / speed));

  state.wasmLiveLoopTimer = setInterval(() => {
    if (!state.wasmBroker || !state.liveSnapshot?.running) return;
    state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(false));
    updateHeaderBrokerPill();
    notifyStore("broker");
  }, ms);
}

export async function sendBrokerControl(payload) {
  if (state.runtimeMode === "server") {
    const deskId = getActiveBrokerDeskId();
    const fullPayload = {
      ...payload,
      desk_id: deskId,
      twelve_data_key: state.twelveDataKey || null,
      params: buildParamsPayload(),
      risk: buildRiskPayload(),
    };
    if (state.brokerWsConnected && state.brokerWs?.readyState === WebSocket.OPEN) {
      state.brokerWs.send(JSON.stringify(fullPayload));
      return;
    }
    const resp = await fetch(
      `${ASSET_PREFIX}api/live/control?desk=${encodeURIComponent(deskId)}`,
      {
        method: "POST",
        headers: await brokerAuthHeaders({
          "Content-Type": "application/json",
          "X-Oxide-Desk": deskId,
        }),
        body: JSON.stringify(fullPayload),
      }
    );
    if (!resp.ok) {
      let msg = `Broker control failed (${resp.status})`;
      try {
        const data = await resp.json();
        if (data?.error) msg = data.error;
      } catch (_) {}
      throw new Error(msg);
    }
    state.liveSnapshot = await resp.json();
    updateHeaderBrokerPill();
    notifyStore("broker");
    return;
  }

  if (!state.wasmBroker) return;
  if (payload.action === "restore_cloud") {
    state.liveSnapshot = JSON.parse(
      state.wasmBroker.restore_cloud_state(
        JSON.stringify({
          cash: payload.cloud_cash,
          open_position: payload.cloud_open_position,
          trades: payload.cloud_trades || [],
        })
      )
    );
  } else if (
    payload.action === "reset" ||
    (payload.action === "configure" && (payload.symbol || payload.timeframe))
  ) {
    const sym = payload.symbol || state.liveSnapshot?.symbol || state.symbol;
    const tf = payload.timeframe || state.liveSnapshot?.timeframe || state.timeframe;
    const ds = await loadWasmMarketDataset(sym, tf, 200);
    state.liveSnapshot = JSON.parse(
      state.wasmBroker.reload_market(
        JSON.stringify({
          symbol: ds.symbol,
          timeframe: ds.timeframe,
          data_source: ds.source,
          candles: ds.candles,
          strategy_id: payload.strategy_id || state.strategyId,
          params: buildParamsPayload(),
          risk: buildRiskPayload(),
        })
      )
    );
  } else if (payload.action === "configure") {
    state.liveSnapshot = JSON.parse(
      state.wasmBroker.configure(
        JSON.stringify({
          strategy_id: payload.strategy_id,
          feed_mode: payload.feed_mode,
          speed_multiplier: payload.speed_multiplier,
          params: buildParamsPayload(),
          risk: buildRiskPayload(),
        })
      )
    );
  } else if (payload.action === "start") {
    state.liveSnapshot = JSON.parse(state.wasmBroker.set_running(true));
    syncWasmLiveTimer();
  } else if (payload.action === "pause") {
    state.liveSnapshot = JSON.parse(state.wasmBroker.set_running(false));
    syncWasmLiveTimer();
  } else if (payload.action === "step") {
    state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(true));
  } else if (payload.action === "manual_order") {
    state.liveSnapshot = JSON.parse(
      state.wasmBroker.place_manual_order(
        String(payload.manual_side || "buy"),
        Number(payload.manual_notional_usd) || 2000
      )
    );
  } else if (payload.action === "flatten") {
    state.liveSnapshot = JSON.parse(state.wasmBroker.flatten());
  }
  updateHeaderBrokerPill();
  notifyStore("broker");
}

export async function executeDcfValuation(payload) {
  if (state.runtimeMode === "server" && !state.isCloudflareEdge) {
    return fetchJson(`${ASSET_PREFIX}api/valuation/dcf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
  try {
    return await callBrowserWasmJson("wasm_compute_dcf_json", payload);
  } catch (_) {
    return fetchJson(`${ASSET_PREFIX}api/valuation/dcf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
}

export async function executeDripProjection(payload) {
  if (state.runtimeMode === "server" && !state.isCloudflareEdge) {
    return fetchJson(`${ASSET_PREFIX}api/income/drip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
  try {
    return await callBrowserWasmJson("wasm_compute_drip_json", payload);
  } catch (_) {
    return fetchJson(`${ASSET_PREFIX}api/income/drip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
}

export async function executeRelativeComparator(symbols, limit = 1260) {
  const unique = Array.from(
    new Set((symbols || []).map((s) => String(s || "").trim().toUpperCase()).filter(Boolean))
  ).slice(0, 5);
  if (unique.length < 2) throw new Error("Add at least 2 tickers to compare.");
  const rf = Number(state.liveRiskFreeRatePct) || 4.0;

  if (state.runtimeMode === "server") {
    return fetchJson(`${ASSET_PREFIX}api/compare/tickers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbols: unique,
        limit,
        risk_free_rate_pct: rf,
        twelve_data_key: state.twelveDataKey || null,
      }),
    });
  }
  const wasm = await ensureBrowserWasm();
  const datasets = await Promise.all(
    unique.map((sym) => loadWasmMarketDataset(sym, "1d", limit))
  );
  return JSON.parse(
    wasm.wasm_run_comparator_json(
      JSON.stringify({
        assets: datasets.map((ds) => ({
          symbol: ds.symbol,
          name: getInstrumentMeta(ds.symbol).name,
          candles: ds.candles,
        })),
        risk_free_rate_pct: rf,
      })
    )
  );
}

export async function executeTradingPsychologyAnalysis(
  fills,
  lotMethod = state.psychologyLotMethod || "acb",
  onProgress = null
) {
  const cleanFills = Array.isArray(fills) ? fills : [];
  const uniqueSyms = Array.from(
    new Set(
      cleanFills
        .filter((f) => f && f.symbol && f.side !== "dividend")
        .map((f) => String(f.symbol).trim().toUpperCase())
    )
  ).slice(0, 24);

  // Fetch real historical OHLCV bars for every traded symbol to compute exact RSI, MAE/MFE & post-exit drift
  const marketSeries = {};
  let loaded = 0;
  const BATCH_SIZE = 4;
  for (let i = 0; i < uniqueSyms.length; i += BATCH_SIZE) {
    const batch = uniqueSyms.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (sym) => {
        try {
          let ds = null;
          if (state.runtimeMode === "server") {
            ds = await fetchEdgeCandlesForOffload(sym, "1d", 2000).catch(() => null);
          }
          if (!ds?.candles?.length) {
            ds = await loadWasmMarketDataset(sym, "1d", 2000).catch(() => null);
          }
          if (Array.isArray(ds?.candles) && ds.candles.length >= 20) {
            marketSeries[sym] = ds.candles;
          }
        } catch (_) {}
        loaded++;
        if (onProgress) onProgress(loaded, uniqueSyms.length);
      })
    );
  }

  const journalEntries = (state.investmentJournal || []).slice(0, 80).map((j) => ({
    symbol: String(j.symbol || "").toUpperCase(),
    stance: String(j.stance || "buy_thesis"),
    title: String(j.title || ""),
    target_price: j.target_price != null ? Number(j.target_price) : null,
    snapshot_price: j.snapshot_price != null ? Number(j.snapshot_price) : null,
    created_at: String(j.created_at || ""),
  }));

  const payload = {
    fills: cleanFills.map((f) => ({
      id: String(f.id || ""),
      broker: String(f.broker || "Wealthsimple"),
      account_label: String(f.account_label || "Personal"),
      symbol: String(f.symbol || "").toUpperCase(),
      side: String(f.side || "buy").toLowerCase(),
      quantity: Number(f.quantity || 0),
      price: Number(f.price || 0),
      fee: Number(f.fee || 0),
      currency: String(f.currency || "USD"),
      executed_at: String(f.executed_at || ""),
      emotion_tag: f.emotion_tag || null,
      notes: String(f.notes || ""),
    })),
    market_series: marketSeries,
    journal_entries: journalEntries,
    lot_method: lotMethod === "fifo" ? "fifo" : "acb",
  };

  let report = null;
  try {
    report = await callBrowserWasmJson("wasm_analyze_trading_psychology_json", payload);
  } catch (_) {
    report = await fetchJson(`${ASSET_PREFIX}api/psychology/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
  state.psychologyReport = report;
  notifyStore("psychology");
  return report;
}

// ==================== CANADIAN TAX REPORT (ACB + SUPERFICIAL LOSS) ====================

const BOC_FX_URL = "https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json";
const BOC_CACHE_PREFIX = "oxide_boc_usdcad_v1_";
const BOC_CURRENT_YEAR_TTL_MS = 12 * 60 * 60 * 1000;

function isoDay(raw) {
  const s = String(raw || "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

/**
 * Bank of Canada daily average USD/CAD (CAD per 1 USD) for every calendar year
 * touched by [startIso, endIso]. Past years are cached permanently in localStorage;
 * the current year refreshes every 12 hours. Free, keyless, CORS-enabled.
 */
export async function fetchUsdCadRates(startIso, endIso, { fetchImpl = fetch, storage = globalThis.localStorage } = {}) {
  const start = isoDay(startIso);
  const end = isoDay(endIso);
  if (!start || !end || start > end) return {};
  const nowYear = new Date().getUTCFullYear();
  const rates = {};
  for (let y = Number(start.slice(0, 4)); y <= Number(end.slice(0, 4)); y++) {
    const key = `${BOC_CACHE_PREFIX}${y}`;
    let cached = null;
    try {
      cached = JSON.parse(storage?.getItem(key) || "null");
    } catch (_) {
      cached = null;
    }
    const fresh =
      cached &&
      cached.rates &&
      (y < nowYear || Date.now() - Number(cached.fetched_at || 0) < BOC_CURRENT_YEAR_TTL_MS);
    if (!fresh) {
      const url = `${BOC_FX_URL}?start_date=${y}-01-01&end_date=${y}-12-31`;
      try {
        const resp = await fetchImpl(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const body = await resp.json();
        const yearRates = {};
        for (const o of body?.observations || []) {
          const v = Number(o?.FXUSDCAD?.v);
          if (o?.d && Number.isFinite(v) && v > 0) yearRates[o.d] = v;
        }
        cached = { fetched_at: Date.now(), rates: yearRates };
        try {
          storage?.setItem(key, JSON.stringify(cached));
        } catch (_) {}
      } catch (_) {
        // Keep any stale cache rather than failing the whole report
      }
    }
    Object.assign(rates, cached?.rates || {});
  }
  return rates;
}

export function buildTaxReportFills(fills) {
  return (Array.isArray(fills) ? fills : []).map((f) => ({
    id: String(f.id || ""),
    broker: String(f.broker || ""),
    account_label: String(f.account_label || "Personal"),
    symbol: String(f.symbol || "").toUpperCase(),
    side: String(f.side || "buy").toLowerCase(),
    quantity: Number(f.quantity || 0),
    price: Number(f.price || 0),
    fee: Number(f.fee || 0),
    currency: String(f.currency || "CAD").toUpperCase(),
    executed_at: String(f.executed_at || ""),
    emotion_tag: null,
    notes: "",
  }));
}

export async function executeCanadianTaxReport(fills, { taxYear = 0, accountTypes = {} } = {}) {
  const cleanFills = buildTaxReportFills(fills);
  const usdDays = cleanFills
    .filter((f) => f.currency === "USD")
    .map((f) => isoDay(f.executed_at))
    .filter(Boolean)
    .sort();
  const today = new Date().toISOString().slice(0, 10);
  let usdCadRates = {};
  if (usdDays.length) {
    const first = new Date(`${usdDays[0]}T00:00:00Z`);
    first.setUTCDate(first.getUTCDate() - 10);
    usdCadRates = await fetchUsdCadRates(first.toISOString().slice(0, 10), today);
  }
  const payload = {
    fills: cleanFills,
    tax_year: Number(taxYear) || 0,
    usd_cad_rates: usdCadRates,
    account_types: accountTypes || {},
    as_of_date: today,
  };
  let report = null;
  try {
    report = await callBrowserWasmJson("wasm_build_canadian_tax_report_json", payload);
  } catch (_) {
    report = await fetchJson(`${ASSET_PREFIX}api/tax/canada`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
  state.taxReport = report;
  notifyStore("tax_report");
  return report;
}
