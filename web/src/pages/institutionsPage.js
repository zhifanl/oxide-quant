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
  showToast,
} from "../utils/format.js";

function getLiveDisciplineScreenerMatches(disciplineId) {
  const rows = state.screenerReport?.rows || [];
  if (rows.length === 0) return [];
  const copy = [...rows];
  if (disciplineId === "low_vol_diversification") {
    return copy
      .filter((r) => r.universe !== "Crypto Spot")
      .sort((a, b) => a.annualized_volatility_pct - b.annualized_volatility_pct)
      .slice(0, 6);
  }
  if (disciplineId === "macro_trend_acceleration") {
    return copy.sort((a, b) => b.return_60d_pct - a.return_60d_pct).slice(0, 6);
  }
  if (disciplineId === "roc_inflection") {
    return copy
      .sort(
        (a, b) =>
          b.return_20d_pct - a.return_20d_pct + (b.is_squeeze ? 8 : 0) - (a.is_squeeze ? 8 : 0)
      )
      .slice(0, 6);
  }
  if (disciplineId === "garp_valuation") {
    return copy
      .filter((r) => r.rsi_14 < 73 && r.universe !== "Crypto Spot")
      .sort((a, b) => b.composite_alpha_score - a.composite_alpha_score)
      .slice(0, 6);
  }
  return copy
    .filter((r) => r.universe !== "Crypto Spot")
    .sort(
      (a, b) =>
        b.composite_alpha_score -
        b.annualized_volatility_pct * 0.25 -
        (a.composite_alpha_score - a.annualized_volatility_pct * 0.25)
    )
    .slice(0, 6);
}

export function createPageController({ navigateTo, setExperienceMode }) {
  let unsubStore = null;

  function template() {
    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">INVESTOR HUB / LIVE SEC EDGAR FORM 13F-HR &amp; QUANTITATIVE FACTOR DISCIPLINES</div>
            <h2>Live Institutional SEC 13F Filings &amp; Factor Disciplines</h2>
            <p>Zero hardcoded picks or static model portfolios: query <strong>any institutional investment manager, hedge fund, or CIK live on U.S. SEC EDGAR</strong> to parse its latest <strong>Form 13F-HR XML holdings</strong> and empirical factor fingerprint—or evaluate <strong id="masters-active-sym">${escapeHtml(state.symbol || "—")}</strong> across 6 pure mathematical factor disciplines.</p>
          </div>
          <div class="hero-actions">
            <button type="button" class="btn-outline" id="btn-masters-pick-sym">
              <svg class="icon-14"><use href="#ic-search"></use></svg>
              <span>Change Active Ticker</span>
            </button>
            <button type="button" class="btn-primary" id="btn-masters-audit-portfolio">
              <svg class="icon-15"><use href="#ic-pie"></use></svg>
              <span>Audit My Portfolio Basket</span>
            </button>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <div class="route-breadcrumb">U.S. SEC EDGAR LIVE 13F-HR XML FEED <span class="pill-tag" id="edge-kv-cache-pill" ${state.lastIntelCacheStatus ? "" : "hidden"}>${escapeHtml(state.lastIntelCacheStatus ? `CLOUDFLARE ${state.lastIntelCacheStatus}` : "")}</span></div>
              <h2 class="card-title">Live Institutional 13F Discovery &amp; Holdings Parser</h2>
              <span class="card-subtitle">Searches live SEC EDGAR 13F-HR filers, parses raw informationTable XML, resolves live symbols, and computes empirical portfolio factors</span>
            </div>
            <div class="sec-13f-search-bar">
              <input type="text" id="input-13f-search" class="text-input" placeholder="Search any SEC 13F institution or 10-digit CIK..." maxlength="80" />
              <button type="button" class="btn-tonal compact" id="btn-13f-search">
                <svg class="icon-14"><use href="#ic-search"></use></svg>
                <span>Search SEC EDGAR</span>
              </button>
            </div>
          </div>

          <div class="inst-pill-section">
            <div class="field-label" id="inst-13f-list-label">RECENT LIVE SEC 13F-HR FILERS &amp; PINNED INSTITUTIONS</div>
            <div class="inst-pill-list" id="inst-13f-pills">
              <span class="card-subtitle">Discovering live SEC EDGAR Form 13F-HR filers...</span>
            </div>
          </div>

          <div class="inst-filing-panel" id="inst-13f-detail-panel">
            <div class="inst-filing-header">
              <div>
                <div class="route-breadcrumb" id="inst-13f-meta-kicker">LIVE SEC EDGAR FILING</div>
                <h3 class="inst-filing-title" id="inst-13f-name">Select or search an institution above to parse its live Form 13F-HR XML</h3>
                <div class="card-subtitle" id="inst-13f-submeta">—</div>
              </div>
              <div class="inst-filing-actions">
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
                  <span>Load Top 13F Holdings into Portfolio</span>
                </button>
              </div>
            </div>

            <div class="inst-fingerprint-grid" id="inst-13f-fingerprint"></div>

            <div class="table-scroll">
              <table class="quant-table interactive-rows">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Reported Issuer / Live Security</th>
                    <th>CUSIP</th>
                    <th class="num-col">13F Weight</th>
                    <th class="num-col">Reported Value</th>
                    <th class="num-col">Shares</th>
                    <th class="num-col">Live Price</th>
                    <th class="num-col">1D %</th>
                    <th class="num-col">Fwd P/E</th>
                    <th class="num-col">ROE %</th>
                  </tr>
                </thead>
                <tbody id="inst-13f-tbody">
                  <tr><td colspan="10" class="empty-cell">Querying live SEC EDGAR 13F-HR archive...</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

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
                <span class="card-subtitle">Computed dynamically from live market feeds (zero hardcoded picks) — click any row to inspect</span>
              </div>
              <button type="button" class="btn-primary compact" id="btn-ms-load-portfolio">
                <svg class="icon-14"><use href="#ic-pie"></use></svg>
                <span>Load Live Matches into Portfolio</span>
              </button>
            </div>
            <div class="table-scroll">
              <table class="quant-table interactive-rows">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Live Security</th>
                    <th class="num-col">Live Price</th>
                    <th class="num-col">60D %</th>
                    <th>Live Factor Signal</th>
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
              <h2 class="card-title">6-Discipline Factor Audit of Your Active Portfolio Basket (<span id="masters-basket-label">${escapeHtml(state.portfolioSymbols.join(", "))}</span>)</h2>
              <span class="card-subtitle">Evaluates multi-asset volatility, realized Sharpe, cash-flow quality, and cross-asset covariance diversification</span>
            </div>
            <button type="button" class="btn-tonal compact" id="btn-masters-open-studio">Customize Basket</button>
          </div>
          <div class="portfolio-council-grid" id="masters-portfolio-verdicts"></div>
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
    for (const disc of state.discoveredInstitutions) {
      if (!seen.has(disc.cik)) {
        seen.add(disc.cik);
        merged.push({ ...disc, isPinned: false });
      }
    }
    if (merged.length === 0) {
      pillsEl.innerHTML = `<span class="card-subtitle">No SEC Form 13F-HR filers matched that query. Try another institution name or 10-digit SEC CIK.</span>`;
      return;
    }
    pillsEl.innerHTML = "";
    for (const item of merged.slice(0, 14)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `inst-13f-pill ${item.cik === state.selectedInstitutionCik ? "active" : ""}`;
      btn.innerHTML = `
        ${item.isPinned ? `<svg class="icon-13"><use href="#ic-pin"></use></svg>` : ""}
        <span>${escapeHtml(item.name)}</span>
        <small>${escapeHtml(item.latest_filing_date || `CIK ${item.cik}`)}</small>
      `;
      btn.addEventListener("click", () => load13F(item.cik));
      pillsEl.appendChild(btn);
    }
  }

  async function load13F(cik) {
    if (!cik) return;
    state.selectedInstitutionCik = cik;
    renderInstitutionPills();
    const tbody = $("inst-13f-tbody");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">Downloading &amp; aggregating latest SEC EDGAR Form 13F-HR XML for CIK ${escapeHtml(cik)}...</td></tr>`;
    }
    try {
      state.active13fReport = await fetchInstitution13FReport(cik);
      renderActive13F();
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">SEC 13F load error: ${escapeHtml(err.message || err)}</td></tr>`;
      }
    }
  }

  async function discoverInstitutions(query = "") {
    const pillsEl = $("inst-13f-pills");
    if (pillsEl && query) {
      pillsEl.innerHTML = `<span class="card-subtitle">Searching live SEC EDGAR 13F-HR filings for "${escapeHtml(query)}"...</span>`;
    }
    try {
      state.discoveredInstitutions = await fetchDiscoveredInstitutions(query);
      if ($("inst-13f-list-label")) {
        $("inst-13f-list-label").textContent = query
          ? `LIVE SEC EDGAR 13F SEARCH RESULTS FOR "${query.toUpperCase()}"`
          : "RECENT LIVE SEC 13F-HR FILERS & PINNED INSTITUTIONS";
      }
      renderInstitutionPills();
      if (state.discoveredInstitutions.length > 0) {
        const firstCik = query
          ? state.discoveredInstitutions[0].cik
          : state.selectedInstitutionCik ||
            state.trackedInstitutions[0]?.cik ||
            state.discoveredInstitutions[0].cik;
        if (!state.active13fReport || state.active13fReport.cik !== firstCik) {
          await load13F(firstCik);
        } else {
          renderActive13F();
        }
      }
    } catch (err) {
      if (pillsEl) {
        pillsEl.innerHTML = `<span class="card-subtitle">SEC EDGAR search error: ${escapeHtml(err.message || err)}</span>`;
      }
    }
  }

  function renderActive13F() {
    const rep = state.active13fReport;
    if (!rep || !$("inst-13f-name")) return;
    $("inst-13f-meta-kicker").textContent = `SEC CIK ${rep.cik} · FORM ${rep.form_type} · ACCESSION ${rep.accession_number}`;
    $("inst-13f-name").textContent = rep.institution_name;
    $("inst-13f-submeta").textContent = `Filing Date: ${rep.filing_date} · Report Period: ${rep.report_period || "Latest Quarter"} · Total 13F Equity Value: ${fmtCompactUsd(rep.total_reported_value_usd)} across ${rep.total_positions_count} reported positions`;
    if ($("link-sec-filing") && rep.sec_filing_url) $("link-sec-filing").href = rep.sec_filing_url;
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

    $("inst-13f-fingerprint").innerHTML = `
      <div class="fp-stat"><span>13F Reported Value</span><strong>${fmtCompactUsd(rep.total_reported_value_usd)}</strong></div>
      <div class="fp-stat"><span>Weighted ROE</span><strong>${fp.weighted_roe_pct != null ? `${fp.weighted_roe_pct.toFixed(1)}%` : "—"}</strong></div>
      <div class="fp-stat"><span>Weighted Fwd P/E</span><strong>${fp.weighted_forward_pe != null ? `${fp.weighted_forward_pe.toFixed(1)}x` : "—"}</strong></div>
      <div class="fp-stat"><span>Weighted Gross / Net Mgn</span><strong>${fp.weighted_gross_margin_pct != null ? `${fp.weighted_gross_margin_pct.toFixed(1)}%` : "—"} / ${fp.weighted_net_margin_pct != null ? `${fp.weighted_net_margin_pct.toFixed(1)}%` : "—"}</strong></div>
      <div class="fp-stat"><span>Weighted Beta</span><strong>${fp.weighted_beta != null ? fp.weighted_beta.toFixed(2) : "—"}</strong></div>
      <div class="fp-stat"><span>Active Ticker (${escapeHtml(state.symbol || "—")})</span><strong class="${heldMatch ? "positive" : ""}">${heldMatch ? `Top-10 Holding (${heldMatch.weight_pct.toFixed(1)}%)` : "Not in Top 10"}</strong></div>
    `;

    const tbody = $("inst-13f-tbody");
    if (!holdings.length) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">No common equity positions found in this Form 13F-HR XML table.</td></tr>`;
      return;
    }
    tbody.innerHTML = "";
    for (const h of holdings) {
      const chgCls = (h.day_change_pct || 0) >= 0 ? "positive" : "negative";
      const tradeable = /^[A-Z.\-]{1,6}$/.test(h.symbol);
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val" style="font-weight:700">${escapeHtml(h.symbol)}</td>
        <td style="font-weight:500">${escapeHtml(h.name)}</td>
        <td class="mono-val" style="font-size:11px;color:var(--text-muted)">${escapeHtml(h.cusip || "—")}</td>
        <td class="num-col" style="font-weight:600">${h.weight_pct.toFixed(2)}%</td>
        <td class="num-col">${fmtCompactUsd(h.reported_value_usd)}</td>
        <td class="num-col">${Number(h.shares || 0).toLocaleString("en-US")}</td>
        <td class="num-col">${h.live_price != null ? fmtPrice(h.live_price) : "—"}</td>
        <td class="num-col ${chgCls}">${h.day_change_pct != null ? fmtPct(h.day_change_pct) : "—"}</td>
        <td class="num-col">${h.forward_pe != null ? `${h.forward_pe.toFixed(1)}x` : "—"}</td>
        <td class="num-col">${h.roe_pct != null ? `${h.roe_pct.toFixed(1)}%` : "—"}</td>
      `;
      if (tradeable) {
        tr.addEventListener("click", () => navigateTo("investor", { symbol: h.symbol }));
      }
      tbody.appendChild(tr);
    }
  }

  function renderDisciplines() {
    const council = state.investorDossier?.factor_disciplines || [];
    if (!council.length || !$("masters-selector-cards")) return;

    $("masters-active-sym").textContent = state.symbol;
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
    const picksTbody = $("ms-picks-tbody");
    const liveMatches = getLiveDisciplineScreenerMatches(activeDisc.id);
    if (!liveMatches.length) {
      picksTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Scanning live market universe for top factor matches...</td></tr>`;
    } else {
      picksTbody.innerHTML = "";
      for (const r of liveMatches) {
        const sig = plainSignalLabel(r);
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td class="mono-val" style="font-weight:700">${escapeHtml(r.symbol)}</td>
          <td style="font-weight:500">${escapeHtml(r.name)}</td>
          <td class="num-col">${fmtPrice(r.last_price)}</td>
          <td class="num-col ${r.return_60d_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.return_60d_pct)}</td>
          <td><span class="badge ${sig.cls}">${escapeHtml(sig.text)}</span></td>
        `;
        tr.addEventListener("click", () => navigateTo("investor", { symbol: r.symbol }));
        picksTbody.appendChild(tr);
      }
    }

    $("btn-ms-load-portfolio").onclick = async () => {
      const syms = liveMatches.map((m) => m.symbol).slice(0, 6);
      if (syms.length < 2) return;
      state.portfolioSymbols = syms;
      state.portfolioReport = null;
      if (state.experienceMode === "investor") {
        await setExperienceMode("advanced", { navigateIfHidden: false });
      }
      showToast(`Loaded live ${activeDisc.title} matches into Portfolio Studio`);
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

      $("btn-masters-pick-sym").addEventListener("click", () => openCommandModal("primary"));
      $("btn-masters-audit-portfolio").addEventListener("click", async () => {
        await executePortfolioDisciplines();
        renderPortfolioVerdicts();
        $("masters-portfolio-audit-card")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        showToast("Evaluated your active portfolio across all 6 Quantitative Factor Disciplines");
      });
      $("btn-masters-open-studio").addEventListener("click", async () => {
        if (state.experienceMode === "investor") {
          await setExperienceMode("advanced", { navigateIfHidden: false });
        }
        await navigateTo("portfolio");
      });

      $("btn-13f-search").addEventListener("click", () =>
        discoverInstitutions($("input-13f-search").value.trim())
      );
      $("input-13f-search").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          discoverInstitutions($("input-13f-search").value.trim());
        }
      });
      $("btn-pin-institution").addEventListener("click", togglePinActiveInstitution);
      $("btn-load-13f-portfolio").addEventListener("click", async () => {
        const syms = (state.active13fReport?.holdings || [])
          .map((h) => h.symbol)
          .filter((s) => /^[A-Z.\-]{1,6}$/.test(s))
          .slice(0, 6);
        if (syms.length < 2) {
          showToast("Select a Form 13F-HR filing with at least 2 resolved equity symbols first");
          return;
        }
        state.portfolioSymbols = syms;
        state.portfolioReport = null;
        if (state.experienceMode === "investor") {
          await setExperienceMode("advanced", { navigateIfHidden: false });
        }
        showToast(`Loaded ${state.active13fReport.institution_name} live 13F holdings into Portfolio Studio`);
        await navigateTo("portfolio");
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "screener") renderDisciplines();
        if (topic === "institutions") {
          renderInstitutionPills();
          renderActive13F();
        }
        if (topic === "portfolio_disciplines") renderPortfolioVerdicts();
        if (topic === "edge_cache" && $("edge-kv-cache-pill")) {
          $("edge-kv-cache-pill").hidden = !state.lastIntelCacheStatus;
          $("edge-kv-cache-pill").textContent = state.lastIntelCacheStatus
            ? `CLOUDFLARE ${state.lastIntelCacheStatus}`
            : "";
        }
      });

      if (!state.investorDossier || state.investorDossier.symbol !== state.symbol) {
        await executeInvestorDossier();
      }
      renderDisciplines();

      if (!state.screenerReport) executeScreener();
      if (!state.portfolioDisciplineVerdicts) executePortfolioDisciplines();
      else renderPortfolioVerdicts();

      if (state.discoveredInstitutions.length === 0) {
        await discoverInstitutions("");
      } else {
        renderInstitutionPills();
        if (state.active13fReport) renderActive13F();
      }
    },

    async onSymbolChange() {
      await executeInvestorDossier();
      renderDisciplines();
      renderActive13F();
    },

    unmount() {
      if (unsubStore) unsubStore();
    },
  };
}
