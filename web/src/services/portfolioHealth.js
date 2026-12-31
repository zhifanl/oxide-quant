/**
 * Portfolio Health Check, Concentration (HHI), Option Expiry & Wheel Cash-Flow Calendar.
 * 100% deterministic, browser-side calculation — zero paid APIs, zero buy/sell advice.
 */

export const HEALTH_DEFAULTS = {
  singleNameLimitPct: 20,
  top3LimitPct: 55,
  expiryWarnDays: 14,
  expiryUrgentDays: 7,
};

export const OPTION_STRATEGIES = ["csp", "cc", "long_call", "long_put"];
export const OPTION_STATUSES = ["open", "expired", "assigned", "closed"];

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round4(n) {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

function parseIsoDateUtc(iso) {
  const m = String(iso || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function daysBetweenIso(fromIso, toIso) {
  const a = parseIsoDateUtc(fromIso);
  const b = parseIsoDateUtc(toIso);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export function inferCurrencyFromSymbol(symbol, explicitCurrency = "") {
  const cur = String(explicitCurrency || "").trim().toUpperCase();
  if (cur === "CAD" || cur === "USD") return cur;
  const sym = String(symbol || "").trim().toUpperCase();
  if (sym.endsWith(".TO") || sym.endsWith(".V") || sym.endsWith(".CN") || sym.endsWith(".NE")) {
    return "CAD";
  }
  return "USD";
}

export function classifyAccountBucket(label = "") {
  const s = String(label || "").toUpperCase();
  if (s.includes("TFSA")) return "TFSA";
  if (s.includes("FHSA")) return "FHSA";
  if (s.includes("RRSP") || s.includes("LIRA") || s.includes("RRIF")) return "RRSP";
  if (s.includes("IRA") || s.includes("401K")) return "IRA";
  if (s.includes("MARGIN") || s.includes("TAXABLE") || s.includes("NON-REG") || s.includes("PERSONAL") || s.includes("CASH")) {
    return "Taxable";
  }
  return "Other";
}

function getQuoteFromMap(quotesMap, symbol) {
  if (!quotesMap || !symbol) return null;
  if (typeof quotesMap.get === "function") return quotesMap.get(symbol) || null;
  return quotesMap[symbol] || null;
}

/**
 * Derive net open positions from Tax Lots or Synced Broker Trades.
 * Prefers explicit portfolioLots when non-empty; falls back to syncedTrades.
 */
export function deriveHealthPositions({ lots = [], syncedTrades = [], quotesMap = null } = {}) {
  const useLots = Array.isArray(lots) && lots.length > 0;
  const source = useLots ? "lots" : Array.isArray(syncedTrades) && syncedTrades.length > 0 ? "synced_trades" : "none";
  const rows = useLots ? lots : syncedTrades || [];

  const sorted = [...rows].sort((a, b) =>
    String(a.trade_date || a.executed_at || "").localeCompare(String(b.trade_date || b.executed_at || ""))
  );

  const bySym = new Map();
  for (const r of sorted) {
    const sym = String(r.symbol || "").trim().toUpperCase();
    if (!sym) continue;
    const side = String(r.side || "buy").toLowerCase();
    if (side === "dividend") continue;

    const qty = Math.abs(Number(useLots ? r.shares : r.quantity) || 0);
    const px = Math.abs(Number(useLots ? r.cost_basis_per_share : r.price) || 0);
    if (qty <= 0) continue;

    const cur = bySym.get(sym) || {
      symbol: sym,
      shares: 0,
      totalCost: 0,
      currency: inferCurrencyFromSymbol(sym, r.currency),
      accountBucket: classifyAccountBucket(r.account_label),
    };

    if (side === "sell") {
      if (cur.shares > 0) {
        const avg = cur.totalCost / cur.shares;
        const sold = Math.min(cur.shares, qty);
        cur.shares -= sold;
        cur.totalCost -= sold * avg;
      }
    } else {
      cur.shares += qty;
      cur.totalCost += qty * px;
      if (r.currency) cur.currency = inferCurrencyFromSymbol(sym, r.currency);
      if (r.account_label) cur.accountBucket = classifyAccountBucket(r.account_label);
    }
    bySym.set(sym, cur);
  }

  const positions = [];
  let totalMarketVal = 0;
  for (const p of bySym.values()) {
    if (p.shares <= 1e-8) continue;
    const avgCost = p.totalCost / p.shares;
    const q = getQuoteFromMap(quotesMap, p.symbol);
    const livePx = Number.isFinite(Number(q?.last)) && Number(q.last) > 0 ? Number(q.last) : avgCost;
    const mktVal = p.shares * livePx;
    totalMarketVal += mktVal;
    positions.push({
      symbol: p.symbol,
      name: q?.name || p.symbol,
      shares: round4(p.shares),
      avgCost: round2(avgCost),
      livePx: round2(livePx),
      mktVal: round2(mktVal),
      currency: p.currency,
      accountBucket: p.accountBucket,
      weightPct: 0,
    });
  }

  positions.sort((a, b) => b.mktVal - a.mktVal);
  for (const p of positions) {
    p.weightPct = totalMarketVal > 0 ? round2((p.mktVal / totalMarketVal) * 100) : 0;
  }

  return {
    source,
    totalMarketVal: round2(totalMarketVal),
    positions,
  };
}

/**
 * Compute portfolio concentration metrics (HHI, Effective N, Top-1/Top-3, currency & account exposure).
 */
export function computeConcentrationHealth(positions = [], options = {}) {
  const singleLimit = Number(options.singleNameLimitPct) || HEALTH_DEFAULTS.singleNameLimitPct;
  const top3Limit = Number(options.top3LimitPct) || HEALTH_DEFAULTS.top3LimitPct;

  const list = [...(positions || [])]
    .filter((p) => Number(p.mktVal) > 0)
    .sort((a, b) => Number(b.mktVal) - Number(a.mktVal));

  const totalMarketVal = list.reduce((s, p) => s + Number(p.mktVal || 0), 0);
  if (totalMarketVal <= 0 || list.length === 0) {
    return {
      positionCount: 0,
      totalMarketVal: 0,
      hhi: 0,
      effectivePositions: 0,
      top1Pct: 0,
      top1Symbol: "",
      top3Pct: 0,
      overweightPositions: [],
      currencyBreakdown: [],
      accountBreakdown: [],
      score: 100,
      band: "Empty",
    };
  }

  let hhi = 0;
  const currMap = new Map();
  const acctMap = new Map();
  const overweightPositions = [];

  for (const p of list) {
    const w = (Number(p.mktVal) / totalMarketVal) * 100;
    hhi += w * w;
    if (w > singleLimit) {
      overweightPositions.push({
        symbol: p.symbol,
        weightPct: round2(w),
        excessPct: round2(w - singleLimit),
        mktVal: round2(p.mktVal),
      });
    }
    const cur = inferCurrencyFromSymbol(p.symbol, p.currency);
    currMap.set(cur, (currMap.get(cur) || 0) + Number(p.mktVal));
    const acct = p.accountBucket || "Other";
    acctMap.set(acct, (acctMap.get(acct) || 0) + Number(p.mktVal));
  }

  const top1 = list[0];
  const top1Pct = round2((Number(top1.mktVal) / totalMarketVal) * 100);
  const top3Val = list.slice(0, 3).reduce((s, p) => s + Number(p.mktVal), 0);
  const top3Pct = round2((top3Val / totalMarketVal) * 100);
  const effectivePositions = hhi > 0 ? round2(10000 / hhi) : 0;

  const currencyBreakdown = Array.from(currMap.entries())
    .map(([currency, value]) => ({
      currency,
      value: round2(value),
      weightPct: round2((value / totalMarketVal) * 100),
    }))
    .sort((a, b) => b.value - a.value);

  const accountBreakdown = Array.from(acctMap.entries())
    .map(([bucket, value]) => ({
      bucket,
      value: round2(value),
      weightPct: round2((value / totalMarketVal) * 100),
    }))
    .sort((a, b) => b.value - a.value);

  // Purely mathematical concentration score (0-100)
  let score = 100;
  if (hhi > 2500) score -= Math.min(40, Math.round((hhi - 2500) / 150));
  else if (hhi > 1500) score -= Math.round((hhi - 1500) / 100);
  if (top1Pct > singleLimit) score -= Math.min(25, Math.round((top1Pct - singleLimit) * 0.9));
  if (top3Pct > top3Limit) score -= Math.min(20, Math.round((top3Pct - top3Limit) * 0.6));
  if (list.length < 4) score -= (4 - list.length) * 6;
  score = Math.max(10, Math.min(100, score));

  const band =
    score >= 75 ? "Balanced" : score >= 50 ? "Moderate Concentration" : "High Concentration";

  return {
    positionCount: list.length,
    totalMarketVal: round2(totalMarketVal),
    hhi: Math.round(hhi),
    effectivePositions,
    top1Pct,
    top1Symbol: top1.symbol,
    top3Pct,
    overweightPositions,
    currencyBreakdown,
    accountBreakdown,
    score,
    band,
  };
}

/**
 * Validate and normalize an option / wheel contract entry.
 */
export function normalizeOptionContract(raw = {}) {
  const symbol = String(raw.symbol || "").trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, "").slice(0, 16);
  const strategy = OPTION_STRATEGIES.includes(String(raw.strategy || "").toLowerCase())
    ? String(raw.strategy).toLowerCase()
    : "csp";
  const status = OPTION_STATUSES.includes(String(raw.status || "").toLowerCase())
    ? String(raw.status).toLowerCase()
    : "open";
  const strike = Number(raw.strike);
  const contracts = Math.max(1, Math.floor(Number(raw.contracts) || 1));
  const premiumPerShare = Math.max(0, Number(raw.premium_per_share ?? raw.premiumPerShare) || 0);
  const expiry = String(raw.expiry || "").trim().slice(0, 10);
  const openedAt = String(raw.opened_at || raw.openedAt || "").trim().slice(0, 10);
  const currency = inferCurrencyFromSymbol(symbol, raw.currency);

  const errors = [];
  if (!symbol) errors.push("Symbol is required.");
  if (!Number.isFinite(strike) || strike <= 0) errors.push("Strike price must be > 0.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) errors.push("Expiry must be YYYY-MM-DD.");

  if (errors.length > 0) {
    return { ok: false, errors, contract: null };
  }

  return {
    ok: true,
    errors: [],
    contract: {
      id: raw.id || `opt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      symbol,
      strategy,
      strike: round2(strike),
      expiry,
      contracts,
      premium_per_share: round2(premiumPerShare),
      status,
      opened_at: /^\d{4}-\d{2}-\d{2}$/.test(openedAt) ? openedAt : "",
      currency,
      account_label: String(raw.account_label || "Margin").slice(0, 48),
      notes: String(raw.notes || "").slice(0, 200),
    },
  };
}

/**
 * Evaluate open option expiries, moneyness / assignment risk, and monthly Wheel cash-flow calendar.
 */
export function computeOptionExpiryAndWheel(contracts = [], quotesMap = null, options = {}) {
  const todayIso = String(options.todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const warnDays = Number(options.expiryWarnDays) || HEALTH_DEFAULTS.expiryWarnDays;
  const urgentDays = Number(options.expiryUrgentDays) || HEALTH_DEFAULTS.expiryUrgentDays;
  const currentYear = todayIso.slice(0, 4);

  const openPositions = [];
  const monthBuckets = new Map();

  let totalWheelPremium = 0;
  let ytdWheelPremium = 0;
  let openCspCollateral = 0;
  let openCcNotional = 0;
  let expiringWithinWarn = 0;
  let urgentExpiries = 0;
  let itmShortCount = 0;

  for (const raw of contracts || []) {
    const norm = normalizeOptionContract(raw);
    if (!norm.ok) continue;
    const c = norm.contract;

    const grossPremium = round2(c.premium_per_share * 100 * c.contracts);
    const isShortWheel = c.strategy === "csp" || c.strategy === "cc";
    const monthKey = (c.expiry || c.opened_at || todayIso).slice(0, 7);

    if (isShortWheel) {
      totalWheelPremium += grossPremium;
      if (monthKey.startsWith(currentYear)) ytdWheelPremium += grossPremium;
      const b = monthBuckets.get(monthKey) || {
        month: monthKey,
        cspPremium: 0,
        ccPremium: 0,
        totalPremium: 0,
        contractCount: 0,
        openExpiringCount: 0,
      };
      if (c.strategy === "csp") b.cspPremium = round2(b.cspPremium + grossPremium);
      if (c.strategy === "cc") b.ccPremium = round2(b.ccPremium + grossPremium);
      b.totalPremium = round2(b.totalPremium + grossPremium);
      b.contractCount += c.contracts;
      if (c.status === "open") b.openExpiringCount += 1;
      monthBuckets.set(monthKey, b);
    }

    if (c.status !== "open") continue;

    const dte = daysBetweenIso(todayIso, c.expiry);
    const q = getQuoteFromMap(quotesMap, c.symbol);
    const spot = Number.isFinite(Number(q?.last)) && Number(q.last) > 0 ? Number(q.last) : null;

    let moneyness = "unknown";
    let distancePct = null;
    if (spot != null) {
      if (c.strategy === "csp" || c.strategy === "long_put") {
        distancePct = round2(((spot - c.strike) / c.strike) * 100);
        moneyness = spot < c.strike ? "ITM" : spot <= c.strike * 1.03 ? "ATM" : "OTM";
      } else {
        distancePct = round2(((c.strike - spot) / c.strike) * 100);
        moneyness = spot > c.strike ? "ITM" : spot >= c.strike * 0.97 ? "ATM" : "OTM";
      }
    }

    if (isShortWheel && moneyness === "ITM") itmShortCount += 1;

    const collateral = c.strategy === "csp" ? round2(c.strike * 100 * c.contracts) : 0;
    const ccNotional = c.strategy === "cc" ? round2(c.strike * 100 * c.contracts) : 0;
    openCspCollateral += collateral;
    openCcNotional += ccNotional;

    const holdDays = c.opened_at ? Math.max(1, daysBetweenIso(c.opened_at, c.expiry) || 30) : Math.max(1, dte || 30);
    const annualizedYieldPct =
      isShortWheel && c.strike > 0
        ? round2((c.premium_per_share / c.strike) * (365 / holdDays) * 100)
        : null;

    let urgency = "active";
    if (dte != null) {
      if (dte < 0) urgency = "expired_unsettled";
      else if (dte <= urgentDays) {
        urgency = "urgent";
        urgentExpiries += 1;
        expiringWithinWarn += 1;
      } else if (dte <= warnDays) {
        urgency = "upcoming";
        expiringWithinWarn += 1;
      }
    }

    openPositions.push({
      ...c,
      dte,
      spot: spot != null ? round2(spot) : null,
      moneyness,
      distancePct,
      grossPremium,
      collateral,
      annualizedYieldPct,
      urgency,
    });
  }

  openPositions.sort((a, b) => (a.dte ?? 99999) - (b.dte ?? 99999));

  const monthlyCalendar = Array.from(monthBuckets.values()).sort((a, b) =>
    a.month.localeCompare(b.month)
  );

  return {
    todayIso,
    openCount: openPositions.length,
    expiringWithinWarn,
    urgentExpiries,
    itmShortCount,
    totalWheelPremium: round2(totalWheelPremium),
    ytdWheelPremium: round2(ytdWheelPremium),
    openCspCollateral: round2(openCspCollateral),
    openCcNotional: round2(openCcNotional),
    openPositions,
    monthlyCalendar,
  };
}

/**
 * Build complete weekly / on-demand Portfolio Health Check report.
 */
export function buildPortfolioHealthReport({
  lots = [],
  syncedTrades = [],
  contracts = [],
  quotesMap = null,
  todayIso = new Date().toISOString().slice(0, 10),
  thresholds = {},
} = {}) {
  const cfg = { ...HEALTH_DEFAULTS, ...thresholds };
  const derived = deriveHealthPositions({ lots, syncedTrades, quotesMap });
  const concentration = computeConcentrationHealth(derived.positions, cfg);
  const optionsHealth = computeOptionExpiryAndWheel(contracts, quotesMap, {
    todayIso,
    expiryWarnDays: cfg.expiryWarnDays,
    expiryUrgentDays: cfg.expiryUrgentDays,
  });

  const alerts = [];

  for (const ow of concentration.overweightPositions) {
    alerts.push({
      severity: ow.weightPct >= cfg.singleNameLimitPct * 1.5 ? "danger" : "warn",
      code: "single_name_concentration",
      title: `${ow.symbol} is ${ow.weightPct.toFixed(1)}% of holdings (above ${cfg.singleNameLimitPct}% threshold)`,
      titleZh: `${ow.symbol} 单票占比 ${ow.weightPct.toFixed(1)}%（高于 ${cfg.singleNameLimitPct}% 阈值）`,
      detail: `Effective position count is ${concentration.effectivePositions.toFixed(1)} (HHI ${concentration.hhi}).`,
      detailZh: `当前有效分散标的数为 ${concentration.effectivePositions.toFixed(1)}（HHI ${concentration.hhi}）。`,
    });
  }

  if (concentration.positionCount >= 3 && concentration.top3Pct > cfg.top3LimitPct) {
    alerts.push({
      severity: "warn",
      code: "top3_concentration",
      title: `Top 3 holdings represent ${concentration.top3Pct.toFixed(1)}% of portfolio (threshold ${cfg.top3LimitPct}%)`,
      titleZh: `前三大持仓合计占比 ${concentration.top3Pct.toFixed(1)}%（阈值 ${cfg.top3LimitPct}%）`,
      detail: `Largest position: ${concentration.top1Symbol} (${concentration.top1Pct.toFixed(1)}%).`,
      detailZh: `最大单票为 ${concentration.top1Symbol}（${concentration.top1Pct.toFixed(1)}%）。`,
    });
  }

  for (const opt of optionsHealth.openPositions) {
    const stratLabel = opt.strategy.toUpperCase();
    if (opt.urgency === "expired_unsettled") {
      alerts.push({
        severity: "danger",
        code: "option_past_expiry",
        title: `${opt.symbol} ${stratLabel} $${opt.strike} expired on ${opt.expiry} — update status`,
        titleZh: `${opt.symbol} ${stratLabel} $${opt.strike} 已于 ${opt.expiry} 到期，请更新状态`,
        detail: `Mark as expired, assigned, or closed to keep your Wheel ledger accurate.`,
        detailZh: `请标记为已过期、被行权或已平仓，以保持 Wheel 账本准确。`,
      });
    } else if (opt.urgency === "urgent") {
      alerts.push({
        severity: opt.moneyness === "ITM" ? "danger" : "warn",
        code: "option_expiry_urgent",
        title: `${opt.symbol} ${stratLabel} $${opt.strike} expires in ${opt.dte}d (${opt.expiry})`,
        titleZh: `${opt.symbol} ${stratLabel} $${opt.strike} 距到期仅剩 ${opt.dte} 天（${opt.expiry}）`,
        detail:
          opt.spot != null
            ? `Spot $${opt.spot.toFixed(2)} (${opt.moneyness}${opt.distancePct != null ? `, ${opt.distancePct >= 0 ? "+" : ""}${opt.distancePct.toFixed(1)}% buffer` : ""}).`
            : `No live quote loaded for ${opt.symbol}; check moneyness before expiry.`,
        detailZh:
          opt.spot != null
            ? `现价 $${opt.spot.toFixed(2)}（${opt.moneyness}${opt.distancePct != null ? `，安全垫 ${opt.distancePct >= 0 ? "+" : ""}${opt.distancePct.toFixed(1)}%` : ""}）。`
            : `未加载 ${opt.symbol} 实时报价，请在到期前核对实值/虚值状态。`,
      });
    } else if ((opt.strategy === "csp" || opt.strategy === "cc") && opt.moneyness === "ITM") {
      alerts.push({
        severity: "warn",
        code: "wheel_itm_assignment_watch",
        title: `${opt.symbol} short ${stratLabel} $${opt.strike} is In-The-Money (spot $${opt.spot?.toFixed(2)})`,
        titleZh: `${opt.symbol} 卖方 ${stratLabel} $${opt.strike} 当前处于实值 ITM（现价 $${opt.spot?.toFixed(2)}）`,
        detail: `${opt.dte}d to expiry (${opt.expiry}); assignment exposure covers ${opt.contracts * 100} shares.`,
        detailZh: `距 ${opt.expiry} 到期还有 ${opt.dte} 天；对应 ${opt.contracts * 100} 股行权敞口。`,
      });
    }
  }

  return {
    generatedAt: todayIso,
    holdingsSource: derived.source,
    positions: derived.positions,
    concentration,
    options: optionsHealth,
    alerts,
  };
}

/**
 * Export Portfolio Health & Wheel Cash-Flow summary to RFC-4180 CSV.
 */
export function exportHealthReportCsv(report) {
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    "Section,Symbol,Category,Metric1,Metric2,Metric3,Currency,Notes",
  ];
  for (const p of report?.positions || []) {
    lines.push(
      [
        "Holding",
        p.symbol,
        p.accountBucket,
        p.shares,
        p.mktVal,
        `${p.weightPct}%`,
        p.currency,
        `AvgCost ${p.avgCost}`,
      ]
        .map(esc)
        .join(",")
    );
  }
  for (const o of report?.options?.openPositions || []) {
    lines.push(
      [
        "OpenOption",
        o.symbol,
        o.strategy.toUpperCase(),
        `Strike ${o.strike}`,
        `Exp ${o.expiry} (${o.dte}d)`,
        `Prem ${o.grossPremium}`,
        o.currency,
        `${o.moneyness} ${o.notes || ""}`.trim(),
      ]
        .map(esc)
        .join(",")
    );
  }
  for (const m of report?.options?.monthlyCalendar || []) {
    lines.push(
      [
        "WheelCalendar",
        m.month,
        "MonthlyPremium",
        `CSP ${m.cspPremium}`,
        `CC ${m.ccPremium}`,
        `Total ${m.totalPremium}`,
        "USD/CAD",
        `${m.contractCount} contracts`,
      ]
        .map(esc)
        .join(",")
    );
  }
  return lines.join("\n");
}
