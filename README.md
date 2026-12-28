# OxideQuant v2.0

<p align="left">
  <img src="./web/assets/logo-128.png" alt="OxideQuant Brand Logo" width="76" height="76" />
</p>

**Institutional-grade Rust + WebAssembly quantitative trading, multi-asset portfolio construction, walk-forward optimization, and live paper-execution terminal.**

[![Rust Quant CI](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml)
[![Deploy WASM Terminal](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml)
[![Live Demo](https://img.shields.io/badge/Live_Terminal-Rust_%2B_WebAssembly-2563eb?style=flat&logo=webassembly)](https://zhifanl.github.io/oxide-quant/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> ### **[Launch the Live Rust + WebAssembly Quantitative Terminal](https://zhifanl.github.io/oxide-quant/)**
> *Executes the compiled `oxide-core` Rust quantitative engine directly in your browser via WebAssembly across **220+ curated securities** — covering **all 100 Nasdaq-100 companies**, **60+ S&P 500 sector leaders**, **Mutual Funds** (Fidelity, Franklin Templeton, Invesco, Vanguard), **Passive ETFs**, and **24/7 Digital Assets** with zero server maintenance.*

---

## Core Capabilities

1. **220-Security Zero-Pipeline Market Universe**
   - **All 100 Nasdaq-100 Constituents**: Full coverage across semiconductors, enterprise cloud, cybersecurity, biotechnology, consumer platforms, and industrials (`NVDA`, `MSFT`, `AAPL`, `AVGO`, `COST`, `NFLX`, `LIN`, `ISRG`, `PANW`, `KLAC`, and all remaining constituents).
   - **60+ S&P 500 Sector Leaders**: Financials & capital markets (`BRK.B`, `JPM`, `V`, `GS`, `BLK`), healthcare & biopharma (`LLY`, `UNH`, `JNJ`, `ABBV`, `TMO`), industrials, defense & energy (`GE`, `CAT`, `RTX`, `XOM`, `CVX`), and consumer leaders (`WMT`, `PG`, `HD`, `KO`, `MCD`).
   - **Mutual Funds (Split & Dividend-Adjusted Daily NAV)**:
     - **Fidelity**: `FXAIX`, `FCNTX`, `FBGRX`, `FSPTX`, `FSELX`, `FSCSX`, `FSPHX`, `FBALX`
     - **Franklin Templeton**: `FKDNX` (DynaTech), `FKIQX` (Growth), `FKGRX`, `FRDPX` (Rising Dividends)
     - **Invesco**: `OPPAX` (Global), `ACSTX` (Comstock), `ACEIX` (Equity & Income)
     - **Vanguard & JPMorgan**: `VFIAX`, `VTSAX`, `VWENX`, `VGHCX`, `JEPI`
   - **33 Passive Index, Factor, Sector & Macro ETFs**: Vanguard (`VOO`, `VTI`, `VGT`, `VUG`, `VTV`, `VXUS`, `BND`), Invesco (`QQQ`, `QQQM`, `RSP`, `SPHQ`), iShares (`IVV`, `IWM`, `SOXX`, `IGV`, `AGG`, `IEF`, `TLT`), State Street SPDR (`SPY`, `DIA`, `XLK`, `XLV`, `XLF`, `XLY`, `XLP`, `XLI`, `XLE`, `XLU`, `XLRE`, `GLD`), and Schwab (`SCHD`, `SCHG`).
   - **24/7 Digital Assets + Custom Tickers & CSV Import**: Live spot series via Binance Vision CDN & Coinbase (`BTC-USD`, `ETH-USD`, `SOL-USD`, `BNB-USD`, `XRP-USD`, `ADA-USD`, `AVAX-USD`, `LINK-USD`), direct lookup for any unlisted ticker, custom OHLCV CSV import, and verified offline historical snapshots.

2. **Interactive Multi-Pane Charting & Visibility Architecture**
   - **Natural Gesture & Precision Chart Zoom**: Click-and-drag across any region of the chart to **rubber-band select and zoom directly into a candle window** (`Drag: Zoom` / `Drag: Pan`), hover your cursor at any date and scroll/trackpad-zoom anchored on that bar, pinch with **two fingers on mobile/tablet**, double-click (or click the floating `Reset Zoom` pill) to snap back, or select horizon presets (`1M`, `3M`, `6M`, `YTD`, `1Y`, `ALL`) and exact calendar windows (`From` -> `To`).
   - **Full Bar & Technical Telemetry Inspector**: Real-time top-of-chart readout displaying `Date`, `Open`, `High`, `Low`, `Close`, `Change %`, `High-Low Range %`, `Volume`, `Fast/Slow EMA`, `RSI`, `MACD Histogram`, `ADX`, and `ATR`—plus click-to-zoom from any trade row in the Execution Blotter.
   - **Configurable Overlays, Sub-Panes & Workspace Panels**:
     - Toggle price overlays independently (`Fast EMA`, `Slow EMA`, `Macro Regime SMA`, `Bollinger Bands`, `Donchian Channels`, `T+1 Trade Markers`, `70/30 OOS Split`).
     - Dynamically add or remove synchronized lower technical panes (`Volume`, `Wilder RSI`, `MACD 12/26/9`, `Wilder ADX & ATR`).
     - Show or hide workspace tear-sheet panels (`Vital Performance Metrics`, `Master Price Chart`, `Equity/Drawdown/Rolling Sharpe`, `Monthly Returns Heatmap`, `Execution Blotter`) with persistent preferences and **Dark / Light** tonal themes.

3. **Multi-Asset Portfolio & Risk-Parity Basket Engine (`portfolio.rs`)**
   - Aligns 2–8 securities across stocks, mutual funds, passive ETFs, bonds, gold, and digital assets by UTC calendar session.
   - Supports **Inverse-Volatility Risk Parity**, **Equal-Weight Rebalanced (`1/N`)**, **Momentum-Tilted Risk Parity**, and **Active Strategy Sleeve Overlay**.
   - Computes portfolio Sharpe/Sortino/Calmar, **Diversification Benefit %** (volatility reduction vs. weighted standalone volatility), constituent return attribution, and an `N x N` **Cross-Asset Pearson Correlation Matrix**.

4. **54-Point Walk-Forward Parameter Optimizer (`optimizer.rs`) & Microstructure Realism**
   - **Zero-Snooping Grid Search**: Evaluates 54 hyperparameter combinations strictly on the first **70% In-Sample** training window (`Max Sharpe`, `Max Calmar`, or `Max Sortino`), then validates top candidates on the **unseen 30% Out-of-Sample** window with 1-click parameter application.
   - **Strict `T+1` Next-Bar Open Execution**: Signals generated at `Bar[T].close` queue for execution at `Bar[T + 1].open` with explicit commission, bid-ask half-spread, square-root volume impact, Treasury cash sweep on uninvested cash, and honest overnight gap-through-stop fills.
   - **Automated 8-Check Invariant Suite (`validation.rs`)**: Verifies point-in-time causality, `T+1` fill timing, double-entry ledger conservation, transaction-cost monotonicity, gap-through-stop realism, zero-volatility exactness, `252` vs `365.25` annualization, and Bailey & Lopez de Prado's **Deflated Sharpe Ratio (`DSR %`)**.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Data["1. Zero-Pipeline Market Feeds (220+ Securities)"]
        EQ["Split/Dividend-Adjusted Equities & Funds\n(Nasdaq-100, S&P 500, Mutual Funds, ETFs)"]
        CR["Binance Vision CDN & Coinbase\n(24/7 Digital Assets)"]
        SNAP["Bundled Verified Snapshots & CSV\n(Offline Resilience)"]
    end

    subgraph Core["2. oxide-core (Deterministic Rust Kernel)"]
        IND["Causal Feature Engine\nWilder RSI/ATR/ADX, EMA,\nMACD, BB Squeeze, Donchian"]
        EXEC["T+1 Open Execution & 5 Models\nATR Risk Parity, Spread + SqrtVol,\nTreasury Sweep, Gap-Stop"]
        OPT["54-Grid Walk-Forward Optimizer\n(70% Train -> 30% Unseen OOS)"]
        PORT["Multi-Asset Portfolio Engine\nRisk Parity, Attribution,\nN x N Correlation Matrix"]
    end

    subgraph Runtime["3. Dual Targets"]
        SRV["oxide-server\nTokio + Axum & --cli"]
        WASM["oxide-wasm\nBrowser WebAssembly"]
    end

    subgraph UI["4. Bespoke Web Terminal (web/)"]
        CMD["220-Security Command Palette\n& Pinned Watchlist Strip"]
        TV["Multi-Pane TradingView Charts\nZoom, Date Range & Layer Toggles"]
        AUD["Tear-Sheet, Portfolio Matrix,\nPaper Broker & 8/8 Audit"]
    end

    EQ --> IND
    CR --> IND
    SNAP --> IND
    IND --> EXEC
    EXEC --> OPT
    EXEC --> PORT
    OPT --> SRV --> UI
    PORT --> WASM --> UI
    UI --- CMD
    UI --- TV
    UI --- AUD
```

---

## Quick Start

### 1. Native Rust Server + Web Terminal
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

*Disclaimer: OxideQuant is a quantitative research, portfolio analysis, and paper-trading platform for educational and engineering purposes. Nothing herein constitutes investment advice.*
