# Pre-Market Morning Brief: Empirical Research & Product Architecture (#22)

> Research completed before implementation to separate measured market base rates from retail folk wisdom, validate every candidate section, and document live data gaps honestly.

---

## 1. What Retail Investors Actually Check Pre-Market (Signal vs. Filler)

Across major U.S. broker morning notes, Seeking Alpha's *Wall Street Breakfast*, CNBC pre-market coverage, and Chinese-language US-equity morning briefs on Xiaohongshu (小红书) and X, retail pre-market consumption splits sharply between **actionable state** and **narrative filler**:

| Element | Retail Behavior | Survives or Cut? | Rationale |
|---|---|---|---|
| **Index futures / benchmark tape + VIX** (SPX/SPY, NDX/QQQ, RUT/IWM, VIX, Gold, Oil, 10Y) | Checked first (under 10 seconds) to orient risk-on vs. risk-off | **Survives** | Anchors the day's regime, especially when paired with historical VIX-regime base rates rather than forecasts. |
| **Pre-market movers with volume context** | High engagement, but retail often gets trapped chasing thin-book 500-share prints | **Survives (with volume quality flag)** | Needs explicit liquidity classification (real-money institutional flow vs. thin-book noise) so readers do not confuse illiquid prints with price discovery. |
| **Personal holdings events today** (earnings, ex-dividend, option expiries, ITM assignment risk) | Highest retention driver once a user connects a portfolio | **Survives (member-only layer)** | Directly answers "does anything happen to *my* positions today?" — impossible to get from generic news feeds. |
| **Market temperature / breadth regime** | Useful as a single-glance sentiment + volatility gauge | **Survives (transparent proxy)** | Summarizes VIX, sector breadth, and 10Y–2Y curve slope without forcing the user to scan 30 ETFs. |
| **Today's scheduled catalysts** (macro prints, Fed speakers, earnings calendar) | High utility when grounded in verified dates | **Survives (watchlist earnings/ex-div + honest gap notice)** | Real watchlist earnings/ex-dividend dates render immediately; unlinked macro/Fed calendar feeds are disclosed honestly rather than fabricated. |
| **Multi-paragraph analyst opinion / "why futures are up 0.2%"** | Skimmed or ignored; often post-hoc rationalization | **Cut** | Adds scroll length without statistical edge and risks drifting toward narrative prophecy. |
| **Generic stock-picker "buy/sell/fade today" calls** | Clickbait-heavy on X/Xiaohongshu | **Cut** | Violates statistics-not-prophecy and licensed-advisor compliance rules. |

**Key Format Reference**: Seeking Alpha's [*Wall Street Breakfast*](https://seekingalpha.com/author/wall-street-breakfast) ([Week Ahead format](https://seekingalpha.com/article/4980457-wall-street-week-ahead)) succeeds as a daily habit because it fits on a single scannable page delivered before 8:00 AM ET (~5:00 AM PT), leading with tape context, top catalysts, and concise bulleted facts rather than long essays.

---

## 2. Overnight Futures vs. Regular Session: Empirical Base Rates (Folk Wisdom vs. Measured Data)

Retail trading lore frequently repeats *"gaps always fill"* or *"fade the overnight move."* Empirical studies of U.S. equities show the opposite on average, with an important regime flip at extreme volatility:

1. **Gap-Fill Myth vs. Measured Continuation (SPY, 1994–2025, `n = 8,054` trading days)**
   - **Source**: [StockAlarm Research — Overnight vs. Intraday Stock Returns](https://pro.stockalarm.io/blog/overnight-vs-intraday-stock-returns) (Dec 9, 2026; FMP dividend-adjusted SPY dataset, `n = 8,054` sessions, 1994–2025).
   - **Large-gap frequency**: Gaps of `>= 1.0%` occurred `n = 713` times (~9% of sessions: `347` up, `366` down). Gaps of `>= 2.0%` occurred `n = 145` times (~4–5 per year). Gap frequency rose from ~18/yr in the 2010s to ~32/yr in 2020–2025.
   - **Direction hold rate into close**:
     - After a `>= 1%` gap **up** (`n = 347`, 1994–2025): SPY still closed **above prior close 88%** of the time.
     - After a `>= 1%` gap **down** (`n = 366`, 1994–2025): SPY still closed **below prior close 84%** of the time.
   - **Overnight return share**: Across 1994–2025, ~$10,000 held only overnight compounded to ~$194,000 vs. ~$13,300 held only during regular hours (~0.9%/yr). Overnight returns were positive in 27 of 32 years and outperformed regular hours in 22 of 32 years; ~39% of SPY's total absolute price movement occurred outside regular hours.

2. **VIX Regime Conditioning (SPY, 1993–2026, `n = 8,530` trading days)**
   - **Source**: [Quantum Price Action Futures Research — S&P 500 Intraday vs. Overnight Returns by VIX Regime](https://quantumpaf.com/sp-500-intraday-overnight-returns-vix/) (Dec 26, 2026; `n = 8,530` SPY sessions, 1993–2026).
   - **Normal / Elevated VIX (`15–30`)**: Average overnight log return exceeded intraday return (e.g., VIX `20–30`: overnight mean `+6.05 bps` vs. intraday mean `-2.48 bps`).
   - **Stress Regime (`VIX >= 30`)**: The ordering **reversed across all three chronological subperiods** (95% calendar-year block bootstrap interval for overnight minus intraday: `-25.18` to `-2.37 bps`). Downside tail risk remained severe in both sessions (~19.83% of overnight and ~25.78% of intraday sessions lost `>= 1%`).
   - **Decay caveat**: The same analysis cites a July 2026 NY Fed follow-up noting that narrow-window overnight patterns weakened during 2021–2025 — reinforcing why OxideQuant presents base rates as historical context, never trading predictions.

3. **Overnight Persistence & Clientele Effects (Academic Evidence)**
   - **Source**: Lou, Polk & Skouras, [*A Tug of War: Overnight Versus Intraday Expected Returns*](https://ifr.hkust.edu.hk/uploads/upload/files/20250212/445bce5ab83ffca69c4fe4b56c8055e1.pdf) (Journal of Financial Economics).
   - Documents strong overnight return continuation paired with cross-period intraday reversal driven by investor clientele heterogeneity (retail/individual activity concentrated near the open vs. institutional execution intraday).
   - Virtually all price momentum (MOM CAPM alpha `+0.98%/mo`, `t = 3.84`) and earnings momentum (SUE `+0.56%/mo`, `t = 3.20`) accrued overnight, while intraday MOM alpha was `-0.02%` (`t = -0.06`).

---

## 3. Pre-Market Movers: Real-Money Flow vs. Thin-Book Noise

Pre-market percentage moves are notoriously misleading without liquidity context:

- **Informed Price Discovery Window**: Barclay & Hendershott, [*Price Discovery and Trading After Hours*](https://faculty.haas.berkeley.edu/hender/after_hours_price_discovery.pdf) (UC Berkeley Haas / *Review of Financial Studies*, 250 highest-volume Nasdaq stocks across `n = 212` trading days), found that pre-open (8:00–9:30 AM ET) has the highest share of informed trades (**65%** on information-event days vs. 52% post-close and 32% regular hours). Volume roughly **triples every 30 minutes** from 8:00 to 9:30 AM ET, with 9:00–9:30 AM accounting for ~5% of first-half-hour regular volume, and mean/median trade sizes at 8:00 AM are ~2x daytime sizes. Conversely, stocks with `< 20` extended-hours trades per day produce noisy, non-informative quotes.
- **Overnight Market Share Reality**: [Coalition Greenwich (Dec 8, 2026)](https://www.greenwich.com/market-structure-technology/buy-side-shouldnt-sleep-overnight-trading) reports that while overnight share volume surged 359% to 144.6M shares, it still accounts for only **0.8%** of total U.S. equity dollar volume, heavily concentrated in major ETFs and event-driven or low-priced names.

### OxideQuant Volume Quality Classification Rules
Because extended-hours feeds in OxideQuant report session/extended volume (`volume`) and price (`last` / `extended_last`), each pre-market mover is tagged transparently:
- **Real Money (`real_money`)**: `volume >= 500,000` shares OR estimated dollar volume (`volume * price`) `>= $25M`.
- **Moderate (`moderate`)**: `volume >= 100,000` shares OR dollar volume `>= $5M`.
- **Thin Book / Noise (`thin_noise`)**: `volume > 0` below those thresholds (warns reader that prints may not reflect institutional consensus).
- **Volume Unreported (`unreported`)**: feed omitted volume (`volume == null || volume <= 0`), explicitly disclosed rather than guessed.

---

## 4. Delivery Timing, Format & Habit Loop

- **6:00 AM PT (9:00 AM ET, 30 min pre-open) vs. Evening-Before**:
  - **6:00 AM PT / 9:00 AM ET** is optimal for the live brief because 8:30 AM ET U.S. macro releases (CPI, NFP, PPI, retail sales) and pre-market earnings have already printed, and pre-open volume enters its peak informed window (9:00–9:30 AM ET, Barclay & Hendershott).
  - **Evening-Before ("Preview Tomorrow")**: Valuable for the product owner and planners who want to review tomorrow's earnings, ex-dividend dates, and option expiry countdowns the night before (and draft Xiaohongshu / X posts ahead of time). OxideQuant supports a built-in **Today / Preview Tomorrow** toggle shifting the reference trading date to the next U.S. weekday trading session (Friday -> Monday).
- **One-Screen Core Card + Expandable Deep Dive**:
  - Mobile users abandon multi-screen pre-market walls of text before the opening bell. The core Morning Brief card fits on one phone screen (Benchmarks + VIX/Gap Base-Rate Strip + Market Temp Proxy + Top Movers with Volume Quality + Member Holdings Watch / Guest Teaser), with an expandable drawer for full sector leaders/laggards, calendar details, and data-gap disclosures.
- **Public Lead-Gen vs. Member-Only Layer**:
  - **Public layer** (copyable clean EN/zh brief for Xiaohongshu / X): Macro tape, VIX/gap historical base rates (with `n` and `period`), Market Temperature proxy, top liquid movers, and watchlist calendar.
  - **Member-only layer** (gated via `hasActiveTerminalAccess`): Personal portfolio holdings with earnings or ex-dividend today/next 7d, urgent option expiries (`<= 7 DTE`), and ITM short-option assignment watch. Never leaked into the public share text.

---

## 5. Data Source Audit & Honest Data-Gap Disclosure

Every number displayed in the Morning Brief traces directly to live OxideQuant state:

| Section | Live OxideQuant Data Source | Honest Data Gaps (Disclosed in UI) |
|---|---|---|
| **Benchmarks & VIX** | `state.marketPulse.benchmarks` (SPX/SPY, NDX/QQQ, RUT/IWM, VIX, Gold, Oil, BTC) | Overnight futures (`ES`/`NQ`) use index/ETF benchmark tape when continuous CME futures ticks are unavailable. |
| **Base Rates** | Static peer-reviewed / empirical tables (`GAP_BASE_RATES`, `VIX_REGIME_BASE_RATES`) | Explicitly labeled with `n`, `period` (`1994–2025` / `1993–2026`), and source; historical statistics only, never predictions. |
| **Pre-Market Movers** | `state.watchlistQuotes` (`extended_change_pct` when in pre/post session, falling back to `change_pct`) + `extended_volume` / `volume` | Tracks the curated 95-ticker `GENERAL_MARKET_BASKET` (never user portfolio/trades); flags `unreported` volume honestly when feed omits it. |
| **Market Temperature** | Proxy computed from live `VIX`, sector breadth (% of tracked sector ETFs positive), and `spread_10y_2y_bps` | Clearly labeled as a **Live Proxy** until full composite Market Temperature (#21) feeds (Put/Call ratio, HY credit OAS, NAAIM) are connected. |
| **Today / Tomorrow Calendar** | `GENERAL_MARKET_BASKET` `next_earnings_date` and `div_ex_date` | Live U.S. macro economic release calendar (CPI/NFP/FOMC) and Fed speaker schedule are not yet connected via API and are explicitly noted as pending. |

---

## 6. Expanded `GENERAL_MARKET_BASKET` Research & Methodology (95 Tickers)

To keep Pre-Market Movers strictly decoupled from personal holdings while covering both **index-moving mega-caps** and **high-beta institutional flow**, the general basket was expanded to **95 high-liquidity U.S. tickers** (fetched in four parallel `<= 25`-symbol batches to respect edge quote caps).

### Inclusion Criteria & Anti-Noise Guardrails
1. **Core Benchmarks (`BASKET_BENCHMARKS`, 5 symbols)**: `SPY` (S&P 500), `QQQ` (Nasdaq 100), `IWM` (Russell 2000), `DIA` (Dow 30), and `SMH` (Semiconductors).
2. **Top-Cap Leaders (`TOP_CAP_LEADERS`, 43 symbols)**: Selected from the largest S&P 500 index weights ([Slickcharts S&P 500](https://www.slickcharts.com/sp500), Dec 2026) and highest daily U.S. dollar volume ([TradingView Most Active](https://www.tradingview.com/markets/stocks-usa/market-movers-active/)), diversified across Tech, Semiconductors, Financials, Healthcare/Medtech/Biopharma, Consumer, Energy, and Industrials:
   - `AAPL`, `MSFT`, `NVDA`, `AMZN`, `GOOGL`, `META`, `AVGO`, `TSM`, `BRK.B`, `LLY`, `WMT`, `JPM`, `BAC`, `V`, `MA`, `XOM`, `CVX`, `JNJ`, `ABBV`, `UNH`, `MRK`, `AMGN`, `ABT`, `TMO`, `ISRG`, `PFE`, `GILD`, `COST`, `HD`, `MCD`, `PG`, `KO`, `ORCL`, `CRM`, `NOW`, `INTU`, `NFLX`, `UBER`, `GS`, `BX`, `SPGI`, `AMAT`, `CAT`.
3. **Liquid High-Beta Leaders (`HIGH_BETA_LEADERS`, 47 symbols)**: Grounded in the top holdings of the **Invesco S&P 500 High Beta ETF (`SPHB`)** ([Robinhood SPHB](https://robinhood.com/us/en/stocks/SPHB/), [ETFdb SPHB](https://etfdb.com/etf/SPHB/), Dec 2026), TradingView dollar-volume leaders, and liquid high-beta AI / Semis / Interconnects / Optical / Power & Nuclear / Cloud / Fintech / Crypto / Biotech / Space proxies ([Insider Monkey](https://www.insidermonkey.com/blog/10-best-high-beta-stocks-to-buy-now-1603813/), [Tickertape](https://www.tickertape.in/us-stocks/collections/high-beta-us-stocks)):
   - `TSLA`, `AMD`, `MU`, `ARM`, `PLTR`, `INTC`, `MRVL`, `SMCI`, `DELL`, `CRDO`, `ALAB`, `KLAC`, `LRCX`, `AEHR`, `PANW`, `CRWD`, `NET`, `ANET`, `APP`, `SNOW`, `SHOP`, `RDDT`, `CRWV`, `NBIS`, `WDC`, `COHR`, `LITE`, `TER`, `SNDK`, `MSTR`, `COIN`, `HOOD`, `SOFI`, `IREN`, `IONQ`, `RKLB`, `VST`, `CEG`, `VRT`, `GEV`, `BE`, `FSLR`, `FCX`, `MP`, `PDD`, `MRNA`, `ILMN`.
4. **Micro-Cap & Leveraged-ETF Exclusion**: Raw "highest beta" screens are dominated by sub-$50M illiquid micro-caps and 2x/3x single-stock leveraged ETFs whose pre-market prints reflect thin-book noise or structural decay rather than primary price discovery. Every ticker in `GENERAL_MARKET_BASKET` is a liquid U.S.-listed equity or flagship index/sector ETF, and each mover carries both its **Tier Badge** (`Index` / `Top Cap` / `High Beta`) and **Volume Quality Badge** (`Real Money` / `Moderate Vol` / `Thin Book`).
