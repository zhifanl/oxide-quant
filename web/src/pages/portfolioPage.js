import { attachTwoFingerPinchZoom } from "../charts/gestures.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { mountAiBriefCard } from "../components/aiBriefCard.js";
import { openCommandModal } from "../components/commandModal.js";
import { addSymbolToPortfolio } from "../components/shell.js";
import { savePortfolioSnapshot } from "../services/cloudSync.js";
import { executePortfolio, executePortfolioDisciplines } from "../services/engine.js";
import { getInstrumentMeta } from "../services/liveIntel.js";
import { saveJsonStorage, state, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtUsd,
  negAlpha,
  negHex,
  posAlpha,
  posHex,
  showToast,
} from "../utils/format.js";

const ALLOC_CARDS = [
  [
    "max_sharpe",
    "Markowitz Max-Sharpe (Tangency)",
    "Solves Ledoit-Wolf shrunk covariance on 70% training history for maximum excess Sharpe",
  ],
  [
    "min_variance",
    "Global Minimum-Variance",
    "Minimizes total portfolio variance w'Sw on the bounded long-only simplex",
  ],
  [
    "hierarchical_risk_parity",
    "Hierarchical Risk Parity (HRP)",
    "López de Prado tree-clustered quasi-diagonalization & recursive bisection — zero matrix inversion",
  ],
  [
    "inverse_volatility",
    "Inverse-Volatility Risk Parity",
    "Weights each sleeve inversely to annualized volatility to equalize risk contribution",
  ],
  [
    "inverse_cvar",
    "Tail-Risk 95% CVaR Parity",
    "Weights sleeves inversely to empirical 95% Expected Shortfall on 70% training history",
  ],
  [
    "momentum_tilted",
    "Momentum-Tilted Risk Parity",
    "Overweights trailing 60-day relative strength leaders scaled by inverse volatility",
  ],
  [
    "equal_weight",
    "Equal-Weight Rebalanced (1/N)",
    "Uniform target weight across every selected constituent",
  ],
  [
    "custom_weights",
    "Custom Target Weights",
    "Specify your own target allocation % per security (auto-normalized to 100%) with scheduled rebalancing",
  ],
  [
    "strategy_overlay",
    "Active Strategy Sleeve Overlay",
    "Executes the active Rust quant model independently on every constituent sleeve",
  ],
];

export function createPageController({ navigateTo, setExperienceMode }) {
  let chart = null;
  let eqSeries = null;
  let benchSeries = null;
  let ddSeries = null;
  let detachPinch = null;
  let unsubStore = null;
  let onResize = null;
  let aiBriefCtrl = null;

  function template() {
    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">ADVANCED &amp; QUANT / PORTFOLIO STUDIO</div>
            <h2>Multi-Asset Portfolio &amp; Markowitz Efficient Frontier Studio</h2>
            <p>Optimize cross-asset allocations across <strong>any live SEC-listed equities, open-end mutual funds, ETFs, digital assets, or live SEC 13F institutional sleeves</strong> using <strong>Markowitz Max-Sharpe, Global Minimum-Variance, and Risk-Parity</strong> solvers.</p>
          </div>
          <div class="hero-actions">
            <button type="button" class="btn-outline" id="btn-port-audit-masters">
              <svg class="icon-14"><use href="#ic-award"></use></svg>
              <span>Factor Audit</span>
            </button>
            <button type="button" class="btn-tonal" id="btn-save-portfolio-cloud">
              <svg class="icon-15"><use href="#ic-save"></use></svg>
              <span>Save Portfolio</span>
            </button>
            <button type="button" class="btn-primary" id="btn-run-portfolio">
              <svg class="icon-15"><use href="#ic-pie"></use></svg>
              <span>Run Portfolio Solver</span>
            </button>
          </div>
        </div>

        <div class="surface-card">
          <div class="portfolio-config-grid">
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
                <button type="button" class="btn-outline" id="btn-portfolio-pick-catalog">Search Live Universe</button>
              </div>

              <div class="mt-12" id="portfolio-custom-weights-box" ${
                state.portfolioMode === "custom_weights" ? "" : "hidden"
              } style="padding:11px 12px;border-radius:var(--radius-sm);background:var(--bg-elevated);border:1px solid var(--border-subtle);">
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
                        `<button type="button" class="seg-item ${
                          state.portfolioCadence === val ? "active" : ""
                        }" data-cadence="${val}">${label}</button>`
                    )
                    .join("")}
                </div>
              </div>

              <div class="mt-12">
                <span class="field-label">Historical Sample Horizon</span>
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
                  <button type="button" class="alloc-card ${
                    state.portfolioMode === key ? "active" : ""
                  }" data-alloc="${key}">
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
          <div class="card-header" style="flex-wrap:wrap;gap:8px;">
            <div>
              <h2 class="card-title">Weighted Portfolio Fundamentals &amp; Effective Diversification</h2>
              <span class="card-subtitle">Harmonic valuation average, observed fundamental coverage &amp; Herfindahl effective constituents (1 / HHI)</span>
            </div>
            <span class="pill-tag mono-val" id="port-fund-cov-pill">Evaluating...</span>
          </div>
          <div class="kpi-grid" id="port-fundamentals-strip" style="padding:12px 15px;"></div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Portfolio Cumulative Equity vs. Equal-Weight Buy &amp; Hold &amp; Drawdown</h2>
              <div class="legend-strip">
                <span class="leg-chip"><i class="dot dot-primary"></i>Allocated Portfolio Equity</span>
                <span class="leg-chip"><i class="dot dot-muted"></i>1/N Buy &amp; Hold Benchmark</span>
                <span class="leg-chip"><i class="dot dot-neg"></i>Portfolio Underwater Drawdown %</span>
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
                <span class="card-subtitle">14-point long-only shrunk covariance frontier vs. Min-Variance, Tangency Max-Sharpe, HRP &amp; Active Portfolio</span>
              </div>
            </div>
            <div class="canvas-wrap" style="height:265px;">
              <canvas id="canvas-frontier"></canvas>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Crisis &amp; Correlation Contagion Stress-Test Scenarios</h2>
                <span class="card-subtitle">Empirical portfolio shock simulation across beta drawdown, 0.85 correlation contagion &amp; 2x volatility</span>
              </div>
            </div>
            <div style="padding:12px 15px;display:flex;flex-direction:column;gap:10px;" id="port-stress-list"></div>
          </div>
        </div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Constituent Capital Weight vs. Marginal Risk Contribution (MCTR)</h2>
                <span class="card-subtitle">Blue bar = Capital Weight % · Amber bar = Share of Total Portfolio Volatility %</span>
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Security &amp; Universe</th>
                    <th class="num-col">Cap Wt vs Risk %</th>
                    <th class="num-col">Sleeve Ret</th>
                    <th class="num-col">Ann. Vol</th>
                    <th class="num-col">Sharpe</th>
                    <th class="num-col">Ret Contrib</th>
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
      </section>
    `;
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
      presets.push({
        label: "Live Core ETFs & Funds",
        syms: state.liveUniverse.default_portfolio.slice(0, 6),
      });
    }
    if (techSemis.length >= 3) {
      presets.push({ label: "Live Tech & Semi Leaders", syms: techSemis.slice(0, 6) });
    } else if (equities.length >= 4) {
      presets.push({ label: "Live Top SEC Equities", syms: equities.slice(0, 6) });
    }
    if (healthFin.length >= 3) {
      presets.push({ label: "Live Healthcare & Financials", syms: healthFin.slice(0, 6) });
    }
    if (bondCmds.length >= 2 && etfs.length >= 2) {
      presets.push({
        label: "Live All-Weather (Equity + Bond/Gold)",
        syms: [...etfs.slice(0, 3), ...bondCmds.slice(0, 3)].slice(0, 6),
      });
    }
    if (funds.length >= 2) {
      presets.push({
        label: "Live Open-End Mutual Funds",
        syms: [...funds.slice(0, 4), ...etfs.slice(0, 2)].slice(0, 6),
      });
    }
    if (etfs.length >= 2 && cryptos.length >= 1) {
      presets.push({
        label: "Live Multi-Asset + Crypto",
        syms: [...etfs.slice(0, 2), ...bondCmds.slice(0, 1), ...equities.slice(0, 2), ...cryptos.slice(0, 2)].slice(0, 7),
      });
    }
    if (state.active13fReport?.holdings?.length >= 2) {
      const hSyms = state.active13fReport.holdings
        .map((h) => h.symbol)
        .filter((s) => /^[A-Z.\-]{1,6}$/.test(s))
        .slice(0, 6);
      if (hSyms.length >= 2) {
        presets.push({
          label: `Live 13F: ${state.active13fReport.institution_name.slice(0, 24)}`,
          syms: hSyms,
        });
      }
    }

    const curKey = state.portfolioSymbols.join(",");
    wrap.innerHTML = "";
    for (const p of presets) {
      const key = p.syms.join(",");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `preset-chip ${curKey === key ? "active" : ""}`;
      btn.textContent = p.label;
      btn.title = p.syms.join(", ");
      btn.addEventListener("click", async () => {
        state.portfolioSymbols = [...p.syms];
        renderPresets();
        renderBasketTags();
        await runSolver();
      });
      wrap.appendChild(btn);
    }
  }

  function renderBasketTags() {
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
        <button type="button" class="basket-remove" title="Remove ${escapeHtml(sym)}">
          <svg class="icon-13"><use href="#ic-close"></use></svg>
        </button>
      `;
      tag.querySelector(".basket-remove").addEventListener("click", async () => {
        if (state.portfolioSymbols.length <= 2) return;
        state.portfolioSymbols = state.portfolioSymbols.filter((s) => s !== sym);
        renderPresets();
        renderBasketTags();
        await runSolver();
      });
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
            <input type="number" class="text-input mono-val" data-cw-sym="${escapeHtml(
              s
            )}" value="${val}" min="0" max="100" step="1" style="padding:5px 8px;font-size:12px;" />
          </div>`;
      })
      .join("");

    const updateSumPill = () => {
      let sum = 0;
      grid.querySelectorAll("input[data-cw-sym]").forEach((inp) => {
        sum += Math.max(0, Number(inp.value) || 0);
      });
      if ($("port-custom-sum-pill")) {
        $("port-custom-sum-pill").textContent = `Raw Sum: ${sum.toFixed(1)}% -> Normalized 100%`;
      }
    };
    grid.querySelectorAll("input[data-cw-sym]").forEach((inp) => {
      inp.addEventListener("input", updateSumPill);
    });
    updateSumPill();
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
      const x = xAt(xVal);
      ctx.fillText(`${xVal.toFixed(0)}%`, x - 11, h - 10);
    }

    const curvePts = pts
      .filter((p) => !p.is_special || p.id.startsWith("ef_"))
      .sort((a, b) => a.expected_return_pct - b.expected_return_pct);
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
      if (id === "active") return posHex();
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
      const rad = p.id === "active" ? 6.5 : p.is_special ? 5.0 : 3.0;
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
        const shortLbl =
          p.id === "active"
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
        tip.innerHTML = `
          <div style="font-weight:700">${escapeHtml(pt.label)}</div>
          <div>Ann. Return: <strong>${fmtPct(pt.expected_return_pct)}</strong> · Vol: <strong>${pt.annualized_volatility_pct.toFixed(2)}%</strong></div>
          <div>Sharpe Ratio: <strong>${pt.sharpe_ratio.toFixed(2)}</strong></div>
        `;
        const leftPx = Math.min(r.width - tip.offsetWidth - 8, Math.max(8, best.px + 12));
        tip.style.left = `${leftPx}px`;
        tip.style.top = `${Math.max(8, Math.min(r.height - 64, best.py - 28))}px`;
      });
      canvas.addEventListener("mouseleave", () => {
        const st = canvas._efState;
        if (tip) tip.hidden = true;
        if (st) drawEfficientFrontierCanvas(st.rep, null);
      });
    }
  }

  function renderCorrelation(rep) {
    const wrap = $("portfolio-corr-wrap");
    const syms = rep?.symbols;
    const mat = rep?.correlation_matrix;
    if (!wrap || !syms?.length || !mat) return;

    let html = `<table class="corr-table"><thead><tr><th></th>${syms
      .map((s) => `<th>${escapeHtml(s)}</th>`)
      .join("")}</tr></thead><tbody>`;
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
    const m = rep.metrics;
    const retEl = $("port-kpi-ret");
    retEl.textContent = fmtPct(m.total_return_pct);
    retEl.className = `kpi-value ${m.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("port-kpi-eq").textContent = `Final Equity: ${fmtUsd(m.final_equity, 0)} (1/N B&H: ${fmtPct(
      m.benchmark_return_pct
    )})`;
    $("port-kpi-sharpe").textContent = m.sharpe_ratio.toFixed(2);
    $("port-kpi-sortino").textContent = `Sortino: ${m.sortino_ratio.toFixed(2)} | Calmar: ${m.calmar_ratio.toFixed(
      2
    )}`;
    $("port-kpi-vol").textContent = `${m.annualized_volatility_pct.toFixed(2)}%`;
    $("port-kpi-wvol").textContent = `Standalone Weighted Vol: ${rep.weighted_avg_asset_vol_pct.toFixed(2)}%`;
    $("port-kpi-div").textContent = `-${rep.diversification_benefit_pct.toFixed(1)}% Vol`;
    $("port-kpi-dd").textContent = `-${Math.abs(m.max_drawdown_pct).toFixed(2)}%`;
    $("port-kpi-cvar").textContent = `95% Tail CVaR: -${Math.abs(m.cvar_95_pct).toFixed(2)}%`;
    $("port-kpi-bars").textContent = `${rep.total_rebalances ?? 0} Rebalances (${rep.aligned_bars}D)`;
    $("port-kpi-cagr").textContent = `Turnover Cost: ${fmtUsd(
      rep.turnover_fees_usd ?? m.total_fees_usd,
      2
    )} | CAGR: ${fmtPct(m.cagr_pct)}`;

    if (chart) {
      eqSeries.applyOptions({
        lineColor: posHex(),
        topColor: posAlpha(0.24),
        bottomColor: posAlpha(0.01),
      });
      ddSeries.applyOptions({
        lineColor: negHex(),
        topColor: negAlpha(0.04),
        bottomColor: negAlpha(0.3),
      });
      eqSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity })));
      benchSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity })));
      ddSeries.setData(rep.equity_curve.map((e) => ({ time: e.timestamp, value: -e.drawdown_pct })));
      chart.timeScale().fitContent();
    }

    $("portfolio-attr-tbody").innerHTML = (rep.attributions || [])
      .map((a) => {
        const retCls = a.asset_return_pct >= 0 ? "positive" : "negative";
        const cCls = a.return_contribution_pct >= 0 ? "positive" : "negative";
        const rPct = Number(a.risk_contribution_pct ?? a.weight_pct);
        const riskHeavy = rPct > a.weight_pct + 8;
        return `
          <tr>
            <td class="mono-val" style="font-weight:600">${escapeHtml(a.symbol)}</td>
            <td>
              <div>${escapeHtml(a.name)}</div>
              <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(a.sector_label)}</div>
            </td>
            <td class="num-col">
              <div class="dual-weight-wrap">
                <div class="mono-val" style="display:flex;justify-content:space-between;font-size:11px;">
                  <span style="font-weight:600">${a.weight_pct.toFixed(1)}%</span>
                  <span style="color:${riskHeavy ? "var(--warn-color)" : "var(--text-secondary)"}" title="Marginal Share of Total Portfolio Volatility">Risk ${rPct.toFixed(1)}%</span>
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

    const pf = rep.portfolio_fundamentals || {};
    if ($("port-fund-cov-pill")) {
      $("port-fund-cov-pill").textContent = `Fundamental Coverage: ${(
        pf.fundamental_coverage_pct ?? 0
      ).toFixed(0)}% · Effective N: ${(pf.effective_constituents ?? rep.symbols.length).toFixed(2)}`;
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
        .map(
          ([lbl, val, sub]) =>
            `<div class="kpi-card"><div class="kpi-label">${escapeHtml(lbl)}</div><div class="kpi-value">${escapeHtml(val)}</div><div class="kpi-sub">${escapeHtml(sub)}</div></div>`
        )
        .join("");
    }

    if ($("port-stress-list")) {
      const initCap = Number(state.risk.initial_capital) || 10000;
      $("port-stress-list").innerHTML = (rep.stress_scenarios || [])
        .map((sc) => {
          const usdShock = (initCap * sc.estimated_return_shock_pct) / 100;
          return `
            <div class="pc-verdict-card">
              <div class="pc-head" style="flex-wrap:wrap;gap:6px;">
                <strong>${escapeHtml(sc.name)}</strong>
                <span class="badge badge-warn mono-val">${fmtPct(sc.estimated_return_shock_pct)} (${fmtUsd(usdShock, 0)})</span>
              </div>
              <div class="pc-feedback" style="margin-top:4px;">${escapeHtml(sc.description)}</div>
              <div class="mono-val" style="font-size:11px;color:var(--text-muted);margin-top:4px;">
                Stressed Ann. Vol: ${sc.stressed_volatility_pct.toFixed(1)}% · Est. Tail Drawdown: -${Math.abs(sc.estimated_max_drawdown_pct).toFixed(1)}%
              </div>
            </div>`;
        })
        .join("");
    }

    drawEfficientFrontierCanvas(rep);
    renderCorrelation(rep);
    aiBriefCtrl?.refresh();
  }

  async function runSolver() {
    if (state.portfolioSymbols.length < 2) return;
    const btn = $("btn-run-portfolio");
    if (btn) btn.disabled = true;
    try {
      const rep = await executePortfolio();
      renderReport(rep);
    } catch (err) {
      if ($("port-kpi-ret")) $("port-kpi-ret").textContent = "Error";
      if ($("port-kpi-eq")) $("port-kpi-eq").textContent = String(err.message || err);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      aiBriefCtrl = mountAiBriefCard($("port-ai-brief-slot"), {
        scope: "portfolio",
        title: "Portfolio Risk Budget, MCTR & Stress-Scenario Co-Analyst",
        subtitle:
          "Audits Capital Weight % vs. Marginal Risk Contribution %, Ledoit-Wolf correlation reduction, and crisis stress scenarios",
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
      eqSeries = chart.addSeries(
        LWC.AreaSeries,
        { lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01), lineWidth: 2 },
        0
      );
      benchSeries = chart.addSeries(
        LWC.LineSeries,
        { color: "#94a3b8", lineWidth: 1.5, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false },
        0
      );
      ddSeries = chart.addSeries(
        LWC.AreaSeries,
        {
          lineColor: negHex(),
          topColor: negAlpha(0.04),
          bottomColor: negAlpha(0.3),
          lineWidth: 1.5,
          invertFilledArea: true,
        },
        1
      );
      if (typeof chart.panes === "function") {
        const panes = chart.panes();
        panes[0]?.setStretchFactor?.(2.5);
        panes[1]?.setStretchFactor?.(1.0);
      }

      detachPinch = attachTwoFingerPinchZoom(
        chartEl,
        () => chart,
        () => state.portfolioReport?.equity_curve?.length || 0
      );

      onResize = () => {
        if (chart && chartEl.clientWidth > 0 && chartEl.clientHeight > 0) {
          chart.resize(chartEl.clientWidth, chartEl.clientHeight);
        }
        if (state.portfolioReport) {
          drawEfficientFrontierCanvas(state.portfolioReport);
        }
      };
      window.addEventListener("resize", onResize);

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

      $("btn-run-portfolio").addEventListener("click", runSolver);
      $("btn-save-portfolio-cloud").addEventListener("click", savePortfolioSnapshot);
      $("btn-port-audit-masters").addEventListener("click", async () => {
        await executePortfolioDisciplines();
        await setExperienceMode("advanced", { navigateIfHidden: false });
        await navigateTo("institutions");
      });
      $("btn-portfolio-pick-catalog").addEventListener("click", () => openCommandModal("portfolio"));

      const handleManualAdd = () => {
        const val = ($("input-portfolio-add")?.value || "").trim().toUpperCase();
        if (!val) return;
        $("input-portfolio-add").value = "";
        addSymbolToPortfolio(val);
      };
      $("btn-portfolio-add-sym").addEventListener("click", handleManualAdd);
      $("input-portfolio-add").addEventListener("keydown", (e) => {
        if (e.key === "Enter") handleManualAdd();
      });

      outlet.querySelectorAll("#portfolio-mode-cards .alloc-card").forEach((card) => {
        card.addEventListener("click", async () => {
          state.portfolioMode = card.dataset.alloc;
          outlet
            .querySelectorAll("#portfolio-mode-cards .alloc-card")
            .forEach((c) => c.classList.toggle("active", c === card));
          renderCustomWeightInputs();
          await runSolver();
        });
      });

      outlet.querySelectorAll("#portfolio-cadence-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", async () => {
          state.portfolioCadence = btn.dataset.cadence;
          outlet
            .querySelectorAll("#portfolio-cadence-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          await runSolver();
        });
      });

      outlet.querySelectorAll("#portfolio-depth-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", async () => {
          state.limit = Number(btn.dataset.plimit) || 2520;
          outlet
            .querySelectorAll("#portfolio-depth-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          await runSolver();
        });
      });

      unsubStore = subscribeStore(async (topic) => {
        if (topic === "portfolio_symbols") {
          renderPresets();
          renderBasketTags();
          renderCustomWeightInputs();
          await runSolver();
        }
        if (topic === "theme" && chart) {
          chart.applyOptions(tvThemeOptions(true));
          if (state.portfolioReport) renderReport(state.portfolioReport);
        }
      });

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
