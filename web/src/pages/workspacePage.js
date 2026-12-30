import { evaluateActivePriceAlerts, renderWatchlistBar } from "../components/shell.js";
import {
  discoverLiveGeminiModelsClient,
  getStoredFreeAiKey,
  setStoredFreeAiKey,
} from "../services/aiInsights.js";
import { buildRouteHref } from "../router.js";
import {
  deleteJournalEntry,
  deletePriceAlert,
  deleteSavedValuation,
  deriveUserProfileSummary,
  exportWorkspaceBackupJson,
  importWorkspaceBackupJson,
  persistJournalEntry,
  persistPriceAlert,
  saveUserPreferences,
  signOutCloud,
} from "../services/cloudSync.js";
import { fetchWatchlistQuotes, getInstrumentMeta, searchLiveSymbols } from "../services/liveIntel.js";
import {
  ALLOC_LABELS,
  saveJsonStorage,
  SIZING_LABELS,
  state,
  subscribeStore,
} from "../store.js";
import { $, escapeHtml, fmtPct, fmtPrice, showToast } from "../utils/format.js";

export function createPageController({ navigateTo, setExperienceMode }) {
  let unsubStore = null;

  function template() {
    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">PERSONAL WORKSPACE &amp; WATCHLISTS</div>
            <h2>Watchlists, Saved Portfolios &amp; Investor Preferences</h2>
            <p>Organize focused watchlists by sector or single fund family, manage your risk defaults, and launch saved multi-asset portfolios or strategy snapshots across devices.</p>
          </div>
          <div class="hero-actions" id="workspace-account-actions" style="flex-wrap:wrap;">
            <a href="${buildRouteHref("coach")}" class="btn-tonal compact" data-route="coach" title="Sync Wealthsimple / brokerage CSVs and inspect behavioral trading patterns">
              <svg class="icon-14"><use href="#ic-compass"></use></svg>
              <span>AI Trade Coach</span>
            </a>
            <button type="button" class="btn-outline compact" id="btn-ws-export-json" title="Download portable JSON backup of your watchlists, portfolios, and preferences">
              <svg class="icon-14"><use href="#ic-download"></use></svg>
              <span>Export JSON</span>
            </button>
            <label class="btn-outline compact" style="cursor:pointer;" title="Restore watchlists, portfolios, and preferences from a JSON backup">
              <svg class="icon-14"><use href="#ic-upload"></use></svg>
              <span>Import JSON</span>
              <input type="file" id="input-ws-import-json" accept=".json,application/json" hidden />
            </label>
            <a href="${buildRouteHref("auth")}" class="btn-tonal compact" id="btn-ws-profile-settings" data-route="auth" ${
              state.user ? "" : "hidden"
            }>
              <svg class="icon-14"><use href="#ic-user"></use></svg>
              <span>Profile &amp; Security</span>
            </a>
            <a href="${buildRouteHref("auth")}" class="btn-primary compact" id="btn-ws-goto-auth" data-route="auth" ${
              state.user ? "hidden" : ""
            }>Sign In to Sync Devices</a>
            <button type="button" class="btn-outline compact" id="btn-ws-signout" ${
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
                <span class="card-subtitle">Applied automatically across Investor Hub, Portfolio Studio &amp; Pure Quant Lab</span>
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
                  <input type="text" id="pref-default-symbol" class="text-input mono-val" value="${escapeHtml(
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

              <div class="grid-2col mt-10">
                <div>
                  <label class="field-label" for="pref-target-vol">Target Volatility (%)</label>
                  <input type="number" id="pref-target-vol" class="text-input" value="${
                    state.risk.target_volatility_pct
                  }" min="5" max="60" step="1" />
                </div>
                <div style="display:flex;align-items:flex-end;">
                  <label class="switch-row full-width" style="border:1px solid var(--border-subtle);padding:8px 10px;border-radius:var(--radius-sm);">
                    <span>Colorblind-Safe Chart Palette</span>
                    <input type="checkbox" id="pref-colorblind" ${
                      state.colorblindSafe ? "checked" : ""
                    } />
                    <span class="switch-ui"></span>
                  </label>
                </div>
              </div>

              <div class="mt-12" style="padding-top:10px;border-top:1px solid var(--border-subtle);">
                <label class="field-label" for="pref-free-ai-key">Free Google AI Studio Key ($0.00 Free Tier · Stored in Browser Only)</label>
                <div class="basket-add-row">
                  <input type="password" id="pref-free-ai-key" class="text-input mono-val" value="${escapeHtml(
                    getStoredFreeAiKey()
                  )}" placeholder="Paste AIza... free key from aistudio.google.com/apikey" autocomplete="off" />
                  <button type="button" class="btn-tonal compact" id="btn-ws-verify-ai-key">Verify &amp; Save Key</button>
                  <button type="button" class="btn-outline compact" id="btn-ws-clear-ai-key">Clear</button>
                </div>
                <div class="card-subtitle" style="margin-top:4px;">Powers grounded Gemini AI Research Briefs across Investor Hub, 13F Institutions, Screener, Portfolio &amp; Quant Lab with live <code>/v1beta/models</code> discovery.</div>
              </div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Named Watchlists</h2>
                <span class="card-subtitle">Build focused lists by single fund sponsor, sector, or investment theme</span>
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
                  <button type="button" class="btn-outline compact" id="btn-cancel-edit-wl" ${
                    state.editingWatchlistId != null ? "" : "hidden"
                  }>Cancel Edit</button>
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

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Price &amp; Technical Alerts</h2>
                <span class="card-subtitle">Evaluated automatically against live watchlist &amp; dossier telemetry</span>
              </div>
              <span class="pill-tag mono-val" id="ws-alerts-count">0 Active</span>
            </div>
            <div class="form-grid-pad">
              <form id="ws-alert-form" style="display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-bottom:12px;">
                <input type="text" id="ws-alert-sym" class="text-input mono-val" placeholder="Symbol (e.g. NVDA)" style="width:110px;" required maxlength="16" />
                <select id="ws-alert-cond" class="select-input">
                  <option value="price_below">Price Below ($)</option>
                  <option value="price_above">Price Above ($)</option>
                  <option value="pe_below">Fwd P/E Below (x)</option>
                  <option value="rsi_below">RSI(14) Below</option>
                  <option value="rsi_above">RSI(14) Above</option>
                  <option value="resistance_break">20D Resistance Break</option>
                  <option value="support_break">20D Support Break</option>
                </select>
                <input type="number" step="0.01" id="ws-alert-val" class="text-input mono-val" placeholder="Threshold" style="width:105px;" />
                <button type="submit" class="btn-primary compact">Add Alert</button>
              </form>
              <div class="saved-list" id="ws-alerts-list"></div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Investment Thesis &amp; Decision Journal</h2>
                <span class="card-subtitle">Snapshots entry price, P/E &amp; rating to audit your decision hit-rate over time</span>
              </div>
              <span class="pill-tag mono-val" id="ws-journal-count">0 Notes</span>
            </div>
            <div class="form-grid-pad">
              <form id="ws-journal-form" style="display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-bottom:12px;">
                <input type="text" id="ws-j-sym" class="text-input mono-val" placeholder="Symbol" style="width:92px;" required maxlength="16" />
                <select id="ws-j-stance" class="select-input">
                  <option value="buy_thesis">Buy Thesis</option>
                  <option value="hold_review">Hold Review</option>
                  <option value="trim_sell">Trim / Exit</option>
                  <option value="watchlist_idea">Watchlist Note</option>
                </select>
                <input type="text" id="ws-j-title" class="text-input" placeholder="Core investment thesis..." style="flex:1;min-width:160px;" required maxlength="140" />
                <button type="submit" class="btn-primary compact">Log Note</button>
              </form>
              <div class="saved-list" id="ws-journal-list" style="max-height:290px;overflow-y:auto;"></div>
            </div>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Saved DCF Valuation Snapshots</h2>
              <span class="card-subtitle">Saved intrinsic value &amp; Reverse-DCF models from the Ticker Research Lab</span>
            </div>
          </div>
          <div class="table-scroll compact">
            <table class="quant-table interactive-rows">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th class="num-col">Intrinsic Fair Value</th>
                  <th class="num-col">Spot at Save</th>
                  <th class="num-col">Upside / MoS</th>
                  <th class="num-col">Implied CAGR</th>
                  <th class="num-col">WACC / Growth / g</th>
                  <th>Date</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody id="ws-valuations-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Saved Multi-Asset Portfolios</h2>
              <span class="card-subtitle">Saved allocation baskets ready to reopen in Portfolio Studio</span>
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
              <span class="card-subtitle">Saved strategy, parameter &amp; risk configurations ready to reopen in Pure Quant Lab</span>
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

        <div class="surface-card" id="ws-guardrails-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Runtime &amp; Service Guardrails</h2>
              <span class="card-subtitle">Live API rate-limit tiers, edge cache budget, and $0.00 cost-cap status</span>
            </div>
            <span class="badge badge-pass" id="ws-cost-cap-badge">Active ($0.00 Target)</span>
          </div>
          <div class="kpi-grid" style="padding:12px 15px;" id="ws-guardrails-grid"></div>
        </div>
      </section>
    `;
  }

  function renderAccountBanner() {
    if ($("btn-ws-goto-auth")) $("btn-ws-goto-auth").hidden = Boolean(state.user);
    if ($("btn-ws-signout")) $("btn-ws-signout").hidden = !state.user;
    if ($("btn-ws-profile-settings")) $("btn-ws-profile-settings").hidden = !state.user;
    const banner = $("workspace-sync-banner");
    if (!banner) return;
    if (state.user) {
      const profile = deriveUserProfileSummary(state.user);
      const mandateTxt = `${SIZING_LABELS[state.risk.position_sizing_mode] || "ATR Parity"} · ${Number(
        state.risk.risk_per_trade_pct
      ).toFixed(2)}% risk/trade`;
      banner.innerHTML = `Signed in as <strong>${escapeHtml(
        profile.label
      )}</strong> (${escapeHtml(
        profile.email || "Verified Account"
      )}) · Active Mandate: <strong>${escapeHtml(
        mandateTxt
      )}</strong>. Watchlists, pinned SEC 13F institutions, saved portfolios, strategy snapshots, and paper trading state sync automatically across your devices.`;
    } else {
      banner.innerHTML = `Guest Mode active — your preferences, watchlists, and saved portfolios are stored locally on this device. <a href="${buildRouteHref("auth")}" class="text-action" data-route="auth">Sign in with Google, GitHub, or Email</a> to sync across devices.`;
    }
    renderGuardrailsCard();
  }

  function renderGuardrailsCard() {
    const grid = $("ws-guardrails-grid");
    if (!grid) return;
    const rl = state.edgeRateLimits || {
      read_per_min: 120,
      compute_per_min: 35,
      broker_per_min: 45,
      ai_per_min: 15,
    };
    const kv = state.edgeCostGuard?.kv_budget;
    const kvLabel = kv ? `${kv.writes_this_hour ?? 0} / ${kv.max_per_hour ?? 35} /hr` : "Local Engine";
    grid.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>Read Tier</span><span class="kpi-tag">API</span></div>
        <div class="kpi-value mono-val">${rl.read_per_min}/min</div>
        <div class="kpi-sub">Market pulse, 13F &amp; quotes</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Compute Tier</span><span class="kpi-tag">WASM</span></div>
        <div class="kpi-value mono-val">${rl.compute_per_min}/min</div>
        <div class="kpi-sub">Screener offloads locally</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Broker Tier</span><span class="kpi-tag">DESK</span></div>
        <div class="kpi-value mono-val">${rl.broker_per_min}/min</div>
        <div class="kpi-sub">Paper broker stream &amp; orders</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>AI Insights Tier</span><span class="kpi-tag">AI</span></div>
        <div class="kpi-value mono-val">${rl.ai_per_min}/min</div>
        <div class="kpi-sub">Cache budget: ${escapeHtml(kvLabel)}</div>
      </div>
    `;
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
      if ($("btn-cancel-edit-wl")) $("btn-cancel-edit-wl").hidden = true;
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
      showToast(`Watchlist "${rawName}" saved to your account`);
    } else {
      state.savedWatchlists.unshift({
        id: `local-${Date.now()}`,
        name: rawName,
        symbols,
        is_active: true,
      });
      saveJsonStorage("oxide_named_watchlists_v4_live", state.savedWatchlists);
      showToast(`Watchlist "${rawName}" saved on this device`);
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

  function bindTwoClickDelete(btn, onConfirm) {
    if (!btn) return;
    let armed = false;
    let timer = null;
    const origHtml = btn.innerHTML;
    btn.addEventListener("click", async () => {
      if (!armed) {
        armed = true;
        btn.className = "btn-danger-tonal xs";
        btn.textContent = "Confirm?";
        timer = setTimeout(() => {
          armed = false;
          btn.className = "icon-btn xs";
          btn.innerHTML = origHtml;
        }, 3500);
        return;
      }
      if (timer) clearTimeout(timer);
      await onConfirm();
    });
  }

  function resolveStrategyDisplayName(strategyId) {
    const found = (state.catalog?.strategies || []).find((x) => x.id === strategyId);
    if (found?.name) return found.name;
    return String(strategyId || "regime_ensemble")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function renderTables() {
    renderAccountBanner();
    renderStagedChips();
    if ($("btn-cancel-edit-wl")) {
      $("btn-cancel-edit-wl").hidden = state.editingWatchlistId == null;
    }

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
            if ($("btn-cancel-edit-wl")) $("btn-cancel-edit-wl").hidden = false;
            renderStagedChips();
          });
          bindTwoClickDelete(row.querySelector(".btn-del-wl"), async () => {
            if (state.sb && state.user && typeof wl.id === "number") {
              const { error } = await state.sb.from("user_watchlists").delete().eq("id", wl.id);
              if (error) {
                showToast(`Delete failed: ${error.message}`);
                return;
              }
            }
            state.savedWatchlists = state.savedWatchlists.filter((x) => x.id !== wl.id);
            saveJsonStorage("oxide_named_watchlists_v4_live", state.savedWatchlists);
            if (state.editingWatchlistId === wl.id) {
              state.editingWatchlistId = null;
              if ($("btn-create-wl-label")) $("btn-create-wl-label").textContent = "Save Watchlist";
              if ($("btn-cancel-edit-wl")) $("btn-cancel-edit-wl").hidden = true;
            }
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
            if (p.custom_weights && typeof p.custom_weights === "object" && Object.keys(p.custom_weights).length > 0) {
              state.portfolioCustomWeights = { ...p.custom_weights };
              saveJsonStorage("oxide_custom_weights_v1", state.portfolioCustomWeights);
            }
            state.portfolioReport = null;
            await navigateTo("portfolio");
          });
          bindTwoClickDelete(tr.querySelector(".btn-del-port"), async () => {
            if (state.sb && state.user && typeof p.id === "number") {
              const { error } = await state.sb.from("saved_portfolios").delete().eq("id", p.id);
              if (error) {
                showToast(`Delete failed: ${error.message}`);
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

    const alertsList = $("ws-alerts-list");
    if (alertsList) {
      const alerts = state.priceAlerts || [];
      const activeCnt = alerts.filter((a) => a.is_active !== false).length;
      if ($("ws-alerts-count")) $("ws-alerts-count").textContent = `${activeCnt} Active`;
      if (!alerts.length) {
        alertsList.innerHTML = `<div class="empty-cell">No price or technical alerts configured yet. Add one above or click "+ Alert" on any Ticker Research Dossier.</div>`;
      } else {
        alertsList.innerHTML = "";
        for (const a of alerts) {
          const row = document.createElement("div");
          row.className = "saved-wl-row";
          const q = state.watchlistQuotes.get(a.symbol);
          const condTxt = String(a.condition_type || "").replace(/_/g, " ");
          row.innerHTML = `
            <div class="saved-wl-meta">
              <strong>${escapeHtml(a.symbol)} · ${escapeHtml(condTxt)}${a.threshold_value != null ? ` ${a.threshold_value}` : ""}</strong>
              <span>${q?.last != null ? `Spot ${fmtPrice(q.last)} · ` : ""}${a.is_active !== false ? "ACTIVE" : "TRIGGERED / DISMISSED"}${a.note ? ` · ${escapeHtml(a.note)}` : ""}</span>
            </div>
            <div class="saved-wl-actions">
              <button type="button" class="btn-outline xs btn-al-open">Inspect</button>
              <button type="button" class="icon-btn xs btn-al-del" title="Delete alert"><svg class="icon-13"><use href="#ic-trash"></use></svg></button>
            </div>
          `;
          row.querySelector(".btn-al-open").addEventListener("click", () => navigateTo("investor", { symbol: a.symbol }));
          row.querySelector(".btn-al-del").addEventListener("click", async () => {
            await deletePriceAlert(a.id);
            evaluateActivePriceAlerts();
            renderTables();
          });
          alertsList.appendChild(row);
        }
      }
    }

    const jList = $("ws-journal-list");
    if (jList) {
      const notes = state.investmentJournal || [];
      if ($("ws-journal-count")) $("ws-journal-count").textContent = `${notes.length} Notes`;
      if (!notes.length) {
        jList.innerHTML = `<div class="empty-cell">No investment thesis entries recorded yet. Log why you bought or passed on a stock to audit your decision hit-rate later.</div>`;
      } else {
        jList.innerHTML = "";
        for (const n of notes) {
          const liveQ = state.watchlistQuotes.get(n.symbol);
          const curPx = liveQ?.last ?? null;
          const retSince =
            curPx != null && n.snapshot_price > 0
              ? ((curPx - n.snapshot_price) / n.snapshot_price) * 100
              : null;
          const card = document.createElement("div");
          card.className = "journal-entry-card";
          card.innerHTML = `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <div style="display:flex;align-items:center;gap:7px;">
                <strong class="mono-val">${escapeHtml(n.symbol)}</strong>
                <span class="badge">${escapeHtml(String(n.stance || "thesis").replace(/_/g, " ").toUpperCase())}</span>
                ${
                  retSince != null
                    ? `<span class="mono-val ${retSince >= 0 ? "positive" : "negative"}" style="font-size:11.5px;font-weight:600;">Since Note: ${fmtPct(retSince)}</span>`
                    : ""
                }
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="mono-val" style="font-size:10.5px;color:var(--text-muted)">${escapeHtml((n.created_at || "").slice(0, 10))}</span>
                <button type="button" class="icon-btn xs btn-j-del" title="Delete note"><svg class="icon-13"><use href="#ic-trash"></use></svg></button>
              </div>
            </div>
            <div style="font-weight:600;font-size:13px;">${escapeHtml(n.title)}</div>
            ${n.thesis_notes ? `<div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(n.thesis_notes)}</div>` : ""}
            <div class="mono-val" style="font-size:11px;color:var(--text-muted);">
              Snapshot: ${n.snapshot_price != null ? fmtPrice(n.snapshot_price) : "—"}${
            n.snapshot_pe != null ? ` · P/E ${Number(n.snapshot_pe).toFixed(1)}x` : ""
          }${n.target_price != null ? ` · Target ${fmtPrice(n.target_price)}` : ""}
            </div>
          `;
          card.querySelector(".btn-j-del").addEventListener("click", async () => {
            await deleteJournalEntry(n.id);
            renderTables();
          });
          jList.appendChild(card);
        }
      }
    }

    const valTbody = $("ws-valuations-tbody");
    if (valTbody) {
      const vals = state.savedValuations || [];
      if (!vals.length) {
        valTbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No saved DCF models yet. Open any stock's "10Y SEC Financials &amp; DCF Lab" tab and click "Save Valuation".</td></tr>`;
      } else {
        valTbody.innerHTML = "";
        for (const v of vals) {
          const tr = document.createElement("tr");
          tr.dataset.valSym = v.symbol;
          tr.innerHTML = `
            <td class="mono-val" style="font-weight:700">${escapeHtml(v.symbol)}</td>
            <td class="num-col mono-val" style="font-weight:600">${fmtPrice(Number(v.fair_value))}</td>
            <td class="num-col mono-val">${fmtPrice(Number(v.spot_price))}</td>
            <td class="num-col mono-val ${Number(v.upside_pct) >= 0 ? "positive" : "negative"}">${fmtPct(Number(v.upside_pct || 0))}</td>
            <td class="num-col mono-val">${v.implied_cagr_pct != null ? `${Number(v.implied_cagr_pct).toFixed(1)}%` : "—"}</td>
            <td class="num-col mono-val">${Number(v.wacc_pct || 9).toFixed(1)}% / ${Number(v.fcf_growth_pct || 10).toFixed(1)}% / ${Number(v.terminal_growth_pct || 2.75).toFixed(2)}%</td>
            <td class="mono-val">${escapeHtml((v.created_at || "").slice(0, 10))}</td>
            <td>
              <div class="saved-wl-actions">
                <button type="button" class="icon-btn xs btn-del-val" title="Delete valuation"><svg class="icon-13"><use href="#ic-trash"></use></svg></button>
              </div>
            </td>
          `;
          tr.addEventListener("click", (ev) => {
            if (ev.target.closest(".btn-del-val")) return;
            state.investorActiveSubtab = "financials";
            navigateTo("investor", { symbol: v.symbol });
          });
          bindTwoClickDelete(tr.querySelector(".btn-del-val"), async () => {
            await deleteSavedValuation(v.id);
            renderTables();
          });
          valTbody.appendChild(tr);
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
            <td>${escapeHtml(resolveStrategyDisplayName(s.strategy_id))}</td>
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
          bindTwoClickDelete(tr.querySelector(".btn-del-strat"), async () => {
            if (state.sb && state.user && typeof s.id === "number") {
              const { error } = await state.sb.from("saved_strategies").delete().eq("id", s.id);
              if (error) {
                showToast(`Delete failed: ${error.message}`);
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

      $("btn-ws-signout").addEventListener("click", () => signOutCloud("local"));
      $("btn-ws-export-json")?.addEventListener("click", exportWorkspaceBackupJson);
      $("input-ws-import-json")?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          await importWorkspaceBackupJson(await file.text());
          renderTables();
        } catch (err) {
          showToast(`Import failed: ${err.message || err}`);
        } finally {
          e.target.value = "";
        }
      });

      $("btn-save-preferences").addEventListener("click", async () => {
        const expMode = $("pref-exp-mode").value || "investor";
        await saveUserPreferences({
          displayName: $("pref-display-name").value.trim(),
          defaultSymbol: ($("pref-default-symbol").value.trim() || state.symbol || "").toUpperCase(),
          initialCapital: Number($("pref-capital").value) || 10000,
          riskPct: Number($("pref-risk-pct").value) || 2.0,
          targetVolPct: Number($("pref-target-vol").value) || 15.0,
          sizingMode: $("pref-sizing-mode").value || "atr_risk_parity",
          colorblindSafe: Boolean($("pref-colorblind").checked),
          expMode,
        });
        await setExperienceMode(expMode, { navigateIfHidden: false });
      });

      $("btn-ws-verify-ai-key")?.addEventListener("click", async () => {
        const raw = $("pref-free-ai-key")?.value?.trim() || "";
        if (!raw) {
          showToast("Paste your free Google AI Studio key first");
          return;
        }
        $("btn-ws-verify-ai-key").disabled = true;
        try {
          const models = await discoverLiveGeminiModelsClient(raw);
          if (!models.length) throw new Error("No compatible Gemini models returned");
          setStoredFreeAiKey(raw);
          showToast(`Verified free Google AI Studio key (${models[0].id})`);
        } catch (err) {
          showToast(err?.message || "Key verification failed");
        } finally {
          if ($("btn-ws-verify-ai-key")) $("btn-ws-verify-ai-key").disabled = false;
        }
      });

      $("btn-ws-clear-ai-key")?.addEventListener("click", () => {
        setStoredFreeAiKey("");
        if ($("pref-free-ai-key")) $("pref-free-ai-key").value = "";
        showToast("Cleared browser Gemini key");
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
      $("btn-cancel-edit-wl")?.addEventListener("click", () => {
        state.editingWatchlistId = null;
        $("input-new-wl-name").value = "";
        state.stagedWatchlistSymbols = [];
        if ($("btn-create-wl-label")) $("btn-create-wl-label").textContent = "Save Watchlist";
        $("btn-cancel-edit-wl").hidden = true;
        renderStagedChips();
        showToast("Cancelled watchlist edit");
      });

      $("ws-alert-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sym = ($("ws-alert-sym")?.value || "").trim().toUpperCase();
        const cond = $("ws-alert-cond")?.value || "price_below";
        const val = $("ws-alert-val")?.value !== "" ? Number($("ws-alert-val").value) : null;
        if (!sym) return;
        await persistPriceAlert({ symbol: sym, condition_type: cond, threshold_value: val });
        $("ws-alert-sym").value = "";
        $("ws-alert-val").value = "";
        await fetchWatchlistQuotes([sym], false).catch(() => {});
        evaluateActivePriceAlerts();
        renderTables();
        showToast(`Saved alert for ${sym}`);
      });

      $("ws-journal-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sym = ($("ws-j-sym")?.value || "").trim().toUpperCase();
        const stance = $("ws-j-stance")?.value || "buy_thesis";
        const title = ($("ws-j-title")?.value || "").trim();
        if (!sym || !title) return;
        const quotes = await fetchWatchlistQuotes([sym], false).catch(() => []);
        const q = quotes[0] || state.watchlistQuotes.get(sym);
        await persistJournalEntry({
          symbol: sym,
          stance,
          title,
          snapshot_price: q?.last ?? null,
          snapshot_pe: q?.forward_pe ?? null,
        });
        $("ws-j-sym").value = "";
        $("ws-j-title").value = "";
        renderTables();
        showToast(`Logged decision journal note for ${sym}`);
      });

      unsubStore = subscribeStore((topic) => {
        if (
          topic === "auth" ||
          topic === "workspace" ||
          topic === "cloud_synced" ||
          topic === "preferences" ||
          topic === "alerts" ||
          topic === "journal" ||
          topic === "valuations"
        ) {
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
