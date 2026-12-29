---
name: live-sec-13f-factors
description: Live SEC EDGAR Form 13F-HR institutional holdings analysis and pure quantitative factor discipline scoring with zero hardcoded institutions, investors, or stock lists.
---

# Live SEC Form 13F-HR & Quantitative Factor Disciplines Skill

This skill documents OxideQuant's zero-hardcoding institutional intelligence and quantitative factor methodology. Neither the Rust backend (`oxide-core`, `oxide-wasm`, `oxide-server`) nor the Supabase `live-intel` Edge Function contains hardcoded stock universes, fund tickers, investor names, or static model picks.

## 1. Live SEC EDGAR Form 13F-HR Discovery & XML Parsing

- **Live Filer Discovery (`?action=discover_institutions&q=...`)**:
  - Queries SEC EDGAR full-text and entity search (`efts.sec.gov/LATEST/search-index`) and SEC company submissions (`data.sec.gov/submissions/CIK*.json`) for active `13F-HR` / `13F-HR/A` institutional filers.
- **Live 13F Information Table Aggregation (`?action=institution_13f&cik=...`)**:
  - Fetches the filer's latest `13F-HR` accession directory (`www.sec.gov/Archives/edgar/data/{cik}/{accession}/index.json`), downloads the raw `informationTable` XML, aggregates equity positions by CUSIP/issuer (excluding options `putCall` rows), resolves issuers against the live SEC listed-company registry (`www.sec.gov/files/company_tickers_exchange.json`) and live CNBC symbology (`symlookup.cnbc.com`), and enriches holdings with live prices and fundamental ratios (`quote.cnbc.com`) to compute an empirical portfolio factor fingerprint.

## 2. Six Pure Mathematical Factor Disciplines (`oxide_core::investor_hub`)

Every live security and multi-asset portfolio is scored across six pure mathematical factor disciplines:

1. **Quality Moat & Capital Efficiency (`quality_moat`)**: Return on Equity (`ROE >= 15%`), pricing-power margins (`Net >= 15%` or `Gross >= 40%`), balance-sheet discipline (`Debt/Equity <= 80%`), forward multiple discipline (`Fwd P/E <= 25x`), and realized volatility `< 35%`.
2. **Macro Trend & Earnings Acceleration (`macro_trend_acceleration`)**: Implied forward EPS expansion (`>= 12%`), primary trend alignment (`Price > 50D EMA & 120D SMA`), directional momentum (`20D > 0`, `60D > 0`, `ADX >= 20`), net-positive live news catalysts, and proximity within `18%` of 52-week highs.
3. **Growth at a Reasonable Price (`garp_valuation`)**: `PEG <= 1.35`, sustainable forward EPS growth (`10%..45%`), prudent leverage (`Debt/Equity <= 90%`), positive net margin (`>= 8%`), and non-euphoric entry (`RSI < 74`).
4. **Rate-of-Change Momentum Inflection (`roc_inflection`)**: High forward earnings acceleration (`>= 18%`) OR statistical mean-reversion inflection (`Z-Score <= -1.0` or active Bollinger squeeze), positive 20D-vs-60D velocity inflection, gross scalability (`>= 45%`), and anti-value-trap filtering.
5. **Operating-Margin Compounding (`scalable_compounder`)**: Superior gross economics (`Gross >= 50%` & `Net >= 15%`), forward earnings expansion (`Fwd EPS > TTM EPS`), high ROE (`>= 18%`), and long-term uptrend support.
6. **Correlation & Volatility Diversification (`low_vol_diversification`)**: Diversified fund structure or cross-asset covariance reduction, controlled beta (`0.60..1.18`) & annualized volatility (`< 24%`), positive yield distribution, and single-issuer concentration awareness.
