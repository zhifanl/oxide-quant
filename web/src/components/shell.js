import { applyColorblindMode, applyTheme } from "../charts/theme.js";
import { navigateTo, syncExperienceModeChrome } from "../router.js";
import { evaluateAlerts, snoozeAlert } from "../services/alertEngine.js";
import { renderAuthHeaderBadge, updatePriceAlertState } from "../services/cloudSync.js";
import { sendBrokerControl, updateHeaderBrokerPill } from "../services/engine.js";
import { fetchMarketPulse, fetchWatchlistQuotes, getInstrumentMeta } from "../services/liveIntel.js";
import { FREE_ALERT_QUOTA, isMemberFeatureUnlocked } from "../services/memberLocks.js";
import { notifyStore, saveJsonStorage, state, subscribeStore } from "../store.js";
import { renderTickerIconHtml } from "../utils/entityIcons.js";
import { $, escapeHtml, fmtPct, fmtPrice, showToast } from "../utils/format.js";

function syncNavAuditPill() {
  const pill = $("nav-audit-pill");
  if (!pill) return;
  const rep = state.validationReport;
  const passed = rep?.passed_count;
  const total = rep?.total_checks;
  if (typeof passed === "number" && typeof total === "number" && total > 0) {
    pill.textContent = `${passed}/${total}`;
    pill.hidden = false;
  } else {
    pill.textContent = "";
    pill.hidden = true;
  }
}

export function recordRecentSymbol(symbol) {
  const clean = String(symbol || "").trim().toUpperCase();
  if (!clean || clean === "STRESS-REGIME") return;
  const existing = Array.isArray(state.recentSymbols) ? state.recentSymbols : [];
  const next = [clean, ...existing.filter((s) => s !== clean)].slice(0, 8);
  state.recentSymbols = next;
  saveJsonStorage("oxide_recent_symbols_v1", next);
}

function formatMarketSessionLabel(rawStatus) {
  const s = String(rawStatus || "").toUpperCase();
  if (s === "REG_MKT") return "US Market Open";
  if (s === "PRE_MKT") return "Pre-Market";
  if (s === "POST_MKT") return "After-Hours";
  if (s === "CLOSED") return "Market Closed";
  return "Live Feed";
}

export function syncHeaderMarketStatus() {
  const pulse = state.marketPulse;
  const pulseRaw = String(pulse?.market_status || "").toUpperCase();
  const liveRaw = String(state.marketStatus || "").toUpperCase();
  const mkt =
    liveRaw === "REG_MKT" || liveRaw === "OPEN"
      ? liveRaw
      : pulseRaw === "REG_MKT" || pulseRaw === "OPEN"
      ? pulseRaw
      : liveRaw && liveRaw !== "CLOSED" && liveRaw !== "LIVE_24_7"
      ? liveRaw
      : pulseRaw || liveRaw;
  const statusLabel = formatMarketSessionLabel(mkt);

  const chip = $("header-regime-chip");
  const kicker = $("header-mkt-status-kicker");
  const valEl = $("header-regime-val");
  const showRegime =
    state.activeRoute === "terminal" && Boolean(state.backtestResult?.indicators?.length);
  if (chip) chip.hidden = !showRegime;
  if (showRegime && kicker && valEl) {
    kicker.textContent = "REGIME";
  }

  const dot = $("brand-status-dot");
  if (dot) {
    const s = String(mkt || "").toUpperCase();
    dot.dataset.state =
      s === "REG_MKT" || s === "OPEN"
        ? "open"
        : s.includes("PRE") || s.includes("POST") || s.includes("AFTER")
        ? "extended"
        : s.includes("CLOS")
        ? "closed"
        : "live";
  }

  const sub = $("global-datasource");
  if (sub) {
    const spx = pulse?.benchmarks?.find((b) => b.symbol === ".SPX");
    const y10 = pulse?.yield_curve?.find((y) => y.tenor === "10Y");
    const parts = [statusLabel];
    if (spx?.change_pct != null) parts.push(`S&P 500 ${fmtPct(spx.change_pct)}`);
    else if (y10?.yield_pct != null) parts.push(`10Y ${y10.yield_pct.toFixed(2)}%`);
    sub.textContent = parts.join(" · ");
  }
}

export function syncSyntheticWarningBanner(sourceLabel = "") {
  const banner = $("synthetic-data-banner");
  if (!banner) return;
  const src = String(sourceLabel || "").trim();
  const isSynthetic =
    /synthetic|offline fallback|regime-switching/i.test(src) ||
    state.symbol === "STRESS-REGIME";
  if (!isSynthetic || !src) {
    banner.hidden = true;
    banner.innerHTML = "";
    return;
  }
  banner.hidden = false;
  banner.innerHTML = `
    <div>
      <strong>SIMULATED REGIME DATA</strong>
      <span>Active dataset (${escapeHtml(
        src
      )}) is synthetic stress-test data, not a live exchange feed. Select any listed ticker via Cmd+K for live market quotes.</span>
    </div>
  `;
}

const MEMBER_NAV_LINK_IDS = ["nav-link-coach", "nav-link-investor", "nav-link-masters"];

export function syncMemberNavLocks() {
  const unlocked = isMemberFeatureUnlocked(state.user, state.entitlement);
  for (const id of MEMBER_NAV_LINK_IDS) {
    const link = $(id);
    if (!link) continue;
    const existing = link.querySelector(".gold-lock-nav-icon");
    if (unlocked) {
      existing?.remove();
    } else if (!existing) {
      const icon = document.createElement("span");
      icon.className = "gold-lock-nav-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML = '<svg class="icon-12"><use href="#ic-lock"></use></svg>';
      link.appendChild(icon);
    }
  }
}

export function evaluateActivePriceAlerts() {
  const rawAlerts = state.priceAlerts || [];
  const unlocked = isMemberFeatureUnlocked(state.user, state.entitlement);
  const eligibleAlerts = unlocked
    ? rawAlerts
    : rawAlerts.filter((a) => a && a.is_active !== false).slice(0, FREE_ALERT_QUOTA);
  const hits = evaluateAlerts({
    alerts: eligibleAlerts,
    quotesMap: state.watchlistQuotes,
    dossier: state.investorDossier,
  });

  state.triggeredAlerts = hits;
  const banner = $("alert-triggered-banner");
  if (!banner) return hits;
  if (!hits.length) {
    banner.hidden = true;
    banner.innerHTML = "";
    updateShellStickyOffset();
    return hits;
  }

  const first = hits[0];
  const isPersistent = first.persistent !== false;
  banner.hidden = false;
  banner.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <svg class="icon-14" style="color:var(--accent-primary)"><use href="#ic-bell"></use></svg>
      <strong>ALERT TRIGGERED (${hits.length})</strong>
      ${isPersistent ? `<span class="badge badge-pass">NON-EXPIRING</span>` : ""}
      <span>${escapeHtml(first.detail)}${first.alert.note ? ` — ${escapeHtml(first.alert.note)}` : ""}</span>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
      ${
        first.alert.symbol
          ? `<button type="button" class="btn-tonal xs" id="btn-alert-banner-inspect">Inspect ${escapeHtml(first.alert.symbol)}</button>`
          : ""
      }
      <button type="button" class="btn-outline xs" id="btn-alert-banner-manage">Manage Alerts</button>
      ${
        isPersistent
          ? `<button type="button" class="btn-outline xs" id="btn-alert-banner-snooze">Snooze 24h</button>`
          : ""
      }
      <button type="button" class="btn-outline xs" id="btn-alert-banner-dismiss">${
        isPersistent ? "Pause" : "Dismiss"
      }</button>
    </div>
  `;
  banner.querySelector("#btn-alert-banner-inspect")?.addEventListener("click", () => {
    navigateTo("investor", { symbol: first.alert.symbol });
  });
  banner.querySelector("#btn-alert-banner-manage")?.addEventListener("click", () => {
    navigateTo("workspace");
  });
  banner.querySelector("#btn-alert-banner-snooze")?.addEventListener("click", async () => {
    const snoozed = snoozeAlert(first.alert, 24);
    await updatePriceAlertState(first.alert.id, {
      is_active: true,
      triggered_at: snoozed.triggered_at,
      snoozed_until: snoozed.snoozed_until,
    });
    evaluateActivePriceAlerts();
  });
  banner.querySelector("#btn-alert-banner-dismiss")?.addEventListener("click", async () => {
    await updatePriceAlertState(first.alert.id, {
      is_active: false,
      triggered_at: new Date().toISOString(),
    });
    evaluateActivePriceAlerts();
  });
  updateShellStickyOffset();
  return hits;
}

function updateShellStickyOffset() {
  if (typeof document === "undefined") return;
  const topbar = document.querySelector(".topbar");
  const wl = $("global-watchlist-strip");
  const banner = $("synthetic-data-banner");
  const alertBar = $("alert-triggered-banner");
  const h =
    (topbar?.offsetHeight || 52) +
    (wl && !wl.hidden ? wl.offsetHeight : 0) +
    (banner && !banner.hidden ? banner.offsetHeight : 0) +
    (alertBar && !alertBar.hidden ? alertBar.offsetHeight : 0);
  document.documentElement.style.setProperty("--shell-top-offset", `${Math.max(52, h)}px`);
}

export function syncActiveSecurityChrome() {
  const meta = getInstrumentMeta(state.symbol);
  if ($("trig-symbol-icon")) {
    $("trig-symbol-icon").innerHTML = meta.symbol ? renderTickerIconHtml(meta.symbol, { size: 18, meta }) : "";
  }
  if ($("trig-symbol")) $("trig-symbol").textContent = meta.symbol || "LIVE";
  if ($("trig-name")) $("trig-name").textContent = meta.name;
  renderWatchlistBar();

  const countLabel = document.querySelector("#btn-watchlist-manage span");
  if (countLabel) {
    const secCount = state.liveUniverse?.total_sec_equities_indexed || 0;
    countLabel.textContent =
      secCount > 1000
        ? `Search ${secCount.toLocaleString("en-US")}+ securities`
        : "Search securities";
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
    const liveQ = state.watchlistQuotes.get(sym);
    const chgHtml =
      liveQ?.change_pct != null
        ? `<span class="watch-chg ${liveQ.change_pct >= 0 ? "positive" : "negative"}">${fmtPct(
            liveQ.change_pct
          )}</span>`
        : `<span class="watch-tag">${escapeHtml(meta.universe)}</span>`;
    const priceTitle = liveQ?.last != null ? ` · ${fmtPrice(liveQ.last)}` : "";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `watch-chip ${sym === state.symbol ? "active" : ""}`;
    btn.title = `${meta.name}${priceTitle} (${meta.universe})`;
    btn.innerHTML = `${renderTickerIconHtml(sym, { size: 16, meta })}<strong>${escapeHtml(sym)}</strong>${chgHtml}`;
    btn.addEventListener("click", () => selectPrimarySymbol(sym));
    wrap.appendChild(btn);
  }
}

export function toggleWatchlistPin(symbol) {
  const upper = String(symbol || "").toUpperCase();
  if (!upper) return false;
  const idx = state.watchlist.indexOf(upper);
  if (idx >= 0) {
    if (state.watchlist.length <= 1) {
      showToast("Keep at least 1 ticker pinned in your Watchlist");
      return false;
    }
    state.watchlist.splice(idx, 1);
  } else {
    state.watchlist.push(upper);
    fetchWatchlistQuotes([upper], false).catch(() => {});
  }
  saveJsonStorage("oxide_watchlist_v4_live", state.watchlist);
  renderWatchlistBar();
  notifyStore("watchlist");
  return true;
}

export function syncPortfolioCountBadges(pulse = false) {
  const count = Array.isArray(state.portfolioSymbols) ? state.portfolioSymbols.length : 0;
  for (const id of ["nav-portfolio-count", "mb-portfolio-count"]) {
    const el = $(id);
    if (!el) continue;
    if (count > 0) {
      el.hidden = false;
      el.textContent = String(count);
      if (pulse && el.classList) {
        el.classList.remove("badge-pop");
        void el.offsetWidth;
        el.classList.add("badge-pop");
      }
    } else {
      el.hidden = true;
      el.textContent = "";
    }
  }
}

/**
 * Replace the whole Portfolio Studio basket (presets, saved baskets, holdings import,
 * tag removal) while keeping persistence, nav count badges and subscribers in sync.
 */
export function setPortfolioSymbols(symbols, { pulse = true } = {}) {
  const clean = Array.from(
    new Set((symbols || []).map((s) => String(s || "").trim().toUpperCase()).filter(Boolean))
  ).slice(0, 10);
  state.portfolioSymbols = clean;
  state.portfolioReport = null;
  state.portfolioDisciplineVerdicts = null;
  saveJsonStorage("oxide_portfolio_symbols_v1", state.portfolioSymbols);
  syncPortfolioCountBadges(pulse);
  notifyStore("portfolio_symbols");
  return clean;
}

export function addSymbolToPortfolio(symbol) {
  const clean = String(symbol || "").trim().toUpperCase();
  if (!clean) return { status: "invalid", evicted: null };
  if (state.portfolioSymbols.includes(clean)) {
    syncPortfolioCountBadges(false);
    return { status: "duplicate", evicted: null };
  }
  let evicted = null;
  if (state.portfolioSymbols.length >= 10) {
    evicted = state.portfolioSymbols.shift();
  }
  state.portfolioSymbols.push(clean);
  state.portfolioReport = null;
  state.portfolioDisciplineVerdicts = null;
  saveJsonStorage("oxide_portfolio_symbols_v1", state.portfolioSymbols);
  syncPortfolioCountBadges(true);
  notifyStore("portfolio_symbols");
  return { status: evicted ? "evicted" : "added", evicted };
}

export async function selectPrimarySymbol(symbol) {
  const clean = String(symbol || "").trim().toUpperCase();
  if (!clean) return;
  recordRecentSymbol(clean);

  if (state.activeRoute === "research") {
    await navigateTo(state.activeRoute, { symbol: clean });
  } else if (state.activeRoute === "broker") {
    state.symbol = clean;
    syncActiveSecurityChrome();
    await sendBrokerControl({
      action: "configure",
      symbol: state.symbol,
      timeframe: state.timeframe,
    });
  } else if (state.activeRoute === "terminal") {
    await navigateTo("terminal", { symbol: clean });
  } else {
    await navigateTo("investor", { symbol: clean });
  }
}

export function initShellChrome({ openCommandModal }) {
  applyTheme(state.theme);
  applyColorblindMode(state.colorblindSafe);
  syncExperienceModeChrome();
  renderAuthHeaderBadge();
  if (state.symbol) recordRecentSymbol(state.symbol);
  syncActiveSecurityChrome();
  syncPortfolioCountBadges(false);
  updateHeaderBrokerPill();
  updateShellStickyOffset();

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => updateShellStickyOffset());
    const topbar = document.querySelector(".topbar");
    const wl = $("global-watchlist-strip");
    if (topbar) ro.observe(topbar);
    if (wl) ro.observe(wl);
  }
  window.addEventListener("resize", updateShellStickyOffset);

  syncNavAuditPill();

  $("brand-home-link")?.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigateTo("home");
  });

  function setMobileMoreSheetOpen(open) {
    const sheet = $("mobile-more-sheet");
    const backdrop = $("mobile-more-backdrop");
    const moreBtn = $("btn-mobile-more-nav");
    if (sheet) sheet.hidden = !open;
    if (backdrop) backdrop.hidden = !open;
    if (moreBtn) moreBtn.setAttribute("aria-expanded", String(Boolean(open)));
  }

  $("btn-mobile-nav-toggle")?.addEventListener("click", () => {
    const nav = $("primary-hub-nav");
    if (!nav) return;
    const nextOpen = !nav.classList.contains("mobile-open");
    nav.classList.toggle("mobile-open", nextOpen);
    $("btn-mobile-nav-toggle")?.setAttribute("aria-expanded", String(nextOpen));
    if (nextOpen) setMobileMoreSheetOpen(false);
    updateShellStickyOffset();
  });

  $("btn-mobile-more-nav")?.addEventListener("click", () => {
    const sheet = $("mobile-more-sheet");
    if (!sheet) return;
    const nextOpen = sheet.hidden;
    setMobileMoreSheetOpen(nextOpen);
    const nav = $("primary-hub-nav");
    if (nextOpen && nav?.classList.contains("mobile-open")) {
      nav.classList.remove("mobile-open");
      $("btn-mobile-nav-toggle")?.setAttribute("aria-expanded", "false");
    }
  });
  $("btn-close-mobile-sheet")?.addEventListener("click", () => setMobileMoreSheetOpen(false));
  $("mobile-more-backdrop")?.addEventListener("click", () => setMobileMoreSheetOpen(false));

  $("btn-toggle-quant-lab")?.addEventListener("click", () => {
    state.quantLabExpanded = !state.quantLabExpanded;
    if (state.quantLabExpanded) {
      state.experienceMode = "quant";
      showToast("Quant Lab tabs unlocked — Terminal, Walk-Forward, Paper Broker & Audit", {
        tone: "success",
      });
      if (window.innerWidth <= 768) {
        $("primary-hub-nav")?.classList.remove("mobile-open");
        setMobileMoreSheetOpen(true);
      }
    } else {
      state.experienceMode = "advanced";
      showToast("Quant Lab tabs hidden — click Quant Lab anytime to reopen", { tone: "info" });
    }
    syncExperienceModeChrome();
    notifyStore("experience_mode");
  });

  $("btn-theme-toggle")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  $("btn-open-command")?.addEventListener("click", () => openCommandModal("primary"));
  $("btn-watchlist-manage")?.addEventListener("click", () => openCommandModal("primary"));

  const setGuideModalOpen = (open) => {
    const gm = $("guide-modal");
    if (!gm) return;
    gm.classList.toggle("open", open);
    gm.setAttribute("aria-hidden", String(!open));
  };
  $("btn-open-guide")?.addEventListener("click", () => setGuideModalOpen(true));
  $("btn-close-guide")?.addEventListener("click", () => setGuideModalOpen(false));
  $("guide-modal")?.addEventListener("click", (e) => {
    if (e.target === $("guide-modal")) setGuideModalOpen(false);
  });

  // Warm background market pulse + live watchlist quote badges (1-2 subrequests, non-blocking)
  const warmSymbols = Array.from(
    new Set([
      ...(state.watchlist || []),
      ...(state.portfolioLots || []).map((l) => l.symbol),
      ...(state.priceAlerts || []).filter((a) => a.is_active !== false).map((a) => a.symbol),
    ])
  ).slice(0, 25);
  fetchMarketPulse().catch(() => {});
  if (warmSymbols.length) {
    fetchWatchlistQuotes(warmSymbols, false).catch(() => {});
  }

  syncMemberNavLocks();
  subscribeStore((topic) => {
    if (topic === "symbol") {
      recordRecentSymbol(state.symbol);
      syncActiveSecurityChrome();
    } else if (topic === "auth" || topic === "entitlement" || topic === "lang") {
      syncMemberNavLocks();
      evaluateActivePriceAlerts();
    } else if (topic === "watchlist" || topic === "cloud_synced" || topic === "watchlist_quotes") {
      syncActiveSecurityChrome();
      syncHeaderMarketStatus();
      evaluateActivePriceAlerts();
    } else if (topic === "market_pulse" || topic === "route") {
      syncHeaderMarketStatus();
      syncMemberNavLocks();
    } else if (topic === "invite_unlocked") {
      fetchMarketPulse(true).catch(() => {});
      if (state.watchlist?.length) {
        fetchWatchlistQuotes(state.watchlist, false).catch(() => {});
      }
    } else if (topic === "alerts") {
      evaluateActivePriceAlerts();
    } else if (topic === "portfolio_symbols") {
      syncPortfolioCountBadges(false);
    }
    if (topic === "dossier" && state.investorDossier) {
      syncSyntheticWarningBanner(state.investorDossier.data_source);
      evaluateActivePriceAlerts();
      updateShellStickyOffset();
    }
    if (topic === "backtest" && state.backtestResult) {
      syncSyntheticWarningBanner(state.backtestResult.data_source);
      updateShellStickyOffset();
    }
    if (topic === "audit") syncNavAuditPill();
  });
}
