import { applyTheme } from "../charts/theme.js";
import { navigateTo, setExperienceMode, syncExperienceModeChrome } from "../router.js";
import { renderAuthHeaderBadge } from "../services/cloudSync.js";
import { sendBrokerControl, updateHeaderBrokerPill } from "../services/engine.js";
import { getInstrumentMeta } from "../services/liveIntel.js";
import { notifyStore, saveJsonStorage, state, subscribeStore } from "../store.js";
import { $, escapeHtml, showToast } from "../utils/format.js";

export function syncActiveSecurityChrome() {
  const meta = getInstrumentMeta(state.symbol);
  if ($("trig-symbol")) $("trig-symbol").textContent = meta.symbol || "LIVE";
  if ($("trig-name")) $("trig-name").textContent = meta.name;
  renderWatchlistBar();

  const countLabel = document.querySelector("#btn-watchlist-manage span");
  if (countLabel) {
    const secCount = state.liveUniverse?.total_sec_equities_indexed || 0;
    countLabel.textContent =
      secCount > 1000
        ? `Search ${secCount.toLocaleString("en-US")}+ Live Securities`
        : "Search Live Universe";
  }
}

export function renderWatchlistBar() {
  if ($("active-watchlist-title")) {
    $("active-watchlist-title").textContent = state.activeWatchlistName || "LIVE WATCHLIST";
  }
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

export function toggleWatchlistPin(symbol) {
  const upper = String(symbol || "").toUpperCase();
  if (!upper) return;
  const idx = state.watchlist.indexOf(upper);
  if (idx >= 0) {
    if (state.watchlist.length > 1) state.watchlist.splice(idx, 1);
  } else {
    state.watchlist.push(upper);
  }
  saveJsonStorage("oxide_watchlist_v4_live", state.watchlist);
  renderWatchlistBar();
  notifyStore("watchlist");
}

export function addSymbolToPortfolio(symbol) {
  const clean = String(symbol || "").trim().toUpperCase();
  if (!clean || state.portfolioSymbols.includes(clean)) return;
  if (state.portfolioSymbols.length >= 10) state.portfolioSymbols.shift();
  state.portfolioSymbols.push(clean);
  notifyStore("portfolio_symbols");
}

export async function selectPrimarySymbol(symbol) {
  const clean = String(symbol || "").trim().toUpperCase();
  if (!clean) return;

  if (state.activeRoute === "institutions" || state.activeRoute === "research") {
    await navigateTo(state.activeRoute, { symbol: clean });
  } else if (state.activeRoute === "broker") {
    state.symbol = clean;
    syncActiveSecurityChrome();
    await sendBrokerControl({
      action: "configure",
      symbol: state.symbol,
      timeframe: state.timeframe,
    });
  } else if (state.experienceMode === "quant") {
    await navigateTo("terminal", { symbol: clean });
  } else {
    await navigateTo("investor", { symbol: clean });
  }
}

export function initShellChrome({ openCommandModal }) {
  applyTheme(state.theme);
  syncExperienceModeChrome();
  renderAuthHeaderBadge();
  syncActiveSecurityChrome();
  updateHeaderBrokerPill();

  if (state.validationReport && $("nav-audit-pill")) {
    $("nav-audit-pill").textContent = `${state.validationReport.passed_count}/${state.validationReport.total_checks}`;
  }

  $("brand-home-link")?.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigateTo(state.experienceMode === "quant" ? "terminal" : "investor");
  });

  $("btn-mode-investor")?.addEventListener("click", async () => {
    await setExperienceMode("investor", { navigateIfHidden: true });
    showToast("Investor Hub active — clean, plain-English research view");
    if (!["investor", "institutions", "ideas", "workspace"].includes(state.activeRoute)) {
      await navigateTo("investor", { symbol: state.symbol });
    }
  });

  $("btn-toggle-advanced")?.addEventListener("click", async () => {
    const next = state.experienceMode === "advanced" ? "investor" : "advanced";
    await setExperienceMode(next, { navigateIfHidden: true });
    showToast(
      next === "advanced"
        ? "Advanced Mode ON — unlocked Factor Screener, Portfolio Studio & technical telemetry"
        : "Advanced Mode OFF — returned to uncluttered Investor Hub"
    );
  });

  $("btn-mode-quant")?.addEventListener("click", async () => {
    await setExperienceMode("quant", { navigateIfHidden: false });
    showToast("Pure Quant Lab active — full T+1 backtester, walk-forward optimizer & live paper desk");
    if (["investor", "institutions", "ideas", "auth"].includes(state.activeRoute)) {
      await navigateTo("terminal", { symbol: state.symbol });
    } else {
      await navigateTo(state.activeRoute, { symbol: state.symbol });
    }
  });

  $("btn-theme-toggle")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  $("btn-open-command")?.addEventListener("click", () => openCommandModal("primary"));
  $("btn-watchlist-manage")?.addEventListener("click", () => openCommandModal("primary"));

  $("btn-open-guide")?.addEventListener("click", () => $("guide-modal")?.classList.add("open"));
  $("btn-close-guide")?.addEventListener("click", () => $("guide-modal")?.classList.remove("open"));
  $("guide-modal")?.addEventListener("click", (e) => {
    if (e.target === $("guide-modal")) $("guide-modal").classList.remove("open");
  });

  subscribeStore((topic) => {
    if (topic === "symbol" || topic === "watchlist" || topic === "cloud_synced") {
      syncActiveSecurityChrome();
    }
    if (topic === "audit" && state.validationReport && $("nav-audit-pill")) {
      $("nav-audit-pill").textContent = `${state.validationReport.passed_count}/${state.validationReport.total_checks}`;
    }
  });
}
