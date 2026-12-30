import { attachRubberBandDragZoom, attachTwoFingerPinchZoom } from "../charts/gestures.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { mountAiBriefCard } from "../components/aiBriefCard.js";
import { addSymbolToPortfolio, toggleWatchlistPin } from "../components/shell.js";
import { executeInvestorDossier } from "../services/engine.js";
import { fetchCompanyFilings, fetchLiveSectorPeers } from "../services/liveIntel.js";
import { saveJsonStorage, state, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtIsoDate,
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

function formatCalendarCountdown(rawDateStr) {
  if (!rawDateStr) return "";
  const parsed = Date.parse(rawDateStr);
  if (!Number.isFinite(parsed)) return rawDateStr;
  const diffDays = Math.ceil((parsed - Date.now()) / 86_400_000);
  if (diffDays >= 0 && diffDays <= 180) {
    return `${rawDateStr} (${diffDays === 0 ? "Today" : `in ${diffDays}d`})`;
  }
  return rawDateStr;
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
  let contextReqSeq = 0;
  let activeFilingsPayload = null;
  let aiBriefCtrl = null;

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
              <span class="pill-tag" id="inv-div-badge" hidden>Ex-Div: —</span>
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

        <div id="inv-ai-brief-slot"></div>

        <div class="investor-main-grid">
          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <h2 class="card-title" id="inv-chart-title">Price Action, Support/Resistance &amp; Multi-Indicator Panes</h2>
                <span class="card-subtitle mono-val" id="inv-history-span">Loading full multi-year historical series...</span>
                <div class="legend-strip" style="margin-top:4px;">
                  <span class="leg-chip"><i class="dot" style="background:#22d3ee"></i>20D EMA</span>
                  <span class="leg-chip"><i class="dot" style="background:#38bdf8"></i>50D Trend</span>
                  <span class="leg-chip"><i class="dot" style="background:#f59e0b"></i>120D Macro</span>
                  <span class="leg-chip"><i class="dot" style="background:#7aa7f7"></i>Resistance</span>
                  <span class="leg-chip"><i class="dot dot-primary"></i>Support</span>
                  <span class="leg-chip"><i class="dot dot-neg"></i>Protective Stop</span>
                </div>
              </div>
              <div class="chart-toolbar" style="flex-wrap:wrap;gap:8px;">
                <div class="seg-control compact" id="inv-drag-mode-group" title="Switch mouse drag behavior between marquee zoom and smooth historical panning">
                  <button type="button" class="seg-item ${(state.investorDragMode || "zoom") === "zoom" ? "active" : ""}" data-idrag="zoom">Drag: Zoom</button>
                  <button type="button" class="seg-item ${state.investorDragMode === "pan" ? "active" : ""}" data-idrag="pan">Drag: Pan</button>
                </div>
                <div class="tool-cluster" role="group" aria-label="Historical Pan and Zoom">
                  <button type="button" class="tool-icon-btn" id="btn-inv-pan-left" title="Pan Earlier in History"><svg class="icon-15"><use href="#ic-chevron-left"></use></svg></button>
                  <button type="button" class="tool-icon-btn" id="btn-inv-zoom-in" title="Zoom In"><svg class="icon-15"><use href="#ic-zoom-in"></use></svg></button>
                  <button type="button" class="tool-icon-btn" id="btn-inv-zoom-out" title="Zoom Out"><svg class="icon-15"><use href="#ic-zoom-out"></use></svg></button>
                  <button type="button" class="tool-icon-btn" id="btn-inv-pan-right" title="Pan Forward"><svg class="icon-15"><use href="#ic-chevron-right"></use></svg></button>
                </div>
                <div class="seg-control compact" id="inv-pane-toggles" title="Toggle Technical Overlays &amp; Lower Indicator Sub-Panes">
                  <button type="button" class="seg-item ${state.investorShowTrends ? "active" : ""}" data-ipane="trends">MAs</button>
                  <button type="button" class="seg-item ${panes.bollinger ? "active" : ""}" data-ipane="bollinger">Bollinger</button>
                  <button type="button" class="seg-item ${panes.volume ? "active" : ""}" data-ipane="volume">Volume + 20D Avg</button>
                  <button type="button" class="seg-item ${panes.rsi ? "active" : ""}" data-ipane="rsi">RSI (14)</button>
                  <button type="button" class="seg-item ${panes.macd ? "active" : ""}" data-ipane="macd">MACD</button>
                </div>
                <div class="seg-control compact" id="inv-chart-range">
                  ${["1M", "3M", "6M", "YTD", "1Y", "3Y", "5Y", "10Y", "MAX"]
                    .map((r) => {
                      const cur = state.investorChartRange === "ALL" ? "MAX" : state.investorChartRange;
                      return `<button type="button" class="seg-item ${
                        cur === r ? "active" : ""
                      }" data-irange="${r}">${r}</button>`;
                    })
                    .join("")}
                </div>
              </div>
            </div>

            <div class="inspector-bar" id="inv-chart-hud">
              Hover any candle to inspect OHLC, Volume vs. 20D Average, Wilder RSI (14), and MACD (12, 26, 9) momentum.
            </div>

            <div class="tv-chart-wrap investor-chart-height" id="inv-chart-wrap" data-drag-mode="${state.investorDragMode || "zoom"}">
              <div id="tv-investor-chart" class="tv-container"></div>
              <button type="button" class="chart-reset-zoom-fab" id="btn-inv-reset-zoom" hidden>
                <svg class="icon-13"><use href="#ic-fit"></use></svg>
                <span>Reset Zoom</span>
              </button>
              <div class="zoom-marquee-box" id="inv-zoom-marquee" hidden>
                <span class="zoom-marquee-badge" id="inv-zoom-badge"></span>
              </div>
              <div class="chart-gesture-hint">Full multi-decade history preloaded · Pan left (wheel, Shift+drag, or Drag: Pan) · Drag to zoom · Pinch on mobile · Double-click for MAX</div>
            </div>
          </div>

          <div class="investor-side-stack">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Support, Resistance &amp; Action Zones</h2>
                  <span class="card-subtitle">Swing-pivot ceilings, demand floors &amp; ATR R-multiple math</span>
                </div>
                <span class="badge mono-val" id="inv-rr-pill" title="Reward-to-Risk Ratio from current price to immediate/major resistance vs. protective stop">R:R —</span>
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
                  <span class="card-subtitle" id="inv-fund-subtitle">Live valuation, revenue, EPS, profitability &amp; balance sheet</span>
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

        <div class="surface-card" id="inv-peers-card">
          <div class="card-header" style="flex-wrap:wrap;gap:10px;">
            <div>
              <div class="route-breadcrumb">LIVE RELATIVE VALUATION &amp; OPERATING BENCHMARK</div>
              <h2 class="card-title">Sector Peer Comparison — <span id="inv-peers-sector-label">Live Peers</span></h2>
              <span class="card-subtitle">Dynamically discovered same-sector securities compared on live multiples, profitability, yield &amp; 52W range — click any row to inspect</span>
            </div>
          </div>
          <div class="table-scroll">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Security</th>
                  <th class="num">Live Price</th>
                  <th class="num">1D %</th>
                  <th class="num">Market Cap</th>
                  <th class="num">Fwd P/E</th>
                  <th class="num">ROE %</th>
                  <th class="num">Net Margin</th>
                  <th class="num">Div Yield</th>
                  <th class="num">52W Pos</th>
                </tr>
              </thead>
              <tbody id="inv-peers-tbody">
                <tr><td colspan="10" class="empty-cell">Discovering live sector peers...</td></tr>
              </tbody>
            </table>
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

        <div class="surface-card" id="inv-sec-filings-card">
          <div class="card-header" style="flex-wrap:wrap;gap:10px;">
            <div>
              <div class="route-breadcrumb">PRIMARY REGULATORY DISCLOSURES &amp; INSIDER OWNERSHIP</div>
              <h2 class="card-title">Live SEC EDGAR Filings (<span id="inv-filings-sym">—</span>)</h2>
              <span class="card-subtitle" id="inv-filings-meta">Fetching live 10-K, 10-Q, 8-K, Form 4, and Schedule 13D/13G filings from SEC EDGAR...</span>
            </div>
            <div class="seg-control compact" id="inv-filings-filter">
              ${[
                ["ALL", "All Filings"],
                ["PERIODIC", "10-K / 10-Q"],
                ["EVENTS", "8-K Events"],
                ["INSIDER", "Form 4 / 13D"],
              ]
                .map(
                  ([code, label]) =>
                    `<button type="button" class="seg-item ${
                      (state.investorFilingsFilter || "ALL") === code ? "active" : ""
                    }" data-ffilter="${code}">${label}</button>`
                )
                .join("")}
            </div>
          </div>
          <div class="table-scroll">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>Form</th>
                  <th>Filing Date</th>
                  <th>Report Period</th>
                  <th>Disclosure Category &amp; Items</th>
                  <th>EDGAR Document</th>
                </tr>
              </thead>
              <tbody id="inv-filings-tbody">
                <tr><td colspan="5" class="empty-cell">Querying live SEC EDGAR submissions...</td></tr>
              </tbody>
            </table>
          </div>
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
      `<span class="insp-item"><span class="insp-k">Date</span><span class="insp-v">${fmtTime(ts, "1d")}</span></span>`,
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
    chart = LWC.createChart(
      chartEl,
      tvThemeOptions((state.investorDragMode || "zoom") === "pan", { timeVisible: false })
    );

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
      macdLineSeries.createPriceLine({
        price: 0,
        color: "rgba(148, 163, 184, 0.38)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dotted,
        axisLabelVisible: false,
        title: "",
      });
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

    const resetFab = $("btn-inv-reset-zoom");
    if (resetFab && !resetFab.dataset.bound) {
      resetFab.dataset.bound = "1";
      resetFab.addEventListener("click", () => {
        resetFab.hidden = true;
        applyChartRange(state.investorChartRange || "6M");
      });
    }

    detachDragZoom = attachRubberBandDragZoom({
      wrapEl,
      marqueeEl: $("inv-zoom-marquee"),
      badgeEl: $("inv-zoom-badge"),
      getChart: () => chart,
      getCandles: () => state.investorDossier?.candles || [],
      isZoomMode: () => (state.investorDragMode || "zoom") === "zoom",
      onManualZoom: () => {
        document
          .querySelectorAll("#inv-chart-range .seg-item")
          .forEach((b) => b.classList.remove("active"));
        if ($("btn-inv-reset-zoom")) $("btn-inv-reset-zoom").hidden = false;
      },
      onResetZoom: () => {
        if ($("btn-inv-reset-zoom")) $("btn-inv-reset-zoom").hidden = true;
        applyChartRange("MAX");
      },
    });
  }

  function panInvestorChart(direction) {
    const candles = state.investorDossier?.candles;
    if (!chart || !candles || candles.length < 5) return;
    const ts = chart.timeScale();
    const cur = ts.getVisibleLogicalRange() || { from: 0, to: candles.length - 1 };
    const span = Math.max(8, cur.to - cur.from);
    const delta = span * 0.35 * direction;
    let nextFrom = cur.from + delta;
    let nextTo = cur.to + delta;
    if (nextFrom < -2) {
      nextFrom = -2;
      nextTo = nextFrom + span;
    }
    if (nextTo > candles.length + 2) {
      nextTo = candles.length + 2;
      nextFrom = nextTo - span;
    }
    document
      .querySelectorAll("#inv-chart-range .seg-item")
      .forEach((b) => b.classList.remove("active"));
    if ($("btn-inv-reset-zoom")) $("btn-inv-reset-zoom").hidden = false;
    ts.setVisibleLogicalRange({ from: nextFrom, to: nextTo });
  }

  function zoomInvestorChart(scaleFactor) {
    const candles = state.investorDossier?.candles;
    if (!chart || !candles || candles.length < 5) return;
    const ts = chart.timeScale();
    const cur = ts.getVisibleLogicalRange() || { from: 0, to: candles.length - 1 };
    const span = Math.min(candles.length * 1.1, Math.max(8, (cur.to - cur.from) * scaleFactor));
    const center = (cur.from + cur.to) / 2;
    const nextFrom = Math.max(-2, center - span / 2);
    document
      .querySelectorAll("#inv-chart-range .seg-item")
      .forEach((b) => b.classList.remove("active"));
    if ($("btn-inv-reset-zoom")) $("btn-inv-reset-zoom").hidden = false;
    ts.setVisibleLogicalRange({ from: nextFrom, to: Math.min(candles.length + 3, nextFrom + span) });
  }

  function applyChartRange(rawCode) {
    const code = rawCode === "ALL" ? "MAX" : rawCode || "6M";
    state.investorChartRange = code;
    if ($("btn-inv-reset-zoom")) $("btn-inv-reset-zoom").hidden = true;
    document
      .querySelectorAll("#inv-chart-range .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.irange === code));

    const candles = state.investorDossier?.candles;
    if (!chart || !candles || candles.length === 0) return;

    if (code === "MAX") {
      chart.timeScale().fitContent();
      return;
    }
    const lastTs = candles[candles.length - 1].timestamp;
    let cutoff;
    if (code === "YTD") {
      const lastDate = new Date(lastTs * 1000);
      cutoff = Math.floor(Date.UTC(lastDate.getUTCFullYear(), 0, 1) / 1000);
    } else {
      const days =
        code === "1M"
          ? 31
          : code === "3M"
          ? 92
          : code === "6M"
          ? 183
          : code === "1Y"
          ? 366
          : code === "3Y"
          ? 1096
          : code === "5Y"
          ? 1827
          : code === "10Y"
          ? 3653
          : 366;
      cutoff = lastTs - days * 86400;
    }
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
    if ($("inv-history-span") && d.candles.length > 0) {
      const startIso = fmtIsoDate(d.candles[0].timestamp);
      const endIso = fmtIsoDate(d.candles[d.candles.length - 1].timestamp);
      const yrs = ((d.candles[d.candles.length - 1].timestamp - d.candles[0].timestamp) / (365.25 * 86400)).toFixed(1);
      $("inv-history-span").textContent = `Full History Loaded: ${startIso} to ${endIso} (${yrs} yrs · ${d.candles.length.toLocaleString()} daily bars)`;
    }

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
    if (earnEl) {
      if (f.next_earnings_date) {
        earnEl.hidden = false;
        earnEl.textContent = `Next Earnings: ${formatCalendarCountdown(f.next_earnings_date)}`;
      } else {
        earnEl.hidden = true;
      }
    }
    const divEl = $("inv-div-badge");
    if (divEl) {
      if (f.div_ex_date) {
        divEl.hidden = false;
        divEl.textContent = `Ex-Div: ${formatCalendarCountdown(f.div_ex_date)}`;
      } else {
        divEl.hidden = true;
      }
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

    const pz = d.price_zones || {};
    $("inv-52w-low").textContent = fmtPrice(d.low_52w);
    $("inv-52w-high").textContent = fmtPrice(d.high_52w);
    const dd52 = Number(pz.drawdown_from_52w_high_pct ?? 0);
    const rec52 = Number(pz.recovery_to_52w_high_pct ?? 0);
    $("inv-52w-pct-label").textContent =
      dd52 >= 0.5
        ? `${d.range_52w_pct.toFixed(0)}% of 52W Range · -${dd52.toFixed(1)}% off High (+${rec52.toFixed(1)}% to reclaim)`
        : `${d.range_52w_pct.toFixed(0)}% of 52-Week Range (Near 52W High)`;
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

    const rr = Number(pz.reward_risk_ratio ?? 0);
    if ($("inv-rr-pill")) {
      $("inv-rr-pill").textContent = rr > 0 ? `R:R ${rr.toFixed(2)}x` : "R:R —";
      $("inv-rr-pill").className = `badge mono-val ${
        rr >= 2.0 ? "badge-pass" : rr >= 1.2 ? "badge-warn" : "badge-fail"
      }`;
    }
    const upMaj = Number(pz.upside_to_major_pct ?? 0);
    const upRes = Number(pz.upside_to_resistance_pct ?? 0);
    const riskStop = Number(pz.risk_to_stop_pct ?? 0);
    if ($("inv-zone-major-res")) {
      $("inv-zone-major-res").textContent = `${fmtPrice(
        pz.major_resistance_level ?? pz.resistance_level
      )}${upMaj > 0 ? ` (+${upMaj.toFixed(1)}%)` : ""}`;
    }
    $("inv-zone-res").textContent = `${fmtPrice(pz.resistance_level)}${
      upRes > 0 ? ` (+${upRes.toFixed(1)}%)` : ""
    }`;
    $("inv-zone-acc").textContent = `${fmtPrice(pz.accumulation_low)} – ${fmtPrice(pz.accumulation_high)}`;
    $("inv-zone-sup").textContent = fmtPrice(pz.support_level);
    $("inv-zone-stop").textContent = `${fmtPrice(pz.protective_stop)}${
      riskStop > 0 ? ` (-${riskStop.toFixed(1)}%)` : ""
    }`;

    renderTechnicalGuide(d);

    const isFund =
      d.security_kind === "Mutual Fund" ||
      d.security_kind === "Exchange-Traded Fund" ||
      d.security_kind === "Passive ETF";
    const isCrypto = d.security_kind === "Digital Asset";
    if ($("inv-fund-subtitle")) {
      const cov = Number(d.fundamental_coverage_pct ?? 100);
      $("inv-fund-subtitle").textContent = isCrypto
        ? "24/7 exchange liquidity, realized volatility & 52-week range"
        : isFund
        ? "Fund yield, beta, realized volatility & trailing performance"
        : `Observed ratio coverage: ${cov.toFixed(0)}% (strictly zero imputed ratios)`;
    }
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
          ["Revenue (TTM)", f.revenue_ttm || (f.price_to_sales != null ? `P/S ${f.price_to_sales.toFixed(2)}x` : "—")],
          ["Trailing / Fwd P/E", f.trailing_pe != null || f.forward_pe != null ? `${f.trailing_pe != null ? f.trailing_pe.toFixed(1) : "—"}x / ${f.forward_pe != null ? f.forward_pe.toFixed(1) : "—"}x` : "—"],
          ["EPS (Trail -> Fwd)", f.trailing_eps != null || f.forward_eps != null ? `${f.trailing_eps != null ? `$${f.trailing_eps.toFixed(2)}` : "—"} -> ${f.forward_eps != null ? `$${f.forward_eps.toFixed(2)}` : "—"}` : "—"],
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
    loadPeerAndFilingsContext(d);
    aiBriefCtrl?.refresh();
  }

  function renderSecFilingsRows() {
    const tbody = $("inv-filings-tbody");
    const metaEl = $("inv-filings-meta");
    if (!tbody) return;
    if (!activeFilingsPayload || !Array.isArray(activeFilingsPayload.filings)) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Querying live SEC EDGAR submissions...</td></tr>`;
      return;
    }
    const { symbol, cik, company_name, sic_description, fiscal_year_end, filings } =
      activeFilingsPayload;
    if (metaEl) {
      if (cik) {
        const fy =
          fiscal_year_end && fiscal_year_end.length === 4
            ? ` · FYE ${fiscal_year_end.slice(0, 2)}/${fiscal_year_end.slice(2)}`
            : "";
        metaEl.textContent = `${company_name || symbol} · SEC CIK ${cik}${
          sic_description ? ` · ${sic_description}` : ""
        }${fy}`;
      } else {
        metaEl.textContent = `Direct corporate Form 10-K/10-Q/8-K filings apply to SEC-registered corporate issuers (${symbol} is priced via fund/exchange feed).`;
      }
    }

    const filter = state.investorFilingsFilter || "ALL";
    const filtered = filings.filter((item) => {
      const fm = String(item.form || "").toUpperCase();
      if (filter === "PERIODIC") {
        return fm.startsWith("10-K") || fm.startsWith("10-Q") || fm === "20-F" || fm === "40-F";
      }
      if (filter === "EVENTS") return fm.startsWith("8-K") || fm === "6-K";
      if (filter === "INSIDER") return fm === "4" || fm.startsWith("SC 13") || fm === "DEF 14A";
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${
        cik
          ? "No recent SEC filings match the selected form filter."
          : `No corporate SEC 10-K/10-Q submissions indexed for ${escapeHtml(symbol)}.`
      }</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((f) => {
        const fm = String(f.form || "");
        const badgeCls =
          fm.startsWith("10-K") || fm.startsWith("10-Q") || fm === "20-F"
            ? "badge-pass"
            : fm.startsWith("8-K")
            ? "badge-warn"
            : "";
        return `
          <tr>
            <td><span class="badge ${badgeCls} mono-val">${escapeHtml(fm)}</span></td>
            <td class="mono-val">${escapeHtml(f.filing_date || "—")}</td>
            <td class="mono-val">${escapeHtml(f.report_date || "—")}</td>
            <td>
              <strong>${escapeHtml(f.category || "SEC Filing")}</strong>
              ${
                f.description && f.description !== f.category
                  ? `<span style="color:var(--text-secondary);margin-left:6px;font-size:11.5px;">${escapeHtml(
                      f.description
                    )}</span>`
                  : ""
              }
            </td>
            <td>
              <a href="${escapeHtml(safeHttpUrl(f.url))}" target="_blank" rel="noopener noreferrer" class="btn-outline compact" style="display:inline-flex;align-items:center;gap:4px;text-decoration:none;">
                <span>Open Filing</span>
                <svg class="icon-13"><use href="#ic-external"></use></svg>
              </a>
            </td>
          </tr>`;
      })
      .join("");
  }

  async function loadPeerAndFilingsContext(d) {
    const seq = ++contextReqSeq;
    const sym = d.symbol;
    if ($("inv-filings-sym")) $("inv-filings-sym").textContent = sym;

    const filingsCard = $("inv-sec-filings-card");
    const isCrypto = d.security_kind === "Digital Asset";
    if (filingsCard) {
      filingsCard.hidden = isCrypto || sym.startsWith("STRESS-");
    }

    const [peersRes, filingsRes] = await Promise.all([
      fetchLiveSectorPeers(sym, 5).catch(() => ({ sectorLabel: d.universe, rows: [] })),
      isCrypto || sym.startsWith("STRESS-")
        ? Promise.resolve({ symbol: sym, cik: null, filings: [] })
        : fetchCompanyFilings(sym).catch(() => ({ symbol: sym, cik: null, filings: [] })),
    ]);

    if (seq !== contextReqSeq || state.symbol !== sym) return;

    if ($("inv-peers-sector-label")) {
      $("inv-peers-sector-label").textContent = peersRes.sectorLabel || d.universe || "Live Peers";
    }
    const peersTbody = $("inv-peers-tbody");
    if (peersTbody) {
      const rows = peersRes.rows || [];
      if (!rows.length) {
        peersTbody.innerHTML = `<tr><td colspan="10" class="empty-cell">No live sector peers available right now.</td></tr>`;
      } else {
        peersTbody.innerHTML = rows
          .map((r) => {
            const px = r.isTarget && r.lastPrice == null ? d.last_price : r.lastPrice;
            const chg = r.isTarget && r.dayChangePct == null ? d.day_change_pct : r.dayChangePct;
            const chgCls = (chg ?? 0) >= 0 ? "positive" : "negative";
            const rowStyle = r.isTarget
              ? 'style="background:rgba(56,189,248,0.09);cursor:pointer;"'
              : 'style="cursor:pointer;"';
            return `
              <tr data-peer-sym="${escapeHtml(r.symbol)}" ${rowStyle}>
                <td class="mono-val"><strong>${escapeHtml(r.symbol)}</strong>${
              r.isTarget ? ' <span class="badge badge-pass" style="margin-left:4px;">ACTIVE</span>' : ""
            }</td>
                <td>${escapeHtml(r.name || r.symbol)}</td>
                <td class="num mono-val">${px != null ? fmtPrice(px) : "—"}</td>
                <td class="num mono-val ${chg != null ? chgCls : ""}">${
              chg != null ? fmtPct(chg) : "—"
            }</td>
                <td class="num mono-val">${escapeHtml(r.marketCap || "—")}</td>
                <td class="num mono-val">${r.forwardPe != null ? `${r.forwardPe.toFixed(1)}x` : "—"}</td>
                <td class="num mono-val">${r.roePct != null ? `${r.roePct.toFixed(1)}%` : "—"}</td>
                <td class="num mono-val">${
              r.netMarginPct != null ? `${r.netMarginPct.toFixed(1)}%` : "—"
            }</td>
                <td class="num mono-val">${
              r.dividendYieldPct != null ? `${r.dividendYieldPct.toFixed(2)}%` : "—"
            }</td>
                <td class="num mono-val">${
              r.range52wPct != null ? `${r.range52wPct.toFixed(0)}%` : "—"
            }</td>
              </tr>`;
          })
          .join("");

        peersTbody.querySelectorAll("tr[data-peer-sym]").forEach((tr) => {
          tr.addEventListener("click", async () => {
            const peerSym = tr.dataset.peerSym;
            if (peerSym && peerSym !== state.symbol) {
              await navigateTo("investor", { symbol: peerSym });
            }
          });
        });
      }
    }

    if (!isCrypto && !sym.startsWith("STRESS-")) {
      activeFilingsPayload = filingsRes;
      renderSecFilingsRows();
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      const chartEl = $("tv-investor-chart");
      buildInvestorChart();
      aiBriefCtrl = mountAiBriefCard($("inv-ai-brief-slot"), {
        scope: "investor",
        title: "Grounded Equity & Fund Research Synthesis",
        subtitle:
          "Every figure is verified directly against live OHLCV technicals, observed fundamentals, and news catalysts",
        getRawData: () => state.investorDossier,
        followUpChips: [
          "Valuation vs. Sector Peers",
          "Support, Stop & R:R Entry Plan",
          "Key Earnings & Downside Risks",
        ],
      });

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

      outlet.querySelectorAll("#inv-drag-mode-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.investorDragMode = btn.dataset.idrag || "zoom";
          outlet
            .querySelectorAll("#inv-drag-mode-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          $("inv-chart-wrap")?.setAttribute("data-drag-mode", state.investorDragMode);
          chart?.applyOptions({
            handleScroll: {
              mouseWheel: true,
              pressedMouseMove: state.investorDragMode === "pan",
              horzTouchDrag: true,
              vertTouchDrag: false,
            },
          });
        });
      });

      $("btn-inv-pan-left")?.addEventListener("click", () => panInvestorChart(-1));
      $("btn-inv-pan-right")?.addEventListener("click", () => panInvestorChart(1));
      $("btn-inv-zoom-in")?.addEventListener("click", () => zoomInvestorChart(0.7));
      $("btn-inv-zoom-out")?.addEventListener("click", () => zoomInvestorChart(1.4));

      outlet.querySelectorAll("#inv-chart-range .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => applyChartRange(btn.dataset.irange));
      });

      outlet.querySelectorAll("#inv-filings-filter .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.investorFilingsFilter = btn.dataset.ffilter || "ALL";
          outlet
            .querySelectorAll("#inv-filings-filter .seg-item")
            .forEach((b) =>
              b.classList.toggle("active", b.dataset.ffilter === state.investorFilingsFilter)
            );
          renderSecFilingsRows();
        });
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
      aiBriefCtrl?.destroy();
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
