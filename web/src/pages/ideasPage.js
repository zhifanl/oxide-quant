import { addSymbolToPortfolio, toggleWatchlistPin } from "../components/shell.js";
import { executeScreener } from "../services/engine.js";
import { getInstrumentMeta } from "../services/liveIntel.js";
import { state, subscribeStore } from "../store.js";
import { $, escapeHtml, fmtPct, fmtPrice, plainSignalLabel, showToast } from "../utils/format.js";

const DISC_SHORT_LABELS = {
  quality_moat: "Quality Moat",
  deep_value_margin: "Deep Value",
  garp_valuation: "GARP",
  macro_trend_acceleration: "Macro Trend",
  roc_inflection: "ROC Inflection",
  scalable_compounder: "Margin Scale",
  dividend_fcf_yield: "Dividend Yield",
  low_vol_diversification: "Min-Variance",
  contrarian_reversion: "Contrarian OU",
  risk_parity_all_weather: "All-Weather",
};

function topDisciplineBadge(r) {
  const scores = r?.discipline_scores;
  if (!scores || typeof scores !== "object") return "";
  let bestId = "";
  let bestVal = -1;
  for (const [k, v] of Object.entries(scores)) {
    if (typeof v === "number" && v > bestVal) {
      bestVal = v;
      bestId = k;
    }
  }
  if (!bestId || bestVal < 58) return "";
  return `${DISC_SHORT_LABELS[bestId] || bestId} ${bestVal.toFixed(0)}`;
}

const IDEA_CATEGORIES = [
  { id: "all", label: "All Categories" },
  { id: "tech", label: "Tech & Semis" },
  { id: "compound", label: "Healthcare & Financials" },
  { id: "real", label: "Industrials, Energy & Real Assets" },
  { id: "etfs", label: "Equity ETFs" },
  { id: "funds", label: "Bonds, Commodities & Funds" },
  { id: "crypto", label: "24/7 Digital Assets" },
];

export function createPageController({ navigateTo }) {
  let unsubStore = null;
  let activeCat = "all";
  let searchFilter = "";

  function renderSkeletons() {
    for (const id of [
      "ideas-tech-list",
      "ideas-compound-list",
      "ideas-real-list",
      "ideas-etfs-list",
      "ideas-funds-list",
      "ideas-crypto-list",
    ]) {
      const wrap = $(id);
      if (!wrap) continue;
      wrap.innerHTML = Array.from({ length: 4 })
        .map(
          () =>
            `<div class="idea-item-card" style="pointer-events:none"><div style="flex:1;display:flex;flex-direction:column;gap:6px;"><span class="skeleton-bar" style="width:42%"></span><span class="skeleton-bar" style="width:78%"></span></div><span class="skeleton-bar" style="width:60px;height:22px"></span></div>`
        )
        .join("");
    }
  }

  function renderCards(containerId, rows) {
    const wrap = $(containerId);
    if (!wrap) return;
    if (!rows?.length) {
      wrap.innerHTML = `<div class="empty-cell">${
        searchFilter
          ? `No live leaders match "${escapeHtml(searchFilter)}" in this sleeve.`
          : "Discovering live category leaders..."
      }</div>`;
      return;
    }
    wrap.innerHTML = "";
    rows.forEach((r, idx) => {
      const sig = plainSignalLabel(r);
      const pinned = state.watchlist.includes(r.symbol);
      const discTag = topDisciplineBadge(r);
      const card = document.createElement("div");
      card.className = "idea-item-card";
      card.innerHTML = `
        <div style="min-width:0">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="mono-val" style="font-size:11px;color:var(--text-muted)">#${idx + 1}</span>
            <span class="idea-sym">${escapeHtml(r.symbol)}</span>
            ${discTag ? `<span class="pill-tag mono-val" style="font-size:10px;padding:1px 6px;">${escapeHtml(discTag)}</span>` : ""}
          </div>
          <div class="idea-name">${escapeHtml(r.name)}</div>
          <div class="idea-sub">${escapeHtml(r.issuer_or_industry || r.universe)} · Vol ${r.annualized_volatility_pct.toFixed(1)}% · H ${(r.hurst_exponent ?? 0.5).toFixed(2)}</div>
          <div style="display:flex;gap:5px;margin-top:6px;">
            <button type="button" class="btn-outline xs btn-idea-pin" title="${pinned ? "Pinned to Watchlist" : "Pin to Watchlist"}">${pinned ? "Pinned" : "Pin"}</button>
            <button type="button" class="btn-tonal xs btn-idea-basket" title="Add to Portfolio Studio">+ Basket</button>
          </div>
        </div>
        <div class="idea-right">
          <div class="mono-val" style="font-weight:600">${fmtPrice(r.last_price)}</div>
          <div class="mono-val ${r.return_60d_pct >= 0 ? "positive" : "negative"}" style="font-size:11.5px">60D ${fmtPct(r.return_60d_pct)}</div>
          <div class="mt-8"><span class="badge ${sig.cls}">${escapeHtml(sig.text)}</span></div>
        </div>
      `;
      card.querySelector(".btn-idea-pin").addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleWatchlistPin(r.symbol);
        renderAll();
      });
      card.querySelector(".btn-idea-basket").addEventListener("click", (ev) => {
        ev.stopPropagation();
        const res = addSymbolToPortfolio(r.symbol);
        if (res.status === "duplicate") {
          showToast(`${r.symbol} is already in Portfolio Studio`);
        } else if (res.status === "evicted") {
          showToast(`Added ${r.symbol} to Portfolio Studio (replaced ${res.evicted})`);
        } else if (res.status === "added") {
          showToast(`Added ${r.symbol} to Portfolio Studio`);
        }
      });
      card.addEventListener("click", () => navigateTo("investor", { symbol: r.symbol }));
      wrap.appendChild(card);
    });
  }

  function renderAll() {
    const q = searchFilter.trim().toLowerCase();
    const rows = (state.screenerReport?.rows || []).filter((r) => {
      if (!q) return true;
      return (
        String(r.symbol || "").toLowerCase().includes(q) ||
        String(r.name || "").toLowerCase().includes(q) ||
        String(r.issuer_or_industry || "").toLowerCase().includes(q) ||
        String(r.universe || "").toLowerCase().includes(q)
      );
    });
    const withSector = rows.map((r) => ({
      ...r,
      sector: getInstrumentMeta(r.symbol).sector || "listed_equity",
    }));

    const used = new Set();
    const takeUnique = (list, count = 6) => {
      const out = [];
      for (const item of list) {
        if (!used.has(item.symbol)) {
          used.add(item.symbol);
          out.push(item);
          if (out.length >= count) break;
        }
      }
      return out;
    };

    const equityRows = withSector.filter(
      (r) =>
        r.universe !== "Mutual Funds" &&
        r.universe !== "Passive ETFs" &&
        r.universe !== "Bond & Commodity ETFs" &&
        r.universe !== "Crypto Spot"
    );

    const isRealAssetOrCyclical = (r) => {
      const sec = r.sector || "";
      const txt = `${r.issuer_or_industry || ""} ${r.name || ""}`;
      return (
        sec === "industrials_energy" ||
        sec === "real_estate_materials" ||
        sec === "communication_utilities" ||
        sec === "consumer" ||
        /energy|oil|gas|industrial|aerospace|defense|rail|utility|reit|realty|material|mining|chemical|retail|airline|auto|telecom/i.test(
          txt
        )
      );
    };

    const perCardLimit = activeCat === "all" ? 6 : 12;
    const techGrowth = takeUnique(
      equityRows.filter(
        (r) =>
          r.sector === "information_technology" ||
          r.sector === "technology_semis" ||
          /semiconductor|software|cloud|technology|micro|cyber|network/i.test(
            `${r.issuer_or_industry || ""} ${r.name || ""}`
          )
      ),
      perCardLimit
    );
    const qualityCompounders = takeUnique(
      equityRows.filter(
        (r) =>
          r.sector === "healthcare" ||
          r.sector === "financials" ||
          /pharma|biotech|health|medical|bank|financial|insurance|capital|credit/i.test(
            `${r.issuer_or_industry || ""} ${r.name || ""}`
          )
      ),
      perCardLimit
    );
    const cyclicalReal = takeUnique(
      equityRows.filter(isRealAssetOrCyclical),
      perCardLimit
    );
    const equityEtfs = takeUnique(
      withSector.filter((r) => r.universe === "Passive ETFs" || r.sector === "passive_etf"),
      perCardLimit
    );
    const bondCmdAndFunds = takeUnique(
      withSector.filter(
        (r) =>
          r.universe === "Bond & Commodity ETFs" ||
          r.sector === "fixed_income_commodity" ||
          r.universe === "Mutual Funds" ||
          r.sector === "mutual_fund"
      ),
      perCardLimit
    );
    const cryptoAndAlt = takeUnique(
      withSector.filter((r) => r.universe === "Crypto Spot" || r.sector === "crypto_spot"),
      perCardLimit
    );

    renderCards("ideas-tech-list", techGrowth);
    renderCards("ideas-compound-list", qualityCompounders);
    renderCards("ideas-real-list", cyclicalReal);
    renderCards("ideas-etfs-list", equityEtfs);
    renderCards("ideas-funds-list", bondCmdAndFunds);
    renderCards("ideas-crypto-list", cryptoAndAlt);

    document.querySelectorAll("[data-idea-card-cat]").forEach((el) => {
      el.hidden = activeCat !== "all" && el.dataset.ideaCardCat !== activeCat;
    });
    const grid = $("ideas-columns-grid");
    if (grid) {
      grid.classList.toggle("single-focus", activeCat !== "all");
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = `
        <section class="route-view active">
          <div class="section-hero">
            <div>
              <div class="route-breadcrumb">DISCOVER / 12-SECTOR LIVE MARKET IDEAS</div>
              <h2>Live Multi-Asset &amp; Cross-Sector Opportunity Radar</h2>
              <p>Dynamically discovered and ranked in real time across <strong>12 live asset &amp; industry categories</strong>—Technology &amp; Semiconductors, Healthcare &amp; Financials, Industrials/Energy/REITs, Broad Equity ETFs, Treasury &amp; Commodity ETFs, Open-End Mutual Funds, and 24/7 Spot Digital Assets.</p>
            </div>
            <div class="hero-actions">
              <button type="button" class="btn-primary" id="btn-refresh-ideas">
                <svg class="icon-15"><use href="#ic-compass"></use></svg>
                <span>Refresh 12-Sector Scan</span>
              </button>
            </div>
          </div>

          <div class="surface-card" style="padding:10px 14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
            <div class="cmd-filter-bar" id="ideas-cat-tabs" style="padding:0;border:none;background:transparent;flex-wrap:wrap;overflow:visible;">
              ${IDEA_CATEGORIES.map(
                (c) =>
                  `<button type="button" class="filter-pill ${
                    activeCat === c.id ? "active" : ""
                  }" data-icat="${c.id}">${escapeHtml(c.label)}</button>`
              ).join("")}
            </div>
            <input type="search" id="input-ideas-search" class="text-input" placeholder="Filter ticker, company, or sector..." style="max-width:250px;" value="${escapeHtml(
              searchFilter
            )}" />
          </div>

          <div class="ideas-columns-grid" id="ideas-columns-grid">
            <div class="surface-card" data-idea-card-cat="tech">
              <div class="card-header"><div><h2 class="card-title">Tech, Semis &amp; Momentum Leaders</h2><span class="card-subtitle">Software, AI hardware &amp; high-velocity SEC equities</span></div></div>
              <div class="ideas-card-list" id="ideas-tech-list"></div>
            </div>
            <div class="surface-card" data-idea-card-cat="compound">
              <div class="card-header"><div><h2 class="card-title">Healthcare, Financials &amp; Quality</h2><span class="card-subtitle">Defensive compounders &amp; capital-markets leaders</span></div></div>
              <div class="ideas-card-list" id="ideas-compound-list"></div>
            </div>
            <div class="surface-card" data-idea-card-cat="real">
              <div class="card-header"><div><h2 class="card-title">Industrials, Energy &amp; Real Assets</h2><span class="card-subtitle">Aerospace, energy, consumer, utilities &amp; REIT sleeves</span></div></div>
              <div class="ideas-card-list" id="ideas-real-list"></div>
            </div>
            <div class="surface-card" data-idea-card-cat="etfs">
              <div class="card-header"><div><h2 class="card-title">Broad &amp; Thematic Equity ETFs</h2><span class="card-subtitle">High-liquidity index, factor &amp; international ETFs</span></div></div>
              <div class="ideas-card-list" id="ideas-etfs-list"></div>
            </div>
            <div class="surface-card" data-idea-card-cat="funds">
              <div class="card-header"><div><h2 class="card-title">Mutual Funds, Bonds &amp; Commodities</h2><span class="card-subtitle">Single-sponsor open-end mutual funds, Treasuries &amp; gold</span></div></div>
              <div class="ideas-card-list" id="ideas-funds-list"></div>
            </div>
            <div class="surface-card" data-idea-card-cat="crypto">
              <div class="card-header"><div><h2 class="card-title">24/7 Spot Digital Assets</h2><span class="card-subtitle">Top global liquidity USD spot digital assets</span></div></div>
              <div class="ideas-card-list" id="ideas-crypto-list"></div>
            </div>
          </div>
        </section>
      `;

      outlet.querySelectorAll("#ideas-cat-tabs .filter-pill").forEach((pill) => {
        pill.addEventListener("click", () => {
          activeCat = pill.dataset.icat || "all";
          outlet
            .querySelectorAll("#ideas-cat-tabs .filter-pill")
            .forEach((p) => p.classList.toggle("active", p === pill));
          renderAll();
        });
      });

      $("input-ideas-search")?.addEventListener("input", (e) => {
        searchFilter = e.target.value || "";
        renderAll();
      });

      $("btn-refresh-ideas").addEventListener("click", async () => {
        $("btn-refresh-ideas").disabled = true;
        renderSkeletons();
        try {
          await executeScreener({ cohort: "broad_multi_cap" });
          showToast("Refreshed 12-sector live market radar");
        } catch (err) {
          showToast(`Radar scan error: ${err?.message || err}`);
        } finally {
          if ($("btn-refresh-ideas")) $("btn-refresh-ideas").disabled = false;
        }
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "screener" || topic === "watchlist") renderAll();
      });

      if (!state.screenerReport || state.screenerReport.cohort !== "broad_multi_cap") {
        renderSkeletons();
        try {
          await executeScreener({ cohort: "broad_multi_cap" });
        } catch (err) {
          showToast(`Radar load error: ${err?.message || err}`);
        }
      }
      renderAll();
    },

    unmount() {
      if (unsubStore) unsubStore();
    },
  };
}
