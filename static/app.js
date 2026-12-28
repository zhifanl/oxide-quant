(() => {
  const state = {
    activeTab: "lab",
    catalog: null,
    symbol: "BTC-USD",
    timeframe: "1h",
    limit: 360,
    seed: null,
    strategyId: "regime_ensemble",
    zoomBars: 180,
    tradeFilter: "all",
    backtestResult: null,
    arenaResult: null,
    liveSnapshot: null,
    hoverPriceIdx: null,
    hoverEquityIdx: null,
    liveTimer: null,
  };

  const STRAT_COLORS = {
    regime_ensemble: "#10b981",
    ema_regime: "#38bdf8",
    bb_rsi_reversion: "#a78bfa",
    donchian_turtle: "#f59e0b",
  };

  const $ = (id) => document.getElementById(id);

  const fmtUsd = (v, digits = 2) => {
    if (v == null || Number.isNaN(v)) return "—";
    const sign = v < 0 ? "-" : "";
    return `${sign}$${Math.abs(v).toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}`;
  };

  const fmtPrice = (v) => {
    if (v == null || Number.isNaN(v)) return "—";
    const digits = v >= 1000 ? 2 : v >= 10 ? 3 : 4;
    return `$${v.toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}`;
  };

  const fmtPct = (v, plus = true) => {
    if (v == null || Number.isNaN(v)) return "—";
    const sign = plus && v > 0 ? "+" : "";
    return `${sign}${v.toFixed(2)}%`;
  };

  const fmtTime = (ts) => {
    if (!ts) return "—";
    const d = new Date(ts * 1000);
    return d.toLocaleString("en-US", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  };

  function readParamsFromUI() {
    return {
      fast_period: Number($("param-fast-ema").value),
      slow_period: Math.max(Number($("param-slow-ema").value), Number($("param-fast-ema").value) + 5),
      regime_period: 120,
      rsi_period: 14,
      rsi_oversold: Number($("param-rsi-os").value),
      rsi_overbought: Number($("param-rsi-ob").value),
      bb_period: 20,
      bb_std_dev: Number($("param-bb-std").value),
      donchian_period: Number($("param-donchian").value),
      adx_period: 14,
      adx_trend_threshold: Number($("param-adx").value),
    };
  }

  function readRiskFromUI() {
    const fee = Number($("param-fee-bps").value);
    return {
      initial_capital: Number($("param-capital").value),
      risk_per_trade_pct: Number($("param-risk-pct").value),
      max_position_pct: 95.0,
      atr_period: 14,
      atr_stop_mult: Number($("param-atr-mult").value),
      take_profit_atr_mult: 4.5,
      fee_bps: fee,
      slippage_bps: fee > 0 ? 2.0 : 0.0,
    };
  }

  function syncSliderLabels() {
    $("val-capital").textContent = fmtUsd(Number($("param-capital").value), 0);
    $("val-risk-pct").textContent = `${Number($("param-risk-pct").value).toFixed(2)}%`;
    $("val-atr-mult").textContent = `${Number($("param-atr-mult").value).toFixed(1)}x ATR`;
    const fee = Number($("param-fee-bps").value);
    $("val-fee-bps").textContent = `${fee} + ${fee > 0 ? 2 : 0} bps`;
    $("val-ema").textContent = `${$("param-fast-ema").value} / ${$("param-slow-ema").value}`;
    $("val-rsi-thresh").textContent = `${$("param-rsi-os").value} / ${$("param-rsi-ob").value}`;
    $("val-bb-std").textContent = `${Number($("param-bb-std").value).toFixed(1)}σ`;
    $("val-donchian").textContent = `${$("param-donchian").value} bars`;
    $("val-adx").textContent = $("param-adx").value;
  }

  async function init() {
    bindEvents();
    syncSliderLabels();

    const res = await fetch("/api/catalog");
    state.catalog = await res.json();

    renderSymbolOptions();
    renderStrategyCards();

    await Promise.all([runBacktest(), pollLiveStatus()]);

    // Poll live bot telemetry continuously so nav pill & live view stay fresh
    state.liveTimer = setInterval(pollLiveStatus, 1000);
    window.addEventListener("resize", () => requestAnimationFrame(redrawAllCharts));
  }

  function renderSymbolOptions() {
    const sel = $("select-symbol");
    sel.innerHTML = "";
    for (const item of state.catalog.symbols) {
      const opt = document.createElement("option");
      opt.value = item.symbol;
      opt.textContent = `${item.symbol} — ${item.name} [${item.kind}]`;
      if (item.symbol === state.symbol) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  function renderStrategyCards() {
    const wrap = $("strategy-cards");
    wrap.innerHTML = "";
    for (const strat of state.catalog.strategies) {
      const card = document.createElement("div");
      card.className = `strat-card ${strat.id === state.strategyId ? "selected" : ""}`;
      card.innerHTML = `
        <div class="strat-card-top">
          <div class="strat-name">${strat.name}</div>
          <div class="strat-Blueprint-dot"></div>
        </div>
        <div class="strat-cat">${strat.category}</div>
      `;
      card.addEventListener("click", async () => {
        state.strategyId = strat.id;
        renderStrategyCards();
        if (state.activeTab === "lab") {
          await runBacktest();
        } else if (state.activeTab === "live") {
          await sendLiveControl({ action: "configure", strategy_id: state.strategyId });
        }
      });
      wrap.appendChild(card);

      if (strat.id === state.strategyId) {
        $("bp-entry").textContent = strat.entry_rule;
        $("bp-exit").textContent = strat.exit_rule;
        $("bp-profile").textContent = strat.expected_profile;
      }
    }
  }

  function bindEvents() {
    // Mode Tabs
    document.querySelectorAll(".mode-tab").forEach((btn) => {
      btn.addEventListener("click", async () => {
        document.querySelectorAll(".mode-tab").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-view").forEach((v) => v.classList.remove("active"));
        btn.classList.add("active");
        state.activeTab = btn.dataset.tab;
        $(`view-${state.activeTab}`).classList.add("active");

        if (state.activeTab === "arena" && !state.arenaResult) {
          await runArenaComparison();
        }
        requestAnimationFrame(redrawAllCharts);
      });
    });

    $("select-symbol").addEventListener("change", async (e) => {
      state.symbol = e.target.value;
      state.seed = null;
      await triggerActiveRefresh(true);
    });

    $("select-limit").addEventListener("change", async (e) => {
      state.limit = Number(e.target.value);
      await triggerActiveRefresh(false);
    });

    $("btn-new-seed").addEventListener("click", async () => {
      if (!state.symbol.startsWith("QUANT-")) {
        state.symbol = "QUANT-MULTI";
        $("select-symbol").value = "QUANT-MULTI";
      }
      state.seed = Math.floor(Math.random() * 900000) + 1000;
      await triggerActiveRefresh(false);
    });

    document.querySelectorAll("#tf-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        document.querySelectorAll("#tf-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.timeframe = btn.dataset.tf;
        await triggerActiveRefresh(true);
      });
    });

    document.querySelectorAll("#zoom-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#zoom-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.zoomBars = Number(btn.dataset.zoom);
        state.hoverPriceIdx = null;
        drawLabCharts();
      });
    });

    document.querySelectorAll("#trade-filter-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#trade-filter-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.tradeFilter = btn.dataset.filter;
        renderBlotterTable();
      });
    });

    // Sliders
    const sliderIds = [
      "param-capital",
      "param-risk-pct",
      "param-atr-mult",
      "param-fee-bps",
      "param-fast-ema",
      "param-slow-ema",
      "param-rsi-os",
      "param-rsi-ob",
      "param-bb-std",
      "param-donchian",
      "param-adx",
    ];
    sliderIds.forEach((id) => {
      $(id).addEventListener("input", syncSliderLabels);
      $(id).addEventListener("change", () => triggerActiveRefresh(false));
    });

    $("btn-reset-params").addEventListener("click", async () => {
      $("param-capital").value = 10000;
      $("param-risk-pct").value = 1.5;
      $("param-atr-mult").value = 2.2;
      $("param-fee-bps").value = 5;
      $("param-fast-ema").value = 20;
      $("param-slow-ema").value = 50;
      $("param-rsi-os").value = 32;
      $("param-rsi-ob").value = 68;
      $("param-bb-std").value = 2.0;
      $("param-donchian").value = 20;
      $("param-adx").value = 23;
      syncSliderLabels();
      await triggerActiveRefresh(false);
    });

    $("btn-run-primary").addEventListener("click", () => triggerActiveRefresh(true));
    $("btn-refresh-arena").addEventListener("click", runArenaComparison);

    // Live Bot Controls
    $("btn-live-toggle").addEventListener("click", async () => {
      const running = state.liveSnapshot && state.liveSnapshot.running;
      await sendLiveControl({
        action: running ? "pause" : "start",
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
      });
    });

    $("btn-live-step").addEventListener("click", () =>
      sendLiveControl({
        action: "step",
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
      })
    );

    $("btn-live-flatten").addEventListener("click", () => sendLiveControl({ action: "flatten" }));

    $("btn-live-reset").addEventListener("click", () =>
      sendLiveControl({
        action: "reset",
        symbol: state.symbol,
        timeframe: state.timeframe,
        strategy_id: state.strategyId,
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
      })
    );

    document.querySelectorAll("#live-feed-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        document.querySelectorAll("#live-feed-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        await sendLiveControl({ action: "configure", feed_mode: btn.dataset.feed });
      });
    });

    document.querySelectorAll("#live-speed-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        document.querySelectorAll("#live-speed-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        await sendLiveControl({ action: "configure", speed_multiplier: Number(btn.dataset.speed) });
      });
    });

    // Interactive Canvas Crosshairs
    setupCanvasHover("canvas-price", (ratio) => {
      if (!state.backtestResult) return;
      const slice = getZoomedSlice(state.backtestResult.candles);
      if (!slice.items.length) return;
      state.hoverPriceIdx = Math.min(
        slice.items.length - 1,
        Math.max(0, Math.floor(ratio * slice.items.length))
      );
      drawLabCharts();
    }, () => {
      state.hoverPriceIdx = null;
      drawLabCharts();
    });

    setupCanvasHover("canvas-equity", (ratio) => {
      if (!state.backtestResult) return;
      const eq = state.backtestResult.equity_curve;
      if (!eq.length) return;
      state.hoverEquityIdx = Math.min(eq.length - 1, Math.max(0, Math.floor(ratio * eq.length)));
      drawEquityChart();
    }, () => {
      state.hoverEquityIdx = null;
      drawEquityChart();
    });
  }

  function setupCanvasHover(canvasId, onMove, onLeave) {
    const canvas = $(canvasId);
    canvas.addEventListener("mousemove", (e) => {
      const rect = canvas.getBoundingClientRect();
      const padL = 12;
      const padR = 68;
      const plotW = Math.max(10, rect.width - padL - padR);
      const ratio = (e.clientX - rect.left - padL) / plotW;
      onMove(Math.max(0, Math.min(0.9999, ratio)));
    });
    canvas.addEventListener("mouseleave", onLeave);
  }

  async function triggerActiveRefresh(syncLiveSymbol) {
    if (state.activeTab === "lab") {
      await runBacktest();
      state.arenaResult = null;
    } else if (state.activeTab === "arena") {
      await runArenaComparison();
    } else if (state.activeTab === "live") {
      await sendLiveControl({
        action: syncLiveSymbol ? "configure" : "configure",
        symbol: state.symbol,
        timeframe: state.timeframe,
        strategy_id: state.strategyId,
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
      });
    }
  }

  async function runBacktest() {
    const btn = $("btn-run-primary");
    const prevLabel = btn.textContent;
    btn.textContent = "⏳ Computing Backtest…";

    try {
      const res = await fetch("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: state.symbol,
          timeframe: state.timeframe,
          limit: state.limit,
          seed: state.seed,
          strategy_id: state.strategyId,
          params: readParamsFromUI(),
          risk: readRiskFromUI(),
        }),
      });
      state.backtestResult = await res.json();
      renderBacktestUI();
    } finally {
      btn.textContent = prevLabel;
    }
  }

  async function runArenaComparison() {
    const btn = $("btn-refresh-arena");
    btn.textContent = "⏳ Benchmarking 4 Strategies…";
    try {
      const res = await fetch("/api/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: state.symbol,
          timeframe: state.timeframe,
          limit: state.limit,
          seed: state.seed,
          params: readParamsFromUI(),
          risk: readRiskFromUI(),
        }),
      });
      state.arenaResult = await res.json();
      renderArenaUI();
    } finally {
      btn.textContent = "↻ Re-Run 4-Way Benchmark";
    }
  }

  async function pollLiveStatus() {
    try {
      const res = await fetch("/api/live/status");
      state.liveSnapshot = await res.json();
      renderLiveStatusUI();
    } catch (_) {
      // Ignore transient network hiccup
    }
  }

  async function sendLiveControl(payload) {
    const res = await fetch("/api/live/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      state.liveSnapshot = await res.json();
      renderLiveStatusUI();
    }
  }

  function renderBacktestUI() {
    const r = state.backtestResult;
    if (!r) return;
    const m = r.metrics;

    $("global-datasource").textContent = `${r.symbol} (${r.timeframe}) · ${r.data_source}`;
    $("lab-price-title").textContent = `${r.symbol} (${r.timeframe}) — ${r.strategy_name}`;

    const lastInd = r.indicators[r.indicators.length - 1];
    if (lastInd) {
      const labelMap = {
        trending_bull: "Trending Bull",
        trending_bear: "Trending Bear",
        ranging: "Ranging / Mean-Rev",
        high_volatility: "High Volatility",
      };
      $("header-regime-val").textContent = `${labelMap[lastInd.regime] || lastInd.regime} (ADX ${
        lastInd.adx ? lastInd.adx.toFixed(1) : "—"
      })`;
    }

    // KPI Cards
    const retEl = $("kpi-return");
    retEl.textContent = `${fmtPct(m.total_return_pct)} (${fmtUsd(m.final_equity, 0)})`;
    retEl.className = `kpi-value ${m.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("kpi-alpha").textContent = `B&H: ${fmtPct(m.benchmark_return_pct)} | Alpha: ${fmtPct(m.alpha_pct)}`;

    const shEl = $("kpi-sharpe");
    shEl.textContent = m.sharpe_ratio.toFixed(2);
    shEl.className = `kpi-value ${m.sharpe_ratio >= 1.0 ? "positive" : m.sharpe_ratio < 0 ? "negative" : ""}`;
    const badge = $("kpi-sharpe-badge");
    if (m.sharpe_ratio >= 1.5) {
      badge.textContent = "INSTITUTIONAL";
      badge.style.color = "#10b981";
    } else if (m.sharpe_ratio >= 0.8) {
      badge.textContent = "ROBUST";
      badge.style.color = "#38bdf8";
    } else if (m.sharpe_ratio >= 0.0) {
      badge.textContent = "MODERATE";
      badge.style.color = "#94a3b8";
    } else {
      badge.textContent = "UNDERWATER";
      badge.style.color = "#fb7185";
    }
    $("kpi-sortino").textContent = `Sortino: ${m.sortino_ratio.toFixed(2)} | CAGR: ${fmtPct(m.cagr_pct)}`;

    $("kpi-dd").textContent = `-${m.max_drawdown_pct.toFixed(2)}%`;
    $("kpi-calmar").textContent = `Calmar Ratio: ${m.calmar_ratio.toFixed(2)}`;

    $("kpi-winrate").textContent = `${m.win_rate_pct.toFixed(1)}%`;
    $("kpi-trades").textContent = `${m.total_trades} trades | Exposure: ${m.exposure_pct.toFixed(0)}%`;

    const pfEl = $("kpi-pf");
    pfEl.textContent = m.profit_factor.toFixed(2);
    pfEl.className = `kpi-value ${m.profit_factor >= 1.25 ? "positive" : m.profit_factor < 1.0 ? "negative" : ""}`;
    $("kpi-expectancy").textContent = `Expectancy: ${fmtUsd(m.expectancy_usd)} / trade`;

    $("kpi-payoff").textContent = `${fmtPct(m.avg_win_pct)} / ${fmtPct(m.avg_loss_pct, false)}`;
    $("kpi-fees").textContent = `Fees & Slippage: ${fmtUsd(m.total_fees_usd)}`;

    renderBlotterTable();
    drawLabCharts();
  }

  function renderBlotterTable() {
    const tbody = $("blotter-tbody");
    tbody.innerHTML = "";
    if (!state.backtestResult) return;

    const trades = [...state.backtestResult.trades].reverse().filter((t) => {
      if (state.tradeFilter === "win") return t.net_pnl > 0;
      if (state.tradeFilter === "loss") return t.net_pnl <= 0;
      return true;
    });

    if (!trades.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#64748b;padding:22px;">No trades matched current filter criteria.</td></tr>`;
      return;
    }

    for (const t of trades) {
      const win = t.net_pnl > 0;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>#${t.id}</td>
        <td>${fmtTime(t.entry_time)}</td>
        <td>${fmtPrice(t.entry_price)} → ${fmtPrice(t.exit_price)}</td>
        <td>${t.quantity.toFixed(4)} (${fmtUsd(t.notional, 0)})</td>
        <td>${t.bars_held}b</td>
        <td><span class="pnl-pill ${win ? "win" : "loss"}">${win ? "+" : ""}${fmtUsd(t.net_pnl)}</span></td>
        <td class="${win ? "positive" : "negative"}">${fmtPct(t.return_pct)}</td>
        <td class="reason-cell">
          <div style="color:#e2e8f0;margin-bottom:2px;">▲ ${escapeHtml(t.entry_reason)}</div>
          <div style="color:#94a3b8;">▼ ${escapeHtml(t.exit_reason)}</div>
        </td>
      `;
      tbody.appendChild(tr);
    }
  }

  function renderArenaUI() {
    const ar = state.arenaResult;
    if (!ar) return;

    $("arena-chart-title").textContent = `${ar.symbol} (${ar.timeframe}) — 4-Strategy Head-to-Head Equity Curves`;

    const leg = $("arena-legend");
    leg.innerHTML = ar.entries
      .map(
        (e) =>
          `<span class="leg-item"><i class="swatch" style="background:${
            STRAT_COLORS[e.strategy_id] || "#38bdf8"
          }"></i>${e.strategy_name} (${fmtPct(e.metrics.total_return_pct)})</span>`
      )
      .concat([
        `<span class="leg-item"><i class="swatch sw-bench"></i>Buy &amp; Hold (${fmtPct(
          ar.benchmark_return_pct
        )})</span>`,
      ])
      .join("");

    const tbody = $("arena-tbody");
    tbody.innerHTML = "";
    ar.entries.forEach((entry, i) => {
      const m = entry.metrics;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><span class="rank-medal ${i === 0 ? "rank-1" : ""}">${i + 1}</span></td>
        <td style="font-family:var(--font-sans);font-weight:650;">
          <span style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px;background:${
            STRAT_COLORS[entry.strategy_id]
          }"></span>${entry.strategy_name}
        </td>
        <td class="${m.total_return_pct >= 0 ? "positive" : "negative"}">${fmtPct(m.total_return_pct)}</td>
        <td class="${m.alpha_pct >= 0 ? "positive" : "negative"}">${fmtPct(m.alpha_pct)}</td>
        <td style="font-weight:700;">${m.sharpe_ratio.toFixed(2)}</td>
        <td>${m.sortino_ratio.toFixed(2)}</td>
        <td class="negative">-${m.max_drawdown_pct.toFixed(2)}%</td>
        <td>${m.win_rate_pct.toFixed(1)}%</td>
        <td>${m.profit_factor.toFixed(2)}</td>
        <td>${m.total_trades}</td>
        <td><button class="ghost-mini load-strat-btn" data-strat="${entry.strategy_id}">Inspect in Lab →</button></td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll(".load-strat-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.strategyId = btn.dataset.strat;
        renderStrategyCards();
        $("tab-btn-lab").click();
        await runBacktest();
      });
    });

    drawArenaChart();
  }

  function renderLiveStatusUI() {
    const s = state.liveSnapshot;
    if (!s) return;

    // Nav pill
    const dot = $("nav-live-dot");
    const pill = $("nav-live-pill");
    dot.classList.toggle("running", s.running);
    pill.classList.toggle("running", s.running);
    pill.textContent = s.running ? "LIVE" : "IDLE";

    // Toolbar
    $("live-orb").classList.toggle("running", s.running);
    const badge = $("live-state-badge");
    badge.textContent = s.running ? "RUNNING" : "PAUSED";
    badge.classList.toggle("running", s.running);

    const toggleBtn = $("btn-live-toggle");
    if (s.running) {
      toggleBtn.textContent = "⏸ Pause Bot";
      toggleBtn.classList.add("paused-state");
    } else {
      toggleBtn.textContent = "▶ Start Live Bot";
      toggleBtn.classList.remove("paused-state");
    }

    $("live-title-symbol").textContent = `${s.symbol} · ${s.timeframe} · ${s.strategy_name}`;
    $("live-spot-price").textContent = fmtPrice(s.last_price);
    $("live-source-label").textContent = `Feed: ${s.data_source}`;

    // Portfolio KPIs
    const eqEl = $("live-equity");
    eqEl.textContent = fmtUsd(s.equity);
    eqEl.className = `kpi-value ${s.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("live-return").textContent = `Return: ${fmtPct(s.total_return_pct)} | Ticks: ${s.ticks_processed}`;

    $("live-cash").textContent = fmtUsd(s.cash);
    const allocPct = s.equity > 0 ? Math.max(0, Math.min(100, ((s.equity - s.cash) / s.equity) * 100)) : 0;
    $("live-alloc-fill").style.width = `${allocPct.toFixed(1)}%`;

    if (s.open_position) {
      const p = s.open_position;
      const distStop = ((s.last_price - p.stop_loss) / s.last_price) * 100;
      $("live-pos-status").textContent = `LONG ${p.quantity.toFixed(4)} @ ${fmtPrice(p.entry_price)}`;
      $("live-pos-status").className = "kpi-value positive";
      $("live-pos-status").style.fontSize = "14px";
      $("live-pos-stop").textContent = `Stop: ${fmtPrice(p.stop_loss)} (-${distStop.toFixed(2)}%) ${
        p.trailing_stop ? "[Trailing]" : ""
      }`;
    } else {
      $("live-pos-status").textContent = "FLAT (100% Cash)";
      $("live-pos-status").className = "kpi-value";
      $("live-pos-status").style.fontSize = "16px";
      $("live-pos-stop").textContent = "Scanning live bars for entry signal…";
    }

    const upnlEl = $("live-upnl");
    upnlEl.textContent = `${s.unrealized_pnl >= 0 ? "+" : ""}${fmtUsd(s.unrealized_pnl)} (${fmtPct(
      s.unrealized_pnl_pct
    )})`;
    upnlEl.className = `kpi-value ${
      s.unrealized_pnl > 0 ? "positive" : s.unrealized_pnl < 0 ? "negative" : ""
    }`;
    $("live-rpnl").textContent = `Realized: ${s.realized_pnl >= 0 ? "+" : ""}${fmtUsd(
      s.realized_pnl
    )} | Win: ${s.win_rate_pct.toFixed(0)}%`;

    $("live-regime").textContent = s.current_regime_label;
    const ind = s.latest_indicator;
    if (ind) {
      if (state.activeTab === "live") {
        $("header-regime-val").textContent = `${s.current_regime_label} (ADX ${
          ind.adx ? ind.adx.toFixed(1) : "—"
        })`;
      }
      $("live-adx-atr").textContent = `ADX: ${ind.adx ? ind.adx.toFixed(1) : "—"} | ATR: ${
        ind.atr ? ind.atr.toFixed(2) : "—"
      }`;
      const rsi = ind.rsi ?? 50;
      const z = ind.z_score ?? 0;
      $("live-rsi-z").textContent = `RSI ${rsi.toFixed(1)} · Z ${z >= 0 ? "+" : ""}${z.toFixed(2)}σ`;
      $("live-rsi-bar").style.width = `${Math.max(2, Math.min(98, rsi))}%`;
    }

    // Logs
    const logStream = $("live-log-stream");
    logStream.innerHTML = s.logs
      .map(
        (l) =>
          `<div class="log-entry ${l.level}"><span class="log-time">[${fmtTime(
            l.timestamp
          )}]</span>${escapeHtml(l.message)}</div>`
      )
      .join("");

    // Live Trades table
    const tbody = $("live-trades-tbody");
    if (!s.trades.length) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:#64748b;padding:18px;">No completed paper trades in this session yet. Click <b>Start Live Bot</b> or <b>Step +1 Bar</b>!</td></tr>`;
    } else {
      tbody.innerHTML = s.trades
        .map((t) => {
          const win = t.net_pnl > 0;
          return `
            <tr>
              <td>#${t.id}</td>
              <td>${fmtPrice(t.entry_price)} → ${fmtPrice(t.exit_price)}</td>
              <td><span class="pnl-pill ${win ? "win" : "loss"}">${win ? "+" : ""}${fmtUsd(
            t.net_pnl
          )} (${fmtPct(t.return_pct)})</span></td>
              <td class="reason-cell">${escapeHtml(t.exit_reason)}</td>
            </tr>
          `;
        })
        .join("");
    }

    if (state.activeTab === "live") {
      drawLiveCharts();
    }
  }

  /* ========================== CANVAS CHART ENGINE ========================== */

  function prepCanvas(canvasId) {
    const canvas = $(canvasId);
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return null;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, rect.width, rect.height);
    return { ctx, w: rect.width, h: rect.height };
  }

  function getZoomedSlice(arr) {
    if (!state.zoomBars || state.zoomBars <= 0 || arr.length <= state.zoomBars) {
      return { offset: 0, items: arr };
    }
    const offset = arr.length - state.zoomBars;
    return { offset, items: arr.slice(offset) };
  }

  function redrawAllCharts() {
    if (state.activeTab === "lab") drawLabCharts();
    else if (state.activeTab === "arena") drawArenaChart();
    else if (state.activeTab === "live") drawLiveCharts();
  }

  function drawLabCharts() {
    if (!state.backtestResult) return;
    drawCandlestickChart(
      "canvas-price",
      "hud-price",
      state.backtestResult.candles,
      state.backtestResult.indicators,
      state.backtestResult.trades,
      state.strategyId,
      state.zoomBars,
      state.hoverPriceIdx,
      null
    );
    drawEquityChart();
    drawDrawdownRsiChart();
  }

  function drawCandlestickChart(
    canvasId,
    hudId,
    allCandles,
    allIndicators,
    trades,
    strategyId,
    zoomCount,
    hoverIdx,
    openPosition
  ) {
    const surf = prepCanvas(canvasId);
    if (!surf || !allCandles.length) return;
    const { ctx, w, h } = surf;

    const offset = zoomCount && allCandles.length > zoomCount ? allCandles.length - zoomCount : 0;
    const candles = allCandles.slice(offset);
    const indicators = allIndicators.slice(offset);
    const n = candles.length;

    const pad = { top: 22, right: 68, bottom: 24, left: 12 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    // Price bounds including overlays
    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const ind = indicators[i];
      minP = Math.min(minP, c.low);
      maxP = Math.max(maxP, c.high);
      if (ind) {
        if (ind.bb_upper && (strategyId === "bb_rsi_reversion" || strategyId === "regime_ensemble")) {
          maxP = Math.max(maxP, ind.bb_upper);
          minP = Math.min(minP, ind.bb_lower);
        }
        if (ind.donchian_upper && strategyId === "donchian_turtle") {
          maxP = Math.max(maxP, ind.donchian_upper);
          minP = Math.min(minP, ind.donchian_lower);
        }
      }
    }
    if (openPosition) {
      minP = Math.min(minP, openPosition.stop_loss * 0.996);
      maxP = Math.max(maxP, openPosition.entry_price * 1.004);
    }

    const margin = (maxP - minP) * 0.07 || 1;
    minP -= margin;
    maxP += margin;

    const xOf = (i) => pad.left + ((i + 0.5) / n) * plotW;
    const yOf = (p) => pad.top + (1 - (p - minP) / (maxP - minP)) * plotH;

    // Gridlines & Y-axis labels
    ctx.strokeStyle = "rgba(31, 42, 64, 0.55)";
    ctx.lineWidth = 1;
    ctx.font = "10.5px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#64748b";
    for (let g = 0; g <= 4; g++) {
      const y = pad.top + (g / 4) * plotH;
      const val = maxP - (g / 4) * (maxP - minP);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      ctx.fillText(fmtPrice(val), w - pad.right + 6, y + 3.5);
    }

    // Channel Shaded Band (Bollinger or Donchian)
    const showDonchian = strategyId === "donchian_turtle";
    ctx.fillStyle = showDonchian ? "rgba(245, 158, 11, 0.06)" : "rgba(59, 130, 246, 0.06)";
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < n; i++) {
      const up = showDonchian ? indicators[i]?.donchian_upper : indicators[i]?.bb_upper;
      if (up != null) {
        const x = xOf(i);
        const y = yOf(up);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      const low = showDonchian ? indicators[i]?.donchian_lower : indicators[i]?.bb_lower;
      if (low != null) ctx.lineTo(xOf(i), yOf(low));
    }
    if (started) {
      ctx.closePath();
      ctx.fill();
    }

    // Band boundary lines
    drawIndicatorLine(ctx, n, xOf, yOf, (i) =>
      showDonchian ? indicators[i]?.donchian_upper : indicators[i]?.bb_upper,
      "rgba(148, 163, 184, 0.32)", 1, [3, 3]
    );
    drawIndicatorLine(ctx, n, xOf, yOf, (i) =>
      showDonchian ? indicators[i]?.donchian_lower : indicators[i]?.bb_lower,
      "rgba(148, 163, 184, 0.32)", 1, [3, 3]
    );

    // Fast & Slow EMAs
    drawIndicatorLine(ctx, n, xOf, yOf, (i) => indicators[i]?.ema_slow, "#a78bfa", 1.5);
    drawIndicatorLine(ctx, n, xOf, yOf, (i) => indicators[i]?.ema_fast, "#38bdf8", 1.6);

    // Candlesticks
    const barW = Math.max(1.6, Math.min(9, (plotW / n) * 0.66));
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const x = xOf(i);
      const bull = c.close >= c.open;
      const color = bull ? "#10b981" : "#f43f5e";

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x, yOf(c.high));
      ctx.lineTo(x, yOf(c.low));
      ctx.stroke();

      const yOpen = yOf(c.open);
      const yClose = yOf(c.close);
      const top = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.4, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(x - barW / 2, top, barW, bodyH);
    }

    // Active Live Open Position Stop-Loss & Entry Lines
    if (openPosition) {
      // Entry line
      const yEntry = yOf(openPosition.entry_price);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pad.left, yEntry);
      ctx.lineTo(w - pad.right, yEntry);
      ctx.stroke();

      // Stop-loss line
      const yStop = yOf(openPosition.stop_loss);
      ctx.strokeStyle = "#f43f5e";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pad.left, yStop);
      ctx.lineTo(w - pad.right, yStop);
      ctx.stroke();
      ctx.restore();
    }

    // Map trades by timestamp for crisp Buy / Exit markers
    const tsToIdx = new Map();
    candles.forEach((c, idx) => tsToIdx.set(c.timestamp, idx));

    for (const t of trades) {
      if (tsToIdx.has(t.entry_time)) {
        const idx = tsToIdx.get(t.entry_time);
        const x = xOf(idx);
        const y = yOf(candles[idx].low) + 12;
        drawTriangle(ctx, x, y, 5.5, "up", "#10b981");
      }
      if (tsToIdx.has(t.exit_time)) {
        const idx = tsToIdx.get(t.exit_time);
        const x = xOf(idx);
        const y = yOf(candles[idx].high) - 12;
        drawTriangle(ctx, x, y, 5.5, "down", t.net_pnl >= 0 ? "#38bdf8" : "#fb7185");
      }
    }

    // X-axis dates
    ctx.fillStyle = "#64748b";
    const step = Math.max(1, Math.floor(n / 5));
    for (let i = 0; i < n; i += step) {
      const lx = Math.max(pad.left + 4, Math.min(w - pad.right - 74, xOf(i) - 24));
      ctx.fillText(fmtTime(candles[i].timestamp), lx, h - 6);
    }

    // Hover Crosshair & HUD
    const activeIdx = hoverIdx != null && hoverIdx < n ? hoverIdx : n - 1;
    const hc = candles[activeIdx];
    const hi = indicators[activeIdx];
    if (hoverIdx != null && hoverIdx < n) {
      const cx = xOf(hoverIdx);
      ctx.save();
      ctx.strokeStyle = "rgba(226, 232, 240, 0.35)";
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, pad.top);
      ctx.lineTo(cx, h - pad.bottom);
      ctx.stroke();
      ctx.restore();
    }

    if (hudId && hc) {
      const hud = $(hudId);
      if (hud) {
        const rsiTxt = hi?.rsi != null ? `RSI ${hi.rsi.toFixed(1)}` : "";
        const adxTxt = hi?.adx != null ? `ADX ${hi.adx.toFixed(1)}` : "";
        hud.textContent = `${fmtTime(hc.timestamp)} | O ${fmtPrice(hc.open)}  H ${fmtPrice(
          hc.high
        )}  L ${fmtPrice(hc.low)}  C ${fmtPrice(hc.close)} | ${rsiTxt}  ${adxTxt}`;
      }
    }
  }

  function drawEquityChart() {
    const r = state.backtestResult;
    const surf = prepCanvas("canvas-equity");
    if (!surf || !r || !r.equity_curve.length) return;
    const { ctx, w, h } = surf;
    const eq = r.equity_curve;
    const n = eq.length;

    const pad = { top: 18, right: 66, bottom: 22, left: 12 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of eq) {
      minV = Math.min(minV, p.equity, p.benchmark_equity);
      maxV = Math.max(maxV, p.equity, p.benchmark_equity);
    }
    const margin = (maxV - minV) * 0.08 || 100;
    minV -= margin;
    maxV += margin;

    const xOf = (i) => pad.left + (i / Math.max(1, n - 1)) * plotW;
    const yOf = (v) => pad.top + (1 - (v - minV) / (maxV - minV)) * plotH;

    // Grid
    ctx.strokeStyle = "rgba(31, 42, 64, 0.55)";
    ctx.font = "10px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#64748b";
    for (let g = 0; g <= 3; g++) {
      const y = pad.top + (g / 3) * plotH;
      const val = maxV - (g / 3) * (maxV - minV);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      ctx.fillText(fmtUsd(val, 0), w - pad.right + 5, y + 3.5);
    }

    // Benchmark dashed line
    drawIndicatorLine(ctx, n, xOf, yOf, (i) => eq[i].benchmark_equity, "#64748b", 1.4, [4, 4]);

    // Strategy Equity Gradient Fill
    const grad = ctx.createLinearGradient(0, pad.top, 0, h - pad.bottom);
    grad.addColorStop(0, "rgba(16, 185, 129, 0.28)");
    grad.addColorStop(1, "rgba(16, 185, 129, 0.01)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(xOf(0), h - pad.bottom);
    for (let i = 0; i < n; i++) ctx.lineTo(xOf(i), yOf(eq[i].equity));
    ctx.lineTo(xOf(n - 1), h - pad.bottom);
    ctx.closePath();
    ctx.fill();

    drawIndicatorLine(ctx, n, xOf, yOf, (i) => eq[i].equity, "#10b981", 2.1);

    const idx = state.hoverEquityIdx != null ? state.hoverEquityIdx : n - 1;
    const pt = eq[idx];
    if (state.hoverEquityIdx != null) {
      const cx = xOf(idx);
      ctx.strokeStyle = "rgba(226,232,240,0.35)";
      ctx.beginPath();
      ctx.moveTo(cx, pad.top);
      ctx.lineTo(cx, h - pad.bottom);
      ctx.stroke();
    }
    $("hud-equity").textContent = `${fmtTime(pt.timestamp)} | Strategy: ${fmtUsd(
      pt.equity,
      0
    )} vs B&H: ${fmtUsd(pt.benchmark_equity, 0)}`;
  }

  function drawDrawdownRsiChart() {
    const r = state.backtestResult;
    const surf = prepCanvas("canvas-drawdown");
    if (!surf || !r || !r.equity_curve.length) return;
    const { ctx, w, h } = surf;

    const eq = r.equity_curve;
    const inds = r.indicators;
    const n = eq.length;
    const pad = { top: 14, right: 54, bottom: 20, left: 12 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    const topH = plotH * 0.48;
    const botTop = pad.top + plotH * 0.56;
    const botH = plotH * 0.44;

    const maxDd = Math.max(5, ...eq.map((p) => p.drawdown_pct));
    const xOf = (i) => pad.left + (i / Math.max(1, n - 1)) * plotW;
    const yDd = (dd) => pad.top + (dd / maxDd) * topH;

    // Drawdown area
    ctx.fillStyle = "rgba(244, 63, 94, 0.22)";
    ctx.beginPath();
    ctx.moveTo(xOf(0), pad.top);
    for (let i = 0; i < n; i++) ctx.lineTo(xOf(i), yDd(eq[i].drawdown_pct));
    ctx.lineTo(xOf(n - 1), pad.top);
    ctx.closePath();
    ctx.fill();
    drawIndicatorLine(ctx, n, xOf, yDd, (i) => eq[i].drawdown_pct, "#f43f5e", 1.5);

    ctx.font = "10px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#fb7185";
    ctx.fillText("0%", w - pad.right + 6, pad.top + 8);
    ctx.fillText(`-${maxDd.toFixed(1)}%`, w - pad.right + 6, pad.top + topH);

    // RSI Panel (0..100)
    const yRsi = (v) => botTop + (1 - v / 100) * botH;
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.setLineDash([3, 3]);
    [30, 70].forEach((lvl) => {
      ctx.beginPath();
      ctx.moveTo(pad.left, yRsi(lvl));
      ctx.lineTo(w - pad.right, yRsi(lvl));
      ctx.stroke();
    });
    ctx.setLineDash([]);

    drawIndicatorLine(ctx, n, xOf, yRsi, (i) => inds[i]?.rsi, "#f59e0b", 1.4);
    ctx.fillStyle = "#fbbf24";
    ctx.fillText("RSI 70", w - pad.right + 6, yRsi(70) + 3);
    ctx.fillText("RSI 30", w - pad.right + 6, yRsi(30) + 3);
  }

  function drawArenaChart() {
    const ar = state.arenaResult;
    const surf = prepCanvas("canvas-arena");
    if (!surf || !ar || !ar.entries.length) return;
    const { ctx, w, h } = surf;

    const pad = { top: 20, right: 70, bottom: 24, left: 14 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    let minV = Infinity;
    let maxV = -Infinity;
    let n = 0;
    for (const entry of ar.entries) {
      n = Math.max(n, entry.equity_curve.length);
      for (const pt of entry.equity_curve) {
        minV = Math.min(minV, pt.equity, pt.benchmark_equity);
        maxV = Math.max(maxV, pt.equity, pt.benchmark_equity);
      }
    }
    const margin = (maxV - minV) * 0.08 || 100;
    minV -= margin;
    maxV += margin;

    const xOf = (i) => pad.left + (i / Math.max(1, n - 1)) * plotW;
    const yOf = (v) => pad.top + (1 - (v - minV) / (maxV - minV)) * plotH;

    ctx.strokeStyle = "rgba(31, 42, 64, 0.55)";
    ctx.font = "10.5px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#64748b";
    for (let g = 0; g <= 4; g++) {
      const y = pad.top + (g / 4) * plotH;
      const val = maxV - (g / 4) * (maxV - minV);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      ctx.fillText(fmtUsd(val, 0), w - pad.right + 6, y + 3.5);
    }

    // Benchmark curve from first entry
    const benchCurve = ar.entries[0].equity_curve;
    drawIndicatorLine(
      ctx,
      benchCurve.length,
      xOf,
      yOf,
      (i) => benchCurve[i].benchmark_equity,
      "#64748b",
      1.4,
      [5, 4]
    );

    // Each strategy curve
    for (const entry of ar.entries) {
      const color = STRAT_COLORS[entry.strategy_id] || "#38bdf8";
      drawIndicatorLine(
        ctx,
        entry.equity_curve.length,
        xOf,
        yOf,
        (i) => entry.equity_curve[i].equity,
        color,
        2.2
      );
    }
  }

  function drawLiveCharts() {
    const s = state.liveSnapshot;
    if (!s) return;

    drawCandlestickChart(
      "canvas-live-price",
      null,
      s.candles,
      s.indicators,
      s.trades,
      s.strategy_id,
      90,
      null,
      s.open_position
    );

    // Live Equity Chart
    const surf = prepCanvas("canvas-live-equity");
    if (!surf || !s.equity_curve.length) return;
    const { ctx, w, h } = surf;
    const eq = s.equity_curve;
    const n = eq.length;

    const pad = { top: 20, right: 68, bottom: 22, left: 12 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of eq) {
      minV = Math.min(minV, p.equity, p.benchmark_equity);
      maxV = Math.max(maxV, p.equity, p.benchmark_equity);
    }
    const spread = Math.max(50, (maxV - minV) * 0.15);
    minV -= spread;
    maxV += spread;

    const xOf = (i) => pad.left + (i / Math.max(1, n - 1)) * plotW;
    const yOf = (v) => pad.top + (1 - (v - minV) / (maxV - minV)) * plotH;

    ctx.strokeStyle = "rgba(31, 42, 64, 0.55)";
    ctx.font = "10.5px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#64748b";
    for (let g = 0; g <= 3; g++) {
      const y = pad.top + (g / 3) * plotH;
      const val = maxV - (g / 3) * (maxV - minV);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      ctx.fillText(fmtUsd(val, 0), w - pad.right + 5, y + 3.5);
    }

    drawIndicatorLine(ctx, n, xOf, yOf, (i) => eq[i].benchmark_equity, "#64748b", 1.3, [4, 4]);
    drawIndicatorLine(ctx, n, xOf, yOf, (i) => eq[i].equity, "#10b981", 2.2);
  }

  function drawIndicatorLine(ctx, n, xOf, yOf, getter, color, width = 1.5, dash = []) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dash.length) ctx.setLineDash(dash);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < n; i++) {
      const val = getter(i);
      if (val != null && !Number.isNaN(val)) {
        const x = xOf(i);
        const y = yOf(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
    }
    if (started) ctx.stroke();
    ctx.restore();
  }

  function drawTriangle(ctx, x, y, size, dir, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    if (dir === "up") {
      ctx.moveTo(x, y - size);
      ctx.lineTo(x - size, y + size);
      ctx.lineTo(x + size, y + size);
    } else {
      ctx.moveTo(x, y + size);
      ctx.lineTo(x - size, y - size);
      ctx.lineTo(x + size, y - size);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
