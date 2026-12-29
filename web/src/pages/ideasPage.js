import { executeScreener } from "../services/engine.js";
import { state, subscribeStore } from "../store.js";
import { $, escapeHtml, fmtPct, fmtPrice, plainSignalLabel } from "../utils/format.js";

export function createPageController({ navigateTo }) {
  let unsubStore = null;

  function renderCards(containerId, rows) {
    const wrap = $(containerId);
    if (!wrap) return;
    if (!rows?.length) {
      wrap.innerHTML = `<div class="empty-cell">Scanning live market feeds...</div>`;
      return;
    }
    wrap.innerHTML = "";
    for (const r of rows) {
      const sig = plainSignalLabel(r);
      const card = document.createElement("div");
      card.className = "idea-item-card";
      card.innerHTML = `
        <div>
          <div class="idea-sym">${escapeHtml(r.symbol)}</div>
          <div class="idea-name">${escapeHtml(r.name)}</div>
          <div class="idea-sub">${escapeHtml(r.issuer_or_industry || r.universe)} · Vol ${r.annualized_volatility_pct.toFixed(1)}%</div>
        </div>
        <div class="idea-right">
          <div class="mono-val" style="font-weight:600">${fmtPrice(r.last_price)}</div>
          <div class="mono-val ${r.return_60d_pct >= 0 ? "positive" : "negative"}" style="font-size:11.5px">60D ${fmtPct(r.return_60d_pct)}</div>
          <div class="mt-8"><span class="badge ${sig.cls}">${escapeHtml(sig.text)}</span></div>
        </div>
      `;
      card.addEventListener("click", () => navigateTo("investor", { symbol: r.symbol }));
      wrap.appendChild(card);
    }
  }

  function renderAll() {
    const rows = state.screenerReport?.rows || [];
    const stocks = rows
      .filter((r) => r.universe !== "Mutual Funds" && r.universe !== "Passive ETFs" && r.universe !== "Crypto Spot")
      .slice(0, 7);
    const funds = rows.filter((r) => r.universe === "Mutual Funds").slice(0, 7);
    const etfs = rows
      .filter((r) => r.universe === "Passive ETFs" || r.universe === "Crypto Spot")
      .slice(0, 7);

    renderCards("ideas-stocks-list", stocks);
    renderCards("ideas-funds-list", funds);
    renderCards("ideas-etfs-list", etfs);
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = `
        <section class="route-view active">
          <div class="section-hero">
            <div>
              <div class="route-breadcrumb">INVESTOR HUB / LIVE MARKET IDEAS</div>
              <h2>Live Discovered Equities, Open-End Mutual Funds &amp; ETFs</h2>
              <p>Dynamically discovered and ranked in real time from <strong>live SEC-listed equities, live open-end mutual funds, live exchange-traded funds, and 24/7 digital assets</strong> by trend alignment, risk-adjusted momentum, and volatility structure.</p>
            </div>
            <div class="hero-actions">
              <button type="button" class="btn-primary" id="btn-refresh-ideas">
                <svg class="icon-15"><use href="#ic-compass"></use></svg>
                <span>Refresh Live Scan</span>
              </button>
            </div>
          </div>

          <div class="ideas-columns-grid">
            <div class="surface-card">
              <div class="card-header"><div><h2 class="card-title">Live Listed Equity Leaders</h2><span class="card-subtitle">SEC-listed equities ranked by live multi-factor alpha</span></div></div>
              <div class="ideas-card-list" id="ideas-stocks-list"></div>
            </div>
            <div class="surface-card">
              <div class="card-header"><div><h2 class="card-title">Live Open-End Mutual Funds</h2><span class="card-subtitle">Discovered mutual funds tagged by individual live sponsor</span></div></div>
              <div class="ideas-card-list" id="ideas-funds-list"></div>
            </div>
            <div class="surface-card">
              <div class="card-header"><div><h2 class="card-title">Live ETFs &amp; Digital Assets</h2><span class="card-subtitle">High-liquidity index ETFs &amp; 24/7 spot leaders</span></div></div>
              <div class="ideas-card-list" id="ideas-etfs-list"></div>
            </div>
          </div>
        </section>
      `;

      $("btn-refresh-ideas").addEventListener("click", async () => {
        $("btn-refresh-ideas").disabled = true;
        try {
          await executeScreener();
        } finally {
          if ($("btn-refresh-ideas")) $("btn-refresh-ideas").disabled = false;
        }
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "screener") renderAll();
      });

      if (!state.screenerReport) await executeScreener();
      renderAll();
    },

    unmount() {
      if (unsubStore) unsubStore();
    },
  };
}
