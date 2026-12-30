import { addSymbolToPortfolio, toggleWatchlistPin } from "../components/shell.js";
import { translateScreenerNaturalLanguage } from "../services/aiInsights.js";
import { executeScreener } from "../services/engine.js";
import { getInstrumentMeta } from "../services/liveIntel.js";
import { state, subscribeStore } from "../store.js";
import { renderTickerIconHtml } from "../utils/entityIcons.js";
import { $, downloadFile, escapeHtml, fmtIsoDate, fmtPct, fmtPrice, showToast } from "../utils/format.js";

const COLUMN_VIEWS = [
  ["overview", "Overview"],
  ["valuation", "Valuation"],
  ["technicals", "Technicals"],
  ["all", "All Columns"],
];

const SCREENER_COHORTS = [
  ["broad_multi_cap", "Broad Multi-Cap (250)"],
  ["mega_large_leaders", "Mega & Large Leaders (150)"],
  ["mid_cap_specialists", "Mid-Cap Specialists (120)"],
  ["emerging_growth", "Small & Emerging Growth (120)"],
  ["etfs_funds_income", "ETFs, Funds & Bonds (80)"],
  ["deep_sec_500", "Full U.S. 500 Scan (500)"],
  ["my_watchlist", "My Watchlist"],
  ["active_13f_holdings", "Active 13F Holdings"],
];

const QUICK_QUANT_PRESETS = [
  { id: "squeeze", label: "Squeeze Coils", filters: { squeeze_only: true } },
  { id: "oversold_z", label: "Oversold Z <= -1.3", filters: { max_z_score: -1.3, sort_by: "rsi_14", sort_dir: "asc" } },
  { id: "hurst_trend", label: "Persistent H >= 0.56", filters: { min_hurst: 0.56, sort_by: "hurst_exponent", sort_dir: "desc" } },
  { id: "garp", label: "GARP (PEG <= 1.6, ROE >= 12%)", filters: { max_peg_ratio: 1.6, min_roe_pct: 12, sort_by: "composite_alpha_score", sort_dir: "desc" } },
  { id: "income", label: "Income Yield >= 2.0%", filters: { min_dividend_yield_pct: 2.0, sort_by: "dividend_yield_pct", sort_dir: "desc" } },
];

export function createPageController({ navigateTo }) {
  let unsubStore = null;
  let sortCol = "composite_alpha_score";
  let sortDir = "desc";
  let activeAiFilters = {};
  let activeAiSummary = "";
  let activeAiMode = "";
  let activePresetId = "";
  let activeColumnView = "overview";
  let tickerSearchQuery = "";
  let lastFilteredRows = [];

  function applyColumnViewClass() {
    const tbl = $("screener-table");
    if (tbl) tbl.dataset.colView = activeColumnView;
  }

  function getSortValue(r, col) {
    if (col === "roe_or_yield") {
      return r.roe_pct ?? r.dividend_yield_pct ?? null;
    }
    if (col === "hurst_exponent") return r.hurst_exponent ?? 0.5;
    if (col === "efficiency_ratio") return r.efficiency_ratio ?? 0.35;
    const v = r[col];
    return v == null || Number.isNaN(Number(v)) ? null : Number(v);
  }

  function describeActiveRules() {
    const chips = [];
    const f = activeAiFilters || {};
    if (f.max_forward_pe != null) chips.push([`Fwd P/E <= ${f.max_forward_pe}x`, "max_forward_pe"]);
    if (f.max_peg_ratio != null) chips.push([`PEG <= ${f.max_peg_ratio}x`, "max_peg_ratio"]);
    if (f.min_roe_pct != null) chips.push([`ROE >= ${f.min_roe_pct}%`, "min_roe_pct"]);
    if (f.min_dividend_yield_pct != null) chips.push([`Yield >= ${f.min_dividend_yield_pct}%`, "min_dividend_yield_pct"]);
    if (f.max_volatility_pct != null) chips.push([`Vol <= ${f.max_volatility_pct}%`, "max_volatility_pct"]);
    if (f.max_rsi != null) chips.push([`RSI <= ${f.max_rsi}`, "max_rsi"]);
    if (f.min_rsi != null) chips.push([`RSI >= ${f.min_rsi}`, "min_rsi"]);
    if (f.max_z_score != null) chips.push([`Z-Score <= ${f.max_z_score}`, "max_z_score"]);
    if (f.min_hurst != null) chips.push([`Hurst H >= ${f.min_hurst}`, "min_hurst"]);
    if (f.squeeze_only) chips.push(["Squeeze Coil", "squeeze_only"]);
    if (f.regime) chips.push([`Regime: ${f.regime}`, "regime"]);
    if (f.actionable_only) chips.push(["Actionable Signals", "actionable_only"]);
    return chips;
  }

  function syncSortHeaders() {
    document.querySelectorAll("th.sortable-col[data-scol]").forEach((th) => {
      const col = th.dataset.scol;
      const base = th.dataset.label || th.textContent;
      const isCur = col === sortCol;
      th.classList.toggle("is-sorted", isCur);
      th.textContent = isCur ? `${base} ${sortDir === "asc" ? "↑" : "↓"}` : base;
    });
  }

  function renderActiveRuleStrip() {
    const strip = $("scr-active-rules");
    if (!strip) return;
    const chips = describeActiveRules();
    if (!chips.length && !activeAiSummary) {
      strip.hidden = true;
      strip.innerHTML = "";
      return;
    }
    strip.hidden = false;
    const modeTag =
      activeAiMode === "gemini_live"
        ? `<span class="pill-tag mono-val">Gemini AI Filter</span>`
        : activeAiSummary
        ? `<span class="pill-tag mono-val">Quant Rule Filter</span>`
        : "";
    strip.innerHTML = `
      ${modeTag}
      ${chips
        .map(
          ([lbl, key]) =>
            `<button type="button" class="ai-active-rule-pill" data-clear-rule="${escapeHtml(
              key
            )}" title="Click to remove filter">${escapeHtml(lbl)} ×</button>`
        )
        .join("")}
      <button type="button" class="btn-outline xs" id="btn-scr-clear-all-rules">Clear All Rules</button>
    `;
    strip.querySelectorAll("[data-clear-rule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        delete activeAiFilters[btn.dataset.clearRule];
        activePresetId = "";
        syncPresetButtons();
        renderReport();
      });
    });
    strip.querySelector("#btn-scr-clear-all-rules")?.addEventListener("click", () => {
      activeAiFilters = {};
      activeAiSummary = "";
      activeAiMode = "";
      activePresetId = "";
      if ($("input-scr-nl")) $("input-scr-nl").value = "";
      syncPresetButtons();
      renderReport();
    });
  }

  function syncPresetButtons() {
    document.querySelectorAll("[data-qpreset]").forEach((b) => {
      b.classList.toggle("active", b.dataset.qpreset === activePresetId);
    });
  }

  function renderProgressBanner() {
    const wrap = $("scr-progress-wrap");
    if (!wrap) return;
    const p = state.screenerProgress;
    if (!state.screenerLoading || !p || !p.total) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    const pct = Math.min(100, Math.round(((p.done || 0) / Math.max(1, p.total)) * 100));
    const lbl = $("scr-progress-label");
    const bar = $("scr-progress-fill");
    if (lbl) {
      lbl.textContent =
        p.phase === "scoring"
          ? `Computing multi-factor alpha scores across ${p.total} live securities...`
          : `Scanning ${p.done} / ${p.total} live securities (${pct}%)...`;
    }
    if (bar) bar.style.width = `${pct}%`;
  }

  function renderReport() {
    const rep = state.screenerReport;
    if (!rep || !$("screener-tbody")) return;

    $("scr-kpi-total").textContent = String(rep.scanned_count);
    $("scr-kpi-bull").textContent = String(rep.bull_regime_count);
    $("scr-kpi-squeeze").textContent = String(rep.squeeze_count);
    $("scr-kpi-signals").textContent = String(rep.actionable_signals_count);

    renderActiveRuleStrip();
    syncSortHeaders();
    applyColumnViewClass();

    const af = activeAiFilters || {};
    const q = tickerSearchQuery.trim().toLowerCase();
    const tbody = $("screener-tbody");
    const filtered = rep.rows.filter((r) => {
      if (
        q &&
        !String(r.symbol || "").toLowerCase().includes(q) &&
        !String(r.name || "").toLowerCase().includes(q) &&
        !String(r.issuer_or_industry || "").toLowerCase().includes(q)
      ) {
        return false;
      }
      const sector = getInstrumentMeta(r.symbol)?.sector || "listed_equity";
      const f = state.screenerUniverseFilter;
      if (f === "EQUITIES") {
        if (
          r.universe === "Mutual Funds" ||
          r.universe === "Passive ETFs" ||
          r.universe === "Bond & Commodity ETFs" ||
          r.universe === "Crypto Spot"
        ) {
          return false;
        }
      } else if (f === "TECH_SEMIS") {
        if (sector !== "information_technology" && sector !== "technology_semis") return false;
      } else if (f === "HEALTH_FIN") {
        if (sector !== "healthcare" && sector !== "financials") return false;
      } else if (f === "REAL_CONS_IND") {
        if (
          sector !== "consumer" &&
          sector !== "industrials_energy" &&
          sector !== "communication_utilities" &&
          sector !== "real_estate_materials"
        ) {
          return false;
        }
      } else if (f === "Bond & Commodity ETFs") {
        if (r.universe !== "Bond & Commodity ETFs" && sector !== "fixed_income_commodity") {
          return false;
        }
      } else if (f !== "ALL" && r.universe !== f) {
        return false;
      }
      if (
        (state.screenerSignalFilter === "ACTIONABLE" || af.actionable_only) &&
        r.signal_badge === "NEUTRAL"
      ) {
        return false;
      }
      if (af.max_forward_pe != null && (r.forward_pe == null || r.forward_pe <= 0 || r.forward_pe > af.max_forward_pe)) {
        return false;
      }
      if (af.max_peg_ratio != null && (r.peg_ratio == null || r.peg_ratio <= 0 || r.peg_ratio > af.max_peg_ratio)) {
        return false;
      }
      if (af.min_roe_pct != null && (r.roe_pct == null || r.roe_pct < af.min_roe_pct)) {
        return false;
      }
      if (af.min_dividend_yield_pct != null && (r.dividend_yield_pct == null || r.dividend_yield_pct < af.min_dividend_yield_pct)) {
        return false;
      }
      if (af.max_volatility_pct != null && r.annualized_volatility_pct > af.max_volatility_pct) {
        return false;
      }
      if (af.max_rsi != null && r.rsi_14 > af.max_rsi) return false;
      if (af.min_rsi != null && r.rsi_14 < af.min_rsi) return false;
      if (af.max_z_score != null && (r.z_score_20 ?? 0) > af.max_z_score) return false;
      if (af.min_hurst != null && (r.hurst_exponent ?? 0.5) < af.min_hurst) return false;
      if (af.squeeze_only && r.signal_badge !== "SQUEEZE_COIL" && !/squeeze/i.test(r.regime_label || "")) {
        return false;
      }
      if (af.regime) {
        const regLow = String(r.regime_label || "").toLowerCase();
        const want = String(af.regime).toLowerCase().replace("trending_", "");
        if (!regLow.includes(want)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      const va = getSortValue(a, sortCol);
      const vb = getSortValue(b, sortCol);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return sortDir === "asc" ? va - vb : vb - va;
    });
    lastFilteredRows = filtered;

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="17" class="empty-cell">No scanned securities match the active filters. Click "Clear All Rules" or widen the category filter above.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    filtered.forEach((r, idx) => {
      const badgeCls =
        r.signal_badge === "ENTRY_SIGNAL" || r.signal_badge === "TREND_LEADER"
          ? "badge-pass"
          : r.signal_badge === "SQUEEZE_COIL" || r.signal_badge === "OVERSOLD_SETUP"
          ? "badge-warn"
          : "";
      const primaryTargetLabel = state.experienceMode === "quant" ? "Terminal" : "Dossier";
      const meta = getInstrumentMeta(r.symbol);
      const tierPrefix = meta?.market_tier ? `${meta.market_tier} · ` : "";
      const pinned = state.watchlist.includes(r.symbol);
      const inBasket = state.portfolioSymbols.includes(r.symbol);
      const roeOrYield =
        r.roe_pct != null
          ? `ROE ${r.roe_pct.toFixed(1)}%`
          : r.dividend_yield_pct != null
          ? `Yld ${r.dividend_yield_pct.toFixed(2)}%`
          : "—";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val sticky-sym-col" style="font-weight:700">
          <span class="entity-cell"><span style="color:var(--text-muted);font-weight:500;font-size:10.5px;">#${idx + 1}</span>${renderTickerIconHtml(r.symbol, { size: 22, meta })}<span>${escapeHtml(r.symbol)}</span></span>
        </td>
        <td>
          <div style="font-weight:500">${escapeHtml(r.name)}</div>
          <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(tierPrefix)}${escapeHtml(r.universe)} · ${escapeHtml(r.issuer_or_industry)}</div>
        </td>
        <td class="num-col">${fmtPrice(r.last_price)}</td>
        <td class="num-col ${r.return_1d_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.return_1d_pct)}</td>
        <td class="num-col col-tech ${r.return_20d_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.return_20d_pct)}</td>
        <td class="num-col ${r.return_60d_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.return_60d_pct)}</td>
        <td class="num-col col-val">${r.forward_pe != null ? `${r.forward_pe.toFixed(1)}x` : "—"}</td>
        <td class="num-col col-val">${escapeHtml(roeOrYield)}</td>
        <td class="num-col col-val col-tech">${r.annualized_volatility_pct.toFixed(1)}%</td>
        <td class="num-col col-tech">${r.rsi_14.toFixed(1)}</td>
        <td class="num-col col-tech">${r.adx_14.toFixed(1)}</td>
        <td class="num-col col-tech">${(r.hurst_exponent ?? 0.5).toFixed(2)}</td>
        <td class="num-col col-tech">${(r.efficiency_ratio ?? 0.35).toFixed(2)}</td>
        <td class="col-tech">${escapeHtml(r.regime_label)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(r.signal_badge)}</span></td>
        <td class="num-col ${r.composite_alpha_score >= 0 ? "positive" : "negative"}" style="font-weight:700">${r.composite_alpha_score >= 0 ? "+" : ""}${r.composite_alpha_score.toFixed(1)}</td>
        <td class="sticky-action-col">
          <div class="saved-wl-actions">
            <button type="button" class="btn-tonal xs btn-scr-open">${primaryTargetLabel}</button>
            <button type="button" class="btn-outline xs btn-scr-pin" title="${pinned ? "Pinned in Watchlist" : "Pin to Watchlist"}">${pinned ? "Pinned" : "Pin"}</button>
            <button type="button" class="${inBasket ? "btn-tonal is-added" : "btn-outline"} xs btn-scr-port">${
        inBasket ? "In Basket" : "+ Basket"
      }</button>
          </div>
        </td>
      `;
      tr.classList.add("scr-row-tappable");
      tr.addEventListener("click", (ev) => {
        if (ev.target.closest("button, a, input, select")) return;
        navigateTo(state.experienceMode === "quant" ? "terminal" : "investor", { symbol: r.symbol });
      });
      tr.querySelector(".btn-scr-open").addEventListener("click", () =>
        navigateTo(state.experienceMode === "quant" ? "terminal" : "investor", { symbol: r.symbol })
      );
      tr.querySelector(".btn-scr-pin").addEventListener("click", () => {
        toggleWatchlistPin(r.symbol);
        renderReport();
      });
      tr.querySelector(".btn-scr-port").addEventListener("click", (ev) => {
        const btn = ev.currentTarget;
        const res = addSymbolToPortfolio(r.symbol);
        if (btn) {
          btn.classList.remove("btn-outline");
          btn.classList.add("btn-tonal", "is-added");
          btn.textContent = "In Basket";
        }
        const openOpts = {
          actionLabel: "View Portfolio",
          onAction: () => {
            state.portfolioActiveSubtab = "optimizer";
            navigateTo("portfolio");
          },
        };
        if (res.status === "duplicate") {
          showToast(`${r.symbol} is already in Portfolio Studio`, { tone: "info", ...openOpts });
        } else if (res.status === "evicted") {
          showToast(`Added ${r.symbol} to Portfolio Studio (replaced ${res.evicted})`, {
            tone: "success",
            ...openOpts,
          });
        } else if (res.status === "added") {
          showToast(`Added ${r.symbol} to Portfolio Studio`, { tone: "success", ...openOpts });
        }
      });
      tbody.appendChild(tr);
    });
  }

  function exportFilteredCsv() {
    if (!lastFilteredRows.length) {
      showToast("No rows to export");
      return;
    }
    const lines = [
      "rank,symbol,name,universe,last_price,return_1d_pct,return_20d_pct,return_60d_pct,forward_pe,roe_pct,dividend_yield_pct,ann_vol_pct,rsi_14,adx_14,hurst_h,kaufman_er,regime,signal,alpha_score",
    ];
    lastFilteredRows.forEach((r, i) => {
      lines.push(
        [
          i + 1,
          r.symbol,
          `"${String(r.name || "").replace(/"/g, '""')}"`,
          `"${String(r.universe || "").replace(/"/g, '""')}"`,
          r.last_price.toFixed(4),
          r.return_1d_pct.toFixed(2),
          r.return_20d_pct.toFixed(2),
          r.return_60d_pct.toFixed(2),
          r.forward_pe != null ? r.forward_pe.toFixed(2) : "",
          r.roe_pct != null ? r.roe_pct.toFixed(2) : "",
          r.dividend_yield_pct != null ? r.dividend_yield_pct.toFixed(2) : "",
          r.annualized_volatility_pct.toFixed(2),
          r.rsi_14.toFixed(2),
          r.adx_14.toFixed(2),
          (r.hurst_exponent ?? 0.5).toFixed(3),
          (r.efficiency_ratio ?? 0.35).toFixed(3),
          `"${String(r.regime_label || "")}"`,
          r.signal_badge,
          r.composite_alpha_score.toFixed(2),
        ].join(",")
      );
    });
    downloadFile(
      `oxidequant_screener_${state.screenerCohort}_${fmtIsoDate(Math.floor(Date.now() / 1000))}.csv`,
      "text/csv;charset=utf-8",
      lines.join("\n")
    );
    showToast(`Exported ${lastFilteredRows.length} screened rows to CSV`, { tone: "success" });
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = `
        <section class="route-view active">
          <div class="section-hero">
            <div>
              <div class="route-breadcrumb">ADVANCED &amp; QUANT / LIVE FACTOR SCREENER</div>
              <h2>Live Cross-Sectional Multi-Factor Screener &amp; AI Rule Query</h2>
              <p>Batch-scans live-discovered <strong>SEC-listed equities, open-end mutual funds, exchange-traded funds, and high-volume digital assets</strong> on risk-adjusted momentum, Wilder RSI/ADX, Anis-Lloyd Hurst, Bollinger Squeeze, and valuation multiples.</p>
            </div>
            <div class="hero-actions">
              <button type="button" class="btn-outline" id="btn-scr-export-csv">
                <svg class="icon-14"><use href="#ic-download"></use></svg>
                <span>Export CSV</span>
              </button>
              <button type="button" class="btn-primary" id="btn-run-screener">
                <svg class="icon-15"><use href="#ic-radar"></use></svg>
                <span>Scan Live Universe</span>
              </button>
            </div>
          </div>

          <div class="kpi-grid four-col">
            <div class="kpi-card"><div class="kpi-label">Securities Scanned</div><div class="kpi-value" id="scr-kpi-total">—</div><div class="kpi-sub">Equities, Mutual Funds, ETFs &amp; Crypto</div></div>
            <div class="kpi-card"><div class="kpi-label">Trending Bull Regimes</div><div class="kpi-value positive" id="scr-kpi-bull">—</div><div class="kpi-sub">ADX trend floor + positive macro alignment</div></div>
            <div class="kpi-card"><div class="kpi-label">Volatility Squeeze Setups</div><div class="kpi-value" id="scr-kpi-squeeze">—</div><div class="kpi-sub">Bollinger Bandwidth compression coils</div></div>
            <div class="kpi-card"><div class="kpi-label">Actionable Alpha Signals</div><div class="kpi-value positive" id="scr-kpi-signals">—</div><div class="kpi-sub">Active entry, squeeze, or oversold triggers</div></div>
          </div>

          <div class="surface-card">
            <form class="ai-nl-filter-bar" id="scr-nl-form">
              <span class="route-breadcrumb" style="margin:0;">AI SCREENER</span>
              <input type="text" id="input-scr-nl" class="text-input" placeholder="Describe any screen in plain English (e.g. 'low volatility tech compounders with ROE > 18% and P/E under 28' or 'oversold dividend stocks')..." maxlength="200" />
              <button type="submit" class="btn-tonal compact" id="btn-scr-nl-apply">Apply AI Filter</button>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${QUICK_QUANT_PRESETS.map(
                  (p) =>
                    `<button type="button" class="filter-pill" data-qpreset="${escapeHtml(
                      p.id
                    )}" style="font-size:11px;padding:3px 9px;">${escapeHtml(p.label)}</button>`
                ).join("")}
              </div>
            </form>

            <div id="scr-active-rules" hidden style="padding:8px 16px;border-bottom:1px solid var(--border-subtle);display:flex;flex-wrap:wrap;align-items:center;gap:6px;background:var(--bg-elevated);"></div>

            <div id="scr-progress-wrap" hidden style="padding:9px 16px;border-bottom:1px solid var(--border-subtle);background:var(--bg-elevated);">
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--text-secondary);margin-bottom:5px;">
                <span id="scr-progress-label">Scanning live securities...</span>
                <span class="mono-val" style="font-size:11px;color:var(--text-muted)">Parallel Local Quant Worker</span>
              </div>
              <div style="height:5px;border-radius:999px;background:var(--border-subtle);overflow:hidden;">
                <div id="scr-progress-fill" style="height:100%;width:0%;background:var(--accent-primary);transition:width 0.16s ease;"></div>
              </div>
            </div>

            <div style="padding:12px 16px;border-bottom:1px solid var(--border-subtle);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
              <span class="field-label" style="margin:0">LIVE UNIVERSE COHORT (STRATIFIED ACROSS 1,000+ EQUITIES, ETFS, FUNDS &amp; DIGITAL ASSETS)</span>
              <div class="cmd-filter-bar" id="screener-cohort-tabs" style="padding:0;border:none;background:transparent;flex-wrap:wrap;overflow:visible;">
                ${SCREENER_COHORTS.map(
                  ([key, lbl]) =>
                    `<button type="button" class="filter-pill ${
                      state.screenerCohort === key ? "active" : ""
                    }" data-cohort="${key}">${escapeHtml(lbl)}</button>`
                ).join("")}
              </div>
            </div>
            <form id="scr-custom-batch-form" style="padding:8px 16px;border-bottom:1px solid var(--border-subtle);display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--bg-base);">
              <span class="field-label" style="margin:0;white-space:nowrap;">CUSTOM TICKERS</span>
              <input type="text" id="input-scr-custom-syms" class="text-input" placeholder="Scan any tickers from 10,000+ live securities (e.g. NVDA,PLTR,RY.TO,SHOP.TO,BTC-USD)..." style="flex:1;min-width:240px;height:30px;" />
              <button type="submit" class="btn-outline compact" id="btn-scr-scan-custom">Scan Custom List</button>
            </form>
            <div class="card-header">
              <div class="seg-control compact" id="screener-univ-filter" style="flex-wrap:wrap">
                ${[
                  ["ALL", "All 12 Categories"],
                  ["EQUITIES", "All Equities"],
                  ["TECH_SEMIS", "Tech & Semis"],
                  ["HEALTH_FIN", "Healthcare & Financials"],
                  ["REAL_CONS_IND", "Consumer, Energy & REITs"],
                  ["Passive ETFs", "Equity ETFs"],
                  ["Bond & Commodity ETFs", "Bonds & Commodities"],
                  ["Mutual Funds", "Mutual Funds"],
                  ["Crypto Spot", "Digital Assets"],
                ]
                  .map(
                    ([val, label]) =>
                      `<button type="button" class="seg-item ${
                        state.screenerUniverseFilter === val ? "active" : ""
                      }" data-suniv="${val}">${label}</button>`
                  )
                  .join("")}
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <input type="search" id="input-scr-search" class="text-input" placeholder="Filter symbol/name..." style="width:165px;height:28px;" />
                <div class="seg-control compact" id="screener-col-view" title="Switch visible screener columns">
                  ${COLUMN_VIEWS.map(
                    ([val, label]) =>
                      `<button type="button" class="seg-item ${
                        activeColumnView === val ? "active" : ""
                      }" data-cview="${val}">${label}</button>`
                  ).join("")}
                </div>
                <div class="seg-control compact" id="screener-sig-filter">
                  <button type="button" class="seg-item ${state.screenerSignalFilter === "ALL" ? "active" : ""}" data-ssig="ALL">All Signals</button>
                  <button type="button" class="seg-item ${state.screenerSignalFilter === "ACTIONABLE" ? "active" : ""}" data-ssig="ACTIONABLE">Actionable</button>
                </div>
              </div>
            </div>
            <div class="table-scroll tall-table">
              <table class="quant-table screener-view-table" id="screener-table" data-col-view="${activeColumnView}">
                <thead>
                  <tr>
                    <th class="sticky-sym-col">Rank / Symbol</th>
                    <th>Security &amp; Universe</th>
                    <th class="num-col sortable-col" data-scol="last_price" data-label="Last Price">Last Price</th>
                    <th class="num-col sortable-col" data-scol="return_1d_pct" data-label="1D %">1D %</th>
                    <th class="num-col sortable-col col-tech" data-scol="return_20d_pct" data-label="20D %">20D %</th>
                    <th class="num-col sortable-col" data-scol="return_60d_pct" data-label="60D %">60D %</th>
                    <th class="num-col sortable-col col-val" data-scol="forward_pe" data-label="Fwd P/E">Fwd P/E</th>
                    <th class="num-col sortable-col col-val" data-scol="roe_or_yield" data-label="ROE / Yield">ROE / Yield</th>
                    <th class="num-col sortable-col col-val col-tech" data-scol="annualized_volatility_pct" data-label="Ann. Vol">Ann. Vol</th>
                    <th class="num-col sortable-col col-tech" data-scol="rsi_14" data-label="RSI 14">RSI 14</th>
                    <th class="num-col sortable-col col-tech" data-scol="adx_14" data-label="ADX 14">ADX 14</th>
                    <th class="num-col sortable-col col-tech" data-scol="hurst_exponent" data-label="Hurst H">Hurst H</th>
                    <th class="num-col sortable-col col-tech" data-scol="efficiency_ratio" data-label="Kaufman ER">Kaufman ER</th>
                    <th class="col-tech">Regime</th>
                    <th>Signal State</th>
                    <th class="num-col sortable-col" data-scol="composite_alpha_score" data-label="Alpha Score">Alpha Score ↓</th>
                    <th class="sticky-action-col">Actions</th>
                  </tr>
                </thead>
                <tbody id="screener-tbody"><tr><td colspan="17" class="empty-cell">Scanning cross-asset factor universe...</td></tr></tbody>
              </table>
            </div>
          </div>
        </section>
      `;

      $("btn-scr-export-csv").addEventListener("click", exportFilteredCsv);
      $("btn-run-screener").addEventListener("click", async () => {
        $("btn-run-screener").disabled = true;
        try {
          await executeScreener({ cohort: state.screenerCohort });
          showToast("Live factor screener updated");
        } catch (err) {
          showToast(`Screener error: ${err?.message || err}`);
        } finally {
          if ($("btn-run-screener")) $("btn-run-screener").disabled = false;
        }
      });

      $("input-scr-search")?.addEventListener("input", (e) => {
        tickerSearchQuery = e.target.value || "";
        renderReport();
      });

      outlet.querySelectorAll("#screener-col-view .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeColumnView = btn.dataset.cview || "overview";
          outlet
            .querySelectorAll("#screener-col-view .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          applyColumnViewClass();
        });
      });

      $("scr-nl-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const q = ($("input-scr-nl")?.value || "").trim();
        if (!q) return;
        const btn = $("btn-scr-nl-apply");
        if (btn) btn.disabled = true;
        try {
          const parsed = await translateScreenerNaturalLanguage(q);
          activeAiFilters = { ...(parsed.filters || {}) };
          activeAiSummary = parsed.summary || q;
          activeAiMode = parsed.source_mode || "";
          activePresetId = "";
          syncPresetButtons();
          if (activeAiFilters.universe) {
            state.screenerUniverseFilter = activeAiFilters.universe;
            outlet
              .querySelectorAll("#screener-univ-filter .seg-item")
              .forEach((b) => b.classList.toggle("active", b.dataset.suniv === state.screenerUniverseFilter));
          }
          if (activeAiFilters.sort_by) {
            sortCol = activeAiFilters.sort_by === "roe_pct" || activeAiFilters.sort_by === "dividend_yield_pct"
              ? "roe_or_yield"
              : activeAiFilters.sort_by;
            sortDir = activeAiFilters.sort_dir === "asc" ? "asc" : "desc";
          }
          renderReport();
          showToast(parsed.summary || "Applied AI screener rules", { tone: "success" });
        } catch (err) {
          showToast(`AI filter error: ${err?.message || err}`, { tone: "warn" });
        } finally {
          if (btn) btn.disabled = false;
        }
      });

      outlet.querySelectorAll("[data-qpreset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const pid = btn.dataset.qpreset;
          if (activePresetId === pid) {
            activePresetId = "";
            activeAiFilters = {};
            activeAiSummary = "";
            activeAiMode = "";
          } else {
            const preset = QUICK_QUANT_PRESETS.find((p) => p.id === pid);
            if (!preset) return;
            activePresetId = pid;
            activeAiFilters = { ...preset.filters };
            activeAiSummary = preset.label;
            activeAiMode = "quant_parser";
            if (preset.filters.sort_by) {
              sortCol =
                preset.filters.sort_by === "dividend_yield_pct"
                  ? "roe_or_yield"
                  : preset.filters.sort_by;
              sortDir = preset.filters.sort_dir || "desc";
            }
          }
          syncPresetButtons();
          renderReport();
        });
      });

      outlet.querySelectorAll("th.sortable-col[data-scol]").forEach((th) => {
        th.addEventListener("click", () => {
          const col = th.dataset.scol;
          if (sortCol === col) {
            sortDir = sortDir === "desc" ? "asc" : "desc";
          } else {
            sortCol = col;
            sortDir = col === "forward_pe" || col === "annualized_volatility_pct" ? "asc" : "desc";
          }
          renderReport();
        });
      });

      $("scr-custom-batch-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const raw = ($("input-scr-custom-syms")?.value || "").trim();
        const customSyms = Array.from(
          new Set(
            raw
              .split(/[\s,;]+/)
              .map((s) => s.trim().toUpperCase())
              .filter((s) => /^[A-Z0-9.\-]{1,12}$/.test(s))
          )
        );
        if (!customSyms.length) {
          showToast("Enter at least one valid ticker symbol (e.g. AAPL, RY.TO, BTC-USD)");
          return;
        }
        const btn = $("btn-scr-scan-custom");
        if (btn) btn.disabled = true;
        try {
          await executeScreener({ cohort: "custom", symbols: customSyms });
          showToast(`Scanned ${customSyms.length} custom ticker(s)`);
        } catch (err) {
          showToast(`Custom scan error: ${err?.message || err}`);
        } finally {
          if (btn) btn.disabled = false;
        }
      });

      outlet.querySelectorAll("#screener-cohort-tabs .filter-pill").forEach((pill) => {
        pill.addEventListener("click", async () => {
          const cohort = pill.dataset.cohort;
          if (cohort === "active_13f_holdings" && !(state.active13fReport?.holdings?.length >= 3)) {
            showToast("Load a fund on Smart Money 13F first to screen its holdings");
            return;
          }
          state.screenerCohort = cohort;
          outlet
            .querySelectorAll("#screener-cohort-tabs .filter-pill")
            .forEach((p) => p.classList.toggle("active", p === pill));
          if ($("screener-tbody")) {
            $("screener-tbody").innerHTML = `<tr><td colspan="17" class="empty-cell">Scanning live quotes &amp; fundamentals for ${escapeHtml(
              pill.textContent
            )}...</td></tr>`;
          }
          try {
            await executeScreener({ cohort });
          } catch (err) {
            showToast(`Cohort scan error: ${err?.message || err}`);
          }
        });
      });

      outlet.querySelectorAll("#screener-univ-filter .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.screenerUniverseFilter = btn.dataset.suniv;
          outlet.querySelectorAll("#screener-univ-filter .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
          renderReport();
        });
      });
      outlet.querySelectorAll("#screener-sig-filter .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.screenerSignalFilter = btn.dataset.ssig;
          outlet.querySelectorAll("#screener-sig-filter .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
          renderReport();
        });
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "screener_progress" || topic === "screener_loading") renderProgressBanner();
        if (topic === "screener" || topic === "watchlist" || topic === "portfolio_symbols") renderReport();
      });

      renderProgressBanner();
      if (!state.screenerReport) {
        try {
          await executeScreener();
        } catch (err) {
          showToast(`Screener load error: ${err?.message || err}`);
        }
      }
      renderReport();
    },

    unmount() {
      if (unsubStore) unsubStore();
    },
  };
}
