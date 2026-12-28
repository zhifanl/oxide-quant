# OxideQuant 🦀📈

**Institutional-grade, event-driven quantitative trading engine, anti-overfitting validation suite, and live paper-trading terminal built in pure Rust + WebAssembly.**

[![Rust Quant CI](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml)
[![Deploy WASM Terminal](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml)
[![Live Demo](https://img.shields.io/badge/Live_Terminal-Rust_%2B_WebAssembly-10b981?style=flat&logo=webassembly)](https://zhifanl.github.io/oxide-quant/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> ### 🚀 **[Launch the Live Interactive Rust + WebAssembly Terminal →](https://zhifanl.github.io/oxide-quant/)**
> *Runs the compiled `oxide-core` Rust quantitative kernel directly inside your browser via WebAssembly at near-native speed — streaming live `BTC-USD`, `ETH-USD`, and `SOL-USD` market data from Coinbase Exchange with **$0/month** server cost.*

---

## Table of Contents

1. [Why OxideQuant?](#why-oxidequant)
2. [System Architecture (Dual Native + WASM Parity)](#system-architecture)
3. [The 5 Quantitative Alpha Strategies](#the-5-quantitative-alpha-strategies)
4. [Risk Management & Anti-Overfitting Suite](#risk-management--anti-overfitting-suite)
5. [Interactive Terminal Tour](#interactive-terminal-tour)
6. [Quick Start (Native Server, Headless CLI & Browser WASM)](#quick-start)
7. [Free Cloud Deployment (GitHub Pages, Vercel, Docker / Render)](#free-cloud-deployment)
8. [CI/CD & Automation Workflows](#cicd--automation-workflows)

---

## Why OxideQuant?

Most retail trading bots fail in live markets due to three structural flaws: **research-to-live drift** (rewriting Python backtests into a different execution runtime), **curve-fitting historical noise** (evaluating only in-sample returns without unseen walk-forward validation), and **naive fixed-dollar sizing** (blowing up during volatility spikes).

**OxideQuant** solves all three by combining architectural patterns from institutional Rust frameworks (`NautilusTrader` and `barter-rs`):

- **100% Deterministic Research-to-Live Parity**: A single pure-Rust workspace crate (`oxide-core`) with zero OS or network dependencies drives historical backtesting, walk-forward validation, Monte Carlo stress-testing, the multi-threaded **Tokio + Axum Server**, and the **Browser WebAssembly (`wasm32`)** live paper broker.
- **Built-In Anti-Overfitting Guardrails**: Every run automatically partitions an **unseen 30% Out-of-Sample (OOS) window** and runs **250 bootstrapped Monte Carlo trade-sequence simulations** to expose worst-case tail drawdowns (`P95 Max DD`) and `P5..P95` equity confidence bands.
- **Volatility-Targeted ATR Risk Parity**: Sizes every position inversely to Wilder's Average True Range (`ATR`) alongside a portfolio-level **Max-Drawdown Circuit Breaker** and realistic fee + slippage deduction.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Feeds["1. Market Data Layer"]
        CB["Coinbase Exchange REST\n(BTC-USD, ETH-USD, SOL-USD)"]
        SIM["Markov Multi-Regime Sim\n(Xoshiro256** Deterministic PRNG)"]
    end

    subgraph Core["2. oxide-core (Pure Deterministic Rust Kernel)"]
        IND["Feature & Regime Engine\nEMA, Wilder RSI/ATR/ADX,\nMACD, BB Squeeze, Lagged Donchian"]
        STRAT["5 Alpha Strategies\nEnsemble, Trend, Reversion,\nTurtle Breakout, MACD Squeeze"]
        RISK["ATR Risk Parity Sizer\n& Max-DD Circuit Breaker"]
        EXEC["Execution & Validation\nFee/Slippage Fills, 70/30 OOS,\n250-Path Monte Carlo Bootstrap"]
        BROKER["Stateful PaperBroker\nRatcheting Intrabar ATR Stops"]
    end

    subgraph Runtimes["3. Dual Deployment Targets"]
        SRV["oxide-server (Native Binary)\nTokio + Axum API & --cli Runner"]
        WASM["oxide-wasm (wasm32)\nZero-Backend Browser Runtime"]
    end

    subgraph UI["4. Interactive Trading Terminal (web/)"]
        LAB["Research Lab & Audit Blotter"]
        RLAB["Walk-Forward & Monte Carlo Lab"]
        ARENA["5-Strategy Head-to-Head Arena"]
        LIVE["Real-Time Paper Trading Cockpit"]
    end

    CB --> IND
    SIM --> IND
    IND --> STRAT --> RISK --> EXEC
    RISK --> BROKER
    EXEC --> SRV
    BROKER --> SRV
    EXEC --> WASM
    BROKER --> WASM
    SRV --> UI
    WASM --> UI
```

### Workspace Layout

```text
oxide-quant/
├── crates/
│   ├── oxide-core/          # Pure Rust quant kernel (domain, indicators, 5 strategies, OOS, Monte Carlo, PaperBroker)
│   ├── oxide-wasm/          # wasm-bindgen WebAssembly bindings for serverless browser execution
│   └── oxide-server/        # Tokio + Axum HTTP server, live Coinbase worker & headless `--cli` benchmark tool
├── web/                     # Zero-CDN HiDPI HTML5 Canvas terminal UI (auto-switches between Server & WASM)
├── scripts/build-wasm.sh    # Reproducible Rust -> WebAssembly static bundle builder (./dist)
├── .github/workflows/       # Automated CI (fmt, clippy, tests, CLI, WASM), GitHub Pages deploy & binary releases
├── vercel.json              # Zero-cost Vercel Edge static/WASM configuration
├── Dockerfile               # Multi-stage slim production container (~28MB)
└── render.yaml              # Free-tier Render.com persistent backend blueprint
```

---

## The 5 Quantitative Alpha Strategies

Simple, Orthogonal strategies consistently outperform over-parameterized black boxes out-of-sample. OxideQuant implements **five classic, low-degree-of-freedom quantitative models** that share a unified evaluation interface:

| Strategy | Paradigm | Entry Thesis | Exit & Stop Discipline | Ideal Regime & Payoff Profile |
| :--- | :--- | :--- | :--- | :--- |
| **Adaptive Regime Ensemble** ★ | Multi-Regime Hybrid | Routes dynamically via **ADX** & **BB Squeeze**: deploys Donchian/EMA in `TrendingBull`, MACD expansion in `VolatilitySqueeze`, and Bollinger/RSI dips in `Ranging`. | Ratcheting ATR trailing stop for trend entries; 20-SMA mean target for range entries. | **All Regimes** · Balanced Win Rate (50–64%) & smoothest blended Sharpe. |
| **Dual EMA + Macro Regime** | Trend Following | Fast EMA crosses or reclaims above Slow EMA while Close holds above the 120-bar Macro Regime SMA. | Bearish Fast/Slow EMA cross, macro SMA breakdown, or ratcheting `k × ATR` trailing stop. | **Sustained Bull Trends** · Win Rate 40–50% with 2.2x–3.5x winner/loser payoff. |
| **Bollinger + RSI Reversion** | Statistical Mean Reversion | Low pierces Lower Bollinger Band (`Z-Score <= -1.85`), Wilder's RSI is oversold, and a bullish reversal candle prints without macro freefall. | Profit target at 20-SMA Bollinger Midline, RSI recovery, 18-bar time-stop, or ATR hard stop. | **Sideways Chop / Ranges** · High Win Rate (64–78%) & short holding periods. |
| **Donchian ATR Breakout** | Momentum / Turtle System | Close breaks above **lagged** prior `N`-bar Donchian High (zero look-ahead bias) confirmed by healthy momentum (`50 < RSI < 78`). | Close falls below the Donchian Channel Midline or hits the ratcheting ATR trailing stop. | **Breakout Expansions** · Captures fat-tail outlier rallies. |
| **MACD Volatility Squeeze** | Volatility Compression | Bollinger Bandwidth compresses `< 82%` of its 50-bar mean ("coiling spring"), followed by positive expanding MACD Histogram above Fast EMA. | MACD Histogram flips negative below Fast EMA or hits ratcheting ATR trailing stop. | **Consolidation → Expansion** · High R:R post-squeeze breakouts. |

---

## Risk Management & Anti-Overfitting Suite

### 1. Turtle / Volatility-Targeted ATR Position Sizing
Instead of risking arbitrary fixed notional amounts, every trade is sized inversely to live market volatility (`ATR`):

```text
Risk_Dollars  = Equity * (Risk_Per_Trade_Pct / 100)
Stop_Distance = max(ATR * ATR_Stop_Mult, Entry_Price * 0.004)
Position_Size = min(Risk_Dollars / Stop_Distance, Max_Allocation_Cap / Entry_Price)
```

When volatility doubles, position size automatically halves—keeping portfolio dollar risk constant across calm and turbulent markets.

### 2. Max-Drawdown Portfolio Circuit Breaker
A configurable portfolio kill-switch (default `22%`) monitors mark-to-market peak-to-trough drawdown on every bar. If breached, the engine liquidates open exposure and halts new entries to prevent catastrophic ruin.

### 3. 70/30 Out-of-Sample Walk-Forward Validation
Every simulation divides the dataset chronologically into an **In-Sample (first 70%)** window and an **Unseen Out-of-Sample (final 30%)** window (highlighted directly on the candlestick and equity charts) and computes an automatic generalization verdict (`ROBUST EDGE`, `CONSISTENT`, `REGIME SHIFT`, or `OVERFIT WARNING`).

### 4. 250-Path Bootstrapped Monte Carlo Simulator
Resamples realized trade returns with replacement across 250 synthetic trajectories using a deterministic **Xoshiro256\*\*** PRNG to estimate:
- **Median Final Equity (`P50`)** & **Probability of Profit (%)**
- **90% Confidence Envelope (`P5` Worst-Case Equity to `P95` Upside)**
- **95th-Percentile Tail Max Drawdown (`P95 Max DD`)**

---

## Interactive Terminal Tour

- **Research Lab**: HiDPI Candlestick + Volume Histogram + Strategy Channel/EMA overlays, glowing `▲ Buy` / `▼ Exit` markers, shaded 30% Out-of-Sample split, Equity vs. Buy & Hold curve, Underwater Drawdown + RSI panel, and **CSV / JSON Tear-Sheet Exports**.
- **Walk-Forward & Risk Lab**: Side-by-side In-Sample vs. Out-of-Sample stability diagnostics and the interactive **250-Path Monte Carlo Equity Fan Chart**.
- **Strategy Arena (5-Way)**: Benchmarks all 5 strategies simultaneously on identical data and friction, ranked by Sharpe Ratio alongside unseen OOS Sharpe.
- **Live Paper Bot**: Real-time execution cockpit supporting both **Accelerated Sim Stream (`1x / 4x / 12x`)** and **Coinbase Exchange Live Spot (`BTC-USD`, `ETH-USD`, `SOL-USD`)** with live ratcheting ATR stop-loss lines and emergency **Flatten**.
- **`? How It Works` Guide**: Built-in visual architecture & quant metric glossary modal for instant onboarding.

---

## Quick Start

### 1. Native Rust Server + Web UI (Recommended Locally)
```bash
cargo run -p oxide-server --release
```
Open **http://127.0.0.1:3030** in your browser (override port with `PORT=8080`).

### 2. Headless CLI Quantitative Benchmark
Run an instant 5-strategy comparative tear-sheet straight in your terminal (ideal for SSH research & CI checks):
```bash
cargo run -p oxide-server --release -- --cli --symbol BTC-USD --timeframe 1h --limit 400
```

### 3. Build Static Rust + WebAssembly Bundle (`./dist`)
```bash
./scripts/build-wasm.sh
python3 -m http.server 8080 --directory dist
```

### 4. Run Tests & Strict Lints
```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

---

## Free Cloud Deployment

OxideQuant supports **three 100% free hosting options**:

1. **GitHub Pages (Zero-Cost Static + Rust WASM — Active on This Repo)**
   - Automatically built and deployed on every push to `main` via [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml).
   - Live URL: **https://zhifanl.github.io/oxide-quant/**
2. **Vercel (Free Global Edge CDN + Rust WASM)**
   - Import this repository at [vercel.com/new](https://vercel.com/new). [`vercel.json`](./vercel.json) automatically invokes `./scripts/build-wasm.sh`, serves `./dist`, and sets immutable `application/wasm` headers.
3. **Docker / Render.com (Free Persistent Native Rust Backend)**
   - Deploy [`Dockerfile`](./Dockerfile) anywhere containers run, or connect the repository on [Render.com](https://render.com) using the included [`render.yaml`](./render.yaml) free web-service blueprint:
     ```bash
     docker build -t oxide-quant .
     docker run -p 3030:3030 oxide-quant
     ```

---

## CI/CD & Automation Workflows

| Workflow | Trigger | What It Automates |
| :--- | :--- | :--- |
| [`ci.yml`](./.github/workflows/ci.yml) | Every `push` & `pull_request` | Checks `rustfmt`, enforces zero-warning `clippy -D warnings`, runs unit + quant invariant tests, executes a headless `--cli` benchmark, and verifies the `wasm32` bundle build. |
| [`deploy-pages.yml`](./.github/workflows/deploy-pages.yml) | Push to `main` / manual dispatch | Compiles `oxide-wasm` in `--release` mode to WebAssembly and publishes the live interactive terminal to GitHub Pages. |
| [`release.yml`](./.github/workflows/release.yml) | Git tags matching `v*` | Builds stripped, LTO-optimized native binaries for Linux (`x86_64`) and macOS Apple Silicon (`arm64`) and attaches archives to GitHub Releases. |

---

## Disclaimer

*OxideQuant is an educational quantitative research and paper-trading simulation platform. Historical backtests, walk-forward scores, and Monte Carlo simulations do not guarantee future live trading returns. Nothing in this repository constitutes financial or investment advice.*
