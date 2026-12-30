<p align="center">
  <img src="./docs/images/hero-banner.jpg" alt="OxideQuant — Institutional Rust + WebAssembly Research, AI Trade Coach & Quant Workstation" width="100%" />
</p>

<h1 align="center">OxideQuant v6.8</h1>

<p align="center">
  <img src="./web/assets/logo-128.png" alt="OxideQuant Brand Logo" width="64" height="64" />
</p>

<p align="center">
  <strong>100% Live, Zero-Hardcoded Rust + WebAssembly One-Stop Investment Research, Multi-Broker AI Trade Coach &amp; Causal Quant Workstation</strong><br/>
  <em>Bilingual <code>EN / 中文</code> · 32-Sector Multi-Horizon Heatmap (1D–YTD) · 48+ Superstar 13F Funds · 20-Year SEC XBRL &amp; Valuation Bands · Wall Street Targets · Multi-Broker AI Trade Coach · 20/20 Mathematical Invariants · Strict $0.00 Free-Tier Architecture</em>
</p>

<p align="center">
  <a href="https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml"><img src="https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml/badge.svg" alt="Rust Quant CI" /></a>
  <a href="https://github.com/zhifanl/oxide-quant/actions/workflows/pr-review-agent.yml"><img src="https://github.com/zhifanl/oxide-quant/actions/workflows/pr-review-agent.yml/badge.svg" alt="PR Review Agent" /></a>
  <a href="https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-cloudflare.yml"><img src="https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-cloudflare.yml/badge.svg" alt="Cloudflare Edge CI/CD" /></a>
  <a href="https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-supabase.yml"><img src="https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-supabase.yml/badge.svg" alt="Supabase Edge CI/CD" /></a>
  <a href="https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml"><img src="https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml/badge.svg" alt="Deploy WASM Terminal" /></a>
  <a href="https://github.com/zhifanl/oxide-quant/actions/workflows/health-canary.yml"><img src="https://github.com/zhifanl/oxide-quant/actions/workflows/health-canary.yml/badge.svg" alt="Daily Live Health Canary" /></a>
  <a href="https://oxide-quant.zhifanli2000.workers.dev/"><img src="https://img.shields.io/badge/Cloudflare_Edge-Workers_%2B_Rust_WASM_%2B_SQLite_DO-f38020?style=flat&logo=cloudflare" alt="Cloudflare Edge" /></a>
  <a href="https://zhifanl.github.io/oxide-quant/"><img src="https://img.shields.io/badge/GitHub_Pages-Static_Rust_WASM-2563eb?style=flat&logo=webassembly" alt="GitHub Pages Mirror" /></a>
  <a href="./supabase/migrations/20261229013755_user_tracked_institutions.sql"><img src="https://img.shields.io/badge/Cloud_DB-Supabase_Postgres_%2B_RLS-16a34a?style=flat" alt="Supabase Postgres" /></a>
  <a href="https://github.com/zhifanl/oxide-quant-mobile"><img src="https://img.shields.io/badge/Mobile_App-iOS_%26_Android_(Expo)-0ea5e9?style=flat&logo=expo" alt="OxideQuant Mobile Companion" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
</p>

> ### **[Launch Live on Cloudflare Edge](https://oxide-quant.zhifanli2000.workers.dev/)** · **[GitHub Pages Static WASM Mirror](https://zhifanl.github.io/oxide-quant/)** · **[iOS &amp; Android Companion App](https://github.com/zhifanl/oxide-quant-mobile)**
> *Strictly zero hardcoded stock catalogs, fund sponsors, institution CIKs, named gurus, or bundled candle snapshots. Every security universe, symbol search, split/dividend-adjusted OHLCV series (US, Canadian TSX `.TO`, ETFs, Mutual Funds, 24/7 Crypto), Wall Street analyst target, 20-year SEC EDGAR XBRL statement, and SEC Form 13F-HR institutional book streams live on demand—executing identically across Cloudflare Edge V8 WebAssembly, a non-blocking Browser WASM Web Worker, and the Native Tokio/Axum Rust Server.*

---

## Visual Product Tour — Built for Both Everyday Investors & Quant Engineers

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/images/screen-analyst-targets.jpg" alt="Wall Street Analyst Price Targets & 12-Month Target Cone" width="100%" />
      <br/>
      <strong>Wall Street Analyst Targets &amp; 12M Target Cone (<code>/investor/:symbol</code>)</strong><br/>
      Live consensus rating, Street High/Avg/Median/Low spread gauge, interactive 12-month target cone chart, monthly Buy/Hold/Sell distribution shift, and 1-click target alerts.
    </td>
    <td width="50%" valign="top">
      <img src="./docs/images/screen-analyst-dispersion.jpg" alt="Wall Street Firm Dispersion Chart & Forward Consensus EPS" width="100%" />
      <br/>
      <strong>Firm-by-Firm Dispersion &amp; Annual/Quarterly Consensus EPS</strong><br/>
      Visual dispersion of named institutional desks vs. Spot &amp; Street Average with prior-to-new target revision trails, analyst accuracy stars, and Annual (FY) / Quarterly (FQ) Revenue, Adjusted EPS, Gross Margin &amp; FCF forecasts.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/images/screen-bilingual-research.jpg" alt="One-Click Bilingual EN/Mandarin Institutional Research Hub" width="100%" />
      <br/>
      <strong>One-Click Bilingual <code>EN / 中文</code> Experience + 20Y XBRL &amp; Valuation Bands</strong><br/>
      Instant English ↔ Simplified Chinese toggle across all 13 routes, AI Co-Analyst responses, 20-year SEC EDGAR XBRL bar charts (with right-axis YoY % growth overlay), and historical <code>P/E · P/S · P/FCF</code> valuation percentile bands.
    </td>
    <td width="50%" valign="top">
      <img src="./docs/images/trade-coach-art.jpg" alt="AI Trade Coach — Separating Emotional Noise from Disciplined Compounding" width="100%" />
      <br/>
      <strong>Multi-Broker Trade Sync &amp; AI Trading Psychology Coach (<code>/coach</code>)</strong><br/>
      Zero-password CSV auto-detection for Wealthsimple (TFSA/RRSP/FHSA, CAD/USD, TSX <code>.TO</code>), Questrade, IBKR, Fidelity, Schwab, Robinhood, Webull &amp; Coinbase with Canadian <code>ACB</code> + US <code>FIFO</code>, 6 audited behavioral bias scorecards, MAE/MFE &amp; +30D regret attribution, and behavioral equity curve vs. zero-churn hold.
    </td>
  </tr>
</table>

### What's Inside `v6.4` at a Glance

| Pillar | What Everyday Investors Get | What Quant Engineers Get |
| :--- | :--- | :--- |
| **Morning Market Pulse (`/`)** | Live cross-asset tape, U.S. Treasury 1M–30Y Yield Curve, 11-sector rotation heatmap, 20D sparkline watchlist & upcoming earnings/ex-div calendar. | Edge-cached (`90s`) live macro feeds + automatic live 3M Risk-Free Rate ($R_f$) injection into Sharpe & DCF models. |
| **Deep Research (`/investor/:symbol`)** | Up to 20Y SEC XBRL financial bar charts + YoY overlay, `P/E · P/S · P/FCF` valuation bands, interactive 2-Stage + Reverse DCF, Wall St Analyst Targets, Form 4 Insiders & 1-click level alerts. | Up to 46-year (`12,000`-bar) adjusted OHLCV history, Wilder RSI/MACD/ADX, Anis-Lloyd Hurst $H$, Kaufman ER, and 10 pure mathematical factor disciplines. |
| **Trade Coach (`/coach`)** | Drag-and-drop Wealthsimple/IBKR/Questrade/Fidelity/Schwab CSVs, 0–100 Discipline Score, 6 bias leakages (Disposition, Revenge Tilt, FOMO, Panic, Overtrading, Falling-Knife), monthly heatmap & bilingual Gemini coaching. | Deterministic Rust-WASM `psychology.rs` lot matching (`ACB` & `FIFO`), live historical OHLCV enrichment for entry RSI/MAE/MFE/+30D drift, and SHA-256 Postgres deduplication. |
| **Wealth & Portfolio (`/portfolio`)** | Real tax-lot holdings P&L, ST/LT capital gains, 30-day wash-sale Tax-Loss Harvesting scanner, 5–30Y DRIP/DCA income simulator & exact buy/sell rebalance trade sheet. | Analytical Ledoit-Wolf (2004) Markowitz Frontier, López de Prado (2016) HRP, 95% CVaR Parity, MCTR % attribution & real 2000/2008/2020/2022 historical crisis replay. |
| **Pure Quant Lab (`/terminal`, `/research`, `/broker`, `/audit`)** | Optional `Quant Lab` toggle keeps everyday investing uncluttered while unlocking institutional tools in 1 click. | Browser-WASM Web Worker (`wasmWorker.js`) 8-strategy causal `T+1` backtester, 54-grid WFO, 250-path Block Bootstrap Monte Carlo, 24/7 SQLite DO Paper Broker & **20/20** live invariant audit. |
| **Security, Bilingual & Access** | One-click `EN / 中文` switcher + frosted-glass invitation access gate (with encrypted server-side constant-time passkey verification & `HttpOnly` signed session cookie). | Zero hardcoded picks/keys, ES256 JWKS auth, RFC 6455 WS negotiation, Turnstile verification, and automated **8/8** `AGENTS.md` PR Review Agent. |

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
  5. **Self-Verifying 20/20 Mathematical Invariant Suite (`validation.rs`)**: Continuously verifies strict causality, `T+1` fill timing, capital accounting conservation, zero-commission friction monotonicity, Almgren-Chriss convex market impact, pessimistic intrabar stop priority, overnight gap-through-stop fills, drawdown circuit-breaker halting, `KAMA` efficiency monotonicity, fractal Hurst regime discrimination ($H_{\text{trend}} > H_{\text{mean-rev}}$), coherent tail risk ($CVaR_{95} \ge VaR_{95} \ge 0$), Omega gain/loss accounting identity, Anis-Lloyd (1976) finite-sample Hurst random-walk unbiasedness, compound risk-free cash-sweep conservation, Ledoit-Wolf & HRP covariance MCTR % conservation, 3-bar purged walk-forward zero-trade OOS guards, Reverse-DCF exact round-trip & WACC monotonicity, DRIP compounding superiority, FIFO & Canadian ACB lot-matching P&L conservation, and behavioral Disposition Effect / Tilt monotonicity.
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
