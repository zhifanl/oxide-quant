# OxideQuant v1.0 🦀📈

**Institutional-grade, event-driven Rust + WebAssembly quantitative trading engine, multi-sector market terminal, and automated validation suite.**

[![Rust Quant CI](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/ci.yml)
[![Deploy WASM Terminal](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/zhifanl/oxide-quant/actions/workflows/deploy-pages.yml)
[![Live Demo](https://img.shields.io/badge/Live_Terminal-Rust_%2B_WebAssembly-10b981?style=flat&logo=webassembly)](https://zhifanl.github.io/oxide-quant/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> ### 🚀 **[Launch the Live Multi-Sector Rust + WebAssembly Terminal →](https://zhifanl.github.io/oxide-quant/)**
> *Executes the compiled `oxide-core` Rust quantitative engine directly in your browser via WebAssembly — streaming real split- and dividend-adjusted equities, sector ETFs, and 24/7 digital assets across **IT, Tech/Semiconductors, Healthcare, Consumer, Broad Indices, and Crypto** with **$0/month** infrastructure maintenance.*

---

## Key Capabilities

1. **Real-World Execution Microstructure (`T+1` Next-Bar Open)**
   - **Zero Look-Ahead Causality**: Signals evaluated at `Bar[T].close` never fill retroactively at `Bar[T].close`; they enter a `PendingOrder` queue and fill strictly at `Bar[T + 1].open`.
   - **3-Part Transaction Cost Model**: Deducts explicit broker/exchange commission (`bps`), bid-ask half-spread crossing (`bps`), and **Square-Root Volume Market Impact** (`coeff * (ATR / Price) * sqrt(OrderQty / BarVolume)`).
   - **Honest Overnight Gap & Pessimistic Intrabar Stops**: If an asset gaps below an ATR stop-loss at the open, the exit fills at the adverse gapped open minus slippage (never magically at the higher stop price).

2. **Zero-Pipeline Multi-Sector Real Market Data**
   - **No ETL, Airflow, or Database Required**: Pulls ready-to-serve historical and intraday OHLCV data directly from CORS-enabled public market CDNs in both Native Server and Browser WASM modes:
     - **Broad & Sector ETFs**: `SPY`, `QQQ`, `XLK` (IT), `XLV` (Healthcare), `XLY` (Consumer)
     - **Information Technology**: `MSFT`, `IBM`, `CRM`
     - **Tech & Semiconductors**: `NVDA`, `AAPL`, `AVGO`
     - **Healthcare & Biotech**: `LLY`, `UNH`, `JNJ`
     - **Consumer & Retail**: `AMZN`, `COST`, `WMT`, `MCD`
     - **24/7 Crypto Spot**: `BTC-USD`, `ETH-USD`, `SOL-USD` (via Binance Vision Global Market Data CDN + Coinbase Exchange)
   - **Any Custom Ticker + CSV Import + Twelve Data BYOK**: Type any US stock/ETF ticker (`TSLA`, `GOOGL`, `PFE`, `XLE`), upload any `Date,Open,High,Low,Close,Volume` CSV, or plug in a free Twelve Data API key in browser storage.
   - **Verified Bundled Real Snapshots (`web/data/real_snapshots.json`)**: Pre-bundled adjusted daily histories for all 21 multi-sector assets guarantee instant offline reliability without ever substituting fake random numbers for real tickers.

3. **Institutional Tear-Sheet & Visualizations**
   - **TradingView Lightweight Charts™ v5 Synchronized Multi-Pane Layout**:
     - Master Chart: Candlesticks + Fast/Slow EMAs + Bollinger/Donchian Channels + `T+1` Buy/Exit markers (Pane 1), Volume Histogram (Pane 2), and Wilder's RSI (Pane 3).
     - Performance Chart: Cumulative Strategy Equity vs. Buy & Hold with **Linear / Log Scale** toggle (Pane 1), Underwater Drawdown % (Pane 2), and Rolling 50-Bar Excess Sharpe (Pane 3) — time-axis locked to the candlestick chart.
   - **QuantStats Monthly Returns Heatmap (`Year × Jan..Dec + YTD`)** with a **Colorblind-Safe Blue/Orange** diverging palette toggle and right-aligned `tabular-nums` typography.
   - **Bailey & López de Prado Deflated Sharpe Ratio (`DSR %`)**, Excess Sharpe (net of Risk-Free Rate `Rf`), `√252` (Equities) vs. `√365.25` (Crypto) annualization, Beta, Information Ratio, Ulcer Index, and **95% Historical VaR & CVaR (Expected Shortfall)**.
   - **3×3 Parameter Sensitivity Plateau Surface**, **70/30 Unseen Out-of-Sample Walk-Forward**, and **250-Path Bootstrapped Monte Carlo Fan**.

4. **Automated 8-Point Industry Validation Audit (`validation.rs`)**
   - Runs both in `cargo test` (including integration tests on real `SPY` daily history in [`fixtures/spy_daily_real.csv`](./fixtures/spy_daily_real.csv)) and live inside the UI's **Validation Audit** tab:
     1. *Point-in-Time Causality* (`0.00` drift on `[0..T]` when mutating future bars `[T+1..N]`)
     2. *Strict `T+1` Next-Bar Open Execution* (`entry_time > signal_time` on 100% of fills)
     3. *Double-Entry Portfolio Capital Conservation* (`Cash + Position == Initial + Realized Net PnL`)
     4. *Transaction Cost & Market Impact Monotonicity*
     5. *Overnight Gap-Through-Stop Execution Realism*
     6. *Zero-Volatility Indicator Exactness* (`SMA == EMA == P`, `ATR == 0`)
     7. *Asset-Class Annualization Convention* (`252` US Equity days vs. `365.25` 24/7 Crypto days)
     8. *López de Prado Deflated Sharpe Multiple-Testing Haircut* (`DSR < PSR` across $K = 5$ trials)

---

## System Architecture

```mermaid
flowchart LR
    subgraph Data["1. Zero-Pipeline Market Data"]
        EQ["Split/Dividend-Adjusted Equities CDN\n(IT, Tech, Healthcare, Consumer, ETFs)"]
        CR["Binance Vision CDN & Coinbase\n(24/7 Crypto Spot)"]
        SNAP["Bundled Real Snapshots & CSV Import\n(Offline Verified Fallback)"]
    end

    subgraph Core["2. oxide-core (Deterministic Rust Kernel)"]
        IND["Point-in-Time Feature Engine\nEMA, Wilder RSI/ATR/ADX,\nMACD, BB Squeeze, Lagged Donchian"]
        STRAT["5 Alpha Strategies\nRegime Ensemble, Dual EMA,\nBB+RSI, Donchian, MACD Squeeze"]
        EXEC["T+1 Open Execution & Risk\nATR Risk Parity, Spread + √Vol Impact,\nGap-Stop & Max-DD Circuit Breaker"]
        VAL["Tear-Sheet & 8-Point Audit\nDSR, VaR/CVaR, 70/30 OOS,\n3x3 Sensitivity, 250x Monte Carlo"]
    end

    subgraph Runtime["3. Dual Targets"]
        SRV["oxide-server\nTokio + Axum & --cli"]
        WASM["oxide-wasm\nBrowser WebAssembly"]
    end

    subgraph UI["4. Tear-Sheet Terminal (web/)"]
        TV["TradingView Multi-Pane Charts\n(Locked Time Axis & Log Scale)"]
        HM["Monthly Returns & 3x3 Plateau\n(Colorblind-Safe Diverging Palette)"]
        AUD["Live 8/8 Validation Audit\n& Forward Paper Broker"]
    end

    EQ --> IND
    CR --> IND
    SNAP --> IND
    IND --> STRAT --> EXEC --> VAL
    VAL --> SRV --> UI
    VAL --> WASM --> UI
    UI --- TV
    UI --- HM
    UI --- AUD
```

---

## Quick Start

### 1. Native Rust Server + Tear-Sheet UI
```bash
cargo run -p oxide-server --release
```
Open **http://127.0.0.1:3030**.

### 2. Headless CLI Multi-Sector Benchmark & 8-Point Audit
```bash
cargo run -p oxide-server --release -- --cli --symbol SPY --timeframe 1d --limit 400
cargo run -p oxide-server --release -- --cli --symbol NVDA --timeframe 1d --limit 400
cargo run -p oxide-server --release -- --cli --symbol UNH --timeframe 1d --limit 400
```

### 3. Build Static Rust + WebAssembly Bundle (`./dist`)
```bash
./scripts/build-wasm.sh
python3 -m http.server 8080 --directory dist
```

### 4. Run Full Validation & Test Suite
```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

---

## Open-Source Licenses & Attribution

- **OxideQuant** is licensed under the [MIT License](./LICENSE).
- Financial time-series charts use **Lightweight Charts™ by TradingView** (v5.4.0), licensed under the [Apache License, Version 2.0](./web/vendor/LIGHTWEIGHT-CHARTS-LICENSE) (`Copyright © TradingView, Inc.`, https://www.tradingview.com/).

*Disclaimer: OxideQuant is a quantitative research, validation, and paper-trading platform for educational and engineering use. Nothing herein constitutes investment advice.*
