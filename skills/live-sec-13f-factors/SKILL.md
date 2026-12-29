---
name: live-sec-13f-factors
description: Live 10-category SEC EDGAR Form 13F-HR institutional holdings & QoQ diff analysis and 10 pure quantitative factor discipline scoring with zero hardcoded institutions, investors, or stock lists.
---

# Live SEC Form 13F-HR (10 Categories + QoQ Diff) & 10 Quantitative Factor Disciplines Skill

This skill documents OxideQuant's zero-hardcoding institutional intelligence and quantitative factor methodology. Neither the Rust backend (`oxide-core`, `oxide-wasm`, `oxide-server`), Cloudflare Edge (`cloudflare/secEdgar.mjs`), nor the Supabase `live-intel` Edge Function contains hardcoded stock universes, fund tickers, institution CIKs, investor names, or static model picks.

## 1. Live 10-Category SEC EDGAR Form 13F-HR Discovery, QoQ Diff & XML Parsing

- **Live Faceted Filer Discovery (`?action=discover_institutions&category=...&page=...&days=...&q=...`)**:
  - Queries SEC EDGAR full-text and entity search (`efts.sec.gov/LATEST/search-index`) and SEC company submissions (`data.sec.gov/submissions/CIK*.json`) across **10 institutional categories** (*All Live 13F Filers*, *Global Asset Managers*, *Multi-Strategy & Hedge Funds*, *Quantitative & Systematic*, *Pensions & Sovereign Boards*, *Endowments & Foundations*, *Banks & Insurance*, *Wealth & Family Offices*, *Venture & Sector Specialists*, and *13F-HR/A Restatements*) with pagination (`page`) and customizable filing windows (`90D`, `365D`, `3Y`).
- **Live 13F Information Table Aggregation & Quarter-over-Quarter Position Diff (`?action=institution_13f&cik=...&limit=25|40`)**:
  - Fetches the filer's latest and prior `13F-HR` accession directories (`www.sec.gov/Archives/edgar/data/{cik}/{accession}/index.json`), streams bounded `informationTable` XML (`<= 12 MB`), aggregates equity positions by CUSIP/issuer while counting `CALL` and `PUT` option positions separately, computes Herfindahl-Hirschman Index (`HHI`) and Top-5/Top-10 concentration, diffs share counts QoQ (`NEW_BUY`, `ADDED`, `TRIMMED`, `HELD`), resolves issuers against the live 10,127+ SEC listed-company registry (`www.sec.gov/files/company_tickers_exchange.json`) and CNBC symbology, and enriches Top-10/25/40 holdings with live quotes and fundamental ratios (`quote.cnbc.com`).

## 2. Ten Pure Mathematical Factor Disciplines (`oxide_core::investor_hub`)

Every live security and multi-asset portfolio is scored across **10 pure mathematical factor disciplines**:

1. **Quality Moat & Capital Efficiency (`quality_moat`)**: Return on Equity (`ROE >= 15%`), pricing-power margins (`Net >= 15%` or `Gross >= 40%`), balance-sheet discipline (`Debt/Equity <= 80%`), forward multiple discipline (`Fwd P/E <= 25x`), and realized volatility `< 35%`.
2. **Deep Value & Margin of Safety (`deep_value_margin`)**: Earnings yield attractiveness (`Fwd P/E <= 15.5x` or `Trailing P/E <= 16.5x`), balance-sheet fortress (`Debt/Equity <= 70%`), profitable cash generation (`Net >= 8%`, `ROE >= 10%`), shareholder yield (`Div >= 1.5%`), and statistical discount (`Z-Score <= 0.3`).
3. **Growth at a Reasonable Price (`garp_valuation`)**: `PEG <= 1.35`, sustainable forward EPS growth (`10%..45%`), prudent leverage (`Debt/Equity <= 90%`), positive net margin (`>= 8%`), and non-euphoric entry (`RSI < 74`).
4. **Macro Trend & Earnings Acceleration (`macro_trend_acceleration`)**: Implied forward EPS expansion (`>= 12%`), primary trend alignment (`Price > 50D EMA & 120D SMA`), directional momentum (`20D > 0`, `60D > 0`, `ADX >= 20`), net-positive live news catalysts, and proximity within `18%` of 52-week highs.
5. **Rate-of-Change Momentum Inflection (`roc_inflection`)**: High forward earnings acceleration (`>= 18%`) OR statistical mean-reversion inflection (`Z-Score <= -1.0` or active Bollinger squeeze), positive 20D-vs-60D velocity inflection, gross scalability (`>= 45%`), and anti-value-trap filtering.
6. **Operating-Margin Compounding (`scalable_compounder`)**: Superior gross economics (`Gross >= 50%` & `Net >= 15%`), forward earnings expansion (`Fwd EPS > TTM EPS`), high ROE (`>= 18%`), and long-term uptrend support.
7. **Shareholder Yield & Cash-Flow Income (`dividend_fcf_yield`)**: Sustainable dividend yield (`>= 2.0%`), earnings coverage (`Net >= 10%`, `ROE >= 12%`), conservative leverage (`Debt/Equity <= 95%`), low beta (`<= 1.05`), and moderate valuation (`Fwd P/E <= 22x`).
8. **Low-Volatility & Correlation Diversification (`low_vol_diversification`)**: Diversified fund structure or cross-asset covariance reduction, controlled beta (`0.55..1.15`) & annualized volatility (`< 24%`), positive yield distribution, and single-issuer concentration awareness.
9. **Statistical Contrarian Mean-Reversion (`contrarian_reversion`)**: Oversold fractal/oscillator stretch (`Z-Score <= -1.1` or `RSI <= 38` or Ornstein-Uhlenbeck `H < 0.48`), intact fundamental solvency (`Net >= 6%`, `Debt/Equity <= 110%`), and proximity to ATR accumulation support.
10. **Multi-Asset Risk-Parity & Tail Resilience (`risk_parity_all_weather`)**: Contained annualized volatility (`<= 20%`), defensive market beta (`<= 0.95`), fractal regime stability, balanced drawdown resilience, and cross-asset diversification eligibility.
