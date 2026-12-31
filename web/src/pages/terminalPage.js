import { markActivation } from "../components/activation.js";
import { createTerminalChartsManager } from "../charts/terminalCharts.js";
import { buildRouteHref } from "../router.js";
import { BACKTEST_HYPOTHETICAL_DISCLOSURE } from "../services/legalContent.js";
import { t } from "../utils/i18n.js";
import { applyColorblindMode } from "../charts/theme.js";
import { mountAiBriefCard } from "../components/aiBriefCard.js";
import { mountParameterRail } from "../components/parameterRail.js";
import { saveStrategySnapshot } from "../services/cloudSync.js";
import { executeBacktest } from "../services/engine.js";
import { getInstrumentMeta } from "../services/liveIntel.js";
import {
  DEFAULT_LAYERS,
  DEFAULT_PANELS,
  DEFAULT_SUBPANES,
  saveJsonStorage,
  SIZING_LABELS,
  state,
  subscribeStore,
} from "../store.js";
import {
  $,
  downloadFile,
  escapeHtml,
  fmtIsoDate,
  fmtPct,
  fmtPrice,
  fmtTime,
  fmtUsd,
  isCryptoSymbol,
  MONTH_NAMES,
  negAlpha,
  negHex,
  posAlpha,
  posHex,
} from "../utils/format.js";

export function createPageController({ navigateTo, setExperienceMode }) {
  let unmountRail = null;
  let unsubStore = null;
  let onResize = null;
  let onDocClick = null;
  let onKeyDown = null;
  let aiBriefCtrl = null;

  function clearPresetHighlight() {
    document
      .querySelectorAll("#chart-range-presets .seg-item")
      .forEach((b) => b.classList.remove("active"));
  }

  const charts = createTerminalChartsManager({ clearPresetHighlight });

  function template() {
    return `
      <section class="route-view active">
        <div class="workspace-bar">
          <div class="ws-meta">
            <button type="button" class="btn-outline xs" id="btn-toggle-rail" title="Collapse or expand left parameter rail for full-width chart focus">
              <svg class="icon-13"><use href="#ic-sidebar"></use></svg>
              <span id="toggle-rail-label">${state.railCollapsed ? "Show Parameters" : "Hide Parameters"}</span>
            </button>
            <strong id="strip-instrument-title">Live Market Series</strong>
            <span class="meta-sep"></span>
            <span>Execution: <code>T+1 Open</code></span>
            <span class="meta-sep"></span>
            <span>Sizing: <code id="strip-sizing-mode">${escapeHtml(
              SIZING_LABELS[state.risk.position_sizing_mode] || state.risk.position_sizing_mode
            )}</code></span>
            <span class="meta-sep"></span>
            <span>Ann: <code id="strip-ann-factor">Sqrt(252)</code></span>
          </div>

          <div class="ws-actions">
            <button type="button" class="btn-outline compact" id="btn-term-view-dossier" title="Inspect live fundamentals, factor grades, and SEC 13F context on this symbol">
              <span>Investor Dossier</span>
            </button>

            <button type="button" class="btn-tonal compact" id="btn-save-strategy-cloud" title="Save active strategy parameters and tear-sheet snapshot to your cloud workspace">
              <svg class="icon-14"><use href="#ic-save"></use></svg>
              <span>Save Snapshot</span>
            </button>

            <div class="popover-anchor">
              <button type="button" class="btn-outline compact" id="btn-toggle-panels-menu" aria-expanded="false">
                <svg class="icon-14"><use href="#ic-panels"></use></svg>
                <span>Panels &amp; Export</span>
                <span class="count-pill" id="visible-panels-count">5/5</span>
              </button>

              <div class="popover-panel right-aligned" id="popover-panels" hidden>
                <div class="popover-head">
                  <div>
                    <strong>Tear-Sheet Panels &amp; Display</strong>
                    <span>Customize visible modules &amp; export data</span>
                  </div>
                  <button type="button" class="text-action" id="btn-show-all-panels">Show All</button>
                </div>
                <div class="switch-list">
                  <label class="switch-row"><span>Vital Performance Metrics</span><input type="checkbox" data-panel-toggle="kpis" checked /><span class="switch-ui"></span></label>
                  <label class="switch-row"><span>Master Price &amp; Technicals Chart</span><input type="checkbox" data-panel-toggle="price" checked /><span class="switch-ui"></span></label>
                  <label class="switch-row"><span>Equity, Drawdown &amp; Rolling Sharpe</span><input type="checkbox" data-panel-toggle="equity" checked /><span class="switch-ui"></span></label>
                  <label class="switch-row"><span>Monthly Returns Heatmap</span><input type="checkbox" data-panel-toggle="heatmap" checked /><span class="switch-ui"></span></label>
                  <label class="switch-row"><span>T+1 Execution Audit Blotter</span><input type="checkbox" data-panel-toggle="blotter" checked /><span class="switch-ui"></span></label>
                </div>
                <div class="popover-divider"></div>
                <div class="popover-export-actions">
                  <button type="button" class="btn-outline xs full-width" id="btn-palette-toggle">Accessible Palette: ${
                    state.colorblindSafe ? "On" : "Off"
                  }</button>
                  <div class="grid-2col">
                    <button type="button" class="btn-outline xs" id="btn-export-csv"><svg class="icon-13"><use href="#ic-download"></use></svg><span>Blotter CSV</span></button>
                    <button type="button" class="btn-outline xs" id="btn-export-json"><svg class="icon-13"><use href="#ic-download"></use></svg><span>Full JSON</span></button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="surface-card" id="validation-badge-card" hidden>
          <div class="card-header">
            <div>
              <h2 class="card-title">Validation Badge <span class="kpi-tag" id="validation-badge-grade">—</span></h2>
              <span class="card-subtitle" id="validation-badge-summary">Anti-overfit evidence grade for this backtest</span>
            </div>
            <button type="button" class="btn-outline xs" id="btn-copy-validation-badge">Copy summary</button>
          </div>
          <div id="validation-badge-checks" class="legend-strip"></div>
        </div>

        <div class="kpi-grid" id="panel-lab-kpis">
          <div class="kpi-card"><div class="kpi-label">Net Return &amp; Final Equity</div><div class="kpi-value" id="kpi-return">—</div><div class="kpi-sub" id="kpi-alpha">Benchmark: — | Alpha: —</div></div>
          <div class="kpi-card"><div class="kpi-label">Excess Sharpe <span class="kpi-tag" id="kpi-dsr-badge">DSR —</span></div><div class="kpi-value" id="kpi-sharpe">—</div><div class="kpi-sub" id="kpi-sortino">Sortino: — | Ann. Vol: —</div></div>
          <div class="kpi-card"><div class="kpi-label">CAGR &amp; Market Beta</div><div class="kpi-value" id="kpi-cagr">—</div><div class="kpi-sub" id="kpi-beta-ir">Beta: — | Info Ratio: —</div></div>
          <div class="kpi-card"><div class="kpi-label">Maximum Drawdown</div><div class="kpi-value negative" id="kpi-dd">—</div><div class="kpi-sub" id="kpi-dd-dur">Longest Recovery: —</div></div>
          <div class="kpi-card"><div class="kpi-label">Tail Risk (95% CVaR)</div><div class="kpi-value negative" id="kpi-cvar">—</div><div class="kpi-sub" id="kpi-var-skew">VaR 95%: — | Skew: —</div></div>
          <div class="kpi-card"><div class="kpi-label">Win Rate &amp; Profit Factor</div><div class="kpi-value" id="kpi-win-pf">—</div><div class="kpi-sub" id="kpi-trades-fees">0 trades | Friction: —</div></div>
        </div>

        <div id="term-ai-brief-slot"></div>

        <div class="surface-card" id="panel-lab-price">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="lab-price-title">Price Action, Overlays &amp; Synchronized Technical Sub-Panes</h2>
              <div class="legend-strip" id="price-legend-strip"></div>
            </div>

            <div class="chart-toolbar">
              <div class="seg-control compact" id="chart-drag-mode-group">
                <button type="button" class="seg-item ${state.chartDragMode === "zoom" ? "active" : ""}" data-drag-mode="zoom">Drag: Zoom</button>
                <button type="button" class="seg-item ${state.chartDragMode === "pan" ? "active" : ""}" data-drag-mode="pan">Drag: Pan</button>
              </div>

              <div class="tool-cluster" role="group" aria-label="Chart Zoom and Pan">
                <button type="button" class="tool-icon-btn" id="btn-chart-pan-left" title="Pan Left"><svg class="icon-15"><use href="#ic-chevron-left"></use></svg></button>
                <button type="button" class="tool-icon-btn" id="btn-chart-zoom-in" title="Zoom In (+)"><svg class="icon-15"><use href="#ic-zoom-in"></use></svg></button>
                <button type="button" class="tool-icon-btn" id="btn-chart-zoom-out" title="Zoom Out (-)"><svg class="icon-15"><use href="#ic-zoom-out"></use></svg></button>
                <button type="button" class="tool-icon-btn" id="btn-chart-pan-right" title="Pan Right"><svg class="icon-15"><use href="#ic-chevron-right"></use></svg></button>
                <button type="button" class="tool-icon-btn" id="btn-fit-price" title="Reset Zoom"><svg class="icon-15"><use href="#ic-fit"></use></svg></button>
              </div>

              <div class="seg-control compact" id="chart-range-presets">
                ${["1M", "3M", "6M", "YTD", "1Y", "3Y", "5Y", "10Y", "MAX"]
                  .map(
                    (r) =>
                      `<button type="button" class="seg-item ${
                        r === "MAX" ? "active" : ""
                      }" data-range="${r}">${r}</button>`
                  )
                  .join("")}
              </div>

              <div class="date-range-cluster">
                <svg class="icon-14 muted-icon"><use href="#ic-calendar"></use></svg>
                <input type="date" id="chart-date-from" class="date-input" aria-label="Chart Start Date" />
                <span class="date-sep">to</span>
                <input type="date" id="chart-date-to" class="date-input" aria-label="Chart End Date" />
                <button type="button" class="btn-tonal xs" id="btn-apply-date-range">Go</button>
              </div>

              <div class="popover-anchor">
                <button type="button" class="btn-outline compact" id="btn-toggle-layers-menu" aria-expanded="false">
                  <svg class="icon-14"><use href="#ic-layers"></use></svg>
                  <span>Indicators &amp; Layers</span>
                </button>

                <div class="popover-panel right-aligned wide" id="popover-layers" hidden>
                  <div class="popover-head">
                    <div>
                      <strong>Chart Overlays &amp; Sub-Panes</strong>
                      <span>Toggle main price overlays and lower technical panes</span>
                    </div>
                    <button type="button" class="text-action" id="btn-reset-layers">Default</button>
                  </div>

                  <div class="popover-group-label">MAIN PRICE OVERLAYS</div>
                  <div class="switch-list">
                    <label class="switch-row"><span>Fast EMA</span><input type="checkbox" data-layer-toggle="emaFast" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>Slow EMA</span><input type="checkbox" data-layer-toggle="emaSlow" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>Macro Regime SMA</span><input type="checkbox" data-layer-toggle="smaRegime" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>Bollinger Bands (Upper / Lower)</span><input type="checkbox" data-layer-toggle="bollinger" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>Donchian Breakout Channels</span><input type="checkbox" data-layer-toggle="donchian" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>T+1 Trade Entry / Exit Markers</span><input type="checkbox" data-layer-toggle="markers" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>70/30 Out-of-Sample Split Marker</span><input type="checkbox" data-layer-toggle="oosSplit" /><span class="switch-ui"></span></label>
                  </div>

                  <div class="popover-group-label mt-10">LOWER TECHNICAL SUB-PANES</div>
                  <div class="switch-list">
                    <label class="switch-row"><span>Volume Histogram</span><input type="checkbox" data-pane-toggle="volume" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>Wilder RSI Oscillator</span><input type="checkbox" data-pane-toggle="rsi" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>MACD (12, 26, 9) Histogram &amp; Signal</span><input type="checkbox" data-pane-toggle="macd" /><span class="switch-ui"></span></label>
                    <label class="switch-row"><span>Wilder ADX Trend &amp; ATR Volatility</span><input type="checkbox" data-pane-toggle="adxAtr" /><span class="switch-ui"></span></label>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="inspector-bar" id="hud-price">
            Hover any candle or drag across a date region to zoom in and inspect full OHLCV and technical indicator telemetry.
          </div>

          <div class="tv-chart-wrap" id="price-chart-wrap" data-drag-mode="${state.chartDragMode}">
            <div id="tv-price-chart" class="tv-container"></div>
            <div class="zoom-marquee-box" id="price-zoom-marquee" hidden>
              <span class="zoom-marquee-badge" id="price-zoom-badge"></span>
            </div>
            <button type="button" class="chart-floating-reset" id="btn-floating-reset-zoom" hidden title="Reset chart to full history">
              <svg class="icon-13"><use href="#ic-fit"></use></svg>
              <span>Reset Zoom</span>
            </button>
            <div class="chart-gesture-hint">Drag across chart to zoom · Scroll at cursor · Pinch with 2 fingers on mobile · Double-click to reset</div>
          </div>
        </div>

        <div class="surface-card" id="panel-lab-equity">
          <div class="card-header">
            <div>
              <h2 class="card-title">Cumulative Strategy Equity vs. Benchmark, Underwater Drawdown &amp; Rolling Sharpe</h2>
              <div class="legend-strip">
                <span class="leg-chip"><i class="dot dot-primary"></i>Strategy Equity</span>
                <span class="leg-chip"><i class="dot dot-muted"></i>Buy &amp; Hold Benchmark</span>
                <span class="leg-chip"><i class="dot dot-neg"></i>Underwater Drawdown %</span>
                <span class="leg-chip"><i class="dot dot-accent"></i>Rolling 50-Bar Sharpe</span>
              </div>
            </div>
            <div class="chart-toolbar">
              <div class="seg-control compact" id="scale-mode-group">
                <button type="button" class="seg-item ${!state.equityLogScale ? "active" : ""}" data-scale="normal">Linear</button>
                <button type="button" class="seg-item ${state.equityLogScale ? "active" : ""}" data-scale="log">Logarithmic</button>
              </div>
            </div>
          </div>
          <div class="inspector-bar compact" id="hud-equity">Synchronized Tear-Sheet Curve</div>
          <div class="tv-chart-wrap equity-height">
            <div id="tv-equity-chart" class="tv-container"></div>
          </div>
        </div>

        <div class="surface-card" id="panel-lab-heatmap">
          <div class="card-header">
            <div>
              <h2 class="card-title">Monthly Returns Distribution (%) &amp; Compounded Annual Totals</h2>
              <span class="card-subtitle">Quantile-scaled diverging return matrix with tabular figures</span>
            </div>
          </div>
          <div class="heatmap-scroll">
            <table class="heatmap-table" id="monthly-heatmap-table"></table>
          </div>
        </div>

        <div class="surface-card" id="panel-lab-blotter">
          <div class="card-header">
            <div>
              <h2 class="card-title">Execution Audit Blotter (Strict T+1 Next-Bar Open Fills)</h2>
              <span class="card-subtitle">Click any trade row to zoom the price chart directly to that trade's execution window</span>
            </div>
            <div class="seg-control compact" id="trade-filter-group">
              <button type="button" class="seg-item ${state.tradeFilter === "all" ? "active" : ""}" data-filter="all">All Trades</button>
              <button type="button" class="seg-item ${state.tradeFilter === "win" ? "active" : ""}" data-filter="win">Winners</button>
              <button type="button" class="seg-item ${state.tradeFilter === "loss" ? "active" : ""}" data-filter="loss">Losers</button>
            </div>
          </div>
          <div class="table-scroll">
            <table class="quant-table interactive-rows">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Signal Bar &rarr; T+1 Fill</th>
                  <th class="num-col">Entry &rarr; Exit</th>
                  <th class="num-col">Units (Notional)</th>
                  <th class="num-col">Hold</th>
                  <th class="num-col">Impact</th>
                  <th class="num-col">Net PnL</th>
                  <th class="num-col">Return</th>
                  <th>Signal Rationale &amp; Exit Trigger</th>
                </tr>
              </thead>
              <tbody id="blotter-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="info-callout tax-disclaimer" role="note">
          ${escapeHtml(
            state.lang === "zh" ? BACKTEST_HYPOTHETICAL_DISCLOSURE.zh : BACKTEST_HYPOTHETICAL_DISCLOSURE.en
          )}
          <a href="${buildRouteHref("disclaimers")}" data-route="disclaimers" style="margin-left:6px;">${escapeHtml(
            t("Read full Disclaimers", "查看完整免责声明")
          )}</a>
        </div>
      </section>
    `;
  }

  function renderPriceLegendStrip() {
    const strip = $("price-legend-strip");
    if (!strip) return;
    const items = [];
    if (state.chartLayers.emaFast) items.push(`<span class="leg-chip"><i class="dot" style="background:#38bdf8"></i>Fast EMA</span>`);
    if (state.chartLayers.emaSlow) items.push(`<span class="leg-chip"><i class="dot" style="background:#a78bfa"></i>Slow EMA</span>`);
    if (state.chartLayers.smaRegime) items.push(`<span class="leg-chip"><i class="dot" style="background:#f59e0b"></i>Macro SMA</span>`);
    if (state.chartLayers.bollinger) items.push(`<span class="leg-chip"><i class="dot" style="background:#94a3b8"></i>Bollinger Bands</span>`);
    if (state.chartLayers.donchian) items.push(`<span class="leg-chip"><i class="dot" style="background:#14b8a6"></i>Donchian Channel</span>`);
    if (state.chartLayers.markers) items.push(`<span class="leg-chip"><i class="dot dot-primary"></i>T+1 Entry/Exit Fills</span>`);
    const panes = [];
    if (state.chartSubpanes.volume) panes.push("Volume");
    if (state.chartSubpanes.rsi) panes.push("RSI");
    if (state.chartSubpanes.macd) panes.push("MACD");
    if (state.chartSubpanes.adxAtr) panes.push("ADX/ATR");
    if (panes.length) items.push(`<span class="leg-chip">Sub-Panes: <strong>${panes.join(" · ")}</strong></span>`);
    strip.innerHTML = items.join("");
  }

  function syncPanelsUI() {
    const map = {
      kpis: "panel-lab-kpis",
      price: "panel-lab-price",
      equity: "panel-lab-equity",
      heatmap: "panel-lab-heatmap",
      blotter: "panel-lab-blotter",
    };
    let count = 0;
    for (const [key, id] of Object.entries(map)) {
      const vis = Boolean(state.visiblePanels[key]);
      if (vis) count += 1;
      if ($(id)) $(id).style.display = vis ? "" : "none";
      const cb = document.querySelector(`input[data-panel-toggle="${key}"]`);
      if (cb) cb.checked = vis;
    }
    if ($("visible-panels-count")) $("visible-panels-count").textContent = `${count}/5`;
    saveJsonStorage("oxide_visible_panels_v3", state.visiblePanels);
    requestAnimationFrame(charts.resize);
  }

  function syncLayerSwitchesUI() {
    for (const [k, val] of Object.entries(state.chartLayers)) {
      const cb = document.querySelector(`input[data-layer-toggle="${k}"]`);
      if (cb) cb.checked = Boolean(val);
    }
    for (const [k, val] of Object.entries(state.chartSubpanes)) {
      const cb = document.querySelector(`input[data-pane-toggle="${k}"]`);
      if (cb) cb.checked = Boolean(val);
    }
    renderPriceLegendStrip();
  }

  function setHorizonPreset(code) {
    document
      .querySelectorAll("#chart-range-presets .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.range === code));
    charts.applyHorizonPreset(code);
  }

  function renderMonthlyHeatmap(rows) {
    const table = $("monthly-heatmap-table");
    if (!table) return;
    if (!rows?.length) {
      table.innerHTML = `<tr><td class="empty-cell">Insufficient calendar history for monthly distribution</td></tr>`;
      return;
    }
    let html = `<thead><tr><th>Year</th>${MONTH_NAMES.map((m) => `<th>${m}</th>`).join("")}<th>YTD</th></tr></thead><tbody>`;
    for (const r of rows) {
      html += `<tr><td class="yr-col">${r.year}</td>`;
      for (let m = 0; m < 12; m++) {
        const val = r.months[m];
        if (val == null) {
          html += `<td style="color:var(--text-muted)">—</td>`;
        } else {
          const intensity = Math.min(0.45, Math.max(0.08, Math.abs(val) / 14));
          const bg = val >= 0 ? posAlpha(intensity) : negAlpha(intensity);
          const fg = val >= 0 ? posHex() : negHex();
          html += `<td style="background:${bg};color:${fg};font-weight:500">${val >= 0 ? "+" : ""}${val.toFixed(1)}%</td>`;
        }
      }
      html += `<td class="${r.ytd_pct >= 0 ? "positive" : "negative"}" style="font-weight:600">${fmtPct(r.ytd_pct)}</td></tr>`;
    }
    table.innerHTML = `${html}</tbody>`;
  }

  function renderTradeBlotter(trades) {
    const tbody = $("blotter-tbody");
    if (!tbody) return;
    const filtered = (trades || []).filter((t) => {
      if (state.tradeFilter === "win") return t.net_pnl >= 0;
      if (state.tradeFilter === "loss") return t.net_pnl < 0;
      return true;
    });
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No completed round-trip trades match the active filter.</td></tr>`;
      return;
    }
    tbody.innerHTML = "";
    for (const tr of [...filtered].reverse()) {
      const cls = tr.net_pnl >= 0 ? "positive" : "negative";
      const row = document.createElement("tr");
      row.title = "Click to zoom price chart directly to this trade window";
      row.innerHTML = `
        <td class="mono-val">#${tr.id}</td>
        <td class="mono-val">${fmtTime(tr.signal_time)} &rarr; ${fmtTime(tr.entry_time)}</td>
        <td class="num-col">${fmtPrice(tr.entry_price)} &rarr; ${fmtPrice(tr.exit_price)}</td>
        <td class="num-col">${tr.quantity.toFixed(3)} (${fmtUsd(tr.notional, 0)})</td>
        <td class="num-col">${tr.bars_held}B</td>
        <td class="num-col">${tr.slippage_impact_bps.toFixed(1)} bps</td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtUsd(tr.net_pnl, 2)}</td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtPct(tr.return_pct)}</td>
        <td>
          <div style="font-size:11.5px">${escapeHtml(tr.entry_reason)}</div>
          <div style="font-size:11px;color:var(--text-muted)">Exit: ${escapeHtml(tr.exit_reason)}</div>
        </td>
      `;
      row.addEventListener("click", () => {
        if (!state.visiblePanels.price) {
          state.visiblePanels.price = true;
          syncPanelsUI();
        }
        charts.zoomToTrade(tr);
        $("panel-lab-price")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      tbody.appendChild(row);
    }
  }

  function renderTearSheet(res) {
    if (!res || !$("kpi-return")) return;
    const m = res.metrics;

    $("strip-instrument-title").textContent = `${res.symbol} — ${res.instrument_name}`;
    $("strip-sizing-mode").textContent =
      SIZING_LABELS[state.risk.position_sizing_mode] || state.risk.position_sizing_mode;
    $("strip-ann-factor").textContent = isCryptoSymbol(res.symbol) ? "Sqrt(365.25)" : "Sqrt(252)";

    const retEl = $("kpi-return");
    retEl.textContent = `${fmtPct(m.total_return_pct)} (${fmtUsd(m.final_equity, 0)})`;
    retEl.className = `kpi-value ${m.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("kpi-alpha").textContent = `B&H: ${fmtPct(m.benchmark_return_pct)} | Alpha: ${fmtPct(m.alpha_pct)}`;

    const srEl = $("kpi-sharpe");
    srEl.textContent = m.sharpe_ratio.toFixed(2);
    srEl.className = `kpi-value ${m.sharpe_ratio >= 0.8 ? "positive" : ""}`;
    $("kpi-dsr-badge").textContent = `DSR ${m.deflated_sharpe_pct.toFixed(0)}%`;
    $("kpi-sortino").textContent = `Sortino: ${m.sortino_ratio.toFixed(2)} | Omega: ${(
      m.omega_ratio ?? 1.0
    ).toFixed(2)}x | Vol: ${m.annualized_volatility_pct.toFixed(1)}%`;

    const cagrEl = $("kpi-cagr");
    cagrEl.textContent = fmtPct(m.cagr_pct);
    cagrEl.className = `kpi-value ${m.cagr_pct >= 0 ? "positive" : "negative"}`;
    $("kpi-beta-ir").textContent = `Beta: ${m.beta.toFixed(2)} | Hurst H: ${(
      m.hurst_exponent ?? 0.5
    ).toFixed(2)} | IR: ${m.information_ratio.toFixed(2)}`;

    $("kpi-dd").textContent = `-${Math.abs(m.max_drawdown_pct).toFixed(2)}%`;
    $("kpi-dd-dur").textContent = `Recovery: ${m.max_drawdown_duration_bars}B | Ulcer: ${m.ulcer_index.toFixed(
      2
    )} | Martin: ${(m.martin_ratio ?? 0).toFixed(2)}`;

    $("kpi-cvar").textContent = `-${Math.abs(m.cvar_95_pct).toFixed(2)}%`;
    $("kpi-var-skew").textContent = `VaR 95%: -${Math.abs(m.var_95_pct).toFixed(2)}% | Tail: ${(
      m.tail_ratio ?? 1.0
    ).toFixed(2)}x | Skew: ${m.return_skewness.toFixed(2)}`;

    $("kpi-win-pf").textContent = `${m.win_rate_pct.toFixed(1)}% / ${m.profit_factor.toFixed(2)}x`;
    $("kpi-trades-fees").textContent = `${m.total_trades} trades | Cost: ${fmtUsd(m.total_fees_usd, 0)} (${m.avg_impact_bps.toFixed(1)} bps)`;

    $("lab-price-title").textContent = `${res.symbol} (${res.timeframe.toUpperCase()}) — ${res.strategy_name}`;

    markActivation("audit");
    const badge = res.validation_badge;
    const badgeCard = $("validation-badge-card");
    if (badgeCard && badge) {
      badgeCard.hidden = false;
      $("validation-badge-grade").textContent = `${badge.grade} · ${Number(badge.score || 0).toFixed(0)}/100`;
      $("validation-badge-summary").textContent = badge.summary || "";
      $("validation-badge-checks").innerHTML = (badge.checks || [])
        .map(
          (c) =>
            `<span class="kpi-tag" title="${escapeHtml(c.detail || "")}">${escapeHtml(c.label)}: ${escapeHtml(String(c.status || "").toUpperCase())}</span>`
        )
        .join(" ");
      const copyBtn = $("btn-copy-validation-badge");
      if (copyBtn) {
        copyBtn.onclick = async () => {
          try {
            await navigator.clipboard.writeText(
              `OxideQuant Validation Badge — ${res.symbol} ${res.strategy_name}: ${badge.summary}`
            );
            copyBtn.textContent = "Copied";
            setTimeout(() => (copyBtn.textContent = "Copy summary"), 1600);
          } catch (_) {}
        };
      }
    }

    charts.populateMasterPriceData(res, null);
    charts.populateEquityData(res);
    renderMonthlyHeatmap(res.monthly_returns);
    renderTradeBlotter(res.trades);
    aiBriefCtrl?.refresh();
  }

  async function runAndRender() {
    const btn = $("btn-run-primary");
    if (btn) btn.disabled = true;
    try {
      const res = await executeBacktest();
      renderTearSheet(res);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function closePopovers() {
    if ($("popover-panels")) $("popover-panels").hidden = true;
    if ($("popover-layers")) $("popover-layers").hidden = true;
    $("btn-toggle-panels-menu")?.setAttribute("aria-expanded", "false");
    $("btn-toggle-layers-menu")?.setAttribute("aria-expanded", "false");
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      aiBriefCtrl = mountAiBriefCard($("term-ai-brief-slot"), {
        scope: "terminal",
        title: "Active Tear-Sheet & T+1 Microstructure Co-Analyst",
        subtitle:
          "Explains net alpha vs. Buy & Hold, Hurst/OU regime alignment, drawdown recovery, and round-trip trade expectancy",
        getRawData: () => state.backtestResult,
        followUpChips: [
          "Why Did Strategy Beat or Lag Buy & Hold?",
          "Tail Risk, CVaR & Max Drawdown",
          "Win Rate vs. Payoff Ratio Asymmetry",
        ],
      });
      unmountRail = mountParameterRail($("control-sidebar"), runAndRender);
      $("workspace-grid")?.setAttribute(
        "data-layout",
        state.railCollapsed ? "full-width" : "with-rail"
      );

      charts.initCharts(() => setHorizonPreset("MAX"));

      onResize = () => charts.resize();
      window.addEventListener("resize", onResize);
      onDocClick = () => closePopovers();
      document.addEventListener("click", onDocClick);

      syncPanelsUI();
      syncLayerSwitchesUI();

      $("btn-toggle-rail").addEventListener("click", () => {
        state.railCollapsed = !state.railCollapsed;
        $("toggle-rail-label").textContent = state.railCollapsed ? "Show Parameters" : "Hide Parameters";
        $("workspace-grid")?.setAttribute("data-layout", state.railCollapsed ? "full-width" : "with-rail");
        requestAnimationFrame(charts.resize);
      });

      $("btn-term-view-dossier").addEventListener("click", async () => {
        await setExperienceMode("investor", { navigateIfHidden: false });
        await navigateTo("investor", { symbol: state.symbol });
      });

      $("btn-save-strategy-cloud").addEventListener("click", saveStrategySnapshot);

      $("btn-toggle-panels-menu").addEventListener("click", (e) => {
        e.stopPropagation();
        const pop = $("popover-panels");
        const nextOpen = pop.hidden;
        closePopovers();
        pop.hidden = !nextOpen;
        $("btn-toggle-panels-menu").setAttribute("aria-expanded", String(nextOpen));
      });
      $("popover-panels").addEventListener("click", (e) => e.stopPropagation());

      outlet.querySelectorAll("input[data-panel-toggle]").forEach((cb) => {
        cb.addEventListener("change", () => {
          state.visiblePanels[cb.dataset.panelToggle] = cb.checked;
          syncPanelsUI();
        });
      });
      $("btn-show-all-panels").addEventListener("click", () => {
        Object.assign(state.visiblePanels, DEFAULT_PANELS);
        syncPanelsUI();
      });

      outlet.querySelectorAll("#chart-drag-mode-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.chartDragMode = btn.dataset.dragMode;
          outlet
            .querySelectorAll("#chart-drag-mode-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          $("price-chart-wrap")?.setAttribute("data-drag-mode", state.chartDragMode);
          charts.setDragMode(state.chartDragMode);
        });
      });

      $("btn-floating-reset-zoom").addEventListener("click", () => setHorizonPreset("MAX"));
      $("btn-chart-zoom-in").addEventListener("click", () => charts.zoom(0.7));
      $("btn-chart-zoom-out").addEventListener("click", () => charts.zoom(1.4));
      $("btn-chart-pan-left").addEventListener("click", () => charts.pan(-1));
      $("btn-chart-pan-right").addEventListener("click", () => charts.pan(1));
      $("btn-fit-price").addEventListener("click", () => setHorizonPreset("MAX"));

      outlet.querySelectorAll("#chart-range-presets .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => setHorizonPreset(btn.dataset.range));
      });
      const triggerDateGo = () =>
        charts.applyExactDateWindow($("chart-date-from").value, $("chart-date-to").value);
      $("btn-apply-date-range").addEventListener("click", triggerDateGo);
      $("chart-date-from").addEventListener("keydown", (e) => e.key === "Enter" && triggerDateGo());
      $("chart-date-to").addEventListener("keydown", (e) => e.key === "Enter" && triggerDateGo());

      $("btn-toggle-layers-menu").addEventListener("click", (e) => {
        e.stopPropagation();
        const pop = $("popover-layers");
        const nextOpen = pop.hidden;
        closePopovers();
        pop.hidden = !nextOpen;
        $("btn-toggle-layers-menu").setAttribute("aria-expanded", String(nextOpen));
      });
      $("popover-layers").addEventListener("click", (e) => e.stopPropagation());

      outlet.querySelectorAll("input[data-layer-toggle]").forEach((cb) => {
        cb.addEventListener("change", () => {
          state.chartLayers[cb.dataset.layerToggle] = cb.checked;
          saveJsonStorage("oxide_chart_layers_v3", state.chartLayers);
          charts.applyOverlayVisibilities();
          renderPriceLegendStrip();
        });
      });

      outlet.querySelectorAll("input[data-pane-toggle]").forEach((cb) => {
        cb.addEventListener("change", () => {
          state.chartSubpanes[cb.dataset.paneToggle] = cb.checked;
          saveJsonStorage("oxide_chart_panes_v3", state.chartSubpanes);
          charts.rebuildSubpanes();
          renderPriceLegendStrip();
        });
      });

      $("btn-reset-layers").addEventListener("click", () => {
        Object.assign(state.chartLayers, DEFAULT_LAYERS);
        Object.assign(state.chartSubpanes, DEFAULT_SUBPANES);
        saveJsonStorage("oxide_chart_layers_v3", state.chartLayers);
        saveJsonStorage("oxide_chart_panes_v3", state.chartSubpanes);
        syncLayerSwitchesUI();
        charts.rebuildSubpanes();
      });

      $("btn-palette-toggle").addEventListener("click", () => {
        applyColorblindMode(!state.colorblindSafe);
        $("btn-palette-toggle").textContent = `Accessible Palette: ${state.colorblindSafe ? "On" : "Off"}`;
        if (state.backtestResult) renderTearSheet(state.backtestResult);
      });

      outlet.querySelectorAll("#scale-mode-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.equityLogScale = btn.dataset.scale === "log";
          outlet
            .querySelectorAll("#scale-mode-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          charts.setEquityLogScale(state.equityLogScale);
        });
      });

      outlet.querySelectorAll("#trade-filter-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.tradeFilter = btn.dataset.filter;
          outlet
            .querySelectorAll("#trade-filter-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          if (state.backtestResult) renderTradeBlotter(state.backtestResult.trades);
        });
      });

      $("btn-export-csv").addEventListener("click", () => {
        if (!state.backtestResult) return;
        const rows = [
          "id,signal_time,entry_time,exit_time,entry_price,exit_price,quantity,notional,fees_paid,impact_bps,net_pnl,return_pct,entry_reason,exit_reason",
        ];
        for (const t of state.backtestResult.trades || []) {
          rows.push(
            [
              t.id,
              fmtIsoDate(t.signal_time),
              fmtIsoDate(t.entry_time),
              fmtIsoDate(t.exit_time),
              t.entry_price.toFixed(4),
              t.exit_price.toFixed(4),
              t.quantity.toFixed(6),
              t.notional.toFixed(2),
              t.fees_paid.toFixed(2),
              t.slippage_impact_bps.toFixed(2),
              t.net_pnl.toFixed(2),
              t.return_pct.toFixed(2),
              `"${t.entry_reason.replace(/"/g, '""')}"`,
              `"${t.exit_reason.replace(/"/g, '""')}"`,
            ].join(",")
          );
        }
        downloadFile(`oxidequant_${state.symbol}_blotter.csv`, "text/csv;charset=utf-8", rows.join("\n"));
      });

      $("btn-export-json").addEventListener("click", () => {
        if (!state.backtestResult) return;
        downloadFile(
          `oxidequant_${state.symbol}_tearsheet.json`,
          "application/json",
          JSON.stringify(state.backtestResult, null, 2)
        );
      });

      onKeyDown = (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if ($("command-modal")?.classList.contains("open") || $("guide-modal")?.classList.contains("open")) {
          return;
        }
        const tag = (document.activeElement?.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if (e.key === "[") {
          e.preventDefault();
          $("btn-toggle-rail")?.click();
        } else if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          charts.zoom(0.75);
        } else if (e.key === "-") {
          e.preventDefault();
          charts.zoom(1.33);
        } else if (e.key === "0") {
          e.preventDefault();
          setHorizonPreset("MAX");
        }
      };
      window.addEventListener("keydown", onKeyDown);

      unsubStore = subscribeStore((topic) => {
        if (topic === "theme" || topic === "colorblind") {
          charts.applyThemeToCharts();
          if ($("btn-palette-toggle")) {
            $("btn-palette-toggle").textContent = `Accessible Palette: ${state.colorblindSafe ? "On" : "Off"}`;
          }
          if (state.backtestResult) renderTearSheet(state.backtestResult);
        }
        if (topic === "backtest" && state.backtestResult) {
          renderTearSheet(state.backtestResult);
        }
      });

      const cached = state.backtestResult;
      if (
        cached &&
        cached.symbol === state.symbol &&
        cached.timeframe === state.timeframe &&
        cached.strategy_id === state.strategyId
      ) {
        renderTearSheet(cached);
      } else {
        await runAndRender();
      }
      requestAnimationFrame(charts.resize);
    },

    async onSymbolChange(nextSym) {
      if ($("sector-pill")) $("sector-pill").textContent = getInstrumentMeta(nextSym).universe;
      await runAndRender();
    },

    unmount() {
      aiBriefCtrl?.destroy();
      if (unmountRail) unmountRail();
      if (unsubStore) unsubStore();
      if (onResize) window.removeEventListener("resize", onResize);
      if (onDocClick) document.removeEventListener("click", onDocClick);
      if (onKeyDown) window.removeEventListener("keydown", onKeyDown);
      charts.destroy();
    },
  };
}
