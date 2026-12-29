(() => {
  const LWC = window.LightweightCharts;

  const SUPABASE_URL = "https://ocelzaeagahhwmreothi.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_TKJzWZz4-zj-gJlORJLEcA_nPpWbArB";
  const LIVE_INTEL_URL = `${SUPABASE_URL}/functions/v1/live-intel`;

  const IS_GH_PAGES =
    window.location.pathname === "/oxide-quant" ||
    window.location.pathname.startsWith("/oxide-quant/");
  const APP_BASE = IS_GH_PAGES ? "/oxide-quant" : "";
  const ASSET_PREFIX = IS_GH_PAGES ? "/oxide-quant/" : "./";

  const DEFAULT_PANELS = {
    kpis: true,
    price: true,
    equity: true,
    heatmap: true,
    blotter: true,
  };

  const DEFAULT_LAYERS = {
    emaFast: true,
    emaSlow: true,
    smaRegime: false,
    bollinger: true,
    donchian: false,
    markers: true,
    oosSplit: true,
  };

  const DEFAULT_SUBPANES = {
    volume: true,
    rsi: true,
    macd: false,
    adxAtr: false,
  };

  function loadJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed != null ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  try {
    localStorage.removeItem("oxide_watchlist_v3");
    localStorage.removeItem("oxide_named_watchlists_v3");
  } catch (_) {}

  const savedWatchlist = loadJsonStorage("oxide_watchlist_v4_live", []);
  const savedExpMode = localStorage.getItem("oxide_exp_mode_v4");
  const rawSavedWatchlists = loadJsonStorage("oxide_named_watchlists_v4_live", []);
  const cleanSavedWatchlists = Array.isArray(rawSavedWatchlists)
    ? rawSavedWatchlists.filter(
        (w) => w && w.id !== "local-core" && w.id !== "local-funds"
      )
    : [];

  const state = {
    runtimeMode: "detecting", // "server" | "wasm"
    wasm: null,
    wasmBroker: null,
    wasmCandleCache: new Map(),
    wasmFundCache: new Map(),
    wasmNewsCache: new Map(),
    wasmLiveLoopTimer: null,
    serverPollTimer: null,

    // Live market universe & SEC 13F state (zero hardcoded securities or institutions)
    liveUniverse: null,
    remoteSearchResults: [],
    remoteSearchLoading: false,
    searchDebounceTimer: null,
    discoveredInstitutions: [],
    trackedInstitutions: loadJsonStorage("oxide_tracked_13f_v4", []),
    selectedInstitutionCik: "",
    active13fReport: null,
    loading13f: false,

    // Interactive Named Watchlist Composer state
    stagedWatchlistSymbols: [],
    editingWatchlistId: null,
    wlSuggestions: [],
    wlSearchDebounceTimer: null,

    // Progressive Experience Mode: "investor" (default) | "advanced" | "quant"
    experienceMode:
      savedExpMode === "advanced" || savedExpMode === "quant" ? savedExpMode : "investor",

    // Supabase Auth & Cloud Persistence
    sb: null,
    user: null,
    authTabMode: "signin",
    otpSentToEmail: "",
    pendingSignup: null, // { email, password, lastAutoCheckAt }
    authUrlNotice: null, // { message, kind }
    savedWatchlists: cleanSavedWatchlists,
    savedStrategies: loadJsonStorage("oxide_saved_strategies_v3", []),
    savedPortfolios: loadJsonStorage("oxide_saved_portfolios_v3", []),

    // Routing & Layout
    activeRoute: "investor",
    railCollapsed: false,

    theme: localStorage.getItem("oxide_theme_v3") || "dark",
    colorblindSafe: false,
    equityLogScale: false,

    catalog: null,
    instrumentMap: new Map(),

    symbol: "",
    timeframe: "1d",
    limit: 400,
    seed: null,
    customCandles: null,
    customSource: null,
    twelveDataKey: localStorage.getItem("oxide_td_api_key") || "",
    strategyId: "regime_ensemble",
    positionSizingMode: "atr_risk_parity",
    targetVolatilityPct: 15.0,
    tradeFilter: "all",

    // Investor Hub & Factor Disciplines State
    investorDossier: null,
    investorShowTrends: true,
    investorChartRange: "1Y",
    selectedDisciplineId: "quality_moat",
    portfolioDisciplineVerdicts: null,

    watchlist: Array.isArray(savedWatchlist) ? savedWatchlist : [],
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

    // Command modal state
    commandTarget: "primary",
    cmdUniverseFilter: "ALL",
    cmdLiveSponsorFilter: "ALL",
    cmdSearchQuery: "",

    // Screener state
    screenerReport: null,
    screenerUniverseFilter: "ALL",
    screenerSignalFilter: "ALL",

    // Portfolio state (populated dynamically from live market universe)
    portfolioSymbols: [],
    portfolioMode: "inverse_volatility",
    portfolioCadence: "monthly",
    portfolioReport: null,

    // Optimizer & Research state
    optimizerObjective: "sharpe_ratio",
    optimizerReport: null,
    arenaResult: null,

    // Backtest & Bar Telemetry
    backtestResult: null,
    candleByTs: new Map(),
    prevCloseByTs: new Map(),
    indicatorByTs: new Map(),

    validationReport: null,
    liveSnapshot: null,

    charts: {},
    investorPriceLines: [],
    syncingRange: false,
    toastTimer: null,
  };

  const STRAT_COLORS = {
    regime_ensemble: "#22c55e",
    ema_regime: "#5b8def",
    bb_rsi_reversion: "#a78bfa",
    donchian_turtle: "#f59e0b",
    macd_squeeze: "#ec4899",
  };

  const SIZING_LABELS = {
    atr_risk_parity: "ATR Risk Parity",
    volatility_target: "Vol Target",
    half_kelly: "Half-Kelly",
  };

  const ALLOC_LABELS = {
    max_sharpe: "Markowitz Max-Sharpe",
    min_variance: "Global Min-Variance",
    inverse_volatility: "Inverse-Vol Risk Parity",
    momentum_tilted: "Momentum Risk Parity",
    equal_weight: "Equal Weight (1/N)",
    strategy_overlay: "Strategy Sleeve Overlay",
  };

  const MONTH_NAMES = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $("app-toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3400);
  }

  const posHex = () => {
    if (state.colorblindSafe) return state.theme === "light" ? "#0284c7" : "#38bdf8";
    return state.theme === "light" ? "#15803d" : "#22c55e";
  };

  const negHex = () => {
    if (state.colorblindSafe) return state.theme === "light" ? "#d97706" : "#fb923c";
    return state.theme === "light" ? "#be123c" : "#f43f5e";
  };

  const posAlpha = (alpha) =>
    state.colorblindSafe ? `rgba(56, 189, 248, ${alpha})` : `rgba(34, 197, 94, ${alpha})`;

  const negAlpha = (alpha) =>
    state.colorblindSafe ? `rgba(251, 146, 60, ${alpha})` : `rgba(244, 63, 94, ${alpha})`;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  const fmtUsd = (v, digits = 2) => {
    if (v == null || Number.isNaN(v)) return "—";
    const sign = v < 0 ? "-" : "";
    return `${sign}$${Math.abs(v).toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}`;
  };

  const fmtPrice = (v) => {
    if (v == null || Number.isNaN(v)) return "—";
    const digits = v >= 1000 ? 2 : v >= 5 ? 2 : 4;
    return `$${v.toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}`;
  };

  const fmtPct = (v, plus = true) => {
    if (v == null || Number.isNaN(v)) return "—";
    const sign = plus && v > 0 ? "+" : "";
    return `${sign}${v.toFixed(2)}%`;
  };

  const fmtVol = (v) => {
    if (v == null || !Number.isFinite(v) || v <= 0) return "—";
    if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return v.toFixed(0);
  };

  const fmtIsoDate = (ts) => (ts ? new Date(ts * 1000).toISOString().slice(0, 10) : "");

  const fmtTime = (ts) => {
    if (!ts) return "—";
    const d = new Date(ts * 1000);
    if (state.timeframe === "1d") return d.toISOString().slice(0, 10);
    return d.toLocaleString("en-US", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  };

  /* =================== PROGRESSIVE EXPERIENCE HUBS & ROUTER =================== */

  const ROUTE_ALLOWED_MODES = {
    investor: ["investor", "advanced"],
    masters: ["investor", "advanced"],
    ideas: ["investor", "advanced"],
    screener: ["advanced", "quant"],
    portfolio: ["advanced", "quant"],
    terminal: ["quant"],
    research: ["quant"],
    broker: ["quant"],
    audit: ["quant"],
    workspace: ["investor", "advanced", "quant"],
    auth: ["investor", "advanced", "quant"],
  };

  function syncExperienceModeChrome() {
    const mode = state.experienceMode;
    document.body.setAttribute("data-exp-mode", mode);
    localStorage.setItem("oxide_exp_mode_v4", mode);
    if ($("pref-exp-mode")) $("pref-exp-mode").value = mode;

    // Topbar Mode Buttons
    $("btn-mode-investor")?.classList.toggle("active", mode === "investor" || mode === "advanced");
    const advBtn = $("btn-toggle-advanced");
    if (advBtn) {
      const isAdv = mode === "advanced";
      advBtn.classList.toggle("on", isAdv);
      advBtn.setAttribute("aria-pressed", String(isAdv));
    }
    $("btn-mode-quant")?.classList.toggle("active", mode === "quant");

    // Show/Hide Primary Nav Tabs cleanly so the navbar is never overcrowded
    document.querySelectorAll("#primary-hub-nav .nav-tab[data-hub-vis]").forEach((tab) => {
      const allowed = (tab.dataset.hubVis || "").split(",");
      tab.hidden = !allowed.includes(mode);
    });

    // Show technical regime badge only in Advanced / Pure Quant modes
    const regChip = $("header-regime-chip");
    if (regChip) regChip.hidden = mode === "investor";

    // Investor Dossier optional Advanced Mode deep-dive strip
    const advStrip = $("inv-advanced-strip");
    if (advStrip) advStrip.hidden = mode === "investor";
    const openQuantBtn = $("btn-inv-open-quant");
    if (openQuantBtn) openQuantBtn.hidden = mode === "investor";

    // Brand Home Link targets Investor Hub or Quant Terminal depending on mode
    const homeHref =
      mode === "quant"
        ? buildRouteHref("terminal", state.symbol)
        : buildRouteHref("investor", state.symbol);
    $("brand-home-link")?.setAttribute("href", homeHref);
  }

  async function setExperienceMode(nextMode, options = {}) {
    const { navigateIfHidden = true, toast = null } = options;
    state.experienceMode = nextMode;
    syncExperienceModeChrome();
    if (toast) showToast(toast);

    if (navigateIfHidden) {
      const allowed = ROUTE_ALLOWED_MODES[state.activeRoute] || ["investor", "advanced", "quant"];
      if (!allowed.includes(nextMode)) {
        const fallbackRoute = nextMode === "quant" ? "terminal" : "investor";
        await navigateTo(fallbackRoute, { symbol: state.symbol });
      }
    }
  }

  function buildRouteHref(route, symbolOverride = null) {
    const rawSym = (symbolOverride || state.symbol || "").trim().toUpperCase();
    if (route === "investor") {
      return rawSym ? `${APP_BASE}/investor/${encodeURIComponent(rawSym)}` : `${APP_BASE}/investor`;
    }
    if (route === "terminal") {
      return rawSym ? `${APP_BASE}/terminal/${encodeURIComponent(rawSym)}` : `${APP_BASE}/terminal`;
    }
    return `${APP_BASE}/${route}`;
  }

  function restoreSpaRedirectIfNeeded() {
    try {
      const saved = sessionStorage.getItem("oxide_spa_redirect");
      if (saved) {
        sessionStorage.removeItem("oxide_spa_redirect");
        window.history.replaceState(null, "", saved);
      }
    } catch (_) {}
  }

  function parseWindowLocation() {
    let path = window.location.pathname || "/";
    if (APP_BASE && path.startsWith(APP_BASE)) {
      path = path.slice(APP_BASE.length) || "/";
    }
    const clean = path.replace(/^\/+|\/+$/g, "");
    if (!clean) {
      return {
        route: state.experienceMode === "quant" ? "terminal" : "investor",
        symbol: null,
        explicitUrl: false,
      };
    }

    const parts = clean.split("/");
    const head = parts[0].toLowerCase();
    if (head === "investor" || head === "terminal") {
      const sym = parts[1] ? decodeURIComponent(parts[1]).toUpperCase() : null;
      return { route: head, symbol: sym, explicitUrl: true };
    }
    if (head === "institutions") {
      return { route: "masters", symbol: null, explicitUrl: true };
    }

    const valid = [
      "masters",
      "ideas",
      "screener",
      "portfolio",
      "research",
      "broker",
      "workspace",
      "audit",
      "auth",
    ];
    if (valid.includes(head)) {
      return { route: head, symbol: null, explicitUrl: true };
    }
    return {
      route: state.experienceMode === "quant" ? "terminal" : "investor",
      symbol: null,
      explicitUrl: false,
    };
  }

  async function navigateTo(route, options = {}) {
    const { symbol = null, pushHistory = true } = options;
    let symbolChanged = false;
    if (symbol && symbol.toUpperCase() !== state.symbol) {
      state.symbol = symbol.toUpperCase();
      state.customCandles = null;
      state.customSource = null;
      symbolChanged = true;
      syncActiveSecurityChrome();
    }

    // Automatically adjust hub mode if navigating directly to a route outside current mode
    const allowedModes = ROUTE_ALLOWED_MODES[route] || ["investor", "advanced", "quant"];
    if (!allowedModes.includes(state.experienceMode)) {
      if (allowedModes.includes("advanced") && state.experienceMode === "investor") {
        state.experienceMode = "advanced";
      } else if (allowedModes.includes("quant")) {
        state.experienceMode = "quant";
      } else {
        state.experienceMode = "investor";
      }
      syncExperienceModeChrome();
    }

    state.activeRoute = route;
    const href = buildRouteHref(route, state.symbol);
    if (pushHistory && window.location.pathname !== href) {
      window.history.pushState({ route, symbol: state.symbol }, "", href);
    }

    $("nav-link-investor")?.setAttribute("href", buildRouteHref("investor", state.symbol));
    $("nav-link-terminal")?.setAttribute("href", buildRouteHref("terminal", state.symbol));
    syncExperienceModeChrome();

    document.querySelectorAll(".primary-nav .nav-tab").forEach((el) => {
      el.classList.toggle("active", el.dataset.route === route);
    });

    document.querySelectorAll(".route-view").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `route-${route}`);
    });

    // Left parameter rail ONLY appears on Pure Quant Lab's /terminal route
    const showRail = route === "terminal" && !state.railCollapsed;
    $("workspace-grid").setAttribute("data-layout", showRail ? "with-rail" : "full-width");

    requestAnimationFrame(resizeAllCharts);

    if (route === "investor") {
      if (symbolChanged || !state.investorDossier || state.investorDossier.symbol !== state.symbol) {
        await runInvestorDossier();
      } else {
        renderInvestorDossierUI(state.investorDossier);
        requestAnimationFrame(resizeAllCharts);
      }
    } else if (route === "masters") {
      if (symbolChanged || !state.investorDossier || state.investorDossier.symbol !== state.symbol) {
        await runInvestorDossier();
      }
      if (!state.screenerReport) {
        runMarketScreener();
      }
      renderMastersCouncilUI();
      if (state.discoveredInstitutions.length === 0) {
        await discoverLiveInstitutions("");
      } else {
        renderInstitutionPills();
      }
      if (!state.portfolioDisciplineVerdicts) await runPortfolioMastersAudit();
    } else if (route === "ideas") {
      if (!state.screenerReport) await runMarketScreener();
      renderMarketIdeasUI();
    } else if (route === "terminal") {
      if (symbolChanged || !state.backtestResult || state.backtestResult.symbol !== state.symbol) {
        await runBacktest();
      } else {
        requestAnimationFrame(resizeAllCharts);
      }
    } else if (route === "screener") {
      if (!state.screenerReport) await runMarketScreener();
    } else if (route === "portfolio") {
      if (!state.portfolioReport) await runPortfolioEngine();
      else requestAnimationFrame(resizeAllCharts);
    } else if (route === "research") {
      $("research-active-sym").textContent = state.symbol;
      if (symbolChanged || !state.backtestResult || state.backtestResult.symbol !== state.symbol) {
        await runBacktest();
      }
      if (symbolChanged || !state.arenaResult || state.arenaResult.symbol !== state.symbol) {
        await runArenaComparison();
      }
      requestAnimationFrame(() => {
        resizeAllCharts();
        if (state.backtestResult) {
          drawMonteCarloCanvas(state.backtestResult.monte_carlo);
          renderQuantFrictionAndDistribution(state.backtestResult);
        }
      });
    } else if (route === "broker") {
      renderLiveStatusUI();
      requestAnimationFrame(resizeAllCharts);
    } else if (route === "workspace") {
      renderWorkspaceLibraryUI();
    } else if (route === "audit") {
      renderAuditUI();
    } else if (route === "auth") {
      renderAuthPageUI();
    }
  }

  /* =================== INVESTOR HUB: LIVE FUNDAMENTALS, NEWS & DOSSIER =================== */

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

  function normalizeCnbcEquitySymbol(sym) {
    const upper = String(sym || "").trim().toUpperCase();
    if (isCryptoSymbol(upper) || upper.startsWith("STRESS-")) return upper;
    return upper.replace(/-/g, ".");
  }

  async function fetchWasmFundamentals(symbol) {
    const upper = symbol.trim().toUpperCase();
    if (upper.startsWith("STRESS-") || isCryptoSymbol(upper)) {
      return { symbol: upper };
    }
    const cached = state.wasmFundCache.get(upper);
    if (cached && Date.now() - cached.ts < 120_000) return cached.data;

    try {
      const cnbcSym = normalizeCnbcEquitySymbol(upper);
      const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        cnbcSym
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
      const resp = await fetch(url);
      if (resp.ok) {
        const json = await resp.json();
        const q = json?.FormattedQuoteResult?.FormattedQuote?.[0];
        if (q) {
          const ev = q.EventData || {};
          const snap = {
            symbol: upper,
            name: parseCleanString(q.name),
            security_subtype: parseCleanString(q.subType),
            exchange: parseCleanString(q.exchange),
            market_cap_view: parseCleanString(q.mktcapView) || parseCleanString(q.mktcap),
            trailing_pe: parseCleanFloat(q.pe),
            forward_pe: parseCleanFloat(q.fpe),
            trailing_eps: parseCleanFloat(q.eps),
            forward_eps: parseCleanFloat(q.feps),
            price_to_sales: parseCleanFloat(q.psales),
            forward_price_to_sales: parseCleanFloat(q.fpsales),
            revenue_ttm: parseCleanString(q.revenuettm),
            gross_margin_pct: parseCleanFloat(q.GROSMGNTTM),
            net_margin_pct: parseCleanFloat(q.NETPROFTTM),
            roe_pct: parseCleanFloat(q.ROETTM),
            debt_to_equity_pct: parseCleanFloat(q.DEBTEQTYQ),
            dividend_yield_pct: parseCleanFloat(q.dividendyield),
            beta: parseCleanFloat(q.beta),
            high_52w: parseCleanFloat(q.yrhiprice),
            low_52w: parseCleanFloat(q.yrloprice),
            next_earnings_date: parseCleanString(ev.next_earnings_date),
            div_ex_date: parseCleanString(ev.div_ex_date),
          };
          state.wasmFundCache.set(upper, { ts: Date.now(), data: snap });
          return snap;
        }
      }
    } catch (_) {}
    return { symbol: upper };
  }

  async function fetchWasmNews(symbol) {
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

  async function runInvestorDossier() {
    try {
      let dossier;
      if (state.runtimeMode === "server") {
        const resp = await fetch(`${ASSET_PREFIX}api/investor/dossier`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: state.symbol,
            limit: 320,
            twelve_data_key: state.twelveDataKey || null,
            custom_candles: state.customCandles,
            custom_source: state.customSource,
          }),
        });
        dossier = await resp.json();
      } else {
        const [ds, fundamentals, news] = await Promise.all([
          state.customCandles && state.customCandles.length >= 30
            ? Promise.resolve({
                symbol: state.symbol,
                source: state.customSource || "Imported OHLCV CSV (WASM)",
                candles: state.customCandles,
              })
            : loadWasmMarketDataset(state.symbol, "1d", 320),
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

      state.investorDossier = dossier;
      $("global-datasource").textContent = `${dossier.data_source} (${dossier.candles.length} daily bars)`;
      $("header-regime-val").textContent = dossier.regime_label || "Evaluated";
      renderInvestorDossierUI(dossier);
      if (state.activeRoute === "masters") {
        renderMastersCouncilUI();
      }
    } catch (err) {
      $("inv-headline-thesis").textContent = `Research load error: ${err.message || err}`;
    }
  }

  function gradeCssClass(grade) {
    const g = String(grade || "C");
    if (g.startsWith("A")) return "grade-a";
    if (g.startsWith("B")) return "grade-b";
    if (g.startsWith("C")) return "grade-c";
    return "grade-df";
  }

  function renderInvestorDossierUI(d) {
    if (!d) return;
    const f = d.fundamentals || {};

    $("inv-kind-badge").textContent = d.security_kind;
    $("inv-universe-badge").textContent = d.universe;
    $("inv-issuer-badge").textContent = d.issuer_or_industry;

    const earnEl = $("inv-earnings-badge");
    if (f.next_earnings_date) {
      earnEl.hidden = false;
      earnEl.textContent = `Next Earnings: ${f.next_earnings_date}`;
    } else if (f.div_ex_date) {
      earnEl.hidden = false;
      earnEl.textContent = `Ex-Div Date: ${f.div_ex_date}`;
    } else {
      earnEl.hidden = true;
    }

    $("inv-symbol").textContent = d.symbol;
    $("inv-name").textContent = d.name;
    $("inv-last-price").textContent = fmtPrice(d.last_price);

    const chgEl = $("inv-day-chg");
    chgEl.textContent = `${fmtPct(d.day_change_pct)} (1D)`;
    chgEl.className = `dossier-chg ${d.day_change_pct >= 0 ? "pos" : "neg"}`;

    const setPerf = (id, val) => {
      const el = $(id);
      if (!el) return;
      el.textContent = fmtPct(val);
      el.className = val >= 0 ? "positive" : "negative";
    };
    setPerf("inv-ret-20d", d.return_20d_pct);
    setPerf("inv-ret-60d", d.return_60d_pct);
    setPerf("inv-ret-1y", d.return_1y_pct);

    $("inv-52w-low").textContent = fmtPrice(d.low_52w);
    $("inv-52w-high").textContent = fmtPrice(d.high_52w);
    $("inv-52w-pct-label").textContent = `${d.range_52w_pct.toFixed(0)}% of 52-Week Range`;
    $("inv-52w-fill").style.width = `${d.range_52w_pct.toFixed(1)}%`;
    $("inv-52w-thumb").style.left = `${d.range_52w_pct.toFixed(1)}%`;

    // Overall Conviction Verdict Card
    const vCard = $("inv-verdict-card");
    const isBuy = d.overall_verdict.includes("BUY");
    const isBad = d.overall_verdict === "CAUTIOUS" || d.overall_verdict === "AVOID";
    vCard.className = `dossier-verdict-box ${
      isBuy ? "verdict-buy" : isBad ? "verdict-cautious" : "verdict-hold"
    }`;
    $("inv-overall-score").textContent = `${d.overall_score.toFixed(0)} / 100`;
    const vLabel = $("inv-overall-verdict");
    vLabel.textContent = d.overall_verdict;
    vLabel.className = `verdict-banner-label ${isBuy ? "positive" : isBad ? "negative" : ""}`;
    $("inv-headline-thesis").textContent = d.headline_thesis;

    const pinned = state.watchlist.includes(d.symbol);
    $("inv-pin-label").textContent = pinned ? "Pinned in Watchlist" : "Pin to Watchlist";

    // Seeking Alpha-style 5 Factor Letter Grades
    $("inv-factor-grades").innerHTML = (d.factor_grades || [])
      .map((fg) => {
        const cls = gradeCssClass(fg.grade);
        return `
          <div class="factor-grade-card">
            <div class="fg-top">
              <span class="fg-name">${escapeHtml(fg.factor)}</span>
              <span class="grade-pill ${cls}">${escapeHtml(fg.grade)}</span>
            </div>
            <div class="fg-bar"><div class="fg-bar-fill" style="width:${Math.min(
              100,
              Math.max(10, fg.score)
            ).toFixed(0)}%"></div></div>
            <div class="fg-summary">${escapeHtml(fg.summary)}</div>
          </div>
        `;
      })
      .join("");

    // Actionable Price Zones
    const pz = d.price_zones;
    $("inv-zone-res").textContent = fmtPrice(pz.resistance_level);
    $("inv-zone-acc").textContent = `${fmtPrice(pz.accumulation_low)} – ${fmtPrice(pz.accumulation_high)}`;
    $("inv-zone-sup").textContent = fmtPrice(pz.support_level);
    $("inv-zone-stop").textContent = fmtPrice(pz.protective_stop);

    // Fundamentals & Key Ratios Grid (10 clean cards adapted to asset type)
    const isFund =
      d.security_kind === "Mutual Fund" ||
      d.security_kind === "Exchange-Traded Fund" ||
      d.security_kind === "Passive ETF";
    const isCrypto = d.security_kind === "Digital Asset";
    const fundItems = isCrypto
      ? [
          ["Asset Class", "24/7 Spot Digital Asset"],
          ["Annualized Vol", `${d.annualized_volatility_pct.toFixed(1)}%`],
          ["52W High", fmtPrice(d.high_52w)],
          ["52W Low", fmtPrice(d.low_52w)],
          ["60-Day Trend", fmtPct(d.return_60d_pct)],
          ["1-Year Return", fmtPct(d.return_1y_pct)],
        ]
      : isFund
      ? [
          ["Vehicle Structure", d.security_kind],
          ["Fund Sponsor", d.issuer_or_industry],
          ["Dividend / Dist. Yield", f.dividend_yield_pct != null ? `${f.dividend_yield_pct.toFixed(2)}%` : "—"],
          ["Net Assets / Cap", f.market_cap_view || "Institutional Basket"],
          ["Market Beta", f.beta != null ? f.beta.toFixed(2) : "1.00"],
          ["Annualized Vol", `${d.annualized_volatility_pct.toFixed(1)}%`],
          ["Trailing P/E", f.trailing_pe != null ? `${f.trailing_pe.toFixed(1)}x` : "Index Basket"],
          ["1-Year Return", fmtPct(d.return_1y_pct)],
        ]
      : [
          ["Market Cap", f.market_cap_view || "Large Cap"],
          [
            "Trailing / Fwd P/E",
            f.trailing_pe != null || f.forward_pe != null
              ? `${f.trailing_pe != null ? f.trailing_pe.toFixed(1) : "—"}x / ${
                  f.forward_pe != null ? f.forward_pe.toFixed(1) : "—"
                }x`
              : "—",
          ],
          [
            "Implied Fwd EPS Growth",
            d.implied_eps_growth_pct != null ? fmtPct(d.implied_eps_growth_pct) : "—",
          ],
          ["GARP PEG Ratio", d.peg_ratio != null ? `${d.peg_ratio.toFixed(2)}x` : "—"],
          [
            "Gross / Net Margin",
            f.gross_margin_pct != null || f.net_margin_pct != null
              ? `${f.gross_margin_pct != null ? f.gross_margin_pct.toFixed(1) : "—"}% / ${
                  f.net_margin_pct != null ? f.net_margin_pct.toFixed(1) : "—"
                }%`
              : "—",
          ],
          ["Return on Equity (ROE)", f.roe_pct != null ? `${f.roe_pct.toFixed(1)}%` : "—"],
          ["Debt / Equity", f.debt_to_equity_pct != null ? `${f.debt_to_equity_pct.toFixed(1)}%` : "—"],
          [
            "Dividend Yield & Beta",
            `${f.dividend_yield_pct != null ? `${f.dividend_yield_pct.toFixed(2)}%` : "0.00%"} · Beta ${
              f.beta != null ? f.beta.toFixed(2) : "—"
            }`,
          ],
        ];

    $("inv-fundamentals-grid").innerHTML = fundItems
      .map(
        ([label, val]) => `
        <div class="fund-item">
          <span>${escapeHtml(label)}</span>
          <strong>${escapeHtml(val)}</strong>
        </div>
      `
      )
      .join("");

    // Advanced Mode Extra Telemetry Row
    $("inv-adv-metrics-row").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Regime Classification</div><div class="kpi-value" style="font-size:15px">${escapeHtml(
        d.regime_label
      )}</div><div class="kpi-sub">Point-in-time structural state</div></div>
      <div class="kpi-card"><div class="kpi-label">Wilder RSI (14)</div><div class="kpi-value" style="font-size:15px">${d.rsi_14.toFixed(
        1
      )}</div><div class="kpi-sub">${
      d.rsi_14 >= 70 ? "Overbought momentum" : d.rsi_14 <= 34 ? "Oversold setup" : "Balanced momentum"
    }</div></div>
      <div class="kpi-card"><div class="kpi-label">Trend Strength (ADX)</div><div class="kpi-value" style="font-size:15px">${d.adx_14.toFixed(
        1
      )}</div><div class="kpi-sub">${d.adx_14 >= 23 ? "Confirmed directional trend" : "Range / consolidation"}</div></div>
      <div class="kpi-card"><div class="kpi-label">Annualized Volatility</div><div class="kpi-value" style="font-size:15px">${d.annualized_volatility_pct.toFixed(
        1
      )}%</div><div class="kpi-sub">30-session realized sigma</div></div>
      <div class="kpi-card"><div class="kpi-label">Price / Sales (TTM / Fwd)</div><div class="kpi-value" style="font-size:15px">${
        f.price_to_sales != null ? `${f.price_to_sales.toFixed(2)}x` : "—"
      } / ${
      f.forward_price_to_sales != null ? `${f.forward_price_to_sales.toFixed(2)}x` : "—"
    }</div><div class="kpi-sub">Revenue TTM: ${escapeHtml(f.revenue_ttm || "—")}</div></div>
      <div class="kpi-card"><div class="kpi-label">EPS (Trailing / Forward)</div><div class="kpi-value" style="font-size:15px">${
        f.trailing_eps != null ? `$${f.trailing_eps.toFixed(2)}` : "—"
      } &rarr; ${
      f.forward_eps != null ? `$${f.forward_eps.toFixed(2)}` : "—"
    }</div><div class="kpi-sub">Consensus earnings trajectory</div></div>
    `;

    // Bull Case & Key Risks
    $("inv-bull-list").innerHTML = (d.bull_case || [])
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    $("inv-bear-list").innerHTML = (d.bear_risks || [])
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");

    // 6 Pure Mathematical Factor Disciplines Mini-Consensus Strip
    $("inv-guru-sym").textContent = d.symbol;
    const guruWrap = $("inv-guru-mini-grid");
    guruWrap.innerHTML = "";
    for (const g of d.factor_disciplines || []) {
      const bCls =
        g.conviction_score >= 75
          ? "badge-pass"
          : g.conviction_score >= 55
          ? "badge-warn"
          : "badge-fail";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "guru-mini-card";
      btn.innerHTML = `
        <div class="gmc-top">
          <span class="gmc-name">${escapeHtml(g.title)}</span>
          <span class="gmc-score">${g.conviction_score.toFixed(0)}</span>
        </div>
        <span class="gmc-style">${escapeHtml(g.category)}</span>
        <span class="badge ${bCls}">${escapeHtml(g.verdict)}</span>
      `;
      btn.addEventListener("click", async () => {
        state.selectedDisciplineId = g.id;
        await navigateTo("masters");
      });
      guruWrap.appendChild(btn);
    }

    // Live News & Catalyst Sentiment
    const tapeEl = $("inv-news-tape-badge");
    tapeEl.textContent = d.news_sentiment_label;
    tapeEl.className = `badge ${
      d.news_sentiment_label.includes("Positive")
        ? "badge-pass"
        : d.news_sentiment_label.includes("Headwind")
        ? "badge-fail"
        : "badge-warn"
    }`;

    const newsEl = $("inv-news-list");
    if (!d.news_items || d.news_items.length === 0) {
      newsEl.innerHTML = `<div class="empty-cell" style="grid-column:1/-1">No recent breaking headlines for ${escapeHtml(
        d.symbol
      )} — rating is currently driven by price structure and fundamental ratios.</div>`;
    } else {
      newsEl.innerHTML = d.news_items
        .map((n) => {
          const sCls =
            n.sentiment_label === "Bullish Catalyst"
              ? "badge-pass"
              : n.sentiment_label === "Risk / Headwind"
              ? "badge-fail"
              : "";
          return `
            <a class="news-card" href="${escapeHtml(n.url)}" target="_blank" rel="noopener noreferrer">
              <div>
                <div class="news-card-meta">
                  <span><strong>${escapeHtml(n.source)}</strong> · ${escapeHtml(n.published_at || "Recent")}</span>
                  <span class="badge ${sCls}">${escapeHtml(n.sentiment_label)}</span>
                </div>
                <div class="news-card-title mt-8">${escapeHtml(n.title)}</div>
                ${n.summary ? `<div class="news-card-sum mt-8">${escapeHtml(n.summary)}</div>` : ""}
              </div>
              <div style="font-size:11px;color:var(--accent-primary);display:inline-flex;align-items:center;gap:4px">
                <span>Read full article</span>
                <svg class="icon-13"><use href="#ic-external"></use></svg>
              </div>
            </a>
          `;
        })
        .join("");
    }

    // Populate Clean Investor Price Chart
    populateInvestorChart(d);
  }

  function populateInvestorChart(d) {
    const ch = state.charts.investorChart;
    const candleS = state.charts.investorCandleSeries;
    if (!ch || !candleS || !d.candles || d.candles.length === 0) return;

    $("inv-chart-title").textContent = `${d.symbol} — Daily Price Structure & Key Levels`;
    candleS.applyOptions({
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    candleS.setData(
      d.candles.map((c) => ({
        time: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    state.charts.investorSma50.setData(
      (d.sma_50_series || []).map(([time, value]) => ({ time, value }))
    );
    state.charts.investorSma120.setData(
      (d.sma_120_series || []).map(([time, value]) => ({ time, value }))
    );
    state.charts.investorSma50.applyOptions({ visible: state.investorShowTrends });
    state.charts.investorSma120.applyOptions({ visible: state.investorShowTrends });

    for (const pl of state.investorPriceLines) {
      try {
        candleS.removePriceLine(pl);
      } catch (_) {}
    }
    state.investorPriceLines = [
      candleS.createPriceLine({
        price: d.price_zones.resistance_level,
        color: "#7aa7f7",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: "RESISTANCE",
      }),
      candleS.createPriceLine({
        price: d.price_zones.support_level,
        color: posHex(),
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: "SUPPORT",
      }),
      candleS.createPriceLine({
        price: d.price_zones.protective_stop,
        color: negHex(),
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dotted,
        axisLabelVisible: true,
        title: "STOP",
      }),
    ];

    applyInvestorChartRange(state.investorChartRange);
  }

  function applyInvestorChartRange(code) {
    state.investorChartRange = code;
    document
      .querySelectorAll("#inv-chart-range .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.irange === code));

    const ch = state.charts.investorChart;
    const candles = state.investorDossier?.candles;
    if (!ch || !candles || candles.length === 0) return;

    if (code === "ALL") {
      ch.timeScale().fitContent();
      return;
    }
    const lastTs = candles[candles.length - 1].timestamp;
    let days = 366;
    if (code === "1M") days = 31;
    else if (code === "3M") days = 92;
    else if (code === "6M") days = 183;
    const cutoff = lastTs - days * 86400;
    let idx = candles.findIndex((c) => c.timestamp >= cutoff);
    if (idx < 0) idx = 0;
    ch.timeScale().setVisibleLogicalRange({
      from: Math.max(0, idx - 1),
      to: candles.length + 2,
    });
  }

  /* =================== HUB 2: LIVE SEC EDGAR 13F FILINGS & FACTOR DISCIPLINES (/masters) =================== */

  function fmtCompactUsd(val) {
    if (val == null || !Number.isFinite(val)) return "—";
    if (val >= 1e12) return `$${(val / 1e12).toFixed(2)}T`;
    if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
    if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
    if (val >= 1e3) return `$${(val / 1e3).toFixed(0)}K`;
    return `$${val.toFixed(0)}`;
  }

  async function discoverLiveInstitutions(query = "") {
    const pillsEl = $("inst-13f-pills");
    const labelEl = $("inst-13f-list-label");
    if (pillsEl && query) {
      pillsEl.innerHTML = `<span class="card-subtitle">Searching live SEC EDGAR 13F-HR filings for "${escapeHtml(
        query
      )}"...</span>`;
    }
    try {
      const resp = await fetch(
        `${LIVE_INTEL_URL}?action=discover_institutions&q=${encodeURIComponent(query)}`
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      state.discoveredInstitutions = Array.isArray(json.institutions) ? json.institutions : [];
      if (labelEl) {
        labelEl.textContent = query
          ? `LIVE SEC EDGAR 13F SEARCH RESULTS FOR "${query.toUpperCase()}"`
          : "RECENT LIVE SEC 13F-HR FILERS & PINNED INSTITUTIONS";
      }
      renderInstitutionPills();

      if (state.discoveredInstitutions.length > 0) {
        const firstCik = query
          ? state.discoveredInstitutions[0].cik
          : state.selectedInstitutionCik ||
            state.trackedInstitutions[0]?.cik ||
            state.discoveredInstitutions[0].cik;
        if (!state.active13fReport || state.active13fReport.cik !== firstCik) {
          await loadLiveInstitution13F(firstCik);
        }
      }
    } catch (err) {
      if (pillsEl) {
        pillsEl.innerHTML = `<span class="card-subtitle">SEC EDGAR search error: ${escapeHtml(
          err.message || err
        )}</span>`;
      }
    }
  }

  function renderInstitutionPills() {
    const pillsEl = $("inst-13f-pills");
    if (!pillsEl) return;

    const merged = [];
    const seen = new Set();
    for (const pinned of state.trackedInstitutions) {
      if (!seen.has(pinned.cik)) {
        seen.add(pinned.cik);
        merged.push({ ...pinned, isPinned: true });
      }
    }
    for (const disc of state.discoveredInstitutions) {
      if (!seen.has(disc.cik)) {
        seen.add(disc.cik);
        merged.push({
          cik: disc.cik,
          name: disc.name,
          latest_filing_date: disc.latest_filing_date,
          isPinned: false,
        });
      }
    }

    if (merged.length === 0) {
      pillsEl.innerHTML = `<span class="card-subtitle">No SEC Form 13F-HR filers matched that query. Try another institution name or 10-digit SEC CIK.</span>`;
      return;
    }

    pillsEl.innerHTML = "";
    for (const item of merged.slice(0, 14)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `inst-13f-pill ${item.cik === state.selectedInstitutionCik ? "active" : ""}`;
      btn.innerHTML = `
        ${item.isPinned ? `<svg class="icon-13"><use href="#ic-pin"></use></svg>` : ""}
        <span>${escapeHtml(item.name)}</span>
        <small>${escapeHtml(item.latest_filing_date || `CIK ${item.cik}`)}</small>
      `;
      btn.addEventListener("click", () => loadLiveInstitution13F(item.cik));
      pillsEl.appendChild(btn);
    }
  }

  async function loadLiveInstitution13F(cik) {
    if (!cik) return;
    state.selectedInstitutionCik = cik;
    state.loading13f = true;
    renderInstitutionPills();

    const tbody = $("inst-13f-tbody");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">Downloading &amp; aggregating latest SEC EDGAR Form 13F-HR XML for CIK ${escapeHtml(
        cik
      )}...</td></tr>`;
    }

    try {
      const resp = await fetch(
        `${LIVE_INTEL_URL}?action=institution_13f&cik=${encodeURIComponent(cik)}`
      );
      const data = await resp.json();
      if (!resp.ok || data.error) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      state.active13fReport = data;

      // Register live 13F holdings in instrumentMap so search & badges know their live names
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

      renderActive13fFiling(data);
      renderDynamicPortfolioPresets();
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">SEC 13F load error: ${escapeHtml(
          err.message || err
        )}</td></tr>`;
      }
    } finally {
      state.loading13f = false;
    }
  }

  function renderActive13fFiling(rep) {
    if (!rep) return;
    $("inst-13f-meta-kicker").textContent = `SEC CIK ${rep.cik} · FORM ${rep.form_type} · ACCESSION ${rep.accession_number}`;
    $("inst-13f-name").textContent = rep.institution_name;
    $("inst-13f-submeta").textContent = `Filing Date: ${rep.filing_date} · Report Period: ${
      rep.report_period || "Latest Quarter"
    } · Total 13F Equity Value: ${fmtCompactUsd(rep.total_reported_value_usd)} across ${
      rep.total_positions_count
    } reported positions`;

    const secLink = $("link-sec-filing");
    if (secLink && rep.sec_filing_url) {
      secLink.href = rep.sec_filing_url;
    }

    const isPinned = state.trackedInstitutions.some((x) => x.cik === rep.cik);
    if ($("pin-inst-label")) {
      $("pin-inst-label").textContent = isPinned ? "Pinned Institution" : "Pin Institution";
    }

    const fp = rep.empirical_factor_profile || {};
    const holdings = rep.holdings || [];
    const activeSymNorm = normalizeCnbcEquitySymbol(state.symbol);
    const heldMatch = holdings.find(
      (h) => normalizeCnbcEquitySymbol(h.symbol) === activeSymNorm || h.symbol === state.symbol
    );

    const fpEl = $("inst-13f-fingerprint");
    if (fpEl) {
      fpEl.innerHTML = `
        <div class="fp-stat"><span>13F Reported Value</span><strong>${fmtCompactUsd(
          rep.total_reported_value_usd
        )}</strong></div>
        <div class="fp-stat"><span>Weighted ROE</span><strong>${
          fp.weighted_roe_pct != null ? `${fp.weighted_roe_pct.toFixed(1)}%` : "—"
        }</strong></div>
        <div class="fp-stat"><span>Weighted Fwd P/E</span><strong>${
          fp.weighted_forward_pe != null ? `${fp.weighted_forward_pe.toFixed(1)}x` : "—"
        }</strong></div>
        <div class="fp-stat"><span>Weighted Gross / Net Mgn</span><strong>${
          fp.weighted_gross_margin_pct != null ? `${fp.weighted_gross_margin_pct.toFixed(1)}%` : "—"
        } / ${
        fp.weighted_net_margin_pct != null ? `${fp.weighted_net_margin_pct.toFixed(1)}%` : "—"
      }</strong></div>
        <div class="fp-stat"><span>Weighted Beta</span><strong>${
          fp.weighted_beta != null ? fp.weighted_beta.toFixed(2) : "—"
        }</strong></div>
        <div class="fp-stat"><span>Active Ticker (${escapeHtml(state.symbol || "—")})</span><strong class="${
        heldMatch ? "positive" : ""
      }">${
        heldMatch ? `Top-10 Holding (${heldMatch.weight_pct.toFixed(1)}%)` : "Not in Top 10"
      }</strong></div>
      `;
    }

    const tbody = $("inst-13f-tbody");
    if (!tbody) return;
    if (holdings.length === 0) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">No common equity positions found in this Form 13F-HR XML table.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    for (const h of holdings) {
      const chgCls = (h.day_change_pct || 0) >= 0 ? "positive" : "negative";
      const tradeable = /^[A-Z.\-]{1,6}$/.test(h.symbol);
      const tr = document.createElement("tr");
      tr.title = tradeable ? `Click to open live Ticker Dossier for ${h.symbol}` : h.name;
      tr.innerHTML = `
        <td class="mono-val" style="font-weight:700">${escapeHtml(h.symbol)}</td>
        <td style="font-weight:500">${escapeHtml(h.name)}</td>
        <td class="mono-val" style="font-size:11px;color:var(--text-muted)">${escapeHtml(
          h.cusip || "—"
        )}</td>
        <td class="num-col" style="font-weight:600">${h.weight_pct.toFixed(2)}%</td>
        <td class="num-col">${fmtCompactUsd(h.reported_value_usd)}</td>
        <td class="num-col">${Number(h.shares || 0).toLocaleString("en-US")}</td>
        <td class="num-col">${h.live_price != null ? fmtPrice(h.live_price) : "—"}</td>
        <td class="num-col ${chgCls}">${
        h.day_change_pct != null ? fmtPct(h.day_change_pct) : "—"
      }</td>
        <td class="num-col">${h.forward_pe != null ? `${h.forward_pe.toFixed(1)}x` : "—"}</td>
        <td class="num-col">${h.roe_pct != null ? `${h.roe_pct.toFixed(1)}%` : "—"}</td>
      `;
      if (tradeable) {
        tr.addEventListener("click", async () => {
          await navigateTo("investor", { symbol: h.symbol });
        });
      }
      tbody.appendChild(tr);
    }
  }

  async function togglePinActiveInstitution() {
    const rep = state.active13fReport;
    if (!rep) return;
    const exists = state.trackedInstitutions.find((x) => x.cik === rep.cik);
    if (exists) {
      state.trackedInstitutions = state.trackedInstitutions.filter((x) => x.cik !== rep.cik);
      if (state.sb && state.user) {
        await state.sb
          .from("user_tracked_institutions")
          .delete()
          .eq("user_id", state.user.id)
          .eq("cik", rep.cik);
      }
      showToast(`Unpinned ${rep.institution_name}`);
    } else {
      const entry = {
        cik: rep.cik,
        name: rep.institution_name,
        latest_filing_date: rep.filing_date,
      };
      state.trackedInstitutions.unshift(entry);
      if (state.sb && state.user) {
        await state.sb.from("user_tracked_institutions").upsert(
          {
            user_id: state.user.id,
            cik: rep.cik,
            institution_name: rep.institution_name,
            notes: `Form ${rep.form_type} (${rep.filing_date})`,
          },
          { onConflict: "user_id,cik" }
        );
      }
      showToast(
        state.user
          ? `Pinned ${rep.institution_name} to Supabase Postgres`
          : `Pinned ${rep.institution_name} locally`
      );
    }
    localStorage.setItem("oxide_tracked_13f_v4", JSON.stringify(state.trackedInstitutions));
    renderInstitutionPills();
    renderActive13fFiling(rep);
  }

  function getLiveDisciplineScreenerMatches(disciplineId) {
    const rows = state.screenerReport?.rows || [];
    if (rows.length === 0) return [];
    const copy = [...rows];
    if (disciplineId === "low_vol_diversification") {
      return copy
        .filter((r) => r.universe !== "Crypto Spot")
        .sort((a, b) => a.annualized_volatility_pct - b.annualized_volatility_pct)
        .slice(0, 6);
    }
    if (disciplineId === "macro_trend_acceleration") {
      return copy.sort((a, b) => b.return_60d_pct - a.return_60d_pct).slice(0, 6);
    }
    if (disciplineId === "roc_inflection") {
      return copy
        .sort(
          (a, b) =>
            b.return_20d_pct - a.return_20d_pct + (b.is_squeeze ? 8 : 0) - (a.is_squeeze ? 8 : 0)
        )
        .slice(0, 6);
    }
    if (disciplineId === "garp_valuation") {
      return copy
        .filter((r) => r.rsi_14 < 73 && r.universe !== "Crypto Spot")
        .sort((a, b) => b.composite_alpha_score - a.composite_alpha_score)
        .slice(0, 6);
    }
    return copy
      .filter((r) => r.universe !== "Crypto Spot")
      .sort(
        (a, b) =>
          b.composite_alpha_score -
          b.annualized_volatility_pct * 0.25 -
          (a.composite_alpha_score - a.annualized_volatility_pct * 0.25)
      )
      .slice(0, 6);
  }

  function renderMastersCouncilUI() {
    const council = state.investorDossier?.factor_disciplines || [];
    if (council.length === 0) return;

    $("masters-active-sym").textContent = state.symbol;
    const cardsWrap = $("masters-selector-cards");
    cardsWrap.innerHTML = "";

    const activeDisc = council.find((m) => m.id === state.selectedDisciplineId) || council[0];
    state.selectedDisciplineId = activeDisc.id;

    for (const m of council) {
      const isAct = m.id === activeDisc.id;
      const bCls =
        m.conviction_score >= 75
          ? "badge-pass"
          : m.conviction_score >= 55
          ? "badge-warn"
          : "badge-fail";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `master-tab-card ${isAct ? "active" : ""}`;
      btn.innerHTML = `
        <span class="mtc-name">${escapeHtml(m.title)}</span>
        <span class="mtc-firm">${escapeHtml(m.category)}</span>
        <div class="mtc-bottom">
          <span class="badge ${bCls}">${escapeHtml(m.verdict)}</span>
          <strong class="mono-val">${m.conviction_score.toFixed(0)}/100</strong>
        </div>
      `;
      btn.addEventListener("click", () => {
        state.selectedDisciplineId = m.id;
        renderMastersCouncilUI();
      });
      cardsWrap.appendChild(btn);
    }

    // Populate Left Quantitative Discipline Checklist
    $("ms-firm-kicker").textContent = activeDisc.category.toUpperCase();
    $("ms-title").textContent = `${activeDisc.title} — Evaluation on ${state.symbol}`;
    $("ms-philosophy").textContent = activeDisc.methodology;
    $("ms-score").textContent = `${activeDisc.conviction_score.toFixed(0)} / 100`;
    $("ms-verdict").textContent = activeDisc.verdict;
    $("ms-commentary").textContent = activeDisc.commentary;

    $("ms-checks-list").innerHTML = (activeDisc.checks || [])
      .map(
        (chk) => `
        <div class="ms-check-row">
          <div class="ms-check-left">
            <span class="check-icon-pill ${chk.passed ? "pass" : "fail"}">
              <svg class="icon-13"><use href="${chk.passed ? "#ic-check" : "#ic-close"}"></use></svg>
            </span>
            <span>${escapeHtml(chk.label)}</span>
          </div>
          <span class="mono-val" style="font-size:11.5px;color:var(--text-secondary)">${escapeHtml(
            chk.detail
          )}</span>
        </div>
      `
      )
      .join("");

    // Populate Right Live Screened Universe Matches (zero hardcoded picks)
    $("ms-picks-title").textContent = `Live Screened Matches — ${activeDisc.title}`;
    const picksTbody = $("ms-picks-tbody");
    const liveMatches = getLiveDisciplineScreenerMatches(activeDisc.id);
    if (liveMatches.length === 0) {
      picksTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Scanning live market universe for top factor matches...</td></tr>`;
    } else {
      picksTbody.innerHTML = "";
      for (const r of liveMatches) {
        const sig = plainSignalLabel(r);
        const cls60 = r.return_60d_pct >= 0 ? "positive" : "negative";
        const tr = document.createElement("tr");
        tr.title = `Click to open ${r.symbol} live Ticker Dossier`;
        tr.innerHTML = `
          <td class="mono-val" style="font-weight:700">${escapeHtml(r.symbol)}</td>
          <td style="font-weight:500">${escapeHtml(r.name)}</td>
          <td class="num-col">${fmtPrice(r.last_price)}</td>
          <td class="num-col ${cls60}">${fmtPct(r.return_60d_pct)}</td>
          <td><span class="badge ${sig.cls}">${escapeHtml(sig.text)}</span></td>
        `;
        tr.addEventListener("click", async () => {
          await navigateTo("investor", { symbol: r.symbol });
        });
        picksTbody.appendChild(tr);
      }
    }

    $("btn-ms-load-portfolio").onclick = async () => {
      const syms = liveMatches.map((m) => m.symbol).slice(0, 6);
      if (syms.length < 2) return;
      state.portfolioSymbols = syms;
      renderPortfolioBasketTags();
      document
        .querySelectorAll("#portfolio-presets .preset-chip")
        .forEach((c) => c.classList.remove("active"));
      if (state.experienceMode === "investor") {
        await setExperienceMode("advanced", {
          navigateIfHidden: false,
          toast: `Loaded live ${activeDisc.title} matches into Portfolio Studio`,
        });
      } else {
        showToast(`Loaded live ${activeDisc.title} matches into Portfolio Studio`);
      }
      await navigateTo("portfolio");
      await runPortfolioEngine();
    };
  }

  async function runPortfolioMastersAudit() {
    if (!state.portfolioSymbols || state.portfolioSymbols.length === 0) return;
    $("masters-basket-label").textContent = state.portfolioSymbols.join(", ");
    const vol = state.portfolioReport?.metrics?.annualized_volatility_pct ?? 16.5;
    const sharpe = state.portfolioReport?.metrics?.sharpe_ratio ?? 0.95;
    const divBenefit = state.portfolioReport?.diversification_benefit_pct ?? 14.0;

    let verdicts = [];
    try {
      if (state.runtimeMode === "server") {
        const resp = await fetch(`${ASSET_PREFIX}api/disciplines/portfolio`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbols: state.portfolioSymbols,
            portfolio_vol_pct: vol,
            portfolio_sharpe: sharpe,
            diversification_benefit_pct: divBenefit,
          }),
        });
        verdicts = await resp.json();
      } else {
        verdicts = JSON.parse(
          state.wasm.wasm_evaluate_portfolio_disciplines_json(
            JSON.stringify({
              symbols: state.portfolioSymbols,
              portfolio_vol_pct: vol,
              portfolio_sharpe: sharpe,
              diversification_benefit_pct: divBenefit,
            })
          )
        );
      }
      state.portfolioDisciplineVerdicts = verdicts;
      $("masters-portfolio-verdicts").innerHTML = verdicts
        .map((v) => {
          const bCls =
            v.alignment_score >= 75
              ? "badge-pass"
              : v.alignment_score >= 55
              ? "badge-warn"
              : "badge-fail";
          return `
            <div class="pc-verdict-card">
              <div class="pc-head">
                <strong>${escapeHtml(v.title)}</strong>
                <span class="badge ${bCls}">${v.alignment_score.toFixed(0)} · ${escapeHtml(
            v.verdict
          )}</span>
              </div>
              <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(v.category)}</div>
              <div class="pc-feedback">${escapeHtml(v.feedback)}</div>
            </div>
          `;
        })
        .join("");
    } catch (_) {}
  }

  /* =================== HUB 3: LIVE DISCOVERED MARKET IDEAS (/ideas) =================== */

  function plainSignalLabel(row) {
    if (row.signal_badge === "ENTRY_SIGNAL" || row.signal_badge === "TREND_LEADER") {
      return { text: "Strong Uptrend", cls: "badge-pass" };
    }
    if (row.signal_badge === "SQUEEZE_COIL") {
      return { text: "Breakout Coil", cls: "badge-warn" };
    }
    if (row.signal_badge === "OVERSOLD_SETUP") {
      return { text: "Oversold Value", cls: "badge-warn" };
    }
    return row.return_60d_pct >= 0
      ? { text: "Steady Compounder", cls: "badge-pass" }
      : { text: "Consolidating", cls: "" };
  }

  function renderIdeaCardsInto(containerId, rows) {
    const wrap = $(containerId);
    if (!wrap) return;
    if (!rows || rows.length === 0) {
      wrap.innerHTML = `<div class="empty-cell">Scanning live market feeds...</div>`;
      return;
    }
    wrap.innerHTML = "";
    for (const r of rows) {
      const sig = plainSignalLabel(r);
      const cls60 = r.return_60d_pct >= 0 ? "positive" : "negative";
      const card = document.createElement("div");
      card.className = "idea-item-card";
      card.innerHTML = `
        <div>
          <div class="idea-sym">${escapeHtml(r.symbol)}</div>
          <div class="idea-name">${escapeHtml(r.name)}</div>
          <div class="idea-sub">${escapeHtml(r.universe)} · Vol ${r.annualized_volatility_pct.toFixed(
        1
      )}%</div>
        </div>
        <div class="idea-right">
          <div class="mono-val" style="font-weight:600">${fmtPrice(r.last_price)}</div>
          <div class="mono-val ${cls60}" style="font-size:11.5px">60D ${fmtPct(r.return_60d_pct)}</div>
          <div class="mt-8"><span class="badge ${sig.cls}">${escapeHtml(sig.text)}</span></div>
        </div>
      `;
      card.addEventListener("click", async () => {
        await navigateTo("investor", { symbol: r.symbol });
      });
      wrap.appendChild(card);
    }
  }

  function renderMarketIdeasUI() {
    const rows = state.screenerReport?.rows || [];
    const stocks = rows
      .filter(
        (r) =>
          r.universe !== "Mutual Funds" &&
          r.universe !== "Passive ETFs" &&
          r.universe !== "Crypto Spot"
      )
      .slice(0, 7);
    const funds = rows.filter((r) => r.universe === "Mutual Funds").slice(0, 7);
    const etfs = rows
      .filter((r) => r.universe === "Passive ETFs" || r.universe === "Crypto Spot")
      .slice(0, 7);

    renderIdeaCardsInto("ideas-stocks-list", stocks);
    renderIdeaCardsInto("ideas-funds-list", funds);
    renderIdeaCardsInto("ideas-etfs-list", etfs);
  }

  /* =================== PURE QUANT EXTRA ANALYTICS: FRICTION & PNL HISTOGRAM =================== */

  function renderQuantFrictionAndDistribution(res) {
    const panel = $("quant-friction-panel");
    const strip = $("quant-expectancy-strip");
    if (!panel || !res) return;

    const m = res.metrics;
    const trades = res.trades || [];
    const initCap = Math.max(100, Number($("param-capital").value) || 10000);

    const totalFeesUsd = trades.reduce((acc, t) => acc + (t.fees_paid || 0), 0);
    const totalImpactUsd = trades.reduce(
      (acc, t) => acc + ((t.notional || 0) * ((t.slippage_impact_bps || 0) * 2)) / 10000,
      0
    );
    const netPnlUsd = m.final_equity - initCap;
    const grossPnlUsd = netPnlUsd + totalFeesUsd + totalImpactUsd;
    const grossRetPct = (grossPnlUsd / initCap) * 100;
    const feeDragPct = (totalFeesUsd / initCap) * 100;
    const impactDragPct = (totalImpactUsd / initCap) * 100;
    const totalNotionalTurned = trades.reduce((acc, t) => acc + (t.notional || 0) * 2, 0);
    const breakEvenExtraBps =
      totalNotionalTurned > 0 && netPnlUsd > 0
        ? (netPnlUsd / totalNotionalTurned) * 10000
        : 0;

    const maxAbs = Math.max(1, Math.abs(grossRetPct), Math.abs(m.total_return_pct), feeDragPct + impactDragPct);

    panel.innerHTML = `
      <div class="friction-bar-row">
        <div class="friction-bar-head">
          <span>Pre-Friction Gross Alpha</span>
          <strong class="mono-val ${grossRetPct >= 0 ? "positive" : "negative"}">${fmtPct(
      grossRetPct
    )} (${fmtUsd(grossPnlUsd, 0)})</strong>
        </div>
        <div class="friction-track"><div class="friction-fill" style="width:${Math.min(
          100,
          (Math.abs(grossRetPct) / maxAbs) * 100
        ).toFixed(1)}%;background:var(--accent-primary)"></div></div>
      </div>

      <div class="friction-bar-row">
        <div class="friction-bar-head">
          <span>Brokerage Commission Drag</span>
          <strong class="mono-val negative">-${feeDragPct.toFixed(2)}% (${fmtUsd(totalFeesUsd, 2)})</strong>
        </div>
        <div class="friction-track"><div class="friction-fill" style="width:${Math.min(
          100,
          (feeDragPct / maxAbs) * 100
        ).toFixed(1)}%;background:var(--warn-color)"></div></div>
      </div>

      <div class="friction-bar-row">
        <div class="friction-bar-head">
          <span>Spread + Sqrt(Volume) Slippage Impact (avg ${m.avg_impact_bps.toFixed(1)} bps/side)</span>
          <strong class="mono-val negative">-${impactDragPct.toFixed(2)}% (${fmtUsd(
      totalImpactUsd,
      2
    )})</strong>
        </div>
        <div class="friction-track"><div class="friction-fill" style="width:${Math.min(
          100,
          (impactDragPct / maxAbs) * 100
        ).toFixed(1)}%;background:var(--neg-color)"></div></div>
      </div>

      <div class="friction-bar-row">
        <div class="friction-bar-head">
          <span>Realized Net T+1 Return</span>
          <strong class="mono-val ${m.total_return_pct >= 0 ? "positive" : "negative"}">${fmtPct(
      m.total_return_pct
    )} (${fmtUsd(netPnlUsd, 0)})</strong>
        </div>
        <div class="friction-track"><div class="friction-fill" style="width:${Math.min(
          100,
          (Math.abs(m.total_return_pct) / maxAbs) * 100
        ).toFixed(1)}%;background:${m.total_return_pct >= 0 ? posHex() : negHex()}"></div></div>
      </div>

      <div class="info-callout mt-8" style="font-size:11.5px">
        Turnover: <strong>${(totalNotionalTurned / initCap).toFixed(
          1
        )}x capital</strong> across ${trades.length} round-trips · Break-even extra friction headroom: <strong>${
      netPnlUsd > 0 ? `+${breakEvenExtraBps.toFixed(1)} bps/side` : "0.0 bps"
    }</strong>.
      </div>
    `;

    // Expectancy & Streak Stats + Return Distribution Canvas
    const wins = trades.filter((t) => t.return_pct >= 0);
    const losses = trades.filter((t) => t.return_pct < 0);
    const avgWin = wins.length ? wins.reduce((a, t) => a + t.return_pct, 0) / wins.length : 0;
    const avgLoss = losses.length ? losses.reduce((a, t) => a + t.return_pct, 0) / losses.length : 0;
    const expectancyPct = trades.length
      ? trades.reduce((a, t) => a + t.return_pct, 0) / trades.length
      : 0;
    let maxWinStreak = 0;
    let maxLossStreak = 0;
    let curW = 0;
    let curL = 0;
    for (const t of trades) {
      if (t.return_pct >= 0) {
        curW += 1;
        curL = 0;
        if (curW > maxWinStreak) maxWinStreak = curW;
      } else {
        curL += 1;
        curW = 0;
        if (curL > maxLossStreak) maxLossStreak = curL;
      }
    }

    if (strip) {
      strip.innerHTML = `
        <div class="exp-stat"><span>Expectancy / Trade</span><strong class="${
          expectancyPct >= 0 ? "positive" : "negative"
        }">${fmtPct(expectancyPct)}</strong></div>
        <div class="exp-stat"><span>Avg Win / Loss</span><strong>+${avgWin.toFixed(
          1
        )}% / ${avgLoss.toFixed(1)}%</strong></div>
        <div class="exp-stat"><span>Payoff Ratio</span><strong>${
          Math.abs(avgLoss) > 0.01 ? (avgWin / Math.abs(avgLoss)).toFixed(2) : "—"
        }x</strong></div>
        <div class="exp-stat"><span>Max Streaks</span><strong>${maxWinStreak}W / ${maxLossStreak}L</strong></div>
      `;
    }

    drawTradeDistributionCanvas(trades);
  }

  function drawTradeDistributionCanvas(trades) {
    const canvas = $("canvas-pnl-dist");
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    if (!trades || trades.length === 0) {
      ctx.fillStyle = state.theme === "light" ? "#6b7280" : "#8b95a5";
      ctx.font = "12px 'IBM Plex Mono', monospace";
      ctx.fillText("No closed trades in sample window.", 20, h / 2);
      return;
    }

    const bins = [
      { label: "<-8%", min: -999, max: -8, count: 0, pos: false },
      { label: "-8..-4%", min: -8, max: -4, count: 0, pos: false },
      { label: "-4..-1%", min: -4, max: -1, count: 0, pos: false },
      { label: "-1..0%", min: -1, max: 0, count: 0, pos: false },
      { label: "0..+2%", min: 0, max: 2, count: 0, pos: true },
      { label: "+2..+5%", min: 2, max: 5, count: 0, pos: true },
      { label: "+5..+10%", min: 5, max: 10, count: 0, pos: true },
      { label: ">+10%", min: 10, max: 999, count: 0, pos: true },
    ];

    for (const t of trades) {
      const r = t.return_pct;
      const b = bins.find((x) => r >= x.min && r < x.max) || bins[bins.length - 1];
      b.count += 1;
    }

    const maxCount = Math.max(1, ...bins.map((b) => b.count));
    const pad = { l: 18, r: 18, t: 22, b: 28 };
    const plotW = w - pad.l - pad.r;
    const plotH = h - pad.t - pad.b;
    const slotW = plotW / bins.length;

    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.textAlign = "center";

    bins.forEach((b, idx) => {
      const barH = (b.count / maxCount) * plotH;
      const x = pad.l + idx * slotW + slotW * 0.14;
      const bw = slotW * 0.72;
      const y = pad.t + plotH - barH;

      ctx.fillStyle = b.pos ? posAlpha(0.75) : negAlpha(0.75);
      ctx.fillRect(x, y, bw, Math.max(2, barH));

      if (b.count > 0) {
        ctx.fillStyle = state.theme === "light" ? "#111827" : "#eef1f6";
        ctx.fillText(String(b.count), x + bw / 2, y - 5);
      }
      ctx.fillStyle = state.theme === "light" ? "#6b7280" : "#8b95a5";
      ctx.fillText(b.label, x + bw / 2, h - 8);
    });
  }

  /* =================== SUPABASE AUTH & CLOUD PERSISTENCE =================== */

  function inspectAuthCallbackParams() {
    const rawHash = (window.location.hash || "").replace(/^#/, "");
    const hashParams = new URLSearchParams(rawHash);
    const searchParams = new URLSearchParams(window.location.search || "");

    const errDesc =
      hashParams.get("error_description") || searchParams.get("error_description");
    const errCode = hashParams.get("error_code") || searchParams.get("error_code") || "";

    if (errDesc || hashParams.get("error") || searchParams.get("error")) {
      const cleanPath = `${APP_BASE}/auth`;
      window.history.replaceState(null, "", cleanPath);
      const friendly =
        errCode === "otp_expired"
          ? "That email link was already used or expired. If you already clicked it once, your email is confirmed — sign in with your password below."
          : `${errDesc || "Email confirmation error"}. Try signing in with your password or request a one-time code.`;
      state.authUrlNotice = { message: friendly, kind: "info" };
      return { forceRoute: "auth", hasTokenCallback: false, tokenHash: null, tokenType: null };
    }

    const hasAccessToken = hashParams.has("access_token") || rawHash.includes("access_token=");
    const code = searchParams.get("code");
    const tokenHash = searchParams.get("token_hash");
    const tokenType = searchParams.get("type");

    if (hasAccessToken || code || (tokenHash && tokenType)) {
      return {
        forceRoute: "workspace",
        hasTokenCallback: true,
        tokenHash,
        tokenType,
      };
    }

    return { forceRoute: null, hasTokenCallback: false, tokenHash: null, tokenType: null };
  }

  function initSupabaseClient() {
    if (!window.supabase || typeof window.supabase.createClient !== "function") return;
    state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });

    state.sb.auth.onAuthStateChange(async (event, session) => {
      const prevUserId = state.user?.id || null;
      state.user = session?.user || null;
      if (state.user) {
        state.pendingSignup = null;
        if ($("auth-signup-confirm-actions")) $("auth-signup-confirm-actions").hidden = true;
      }
      renderAuthChrome();
      renderAuthPageUI();
      if (state.user && state.user.id !== prevUserId) {
        if ((window.location.hash || "").includes("access_token=")) {
          window.history.replaceState(null, "", `${APP_BASE}/workspace`);
        }
        await syncFromSupabaseCloud();
        if (event === "SIGNED_IN" && state.activeRoute === "auth") {
          showToast(`Signed in as ${state.user.email}`);
          await navigateTo("workspace");
        }
      } else if (!state.user && prevUserId) {
        renderWorkspaceLibraryUI();
      }
    });
  }

  function renderAuthChrome() {
    const syncPill = $("nav-sync-pill");
    const authLabel = $("header-auth-label");
    const wsBanner = $("workspace-sync-banner");
    const wsGotoAuth = $("btn-ws-goto-auth");
    const wsSignout = $("btn-ws-signout");

    if (state.user) {
      const shortName = (state.user.email || "Account").split("@")[0];
      authLabel.textContent = shortName;
      syncPill.textContent = "CLOUD";
      syncPill.classList.add("pass");
      if (wsGotoAuth) wsGotoAuth.hidden = true;
      if (wsSignout) wsSignout.hidden = false;
      if (wsBanner) {
        wsBanner.innerHTML = `Connected to Supabase Postgres as <strong>${escapeHtml(
          state.user.email
        )}</strong> — Row-Level Security active (<code>(select auth.uid()) = user_id</code>). Hub preferences, watchlists, portfolios, strategy snapshots, and paper broker state sync across devices.`;
      }
    } else {
      authLabel.textContent = "Sign In";
      syncPill.textContent = "LOCAL";
      syncPill.classList.remove("pass");
      if (wsGotoAuth) wsGotoAuth.hidden = false;
      if (wsSignout) wsSignout.hidden = true;
      if (wsBanner) {
        wsBanner.innerHTML = `Guest Mode active — preferences, watchlists, and saved portfolios are stored locally in this browser. Sign in on <code>/auth</code> to persist and sync across devices via Supabase Postgres with Row-Level Security.`;
      }
    }
  }

  function renderAuthPageUI() {
    const signedInPanel = $("auth-signed-in-panel");
    const formsPanel = $("auth-forms-panel");
    if (!signedInPanel || !formsPanel) return;

    if (state.user) {
      signedInPanel.hidden = false;
      formsPanel.hidden = true;
      $("auth-user-email").textContent = state.user.email || "Authenticated User";
      $("auth-user-id").textContent = state.user.id;
    } else {
      signedInPanel.hidden = true;
      formsPanel.hidden = false;
    }
  }

  function setAuthFeedback(msg, kind = "info") {
    const el = $("auth-feedback-msg");
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.textContent = msg;
    el.className = `auth-status-msg ${kind === "error" ? "err" : kind === "ok" ? "ok" : ""}`;
  }

  async function syncFromSupabaseCloud() {
    if (!state.sb || !state.user) return;
    try {
      const [prefRes, wlRes, stratRes, portRes, brokerRes, trackedRes] = await Promise.all([
        state.sb.from("user_preferences").select("*").maybeSingle(),
        state.sb.from("user_watchlists").select("*").order("created_at", { ascending: false }),
        state.sb.from("saved_strategies").select("*").order("created_at", { ascending: false }),
        state.sb.from("saved_portfolios").select("*").order("created_at", { ascending: false }),
        state.sb.from("paper_broker_accounts").select("*").maybeSingle(),
        state.sb
          .from("user_tracked_institutions")
          .select("*")
          .order("created_at", { ascending: false }),
      ]);

      if (prefRes.data) {
        const p = prefRes.data;
        $("pref-display-name").value = p.display_name || "";
        $("pref-default-symbol").value = p.default_symbol || state.symbol || "";
        $("pref-capital").value = Number(p.initial_capital || 10000);
        $("pref-risk-pct").value = Number(p.risk_per_trade_pct || 2.0);
        $("pref-fee-bps").value = Number(p.commission_bps || 4);
        $("pref-sizing-mode").value = p.position_sizing_mode || "atr_risk_parity";

        if (p.ui_layout && p.ui_layout.experienceMode) {
          await setExperienceMode(p.ui_layout.experienceMode, { navigateIfHidden: false });
        }

        $("param-capital").value = String(Number(p.initial_capital || 10000));
        $("param-risk-pct").value = String(Number(p.risk_per_trade_pct || 2.0));
        $("param-fee-bps").value = String(Number(p.commission_bps || 4));
        setPositionSizingMode(p.position_sizing_mode || "atr_risk_parity", false);
        if (p.theme) applyTheme(p.theme);
        syncSliderLabels();
      }

      if (Array.isArray(wlRes.data) && wlRes.data.length > 0) {
        state.savedWatchlists = wlRes.data;
        const activeWl = wlRes.data.find((w) => w.is_active) || wlRes.data[0];
        if (activeWl && Array.isArray(activeWl.symbols) && activeWl.symbols.length > 0) {
          state.watchlist = activeWl.symbols;
          state.activeWatchlistName = activeWl.name.toUpperCase();
          renderWatchlistBar();
        }
      }

      if (Array.isArray(stratRes.data)) state.savedStrategies = stratRes.data;
      if (Array.isArray(portRes.data)) state.savedPortfolios = portRes.data;
      if (Array.isArray(trackedRes.data) && trackedRes.data.length > 0) {
        state.trackedInstitutions = trackedRes.data.map((r) => ({
          cik: r.cik,
          name: r.institution_name,
          latest_filing_date: r.notes || "",
        }));
        localStorage.setItem("oxide_tracked_13f_v4", JSON.stringify(state.trackedInstitutions));
        renderInstitutionPills();
      }

      if (brokerRes.data) {
        const b = brokerRes.data;
        await sendLiveControl({
          action: "restore_cloud",
          cloud_cash: Number(b.cash),
          cloud_open_position: b.open_position || null,
          cloud_trades: Array.isArray(b.trade_history) ? b.trade_history : [],
        });
      }

      renderWorkspaceLibraryUI();
      showToast("Synced workspace from Supabase Cloud");
    } catch (_) {}
  }

  async function savePreferencesToCloudOrLocal() {
    const chosenMode = $("pref-exp-mode")?.value || state.experienceMode;
    await setExperienceMode(chosenMode, { navigateIfHidden: false });

    const payload = {
      display_name: $("pref-display-name").value.trim(),
      theme: state.theme,
      colorblind_safe: state.colorblindSafe,
      default_symbol: ($("pref-default-symbol").value.trim() || state.symbol || "").toUpperCase(),
      default_timeframe: state.timeframe,
      default_strategy: state.strategyId,
      initial_capital: Number($("pref-capital").value) || 10000,
      risk_per_trade_pct: Number($("pref-risk-pct").value) || 2.0,
      commission_bps: Number($("pref-fee-bps").value) || 4,
      position_sizing_mode: $("pref-sizing-mode").value || "atr_risk_parity",
      target_volatility_pct: state.targetVolatilityPct,
      ui_layout: {
        experienceMode: state.experienceMode,
        visiblePanels: state.visiblePanels,
        chartLayers: state.chartLayers,
        chartSubpanes: state.chartSubpanes,
      },
    };

    $("param-capital").value = String(payload.initial_capital);
    $("param-risk-pct").value = String(payload.risk_per_trade_pct);
    $("param-fee-bps").value = String(payload.commission_bps);
    setPositionSizingMode(payload.position_sizing_mode, false);
    syncSliderLabels();
    localStorage.setItem("oxide_prefs_v3", JSON.stringify(payload));

    if (state.sb && state.user) {
      const { error } = await state.sb
        .from("user_preferences")
        .upsert({ user_id: state.user.id, ...payload }, { onConflict: "user_id" });
      if (error) {
        showToast(`Cloud save error: ${error.message}`);
        return;
      }
      showToast("Saved preferences to Supabase Postgres");
    } else {
      showToast("Saved preferences locally (Sign in to sync to Supabase)");
    }
  }

  async function saveStrategySnapshot() {
    if (!state.backtestResult) return;
    const res = state.backtestResult;
    const item = {
      name: `${res.symbol} · ${res.strategy_name} (${SIZING_LABELS[state.positionSizingMode]})`,
      symbol: res.symbol,
      timeframe: res.timeframe,
      strategy_id: res.strategy_id,
      params: readParamsFromUI(),
      risk_config: readRiskFromUI(),
      metrics_snapshot: {
        total_return_pct: res.metrics.total_return_pct,
        sharpe_ratio: res.metrics.sharpe_ratio,
        max_drawdown_pct: res.metrics.max_drawdown_pct,
      },
      created_at: new Date().toISOString(),
    };

    if (state.sb && state.user) {
      const { data, error } = await state.sb
        .from("saved_strategies")
        .insert({ user_id: state.user.id, ...item })
        .select("*")
        .single();
      if (error) {
        showToast(`Cloud save error: ${error.message}`);
        return;
      }
      state.savedStrategies.unshift(data);
      showToast("Strategy snapshot saved to Supabase Postgres");
    } else {
      item.id = `local-${Date.now()}`;
      state.savedStrategies.unshift(item);
      localStorage.setItem("oxide_saved_strategies_v3", JSON.stringify(state.savedStrategies));
      showToast("Snapshot saved locally (Sign in on /auth for cloud sync)");
    }
    renderWorkspaceLibraryUI();
  }

  async function savePortfolioSnapshot() {
    if (!state.portfolioReport) await runPortfolioEngine();
    if (!state.portfolioReport) return;
    const rep = state.portfolioReport;
    const item = {
      name: `${rep.symbols.slice(0, 4).join("+")}${rep.symbols.length > 4 ? "..." : ""} (${
        ALLOC_LABELS[state.portfolioMode] || state.portfolioMode
      })`,
      symbols: rep.symbols,
      allocation_mode: state.portfolioMode,
      rebalance_cadence: state.portfolioCadence,
      custom_weights: {},
      metrics_snapshot: {
        total_return_pct: rep.metrics.total_return_pct,
        sharpe_ratio: rep.metrics.sharpe_ratio,
        diversification_benefit_pct: rep.diversification_benefit_pct,
      },
      created_at: new Date().toISOString(),
    };

    if (state.sb && state.user) {
      const { data, error } = await state.sb
        .from("saved_portfolios")
        .insert({ user_id: state.user.id, ...item })
        .select("*")
        .single();
      if (error) {
        showToast(`Cloud save error: ${error.message}`);
        return;
      }
      state.savedPortfolios.unshift(data);
      showToast("Portfolio saved to Supabase Postgres");
    } else {
      item.id = `local-${Date.now()}`;
      state.savedPortfolios.unshift(item);
      localStorage.setItem("oxide_saved_portfolios_v3", JSON.stringify(state.savedPortfolios));
      showToast("Portfolio saved locally (Sign in on /auth for cloud sync)");
    }
    renderWorkspaceLibraryUI();
  }

  function renderStagedWatchlistChips() {
    const wrap = $("new-wl-staged-chips");
    if (!wrap) return;
    if (state.stagedWatchlistSymbols.length === 0) {
      wrap.innerHTML = `<span class="card-subtitle">No staged symbols yet — search live securities above or click "Copy Active Bar".</span>`;
      return;
    }
    wrap.innerHTML = "";
    for (const sym of state.stagedWatchlistSymbols) {
      const meta = getInstrumentMeta(sym);
      const chip = document.createElement("div");
      chip.className = "basket-tag";
      chip.innerHTML = `
        <strong>${escapeHtml(sym)}</strong>
        <span>${escapeHtml(meta.issuer_or_industry || meta.universe)}</span>
        <button type="button" class="basket-remove" title="Remove ${escapeHtml(sym)}">
          <svg class="icon-13"><use href="#ic-close"></use></svg>
        </button>
      `;
      chip.querySelector(".basket-remove").addEventListener("click", () => {
        state.stagedWatchlistSymbols = state.stagedWatchlistSymbols.filter((s) => s !== sym);
        renderStagedWatchlistChips();
      });
      wrap.appendChild(chip);
    }
  }

  function stageSymbolIntoWatchlistComposer(sym) {
    const upper = String(sym || "").trim().toUpperCase();
    if (!upper) return;
    if (!state.stagedWatchlistSymbols.includes(upper)) {
      state.stagedWatchlistSymbols.push(upper);
    }
    renderStagedWatchlistChips();
  }

  function scheduleWatchlistComposerSearch(rawQuery) {
    if (state.wlSearchDebounceTimer) clearTimeout(state.wlSearchDebounceTimer);
    const q = rawQuery.trim();
    const sugBox = $("new-wl-suggestions");
    if (!sugBox) return;
    if (!q) {
      state.wlSuggestions = [];
      sugBox.hidden = true;
      sugBox.innerHTML = "";
      return;
    }
    state.wlSearchDebounceTimer = setTimeout(async () => {
      try {
        const resp = await fetch(`${LIVE_INTEL_URL}?action=search&q=${encodeURIComponent(q)}`);
        if (!resp.ok) return;
        const json = await resp.json();
        const items = Array.isArray(json.results) ? json.results : [];
        for (const it of items) {
          if (it.symbol) state.instrumentMap.set(it.symbol.toUpperCase(), it);
        }
        state.wlSuggestions = items;
        if (items.length === 0) {
          sugBox.hidden = true;
          return;
        }
        sugBox.hidden = false;
        sugBox.innerHTML = "";
        for (const it of items.slice(0, 12)) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "wl-sug-item";
          btn.innerHTML = `
            <div class="wl-sug-left">
              <strong>${escapeHtml(it.symbol)}</strong>
              <span>${escapeHtml(it.name)}</span>
            </div>
            <span class="wl-sug-tag">${escapeHtml(it.issuer_or_industry || it.universe)}</span>
          `;
          btn.addEventListener("click", () => {
            stageSymbolIntoWatchlistComposer(it.symbol);
            $("input-new-wl-search").value = "";
            sugBox.hidden = true;
          });
          sugBox.appendChild(btn);
        }
      } catch (_) {}
    }, 220);
  }

  async function addTopLiveMatchesToWatchlistComposer() {
    const q = ($("input-new-wl-search")?.value || "").trim();
    if (!q) {
      showToast("Type a ticker, sector, or single fund sponsor first");
      return;
    }
    let matches = state.wlSuggestions;
    if (!matches || matches.length === 0) {
      try {
        const resp = await fetch(`${LIVE_INTEL_URL}?action=search&q=${encodeURIComponent(q)}`);
        if (resp.ok) {
          const json = await resp.json();
          matches = Array.isArray(json.results) ? json.results : [];
        }
      } catch (_) {}
    }
    if (!matches || matches.length === 0) {
      stageSymbolIntoWatchlistComposer(q);
      return;
    }
    // Keep single-sponsor coherence when user searches a fund sponsor
    const qLower = q.toLowerCase();
    const nameMatched = matches.filter((m) => String(m.name || "").toLowerCase().includes(qLower));
    const chosen = (nameMatched.length >= 2 ? nameMatched : matches).slice(0, 8);
    for (const item of chosen) {
      if (item.symbol) {
        state.instrumentMap.set(item.symbol.toUpperCase(), item);
        stageSymbolIntoWatchlistComposer(item.symbol);
      }
    }
    if (!$("input-new-wl-name").value.trim()) {
      $("input-new-wl-name").value = q;
    }
    $("input-new-wl-search").value = "";
    if ($("new-wl-suggestions")) $("new-wl-suggestions").hidden = true;
    showToast(`Staged ${chosen.length} live matches for "${q}"`);
  }

  async function createNamedWatchlist() {
    const rawName =
      $("input-new-wl-name").value.trim() || `Watchlist ${state.savedWatchlists.length + 1}`;
    const typedDirect = ($("input-new-wl-search")?.value || "").trim().toUpperCase();
    if (state.stagedWatchlistSymbols.length === 0 && typedDirect && /^[A-Z.\-]{1,10}$/.test(typedDirect)) {
      stageSymbolIntoWatchlistComposer(typedDirect);
    }
    const symbols =
      state.stagedWatchlistSymbols.length > 0
        ? [...state.stagedWatchlistSymbols]
        : [...state.watchlist];
    if (symbols.length === 0) return;

    if (state.editingWatchlistId != null) {
      const targetId = state.editingWatchlistId;
      if (state.sb && state.user && typeof targetId === "number") {
        const { data, error } = await state.sb
          .from("user_watchlists")
          .update({ name: rawName, symbols, is_active: true })
          .eq("id", targetId)
          .select("*")
          .single();
        if (error) {
          showToast(`Watchlist update error: ${error.message}`);
          return;
        }
        state.savedWatchlists = state.savedWatchlists.map((w) => (w.id === targetId ? data : w));
      } else {
        state.savedWatchlists = state.savedWatchlists.map((w) =>
          w.id === targetId ? { ...w, name: rawName, symbols, is_active: true } : w
        );
        localStorage.setItem(
          "oxide_named_watchlists_v4_live",
          JSON.stringify(state.savedWatchlists)
        );
      }
      state.editingWatchlistId = null;
      if ($("btn-create-wl-label")) $("btn-create-wl-label").textContent = "Save Watchlist";
      showToast(`Updated watchlist "${rawName}"`);
    } else if (state.sb && state.user) {
      const { data, error } = await state.sb
        .from("user_watchlists")
        .insert({
          user_id: state.user.id,
          name: rawName,
          symbols,
          is_active: true,
        })
        .select("*")
        .single();
      if (error) {
        showToast(`Watchlist save error: ${error.message}`);
        return;
      }
      state.savedWatchlists.unshift(data);
      showToast(`Watchlist "${rawName}" saved to Supabase Postgres`);
    } else {
      const item = {
        id: `local-${Date.now()}`,
        name: rawName,
        symbols,
        is_active: true,
      };
      state.savedWatchlists.unshift(item);
      localStorage.setItem("oxide_named_watchlists_v4_live", JSON.stringify(state.savedWatchlists));
      showToast(`Watchlist "${rawName}" saved locally`);
    }

    $("input-new-wl-name").value = "";
    if ($("input-new-wl-search")) $("input-new-wl-search").value = "";
    if ($("new-wl-suggestions")) $("new-wl-suggestions").hidden = true;
    state.stagedWatchlistSymbols = [];
    renderStagedWatchlistChips();

    state.watchlist = symbols;
    state.activeWatchlistName = rawName.toUpperCase();
    localStorage.setItem("oxide_watchlist_v4_live", JSON.stringify(state.watchlist));
    renderWatchlistBar();
    renderWorkspaceLibraryUI();
  }

  async function syncPaperBrokerToCloud() {
    const snap = state.liveSnapshot;
    if (!snap) return;
    if (!state.sb || !state.user) {
      await navigateTo("auth");
      setAuthFeedback(
        "Sign in or create an account to persist your paper brokerage ledger in Postgres.",
        "info"
      );
      return;
    }

    const { error } = await state.sb.from("paper_broker_accounts").upsert(
      {
        user_id: state.user.id,
        symbol: snap.symbol,
        timeframe: snap.timeframe,
        strategy_id: snap.strategy_id,
        cash: snap.cash,
        equity: snap.equity,
        realized_pnl: snap.realized_pnl,
        open_position: snap.open_position || null,
        trade_history: snap.trades || [],
      },
      { onConflict: "user_id" }
    );
    if (error) {
      showToast(`Ledger sync error: ${error.message}`);
    } else {
      showToast("Paper brokerage ledger synced to Supabase Postgres");
    }
  }

  function renderWorkspaceLibraryUI() {
    renderStagedWatchlistChips();
    const wlWrap = $("saved-watchlists-container");
    if (wlWrap) {
      if (state.savedWatchlists.length === 0) {
        wlWrap.innerHTML = `<div class="empty-cell">No custom watchlists saved yet. Search a live symbol, sector, or single fund sponsor above to create a focused watchlist.</div>`;
      } else {
        wlWrap.innerHTML = "";
        for (const wl of state.savedWatchlists) {
          const row = document.createElement("div");
          row.className = "saved-wl-row";
          row.innerHTML = `
            <div class="saved-wl-meta">
              <strong>${escapeHtml(wl.name)}</strong>
              <span>${escapeHtml((wl.symbols || []).join(" · "))}</span>
            </div>
            <div class="saved-wl-actions">
              <button type="button" class="btn-tonal xs btn-act-wl">Activate</button>
              <button type="button" class="btn-outline xs btn-edit-wl">Edit</button>
              <button type="button" class="icon-btn xs btn-del-wl" title="Delete watchlist">
                <svg class="icon-13"><use href="#ic-trash"></use></svg>
              </button>
            </div>
          `;
          row.querySelector(".btn-act-wl").addEventListener("click", () => {
            state.watchlist = [...(wl.symbols || state.liveUniverse?.default_watchlist || [])];
            state.activeWatchlistName = wl.name.toUpperCase();
            localStorage.setItem("oxide_watchlist_v4_live", JSON.stringify(state.watchlist));
            renderWatchlistBar();
            showToast(`Activated watchlist: ${wl.name}`);
          });
          row.querySelector(".btn-edit-wl").addEventListener("click", () => {
            state.editingWatchlistId = wl.id;
            $("input-new-wl-name").value = wl.name || "";
            state.stagedWatchlistSymbols = [...(wl.symbols || [])];
            if ($("btn-create-wl-label")) $("btn-create-wl-label").textContent = "Update Watchlist";
            renderStagedWatchlistChips();
          });
          row.querySelector(".btn-del-wl").addEventListener("click", async () => {
            if (state.sb && state.user && typeof wl.id === "number") {
              await state.sb.from("user_watchlists").delete().eq("id", wl.id);
            }
            state.savedWatchlists = state.savedWatchlists.filter((x) => x.id !== wl.id);
            localStorage.setItem("oxide_named_watchlists_v4_live", JSON.stringify(state.savedWatchlists));
            if (state.activeWatchlistName === String(wl.name || "").toUpperCase()) {
              const fallbackWl = state.savedWatchlists[0];
              state.watchlist = fallbackWl?.symbols?.length
                ? [...fallbackWl.symbols]
                : [...(state.liveUniverse?.default_watchlist || [])];
              state.activeWatchlistName = fallbackWl ? fallbackWl.name.toUpperCase() : "LIVE WATCHLIST";
              localStorage.setItem("oxide_watchlist_v4_live", JSON.stringify(state.watchlist));
              renderWatchlistBar();
            }
            renderWorkspaceLibraryUI();
          });
          wlWrap.appendChild(row);
        }
      }
    }

    const stratTbody = $("saved-strategies-tbody");
    if (stratTbody) {
      if (state.savedStrategies.length === 0) {
        stratTbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No saved quant backtest snapshots yet. Switch to Pure Quant Lab and click "Save Snapshot" to store configurations.</td></tr>`;
      } else {
        stratTbody.innerHTML = "";
        for (const s of state.savedStrategies) {
          const ms = s.metrics_snapshot || {};
          const ret = Number(ms.total_return_pct || 0);
          const sr = Number(ms.sharpe_ratio || 0);
          const dd = Math.abs(Number(ms.max_drawdown_pct || 0));
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td style="font-weight:600">${escapeHtml(s.name)}</td>
            <td class="mono-val">${escapeHtml(s.symbol)} · ${escapeHtml(s.timeframe)}</td>
            <td>${escapeHtml(s.strategy_id)}</td>
            <td class="num-col ${ret >= 0 ? "positive" : "negative"}" style="font-weight:600">${fmtPct(ret)}</td>
            <td class="num-col">${sr.toFixed(2)}</td>
            <td class="num-col negative">-${dd.toFixed(2)}%</td>
            <td class="mono-val">${escapeHtml((s.created_at || "").slice(0, 10))}</td>
            <td>
              <div class="saved-wl-actions">
                <button type="button" class="btn-tonal xs btn-load-strat">Open in Quant Lab</button>
                <button type="button" class="icon-btn xs btn-del-strat" title="Delete snapshot">
                  <svg class="icon-13"><use href="#ic-trash"></use></svg>
                </button>
              </div>
            </td>
          `;
          tr.querySelector(".btn-load-strat").addEventListener("click", async () => {
            state.strategyId = s.strategy_id || "regime_ensemble";
            state.timeframe = s.timeframe || "1d";
            if (s.params) {
              if (s.params.fast_ema_period) $("param-fast-ema").value = String(s.params.fast_ema_period);
              if (s.params.slow_ema_period) $("param-slow-ema").value = String(s.params.slow_ema_period);
              if (s.params.rsi_oversold) $("param-rsi-os").value = String(Math.round(s.params.rsi_oversold));
              if (s.params.donchian_period) $("param-donchian").value = String(s.params.donchian_period);
            }
            if (s.risk_config) {
              if (s.risk_config.initial_capital) $("param-capital").value = String(s.risk_config.initial_capital);
              if (s.risk_config.atr_stop_multiplier) $("param-atr-mult").value = String(s.risk_config.atr_stop_multiplier);
              if (s.risk_config.position_sizing_mode) {
                setPositionSizingMode(s.risk_config.position_sizing_mode, false);
              }
            }
            syncSliderLabels();
            renderStrategyCards();
            await navigateTo("terminal", { symbol: s.symbol });
            await runBacktest();
          });
          tr.querySelector(".btn-del-strat").addEventListener("click", async () => {
            if (state.sb && state.user && typeof s.id === "number") {
              await state.sb.from("saved_strategies").delete().eq("id", s.id);
            }
            state.savedStrategies = state.savedStrategies.filter((x) => x.id !== s.id);
            localStorage.setItem("oxide_saved_strategies_v3", JSON.stringify(state.savedStrategies));
            renderWorkspaceLibraryUI();
          });
          stratTbody.appendChild(tr);
        }
      }
    }

    const portTbody = $("saved-portfolios-tbody");
    if (portTbody) {
      if (state.savedPortfolios.length === 0) {
        portTbody.innerHTML = `<tr><td colspan="7" class="empty-cell">No saved portfolios yet. Load live SEC 13F institutional holdings on /masters or build one in Portfolio Studio.</td></tr>`;
      } else {
        portTbody.innerHTML = "";
        for (const p of state.savedPortfolios) {
          const ms = p.metrics_snapshot || {};
          const ret = Number(ms.total_return_pct || 0);
          const sr = Number(ms.sharpe_ratio || 0);
          const div = Number(ms.diversification_benefit_pct || 0);
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td style="font-weight:600">${escapeHtml(p.name)}</td>
            <td class="mono-val">${escapeHtml((p.symbols || []).join(", "))}</td>
            <td>${escapeHtml(ALLOC_LABELS[p.allocation_mode] || p.allocation_mode)} · ${escapeHtml(
            p.rebalance_cadence || "monthly"
          )}</td>
            <td class="num-col ${ret >= 0 ? "positive" : "negative"}" style="font-weight:600">${fmtPct(ret)}</td>
            <td class="num-col">${sr.toFixed(2)}</td>
            <td class="num-col positive">-${div.toFixed(1)}% Vol</td>
            <td>
              <div class="saved-wl-actions">
                <button type="button" class="btn-tonal xs btn-load-port">Open in Studio</button>
                <button type="button" class="icon-btn xs btn-del-port" title="Delete portfolio">
                  <svg class="icon-13"><use href="#ic-trash"></use></svg>
                </button>
              </div>
            </td>
          `;
          tr.querySelector(".btn-load-port").addEventListener("click", async () => {
            state.portfolioSymbols = [...(p.symbols || state.liveUniverse?.default_portfolio || [])];
            state.portfolioMode = p.allocation_mode || "inverse_volatility";
            state.portfolioCadence = p.rebalance_cadence || "monthly";
            renderPortfolioBasketTags();
            document
              .querySelectorAll("#portfolio-mode-cards .alloc-card")
              .forEach((c) => c.classList.toggle("active", c.dataset.alloc === state.portfolioMode));
            document
              .querySelectorAll("#portfolio-cadence-group .seg-item")
              .forEach((b) =>
                b.classList.toggle("active", b.dataset.cadence === state.portfolioCadence)
              );
            await navigateTo("portfolio");
            await runPortfolioEngine();
          });
          tr.querySelector(".btn-del-port").addEventListener("click", async () => {
            if (state.sb && state.user && typeof p.id === "number") {
              await state.sb.from("saved_portfolios").delete().eq("id", p.id);
            }
            state.savedPortfolios = state.savedPortfolios.filter((x) => x.id !== p.id);
            localStorage.setItem("oxide_saved_portfolios_v3", JSON.stringify(state.savedPortfolios));
            renderWorkspaceLibraryUI();
          });
          portTbody.appendChild(tr);
        }
      }
    }
  }

  /* =================== THEME & APPEARANCE =================== */

  function applyTheme(theme) {
    state.theme = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    localStorage.setItem("oxide_theme_v3", state.theme);

    const iconSvg = $("theme-icon-svg");
    if (iconSvg) {
      iconSvg.innerHTML = `<use href="${state.theme === "dark" ? "#ic-sun" : "#ic-moon"}"></use>`;
    }

    refreshAllChartsTheme();
    if (state.investorDossier && state.activeRoute === "investor") {
      populateInvestorChart(state.investorDossier);
    }
    if (state.backtestResult) {
      drawMonteCarloCanvas(state.backtestResult.monte_carlo);
      renderQuantFrictionAndDistribution(state.backtestResult);
      renderMonthlyHeatmap(state.backtestResult.monthly_returns);
    }
    if (state.portfolioReport) {
      renderPortfolioCorrelation(state.portfolioReport);
    }
  }

  function tvThemeOptions(allowPressedPan = true) {
    const isLight = state.theme === "light";
    return {
      layout: {
        background: {
          type: LWC.ColorType.Solid,
          color: isLight ? "#ffffff" : "#15181e",
        },
        textColor: isLight ? "#4b5563" : "#9aa3b2",
        fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 11,
        attributionLogo: true,
        panes: {
          separatorColor: isLight ? "#e5e7eb" : "#252a36",
          separatorHoverColor: isLight ? "#2563eb" : "#7aa7f7",
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: isLight ? "rgba(15, 23, 42, 0.055)" : "rgba(255, 255, 255, 0.045)" },
        horzLines: { color: isLight ? "rgba(15, 23, 42, 0.055)" : "rgba(255, 255, 255, 0.045)" },
      },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: allowPressedPan,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: false,
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
      rightPriceScale: { borderColor: isLight ? "#e5e7eb" : "#252a36" },
      timeScale: {
        borderColor: isLight ? "#e5e7eb" : "#252a36",
        timeVisible: true,
        secondsVisible: false,
      },
    };
  }

  function refreshAllChartsTheme() {
    if (state.charts.priceChart) {
      state.charts.priceChart.applyOptions(tvThemeOptions(state.chartDragMode === "pan"));
    }
    const panOpts = tvThemeOptions(true);
    for (const ch of [
      state.charts.investorChart,
      state.charts.equityChart,
      state.charts.portfolioChart,
      state.charts.arenaChart,
      state.charts.livePriceChart,
      state.charts.liveEqChart,
    ]) {
      if (ch) ch.applyOptions(panOpts);
    }

    for (const cs of [
      state.charts.investorCandleSeries,
      state.charts.candleSeries,
      state.charts.liveCandleSeries,
    ]) {
      if (cs) {
        cs.applyOptions({
          upColor: posHex(),
          downColor: negHex(),
          borderUpColor: posHex(),
          borderDownColor: negHex(),
          wickUpColor: posHex(),
          wickDownColor: negHex(),
        });
      }
    }
  }

  /* =================== DUAL RUNTIME & 100% LIVE DISCOVERY =================== */

  async function fetchLiveMarketUniverse() {
    try {
      const resp = await fetch(`${LIVE_INTEL_URL}?action=universe`);
      if (resp.ok) {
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
    };
  }

  function hydrateStateFromLiveUniverse(liveUni) {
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
        state.watchlist[0] ||
        liveUni.default_watchlist?.[0] ||
        state.catalog?.instruments?.[0]?.symbol ||
        "STRESS-REGIME";
    }
    if ($("pref-default-symbol") && !$("pref-default-symbol").value) {
      $("pref-default-symbol").value = state.symbol;
    }
    if (!state.portfolioSymbols || state.portfolioSymbols.length < 2) {
      state.portfolioSymbols = [...(liveUni.default_portfolio || state.watchlist.slice(0, 5))];
    }
    renderDynamicPortfolioPresets();
    renderPortfolioBasketTags();
  }

  function renderDynamicPortfolioPresets() {
    const wrap = $("portfolio-presets");
    if (!wrap) return;
    const insts = state.catalog?.instruments || [];
    const etfs = insts.filter((i) => i.sector === "passive_etf").map((i) => i.symbol);
    const funds = insts.filter((i) => i.sector === "mutual_fund").map((i) => i.symbol);
    const equities = insts.filter((i) => i.sector === "listed_equity").map((i) => i.symbol);
    const cryptos = insts.filter((i) => i.sector === "crypto_spot").map((i) => i.symbol);

    const presets = [];
    if (state.liveUniverse?.default_portfolio?.length >= 2) {
      presets.push({
        label: "Live Core ETFs & Funds",
        syms: state.liveUniverse.default_portfolio.slice(0, 6),
      });
    }
    if (equities.length >= 4) {
      presets.push({
        label: "Live Top SEC Equities",
        syms: equities.slice(0, 6),
      });
    }
    if (funds.length >= 2) {
      presets.push({
        label: "Live Open-End Mutual Funds",
        syms: [...funds.slice(0, 4), ...etfs.slice(0, 2)].slice(0, 6),
      });
    }
    if (etfs.length >= 2 && cryptos.length >= 1) {
      presets.push({
        label: "Live Multi-Asset + Crypto",
        syms: [...etfs.slice(0, 2), ...equities.slice(0, 2), ...cryptos.slice(0, 2)].slice(0, 6),
      });
    }
    if (state.active13fReport?.holdings?.length >= 2) {
      const hSyms = state.active13fReport.holdings
        .map((h) => h.symbol)
        .filter((s) => /^[A-Z.\-]{1,6}$/.test(s))
        .slice(0, 6);
      if (hSyms.length >= 2) {
        presets.push({
          label: `Live 13F: ${state.active13fReport.institution_name.slice(0, 24)}`,
          syms: hSyms,
        });
      }
    }

    const curKey = state.portfolioSymbols.join(",");
    wrap.innerHTML = "";
    for (const p of presets) {
      const key = p.syms.join(",");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `preset-chip ${curKey === key ? "active" : ""}`;
      btn.textContent = p.label;
      btn.title = p.syms.join(", ");
      btn.addEventListener("click", () => {
        state.portfolioSymbols = [...p.syms];
        renderDynamicPortfolioPresets();
        renderPortfolioBasketTags();
        runPortfolioEngine();
      });
      wrap.appendChild(btn);
    }
  }

  async function initRuntimeEngine() {
    const liveUniPromise = fetchLiveMarketUniverse();

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1400);
      const res = await fetch(`${ASSET_PREFIX}api/health`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const health = await res.json();
        if (health && health.status === "ok") {
          state.runtimeMode = "server";
          const badge = $("runtime-badge");
          badge.textContent = "NATIVE RUST";
          badge.classList.remove("wasm");
          const [catRes, valRes, liveUni] = await Promise.all([
            fetch(`${ASSET_PREFIX}api/catalog`),
            fetch(`${ASSET_PREFIX}api/validate`),
            liveUniPromise,
          ]);
          state.catalog = await catRes.json();
          state.validationReport = await valRes.json();
          hydrateStateFromLiveUniverse(liveUni);
          return;
        }
      }
    } catch (_) {}

    const [wasmMod, liveUni] = await Promise.all([
      import(`${ASSET_PREFIX}pkg/oxide_wasm.js?v=4.1.2`),
      liveUniPromise,
    ]);
    await wasmMod.default();
    state.wasm = wasmMod;
    state.runtimeMode = "wasm";

    const badge = $("runtime-badge");
    badge.textContent = "RUST WASM";
    badge.classList.add("wasm");

    state.catalog = JSON.parse(wasmMod.wasm_catalog_json());
    state.validationReport = JSON.parse(wasmMod.wasm_run_validation_suite_json());
    hydrateStateFromLiveUniverse(liveUni);

    const brokerInitSym =
      state.catalog.instruments.find((i) => isCryptoSymbol(i.symbol))?.symbol ||
      state.symbol ||
      "STRESS-REGIME";
    const liveInitDs = await loadWasmMarketDataset(brokerInitSym, "1h", 200);
    state.wasmBroker = new wasmMod.WasmPaperBroker(
      JSON.stringify({
        symbol: liveInitDs.symbol,
        timeframe: liveInitDs.timeframe,
        data_source: liveInitDs.source,
        candles: liveInitDs.candles,
        strategy_id: state.strategyId,
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
      })
    );
    state.liveSnapshot = JSON.parse(state.wasmBroker.snapshot_json());
  }

  function indexCatalogInstruments() {
    state.instrumentMap.clear();
    if (!state.catalog || !Array.isArray(state.catalog.instruments)) return;
    for (const inst of state.catalog.instruments) {
      state.instrumentMap.set(inst.symbol.toUpperCase(), inst);
    }
  }

  function getInstrumentMeta(symbol) {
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

  function isCryptoSymbol(sym) {
    return sym.endsWith("-USD") || sym.endsWith("USDT");
  }

  async function loadWasmMarketDataset(symbol, timeframe, limit) {
    const upper = symbol.trim().toUpperCase();
    const nowSec = Math.floor(Date.now() / 1000);

    if (upper.startsWith("STRESS-")) {
      const candles = JSON.parse(
        state.wasm.wasm_generate_stress_candles_json(upper, timeframe, limit, state.seed || 0, nowSec)
      );
      return {
        symbol: upper,
        timeframe,
        source: "Controlled Multi-Regime Stress Scenario (WASM)",
        candles,
      };
    }

    const cacheKey = `${upper}:${timeframe}:${limit}:${state.twelveDataKey ? "td" : "pub"}`;
    const cached = state.wasmCandleCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 60_000) {
      return cached.dataset;
    }

    if (isCryptoSymbol(upper)) {
      try {
        const pair = upper.endsWith("-USD") ? `${upper.slice(0, -4)}USDT` : upper.replace("-", "");
        const interval = timeframe === "15m" ? "15m" : timeframe === "1h" ? "1h" : "1d";
        const resp = await fetch(
          `https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${Math.min(
            1000,
            limit
          )}`
        );
        if (resp.ok) {
          const rows = await resp.json();
          const candles = dedupSortCandles(
            rows.map((r) => ({
              timestamp: Math.floor(r[0] / 1000),
              open: parseFloat(r[1]),
              high: parseFloat(r[2]),
              low: parseFloat(r[3]),
              close: parseFloat(r[4]),
              volume: parseFloat(r[5]),
            }))
          );
          if (candles.length >= 50) {
            const ds = {
              symbol: upper,
              timeframe,
              source: "Binance Vision Market Data CDN (Live -> WASM)",
              candles,
            };
            state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
            return ds;
          }
        }
      } catch (_) {}
    } else {
      try {
        const cnbcSym = normalizeCnbcEquitySymbol(upper);
        const isMutualFund =
          (upper.length === 5 && upper.endsWith("X")) ||
          getInstrumentMeta(upper).sector === "mutual_fund";
        const effectiveTf = isMutualFund ? "1d" : timeframe;
        const iv = effectiveTf === "15m" ? "15M" : effectiveTf === "1h" ? "60M" : "1D";
        const lookbackDays =
          effectiveTf === "15m"
            ? 35
            : effectiveTf === "1h"
            ? 130
            : Math.max(540, Math.ceil((limit * 370) / 240));
        const fmtStamp = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
        const startStr = `${fmtStamp(new Date(Date.now() - lookbackDays * 86400_000))}000000`;
        const endStr = `${fmtStamp(new Date(Date.now() + 86400_000))}235959`;
        const resp = await fetch(
          `https://ts-api.cnbc.com/harmony/app/bars/${encodeURIComponent(
            cnbcSym
          )}/${iv}/${startStr}/${endStr}/adjusted/EST5EDT.json`
        );
        if (resp.ok) {
          const json = await resp.json();
          const bd = json.barData || {};
          const rawBars = bd.priceBars || [];
          const candles = dedupSortCandles(
            rawBars
              .map((b) => ({
                timestamp: Math.floor(Number(b.tradeTimeinMills) / 1000),
                open: parseFloat(b.open),
                high: parseFloat(b.high),
                low: parseFloat(b.low),
                close: parseFloat(b.close),
                volume: parseFloat(b.volume || 0),
              }))
              .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestamp))
          ).slice(-limit);

          if (candles.length >= 40) {
            const name = bd.companyName ? `${bd.companyName} · ` : "";
            const ds = {
              symbol: upper,
              timeframe: effectiveTf,
              source: `${name}Live Split/Dividend-Adjusted Feed`,
              candles,
            };
            state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
            return ds;
          }
        }
      } catch (_) {}
    }

    const fallback = JSON.parse(
      state.wasm.wasm_generate_stress_candles_json(upper, timeframe, limit, 0, nowSec)
    );
    return {
      symbol: upper,
      timeframe,
      source: "Offline Fallback Series (Upstream Unreachable)",
      candles: fallback,
    };
  }

  function dedupSortCandles(arr) {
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

  /* =================== PARAMETERS & SIDEBAR CONTROLS =================== */

  function readParamsFromUI() {
    const fast = Number($("param-fast-ema").value);
    const slow = Math.max(Number($("param-slow-ema").value), fast + 5);
    return {
      fast_ema_period: fast,
      slow_ema_period: slow,
      macro_sma_period: 120,
      rsi_period: 14,
      rsi_oversold: Number($("param-rsi-os").value),
      rsi_overbought: Number($("param-rsi-ob").value),
      bollinger_period: 20,
      bollinger_std_dev: Number($("param-bb-std").value),
      donchian_period: Number($("param-donchian").value),
      adx_period: 14,
      adx_trend_threshold: Number($("param-adx").value),
    };
  }

  function readRiskFromUI() {
    const fee = Number($("param-fee-bps").value);
    return {
      initial_capital: Number($("param-capital").value),
      risk_per_trade_pct: Number($("param-risk-pct").value),
      max_position_pct: 95.0,
      atr_period: 14,
      atr_stop_multiplier: Number($("param-atr-mult").value),
      take_profit_atr_multiplier: 5.0,
      commission_bps: fee,
      spread_bps: fee > 0 ? 1.5 : 0.0,
      slippage_bps: fee > 0 ? 1.5 : 0.0,
      market_impact_coeff: fee > 0 ? 12.0 : 0.0,
      risk_free_rate_pct: Number($("param-rf").value),
      max_drawdown_circuit_breaker_pct: Number($("param-kill-dd").value),
      position_sizing_mode: state.positionSizingMode,
      target_volatility_pct: Number($("param-target-vol").value) || 15.0,
    };
  }

  function setPositionSizingMode(mode, rerun = true) {
    state.positionSizingMode = mode;
    document
      .querySelectorAll("#sizing-mode-group .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.sizing === mode));
    $("target-vol-control").hidden = mode !== "volatility_target";
    $("strip-sizing-mode").textContent = SIZING_LABELS[mode] || mode;
    if (rerun) runBacktest();
  }

  function syncSliderLabels() {
    state.targetVolatilityPct = Number($("param-target-vol").value) || 15.0;
    $("val-target-vol").textContent = `${state.targetVolatilityPct.toFixed(1)}%`;
    $("val-capital").textContent = fmtUsd(Number($("param-capital").value), 0);
    $("val-risk-pct").textContent = `${Number($("param-risk-pct").value).toFixed(2)}%`;
    $("val-atr-mult").textContent = `${Number($("param-atr-mult").value).toFixed(1)}x ATR`;
    const fee = Number($("param-fee-bps").value);
    $("val-fee-bps").textContent = fee > 0 ? `${fee} + 3 bps + SqrtVol` : "0 bps (Frictionless)";
    $("val-rf").textContent = `${Number($("param-rf").value).toFixed(1)}%`;
    $("val-kill-dd").textContent = `${$("param-kill-dd").value}%`;
    $("val-ema").textContent = `${$("param-fast-ema").value} / ${$("param-slow-ema").value}`;
    $("val-rsi-thresh").textContent = `${$("param-rsi-os").value} / ${$("param-rsi-ob").value}`;
    $("val-bb-std").textContent = `${Number($("param-bb-std").value).toFixed(1)} SD`;
    $("val-donchian").textContent = `${$("param-donchian").value} bars`;
    $("val-adx").textContent = $("param-adx").value;
  }

  function syncActiveSecurityChrome() {
    const meta = getInstrumentMeta(state.symbol);
    $("trig-symbol").textContent = meta.symbol;
    $("trig-name").textContent = meta.name;
    if ($("sector-pill")) $("sector-pill").textContent = meta.universe;
    if ($("research-active-sym")) $("research-active-sym").textContent = meta.symbol;
    if ($("masters-active-sym")) $("masters-active-sym").textContent = meta.symbol;

    const sel = $("select-symbol");
    if (sel) sel.value = meta.symbol;
    renderWatchlistBar();
  }

  function renderInstrumentDropdown() {
    const sel = $("select-symbol");
    sel.innerHTML = "";
    for (const inst of state.catalog.instruments) {
      const opt = document.createElement("option");
      opt.value = inst.symbol;
      opt.textContent = `${inst.symbol} — ${inst.name}`;
      if (inst.symbol === state.symbol) opt.selected = true;
      sel.appendChild(opt);
    }
    const countLabel = document.querySelector("#btn-watchlist-manage span");
    if (countLabel) {
      const secCount = state.liveUniverse?.total_sec_equities_indexed || 0;
      countLabel.textContent =
        secCount > 1000
          ? `Search ${secCount.toLocaleString("en-US")}+ Live Securities`
          : `Search Live Universe`;
    }
  }

  function renderWatchlistBar() {
    $("active-watchlist-title").textContent = state.activeWatchlistName || "WATCHLIST";
    const wrap = $("watchlist-chips");
    if (!wrap) return;
    wrap.innerHTML = "";
    for (const sym of state.watchlist) {
      const meta = getInstrumentMeta(sym);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `watch-chip ${sym === state.symbol ? "active" : ""}`;
      btn.title = `${meta.name} (${meta.universe} · ${meta.issuer_or_industry})`;
      btn.innerHTML = `<strong>${escapeHtml(sym)}</strong><span class="watch-tag">${escapeHtml(
        meta.universe
      )}</span>`;
      btn.addEventListener("click", () => selectPrimarySymbol(sym));
      wrap.appendChild(btn);
    }
  }

  function toggleWatchlistPin(symbol) {
    const upper = symbol.toUpperCase();
    const idx = state.watchlist.indexOf(upper);
    if (idx >= 0) {
      if (state.watchlist.length > 1) state.watchlist.splice(idx, 1);
    } else {
      state.watchlist.push(upper);
    }
    localStorage.setItem("oxide_watchlist_v4_live", JSON.stringify(state.watchlist));
    renderWatchlistBar();
    renderCommandResults();
    if (state.investorDossier && state.investorDossier.symbol === upper) {
      $("inv-pin-label").textContent = state.watchlist.includes(upper)
        ? "Pinned in Watchlist"
        : "Pin to Watchlist";
    }
  }

  async function selectPrimarySymbol(symbol) {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    state.symbol = clean;
    state.customCandles = null;
    state.customSource = null;
    syncActiveSecurityChrome();

    if (state.activeRoute === "masters") {
      await runInvestorDossier();
      renderMastersCouncilUI();
    } else if (state.activeRoute === "research") {
      await Promise.all([runBacktest(), runArenaComparison()]);
    } else if (state.activeRoute === "broker") {
      await sendLiveControl({
        action: "configure",
        symbol: state.symbol,
        timeframe: state.timeframe,
      });
    } else if (state.experienceMode === "quant") {
      await navigateTo("terminal", { symbol: state.symbol });
      await runBacktest();
    } else {
      await navigateTo("investor", { symbol: state.symbol });
      await runInvestorDossier();
    }
  }

  /* =================== CROSS-SECTIONAL MARKET SCREENER =================== */

  async function runMarketScreener() {
    const btn = $("btn-run-screener");
    if (btn) btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let report;

      if (state.runtimeMode === "server") {
        const resp = await fetch(`${ASSET_PREFIX}api/screener`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            twelve_data_key: state.twelveDataKey || null,
            strategy_id: state.strategyId,
            params,
            risk,
          }),
        });
        report = await resp.json();
      } else {
        const syms =
          state.liveUniverse?.screener_symbols?.length > 0
            ? state.liveUniverse.screener_symbols.slice(0, 32)
            : (state.catalog?.instruments || []).slice(0, 28).map((i) => i.symbol);
        const datasets = await Promise.all(
          syms.map((sym) => loadWasmMarketDataset(sym, "1d", 160))
        );
        const assets = datasets.map((ds) => {
          const meta = getInstrumentMeta(ds.symbol);
          return {
            symbol: ds.symbol,
            name: meta.name,
            universe: meta.universe,
            issuer_or_industry: meta.issuer_or_industry,
            candles: ds.candles,
          };
        });
        report = JSON.parse(
          state.wasm.wasm_run_screener_json(
            JSON.stringify({
              assets,
              strategy_id: state.strategyId,
              params,
              risk,
            })
          )
        );
      }

      state.screenerReport = report;
      renderScreenerReport();
      renderMarketIdeasUI();
      if (state.activeRoute === "masters") renderMastersCouncilUI();
    } catch (err) {
      $("screener-tbody").innerHTML = `<tr><td colspan="14" class="empty-cell">Screener error: ${escapeHtml(
        err.message || err
      )}</td></tr>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function renderScreenerReport() {
    const rep = state.screenerReport;
    if (!rep) return;

    $("scr-kpi-total").textContent = String(rep.scanned_count);
    $("scr-kpi-bull").textContent = String(rep.bull_regime_count);
    $("scr-kpi-squeeze").textContent = String(rep.squeeze_count);
    $("scr-kpi-signals").textContent = String(rep.actionable_signals_count);

    const tbody = $("screener-tbody");
    const filtered = rep.rows.filter((r) => {
      if (state.screenerUniverseFilter === "EQUITIES") {
        if (
          r.universe === "Mutual Funds" ||
          r.universe === "Passive ETFs" ||
          r.universe === "Crypto Spot"
        ) {
          return false;
        }
      } else if (
        state.screenerUniverseFilter !== "ALL" &&
        r.universe !== state.screenerUniverseFilter
      ) {
        return false;
      }
      if (state.screenerSignalFilter === "ACTIONABLE" && r.signal_badge === "NEUTRAL") {
        return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="14" class="empty-cell">No scanned securities match the selected filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    filtered.forEach((r, idx) => {
      const c1 = r.return_1d_pct >= 0 ? "positive" : "negative";
      const c20 = r.return_20d_pct >= 0 ? "positive" : "negative";
      const c60 = r.return_60d_pct >= 0 ? "positive" : "negative";
      const scoreCls = r.composite_alpha_score >= 0 ? "positive" : "negative";
      const badgeCls =
        r.signal_badge === "ENTRY_SIGNAL" || r.signal_badge === "TREND_LEADER"
          ? "badge-pass"
          : r.signal_badge === "SQUEEZE_COIL" || r.signal_badge === "OVERSOLD_SETUP"
          ? "badge-warn"
          : "";

      const primaryTargetLabel = state.experienceMode === "quant" ? "Terminal" : "Dossier";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val">#${idx + 1}</td>
        <td class="mono-val" style="font-weight:700">${escapeHtml(r.symbol)}</td>
        <td>
          <div style="font-weight:500">${escapeHtml(r.name)}</div>
          <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(
            r.universe
          )} · ${escapeHtml(r.issuer_or_industry)}</div>
        </td>
        <td class="num-col">${fmtPrice(r.last_price)}</td>
        <td class="num-col ${c1}">${fmtPct(r.return_1d_pct)}</td>
        <td class="num-col ${c20}">${fmtPct(r.return_20d_pct)}</td>
        <td class="num-col ${c60}">${fmtPct(r.return_60d_pct)}</td>
        <td class="num-col">${r.annualized_volatility_pct.toFixed(1)}%</td>
        <td class="num-col">${r.rsi_14.toFixed(1)}</td>
        <td class="num-col">${r.adx_14.toFixed(1)}</td>
        <td>${escapeHtml(r.regime_label)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(r.signal_badge)}</span></td>
        <td class="num-col ${scoreCls}" style="font-weight:700">${
        r.composite_alpha_score >= 0 ? "+" : ""
      }${r.composite_alpha_score.toFixed(1)}</td>
        <td>
          <div class="saved-wl-actions">
            <button type="button" class="btn-tonal xs btn-scr-open">${primaryTargetLabel}</button>
            <button type="button" class="btn-outline xs btn-scr-port">+ Basket</button>
          </div>
        </td>
      `;
      tr.querySelector(".btn-scr-open").addEventListener("click", async () => {
        const dest = state.experienceMode === "quant" ? "terminal" : "investor";
        await navigateTo(dest, { symbol: r.symbol });
      });
      tr.querySelector(".btn-scr-port").addEventListener("click", () => {
        addSymbolToPortfolio(r.symbol);
        showToast(`Added ${r.symbol} to Portfolio Studio`);
      });
      tbody.appendChild(tr);
    });
  }

  /* =================== LIVE GLOBAL SECURITY SEARCH COMMAND PALETTE =================== */

  function openCommandModal(target = "primary") {
    state.commandTarget = target;
    $("cmd-target-label").textContent =
      target === "portfolio" ? "Add to Portfolio Basket" : "Research Live Security";
    $("command-modal").classList.add("open");
    $("command-modal").setAttribute("aria-hidden", "false");
    renderCommandResults();
    setTimeout(() => $("cmd-search-input").focus(), 20);
  }

  function closeCommandModal() {
    $("command-modal").classList.remove("open");
    $("command-modal").setAttribute("aria-hidden", "true");
  }

  function scheduleRemoteSymbolSearch(rawQuery) {
    if (state.searchDebounceTimer) clearTimeout(state.searchDebounceTimer);
    const q = rawQuery.trim();
    if (q.length < 1) {
      state.remoteSearchResults = [];
      state.remoteSearchLoading = false;
      renderCommandResults();
      return;
    }
    state.remoteSearchLoading = true;
    renderCommandResults();
    state.searchDebounceTimer = setTimeout(async () => {
      try {
        const resp = await fetch(
          `${LIVE_INTEL_URL}?action=search&q=${encodeURIComponent(q)}`
        );
        if (resp.ok) {
          const json = await resp.json();
          const results = Array.isArray(json.results) ? json.results : [];
          for (const item of results) {
            if (item.symbol) state.instrumentMap.set(item.symbol.toUpperCase(), item);
          }
          if (state.cmdSearchQuery.trim() === q) {
            state.remoteSearchResults = results;
          }
        }
      } catch (_) {
      } finally {
        if (state.cmdSearchQuery.trim() === q) {
          state.remoteSearchLoading = false;
          renderCommandResults();
        }
      }
    }, 220);
  }

  function extractDynamicSponsorKey(inst) {
    if (inst.sector !== "mutual_fund" && inst.sector !== "passive_etf") return null;
    const raw = String(inst.issuer_or_industry || "").split("·")[0].trim();
    if (!raw || raw.includes("Open-End") || raw.endsWith("ETF") || raw === "US Market") return null;
    return raw;
  }

  function renderCommandResults() {
    if (!state.catalog) return;
    const listEl = $("cmd-results-list");
    const sponsorBar = $("cmd-live-sponsors-bar");
    const q = state.cmdSearchQuery.trim().toLowerCase();
    const univ = state.cmdUniverseFilter;

    const poolMap = new Map();
    for (const inst of state.remoteSearchResults || []) {
      poolMap.set(inst.symbol, inst);
    }
    for (const inst of state.catalog.instruments || []) {
      if (!poolMap.has(inst.symbol)) poolMap.set(inst.symbol, inst);
    }

    const baseFiltered = Array.from(poolMap.values()).filter((inst) => {
      if (univ === "WATCHLIST" && !state.watchlist.includes(inst.symbol)) return false;
      if (univ === "ETF" && inst.sector !== "passive_etf") return false;
      if (univ === "MF" && inst.sector !== "mutual_fund") return false;
      if (univ === "EQUITIES" && inst.sector !== "listed_equity") return false;
      if (univ === "Crypto Spot" && inst.sector !== "crypto_spot") return false;

      if (q) {
        const hay = `${inst.symbol} ${inst.name} ${inst.universe} ${inst.issuer_or_industry} ${inst.sector_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Dynamically extract distinct live fund/ETF sponsors so each fund family stands separately
    const liveSponsors = Array.from(
      new Set(baseFiltered.map(extractDynamicSponsorKey).filter(Boolean))
    ).slice(0, 10);

    if (sponsorBar) {
      if ((univ === "MF" || univ === "ETF" || q.length > 0) && liveSponsors.length >= 2) {
        if (state.cmdLiveSponsorFilter !== "ALL" && !liveSponsors.includes(state.cmdLiveSponsorFilter)) {
          state.cmdLiveSponsorFilter = "ALL";
        }
        sponsorBar.hidden = false;
        sponsorBar.innerHTML = `<span class="subfilter-label">Live Sponsor:</span>`;
        for (const sp of ["ALL", ...liveSponsors]) {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = `sub-chip ${state.cmdLiveSponsorFilter === sp ? "active" : ""}`;
          chip.textContent = sp === "ALL" ? "All Sponsors" : sp;
          chip.addEventListener("click", () => {
            state.cmdLiveSponsorFilter = sp;
            renderCommandResults();
          });
          sponsorBar.appendChild(chip);
        }
      } else {
        state.cmdLiveSponsorFilter = "ALL";
        sponsorBar.hidden = true;
        sponsorBar.innerHTML = "";
      }
    }

    const filtered =
      state.cmdLiveSponsorFilter === "ALL"
        ? baseFiltered
        : baseFiltered.filter(
            (inst) => extractDynamicSponsorKey(inst) === state.cmdLiveSponsorFilter
          );

    const secTotal = state.liveUniverse?.total_sec_equities_indexed || poolMap.size;
    $("cmd-results-count").textContent = state.remoteSearchLoading
      ? `Searching ${secTotal.toLocaleString("en-US")}+ live SEC & exchange securities...`
      : `Showing ${filtered.length} live matches (${secTotal.toLocaleString("en-US")}+ SEC equities indexed live)`;

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-cell">${
        state.remoteSearchLoading
          ? "Querying live SEC EDGAR & exchange symbology..."
          : `No live matches for "${escapeHtml(
              state.cmdSearchQuery
            )}". Click "Load Typed Symbol" below to query any US equity, mutual fund, ETF, or crypto pair directly.`
      }</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const inst of filtered) {
      const pinned = state.watchlist.includes(inst.symbol);
      const isSelected =
        state.commandTarget === "primary"
          ? inst.symbol === state.symbol
          : state.portfolioSymbols.includes(inst.symbol);

      const row = document.createElement("div");
      row.className = `cmd-row ${isSelected ? "selected" : ""}`;
      row.innerHTML = `
        <button type="button" class="pin-btn ${pinned ? "pinned" : ""}" title="${
        pinned ? "Unpin from Watchlist" : "Pin to Watchlist"
      }">
          <svg class="icon-14"><use href="#ic-pin"></use></svg>
        </button>
        <div class="cmd-sym">${escapeHtml(inst.symbol)}</div>
        <div class="cmd-title">${escapeHtml(inst.name)}</div>
        <div class="cmd-tags">
          <span class="cmd-tag">${escapeHtml(inst.issuer_or_industry)}</span>
          <span class="cmd-tag univ">${escapeHtml(inst.universe)}</span>
        </div>
      `;

      row.querySelector(".pin-btn").addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleWatchlistPin(inst.symbol);
      });

      row.addEventListener("click", async () => {
        closeCommandModal();
        if (state.commandTarget === "portfolio") {
          addSymbolToPortfolio(inst.symbol);
        } else {
          await selectPrimarySymbol(inst.symbol);
        }
      });

      frag.appendChild(row);
    }

    listEl.innerHTML = "";
    listEl.appendChild(frag);
  }

  /* =================== STRATEGY CARDS & PANELS =================== */

  function renderStrategyCards() {
    const wrap = $("strategy-cards");
    wrap.innerHTML = "";
    for (const strat of state.catalog.strategies) {
      const active = strat.id === state.strategyId;
      const card = document.createElement("div");
      card.className = `strat-card ${active ? "active" : ""}`;
      const dotColor = STRAT_COLORS[strat.id] || "#7aa7f7";
      card.innerHTML = `
        <div>
          <div class="strat-name">${escapeHtml(strat.name)}</div>
          <div class="strat-cat">${escapeHtml(strat.category)}</div>
        </div>
        <span class="strat-indicator" style="background:${dotColor}"></span>
      `;
      card.addEventListener("click", async () => {
        state.strategyId = strat.id;
        renderStrategyCards();
        await runBacktest();
      });
      wrap.appendChild(card);

      if (active) {
        $("bp-summary").textContent = strat.summary;
        $("bp-entry").textContent = strat.entry_rule;
        $("bp-exit").textContent = strat.exit_rule;
        $("bp-profile").textContent = `${strat.expected_profile} · Ideal: ${strat.ideal_regime}`;
      }
    }
  }

  function syncWorkspacePanelsUI() {
    const map = {
      kpis: "panel-lab-kpis",
      price: "panel-lab-price",
      equity: "panel-lab-equity",
      heatmap: "panel-lab-heatmap",
      blotter: "panel-lab-blotter",
    };
    let visibleCount = 0;
    for (const [key, domId] of Object.entries(map)) {
      const el = $(domId);
      const isVis = Boolean(state.visiblePanels[key]);
      if (isVis) visibleCount += 1;
      if (el) el.style.display = isVis ? "" : "none";
      const checkbox = document.querySelector(`input[data-panel-toggle="${key}"]`);
      if (checkbox) checkbox.checked = isVis;
    }
    $("visible-panels-count").textContent = `${visibleCount}/5`;
    localStorage.setItem("oxide_visible_panels_v3", JSON.stringify(state.visiblePanels));
    requestAnimationFrame(resizeAllCharts);
  }

  function syncLayerSwitchesUI() {
    for (const [k, val] of Object.entries(state.chartLayers)) {
      const cb = document.querySelector(`input[data-layer-toggle="${k}"]`);
      if (cb) cb.checked = Boolean(val);
    }
    for (const [k, val] of Object.entries(state.chartSubpanes)) {
      const cb = document.querySelector(`input[data-pane-toggle="${k}"]`);
      if (cb) cb.checked = Boolean(val);
    }
    renderPriceLegendStrip();
  }

  function renderPriceLegendStrip() {
    const strip = $("price-legend-strip");
    if (!strip) return;
    const items = [];
    if (state.chartLayers.emaFast) items.push(`<span class="leg-chip"><i class="dot" style="background:#38bdf8"></i>Fast EMA</span>`);
    if (state.chartLayers.emaSlow) items.push(`<span class="leg-chip"><i class="dot" style="background:#a78bfa"></i>Slow EMA</span>`);
    if (state.chartLayers.smaRegime) items.push(`<span class="leg-chip"><i class="dot" style="background:#f59e0b"></i>Macro SMA</span>`);
    if (state.chartLayers.bollinger) items.push(`<span class="leg-chip"><i class="dot" style="background:#94a3b8"></i>Bollinger Bands</span>`);
    if (state.chartLayers.donchian) items.push(`<span class="leg-chip"><i class="dot" style="background:#14b8a6"></i>Donchian Channel</span>`);
    if (state.chartLayers.markers) items.push(`<span class="leg-chip"><i class="dot dot-primary"></i>T+1 Entry/Exit Fills</span>`);
    const panes = [];
    if (state.chartSubpanes.volume) panes.push("Volume");
    if (state.chartSubpanes.rsi) panes.push("RSI");
    if (state.chartSubpanes.macd) panes.push("MACD");
    if (state.chartSubpanes.adxAtr) panes.push("ADX/ATR");
    if (panes.length > 0) {
      items.push(`<span class="leg-chip">Sub-Panes: <strong>${panes.join(" · ")}</strong></span>`);
    }
    strip.innerHTML = items.join("");
  }

  /* =================== TRADINGVIEW CHARTS & INTERACTIVE ZOOM GESTURES =================== */

  function buildMasterPriceChart(preserveLogicalRange = null) {
    if (state.charts.priceChart) {
      state.charts.priceChart.remove();
      state.charts.priceChart = null;
    }

    const activePaneCount =
      (state.chartSubpanes.volume ? 1 : 0) +
      (state.chartSubpanes.rsi ? 1 : 0) +
      (state.chartSubpanes.macd ? 1 : 0) +
      (state.chartSubpanes.adxAtr ? 1 : 0);

    const dynamicHeight = Math.min(760, 390 + activePaneCount * 95);
    const wrapEl = $("price-chart-wrap");
    if (wrapEl) wrapEl.style.height = `${dynamicHeight}px`;

    const priceEl = $("tv-price-chart");
    priceEl.innerHTML = "";
    const priceChart = LWC.createChart(priceEl, tvThemeOptions(state.chartDragMode === "pan"));

    const candleSeries = priceChart.addSeries(
      LWC.CandlestickSeries,
      {
        upColor: posHex(),
        downColor: negHex(),
        borderUpColor: posHex(),
        borderDownColor: negHex(),
        wickUpColor: posHex(),
        wickDownColor: negHex(),
      },
      0
    );

    const fastEmaSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#38bdf8", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.emaFast },
      0
    );
    const slowEmaSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#a78bfa", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.emaSlow },
      0
    );
    const smaRegimeSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#f59e0b", lineWidth: 1.8, lineStyle: LWC.LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.smaRegime },
      0
    );
    const bbUpperSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "rgba(148, 163, 184, 0.55)", lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.bollinger },
      0
    );
    const bbLowerSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "rgba(148, 163, 184, 0.55)", lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.bollinger },
      0
    );
    const donchianUpperSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "rgba(20, 184, 166, 0.75)", lineWidth: 1.2, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.donchian },
      0
    );
    const donchianLowerSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "rgba(20, 184, 166, 0.75)", lineWidth: 1.2, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.donchian },
      0
    );

    const markersPlugin = LWC.createSeriesMarkers(candleSeries, []);

    let nextPaneIdx = 1;
    const stretchFactors = [3.3];

    let volumeSeries = null;
    if (state.chartSubpanes.volume) {
      volumeSeries = priceChart.addSeries(
        LWC.HistogramSeries,
        { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false },
        nextPaneIdx
      );
      stretchFactors.push(0.85);
      nextPaneIdx += 1;
    }

    let rsiSeries = null;
    if (state.chartSubpanes.rsi) {
      rsiSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#f59e0b", lineWidth: 1.6, priceLineVisible: false },
        nextPaneIdx
      );
      stretchFactors.push(0.95);
      nextPaneIdx += 1;
    }

    let macdHistSeries = null;
    let macdLineSeries = null;
    let macdSignalSeries = null;
    if (state.chartSubpanes.macd) {
      macdHistSeries = priceChart.addSeries(
        LWC.HistogramSeries,
        { priceLineVisible: false, lastValueVisible: false },
        nextPaneIdx
      );
      macdLineSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#38bdf8", lineWidth: 1.4, priceLineVisible: false, lastValueVisible: false },
        nextPaneIdx
      );
      macdSignalSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#fb923c", lineWidth: 1.3, priceLineVisible: false, lastValueVisible: false },
        nextPaneIdx
      );
      stretchFactors.push(1.0);
      nextPaneIdx += 1;
    }

    let adxSeries = null;
    let atrSeries = null;
    if (state.chartSubpanes.adxAtr) {
      adxSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#a78bfa", lineWidth: 1.6, priceLineVisible: false },
        nextPaneIdx
      );
      atrSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#14b8a6", lineWidth: 1.3, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false },
        nextPaneIdx
      );
      stretchFactors.push(0.95);
      nextPaneIdx += 1;
    }

    if (typeof priceChart.panes === "function") {
      const panes = priceChart.panes();
      stretchFactors.forEach((factor, idx) => {
        panes[idx]?.setStretchFactor?.(factor);
      });
    }

    priceChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) return;
      syncDateInputsFromLogicalRange(range);
      if (state.syncingRange || !state.charts.equityChart) return;
      state.syncingRange = true;
      state.charts.equityChart.timeScale().setVisibleLogicalRange(range);
      state.syncingRange = false;
    });

    priceChart.subscribeCrosshairMove((param) => {
      if (!state.backtestResult) return;
      if (param && param.time) {
        renderPriceInspector(Number(param.time));
      } else {
        const candles = state.backtestResult.candles;
        if (candles && candles.length > 0) {
          renderPriceInspector(candles[candles.length - 1].timestamp);
        }
      }
    });

    Object.assign(state.charts, {
      priceChart,
      candleSeries,
      fastEmaSeries,
      slowEmaSeries,
      smaRegimeSeries,
      bbUpperSeries,
      bbLowerSeries,
      donchianUpperSeries,
      donchianLowerSeries,
      markersPlugin,
      volumeSeries,
      rsiSeries,
      macdHistSeries,
      macdLineSeries,
      macdSignalSeries,
      adxSeries,
      atrSeries,
    });

    if (state.backtestResult) {
      populateMasterPriceData(state.backtestResult, preserveLogicalRange);
    }
  }

  function initTradingViewCharts() {
    // 1. Clean Investor Dossier Chart
    const invChart = LWC.createChart($("tv-investor-chart"), tvThemeOptions(true));
    const investorCandleSeries = invChart.addSeries(LWC.CandlestickSeries, {
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    const investorSma50 = invChart.addSeries(LWC.LineSeries, {
      color: "#38bdf8",
      lineWidth: 1.9,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const investorSma120 = invChart.addSeries(LWC.LineSeries, {
      color: "#f59e0b",
      lineWidth: 1.8,
      lineStyle: LWC.LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    // 2. Pure Quant Terminal Price Chart
    buildMasterPriceChart();

    const eqEl = $("tv-equity-chart");
    const equityChart = LWC.createChart(eqEl, tvThemeOptions(true));
    const stratEqSeries = equityChart.addSeries(
      LWC.AreaSeries,
      { lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01), lineWidth: 2 },
      0
    );
    const benchEqSeries = equityChart.addSeries(
      LWC.LineSeries,
      { color: "#94a3b8", lineWidth: 1.5, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false },
      0
    );
    const drawdownSeries = equityChart.addSeries(
      LWC.AreaSeries,
      { lineColor: negHex(), topColor: negAlpha(0.04), bottomColor: negAlpha(0.32), lineWidth: 1.6, invertFilledArea: true },
      1
    );
    const rollingSharpeSeries = equityChart.addSeries(
      LWC.BaselineSeries,
      {
        baseValue: { type: "price", price: 0 },
        topLineColor: "#38bdf8",
        topFillColor1: "rgba(56, 189, 248, 0.22)",
        topFillColor2: "rgba(56, 189, 248, 0.02)",
        bottomLineColor: "#fb923c",
        bottomFillColor1: "rgba(251, 146, 60, 0.02)",
        bottomFillColor2: "rgba(251, 146, 60, 0.22)",
        lineWidth: 1.5,
      },
      2
    );

    if (typeof equityChart.panes === "function") {
      const panes = equityChart.panes();
      panes[0]?.setStretchFactor?.(2.4);
      panes[1]?.setStretchFactor?.(1.0);
      panes[2]?.setStretchFactor?.(1.0);
    }

    equityChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || state.syncingRange || !state.charts.priceChart) return;
      state.syncingRange = true;
      state.charts.priceChart.timeScale().setVisibleLogicalRange(range);
      state.syncingRange = false;
    });

    equityChart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) return;
      const eq = param.seriesData.get(stratEqSeries);
      const bm = param.seriesData.get(benchEqSeries);
      const dd = param.seriesData.get(drawdownSeries);
      const rs = param.seriesData.get(rollingSharpeSeries);
      if (eq) {
        $("hud-equity").innerHTML = `
          <span class="insp-item"><span class="insp-k">Date</span><span class="insp-v">${fmtTime(param.time)}</span></span>
          <span class="insp-item"><span class="insp-k">Strategy</span><span class="insp-v">${fmtUsd(eq.value, 2)}</span></span>
          <span class="insp-item"><span class="insp-k">Benchmark</span><span class="insp-v">${bm ? fmtUsd(bm.value, 2) : "—"}</span></span>
          <span class="insp-item"><span class="insp-k">Drawdown</span><span class="insp-v negative">${dd ? `${dd.value.toFixed(2)}%` : "0.00%"}</span></span>
          <span class="insp-item"><span class="insp-k">50B Sharpe</span><span class="insp-v">${rs && rs.value != null ? rs.value.toFixed(2) : "—"}</span></span>
        `;
      }
    });

    const portChart = LWC.createChart($("tv-portfolio-chart"), tvThemeOptions(true));
    const portEqSeries = portChart.addSeries(
      LWC.AreaSeries,
      { lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01), lineWidth: 2 },
      0
    );
    const portBenchSeries = portChart.addSeries(
      LWC.LineSeries,
      { color: "#94a3b8", lineWidth: 1.5, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false },
      0
    );
    const portDdSeries = portChart.addSeries(
      LWC.AreaSeries,
      { lineColor: negHex(), topColor: negAlpha(0.04), bottomColor: negAlpha(0.3), lineWidth: 1.5, invertFilledArea: true },
      1
    );
    if (typeof portChart.panes === "function") {
      const panes = portChart.panes();
      panes[0]?.setStretchFactor?.(2.5);
      panes[1]?.setStretchFactor?.(1.0);
    }

    const arenaChart = LWC.createChart($("tv-arena-chart"), tvThemeOptions(true));

    const livePriceChart = LWC.createChart($("tv-live-price-chart"), tvThemeOptions(true));
    const liveCandleSeries = livePriceChart.addSeries(LWC.CandlestickSeries, {
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    const liveFastSeries = livePriceChart.addSeries(LWC.LineSeries, {
      color: "#38bdf8",
      lineWidth: 1.8,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const liveSlowSeries = livePriceChart.addSeries(LWC.LineSeries, {
      color: "#a78bfa",
      lineWidth: 1.8,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const liveEqChart = LWC.createChart($("tv-live-equity-chart"), tvThemeOptions(true));
    const liveStratEq = liveEqChart.addSeries(LWC.AreaSeries, {
      lineColor: posHex(),
      topColor: posAlpha(0.24),
      bottomColor: posAlpha(0.01),
      lineWidth: 2,
    });
    const liveBenchEq = liveEqChart.addSeries(LWC.LineSeries, {
      color: "#94a3b8",
      lineWidth: 1.4,
      lineStyle: LWC.LineStyle.Dashed,
      priceLineVisible: false,
    });

    Object.assign(state.charts, {
      investorChart: invChart,
      investorCandleSeries,
      investorSma50,
      investorSma120,
      equityChart,
      stratEqSeries,
      benchEqSeries,
      drawdownSeries,
      rollingSharpeSeries,
      portfolioChart: portChart,
      portEqSeries,
      portBenchSeries,
      portDdSeries,
      arenaChart,
      arenaSeriesList: [],
      livePriceChart,
      liveCandleSeries,
      liveFastSeries,
      liveSlowSeries,
      liveStopPriceLine: null,
      liveEqChart,
      liveStratEq,
      liveBenchEq,
    });

    attachMasterPriceZoomGestures();
    attachTwoFingerPinchZoom(
      $("tv-investor-chart"),
      () => state.charts.investorChart,
      () => state.investorDossier?.candles?.length || 0
    );
    attachTwoFingerPinchZoom(
      $("tv-equity-chart"),
      () => state.charts.equityChart,
      () => state.backtestResult?.equity_curve?.length || 0
    );
    attachTwoFingerPinchZoom(
      $("tv-portfolio-chart"),
      () => state.charts.portfolioChart,
      () => state.portfolioReport?.equity_curve?.length || 0
    );
    attachTwoFingerPinchZoom(
      $("tv-arena-chart"),
      () => state.charts.arenaChart,
      () => state.arenaResult?.entries?.[0]?.equity_curve?.length || 0
    );
  }

  function coordToLogicalSafe(chart, xPx, plotWidth) {
    const ts = chart.timeScale();
    if (typeof ts.coordinateToLogical === "function") {
      const logical = ts.coordinateToLogical(xPx);
      if (logical != null && Number.isFinite(logical)) return logical;
    }
    const vr = ts.getVisibleLogicalRange();
    if (!vr) return 0;
    const ratio = Math.max(0, Math.min(1, xPx / Math.max(1, plotWidth)));
    return vr.from + ratio * (vr.to - vr.from);
  }

  function attachTwoFingerPinchZoom(el, getChart, getBarCount) {
    if (!el || el.dataset.pinchBound === "1") return;
    el.dataset.pinchBound = "1";

    let pinchStartDist = 0;
    let pinchStartRange = null;
    let pinchAnchorLogical = 0;

    el.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 2) return;
        const chart = getChart();
        const total = getBarCount();
        if (!chart || total < 5) return;
        const vr = chart.timeScale().getVisibleLogicalRange();
        if (!vr) return;

        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pinchStartDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        pinchStartRange = { from: vr.from, to: vr.to };
        const rect = el.getBoundingClientRect();
        const plotW = Math.max(80, rect.width - 68);
        const midX = Math.max(0, Math.min(plotW, (t0.clientX + t1.clientX) / 2 - rect.left));
        pinchAnchorLogical = vr.from + (midX / plotW) * (vr.to - vr.from);
      },
      { passive: false }
    );

    el.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches.length !== 2 || !pinchStartRange || pinchStartDist < 8) return;
        const chart = getChart();
        const total = getBarCount();
        if (!chart || total < 5) return;

        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const curDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const scale = pinchStartDist / curDist;
        const baseSpan = Math.max(5, pinchStartRange.to - pinchStartRange.from);
        const nextSpan = Math.max(6, Math.min(total * 1.12, baseSpan * scale));

        const rect = el.getBoundingClientRect();
        const plotW = Math.max(80, rect.width - 68);
        const midX = Math.max(0, Math.min(plotW, (t0.clientX + t1.clientX) / 2 - rect.left));
        const curRatio = midX / plotW;

        const nextFrom = Math.max(-2, pinchAnchorLogical - curRatio * nextSpan);
        const nextTo = Math.min(total + 3, nextFrom + nextSpan);
        clearPresetHighlight();
        chart.timeScale().setVisibleLogicalRange({ from: nextFrom, to: nextTo });
      },
      { passive: false }
    );

    const endPinch = () => {
      pinchStartDist = 0;
      pinchStartRange = null;
    };
    el.addEventListener("touchend", endPinch);
    el.addEventListener("touchcancel", endPinch);
  }

  function attachMasterPriceZoomGestures() {
    const wrap = $("price-chart-wrap");
    if (!wrap || wrap.dataset.zoomBound === "1") return;
    wrap.dataset.zoomBound = "1";

    attachTwoFingerPinchZoom(
      wrap,
      () => state.charts.priceChart,
      () => state.backtestResult?.candles?.length || 0
    );

    const marqueeEl = $("price-zoom-marquee");
    const badgeEl = $("price-zoom-badge");

    let draggingZoom = false;
    let shiftPanActive = false;
    let startX = 0;
    let panStartRange = null;
    let plotWidth = 1;

    wrap.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const chart = state.charts.priceChart;
      const candles = state.backtestResult?.candles;
      if (!chart || !candles || candles.length < 5) return;

      const rect = wrap.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      const relY = e.clientY - rect.top;
      plotWidth = Math.max(80, rect.width - 70);
      if (relX > plotWidth || relY > rect.height - 30) return;

      const wantZoom = state.chartDragMode === "zoom" ? !e.shiftKey : e.shiftKey;
      if (wantZoom) {
        draggingZoom = true;
        startX = Math.max(0, Math.min(plotWidth, relX));
      } else if (state.chartDragMode === "zoom" && e.shiftKey) {
        shiftPanActive = true;
        startX = relX;
        panStartRange = chart.timeScale().getVisibleLogicalRange();
      }
    });

    window.addEventListener("mousemove", (e) => {
      const chart = state.charts.priceChart;
      const candles = state.backtestResult?.candles;
      if (!chart || !candles || candles.length < 5) return;

      if (shiftPanActive && panStartRange) {
        const rect = wrap.getBoundingClientRect();
        const dx = e.clientX - rect.left - startX;
        const span = panStartRange.to - panStartRange.from;
        const shiftBars = (dx / Math.max(80, plotWidth)) * span;
        clearPresetHighlight();
        chart.timeScale().setVisibleLogicalRange({
          from: panStartRange.from - shiftBars,
          to: panStartRange.to - shiftBars,
        });
        return;
      }

      if (!draggingZoom) return;
      const rect = wrap.getBoundingClientRect();
      const curX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
      if (Math.abs(curX - startX) < 6) {
        marqueeEl.hidden = true;
        return;
      }

      const leftPx = Math.min(startX, curX);
      const rightPx = Math.max(startX, curX);
      marqueeEl.hidden = false;
      marqueeEl.style.left = `${leftPx}px`;
      marqueeEl.style.width = `${rightPx - leftPx}px`;

      const l0 = Math.max(0, Math.min(candles.length - 1, Math.floor(coordToLogicalSafe(chart, leftPx, plotWidth))));
      const l1 = Math.max(0, Math.min(candles.length - 1, Math.ceil(coordToLogicalSafe(chart, rightPx, plotWidth))));
      badgeEl.textContent = `${fmtIsoDate(candles[l0].timestamp)} -> ${fmtIsoDate(
        candles[l1].timestamp
      )} · ${Math.max(1, l1 - l0 + 1)} bars`;
    });

    window.addEventListener("mouseup", (e) => {
      if (shiftPanActive) {
        shiftPanActive = false;
        panStartRange = null;
        return;
      }
      if (!draggingZoom) return;
      draggingZoom = false;
      marqueeEl.hidden = true;

      const chart = state.charts.priceChart;
      const candles = state.backtestResult?.candles;
      if (!chart || !candles || candles.length < 5) return;

      const rect = wrap.getBoundingClientRect();
      const endX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
      if (Math.abs(endX - startX) < 10) return;

      const leftPx = Math.min(startX, endX);
      const rightPx = Math.max(startX, endX);
      let fromLog = coordToLogicalSafe(chart, leftPx, plotWidth);
      let toLog = coordToLogicalSafe(chart, rightPx, plotWidth);
      if (toLog - fromLog < 5) {
        const mid = (fromLog + toLog) / 2;
        fromLog = mid - 2.5;
        toLog = mid + 2.5;
      }
      clearPresetHighlight();
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(-1, fromLog - 0.5),
        to: Math.min(candles.length + 1, toLog + 0.5),
      });
    });

    wrap.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      const rect = wrap.getBoundingClientRect();
      if (e.clientX - rect.left > rect.width - 70 || e.clientY - rect.top > rect.height - 30) return;
      applyChartHorizonPreset("ALL");
    });
  }

  function resizeAllCharts() {
    const pairs = [
      [state.charts.investorChart, $("tv-investor-chart")],
      [state.charts.priceChart, $("tv-price-chart")],
      [state.charts.equityChart, $("tv-equity-chart")],
      [state.charts.portfolioChart, $("tv-portfolio-chart")],
      [state.charts.arenaChart, $("tv-arena-chart")],
      [state.charts.livePriceChart, $("tv-live-price-chart")],
      [state.charts.liveEqChart, $("tv-live-equity-chart")],
    ];
    for (const [chart, el] of pairs) {
      if (chart && el && el.clientWidth > 0 && el.clientHeight > 0) {
        chart.resize(el.clientWidth, el.clientHeight);
      }
    }
    if (state.backtestResult && state.activeRoute === "research") {
      drawMonteCarloCanvas(state.backtestResult.monte_carlo);
      drawTradeDistributionCanvas(state.backtestResult.trades);
    }
  }

  function zoomPriceChart(scaleFactor) {
    const ch = state.charts.priceChart;
    const candles = state.backtestResult?.candles;
    if (!ch || !candles || candles.length < 5) return;
    const ts = ch.timeScale();
    const cur = ts.getVisibleLogicalRange() || { from: 0, to: candles.length - 1 };
    const clampedSpan = Math.min(candles.length * 1.12, Math.max(6, (cur.to - cur.from) * scaleFactor));
    const center = (cur.from + cur.to) / 2;
    const nextFrom = Math.max(-2, center - clampedSpan / 2);
    clearPresetHighlight();
    ts.setVisibleLogicalRange({ from: nextFrom, to: Math.min(candles.length + 3, nextFrom + clampedSpan) });
  }

  function panPriceChart(direction) {
    const ch = state.charts.priceChart;
    const candles = state.backtestResult?.candles;
    if (!ch || !candles || candles.length < 5) return;
    const ts = ch.timeScale();
    const cur = ts.getVisibleLogicalRange() || { from: 0, to: candles.length - 1 };
    const span = Math.max(6, cur.to - cur.from);
    const delta = span * 0.28 * direction;
    let nextFrom = cur.from + delta;
    let nextTo = cur.to + delta;
    if (nextFrom < -2) {
      nextFrom = -2;
      nextTo = nextFrom + span;
    }
    if (nextTo > candles.length + 2) {
      nextTo = candles.length + 2;
      nextFrom = nextTo - span;
    }
    clearPresetHighlight();
    ts.setVisibleLogicalRange({ from: nextFrom, to: nextTo });
  }

  function clearPresetHighlight() {
    document.querySelectorAll("#chart-range-presets .seg-item").forEach((b) => b.classList.remove("active"));
  }

  function applyChartHorizonPreset(code) {
    const ch = state.charts.priceChart;
    const candles = state.backtestResult?.candles;
    if (!ch || !candles || candles.length === 0) return;

    document
      .querySelectorAll("#chart-range-presets .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.range === code));

    if (code === "ALL") {
      ch.timeScale().fitContent();
      state.charts.equityChart?.timeScale().fitContent();
      return;
    }

    const lastTs = candles[candles.length - 1].timestamp;
    const lastDate = new Date(lastTs * 1000);
    let cutoffSec = candles[0].timestamp;
    if (code === "1M") cutoffSec = lastTs - 31 * 86400;
    else if (code === "3M") cutoffSec = lastTs - 92 * 86400;
    else if (code === "6M") cutoffSec = lastTs - 183 * 86400;
    else if (code === "1Y") cutoffSec = lastTs - 366 * 86400;
    else if (code === "YTD") cutoffSec = Math.floor(Date.UTC(lastDate.getUTCFullYear(), 0, 1) / 1000);

    let startIdx = candles.findIndex((c) => c.timestamp >= cutoffSec);
    if (startIdx < 0) startIdx = 0;
    ch.timeScale().setVisibleLogicalRange({ from: Math.max(0, startIdx - 1), to: candles.length + 1 });
  }

  function applyExactDateWindow() {
    const ch = state.charts.priceChart;
    const candles = state.backtestResult?.candles;
    if (!ch || !candles || candles.length === 0) return;

    const fromStr = $("chart-date-from").value;
    const toStr = $("chart-date-to").value;
    if (!fromStr && !toStr) return;

    const fromSec = fromStr ? Math.floor(new Date(`${fromStr}T00:00:00Z`).getTime() / 1000) : candles[0].timestamp;
    const toSec = toStr
      ? Math.floor(new Date(`${toStr}T23:59:59Z`).getTime() / 1000)
      : candles[candles.length - 1].timestamp;

    const lo = Math.min(fromSec, toSec);
    const hi = Math.max(fromSec, toSec);

    let startIdx = candles.findIndex((c) => c.timestamp >= lo);
    if (startIdx < 0) startIdx = 0;
    let endIdx = candles.length - 1;
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].timestamp <= hi) {
        endIdx = i;
        break;
      }
    }
    if (endIdx <= startIdx) endIdx = Math.min(candles.length - 1, startIdx + 8);

    clearPresetHighlight();
    ch.timeScale().setVisibleLogicalRange({
      from: Math.max(0, startIdx - 1),
      to: Math.min(candles.length + 1, endIdx + 1),
    });
    renderPriceInspector(candles[endIdx].timestamp);
  }

  function syncDateInputsFromLogicalRange(range) {
    const candles = state.backtestResult?.candles;
    if (!candles || candles.length === 0 || !range) return;
    const i0 = Math.max(0, Math.min(candles.length - 1, Math.floor(range.from)));
    const i1 = Math.max(0, Math.min(candles.length - 1, Math.ceil(range.to)));
    const fromEl = $("chart-date-from");
    const toEl = $("chart-date-to");
    if (fromEl && document.activeElement !== fromEl) fromEl.value = fmtIsoDate(candles[i0].timestamp);
    if (toEl && document.activeElement !== toEl) toEl.value = fmtIsoDate(candles[i1].timestamp);
    const resetFloatBtn = $("btn-floating-reset-zoom");
    if (resetFloatBtn) {
      resetFloatBtn.hidden = !(range.to - range.from < candles.length * 0.93);
    }
  }

  function zoomToTradeWindow(trade) {
    const candles = state.backtestResult?.candles;
    const ch = state.charts.priceChart;
    if (!candles || !ch || !trade) return;
    const entryIdx = candles.findIndex((c) => c.timestamp >= trade.entry_time);
    const exitIdx = candles.findIndex((c) => c.timestamp >= trade.exit_time);
    if (entryIdx < 0) return;
    const from = Math.max(0, entryIdx - 16);
    const to = Math.min(candles.length + 1, (exitIdx >= entryIdx ? exitIdx : entryIdx + 10) + 16);
    if (!state.visiblePanels.price) {
      state.visiblePanels.price = true;
      syncWorkspacePanelsUI();
    }
    clearPresetHighlight();
    ch.timeScale().setVisibleLogicalRange({ from, to });
    renderPriceInspector(candles[entryIdx].timestamp);
    $("panel-lab-price")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function renderPriceInspector(ts) {
    const bar = state.candleByTs.get(ts);
    if (!bar) return;
    const prevClose = state.prevCloseByTs.get(ts) || bar.open;
    const chgPct = prevClose > 0 ? ((bar.close - prevClose) / prevClose) * 100 : 0;
    const rangePct = bar.low > 0 ? ((bar.high - bar.low) / bar.low) * 100 : 0;
    const ind = state.indicatorByTs.get(ts);
    const chgCls = chgPct >= 0 ? "positive" : "negative";

    const parts = [
      `<span class="insp-item"><span class="insp-k">Date</span><span class="insp-v">${fmtTime(ts)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">O</span><span class="insp-v">${fmtPrice(bar.open)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">H</span><span class="insp-v">${fmtPrice(bar.high)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">L</span><span class="insp-v">${fmtPrice(bar.low)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">C</span><span class="insp-v ${chgCls}">${fmtPrice(bar.close)} (${fmtPct(chgPct)})</span></span>`,
      `<span class="insp-item"><span class="insp-k">Rng</span><span class="insp-v">${rangePct.toFixed(2)}%</span></span>`,
      `<span class="insp-item"><span class="insp-k">Vol</span><span class="insp-v">${fmtVol(bar.volume)}</span></span>`,
    ];

    if (ind) {
      if (ind.ema_fast != null) parts.push(`<span class="insp-item"><span class="insp-k">EMA-F</span><span class="insp-v" style="color:#38bdf8">${fmtPrice(ind.ema_fast)}</span></span>`);
      if (ind.ema_slow != null) parts.push(`<span class="insp-item"><span class="insp-k">EMA-S</span><span class="insp-v" style="color:#a78bfa">${fmtPrice(ind.ema_slow)}</span></span>`);
      if (ind.rsi != null) parts.push(`<span class="insp-item"><span class="insp-k">RSI</span><span class="insp-v">${ind.rsi.toFixed(1)}</span></span>`);
      if (ind.macd_hist != null) parts.push(`<span class="insp-item"><span class="insp-k">MACD-H</span><span class="insp-v">${ind.macd_hist.toFixed(3)}</span></span>`);
      if (ind.adx != null && ind.atr != null) parts.push(`<span class="insp-item"><span class="insp-k">ADX/ATR</span><span class="insp-v">${ind.adx.toFixed(1)} / ${fmtPrice(ind.atr)}</span></span>`);
    }
    $("hud-price").innerHTML = parts.join("");
  }

  /* =================== PURE QUANT BACKTEST EXECUTION & TEAR-SHEET =================== */

  async function runBacktest() {
    const btn = $("btn-run-primary");
    if (btn) btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let resData;

      if (state.runtimeMode === "server") {
        const resp = await fetch(`${ASSET_PREFIX}api/backtest`, {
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
        resData = await resp.json();
      } else {
        let candles = state.customCandles;
        let source = state.customSource || "Imported OHLCV CSV (WASM)";
        if (!candles || candles.length < 30) {
          const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);
          candles = ds.candles;
          source = ds.source;
        }
        resData = JSON.parse(
          state.wasm.wasm_run_backtest_json(
            JSON.stringify({
              symbol: state.symbol,
              timeframe: state.timeframe,
              data_source: source,
              candles,
              strategy_id: state.strategyId,
              params,
              risk,
            })
          )
        );
      }

      state.backtestResult = resData;
      indexBacktestTelemetry(resData);
      renderTearSheetLab(resData);
      renderRiskAndWalkForward(resData);
      renderQuantFrictionAndDistribution(resData);
    } catch (err) {
      $("global-datasource").textContent = `Backtest error: ${err.message || err}`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function indexBacktestTelemetry(res) {
    state.candleByTs.clear();
    state.prevCloseByTs.clear();
    state.indicatorByTs.clear();
    const candles = res.candles || [];
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      state.candleByTs.set(c.timestamp, c);
      state.prevCloseByTs.set(c.timestamp, i > 0 ? candles[i - 1].close : c.open);
    }
    for (const ind of res.indicators || []) {
      state.indicatorByTs.set(ind.timestamp, ind);
    }
  }

  function renderTearSheetLab(res) {
    const m = res.metrics;
    const isCrypto = isCryptoSymbol(res.symbol);

    $("global-datasource").textContent = `${res.data_source} (${res.candles.length} bars)`;
    $("strip-instrument-title").textContent = `${res.symbol} — ${res.instrument_name}`;
    $("strip-ann-factor").textContent = isCrypto ? "Sqrt(365.25)" : "Sqrt(252)";

    const lastInd = res.indicators[res.indicators.length - 1];
    if (lastInd) {
      const regMap = {
        trending_bull: "Trending Bull",
        trending_bear: "Trending Bear",
        ranging: "Mean-Reverting Range",
        volatility_squeeze: "Volatility Squeeze",
        high_volatility: "High-Vol Shock",
      };
      $("header-regime-val").textContent = regMap[lastInd.regime] || lastInd.regime;
    }

    const retEl = $("kpi-return");
    retEl.textContent = `${fmtPct(m.total_return_pct)} (${fmtUsd(m.final_equity, 0)})`;
    retEl.className = `kpi-value ${m.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("kpi-alpha").textContent = `B&H: ${fmtPct(m.benchmark_return_pct)} | Alpha: ${fmtPct(m.alpha_pct)}`;

    const srEl = $("kpi-sharpe");
    srEl.textContent = m.sharpe_ratio.toFixed(2);
    srEl.className = `kpi-value ${m.sharpe_ratio >= 0.8 ? "positive" : ""}`;
    $("kpi-dsr-badge").textContent = `DSR ${m.deflated_sharpe_pct.toFixed(0)}%`;
    $("kpi-sortino").textContent = `Sortino: ${m.sortino_ratio.toFixed(2)} | Vol: ${m.annualized_volatility_pct.toFixed(1)}%`;

    const cagrEl = $("kpi-cagr");
    cagrEl.textContent = fmtPct(m.cagr_pct);
    cagrEl.className = `kpi-value ${m.cagr_pct >= 0 ? "positive" : "negative"}`;
    $("kpi-beta-ir").textContent = `Beta: ${m.beta.toFixed(2)} | Info Ratio: ${m.information_ratio.toFixed(2)}`;

    $("kpi-dd").textContent = `-${Math.abs(m.max_drawdown_pct).toFixed(2)}%`;
    $("kpi-dd-dur").textContent = `Longest Underwater: ${m.max_drawdown_duration_bars} bars | Ulcer: ${m.ulcer_index.toFixed(2)}`;

    $("kpi-cvar").textContent = `-${Math.abs(m.cvar_95_pct).toFixed(2)}%`;
    $("kpi-var-skew").textContent = `VaR 95%: -${Math.abs(m.var_95_pct).toFixed(2)}% | Skew: ${m.return_skewness.toFixed(2)}`;

    $("kpi-win-pf").textContent = `${m.win_rate_pct.toFixed(1)}% / ${m.profit_factor.toFixed(2)}x`;
    $("kpi-trades-fees").textContent = `${m.total_trades} trades | Cost: ${fmtUsd(m.total_fees_usd, 0)} (${m.avg_impact_bps.toFixed(1)} bps)`;

    $("lab-price-title").textContent = `${res.symbol} (${res.timeframe.toUpperCase()}) — ${res.strategy_name}`;

    populateMasterPriceData(res, null);

    const eqData = res.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity }));
    const bmData = res.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity }));
    const ddData = res.equity_curve.map((e) => ({ time: e.timestamp, value: -e.drawdown_pct }));
    const rsData = res.rolling_metrics
      .filter((r) => r.rolling_sharpe != null)
      .map((r) => ({ time: r.timestamp, value: r.rolling_sharpe }));

    state.charts.stratEqSeries.applyOptions({ lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01) });
    state.charts.drawdownSeries.applyOptions({ lineColor: negHex(), topColor: negAlpha(0.04), bottomColor: negAlpha(0.32) });
    state.charts.stratEqSeries.setData(eqData);
    state.charts.benchEqSeries.setData(bmData);
    state.charts.drawdownSeries.setData(ddData);
    state.charts.rollingSharpeSeries.setData(rsData);
    state.charts.equityChart.priceScale("right").applyOptions({
      mode: state.equityLogScale ? LWC.PriceScaleMode.Logarithmic : LWC.PriceScaleMode.Normal,
    });
    state.charts.equityChart.timeScale().fitContent();

    renderMonthlyHeatmap(res.monthly_returns);
    renderTradeBlotter(res.trades);
  }

  function populateMasterPriceData(res, preserveLogicalRange) {
    const ch = state.charts;
    if (!ch.priceChart || !ch.candleSeries) return;

    ch.candleSeries.applyOptions({
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    ch.candleSeries.setData(
      res.candles.map((c) => ({
        time: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    const fastData = [];
    const slowData = [];
    const smaData = [];
    const bbUp = [];
    const bbLo = [];
    const dcUp = [];
    const dcLo = [];
    const rsiData = [];
    const macdHist = [];
    const macdLine = [];
    const macdSig = [];
    const adxData = [];
    const atrData = [];

    for (const ind of res.indicators) {
      const t = ind.timestamp;
      if (ind.ema_fast != null) fastData.push({ time: t, value: ind.ema_fast });
      if (ind.ema_slow != null) slowData.push({ time: t, value: ind.ema_slow });
      if (ind.sma_regime != null) smaData.push({ time: t, value: ind.sma_regime });
      if (ind.bb_upper != null) bbUp.push({ time: t, value: ind.bb_upper });
      if (ind.bb_lower != null) bbLo.push({ time: t, value: ind.bb_lower });
      if (ind.donchian_upper != null) dcUp.push({ time: t, value: ind.donchian_upper });
      if (ind.donchian_lower != null) dcLo.push({ time: t, value: ind.donchian_lower });
      if (ind.rsi != null) rsiData.push({ time: t, value: ind.rsi });
      if (ind.macd_hist != null) {
        macdHist.push({
          time: t,
          value: ind.macd_hist,
          color: ind.macd_hist >= 0 ? posAlpha(0.65) : negAlpha(0.65),
        });
      }
      if (ind.macd_line != null) macdLine.push({ time: t, value: ind.macd_line });
      if (ind.macd_signal != null) macdSig.push({ time: t, value: ind.macd_signal });
      if (ind.adx != null) adxData.push({ time: t, value: ind.adx });
      if (ind.atr != null) atrData.push({ time: t, value: ind.atr });
    }

    ch.fastEmaSeries.setData(fastData);
    ch.slowEmaSeries.setData(slowData);
    ch.smaRegimeSeries.setData(smaData);
    ch.bbUpperSeries.setData(bbUp);
    ch.bbLowerSeries.setData(bbLo);
    ch.donchianUpperSeries.setData(dcUp);
    ch.donchianLowerSeries.setData(dcLo);

    if (ch.volumeSeries) {
      ch.volumeSeries.setData(
        res.candles.map((c) => ({
          time: c.timestamp,
          value: c.volume,
          color: c.close >= c.open ? posAlpha(0.45) : negAlpha(0.45),
        }))
      );
    }
    if (ch.rsiSeries) ch.rsiSeries.setData(rsiData);
    if (ch.macdHistSeries) ch.macdHistSeries.setData(macdHist);
    if (ch.macdLineSeries) ch.macdLineSeries.setData(macdLine);
    if (ch.macdSignalSeries) ch.macdSignalSeries.setData(macdSig);
    if (ch.adxSeries) ch.adxSeries.setData(adxData);
    if (ch.atrSeries) ch.atrSeries.setData(atrData);

    updatePriceMarkers(res);

    if (preserveLogicalRange) {
      ch.priceChart.timeScale().setVisibleLogicalRange(preserveLogicalRange);
    } else {
      document
        .querySelectorAll("#chart-range-presets .seg-item")
        .forEach((b) => b.classList.toggle("active", b.dataset.range === "ALL"));
      ch.priceChart.timeScale().fitContent();
    }

    if (res.candles.length > 0) {
      $("chart-date-from").value = fmtIsoDate(res.candles[0].timestamp);
      $("chart-date-to").value = fmtIsoDate(res.candles[res.candles.length - 1].timestamp);
      renderPriceInspector(res.candles[res.candles.length - 1].timestamp);
    }
  }

  function updatePriceMarkers(res) {
    if (!state.charts.markersPlugin || !res) return;
    const markers = [];
    if (state.chartLayers.markers) {
      for (const tr of res.trades) {
        markers.push({
          time: tr.entry_time,
          position: "belowBar",
          color: posHex(),
          shape: "arrowUp",
          text: `BUY ${fmtPrice(tr.entry_price)}`,
        });
        markers.push({
          time: tr.exit_time,
          position: "aboveBar",
          color: tr.net_pnl >= 0 ? posHex() : negHex(),
          shape: "arrowDown",
          text: `${tr.net_pnl >= 0 ? "+" : ""}${tr.return_pct.toFixed(1)}%`,
        });
      }
    }
    if (state.chartLayers.oosSplit && res.walk_forward?.split_timestamp) {
      markers.push({
        time: res.walk_forward.split_timestamp,
        position: "aboveBar",
        color: "#f59e0b",
        shape: "circle",
        text: "70/30 OOS SPLIT",
      });
    }
    markers.sort((a, b) => a.time - b.time);
    state.charts.markersPlugin.setMarkers(markers);
  }

  function applyOverlayVisibilities() {
    const ch = state.charts;
    if (!ch.priceChart) return;
    ch.fastEmaSeries?.applyOptions({ visible: state.chartLayers.emaFast });
    ch.slowEmaSeries?.applyOptions({ visible: state.chartLayers.emaSlow });
    ch.smaRegimeSeries?.applyOptions({ visible: state.chartLayers.smaRegime });
    ch.bbUpperSeries?.applyOptions({ visible: state.chartLayers.bollinger });
    ch.bbLowerSeries?.applyOptions({ visible: state.chartLayers.bollinger });
    ch.donchianUpperSeries?.applyOptions({ visible: state.chartLayers.donchian });
    ch.donchianLowerSeries?.applyOptions({ visible: state.chartLayers.donchian });
    if (state.backtestResult) updatePriceMarkers(state.backtestResult);
    renderPriceLegendStrip();
  }

  function renderMonthlyHeatmap(rows) {
    const table = $("monthly-heatmap-table");
    if (!rows || rows.length === 0) {
      table.innerHTML = `<tr><td class="empty-cell">Insufficient calendar history for monthly distribution</td></tr>`;
      return;
    }
    let html = `<thead><tr><th>Year</th>${MONTH_NAMES.map((m) => `<th>${m}</th>`).join("")}<th>YTD</th></tr></thead><tbody>`;
    for (const r of rows) {
      html += `<tr><td class="yr-col">${r.year}</td>`;
      for (let m = 0; m < 12; m++) {
        const val = r.months[m];
        if (val == null) {
          html += `<td style="color:var(--text-muted)">—</td>`;
        } else {
          const intensity = Math.min(0.45, Math.max(0.08, Math.abs(val) / 14));
          const bg = val >= 0 ? posAlpha(intensity) : negAlpha(intensity);
          const fg = val >= 0 ? posHex() : negHex();
          html += `<td style="background:${bg};color:${fg};font-weight:500">${val >= 0 ? "+" : ""}${val.toFixed(1)}%</td>`;
        }
      }
      html += `<td class="${r.ytd_pct >= 0 ? "positive" : "negative"}" style="font-weight:600">${fmtPct(r.ytd_pct)}</td></tr>`;
    }
    table.innerHTML = `${html}</tbody>`;
  }

  function renderTradeBlotter(trades) {
    const tbody = $("blotter-tbody");
    const filtered = (trades || []).filter((t) => {
      if (state.tradeFilter === "win") return t.net_pnl >= 0;
      if (state.tradeFilter === "loss") return t.net_pnl < 0;
      return true;
    });
    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No completed round-trip trades match the active filter.</td></tr>`;
      return;
    }
    tbody.innerHTML = "";
    for (const tr of [...filtered].reverse()) {
      const cls = tr.net_pnl >= 0 ? "positive" : "negative";
      const row = document.createElement("tr");
      row.title = "Click to zoom price chart directly to this trade window";
      row.innerHTML = `
        <td class="mono-val">#${tr.id}</td>
        <td class="mono-val">${fmtTime(tr.signal_time)} &rarr; ${fmtTime(tr.entry_time)}</td>
        <td class="num-col">${fmtPrice(tr.entry_price)} &rarr; ${fmtPrice(tr.exit_price)}</td>
        <td class="num-col">${tr.quantity.toFixed(3)} (${fmtUsd(tr.notional, 0)})</td>
        <td class="num-col">${tr.bars_held}B</td>
        <td class="num-col">${tr.slippage_impact_bps.toFixed(1)} bps</td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtUsd(tr.net_pnl, 2)}</td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtPct(tr.return_pct)}</td>
        <td>
          <div style="font-size:11.5px">${escapeHtml(tr.entry_reason)}</div>
          <div style="font-size:11px;color:var(--text-muted)">Exit: ${escapeHtml(tr.exit_reason)}</div>
        </td>
      `;
      row.addEventListener("click", () => zoomToTradeWindow(tr));
      tbody.appendChild(row);
    }
  }

  /* =================== PORTFOLIO & MARKOWITZ STUDIO =================== */

  function renderPortfolioBasketTags() {
    const wrap = $("portfolio-basket-tags");
    if (!wrap) return;
    wrap.innerHTML = "";
    for (const sym of state.portfolioSymbols) {
      const meta = getInstrumentMeta(sym);
      const tag = document.createElement("div");
      tag.className = "basket-tag";
      tag.innerHTML = `
        <strong>${escapeHtml(sym)}</strong>
        <span>${escapeHtml(meta.universe)}</span>
        <button type="button" class="basket-remove" title="Remove ${escapeHtml(sym)}">
          <svg class="icon-13"><use href="#ic-close"></use></svg>
        </button>
      `;
      tag.querySelector(".basket-remove").addEventListener("click", () => {
        if (state.portfolioSymbols.length <= 2) return;
        state.portfolioSymbols = state.portfolioSymbols.filter((s) => s !== sym);
        document.querySelectorAll("#portfolio-presets .preset-chip").forEach((b) => b.classList.remove("active"));
        renderPortfolioBasketTags();
      });
      wrap.appendChild(tag);
    }
  }

  function addSymbolToPortfolio(symbol) {
    const clean = symbol.trim().toUpperCase();
    if (!clean || state.portfolioSymbols.includes(clean)) return;
    if (state.portfolioSymbols.length >= 8) state.portfolioSymbols.shift();
    state.portfolioSymbols.push(clean);
    document.querySelectorAll("#portfolio-presets .preset-chip").forEach((b) => b.classList.remove("active"));
    renderPortfolioBasketTags();
    if (state.activeRoute === "portfolio") runPortfolioEngine();
  }

  async function runPortfolioEngine() {
    if (state.portfolioSymbols.length < 2) return;
    const btn = $("btn-run-portfolio");
    if (btn) btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let report;

      if (state.runtimeMode === "server") {
        const resp = await fetch(`${ASSET_PREFIX}api/portfolio`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbols: state.portfolioSymbols,
            limit: state.limit,
            twelve_data_key: state.twelveDataKey || null,
            allocation_mode: state.portfolioMode,
            rebalance_cadence: state.portfolioCadence,
            strategy_id: state.strategyId,
            params,
            risk,
          }),
        });
        if (!resp.ok) throw new Error(await resp.text());
        report = await resp.json();
      } else {
        const datasets = await Promise.all(
          state.portfolioSymbols.map((sym) => loadWasmMarketDataset(sym, "1d", state.limit))
        );
        report = JSON.parse(
          state.wasm.wasm_run_portfolio_json(
            JSON.stringify({
              assets: datasets.map((ds) => {
                const meta = getInstrumentMeta(ds.symbol);
                return {
                  symbol: ds.symbol,
                  name: meta.name,
                  universe: meta.universe,
                  issuer_or_industry: meta.issuer_or_industry,
                  candles: ds.candles,
                };
              }),
              allocation_mode: state.portfolioMode,
              rebalance_cadence: state.portfolioCadence,
              strategy_id: state.strategyId,
              params,
              risk,
            })
          )
        );
      }

      state.portfolioReport = report;
      renderPortfolioReport(report);
      runPortfolioMastersAudit();
    } catch (err) {
      $("port-kpi-ret").textContent = "Error";
      $("port-kpi-eq").textContent = String(err.message || err);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function renderPortfolioReport(rep) {
    const m = rep.metrics;
    const retEl = $("port-kpi-ret");
    retEl.textContent = fmtPct(m.total_return_pct);
    retEl.className = `kpi-value ${m.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("port-kpi-eq").textContent = `Final Equity: ${fmtUsd(m.final_equity, 0)} (1/N B&H: ${fmtPct(m.benchmark_return_pct)})`;

    $("port-kpi-sharpe").textContent = m.sharpe_ratio.toFixed(2);
    $("port-kpi-sortino").textContent = `Sortino: ${m.sortino_ratio.toFixed(2)} | Calmar: ${m.calmar_ratio.toFixed(2)}`;
    $("port-kpi-vol").textContent = `${m.annualized_volatility_pct.toFixed(2)}%`;
    $("port-kpi-wvol").textContent = `Standalone Weighted Vol: ${rep.weighted_avg_asset_vol_pct.toFixed(2)}%`;
    $("port-kpi-div").textContent = `-${rep.diversification_benefit_pct.toFixed(1)}% Vol`;
    $("port-kpi-dd").textContent = `-${Math.abs(m.max_drawdown_pct).toFixed(2)}%`;
    $("port-kpi-cvar").textContent = `95% Tail CVaR: -${Math.abs(m.cvar_95_pct).toFixed(2)}%`;
    $("port-kpi-bars").textContent = `${rep.total_rebalances ?? 0} Rebalances (${rep.aligned_bars}D)`;
    $("port-kpi-cagr").textContent = `Turnover Cost: ${fmtUsd(rep.turnover_fees_usd ?? m.total_fees_usd, 2)} | CAGR: ${fmtPct(m.cagr_pct)}`;

    if (state.charts.portfolioChart) {
      state.charts.portEqSeries.applyOptions({ lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01) });
      state.charts.portDdSeries.applyOptions({ lineColor: negHex(), topColor: negAlpha(0.04), bottomColor: negAlpha(0.3) });
      state.charts.portEqSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity })));
      state.charts.portBenchSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity })));
      state.charts.portDdSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: -e.drawdown_pct })));
      state.charts.portfolioChart.timeScale().fitContent();
      requestAnimationFrame(resizeAllCharts);
    }

    $("portfolio-attr-tbody").innerHTML = rep.attributions
      .map((a) => {
        const retCls = a.asset_return_pct >= 0 ? "positive" : "negative";
        const cCls = a.return_contribution_pct >= 0 ? "positive" : "negative";
        return `
          <tr>
            <td class="mono-val" style="font-weight:600">${escapeHtml(a.symbol)}</td>
            <td>
              <div>${escapeHtml(a.name)}</div>
              <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(a.sector_label)}</div>
            </td>
            <td class="num-col" style="font-weight:600">${a.weight_pct.toFixed(1)}%</td>
            <td class="num-col ${retCls}">${fmtPct(a.asset_return_pct)}</td>
            <td class="num-col">${a.annualized_volatility_pct.toFixed(1)}%</td>
            <td class="num-col">${a.standalone_sharpe.toFixed(2)}</td>
            <td class="num-col ${cCls}" style="font-weight:600">${fmtPct(a.return_contribution_pct)}</td>
          </tr>
        `;
      })
      .join("");

    renderPortfolioCorrelation(rep);
  }

  function renderPortfolioCorrelation(rep) {
    const wrap = $("portfolio-corr-wrap");
    const syms = rep.symbols;
    const mat = rep.correlation_matrix;
    if (!syms || !mat || syms.length === 0) return;

    let html = `<table class="corr-table"><thead><tr><th></th>${syms.map((s) => `<th>${escapeHtml(s)}</th>`).join("")}</tr></thead><tbody>`;
    for (let i = 0; i < syms.length; i++) {
      html += `<tr><th style="text-align:left">${escapeHtml(syms[i])}</th>`;
      for (let j = 0; j < syms.length; j++) {
        const val = mat[i][j];
        let bg = "var(--bg-elevated)";
        let fg = "var(--text-primary)";
        if (i === j) {
          bg = "var(--bg-tonal-strong)";
          fg = "var(--accent-primary)";
        } else if (val >= 0) {
          bg = `rgba(122, 167, 247, ${(Math.abs(val) * 0.34).toFixed(2)})`;
        } else {
          bg = posAlpha((Math.abs(val) * 0.36).toFixed(2));
          fg = posHex();
        }
        html += `<td style="background:${bg};color:${fg}">${val.toFixed(2)}</td>`;
      }
      html += `</tr>`;
    }
    wrap.innerHTML = `${html}</tbody></table>`;
  }

  /* =================== WALK-FORWARD, OPTIMIZER & 5-STRATEGY MATRIX =================== */

  function renderRiskAndWalkForward(res) {
    const wf = res.walk_forward;
    const mc = res.monte_carlo;
    const sens = res.sensitivity;

    $("wf-verdict-badge").textContent = wf.verdict;
    $("wf-verdict-badge").className = `kpi-value ${
      wf.verdict === "ROBUST" || wf.verdict === "STABLE"
        ? "positive"
        : wf.verdict === "OVERFIT_WARNING"
        ? "negative"
        : ""
    }`;

    $("wf-is-ret").textContent = fmtPct(wf.in_sample_metrics.total_return_pct);
    $("wf-is-sub").textContent = `Sharpe: ${wf.in_sample_metrics.sharpe_ratio.toFixed(2)} | DD: -${wf.in_sample_metrics.max_drawdown_pct.toFixed(1)}%`;

    const oosEl = $("wf-oos-ret");
    oosEl.textContent = fmtPct(wf.out_of_sample_metrics.total_return_pct);
    oosEl.className = `kpi-value ${wf.out_of_sample_metrics.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("wf-oos-sub").textContent = `Sharpe: ${wf.out_of_sample_metrics.sharpe_ratio.toFixed(2)} | DD: -${wf.out_of_sample_metrics.max_drawdown_pct.toFixed(1)}%`;

    $("sens-score").textContent = `${sens.profitable_neighbors_pct.toFixed(0)}% Profitable`;
    $("sens-verdict").textContent = `Plateau: ${sens.plateau_verdict}`;
    $("mc-median").textContent = fmtUsd(mc.median_final_equity, 0);
    $("mc-prob").textContent = `Prob. of Profit: ${mc.prob_profit_pct.toFixed(1)}%`;
    $("mc-p5").textContent = `P5: ${fmtUsd(mc.p5_final_equity, 0)}`;
    $("mc-p95").textContent = `P95: ${fmtUsd(mc.p95_final_equity, 0)}`;
    $("mc-tail-dd").textContent = `-${mc.p95_max_drawdown_pct.toFixed(2)}%`;
    $("wf-summary-text").textContent = wf.summary;

    renderSensitivityGrid(sens);
    drawMonteCarloCanvas(mc);
  }

  async function runWalkForwardOptimizer() {
    const btn = $("btn-run-optimizer");
    btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let report;

      if (state.runtimeMode === "server") {
        const resp = await fetch(`${ASSET_PREFIX}api/optimize`, {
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
        report = await resp.json();
      } else {
        let candles = state.customCandles;
        if (!candles || candles.length < 50) {
          const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);
          candles = ds.candles;
        }
        report = JSON.parse(
          state.wasm.wasm_optimize_strategy_json(
            JSON.stringify({
              symbol: state.symbol,
              candles,
              strategy_id: state.strategyId,
              objective: state.optimizerObjective,
              params,
              risk,
            })
          )
        );
      }

      state.optimizerReport = report;
      renderOptimizerCandidates(report);
    } catch (err) {
      $("optimizer-tbody").innerHTML = `<tr><td colspan="9" class="empty-cell">Optimization error: ${escapeHtml(err.message || err)}</td></tr>`;
    } finally {
      btn.disabled = false;
    }
  }

  function renderOptimizerCandidates(report) {
    const tbody = $("optimizer-tbody");
    if (!report || !report.top_candidates || report.top_candidates.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No parameter sets met minimum trade count on ${escapeHtml(state.symbol)}.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    for (const c of report.top_candidates) {
      const isCls = c.in_sample_return_pct >= 0 ? "positive" : "negative";
      const oosCls = c.out_of_sample_return_pct >= 0 ? "positive" : "negative";
      const badgeCls =
        c.robustness_verdict === "VALIDATED"
          ? "badge-pass"
          : c.robustness_verdict === "MODERATE"
          ? "badge-warn"
          : "badge-fail";

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val">#${c.rank}</td>
        <td class="mono-val">Fast ${c.params.fast_ema_period} / Slow ${c.params.slow_ema_period} / Stop ${c.atr_stop_multiplier.toFixed(1)}x / RSI ${c.params.rsi_oversold.toFixed(0)}</td>
        <td class="num-col" style="font-weight:600">${c.objective_score.toFixed(2)}</td>
        <td class="num-col ${isCls}">${fmtPct(c.in_sample_return_pct)} (${c.in_sample_trades}T)</td>
        <td class="num-col negative">-${c.in_sample_max_dd_pct.toFixed(1)}%</td>
        <td class="num-col ${oosCls}" style="font-weight:600">${fmtPct(c.out_of_sample_return_pct)} (${c.out_of_sample_trades}T)</td>
        <td class="num-col">${c.out_of_sample_sharpe.toFixed(2)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(c.robustness_verdict)}</span></td>
        <td><button type="button" class="btn-tonal xs">Apply &amp; Open Terminal</button></td>
      `;

      tr.querySelector("button").addEventListener("click", async () => {
        $("param-fast-ema").value = String(c.params.fast_ema_period);
        $("param-slow-ema").value = String(c.params.slow_ema_period);
        $("param-donchian").value = String(c.params.donchian_period);
        $("param-rsi-os").value = String(Math.round(c.params.rsi_oversold));
        $("param-atr-mult").value = String(c.atr_stop_multiplier);
        syncSliderLabels();
        await runBacktest();
        await navigateTo("terminal");
        showToast("Applied Walk-Forward candidate parameters");
      });
      tbody.appendChild(tr);
    }
  }

  function renderSensitivityGrid(sens) {
    const wrap = $("sensitivity-grid-wrap");
    if (!sens || !sens.cells) return;
    wrap.innerHTML = `<div class="sens-grid">${sens.cells
      .map((cell) => {
        const intensity = Math.min(0.32, Math.max(0.06, Math.abs(cell.total_return_pct) / 35));
        const bg = cell.total_return_pct >= 0 ? posAlpha(intensity) : negAlpha(intensity);
        const cls = cell.total_return_pct >= 0 ? "positive" : "negative";
        return `
          <div class="sens-cell" style="background:${bg}">
            <div class="sens-params">EMA ${cell.fast_ema_period} · ${cell.atr_stop_multiplier.toFixed(1)}x ATR</div>
            <div class="sens-ret ${cls}">${fmtPct(cell.total_return_pct)}</div>
            <div class="sens-sr">Sharpe ${cell.sharpe_ratio.toFixed(2)}</div>
          </div>
        `;
      })
      .join("")}</div>`;
  }

  function drawMonteCarloCanvas(mc) {
    const canvas = $("canvas-mc");
    if (!canvas || !mc || !mc.fan || !mc.fan.p50 || mc.fan.p50.length < 2) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const { p5, p25, p50, p75, p95 } = mc.fan;
    const n = p50.length;
    const allVals = [...p5, ...p95];
    const minV = Math.min(...allVals) * 0.98;
    const maxV = Math.max(...allVals) * 1.02 || 1;

    const pad = { l: 58, r: 16, t: 14, b: 24 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    const xAt = (i) => pad.l + (i / (n - 1)) * pw;
    const yAt = (v) => pad.t + (1 - (v - minV) / (maxV - minV || 1)) * ph;

    ctx.strokeStyle = state.theme === "light" ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.07)";
    ctx.fillStyle = state.theme === "light" ? "#6b7280" : "#8b95a5";
    ctx.font = "11px 'IBM Plex Mono', monospace";
    for (let g = 0; g <= 4; g++) {
      const val = minV + ((maxV - minV) * g) / 4;
      const y = yAt(val);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.fillText(fmtUsd(val, 0), 4, y + 4);
    }

    const fillBand = (upper, lower, fill) => {
      ctx.beginPath();
      upper.forEach((v, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(v)) : ctx.lineTo(xAt(i), yAt(v))));
      for (let i = lower.length - 1; i >= 0; i--) ctx.lineTo(xAt(i), yAt(lower[i]));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };

    fillBand(p95, p5, "rgba(122, 167, 247, 0.12)");
    fillBand(p75, p25, "rgba(122, 167, 247, 0.24)");

    ctx.beginPath();
    p50.forEach((v, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(v)) : ctx.lineTo(xAt(i), yAt(v))));
    ctx.strokeStyle = posHex();
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  async function runArenaComparison() {
    const btn = $("btn-refresh-arena");
    if (btn) btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let cmp;

      if (state.runtimeMode === "server") {
        const resp = await fetch(`${ASSET_PREFIX}api/compare`, {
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
        cmp = await resp.json();
      } else {
        let candles = state.customCandles;
        let source = state.customSource || "Imported OHLCV CSV";
        if (!candles || candles.length < 30) {
          const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);
          candles = ds.candles;
          source = ds.source;
        }
        cmp = JSON.parse(
          state.wasm.wasm_compare_strategies_json(
            JSON.stringify({
              symbol: state.symbol,
              timeframe: state.timeframe,
              data_source: source,
              candles,
              params,
              risk,
            })
          )
        );
      }

      state.arenaResult = cmp;
      renderArenaUI(cmp);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function renderArenaUI(cmp) {
    $("arena-chart-title").textContent = `5-Strategy Equity Matrix — ${cmp.symbol} (${cmp.instrument_name})`;
    const ch = state.charts.arenaChart;
    for (const s of state.charts.arenaSeriesList || []) ch.removeSeries(s);
    state.charts.arenaSeriesList = [];

    const legendItems = [];
    for (const entry of cmp.entries) {
      const color = STRAT_COLORS[entry.strategy_id] || "#7aa7f7";
      const series = ch.addSeries(LWC.LineSeries, { color, lineWidth: 2, priceLineVisible: false });
      series.setData(entry.equity_curve.map((p) => ({ time: p.timestamp, value: p.equity })));
      state.charts.arenaSeriesList.push(series);
      legendItems.push(`<span class="leg-chip"><i class="dot" style="background:${color}"></i>${escapeHtml(entry.strategy_name)}</span>`);
    }
    $("arena-legend").innerHTML = legendItems.join("");
    ch.timeScale().fitContent();
    requestAnimationFrame(resizeAllCharts);

    const tbody = $("arena-tbody");
    tbody.innerHTML = "";
    cmp.entries.forEach((e, idx) => {
      const m = e.metrics;
      const cls = m.total_return_pct >= 0 ? "positive" : "negative";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val">#${idx + 1}</td>
        <td>
          <div style="font-weight:600">${escapeHtml(e.strategy_name)}</div>
          <div style="font-size:11px;color:var(--text-muted)">${escapeHtml(e.category)}</div>
        </td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtPct(m.total_return_pct)}</td>
        <td class="num-col">${fmtPct(m.alpha_pct)}</td>
        <td class="num-col" style="font-weight:600">${m.sharpe_ratio.toFixed(2)}</td>
        <td class="num-col">${m.deflated_sharpe_pct.toFixed(0)}%</td>
        <td class="num-col">${e.oos_sharpe.toFixed(2)}</td>
        <td class="num-col negative">-${Math.abs(m.max_drawdown_pct).toFixed(2)}%</td>
        <td class="num-col">${m.win_rate_pct.toFixed(1)}%</td>
        <td class="num-col">${m.profit_factor.toFixed(2)}x</td>
        <td class="num-col">${m.total_trades}</td>
        <td><button type="button" class="btn-tonal xs">Open in Terminal</button></td>
      `;
      tr.querySelector("button").addEventListener("click", async () => {
        state.strategyId = e.strategy_id;
        renderStrategyCards();
        await runBacktest();
        await navigateTo("terminal");
      });
      tbody.appendChild(tr);
    });
  }

  /* =================== LIVE PAPER BROKER =================== */

  async function pollLiveStatus() {
    if (state.runtimeMode !== "server") return;
    try {
      const res = await fetch(`${ASSET_PREFIX}api/live/status`);
      if (res.ok) {
        state.liveSnapshot = await res.json();
        renderLiveStatusUI();
      }
    } catch (_) {}
  }

  async function sendLiveControl(payload) {
    if (state.runtimeMode === "server") {
      const resp = await fetch(`${ASSET_PREFIX}api/live/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          twelve_data_key: state.twelveDataKey || null,
          params: readParamsFromUI(),
          risk: readRiskFromUI(),
        }),
      });
      if (resp.ok) {
        state.liveSnapshot = await resp.json();
        renderLiveStatusUI();
      }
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
    } else if (payload.action === "reset" || (payload.action === "configure" && payload.symbol)) {
      const sym = payload.symbol || state.symbol;
      const tf = payload.timeframe || state.timeframe;
      const ds = await loadWasmMarketDataset(sym, tf, 200);
      state.liveSnapshot = JSON.parse(
        state.wasmBroker.reload_market(
          JSON.stringify({
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            data_source: ds.source,
            candles: ds.candles,
            strategy_id: payload.strategy_id || state.strategyId,
            params: readParamsFromUI(),
            risk: readRiskFromUI(),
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
            params: readParamsFromUI(),
            risk: readRiskFromUI(),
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
    } else if (payload.action === "flatten") {
      state.liveSnapshot = JSON.parse(state.wasmBroker.flatten());
    }
    renderLiveStatusUI();
  }

  function syncWasmLiveTimer() {
    if (state.wasmLiveLoopTimer) {
      clearInterval(state.wasmLiveLoopTimer);
      state.wasmLiveLoopTimer = null;
    }
    if (state.runtimeMode !== "wasm" || !state.liveSnapshot?.running) return;
    const speed = state.liveSnapshot.speed_multiplier || 4;
    const ms = state.liveSnapshot.feed_mode === "live_exchange_quote" ? 2500 : Math.max(90, Math.floor(1100 / speed));

    state.wasmLiveLoopTimer = setInterval(async () => {
      if (!state.wasmBroker || !state.liveSnapshot?.running) return;
      state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(false));
      renderLiveStatusUI();
    }, ms);
  }

  function renderLiveStatusUI() {
    const snap = state.liveSnapshot;
    if (!snap) return;

    const pill = $("nav-live-pill");
    pill.textContent = snap.running ? "LIVE" : "IDLE";
    pill.classList.toggle("live-on", snap.running);

    $("live-orb").classList.toggle("active", snap.running);
    $("live-title-symbol").textContent = `${snap.symbol} · ${snap.timeframe}`;
    $("live-state-badge").textContent = snap.running ? "RUNNING" : "PAUSED";
    $("live-state-badge").classList.toggle("live-on", snap.running);
    $("live-spot-price").textContent = fmtPrice(snap.last_price);
    $("live-source-label").textContent = `${snap.strategy_name} · ${snap.data_source}`;

    $("btn-live-toggle").innerHTML = snap.running
      ? `<svg class="icon-14"><use href="#ic-pause"></use></svg><span>Pause Broker</span>`
      : `<svg class="icon-14"><use href="#ic-play"></use></svg><span>Start Forward Broker</span>`;

    $("live-equity").textContent = fmtUsd(snap.equity, 2);
    $("live-return").textContent = `Return: ${fmtPct(snap.total_return_pct)} | Ticks: ${snap.ticks_processed}`;
    $("live-cash").textContent = fmtUsd(snap.cash, 2);
    const allocPct = snap.equity > 0 ? Math.min(100, Math.max(0, ((snap.equity - snap.cash) / snap.equity) * 100)) : 0;
    $("live-alloc-fill").style.width = `${allocPct.toFixed(1)}%`;

    if (snap.open_position) {
      const p = snap.open_position;
      $("live-pos-status").textContent = `LONG ${p.quantity.toFixed(4)} @ ${fmtPrice(p.entry_price)}`;
      $("live-pos-stop").textContent = `Trailing ATR Stop: ${fmtPrice(p.stop_loss)}`;
    } else {
      $("live-pos-status").textContent = "FLAT (100% Cash)";
      $("live-pos-stop").textContent = snap.has_pending_order ? "Order queued for next-bar open" : "Scanning bar closes for signal";
    }

    const upnlEl = $("live-upnl");
    upnlEl.textContent = fmtUsd(snap.unrealized_pnl, 2);
    upnlEl.className = `kpi-value ${snap.unrealized_pnl >= 0 ? "positive" : "negative"}`;
    $("live-rpnl").textContent = `Realized PnL: ${fmtUsd(snap.realized_pnl, 2)}`;

    const lastInd = snap.latest_indicator;
    $("live-regime").textContent = snap.current_regime_label || "—";
    $("live-adx-atr").textContent = `ADX: ${lastInd?.adx != null ? lastInd.adx.toFixed(1) : "—"} | ATR: ${lastInd?.atr != null ? fmtPrice(lastInd.atr) : "—"}`;

    const rsiVal = lastInd?.rsi != null ? lastInd.rsi : 50;
    $("live-rsi-z").textContent = `RSI ${rsiVal.toFixed(1)} | Z ${lastInd?.z_score != null ? lastInd.z_score.toFixed(2) : "0.00"}`;
    $("live-rsi-bar").style.width = `${Math.min(100, Math.max(0, rsiVal))}%`;

    const liveCandles = snap.candles || [];
    const liveInds = snap.indicators || [];
    if (state.activeRoute === "broker" && state.charts.liveCandleSeries && liveCandles.length > 0) {
      state.charts.liveCandleSeries.setData(
        liveCandles.map((c) => ({
          time: c.timestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
      const fData = [];
      const sData = [];
      for (const ind of liveInds) {
        if (ind.ema_fast != null) fData.push({ time: ind.timestamp, value: ind.ema_fast });
        if (ind.ema_slow != null) sData.push({ time: ind.timestamp, value: ind.ema_slow });
      }
      state.charts.liveFastSeries.setData(fData);
      state.charts.liveSlowSeries.setData(sData);

      if (state.charts.liveStopPriceLine) {
        state.charts.liveCandleSeries.removePriceLine(state.charts.liveStopPriceLine);
        state.charts.liveStopPriceLine = null;
      }
      if (snap.open_position) {
        state.charts.liveStopPriceLine = state.charts.liveCandleSeries.createPriceLine({
          price: snap.open_position.stop_loss,
          color: negHex(),
          lineWidth: 1,
          lineStyle: LWC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "ATR STOP",
        });
      }

      if (snap.equity_curve && snap.equity_curve.length > 0) {
        state.charts.liveStratEq.setData(snap.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity })));
        state.charts.liveBenchEq.setData(snap.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity })));
      }
    }

    $("live-log-stream").innerHTML = (snap.logs || [])
      .map(
        (l) => `
        <div class="log-entry">
          <span class="log-ts">${fmtTime(l.timestamp)}</span>
          <span class="log-lvl ${escapeHtml(l.level)}">${escapeHtml(l.level)}</span>
          <span>${escapeHtml(l.message)}</span>
        </div>
      `
      )
      .join("");

    const trTbody = $("live-trades-tbody");
    if (!snap.trades || snap.trades.length === 0) {
      trTbody.innerHTML = `<tr><td colspan="4" class="empty-cell">No closed session trades yet.</td></tr>`;
    } else {
      trTbody.innerHTML = [...snap.trades]
        .reverse()
        .map((t) => {
          const cls = t.net_pnl >= 0 ? "positive" : "negative";
          return `
            <tr>
              <td class="mono-val">#${t.id}</td>
              <td class="num-col">${fmtPrice(t.entry_price)} &rarr; ${fmtPrice(t.exit_price)}</td>
              <td class="num-col ${cls}" style="font-weight:600">${fmtUsd(t.net_pnl, 2)}</td>
              <td>${escapeHtml(t.exit_reason)}</td>
            </tr>
          `;
        })
        .join("");
    }
  }

  /* =================== ENGINE AUDIT =================== */

  function renderAuditUI() {
    const rep = state.validationReport;
    if (!rep) return;
    $("nav-audit-pill").textContent = `${rep.passed_count}/${rep.total_checks}`;
    $("audit-summary-heading").textContent = `Industry-Standard Invariant Verification — ${rep.passed_count}/${rep.total_checks} Passed`;
    $("audit-tbody").innerHTML = rep.checks
      .map(
        (c) => `
        <tr>
          <td><span class="badge ${c.passed ? "badge-pass" : "badge-fail"}">${c.passed ? "PASSED" : "FAILED"}</span></td>
          <td style="font-weight:500">${escapeHtml(c.category)}</td>
          <td style="font-weight:600">${escapeHtml(c.name)}</td>
          <td class="mono-val">${escapeHtml(c.measured_value)}</td>
          <td style="color:var(--text-secondary)">${escapeHtml(c.standard_requirement)}</td>
        </tr>
      `
      )
      .join("");
  }

  /* =================== CSV IMPORT & EXPORTS =================== */

  function handleCsvUpload(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const lines = String(ev.target.result || "").trim().split(/\r?\n/);
      if (lines.length < 35) return;
      const header = lines[0].toLowerCase().split(",");
      const idxDate = header.findIndex((h) => h.includes("date") || h.includes("time"));
      const idxOpen = header.findIndex((h) => h.includes("open"));
      const idxHigh = header.findIndex((h) => h.includes("high"));
      const idxLow = header.findIndex((h) => h.includes("low"));
      const idxClose = header.findIndex((h) => h.includes("adj") || h.includes("close"));
      const idxVol = header.findIndex((h) => h.includes("vol"));
      if (idxDate < 0 || idxClose < 0) return;

      const parsed = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(",");
        if (cols.length <= idxClose) continue;
        const rawDt = cols[idxDate].trim();
        const ts = /^\d+$/.test(rawDt)
          ? Number(rawDt) > 1e12
            ? Math.floor(Number(rawDt) / 1000)
            : Number(rawDt)
          : Math.floor(new Date(rawDt).getTime() / 1000);
        const close = parseFloat(cols[idxClose]);
        if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
        parsed.push({
          timestamp: ts,
          open: idxOpen >= 0 ? parseFloat(cols[idxOpen]) : close,
          high: idxHigh >= 0 ? parseFloat(cols[idxHigh]) : close,
          low: idxLow >= 0 ? parseFloat(cols[idxLow]) : close,
          close,
          volume: idxVol >= 0 ? parseFloat(cols[idxVol] || "0") : 0,
        });
      }

      const candles = dedupSortCandles(parsed);
      if (candles.length >= 35) {
        const symName = file.name.replace(/\.csv$/i, "").toUpperCase().slice(0, 14) || "CUSTOM";
        state.symbol = symName;
        state.customCandles = candles;
        state.customSource = `Imported CSV (${file.name})`;
        syncActiveSecurityChrome();
        await runBacktest();
      }
    };
    reader.readAsText(file);
  }

  function downloadFile(filename, mime, content) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  /* =================== EVENT BINDINGS =================== */

  function closeAllPopovers() {
    $("popover-panels").hidden = true;
    $("popover-layers").hidden = true;
    $("btn-toggle-panels-menu").setAttribute("aria-expanded", "false");
    $("btn-toggle-layers-menu").setAttribute("aria-expanded", "false");
  }

  function bindEvents() {
    // Progressive Experience Mode Switcher
    $("btn-mode-investor").addEventListener("click", async () => {
      await setExperienceMode("investor", {
        navigateIfHidden: true,
        toast: "Investor Hub active — clean, plain-English research view",
      });
      if (!["investor", "masters", "ideas", "workspace"].includes(state.activeRoute)) {
        await navigateTo("investor", { symbol: state.symbol });
      }
    });

    $("btn-toggle-advanced").addEventListener("click", async () => {
      const next = state.experienceMode === "advanced" ? "investor" : "advanced";
      await setExperienceMode(next, {
        navigateIfHidden: true,
        toast:
          next === "advanced"
            ? "Advanced Mode ON — unlocked Factor Screener, Portfolio Studio & technical telemetry"
            : "Advanced Mode OFF — returned to uncluttered Investor Hub",
      });
    });

    $("btn-mode-quant").addEventListener("click", async () => {
      await setExperienceMode("quant", {
        navigateIfHidden: false,
        toast: "Pure Quant Lab active — full T+1 backtester, walk-forward optimizer & live paper desk",
      });
      if (["investor", "masters", "ideas"].includes(state.activeRoute)) {
        await navigateTo("terminal", { symbol: state.symbol });
      } else {
        await navigateTo(state.activeRoute, { symbol: state.symbol });
      }
    });

    // Route Links Interception & Browser History Back/Forward
    document.querySelectorAll("[data-route]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigateTo(el.dataset.route);
      });
    });

    $("brand-home-link").addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      navigateTo(state.experienceMode === "quant" ? "terminal" : "investor");
    });

    window.addEventListener("popstate", () => {
      const parsed = parseWindowLocation();
      navigateTo(parsed.route, { symbol: parsed.symbol, pushHistory: false });
    });

    // Investor Dossier Interactive Actions
    $("btn-inv-pin-watch").addEventListener("click", () => {
      toggleWatchlistPin(state.symbol);
      showToast(
        state.watchlist.includes(state.symbol)
          ? `Pinned ${state.symbol} to Watchlist`
          : `Removed ${state.symbol} from Watchlist`
      );
    });
    $("btn-inv-add-portfolio").addEventListener("click", () => {
      addSymbolToPortfolio(state.symbol);
      showToast(`Added ${state.symbol} to Portfolio basket`);
    });
    $("btn-inv-open-masters").addEventListener("click", () => navigateTo("masters"));
    $("btn-inv-open-quant").addEventListener("click", async () => {
      await setExperienceMode("quant", { navigateIfHidden: false });
      await navigateTo("terminal", { symbol: state.symbol });
    });
    $("btn-inv-adv-to-quant").addEventListener("click", async () => {
      await setExperienceMode("quant", { navigateIfHidden: false });
      await navigateTo("terminal", { symbol: state.symbol });
    });
    $("btn-term-view-dossier").addEventListener("click", async () => {
      await setExperienceMode("investor", { navigateIfHidden: false });
      await navigateTo("investor", { symbol: state.symbol });
    });

    $("cb-inv-trendlines").addEventListener("change", (e) => {
      state.investorShowTrends = e.target.checked;
      state.charts.investorSma50?.applyOptions({ visible: state.investorShowTrends });
      state.charts.investorSma120?.applyOptions({ visible: state.investorShowTrends });
    });
    document.querySelectorAll("#inv-chart-range .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => applyInvestorChartRange(btn.dataset.irange));
    });

    // Live SEC 13F & Factor Disciplines Controls
    $("btn-masters-pick-sym").addEventListener("click", () => openCommandModal("primary"));
    $("btn-masters-audit-portfolio").addEventListener("click", async () => {
      await runPortfolioMastersAudit();
      $("masters-portfolio-audit-card")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast("Evaluated your active portfolio across all 6 Quantitative Factor Disciplines");
    });
    $("btn-13f-search")?.addEventListener("click", () => {
      const q = $("input-13f-search").value.trim();
      discoverLiveInstitutions(q);
    });
    $("input-13f-search")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        discoverLiveInstitutions($("input-13f-search").value.trim());
      }
    });
    $("btn-pin-institution")?.addEventListener("click", togglePinActiveInstitution);
    $("btn-load-13f-portfolio")?.addEventListener("click", async () => {
      const holdings = state.active13fReport?.holdings || [];
      const syms = holdings
        .map((h) => h.symbol)
        .filter((s) => /^[A-Z.\-]{1,6}$/.test(s))
        .slice(0, 6);
      if (syms.length < 2) {
        showToast("Select a Form 13F-HR filing with at least 2 resolved equity symbols first");
        return;
      }
      state.portfolioSymbols = syms;
      renderDynamicPortfolioPresets();
      renderPortfolioBasketTags();
      if (state.experienceMode === "investor") {
        await setExperienceMode("advanced", {
          navigateIfHidden: false,
          toast: `Loaded ${state.active13fReport.institution_name} live 13F holdings into Portfolio Studio`,
        });
      } else {
        showToast(
          `Loaded ${state.active13fReport.institution_name} live 13F holdings into Portfolio Studio`
        );
      }
      await navigateTo("portfolio");
      await runPortfolioEngine();
    });
    $("btn-masters-open-studio").addEventListener("click", async () => {
      if (state.experienceMode === "investor") {
        await setExperienceMode("advanced", { navigateIfHidden: false });
      }
      await navigateTo("portfolio");
    });
    $("btn-port-audit-masters").addEventListener("click", async () => {
      await setExperienceMode("advanced", { navigateIfHidden: false });
      await navigateTo("masters");
      await runPortfolioMastersAudit();
      $("masters-portfolio-audit-card")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    $("btn-refresh-ideas").addEventListener("click", runMarketScreener);

    // Collapsible Left Parameter Rail on /terminal
    $("btn-toggle-rail").addEventListener("click", () => {
      state.railCollapsed = !state.railCollapsed;
      $("toggle-rail-label").textContent = state.railCollapsed ? "Show Parameters" : "Hide Parameters";
      $("workspace-grid").setAttribute("data-layout", state.railCollapsed ? "full-width" : "with-rail");
      requestAnimationFrame(resizeAllCharts);
    });

    // Theme Toggle
    $("btn-theme-toggle").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    // Command Modal & Shortcuts
    $("btn-open-command").addEventListener("click", () => openCommandModal("primary"));
    $("btn-watchlist-manage").addEventListener("click", () => openCommandModal("primary"));
    $("btn-research-change-sym").addEventListener("click", () => openCommandModal("primary"));
    $("btn-portfolio-pick-catalog").addEventListener("click", () => openCommandModal("portfolio"));
    $("btn-close-command").addEventListener("click", closeCommandModal);
    $("command-modal").addEventListener("click", (e) => {
      if (e.target === $("command-modal")) closeCommandModal();
    });

    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCommandModal("primary");
      } else if (e.key === "Escape") {
        closeCommandModal();
        $("guide-modal").classList.remove("open");
        closeAllPopovers();
      }
    });

    $("cmd-search-input").addEventListener("input", (e) => {
      state.cmdSearchQuery = e.target.value;
      scheduleRemoteSymbolSearch(state.cmdSearchQuery);
    });
    $("cmd-search-input").addEventListener("keydown", async (e) => {
      if (e.key === "Enter") {
        const typed = state.cmdSearchQuery.trim().toUpperCase();
        if (!typed) return;
        closeCommandModal();
        if (state.commandTarget === "portfolio") addSymbolToPortfolio(typed);
        else await selectPrimarySymbol(typed);
      }
    });
    $("btn-cmd-use-typed").addEventListener("click", async () => {
      const typed = $("cmd-search-input").value.trim().toUpperCase();
      if (!typed) return;
      closeCommandModal();
      if (state.commandTarget === "portfolio") addSymbolToPortfolio(typed);
      else await selectPrimarySymbol(typed);
    });

    document.querySelectorAll("#cmd-universe-tabs .filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.cmdUniverseFilter = pill.dataset.univ;
        state.cmdLiveSponsorFilter = "ALL";
        document.querySelectorAll("#cmd-universe-tabs .filter-pill").forEach((p) => p.classList.toggle("active", p === pill));
        renderCommandResults();
      });
    });

    // Screener Controls
    $("btn-run-screener").addEventListener("click", runMarketScreener);
    document.querySelectorAll("#screener-univ-filter .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.screenerUniverseFilter = btn.dataset.suniv;
        document.querySelectorAll("#screener-univ-filter .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        renderScreenerReport();
      });
    });
    document.querySelectorAll("#screener-sig-filter .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.screenerSignalFilter = btn.dataset.ssig;
        document.querySelectorAll("#screener-sig-filter .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        renderScreenerReport();
      });
    });

    // Sidebar Controls & Position Sizing Mode
    $("btn-load-ticker").addEventListener("click", async () => {
      const val = $("input-custom-ticker").value.trim().toUpperCase();
      if (val) await selectPrimarySymbol(val);
    });
    $("input-custom-ticker").addEventListener("keydown", async (e) => {
      if (e.key === "Enter") {
        const val = $("input-custom-ticker").value.trim().toUpperCase();
        if (val) await selectPrimarySymbol(val);
      }
    });

    document.querySelectorAll("#tf-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.timeframe = btn.dataset.tf;
        document.querySelectorAll("#tf-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        await runBacktest();
      });
    });

    document.querySelectorAll("#depth-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.limit = Number(btn.dataset.limit);
        $("select-limit").value = String(state.limit);
        document.querySelectorAll("#depth-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        await runBacktest();
      });
    });

    document.querySelectorAll("#sizing-mode-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => setPositionSizingMode(btn.dataset.sizing, true));
    });

    $("input-csv-file").addEventListener("change", (e) => handleCsvUpload(e.target.files?.[0]));
    $("input-td-key").addEventListener("change", (e) => {
      state.twelveDataKey = e.target.value.trim();
      localStorage.setItem("oxide_td_api_key", state.twelveDataKey);
    });

    [
      "param-target-vol",
      "param-capital",
      "param-risk-pct",
      "param-atr-mult",
      "param-fee-bps",
      "param-rf",
      "param-kill-dd",
      "param-fast-ema",
      "param-slow-ema",
      "param-rsi-os",
      "param-rsi-ob",
      "param-bb-std",
      "param-donchian",
      "param-adx",
    ].forEach((id) => {
      $(id).addEventListener("input", syncSliderLabels);
      $(id).addEventListener("change", () => runBacktest());
    });

    $("btn-reset-params").addEventListener("click", async () => {
      $("param-capital").value = "10000";
      $("param-risk-pct").value = "2.0";
      $("param-atr-mult").value = "2.8";
      $("param-fee-bps").value = "4";
      $("param-rf").value = "3.5";
      $("param-kill-dd").value = "22";
      $("param-fast-ema").value = "20";
      $("param-slow-ema").value = "50";
      $("param-rsi-os").value = "34";
      $("param-rsi-ob").value = "68";
      $("param-bb-std").value = "2.0";
      $("param-donchian").value = "20";
      $("param-adx").value = "23";
      $("param-target-vol").value = "15";
      setPositionSizingMode("atr_risk_parity", false);
      syncSliderLabels();
      await runBacktest();
    });

    $("btn-run-primary").addEventListener("click", runBacktest);

    // Cloud Save & Named Watchlist Composer Buttons
    $("btn-save-strategy-cloud").addEventListener("click", saveStrategySnapshot);
    $("btn-save-portfolio-cloud").addEventListener("click", savePortfolioSnapshot);
    $("btn-save-preferences").addEventListener("click", savePreferencesToCloudOrLocal);
    $("btn-create-watchlist").addEventListener("click", createNamedWatchlist);
    $("btn-wl-stage-current")?.addEventListener("click", () => {
      state.stagedWatchlistSymbols = [...state.watchlist];
      renderStagedWatchlistChips();
      showToast(`Staged ${state.watchlist.length} active top-bar symbols`);
    });
    $("input-new-wl-search")?.addEventListener("input", (e) => {
      scheduleWatchlistComposerSearch(e.target.value);
    });
    $("input-new-wl-search")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const typed = e.target.value.trim().toUpperCase();
        if (state.wlSuggestions.length > 0 && state.wlSuggestions[0].symbol === typed) {
          stageSymbolIntoWatchlistComposer(typed);
          e.target.value = "";
          if ($("new-wl-suggestions")) $("new-wl-suggestions").hidden = true;
        } else {
          addTopLiveMatchesToWatchlistComposer();
        }
      }
    });
    $("btn-wl-add-top-matches")?.addEventListener("click", addTopLiveMatchesToWatchlistComposer);
    $("btn-live-sync-cloud").addEventListener("click", syncPaperBrokerToCloud);

    // Panels & Chart Layers Popovers
    $("btn-toggle-panels-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = $("popover-panels");
      const nextOpen = pop.hidden;
      closeAllPopovers();
      pop.hidden = !nextOpen;
      $("btn-toggle-panels-menu").setAttribute("aria-expanded", String(nextOpen));
    });
    $("popover-panels").addEventListener("click", (e) => e.stopPropagation());

    document.querySelectorAll("input[data-panel-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        state.visiblePanels[cb.dataset.panelToggle] = cb.checked;
        syncWorkspacePanelsUI();
      });
    });
    $("btn-show-all-panels").addEventListener("click", () => {
      Object.assign(state.visiblePanels, DEFAULT_PANELS);
      syncWorkspacePanelsUI();
    });

    document.querySelectorAll("#chart-drag-mode-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chartDragMode = btn.dataset.dragMode;
        document.querySelectorAll("#chart-drag-mode-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        $("price-chart-wrap")?.setAttribute("data-drag-mode", state.chartDragMode);
        state.charts.priceChart?.applyOptions({
          handleScroll: {
            mouseWheel: true,
            pressedMouseMove: state.chartDragMode === "pan",
            horzTouchDrag: true,
            vertTouchDrag: false,
          },
        });
      });
    });

    $("btn-floating-reset-zoom")?.addEventListener("click", () => applyChartHorizonPreset("ALL"));
    $("btn-chart-zoom-in").addEventListener("click", () => zoomPriceChart(0.7));
    $("btn-chart-zoom-out").addEventListener("click", () => zoomPriceChart(1.4));
    $("btn-chart-pan-left").addEventListener("click", () => panPriceChart(-1));
    $("btn-chart-pan-right").addEventListener("click", () => panPriceChart(1));
    $("btn-fit-price").addEventListener("click", () => applyChartHorizonPreset("ALL"));

    document.querySelectorAll("#chart-range-presets .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => applyChartHorizonPreset(btn.dataset.range));
    });
    $("btn-apply-date-range").addEventListener("click", applyExactDateWindow);
    $("chart-date-from").addEventListener("keydown", (e) => e.key === "Enter" && applyExactDateWindow());
    $("chart-date-to").addEventListener("keydown", (e) => e.key === "Enter" && applyExactDateWindow());

    $("btn-toggle-layers-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = $("popover-layers");
      const nextOpen = pop.hidden;
      closeAllPopovers();
      pop.hidden = !nextOpen;
      $("btn-toggle-layers-menu").setAttribute("aria-expanded", String(nextOpen));
    });
    $("popover-layers").addEventListener("click", (e) => e.stopPropagation());

    document.querySelectorAll("input[data-layer-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        state.chartLayers[cb.dataset.layerToggle] = cb.checked;
        localStorage.setItem("oxide_chart_layers_v3", JSON.stringify(state.chartLayers));
        applyOverlayVisibilities();
      });
    });

    document.querySelectorAll("input[data-pane-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        state.chartSubpanes[cb.dataset.paneToggle] = cb.checked;
        localStorage.setItem("oxide_chart_panes_v3", JSON.stringify(state.chartSubpanes));
        const savedRange = state.charts.priceChart?.timeScale().getVisibleLogicalRange();
        buildMasterPriceChart(savedRange);
        renderPriceLegendStrip();
      });
    });

    $("btn-reset-layers").addEventListener("click", () => {
      Object.assign(state.chartLayers, DEFAULT_LAYERS);
      Object.assign(state.chartSubpanes, DEFAULT_SUBPANES);
      localStorage.setItem("oxide_chart_layers_v3", JSON.stringify(state.chartLayers));
      localStorage.setItem("oxide_chart_panes_v3", JSON.stringify(state.chartSubpanes));
      syncLayerSwitchesUI();
      buildMasterPriceChart(null);
    });

    document.addEventListener("click", closeAllPopovers);

    // Palette, Scale, Trade Filter & Exports
    $("btn-palette-toggle").addEventListener("click", () => {
      state.colorblindSafe = !state.colorblindSafe;
      $("btn-palette-toggle").textContent = `Accessible Palette: ${state.colorblindSafe ? "On" : "Off"}`;
      if (state.backtestResult) {
        renderTearSheetLab(state.backtestResult);
        renderRiskAndWalkForward(state.backtestResult);
        renderQuantFrictionAndDistribution(state.backtestResult);
      }
      if (state.investorDossier) {
        populateInvestorChart(state.investorDossier);
      }
    });

    document.querySelectorAll("#scale-mode-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.equityLogScale = btn.dataset.scale === "log";
        document.querySelectorAll("#scale-mode-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        state.charts.equityChart?.priceScale("right").applyOptions({
          mode: state.equityLogScale ? LWC.PriceScaleMode.Logarithmic : LWC.PriceScaleMode.Normal,
        });
      });
    });

    document.querySelectorAll("#trade-filter-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tradeFilter = btn.dataset.filter;
        document.querySelectorAll("#trade-filter-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        if (state.backtestResult) renderTradeBlotter(state.backtestResult.trades);
      });
    });

    $("btn-export-csv").addEventListener("click", () => {
      if (!state.backtestResult) return;
      const rows = [
        "id,signal_time,entry_time,exit_time,entry_price,exit_price,quantity,notional,fees_paid,impact_bps,net_pnl,return_pct,entry_reason,exit_reason",
      ];
      for (const t of state.backtestResult.trades) {
        rows.push(
          [
            t.id,
            fmtIsoDate(t.signal_time),
            fmtIsoDate(t.entry_time),
            fmtIsoDate(t.exit_time),
            t.entry_price.toFixed(4),
            t.exit_price.toFixed(4),
            t.quantity.toFixed(6),
            t.notional.toFixed(2),
            t.fees_paid.toFixed(2),
            t.slippage_impact_bps.toFixed(2),
            t.net_pnl.toFixed(2),
            t.return_pct.toFixed(2),
            `"${t.entry_reason.replace(/"/g, '""')}"`,
            `"${t.exit_reason.replace(/"/g, '""')}"`,
          ].join(",")
        );
      }
      downloadFile(`oxidequant_${state.symbol}_blotter.csv`, "text/csv;charset=utf-8", rows.join("\n"));
    });

    $("btn-export-json").addEventListener("click", () => {
      if (!state.backtestResult) return;
      downloadFile(`oxidequant_${state.symbol}_tearsheet.json`, "application/json", JSON.stringify(state.backtestResult, null, 2));
    });

    // Portfolio Studio Controls
    $("btn-portfolio-add-sym").addEventListener("click", () => {
      const v = $("input-portfolio-add").value.trim().toUpperCase();
      if (v) {
        $("input-portfolio-add").value = "";
        addSymbolToPortfolio(v);
      }
    });
    $("input-portfolio-add").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const v = $("input-portfolio-add").value.trim().toUpperCase();
        if (v) {
          $("input-portfolio-add").value = "";
          addSymbolToPortfolio(v);
        }
      }
    });

    document.querySelectorAll("#portfolio-mode-cards .alloc-card").forEach((card) => {
      card.addEventListener("click", () => {
        state.portfolioMode = card.dataset.alloc;
        document.querySelectorAll("#portfolio-mode-cards .alloc-card").forEach((c) => c.classList.toggle("active", c === card));
        runPortfolioEngine();
      });
    });

    document.querySelectorAll("#portfolio-cadence-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.portfolioCadence = btn.dataset.cadence;
        document.querySelectorAll("#portfolio-cadence-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        runPortfolioEngine();
      });
    });

    $("btn-run-portfolio").addEventListener("click", runPortfolioEngine);

    // Research & Optimizer Controls
    document.querySelectorAll("#opt-objective-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.optimizerObjective = btn.dataset.obj;
        document.querySelectorAll("#opt-objective-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });
    $("btn-run-optimizer").addEventListener("click", runWalkForwardOptimizer);
    $("btn-refresh-arena").addEventListener("click", runArenaComparison);

    // Live Broker & Audit Controls
    $("btn-live-toggle").addEventListener("click", () => {
      sendLiveControl({ action: state.liveSnapshot?.running ? "pause" : "start" });
    });
    $("btn-live-step").addEventListener("click", () => sendLiveControl({ action: "step" }));
    $("btn-live-flatten").addEventListener("click", () => sendLiveControl({ action: "flatten" }));
    $("btn-live-reset").addEventListener("click", () => sendLiveControl({ action: "reset" }));

    document.querySelectorAll("#live-feed-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#live-feed-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        sendLiveControl({ action: "configure", feed_mode: btn.dataset.feed });
      });
    });

    document.querySelectorAll("#live-speed-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#live-speed-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
        sendLiveControl({ action: "configure", speed_multiplier: Number(btn.dataset.speed) });
      });
    });

    $("btn-rerun-audit").addEventListener("click", async () => {
      if (state.runtimeMode === "server") {
        const r = await fetch(`${ASSET_PREFIX}api/validate`);
        state.validationReport = await r.json();
      } else {
        state.validationReport = JSON.parse(state.wasm.wasm_run_validation_suite_json());
      }
      renderAuditUI();
    });

    // Supabase Authentication Form & Tabs (/auth)
    const switchAuthTab = (tabName) => {
      state.authTabMode = tabName;
      state.otpSentToEmail = "";
      state.pendingSignup = null;
      document
        .querySelectorAll("#auth-mode-tabs .seg-item")
        .forEach((b) => b.classList.toggle("active", b.dataset.authTab === tabName));
      const pwWrap = $("auth-password-field-wrap");
      const otpWrap = $("auth-otp-verify-wrap");
      const confirmActions = $("auth-signup-confirm-actions");
      const submitBtn = $("btn-auth-submit");
      $("auth-otp-code").value = "";
      if (confirmActions) confirmActions.hidden = true;
      setAuthFeedback("");

      if (tabName === "otp") {
        pwWrap.hidden = true;
        $("auth-password").required = false;
        otpWrap.hidden = true;
        $("auth-otp-label").textContent = "6-Digit One-Time Code (from email)";
        submitBtn.textContent = "Send One-Time Code / Magic Link";
      } else {
        pwWrap.hidden = false;
        $("auth-password").required = true;
        otpWrap.hidden = true;
        submitBtn.textContent =
          tabName === "signup" ? "Create Cloud Account" : "Sign In to Workspace";
      }
    };

    document.querySelectorAll("#auth-mode-tabs .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => switchAuthTab(btn.dataset.authTab));
    });

    const tryAutoSignInAfterConfirmation = async (manualClick = false) => {
      if (!state.sb || !state.pendingSignup || state.user) return;
      const now = Date.now();
      if (!manualClick && now - (state.pendingSignup.lastAutoCheckAt || 0) < 4000) return;
      state.pendingSignup.lastAutoCheckAt = now;

      const { email, password } = state.pendingSignup;
      const { data, error } = await state.sb.auth.signInWithPassword({ email, password });
      if (!error && data?.session) {
        state.pendingSignup = null;
        $("auth-signup-confirm-actions").hidden = true;
        setAuthFeedback("Email confirmed and signed in. Opening Cloud Workspace...", "ok");
        showToast(`Email confirmed — welcome ${email}`);
        await navigateTo("workspace");
      } else if (manualClick) {
        setAuthFeedback(
          error?.message?.toLowerCase().includes("not confirmed")
            ? "Email is not confirmed yet — click the 'Confirm your mail' link in your inbox (check Spam/Promotions), or click Resend Confirmation."
            : error?.message || "Could not sign in yet.",
          "error"
        );
      }
    };

    $("btn-auth-check-confirmed")?.addEventListener("click", () =>
      tryAutoSignInAfterConfirmation(true)
    );

    $("btn-auth-resend-confirm")?.addEventListener("click", async () => {
      if (!state.sb) return;
      const email = (state.pendingSignup?.email || $("auth-email").value || "").trim();
      if (!email) {
        setAuthFeedback("Enter your email address first.", "error");
        return;
      }
      const redirectTo = `${window.location.origin}${APP_BASE}/workspace`;
      const { error } = await state.sb.auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: redirectTo },
      });
      if (error) {
        setAuthFeedback(error.message, "error");
      } else {
        setAuthFeedback(
          `Resent confirmation email to ${email}. Click the link in your email and return here.`,
          "ok"
        );
      }
    });

    // Automatically detect when user returns to this tab after clicking confirmation link in email
    window.addEventListener("focus", () => {
      if (state.pendingSignup && !state.user) tryAutoSignInAfterConfirmation(false);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.pendingSignup && !state.user) {
        tryAutoSignInAfterConfirmation(false);
      }
    });

    $("auth-password-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.sb) {
        setAuthFeedback("Supabase client unavailable.", "error");
        return;
      }
      const email = $("auth-email").value.trim();
      const password = $("auth-password").value;
      const otpCode = $("auth-otp-code").value.trim();
      const submitBtn = $("btn-auth-submit");
      submitBtn.disabled = true;
      setAuthFeedback("");

      try {
        if (state.authTabMode === "signin") {
          const { error } = await state.sb.auth.signInWithPassword({ email, password });
          if (error) {
            if (error.message && error.message.toLowerCase().includes("not confirmed")) {
              state.pendingSignup = { email, password, lastAutoCheckAt: Date.now() };
              $("auth-signup-confirm-actions").hidden = false;
              $("auth-otp-verify-wrap").hidden = false;
              $("auth-otp-label").textContent = "Or Paste 6-Digit Confirmation Code (if shown in email)";
              throw new Error(
                "Email not confirmed yet. Click the confirmation link in your email (or click Resend Confirmation below), then click 'I Clicked the Email Link'."
              );
            }
            throw error;
          }
          setAuthFeedback("Signed in. Redirecting to Cloud Workspace...", "ok");
          await navigateTo("workspace");
        } else if (state.authTabMode === "signup") {
          // If already waiting on confirmation and user entered a 6-digit OTP code, verify it directly
          if (state.pendingSignup && otpCode) {
            let verifyRes = await state.sb.auth.verifyOtp({
              email,
              token: otpCode,
              type: "signup",
            });
            if (verifyRes.error) {
              verifyRes = await state.sb.auth.verifyOtp({
                email,
                token: otpCode,
                type: "email",
              });
            }
            if (verifyRes.error) throw verifyRes.error;
            state.pendingSignup = null;
            $("auth-signup-confirm-actions").hidden = true;
            setAuthFeedback("Email verified and signed in.", "ok");
            await navigateTo("workspace");
            return;
          }

          if (state.pendingSignup && !otpCode) {
            await tryAutoSignInAfterConfirmation(true);
            return;
          }

          const redirectTo = `${window.location.origin}${APP_BASE}/workspace`;
          const { data, error } = await state.sb.auth.signUp({
            email,
            password,
            options: { emailRedirectTo: redirectTo },
          });
          if (error) throw error;

          // Supabase returns empty identities[] when email is already registered & confirmed
          if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
            switchAuthTab("signin");
            $("auth-email").value = email;
            setAuthFeedback(
              `An account for ${email} is already registered and confirmed. Enter your password below to sign in.`,
              "info"
            );
            return;
          }

          if (data.session) {
            setAuthFeedback("Account created and signed in.", "ok");
            await navigateTo("workspace");
          } else {
            state.pendingSignup = { email, password, lastAutoCheckAt: Date.now() };
            $("auth-signup-confirm-actions").hidden = false;
            $("auth-otp-verify-wrap").hidden = false;
            $("auth-otp-label").textContent = "Or Paste 6-Digit Code (if included in email)";
            submitBtn.textContent = "Verify Code / Complete Sign-In";
            setAuthFeedback(
              `Confirmation email sent to ${email}. Click the 'Confirm your mail' link in your inbox — as soon as you switch back to this tab (or click 'I Clicked the Email Link'), you will be signed in automatically.`,
              "ok"
            );
          }
        } else if (state.authTabMode === "otp") {
          if (!state.otpSentToEmail || !otpCode) {
            const redirectTo = `${window.location.origin}${APP_BASE}/workspace`;
            const { error } = await state.sb.auth.signInWithOtp({
              email,
              options: { emailRedirectTo: redirectTo },
            });
            if (error) throw error;
            state.otpSentToEmail = email;
            $("auth-otp-verify-wrap").hidden = false;
            submitBtn.textContent = "Verify 6-Digit Email Code";
            setAuthFeedback(
              `Sent one-time sign-in code & magic link to ${email}. Paste the 6-digit code or click the email link.`,
              "ok"
            );
          } else {
            let verifyRes = await state.sb.auth.verifyOtp({
              email: state.otpSentToEmail,
              token: otpCode,
              type: "email",
            });
            if (verifyRes.error) {
              verifyRes = await state.sb.auth.verifyOtp({
                email: state.otpSentToEmail,
                token: otpCode,
                type: "signup",
              });
            }
            if (verifyRes.error) throw verifyRes.error;
            setAuthFeedback("Verified and signed in.", "ok");
            await navigateTo("workspace");
          }
        }
      } catch (err) {
        setAuthFeedback(err.message || String(err), "error");
      } finally {
        submitBtn.disabled = false;
      }
    });

    const handleSignOut = async () => {
      if (state.sb) await state.sb.auth.signOut();
      state.user = null;
      renderAuthChrome();
      renderAuthPageUI();
      showToast("Signed out — returned to local Guest Mode");
    };
    $("btn-auth-signout")?.addEventListener("click", handleSignOut);
    $("btn-ws-signout")?.addEventListener("click", handleSignOut);

    // Docs Modal
    $("btn-open-guide").addEventListener("click", () => $("guide-modal").classList.add("open"));
    $("btn-close-guide").addEventListener("click", () => $("guide-modal").classList.remove("open"));
    $("guide-modal").addEventListener("click", (e) => {
      if (e.target === $("guide-modal")) $("guide-modal").classList.remove("open");
    });
  }

  /* =================== BOOTSTRAP =================== */

  async function init() {
    restoreSpaRedirectIfNeeded();
    const authCallback = inspectAuthCallbackParams();
    const initialRoute = parseWindowLocation();
    if (authCallback.forceRoute) {
      initialRoute.route = authCallback.forceRoute;
    }
    if (initialRoute.symbol) state.symbol = initialRoute.symbol;

    $("input-td-key").value = state.twelveDataKey;
    syncExperienceModeChrome();
    applyTheme(state.theme);
    bindEvents();
    syncSliderLabels();
    syncWorkspacePanelsUI();
    syncLayerSwitchesUI();
    renderPortfolioBasketTags();
    initSupabaseClient();
    if (state.sb && authCallback.tokenHash && authCallback.tokenType) {
      try {
        await state.sb.auth.verifyOtp({
          token_hash: authCallback.tokenHash,
          type: authCallback.tokenType,
        });
        window.history.replaceState(null, "", `${APP_BASE}/workspace`);
      } catch (_) {}
    } else if (state.sb && authCallback.hasTokenCallback) {
      try {
        await state.sb.auth.getSession();
        if ((window.location.hash || "").includes("access_token=")) {
          window.history.replaceState(null, "", `${APP_BASE}/workspace`);
        }
      } catch (_) {}
    }
    if (state.authUrlNotice) {
      setAuthFeedback(state.authUrlNotice.message, state.authUrlNotice.kind);
    }
    renderAuthChrome();

    try {
      await initRuntimeEngine();
    } catch (err) {
      $("global-datasource").textContent = `Engine initialization error: ${err.message || err}`;
      return;
    }

    renderInstrumentDropdown();
    syncActiveSecurityChrome();
    renderStrategyCards();
    renderAuditUI();
    initTradingViewCharts();

    await navigateTo(initialRoute.route, {
      symbol: state.symbol,
      pushHistory: window.location.pathname === "/" || window.location.pathname === `${APP_BASE}/`,
    });

    if (state.runtimeMode === "server") {
      await pollLiveStatus();
      state.serverPollTimer = setInterval(pollLiveStatus, 1400);
    } else {
      renderLiveStatusUI();
    }

    window.addEventListener("resize", () => requestAnimationFrame(resizeAllCharts));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
