# OxideQuant — Event-Driven Rust Quantitative Trading Engine & Terminal

**OxideQuant** is a pure-Rust quantitative research, backtesting, and real-time paper-trading platform inspired by institutional Rust trading architectures (`barter-rs` and `NautilusTrader`). It features **research-to-live execution parity**: the exact same `Strategy` and `Indicator` pipeline drives both historical backtesting and the asynchronous Tokio live paper-trading engine.

---

## Key Features

- **4 Proven, Low-Overfitting Quantitative Strategies**
  1. **Adaptive Regime Ensemble (Recommended)**: Combines negatively correlated Trend-Following and Mean-Reversion engines by classifying live market structure via Wilder's **ADX** and a **Macro Regime SMA**.
  2. **Dual EMA + Macro Regime Filter**: Captures sustained directional trends while avoiding bear-market whipsaws, protected by a ratcheting ATR trailing stop.
  3. **Bollinger + RSI Statistical Mean Reversion**: Buys multi-sigma oversold panics (`Z-Score <= -1.75`, `RSI <= 32`) in structurally intact markets and exits rapidly at the Bollinger midline or time-stop.
  4. **Donchian Channel ATR Breakout (Turtle System)**: Lag-safe N-bar price channel breakout confirmed by healthy RSI momentum (`50 < RSI < 78`) with zero look-ahead bias.
- **Institutional Risk & Execution Modeling**
  - **Turtle / Volatility-Targeted ATR Position Sizing**: Automatically scales position notional inversely with market volatility (`risk_dollars / (ATR * stop_mult)`).
  - **Realistic Friction**: Deducts configurable exchange fees (bps) and execution slippage (bps) on every fill.
  - **Full Quant Tear Sheet**: Sharpe Ratio, Sortino Ratio, Calmar Ratio, CAGR, Alpha vs. Buy & Hold, Max Drawdown %, Win Rate, Profit Factor, and Expectancy ($/trade).
- **Multi-Source Market Feeds (Live + Offline Ready)**
  - **Coinbase Exchange Public REST Feed**: Live historical OHLCV candles and real-time spot ticker for `BTC-USD`, `ETH-USD`, and `SOL-USD` (no API key required).
  - **Markov Multi-Regime Synthetic Simulator**: Generates realistic bull trends, mean-reverting ranges, and volatility pullbacks (`QUANT-MULTI`, `QUANT-TREND`, `QUANT-RANGE`) for deterministic stress-testing.
- **Interactive Web Trading Terminal**
  - **Backtest & Research Lab**: HiDPI interactive Candlestick + Overlay chart with hover crosshair HUD, Equity vs. Buy-and-Hold curve, Underwater Drawdown + RSI chart, and full Execution Audit Blotter.
  - **Strategy Arena**: One-click 4-strategy head-to-head benchmark and Sharpe leaderboard.
  - **Live Paper Trading Bot**: Real-time async execution cockpit with `Start`, `Pause`, `Step +1 Bar`, `1x / 4x / 12x` speed, live ratcheting ATR stop line, and emergency `Flatten`.

---

## Quick Start

```bash
cargo test
cargo run --release
```

Then open **http://127.0.0.1:3030** in your browser (override the port anytime via `PORT=8080 cargo run`).

---

## Project Architecture

```text
oxide-quant/
├── Cargo.toml
├── src/
│   ├── main.rs          # Axum HTTP API & embedded self-contained UI server
│   ├── domain.rs        # Strongly-typed candles, signals, positions & tear-sheet metrics
│   ├── indicators.rs    # Pure-Rust SMA, EMA, Wilder's RSI, ATR, ADX, Bollinger & Donchian
│   ├── strategies.rs    # 4 systematic quant strategies sharing a unified evaluation interface
│   ├── backtest.rs      # Event-driven simulator, ATR risk parity sizing & Sharpe/Sortino math
│   ├── market_data.rs   # Coinbase Exchange live public adapter + Markov multi-regime generator
│   └── live_bot.rs      # Async Tokio background paper-trading worker & real-time telemetry
└── static/
    ├── index.html       # Three-mode quantitative trading terminal layout
    ├── styles.css       # Dark obsidian fintech design system with tabular typography
    └── app.js           # Zero-dependency HiDPI HTML5 Canvas financial charting & controller
```
