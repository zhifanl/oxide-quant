(() => {
  const LWC = window.LightweightCharts;

  const state = {
    runtimeMode: "detecting", // "server" | "wasm"
    wasm: null,
    wasmBroker: null,
    wasmCandleCache: new Map(),
    bundledSnapshots: null,
    wasmLiveLoopTimer: null,
    activeTab: "lab",
    catalog: null,
    symbol: "SPY",
    timeframe: "1d",
    limit: 400,
    seed: null,
    customCandles: null,
    customSource: null,
    twelveDataKey: localStorage.getItem("oxide_td_api_key") || "",
    strategyId: "regime_ensemble",
    tradeFilter: "all",
    colorblindSafe: false,
    equityLogScale: false,
    backtestResult: null,
    arenaResult: null,
    validationReport: null,
    liveSnapshot: null,
    serverPollTimer: null,
    charts: {},
  };

  const STRAT_COLORS = {
    regime_ensemble: "#10b981",
    ema_regime: "#38bdf8",
    bb_rsi_reversion: "#a78bfa",
    donchian_turtle: "#f59e0b",
    macd_squeeze: "#ec4899",
  };

  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const $ = (id) => document.getElementById(id);

  const posHex = () => (state.colorblindSafe ? "#38bdf8" : "#10b981");
  const negHex = () => (state.colorblindSafe ? "#fb923c" : "#f43f5e");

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
    const digits = v >= 1000 ? 2 : v >= 10 ? 2 : 4;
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
    if (state.timeframe === "1d") {
      return d.toISOString().slice(0, 10);
    }
    return d.toLocaleString("en-US", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  };

  /* =================== DUAL RUNTIME & ZERO-PIPELINE DATA =================== */

  async function initRuntimeEngine() {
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
          const [catRes, valRes] = await Promise.all([
            fetch("./api/catalog"),
            fetch("./api/validate"),
          ]);
          state.catalog = await catRes.json();
          state.validationReport = await valRes.json();
          return;
        }
      }
    } catch (_) {
      // Static hosting detected -> boot Browser Rust WebAssembly Engine
    }

    const wasmMod = await import("./pkg/oxide_wasm.js");
    await wasmMod.default();
    state.wasm = wasmMod;
    state.runtimeMode = "wasm";

    const badge = $("runtime-badge");
    badge.textContent = "⚡ RUST WEBASSEMBLY";
    badge.classList.add("wasm");

    state.catalog = JSON.parse(wasmMod.wasm_catalog_json());
    state.validationReport = JSON.parse(wasmMod.wasm_run_validation_suite_json());

    const liveInitDs = await loadWasmMarketDataset("BTC-USD", "1h", 200);
    state.wasmBroker = new wasmMod.WasmPaperBroker(
      JSON.stringify({
        symbol: liveInitDs.symbol,
        timeframe: liveInitDs.timeframe,
        data_source: liveInitDs.source,
        candles: liveInitDs.candles,
        strategy_id: state.strategyId,
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
      })
    );
    state.liveSnapshot = JSON.parse(state.wasmBroker.snapshot_json());
  }

  async function getBundledSnapshots() {
    if (state.bundledSnapshots) return state.bundledSnapshots;
    try {
      const res = await fetch("./data/real_snapshots.json");
      if (res.ok) {
        const data = await res.json();
        state.bundledSnapshots = data.symbols || {};
        return state.bundledSnapshots;
      }
    } catch (_) {}
    state.bundledSnapshots = {};
    return state.bundledSnapshots;
  }

  function isCryptoSymbol(sym) {
    return sym.endsWith("-USD") || sym.endsWith("USDT");
  }

  async function loadWasmMarketDataset(symbol, timeframe, limit) {
    const upper = symbol.trim().toUpperCase();
    const nowSec = Math.floor(Date.now() / 1000);

    if (upper.startsWith("STRESS-")) {
      const candles = JSON.parse(
        state.wasm.wasm_generate_stress_candles_json(
          upper,
          timeframe,
          limit,
          state.seed || 0,
          nowSec
        )
      );
      return {
        symbol: upper,
        timeframe,
        source: "Controlled Multi-Regime Stress Scenario (WASM)",
        candles,
      };
    }

    const cacheKey = `${upper}:${timeframe}:${limit}:${state.twelveDataKey ? "td" : "pub"}`;
    const cached = state.wasmCandleCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 60_000) {
      return cached.dataset;
    }

    // 1. Digital Assets -> Binance Vision Global Market Data CDN -> Coinbase Exchange
    if (isCryptoSymbol(upper)) {
      try {
        const pair = upper.endsWith("-USD") ? `${upper.slice(0, -4)}USDT` : upper.replace("-", "");
        const interval = timeframe === "15m" ? "15m" : timeframe === "1h" ? "1h" : "1d";
        const resp = await fetch(
          `https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${Math.min(
            1000,
            limit
          )}`
        );
        if (resp.ok) {
          const rows = await resp.json();
          const candles = dedupSortCandles(
            rows.map((r) => ({
              timestamp: Math.floor(r[0] / 1000),
              open: parseFloat(r[1]),
              high: parseFloat(r[2]),
              low: parseFloat(r[3]),
              close: parseFloat(r[4]),
              volume: parseFloat(r[5]),
            }))
          );
          if (candles.length >= 60) {
            const ds = {
              symbol: upper,
              timeframe,
              source: "Binance Vision Public Market Data CDN (Live → WASM)",
              candles,
            };
            state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
            return ds;
          }
        }
      } catch (_) {}

      try {
        const gran = timeframe === "15m" ? 900 : timeframe === "1h" ? 3600 : 86400;
        const batches = Math.min(2, Math.ceil(limit / 300));
        const all = [];
        for (let b = 0; b < batches; b++) {
          const endMs = Date.now() - gran * 300 * b * 1000;
          const startMs = endMs - gran * 300 * 1000;
          const resp = await fetch(
            `https://api.exchange.coinbase.com/products/${upper}/candles?granularity=${gran}&start=${new Date(
              startMs
            ).toISOString()}&end=${new Date(endMs).toISOString()}`
          );
          if (!resp.ok) break;
          const rows = await resp.json();
          for (const r of rows) {
            all.push({
              timestamp: Math.floor(r[0]),
              low: r[1],
              high: r[2],
              open: r[3],
              close: r[4],
              volume: r[5],
            });
          }
        }
        const candles = dedupSortCandles(all).slice(-limit);
        if (candles.length >= 60) {
          const ds = {
            symbol: upper,
            timeframe,
            source: "Coinbase Exchange Public Feed (Live → WASM)",
            candles,
          };
          state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
          return ds;
        }
      } catch (_) {}
    } else {
      // 2. US Equities & Sector ETFs -> Optional Twelve Data BYOK -> CNBC Harmony Split/Dividend-Adjusted CDN
      if (state.twelveDataKey) {
        try {
          const iv = timeframe === "15m" ? "15min" : timeframe === "1h" ? "1h" : "1day";
          const resp = await fetch(
            `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(
              upper
            )}&interval=${iv}&outputsize=${limit}&apikey=${encodeURIComponent(state.twelveDataKey)}`
          );
          if (resp.ok) {
            const d = await resp.json();
            if (Array.isArray(d.values) && d.values.length >= 50) {
              const candles = dedupSortCandles(
                d.values.map((v) => ({
                  timestamp: Math.floor(new Date(v.datetime.replace(" ", "T") + "Z").getTime() / 1000),
                  open: parseFloat(v.open),
                  high: parseFloat(v.high),
                  low: parseFloat(v.low),
                  close: parseFloat(v.close),
                  volume: parseFloat(v.volume || "0"),
                }))
              );
              const ds = {
                symbol: upper,
                timeframe,
                source: "Twelve Data API (Live Adjusted Equities → WASM)",
                candles,
              };
              state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
              return ds;
            }
          }
        } catch (_) {}
      }

      try {
        const iv = timeframe === "15m" ? "15M" : timeframe === "1h" ? "60M" : "1D";
        const lookbackDays =
          timeframe === "15m" ? 35 : timeframe === "1h" ? 130 : Math.max(540, Math.ceil((limit * 370) / 240));
        const fmtStamp = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
        const startStr = `${fmtStamp(new Date(Date.now() - lookbackDays * 86400_000))}000000`;
        const endStr = `${fmtStamp(new Date(Date.now() + 86400_000))}235959`;
        const resp = await fetch(
          `https://ts-api.cnbc.com/harmony/app/bars/${encodeURIComponent(
            upper
          )}/${iv}/${startStr}/${endStr}/adjusted/EST5EDT.json`
        );
        if (resp.ok) {
          const json = await resp.json();
          const bd = json.barData || {};
          const rawBars = bd.priceBars || [];
          const candles = dedupSortCandles(
            rawBars
              .map((b) => ({
                timestamp: Math.floor(Number(b.tradeTimeinMills) / 1000),
                open: parseFloat(b.open),
                high: parseFloat(b.high),
                low: parseFloat(b.low),
                close: parseFloat(b.close),
                volume: parseFloat(b.volume || 0),
              }))
              .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestamp))
          ).slice(-limit);

          if (candles.length >= 50) {
            const name = bd.companyName ? `${bd.companyName} · ` : "";
            const ds = {
              symbol: upper,
              timeframe,
              source: `${name}Live Adjusted Equities Feed (Browser → WASM)`,
              candles,
            };
            state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
            return ds;
          }
        }
      } catch (_) {}
    }

    // 3. Verified Bundled Real Historical Snapshot (`./data/real_snapshots.json`)
    const snaps = await getBundledSnapshots();
    if (snaps[upper] && snaps[upper].length >= 50) {
      const candles = snaps[upper].slice(-limit).map((r) => ({
        timestamp: Math.floor(r[0]),
        open: r[1],
        high: r[2],
        low: r[3],
        close: r[4],
        volume: r[5],
      }));
      return {
        symbol: upper,
        timeframe: "1d",
        source: "Bundled Verified Historical Market Snapshot (Adjusted Daily)",
        candles,
      };
    }

    const fallback = JSON.parse(
      state.wasm.wasm_generate_stress_candles_json(upper, timeframe, limit, 0, nowSec)
    );
    return {
      symbol: upper,
      timeframe,
      source: "Offline Fallback Series (Ticker Unreachable)",
      candles: fallback,
    };
  }

  function dedupSortCandles(arr) {
    const byTs = new Map();
    for (const c of arr) {
      if (c && Number.isFinite(c.timestamp) && Number.isFinite(c.close) && c.close > 0) {
        byTs.set(c.timestamp, {
          timestamp: c.timestamp,
          open: c.open,
          high: Math.max(c.high, c.open, c.close),
          low: Math.min(c.low, c.open, c.close),
          close: c.close,
          volume: Number.isFinite(c.volume) ? Math.max(0, c.volume) : 0,
        });
      }
    }
    return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
  }

  /* =================== PARAMETERS & UI CONTROLS =================== */

  function readParamsFromUI() {
    const fast = Number($("param-fast-ema").value);
    const slow = Math.max(Number($("param-slow-ema").value), fast + 5);
    return {
      fast_ema_period: fast,
      slow_ema_period: slow,
      macro_sma_period: 120,
      rsi_period: 14,
      rsi_oversold: Number($("param-rsi-os").value),
      rsi_overbought: Number($("param-rsi-ob").value),
      bollinger_period: 20,
      bollinger_std_dev: Number($("param-bb-std").value),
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
      atr_stop_multiplier: Number($("param-atr-mult").value),
      take_profit_atr_multiplier: 4.5,
      commission_bps: fee,
      spread_bps: fee > 0 ? 1.5 : 0.0,
      slippage_bps: fee > 0 ? 1.5 : 0.0,
      market_impact_coeff: fee > 0 ? 12.0 : 0.0,
      risk_free_rate_pct: Number($("param-rf").value),
      max_drawdown_circuit_breaker_pct: Number($("param-kill-dd").value),
    };
  }

  function syncSliderLabels() {
    $("val-capital").textContent = fmtUsd(Number($("param-capital").value), 0);
    $("val-risk-pct").textContent = `${Number($("param-risk-pct").value).toFixed(2)}%`;
    $("val-atr-mult").textContent = `${Number($("param-atr-mult").value).toFixed(1)}x ATR`;
    const fee = Number($("param-fee-bps").value);
    $("val-fee-bps").textContent = fee > 0 ? `${fee} + 3 bps + √Vol` : "0 bps (Frictionless)";
    $("val-rf").textContent = `${Number($("param-rf").value).toFixed(1)}%`;
    $("val-kill-dd").textContent = `${$("param-kill-dd").value}%`;
    $("val-ema").textContent = `${$("param-fast-ema").value} / ${$("param-slow-ema").value}`;
    $("val-rsi-thresh").textContent = `${$("param-rsi-os").value} / ${$("param-rsi-ob").value}`;
    $("val-bb-std").textContent = `${Number($("param-bb-std").value).toFixed(1)}σ`;
    $("val-donchian").textContent = `${$("param-donchian").value} bars`;
    $("val-adx").textContent = $("param-adx").value;
  }

  async function init() {
    $("input-td-key").value = state.twelveDataKey;
    bindEvents();
    syncSliderLabels();

    try {
      await initRuntimeEngine();
    } catch (err) {
      $("global-datasource").textContent = `Engine boot error: ${err.message || err}`;
      return;
    }

    renderInstrumentDropdown();
    renderStrategyCards();
    renderAuditUI();
    initTradingViewCharts();

    await runBacktest();
    if (state.runtimeMode === "server") {
      await pollLiveStatus();
      state.serverPollTimer = setInterval(pollLiveStatus, 1200);
    } else {
      renderLiveStatusUI();
    }

    window.addEventListener("resize", () => requestAnimationFrame(resizeAllCharts));
  }

  function renderInstrumentDropdown() {
    const sel = $("select-symbol");
    sel.innerHTML = "";
    const groups = new Map();
    for (const inst of state.catalog.instruments) {
      if (!groups.has(inst.sector_label)) groups.set(inst.sector_label, []);
      groups.get(inst.sector_label).push(inst);
    }
    for (const [sectorLabel, list] of groups.entries()) {
      const og = document.createElement("optgroup");
      og.label = sectorLabel;
      for (const inst of list) {
        const opt = document.createElement("option");
        opt.value = inst.symbol;
        opt.textContent = `${inst.symbol} — ${inst.name}`;
        if (inst.symbol === state.symbol) opt.selected = true;
        og.appendChild(opt);
      }
      sel.appendChild(og);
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

  /* =================== TRADINGVIEW LIGHTWEIGHT CHARTS v5 SETUP =================== */

  function baseTvOptions() {
    return {
      layout: {
        background: { type: LWC.ColorType.Solid, color: "#0b101b" },
        textColor: "#94a3b8",
        fontFamily: "'JetBrains Mono', 'SF Mono', monospace",
        fontSize: 11,
        attributionLogo: true,
        panes: {
          separatorColor: "#1f2a40",
          separatorHoverColor: "#3b82f6",
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: "rgba(31, 42, 64, 0.45)" },
        horzLines: { color: "rgba(31, 42, 64, 0.45)" },
      },
      crosshair: {
        mode: LWC.CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: "#1f2a40",
      },
      timeScale: {
        borderColor: "#1f2a40",
        timeVisible: true,
        secondsVisible: false,
      },
    };
  }

  function initTradingViewCharts() {
    // 1. Multi-Pane Master Price + Volume + RSI Chart
    const priceEl = $("tv-price-chart");
    const priceChart = LWC.createChart(priceEl, baseTvOptions());

    const candleSeries = priceChart.addSeries(
      LWC.CandlestickSeries,
      {
        upColor: posHex(),
        downColor: negHex(),
        borderUpColor: posHex(),
        borderDownColor: negHex(),
        wickUpColor: posHex(),
        wickDownColor: negHex(),
      },
      0
    );
    const fastEmaSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#38bdf8", lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
      0
    );
    const slowEmaSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#a78bfa", lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
      0
    );
    const upperBandSeries = priceChart.addSeries(
      LWC.LineSeries,
      {
        color: "rgba(148, 163, 184, 0.48)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
      },
      0
    );
    const lowerBandSeries = priceChart.addSeries(
      LWC.LineSeries,
      {
        color: "rgba(148, 163, 184, 0.48)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
      },
      0
    );
    const markersPlugin = LWC.createSeriesMarkers(candleSeries, []);

    const volumeSeries = priceChart.addSeries(
      LWC.HistogramSeries,
      { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false },
      1
    );
    const rsiSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#f59e0b", lineWidth: 1.6, priceLineVisible: false },
      2
    );

    if (typeof priceChart.panes === "function") {
      const panes = priceChart.panes();
      if (panes[0]?.setStretchFactor) {
        panes[0].setStretchFactor(3.2);
        panes[1]?.setStretchFactor(0.9);
        panes[2]?.setStretchFactor(1.0);
      }
    }

    // 2. Multi-Pane Cumulative Equity + Underwater Drawdown + Rolling Sharpe Chart
    const eqEl = $("tv-equity-chart");
    const equityChart = LWC.createChart(eqEl, baseTvOptions());

    const stratEqSeries = equityChart.addSeries(
      LWC.AreaSeries,
      {
        lineColor: posHex(),
        topColor: "rgba(16, 185, 129, 0.28)",
        bottomColor: "rgba(16, 185, 129, 0.01)",
        lineWidth: 2,
      },
      0
    );
    const benchEqSeries = equityChart.addSeries(
      LWC.LineSeries,
      {
        color: "#94a3b8",
        lineWidth: 1.5,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
      },
      0
    );
    const drawdownSeries = equityChart.addSeries(
      LWC.AreaSeries,
      {
        lineColor: negHex(),
        topColor: "rgba(244, 63, 94, 0.04)",
        bottomColor: "rgba(244, 63, 94, 0.34)",
        lineWidth: 1.6,
        invertFilledArea: true,
      },
      1
    );
    const rollingSharpeSeries = equityChart.addSeries(
      LWC.BaselineSeries,
      {
        baseValue: { type: "price", price: 0 },
        topLineColor: "#38bdf8",
        topFillColor1: "rgba(56, 189, 248, 0.22)",
        topFillColor2: "rgba(56, 189, 248, 0.02)",
        bottomLineColor: "#fb923c",
        bottomFillColor1: "rgba(251, 146, 60, 0.02)",
        bottomFillColor2: "rgba(251, 146, 60, 0.22)",
        lineWidth: 1.5,
      },
      2
    );

    if (typeof equityChart.panes === "function") {
      const panes = equityChart.panes();
      if (panes[0]?.setStretchFactor) {
        panes[0].setStretchFactor(2.4);
        panes[1]?.setStretchFactor(1.0);
        panes[2]?.setStretchFactor(1.0);
      }
    }

    // Lock time scales & crosshairs between Master Price Chart and Equity/Drawdown/Sharpe Chart
    let syncingRange = false;
    priceChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || syncingRange) return;
      syncingRange = true;
      equityChart.timeScale().setVisibleLogicalRange(range);
      syncingRange = false;
    });
    equityChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || syncingRange) return;
      syncingRange = true;
      priceChart.timeScale().setVisibleLogicalRange(range);
      syncingRange = false;
    });

    priceChart.subscribeCrosshairMove((param) => {
      if (!param || !param.time || !state.backtestResult) return;
      const bar = param.seriesData.get(candleSeries);
      const rsi = param.seriesData.get(rsiSeries);
      if (bar) {
        $("hud-price").textContent = `${fmtTime(param.time)} | O ${fmtPrice(
          bar.open
        )}  H ${fmtPrice(bar.high)}  L ${fmtPrice(bar.low)}  C ${fmtPrice(bar.close)}${
          rsi && rsi.value != null ? ` | RSI ${rsi.value.toFixed(1)}` : ""
        }`;
      }
    });

    equityChart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) return;
      const eq = param.seriesData.get(stratEqSeries);
      const bm = param.seriesData.get(benchEqSeries);
      const dd = param.seriesData.get(drawdownSeries);
      if (eq) {
        $("hud-equity").textContent = `${fmtTime(param.time)} | Strategy: ${fmtUsd(
          eq.value,
          0
        )} | Benchmark: ${bm ? fmtUsd(bm.value, 0) : "—"} | Drawdown: ${
          dd ? `${dd.value.toFixed(2)}%` : "0.00%"
        }`;
      }
    });

    // 3. Arena Chart
    const arenaChart = LWC.createChart($("tv-arena-chart"), baseTvOptions());

    // 4. Live Bot Charts
    const livePriceChart = LWC.createChart($("tv-live-price-chart"), baseTvOptions());
    const liveCandleSeries = livePriceChart.addSeries(LWC.CandlestickSeries, {
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    const liveFastSeries = livePriceChart.addSeries(LWC.LineSeries, {
      color: "#38bdf8",
      lineWidth: 1.8,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const liveSlowSeries = livePriceChart.addSeries(LWC.LineSeries, {
      color: "#a78bfa",
      lineWidth: 1.8,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const liveMarkersPlugin = LWC.createSeriesMarkers(liveCandleSeries, []);

    const liveEqChart = LWC.createChart($("tv-live-equity-chart"), baseTvOptions());
    const liveStratEq = liveEqChart.addSeries(LWC.AreaSeries, {
      lineColor: posHex(),
      topColor: "rgba(16, 185, 129, 0.25)",
      bottomColor: "rgba(16, 185, 129, 0.01)",
      lineWidth: 2,
    });
    const liveBenchEq = liveEqChart.addSeries(LWC.LineSeries, {
      color: "#94a3b8",
      lineWidth: 1.4,
      lineStyle: LWC.LineStyle.Dashed,
      priceLineVisible: false,
    });

    state.charts = {
      priceChart,
      candleSeries,
      fastEmaSeries,
      slowEmaSeries,
      upperBandSeries,
      lowerBandSeries,
      markersPlugin,
      volumeSeries,
      rsiSeries,
      equityChart,
      stratEqSeries,
      benchEqSeries,
      drawdownSeries,
      rollingSharpeSeries,
      arenaChart,
      arenaSeriesList: [],
      livePriceChart,
      liveCandleSeries,
      liveFastSeries,
      liveSlowSeries,
      liveMarkersPlugin,
      livePriceLines: [],
      liveEqChart,
      liveStratEq,
      liveBenchEq,
    };
  }

  function resizeAllCharts() {
    const pairs = [
      ["tv-price-chart", state.charts.priceChart],
      ["tv-equity-chart", state.charts.equityChart],
      ["tv-arena-chart", state.charts.arenaChart],
      ["tv-live-price-chart", state.charts.livePriceChart],
      ["tv-live-equity-chart", state.charts.liveEqChart],
    ];
    for (const [id, ch] of pairs) {
      const el = $(id);
      if (el && ch) {
        const r = el.getBoundingClientRect();
        if (r.width > 20 && r.height > 20) {
          ch.resize(Math.floor(r.width), Math.floor(r.height));
        }
      }
    }
    if (state.activeTab === "risk") drawMonteCarloCanvas();
  }

  /* =================== EVENTS =================== */

  function bindEvents() {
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
        requestAnimationFrame(() => {
          resizeAllCharts();
          if (state.activeTab === "lab") updateLabTradingViewCharts();
          else if (state.activeTab === "arena") updateArenaTradingViewChart();
          else if (state.activeTab === "live") updateLiveTradingViewCharts();
        });
      });
    });

    $("btn-open-guide").addEventListener("click", () => $("guide-modal").classList.add("open"));
    $("btn-close-guide").addEventListener("click", () => $("guide-modal").classList.remove("open"));
    $("guide-modal").addEventListener("click", (e) => {
      if (e.target === $("guide-modal")) $("guide-modal").classList.remove("open");
    });

    $("btn-fit-price").addEventListener("click", () => {
      state.charts.priceChart?.timeScale().fitContent();
      state.charts.equityChart?.timeScale().fitContent();
    });

    document.querySelectorAll("#scale-mode-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#scale-mode-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.equityLogScale = btn.dataset.scale === "log";
        state.charts.equityChart?.priceScale("right", 0).applyOptions({
          mode: state.equityLogScale
            ? LWC.PriceScaleMode.Logarithmic
            : LWC.PriceScaleMode.Normal,
        });
      });
    });

    $("btn-palette-toggle").addEventListener("click", () => {
      state.colorblindSafe = !state.colorblindSafe;
      document.body.classList.toggle("cb-safe", state.colorblindSafe);
      $("btn-palette-toggle").textContent = `🎨 Colorblind Safe: ${
        state.colorblindSafe ? "ON" : "OFF"
      }`;
      applyChartPalette();
      renderBacktestUI();
    });

    $("btn-export-csv").addEventListener("click", exportBlotterCsv);
    $("btn-export-json").addEventListener("click", exportTearsheetJson);

    $("select-symbol").addEventListener("change", async (e) => {
      state.symbol = e.target.value;
      state.customCandles = null;
      state.customSource = null;
      $("input-custom-ticker").value = "";
      await triggerActiveRefresh();
    });

    const loadCustomTicker = async () => {
      const raw = $("input-custom-ticker").value.trim().toUpperCase();
      if (!raw) return;
      state.symbol = raw;
      state.customCandles = null;
      state.customSource = null;
      await triggerActiveRefresh();
    };
    $("btn-load-ticker").addEventListener("click", loadCustomTicker);
    $("input-custom-ticker").addEventListener("keydown", (e) => {
      if (e.key === "Enter") loadCustomTicker();
    });

    $("input-td-key").addEventListener("change", (e) => {
      state.twelveDataKey = e.target.value.trim();
      localStorage.setItem("oxide_td_api_key", state.twelveDataKey);
      state.wasmCandleCache.clear();
    });

    $("input-csv-file").addEventListener("change", handleCsvUpload);

    $("select-limit").addEventListener("change", async (e) => {
      state.limit = Number(e.target.value);
      await triggerActiveRefresh();
    });

    document.querySelectorAll("#tf-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        document.querySelectorAll("#tf-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.timeframe = btn.dataset.tf;
        state.customCandles = null;
        await triggerActiveRefresh();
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
      "param-fee-bps",
      "param-rf",
      "param-kill-dd",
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
      $(id).addEventListener("change", () => triggerActiveRefresh());
    });

    $("btn-reset-params").addEventListener("click", async () => {
      $("param-capital").value = 10000;
      $("param-risk-pct").value = 2.0;
      $("param-atr-mult").value = 2.8;
      $("param-fee-bps").value = 4;
      $("param-rf").value = 3.5;
      $("param-kill-dd").value = 22;
      $("param-fast-ema").value = 20;
      $("param-slow-ema").value = 50;
      $("param-rsi-os").value = 34;
      $("param-rsi-ob").value = 68;
      $("param-bb-std").value = 2.0;
      $("param-donchian").value = 20;
      $("param-adx").value = 23;
      syncSliderLabels();
      await triggerActiveRefresh();
    });

    $("btn-run-primary").addEventListener("click", () => triggerActiveRefresh());
    $("btn-refresh-arena").addEventListener("click", runArenaComparison);
    $("btn-rerun-audit").addEventListener("click", rerunValidationAudit);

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
  }

  function applyChartPalette() {
    const up = posHex();
    const dn = negHex();
    state.charts.candleSeries?.applyOptions({
      upColor: up,
      downColor: dn,
      borderUpColor: up,
      borderDownColor: dn,
      wickUpColor: up,
      wickDownColor: dn,
    });
    state.charts.stratEqSeries?.applyOptions({
      lineColor: up,
      topColor: state.colorblindSafe ? "rgba(56, 189, 248, 0.28)" : "rgba(16, 185, 129, 0.28)",
    });
    state.charts.drawdownSeries?.applyOptions({
      lineColor: dn,
      bottomColor: state.colorblindSafe ? "rgba(251, 146, 60, 0.34)" : "rgba(244, 63, 94, 0.34)",
    });
  }

  async function handleCsvUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const lines = text.trim().split(/\r?\n/);
    if (lines.length < 35) return;

    const header = lines[0].toLowerCase().split(",");
    const idxDate = header.findIndex((h) => h.includes("date") || h.includes("time"));
    const idxOpen = header.findIndex((h) => h.includes("open"));
    const idxHigh = header.findIndex((h) => h.includes("high"));
    const idxLow = header.findIndex((h) => h.includes("low"));
    const idxClose = header.findIndex((h) => h.includes("adj close") || h === "close");
    const idxVol = header.findIndex((h) => h.includes("vol"));

    const parsed = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",");
      if (cols.length < 5) continue;
      const rawT = cols[idxDate >= 0 ? idxDate : 0]?.trim();
      const ts = /^\d{9,13}$/.test(rawT)
        ? Number(rawT) > 1e11
          ? Math.floor(Number(rawT) / 1000)
          : Number(rawT)
        : Math.floor(new Date(rawT).getTime() / 1000);
      const open = parseFloat(cols[idxOpen >= 0 ? idxOpen : 1]);
      const high = parseFloat(cols[idxHigh >= 0 ? idxHigh : 2]);
      const low = parseFloat(cols[idxLow >= 0 ? idxLow : 3]);
      const close = parseFloat(cols[idxClose >= 0 ? idxClose : 4]);
      const volume = idxVol >= 0 ? parseFloat(cols[idxVol] || "0") : 0;
      if (Number.isFinite(ts) && Number.isFinite(close) && close > 0) {
        parsed.push({ timestamp: ts, open, high, low, close, volume });
      }
    }

    const candles = dedupSortCandles(parsed);
    if (candles.length >= 35) {
      const symName = file.name.replace(/\.csv$/i, "").toUpperCase().slice(0, 14);
      state.symbol = symName;
      state.customCandles = candles;
      state.customSource = `Imported CSV (${file.name} · ${candles.length} bars)`;
      await triggerActiveRefresh();
    }
  }

  async function triggerActiveRefresh() {
    if (state.activeTab === "arena") {
      await Promise.all([runArenaComparison(), runBacktest()]);
    } else if (state.activeTab === "live") {
      await sendLiveControl({
        action: "configure",
        symbol: state.symbol,
        timeframe: state.timeframe,
        strategy_id: state.strategyId,
        params: readParamsFromUI(),
        risk: readRiskFromUI(),
        twelve_data_key: state.twelveDataKey || null,
      });
    } else {
      await runBacktest();
      state.arenaResult = null;
    }
  }

  /* =================== ENGINE CALLS =================== */

  async function runBacktest() {
    const btn = $("btn-run-primary");
    const prev = btn.textContent;
    btn.textContent = "⏳ Running T+1 Simulation…";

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
            twelve_data_key: state.twelveDataKey || null,
            custom_candles: state.customCandles,
            custom_source: state.customSource,
            strategy_id: state.strategyId,
            params,
            risk,
          }),
        });
        state.backtestResult = await res.json();
      } else {
        const ds = state.customCandles
          ? {
              symbol: state.symbol,
              timeframe: state.timeframe,
              source: state.customSource,
              candles: state.customCandles,
            }
          : await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);

        const out = state.wasm.wasm_run_backtest_json(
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
        state.backtestResult = JSON.parse(out);
      }

      renderBacktestUI();
      renderRiskLabUI();
    } finally {
      btn.textContent = prev;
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
            twelve_data_key: state.twelveDataKey || null,
            custom_candles: state.customCandles,
            custom_source: state.customSource,
            params,
            risk,
          }),
        });
        state.arenaResult = await res.json();
      } else {
        const ds = state.customCandles
          ? {
              symbol: state.symbol,
              timeframe: state.timeframe,
              source: state.customSource,
              candles: state.customCandles,
            }
          : await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);

        const out = state.wasm.wasm_compare_strategies_json(
          JSON.stringify({
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            data_source: ds.source,
            candles: ds.candles,
            params,
            risk,
          })
        );
        state.arenaResult = JSON.parse(out);
      }
      renderArenaUI();
    } finally {
      btn.textContent = "↻ Re-Run 5-Way Benchmark";
    }
  }

  async function rerunValidationAudit() {
    if (state.runtimeMode === "server") {
      const res = await fetch("./api/validate");
      state.validationReport = await res.json();
    } else {
      state.validationReport = JSON.parse(state.wasm.wasm_run_validation_suite_json());
    }
    renderAuditUI();
  }

  async function pollLiveStatus() {
    if (state.runtimeMode !== "server") return;
    try {
      const res = await fetch("./api/live/status");
      state.liveSnapshot = await res.json();
      renderLiveStatusUI();
    } catch (_) {}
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

    if (!state.wasmBroker) return;
    const cur = state.liveSnapshot;
    const symChanged = payload.symbol && payload.symbol.toUpperCase() !== cur.symbol;
    const tfChanged = payload.timeframe && payload.timeframe !== cur.timeframe;

    if (payload.action === "reset" || (payload.action === "configure" && (symChanged || tfChanged))) {
      const nextSym = (payload.symbol || cur.symbol).toUpperCase();
      const nextTf = payload.timeframe || cur.timeframe;
      const ds = await loadWasmMarketDataset(nextSym, nextTf, 200);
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
    const delay = feed === "live_exchange_quote" ? 2500 : Math.max(85, Math.floor(1200 / speed));

    state.wasmLiveLoopTimer = setTimeout(async () => {
      if (!state.liveSnapshot || !state.liveSnapshot.running) return;
      const sym = state.liveSnapshot.symbol;

      if (feed === "live_exchange_quote" && !sym.startsWith("STRESS-")) {
        try {
          let price = NaN;
          if (isCryptoSymbol(sym)) {
            const pair = sym.endsWith("-USD") ? `${sym.slice(0, -4)}USDT` : sym.replace("-", "");
            const r = await fetch(
              `https://data-api.binance.vision/api/v3/ticker/price?symbol=${pair}`
            );
            if (r.ok) {
              const d = await r.json();
              price = parseFloat(d.price);
            }
          } else {
            const ds = await loadWasmMarketDataset(sym, "15m", 5);
            price = ds.candles[ds.candles.length - 1]?.close;
          }
          if (Number.isFinite(price) && price > 0) {
            state.liveSnapshot = JSON.parse(
              state.wasmBroker.ingest_spot_tick(price, Math.floor(Date.now() / 1000))
            );
          } else {
            state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(false));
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

    $("sector-pill").textContent = r.sector_label;
    $("global-datasource").textContent = `${r.symbol} (${r.timeframe}) · ${r.data_source}`;
    $("strip-instrument-title").textContent = `${r.symbol} — ${r.instrument_name}`;
    $("strip-ann-factor").textContent = isCryptoSymbol(r.symbol) ? "√365.25 (24/7)" : "√252 (Equities)";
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
    shEl.className = `kpi-value ${m.sharpe_ratio >= 0.8 ? "positive" : m.sharpe_ratio < 0 ? "negative" : ""}`;
    const dsrBadge = $("kpi-dsr-badge");
    dsrBadge.textContent = `DSR ${m.deflated_sharpe_pct.toFixed(0)}%`;
    dsrBadge.style.color = m.deflated_sharpe_pct >= 75 ? posHex() : "#94a3b8";
    $("kpi-sortino").textContent = `Sortino: ${m.sortino_ratio.toFixed(2)} | Vol: ${m.annualized_volatility_pct.toFixed(1)}%`;

    const cagrEl = $("kpi-cagr");
    cagrEl.textContent = fmtPct(m.cagr_pct);
    cagrEl.className = `kpi-value ${m.cagr_pct >= 0 ? "positive" : "negative"}`;
    $("kpi-beta-ir").textContent = `Beta: ${m.beta.toFixed(2)} | IR: ${m.information_ratio.toFixed(2)}`;

    $("kpi-dd").textContent = `-${m.max_drawdown_pct.toFixed(2)}%`;
    $("kpi-dd-dur").textContent = `Underwater: ${m.max_drawdown_duration_bars}b | Ulcer: ${m.ulcer_index.toFixed(2)}`;

    $("kpi-cvar").textContent = `${m.cvar_95_pct.toFixed(2)}%`;
    $("kpi-var-skew").textContent = `VaR95: ${m.var_95_pct.toFixed(2)}% | Skew: ${m.return_skewness.toFixed(2)}`;

    const wpEl = $("kpi-win-pf");
    wpEl.textContent = `${m.win_rate_pct.toFixed(1)}% · PF ${m.profit_factor.toFixed(2)}`;
    wpEl.className = `kpi-value ${m.profit_factor >= 1.2 ? "positive" : m.profit_factor < 1.0 && m.total_trades > 0 ? "negative" : ""}`;
    $("kpi-trades-fees").textContent = `${m.total_trades} trades | Friction: ${fmtUsd(m.total_fees_usd)} (${m.avg_impact_bps.toFixed(1)}bp)`;

    renderMonthlyHeatmap(r.monthly_returns);
    renderBlotterTable();
    if (state.activeTab === "lab") updateLabTradingViewCharts();
  }

  function updateLabTradingViewCharts() {
    const r = state.backtestResult;
    const ch = state.charts;
    if (!r || !ch.priceChart || !r.candles.length) return;

    ch.candleSeries.setData(
      r.candles.map((c) => ({
        time: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    const fastData = [];
    const slowData = [];
    const upperData = [];
    const lowerData = [];
    const volData = [];
    const rsiData = [];
    const useDonchian = state.strategyId === "donchian_turtle";

    for (let i = 0; i < r.candles.length; i++) {
      const c = r.candles[i];
      const ind = r.indicators[i];
      const bull = c.close >= c.open;
      volData.push({
        time: c.timestamp,
        value: c.volume || 0,
        color: bull ? "rgba(16, 185, 129, 0.35)" : "rgba(244, 63, 94, 0.35)",
      });
      if (!ind) continue;
      if (ind.ema_fast != null) fastData.push({ time: c.timestamp, value: ind.ema_fast });
      if (ind.ema_slow != null) slowData.push({ time: c.timestamp, value: ind.ema_slow });
      const up = useDonchian ? ind.donchian_upper : ind.bb_upper;
      const dn = useDonchian ? ind.donchian_lower : ind.bb_lower;
      if (up != null) upperData.push({ time: c.timestamp, value: up });
      if (dn != null) lowerData.push({ time: c.timestamp, value: dn });
      if (ind.rsi != null) rsiData.push({ time: c.timestamp, value: ind.rsi });
    }

    ch.fastEmaSeries.setData(fastData);
    ch.slowEmaSeries.setData(slowData);
    ch.upperBandSeries.setData(upperData);
    ch.lowerBandSeries.setData(lowerData);
    ch.volumeSeries.setData(volData);
    ch.rsiSeries.setData(rsiData);

    // Trade Entry & Exit Markers + OOS Split Marker
    const rawMarkers = [];
    if (r.walk_forward?.split_timestamp) {
      rawMarkers.push({
        time: r.walk_forward.split_timestamp,
        position: "aboveBar",
        color: "#f59e0b",
        shape: "square",
        text: "OOS 30% →",
      });
    }
    for (const t of r.trades) {
      rawMarkers.push({
        time: t.entry_time,
        position: "belowBar",
        color: posHex(),
        shape: "arrowUp",
        text: `BUY`,
      });
      rawMarkers.push({
        time: t.exit_time,
        position: "aboveBar",
        color: t.net_pnl >= 0 ? "#38bdf8" : negHex(),
        shape: "arrowDown",
        text: `${t.net_pnl >= 0 ? "+" : ""}${t.return_pct.toFixed(1)}%`,
      });
    }
    rawMarkers.sort((a, b) => a.time - b.time);
    ch.markersPlugin.setMarkers(rawMarkers);

    // Equity + Drawdown + Rolling Sharpe Multi-Pane
    ch.stratEqSeries.setData(
      r.equity_curve.map((p) => ({ time: p.timestamp, value: p.equity }))
    );
    ch.benchEqSeries.setData(
      r.equity_curve.map((p) => ({ time: p.timestamp, value: p.benchmark_equity }))
    );
    ch.drawdownSeries.setData(
      r.equity_curve.map((p) => ({ time: p.timestamp, value: -p.drawdown_pct }))
    );
    ch.rollingSharpeSeries.setData(
      (r.rolling_metrics || [])
        .filter((rm) => rm.rolling_sharpe != null)
        .map((rm) => ({ time: rm.timestamp, value: rm.rolling_sharpe }))
    );

    ch.priceChart.timeScale().fitContent();
    ch.equityChart.timeScale().fitContent();
  }

  function heatCellBg(pct) {
    if (pct == null || Number.isNaN(pct)) return "rgba(23, 32, 51, 0.35)";
    const intensity = Math.min(0.72, 0.12 + Math.log1p(Math.abs(pct)) * 0.22);
    if (pct > 0.01) {
      return state.colorblindSafe
        ? `rgba(56, 189, 248, ${intensity.toFixed(2)})`
        : `rgba(16, 185, 129, ${intensity.toFixed(2)})`;
    }
    if (pct < -0.01) {
      return state.colorblindSafe
        ? `rgba(251, 146, 60, ${intensity.toFixed(2)})`
        : `rgba(244, 63, 94, ${intensity.toFixed(2)})`;
    }
    return "rgba(30, 41, 59, 0.55)";
  }

  function renderMonthlyHeatmap(rows) {
    const tbl = $("monthly-heatmap-table");
    if (!rows || !rows.length) {
      tbl.innerHTML = "<tr><td>No monthly data</td></tr>";
      return;
    }
    let html = `<thead><tr><th>Year</th>${MONTH_NAMES.map((m) => `<th>${m}</th>`).join(
      ""
    )}<th>YTD</th></tr></thead><tbody>`;

    for (const row of rows) {
      html += `<tr><td class="year-cell">${row.year}</td>`;
      for (let m = 0; m < 12; m++) {
        const val = row.months[m];
        if (val == null) {
          html += `<td style="color:#475569;">—</td>`;
        } else {
          const sign = val > 0 ? "+" : "";
          html += `<td style="background:${heatCellBg(val)}">${sign}${val.toFixed(1)}%</td>`;
        }
      }
      const ySign = row.ytd_pct > 0 ? "+" : "";
      html += `<td class="ytd-cell" style="background:${heatCellBg(
        row.ytd_pct
      )}">${ySign}${row.ytd_pct.toFixed(1)}%</td></tr>`;
    }
    html += "</tbody>";
    tbl.innerHTML = html;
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
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:#64748b;padding:22px;">No trades matched current filter criteria.</td></tr>`;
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
        <td><span style="color:#64748b">${fmtTime(t.signal_time)}</span> → ${fmtTime(t.entry_time)}</td>
        <td class="num-col">${fmtPrice(t.entry_price)} → ${fmtPrice(t.exit_price)}</td>
        <td class="num-col">${t.quantity.toFixed(3)} (${fmtUsd(t.notional, 0)})</td>
        <td class="num-col">${t.bars_held}b</td>
        <td class="num-col">${(t.slippage_impact_bps ?? 0).toFixed(1)}bp</td>
        <td class="num-col"><span class="pnl-pill ${win ? "win" : "loss"}">${
        win ? "+" : ""
      }${fmtUsd(t.net_pnl)}</span></td>
        <td class="num-col ${win ? "positive" : "negative"}">${fmtPct(t.return_pct)}</td>
        <td class="reason-cell">
          <div style="color:#e2e8f0;margin-bottom:2px;">▲ ${escapeHtml(t.entry_reason)}</div>
          <div style="color:#94a3b8;">▼ ${escapeHtml(t.exit_reason)}</div>
        </td>
      `;
      tbody.appendChild(tr);
    }
  }

  function renderRiskLabUI() {
    const r = state.backtestResult;
    if (!r) return;
    const wf = r.walk_forward;
    const mc = r.monte_carlo;
    const sens = r.sensitivity;
    const isM = wf.in_sample_metrics;
    const oosM = wf.out_of_sample_metrics;

    const vBadge = $("wf-verdict-badge");
    vBadge.textContent = wf.verdict.replace(/_/g, " ");
    vBadge.style.color =
      wf.verdict === "ROBUST_EDGE"
        ? posHex()
        : wf.verdict === "CONSISTENT"
        ? "#38bdf8"
        : wf.verdict === "OVERFIT_WARNING"
        ? negHex()
        : "#fbbf24";

    const isEl = $("wf-is-ret");
    isEl.textContent = fmtPct(isM.total_return_pct);
    isEl.className = `kpi-value ${isM.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("wf-is-sub").textContent = `Sharpe: ${isM.sharpe_ratio.toFixed(2)} | DD: -${isM.max_drawdown_pct.toFixed(2)}%`;

    const oosEl = $("wf-oos-ret");
    oosEl.textContent = fmtPct(oosM.total_return_pct);
    oosEl.className = `kpi-value ${oosM.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("wf-oos-sub").textContent = `Sharpe: ${oosM.sharpe_ratio.toFixed(2)} | DD: -${oosM.max_drawdown_pct.toFixed(2)}%`;

    if (sens && sens.cells.length === 9) {
      $("sens-score").textContent = `${sens.profitable_neighbors_pct.toFixed(0)}% Profitable`;
      $("sens-verdict").textContent = sens.plateau_verdict.replace(/_/g, " ");
      renderSensitivityMatrix(sens);
    }

    const medEl = $("mc-median");
    medEl.textContent = `${fmtUsd(mc.median_final_equity, 0)} (${fmtPct(mc.median_return_pct)})`;
    medEl.className = `kpi-value ${mc.median_return_pct >= 0 ? "positive" : "negative"}`;
    medEl.style.fontSize = "15.5px";
    $("mc-prob").textContent = `Prob. of Profit: ${mc.prob_profit_pct.toFixed(1)}%`;

    $("mc-p5").textContent = fmtUsd(mc.p5_final_equity, 0);
    $("mc-p95").textContent = `95% Upside (P95): ${fmtUsd(mc.p95_final_equity, 0)}`;
    $("mc-tail-dd").textContent = `-${mc.p95_max_drawdown_pct.toFixed(2)}%`;

    $("wf-summary-text").textContent = `${r.strategy_name} on ${r.symbol} (${r.timeframe}): ${wf.summary}`;

    if (state.activeTab === "risk") drawMonteCarloCanvas();
  }

  function renderSensitivityMatrix(sens) {
    const c = sens.cells;
    const stops = [c[0].atr_stop_multiplier, c[1].atr_stop_multiplier, c[2].atr_stop_multiplier];
    const fasts = [c[0].fast_ema_period, c[3].fast_ema_period, c[6].fast_ema_period];

    let html = `<table class="sens-matrix"><thead><tr><th>Fast EMA \\ ATR Stop</th>${stops
      .map((s) => `<th>${s.toFixed(2)}x ATR</th>`)
      .join("")}</tr></thead><tbody>`;

    for (let r = 0; r < 3; r++) {
      html += `<tr><th>EMA ${fasts[r]}</th>`;
      for (let col = 0; col < 3; col++) {
        const cell = c[r * 3 + col];
        const isCenter = r === 1 && col === 1;
        html += `<td class="${isCenter ? "center-cell" : ""}" style="background:${heatCellBg(
          cell.total_return_pct
        )}">
          <div style="font-weight:700;">${fmtPct(cell.total_return_pct)}</div>
          <div style="font-size:10.3px;color:#cbd5e1;">Sharpe ${cell.sharpe_ratio.toFixed(2)}</div>
        </td>`;
      }
      html += `</tr>`;
    }
    html += `</tbody></table>`;
    $("sensitivity-grid-wrap").innerHTML = html;
  }

  function renderArenaUI() {
    const ar = state.arenaResult;
    if (!ar) return;

    $("arena-chart-title").textContent = `${ar.symbol} — ${ar.instrument_name} (${ar.timeframe}) · 5-Way Equity Comparison`;

    $("arena-legend").innerHTML = ar.entries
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
        <td class="num-col ${m.total_return_pct >= 0 ? "positive" : "negative"}">${fmtPct(
        m.total_return_pct
      )}</td>
        <td class="num-col ${m.alpha_pct >= 0 ? "positive" : "negative"}">${fmtPct(m.alpha_pct)}</td>
        <td class="num-col" style="font-weight:700;">${m.sharpe_ratio.toFixed(2)}</td>
        <td class="num-col">${m.deflated_sharpe_pct.toFixed(0)}%</td>
        <td class="num-col ${entry.oos_sharpe >= 0.5 ? "positive" : entry.oos_sharpe < 0 ? "negative" : ""}">${entry.oos_sharpe.toFixed(
        2
      )}</td>
        <td class="num-col negative">-${m.max_drawdown_pct.toFixed(2)}%</td>
        <td class="num-col">${m.win_rate_pct.toFixed(1)}%</td>
        <td class="num-col">${m.profit_factor.toFixed(2)}</td>
        <td class="num-col">${m.total_trades}</td>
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

    updateArenaTradingViewChart();
  }

  function updateArenaTradingViewChart() {
    const ar = state.arenaResult;
    const ch = state.charts;
    if (!ar || !ch.arenaChart || !ar.entries.length) return;

    for (const s of ch.arenaSeriesList) {
      ch.arenaChart.removeSeries(s);
    }
    ch.arenaSeriesList = [];

    const bench = ch.arenaChart.addSeries(LWC.LineSeries, {
      color: "#94a3b8",
      lineWidth: 1.5,
      lineStyle: LWC.LineStyle.Dashed,
      title: "Buy & Hold",
    });
    bench.setData(
      ar.entries[0].equity_curve.map((p) => ({ time: p.timestamp, value: p.benchmark_equity }))
    );
    ch.arenaSeriesList.push(bench);

    for (const entry of ar.entries) {
      const line = ch.arenaChart.addSeries(LWC.LineSeries, {
        color: STRAT_COLORS[entry.strategy_id] || "#38bdf8",
        lineWidth: 2,
        title: entry.strategy_name,
      });
      line.setData(entry.equity_curve.map((p) => ({ time: p.timestamp, value: p.equity })));
      ch.arenaSeriesList.push(line);
    }

    ch.arenaChart.timeScale().fitContent();
  }

  function renderAuditUI() {
    const rep = state.validationReport;
    if (!rep) return;

    $("nav-audit-pill").textContent = `${rep.passed_count}/${rep.total_checks}`;
    $("audit-summary-heading").textContent = `Industry-Standard Invariant Verification — ${rep.passed_count} of ${rep.total_checks} Checks Passed`;

    $("audit-tbody").innerHTML = rep.checks
      .map(
        (c) => `
        <tr>
          <td><span class="pnl-pill ${c.passed ? "win" : "loss"}">${
          c.passed ? "✓ PASS" : "✕ FAIL"
        }</span></td>
          <td style="font-family:var(--font-sans);color:#94a3b8;">${escapeHtml(c.category)}</td>
          <td style="font-family:var(--font-sans);font-weight:650;color:#f1f5f9;">${escapeHtml(
            c.name
          )}</td>
          <td style="color:#a7f3d0;">${escapeHtml(c.measured_value)}</td>
          <td class="reason-cell">${escapeHtml(c.standard_requirement)}</td>
        </tr>
      `
      )
      .join("");
  }

  function renderLiveStatusUI() {
    const s = state.liveSnapshot;
    if (!s) return;

    $("nav-live-dot").classList.toggle("running", s.running);
    const pill = $("nav-live-pill");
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
      toggleBtn.textContent = "▶ Start Forward Bot";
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
      $("live-pos-status").textContent = s.has_pending_order
        ? "QUEUED FOR T+1 OPEN"
        : "FLAT (100% Cash)";
      $("live-pos-status").className = "kpi-value";
      $("live-pos-status").style.fontSize = "15px";
      $("live-pos-stop").textContent = s.has_pending_order
        ? "Order queued at bar close; awaiting next bar open"
        : "Scanning live bars for entry setup…";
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
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:#64748b;padding:18px;">No completed paper trades yet. Click <b>Start Forward Bot</b> or <b>Step +1 Bar</b>!</td></tr>`;
    } else {
      tbody.innerHTML = s.trades
        .map((t) => {
          const win = t.net_pnl > 0;
          return `
            <tr>
              <td>#${t.id}</td>
              <td class="num-col">${fmtPrice(t.entry_price)} → ${fmtPrice(t.exit_price)}</td>
              <td class="num-col"><span class="pnl-pill ${win ? "win" : "loss"}">${
            win ? "+" : ""
          }${fmtUsd(t.net_pnl)} (${fmtPct(t.return_pct)})</span></td>
              <td class="reason-cell">${escapeHtml(t.exit_reason)}</td>
            </tr>
          `;
        })
        .join("");
    }

    if (state.activeTab === "live") updateLiveTradingViewCharts();
  }

  function updateLiveTradingViewCharts() {
    const s = state.liveSnapshot;
    const ch = state.charts;
    if (!s || !ch.livePriceChart || !s.candles.length) return;

    ch.liveCandleSeries.setData(
      s.candles.map((c) => ({
        time: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    const fast = [];
    const slow = [];
    for (let i = 0; i < s.candles.length; i++) {
      const ind = s.indicators[i];
      if (ind?.ema_fast != null) fast.push({ time: s.candles[i].timestamp, value: ind.ema_fast });
      if (ind?.ema_slow != null) slow.push({ time: s.candles[i].timestamp, value: ind.ema_slow });
    }
    ch.liveFastSeries.setData(fast);
    ch.liveSlowSeries.setData(slow);

    // Clear and re-attach active Entry & ATR Stop-Loss price lines
    for (const pl of ch.livePriceLines) {
      ch.liveCandleSeries.removePriceLine(pl);
    }
    ch.livePriceLines = [];

    if (s.open_position) {
      ch.livePriceLines.push(
        ch.liveCandleSeries.createPriceLine({
          price: s.open_position.entry_price,
          color: posHex(),
          lineWidth: 1,
          lineStyle: LWC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "ENTRY",
        }),
        ch.liveCandleSeries.createPriceLine({
          price: s.open_position.stop_loss,
          color: negHex(),
          lineWidth: 2,
          lineStyle: LWC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "ATR STOP",
        })
      );
    }

    const markers = [];
    const validTimes = new Set(s.candles.map((c) => c.timestamp));
    for (const t of s.trades) {
      if (validTimes.has(t.entry_time)) {
        markers.push({
          time: t.entry_time,
          position: "belowBar",
          color: posHex(),
          shape: "arrowUp",
          text: "BUY",
        });
      }
      if (validTimes.has(t.exit_time)) {
        markers.push({
          time: t.exit_time,
          position: "aboveBar",
          color: t.net_pnl >= 0 ? "#38bdf8" : negHex(),
          shape: "arrowDown",
          text: "EXIT",
        });
      }
    }
    markers.sort((a, b) => a.time - b.time);
    ch.liveMarkersPlugin.setMarkers(markers);

    ch.liveStratEq.setData(s.equity_curve.map((p) => ({ time: p.timestamp, value: p.equity })));
    ch.liveBenchEq.setData(
      s.equity_curve.map((p) => ({ time: p.timestamp, value: p.benchmark_equity }))
    );
  }

  /* =================== MONTE CARLO FAN CANVAS =================== */

  function drawMonteCarloCanvas() {
    const r = state.backtestResult;
    const canvas = $("canvas-mc");
    if (!canvas || !r || !r.monte_carlo) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const fan = r.monte_carlo.fan;
    const n = fan.p50.length;
    if (n < 2) return;

    const pad = { top: 20, right: 72, bottom: 26, left: 16 };
    const plotW = rect.width - pad.left - pad.right;
    const plotH = rect.height - pad.top - pad.bottom;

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
      ctx.lineTo(rect.width - pad.right, y);
      ctx.stroke();
      ctx.fillText(fmtUsd(val, 0), rect.width - pad.right + 6, y + 3.5);
    }

    const fillBand = (upArr, dnArr, style) => {
      ctx.fillStyle = style;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (i === 0) ctx.moveTo(xOf(i), yOf(upArr[i]));
        else ctx.lineTo(xOf(i), yOf(upArr[i]));
      }
      for (let i = n - 1; i >= 0; i--) ctx.lineTo(xOf(i), yOf(dnArr[i]));
      ctx.closePath();
      ctx.fill();
    };

    fillBand(fan.p95, fan.p5, "rgba(148, 163, 184, 0.12)");
    fillBand(fan.p75, fan.p25, "rgba(56, 189, 248, 0.19)");

    const strokeArr = (arr, color, width, dash = []) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      if (dash.length) ctx.setLineDash(dash);
      ctx.beginPath();
      arr.forEach((v, i) => {
        if (i === 0) ctx.moveTo(xOf(i), yOf(v));
        else ctx.lineTo(xOf(i), yOf(v));
      });
      ctx.stroke();
      ctx.restore();
    };

    strokeArr(fan.p95, posHex(), 1.3, [4, 4]);
    strokeArr(fan.p5, negHex(), 1.3, [4, 4]);
    strokeArr(fan.p50, posHex(), 2.4);

    ctx.fillStyle = "#64748b";
    for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 5))) {
      ctx.fillText(`#${i}`, xOf(i) - 6, rect.height - 7);
    }
  }

  /* =================== EXPORTS =================== */

  function exportBlotterCsv() {
    const r = state.backtestResult;
    if (!r || !r.trades.length) return;
    const headers = [
      "id",
      "strategy",
      "signal_time",
      "entry_fill_time",
      "exit_fill_time",
      "entry_price",
      "exit_price",
      "quantity",
      "notional",
      "fees_paid",
      "slippage_impact_bps",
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
          new Date(t.signal_time * 1000).toISOString(),
          new Date(t.entry_time * 1000).toISOString(),
          new Date(t.exit_time * 1000).toISOString(),
          t.entry_price.toFixed(4),
          t.exit_price.toFixed(4),
          t.quantity.toFixed(6),
          t.notional.toFixed(2),
          t.fees_paid.toFixed(2),
          (t.slippage_impact_bps ?? 0).toFixed(2),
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
      execution_model: r.execution_model,
      symbol: r.symbol,
      instrument_name: r.instrument_name,
      sector: r.sector_label,
      timeframe: r.timeframe,
      data_source: r.data_source,
      strategy: r.strategy_name,
      metrics: r.metrics,
      walk_forward: r.walk_forward,
      parameter_sensitivity: r.sensitivity,
      monthly_returns: r.monthly_returns,
      validation_audit: state.validationReport,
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

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
