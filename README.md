# OxideQuant v4.0

<p align="left">
  <img src="./web/assets/logo-128.png" alt="OxideQuant Brand Logo" width="76" height="76" />
</p>

**Progressive Rust + WebAssembly investment research & quantitative trading platform: Seeking Alpha & Moomoo-style ticker dossiers, Legendary Investors & Mutual Fund Managers Council, and an institutional Pure Quant Lab backed by Supabase Postgres.**

[![Rust Quant CI](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml)
[![Deploy WASM Terminal](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml)
[![Live Demo](https://img.shields.io/badge/Live_Platform-Rust_%2B_WebAssembly-2563eb?style=flat&logo=webassembly)](https://zhifanl.github.io/oxide-quant/)
[![Database](https://img.shields.io/badge/Cloud_DB-Supabase_Postgres_%2B_RLS-16a34a?style=flat)](./supabase/migrations/20261228234500_oxidequant_v3_schema.sql)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> ### **[Launch the Live Multi-Hub Rust + WebAssembly Platform](https://zhifanl.github.io/oxide-quant/)**
> *Executes the compiled `oxide-core` Rust quantitative engine directly in your browser via WebAssembly across **222 curated securities** — covering **all 100 Nasdaq-100 companies**, **60+ S&P 500 sector leaders**, **Mutual Funds** (Fidelity, Franklin Templeton, Invesco, Vanguard), **Passive ETFs**, and **24/7 Digital Assets**, backed by **Supabase Auth & Managed Postgres with Row-Level Security**.*

---

## Progressive Experience Modes (Zero Clutter Architecture)

Instead of crowding everyday investors and systematic quants onto one overloaded screen, OxideQuant v4.0 separates workflows into three progressive experience modes controlled directly from the top header (and persisted in `user_preferences`):

### 1. Investor Hub (Default Mode — Everyday Investors)
Calm, plain-English research experience with zero intimidating hyperparameter sliders or microstructure jargon:
- **`/investor/:symbol` — Ticker Research Dossier (`investor_hub.rs`)**: Combines live valuation & profitability fundamentals (Market Cap, Trailing & Forward P/E, Implied Forward EPS Growth %, Peter Lynch PEG Ratio, Gross/Net Margin, ROE, Debt/Equity, Dividend Yield, Beta, 52-Week range bar, Next Earnings Date), primary 50D/120D technical trend structure, ATR-calibrated **Actionable Price Zones** (Accumulation Band, Support, Resistance, Protective Stop), and **Live News & Catalyst Sentiment** into **5 Seeking Alpha-style Letter Grades (`A+` to `F`)** and an overall conviction thesis (`STRONG BUY` to `AVOID`).
- **`/masters` — Legendary Investors & Mutual Fund Managers Council (`skills/legendary-investors/SKILL.md`)**: Evaluates any stock/fund (`0–100` score + passed/failed rubric checklist) AND audits your active portfolio basket through six codified frameworks, complete with 1-click loading of each Master's signature stock & mutual fund picks:
  1. **Warren Buffett** (*Berkshire Hathaway* — Economic Moat, ROE, Low Leverage & Margin of Safety)
  2. **Stanley Druckenmiller** (*Duquesne Family Office* — Earnings Inflection + Primary Macro Trend)
  3. **Peter Lynch** (*Fidelity Magellan Legacy* — GARP PEG Discipline & Category Compounders)
  4. **Mark Schmehl** (*Fidelity Global Innovators / Special Situations* — Rate-of-Change Inflection: *"Good Getting Better & Bad Getting Less Bad"*)
  5. **Will Danoff** (*Fidelity Contrafund `FCNTX`* — Best-of-Breed Scalable Gross-Margin Compounders)
  6. **John Bogle** (*Vanguard Legacy* — Low-Fee Core Index & Fixed-Income Ballast)
- **`/ideas` — Market Ideas & Fund Spotlight**: Plain-English opportunity cards across Top Momentum Equities, Fidelity/Franklin/Invesco/Vanguard Mutual Funds, and Core Passive ETFs.
- **`/workspace` & `/auth` — Watchlists, Saved Portfolios & Supabase Cloud Account**.

### 2. Advanced Mode (1-Click Header Toggle ON)
Activating the **Advanced** switch keeps the Investor Hub tabs and unlocks intermediate analytical hubs:
- **`/screener` — Cross-Sectional Factor Screener (`screener.rs`)**: Batch-ranks 32 cross-sector securities on risk-adjusted momentum, Wilder RSI/ADX, Bollinger Bandwidth Squeeze coils, and regime conviction.
- **`/portfolio` — Multi-Asset Portfolio & Markowitz Studio (`portfolio.rs`)**: Regularized **Markowitz Max-Sharpe (Tangency)**, **Global Minimum-Variance**, and **Risk-Parity** solvers with rebalancing turnover friction and Pearson correlation matrix.
- Unlocks extended technical oscillators & revenue/EPS multiples directly inside `/investor/:symbol`.

### 3. Pure Quant Lab (Dedicated Systematic Workstation)
Switches cleanly to the full quantitative engineering workstation:
- **`/terminal/:symbol` — T+1 Backtest Workstation**: Strict `Bar[T+1].open` execution, collapsible parameter rail, ATR Parity / Volatility-Target / Half-Kelly sizing, natural rubber-band drag-to-zoom, synchronized multi-pane charts, monthly returns heatmap, and interactive trade blotter.
- **`/research` — Walk-Forward Optimizer, Friction Attribution & Alpha Lab (`optimizer.rs`)**: 5-Strategy Matrix, 54-grid **70% In-Sample -> 30% Unseen Out-of-Sample** optimizer, **Gross-to-Net Execution Friction & Break-Even Capacity Attribution**, **Empirical Trade Return Distribution Histogram & Expectancy Profile**, 3x3 parameter sensitivity plateau, and 250-path bootstrapped Monte Carlo fan.
- **`/broker` — Forward Paper Execution Desk (`broker.rs`)**: Rehearsal tick stream and live spot quote polling with Supabase Postgres ledger persistence.
- **`/audit` — 8-Check Mathematical & Microstructure Invariant Suite (`validation.rs`)**.

---

## Quick Start

### 1. Native Rust Server + Multi-Hub Web Application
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

*Disclaimer: OxideQuant is a quantitative research, portfolio analysis, and paper-trading platform for educational and engineering purposes. Legendary Master profiles represent transparent rule-based interpretations of public investment philosophies and are not affiliated with or endorsed by the named individuals or firms. Nothing herein constitutes investment advice.*
