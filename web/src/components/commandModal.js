import { searchLiveSymbols } from "../services/liveIntel.js";
import { state, subscribeStore } from "../store.js";
import { $, escapeHtml } from "../utils/format.js";
import { addSymbolToPortfolio, selectPrimarySymbol, toggleWatchlistPin } from "./shell.js";

function extractDynamicSponsorKey(inst) {
  if (inst.sector !== "mutual_fund" && inst.sector !== "passive_etf") return null;
  const raw = String(inst.issuer_or_industry || "").split("·")[0].trim();
  if (!raw || raw.includes("Open-End") || raw.endsWith("ETF") || raw === "US Market") return null;
  return raw;
}

export function openCommandModal(target = "primary") {
  state.commandTarget = target;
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
  if (!modal) return;
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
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

  const filtered =
    state.cmdLiveSponsorFilter === "ALL"
      ? baseFiltered
      : baseFiltered.filter((inst) => extractDynamicSponsorKey(inst) === state.cmdLiveSponsorFilter);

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

export function initCommandModal() {
  $("btn-close-command")?.addEventListener("click", closeCommandModal);
  $("command-modal")?.addEventListener("click", (e) => {
    if (e.target === $("command-modal")) closeCommandModal();
  });

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCommandModal("primary");
    } else if (e.key === "Escape") {
      closeCommandModal();
      $("guide-modal")?.classList.remove("open");
    }
  });

  $("cmd-search-input")?.addEventListener("input", (e) => {
    state.cmdSearchQuery = e.target.value;
    scheduleRemoteSymbolSearch(state.cmdSearchQuery);
  });

  $("cmd-search-input")?.addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      const typed = state.cmdSearchQuery.trim().toUpperCase();
      if (!typed) return;
      closeCommandModal();
      if (state.commandTarget === "portfolio") addSymbolToPortfolio(typed);
      else await selectPrimarySymbol(typed);
    }
  });

  $("btn-cmd-use-typed")?.addEventListener("click", async () => {
    const typed = ($("cmd-search-input")?.value || "").trim().toUpperCase();
    if (!typed) return;
    closeCommandModal();
    if (state.commandTarget === "portfolio") addSymbolToPortfolio(typed);
    else await selectPrimarySymbol(typed);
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
    if (topic === "watchlist" && $("command-modal")?.classList.contains("open")) {
      renderCommandResults();
    }
  });
}
