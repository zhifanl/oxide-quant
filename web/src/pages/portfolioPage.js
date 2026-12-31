import { attachTwoFingerPinchZoom } from "../charts/gestures.js";
import { buildRouteHref } from "../router.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { mountAiBriefCard } from "../components/aiBriefCard.js";
import { openCommandModal } from "../components/commandModal.js";
import { addSymbolToPortfolio, setPortfolioSymbols } from "../components/shell.js";
import {
  deletePortfolioLot,
  persistPortfolioLot,
  savePortfolioSnapshot,
} from "../services/cloudSync.js";
import {
  executeDripProjection,
  executePortfolio,
  executePortfolioDisciplines,
} from "../services/engine.js";
import { fetchWatchlistQuotes, getInstrumentMeta } from "../services/liveIntel.js";
import { canAccessWheelLab } from "../services/membership.js";
import { bindPortfolioHealthEvents, renderPortfolioHealthShell } from "./portfolioHealthPanel.js";
import { bindWheelLabEvents, renderWheelLabShell } from "./wheelLabPanel.js";
import { ALLOC_LABELS, saveJsonStorage, state, subscribeStore } from "../store.js";
import { renderTickerIconHtml } from "../utils/entityIcons.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtPrice,
  fmtUsd,
  negAlpha,
  negHex,
  posAlpha,
  posHex,
  showToast,
} from "../utils/format.js";

const ALLOC_CARDS = [
  ["max_sharpe", "Markowitz Max-Sharpe (Tangency)", "Ledoit-Wolf shrunk covariance on 70% training history for peak excess Sharpe"],
  ["min_variance", "Global Minimum-Variance", "Minimizes total portfolio variance w'Sw on the bounded long-only simplex"],
  ["hierarchical_risk_parity", "Hierarchical Risk Parity (HRP)", "López de Prado tree-clustered recursive bisection — zero matrix inversion"],
  ["inverse_volatility", "Inverse-Volatility Risk Parity", "Weights each sleeve inversely to annualized volatility to equalize risk"],
  ["inverse_cvar", "Tail-Risk 95% CVaR Parity", "Weights sleeves inversely to empirical 95% Expected Shortfall"],
  ["momentum_tilted", "Momentum-Tilted Risk Parity", "Overweights trailing 60-day relative strength leaders scaled by inverse vol"],
  ["equal_weight", "Equal-Weight Rebalanced (1/N)", "Uniform target weight across every selected constituent"],
  ["custom_weights", "Custom Target Weights", "Specify your own target allocation % per security (auto-normalized to 100%)"],
  ["strategy_overlay", "Active Strategy Sleeve Overlay", "Executes the active Rust quant model independently on every sleeve"],
];

function aggregateHoldingsFromLots(lots) {
  const bySym = new Map();
  const recentBuys30d = new Set();
  const nowMs = Date.now();

  const sorted = [...(lots || [])].sort((a, b) =>
    String(a.trade_date || "").localeCompare(String(b.trade_date || ""))
  );

  for (const lot of sorted) {
    const sym = String(lot.symbol || "").trim().toUpperCase();
    if (!sym) continue;
    const qty = Number(lot.shares) || 0;
    const cost = Number(lot.cost_basis_per_share) || 0;
    const ts = Date.parse(lot.trade_date || lot.created_at || "");
    const ageDays = Number.isFinite(ts) ? Math.max(0, Math.floor((nowMs - ts) / 86_400_000)) : 0;
    if ((lot.side === "buy" || lot.side === "drip") && ageDays <= 30) {
      recentBuys30d.add(sym);
    }

    const cur = bySym.get(sym) || {
      symbol: sym,
      shares: 0,
      totalCost: 0,
      oldestDays: 0,
      longTermShares: 0,
      shortTermShares: 0,
      lotCount: 0,
    };

    if (lot.side === "sell") {
      if (cur.shares > 0) {
        const avg = cur.totalCost / cur.shares;
        const sold = Math.min(cur.shares, qty);
        cur.shares -= sold;
        cur.totalCost -= sold * avg;
        const ltSub = Math.min(cur.longTermShares, sold);
        cur.longTermShares -= ltSub;
        cur.shortTermShares = Math.max(0, cur.shortTermShares - (sold - ltSub));
      }
    } else {
      cur.shares += qty;
      cur.totalCost += qty * cost;
      cur.oldestDays = Math.max(cur.oldestDays, ageDays);
      if (ageDays >= 365) cur.longTermShares += qty;
      else cur.shortTermShares += qty;
      cur.lotCount += 1;
    }
    bySym.set(sym, cur);
  }

  const positions = [];
  let totalMarketVal = 0;
  let totalCostBasis = 0;
  let totalDayPnl = 0;
  let estAnnualDiv = 0;

  for (const pos of bySym.values()) {
    if (pos.shares <= 1e-8) continue;
    const q = state.watchlistQuotes.get(pos.symbol);
    const avgCost = pos.totalCost / pos.shares;
    const livePx = q?.last ?? avgCost;
    const mktVal = pos.shares * livePx;
    const unrealUsd = mktVal - pos.totalCost;
    const unrealPct = pos.totalCost > 0 ? (unrealUsd / pos.totalCost) * 100 : 0;
    const dayChgPct = q?.change_pct ?? 0;
    const prevPx = livePx / (1 + dayChgPct / 100);
    const dayPnl = q?.change_pct != null ? pos.shares * (livePx - prevPx) : 0;
    const divYield = q?.dividend_yield_pct ?? 0;
    const annDiv = mktVal * (divYield / 100);

    totalMarketVal += mktVal;
    totalCostBasis += pos.totalCost;
    totalDayPnl += dayPnl;
    estAnnualDiv += annDiv;

    positions.push({
      ...pos,
      name: q?.name || getInstrumentMeta(pos.symbol).name,
      avgCost,
      livePx,
      mktVal,
      unrealUsd,
      unrealPct,
      dayPnl,
      dayChgPct,
      divYield,
      annDiv,
      divExDate: q?.div_ex_date || null,
      washSaleRisk: recentBuys30d.has(pos.symbol),
      taxBucket:
        pos.longTermShares > 0 && pos.shortTermShares > 0
          ? "Mixed ST/LT"
          : pos.longTermShares > 0
          ? "Long-Term (>=1Y)"
          : "Short-Term (<1Y)",
    });
  }

  positions.sort((a, b) => b.mktVal - a.mktVal);
  for (const p of positions) {
    p.weightPct = totalMarketVal > 0 ? (p.mktVal / totalMarketVal) * 100 : 0;
  }

  return {
    positions,
    totalMarketVal,
    totalCostBasis,
    totalUnrealUsd: totalMarketVal - totalCostBasis,
    totalUnrealPct: totalCostBasis > 0 ? ((totalMarketVal - totalCostBasis) / totalCostBasis) * 100 : 0,
    totalDayPnl,
    estAnnualDiv,
    blendedYieldPct: totalMarketVal > 0 ? (estAnnualDiv / totalMarketVal) * 100 : 0,
  };
}

export function createPageController({ navigateTo, setExperienceMode }) {
  let chart = null;
  let eqSeries = null;
  let benchSeries = null;
  let ddSeries = null;
  let detachPinch = null;
  let unsubStore = null;
  let onResize = null;
  let aiBriefCtrl = null;
  let attrSortCol = "weight_pct";
  let attrSortDir = "desc";

  function wheelUnlocked() {
    return canAccessWheelLab(state.user, state.wheelLabOptedIn, state.entitlement);
  }

  function activeTab() {
    const raw = state.portfolioActiveSubtab || "optimizer";
    if (raw === "wheel" && !wheelUnlocked()) return "health";
    return raw;
  }

  function template() {
    const tab = activeTab();
    const showWheel = wheelUnlocked();
    const builderOpen = Boolean(state.portfolioBuilderExpanded);
    const modeLabel = ALLOC_LABELS[state.portfolioMode] || state.portfolioMode;
    const lotsCount = (state.portfolioLots || []).length;
    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">PORTFOLIO HUB / REAL HOLDINGS, OPTIMIZER &amp; INCOME</div>
            <h2>Portfolio Holdings, Markowitz Frontier, Crisis Replay &amp; DRIP Studio</h2>
            <p>Track real tax-lot holdings with <strong>cost basis, ST/LT capital gains &amp; Tax-Loss Harvesting</strong>, optimize baskets on the <strong>Ledoit-Wolf Efficient Frontier</strong>, replay <strong>actual 2000/2008/2020/2022 crises</strong>, and model <strong>5–30Y DRIP income</strong>.</p>
          </div>
          <div class="hero-actions">
            <a href="${buildRouteHref("coach")}" class="btn-outline" data-route="coach" title="Import Wealthsimple / broker CSVs and run AI Trading Psychology Audit">
              <svg class="icon-14"><use href="#ic-compass"></use></svg>
              <span>Trade Coach</span>
            </a>
            <button type="button" class="btn-outline" id="btn-port-audit-masters">
              <svg class="icon-14"><use href="#ic-award"></use></svg>
              <span>Style Check</span>
            </button>
            <button type="button" class="btn-tonal" id="btn-save-portfolio-cloud">
              <svg class="icon-15"><use href="#ic-save"></use></svg>
              <span>Save Portfolio</span>
            </button>
            <button type="button" class="btn-primary" id="btn-run-portfolio">
              <svg class="icon-15"><use href="#ic-pie"></use></svg>
              <span>Run Solver</span>
            </button>
          </div>
        </div>

        <!-- Clean Portfolio Hub Sub-Tabs (Wheel tab hidden unless paid member + opted in) -->
        <div class="page-subtabs" id="port-subtabs" role="tablist">
          <button type="button" class="subtab-btn ${tab === "optimizer" ? "active" : ""}" data-ptab="optimizer">Optimizer, Frontier &amp; Crisis Replay</button>
          <button type="button" class="subtab-btn ${tab === "holdings" ? "active" : ""}" data-ptab="holdings">My Holdings, P&amp;L &amp; Tax-Loss (${lotsCount})</button>
          <button type="button" class="subtab-btn ${tab === "income" ? "active" : ""}" data-ptab="income">Dividends &amp; DRIP Income Lab</button>
          <button type="button" class="subtab-btn ${tab === "health" ? "active" : ""}" data-ptab="health">Portfolio Health Check</button>
          ${
            showWheel
              ? `<button type="button" class="subtab-btn ${tab === "wheel" ? "active" : ""}" data-ptab="wheel">Wheel Income &amp; Risk-Reward</button>`
              : ""
          }
        </div>

        <!-- ==================== TAB 1: OPTIMIZER, FRONTIER & CRISIS REPLAY ==================== -->
        <div data-ptab-pane="optimizer" style="display:${tab === "optimizer" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <!-- Always-Visible Inline Portfolio Editor Bar (1-click edit tickers, method, rebalance, horizon) -->
          <div class="surface-card port-editor-card">
            <div class="port-editor-bar">
              <div class="port-editor-row">
                <div class="port-editor-basket-head">
                  <span class="port-editor-kicker">PORTFOLIO BASKET</span>
                  <span class="pill-tag mono-val" id="port-basket-count">${(state.portfolioSymbols || []).length} / 10</span>
                </div>
                <div class="port-inline-chips" id="port-inline-chips"></div>
                <div class="port-inline-add">
                  <input type="text" id="input-portfolio-add-inline" class="text-input mono-val" placeholder="Add ticker (e.g. NVDA)..." maxlength="16" />
                  <button type="button" class="btn-tonal xs" id="btn-portfolio-add-inline">Add</button>
                  <button type="button" class="btn-outline xs" id="btn-portfolio-pick-catalog-top">
                    <svg class="icon-13"><use href="#ic-search"></use></svg>
                    <span>Search &amp; Add</span>
                  </button>
                </div>
              </div>

              <div class="port-editor-row port-editor-controls-row">
                <div class="port-quick-controls">
                  <label class="port-quick-field">
                    <span>Method</span>
                    <select id="sel-port-mode" class="select-input">
                      ${ALLOC_CARDS.map(
                        ([key, title]) =>
                          `<option value="${key}" ${state.portfolioMode === key ? "selected" : ""}>${escapeHtml(title)}</option>`
                      ).join("")}
                    </select>
                  </label>
                  <label class="port-quick-field">
                    <span>Rebalance</span>
                    <select id="sel-port-cadence" class="select-input">
                      ${[
                        ["monthly", "Monthly (21D)"],
                        ["quarterly", "Quarterly (63D)"],
                        ["drift_threshold", "5% Drift Band"],
                        ["daily", "Daily"],
                      ]
                        .map(
                          ([val, label]) =>
                            `<option value="${val}" ${state.portfolioCadence === val ? "selected" : ""}>${label}</option>`
                        )
                        .join("")}
                    </select>
                  </label>
                  <label class="port-quick-field">
                    <span>Horizon</span>
                    <select id="sel-port-limit" class="select-input">
                      ${[
                        [252, "1Y"],
                        [756, "3Y"],
                        [1260, "5Y"],
                        [2520, "10Y"],
                        [12000, "MAX"],
                      ]
                        .map(
                          ([lim, label]) =>
                            `<option value="${lim}" ${
                              (lim === 12000 ? state.limit >= 10000 : state.limit === lim) ? "selected" : ""
                            }>${label}</option>`
                        )
                        .join("")}
                    </select>
                  </label>
                </div>
                <button type="button" class="btn-tonal xs" id="btn-toggle-port-builder">
                  <svg class="icon-13"><use href="#ic-sliders"></use></svg>
                  <span>${builderOpen ? "Hide Presets & Guide" : "Presets & Method Guide"}</span>
                </button>
              </div>

              <div id="portfolio-custom-weights-box" ${
                state.portfolioMode === "custom_weights" ? "" : "hidden"
              } class="port-custom-weights-strip">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
                  <span class="field-label" style="margin:0">CUSTOM TARGET WEIGHTS (AUTO-NORMALIZED TO 100%)</span>
                  <div style="display:flex;align-items:center;gap:6px;">
                    <span class="mono-val" id="port-custom-sum-pill" style="font-size:11px;color:var(--accent-primary)">Sum: 100%</span>
                    <button type="button" class="btn-outline xs" id="btn-port-equalize-custom">Equalize</button>
                    <button type="button" class="btn-tonal xs" id="btn-port-apply-custom">Apply Weights</button>
                  </div>
                </div>
                <div id="portfolio-custom-weights-inputs" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;"></div>
              </div>
            </div>

            <div class="portfolio-config-grid" id="portfolio-builder-drawer" ${builderOpen ? "" : "hidden"} style="border-top:1px solid var(--border-subtle);">
              <div>
                <span class="field-label">Live Discovered &amp; SEC 13F Dynamic Basket Templates</span>
                <div class="preset-pills" id="portfolio-presets"></div>

                <div class="mt-12">
                  <span class="field-label">Selected Portfolio Constituents (2 to 10 Live Securities)</span>
                  <div class="basket-tags" id="portfolio-basket-tags"></div>
                </div>

                <div class="basket-add-row mt-10">
                  <input type="text" id="input-portfolio-add" class="text-input" placeholder="Add any live symbol..." maxlength="16" />
                  <button type="button" class="btn-tonal" id="btn-portfolio-add-sym">Add Security</button>
                  <button type="button" class="btn-outline" id="btn-portfolio-pick-catalog">Search Universe</button>
                </div>

                <div class="mt-12">
                  <span class="field-label">Rebalancing Schedule &amp; Turnover Modeling</span>
                  <div class="seg-control" id="portfolio-cadence-group">
                    ${[
                      ["monthly", "Monthly (21D)"],
                      ["quarterly", "Quarterly (63D)"],
                      ["drift_threshold", "5% Drift Band"],
                      ["daily", "Daily"],
                    ]
                      .map(
                        ([val, label]) =>
                          `<button type="button" class="seg-item ${state.portfolioCadence === val ? "active" : ""}" data-cadence="${val}">${label}</button>`
                      )
                      .join("")}
                  </div>
                </div>

                <div class="mt-12">
                  <span class="field-label">Historical Sample Horizon (Use 10Y / MAX for 2008 &amp; 2000 Crisis Replay)</span>
                  <div class="seg-control" id="portfolio-depth-group">
                    ${[
                      [252, "1Y"],
                      [756, "3Y"],
                      [1260, "5Y"],
                      [2520, "10Y"],
                      [12000, "MAX"],
                    ]
                      .map(
                        ([lim, label]) =>
                          `<button type="button" class="seg-item ${
                            (lim === 12000 ? state.limit >= 10000 : state.limit === lim) ? "active" : ""
                          }" data-plimit="${lim}">${label}</button>`
                      )
                      .join("")}
                  </div>
                </div>
              </div>

              <div>
                <span class="field-label">Optimization &amp; Allocation Methodology</span>
                <div class="alloc-cards three-rows" id="portfolio-mode-cards">
                  ${ALLOC_CARDS.map(
                    ([key, title, desc]) => `
                    <button type="button" class="alloc-card ${state.portfolioMode === key ? "active" : ""}" data-alloc="${key}">
                      <strong>${escapeHtml(title)}</strong>
                      <span>${escapeHtml(desc)}</span>
                    </button>`
                  ).join("")}
                </div>
              </div>
            </div>
          </div>

          <div class="kpi-grid">
            <div class="kpi-card"><div class="kpi-label">Portfolio Net Return</div><div class="kpi-value" id="port-kpi-ret">—</div><div class="kpi-sub" id="port-kpi-eq">Final Equity: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Portfolio Excess Sharpe</div><div class="kpi-value" id="port-kpi-sharpe">—</div><div class="kpi-sub" id="port-kpi-sortino">Sortino: — | Calmar: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Portfolio Volatility</div><div class="kpi-value" id="port-kpi-vol">—</div><div class="kpi-sub" id="port-kpi-wvol">Weighted Asset Vol: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Diversification Benefit</div><div class="kpi-value positive" id="port-kpi-div">—</div><div class="kpi-sub">Volatility reduction via imperfect correlation</div></div>
            <div class="kpi-card"><div class="kpi-label">Portfolio Max Drawdown</div><div class="kpi-value negative" id="port-kpi-dd">—</div><div class="kpi-sub" id="port-kpi-cvar">95% Tail CVaR: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Rebalances &amp; Turnover Cost</div><div class="kpi-value" id="port-kpi-bars">—</div><div class="kpi-sub" id="port-kpi-cagr">Turnover Friction: —</div></div>
          </div>

          <div id="port-ai-brief-slot"></div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Portfolio Cumulative Equity vs. 1/N Benchmark &amp; Underwater Drawdown</h2>
                <div class="legend-strip">
                  <span class="leg-chip"><i class="dot dot-primary"></i>Allocated Portfolio Equity</span>
                  <span class="leg-chip"><i class="dot dot-muted"></i>1/N Buy &amp; Hold Benchmark</span>
                  <span class="leg-chip"><i class="dot dot-neg"></i>Underwater Drawdown %</span>
                </div>
              </div>
            </div>
            <div class="tv-chart-wrap medium-height">
              <div id="tv-portfolio-chart" class="tv-container"></div>
            </div>
          </div>

          <div class="grid-2col-balanced">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Markowitz Efficient Frontier &amp; Risk-Return Scatter</h2>
                  <span class="card-subtitle">Ledoit-Wolf shrunk covariance frontier vs. Min-Variance, Tangency Max-Sharpe, HRP &amp; Active Portfolio</span>
                </div>
              </div>
              <div class="canvas-wrap" style="height:265px;">
                <canvas id="canvas-frontier"></canvas>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Real Historical Crisis Replay &amp; Forward Stress Tests</h2>
                  <span class="card-subtitle">Actual realized drawdowns &amp; recovery sessions across 2000/2008/2020/2022 + parametric contagion shocks</span>
                </div>
              </div>
              <div style="padding:12px 15px;display:flex;flex-direction:column;gap:9px;max-height:295px;overflow-y:auto;" id="port-stress-list"></div>
            </div>
          </div>

          <details class="oxide-disclosure" id="port-advanced-risk-disclosure">
            <summary class="oxide-disclosure-summary">
              <span>Institutional Risk Breakdown, Rebalance Sheet &amp; Correlation Matrix</span>
              <span class="card-subtitle">Expand for MCTR attribution, weighted fundamentals, exact share rebalance &amp; pairwise correlation</span>
            </summary>
            <div class="oxide-disclosure-body">
          <!-- Actionable Rebalance Trade Sheet -->
          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:8px;">
              <div>
                <div class="route-breadcrumb">ACTIONABLE ORDER GENERATOR</div>
                <h2 class="card-title">Exact Rebalance Trade Sheet (Target Capital &rarr; Exact Shares to Buy / Sell)</h2>
                <span class="card-subtitle">Computes exact dollar &amp; share trades against your real holdings (or target portfolio capital) to hit solved optimal weights</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="field-label" style="margin:0">TARGET CAPITAL ($)</span>
                <input type="number" id="input-rebal-capital" class="text-input mono-val" value="${
                  state.risk.initial_capital || 10000
                }" min="100" step="1000" style="width:120px;height:28px;" />
              </div>
            </div>
            <div class="table-scroll compact">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th class="num-col">Live Price</th>
                    <th class="num-col">Current Value</th>
                    <th class="num-col">Target Wt %</th>
                    <th class="num-col">Target Value</th>
                    <th class="num-col">Action &amp; Delta ($)</th>
                    <th class="num-col">Est. Shares</th>
                  </tr>
                </thead>
                <tbody id="port-rebal-tbody">
                  <tr><td colspan="7" class="empty-cell">Run Portfolio Solver to generate exact rebalance trades...</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:8px;">
              <div>
                <h2 class="card-title">Weighted Portfolio Fundamentals &amp; Effective Diversification</h2>
                <span class="card-subtitle">Harmonic valuation average, observed fundamental coverage &amp; Herfindahl effective constituents (1 / HHI)</span>
              </div>
              <span class="pill-tag mono-val" id="port-fund-cov-pill">Evaluating...</span>
            </div>
            <div class="kpi-grid" id="port-fundamentals-strip" style="padding:12px 15px;"></div>
          </div>

          <div class="grid-2col-balanced">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Constituent Capital Weight vs. Marginal Risk Contribution (MCTR)</h2>
                  <span class="card-subtitle">Click column headers to sort · Click any row to open full Research Dossier</span>
                </div>
              </div>
              <div class="table-scroll">
                <table class="quant-table interactive-rows">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Security &amp; Universe</th>
                      <th class="num-col sortable-col is-sorted" data-atcol="weight_pct" data-label="Cap Wt vs Risk %">Cap Wt vs Risk % ↓</th>
                      <th class="num-col sortable-col" data-atcol="asset_return_pct" data-label="Sleeve Ret">Sleeve Ret</th>
                      <th class="num-col sortable-col" data-atcol="annualized_volatility_pct" data-label="Ann. Vol">Ann. Vol</th>
                      <th class="num-col sortable-col" data-atcol="standalone_sharpe" data-label="Sharpe">Sharpe</th>
                      <th class="num-col sortable-col" data-atcol="return_contribution_pct" data-label="Ret Contrib">Ret Contrib</th>
                    </tr>
                  </thead>
                  <tbody id="portfolio-attr-tbody"></tbody>
                </table>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Cross-Asset Pearson Correlation Matrix</h2>
                  <span class="card-subtitle">Daily return correlation across aligned UTC market sessions (-1.00 to +1.00)</span>
                </div>
              </div>
              <div class="corr-matrix-wrap" id="portfolio-corr-wrap"></div>
            </div>
          </div>
            </div>
          </details>

          <details class="surface-card collapsible-section" id="port-style-check-details">
            <summary class="collapsible-summary">
              <div>
                <h2 class="card-title">Portfolio Style &amp; Factor Check</h2>
                <span class="card-subtitle" id="port-style-summary">Expand to score your active basket across value, quality, momentum, income, and risk-parity styles</span>
              </div>
              <span class="pill-tag mono-val" id="port-style-pill">On Demand</span>
            </summary>
            <div style="padding:14px 16px;">
              <div class="portfolio-council-grid" id="port-style-verdicts">
                <div class="empty-cell">Click Style Check above or expand this section to evaluate your active portfolio basket.</div>
              </div>
            </div>
          </details>
        </div>

        <!-- ==================== TAB 2: MY HOLDINGS, P&L & TAX-LOSS HARVESTING ==================== -->
        <div data-ptab-pane="holdings" style="display:${tab === "holdings" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="kpi-grid four-col" id="holdings-kpi-strip">
            <div class="kpi-card"><div class="kpi-label">Total Market Value</div><div class="kpi-value" id="hold-kpi-val">$0.00</div><div class="kpi-sub" id="hold-kpi-cost">Cost Basis: $0.00</div></div>
            <div class="kpi-card"><div class="kpi-label">Total Unrealized P&amp;L</div><div class="kpi-value" id="hold-kpi-unreal">$0.00</div><div class="kpi-sub" id="hold-kpi-unreal-pct">0.00% overall return</div></div>
            <div class="kpi-card"><div class="kpi-label">Today's Live P&amp;L</div><div class="kpi-value" id="hold-kpi-day">$0.00</div><div class="kpi-sub">Intraday change on live quotes</div></div>
            <div class="kpi-card"><div class="kpi-label">Est. Annual Dividends</div><div class="kpi-value positive" id="hold-kpi-div">$0/yr</div><div class="kpi-sub" id="hold-kpi-yield">Blended Yield: 0.00%</div></div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Record Buy, Sell, or DRIP Tax Lot</h2>
                <span class="card-subtitle">Synced automatically across devices when signed in · Or bulk-import CSV (<code>symbol,shares,cost,date</code>)</span>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <label class="btn-outline xs" style="cursor:pointer;">
                  <svg class="icon-13"><use href="#ic-upload"></use></svg>
                  <span>Import CSV Lots</span>
                  <input type="file" id="input-lots-csv" accept=".csv,text/csv" hidden />
                </label>
                <button type="button" class="btn-tonal xs" id="btn-send-lots-to-opt">Send Real Weights to Optimizer &amp; Crisis Replay</button>
              </div>
            </div>
            <form id="form-add-lot" style="padding:14px 16px;" class="holdings-form-grid">
              <div>
                <label class="field-label" for="lot-sym">Symbol</label>
                <input type="text" id="lot-sym" class="text-input mono-val" placeholder="e.g. AAPL" required maxlength="16" />
              </div>
              <div>
                <label class="field-label" for="lot-side">Side</label>
                <select id="lot-side" class="select-input" style="width:100%;">
                  <option value="buy">Buy</option>
                  <option value="drip">DRIP Reinvest</option>
                  <option value="sell">Sell</option>
                </select>
              </div>
              <div>
                <label class="field-label" for="lot-shares">Shares</label>
                <input type="number" step="0.0001" min="0.0001" id="lot-shares" class="text-input mono-val" placeholder="10" required />
              </div>
              <div>
                <label class="field-label" for="lot-cost">Price / Share ($)</label>
                <input type="number" step="0.01" min="0" id="lot-cost" class="text-input mono-val" placeholder="185.50" required />
              </div>
              <div>
                <label class="field-label" for="lot-date">Trade Date</label>
                <input type="date" id="lot-date" class="text-input mono-val" value="${new Date().toISOString().slice(0, 10)}" required />
              </div>
              <div>
                <button type="submit" class="btn-primary full-width">Add Tax Lot</button>
              </div>
            </form>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Consolidated Holdings, Cost Basis &amp; Capital Gains Tax Status</h2>
                <span class="card-subtitle">Click any ticker to inspect full dossier · Short-Term (&lt;365d) vs. Long-Term (&gt;=365d) classification</span>
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table interactive-rows">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Security</th>
                    <th class="num-col">Shares</th>
                    <th class="num-col">Avg Cost</th>
                    <th class="num-col">Live Price</th>
                    <th class="num-col">Market Value</th>
                    <th class="num-col">Weight</th>
                    <th class="num-col">Unrealized P&amp;L</th>
                    <th>Tax Term</th>
                  </tr>
                </thead>
                <tbody id="holdings-positions-tbody"></tbody>
              </table>
            </div>
          </div>

          <div class="grid-2col-balanced">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Tax-Loss Harvesting Scanner &amp; 30-Day Wash-Sale Guard</h2>
                  <span class="card-subtitle">Flags unrealized losses &gt; $100 and checks if you bought shares within the last 30 days</span>
                </div>
              </div>
              <div style="padding:12px 15px;display:flex;flex-direction:column;gap:8px;" id="holdings-tlh-list"></div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Recorded Tax-Lot Ledger</h2>
                  <span class="card-subtitle">Individual transactions (Buy / Sell / DRIP)</span>
                </div>
              </div>
              <div class="table-scroll compact">
                <table class="quant-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th class="num-col">Shares</th>
                      <th class="num-col">Cost</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody id="holdings-lots-tbody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- ==================== TAB 3: DIVIDENDS & DRIP INCOME LAB ==================== -->
        <div data-ptab-pane="income" style="display:${tab === "income" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <div class="route-breadcrumb">RUST / WASM COMPOUND INCOME SIMULATOR</div>
                <h2 class="card-title">Dividend Reinvestment (DRIP) &amp; Dollar-Cost Averaging Wealth Lab</h2>
                <span class="card-subtitle">Models 5 to 30 years of quarterly dividend reinvestment, dividend growth, monthly DCA, and Yield-on-Cost (YoC)</span>
              </div>
              <span class="badge badge-pass mono-val" id="drip-safety-badge">BLENDED INCOME</span>
            </div>

            <div class="dcf-layout-grid">
              <div style="display:flex;flex-direction:column;gap:10px;">
                <div class="param-control">
                  <div class="param-row"><span>Starting Capital ($)</span><output id="out-drip-init">$25,000</output></div>
                  <input type="range" id="in-drip-init" min="1000" max="500000" step="1000" value="25000" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Monthly DCA Contribution ($)</span><output id="out-drip-dca">$500/mo</output></div>
                  <input type="range" id="in-drip-dca" min="0" max="10000" step="100" value="500" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Starting Dividend Yield (%)</span><output id="out-drip-yield">3.2%</output></div>
                  <input type="range" id="in-drip-yield" min="0.5" max="10.0" step="0.1" value="3.2" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Annual Dividend Growth (%)</span><output id="out-drip-divg">7.0%</output></div>
                  <input type="range" id="in-drip-divg" min="0" max="15.0" step="0.5" value="7.0" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Annual Price Appreciation (%)</span><output id="out-drip-pxg">6.0%</output></div>
                  <input type="range" id="in-drip-pxg" min="0" max="14.0" step="0.5" value="6.0" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Compounding Horizon (Years)</span><output id="out-drip-yrs">20 Years</output></div>
                  <input type="range" id="in-drip-yrs" min="5" max="30" step="1" value="20" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Dividend Tax Drag (%)</span><output id="out-drip-tax">15%</output></div>
                  <input type="range" id="in-drip-tax" min="0" max="37" step="1" value="15" />
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:12px;">
                <div class="kpi-grid four-col">
                  <div class="kpi-card"><div class="kpi-label">Final Value (With DRIP)</div><div class="kpi-value positive" id="drip-kpi-val">—</div><div class="kpi-sub" id="drip-kpi-bonus">DRIP Bonus: —</div></div>
                  <div class="kpi-card"><div class="kpi-label">Final Annual Dividends</div><div class="kpi-value" id="drip-kpi-ann">—</div><div class="kpi-sub" id="drip-kpi-mo">Monthly: —</div></div>
                  <div class="kpi-card"><div class="kpi-label">Final Yield-on-Cost</div><div class="kpi-value positive" id="drip-kpi-yoc">—</div><div class="kpi-sub">Annual income / total contributed</div></div>
                  <div class="kpi-card"><div class="kpi-label">Total Contributed</div><div class="kpi-value" id="drip-kpi-contrib">—</div><div class="kpi-sub" id="drip-kpi-cumdiv">Cumulative Divs: —</div></div>
                </div>

                <div class="table-scroll compact">
                  <table class="quant-table">
                    <thead>
                      <tr>
                        <th>Year</th>
                        <th class="num-col">Contributed</th>
                        <th class="num-col">Value (DRIP)</th>
                        <th class="num-col">Value (No DRIP)</th>
                        <th class="num-col">Annual Div</th>
                        <th class="num-col">Monthly Div</th>
                        <th class="num-col">Yield-on-Cost</th>
                      </tr>
                    </thead>
                    <tbody id="drip-schedule-tbody"></tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ==================== TAB 4: PORTFOLIO HEALTH CHECK ==================== -->
        <div data-ptab-pane="health" style="display:${tab === "health" ? "flex" : "none"};flex-direction:column;gap:14px;">
          ${renderPortfolioHealthShell()}
        </div>

        ${
          showWheel
            ? `<!-- ==================== TAB 5: WHEEL INCOME & RISK-REWARD (MEMBERS OPT-IN) ==================== -->
        <div data-ptab-pane="wheel" style="display:${tab === "wheel" ? "flex" : "none"};flex-direction:column;gap:14px;">
          ${renderWheelLabShell()}
        </div>`
            : ""
        }
      </section>
    `;
  }

  function syncSummaryBar() {
    if ($("port-basket-count")) {
      $("port-basket-count").textContent = `${(state.portfolioSymbols || []).length} / 10`;
    }
    if ($("sel-port-mode")) $("sel-port-mode").value = state.portfolioMode;
    if ($("sel-port-cadence")) $("sel-port-cadence").value = state.portfolioCadence;
    if ($("sel-port-limit")) {
      $("sel-port-limit").value = String(state.limit >= 10000 ? 12000 : state.limit || 2520);
    }
    document.querySelectorAll("#portfolio-mode-cards .alloc-card").forEach((c) => {
      c.classList.toggle("active", c.dataset.alloc === state.portfolioMode);
    });
    document.querySelectorAll("#portfolio-cadence-group .seg-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.cadence === state.portfolioCadence);
    });
    document.querySelectorAll("#portfolio-depth-group .seg-item").forEach((b) => {
      const lim = Number(b.dataset.plimit);
      const isAct = lim === 12000 ? state.limit >= 10000 : state.limit === lim;
      b.classList.toggle("active", isAct);
    });
  }

  let healthCtrl = null;
  let wheelCtrl = null;

  function switchSubtab(nextTab) {
    const resolvedTab = nextTab === "wheel" && !wheelUnlocked() ? "health" : nextTab;
    state.portfolioActiveSubtab = resolvedTab;
    document.querySelectorAll("#port-subtabs .subtab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.ptab === resolvedTab);
    });
    document.querySelectorAll("[data-ptab-pane]").forEach((p) => {
      p.style.display = p.dataset.ptabPane === resolvedTab ? "flex" : "none";
    });
    if (resolvedTab === "optimizer") {
      requestAnimationFrame(() => onResize?.());
    } else if (resolvedTab === "holdings") {
      refreshHoldingsView();
    } else if (resolvedTab === "income") {
      syncDripFromHoldings();
      recomputeDrip();
    } else if (resolvedTab === "health") {
      healthCtrl?.refreshHealthPanel(false);
    } else if (resolvedTab === "wheel") {
      wheelCtrl?.refreshWheelPanel();
    }
  }

  function renderPresets() {
    const wrap = $("portfolio-presets");
    if (!wrap) return;
    const insts = state.catalog?.instruments || [];
    const etfs = insts.filter((i) => i.sector === "passive_etf").map((i) => i.symbol);
    const bondCmds = insts.filter((i) => i.sector === "fixed_income_commodity").map((i) => i.symbol);
    const funds = insts.filter((i) => i.sector === "mutual_fund").map((i) => i.symbol);
    const techSemis = insts
      .filter((i) => i.sector === "information_technology" || i.sector === "technology_semis")
      .map((i) => i.symbol);
    const healthFin = insts
      .filter((i) => i.sector === "healthcare" || i.sector === "financials")
      .map((i) => i.symbol);
    const equities = insts
      .filter(
        (i) =>
          i.sector !== "passive_etf" &&
          i.sector !== "fixed_income_commodity" &&
          i.sector !== "mutual_fund" &&
          i.sector !== "crypto_spot"
      )
      .map((i) => i.symbol);
    const cryptos = insts.filter((i) => i.sector === "crypto_spot").map((i) => i.symbol);

    const presets = [];
    if (state.liveUniverse?.default_portfolio?.length >= 2) {
      presets.push({ label: "Live Core ETFs & Funds", syms: state.liveUniverse.default_portfolio.slice(0, 6) });
    }
    if (techSemis.length >= 3) presets.push({ label: "Live Tech & Semis", syms: techSemis.slice(0, 6) });
    else if (equities.length >= 4) presets.push({ label: "Live Top Equities", syms: equities.slice(0, 6) });
    if (healthFin.length >= 3) presets.push({ label: "Live Healthcare & Financials", syms: healthFin.slice(0, 6) });
    if (bondCmds.length >= 2 && etfs.length >= 2) {
      presets.push({ label: "Live All-Weather (Equity + Bond/Gold)", syms: [...etfs.slice(0, 3), ...bondCmds.slice(0, 3)].slice(0, 6) });
    }
    if (funds.length >= 2) presets.push({ label: "Live Mutual Funds", syms: [...funds.slice(0, 4), ...etfs.slice(0, 2)].slice(0, 6) });
    if (etfs.length >= 2 && cryptos.length >= 1) {
      presets.push({ label: "Live Multi-Asset + Crypto", syms: [...etfs.slice(0, 2), ...bondCmds.slice(0, 1), ...equities.slice(0, 2), ...cryptos.slice(0, 2)].slice(0, 7) });
    }
    if (state.active13fReport?.holdings?.length >= 2) {
      const hSyms = state.active13fReport.holdings.map((h) => h.symbol).filter((s) => /^[A-Z.\-]{1,6}$/.test(s)).slice(0, 6);
      if (hSyms.length >= 2) presets.push({ label: `13F: ${state.active13fReport.institution_name.slice(0, 22)}`, syms: hSyms });
    }

    const curKey = state.portfolioSymbols.join(",");
    wrap.innerHTML = "";
    for (const p of presets) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `preset-chip ${curKey === p.syms.join(",") ? "active" : ""}`;
      btn.textContent = p.label;
      btn.title = p.syms.join(", ");
      btn.addEventListener("click", async () => {
        setPortfolioSymbols(p.syms);
        renderPresets();
        renderBasketTags();
        renderCustomWeightInputs();
        syncSummaryBar();
        showToast(`Loaded ${p.label} basket (${p.syms.length} tickers)`, { tone: "success" });
        await runSolver();
      });
      wrap.appendChild(btn);
    }
  }

  async function removeSymbolFromBasket(sym) {
    if (state.portfolioSymbols.length <= 2) {
      showToast("Keep at least 2 securities in the portfolio solver", { tone: "warn" });
      return;
    }
    setPortfolioSymbols(
      state.portfolioSymbols.filter((s) => s !== sym),
      { pulse: false }
    );
    renderPresets();
    renderBasketTags();
    renderCustomWeightInputs();
    syncSummaryBar();
    showToast(`Removed ${sym} from Portfolio Studio`, { tone: "info" });
    await runSolver();
  }

  function renderBasketTags() {
    const inlineWrap = $("port-inline-chips");
    if (inlineWrap) {
      inlineWrap.innerHTML = "";
      for (const sym of state.portfolioSymbols) {
        const chip = document.createElement("div");
        chip.className = "port-inline-chip";
        chip.innerHTML = `
          ${renderTickerIconHtml(sym, { size: 16 })}
          <strong class="mono-val">${escapeHtml(sym)}</strong>
          <button type="button" class="port-inline-chip-rm" title="Remove ${escapeHtml(sym)}" aria-label="Remove ${escapeHtml(sym)}"><svg class="icon-13"><use href="#ic-close"></use></svg></button>
        `;
        chip.querySelector(".port-inline-chip-rm").addEventListener("click", () => removeSymbolFromBasket(sym));
        inlineWrap.appendChild(chip);
      }
    }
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
        <button type="button" class="basket-remove" title="Remove ${escapeHtml(sym)}"><svg class="icon-13"><use href="#ic-close"></use></svg></button>
      `;
      tag.querySelector(".basket-remove").addEventListener("click", () => removeSymbolFromBasket(sym));
      wrap.appendChild(tag);
    }
  }

  function renderCustomWeightInputs() {
    const box = $("portfolio-custom-weights-box");
    const grid = $("portfolio-custom-weights-inputs");
    if (!box || !grid) return;
    box.hidden = state.portfolioMode !== "custom_weights";
    if (box.hidden) return;
    const syms = state.portfolioSymbols || [];
    const eqWt = syms.length > 0 ? Number((100 / syms.length).toFixed(1)) : 0;
    const cw = state.portfolioCustomWeights || {};
    grid.innerHTML = syms
      .map((s) => {
        const val = cw[s] != null && Number.isFinite(Number(cw[s])) ? Number(cw[s]) : eqWt;
        return `
          <div style="display:flex;flex-direction:column;gap:3px;">
            <label class="field-label" style="margin:0;font-size:10.5px;">${escapeHtml(s)} (%)</label>
            <input type="number" class="text-input mono-val" data-cw-sym="${escapeHtml(s)}" value="${val}" min="0" max="100" step="1" style="padding:5px 8px;font-size:12px;" />
          </div>`;
      })
      .join("");
    const updateSum = () => {
      let sum = 0;
      grid.querySelectorAll("input[data-cw-sym]").forEach((inp) => (sum += Math.max(0, Number(inp.value) || 0)));
      if ($("port-custom-sum-pill")) $("port-custom-sum-pill").textContent = `Raw Sum: ${sum.toFixed(1)}% -> 100%`;
    };
    grid.querySelectorAll("input[data-cw-sym]").forEach((inp) => inp.addEventListener("input", updateSum));
    updateSum();
  }

  function drawEfficientFrontierCanvas(rep, hoverPtIdx = null) {
    const canvas = $("canvas-frontier");
    const pts = rep?.efficient_frontier || [];
    if (!canvas || pts.length === 0) return;
    const wrap = canvas.parentElement;
    const rect = wrap.getBoundingClientRect();
    if (rect.width < 30 || rect.height < 30) return;
    if (getComputedStyle(wrap).position === "static") wrap.style.position = "relative";

    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const vols = pts.map((p) => p.annualized_volatility_pct);
    const rets = pts.map((p) => p.expected_return_pct);
    const minX = Math.max(0, Math.min(...vols) * 0.88);
    const maxX = Math.max(...vols) * 1.1 + 0.5;
    const minY = Math.min(...rets) - Math.max(2, Math.abs(Math.min(...rets)) * 0.12);
    const maxY = Math.max(...rets) + Math.max(2, Math.abs(Math.max(...rets)) * 0.14);

    const pad = { l: 52, r: 20, t: 18, b: 32 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    const xAt = (v) => pad.l + ((v - minX) / (maxX - minX || 1)) * pw;
    const yAt = (r) => pad.t + (1 - (r - minY) / (maxY - minY || 1)) * ph;

    const isLight = state.theme === "light";
    ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.07)";
    ctx.fillStyle = isLight ? "#6b7280" : "#8b95a5";
    ctx.font = "10.5px 'IBM Plex Mono', monospace";

    for (let g = 0; g <= 4; g++) {
      const yVal = minY + ((maxY - minY) * g) / 4;
      const y = yAt(yVal);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.fillText(`${yVal >= 0 ? "+" : ""}${yVal.toFixed(0)}%`, 4, y + 3.5);
    }
    for (let g = 0; g <= 4; g++) {
      const xVal = minX + ((maxX - minX) * g) / 4;
      ctx.fillText(`${xVal.toFixed(0)}%`, xAt(xVal) - 11, h - 10);
    }

    const curvePts = pts.filter((p) => !p.is_special || p.id.startsWith("frontier_")).sort((a, b) => a.expected_return_pct - b.expected_return_pct);
    if (curvePts.length >= 2) {
      ctx.beginPath();
      curvePts.forEach((p, i) => {
        const px = xAt(p.annualized_volatility_pct);
        const py = yAt(p.expected_return_pct);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = isLight ? "#2563eb" : "#7aa7f7";
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    const colorForId = (id) => {
      if (id === "active_portfolio" || id === "active") return posHex();
      if (id === "max_sharpe") return "#f59e0b";
      if (id === "min_variance") return "#38bdf8";
      if (id === "hrp") return "#a78bfa";
      if (id === "equal_weight") return "#94a3b8";
      return isLight ? "#2563eb" : "#7aa7f7";
    };

    const screenPts = pts.map((p, idx) => {
      const px = xAt(p.annualized_volatility_pct);
      const py = yAt(p.expected_return_pct);
      const col = colorForId(p.id);
      const rad = p.id.startsWith("active") ? 6.5 : p.is_special ? 5.0 : 3.0;
      ctx.beginPath();
      ctx.arc(px, py, hoverPtIdx === idx ? rad + 2.2 : rad, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      if (p.is_special) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = isLight ? "#ffffff" : "#0f1115";
        ctx.stroke();
        ctx.fillStyle = isLight ? "#111827" : "#eef1f6";
        ctx.font = "600 10px 'IBM Plex Mono', monospace";
        const shortLbl = p.id.startsWith("active")
          ? "ACTIVE"
          : p.id === "max_sharpe"
          ? "MAX SR"
          : p.id === "min_variance"
          ? "MIN VAR"
          : p.id === "hrp"
          ? "HRP"
          : p.id === "equal_weight"
          ? "1/N"
          : "";
        if (shortLbl) ctx.fillText(shortLbl, Math.min(w - 52, px + 8), Math.max(14, py - 5));
      }
      return { idx, px, py, p };
    });

    canvas._efState = { rep, screenPts };
    if (!canvas.dataset.hoverBound) {
      canvas.dataset.hoverBound = "1";
      let tip = wrap.querySelector(".canvas-tooltip-floating");
      if (!tip) {
        tip = document.createElement("div");
        tip.className = "canvas-tooltip-floating";
        tip.hidden = true;
        wrap.appendChild(tip);
      }
      canvas.addEventListener("mousemove", (ev) => {
        const st = canvas._efState;
        if (!st || !tip) return;
        const r = canvas.getBoundingClientRect();
        const mx = ev.clientX - r.left;
        const my = ev.clientY - r.top;
        let best = null;
        let bestDist = 36;
        for (const sp of st.screenPts) {
          const d = Math.hypot(sp.px - mx, sp.py - my);
          if (d < bestDist) {
            bestDist = d;
            best = sp;
          }
        }
        if (!best) {
          tip.hidden = true;
          drawEfficientFrontierCanvas(st.rep, null);
          return;
        }
        drawEfficientFrontierCanvas(st.rep, best.idx);
        const pt = best.p;
        tip.hidden = false;
        tip.innerHTML = `<div style="font-weight:700">${escapeHtml(pt.label)}</div><div>Ann. Return: <strong>${fmtPct(pt.expected_return_pct)}</strong> · Vol: <strong>${pt.annualized_volatility_pct.toFixed(2)}%</strong></div><div>Sharpe Ratio: <strong>${pt.sharpe_ratio.toFixed(2)}</strong></div>`;
        tip.style.left = `${Math.min(r.width - tip.offsetWidth - 8, Math.max(8, best.px + 12))}px`;
        tip.style.top = `${Math.max(8, Math.min(r.height - 64, best.py - 28))}px`;
      });
      canvas.addEventListener("mouseleave", () => {
        const st = canvas._efState;
        if (tip) tip.hidden = true;
        if (st) drawEfficientFrontierCanvas(st.rep, null);
      });
    }
  }

  function renderRebalanceSheet(rep) {
    const tbody = $("port-rebal-tbody");
    if (!tbody || !rep?.attributions?.length) return;
    const agg = aggregateHoldingsFromLots(state.portfolioLots);
    const heldMap = new Map(agg.positions.map((p) => [p.symbol, p]));
    const targetCap = Math.max(
      100,
      Number($("input-rebal-capital")?.value) || agg.totalMarketVal || state.risk.initial_capital || 10000
    );

    tbody.innerHTML = rep.attributions
      .map((a) => {
        const held = heldMap.get(a.symbol);
        const q = state.watchlistQuotes.get(a.symbol);
        const px = q?.last ?? held?.livePx ?? null;
        const curVal = held?.mktVal ?? 0;
        const targetVal = targetCap * (a.weight_pct / 100);
        const deltaUsd = targetVal - curVal;
        const estShares = px && px > 0 ? Math.abs(deltaUsd) / px : null;
        const actionCls = deltaUsd > 10 ? "badge-pass" : deltaUsd < -10 ? "badge-fail" : "";
        const actionTxt = deltaUsd > 10 ? "BUY" : deltaUsd < -10 ? "SELL" : "HOLD";
        return `
          <tr>
            <td class="mono-val" style="font-weight:700"><span class="entity-cell">${renderTickerIconHtml(a.symbol, { size: 22 })}<span>${escapeHtml(a.symbol)}</span></span></td>
            <td class="num-col mono-val">${px != null ? fmtPrice(px) : "—"}</td>
            <td class="num-col mono-val">${fmtUsd(curVal, 2)}</td>
            <td class="num-col mono-val" style="font-weight:600">${a.weight_pct.toFixed(1)}%</td>
            <td class="num-col mono-val">${fmtUsd(targetVal, 2)}</td>
            <td class="num-col mono-val"><span class="badge ${actionCls}">${actionTxt}</span> ${deltaUsd >= 0 ? "+" : ""}${fmtUsd(deltaUsd, 0)}</td>
            <td class="num-col mono-val">${estShares != null ? estShares.toFixed(2) : "—"}</td>
          </tr>`;
      })
      .join("");
  }

  function renderAttributionTable(rep) {
    const tbody = $("portfolio-attr-tbody");
    if (!tbody || !rep?.attributions) return;
    document.querySelectorAll("th.sortable-col[data-atcol]").forEach((th) => {
      const col = th.dataset.atcol;
      const base = th.dataset.label || th.textContent;
      const active = col === attrSortCol;
      th.classList.toggle("is-sorted", active);
      th.textContent = active ? `${base} ${attrSortDir === "asc" ? "↑" : "↓"}` : base;
    });
    const rows = [...rep.attributions].sort((a, b) => {
      const va = Number(a[attrSortCol] ?? 0);
      const vb = Number(b[attrSortCol] ?? 0);
      return attrSortDir === "asc" ? va - vb : vb - va;
    });
    tbody.innerHTML = rows
      .map((a) => {
        const retCls = a.asset_return_pct >= 0 ? "positive" : "negative";
        const cCls = a.return_contribution_pct >= 0 ? "positive" : "negative";
        const rPct = Number(a.risk_contribution_pct ?? a.weight_pct);
        const riskHeavy = rPct > a.weight_pct + 8;
        return `
          <tr data-attr-sym="${escapeHtml(a.symbol)}">
            <td class="mono-val" style="font-weight:600"><span class="entity-cell">${renderTickerIconHtml(a.symbol, { size: 22 })}<span>${escapeHtml(a.symbol)}</span></span></td>
            <td><div>${escapeHtml(a.name)}</div><div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(a.sector_label)}</div></td>
            <td class="num-col">
              <div class="dual-weight-wrap">
                <div class="mono-val" style="display:flex;justify-content:space-between;font-size:11px;">
                  <span style="font-weight:600">${a.weight_pct.toFixed(1)}%</span>
                  <span style="color:${riskHeavy ? "var(--warn-color)" : "var(--text-secondary)"}">Risk ${rPct.toFixed(1)}%</span>
                </div>
                <div class="dual-weight-track"><div class="dual-weight-fill" style="width:${Math.min(100, a.weight_pct).toFixed(1)}%;background:var(--accent-primary)"></div></div>
                <div class="dual-weight-track"><div class="dual-weight-fill" style="width:${Math.min(100, Math.max(0, rPct)).toFixed(1)}%;background:${riskHeavy ? "var(--warn-color)" : "#a78bfa"}"></div></div>
              </div>
            </td>
            <td class="num-col ${retCls}">${fmtPct(a.asset_return_pct)}</td>
            <td class="num-col">${a.annualized_volatility_pct.toFixed(1)}%</td>
            <td class="num-col">${a.standalone_sharpe.toFixed(2)}</td>
            <td class="num-col ${cCls}" style="font-weight:600">${fmtPct(a.return_contribution_pct)}</td>
          </tr>`;
      })
      .join("");
    tbody.querySelectorAll("tr[data-attr-sym]").forEach((tr) => {
      tr.addEventListener("click", () => navigateTo("investor", { symbol: tr.dataset.attrSym }));
    });
  }

  function renderCorrelation(rep) {
    const wrap = $("portfolio-corr-wrap");
    const syms = rep?.symbols;
    const mat = rep?.correlation_matrix;
    if (!wrap || !syms?.length || !mat) return;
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

  function renderReport(rep) {
    if (!rep || !$("port-kpi-ret")) return;
    syncSummaryBar();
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

    if (chart) {
      eqSeries.applyOptions({ lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01) });
      ddSeries.applyOptions({ lineColor: negHex(), topColor: negAlpha(0.04), bottomColor: negAlpha(0.3) });
      eqSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity })));
      benchSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity })));
      ddSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: -e.drawdown_pct })));
      chart.timeScale().fitContent();
    }

    renderAttributionTable(rep);
    renderRebalanceSheet(rep);

    const pf = rep.portfolio_fundamentals || {};
    if ($("port-fund-cov-pill")) {
      $("port-fund-cov-pill").textContent = `Fundamental Coverage: ${(pf.fundamental_coverage_pct ?? 0).toFixed(0)}% · Effective N: ${(pf.effective_constituents ?? rep.symbols.length).toFixed(2)}`;
    }
    if ($("port-fundamentals-strip")) {
      const fItems = [
        ["Harmonic Fwd P/E", pf.weighted_forward_pe != null ? `${pf.weighted_forward_pe.toFixed(1)}x` : "—", "Earnings-yield weighted"],
        ["Weighted ROE", pf.weighted_roe_pct != null ? `${pf.weighted_roe_pct.toFixed(1)}%` : "—", "Observed equity sleeves"],
        ["Weighted Net Margin", pf.weighted_net_margin_pct != null ? `${pf.weighted_net_margin_pct.toFixed(1)}%` : "—", "Operating profitability"],
        ["Portfolio Div Yield", pf.weighted_dividend_yield_pct != null ? `${pf.weighted_dividend_yield_pct.toFixed(2)}%` : "—", "Cash income yield"],
        ["Portfolio Beta", pf.weighted_beta != null ? pf.weighted_beta.toFixed(2) : "—", "Market sensitivity"],
        ["Effective Sleeves (1/HHI)", `${(pf.effective_constituents ?? rep.symbols.length).toFixed(2)} / ${rep.symbols.length}`, `HHI ${(pf.hhi_concentration ?? 0).toFixed(0)}`],
      ];
      $("port-fundamentals-strip").innerHTML = fItems
        .map(([lbl, val, sub]) => `<div class="kpi-card"><div class="kpi-label">${escapeHtml(lbl)}</div><div class="kpi-value">${escapeHtml(val)}</div><div class="kpi-sub">${escapeHtml(sub)}</div></div>`)
        .join("");
    }

    if ($("port-stress-list")) {
      const initCap = Number(state.risk.initial_capital) || 10000;
      $("port-stress-list").innerHTML = (rep.stress_scenarios || [])
        .map((sc) => {
          const usdShock = (initCap * sc.estimated_return_shock_pct) / 100;
          const isHist = Boolean(sc.is_historical_replay);
          const tagHtml = isHist
            ? `<span class="badge badge-pass">REAL REPLAY</span>`
            : `<span class="badge">PARAMETRIC</span>`;
          const recHtml =
            sc.recovery_days != null ? ` · Recovery: ${sc.recovery_days} sessions` : "";
          return `
            <div class="pc-verdict-card">
              <div class="pc-head" style="flex-wrap:wrap;gap:6px;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  ${tagHtml}
                  <strong>${escapeHtml(sc.name)}</strong>
                </div>
                <span class="badge ${sc.estimated_return_shock_pct >= 0 ? "badge-pass" : "badge-warn"} mono-val">${fmtPct(sc.estimated_return_shock_pct)} (${fmtUsd(usdShock, 0)})</span>
              </div>
              <div class="pc-feedback" style="margin-top:4px;">${escapeHtml(sc.description)}</div>
              <div class="mono-val" style="font-size:11px;color:var(--text-muted);margin-top:4px;">
                Window Vol: ${sc.stressed_volatility_pct.toFixed(1)}% · Peak-to-Trough Max DD: -${Math.abs(sc.estimated_max_drawdown_pct).toFixed(1)}%${recHtml}
              </div>
            </div>`;
        })
        .join("");
    }

    drawEfficientFrontierCanvas(rep);
    renderCorrelation(rep);
    aiBriefCtrl?.refresh();
  }

  async function refreshHoldingsView() {
    const lots = state.portfolioLots || [];
    const lotSyms = Array.from(new Set(lots.map((l) => String(l.symbol || "").toUpperCase()).filter(Boolean)));
    if (lotSyms.length) {
      await fetchWatchlistQuotes(lotSyms, false).catch(() => {});
    }
    const agg = aggregateHoldingsFromLots(lots);

    if ($("hold-kpi-val")) $("hold-kpi-val").textContent = fmtUsd(agg.totalMarketVal, 2);
    if ($("hold-kpi-cost")) $("hold-kpi-cost").textContent = `Cost Basis: ${fmtUsd(agg.totalCostBasis, 2)}`;
    if ($("hold-kpi-unreal")) {
      $("hold-kpi-unreal").textContent = `${agg.totalUnrealUsd >= 0 ? "+" : ""}${fmtUsd(agg.totalUnrealUsd, 2)}`;
      $("hold-kpi-unreal").className = `kpi-value ${agg.totalUnrealUsd >= 0 ? "positive" : "negative"}`;
    }
    if ($("hold-kpi-unreal-pct")) $("hold-kpi-unreal-pct").textContent = `${fmtPct(agg.totalUnrealPct)} vs. cost basis`;
    if ($("hold-kpi-day")) {
      $("hold-kpi-day").textContent = `${agg.totalDayPnl >= 0 ? "+" : ""}${fmtUsd(agg.totalDayPnl, 2)}`;
      $("hold-kpi-day").className = `kpi-value ${agg.totalDayPnl >= 0 ? "positive" : "negative"}`;
    }
    if ($("hold-kpi-div")) $("hold-kpi-div").textContent = `${fmtUsd(agg.estAnnualDiv, 0)}/yr`;
    if ($("hold-kpi-yield")) $("hold-kpi-yield").textContent = `Blended Yield: ${agg.blendedYieldPct.toFixed(2)}%`;

    // Update sub-tab badge count
    const tabBtn = document.querySelector('#port-subtabs .subtab-btn[data-ptab="holdings"]');
    if (tabBtn) tabBtn.textContent = `My Holdings, P&L & Tax-Loss (${lots.length})`;

    const posTbody = $("holdings-positions-tbody");
    if (posTbody) {
      if (!agg.positions.length) {
        posTbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No holdings recorded yet. Add your first buy/DRIP lot above or import a broker CSV (<code>symbol,shares,cost,date</code>).</td></tr>`;
      } else {
        posTbody.innerHTML = agg.positions
          .map(
            (p) => `
            <tr data-hold-sym="${escapeHtml(p.symbol)}">
              <td class="mono-val" style="font-weight:700"><span class="entity-cell">${renderTickerIconHtml(p.symbol, { size: 24 })}<span>${escapeHtml(p.symbol)}</span></span></td>
              <td>${escapeHtml(p.name)}</td>
              <td class="num-col mono-val">${p.shares.toFixed(4)}</td>
              <td class="num-col mono-val">${fmtPrice(p.avgCost)}</td>
              <td class="num-col mono-val">${fmtPrice(p.livePx)}</td>
              <td class="num-col mono-val" style="font-weight:600">${fmtUsd(p.mktVal, 2)}</td>
              <td class="num-col mono-val">${p.weightPct.toFixed(1)}%</td>
              <td class="num-col mono-val ${p.unrealUsd >= 0 ? "positive" : "negative"}" style="font-weight:600">${p.unrealUsd >= 0 ? "+" : ""}${fmtUsd(p.unrealUsd, 2)} (${fmtPct(p.unrealPct)})</td>
              <td><span class="badge ${p.taxBucket.includes("Long") ? "badge-pass" : ""}">${escapeHtml(p.taxBucket)}</span></td>
            </tr>`
          )
          .join("");
        posTbody.querySelectorAll("tr[data-hold-sym]").forEach((tr) => {
          tr.addEventListener("click", () => navigateTo("investor", { symbol: tr.dataset.holdSym }));
        });
      }
    }

    const tlhEl = $("holdings-tlh-list");
    if (tlhEl) {
      const candidates = agg.positions.filter((p) => p.unrealUsd <= -100);
      if (!candidates.length) {
        tlhEl.innerHTML = `<div class="empty-cell">No unrealized tax-loss harvesting opportunities (&gt; $100 loss) detected across your current holdings.</div>`;
      } else {
        tlhEl.innerHTML = candidates
          .map(
            (p) => `
            <div class="pc-verdict-card">
              <div class="pc-head">
                <span class="entity-cell">${renderTickerIconHtml(p.symbol, { size: 20 })}<strong>${escapeHtml(p.symbol)} · Est. Harvestable Loss: <span class="negative">${fmtUsd(p.unrealUsd, 0)}</span></strong></span>
                <span class="badge ${p.washSaleRisk ? "badge-fail" : "badge-pass"}">${
              p.washSaleRisk ? "30D WASH-SALE RISK" : "CLEAN HARVEST"
            }</span>
              </div>
              <div class="pc-feedback">${
                p.washSaleRisk
                  ? `A buy/DRIP lot occurred within the past 30 days on ${p.symbol}. Wait until 31 days after your latest buy before realizing this loss to avoid IRS wash-sale disallowance.`
                  : `No purchases in the past 30 days. Selling offsets realized capital gains; avoid repurchasing substantially identical shares for 30 days.`
              }</div>
            </div>`
          )
          .join("");
      }
    }

    const lotsTbody = $("holdings-lots-tbody");
    if (lotsTbody) {
      if (!lots.length) {
        lotsTbody.innerHTML = `<tr><td colspan="6" class="empty-cell">No tax lots recorded yet.</td></tr>`;
      } else {
        lotsTbody.innerHTML = "";
        for (const lot of lots) {
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td class="mono-val">${escapeHtml(lot.trade_date || "")}</td>
            <td class="mono-val" style="font-weight:700"><span class="entity-cell">${renderTickerIconHtml(lot.symbol, { size: 20 })}<span>${escapeHtml(lot.symbol)}</span></span></td>
            <td><span class="badge ${lot.side === "sell" ? "badge-fail" : "badge-pass"}">${escapeHtml(String(lot.side || "buy").toUpperCase())}</span></td>
            <td class="num-col mono-val">${Number(lot.shares).toFixed(4)}</td>
            <td class="num-col mono-val">${fmtPrice(Number(lot.cost_basis_per_share))}</td>
            <td><button type="button" class="icon-btn xs btn-del-lot" title="Delete lot"><svg class="icon-13"><use href="#ic-trash"></use></svg></button></td>
          `;
          tr.querySelector(".btn-del-lot").addEventListener("click", async (ev) => {
            const delBtn = ev.currentTarget;
            if (delBtn) delBtn.disabled = true;
            try {
              await deletePortfolioLot(lot.id);
              showToast(`Removed ${lot.symbol} tax lot`, { tone: "info" });
              await refreshHoldingsView();
            } catch (err) {
              if (delBtn) delBtn.disabled = false;
              showToast(`Could not remove lot: ${err?.message || err}`, { tone: "error" });
            }
          });
          lotsTbody.appendChild(tr);
        }
      }
    }
  }

  function syncDripFromHoldings() {
    const agg = aggregateHoldingsFromLots(state.portfolioLots);
    if (agg.totalMarketVal >= 1000 && $("in-drip-init")) {
      $("in-drip-init").value = String(Math.min(500000, Math.round(agg.totalMarketVal / 1000) * 1000));
    }
    if (agg.blendedYieldPct >= 0.5 && $("in-drip-yield")) {
      $("in-drip-yield").value = String(Math.min(10, Number(agg.blendedYieldPct.toFixed(1))));
    }
  }

  async function recomputeDrip() {
    if (!$("in-drip-init")) return;
    const init = Number($("in-drip-init").value) || 25000;
    const dca = Number($("in-drip-dca").value) || 0;
    const yld = Number($("in-drip-yield").value) || 3.2;
    const divg = Number($("in-drip-divg").value) || 7.0;
    const pxg = Number($("in-drip-pxg").value) || 6.0;
    const yrs = Number($("in-drip-yrs").value) || 20;
    const tax = Number($("in-drip-tax").value) || 15;

    if ($("out-drip-init")) $("out-drip-init").textContent = fmtUsd(init, 0);
    if ($("out-drip-dca")) $("out-drip-dca").textContent = `${fmtUsd(dca, 0)}/mo`;
    if ($("out-drip-yield")) $("out-drip-yield").textContent = `${yld.toFixed(1)}%`;
    if ($("out-drip-divg")) $("out-drip-divg").textContent = `${divg.toFixed(1)}%`;
    if ($("out-drip-pxg")) $("out-drip-pxg").textContent = `${pxg.toFixed(1)}%`;
    if ($("out-drip-yrs")) $("out-drip-yrs").textContent = `${yrs} Years`;
    if ($("out-drip-tax")) $("out-drip-tax").textContent = `${tax}%`;

    try {
      const rep = await executeDripProjection({
        initial_investment_usd: init,
        monthly_contribution_usd: dca,
        starting_yield_pct: yld,
        dividend_growth_pct: divg,
        price_growth_pct: pxg,
        years: yrs,
        reinvest_dividends: true,
        dividend_tax_rate_pct: tax,
      });

      if (!$("drip-kpi-val")) return;

      $("drip-kpi-val").textContent = fmtUsd(rep.final_value_drip_usd, 0);
      $("drip-kpi-bonus").textContent = `DRIP Compounding Bonus: +${fmtUsd(rep.drip_compounding_bonus_usd, 0)}`;
      $("drip-kpi-ann").textContent = `${fmtUsd(rep.final_annual_dividend_usd, 0)}/yr`;
      $("drip-kpi-mo").textContent = `Monthly Passive Income: ${fmtUsd(rep.final_monthly_dividend_usd, 0)}/mo`;
      $("drip-kpi-yoc").textContent = `${rep.final_yield_on_cost_pct.toFixed(2)}%`;
      $("drip-kpi-contrib").textContent = fmtUsd(rep.total_contributed_usd, 0);
      $("drip-kpi-cumdiv").textContent = `Cumulative Divs: ${fmtUsd(rep.cumulative_dividends_usd, 0)}`;
      if ($("drip-safety-badge")) $("drip-safety-badge").textContent = rep.payout_safety_badge;

      if ($("drip-schedule-tbody")) {
        $("drip-schedule-tbody").innerHTML = (rep.schedule || [])
          .map(
            (r) => `
            <tr>
              <td class="mono-val">Year ${r.year}</td>
              <td class="num-col mono-val">${fmtUsd(r.total_contributed_usd, 0)}</td>
              <td class="num-col mono-val positive" style="font-weight:600">${fmtUsd(r.portfolio_value_drip_usd, 0)}</td>
              <td class="num-col mono-val">${fmtUsd(r.portfolio_value_no_drip_usd, 0)}</td>
              <td class="num-col mono-val">${fmtUsd(r.annual_dividend_usd, 0)}</td>
              <td class="num-col mono-val">${fmtUsd(r.monthly_dividend_usd, 0)}</td>
              <td class="num-col mono-val">${r.yield_on_cost_pct.toFixed(2)}%</td>
            </tr>`
          )
          .join("");
      }
    } catch (err) {
      showToast(`DRIP simulation error: ${err?.message || err}`);
    }
  }

  async function runSolver(showFeedback = false) {
    if (state.portfolioSymbols.length < 2) {
      if (showFeedback) showToast("Select at least 2 tickers to run the portfolio solver", { tone: "warn" });
      return;
    }
    if (showFeedback && activeTab() !== "optimizer") {
      switchSubtab("optimizer");
    }
    const btn = $("btn-run-portfolio");
    const lbl = btn?.querySelector("span");
    if (btn) btn.disabled = true;
    if (lbl) lbl.textContent = "Solving...";
    try {
      const [rep] = await Promise.all([
        executePortfolio(),
        fetchWatchlistQuotes(state.portfolioSymbols, false).catch(() => []),
      ]);
      if (rep) {
        renderReport(rep);
        if (showFeedback) {
          showToast(`Updated portfolio solver (${state.portfolioSymbols.length} assets)`, { tone: "success" });
        }
      }
    } catch (err) {
      if ($("port-kpi-ret")) $("port-kpi-ret").textContent = "Error";
      if ($("port-kpi-eq")) $("port-kpi-eq").textContent = String(err.message || err);
      showToast(`Portfolio solver error: ${err?.message || err}`, { tone: "error" });
    } finally {
      if (btn) btn.disabled = false;
      if (lbl) lbl.textContent = "Run Solver";
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      aiBriefCtrl = mountAiBriefCard($("port-ai-brief-slot"), {
        scope: "portfolio",
        title: "Portfolio Risk Budget, MCTR & Crisis Stress Co-Analyst",
        subtitle: "Audits Capital Weight % vs. Marginal Risk Contribution %, correlation reduction, and crisis stress scenarios",
        getRawData: () => state.portfolioReport,
        followUpChips: [
          "Capital Weight vs. Risk Contribution",
          "Correlation Clusters & Tail CVaR",
          "Crisis Stress Scenarios (-20% & 0.85 Corr)",
        ],
      });

      const LWC = getLwc();
      const chartEl = $("tv-portfolio-chart");
      chart = LWC.createChart(chartEl, tvThemeOptions(true));
      eqSeries = chart.addSeries(LWC.AreaSeries, { lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01), lineWidth: 2 }, 0);
      benchSeries = chart.addSeries(LWC.LineSeries, { color: "#94a3b8", lineWidth: 1.5, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false }, 0);
      ddSeries = chart.addSeries(LWC.AreaSeries, { lineColor: negHex(), topColor: negAlpha(0.04), bottomColor: negAlpha(0.3), lineWidth: 1.5, invertFilledArea: true }, 1);
      if (typeof chart.panes === "function") {
        const panes = chart.panes();
        panes[0]?.setStretchFactor?.(2.5);
        panes[1]?.setStretchFactor?.(1.0);
      }

      detachPinch = attachTwoFingerPinchZoom(chartEl, () => chart, () => state.portfolioReport?.equity_curve?.length || 0);

      onResize = () => {
        if (chart && chartEl.clientWidth > 0 && chartEl.clientHeight > 0) {
          chart.resize(chartEl.clientWidth, chartEl.clientHeight);
        }
        if (state.portfolioReport) drawEfficientFrontierCanvas(state.portfolioReport);
      };
      window.addEventListener("resize", onResize);

      outlet.querySelectorAll("#port-subtabs .subtab-btn").forEach((btn) => {
        btn.addEventListener("click", () => switchSubtab(btn.dataset.ptab));
      });

      $("btn-toggle-port-builder")?.addEventListener("click", () => {
        state.portfolioBuilderExpanded = !state.portfolioBuilderExpanded;
        if ($("portfolio-builder-drawer")) $("portfolio-builder-drawer").hidden = !state.portfolioBuilderExpanded;
        const lbl = $("btn-toggle-port-builder")?.querySelector("span");
        if (lbl) {
          lbl.textContent = state.portfolioBuilderExpanded
            ? "Hide Presets & Guide"
            : "Presets & Method Guide";
        }
      });

      $("btn-portfolio-pick-catalog-top")?.addEventListener("click", () => openCommandModal("portfolio"));

      $("sel-port-mode")?.addEventListener("change", async (e) => {
        state.portfolioMode = e.target.value;
        renderCustomWeightInputs();
        syncSummaryBar();
        await runSolver();
      });

      $("sel-port-cadence")?.addEventListener("change", async (e) => {
        state.portfolioCadence = e.target.value;
        syncSummaryBar();
        await runSolver();
      });

      $("sel-port-limit")?.addEventListener("change", async (e) => {
        state.limit = Number(e.target.value) || 2520;
        syncSummaryBar();
        await runSolver();
      });
      $("input-rebal-capital")?.addEventListener("input", () => {
        if (state.portfolioReport) renderRebalanceSheet(state.portfolioReport);
      });

      outlet.querySelectorAll("th.sortable-col[data-atcol]").forEach((th) => {
        th.addEventListener("click", () => {
          const col = th.dataset.atcol;
          if (attrSortCol === col) attrSortDir = attrSortDir === "desc" ? "asc" : "desc";
          else {
            attrSortCol = col;
            attrSortDir = col === "annualized_volatility_pct" ? "asc" : "desc";
          }
          if (state.portfolioReport) renderAttributionTable(state.portfolioReport);
        });
      });

      renderPresets();
      renderBasketTags();
      renderCustomWeightInputs();

      $("btn-port-equalize-custom")?.addEventListener("click", async () => {
        const eq = state.portfolioSymbols.length > 0 ? Number((100 / state.portfolioSymbols.length).toFixed(1)) : 0;
        const next = {};
        for (const s of state.portfolioSymbols) next[s] = eq;
        state.portfolioCustomWeights = next;
        saveJsonStorage("oxide_custom_weights_v1", next);
        renderCustomWeightInputs();
        await runSolver();
      });

      $("btn-port-apply-custom")?.addEventListener("click", async () => {
        const next = {};
        document.querySelectorAll("input[data-cw-sym]").forEach((inp) => {
          next[inp.dataset.cwSym] = Math.max(0, Number(inp.value) || 0);
        });
        state.portfolioCustomWeights = next;
        saveJsonStorage("oxide_custom_weights_v1", next);
        showToast("Applied custom target weights");
        await runSolver();
      });

      function renderStyleCheck() {
        const wrap = $("port-style-verdicts");
        if (!wrap) return;
        const verdicts = state.portfolioDisciplineVerdicts || [];
        if (!verdicts.length) return;
        const sorted = [...verdicts].sort((a, b) => Number(b.alignment_score || 0) - Number(a.alignment_score || 0));
        const best = sorted[0];
        const low = sorted[sorted.length - 1];
        if ($("port-style-summary") && best && low) {
          $("port-style-summary").textContent = `Strongest fit: ${best.title} (${best.alignment_score.toFixed(0)}/100) · Lowest fit: ${low.title} (${low.alignment_score.toFixed(0)}/100)`;
        }
        if ($("port-style-pill") && best) {
          $("port-style-pill").textContent = `${best.alignment_score.toFixed(0)}/100 Top Fit`;
        }
        wrap.innerHTML = sorted
          .map((v) => {
            const bCls = v.alignment_score >= 75 ? "badge-pass" : v.alignment_score >= 55 ? "badge-warn" : "badge-fail";
            return `
              <div class="pc-verdict-card">
                <div class="pc-head">
                  <strong>${escapeHtml(v.title)}</strong>
                  <span class="badge ${bCls}">${v.alignment_score.toFixed(0)} · ${escapeHtml(v.verdict)}</span>
                </div>
                <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(v.category)}</div>
                <div class="pc-feedback">${escapeHtml(v.feedback)}</div>
              </div>`;
          })
          .join("");
      }

      async function runStyleCheck(scrollToCard = false) {
        const det = $("port-style-check-details");
        if (det) det.open = true;
        if ($("port-style-pill")) $("port-style-pill").textContent = "Scoring...";
        try {
          await executePortfolioDisciplines();
          renderStyleCheck();
          if (scrollToCard) {
            det?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            showToast("Updated Portfolio Style & Factor Check for active basket");
          }
        } catch (err) {
          if ($("port-style-pill")) $("port-style-pill").textContent = "Retry";
          showToast(`Style check error: ${err?.message || err}`);
        }
      }

      $("btn-run-portfolio").addEventListener("click", () => runSolver(true));
      $("btn-save-portfolio-cloud").addEventListener("click", async () => {
        const btn = $("btn-save-portfolio-cloud");
        const lbl = btn?.querySelector("span");
        if (btn) btn.disabled = true;
        if (lbl) lbl.textContent = "Saving...";
        let ok = false;
        try {
          ok = Boolean(await savePortfolioSnapshot());
        } catch (err) {
          showToast(`Save error: ${err?.message || err}`, { tone: "error" });
        } finally {
          if (btn) btn.disabled = false;
          if (lbl) lbl.textContent = ok ? "Saved" : "Save Portfolio";
          if (ok) {
            setTimeout(() => {
              if (lbl) lbl.textContent = "Save Portfolio";
            }, 1800);
          }
        }
      });
      $("btn-port-audit-masters").addEventListener("click", async () => {
        switchSubtab("optimizer");
        await runStyleCheck(true);
      });
      $("port-style-check-details")?.addEventListener("toggle", (e) => {
        if (e.currentTarget.open && !(state.portfolioDisciplineVerdicts?.length)) {
          runStyleCheck(false);
        } else if (e.currentTarget.open) {
          renderStyleCheck();
        }
      });
      $("btn-portfolio-pick-catalog").addEventListener("click", () => openCommandModal("portfolio"));

      const handleManualAddFrom = (inputId) => {
        const el = $(inputId);
        const val = (el?.value || "").trim().toUpperCase();
        if (!val) {
          showToast("Enter a ticker symbol first (e.g. NVDA, SPY, BTC-USD)", { tone: "warn" });
          el?.focus();
          return;
        }
        if (el) el.value = "";
        const res = addSymbolToPortfolio(val);
        if (res.status === "duplicate") showToast(`${val} is already in the portfolio basket`, { tone: "info" });
        else if (res.status === "evicted") showToast(`Added ${val} to Portfolio Studio (replaced ${res.evicted})`, { tone: "success" });
        else if (res.status === "added") showToast(`Added ${val} to Portfolio Studio`, { tone: "success" });
      };
      $("btn-portfolio-add-sym")?.addEventListener("click", () => handleManualAddFrom("input-portfolio-add"));
      $("input-portfolio-add")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") handleManualAddFrom("input-portfolio-add");
      });
      $("btn-portfolio-add-inline")?.addEventListener("click", () => handleManualAddFrom("input-portfolio-add-inline"));
      $("input-portfolio-add-inline")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") handleManualAddFrom("input-portfolio-add-inline");
      });

      outlet.querySelectorAll("#portfolio-mode-cards .alloc-card").forEach((card) => {
        card.addEventListener("click", async () => {
          state.portfolioMode = card.dataset.alloc;
          outlet.querySelectorAll("#portfolio-mode-cards .alloc-card").forEach((c) => c.classList.toggle("active", c === card));
          renderCustomWeightInputs();
          syncSummaryBar();
          await runSolver();
        });
      });

      outlet.querySelectorAll("#portfolio-cadence-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", async () => {
          state.portfolioCadence = btn.dataset.cadence;
          outlet.querySelectorAll("#portfolio-cadence-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
          syncSummaryBar();
          await runSolver();
        });
      });

      outlet.querySelectorAll("#portfolio-depth-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", async () => {
          state.limit = Number(btn.dataset.plimit) || 2520;
          outlet.querySelectorAll("#portfolio-depth-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
          syncSummaryBar();
          await runSolver();
        });
      });

      // Holdings Tab Events
      $("form-add-lot")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sym = ($("lot-sym")?.value || "").trim().toUpperCase();
        const side = $("lot-side")?.value || "buy";
        const shares = Number($("lot-shares")?.value);
        const cost = Number($("lot-cost")?.value);
        const tradeDate = $("lot-date")?.value || new Date().toISOString().slice(0, 10);
        if (!sym || !(shares > 0) || !(cost >= 0)) return;
        await persistPortfolioLot({ symbol: sym, side, shares, cost_basis_per_share: cost, trade_date: tradeDate });
        $("lot-sym").value = "";
        $("lot-shares").value = "";
        $("lot-cost").value = "";
        showToast(`Saved ${side.toUpperCase()} lot: ${shares} ${sym} @ ${fmtPrice(cost)}`);
        await refreshHoldingsView();
      });

      $("input-lots-csv")?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const lines = (await file.text()).trim().split(/\r?\n/).slice(1);
          let imported = 0;
          for (const line of lines) {
            const [rawSym, rawSh, rawCost, rawDate, rawSide] = line.split(",").map((x) => (x || "").trim());
            const sym = rawSym.toUpperCase();
            const sh = Number(rawSh);
            const cost = Number(rawCost);
            if (!sym || !(sh > 0) || !Number.isFinite(cost)) continue;
            await persistPortfolioLot({
              symbol: sym,
              side: rawSide && ["buy", "sell", "drip"].includes(rawSide.toLowerCase()) ? rawSide.toLowerCase() : "buy",
              shares: sh,
              cost_basis_per_share: cost,
              trade_date: /^\d{4}-\d{2}-\d{2}$/.test(rawDate || "") ? rawDate : new Date().toISOString().slice(0, 10),
            });
            imported++;
          }
          showToast(`Imported ${imported} tax lot${imported === 1 ? "" : "s"} from CSV`);
          await refreshHoldingsView();
        } catch (err) {
          showToast(`CSV import error: ${err?.message || err}`);
        } finally {
          e.target.value = "";
        }
      });

      $("btn-send-lots-to-opt")?.addEventListener("click", async () => {
        const agg = aggregateHoldingsFromLots(state.portfolioLots);
        if (agg.positions.length < 2) {
          showToast("Add at least 2 distinct holdings to send your real weights to the Optimizer");
          return;
        }
        const top = agg.positions.slice(0, 10);
        setPortfolioSymbols(top.map((p) => p.symbol));
        state.portfolioMode = "custom_weights";
        const cw = {};
        for (const p of top) cw[p.symbol] = Number(p.weightPct.toFixed(1));
        state.portfolioCustomWeights = cw;
        saveJsonStorage("oxide_custom_weights_v1", cw);
        if ($("input-rebal-capital")) $("input-rebal-capital").value = String(Math.round(agg.totalMarketVal));
        renderPresets();
        renderBasketTags();
        renderCustomWeightInputs();
        switchSubtab("optimizer");
        await runSolver();
        showToast("Loaded your real holding weights into Markowitz & Crisis Replay Studio");
      });

      // DRIP Lab Sliders
      for (const id of ["in-drip-init", "in-drip-dca", "in-drip-yield", "in-drip-divg", "in-drip-pxg", "in-drip-yrs", "in-drip-tax"]) {
        $(id)?.addEventListener("input", () => recomputeDrip());
      }

      healthCtrl = bindPortfolioHealthEvents(navigateTo);
      if (wheelUnlocked()) {
        wheelCtrl = bindWheelLabEvents();
      }

      async function rerenderLocalizedSubpanels() {
        const healthPane = outlet.querySelector('[data-ptab-pane="health"]');
        if (healthPane) {
          healthPane.innerHTML = renderPortfolioHealthShell();
          healthCtrl = bindPortfolioHealthEvents(navigateTo);
          if (activeTab() === "health") {
            await healthCtrl.refreshHealthPanel(false);
          }
        }
        const wheelPane = outlet.querySelector('[data-ptab-pane="wheel"]');
        if (wheelPane && wheelUnlocked()) {
          wheelPane.innerHTML = renderWheelLabShell();
          wheelCtrl = bindWheelLabEvents();
          if (activeTab() === "wheel") {
            wheelCtrl.refreshWheelPanel();
          }
        }
      }

      function syncWheelSubtabVisibility() {
        const subtabs = $("port-subtabs");
        const existingBtn = subtabs?.querySelector('.subtab-btn[data-ptab="wheel"]');
        const existingPane = outlet.querySelector('[data-ptab-pane="wheel"]');
        const unlocked = wheelUnlocked();
        if (unlocked && !existingBtn && subtabs) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "subtab-btn";
          btn.dataset.ptab = "wheel";
          btn.textContent = "Wheel Income & Risk-Reward";
          btn.addEventListener("click", () => switchSubtab("wheel"));
          subtabs.appendChild(btn);
          if (!existingPane) {
            const pane = document.createElement("div");
            pane.dataset.ptabPane = "wheel";
            pane.style.display = "none";
            pane.style.flexDirection = "column";
            pane.style.gap = "14px";
            pane.innerHTML = renderWheelLabShell();
            outlet.querySelector(".route-view")?.appendChild(pane);
            wheelCtrl = bindWheelLabEvents();
          }
        } else if (!unlocked && (existingBtn || existingPane)) {
          existingBtn?.remove();
          existingPane?.remove();
          wheelCtrl = null;
          if (state.portfolioActiveSubtab === "wheel") {
            switchSubtab("health");
          }
        }
      }

      unsubStore = subscribeStore(async (topic) => {
        if (topic === "entitlement" || topic === "wheel_optin" || topic === "auth") {
          syncWheelSubtabVisibility();
        }
        if (topic === "portfolio_symbols") {
          renderPresets();
          renderBasketTags();
          renderCustomWeightInputs();
          syncSummaryBar();
          await runSolver();
        }
        if (topic === "portfolio_lots" && activeTab() === "holdings") {
          await refreshHoldingsView();
        }
        if ((topic === "portfolio_lots" || topic === "synced_trades") && activeTab() === "health") {
          await healthCtrl?.refreshHealthPanel(false);
        }
        if (topic === "option_contracts" && activeTab() === "wheel" && wheelUnlocked()) {
          wheelCtrl?.refreshWheelPanel();
        }
        if (topic === "lang") {
          await rerenderLocalizedSubpanels();
        }
        if (topic === "portfolio_disciplines" && $("port-style-check-details")?.open) {
          renderStyleCheck();
        }
        if (topic === "theme" && chart) {
          chart.applyOptions(tvThemeOptions(true));
          if (state.portfolioReport) renderReport(state.portfolioReport);
        }
      });

      if (activeTab() === "holdings") {
        await refreshHoldingsView();
      } else if (activeTab() === "income") {
        syncDripFromHoldings();
        await recomputeDrip();
      } else if (activeTab() === "health") {
        await healthCtrl?.refreshHealthPanel(false);
      } else if (activeTab() === "wheel" && wheelUnlocked()) {
        wheelCtrl?.refreshWheelPanel();
      }

      if (state.portfolioReport) {
        renderReport(state.portfolioReport);
      } else {
        await runSolver();
      }
      requestAnimationFrame(onResize);
    },

    unmount() {
      aiBriefCtrl?.destroy();
      if (detachPinch) detachPinch();
      if (unsubStore) unsubStore();
      if (onResize) window.removeEventListener("resize", onResize);
      if (chart) {
        chart.remove();
        chart = null;
      }
    },
  };
}
