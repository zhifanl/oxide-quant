(() => {
  const state = {
    runtimeMode: "detecting", // "server" | "wasm"
    wasm: null,
    wasmBroker: null,
    wasmCandleCache: new Map(),
    wasmLiveLoopTimer: null,
    activeTab: "lab",
    catalog: null,
    symbol: "BTC-USD",
    timeframe: "1h",
    limit: 360,
    seed: null,
    strategyId: "regime_ensemble",
    zoomBars: 200,
    tradeFilter: "all",
    backtestResult: null,
    arenaResult: null,
    liveSnapshot: null,
    hoverPriceIdx: null,
    hoverEquityIdx: null,
    serverPollTimer: null,
  };

  const STRAT_COLORS = {
    regime_ensemble: "#10b981",
    ema_regime: "#38bdf8",
    bb_rsi_reversion: "#a78bfa",
    donchian_turtle: "#f59e0b",
    macd_squeeze: "#ec4899",
  };

  const TF_SECONDS = { "15m": 900, "1h": 3600, "6h": 21600, "1d": 86400 };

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

  /* =================== DUAL RUNTIME ENGINE ADAPTER =================== */

  async function initRuntimeEngine() {
    // 1. Probe Native Rust Axum Server first
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1400);
      const res = await fetch("./api/health", { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const health = await res.json();
        if (health && health.status === "ok") {
          state.runtimeMode = "server";
          const badge = $("runtime-badge");
          badge.textContent = "🦀 NATIVE RUST SERVER";
          badge.classList.remove("wasm");
          const catRes = await fetch("./api/catalog");
          state.catalog = await catRes.json();
          return;
        }
      }
    } catch (_) {
      // Not served by Axum backend; boot Browser WebAssembly Engine
    }

    // 2. Boot Browser Rust WebAssembly Engine (`./pkg/oxide_wasm.js`)
    const wasmMod = await import("./pkg/oxide_wasm.js");
    await wasmMod.default();
    state.wasm = wasmMod;
    state.runtimeMode = "wasm";

    const badge = $("runtime-badge");
    badge.textContent = "⚡ RUST WEBASSEMBLY";
    badge.classList.add("wasm");

    state.catalog = JSON.parse(wasmMod.wasm_catalog_json());

    // Initialize stateful WASM PaperBroker
    const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, 180, null);
    state.wasmBroker = new wasmMod.WasmPaperBroker(
      JSON.stringify({
        symbol: ds.symbol,
        timeframe: ds.timeframe,
        data_source: ds.source,
        candles: ds.candles,
        strategy_id: state.strategyId,
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
      })
    );
    state.liveSnapshot = JSON.parse(state.wasmBroker.snapshot_json());
  }

  async function loadWasmMarketDataset(symbol, timeframe, limit, seed) {
    const upper = symbol.toUpperCase();
    const nowSec = Math.floor(Date.now() / 1000);

    if (upper.startsWith("QUANT-")) {
      const candles = JSON.parse(
        state.wasm.wasm_generate_synthetic_json(
          upper,
          timeframe,
          limit,
          seed != null ? Number(seed) : 0,
          nowSec
        )
      );
      return {
        symbol: upper,
        timeframe,
        source: `Markov Multi-Regime WASM Sim${seed ? ` (seed #${seed})` : ""}`,
        candles,
      };
    }

    const cacheKey = `${upper}:${timeframe}:${limit}`;
    const cached = state.wasmCandleCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 45_000) {
      return cached.dataset;
    }

    try {
      const gran = TF_SECONDS[timeframe] || 3600;
      const batches = Math.min(2, Math.ceil(limit / 300));
      const allRows = [];
      for (let b = 0; b < batches; b++) {
        const endMs = Date.now() - gran * 300 * b * 1000;
        const startMs = endMs - gran * 300 * 1000;
        const url = `https://api.exchange.coinbase.com/products/${upper}/candles?granularity=${gran}&start=${new Date(
          startMs
        ).toISOString()}&end=${new Date(endMs).toISOString()}`;
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const rows = await resp.json();
        allRows.push(...rows);
      }

      const byTs = new Map();
      for (const r of allRows) {
        byTs.set(Math.floor(r[0]), {
          timestamp: Math.floor(r[0]),
          low: r[1],
          high: r[2],
          open: r[3],
          close: r[4],
          volume: r[5],
        });
      }
      let candles = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
      if (candles.length > limit) {
        candles = candles.slice(candles.length - limit);
      }
      if (candles.length >= 100) {
        const dataset = {
          symbol: upper,
          timeframe,
          source: "Coinbase Exchange Live Feed (Browser → Rust WASM)",
          candles,
        };
        state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset });
        return dataset;
      }
    } catch (_) {
      // Fallback to calibrated Rust WASM synthetic feed
    }

    const candles = JSON.parse(
      state.wasm.wasm_generate_synthetic_json(
        upper,
        timeframe,
        limit,
        seed != null ? Number(seed) : 0,
        nowSec
      )
    );
    return {
      symbol: upper,
      timeframe,
      source: "Calibrated WASM Market Simulator (offline fallback)",
      candles,
    };
  }

  /* =================== UI STATE & CONTROLS =================== */

  function readParamsFromUI() {
    const fast = Number($("param-fast-ema").value);
    const slow = Math.max(Number($("param-slow-ema").value), fast + 5);
    return {
      fast_period: fast,
      slow_period: slow,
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
      max_drawdown_circuit_breaker_pct: Number($("param-kill-dd").value),
    };
  }

  function syncSliderLabels() {
    $("val-capital").textContent = fmtUsd(Number($("param-capital").value), 0);
    $("val-risk-pct").textContent = `${Number($("param-risk-pct").value).toFixed(2)}%`;
    $("val-atr-mult").textContent = `${Number($("param-atr-mult").value).toFixed(1)}x ATR`;
    $("val-kill-dd").textContent = `${$("param-kill-dd").value}%`;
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

    try {
      await initRuntimeEngine();
    } catch (err) {
      $("global-datasource").textContent = `Engine boot error: ${err.message || err}`;
      return;
    }

    renderSymbolOptions();
    renderStrategyCards();

    await runBacktest();
    if (state.runtimeMode === "server") {
      await pollLiveStatus();
      state.serverPollTimer = setInterval(pollLiveStatus, 1000);
    } else {
      renderLiveStatusUI();
    }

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
        if (state.activeTab === "lab" || state.activeTab === "risk") {
          await runBacktest();
        } else if (state.activeTab === "live") {
          await sendLiveControl({ action: "configure", strategy_id: state.strategyId });
        }
      });
      wrap.appendChild(card);

      if (strat.id === state.strategyId) {
        $("bp-summary").textContent = strat.summary;
        $("bp-entry").textContent = strat.entry_rule;
        $("bp-exit").textContent = strat.exit_rule;
        $("bp-profile").textContent = strat.expected_profile;
      }
    }
  }

  function bindEvents() {
    // Tabs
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

    // Guide Modal
    $("btn-open-guide").addEventListener("click", () => $("guide-modal").classList.add("open"));
    $("btn-close-guide").addEventListener("click", () => $("guide-modal").classList.remove("open"));
    $("guide-modal").addEventListener("click", (e) => {
      if (e.target === $("guide-modal")) $("guide-modal").classList.remove("open");
    });

    // Exports
    $("btn-export-csv").addEventListener("click", exportBlotterCsv);
    $("btn-export-json").addEventListener("click", exportTearsheetJson);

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

    const sliderIds = [
      "param-capital",
      "param-risk-pct",
      "param-atr-mult",
      "param-kill-dd",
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
      $("param-kill-dd").value = 22;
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

    setupCanvasHover(
      "canvas-price",
      (ratio) => {
        if (!state.backtestResult) return;
        const slice = getZoomedSlice(state.backtestResult.candles);
        if (!slice.items.length) return;
        state.hoverPriceIdx = Math.min(
          slice.items.length - 1,
          Math.max(0, Math.floor(ratio * slice.items.length))
        );
        drawLabCharts();
      },
      () => {
        state.hoverPriceIdx = null;
        drawLabCharts();
      }
    );

    setupCanvasHover(
      "canvas-equity",
      (ratio) => {
        if (!state.backtestResult) return;
        const eq = state.backtestResult.equity_curve;
        if (!eq.length) return;
        state.hoverEquityIdx = Math.min(eq.length - 1, Math.max(0, Math.floor(ratio * eq.length)));
        drawEquityChart();
      },
      () => {
        state.hoverEquityIdx = null;
        drawEquityChart();
      }
    );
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

  async function triggerActiveRefresh() {
    if (state.activeTab === "lab" || state.activeTab === "risk") {
      await runBacktest();
      state.arenaResult = null;
    } else if (state.activeTab === "arena") {
      await runArenaComparison();
      await runBacktest();
    } else if (state.activeTab === "live") {
      await sendLiveControl({
        action: "configure",
        symbol: state.symbol,
        timeframe: state.timeframe,
        strategy_id: state.strategyId,
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
      });
    }
  }

  /* =================== ENGINE CALLS (SERVER OR WASM) =================== */

  async function runBacktest() {
    const btn = $("btn-run-primary");
    const prevLabel = btn.textContent;
    btn.textContent = "⏳ Computing…";

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();

      if (state.runtimeMode === "server") {
        const res = await fetch("./api/backtest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: state.symbol,
            timeframe: state.timeframe,
            limit: state.limit,
            seed: state.seed,
            strategy_id: state.strategyId,
            params,
            risk,
          }),
        });
        state.backtestResult = await res.json();
      } else {
        const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit, state.seed);
        const outJson = state.wasm.wasm_run_backtest_json(
          JSON.stringify({
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            data_source: ds.source,
            candles: ds.candles,
            strategy_id: state.strategyId,
            params,
            risk,
          })
        );
        state.backtestResult = JSON.parse(outJson);
      }

      renderBacktestUI();
      renderRiskLabUI();
    } finally {
      btn.textContent = prevLabel;
    }
  }

  async function runArenaComparison() {
    const btn = $("btn-refresh-arena");
    btn.textContent = "⏳ Benchmarking 5 Models…";
    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();

      if (state.runtimeMode === "server") {
        const res = await fetch("./api/compare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: state.symbol,
            timeframe: state.timeframe,
            limit: state.limit,
            seed: state.seed,
            params,
            risk,
          }),
        });
        state.arenaResult = await res.json();
      } else {
        const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit, state.seed);
        const outJson = state.wasm.wasm_compare_strategies_json(
          JSON.stringify({
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            data_source: ds.source,
            candles: ds.candles,
            params,
            risk,
          })
        );
        state.arenaResult = JSON.parse(outJson);
      }
      renderArenaUI();
    } finally {
      btn.textContent = "↻ Re-Run 5-Way Benchmark";
    }
  }

  async function pollLiveStatus() {
    if (state.runtimeMode !== "server") return;
    try {
      const res = await fetch("./api/live/status");
      state.liveSnapshot = await res.json();
      renderLiveStatusUI();
    } catch (_) {
      // Ignore transient network hiccup
    }
  }

  async function sendLiveControl(payload) {
    if (state.runtimeMode === "server") {
      const res = await fetch("./api/live/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        state.liveSnapshot = await res.json();
        renderLiveStatusUI();
      }
      return;
    }

    // Browser WASM Stateful PaperBroker control
    if (!state.wasmBroker) return;
    const cur = state.liveSnapshot;
    const symChanged = payload.symbol && payload.symbol.toUpperCase() !== cur.symbol;
    const tfChanged = payload.timeframe && payload.timeframe !== cur.timeframe;

    if (payload.action === "reset" || ((payload.action === "configure") && (symChanged || tfChanged))) {
      const nextSym = (payload.symbol || cur.symbol).toUpperCase();
      const nextTf = payload.timeframe || cur.timeframe;
      const ds = await loadWasmMarketDataset(nextSym, nextTf, 180, null);
      const snap = state.wasmBroker.reload_market(
        JSON.stringify({
          symbol: ds.symbol,
          timeframe: ds.timeframe,
          data_source: ds.source,
          candles: ds.candles,
          strategy_id: payload.strategy_id || cur.strategy_id,
          params: payload.params || readParamsFromUI(),
          risk: payload.risk || readRiskFromUI(),
        })
      );
      state.liveSnapshot = JSON.parse(snap);
    } else {
      if (
        payload.strategy_id ||
        payload.feed_mode ||
        payload.speed_multiplier ||
        payload.params ||
        payload.risk
      ) {
        state.liveSnapshot = JSON.parse(state.wasmBroker.configure(JSON.stringify(payload)));
      }
      if (payload.action === "start") {
        state.liveSnapshot = JSON.parse(state.wasmBroker.set_running(true));
      } else if (payload.action === "pause") {
        state.liveSnapshot = JSON.parse(state.wasmBroker.set_running(false));
      } else if (payload.action === "step") {
        state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(true));
      } else if (payload.action === "flatten") {
        state.liveSnapshot = JSON.parse(state.wasmBroker.flatten());
      }
    }

    syncWasmLiveTimer();
    renderLiveStatusUI();
  }

  function syncWasmLiveTimer() {
    if (state.wasmLiveLoopTimer) {
      clearTimeout(state.wasmLiveLoopTimer);
      state.wasmLiveLoopTimer = null;
    }
    if (!state.liveSnapshot || !state.liveSnapshot.running || !state.wasmBroker) return;

    const feed = state.liveSnapshot.feed_mode;
    const speed = Math.max(1, state.liveSnapshot.speed_multiplier || 4);
    const delay = feed === "coinbase_live" ? 2000 : Math.max(85, Math.floor(1200 / speed));

    state.wasmLiveLoopTimer = setTimeout(async () => {
      if (!state.liveSnapshot || !state.liveSnapshot.running) return;
      if (feed === "coinbase_live" && !state.liveSnapshot.symbol.startsWith("QUANT-")) {
        try {
          const r = await fetch(
            `https://api.exchange.coinbase.com/products/${state.liveSnapshot.symbol}/ticker`
          );
          if (!r.ok) throw new Error("ticker error");
          const data = await r.json();
          const price = parseFloat(data.price);
          if (Number.isFinite(price)) {
            state.liveSnapshot = JSON.parse(
              state.wasmBroker.ingest_spot_tick(price, Math.floor(Date.now() / 1000))
            );
          }
        } catch (_) {
          state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(false));
        }
      } else {
        state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(false));
      }
      renderLiveStatusUI();
      syncWasmLiveTimer();
    }, delay);
  }

  /* =================== RENDERERS =================== */

  function renderBacktestUI() {
    const r = state.backtestResult;
    if (!r) return;
    const m = r.metrics;
    const wf = r.walk_forward;

    $("global-datasource").textContent = `${r.symbol} (${r.timeframe}) · ${r.data_source}`;
    $("lab-price-title").textContent = `${r.symbol} (${r.timeframe}) — ${r.strategy_name}`;

    const lastInd = r.indicators[r.indicators.length - 1];
    if (lastInd && state.activeTab !== "live") {
      const labelMap = {
        trending_bull: "Trending Bull",
        trending_bear: "Trending Bear",
        ranging: "Ranging / Mean-Rev",
        volatility_squeeze: "Volatility Squeeze",
        high_volatility: "High-Vol Shock",
      };
      $("header-regime-val").textContent = `${labelMap[lastInd.regime] || lastInd.regime} (ADX ${
        lastInd.adx ? lastInd.adx.toFixed(1) : "—"
      })`;
    }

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
    $("kpi-calmar").textContent = m.circuit_breaker_triggered
      ? "⚠ Kill-Switch Halted"
      : `Calmar Ratio: ${m.calmar_ratio.toFixed(2)}`;

    $("kpi-winrate").textContent = `${m.win_rate_pct.toFixed(1)}%`;
    $("kpi-trades").textContent = `${m.total_trades} trades | Exposure: ${m.exposure_pct.toFixed(0)}%`;

    const pfEl = $("kpi-pf");
    pfEl.textContent = m.profit_factor.toFixed(2);
    pfEl.className = `kpi-value ${m.profit_factor >= 1.25 ? "positive" : m.profit_factor < 1.0 ? "negative" : ""}`;
    $("kpi-expectancy").textContent = `Expectancy: ${fmtUsd(m.expectancy_usd)} / trade`;

    const oosM = wf.out_of_sample_metrics;
    const oosEl = $("kpi-oos-sharpe");
    oosEl.textContent = `${fmtPct(oosM.total_return_pct)} (Shp ${oosM.sharpe_ratio.toFixed(2)})`;
    oosEl.className = `kpi-value ${oosM.total_return_pct >= 0 ? "positive" : "negative"}`;
    oosEl.style.fontSize = "15px";
    const oosBadge = $("kpi-oos-badge");
    oosBadge.textContent = wf.verdict.replace("_", " ");
    oosBadge.style.color =
      wf.verdict === "ROBUST_EDGE" || wf.verdict === "CONSISTENT" ? "#10b981" : "#fbbf24";
    $("kpi-fees").textContent = `Friction Paid: ${fmtUsd(m.total_fees_usd)}`;

    renderBlotterTable();
    if (state.activeTab === "lab") drawLabCharts();
  }

  function renderRiskLabUI() {
    const r = state.backtestResult;
    if (!r) return;
    const wf = r.walk_forward;
    const mc = r.monte_carlo;
    const isM = wf.in_sample_metrics;
    const oosM = wf.out_of_sample_metrics;

    const vBadge = $("wf-verdict-badge");
    vBadge.textContent = wf.verdict.replace("_", " ");
    vBadge.style.color =
      wf.verdict === "ROBUST_EDGE"
        ? "#10b981"
        : wf.verdict === "CONSISTENT"
        ? "#38bdf8"
        : wf.verdict === "OVERFIT_WARNING"
        ? "#fb7185"
        : "#fbbf24";

    const isEl = $("wf-is-ret");
    isEl.textContent = fmtPct(isM.total_return_pct);
    isEl.className = `kpi-value ${isM.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("wf-is-sub").textContent = `Sharpe: ${isM.sharpe_ratio.toFixed(2)} | DD: -${isM.max_drawdown_pct.toFixed(2)}%`;

    const oosEl = $("wf-oos-ret");
    oosEl.textContent = fmtPct(oosM.total_return_pct);
    oosEl.className = `kpi-value ${oosM.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("wf-oos-sub").textContent = `Sharpe: ${oosM.sharpe_ratio.toFixed(2)} | DD: -${oosM.max_drawdown_pct.toFixed(2)}%`;

    $("wf-score").textContent = `${wf.stability_score.toFixed(0)} / 100`;
    $("wf-trades-split").textContent = `IS: ${isM.total_trades} trades | OOS: ${oosM.total_trades} trades`;

    const medEl = $("mc-median");
    medEl.textContent = `${fmtUsd(mc.median_final_equity, 0)} (${fmtPct(mc.median_return_pct)})`;
    medEl.className = `kpi-value ${mc.median_return_pct >= 0 ? "positive" : "negative"}`;
    medEl.style.fontSize = "15.5px";
    $("mc-prob").textContent = `Prob. of Profit: ${mc.prob_profit_pct.toFixed(1)}%`;

    $("mc-p5").textContent = fmtUsd(mc.p5_final_equity, 0);
    $("mc-p95").textContent = `95% Upside (P95): ${fmtUsd(mc.p95_final_equity, 0)}`;
    $("mc-tail-dd").textContent = `-${mc.p95_max_drawdown_pct.toFixed(2)}%`;

    $("wf-summary-text").textContent = `${r.strategy_name} on ${r.symbol} (${r.timeframe}): ${wf.summary}`;

    if (state.activeTab === "risk") drawMonteCarloChart();
  }

  function renderBlotterTable() {
    const tbody = $("blotter-tbody");
    tbody.innerHTML = "";
    if (!state.backtestResult) return;

    const splitTs = state.backtestResult.walk_forward?.split_timestamp || Infinity;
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
      const isOos = t.exit_time >= splitTs;
      const oosTag = isOos
        ? `<span style="font-size:9.5px;padding:1px 5px;border-radius:4px;background:rgba(245,158,11,0.16);color:#fbbf24;margin-left:5px;">OOS</span>`
        : "";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>#${t.id}${oosTag}</td>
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

    $("arena-chart-title").textContent = `${ar.symbol} (${ar.timeframe}) — 5-Strategy Head-to-Head Equity Curves`;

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
        <td style="font-family:var(--font-sans);">
          <div style="font-weight:650;">
            <span style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px;background:${
              STRAT_COLORS[entry.strategy_id]
            }"></span>${entry.strategy_name}
          </div>
          <div style="font-size:10.5px;color:#64748b;margin-left:15px;">${escapeHtml(entry.category)}</div>
        </td>
        <td class="${m.total_return_pct >= 0 ? "positive" : "negative"}">${fmtPct(m.total_return_pct)}</td>
        <td class="${m.alpha_pct >= 0 ? "positive" : "negative"}">${fmtPct(m.alpha_pct)}</td>
        <td style="font-weight:700;">${m.sharpe_ratio.toFixed(2)}</td>
        <td class="${entry.oos_sharpe >= 0.5 ? "positive" : entry.oos_sharpe < 0 ? "negative" : ""}">${entry.oos_sharpe.toFixed(2)} (${fmtPct(
        entry.oos_return_pct
      )})</td>
        <td class="negative">-${m.max_drawdown_pct.toFixed(2)}%</td>
        <td>${m.win_rate_pct.toFixed(1)}%</td>
        <td>${m.profit_factor.toFixed(2)}</td>
        <td>${m.total_trades}</td>
        <td><button class="ghost-mini load-strat-btn" data-strat="${entry.strategy_id}">Inspect →</button></td>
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

    const dot = $("nav-live-dot");
    const pill = $("nav-live-pill");
    dot.classList.toggle("running", s.running);
    pill.classList.toggle("running", s.running);
    pill.textContent = s.running ? "LIVE" : "IDLE";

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
      $("live-pos-status").style.fontSize = "13.5px";
      $("live-pos-stop").textContent = `Stop: ${fmtPrice(p.stop_loss)} (-${distStop.toFixed(2)}%) ${
        p.trailing_stop ? "[Trailing]" : ""
      }`;
    } else {
      $("live-pos-status").textContent = "FLAT (100% Cash)";
      $("live-pos-status").className = "kpi-value";
      $("live-pos-status").style.fontSize = "15.5px";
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

    $("live-log-stream").innerHTML = s.logs
      .map(
        (l) =>
          `<div class="log-entry ${l.level}"><span class="log-time">[${fmtTime(
            l.timestamp
          )}]</span>${escapeHtml(l.message)}</div>`
      )
      .join("");

    const tbody = $("live-trades-tbody");
    if (!s.trades.length) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:#64748b;padding:18px;">No completed paper trades yet. Click <b>Start Live Bot</b> or <b>Step +1 Bar</b>!</td></tr>`;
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

    if (state.activeTab === "live") drawLiveCharts();
  }

  /* =================== EXPORTS =================== */

  function exportBlotterCsv() {
    const r = state.backtestResult;
    if (!r || !r.trades.length) return;
    const headers = [
      "id",
      "strategy",
      "entry_time",
      "exit_time",
      "entry_price",
      "exit_price",
      "quantity",
      "notional",
      "fees_paid",
      "net_pnl",
      "return_pct",
      "bars_held",
      "entry_reason",
      "exit_reason",
    ];
    const lines = [headers.join(",")];
    for (const t of r.trades) {
      lines.push(
        [
          t.id,
          `"${t.strategy}"`,
          new Date(t.entry_time * 1000).toISOString(),
          new Date(t.exit_time * 1000).toISOString(),
          t.entry_price.toFixed(4),
          t.exit_price.toFixed(4),
          t.quantity.toFixed(6),
          t.notional.toFixed(2),
          t.fees_paid.toFixed(2),
          t.net_pnl.toFixed(2),
          t.return_pct.toFixed(2),
          t.bars_held,
          `"${String(t.entry_reason).replace(/"/g, '""')}"`,
          `"${String(t.exit_reason).replace(/"/g, '""')}"`,
        ].join(",")
      );
    }
    triggerDownload(
      lines.join("\n"),
      `oxidequant-${r.symbol}-${r.timeframe}-${r.strategy_id}-trades.csv`,
      "text/csv"
    );
  }

  function exportTearsheetJson() {
    const r = state.backtestResult;
    if (!r) return;
    const payload = {
      generated_at: new Date().toISOString(),
      symbol: r.symbol,
      timeframe: r.timeframe,
      data_source: r.data_source,
      strategy: r.strategy_name,
      metrics: r.metrics,
      walk_forward: r.walk_forward,
      monte_carlo: {
        simulations: r.monte_carlo.simulations,
        median_final_equity: r.monte_carlo.median_final_equity,
        p5_final_equity: r.monte_carlo.p5_final_equity,
        p95_final_equity: r.monte_carlo.p95_final_equity,
        p95_max_drawdown_pct: r.monte_carlo.p95_max_drawdown_pct,
        prob_profit_pct: r.monte_carlo.prob_profit_pct,
      },
      trades: r.trades,
    };
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `oxidequant-${r.symbol}-${r.timeframe}-${r.strategy_id}-tearsheet.json`,
      "application/json"
    );
  }

  function triggerDownload(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /* =================== HIDPI CANVAS CHART ENGINE =================== */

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
    else if (state.activeTab === "risk") drawMonteCarloChart();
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
      null,
      state.backtestResult.walk_forward?.split_timestamp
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
    openPosition,
    oosSplitTs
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

    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 1;
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const ind = indicators[i];
      minP = Math.min(minP, c.low);
      maxP = Math.max(maxP, c.high);
      maxVol = Math.max(maxVol, c.volume || 0);
      if (ind) {
        if (ind.bb_upper && strategyId !== "donchian_turtle") {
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

    const margin = (maxP - minP) * 0.08 || 1;
    minP -= margin;
    maxP += margin;

    const xOf = (i) => pad.left + ((i + 0.5) / n) * plotW;
    const yOf = (p) => pad.top + (1 - (p - minP) / (maxP - minP)) * plotH;

    // Gridlines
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

    // Out-of-Sample 70/30 Split Marker
    if (oosSplitTs) {
      const splitLocalIdx = candles.findIndex((c) => c.timestamp >= oosSplitTs);
      if (splitLocalIdx > 0 && splitLocalIdx < n - 1) {
        const sx = xOf(splitLocalIdx);
        ctx.save();
        ctx.fillStyle = "rgba(245, 158, 11, 0.035)";
        ctx.fillRect(sx, pad.top, w - pad.right - sx, plotH);
        ctx.strokeStyle = "rgba(245, 158, 11, 0.65)";
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sx, pad.top);
        ctx.lineTo(sx, h - pad.bottom);
        ctx.stroke();
        ctx.fillStyle = "#fbbf24";
        ctx.fillText("OOS 30% →", sx + 5, pad.top + 12);
        ctx.restore();
      }
    }

    // Subtle Volume Histogram along bottom 16% of price pane
    const barW = Math.max(1.6, Math.min(9, (plotW / n) * 0.66));
    const volMaxH = plotH * 0.16;
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const vh = ((c.volume || 0) / maxVol) * volMaxH;
      ctx.fillStyle =
        c.close >= c.open ? "rgba(16, 185, 129, 0.13)" : "rgba(244, 63, 94, 0.13)";
      ctx.fillRect(xOf(i) - barW / 2, h - pad.bottom - vh, barW, vh);
    }

    // Channel Shaded Band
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

    drawIndicatorLine(
      ctx,
      n,
      xOf,
      yOf,
      (i) => (showDonchian ? indicators[i]?.donchian_upper : indicators[i]?.bb_upper),
      "rgba(148, 163, 184, 0.3)",
      1,
      [3, 3]
    );
    drawIndicatorLine(
      ctx,
      n,
      xOf,
      yOf,
      (i) => (showDonchian ? indicators[i]?.donchian_lower : indicators[i]?.bb_lower),
      "rgba(148, 163, 184, 0.3)",
      1,
      [3, 3]
    );

    drawIndicatorLine(ctx, n, xOf, yOf, (i) => indicators[i]?.ema_slow, "#a78bfa", 1.5);
    drawIndicatorLine(ctx, n, xOf, yOf, (i) => indicators[i]?.ema_fast, "#38bdf8", 1.6);

    // Candlesticks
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

    if (openPosition) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pad.left, yOf(openPosition.entry_price));
      ctx.lineTo(w - pad.right, yOf(openPosition.entry_price));
      ctx.stroke();

      ctx.strokeStyle = "#f43f5e";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pad.left, yOf(openPosition.stop_loss));
      ctx.lineTo(w - pad.right, yOf(openPosition.stop_loss));
      ctx.stroke();
      ctx.restore();
    }

    const tsToIdx = new Map();
    candles.forEach((c, idx) => tsToIdx.set(c.timestamp, idx));
    for (const t of trades) {
      if (tsToIdx.has(t.entry_time)) {
        const idx = tsToIdx.get(t.entry_time);
        drawTriangle(ctx, xOf(idx), yOf(candles[idx].low) + 12, 5.5, "up", "#10b981");
      }
      if (tsToIdx.has(t.exit_time)) {
        const idx = tsToIdx.get(t.exit_time);
        drawTriangle(
          ctx,
          xOf(idx),
          yOf(candles[idx].high) - 12,
          5.5,
          "down",
          t.net_pnl >= 0 ? "#38bdf8" : "#fb7185"
        );
      }
    }

    ctx.fillStyle = "#64748b";
    const step = Math.max(1, Math.floor(n / 5));
    for (let i = 0; i < n; i += step) {
      const lx = Math.max(pad.left + 4, Math.min(w - pad.right - 74, xOf(i) - 24));
      ctx.fillText(fmtTime(candles[i].timestamp), lx, h - 6);
    }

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
        const sqzTxt = hi?.is_squeeze ? " · SQUEEZE" : "";
        hud.textContent = `${fmtTime(hc.timestamp)} | O ${fmtPrice(hc.open)}  H ${fmtPrice(
          hc.high
        )}  L ${fmtPrice(hc.low)}  C ${fmtPrice(hc.close)} | ${rsiTxt}  ${adxTxt}${sqzTxt}`;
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

    // Shaded OOS zone
    const splitIdx = r.walk_forward?.split_index;
    if (splitIdx && splitIdx < n) {
      const sx = xOf(splitIdx);
      ctx.fillStyle = "rgba(245, 158, 11, 0.06)";
      ctx.fillRect(sx, pad.top, w - pad.right - sx, plotH);
      ctx.save();
      ctx.strokeStyle = "rgba(245, 158, 11, 0.6)";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(sx, pad.top);
      ctx.lineTo(sx, h - pad.bottom);
      ctx.stroke();
      ctx.restore();
    }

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

    drawIndicatorLine(ctx, n, xOf, yOf, (i) => eq[i].benchmark_equity, "#64748b", 1.4, [4, 4]);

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
    const zoneLabel = splitIdx && idx >= splitIdx ? " [UNSEEN OOS]" : " [IN-SAMPLE]";
    $("hud-equity").textContent = `${fmtTime(pt.timestamp)}${zoneLabel} | Strategy: ${fmtUsd(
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

  function drawMonteCarloChart() {
    const r = state.backtestResult;
    const surf = prepCanvas("canvas-mc");
    if (!surf || !r || !r.monte_carlo) return;
    const { ctx, w, h } = surf;
    const fan = r.monte_carlo.fan;
    const n = fan.p50.length;
    if (n < 2) return;

    const pad = { top: 22, right: 72, bottom: 26, left: 16 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    let minV = Math.min(...fan.p5);
    let maxV = Math.max(...fan.p95);
    const margin = (maxV - minV) * 0.08 || 200;
    minV -= margin;
    maxV += margin;

    const xOf = (i) => pad.left + (i / (n - 1)) * plotW;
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

    // P5 - P95 outer fan
    fillBand(ctx, n, xOf, yOf, fan.p95, fan.p5, "rgba(148, 163, 184, 0.11)");
    // P25 - P75 inner interquartile fan
    fillBand(ctx, n, xOf, yOf, fan.p75, fan.p25, "rgba(56, 189, 248, 0.17)");

    drawIndicatorLine(ctx, n, xOf, yOf, (i) => fan.p95[i], "rgba(16, 185, 129, 0.55)", 1.3, [4, 4]);
    drawIndicatorLine(ctx, n, xOf, yOf, (i) => fan.p5[i], "rgba(244, 63, 94, 0.65)", 1.3, [4, 4]);
    drawIndicatorLine(ctx, n, xOf, yOf, (i) => fan.p50[i], "#10b981", 2.5);

    ctx.fillStyle = "#64748b";
    for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 6))) {
      ctx.fillText(`Trade #${i}`, xOf(i) - 12, h - 7);
    }
  }

  function fillBand(ctx, n, xOf, yOf, upperArr, lowerArr, fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xOf(i);
      const y = yOf(upperArr[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = n - 1; i >= 0; i--) {
      ctx.lineTo(xOf(i), yOf(lowerArr[i]));
    }
    ctx.closePath();
    ctx.fill();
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
      s.open_position,
      null
    );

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
        } else ctx.lineTo(x, y);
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
