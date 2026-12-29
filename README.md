# OxideQuant v3.0

<p align="left">
  <img src="./web/assets/logo-128.png" alt="OxideQuant Brand Logo" width="76" height="76" />
</p>

**Institutional-grade Rust + WebAssembly quantitative trading, multi-factor market screener, Markowitz & risk-parity portfolio studio, walk-forward optimizer, and Supabase Postgres cloud-synced workspace.**

[![Rust Quant CI](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml)
[![Deploy WASM Terminal](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml)
[![Live Demo](https://img.shields.io/badge/Live_Terminal-Rust_%2B_WebAssembly-2563eb?style=flat&logo=webassembly)](https://zhifanl.github.io/oxide-quant/)
[![Database](https://img.shields.io/badge/Cloud_DB-Supabase_Postgres_%2B_RLS-16a34a?style=flat)](./supabase/migrations/20261228234500_oxidequant_v3_schema.sql)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> ### **[Launch the Live Multi-Route Rust + WebAssembly Platform](https://zhifanl.github.io/oxide-quant/)**
> *Executes the compiled `oxide-core` Rust quantitative engine directly in your browser via WebAssembly across **222 curated securities** — covering **all 100 Nasdaq-100 companies**, **60+ S&P 500 sector leaders**, **Mutual Funds** (Fidelity, Franklin Templeton, Invesco, Vanguard), **Passive ETFs**, and **24/7 Digital Assets**, backed by **Supabase Auth & Managed Postgres with Row-Level Security**.*

---

## Multi-Route Application Architecture

Each route uses an adaptive layout tailored to its workflow (collapsible parameter rail on `/terminal/:symbol`, spacious full-width workspace across discovery, portfolio optimization, research, paper execution, and user cloud storage):

| Route | Purpose & Quantitative Capabilities |
| :--- | :--- |
| **`/screener`** | **Market Pulse & Multi-Factor Screener** (`screener.rs`): Batch-ranks 32 cross-sector equities, mutual funds, passive ETFs, and digital assets on risk-adjusted 20D/60D momentum, Wilder RSI/ADX, Bollinger Bandwidth Squeeze coils, and point-in-time regime conviction. |
| **`/terminal/:symbol`** | **Chart & Tear-Sheet Workstation**: Deep-linkable URLs (e.g., `/terminal/NVDA`, `/terminal/FXAIX`), collapsible parameter rail, natural cursor drag-to-zoom, hover-cursor scroll zoom, mobile 2-finger pinch zoom, layer/panel visibility switches, and 1-click cloud snapshot saving. |
| **`/portfolio`** | **Multi-Asset Portfolio & Markowitz Studio** (`portfolio.rs`): Regularized **Markowitz Max-Sharpe (Tangency)** and **Global Minimum-Variance** projected-simplex solvers alongside **Inverse-Volatility Risk Parity**, **Momentum-Tilted Parity**, **1/N**, and **Strategy Sleeve Overlay**, with `Monthly`, `Quarterly`, `5% Drift Band`, or `Daily` rebalancing turnover costs. |
| **`/research`** | **Walk-Forward Optimizer & 5-Strategy Matrix** (`optimizer.rs`): Side-by-side 5-model benchmark, 54-grid **70% Train -> 30% Unseen Out-of-Sample** hyperparameter optimizer, 3x3 parameter plateau surface, and 250-path bootstrapped Monte Carlo fan. |
| **`/broker`** | **Cloud-Synced Paper Trading Desk** (`broker.rs`): Forward rehearsal stream and live exchange quote polling with ratcheting ATR stop price lines and 1-click Supabase Postgres ledger persistence. |
| **`/workspace`** | **Cloud Library, Named Watchlists & Preferences**: Persists default capital, commission, position sizing methodology, theme, multiple named watchlists, saved strategy snapshots, and saved portfolios in Postgres (with automatic local Guest Mode fallback). |
| **`/audit`** | **Engine Invariant Verification** (`validation.rs`): Live 8-check mathematical, accounting, and microstructure invariant audit (`8/8 PASSED`). |
| **`/auth`** | **Supabase Authentication**: Email + Password sign-in/sign-up and passwordless One-Time Code / Magic Link authentication. |

---

## Key Quantitative & Engineering Highlights

1. **Institutional Position Sizing & Execution Microstructure (`backtest.rs`)**
   - **Three Position Sizing Engines**: Classic **Turtle ATR Stop Risk Parity**, **Annualized Volatility Targeting** (scales notional inversely to annualized asset volatility `TargetVol / AssetVol`), and **Empirical Half-Kelly** (causally estimated from prior completed trades).
   - **Strict `T+1` Next-Bar Open Execution**: Signals evaluated at `Bar[T].close` queue strictly for `Bar[T + 1].open` fills with explicit commission, bid-ask half-spread, square-root volume participation impact, Treasury cash sweep on idle cash, and honest overnight gap-through-stop fills.

2. **222-Security Zero-Pipeline Market Universe (`catalog.rs`)**
   - **All 100 Nasdaq-100 Constituents** + **60+ S&P 500 Sector Leaders**.
   - **18 Mutual Funds** (split- and dividend-adjusted daily NAV): **Fidelity** (`FXAIX`, `FCNTX`, `FBGRX`, `FSPTX`, `FSELX`, `FSCSX`, `FSPHX`, `FBALX`), **Franklin Templeton** (`FKDNX`, `FKIQX`, `FKGRX`, `FRDPX`), **Invesco** (`OPPAX`, `ACSTX`, `ACEIX`), and **Vanguard / JPMorgan** (`VFIAX`, `VTSAX`, `VWENX`, `VGHCX`, `JEPI`).
   - **33 Passive Index, Factor, Sector & Bond/Gold ETFs** (`SPY`, `VOO`, `QQQM`, `VTI`, `SCHD`, `SOXX`, `XLK`–`XLRE`, `TLT`, `IEF`, `AGG`, `GLD`) + **8 Digital Assets** + custom ticker & OHLCV CSV import.

3. **Supabase Managed Postgres & Row-Level Security (`supabase/migrations/`)**
   - Normalized schema across `public.user_preferences`, `public.user_watchlists`, `public.saved_strategies`, `public.saved_portfolios`, and `public.paper_broker_accounts`.
   - Enforces least-privilege role grants (`anon` revoked, `authenticated` granted CRUD) and per-operation `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies using cached `(select auth.uid()) = user_id` predicates and composite `(user_id, created_at desc)` indexes.

---

## Quick Start

### 1. Native Rust Server + Multi-Route Web Application
```bash
cargo run -p oxide-server --release
```
Open **http://127.0.0.1:3030**.

### 2. Headless CLI Benchmark & 8-Check Invariant Audit
```bash
cargo run -p oxide-server --release -- --cli --symbol SPY --timeframe 1d --limit 400
cargo run -p oxide-server --release -- --cli --symbol FXAIX --timeframe 1d --limit 400
cargo run -p oxide-server --release -- --cli --symbol NVDA --timeframe 1d --limit 400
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

*Disclaimer: OxideQuant is a quantitative research, portfolio analysis, and paper-trading platform for educational and engineering purposes. Nothing herein constitutes investment advice.*
