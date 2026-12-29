import { APP_BASE, notifyStore, state } from "./store.js";
import { $ } from "./utils/format.js";

const ASSET_VER = "?v=4.6.0";

const ROUTE_TABLE = {
  investor: {
    title: "Ticker Research Dossier",
    allowedModes: ["investor", "advanced"],
    hasSymbolParam: true,
    loader: () => import(`./pages/investorPage.js${ASSET_VER}`),
  },
  institutions: {
    title: "Live SEC 13F Filings & Factor Disciplines",
    allowedModes: ["investor", "advanced"],
    hasSymbolParam: false,
    loader: () => import(`./pages/institutionsPage.js${ASSET_VER}`),
  },
  ideas: {
    title: "Live Market Ideas",
    allowedModes: ["investor", "advanced"],
    hasSymbolParam: false,
    loader: () => import(`./pages/ideasPage.js${ASSET_VER}`),
  },
  screener: {
    title: "Cross-Sectional Factor Screener",
    allowedModes: ["advanced", "quant"],
    hasSymbolParam: false,
    loader: () => import(`./pages/screenerPage.js${ASSET_VER}`),
  },
  portfolio: {
    title: "Multi-Asset Markowitz Portfolio Studio",
    allowedModes: ["advanced", "quant"],
    hasSymbolParam: false,
    loader: () => import(`./pages/portfolioPage.js${ASSET_VER}`),
  },
  terminal: {
    title: "Causal T+1 Quant Terminal",
    allowedModes: ["quant"],
    hasSymbolParam: true,
    loader: () => import(`./pages/terminalPage.js${ASSET_VER}`),
  },
  research: {
    title: "Walk-Forward Optimizer & Friction Attribution",
    allowedModes: ["quant"],
    hasSymbolParam: false,
    loader: () => import(`./pages/researchPage.js${ASSET_VER}`),
  },
  broker: {
    title: "Forward Paper Execution Desk",
    allowedModes: ["quant"],
    hasSymbolParam: false,
    loader: () => import(`./pages/brokerPage.js${ASSET_VER}`),
  },
  workspace: {
    title: "Cloud Workspace & Watchlists",
    allowedModes: ["investor", "advanced", "quant"],
    hasSymbolParam: false,
    loader: () => import(`./pages/workspacePage.js${ASSET_VER}`),
  },
  audit: {
    title: "12-Check Quantitative Invariant Audit",
    allowedModes: ["quant"],
    hasSymbolParam: false,
    loader: () => import(`./pages/auditPage.js${ASSET_VER}`),
  },
  auth: {
    title: "Cloud Account & Authentication",
    allowedModes: ["investor", "advanced", "quant"],
    hasSymbolParam: false,
    loader: () => import(`./pages/authPage.js${ASSET_VER}`),
  },
};

let activeController = null;
let activeRouteKey = null;
let navGeneration = 0;

export function buildRouteHref(route, symbolOverride = null) {
  const canonical = route === "masters" ? "institutions" : route;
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
      route: state.experienceMode === "quant" ? "terminal" : "investor",
      symbol: null,
      explicitUrl: false,
    };
  }

  const parts = clean.split("/");
  const rawHead = parts[0].toLowerCase();
  const head = rawHead === "masters" ? "institutions" : rawHead;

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
    route: state.experienceMode === "quant" ? "terminal" : "investor",
    symbol: null,
    explicitUrl: false,
  };
}

export function syncExperienceModeChrome() {
  const mode = state.experienceMode;
  document.body.setAttribute("data-exp-mode", mode);
  localStorage.setItem("oxide_exp_mode_v4", mode);

  $("btn-mode-investor")?.classList.toggle("active", mode === "investor" || mode === "advanced");
  const advBtn = $("btn-toggle-advanced");
  if (advBtn) {
    const isAdv = mode === "advanced";
    advBtn.classList.toggle("on", isAdv);
    advBtn.setAttribute("aria-pressed", String(isAdv));
  }
  $("btn-mode-quant")?.classList.toggle("active", mode === "quant");

  document.querySelectorAll("#primary-hub-nav .nav-tab[data-hub-vis]").forEach((tab) => {
    const allowed = (tab.dataset.hubVis || "").split(",");
    tab.hidden = !allowed.includes(mode);
  });

  const regChip = $("header-regime-chip");
  if (regChip) regChip.hidden = mode === "investor";

  const homeHref =
    mode === "quant"
      ? buildRouteHref("terminal", state.symbol)
      : buildRouteHref("investor", state.symbol);
  $("brand-home-link")?.setAttribute("href", homeHref);
  $("nav-link-investor")?.setAttribute("href", buildRouteHref("investor", state.symbol));
  $("nav-link-terminal")?.setAttribute("href", buildRouteHref("terminal", state.symbol));
}

export async function setExperienceMode(nextMode, options = {}) {
  const { navigateIfHidden = true } = options;
  state.experienceMode = nextMode;
  syncExperienceModeChrome();
  notifyStore("experience_mode");

  if (navigateIfHidden) {
    const def = ROUTE_TABLE[state.activeRoute];
    if (def && !def.allowedModes.includes(nextMode)) {
      const fallbackRoute = nextMode === "quant" ? "terminal" : "investor";
      await navigateTo(fallbackRoute, { symbol: state.symbol });
    }
  }
}

export async function navigateTo(rawRoute, options = {}) {
  const route = rawRoute === "masters" ? "institutions" : rawRoute;
  const def = ROUTE_TABLE[route] || ROUTE_TABLE.investor;
  const { symbol = null, pushHistory = true } = options;
  const gen = ++navGeneration;

  let symbolChanged = false;
  if (symbol && symbol.toUpperCase() !== state.symbol) {
    state.symbol = symbol.toUpperCase();
    state.customCandles = null;
    state.customSource = null;
    symbolChanged = true;
    notifyStore("symbol");
  }

  if (!def.allowedModes.includes(state.experienceMode)) {
    if (def.allowedModes.includes("advanced") && state.experienceMode === "investor") {
      state.experienceMode = "advanced";
    } else if (def.allowedModes.includes("quant")) {
      state.experienceMode = "quant";
    } else {
      state.experienceMode = "investor";
    }
  }

  state.activeRoute = route;
  const href = buildRouteHref(route, state.symbol);
  if (pushHistory && window.location.pathname !== href) {
    window.history.pushState({ route, symbol: state.symbol }, "", href);
  }

  document.title = `OxideQuant — ${
    def.hasSymbolParam && state.symbol ? `${state.symbol} · ${def.title}` : def.title
  }`;

  syncExperienceModeChrome();
  document.querySelectorAll(".primary-nav .nav-tab").forEach((el) => {
    const tabRoute = el.dataset.route === "masters" ? "institutions" : el.dataset.route;
    el.classList.toggle("active", tabRoute === route);
  });

  const showRail = route === "terminal" && !state.railCollapsed;
  const wsGrid = $("workspace-grid");
  if (wsGrid) wsGrid.setAttribute("data-layout", showRail ? "with-rail" : "full-width");

  const outlet = $("route-outlet");
  if (!outlet) return;

  // If already mounted on the same route and only symbol changed, let the controller update smoothly
  if (activeRouteKey === route && activeController) {
    if (symbolChanged && typeof activeController.onSymbolChange === "function") {
      try {
        await activeController.onSymbolChange(state.symbol);
      } catch (_) {}
    }
    return;
  }

  // Unmount previous route page cleanly (destroying its chart instances & listeners)
  if (activeController && typeof activeController.unmount === "function") {
    try {
      activeController.unmount();
    } catch (_) {}
  }
  activeController = null;
  activeRouteKey = null;
  outlet.innerHTML = `<div class="surface-card"><div class="empty-cell">Loading ${def.title}...</div></div>`;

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
    window.scrollTo({ top: 0, behavior: "instant" });
  } catch (err) {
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
  // Global link delegation for any <a data-route="..."> across shell and lazy pages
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
