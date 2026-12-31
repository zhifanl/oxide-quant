export const SUPABASE_URL = "https://ocelzaeagahhwmreothi.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_TKJzWZz4-zj-gJlORJLEcA_nPpWbArB";
export const LIVE_INTEL_URL = `${SUPABASE_URL}/functions/v1/live-intel`;
export const CLOUDFLARE_EDGE_API_BASE = "https://oxide-quant.zhifanli2000.workers.dev";
export const EDGE_INVITE_TOKEN_KEY = "oxide_edge_invite_token_v1";

const HAS_WINDOW = typeof window !== "undefined";
const HAS_STORAGE = typeof localStorage !== "undefined";

function safeGetStorage(storageName, fallback = null) {
  if (!HAS_STORAGE) return fallback;
  try {
    const val = localStorage.getItem(storageName);
    return val != null ? val : fallback;
  } catch (_) {
    return fallback;
  }
}

export function getEdgeInviteToken() {
  return String(safeGetStorage(EDGE_INVITE_TOKEN_KEY, "") || "").trim();
}

export function setEdgeInviteToken(token) {
  if (!HAS_STORAGE) return;
  try {
    if (token && String(token).trim()) {
      localStorage.setItem(EDGE_INVITE_TOKEN_KEY, String(token).trim());
    } else {
      localStorage.removeItem(EDGE_INVITE_TOKEN_KEY);
    }
  } catch (_) {}
}

export function getEdgeAuthHeaders(url = "") {
  let isEdgeCrossOrigin = false;
  try {
    isEdgeCrossOrigin = new URL(String(url || "")).origin === CLOUDFLARE_EDGE_API_BASE;
  } catch (_) {}
  if (!isEdgeCrossOrigin) return {};
  const tok = getEdgeInviteToken();
  return tok ? { "X-Oxide-Invite-Token": tok } : {};
}

export function edgeFetch(url, init = {}) {
  const isCross = /^https?:\/\//i.test(String(url || ""));
  const authHeaders = getEdgeAuthHeaders(url);
  const mergedHeaders =
    Object.keys(authHeaders).length > 0 || init.headers
      ? { ...(init.headers || {}), ...authHeaders }
      : undefined;
  return fetch(url, {
    ...init,
    credentials: init.credentials ?? (isCross ? "omit" : "same-origin"),
    ...(mergedHeaders ? { headers: mergedHeaders } : {}),
  });
}

export const IS_GH_PAGES =
  HAS_WINDOW &&
  (window.location.pathname === "/oxide-quant" ||
    window.location.pathname.startsWith("/oxide-quant/"));
export const APP_BASE = IS_GH_PAGES ? "/oxide-quant" : "";
export const ASSET_PREFIX = IS_GH_PAGES ? "/oxide-quant/" : "/";

export const DEFAULT_PANELS = {
  kpis: true,
  price: true,
  equity: true,
  heatmap: true,
  blotter: true,
};

export const DEFAULT_LAYERS = {
  emaFast: true,
  emaSlow: true,
  smaRegime: false,
  bollinger: true,
  donchian: false,
  markers: true,
  oosSplit: true,
};

export const DEFAULT_SUBPANES = {
  volume: true,
  rsi: true,
  macd: false,
  adxAtr: false,
};

export const STRAT_COLORS = {
  regime_ensemble: "#22c55e",
  ema_regime: "#5b8def",
  bb_rsi_reversion: "#a78bfa",
  donchian_turtle: "#f59e0b",
  macd_squeeze: "#ec4899",
  kama_adaptive: "#06b6d4",
  vwap_institutional: "#14b8a6",
  hurst_momentum: "#f97316",
};

export const SIZING_LABELS = {
  atr_risk_parity: "ATR Risk Parity",
  volatility_target: "Vol Target",
  half_kelly: "Half-Kelly",
  cvar_tail_parity: "95% CVaR Parity",
};

export const ALLOC_LABELS = {
  max_sharpe: "Markowitz Max-Sharpe",
  min_variance: "Global Min-Variance",
  hierarchical_risk_parity: "Hierarchical Risk Parity (HRP)",
  inverse_volatility: "Inverse-Vol Risk Parity",
  inverse_cvar: "Tail-Risk 95% CVaR Parity",
  momentum_tilted: "Momentum Risk Parity",
  equal_weight: "Equal Weight (1/N)",
  custom_weights: "Custom Target Weights",
  strategy_overlay: "Strategy Sleeve Overlay",
};

export function loadJsonStorage(storageName, fallback) {
  if (!HAS_STORAGE) return fallback;
  try {
    const raw = localStorage.getItem(storageName);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed != null ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

export function saveJsonStorage(storageName, value) {
  if (!HAS_STORAGE) return;
  try {
    localStorage.setItem(storageName, JSON.stringify(value));
  } catch (_) {}
}

// Purge legacy hardcoded v3 keys and any legacy persisted API key if present
if (HAS_STORAGE) {
  try {
    localStorage.removeItem("oxide_watchlist_v3");
    localStorage.removeItem("oxide_named_watchlists_v3");
    localStorage.removeItem("oxide_td_api_key");
  } catch (_) {}
}

const savedWatchlist = loadJsonStorage("oxide_watchlist_v4_live", []);
const savedExpMode = safeGetStorage("oxide_exp_mode_v4");
const savedPrefs = loadJsonStorage("oxide_prefs_v3", null);
const rawSavedWatchlists = loadJsonStorage("oxide_named_watchlists_v4_live", []);
const cleanSavedWatchlists = Array.isArray(rawSavedWatchlists)
  ? rawSavedWatchlists.filter((w) => w && w.id !== "local-core" && w.id !== "local-funds")
  : [];

const EPHEMERAL_GUEST_DESK_ID = `desk_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

function getOrCreateDeskId() {
  if (!HAS_STORAGE) return EPHEMERAL_GUEST_DESK_ID;
  try {
    const existing = localStorage.getItem("oxide_broker_desk_v1");
    if (existing && /^desk_[a-zA-Z0-9_-]{16,64}$/.test(existing)) return existing;
    const created = `desk_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    localStorage.setItem("oxide_broker_desk_v1", created);
    return created;
  } catch (_) {
    return EPHEMERAL_GUEST_DESK_ID;
  }
}

export const state = {
  runtimeMode: "detecting", // "server" | "wasm"
  isCloudflareEdge: false,
  edgeColo: null,
  edgeCapabilities: null,
  edgeRateLimits: null,
  edgeCostGuard: null,
  turnstileSitekey: null,
  lastIntelCacheStatus: null,
  lang:
    safeGetStorage("oxide_lang_v63", safeGetStorage("oxide_lang_v6", "en")) === "zh" ? "zh" : "en",

  brokerDeskId: getOrCreateDeskId(),
  brokerWs: null,
  brokerWsConnected: false,
  brokerWsReconnectTimer: null,

  wasm: null,
  wasmBroker: null,
  wasmCandleCache: new Map(),
  wasmFundCache: new Map(),
  wasmNewsCache: new Map(),
  companyFilingsCache: new Map(),
  peerBenchmarksCache: new Map(),
  wasmLiveLoopTimer: null,
  serverPollTimer: null,

  // v6.0 Live Market Pulse, Watchlist Quotes, XBRL, Insiders & User Hub Stores
  marketPulse: null,
  marketPulseFetchedAt: 0,
  sectorTrends: null,
  sectorTrendsFetchedAt: 0,
  sectorHeatmapHorizon: "1d",
  sectorHeatmapScope: "all",
  marketStatus: null,
  liveRiskFreeRatePct: 4.25,
  watchlistQuotes: new Map(),
  xbrlCache: new Map(),
  analystTargetsCache: new Map(),
  insiderFlowCache: new Map(),
  reverse13fCache: new Map(),
  quantLabExpanded:
    safeGetStorage("oxide_quant_lab_open_v6") === "1" || savedExpMode === "quant",
  investorActiveSubtab: "overview",
  portfolioActiveSubtab: "optimizer",
  portfolioBuilderExpanded: false,
  portfolioLots: loadJsonStorage("oxide_portfolio_lots_v6", []),
  optionContracts: loadJsonStorage("oxide_option_contracts_v1", []),
  wheelLabOptedIn: safeGetStorage("oxide_wheel_lab_optin_v1") === "1",
  syncedTrades: loadJsonStorage("oxide_synced_trades_v61", []),
  psychologyReport: null,
  taxReport: null,
  taxAccountTypes: loadJsonStorage("oxide_tax_account_types_v1", {}),
  taxSelectedYear: 0,
  roomTrackerConfig: loadJsonStorage("oxide_room_tracker_cfg_v1", null),
  roomTrackerEntries: loadJsonStorage("oxide_room_tracker_entries_v1", []),
  roomTrackerYear: new Date().getFullYear(),
  psychologyLotMethod: safeGetStorage("oxide_psych_lot_method_v61", "acb"),
  coachActiveSubtab: "overview",
  priceAlerts: loadJsonStorage("oxide_price_alerts_v6", []),
  investmentJournal: loadJsonStorage("oxide_investment_journal_v6", []),
  savedValuations: loadJsonStorage("oxide_saved_valuations_v6", []),
  triggeredAlerts: [],
  tradeDirectionMode: savedPrefs?.trade_direction_mode || "long_only",

  // Live market universe & SEC 13F state
  liveUniverse: null,
  remoteSearchResults: [],
  remoteSearchLoading: false,
  searchDebounceTimer: null,
  discoveredInstitutions: [],
  inst13fCategory: "superstar_funds",
  inst13fPage: 0,
  inst13fDays: 365,
  inst13fLimit: 25,
  inst13fSort: "recent",
  inst13fMeta: null,
  trackedInstitutions: loadJsonStorage("oxide_tracked_13f_v4", []),
  selectedInstitutionCik: "",
  active13fReport: null,

  // Watchlist composer state
  stagedWatchlistSymbols: [],
  editingWatchlistId: null,
  wlSuggestions: [],
  wlSearchDebounceTimer: null,

  // Progressive Experience Mode: "investor" | "advanced" | "quant"
  experienceMode:
    savedExpMode === "advanced" || savedExpMode === "quant" ? savedExpMode : "investor",

  // Account Session & Cloud Persistence
  sb: null,
  user: null,
  entitlement: null,
  authTabMode: "signin",
  authExternalProviders: null,
  otpSentToEmail: "",
  pendingSignup: null,
  authUrlNotice: null,
  lastCloudSyncAt: null,
  displayName: savedPrefs?.display_name || "",
  investorTitle: savedPrefs?.ui_layout?.investorTitle || "",
  defaultStartupSymbol: savedPrefs?.default_symbol || "",
  savedWatchlists: cleanSavedWatchlists,
  savedStrategies: loadJsonStorage("oxide_saved_strategies_v3", []),
  savedPortfolios: loadJsonStorage("oxide_saved_portfolios_v3", []),

  // Routing & Layout
  activeRoute: "home",
  legalActiveTab: "terms",
  railCollapsed: false,
  theme: safeGetStorage("oxide_theme_v3", "dark"),
  colorblindSafe: Boolean(savedPrefs?.colorblind_safe),
  equityLogScale: false,

  catalog: null,
  instrumentMap: new Map(),

  // Active Quant Parameters (stored in state so pages mount/unmount cleanly)
  symbol: "",
  timeframe: savedPrefs?.default_timeframe || "1d",
  limit: 2520,
  seed: null,
  customCandles: null,
  customSource: null,
  twelveDataKey: "",
  strategyId: savedPrefs?.default_strategy || "regime_ensemble",
  params: {
    fast_ema_period: 20,
    slow_ema_period: 50,
    macro_sma_period: 120,
    rsi_period: 14,
    rsi_oversold: 34,
    rsi_overbought: 68,
    bollinger_period: 20,
    bollinger_std_dev: 2.0,
    donchian_period: 20,
    adx_period: 14,
    adx_trend_threshold: 23,
  },
  risk: {
    initial_capital: Number(savedPrefs?.initial_capital) || 10000,
    risk_per_trade_pct: Number(savedPrefs?.risk_per_trade_pct) || 2.0,
    max_position_pct: 95.0,
    atr_period: 14,
    atr_stop_multiplier: 2.8,
    take_profit_atr_multiplier: 5.0,
    commission_bps: Number(savedPrefs?.commission_bps ?? 4),
    risk_free_rate_pct: 3.5,
    max_drawdown_circuit_breaker_pct: 22.0,
    position_sizing_mode: savedPrefs?.position_sizing_mode || "atr_risk_parity",
    target_volatility_pct: Number(savedPrefs?.target_volatility_pct) || 15.0,
  },
  tradeFilter: "all",

  // Dossier & Factor Disciplines
  investorDossier: null,
  investorShowTrends: true,
  investorPanes: {
    ema20: true,
    bollinger: false,
    volume: true,
    rsi: true,
    macd: true,
    ...loadJsonStorage("oxide_inv_panes_v1", {}),
  },
  investorChartRange: "6M",
  investorDragMode: "zoom",
  selectedDisciplineId: "quality_moat",
  portfolioDisciplineVerdicts: null,

  watchlist: Array.isArray(savedWatchlist) ? savedWatchlist : [],
  recentSymbols: loadJsonStorage("oxide_recent_symbols_v1", []),
  activeWatchlistName: "LIVE WATCHLIST",

  visiblePanels: {
    ...DEFAULT_PANELS,
    ...loadJsonStorage("oxide_visible_panels_v3", DEFAULT_PANELS),
  },
  chartLayers: {
    ...DEFAULT_LAYERS,
    ...loadJsonStorage("oxide_chart_layers_v3", DEFAULT_LAYERS),
  },
  chartSubpanes: {
    ...DEFAULT_SUBPANES,
    ...loadJsonStorage("oxide_chart_panes_v3", DEFAULT_SUBPANES),
  },
  chartDragMode: "zoom",

  // Command Modal
  commandTarget: "primary",
  cmdUniverseFilter: "ALL",
  cmdLiveSponsorFilter: "ALL",
  cmdSearchQuery: "",

  // Screener, Portfolio, Research & Broker Reports
  screenerReport: null,
  screenerLoading: false,
  screenerProgress: null,
  screenerCohort: "broad_multi_cap",
  screenerUniverseFilter: "ALL",
  screenerSignalFilter: "ALL",
  disciplineMatchScope: "ALL",
  disciplineMatchLimit: 15,
  disciplineMatchPage: 0,

  portfolioSymbols: loadJsonStorage("oxide_portfolio_symbols_v1", []),
  portfolioMode: "inverse_volatility",
  portfolioCadence: "monthly",
  portfolioCustomWeights: loadJsonStorage("oxide_custom_weights_v1", {}),
  portfolioReport: null,
  investorFilingsFilter: "ALL",

  optimizerObjective: "sharpe_ratio",
  optimizerReport: null,
  arenaResult: null,
  backtestResult: null,
  validationReport: null,
  liveSnapshot: null,

  toastTimer: null,
};

const listeners = new Set();
export function subscribeStore(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyStore(topic = "update") {
  for (const fn of listeners) {
    try {
      fn(topic, state);
    } catch (_) {}
  }
}

export function buildRiskPayload() {
  const fee = Number(state.risk.commission_bps);
  const liveRf = Number.isFinite(state.liveRiskFreeRatePct)
    ? state.liveRiskFreeRatePct
    : state.risk.risk_free_rate_pct;
  return {
    ...state.risk,
    risk_free_rate_pct: Number(liveRf) || 4.0,
    trade_direction_mode: state.tradeDirectionMode || "long_only",
    spread_bps: fee > 0 ? 1.5 : 0.0,
    slippage_bps: fee > 0 ? 1.5 : 0.0,
    market_impact_coeff: fee > 0 ? 12.0 : 0.0,
  };
}

export function buildParamsPayload() {
  const fast = Number(state.params.fast_ema_period);
  const slow = Math.max(Number(state.params.slow_ema_period), fast + 5);
  return {
    ...state.params,
    fast_ema_period: fast,
    slow_ema_period: slow,
  };
}
