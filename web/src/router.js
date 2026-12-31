import { APP_BASE, notifyStore, state } from "./store.js";
import { $ } from "./utils/format.js";
import { applyLanguageToSubtree } from "./utils/i18n.js";

const ASSET_VER = "?v=6.13.0";

const QUANT_ROUTES = new Set(["terminal", "research", "broker", "audit"]);
const PUBLIC_LEGAL_ROUTES = new Set(["legal", "terms", "privacy", "refund", "disclaimers"]);

export function isPublicLegalRoute(route) {
  return PUBLIC_LEGAL_ROUTES.has(String(route || "").toLowerCase());
}

const ROUTE_TABLE = {
  home: {
    title: "Morning Market Pulse & Command Center",
    hasSymbolParam: false,
    loader: () => import(`./pages/homePage.js${ASSET_VER}`),
  },
  investor: {
    title: "Ticker Research Dossier",
    hasSymbolParam: true,
    loader: () => import(`./pages/investorPage.js${ASSET_VER}`),
  },
  institutions: {
    title: "Smart Money — Live SEC 13F Tracker",
    hasSymbolParam: false,
    loader: () => import(`./pages/institutionsPage.js${ASSET_VER}`),
  },
  screener: {
    title: "Cross-Sectional Factor Screener",
    hasSymbolParam: false,
    loader: () => import(`./pages/screenerPage.js${ASSET_VER}`),
  },
  portfolio: {
    title: "Portfolio Holdings, Markowitz Optimizer & DRIP Studio",
    hasSymbolParam: false,
    loader: () => import(`./pages/portfolioPage.js${ASSET_VER}`),
  },
  coach: {
    title: "Trade Coach — Multi-Broker Sync & AI Psychology Audit",
    hasSymbolParam: false,
    loader: () => import(`./pages/coachPage.js${ASSET_VER}`),
  },
  terminal: {
    title: "Causal T+1 Quant Terminal",
    hasSymbolParam: true,
    loader: () => import(`./pages/terminalPage.js${ASSET_VER}`),
  },
  research: {
    title: "Walk-Forward Optimizer & Friction Attribution",
    hasSymbolParam: false,
    loader: () => import(`./pages/researchPage.js${ASSET_VER}`),
  },
  broker: {
    title: "Forward Paper Execution Desk",
    hasSymbolParam: false,
    loader: () => import(`./pages/brokerPage.js${ASSET_VER}`),
  },
  workspace: {
    title: "Workspace, Alerts, Journal & Watchlists",
    hasSymbolParam: false,
    loader: () => import(`./pages/workspacePage.js${ASSET_VER}`),
  },
  audit: {
    title: "Quantitative Invariant Audit",
    hasSymbolParam: false,
    loader: () => import(`./pages/auditPage.js${ASSET_VER}`),
  },
  membership: {
    title: "Private Membership",
    hasSymbolParam: false,
    loader: () => import(`./pages/membershipPage.js${ASSET_VER}`),
  },
  auth: {
    title: "Account Profile & Sign-In",
    hasSymbolParam: false,
    loader: () => import(`./pages/authPage.js${ASSET_VER}`),
  },
  legal: {
    title: "Legal & Compliance Hub",
    hasSymbolParam: false,
    legalTab: "terms",
    loader: () => import(`./pages/legalPage.js${ASSET_VER}`),
  },
  terms: {
    title: "Terms of Service",
    hasSymbolParam: false,
    legalTab: "terms",
    loader: () => import(`./pages/legalPage.js${ASSET_VER}`),
  },
  privacy: {
    title: "Privacy Policy (PIPEDA & BC PIPA)",
    hasSymbolParam: false,
    legalTab: "privacy",
    loader: () => import(`./pages/legalPage.js${ASSET_VER}`),
  },
  refund: {
    title: "14-Day Refund & Auto-Renewal Policy",
    hasSymbolParam: false,
    legalTab: "refund",
    loader: () => import(`./pages/legalPage.js${ASSET_VER}`),
  },
  disclaimers: {
    title: "Disclaimers, Backtest Disclosure & CASL",
    hasSymbolParam: false,
    legalTab: "disclaimers",
    loader: () => import(`./pages/legalPage.js${ASSET_VER}`),
  },
};

let activeController = null;
let activeRouteKey = null;
let navGeneration = 0;

export function buildRouteHref(route, symbolOverride = null) {
  const canonical =
    route === "masters" ? "institutions" : route === "ideas" ? "screener" : route;
  if (canonical === "home") {
    return `${APP_BASE}/`;
  }
  const def = ROUTE_TABLE[canonical];
  const rawSym = (symbolOverride || state.symbol || "").trim().toUpperCase();
  if (def?.hasSymbolParam) {
    return rawSym
      ? `${APP_BASE}/${canonical}/${encodeURIComponent(rawSym)}`
      : `${APP_BASE}/${canonical}`;
  }
  return `${APP_BASE}/${canonical}`;
}

export function restoreSpaRedirectIfNeeded() {
  try {
    const saved = sessionStorage.getItem("oxide_spa_redirect");
    if (saved) {
      sessionStorage.removeItem("oxide_spa_redirect");
      window.history.replaceState(null, "", saved);
    }
  } catch (_) {}
}

export function parseWindowLocation() {
  let path = window.location.pathname || "/";
  if (APP_BASE && path.startsWith(APP_BASE)) {
    path = path.slice(APP_BASE.length) || "/";
  }
  const clean = path.replace(/^\/+|\/+$/g, "");
  if (!clean) {
    return {
      route: "home",
      symbol: null,
      explicitUrl: true,
    };
  }

  const parts = clean.split("/");
  const rawHead = parts[0].toLowerCase();
  const head =
    rawHead === "masters" ? "institutions" : rawHead === "ideas" ? "screener" : rawHead;

  if (head === "investor" || head === "terminal") {
    let sym = null;
    try {
      sym = parts[1] ? decodeURIComponent(parts[1]).toUpperCase() : null;
    } catch (_) {
      sym = null;
    }
    return { route: head, symbol: sym, explicitUrl: true };
  }

  if (ROUTE_TABLE[head]) {
    return { route: head, symbol: null, explicitUrl: true };
  }

  return {
    route: "home",
    symbol: null,
    explicitUrl: false,
  };
}

export function syncExperienceModeChrome() {
  const mode = state.experienceMode;
  const quantOpen = Boolean(state.quantLabExpanded || mode === "quant");
  document.body.setAttribute("data-exp-mode", mode);
  localStorage.setItem("oxide_exp_mode_v4", mode);
  localStorage.setItem("oxide_quant_lab_open_v6", quantOpen ? "1" : "0");

  const qBtn = $("btn-toggle-quant-lab");
  if (qBtn) {
    qBtn.classList.toggle("active", quantOpen);
    qBtn.setAttribute("aria-pressed", String(quantOpen));
  }

  const div = $("nav-quant-divider");
  if (div) div.hidden = !quantOpen;

  document.querySelectorAll("#primary-hub-nav .nav-tab[data-quant-tab]").forEach((tab) => {
    tab.hidden = !quantOpen;
  });

  $("brand-home-link")?.setAttribute("href", buildRouteHref("home"));
  document.querySelectorAll("a[data-route]").forEach((anchor) => {
    const r = anchor.dataset.route;
    if (!r) return;
    anchor.setAttribute(
      "href",
      r === "investor" || r === "terminal" ? buildRouteHref(r, state.symbol) : buildRouteHref(r)
    );
  });
}

export async function setExperienceMode(nextMode, options = {}) {
  const { navigateIfHidden = false } = options;
  state.experienceMode = nextMode;
  if (nextMode === "quant") {
    state.quantLabExpanded = true;
  }
  syncExperienceModeChrome();
  notifyStore("route");
  notifyStore("experience_mode");

  if (navigateIfHidden && nextMode === "quant" && !QUANT_ROUTES.has(state.activeRoute)) {
    await navigateTo("terminal", { symbol: state.symbol });
  }
}

export async function navigateTo(rawRoute, options = {}) {
  const route = rawRoute === "masters" ? "institutions" : rawRoute;
  const def = ROUTE_TABLE[route] || ROUTE_TABLE.home;
  const { symbol = null, pushHistory = true } = options;
  const gen = ++navGeneration;

  // Close mobile nav menu & bottom More sheet after selecting any route
  const navEl = $("primary-hub-nav");
  if (navEl?.classList.contains("mobile-open")) {
    navEl.classList.remove("mobile-open");
    $("btn-mobile-nav-toggle")?.setAttribute("aria-expanded", "false");
  }
  const moreSheet = $("mobile-more-sheet");
  if (moreSheet && !moreSheet.hidden) {
    moreSheet.hidden = true;
    const moreBg = $("mobile-more-backdrop");
    if (moreBg) moreBg.hidden = true;
    $("btn-mobile-more-nav")?.setAttribute("aria-expanded", "false");
  }

  let symbolChanged = false;
  if (symbol && symbol.toUpperCase() !== state.symbol) {
    state.symbol = symbol.toUpperCase();
    state.customCandles = null;
    state.customSource = null;
    symbolChanged = true;
    notifyStore("symbol");
  }

  if (QUANT_ROUTES.has(route)) {
    state.quantLabExpanded = true;
    state.experienceMode = "quant";
  } else if (route === "screener" || route === "portfolio") {
    if (state.experienceMode === "investor") state.experienceMode = "advanced";
  }

  state.activeRoute = route;
  if (def.legalTab) {
    state.legalActiveTab = def.legalTab;
  }
  const href = buildRouteHref(route, state.symbol);
  if (pushHistory && window.location.pathname !== href) {
    window.history.pushState({ route, symbol: state.symbol }, "", href);
  }

  document.title = `OxideQuant — ${
    def.hasSymbolParam && state.symbol ? `${state.symbol} · ${def.title}` : def.title
  }`;

  syncExperienceModeChrome();
  notifyStore("route");
  document.querySelectorAll(".primary-nav .nav-tab").forEach((el) => {
    const tabRoute = el.dataset.route === "masters" ? "institutions" : el.dataset.route;
    el.classList.toggle("active", tabRoute === route);
  });

  const primaryBottomRoutes = new Set(["home", "investor", "portfolio", "coach"]);
  document.querySelectorAll("#mobile-bottom-nav .mb-nav-item[data-route]").forEach((el) => {
    const tabRoute = el.dataset.route === "masters" ? "institutions" : el.dataset.route;
    el.classList.toggle("active", tabRoute === route);
  });
  $("btn-mobile-more-nav")?.classList.toggle("active", !primaryBottomRoutes.has(route));
  document.querySelectorAll("#mobile-more-sheet .mobile-sheet-tile[data-route]").forEach((el) => {
    const tabRoute = el.dataset.route === "masters" ? "institutions" : el.dataset.route;
    el.classList.toggle("active", tabRoute === route);
  });

  const showRail = route === "terminal" && !state.railCollapsed;
  const wsGrid = $("workspace-grid");
  if (wsGrid) wsGrid.setAttribute("data-layout", showRail ? "with-rail" : "full-width");

  const outlet = $("route-outlet");
  if (!outlet) return;

  if (activeRouteKey === route && activeController) {
    if (symbolChanged && typeof activeController.onSymbolChange === "function") {
      try {
        await activeController.onSymbolChange(state.symbol);
      } catch (_) {}
    }
    return;
  }

  if (activeController && typeof activeController.unmount === "function") {
    try {
      activeController.unmount();
    } catch (_) {}
  }
  activeController = null;
  activeRouteKey = null;
  outlet.innerHTML = `<div class="surface-card" style="padding:18px;display:flex;flex-direction:column;gap:10px;"><span class="skeleton-bar" style="width:35%;height:16px"></span><span class="skeleton-bar" style="width:72%"></span><span class="skeleton-bar" style="width:55%"></span></div>`;

  try {
    const mod = await def.loader();
    if (gen !== navGeneration) return;
    outlet.innerHTML = "";
    const controller = mod.createPageController({ navigateTo, setExperienceMode });
    await controller.mount(outlet);
    if (gen !== navGeneration) {
      try {
        controller.unmount?.();
      } catch (_) {}
      return;
    }
    activeController = controller;
    activeRouteKey = route;
    outlet.querySelectorAll("a[data-route]").forEach((anchor) => {
      const r = anchor.dataset.route;
      if (!r) return;
      anchor.setAttribute(
        "href",
        r === "investor" || r === "terminal"
          ? buildRouteHref(r, anchor.dataset.symbol || state.symbol)
          : buildRouteHref(r)
      );
    });
    applyLanguageToSubtree(outlet);
    window.scrollTo({ top: 0, behavior: "instant" });
  } catch (err) {
    console.error(`[router] Failed to load route "${route}":`, err);
    if (gen !== navGeneration) return;
    activeController = null;
    activeRouteKey = null;
    outlet.innerHTML = `<div class="surface-card"><div class="empty-cell">Failed to load ${def.title}. <button type="button" class="btn-outline" id="route-retry-btn">Retry</button></div></div>`;
    outlet.querySelector("#route-retry-btn")?.addEventListener("click", () =>
      navigateTo(route, { symbol: state.symbol, pushHistory: false })
    );
  }
}

export function initRouterEvents() {
  document.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    const link = e.target.closest("[data-route]");
    if (!link) return;
    e.preventDefault();
    const sym = link.dataset.symbol || null;
    navigateTo(link.dataset.route, { symbol: sym });
  });

  window.addEventListener("popstate", () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const parsed = parseWindowLocation();
    navigateTo(parsed.route, { symbol: parsed.symbol, pushHistory: false });
  });
}
