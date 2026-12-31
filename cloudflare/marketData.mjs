import {
  buildBroadEdgeUniverse,
  discoverEdge13fInstitutions,
  fetchEdgeCompanyFilings,
  fetchEdgeInstitution13F,
  searchEdgeLiveSymbols,
} from "./secEdgar.mjs";

const UPSTREAM_LIVE_INTEL_URL =
  "https://ocelzaeagahhwmreothi.supabase.co/functions/v1/live-intel";

function parseCleanFloat(val) {
  if (val == null) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const cleaned = String(val).trim().replace(/%$/, "").replace(/,/g, "");
  if (!cleaned || cleaned === "--" || cleaned === "N/A" || cleaned === "UNCH") return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseCleanString(val) {
  if (typeof val !== "string") return null;
  const s = val.trim();
  return !s || s === "--" || s === "N/A" ? null : s;
}

const HTML_ENTITY_MAP = {
  "&amp;": "&",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

function stripHtml(raw) {
  return String(raw || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|quot|#39|nbsp);/g, (m) => HTML_ENTITY_MAP[m] || m)
    .replace(/\s+/g, " ")
    .trim();
}

export function isCryptoSymbol(sym) {
  const s = String(sym || "").toUpperCase();
  return s.endsWith("-USD") || s.endsWith("USDT");
}

export function normalizeCnbcEquitySymbol(sym) {
  const upper = String(sym || "").trim().toUpperCase();
  if (isCryptoSymbol(upper) || upper.startsWith("STRESS-")) return upper;
  if (upper.endsWith(".TO")) return `${upper.slice(0, -3)}-CA`;
  if (upper.endsWith(".V")) return `${upper.slice(0, -2)}-V`;
  if (upper.endsWith("-CA") || upper.endsWith("-V")) return upper;
  return upper.replace(/-/g, ".");
}

export function aggregateHourlyToSession4h(hourly) {
  const out = [];
  let dayBuf = [];
  let currentUtcDay = null;

  const flushDay = () => {
    for (let i = 0; i < dayBuf.length; i += 4) {
      const chunk = dayBuf.slice(i, i + 4);
      if (!chunk.length) continue;
      const first = chunk[0];
      const last = chunk[chunk.length - 1];
      let high = first.high;
      let low = first.low;
      let volume = 0;
      for (const c of chunk) {
        if (c.high > high) high = c.high;
        if (c.low < low) low = c.low;
        volume += c.volume || 0;
      }
      out.push({
        timestamp: first.timestamp,
        open: first.open,
        high: Math.max(high, first.open, last.close),
        low: Math.min(low, first.open, last.close),
        close: last.close,
        volume,
      });
    }
    dayBuf = [];
  };

  for (const c of hourly || []) {
    const sessionDay = Math.floor((c.timestamp - 18000) / 86400);
    if (currentUtcDay !== sessionDay) {
      if (dayBuf.length) flushDay();
      currentUtcDay = sessionDay;
    }
    dayBuf.push(c);
  }
  if (dayBuf.length) flushDay();
  return out;
}
export function dedupSortCandles(arr) {
  const byTs = new Map();
  for (const c of arr) {
    if (c && Number.isFinite(c.timestamp) && Number.isFinite(c.close) && c.close > 0) {
      const open = Number.isFinite(c.open) && c.open > 0 ? c.open : c.close;
      const high = Number.isFinite(c.high) && c.high > 0 ? c.high : c.close;
      const low = Number.isFinite(c.low) && c.low > 0 ? c.low : c.close;
      byTs.set(c.timestamp, {
        timestamp: c.timestamp,
        open,
        high: Math.max(high, open, c.close),
        low: Math.min(low, open, c.close),
        close: c.close,
        volume: Number.isFinite(c.volume) ? Math.max(0, c.volume) : 0,
      });
    }
  }
  return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
}

export function unflattenSvelteKitData(arr, idx = 0, depth = 0) {
  if (typeof idx === "number" && idx < 0) {
    // SvelteKit devalue sentinels: -1 = undefined, -2 = hole, -3 = NaN, -4/-5 = +/-Infinity, -6 = -0
    return idx === -1 ? undefined : null;
  }
  if (depth > 14 || typeof idx !== "number" || !Number.isInteger(idx) || idx >= arr.length) {
    return idx;
  }
  const v = arr[idx];
  if (v && typeof v === "object") {
    if (Array.isArray(v)) return v.map((item) => unflattenSvelteKitData(arr, item, depth + 1));
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = unflattenSvelteKitData(arr, val, depth + 1);
    return out;
  }
  return v;
}

export function parseAnalystNum(v) {
  if (v == null || v === "" || v === "[PRO]") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const cleaned = String(v).replace(/[,$%\s]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === "—" || cleaned === "N/A") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

async function fetchEdgeAnalystTargets(rawSymbol) {
  const symbol = String(rawSymbol || "").trim().toUpperCase();
  if (!symbol || symbol.startsWith("STRESS-") || symbol.endsWith("-USD")) {
    return { symbol, available: false, individual_ratings: [], monthly_recommendations: [] };
  }
  const slug = symbol.toLowerCase().replace(/\./g, "-");
  const hdrs = {
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Accept: "application/json,text/plain,*/*",
  };
  const [fResp, rResp] = await Promise.all([
    fetch(`https://stockanalysis.com/stocks/${encodeURIComponent(slug)}/forecast/__data.json`, {
      headers: hdrs,
      signal: AbortSignal.timeout(7000),
    }).catch(() => null),
    fetch(`https://stockanalysis.com/stocks/${encodeURIComponent(slug)}/ratings/__data.json`, {
      headers: hdrs,
      signal: AbortSignal.timeout(7000),
    }).catch(() => null),
  ]);
  if (!fResp?.ok && !rResp?.ok) {
    throw new Error(`Analyst feed unavailable (${fResp?.status || "err"}/${rResp?.status || "err"})`);
  }

  let forecastObj = {};
  if (fResp?.ok) {
    try {
      const fJson = await fResp.json();
      const node2 = fJson?.nodes?.[2]?.data;
      if (Array.isArray(node2)) forecastObj = unflattenSvelteKitData(node2, 0) || {};
    } catch (_) {}
  }
  let ratingsObj = {};
  if (rResp?.ok) {
    try {
      const rJson = await rResp.json();
      const node2 = rJson?.nodes?.[2]?.data;
      if (Array.isArray(node2)) ratingsObj = unflattenSvelteKitData(node2, 0) || {};
    } catch (_) {}
  }

  const ptObj = forecastObj.priceTargets || {};
  const targetsObj = forecastObj.targets || {};
  const curRatings = forecastObj.currentRatings || {};

  const avgTarget = parseAnalystNum(ptObj.avg) ?? parseAnalystNum(targetsObj.average);
  const medianTarget = parseAnalystNum(ptObj.median) ?? parseAnalystNum(targetsObj.median);
  const highTarget = parseAnalystNum(ptObj.high) ?? parseAnalystNum(targetsObj.high);
  const lowTarget = parseAnalystNum(ptObj.low) ?? parseAnalystNum(targetsObj.low);
  const targetCount = Number(ptObj.numPriceTargets ?? targetsObj.count ?? 0) || 0;

  const rawIndividual = [
    ...(Array.isArray(ratingsObj.ratings) ? ratingsObj.ratings : []),
    ...(Array.isArray(forecastObj.ratings) ? forecastObj.ratings : []),
  ];
  const seenRat = new Set();
  const individualRatings = [];
  for (const r of rawIndividual) {
    const firm = String(r.firm || "").trim();
    const analyst = String(r.analyst || "").trim();
    const date = String(r.date || "").trim();
    if (!firm && !analyst) continue;
    const key = `${firm}|${analyst}|${date}|${r.pt_now}`;
    if (seenRat.has(key)) continue;
    seenRat.add(key);
    const ptNow = parseAnalystNum(r.pt_now);
    const ptOld = parseAnalystNum(r.pt_old);
    const scores = r.scores || {};
    individualRatings.push({
      firm: firm || "Wall Street Desk",
      analyst: analyst || "Research Desk",
      stars: parseAnalystNum(scores.stars),
      date,
      action: String(r.action_rt || r.action_pt || "Maintains").trim(),
      rating_new: String(r.rating_new || "").trim(),
      rating_old: String(r.rating_old || "").trim() || null,
      pt_old: ptOld,
      pt_now: ptNow,
      pt_change_pct:
        ptOld != null && ptNow != null && ptOld > 0
          ? Number((((ptNow - ptOld) / ptOld) * 100).toFixed(1))
          : null,
      currency: String(r.curr || ptObj.currency || "USD"),
    });
  }
  individualRatings.sort((a, b) => b.date.localeCompare(a.date));

  const monthlyRecs = (Array.isArray(forecastObj.recommendations) ? forecastObj.recommendations : []).map(
    (m) => ({
      month: String(m.month || ""),
      strong_buy: Number(m.strongBuy || 0),
      buy: Number(m.buy || 0),
      hold: Number(m.hold || 0),
      sell: Number(m.sell || 0),
      strong_sell: Number(m.strongSell || 0),
      total: Number(m.total || 0),
    })
  );

  const targetChart = (Array.isArray(targetsObj.chart) ? targetsObj.chart : [])
    .map((pt) => ({ date: String(pt.t || ""), close: parseAnalystNum(pt.c) }))
    .filter((pt) => pt.date);

  const parseEstTable = (tbl) => {
    if (!tbl || !Array.isArray(tbl.dates)) return [];
    const lastIdx = typeof tbl.lastDate === "number" ? tbl.lastDate : -1;
    const fyArr = Array.isArray(tbl.fiscalYear) ? tbl.fiscalYear : [];
    const fqArr = Array.isArray(tbl.fiscalQuarter) ? tbl.fiscalQuarter : [];
    const revs = Array.isArray(tbl.revenue) ? tbl.revenue : [];
    const revGr = Array.isArray(tbl.revenueGrowth) ? tbl.revenueGrowth : [];
    const epsArr = Array.isArray(tbl.adjustedEps)
      ? tbl.adjustedEps
      : Array.isArray(tbl.eps)
      ? tbl.eps
      : [];
    const epsGr = Array.isArray(tbl.adjustedEpsGrowth)
      ? tbl.adjustedEpsGrowth
      : Array.isArray(tbl.epsGrowth)
      ? tbl.epsGrowth
      : [];
    const niArr = Array.isArray(tbl.netIncome) ? tbl.netIncome : [];
    const gmArr = Array.isArray(tbl.grossMargin) ? tbl.grossMargin : [];
    const fcfArr = Array.isArray(tbl.freeCashFlow) ? tbl.freeCashFlow : [];
    const dpsArr = Array.isArray(tbl.dps) ? tbl.dps : [];
    const peFwdArr = Array.isArray(tbl.peForward) ? tbl.peForward : [];
    const anArr = Array.isArray(tbl.analysts) ? tbl.analysts : [];
    const out = [];
    for (let i = 0; i < tbl.dates.length; i++) {
      const revenue = parseAnalystNum(revs[i]);
      const eps = parseAnalystNum(epsArr[i]);
      const netIncome = parseAnalystNum(niArr[i]);
      const freeCashFlow = parseAnalystNum(fcfArr[i]);
      const dps = parseAnalystNum(dpsArr[i]);
      if (revenue == null && eps == null && netIncome == null && freeCashFlow == null && dps == null) {
        continue;
      }
      const fy = fyArr[i] != null && String(fyArr[i]) !== "[PRO]" ? String(fyArr[i]) : "";
      const fq = fqArr[i] != null && String(fqArr[i]) !== "[PRO]" ? String(fqArr[i]) : "";
      const label = fq && fy ? `${fq} ${fy}` : fy ? `FY ${fy}` : String(tbl.dates[i] || "");
      out.push({
        fiscal_date: String(tbl.dates[i] || ""),
        period_label: label,
        is_estimate: lastIdx >= 0 ? i > lastIdx : false,
        revenue,
        revenue_growth_pct: parseAnalystNum(revGr[i]),
        eps,
        eps_growth_pct: parseAnalystNum(epsGr[i]),
        net_income: netIncome,
        gross_margin_pct: parseAnalystNum(gmArr[i]),
        free_cash_flow: freeCashFlow,
        dps,
        pe_forward: parseAnalystNum(peFwdArr[i]),
        analyst_count: parseAnalystNum(anArr[i]),
      });
    }
    return out;
  };

  const estRoot = forecastObj.estimates || {};
  const estTable = estRoot.table || {};
  const forwardAnnual = parseEstTable(estTable.annual);
  const forwardQuarterly = parseEstTable(estTable.quarterly);
  const parseStatNode = (node) => {
    const o = node || {};
    const current = parseAnalystNum(o.this);
    const prior = parseAnalystNum(o.last);
    const growth = parseAnalystNum(o.growth);
    if (current == null && prior == null) return null;
    return { value: current, prior, growth_pct: growth };
  };
  const annStats = estRoot.stats?.annual || {};
  const qtrStats = estRoot.stats?.quarterly || {};
  const available = avgTarget != null || individualRatings.length > 0 || monthlyRecs.length > 0;

  return {
    symbol,
    available,
    fetched_at: new Date().toISOString(),
    consensus: String(curRatings.consensus || "Evaluated"),
    consensus_score: parseAnalystNum(curRatings.score),
    price_targets: {
      average: avgTarget,
      median: medianTarget,
      high: highTarget,
      low: lowTarget,
      count: targetCount,
      updated: String(targetsObj.updated || ""),
      currency: String(ptObj.currency || targetsObj.currency || "USD"),
    },
    rating_breakdown: {
      count: Number(curRatings.count || 0),
      strong_buy: Number(curRatings.strongBuy || 0),
      buy: Number(curRatings.buy || 0),
      hold: Number(curRatings.hold || 0),
      sell: Number(curRatings.sell || 0),
      strong_sell: Number(curRatings.strongSell || 0),
    },
    monthly_recommendations: monthlyRecs,
    target_chart: targetChart,
    individual_ratings: individualRatings.slice(0, 25),
    estimate_summary: {
      eps_basis: String(estRoot.epsBasis || "normalized"),
      annual: {
        revenue_this: parseStatNode(annStats.revenueThis),
        revenue_next: parseStatNode(annStats.revenueNext),
        eps_this: parseStatNode(annStats.epsThis),
        eps_next: parseStatNode(annStats.epsNext),
      },
      quarterly: {
        revenue_this: parseStatNode(qtrStats.revenueThis),
        revenue_next: parseStatNode(qtrStats.revenueNext),
        eps_this: parseStatNode(qtrStats.epsThis),
        eps_next: parseStatNode(qtrStats.epsNext),
      },
    },
    forward_estimates: forwardAnnual.slice(-8),
    quarterly_estimates: forwardQuarterly.slice(-8),
  };
}

const MAX_KV_WRITES_PER_HOUR = 35; // 35/hr <= 840/day << 1,000/day Free-Tier KV write cap
let kvBudgetHourBucket = Math.floor(Date.now() / 3_600_000);
let kvWritesThisHour = 0;
let kvWarnedBucket = -1;

export function getKvBudgetSnapshot() {
  const curBucket = Math.floor(Date.now() / 3_600_000);
  if (curBucket !== kvBudgetHourBucket) {
    kvBudgetHourBucket = curBucket;
    kvWritesThisHour = 0;
  }
  return {
    writes_this_hour: kvWritesThisHour,
    hourly_cap: MAX_KV_WRITES_PER_HOUR,
    daily_free_limit: 1000,
    edge_cache_only_fallback: kvWritesThisHour >= MAX_KV_WRITES_PER_HOUR,
  };
}

function tryConsumeKvWriteSlot(onWarn = null) {
  const curBucket = Math.floor(Date.now() / 3_600_000);
  if (curBucket !== kvBudgetHourBucket) {
    kvBudgetHourBucket = curBucket;
    kvWritesThisHour = 0;
  }
  if (kvWritesThisHour >= MAX_KV_WRITES_PER_HOUR) {
    return false;
  }
  kvWritesThisHour += 1;
  if (kvWritesThisHour >= Math.floor(MAX_KV_WRITES_PER_HOUR * 0.8) && kvWarnedBucket !== curBucket) {
    kvWarnedBucket = curBucket;
    console.warn(
      JSON.stringify({
        event: "kv_write_budget_warning",
        writes_this_hour: kvWritesThisHour,
        hourly_cap: MAX_KV_WRITES_PER_HOUR,
        action: "approaching_free_tier_guardrail",
      })
    );
    if (typeof onWarn === "function") {
      try {
        onWarn({
          writes_this_hour: kvWritesThisHour,
          hourly_cap: MAX_KV_WRITES_PER_HOUR,
        });
      } catch (_) {}
    }
  }
  return true;
}

export async function fetchCachedIntel(env, ctx, action, searchParams, onBudgetWarn = null) {
  const q = (searchParams.get("q") || "").trim();
  const cik = (searchParams.get("cik") || "").trim();
  const category = (searchParams.get("category") || "all_recent").trim();
  const page = Math.max(0, Math.min(20, Number(searchParams.get("page")) || 0));
  const days = Math.max(30, Math.min(1825, Number(searchParams.get("days")) || 365));
  const limit = Math.max(10, Math.min(40, Number(searchParams.get("limit")) || 25));

  let kvKey = `intel:v2:${action}`;
  let kvTtl = 600;
  let edgeMaxAge = 300;

  if (action === "institution_13f") {
    const cleanCik = cik.replace(/\D/g, "").padStart(10, "0");
    kvKey = `13f:v3:${cleanCik}:${limit}`;
    kvTtl = 86400; // 24h in Workers KV for quarterly SEC Form 13F-HR XML tables + full-book QoQ diff
    edgeMaxAge = 3600;
  } else if (action === "company_filings") {
    const symKey = (searchParams.get("symbol") || cik || q || "").trim().toUpperCase();
    kvKey = `co_filings:v2:${symKey}`;
    kvTtl = 3600;
    edgeMaxAge = 900;
  } else if (action === "xbrl_financials") {
    const symKey = (searchParams.get("symbol") || cik || q || "").trim().toUpperCase();
    kvKey = `xbrl:v2:${symKey}`;
    kvTtl = 604800; // 7 days in KV (multi-decade SEC GAAP facts)
    edgeMaxAge = 86400;
  } else if (action === "analyst_targets") {
    const symKey = (searchParams.get("symbol") || q || "").trim().toUpperCase();
    kvKey = `analyst:v2:${symKey}`;
    kvTtl = 21600; // 6 hours in KV
    edgeMaxAge = 3600;
  } else if (action === "insider_flow") {
    const symKey = (searchParams.get("symbol") || cik || q || "").trim().toUpperCase();
    kvKey = `insider:v1:${symKey}`;
    kvTtl = 43200; // 12 hours in KV
    edgeMaxAge = 3600;
  } else if (action === "reverse_13f") {
    const symKey = (searchParams.get("symbol") || cik || q || "").trim().toUpperCase();
    kvKey = `rev13f:v1:${symKey}`;
    kvTtl = 86400;
    edgeMaxAge = 3600;
  } else if (action === "discover_institutions") {
    kvKey = `13f_disc:v3:${category.toLowerCase()}:${q.toLowerCase() || "recent"}:p${page}:d${days}`;
    kvTtl = category === "superstar_funds" && !q ? 43200 : 1800;
    edgeMaxAge = category === "superstar_funds" && !q ? 14400 : 600;
  } else if (action === "universe") {
    kvKey = "universe:v7";
    kvTtl = 1800;
    edgeMaxAge = 600;
  } else if (action === "search") {
    kvKey = `sym_search:v2:${q.toLowerCase()}`;
    kvTtl = 600;
    edgeMaxAge = 300;
  }

  const cacheReq = new Request(
    `https://edge-cache.oxidequant.internal/${encodeURIComponent(kvKey)}`,
    { method: "GET" }
  );

  try {
    const cachedResp = await caches.default.match(cacheReq);
    if (cachedResp) {
      const json = await cachedResp.json();
      return { data: json, status: 200, cacheStatus: "HIT-EDGE-CACHE", kvKey };
    }
  } catch (_) {}

  if (env.OXIDE_INTEL_KV) {
    try {
      const kvVal = await env.OXIDE_INTEL_KV.get(kvKey, "json");
      if (kvVal && typeof kvVal === "object" && !kvVal.error) {
        const toCache = new Response(JSON.stringify(kvVal), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${edgeMaxAge}`,
          },
        });
        if (ctx) ctx.waitUntil(caches.default.put(cacheReq, toCache));
        else await caches.default.put(cacheReq, toCache).catch(() => {});
        return { data: kvVal, status: 200, cacheStatus: "HIT-KV", kvKey };
      }
    } catch (_) {}
  }

  let data = null;
  let status = 200;

  try {
    if (action === "analyst_targets") {
      data = await fetchEdgeAnalystTargets(searchParams.get("symbol") || q || "");
    } else if (
      action === "xbrl_financials" ||
      action === "insider_flow" ||
      action === "reverse_13f"
    ) {
      // Heavy 5-25MB SEC XBRL parsing & multi-XML Form 4 distillation run on Supabase Edge Function
      // (2,000ms Free CPU) and are cached for 12h-7d in Cloudflare Edge Cache + KV (<1ms CF CPU).
      const upstreamUrl = new URL(UPSTREAM_LIVE_INTEL_URL);
      upstreamUrl.searchParams.set("action", action);
      const sym = (searchParams.get("symbol") || "").trim();
      if (sym) upstreamUrl.searchParams.set("symbol", sym);
      if (q) upstreamUrl.searchParams.set("q", q);
      if (cik) upstreamUrl.searchParams.set("cik", cik);
      const resp = await fetch(upstreamUrl.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(18_000),
      });
      status = resp.status;
      data = await resp.json();
    } else if (action === "discover_institutions") {
      data = await discoverEdge13fInstitutions(env, searchParams);
    } else if (action === "institution_13f") {
      data = await fetchEdgeInstitution13F(env, cik, limit);
    } else if (action === "company_filings") {
      data = await fetchEdgeCompanyFilings(
        env,
        searchParams.get("symbol") || cik || q
      );
    } else if (action === "search") {
      data = await searchEdgeLiveSymbols(env, q);
    } else {
      data = await buildBroadEdgeUniverse(env);
    }
  } catch (edgeErr) {
    try {
      const upstreamUrl = new URL(UPSTREAM_LIVE_INTEL_URL);
      upstreamUrl.searchParams.set("action", action);
      const sym = (searchParams.get("symbol") || "").trim();
      if (sym) upstreamUrl.searchParams.set("symbol", sym);
      if (q) upstreamUrl.searchParams.set("q", q);
      if (cik) upstreamUrl.searchParams.set("cik", cik);
      if (category) upstreamUrl.searchParams.set("category", category);
      if (page) upstreamUrl.searchParams.set("page", String(page));
      if (days) upstreamUrl.searchParams.set("days", String(days));
      if (limit) upstreamUrl.searchParams.set("limit", String(limit));
      const resp = await fetch(upstreamUrl.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      status = resp.status;
      data = await resp.json();
    } catch (_) {
      status = 502;
      data = { error: "upstream_intel_unavailable" };
    }
  }

  if (status === 200 && data && !data.error) {
    const toCache = new Response(JSON.stringify(data), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${edgeMaxAge}`,
      },
    });
    const writes = [caches.default.put(cacheReq, toCache).catch(() => {})];
    // Free-tier KV write budget (1,000/day): persist canonical universe, superstar 13F roster, 13F filings, company filings, XBRL, and insider summaries in KV
    const shouldPersistKv =
      action === "universe" ||
      (action === "discover_institutions" && category === "superstar_funds" && !q && page === 0) ||
      action === "institution_13f" ||
      action === "company_filings" ||
      action === "xbrl_financials" ||
      action === "insider_flow";
    if (
      shouldPersistKv &&
      env.OXIDE_INTEL_KV &&
      String(env.OXIDE_ENV || "") !== "preview" &&
      tryConsumeKvWriteSlot(onBudgetWarn)
    ) {
      writes.push(
        env.OXIDE_INTEL_KV.put(kvKey, JSON.stringify(data), {
          expirationTtl: kvTtl,
        }).catch(() => {})
      );
    }
    if (ctx) {
      ctx.waitUntil(Promise.all(writes));
    } else {
      await Promise.all(writes);
    }
  }

  return { data, status, cacheStatus: "MISS", kvKey };
}

function aggregateBucketedCandles(candles, bucketSec) {
  const byBucket = new Map();
  for (const c of candles) {
    const b = Math.floor(c.timestamp / bucketSec) * bucketSec;
    const cur = byBucket.get(b);
    if (!cur) {
      byBucket.set(b, { ...c, timestamp: b });
    } else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume || 0;
    }
  }
  return Array.from(byBucket.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function toCoinMetricsCnbcSymbol(upper) {
  const base = upper.endsWith("-USD")
    ? upper.slice(0, -4)
    : upper.endsWith("USDT")
    ? upper.slice(0, -4)
    : upper.split("-")[0];
  return `${base}.CM=`;
}

async function fetchCnbcHarmonyCandles(cnbcSym, effectiveTf, safeLimit) {
  const iv =
    effectiveTf === "15m"
      ? "5M"
      : effectiveTf === "1h" || effectiveTf === "4h"
      ? "60M"
      : effectiveTf === "1w"
      ? "1W"
      : "1D";
  const fmtStamp = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
  let startStr;
  if (effectiveTf === "1d" && safeLimit >= 5_000) {
    startStr = "19700101000000";
  } else if (effectiveTf === "1w" && safeLimit >= 1_500) {
    startStr = "19700101000000";
  } else {
    const lookbackDays =
      effectiveTf === "15m"
        ? Math.min(95, Math.max(25, Math.ceil(safeLimit / 24)))
        : effectiveTf === "1h" || effectiveTf === "4h"
        ? 365
        : effectiveTf === "1w"
        ? Math.min(20_000, Math.max(1825, safeLimit * 8))
        : Math.min(20_000, Math.max(540, Math.ceil((safeLimit * 375) / 240)));
    const startMs = Math.max(0, Date.now() - lookbackDays * 86400_000);
    startStr = `${fmtStamp(new Date(startMs))}000000`;
  }
  const endStr = `${fmtStamp(new Date(Date.now() + 86400_000))}235959`;
  const resp = await fetch(
    `https://ts-api.cnbc.com/harmony/app/bars/${encodeURIComponent(
      cnbcSym
    )}/${iv}/${startStr}/${endStr}/adjusted/EST5EDT.json`,
    {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/126 Safari/537.36",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(14_000),
    }
  );
  if (!resp.ok) return null;
  const json = await resp.json();
  const bd = json.barData || {};
  let candles = dedupSortCandles(
    (bd.priceBars || [])
      .map((b) => ({
        timestamp: Math.floor(Number(b.tradeTimeinMills) / 1000),
        open: parseFloat(b.open),
        high: parseFloat(b.high),
        low: parseFloat(b.low),
        close: parseFloat(b.close),
        volume: parseFloat(b.volume || 0),
      }))
      .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestamp))
  );
  if (effectiveTf === "15m") {
    candles = aggregateBucketedCandles(candles, 900);
  } else if (effectiveTf === "4h") {
    candles = aggregateHourlyToSession4h(candles);
  }
  candles = candles.slice(-safeLimit);
  if (candles.length < 35) return null;
  return { companyName: bd.companyName || "", candles };
}

export async function loadEdgeMarketCandles(
  wasm,
  symbol,
  timeframe = "1d",
  limit = 2520,
  seed = 0,
  ctx = null,
  env = null,
  skipEdgeCache = false
) {
  const safeLimit = Math.max(60, Math.min(12_000, Number(limit) || 2_520));
  const upper = String(symbol || "").trim().toUpperCase() || "STRESS-REGIME";
  const nowSec = Math.floor(Date.now() / 1000);

  if (upper.startsWith("STRESS-")) {
    const candles = JSON.parse(
      wasm.wasm_generate_stress_candles_json(upper, timeframe, safeLimit, seed || 0, nowSec)
    );
    return {
      symbol: upper,
      timeframe,
      source: "Controlled Multi-Regime Stress Scenario",
      candles,
    };
  }

  const cacheReq = skipEdgeCache
    ? null
    : new Request(
        `https://edge-cache.oxidequant.internal/ohlcv/v4/${encodeURIComponent(upper)}/${timeframe}/${safeLimit}`
      );
  if (cacheReq) {
    try {
      const hit = await caches.default.match(cacheReq);
      if (hit) return await hit.json();
    } catch (_) {}
  }

  let dataset = null;

  if (isCryptoSymbol(upper)) {
    const pair = upper.endsWith("-USD") ? `${upper.slice(0, -4)}USDT` : upper.replace("-", "");
    const interval =
      timeframe === "15m"
        ? "15m"
        : timeframe === "1h"
        ? "1h"
        : timeframe === "4h"
        ? "4h"
        : timeframe === "1w"
        ? "1w"
        : "1d";
    try {
      const maxPages = Math.min(6, Math.max(1, Math.ceil(safeLimit / 1000)));
      const collected = [];
      let cursorEndMs = null;

      for (let page = 0; page < maxPages; page++) {
        const remaining = safeLimit - collected.length;
        if (remaining <= 0) break;
        const pageLim = Math.min(1000, Math.max(200, remaining));
        let bUrl = `https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${pageLim}`;
        if (cursorEndMs != null) bUrl += `&endTime=${cursorEndMs}`;

        let rows = null;
        try {
          const resp = await fetch(bUrl, { signal: AbortSignal.timeout(6_500) });
          if (resp.ok) rows = await resp.json();
        } catch (_) {
          break;
        }
        if (!Array.isArray(rows) || rows.length === 0) break;
        for (const r of rows) {
          collected.push({
            timestamp: Math.floor(Number(r[0]) / 1000),
            open: parseFloat(r[1]),
            high: parseFloat(r[2]),
            low: parseFloat(r[3]),
            close: parseFloat(r[4]),
            volume: parseFloat(r[5]),
          });
        }
        const firstMs = Number(rows[0]?.[0]);
        if (!Number.isFinite(firstMs) || rows.length < pageLim) break;
        cursorEndMs = firstMs - 1;
      }

      const candles = dedupSortCandles(collected).slice(-safeLimit);
      if (candles.length >= 40) {
        dataset = {
          symbol: upper,
          timeframe,
          source: "Binance Vision Spot Market Feed",
          candles,
        };
      }
    } catch (_) {}

    if (!dataset && upper.includes("-")) {
      try {
        const gran =
          timeframe === "15m"
            ? 900
            : timeframe === "1h" || timeframe === "4h"
            ? 3600
            : 86400;
        const fetchTarget = timeframe === "4h" ? safeLimit * 4 : safeLimit;
        const batches = Math.min(8, Math.max(1, Math.ceil(fetchTarget / 300)));
        const nowMs = Date.now();
        const batchIndices = Array.from({ length: batches }, (_, idx) => idx);
        const rawRows = [];

        const fetchOneCoinbaseBatch = async (b) => {
          try {
            const endIso = new Date(nowMs - b * 300 * gran * 1000).toISOString();
            const startIso = new Date(nowMs - (b + 1) * 300 * gran * 1000).toISOString();
            const resp = await fetch(
              `https://api.exchange.coinbase.com/products/${encodeURIComponent(
                upper
              )}/candles?granularity=${gran}&start=${encodeURIComponent(
                startIso
              )}&end=${encodeURIComponent(endIso)}`,
              {
                headers: {
                  "User-Agent":
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/126 Safari/537.36",
                  Accept: "application/json",
                },
                signal: AbortSignal.timeout(6_000),
              }
            );
            if (!resp.ok) return [];
            const rows = await resp.json();
            return Array.isArray(rows) ? rows : [];
          } catch (_) {
            return [];
          }
        };

        // Always fetch batch 0 (most recent live 300 bars) first so historical backfill never starves current prices
        const latestBatch = await fetchOneCoinbaseBatch(0);
        if (latestBatch.length > 0) {
          rawRows.push(...latestBatch);
          for (let w = 1; w < batchIndices.length; w += 2) {
            const slice = batchIndices.slice(w, w + 2);
            const waveResults = await Promise.all(slice.map(fetchOneCoinbaseBatch));
            let gotAny = false;
            for (const rows of waveResults) {
              if (rows.length > 0) {
                rawRows.push(...rows);
                gotAny = true;
              }
            }
            if (!gotAny) break;
          }
        }

        let candles = dedupSortCandles(
          rawRows.map((r) => ({
            timestamp: Number(r[0]),
            low: Number(r[1]),
            high: Number(r[2]),
            open: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
          }))
        );
        if (timeframe === "4h") {
          candles = aggregateBucketedCandles(candles, 14_400);
        } else if (timeframe === "1w") {
          candles = aggregateBucketedCandles(candles, 604_800);
        }
        candles = candles.slice(-safeLimit);
        if (candles.length >= 35) {
          dataset = {
            symbol: upper,
            timeframe,
            source: "Coinbase Exchange Live Spot Feed",
            candles,
          };
        }
      } catch (_) {}
    }

    // Coin Metrics Institutional Reference Feed (<BASE>.CM=):
    // 1) Serves as geo-unrestricted live fallback on North American Edge PoPs, AND
    // 2) Backfills pre-exchange genesis history (e.g. 2010–2017 Bitcoin) when multi-decade history is requested.
    const latestDatasetTs = dataset?.candles?.[dataset.candles.length - 1]?.timestamp || 0;
    const isStaleTail = dataset && nowSec - latestDatasetTs > 5 * 86_400;
    const wantDeepHistory =
      isStaleTail ||
      (timeframe === "1d" && safeLimit > 2_500 && (!dataset || dataset.candles.length < Math.min(safeLimit, 4_000))) ||
      (timeframe === "1w" && safeLimit > 450 && (!dataset || dataset.candles.length < Math.min(safeLimit, 700)));
    if (!dataset || wantDeepHistory) {
      try {
        const cmRes = await fetchCnbcHarmonyCandles(
          toCoinMetricsCnbcSymbol(upper),
          timeframe,
          safeLimit
        );
        if (cmRes && cmRes.candles.length >= 35) {
          if (dataset && dataset.candles.length >= 40) {
            const earliestExchangeTs = dataset.candles[0].timestamp;
            const latestExchangeTs = dataset.candles[dataset.candles.length - 1].timestamp;
            const backfill = cmRes.candles.filter((c) => c.timestamp < earliestExchangeTs - 43_200);
            const forwardFill = cmRes.candles.filter((c) => c.timestamp > latestExchangeTs + 43_200);
            if (backfill.length > 0 || forwardFill.length > 0) {
              dataset = {
                symbol: upper,
                timeframe,
                source: `${dataset.source} + Coin Metrics Historical Archive`,
                candles: dedupSortCandles([
                  ...backfill,
                  ...dataset.candles,
                  ...forwardFill,
                ]).slice(-safeLimit),
              };
            }
          } else {
            const prefix = cmRes.companyName ? `${cmRes.companyName} · ` : "";
            dataset = {
              symbol: upper,
              timeframe,
              source: `${prefix}Live Spot Reference Feed`,
              candles: cmRes.candles,
            };
          }
        }
      } catch (_) {}
    }
  } else {
    // Server-side key only; user-supplied keys are never accepted.
    const tdKey = String(env?.TWELVE_DATA_API_KEY || "").trim();
    if (tdKey) {
      try {
        const cleanSym = normalizeCnbcEquitySymbol(upper);
        const tdIv =
          timeframe === "15m"
            ? "15min"
            : timeframe === "1h"
            ? "1h"
            : timeframe === "4h"
            ? "4h"
            : timeframe === "1w"
            ? "1week"
            : "1day";
        const tdResp = await fetch(
          `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(
            cleanSym
          )}&interval=${tdIv}&outputsize=${Math.min(5000, safeLimit)}&apikey=${encodeURIComponent(
            tdKey
          )}`,
          { signal: AbortSignal.timeout(9_000) }
        );
        if (tdResp.ok) {
          const tdJson = await tdResp.json();
          if (Array.isArray(tdJson?.values) && tdJson.values.length >= 35) {
            const candles = dedupSortCandles(
              tdJson.values.map((v) => ({
                timestamp: Math.floor(
                  Date.parse(
                    v.datetime.includes(" ") ? `${v.datetime}Z` : `${v.datetime}T00:00:00Z`
                  ) / 1000
                ),
                open: parseFloat(v.open),
                high: parseFloat(v.high),
                low: parseFloat(v.low),
                close: parseFloat(v.close),
                volume: parseFloat(v.volume || 0),
              }))
            ).slice(-safeLimit);
            if (candles.length >= 35) {
              dataset = {
                symbol: upper,
                timeframe,
                source: "Twelve Data Live Adjusted Feed",
                candles,
              };
            }
          }
        }
      } catch (_) {}
    }

    if (!dataset) {
      try {
        const cnbcSym = normalizeCnbcEquitySymbol(upper);
        const isMutualFund = upper.length === 5 && upper.endsWith("X");
        const effectiveTf = isMutualFund && timeframe !== "1w" ? "1d" : timeframe;
        const eqRes = await fetchCnbcHarmonyCandles(cnbcSym, effectiveTf, safeLimit);
        if (eqRes) {
          const name = eqRes.companyName ? `${eqRes.companyName} · ` : "";
          dataset = {
            symbol: upper,
            timeframe: effectiveTf,
            source: `${name}Live Split/Dividend-Adjusted Feed`,
            candles: eqRes.candles,
          };
        }
      } catch (_) {}
    }
  }

  if (!dataset) {
    const fallback = JSON.parse(
      wasm.wasm_generate_stress_candles_json(upper, timeframe, safeLimit, seed || 0, nowSec)
    );
    dataset = {
      symbol: upper,
      timeframe,
      source: "Controlled Fallback Series (Upstream Unreachable)",
      candles: fallback,
    };
  } else if (cacheReq) {
    const ttlSec = timeframe === "1d" || timeframe === "1w" ? 120 : 45;
    const cachePut = caches.default
      .put(
        cacheReq,
        new Response(JSON.stringify(dataset), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${ttlSec}`,
          },
        })
      )
      .catch(() => {});
    if (ctx) ctx.waitUntil(cachePut);
    else await cachePut;
  }

  return dataset;
}

export async function fetchLiveSpotQuote(symbol) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-")) return null;

  if (isCryptoSymbol(upper)) {
    try {
      const cb = await fetch(
        `https://api.exchange.coinbase.com/products/${encodeURIComponent(upper)}/ticker`,
        {
          headers: { "User-Agent": "OxideQuant-Autonomous-DO/4.3" },
          signal: AbortSignal.timeout(5_000),
        }
      );
      if (cb.ok) {
        const j = await cb.json();
        const p = parseFloat(j.price);
        if (Number.isFinite(p) && p > 0) return p;
      }
    } catch (_) {}

    try {
      const pair = upper.endsWith("-USD") ? `${upper.slice(0, -4)}USDT` : upper.replace("-", "");
      const bn = await fetch(
        `https://data-api.binance.vision/api/v3/ticker/price?symbol=${encodeURIComponent(pair)}`,
        { signal: AbortSignal.timeout(5_000) }
      );
      if (bn.ok) {
        const j = await bn.json();
        const p = parseFloat(j.price);
        if (Number.isFinite(p) && p > 0) return p;
      }
    } catch (_) {}
    return null;
  }

  try {
    const cnbcSym = normalizeCnbcEquitySymbol(upper);
    const resp = await fetch(
      `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        cnbcSym
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json`,
      { signal: AbortSignal.timeout(5_000) }
    );
    if (resp.ok) {
      const json = await resp.json();
      const q = json?.FormattedQuoteResult?.FormattedQuote?.[0];
      const p = parseCleanFloat(q?.last);
      if (p != null && p > 0) return p;
    }
  } catch (_) {}
  return null;
}

/**
 * Lightweight 5-second Edge-cached real-time quote endpoint (0 KV reads, 0 KV writes).
 * Equities/ETFs: live CNBC NASDAQ Last Sale + Pre/After-Hours + session OHLCV.
 * Crypto: live Coinbase Exchange spot ticker (with Binance 24h fallback).
 */
export async function fetchEdgeLiveQuote(symbol, ctx = null) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-")) {
    return { symbol: upper, available: false };
  }

  const cacheReq = new Request(
    `https://edge-cache.oxidequant.internal/live-quote/v1/${encodeURIComponent(upper)}`
  );
  try {
    const hit = await caches.default.match(cacheReq);
    if (hit) {
      const cached = await hit.json();
      return { ...cached, cache_hit: true };
    }
  } catch (_) {}

  let payload = null;

  if (isCryptoSymbol(upper)) {
    try {
      const pair = upper.endsWith("-USD") ? `${upper.slice(0, -4)}USDT` : upper.replace("-", "");
      const bn = await fetch(
        `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(pair)}`,
        { signal: AbortSignal.timeout(4_500) }
      );
      if (bn.ok) {
        const j = await bn.json();
        const last = parseCleanFloat(j?.lastPrice);
        if (last != null && last > 0) {
          payload = {
            symbol: upper,
            available: true,
            last,
            change: parseCleanFloat(j?.priceChange),
            change_pct: parseCleanFloat(j?.priceChangePercent),
            open: parseCleanFloat(j?.openPrice),
            high: parseCleanFloat(j?.highPrice),
            low: parseCleanFloat(j?.lowPrice),
            prev_close: parseCleanFloat(j?.prevClosePrice),
            volume: parseCleanFloat(j?.volume),
            market_status: "LIVE_24_7",
            last_time: new Date().toISOString(),
            extended_last: null,
            extended_change: null,
            extended_change_pct: null,
            extended_type: null,
            source: "Binance Spot",
          };
        }
      }
    } catch (_) {}

    if (!payload) {
      try {
        const [cbRes, statsRes] = await Promise.all([
          fetch(`https://api.exchange.coinbase.com/products/${encodeURIComponent(upper)}/ticker`, {
            headers: { "User-Agent": "OxideQuant-Live-Quote/6.8" },
            signal: AbortSignal.timeout(4_500),
          }),
          fetch(`https://api.exchange.coinbase.com/products/${encodeURIComponent(upper)}/stats`, {
            headers: { "User-Agent": "OxideQuant-Live-Quote/6.8" },
            signal: AbortSignal.timeout(4_500),
          }).catch(() => null),
        ]);
        if (cbRes.ok) {
          const j = await cbRes.json();
          const st = statsRes?.ok ? await statsRes.json().catch(() => ({})) : {};
          const last = parseCleanFloat(j?.price);
          if (last != null && last > 0) {
            const open = parseCleanFloat(st?.open);
            const change = open != null && open > 0 ? last - open : null;
            const changePct = open != null && open > 0 ? ((last - open) / open) * 100 : null;
            payload = {
              symbol: upper,
              available: true,
              last,
              change: change != null ? Number(change.toFixed(4)) : null,
              change_pct: changePct != null ? Number(changePct.toFixed(2)) : null,
              open: open ?? null,
              high: parseCleanFloat(st?.high),
              low: parseCleanFloat(st?.low),
              prev_close: open ?? null,
              volume: parseCleanFloat(j?.volume ?? st?.volume),
              market_status: "LIVE_24_7",
              last_time: j?.time || new Date().toISOString(),
              extended_last: null,
              extended_change: null,
              extended_change_pct: null,
              extended_type: null,
              source: "Coinbase Spot",
            };
          }
        }
      } catch (_) {}
    }
  } else {
    try {
      const cnbcSym = normalizeCnbcEquitySymbol(upper);
      const resp = await fetch(
        `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
          cnbcSym
        )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json`,
        {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(5_000),
        }
      );
      if (resp.ok) {
        const json = await resp.json();
        const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
        const q = Array.isArray(rawFq) ? rawFq[0] : rawFq;
        const last = parseCleanFloat(q?.last);
        if (last != null && last > 0) {
          const ext = q?.ExtendedMktQuote || {};
          const prevClose = parseCleanFloat(q?.previous_day_closing);
          const rawChange = parseCleanFloat(q?.change);
          const rawChangePct = parseCleanFloat(q?.change_pct);
          const change =
            rawChange != null
              ? rawChange
              : prevClose != null && prevClose > 0
              ? Number((last - prevClose).toFixed(4))
              : null;
          const changePct =
            rawChangePct != null
              ? rawChangePct
              : prevClose != null && prevClose > 0
              ? Number((((last - prevClose) / prevClose) * 100).toFixed(2))
              : null;
          payload = {
            symbol: upper,
            available: true,
            last,
            change,
            change_pct: changePct,
            open: parseCleanFloat(q?.open),
            high: parseCleanFloat(q?.high),
            low: parseCleanFloat(q?.low),
            prev_close: prevClose,
            volume: parseCleanFloat(q?.volume),
            market_status: parseCleanString(q?.curmktstatus) || "CLOSED",
            last_time: parseCleanString(q?.last_time) || new Date().toISOString(),
            extended_last: parseCleanFloat(ext?.last),
            extended_change: parseCleanFloat(ext?.change),
            extended_change_pct: parseCleanFloat(ext?.change_pct),
            extended_type: parseCleanString(ext?.type),
            source: parseCleanString(q?.source) || "Live Exchange",
          };
        }
      }
    } catch (_) {}
  }

  if (!payload) {
    return { symbol: upper, available: false };
  }

  const ttlSec = payload.market_status === "CLOSED" ? 30 : 5;
  const cachePut = caches.default
    .put(
      cacheReq,
      new Response(JSON.stringify(payload), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${ttlSec}`,
        },
      })
    )
    .catch(() => {});
  if (ctx) ctx.waitUntil(cachePut);
  else await cachePut;

  return { ...payload, cache_hit: false };
}

function mapCnbcQuoteToFundamental(symbol, q) {
  const ev = q?.EventData || {};
  const ext = q?.ExtendedMktQuote || {};
  return {
    symbol,
    name: parseCleanString(q?.name),
    last: parseCleanFloat(q?.last),
    change_pct: parseCleanFloat(q?.change_pct),
    security_subtype: parseCleanString(q?.subType),
    exchange: parseCleanString(q?.exchange),
    market_cap_view: parseCleanString(q?.mktcapView) || parseCleanString(q?.mktcap),
    trailing_pe: parseCleanFloat(q?.pe),
    forward_pe: parseCleanFloat(q?.fpe),
    trailing_eps: parseCleanFloat(q?.eps),
    forward_eps: parseCleanFloat(q?.feps),
    price_to_sales: parseCleanFloat(q?.psales),
    forward_price_to_sales: parseCleanFloat(q?.fpsales),
    revenue_ttm: parseCleanString(q?.revenuettm),
    gross_margin_pct: parseCleanFloat(q?.GROSMGNTTM),
    net_margin_pct: parseCleanFloat(q?.NETPROFTTM),
    roe_pct: parseCleanFloat(q?.ROETTM),
    debt_to_equity_pct: parseCleanFloat(q?.DEBTEQTYQ),
    dividend_yield_pct: parseCleanFloat(q?.dividendyield),
    beta: parseCleanFloat(q?.beta),
    high_52w: parseCleanFloat(q?.yrhiprice),
    low_52w: parseCleanFloat(q?.yrloprice),
    next_earnings_date: parseCleanString(ev.next_earnings_date),
    div_ex_date: parseCleanString(ev.div_ex_date),
    market_status: parseCleanString(q?.curmktstatus),
    extended_last: parseCleanFloat(ext?.last),
    extended_change_pct: parseCleanFloat(ext?.change_pct),
    extended_type: parseCleanString(ext?.type),
    price_to_book: parseCleanFloat(q?.pricetobook),
    roa_pct: parseCleanFloat(q?.ROATTM || q?.ROA),
    current_ratio: parseCleanFloat(q?.curratio),
    dividend_per_share: parseCleanFloat(q?.dividend),
    ebitda_ttm: parseCleanString(q?.ebitda),
  };
}

export async function fetchEdgeBatchFundamentals(symbols) {
  const out = new Map();
  const aliasToOrig = new Map();
  const querySyms = [];

  for (const raw of symbols || []) {
    const upper = String(raw || "").trim().toUpperCase();
    if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) continue;
    const cnbcSym = normalizeCnbcEquitySymbol(upper);
    if (!aliasToOrig.has(cnbcSym)) {
      aliasToOrig.set(cnbcSym, []);
      querySyms.push(cnbcSym);
    }
    aliasToOrig.get(cnbcSym).push(upper);
  }

  for (let i = 0; i < querySyms.length; i += 25) {
    const chunk = querySyms.slice(i, i + 25);
    try {
      const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        chunk.join("|")
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
      const resp = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(7_000),
      });
      if (!resp.ok) continue;
      const json = await resp.json();
      const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
      const list = Array.isArray(rawFq) ? rawFq : rawFq ? [rawFq] : [];
      for (const q of list) {
        const qSym = String(q?.symbol ?? "").trim().toUpperCase();
        if (!qSym) continue;
        for (const orig of aliasToOrig.get(qSym) || []) {
          out.set(orig, mapCnbcQuoteToFundamental(orig, q));
        }
        if (!out.has(qSym)) {
          out.set(qSym, mapCnbcQuoteToFundamental(qSym, q));
        }
      }
    } catch (_) {}
  }

  return out;
}

export async function fetchEdgeFundamentals(symbol, ctx = null) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-") || isCryptoSymbol(upper)) {
    return { symbol: upper };
  }
  const cacheReq = new Request(
    `https://edge-cache.oxidequant.internal/fund/${encodeURIComponent(upper)}`
  );
  try {
    const hit = await caches.default.match(cacheReq);
    if (hit) return await hit.json();
  } catch (_) {}

  try {
    const batch = await fetchEdgeBatchFundamentals([upper]);
    const snap = batch.get(upper);
    if (snap) {
      const cachePut = caches.default
        .put(
          cacheReq,
          new Response(JSON.stringify(snap), {
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "public, max-age=120",
            },
          })
        )
        .catch(() => {});
      if (ctx) ctx.waitUntil(cachePut);
      else await cachePut;
      return snap;
    }
  } catch (_) {}
  return { symbol: upper };
}

export async function fetchEdgeNews(symbol, companyName = "", ctx = null) {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper || upper.startsWith("STRESS-")) return [];
  const cacheReq = new Request(
    `https://edge-cache.oxidequant.internal/news/${encodeURIComponent(upper)}`
  );
  try {
    const hit = await caches.default.match(cacheReq);
    if (hit) return await hit.json();
  } catch (_) {}

  const shortWords = String(companyName || "").split(/\s+/).slice(0, 2).join(" ");
  const queryTerm =
    upper.length <= 2 || (upper.length === 5 && upper.endsWith("X"))
      ? `${upper} ${shortWords}`.trim()
      : upper.replace("-USD", " crypto");

  const articles = [];
  try {
    const qUrl = `https://api.queryly.com/cnbc/json.aspx?queryly_key=31a35d40a9a64ab3&query=${encodeURIComponent(
      queryTerm
    )}&endindex=0&batchsize=6&callback=&showfaceted=false&timezoneoffset=420&facetedfields=formats&facetedkey=formats%7C&facetedvalue=!Press%20Release%7C&additionalindexes=4cd6f71fbf22424d,937d600b0d0d4e23,3bfbe40caee7443e,626fdfcd96444f28`;
    const resp = await fetch(qUrl, { signal: AbortSignal.timeout(6_000) });
    if (resp.ok) {
      const json = await resp.json();
      for (const item of (json.results || []).slice(0, 6)) {
        const title = stripHtml(item["cn:title"] || item.title);
        if (!title) continue;
        articles.push({
          title,
          summary: stripHtml(item.description || item.summary),
          source: "CNBC",
          published_at: String(item.datePublished || item._pubDate || "").slice(0, 16),
          url: item["cn:liveURL"] || item.url || "https://www.cnbc.com",
        });
      }
    }
  } catch (_) {}

  if (articles.length < 2) {
    try {
      const ySym = upper.replace(/\./g, "-");
      const rssTarget = encodeURIComponent(
        `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${ySym}&region=US&lang=en-US`
      );
      const r2 = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${rssTarget}`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (r2.ok) {
        const j2 = await r2.json();
        for (const item of (j2.items || []).slice(0, 6)) {
          const title = stripHtml(item.title);
          if (!title || articles.some((a) => a.title.toLowerCase() === title.toLowerCase())) {
            continue;
          }
          articles.push({
            title,
            summary: stripHtml(item.description),
            source: "Yahoo Finance",
            published_at: String(item.pubDate || "").slice(0, 16),
            url: item.link || "https://finance.yahoo.com",
          });
        }
      }
    } catch (_) {}
  }

  const finalNews = articles.slice(0, 6);
  const cachePut = caches.default
    .put(
      cacheReq,
      new Response(JSON.stringify(finalNews), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=180",
        },
      })
    )
    .catch(() => {});
  if (ctx) ctx.waitUntil(cachePut);
  else await cachePut;
  return finalNews;
}

const MACRO_BENCHMARK_SYMBOLS = [
  { cnbc: ".SPX", display: "S&P 500", inspect: "SPY", kind: "index" },
  { cnbc: ".IXIC", display: "Nasdaq Composite", inspect: "QQQ", kind: "index" },
  { cnbc: ".RUT", display: "Russell 2000", inspect: "IWM", kind: "index" },
  { cnbc: ".VIX", display: "CBOE VIX", inspect: "VIXY", kind: "vol" },
  { cnbc: ".DXY", display: "US Dollar Index", inspect: "UUP", kind: "fx" },
  { cnbc: "@GC.1", display: "Gold Futures", inspect: "GLD", kind: "commodity" },
  { cnbc: "@CL.1", display: "WTI Crude Oil", inspect: "USO", kind: "commodity" },
  { cnbc: "BTC.CM=", display: "Bitcoin Spot", inspect: "BTC-USD", kind: "crypto" },
  { cnbc: "ETH.CM=", display: "Ethereum Spot", inspect: "ETH-USD", kind: "crypto" },
];

const TREASURY_TENORS = [
  { cnbc: "US1M", tenor: "1M" },
  { cnbc: "US3M", tenor: "3M" },
  { cnbc: "US6M", tenor: "6M" },
  { cnbc: "US1Y", tenor: "1Y" },
  { cnbc: "US2Y", tenor: "2Y" },
  { cnbc: "US5Y", tenor: "5Y" },
  { cnbc: "US10Y", tenor: "10Y" },
  { cnbc: "US30Y", tenor: "30Y" },
];

const SECTOR_EXCLUDE_RE =
  /(2x|3x|4x|-1x|-2x|-3x|short|inverse|leveraged|ultra|covered call|equal weight|prem in|premium income|hedged|bear|bull|daily|target|defined|buffer|yieldmax|option|active|smallcap|small-cap)/i;

const INDUSTRY_THEMATIC_QUERIES = [
  { prefix: "VanEck Semiconductor", label: "Semiconductors", group: "industry" },
  { prefix: "iShares Expanded Tech-Software", label: "Software & Cloud", group: "industry" },
  { prefix: "SPDR S&P Biotech", label: "Biotechnology", group: "industry" },
  { prefix: "iShares U.S. Medical Devices", label: "Medical Devices", group: "industry" },
  { prefix: "SPDR S&P Regional Banking", label: "Regional Banks", group: "industry" },
  { prefix: "iShares U.S. Aerospace", label: "Aerospace & Defense", group: "industry" },
  { prefix: "SPDR S&P Homebuilders", label: "Homebuilders", group: "industry" },
  { prefix: "Retail ETF", label: "Retail", group: "industry" },
  { prefix: "SPDR S&P Oil", label: "Oil & Gas E&P", group: "industry", preferRe: /expl/i },
  { prefix: "SPDR S&P Metals", label: "Metals & Mining", group: "industry" },
  { prefix: "VanEck Gold Miners", label: "Gold Miners", group: "industry" },
  { prefix: "iShares U.S. Transportation", label: "Transportation", group: "industry" },
  { prefix: "First Trust NASDAQ Cybersecurity", label: "Cybersecurity", group: "thematic" },
  { prefix: "Global X Robotics", label: "AI & Robotics", group: "thematic" },
  { prefix: "Global X Uranium", label: "Uranium & Nuclear", group: "thematic" },
  { prefix: "iShares Global Clean Energy", label: "Clean Energy", group: "thematic" },
  { prefix: "Invesco Solar", label: "Solar Energy", group: "thematic" },
  { prefix: "iShares Russell 2000 ETF", label: "U.S. Small Caps", group: "macro" },
  { prefix: "iShares MSCI Emerging Markets ETF", label: "Emerging Markets", group: "macro" },
  { prefix: "iShares MSCI EAFE ETF", label: "Intl Developed", group: "macro" },
  { prefix: "iShares 20+ Year Treasury", label: "20Y+ Treasuries", group: "macro" },
];

function normalizeDiscoveredSectorName(rawName) {
  let shortName = String(rawName || "")
    .replace(/^Select Sector SPDR Trust\s*-\s*/i, "")
    .replace(/^State Street\s*/i, "")
    .replace(/\s*(Select\s+Sector|Sel\s+Sect)\s+SPDR.*$/i, "")
    .trim();
  if (/^Consumer Disc$/i.test(shortName)) shortName = "Consumer Discretionary";
  if (/^Comm Services$/i.test(shortName)) shortName = "Communication Services";
  return shortName || String(rawName || "").trim();
}

async function discoverLiveSectorEtfs(ctx = null) {
  const cacheReq = new Request("https://edge-cache.oxidequant.internal/sector-etfs/v3");
  try {
    const hit = await caches.default.match(cacheReq);
    if (hit) {
      const cached = await hit.json();
      if (Array.isArray(cached) && cached.length >= 24) return cached;
    }
  } catch (_) {}

  const discovered = new Map();
  // 1. Core 11 S&P 500 GICS Select Sector SPDR ETFs
  const coreQueries = [
    { prefix: "Select Sector SPDR", max: 40 },
    { prefix: "Sel Sect SPDR", max: 25 },
    { prefix: "State Street Health Care", max: 15 },
  ];

  const [coreResponses, subResponses] = await Promise.all([
    Promise.all(
      coreQueries.map(async ({ prefix, max }) => {
        try {
          const resp = await fetch(
            `https://symlookup.cnbc.com/symservice/symlookup.do?prefix=${encodeURIComponent(
              prefix
            )}&maxresults=${max}`,
            {
              headers: {
                "User-Agent":
                  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                Accept: "application/json",
              },
              signal: AbortSignal.timeout(5_500),
            }
          );
          if (!resp.ok) return [];
          const arr = await resp.json();
          return Array.isArray(arr) && arr.length > 1 ? arr.slice(1) : [];
        } catch (_) {
          return [];
        }
      })
    ),
    Promise.all(
      INDUSTRY_THEMATIC_QUERIES.map(async (q) => {
        try {
          const resp = await fetch(
            `https://symlookup.cnbc.com/symservice/symlookup.do?prefix=${encodeURIComponent(
              q.prefix
            )}&maxresults=10`,
            {
              headers: {
                "User-Agent":
                  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                Accept: "application/json",
              },
              signal: AbortSignal.timeout(5_500),
            }
          );
          if (!resp.ok) return { spec: q, rows: [] };
          const arr = await resp.json();
          return { spec: q, rows: Array.isArray(arr) && arr.length > 1 ? arr.slice(1) : [] };
        } catch (_) {
          return { spec: q, rows: [] };
        }
      })
    ),
  ]);

  for (const rows of coreResponses) {
    for (const item of rows) {
      const sym = String(item?.symbolName || "").trim().toUpperCase();
      const name = String(item?.companyName || "").trim();
      const cc = String(item?.countryCode || "").trim().toUpperCase();
      if (!sym || sym.includes("-") || sym.includes(".") || sym.length > 5) continue;
      if (cc && cc !== "US") continue;
      if (!/(select\s+sector|sel\s+sect)/i.test(name)) continue;
      if (!/(spdr|state street)/i.test(name)) continue;
      if (SECTOR_EXCLUDE_RE.test(name)) continue;
      const shortName = normalizeDiscoveredSectorName(name);
      if (!discovered.has(sym)) {
        discovered.set(sym, { symbol: sym, name: shortName, group: "core" });
      }
    }
  }

  for (const { spec, rows } of subResponses) {
    const valid = rows.filter((x) => {
      const sym = String(x?.symbolName || "").trim().toUpperCase();
      const name = String(x?.companyName || "").trim();
      const cc = String(x?.countryCode || "").trim().toUpperCase();
      if (!sym || sym.includes("-") || sym.includes(".") || sym.length > 5) return false;
      if (cc && cc !== "US") return false;
      if (!/ETF/i.test(String(x?.issueType || ""))) return false;
      if (SECTOR_EXCLUDE_RE.test(name)) return false;
      return true;
    });
    const pick =
      (spec.preferRe ? valid.find((x) => spec.preferRe.test(String(x.companyName || ""))) : null) ||
      valid[0];
    if (pick) {
      const sym = String(pick.symbolName).trim().toUpperCase();
      if (!discovered.has(sym)) {
        discovered.set(sym, { symbol: sym, name: spec.label, group: spec.group });
      }
    }
  }

  const list = Array.from(discovered.values()).slice(0, 32);
  if (list.length >= 20 && typeof caches !== "undefined" && caches?.default) {
    const putP = caches.default
      .put(
        cacheReq,
        new Response(JSON.stringify(list), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=86400",
          },
        })
      )
      .catch(() => {});
    if (ctx) ctx.waitUntil(putP);
    else await putP;
  }
  return list;
}

export function classifySectorTrend(ret5d, ret30d) {
  if (ret30d == null || ret5d == null) return { code: "neutral", label: "Live" };
  if (ret30d >= 3.0 && ret5d >= 0.0) return { code: "leading", label: "Leading" };
  if (ret5d >= 1.0 && ret30d < 3.0) return { code: "rotating_in", label: "Rotating In" };
  if (ret30d >= 3.0 && ret5d < 0.0) return { code: "pullback", label: "Pullback" };
  if (ret30d <= -2.0 && ret5d <= 0.0) return { code: "lagging", label: "Lagging" };
  return { code: "neutral", label: "Rangebound" };
}

export function computeBarHorizonReturns(bars) {
  if (!Array.isArray(bars) || bars.length < 2) return null;
  const lastBar = bars[bars.length - 1];
  const lastClose = lastBar.close;
  const pctFromOffset = (tradingDaysBack) => {
    const idx = Math.max(0, bars.length - 1 - tradingDaysBack);
    const ref = bars[idx]?.close;
    if (!ref || ref <= 0) return null;
    return Number((((lastClose - ref) / ref) * 100).toFixed(2));
  };
  const lastYear = new Date(lastBar.timestamp * 1000).getUTCFullYear();
  let ytdRef = null;
  for (let i = bars.length - 1; i >= 0; i--) {
    const yr = new Date(bars[i].timestamp * 1000).getUTCFullYear();
    if (yr < lastYear) {
      ytdRef = bars[i].close;
      break;
    }
  }
  if (!ytdRef) ytdRef = bars[0]?.close;
  const retYtd =
    ytdRef && ytdRef > 0 ? Number((((lastClose - ytdRef) / ytdRef) * 100).toFixed(2)) : null;

  const hi52 = Math.max(...bars.map((b) => b.high));
  const lo52 = Math.min(...bars.map((b) => b.low));
  const ret1d = pctFromOffset(1);
  const ret3d = pctFromOffset(3);
  const ret5d = pctFromOffset(5);
  const ret30d = pctFromOffset(21);
  const ret90d = pctFromOffset(63);
  const trend = classifySectorTrend(ret5d, ret30d);

  return {
    last: lastClose,
    ret_1d: ret1d,
    ret_3d: ret3d,
    ret_5d: ret5d,
    ret_30d: ret30d,
    ret_90d: ret90d,
    ret_ytd: retYtd,
    range_52w_pct:
      hi52 > lo52 ? Number((((lastClose - lo52) / (hi52 - lo52)) * 100).toFixed(1)) : null,
    trend_code: trend.code,
    trend_label: trend.label,
  };
}

export async function fetchEdgeSectorTrends(ctx = null, requestedSymbols = null) {
  const cleanReq = Array.isArray(requestedSymbols)
    ? Array.from(
        new Set(
          requestedSymbols
            .map((s) => String(s || "").trim().toUpperCase())
            .filter((s) => /^[A-Z0-9.\-]{1,10}$/.test(s))
        )
      ).slice(0, 32)
    : [];
  const cacheKey = cleanReq.length
    ? `https://edge-cache.oxidequant.internal/sector-trends/v1?s=${encodeURIComponent(
        cleanReq.join(",")
      )}`
    : "https://edge-cache.oxidequant.internal/sector-trends/v1";
  const cacheReq = new Request(cacheKey);
  try {
    const hit = await caches.default.match(cacheReq);
    if (hit) {
      const cached = await hit.json();
      if (cached?.trends && Object.keys(cached.trends).length >= 10) return cached;
    }
  } catch (_) {}

  const sectorList = cleanReq.length
    ? cleanReq.map((symbol) => ({ symbol, name: symbol, group: "core" }))
    : await discoverLiveSectorEtfs(ctx);
  const trends = {};

  await Promise.all(
    sectorList.slice(0, 32).map(async (s) => {
      try {
        const barRes = await fetchCnbcHarmonyCandles(normalizeCnbcEquitySymbol(s.symbol), "1d", 260);
        const calc = computeBarHorizonReturns(barRes?.candles || []);
        if (calc) {
          trends[s.symbol] = {
            symbol: s.symbol,
            name: s.name,
            group: s.group || "core",
            ...calc,
          };
        }
      } catch (_) {}
    })
  );

  const payload = {
    fetched_at: new Date().toISOString(),
    count: Object.keys(trends).length,
    horizons: ["1d", "3d", "5d", "30d", "90d", "ytd"],
    trends,
  };

  if (payload.count >= 10 && typeof caches !== "undefined" && caches?.default) {
    const putP = caches.default
      .put(
        cacheReq,
        new Response(JSON.stringify(payload), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=600",
          },
        })
      )
      .catch(() => {});
    if (ctx) ctx.waitUntil(putP);
    else await putP;
  }
  return payload;
}

export async function fetchEdgeMarketPulse(ctx = null) {
  const cacheReq = new Request("https://edge-cache.oxidequant.internal/market-pulse/v3");
  try {
    const hit = await caches.default.match(cacheReq);
    if (hit) {
      const cached = await hit.json();
      if (Array.isArray(cached?.sectors) && cached.sectors.length >= 20) {
        return cached;
      }
    }
  } catch (_) {}

  const sectorEtfs = await discoverLiveSectorEtfs(ctx);
  const allSyms = [
    ...MACRO_BENCHMARK_SYMBOLS.map((b) => b.cnbc),
    ...TREASURY_TENORS.map((t) => t.cnbc),
    ...sectorEtfs.map((s) => s.symbol),
  ];

  const bySym = new Map();
  for (let i = 0; i < allSyms.length; i += 25) {
    const chunk = allSyms.slice(i, i + 25);
    try {
      const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        chunk.join("|")
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json`;
      const resp = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(7_000),
      });
      if (!resp.ok) continue;
      const json = await resp.json();
      const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
      const list = Array.isArray(rawFq) ? rawFq : rawFq ? [rawFq] : [];
      for (const q of list) {
        const s = String(q?.symbol || "").trim().toUpperCase();
        if (s) bySym.set(s, q);
      }
    } catch (_) {}
  }

  let marketStatus = "CLOSED";
  const spxQuote = bySym.get(".SPX");
  if (spxQuote?.curmktstatus) marketStatus = String(spxQuote.curmktstatus).trim().toUpperCase();

  const benchmarks = MACRO_BENCHMARK_SYMBOLS.map((b) => {
    const q = bySym.get(b.cnbc.toUpperCase());
    return {
      symbol: b.cnbc,
      inspect_symbol: b.inspect,
      label: b.display,
      kind: b.kind,
      last: parseCleanFloat(q?.last),
      change_pct: parseCleanFloat(q?.change_pct),
      market_status: parseCleanString(q?.curmktstatus) || marketStatus,
    };
  }).filter((b) => b.last != null);

  const yieldCurve = TREASURY_TENORS.map((t) => {
    const q = bySym.get(t.cnbc.toUpperCase());
    return {
      tenor: t.tenor,
      symbol: t.cnbc,
      yield_pct: parseCleanFloat(q?.last),
      change_pct: parseCleanFloat(q?.change_pct),
    };
  }).filter((t) => t.yield_pct != null);

  const y2 = yieldCurve.find((t) => t.tenor === "2Y")?.yield_pct ?? null;
  const y10 = yieldCurve.find((t) => t.tenor === "10Y")?.yield_pct ?? null;
  const y3m = yieldCurve.find((t) => t.tenor === "3M")?.yield_pct ?? null;
  const spread10y2yBps =
    y10 != null && y2 != null ? Math.round((y10 - y2) * 100) : null;

  // Opportunistically attach cached multi-horizon trends (0 extra subrequests on cache hit!)
  let cachedTrends = {};
  try {
    const tHit = await caches.default.match(
      new Request("https://edge-cache.oxidequant.internal/sector-trends/v1")
    );
    if (tHit) {
      const tj = await tHit.json();
      if (tj?.trends) cachedTrends = tj.trends;
    }
  } catch (_) {}

  const sectors = sectorEtfs
    .map((s) => {
      const q = bySym.get(s.symbol);
      const tr = cachedTrends[s.symbol] || null;
      const last = parseCleanFloat(q?.last) ?? tr?.last ?? null;
      const hi52 = parseCleanFloat(q?.yrhiprice);
      const lo52 = parseCleanFloat(q?.yrloprice);
      const ret1d = parseCleanFloat(q?.change_pct) ?? tr?.ret_1d ?? 0;
      return {
        symbol: s.symbol,
        name: s.name,
        group: s.group || "core",
        last,
        change_pct: ret1d,
        ret_1d: ret1d,
        ret_3d: tr?.ret_3d ?? null,
        ret_5d: tr?.ret_5d ?? null,
        ret_30d: tr?.ret_30d ?? null,
        ret_90d: tr?.ret_90d ?? null,
        ret_ytd: tr?.ret_ytd ?? null,
        trend_code: tr?.trend_code ?? null,
        trend_label: tr?.trend_label ?? null,
        range_52w_pct:
          last != null && hi52 != null && lo52 != null && hi52 > lo52
            ? Number((((last - lo52) / (hi52 - lo52)) * 100).toFixed(1))
            : tr?.range_52w_pct ?? null,
      };
    })
    .filter((s) => s.last != null)
    .sort((a, b) => (b.change_pct || 0) - (a.change_pct || 0));

  const payload = {
    fetched_at: new Date().toISOString(),
    market_status: marketStatus,
    risk_free_rate_pct: y3m ?? y10 ?? 4.25,
    spread_10y_2y_bps: spread10y2yBps,
    yield_curve: yieldCurve,
    benchmarks,
    sectors,
  };

  if (
    sectors.length >= 20 &&
    (benchmarks.length > 0 || yieldCurve.length > 0) &&
    typeof caches !== "undefined" &&
    caches?.default
  ) {
    const putP = caches.default
      .put(
        cacheReq,
        new Response(JSON.stringify(payload), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=90",
          },
        })
      )
      .catch(() => {});
    if (ctx) ctx.waitUntil(putP);
    else await putP;
  }

  return payload;
}

export async function fetchEdgeWatchlistQuotes(wasm, symbols, includeSparklines = false, ctx = null) {
  const maxBatch = includeSparklines ? 25 : 100;
  const unique = Array.from(
    new Set(
      (symbols || [])
        .map((s) => String(s || "").trim().toUpperCase())
        .filter((s) => s && !s.startsWith("STRESS-"))
    )
  ).slice(0, maxBatch);
  if (!unique.length) return { fetched_at: new Date().toISOString(), quotes: [] };

  const aliasToOrig = new Map();
  const cnbcSyms = [];
  for (const sym of unique) {
    const cSym = isCryptoSymbol(sym)
      ? toCoinMetricsCnbcSymbol(sym)
      : normalizeCnbcEquitySymbol(sym);
    if (!aliasToOrig.has(cSym)) {
      aliasToOrig.set(cSym, []);
      cnbcSyms.push(cSym);
    }
    aliasToOrig.get(cSym).push(sym);
  }

  const rawByOrig = new Map();
  const chunks = [];
  for (let i = 0; i < cnbcSyms.length; i += 25) {
    chunks.push(cnbcSyms.slice(i, i + 25));
  }
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
          chunk.join("|")
        )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
        const resp = await fetch(url, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(7_000),
        });
        if (!resp.ok) return;
        const json = await resp.json();
        const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
        const list = Array.isArray(rawFq) ? rawFq : rawFq ? [rawFq] : [];
        for (const q of list) {
          const qSym = String(q?.symbol || "").trim().toUpperCase();
          for (const orig of aliasToOrig.get(qSym) || []) {
            rawByOrig.set(orig, q);
          }
        }
      } catch (_) {}
    })
  );

  const sparkMap = new Map();
  if (includeSparklines && wasm) {
    const sparkSyms = unique.slice(0, 12);
    await Promise.all(
      sparkSyms.map(async (sym) => {
        try {
          const ds = await loadEdgeMarketCandles(wasm, sym, "1d", 40, 0, ctx, null, false);
          if (Array.isArray(ds?.candles) && ds.candles.length >= 5) {
            sparkMap.set(
              sym,
              ds.candles.slice(-20).map((c) => Number(c.close.toFixed(4)))
            );
          }
        } catch (_) {}
      })
    );
  }

  const quotes = unique.map((sym) => {
    const q = rawByOrig.get(sym);
    const ev = q?.EventData || {};
    const ext = q?.ExtendedMktQuote || {};
    const last = parseCleanFloat(q?.last);
    const hi52 = parseCleanFloat(q?.yrhiprice);
    const lo52 = parseCleanFloat(q?.yrloprice);
    return {
      symbol: sym,
      name: parseCleanString(q?.name) || parseCleanString(q?.shortName) || sym,
      last,
      change_pct: parseCleanFloat(q?.change_pct),
      volume: parseCleanFloat(q?.volume),
      market_status: parseCleanString(q?.curmktstatus),
      extended_last: parseCleanFloat(ext?.last),
      extended_change_pct: parseCleanFloat(ext?.change_pct),
      extended_volume: parseCleanFloat(ext?.volume),
      extended_type: parseCleanString(ext?.type),
      beta: parseCleanFloat(q?.beta),
      forward_pe: parseCleanFloat(q?.fpe) ?? parseCleanFloat(q?.pe),
      dividend_yield_pct: parseCleanFloat(q?.dividendyield),
      dividend_per_share: parseCleanFloat(q?.dividend),
      market_cap_view: parseCleanString(q?.mktcapView) || parseCleanString(q?.mktcap),
      next_earnings_date: parseCleanString(ev?.next_earnings_date),
      div_ex_date: parseCleanString(ev?.div_ex_date),
      range_52w_pct:
        last != null && hi52 != null && lo52 != null && hi52 > lo52
          ? Number((((last - lo52) / (hi52 - lo52)) * 100).toFixed(1))
          : null,
      sparkline: sparkMap.get(sym) || null,
    };
  });

  return {
    fetched_at: new Date().toISOString(),
    market_status: quotes.find((q) => q.market_status)?.market_status || null,
    quotes,
  };
}
