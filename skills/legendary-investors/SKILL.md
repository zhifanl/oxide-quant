---
name: legendary-investors
description: Quantitative and fundamental stock/portfolio evaluation rubrics modeled on legendary investors and mutual fund managers — Warren Buffett, Stanley Druckenmiller, Peter Lynch, Mark Schmehl, Will Danoff, and John Bogle. Use when scoring equities, mutual funds, passive ETFs, or constructing master-inspired model portfolios.
---

# Legendary Investors & Mutual Fund Managers Evaluation Skill

This skill codifies the decision rubrics of six distinct investment masters so both the `oxide-core::investor_hub` Rust engine and AI research workflows evaluate tickers and portfolios consistently on verifiable fundamental, technical, and catalyst metrics.

## 1. Warren Buffett (Economic Moat & Margin of Safety)

- **Core Philosophy**: Buy wonderful businesses with durable competitive moats at fair-to-discounted valuations and hold for multi-year compounding.
- **Quantitative Checklist**:
  1. **Return on Equity (`ROE`)**: `>= 15%` demonstrating high returns on retained capital.
  2. **Pricing-Power Margins**: Net profit margin `>= 15%` or Gross margin `>= 40%`.
  3. **Fortress Balance Sheet**: Debt-to-Equity `< 80%` with ample operating cash generation.
  4. **Valuation Discipline**: Forward P/E `<= 24x` (or earnings yield exceeding Treasury yields with growth headroom).
  5. **Business Predictability**: Annualized price volatility `< 35%`, avoiding binary speculative mania.
- **Signature Universe Picks**: `BRK.B`, `AAPL`, `AXP`, `KO`, `CVX`, `VOO`.

## 2. Stanley Druckenmiller (Macro Inflection, Earnings Acceleration & Trend)

- **Core Philosophy**: Concentrate capital only when forward fundamentals, earnings acceleration, and primary price trend align; cut losses immediately when price invalidates the thesis.
- **Quantitative Checklist**:
  1. **Forward Earnings Acceleration**: Implied forward EPS growth `>= 12%` YoY.
  2. **Primary Trend Alignment**: Price trading above both 50-day EMA and 120-day Macro SMA.
  3. **Relative Strength Conviction**: Positive 20-day and 60-day returns with Wilder ADX `>= 20`.
  4. **Catalyst Confirmation**: Net-positive news and institutional catalyst flow.
  5. **Drawdown Discipline**: Trading within `18%` of 52-week highs (refuses to average down into broken trends).
- **Signature Universe Picks**: `NVDA`, `MSFT`, `LLY`, `AVGO`, `GLD`, `PANW`.

## 3. Peter Lynch (GARP — Growth at a Reasonable Price)

- **Core Philosophy**: Invest in understandable category leaders growing earnings 15%–30% annually whose P/E multiple remains below or near their growth rate (`PEG <= 1.2`).
- **Quantitative Checklist**:
  1. **PEG Discipline**: `PEG Ratio <= 1.35` (`Forward P/E / Forward EPS Growth %`).
  2. **Sustainable Earnings Growth**: Implied EPS growth between `10%` and `45%`.
  3. **Prudent Leverage**: Debt-to-Equity `< 90%`.
  4. **Profitable Operations**: Positive net profit margin (`>= 8%`).
  5. **Non-Euphoric Entry**: Wilder RSI `< 74` (avoids chasing vertical blow-off tops).
- **Signature Universe Picks**: `COST`, `GOOGL`, `AMZN`, `UNH`, `FCNTX`, `HD`.

## 4. Mark Schmehl (Rate-of-Change Inflection — "Good Getting Better & Bad Getting Less Bad")

- **Core Philosophy**: Pioneered at Fidelity Global Innovators and Special Situations—hunt two asymmetric setups: (a) secular innovators with accelerating momentum ("good getting better"), and (b) washed-out cyclicals at the exact moment fundamentals stop deteriorating ("bad getting less bad"); ruthlessly exit stagnant value traps.
- **Quantitative Checklist**:
  1. **Dual Inflection Trigger**: Either high forward earnings acceleration (`>= 18%`) OR deeply oversold statistical inflection (`Z-Score <= -1.0` with stabilizing short-term price turn).
  2. **Rate-of-Change Momentum**: 20-day momentum accelerating above 60-day pace, or active Bollinger Bandwidth volatility squeeze coiling for breakout.
  3. **Operating Scalability**: Gross margin `>= 45%` (for innovators) or forward P/E compression (`Forward P/E < Trailing P/E`).
  4. **Anti-Value-Trap Filter**: Rejects low-multiple stocks in persistent downtrends (`Price < Macro SMA` AND `Forward EPS Growth <= 0%`).
- **Signature Universe Picks**: `FKDNX`, `FSELX`, `NVDA`, `NFLX`, `GE`, `ISRG`.

## 5. Will Danoff (Best-of-Breed Scalable Compounders — Fidelity Contrafund)

- **Core Philosophy**: Back dominant, founder-led or platform-scale market leaders capable of compounding revenue and free cash flow over a decade as earnings drive share prices.
- **Quantitative Checklist**:
  1. **Superior Gross Economics**: Gross margin `>= 50%` and Net margin `>= 15%`.
  2. **Forward Earnings Expansion**: `Forward EPS > Trailing EPS` (`Forward P/E < Trailing P/E`).
  3. **Market Leadership Scale**: Mega/large-cap franchise or top-decile fund (`FCNTX`, `FBGRX`) with ROE `>= 18%`.
  4. **Long-Term Uptrend**: Price above 120-day Macro SMA or positive 60-day relative performance.
- **Signature Universe Picks**: `FCNTX`, `META`, `MSFT`, `BRK.B`, `LLY`.

## 6. John Bogle (Low-Cost Core Indexing & Asset Allocation — Vanguard)

- **Core Philosophy**: Minimize fee drag, turnover, and single-company idiosyncratic risk by anchoring portfolios in broad, ultra-low-cost index ETFs and mutual funds balanced with investment-grade bonds.
- **Quantitative Checklist**:
  1. **Broad Diversification**: Strongly favors Passive Index ETFs (`VOO`, `VTI`, `SPY`, `QQQM`) and low-cost Mutual Funds (`FXAIX`, `VFIAX`, `VTSAX`).
  2. **Low Volatility & Beta Control**: Beta between `0.65` and `1.15` and annualized volatility `< 24%`.
  3. **Income & Dividend Yield**: Positive dividend distribution (`Yield > 0.5%`).
  4. **Single-Stock Concentration Warning**: Flags individual volatile equities as satellite-only holdings (`<= 5%–10%` of total wealth).
- **Signature Universe Picks**: `VOO`, `FXAIX`, `VXUS`, `BND`, `SCHD`.
