import {
  drawMonteCarloCanvas,
  drawTradeDistributionCanvas,
  renderFrictionAndExpectancyHTML,
} from "../charts/canvases.js";
import { attachTwoFingerPinchZoom } from "../charts/gestures.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { openCommandModal } from "../components/commandModal.js";
import {
  executeArenaComparison,
  executeBacktest,
  executeOptimizer,
} from "../services/engine.js";
import { state, STRAT_COLORS, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtUsd,
  negAlpha,
  posAlpha,
  showToast,
} from "../utils/format.js";

export function createPageController({ navigateTo }) {
  let arenaChart = null;
  let arenaSeriesList = [];
  let detachPinch = null;
  let unsubStore = null;
  let onResize = null;

  function template() {
    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">PURE QUANT LAB / WALK-FORWARD &amp; ALPHA</div>
            <h2>Walk-Forward Optimizer, Friction Attribution &amp; 8-Strategy Matrix</h2>
            <p>Benchmark all eight causal signal models head-to-head on <strong id="research-active-sym">${escapeHtml(
              state.symbol || "—"
            )}</strong>, optimize a <strong>54-combination hyperparameter grid strictly on 70% In-Sample bars</strong>, inspect <strong>Gross-to-Net execution friction drag</strong>, and verify unseen <strong>30% Out-of-Sample generalization</strong>.</p>
          </div>
          <div class="hero-actions">
            <button type="button" class="btn-outline" id="btn-research-change-sym">
              <svg class="icon-14"><use href="#ic-search"></use></svg>
              <span>Change Security</span>
            </button>
            <button type="button" class="btn-primary" id="btn-refresh-arena">
              <svg class="icon-15"><use href="#ic-refresh"></use></svg>
              <span>Run 8-Model Matrix</span>
            </button>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="arena-chart-title">Comparative 8-Strategy Equity Curves</h2>
              <div class="legend-strip" id="arena-legend"></div>
            </div>
          </div>
          <div class="tv-chart-wrap medium-height">
            <div id="tv-arena-chart" class="tv-container"></div>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <h2 class="card-title">Risk-Adjusted Strategy Leaderboard (Ranked by Excess Sharpe)</h2>
          </div>
          <div class="table-scroll">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Strategy &amp; Category</th>
                  <th class="num-col">Net Return</th>
                  <th class="num-col">Alpha</th>
                  <th class="num-col">Sharpe</th>
                  <th class="num-col">Omega</th>
                  <th class="num-col">DSR %</th>
                  <th class="num-col">OOS Sharpe</th>
                  <th class="num-col">Max DD</th>
                  <th class="num-col">Win Rate</th>
                  <th class="num-col">Profit Factor</th>
                  <th class="num-col">Trades</th>
                  <th>Select</th>
                </tr>
              </thead>
              <tbody id="arena-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Gross-to-Net Execution Friction &amp; Capacity Attribution</h2>
                <span class="card-subtitle">Decomposes pre-friction alpha vs. brokerage fees, bid-ask spread, and Sqrt(Volume) impact</span>
              </div>
            </div>
            <div class="friction-panel-body" id="quant-friction-panel"></div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Empirical Trade Return Distribution &amp; Expectancy Profile</h2>
                <span class="card-subtitle">Closed round-trip return histogram (%), win/loss payoff asymmetry &amp; streak diagnostics</span>
              </div>
            </div>
            <div class="canvas-wrap compact-canvas">
              <canvas id="canvas-pnl-dist"></canvas>
            </div>
            <div class="expectancy-footer" id="quant-expectancy-strip"></div>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">54-Point Walk-Forward Grid Optimizer (70% Train &rarr; 30% Unseen OOS Test)</h2>
              <span class="card-subtitle">Trains strictly on In-Sample history to prevent look-ahead snooping, then evaluates top candidates on unseen Out-of-Sample bars</span>
            </div>
            <div class="chart-toolbar">
              <div class="seg-control compact" id="opt-objective-group">
                <button type="button" class="seg-item ${state.optimizerObjective === "sharpe_ratio" ? "active" : ""}" data-obj="sharpe_ratio">Sharpe</button>
                <button type="button" class="seg-item ${state.optimizerObjective === "sortino_ratio" ? "active" : ""}" data-obj="sortino_ratio">Sortino</button>
                <button type="button" class="seg-item ${state.optimizerObjective === "calmar_ratio" ? "active" : ""}" data-obj="calmar_ratio">Calmar</button>
                <button type="button" class="seg-item ${state.optimizerObjective === "omega_ratio" ? "active" : ""}" data-obj="omega_ratio">Omega</button>
                <button type="button" class="seg-item ${state.optimizerObjective === "deflated_sharpe" ? "active" : ""}" data-obj="deflated_sharpe">DSR</button>
              </div>
              <button type="button" class="btn-primary compact" id="btn-run-optimizer">
                <svg class="icon-14"><use href="#ic-sliders"></use></svg>
                <span>Run 54-Grid Optimizer</span>
              </button>
            </div>
          </div>

          <div class="table-scroll">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Parameters (Fast / Slow EMA / ATR Stop / RSI OS)</th>
                  <th class="num-col">IS Score</th>
                  <th class="num-col">IS Return</th>
                  <th class="num-col">IS Max DD</th>
                  <th class="num-col">Unseen OOS Return</th>
                  <th class="num-col">Unseen OOS Sharpe</th>
                  <th>OOS Generalization</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody id="optimizer-tbody">
                <tr><td colspan="9" class="empty-cell">Click "Run 54-Grid Optimizer" to search 54 parameter combinations on 70% In-Sample bars and validate on unseen 30% Out-of-Sample bars.</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">In-Sample (First 70%)</div><div class="kpi-value" id="wf-is-ret">—</div><div class="kpi-sub" id="wf-is-sub">Sharpe: — | DD: —</div></div>
          <div class="kpi-card"><div class="kpi-label">Out-of-Sample (Unseen 30%)</div><div class="kpi-value" id="wf-oos-ret">—</div><div class="kpi-sub" id="wf-oos-sub">Sharpe: — | DD: —</div></div>
          <div class="kpi-card"><div class="kpi-label">OOS Generalization</div><div class="kpi-value" id="wf-verdict-badge">EVALUATING</div><div class="kpi-sub" id="sens-verdict">Plateau: —</div></div>
          <div class="kpi-card"><div class="kpi-label">Parameter Plateau Score</div><div class="kpi-value" id="sens-score">—</div><div class="kpi-sub">3x3 Neighbor Perturbation</div></div>
          <div class="kpi-card"><div class="kpi-label">Monte Carlo Median (P50)</div><div class="kpi-value" id="mc-median">—</div><div class="kpi-sub" id="mc-prob">Probability of Profit: —</div></div>
          <div class="kpi-card"><div class="kpi-label">95% Tail Drawdown &amp; P5</div><div class="kpi-value negative" id="mc-tail-dd">—</div><div class="kpi-sub"><span id="mc-p5">—</span> | <span id="mc-p95">—</span></div></div>
        </div>

        <div class="info-callout" id="wf-summary-text">—</div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">250-Path Bootstrapped Monte Carlo Equity Envelope</h2>
                <div class="legend-strip">
                  <span class="leg-chip"><i class="dot dot-primary"></i>Median (P50)</span>
                  <span class="leg-chip"><i class="dot dot-accent"></i>Interquartile (P25–P75)</span>
                  <span class="leg-chip"><i class="dot dot-muted"></i>90% Confidence (P5–P95)</span>
                </div>
              </div>
            </div>
            <div class="canvas-wrap">
              <canvas id="canvas-mc"></canvas>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">3x3 Parameter Sensitivity Surface (Fast EMA x ATR Stop)</h2>
                <span class="card-subtitle">Verifies active parameters sit on a stable profitable plateau rather than an isolated spike</span>
              </div>
            </div>
            <div id="sensitivity-grid-wrap" class="sens-grid-wrap"></div>
          </div>
        </div>
      </section>
    `;
  }

  function renderArena(cmp) {
    if (!cmp || !arenaChart || !$("arena-tbody")) return;
    const LWC = getLwc();
    $("arena-chart-title").textContent = `8-Strategy Equity Matrix — ${cmp.symbol} (${cmp.instrument_name})`;
    for (const s of arenaSeriesList) arenaChart.removeSeries(s);
    arenaSeriesList = [];

    const legendItems = [];
    for (const entry of cmp.entries || []) {
      const color = STRAT_COLORS[entry.strategy_id] || "#7aa7f7";
      const series = arenaChart.addSeries(LWC.LineSeries, {
        color,
        lineWidth: 2,
        priceLineVisible: false,
      });
      series.setData(entry.equity_curve.map((p) => ({ time: p.timestamp, value: p.equity })));
      arenaSeriesList.push(series);
      legendItems.push(
        `<span class="leg-chip"><i class="dot" style="background:${color}"></i>${escapeHtml(
          entry.strategy_name
        )}</span>`
      );
    }
    $("arena-legend").innerHTML = legendItems.join("");
    arenaChart.timeScale().fitContent();

    const tbody = $("arena-tbody");
    tbody.innerHTML = "";
    (cmp.entries || []).forEach((e, idx) => {
      const m = e.metrics;
      const cls = m.total_return_pct >= 0 ? "positive" : "negative";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val">#${idx + 1}</td>
        <td>
          <div style="font-weight:600">${escapeHtml(e.strategy_name)}</div>
          <div style="font-size:11px;color:var(--text-muted)">${escapeHtml(e.category)}</div>
        </td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtPct(m.total_return_pct)}</td>
        <td class="num-col">${fmtPct(m.alpha_pct)}</td>
        <td class="num-col" style="font-weight:600">${m.sharpe_ratio.toFixed(2)}</td>
        <td class="num-col">${(m.omega_ratio ?? 1.0).toFixed(2)}x</td>
        <td class="num-col">${m.deflated_sharpe_pct.toFixed(0)}%</td>
        <td class="num-col">${e.oos_sharpe.toFixed(2)}</td>
        <td class="num-col negative">-${Math.abs(m.max_drawdown_pct).toFixed(2)}%</td>
        <td class="num-col">${m.win_rate_pct.toFixed(1)}%</td>
        <td class="num-col">${m.profit_factor.toFixed(2)}x</td>
        <td class="num-col">${m.total_trades}</td>
        <td><button type="button" class="btn-tonal xs">Open in Terminal</button></td>
      `;
      tr.querySelector("button").addEventListener("click", async () => {
        state.strategyId = e.strategy_id;
        state.backtestResult = null;
        await navigateTo("terminal", { symbol: state.symbol });
      });
      tbody.appendChild(tr);
    });
  }

  function renderBacktestDiagnostics(res) {
    if (!res || !$("wf-verdict-badge")) return;
    if ($("research-active-sym")) $("research-active-sym").textContent = res.symbol;
    const wf = res.walk_forward;
    const mc = res.monte_carlo;
    const sens = res.sensitivity;

    $("wf-verdict-badge").textContent = wf.verdict;
    $("wf-verdict-badge").className = `kpi-value ${
      wf.verdict === "ROBUST" || wf.verdict === "STABLE"
        ? "positive"
        : wf.verdict === "OVERFIT_WARNING"
        ? "negative"
        : ""
    }`;
    $("wf-is-ret").textContent = fmtPct(wf.in_sample_metrics.total_return_pct);
    $("wf-is-sub").textContent = `Sharpe: ${wf.in_sample_metrics.sharpe_ratio.toFixed(
      2
    )} | DD: -${wf.in_sample_metrics.max_drawdown_pct.toFixed(1)}%`;

    const oosEl = $("wf-oos-ret");
    oosEl.textContent = fmtPct(wf.out_of_sample_metrics.total_return_pct);
    oosEl.className = `kpi-value ${
      wf.out_of_sample_metrics.total_return_pct >= 0 ? "positive" : "negative"
    }`;
    $("wf-oos-sub").textContent = `Sharpe: ${wf.out_of_sample_metrics.sharpe_ratio.toFixed(
      2
    )} | DD: -${wf.out_of_sample_metrics.max_drawdown_pct.toFixed(1)}%`;

    $("sens-score").textContent = `${sens.profitable_neighbors_pct.toFixed(0)}% Profitable`;
    $("sens-verdict").textContent = `Plateau: ${sens.plateau_verdict}`;
    $("mc-median").textContent = fmtUsd(mc.median_final_equity, 0);
    $("mc-prob").textContent = `Prob. of Profit: ${mc.prob_profit_pct.toFixed(1)}%`;
    $("mc-p5").textContent = `P5: ${fmtUsd(mc.p5_final_equity, 0)}`;
    $("mc-p95").textContent = `P95: ${fmtUsd(mc.p95_final_equity, 0)}`;
    $("mc-tail-dd").textContent = `-${mc.p95_max_drawdown_pct.toFixed(2)}%`;
    $("wf-summary-text").textContent = wf.summary;

    if (sens?.cells && $("sensitivity-grid-wrap")) {
      $("sensitivity-grid-wrap").innerHTML = `<div class="sens-grid">${sens.cells
        .map((cell) => {
          const intensity = Math.min(0.32, Math.max(0.06, Math.abs(cell.total_return_pct) / 35));
          const bg = cell.total_return_pct >= 0 ? posAlpha(intensity) : negAlpha(intensity);
          const cls = cell.total_return_pct >= 0 ? "positive" : "negative";
          return `
            <div class="sens-cell" style="background:${bg}">
              <div class="sens-params">EMA ${cell.fast_ema_period} · ${cell.atr_stop_multiplier.toFixed(1)}x ATR</div>
              <div class="sens-ret ${cls}">${fmtPct(cell.total_return_pct)}</div>
              <div class="sens-sr">Sharpe ${cell.sharpe_ratio.toFixed(2)}</div>
            </div>`;
        })
        .join("")}</div>`;
    }

    const { frictionHtml, expectancyHtml } = renderFrictionAndExpectancyHTML(res);
    if ($("quant-friction-panel")) $("quant-friction-panel").innerHTML = frictionHtml;
    if ($("quant-expectancy-strip")) $("quant-expectancy-strip").innerHTML = expectancyHtml;
    drawTradeDistributionCanvas($("canvas-pnl-dist"), res.trades);
    drawMonteCarloCanvas($("canvas-mc"), mc);
  }

  function renderOptimizerCandidates(report) {
    const tbody = $("optimizer-tbody");
    if (!tbody) return;
    if (!report?.top_candidates?.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No parameter sets met minimum trade count on ${escapeHtml(
        state.symbol
      )}.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    for (const c of report.top_candidates) {
      const isCls = c.in_sample_return_pct >= 0 ? "positive" : "negative";
      const oosCls = c.out_of_sample_return_pct >= 0 ? "positive" : "negative";
      const badgeCls =
        c.robustness_verdict === "VALIDATED"
          ? "badge-pass"
          : c.robustness_verdict === "MODERATE"
          ? "badge-warn"
          : "badge-fail";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val">#${c.rank}</td>
        <td class="mono-val">Fast ${c.params.fast_ema_period} / Slow ${c.params.slow_ema_period} / Stop ${c.atr_stop_multiplier.toFixed(1)}x / RSI ${c.params.rsi_oversold.toFixed(0)}</td>
        <td class="num-col" style="font-weight:600">${c.objective_score.toFixed(2)}</td>
        <td class="num-col ${isCls}">${fmtPct(c.in_sample_return_pct)} (${c.in_sample_trades}T)</td>
        <td class="num-col negative">-${c.in_sample_max_dd_pct.toFixed(1)}%</td>
        <td class="num-col ${oosCls}" style="font-weight:600">${fmtPct(c.out_of_sample_return_pct)} (${c.out_of_sample_trades}T)</td>
        <td class="num-col">${c.out_of_sample_sharpe.toFixed(2)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(c.robustness_verdict)}</span></td>
        <td><button type="button" class="btn-tonal xs">Apply &amp; Open Terminal</button></td>
      `;
      tr.querySelector("button").addEventListener("click", async () => {
        state.params.fast_ema_period = c.params.fast_ema_period;
        state.params.slow_ema_period = c.params.slow_ema_period;
        state.params.donchian_period = c.params.donchian_period;
        state.params.rsi_oversold = Math.round(c.params.rsi_oversold);
        state.risk.atr_stop_multiplier = c.atr_stop_multiplier;
        state.backtestResult = null;
        showToast("Applied Walk-Forward candidate parameters");
        await navigateTo("terminal", { symbol: state.symbol });
      });
      tbody.appendChild(tr);
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      const LWC = getLwc();
      const chartEl = $("tv-arena-chart");
      arenaChart = LWC.createChart(chartEl, tvThemeOptions(true));
      detachPinch = attachTwoFingerPinchZoom(
        chartEl,
        () => arenaChart,
        () => state.arenaResult?.entries?.[0]?.equity_curve?.length || 0
      );

      onResize = () => {
        if (arenaChart && chartEl.clientWidth > 0 && chartEl.clientHeight > 0) {
          arenaChart.resize(chartEl.clientWidth, chartEl.clientHeight);
        }
        if (state.backtestResult) {
          drawMonteCarloCanvas($("canvas-mc"), state.backtestResult.monte_carlo);
          drawTradeDistributionCanvas($("canvas-pnl-dist"), state.backtestResult.trades);
        }
      };
      window.addEventListener("resize", onResize);

      $("btn-research-change-sym").addEventListener("click", () => openCommandModal("primary"));
      $("btn-refresh-arena").addEventListener("click", async () => {
        $("btn-refresh-arena").disabled = true;
        try {
          const cmp = await executeArenaComparison();
          renderArena(cmp);
        } finally {
          if ($("btn-refresh-arena")) $("btn-refresh-arena").disabled = false;
        }
      });

      outlet.querySelectorAll("#opt-objective-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.optimizerObjective = btn.dataset.obj;
          outlet
            .querySelectorAll("#opt-objective-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
        });
      });

      $("btn-run-optimizer").addEventListener("click", async () => {
        $("btn-run-optimizer").disabled = true;
        try {
          const rep = await executeOptimizer();
          renderOptimizerCandidates(rep);
        } catch (err) {
          if ($("optimizer-tbody")) {
            $("optimizer-tbody").innerHTML = `<tr><td colspan="9" class="empty-cell">Optimization error: ${escapeHtml(
              err.message || err
            )}</td></tr>`;
          }
        } finally {
          if ($("btn-run-optimizer")) $("btn-run-optimizer").disabled = false;
        }
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "theme") {
          arenaChart?.applyOptions(tvThemeOptions(true));
          if (state.backtestResult) renderBacktestDiagnostics(state.backtestResult);
        }
      });

      await Promise.all([
        state.backtestResult?.symbol === state.symbol
          ? Promise.resolve(state.backtestResult)
          : executeBacktest(),
        state.arenaResult?.symbol === state.symbol
          ? Promise.resolve(state.arenaResult)
          : executeArenaComparison(),
      ]);

      renderArena(state.arenaResult);
      renderBacktestDiagnostics(state.backtestResult);
      if (state.optimizerReport?.symbol === state.symbol) {
        renderOptimizerCandidates(state.optimizerReport);
      }
      requestAnimationFrame(onResize);
    },

    async onSymbolChange() {
      await Promise.all([executeBacktest(), executeArenaComparison()]);
      renderArena(state.arenaResult);
      renderBacktestDiagnostics(state.backtestResult);
    },

    unmount() {
      if (detachPinch) detachPinch();
      if (unsubStore) unsubStore();
      if (onResize) window.removeEventListener("resize", onResize);
      if (arenaChart) {
        arenaChart.remove();
        arenaChart = null;
      }
    },
  };
}
