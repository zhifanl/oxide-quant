# OxideQuant v4.3

<p align="left">
  <img src="./web/assets/logo-128.png" alt="OxideQuant Brand Logo" width="76" height="76" />
</p>

**100% live, zero-hardcoded Rust + WebAssembly investment research & quantitative trading platform: live 10,000+ SEC EDGAR & exchange security discovery, live SEC Form 13F-HR institutional holdings XML parser, live fundamental & news dossiers, and a causal T+1 Pure Quant Lab backed by Supabase Postgres.**

[![Rust Quant CI](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml)
[![Deploy WASM Terminal](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml)
[![Cloudflare Edge](https://img.shields.io/badge/Cloudflare_Edge-Workers_%2B_SQLite_DO_%2B_KV-f38020?style=flat&logo=cloudflare)](https://oxide-quant.zhifanli2000.workers.dev/)
[![Live Demo](https://img.shields.io/badge/GitHub_Pages-Rust_%2B_WebAssembly-2563eb?style=flat&logo=webassembly)](https://zhifanl.github.io/oxide-quant/)
[![Database](https://img.shields.io/badge/Cloud_DB-Supabase_Postgres_%2B_RLS-16a34a?style=flat)](./supabase/migrations/20261229013800_user_tracked_institutions.sql)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> ### **[Launch on Cloudflare Edge (Workers + Rust-WASM + 24/7 SQLite DO)](https://oxide-quant.zhifanli2000.workers.dev/)** · **[GitHub Pages Mirror](https://zhifanl.github.io/oxide-quant/)**
> *Strictly zero hardcoded stock catalogs, investor names, model picks, or bundled historical candle snapshots. Every symbol universe, search result, OHLCV bar series, fundamental ratio, headline catalyst, and institutional SEC Form 13F-HR portfolio streams live on demand—identical across both the Native Axum Rust Server and Static Browser WebAssembly.*

---

## Zero-Hardcoded Live Data & Institutional Architecture

- **Live Market Universe & Global Symbol Search (`supabase/functions/live-intel`)**:
  - Indexes **10,127+ live SEC-listed equities** directly from `www.sec.gov/files/company_tickers_exchange.json`.
  - Discovers and liquidity-ranks live **Exchange-Traded Funds (`ETF`)** and **Open-End Mutual Funds (`FUND`)** via live symbology and quote telemetry (`symlookup.cnbc.com` + `quote.cnbc.com`).
  - Discovers live top-volume **24/7 Digital Asset pairs** from `data-api.binance.vision/api/v3/ticker/24hr`.
- **Live U.S. SEC EDGAR Form 13F-HR Institutional Holdings Parser (`/institutions`)**:
  - Searches any active institutional investment manager, hedge fund, family office, conglomerate, or 10-digit SEC CIK live via SEC EDGAR full-text & submissions indices (`efts.sec.gov` + `data.sec.gov/submissions`).
  - Downloads and aggregates the filer's latest official **Form 13F-HR `informationTable` XML** from `www.sec.gov/Archives/edgar/data/...`, resolves CUSIPs/issuers to live trading symbols, enriches positions with live quotes and forward P/E & ROE ratios, computes an **Empirical 13F Portfolio Factor Fingerprint**, and supports 1-click import into **Portfolio Studio** plus cloud pinning in `public.user_tracked_institutions`.
- **Live Split/Dividend-Adjusted OHLCV, Fundamentals & News Catalysts**:
  - Streams live adjusted equity/ETF/mutual-fund bars (`ts-api.cnbc.com`, optional Twelve Data BYOK), live 24/7 crypto bars (`data-api.binance.vision`, `api.exchange.coinbase.com`), live fundamental valuation/margin/ROE/calendar snapshots (`quote.cnbc.com`), and live news feeds (`api.queryly.com` + `api.rss2json.com`).

---

## Progressive Experience Modes (Zero Clutter)

OxideQuant separates workflows into three progressive experience modes controlled from the top header and persisted in `public.user_preferences`:

### 1. Investor Hub (Default Mode — Everyday Investors)
- **`/investor/:symbol` — Live Ticker Research Dossier (`investor_hub.rs`)**: Synthesizes live fundamentals (Market Cap, Trailing & Forward P/E, Implied Forward EPS Growth %, GARP PEG Ratio, Gross/Net Margin, ROE, Debt/Equity, Dividend Yield, Beta, 52-Week range bar, Next Earnings Date), 50D/120D primary trend lines, ATR-calibrated **Actionable Price Zones**, and **Live News & Catalyst Sentiment** into **5 Letter Grades (`A+` to `F`)** and an overall conviction rating.
- **`/institutions` — Live Institutional SEC 13F Filings & 6 Factor Disciplines (`skills/live-sec-13f-factors/SKILL.md`)**: Combines the live SEC EDGAR Form 13F-HR XML explorer with **6 pure mathematical factor disciplines** (*Quality Moat & Capital Efficiency*, *Macro Trend & Earnings Acceleration*, *GARP Valuation*, *Rate-of-Change Momentum Inflection*, *Operating-Margin Compounding*, and *Correlation & Volatility Diversification*) and live-screened market matches.
- **`/ideas` — Live Discovered Market Opportunities**: Real-time ranked cards across Live Listed Equities, Live Open-End Mutual Funds, and Live ETFs & Digital Assets.
- **`/workspace` & `/auth` — Watchlists, Tracked 13F Institutions, Saved Portfolios & Supabase Cloud Account**.

### 2. Advanced Mode (1-Click Header Toggle ON)
- **`/screener` — Live Cross-Sectional Multi-Factor Screener (`screener.rs`)**: Batch-scans live-discovered securities on risk-adjusted momentum, Wilder RSI/ADX, Bollinger Bandwidth Squeeze coils, and regime conviction.
- **`/portfolio` — Multi-Asset Portfolio & Markowitz Studio (`portfolio.rs`)**: Regularized **Markowitz Max-Sharpe (Tangency)**, **Global Minimum-Variance**, and **Risk-Parity** solvers with rebalancing turnover friction and Pearson correlation matrix across any live symbols or imported SEC 13F sleeves.

### 3. Pure Quant Lab (Dedicated Systematic Workstation)
- **`/terminal/:symbol` — Causal T+1 Backtest Workstation**: Strict `Bar[T+1].open` execution, collapsible parameter rail, ATR Parity / Volatility-Target / Half-Kelly sizing, rubber-band drag-to-zoom, synchronized multi-pane charts, monthly returns heatmap, and interactive trade blotter.
- **`/research` — Walk-Forward Optimizer, Friction Attribution & Alpha Lab (`optimizer.rs`)**: 5-Strategy Matrix, 54-grid **70% In-Sample -> 30% Unseen Out-of-Sample** optimizer, **Gross-to-Net Execution Friction & Break-Even Capacity Attribution**, **Empirical Trade Return Distribution Histogram**, 3x3 parameter sensitivity plateau, and 250-path bootstrapped Monte Carlo fan.
- **`/broker` — 24/7 Autonomous Forward Paper Execution Desk (`broker.rs` + `cloudflare/brokerDO.mjs`)**: Runs 24/7 on Cloudflare's edge inside a **SQLite-backed Durable Object** (`AutonomousBrokerDO`) with **WebSocket Hibernation** real-time streaming, Durable Object Alarms, a 5-minute Cron Watchdog (`*/5 * * * *`), live exchange spot quote ingestion, and Supabase Postgres ledger persistence.
- **`/audit` — 8-Check Mathematical & Microstructure Invariant Suite (`validation.rs`)**.

---

## Cloudflare Free-Tier Edge Architecture (`cloudflare/` & `cloudflare.config.ts`)

OxideQuant deploys as a unified full-stack Cloudflare Worker (`https://oxide-quant.zhifanli2000.workers.dev/`) at \$0/month on the Workers Free Plan:

- **Workers Static Assets + Native SPA Deep-Link Routing**: Serves `./dist` globally with `notFoundHandling: "single-page-application"` (returning true HTTP `200` on deep links like `/investor/SPY`, `/institutions`, `/portfolio`, `/terminal/BTC-USD`) and `runWorkerFirst: ["/api/*"]`.
- **Edge Rust-WASM Quantitative `/api/*` Compute (`cloudflare/worker.mjs` + `wasmEngine.mjs`)**: Executes `oxide-core` (`oxide_wasm_bg.wasm`) directly inside Cloudflare V8 isolates across 300+ global edge locations.
- **2-Tier Workers Edge Cache + Workers KV (`OXIDE_INTEL_KV`, `cloudflare/marketData.mjs`)**: Caches parsed SEC EDGAR Form 13F-HR XML holdings (`24h` KV TTL) and the 10,127+ SEC ticker registry (`15m` KV TTL, warmed every 5 minutes via Cron Trigger) with `X-Oxide-Edge-Cache` telemetry (`HIT-EDGE-CACHE`, `HIT-KV`, `MISS`).
- **24/7 Autonomous SQLite Durable Object Paper Broker (`cloudflare/brokerDO.mjs`)**: Per-desk deterministic Durable Object (`env.BROKER_DO.getByName(deskId)`) storing account cash, open position, ratcheting ATR stop, rolling candles, and closed trades in zero-latency SQLite, ticking 24/7 via `setAlarm()` + `*/5 * * * *` Cron Watchdog and pushing live updates over WebSockets (`/api/live/ws`).
- **Cloudflare Turnstile + Strict Edge Security Headers (`web/_headers`)**: Protects `/auth` sign-up and OTP flows via canonical server-side `siteverify` (`POST /api/turnstile/verify`), alongside strict CSP (`'wasm-unsafe-eval'`, no `'unsafe-inline'` scripts), HSTS, `X-Frame-Options: DENY`, and `Permissions-Policy`.

---

## Modular ES-Module & Per-Route Router Architecture (`web/src/`)

Instead of a monolithic JS bundle or all-routes-in-one DOM, the frontend uses a declarative **History API lazy router (`web/src/router.js`)** that dynamically `import()`s, mounts (`controller.mount(outlet)`), and cleanly unmounts (`controller.unmount()`) individual per-route page modules into `#route-outlet`:

```text
web/
├── index.html                      # Slim shell chrome + #route-outlet
└── src/
    ├── main.js                     # Application bootstrapper
    ├── router.js                   # Lazy dynamic-import History API URL router
    ├── store.js                    # Reactive state & localStorage persistence
    ├── utils/format.js             # Formatting, palette & DOM helpers
    ├── services/
    │   ├── liveIntel.js            # Live SEC/CNBC/Binance discovery & 13F client
    │   ├── engine.js               # Dual Native Rust /api/* & Rust-WASM bridge
    │   └── cloudSync.js            # Supabase Auth & Postgres RLS sync
    ├── charts/
    │   ├── theme.js                # TradingView Lightweight Charts v5 theme
    │   ├── gestures.js             # Rubber-band drag-to-zoom & 2-finger pinch
    │   ├── canvases.js             # Monte Carlo fan, PnL histogram & friction drag
    │   └── terminalCharts.js       # Multi-pane synchronized price & equity charts
    ├── components/
    │   ├── shell.js                # Mode switcher, watchlist bar & Docs modal
    │   ├── commandModal.js         # Cmd+K 10,000+ live security & sponsor search
    │   └── parameterRail.js        # Collapsible quant parameter rail (/terminal)
    └── pages/                      # Lazy-loaded per-URL page controllers
        ├── investorPage.js         # /investor/:symbol
        ├── institutionsPage.js     # /institutions (alias /masters)
        ├── ideasPage.js            # /ideas
        ├── screenerPage.js         # /screener
        ├── portfolioPage.js        # /portfolio
        ├── terminalPage.js         # /terminal/:symbol
        ├── researchPage.js         # /research
        ├── brokerPage.js           # /broker
        ├── workspacePage.js        # /workspace
        ├── auditPage.js            # /audit
        └── authPage.js             # /auth
```

---

## Quick Start

### 1. Native Rust Server + Live Multi-Hub Web Application
```bash
cargo run -p oxide-server --release
```
Open **http://127.0.0.1:3030**.

### 2. Headless CLI Live Benchmark & 8-Check Invariant Audit
```bash
# Omit --symbol to auto-discover the top live market symbol, or pass any live ticker:
cargo run -p oxide-server --release -- --cli --timeframe 1d --limit 400
```

### 3. Build Static Rust + WebAssembly Bundle (`./dist`)
```bash
./scripts/build-wasm.sh
python3 -m http.server 8080 --directory dist
```

### 4. Format, Lint & Run Full Test Suite
```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

---

## Open-Source Licenses & Attribution

- **OxideQuant** is licensed under the [MIT License](./LICENSE).
- Financial time-series charts use **Lightweight Charts™ by TradingView** (v5.4.0), licensed under the [Apache License, Version 2.0](./web/vendor/LIGHTWEIGHT-CHARTS-LICENSE) (`Copyright © TradingView, Inc.`, https://www.tradingview.com/).
- Cloud authentication and Postgres Data API client use **@supabase/supabase-js** (v2.121.0), licensed under the [MIT License](./web/vendor/SUPABASE-JS-LICENSE).

*Disclaimer: OxideQuant is a live market research, portfolio analysis, and paper-trading platform for educational and quantitative engineering purposes. Live SEC Form 13F-HR data reflects quarterly institutional equity disclosures filed with the U.S. Securities and Exchange Commission and may not reflect current positions. Nothing herein constitutes investment advice.*
