import { mountAiBriefCard } from "../components/aiBriefCard.js";
import { syncPortfolioCountBadges } from "../components/shell.js";
import { buildRouteHref } from "../router.js";
import { togglePinActiveInstitution } from "../services/cloudSync.js";
import { executeScreener } from "../services/engine.js";
import { build13fInterpretation } from "../services/filing13fBrief.js";
import {
  fetchDiscoveredInstitutions,
  fetchInstitution13FReport,
} from "../services/liveIntel.js";
import {
  isMemberFeatureUnlocked,
  renderGoldLockCardHtml,
} from "../services/memberLocks.js";
import { saveJsonStorage, state, subscribeStore } from "../store.js";
import { getLang } from "../utils/i18n.js";
import { renderInstitutionIconHtml, renderTickerIconHtml } from "../utils/entityIcons.js";
import {
  $,
  escapeHtml,
  fmtCompactUsd,
  fmtPct,
  fmtPrice,
  fmtVol,
  normalizeCnbcEquitySymbol,
  safeHttpUrl,
  showToast,
} from "../utils/format.js";

function formatIntelCacheLabel(rawStatus) {
  if (!rawStatus) return "";
  if (String(rawStatus).includes("HIT")) return "INSTANT CACHE";
  return "LIVE FEED";
}

const PRIMARY_CATEGORIES = [
  ["superstar_funds", "Superstar Funds"],
  ["hedge_funds", "Hedge Funds"],
  ["asset_managers", "Asset Managers"],
  ["quant_systematic", "Quant Funds"],
  ["all_recent", "All Recent"],
];

const EXTRA_CATEGORIES = [
  ["pensions_sovereign", "Pensions & Sovereign"],
  ["endowments_foundations", "Endowments"],
  ["banks_insurers", "Banks & Insurance"],
  ["family_offices", "Family Offices"],
  ["venture_crossover", "Venture & Sector"],
  ["amendments_restatements", "13F-HR/A Amendments"],
];

const ALL_CATEGORIES = [...PRIMARY_CATEGORIES, ...EXTRA_CATEGORIES];

function concentrationStyleLabel(top5Pct) {
  if (top5Pct == null || !Number.isFinite(Number(top5Pct))) return "Concentration Profile";
  const v = Number(top5Pct);
  if (v >= 55) return "High Conviction";
  if (v >= 30) return "Focused Book";
  return "Diversified Book";
}

export function createPageController({ navigateTo, setExperienceMode }) {
  let unsubStore = null;
  let activeSearchQuery = "";
  let holdingsFilterQuery = "";
  let aiBriefCtrl = null;
  let lockedUnsub = null;
  let outletRef = null;
  let load13fSeq = 0;
  let activeView = "all"; // "all" | "new_buys" | "added" | "trimmed" | "exits" | "options"
  let sort13fCol = "weight_pct";
  let sort13fDir = "desc";

  function template() {
    const extraSelected = EXTRA_CATEGORIES.some(([id]) => id === state.inst13fCategory);
    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">SMART MONEY / LIVE SEC 13F TRACKER <span class="pill-tag" id="edge-kv-cache-pill" ${
              state.lastIntelCacheStatus ? "" : "hidden"
            }>${escapeHtml(formatIntelCacheLabel(state.lastIntelCacheStatus))}</span></div>
            <h2>Superstar Funds &amp; Institutional 13F Holdings</h2>
            <p>See what Berkshire Hathaway, Duquesne, Pershing Square, Bridgewater, and 8,500+ U.S. funds bought, added, trimmed, or exited in their latest quarterly SEC Form 13F filing (disclosed within 45 days of quarter-end).</p>
          </div>
        </div>

        <div class="surface-card inst-shell-card">
          <div class="inst-toolbar-top">
            <div class="inst-search-group">
              <div class="inst-search-box">
                <svg class="icon-14 muted-icon"><use href="#ic-search"></use></svg>
                <input type="text" id="input-13f-search" class="text-input" placeholder="Search fund, manager, or CIK (e.g. Berkshire, Citadel, Ackman)..." maxlength="80" />
              </div>
              <button type="button" class="btn-tonal compact" id="btn-13f-search">
                <span>Search</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-13f-clear" hidden>
                <span>Reset</span>
              </button>
            </div>

            <div class="inst-cat-row">
              <div class="cmd-filter-bar" id="inst-13f-category-tabs" style="padding:0;border:none;background:transparent;flex-wrap:wrap;overflow:visible;">
                ${PRIMARY_CATEGORIES.map(
                  ([id, label]) =>
                    `<button type="button" class="filter-pill ${
                      state.inst13fCategory === id ? "active" : ""
                    }" data-cat="${id}">${escapeHtml(label)}</button>`
                ).join("")}
              </div>
              <button type="button" class="btn-outline xs" id="btn-13f-more-filters" aria-expanded="${
                extraSelected ? "true" : "false"
              }">
                <svg class="icon-13"><use href="#ic-sliders"></use></svg>
                <span>More Filters</span>
              </button>
            </div>
          </div>

          <div class="inst-more-filters" id="inst-13f-more-drawer" ${extraSelected ? "" : "hidden"}>
            <div class="inst-more-group">
              <span class="field-label" style="margin:0">Additional Filer Types</span>
              <div class="cmd-filter-bar" id="inst-13f-extra-cats" style="padding:0;border:none;background:transparent;flex-wrap:wrap;overflow:visible;">
                ${EXTRA_CATEGORIES.map(
                  ([id, label]) =>
                    `<button type="button" class="filter-pill ${
                      state.inst13fCategory === id ? "active" : ""
                    }" data-cat="${id}">${escapeHtml(label)}</button>`
                ).join("")}
              </div>
            </div>
            <div class="inst-more-controls">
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

          <div class="inst-split-layout">
            <aside class="inst-dir-pane" aria-label="Institutional Funds Directory">
              <div class="inst-dir-header">
                <span class="field-label" id="inst-13f-list-label" style="margin:0">Superstar Funds</span>
                <span class="card-subtitle mono-val" id="inst-13f-page-meta">Loading...</span>
              </div>
              <div class="inst-dir-list" id="inst-13f-pills">
                <div class="empty-cell" style="padding:18px 10px;">Discovering live SEC 13F funds...</div>
              </div>
              <div class="inst-dir-pager" id="inst-13f-pager" hidden>
                <button type="button" class="btn-outline xs" id="btn-13f-prev-page" disabled>&larr; Prev</button>
                <button type="button" class="btn-outline xs" id="btn-13f-next-page">Next &rarr;</button>
              </div>
            </aside>

            <div class="inst-filing-panel" id="inst-13f-detail-panel">
              <div class="inst-filing-header">
                <div style="min-width:0;flex:1;">
                  <div class="inst-meta-badges" id="inst-13f-meta-badges">
                    <span class="pill-tag" id="inst-13f-cat-pill">SEC 13F-HR</span>
                    <span class="pill-tag mono-val" id="inst-13f-period-pill" hidden>—</span>
                    <span class="pill-tag positive" id="inst-13f-held-sym-pill" hidden>—</span>
                  </div>
                  <div class="inst-filing-title-wrap">
                    <span id="inst-13f-hero-icon"></span>
                    <div style="min-width:0;flex:1;">
                      <h3 class="inst-filing-title" id="inst-13f-name">Select a fund on the left to inspect its latest 13F portfolio</h3>
                      <div class="card-subtitle" id="inst-13f-submeta">—</div>
                    </div>
                  </div>
                </div>
                <div class="inst-filing-actions">
                  <button type="button" class="btn-outline compact" id="btn-pin-institution">
                    <svg class="icon-13"><use href="#ic-pin"></use></svg>
                    <span id="pin-inst-label">Pin</span>
                  </button>
                  <a href="https://www.sec.gov/edgar/searchedgar/companysearch" target="_blank" rel="noopener noreferrer" class="btn-outline compact" id="link-sec-filing">
                    <span>SEC Filing</span>
                    <svg class="icon-13"><use href="#ic-external"></use></svg>
                  </a>
                  <button type="button" class="btn-primary compact" id="btn-load-13f-portfolio">
                    <svg class="icon-14"><use href="#ic-pie"></use></svg>
                    <span>Load Top 8 to Portfolio</span>
                  </button>
                </div>
              </div>

              <div class="inst-kpi-grid" id="inst-13f-fingerprint"></div>

              <div id="inst-13f-lag-card" style="padding:10px 16px 0;"></div>

              <div id="inst-ai-brief-slot" style="padding:10px 16px 0;"></div>

              <div class="inst-book-toolbar">
                <div class="seg-control compact" id="inst-13f-view-tabs" style="flex-wrap:wrap;">
                  <button type="button" class="seg-item active" data-13fview="all" id="tab-13f-all">All Holdings</button>
                  <button type="button" class="seg-item" data-13fview="new_buys" id="tab-13f-newbuys">New Buys</button>
                  <button type="button" class="seg-item" data-13fview="added" id="tab-13f-added">Added</button>
                  <button type="button" class="seg-item" data-13fview="trimmed" id="tab-13f-trimmed">Trimmed</button>
                  <button type="button" class="seg-item" data-13fview="exits" id="tab-13f-exits">Sold Out</button>
                  <button type="button" class="seg-item" data-13fview="options" id="tab-13f-options" hidden>Options</button>
                </div>
                <div class="inst-book-tools-right">
                  <input type="search" id="input-13f-holding-filter" class="text-input" placeholder="Filter ticker..." style="width:130px;height:28px;" />
                  <div class="seg-control compact" id="inst-13f-depth-group" title="Number of top holdings loaded">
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
                </div>
              </div>

              <div class="table-scroll">
                <table class="quant-table interactive-rows">
                  <thead id="inst-13f-thead">
                    <tr>
                      <th class="sticky-sym-col">Stock</th>
                      <th class="num-col sortable-col is-sorted" data-13fcol="weight_pct" data-label="Weight">Weight ↓</th>
                      <th class="num-col sortable-col" data-13fcol="reported_value_usd" data-label="Value">Value</th>
                      <th class="num-col sortable-col" data-13fcol="shares" data-label="Shares">Shares</th>
                      <th>Quarter Move</th>
                      <th class="num-col sortable-col" data-13fcol="live_price" data-label="Live Price">Live Price</th>
                      <th class="num-col sortable-col" data-13fcol="forward_pe" data-label="Fwd P/E">Fwd P/E</th>
                      <th class="num-col sortable-col" data-13fcol="roe_pct" data-label="ROE">ROE</th>
                    </tr>
                  </thead>
                  <tbody id="inst-13f-tbody">
                    <tr><td colspan="8" class="empty-cell">Querying live SEC EDGAR 13F-HR archive...</td></tr>
                  </tbody>
                </table>
              </div>

              <div class="inst-edu-note">
                Tip: Click any stock row to open its full chart, financials &amp; valuation dossier. SEC Form 13F covers long U.S. equities and equity options — it excludes short positions, bonds, cash, and foreign-listed shares.
              </div>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function syncCategoryPills(root = document) {
    root.querySelectorAll("#inst-13f-category-tabs .filter-pill, #inst-13f-extra-cats .filter-pill").forEach((p) => {
      p.classList.toggle("active", p.dataset.cat === state.inst13fCategory);
    });
  }

  function syncViewTabs(root = document) {
    root.querySelectorAll("#inst-13f-view-tabs .seg-item").forEach((b) => {
      b.classList.toggle("active", b.dataset["13fview"] === activeView);
    });
  }

  function renderInstitutionList() {
    const listEl = $("inst-13f-pills");
    if (!listEl) return;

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
    const pageNum = (state.inst13fPage || 0) + 1;
    const hasMore = meta ? Boolean(meta.has_more) : merged.length >= 20;
    const showPager = pageNum > 1 || hasMore;

    if ($("inst-13f-page-meta")) {
      $("inst-13f-page-meta").textContent = showPager
        ? `Page ${pageNum} · ${merged.length} funds`
        : `${merged.length} funds`;
    }
    if ($("inst-13f-pager")) $("inst-13f-pager").hidden = !showPager;
    if ($("btn-13f-prev-page")) $("btn-13f-prev-page").disabled = pageNum <= 1;
    if ($("btn-13f-next-page")) $("btn-13f-next-page").disabled = !hasMore;

    if (merged.length === 0) {
      listEl.innerHTML = `<div class="empty-cell" style="padding:18px 10px;">No funds matched that filter. Try another search term or widen the window in More Filters.</div>`;
      return;
    }

    listEl.innerHTML = "";
    for (const item of merged) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `inst-dir-item ${item.cik === state.selectedInstitutionCik ? "active" : ""}`;
      const styleTag = item.category_label || "SEC 13F Filer";
      const dateStr = item.latest_filing_date || `CIK ${item.cik}`;
      btn.title = `${item.name} (CIK ${item.cik})`;
      btn.innerHTML = `
        <div class="inst-dir-item-inner">
          ${renderInstitutionIconHtml(item, { size: 28 })}
          <div class="inst-dir-body">
            <div class="inst-dir-name-row">
              ${item.isPinned ? `<svg class="icon-12" style="flex-shrink:0;color:var(--accent-primary)"><use href="#ic-pin"></use></svg>` : ""}
              <span class="inst-dir-name">${escapeHtml(item.name)}</span>
            </div>
            <div class="inst-dir-sub">
              <span>${escapeHtml(styleTag)}</span>
              <span class="mono-val">${escapeHtml(dateStr)}</span>
            </div>
          </div>
        </div>
      `;
      btn.addEventListener("click", () => load13F(item.cik));
      listEl.appendChild(btn);
    }
  }

  async function load13F(cik) {
    if (!cik) return;
    const mySeq = ++load13fSeq;
    state.selectedInstitutionCik = cik;
    renderInstitutionList();
    const tbody = $("inst-13f-tbody");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">Loading latest &amp; prior quarter SEC Form 13F-HR holdings...</td></tr>`;
    }
    try {
      const report = await fetchInstitution13FReport(cik, state.inst13fLimit);
      if (mySeq !== load13fSeq) return;
      state.active13fReport = report;
      activeView = "all";
      holdingsFilterQuery = "";
      if ($("input-13f-holding-filter")) $("input-13f-holding-filter").value = "";
      syncViewTabs();
      renderActive13F();
      if (state.screenerCohort === "active_13f_holdings") {
        executeScreener({ cohort: "active_13f_holdings" });
      }
    } catch (err) {
      if (mySeq !== load13fSeq) return;
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">SEC 13F load error: ${escapeHtml(
          err.message || err
        )}</td></tr>`;
      }
    }
  }

  async function discoverInstitutions(query = activeSearchQuery) {
    activeSearchQuery = query;
    if ($("btn-13f-clear")) $("btn-13f-clear").hidden = !query;
    const listEl = $("inst-13f-pills");
    if (listEl) {
      listEl.innerHTML = `<div class="empty-cell" style="padding:18px 10px;">Loading SEC EDGAR 13F funds${
        query ? ` for "${escapeHtml(query)}"` : ""
      }...</div>`;
    }
    try {
      state.discoveredInstitutions = await fetchDiscoveredInstitutions(query, {
        category: state.inst13fCategory,
        page: state.inst13fPage,
        days: state.inst13fDays,
      });
      if ($("inst-13f-list-label")) {
        const catName =
          ALL_CATEGORIES.find((c) => c[0] === state.inst13fCategory)?.[1] || "All Recent";
        $("inst-13f-list-label").textContent = query ? `Search: "${query}"` : catName;
      }
      renderInstitutionList();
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
      if (listEl) {
        listEl.innerHTML = `<div class="empty-cell" style="padding:18px 10px;">SEC EDGAR search error: ${escapeHtml(
          err.message || err
        )}</div>`;
      }
    }
  }

  function formatMoveBadge(h) {
    const act = h.qoq_action || "REPORTED";
    const delta = h.qoq_shares_change_pct;
    if (act === "NEW_BUY") {
      return `<span class="badge badge-pass">New Buy</span>`;
    }
    if (act === "ADDED") {
      const pct = delta != null ? `+${Math.abs(delta).toFixed(1)}% ` : "";
      return `<span class="badge badge-pass">${pct}Added</span>`;
    }
    if (act === "TRIMMED") {
      const pct = delta != null ? `${delta.toFixed(1)}% ` : "";
      return `<span class="badge badge-warn">${pct}Trimmed</span>`;
    }
    if (act === "HELD") {
      return `<span class="badge">Unchanged</span>`;
    }
    return `<span class="mono-val" style="color:var(--text-muted);font-size:11px">Reported</span>`;
  }

  function syncInstAuditLockUi() {
    const unlocked = isMemberFeatureUnlocked(state.user, state.entitlement);
    const aiSlot = $("inst-ai-brief-slot");
    if (!aiSlot) return;
    if (!unlocked) {
      aiBriefCtrl?.destroy();
      aiBriefCtrl = null;
      aiSlot.innerHTML = renderGoldLockCardHtml("institutional_audit_full", {
        lang: getLang(),
        ctaHref: buildRouteHref("membership"),
        compact: true,
      });
      return;
    }
    if (!aiBriefCtrl) {
      aiSlot.innerHTML = "";
      aiBriefCtrl = mountAiBriefCard(aiSlot, {
        scope: "institutions",
        title: "Institutional 13F Conviction & Quarterly Shifts Brief",
        subtitle:
          "Summarizes top-5 conviction, new buys vs. exits, options exposure, and weighted valuation & ROE profile",
        getRawData: () => state.active13fReport,
        followUpChips: [
          "Top-5 Concentration & Risk",
          "New Buys vs. Exited Positions",
          "Valuation & Quality Tilt (P/E, ROE & Beta)",
        ],
      });
    }
  }

  function render13fLagAndBriefCard(rep) {
    const slot = $("inst-13f-lag-card");
    if (!slot || !rep) return;
    const lang = getLang();
    const isZh = lang === "zh";
    const unlocked = isMemberFeatureUnlocked(state.user, state.entitlement);
    const interp = build13fInterpretation(rep, { lang: isZh ? "zh" : "en" });
    const bandCls =
      interp.lag.band === "fresh"
        ? "badge-pass"
        : interp.lag.band === "aging"
        ? "badge-warn"
        : interp.lag.band === "stale"
        ? "badge-fail"
        : "";
    const titleText = unlocked
      ? isZh
        ? "SEC 13F 45 天滞后窗口与中文结构化解读"
        : "SEC 13F 45-Day Reporting Lag & Structured Brief"
      : isZh
      ? "SEC 13F 45 天披露滞后窗口说明"
      : "SEC 13F 45-Day Reporting Lag Window";
    const copyLabel = isZh ? "复制 13F 解读" : "Copy 13F Brief";
    slot.innerHTML = `
      <div class="surface-card" style="padding:12px 14px;border:1px solid var(--border-subtle);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:13px;">${escapeHtml(titleText)}</strong>
            <span class="badge ${bandCls}">${escapeHtml(interp.lag.badgeText)}</span>
          </div>
          ${
            unlocked
              ? `<button type="button" class="btn-outline xs" id="btn-copy-13f-brief">${escapeHtml(copyLabel)}</button>`
              : ""
          }
        </div>
        ${
          unlocked
            ? `<ul style="margin:0 0 8px 18px;padding:0;display:grid;gap:4px;font-size:12.5px;line-height:1.5;color:var(--text-secondary);">
                <li>${escapeHtml(interp.conviction.text)}</li>
                <li>${escapeHtml(interp.moves.text)}</li>
                <li>${escapeHtml(interp.factors.text)}</li>
              </ul>`
            : ""
        }
        <div style="font-size:11.5px;line-height:1.45;color:var(--text-muted);">${escapeHtml(interp.lag.explainerText)}</div>
      </div>
    `;
    if (unlocked) {
      $("btn-copy-13f-brief")?.addEventListener("click", async () => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(interp.markdownBrief);
            showToast(isZh ? "已复制 13F 中文解读到剪贴板" : "Copied 13F brief to clipboard", { tone: "success" });
          } else {
            showToast(isZh ? "当前浏览器不支持剪贴板写入" : "Clipboard unavailable in this browser", { tone: "warn" });
          }
        } catch (_) {
          showToast(isZh ? "复制失败，请检查剪贴板权限" : "Copy failed — check clipboard permissions", { tone: "warn" });
        }
      });
    }
    syncInstAuditLockUi();
  }

  function renderActive13F() {
    const rep = state.active13fReport;
    if (!rep || !$("inst-13f-name")) return;
    render13fLagAndBriefCard(rep);

    const holdings = rep.holdings || [];
    const conc = rep.concentration_metrics || {};
    const fp = rep.empirical_factor_profile || {};
    const optCnt = (rep.call_option_positions_count || 0) + (rep.put_option_positions_count || 0);
    const newCnt =
      rep.new_buys_count ??
      (rep.top_new_buys?.length || holdings.filter((h) => h.qoq_action === "NEW_BUY").length);
    const addedCnt = holdings.filter((h) => h.qoq_action === "ADDED").length;
    const trimmedCnt = holdings.filter((h) => h.qoq_action === "TRIMMED").length;
    const exitCnt = rep.exited_positions_count ?? (rep.exited_positions?.length || 0);

    if ($("inst-13f-hero-icon")) {
      $("inst-13f-hero-icon").innerHTML = renderInstitutionIconHtml(rep, { size: 38 });
    }
    $("inst-13f-name").textContent = rep.institution_name;

    if ($("inst-13f-cat-pill")) {
      $("inst-13f-cat-pill").textContent = rep.institution_category || `Form ${rep.form_type || "13F-HR"}`;
    }
    if ($("inst-13f-period-pill")) {
      $("inst-13f-period-pill").hidden = false;
      $("inst-13f-period-pill").textContent = `${rep.report_period || "Latest Quarter"} · Filed ${rep.filing_date || "Recent"}`;
    }

    const activeSymNorm = normalizeCnbcEquitySymbol(state.symbol);
    const heldMatch = holdings.find(
      (h) => normalizeCnbcEquitySymbol(h.symbol) === activeSymNorm || h.symbol === state.symbol
    );
    if ($("inst-13f-held-sym-pill")) {
      if (heldMatch && state.symbol) {
        $("inst-13f-held-sym-pill").hidden = false;
        $("inst-13f-held-sym-pill").textContent = `Holds ${state.symbol} (${Number(heldMatch.weight_pct || 0).toFixed(1)}%)`;
      } else {
        $("inst-13f-held-sym-pill").hidden = true;
      }
    }

    const priorNote = rep.prior_report_period ? `Compared vs ${rep.prior_report_period}` : "Latest SEC Form 13F-HR";
    $("inst-13f-submeta").textContent = `${priorNote} · ${rep.total_positions_count || holdings.length} U.S. equity positions · CIK ${rep.cik}`;

    if ($("link-sec-filing")) $("link-sec-filing").href = safeHttpUrl(rep.sec_filing_url);
    if ($("pin-inst-label")) {
      const isPinned = state.trackedInstitutions.some((x) => x.cik === rep.cik);
      $("pin-inst-label").textContent = isPinned ? "Pinned" : "Pin";
      $("btn-pin-institution")?.classList.toggle("btn-tonal", isPinned);
      $("btn-pin-institution")?.classList.toggle("btn-outline", !isPinned);
      $("btn-pin-institution")?.classList.toggle("is-added", isPinned);
    }

    const qoqDeltaStr =
      rep.qoq_aum_change_pct != null
        ? `${rep.qoq_aum_change_pct >= 0 ? "+" : ""}${rep.qoq_aum_change_pct.toFixed(1)}% vs prior quarter`
        : "Single-quarter snapshot";
    const qoqDeltaCls =
      rep.qoq_aum_change_pct == null ? "" : rep.qoq_aum_change_pct >= 0 ? "positive" : "negative";
    const top5Pct = conc.top5_weight_pct;
    const styleLbl = concentrationStyleLabel(top5Pct);
    const peStr = fp.weighted_forward_pe != null ? `${fp.weighted_forward_pe.toFixed(1)}x` : "—";
    const roeStr = fp.weighted_roe_pct != null ? `${fp.weighted_roe_pct.toFixed(1)}%` : "—";
    const betaStr = fp.weighted_beta != null ? `Beta ${fp.weighted_beta.toFixed(2)}` : "Weighted averages";

    $("inst-13f-fingerprint").innerHTML = `
      <div class="fp-stat">
        <span>Reported Equity Value</span>
        <strong>${fmtCompactUsd(rep.total_reported_value_usd)}</strong>
        <small class="${qoqDeltaCls}">${escapeHtml(qoqDeltaStr)}</small>
      </div>
      <div class="fp-stat">
        <span>Top 5 Concentration</span>
        <strong>${top5Pct != null ? `${top5Pct.toFixed(1)}%` : "—"}</strong>
        <small>${escapeHtml(styleLbl)}</small>
      </div>
      <div class="fp-stat">
        <span>Quarterly Moves</span>
        <strong>+${newCnt} New · -${exitCnt} Exited</strong>
        <small>${addedCnt} Added · ${trimmedCnt} Trimmed</small>
      </div>
      <div class="fp-stat">
        <span>Weighted Fwd P/E &amp; ROE</span>
        <strong>${peStr} · ${roeStr}</strong>
        <small>${escapeHtml(betaStr)}</small>
      </div>
    `;

    if ($("tab-13f-all")) $("tab-13f-all").textContent = `All Holdings (${holdings.length})`;
    if ($("tab-13f-newbuys")) $("tab-13f-newbuys").textContent = `New Buys (+${newCnt})`;
    if ($("tab-13f-added")) $("tab-13f-added").textContent = `Added (${addedCnt})`;
    if ($("tab-13f-trimmed")) $("tab-13f-trimmed").textContent = `Trimmed (${trimmedCnt})`;
    if ($("tab-13f-exits")) $("tab-13f-exits").textContent = `Sold Out (-${exitCnt})`;
    if ($("tab-13f-options")) {
      $("tab-13f-options").hidden = optCnt === 0;
      $("tab-13f-options").textContent = `Options (${optCnt})`;
      if (optCnt === 0 && activeView === "options") {
        activeView = "all";
        syncViewTabs();
      }
    }

    document.querySelectorAll("th.sortable-col[data-13fcol]").forEach((th) => {
      const col = th.dataset["13fcol"];
      const lbl = th.dataset.label || th.textContent;
      const isCur = col === sort13fCol;
      th.classList.toggle("is-sorted", isCur);
      th.textContent = isCur ? `${lbl} ${sort13fDir === "asc" ? "↑" : "↓"}` : lbl;
    });

    const tbody = $("inst-13f-tbody");
    const q = holdingsFilterQuery.trim().toLowerCase();
    const matchesQuery = (item) => {
      if (!q) return true;
      const sym = String(item.symbol || "").toLowerCase();
      const nm = String(item.name || item.issuer_name || "").toLowerCase();
      return sym.includes(q) || nm.includes(q);
    };

    if (activeView === "exits") {
      const exits = [...(rep.exited_positions || [])]
        .filter(matchesQuery)
        .sort((a, b) => {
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
        tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">${
          q
            ? "No exited positions matched your ticker filter."
            : "No full exits detected versus the prior quarter."
        }</td></tr>`;
      } else {
        const maxExitWt = Math.max(1, ...exits.map((e) => Number(e.prior_weight_pct ?? e.weight_pct ?? 0)));
        tbody.innerHTML = "";
        for (const ex of exits) {
          const sym = ex.symbol || ex.issuer_name || "—";
          const tradeable = /^[A-Z.\-]{1,6}$/.test(sym);
          const wt = Number(ex.prior_weight_pct ?? ex.weight_pct ?? 0);
          const sh = Number(ex.prior_shares ?? ex.shares ?? 0);
          const barPct = Math.min(100, (wt / maxExitWt) * 100);
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td class="sticky-sym-col">
              <div class="entity-cell">
                ${renderTickerIconHtml(sym, { size: 24 })}
                <div class="entity-cell-text">
                  <div class="mono-val" style="font-weight:700">${escapeHtml(sym)}</div>
                  <div class="inst-row-company">${escapeHtml(ex.name || ex.issuer_name || "—")}</div>
                </div>
              </div>
            </td>
            <td class="num-col">
              <div class="inst-weight-cell">
                <span class="mono-val negative">${wt.toFixed(2)}%</span>
                <div class="inst-weight-track"><div class="inst-weight-fill warn" style="width:${barPct.toFixed(1)}%"></div></div>
              </div>
            </td>
            <td class="num-col">${fmtCompactUsd(ex.prior_value_usd ?? ex.reported_value_usd ?? 0)}</td>
            <td class="num-col mono-val" title="${sh.toLocaleString("en-US")} prior shares">${fmtVol(sh)}</td>
            <td><span class="badge badge-fail">Sold Out</span></td>
            <td class="num-col" style="color:var(--text-muted)">—</td>
            <td class="num-col" style="color:var(--text-muted)">—</td>
            <td class="num-col" style="color:var(--text-muted)">—</td>
          `;
          if (tradeable) tr.addEventListener("click", () => navigateTo("investor", { symbol: sym }));
          tbody.appendChild(tr);
        }
      }
      aiBriefCtrl?.refresh();
      return;
    }

    if (activeView === "options") {
      const opts = [...(rep.options_overlay || [])]
        .filter(matchesQuery)
        .sort((a, b) => {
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
        tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No 13F Put or Call options matched your filter.</td></tr>`;
      } else {
        const maxOptWt = Math.max(1, ...opts.map((o) => Number(o.pct_of_equity_aum ?? o.weight_pct ?? 0)));
        tbody.innerHTML = "";
        for (const op of opts) {
          const isCall = String(op.option_type || op.put_call || "").toUpperCase().startsWith("C");
          const sym = op.symbol || op.issuer_name || "—";
          const tradeable = /^[A-Z.\-]{1,6}$/.test(sym);
          const pctVal = Number(op.pct_of_equity_aum ?? op.weight_pct ?? 0);
          const shrsVal = Number(op.shares_or_contracts ?? op.shares ?? 0);
          const barPct = Math.min(100, (pctVal / maxOptWt) * 100);
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td class="sticky-sym-col">
              <div class="entity-cell">
                ${renderTickerIconHtml(sym, { size: 24 })}
                <div class="entity-cell-text">
                  <div class="mono-val" style="font-weight:700">${escapeHtml(sym)}</div>
                  <div class="inst-row-company">${escapeHtml(op.name || op.issuer_name || "—")}</div>
                </div>
              </div>
            </td>
            <td class="num-col">
              <div class="inst-weight-cell">
                <span class="mono-val">${pctVal.toFixed(2)}%</span>
                <div class="inst-weight-track"><div class="inst-weight-fill" style="width:${barPct.toFixed(1)}%"></div></div>
              </div>
            </td>
            <td class="num-col">${fmtCompactUsd(op.reported_value_usd)}</td>
            <td class="num-col mono-val" title="${shrsVal.toLocaleString("en-US")} underlying shares">${fmtVol(shrsVal)}</td>
            <td><span class="badge ${isCall ? "badge-pass" : "badge-warn"}">${isCall ? "Call Option" : "Put Option"}</span></td>
            <td class="num-col" style="color:var(--text-muted)">—</td>
            <td class="num-col" style="color:var(--text-muted)">—</td>
            <td class="num-col" style="color:var(--text-muted)">—</td>
          `;
          if (tradeable) tr.addEventListener("click", () => navigateTo("investor", { symbol: sym }));
          tbody.appendChild(tr);
        }
      }
      aiBriefCtrl?.refresh();
      return;
    }

    let sourceRows = holdings;
    if (activeView === "new_buys") {
      sourceRows = rep.top_new_buys?.length
        ? rep.top_new_buys
        : holdings.filter((h) => h.qoq_action === "NEW_BUY");
    } else if (activeView === "added") {
      sourceRows = holdings.filter((h) => h.qoq_action === "ADDED");
    } else if (activeView === "trimmed") {
      sourceRows = holdings.filter((h) => h.qoq_action === "TRIMMED");
    }

    const filteredRows = sourceRows.filter(matchesQuery);
    const sortedRows = [...filteredRows].sort((a, b) => {
      const va = a[sort13fCol];
      const vb = b[sort13fCol];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return sort13fDir === "asc" ? Number(va) - Number(vb) : Number(vb) - Number(va);
    });

    if (!sortedRows.length) {
      const emptyMsg = q
        ? "No holdings in this view matched your ticker filter."
        : activeView === "new_buys"
        ? "No new equity buys detected in this quarterly filing."
        : activeView === "added"
        ? "No added positions detected in this quarterly filing."
        : activeView === "trimmed"
        ? "No trimmed positions detected in this quarterly filing."
        : "No equity holdings available for this filing.";
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">${emptyMsg}</td></tr>`;
      aiBriefCtrl?.refresh();
      return;
    }

    const maxWeight = Math.max(1, ...sortedRows.map((h) => Number(h.weight_pct || 0)));
    tbody.innerHTML = "";
    for (const h of sortedRows) {
      const chgCls = (h.day_change_pct || 0) >= 0 ? "positive" : "negative";
      const sym = h.symbol || h.issuer_name || "—";
      const tradeable = /^[A-Z.\-]{1,6}$/.test(sym);
      const wt = Number(h.weight_pct || 0);
      const sh = Number(h.shares || 0);
      const barPct = Math.min(100, (wt / maxWeight) * 100);
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="sticky-sym-col">
          <div class="entity-cell">
            ${renderTickerIconHtml(sym, { size: 24 })}
            <div class="entity-cell-text">
              <div class="mono-val" style="font-weight:700">${escapeHtml(sym)}</div>
              <div class="inst-row-company">${escapeHtml(h.name || h.issuer_name || "—")}</div>
            </div>
          </div>
        </td>
        <td class="num-col">
          <div class="inst-weight-cell">
            <span class="mono-val" style="font-weight:600">${wt.toFixed(2)}%</span>
            <div class="inst-weight-track"><div class="inst-weight-fill" style="width:${barPct.toFixed(1)}%"></div></div>
          </div>
        </td>
        <td class="num-col">${fmtCompactUsd(h.reported_value_usd)}</td>
        <td class="num-col mono-val" title="${sh.toLocaleString("en-US")} shares">${fmtVol(sh)}</td>
        <td>${formatMoveBadge(h)}</td>
        <td class="num-col">
          <div>${h.live_price != null ? fmtPrice(h.live_price) : "—"}</div>
          <div class="mono-val ${chgCls}" style="font-size:10.5px">${h.day_change_pct != null ? fmtPct(h.day_change_pct) : ""}</div>
        </td>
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

  async function mountFull(outlet) {
      outlet.innerHTML = template();
      syncInstAuditLockUi();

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

      $("btn-13f-more-filters")?.addEventListener("click", () => {
        const drawer = $("inst-13f-more-drawer");
        if (!drawer) return;
        const willOpen = drawer.hidden;
        drawer.hidden = !willOpen;
        $("btn-13f-more-filters").setAttribute("aria-expanded", String(willOpen));
      });

      outlet
        .querySelectorAll("#inst-13f-category-tabs .filter-pill, #inst-13f-extra-cats .filter-pill")
        .forEach((pill) => {
          pill.addEventListener("click", () => {
            state.inst13fCategory = pill.dataset.cat;
            state.inst13fPage = 0;
            syncCategoryPills(outlet);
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
          renderInstitutionList();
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

      outlet.querySelectorAll("#inst-13f-view-tabs .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeView = btn.dataset["13fview"] || "all";
          syncViewTabs(outlet);
          renderActive13F();
        });
      });

      $("input-13f-holding-filter")?.addEventListener("input", (e) => {
        holdingsFilterQuery = e.target.value || "";
        renderActive13F();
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

      $("btn-pin-institution").addEventListener("click", async () => {
        if (!state.active13fReport) {
          showToast("Select a Form 13F fund first", { tone: "warn" });
          return;
        }
        const pinBtn = $("btn-pin-institution");
        if (pinBtn) pinBtn.disabled = true;
        try {
          await togglePinActiveInstitution();
        } finally {
          if (pinBtn) pinBtn.disabled = false;
        }
      });
      $("btn-load-13f-portfolio").addEventListener("click", async () => {
        const syms = (state.active13fReport?.holdings || [])
          .map((h) => h.symbol)
          .filter((s) => /^[A-Z.\-]{1,6}$/.test(s))
          .slice(0, 8);
        if (syms.length < 2) {
          showToast("Select a Form 13F-HR filing with at least 2 resolved equity symbols first", { tone: "warn" });
          return;
        }
        state.portfolioSymbols = syms;
        state.portfolioReport = null;
        state.portfolioDisciplineVerdicts = null;
        state.portfolioActiveSubtab = "optimizer";
        saveJsonStorage("oxide_portfolio_symbols_v1", syms);
        syncPortfolioCountBadges(true);
        if (state.experienceMode === "investor") {
          await setExperienceMode("advanced", { navigateIfHidden: false });
        }
        showToast(
          `Loaded ${syms.length} live ${state.active13fReport.institution_name} 13F holdings into Portfolio Studio`,
          { tone: "success" }
        );
        await navigateTo("portfolio");
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "institutions") {
          renderInstitutionList();
          renderActive13F();
        }
        if (topic === "lang" || topic === "auth" || topic === "entitlement") {
          if (!isMemberFeatureUnlocked(state.user, state.entitlement) && outletRef) {
            mountPage(outletRef);
            return;
          }
          syncInstAuditLockUi();
          renderActive13F();
        }
        if (topic === "edge_cache" && $("edge-kv-cache-pill")) {
          $("edge-kv-cache-pill").hidden = !state.lastIntelCacheStatus;
          $("edge-kv-cache-pill").textContent = formatIntelCacheLabel(state.lastIntelCacheStatus);
        }
      });

      if (state.discoveredInstitutions.length === 0) {
        await discoverInstitutions("");
      } else {
        renderInstitutionList();
        if (state.active13fReport) renderActive13F();
      }
  }

  function teardown() {
    aiBriefCtrl?.destroy();
    aiBriefCtrl = null;
    if (unsubStore) unsubStore();
    unsubStore = null;
    if (lockedUnsub) lockedUnsub();
    lockedUnsub = null;
  }

  function renderLocked(outlet) {
    const isZh = getLang() === "zh";
    outlet.innerHTML = `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">${isZh ? "机构持仓 / SEC 13F" : "SMART MONEY / SEC 13F"}</div>
            <h2>${isZh ? "机构 13F 持仓" : "Institutional 13F Holdings"}</h2>
            <p>${isZh
              ? "看大基金上个季度买了什么、加了什么、减了什么、退出了什么。这个页面是会员功能，访客不能使用。"
              : "See what large funds bought, added, trimmed, or exited last quarter. This page is for members; visitors cannot use it."}</p>
          </div>
        </div>
        ${renderGoldLockCardHtml("institutions_13f", {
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
      if (!isMemberFeatureUnlocked(state.user, state.entitlement)) return;
      renderActive13F();
    },

    unmount() {
      teardown();
    },
  };
}
