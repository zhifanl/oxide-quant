# OxideQuant v5.0

<p align="left">
  <img src="./web/assets/logo-128.png" alt="OxideQuant Brand Logo" width="76" height="76" />
</p>

**100% live, zero-hardcoded Rust + WebAssembly institutional research & quantitative trading platform: 10,127+ live SEC EDGAR & exchange security discovery across 12 market sectors & 5 multi-cap screener cohorts, grounded \$0 Free-Tier Google Gemini AI Co-Analyst (`generativelanguage.googleapis.com/v1beta/models` live discovery), multi-pane Investor Hub technicals & SEC `10-K/10-Q/8-K/Form 4` filings, 10-category full-book SEC Form 13F-HR XML holdings & QoQ diff explorer, Hierarchical Risk Parity (`HRP`) & Ledoit-Wolf portfolio optimization, an 8-strategy causal T+1 Pure Quant Lab (`16/16` verified mathematical invariants), and a 24/7 multi-asset Cloudflare SQLite Durable Object paper execution desk backed by Supabase Postgres.**

[![Rust Quant CI](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml)
[![PR Review Agent](https://github.com/zhifanl/oxide-quant/actions/workflows/pr-review-agent.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/pr-review-agent.yml)
[![Cloudflare Edge CI/CD](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-cloudflare.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-cloudflare.yml)
[![Supabase Edge CI/CD](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-supabase.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-supabase.yml)
[![Deploy WASM Terminal](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml)
[![Cloudflare Edge](https://img.shields.io/badge/Cloudflare_Edge-Workers_%2B_Rust_WASM_%2B_SQLite_DO-f38020?style=flat&logo=cloudflare)](https://oxide-quant.zhifanli2000.workers.dev/)
[![Live Mirror](https://img.shields.io/badge/GitHub_Pages-Static_Rust_WASM-2563eb?style=flat&logo=webassembly)](https://zhifanl.github.io/oxide-quant/)
[![Database](https://img.shields.io/badge/Cloud_DB-Supabase_Postgres_%2B_RLS-16a34a?style=flat)](./supabase/migrations/20261229013755_user_tracked_institutions.sql)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> ### **[Launch Live on Cloudflare Edge](https://oxide-quant.zhifanli2000.workers.dev/)** · **[GitHub Pages Static WASM Mirror](https://zhifanl.github.io/oxide-quant/)**
> *Strictly zero hardcoded stock catalogs, fund sponsors, institution CIKs, named gurus, or bundled candle snapshots. Every security universe, symbol search, split/dividend-adjusted OHLCV series, fundamental ratio, news headline, and SEC Form 13F-HR institutional portfolio streams live on demand—executing identically across Cloudflare Edge V8 WebAssembly, Browser WebAssembly, and the Native Tokio/Axum Rust Server.*

---

## Why We Built OxideQuant This Way

### 1. Why Cloudflare?

Traditional hobbyist quant platforms split into awkward extremes: either a static frontend with no server-side caching, bot protection, or background execution, or an expensive always-on VPS container that idles 95% of the day. Cloudflare's edge stack lets OxideQuant run a full institutional-grade architecture globally at **\$0/month on the Workers Free Plan**:

- **Unified Workers + Static Assets (`cloudflare.config.ts`)**: Serves the compiled frontend and WebAssembly bundle (`./dist`) from 330+ global edge PoPs with native SPA deep-link routing (`notFoundHandling: "single-page-application"`, returning HTTP `200` on `/investor/:symbol`, `/institutions`, `/portfolio`, `/terminal/:symbol`) while routing `/api/*` directly to our edge Worker (`runWorkerFirst: ["/api/*"]`) on the exact same origin—zero CORS preflight latency.
- **Edge V8 Rust-WASM Compute (`cloudflare/worker.mjs` + `wasmEngine.mjs`)**: Instantiates `oxide_wasm_bg.wasm` directly inside Cloudflare V8 isolates with sub-millisecond cold starts, running 8-strategy walk-forward optimization, fractal Hurst/Ornstein-Uhlenbeck telemetry, and 95% CVaR portfolio solvers close to the user.
- **2-Tier Edge Cache + Workers KV for SEC EDGAR Rate-Limit Discipline (`OXIDE_INTEL_KV`, `cloudflare/marketData.mjs`)**: The U.S. SEC EDGAR API enforces strict fair-access rate limits (`<= 10 requests/second`) and serves multi-megabyte `informationTable` XML files. Caching parsed 13F QoQ portfolios in Workers KV (`24h` TTL) paired with per-colo `caches.default` (`1h` TTL) reduces repeat 13F queries from ~1.8 seconds of XML parsing to **<10 ms** (`X-Oxide-Edge-Cache: HIT-EDGE-CACHE` / `HIT-KV`) while protecting upstream SEC endpoints.
- **24/7 Stateful Paper Execution via SQLite Durable Objects (`cloudflare/brokerDO.mjs`)**: Standard serverless functions are stateless and die after each HTTP response. By assigning each trading desk to a deterministic **SQLite-backed Durable Object** (`env.BROKER_DO.getByName(deskId)`), OxideQuant persists cash, open positions, ratcheting ATR stops, rolling OHLCV bars, and trade ledgers in zero-latency local SQLite, wakes itself 24/7 via Durable Object `setAlarm()` + a 5-minute Cron Trigger watchdog (`*/5 * * * *`), and streams live snapshots to connected browsers via **WebSocket Hibernation** (`/api/live/ws`).
- **Defense-in-Depth Edge Security (`Turnstile` + Strict Security Headers)**: Protects account sign-up and OTP flows via server-side Cloudflare Turnstile `siteverify` (`POST /api/turnstile/verify` enforcing `success`, `action`, and allowed `hostname`) alongside strict CSP (`script-src 'self' 'wasm-unsafe-eval'`, zero `'unsafe-inline'` scripts), HSTS preload, `X-Frame-Options: DENY`, and `Permissions-Policy`.

### 2. Why This Tri-Runtime, Single-Core Architecture?

Most quantitative web apps re-implement indicators in JavaScript for the browser and Python/Rust for the backend, creating subtle numerical drift between charts, backtests, and live paper orders. OxideQuant enforces a **Single Source of Quantitative Truth**:

```mermaid
flowchart LR
    Core["oxide-core (Pure Rust Crate)"] --> Wasm["oxide-wasm (wasm-bindgen)"]
    Core --> Native["oxide-server (Tokio + Axum)"]
    Wasm --> Browser["Browser WebAssembly"]
    Wasm --> Edge["Cloudflare Worker + SQLite DO"]
    SecFeeds["Live Feeds (SEC 13F XML, CNBC, Binance/Coinbase)"] --> Edge
    SecFeeds --> Native
    Browser <--> Edge
    Browser <--> Supabase["Supabase Postgres + Auth + RLS"]
```

- **`crates/oxide-core`** contains **100% of the quantitative math** with zero network or filesystem dependencies.
- **`crates/oxide-wasm`** compiles `oxide-core` to compact WebAssembly (`opt-level = "z"`, `lto = "thin"`) consumed by **both** the Cloudflare Edge Worker (`cloudflare/wasmEngine.mjs`) and the browser fallback engine (`web/src/services/engine.js`).
- **`crates/oxide-server`** links `oxide-core` natively into a modular Tokio/Axum server with multi-desk WebSocket actors (`DeskRegistry`), lock-free atomic telemetry (`/api/metrics`), gzip compression, and native SEC EDGAR 13F caching—ideal for self-hosted Docker or local CLI research.
- **Supabase Postgres + Row-Level Security (`supabase/migrations/`)** handles user identity, magic-link/OTP sessions, named watchlists, pinned 13F institutions, saved portfolio allocations, and cloud paper-broker backup without coupling user state to any single compute node.

### 3. Where Our Inspiration Comes From

Before designing `v4.4`, we audited the leading open-source Rust quantitative trading ecosystems and institutional finance literature, adopting their strongest engineering ideas:

| Inspiration Source | Key Architectural & Quantitative Lesson Adopted in OxideQuant |
| :--- | :--- |
| **[NautilusTrader](https://github.com/nautechsystems/nautilus_trader)** (`nautechsystems/nautilus_trader`) | **Research-to-Live Execution Parity**: Identical domain types, indicator pipelines, position-sizing engines (`calculate_position_size_for_mode`), and microstructure friction models drive both historical backtesting (`backtest.rs`) and live forward paper execution (`broker.rs`), eliminating research-vs-production code divergence. |
| **[Barter-rs](https://github.com/barter-rs/barter-rs)** (`barter-rs/barter-rs`) | **Modular Event-Driven Actor & WebSocket Topology**: Replaced monolithic server state with a multi-desk concurrent actor registry (`DeskRegistry` in `oxide-server/src/state.rs` & `ws_broker.rs`, mirrored on Cloudflare by per-desk `AutonomousBrokerDO` actors) broadcasting real-time state over `tokio::sync::broadcast` / WebSocket Hibernation. |
| **[RustQuant](https://github.com/avhz/RustQuant)** (`avhz/RustQuant`) | **Fractal Regime & Tail-Risk Mathematics**: Added multi-scale Rescaled Range ($R/S$) **Hurst Exponent ($H$)** persistence estimation, **Ornstein-Uhlenbeck ($OU$) AR(1) mean-reversion half-life**, **Historical 95% Value-at-Risk ($VaR_{95}$) & Expected Shortfall ($CVaR_{95}$)**, and **Omega / Martin (Ulcer) / Tail Ratios**. |
| **[HFTBacktest](https://github.com/nkaz001/hftbacktest)** (`nkaz001/hftbacktest`) | **Microstructure Friction & Queue/Fill Conservatism**: Explicit gross-to-net cost decomposition (exchange fee + half-spread + linear slippage + **Almgren-Chriss square-root volume participation impact**) and pessimistic intrabar `Low <= Stop` before `High >= Target` tie-breaking. |
| **Marcos López de Prado** (*Advances in Financial Machine Learning*) & **Perry Kaufman** (*Trading Systems and Methods*) | **Deflated Sharpe Ratio (DSR)** penalizing for multiple-testing trials across our 8-model suite, **70% In-Sample / 30% Unseen Out-of-Sample Walk-Forward Optimization**, and **Kaufman Efficiency-Ratio Adaptive Moving Average (`KAMA`)**. |

### 4. Why Rust — and Why the Rust Quantitative Engine Works This Way

- **Why Rust for Quantitative Finance**:
  1. **Deterministic Latency & Zero GC Pauses**: Grid-searching 54 parameter combinations x 400+ bars or bootstrapping 250 Monte Carlo equity paths requires millions of inner-loop floating-point operations with zero garbage-collection stalls.
  2. **Compile-Time Memory & Concurrency Safety**: Strict ownership and `Send + Sync` guarantees prevent shared-mutable-state bugs across concurrent multi-desk WebSocket actors in `oxide-server`.
  3. **First-Class WebAssembly Target**: Rust compiles to a self-contained ~230 KB `wasm32-unknown-unknown` binary that runs identically inside Chrome/Safari and Cloudflare Workers V8 isolates.

- **Why `oxide-core` Works This Way (Non-Negotiable Quantitative Invariants)**:
  1. **Strict `0..=t` Point-in-Time Causality**: Every indicator (`EMA`, Wilder `RMA` RSI/ATR/ADX, Bollinger Bandwidth squeeze, `KAMA` efficiency ratio, rolling `VWAP`, rolling `Hurst` $R/S$, and `OU` half-life) is computed strictly from bars `0..=t`. Our automated audit suite (`validation.rs`) mathematically verifies **prefix invariance**: mutating future bars `t+1..N` produces `0.0` bit-level difference in all signals and indicators up to bar `t`.
  2. **Causal `T+1` Next-Bar-Open Execution**: Signals emitted at `Bar[T].close` never fill at `Bar[T].close` (the #1 source of fake backtest alpha). Instead, `oxide-core` queues a `PendingOrder` that executes at `Bar[T+1].open` plus commission, half-spread, slippage, and Almgren-Chriss square-root market impact (referencing causal lagged volume $V_{T}$):

```math
\text{Impact}_{\text{bps}} = \gamma \cdot \sigma_{T} \cdot \sqrt{\frac{Q_{\text{order}}}{V_{T}}} \times 10^{4}
```

  3. **Overnight Gap-Through-Stop & Pessimistic Intrabar Realism**: If `Bar[T+1].open` gaps below an active stop-loss, the exit fills realistically at the gapped `Open` (plus adverse slippage), never at the Theoretical Stop price. When both `Stop` and `Take-Profit` fall inside the same bar's `[Low, High]` range, the engine pessimistically assumes `Stop` was hit first.
  4. **Orthogonal 8-Strategy & 4-Sizing Architecture**:
     - **8 Causal Alpha Models (`strategies.rs`)**: `Adaptive Regime Ensemble`, `Dual EMA + Macro Regime`, `Bollinger + RSI Reversion`, `Donchian ATR Breakout`, `MACD Volatility Squeeze`, `Kaufman Adaptive (KAMA) Trend`, `Rolling VWAP Institutional Reclaim`, and `Fractal Hurst & OU Regime Filter`.
     - **4 Position-Sizing Engines (`backtest.rs` & `broker.rs`)**: `ATR Risk-Parity`, `Target Annualized Volatility`, `Empirical Half-Kelly`, and `Tail-Risk 95% CVaR Parity`.
     - **8 Multi-Asset Portfolio Solvers (`portfolio.rs`)**: `Markowitz Max-Sharpe (Analytical Ledoit-Wolf 2004 Shrinkage)`, `Global Minimum-Variance`, `Hierarchical Risk Parity (López de Prado 2016 HRP)`, `Volatility Risk-Parity`, `95% CVaR Tail-Risk Parity`, `Equal-Weight`, `Momentum-Tilted`, and `Custom Target Weights`, complete with a 14-point Efficient Frontier, Marginal Volatility Contribution (`MCTR %`), and crisis/contagion stress scenarios.
  5. **Self-Verifying 16/16 Mathematical Invariant Suite (`validation.rs`)**: Continuously verifies strict causality, `T+1` fill timing, capital accounting conservation, zero-commission friction monotonicity, Almgren-Chriss convex market impact, pessimistic intrabar stop priority, overnight gap-through-stop fills, drawdown circuit-breaker halting, `KAMA` efficiency monotonicity, fractal Hurst regime discrimination ($H_{\text{trend}} > H_{\text{mean-rev}}$), coherent tail risk ($CVaR_{95} \ge VaR_{95} \ge 0$), Omega gain/loss accounting identity, Anis-Lloyd (1976) finite-sample Hurst random-walk unbiasedness, compound risk-free cash-sweep conservation, Ledoit-Wolf & HRP covariance MCTR % conservation, and 3-bar purged walk-forward zero-trade OOS guards.
  6. **Grounded \$0 Free-Tier Google Gemini AI Co-Analyst (`cloudflare/geminiAi.mjs`, `web/src/services/aiInsights.js`)**: Dynamically discovers active `generateContent` Gemini models via live `GET /v1beta/models` (zero hardcoded stale model names), verifies every returned numeric citation against the live Rust/SEC JSON telemetry, powers natural-language factor screening, and falls back seamlessly to deterministic quantitative synthesis when unkeyed or cooling down.

---

## Broad, Zero-Hardcoded Live Market & SEC 13F Coverage

- **10,127+ Live Securities Indexed Across 12 Granular Market Categories (`cloudflare/secEdgar.mjs`)**:
  - Indexes the live SEC listed-company registry (`www.sec.gov/files/company_tickers_exchange.json`), live CNBC ETF & Open-End Mutual Fund symbology/liquidity feeds (`symlookup.cnbc.com` + `quote.cnbc.com`), and live top-volume 24/7 digital assets (`data-api.binance.vision`) across **12 categories**: *Broad & Thematic ETFs*, *Fixed Income, Treasury & Commodity ETFs*, *Open-End Mutual Funds*, *Semiconductors & AI Hardware*, *Software & IT Services*, *Healthcare, Biotech & MedTech*, *Financials, Banks & Capital Markets*, *Consumer Discretionary & Staples*, *Industrials, Aerospace & Energy*, *Media, Telecom & Utilities*, *Real Estate (REITs) & Materials*, and *Digital Assets (24/7)*.
- **10-Category Live SEC EDGAR Form 13F-HR Explorer + QoQ Diff (`/institutions`)**:
  - Faceted live discovery across **10 institutional filer categories** (*All Live 13F Filers*, *Global Asset Managers*, *Multi-Strategy & Hedge Funds*, *Quantitative & Systematic*, *Pensions & Sovereign Boards*, *Endowments & Foundations*, *Banks & Insurance*, *Wealth & Family Offices*, *Venture & Sector Specialists*, and *13F-HR/A Restatements*) with pagination (`Load More Filers`), customizable filing windows (`90D`, `365D`, `3Y`), Top-10/25/40 holdings depth, **Quarter-over-Quarter share-count diffing (`NEW_BUY`, `ADDED`, `TRIMMED`, `HELD`)**, separate `CALL`/`PUT` option position counts, and **Herfindahl-Hirschman Index (`HHI`)** concentration analytics.
- **10 Pure Quantitative Factor Disciplines (`investor_hub.rs`)**:
  - Evaluates every live ticker and 13F portfolio across 10 mathematical factor frameworks: *Quality Moat & Capital Efficiency*, *Deep Value & Margin of Safety*, *Growth at a Reasonable Price (GARP)*, *Macro Trend & Earnings Acceleration*, *Rate-of-Change Momentum Inflection*, *Operating-Margin Compounding*, *Shareholder Yield & Cash-Flow Income*, *Low-Volatility & Correlation Diversification*, *Statistical Contrarian Mean-Reversion*, and *Multi-Asset Risk-Parity & Tail Resilience*.

---

## Repository & Modular Architecture

```text
oxide-quant/
├── cloudflare.config.ts            # Official Cloudflare `cf` v1.4 typed Worker + DO + KV config
├── cloudflare/
│   ├── worker.mjs                  # Edge API router, Turnstile siteverify, CSP/HSTS, Cron handler
│   ├── brokerDO.mjs                # 24/7 delta-SQLite Durable Object + WebSocket Hibernation paper desk
│   ├── geminiAi.mjs                # $0 Free-Tier Gemini /v1beta/models discovery & Edge-cached gateway
│   ├── secEdgar.mjs                # 10-category full-book SEC 13F XML + QoQ + 10-K/10-Q/8-K/Form 4
│   ├── marketData.mjs              # 2-tier Edge Cache + Workers KV OHLCV/fundamentals/news layer
│   └── wasmEngine.mjs              # V8-isolate Rust-WASM loader
├── crates/
│   ├── oxide-core/                 # Pure Rust quant engine (8 strategies, HRP, 10 disciplines, 16 checks)
│   ├── oxide-wasm/                 # WebAssembly bindings for Browser & Cloudflare Workers
│   └── oxide-server/               # Modular native Tokio + Axum server
│       └── src/
│           ├── main.rs             # HTTP/WS router, /api/metrics, graceful shutdown & CLI benchmark
│           ├── state.rs            # Multi-desk actor supervisor (`DeskRegistry`) & TTL JSON cache
│           ├── ws_broker.rs        # Native Axum WebSocket streaming & control handlers
│           ├── sec_edgar.rs        # Standalone native Rust SEC EDGAR 13F-HR XML + QoQ parser
│           ├── market_provider.rs  # Multi-timeframe (`15m`..`1w`) adjusted OHLCV & news ingestion
│           ├── middleware.rs       # Edge-parity CSP/HSTS headers & microsecond latency telemetry
│           └── assets.rs           # SPA deep-link static asset fallback server
├── web/
│   ├── index.html                  # Slim shell chrome + #route-outlet
│   ├── _headers                    # Cloudflare Workers Static Assets security & cache rules
│   └── src/                        # Lazy per-route ES-module SPA (`router.js`, `pages/*`, `charts/*`)
├── supabase/
│   ├── config.toml                 # Supabase project & live-intel Edge Function config (`verify_jwt = false`)
│   ├── migrations/                 # 4 Postgres migrations + strict Row-Level Security (`auth.uid()`)
│   └── functions/live-intel/       # Deno Edge Function for live universe & SEC 13F XML + QoQ parsing
├── docs/
│   └── DEPLOYMENT.md               # Full Cloudflare + Supabase deployed inventory & CLI/CI runbook
└── scripts/
    ├── build-wasm.sh               # Builds Rust -> `wasm32-unknown-unknown` + `./dist` bundle
    └── deploy-cloudflare.mjs       # Zero-dependency Cloudflare Direct Upload + live smoke verifier
```

---

## Cloud Deployment Ledger, Git Auto-Deploy & CI/CD (`Cloudflare` + `Supabase`)

Every deployed Worker module, SQLite Durable Object class, Workers KV namespace key contract, Cron Trigger, Turnstile verification policy, Supabase SQL migration, and Supabase Deno Edge Function is tracked directly in this repository. For the complete inventory table and step-by-step CLI commands, see **[`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md)**.

### Option A: Native Cloudflare Workers Builds + Automatic PR Previews
- Uses [`cloudflare.config.ts`](./cloudflare.config.ts) and [`package.json`](./package.json) (`Build command: npm run build:wasm`, `Deploy command: npm run deploy:cloudflare`, `Non-production branch deploy command: npm run preview:cloudflare`).
- A scoped Cloudflare Workers Build Token (**`OxideQuant Workers Builds CI`**) is pre-provisioned on the Cloudflare account.
- **1-Click Activation**: Open **Cloudflare Dashboard -> Workers & Pages -> `oxide-quant` -> Settings -> Build -> Connect Git repository**, select `zhifanl/oxide-quant`, and approve Cloudflare's GitHub OAuth prompt once. Every push to `main` deploys to production and every Pull Request receives an isolated Preview URL (`https://<branch>-oxide-quant.zhifanli2000.workers.dev`).

### Option B: GitHub Actions Pipelines (`deploy-cloudflare.yml` & `deploy-supabase.yml`)
- **Cloudflare Edge ([`.github/workflows/deploy-cloudflare.yml`](./.github/workflows/deploy-cloudflare.yml))**: Compiles `oxide-core` to `wasm32-unknown-unknown`, syntax-checks every Worker and frontend ES module (`npm run check:syntax`), and—when `CLOUDFLARE_API_TOKEN` is stored in **GitHub Repository Settings -> Secrets and variables -> Actions**—runs [`scripts/deploy-cloudflare.mjs`](./scripts/deploy-cloudflare.mjs) to upload static assets, Workers modules, SQLite Durable Object bindings, and `*/5 * * * *` Cron schedules, followed by a live `/api/health` and `12/12` `/api/validate` smoke audit.
- **Supabase Edge Functions & Migrations ([`.github/workflows/deploy-supabase.yml`](./.github/workflows/deploy-supabase.yml))**: Type-checks [`supabase/functions/live-intel/index.ts`](./supabase/functions/live-intel/index.ts) with Deno 2 on every PR touching `supabase/**`, and—when `SUPABASE_ACCESS_TOKEN` (plus optional `SUPABASE_DB_PASSWORD`) is configured in GitHub Secrets—deploys `live-intel` (`verify_jwt = false` per [`supabase/config.toml`](./supabase/config.toml)), pushes SQL migrations, and verifies live SEC universe indexing.

---

## Local Quick Start & Verification

### 1. Run Native Multi-Desk Rust Server (`http://127.0.0.1:3030`)
```bash
cargo run -p oxide-server --release
```

### 2. Run Headless CLI 8-Strategy Live Benchmark & 12-Point Invariant Audit
```bash
# Omit --symbol to auto-discover the top live market symbol, or pass any live ticker:
cargo run -p oxide-server --release -- --cli --timeframe 1d --limit 400
```

### 3. Build Static Rust + WebAssembly Bundle (`./dist`)
```bash
bash ./scripts/build-wasm.sh
npm run check:syntax
```

### 4. Format, Lint (`-D warnings`) & Run Workspace Test Suite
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
