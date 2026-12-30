import { openCommandModal } from "../components/commandModal.js";
import { addSymbolToPortfolio } from "../components/shell.js";
import {
  fetchDiscoveredInstitutions,
  fetchMarketPulse,
  fetchWatchlistQuotes,
  getInstrumentMeta,
} from "../services/liveIntel.js";
import { notifyStore, saveJsonStorage, state, subscribeStore } from "../store.js";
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

export function createPageController({ navigateTo }) {
  let unsubStore = null;
  let loadingPulse = false;

  function template() {
    const savedWls = state.savedWatchlists || [];
    return `
      <section class="route-view active">
        <div class="section-hero hero-with-pulse-art">
          <div>
            <div class="route-breadcrumb">ONE-STOP MARKET COMMAND CENTER</div>
            <h2>Morning Market Pulse, Watchlist Radar &amp; Catalyst Calendar</h2>
            <p>Live cross-asset benchmarks, U.S. Treasury par yield curve, dynamically discovered 11-sector rotation heatmap, live sparkline watchlist, real portfolio P&amp;L, and upcoming earnings &amp; ex-dividend catalysts.</p>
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
            <button type="button" class="btn-primary" id="btn-home-refresh">
              <svg class="icon-14"><use href="#ic-refresh"></use></svg>
              <span>Refresh Pulse</span>
            </button>
          </div>
        </div>

        <!-- 1. Macro Benchmarks Strip -->
        <div class="macro-grid" id="home-macro-grid">
          ${Array.from({ length: 5 })
            .map(
              () =>
                `<div class="macro-tile"><span class="skeleton-bar" style="width:55%"></span><span class="skeleton-bar" style="width:80%;height:18px;margin-top:4px;"></span></div>`
            )
            .join("")}
        </div>

        <!-- 2. Treasury Yield Curve + 11-Sector Heatmap -->
        <div class="home-top-grid">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Live S&amp;P Sector Rotation Heatmap</h2>
                <span class="card-subtitle">Dynamically discovered Select Sector ETFs ranked by today's session move — click any sector to inspect</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="pill-tag mono-val" id="home-sector-breadth">Loading 11 Sectors</span>
                <button type="button" class="btn-outline xs" id="btn-home-open-screener">Open Factor Screener</button>
              </div>
            </div>
            <div class="sector-heatmap-grid" id="home-sector-heatmap">
              <div class="empty-cell" style="grid-column:1/-1">Loading live sector rotation...</div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">U.S. Treasury Yield Curve (1M &rarr; 30Y)</h2>
                <span class="card-subtitle" id="home-yc-sub">Live par yields · Auto-feeds Risk-Free Rate into Sharpe &amp; DCF</span>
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
                <h2 class="card-title">Live Watchlist Matrix &amp; 20-Day Sparklines</h2>
                <span class="card-subtitle">Real-time quotes, extended hours, forward multiples &amp; 52-week range — click any ticker for full dossier</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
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
                    <th>Action</th>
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
                  <h2 class="card-title">My Portfolio Snapshot</h2>
                  <span class="card-subtitle">Real cost-basis holdings &amp; forward annual dividend estimate</span>
                </div>
                <button type="button" class="btn-tonal xs" id="btn-home-manage-lots">Manage Holdings</button>
              </div>
              <div style="padding:13px 15px;" id="home-portfolio-snap"></div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Upcoming Earnings &amp; Ex-Dividend Catalysts</h2>
                  <span class="card-subtitle">Live event calendar across your Watchlist &amp; Portfolio</span>
                </div>
                <span class="pill-tag mono-val" id="home-catalyst-count">0 Events</span>
              </div>
              <div style="padding:10px 14px;display:flex;flex-direction:column;gap:7px;max-height:240px;overflow-y:auto;" id="home-catalyst-list">
                <div class="empty-cell">Scanning live earnings &amp; ex-dividend dates...</div>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Latest Live SEC EDGAR 13F Filers</h2>
                  <span class="card-subtitle">Recent institutional Form 13F-HR quarterly disclosures</span>
                </div>
                <a href="/institutions" class="btn-outline xs" data-route="institutions">Explore All 13F</a>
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
                <strong>${escapeHtml(b.label)}</strong>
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

    const sectors = pulse.sectors || [];
    const breadthEl = $("home-sector-breadth");
    if (sectors.length) {
      const upCount = sectors.filter((s) => Number(s.change_pct ?? 0) > 0).length;
      const downCount = sectors.filter((s) => Number(s.change_pct ?? 0) < 0).length;
      if (breadthEl) {
        breadthEl.textContent = `${sectors.length} Sectors · ${upCount} Up / ${downCount} Down`;
      }
      sectorEl.innerHTML = sectors
        .map((s) => {
          const chg = Number(s.change_pct ?? 0);
          const intensity = Math.min(0.34, Math.max(0.07, Math.abs(chg) / 3.0));
          const bg = chg >= 0 ? posAlpha(intensity) : negAlpha(intensity);
          const cls = chg >= 0 ? "positive" : "negative";
          const rngTag =
            s.range_52w_pct != null && Number.isFinite(s.range_52w_pct)
              ? `<span class="sector-heat-rng">52W ${Math.round(s.range_52w_pct)}%</span>`
              : "";
          return `
            <button type="button" class="sector-heat-tile" style="background:${bg}" data-sector-sym="${escapeHtml(
            s.symbol
          )}">
              <div class="sector-heat-sym"><span>${escapeHtml(s.symbol)} · ${fmtPrice(s.last)}</span>${rngTag}</div>
              <div class="sector-heat-name">${escapeHtml(s.name)}</div>
              <div class="sector-heat-chg ${cls}">${fmtPct(chg)}</div>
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
      sectorEl.innerHTML = `<div class="empty-cell" style="grid-column:1/-1">Sector ETF quotes update automatically when market feed connects.</div>`;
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
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td class="mono-val sticky-sym-col" style="font-weight:700">${escapeHtml(sym)}</td>
          <td>
            <div style="font-weight:500">${escapeHtml(q?.name || meta.name)}</div>
            <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(meta.universe)}${
          q?.market_cap_view ? ` · ${escapeHtml(q.market_cap_view)}` : ""
        }</div>
          </td>
          <td class="num-col">
            <div>${q?.last != null ? fmtPrice(q.last) : "—"}</div>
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
          <td>
            <div class="saved-wl-actions">
              <button type="button" class="btn-tonal xs btn-home-open">Dossier</button>
              <button type="button" class="btn-outline xs btn-home-add-port">+ Basket</button>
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
          const res = addSymbolToPortfolio(sym);
          if (res.status === "duplicate") showToast(`${sym} is already in Portfolio Studio`);
          else if (res.status === "evicted")
            showToast(`Added ${sym} to Portfolio Studio (replaced ${res.evicted})`);
          else if (res.status === "added") showToast(`Added ${sym} to Portfolio Studio`);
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
            Track your real buy/sell/DRIP lots to see live daily P&amp;L, unrealized capital gains (ST vs. LT), Tax-Loss Harvesting opportunities, and projected dividend income right here.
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
              <div class="kpi-sub">${s.positions} active holding${s.positions === 1 ? "" : "s"} · Cost ${fmtUsd(s.totalCost, 0)}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Today's Live P&amp;L</div>
              <div class="kpi-value ${s.dayPnl >= 0 ? "positive" : "negative"}">${s.dayPnl >= 0 ? "+" : ""}${fmtUsd(s.dayPnl, 2)}</div>
              <div class="kpi-sub">${fmtPct(s.dayPct)} intraday estimate</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Total Unrealized Gain</div>
              <div class="kpi-value ${s.unreal >= 0 ? "positive" : "negative"}">${s.unreal >= 0 ? "+" : ""}${fmtUsd(s.unreal, 2)}</div>
              <div class="kpi-sub">${fmtPct(s.unrealPct)} vs. cost basis</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Est. Annual Dividends</div>
              <div class="kpi-value positive">${fmtUsd(s.annualDivEst, 0)}/yr</div>
              <div class="kpi-sub">${fmtUsd(s.annualDivEst / 12, 0)}/mo passive income</div>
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
              kind: "Earnings",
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
              kind: q.dividend_yield_pct ? `Ex-Div (${q.dividend_yield_pct.toFixed(2)}%)` : "Ex-Div",
              date: q.div_ex_date,
              days: d,
              tone: "badge-pass",
            });
          }
        }
      }
      events.sort((a, b) => a.days - b.days);
      if (calCount) calCount.textContent = `${events.length} Upcoming`;
      if (!events.length) {
        calEl.innerHTML = `<div class="empty-cell">No scheduled earnings or ex-dividend dates within 120 days for current watchlist tickers.</div>`;
      } else {
        calEl.innerHTML = events
          .slice(0, 12)
          .map(
            (ev) => `
            <div class="saved-wl-row" style="cursor:pointer;" data-cal-sym="${escapeHtml(ev.symbol)}">
              <div style="display:flex;align-items:center;gap:8px;">
                <strong class="mono-val">${escapeHtml(ev.symbol)}</strong>
                <span class="badge ${ev.tone}">${escapeHtml(ev.kind)}</span>
              </div>
              <span class="mono-val" style="font-size:11.5px;color:var(--text-secondary)">${escapeHtml(
                ev.date
              )} (${ev.days <= 0 ? "Now" : `in ${ev.days}d`})</span>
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
          <div class="saved-wl-meta" style="min-width:0;">
            <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(inst.name)}</strong>
            <span>CIK ${escapeHtml(inst.cik)} · Filed ${escapeHtml(inst.filing_date || "Recent")}</span>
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
        fetchMarketPulse(force),
        syms.length ? fetchWatchlistQuotes(syms, true) : Promise.resolve([]),
      ];
      if (!state.discoveredInstitutions?.length) {
        tasks.push(
          fetchDiscoveredInstitutions("", { category: "all_recent", page: 0, days: 365 })
            .then((list) => {
              state.discoveredInstitutions = list;
            })
            .catch(() => {})
        );
      }
      await Promise.all(tasks);
      renderPulse();
      renderWatchlistAndCatalysts();
      render13fPulse();
      if (force) showToast("Refreshed live Market Pulse & watchlist sparklines");
    } catch (err) {
      showToast(`Market Pulse refresh warning: ${err?.message || err}`);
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

      unsubStore = subscribeStore((topic) => {
        if (topic === "market_pulse") renderPulse();
        if (topic === "watchlist" || topic === "watchlist_quotes" || topic === "portfolio_lots") {
          renderWatchlistAndCatalysts();
        }
      });

      renderPulse();
      renderWatchlistAndCatalysts();
      render13fPulse();
      await refreshAll(false);
    },

    unmount() {
      if (unsubStore) unsubStore();
    },
  };
}
