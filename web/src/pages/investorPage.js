import { attachRubberBandDragZoom, attachTwoFingerPinchZoom } from "../charts/gestures.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { addSymbolToPortfolio, toggleWatchlistPin } from "../components/shell.js";
import { executeInvestorDossier } from "../services/engine.js";
import { saveJsonStorage, state, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtPrice,
  fmtTime,
  fmtVol,
  gradeCssClass,
  negAlpha,
  negHex,
  posAlpha,
  posHex,
  safeHttpUrl,
  showToast,
} from "../utils/format.js";

function toneToBadgeClass(tone) {
  if (tone === "bullish") return "badge-pass";
  if (tone === "bearish") return "badge-fail";
  if (tone === "warning") return "badge-warn";
  return "";
}

export function createPageController({ navigateTo, setExperienceMode }) {
  let chart = null;
  let candleSeries = null;
  let ema20Series = null;
  let sma50 = null;
  let sma120 = null;
  let bbUpperSeries = null;
  let bbLowerSeries = null;
  let markersPlugin = null;
  let volumeSeries = null;
  let volMaSeries = null;
  let rsiSeries = null;
  let macdHistSeries = null;
  let macdLineSeries = null;
  let macdSigSeries = null;
  let priceLines = [];
  let rsiGuideLines = [];
  let detachPinch = null;
  let detachDragZoom = null;
  let unsubStore = null;
  let onResize = null;

  const candleByTs = new Map();
  const volMaByTs = new Map();
  const rsiByTs = new Map();
  const macdByTs = new Map();

  function template() {
    const isAdv = state.experienceMode !== "investor";
    const panes = state.investorPanes || {};
    return `
      <section class="route-view active">
        <div class="dossier-hero surface-card">
          <div class="dossier-hero-left">
            <div class="dossier-badges">
              <span class="pill-tag" id="inv-kind-badge">Live Security</span>
              <span class="pill-tag" id="inv-universe-badge">Live Exchange</span>
              <span class="pill-tag" id="inv-issuer-badge">Category</span>
              <span class="pill-tag" id="inv-earnings-badge" hidden>Next Earnings: —</span>
            </div>
            <div class="dossier-title-row">
              <h1 class="dossier-sym-title"><span id="inv-symbol">—</span> <span class="dossier-name-sub" id="inv-name">Discovering live market quote...</span></h1>
            </div>
            <div class="dossier-quote-row">
              <span class="dossier-price" id="inv-last-price">$—</span>
              <span class="dossier-chg" id="inv-day-chg">—</span>
              <div class="dossier-perf-pills">
                <span class="perf-chip">20D <strong id="inv-ret-20d">—</strong></span>
                <span class="perf-chip">60D <strong id="inv-ret-60d">—</strong></span>
                <span class="perf-chip">1Y <strong id="inv-ret-1y">—</strong></span>
                <span class="perf-chip" title="Rescaled-Range Fractal Hurst Exponent (H) &amp; Kaufman Efficiency Ratio (ER)">Fractal <strong class="mono-val" id="inv-fractal-chip">H — · ER —</strong></span>
              </div>
            </div>
            <div class="range-52w-box">
              <div class="range-52w-labels">
                <span>52W Low: <strong class="mono-val" id="inv-52w-low">$—</strong></span>
                <span id="inv-52w-pct-label">52-Week Range</span>
                <span>52W High: <strong class="mono-val" id="inv-52w-high">$—</strong></span>
              </div>
              <div class="range-52w-track">
                <div class="range-52w-fill" id="inv-52w-fill" style="width:50%"></div>
                <div class="range-52w-thumb" id="inv-52w-thumb" style="left:50%"></div>
              </div>
            </div>
          </div>

          <div class="dossier-verdict-box" id="inv-verdict-card">
            <div class="verdict-top-row">
              <span class="verdict-eyebrow">COMPOSITE RESEARCH RATING</span>
              <span class="verdict-score-pill mono-val" id="inv-overall-score">— / 100</span>
            </div>
            <div class="verdict-banner-label" id="inv-overall-verdict">EVALUATING</div>
            <p class="verdict-headline" id="inv-headline-thesis">Loading live fundamentals, technical structure, and news catalyst tape...</p>
            <div class="verdict-actions">
              <button type="button" class="btn-tonal compact" id="btn-inv-pin-watch">
                <svg class="icon-13"><use href="#ic-pin"></use></svg>
                <span id="inv-pin-label">Pin to Watchlist</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-add-portfolio">
                <svg class="icon-13"><use href="#ic-plus"></use></svg>
                <span>Add to Portfolio</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-open-masters">
                <svg class="icon-13"><use href="#ic-award"></use></svg>
                <span>SEC 13F &amp; Factors</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-open-quant" ${isAdv ? "" : "hidden"}>
                <svg class="icon-13"><use href="#ic-terminal"></use></svg>
                <span>Quant Backtest</span>
              </button>
            </div>
          </div>
        </div>

        <div class="factor-grades-grid" id="inv-factor-grades"></div>

        <div class="investor-main-grid">
          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <h2 class="card-title" id="inv-chart-title">Price Action, Support/Resistance &amp; Multi-Indicator Panes</h2>
                <div class="legend-strip">
                  <span class="leg-chip"><i class="dot" style="background:#22d3ee"></i>20D EMA</span>
                  <span class="leg-chip"><i class="dot" style="background:#38bdf8"></i>50D Trend</span>
                  <span class="leg-chip"><i class="dot" style="background:#f59e0b"></i>120D Macro</span>
                  <span class="leg-chip"><i class="dot" style="background:#7aa7f7"></i>Resistance</span>
                  <span class="leg-chip"><i class="dot dot-primary"></i>Support</span>
                  <span class="leg-chip"><i class="dot dot-neg"></i>Protective Stop</span>
                </div>
              </div>
              <div class="chart-toolbar" style="flex-wrap:wrap;gap:8px;">
                <div class="seg-control compact" id="inv-pane-toggles" title="Toggle Technical Overlays &amp; Lower Indicator Sub-Panes">
                  <button type="button" class="seg-item ${state.investorShowTrends ? "active" : ""}" data-ipane="trends">MAs</button>
                  <button type="button" class="seg-item ${panes.bollinger ? "active" : ""}" data-ipane="bollinger">Bollinger</button>
                  <button type="button" class="seg-item ${panes.volume ? "active" : ""}" data-ipane="volume">Volume + 20D Avg</button>
                  <button type="button" class="seg-item ${panes.rsi ? "active" : ""}" data-ipane="rsi">RSI (14)</button>
                  <button type="button" class="seg-item ${panes.macd ? "active" : ""}" data-ipane="macd">MACD</button>
                </div>
                <div class="seg-control compact" id="inv-chart-range">
                  ${["1M", "3M", "6M", "1Y", "ALL"]
                    .map(
                      (r) =>
                        `<button type="button" class="seg-item ${
                          state.investorChartRange === r ? "active" : ""
                        }" data-irange="${r}">${r}</button>`
                    )
                    .join("")}
                </div>
              </div>
            </div>

            <div class="inspector-bar" id="inv-chart-hud">
              Hover any candle to inspect OHLC, Volume vs. 20D Average, Wilder RSI (14), and MACD (12, 26, 9) momentum.
            </div>

            <div class="tv-chart-wrap investor-chart-height" id="inv-chart-wrap" data-drag-mode="zoom">
              <div id="tv-investor-chart" class="tv-container"></div>
              <div class="zoom-marquee-box" id="inv-zoom-marquee" hidden>
                <span class="zoom-marquee-badge" id="inv-zoom-badge"></span>
              </div>
              <div class="chart-gesture-hint">Drag across chart to zoom · Scroll at cursor · Pinch on mobile · Double-click to reset · Lower panes: Volume, RSI (30/50/70) &amp; MACD</div>
            </div>
          </div>

          <div class="investor-side-stack">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Support, Resistance &amp; Action Zones</h2>
                  <span class="card-subtitle">Swing-pivot ceilings, demand floors &amp; ATR stop levels</span>
                </div>
              </div>
              <div class="zones-list">
                <div class="zone-row"><div><strong>Major 52W / Extension Ceiling</strong><span>Upper structural supply target</span></div><span class="mono-val zone-val" id="inv-zone-major-res">$—</span></div>
                <div class="zone-row"><div><strong>Immediate Resistance</strong><span>Breakout trigger ceiling</span></div><span class="mono-val zone-val" id="inv-zone-res">$—</span></div>
                <div class="zone-row highlight-acc"><div><strong>Accumulation Zone</strong><span>Staged pullback entry band</span></div><span class="mono-val zone-val positive" id="inv-zone-acc">$— – $—</span></div>
                <div class="zone-row"><div><strong>Primary Support Floor</strong><span>Prior demand / flipped breakout floor</span></div><span class="mono-val zone-val" id="inv-zone-sup">$—</span></div>
                <div class="zone-row"><div><strong>Protective Stop</strong><span>ATR thesis invalidation guardrail</span></div><span class="mono-val zone-val negative" id="inv-zone-stop">$—</span></div>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Fundamentals &amp; Key Ratios</h2>
                  <span class="card-subtitle">Live valuation, profitability &amp; balance sheet</span>
                </div>
              </div>
              <div class="fund-metrics-grid" id="inv-fundamentals-grid"></div>
            </div>
          </div>
        </div>

        <div class="surface-card" id="inv-technical-guide-card">
          <div class="card-header" style="flex-wrap:wrap;gap:10px;">
            <div>
              <div class="route-breadcrumb">TECHNICAL TREND, VOLUME &amp; SUPPORT / RESISTANCE GUIDE</div>
              <h2 class="card-title">What Volume, MACD, RSI &amp; Price Levels Signal Right Now</h2>
              <span class="card-subtitle" id="inv-tg-overall-summary">Evaluating multi-indicator trend direction and prior support/resistance breakouts...</span>
            </div>
            <span class="badge" id="inv-tg-overall-badge" style="font-size:12px;padding:5px 11px;">EVALUATING TREND</span>
          </div>

          <div style="padding:14px 16px;display:flex;flex-direction:column;gap:14px;">
            <div class="info-callout" id="inv-sr-callout" style="display:flex;flex-direction:column;gap:6px;">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span class="badge" id="inv-sr-badge">STRUCTURE CHECK</span>
                  <strong id="inv-sr-headline" style="font-size:13.5px;">Checking prior 20-day &amp; 60-day support and resistance pivots...</strong>
                </div>
                <span class="mono-val" id="inv-sr-pivots" style="font-size:11.5px;color:var(--text-secondary)">Prior Sup: $— · Prior Res: $—</span>
              </div>
              <div id="inv-sr-instruction" style="font-size:12.5px;line-height:1.55;color:var(--text-primary)">—</div>
            </div>

            <div class="portfolio-council-grid" id="inv-indicator-guide-grid"></div>
          </div>
        </div>

        <div class="surface-card" id="inv-advanced-strip" ${isAdv ? "" : "hidden"}>
          <div class="card-header">
            <div>
              <h2 class="card-title">Advanced Mode — Technical Telemetry &amp; Extended Multiples</h2>
              <span class="card-subtitle">Point-in-time momentum oscillators, volatility regime, and revenue multiples</span>
            </div>
            <button type="button" class="btn-tonal compact" id="btn-inv-adv-to-quant">
              <svg class="icon-13"><use href="#ic-terminal"></use></svg>
              <span>Open Full T+1 Backtest in Pure Quant Lab</span>
            </button>
          </div>
          <div class="kpi-grid" id="inv-adv-metrics-row" style="padding:12px 15px;"></div>
        </div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header"><div><h2 class="card-title">Bull Case &amp; Positive Drivers</h2><span class="card-subtitle">Why fundamentals and price structure support ownership</span></div></div>
            <ul class="thesis-list bull" id="inv-bull-list"></ul>
          </div>
          <div class="surface-card">
            <div class="card-header"><div><h2 class="card-title">Key Risks &amp; Watchpoints</h2><span class="card-subtitle">Valuation, trend, or volatility risks to monitor</span></div></div>
            <ul class="thesis-list bear" id="inv-bear-list"></ul>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">10 Quantitative Factor Disciplines on <span id="inv-guru-sym">—</span></h2>
              <span class="card-subtitle">Evaluated across 10 pure mathematical factor frameworks (Quality Moat, Deep Value, GARP, Macro Trend, ROC Inflection, Margin Scale, Dividend Yield, Min-Variance, OU Mean-Reversion &amp; All-Weather)</span>
            </div>
            <a href="/institutions" class="btn-tonal compact" data-route="institutions">Open Live SEC 13F &amp; Factor Hub</a>
          </div>
          <div class="guru-mini-grid" id="inv-guru-mini-grid"></div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Live News &amp; Catalyst Sentiment</h2>
              <span class="card-subtitle">Real-time headlines scored for earnings, growth, upgrade, and regulatory catalysts</span>
            </div>
            <span class="badge badge-pass" id="inv-news-tape-badge">Balanced Tape</span>
          </div>
          <div class="news-feed-grid" id="inv-news-list"></div>
        </div>
      </section>
    `;
  }

  function renderHudForTimestamp(ts) {
    const hud = $("inv-chart-hud");
    const bar = candleByTs.get(ts);
    if (!hud || !bar) return;

    const vma = volMaByTs.get(ts) || 0;
    const relV = vma > 0 && bar.volume > 0 ? `${(bar.volume / vma).toFixed(2)}x avg` : "";
    const rsi = rsiByTs.get(ts);
    const macd = macdByTs.get(ts);
    const chgPct = bar.open > 0 ? ((bar.close - bar.open) / bar.open) * 100 : 0;
    const chgCls = chgPct >= 0 ? "positive" : "negative";

    const items = [
      `<span class="insp-item"><span class="insp-k">Date</span><span class="insp-v">${fmtTime(ts)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">O</span><span class="insp-v">${fmtPrice(bar.open)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">H</span><span class="insp-v">${fmtPrice(bar.high)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">L</span><span class="insp-v">${fmtPrice(bar.low)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">C</span><span class="insp-v ${chgCls}">${fmtPrice(bar.close)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">Vol</span><span class="insp-v">${fmtVol(bar.volume)}${relV ? ` (${relV})` : ""}</span></span>`,
    ];
    if (rsi != null) {
      const rState = rsi >= 70 ? "Overbought" : rsi <= 33 ? "Oversold" : rsi >= 53 ? "Upward" : rsi < 45 ? "Downward" : "Neutral";
      items.push(
        `<span class="insp-item"><span class="insp-k">RSI 14</span><span class="insp-v">${rsi.toFixed(1)} (${rState})</span></span>`
      );
    }
    if (macd) {
      const mCls = macd.hist >= 0 ? "positive" : "negative";
      items.push(
        `<span class="insp-item"><span class="insp-k">MACD</span><span class="insp-v ${mCls}">${macd.line.toFixed(2)} / Sig ${macd.sig.toFixed(2)} (Hist ${macd.hist >= 0 ? "+" : ""}${macd.hist.toFixed(2)})</span></span>`
      );
    }
    hud.innerHTML = items.join("");
  }

  function buildInvestorChart() {
    const LWC = getLwc();
    const chartEl = $("tv-investor-chart");
    const wrapEl = $("inv-chart-wrap");
    if (!chartEl || !wrapEl) return;

    if (detachPinch) {
      detachPinch();
      detachPinch = null;
    }
    if (detachDragZoom) {
      detachDragZoom();
      detachDragZoom = null;
    }
    if (chart) {
      chart.remove();
      chart = null;
    }
    priceLines = [];
    rsiGuideLines = [];

    const panes = state.investorPanes || {};
    const subCount = (panes.volume ? 1 : 0) + (panes.rsi ? 1 : 0) + (panes.macd ? 1 : 0);
    wrapEl.style.height = `${380 + subCount * 105}px`;

    chartEl.innerHTML = "";
    chart = LWC.createChart(chartEl, tvThemeOptions(false));

    candleSeries = chart.addSeries(
      LWC.CandlestickSeries,
      {
        upColor: posHex(),
        downColor: negHex(),
        borderUpColor: posHex(),
        borderDownColor: negHex(),
        wickUpColor: posHex(),
        wickDownColor: negHex(),
      },
      0
    );
    ema20Series = chart.addSeries(
      LWC.LineSeries,
      {
        color: "#22d3ee",
        lineWidth: 1.5,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.investorShowTrends,
      },
      0
    );
    sma50 = chart.addSeries(
      LWC.LineSeries,
      {
        color: "#38bdf8",
        lineWidth: 1.9,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.investorShowTrends,
      },
      0
    );
    sma120 = chart.addSeries(
      LWC.LineSeries,
      {
        color: "#f59e0b",
        lineWidth: 1.8,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.investorShowTrends,
      },
      0
    );
    bbUpperSeries = chart.addSeries(
      LWC.LineSeries,
      {
        color: "rgba(148, 163, 184, 0.55)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: Boolean(panes.bollinger),
      },
      0
    );
    bbLowerSeries = chart.addSeries(
      LWC.LineSeries,
      {
        color: "rgba(148, 163, 184, 0.55)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: Boolean(panes.bollinger),
      },
      0
    );
    markersPlugin = LWC.createSeriesMarkers(candleSeries, []);

    let paneIdx = 1;
    const stretch = [3.25];

    if (panes.volume) {
      volumeSeries = chart.addSeries(
        LWC.HistogramSeries,
        {
          priceFormat: { type: "volume" },
          priceLineVisible: false,
          lastValueVisible: false,
        },
        paneIdx
      );
      volMaSeries = chart.addSeries(
        LWC.LineSeries,
        {
          color: "#f59e0b",
          lineWidth: 1.4,
          priceFormat: { type: "volume" },
          priceLineVisible: false,
          lastValueVisible: false,
        },
        paneIdx
      );
      paneIdx += 1;
      stretch.push(0.85);
    } else {
      volumeSeries = null;
      volMaSeries = null;
    }

    if (panes.rsi) {
      rsiSeries = chart.addSeries(
        LWC.LineSeries,
        {
          color: "#f59e0b",
          lineWidth: 1.6,
          priceLineVisible: false,
        },
        paneIdx
      );
      rsiGuideLines = [
        rsiSeries.createPriceLine({
          price: 70,
          color: "rgba(239, 68, 68, 0.55)",
          lineWidth: 1,
          lineStyle: LWC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "OB 70",
        }),
        rsiSeries.createPriceLine({
          price: 50,
          color: "rgba(148, 163, 184, 0.4)",
          lineWidth: 1,
          lineStyle: LWC.LineStyle.Dotted,
          axisLabelVisible: false,
          title: "",
        }),
        rsiSeries.createPriceLine({
          price: 30,
          color: "rgba(34, 197, 94, 0.55)",
          lineWidth: 1,
          lineStyle: LWC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "OS 30",
        }),
      ];
      paneIdx += 1;
      stretch.push(0.95);
    } else {
      rsiSeries = null;
    }

    if (panes.macd) {
      macdHistSeries = chart.addSeries(
        LWC.HistogramSeries,
        { priceLineVisible: false, lastValueVisible: false },
        paneIdx
      );
      macdLineSeries = chart.addSeries(
        LWC.LineSeries,
        { color: "#38bdf8", lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false },
        paneIdx
      );
      macdSigSeries = chart.addSeries(
        LWC.LineSeries,
        { color: "#fb923c", lineWidth: 1.35, priceLineVisible: false, lastValueVisible: false },
        paneIdx
      );
      paneIdx += 1;
      stretch.push(1.05);
    } else {
      macdHistSeries = null;
      macdLineSeries = null;
      macdSigSeries = null;
    }

    if (typeof chart.panes === "function") {
      const pList = chart.panes();
      stretch.forEach((f, idx) => pList[idx]?.setStretchFactor?.(f));
    }

    chart.subscribeCrosshairMove((param) => {
      if (param?.time) {
        renderHudForTimestamp(Number(param.time));
      } else if (state.investorDossier?.candles?.length) {
        const last = state.investorDossier.candles[state.investorDossier.candles.length - 1];
        renderHudForTimestamp(last.timestamp);
      }
    });

    detachDragZoom = attachRubberBandDragZoom({
      wrapEl,
      marqueeEl: $("inv-zoom-marquee"),
      badgeEl: $("inv-zoom-badge"),
      getChart: () => chart,
      getCandles: () => state.investorDossier?.candles || [],
      isZoomMode: () => true,
      onZoomApplied: () => {
        document
          .querySelectorAll("#inv-chart-range .seg-item")
          .forEach((b) => b.classList.remove("active"));
      },
      onResetZoom: () => applyChartRange("ALL"),
    });

    detachPinch = attachTwoFingerPinchZoom(
      chartEl,
      () => chart,
      () => state.investorDossier?.candles?.length || 0
    );
  }

  function applyChartRange(code) {
    state.investorChartRange = code;
    document
      .querySelectorAll("#inv-chart-range .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.irange === code));

    const candles = state.investorDossier?.candles;
    if (!chart || !candles || candles.length === 0) return;

    if (code === "ALL") {
      chart.timeScale().fitContent();
      return;
    }
    const lastTs = candles[candles.length - 1].timestamp;
    const days = code === "1M" ? 31 : code === "3M" ? 92 : code === "6M" ? 183 : 366;
    const cutoff = lastTs - days * 86400;
    let idx = candles.findIndex((c) => c.timestamp >= cutoff);
    if (idx < 0) idx = 0;
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, idx - 1),
      to: candles.length + 2,
    });
  }

  function populateChart(d) {
    const LWC = getLwc();
    if (!chart || !candleSeries || !d.candles?.length) return;

    candleByTs.clear();
    volMaByTs.clear();
    rsiByTs.clear();
    macdByTs.clear();

    for (const c of d.candles) candleByTs.set(c.timestamp, c);
    for (const [t, v] of d.volume_ma_20_series || []) volMaByTs.set(t, v);
    for (const [t, v] of d.rsi_14_series || []) rsiByTs.set(t, v);

    const mLineMap = new Map(d.macd_line_series || []);
    const mSigMap = new Map(d.macd_signal_series || []);
    for (const [t, h] of d.macd_hist_series || []) {
      macdByTs.set(t, {
        line: mLineMap.get(t) ?? 0,
        sig: mSigMap.get(t) ?? 0,
        hist: h,
      });
    }

    const tg = d.technical_guide || {};
    $("inv-chart-title").textContent = `${d.symbol} — Price Structure, Support/Resistance, Volume, RSI & MACD`;

    candleSeries.applyOptions({
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    candleSeries.setData(
      d.candles.map((c) => ({
        time: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    ema20Series?.setData((d.ema_20_series || []).map(([time, value]) => ({ time, value })));
    sma50?.setData((d.sma_50_series || []).map(([time, value]) => ({ time, value })));
    sma120?.setData((d.sma_120_series || []).map(([time, value]) => ({ time, value })));
    bbUpperSeries?.setData(
      (d.bollinger_upper_series || []).map(([time, value]) => ({ time, value }))
    );
    bbLowerSeries?.setData(
      (d.bollinger_lower_series || []).map(([time, value]) => ({ time, value }))
    );

    ema20Series?.applyOptions({ visible: state.investorShowTrends });
    sma50?.applyOptions({ visible: state.investorShowTrends });
    sma120?.applyOptions({ visible: state.investorShowTrends });
    bbUpperSeries?.applyOptions({ visible: Boolean(state.investorPanes?.bollinger) });
    bbLowerSeries?.applyOptions({ visible: Boolean(state.investorPanes?.bollinger) });

    if (volumeSeries) {
      volumeSeries.setData(
        d.candles.map((c) => ({
          time: c.timestamp,
          value: c.volume,
          color: c.close >= c.open ? posAlpha(0.48) : negAlpha(0.48),
        }))
      );
      volMaSeries?.setData((d.volume_ma_20_series || []).map(([time, value]) => ({ time, value })));
    }
    if (rsiSeries) {
      rsiSeries.setData((d.rsi_14_series || []).map(([time, value]) => ({ time, value })));
    }
    if (macdHistSeries) {
      macdHistSeries.setData(
        (d.macd_hist_series || []).map(([time, value]) => ({
          time,
          value,
          color: value >= 0 ? posAlpha(0.68) : negAlpha(0.68),
        }))
      );
      macdLineSeries?.setData((d.macd_line_series || []).map(([time, value]) => ({ time, value })));
      macdSigSeries?.setData(
        (d.macd_signal_series || []).map(([time, value]) => ({ time, value }))
      );
    }

    if (markersPlugin) {
      const markers = [];
      if (tg.event_bar_timestamp && tg.event_marker_label) {
        const isBullBreak = tg.sr_status_code === "PRIOR_RESISTANCE_BROKEN";
        markers.push({
          time: tg.event_bar_timestamp,
          position: isBullBreak ? "belowBar" : "aboveBar",
          color: isBullBreak ? posHex() : negHex(),
          shape: isBullBreak ? "arrowUp" : "arrowDown",
          text: tg.event_marker_label,
        });
      }
      markersPlugin.setMarkers(markers);
    }

    for (const pl of priceLines) {
      try {
        candleSeries.removePriceLine(pl);
      } catch (_) {}
    }

    const supTitle =
      tg.sr_status_code === "PRIOR_RESISTANCE_BROKEN"
        ? "BROKEN RES -> SUP"
        : "SUPPORT";
    const resTitle =
      tg.sr_status_code === "PRIOR_SUPPORT_BROKEN"
        ? "BROKEN SUP -> RES"
        : "RESISTANCE";

    priceLines = [
      candleSeries.createPriceLine({
        price: d.price_zones.resistance_level,
        color: "#7aa7f7",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: resTitle,
      }),
      candleSeries.createPriceLine({
        price: d.price_zones.support_level,
        color: posHex(),
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: supTitle,
      }),
      candleSeries.createPriceLine({
        price: d.price_zones.protective_stop,
        color: negHex(),
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dotted,
        axisLabelVisible: true,
        title: "STOP",
      }),
    ];

    renderHudForTimestamp(d.candles[d.candles.length - 1].timestamp);
    applyChartRange(state.investorChartRange);
  }

  function renderTechnicalGuide(d) {
    const tg = d.technical_guide;
    if (!tg || !$("inv-technical-guide-card")) return;

    if ($("inv-tg-overall-badge")) {
      $("inv-tg-overall-badge").textContent = tg.overall_direction || "EVALUATED";
      $("inv-tg-overall-badge").className = `badge ${toneToBadgeClass(tg.overall_tone)}`;
    }
    if ($("inv-tg-overall-summary")) {
      $("inv-tg-overall-summary").textContent = tg.overall_summary || "";
    }
    if ($("inv-sr-badge")) {
      $("inv-sr-badge").textContent = tg.sr_status_badge || "PRICE STRUCTURE";
      $("inv-sr-badge").className = `badge ${toneToBadgeClass(tg.sr_tone)}`;
    }
    if ($("inv-sr-headline")) {
      $("inv-sr-headline").textContent = tg.sr_headline || "";
    }
    if ($("inv-sr-instruction")) {
      $("inv-sr-instruction").textContent = tg.sr_instruction || "";
    }
    if ($("inv-sr-pivots")) {
      $("inv-sr-pivots").textContent = `Prior 20D Support: ${fmtPrice(
        tg.prior_support
      )} · Prior 20D Resistance: ${fmtPrice(tg.prior_resistance)}`;
    }

    const grid = $("inv-indicator-guide-grid");
    if (grid) {
      grid.innerHTML = (tg.indicator_signals || [])
        .map(
          (sig) => `
          <div class="pc-verdict-card">
            <div class="pc-head" style="gap:6px;flex-wrap:wrap;">
              <strong>${escapeHtml(sig.indicator)}</strong>
              <span class="badge ${toneToBadgeClass(sig.tone)}">${escapeHtml(sig.direction_badge)}</span>
            </div>
            <div class="mono-val" style="font-size:11px;color:var(--accent-primary);margin-top:2px;">${escapeHtml(
              sig.reading
            )}</div>
            <div class="pc-feedback" style="margin-top:6px;">${escapeHtml(sig.guidance)}</div>
          </div>`
        )
        .join("");
    }
  }

  function renderDossier(d) {
    if (!d || !$("inv-symbol")) return;
    const f = d.fundamentals || {};

    $("inv-kind-badge").textContent = d.security_kind;
    $("inv-universe-badge").textContent = d.universe;
    $("inv-issuer-badge").textContent = d.issuer_or_industry;

    const earnEl = $("inv-earnings-badge");
    if (f.next_earnings_date) {
      earnEl.hidden = false;
      earnEl.textContent = `Next Earnings: ${f.next_earnings_date}`;
    } else if (f.div_ex_date) {
      earnEl.hidden = false;
      earnEl.textContent = `Ex-Div Date: ${f.div_ex_date}`;
    } else {
      earnEl.hidden = true;
    }

    $("inv-symbol").textContent = d.symbol;
    $("inv-name").textContent = d.name;
    $("inv-last-price").textContent = fmtPrice(d.last_price);

    const chgEl = $("inv-day-chg");
    chgEl.textContent = `${fmtPct(d.day_change_pct)} (1D)`;
    chgEl.className = `dossier-chg ${d.day_change_pct >= 0 ? "pos" : "neg"}`;

    const setPerf = (id, val) => {
      const el = $(id);
      if (!el) return;
      el.textContent = fmtPct(val);
      el.className = val >= 0 ? "positive" : "negative";
    };
    setPerf("inv-ret-20d", d.return_20d_pct);
    setPerf("inv-ret-60d", d.return_60d_pct);
    setPerf("inv-ret-1y", d.return_1y_pct);
    if ($("inv-fractal-chip")) {
      const hVal = (d.hurst_exponent ?? 0.5).toFixed(2);
      const erVal = (d.efficiency_ratio ?? 0.35).toFixed(2);
      $("inv-fractal-chip").textContent = `H ${hVal} · ER ${erVal}`;
    }

    $("inv-52w-low").textContent = fmtPrice(d.low_52w);
    $("inv-52w-high").textContent = fmtPrice(d.high_52w);
    $("inv-52w-pct-label").textContent = `${d.range_52w_pct.toFixed(0)}% of 52-Week Range`;
    $("inv-52w-fill").style.width = `${d.range_52w_pct.toFixed(1)}%`;
    $("inv-52w-thumb").style.left = `${d.range_52w_pct.toFixed(1)}%`;

    const isBuy = d.overall_verdict.includes("BUY");
    const isBad = d.overall_verdict === "CAUTIOUS" || d.overall_verdict === "AVOID";
    $("inv-verdict-card").className = `dossier-verdict-box ${
      isBuy ? "verdict-buy" : isBad ? "verdict-cautious" : "verdict-hold"
    }`;
    $("inv-overall-score").textContent = `${d.overall_score.toFixed(0)} / 100`;
    $("inv-overall-verdict").textContent = d.overall_verdict;
    $("inv-overall-verdict").className = `verdict-banner-label ${isBuy ? "positive" : isBad ? "negative" : ""}`;
    $("inv-headline-thesis").textContent = d.headline_thesis;
    $("inv-pin-label").textContent = state.watchlist.includes(d.symbol)
      ? "Pinned in Watchlist"
      : "Pin to Watchlist";

    $("inv-factor-grades").innerHTML = (d.factor_grades || [])
      .map(
        (fg) => `
        <div class="factor-grade-card">
          <div class="fg-top">
            <span class="fg-name">${escapeHtml(fg.factor)}</span>
            <span class="grade-pill ${gradeCssClass(fg.grade)}">${escapeHtml(fg.grade)}</span>
          </div>
          <div class="fg-bar"><div class="fg-bar-fill" style="width:${Math.min(100, Math.max(10, fg.score)).toFixed(0)}%"></div></div>
          <div class="fg-summary">${escapeHtml(fg.summary)}</div>
        </div>`
      )
      .join("");

    const pz = d.price_zones;
    if ($("inv-zone-major-res")) {
      $("inv-zone-major-res").textContent = fmtPrice(
        pz.major_resistance_level ?? pz.resistance_level
      );
    }
    $("inv-zone-res").textContent = fmtPrice(pz.resistance_level);
    $("inv-zone-acc").textContent = `${fmtPrice(pz.accumulation_low)} – ${fmtPrice(pz.accumulation_high)}`;
    $("inv-zone-sup").textContent = fmtPrice(pz.support_level);
    $("inv-zone-stop").textContent = fmtPrice(pz.protective_stop);

    renderTechnicalGuide(d);

    const isFund =
      d.security_kind === "Mutual Fund" ||
      d.security_kind === "Exchange-Traded Fund" ||
      d.security_kind === "Passive ETF";
    const isCrypto = d.security_kind === "Digital Asset";
    const fundItems = isCrypto
      ? [
          ["Asset Class", "24/7 Spot Digital Asset"],
          ["Annualized Vol", `${d.annualized_volatility_pct.toFixed(1)}%`],
          ["52W High", fmtPrice(d.high_52w)],
          ["52W Low", fmtPrice(d.low_52w)],
          ["60-Day Trend", fmtPct(d.return_60d_pct)],
          ["1-Year Return", fmtPct(d.return_1y_pct)],
        ]
      : isFund
      ? [
          ["Vehicle Structure", d.security_kind],
          ["Fund Sponsor", d.issuer_or_industry],
          ["Dividend / Dist. Yield", f.dividend_yield_pct != null ? `${f.dividend_yield_pct.toFixed(2)}%` : "—"],
          ["Net Assets / Cap", f.market_cap_view || "Institutional Basket"],
          ["Market Beta", f.beta != null ? f.beta.toFixed(2) : "1.00"],
          ["Annualized Vol", `${d.annualized_volatility_pct.toFixed(1)}%`],
          ["Trailing P/E", f.trailing_pe != null ? `${f.trailing_pe.toFixed(1)}x` : "Index Basket"],
          ["1-Year Return", fmtPct(d.return_1y_pct)],
        ]
      : [
          ["Market Cap", f.market_cap_view || "Listed Equity"],
          ["Trailing / Fwd P/E", f.trailing_pe != null || f.forward_pe != null ? `${f.trailing_pe != null ? f.trailing_pe.toFixed(1) : "—"}x / ${f.forward_pe != null ? f.forward_pe.toFixed(1) : "—"}x` : "—"],
          ["Implied Fwd EPS Growth", d.implied_eps_growth_pct != null ? fmtPct(d.implied_eps_growth_pct) : "—"],
          ["GARP PEG Ratio", d.peg_ratio != null ? `${d.peg_ratio.toFixed(2)}x` : "—"],
          ["Gross / Net Margin", f.gross_margin_pct != null || f.net_margin_pct != null ? `${f.gross_margin_pct != null ? f.gross_margin_pct.toFixed(1) : "—"}% / ${f.net_margin_pct != null ? f.net_margin_pct.toFixed(1) : "—"}%` : "—"],
          ["Return on Equity (ROE)", f.roe_pct != null ? `${f.roe_pct.toFixed(1)}%` : "—"],
          ["Debt / Equity", f.debt_to_equity_pct != null ? `${f.debt_to_equity_pct.toFixed(1)}%` : "—"],
          ["Dividend Yield & Beta", `${f.dividend_yield_pct != null ? `${f.dividend_yield_pct.toFixed(2)}%` : "0.00%"} · Beta ${f.beta != null ? f.beta.toFixed(2) : "—"}`],
        ];

    $("inv-fundamentals-grid").innerHTML = fundItems
      .map(([label, val]) => `<div class="fund-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(val)}</strong></div>`)
      .join("");

    $("inv-adv-metrics-row").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Regime Classification</div><div class="kpi-value" style="font-size:15px">${escapeHtml(d.regime_label)}</div><div class="kpi-sub">Point-in-time structural state</div></div>
      <div class="kpi-card"><div class="kpi-label">Wilder RSI (14)</div><div class="kpi-value" style="font-size:15px">${d.rsi_14.toFixed(1)}</div><div class="kpi-sub">${d.rsi_14 >= 70 ? "Overbought momentum" : d.rsi_14 <= 34 ? "Oversold setup" : "Balanced momentum"}</div></div>
      <div class="kpi-card"><div class="kpi-label">Fractal Hurst, Kaufman ER &amp; OU</div><div class="kpi-value" style="font-size:15px">H ${(d.hurst_exponent ?? 0.5).toFixed(2)} · ER ${(d.efficiency_ratio ?? 0.35).toFixed(2)} · ${(d.half_life_bars ?? 40).toFixed(0)}B</div><div class="kpi-sub">${(d.hurst_exponent ?? 0.5) >= 0.54 ? "Persistent fractal trend" : (d.hurst_exponent ?? 0.5) <= 0.46 ? "Anti-persistent reversion" : "Balanced efficiency walk"}</div></div>
      <div class="kpi-card"><div class="kpi-label">Annualized Volatility</div><div class="kpi-value" style="font-size:15px">${d.annualized_volatility_pct.toFixed(1)}%</div><div class="kpi-sub">30-session realized sigma</div></div>
      <div class="kpi-card"><div class="kpi-label">Price / Sales (TTM / Fwd)</div><div class="kpi-value" style="font-size:15px">${f.price_to_sales != null ? `${f.price_to_sales.toFixed(2)}x` : "—"} / ${f.forward_price_to_sales != null ? `${f.forward_price_to_sales.toFixed(2)}x` : "—"}</div><div class="kpi-sub">Revenue TTM: ${escapeHtml(f.revenue_ttm || "—")}</div></div>
      <div class="kpi-card"><div class="kpi-label">EPS (Trailing / Forward)</div><div class="kpi-value" style="font-size:15px">${f.trailing_eps != null ? `$${f.trailing_eps.toFixed(2)}` : "—"} &rarr; ${f.forward_eps != null ? `$${f.forward_eps.toFixed(2)}` : "—"}</div><div class="kpi-sub">Consensus earnings trajectory</div></div>
    `;

    $("inv-bull-list").innerHTML = (d.bull_case || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
    $("inv-bear-list").innerHTML = (d.bear_risks || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");

    $("inv-guru-sym").textContent = d.symbol;
    const guruWrap = $("inv-guru-mini-grid");
    guruWrap.innerHTML = "";
    for (const g of d.factor_disciplines || []) {
      const bCls = g.conviction_score >= 75 ? "badge-pass" : g.conviction_score >= 55 ? "badge-warn" : "badge-fail";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "guru-mini-card";
      btn.innerHTML = `
        <div class="gmc-top"><span class="gmc-name">${escapeHtml(g.title)}</span><span class="gmc-score">${g.conviction_score.toFixed(0)}</span></div>
        <span class="gmc-style">${escapeHtml(g.category)}</span>
        <span class="badge ${bCls}">${escapeHtml(g.verdict)}</span>
      `;
      btn.addEventListener("click", async () => {
        state.selectedDisciplineId = g.id;
        await navigateTo("institutions");
      });
      guruWrap.appendChild(btn);
    }

    const tapeEl = $("inv-news-tape-badge");
    tapeEl.textContent = d.news_sentiment_label;
    tapeEl.className = `badge ${
      d.news_sentiment_label.includes("Positive")
        ? "badge-pass"
        : d.news_sentiment_label.includes("Headwind")
        ? "badge-fail"
        : "badge-warn"
    }`;

    const newsEl = $("inv-news-list");
    if (!d.news_items?.length) {
      newsEl.innerHTML = `<div class="empty-cell" style="grid-column:1/-1">No recent breaking headlines for ${escapeHtml(d.symbol)} — rating is driven by price structure and fundamental ratios.</div>`;
    } else {
      newsEl.innerHTML = d.news_items
        .map((n) => {
          const sCls = n.sentiment_label === "Bullish Catalyst" ? "badge-pass" : n.sentiment_label === "Risk / Headwind" ? "badge-fail" : "";
          return `
            <a class="news-card" href="${escapeHtml(safeHttpUrl(n.url))}" target="_blank" rel="noopener noreferrer">
              <div>
                <div class="news-card-meta">
                  <span><strong>${escapeHtml(n.source)}</strong> · ${escapeHtml(n.published_at || "Recent")}</span>
                  <span class="badge ${sCls}">${escapeHtml(n.sentiment_label)}</span>
                </div>
                <div class="news-card-title mt-8">${escapeHtml(n.title)}</div>
                ${n.summary ? `<div class="news-card-sum mt-8">${escapeHtml(n.summary)}</div>` : ""}
              </div>
              <div style="font-size:11px;color:var(--accent-primary);display:inline-flex;align-items:center;gap:4px">
                <span>Read full article</span>
                <svg class="icon-13"><use href="#ic-external"></use></svg>
              </div>
            </a>`;
        })
        .join("");
    }

    populateChart(d);
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      const chartEl = $("tv-investor-chart");
      buildInvestorChart();

      onResize = () => {
        if (chart && chartEl.clientWidth > 0 && chartEl.clientHeight > 0) {
          chart.resize(chartEl.clientWidth, chartEl.clientHeight);
        }
      };
      window.addEventListener("resize", onResize);

      $("btn-inv-pin-watch").addEventListener("click", () => {
        toggleWatchlistPin(state.symbol);
        showToast(
          state.watchlist.includes(state.symbol)
            ? `Pinned ${state.symbol} to Watchlist`
            : `Removed ${state.symbol} from Watchlist`
        );
      });
      $("btn-inv-add-portfolio").addEventListener("click", () => {
        addSymbolToPortfolio(state.symbol);
        showToast(`Added ${state.symbol} to Portfolio basket`);
      });
      $("btn-inv-open-masters").addEventListener("click", () => navigateTo("institutions"));
      $("btn-inv-open-quant").addEventListener("click", async () => {
        await setExperienceMode("quant", { navigateIfHidden: false });
        await navigateTo("terminal", { symbol: state.symbol });
      });
      $("btn-inv-adv-to-quant").addEventListener("click", async () => {
        await setExperienceMode("quant", { navigateIfHidden: false });
        await navigateTo("terminal", { symbol: state.symbol });
      });

      outlet.querySelectorAll("#inv-pane-toggles .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const key = btn.dataset.ipane;
          if (key === "trends") {
            state.investorShowTrends = !state.investorShowTrends;
            btn.classList.toggle("active", state.investorShowTrends);
            ema20Series?.applyOptions({ visible: state.investorShowTrends });
            sma50?.applyOptions({ visible: state.investorShowTrends });
            sma120?.applyOptions({ visible: state.investorShowTrends });
            return;
          }
          if (key === "bollinger") {
            state.investorPanes.bollinger = !state.investorPanes.bollinger;
            saveJsonStorage("oxide_inv_panes_v1", state.investorPanes);
            btn.classList.toggle("active", state.investorPanes.bollinger);
            bbUpperSeries?.applyOptions({ visible: state.investorPanes.bollinger });
            bbLowerSeries?.applyOptions({ visible: state.investorPanes.bollinger });
            return;
          }
          state.investorPanes[key] = !state.investorPanes[key];
          saveJsonStorage("oxide_inv_panes_v1", state.investorPanes);
          btn.classList.toggle("active", Boolean(state.investorPanes[key]));
          buildInvestorChart();
          if (state.investorDossier) populateChart(state.investorDossier);
          requestAnimationFrame(onResize);
        });
      });

      outlet.querySelectorAll("#inv-chart-range .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => applyChartRange(btn.dataset.irange));
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "theme" && chart && state.investorDossier) {
          buildInvestorChart();
          populateChart(state.investorDossier);
        }
        if (topic === "watchlist" && $("inv-pin-label")) {
          $("inv-pin-label").textContent = state.watchlist.includes(state.symbol)
            ? "Pinned in Watchlist"
            : "Pin to Watchlist";
        }
        if (topic === "experience_mode") {
          const adv = state.experienceMode !== "investor";
          if ($("inv-advanced-strip")) $("inv-advanced-strip").hidden = !adv;
          if ($("btn-inv-open-quant")) $("btn-inv-open-quant").hidden = !adv;
        }
      });

      if (state.investorDossier?.symbol === state.symbol) {
        renderDossier(state.investorDossier);
      } else {
        try {
          const d = await executeInvestorDossier();
          renderDossier(d);
        } catch (err) {
          if ($("inv-headline-thesis")) {
            $("inv-headline-thesis").textContent = `Research load error: ${err.message || err}`;
          }
        }
      }
      requestAnimationFrame(onResize);
    },

    async onSymbolChange() {
      const d = await executeInvestorDossier();
      renderDossier(d);
    },

    unmount() {
      if (detachPinch) detachPinch();
      if (detachDragZoom) detachDragZoom();
      if (unsubStore) unsubStore();
      if (onResize) window.removeEventListener("resize", onResize);
      if (chart) {
        chart.remove();
        chart = null;
      }
    },
  };
}
