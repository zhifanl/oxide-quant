import { attachTwoFingerPinchZoom } from "../charts/gestures.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { addSymbolToPortfolio, toggleWatchlistPin } from "../components/shell.js";
import { executeInvestorDossier } from "../services/engine.js";
import { state, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtPrice,
  gradeCssClass,
  negHex,
  posHex,
  showToast,
} from "../utils/format.js";

export function createPageController({ navigateTo, setExperienceMode }) {
  let chart = null;
  let candleSeries = null;
  let sma50 = null;
  let sma120 = null;
  let priceLines = [];
  let detachPinch = null;
  let unsubStore = null;
  let onResize = null;

  function template() {
    const isAdv = state.experienceMode !== "investor";
    return `
      <section class="route-view active">
        <div class="dossier-hero surface-card">
          <div class="dossier-hero-left">
            <div class="dossier-badges">
              <span class="pill-tag" id="inv-kind-badge">Live Security</span>
              <span class="pill-tag" id="inv-universe-badge">Live Exchange</span>
              <span class="pill-tag" id="inv-issuer-badge">Category</span>
              <span class="pill-tag" id="inv-earnings-badge" hidden>Next Earnings: —</span>
            </div>
            <div class="dossier-title-row">
              <h1 class="dossier-sym-title"><span id="inv-symbol">—</span> <span class="dossier-name-sub" id="inv-name">Discovering live market quote...</span></h1>
            </div>
            <div class="dossier-quote-row">
              <span class="dossier-price" id="inv-last-price">$—</span>
              <span class="dossier-chg" id="inv-day-chg">—</span>
              <div class="dossier-perf-pills">
                <span class="perf-chip">20D <strong id="inv-ret-20d">—</strong></span>
                <span class="perf-chip">60D <strong id="inv-ret-20d-60d" hidden></strong><strong id="inv-ret-60d">—</strong></span>
                <span class="perf-chip">1Y <strong id="inv-ret-1y">—</strong></span>
                <span class="perf-chip" title="Rescaled-Range Fractal Hurst Exponent (H) &amp; Kaufman Efficiency Ratio (ER)">Fractal <strong class="mono-val" id="inv-fractal-chip">H — · ER —</strong></span>
              </div>
            </div>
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
                <span id="inv-pin-label">Pin to Watchlist</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-add-portfolio">
                <svg class="icon-13"><use href="#ic-plus"></use></svg>
                <span>Add to Portfolio</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-open-masters">
                <svg class="icon-13"><use href="#ic-award"></use></svg>
                <span>SEC 13F &amp; Factors</span>
              </button>
              <button type="button" class="btn-outline compact" id="btn-inv-open-quant" ${isAdv ? "" : "hidden"}>
                <svg class="icon-13"><use href="#ic-terminal"></use></svg>
                <span>Quant Backtest</span>
              </button>
            </div>
          </div>
        </div>

        <div class="factor-grades-grid" id="inv-factor-grades"></div>

        <div class="investor-main-grid">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title" id="inv-chart-title">Price Action, Key Levels &amp; Primary Trend</h2>
                <div class="legend-strip">
                  <span class="leg-chip"><i class="dot" style="background:#38bdf8"></i>50-Day Trend</span>
                  <span class="leg-chip"><i class="dot" style="background:#f59e0b"></i>120-Day Macro Trend</span>
                  <span class="leg-chip"><i class="dot dot-primary"></i>Support / Accumulation</span>
                  <span class="leg-chip"><i class="dot dot-neg"></i>Protective Stop</span>
                </div>
              </div>
              <div class="chart-toolbar">
                <label class="switch-row inline-switch">
                  <span>Trend Lines</span>
                  <input type="checkbox" id="cb-inv-trendlines" ${state.investorShowTrends ? "checked" : ""} />
                  <span class="switch-ui"></span>
                </label>
                <div class="seg-control compact" id="inv-chart-range">
                  ${["1M", "3M", "6M", "1Y", "ALL"]
                    .map(
                      (r) =>
                        `<button type="button" class="seg-item ${
                          state.investorChartRange === r ? "active" : ""
                        }" data-irange="${r}">${r}</button>`
                    )
                    .join("")}
                </div>
              </div>
            </div>
            <div class="tv-chart-wrap investor-chart-height" id="inv-chart-wrap">
              <div id="tv-investor-chart" class="tv-container"></div>
            </div>
          </div>

          <div class="investor-side-stack">
            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Actionable Price Zones</h2>
                  <span class="card-subtitle">ATR-calibrated support, accumulation &amp; risk levels</span>
                </div>
              </div>
              <div class="zones-list">
                <div class="zone-row"><div><strong>Upside Resistance</strong><span>Near-term breakout &amp; trim target</span></div><span class="mono-val zone-val" id="inv-zone-res">$—</span></div>
                <div class="zone-row highlight-acc"><div><strong>Accumulation Zone</strong><span>Favorable staged entry band</span></div><span class="mono-val zone-val positive" id="inv-zone-acc">$— – $—</span></div>
                <div class="zone-row"><div><strong>Primary Support</strong><span>Recent demand floor</span></div><span class="mono-val zone-val" id="inv-zone-sup">$—</span></div>
                <div class="zone-row"><div><strong>Protective Stop</strong><span>Thesis invalidation guardrail</span></div><span class="mono-val zone-val negative" id="inv-zone-stop">$—</span></div>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Fundamentals &amp; Key Ratios</h2>
                  <span class="card-subtitle">Live valuation, profitability &amp; balance sheet</span>
                </div>
              </div>
              <div class="fund-metrics-grid" id="inv-fundamentals-grid"></div>
            </div>
          </div>
        </div>

        <div class="surface-card" id="inv-advanced-strip" ${isAdv ? "" : "hidden"}>
          <div class="card-header">
            <div>
              <h2 class="card-title">Advanced Mode — Technical Telemetry &amp; Extended Multiples</h2>
              <span class="card-subtitle">Point-in-time momentum oscillators, volatility regime, and revenue multiples</span>
            </div>
            <button type="button" class="btn-tonal compact" id="btn-inv-adv-to-quant">
              <svg class="icon-13"><use href="#ic-terminal"></use></svg>
              <span>Open Full T+1 Backtest in Pure Quant Lab</span>
            </button>
          </div>
          <div class="kpi-grid" id="inv-adv-metrics-row" style="padding:12px 15px;"></div>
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
              <h2 class="card-title">10 Quantitative Factor Disciplines on <span id="inv-guru-sym">—</span></h2>
              <span class="card-subtitle">Evaluated across 10 pure mathematical factor frameworks (Quality Moat, Deep Value, GARP, Macro Trend, ROC Inflection, Margin Scale, Dividend Yield, Min-Variance, OU Mean-Reversion &amp; All-Weather)</span>
            </div>
            <a href="/institutions" class="btn-tonal compact" data-route="institutions">Open Live SEC 13F &amp; Factor Hub</a>
          </div>
          <div class="guru-mini-grid" id="inv-guru-mini-grid"></div>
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
      </section>
    `;
  }

  function applyChartRange(code) {
    state.investorChartRange = code;
    document
      .querySelectorAll("#inv-chart-range .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.irange === code));

    const candles = state.investorDossier?.candles;
    if (!chart || !candles || candles.length === 0) return;

    if (code === "ALL") {
      chart.timeScale().fitContent();
      return;
    }
    const lastTs = candles[candles.length - 1].timestamp;
    const days = code === "1M" ? 31 : code === "3M" ? 92 : code === "6M" ? 183 : 366;
    const cutoff = lastTs - days * 86400;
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
    $("inv-chart-title").textContent = `${d.symbol} — Daily Price Structure & Key Levels`;
    candleSeries.applyOptions({
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    candleSeries.setData(
      d.candles.map((c) => ({
        time: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );
    sma50.setData((d.sma_50_series || []).map(([time, value]) => ({ time, value })));
    sma120.setData((d.sma_120_series || []).map(([time, value]) => ({ time, value })));
    sma50.applyOptions({ visible: state.investorShowTrends });
    sma120.applyOptions({ visible: state.investorShowTrends });

    for (const pl of priceLines) {
      try {
        candleSeries.removePriceLine(pl);
      } catch (_) {}
    }
    priceLines = [
      candleSeries.createPriceLine({
        price: d.price_zones.resistance_level,
        color: "#7aa7f7",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: "RESISTANCE",
      }),
      candleSeries.createPriceLine({
        price: d.price_zones.support_level,
        color: posHex(),
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: "SUPPORT",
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
    applyChartRange(state.investorChartRange);
  }

  function renderDossier(d) {
    if (!d || !$("inv-symbol")) return;
    const f = d.fundamentals || {};

    $("inv-kind-badge").textContent = d.security_kind;
    $("inv-universe-badge").textContent = d.universe;
    $("inv-issuer-badge").textContent = d.issuer_or_industry;

    const earnEl = $("inv-earnings-badge");
    if (f.next_earnings_date) {
      earnEl.hidden = false;
      earnEl.textContent = `Next Earnings: ${f.next_earnings_date}`;
    } else if (f.div_ex_date) {
      earnEl.hidden = false;
      earnEl.textContent = `Ex-Div Date: ${f.div_ex_date}`;
    } else {
      earnEl.hidden = true;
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
      const hVal = (d.hurst_exponent ?? 0.5).toFixed(2);
      const erVal = (d.efficiency_ratio ?? 0.35).toFixed(2);
      $("inv-fractal-chip").textContent = `H ${hVal} · ER ${erVal}`;
    }

    $("inv-52w-low").textContent = fmtPrice(d.low_52w);
    $("inv-52w-high").textContent = fmtPrice(d.high_52w);
    $("inv-52w-pct-label").textContent = `${d.range_52w_pct.toFixed(0)}% of 52-Week Range`;
    $("inv-52w-fill").style.width = `${d.range_52w_pct.toFixed(1)}%`;
    $("inv-52w-thumb").style.left = `${d.range_52w_pct.toFixed(1)}%`;

    const isBuy = d.overall_verdict.includes("BUY");
    const isBad = d.overall_verdict === "CAUTIOUS" || d.overall_verdict === "AVOID";
    $("inv-verdict-card").className = `dossier-verdict-box ${
      isBuy ? "verdict-buy" : isBad ? "verdict-cautious" : "verdict-hold"
    }`;
    $("inv-overall-score").textContent = `${d.overall_score.toFixed(0)} / 100`;
    $("inv-overall-verdict").textContent = d.overall_verdict;
    $("inv-overall-verdict").className = `verdict-banner-label ${isBuy ? "positive" : isBad ? "negative" : ""}`;
    $("inv-headline-thesis").textContent = d.headline_thesis;
    $("inv-pin-label").textContent = state.watchlist.includes(d.symbol)
      ? "Pinned in Watchlist"
      : "Pin to Watchlist";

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

    const pz = d.price_zones;
    $("inv-zone-res").textContent = fmtPrice(pz.resistance_level);
    $("inv-zone-acc").textContent = `${fmtPrice(pz.accumulation_low)} – ${fmtPrice(pz.accumulation_high)}`;
    $("inv-zone-sup").textContent = fmtPrice(pz.support_level);
    $("inv-zone-stop").textContent = fmtPrice(pz.protective_stop);

    const isFund =
      d.security_kind === "Mutual Fund" ||
      d.security_kind === "Exchange-Traded Fund" ||
      d.security_kind === "Passive ETF";
    const isCrypto = d.security_kind === "Digital Asset";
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
          ["Trailing / Fwd P/E", f.trailing_pe != null || f.forward_pe != null ? `${f.trailing_pe != null ? f.trailing_pe.toFixed(1) : "—"}x / ${f.forward_pe != null ? f.forward_pe.toFixed(1) : "—"}x` : "—"],
          ["Implied Fwd EPS Growth", d.implied_eps_growth_pct != null ? fmtPct(d.implied_eps_growth_pct) : "—"],
          ["GARP PEG Ratio", d.peg_ratio != null ? `${d.peg_ratio.toFixed(2)}x` : "—"],
          ["Gross / Net Margin", f.gross_margin_pct != null || f.net_margin_pct != null ? `${f.gross_margin_pct != null ? f.gross_margin_pct.toFixed(1) : "—"}% / ${f.net_margin_pct != null ? f.net_margin_pct.toFixed(1) : "—"}%` : "—"],
          ["Return on Equity (ROE)", f.roe_pct != null ? `${f.roe_pct.toFixed(1)}%` : "—"],
          ["Debt / Equity", f.debt_to_equity_pct != null ? `${f.debt_to_equity_pct.toFixed(1)}%` : "—"],
          ["Dividend Yield & Beta", `${f.dividend_yield_pct != null ? `${f.dividend_yield_pct.toFixed(2)}%` : "0.00%"} · Beta ${f.beta != null ? f.beta.toFixed(2) : "—"}`],
        ];

    $("inv-fundamentals-grid").innerHTML = fundItems
      .map(([label, val]) => `<div class="fund-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(val)}</strong></div>`)
      .join("");

    $("inv-adv-metrics-row").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Regime Classification</div><div class="kpi-value" style="font-size:15px">${escapeHtml(d.regime_label)}</div><div class="kpi-sub">Point-in-time structural state</div></div>
      <div class="kpi-card"><div class="kpi-label">Wilder RSI (14)</div><div class="kpi-value" style="font-size:15px">${d.rsi_14.toFixed(1)}</div><div class="kpi-sub">${d.rsi_14 >= 70 ? "Overbought momentum" : d.rsi_14 <= 34 ? "Oversold setup" : "Balanced momentum"}</div></div>
      <div class="kpi-card"><div class="kpi-label">Fractal Hurst, Kaufman ER &amp; OU</div><div class="kpi-value" style="font-size:15px">H ${(d.hurst_exponent ?? 0.5).toFixed(2)} · ER ${(d.efficiency_ratio ?? 0.35).toFixed(2)} · ${(d.half_life_bars ?? 40).toFixed(0)}B</div><div class="kpi-sub">${(d.hurst_exponent ?? 0.5) >= 0.54 ? "Persistent fractal trend" : (d.hurst_exponent ?? 0.5) <= 0.46 ? "Anti-persistent reversion" : "Balanced efficiency walk"}</div></div>
      <div class="kpi-card"><div class="kpi-label">Annualized Volatility</div><div class="kpi-value" style="font-size:15px">${d.annualized_volatility_pct.toFixed(1)}%</div><div class="kpi-sub">30-session realized sigma</div></div>
      <div class="kpi-card"><div class="kpi-label">Price / Sales (TTM / Fwd)</div><div class="kpi-value" style="font-size:15px">${f.price_to_sales != null ? `${f.price_to_sales.toFixed(2)}x` : "—"} / ${f.forward_price_to_sales != null ? `${f.forward_price_to_sales.toFixed(2)}x` : "—"}</div><div class="kpi-sub">Revenue TTM: ${escapeHtml(f.revenue_ttm || "—")}</div></div>
      <div class="kpi-card"><div class="kpi-label">EPS (Trailing / Forward)</div><div class="kpi-value" style="font-size:15px">${f.trailing_eps != null ? `$${f.trailing_eps.toFixed(2)}` : "—"} &rarr; ${f.forward_eps != null ? `$${f.forward_eps.toFixed(2)}` : "—"}</div><div class="kpi-sub">Consensus earnings trajectory</div></div>
    `;

    $("inv-bull-list").innerHTML = (d.bull_case || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
    $("inv-bear-list").innerHTML = (d.bear_risks || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");

    $("inv-guru-sym").textContent = d.symbol;
    const guruWrap = $("inv-guru-mini-grid");
    guruWrap.innerHTML = "";
    for (const g of d.factor_disciplines || []) {
      const bCls = g.conviction_score >= 75 ? "badge-pass" : g.conviction_score >= 55 ? "badge-warn" : "badge-fail";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "guru-mini-card";
      btn.innerHTML = `
        <div class="gmc-top"><span class="gmc-name">${escapeHtml(g.title)}</span><span class="gmc-score">${g.conviction_score.toFixed(0)}</span></div>
        <span class="gmc-style">${escapeHtml(g.category)}</span>
        <span class="badge ${bCls}">${escapeHtml(g.verdict)}</span>
      `;
      btn.addEventListener("click", async () => {
        state.selectedDisciplineId = g.id;
        await navigateTo("institutions");
      });
      guruWrap.appendChild(btn);
    }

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
            <a class="news-card" href="${escapeHtml(n.url)}" target="_blank" rel="noopener noreferrer">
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
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = template();
      const LWC = getLwc();
      const chartEl = $("tv-investor-chart");
      chart = LWC.createChart(chartEl, tvThemeOptions(true));
      candleSeries = chart.addSeries(LWC.CandlestickSeries, {
        upColor: posHex(),
        downColor: negHex(),
        borderUpColor: posHex(),
        borderDownColor: negHex(),
        wickUpColor: posHex(),
        wickDownColor: negHex(),
      });
      sma50 = chart.addSeries(LWC.LineSeries, {
        color: "#38bdf8",
        lineWidth: 1.9,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      sma120 = chart.addSeries(LWC.LineSeries, {
        color: "#f59e0b",
        lineWidth: 1.8,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
      });

      detachPinch = attachTwoFingerPinchZoom(
        chartEl,
        () => chart,
        () => state.investorDossier?.candles?.length || 0
      );

      onResize = () => {
        if (chart && chartEl.clientWidth > 0 && chartEl.clientHeight > 0) {
          chart.resize(chartEl.clientWidth, chartEl.clientHeight);
        }
      };
      window.addEventListener("resize", onResize);

      $("btn-inv-pin-watch").addEventListener("click", () => {
        toggleWatchlistPin(state.symbol);
        showToast(
          state.watchlist.includes(state.symbol)
            ? `Pinned ${state.symbol} to Watchlist`
            : `Removed ${state.symbol} from Watchlist`
        );
      });
      $("btn-inv-add-portfolio").addEventListener("click", () => {
        addSymbolToPortfolio(state.symbol);
        showToast(`Added ${state.symbol} to Portfolio basket`);
      });
      $("btn-inv-open-masters").addEventListener("click", () => navigateTo("institutions"));
      $("btn-inv-open-quant").addEventListener("click", async () => {
        await setExperienceMode("quant", { navigateIfHidden: false });
        await navigateTo("terminal", { symbol: state.symbol });
      });
      $("btn-inv-adv-to-quant").addEventListener("click", async () => {
        await setExperienceMode("quant", { navigateIfHidden: false });
        await navigateTo("terminal", { symbol: state.symbol });
      });
      $("cb-inv-trendlines").addEventListener("change", (e) => {
        state.investorShowTrends = e.target.checked;
        sma50?.applyOptions({ visible: state.investorShowTrends });
        sma120?.applyOptions({ visible: state.investorShowTrends });
      });
      outlet.querySelectorAll("#inv-chart-range .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => applyChartRange(btn.dataset.irange));
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "theme" && chart && state.investorDossier) {
          chart.applyOptions(tvThemeOptions(true));
          populateChart(state.investorDossier);
        }
        if (topic === "watchlist" && $("inv-pin-label")) {
          $("inv-pin-label").textContent = state.watchlist.includes(state.symbol)
            ? "Pinned in Watchlist"
            : "Pin to Watchlist";
        }
        if (topic === "experience_mode") {
          const adv = state.experienceMode !== "investor";
          if ($("inv-advanced-strip")) $("inv-advanced-strip").hidden = !adv;
          if ($("btn-inv-open-quant")) $("btn-inv-open-quant").hidden = !adv;
        }
      });

      if (state.investorDossier?.symbol === state.symbol) {
        renderDossier(state.investorDossier);
      } else {
        try {
          const d = await executeInvestorDossier();
          renderDossier(d);
        } catch (err) {
          if ($("inv-headline-thesis")) {
            $("inv-headline-thesis").textContent = `Research load error: ${err.message || err}`;
          }
        }
      }
      requestAnimationFrame(onResize);
    },

    async onSymbolChange() {
      const d = await executeInvestorDossier();
      renderDossier(d);
    },

    unmount() {
      if (detachPinch) detachPinch();
      if (unsubStore) unsubStore();
      if (onResize) window.removeEventListener("resize", onResize);
      if (chart) {
        chart.remove();
        chart = null;
      }
    },
  };
}
