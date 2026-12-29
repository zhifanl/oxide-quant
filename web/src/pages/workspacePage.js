import { renderWatchlistBar } from "../components/shell.js";
import { saveUserPreferences, signOutCloud } from "../services/cloudSync.js";
import { getInstrumentMeta, searchLiveSymbols } from "../services/liveIntel.js";
import {
  ALLOC_LABELS,
  saveJsonStorage,
  state,
  subscribeStore,
} from "../store.js";
import { $, escapeHtml, fmtPct, showToast } from "../utils/format.js";

export function createPageController({ navigateTo, setExperienceMode }) {
  let unsubStore = null;

  function template() {
    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">CLOUD WORKSPACE &amp; PREFERENCES</div>
            <h2>Watchlists, Saved Portfolios &amp; Cloud Sync</h2>
            <p>Manage your Supabase Postgres-synced default experience hub, risk settings, multiple named watchlists, saved portfolios, and strategy snapshots.</p>
          </div>
          <div class="hero-actions" id="workspace-account-actions">
            <a href="/auth" class="btn-primary" id="btn-ws-goto-auth" data-route="auth" ${
              state.user ? "hidden" : ""
            }>Sign In to Sync Cloud</a>
            <button type="button" class="btn-outline" id="btn-ws-signout" ${
              state.user ? "" : "hidden"
            }>Sign Out</button>
          </div>
        </div>

        <div class="info-callout" id="workspace-sync-banner"></div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Default Experience &amp; Risk Preferences</h2>
                <span class="card-subtitle">Synced to <code>public.user_preferences</code></span>
              </div>
              <button type="button" class="btn-primary compact" id="btn-save-preferences">
                <svg class="icon-14"><use href="#ic-save"></use></svg>
                <span>Save Preferences</span>
              </button>
            </div>
            <div class="form-grid-pad">
              <div class="grid-2col">
                <div>
                  <label class="field-label" for="pref-display-name">Display Name</label>
                  <input type="text" id="pref-display-name" class="text-input" value="${escapeHtml(
                    state.displayName
                  )}" placeholder="Investor / Researcher" maxlength="60" />
                </div>
                <div>
                  <label class="field-label" for="pref-default-symbol">Default Startup Symbol</label>
                  <input type="text" id="pref-default-symbol" class="text-input" value="${escapeHtml(
                    state.defaultStartupSymbol || state.symbol || ""
                  )}" placeholder="Auto (Live Top Liquid)" maxlength="16" />
                </div>
              </div>

              <div class="grid-2col mt-10">
                <div>
                  <label class="field-label" for="pref-capital">Default Capital (USD)</label>
                  <input type="number" id="pref-capital" class="text-input" value="${
                    state.risk.initial_capital
                  }" min="100" step="500" />
                </div>
                <div>
                  <label class="field-label" for="pref-exp-mode">Default Startup Hub Mode</label>
                  <select id="pref-exp-mode" class="text-input">
                    <option value="investor" ${state.experienceMode === "investor" ? "selected" : ""}>Investor Hub (Clean Everyday Default)</option>
                    <option value="advanced" ${state.experienceMode === "advanced" ? "selected" : ""}>Advanced Mode (Unlocks Screener &amp; Portfolio)</option>
                    <option value="quant" ${state.experienceMode === "quant" ? "selected" : ""}>Pure Quant Lab (Full Backtest Workstation)</option>
                  </select>
                </div>
              </div>

              <div class="grid-2col mt-10">
                <div>
                  <label class="field-label" for="pref-risk-pct">Default ATR Risk / Trade (%)</label>
                  <input type="number" id="pref-risk-pct" class="text-input" value="${
                    state.risk.risk_per_trade_pct
                  }" min="0.25" max="10" step="0.25" />
                </div>
                <div>
                  <label class="field-label" for="pref-sizing-mode">Default Position Sizing</label>
                  <select id="pref-sizing-mode" class="text-input">
                    <option value="atr_risk_parity" ${state.risk.position_sizing_mode === "atr_risk_parity" ? "selected" : ""}>ATR Stop Risk Parity</option>
                    <option value="volatility_target" ${state.risk.position_sizing_mode === "volatility_target" ? "selected" : ""}>Annualized Volatility Target</option>
                    <option value="half_kelly" ${state.risk.position_sizing_mode === "half_kelly" ? "selected" : ""}>Empirical Half-Kelly</option>
                    <option value="cvar_tail_parity" ${state.risk.position_sizing_mode === "cvar_tail_parity" ? "selected" : ""}>Tail-Risk 95% CVaR Parity</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Named Watchlists</h2>
                <span class="card-subtitle">Synced to <code>public.user_watchlists</code> — build focused lists by single fund sponsor, sector, or theme</span>
              </div>
              <button type="button" class="btn-outline compact" id="btn-wl-stage-current" title="Copy currently pinned top-bar symbols into the watchlist builder">
                <span>Copy Active Bar</span>
              </button>
            </div>
            <div class="form-grid-pad">
              <div class="wl-composer-box">
                <div class="basket-add-row">
                  <input type="text" id="input-new-wl-name" class="text-input" placeholder="Watchlist name (e.g. Core Index ETFs, Income Funds, Semiconductors)" maxlength="60" />
                  <button type="button" class="btn-primary compact" id="btn-create-watchlist">
                    <svg class="icon-14"><use href="#ic-save"></use></svg>
                    <span id="btn-create-wl-label">${
                      state.editingWatchlistId != null ? "Update Watchlist" : "Save Watchlist"
                    }</span>
                  </button>
                </div>

                <div class="wl-search-wrap mt-8">
                  <div class="basket-add-row">
                    <input type="text" id="input-new-wl-search" class="text-input" placeholder="Search live ticker, company, or a single fund family to add..." autocomplete="off" />
                    <button type="button" class="btn-tonal compact" id="btn-wl-add-top-matches" title="Add top live search results from this single query">
                      <span>+ Top Matches</span>
                    </button>
                  </div>
                  <div class="wl-suggestions-list" id="new-wl-suggestions" hidden></div>
                </div>

                <div class="basket-tags mt-8" id="new-wl-staged-chips"></div>
              </div>

              <div class="saved-list mt-12" id="saved-watchlists-container"></div>
            </div>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Saved Multi-Asset Portfolios</h2>
              <span class="card-subtitle">Synced to <code>public.saved_portfolios</code></span>
            </div>
          </div>
          <div class="table-scroll">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>Portfolio Name</th>
                  <th>Constituents</th>
                  <th>Methodology &amp; Cadence</th>
                  <th class="num-col">Net Return</th>
                  <th class="num-col">Sharpe</th>
                  <th class="num-col">Div. Benefit</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody id="saved-portfolios-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Saved Quant Backtest Snapshots</h2>
              <span class="card-subtitle">Synced to <code>public.saved_strategies</code></span>
            </div>
          </div>
          <div class="table-scroll">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>Preset Name</th>
                  <th>Symbol &amp; Interval</th>
                  <th>Model</th>
                  <th class="num-col">Net Return</th>
                  <th class="num-col">Sharpe</th>
                  <th class="num-col">Max DD</th>
                  <th>Saved</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody id="saved-strategies-tbody"></tbody>
            </table>
          </div>
        </div>
      </section>
    `;
  }

  function renderAccountBanner() {
    if ($("btn-ws-goto-auth")) $("btn-ws-goto-auth").hidden = Boolean(state.user);
    if ($("btn-ws-signout")) $("btn-ws-signout").hidden = !state.user;
    const banner = $("workspace-sync-banner");
    if (!banner) return;
    if (state.user) {
      banner.innerHTML = `Cloud Sync active as <strong>${escapeHtml(
        state.user.email || "Authenticated User"
      )}</strong> — preferences, tracked SEC 13F institutions, watchlists, portfolios, and paper brokerage state persist in Supabase Postgres with Row-Level Security.`;
    } else {
      banner.innerHTML = `Guest Mode active — preferences, watchlists, and saved portfolios are stored locally in this browser. Sign in on <code>/auth</code> to persist and sync across devices via Supabase Postgres with Row-Level Security.`;
    }
  }

  function renderStagedChips() {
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
        renderStagedChips();
      });
      wrap.appendChild(chip);
    }
  }

  function stageSymbol(sym) {
    const upper = String(sym || "").trim().toUpperCase();
    if (!upper) return;
    if (!state.stagedWatchlistSymbols.includes(upper)) {
      state.stagedWatchlistSymbols.push(upper);
    }
    renderStagedChips();
  }

  function scheduleComposerSearch(rawQuery) {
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
        const items = await searchLiveSymbols(q);
        state.wlSuggestions = items;
        if (!items.length || !$("new-wl-suggestions")) {
          if ($("new-wl-suggestions")) $("new-wl-suggestions").hidden = true;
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
            stageSymbol(it.symbol);
            $("input-new-wl-search").value = "";
            sugBox.hidden = true;
          });
          sugBox.appendChild(btn);
        }
      } catch (_) {}
    }, 220);
  }

  async function addTopLiveMatches() {
    const q = ($("input-new-wl-search")?.value || "").trim();
    if (!q) {
      showToast("Type a ticker, sector, or single fund sponsor first");
      return;
    }
    let matches = state.wlSuggestions;
    if (!matches?.length) {
      matches = await searchLiveSymbols(q);
    }
    if (!matches?.length) {
      stageSymbol(q);
      return;
    }
    const qLower = q.toLowerCase();
    const nameMatched = matches.filter((m) => String(m.name || "").toLowerCase().includes(qLower));
    const chosen = (nameMatched.length >= 2 ? nameMatched : matches).slice(0, 8);
    for (const item of chosen) {
      if (item.symbol) stageSymbol(item.symbol);
    }
    if (!$("input-new-wl-name").value.trim()) {
      $("input-new-wl-name").value = q;
    }
    $("input-new-wl-search").value = "";
    if ($("new-wl-suggestions")) $("new-wl-suggestions").hidden = true;
    showToast(`Staged ${chosen.length} live matches for "${q}"`);
  }

  async function saveWatchlist() {
    const rawName =
      $("input-new-wl-name").value.trim() || `Watchlist ${state.savedWatchlists.length + 1}`;
    const typedDirect = ($("input-new-wl-search")?.value || "").trim().toUpperCase();
    if (!state.stagedWatchlistSymbols.length && typedDirect && /^[A-Z.\-]{1,10}$/.test(typedDirect)) {
      stageSymbol(typedDirect);
    }
    const symbols = state.stagedWatchlistSymbols.length
      ? [...state.stagedWatchlistSymbols]
      : [...state.watchlist];
    if (!symbols.length) return;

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
        saveJsonStorage("oxide_named_watchlists_v4_live", state.savedWatchlists);
      }
      state.editingWatchlistId = null;
      if ($("btn-create-wl-label")) $("btn-create-wl-label").textContent = "Save Watchlist";
      showToast(`Updated watchlist "${rawName}"`);
    } else if (state.sb && state.user) {
      const { data, error } = await state.sb
        .from("user_watchlists")
        .insert({ user_id: state.user.id, name: rawName, symbols, is_active: true })
        .select("*")
        .single();
      if (error) {
        showToast(`Watchlist save error: ${error.message}`);
        return;
      }
      state.savedWatchlists.unshift(data);
      showToast(`Watchlist "${rawName}" saved to Supabase Postgres`);
    } else {
      state.savedWatchlists.unshift({
        id: `local-${Date.now()}`,
        name: rawName,
        symbols,
        is_active: true,
      });
      saveJsonStorage("oxide_named_watchlists_v4_live", state.savedWatchlists);
      showToast(`Watchlist "${rawName}" saved locally`);
    }

    $("input-new-wl-name").value = "";
    $("input-new-wl-search").value = "";
    if ($("new-wl-suggestions")) $("new-wl-suggestions").hidden = true;
    state.stagedWatchlistSymbols = [];
    renderStagedChips();

    state.watchlist = symbols;
    state.activeWatchlistName = rawName.toUpperCase();
    saveJsonStorage("oxide_watchlist_v4_live", state.watchlist);
    renderWatchlistBar();
    renderTables();
  }

  function renderTables() {
    renderAccountBanner();
    renderStagedChips();

    const wlWrap = $("saved-watchlists-container");
    if (wlWrap) {
      if (!state.savedWatchlists.length) {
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
            saveJsonStorage("oxide_watchlist_v4_live", state.watchlist);
            renderWatchlistBar();
            showToast(`Activated watchlist: ${wl.name}`);
          });
          row.querySelector(".btn-edit-wl").addEventListener("click", () => {
            state.editingWatchlistId = wl.id;
            $("input-new-wl-name").value = wl.name || "";
            state.stagedWatchlistSymbols = [...(wl.symbols || [])];
            if ($("btn-create-wl-label")) $("btn-create-wl-label").textContent = "Update Watchlist";
            renderStagedChips();
          });
          row.querySelector(".btn-del-wl").addEventListener("click", async () => {
            if (state.sb && state.user && typeof wl.id === "number") {
              const { error } = await state.sb.from("user_watchlists").delete().eq("id", wl.id);
              if (error) {
                showToast(`Cloud delete failed: ${error.message}`);
                return;
              }
            }
            state.savedWatchlists = state.savedWatchlists.filter((x) => x.id !== wl.id);
            saveJsonStorage("oxide_named_watchlists_v4_live", state.savedWatchlists);
            if (state.activeWatchlistName === String(wl.name || "").toUpperCase()) {
              const fb = state.savedWatchlists[0];
              state.watchlist = fb?.symbols?.length
                ? [...fb.symbols]
                : [...(state.liveUniverse?.default_watchlist || [])];
              state.activeWatchlistName = fb ? fb.name.toUpperCase() : "LIVE WATCHLIST";
              saveJsonStorage("oxide_watchlist_v4_live", state.watchlist);
              renderWatchlistBar();
            }
            renderTables();
          });
          wlWrap.appendChild(row);
        }
      }
    }

    const portTbody = $("saved-portfolios-tbody");
    if (portTbody) {
      if (!state.savedPortfolios.length) {
        portTbody.innerHTML = `<tr><td colspan="7" class="empty-cell">No saved portfolios yet. Load live SEC 13F institutional holdings on /institutions or build one in Portfolio Studio.</td></tr>`;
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
                <button type="button" class="icon-btn xs btn-del-port" title="Delete portfolio"><svg class="icon-13"><use href="#ic-trash"></use></svg></button>
              </div>
            </td>
          `;
          tr.querySelector(".btn-load-port").addEventListener("click", async () => {
            state.portfolioSymbols = [...(p.symbols || state.liveUniverse?.default_portfolio || [])];
            state.portfolioMode = p.allocation_mode || "inverse_volatility";
            state.portfolioCadence = p.rebalance_cadence || "monthly";
            state.portfolioReport = null;
            await navigateTo("portfolio");
          });
          tr.querySelector(".btn-del-port").addEventListener("click", async () => {
            if (state.sb && state.user && typeof p.id === "number") {
              const { error } = await state.sb.from("saved_portfolios").delete().eq("id", p.id);
              if (error) {
                showToast(`Cloud delete failed: ${error.message}`);
                return;
              }
            }
            state.savedPortfolios = state.savedPortfolios.filter((x) => x.id !== p.id);
            saveJsonStorage("oxide_saved_portfolios_v3", state.savedPortfolios);
            renderTables();
          });
          portTbody.appendChild(tr);
        }
      }
    }

    const stratTbody = $("saved-strategies-tbody");
    if (stratTbody) {
      if (!state.savedStrategies.length) {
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
                <button type="button" class="icon-btn xs btn-del-strat" title="Delete snapshot"><svg class="icon-13"><use href="#ic-trash"></use></svg></button>
              </div>
            </td>
          `;
          tr.querySelector(".btn-load-strat").addEventListener("click", async () => {
            state.strategyId = s.strategy_id || "regime_ensemble";
            state.timeframe = s.timeframe || "1d";
            if (s.params) Object.assign(state.params, s.params);
            if (s.risk_config) Object.assign(state.risk, s.risk_config);
            state.backtestResult = null;
            await setExperienceMode("quant", { navigateIfHidden: false });
            await navigateTo("terminal", { symbol: s.symbol });
          });
          tr.querySelector(".btn-del-strat").addEventListener("click", async () => {
            if (state.sb && state.user && typeof s.id === "number") {
              const { error } = await state.sb.from("saved_strategies").delete().eq("id", s.id);
              if (error) {
                showToast(`Cloud delete failed: ${error.message}`);
                return;
              }
            }
            state.savedStrategies = state.savedStrategies.filter((x) => x.id !== s.id);
            saveJsonStorage("oxide_saved_strategies_v3", state.savedStrategies);
            renderTables();
          });
          stratTbody.appendChild(tr);
        }
      }
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();

      $("btn-ws-signout").addEventListener("click", signOutCloud);
      $("btn-save-preferences").addEventListener("click", async () => {
        const expMode = $("pref-exp-mode").value || "investor";
        await saveUserPreferences({
          displayName: $("pref-display-name").value.trim(),
          defaultSymbol: ($("pref-default-symbol").value.trim() || state.symbol || "").toUpperCase(),
          initialCapital: Number($("pref-capital").value) || 10000,
          riskPct: Number($("pref-risk-pct").value) || 2.0,
          sizingMode: $("pref-sizing-mode").value || "atr_risk_parity",
          expMode,
        });
        await setExperienceMode(expMode, { navigateIfHidden: false });
      });

      $("btn-wl-stage-current").addEventListener("click", () => {
        state.stagedWatchlistSymbols = [...state.watchlist];
        renderStagedChips();
        showToast(`Staged ${state.watchlist.length} active top-bar symbols`);
      });
      $("input-new-wl-search").addEventListener("input", (e) =>
        scheduleComposerSearch(e.target.value)
      );
      $("input-new-wl-search").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const typed = e.target.value.trim().toUpperCase();
          if (state.wlSuggestions.length > 0 && state.wlSuggestions[0].symbol === typed) {
            stageSymbol(typed);
            e.target.value = "";
            if ($("new-wl-suggestions")) $("new-wl-suggestions").hidden = true;
          } else {
            addTopLiveMatches();
          }
        }
      });
      $("btn-wl-add-top-matches").addEventListener("click", addTopLiveMatches);
      $("btn-create-watchlist").addEventListener("click", saveWatchlist);

      unsubStore = subscribeStore((topic) => {
        if (topic === "auth" || topic === "workspace" || topic === "cloud_synced") {
          renderTables();
        }
      });

      renderTables();
    },

    unmount() {
      if (state.wlSearchDebounceTimer) {
        clearTimeout(state.wlSearchDebounceTimer);
        state.wlSearchDebounceTimer = null;
      }
      if (unsubStore) unsubStore();
    },
  };
}
