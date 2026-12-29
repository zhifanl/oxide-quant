import { addSymbolToPortfolio } from "../components/shell.js";
import { executeScreener } from "../services/engine.js";
import { getInstrumentMeta } from "../services/liveIntel.js";
import { state, subscribeStore } from "../store.js";
import { $, escapeHtml, fmtPct, fmtPrice, showToast } from "../utils/format.js";

export function createPageController({ navigateTo }) {
  let unsubStore = null;

  function renderReport() {
    const rep = state.screenerReport;
    if (!rep || !$("screener-tbody")) return;

    $("scr-kpi-total").textContent = String(rep.scanned_count);
    $("scr-kpi-bull").textContent = String(rep.bull_regime_count);
    $("scr-kpi-squeeze").textContent = String(rep.squeeze_count);
    $("scr-kpi-signals").textContent = String(rep.actionable_signals_count);

    const tbody = $("screener-tbody");
    const filtered = rep.rows.filter((r) => {
      const sector = getInstrumentMeta(r.symbol)?.sector || "listed_equity";
      const f = state.screenerUniverseFilter;
      if (f === "EQUITIES") {
        if (
          r.universe === "Mutual Funds" ||
          r.universe === "Passive ETFs" ||
          r.universe === "Bond & Commodity ETFs" ||
          r.universe === "Crypto Spot"
        ) {
          return false;
        }
      } else if (f === "TECH_SEMIS") {
        if (sector !== "information_technology" && sector !== "technology_semis") return false;
      } else if (f === "HEALTH_FIN") {
        if (sector !== "healthcare" && sector !== "financials") return false;
      } else if (f === "REAL_CONS_IND") {
        if (
          sector !== "consumer" &&
          sector !== "industrials_energy" &&
          sector !== "communication_utilities" &&
          sector !== "real_estate_materials"
        ) {
          return false;
        }
      } else if (f === "Bond & Commodity ETFs") {
        if (r.universe !== "Bond & Commodity ETFs" && sector !== "fixed_income_commodity") {
          return false;
        }
      } else if (f !== "ALL" && r.universe !== f) {
        return false;
      }
      if (state.screenerSignalFilter === "ACTIONABLE" && r.signal_badge === "NEUTRAL") {
        return false;
      }
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="16" class="empty-cell">No scanned securities match the selected filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    filtered.forEach((r, idx) => {
      const badgeCls =
        r.signal_badge === "ENTRY_SIGNAL" || r.signal_badge === "TREND_LEADER"
          ? "badge-pass"
          : r.signal_badge === "SQUEEZE_COIL" || r.signal_badge === "OVERSOLD_SETUP"
          ? "badge-warn"
          : "";
      const primaryTargetLabel = state.experienceMode === "quant" ? "Terminal" : "Dossier";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val">#${idx + 1}</td>
        <td class="mono-val" style="font-weight:700">${escapeHtml(r.symbol)}</td>
        <td>
          <div style="font-weight:500">${escapeHtml(r.name)}</div>
          <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(r.universe)} · ${escapeHtml(r.issuer_or_industry)}</div>
        </td>
        <td class="num-col">${fmtPrice(r.last_price)}</td>
        <td class="num-col ${r.return_1d_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.return_1d_pct)}</td>
        <td class="num-col ${r.return_20d_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.return_20d_pct)}</td>
        <td class="num-col ${r.return_60d_pct >= 0 ? "positive" : "negative"}">${fmtPct(r.return_60d_pct)}</td>
        <td class="num-col">${r.annualized_volatility_pct.toFixed(1)}%</td>
        <td class="num-col">${r.rsi_14.toFixed(1)}</td>
        <td class="num-col">${r.adx_14.toFixed(1)}</td>
        <td class="num-col">${(r.hurst_exponent ?? 0.5).toFixed(2)}</td>
        <td class="num-col">${(r.efficiency_ratio ?? 0.35).toFixed(2)}</td>
        <td>${escapeHtml(r.regime_label)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(r.signal_badge)}</span></td>
        <td class="num-col ${r.composite_alpha_score >= 0 ? "positive" : "negative"}" style="font-weight:700">${r.composite_alpha_score >= 0 ? "+" : ""}${r.composite_alpha_score.toFixed(1)}</td>
        <td>
          <div class="saved-wl-actions">
            <button type="button" class="btn-tonal xs btn-scr-open">${primaryTargetLabel}</button>
            <button type="button" class="btn-outline xs btn-scr-port">+ Basket</button>
          </div>
        </td>
      `;
      tr.querySelector(".btn-scr-open").addEventListener("click", () =>
        navigateTo(state.experienceMode === "quant" ? "terminal" : "investor", { symbol: r.symbol })
      );
      tr.querySelector(".btn-scr-port").addEventListener("click", () => {
        addSymbolToPortfolio(r.symbol);
        showToast(`Added ${r.symbol} to Portfolio Studio`);
      });
      tbody.appendChild(tr);
    });
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = `
        <section class="route-view active">
          <div class="section-hero">
            <div>
              <div class="route-breadcrumb">ADVANCED &amp; QUANT / LIVE FACTOR SCREENER</div>
              <h2>Live Cross-Sectional Multi-Factor Screener</h2>
              <p>Batch-scans live-discovered <strong>SEC-listed equities, open-end mutual funds, exchange-traded funds, and high-volume digital assets</strong> on risk-adjusted momentum, Wilder RSI/ADX, Bollinger Bandwidth Squeeze, and point-in-time regime conviction.</p>
            </div>
            <div class="hero-actions">
              <button type="button" class="btn-primary" id="btn-run-screener">
                <svg class="icon-15"><use href="#ic-radar"></use></svg>
                <span>Scan Live Universe</span>
              </button>
            </div>
          </div>

          <div class="kpi-grid four-col">
            <div class="kpi-card"><div class="kpi-label">Securities Scanned</div><div class="kpi-value" id="scr-kpi-total">—</div><div class="kpi-sub">Equities, Mutual Funds, ETFs &amp; Crypto</div></div>
            <div class="kpi-card"><div class="kpi-label">Trending Bull Regimes</div><div class="kpi-value positive" id="scr-kpi-bull">—</div><div class="kpi-sub">ADX trend floor + positive macro alignment</div></div>
            <div class="kpi-card"><div class="kpi-label">Volatility Squeeze Setups</div><div class="kpi-value" id="scr-kpi-squeeze">—</div><div class="kpi-sub">Bollinger Bandwidth compression coils</div></div>
            <div class="kpi-card"><div class="kpi-label">Actionable Alpha Signals</div><div class="kpi-value positive" id="scr-kpi-signals">—</div><div class="kpi-sub">Active entry, squeeze, or oversold triggers</div></div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div class="seg-control compact" id="screener-univ-filter" style="flex-wrap:wrap">
                ${[
                  ["ALL", "All 12 Categories"],
                  ["EQUITIES", "All Equities"],
                  ["TECH_SEMIS", "Tech & Semis"],
                  ["HEALTH_FIN", "Healthcare & Financials"],
                  ["REAL_CONS_IND", "Consumer, Energy & REITs"],
                  ["Passive ETFs", "Equity ETFs"],
                  ["Bond & Commodity ETFs", "Bonds & Commodities"],
                  ["Mutual Funds", "Mutual Funds"],
                  ["Crypto Spot", "Digital Assets"],
                ]
                  .map(
                    ([val, label]) =>
                      `<button type="button" class="seg-item ${
                        state.screenerUniverseFilter === val ? "active" : ""
                      }" data-suniv="${val}">${label}</button>`
                  )
                  .join("")}
              </div>
              <div class="seg-control compact" id="screener-sig-filter">
                <button type="button" class="seg-item ${state.screenerSignalFilter === "ALL" ? "active" : ""}" data-ssig="ALL">All Signals</button>
                <button type="button" class="seg-item ${state.screenerSignalFilter === "ACTIONABLE" ? "active" : ""}" data-ssig="ACTIONABLE">Actionable Setups Only</button>
              </div>
            </div>
            <div class="table-scroll tall-table">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Rank</th><th>Symbol</th><th>Security &amp; Universe</th>
                    <th class="num-col">Last Price</th><th class="num-col">1D %</th><th class="num-col">20D %</th><th class="num-col">60D %</th>
                    <th class="num-col">Ann. Vol</th><th class="num-col">RSI 14</th><th class="num-col">ADX 14</th><th class="num-col">Hurst H</th><th class="num-col">Kaufman ER</th>
                    <th>Regime</th><th>Signal State</th><th class="num-col">Alpha Score</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody id="screener-tbody"><tr><td colspan="16" class="empty-cell">Scanning cross-asset factor universe...</td></tr></tbody>
              </table>
            </div>
          </div>
        </section>
      `;

      $("btn-run-screener").addEventListener("click", async () => {
        $("btn-run-screener").disabled = true;
        try {
          await executeScreener();
        } finally {
          if ($("btn-run-screener")) $("btn-run-screener").disabled = false;
        }
      });

      outlet.querySelectorAll("#screener-univ-filter .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.screenerUniverseFilter = btn.dataset.suniv;
          outlet.querySelectorAll("#screener-univ-filter .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
          renderReport();
        });
      });
      outlet.querySelectorAll("#screener-sig-filter .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.screenerSignalFilter = btn.dataset.ssig;
          outlet.querySelectorAll("#screener-sig-filter .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
          renderReport();
        });
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "screener") renderReport();
      });

      if (!state.screenerReport) await executeScreener();
      renderReport();
    },

    unmount() {
      if (unsubStore) unsubStore();
    },
  };
}
