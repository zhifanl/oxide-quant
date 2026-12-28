(() => {
  const LWC = window.LightweightCharts;

  const DEFAULT_WATCHLIST = [
    "SPY",
    "QQQM",
    "FXAIX",
    "FKDNX",
    "OPPAX",
    "VOO",
    "NVDA",
    "MSFT",
    "LLY",
    "BTC-USD",
  ];

  const DEFAULT_PANELS = {
    kpis: true,
    price: true,
    equity: true,
    heatmap: true,
    blotter: true,
  };

  const DEFAULT_LAYERS = {
    emaFast: true,
    emaSlow: true,
    smaRegime: false,
    bollinger: true,
    donchian: false,
    markers: true,
    oosSplit: true,
  };

  const DEFAULT_SUBPANES = {
    volume: true,
    rsi: true,
    macd: false,
    adxAtr: false,
  };

  function loadJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  const savedWatchlist = loadJsonStorage("oxide_watchlist_v2", DEFAULT_WATCHLIST);

  const state = {
    runtimeMode: "detecting", // "server" | "wasm"
    wasm: null,
    wasmBroker: null,
    wasmCandleCache: new Map(),
    bundledSnapshots: null,
    wasmLiveLoopTimer: null,
    serverPollTimer: null,

    theme: localStorage.getItem("oxide_theme_v2") || "dark",
    colorblindSafe: false,
    equityLogScale: false,

    activeTab: "lab",
    catalog: null,
    instrumentMap: new Map(),

    symbol: "SPY",
    timeframe: "1d",
    limit: 400,
    seed: null,
    customCandles: null,
    customSource: null,
    twelveDataKey: localStorage.getItem("oxide_td_api_key") || "",
    strategyId: "regime_ensemble",
    tradeFilter: "all",

    watchlist: Array.isArray(savedWatchlist) && savedWatchlist.length > 0
      ? savedWatchlist
      : [...DEFAULT_WATCHLIST],

    visiblePanels: {
      ...DEFAULT_PANELS,
      ...loadJsonStorage("oxide_visible_panels_v2", DEFAULT_PANELS),
    },
    chartLayers: {
      ...DEFAULT_LAYERS,
      ...loadJsonStorage("oxide_chart_layers_v2", DEFAULT_LAYERS),
    },
    chartSubpanes: {
      ...DEFAULT_SUBPANES,
      ...loadJsonStorage("oxide_chart_panes_v2", DEFAULT_SUBPANES),
    },
    chartDragMode: "zoom", // "zoom" (click-drag area selection) | "pan" (grab & slide)

    // Command modal state
    commandTarget: "primary", // "primary" | "portfolio"
    cmdUniverseFilter: "ALL",
    cmdIssuerFilter: "ALL",
    cmdSearchQuery: "",

    // Portfolio state
    portfolioSymbols: ["VOO", "QQQM", "FXAIX", "TLT", "GLD"],
    portfolioMode: "inverse_volatility",
    portfolioReport: null,

    // Optimizer state
    optimizerObjective: "sharpe_ratio",
    optimizerReport: null,

    // Results & indexed bar telemetry
    backtestResult: null,
    candleByTs: new Map(),
    prevCloseByTs: new Map(),
    indicatorByTs: new Map(),

    arenaResult: null,
    validationReport: null,
    liveSnapshot: null,

    charts: {},
    syncingRange: false,
  };

  const STRAT_COLORS = {
    regime_ensemble: "#22c55e",
    ema_regime: "#5b8def",
    bb_rsi_reversion: "#a78bfa",
    donchian_turtle: "#f59e0b",
    macd_squeeze: "#ec4899",
  };

  const MONTH_NAMES = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  const $ = (id) => document.getElementById(id);

  const posHex = () => {
    if (state.colorblindSafe) return state.theme === "light" ? "#0284c7" : "#38bdf8";
    return state.theme === "light" ? "#15803d" : "#22c55e";
  };

  const negHex = () => {
    if (state.colorblindSafe) return state.theme === "light" ? "#d97706" : "#fb923c";
    return state.theme === "light" ? "#be123c" : "#f43f5e";
  };

  const posAlpha = (alpha) => {
    if (state.colorblindSafe) return `rgba(56, 189, 248, ${alpha})`;
    return `rgba(34, 197, 94, ${alpha})`;
  };

  const negAlpha = (alpha) => {
    if (state.colorblindSafe) return `rgba(251, 146, 60, ${alpha})`;
    return `rgba(244, 63, 94, ${alpha})`;
  };

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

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
    const digits = v >= 1000 ? 2 : v >= 5 ? 2 : 4;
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

  const fmtVol = (v) => {
    if (v == null || !Number.isFinite(v) || v <= 0) return "—";
    if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return v.toFixed(0);
  };

  const fmtIsoDate = (ts) => {
    if (!ts) return "";
    return new Date(ts * 1000).toISOString().slice(0, 10);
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

  /* =================== THEME & APPEARANCE =================== */

  function applyTheme(theme) {
    state.theme = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    localStorage.setItem("oxide_theme_v2", state.theme);

    const iconSvg = $("theme-icon-svg");
    if (iconSvg) {
      iconSvg.innerHTML = `<use href="${state.theme === "dark" ? "#ic-sun" : "#ic-moon"}"></use>`;
    }

    refreshAllChartsTheme();
    if (state.backtestResult) {
      drawMonteCarloCanvas(state.backtestResult.monte_carlo);
      renderMonthlyHeatmap(state.backtestResult.monthly_returns);
    }
    if (state.portfolioReport) {
      renderPortfolioCorrelation(state.portfolioReport);
    }
  }

  function tvThemeOptions(allowPressedPan = true) {
    const isLight = state.theme === "light";
    return {
      layout: {
        background: {
          type: LWC.ColorType.Solid,
          color: isLight ? "#ffffff" : "#15181e",
        },
        textColor: isLight ? "#4b5563" : "#9aa3b2",
        fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 11,
        attributionLogo: true,
        panes: {
          separatorColor: isLight ? "#e5e7eb" : "#252a36",
          separatorHoverColor: isLight ? "#2563eb" : "#7aa7f7",
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: isLight ? "rgba(15, 23, 42, 0.055)" : "rgba(255, 255, 255, 0.045)" },
        horzLines: { color: isLight ? "rgba(15, 23, 42, 0.055)" : "rgba(255, 255, 255, 0.045)" },
      },
      crosshair: {
        mode: LWC.CrosshairMode.Normal,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: allowPressedPan,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: false,
        axisPressedMouseMove: {
          time: true,
          price: true,
        },
        axisDoubleClickReset: {
          time: true,
          price: true,
        },
      },
      rightPriceScale: {
        borderColor: isLight ? "#e5e7eb" : "#252a36",
      },
      timeScale: {
        borderColor: isLight ? "#e5e7eb" : "#252a36",
        timeVisible: true,
        secondsVisible: false,
      },
    };
  }

  function refreshAllChartsTheme() {
    if (state.charts.priceChart) {
      state.charts.priceChart.applyOptions(tvThemeOptions(state.chartDragMode === "pan"));
    }
    const panOpts = tvThemeOptions(true);
    const list = [
      state.charts.equityChart,
      state.charts.portfolioChart,
      state.charts.arenaChart,
      state.charts.livePriceChart,
      state.charts.liveEqChart,
    ];
    for (const ch of list) {
      if (ch) ch.applyOptions(panOpts);
    }

    if (state.charts.candleSeries) {
      state.charts.candleSeries.applyOptions({
        upColor: posHex(),
        downColor: negHex(),
        borderUpColor: posHex(),
        borderDownColor: negHex(),
        wickUpColor: posHex(),
        wickDownColor: negHex(),
      });
    }
    if (state.charts.liveCandleSeries) {
      state.charts.liveCandleSeries.applyOptions({
        upColor: posHex(),
        downColor: negHex(),
        borderUpColor: posHex(),
        borderDownColor: negHex(),
        wickUpColor: posHex(),
        wickDownColor: negHex(),
      });
    }
  }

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
          badge.textContent = "NATIVE RUST";
          badge.classList.remove("wasm");
          const [catRes, valRes] = await Promise.all([
            fetch("./api/catalog"),
            fetch("./api/validate"),
          ]);
          state.catalog = await catRes.json();
          state.validationReport = await valRes.json();
          indexCatalogInstruments();
          return;
        }
      }
    } catch (_) {
      // Static deployment detected -> boot Browser Rust WebAssembly Engine
    }

    const wasmMod = await import("./pkg/oxide_wasm.js");
    await wasmMod.default();
    state.wasm = wasmMod;
    state.runtimeMode = "wasm";

    const badge = $("runtime-badge");
    badge.textContent = "RUST WASM";
    badge.classList.add("wasm");

    state.catalog = JSON.parse(wasmMod.wasm_catalog_json());
    state.validationReport = JSON.parse(wasmMod.wasm_run_validation_suite_json());
    indexCatalogInstruments();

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

  function indexCatalogInstruments() {
    state.instrumentMap.clear();
    if (!state.catalog || !Array.isArray(state.catalog.instruments)) return;
    for (const inst of state.catalog.instruments) {
      state.instrumentMap.set(inst.symbol.toUpperCase(), inst);
    }
  }

  function getInstrumentMeta(symbol) {
    const upper = String(symbol || "").toUpperCase();
    const found = state.instrumentMap.get(upper);
    if (found) return found;
    const isCrypto = isCryptoSymbol(upper);
    const isMf = upper.length === 5 && upper.endsWith("X");
    return {
      symbol: upper,
      name: `${upper} (Custom Security)`,
      universe: isCrypto ? "Crypto Spot" : isMf ? "Mutual Fund" : "Custom Equity / ETF",
      issuer_or_industry: isCrypto ? "Digital Asset" : isMf ? "Open-End Fund NAV" : "Live Market Series",
      sector: isCrypto ? "crypto_spot" : isMf ? "mutual_fund" : "passive_etf",
      sector_label: isCrypto ? "Digital Assets (24/7)" : isMf ? "Mutual Funds" : "Equities & ETFs",
      trading_days_per_year: isCrypto ? 365.25 : 252,
    };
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

    // 1. Digital Assets -> Binance Vision CDN -> Coinbase Exchange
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
          if (candles.length >= 50) {
            const ds = {
              symbol: upper,
              timeframe,
              source: "Binance Vision Market Data CDN (Live -> WASM)",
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
        if (candles.length >= 50) {
          const ds = {
            symbol: upper,
            timeframe,
            source: "Coinbase Exchange Public Feed (Live -> WASM)",
            candles,
          };
          state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
          return ds;
        }
      } catch (_) {}
    } else {
      // 2. US Equities, Mutual Funds & Passive ETFs -> Optional Twelve Data -> Split/Dividend-Adjusted Feed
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
                  timestamp: Math.floor(
                    new Date(v.datetime.replace(" ", "T") + "Z").getTime() / 1000
                  ),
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
                source: "Twelve Data API (Live Adjusted Feed -> WASM)",
                candles,
              };
              state.wasmCandleCache.set(cacheKey, { fetchedAt: Date.now(), dataset: ds });
              return ds;
            }
          }
        } catch (_) {}
      }

      try {
        // Mutual funds publish daily NAV; fall back to 1D if intraday requested on a 5-letter 'X' fund
        const isMutualFund =
          (upper.length === 5 && upper.endsWith("X")) ||
          getInstrumentMeta(upper).sector === "mutual_fund";
        const effectiveTf = isMutualFund ? "1d" : timeframe;
        const iv = effectiveTf === "15m" ? "15M" : effectiveTf === "1h" ? "60M" : "1D";
        const lookbackDays =
          effectiveTf === "15m"
            ? 35
            : effectiveTf === "1h"
            ? 130
            : Math.max(540, Math.ceil((limit * 370) / 240));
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

          if (candles.length >= 45) {
            const name = bd.companyName ? `${bd.companyName} · ` : "";
            const ds = {
              symbol: upper,
              timeframe: effectiveTf,
              source: `${name}Live Split/Dividend-Adjusted Feed`,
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
    if (snaps[upper] && snaps[upper].length >= 45) {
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
        source: "Bundled Verified Historical Snapshot (Adjusted Daily)",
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
        const open = Number.isFinite(c.open) && c.open > 0 ? c.open : c.close;
        const high = Number.isFinite(c.high) && c.high > 0 ? c.high : c.close;
        const low = Number.isFinite(c.low) && c.low > 0 ? c.low : c.close;
        byTs.set(c.timestamp, {
          timestamp: c.timestamp,
          open,
          high: Math.max(high, open, c.close),
          low: Math.min(low, open, c.close),
          close: c.close,
          volume: Number.isFinite(c.volume) ? Math.max(0, c.volume) : 0,
        });
      }
    }
    return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
  }

  /* =================== PARAMETERS & SIDEBAR CONTROLS =================== */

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
      take_profit_atr_multiplier: 5.0,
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
    $("val-fee-bps").textContent = fee > 0 ? `${fee} + 3 bps + SqrtVol` : "0 bps (Frictionless)";
    $("val-rf").textContent = `${Number($("param-rf").value).toFixed(1)}%`;
    $("val-kill-dd").textContent = `${$("param-kill-dd").value}%`;
    $("val-ema").textContent = `${$("param-fast-ema").value} / ${$("param-slow-ema").value}`;
    $("val-rsi-thresh").textContent = `${$("param-rsi-os").value} / ${$("param-rsi-ob").value}`;
    $("val-bb-std").textContent = `${Number($("param-bb-std").value).toFixed(1)} SD`;
    $("val-donchian").textContent = `${$("param-donchian").value} bars`;
    $("val-adx").textContent = $("param-adx").value;
  }

  function syncActiveSecurityChrome() {
    const meta = getInstrumentMeta(state.symbol);
    $("trig-symbol").textContent = meta.symbol;
    $("trig-name").textContent = meta.name;
    $("sidebar-sym-code").textContent = meta.symbol;
    $("sidebar-sym-universe").textContent = meta.universe;
    $("sidebar-sym-name").textContent = meta.name;
    $("sidebar-sym-issuer").textContent = meta.issuer_or_industry;
    $("sector-pill").textContent = meta.universe;

    const sel = $("select-symbol");
    if (sel) sel.value = meta.symbol;
    renderWatchlistBar();
  }

  function renderInstrumentDropdown() {
    const sel = $("select-symbol");
    sel.innerHTML = "";
    for (const inst of state.catalog.instruments) {
      const opt = document.createElement("option");
      opt.value = inst.symbol;
      opt.textContent = `${inst.symbol} — ${inst.name}`;
      if (inst.symbol === state.symbol) opt.selected = true;
      sel.appendChild(opt);
    }
    const countLabel = document.querySelector("#btn-watchlist-manage span");
    if (countLabel) {
      countLabel.textContent = `Browse ${state.catalog.instruments.length} Securities`;
    }
  }

  function renderWatchlistBar() {
    const wrap = $("watchlist-chips");
    if (!wrap) return;
    wrap.innerHTML = "";
    for (const sym of state.watchlist) {
      const meta = getInstrumentMeta(sym);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `watch-chip ${sym === state.symbol ? "active" : ""}`;
      btn.title = `${meta.name} (${meta.universe} · ${meta.issuer_or_industry})`;
      btn.innerHTML = `<strong>${escapeHtml(sym)}</strong><span class="watch-tag">${escapeHtml(
        meta.universe
      )}</span>`;
      btn.addEventListener("click", () => selectPrimarySymbol(sym));
      wrap.appendChild(btn);
    }
  }

  function toggleWatchlistPin(symbol) {
    const upper = symbol.toUpperCase();
    const idx = state.watchlist.indexOf(upper);
    if (idx >= 0) {
      if (state.watchlist.length > 1) {
        state.watchlist.splice(idx, 1);
      }
    } else {
      state.watchlist.push(upper);
    }
    localStorage.setItem("oxide_watchlist_v2", JSON.stringify(state.watchlist));
    renderWatchlistBar();
    renderCommandResults();
  }

  async function selectPrimarySymbol(symbol) {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    state.symbol = clean;
    state.customCandles = null;
    state.customSource = null;
    syncActiveSecurityChrome();

    if (state.activeTab === "arena") {
      await runArenaComparison();
    } else if (state.activeTab === "live") {
      await sendLiveControl({
        action: "configure",
        symbol: state.symbol,
        timeframe: state.timeframe,
      });
    } else {
      await runBacktest();
      if (state.activeTab === "risk" && state.optimizerReport) {
        await runWalkForwardOptimizer();
      }
    }
  }

  /* =================== 220-SECURITY COMMAND PALETTE =================== */

  function openCommandModal(target = "primary") {
    state.commandTarget = target;
    $("cmd-target-label").textContent =
      target === "portfolio" ? "Add to Portfolio Basket" : "Load Active Security";
    $("command-modal").classList.add("open");
    $("command-modal").setAttribute("aria-hidden", "false");
    renderCommandResults();
    setTimeout(() => $("cmd-search-input").focus(), 20);
  }

  function closeCommandModal() {
    $("command-modal").classList.remove("open");
    $("command-modal").setAttribute("aria-hidden", "true");
  }

  function renderCommandResults() {
    if (!state.catalog) return;
    const listEl = $("cmd-results-list");
    const q = state.cmdSearchQuery.trim().toLowerCase();
    const univ = state.cmdUniverseFilter;
    const issuer = state.cmdIssuerFilter;

    const filtered = state.catalog.instruments.filter((inst) => {
      if (univ === "WATCHLIST" && !state.watchlist.includes(inst.symbol)) return false;
      if (univ === "ETF" && inst.sector !== "passive_etf") return false;
      if (univ === "MF" && inst.sector !== "mutual_fund") return false;
      if (
        univ !== "ALL" &&
        univ !== "WATCHLIST" &&
        univ !== "ETF" &&
        univ !== "MF" &&
        inst.universe !== univ
      ) {
        return false;
      }

      if (issuer !== "ALL") {
        const hay = `${inst.issuer_or_industry} ${inst.name} ${inst.sector_label}`.toLowerCase();
        if (!hay.includes(issuer.toLowerCase())) return false;
      }

      if (q) {
        const hay = `${inst.symbol} ${inst.name} ${inst.universe} ${inst.issuer_or_industry} ${inst.sector_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    $("cmd-results-count").textContent = `Showing ${filtered.length} of ${state.catalog.instruments.length} curated securities`;

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-cell">No curated matches for "${escapeHtml(
        state.cmdSearchQuery
      )}". Click "Load Typed Symbol" below to query any US equity, mutual fund, ETF, or crypto pair directly.</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const inst of filtered) {
      const pinned = state.watchlist.includes(inst.symbol);
      const isSelected =
        state.commandTarget === "primary"
          ? inst.symbol === state.symbol
          : state.portfolioSymbols.includes(inst.symbol);

      const row = document.createElement("div");
      row.className = `cmd-row ${isSelected ? "selected" : ""}`;
      row.innerHTML = `
        <button type="button" class="pin-btn ${pinned ? "pinned" : ""}" title="${
        pinned ? "Unpin from Watchlist" : "Pin to Watchlist"
      }">
          <svg class="icon-14"><use href="#ic-pin"></use></svg>
        </button>
        <div class="cmd-sym">${escapeHtml(inst.symbol)}</div>
        <div class="cmd-title">${escapeHtml(inst.name)}</div>
        <div class="cmd-tags">
          <span class="cmd-tag">${escapeHtml(inst.issuer_or_industry)}</span>
          <span class="cmd-tag univ">${escapeHtml(inst.universe)}</span>
        </div>
      `;

      const pinBtn = row.querySelector(".pin-btn");
      pinBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleWatchlistPin(inst.symbol);
      });

      row.addEventListener("click", async () => {
        closeCommandModal();
        if (state.commandTarget === "portfolio") {
          addSymbolToPortfolio(inst.symbol);
        } else {
          await selectPrimarySymbol(inst.symbol);
        }
      });

      frag.appendChild(row);
    }

    listEl.innerHTML = "";
    listEl.appendChild(frag);
  }

  /* =================== STRATEGY CARDS =================== */

  function renderStrategyCards() {
    const wrap = $("strategy-cards");
    wrap.innerHTML = "";
    for (const strat of state.catalog.strategies) {
      const active = strat.id === state.strategyId;
      const card = document.createElement("div");
      card.className = `strat-card ${active ? "active" : ""}`;
      const dotColor = STRAT_COLORS[strat.id] || "#7aa7f7";
      card.innerHTML = `
        <div>
          <div class="strat-name">${escapeHtml(strat.name)}</div>
          <div class="strat-cat">${escapeHtml(strat.category)}</div>
        </div>
        <span class="strat-indicator" style="background:${dotColor}"></span>
      `;
      card.addEventListener("click", async () => {
        state.strategyId = strat.id;
        renderStrategyCards();
        if (state.activeTab === "portfolio" && state.portfolioMode === "strategy_overlay") {
          await runPortfolioEngine();
        } else if (state.activeTab === "live") {
          await sendLiveControl({ action: "configure", strategy_id: state.strategyId });
        } else {
          await runBacktest();
        }
      });
      wrap.appendChild(card);

      if (active) {
        $("bp-summary").textContent = strat.summary;
        $("bp-entry").textContent = strat.entry_rule;
        $("bp-exit").textContent = strat.exit_rule;
        $("bp-profile").textContent = `${strat.expected_profile} · Ideal: ${strat.ideal_regime}`;
      }
    }
  }

  /* =================== WORKSPACE PANEL & CHART LAYER VISIBILITY =================== */

  function syncWorkspacePanelsUI() {
    const map = {
      kpis: "panel-lab-kpis",
      price: "panel-lab-price",
      equity: "panel-lab-equity",
      heatmap: "panel-lab-heatmap",
      blotter: "panel-lab-blotter",
    };
    let visibleCount = 0;
    for (const [key, domId] of Object.entries(map)) {
      const el = $(domId);
      const isVis = Boolean(state.visiblePanels[key]);
      if (isVis) visibleCount += 1;
      if (el) el.style.display = isVis ? "" : "none";
      const checkbox = document.querySelector(`input[data-panel-toggle="${key}"]`);
      if (checkbox) checkbox.checked = isVis;
    }
    $("visible-panels-count").textContent = `${visibleCount}/5`;
    localStorage.setItem("oxide_visible_panels_v2", JSON.stringify(state.visiblePanels));
    requestAnimationFrame(resizeAllCharts);
  }

  function syncLayerSwitchesUI() {
    for (const [k, val] of Object.entries(state.chartLayers)) {
      const cb = document.querySelector(`input[data-layer-toggle="${k}"]`);
      if (cb) cb.checked = Boolean(val);
    }
    for (const [k, val] of Object.entries(state.chartSubpanes)) {
      const cb = document.querySelector(`input[data-pane-toggle="${k}"]`);
      if (cb) cb.checked = Boolean(val);
    }
    renderPriceLegendStrip();
  }

  function renderPriceLegendStrip() {
    const strip = $("price-legend-strip");
    if (!strip) return;
    const items = [];
    if (state.chartLayers.emaFast) {
      items.push(`<span class="leg-chip"><i class="dot" style="background:#38bdf8"></i>Fast EMA</span>`);
    }
    if (state.chartLayers.emaSlow) {
      items.push(`<span class="leg-chip"><i class="dot" style="background:#a78bfa"></i>Slow EMA</span>`);
    }
    if (state.chartLayers.smaRegime) {
      items.push(`<span class="leg-chip"><i class="dot" style="background:#f59e0b"></i>Macro SMA</span>`);
    }
    if (state.chartLayers.bollinger) {
      items.push(`<span class="leg-chip"><i class="dot" style="background:#94a3b8"></i>Bollinger Bands</span>`);
    }
    if (state.chartLayers.donchian) {
      items.push(`<span class="leg-chip"><i class="dot" style="background:#14b8a6"></i>Donchian Channel</span>`);
    }
    if (state.chartLayers.markers) {
      items.push(`<span class="leg-chip"><i class="dot dot-primary"></i>T+1 Entry/Exit Fills</span>`);
    }
    const panes = [];
    if (state.chartSubpanes.volume) panes.push("Volume");
    if (state.chartSubpanes.rsi) panes.push("RSI");
    if (state.chartSubpanes.macd) panes.push("MACD");
    if (state.chartSubpanes.adxAtr) panes.push("ADX/ATR");
    if (panes.length > 0) {
      items.push(`<span class="leg-chip">Sub-Panes: <strong>${panes.join(" · ")}</strong></span>`);
    }
    strip.innerHTML = items.join("");
  }

  /* =================== TRADINGVIEW MULTI-PANE CHARTS & MOOMOO CONTROLS =================== */

  function buildMasterPriceChart(preserveLogicalRange = null) {
    if (state.charts.priceChart) {
      state.charts.priceChart.remove();
      state.charts.priceChart = null;
    }

    const activePaneCount =
      (state.chartSubpanes.volume ? 1 : 0) +
      (state.chartSubpanes.rsi ? 1 : 0) +
      (state.chartSubpanes.macd ? 1 : 0) +
      (state.chartSubpanes.adxAtr ? 1 : 0);

    const dynamicHeight = Math.min(760, 390 + activePaneCount * 95);
    const wrapEl = $("price-chart-wrap");
    if (wrapEl) wrapEl.style.height = `${dynamicHeight}px`;

    const priceEl = $("tv-price-chart");
    priceEl.innerHTML = "";
    const priceChart = LWC.createChart(priceEl, tvThemeOptions(state.chartDragMode === "pan"));

    // Pane 0: Candlesticks + Overlays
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
      {
        color: "#38bdf8",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.chartLayers.emaFast,
      },
      0
    );
    const slowEmaSeries = priceChart.addSeries(
      LWC.LineSeries,
      {
        color: "#a78bfa",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.chartLayers.emaSlow,
      },
      0
    );
    const smaRegimeSeries = priceChart.addSeries(
      LWC.LineSeries,
      {
        color: "#f59e0b",
        lineWidth: 1.8,
        lineStyle: LWC.LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.chartLayers.smaRegime,
      },
      0
    );
    const bbUpperSeries = priceChart.addSeries(
      LWC.LineSeries,
      {
        color: "rgba(148, 163, 184, 0.55)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.chartLayers.bollinger,
      },
      0
    );
    const bbLowerSeries = priceChart.addSeries(
      LWC.LineSeries,
      {
        color: "rgba(148, 163, 184, 0.55)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.chartLayers.bollinger,
      },
      0
    );
    const donchianUpperSeries = priceChart.addSeries(
      LWC.LineSeries,
      {
        color: "rgba(20, 184, 166, 0.75)",
        lineWidth: 1.2,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.chartLayers.donchian,
      },
      0
    );
    const donchianLowerSeries = priceChart.addSeries(
      LWC.LineSeries,
      {
        color: "rgba(20, 184, 166, 0.75)",
        lineWidth: 1.2,
        priceLineVisible: false,
        lastValueVisible: false,
        visible: state.chartLayers.donchian,
      },
      0
    );

    const markersPlugin = LWC.createSeriesMarkers(candleSeries, []);

    // Dynamic Lower Sub-Panes (1..K)
    let nextPaneIdx = 1;
    const stretchFactors = [3.3];

    let volumeSeries = null;
    if (state.chartSubpanes.volume) {
      volumeSeries = priceChart.addSeries(
        LWC.HistogramSeries,
        {
          priceFormat: { type: "volume" },
          priceLineVisible: false,
          lastValueVisible: false,
        },
        nextPaneIdx
      );
      stretchFactors.push(0.85);
      nextPaneIdx += 1;
    }

    let rsiSeries = null;
    if (state.chartSubpanes.rsi) {
      rsiSeries = priceChart.addSeries(
        LWC.LineSeries,
        {
          color: "#f59e0b",
          lineWidth: 1.6,
          priceLineVisible: false,
        },
        nextPaneIdx
      );
      stretchFactors.push(0.95);
      nextPaneIdx += 1;
    }

    let macdHistSeries = null;
    let macdLineSeries = null;
    let macdSignalSeries = null;
    if (state.chartSubpanes.macd) {
      macdHistSeries = priceChart.addSeries(
        LWC.HistogramSeries,
        { priceLineVisible: false, lastValueVisible: false },
        nextPaneIdx
      );
      macdLineSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#38bdf8", lineWidth: 1.4, priceLineVisible: false, lastValueVisible: false },
        nextPaneIdx
      );
      macdSignalSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#fb923c", lineWidth: 1.3, priceLineVisible: false, lastValueVisible: false },
        nextPaneIdx
      );
      stretchFactors.push(1.0);
      nextPaneIdx += 1;
    }

    let adxSeries = null;
    let atrSeries = null;
    if (state.chartSubpanes.adxAtr) {
      adxSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#a78bfa", lineWidth: 1.6, priceLineVisible: false },
        nextPaneIdx
      );
      atrSeries = priceChart.addSeries(
        LWC.LineSeries,
        {
          color: "#14b8a6",
          lineWidth: 1.3,
          lineStyle: LWC.LineStyle.Dashed,
          priceLineVisible: false,
          lastValueVisible: false,
        },
        nextPaneIdx
      );
      stretchFactors.push(0.95);
      nextPaneIdx += 1;
    }

    if (typeof priceChart.panes === "function") {
      const panes = priceChart.panes();
      stretchFactors.forEach((factor, idx) => {
        if (panes[idx] && typeof panes[idx].setStretchFactor === "function") {
          panes[idx].setStretchFactor(factor);
        }
      });
    }

    // Synchronize visible logical range with Equity/Drawdown chart + update date inputs
    priceChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) return;
      syncDateInputsFromLogicalRange(range);
      if (state.syncingRange || !state.charts.equityChart) return;
      state.syncingRange = true;
      state.charts.equityChart.timeScale().setVisibleLogicalRange(range);
      state.syncingRange = false;
    });

    priceChart.subscribeCrosshairMove((param) => {
      if (!state.backtestResult) return;
      if (param && param.time) {
        renderPriceInspector(Number(param.time));
      } else {
        const candles = state.backtestResult.candles;
        if (candles && candles.length > 0) {
          renderPriceInspector(candles[candles.length - 1].timestamp);
        }
      }
    });

    Object.assign(state.charts, {
      priceChart,
      candleSeries,
      fastEmaSeries,
      slowEmaSeries,
      smaRegimeSeries,
      bbUpperSeries,
      bbLowerSeries,
      donchianUpperSeries,
      donchianLowerSeries,
      markersPlugin,
      volumeSeries,
      rsiSeries,
      macdHistSeries,
      macdLineSeries,
      macdSignalSeries,
      adxSeries,
      atrSeries,
    });

    if (state.backtestResult) {
      populateMasterPriceData(state.backtestResult, preserveLogicalRange);
    }
  }

  function initTradingViewCharts() {
    // 1. Master Price Chart (dynamic overlays + subpanes)
    buildMasterPriceChart();

    // 2. Equity + Underwater Drawdown + Rolling Sharpe Chart
    const eqEl = $("tv-equity-chart");
    const equityChart = LWC.createChart(eqEl, tvThemeOptions());
    const stratEqSeries = equityChart.addSeries(
      LWC.AreaSeries,
      {
        lineColor: posHex(),
        topColor: posAlpha(0.24),
        bottomColor: posAlpha(0.01),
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
        topColor: negAlpha(0.04),
        bottomColor: negAlpha(0.32),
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
      panes[0]?.setStretchFactor?.(2.4);
      panes[1]?.setStretchFactor?.(1.0);
      panes[2]?.setStretchFactor?.(1.0);
    }

    equityChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || state.syncingRange || !state.charts.priceChart) return;
      state.syncingRange = true;
      state.charts.priceChart.timeScale().setVisibleLogicalRange(range);
      state.syncingRange = false;
    });

    equityChart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) return;
      const eq = param.seriesData.get(stratEqSeries);
      const bm = param.seriesData.get(benchEqSeries);
      const dd = param.seriesData.get(drawdownSeries);
      const rs = param.seriesData.get(rollingSharpeSeries);
      if (eq) {
        $("hud-equity").innerHTML = `
          <span class="insp-item"><span class="insp-k">Date</span><span class="insp-v">${fmtTime(
            param.time
          )}</span></span>
          <span class="insp-item"><span class="insp-k">Strategy</span><span class="insp-v">${fmtUsd(
            eq.value,
            2
          )}</span></span>
          <span class="insp-item"><span class="insp-k">Benchmark</span><span class="insp-v">${
            bm ? fmtUsd(bm.value, 2) : "—"
          }</span></span>
          <span class="insp-item"><span class="insp-k">Drawdown</span><span class="insp-v negative">${
            dd ? `${dd.value.toFixed(2)}%` : "0.00%"
          }</span></span>
          <span class="insp-item"><span class="insp-k">50B Sharpe</span><span class="insp-v">${
            rs && rs.value != null ? rs.value.toFixed(2) : "—"
          }</span></span>
        `;
      }
    });

    // 3. Multi-Asset Portfolio Chart (Pane 0: Portfolio vs 1/N Benchmark, Pane 1: Drawdown)
    const portChart = LWC.createChart($("tv-portfolio-chart"), tvThemeOptions());
    const portEqSeries = portChart.addSeries(
      LWC.AreaSeries,
      {
        lineColor: posHex(),
        topColor: posAlpha(0.24),
        bottomColor: posAlpha(0.01),
        lineWidth: 2,
      },
      0
    );
    const portBenchSeries = portChart.addSeries(
      LWC.LineSeries,
      {
        color: "#94a3b8",
        lineWidth: 1.5,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
      },
      0
    );
    const portDdSeries = portChart.addSeries(
      LWC.AreaSeries,
      {
        lineColor: negHex(),
        topColor: negAlpha(0.04),
        bottomColor: negAlpha(0.3),
        lineWidth: 1.5,
        invertFilledArea: true,
      },
      1
    );
    if (typeof portChart.panes === "function") {
      const panes = portChart.panes();
      panes[0]?.setStretchFactor?.(2.5);
      panes[1]?.setStretchFactor?.(1.0);
    }

    // 4. Strategy Matrix Chart
    const arenaChart = LWC.createChart($("tv-arena-chart"), tvThemeOptions());

    // 5. Live Paper Broker Charts
    const livePriceChart = LWC.createChart($("tv-live-price-chart"), tvThemeOptions());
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

    const liveEqChart = LWC.createChart($("tv-live-equity-chart"), tvThemeOptions());
    const liveStratEq = liveEqChart.addSeries(LWC.AreaSeries, {
      lineColor: posHex(),
      topColor: posAlpha(0.24),
      bottomColor: posAlpha(0.01),
      lineWidth: 2,
    });
    const liveBenchEq = liveEqChart.addSeries(LWC.LineSeries, {
      color: "#94a3b8",
      lineWidth: 1.4,
      lineStyle: LWC.LineStyle.Dashed,
      priceLineVisible: false,
    });

    Object.assign(state.charts, {
      equityChart,
      stratEqSeries,
      benchEqSeries,
      drawdownSeries,
      rollingSharpeSeries,
      portfolioChart: portChart,
      portEqSeries,
      portBenchSeries,
      portDdSeries,
      arenaChart,
      arenaSeriesList: [],
      livePriceChart,
      liveCandleSeries,
      liveFastSeries,
      liveSlowSeries,
      liveMarkersPlugin,
      liveStopPriceLine: null,
      liveEqChart,
      liveStratEq,
      liveBenchEq,
    });

    attachMasterPriceZoomGestures();
    attachTwoFingerPinchZoom(
      $("tv-equity-chart"),
      () => state.charts.equityChart,
      () => state.backtestResult?.equity_curve?.length || 0
    );
    attachTwoFingerPinchZoom(
      $("tv-portfolio-chart"),
      () => state.charts.portfolioChart,
      () => state.portfolioReport?.equity_curve?.length || 0
    );
    attachTwoFingerPinchZoom(
      $("tv-arena-chart"),
      () => state.charts.arenaChart,
      () => state.arenaResult?.entries?.[0]?.equity_curve?.length || 0
    );
  }

  function coordToLogicalSafe(chart, xPx, plotWidth) {
    const ts = chart.timeScale();
    if (typeof ts.coordinateToLogical === "function") {
      const logical = ts.coordinateToLogical(xPx);
      if (logical != null && Number.isFinite(logical)) return logical;
    }
    const vr = ts.getVisibleLogicalRange();
    if (!vr) return 0;
    const ratio = Math.max(0, Math.min(1, xPx / Math.max(1, plotWidth)));
    return vr.from + ratio * (vr.to - vr.from);
  }

  function attachTwoFingerPinchZoom(el, getChart, getBarCount) {
    if (!el || el.dataset.pinchBound === "1") return;
    el.dataset.pinchBound = "1";

    let pinchStartDist = 0;
    let pinchStartRange = null;
    let pinchAnchorLogical = 0;

    el.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 2) return;
        const chart = getChart();
        const total = getBarCount();
        if (!chart || total < 5) return;
        const vr = chart.timeScale().getVisibleLogicalRange();
        if (!vr) return;

        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pinchStartDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        pinchStartRange = { from: vr.from, to: vr.to };
        const rect = el.getBoundingClientRect();
        const plotW = Math.max(80, rect.width - 68);
        const midX = Math.max(0, Math.min(plotW, (t0.clientX + t1.clientX) / 2 - rect.left));
        const ratio = midX / plotW;
        pinchAnchorLogical = vr.from + ratio * (vr.to - vr.from);
      },
      { passive: false }
    );

    el.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches.length !== 2 || !pinchStartRange || pinchStartDist < 8) return;
        const chart = getChart();
        const total = getBarCount();
        if (!chart || total < 5) return;

        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const curDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const scale = pinchStartDist / curDist;
        const baseSpan = Math.max(5, pinchStartRange.to - pinchStartRange.from);
        const nextSpan = Math.max(6, Math.min(total * 1.12, baseSpan * scale));

        const rect = el.getBoundingClientRect();
        const plotW = Math.max(80, rect.width - 68);
        const midX = Math.max(0, Math.min(plotW, (t0.clientX + t1.clientX) / 2 - rect.left));
        const curRatio = midX / plotW;

        const nextFrom = Math.max(-2, pinchAnchorLogical - curRatio * nextSpan);
        const nextTo = Math.min(total + 3, nextFrom + nextSpan);
        clearPresetHighlight();
        chart.timeScale().setVisibleLogicalRange({ from: nextFrom, to: nextTo });
      },
      { passive: false }
    );

    const endPinch = () => {
      pinchStartDist = 0;
      pinchStartRange = null;
    };
    el.addEventListener("touchend", endPinch);
    el.addEventListener("touchcancel", endPinch);
  }

  function attachMasterPriceZoomGestures() {
    const wrap = $("price-chart-wrap");
    if (!wrap || wrap.dataset.zoomBound === "1") return;
    wrap.dataset.zoomBound = "1";

    attachTwoFingerPinchZoom(
      wrap,
      () => state.charts.priceChart,
      () => state.backtestResult?.candles?.length || 0
    );

    const marqueeEl = $("price-zoom-marquee");
    const badgeEl = $("price-zoom-badge");

    let draggingZoom = false;
    let shiftPanActive = false;
    let startX = 0;
    let panStartRange = null;
    let plotWidth = 1;

    wrap.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest("button")) return;
      const chart = state.charts.priceChart;
      const candles = state.backtestResult?.candles;
      if (!chart || !candles || candles.length < 5) return;

      const rect = wrap.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      const relY = e.clientY - rect.top;
      plotWidth = Math.max(80, rect.width - 70);

      // Leave right price ruler & bottom time ruler free for native axis drag-scaling
      if (relX > plotWidth || relY > rect.height - 30) return;

      const wantZoom = state.chartDragMode === "zoom" ? !e.shiftKey : e.shiftKey;
      if (wantZoom) {
        draggingZoom = true;
        startX = Math.max(0, Math.min(plotWidth, relX));
      } else if (state.chartDragMode === "zoom" && e.shiftKey) {
        shiftPanActive = true;
        startX = relX;
        panStartRange = chart.timeScale().getVisibleLogicalRange();
      }
    });

    window.addEventListener("mousemove", (e) => {
      const chart = state.charts.priceChart;
      const candles = state.backtestResult?.candles;
      if (!chart || !candles || candles.length < 5) return;

      if (shiftPanActive && panStartRange) {
        const rect = wrap.getBoundingClientRect();
        const curX = e.clientX - rect.left;
        const dx = curX - startX;
        const span = panStartRange.to - panStartRange.from;
        const shiftBars = (dx / Math.max(80, plotWidth)) * span;
        clearPresetHighlight();
        chart.timeScale().setVisibleLogicalRange({
          from: panStartRange.from - shiftBars,
          to: panStartRange.to - shiftBars,
        });
        return;
      }

      if (!draggingZoom) return;
      const rect = wrap.getBoundingClientRect();
      const curX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
      const dist = Math.abs(curX - startX);
      if (dist < 6) {
        marqueeEl.hidden = true;
        return;
      }

      const leftPx = Math.min(startX, curX);
      const rightPx = Math.max(startX, curX);
      marqueeEl.hidden = false;
      marqueeEl.style.left = `${leftPx}px`;
      marqueeEl.style.width = `${rightPx - leftPx}px`;

      const l0 = Math.max(0, Math.min(candles.length - 1, Math.floor(coordToLogicalSafe(chart, leftPx, plotWidth))));
      const l1 = Math.max(0, Math.min(candles.length - 1, Math.ceil(coordToLogicalSafe(chart, rightPx, plotWidth))));
      const barsCount = Math.max(1, l1 - l0 + 1);
      badgeEl.textContent = `${fmtIsoDate(candles[l0].timestamp)} -> ${fmtIsoDate(
        candles[l1].timestamp
      )} · ${barsCount} bars`;
    });

    window.addEventListener("mouseup", (e) => {
      if (shiftPanActive) {
        shiftPanActive = false;
        panStartRange = null;
        return;
      }
      if (!draggingZoom) return;
      draggingZoom = false;
      marqueeEl.hidden = true;

      const chart = state.charts.priceChart;
      const candles = state.backtestResult?.candles;
      if (!chart || !candles || candles.length < 5) return;

      const rect = wrap.getBoundingClientRect();
      const endX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
      if (Math.abs(endX - startX) < 10) return;

      const leftPx = Math.min(startX, endX);
      const rightPx = Math.max(startX, endX);
      let fromLog = coordToLogicalSafe(chart, leftPx, plotWidth);
      let toLog = coordToLogicalSafe(chart, rightPx, plotWidth);
      if (toLog - fromLog < 5) {
        const mid = (fromLog + toLog) / 2;
        fromLog = mid - 2.5;
        toLog = mid + 2.5;
      }
      clearPresetHighlight();
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(-1, fromLog - 0.5),
        to: Math.min(candles.length + 1, toLog + 0.5),
      });
    });

    wrap.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      const rect = wrap.getBoundingClientRect();
      if (e.clientX - rect.left > rect.width - 70 || e.clientY - rect.top > rect.height - 30) {
        return;
      }
      applyChartHorizonPreset("ALL");
    });
  }

  function resizeAllCharts() {
    const pairs = [
      [state.charts.priceChart, $("tv-price-chart")],
      [state.charts.equityChart, $("tv-equity-chart")],
      [state.charts.portfolioChart, $("tv-portfolio-chart")],
      [state.charts.arenaChart, $("tv-arena-chart")],
      [state.charts.livePriceChart, $("tv-live-price-chart")],
      [state.charts.liveEqChart, $("tv-live-equity-chart")],
    ];
    for (const [chart, el] of pairs) {
      if (chart && el && el.clientWidth > 0 && el.clientHeight > 0) {
        chart.resize(el.clientWidth, el.clientHeight);
      }
    }
    if (state.backtestResult && state.activeTab === "risk") {
      drawMonteCarloCanvas(state.backtestResult.monte_carlo);
    }
  }

  /* -------- Moomoo-Style Zoom, Pan, Horizon Presets & Date Range Jump -------- */

  function zoomPriceChart(scaleFactor) {
    const ch = state.charts.priceChart;
    const candles = state.backtestResult?.candles;
    if (!ch || !candles || candles.length < 5) return;

    const ts = ch.timeScale();
    const cur = ts.getVisibleLogicalRange() || { from: 0, to: candles.length - 1 };
    const span = Math.max(6, (cur.to - cur.from) * scaleFactor);
    const maxSpan = candles.length * 1.12;
    const clampedSpan = Math.min(maxSpan, Math.max(6, span));
    const center = (cur.from + cur.to) / 2;
    const nextFrom = Math.max(-2, center - clampedSpan / 2);
    const nextTo = Math.min(candles.length + 3, nextFrom + clampedSpan);
    clearPresetHighlight();
    ts.setVisibleLogicalRange({ from: nextFrom, to: nextTo });
  }

  function panPriceChart(direction) {
    const ch = state.charts.priceChart;
    const candles = state.backtestResult?.candles;
    if (!ch || !candles || candles.length < 5) return;

    const ts = ch.timeScale();
    const cur = ts.getVisibleLogicalRange() || { from: 0, to: candles.length - 1 };
    const span = Math.max(6, cur.to - cur.from);
    const delta = span * 0.28 * direction;
    let nextFrom = cur.from + delta;
    let nextTo = cur.to + delta;
    if (nextFrom < -2) {
      nextFrom = -2;
      nextTo = nextFrom + span;
    }
    if (nextTo > candles.length + 2) {
      nextTo = candles.length + 2;
      nextFrom = nextTo - span;
    }
    clearPresetHighlight();
    ts.setVisibleLogicalRange({ from: nextFrom, to: nextTo });
  }

  function clearPresetHighlight() {
    document
      .querySelectorAll("#chart-range-presets .seg-item")
      .forEach((b) => b.classList.remove("active"));
  }

  function applyChartHorizonPreset(code) {
    const ch = state.charts.priceChart;
    const candles = state.backtestResult?.candles;
    if (!ch || !candles || candles.length === 0) return;

    document
      .querySelectorAll("#chart-range-presets .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.range === code));

    if (code === "ALL") {
      ch.timeScale().fitContent();
      state.charts.equityChart?.timeScale().fitContent();
      return;
    }

    const lastTs = candles[candles.length - 1].timestamp;
    const lastDate = new Date(lastTs * 1000);
    let cutoffSec = candles[0].timestamp;

    if (code === "1M") cutoffSec = lastTs - 31 * 86400;
    else if (code === "3M") cutoffSec = lastTs - 92 * 86400;
    else if (code === "6M") cutoffSec = lastTs - 183 * 86400;
    else if (code === "1Y") cutoffSec = lastTs - 366 * 86400;
    else if (code === "YTD") {
      cutoffSec = Math.floor(Date.UTC(lastDate.getUTCFullYear(), 0, 1) / 1000);
    }

    let startIdx = candles.findIndex((c) => c.timestamp >= cutoffSec);
    if (startIdx < 0) startIdx = 0;
    const endIdx = candles.length - 1;
    ch.timeScale().setVisibleLogicalRange({
      from: Math.max(0, startIdx - 1),
      to: endIdx + 2,
    });
  }

  function applyExactDateWindow() {
    const ch = state.charts.priceChart;
    const candles = state.backtestResult?.candles;
    if (!ch || !candles || candles.length === 0) return;

    const fromStr = $("chart-date-from").value;
    const toStr = $("chart-date-to").value;
    if (!fromStr && !toStr) return;

    const fromSec = fromStr
      ? Math.floor(new Date(`${fromStr}T00:00:00Z`).getTime() / 1000)
      : candles[0].timestamp;
    const toSec = toStr
      ? Math.floor(new Date(`${toStr}T23:59:59Z`).getTime() / 1000)
      : candles[candles.length - 1].timestamp;

    const lo = Math.min(fromSec, toSec);
    const hi = Math.max(fromSec, toSec);

    let startIdx = candles.findIndex((c) => c.timestamp >= lo);
    if (startIdx < 0) startIdx = 0;
    let endIdx = candles.length - 1;
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].timestamp <= hi) {
        endIdx = i;
        break;
      }
    }
    if (endIdx <= startIdx) {
      endIdx = Math.min(candles.length - 1, startIdx + 8);
    }

    clearPresetHighlight();
    ch.timeScale().setVisibleLogicalRange({
      from: Math.max(0, startIdx - 1),
      to: Math.min(candles.length + 1, endIdx + 1),
    });
    renderPriceInspector(candles[endIdx].timestamp);
  }

  function syncDateInputsFromLogicalRange(range) {
    const candles = state.backtestResult?.candles;
    if (!candles || candles.length === 0 || !range) return;
    const i0 = Math.max(0, Math.min(candles.length - 1, Math.floor(range.from)));
    const i1 = Math.max(0, Math.min(candles.length - 1, Math.ceil(range.to)));
    const fromEl = $("chart-date-from");
    const toEl = $("chart-date-to");
    if (fromEl && document.activeElement !== fromEl) {
      fromEl.value = fmtIsoDate(candles[i0].timestamp);
    }
    if (toEl && document.activeElement !== toEl) {
      toEl.value = fmtIsoDate(candles[i1].timestamp);
    }
    const resetFloatBtn = $("btn-floating-reset-zoom");
    if (resetFloatBtn) {
      const visibleSpan = range.to - range.from;
      resetFloatBtn.hidden = !(visibleSpan < candles.length * 0.93);
    }
  }

  function zoomToTradeWindow(trade) {
    const candles = state.backtestResult?.candles;
    const ch = state.charts.priceChart;
    if (!candles || !ch || !trade) return;
    const entryIdx = candles.findIndex((c) => c.timestamp >= trade.entry_time);
    const exitIdx = candles.findIndex((c) => c.timestamp >= trade.exit_time);
    if (entryIdx < 0) return;
    const from = Math.max(0, entryIdx - 16);
    const to = Math.min(
      candles.length + 1,
      (exitIdx >= entryIdx ? exitIdx : entryIdx + 10) + 16
    );
    if (!state.visiblePanels.price) {
      state.visiblePanels.price = true;
      syncWorkspacePanelsUI();
    }
    clearPresetHighlight();
    ch.timeScale().setVisibleLogicalRange({ from, to });
    renderPriceInspector(candles[entryIdx].timestamp);
    $("panel-lab-price")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /* -------- Rich Bar + Full Indicator Telemetry Inspector -------- */

  function renderPriceInspector(ts) {
    const bar = state.candleByTs.get(ts);
    if (!bar) return;
    const prevClose = state.prevCloseByTs.get(ts) || bar.open;
    const chgPct = prevClose > 0 ? ((bar.close - prevClose) / prevClose) * 100 : 0;
    const rangePct = bar.low > 0 ? ((bar.high - bar.low) / bar.low) * 100 : 0;
    const ind = state.indicatorByTs.get(ts);

    const chgCls = chgPct >= 0 ? "positive" : "negative";
    const parts = [
      `<span class="insp-item"><span class="insp-k">Date</span><span class="insp-v">${fmtTime(
        ts
      )}</span></span>`,
      `<span class="insp-item"><span class="insp-k">O</span><span class="insp-v">${fmtPrice(
        bar.open
      )}</span></span>`,
      `<span class="insp-item"><span class="insp-k">H</span><span class="insp-v">${fmtPrice(
        bar.high
      )}</span></span>`,
      `<span class="insp-item"><span class="insp-k">L</span><span class="insp-v">${fmtPrice(
        bar.low
      )}</span></span>`,
      `<span class="insp-item"><span class="insp-k">C</span><span class="insp-v ${chgCls}">${fmtPrice(
        bar.close
      )} (${fmtPct(chgPct)})</span></span>`,
      `<span class="insp-item"><span class="insp-k">Rng</span><span class="insp-v">${rangePct.toFixed(
        2
      )}%</span></span>`,
      `<span class="insp-item"><span class="insp-k">Vol</span><span class="insp-v">${fmtVol(
        bar.volume
      )}</span></span>`,
    ];

    if (ind) {
      if (ind.ema_fast != null) {
        parts.push(
          `<span class="insp-item"><span class="insp-k">EMA-F</span><span class="insp-v" style="color:#38bdf8">${fmtPrice(
            ind.ema_fast
          )}</span></span>`
        );
      }
      if (ind.ema_slow != null) {
        parts.push(
          `<span class="insp-item"><span class="insp-k">EMA-S</span><span class="insp-v" style="color:#a78bfa">${fmtPrice(
            ind.ema_slow
          )}</span></span>`
        );
      }
      if (ind.rsi != null) {
        parts.push(
          `<span class="insp-item"><span class="insp-k">RSI</span><span class="insp-v">${ind.rsi.toFixed(
            1
          )}</span></span>`
        );
      }
      if (ind.macd_hist != null) {
        parts.push(
          `<span class="insp-item"><span class="insp-k">MACD-H</span><span class="insp-v">${ind.macd_hist.toFixed(
            3
          )}</span></span>`
        );
      }
      if (ind.adx != null && ind.atr != null) {
        parts.push(
          `<span class="insp-item"><span class="insp-k">ADX/ATR</span><span class="insp-v">${ind.adx.toFixed(
            1
          )} / ${fmtPrice(ind.atr)}</span></span>`
        );
      }
    }

    $("hud-price").innerHTML = parts.join("");
  }

  /* =================== BACKTEST EXECUTION & TEAR-SHEET RENDERING =================== */

  async function runBacktest() {
    const btn = $("btn-run-primary");
    btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let resData;

      if (state.runtimeMode === "server") {
        const resp = await fetch("./api/backtest", {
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
        resData = await resp.json();
      } else {
        let candles = state.customCandles;
        let source = state.customSource || "Imported OHLCV CSV (WASM)";
        if (!candles || candles.length < 30) {
          const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);
          candles = ds.candles;
          source = ds.source;
        }
        resData = JSON.parse(
          state.wasm.wasm_run_backtest_json(
            JSON.stringify({
              symbol: state.symbol,
              timeframe: state.timeframe,
              data_source: source,
              candles,
              strategy_id: state.strategyId,
              params,
              risk,
            })
          )
        );
      }

      state.backtestResult = resData;
      indexBacktestTelemetry(resData);
      renderTearSheetLab(resData);
      renderRiskAndWalkForward(resData);
    } catch (err) {
      $("global-datasource").textContent = `Backtest error: ${err.message || err}`;
    } finally {
      btn.disabled = false;
    }
  }

  function indexBacktestTelemetry(res) {
    state.candleByTs.clear();
    state.prevCloseByTs.clear();
    state.indicatorByTs.clear();
    const candles = res.candles || [];
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      state.candleByTs.set(c.timestamp, c);
      state.prevCloseByTs.set(c.timestamp, i > 0 ? candles[i - 1].close : c.open);
    }
    for (const ind of res.indicators || []) {
      state.indicatorByTs.set(ind.timestamp, ind);
    }
  }

  function renderTearSheetLab(res) {
    const m = res.metrics;
    const isCrypto = isCryptoSymbol(res.symbol);

    $("global-datasource").textContent = `${res.data_source} (${res.candles.length} bars)`;
    $("strip-instrument-title").textContent = `${res.symbol} — ${res.instrument_name}`;
    $("strip-ann-factor").textContent = isCrypto ? "Sqrt(365.25)" : "Sqrt(252)";

    const lastInd = res.indicators[res.indicators.length - 1];
    if (lastInd) {
      const regMap = {
        trending_bull: "Trending Bull",
        trending_bear: "Trending Bear",
        ranging: "Mean-Reverting Range",
        volatility_squeeze: "Volatility Squeeze",
        high_volatility: "High-Vol Shock",
      };
      $("header-regime-val").textContent = regMap[lastInd.regime] || lastInd.regime;
    }

    // 1. Vital KPIs
    const retEl = $("kpi-return");
    retEl.textContent = `${fmtPct(m.total_return_pct)} (${fmtUsd(m.final_equity, 0)})`;
    retEl.className = `kpi-value ${m.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("kpi-alpha").textContent = `B&H: ${fmtPct(m.benchmark_return_pct)} | Alpha: ${fmtPct(
      m.alpha_pct
    )}`;

    const srEl = $("kpi-sharpe");
    srEl.textContent = m.sharpe_ratio.toFixed(2);
    srEl.className = `kpi-value ${m.sharpe_ratio >= 0.8 ? "positive" : ""}`;
    $("kpi-dsr-badge").textContent = `DSR ${m.deflated_sharpe_pct.toFixed(0)}%`;
    $("kpi-sortino").textContent = `Sortino: ${m.sortino_ratio.toFixed(2)} | Vol: ${m.annualized_volatility_pct.toFixed(
      1
    )}%`;

    const cagrEl = $("kpi-cagr");
    cagrEl.textContent = fmtPct(m.cagr_pct);
    cagrEl.className = `kpi-value ${m.cagr_pct >= 0 ? "positive" : "negative"}`;
    $("kpi-beta-ir").textContent = `Beta: ${m.beta.toFixed(2)} | Info Ratio: ${m.information_ratio.toFixed(
      2
    )}`;

    $("kpi-dd").textContent = `-${m.max_drawdown_pct.toFixed(2)}%`;
    $("kpi-dd-dur").textContent = `Longest Underwater: ${m.max_drawdown_duration_bars} bars | Ulcer: ${m.ulcer_index.toFixed(
      2
    )}`;

    $("kpi-cvar").textContent = `-${Math.abs(m.cvar_95_pct).toFixed(2)}%`;
    $("kpi-var-skew").textContent = `VaR 95%: -${Math.abs(m.var_95_pct).toFixed(
      2
    )}% | Skew: ${m.return_skewness.toFixed(2)}`;

    $("kpi-win-pf").textContent = `${m.win_rate_pct.toFixed(1)}% / ${m.profit_factor.toFixed(2)}x`;
    $("kpi-trades-fees").textContent = `${m.total_trades} trades | Cost: ${fmtUsd(
      m.total_fees_usd,
      0
    )} (${m.avg_impact_bps.toFixed(1)} bps)`;

    $("lab-price-title").textContent = `${res.symbol} (${res.timeframe.toUpperCase()}) — ${
      res.strategy_name
    }`;

    // 2. Populate Multi-Pane Price Chart + Overlays + Sub-panes
    populateMasterPriceData(res, null);

    // 3. Populate Equity + Underwater Drawdown + Rolling Sharpe Chart
    const eqData = res.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity }));
    const bmData = res.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity }));
    const ddData = res.equity_curve.map((e) => ({ time: e.timestamp, value: -e.drawdown_pct }));
    const rsData = res.rolling_metrics
      .filter((r) => r.rolling_sharpe != null)
      .map((r) => ({ time: r.timestamp, value: r.rolling_sharpe }));

    state.charts.stratEqSeries.applyOptions({
      lineColor: posHex(),
      topColor: posAlpha(0.24),
      bottomColor: posAlpha(0.01),
    });
    state.charts.drawdownSeries.applyOptions({
      lineColor: negHex(),
      topColor: negAlpha(0.04),
      bottomColor: negAlpha(0.32),
    });
    state.charts.stratEqSeries.setData(eqData);
    state.charts.benchEqSeries.setData(bmData);
    state.charts.drawdownSeries.setData(ddData);
    state.charts.rollingSharpeSeries.setData(rsData);
    state.charts.equityChart.priceScale("right").applyOptions({
      mode: state.equityLogScale ? LWC.PriceScaleMode.Logarithmic : LWC.PriceScaleMode.Normal,
    });
    state.charts.equityChart.timeScale().fitContent();

    // 4. Monthly Heatmap & Blotter
    renderMonthlyHeatmap(res.monthly_returns);
    renderTradeBlotter(res.trades);
  }

  function populateMasterPriceData(res, preserveLogicalRange) {
    const ch = state.charts;
    if (!ch.priceChart || !ch.candleSeries) return;

    const candleData = res.candles.map((c) => ({
      time: c.timestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    ch.candleSeries.applyOptions({
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    ch.candleSeries.setData(candleData);

    const fastData = [];
    const slowData = [];
    const smaData = [];
    const bbUp = [];
    const bbLo = [];
    const dcUp = [];
    const dcLo = [];
    const rsiData = [];
    const macdHist = [];
    const macdLine = [];
    const macdSig = [];
    const adxData = [];
    const atrData = [];

    for (const ind of res.indicators) {
      const t = ind.timestamp;
      if (ind.ema_fast != null) fastData.push({ time: t, value: ind.ema_fast });
      if (ind.ema_slow != null) slowData.push({ time: t, value: ind.ema_slow });
      if (ind.sma_regime != null) smaData.push({ time: t, value: ind.sma_regime });
      if (ind.bb_upper != null) bbUp.push({ time: t, value: ind.bb_upper });
      if (ind.bb_lower != null) bbLo.push({ time: t, value: ind.bb_lower });
      if (ind.donchian_upper != null) dcUp.push({ time: t, value: ind.donchian_upper });
      if (ind.donchian_lower != null) dcLo.push({ time: t, value: ind.donchian_lower });
      if (ind.rsi != null) rsiData.push({ time: t, value: ind.rsi });
      if (ind.macd_hist != null) {
        macdHist.push({
          time: t,
          value: ind.macd_hist,
          color: ind.macd_hist >= 0 ? posAlpha(0.65) : negAlpha(0.65),
        });
      }
      if (ind.macd_line != null) macdLine.push({ time: t, value: ind.macd_line });
      if (ind.macd_signal != null) macdSig.push({ time: t, value: ind.macd_signal });
      if (ind.adx != null) adxData.push({ time: t, value: ind.adx });
      if (ind.atr != null) atrData.push({ time: t, value: ind.atr });
    }

    ch.fastEmaSeries.setData(fastData);
    ch.slowEmaSeries.setData(slowData);
    ch.smaRegimeSeries.setData(smaData);
    ch.bbUpperSeries.setData(bbUp);
    ch.bbLowerSeries.setData(bbLo);
    ch.donchianUpperSeries.setData(dcUp);
    ch.donchianLowerSeries.setData(dcLo);

    if (ch.volumeSeries) {
      ch.volumeSeries.setData(
        res.candles.map((c) => ({
          time: c.timestamp,
          value: c.volume,
          color: c.close >= c.open ? posAlpha(0.45) : negAlpha(0.45),
        }))
      );
    }
    if (ch.rsiSeries) ch.rsiSeries.setData(rsiData);
    if (ch.macdHistSeries) ch.macdHistSeries.setData(macdHist);
    if (ch.macdLineSeries) ch.macdLineSeries.setData(macdLine);
    if (ch.macdSignalSeries) ch.macdSignalSeries.setData(macdSig);
    if (ch.adxSeries) ch.adxSeries.setData(adxData);
    if (ch.atrSeries) ch.atrSeries.setData(atrData);

    updatePriceMarkers(res);

    if (preserveLogicalRange) {
      ch.priceChart.timeScale().setVisibleLogicalRange(preserveLogicalRange);
    } else {
      document
        .querySelectorAll("#chart-range-presets .seg-item")
        .forEach((b) => b.classList.toggle("active", b.dataset.range === "ALL"));
      ch.priceChart.timeScale().fitContent();
    }

    if (res.candles.length > 0) {
      $("chart-date-from").value = fmtIsoDate(res.candles[0].timestamp);
      $("chart-date-to").value = fmtIsoDate(res.candles[res.candles.length - 1].timestamp);
      renderPriceInspector(res.candles[res.candles.length - 1].timestamp);
    }
  }

  function updatePriceMarkers(res) {
    if (!state.charts.markersPlugin || !res) return;
    const markers = [];

    if (state.chartLayers.markers) {
      for (const tr of res.trades) {
        markers.push({
          time: tr.entry_time,
          position: "belowBar",
          color: posHex(),
          shape: "arrowUp",
          text: `BUY ${fmtPrice(tr.entry_price)}`,
        });
        markers.push({
          time: tr.exit_time,
          position: "aboveBar",
          color: tr.net_pnl >= 0 ? posHex() : negHex(),
          shape: "arrowDown",
          text: `${tr.net_pnl >= 0 ? "+" : ""}${tr.return_pct.toFixed(1)}%`,
        });
      }
    }

    if (state.chartLayers.oosSplit && res.walk_forward?.split_timestamp) {
      markers.push({
        time: res.walk_forward.split_timestamp,
        position: "aboveBar",
        color: "#f59e0b",
        shape: "circle",
        text: "70/30 OOS SPLIT",
      });
    }

    markers.sort((a, b) => a.time - b.time);
    state.charts.markersPlugin.setMarkers(markers);
  }

  function applyOverlayVisibilities() {
    const ch = state.charts;
    if (!ch.priceChart) return;
    ch.fastEmaSeries?.applyOptions({ visible: state.chartLayers.emaFast });
    ch.slowEmaSeries?.applyOptions({ visible: state.chartLayers.emaSlow });
    ch.smaRegimeSeries?.applyOptions({ visible: state.chartLayers.smaRegime });
    ch.bbUpperSeries?.applyOptions({ visible: state.chartLayers.bollinger });
    ch.bbLowerSeries?.applyOptions({ visible: state.chartLayers.bollinger });
    ch.donchianUpperSeries?.applyOptions({ visible: state.chartLayers.donchian });
    ch.donchianLowerSeries?.applyOptions({ visible: state.chartLayers.donchian });
    if (state.backtestResult) {
      updatePriceMarkers(state.backtestResult);
    }
    renderPriceLegendStrip();
  }

  function renderMonthlyHeatmap(rows) {
    const table = $("monthly-heatmap-table");
    if (!rows || rows.length === 0) {
      table.innerHTML = `<tr><td class="empty-cell">Insufficient calendar history for monthly distribution</td></tr>`;
      return;
    }

    let html = `<thead><tr><th>Year</th>${MONTH_NAMES.map((m) => `<th>${m}</th>`).join(
      ""
    )}<th>YTD</th></tr></thead><tbody>`;

    for (const r of rows) {
      html += `<tr><td class="yr-col">${r.year}</td>`;
      for (let m = 0; m < 12; m++) {
        const val = r.months[m];
        if (val == null) {
          html += `<td style="color:var(--text-muted)">—</td>`;
        } else {
          const intensity = Math.min(0.45, Math.max(0.08, Math.abs(val) / 14));
          const bg = val >= 0 ? posAlpha(intensity) : negAlpha(intensity);
          const fg = val >= 0 ? posHex() : negHex();
          html += `<td style="background:${bg};color:${fg};font-weight:500">${
            val >= 0 ? "+" : ""
          }${val.toFixed(1)}%</td>`;
        }
      }
      const ytdCls = r.ytd_pct >= 0 ? "positive" : "negative";
      html += `<td class="${ytdCls}" style="font-weight:600">${fmtPct(r.ytd_pct)}</td></tr>`;
    }
    html += `</tbody>`;
    table.innerHTML = html;
  }

  function renderTradeBlotter(trades) {
    const tbody = $("blotter-tbody");
    const filtered = (trades || []).filter((t) => {
      if (state.tradeFilter === "win") return t.net_pnl >= 0;
      if (state.tradeFilter === "loss") return t.net_pnl < 0;
      return true;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No completed round-trip trades match the active filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    const reversed = [...filtered].reverse();
    for (const tr of reversed) {
      const cls = tr.net_pnl >= 0 ? "positive" : "negative";
      const row = document.createElement("tr");
      row.title = "Click to zoom price chart directly to this trade window";
      row.innerHTML = `
        <td class="mono-val">#${tr.id}</td>
        <td class="mono-val">${fmtTime(tr.signal_time)} &rarr; ${fmtTime(tr.entry_time)}</td>
        <td class="num-col">${fmtPrice(tr.entry_price)} &rarr; ${fmtPrice(tr.exit_price)}</td>
        <td class="num-col">${tr.quantity.toFixed(3)} (${fmtUsd(tr.notional, 0)})</td>
        <td class="num-col">${tr.bars_held}B</td>
        <td class="num-col">${tr.slippage_impact_bps.toFixed(1)} bps</td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtUsd(tr.net_pnl, 2)}</td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtPct(tr.return_pct)}</td>
        <td>
          <div style="font-size:11.5px">${escapeHtml(tr.entry_reason)}</div>
          <div style="font-size:11px;color:var(--text-muted)">Exit: ${escapeHtml(
            tr.exit_reason
          )}</div>
        </td>
      `;
      row.addEventListener("click", () => zoomToTradeWindow(tr));
      tbody.appendChild(row);
    }
  }

  /* =================== VIEW 2: MULTI-ASSET PORTFOLIO BUILDER =================== */

  function renderPortfolioBasketTags() {
    const wrap = $("portfolio-basket-tags");
    if (!wrap) return;
    wrap.innerHTML = "";
    for (const sym of state.portfolioSymbols) {
      const meta = getInstrumentMeta(sym);
      const tag = document.createElement("div");
      tag.className = "basket-tag";
      tag.innerHTML = `
        <strong>${escapeHtml(sym)}</strong>
        <span>${escapeHtml(meta.universe)}</span>
        <button type="button" class="basket-remove" title="Remove ${escapeHtml(sym)}">
          <svg class="icon-13"><use href="#ic-close"></use></svg>
        </button>
      `;
      tag.querySelector(".basket-remove").addEventListener("click", () => {
        if (state.portfolioSymbols.length <= 2) return;
        state.portfolioSymbols = state.portfolioSymbols.filter((s) => s !== sym);
        document
          .querySelectorAll("#portfolio-presets .preset-chip")
          .forEach((b) => b.classList.remove("active"));
        renderPortfolioBasketTags();
      });
      wrap.appendChild(tag);
    }
  }

  function addSymbolToPortfolio(symbol) {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    if (state.portfolioSymbols.includes(clean)) return;
    if (state.portfolioSymbols.length >= 8) {
      state.portfolioSymbols.shift();
    }
    state.portfolioSymbols.push(clean);
    document
      .querySelectorAll("#portfolio-presets .preset-chip")
      .forEach((b) => b.classList.remove("active"));
    renderPortfolioBasketTags();
    if (state.activeTab === "portfolio") {
      runPortfolioEngine();
    }
  }

  async function runPortfolioEngine() {
    if (state.portfolioSymbols.length < 2) return;
    const btn = $("btn-run-portfolio");
    btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let report;

      if (state.runtimeMode === "server") {
        const resp = await fetch("./api/portfolio", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbols: state.portfolioSymbols,
            limit: state.limit,
            twelve_data_key: state.twelveDataKey || null,
            allocation_mode: state.portfolioMode,
            strategy_id: state.strategyId,
            params,
            risk,
          }),
        });
        if (!resp.ok) throw new Error(await resp.text());
        report = await resp.json();
      } else {
        const datasets = await Promise.all(
          state.portfolioSymbols.map((sym) => loadWasmMarketDataset(sym, "1d", state.limit))
        );
        const assets = datasets.map((ds) => ({
          symbol: ds.symbol,
          candles: ds.candles,
        }));
        report = JSON.parse(
          state.wasm.wasm_run_portfolio_json(
            JSON.stringify({
              assets,
              allocation_mode: state.portfolioMode,
              strategy_id: state.strategyId,
              params,
              risk,
            })
          )
        );
      }

      state.portfolioReport = report;
      renderPortfolioReport(report);
    } catch (err) {
      $("port-kpi-ret").textContent = "Error";
      $("port-kpi-eq").textContent = String(err.message || err);
    } finally {
      btn.disabled = false;
    }
  }

  function renderPortfolioReport(rep) {
    const m = rep.metrics;
    const retEl = $("port-kpi-ret");
    retEl.textContent = fmtPct(m.total_return_pct);
    retEl.className = `kpi-value ${m.total_return_pct >= 0 ? "positive" : "negative"}`;
    $("port-kpi-eq").textContent = `Final Equity: ${fmtUsd(m.final_equity, 0)} (B&H: ${fmtPct(
      m.benchmark_return_pct
    )})`;

    $("port-kpi-sharpe").textContent = m.sharpe_ratio.toFixed(2);
    $("port-kpi-sortino").textContent = `Sortino: ${m.sortino_ratio.toFixed(
      2
    )} | Calmar: ${m.calmar_ratio.toFixed(2)}`;

    $("port-kpi-vol").textContent = `${m.annualized_volatility_pct.toFixed(2)}%`;
    $("port-kpi-wvol").textContent = `Standalone Weighted Vol: ${rep.weighted_avg_asset_vol_pct.toFixed(
      2
    )}%`;

    $("port-kpi-div").textContent = `-${rep.diversification_benefit_pct.toFixed(1)}% Vol`;
    $("port-kpi-dd").textContent = `-${Math.abs(m.max_drawdown_pct).toFixed(2)}%`;
    $("port-kpi-cvar").textContent = `95% Tail CVaR: -${Math.abs(m.cvar_95_pct).toFixed(2)}%`;
    $("port-kpi-bars").textContent = `${rep.aligned_bars} Days`;
    $("port-kpi-cagr").textContent = `CAGR: ${fmtPct(m.cagr_pct)}`;

    // Portfolio Chart
    if (state.charts.portfolioChart) {
      state.charts.portEqSeries.applyOptions({
        lineColor: posHex(),
        topColor: posAlpha(0.24),
        bottomColor: posAlpha(0.01),
      });
      state.charts.portDdSeries.applyOptions({
        lineColor: negHex(),
        topColor: negAlpha(0.04),
        bottomColor: negAlpha(0.3),
      });
      state.charts.portEqSeries.setData(
        rep.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity }))
      );
      state.charts.portBenchSeries.setData(
        rep.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity }))
      );
      state.charts.portDdSeries.setData(
        rep.equity_curve.map((e) => ({ time: e.timestamp, value: -e.drawdown_pct }))
      );
      state.charts.portfolioChart.timeScale().fitContent();
      requestAnimationFrame(resizeAllCharts);
    }

    // Constituent Attribution Table
    const tbody = $("portfolio-attr-tbody");
    tbody.innerHTML = rep.attributions
      .map((a) => {
        const retCls = a.asset_return_pct >= 0 ? "positive" : "negative";
        const cCls = a.return_contribution_pct >= 0 ? "positive" : "negative";
        return `
          <tr>
            <td class="mono-val" style="font-weight:600">${escapeHtml(a.symbol)}</td>
            <td>
              <div>${escapeHtml(a.name)}</div>
              <div style="font-size:10.5px;color:var(--text-muted)">${escapeHtml(
                a.sector_label
              )}</div>
            </td>
            <td class="num-col" style="font-weight:600">${a.weight_pct.toFixed(1)}%</td>
            <td class="num-col ${retCls}">${fmtPct(a.asset_return_pct)}</td>
            <td class="num-col">${a.annualized_volatility_pct.toFixed(1)}%</td>
            <td class="num-col">${a.standalone_sharpe.toFixed(2)}</td>
            <td class="num-col ${cCls}" style="font-weight:600">${fmtPct(
          a.return_contribution_pct
        )}</td>
          </tr>
        `;
      })
      .join("");

    renderPortfolioCorrelation(rep);
  }

  function renderPortfolioCorrelation(rep) {
    const wrap = $("portfolio-corr-wrap");
    const syms = rep.symbols;
    const mat = rep.correlation_matrix;
    if (!syms || !mat || syms.length === 0) return;

    let html = `<table class="corr-table"><thead><tr><th></th>${syms
      .map((s) => `<th>${escapeHtml(s)}</th>`)
      .join("")}</tr></thead><tbody>`;

    for (let i = 0; i < syms.length; i++) {
      html += `<tr><th style="text-align:left">${escapeHtml(syms[i])}</th>`;
      for (let j = 0; j < syms.length; j++) {
        const val = mat[i][j];
        let bg = "var(--bg-elevated)";
        let fg = "var(--text-primary)";
        if (i === j) {
          bg = "var(--bg-tonal-strong)";
          fg = "var(--accent-primary)";
        } else if (val >= 0) {
          bg = `rgba(122, 167, 247, ${(Math.abs(val) * 0.34).toFixed(2)})`;
        } else {
          bg = posAlpha((Math.abs(val) * 0.36).toFixed(2));
          fg = posHex();
        }
        html += `<td style="background:${bg};color:${fg}">${val.toFixed(2)}</td>`;
      }
      html += `</tr>`;
    }
    html += `</tbody></table>`;
    wrap.innerHTML = html;
  }

  /* =================== VIEW 3: WALK-FORWARD, 54-GRID OPTIMIZER & MONTE CARLO =================== */

  function renderRiskAndWalkForward(res) {
    const wf = res.walk_forward;
    const mc = res.monte_carlo;
    const sens = res.sensitivity;

    $("wf-verdict-badge").textContent = wf.verdict;
    $("wf-verdict-badge").className =
      wf.verdict === "ROBUST" || wf.verdict === "STABLE"
        ? "positive"
        : wf.verdict === "OVERFIT_WARNING"
        ? "negative"
        : "";

    $("wf-is-ret").textContent = fmtPct(wf.in_sample_metrics.total_return_pct);
    $("wf-is-sub").textContent = `Sharpe: ${wf.in_sample_metrics.sharpe_ratio.toFixed(
      2
    )} | DD: -${wf.in_sample_metrics.max_drawdown_pct.toFixed(1)}%`;

    const oosEl = $("wf-oos-ret");
    oosEl.textContent = fmtPct(wf.out_of_sample_metrics.total_return_pct);
    oosEl.className = `kpi-value ${
      wf.out_of_sample_metrics.total_return_pct >= 0 ? "positive" : "negative"
    }`;
    $("wf-oos-sub").textContent = `Sharpe: ${wf.out_of_sample_metrics.sharpe_ratio.toFixed(
      2
    )} | DD: -${wf.out_of_sample_metrics.max_drawdown_pct.toFixed(1)}%`;

    $("sens-score").textContent = `${sens.profitable_neighbors_pct.toFixed(0)}% Profitable`;
    $("sens-verdict").textContent = `Plateau: ${sens.plateau_verdict}`;

    $("mc-median").textContent = fmtUsd(mc.median_final_equity, 0);
    $("mc-prob").textContent = `Prob. of Profit: ${mc.prob_profit_pct.toFixed(1)}%`;
    $("mc-p5").textContent = fmtUsd(mc.p5_final_equity, 0);
    $("mc-p95").textContent = `95% Upside (P95): ${fmtUsd(mc.p95_final_equity, 0)}`;
    $("mc-tail-dd").textContent = `-${mc.p95_max_drawdown_pct.toFixed(2)}%`;

    $("wf-summary-text").textContent = wf.summary;

    renderSensitivityGrid(sens);
    drawMonteCarloCanvas(mc);
  }

  async function runWalkForwardOptimizer() {
    const btn = $("btn-run-optimizer");
    btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let report;

      if (state.runtimeMode === "server") {
        const resp = await fetch("./api/optimize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: state.symbol,
            timeframe: state.timeframe,
            limit: state.limit,
            twelve_data_key: state.twelveDataKey || null,
            custom_candles: state.customCandles,
            strategy_id: state.strategyId,
            objective: state.optimizerObjective,
            params,
            risk,
          }),
        });
        report = await resp.json();
      } else {
        let candles = state.customCandles;
        if (!candles || candles.length < 50) {
          const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);
          candles = ds.candles;
        }
        report = JSON.parse(
          state.wasm.wasm_optimize_strategy_json(
            JSON.stringify({
              symbol: state.symbol,
              candles,
              strategy_id: state.strategyId,
              objective: state.optimizerObjective,
              params,
              risk,
            })
          )
        );
      }

      state.optimizerReport = report;
      renderOptimizerCandidates(report);
    } catch (err) {
      $("optimizer-tbody").innerHTML = `<tr><td colspan="9" class="empty-cell">Optimization error: ${escapeHtml(
        err.message || err
      )}</td></tr>`;
    } finally {
      btn.disabled = false;
    }
  }

  function renderOptimizerCandidates(report) {
    const tbody = $("optimizer-tbody");
    if (!report || !report.top_candidates || report.top_candidates.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No parameter sets met minimum trade count on ${escapeHtml(
        state.symbol
      )}.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    for (const c of report.top_candidates) {
      const isCls = c.in_sample_return_pct >= 0 ? "positive" : "negative";
      const oosCls = c.out_of_sample_return_pct >= 0 ? "positive" : "negative";
      const badgeCls =
        c.robustness_verdict === "VALIDATED"
          ? "badge-pass"
          : c.robustness_verdict === "MODERATE"
          ? "badge-warn"
          : "badge-fail";

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val">#${c.rank}</td>
        <td class="mono-val">Fast ${c.params.fast_ema_period} / Slow ${
        c.params.slow_ema_period
      } / Stop ${c.atr_stop_multiplier.toFixed(1)}x / RSI ${c.params.rsi_oversold.toFixed(0)}</td>
        <td class="num-col" style="font-weight:600">${c.objective_score.toFixed(2)}</td>
        <td class="num-col ${isCls}">${fmtPct(c.in_sample_return_pct)} (${
        c.in_sample_trades
      }T)</td>
        <td class="num-col negative">-${c.in_sample_max_dd_pct.toFixed(1)}%</td>
        <td class="num-col ${oosCls}" style="font-weight:600">${fmtPct(
        c.out_of_sample_return_pct
      )} (${c.out_of_sample_trades}T)</td>
        <td class="num-col">${c.out_of_sample_sharpe.toFixed(2)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(c.robustness_verdict)}</span></td>
        <td><button type="button" class="btn-tonal xs">Apply Parameters</button></td>
      `;

      tr.querySelector("button").addEventListener("click", async () => {
        $("param-fast-ema").value = String(c.params.fast_ema_period);
        $("param-slow-ema").value = String(c.params.slow_ema_period);
        $("param-donchian").value = String(c.params.donchian_period);
        $("param-rsi-os").value = String(Math.round(c.params.rsi_oversold));
        $("param-atr-mult").value = String(c.atr_stop_multiplier);
        syncSliderLabels();
        await runBacktest();
      });

      tbody.appendChild(tr);
    }
  }

  function renderSensitivityGrid(sens) {
    const wrap = $("sensitivity-grid-wrap");
    if (!sens || !sens.cells) return;
    wrap.innerHTML = `<div class="sens-grid">${sens.cells
      .map((cell) => {
        const intensity = Math.min(0.32, Math.max(0.06, Math.abs(cell.total_return_pct) / 35));
        const bg = cell.total_return_pct >= 0 ? posAlpha(intensity) : negAlpha(intensity);
        const cls = cell.total_return_pct >= 0 ? "positive" : "negative";
        return `
          <div class="sens-cell" style="background:${bg}">
            <div class="sens-params">EMA ${cell.fast_ema_period} · ${cell.atr_stop_multiplier.toFixed(
          1
        )}x ATR</div>
            <div class="sens-ret ${cls}">${fmtPct(cell.total_return_pct)}</div>
            <div class="sens-sr">Sharpe ${cell.sharpe_ratio.toFixed(2)}</div>
          </div>
        `;
      })
      .join("")}</div>`;
  }

  function drawMonteCarloCanvas(mc) {
    const canvas = $("canvas-mc");
    if (!canvas || !mc || !mc.fan || !mc.fan.p50 || mc.fan.p50.length < 2) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const { p5, p25, p50, p75, p95 } = mc.fan;
    const n = p50.length;
    const allVals = [...p5, ...p95];
    const minV = Math.min(...allVals) * 0.98;
    const maxV = Math.max(...allVals) * 1.02 || 1;

    const pad = { l: 58, r: 16, t: 14, b: 24 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    const xAt = (i) => pad.l + (i / (n - 1)) * pw;
    const yAt = (v) => pad.t + (1 - (v - minV) / (maxV - minV || 1)) * ph;

    // Grid lines
    ctx.strokeStyle =
      state.theme === "light" ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.07)";
    ctx.fillStyle = state.theme === "light" ? "#6b7280" : "#8b95a5";
    ctx.font = "11px 'IBM Plex Mono', monospace";
    for (let g = 0; g <= 4; g++) {
      const val = minV + ((maxV - minV) * g) / 4;
      const y = yAt(val);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.fillText(fmtUsd(val, 0), 4, y + 4);
    }

    const fillBand = (upper, lower, fill) => {
      ctx.beginPath();
      upper.forEach((v, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(v)) : ctx.lineTo(xAt(i), yAt(v))));
      for (let i = lower.length - 1; i >= 0; i--) {
        ctx.lineTo(xAt(i), yAt(lower[i]));
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };

    fillBand(p95, p5, "rgba(122, 167, 247, 0.12)");
    fillBand(p75, p25, "rgba(122, 167, 247, 0.24)");

    ctx.beginPath();
    p50.forEach((v, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(v)) : ctx.lineTo(xAt(i), yAt(v))));
    ctx.strokeStyle = posHex();
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  /* =================== VIEW 4: 5-STRATEGY MATRIX =================== */

  async function runArenaComparison() {
    const btn = $("btn-refresh-arena");
    btn.disabled = true;

    try {
      const params = readParamsFromUI();
      const risk = readRiskFromUI();
      let cmp;

      if (state.runtimeMode === "server") {
        const resp = await fetch("./api/compare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: state.symbol,
            timeframe: state.timeframe,
            limit: state.limit,
            twelve_data_key: state.twelveDataKey || null,
            custom_candles: state.customCandles,
            custom_source: state.customSource,
            params,
            risk,
          }),
        });
        cmp = await resp.json();
      } else {
        let candles = state.customCandles;
        let source = state.customSource || "Imported OHLCV CSV";
        if (!candles || candles.length < 30) {
          const ds = await loadWasmMarketDataset(state.symbol, state.timeframe, state.limit);
          candles = ds.candles;
          source = ds.source;
        }
        cmp = JSON.parse(
          state.wasm.wasm_compare_strategies_json(
            JSON.stringify({
              symbol: state.symbol,
              timeframe: state.timeframe,
              data_source: source,
              candles,
              params,
              risk,
            })
          )
        );
      }

      state.arenaResult = cmp;
      renderArenaUI(cmp);
    } finally {
      btn.disabled = false;
    }
  }

  function renderArenaUI(cmp) {
    $("arena-chart-title").textContent = `5-Strategy Equity Matrix — ${cmp.symbol} (${cmp.instrument_name})`;

    const ch = state.charts.arenaChart;
    for (const s of state.charts.arenaSeriesList || []) {
      ch.removeSeries(s);
    }
    state.charts.arenaSeriesList = [];

    const legendItems = [];
    for (const entry of cmp.entries) {
      const color = STRAT_COLORS[entry.strategy_id] || "#7aa7f7";
      const series = ch.addSeries(LWC.LineSeries, {
        color,
        lineWidth: 2,
        priceLineVisible: false,
      });
      series.setData(entry.equity_curve.map((p) => ({ time: p.timestamp, value: p.equity })));
      state.charts.arenaSeriesList.push(series);
      legendItems.push(
        `<span class="leg-chip"><i class="dot" style="background:${color}"></i>${escapeHtml(
          entry.strategy_name
        )}</span>`
      );
    }
    $("arena-legend").innerHTML = legendItems.join("");
    ch.timeScale().fitContent();
    requestAnimationFrame(resizeAllCharts);

    const tbody = $("arena-tbody");
    tbody.innerHTML = "";
    cmp.entries.forEach((e, idx) => {
      const m = e.metrics;
      const cls = m.total_return_pct >= 0 ? "positive" : "negative";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="mono-val">#${idx + 1}</td>
        <td>
          <div style="font-weight:600">${escapeHtml(e.strategy_name)}</div>
          <div style="font-size:11px;color:var(--text-muted)">${escapeHtml(e.category)}</div>
        </td>
        <td class="num-col ${cls}" style="font-weight:600">${fmtPct(m.total_return_pct)}</td>
        <td class="num-col">${fmtPct(m.alpha_pct)}</td>
        <td class="num-col" style="font-weight:600">${m.sharpe_ratio.toFixed(2)}</td>
        <td class="num-col">${m.deflated_sharpe_pct.toFixed(0)}%</td>
        <td class="num-col">${e.oos_sharpe.toFixed(2)}</td>
        <td class="num-col negative">-${m.max_drawdown_pct.toFixed(2)}%</td>
        <td class="num-col">${m.win_rate_pct.toFixed(1)}%</td>
        <td class="num-col">${m.profit_factor.toFixed(2)}x</td>
        <td class="num-col">${m.total_trades}</td>
        <td><button type="button" class="btn-tonal xs">Load Model</button></td>
      `;
      tr.querySelector("button").addEventListener("click", async () => {
        state.strategyId = e.strategy_id;
        renderStrategyCards();
        switchTab("lab");
        await runBacktest();
      });
      tbody.appendChild(tr);
    });
  }

  /* =================== VIEW 5: LIVE PAPER BROKER =================== */

  async function pollLiveStatus() {
    if (state.runtimeMode !== "server") return;
    try {
      const res = await fetch("./api/live/status");
      if (res.ok) {
        state.liveSnapshot = await res.json();
        renderLiveStatusUI();
      }
    } catch (_) {}
  }

  async function sendLiveControl(payload) {
    if (state.runtimeMode === "server") {
      const resp = await fetch("./api/live/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          twelve_data_key: state.twelveDataKey || null,
          params: readParamsFromUI(),
          risk: readRiskFromUI(),
        }),
      });
      if (resp.ok) {
        state.liveSnapshot = await resp.json();
        renderLiveStatusUI();
      }
      return;
    }

    // Browser WASM PaperBroker
    if (!state.wasmBroker) return;
    if (payload.action === "reset" || (payload.action === "configure" && payload.symbol)) {
      const sym = payload.symbol || state.symbol;
      const tf = payload.timeframe || state.timeframe;
      const ds = await loadWasmMarketDataset(sym, tf, 200);
      state.liveSnapshot = JSON.parse(
        state.wasmBroker.reload_market(
          JSON.stringify({
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            data_source: ds.source,
            candles: ds.candles,
            strategy_id: payload.strategy_id || state.strategyId,
            params: readParamsFromUI(),
            risk: readRiskFromUI(),
          })
        )
      );
    } else if (payload.action === "configure") {
      state.liveSnapshot = JSON.parse(
        state.wasmBroker.configure(
          JSON.stringify({
            strategy_id: payload.strategy_id,
            feed_mode: payload.feed_mode,
            speed_multiplier: payload.speed_multiplier,
            params: readParamsFromUI(),
            risk: readRiskFromUI(),
          })
        )
      );
    } else if (payload.action === "start") {
      state.liveSnapshot = JSON.parse(state.wasmBroker.set_running(true));
      syncWasmLiveTimer();
    } else if (payload.action === "pause") {
      state.liveSnapshot = JSON.parse(state.wasmBroker.set_running(false));
      syncWasmLiveTimer();
    } else if (payload.action === "step") {
      state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(true));
    } else if (payload.action === "flatten") {
      state.liveSnapshot = JSON.parse(state.wasmBroker.flatten());
    }
    renderLiveStatusUI();
  }

  function syncWasmLiveTimer() {
    if (state.wasmLiveLoopTimer) {
      clearInterval(state.wasmLiveLoopTimer);
      state.wasmLiveLoopTimer = null;
    }
    if (state.runtimeMode !== "wasm" || !state.liveSnapshot?.running) return;
    const speed = state.liveSnapshot.speed_multiplier || 4;
    const ms =
      state.liveSnapshot.feed_mode === "live_exchange_quote"
        ? 2500
        : Math.max(90, Math.floor(1100 / speed));

    state.wasmLiveLoopTimer = setInterval(async () => {
      if (!state.wasmBroker || !state.liveSnapshot?.running) return;
      if (state.liveSnapshot.feed_mode === "live_exchange_quote") {
        const spot = await fetchBrowserLiveSpot(state.liveSnapshot.symbol);
        if (spot != null) {
          state.liveSnapshot = JSON.parse(
            state.wasmBroker.ingest_spot_tick(spot, Math.floor(Date.now() / 1000))
          );
        } else {
          state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(false));
        }
      } else {
        state.liveSnapshot = JSON.parse(state.wasmBroker.step_simulated(false));
      }
      renderLiveStatusUI();
    }, ms);
  }

  async function fetchBrowserLiveSpot(sym) {
    try {
      if (isCryptoSymbol(sym)) {
        const pair = sym.endsWith("-USD") ? `${sym.slice(0, -4)}USDT` : sym;
        const r = await fetch(
          `https://data-api.binance.vision/api/v3/ticker/price?symbol=${pair}`
        );
        if (r.ok) {
          const d = await r.json();
          const p = parseFloat(d.price);
          if (Number.isFinite(p) && p > 0) return p;
        }
      }
    } catch (_) {}
    return null;
  }

  function renderLiveStatusUI() {
    const snap = state.liveSnapshot;
    if (!snap) return;

    const pill = $("nav-live-pill");
    pill.textContent = snap.running ? "LIVE" : "IDLE";
    pill.classList.toggle("live-on", snap.running);

    $("live-orb").classList.toggle("active", snap.running);
    $("live-title-symbol").textContent = `${snap.symbol} · ${snap.timeframe}`;
    $("live-state-badge").textContent = snap.running ? "RUNNING" : "PAUSED";
    $("live-state-badge").classList.toggle("live-on", snap.running);
    $("live-spot-price").textContent = fmtPrice(snap.last_price);
    $("live-source-label").textContent = `${snap.strategy_name} · ${snap.data_source}`;

    const toggleBtn = $("btn-live-toggle");
    toggleBtn.innerHTML = snap.running
      ? `<svg class="icon-14"><use href="#ic-pause"></use></svg><span>Pause Broker</span>`
      : `<svg class="icon-14"><use href="#ic-play"></use></svg><span>Start Forward Broker</span>`;

    $("live-equity").textContent = fmtUsd(snap.equity, 2);
    $("live-return").textContent = `Return: ${fmtPct(snap.total_return_pct)} | Ticks: ${
      snap.ticks_processed
    }`;
    $("live-cash").textContent = fmtUsd(snap.cash, 2);
    const allocPct =
      snap.equity > 0 ? Math.min(100, Math.max(0, ((snap.equity - snap.cash) / snap.equity) * 100)) : 0;
    $("live-alloc-fill").style.width = `${allocPct.toFixed(1)}%`;

    if (snap.open_position) {
      const p = snap.open_position;
      $("live-pos-status").textContent = `LONG ${p.quantity.toFixed(4)} @ ${fmtPrice(
        p.entry_price
      )}`;
      $("live-pos-stop").textContent = `Trailing ATR Stop: ${fmtPrice(p.stop_loss)}`;
    } else {
      $("live-pos-status").textContent = "FLAT (100% Cash)";
      $("live-pos-stop").textContent = snap.pending_order_summary || "Scanning bar closes for signal";
    }

    const upnlEl = $("live-upnl");
    upnlEl.textContent = fmtUsd(snap.unrealized_pnl, 2);
    upnlEl.className = `kpi-value ${snap.unrealized_pnl >= 0 ? "positive" : "negative"}`;
    $("live-rpnl").textContent = `Realized PnL: ${fmtUsd(snap.realized_pnl, 2)}`;

    $("live-regime").textContent = snap.regime_label || "—";
    $("live-adx-atr").textContent = `ADX: ${
      snap.latest_adx != null ? snap.latest_adx.toFixed(1) : "—"
    } | ATR: ${snap.latest_atr != null ? fmtPrice(snap.latest_atr) : "—"}`;

    const rsiVal = snap.latest_rsi != null ? snap.latest_rsi : 50;
    $("live-rsi-z").textContent = `RSI ${rsiVal.toFixed(1)} | Z ${
      snap.latest_z_score != null ? snap.latest_z_score.toFixed(2) : "0.00"
    }`;
    $("live-rsi-bar").style.width = `${Math.min(100, Math.max(0, rsiVal))}%`;

    if (state.activeTab === "live" && state.charts.liveCandleSeries) {
      state.charts.liveCandleSeries.setData(
        snap.recent_candles.map((c) => ({
          time: c.timestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );

      const fData = [];
      const sData = [];
      for (const ind of snap.recent_indicators || []) {
        if (ind.ema_fast != null) fData.push({ time: ind.timestamp, value: ind.ema_fast });
        if (ind.ema_slow != null) sData.push({ time: ind.timestamp, value: ind.ema_slow });
      }
      state.charts.liveFastSeries.setData(fData);
      state.charts.liveSlowSeries.setData(sData);

      if (state.charts.liveStopPriceLine) {
        state.charts.liveCandleSeries.removePriceLine(state.charts.liveStopPriceLine);
        state.charts.liveStopPriceLine = null;
      }
      if (snap.open_position) {
        state.charts.liveStopPriceLine = state.charts.liveCandleSeries.createPriceLine({
          price: snap.open_position.stop_loss,
          color: negHex(),
          lineWidth: 1,
          lineStyle: LWC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "ATR STOP",
        });
      }

      if (snap.equity_curve && snap.equity_curve.length > 0) {
        state.charts.liveStratEq.setData(
          snap.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity }))
        );
        state.charts.liveBenchEq.setData(
          snap.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity }))
        );
      }
    }

    // Event log & trades
    $("live-log-stream").innerHTML = (snap.logs || [])
      .map(
        (l) => `
        <div class="log-entry">
          <span class="log-ts">${fmtTime(l.timestamp)}</span>
          <span class="log-lvl ${escapeHtml(l.level)}">${escapeHtml(l.level)}</span>
          <span>${escapeHtml(l.message)}</span>
        </div>
      `
      )
      .join("");

    const trTbody = $("live-trades-tbody");
    if (!snap.trades || snap.trades.length === 0) {
      trTbody.innerHTML = `<tr><td colspan="4" class="empty-cell">No closed session trades yet.</td></tr>`;
    } else {
      trTbody.innerHTML = [...snap.trades]
        .reverse()
        .map((t) => {
          const cls = t.net_pnl >= 0 ? "positive" : "negative";
          return `
            <tr>
              <td class="mono-val">#${t.id}</td>
              <td class="num-col">${fmtPrice(t.entry_price)} &rarr; ${fmtPrice(t.exit_price)}</td>
              <td class="num-col ${cls}" style="font-weight:600">${fmtUsd(t.net_pnl, 2)}</td>
              <td>${escapeHtml(t.exit_reason)}</td>
            </tr>
          `;
        })
        .join("");
    }
  }

  /* =================== VIEW 6: VALIDATION AUDIT =================== */

  function renderAuditUI() {
    const rep = state.validationReport;
    if (!rep) return;
    $("nav-audit-pill").textContent = `${rep.passed_count}/${rep.total_checks}`;
    $("audit-summary-heading").textContent = `Industry-Standard Invariant Verification — ${rep.passed_count}/${rep.total_checks} Passed`;

    $("audit-tbody").innerHTML = rep.checks
      .map(
        (c) => `
        <tr>
          <td><span class="badge ${c.passed ? "badge-pass" : "badge-fail"}">${
          c.passed ? "PASSED" : "FAILED"
        }</span></td>
          <td style="font-weight:500">${escapeHtml(c.category)}</td>
          <td style="font-weight:600">${escapeHtml(c.name)}</td>
          <td class="mono-val">${escapeHtml(c.measured_value)}</td>
          <td style="color:var(--text-secondary)">${escapeHtml(c.standard_requirement)}</td>
        </tr>
      `
      )
      .join("");
  }

  /* =================== CSV IMPORT & EXPORTS =================== */

  function handleCsvUpload(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const text = String(ev.target.result || "");
      const lines = text.trim().split(/\r?\n/);
      if (lines.length < 35) return;
      const header = lines[0].toLowerCase().split(",");
      const idxDate = header.findIndex((h) => h.includes("date") || h.includes("time"));
      const idxOpen = header.findIndex((h) => h.includes("open"));
      const idxHigh = header.findIndex((h) => h.includes("high"));
      const idxLow = header.findIndex((h) => h.includes("low"));
      const idxClose = header.findIndex((h) => h.includes("adj") || h.includes("close"));
      const idxVol = header.findIndex((h) => h.includes("vol"));
      if (idxDate < 0 || idxClose < 0) return;

      const parsed = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(",");
        if (cols.length <= idxClose) continue;
        const rawDt = cols[idxDate].trim();
        const ts = /^\d+$/.test(rawDt)
          ? Number(rawDt) > 1e12
            ? Math.floor(Number(rawDt) / 1000)
            : Number(rawDt)
          : Math.floor(new Date(rawDt).getTime() / 1000);
        const close = parseFloat(cols[idxClose]);
        if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
        parsed.push({
          timestamp: ts,
          open: idxOpen >= 0 ? parseFloat(cols[idxOpen]) : close,
          high: idxHigh >= 0 ? parseFloat(cols[idxHigh]) : close,
          low: idxLow >= 0 ? parseFloat(cols[idxLow]) : close,
          close,
          volume: idxVol >= 0 ? parseFloat(cols[idxVol] || "0") : 0,
        });
      }

      const candles = dedupSortCandles(parsed);
      if (candles.length >= 35) {
        const symName = file.name.replace(/\.csv$/i, "").toUpperCase().slice(0, 14);
        state.symbol = symName || "CUSTOM";
        state.customCandles = candles;
        state.customSource = `Imported CSV (${file.name})`;
        syncActiveSecurityChrome();
        await runBacktest();
      }
    };
    reader.readAsText(file);
  }

  function downloadFile(filename, mime, content) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  /* =================== NAVIGATION & EVENT BINDINGS =================== */

  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll(".nav-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabId);
    });
    document.querySelectorAll(".tab-view").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${tabId}`);
    });

    requestAnimationFrame(() => {
      resizeAllCharts();
      if (tabId === "portfolio" && !state.portfolioReport) {
        runPortfolioEngine();
      } else if (tabId === "arena" && !state.arenaResult) {
        runArenaComparison();
      } else if (tabId === "live") {
        renderLiveStatusUI();
      } else if (tabId === "risk" && state.backtestResult) {
        drawMonteCarloCanvas(state.backtestResult.monte_carlo);
      }
    });
  }

  function closeAllPopovers() {
    $("popover-panels").hidden = true;
    $("popover-layers").hidden = true;
    $("btn-toggle-panels-menu").setAttribute("aria-expanded", "false");
    $("btn-toggle-layers-menu").setAttribute("aria-expanded", "false");
  }

  function bindEvents() {
    // Primary Tabs
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // Theme Toggle
    $("btn-theme-toggle").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    // Command Modal Triggers & Keyboard Shortcut (Cmd+K or /)
    $("btn-open-command").addEventListener("click", () => openCommandModal("primary"));
    $("btn-sidebar-security").addEventListener("click", () => openCommandModal("primary"));
    $("btn-watchlist-manage").addEventListener("click", () => openCommandModal("primary"));
    $("btn-portfolio-pick-catalog").addEventListener("click", () => openCommandModal("portfolio"));
    $("btn-close-command").addEventListener("click", closeCommandModal);
    $("command-modal").addEventListener("click", (e) => {
      if (e.target === $("command-modal")) closeCommandModal();
    });

    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCommandModal("primary");
      } else if (e.key === "Escape") {
        closeCommandModal();
        $("guide-modal").classList.remove("open");
        closeAllPopovers();
      }
    });

    $("cmd-search-input").addEventListener("input", (e) => {
      state.cmdSearchQuery = e.target.value;
      renderCommandResults();
    });

    $("cmd-search-input").addEventListener("keydown", async (e) => {
      if (e.key === "Enter") {
        const typed = state.cmdSearchQuery.trim().toUpperCase();
        if (!typed) return;
        closeCommandModal();
        if (state.commandTarget === "portfolio") addSymbolToPortfolio(typed);
        else await selectPrimarySymbol(typed);
      }
    });

    $("btn-cmd-use-typed").addEventListener("click", async () => {
      const typed = $("cmd-search-input").value.trim().toUpperCase();
      if (!typed) return;
      closeCommandModal();
      if (state.commandTarget === "portfolio") addSymbolToPortfolio(typed);
      else await selectPrimarySymbol(typed);
    });

    document.querySelectorAll("#cmd-universe-tabs .filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.cmdUniverseFilter = pill.dataset.univ;
        document
          .querySelectorAll("#cmd-universe-tabs .filter-pill")
          .forEach((p) => p.classList.toggle("active", p === pill));
        renderCommandResults();
      });
    });

    document.querySelectorAll("#cmd-issuer-filters .sub-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.cmdIssuerFilter = chip.dataset.issuer;
        document
          .querySelectorAll("#cmd-issuer-filters .sub-chip")
          .forEach((c) => c.classList.toggle("active", c === chip));
        renderCommandResults();
      });
    });

    // Sidebar Custom Ticker & Timeframe / Sample Window
    $("btn-load-ticker").addEventListener("click", async () => {
      const val = $("input-custom-ticker").value.trim().toUpperCase();
      if (val) await selectPrimarySymbol(val);
    });
    $("input-custom-ticker").addEventListener("keydown", async (e) => {
      if (e.key === "Enter") {
        const val = $("input-custom-ticker").value.trim().toUpperCase();
        if (val) await selectPrimarySymbol(val);
      }
    });

    document.querySelectorAll("#tf-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.timeframe = btn.dataset.tf;
        document
          .querySelectorAll("#tf-group .seg-item")
          .forEach((b) => b.classList.toggle("active", b === btn));
        await runBacktest();
      });
    });

    document.querySelectorAll("#depth-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.limit = Number(btn.dataset.limit);
        $("select-limit").value = String(state.limit);
        document
          .querySelectorAll("#depth-group .seg-item")
          .forEach((b) => b.classList.toggle("active", b === btn));
        await runBacktest();
      });
    });

    $("input-csv-file").addEventListener("change", (e) => handleCsvUpload(e.target.files?.[0]));
    $("input-td-key").addEventListener("change", (e) => {
      state.twelveDataKey = e.target.value.trim();
      localStorage.setItem("oxide_td_api_key", state.twelveDataKey);
    });

    // Sliders
    [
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
    ].forEach((id) => {
      $(id).addEventListener("input", syncSliderLabels);
      $(id).addEventListener("change", () => {
        if (state.activeTab === "portfolio") runPortfolioEngine();
        else if (state.activeTab === "arena") runArenaComparison();
        else runBacktest();
      });
    });

    $("btn-reset-params").addEventListener("click", async () => {
      $("param-capital").value = "10000";
      $("param-risk-pct").value = "2.0";
      $("param-atr-mult").value = "2.8";
      $("param-fee-bps").value = "4";
      $("param-rf").value = "3.5";
      $("param-kill-dd").value = "22";
      $("param-fast-ema").value = "20";
      $("param-slow-ema").value = "50";
      $("param-rsi-os").value = "34";
      $("param-rsi-ob").value = "68";
      $("param-bb-std").value = "2.0";
      $("param-donchian").value = "20";
      $("param-adx").value = "23";
      syncSliderLabels();
      await runBacktest();
    });

    $("btn-run-primary").addEventListener("click", () => {
      if (state.activeTab === "portfolio") runPortfolioEngine();
      else if (state.activeTab === "arena") runArenaComparison();
      else runBacktest();
    });

    // Workspace Panels Visibility Popover
    $("btn-toggle-panels-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = $("popover-panels");
      const nextOpen = pop.hidden;
      closeAllPopovers();
      pop.hidden = !nextOpen;
      $("btn-toggle-panels-menu").setAttribute("aria-expanded", String(nextOpen));
    });

    $("popover-panels").addEventListener("click", (e) => e.stopPropagation());

    document.querySelectorAll("input[data-panel-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const key = cb.dataset.panelToggle;
        state.visiblePanels[key] = cb.checked;
        syncWorkspacePanelsUI();
      });
    });

    $("btn-show-all-panels").addEventListener("click", () => {
      Object.assign(state.visiblePanels, DEFAULT_PANELS);
      syncWorkspacePanelsUI();
    });

    // Drag-to-Zoom vs Drag-to-Pan Gesture Mode, Floating Reset, Presets & Layers Popover
    document.querySelectorAll("#chart-drag-mode-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chartDragMode = btn.dataset.dragMode;
        document
          .querySelectorAll("#chart-drag-mode-group .seg-item")
          .forEach((b) => b.classList.toggle("active", b === btn));
        const wrap = $("price-chart-wrap");
        if (wrap) wrap.setAttribute("data-drag-mode", state.chartDragMode);
        state.charts.priceChart?.applyOptions({
          handleScroll: {
            mouseWheel: true,
            pressedMouseMove: state.chartDragMode === "pan",
            horzTouchDrag: true,
            vertTouchDrag: false,
          },
        });
      });
    });

    $("btn-floating-reset-zoom")?.addEventListener("click", () => applyChartHorizonPreset("ALL"));

    $("btn-chart-zoom-in").addEventListener("click", () => zoomPriceChart(0.7));
    $("btn-chart-zoom-out").addEventListener("click", () => zoomPriceChart(1.4));
    $("btn-chart-pan-left").addEventListener("click", () => panPriceChart(-1));
    $("btn-chart-pan-right").addEventListener("click", () => panPriceChart(1));
    $("btn-fit-price").addEventListener("click", () => applyChartHorizonPreset("ALL"));

    document.querySelectorAll("#chart-range-presets .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => applyChartHorizonPreset(btn.dataset.range));
    });

    $("btn-apply-date-range").addEventListener("click", applyExactDateWindow);
    $("chart-date-from").addEventListener("keydown", (e) => {
      if (e.key === "Enter") applyExactDateWindow();
    });
    $("chart-date-to").addEventListener("keydown", (e) => {
      if (e.key === "Enter") applyExactDateWindow();
    });

    $("btn-toggle-layers-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = $("popover-layers");
      const nextOpen = pop.hidden;
      closeAllPopovers();
      pop.hidden = !nextOpen;
      $("btn-toggle-layers-menu").setAttribute("aria-expanded", String(nextOpen));
    });

    $("popover-layers").addEventListener("click", (e) => e.stopPropagation());

    document.querySelectorAll("input[data-layer-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const key = cb.dataset.layerToggle;
        state.chartLayers[key] = cb.checked;
        localStorage.setItem("oxide_chart_layers_v2", JSON.stringify(state.chartLayers));
        applyOverlayVisibilities();
      });
    });

    document.querySelectorAll("input[data-pane-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const key = cb.dataset.paneToggle;
        state.chartSubpanes[key] = cb.checked;
        localStorage.setItem("oxide_chart_panes_v2", JSON.stringify(state.chartSubpanes));
        const savedRange = state.charts.priceChart?.timeScale().getVisibleLogicalRange();
        buildMasterPriceChart(savedRange);
        renderPriceLegendStrip();
      });
    });

    $("btn-reset-layers").addEventListener("click", () => {
      Object.assign(state.chartLayers, DEFAULT_LAYERS);
      Object.assign(state.chartSubpanes, DEFAULT_SUBPANES);
      localStorage.setItem("oxide_chart_layers_v2", JSON.stringify(state.chartLayers));
      localStorage.setItem("oxide_chart_panes_v2", JSON.stringify(state.chartSubpanes));
      syncLayerSwitchesUI();
      buildMasterPriceChart(null);
    });

    document.addEventListener("click", closeAllPopovers);

    // Palette, Scale, Trade Filter & Exports
    $("btn-palette-toggle").addEventListener("click", () => {
      state.colorblindSafe = !state.colorblindSafe;
      $("btn-palette-toggle").textContent = `Accessible Palette: ${
        state.colorblindSafe ? "On" : "Off"
      }`;
      if (state.backtestResult) {
        renderTearSheetLab(state.backtestResult);
        renderRiskAndWalkForward(state.backtestResult);
      }
    });

    document.querySelectorAll("#scale-mode-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.equityLogScale = btn.dataset.scale === "log";
        document
          .querySelectorAll("#scale-mode-group .seg-item")
          .forEach((b) => b.classList.toggle("active", b === btn));
        state.charts.equityChart?.priceScale("right").applyOptions({
          mode: state.equityLogScale ? LWC.PriceScaleMode.Logarithmic : LWC.PriceScaleMode.Normal,
        });
      });
    });

    document.querySelectorAll("#trade-filter-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tradeFilter = btn.dataset.filter;
        document
          .querySelectorAll("#trade-filter-group .seg-item")
          .forEach((b) => b.classList.toggle("active", b === btn));
        if (state.backtestResult) renderTradeBlotter(state.backtestResult.trades);
      });
    });

    $("btn-export-csv").addEventListener("click", () => {
      if (!state.backtestResult) return;
      const rows = [
        "id,signal_time,entry_time,exit_time,entry_price,exit_price,quantity,notional,fees_paid,impact_bps,net_pnl,return_pct,entry_reason,exit_reason",
      ];
      for (const t of state.backtestResult.trades) {
        rows.push(
          [
            t.id,
            fmtIsoDate(t.signal_time),
            fmtIsoDate(t.entry_time),
            fmtIsoDate(t.exit_time),
            t.entry_price.toFixed(4),
            t.exit_price.toFixed(4),
            t.quantity.toFixed(6),
            t.notional.toFixed(2),
            t.fees_paid.toFixed(2),
            t.slippage_impact_bps.toFixed(2),
            t.net_pnl.toFixed(2),
            t.return_pct.toFixed(2),
            `"${t.entry_reason.replace(/"/g, '""')}"`,
            `"${t.exit_reason.replace(/"/g, '""')}"`,
          ].join(",")
        );
      }
      downloadFile(
        `oxidequant_${state.symbol}_blotter.csv`,
        "text/csv;charset=utf-8",
        rows.join("\n")
      );
    });

    $("btn-export-json").addEventListener("click", () => {
      if (!state.backtestResult) return;
      downloadFile(
        `oxidequant_${state.symbol}_tearsheet.json`,
        "application/json",
        JSON.stringify(state.backtestResult, null, 2)
      );
    });

    // Portfolio Builder Controls
    document.querySelectorAll("#portfolio-presets .preset-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.portfolioSymbols = chip.dataset.preset.split(",");
        document
          .querySelectorAll("#portfolio-presets .preset-chip")
          .forEach((c) => c.classList.toggle("active", c === chip));
        renderPortfolioBasketTags();
        runPortfolioEngine();
      });
    });

    $("btn-portfolio-add-sym").addEventListener("click", () => {
      const v = $("input-portfolio-add").value.trim().toUpperCase();
      if (v) {
        $("input-portfolio-add").value = "";
        addSymbolToPortfolio(v);
      }
    });

    $("input-portfolio-add").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const v = $("input-portfolio-add").value.trim().toUpperCase();
        if (v) {
          $("input-portfolio-add").value = "";
          addSymbolToPortfolio(v);
        }
      }
    });

    document.querySelectorAll("#portfolio-mode-cards .alloc-card").forEach((card) => {
      card.addEventListener("click", () => {
        state.portfolioMode = card.dataset.alloc;
        document
          .querySelectorAll("#portfolio-mode-cards .alloc-card")
          .forEach((c) => c.classList.toggle("active", c === card));
        runPortfolioEngine();
      });
    });

    $("btn-run-portfolio").addEventListener("click", runPortfolioEngine);

    // Optimizer Controls
    document.querySelectorAll("#opt-objective-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.optimizerObjective = btn.dataset.obj;
        document
          .querySelectorAll("#opt-objective-group .seg-item")
          .forEach((b) => b.classList.toggle("active", b === btn));
      });
    });
    $("btn-run-optimizer").addEventListener("click", runWalkForwardOptimizer);

    // Arena, Live Broker & Audit
    $("btn-refresh-arena").addEventListener("click", runArenaComparison);

    $("btn-live-toggle").addEventListener("click", () => {
      const running = Boolean(state.liveSnapshot?.running);
      sendLiveControl({ action: running ? "pause" : "start" });
    });
    $("btn-live-step").addEventListener("click", () => sendLiveControl({ action: "step" }));
    $("btn-live-flatten").addEventListener("click", () => sendLiveControl({ action: "flatten" }));
    $("btn-live-reset").addEventListener("click", () => sendLiveControl({ action: "reset" }));

    document.querySelectorAll("#live-feed-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        document
          .querySelectorAll("#live-feed-group .seg-item")
          .forEach((b) => b.classList.toggle("active", b === btn));
        sendLiveControl({ action: "configure", feed_mode: btn.dataset.feed });
      });
    });

    document.querySelectorAll("#live-speed-group .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        document
          .querySelectorAll("#live-speed-group .seg-item")
          .forEach((b) => b.classList.toggle("active", b === btn));
        sendLiveControl({ action: "configure", speed_multiplier: Number(btn.dataset.speed) });
      });
    });

    $("btn-rerun-audit").addEventListener("click", async () => {
      if (state.runtimeMode === "server") {
        const r = await fetch("./api/validate");
        state.validationReport = await r.json();
      } else {
        state.validationReport = JSON.parse(state.wasm.wasm_run_validation_suite_json());
      }
      renderAuditUI();
    });

    // Architecture Guide Modal
    $("btn-open-guide").addEventListener("click", () => {
      $("guide-modal").classList.add("open");
    });
    $("btn-close-guide").addEventListener("click", () => {
      $("guide-modal").classList.remove("open");
    });
    $("guide-modal").addEventListener("click", (e) => {
      if (e.target === $("guide-modal")) $("guide-modal").classList.remove("open");
    });
  }

  /* =================== BOOTSTRAP =================== */

  async function init() {
    $("input-td-key").value = state.twelveDataKey;
    applyTheme(state.theme);
    bindEvents();
    syncSliderLabels();
    syncWorkspacePanelsUI();
    syncLayerSwitchesUI();
    renderPortfolioBasketTags();

    try {
      await initRuntimeEngine();
    } catch (err) {
      $("global-datasource").textContent = `Engine initialization error: ${err.message || err}`;
      return;
    }

    renderInstrumentDropdown();
    syncActiveSecurityChrome();
    renderStrategyCards();
    renderAuditUI();
    initTradingViewCharts();

    await runBacktest();

    if (state.runtimeMode === "server") {
      await pollLiveStatus();
      state.serverPollTimer = setInterval(pollLiveStatus, 1300);
    } else {
      renderLiveStatusUI();
    }

    window.addEventListener("resize", () => requestAnimationFrame(resizeAllCharts));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
