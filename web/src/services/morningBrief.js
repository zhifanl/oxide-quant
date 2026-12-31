/**
 * Pre-Market Morning Brief — empirical base rates, volume-quality filtering,
 * transparent market temperature proxy, member-only holdings watch, and
 * tomorrow-preview builder.
 *
 * Pure, deterministic, zero-DOM, bilingual (EN/zh).
 * Statistics with explicit n & period — never predictions or buy/sell/hold advice.
 */

import {
  computeOptionExpiryAndWheel,
  daysBetweenIso,
  deriveHealthPositions,
} from "./portfolioHealth.js";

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
  const vol = Number(quote?.volume);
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

  // Weighted composite proxy (higher = hotter / more risk-on, lower = cooler / fear)
  let weightedSum = 0;
  let totalWeight = 0;

  if (vix != null) {
    // VIX 12 -> 85, VIX 20 -> 55, VIX 30 -> 20, VIX 40 -> 5
    const vixScore = Math.max(0, Math.min(100, 100 - (vix - 10) * 3.1));
    weightedSum += vixScore * 0.45;
    totalWeight += 0.45;
  }
  if (breadthPct != null) {
    weightedSum += breadthPct * 0.4;
    totalWeight += 0.4;
  }
  if (spread != null) {
    // -100 bps -> 20, 0 bps -> 50, +100 bps -> 80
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
 * Extract top watchlist movers with extended-hours preference and volume quality tags.
 */
export function extractPreMarketMovers(watchlistQuotes, watchlist = [], limit = 5) {
  const syms = new Set();
  for (const s of watchlist || []) {
    const clean = String(s || "").trim().toUpperCase();
    if (clean) syms.add(clean);
  }
  if (watchlistQuotes && typeof watchlistQuotes.keys === "function") {
    for (const k of watchlistQuotes.keys()) syms.add(String(k).toUpperCase());
  } else if (watchlistQuotes && typeof watchlistQuotes === "object") {
    for (const k of Object.keys(watchlistQuotes)) syms.add(String(k).toUpperCase());
  }

  const rows = [];
  for (const sym of syms) {
    const q = getQuoteFromMap(watchlistQuotes, sym);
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
      volumeQuality: classifyPreMarketVolumeQuality(q),
    });
  }

  rows.sort((a, b) => Math.abs(b.movePct) - Math.abs(a.movePct));
  return rows.slice(0, Math.max(1, limit));
}

/**
 * Build real calendar events (earnings & ex-dividend) anchored to referenceIso.
 */
export function buildCalendarEvents({
  watchlistQuotes,
  watchlist = [],
  holdingSymbols = [],
  referenceIso,
  horizonDays = 7,
} = {}) {
  const syms = Array.from(
    new Set([
      ...(watchlist || []).map((s) => String(s || "").toUpperCase()),
      ...(holdingSymbols || []).map((s) => String(s || "").toUpperCase()),
    ])
  ).filter(Boolean);

  const events = [];
  for (const sym of syms) {
    const q = getQuoteFromMap(watchlistQuotes, sym);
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
 * Member-only holdings layer: earnings, ex-div, urgent option expiries, and ITM assignment watch.
 */
export function buildMemberHoldingsBrief({
  lots = [],
  syncedTrades = [],
  contracts = [],
  quotesMap = null,
  referenceIso = new Date().toISOString().slice(0, 10),
  isMember = false,
} = {}) {
  if (!isMember) {
    return {
      locked: true,
      positionCount: 0,
      openOptionCount: 0,
      earningsWatch: [],
      exDivWatch: [],
      urgentOptions: [],
      itmShortOptions: [],
      summaryEn: "Member-only layer: sign in with active membership to overlay your holdings' earnings, option expiries, and ITM assignment watch.",
      summaryZh: "会员专属层：激活会员后自动叠加您持仓的财报日、期权到期与实值行权风险提醒。",
    };
  }

  const derived = deriveHealthPositions({ lots, syncedTrades, quotesMap });
  const holdingSymbols = derived.positions.map((p) => p.symbol);
  const options = computeOptionExpiryAndWheel(contracts, quotesMap, {
    todayIso: referenceIso,
    expiryUrgentDays: 7,
  });

  const holdingEvents = buildCalendarEvents({
    watchlistQuotes: quotesMap,
    watchlist: [],
    holdingSymbols,
    referenceIso,
    horizonDays: 7,
  });

  const earningsWatch = holdingEvents.filter((e) => e.kind === "earnings");
  const exDivWatch = holdingEvents.filter((e) => e.kind === "ex_div");
  const urgentOptions = options.openPositions.filter(
    (o) => o.urgency === "urgent" || o.urgency === "expired_unsettled"
  );
  const itmShortOptions = options.openPositions.filter(
    (o) => (o.strategy === "csp" || o.strategy === "cc") && o.moneyness === "ITM"
  );

  const alertCount =
    earningsWatch.length + exDivWatch.length + urgentOptions.length + itmShortOptions.length;

  let summaryEn = "";
  let summaryZh = "";
  if (derived.positions.length === 0 && options.openCount === 0) {
    summaryEn = "No holdings or open options logged yet. Add tax lots or option contracts in Portfolio Hub to activate daily holdings watch.";
    summaryZh = "暂未录入持仓或未平仓期权。在投资组合中心录入持仓或期权后，此处将自动追踪每日事件。";
  } else if (alertCount === 0) {
    summaryEn = `${derived.positions.length} holdings & ${options.openCount} open options clear — no earnings, ex-div, urgent expiries (<=7d), or ITM short assignments on ${referenceIso}.`;
    summaryZh = `共监控 ${derived.positions.length} 个持仓与 ${options.openCount} 笔未平仓期权 — ${referenceIso} 暂无财报、除息、7日内到期或实值行权预警。`;
  } else {
    const partsEn = [];
    const partsZh = [];
    if (earningsWatch.length) {
      partsEn.push(`${earningsWatch.length} earnings`);
      partsZh.push(`${earningsWatch.length} 项财报`);
    }
    if (exDivWatch.length) {
      partsEn.push(`${exDivWatch.length} ex-div`);
      partsZh.push(`${exDivWatch.length} 项除息`);
    }
    if (urgentOptions.length) {
      partsEn.push(`${urgentOptions.length} option expiry <=7d`);
      partsZh.push(`${urgentOptions.length} 笔期权 7 日内到期`);
    }
    if (itmShortOptions.length) {
      partsEn.push(`${itmShortOptions.length} ITM short assignment watch`);
      partsZh.push(`${itmShortOptions.length} 笔卖方期权处于实值 ITM`);
    }
    summaryEn = `Holdings watch (${derived.positions.length} positions): ${partsEn.join(" · ")}.`;
    summaryZh = `持仓监控（${derived.positions.length} 标的）：${partsZh.join(" · ")}。`;
  }

  return {
    locked: false,
    positionCount: derived.positions.length,
    openOptionCount: options.openCount,
    earningsWatch,
    exDivWatch,
    urgentOptions,
    itmShortOptions,
    summaryEn,
    summaryZh,
  };
}

/**
 * Build the complete Pre-Market Morning Brief payload.
 */
export function buildMorningBrief({
  marketPulse = null,
  watchlistQuotes = null,
  watchlist = [],
  portfolioLots = [],
  syncedTrades = [],
  optionContracts = [],
  marketStatus = "",
  isMember = false,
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
  const movers = extractPreMarketMovers(watchlistQuotes, watchlist, 5);

  const publicCalendar = buildCalendarEvents({
    watchlistQuotes,
    watchlist,
    holdingSymbols: [],
    referenceIso,
    horizonDays: 7,
  });

  const memberHoldings = buildMemberHoldingsBrief({
    lots: portfolioLots,
    syncedTrades,
    contracts: optionContracts,
    quotesMap: watchlistQuotes,
    referenceIso,
    isMember,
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
      en: "Calendar covers tracked watchlist earnings & ex-dividend dates; live U.S. macro release & Fed speaker API feed is not yet connected.",
      zh: "日历覆盖自选股真实财报与除息日；美国宏观经济数据与美联储官员日程 API 尚未接入。",
    },
  ];

  const complianceNote = {
    en: "Historical statistics only — never predictions or buy/sell/hold advice.",
    zh: "仅为历史统计与实盘数据汇总，不构成走势预测或任何买卖持有建议。",
  };

  const brief = {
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
    calendar: publicCalendar,
    memberHoldings,
    dataGaps,
    complianceNote,
  };

  return brief;
}

/**
 * Format a clean, public-safe plain-text brief for Xiaohongshu / X sharing.
 * Strictly excludes member-only holdings and private portfolio data.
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
      .slice(0, 4)
      .map((m) => {
        const sign = m.movePct >= 0 ? "+" : "";
        const qTag = isZh ? m.volumeQuality.labelZh : m.volumeQuality.labelEn;
        return `${m.symbol} ${sign}${m.movePct.toFixed(2)}% [${qTag}]`;
      })
      .join(" | ");
    lines.push(isZh ? `盘前异动: ${topMovers}` : `Watchlist Movers: ${topMovers}`);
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
