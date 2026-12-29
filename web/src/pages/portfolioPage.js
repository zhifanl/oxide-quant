import { attachTwoFingerPinchZoom } from "../charts/gestures.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { openCommandModal } from "../components/commandModal.js";
import { addSymbolToPortfolio } from "../components/shell.js";
import { savePortfolioSnapshot } from "../services/cloudSync.js";
import { executePortfolio, executePortfolioDisciplines } from "../services/engine.js";
import { getInstrumentMeta } from "../services/liveIntel.js";
import { state, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtUsd,
  negAlpha,
  negHex,
  posAlpha,
  posHex,
} from "../utils/format.js";

const ALLOC_CARDS = [
  [
    "max_sharpe",
    "Markowitz Max-Sharpe (Tangency)",
    "Solves regularized covariance matrix on 70% training history for maximum risk-adjusted excess return",
  ],
  [
    "min_variance",
    "Global Minimum-Variance",
    "Minimizes total portfolio variance w'Sw on the bounded long-only simplex",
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
                <h2 class="card-title">Constituent Weight &amp; Return Attribution</h2>
                <span class="card-subtitle">Solved target weight, standalone Sharpe, and return contribution by security</span>
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Security &amp; Universe</th>
                    <th class="num-col">Weight</th>
                    <th class="num-col">Sleeve Ret</th>
                    <th class="num-col">Ann. Vol</th>
                    <th class="num-col">Sharpe</th>
                    <th class="num-col">Contrib</th>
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
        return `
          <tr>
            <td class="mono-val" style="font-weight:600">${escapeHtml(a.symbol)}</td>
            <td>
              <div>${escapeHtml(a.name)}</div>
              <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(a.sector_label)}</div>
            </td>
            <td class="num-col" style="font-weight:600">${a.weight_pct.toFixed(1)}%</td>
            <td class="num-col ${retCls}">${fmtPct(a.asset_return_pct)}</td>
            <td class="num-col">${a.annualized_volatility_pct.toFixed(1)}%</td>
            <td class="num-col">${a.standalone_sharpe.toFixed(2)}</td>
            <td class="num-col ${cCls}" style="font-weight:600">${fmtPct(a.return_contribution_pct)}</td>
          </tr>`;
      })
      .join("");

    renderCorrelation(rep);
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
      };
      window.addEventListener("resize", onResize);

      renderPresets();
      renderBasketTags();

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

      unsubStore = subscribeStore(async (topic) => {
        if (topic === "portfolio_symbols") {
          renderPresets();
          renderBasketTags();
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
