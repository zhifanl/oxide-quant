import { openCommandModal } from "../components/commandModal.js";
import { ACTIVATION_STEPS, loadActivation } from "../components/activation.js";
import { buildRouteHref } from "../router.js";
import { addSymbolToPortfolio } from "../components/shell.js";
import {
  fetchDiscoveredInstitutions,
  fetchMarketPulse,
  fetchSectorTrends,
  fetchWatchlistQuotes,
  getInstrumentMeta,
} from "../services/liveIntel.js";
import {
  GENERAL_MARKET_BASKET,
  buildMemberHoldingsOverlay,
  buildMorningBrief,
  chunkSymbols,
  formatMorningBriefShareText,
} from "../services/morningBrief.js";
import {
  isMemberFeatureUnlocked,
  renderGoldLockBadgeHtml,
  renderGoldLockCardHtml,
} from "../services/memberLocks.js";
import { notifyStore, saveJsonStorage, state, subscribeStore } from "../store.js";
import { getLang } from "../utils/i18n.js";
import { renderInstitutionIconHtml, renderTickerIconHtml } from "../utils/entityIcons.js";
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

function buildSvgSparkline(points) {
  if (!Array.isArray(points) || points.length < 3) {
    return `<span style="color:var(--text-muted);font-size:10.5px;">—</span>`;
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 78;
  const h = 24;
  const coords = points.map((v, i) => {
    const x = ((i / (points.length - 1)) * (w - 4) + 2).toFixed(1);
    const y = (h - 3 - ((v - min) / span) * (h - 6)).toFixed(1);
    return `${x},${y}`;
  });
  const isUp = points[points.length - 1] >= points[0];
  const stroke = isUp ? posHex() : negHex();
  return `<svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${stroke}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" points="${coords.join(
    " "
  )}" /></svg>`;
}

function daysUntilDate(rawStr) {
  if (!rawStr) return null;
  const ts = Date.parse(rawStr);
  if (!Number.isFinite(ts)) return null;
  return Math.ceil((ts - Date.now()) / 86_400_000);
}

function summarizeHoldingsValue() {
  const lots = state.portfolioLots || [];
  if (!lots.length) return null;
  const bySym = new Map();
  for (const lot of lots) {
    const sym = String(lot.symbol || "").toUpperCase();
    if (!sym) continue;
    const qty = Number(lot.shares) || 0;
    const cost = Number(lot.cost_basis_per_share) || 0;
    const side = lot.side === "sell" ? -1 : 1;
    const cur = bySym.get(sym) || { shares: 0, totalCost: 0 };
    if (side > 0) {
      cur.shares += qty;
      cur.totalCost += qty * cost;
    } else if (cur.shares > 0) {
      const avg = cur.totalCost / cur.shares;
      const sold = Math.min(cur.shares, qty);
      cur.shares -= sold;
      cur.totalCost -= sold * avg;
    }
    bySym.set(sym, cur);
  }

  let marketVal = 0;
  let totalCost = 0;
  let dayPnl = 0;
  let positions = 0;
  let annualDivEst = 0;

  for (const [sym, h] of bySym.entries()) {
    if (h.shares <= 1e-8) continue;
    positions += 1;
    const q = state.watchlistQuotes.get(sym);
    const px = q?.last ?? (h.shares > 0 ? h.totalCost / h.shares : 0);
    const val = h.shares * px;
    marketVal += val;
    totalCost += h.totalCost;
    if (q?.change_pct != null && Number.isFinite(q.change_pct)) {
      const prevPx = px / (1 + q.change_pct / 100);
      dayPnl += h.shares * (px - prevPx);
    }
    if (q?.dividend_yield_pct != null && q.dividend_yield_pct > 0) {
      annualDivEst += val * (q.dividend_yield_pct / 100);
    }
  }
  const unreal = marketVal - totalCost;
  const unrealPct = totalCost > 0 ? (unreal / totalCost) * 100 : 0;
  const dayPct = marketVal - dayPnl > 0 ? (dayPnl / (marketVal - dayPnl)) * 100 : 0;
  return { positions, marketVal, totalCost, unreal, unrealPct, dayPnl, dayPct, annualDivEst };
}

const SECTOR_HORIZONS = [
  { key: "1d", field: "ret_1d", label: "1D", scale: 3.0 },
  { key: "3d", field: "ret_3d", label: "3D", scale: 5.0 },
  { key: "5d", field: "ret_5d", label: "5D", scale: 6.5 },
  { key: "30d", field: "ret_30d", label: "30D", scale: 12.0 },
  { key: "90d", field: "ret_90d", label: "90D", scale: 20.0 },
  { key: "ytd", field: "ret_ytd", label: "YTD", scale: 30.0 },
];

export function createPageController({ navigateTo }) {
  let unsubStore = null;
  let loadingPulse = false;
  let autoRetriedSectors = false;
  let wlPollTimer = null;
  let wlPollStopped = false;
  let onVisChange = null;
  let mbMode = "today";
  let mbDetailsOpen = false;
  const prevWlPrices = new Map();

  function template() {
    const isZh = getLang() === "zh";
    const savedWls = state.savedWatchlists || [];
    return `
      <section class="route-view active">
        <div class="section-hero hero-with-pulse-art">
          <div>
            <div class="route-breadcrumb">MORNING MARKET OVERVIEW</div>
            <h2>Morning Market Overview</h2>
            <p>Benchmarks, sectors, watchlist, holdings and upcoming events in one view.</p>
          </div>
          <div class="hero-actions">
            <button type="button" class="btn-outline" id="btn-home-search">
              <svg class="icon-14"><use href="#ic-search"></use></svg>
              <span>Search Ticker</span>
            </button>
            <button type="button" class="btn-tonal" id="btn-home-open-portfolio">
              <svg class="icon-14"><use href="#ic-pie"></use></svg>
              <span>Portfolio Hub</span>
            </button>
            <button type="button" class="btn-primary" id="btn-home-activation-audit">
              <span>Run 60-Second Audit</span>
            </button>
            <button type="button" class="btn-outline" id="btn-home-refresh">
              <svg class="icon-14"><use href="#ic-refresh"></use></svg>
              <span>Refresh Pulse</span>
            </button>
          </div>
        </div>

        ${(() => {
          const done = loadActivation();
          const doneCount = ACTIVATION_STEPS.filter((s) => done[s.id]).length;
          if (doneCount === ACTIVATION_STEPS.length) return "";
          return `<div class="surface-card" id="activation-card">
            <div class="card-header"><div>
              <h2 class="card-title">${isZh ? `60 秒上手 (${doneCount}/${ACTIVATION_STEPS.length})` : `Start in 60 Seconds (${doneCount}/${ACTIVATION_STEPS.length})`}</h2>
              <span class="card-subtitle">${isZh ? "先审策略，再看证据，最后模拟跟踪。" : "Audit a strategy, check the evidence, then paper-trade it."}</span>
            </div></div>
            <div class="legend-strip" style="padding:0 15px 14px;">
              ${ACTIVATION_STEPS.map(
                (s) =>
                  `<button type="button" class="btn-outline xs" data-activation-route="${s.route}" ${done[s.id] ? "disabled" : ""}>${done[s.id] ? (isZh ? "已完成：" : "Done: ") : ""}${isZh ? s.labelZh || s.label : s.label}</button>`
              ).join("")}
            </div>
          </div>`;
        })()}

        <!-- 0. Pre-Market Morning Brief (One-Screen Daily-Open Card) -->
        <div class="surface-card" id="home-morning-brief-card" style="margin-bottom:14px;"></div>

        <!-- 1. Macro Benchmarks Strip -->
        <div class="macro-grid" id="home-macro-grid">
          ${Array.from({ length: 5 })
            .map(
              () =>
                `<div class="macro-tile"><span class="skeleton-bar" style="width:55%"></span><span class="skeleton-bar" style="width:80%;height:18px;margin-top:4px;"></span></div>`
            )
            .join("")}
        </div>

        <!-- 2. Treasury Yield Curve + 30+ Sector & Thematic Multi-Horizon Rotation Heatmap -->
        <div class="home-top-grid">
          <div class="surface-card">
            <div class="card-header" style="align-items:flex-start;">
              <div>
                <h2 class="card-title">Sector Rotation Heatmap</h2>
                <span class="card-subtitle">S&amp;P sectors, industry groups and themes across 1D–YTD — click any tile to inspect</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="pill-tag mono-val" id="home-sector-breadth">Loading Sectors</span>
                <button type="button" class="btn-outline xs" id="btn-home-open-screener">Open Factor Screener</button>
              </div>
            </div>
            <div class="sector-controls-bar">
              <div class="seg-control compact" id="home-sector-scope">
                <button type="button" class="seg-item ${(state.sectorHeatmapScope || "all") === "all" ? "active" : ""}" data-sscope="all">All Sectors &amp; Themes</button>
                <button type="button" class="seg-item ${state.sectorHeatmapScope === "core" ? "active" : ""}" data-sscope="core">Core 11 S&amp;P</button>
                <button type="button" class="seg-item ${state.sectorHeatmapScope === "themes" ? "active" : ""}" data-sscope="themes">Industries &amp; Themes</button>
              </div>
              <div class="seg-control compact" id="home-sector-horizon" title="Rank &amp; color sector rotation across multiple timeframes">
                ${SECTOR_HORIZONS.map(
                  (h) =>
                    `<button type="button" class="seg-item ${
                      (state.sectorHeatmapHorizon || "1d") === h.key ? "active" : ""
                    }" data-shorizon="${h.key}">${h.label}</button>`
                ).join("")}
              </div>
            </div>
            <div class="sector-trend-summary" id="home-sector-summary" hidden></div>
            <div class="sector-heatmap-grid" id="home-sector-heatmap">
              <div class="empty-cell" style="grid-column:1/-1">Loading live sector rotation...</div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">U.S. Treasury Yield Curve (1M &rarr; 30Y)</h2>
                <span class="card-subtitle" id="home-yc-sub">3M Treasury yield is used as the risk-free rate in Sharpe and DCF</span>
              </div>
              <span class="badge mono-val" id="home-yc-spread-badge">10Y–2Y: —</span>
            </div>
            <div class="yield-curve-bars" id="home-yc-bars"></div>
            <div style="padding:0 15px 12px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:11.5px;color:var(--text-secondary);" id="home-yc-footer"></div>
          </div>
        </div>

        <!-- 3. Watchlist Sparkline Matrix + Portfolio & Catalyst Sidebar -->
        <div class="home-top-grid">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Watchlist &amp; 20-Day Sparklines</h2>
                <span class="card-subtitle">Real-time quotes, extended hours, forward multiples &amp; 52-week range — click any ticker for full dossier</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="live-ticker-pill" id="home-wl-live-pill" data-state="live" style="cursor:default;">
                  <span class="live-pulse-dot" id="home-wl-live-dot" data-state="live" aria-hidden="true"></span>
                  <span id="home-wl-live-label">Live</span>
                </span>
                ${
                  savedWls.length
                    ? `<select id="home-wl-select" class="select-input" style="height:28px;">
                        <option value="__active__">${escapeHtml(state.activeWatchlistName || "Active Watchlist")}</option>
                        ${savedWls
                          .map(
                            (w) =>
                              `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)} (${(w.symbols || []).length})</option>`
                          )
                          .join("")}
                      </select>`
                    : ""
                }
                <button type="button" class="btn-outline xs" id="btn-home-manage-wl">Manage Lists</button>
              </div>
            </div>
            <div class="table-scroll">
              <table class="quant-table interactive-rows">
                <thead>
                  <tr>
                    <th class="sticky-sym-col">Symbol</th>
                    <th>Security</th>
                    <th class="num-col">Last</th>
                    <th class="num-col">1D %</th>
                    <th>20D Trend</th>
                    <th class="num-col">Fwd P/E</th>
                    <th class="num-col">Yield</th>
                    <th class="sticky-action-col">Action</th>
                  </tr>
                </thead>
                <tbody id="home-wl-tbody">
                  <tr><td colspan="8" class="empty-cell">Loading live watchlist quotes &amp; 20-day sparklines...</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:14px;">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Portfolio Snapshot</h2>
                  <span class="card-subtitle">Holdings, cost basis and estimated annual dividends</span>
                </div>
                <button type="button" class="btn-tonal xs" id="btn-home-manage-lots">Manage Holdings</button>
              </div>
              <div style="padding:13px 15px;" id="home-portfolio-snap"></div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Upcoming Earnings &amp; Ex-Dividend Dates</h2>
                  <span class="card-subtitle">Earnings and ex-dividend dates for your watchlist and holdings</span>
                </div>
                <span class="pill-tag mono-val" id="home-catalyst-count">0 Upcoming</span>
              </div>
              <div style="padding:10px 14px;display:flex;flex-direction:column;gap:7px;max-height:240px;overflow-y:auto;" id="home-catalyst-list">
                <div class="empty-cell">Scanning live earnings &amp; ex-dividend dates...</div>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Institutional 13F Filings</h2>
                  <span class="card-subtitle">Quarterly disclosures, filed with a lag</span>
                </div>
                <a href="${buildRouteHref("institutions")}" class="btn-outline xs" data-route="institutions">Explore All 13F</a>
              </div>
              <div style="padding:10px 14px;display:flex;flex-direction:column;gap:6px;" id="home-13f-pulse">
                <div class="empty-cell">Discovering latest SEC 13F-HR filings...</div>
              </div>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderMorningBrief() {
    const card = $("home-morning-brief-card");
    if (!card) return;
    const lang = getLang();
    const isZh = lang === "zh";
    const brief = buildMorningBrief({
      marketPulse: state.marketPulse,
      quotesMap: state.watchlistQuotes,
      basketSymbols: GENERAL_MARKET_BASKET,
      marketStatus: state.marketStatus || state.marketPulse?.market_status || "",
      lang,
      mode: mbMode,
    });

    const tempBadge = brief.temperature.score != null
      ? `<span class="badge ${brief.temperature.regime === "cold" ? "badge-fail" : brief.temperature.regime === "warm" ? "badge-pass" : "badge-warn"} mono-val">${isZh ? "市场温度（估算）" : "Market Temperature (estimate)"} ${brief.temperature.score}/100 · ${escapeHtml(isZh ? brief.temperature.labelZh : brief.temperature.labelEn)}</span>`
      : `<span class="badge mono-val">${escapeHtml(isZh ? brief.temperature.labelZh : brief.temperature.labelEn)}</span>`;

    const moversHtml = brief.movers.length
      ? brief.movers.slice(0, 6).map((m) => {
          const cls = m.movePct >= 0 ? "positive" : "negative";
          const volTone = m.volumeQuality.tier === "real_money" ? "badge-pass" : m.volumeQuality.tier === "thin_noise" ? "badge-fail" : "badge-warn";
          const tierLabel = m.basketTier ? (isZh ? m.basketTier.labelZh : m.basketTier.labelEn) : "";
          return `<button type="button" class="saved-wl-row" style="width:100%;text-align:left;cursor:pointer;" data-mb-sym="${escapeHtml(m.symbol)}">
            <span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;"><strong class="mono-val">${escapeHtml(m.symbol)}</strong><span class="mono-val ${cls}" style="font-weight:600;">${fmtPct(m.movePct)}</span><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(m.sessionTag)}</span>${tierLabel ? `<span class="pill-tag" style="font-size:9.5px;padding:1px 6px;">${escapeHtml(tierLabel)}</span>` : ""}</span>
            <span class="badge ${volTone}" style="font-size:10px;">${escapeHtml(isZh ? m.volumeQuality.labelZh : m.volumeQuality.labelEn)}</span>
          </button>`;
        }).join("")
      : `<div style="font-size:11.5px;color:var(--text-muted);">${isZh ? `正在加载 ${GENERAL_MARKET_BASKET.length} 只巨头与高贝塔篮子盘前异动与量能质量...` : `Loading ${GENERAL_MARKET_BASKET.length}-ticker top-cap & high-beta basket movers...`}</div>`;

    const calHtml = brief.calendar.length
      ? brief.calendar.slice(0, 6).map((c) => `<span class="badge ${c.kind === "earnings" ? "badge-warn" : "badge-pass"} mono-val">${escapeHtml(c.symbol)} · ${escapeHtml(isZh ? c.labelZh : c.labelEn)} (${escapeHtml(c.date)})</span>`).join("")
      : `<span style="font-size:11.5px;color:var(--text-muted);">${isZh ? "未来 7 日旗舰篮子暂无已公布财报或除息日。" : "No flagship basket earnings or ex-div dates within 7 days."}</span>`;

    const holdingsUnlocked = isMemberFeatureUnlocked(state.user, state.entitlement);
    let holdingsLayerHtml = "";
    if (!holdingsUnlocked) {
      holdingsLayerHtml = `<div style="padding:0 15px 14px;">${renderGoldLockCardHtml(
        "morning_brief_holdings",
        { lang, ctaHref: buildRouteHref("membership"), compact: true }
      )}</div>`;
    } else {
      const overlay = buildMemberHoldingsOverlay({
        portfolioLots: state.portfolioLots,
        quotesMap: state.watchlistQuotes,
        referenceIso: brief.referenceIso,
        horizonDays: 7,
      });
      if (overlay.holdingsCount === 0) {
        holdingsLayerHtml = `
          <div style="padding:0 15px 14px;">
            <div class="mb-holdings-panel">
              <div class="mb-holdings-head">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:12.5px;">${isZh ? "你的持仓影响" : "Your Holdings Impact"}</strong>
                  ${renderGoldLockBadgeHtml(lang)}
                </div>
                <button type="button" class="btn-outline xs" id="btn-mb-add-holdings">${isZh ? "前往持仓录入" : "Add Holdings"}</button>
              </div>
              <div style="font-size:12px;color:var(--text-secondary);">${isZh ? "在 Portfolio Hub 录入持仓后，此处将自动叠加盘前实时盈亏影响与 7 日财报/除息风险。" : "Add your holdings in Portfolio Hub to overlay live pre-market P&L impact and 7-day earnings/ex-div catalysts here."}</div>
            </div>
          </div>`;
      } else {
        const pnlCls = overlay.estDailyPnl >= 0 ? "positive" : "negative";
        const topHoldingsHtml = overlay.topMovers
          .slice(0, 4)
          .map((p) => {
            const pCls = (p.movePct ?? 0) >= 0 ? "positive" : "negative";
            return `<button type="button" class="watch-chip" data-mb-sym="${escapeHtml(p.symbol)}"><strong>${escapeHtml(p.symbol)}</strong><span class="mono-val ${pCls}">${p.movePct != null ? fmtPct(p.movePct) : "—"}</span><span class="watch-tag">${p.weightPct.toFixed(1)}%</span></button>`;
          })
          .join("");
        const holdCatHtml = overlay.catalysts.length
          ? overlay.catalysts
              .slice(0, 4)
              .map((c) => `<span class="badge ${c.kind === "earnings" ? "badge-warn" : "badge-pass"} mono-val">${escapeHtml(c.symbol)} · ${escapeHtml(isZh ? c.labelZh : c.labelEn)}</span>`)
              .join("")
          : `<span style="font-size:11.5px;color:var(--text-muted);">${isZh ? "未来 7 日持仓暂无财报或除息事件。" : "No holdings earnings or ex-div events in the next 7 days."}</span>`;
        holdingsLayerHtml = `
          <div style="padding:0 15px 14px;">
            <div class="mb-holdings-panel">
              <div class="mb-holdings-head">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:12.5px;">${isZh ? "你的持仓影响" : "Your Holdings Impact"}</strong>
                  <span class="pill-tag mono-val">${overlay.holdingsCount} ${isZh ? "只持仓" : "Holdings"}</span>
                </div>
                <button type="button" class="btn-outline xs" id="btn-mb-add-holdings">${isZh ? "管理持仓" : "Manage Holdings"}</button>
              </div>
              <div class="mb-holdings-kpi-row">
                <div class="kpi-card" style="padding:9px 11px;"><div class="kpi-label">${isZh ? "持仓市值" : "Holdings Value"}</div><div class="kpi-value" style="font-size:15px;">${fmtUsd(overlay.totalMarketValue, 0)}</div></div>
                <div class="kpi-card" style="padding:9px 11px;"><div class="kpi-label">${isZh ? "估算单日影响" : "Est. 1D Impact"}</div><div class="kpi-value ${pnlCls}" style="font-size:15px;">${overlay.estDailyPnl >= 0 ? "+" : ""}${fmtUsd(overlay.estDailyPnl, 0)}${overlay.estDailyPct != null ? ` (${fmtPct(overlay.estDailyPct)})` : ""}</div></div>
                <div class="kpi-card" style="padding:9px 11px;"><div class="kpi-label">${isZh ? "7 日持仓事件" : "7D Holdings Events"}</div><div class="kpi-value" style="font-size:15px;">${overlay.catalysts.length}</div></div>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${topHoldingsHtml}</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">${holdCatHtml}</div>
            </div>
          </div>`;
      }
    }

    card.innerHTML = `
      <div class="card-header" style="align-items:flex-start;gap:10px;flex-wrap:wrap;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h2 class="card-title" style="margin:0;">${isZh ? "盘前晨间简报" : "Pre-Market Morning Brief"}</h2>
            <span class="pill-tag mono-val">${escapeHtml(isZh ? brief.sessionLabel.zh : brief.sessionLabel.en)}</span>
            ${tempBadge}
          </div>
          <span class="card-subtitle">${escapeHtml(isZh ? brief.complianceNote.zh : brief.complianceNote.en)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <div class="seg-control compact">
            <button type="button" class="seg-item ${mbMode === "today" ? "active" : ""}" id="btn-mb-mode-today">${isZh ? "今日" : "Today"}</button>
            <button type="button" class="seg-item ${mbMode === "preview_tomorrow" ? "active" : ""}" id="btn-mb-mode-tomorrow">${isZh ? "预览明日" : "Preview Tomorrow"}</button>
          </div>
          <button type="button" class="btn-outline xs" id="btn-mb-copy-public">${isZh ? "复制简报" : "Copy Brief"}</button>
          <button type="button" class="btn-outline xs" id="btn-mb-toggle-details">${mbDetailsOpen ? (isZh ? "收起详情" : "Hide Details") : (isZh ? "展开详情" : "Details")}</button>
        </div>
      </div>
      <div style="padding:0 15px 14px;display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;">
        <div class="kpi-card" style="display:flex;flex-direction:column;gap:6px;">
          <div class="kpi-label">${isZh ? "历史基准概率（非预测）" : "Empirical Base Rates (Not Forecasts)"}</div>
          <div style="font-size:12px;line-height:1.45;"><strong>${escapeHtml(isZh ? brief.vixRegime.labelZh : brief.vixRegime.labelEn)}</strong>${brief.vixRegime.vix != null ? ` · <span class="mono-val">VIX ${brief.vixRegime.vix.toFixed(2)}</span>` : ""}</div>
          <div style="font-size:11.5px;color:var(--text-secondary);line-height:1.45;">${escapeHtml(isZh ? brief.vixRegime.noteZh : brief.vixRegime.noteEn)}</div>
          <div style="font-size:11.5px;color:var(--text-secondary);line-height:1.45;border-top:1px solid var(--border);padding-top:6px;">${escapeHtml(isZh ? brief.gapContext.labelZh : brief.gapContext.labelEn)}</div>
        </div>
        <div class="kpi-card" style="display:flex;flex-direction:column;gap:6px;">
          <div class="kpi-label">${isZh ? "巨头与高贝塔篮子异动 · 量能质量" : "Top-Cap & High-Beta Movers · Volume Quality"}</div>
          <div style="display:flex;flex-direction:column;gap:5px;">${moversHtml}</div>
        </div>
      </div>
      ${holdingsLayerHtml}
      <div id="home-mb-details" ${mbDetailsOpen ? "" : "hidden"} style="padding:0 15px 14px;border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
        <div>
          <div class="kpi-label" style="margin-bottom:5px;">${isZh ? `7日催化日历（锚定 ${brief.referenceIso}）` : `7-Day Market Basket Calendar (Anchored ${brief.referenceIso})`}</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">${calHtml}</div>
        </div>
        <div>
          <div class="kpi-label" style="margin-bottom:4px;">${isZh ? "数据源说明与透明缺口" : "Data Sources & Honest Gaps"}</div>
          <ul style="margin:0;padding-left:18px;font-size:11.5px;color:var(--text-secondary);line-height:1.45;">
            ${brief.dataGaps.map((g) => `<li>${escapeHtml(isZh ? g.zh : g.en)}</li>`).join("")}
          </ul>
        </div>
      </div>
    `;

    card.querySelector("#btn-mb-mode-today")?.addEventListener("click", () => {
      mbMode = "today";
      renderMorningBrief();
    });
    card.querySelector("#btn-mb-mode-tomorrow")?.addEventListener("click", () => {
      mbMode = "preview_tomorrow";
      renderMorningBrief();
    });
    card.querySelector("#btn-mb-toggle-details")?.addEventListener("click", () => {
      mbDetailsOpen = !mbDetailsOpen;
      renderMorningBrief();
    });
    card.querySelector("#btn-mb-copy-public")?.addEventListener("click", async () => {
      const txt = formatMorningBriefShareText(brief, lang);
      try {
        if (navigator?.clipboard?.writeText) await navigator.clipboard.writeText(txt);
        showToast(isZh ? "已复制盘前简报" : "Copied Morning Brief", { tone: "success" });
      } catch (_) {
        showToast(isZh ? "复制失败，请手动允许剪贴板权限" : "Clipboard copy failed", { tone: "warn" });
      }
    });
    card.querySelectorAll("[data-mb-sym]").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo("investor", { symbol: btn.dataset.mbSym }));
    });
    card.querySelector("#btn-mb-add-holdings")?.addEventListener("click", () => {
      state.portfolioActiveSubtab = "holdings";
      navigateTo("portfolio");
    });
  }

  function renderPulse() {
    const pulse = state.marketPulse;
    const macroEl = $("home-macro-grid");
    const sectorEl = $("home-sector-heatmap");
    const ycBars = $("home-yc-bars");
    if (!macroEl || !sectorEl || !ycBars) return;

    if (!pulse) return;

    const benches = pulse.benchmarks || [];
    if (benches.length) {
      macroEl.innerHTML = benches
        .map((b) => {
          const chg = Number(b.change_pct ?? 0);
          const isVol = b.kind === "vol";
          const cls = isVol
            ? chg > 0
              ? "negative"
              : "positive"
            : chg >= 0
            ? "positive"
            : "negative";
          const fmtLast =
            b.kind === "index" || b.kind === "vol" || b.kind === "fx"
              ? b.last.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              : fmtPrice(b.last);
          return `
            <button type="button" class="macro-tile" data-inspect="${escapeHtml(b.inspect_symbol)}">
              <div class="macro-tile-head">
                <span class="entity-cell" style="gap:6px;">${renderTickerIconHtml(b.inspect_symbol, { size: 18 })}<strong>${escapeHtml(b.label)}</strong></span>
                <span class="mono-val">${escapeHtml(b.inspect_symbol)}</span>
              </div>
              <div class="macro-tile-price">${escapeHtml(fmtLast)}</div>
              <div class="mono-val ${cls}" style="font-size:12px;font-weight:600;">${
            b.change_pct != null ? fmtPct(b.change_pct) : "—"
          }</div>
            </button>`;
        })
        .join("");
      macroEl.querySelectorAll("[data-inspect]").forEach((btn) => {
        btn.addEventListener("click", () =>
          navigateTo("investor", { symbol: btn.dataset.inspect })
        );
      });
    }

    const allSectors = pulse.sectors || [];
    const scope = state.sectorHeatmapScope || "all";
    const horizonKey = state.sectorHeatmapHorizon || "1d";
    const hDef = SECTOR_HORIZONS.find((h) => h.key === horizonKey) || SECTOR_HORIZONS[0];
    const getHorizonVal = (s) => {
      if (hDef.key === "1d") return Number(s.ret_1d ?? s.change_pct ?? 0);
      const v = s[hDef.field];
      return v != null && Number.isFinite(Number(v)) ? Number(v) : null;
    };

    const filtered = allSectors.filter((s) => {
      if (scope === "core") return (s.group || "core") === "core";
      if (scope === "themes") return (s.group || "core") !== "core";
      return true;
    });
    const sectors = [...filtered].sort((a, b) => {
      const va = getHorizonVal(a);
      const vb = getHorizonVal(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return vb - va;
    });

    const breadthEl = $("home-sector-breadth");
    const summaryEl = $("home-sector-summary");
    if (sectors.length) {
      const withVal = sectors.filter((s) => getHorizonVal(s) != null);
      const upCount = withVal.filter((s) => getHorizonVal(s) > 0).length;
      const downCount = withVal.filter((s) => getHorizonVal(s) < 0).length;
      if (breadthEl) {
        breadthEl.textContent = `${sectors.length} Sectors · ${upCount} Up / ${downCount} Down (${hDef.label})`;
      }
      if (summaryEl && withVal.length >= 2) {
        const leader = withVal[0];
        const laggard = withVal[withVal.length - 1];
        const rotInCount = sectors.filter((s) => s.trend_code === "rotating_in").length;
        const leadCount = sectors.filter((s) => s.trend_code === "leading").length;
        summaryEl.hidden = false;
        summaryEl.innerHTML = `
          <span>Leader (${escapeHtml(hDef.label)}): <strong class="positive mono-val">${escapeHtml(
          leader.symbol
        )} ${fmtPct(getHorizonVal(leader))}</strong></span>
          <span>Laggard: <strong class="negative mono-val">${escapeHtml(
          laggard.symbol
        )} ${fmtPct(getHorizonVal(laggard))}</strong></span>
          ${
            leadCount + rotInCount > 0
              ? `<span>Rotation Pulse: <strong class="mono-val">${leadCount} Leading · ${rotInCount} Rotating In</strong></span>`
              : `<span style="color:var(--text-muted)">Syncing 3D–YTD rotation trends...</span>`
          }
        `;
      } else if (summaryEl) {
        summaryEl.hidden = true;
      }

      sectorEl.innerHTML = sectors
        .map((s) => {
          const val = getHorizonVal(s);
          const chg = val != null ? val : Number(s.change_pct ?? 0);
          const intensity =
            val == null ? 0.05 : Math.min(0.36, Math.max(0.07, Math.abs(chg) / hDef.scale));
          const bg = chg >= 0 ? posAlpha(intensity) : negAlpha(intensity);
          const cls = chg >= 0 ? "positive" : "negative";
          const rngTag =
            s.range_52w_pct != null && Number.isFinite(s.range_52w_pct)
              ? `<span class="sector-heat-rng">52W ${Math.round(s.range_52w_pct)}%</span>`
              : "";
          const trendBadge =
            s.trend_label && s.trend_code
              ? `<span class="sector-trend-pill trend-${escapeHtml(s.trend_code)}">${escapeHtml(
                  s.trend_label
                )}</span>`
              : "";
          const miniParts = [];
          if (hDef.key !== "1d" && (s.ret_1d != null || s.change_pct != null)) {
            miniParts.push(`1D ${fmtPct(Number(s.ret_1d ?? s.change_pct))}`);
          }
          if (hDef.key !== "5d" && s.ret_5d != null) {
            miniParts.push(`5D ${fmtPct(s.ret_5d)}`);
          }
          if (hDef.key !== "30d" && s.ret_30d != null) {
            miniParts.push(`30D ${fmtPct(s.ret_30d)}`);
          }
          const miniLine = miniParts.length
            ? `<div class="sector-heat-mini">${escapeHtml(miniParts.slice(0, 2).join(" · "))}</div>`
            : "";
          return `
            <button type="button" class="sector-heat-tile" style="background:${bg}" data-sector-sym="${escapeHtml(
            s.symbol
          )}">
              <div class="sector-heat-sym"><span class="entity-cell" style="gap:5px;">${renderTickerIconHtml(s.symbol, { size: 17, meta: { sector: "passive_etf" } })}<span>${escapeHtml(s.symbol)} · ${fmtPrice(s.last)}</span></span>${rngTag}</div>
              <div class="sector-heat-name-row">
                <span class="sector-heat-name">${escapeHtml(s.name)}</span>
                ${trendBadge}
              </div>
              <div class="sector-heat-chg ${val == null ? "" : cls}">${
            val != null ? fmtPct(val) : "…"
          }</div>
              ${miniLine}
            </button>`;
        })
        .join("");
      sectorEl.querySelectorAll("[data-sector-sym]").forEach((btn) => {
        btn.addEventListener("click", () =>
          navigateTo("investor", { symbol: btn.dataset.sectorSym })
        );
      });
    } else {
      if (breadthEl) breadthEl.textContent = "Live Feed Syncing";
      if (summaryEl) summaryEl.hidden = true;
      sectorEl.innerHTML = `<div class="empty-cell" style="grid-column:1/-1;display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;"><span>Sector ETF quotes update automatically when market feed connects.</span><button type="button" class="btn-outline xs" id="btn-home-retry-sectors">Retry Sector Feed</button></div>`;
      sectorEl.querySelector("#btn-home-retry-sectors")?.addEventListener("click", () => refreshAll(true));
      if (!autoRetriedSectors && !loadingPulse) {
        autoRetriedSectors = true;
        setTimeout(() => refreshAll(true), 2500);
      }
    }

    const yc = pulse.yield_curve || [];
    if (yc.length) {
      const maxY = Math.max(...yc.map((y) => y.yield_pct || 0), 5.5);
      ycBars.innerHTML = yc
        .map((t) => {
          const pctH = Math.max(12, Math.min(100, ((t.yield_pct || 0) / maxY) * 100));
          return `
            <div class="yc-col">
              <span class="mono-val" style="font-size:10.5px;font-weight:600">${t.yield_pct.toFixed(2)}%</span>
              <div class="yc-track"><div class="yc-bar" style="height:${pctH.toFixed(0)}%"></div></div>
              <span class="mono-val" style="font-size:10px;color:var(--text-muted)">${escapeHtml(t.tenor)}</span>
            </div>`;
        })
        .join("");
      const spread = pulse.spread_10y_2y_bps;
      const spBadge = $("home-yc-spread-badge");
      if (spBadge && spread != null) {
        spBadge.textContent = `10Y–2Y: ${spread >= 0 ? "+" : ""}${spread} bps (${
          spread < 0 ? "Inverted" : "Normal"
        })`;
        spBadge.className = `badge mono-val ${spread < 0 ? "badge-fail" : "badge-pass"}`;
      }
      if ($("home-yc-footer")) {
        $("home-yc-footer").innerHTML = `
          <span>Live 3M Risk-Free Rate (Rf): <strong class="mono-val">${Number(
            pulse.risk_free_rate_pct || 4.25
          ).toFixed(2)}%</strong></span>
          <span>Updated ${new Date(pulse.fetched_at || Date.now()).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}</span>
        `;
      }
    }
  }

  function renderWatchlistAndCatalysts() {
    const isZh = getLang() === "zh";
    const tbody = $("home-wl-tbody");
    if (!tbody) return;

    const syms = state.watchlist || [];
    if (!syms.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No pinned symbols yet — press Cmd+K to add securities.</td></tr>`;
    } else {
      tbody.innerHTML = "";
      for (const sym of syms) {
        const meta = getInstrumentMeta(sym);
        const q = state.watchlistQuotes.get(sym);
        const chgCls = (q?.change_pct ?? 0) >= 0 ? "positive" : "negative";
        const extBadge =
          q?.extended_last != null && q?.extended_change_pct != null
            ? `<div style="font-size:10px;color:var(--text-muted)">${escapeHtml(
                q.extended_type || "Ext"
              )}: ${fmtPrice(q.extended_last)} (${fmtPct(q.extended_change_pct)})</div>`
            : "";
        const prevPx = prevWlPrices.get(sym);
        const curPx = q?.last != null && Number.isFinite(Number(q.last)) ? Number(q.last) : null;
        let tickCls = "";
        if (curPx != null) {
          if (prevPx != null && Math.abs(curPx - prevPx) > 1e-8) {
            tickCls = curPx > prevPx ? "wl-tick-up" : "wl-tick-down";
          }
          prevWlPrices.set(sym, curPx);
        }
        const inBasket = state.portfolioSymbols.includes(sym);
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td class="mono-val sticky-sym-col" style="font-weight:700"><span class="entity-cell">${renderTickerIconHtml(sym, { size: 24, meta })}<span>${escapeHtml(sym)}</span></span></td>
          <td>
            <div style="font-weight:500">${escapeHtml(q?.name || meta.name)}</div>
            <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(meta.universe)}${
          q?.market_cap_view ? ` · ${escapeHtml(q.market_cap_view)}` : ""
        }</div>
          </td>
          <td class="num-col">
            <div class="mono-val ${tickCls}">${curPx != null ? fmtPrice(curPx) : "—"}</div>
            ${extBadge}
          </td>
          <td class="num-col ${q?.change_pct != null ? chgCls : ""}" style="font-weight:600">${
          q?.change_pct != null ? fmtPct(q.change_pct) : "—"
        }</td>
          <td>${buildSvgSparkline(q?.sparkline)}</td>
          <td class="num-col">${q?.forward_pe != null ? `${q.forward_pe.toFixed(1)}x` : "—"}</td>
          <td class="num-col">${
            q?.dividend_yield_pct != null ? `${q.dividend_yield_pct.toFixed(2)}%` : "—"
          }</td>
          <td class="sticky-action-col">
            <div class="saved-wl-actions">
              <button type="button" class="btn-tonal xs btn-home-open">Dossier</button>
              <button type="button" class="${inBasket ? "btn-tonal is-added" : "btn-outline"} xs btn-home-add-port">${
          inBasket ? "In Basket" : "+ Basket"
        }</button>
            </div>
          </td>
        `;
        tr.addEventListener("click", () => navigateTo("investor", { symbol: sym }));
        tr.querySelector(".btn-home-open").addEventListener("click", (ev) => {
          ev.stopPropagation();
          navigateTo("investor", { symbol: sym });
        });
        tr.querySelector(".btn-home-add-port").addEventListener("click", (ev) => {
          ev.stopPropagation();
          const btn = ev.currentTarget;
          const res = addSymbolToPortfolio(sym);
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
          if (res.status === "duplicate") showToast(`${sym} is already in Portfolio Studio`, { tone: "info", ...openOpts });
          else if (res.status === "evicted")
            showToast(`Added ${sym} to Portfolio Studio (replaced ${res.evicted})`, { tone: "success", ...openOpts });
          else if (res.status === "added") showToast(`Added ${sym} to Portfolio Studio`, { tone: "success", ...openOpts });
        });
        tbody.appendChild(tr);
      }
    }

    // Portfolio Snapshot from Real Cost-Basis Lots
    const snapEl = $("home-portfolio-snap");
    if (snapEl) {
      const s = summarizeHoldingsValue();
      if (!s) {
        snapEl.innerHTML = `
          <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
            Track your buy/sell/DRIP lots to see daily P&amp;L, unrealized capital gains (ST vs. LT), possible tax-loss review items, and projected dividend income right here.
          </div>
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
            <button type="button" class="btn-primary compact" id="btn-home-add-first-lot">Add First Holding Lot</button>
            <button type="button" class="btn-outline compact" id="btn-home-open-opt">Run Markowitz Optimizer</button>
          </div>
        `;
        snapEl.querySelector("#btn-home-add-first-lot")?.addEventListener("click", () => {
          state.portfolioActiveSubtab = "holdings";
          navigateTo("portfolio");
        });
        snapEl.querySelector("#btn-home-open-opt")?.addEventListener("click", () => {
          state.portfolioActiveSubtab = "optimizer";
          navigateTo("portfolio");
        });
      } else {
        snapEl.innerHTML = `
          <div class="kpi-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
            <div class="kpi-card">
              <div class="kpi-label">Portfolio Market Value</div>
              <div class="kpi-value">${fmtUsd(s.marketVal, 2)}</div>
              <div class="kpi-sub">${isZh ? `${s.positions} 只持仓 · 成本 ${fmtUsd(s.totalCost, 0)}` : `${s.positions} active holding${s.positions === 1 ? "" : "s"} · Cost ${fmtUsd(s.totalCost, 0)}`}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Today's Live P&amp;L</div>
              <div class="kpi-value ${s.dayPnl >= 0 ? "positive" : "negative"}">${s.dayPnl >= 0 ? "+" : ""}${fmtUsd(s.dayPnl, 2)}</div>
              <div class="kpi-sub">${fmtPct(s.dayPct)} ${isZh ? "日内估算" : "intraday estimate"}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Total Unrealized Gain</div>
              <div class="kpi-value ${s.unreal >= 0 ? "positive" : "negative"}">${s.unreal >= 0 ? "+" : ""}${fmtUsd(s.unreal, 2)}</div>
              <div class="kpi-sub">${fmtPct(s.unrealPct)} ${isZh ? "相对成本" : "vs. cost basis"}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Est. Annual Dividends</div>
              <div class="kpi-value positive">${fmtUsd(s.annualDivEst, 0)}/yr</div>
              <div class="kpi-sub">${isZh ? `税前预计约 ${fmtUsd(s.annualDivEst / 12, 0)}/月` : `Est. ${fmtUsd(s.annualDivEst / 12, 0)}/mo before tax`}</div>
            </div>
          </div>
        `;
      }
    }

    // Unified Upcoming Catalyst Calendar (Earnings + Ex-Dividend Dates across Watchlist & Holdings)
    const calEl = $("home-catalyst-list");
    const calCount = $("home-catalyst-count");
    if (calEl) {
      const universeSyms = Array.from(
        new Set([
          ...(state.watchlist || []),
          ...(state.portfolioLots || []).map((l) => String(l.symbol || "").toUpperCase()),
        ])
      );
      const events = [];
      for (const sym of universeSyms) {
        const q = state.watchlistQuotes.get(sym);
        if (!q) continue;
        if (q.next_earnings_date) {
          const d = daysUntilDate(q.next_earnings_date);
          if (d != null && d >= -3 && d <= 120) {
            events.push({
              symbol: sym,
              kind: isZh ? "财报" : "Earnings",
              date: q.next_earnings_date,
              days: d,
              tone: "badge-warn",
            });
          }
        }
        if (q.div_ex_date) {
          const d = daysUntilDate(q.div_ex_date);
          if (d != null && d >= -3 && d <= 120) {
            events.push({
              symbol: sym,
              kind: q.dividend_yield_pct ? `${isZh ? "除息" : "Ex-Div"} (${q.dividend_yield_pct.toFixed(2)}%)` : isZh ? "除息" : "Ex-Div",
              date: q.div_ex_date,
              days: d,
              tone: "badge-pass",
            });
          }
        }
      }
      events.sort((a, b) => a.days - b.days);
      if (calCount) calCount.textContent = isZh ? `${events.length} 项近期日程` : `${events.length} Upcoming`;
      if (!events.length) {
        calEl.innerHTML = `<div class="empty-cell">No scheduled earnings or ex-dividend dates within 120 days for current watchlist tickers.</div>`;
      } else {
        calEl.innerHTML = events
          .slice(0, 12)
          .map(
            (ev) => `
            <div class="saved-wl-row" style="cursor:pointer;" data-cal-sym="${escapeHtml(ev.symbol)}">
              <div style="display:flex;align-items:center;gap:8px;">
                ${renderTickerIconHtml(ev.symbol, { size: 18 })}
                <strong class="mono-val">${escapeHtml(ev.symbol)}</strong>
                <span class="badge ${ev.tone}">${escapeHtml(ev.kind)}</span>
              </div>
              <span class="mono-val" style="font-size:11.5px;color:var(--text-secondary)">${escapeHtml(
                ev.date
              )} (${ev.days <= 0 ? (isZh ? "今天" : "Now") : isZh ? `${ev.days} 天后` : `in ${ev.days}d`})</span>
            </div>`
          )
          .join("");
        calEl.querySelectorAll("[data-cal-sym]").forEach((row) => {
          row.addEventListener("click", () =>
            navigateTo("investor", { symbol: row.dataset.calSym })
          );
        });
      }
    }
  }

  function render13fPulse() {
    const isZh = getLang() === "zh";
    const wrap = $("home-13f-pulse");
    if (!wrap) return;
    const list = (state.discoveredInstitutions || []).slice(0, 5);
    if (!list.length) {
      wrap.innerHTML = `<div class="empty-cell">Loading recent SEC EDGAR Form 13F-HR filers...</div>`;
      return;
    }
    wrap.innerHTML = list
      .map(
        (inst) => `
        <div class="saved-wl-row" style="cursor:pointer;" data-home-cik="${escapeHtml(inst.cik)}">
          <div class="entity-cell" style="flex:1;min-width:0;gap:9px;">
            ${renderInstitutionIconHtml(inst, { size: 26 })}
            <div class="saved-wl-meta" style="min-width:0;">
              <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(inst.name)}</strong>
              <span>${escapeHtml(inst.category_label || `CIK ${inst.cik}`)} · ${isZh ? "披露" : "Filed"} ${escapeHtml(
          inst.latest_filing_date || inst.filing_date || (isZh ? "近期" : "Recent")
        )}</span>
            </div>
          </div>
          <span class="badge">13F-HR</span>
        </div>`
      )
      .join("");
    wrap.querySelectorAll("[data-home-cik]").forEach((row) => {
      row.addEventListener("click", () => {
        state.selectedInstitutionCik = row.dataset.homeCik;
        navigateTo("institutions");
      });
    });
  }

  async function refreshAll(force = false) {
    if (loadingPulse) return;
    loadingPulse = true;
    const btn = $("btn-home-refresh");
    if (btn) btn.disabled = true;
    try {
      const syms = Array.from(
        new Set([
          ...(state.watchlist || []),
          ...(state.portfolioLots || []).map((l) => String(l.symbol || "").toUpperCase()),
        ])
      ).slice(0, 25);

      const tasks = [
        fetchMarketPulse(force).then((p) => {
          renderPulse();
          return fetchSectorTrends(force).catch(() => null);
        }),
        syms.length ? fetchWatchlistQuotes(syms, true) : Promise.resolve([]),
        ...chunkSymbols(GENERAL_MARKET_BASKET, 25).map((chunk) =>
          fetchWatchlistQuotes(chunk, false)
        ),
      ];
      if (!state.discoveredInstitutions?.length) {
        tasks.push(
          fetchDiscoveredInstitutions("", { category: "superstar_funds", page: 0, days: 365 })
            .then((list) => {
              state.discoveredInstitutions = list;
            })
            .catch(() => {})
        );
      }
      await Promise.all(tasks);
      renderMorningBrief();
      renderPulse();
      renderWatchlistAndCatalysts();
      render13fPulse();
      if (force) showToast(getLang() === "zh" ? "已刷新市场总览与自选股走势" : "Refreshed market overview & watchlist sparklines");
    } catch (err) {
      showToast(getLang() === "zh" ? `市场总览刷新提醒：${err?.message || err}` : `Market overview refresh warning: ${err?.message || err}`);
    } finally {
      loadingPulse = false;
      if ($("btn-home-refresh")) $("btn-home-refresh").disabled = false;
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();

      $("btn-home-search")?.addEventListener("click", () => openCommandModal("primary"));
      $("btn-home-open-portfolio")?.addEventListener("click", () => navigateTo("portfolio"));
      $("btn-home-open-screener")?.addEventListener("click", () => navigateTo("screener"));
      $("btn-home-manage-wl")?.addEventListener("click", () => navigateTo("workspace"));
      $("btn-home-manage-lots")?.addEventListener("click", () => {
        state.portfolioActiveSubtab = "holdings";
        navigateTo("portfolio");
      });
      $("btn-home-refresh")?.addEventListener("click", () => refreshAll(true));
      const goActivation = (route) => {
        const sym = state.symbol || state.watchlist?.[0] || "";
        if ((route === "terminal" || route === "investor") && !sym) {
          openCommandModal("primary");
          showToast(getLang() === "zh" ? "先选一只标的，审计就跑在它上面，不用注册。" : "Pick any ticker first — the audit runs on it, no sign-up needed.");
          return;
        }
        navigateTo(route, sym ? { symbol: sym } : {});
      };
      $("btn-home-activation-audit")?.addEventListener("click", () => goActivation("terminal"));
      outlet.querySelectorAll("[data-activation-route]").forEach((btn) =>
        btn.addEventListener("click", () => goActivation(btn.dataset.activationRoute))
      );

      outlet.querySelectorAll("#home-sector-scope .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.sectorHeatmapScope = btn.dataset.sscope || "all";
          outlet
            .querySelectorAll("#home-sector-scope .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderPulse();
        });
      });

      outlet.querySelectorAll("#home-sector-horizon .seg-item").forEach((btn) => {
        btn.addEventListener("click", async () => {
          state.sectorHeatmapHorizon = btn.dataset.shorizon || "1d";
          outlet
            .querySelectorAll("#home-sector-horizon .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderPulse();
          if (state.sectorHeatmapHorizon !== "1d" && !state.sectorTrends) {
            await fetchSectorTrends(false);
            renderPulse();
          }
        });
      });

      $("home-wl-select")?.addEventListener("change", async (e) => {
        const id = e.target.value;
        const found = (state.savedWatchlists || []).find((w) => w.id === id);
        if (!found || !found.symbols?.length) return;
        state.watchlist = [...found.symbols];
        state.activeWatchlistName = found.name.toUpperCase();
        saveJsonStorage("oxide_watchlist_v4_live", state.watchlist);
        notifyStore("watchlist");
        await fetchWatchlistQuotes(state.watchlist, true);
        renderWatchlistAndCatalysts();
        showToast(`Switched Watchlist to ${found.name}`);
      });

      function syncHomeLivePill(statusRaw, updatedNow = false) {
        const pill = $("home-wl-live-pill");
        const dot = $("home-wl-live-dot");
        const lbl = $("home-wl-live-label");
        if (!pill || !dot || !lbl) return;
        const st = String(statusRaw || state.marketStatus || state.marketPulse?.market_status || "").toUpperCase();
        const tm = updatedNow
          ? new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
          : "";
        let dotState = "live";
        let txt = tm ? `Live · ${tm}` : "Live";
        if (st === "REG_MKT" || st === "OPEN") {
          dotState = "open";
          txt = tm ? `Live · ${tm}` : "Live";
        } else if (st.includes("PRE")) {
          dotState = "extended";
          txt = tm ? `Pre-Market · ${tm}` : "Pre-Market";
        } else if (st.includes("POST") || st.includes("AFTER")) {
          dotState = "extended";
          txt = tm ? `After-Hours · ${tm}` : "After-Hours";
        } else if (st === "CLOSED") {
          dotState = "closed";
          txt = "Market Closed";
        }
        pill.dataset.state = dotState;
        dot.dataset.state = dotState;
        lbl.textContent = txt;
      }

      function scheduleWatchlistTick() {
        if (wlPollStopped) return;
        if (wlPollTimer) {
          clearTimeout(wlPollTimer);
          wlPollTimer = null;
        }
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        const st = String(state.marketStatus || state.marketPulse?.market_status || "").toUpperCase();
        const hasCrypto = (state.watchlist || []).some((s) => /-USD$/i.test(s));
        let delayMs = 15_000;
        if (st === "REG_MKT" || st === "OPEN") delayMs = 15_000;
        else if (st.includes("PRE") || st.includes("POST") || st.includes("AFTER")) delayMs = 30_000;
        else if (st === "CLOSED" && !hasCrypto) {
          syncHomeLivePill("CLOSED", false);
          return;
        } else {
          delayMs = 30_000;
        }
        wlPollTimer = setTimeout(async () => {
          wlPollTimer = null;
          if (wlPollStopped || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
            return;
          }
          const syms = (state.watchlist || []).slice(0, 25);
          if (syms.length) {
            await fetchWatchlistQuotes(syms, false).catch(() => {});
            syncHomeLivePill(state.marketStatus, true);
          }
          scheduleWatchlistTick();
        }, delayMs);
      }

      onVisChange = () => {
        if (wlPollStopped) return;
        if (document.visibilityState === "visible") {
          const syms = (state.watchlist || []).slice(0, 25);
          if (syms.length) {
            fetchWatchlistQuotes(syms, false)
              .then(() => syncHomeLivePill(state.marketStatus, true))
              .catch(() => {});
          }
          scheduleWatchlistTick();
        } else if (wlPollTimer) {
          clearTimeout(wlPollTimer);
          wlPollTimer = null;
        }
      };
      document.addEventListener("visibilitychange", onVisChange);

      unsubStore = subscribeStore((topic) => {
        if (topic === "market_pulse") {
          renderMorningBrief();
          renderPulse();
          syncHomeLivePill(state.marketStatus || state.marketPulse?.market_status, false);
          scheduleWatchlistTick();
        }
        if (
          topic === "watchlist" ||
          topic === "watchlist_quotes" ||
          topic === "portfolio_lots" ||
          topic === "portfolio_symbols" ||
          topic === "lang" ||
          topic === "auth"
        ) {
          renderMorningBrief();
          renderWatchlistAndCatalysts();
          syncHomeLivePill(state.marketStatus, true);
        }
        if (topic === "invite_unlocked") {
          refreshAll(true).then(() => scheduleWatchlistTick());
        }
      });

      renderMorningBrief();
      renderPulse();
      renderWatchlistAndCatalysts();
      render13fPulse();
      await refreshAll(false);
      syncHomeLivePill(state.marketStatus || state.marketPulse?.market_status, true);
      scheduleWatchlistTick();
    },

    unmount() {
      wlPollStopped = true;
      if (wlPollTimer) {
        clearTimeout(wlPollTimer);
        wlPollTimer = null;
      }
      if (onVisChange) {
        document.removeEventListener("visibilitychange", onVisChange);
        onVisChange = null;
      }
      if (unsubStore) unsubStore();
    },
  };
}
