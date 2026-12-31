/**
 * Pre-Market Morning Brief — empirical base rates, general-basket movers with
 * volume-quality filtering, transparent market temperature proxy, and
 * tomorrow-preview builder.
 *
 * Pure, deterministic, zero-DOM, bilingual (EN/zh).
 * Statistics with explicit n & period — never predictions or buy/sell/hold advice.
 */

import { daysBetweenIso } from "./portfolioHealth.js";

export const BASKET_BENCHMARKS = [
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "SMH",
  "XBI",
  "ARKK",
  "KRE",
  "XLE",
  "GLD",
];

export const TOP_CAP_LEADERS = [
  // Mega-Cap Tech, Semis & Enterprise Software (20)
  "AAPL",
  "MSFT",
  "NVDA",
  "AMZN",
  "GOOGL",
  "META",
  "AVGO",
  "TSM",
  "ORCL",
  "CRM",
  "NOW",
  "INTU",
  "ADBE",
  "CSCO",
  "IBM",
  "QCOM",
  "TXN",
  "AMAT",
  "ADI",
  "ACN",
  // Financials, Payments & Asset Managers (16)
  "BRK.B",
  "JPM",
  "BAC",
  "WFC",
  "C",
  "GS",
  "MS",
  "BLK",
  "BX",
  "KKR",
  "SCHW",
  "V",
  "MA",
  "AXP",
  "SPGI",
  "ICE",
  // Healthcare, Biopharma & MedTech (15)
  "LLY",
  "UNH",
  "JNJ",
  "ABBV",
  "MRK",
  "AMGN",
  "ABT",
  "TMO",
  "ISRG",
  "PFE",
  "GILD",
  "DHR",
  "BSX",
  "SYK",
  "VRTX",
  // Consumer Staples, Retail & Discretionary (16)
  "WMT",
  "COST",
  "HD",
  "LOW",
  "MCD",
  "PG",
  "KO",
  "PEP",
  "PM",
  "NKE",
  "SBUX",
  "TJX",
  "BKNG",
  "DIS",
  "NFLX",
  "UBER",
  // Industrials, Aerospace, Defense & Logistics (12)
  "CAT",
  "DE",
  "GE",
  "RTX",
  "LMT",
  "BA",
  "HON",
  "UNP",
  "UPS",
  "ETN",
  "PH",
  "WM",
  // Energy, Materials, Telecom, Utilities & REITs (11)
  "XOM",
  "CVX",
  "COP",
  "SLB",
  "EOG",
  "LIN",
  "T",
  "VZ",
  "TMUS",
  "NEE",
  "PLD",
];

export const HIGH_BETA_LEADERS = [
  // AI Chips, Memory, Semicap & Test (18)
  "TSLA",
  "AMD",
  "MU",
  "ARM",
  "INTC",
  "MRVL",
  "SMCI",
  "DELL",
  "KLAC",
  "LRCX",
  "ASML",
  "ON",
  "MCHP",
  "MPWR",
  "ENTG",
  "TER",
  "AEHR",
  "RMBS",
  // AI Interconnects, Optical, Storage & Data Center Infra (14)
  "CRDO",
  "ALAB",
  "ANET",
  "COHR",
  "LITE",
  "WDC",
  "STX",
  "SNDK",
  "CLS",
  "FN",
  "CIEN",
  "VRT",
  "MOD",
  "NTAP",
  // AI Cloud, Cybersecurity, SaaS & Consumer Internet (20)
  "PLTR",
  "PANW",
  "CRWD",
  "NET",
  "ZS",
  "FTNT",
  "S",
  "DDOG",
  "MDB",
  "SNOW",
  "APP",
  "TTD",
  "SHOP",
  "RDDT",
  "RBLX",
  "U",
  "CRWV",
  "NBIS",
  "IOT",
  "GTLB",
  // Crypto, BTC Miners & High-Beta Fintech (14)
  "MSTR",
  "COIN",
  "HOOD",
  "SOFI",
  "AFRM",
  "UPST",
  "XYZ",
  "PYPL",
  "NU",
  "IREN",
  "MARA",
  "RIOT",
  "CLSK",
  "CIFR",
  // AI Power, Nuclear, Clean Energy & Strategic Metals (12)
  "VST",
  "CEG",
  "GEV",
  "NRG",
  "TLN",
  "OKLO",
  "SMR",
  "BE",
  "FSLR",
  "ENPH",
  "FCX",
  "MP",
  // Space, Drones, Quantum, EV & Mobility (11)
  "RKLB",
  "ASTS",
  "LUNR",
  "KTOS",
  "AVAV",
  "IONQ",
  "RGTI",
  "QBTS",
  "RIVN",
  "JOBY",
  "CVNA",
  // High-Beta Biotech, China Tech ADRs & High-Vol Travel (11)
  "MRNA",
  "ILMN",
  "CRSP",
  "ALNY",
  "PDD",
  "BABA",
  "JD",
  "BIDU",
  "FUTU",
  "RCL",
  "UAL",
];

export const GENERAL_MARKET_BASKET = Array.from(
  new Set([...BASKET_BENCHMARKS, ...TOP_CAP_LEADERS, ...HIGH_BETA_LEADERS])
);

const BENCHMARK_SET = new Set(BASKET_BENCHMARKS);
const TOP_CAP_SET = new Set(TOP_CAP_LEADERS);
const HIGH_BETA_SET = new Set(HIGH_BETA_LEADERS);

export function classifyBasketTier(symbol) {
  const sym = String(symbol || "").trim().toUpperCase();
  if (BENCHMARK_SET.has(sym)) {
    return { key: "benchmark", labelEn: "Index", labelZh: "指数" };
  }
  if (TOP_CAP_SET.has(sym)) {
    return { key: "top_cap", labelEn: "Top Cap", labelZh: "巨头" };
  }
  if (HIGH_BETA_SET.has(sym)) {
    return { key: "high_beta", labelEn: "High Beta", labelZh: "高贝塔" };
  }
  return { key: "market", labelEn: "Market", labelZh: "美股" };
}

export function chunkSymbols(symbols = GENERAL_MARKET_BASKET, chunkSize = 25) {
  const size = Math.max(1, Math.floor(Number(chunkSize) || 25));
  const unique = Array.from(
    new Set((symbols || []).map((s) => String(s || "").trim().toUpperCase()).filter(Boolean))
  );
  const chunks = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }
  return chunks;
}

export const GAP_BASE_RATES = {
  period: "1994-2025",
  totalSessions: 8054,
  source: "StockAlarm / FMP SPY study (1994-2025)",
  gapUp1Pct: {
    n: 347,
    period: "1994-2025",
    holdDirectionPct: 88,
    labelEn: "SPY >=+1% gap up closed above prior close 88% of the time (n=347, 1994-2025)",
    labelZh: "SPY 高开 >=1% 时，88% 交易日收盘仍高于昨收（n=347，1994-2025）",
  },
  gapDown1Pct: {
    n: 366,
    period: "1994-2025",
    holdDirectionPct: 84,
    labelEn: "SPY <=-1% gap down closed below prior close 84% of the time (n=366, 1994-2025)",
    labelZh: "SPY 低开 >=1% 时，84% 交易日收盘仍低于昨收（n=366，1994-2025）",
  },
  normalGap: {
    n: 8054,
    period: "1994-2025",
    overnightMoveSharePct: 39,
    labelEn: "Routine (<1%) move: ~39% of SPY absolute movement historically occurs off-hours (n=8,054, 1994-2025)",
    labelZh: "常规波动（<1%）：历史上 SPY 约 39% 的绝对波幅发生在盘前/盘后（n=8,054，1994-2025）",
  },
};

export const VIX_REGIME_BASE_RATES = {
  period: "1993-2026",
  totalSessions: 8530,
  source: "Quantum PAF SPY VIX-regime study (1993-2026)",
  low: {
    key: "low",
    rangeLabel: "VIX < 15",
    n: 8530,
    period: "1993-2026",
    labelEn: "Calm Volatility (VIX < 15)",
    labelZh: "低波平静区间（VIX < 15）",
    noteEn: "Historically narrow intraday ranges; watch for thin pre-market noise (n=8,530 SPY sessions, 1993-2026).",
    noteZh: "历史日内振幅偏窄，需警惕盘前清淡成交噪音（n=8,530 个 SPY 交易日，1993-2026）。",
  },
  normal: {
    key: "normal",
    rangeLabel: "VIX 15-20",
    n: 8530,
    period: "1993-2026",
    labelEn: "Normal Regime (VIX 15-20)",
    labelZh: "常规波动区间（VIX 15-20）",
    noteEn: "Historically overnight log returns exceeded intraday returns on average in VIX 15-30 regimes (n=8,530, 1993-2026).",
    noteZh: "VIX 15-30 区间内，历史上隔夜平均收益高于日内时段（n=8,530，1993-2026）。",
  },
  elevated: {
    key: "elevated",
    rangeLabel: "VIX 20-30",
    n: 8530,
    period: "1993-2026",
    labelEn: "Elevated Volatility (VIX 20-30)",
    labelZh: "偏高波动区间（VIX 20-30）",
    noteEn: "Historically overnight mean was +6.05 bps vs -2.48 bps intraday in VIX 20-30 (n=8,530, 1993-2026); dispersion widens.",
    noteZh: "VIX 20-30 区间历史上隔夜均值 +6.05 bps、日内均值 -2.48 bps（n=8,530，1993-2026），振幅扩大。",
  },
  stress: {
    key: "stress",
    rangeLabel: "VIX >= 30",
    n: 8530,
    period: "1993-2026",
    labelEn: "Stress Regime (VIX >= 30)",
    labelZh: "高压恐慌区间（VIX >= 30）",
    noteEn: "Historically overnight-vs-intraday ordering reversed at VIX >= 30 (-25.18 to -2.37 bps 95% CI, n=8,530, 1993-2026); ~25.8% of intraday sessions fell >=1%.",
    noteZh: "VIX >= 30 时隔夜占优规律历史反转（95% 置信区间 -25.18 至 -2.37 bps，n=8,530，1993-2026），约 25.8% 日内跌幅 >=1%。",
  },
};

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function getQuoteFromMap(quotesMap, symbol) {
  if (!quotesMap || !symbol) return null;
  if (typeof quotesMap.get === "function") return quotesMap.get(symbol) || null;
  return quotesMap[symbol] || null;
}

function toIsoDate(dateObj) {
  return dateObj.toISOString().slice(0, 10);
}

/**
 * Compute the next U.S. weekday trading session ISO date (Fri -> Mon, Sat -> Mon, Sun -> Mon).
 */
export function nextTradingDayIso(todayIso = new Date().toISOString().slice(0, 10)) {
  const m = String(todayIso || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const base = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    : new Date();
  const next = new Date(base.getTime() + 86_400_000);
  const dow = next.getUTCDay();
  if (dow === 6) next.setUTCDate(next.getUTCDate() + 2);
  else if (dow === 0) next.setUTCDate(next.getUTCDate() + 1);
  return toIsoDate(next);
}

/**
 * Classify pre-market / session volume quality to distinguish real institutional flow
 * from thin-book prints (grounded in Barclay & Hendershott / Coalition Greenwich).
 */
export function classifyPreMarketVolumeQuality(quote = {}) {
  const hasExt = quote?.extended_change_pct != null && Number.isFinite(Number(quote?.extended_change_pct));
  const extVol = Number(quote?.extended_volume);
  const regVol = Number(quote?.volume);
  const vol = hasExt && Number.isFinite(extVol) && extVol > 0 ? extVol : regVol;
  const px = Number(quote?.extended_last ?? quote?.last);
  if (!Number.isFinite(vol) || vol <= 0) {
    return {
      tier: "unreported",
      volume: null,
      dollarVolume: null,
      labelEn: "Vol Unreported",
      labelZh: "成交量未报",
    };
  }
  const dollarVol = Number.isFinite(px) && px > 0 ? Math.round(vol * px) : null;
  if (vol >= 500_000 || (dollarVol != null && dollarVol >= 25_000_000)) {
    return {
      tier: "real_money",
      volume: Math.round(vol),
      dollarVolume: dollarVol,
      labelEn: "Real Money",
      labelZh: "真实资金量",
    };
  }
  if (vol >= 100_000 || (dollarVol != null && dollarVol >= 5_000_000)) {
    return {
      tier: "moderate",
      volume: Math.round(vol),
      dollarVolume: dollarVol,
      labelEn: "Moderate Vol",
      labelZh: "中等成交量",
    };
  }
  return {
    tier: "thin_noise",
    volume: Math.round(vol),
    dollarVolume: dollarVol,
    labelEn: "Thin Book",
    labelZh: "薄盘噪音",
  };
}

/**
 * Select the VIX historical base-rate regime from live VIX level.
 */
export function classifyVixRegime(vixLevel) {
  const v = Number(vixLevel);
  if (!Number.isFinite(v) || v <= 0) {
    return {
      vix: null,
      ...VIX_REGIME_BASE_RATES.normal,
      missing: true,
    };
  }
  let bucket = VIX_REGIME_BASE_RATES.normal;
  if (v < 15) bucket = VIX_REGIME_BASE_RATES.low;
  else if (v < 20) bucket = VIX_REGIME_BASE_RATES.normal;
  else if (v < 30) bucket = VIX_REGIME_BASE_RATES.elevated;
  else bucket = VIX_REGIME_BASE_RATES.stress;
  return {
    vix: round2(v),
    ...bucket,
    missing: false,
  };
}

/**
 * Select the empirical gap base-rate context from S&P 500 / SPY move %.
 */
export function classifyGapBaseRate(spxChangePct) {
  const chg = Number(spxChangePct);
  if (!Number.isFinite(chg)) {
    return {
      movePct: null,
      bucket: "unavailable",
      n: GAP_BASE_RATES.totalSessions,
      period: GAP_BASE_RATES.period,
      source: GAP_BASE_RATES.source,
      labelEn: "Awaiting live S&P 500 benchmark print (base rate n=8,054, 1994-2025).",
      labelZh: "等待标普 500 实时基准报价（历史样本 n=8,054，1994-2025）。",
    };
  }
  if (chg >= 1.0) {
    return {
      movePct: round2(chg),
      bucket: "gap_up_1pct",
      source: GAP_BASE_RATES.source,
      ...GAP_BASE_RATES.gapUp1Pct,
    };
  }
  if (chg <= -1.0) {
    return {
      movePct: round2(chg),
      bucket: "gap_down_1pct",
      source: GAP_BASE_RATES.source,
      ...GAP_BASE_RATES.gapDown1Pct,
    };
  }
  return {
    movePct: round2(chg),
    bucket: "normal_gap",
    source: GAP_BASE_RATES.source,
    ...GAP_BASE_RATES.normalGap,
  };
}

/**
 * Compute a transparent 0-100 Market Temperature Proxy from live VIX, sector breadth,
 * and 10Y-2Y Treasury spread (disclosing missing #21 composite feeds honestly).
 */
export function computeMarketTemperatureProxy(marketPulse) {
  const missingInputs = ["CBOE Put/Call ratio", "HY credit OAS", "NAAIM exposure"];
  if (!marketPulse || typeof marketPulse !== "object") {
    return {
      score: null,
      regime: "unavailable",
      labelEn: "Syncing Live Tape",
      labelZh: "同步实时行情中",
      isProxy: true,
      inputs: { vix: null, breadthPct: null, spread10y2yBps: null },
      missingInputs,
    };
  }

  const benches = Array.isArray(marketPulse.benchmarks) ? marketPulse.benchmarks : [];
  const vixBench = benches.find(
    (b) =>
      b?.kind === "vol" ||
      String(b?.symbol || "").toUpperCase().includes("VIX") ||
      String(b?.inspect_symbol || "").toUpperCase().includes("VIX")
  );
  const vix = Number.isFinite(Number(vixBench?.last)) ? Number(vixBench.last) : null;

  const sectors = Array.isArray(marketPulse.sectors) ? marketPulse.sectors : [];
  const validSectors = sectors.filter((s) => Number.isFinite(Number(s?.ret_1d ?? s?.change_pct)));
  const upSectors = validSectors.filter((s) => Number(s?.ret_1d ?? s?.change_pct) > 0).length;
  const breadthPct = validSectors.length > 0 ? round2((upSectors / validSectors.length) * 100) : null;

  const spread = Number.isFinite(Number(marketPulse.spread_10y_2y_bps))
    ? Number(marketPulse.spread_10y_2y_bps)
    : null;

  if (vix == null && breadthPct == null && spread == null) {
    return {
      score: null,
      regime: "unavailable",
      labelEn: "Syncing Live Tape",
      labelZh: "同步实时行情中",
      isProxy: true,
      inputs: { vix: null, breadthPct: null, spread10y2yBps: null },
      missingInputs,
    };
  }

  let weightedSum = 0;
  let totalWeight = 0;

  if (vix != null) {
    const vixScore = Math.max(0, Math.min(100, 100 - (vix - 10) * 3.1));
    weightedSum += vixScore * 0.45;
    totalWeight += 0.45;
  }
  if (breadthPct != null) {
    weightedSum += breadthPct * 0.4;
    totalWeight += 0.4;
  }
  if (spread != null) {
    const spreadScore = Math.max(10, Math.min(90, 50 + spread * 0.3));
    weightedSum += spreadScore * 0.15;
    totalWeight += 0.15;
  }

  const score = Math.round(weightedSum / totalWeight);
  let regime = "neutral";
  let labelEn = "Neutral";
  let labelZh = "中性均衡";
  if (score >= 70) {
    regime = "warm";
    labelEn = "Risk-On / Warm";
    labelZh = "偏热 / 风险偏好";
  } else if (score <= 35) {
    regime = "cold";
    labelEn = "Risk-Off / Fear";
    labelZh = "偏冷 / 避险承压";
  } else if (score < 48) {
    regime = "cool";
    labelEn = "Cautious / Cool";
    labelZh = "谨慎偏冷";
  }

  return {
    score,
    regime,
    labelEn,
    labelZh,
    isProxy: true,
    inputs: {
      vix: vix != null ? round2(vix) : null,
      breadthPct,
      spread10y2yBps: spread != null ? Math.round(spread) : null,
    },
    missingInputs,
  };
}

/**
 * Extract top movers strictly from the general market basket (never personal holdings/trades)
 * with extended-hours preference and volume quality tags.
 */
export function extractPreMarketMovers(
  quotesMap,
  basketSymbols = GENERAL_MARKET_BASKET,
  limit = 6
) {
  const syms = Array.from(
    new Set(
      (basketSymbols || GENERAL_MARKET_BASKET)
        .map((s) => String(s || "").trim().toUpperCase())
        .filter(Boolean)
    )
  );

  const rows = [];
  for (const sym of syms) {
    const q = getQuoteFromMap(quotesMap, sym);
    if (!q) continue;
    const hasExt =
      q.extended_change_pct != null && Number.isFinite(Number(q.extended_change_pct));
    const movePct = hasExt
      ? Number(q.extended_change_pct)
      : Number.isFinite(Number(q.change_pct))
      ? Number(q.change_pct)
      : null;
    if (movePct == null) continue;
    const last = hasExt && Number.isFinite(Number(q.extended_last))
      ? Number(q.extended_last)
      : Number.isFinite(Number(q.last))
      ? Number(q.last)
      : null;
    rows.push({
      symbol: sym,
      name: q.name || sym,
      last: last != null ? round2(last) : null,
      movePct: round2(movePct),
      isExtended: hasExt,
      sessionTag: hasExt ? String(q.extended_type || "Ext") : "1D",
      basketTier: classifyBasketTier(sym),
      volumeQuality: classifyPreMarketVolumeQuality(q),
    });
  }

  rows.sort((a, b) => Math.abs(b.movePct) - Math.abs(a.movePct));
  return rows.slice(0, Math.max(1, limit));
}

/**
 * Build real calendar events (earnings & ex-dividend) across the general market basket
 * anchored to referenceIso.
 */
export function buildCalendarEvents({
  quotesMap,
  symbols = GENERAL_MARKET_BASKET,
  referenceIso,
  horizonDays = 7,
} = {}) {
  const syms = Array.from(
    new Set((symbols || GENERAL_MARKET_BASKET).map((s) => String(s || "").toUpperCase()))
  ).filter(Boolean);

  const events = [];
  for (const sym of syms) {
    const q = getQuoteFromMap(quotesMap, sym);
    if (!q) continue;
    if (q.next_earnings_date) {
      const d = daysBetweenIso(referenceIso, q.next_earnings_date);
      if (d != null && d >= 0 && d <= horizonDays) {
        events.push({
          symbol: sym,
          kind: "earnings",
          date: String(q.next_earnings_date).slice(0, 10),
          daysAway: d,
          labelEn: d === 0 ? "Earnings Today" : `Earnings in ${d}d`,
          labelZh: d === 0 ? "今日财报" : `${d}天后财报`,
        });
      }
    }
    if (q.div_ex_date) {
      const d = daysBetweenIso(referenceIso, q.div_ex_date);
      if (d != null && d >= 0 && d <= horizonDays) {
        events.push({
          symbol: sym,
          kind: "ex_div",
          date: String(q.div_ex_date).slice(0, 10),
          daysAway: d,
          yieldPct: Number.isFinite(Number(q.dividend_yield_pct))
            ? round2(q.dividend_yield_pct)
            : null,
          labelEn: d === 0 ? "Ex-Div Today" : `Ex-Div in ${d}d`,
          labelZh: d === 0 ? "今日除息" : `${d}天后除息`,
        });
      }
    }
  }
  events.sort((a, b) => a.daysAway - b.daysAway || a.symbol.localeCompare(b.symbol));
  return events;
}

/**
 * Build the complete Pre-Market Morning Brief payload from general market data only.
 */
export function buildMorningBrief({
  marketPulse = null,
  quotesMap = null,
  basketSymbols = GENERAL_MARKET_BASKET,
  marketStatus = "",
  lang = "en",
  mode = "today",
  todayIso = new Date().toISOString().slice(0, 10),
} = {}) {
  const normalizedMode = mode === "preview_tomorrow" ? "preview_tomorrow" : "today";
  const referenceIso = normalizedMode === "preview_tomorrow" ? nextTradingDayIso(todayIso) : todayIso;

  const benches = Array.isArray(marketPulse?.benchmarks) ? marketPulse.benchmarks : [];
  const keyBenchmarks = benches.slice(0, 6).map((b) => ({
    label: b.label || b.inspect_symbol || b.symbol,
    symbol: b.inspect_symbol || b.symbol || "",
    last: Number.isFinite(Number(b.last)) ? round2(b.last) : null,
    changePct: Number.isFinite(Number(b.change_pct)) ? round2(b.change_pct) : null,
    kind: b.kind || "index",
  }));

  const spxBench = benches.find((b) => {
    const sym = String(b?.inspect_symbol || b?.symbol || "").toUpperCase();
    return sym === "SPY" || sym === ".SPX" || sym === "^GSPC" || String(b?.label || "").includes("S&P");
  });
  const vixBench = benches.find(
    (b) =>
      b?.kind === "vol" ||
      String(b?.symbol || "").toUpperCase().includes("VIX") ||
      String(b?.inspect_symbol || "").toUpperCase().includes("VIX")
  );

  const vixRegime = classifyVixRegime(vixBench?.last);
  const gapContext = classifyGapBaseRate(spxBench?.change_pct);
  const temperature = computeMarketTemperatureProxy(marketPulse);
  const movers = extractPreMarketMovers(quotesMap, basketSymbols, 6);

  const calendar = buildCalendarEvents({
    quotesMap,
    symbols: basketSymbols,
    referenceIso,
    horizonDays: 7,
  });

  const st = String(marketStatus || marketPulse?.market_status || "").toUpperCase();
  const sessionLabel =
    normalizedMode === "preview_tomorrow"
      ? { en: `Tomorrow Preview (${referenceIso})`, zh: `明日简报预览（${referenceIso}）` }
      : st.includes("PRE")
      ? { en: "Pre-Market Live", zh: "盘前实时" }
      : st === "REG_MKT" || st === "OPEN"
      ? { en: "Regular Session", zh: "盘中交易" }
      : st.includes("POST") || st.includes("AFTER")
      ? { en: "After-Hours", zh: "盘后时段" }
      : { en: "Pre-Open Brief", zh: "盘前简报" };

  const basketCount = Array.isArray(basketSymbols) ? basketSymbols.length : GENERAL_MARKET_BASKET.length;
  const dataGaps = [
    {
      en: "Benchmarks use live index/ETF tape when continuous CME overnight futures ticks are unavailable.",
      zh: "基准行情在无连续 CME 隔夜期货流时采用实时指数/ETF 报价。",
    },
    {
      en: "Market Temperature is a live proxy (VIX + sector breadth + 10Y-2Y spread); Put/Call, HY OAS, and NAAIM feeds are pending #21.",
      zh: "市场温度为实时代理值（VIX + 板块宽度 + 10Y-2Y 利差）；Put/Call、高收益利差与 NAAIM 待接入。",
    },
    {
      en: `Movers & calendar track the curated ${basketCount}-ticker U.S. equity basket (${BASKET_BENCHMARKS.length} benchmarks, ${TOP_CAP_LEADERS.length} top-cap leaders, ${HIGH_BETA_LEADERS.length} liquid high-beta names; micro-caps excluded); live macro release & Fed speaker API feed is not yet connected.`,
      zh: `异动与日历追踪 ${basketCount} 只高流动性美股通用篮子（${BASKET_BENCHMARKS.length} 大指数 + ${TOP_CAP_LEADERS.length} 只巨头蓝筹 + ${HIGH_BETA_LEADERS.length} 只高贝塔活跃股，已剔除低流动性微盘）；美国宏观数据与美联储官员日程 API 尚未接入。`,
    },
  ];

  const complianceNote = {
    en: "Historical statistics only — never predictions or buy/sell/hold advice.",
    zh: "仅为历史统计与实盘数据汇总，不构成走势预测或任何买卖持有建议。",
  };

  return {
    mode: normalizedMode,
    lang: lang === "zh" ? "zh" : "en",
    todayIso,
    referenceIso,
    fetchedAt: marketPulse?.fetched_at || null,
    sessionLabel,
    benchmarks: keyBenchmarks,
    vixRegime,
    gapContext,
    temperature,
    movers,
    calendar,
    dataGaps,
    complianceNote,
  };
}

/**
 * Format a clean, public-safe plain-text brief for Xiaohongshu / X sharing.
 */
export function formatMorningBriefShareText(brief, lang = brief?.lang || "en") {
  const isZh = lang === "zh";
  const lines = [];
  const header = isZh
    ? `OxideQuant 盘前简报 | ${brief.referenceIso}${brief.mode === "preview_tomorrow" ? " (明日预览)" : ""}`
    : `OxideQuant Morning Brief | ${brief.referenceIso}${brief.mode === "preview_tomorrow" ? " (Tomorrow Preview)" : ""}`;
  lines.push(header);

  if (brief.benchmarks?.length) {
    const tape = brief.benchmarks
      .slice(0, 4)
      .map((b) => {
        const chg = b.changePct != null ? `${b.changePct >= 0 ? "+" : ""}${b.changePct.toFixed(2)}%` : "N/A";
        return `${b.symbol} ${chg}`;
      })
      .join(" | ");
    lines.push(isZh ? `核心基准: ${tape}` : `Tape: ${tape}`);
  }

  if (brief.temperature?.score != null) {
    lines.push(
      isZh
        ? `市场温度代理: ${brief.temperature.score}/100 (${brief.temperature.labelZh})`
        : `Market Temp Proxy: ${brief.temperature.score}/100 (${brief.temperature.labelEn})`
    );
  }

  if (brief.vixRegime) {
    const vixStr = brief.vixRegime.vix != null ? `VIX ${brief.vixRegime.vix.toFixed(2)} — ` : "";
    lines.push(
      isZh
        ? `波动率基准: ${vixStr}${brief.vixRegime.noteZh}`
        : `Volatility Base Rate: ${vixStr}${brief.vixRegime.noteEn}`
    );
  }

  if (brief.gapContext) {
    lines.push(
      isZh
        ? `缺口统计: ${brief.gapContext.labelZh}`
        : `Gap Base Rate: ${brief.gapContext.labelEn}`
    );
  }

  if (brief.movers?.length) {
    const topMovers = brief.movers
      .slice(0, 5)
      .map((m) => {
        const sign = m.movePct >= 0 ? "+" : "";
        const tierTag = m.basketTier ? (isZh ? m.basketTier.labelZh : m.basketTier.labelEn) : "";
        const qTag = isZh ? m.volumeQuality.labelZh : m.volumeQuality.labelEn;
        const tagStr = tierTag ? `${tierTag} | ${qTag}` : qTag;
        return `${m.symbol} ${sign}${m.movePct.toFixed(2)}% [${tagStr}]`;
      })
      .join(" | ");
    lines.push(isZh ? `巨头与高贝塔异动: ${topMovers}` : `Top-Cap & High-Beta Movers: ${topMovers}`);
  }

  if (brief.calendar?.length) {
    const cal = brief.calendar
      .slice(0, 4)
      .map((c) => `${c.symbol} ${isZh ? c.labelZh : c.labelEn} (${c.date})`)
      .join(" | ");
    lines.push(isZh ? `近期催化: ${cal}` : `Upcoming Catalysts: ${cal}`);
  }

  lines.push(isZh ? brief.complianceNote.zh : brief.complianceNote.en);
  return lines.join("\n");
}

/**
 * Build the member-only Holdings Layer overlay for the Morning Brief.
 * Only invoke for active members; never render real holdings into the DOM for locked users.
 */
export function buildMemberHoldingsOverlay({
  portfolioLots = [],
  quotesMap = null,
  referenceIso = new Date().toISOString().slice(0, 10),
  horizonDays = 7,
} = {}) {
  const lots = Array.isArray(portfolioLots) ? portfolioLots : [];
  const bySymbol = new Map();
  for (const lot of lots) {
    const sym = String(lot?.symbol || "").trim().toUpperCase();
    const shares = Number(lot?.shares);
    if (!sym || !Number.isFinite(shares) || shares <= 0) continue;
    const prev = bySymbol.get(sym) || { symbol: sym, shares: 0 };
    prev.shares += shares;
    bySymbol.set(sym, prev);
  }

  const positions = [];
  let totalMarketValue = 0;
  let estDailyPnl = 0;

  for (const pos of bySymbol.values()) {
    const q = getQuoteFromMap(quotesMap, pos.symbol);
    const hasExt =
      q?.extended_change_pct != null && Number.isFinite(Number(q?.extended_change_pct));
    const last =
      hasExt && Number.isFinite(Number(q?.extended_last))
        ? Number(q.extended_last)
        : Number.isFinite(Number(q?.last))
        ? Number(q.last)
        : null;
    const movePct = hasExt
      ? Number(q.extended_change_pct)
      : Number.isFinite(Number(q?.change_pct))
      ? Number(q.change_pct)
      : null;
    const marketValue = last != null ? pos.shares * last : 0;
    const prevValue =
      marketValue > 0 && movePct != null && movePct > -99.9
        ? marketValue / (1 + movePct / 100)
        : marketValue;
    const dayPnl = marketValue - prevValue;
    totalMarketValue += marketValue;
    estDailyPnl += dayPnl;
    positions.push({
      symbol: pos.symbol,
      shares: round2(pos.shares),
      last: last != null ? round2(last) : null,
      movePct: movePct != null ? round2(movePct) : null,
      marketValue: round2(marketValue),
      dayPnl: round2(dayPnl),
      isExtended: hasExt,
    });
  }

  for (const p of positions) {
    p.weightPct = totalMarketValue > 0 ? round2((p.marketValue / totalMarketValue) * 100) : 0;
  }
  positions.sort((a, b) => Math.abs(b.dayPnl) - Math.abs(a.dayPnl));

  const symbols = positions.map((p) => p.symbol);
  const catalysts = buildCalendarEvents({
    quotesMap,
    symbols,
    referenceIso,
    horizonDays,
  });

  const estDailyPct =
    totalMarketValue - estDailyPnl > 0
      ? round2((estDailyPnl / (totalMarketValue - estDailyPnl)) * 100)
      : null;

  return {
    holdingsCount: positions.length,
    totalMarketValue: round2(totalMarketValue),
    estDailyPnl: round2(estDailyPnl),
    estDailyPct,
    topMovers: positions.slice(0, 5),
    catalysts: catalysts.slice(0, 6),
  };
}

