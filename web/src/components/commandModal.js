import { searchLiveSymbols } from "../services/liveIntel.js";
import { saveJsonStorage, state, subscribeStore } from "../store.js";
import { renderTickerIconHtml } from "../utils/entityIcons.js";
import { $, escapeHtml, showToast } from "../utils/format.js";
import { addSymbolToPortfolio, selectPrimarySymbol, toggleWatchlistPin } from "./shell.js";
import { navigateTo } from "../router.js";

function toastPortfolioAddResult(symbol, res) {
  if (!res || res.status === "invalid") return;
  const msg =
    res.status === "duplicate"
      ? `${symbol} is already in Portfolio Studio`
      : res.status === "evicted"
      ? `Added ${symbol} to Portfolio Studio (replaced ${res.evicted})`
      : `Added ${symbol} to Portfolio Studio`;
  showToast(msg, {
    tone: res.status === "duplicate" ? "info" : "success",
    actionLabel: "View Portfolio",
    onAction: () => {
      state.portfolioActiveSubtab = "optimizer";
      navigateTo("portfolio");
    },
  });
}

let lastFocusedTrigger = null;
let kbIndex = 0;
let lastFilteredItems = [];

function extractDynamicSponsorKey(inst) {
  if (inst.sector !== "mutual_fund" && inst.sector !== "passive_etf") return null;
  const raw = String(inst.issuer_or_industry || "").split("·")[0].trim();
  if (!raw || raw.includes("Open-End") || raw.endsWith("ETF") || raw === "US Market") return null;
  return raw;
}

export function openCommandModal(target = "primary") {
  if (document.activeElement instanceof HTMLElement && !$("command-modal")?.contains(document.activeElement)) {
    lastFocusedTrigger = document.activeElement;
  }
  state.commandTarget = target;
  kbIndex = 0;
  if ($("cmd-target-label")) {
    $("cmd-target-label").textContent =
      target === "portfolio" ? "Add to Portfolio Basket" : "Research Live Security";
  }
  const modal = $("command-modal");
  if (!modal) return;
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  renderCommandResults();
  setTimeout(() => $("cmd-search-input")?.focus(), 20);
}

export function closeCommandModal() {
  const modal = $("command-modal");
  if (!modal || !modal.classList.contains("open")) return;
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  if (lastFocusedTrigger && typeof lastFocusedTrigger.focus === "function") {
    try {
      lastFocusedTrigger.focus();
    } catch (_) {}
  }
  lastFocusedTrigger = null;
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
      const results = await searchLiveSymbols(q);
      if (state.cmdSearchQuery.trim() === q) {
        state.remoteSearchResults = results;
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

export function renderCommandResults() {
  if (!state.catalog) return;
  const listEl = $("cmd-results-list");
  const sponsorBar = $("cmd-live-sponsors-bar");
  if (!listEl) return;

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
    if (univ === "BOND_CMD" && inst.sector !== "fixed_income_commodity") return false;
    if (univ === "MF" && inst.sector !== "mutual_fund") return false;
    if (
      univ === "TECH_SEMI" &&
      inst.sector !== "information_technology" &&
      inst.sector !== "technology_semis"
    ) {
      return false;
    }
    if (univ === "HEALTH_FIN" && inst.sector !== "healthcare" && inst.sector !== "financials") {
      return false;
    }
    if (
      univ === "CYCLICAL_REAL" &&
      inst.sector !== "consumer" &&
      inst.sector !== "industrials_energy" &&
      inst.sector !== "communication_utilities" &&
      inst.sector !== "real_estate_materials"
    ) {
      return false;
    }
    if (
      univ === "EQUITIES" &&
      (inst.sector === "passive_etf" ||
        inst.sector === "fixed_income_commodity" ||
        inst.sector === "mutual_fund" ||
        inst.sector === "crypto_spot")
    ) {
      return false;
    }
    if (univ === "Crypto Spot" && inst.sector !== "crypto_spot") return false;

    if (q) {
      const hay = `${inst.symbol} ${inst.name} ${inst.universe} ${inst.issuer_or_industry} ${inst.sector_label}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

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

  const recentStrip = $("cmd-recent-strip");
  if (recentStrip) {
    const recents = Array.isArray(state.recentSymbols) ? state.recentSymbols : [];
    if (!q && recents.length > 0) {
      recentStrip.hidden = false;
      recentStrip.innerHTML = `<span class="subfilter-label">Recently Viewed:</span>`;
      for (const sym of recents) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `sub-chip ${sym === state.symbol ? "active" : ""}`;
        chip.style.display = "inline-flex";
        chip.style.alignItems = "center";
        chip.style.gap = "5px";
        chip.innerHTML = `${renderTickerIconHtml(sym, { size: 14 })}<span>${escapeHtml(sym)}</span>`;
        chip.addEventListener("click", async (ev) => {
          closeCommandModal();
          if (ev.shiftKey || state.commandTarget === "portfolio") {
            toastPortfolioAddResult(sym, addSymbolToPortfolio(sym));
          } else {
            await selectPrimarySymbol(sym);
          }
        });
        recentStrip.appendChild(chip);
      }
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "sub-chip";
      clearBtn.style.marginLeft = "auto";
      clearBtn.textContent = "Clear";
      clearBtn.addEventListener("click", () => {
        state.recentSymbols = [];
        saveJsonStorage("oxide_recent_symbols_v1", []);
        renderCommandResults();
      });
      recentStrip.appendChild(clearBtn);
    } else {
      recentStrip.hidden = true;
      recentStrip.innerHTML = "";
    }
  }

  const filtered =
    state.cmdLiveSponsorFilter === "ALL"
      ? baseFiltered
      : baseFiltered.filter((inst) => extractDynamicSponsorKey(inst) === state.cmdLiveSponsorFilter);

  // Rank exact/prefix ticker matches ahead of substring matches when typing
  if (q) {
    const qUp = q.toUpperCase();
    filtered.sort((a, b) => {
      const aExact = a.symbol === qUp ? 0 : a.symbol.startsWith(qUp) ? 1 : 2;
      const bExact = b.symbol === qUp ? 0 : b.symbol.startsWith(qUp) ? 1 : 2;
      return aExact - bExact;
    });
  }

  lastFilteredItems = filtered;
  if (kbIndex >= filtered.length) kbIndex = Math.max(0, filtered.length - 1);

  const secTotal = state.liveUniverse?.total_sec_equities_indexed || poolMap.size;
  if ($("cmd-results-count")) {
    $("cmd-results-count").textContent = state.remoteSearchLoading
      ? `Searching ${secTotal.toLocaleString("en-US")}+ live SEC & exchange securities...`
      : `Showing ${filtered.length} live matches (${secTotal.toLocaleString("en-US")}+ SEC equities indexed live)`;
  }

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-cell">${
      state.remoteSearchLoading
        ? "Querying live SEC EDGAR & exchange symbology..."
        : `No live matches for "${escapeHtml(
            state.cmdSearchQuery
          )}". Press Enter or click "Load Typed Symbol" below to query any US equity, mutual fund, ETF, or crypto pair directly.`
    }</div>`;
    return;
  }

  const frag = document.createDocumentFragment();
  filtered.forEach((inst, idx) => {
    const pinned = state.watchlist.includes(inst.symbol);
    const isSelected =
      state.commandTarget === "primary"
        ? inst.symbol === state.symbol
        : state.portfolioSymbols.includes(inst.symbol);

    const row = document.createElement("div");
    row.className = `cmd-row ${isSelected ? "selected" : ""} ${idx === kbIndex ? "kb-active" : ""}`;
    row.dataset.cmdIdx = String(idx);
    row.innerHTML = `
      <button type="button" class="pin-btn ${pinned ? "pinned" : ""}" title="${
      pinned ? "Unpin from Watchlist" : "Pin to Watchlist"
    }">
        <svg class="icon-14"><use href="#ic-pin"></use></svg>
      </button>
      ${renderTickerIconHtml(inst.symbol, { size: 26, meta: inst })}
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

    row.addEventListener("mouseenter", () => {
      if (kbIndex === idx) return;
      kbIndex = idx;
      listEl.querySelectorAll(".cmd-row.kb-active").forEach((el) => el.classList.remove("kb-active"));
      row.classList.add("kb-active");
    });

    row.addEventListener("click", async (ev) => {
      closeCommandModal();
      if (ev.shiftKey || state.commandTarget === "portfolio") {
        toastPortfolioAddResult(inst.symbol, addSymbolToPortfolio(inst.symbol));
      } else {
        await selectPrimarySymbol(inst.symbol);
      }
    });

    frag.appendChild(row);
  });

  listEl.innerHTML = "";
  listEl.appendChild(frag);
}

export function initCommandModal() {
  $("btn-close-command")?.addEventListener("click", closeCommandModal);
  $("command-modal")?.addEventListener("click", (e) => {
    if (e.target === $("command-modal")) closeCommandModal();
  });

  window.addEventListener("keydown", (e) => {
    if ($("app-shell")?.classList.contains("invite-locked")) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCommandModal("primary");
    } else if (e.key === "Escape") {
      closeCommandModal();
      const guide = $("guide-modal");
      if (guide) {
        guide.classList.remove("open");
        guide.setAttribute("aria-hidden", "true");
      }
      const sheet = $("mobile-more-sheet");
      if (sheet && !sheet.hidden) $("btn-close-mobile-sheet")?.click();
    }
  });

  $("cmd-search-input")?.addEventListener("input", (e) => {
    state.cmdSearchQuery = e.target.value;
    kbIndex = 0;
    scheduleRemoteSymbolSearch(state.cmdSearchQuery);
  });

  $("cmd-search-input")?.addEventListener("keydown", async (e) => {
    const listEl = $("cmd-results-list");
    if (e.key === "ArrowDown" && lastFilteredItems.length > 0) {
      e.preventDefault();
      kbIndex = (kbIndex + 1) % lastFilteredItems.length;
      listEl?.querySelectorAll(".cmd-row").forEach((el, i) => {
        const active = i === kbIndex;
        el.classList.toggle("kb-active", active);
        if (active) el.scrollIntoView({ block: "nearest" });
      });
      return;
    }
    if (e.key === "ArrowUp" && lastFilteredItems.length > 0) {
      e.preventDefault();
      kbIndex = (kbIndex - 1 + lastFilteredItems.length) % lastFilteredItems.length;
      listEl?.querySelectorAll(".cmd-row").forEach((el, i) => {
        const active = i === kbIndex;
        el.classList.toggle("kb-active", active);
        if (active) el.scrollIntoView({ block: "nearest" });
      });
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const highlighted = lastFilteredItems[kbIndex]?.symbol;
      const typed = state.cmdSearchQuery.trim().toUpperCase();
      const looksLikeTicker = /^[A-Z0-9.\-]{1,12}$/.test(typed);
      const exactMatch = lastFilteredItems.find((item) => item.symbol === typed)?.symbol;
      const chosen =
        exactMatch ||
        (state.remoteSearchLoading && looksLikeTicker ? typed : null) ||
        highlighted ||
        typed;
      if (!chosen) return;
      closeCommandModal();
      if (e.shiftKey || state.commandTarget === "portfolio") {
        toastPortfolioAddResult(chosen, addSymbolToPortfolio(chosen));
      } else {
        await selectPrimarySymbol(chosen);
      }
    }
  });

  $("btn-cmd-use-typed")?.addEventListener("click", async () => {
    const typed = ($("cmd-search-input")?.value || "").trim().toUpperCase();
    if (!typed) {
      showToast("Enter a ticker symbol first (e.g. NVDA, SPY, BTC-USD)", { tone: "warn" });
      $("cmd-search-input")?.focus();
      return;
    }
    closeCommandModal();
    if (state.commandTarget === "portfolio") {
      toastPortfolioAddResult(typed, addSymbolToPortfolio(typed));
    } else {
      await selectPrimarySymbol(typed);
    }
  });

  document.querySelectorAll("#cmd-universe-tabs .filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.cmdUniverseFilter = pill.dataset.univ;
      state.cmdLiveSponsorFilter = "ALL";
      document
        .querySelectorAll("#cmd-universe-tabs .filter-pill")
        .forEach((p) => p.classList.toggle("active", p === pill));
      renderCommandResults();
    });
  });

  subscribeStore((topic) => {
    if (
      (topic === "watchlist" || topic === "catalog" || topic === "universe" || topic === "portfolio_symbols") &&
      $("command-modal")?.classList.contains("open")
    ) {
      renderCommandResults();
    }
  });
}
