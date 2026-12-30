import { mountAiBriefCard } from "../components/aiBriefCard.js";
import { openCommandModal } from "../components/commandModal.js";
import { togglePinActiveInstitution } from "../services/cloudSync.js";
import {
  executeInvestorDossier,
  executePortfolioDisciplines,
  executeScreener,
} from "../services/engine.js";
import {
  fetchDiscoveredInstitutions,
  fetchInstitution13FReport,
  getInstrumentMeta,
} from "../services/liveIntel.js";
import { state, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtCompactUsd,
  fmtPct,
  fmtPrice,
  normalizeCnbcEquitySymbol,
  plainSignalLabel,
  safeHttpUrl,
  showToast,
} from "../utils/format.js";

function formatIntelCacheLabel(rawStatus) {
  if (!rawStatus) return "";
  if (String(rawStatus).includes("HIT")) return "INSTANT CACHE";
  return "LIVE FEED";
}

const INSTITUTION_CATEGORIES = [
  ["superstar_funds", "Superstar Funds & Legends"],
  ["all_recent", "All Live 13F Filers"],
  ["asset_managers", "Global Asset Managers"],
  ["hedge_funds", "Multi-Strategy & Hedge Funds"],
  ["quant_systematic", "Quantitative & Systematic"],
  ["pensions_sovereign", "Pensions & Sovereign Boards"],
  ["endowments_foundations", "Endowments & Foundations"],
  ["banks_insurers", "Banks & Insurance"],
  ["family_offices", "Wealth & Family Offices"],
  ["venture_crossover", "Venture & Sector Specialists"],
  ["amendments_restatements", "13F-HR/A Restatements"],
];

const SCREENER_COHORTS = [
  ["broad_multi_cap", "Broad Multi-Cap (250)"],
  ["mega_large_leaders", "Mega & Large Leaders (150)"],
  ["mid_cap_specialists", "Mid-Cap Specialists (120)"],
  ["emerging_growth", "Small & Emerging Growth (120)"],
  ["etfs_funds_income", "ETFs, Funds & Bonds (80)"],
  ["deep_sec_500", "Full U.S. 500 Scan (500)"],
  ["my_watchlist", "My Watchlist"],
  ["active_13f_holdings", "Active 13F Holdings"],
];

const DISCIPLINE_DRIVER_HEADERS = {
  quality_moat: "ROE · Net Mgn",
  deep_value_margin: "Fwd P/E · Earn Yld",
  garp_valuation: "PEG · Implied EPS",
  macro_trend_acceleration: "Hurst H · ADX 14",
  roc_inflection: "20D % · Kaufman ER",
  scalable_compounder: "Gross Mgn · Fwd P/E",
  dividend_fcf_yield: "Div Yield · Beta",
  low_vol_diversification: "Ann. Vol · Beta",
  contrarian_reversion: "Z-Score · 52W Pullback",
  risk_parity_all_weather: "Ann. Vol · Yield",
};

function formatDisciplineDriverCell(r, disciplineId) {
  const fmtOpt = (v, suffix = "", digits = 1) =>
    v != null && Number.isFinite(Number(v)) ? `${Number(v).toFixed(digits)}${suffix}` : "—";

  switch (disciplineId) {
    case "quality_moat":
      return `ROE ${fmtOpt(r.roe_pct, "%")} · Net ${fmtOpt(r.net_margin_pct, "%")}`;
    case "deep_value_margin": {
      const ep =
        r.forward_pe != null && r.forward_pe > 0 ? `${(100 / r.forward_pe).toFixed(1)}%` : "—";
      return `Fwd ${fmtOpt(r.forward_pe, "x")} · E/P ${ep}`;
    }
    case "garp_valuation": {
      const gr =
        r.implied_eps_growth_pct != null
          ? `${r.implied_eps_growth_pct >= 0 ? "+" : ""}${r.implied_eps_growth_pct.toFixed(1)}%`
          : "—";
      return `PEG ${fmtOpt(r.peg_ratio, "x", 2)} · EPS ${gr}`;
    }
    case "macro_trend_acceleration":
      return `H ${fmtOpt(r.hurst_exponent ?? 0.5, "", 2)} · ADX ${fmtOpt(r.adx_14, "", 1)}`;
    case "roc_inflection":
      return `20D ${fmtPct(r.return_20d_pct)} · ER ${fmtOpt(r.efficiency_ratio ?? 0.3, "", 2)}`;
    case "scalable_compounder":
      return `Gross ${fmtOpt(r.gross_margin_pct, "%")} · Fwd ${fmtOpt(r.forward_pe, "x")}`;
    case "dividend_fcf_yield":
      return `Yield ${fmtOpt(r.dividend_yield_pct, "%", 2)} · Beta ${fmtOpt(r.beta, "", 2)}`;
    case "low_vol_diversification":
      return `Vol ${fmtOpt(r.annualized_volatility_pct, "%")} · Beta ${fmtOpt(r.beta, "", 2)}`;
    case "contrarian_reversion": {
      const dd = Number(r.drawdown_52w_pct ?? 0);
      const ddLbl = dd >= 0.05 ? `-${dd.toFixed(1)}% 52W` : "At 52W High";
      return `Z ${fmtOpt(r.z_score_20, "SD", 2)} · ${ddLbl}`;
    }
    case "risk_parity_all_weather":
      return `Vol ${fmtOpt(r.annualized_volatility_pct, "%")} · Yld ${fmtOpt(
        r.dividend_yield_pct,
        "%",
        2
      )}`;
    default:
      return `Alpha ${fmtOpt(r.composite_alpha_score, "", 1)}`;
  }
}

function getDisciplineScoreForRow(r, disciplineId) {
  const fromRust = r?.discipline_scores?.[disciplineId];
  if (typeof fromRust === "number" && Number.isFinite(fromRust)) {
    return fromRust;
  }
  return Number(r?.composite_alpha_score || 0);
}

function getAllDisciplineScreenerMatches(disciplineId) {
  const rows = state.screenerReport?.rows || [];
  if (rows.length === 0) return [];

  const nonCryptoFundamentalOnly = new Set([
    "quality_moat",
    "deep_value_margin",
    "garp_valuation",
    "scalable_compounder",
    "dividend_fcf_yield",
    "low_vol_diversification",
  ]);

  let filtered = rows.filter((r) => {
    const isCrypto = r.universe === "Crypto Spot";
    const isFundOrEtf =
      r.universe === "Passive ETFs" ||
      r.universe === "Bond & Commodity ETFs" ||
      r.universe === "Mutual Funds";

    if (isCrypto && nonCryptoFundamentalOnly.has(disciplineId)) return false;

    const scope = state.disciplineMatchScope || "ALL";
    if (scope === "NO_MEGA") {
      const meta = getInstrumentMeta(r.symbol);
      if (meta?.market_tier === "Mega-Cap" || (meta?.sec_rank && meta.sec_rank <= 45)) {
        return false;
      }
    } else if (scope === "EQUITIES") {
      if (isCrypto || isFundOrEtf) return false;
    } else if (scope === "FUNDS_ETFS") {
      if (!isFundOrEtf) return false;
    }
    return true;
  });

  if (disciplineId === "dividend_fcf_yield") {
    const withYield = filtered.filter((r) => (r.dividend_yield_pct || 0) >= 0.35);
    if (withYield.length >= 4) filtered = withYield;
  } else if (disciplineId === "deep_value_margin") {
    const withVal = filtered.filter(
      (r) =>
        (r.forward_pe != null && r.forward_pe > 0 && r.forward_pe <= 26) ||
        r.universe === "Passive ETFs" ||
        r.universe === "Mutual Funds" ||
        r.universe === "Bond & Commodity ETFs"
    );
    if (withVal.length >= 5) filtered = withVal;
  } else if (disciplineId === "garp_valuation") {
    const withPeg = filtered.filter(
      (r) => (r.peg_ratio != null && r.peg_ratio > 0) || (r.implied_eps_growth_pct || 0) > 4
    );
    if (withPeg.length >= 5) filtered = withPeg;
  }

  return filtered.sort(
    (a, b) => getDisciplineScoreForRow(b, disciplineId) - getDisciplineScoreForRow(a, disciplineId)
  );
}

export function createPageController({ navigateTo, setExperienceMode }) {
  let unsubStore = null;
  let activeSearchQuery = "";
  let aiBriefCtrl = null;
  let load13fSeq = 0;
  let active13fTab = "holdings"; // "holdings" | "new_buys" | "exits" | "options"
  let qoqFilter = "ALL";
  let sort13fCol = "weight_pct";
  let sort13fDir = "desc";
  let activePageTab = "filings"; // "filings" | "factors"
  let factorsLoaded = false;

  async function ensureFactorsLoaded() {
    if (factorsLoaded) return;
    factorsLoaded = true;
    if (!state.investorDossier || state.investorDossier.symbol !== state.symbol) {
      await executeInvestorDossier();
    }
    renderDisciplines();
    if (!state.screenerReport) executeScreener();
    if (!state.portfolioDisciplineVerdicts) executePortfolioDisciplines();
    else renderPortfolioVerdicts();
  }

  function setInstPageTab(nextTab) {
    activePageTab = nextTab === "factors" ? "factors" : "filings";
    document.querySelectorAll("#inst-page-tabs .seg-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.instTab === activePageTab);
    });
    const filingsPane = $("inst-pane-filings");
    const factorsPane = $("inst-pane-factors");
    if (filingsPane) filingsPane.style.display = activePageTab === "filings" ? "flex" : "none";
    if (factorsPane) factorsPane.style.display = activePageTab === "factors" ? "flex" : "none";
    if (activePageTab === "factors") {
      ensureFactorsLoaded().catch(() => {});
    }
  }

  function template() {
    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">INVESTOR HUB / LIVE SEC EDGAR FORM 13F-HR EXPLORER &amp; 10 FACTOR DISCIPLINES</div>
            <h2>Live Institutional SEC 13F Filings &amp; Quarterly Position Changes</h2>
            <p>Inspect live SEC EDGAR Form 13F-HR filings across 48 featured institutional funds and 8,500+ managers (quarterly as-of snapshots filed up to 45 days after quarter end — not live intraday positions), or switch to the 10-Factor Audit tab.</p>
          </div>
          <div class="hero-actions">
            <div class="seg-control" id="inst-page-tabs">
              <button type="button" class="seg-item active" data-inst-tab="filings">13F Filings Explorer</button>
              <button type="button" class="seg-item" data-inst-tab="factors">10-Factor Audit</button>
            </div>
            <button type="button" class="btn-outline" id="btn-masters-pick-sym">
              <svg class="icon-14"><use href="#ic-search"></use></svg>
              <span>Change Active Ticker</span>
            </button>
            <button type="button" class="btn-primary" id="btn-masters-audit-portfolio">
              <svg class="icon-15"><use href="#ic-pie"></use></svg>
              <span>10-Discipline Portfolio Audit</span>
            </button>
          </div>
        </div>

        <div id="inst-pane-filings" style="display:flex;flex-direction:column;gap:14px;">
        <div class="surface-card">
          <div class="card-header">
            <div>
              <div class="route-breadcrumb">U.S. SEC EDGAR LIVE 13F-HR &amp; 13F-HR/A DIRECTORY <span class="pill-tag" id="edge-kv-cache-pill" ${
                state.lastIntelCacheStatus ? "" : "hidden"
              }>${escapeHtml(formatIntelCacheLabel(state.lastIntelCacheStatus))}</span></div>
              <h2 class="card-title">Superstar Funds &amp; Live Institutional 13F Explorer (11 Categories &amp; Full EDGAR Search)</h2>
              <span class="card-subtitle">Start with legendary superstar funds (Berkshire, Duquesne, Pershing Square, Bridgewater, Citadel, Renaissance, Himalaya &amp; more) or search all 8,500+ SEC 13F managers</span>
            </div>
            <div class="sec-13f-search-bar">
              <input type="text" id="input-13f-search" class="text-input" placeholder="Search any of 8,500+ SEC 13F managers, city, or 10-digit CIK..." maxlength="80" />
              <button type="button" class="btn-tonal compact" id="btn-13f-search">
                <svg class="icon-14"><use href="#ic-search"></use></svg>
                <span>Search SEC EDGAR</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-13f-clear" title="Clear search filter">
                <span>Reset</span>
              </button>
            </div>
          </div>

          <div class="inst-pill-section" style="border-bottom:1px solid var(--border-subtle);padding-bottom:10px;">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;">
              <span class="field-label" style="margin:0">INSTITUTIONAL FILER CATEGORY (LIVE SEC EDGAR EFTS FACETS)</span>
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
                <div class="seg-control compact" id="inst-13f-window-group" title="SEC Filing Lookback Window">
                  ${[
                    [90, "90D"],
                    [180, "180D"],
                    [365, "1Y"],
                    [1095, "3Y"],
                  ]
                    .map(
                      ([d, lbl]) =>
                        `<button type="button" class="seg-item ${
                          state.inst13fDays === d ? "active" : ""
                        }" data-days="${d}">${lbl}</button>`
                    )
                    .join("")}
                </div>
                <div class="seg-control compact" id="inst-13f-sort-group" title="Filer Sort Order">
                  <button type="button" class="seg-item ${state.inst13fSort === "recent" ? "active" : ""}" data-sort="recent">Latest Filed</button>
                  <button type="button" class="seg-item ${state.inst13fSort === "alpha" ? "active" : ""}" data-sort="alpha">A–Z</button>
                </div>
              </div>
            </div>
            <div class="cmd-filter-bar" id="inst-13f-category-tabs" style="padding:0;border:none;background:transparent;flex-wrap:wrap;overflow:visible;">
              ${INSTITUTION_CATEGORIES.map(
                ([id, label]) =>
                  `<button type="button" class="filter-pill ${
                    state.inst13fCategory === id ? "active" : ""
                  }" data-cat="${id}">${escapeHtml(label)}</button>`
              ).join("")}
            </div>
          </div>

          <div class="inst-pill-section">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <div class="field-label" id="inst-13f-list-label" style="margin:0">LIVE SEC 13F-HR FILERS &amp; PINNED INSTITUTIONS</div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="card-subtitle" id="inst-13f-page-meta">Page 1</span>
                <button type="button" class="btn-outline xs" id="btn-13f-prev-page" disabled>&larr; Prev Page</button>
                <button type="button" class="btn-outline xs" id="btn-13f-next-page">Next Page &rarr;</button>
              </div>
            </div>
            <div class="inst-pill-list" id="inst-13f-pills" style="max-height:220px;overflow-y:auto;padding-right:4px;">
              <span class="card-subtitle">Discovering live SEC EDGAR Form 13F-HR filers across institutional categories...</span>
            </div>
          </div>

          <div class="inst-filing-panel" id="inst-13f-detail-panel">
            <div class="inst-filing-header">
              <div>
                <div class="route-breadcrumb" id="inst-13f-meta-kicker">LIVE SEC EDGAR FILING</div>
                <h3 class="inst-filing-title" id="inst-13f-name">Select or search any institution above to parse its live Form 13F-HR XML</h3>
                <div class="card-subtitle" id="inst-13f-submeta">—</div>
              </div>
              <div class="inst-filing-actions" style="flex-wrap:wrap;">
                <div class="seg-control compact" id="inst-13f-depth-group" title="Number of top 13F holdings resolved &amp; enriched">
                  ${[
                    [10, "Top 10"],
                    [25, "Top 25"],
                    [40, "Top 40"],
                  ]
                    .map(
                      ([n, lbl]) =>
                        `<button type="button" class="seg-item ${
                          state.inst13fLimit === n ? "active" : ""
                        }" data-hlimit="${n}">${lbl}</button>`
                    )
                    .join("")}
                </div>
                <button type="button" class="btn-outline compact" id="btn-pin-institution">
                  <svg class="icon-13"><use href="#ic-pin"></use></svg>
                  <span id="pin-inst-label">Pin Institution</span>
                </button>
                <a href="https://www.sec.gov/edgar/searchedgar/companysearch" target="_blank" rel="noopener noreferrer" class="btn-outline compact" id="link-sec-filing">
                  <span>Official SEC Filing</span>
                  <svg class="icon-13"><use href="#ic-external"></use></svg>
                </a>
                <button type="button" class="btn-primary compact" id="btn-load-13f-portfolio">
                  <svg class="icon-14"><use href="#ic-pie"></use></svg>
                  <span>Load Top Holdings into Portfolio</span>
                </button>
              </div>
            </div>

            <div class="inst-fingerprint-grid" id="inst-13f-fingerprint"></div>

            <div id="inst-ai-brief-slot" style="margin:12px 0;"></div>

            <div style="padding:10px 16px;border-top:1px solid var(--border-subtle);border-bottom:1px solid var(--border-subtle);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;background:var(--bg-elevated);">
              <div class="seg-control compact" id="inst-13f-book-tabs">
                <button type="button" class="seg-item active" data-13ftab="holdings" id="tab-13f-holdings">Top Equity Book</button>
                <button type="button" class="seg-item" data-13ftab="new_buys" id="tab-13f-newbuys">QoQ New Buys</button>
                <button type="button" class="seg-item" data-13ftab="exits" id="tab-13f-exits">Sold Out Exits</button>
                <button type="button" class="seg-item" data-13ftab="options" id="tab-13f-options">Options Overlay</button>
              </div>
              <div class="seg-control compact" id="inst-13f-qoq-filter">
                <button type="button" class="seg-item active" data-qoq="ALL">All QoQ</button>
                <button type="button" class="seg-item" data-qoq="NEW_BUY">New Buys</button>
                <button type="button" class="seg-item" data-qoq="ADDED">Added</button>
                <button type="button" class="seg-item" data-qoq="TRIMMED">Trimmed</button>
                <button type="button" class="seg-item" data-qoq="HELD">Unchanged</button>
              </div>
            </div>

            <div class="table-scroll">
              <table class="quant-table interactive-rows">
                <thead id="inst-13f-thead">
                  <tr>
                    <th class="sticky-sym-col">Symbol</th>
                    <th>Reported Issuer / Live Security</th>
                    <th>CUSIP</th>
                    <th class="num-col sortable-col" data-13fcol="weight_pct" data-label="13F Weight">13F Weight ↓</th>
                    <th class="num-col sortable-col" data-13fcol="reported_value_usd" data-label="Reported Value">Reported Value</th>
                    <th class="num-col sortable-col" data-13fcol="shares" data-label="Shares">Shares</th>
                    <th>QoQ Activity</th>
                    <th class="num-col sortable-col" data-13fcol="live_price" data-label="Live Price">Live Price</th>
                    <th class="num-col sortable-col" data-13fcol="day_change_pct" data-label="1D %">1D %</th>
                    <th class="num-col sortable-col" data-13fcol="forward_pe" data-label="Fwd P/E">Fwd P/E</th>
                    <th class="num-col sortable-col" data-13fcol="roe_pct" data-label="ROE %">ROE %</th>
                  </tr>
                </thead>
                <tbody id="inst-13f-tbody">
                  <tr><td colspan="11" class="empty-cell">Querying live SEC EDGAR 13F-HR archive...</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
        </div>

        <div id="inst-pane-factors" style="display:none;flex-direction:column;gap:14px;">
        <div class="masters-selector-grid" id="masters-selector-cards"></div>

        <div class="grid-2col-balanced" id="master-spotlight-wrap">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <div class="route-breadcrumb" id="ms-firm-kicker">QUANTITATIVE FACTOR DISCIPLINE</div>
                <h2 class="card-title" id="ms-title">Factor Evaluation</h2>
                <span class="card-subtitle" id="ms-philosophy">—</span>
              </div>
              <div class="ms-score-badge">
                <span class="mono-val" id="ms-score">0 / 100</span>
                <small id="ms-verdict">EVALUATING</small>
              </div>
            </div>
            <div class="ms-body-pad">
              <div class="info-callout mb-12" id="ms-commentary">—</div>
              <div class="field-label">QUANTITATIVE RUBRIC CHECKLIST</div>
              <div class="ms-checklist" id="ms-checks-list"></div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <div class="route-breadcrumb">LIVE SCREENED UNIVERSE MATCHES</div>
                <h2 class="card-title" id="ms-picks-title">Live Ranked Securities Matching This Discipline</h2>
                <span class="card-subtitle" id="ms-picks-subtitle">Computed dynamically from live fundamentals &amp; market feeds (zero hardcoded picks) — click any row to inspect</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn-outline compact" id="btn-ms-rescan" title="Refresh live quotes &amp; fundamentals for active cohort">
                  <svg class="icon-13"><use href="#ic-radar"></use></svg>
                  <span>Rescan</span>
                </button>
                <button type="button" class="btn-primary compact" id="btn-ms-load-portfolio">
                  <svg class="icon-14"><use href="#ic-pie"></use></svg>
                  <span>Load Top Matches into Portfolio</span>
                </button>
              </div>
            </div>

            <div style="padding:10px 16px;border-bottom:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                <span class="field-label" style="margin:0">LIVE UNIVERSE COHORT</span>
                <div class="seg-control compact" id="ms-scope-group" title="Market-Cap &amp; Asset-Class Scope">
                  ${[
                    ["ALL", "All Tiers"],
                    ["NO_MEGA", "Exclude Mega-Caps"],
                    ["EQUITIES", "Equities Only"],
                    ["FUNDS_ETFS", "ETFs & Funds"],
                  ]
                    .map(
                      ([val, lbl]) =>
                        `<button type="button" class="seg-item ${
                          state.disciplineMatchScope === val ? "active" : ""
                        }" data-mscope="${val}">${lbl}</button>`
                    )
                    .join("")}
                </div>
              </div>
              <div class="cmd-filter-bar" id="ms-cohort-tabs" style="padding:0;border:none;background:transparent;flex-wrap:wrap;overflow:visible;">
                ${SCREENER_COHORTS.map(
                  ([key, lbl]) =>
                    `<button type="button" class="filter-pill ${
                      state.screenerCohort === key ? "active" : ""
                    }" data-cohort="${key}">${escapeHtml(lbl)}</button>`
                ).join("")}
              </div>
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                <span class="card-subtitle" id="ms-picks-page-meta">Scanning cohort...</span>
                <div style="display:flex;align-items:center;gap:6px;">
                  <div class="seg-control compact" id="ms-limit-group" title="Rows per page">
                    ${[
                      [15, "15"],
                      [30, "30"],
                      [70, "All"],
                    ]
                      .map(
                        ([n, lbl]) =>
                          `<button type="button" class="seg-item ${
                            state.disciplineMatchLimit === n ? "active" : ""
                          }" data-mlimit="${n}">${lbl}</button>`
                      )
                      .join("")}
                  </div>
                  <button type="button" class="btn-outline xs" id="btn-ms-prev-page" disabled>&larr; Prev</button>
                  <button type="button" class="btn-outline xs" id="btn-ms-next-page" disabled>Next &rarr;</button>
                </div>
              </div>
            </div>

            <div class="table-scroll" style="max-height:460px;">
              <table class="quant-table interactive-rows">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Symbol</th>
                    <th>Live Security &amp; Tier</th>
                    <th class="num-col">Live Price</th>
                    <th class="num-col">60D %</th>
                    <th id="ms-driver-col-header">Discipline Drivers</th>
                    <th class="num-col">Fit Score</th>
                    <th>Signal</th>
                  </tr>
                </thead>
                <tbody id="ms-picks-tbody"></tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="surface-card" id="masters-portfolio-audit-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">10-Discipline Factor Audit of Your Active Portfolio Basket (<span id="masters-basket-label">${escapeHtml(
                state.portfolioSymbols.join(", ")
              )}</span>)</h2>
              <span class="card-subtitle">Evaluates multi-asset volatility, realized Sharpe, value/yield coverage, and cross-asset covariance diversification</span>
            </div>
            <button type="button" class="btn-tonal compact" id="btn-masters-open-studio">Customize Basket</button>
          </div>
          <div class="portfolio-council-grid" id="masters-portfolio-verdicts"></div>
        </div>
        </div>
      </section>
    `;
  }

  function renderInstitutionPills() {
    const pillsEl = $("inst-13f-pills");
    if (!pillsEl) return;

    const merged = [];
    const seen = new Set();
    for (const pinned of state.trackedInstitutions) {
      if (!seen.has(pinned.cik)) {
        seen.add(pinned.cik);
        merged.push({ ...pinned, isPinned: true });
      }
    }
    const discovered = [...state.discoveredInstitutions];
    if (state.inst13fSort === "alpha") {
      discovered.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    }
    for (const disc of discovered) {
      if (!seen.has(disc.cik)) {
        seen.add(disc.cik);
        merged.push({ ...disc, isPinned: false });
      }
    }

    const meta = state.inst13fMeta;
    if ($("inst-13f-page-meta")) {
      const est = meta?.total_estimate || merged.length;
      $("inst-13f-page-meta").textContent = `Page ${(state.inst13fPage || 0) + 1} · Showing ${
        merged.length
      } filers (${est.toLocaleString("en-US")}+ indexed filings)`;
    }
    if ($("btn-13f-prev-page")) $("btn-13f-prev-page").disabled = (state.inst13fPage || 0) <= 0;
    if ($("btn-13f-next-page")) {
      $("btn-13f-next-page").disabled = meta ? !meta.has_more : merged.length < 20;
    }

    if (merged.length === 0) {
      pillsEl.innerHTML = `<span class="card-subtitle">No SEC Form 13F-HR filers matched that filter. Widen the lookback window (1Y / 3Y) or try another search term or 10-digit CIK.</span>`;
      return;
    }

    pillsEl.innerHTML = "";
    for (const item of merged) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `inst-13f-pill ${item.cik === state.selectedInstitutionCik ? "active" : ""}`;
      const subParts = [
        item.category_label,
        item.location,
        item.latest_filing_date || `CIK ${item.cik}`,
      ].filter(Boolean);
      btn.title = `${item.name} (CIK ${item.cik}) — ${subParts.join(" · ")}`;
      btn.innerHTML = `
        ${item.isPinned ? `<svg class="icon-13"><use href="#ic-pin"></use></svg>` : ""}
        <span>${escapeHtml(item.name)}</span>
        <small>${escapeHtml(
          item.category_label
            ? `${item.category_label} · ${item.latest_filing_date || item.cik}`
            : item.latest_filing_date || `CIK ${item.cik}`
        )}</small>
      `;
      btn.addEventListener("click", () => load13F(item.cik));
      pillsEl.appendChild(btn);
    }
  }

  async function load13F(cik) {
    if (!cik) return;
    const mySeq = ++load13fSeq;
    state.selectedInstitutionCik = cik;
    renderInstitutionPills();
    const tbody = $("inst-13f-tbody");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="11" class="empty-cell">Downloading &amp; diffing latest + prior SEC EDGAR Form 13F-HR XML for CIK ${escapeHtml(
        cik
      )}...</td></tr>`;
    }
    try {
      const report = await fetchInstitution13FReport(cik, state.inst13fLimit);
      if (mySeq !== load13fSeq) return;
      state.active13fReport = report;
      active13fTab = "holdings";
      qoqFilter = "ALL";
      document
        .querySelectorAll("#inst-13f-book-tabs .seg-item")
        .forEach((b) => b.classList.toggle("active", b.dataset["13ftab"] === "holdings"));
      document
        .querySelectorAll("#inst-13f-qoq-filter .seg-item")
        .forEach((b) => b.classList.toggle("active", b.dataset.qoq === "ALL"));
      renderActive13F();
      if (state.screenerCohort === "active_13f_holdings") {
        executeScreener({ cohort: "active_13f_holdings" });
      }
    } catch (err) {
      if (mySeq !== load13fSeq) return;
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="11" class="empty-cell">SEC 13F load error: ${escapeHtml(
          err.message || err
        )}</td></tr>`;
      }
    }
  }

  async function discoverInstitutions(query = activeSearchQuery) {
    activeSearchQuery = query;
    const pillsEl = $("inst-13f-pills");
    if (pillsEl) {
      pillsEl.innerHTML = `<span class="card-subtitle">Querying live SEC EDGAR 13F-HR filings${
        query ? ` for "${escapeHtml(query)}"` : ""
      }...</span>`;
    }
    try {
      state.discoveredInstitutions = await fetchDiscoveredInstitutions(query, {
        category: state.inst13fCategory,
        page: state.inst13fPage,
        days: state.inst13fDays,
      });
      if ($("inst-13f-list-label")) {
        const catName =
          INSTITUTION_CATEGORIES.find((c) => c[0] === state.inst13fCategory)?.[1] ||
          "All Live 13F Filers";
        $("inst-13f-list-label").textContent = query
          ? `LIVE SEC EDGAR 13F SEARCH RESULTS FOR "${query.toUpperCase()}"`
          : `${catName.toUpperCase()} (${state.inst13fDays}D WINDOW) & PINNED INSTITUTIONS`;
      }
      renderInstitutionPills();
      if (state.discoveredInstitutions.length > 0) {
        const selectedInCohort =
          state.selectedInstitutionCik &&
          state.discoveredInstitutions.some((i) => i.cik === state.selectedInstitutionCik);
        const firstCik = query
          ? state.discoveredInstitutions[0].cik
          : selectedInCohort
          ? state.selectedInstitutionCik
          : state.discoveredInstitutions[0].cik;
        if (!state.active13fReport || state.active13fReport.cik !== firstCik) {
          await load13F(firstCik);
        } else {
          renderActive13F();
        }
      }
    } catch (err) {
      if (pillsEl) {
        pillsEl.innerHTML = `<span class="card-subtitle">SEC EDGAR search error: ${escapeHtml(
          err.message || err
        )}</span>`;
      }
    }
  }

  function formatQoqBadge(h) {
    const act = h.qoq_action || "REPORTED";
    const delta = h.qoq_shares_change_pct;
    if (act === "NEW_BUY") {
      return `<span class="badge badge-pass">NEW BUY</span>`;
    }
    if (act === "ADDED") {
      return `<span class="badge badge-pass">+${delta != null ? Math.abs(delta).toFixed(1) : ""}% ADDED</span>`;
    }
    if (act === "TRIMMED") {
      return `<span class="badge badge-warn">${delta != null ? delta.toFixed(1) : ""}% TRIM</span>`;
    }
    if (act === "HELD") {
      return `<span class="badge">UNCHANGED</span>`;
    }
    return `<span class="mono-val" style="color:var(--text-muted);font-size:11px">13F FILED</span>`;
  }

  function renderActive13F() {
    const rep = state.active13fReport;
    if (!rep || !$("inst-13f-name")) return;
    const catBadge = rep.institution_category ? ` · ${rep.institution_category.toUpperCase()}` : "";
    const locBadge = rep.location ? ` · ${rep.location.toUpperCase()}` : "";
    $("inst-13f-meta-kicker").textContent = `SEC CIK ${rep.cik} · FORM ${rep.form_type} · ACCESSION ${rep.accession_number}${catBadge}${locBadge}`;
    $("inst-13f-name").textContent = rep.institution_name;

    const conc = rep.concentration_metrics || {};
    const optNote =
      (rep.call_option_positions_count || 0) + (rep.put_option_positions_count || 0) > 0
        ? ` · Options Overlay: ${rep.call_option_positions_count || 0} Calls / ${
            rep.put_option_positions_count || 0
          } Puts`
        : "";
    $("inst-13f-submeta").textContent = `Filed: ${rep.filing_date} · Period: ${
      rep.report_period || "Latest Quarter"
    }${rep.prior_report_period ? ` (vs ${rep.prior_report_period} QoQ)` : ""} · Equity AUM: ${fmtCompactUsd(
      rep.total_reported_value_usd
    )} across ${rep.total_positions_count} equity positions${optNote}`;

    if ($("link-sec-filing")) $("link-sec-filing").href = safeHttpUrl(rep.sec_filing_url);
    if ($("pin-inst-label")) {
      $("pin-inst-label").textContent = state.trackedInstitutions.some((x) => x.cik === rep.cik)
        ? "Pinned Institution"
        : "Pin Institution";
    }

    const fp = rep.empirical_factor_profile || {};
    const holdings = rep.holdings || [];
    const activeSymNorm = normalizeCnbcEquitySymbol(state.symbol);
    const heldMatch = holdings.find(
      (h) => normalizeCnbcEquitySymbol(h.symbol) === activeSymNorm || h.symbol === state.symbol
    );
    const qoqStr =
      rep.qoq_aum_change_pct != null
        ? ` (${rep.qoq_aum_change_pct >= 0 ? "+" : ""}${rep.qoq_aum_change_pct.toFixed(1)}% QoQ)`
        : "";

    $("inst-13f-fingerprint").innerHTML = `
      <div class="fp-stat"><span>13F Equity AUM</span><strong>${fmtCompactUsd(
        rep.total_reported_value_usd
      )}${escapeHtml(qoqStr)}</strong></div>
      <div class="fp-stat"><span>Top-5 / Top-10 Conc.</span><strong>${
        conc.top5_weight_pct != null ? `${conc.top5_weight_pct.toFixed(1)}% / ${conc.top10_weight_pct.toFixed(1)}%` : "—"
      }</strong></div>
      <div class="fp-stat"><span>Weighted ROE &amp; Fwd P/E</span><strong>${
        fp.weighted_roe_pct != null ? `${fp.weighted_roe_pct.toFixed(1)}%` : "—"
      } · ${fp.weighted_forward_pe != null ? `${fp.weighted_forward_pe.toFixed(1)}x` : "—"}</strong></div>
      <div class="fp-stat"><span>Weighted Gross / Net Mgn</span><strong>${
        fp.weighted_gross_margin_pct != null ? `${fp.weighted_gross_margin_pct.toFixed(1)}%` : "—"
      } / ${fp.weighted_net_margin_pct != null ? `${fp.weighted_net_margin_pct.toFixed(1)}%` : "—"}</strong></div>
      <div class="fp-stat"><span>Weighted Beta &amp; HHI</span><strong>${
        fp.weighted_beta != null ? fp.weighted_beta.toFixed(2) : "—"
      } · HHI ${conc.hhi_index ?? "—"}</strong></div>
      <div class="fp-stat"><span>Active Ticker (${escapeHtml(state.symbol || "—")})</span><strong class="${
      heldMatch ? "positive" : ""
    }">${
      heldMatch
        ? `Held (${heldMatch.weight_pct.toFixed(2)}%)`
        : `Not in Top ${holdings.length}`
    }</strong></div>
    `;

    const newCnt = rep.new_buys_count ?? (rep.top_new_buys?.length || 0);
    const exitCnt = rep.exited_positions_count ?? (rep.exited_positions?.length || 0);
    const optCnt = (rep.call_option_positions_count || 0) + (rep.put_option_positions_count || 0);
    if ($("tab-13f-holdings")) $("tab-13f-holdings").textContent = `Top Equity Book (${holdings.length})`;
    if ($("tab-13f-newbuys")) $("tab-13f-newbuys").textContent = `QoQ New Buys (+${newCnt})`;
    if ($("tab-13f-exits")) $("tab-13f-exits").textContent = `Sold Out Exits (-${exitCnt})`;
    if ($("tab-13f-options")) $("tab-13f-options").textContent = `Options Book (${optCnt})`;
    if ($("inst-13f-qoq-filter")) $("inst-13f-qoq-filter").hidden = active13fTab !== "holdings";

    document.querySelectorAll("th.sortable-col[data-13fcol]").forEach((th) => {
      const col = th.dataset["13fcol"];
      const lbl = th.dataset.label || th.textContent;
      const isCur = col === sort13fCol;
      th.classList.toggle("is-sorted", isCur);
      th.textContent = isCur ? `${lbl} ${sort13fDir === "asc" ? "↑" : "↓"}` : lbl;
    });

    const tbody = $("inst-13f-tbody");
    if (active13fTab === "exits") {
      const exits = [...(rep.exited_positions || [])].sort((a, b) => {
        const field =
          sort13fCol === "shares"
            ? "prior_shares"
            : sort13fCol === "reported_value_usd"
            ? "prior_value_usd"
            : "prior_weight_pct";
        const va = Number(a[field] ?? a[sort13fCol] ?? 0);
        const vb = Number(b[field] ?? b[sort13fCol] ?? 0);
        return sort13fDir === "asc" ? va - vb : vb - va;
      });
      if (!exits.length) {
        tbody.innerHTML = `<tr><td colspan="11" class="empty-cell">No full position exits detected versus prior quarter (${escapeHtml(
          rep.prior_report_period || "single-quarter filing"
        )}).</td></tr>`;
      } else {
        tbody.innerHTML = "";
        for (const ex of exits) {
          const sym = ex.symbol || ex.issuer_name || "—";
          const tradeable = /^[A-Z.\-]{1,6}$/.test(sym);
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td class="mono-val sticky-sym-col" style="font-weight:700">${escapeHtml(sym)}</td>
            <td style="font-weight:500">${escapeHtml(ex.name || ex.issuer_name || "—")}</td>
            <td class="mono-val" style="font-size:11px;color:var(--text-muted)">${escapeHtml(ex.cusip || "—")}</td>
            <td class="num-col negative">${(ex.prior_weight_pct ?? ex.weight_pct ?? 0).toFixed(2)}% (Prior)</td>
            <td class="num-col">${fmtCompactUsd(ex.prior_value_usd ?? ex.reported_value_usd ?? 0)} (Prior)</td>
            <td class="num-col">${Number(ex.prior_shares ?? ex.shares ?? 0).toLocaleString("en-US")} (Exited)</td>
            <td><span class="badge badge-fail">100% SOLD OUT</span></td>
            <td class="num-col">—</td>
            <td class="num-col">—</td>
            <td class="num-col">—</td>
            <td class="num-col">—</td>
          `;
          if (tradeable) tr.addEventListener("click", () => navigateTo("investor", { symbol: sym }));
          tbody.appendChild(tr);
        }
      }
      aiBriefCtrl?.refresh();
      return;
    }

    if (active13fTab === "options") {
      const opts = [...(rep.options_overlay || [])].sort((a, b) => {
        const va = Number(
          sort13fCol === "shares"
            ? a.shares_or_contracts ?? a.shares ?? 0
            : sort13fCol === "weight_pct"
            ? a.pct_of_equity_aum ?? a.weight_pct ?? 0
            : a.reported_value_usd ?? 0
        );
        const vb = Number(
          sort13fCol === "shares"
            ? b.shares_or_contracts ?? b.shares ?? 0
            : sort13fCol === "weight_pct"
            ? b.pct_of_equity_aum ?? b.weight_pct ?? 0
            : b.reported_value_usd ?? 0
        );
        return sort13fDir === "asc" ? va - vb : vb - va;
      });
      if (!opts.length) {
        tbody.innerHTML = `<tr><td colspan="11" class="empty-cell">No 13F Put or Call option positions reported in this Form 13F-HR XML table.</td></tr>`;
      } else {
        tbody.innerHTML = "";
        for (const op of opts) {
          const isCall = String(op.option_type || op.put_call || "").toUpperCase().startsWith("C");
          const sym = op.symbol || op.issuer_name || "—";
          const tradeable = /^[A-Z.\-]{1,6}$/.test(sym);
          const pctVal = Number(op.pct_of_equity_aum ?? op.weight_pct ?? 0);
          const shrsVal = Number(op.shares_or_contracts ?? op.shares ?? 0);
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td class="mono-val sticky-sym-col" style="font-weight:700">${escapeHtml(sym)}</td>
            <td style="font-weight:500">${escapeHtml(op.name || op.issuer_name || "—")}</td>
            <td class="mono-val" style="font-size:11px;color:var(--text-muted)">${escapeHtml(op.cusip || "—")}</td>
            <td class="num-col">${pctVal.toFixed(2)}%</td>
            <td class="num-col">${fmtCompactUsd(op.reported_value_usd)}</td>
            <td class="num-col">${shrsVal.toLocaleString("en-US")}</td>
            <td><span class="badge ${isCall ? "badge-pass" : "badge-warn"}">13F ${isCall ? "CALL" : "PUT"} OPTION</span></td>
            <td class="num-col">—</td>
            <td class="num-col">—</td>
            <td class="num-col">—</td>
            <td class="num-col">—</td>
          `;
          if (tradeable) tr.addEventListener("click", () => navigateTo("investor", { symbol: sym }));
          tbody.appendChild(tr);
        }
      }
      aiBriefCtrl?.refresh();
      return;
    }

    let sourceRows =
      active13fTab === "new_buys"
        ? rep.top_new_buys?.length
          ? rep.top_new_buys
          : holdings.filter((h) => h.qoq_action === "NEW_BUY")
        : holdings;

    if (active13fTab === "holdings" && qoqFilter !== "ALL") {
      sourceRows = sourceRows.filter((h) => (h.qoq_action || "REPORTED") === qoqFilter);
    }

    const sortedRows = [...sourceRows].sort((a, b) => {
      const va = a[sort13fCol];
      const vb = b[sort13fCol];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return sort13fDir === "asc" ? Number(va) - Number(vb) : Number(vb) - Number(va);
    });

    if (!sortedRows.length) {
      tbody.innerHTML = `<tr><td colspan="11" class="empty-cell">${
        active13fTab === "new_buys"
          ? "No new QoQ equity initiations detected in this filing."
          : "No positions matched the selected QoQ filter."
      }</td></tr>`;
      aiBriefCtrl?.refresh();
      return;
    }
    tbody.innerHTML = "";
    for (const h of sortedRows) {
      const chgCls = (h.day_change_pct || 0) >= 0 ? "positive" : "negative";
      const sym = h.symbol || h.issuer_name || "—";
      const tradeable = /^[A-Z.\-]{1,6}$/.test(sym);
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val sticky-sym-col" style="font-weight:700">${escapeHtml(sym)}</td>
        <td style="font-weight:500">${escapeHtml(h.name || h.issuer_name || "—")}</td>
        <td class="mono-val" style="font-size:11px;color:var(--text-muted)">${escapeHtml(h.cusip || "—")}</td>
        <td class="num-col" style="font-weight:600">${Number(h.weight_pct || 0).toFixed(2)}%</td>
        <td class="num-col">${fmtCompactUsd(h.reported_value_usd)}</td>
        <td class="num-col">${Number(h.shares || 0).toLocaleString("en-US")}</td>
        <td>${formatQoqBadge(h)}</td>
        <td class="num-col">${h.live_price != null ? fmtPrice(h.live_price) : "—"}</td>
        <td class="num-col ${chgCls}">${h.day_change_pct != null ? fmtPct(h.day_change_pct) : "—"}</td>
        <td class="num-col">${h.forward_pe != null ? `${h.forward_pe.toFixed(1)}x` : "—"}</td>
        <td class="num-col">${h.roe_pct != null ? `${h.roe_pct.toFixed(1)}%` : "—"}</td>
      `;
      if (tradeable) {
        tr.addEventListener("click", () => navigateTo("investor", { symbol: sym }));
      }
      tbody.appendChild(tr);
    }
    aiBriefCtrl?.refresh();
  }

  function renderDisciplines() {
    const council = state.investorDossier?.factor_disciplines || [];
    if (!council.length || !$("masters-selector-cards")) return;

    const cardsWrap = $("masters-selector-cards");
    cardsWrap.innerHTML = "";

    const activeDisc = council.find((m) => m.id === state.selectedDisciplineId) || council[0];
    state.selectedDisciplineId = activeDisc.id;

    for (const m of council) {
      const bCls = m.conviction_score >= 75 ? "badge-pass" : m.conviction_score >= 55 ? "badge-warn" : "badge-fail";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `master-tab-card ${m.id === activeDisc.id ? "active" : ""}`;
      btn.innerHTML = `
        <span class="mtc-name">${escapeHtml(m.title)}</span>
        <span class="mtc-firm">${escapeHtml(m.category)}</span>
        <div class="mtc-bottom">
          <span class="badge ${bCls}">${escapeHtml(m.verdict)}</span>
          <strong class="mono-val">${m.conviction_score.toFixed(0)}/100</strong>
        </div>
      `;
      btn.addEventListener("click", () => {
        state.selectedDisciplineId = m.id;
        state.disciplineMatchPage = 0;
        renderDisciplines();
      });
      cardsWrap.appendChild(btn);
    }

    $("ms-firm-kicker").textContent = activeDisc.category.toUpperCase();
    $("ms-title").textContent = `${activeDisc.title} — Evaluation on ${state.symbol}`;
    $("ms-philosophy").textContent = activeDisc.methodology;
    $("ms-score").textContent = `${activeDisc.conviction_score.toFixed(0)} / 100`;
    $("ms-verdict").textContent = activeDisc.verdict;
    $("ms-commentary").textContent = activeDisc.commentary;

    $("ms-checks-list").innerHTML = (activeDisc.checks || [])
      .map(
        (chk) => `
        <div class="ms-check-row">
          <div class="ms-check-left">
            <span class="check-icon-pill ${chk.passed ? "pass" : "fail"}">
              <svg class="icon-13"><use href="${chk.passed ? "#ic-check" : "#ic-close"}"></use></svg>
            </span>
            <span>${escapeHtml(chk.label)}</span>
          </div>
          <span class="mono-val" style="font-size:11.5px;color:var(--text-secondary)">${escapeHtml(chk.detail)}</span>
        </div>`
      )
      .join("");

    $("ms-picks-title").textContent = `Live Screened Matches — ${activeDisc.title}`;
    if ($("ms-driver-col-header")) {
      $("ms-driver-col-header").textContent =
        DISCIPLINE_DRIVER_HEADERS[activeDisc.id] || "Discipline Drivers";
    }

    const picksTbody = $("ms-picks-tbody");
    const allMatches = getAllDisciplineScreenerMatches(activeDisc.id);
    const pageSize = Math.max(10, Number(state.disciplineMatchLimit) || 15);
    const totalPages = Math.max(1, Math.ceil(allMatches.length / pageSize));
    if ((state.disciplineMatchPage || 0) >= totalPages) {
      state.disciplineMatchPage = Math.max(0, totalPages - 1);
    }
    const pageIdx = state.disciplineMatchPage || 0;
    const startIdx = pageIdx * pageSize;
    const pageRows = allMatches.slice(startIdx, startIdx + pageSize);

    const cohortLabel =
      SCREENER_COHORTS.find((c) => c[0] === state.screenerCohort)?.[1] || "Broad Multi-Cap";
    if ($("ms-picks-page-meta")) {
      if (state.screenerLoading) {
        const p = state.screenerProgress;
        $("ms-picks-page-meta").textContent =
          p && p.total
            ? `Scanning ${p.done}/${p.total} live securities for ${cohortLabel}...`
            : `Scanning live quotes & fundamentals for ${cohortLabel}...`;
      } else if (allMatches.length > 0) {
        $("ms-picks-page-meta").textContent = `${cohortLabel} · Showing #${startIdx + 1}–${
          startIdx + pageRows.length
        } of ${allMatches.length} eligible live securities (${
          state.screenerReport?.scanned_count || allMatches.length
        } scanned)`;
      } else {
        $("ms-picks-page-meta").textContent = `${cohortLabel} · 0 matches for active scope`;
      }
    }
    if ($("btn-ms-prev-page")) $("btn-ms-prev-page").disabled = pageIdx <= 0 || state.screenerLoading;
    if ($("btn-ms-next-page")) {
      $("btn-ms-next-page").disabled = pageIdx + 1 >= totalPages || state.screenerLoading;
    }

    if (state.screenerLoading && !allMatches.length) {
      picksTbody.innerHTML = `<tr><td colspan="8" class="empty-cell">Batch-scanning live OHLCV &amp; fundamental ratios across ${escapeHtml(
        cohortLabel
      )}...</td></tr>`;
    } else if (!pageRows.length) {
      picksTbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No securities in ${escapeHtml(
        cohortLabel
      )} matched the selected scope. Switch scope to "All Tiers" or pick another cohort above.</td></tr>`;
    } else {
      picksTbody.innerHTML = "";
      pageRows.forEach((r, idx) => {
        const sig = plainSignalLabel(r);
        const fitScore = getDisciplineScoreForRow(r, activeDisc.id);
        const fitCls = fitScore >= 72 ? "positive" : fitScore < 42 ? "negative" : "";
        const meta = getInstrumentMeta(r.symbol);
        const tierSub = [
          meta?.market_tier,
          r.market_cap_view ? `Mkt Cap ${r.market_cap_view}` : null,
          r.universe,
        ]
          .filter(Boolean)
          .join(" · ");
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td class="mono-val" style="color:var(--text-muted)">#${startIdx + idx + 1}</td>
          <td class="mono-val" style="font-weight:700">${escapeHtml(r.symbol)}</td>
          <td>
            <div style="font-weight:500">${escapeHtml(r.name)}</div>
            <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(tierSub)}</div>
          </td>
          <td class="num-col">${fmtPrice(r.last_price)}</td>
          <td class="num-col ${r.return_60d_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.return_60d_pct)}</td>
          <td class="mono-val" style="font-size:11.5px">${escapeHtml(
            formatDisciplineDriverCell(r, activeDisc.id)
          )}</td>
          <td class="num-col mono-val ${fitCls}" style="font-weight:700">${fitScore.toFixed(0)} / 100</td>
          <td><span class="badge ${sig.cls}">${escapeHtml(sig.text)}</span></td>
        `;
        tr.addEventListener("click", () => navigateTo("investor", { symbol: r.symbol }));
        picksTbody.appendChild(tr);
      });
    }

    $("btn-ms-load-portfolio").onclick = async () => {
      const syms = allMatches.slice(0, 8).map((m) => m.symbol);
      if (syms.length < 2) return;
      state.portfolioSymbols = syms;
      state.portfolioReport = null;
      if (state.experienceMode === "investor") {
        await setExperienceMode("advanced", { navigateIfHidden: false });
      }
      showToast(`Loaded top ${syms.length} live ${activeDisc.title} matches into Portfolio Studio`);
      await navigateTo("portfolio");
    };
  }

  function renderPortfolioVerdicts() {
    if (!$("masters-portfolio-verdicts")) return;
    $("masters-basket-label").textContent = state.portfolioSymbols.join(", ");
    const verdicts = state.portfolioDisciplineVerdicts || [];
    $("masters-portfolio-verdicts").innerHTML = verdicts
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

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      aiBriefCtrl = mountAiBriefCard($("inst-ai-brief-slot"), {
        scope: "institutions",
        title: "Institutional 13F Conviction, QoQ Shifts & Factor Tilt Brief",
        subtitle:
          "Synthesizes full-book SEC Form 13F-HR concentration (HHI), QoQ initiations vs. exits, options book, and factor fingerprint",
        getRawData: () => state.active13fReport,
        followUpChips: [
          "Top-5 Concentration & HHI Risk",
          "QoQ New Buys vs. Exited Positions",
          "Factor Tilt (ROE, Fwd P/E & Beta)",
        ],
      });

      outlet.querySelectorAll("#inst-page-tabs .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => setInstPageTab(btn.dataset.instTab));
      });

      $("btn-masters-pick-sym").addEventListener("click", () => openCommandModal("primary"));
      $("btn-masters-audit-portfolio").addEventListener("click", async () => {
        setInstPageTab("factors");
        await ensureFactorsLoaded();
        await executePortfolioDisciplines();
        renderPortfolioVerdicts();
        $("masters-portfolio-audit-card")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        showToast("Evaluated active portfolio across all 10 Quantitative Factor Disciplines");
      });
      $("btn-masters-open-studio").addEventListener("click", async () => {
        if (state.experienceMode === "investor") {
          await setExperienceMode("advanced", { navigateIfHidden: false });
        }
        await navigateTo("portfolio");
      });

      const triggerSearch = () => {
        state.inst13fPage = 0;
        discoverInstitutions($("input-13f-search").value.trim());
      };
      $("btn-13f-search").addEventListener("click", triggerSearch);
      $("input-13f-search").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          triggerSearch();
        }
      });
      $("btn-13f-clear").addEventListener("click", () => {
        $("input-13f-search").value = "";
        state.inst13fPage = 0;
        discoverInstitutions("");
      });

      outlet.querySelectorAll("#inst-13f-category-tabs .filter-pill").forEach((pill) => {
        pill.addEventListener("click", () => {
          state.inst13fCategory = pill.dataset.cat;
          state.inst13fPage = 0;
          outlet
            .querySelectorAll("#inst-13f-category-tabs .filter-pill")
            .forEach((p) => p.classList.toggle("active", p === pill));
          discoverInstitutions(activeSearchQuery);
        });
      });

      outlet.querySelectorAll("#inst-13f-window-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.inst13fDays = Number(btn.dataset.days) || 365;
          state.inst13fPage = 0;
          outlet
            .querySelectorAll("#inst-13f-window-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          discoverInstitutions(activeSearchQuery);
        });
      });

      outlet.querySelectorAll("#inst-13f-sort-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.inst13fSort = btn.dataset.sort;
          outlet
            .querySelectorAll("#inst-13f-sort-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderInstitutionPills();
        });
      });

      $("btn-13f-prev-page").addEventListener("click", () => {
        if (state.inst13fPage > 0) {
          state.inst13fPage -= 1;
          discoverInstitutions(activeSearchQuery);
        }
      });
      $("btn-13f-next-page").addEventListener("click", () => {
        state.inst13fPage = (state.inst13fPage || 0) + 1;
        discoverInstitutions(activeSearchQuery);
      });

      outlet.querySelectorAll("#inst-13f-depth-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", async () => {
          state.inst13fLimit = Number(btn.dataset.hlimit) || 25;
          outlet
            .querySelectorAll("#inst-13f-depth-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          if (state.selectedInstitutionCik) {
            await load13F(state.selectedInstitutionCik);
          }
        });
      });

      outlet.querySelectorAll("#inst-13f-book-tabs .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          active13fTab = btn.dataset["13ftab"] || "holdings";
          outlet
            .querySelectorAll("#inst-13f-book-tabs .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderActive13F();
        });
      });

      outlet.querySelectorAll("#inst-13f-qoq-filter .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          qoqFilter = btn.dataset.qoq || "ALL";
          outlet
            .querySelectorAll("#inst-13f-qoq-filter .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderActive13F();
        });
      });

      outlet.querySelectorAll("th.sortable-col[data-13fcol]").forEach((th) => {
        th.addEventListener("click", () => {
          const col = th.dataset["13fcol"];
          if (sort13fCol === col) {
            sort13fDir = sort13fDir === "desc" ? "asc" : "desc";
          } else {
            sort13fCol = col;
            sort13fDir = col === "forward_pe" ? "asc" : "desc";
          }
          renderActive13F();
        });
      });

      outlet.querySelectorAll("#ms-cohort-tabs .filter-pill").forEach((pill) => {
        pill.addEventListener("click", async () => {
          const cohort = pill.dataset.cohort;
          if (cohort === "active_13f_holdings" && !(state.active13fReport?.holdings?.length >= 3)) {
            showToast("Select a Form 13F-HR filing above first to screen its live holdings");
            return;
          }
          state.screenerCohort = cohort;
          state.disciplineMatchPage = 0;
          outlet
            .querySelectorAll("#ms-cohort-tabs .filter-pill")
            .forEach((p) => p.classList.toggle("active", p === pill));
          renderDisciplines();
          await executeScreener({ cohort });
        });
      });

      outlet.querySelectorAll("#ms-scope-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.disciplineMatchScope = btn.dataset.mscope;
          state.disciplineMatchPage = 0;
          outlet
            .querySelectorAll("#ms-scope-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderDisciplines();
        });
      });

      outlet.querySelectorAll("#ms-limit-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.disciplineMatchLimit = Number(btn.dataset.mlimit) || 15;
          state.disciplineMatchPage = 0;
          outlet
            .querySelectorAll("#ms-limit-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          renderDisciplines();
        });
      });

      $("btn-ms-prev-page").addEventListener("click", () => {
        if ((state.disciplineMatchPage || 0) > 0) {
          state.disciplineMatchPage -= 1;
          renderDisciplines();
        }
      });
      $("btn-ms-next-page").addEventListener("click", () => {
        state.disciplineMatchPage = (state.disciplineMatchPage || 0) + 1;
        renderDisciplines();
      });
      $("btn-ms-rescan").addEventListener("click", async () => {
        $("btn-ms-rescan").disabled = true;
        try {
          await executeScreener({ cohort: state.screenerCohort });
        } finally {
          if ($("btn-ms-rescan")) $("btn-ms-rescan").disabled = false;
        }
      });

      $("btn-pin-institution").addEventListener("click", togglePinActiveInstitution);
      $("btn-load-13f-portfolio").addEventListener("click", async () => {
        const syms = (state.active13fReport?.holdings || [])
          .map((h) => h.symbol)
          .filter((s) => /^[A-Z.\-]{1,6}$/.test(s))
          .slice(0, 8);
        if (syms.length < 2) {
          showToast("Select a Form 13F-HR filing with at least 2 resolved equity symbols first");
          return;
        }
        state.portfolioSymbols = syms;
        state.portfolioReport = null;
        if (state.experienceMode === "investor") {
          await setExperienceMode("advanced", { navigateIfHidden: false });
        }
        showToast(
          `Loaded ${syms.length} live ${state.active13fReport.institution_name} 13F holdings into Portfolio Studio`
        );
        await navigateTo("portfolio");
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "screener" || topic === "screener_loading" || topic === "screener_progress") {
          renderDisciplines();
        }
        if (topic === "institutions") {
          renderInstitutionPills();
          renderActive13F();
        }
        if (topic === "portfolio_disciplines") renderPortfolioVerdicts();
        if (topic === "edge_cache" && $("edge-kv-cache-pill")) {
          $("edge-kv-cache-pill").hidden = !state.lastIntelCacheStatus;
          $("edge-kv-cache-pill").textContent = formatIntelCacheLabel(state.lastIntelCacheStatus);
        }
      });

      if (state.discoveredInstitutions.length === 0) {
        await discoverInstitutions("");
      } else {
        renderInstitutionPills();
        if (state.active13fReport) renderActive13F();
      }
      if (state.selectedDisciplineId && activePageTab === "factors") {
        await ensureFactorsLoaded();
      }
    },

    async onSymbolChange() {
      if (activePageTab === "factors" || factorsLoaded) {
        await executeInvestorDossier();
        renderDisciplines();
      }
      renderActive13F();
    },

    unmount() {
      aiBriefCtrl?.destroy();
      if (unsubStore) unsubStore();
    },
  };
}
