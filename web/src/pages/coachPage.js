import { drawCoachEquityCurve, renderMonthlyPnlHeatmapHtml } from "../charts/coachVisuals.js";
import { mountAiBriefCard } from "../components/aiBriefCard.js";
import {
  BROKER_EXPORT_GUIDES,
  EMOTION_TAGS,
  parseBrokerageCsv,
} from "../services/brokerImporter.js";
import {
  clearSyncedTrades,
  deleteSyncedTrade,
  persistPortfolioLot,
  persistSyncedTradesBatch,
  updateSyncedTradeEmotion,
} from "../services/cloudSync.js";
import { buildRouteHref } from "../router.js";
import { executeTradingPsychologyAnalysis } from "../services/engine.js";
import {
  isMemberFeatureUnlocked,
  renderGoldLockBadgeHtml,
  renderGoldLockCardHtml,
} from "../services/memberLocks.js";
import { mountCoachRoomPanel } from "./coachRoomPanel.js";
import { mountCoachTaxPanel } from "./coachTaxPanel.js";
import { state, subscribeStore } from "../store.js";
import { renderTickerIconHtml } from "../utils/entityIcons.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtPrice,
  fmtUsd,
  gradeCssClass,
  showToast,
} from "../utils/format.js";
import { getLang, t } from "../utils/i18n.js";

const BEHAVIOR_TAG_META = {
  FOMO_CHASE: { label: "FOMO Chase", cls: "badge-warn" },
  REVENGE_TILT: { label: "Revenge / Tilt", cls: "badge-fail" },
  EARLY_PROFIT_CUT: { label: "Early Profit Cut", cls: "badge-warn" },
  LOSS_AVERSION_BAGHOLD: { label: "Loss Baghold", cls: "badge-fail" },
  PANIC_CAPITULATION: { label: "Panic Exit", cls: "badge-fail" },
  FALLING_KNIFE_AVG_DOWN: { label: "Falling Knife Add", cls: "badge-warn" },
  DISCIPLINED: { label: "Disciplined", cls: "badge-pass" },
};

function severityToBadge(sev) {
  if (sev === "healthy") return { text: "HEALTHY", cls: "badge-pass" };
  if (sev === "critical") return { text: "HIGH LEAK", cls: "badge-fail" };
  return { text: "WATCH", cls: "badge-warn" };
}

export function createPageController({ navigateTo }) {
  let unsubStore = null;
  let aiBriefCtrl = null;
  let selectedBrokerGuide = "Wealthsimple";
  let stagedImport = null;
  let edgeSegmentTab = "horizon"; // horizon | dow | account | emotion | symbol | broker
  let ledgerTagFilter = "ALL";
  let analysisRunning = false;
  let equityHitZones = [];
  let equityHoverIdx = -1;
  let onResize = null;
  let taxPanel = null;
  let roomPanel = null;

  function activeTab() {
    if ((state.syncedTrades || []).length === 0 && state.coachActiveSubtab === "overview") {
      return "overview";
    }
    return state.coachActiveSubtab || "overview";
  }

  function template() {
    const tab = activeTab();
    const fillsCount = (state.syncedTrades || []).length;
    const lotMethod = state.psychologyLotMethod === "fifo" ? "fifo" : "acb";

    return `
      <section class="route-view active">
        <div class="section-hero hero-with-coach-art">
          <div>
            <div class="route-breadcrumb">TRADE SYNC &amp; BEHAVIORAL COACHING</div>
            <h2>Trade Coach — Brokerage Sync &amp; AI Trading Psychology Audit</h2>
            <p>Import official trade history CSVs from <strong>Wealthsimple</strong> (TFSA/RRSP/FHSA, CAD/USD, TSX <code>.TO</code>), <strong>Questrade, IBKR, Fidelity, Schwab, Robinhood, Webull &amp; Coinbase</strong> with automatic deduplication. Measure your exact <strong>Disposition Effect, Revenge Tilt, FOMO Chasing, MAE/MFE Capture, and Post-Exit Regret</strong> against real historical market candles.</p>
          </div>
          <div class="hero-actions" style="flex-wrap:wrap;">
            <div class="seg-control compact" id="coach-lot-method-group" title="Cost-basis accounting method: Canadian Adjusted Cost Base (ACB) or US First-In First-Out (FIFO)">
              <button type="button" class="seg-item ${lotMethod === "acb" ? "active" : ""}" data-lmethod="acb">Canadian ACB</button>
              <button type="button" class="seg-item ${lotMethod === "fifo" ? "active" : ""}" data-lmethod="fifo">US FIFO</button>
            </div>
            <button type="button" class="btn-outline compact" id="btn-coach-sync-portfolio" title="Copy synced buy/sell fills into Portfolio Hub real holdings &amp; tax-loss tracker">
              <svg class="icon-13"><use href="#ic-pie"></use></svg>
              <span>Sync to Portfolio</span>
            </button>
            <button type="button" class="btn-outline compact" id="btn-coach-print" title="Print clean coaching report or save as PDF">
              <svg class="icon-13"><use href="#ic-printer"></use></svg>
              <span>Print</span>
            </button>
            <button type="button" class="btn-primary compact" id="btn-coach-jump-import">
              <svg class="icon-13"><use href="#ic-upload"></use></svg>
              <span>Import Broker CSV</span>
            </button>
          </div>
        </div>

        <div class="page-subtabs" id="coach-subtabs" role="tablist">
          <button type="button" class="subtab-btn ${tab === "overview" ? "active" : ""}" data-ctab="overview"><span>Psychology Audit &amp; AI Coach</span><span class="coach-lock-slot" data-lock-tab="overview"></span></button>
          <button type="button" class="subtab-btn ${tab === "import" ? "active" : ""}" data-ctab="import">Connect &amp; Import Brokers (${fillsCount} Fills)</button>
          <button type="button" class="subtab-btn ${tab === "ledger" ? "active" : ""}" data-ctab="ledger"><span>Audited Trade Ledger &amp; Emotions</span><span class="coach-lock-slot" data-lock-tab="ledger"></span></button>
          <button type="button" class="subtab-btn ${tab === "tax" ? "active" : ""}" data-ctab="tax"><span>Tax Report (ACB &amp; Superficial Loss)</span><span class="coach-lock-slot" data-lock-tab="tax"></span></button>
          <button type="button" class="subtab-btn ${tab === "room" ? "active" : ""}" data-ctab="room"><span>Room Tracker (TFSA / RRSP / FHSA)</span><span class="coach-lock-slot" data-lock-tab="room"></span></button>
        </div>

        <!-- ==================== TAB 1: PSYCHOLOGY AUDIT & AI COACH ==================== -->
        <div data-ctab-pane="overview" style="display:${tab === "overview" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div id="coach-overview-lock-slot" hidden></div>
          <div class="surface-card coach-empty-showcase" id="coach-empty-state" style="display:${fillsCount === 0 ? "block" : "none"};padding:22px;">
            <div class="coach-empty-grid">
              <div style="min-width:0;">
                <div class="route-breadcrumb">GET STARTED IN 30 SECONDS — ZERO PASSWORDS REQUIRED</div>
                <h3 style="margin:4px 0 8px;font-size:17px;">Drop Your Official Wealthsimple or Brokerage Activity CSV</h3>
                <p style="margin:0 0 14px;color:var(--text-secondary);font-size:13px;line-height:1.55;">
                  Your trade history is parsed directly in your browser with automatic duplicate detection and synced securely to your account when signed in. Every buy and sell is cross-checked against real historical OHLCV market candles to compute exact RSI(14) entry chasing, intra-trade MAE/MFE, and 30-day post-exit regret.
                </p>
                <div style="display:flex;flex-wrap:wrap;gap:8px;">
                  <button type="button" class="btn-primary" id="btn-empty-open-import">
                    <svg class="icon-14"><use href="#ic-upload"></use></svg>
                    <span>Import Wealthsimple / Broker CSV</span>
                  </button>
                  <button type="button" class="btn-tonal" id="btn-empty-pull-lots" ${
                    (state.portfolioLots || []).length > 0 ? "" : "hidden"
                  }>
                    <span>Analyze My ${(state.portfolioLots || []).length} Portfolio Lots</span>
                  </button>
                </div>
              </div>
              <div class="editorial-art-frame" aria-hidden="true">
                <img src="./assets/coach-visual.jpg" alt="" loading="lazy" />
              </div>
            </div>
          </div>

          <div id="coach-audit-body" style="display:${fillsCount > 0 ? "flex" : "none"};flex-direction:column;gap:14px;">
            <!-- Discipline Score & Archetype Banner -->
            <div class="surface-card coach-score-banner" id="coach-score-card">
              <div class="coach-score-ring">
                <span class="coach-score-num mono-val" id="coach-disc-score">—</span>
                <span class="grade-pill" id="coach-disc-grade">—</span>
              </div>
              <div class="coach-score-meta">
                <div class="dossier-badges" style="margin-bottom:4px;">
                  <span class="pill-tag" id="coach-archetype-pill">Behavioral Archetype</span>
                  <span class="pill-tag mono-val" id="coach-method-pill">Method: ${lotMethod.toUpperCase()}</span>
                  <span class="pill-tag mono-val" id="coach-enriched-pill">Market Candles: —</span>
                </div>
                <h3 id="coach-headline-diagnosis" style="margin:2px 0 6px;font-size:15px;">Auditing trade history against live historical OHLCV candles...</h3>
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                  <span id="coach-progress-label" style="font-size:12px;color:var(--text-muted)">Ready</span>
                  <button type="button" class="btn-outline xs" id="btn-coach-reanalyze">
                    <svg class="icon-13"><use href="#ic-refresh"></use></svg>
                    <span>Re-Run Market Candle Audit</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- AI Trading Psychology Coach Brief (Gemini Free Tier + Deterministic Coach Fallback) -->
            <div id="coach-ai-brief-slot"></div>

            <!-- 6-Card Behavioral KPI Strip -->
            <div class="kpi-grid" id="coach-kpi-strip">
              <div class="kpi-card"><div class="kpi-label">Closed Trades &amp; Win Rate</div><div class="kpi-value" id="ckpi-winrate">—</div><div class="kpi-sub" id="ckpi-pf">Profit Factor: —</div></div>
              <div class="kpi-card"><div class="kpi-label">Total Net P&amp;L (Realized + Open)</div><div class="kpi-value" id="ckpi-pnl">—</div><div class="kpi-sub" id="ckpi-pnl-sub">Realized: — · Open: —</div></div>
              <div class="kpi-card"><div class="kpi-label">Disposition Hold Ratio</div><div class="kpi-value" id="ckpi-disp">—</div><div class="kpi-sub" id="ckpi-disp-sub">Losers vs Winners hold days</div></div>
              <div class="kpi-card"><div class="kpi-label">Avg MFE Capture / MAE</div><div class="kpi-value" id="ckpi-mfe">—</div><div class="kpi-sub" id="ckpi-mae">Intra-trade path efficiency</div></div>
              <div class="kpi-card"><div class="kpi-label">Active vs. Zero-Churn Hold</div><div class="kpi-value" id="ckpi-churn">—</div><div class="kpi-sub" id="ckpi-churn-sub">Counterfactual buy-and-hold</div></div>
              <div class="kpi-card"><div class="kpi-label">Fees Paid &amp; Dividends</div><div class="kpi-value" id="ckpi-fees">—</div><div class="kpi-sub" id="ckpi-divs">Dividends collected: —</div></div>
            </div>

            <!-- Behavioral Equity Curve vs. Zero-Churn Hold & Monthly P&L Calendar Heatmap -->
            <div class="grid-2col-balanced">
              <div class="surface-card">
                <div class="card-header">
                  <div>
                    <div class="route-breadcrumb">REALIZED P&amp;L CURVE VS. ZERO-CHURN COUNTERFACTUAL</div>
                    <h2 class="card-title">Behavioral Equity Curve &amp; Pattern Markers</h2>
                    <span class="card-subtitle mono-val" id="coach-eq-hud">Green = Disciplined · Amber = Early Cut / FOMO · Red = Tilt / Baghold / Panic</span>
                  </div>
                </div>
                <div style="padding:10px 14px 14px;">
                  <canvas id="coach-equity-canvas" style="width:100%;height:230px;display:block;cursor:crosshair;"></canvas>
                </div>
              </div>

              <div class="surface-card">
                <div class="card-header">
                  <div>
                    <div class="route-breadcrumb">MONTHLY CONSISTENCY &amp; STREAK HEATMAP</div>
                    <h2 class="card-title">Monthly Realized P&amp;L Calendar</h2>
                    <span class="card-subtitle">Track consistency, win rate, and top contributor across each active trading month</span>
                  </div>
                </div>
                <div id="coach-monthly-heatmap-slot">
                  <div class="empty-cell" style="padding:18px;">Import closed trades to populate your Monthly P&amp;L Calendar.</div>
                </div>
              </div>
            </div>

            <!-- 6 Audited Psychological Bias Cards -->
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <div class="route-breadcrumb">QUANTITATIVE BEHAVIORAL BIAS DIAGNOSTICS</div>
                  <h2 class="card-title">6 Audited Psychological Habits &amp; Estimated Dollar Leakage</h2>
                  <span class="card-subtitle">Each bias is computed deterministically from your exact fills, holding periods, and historical RSI / SMA / MAE / MFE market bars</span>
                </div>
              </div>
              <div class="coach-bias-grid" id="coach-bias-grid"></div>
            </div>

            <!-- Pre-Trade Guardrails & Thesis-vs-Action Drift Audit -->
            <div class="grid-2col-balanced">
              <div class="surface-card">
                <div class="card-header">
                  <div>
                    <h2 class="card-title">Personalized Pre-Trade Guardrail Rules</h2>
                    <span class="card-subtitle">Actionable discipline rules tailored to your measured behavioral leaks</span>
                  </div>
                </div>
                <ul class="thesis-list bull" id="coach-guardrails-list"></ul>
              </div>

              <div class="surface-card">
                <div class="card-header">
                  <div>
                    <h2 class="card-title">Thesis-vs-Action Drift Audit</h2>
                    <span class="card-subtitle">Cross-checking your written Investment Journal plans against real synced executions</span>
                  </div>
                  <a href="./workspace" class="btn-outline xs" data-route="workspace">Open Journal</a>
                </div>
                <div class="table-scroll compact">
                  <table class="quant-table">
                    <thead>
                      <tr>
                        <th>Symbol</th>
                        <th>Plan</th>
                        <th>Status</th>
                        <th>Audit Finding</th>
                      </tr>
                    </thead>
                    <tbody id="coach-thesis-tbody">
                      <tr><td colspan="4" class="empty-cell">Log thesis notes on any Ticker Dossier to track thesis-vs-execution alignment.</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <!-- Segmented Edge Attribution Matrix -->
            <div class="surface-card">
              <div class="card-header" style="flex-wrap:wrap;gap:10px;">
                <div>
                  <div class="route-breadcrumb">WHERE YOUR REAL EDGE LIVES</div>
                  <h2 class="card-title">Performance &amp; Expectancy Attribution Matrix</h2>
                  <span class="card-subtitle">Isolate which holding horizons, weekdays, tax accounts, and emotional states make or lose money</span>
                </div>
                <div class="seg-control compact" id="coach-edge-seg-tabs">
                  <button type="button" class="seg-item active" data-eseg="horizon">Hold Horizon</button>
                  <button type="button" class="seg-item" data-eseg="dow">Day of Week</button>
                  <button type="button" class="seg-item" data-eseg="account">By Account</button>
                  <button type="button" class="seg-item" data-eseg="emotion">Emotion Tag</button>
                  <button type="button" class="seg-item" data-eseg="symbol">By Symbol</button>
                  <button type="button" class="seg-item" data-eseg="broker">By Broker</button>
                </div>
              </div>
              <div class="table-scroll">
                <table class="quant-table">
                  <thead>
                    <tr>
                      <th>Segment</th>
                      <th class="num-col">Closed Trades</th>
                      <th class="num-col">Win Rate</th>
                      <th class="num-col">Avg Return</th>
                      <th class="num-col">Profit Factor</th>
                      <th class="num-col">Avg Hold (Days)</th>
                      <th class="num-col">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody id="coach-edge-tbody">
                    <tr><td colspan="7" class="empty-cell">Import closed trades to inspect segmented expectancy.</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- ==================== TAB 2: CONNECT & IMPORT BROKERS ==================== -->
        <div data-ctab-pane="import" style="display:${tab === "import" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="grid-2col-balanced">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <div class="route-breadcrumb">SAFE OFFICIAL EXPORTS — ZERO BROKER PASSWORDS SHARED</div>
                  <h2 class="card-title">Supported Brokerage Connectors (Auto-Detect)</h2>
                  <span class="card-subtitle">Click a broker to view exact export instructions — re-importing skips duplicates automatically</span>
                </div>
              </div>
              <div class="coach-broker-grid" id="coach-broker-grid">
                ${BROKER_EXPORT_GUIDES.map(
                  (b) => `
                  <button type="button" class="coach-broker-tile ${
                    b.id === selectedBrokerGuide ? "active" : ""
                  }" data-broker-guide="${escapeHtml(b.id)}">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                      <strong>${escapeHtml(b.id)}</strong>
                      <span class="pill-tag">${escapeHtml(b.region)}</span>
                    </div>
                    <span>${escapeHtml(b.summary)}</span>
                  </button>`
                ).join("")}
              </div>
              <div class="info-callout" id="coach-broker-guide-box" style="margin:0 16px 16px;"></div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <div class="route-breadcrumb">DRAG &amp; DROP OR PASTE CSV</div>
                  <h2 class="card-title">Upload Official Activity / Trade History CSV</h2>
                  <span class="card-subtitle">Supports fractional shares, TFSA/RRSP/FHSA, CAD/USD, TSX <code>.TO</code> tickers, buys, sells &amp; dividends</span>
                </div>
              </div>
              <div style="padding:14px 16px;display:flex;flex-direction:column;gap:12px;">
                <div class="grid-2col">
                  <div class="form-field">
                    <label for="coach-import-broker-sel">Broker Format</label>
                    <select id="coach-import-broker-sel" class="select-input">
                      <option value="auto">Auto-Detect Broker Format</option>
                      ${BROKER_EXPORT_GUIDES.map(
                        (b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.id)}</option>`
                      ).join("")}
                      <option value="Generic CSV">Generic CSV</option>
                    </select>
                  </div>
                  <div class="form-field">
                    <label for="coach-import-acct-default">Default Account Label (if blank in CSV)</label>
                    <input type="text" id="coach-import-acct-default" class="text-input" value="TFSA" placeholder="TFSA, RRSP, Personal, Margin..." maxlength="48" />
                  </div>
                </div>

                <label class="coach-dropzone" id="coach-csv-dropzone">
                  <svg class="icon-20" style="color:var(--accent-primary)"><use href="#ic-upload"></use></svg>
                  <strong>Click to choose CSV file or drag &amp; drop here</strong>
                  <span>Parsed locally in your browser · Automatic SHA-256 duplicate prevention</span>
                  <input type="file" id="input-coach-csv-file" accept=".csv,text/csv,.txt" hidden />
                </label>

                <details style="font-size:12px;">
                  <summary style="cursor:pointer;color:var(--text-secondary);font-weight:500;">Or paste CSV text directly</summary>
                  <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;">
                    <textarea id="input-coach-csv-paste" class="text-input mono-val" rows="4" placeholder="Date,Account,Type,Symbol,Quantity,Price,Amount,Currency&#10;2025-02-14,TFSA,BUY,VFV.TO,10,142.50,1425.00,CAD"></textarea>
                    <div><button type="button" class="btn-tonal compact" id="btn-coach-parse-paste">Preview Pasted CSV</button></div>
                  </div>
                </details>

                <!-- Staged Preview Box -->
                <div id="coach-import-preview" hidden style="border:1px solid var(--accent-primary);border-radius:var(--radius-sm);padding:12px;background:var(--bg-canvas);display:flex;flex-direction:column;gap:10px;">
                  <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                    <div>
                      <strong id="coach-preview-title" style="font-size:13px;">Ready to import</strong>
                      <div id="coach-preview-sub" style="font-size:11.5px;color:var(--text-secondary)">—</div>
                    </div>
                    <div style="display:flex;gap:6px;">
                      <button type="button" class="btn-outline compact" id="btn-coach-cancel-import">Cancel</button>
                      <button type="button" class="btn-primary compact" id="btn-coach-confirm-import">Confirm &amp; Sync Trades</button>
                    </div>
                  </div>
                  <div class="table-scroll compact">
                    <table class="quant-table">
                      <thead><tr><th>Date</th><th>Account</th><th>Side</th><th>Symbol</th><th class="num-col">Qty</th><th class="num-col">Price</th><th>Curr</th></tr></thead>
                      <tbody id="coach-preview-tbody"></tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Connected Broker Summary & Collapsible Manual Entry -->
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Synced Brokerage Sources</h2>
                <span class="card-subtitle">${
                  state.user
                    ? "Encrypted & synced across your signed-in devices"
                    : "Stored locally on this device — sign in to sync across devices"
                }</span>
              </div>
            </div>
            <div id="coach-sources-list" style="padding:12px 16px;display:flex;flex-direction:column;gap:8px;"></div>
          </div>

          <details class="oxide-disclosure" id="coach-manual-entry-disclosure">
            <summary class="oxide-disclosure-summary">
              <span>Add a Single Trade Execution Manually</span>
              <span class="card-subtitle">Optional quick entry with emotional state tag when not uploading a broker CSV</span>
            </summary>
            <div class="oxide-disclosure-body">
              <div class="surface-card">
                <form id="coach-manual-fill-form" style="padding:14px 16px;display:flex;flex-direction:column;gap:10px;">
                  <div class="grid-2col">
                    <div class="form-field"><label for="mf-sym">Symbol</label><input id="mf-sym" class="text-input mono-val" placeholder="e.g. VFV.TO, AAPL, BTC-USD" required maxlength="20" /></div>
                    <div class="form-field">
                      <label for="mf-side">Side</label>
                      <select id="mf-side" class="select-input">
                        <option value="buy">Buy</option>
                        <option value="sell">Sell</option>
                        <option value="drip">DRIP Reinvest</option>
                        <option value="dividend">Dividend</option>
                      </select>
                    </div>
                    <div class="form-field"><label for="mf-qty">Quantity</label><input id="mf-qty" type="number" step="0.000001" min="0.000001" class="text-input mono-val" placeholder="10" required /></div>
                    <div class="form-field"><label for="mf-price">Fill Price</label><input id="mf-price" type="number" step="0.0001" min="0" class="text-input mono-val" placeholder="145.25" required /></div>
                    <div class="form-field"><label for="mf-date">Execution Date</label><input id="mf-date" type="date" class="text-input mono-val" value="${new Date().toISOString().slice(0, 10)}" required /></div>
                    <div class="form-field"><label for="mf-fee">Commission / Fee</label><input id="mf-fee" type="number" step="0.01" min="0" class="text-input mono-val" value="0" /></div>
                    <div class="form-field">
                      <label for="mf-broker">Broker</label>
                      <select id="mf-broker" class="select-input">
                        ${BROKER_EXPORT_GUIDES.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.id)}</option>`).join("")}
                        <option value="Manual">Manual</option>
                      </select>
                    </div>
                    <div class="form-field"><label for="mf-acct">Account</label><input id="mf-acct" class="text-input" value="TFSA" maxlength="48" /></div>
                    <div class="form-field">
                      <label for="mf-emo">Emotional State at Entry/Exit</label>
                      <select id="mf-emo" class="select-input">
                        ${EMOTION_TAGS.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("")}
                      </select>
                    </div>
                    <div class="form-field">
                      <label for="mf-curr">Currency</label>
                      <select id="mf-curr" class="select-input"><option value="CAD">CAD</option><option value="USD">USD</option></select>
                    </div>
                  </div>
                  <div style="display:flex;justify-content:flex-end;">
                    <button type="submit" class="btn-primary compact">Save Trade &amp; Re-Analyze</button>
                  </div>
                </form>
              </div>
            </div>
          </details>
        </div>

        <!-- ==================== TAB 3: AUDITED TRADE LEDGER & EMOTIONS ==================== -->
        <div data-ctab-pane="ledger" style="display:${tab === "ledger" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div id="coach-ledger-lock-slot" hidden></div>
          <div id="coach-ledger-body" style="display:flex;flex-direction:column;gap:14px;">
          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <div>
                <div class="route-breadcrumb">CLOSED ROUND-TRIP BEHAVIORAL AUDIT</div>
                <h2 class="card-title">Every Closed Trade Scored with Entry RSI, MAE/MFE &amp; +30D Post-Exit Drift</h2>
                <span class="card-subtitle">Click any ticker to open its full Research Dossier · Filter by automatically detected behavioral tag</span>
              </div>
              <div class="seg-control compact" id="coach-ledger-tag-filter" style="flex-wrap:wrap;">
                ${[
                  ["ALL", "All"],
                  ["DISCIPLINED", "Disciplined"],
                  ["FOMO_CHASE", "FOMO"],
                  ["REVENGE_TILT", "Tilt"],
                  ["EARLY_PROFIT_CUT", "Early Cut"],
                  ["LOSS_AVERSION_BAGHOLD", "Baghold"],
                  ["PANIC_CAPITULATION", "Panic"],
                ]
                  .map(
                    ([k, lbl]) =>
                      `<button type="button" class="seg-item ${ledgerTagFilter === k ? "active" : ""}" data-ltag="${k}">${lbl}</button>`
                  )
                  .join("")}
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table interactive-rows">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Account</th>
                    <th>Entry -> Exit</th>
                    <th class="num-col">Hold</th>
                    <th class="num-col">Net P&amp;L</th>
                    <th class="num-col">Return</th>
                    <th class="num-col">Entry RSI</th>
                    <th class="num-col">MAE / MFE (Cap%)</th>
                    <th class="num-col">+30D Post-Exit</th>
                    <th>Detected Patterns</th>
                  </tr>
                </thead>
                <tbody id="coach-rt-tbody">
                  <tr><td colspan="10" class="empty-cell">Import closed trades to inspect MAE/MFE and behavioral tags.</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <div class="route-breadcrumb">RAW SYNCED EXECUTIONS &amp; EMOTIONAL STATE JOURNALING</div>
                <h2 class="card-title">Tag Your Mental State on Individual Fills</h2>
                <span class="card-subtitle">Updating any fill's emotional tag immediately refreshes your Emotion Attribution table and AI Coach diagnosis</span>
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Broker / Acct</th>
                    <th>Side</th>
                    <th>Symbol</th>
                    <th class="num-col">Qty</th>
                    <th class="num-col">Price</th>
                    <th>Emotion Tag</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody id="coach-raw-fills-tbody">
                  <tr><td colspan="8" class="empty-cell">No synced trade fills yet.</td></tr>
                </tbody>
              </table>
            </div>
          </div>
          </div>
        </div>

        <!-- ==================== TAB 4: CANADIAN TAX REPORT (ACB & SUPERFICIAL LOSS) ==================== -->
        <div data-ctab-pane="tax" style="display:${tab === "tax" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div id="coach-tax-panel" style="display:flex;flex-direction:column;gap:14px;"></div>
        </div>

        <!-- ==================== TAB 5: CONTRIBUTION ROOM TRACKER (TFSA / RRSP / FHSA) ==================== -->
        <div data-ctab-pane="room" style="display:${tab === "room" ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div id="coach-room-panel" style="display:flex;flex-direction:column;gap:14px;"></div>
        </div>
      </section>
    `;
  }

  function isCoachUnlocked() {
    return isMemberFeatureUnlocked(state.user, state.entitlement);
  }

  function ensureUnlockedSubpanels() {
    if (!isCoachUnlocked()) return;
    if (!taxPanel && $("coach-tax-panel")) {
      taxPanel = mountCoachTaxPanel($("coach-tax-panel"));
    }
    if (!roomPanel && $("coach-room-panel")) {
      roomPanel = mountCoachRoomPanel($("coach-room-panel"));
    }
    if (!aiBriefCtrl && $("coach-ai-brief-slot")) {
      aiBriefCtrl = mountAiBriefCard($("coach-ai-brief-slot"), {
        scope: "psychology",
        title: t("AI Ledger Audit Brief", "AI 交易账本审计简报"),
        subtitle: t(
          "One-line verdict + deep dive grounded strictly in your own audited numbers (calculation & audit data only, not advice)",
          "一句话结论 + 深度拆解，所有数字均严格溯源至你的真实成交记录（仅数据统计，不构成投资建议）"
        ),
        getRawData: () => state.psychologyReport,
        followUpChips: [
          t("Where Is My Biggest Dollar Leak?", "我最大的资金漏损在哪里？"),
          t("Diagnose My Revenge & Tilt Trades", "拆解我的情绪返场与报复交易"),
          t("Did I Cut Winners Too Early (MFE)?", "我是否过早止盈（MFE 捕获率）？"),
          t("FOMO Chasing vs. Pullback Win Rate", "高位追涨 vs 回调入场胜率对比"),
          t("Active Trading vs. Zero-Churn Hold", "主动交易 vs 原地持有（零折腾）对比"),
        ],
      });
    }
  }

  function syncCoachLockState() {
    const unlocked = isCoachUnlocked();
    const lang = getLang();
    const ctaHref = buildRouteHref("membership");
    document.querySelectorAll(".coach-lock-slot[data-lock-tab]").forEach((slot) => {
      slot.innerHTML = unlocked ? "" : renderGoldLockBadgeHtml(lang, { compact: true });
    });
    const ovLock = $("coach-overview-lock-slot");
    const ldLock = $("coach-ledger-lock-slot");
    const ldBody = $("coach-ledger-body");
    if (!unlocked) {
      aiBriefCtrl?.destroy();
      aiBriefCtrl = null;
      taxPanel = null;
      roomPanel = null;
      const cardHtml = renderGoldLockCardHtml("coach_deep_audit", { lang, ctaHref });
      if (ovLock) {
        ovLock.hidden = false;
        ovLock.innerHTML = cardHtml;
      }
      if ($("coach-empty-state")) $("coach-empty-state").style.display = "none";
      if ($("coach-audit-body")) $("coach-audit-body").style.display = "none";
      if ($("coach-ai-brief-slot")) $("coach-ai-brief-slot").innerHTML = "";
      if ($("coach-bias-grid")) $("coach-bias-grid").innerHTML = "";
      if ($("coach-guardrails-list")) $("coach-guardrails-list").innerHTML = "";
      if ($("coach-thesis-tbody")) $("coach-thesis-tbody").innerHTML = "";
      if ($("coach-edge-tbody")) $("coach-edge-tbody").innerHTML = "";
      if ($("coach-monthly-heatmap-slot")) $("coach-monthly-heatmap-slot").innerHTML = "";
      if (ldLock) {
        ldLock.hidden = false;
        ldLock.innerHTML = cardHtml;
      }
      if (ldBody) ldBody.style.display = "none";
      if ($("coach-rt-tbody")) $("coach-rt-tbody").innerHTML = "";
      if ($("coach-raw-fills-tbody")) $("coach-raw-fills-tbody").innerHTML = "";
      if ($("coach-tax-panel")) $("coach-tax-panel").innerHTML = cardHtml;
      if ($("coach-room-panel")) $("coach-room-panel").innerHTML = cardHtml;
      return;
    }
    if (ovLock) {
      ovLock.hidden = true;
      ovLock.innerHTML = "";
    }
    if (ldLock) {
      ldLock.hidden = true;
      ldLock.innerHTML = "";
    }
    if (ldBody) ldBody.style.display = "flex";
    ensureUnlockedSubpanels();
    const fillsCount = (state.syncedTrades || []).length;
    if ($("coach-empty-state")) $("coach-empty-state").style.display = fillsCount === 0 ? "block" : "none";
    if ($("coach-audit-body")) $("coach-audit-body").style.display = fillsCount > 0 ? "flex" : "none";
  }

  function switchSubtab(nextTab) {
    state.coachActiveSubtab = nextTab;
    document.querySelectorAll("#coach-subtabs .subtab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.ctab === nextTab);
    });
    document.querySelectorAll("[data-ctab-pane]").forEach((p) => {
      p.style.display = p.dataset.ctabPane === nextTab ? "flex" : "none";
    });
    if (!isCoachUnlocked()) {
      syncCoachLockState();
      return;
    }
    if (nextTab === "overview" && state.psychologyReport) {
      requestAnimationFrame(() => renderEquityAndHeatmap(state.psychologyReport));
    }
    if (nextTab === "tax") {
      if (state.taxReport) taxPanel?.render();
      else taxPanel?.refresh();
    }
    if (nextTab === "room") {
      roomPanel?.render();
    }
  }

  function renderBrokerGuide() {
    const box = $("coach-broker-guide-box");
    if (!box) return;
    const spec =
      BROKER_EXPORT_GUIDES.find((b) => b.id === selectedBrokerGuide) || BROKER_EXPORT_GUIDES[0];
    box.innerHTML = `
      <div style="font-weight:600;margin-bottom:6px;font-size:12.5px;">How to export from ${escapeHtml(
        spec.id
      )} (${escapeHtml(spec.region)}):</div>
      <ol style="margin:0;padding-left:18px;font-size:12px;line-height:1.55;color:var(--text-secondary);">
        ${t(spec.steps, spec.stepsZh || spec.steps).map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
      </ol>
      ${
        spec.exportUrl
          ? `<a href="${escapeHtml(spec.exportUrl)}" target="_blank" rel="noopener noreferrer" class="btn-outline compact" style="display:inline-flex;margin-top:10px;">Open ${escapeHtml(spec.id)}</a>`
          : ""
      }
    `;
    document.querySelectorAll("#coach-broker-grid .coach-broker-tile").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.brokerGuide === spec.id);
    });
  }

  function renderSourcesList() {
    const wrap = $("coach-sources-list");
    if (!wrap) return;
    const fills = state.syncedTrades || [];
    if (!fills.length) {
      wrap.innerHTML = `<div class="empty-cell">No broker statements synced yet. Drop a Wealthsimple or broker CSV above to get started.</div>`;
      return;
    }
    const byBroker = new Map();
    for (const f of fills) {
      const k = f.broker || "Manual";
      const cur = byBroker.get(k) || { broker: k, count: 0, accounts: new Set(), latest: "" };
      cur.count++;
      if (f.account_label) cur.accounts.add(f.account_label);
      if ((f.executed_at || "") > cur.latest) cur.latest = f.executed_at || "";
      byBroker.set(k, cur);
    }
    wrap.innerHTML = "";
    const latestAll = [...byBroker.values()].reduce(
      (m, i) => (i.latest > m ? i.latest : m),
      ""
    );
    const latestMs = latestAll ? Date.parse(latestAll) : NaN;
    if (Number.isFinite(latestMs)) {
      const days = Math.floor((Date.now() - latestMs) / 86_400_000);
      if (days >= 30) {
        const banner = document.createElement("div");
        banner.className = "info-callout";
        banner.style.marginBottom = "10px";
        banner.textContent =
          days >= 90
            ? `Your newest trade is ${days} days old. Re-export from your broker and drop the CSV here to refresh Trade Coach — duplicates are skipped automatically.`
            : `Last trade on file is ${days} days old. A fresh monthly export keeps your ACB and bias audits current.`;
        wrap.appendChild(banner);
      }
    }
    for (const item of byBroker.values()) {
      const row = document.createElement("div");
      row.className = "saved-wl-row";
      row.innerHTML = `
        <div class="saved-wl-meta">
          <strong>${escapeHtml(item.broker)} · ${item.count} fills</strong>
          <span>Accounts: ${escapeHtml(Array.from(item.accounts).join(", ") || "Primary")} · Latest: ${escapeHtml(
        item.latest.slice(0, 10)
      )}</span>
        </div>
        <button type="button" class="btn-outline xs btn-clear-broker">Clear</button>
      `;
      const btn = row.querySelector(".btn-clear-broker");
      btn.addEventListener("click", async () => {
        if (btn.dataset.armed !== "1") {
          btn.dataset.armed = "1";
          btn.textContent = "Confirm Clear?";
          setTimeout(() => {
            if (btn.isConnected) {
              btn.dataset.armed = "0";
              btn.textContent = "Clear";
            }
          }, 3000);
          return;
        }
        await clearSyncedTrades(item.broker);
        showToast(`Cleared synced trades for ${item.broker}`);
        await runFullAnalysis();
      });
      wrap.appendChild(row);
    }
  }

  function renderRawFillsTable() {
    const tbody = $("coach-raw-fills-tbody");
    if (!tbody) return;
    const fills = (state.syncedTrades || []).slice(0, 200);
    if (!fills.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No synced trade fills yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = "";
    for (const f of fills) {
      const tr = document.createElement("tr");
      const sideCls = f.side === "buy" || f.side === "drip" ? "badge-pass" : f.side === "sell" ? "badge-fail" : "";
      const curEmo = f.emotion_tag || "Untagged";
      tr.innerHTML = `
        <td class="mono-val">${escapeHtml((f.executed_at || "").slice(0, 10))}</td>
        <td><strong>${escapeHtml(f.broker)}</strong><span style="display:block;font-size:10.5px;color:var(--text-muted)">${escapeHtml(f.account_label)}</span></td>
        <td><span class="badge ${sideCls}">${escapeHtml(String(f.side || "").toUpperCase())}</span></td>
        <td class="mono-val" style="font-weight:700">${escapeHtml(f.symbol)}</td>
        <td class="num-col mono-val">${Number(f.quantity).toFixed(4).replace(/\.?0+$/, "")}</td>
        <td class="num-col mono-val">${fmtPrice(Number(f.price))} <span style="font-size:10px;color:var(--text-muted)">${escapeHtml(f.currency || "USD")}</span></td>
        <td>
          <select class="select-input compact emo-select" style="font-size:11.5px;padding:3px 6px;">
            ${EMOTION_TAGS.map(
              (t) => `<option value="${escapeHtml(t)}" ${curEmo === t ? "selected" : ""}>${escapeHtml(t)}</option>`
            ).join("")}
          </select>
        </td>
        <td>
          <button type="button" class="icon-btn xs btn-del-fill" title="Delete execution">
            <svg class="icon-13"><use href="#ic-trash"></use></svg>
          </button>
        </td>
      `;
      tr.querySelector(".emo-select").addEventListener("change", async (e) => {
        try {
          await updateSyncedTradeEmotion(f.id, e.target.value);
          await runFullAnalysis({ silent: true });
        } catch (err) {
          showToast(`Could not update emotion tag: ${err?.message || err}`, { tone: "error" });
        }
      });
      tr.querySelector(".btn-del-fill").addEventListener("click", async (ev) => {
        const delBtn = ev.currentTarget;
        if (delBtn) delBtn.disabled = true;
        try {
          await deleteSyncedTrade(f.id);
          showToast(`Removed ${f.symbol} execution`, { tone: "info" });
          await runFullAnalysis({ silent: true });
        } catch (err) {
          if (delBtn) delBtn.disabled = false;
          showToast(`Could not remove execution: ${err?.message || err}`, { tone: "error" });
        }
      });
      tbody.appendChild(tr);
    }
  }

  function renderEdgeTable(rep) {
    const tbody = $("coach-edge-tbody");
    if (!tbody || !rep) return;
    const rows =
      edgeSegmentTab === "dow"
        ? rep.by_day_of_week
        : edgeSegmentTab === "account"
        ? rep.by_account
        : edgeSegmentTab === "emotion"
        ? rep.by_emotion
        : edgeSegmentTab === "symbol"
        ? rep.by_symbol
        : edgeSegmentTab === "broker"
        ? rep.by_broker
        : rep.by_horizon;

    if (!rows?.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">No closed round-trip trades in this segment yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = rows
      .map(
        (r) => `
        <tr>
          <td style="font-weight:600">${escapeHtml(r.label)}</td>
          <td class="num-col mono-val">${r.trades}</td>
          <td class="num-col mono-val ${r.win_rate_pct >= 50 ? "positive" : "negative"}">${r.win_rate_pct.toFixed(1)}%</td>
          <td class="num-col mono-val ${r.avg_return_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.avg_return_pct)}</td>
          <td class="num-col mono-val">${r.profit_factor >= 90 ? "∞" : `${r.profit_factor.toFixed(2)}x`}</td>
          <td class="num-col mono-val">${r.avg_hold_days.toFixed(1)}d</td>
          <td class="num-col mono-val ${r.net_pnl >= 0 ? "positive" : "negative"}" style="font-weight:600">${fmtUsd(r.net_pnl)}</td>
        </tr>`
      )
      .join("");
  }

  function renderRoundTripsTable(rep) {
    const tbody = $("coach-rt-tbody");
    if (!tbody || !rep) return;
    const all = [...(rep.round_trips || [])].reverse();
    const filtered =
      ledgerTagFilter === "ALL"
        ? all
        : all.filter((t) => (t.behavior_tags || []).includes(ledgerTagFilter));

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">No closed round-trip trades match this behavioral filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    for (const t of filtered) {
      const tr = document.createElement("tr");
      const mfeStr =
        t.mae_pct != null && t.mfe_pct != null
          ? `${t.mae_pct.toFixed(1)}% / +${t.mfe_pct.toFixed(1)}%${
              t.mfe_capture_pct != null ? ` (${t.mfe_capture_pct.toFixed(0)}%)` : ""
            }`
          : "—";
      const tagsHtml = (t.behavior_tags || [])
        .map((code) => {
          const meta = BEHAVIOR_TAG_META[code] || { label: code, cls: "" };
          return `<span class="badge ${meta.cls}">${escapeHtml(meta.label)}</span>`;
        })
        .join(" ");
      tr.innerHTML = `
        <td class="mono-val" style="font-weight:700"><span class="entity-cell">${renderTickerIconHtml(t.symbol, { size: 22 })}<span>${escapeHtml(t.symbol)}</span></span></td>
        <td><span style="font-size:11.5px">${escapeHtml(t.broker)}</span><span style="display:block;font-size:10.5px;color:var(--text-muted)">${escapeHtml(t.account_label)}</span></td>
        <td class="mono-val" style="font-size:11.5px">${escapeHtml(t.entry_date)} -> ${escapeHtml(t.exit_date)}</td>
        <td class="num-col mono-val">${t.hold_days.toFixed(1)}d</td>
        <td class="num-col mono-val ${t.net_pnl >= 0 ? "positive" : "negative"}" style="font-weight:600">${fmtUsd(t.net_pnl)}</td>
        <td class="num-col mono-val ${t.return_pct >= 0 ? "positive" : "negative"}">${fmtPct(t.return_pct)}</td>
        <td class="num-col mono-val ${t.entry_rsi_14 >= 68 ? "negative" : ""}">${t.entry_rsi_14 != null ? t.entry_rsi_14.toFixed(1) : "—"}</td>
        <td class="num-col mono-val" style="font-size:11.5px">${mfeStr}</td>
        <td class="num-col mono-val ${t.post_exit_30d_pct >= 6 ? "positive" : t.post_exit_30d_pct <= -6 ? "negative" : ""}">${t.post_exit_30d_pct != null ? fmtPct(t.post_exit_30d_pct) : "—"}</td>
        <td><div style="display:flex;flex-wrap:wrap;gap:4px;">${tagsHtml}</div></td>
      `;
      tr.addEventListener("click", () => navigateTo("investor", { symbol: t.symbol }));
      tbody.appendChild(tr);
    }
  }

  function renderReport(rep) {
    const fillsCount = (state.syncedTrades || []).length;
    const importTabBtn = document.querySelector('#coach-subtabs .subtab-btn[data-ctab="import"]');
    if (importTabBtn) importTabBtn.textContent = `Connect & Import Brokers (${fillsCount} Fills)`;

    renderSourcesList();
    if (!isCoachUnlocked()) {
      syncCoachLockState();
      return;
    }
    if ($("coach-empty-state")) $("coach-empty-state").style.display = fillsCount === 0 ? "block" : "none";
    if ($("coach-audit-body")) $("coach-audit-body").style.display = fillsCount > 0 ? "flex" : "none";

    renderRawFillsTable();
    if (!rep || fillsCount === 0) return;

    const s = rep.summary || {};
    $("coach-disc-score").textContent = `${rep.discipline_score.toFixed(0)}`;
    const gradeEl = $("coach-disc-grade");
    gradeEl.textContent = rep.discipline_grade;
    gradeEl.className = `grade-pill ${gradeCssClass(rep.discipline_grade)}`;
    $("coach-archetype-pill").textContent = rep.trader_archetype;
    $("coach-method-pill").textContent = `Basis: ${String(rep.lot_method || "acb").toUpperCase()}`;
    $("coach-enriched-pill").textContent = `OHLCV Verified: ${s.market_enriched_trades}/${s.closed_round_trips} Closed`;
    $("coach-headline-diagnosis").textContent = rep.headline_diagnosis;

    $("ckpi-winrate").textContent = `${s.closed_round_trips} · ${s.win_rate_pct.toFixed(1)}%`;
    $("ckpi-pf").textContent = `Profit Factor: ${s.profit_factor >= 90 ? "∞" : `${s.profit_factor.toFixed(2)}x`} · Payoff ${s.payoff_ratio.toFixed(2)}x`;

    const pnlEl = $("ckpi-pnl");
    pnlEl.textContent = fmtUsd(s.total_net_pnl);
    pnlEl.className = `kpi-value ${s.total_net_pnl >= 0 ? "positive" : "negative"}`;
    $("ckpi-pnl-sub").textContent = `Realized ${fmtUsd(s.realized_net_pnl)} · Open ${fmtUsd(s.unrealized_net_pnl)}`;

    const dispEl = $("ckpi-disp");
    dispEl.textContent = `${s.disposition_hold_ratio.toFixed(2)}x`;
    dispEl.className = `kpi-value ${s.disposition_hold_ratio <= 1.25 ? "positive" : s.disposition_hold_ratio >= 1.8 ? "negative" : ""}`;
    $("ckpi-disp-sub").textContent = `Losers ${s.avg_loser_hold_days.toFixed(1)}d vs Winners ${s.avg_winner_hold_days.toFixed(1)}d`;

    $("ckpi-mfe").textContent =
      s.avg_mfe_capture_pct != null ? `${s.avg_mfe_capture_pct.toFixed(0)}% Cap` : "—";
    $("ckpi-mae").textContent =
      s.avg_mae_pct != null ? `Avg Intra-Trade MAE: ${s.avg_mae_pct.toFixed(1)}%` : "Market candles loading...";

    const chEl = $("ckpi-churn");
    chEl.textContent = `${s.churn_alpha_vs_hold_usd >= 0 ? "+" : ""}${fmtUsd(s.churn_alpha_vs_hold_usd)}`;
    chEl.className = `kpi-value ${s.churn_alpha_vs_hold_usd >= 0 ? "positive" : "negative"}`;
    $("ckpi-churn-sub").textContent = `Zero-Churn Hold: ${fmtUsd(s.zero_churn_hold_pnl)}`;

    $("ckpi-fees").textContent = fmtUsd(s.total_fees_paid);
    $("ckpi-divs").textContent = `Dividends: ${fmtUsd(s.total_dividends_usd)} (${s.dividend_events} payouts)`;

    const biasGrid = $("coach-bias-grid");
    if (biasGrid) {
      biasGrid.innerHTML = (rep.bias_cards || [])
        .map((c) => {
          const b = severityToBadge(c.severity);
          const barColor =
            c.severity === "healthy"
              ? "var(--pos-color)"
              : c.severity === "critical"
              ? "var(--neg-color)"
              : "var(--warn-color)";
          return `
            <div class="coach-bias-card">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <strong style="font-size:13px;">${escapeHtml(c.title)}</strong>
                <span class="badge ${b.cls}">${b.text} · ${c.score_0_to_100.toFixed(0)}</span>
              </div>
              <div class="fg-bar"><div class="fg-bar-fill" style="width:${Math.max(8, Math.min(100, c.score_0_to_100)).toFixed(0)}%;background:${barColor}"></div></div>
              <div class="mono-val" style="font-size:12px;font-weight:600;color:var(--text-primary)">${escapeHtml(c.headline_metric)}</div>
              ${
                c.estimated_dollar_impact < -1
                  ? `<div class="mono-val negative" style="font-size:11.5px;font-weight:600;">Estimated Behavioral Leak: ${fmtUsd(c.estimated_dollar_impact)}</div>`
                  : ""
              }
              <div style="font-size:12px;color:var(--text-secondary);line-height:1.45;">${escapeHtml(c.evidence)}</div>
              <div class="coach-rule-callout">${escapeHtml(c.coaching_rule)}</div>
            </div>`;
        })
        .join("");
    }

    if ($("coach-guardrails-list")) {
      $("coach-guardrails-list").innerHTML = (rep.recommended_guardrails || [])
        .map((g) => `<li>${escapeHtml(g)}</li>`)
        .join("");
    }

    const thBody = $("coach-thesis-tbody");
    if (thBody) {
      if (!rep.thesis_audit?.length) {
        thBody.innerHTML = `<tr><td colspan="4" class="empty-cell">No Investment Journal entries yet. Click "+ Thesis" on any Ticker Dossier to track thesis-vs-execution discipline.</td></tr>`;
      } else {
        thBody.innerHTML = rep.thesis_audit
          .map((item) => {
            const cls =
              item.status === "ALIGNED"
                ? "badge-pass"
                : item.status === "DRIFT"
                ? "badge-fail"
                : "badge-warn";
            return `
              <tr>
                <td class="mono-val" style="font-weight:700">${escapeHtml(item.symbol)}</td>
                <td>${escapeHtml(item.title)}</td>
                <td><span class="badge ${cls}">${escapeHtml(item.status)}</span></td>
                <td style="font-size:12px;color:var(--text-secondary)">${escapeHtml(item.detail)}</td>
              </tr>`;
          })
          .join("");
      }
    }

    renderEdgeTable(rep);
    renderRoundTripsTable(rep);
    renderEquityAndHeatmap(rep);
    aiBriefCtrl?.refresh();
  }

  function renderEquityAndHeatmap(rep) {
    const canvas = $("coach-equity-canvas");
    if (canvas && rep) {
      equityHitZones = drawCoachEquityCurve(canvas, rep, equityHoverIdx);
      const hud = $("coach-eq-hud");
      if (hud) {
        const z = equityHitZones.find((p) => p.idx === equityHoverIdx);
        if (z?.pt?.trade) {
          const t = z.pt.trade;
          const tags = (t.behavior_tags || []).map((k) => BEHAVIOR_TAG_META[k]?.label || k).join(", ");
          hud.textContent = `${t.exit_date} · ${t.symbol} ${fmtUsd(t.net_pnl)} (${fmtPct(t.return_pct)}) · Cum ${fmtUsd(z.pt.cum)}${tags ? ` · ${tags}` : ""}`;
        } else {
          hud.textContent = "Hover any trade dot to inspect cumulative realized P&L & behavioral pattern";
        }
      }
    }
    const hmSlot = $("coach-monthly-heatmap-slot");
    if (hmSlot && rep) {
      hmSlot.innerHTML = renderMonthlyPnlHeatmapHtml(rep.round_trips || []);
    }
  }

  async function runFullAnalysis({ silent = false } = {}) {
    if (!isCoachUnlocked()) {
      syncCoachLockState();
      return;
    }
    const fills = state.syncedTrades || [];
    if (!fills.length) {
      state.psychologyReport = null;
      renderReport(null);
      return;
    }
    if (analysisRunning) return;
    analysisRunning = true;
    if ($("coach-progress-label")) {
      $("coach-progress-label").textContent = "Fetching live historical OHLCV candles for traded symbols...";
    }
    try {
      const rep = await executeTradingPsychologyAnalysis(
        fills,
        state.psychologyLotMethod,
        (done, total) => {
          if ($("coach-progress-label")) {
            $("coach-progress-label").textContent = `Verified live candles for ${done}/${total} symbols...`;
          }
        }
      );
      if ($("coach-progress-label")) {
        $("coach-progress-label").textContent = `Audited ${rep.summary.total_fills} fills across ${rep.summary.closed_round_trips} round-trips (${rep.lot_method.toUpperCase()}).`;
      }
      renderReport(rep);
      if (!silent) showToast(`Trade Psychology Audit complete (${rep.discipline_score.toFixed(0)}/100)`);
    } catch (err) {
      if ($("coach-progress-label")) {
        $("coach-progress-label").textContent = `Audit error: ${err?.message || err}`;
      }
      showToast(`Psychology audit failed: ${err?.message || err}`);
    } finally {
      analysisRunning = false;
    }
  }

  async function stageCsvText(csvText) {
    try {
      const brokerOverride = $("coach-import-broker-sel")?.value || "auto";
      const defaultAccount = ($("coach-import-acct-default")?.value || "TFSA").trim() || "Primary";
      const parsed = await parseBrokerageCsv(csvText, { brokerOverride, defaultAccount });
      if (!parsed.fills.length) {
        showToast("No buy, sell, or dividend rows detected in that CSV. Check the broker format.");
        return;
      }
      const existingHashes = new Set((state.syncedTrades || []).map((t) => t.dedupe_hash));
      const newOnly = parsed.fills.filter((f) => !existingHashes.has(f.dedupe_hash));
      const dupCount = parsed.fills.length - newOnly.length;

      stagedImport = { ...parsed, newCount: newOnly.length, dupCount };
      const prevBox = $("coach-import-preview");
      if (prevBox) prevBox.hidden = false;
      $("coach-preview-title").textContent = `Detected ${parsed.detectedBroker} — ${newOnly.length} new fill(s) ready to sync`;
      $("coach-preview-sub").textContent = `${dupCount} duplicate(s) skipped · ${parsed.skippedRows} non-trade row(s) ignored (deposits/transfers/headers)`;
      $("coach-preview-tbody").innerHTML = parsed.fills
        .slice(0, 12)
        .map(
          (f) => `
          <tr>
            <td class="mono-val">${escapeHtml(f.executed_at.slice(0, 10))}</td>
            <td>${escapeHtml(f.account_label)}</td>
            <td><span class="badge ${f.side === "buy" || f.side === "drip" ? "badge-pass" : f.side === "sell" ? "badge-fail" : ""}">${escapeHtml(f.side.toUpperCase())}</span></td>
            <td class="mono-val" style="font-weight:700">${escapeHtml(f.symbol)}</td>
            <td class="num-col mono-val">${f.quantity}</td>
            <td class="num-col mono-val">${fmtPrice(f.price)}</td>
            <td class="mono-val">${escapeHtml(f.currency)}</td>
          </tr>`
        )
        .join("");
    } catch (err) {
      showToast(`CSV parse error: ${err?.message || err}`);
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      renderBrokerGuide();
      syncCoachLockState();
      if (isCoachUnlocked()) {
        if (activeTab() === "tax") {
          if (state.taxReport) taxPanel?.render();
          else taxPanel?.refresh();
        }
        if (activeTab() === "room") {
          roomPanel?.render();
        }
      }

      outlet.querySelectorAll("#coach-subtabs .subtab-btn").forEach((btn) => {
        btn.addEventListener("click", () => switchSubtab(btn.dataset.ctab));
      });

      $("btn-coach-jump-import")?.addEventListener("click", () => switchSubtab("import"));
      $("btn-empty-open-import")?.addEventListener("click", () => switchSubtab("import"));
      $("btn-coach-print")?.addEventListener("click", () => window.print());
      $("btn-coach-reanalyze")?.addEventListener("click", () => runFullAnalysis());

      // Import existing Portfolio Hub lots with 1 click
      $("btn-empty-pull-lots")?.addEventListener("click", async () => {
        const lots = state.portfolioLots || [];
        if (!lots.length) return;
        const fills = lots.map((l) => ({
          id: crypto.randomUUID(),
          dedupe_hash: `lot_${l.id || `${l.symbol}_${l.trade_date}_${l.shares}_${l.cost_basis_per_share}`}`,
          broker: "Portfolio Hub",
          account_label: l.account_label || "Taxable",
          symbol: l.symbol,
          side: l.side || "buy",
          quantity: Number(l.shares),
          price: Number(l.cost_basis_per_share),
          fee: 0,
          currency: String(l.symbol || "").endsWith(".TO") ? "CAD" : "USD",
          executed_at: `${l.trade_date || new Date().toISOString().slice(0, 10)}T16:00:00Z`,
          emotion_tag: null,
          notes: l.notes || "",
        }));
        const res = await persistSyncedTradesBatch(fills);
        showToast(`Loaded ${res.addedCount} portfolio lots into Trade Coach`);
        await runFullAnalysis();
      });

      // Sync Trades -> Portfolio Lots bridge
      $("btn-coach-sync-portfolio")?.addEventListener("click", async () => {
        const trades = (state.syncedTrades || []).filter((t) => t.side !== "dividend");
        if (!trades.length) {
          showToast("Import a brokerage CSV first to sync holdings into Portfolio Hub");
          return;
        }
        const existingKeys = new Set(
          (state.portfolioLots || []).map(
            (l) => `${l.symbol}|${l.side}|${l.trade_date}|${Number(l.shares).toFixed(4)}|${Number(l.cost_basis_per_share).toFixed(4)}`
          )
        );
        let synced = 0;
        for (const t of trades) {
          const dt = String(t.executed_at || "").slice(0, 10);
          const k = `${t.symbol}|${t.side}|${dt}|${Number(t.quantity).toFixed(4)}|${Number(t.price).toFixed(4)}`;
          if (existingKeys.has(k)) continue;
          existingKeys.add(k);
          await persistPortfolioLot({
            symbol: t.symbol,
            side: t.side,
            shares: t.quantity,
            cost_basis_per_share: t.price,
            trade_date: dt,
            account_label: `${t.broker} · ${t.account_label}`.slice(0, 48),
            notes: t.notes || "",
          });
          synced++;
        }
        showToast(
          synced > 0
            ? `Synced ${synced} execution(s) into Portfolio Hub Holdings & Tax-Loss Scanner`
            : "Portfolio Hub holdings are already up to date"
        );
      });

      // Cost-basis method switch (Canadian ACB vs US FIFO)
      outlet.querySelectorAll("#coach-lot-method-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const nextM = btn.dataset.lmethod === "fifo" ? "fifo" : "acb";
          state.psychologyLotMethod = nextM;
          localStorage.setItem("oxide_psych_lot_method_v61", nextM);
          outlet
            .querySelectorAll("#coach-lot-method-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          await runFullAnalysis();
        });
      });

      // Broker guide selector
      outlet.querySelectorAll("#coach-broker-grid .coach-broker-tile").forEach((btn) => {
        btn.addEventListener("click", () => {
          selectedBrokerGuide = btn.dataset.brokerGuide || "Wealthsimple";
          renderBrokerGuide();
          const sel = $("coach-import-broker-sel");
          if (sel) sel.value = "auto";
        });
      });

      // File upload & drag/drop
      const fileInput = $("input-coach-csv-file");
      const dropzone = $("coach-csv-dropzone");
      fileInput?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const txt = await file.text();
        await stageCsvText(txt);
        fileInput.value = "";
      });
      dropzone?.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropzone.classList.add("drag-over");
      });
      dropzone?.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
      dropzone?.addEventListener("drop", async (e) => {
        e.preventDefault();
        dropzone.classList.remove("drag-over");
        const file = e.dataTransfer?.files?.[0];
        if (!file) return;
        const txt = await file.text();
        await stageCsvText(txt);
      });

      $("btn-coach-parse-paste")?.addEventListener("click", async () => {
        const txt = ($("input-coach-csv-paste")?.value || "").trim();
        if (!txt) return;
        await stageCsvText(txt);
      });

      $("btn-coach-cancel-import")?.addEventListener("click", () => {
        stagedImport = null;
        if ($("coach-import-preview")) $("coach-import-preview").hidden = true;
      });

      $("btn-coach-confirm-import")?.addEventListener("click", async () => {
        if (!stagedImport?.fills?.length) return;
        const res = await persistSyncedTradesBatch(stagedImport.fills);
        const brokerName = stagedImport.detectedBroker;
        stagedImport = null;
        if ($("coach-import-preview")) $("coach-import-preview").hidden = true;
        if ($("input-coach-csv-paste")) $("input-coach-csv-paste").value = "";
        showToast(
          `Synced ${res.addedCount} new ${brokerName} fill(s)${
            res.skippedCount > 0 ? ` (${res.skippedCount} duplicates skipped)` : ""
          }`
        );
        switchSubtab("overview");
        await runFullAnalysis({ silent: true });
      });

      // Manual trade form
      $("coach-manual-fill-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sym = ($("mf-sym")?.value || "").trim().toUpperCase();
        const side = $("mf-side")?.value || "buy";
        const qty = Number($("mf-qty")?.value);
        const price = Number($("mf-price")?.value);
        const dt = $("mf-date")?.value || new Date().toISOString().slice(0, 10);
        const fee = Math.max(0, Number($("mf-fee")?.value) || 0);
        const broker = $("mf-broker")?.value || "Wealthsimple";
        const acct = ($("mf-acct")?.value || "TFSA").trim() || "Primary";
        const emo = $("mf-emo")?.value || "Untagged";
        const curr = $("mf-curr")?.value || "CAD";
        if (!sym || !(qty > 0) || !Number.isFinite(price)) return;

        const fill = {
          id: crypto.randomUUID(),
          dedupe_hash: `manual_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`,
          broker,
          account_label: acct,
          symbol: sym,
          side,
          quantity: qty,
          price,
          fee,
          currency: curr,
          executed_at: `${dt}T16:00:00Z`,
          emotion_tag: emo === "Untagged" ? null : emo,
          notes: "Manual execution entry",
        };
        await persistSyncedTradesBatch([fill]);
        $("mf-sym").value = "";
        $("mf-qty").value = "";
        $("mf-price").value = "";
        showToast(`Logged ${side.toUpperCase()} ${qty} ${sym}`);
        switchSubtab("overview");
        await runFullAnalysis({ silent: true });
      });

      // Edge segment tabs
      outlet.querySelectorAll("#coach-edge-seg-tabs .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          edgeSegmentTab = btn.dataset.eseg || "horizon";
          outlet
            .querySelectorAll("#coach-edge-seg-tabs .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          if (state.psychologyReport) renderEdgeTable(state.psychologyReport);
        });
      });

      // Behavioral equity curve hover & resize redraw
      const eqCanvas = $("coach-equity-canvas");
      eqCanvas?.addEventListener("mousemove", (ev) => {
        if (!equityHitZones.length) return;
        const rect = eqCanvas.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        let best = -1;
        let bestDist = Infinity;
        for (const z of equityHitZones) {
          const d = Math.abs(z.x - x);
          if (d < bestDist && d < 32) {
            bestDist = d;
            best = z.idx;
          }
        }
        if (best !== equityHoverIdx) {
          equityHoverIdx = best;
          if (state.psychologyReport) renderEquityAndHeatmap(state.psychologyReport);
        }
      });
      eqCanvas?.addEventListener("mouseleave", () => {
        if (equityHoverIdx !== -1) {
          equityHoverIdx = -1;
          if (state.psychologyReport) renderEquityAndHeatmap(state.psychologyReport);
        }
      });
      onResize = () => {
        if (activeTab() === "overview" && state.psychologyReport) {
          renderEquityAndHeatmap(state.psychologyReport);
        }
      };
      window.addEventListener("resize", onResize);

      // Ledger behavioral tag filter
      outlet.querySelectorAll("#coach-ledger-tag-filter .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          ledgerTagFilter = btn.dataset.ltag || "ALL";
          outlet
            .querySelectorAll("#coach-ledger-tag-filter .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          if (state.psychologyReport) renderRoundTripsTable(state.psychologyReport);
        });
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "auth" || topic === "entitlement") {
          syncCoachLockState();
          if (isCoachUnlocked()) {
            renderRawFillsTable();
            if (activeTab() === "tax") taxPanel?.refresh();
            if (activeTab() === "room") roomPanel?.render();
            if ((state.syncedTrades || []).length > 0) runFullAnalysis({ silent: true });
          }
        }
        if (topic === "lang") {
          renderBrokerGuide();
          renderSourcesList();
          if (!isCoachUnlocked()) {
            syncCoachLockState();
          }
        }
        if (topic === "synced_trades" || topic === "cloud_synced") {
          state.taxReport = null;
          state.taxSelectedYear = 0;
          if (isCoachUnlocked()) {
            if (activeTab() === "tax") taxPanel?.refresh();
            if (activeTab() === "room") roomPanel?.render();
          }
        }
        if (topic === "lang" && isCoachUnlocked() && activeTab() === "tax") taxPanel?.render();
        if (topic === "lang" && isCoachUnlocked() && activeTab() === "room") roomPanel?.render();
        if (topic === "cloud_synced") {
          renderSourcesList();
          if (isCoachUnlocked()) {
            renderRawFillsTable();
            if ((state.syncedTrades || []).length > 0) runFullAnalysis({ silent: true });
          }
        }
      });

      renderSourcesList();
      if (isCoachUnlocked()) {
        renderRawFillsTable();
        if ((state.syncedTrades || []).length > 0) {
          if (
            state.psychologyReport &&
            state.psychologyReport.summary?.total_fills === state.syncedTrades.length &&
            state.psychologyReport.lot_method === state.psychologyLotMethod
          ) {
            renderReport(state.psychologyReport);
          } else {
            await runFullAnalysis({ silent: true });
          }
        }
      }
    },

    unmount() {
      aiBriefCtrl?.destroy();
      if (onResize) window.removeEventListener("resize", onResize);
      if (unsubStore) unsubStore();
    },
  };
}
