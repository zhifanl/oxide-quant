import { markActivation } from "../components/activation.js";
import { buildRouteHref } from "../router.js";
import { attachRubberBandDragZoom, attachTwoFingerPinchZoom } from "../charts/gestures.js";
import {
  computeHistoricalValuationBands,
  drawAnalystDispersionChart,
  drawFinancialBarChart,
  renderAnalystTargetConeChart,
  renderValuationBandsChart,
  XBRL_CHART_GROUPS,
} from "../charts/investorVisuals.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { mountAiBriefCard } from "../components/aiBriefCard.js";
import { addSymbolToPortfolio, evaluateActivePriceAlerts, syncHeaderMarketStatus, toggleWatchlistPin } from "../components/shell.js";
import { formatTickTimeLabel, subscribeLiveTicker } from "../services/liveTicker.js";
import {
  deletePriceAlert,
  persistJournalEntry,
  persistPriceAlert,
  persistSavedValuation,
} from "../services/cloudSync.js";
import {
  executeDcfValuation,
  executeInvestorDossier,
  executeRelativeComparator,
} from "../services/engine.js";
import {
  fetchAnalystTargets,
  fetchCompanyFilings,
  fetchInsiderFlow,
  fetchLiveSectorPeers,
  fetchReverse13fHolders,
  fetchXbrlFinancials,
} from "../services/liveIntel.js";
import {
  isMemberFeatureUnlocked,
  renderGoldLockCardHtml,
} from "../services/memberLocks.js";
import { notifyStore, saveJsonStorage, state, subscribeStore } from "../store.js";
import { getLang } from "../utils/i18n.js";
import { renderInstitutionIconHtml, renderTickerIconHtml } from "../utils/entityIcons.js";
import {
  $,
  escapeHtml,
  fmtCompactUsd,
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

const COMPARE_COLORS = ["#7aa7f7", "#22c55e", "#f59e0b", "#a78bfa", "#ec4899"];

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

function fmtBillions(val) {
  if (val == null || !Number.isFinite(Number(val))) return "—";
  const n = Number(val);
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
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

  let cmpChart = null;
  let cmpSeriesList = [];
  let valBandChart = null;
  let analystConeChart = null;
  let unsubStore = null;
  let onResize = null;
  let onDocClick = null;
  let contextReqSeq = 0;
  let activeFilingsPayload = null;
  let activeXbrlPayload = null;
  let activeAnalystPayload = null;
  let activeInsiderPayload = null;
  let activeRev13fPayload = null;
  let activeDcfReport = null;
  let activePeerRows = [];
  let peerSortCol = "isTarget";
  let peerSortDir = "desc";
  let xbrlPeriodMode = "annual"; // "annual" | "quarterly"
  let xbrlChartMetric = "rev_ni";
  let xbrlShowYoy = true;
  let xbrlHitZones = [];
  let xbrlHoverIdx = -1;
  let valBandMetric = "pe"; // "pe" | "ps" | "pfcf"
  let valBandDisplay = "bands"; // "bands" | "ratio"
  let analystEstPeriod = "annual"; // "annual" | "quarterly"
  let cmpSymbols = [];
  let cmpHorizon = 1260;
  let cmpDisplayMode = "rebased"; // "rebased" | "relative"
  let lastCompareReport = null;
  let aiBriefCtrl = null;
  let lockedUnsub = null;
  let outletRef = null;
  let liveTickerCtrl = null;
  let lastTickPrice = null;
  let flashTimer = null;
  let activeDrawerMode = null;

  const candleByTs = new Map();
  const volMaByTs = new Map();
  const rsiByTs = new Map();
  const macdByTs = new Map();

  function activeTab() {
    return state.investorActiveSubtab || "overview";
  }

  function template() {
    const panes = state.investorPanes || {};
    const tab = activeTab();
    const defaultWacc = Number(
      Math.max(7.0, Math.min(13.0, (state.liveRiskFreeRatePct || 4.25) + 4.75)).toFixed(1)
    );
    return `
      <section class="route-view active">
        <div class="dossier-hero surface-card">
          <div class="dossier-hero-left">
            <div class="dossier-badges">
              <span class="pill-tag" id="inv-kind-badge">Live Security</span>
              <span class="pill-tag" id="inv-universe-badge">Live Exchange</span>
              <span class="pill-tag" id="inv-issuer-badge">Category</span>
              <span class="pill-tag mono-val" id="inv-mkt-status-badge" hidden>US Session</span>
              <span class="pill-tag" id="inv-earnings-badge" hidden>Next Earnings: —</span>
              <span class="pill-tag" id="inv-div-badge" hidden>Ex-Div: —</span>
              <button type="button" class="pill-tag mono-val" id="inv-analyst-hero-pill" hidden style="cursor:pointer;" title="Click to open Wall Street Analyst Price Targets &amp; Forecasts">Wall St Target: —</button>
            </div>
            <div class="dossier-title-row dossier-hero-title-wrap">
              <span id="inv-hero-icon"></span>
              <h1 class="dossier-sym-title"><span id="inv-symbol">—</span> <span class="dossier-name-sub" id="inv-name">Discovering live market quote...</span></h1>
            </div>
            <div class="dossier-quote-row">
              <span class="dossier-price mono-val" id="inv-last-price">$—</span>
              <span class="dossier-chg mono-val" id="inv-day-chg">—</span>
              <button type="button" class="live-ticker-pill" id="inv-live-pill" data-state="live" title="Real-time quote stream — click to pause or resume">
                <span class="live-pulse-dot" id="inv-live-dot" data-state="live" aria-hidden="true"></span>
                <span id="inv-live-label">Live</span>
              </button>
              <span class="pill-tag mono-val" id="inv-ext-hours-pill" hidden>Ext —</span>
              <div class="dossier-perf-pills">
                <span class="perf-chip">20D <strong id="inv-ret-20d">—</strong></span>
                <span class="perf-chip">60D <strong id="inv-ret-60d">—</strong></span>
                <span class="perf-chip">1Y <strong id="inv-ret-1y">—</strong></span>
                <span class="perf-chip" title="Rescaled-Range Fractal Hurst Exponent (H) &amp; Kaufman Efficiency Ratio (ER)">Fractal <strong class="mono-val" id="inv-fractal-chip">H — · ER —</strong></span>
              </div>
            </div>
            <div class="dossier-session-strip" id="inv-session-ohlc" hidden></div>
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
                <span id="inv-pin-label">Pin Watchlist</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-add-portfolio">
                <svg class="icon-13"><use href="#ic-plus"></use></svg>
                <span id="inv-port-label">+ Portfolio</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-quick-alert" aria-expanded="false" title="Create a price or RSI alert for this ticker">
                <svg class="icon-13"><use href="#ic-bell"></use></svg>
                <span id="inv-alert-label">+ Alert</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-quick-journal" aria-expanded="false" title="Record an investment thesis note with current price &amp; P/E snapshot">
                <svg class="icon-13"><use href="#ic-book"></use></svg>
                <span id="inv-journal-label">+ Thesis</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-print" title="Print clean executive dossier or Save as PDF">
                <svg class="icon-13"><use href="#ic-printer"></use></svg>
                <span>Print</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-open-quant">
                <svg class="icon-13"><use href="#ic-terminal"></use></svg>
                <span>Backtest</span>
              </button>
            </div>
          </div>
        </div>

        <!-- Inline Quick Alert / Thesis Drawer (hidden until clicked) -->
        <div class="surface-card" id="inv-quick-action-drawer" hidden style="padding:12px 16px;"></div>

        <!-- 5 Clean Sub-Tabs (No Single-Page Wall) -->
        <div class="page-subtabs" id="inv-subtabs" role="tablist">
          <button type="button" class="subtab-btn ${tab === "overview" ? "active" : ""}" data-itab="overview">Overview &amp; Technical Chart</button>
          <button type="button" class="subtab-btn ${tab === "financials" ? "active" : ""}" data-itab="financials">Financials, Valuation Bands &amp; DCF</button>
          <button type="button" class="subtab-btn ${tab === "analysts" ? "active" : ""}" data-itab="analysts">Analyst Targets &amp; Forecasts</button>
          <button type="button" class="subtab-btn ${tab === "compare" ? "active" : ""}" data-itab="compare">Peers &amp; Relative Overlay</button>
          <button type="button" class="subtab-btn ${tab === "filings" ? "active" : ""}" data-itab="filings">13F, Insiders &amp; SEC Filings</button>
        </div>

        <!-- ==================== SUB-TAB 1: OVERVIEW & CHART ==================== -->
        <div data-itab-pane="overview" style="display:${tab === "overview" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="factor-grades-grid" id="inv-factor-grades"></div>
          <div id="inv-ai-brief-slot"></div>

          <div class="investor-main-grid">
            <div class="surface-card">
              <div class="card-header" style="flex-wrap:wrap;gap:10px;">
                <div>
                  <h2 class="card-title" id="inv-chart-title">Price Action, Support/Resistance &amp; Multi-Indicator Panes</h2>
                  <span class="card-subtitle mono-val" id="inv-history-span">Loading full multi-decade historical series...</span>
                  <div class="legend-strip" style="margin-top:4px;">
                    <span class="leg-chip"><i class="dot" style="background:#22d3ee"></i>20D EMA</span>
                    <span class="leg-chip"><i class="dot" style="background:#38bdf8"></i>50D SMA</span>
                    <span class="leg-chip"><i class="dot" style="background:#f59e0b"></i>120D Macro</span>
                    <span class="leg-chip"><i class="dot" style="background:#7aa7f7"></i>Resistance</span>
                    <span class="leg-chip"><i class="dot dot-primary"></i>Support</span>
                    <span class="leg-chip"><i class="dot dot-neg"></i>Stop</span>
                  </div>
                </div>
                <div class="chart-toolbar" style="flex-wrap:wrap;gap:7px;">
                  <div class="popover-anchor">
                    <button type="button" class="btn-outline compact" id="btn-inv-ind-popover" aria-expanded="false">
                      <svg class="icon-13"><use href="#ic-layers"></use></svg>
                      <span>Indicators</span>
                    </button>
                    <div class="popover-panel right-aligned" id="inv-ind-popover" hidden>
                      <div class="popover-head">
                        <div><strong>Chart Overlays &amp; Panes</strong><span>Toggle technical layers cleanly</span></div>
                      </div>
                      <div class="switch-list" id="inv-pane-toggles">
                        <label class="switch-row"><span>Moving Averages (20 / 50 / 120)</span><input type="checkbox" data-ipane="trends" ${state.investorShowTrends ? "checked" : ""} /><span class="switch-ui"></span></label>
                        <label class="switch-row"><span>Bollinger Bands (20, 2σ)</span><input type="checkbox" data-ipane="bollinger" ${panes.bollinger ? "checked" : ""} /><span class="switch-ui"></span></label>
                        <label class="switch-row"><span>Volume + 20D Average</span><input type="checkbox" data-ipane="volume" ${panes.volume ? "checked" : ""} /><span class="switch-ui"></span></label>
                        <label class="switch-row"><span>Wilder RSI (14) Pane</span><input type="checkbox" data-ipane="rsi" ${panes.rsi ? "checked" : ""} /><span class="switch-ui"></span></label>
                        <label class="switch-row"><span>MACD (12, 26, 9) Pane</span><input type="checkbox" data-ipane="macd" ${panes.macd ? "checked" : ""} /><span class="switch-ui"></span></label>
                      </div>
                      <div class="popover-divider"></div>
                      <div class="popover-group-label">MOUSE DRAG GESTURE</div>
                      <div class="seg-control compact" id="inv-drag-mode-group" style="width:100%;">
                        <button type="button" class="seg-item ${(state.investorDragMode || "zoom") === "zoom" ? "active" : ""}" data-idrag="zoom">Drag: Zoom</button>
                        <button type="button" class="seg-item ${state.investorDragMode === "pan" ? "active" : ""}" data-idrag="pan">Drag: Pan</button>
                      </div>
                    </div>
                  </div>
                  <div class="tool-cluster" role="group" aria-label="Historical Pan and Zoom">
                    <button type="button" class="tool-icon-btn" id="btn-inv-pan-left" title="Pan Earlier"><svg class="icon-15"><use href="#ic-chevron-left"></use></svg></button>
                    <button type="button" class="tool-icon-btn" id="btn-inv-zoom-in" title="Zoom In"><svg class="icon-15"><use href="#ic-zoom-in"></use></svg></button>
                    <button type="button" class="tool-icon-btn" id="btn-inv-zoom-out" title="Zoom Out"><svg class="icon-15"><use href="#ic-zoom-out"></use></svg></button>
                    <button type="button" class="tool-icon-btn" id="btn-inv-pan-right" title="Pan Forward"><svg class="icon-15"><use href="#ic-chevron-right"></use></svg></button>
                  </div>
                  <div class="seg-control compact" id="inv-chart-range">
                    ${["1M", "3M", "6M", "YTD", "1Y", "3Y", "5Y", "10Y", "MAX"]
                      .map((r) => {
                        const cur = state.investorChartRange === "ALL" ? "MAX" : state.investorChartRange;
                        return `<button type="button" class="seg-item ${cur === r ? "active" : ""}" data-irange="${r}">${r}</button>`;
                      })
                      .join("")}
                  </div>
                </div>
              </div>

              <div class="inspector-bar" id="inv-chart-hud">
                Hover any candle to inspect OHLC, Volume vs. 20D Average, Wilder RSI (14), and MACD (12, 26, 9).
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
                <div class="chart-gesture-hint">Full IPO-to-present history preloaded · Drag to zoom · Shift+drag to pan · Double-click for MAX</div>
              </div>
            </div>

            <div class="investor-side-stack">
              <div class="surface-card">
                <div class="card-header">
                  <div>
                    <h2 class="card-title">Support, Resistance &amp; Action Zones</h2>
                    <span class="card-subtitle">Swing-pivot ceilings, demand floors &amp; ATR R-multiple math</span>
                  </div>
                  <span class="badge mono-val" id="inv-rr-pill">R:R —</span>
                </div>
                <div class="zones-list">
                  <div class="zone-row"><div><strong>Major 52W / Extension Ceiling</strong><span>Upper structural supply target</span></div><span class="mono-val zone-val" id="inv-zone-major-res">$—</span></div>
                  <div class="zone-row"><div><strong>Immediate Resistance</strong><span>Breakout trigger ceiling</span></div><div style="display:flex;align-items:center;"><span class="mono-val zone-val" id="inv-zone-res">$—</span><button type="button" class="zone-quick-alert" data-qalert="resistance" title="Create 1-click breakout alert above resistance">+ Alert</button></div></div>
                  <div class="zone-row highlight-acc"><div><strong>Accumulation Zone</strong><span>Staged pullback entry band</span></div><span class="mono-val zone-val positive" id="inv-zone-acc">$— – $—</span></div>
                  <div class="zone-row"><div><strong>Primary Support Floor</strong><span>Prior demand / flipped breakout floor</span></div><div style="display:flex;align-items:center;"><span class="mono-val zone-val" id="inv-zone-sup">$—</span><button type="button" class="zone-quick-alert" data-qalert="support" title="Create 1-click pullback alert at support floor">+ Alert</button></div></div>
                  <div class="zone-row"><div><strong>Protective Stop</strong><span>ATR thesis invalidation guardrail</span></div><div style="display:flex;align-items:center;"><span class="mono-val zone-val negative" id="inv-zone-stop">$—</span><button type="button" class="zone-quick-alert" data-qalert="stop" title="Create 1-click alert if price breaches protective stop">+ Alert</button></div></div>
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
                <h2 class="card-title">Live News &amp; Catalyst Sentiment</h2>
                <span class="card-subtitle">Real-time headlines scored for earnings, growth, upgrade, and regulatory catalysts</span>
              </div>
              <span class="badge badge-pass" id="inv-news-tape-badge">Balanced Tape</span>
            </div>
            <div class="news-feed-grid" id="inv-news-list"></div>
          </div>
        </div>

        <!-- ==================== SUB-TAB 2: 10Y SEC XBRL FINANCIALS & DCF LAB ==================== -->
        <div data-itab-pane="financials" style="display:${tab === "financials" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="kpi-grid" id="inv-xbrl-summary-kpis">
            <div class="kpi-card"><div class="kpi-label">Revenue 5Y CAGR</div><div class="kpi-value" id="xbrl-kpi-rev-cagr">—</div><div class="kpi-sub">GAAP SEC 10-K filings</div></div>
            <div class="kpi-card"><div class="kpi-label">Free Cash Flow (Latest FY)</div><div class="kpi-value" id="xbrl-kpi-fcf">—</div><div class="kpi-sub" id="xbrl-kpi-fcf-cagr">5Y FCF CAGR: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Diluted EPS 5Y CAGR</div><div class="kpi-value" id="xbrl-kpi-eps-cagr">—</div><div class="kpi-sub">Compounded GAAP EPS</div></div>
            <div class="kpi-card"><div class="kpi-label">Balance Sheet Cash / Debt</div><div class="kpi-value" id="xbrl-kpi-cash-debt">—</div><div class="kpi-sub">Latest SEC 10-K balance</div></div>
            <div class="kpi-card"><div class="kpi-label">SBC % of Free Cash Flow</div><div class="kpi-value" id="xbrl-kpi-sbc">—</div><div class="kpi-sub">Real dilution burden</div></div>
            <div class="kpi-card"><div class="kpi-label">FCF Dividend Payout</div><div class="kpi-value" id="xbrl-kpi-payout">—</div><div class="kpi-sub">Cash dividend safety</div></div>
          </div>

          <!-- Multi-Decade Financial Statement Bar Charts -->
          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <div class="route-breadcrumb">MULTI-DECADE SEC XBRL FINANCIAL BAR CHARTS (UP TO 20Y)</div>
                <h2 class="card-title">Revenue, Cash Flow, Margins, EPS &amp; Capital Allocation</h2>
                <span class="card-subtitle mono-val" id="inv-xbrl-chart-hud">Hover any bar to inspect exact period figures &amp; YoY growth</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <div class="seg-control compact" id="inv-xbrl-chart-metric" style="flex-wrap:wrap;">
                  ${Object.entries(XBRL_CHART_GROUPS)
                    .map(
                      ([k, spec]) =>
                        `<button type="button" class="seg-item ${xbrlChartMetric === k ? "active" : ""}" data-xmetric="${k}">${escapeHtml(
                          spec.label.split(" (")[0]
                        )}</button>`
                    )
                    .join("")}
                </div>
              </div>
            </div>
            <div style="padding:8px 16px 0;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
              <div class="legend-strip" id="inv-xbrl-chart-legend" style="margin:0;"></div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <button type="button" class="filter-pill ${xbrlShowYoy ? "active" : ""}" id="btn-inv-xbrl-yoy" title="Toggle dashed secondary-axis YoY % growth trend line">YoY % Overlay</button>
                <div class="seg-control compact" id="inv-xbrl-period-toggle">
                  <button type="button" class="seg-item ${xbrlPeriodMode === "annual" ? "active" : ""}" data-xperiod="annual">Annual (10-K · Full XBRL)</button>
                  <button type="button" class="seg-item ${xbrlPeriodMode === "quarterly" ? "active" : ""}" data-xperiod="quarterly">Quarterly (10-Q · 24Q)</button>
                </div>
              </div>
            </div>
            <div style="padding:10px 14px 14px;">
              <canvas id="inv-xbrl-bars-canvas" style="width:100%;height:255px;display:block;cursor:crosshair;"></canvas>
            </div>
          </div>

          <!-- Historical P/E, P/S & P/FCF Valuation Bands Chart -->
          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <div class="route-breadcrumb">HISTORICAL P/E, P/S &amp; P/FCF VALUATION BANDS</div>
                <h2 class="card-title">Historical Price vs. Multi-Year Cheap / Median / Rich Valuation Bands</h2>
                <span class="card-subtitle mono-val" id="inv-valband-summary">Computing multi-year P/E, P/S &amp; P/FCF percentile bands from live adjusted prices &amp; SEC GAAP fundamentals...</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <div class="seg-control compact" id="inv-valband-metric">
                  <button type="button" class="seg-item active" data-vbm="pe">P/E Multiple</button>
                  <button type="button" class="seg-item" data-vbm="ps">P/S Multiple</button>
                  <button type="button" class="seg-item" data-vbm="pfcf">P/FCF Multiple</button>
                </div>
                <div class="seg-control compact" id="inv-valband-display">
                  <button type="button" class="seg-item active" data-vbd="bands">Price Bands</button>
                  <button type="button" class="seg-item" data-vbd="ratio">Multiple Ratio</button>
                </div>
              </div>
            </div>
            <div class="kpi-grid four-col" style="padding:12px 16px 0;" id="inv-valband-kpis">
              <div class="kpi-card"><div class="kpi-label">Current Multiple</div><div class="kpi-value" id="vb-kpi-cur">—</div><div class="kpi-sub" id="vb-kpi-pct">Historical Rank: —</div></div>
              <div class="kpi-card"><div class="kpi-label">Multi-Year Median (50th)</div><div class="kpi-value" id="vb-kpi-med">—</div><div class="kpi-sub" id="vb-kpi-yrs">SEC XBRL span</div></div>
              <div class="kpi-card"><div class="kpi-label">Cheap Zone (15th Pct)</div><div class="kpi-value positive" id="vb-kpi-low">—</div><div class="kpi-sub">Historical discount floor</div></div>
              <div class="kpi-card"><div class="kpi-label">Rich Zone (85th Pct)</div><div class="kpi-value negative" id="vb-kpi-high">—</div><div class="kpi-sub">Historical premium ceiling</div></div>
            </div>
            <div class="tv-chart-wrap medium-height" style="margin-top:10px;">
              <div id="tv-inv-valband-chart" class="tv-container"></div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <div class="route-breadcrumb">PRIMARY SEC EDGAR XBRL COMPANYFACTS</div>
                <h2 class="card-title">Multi-Year GAAP Income Statement, Cash Flow &amp; Balance Sheet</h2>
                <span class="card-subtitle" id="inv-xbrl-subtitle">Direct from SEC EDGAR XBRL primary filings — zero imputed numbers</span>
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table">
                <thead id="inv-xbrl-thead"></thead>
                <tbody id="inv-xbrl-tbody">
                  <tr><td colspan="10" class="empty-cell">Select this tab on any SEC corporate equity to load multi-year XBRL financials...</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="surface-card" id="inv-dcf-card">
            <div class="card-header">
              <div>
                <div class="route-breadcrumb">INTRINSIC VALUATION &amp; REVERSE-DCF LAB</div>
                <h2 class="card-title">2-Stage Discounted Cash Flow &amp; Market-Implied Growth Solver</h2>
                <span class="card-subtitle">Auto-seeded from live SEC XBRL Free Cash Flow, Net Debt, Diluted Shares &amp; Live Treasury Rf (${Number(
                  state.liveRiskFreeRatePct || 4.25
                ).toFixed(2)}%)</span>
              </div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <span class="badge mono-val" id="dcf-verdict-badge">EVALUATING</span>
                <button type="button" class="btn-tonal compact" id="btn-dcf-save">Save Valuation</button>
              </div>
            </div>

            <div class="dcf-layout-grid">
              <div style="display:flex;flex-direction:column;gap:12px;">
                <div class="param-control">
                  <div class="param-row"><span>Discount Rate (WACC %)</span><output id="out-dcf-wacc">${defaultWacc.toFixed(1)}%</output></div>
                  <input type="range" id="in-dcf-wacc" min="5.5" max="16.0" step="0.25" value="${defaultWacc}" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Stage-1 Annual FCF Growth (Y1–Y5)</span><output id="out-dcf-growth">10.0%</output></div>
                  <input type="range" id="in-dcf-growth" min="-10.0" max="35.0" step="0.5" value="10.0" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Terminal Perpetuity Growth (g %)</span><output id="out-dcf-term">2.75%</output></div>
                  <input type="range" id="in-dcf-term" min="1.0" max="4.5" step="0.25" value="2.75" />
                </div>
                <div class="param-control">
                  <div class="param-row"><span>Margin of Safety Hurdle (%)</span><output id="out-dcf-mos">20%</output></div>
                  <input type="range" id="in-dcf-mos" min="0" max="40" step="5" value="20" />
                </div>
                <div class="info-callout" id="dcf-reverse-callout" style="font-size:12px;">
                  Adjust assumptions to solve fair value &amp; Reverse-DCF implied growth rate.
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:12px;">
                <div class="kpi-grid four-col" id="dcf-kpi-strip">
                  <div class="kpi-card"><div class="kpi-label">Intrinsic Fair Value</div><div class="kpi-value" id="dcf-kpi-fair">—</div><div class="kpi-sub" id="dcf-kpi-upside">vs. Spot: —</div></div>
                  <div class="kpi-card"><div class="kpi-label">Margin-of-Safety Buy Below</div><div class="kpi-value positive" id="dcf-kpi-buy">—</div><div class="kpi-sub">Discounted entry guardrail</div></div>
                  <div class="kpi-card"><div class="kpi-label">Reverse-DCF Implied Growth</div><div class="kpi-value" id="dcf-kpi-implied">—</div><div class="kpi-sub">10Y FCF CAGR baked into price</div></div>
                  <div class="kpi-card"><div class="kpi-label">Terminal Value Share</div><div class="kpi-value" id="dcf-kpi-tv-share">—</div><div class="kpi-sub" id="dcf-kpi-ev">EV: —</div></div>
                </div>

                <div>
                  <span class="field-label">5×5 VALUATION SENSITIVITY MATRIX (WACC ROWS × TERMINAL GROWTH COLUMNS)</span>
                  <div class="table-scroll" id="dcf-matrix-wrap"></div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ==================== SUB-TAB 3: WALL STREET ANALYST TARGETS & FORECASTS ==================== -->
        <div data-itab-pane="analysts" style="display:${tab === "analysts" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="kpi-grid" id="inv-analyst-kpi-strip">
            <div class="kpi-card"><div class="kpi-label">Wall St Consensus</div><div class="kpi-value" id="an-kpi-consensus">—</div><div class="kpi-sub" id="an-kpi-score">Analyst ratings: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Average Price Target</div><div class="kpi-value" id="an-kpi-avg">—</div><div class="kpi-sub" id="an-kpi-upside">Implied upside vs spot: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Median Price Target</div><div class="kpi-value" id="an-kpi-median">—</div><div class="kpi-sub" id="an-kpi-count">Active analyst targets</div></div>
            <div class="kpi-card"><div class="kpi-label">Street High Target</div><div class="kpi-value positive" id="an-kpi-high">—</div><div class="kpi-sub">Bullish institutional case</div></div>
            <div class="kpi-card"><div class="kpi-label">Street Low Target</div><div class="kpi-value negative" id="an-kpi-low">—</div><div class="kpi-sub">Bearish institutional case</div></div>
          </div>

          <div class="surface-card" style="padding:14px 16px;" id="inv-analyst-gauge-card">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
              <strong style="font-size:13px;">12-Month Wall Street Target Spread &amp; Spot Position</strong>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="mono-val" id="an-gauge-label" style="font-size:11.5px;color:var(--text-secondary)">Loading consensus range...</span>
                <button type="button" class="zone-quick-alert" data-qalert="analyst_avg" title="Alert when price reaches Wall Street average target">+ Alert Avg Target</button>
              </div>
            </div>
            <div class="range-52w-track" style="height:10px;position:relative;">
              <div class="range-52w-fill" id="an-range-fill" style="width:50%;"></div>
              <div class="range-52w-thumb" id="an-range-avg-mark" title="Average Target" style="left:55%;background:var(--accent-primary);"></div>
              <div class="range-52w-thumb" id="an-range-spot-mark" title="Current Spot Price" style="left:50%;background:var(--warn-color);"></div>
            </div>
            <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:11px;color:var(--text-muted);" class="mono-val">
              <span id="an-range-low-lbl">Low: —</span>
              <span id="an-range-avg-lbl">Avg: —</span>
              <span id="an-range-high-lbl">High: —</span>
            </div>
          </div>

          <div class="kpi-grid four-col" id="inv-analyst-growth-strip" hidden>
            <div class="kpi-card"><div class="kpi-label">Current FY Consensus Rev</div><div class="kpi-value" id="an-est-rev-this">—</div><div class="kpi-sub" id="an-est-rev-this-g">YoY Growth: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Next FY Consensus Rev</div><div class="kpi-value" id="an-est-rev-next">—</div><div class="kpi-sub" id="an-est-rev-next-g">YoY Growth: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Current FY Adjusted EPS</div><div class="kpi-value" id="an-est-eps-this">—</div><div class="kpi-sub" id="an-est-eps-this-g">YoY Growth: —</div></div>
            <div class="kpi-card"><div class="kpi-label">Next FY Adjusted EPS</div><div class="kpi-value" id="an-est-eps-next">—</div><div class="kpi-sub" id="an-est-eps-next-g">YoY Growth: —</div></div>
          </div>

          <div class="grid-2col-balanced">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <div class="route-breadcrumb">HISTORICAL PRICE VS. 12M TARGET CONE</div>
                  <h2 class="card-title">Historical Trend &amp; Analyst High / Average / Low Targets</h2>
                  <span class="card-subtitle">Live monthly price history projecting into Wall Street 12-month consensus cone</span>
                </div>
              </div>
              <div class="tv-chart-wrap medium-height">
                <div id="tv-inv-analyst-chart" class="tv-container"></div>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <div class="route-breadcrumb">HISTORICAL RATING DISTRIBUTION SHIFT</div>
                  <h2 class="card-title">Monthly Buy / Hold / Sell Consensus Trend</h2>
                  <span class="card-subtitle" id="an-breakdown-sub">Strong Buy · Buy · Hold · Sell · Strong Sell breakdown</span>
                </div>
              </div>
              <div id="inv-analyst-recs-bars" style="padding:14px 16px;display:flex;flex-direction:column;gap:8px;"></div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <div class="route-breadcrumb">INDIVIDUAL WALL STREET DESKS &amp; HISTORICAL TARGET REVISIONS</div>
                <h2 class="card-title">Named Analyst Price Targets, Target Dispersion &amp; Prior-to-New Changes</h2>
                <span class="card-subtitle">Visual firm-by-firm dispersion vs. Spot (dashed amber) and Street Average (solid cyan), plus revision trail</span>
              </div>
            </div>
            <div style="padding:8px 14px 4px;border-bottom:1px solid var(--border-subtle);">
              <canvas id="inv-analyst-dispersion-canvas" style="width:100%;height:220px;display:block;"></canvas>
            </div>
            <div class="table-scroll">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Firm / Desk</th>
                    <th>Analyst</th>
                    <th>Action</th>
                    <th>Rating</th>
                    <th class="num-col">Prior Target</th>
                    <th class="num-col">New Target</th>
                    <th class="num-col">vs. Spot</th>
                  </tr>
                </thead>
                <tbody id="inv-analyst-ratings-tbody">
                  <tr><td colspan="8" class="empty-cell">Loading individual analyst targets &amp; historical revisions...</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <div class="route-breadcrumb">WALL STREET FORWARD CONSENSUS ESTIMATES</div>
                <h2 class="card-title">Historical &amp; Forward Consensus Revenue, Adjusted EPS, Margin &amp; FCF</h2>
                <span class="card-subtitle" id="an-est-sub">Normalized Wall Street consensus projections across fiscal years and upcoming quarters</span>
              </div>
              <div class="seg-control compact" id="inv-analyst-est-period">
                <button type="button" class="seg-item active" data-aep="annual">Annual (FY)</button>
                <button type="button" class="seg-item" data-aep="quarterly">Quarterly (FQ)</button>
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Fiscal Period</th>
                    <th>Status</th>
                    <th class="num-col">Revenue</th>
                    <th class="num-col">Rev YoY %</th>
                    <th class="num-col">Adjusted EPS</th>
                    <th class="num-col">EPS YoY %</th>
                    <th class="num-col">Gross Margin</th>
                    <th class="num-col">Free Cash Flow</th>
                    <th class="num-col">Analysts</th>
                  </tr>
                </thead>
                <tbody id="inv-analyst-est-tbody">
                  <tr><td colspan="9" class="empty-cell">Loading consensus annual &amp; quarterly estimates...</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- ==================== SUB-TAB 4: PEERS & MULTI-TICKER COMPARATOR ==================== -->
        <div data-itab-pane="compare" style="display:${tab === "compare" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <div class="route-breadcrumb">MULTI-TICKER RELATIVE RETURN OVERLAYS (2 TO 5 ASSETS)</div>
                <h2 class="card-title">Rebased-to-100 Total Return &amp; Relative Strength Comparison</h2>
                <span class="card-subtitle">Compare the active security against benchmarks, sector peers, ETFs, mutual funds, or crypto over an identical overlapping date window</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <input type="text" id="input-cmp-add" class="text-input" placeholder="Add tickers (e.g. SPY, QQQ, MSFT)..." style="width:210px;" />
                <button type="button" class="btn-tonal compact" id="btn-cmp-run">Compare</button>
                <div class="seg-control compact" id="inv-cmp-mode">
                  <button type="button" class="seg-item active" data-cmode="rebased">Rebased 100</button>
                  <button type="button" class="seg-item" data-cmode="relative">Relative Ratio</button>
                </div>
                <div class="seg-control compact" id="inv-cmp-horizon">
                  ${[
                    [252, "1Y"],
                    [756, "3Y"],
                    [1260, "5Y"],
                    [2520, "10Y"],
                    [5000, "MAX"],
                  ]
                    .map(
                      ([lim, lbl]) =>
                        `<button type="button" class="seg-item ${cmpHorizon === lim ? "active" : ""}" data-chz="${lim}">${lbl}</button>`
                    )
                    .join("")}
                </div>
              </div>
            </div>
            <div style="padding:8px 16px 0;display:flex;align-items:center;gap:6px;flex-wrap:wrap;" id="inv-cmp-quick-presets">
              <span style="font-size:11px;color:var(--text-muted);font-weight:600;">QUICK OVERLAYS:</span>
              <button type="button" class="filter-pill" data-cpreset="SPY,QQQ">+ S&amp;P 500 &amp; Nasdaq 100</button>
              <button type="button" class="filter-pill" data-cpreset="PEERS">+ Top Live Sector Peers</button>
              <button type="button" class="filter-pill" data-cpreset="SPY,GLD,TLT">+ Macro (SPY · Gold · Bonds)</button>
            </div>

            <div style="padding:10px 16px;border-bottom:1px solid var(--border-subtle);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
              <div class="legend-strip" id="inv-cmp-legend" style="margin:0;"></div>
              <span class="mono-val" id="inv-cmp-pair-stats" style="font-size:11.5px;color:var(--text-secondary)">—</span>
            </div>

            <div class="tv-chart-wrap medium-height">
              <div id="tv-inv-compare-chart" class="tv-container"></div>
            </div>

            <div class="table-scroll">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Security</th>
                    <th class="num-col">Aligned Return</th>
                    <th class="num-col">CAGR</th>
                    <th class="num-col">Ann. Vol</th>
                    <th class="num-col">Sharpe</th>
                    <th class="num-col">Max DD</th>
                    <th class="num-col">Corr vs Primary</th>
                    <th class="num-col">Beta vs Primary</th>
                  </tr>
                </thead>
                <tbody id="inv-cmp-tbody">
                  <tr><td colspan="9" class="empty-cell">Click "Compare" or switch to this tab to align multi-ticker total return curves...</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="surface-card" id="inv-peers-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <div class="route-breadcrumb">LIVE RELATIVE VALUATION &amp; OPERATING BENCHMARK</div>
                <h2 class="card-title">Sector Peer Comparison — <span id="inv-peers-sector-label">Live Peers</span></h2>
                <span class="card-subtitle">Dynamically discovered same-sector securities — click headers to sort, click any row to inspect</span>
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table interactive-rows">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Security</th>
                    <th class="num-col sortable-col" data-pcol="lastPrice" data-label="Live Price">Live Price</th>
                    <th class="num-col sortable-col" data-pcol="dayChangePct" data-label="1D %">1D %</th>
                    <th class="num-col">Market Cap</th>
                    <th class="num-col sortable-col" data-pcol="forwardPe" data-label="Fwd P/E">Fwd P/E</th>
                    <th class="num-col sortable-col" data-pcol="roePct" data-label="ROE %">ROE %</th>
                    <th class="num-col sortable-col" data-pcol="netMarginPct" data-label="Net Margin">Net Margin</th>
                    <th class="num-col sortable-col" data-pcol="dividendYieldPct" data-label="Div Yield">Div Yield</th>
                    <th class="num-col sortable-col" data-pcol="range52wPct" data-label="52W Pos">52W Pos</th>
                  </tr>
                </thead>
                <tbody id="inv-peers-tbody">
                  <tr><td colspan="10" class="empty-cell">Discovering live sector peers...</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- ==================== SUB-TAB 5: 13F, INSIDERS & SEC FILINGS ==================== -->
        <div data-itab-pane="filings" style="display:${tab === "filings" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="grid-2col-balanced">
            <div class="surface-card" id="inv-insider-card">
              <div class="card-header" style="flex-wrap:wrap;gap:8px;">
                <div>
                  <div class="route-breadcrumb">SEC FORM 4 EXECUTIVE &amp; DIRECTOR TRANSACTIONS</div>
                  <h2 class="card-title">90-Day Open-Market Insider Flow</h2>
                  <span class="card-subtitle" id="inv-insider-sub">Parsing latest SEC Form 4 XML filings...</span>
                </div>
                <span class="badge" id="inv-insider-badge">SCANNING</span>
              </div>
              <div class="table-scroll compact">
                <table class="quant-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Insider &amp; Role</th>
                      <th>Action</th>
                      <th class="num-col">Shares</th>
                      <th class="num-col">Value</th>
                    </tr>
                  </thead>
                  <tbody id="inv-insider-tbody">
                    <tr><td colspan="5" class="empty-cell">Loading Form 4 insider flow...</td></tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="surface-card" id="inv-rev13f-card">
              <div class="card-header">
                <div>
                  <div class="route-breadcrumb">REVERSE SEC FORM 13F-HR INSTITUTIONAL HOLDERS</div>
                  <h2 class="card-title">Recent Institutional 13F Filers Reporting <span id="inv-rev13f-sym">—</span></h2>
                  <span class="card-subtitle" id="inv-rev13f-sub">Click any institution to open its full live SEC 13F-HR portfolio</span>
                </div>
              </div>
              <div class="table-scroll compact">
                <table class="quant-table interactive-rows">
                  <thead>
                    <tr>
                      <th>Institutional Manager</th>
                      <th>Category</th>
                      <th>Filed</th>
                    </tr>
                  </thead>
                  <tbody id="inv-rev13f-tbody">
                    <tr><td colspan="3" class="empty-cell">Querying SEC EDGAR 13F full-text index...</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="surface-card" id="inv-sec-filings-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <div class="route-breadcrumb">PRIMARY REGULATORY DISCLOSURES &amp; DECODED 8-K ITEMS</div>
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
                    <th>Decoded Disclosure Category &amp; 8-K Items</th>
                    <th>EDGAR Document</th>
                  </tr>
                </thead>
                <tbody id="inv-filings-tbody">
                  <tr><td colspan="5" class="empty-cell">Querying live SEC EDGAR submissions...</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function switchSubtab(nextTab) {
    state.investorActiveSubtab = nextTab;
    document.querySelectorAll("#inv-subtabs .subtab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.itab === nextTab);
    });
    document.querySelectorAll("[data-itab-pane]").forEach((pane) => {
      pane.style.display = pane.dataset.itabPane === nextTab ? "flex" : "none";
    });
    if (nextTab === "overview") {
      requestAnimationFrame(() => onResize?.());
    } else if (nextTab === "financials") {
      ensureXbrlLoaded();
      requestAnimationFrame(() => onResize?.());
    } else if (nextTab === "analysts") {
      ensureAnalystsLoaded();
      requestAnimationFrame(() => onResize?.());
    } else if (nextTab === "compare") {
      ensureCompareLoaded();
      requestAnimationFrame(() => onResize?.());
    } else if (nextTab === "filings") {
      ensureInsidersAnd13fLoaded();
    }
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
        { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false },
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
        { color: "#f59e0b", lineWidth: 1.6, priceLineVisible: false },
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

    detachPinch = attachTwoFingerPinchZoom(
      chartEl,
      () => chart,
      () => state.investorDossier?.candles?.length || 0
    );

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
    document.querySelectorAll("#inv-chart-range .seg-item").forEach((b) => b.classList.remove("active"));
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
    document.querySelectorAll("#inv-chart-range .seg-item").forEach((b) => b.classList.remove("active"));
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
      macdByTs.set(t, { line: mLineMap.get(t) ?? 0, sig: mSigMap.get(t) ?? 0, hist: h });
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
      d.candles.map((c) => ({ time: c.timestamp, open: c.open, high: c.high, low: c.low, close: c.close }))
    );

    ema20Series?.setData((d.ema_20_series || []).map(([time, value]) => ({ time, value })));
    sma50?.setData((d.sma_50_series || []).map(([time, value]) => ({ time, value })));
    sma120?.setData((d.sma_120_series || []).map(([time, value]) => ({ time, value })));
    bbUpperSeries?.setData((d.bollinger_upper_series || []).map(([time, value]) => ({ time, value })));
    bbLowerSeries?.setData((d.bollinger_lower_series || []).map(([time, value]) => ({ time, value })));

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
      macdSigSeries?.setData((d.macd_signal_series || []).map(([time, value]) => ({ time, value })));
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

    const supTitle = tg.sr_status_code === "PRIOR_RESISTANCE_BROKEN" ? "BROKEN RES -> SUP" : "SUPPORT";
    const resTitle = tg.sr_status_code === "PRIOR_SUPPORT_BROKEN" ? "BROKEN SUP -> RES" : "RESISTANCE";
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
    if ($("inv-tg-overall-summary")) $("inv-tg-overall-summary").textContent = tg.overall_summary || "";
    if ($("inv-sr-badge")) {
      $("inv-sr-badge").textContent = tg.sr_status_badge || "PRICE STRUCTURE";
      $("inv-sr-badge").className = `badge ${toneToBadgeClass(tg.sr_tone)}`;
    }
    if ($("inv-sr-headline")) $("inv-sr-headline").textContent = tg.sr_headline || "";
    if ($("inv-sr-instruction")) $("inv-sr-instruction").textContent = tg.sr_instruction || "";
    if ($("inv-sr-pivots")) {
      $("inv-sr-pivots").textContent = `Prior 20D Support: ${fmtPrice(tg.prior_support)} · Prior 20D Resistance: ${fmtPrice(tg.prior_resistance)}`;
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
            <div class="mono-val" style="font-size:11px;color:var(--accent-primary);margin-top:2px;">${escapeHtml(sig.reading)}</div>
            <div class="pc-feedback" style="margin-top:6px;">${escapeHtml(sig.guidance)}</div>
          </div>`
        )
        .join("");
    }
  }

  function renderPeerTable() {
    const tbody = $("inv-peers-tbody");
    if (!tbody) return;
    if (!activePeerRows.length) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">No live sector peers available right now.</td></tr>`;
      return;
    }

    document.querySelectorAll("th.sortable-col[data-pcol]").forEach((th) => {
      const col = th.dataset.pcol;
      const base = th.dataset.label || th.textContent;
      const isCur = col === peerSortCol;
      th.classList.toggle("is-sorted", isCur);
      th.textContent = isCur ? `${base} ${peerSortDir === "asc" ? "↑" : "↓"}` : base;
    });

    const sorted = [...activePeerRows].sort((a, b) => {
      if (peerSortCol === "isTarget") return (b.isTarget ? 1 : 0) - (a.isTarget ? 1 : 0);
      const va = a[peerSortCol];
      const vb = b[peerSortCol];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return peerSortDir === "asc" ? va - vb : vb - va;
    });

    const d = state.investorDossier;
    tbody.innerHTML = sorted
      .map((r) => {
        const px = r.isTarget && r.lastPrice == null ? d?.last_price : r.lastPrice;
        const chg = r.isTarget && r.dayChangePct == null ? d?.day_change_pct : r.dayChangePct;
        const chgCls = (chg ?? 0) >= 0 ? "positive" : "negative";
        const rowStyle = r.isTarget ? 'style="background:var(--bg-tonal);"' : "";
        return `
          <tr data-peer-sym="${escapeHtml(r.symbol)}" ${rowStyle}>
            <td class="mono-val"><span class="entity-cell">${renderTickerIconHtml(r.symbol, { size: 22 })}<strong>${escapeHtml(r.symbol)}</strong>${
          r.isTarget ? ' <span class="badge badge-pass" style="margin-left:4px;">ACTIVE</span>' : ""
        }</span></td>
            <td>${escapeHtml(r.name || r.symbol)}</td>
            <td class="num-col mono-val">${px != null ? fmtPrice(px) : "—"}</td>
            <td class="num-col mono-val ${chg != null ? chgCls : ""}">${chg != null ? fmtPct(chg) : "—"}</td>
            <td class="num-col mono-val">${escapeHtml(r.marketCap || "—")}</td>
            <td class="num-col mono-val">${r.forwardPe != null ? `${r.forwardPe.toFixed(1)}x` : "—"}</td>
            <td class="num-col mono-val">${r.roePct != null ? `${r.roePct.toFixed(1)}%` : "—"}</td>
            <td class="num-col mono-val">${r.netMarginPct != null ? `${r.netMarginPct.toFixed(1)}%` : "—"}</td>
            <td class="num-col mono-val">${r.dividendYieldPct != null ? `${r.dividendYieldPct.toFixed(2)}%` : "—"}</td>
            <td class="num-col mono-val">${r.range52wPct != null ? `${r.range52wPct.toFixed(0)}%` : "—"}</td>
          </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr[data-peer-sym]").forEach((tr) => {
      tr.addEventListener("click", async () => {
        const peerSym = tr.dataset.peerSym;
        if (peerSym && peerSym !== state.symbol) {
          await navigateTo("investor", { symbol: peerSym });
        }
      });
    });
  }

  function renderXbrlTable() {
    const thead = $("inv-xbrl-thead");
    const tbody = $("inv-xbrl-tbody");
    if (!thead || !tbody) return;
    const x = activeXbrlPayload;
    if (!x || !x.available) {
      thead.innerHTML = "";
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">${
        x?.cik === null
          ? `10-year SEC XBRL GAAP statements apply to SEC-registered corporate equities (${escapeHtml(
              state.symbol
            )} is an ETF, fund, or digital asset).`
          : "Loading 10-year SEC EDGAR XBRL financial statements..."
      }</td></tr>`;
      return;
    }

    const s = x.summary || {};
    if ($("inv-xbrl-subtitle")) {
      $("inv-xbrl-subtitle").textContent = `${x.company_name || x.symbol} · SEC CIK ${x.cik} · ${
        s.years_available || 0
      } Fiscal Years from primary 10-K/10-Q XBRL filings`;
    }
    if ($("xbrl-kpi-rev-cagr")) {
      $("xbrl-kpi-rev-cagr").textContent =
        s.revenue_cagr_5y_pct != null
          ? fmtPct(s.revenue_cagr_5y_pct)
          : s.revenue_cagr_3y_pct != null
          ? `${fmtPct(s.revenue_cagr_3y_pct)} (3Y)`
          : "—";
    }
    if ($("xbrl-kpi-fcf")) $("xbrl-kpi-fcf").textContent = fmtBillions(s.latest_fcf);
    if ($("xbrl-kpi-fcf-cagr")) {
      $("xbrl-kpi-fcf-cagr").textContent = `5Y FCF CAGR: ${
        s.fcf_cagr_5y_pct != null ? fmtPct(s.fcf_cagr_5y_pct) : "—"
      }`;
    }
    if ($("xbrl-kpi-eps-cagr")) {
      $("xbrl-kpi-eps-cagr").textContent =
        s.eps_cagr_5y_pct != null ? fmtPct(s.eps_cagr_5y_pct) : "—";
    }
    if ($("xbrl-kpi-cash-debt")) {
      $("xbrl-kpi-cash-debt").textContent = `${fmtBillions(s.latest_cash)} / ${fmtBillions(s.latest_debt)}`;
    }
    if ($("xbrl-kpi-sbc")) {
      $("xbrl-kpi-sbc").textContent = s.sbc_pct_of_fcf != null ? `${s.sbc_pct_of_fcf.toFixed(1)}%` : "—";
    }
    if ($("xbrl-kpi-payout")) {
      $("xbrl-kpi-payout").textContent =
        s.fcf_payout_ratio_pct != null ? `${s.fcf_payout_ratio_pct.toFixed(1)}%` : "0.0%";
    }

    const cols = xbrlPeriodMode === "quarterly" ? x.quarterly || [] : x.annual || [];
    if (!cols.length) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">No ${xbrlPeriodMode} XBRL periods reported.</td></tr>`;
      return;
    }

    thead.innerHTML = `<tr><th class="sticky-sym-col">Line Item (GAAP)</th>${cols
      .map((c) => `<th class="num-col mono-val">${escapeHtml(c.period)}</th>`)
      .join("")}</tr>`;

    const rowDefs =
      xbrlPeriodMode === "quarterly"
        ? [
            ["Revenue", (c) => fmtBillions(c.revenue)],
            ["Gross Profit", (c) => fmtBillions(c.gross_profit)],
            ["Operating Income", (c) => fmtBillions(c.operating_income)],
            ["Net Income", (c) => fmtBillions(c.net_income)],
            ["Net Margin %", (c) => (c.net_margin_pct != null ? `${c.net_margin_pct.toFixed(1)}%` : "—")],
            ["Diluted EPS", (c) => (c.eps_diluted != null ? `$${c.eps_diluted.toFixed(2)}` : "—")],
            ["Free Cash Flow", (c) => fmtBillions(c.free_cash_flow)],
          ]
        : [
            ["Revenue", (c) => fmtBillions(c.revenue)],
            ["Gross Profit", (c) => fmtBillions(c.gross_profit)],
            ["Gross Margin %", (c) => (c.gross_margin_pct != null ? `${c.gross_margin_pct.toFixed(1)}%` : "—")],
            ["Operating Income", (c) => fmtBillions(c.operating_income)],
            ["Operating Margin %", (c) => (c.operating_margin_pct != null ? `${c.operating_margin_pct.toFixed(1)}%` : "—")],
            ["Net Income", (c) => fmtBillions(c.net_income)],
            ["Net Margin %", (c) => (c.net_margin_pct != null ? `${c.net_margin_pct.toFixed(1)}%` : "—")],
            ["Diluted EPS", (c) => (c.eps_diluted != null ? `$${c.eps_diluted.toFixed(2)}` : "—")],
            ["Operating Cash Flow", (c) => fmtBillions(c.operating_cash_flow)],
            ["Capital Expenditure", (c) => fmtBillions(c.capex)],
            ["Free Cash Flow", (c) => fmtBillions(c.free_cash_flow)],
            ["FCF Margin %", (c) => (c.fcf_margin_pct != null ? `${c.fcf_margin_pct.toFixed(1)}%` : "—")],
            ["Stock-Based Comp", (c) => fmtBillions(c.sbc)],
            ["Share Buybacks", (c) => fmtBillions(c.buybacks)],
            ["Dividends Paid", (c) => fmtBillions(c.dividends_paid)],
            ["Cash & Equivalents", (c) => fmtBillions(c.cash)],
            ["Total Debt", (c) => fmtBillions(c.total_debt)],
            ["ROIC Proxy %", (c) => (c.roic_proxy_pct != null ? `${c.roic_proxy_pct.toFixed(1)}%` : "—")],
          ];

    tbody.innerHTML = rowDefs
      .map(
        ([label, fn]) =>
          `<tr><td class="sticky-sym-col" style="font-weight:600">${escapeHtml(label)}</td>${cols
            .map((c) => `<td class="num-col mono-val">${escapeHtml(fn(c))}</td>`)
            .join("")}</tr>`
      )
      .join("");

    renderXbrlBarVisual();
    renderValuationBandsVisual();
  }

  function renderXbrlBarVisual() {
    const canvas = $("inv-xbrl-bars-canvas");
    const x = activeXbrlPayload;
    if (!canvas) return;
    const periods = x?.available
      ? xbrlPeriodMode === "quarterly"
        ? x.quarterly || []
        : x.annual || []
      : [];
    const spec = XBRL_CHART_GROUPS[xbrlChartMetric] || XBRL_CHART_GROUPS.rev_ni;
    if ($("inv-xbrl-chart-legend")) {
      const hasYoyOverlay =
        xbrlShowYoy && ["rev_ni", "cashflow", "eps"].includes(xbrlChartMetric);
      $("inv-xbrl-chart-legend").innerHTML = [
        ...spec.series.map(
          (s) =>
            `<span class="leg-chip"><i class="dot" style="background:${s.color}"></i>${escapeHtml(s.label)}</span>`
        ),
        ...(hasYoyOverlay
          ? [`<span class="leg-chip"><i class="dot" style="background:#fbbf24"></i>YoY Growth % (Right Axis)</span>`]
          : []),
      ].join("");
    }
    xbrlHitZones = drawFinancialBarChart(canvas, periods, xbrlChartMetric, xbrlHoverIdx, xbrlShowYoy);
    const hud = $("inv-xbrl-chart-hud");
    if (hud && periods.length) {
      const idx = xbrlHoverIdx >= 0 && xbrlHoverIdx < periods.length ? xbrlHoverIdx : periods.length - 1;
      const r = periods[idx];
      const prev = idx > 0 ? periods[idx - 1] : null;
      const parts = spec.series.map((s) => {
        const v = r?.[s.key];
        const pv = prev?.[s.key];
        const valTxt =
          v == null
            ? "—"
            : spec.isPct
            ? `${Number(v).toFixed(1)}%`
            : spec.isEps
            ? `$${Number(v).toFixed(2)}`
            : fmtBillions(v);
        let yoy = "";
        if (!spec.isPct && v != null && pv != null && Number(pv) > 0) {
          const g = ((Number(v) - Number(pv)) / Number(pv)) * 100;
          yoy = ` (${g >= 0 ? "+" : ""}${g.toFixed(1)}% YoY)`;
        }
        return `${s.label}: ${valTxt}${yoy}`;
      });
      hud.textContent = `Period ${r.period} · ${parts.join(" · ")}`;
    }
  }

  function renderValuationBandsVisual() {
    const chartEl = $("tv-inv-valband-chart");
    const d = state.investorDossier;
    const x = activeXbrlPayload;
    if (!chartEl) return;
    if (valBandChart) {
      valBandChart.remove();
      valBandChart = null;
    }
    const bandData = computeHistoricalValuationBands(d?.candles || [], x, valBandMetric);
    if (!bandData) {
      const metricName = valBandMetric === "pe" ? "P/E" : valBandMetric === "pfcf" ? "P/FCF" : "P/S";
      chartEl.innerHTML = `<div class="empty-cell" style="padding:32px">Historical ${metricName} valuation bands require at least 3 fiscal years of positive SEC GAAP ${
        valBandMetric === "pe" ? "Diluted EPS" : valBandMetric === "pfcf" ? "Free Cash Flow" : "Revenue"
      }.</div>`;
      if ($("inv-valband-summary")) {
        $("inv-valband-summary").textContent = "Insufficient positive multi-year GAAP history for this valuation band.";
      }
      return;
    }

    const st = bandData.stats;
    const lbl = valBandMetric === "pe" ? "P/E" : valBandMetric === "pfcf" ? "P/FCF" : "P/S";
    if ($("vb-kpi-cur")) {
      $("vb-kpi-cur").textContent = `${st.currentMultiple.toFixed(1)}x`;
      $("vb-kpi-cur").className = `kpi-value ${
        st.percentileRank <= 30 ? "positive" : st.percentileRank >= 75 ? "negative" : ""
      }`;
    }
    if ($("vb-kpi-pct")) {
      $("vb-kpi-pct").textContent = `${st.percentileRank.toFixed(0)}th Historical Percentile`;
    }
    if ($("vb-kpi-med")) $("vb-kpi-med").textContent = `${st.medianMultiple.toFixed(1)}x`;
    if ($("vb-kpi-yrs")) $("vb-kpi-yrs").textContent = `${st.yearsCovered}Y SEC XBRL anchor`;
    if ($("vb-kpi-low")) $("vb-kpi-low").textContent = `${st.lowMultiple.toFixed(1)}x`;
    if ($("vb-kpi-high")) $("vb-kpi-high").textContent = `${st.highMultiple.toFixed(1)}x`;
    if ($("inv-valband-summary")) {
      const posture =
        st.percentileRank <= 25
          ? "Historically Discounted Zone"
          : st.percentileRank >= 78
          ? "Historically Rich Premium"
          : "Mid-Cycle Fair Valuation Band";
      $("inv-valband-summary").textContent = `${d?.symbol || state.symbol} trades at ${st.currentMultiple.toFixed(
        1
      )}x ${lbl} (${st.percentileRank.toFixed(0)}th pct vs ${st.yearsCovered}Y median ${st.medianMultiple.toFixed(
        1
      )}x) — ${posture}`;
    }
    valBandChart = renderValuationBandsChart(chartEl, bandData, valBandDisplay);
  }

  function renderAnalystsView() {
    const a = activeAnalystPayload;
    const d = state.investorDossier;
    const spot = Number(d?.last_price || 0);

    // Update Hero compact target pill whenever analyst targets load
    const heroPill = $("inv-analyst-hero-pill");
    if (heroPill) {
      if (a?.available && a.price_targets?.average != null) {
        const avg = Number(a.price_targets.average);
        const up = spot > 0 ? ((avg - spot) / spot) * 100 : null;
        heroPill.hidden = false;
        heroPill.textContent = `Wall St Avg: ${fmtPrice(avg)}${up != null ? ` (${fmtPct(up)})` : ""} · ${
          a.price_targets.count || a.rating_breakdown?.count || 0
        } Analysts`;
      } else {
        heroPill.hidden = true;
      }
    }

    if (!$("inv-analyst-ratings-tbody")) return;
    if (!a || !a.available) {
      if ($("inv-analyst-growth-strip")) $("inv-analyst-growth-strip").hidden = true;
      $("inv-analyst-ratings-tbody").innerHTML = `<tr><td colspan="8" class="empty-cell">Wall Street analyst price targets apply to covered US corporate equities (${escapeHtml(
        state.symbol
      )} currently has no institutional analyst coverage).</td></tr>`;
      $("inv-analyst-est-tbody").innerHTML = `<tr><td colspan="9" class="empty-cell">No consensus annual or quarterly estimates available for ${escapeHtml(
        state.symbol
      )}.</td></tr>`;
      if ($("inv-analyst-recs-bars")) {
        $("inv-analyst-recs-bars").innerHTML = `<div class="empty-cell">No historical monthly analyst distribution available.</div>`;
      }
      return;
    }

    const pt = a.price_targets || {};
    const rb = a.rating_breakdown || {};
    const avg = pt.average != null ? Number(pt.average) : null;
    const med = pt.median != null ? Number(pt.median) : null;
    const hi = pt.high != null ? Number(pt.high) : null;
    const lo = pt.low != null ? Number(pt.low) : null;
    const upside = avg != null && spot > 0 ? ((avg - spot) / spot) * 100 : null;

    $("an-kpi-consensus").textContent = a.consensus || "Evaluated";
    $("an-kpi-consensus").className = `kpi-value ${
      /buy/i.test(a.consensus || "") ? "positive" : /sell/i.test(a.consensus || "") ? "negative" : ""
    }`;
    $("an-kpi-score").textContent = `${rb.count || pt.count || 0} analysts${
      a.consensus_score != null ? ` · Score ${Number(a.consensus_score).toFixed(2)}/5` : ""
    }`;
    $("an-kpi-avg").textContent = avg != null ? fmtPrice(avg) : "—";
    $("an-kpi-upside").textContent = upside != null ? `vs Spot ${fmtPrice(spot)}: ${fmtPct(upside)}` : "—";
    $("an-kpi-median").textContent = med != null ? fmtPrice(med) : "—";
    $("an-kpi-count").textContent = `${pt.count || 0} active targets${pt.updated ? ` · Upd ${pt.updated}` : ""}`;
    $("an-kpi-high").textContent = hi != null ? fmtPrice(hi) : "—";
    $("an-kpi-low").textContent = lo != null ? fmtPrice(lo) : "—";

    // Target Spread Gauge Bar
    if (lo != null && hi != null && hi > lo) {
      const clampPct = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
      const spotPct = spot > 0 ? clampPct(spot) : 50;
      const avgPct = avg != null ? clampPct(avg) : 50;
      if ($("an-range-fill")) $("an-range-fill").style.width = `${avgPct.toFixed(1)}%`;
      if ($("an-range-avg-mark")) $("an-range-avg-mark").style.left = `${avgPct.toFixed(1)}%`;
      if ($("an-range-spot-mark")) $("an-range-spot-mark").style.left = `${spotPct.toFixed(1)}%`;
      if ($("an-range-low-lbl")) $("an-range-low-lbl").textContent = `Low: ${fmtPrice(lo)}`;
      if ($("an-range-avg-lbl")) $("an-range-avg-lbl").textContent = `Avg: ${fmtPrice(avg)} (Spot: ${fmtPrice(spot)})`;
      if ($("an-range-high-lbl")) $("an-range-high-lbl").textContent = `High: ${fmtPrice(hi)}`;
      if ($("an-gauge-label")) {
        $("an-gauge-label").textContent = `Strong Buy ${rb.strong_buy || 0} · Buy ${rb.buy || 0} · Hold ${
          rb.hold || 0
        } · Sell ${rb.sell || 0} · Strong Sell ${rb.strong_sell || 0}`;
      }
    }

    // 2-Year Consensus Revenue & Adjusted EPS Growth KPI Strip
    const es = a.estimate_summary?.annual || {};
    const gStrip = $("inv-analyst-growth-strip");
    if (gStrip) {
      const hasAnyStat = es.revenue_this || es.revenue_next || es.eps_this || es.eps_next;
      gStrip.hidden = !hasAnyStat;
      if (hasAnyStat) {
        const setStat = (vId, gId, node, isEps) => {
          if ($(vId)) {
            $(vId).textContent =
              node?.value != null ? (isEps ? `$${Number(node.value).toFixed(2)}` : fmtBillions(node.value)) : "—";
          }
          if ($(gId)) {
            const g = node?.growth_pct;
            $(gId).textContent = g != null ? `YoY Growth: ${fmtPct(g)}` : "Consensus forecast";
            $(gId).className = `kpi-sub ${g != null ? (g >= 0 ? "positive" : "negative") : ""}`;
          }
        };
        setStat("an-est-rev-this", "an-est-rev-this-g", es.revenue_this, false);
        setStat("an-est-rev-next", "an-est-rev-next-g", es.revenue_next, false);
        setStat("an-est-eps-this", "an-est-eps-this-g", es.eps_this, true);
        setStat("an-est-eps-next", "an-est-eps-next-g", es.eps_next, true);
      }
    }

    // Historical Price vs. 12M Target Cone Chart
    const coneEl = $("tv-inv-analyst-chart");
    if (coneEl) {
      if (analystConeChart) {
        analystConeChart.remove();
        analystConeChart = null;
      }
      analystConeChart = renderAnalystTargetConeChart(coneEl, a, spot);
    }

    // Individual Wall Street Firm Target Dispersion Canvas
    const dispCanvas = $("inv-analyst-dispersion-canvas");
    if (dispCanvas) {
      drawAnalystDispersionChart(dispCanvas, a.individual_ratings || [], spot, avg);
    }

    // Monthly Stacked Buy/Hold/Sell Bars
    const recsEl = $("inv-analyst-recs-bars");
    if (recsEl) {
      const months = (a.monthly_recommendations || []).slice(-10);
      if (!months.length) {
        recsEl.innerHTML = `<div class="empty-cell">No monthly recommendation history reported.</div>`;
      } else {
        recsEl.innerHTML = months
          .map((m) => {
            const tot = Math.max(1, m.total || m.strong_buy + m.buy + m.hold + m.sell + m.strong_sell);
            const bullPct = (((m.strong_buy || 0) + (m.buy || 0)) / tot) * 100;
            const holdPct = ((m.hold || 0) / tot) * 100;
            const bearPct = (((m.sell || 0) + (m.strong_sell || 0)) / tot) * 100;
            return `
              <div style="display:grid;grid-template-columns:64px 1fr 110px;align-items:center;gap:8px;font-size:11.5px;">
                <span class="mono-val" style="color:var(--text-secondary)">${escapeHtml(m.month)}</span>
                <div style="display:flex;height:14px;border-radius:4px;overflow:hidden;background:var(--bg-canvas);">
                  <div style="width:${bullPct.toFixed(1)}%;background:var(--pos-color)" title="Buy/Strong Buy: ${m.strong_buy + m.buy}"></div>
                  <div style="width:${holdPct.toFixed(1)}%;background:var(--warn-color)" title="Hold: ${m.hold}"></div>
                  <div style="width:${bearPct.toFixed(1)}%;background:var(--neg-color)" title="Sell/Strong Sell: ${m.sell + m.strong_sell}"></div>
                </div>
                <span class="mono-val" style="font-size:10.5px;color:var(--text-muted);text-align:right;">${
                  m.strong_buy + m.buy
                }B · ${m.hold}H · ${m.sell + m.strong_sell}S</span>
              </div>`;
          })
          .join("");
      }
    }

    // Individual Named Analysts Table
    const rTbody = $("inv-analyst-ratings-tbody");
    const list = a.individual_ratings || [];
    if (!list.length) {
      rTbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No recent individual analyst target actions reported.</td></tr>`;
    } else {
      rTbody.innerHTML = list
        .map((r) => {
          const rCls = /buy|outperform|overweight/i.test(r.rating_new || "")
            ? "badge-pass"
            : /sell|underperform|underweight/i.test(r.rating_new || "")
            ? "badge-fail"
            : "badge-warn";
          const vsSpot =
            r.pt_now != null && spot > 0 ? ((Number(r.pt_now) - spot) / spot) * 100 : null;
          const chgTag =
            r.pt_change_pct != null
              ? ` <span class="mono-val ${r.pt_change_pct >= 0 ? "positive" : "negative"}" style="font-size:10.5px">(${
                  r.pt_change_pct >= 0 ? "+" : ""
                }${r.pt_change_pct.toFixed(1)}%)</span>`
              : "";
          return `
            <tr>
              <td class="mono-val">${escapeHtml(r.date || "—")}</td>
              <td style="font-weight:600">${escapeHtml(r.firm)}</td>
              <td>${escapeHtml(r.analyst)}${
            r.stars != null
              ? ` <span class="pill-tag mono-val" style="font-size:10px;padding:1px 5px;">${Number(r.stars).toFixed(1)}/5</span>`
              : ""
          }</td>
              <td>${escapeHtml(r.action || "Maintains")}</td>
              <td><span class="badge ${rCls}">${escapeHtml(r.rating_new || "—")}</span></td>
              <td class="num-col mono-val">${r.pt_old != null ? fmtPrice(Number(r.pt_old)) : "—"}</td>
              <td class="num-col mono-val" style="font-weight:600">${r.pt_now != null ? `${fmtPrice(Number(r.pt_now))}${chgTag}` : "—"}</td>
              <td class="num-col mono-val ${vsSpot != null ? (vsSpot >= 0 ? "positive" : "negative") : ""}">${
            vsSpot != null ? fmtPct(vsSpot) : "—"
          }</td>
            </tr>`;
        })
        .join("");
    }

    // Forward Annual / Quarterly Consensus Estimates Table
    const eTbody = $("inv-analyst-est-tbody");
    const ests =
      analystEstPeriod === "quarterly"
        ? a.quarterly_estimates || []
        : a.forward_estimates || [];
    if ($("an-est-sub")) {
      const basis = a.estimate_summary?.eps_basis || "normalized";
      $("an-est-sub").textContent = `${
        analystEstPeriod === "quarterly" ? "Quarterly (FQ)" : "Annual (FY)"
      } Wall Street consensus (${basis} EPS basis) — actuals vs. forward consensus estimates`;
    }
    if (!ests.length) {
      eTbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No consensus ${analystEstPeriod} revenue/EPS forecast table available.</td></tr>`;
    } else {
      eTbody.innerHTML = ests
        .map((e) => {
          const stBadge = e.is_estimate
            ? `<span class="badge badge-warn">Consensus Est</span>`
            : `<span class="badge badge-pass">Actual</span>`;
          return `
          <tr>
            <td class="mono-val" style="font-weight:600">${escapeHtml(e.period_label || e.fiscal_date || "—")}<span style="display:block;font-size:10px;color:var(--text-muted)">${escapeHtml(e.fiscal_date || "")}</span></td>
            <td>${stBadge}</td>
            <td class="num-col mono-val">${e.revenue != null ? fmtBillions(e.revenue) : "—"}</td>
            <td class="num-col mono-val ${e.revenue_growth_pct != null ? (e.revenue_growth_pct >= 0 ? "positive" : "negative") : ""}">${
            e.revenue_growth_pct != null ? fmtPct(e.revenue_growth_pct) : "—"
          }</td>
            <td class="num-col mono-val" style="font-weight:600">${e.eps != null ? `$${Number(e.eps).toFixed(2)}` : "—"}</td>
            <td class="num-col mono-val ${e.eps_growth_pct != null ? (e.eps_growth_pct >= 0 ? "positive" : "negative") : ""}">${
            e.eps_growth_pct != null ? fmtPct(e.eps_growth_pct) : "—"
          }</td>
            <td class="num-col mono-val">${e.gross_margin_pct != null ? `${Number(e.gross_margin_pct).toFixed(1)}%` : "—"}</td>
            <td class="num-col mono-val">${e.free_cash_flow != null ? fmtBillions(e.free_cash_flow) : "—"}</td>
            <td class="num-col mono-val">${e.analyst_count != null ? Number(e.analyst_count).toFixed(0) : "—"}</td>
          </tr>`;
        })
        .join("");
    }
  }

  async function ensureAnalystsLoaded() {
    const sym = state.symbol;
    if (!sym || sym.startsWith("STRESS-")) return;
    if (activeAnalystPayload?.symbol === sym) {
      renderAnalystsView();
      return;
    }
    const data = await fetchAnalystTargets(sym);
    if (state.symbol !== sym) return;
    activeAnalystPayload = data;
    renderAnalystsView();
    syncHeroActionButtons();
  }

  async function recomputeDcf() {
    const d = state.investorDossier;
    const x = activeXbrlPayload;
    if (!d || !$("dcf-kpi-fair")) return;

    const latest = x?.annual?.[x.annual.length - 1] || null;
    const fcf = latest?.free_cash_flow ?? x?.summary?.latest_fcf ?? null;
    const shares = latest?.shares_diluted ?? x?.summary?.latest_shares_diluted ?? null;

    if (!fcf || !shares || shares <= 0) {
      if ($("dcf-verdict-badge")) $("dcf-verdict-badge").textContent = "NO GAAP FCF DATA";
      if ($("dcf-reverse-callout")) {
        $("dcf-reverse-callout").textContent =
          "DCF & Reverse-DCF requires SEC 10-K Free Cash Flow and Diluted Shares (available on US-listed corporate equities).";
      }
      return;
    }

    const wacc = Number($("in-dcf-wacc")?.value || 9.0);
    const growth = Number($("in-dcf-growth")?.value || 10.0);
    const termG = Number($("in-dcf-term")?.value || 2.75);
    const mos = Number($("in-dcf-mos")?.value || 20.0);

    if ($("out-dcf-wacc")) $("out-dcf-wacc").textContent = `${wacc.toFixed(2)}%`;
    if ($("out-dcf-growth")) $("out-dcf-growth").textContent = `${growth.toFixed(1)}%`;
    if ($("out-dcf-term")) $("out-dcf-term").textContent = `${termG.toFixed(2)}%`;
    if ($("out-dcf-mos")) $("out-dcf-mos").textContent = `${mos.toFixed(0)}%`;

    try {
      const rep = await executeDcfValuation({
        symbol: d.symbol,
        current_price: d.last_price,
        fcf_ttm: fcf,
        cash_and_equivalents: latest?.cash ?? 0,
        total_debt: latest?.total_debt ?? 0,
        diluted_shares: shares,
        wacc_pct: wacc,
        fcf_growth_pct: growth,
        terminal_growth_pct: termG,
        target_margin_of_safety_pct: mos,
      });
      activeDcfReport = rep;
      if (!$("dcf-kpi-fair")) return;

      $("dcf-kpi-fair").textContent = fmtPrice(rep.fair_value_per_share);
      $("dcf-kpi-fair").className = `kpi-value ${rep.upside_downside_pct >= 0 ? "positive" : "negative"}`;
      $("dcf-kpi-upside").textContent = `vs. Spot ${fmtPrice(rep.current_price)}: ${fmtPct(rep.upside_downside_pct)}`;
      $("dcf-kpi-buy").textContent = fmtPrice(rep.buy_below_price);
      $("dcf-kpi-implied").textContent =
        rep.reverse_dcf_implied_cagr_pct != null ? `${rep.reverse_dcf_implied_cagr_pct.toFixed(1)}% / yr` : "—";
      $("dcf-kpi-tv-share").textContent = `${rep.terminal_value_share_pct.toFixed(0)}%`;
      $("dcf-kpi-ev").textContent = `EV: ${fmtBillions(rep.enterprise_value)}`;

      if ($("dcf-verdict-badge")) {
        $("dcf-verdict-badge").textContent = rep.valuation_verdict;
        $("dcf-verdict-badge").className = `badge mono-val ${
          rep.upside_downside_pct >= mos
            ? "badge-pass"
            : rep.upside_downside_pct >= -10
            ? "badge-warn"
            : "badge-fail"
        }`;
      }
      if ($("dcf-reverse-callout")) {
        $("dcf-reverse-callout").textContent = rep.valuation_summary;
      }

      const wrap = $("dcf-matrix-wrap");
      if (wrap && rep.sensitivity_matrix?.length) {
        const gs = rep.sensitivity_terminal_growths_pct || [];
        let html = `<table class="dcf-matrix-table"><thead><tr><th>WACC \\ Term g</th>${gs
          .map((g) => `<th>${g.toFixed(2)}%</th>`)
          .join("")}</tr></thead><tbody>`;
        rep.sensitivity_matrix.forEach((row, rIdx) => {
          html += `<tr><th>${row.wacc_pct.toFixed(2)}%</th>`;
          row.values.forEach((v, cIdx) => {
            const diffPct = rep.current_price > 0 ? ((v - rep.current_price) / rep.current_price) * 100 : 0;
            const intensity = Math.min(0.32, Math.max(0.06, Math.abs(diffPct) / 60));
            const bg = diffPct >= 0 ? posAlpha(intensity) : negAlpha(intensity);
            const cls = rIdx === 2 && cIdx === 2 ? "dcf-center-cell" : "";
            html += `<td class="${cls}" style="background:${bg}" title="${fmtPct(diffPct)} vs spot">${fmtPrice(v)}</td>`;
          });
          html += `</tr>`;
        });
        wrap.innerHTML = `${html}</tbody></table>`;
      }
    } catch (err) {
      if ($("dcf-reverse-callout")) {
        $("dcf-reverse-callout").textContent = `DCF computation note: ${err?.message || err}`;
      }
    }
  }

  async function ensureXbrlLoaded() {
    const sym = state.symbol;
    if (!sym || sym.startsWith("STRESS-")) return;
    if (activeXbrlPayload?.symbol === sym) {
      renderXbrlTable();
      recomputeDcf();
      return;
    }
    if ($("inv-xbrl-tbody")) {
      $("inv-xbrl-tbody").innerHTML = `<tr><td colspan="10" class="empty-cell">Distilling 10-year SEC EDGAR XBRL primary statements for ${escapeHtml(sym)}...</td></tr>`;
    }
    const data = await fetchXbrlFinancials(sym);
    if (state.symbol !== sym) return;
    activeXbrlPayload = data || { symbol: sym, cik: null, available: false };
    // Auto-seed Stage-1 FCF growth slider from historical 5Y FCF CAGR (clamped sensibly)
    const histG = activeXbrlPayload?.summary?.fcf_cagr_5y_pct ?? activeXbrlPayload?.summary?.revenue_cagr_5y_pct;
    if (histG != null && Number.isFinite(histG) && $("in-dcf-growth")) {
      const clampedG = Math.max(2.0, Math.min(24.0, Math.round(histG * 2) / 2));
      $("in-dcf-growth").value = String(clampedG);
    }
    renderXbrlTable();
    recomputeDcf();
  }

  function renderCompareChartFromReport(rep) {
    const LWC = getLwc();
    const chartEl = $("tv-inv-compare-chart");
    if (!chartEl || !rep?.rebased_curves?.length) return;

    if (cmpChart) {
      cmpChart.remove();
      cmpChart = null;
      cmpSeriesList = [];
    }
    cmpChart = LWC.createChart(chartEl, tvThemeOptions(true, { timeVisible: false }));
    const legHtml = [];
    const primaryCurve = rep.rebased_curves[0];

    if (cmpDisplayMode === "relative" && rep.rebased_curves.length >= 2) {
      const pMap = new Map(primaryCurve.points.map(([t, v]) => [t, v]));
      rep.rebased_curves.slice(1).forEach((curve, idx) => {
        const color = COMPARE_COLORS[(idx + 1) % COMPARE_COLORS.length];
        const ser = cmpChart.addSeries(LWC.LineSeries, {
          color,
          lineWidth: 2.0,
          priceLineVisible: false,
        });
        const relPts = [];
        for (const [t, v] of curve.points) {
          const pv = pMap.get(t);
          if (pv != null && v > 0) relPts.push({ time: t, value: (pv / v) * 100 });
        }
        ser.setData(relPts);
        cmpSeriesList.push(ser);
        legHtml.push(
          `<span class="leg-chip"><i class="dot" style="background:${color}"></i><strong>${escapeHtml(
            primaryCurve.symbol
          )} / ${escapeHtml(curve.symbol)}</strong> (100 = parity)</span>`
        );
      });
    } else {
      rep.rebased_curves.forEach((curve, idx) => {
        const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
        const ser = cmpChart.addSeries(LWC.LineSeries, {
          color,
          lineWidth: idx === 0 ? 2.4 : 1.7,
          priceLineVisible: false,
        });
        ser.setData(curve.points.map(([time, value]) => ({ time, value })));
        cmpSeriesList.push(ser);
        legHtml.push(
          `<span class="leg-chip"><i class="dot" style="background:${color}"></i><strong>${escapeHtml(
            curve.symbol
          )}</strong></span>`
        );
      });
    }
    cmpChart.timeScale().fitContent();
    if ($("inv-cmp-legend")) $("inv-cmp-legend").innerHTML = legHtml.join("");
  }

  async function ensureCompareLoaded(customSyms = null) {
    const primary = state.symbol;
    if (!primary) return;
    let syms = customSyms;
    if (!syms || syms.length < 2) {
      const defaultPeers = activePeerRows
        .filter((r) => !r.isTarget && r.symbol)
        .slice(0, 2)
        .map((r) => r.symbol);
      const fallbackBench = state.watchlist.filter((s) => s !== primary).slice(0, 2);
      syms = Array.from(new Set([primary, ...defaultPeers, ...fallbackBench])).slice(0, 4);
    }
    if (syms.length < 2) return;
    cmpSymbols = syms;

    if ($("inv-cmp-tbody")) {
      $("inv-cmp-tbody").innerHTML = `<tr><td colspan="9" class="empty-cell">Aligning multi-ticker total returns (${escapeHtml(
        syms.join(" vs ")
      )})...</td></tr>`;
    }

    try {
      const rep = await executeRelativeComparator(syms, cmpHorizon);
      if (state.symbol !== primary) return;
      lastCompareReport = rep;
      renderCompareChartFromReport(rep);

      if ($("inv-cmp-pair-stats") && rep.primary_pair) {
        const pp = rep.primary_pair;
        $("inv-cmp-pair-stats").textContent = `${pp.primary_symbol} vs ${pp.secondary_symbol} · Full Corr ${pp.full_correlation.toFixed(
          2
        )} · 60D Corr ${pp.rolling_60d_correlation.toFixed(2)} (${rep.aligned_bars} aligned sessions)`;
      }

      if ($("inv-cmp-tbody")) {
        $("inv-cmp-tbody").innerHTML = (rep.summaries || [])
          .map(
            (s, i) => `
            <tr>
              <td class="mono-val" style="font-weight:700;color:${COMPARE_COLORS[i % COMPARE_COLORS.length]}">${escapeHtml(s.symbol)}</td>
              <td>${escapeHtml(s.name)}</td>
              <td class="num-col ${s.total_return_pct >= 0 ? "positive" : "negative"}" style="font-weight:600">${fmtPct(s.total_return_pct)}</td>
              <td class="num-col">${fmtPct(s.cagr_pct)}</td>
              <td class="num-col">${s.annualized_volatility_pct.toFixed(1)}%</td>
              <td class="num-col" style="font-weight:600">${s.sharpe_ratio.toFixed(2)}</td>
              <td class="num-col negative">-${Math.abs(s.max_drawdown_pct).toFixed(1)}%</td>
              <td class="num-col">${s.correlation_to_primary.toFixed(2)}</td>
              <td class="num-col">${s.beta_to_primary.toFixed(2)}</td>
            </tr>`
          )
          .join("");
      }
    } catch (err) {
      if ($("inv-cmp-tbody")) {
        $("inv-cmp-tbody").innerHTML = `<tr><td colspan="9" class="empty-cell">Comparison unavailable: ${escapeHtml(
          err?.message || err
        )}</td></tr>`;
      }
    }
  }

  function renderInsidersAndRev13f() {
    const ins = activeInsiderPayload;
    const insTbody = $("inv-insider-tbody");
    if (insTbody && ins) {
      const s = ins.summary;
      if ($("inv-insider-badge") && s) {
        $("inv-insider-badge").textContent = s.signal_badge || "NEUTRAL";
        $("inv-insider-badge").className = `badge ${toneToBadgeClass(s.signal_tone)}`;
      }
      if ($("inv-insider-sub") && s) {
        $("inv-insider-sub").textContent = `90D Buys: ${fmtCompactUsd(s.open_market_buy_usd_90d)} (${
          s.unique_buyers_90d
        } buyers) · 90D Sales: ${fmtCompactUsd(s.open_market_sell_usd_90d)} (${s.unique_sellers_90d} sellers)`;
      }
      const txs = ins.transactions || [];
      if (!txs.length) {
        insTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">No recent Form 4 open-market transactions parsed for ${escapeHtml(
          state.symbol
        )}.</td></tr>`;
      } else {
        insTbody.innerHTML = txs
          .map((t) => {
            const cls = t.code === "P" ? "badge-pass" : t.code === "S" ? "badge-fail" : "";
            return `
              <tr>
                <td class="mono-val">${escapeHtml(t.transaction_date || t.filing_date)}</td>
                <td><div style="font-weight:600">${escapeHtml(t.owner_name)}</div><div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(t.role)}</div></td>
                <td><a href="${escapeHtml(safeHttpUrl(t.url))}" target="_blank" rel="noopener"><span class="badge ${cls}">${escapeHtml(t.action_label)}</span></a></td>
                <td class="num-col mono-val">${Number(t.shares || 0).toLocaleString()}</td>
                <td class="num-col mono-val">${t.value_usd > 0 ? fmtCompactUsd(t.value_usd) : "—"}</td>
              </tr>`;
          })
          .join("");
      }
    }

    const rev = activeRev13fPayload;
    const revTbody = $("inv-rev13f-tbody");
    if ($("inv-rev13f-sym")) $("inv-rev13f-sym").textContent = state.symbol;
    if (revTbody && rev) {
      if ($("inv-rev13f-sub")) {
        $("inv-rev13f-sub").textContent = `${Number(rev.total_filers_matched || 0).toLocaleString()} recent SEC Form 13F-HR filings mention "${
          rev.query || state.symbol
        }" — click any manager to open full 13F book`;
      }
      const holders = rev.holders || [];
      if (!holders.length) {
        revTbody.innerHTML = `<tr><td colspan="3" class="empty-cell">No recent Form 13F-HR mentions indexed for ${escapeHtml(
          state.symbol
        )}.</td></tr>`;
      } else {
        revTbody.innerHTML = holders
          .map(
            (h) => `
            <tr data-rev-cik="${escapeHtml(h.cik)}">
              <td><div class="entity-cell" style="gap:9px;">${renderInstitutionIconHtml({ cik: h.cik, name: h.institution_name, category_label: h.category, ticker: h.ticker }, { size: 26 })}<div class="entity-cell-text"><strong>${escapeHtml(h.institution_name)}</strong><div style="font-size:10.5px;color:var(--text-muted)">CIK ${escapeHtml(h.cik)}${h.location ? ` · ${escapeHtml(h.location)}` : ""}</div></div></div></td>
              <td><span class="pill-tag">${escapeHtml(h.category || "13F Manager")}</span></td>
              <td class="mono-val">${escapeHtml(h.filing_date || "—")}</td>
            </tr>`
          )
          .join("");
        revTbody.querySelectorAll("tr[data-rev-cik]").forEach((tr) => {
          tr.addEventListener("click", () => {
            state.selectedInstitutionCik = tr.dataset.revCik;
            navigateTo("institutions");
          });
        });
      }
    }
  }

  async function ensureInsidersAnd13fLoaded() {
    const sym = state.symbol;
    const d = state.investorDossier;
    if (!sym || sym.startsWith("STRESS-") || d?.security_kind === "Digital Asset") return;
    if (activeInsiderPayload?.symbol === sym && activeRev13fPayload?.symbol === sym) {
      renderInsidersAndRev13f();
      return;
    }
    const [ins, rev] = await Promise.all([
      fetchInsiderFlow(sym).catch(() => null),
      fetchReverse13fHolders(sym, d?.name || "").catch(() => null),
    ]);
    if (state.symbol !== sym) return;
    activeInsiderPayload = ins || { symbol: sym, transactions: [], summary: null };
    activeRev13fPayload = rev || { symbol: sym, holders: [] };
    renderInsidersAndRev13f();
  }

  function renderSecFilingsRows() {
    const tbody = $("inv-filings-tbody");
    const metaEl = $("inv-filings-meta");
    if (!tbody) return;
    if (!activeFilingsPayload || !Array.isArray(activeFilingsPayload.filings)) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Querying live SEC EDGAR submissions...</td></tr>`;
      return;
    }
    const { symbol, cik, company_name, sic_description, fiscal_year_end, filings } = activeFilingsPayload;
    if (metaEl) {
      if (cik) {
        const fy =
          fiscal_year_end && fiscal_year_end.length === 4
            ? ` · FYE ${fiscal_year_end.slice(0, 2)}/${fiscal_year_end.slice(2)}`
            : "";
        metaEl.textContent = `${company_name || symbol} · SEC CIK ${cik}${sic_description ? ` · ${sic_description}` : ""}${fy}`;
      } else {
        metaEl.textContent = `Direct corporate Form 10-K/10-Q/8-K filings apply to SEC-registered corporate issuers (${symbol} is priced via fund/exchange feed).`;
      }
    }

    const filter = state.investorFilingsFilter || "ALL";
    const filtered = filings.filter((item) => {
      const fm = String(item.form || "").toUpperCase();
      if (filter === "PERIODIC") return fm.startsWith("10-K") || fm.startsWith("10-Q") || fm === "20-F" || fm === "40-F";
      if (filter === "EVENTS") return fm.startsWith("8-K") || fm === "6-K";
      if (filter === "INSIDER") return fm === "4" || fm.startsWith("SC 13") || fm === "DEF 14A";
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${
        cik ? "No recent SEC filings match the selected form filter." : `No corporate SEC 10-K/10-Q submissions indexed for ${escapeHtml(symbol)}.`
      }</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((f) => {
        const fm = String(f.form || "");
        const badgeCls = f.is_material_alert
          ? "badge-fail"
          : fm.startsWith("10-K") || fm.startsWith("10-Q") || fm === "20-F"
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
              ${f.is_material_alert ? ' <span class="badge badge-fail" style="margin-left:5px;">MATERIAL EVENT</span>' : ""}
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
    const isCrypto = d.security_kind === "Digital Asset";
    if ($("inv-sec-filings-card")) $("inv-sec-filings-card").hidden = isCrypto || sym.startsWith("STRESS-");

    const [peersRes, filingsRes, analystRes] = await Promise.all([
      fetchLiveSectorPeers(sym, 5).catch(() => ({ sectorLabel: d.universe, rows: [] })),
      isCrypto || sym.startsWith("STRESS-")
        ? Promise.resolve({ symbol: sym, cik: null, filings: [] })
        : fetchCompanyFilings(sym).catch(() => ({ symbol: sym, cik: null, filings: [] })),
      isCrypto || sym.startsWith("STRESS-")
        ? Promise.resolve({ symbol: sym, available: false })
        : fetchAnalystTargets(sym).catch(() => ({ symbol: sym, available: false })),
    ]);

    if (seq !== contextReqSeq || state.symbol !== sym) return;
    if ($("inv-peers-sector-label")) {
      $("inv-peers-sector-label").textContent = peersRes.sectorLabel || d.universe || "Live Peers";
    }
    activePeerRows = peersRes.rows || [];
    activeAnalystPayload = analystRes;
    renderPeerTable();
    renderAnalystsView();
    syncHeroActionButtons();
    if (!isCrypto && !sym.startsWith("STRESS-")) {
      activeFilingsPayload = filingsRes;
      renderSecFilingsRows();
    }
    if (activeTab() === "compare") ensureCompareLoaded();
    if (activeTab() === "financials") ensureXbrlLoaded();
    if (activeTab() === "analysts") renderAnalystsView();
    if (activeTab() === "filings") ensureInsidersAnd13fLoaded();
  }

  function updateLiveStatusPill(st) {
    const pill = $("inv-live-pill");
    const dot = $("inv-live-dot");
    const lbl = $("inv-live-label");
    if (!pill || !dot || !lbl) return;
    const mode = st?.mode || "live";
    const ms = String(st?.marketStatus || "").toUpperCase();
    const tm = formatTickTimeLabel(st?.lastTime);

    let dotState = "live";
    let text = "Live";
    if (mode === "paused") {
      dotState = "closed";
      text = "Paused";
    } else if (ms === "LIVE_24_7") {
      dotState = "open";
      text = tm ? `24/7 Live · ${tm}` : "24/7 Live";
    } else if (ms === "REG_MKT" || ms === "OPEN") {
      dotState = "open";
      text = tm ? `Live · ${tm}` : "Live";
    } else if (ms === "PRE_MKT" || ms.includes("PRE")) {
      dotState = "extended";
      text = tm ? `Pre-Market · ${tm}` : "Pre-Market";
    } else if (ms === "POST_MKT" || ms.includes("POST") || ms.includes("AFTER")) {
      dotState = "extended";
      text = tm ? `After-Hours · ${tm}` : "After-Hours";
    } else if (ms === "NAV") {
      dotState = "closed";
      text = "Daily NAV";
    } else if (mode === "closed" || ms === "CLOSED") {
      dotState = "closed";
      text = "Market Closed";
    } else if (tm) {
      text = `Live · ${tm}`;
    }

    pill.dataset.state = dotState;
    dot.dataset.state = dotState;
    lbl.textContent = text;
  }

  function applyLiveTick(tick) {
    if (!tick || tick.symbol !== state.symbol || !Number.isFinite(Number(tick.last))) return;
    const px = Number(tick.last);
    const priceEl = $("inv-last-price");
    if (priceEl) {
      const prevPx = lastTickPrice;
      priceEl.textContent = fmtPrice(px);
      if (prevPx != null && Math.abs(px - prevPx) > 1e-8) {
        priceEl.classList.remove("tick-flash-up", "tick-flash-down");
        void priceEl.offsetWidth;
        priceEl.classList.add(px > prevPx ? "tick-flash-up" : "tick-flash-down");
        if (flashTimer) clearTimeout(flashTimer);
        flashTimer = setTimeout(() => {
          priceEl.classList.remove("tick-flash-up", "tick-flash-down");
        }, 680);
      }
      lastTickPrice = px;
    }

    const chgEl = $("inv-day-chg");
    if (chgEl && (tick.change_pct != null || tick.change != null)) {
      const pct = tick.change_pct;
      const absChg = tick.change;
      const sign = (absChg ?? pct ?? 0) >= 0 ? "+" : "-";
      const dollarPart =
        absChg != null && Number.isFinite(Number(absChg))
          ? `${sign}${fmtPrice(Math.abs(Number(absChg)))} `
          : "";
      const pctPart = pct != null && Number.isFinite(Number(pct)) ? `(${fmtPct(Number(pct))})` : "";
      chgEl.textContent = `${dollarPart}${pctPart}`.trim();
      chgEl.className = `dossier-chg mono-val ${(pct ?? absChg ?? 0) >= 0 ? "pos" : "neg"}`;
    }

    if ($("inv-ext-hours-pill")) {
      if (tick.extended_last != null && tick.extended_change_pct != null) {
        $("inv-ext-hours-pill").hidden = false;
        const extLbl =
          tick.extended_type === "PRE_MKT"
            ? "Pre-Market"
            : tick.extended_type === "POST_MKT"
            ? "After-Hours"
            : tick.extended_type || "Ext";
        $("inv-ext-hours-pill").textContent = `${extLbl}: ${fmtPrice(tick.extended_last)} (${fmtPct(
          tick.extended_change_pct
        )})`;
      }
    }

    if ($("inv-mkt-status-badge") && tick.market_status && tick.market_status !== "LIVE_24_7") {
      $("inv-mkt-status-badge").hidden = false;
      $("inv-mkt-status-badge").textContent =
        tick.market_status === "REG_MKT"
          ? "Market Open"
          : tick.market_status === "PRE_MKT"
          ? "Pre-Market"
          : tick.market_status === "POST_MKT"
          ? "After-Hours"
          : "Market Closed";
    }

    const ohlcEl = $("inv-session-ohlc");
    if (ohlcEl) {
      const segs = [];
      if (tick.open != null) segs.push(`<span>Open <strong class="mono-val">${fmtPrice(tick.open)}</strong></span>`);
      if (tick.low != null && tick.high != null) {
        segs.push(
          `<span>Day Range <strong class="mono-val">${fmtPrice(tick.low)} – ${fmtPrice(tick.high)}</strong></span>`
        );
      }
      if (tick.prev_close != null) {
        segs.push(`<span>Prev Close <strong class="mono-val">${fmtPrice(tick.prev_close)}</strong></span>`);
      }
      if (tick.volume != null && tick.volume > 0) {
        segs.push(`<span>Vol <strong class="mono-val">${fmtVol(tick.volume)}</strong></span>`);
      }
      if (segs.length) {
        ohlcEl.hidden = false;
        ohlcEl.innerHTML = segs.join('<span class="session-sep">·</span>');
      }
    }

    updateLiveStatusPill({
      mode: liveTickerCtrl?.isPaused?.() ? "paused" : tick.market_status === "CLOSED" ? "closed" : "live",
      transport: tick.transport,
      marketStatus: tick.market_status,
      lastTime: tick.last_time,
    });

    const pctTag = tick.change_pct != null ? ` (${fmtPct(tick.change_pct)})` : "";
    document.title = `${tick.symbol} ${fmtPrice(px)}${pctTag} — OxideQuant`;

    const candles = state.investorDossier?.candles;
    if (candleSeries && candles?.length && state.investorDossier?.symbol === tick.symbol) {
      const lastBar = candles[candles.length - 1];
      const nextHigh = Math.max(lastBar.high, px, tick.high ?? px);
      const nextLow = Math.min(lastBar.low, px, tick.low ?? px);
      lastBar.close = px;
      lastBar.high = nextHigh;
      lastBar.low = nextLow;
      try {
        candleSeries.update({
          time: lastBar.timestamp,
          open: lastBar.open,
          high: nextHigh,
          low: nextLow,
          close: px,
        });
      } catch (_) {}
      candleByTs.set(lastBar.timestamp, lastBar);
    }

    const prevQ = state.watchlistQuotes.get(tick.symbol) || { symbol: tick.symbol };
    state.watchlistQuotes.set(tick.symbol, {
      ...prevQ,
      last: px,
      change_pct: tick.change_pct ?? prevQ.change_pct,
      market_status: tick.market_status || prevQ.market_status,
      extended_last: tick.extended_last ?? prevQ.extended_last,
      extended_change_pct: tick.extended_change_pct ?? prevQ.extended_change_pct,
      extended_type: tick.extended_type ?? prevQ.extended_type,
    });
    if (tick.market_status && tick.market_status !== "LIVE_24_7") {
      state.marketStatus = tick.market_status;
      syncHeaderMarketStatus();
    }
    notifyStore("watchlist_quotes");
  }

  function startLiveTickerForActiveSymbol() {
    liveTickerCtrl?.destroy();
    liveTickerCtrl = null;
    lastTickPrice = state.investorDossier?.symbol === state.symbol ? state.investorDossier.last_price : null;
    if ($("inv-session-ohlc")) $("inv-session-ohlc").hidden = true;
    const sym = state.symbol;
    if (!sym || sym.startsWith("STRESS-")) {
      updateLiveStatusPill({ mode: "closed", marketStatus: "CLOSED" });
      return;
    }
    updateLiveStatusPill({ mode: "live", marketStatus: "" });
    liveTickerCtrl = subscribeLiveTicker(sym, {
      onTick: applyLiveTick,
      onStatus: updateLiveStatusPill,
    });
  }

  function renderDossier(d) {
    if (!d || !$("inv-symbol")) return;
    const f = d.fundamentals || {};
    const liveQ = state.watchlistQuotes.get(d.symbol);

    $("inv-kind-badge").textContent = d.security_kind;
    $("inv-universe-badge").textContent = d.universe;
    $("inv-issuer-badge").textContent = d.issuer_or_industry;

    const mktStatus = f.market_status || liveQ?.market_status;
    if ($("inv-mkt-status-badge")) {
      if (mktStatus) {
        $("inv-mkt-status-badge").hidden = false;
        $("inv-mkt-status-badge").textContent =
          mktStatus === "REG_MKT"
            ? "Market Open"
            : mktStatus === "PRE_MKT"
            ? "Pre-Market"
            : mktStatus === "POST_MKT"
            ? "After-Hours"
            : "Market Closed";
      } else {
        $("inv-mkt-status-badge").hidden = true;
      }
    }

    const extLast = f.extended_last ?? liveQ?.extended_last;
    const extChg = f.extended_change_pct ?? liveQ?.extended_change_pct;
    const extType = f.extended_type || liveQ?.extended_type || "Ext";
    if ($("inv-ext-hours-pill")) {
      if (extLast != null && extChg != null) {
        $("inv-ext-hours-pill").hidden = false;
        $("inv-ext-hours-pill").textContent = `${extType}: ${fmtPrice(extLast)} (${fmtPct(extChg)})`;
      } else {
        $("inv-ext-hours-pill").hidden = true;
      }
    }

    const earnEl = $("inv-earnings-badge");
    if (earnEl) {
      if (f.next_earnings_date) {
        earnEl.hidden = false;
        earnEl.textContent = `Next Earnings: ${formatCalendarCountdown(f.next_earnings_date)}`;
      } else earnEl.hidden = true;
    }
    const divEl = $("inv-div-badge");
    if (divEl) {
      if (f.div_ex_date) {
        divEl.hidden = false;
        divEl.textContent = `Ex-Div: ${formatCalendarCountdown(f.div_ex_date)}`;
      } else divEl.hidden = true;
    }

    if ($("inv-hero-icon")) {
      const heroSector =
        d.security_kind === "Digital Asset"
          ? "crypto_spot"
          : d.security_kind === "Mutual Fund"
          ? "mutual_fund"
          : d.security_kind === "ETF"
          ? "passive_etf"
          : "";
      $("inv-hero-icon").innerHTML = renderTickerIconHtml(d.symbol, {
        size: 40,
        meta: { sector: heroSector },
      });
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
      $("inv-fractal-chip").textContent = `H ${(d.hurst_exponent ?? 0.5).toFixed(2)} · ER ${(d.efficiency_ratio ?? 0.35).toFixed(2)}`;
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

    const isBuy = d.overall_verdict.includes("BUY") || d.overall_verdict === "ACCUMULATE";
    const isBad = d.overall_verdict.includes("SELL") || d.overall_verdict === "REDUCE";
    $("inv-verdict-card").className = `dossier-verdict-box ${isBuy ? "verdict-buy" : isBad ? "verdict-cautious" : "verdict-hold"}`;
    $("inv-overall-score").textContent = `${d.overall_score.toFixed(0)} / 100`;
    $("inv-overall-verdict").textContent = d.overall_verdict;
    $("inv-overall-verdict").className = `verdict-banner-label ${isBuy ? "positive" : isBad ? "negative" : ""}`;
    $("inv-headline-thesis").textContent = d.headline_thesis;
    $("inv-pin-label").textContent = state.watchlist.includes(d.symbol) ? "Pinned" : "Pin Watchlist";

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
      $("inv-rr-pill").className = `badge mono-val ${rr >= 2.0 ? "badge-pass" : rr >= 1.2 ? "badge-warn" : "badge-fail"}`;
    }
    const upMaj = Number(pz.upside_to_major_pct ?? 0);
    const upRes = Number(pz.upside_to_resistance_pct ?? 0);
    const riskStop = Number(pz.risk_to_stop_pct ?? 0);
    if ($("inv-zone-major-res")) {
      $("inv-zone-major-res").textContent = `${fmtPrice(pz.major_resistance_level ?? pz.resistance_level)}${upMaj > 0 ? ` (+${upMaj.toFixed(1)}%)` : ""}`;
    }
    $("inv-zone-res").textContent = `${fmtPrice(pz.resistance_level)}${upRes > 0 ? ` (+${upRes.toFixed(1)}%)` : ""}`;
    $("inv-zone-acc").textContent = `${fmtPrice(pz.accumulation_low)} – ${fmtPrice(pz.accumulation_high)}`;
    $("inv-zone-sup").textContent = fmtPrice(pz.support_level);
    $("inv-zone-stop").textContent = `${fmtPrice(pz.protective_stop)}${riskStop > 0 ? ` (-${riskStop.toFixed(1)}%)` : ""}`;

    renderTechnicalGuide(d);

    const isFund = d.security_kind === "Mutual Fund" || d.security_kind === "Exchange-Traded Fund" || d.security_kind === "Passive ETF";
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
          ["ROE / ROA", `${f.roe_pct != null ? `${f.roe_pct.toFixed(1)}%` : "—"} / ${f.roa_pct != null ? `${f.roa_pct.toFixed(1)}%` : "—"}`],
          ["Debt / Equity & P/B", `${f.debt_to_equity_pct != null ? `${f.debt_to_equity_pct.toFixed(1)}%` : "—"} · P/B ${f.price_to_book != null ? `${f.price_to_book.toFixed(2)}x` : "—"}`],
          ["Dividend Yield & Beta", `${f.dividend_yield_pct != null ? `${f.dividend_yield_pct.toFixed(2)}%` : "0.00%"} · Beta ${f.beta != null ? f.beta.toFixed(2) : "—"}`],
        ];

    $("inv-fundamentals-grid").innerHTML = fundItems
      .map(([label, val]) => `<div class="fund-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(val)}</strong></div>`)
      .join("");

    $("inv-bull-list").innerHTML = (d.bull_case || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
    $("inv-bear-list").innerHTML = (d.bear_risks || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");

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
    syncHeroActionButtons();
  }

  const ALERT_CONDITION_LABELS = {
    price_below: "Price Drops Below",
    price_above: "Price Rises Above",
    rsi_below: "RSI(14) Below",
    rsi_above: "RSI(14) Above",
    pe_below: "Forward P/E Below",
    resistance_break: "20D Resistance Breakout",
    support_break: "20D Support Breakdown",
  };

  function describeAlertCondition(cond, val) {
    const label = ALERT_CONDITION_LABELS[cond] || String(cond || "").replace(/_/g, " ");
    if (val == null || !Number.isFinite(Number(val))) return label;
    const n = Number(val);
    if (cond === "price_below" || cond === "price_above") return `${label} ${fmtPrice(n)}`;
    if (cond === "pe_below") return `${label} ${n.toFixed(1)}x`;
    return `${label} ${n.toFixed(n % 1 === 0 ? 0 : 2)}`;
  }

  function findExistingActiveAlert(sym, cond, val) {
    return (state.priceAlerts || []).find((a) => {
      if (!a || a.is_active === false || a.symbol !== sym || a.condition_type !== cond) return false;
      if (val == null) return true;
      return a.threshold_value != null && Math.abs(Number(a.threshold_value) - Number(val)) < 0.02;
    });
  }

  function syncHeroActionButtons() {
    const sym = state.symbol;
    const inWatch = state.watchlist.includes(sym);
    const pinBtn = $("btn-inv-pin-watch");
    if (pinBtn) {
      pinBtn.classList.toggle("is-added", inWatch);
      if ($("inv-pin-label")) $("inv-pin-label").textContent = inWatch ? "Pinned" : "Pin Watchlist";
    }

    const inPort = state.portfolioSymbols.includes(sym);
    const portBtn = $("btn-inv-add-portfolio");
    if (portBtn) {
      portBtn.classList.toggle("btn-tonal", inPort);
      portBtn.classList.toggle("btn-outline", !inPort);
      portBtn.classList.toggle("is-added", inPort);
      if ($("inv-port-label")) {
        $("inv-port-label").textContent = inPort ? "In Portfolio" : "+ Portfolio";
      }
    }

    const symAlerts = (state.priceAlerts || []).filter((a) => a && a.is_active !== false && a.symbol === sym);
    const alertBtn = $("btn-inv-quick-alert");
    if (alertBtn) {
      const open = activeDrawerMode === "alert";
      alertBtn.setAttribute("aria-expanded", String(open));
      alertBtn.classList.toggle("btn-tonal", open || symAlerts.length > 0);
      alertBtn.classList.toggle("btn-outline", !open && symAlerts.length === 0);
      alertBtn.classList.toggle("is-added", symAlerts.length > 0);
      if ($("inv-alert-label")) {
        $("inv-alert-label").textContent = symAlerts.length > 0 ? `Alerts (${symAlerts.length})` : "+ Alert";
      }
    }

    const symNotes = (state.investmentJournal || []).filter((j) => j && j.symbol === sym);
    const journalBtn = $("btn-inv-quick-journal");
    if (journalBtn) {
      const open = activeDrawerMode === "journal";
      journalBtn.setAttribute("aria-expanded", String(open));
      journalBtn.classList.toggle("btn-tonal", open || symNotes.length > 0);
      journalBtn.classList.toggle("btn-outline", !open && symNotes.length === 0);
      journalBtn.classList.toggle("is-added", symNotes.length > 0);
      if ($("inv-journal-label")) {
        $("inv-journal-label").textContent = symNotes.length > 0 ? `Notes (${symNotes.length})` : "+ Thesis";
      }
    }

    // Sync 1-click zone alert buttons so already-set levels show clear active state
    const d = state.investorDossier?.symbol === sym ? state.investorDossier : null;
    document.querySelectorAll("[data-qalert]").forEach((btn) => {
      const kind = btn.dataset.qalert;
      let cond = null;
      let val = null;
      if (kind === "resistance" && d?.price_zones?.resistance_level > 0) {
        cond = "price_above";
        val = Number(d.price_zones.resistance_level);
      } else if (kind === "support" && d?.price_zones?.support_level > 0) {
        cond = "price_below";
        val = Number(d.price_zones.support_level);
      } else if (kind === "stop" && d?.price_zones?.protective_stop > 0) {
        cond = "price_below";
        val = Number(d.price_zones.protective_stop);
      } else if (kind === "analyst_avg" && activeAnalystPayload?.price_targets?.average > 0) {
        val = Number(activeAnalystPayload.price_targets.average);
        cond = val >= Number(d?.last_price || 0) ? "price_above" : "price_below";
      }
      const isSet = Boolean(cond && findExistingActiveAlert(sym, cond, val));
      btn.classList.toggle("is-set", isSet);
      btn.textContent = isSet
        ? "Alert Set"
        : kind === "analyst_avg"
        ? "+ Alert Avg Target"
        : "+ Alert";
    });
  }

  function closeQuickDrawer() {
    const drawer = $("inv-quick-action-drawer");
    activeDrawerMode = null;
    if (drawer) {
      drawer.hidden = true;
      drawer.classList.remove("drawer-pulse");
    }
    syncHeroActionButtons();
  }

  function openQuickDrawer(mode) {
    const drawer = $("inv-quick-action-drawer");
    if (!drawer) return;
    if (!drawer.hidden && activeDrawerMode === mode) {
      closeQuickDrawer();
      return;
    }
    const sym = String(state.symbol || "").trim().toUpperCase();
    if (!sym) {
      showToast("Select a ticker first", { tone: "warn" });
      return;
    }
    const d = state.investorDossier?.symbol === sym ? state.investorDossier : null;
    const liveQ = state.watchlistQuotes.get(sym);
    const refPrice = Number(d?.last_price ?? liveQ?.last ?? 0);
    const hasPrice = Number.isFinite(refPrice) && refPrice > 0;

    activeDrawerMode = mode;
    drawer.hidden = false;
    drawer.classList.remove("drawer-pulse");
    void drawer.offsetWidth;
    drawer.classList.add("drawer-pulse");
    syncHeroActionButtons();

    if (mode === "alert") {
      const defTarget = hasPrice ? (refPrice * 0.95).toFixed(2) : "";
      const activeAlerts = (state.priceAlerts || []).filter(
        (a) => a && a.is_active !== false && a.symbol === sym
      );
      const existingHtml = activeAlerts.length
        ? `<div class="quick-drawer-existing">
            <span class="field-label" style="margin-bottom:4px;">Active Alerts (${activeAlerts.length})</span>
            ${activeAlerts
              .map(
                (a) => `<div class="quick-drawer-chip-row">
                  <span class="quick-drawer-chip-text">${escapeHtml(
                    describeAlertCondition(a.condition_type, a.threshold_value)
                  )}${a.note ? ` · ${escapeHtml(a.note)}` : ""}</span>
                  <button type="button" class="btn-outline xs btn-qa-del" data-del-alert="${escapeHtml(a.id)}">Remove</button>
                </div>`
              )
              .join("")}
          </div>`
        : "";
      drawer.innerHTML = `
        <div class="quick-drawer-head">
          <div style="display:flex;align-items:center;gap:8px;">
            <svg class="icon-14" style="color:var(--accent-primary)"><use href="#ic-bell"></use></svg>
            <strong>Price &amp; Technical Alert · ${escapeHtml(sym)}</strong>
            ${hasPrice ? `<span class="pill-tag mono-val">${fmtPrice(refPrice)}</span>` : ""}
          </div>
          <button type="button" class="icon-btn xs" id="qa-close-x" aria-label="Close"><svg class="icon-14"><use href="#ic-close"></use></svg></button>
        </div>
        <form id="inv-quick-alert-form" class="quick-drawer-form">
          <div class="quick-drawer-field">
            <span class="field-label">Condition</span>
            <select id="qa-cond" class="select-input">
              <option value="price_below">Price Drops Below ($)</option>
              <option value="price_above">Price Rises Above ($)</option>
              <option value="rsi_below">RSI(14) Oversold Below</option>
              <option value="rsi_above">RSI(14) Overbought Above</option>
              <option value="pe_below">Forward P/E Below (x)</option>
              <option value="resistance_break">20D Resistance Breakout</option>
              <option value="support_break">20D Support Breakdown</option>
            </select>
          </div>
          <div class="quick-drawer-field" id="qa-val-wrap">
            <span class="field-label" id="qa-val-label">Threshold ($)</span>
            <input type="number" step="any" min="0" inputmode="decimal" id="qa-val" class="text-input mono-val" value="${defTarget}" placeholder="${
        hasPrice ? defTarget : "Target price"
      }" />
          </div>
          <div class="quick-drawer-field quick-drawer-grow">
            <span class="field-label">Note (Optional)</span>
            <input type="text" id="qa-note" class="text-input" placeholder="e.g. Staged buy zone near support..." maxlength="120" />
          </div>
          <div class="quick-drawer-actions">
            <button type="submit" class="btn-primary compact" id="qa-submit">Save Alert</button>
            <button type="button" class="btn-outline compact" id="qa-cancel">Cancel</button>
          </div>
        </form>
        ${existingHtml}
      `;

      const condEl = drawer.querySelector("#qa-cond");
      const valWrap = drawer.querySelector("#qa-val-wrap");
      const valLabel = drawer.querySelector("#qa-val-label");
      const valInput = drawer.querySelector("#qa-val");
      const syncCondInputs = () => {
        const c = condEl.value;
        if (c === "resistance_break" || c === "support_break") {
          valWrap.hidden = true;
          valInput.value = "";
        } else {
          valWrap.hidden = false;
          if (c === "rsi_below") {
            valLabel.textContent = "RSI Threshold (0–100)";
            valInput.value = "30";
          } else if (c === "rsi_above") {
            valLabel.textContent = "RSI Threshold (0–100)";
            valInput.value = "70";
          } else if (c === "pe_below") {
            valLabel.textContent = "Forward P/E (x)";
            valInput.value = d?.fundamentals?.forward_pe
              ? Math.max(5, Math.round(Number(d.fundamentals.forward_pe) * 0.85)).toString()
              : "20";
          } else if (c === "price_above") {
            valLabel.textContent = "Threshold ($)";
            valInput.value = hasPrice ? (refPrice * 1.05).toFixed(2) : "";
          } else {
            valLabel.textContent = "Threshold ($)";
            valInput.value = hasPrice ? (refPrice * 0.95).toFixed(2) : "";
          }
        }
      };
      condEl.addEventListener("change", syncCondInputs);

      drawer.querySelector("#qa-cancel")?.addEventListener("click", closeQuickDrawer);
      drawer.querySelector("#qa-close-x")?.addEventListener("click", closeQuickDrawer);
      drawer.querySelectorAll("[data-del-alert]").forEach((delBtn) => {
        delBtn.addEventListener("click", async () => {
          delBtn.disabled = true;
          delBtn.textContent = "Removing...";
          try {
            await deletePriceAlert(delBtn.dataset.delAlert);
            evaluateActivePriceAlerts();
            showToast(`Removed alert for ${sym}`, { tone: "info" });
            activeDrawerMode = null;
            openQuickDrawer("alert");
          } catch (err) {
            delBtn.disabled = false;
            delBtn.textContent = "Remove";
            showToast(`Could not remove alert: ${err?.message || err}`, { tone: "error" });
          }
        });
      });

      drawer.querySelector("#inv-quick-alert-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const cond = condEl.value;
        const needsVal = cond !== "resistance_break" && cond !== "support_break";
        const rawVal = valInput.value.trim();
        const val = rawVal !== "" ? Number(rawVal) : NaN;
        if (needsVal && (!Number.isFinite(val) || val <= 0)) {
          showToast("Enter a valid positive threshold value", { tone: "warn" });
          valInput.focus();
          return;
        }
        const note = (drawer.querySelector("#qa-note").value || "").trim();
        const submitBtn = drawer.querySelector("#qa-submit");
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Saving...";
        }
        try {
          await persistPriceAlert({
            symbol: sym,
            condition_type: cond,
            threshold_value: needsVal ? Number(val.toFixed(2)) : null,
            note,
            is_active: true,
          });
          evaluateActivePriceAlerts();
          closeQuickDrawer();
          showToast(
            `Alert saved: ${sym} · ${describeAlertCondition(cond, needsVal ? val : null)}`,
            {
              tone: "success",
              actionLabel: "Manage Alerts",
              onAction: () => navigateTo("workspace"),
            }
          );
        } catch (err) {
          showToast(`Could not save alert: ${err?.message || err}`, { tone: "error" });
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "Save Alert";
          }
        }
      });

      drawer.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => valInput?.focus?.(), 180);
    } else if (mode === "journal") {
      const targetSeed = Number(
        activeDcfReport?.fair_value_per_share || d?.price_zones?.resistance_level || refPrice || 0
      );
      const targetVal = Number.isFinite(targetSeed) && targetSeed > 0 ? targetSeed.toFixed(2) : "";
      drawer.innerHTML = `
        <div class="quick-drawer-head">
          <div style="display:flex;align-items:center;gap:8px;">
            <svg class="icon-14" style="color:var(--accent-primary)"><use href="#ic-book"></use></svg>
            <strong>Investment Thesis Note · ${escapeHtml(sym)}</strong>
            ${hasPrice ? `<span class="pill-tag mono-val">${fmtPrice(refPrice)}</span>` : ""}
          </div>
          <button type="button" class="icon-btn xs" id="qj-close-x" aria-label="Close"><svg class="icon-14"><use href="#ic-close"></use></svg></button>
        </div>
        <form id="inv-quick-journal-form" class="quick-drawer-form" style="flex-direction:column;">
          <div class="quick-drawer-form" style="width:100%;">
            <div class="quick-drawer-field">
              <span class="field-label">Stance</span>
              <select id="qj-stance" class="select-input">
                <option value="buy_thesis">Buy / Accumulate Thesis</option>
                <option value="hold_review">Hold / Quarterly Review</option>
                <option value="trim_sell">Trim / Exit Rationale</option>
                <option value="watchlist_idea">Watchlist Research Note</option>
              </select>
            </div>
            <div class="quick-drawer-field">
              <span class="field-label">Target Fair Value ($)</span>
              <input type="number" step="any" min="0" inputmode="decimal" id="qj-target" class="text-input mono-val" value="${targetVal}" placeholder="Fair value" />
            </div>
            <div class="quick-drawer-field quick-drawer-grow">
              <span class="field-label">Thesis Headline</span>
              <input type="text" id="qj-title" class="text-input" placeholder="Why are you buying, watching, or trimming ${escapeHtml(sym)}?" required maxlength="140" />
            </div>
          </div>
          <div class="quick-drawer-form" style="width:100%;">
            <input type="text" id="qj-body" class="text-input quick-drawer-grow" placeholder="Key catalysts, moat durability, or invalidation trigger..." maxlength="400" />
            <div class="quick-drawer-actions">
              <button type="submit" class="btn-primary compact" id="qj-submit">Save to Decision Journal</button>
              <button type="button" class="btn-outline compact" id="qj-cancel">Cancel</button>
            </div>
          </div>
        </form>
      `;
      drawer.querySelector("#qj-cancel")?.addEventListener("click", closeQuickDrawer);
      drawer.querySelector("#qj-close-x")?.addEventListener("click", closeQuickDrawer);
      drawer.querySelector("#inv-quick-journal-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const title = (drawer.querySelector("#qj-title").value || "").trim();
        if (!title) {
          showToast("Enter a thesis headline first", { tone: "warn" });
          drawer.querySelector("#qj-title")?.focus();
          return;
        }
        const submitBtn = drawer.querySelector("#qj-submit");
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Saving...";
        }
        try {
          await persistJournalEntry({
            symbol: sym,
            stance: drawer.querySelector("#qj-stance").value,
            title,
            thesis_notes: (drawer.querySelector("#qj-body").value || "").trim(),
            target_price: Number(drawer.querySelector("#qj-target").value) || null,
            snapshot_price: hasPrice ? refPrice : null,
            snapshot_pe: d?.fundamentals?.forward_pe ?? d?.fundamentals?.trailing_pe ?? null,
            snapshot_verdict: d?.overall_verdict || null,
          });
          closeQuickDrawer();
          showToast(`Recorded thesis note for ${sym}`, {
            tone: "success",
            actionLabel: "View Journal",
            onAction: () => navigateTo("workspace"),
          });
        } catch (err) {
          showToast(`Could not save note: ${err?.message || err}`, { tone: "error" });
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "Save to Decision Journal";
          }
        }
      });

      drawer.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => drawer.querySelector("#qj-title")?.focus?.(), 180);
    }
  }

  async function mountFull(outlet) {
      markActivation("dossier");
      outlet.innerHTML = template();
      const chartEl = $("tv-investor-chart");
      buildInvestorChart();
      aiBriefCtrl = mountAiBriefCard($("inv-ai-brief-slot"), {
        scope: "investor",
        title: "Grounded Equity & Fund Research Synthesis",
        subtitle: "Verified directly against live OHLCV technicals, observed fundamentals, and news catalysts",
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
        const cEl = $("tv-inv-compare-chart");
        if (cmpChart && cEl && cEl.clientWidth > 0 && cEl.clientHeight > 0) {
          cmpChart.resize(cEl.clientWidth, cEl.clientHeight);
        }
        const vbEl = $("tv-inv-valband-chart");
        if (valBandChart && vbEl && vbEl.clientWidth > 0 && vbEl.clientHeight > 0) {
          valBandChart.resize(vbEl.clientWidth, vbEl.clientHeight);
        }
        const anEl = $("tv-inv-analyst-chart");
        if (analystConeChart && anEl && anEl.clientWidth > 0 && anEl.clientHeight > 0) {
          analystConeChart.resize(anEl.clientWidth, anEl.clientHeight);
        }
        if (activeTab() === "financials" && activeXbrlPayload?.available) {
          renderXbrlBarVisual();
        }
        if (activeTab() === "analysts" && activeAnalystPayload?.available) {
          const dispCanvas = $("inv-analyst-dispersion-canvas");
          if (dispCanvas) {
            drawAnalystDispersionChart(
              dispCanvas,
              activeAnalystPayload.individual_ratings || [],
              Number(state.investorDossier?.last_price || 0),
              Number(activeAnalystPayload.price_targets?.average || 0)
            );
          }
        }
      };
      window.addEventListener("resize", onResize);

      // Sub-tabs + Hero analyst pill shortcut
      outlet.querySelectorAll("#inv-subtabs .subtab-btn").forEach((btn) => {
        btn.addEventListener("click", () => switchSubtab(btn.dataset.itab));
      });
      $("inv-analyst-hero-pill")?.addEventListener("click", () => switchSubtab("analysts"));

      // 1-Click Quick Alerts directly from Support, Resistance, Protective Stop & Wall St Target levels
      outlet.querySelectorAll("[data-qalert]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const d = state.investorDossier?.symbol === state.symbol ? state.investorDossier : null;
          if (!d) {
            showToast(`Loading price levels for ${state.symbol}...`, { tone: "info" });
            return;
          }
          const kind = btn.dataset.qalert;
          let cond = "price_above";
          let val = null;
          let note = "";
          if (kind === "resistance") {
            cond = "price_above";
            val = Number(d.price_zones?.resistance_level);
            note = `Breakout above ${d.symbol} immediate resistance`;
          } else if (kind === "support") {
            cond = "price_below";
            val = Number(d.price_zones?.support_level);
            note = `Pullback to ${d.symbol} primary support floor`;
          } else if (kind === "stop") {
            cond = "price_below";
            val = Number(d.price_zones?.protective_stop);
            note = `Protective ATR stop guardrail triggered on ${d.symbol}`;
          } else if (kind === "analyst_avg") {
            const avgPt = Number(activeAnalystPayload?.price_targets?.average);
            if (!Number.isFinite(avgPt) || avgPt <= 0) {
              showToast(`Analyst consensus target not available yet for ${d.symbol}`, { tone: "warn" });
              return;
            }
            cond = avgPt >= Number(d.last_price || 0) ? "price_above" : "price_below";
            val = avgPt;
            note = `Wall Street consensus average price target (${fmtPrice(avgPt)})`;
          }
          if (!Number.isFinite(val) || val <= 0) {
            showToast(`Price level not available yet for ${d.symbol}`, { tone: "warn" });
            return;
          }
          const roundedVal = Number(val.toFixed(2));
          if (findExistingActiveAlert(d.symbol, cond, roundedVal)) {
            syncHeroActionButtons();
            showToast(`Alert already active: ${d.symbol} ${cond === "price_above" ? "above" : "below"} ${fmtPrice(roundedVal)}`, {
              tone: "info",
              actionLabel: "Manage Alerts",
              onAction: () => navigateTo("workspace"),
            });
            return;
          }
          btn.disabled = true;
          try {
            await persistPriceAlert({
              symbol: d.symbol,
              condition_type: cond,
              threshold_value: roundedVal,
              note,
              is_active: true,
            });
            evaluateActivePriceAlerts();
            syncHeroActionButtons();
            showToast(
              `1-click alert set: ${d.symbol} ${cond === "price_above" ? "above" : "below"} ${fmtPrice(roundedVal)}`,
              {
                tone: "success",
                actionLabel: "Manage Alerts",
                onAction: () => navigateTo("workspace"),
              }
            );
          } catch (err) {
            showToast(`Could not set alert: ${err?.message || err}`, { tone: "error" });
          } finally {
            btn.disabled = false;
          }
        });
      });

      // XBRL YoY growth overlay toggle
      $("btn-inv-xbrl-yoy")?.addEventListener("click", () => {
        xbrlShowYoy = !xbrlShowYoy;
        $("btn-inv-xbrl-yoy")?.classList.toggle("active", xbrlShowYoy);
        renderXbrlBarVisual();
      });

      // Analyst Estimates Annual vs Quarterly toggle
      outlet.querySelectorAll("#inv-analyst-est-period .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          analystEstPeriod = btn.dataset.aep === "quarterly" ? "quarterly" : "annual";
          outlet
            .querySelectorAll("#inv-analyst-est-period .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          if (activeAnalystPayload) renderAnalystsView();
        });
      });

      // XBRL financial bar chart metric tabs + interactive hover
      outlet.querySelectorAll("#inv-xbrl-chart-metric .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          xbrlChartMetric = btn.dataset.xmetric || "rev_ni";
          outlet
            .querySelectorAll("#inv-xbrl-chart-metric .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderXbrlBarVisual();
        });
      });
      const xbrlCanvas = $("inv-xbrl-bars-canvas");
      const updateXbrlHoverFromClientX = (clientX) => {
        if (!xbrlCanvas) return;
        const rect = xbrlCanvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const hit = xbrlHitZones.find((z) => x >= z.xStart && x <= z.xEnd);
        const nextIdx = hit ? hit.idx : -1;
        if (nextIdx !== xbrlHoverIdx) {
          xbrlHoverIdx = nextIdx;
          renderXbrlBarVisual();
        }
      };
      xbrlCanvas?.addEventListener("mousemove", (ev) => updateXbrlHoverFromClientX(ev.clientX));
      xbrlCanvas?.addEventListener("pointerdown", (ev) => updateXbrlHoverFromClientX(ev.clientX));
      xbrlCanvas?.addEventListener("mouseleave", () => {
        if (xbrlHoverIdx !== -1) {
          xbrlHoverIdx = -1;
          renderXbrlBarVisual();
        }
      });

      // Historical P/E, P/S & P/FCF Valuation Bands toggles
      outlet.querySelectorAll("#inv-valband-metric .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const m = btn.dataset.vbm;
          valBandMetric = m === "ps" || m === "pfcf" ? m : "pe";
          outlet
            .querySelectorAll("#inv-valband-metric .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderValuationBandsVisual();
        });
      });
      outlet.querySelectorAll("#inv-valband-display .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          valBandDisplay = btn.dataset.vbd === "ratio" ? "ratio" : "bands";
          outlet
            .querySelectorAll("#inv-valband-display .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderValuationBandsVisual();
        });
      });

      // Multi-ticker overlay mode toggle & quick presets
      outlet.querySelectorAll("#inv-cmp-mode .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          cmpDisplayMode = btn.dataset.cmode === "relative" ? "relative" : "rebased";
          outlet
            .querySelectorAll("#inv-cmp-mode .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          if (lastCompareReport) renderCompareChartFromReport(lastCompareReport);
        });
      });
      outlet.querySelectorAll("#inv-cmp-quick-presets .filter-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          const preset = btn.dataset.cpreset || "";
          if (preset === "PEERS") {
            const peers = activePeerRows
              .filter((r) => !r.isTarget && r.symbol)
              .slice(0, 3)
              .map((r) => r.symbol);
            ensureCompareLoaded([state.symbol, ...peers]);
          } else {
            const syms = Array.from(new Set([state.symbol, ...preset.split(",")])).slice(0, 5);
            ensureCompareLoaded(syms);
          }
        });
      });

      // Indicators Popover toggle + outside click close
      $("btn-inv-ind-popover")?.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const pop = $("inv-ind-popover");
        if (!pop) return;
        const nextHidden = !pop.hidden;
        pop.hidden = nextHidden;
        $("btn-inv-ind-popover")?.setAttribute("aria-expanded", String(!nextHidden));
      });
      onDocClick = (ev) => {
        const pop = $("inv-ind-popover");
        if (pop && !pop.hidden && !pop.contains(ev.target) && ev.target !== $("btn-inv-ind-popover")) {
          pop.hidden = true;
          $("btn-inv-ind-popover")?.setAttribute("aria-expanded", "false");
        }
      };
      document.addEventListener("click", onDocClick);

      $("btn-inv-pin-watch").addEventListener("click", () => {
        const changed = toggleWatchlistPin(state.symbol);
        syncHeroActionButtons();
        if (changed) {
          showToast(
            state.watchlist.includes(state.symbol)
              ? `Pinned ${state.symbol} to Watchlist`
              : `Removed ${state.symbol} from Watchlist`,
            { tone: state.watchlist.includes(state.symbol) ? "success" : "info" }
          );
        }
      });
      $("btn-inv-add-portfolio").addEventListener("click", () => {
        const res = addSymbolToPortfolio(state.symbol);
        syncHeroActionButtons();
        const openPortOpts = {
          actionLabel: "View Portfolio",
          onAction: () => {
            state.portfolioActiveSubtab = "optimizer";
            navigateTo("portfolio");
          },
        };
        if (res.status === "duplicate") {
          showToast(`${state.symbol} is already in Portfolio Studio`, { tone: "info", ...openPortOpts });
        } else if (res.status === "evicted") {
          showToast(`Added ${state.symbol} to Portfolio Studio (replaced ${res.evicted})`, {
            tone: "success",
            ...openPortOpts,
          });
        } else if (res.status === "added") {
          showToast(`Added ${state.symbol} to Portfolio Studio`, { tone: "success", ...openPortOpts });
        }
      });
      $("btn-inv-quick-alert")?.addEventListener("click", () => openQuickDrawer("alert"));
      $("btn-inv-quick-journal")?.addEventListener("click", () => openQuickDrawer("journal"));
      $("btn-inv-print")?.addEventListener("click", () => window.print());
      $("btn-inv-open-quant")?.addEventListener("click", async () => {
        await setExperienceMode("quant", { navigateIfHidden: false });
        await navigateTo("terminal", { symbol: state.symbol });
      });

      $("inv-live-pill")?.addEventListener("click", () => {
        if (!liveTickerCtrl) return;
        if (liveTickerCtrl.isPaused()) {
          liveTickerCtrl.resume();
          showToast(`Resumed live quote stream for ${state.symbol}`);
        } else {
          liveTickerCtrl.pause();
          showToast(`Paused live quote stream for ${state.symbol}`);
        }
      });

      outlet.querySelectorAll("#inv-pane-toggles input[data-ipane]").forEach((inp) => {
        inp.addEventListener("change", () => {
          const key = inp.dataset.ipane;
          const on = Boolean(inp.checked);
          if (key === "trends") {
            state.investorShowTrends = on;
            ema20Series?.applyOptions({ visible: on });
            sma50?.applyOptions({ visible: on });
            sma120?.applyOptions({ visible: on });
            return;
          }
          if (key === "bollinger") {
            state.investorPanes.bollinger = on;
            saveJsonStorage("oxide_inv_panes_v1", state.investorPanes);
            bbUpperSeries?.applyOptions({ visible: on });
            bbLowerSeries?.applyOptions({ visible: on });
            return;
          }
          state.investorPanes[key] = on;
          saveJsonStorage("oxide_inv_panes_v1", state.investorPanes);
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

      // XBRL period toggle + DCF live sliders
      outlet.querySelectorAll("#inv-xbrl-period-toggle .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          xbrlPeriodMode = btn.dataset.xperiod || "annual";
          outlet
            .querySelectorAll("#inv-xbrl-period-toggle .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderXbrlTable();
        });
      });

      for (const id of ["in-dcf-wacc", "in-dcf-growth", "in-dcf-term", "in-dcf-mos"]) {
        $(id)?.addEventListener("input", () => recomputeDcf());
      }

      $("btn-dcf-save")?.addEventListener("click", async () => {
        if (!activeDcfReport) {
          showToast("Load a corporate equity with SEC XBRL Free Cash Flow first");
          return;
        }
        const snap = await persistSavedValuation({
          symbol: activeDcfReport.symbol,
          fair_value: activeDcfReport.fair_value_per_share,
          spot_price: activeDcfReport.current_price,
          upside_pct: activeDcfReport.upside_downside_pct,
          implied_cagr_pct: activeDcfReport.reverse_dcf_implied_cagr_pct,
          wacc_pct: Number($("in-dcf-wacc")?.value || 9.0),
          fcf_growth_pct: Number($("in-dcf-growth")?.value || 10.0),
          terminal_growth_pct: Number($("in-dcf-term")?.value || 2.75),
        });
        showToast(`Saved DCF valuation (${fmtPrice(snap.fair_value)}) for ${snap.symbol}`);
      });

      // Comparator events
      const runCustomCompare = () => {
        const raw = ($("input-cmp-add")?.value || "").trim().toUpperCase();
        const extra = raw
          .split(/[\s,;]+/)
          .map((s) => s.trim())
          .filter((s) => /^[A-Z0-9.\-]{1,12}$/.test(s));
        const syms = Array.from(new Set([state.symbol, ...extra])).slice(0, 5);
        ensureCompareLoaded(syms.length >= 2 ? syms : null);
      };
      $("btn-cmp-run")?.addEventListener("click", runCustomCompare);
      $("input-cmp-add")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          runCustomCompare();
        }
      });
      outlet.querySelectorAll("#inv-cmp-horizon .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          cmpHorizon = Number(btn.dataset.chz) || 1260;
          outlet
            .querySelectorAll("#inv-cmp-horizon .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          ensureCompareLoaded(cmpSymbols.length >= 2 ? cmpSymbols : null);
        });
      });

      // Peer table sorting
      outlet.querySelectorAll("th.sortable-col[data-pcol]").forEach((th) => {
        th.addEventListener("click", () => {
          const col = th.dataset.pcol;
          if (peerSortCol === col) peerSortDir = peerSortDir === "desc" ? "asc" : "desc";
          else {
            peerSortCol = col;
            peerSortDir = col === "forwardPe" ? "asc" : "desc";
          }
          renderPeerTable();
        });
      });

      outlet.querySelectorAll("#inv-filings-filter .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.investorFilingsFilter = btn.dataset.ffilter || "ALL";
          outlet
            .querySelectorAll("#inv-filings-filter .seg-item")
            .forEach((b) => b.classList.toggle("active", b.dataset.ffilter === state.investorFilingsFilter));
          renderSecFilingsRows();
        });
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "theme" && chart && state.investorDossier) {
          buildInvestorChart();
          populateChart(state.investorDossier);
        }
        if (
          topic === "watchlist" ||
          topic === "portfolio_symbols" ||
          topic === "alerts" ||
          topic === "journal" ||
          topic === "cloud_synced"
        ) {
          syncHeroActionButtons();
        }
        if (topic === "invite_unlocked") {
          startLiveTickerForActiveSymbol();
        }
        if (
          (topic === "auth" || topic === "entitlement") &&
          !isMemberFeatureUnlocked(state.user, state.entitlement) &&
          outletRef
        ) {
          mountPage(outletRef);
        }
      });
      syncHeroActionButtons();

      if (state.investorDossier?.symbol === state.symbol) {
        renderDossier(state.investorDossier);
      } else {
        try {
          const d = await executeInvestorDossier();
          if (d) renderDossier(d);
        } catch (err) {
          if ($("inv-headline-thesis")) {
            $("inv-headline-thesis").textContent = `Research load error: ${err?.message || err}`;
          }
          showToast(`Dossier error: ${err?.message || err}`);
        }
      }
      startLiveTickerForActiveSymbol();
      requestAnimationFrame(onResize);
  }

  function teardown() {
    liveTickerCtrl?.destroy();
    liveTickerCtrl = null;
    if (flashTimer) {
      clearTimeout(flashTimer);
      flashTimer = null;
    }
    aiBriefCtrl?.destroy();
    aiBriefCtrl = null;
    if (detachPinch) detachPinch();
    detachPinch = null;
    if (detachDragZoom) detachDragZoom();
    detachDragZoom = null;
    if (unsubStore) unsubStore();
    unsubStore = null;
    if (lockedUnsub) lockedUnsub();
    lockedUnsub = null;
    if (onResize) window.removeEventListener("resize", onResize);
    onResize = null;
    if (onDocClick) document.removeEventListener("click", onDocClick);
    onDocClick = null;
    if (chart) {
      chart.remove();
      chart = null;
    }
    if (cmpChart) {
      cmpChart.remove();
      cmpChart = null;
    }
    if (valBandChart) {
      valBandChart.remove();
      valBandChart = null;
    }
    if (analystConeChart) {
      analystConeChart.remove();
      analystConeChart = null;
    }
  }

  function renderLocked(outlet) {
    const isZh = getLang() === "zh";
    const sym = state.symbol ? ` · ${escapeHtml(state.symbol)}` : "";
    outlet.innerHTML = `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">${isZh ? "个股研究" : "STOCK RESEARCH"}${sym}</div>
            <h2>${isZh ? "个股研究" : "Stock Research"}</h2>
            <p>${isZh
              ? "评级、财报、估值、目标价、内部人交易，一页看全。这个页面是会员功能，访客不能使用。"
              : "Rating, financials, valuation, analyst targets, and insider trades on one page. This page is for members; visitors cannot use it."}</p>
          </div>
        </div>
        ${renderGoldLockCardHtml("investor_research", {
          lang: getLang(),
          ctaHref: buildRouteHref("membership"),
        })}
      </section>
    `;
  }

  async function mountPage(outlet) {
    outletRef = outlet;
    teardown();
    if (!isMemberFeatureUnlocked(state.user, state.entitlement)) {
      renderLocked(outlet);
      lockedUnsub = subscribeStore((topic) => {
        if (topic === "auth" || topic === "entitlement") {
          if (isMemberFeatureUnlocked(state.user, state.entitlement)) mountPage(outlet);
        } else if (topic === "lang") {
          renderLocked(outlet);
        }
      });
      return;
    }
    await mountFull(outlet);
  }

  return {
    mount: mountPage,

    async onSymbolChange() {
      if (!isMemberFeatureUnlocked(state.user, state.entitlement)) {
        if (outletRef) renderLocked(outletRef);
        return;
      }
      liveTickerCtrl?.destroy();
      liveTickerCtrl = null;
      activeXbrlPayload = null;
      activeAnalystPayload = null;
      activeInsiderPayload = null;
      activeRev13fPayload = null;
      activeDcfReport = null;
      lastCompareReport = null;
      xbrlHoverIdx = -1;
      cmpSymbols = [];
      state.investorDossier = null;
      closeQuickDrawer();
      syncHeroActionButtons();
      try {
        const d = await executeInvestorDossier();
        if (d) renderDossier(d);
      } catch (err) {
        showToast(`Failed to load ${state.symbol}: ${err?.message || err}`);
      }
      startLiveTickerForActiveSymbol();
    },

    unmount() {
      teardown();
    },
  };
}
