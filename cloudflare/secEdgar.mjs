const SEC_HEADERS = {
  "User-Agent": "OxideQuantLiveResearch/4.4 (live-edgar-institutional-engine@oxidequant.org)",
  Accept: "application/json, application/xml, text/xml, */*",
};

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json",
};

const MAX_XML_BYTES = 12 * 1024 * 1024; // 12 MB bounded stream guard

export const INSTITUTION_13F_CATEGORIES = [
  {
    id: "all_recent",
    label: "All Live 13F Filers",
    form: "13F-HR",
    facets: [
      "CAPITAL MANAGEMENT",
      "ASSET MANAGEMENT",
      "INVESTMENT MANAGEMENT",
      "ADVISORS",
      "PARTNERS",
      "RETIREMENT",
      "UNIVERSITY",
      "QUANTITATIVE",
    ],
  },
  {
    id: "asset_managers",
    label: "Global Asset Managers",
    form: "13F-HR",
    facets: ["ASSET MANAGEMENT", "INVESTMENT MANAGEMENT", "ADVISORS", "TRUST COMPANY"],
  },
  {
    id: "hedge_funds",
    label: "Multi-Strategy & Hedge Funds",
    form: "13F-HR",
    facets: ["CAPITAL MANAGEMENT", "PARTNERS LP", "FUND MANAGEMENT", "MANAGEMENT LP"],
  },
  {
    id: "quant_systematic",
    label: "Quantitative & Systematic",
    form: "13F-HR",
    facets: ["QUANTITATIVE", "SYSTEMATIC", "TECHNOLOGIES", "ANALYTICS", "ALGORITHMIC"],
  },
  {
    id: "pensions_sovereign",
    label: "Pensions & Sovereign Boards",
    form: "13F-HR",
    facets: ["RETIREMENT", "PENSION", "TEACHERS", "EMPLOYEES", "INVESTMENT BOARD"],
  },
  {
    id: "endowments_foundations",
    label: "Endowments & Foundations",
    form: "13F-HR",
    facets: ["UNIVERSITY", "ENDOWMENT", "FOUNDATION", "COLLEGE", "INSTITUTE"],
  },
  {
    id: "banks_insurers",
    label: "Banks & Insurance",
    form: "13F-HR",
    facets: ["BANK", "BANCORP", "INSURANCE", "SECURITIES", "FINANCIAL"],
  },
  {
    id: "family_offices",
    label: "Wealth & Family Offices",
    form: "13F-HR",
    facets: ["FAMILY", "WEALTH MANAGEMENT", "PRIVATE WEALTH", "FIDUCIARY"],
  },
  {
    id: "venture_crossover",
    label: "Venture & Sector Specialists",
    form: "13F-HR",
    facets: ["VENTURES", "VENTURE", "GROWTH", "SCIENCES", "HEALTHCARE"],
  },
  {
    id: "amendments_restatements",
    label: "13F-HR/A Restatements",
    form: "13F-HR/A",
    facets: ["CAPITAL", "MANAGEMENT", "ADVISORS", "PARTNERS"],
  },
];

let secRegistryMemo = null;
const issuerSymMemo = new Map();

function padCik(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.padStart(10, "0");
}

function parseNum(val) {
  if (val == null) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const cleaned = String(val).trim().replace(/%$/, "").replace(/,/g, "");
  if (!cleaned || cleaned === "--" || cleaned === "N/A" || cleaned === "UNCH") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function normalizeCompanyName(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()'"]/g, " ")
    .replace(/\bPETE\b/g, "PETROLEUM")
    .replace(/\bINTL\b/g, "INTERNATIONAL")
    .replace(/\bFINL\b/g, "FINANCIAL")
    .replace(/\bSVCS\b/g, "SERVICES")
    .replace(/\bSYS\b/g, "SYSTEMS")
    .replace(/\bMFG\b/g, "MANUFACTURING")
    .replace(/\bPHARM\b/g, "PHARMACEUTICALS")
    .replace(
      /\b(INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|PLC|LP|LLC|HOLDINGS|HLDGS|GROUP|GRP|NV|SA|AG|NEW|THE|CL|CLASS|COM|SHS|ORD|ADR|DEL)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
}

export function inferInstitutionCategoryLabel(name, formType = "13F-HR") {
  const u = String(name || "").toUpperCase();
  if (formType === "13F-HR/A") return "13F-HR/A Amendment";
  if (/(RETIREMENT|PENSION|TEACHERS|INVESTMENT BOARD|EMPLOYEES)/.test(u)) {
    return "Pension / Sovereign Board";
  }
  if (/(UNIVERSITY|ENDOWMENT|FOUNDATION|COLLEGE|INSTITUTE)/.test(u)) {
    return "Endowment / Foundation";
  }
  if (/(QUANT|SYSTEMATIC|TECHNOLOGIES|ALGORITHMIC|ANALYTICS)/.test(u)) {
    return "Quantitative / Systematic";
  }
  if (/(BANK|BANCORP|INSURANCE|SECURITIES)/.test(u)) {
    return "Bank / Insurer";
  }
  if (/(VENTURE|SCIENCES|BIOTECH|HEALTHCARE)/.test(u)) {
    return "Venture / Sector Specialist";
  }
  if (/(FAMILY|WEALTH|FIDUCIARY)/.test(u)) {
    return "Wealth / Family Office";
  }
  if (/(ASSET MANAGEMENT|INVESTMENT MANAGEMENT|TRUST|ADVISORS|ADVISERS)/.test(u)) {
    return "Institutional Asset Manager";
  }
  if (/(CAPITAL|PARTNERS|\bLP\b)/.test(u)) {
    return "Hedge Fund / Alternative";
  }
  return "SEC 13F Institutional Manager";
}

export function classifyEquityOrEtfSector(companyName, isFund, isEtf, exchange) {
  const u = String(companyName || "").toUpperCase();
  if (isFund) {
    return { sector: "mutual_fund", sector_label: "Open-End Mutual Funds", universe: "Mutual Funds" };
  }
  if (isEtf) {
    if (
      /(TREASURY|BOND|FIXED INCOME|CORPORATEBT|AGGREGATE|TIPS|INFLATION|MUNICIPAL|YIELD|GOLD|SILVER|COMMODIT|OIL|METAL)/.test(
        u
      )
    ) {
      return {
        sector: "fixed_income_commodity",
        sector_label: "Fixed Income, Treasury & Commodity ETFs",
        universe: "Bond & Commodity ETFs",
      };
    }
    return {
      sector: "passive_etf",
      sector_label: "Broad & Thematic ETFs",
      universe: "Passive ETFs",
    };
  }

  if (/(SEMICONDUCTOR|MICROCHIP|CHIP|SILICON|PHOTONICS|WAFER|HARDWARE|STORAGE|SERVER)/.test(u)) {
    return {
      sector: "technology_semis",
      sector_label: "Semiconductors & AI Hardware",
      universe: exchange || "Listed Equities",
    };
  }
  if (/(SOFTWARE|CLOUD|CYBER|DATA|SYSTEMS|COMPUTING|INTERNET|DIGITAL|PLATFORM|TECH)/.test(u)) {
    return {
      sector: "information_technology",
      sector_label: "Software & IT Services",
      universe: exchange || "Listed Equities",
    };
  }
  if (/(PHARMA|BIOTECH|THERAPEUTIC|MEDICAL|HEALTH|SURGICAL|DIAGNOSTIC|ONCOLOGY|BIO|LIFE SCIENCE)/.test(u)) {
    return {
      sector: "healthcare",
      sector_label: "Healthcare, Biotech & MedTech",
      universe: exchange || "Listed Equities",
    };
  }
  if (/(BANK|BANCORP|FINANCIAL|INSURANCE|CAPITAL|ASSET|EXCHANGE|PAYMENT|TRUST|CREDIT)/.test(u)) {
    return {
      sector: "financials",
      sector_label: "Financials, Banks & Capital Markets",
      universe: exchange || "Listed Equities",
    };
  }
  if (/(RETAIL|CONSUMER|BEVERAGE|FOOD|APPAREL|RESTAURANT|HOTEL|AUTO|MOTOR|COMMERCE|STORE)/.test(u)) {
    return {
      sector: "consumer",
      sector_label: "Consumer Discretionary & Staples",
      universe: exchange || "Listed Equities",
    };
  }
  if (/(AEROSPACE|DEFENSE|ENERGY|PETROLEUM|OIL|GAS|SOLAR|INDUSTRIAL|MACHINERY|TRANSPORT|RAIL|LOGISTICS|AVIATION)/.test(u)) {
    return {
      sector: "industrials_energy",
      sector_label: "Industrials, Aerospace & Energy",
      universe: exchange || "Listed Equities",
    };
  }
  if (/(TELECOM|COMMUNICATION|MEDIA|BROADCAST|ENTERTAINMENT|ELECTRIC|UTILITY|POWER|WATER|GRID)/.test(u)) {
    return {
      sector: "communication_utilities",
      sector_label: "Media, Telecom & Utilities",
      universe: exchange || "Listed Equities",
    };
  }
  if (/(REIT|REAL ESTATE|REALTY|PROPERT|CHEMICAL|MINING|STEEL|COPPER|LITHIUM|MATERIAL|FOREST)/.test(u)) {
    return {
      sector: "real_estate_materials",
      sector_label: "Real Estate (REITs) & Materials",
      universe: exchange || "Listed Equities",
    };
  }
  return {
    sector: "listed_equity",
    sector_label: exchange ? `${exchange} Equities` : "Listed Equities",
    universe: exchange === "Nasdaq" ? "Nasdaq Listed" : exchange === "NYSE" ? "NYSE Listed" : exchange || "Listed Equities",
  };
}

function extractLiveSponsorLabel(companyName, isFund, isEtf, fallbackLabel) {
  if (!isFund && !isEtf) return fallbackLabel;
  const tokens = String(companyName || "").trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return isFund ? "Open-End Mutual Fund" : "Exchange-Traded Fund";

  const generic = new Set([
    "INDEX", "TOTAL", "CORE", "GROWTH", "VALUE", "SELECT", "GLOBAL", "INTERNATIONAL",
    "INTL", "US", "U.S.", "EMERGING", "LARGE", "MID", "SMALL", "SHORT", "LONG",
    "ULTRA", "HIGH", "LOW", "DIVIDEND", "INCOME", "BOND", "TREASURY", "GOLD", "SILVER",
    "STRATEGIC", "BALANCED", "TARGET", "RETIREMENT", "500", "S&P", "NASDAQ", "RUSSELL",
    "EQUITY", "STOCK", "MARKET", "FUND", "ETF", "TRUST", "SHARES", "PORTFOLIO",
  ]);

  const brandParts = [tokens[0]];
  if (tokens.length > 1 && (tokens[0].endsWith(".") || tokens[0].length <= 2) && !generic.has(tokens[1].toUpperCase())) {
    brandParts.push(tokens[1]);
    if (tokens.length > 2 && tokens[1].length <= 4 && !generic.has(tokens[2].toUpperCase())) {
      brandParts.push(tokens[2]);
    }
  }
  const brand = brandParts.join(" ").replace(/[,.:;]+$/, "").trim();
  if (!brand || generic.has(brand.toUpperCase())) {
    return isFund ? "Open-End Mutual Fund" : "Exchange-Traded Fund";
  }
  return isFund ? `${brand} · Mutual Fund` : `${brand} · ETF`;
}

async function readBoundedText(resp, maxBytes = MAX_XML_BYTES) {
  if (!resp.body) return await resp.text();
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      chunks.push(decoder.decode(value.subarray(0, Math.max(0, maxBytes - (total - value.byteLength))), { stream: false }));
      try {
        await reader.cancel();
      } catch (_) {}
      break;
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

async function getLiveSecCompanies(env) {
  if (secRegistryMemo && Date.now() - secRegistryMemo.ts < 20 * 60_000) {
    return secRegistryMemo.entries;
  }
  if (env?.OXIDE_INTEL_KV) {
    try {
      const cached = await env.OXIDE_INTEL_KV.get("sec_tickers_compact:v2", "json");
      if (Array.isArray(cached) && cached.length > 1000) {
        secRegistryMemo = { ts: Date.now(), entries: cached };
        return cached;
      }
    } catch (_) {}
  }

  const resp = await fetch("https://www.sec.gov/files/company_tickers_exchange.json", {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(9_000),
  });
  if (!resp.ok) throw new Error(`SEC tickers HTTP ${resp.status}`);
  const json = await resp.json();
  const rows = Array.isArray(json?.data) ? json.data : [];
  const entries = [];
  const seen = new Set();
  for (const r of rows) {
    const cik = padCik(r[0]);
    const name = String(r[1] ?? "").trim();
    const ticker = String(r[2] ?? "").trim().toUpperCase();
    const exchange = String(r[3] ?? "").trim() || "US Exchange";
    if (!ticker || !name || seen.has(ticker) || ticker.includes("/") || ticker.length > 6) continue;
    seen.add(ticker);
    entries.push({
      cik,
      name,
      ticker,
      exchange,
      normName: normalizeCompanyName(name),
    });
  }
  secRegistryMemo = { ts: Date.now(), entries };
  if (env?.OXIDE_INTEL_KV && entries.length > 1000) {
    try {
      await env.OXIDE_INTEL_KV.put("sec_tickers_compact:v2", JSON.stringify(entries), {
        expirationTtl: 3600,
      });
    } catch (_) {}
  }
  return entries;
}

async function cnbcSymLookup(prefix, maxResults = 16) {
  try {
    const resp = await fetch(
      `https://symlookup.cnbc.com/symservice/symlookup.do?prefix=${encodeURIComponent(prefix)}&maxresults=${maxResults}`,
      { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(5_000) }
    );
    if (!resp.ok) return [];
    const arr = await resp.json();
    return Array.isArray(arr) && arr.length > 1 ? arr.slice(1) : [];
  } catch (_) {
    return [];
  }
}

async function cnbcBatchQuotes(symbols) {
  const out = new Map();
  const aliasToOrig = new Map();
  const querySyms = [];
  for (const raw of symbols) {
    const orig = String(raw || "").trim().toUpperCase();
    if (!orig) continue;
    const cnbcSym = orig.endsWith("-USD") ? orig : orig.replace(/-/g, ".");
    if (!aliasToOrig.has(cnbcSym)) {
      aliasToOrig.set(cnbcSym, []);
      querySyms.push(cnbcSym);
    }
    aliasToOrig.get(cnbcSym).push(orig);
  }
  for (let i = 0; i < querySyms.length; i += 25) {
    const chunk = querySyms.slice(i, i + 25);
    try {
      const resp = await fetch(
        `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
          chunk.join("|")
        )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`,
        { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(6_000) }
      );
      if (!resp.ok) continue;
      const json = await resp.json();
      for (const q of json?.FormattedQuoteResult?.FormattedQuote || []) {
        const sym = String(q?.symbol ?? "").trim().toUpperCase();
        if (sym) {
          out.set(sym, q);
          for (const orig of aliasToOrig.get(sym) || []) out.set(orig, q);
        }
      }
    } catch (_) {}
  }
  return out;
}

function parseLiquidityScore(q) {
  if (!q) return 0;
  const vol = parseNum(q.volume) ?? 0;
  const last = parseNum(q.last) ?? 0;
  const mktStr = String(q.mktcapView ?? q.mktcap ?? "").trim().toUpperCase();
  let mktUsd = 0;
  const m = mktStr.match(/([\d,.]+)\s*([TBMK])?/);
  if (m) {
    const base = Number(m[1].replace(/,/g, ""));
    const mult = m[2] === "T" ? 1e12 : m[2] === "B" ? 1e9 : m[2] === "M" ? 1e6 : m[2] === "K" ? 1e3 : 1;
    if (Number.isFinite(base)) mktUsd = base * mult;
  }
  return mktUsd + vol * last * 20;
}

function mapSymbologyItem(item) {
  const sym = String(item.symbolName ?? "").trim().toUpperCase();
  const name = String(item.companyName ?? "").trim() || sym;
  const issueType = String(item.issueType ?? "").toUpperCase();
  const exchange = String(item.exchangeName ?? "US Market").trim();
  const isFund = issueType === "FUND" || (sym.length === 5 && sym.endsWith("X"));
  const isEtf = issueType === "ETF";
  const cls = classifyEquityOrEtfSector(name, isFund, isEtf, exchange);
  const sponsor = extractLiveSponsorLabel(name, isFund, isEtf, cls.sector_label);
  return {
    symbol: sym,
    name,
    universe: cls.universe,
    issuer_or_industry: sponsor,
    sector: cls.sector,
    sector_label: cls.sector_label,
    provider: "CNBC Live Symbology & Adjusted Feed",
    trading_days_per_year: 252.0,
  };
}

export async function buildBroadEdgeUniverse(env) {
  // 22 generic asset-class & sector phrases (zero hardcoded tickers or institution names)
  const discoveryPhrases = [
    "S&P 500",
    "500 Index",
    "Total Stock",
    "Nasdaq 100",
    "Russell 2000",
    "International Index",
    "Emerging Markets",
    "Dividend Equity",
    "Total Bond",
    "Treasury Bond",
    "Corporate Bond",
    "Inflation Protected",
    "Gold Shares",
    "Silver Trust",
    "Commodity",
    "Semiconductor",
    "Technology Select",
    "Health Care",
    "Financial Select",
    "Energy Select",
    "Real Estate",
    "Balanced Fund",
  ];

  const [secCompanies, binanceResp, coinbaseResp, ...symBatches] = await Promise.all([
    getLiveSecCompanies(env).catch(() => []),
    fetch("https://data-api.binance.vision/api/v3/ticker/24hr", {
      signal: AbortSignal.timeout(5_500),
    })
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []),
    fetch("https://api.coinbase.com/api/v3/brokerage/market/products?product_type=SPOT&limit=80", {
      headers: { "User-Agent": "OxideQuant-Cloudflare-Edge/4.4", Accept: "application/json" },
      signal: AbortSignal.timeout(5_500),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    ...discoveryPhrases.map((p) => cnbcSymLookup(p, 14)),
  ]);

  const bySymbol = new Map();

  // 1. Top 650 primary US exchange-listed (NYSE / Nasdaq / CBOE) SEC Equities across 12 sectors & 4 cap tiers
  const primaryListedEquities = secCompanies.filter((c) => {
    const ex = String(c.exchange || "").toUpperCase();
    return ex === "NASDAQ" || ex === "NYSE" || ex === "CBOE";
  });
  const equityPool = primaryListedEquities.length >= 200 ? primaryListedEquities : secCompanies;
  const classifiedEquities = [];
  for (let idx = 0; idx < Math.min(650, equityPool.length); idx++) {
    const c = equityPool[idx];
    const cls = classifyEquityOrEtfSector(c.name, false, false, c.exchange);
    const tier =
      idx < 45
        ? "Mega-Cap"
        : idx < 180
        ? "Large-Cap"
        : idx < 420
        ? "Mid-Cap"
        : "Emerging Cap";
    const entry = {
      symbol: c.ticker,
      name: c.name,
      universe: c.exchange === "Nasdaq" ? "Nasdaq Listed" : "NYSE Listed",
      issuer_or_industry: `${tier} · ${cls.sector_label} · CIK ${c.cik}`,
      market_tier: tier,
      sec_rank: idx + 1,
      sector: cls.sector,
      sector_label: cls.sector_label,
      provider: "SEC EDGAR Live Registry + CNBC Feed",
      trading_days_per_year: 252.0,
    };
    classifiedEquities.push(entry);
    bySymbol.set(c.ticker, entry);
  }

  // 2. Broad Equity ETFs, Fixed-Income/Commodity ETFs & Open-End Mutual Funds
  const rawEtfSyms = [];
  const rawBondCmdSyms = [];
  const rawFundSyms = [];
  for (const batch of symBatches) {
    for (const raw of batch) {
      if (raw.countryCode && raw.countryCode !== "US") continue;
      const sym = String(raw.symbolName ?? "").trim().toUpperCase();
      if (!sym || sym.includes("'") || sym.includes(".") || sym.length > 5) continue;
      const t = String(raw.issueType ?? "").toUpperCase();
      if (t !== "ETF" && t !== "FUND") continue;
      if (!bySymbol.has(sym)) {
        const mapped = mapSymbologyItem(raw);
        bySymbol.set(sym, mapped);
        if (mapped.sector === "fixed_income_commodity") rawBondCmdSyms.push(sym);
        else if (mapped.sector === "passive_etf") rawEtfSyms.push(sym);
        else if (mapped.sector === "mutual_fund") rawFundSyms.push(sym);
      }
    }
  }

  const quotes = await cnbcBatchQuotes([
    ...rawEtfSyms.slice(0, 30),
    ...rawBondCmdSyms.slice(0, 20),
    ...rawFundSyms.slice(0, 30),
  ]);

  const etfSymbols = rawEtfSyms
    .filter((s) => (parseNum(quotes.get(s)?.last) ?? 0) > 4)
    .sort((a, b) => parseLiquidityScore(quotes.get(b)) - parseLiquidityScore(quotes.get(a)));

  const bondCmdSymbols = rawBondCmdSyms
    .filter((s) => (parseNum(quotes.get(s)?.last) ?? 0) > 4)
    .sort((a, b) => parseLiquidityScore(quotes.get(b)) - parseLiquidityScore(quotes.get(a)));

  const fundSymbols = rawFundSyms
    .filter((s) => (parseNum(quotes.get(s)?.last) ?? 0) > 4)
    .sort((a, b) => (parseNum(quotes.get(b)?.last) ?? 0) - (parseNum(quotes.get(a)?.last) ?? 0));

  // 3. Top 18 High-Liquidity 24/7 Spot Digital Assets (Binance Vision + Coinbase v3 Spot Fallback for North American PoPs)
  const cryptoSymbols = [];
  if (Array.isArray(binanceResp) && binanceResp.length > 0) {
    const activeUsdt = binanceResp
      .filter((r) => {
        const s = String(r?.symbol ?? "");
        if (!s.endsWith("USDT")) return false;
        const last = Number(r?.lastPrice ?? 0);
        const qv = Number(r?.quoteVolume ?? 0);
        if (!(qv > 15_000_000 && last > 0)) return false;
        if (last >= 0.96 && last <= 1.04) return false;
        return true;
      })
      .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, 18);

    for (const r of activeUsdt) {
      const base = String(r.symbol).slice(0, -4);
      const pair = `${base}-USD`;
      if (!bySymbol.has(pair)) {
        cryptoSymbols.push(pair);
        bySymbol.set(pair, {
          symbol: pair,
          name: `${base} / USD Live Spot`,
          universe: "Crypto Spot",
          issuer_or_industry: `24h Vol $${(Number(r.quoteVolume) / 1e6).toFixed(0)}M`,
          sector: "crypto_spot",
          sector_label: "Digital Assets (24/7)",
          provider: "Binance Vision + Coinbase Live Feed",
          trading_days_per_year: 365.25,
        });
      }
    }
  }

  if (cryptoSymbols.length < 6 && Array.isArray(coinbaseResp?.products)) {
    const cbUsd = coinbaseResp.products
      .filter((p) => {
        if (p?.quote_currency_id !== "USD" || p?.is_disabled || p?.trading_disabled) return false;
        const px = Number(p?.price || 0);
        const qv = Number(p?.approximate_quote_24h_volume || 0);
        if (!(px > 0 && qv > 5_000_000)) return false;
        if (px >= 0.96 && px <= 1.04) return false;
        return true;
      })
      .sort(
        (a, b) =>
          Number(b.approximate_quote_24h_volume || 0) - Number(a.approximate_quote_24h_volume || 0)
      )
      .slice(0, 18);

    for (const p of cbUsd) {
      const pair = String(p.product_id || "").trim().toUpperCase();
      const base = String(p.base_currency_id || pair.replace("-USD", ""));
      if (pair && !bySymbol.has(pair)) {
        cryptoSymbols.push(pair);
        bySymbol.set(pair, {
          symbol: pair,
          name: `${p.base_name || base} / USD Live Spot`,
          universe: "Crypto Spot",
          issuer_or_industry: `24h Vol $${(Number(p.approximate_quote_24h_volume || 0) / 1e6).toFixed(0)}M`,
          sector: "crypto_spot",
          sector_label: "Digital Assets (24/7)",
          provider: "Coinbase Spot Exchange Live Feed",
          trading_days_per_year: 365.25,
        });
      }
    }
  }

  // Secondary cross-cloud fallback (Supabase Deno/AWS live-intel) when CF-to-CF WAF blocks Worker egress on North American PoPs
  if (cryptoSymbols.length < 6) {
    try {
      const sbResp = await fetch(
        "https://ocelzaeagahhwmreothi.supabase.co/functions/v1/live-intel?action=universe",
        {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(6_500),
        }
      );
      if (sbResp.ok) {
        const sbUni = await sbResp.json();
        for (const inst of sbUni?.instruments || []) {
          if (inst?.sector === "crypto_spot" && inst?.symbol && !bySymbol.has(inst.symbol)) {
            cryptoSymbols.push(inst.symbol);
            bySymbol.set(inst.symbol, inst);
          }
        }
      }
    } catch (_) {}
  }

  // Round-robin sector-stratified equity sampler so every industry & market-cap tier is represented
  const sampleStratifiedEquities = (startIdx, endIdx, targetCount) => {
    const slice = classifiedEquities.slice(startIdx, endIdx);
    const buckets = new Map();
    for (const item of slice) {
      const key = item.sector || "listed_equity";
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(item.symbol);
    }
    const queues = Array.from(buckets.values());
    const picked = [];
    let cursor = 0;
    while (picked.length < targetCount && queues.some((q) => cursor < q.length)) {
      for (const q of queues) {
        if (cursor < q.length) {
          picked.push(q[cursor]);
          if (picked.length >= targetCount) break;
        }
      }
      cursor++;
    }
    return picked;
  };

  const instruments = Array.from(bySymbol.values());
  const megaStratified = sampleStratifiedEquities(0, 45, 14);
  const largeStratified = sampleStratifiedEquities(45, 190, 16);
  const midStratified = sampleStratifiedEquities(190, 440, 12);
  const specialistMidPool = sampleStratifiedEquities(45, 380, 44);
  const emergingGrowthPool = sampleStratifiedEquities(280, 650, 46);

  const defaultWatchlist = Array.from(
    new Set([
      ...etfSymbols.slice(0, 2),
      ...bondCmdSymbols.slice(0, 1),
      ...megaStratified.slice(0, 3),
      ...largeStratified.slice(0, 2),
      ...fundSymbols.slice(0, 2),
      ...cryptoSymbols.slice(0, 2),
    ])
  ).filter(Boolean);

  const defaultPortfolio = Array.from(
    new Set([
      ...etfSymbols.slice(0, 2),
      ...bondCmdSymbols.slice(0, 1),
      ...fundSymbols.slice(0, 1),
      ...megaStratified.slice(0, 1),
      ...largeStratified.slice(0, 1),
    ])
  )
    .filter(Boolean)
    .slice(0, 6);

  const broadMultiCapCohort = Array.from(
    new Set([
      ...megaStratified,
      ...largeStratified,
      ...midStratified,
      ...etfSymbols.slice(0, 9),
      ...bondCmdSymbols.slice(0, 6),
      ...fundSymbols.slice(0, 7),
      ...cryptoSymbols.slice(0, 6),
    ])
  ).slice(0, 70);

  const midCapSpecialistsCohort = Array.from(
    new Set([
      ...specialistMidPool,
      ...etfSymbols.slice(3, 9),
      ...fundSymbols.slice(0, 6),
    ])
  ).slice(0, 56);

  const emergingGrowthCohort = Array.from(
    new Set([
      ...emergingGrowthPool,
      ...etfSymbols.slice(0, 4),
      ...cryptoSymbols.slice(0, 6),
    ])
  ).slice(0, 56);

  const etfsFundsIncomeCohort = Array.from(
    new Set([
      ...etfSymbols.slice(0, 16),
      ...bondCmdSymbols.slice(0, 12),
      ...fundSymbols.slice(0, 14),
    ])
  ).slice(0, 42);

  return {
    fetched_at: new Date().toISOString(),
    total_sec_equities_indexed: secCompanies.length,
    categories_indexed: 12,
    instruments,
    default_watchlist: defaultWatchlist,
    default_portfolio: defaultPortfolio,
    screener_symbols: broadMultiCapCohort,
    screener_cohorts: {
      broad_multi_cap: broadMultiCapCohort,
      mid_cap_specialists: midCapSpecialistsCohort,
      emerging_growth: emergingGrowthCohort,
      etfs_funds_income: etfsFundsIncomeCohort,
    },
  };
}

export async function searchEdgeLiveSymbols(env, query) {
  const q = String(query || "").trim();
  if (!q) return { results: [] };
  const upper = q.toUpperCase();
  const [symRows, secCompanies] = await Promise.all([
    cnbcSymLookup(q, 28),
    getLiveSecCompanies(env).catch(() => []),
  ]);

  const bySym = new Map();
  for (const r of symRows) {
    if (r.countryCode && r.countryCode !== "US") continue;
    const sym = String(r.symbolName ?? "").trim().toUpperCase();
    if (!sym || sym.includes("'")) continue;
    bySym.set(sym, mapSymbologyItem(r));
  }

  for (const c of secCompanies) {
    if (bySym.size >= 50) break;
    if (c.ticker.startsWith(upper) || c.name.toUpperCase().includes(upper)) {
      if (!bySym.has(c.ticker)) {
        const cls = classifyEquityOrEtfSector(c.name, false, false, c.exchange);
        bySym.set(c.ticker, {
          symbol: c.ticker,
          name: c.name,
          universe: c.exchange === "Nasdaq" ? "Nasdaq Listed" : "NYSE Listed",
          issuer_or_industry: `${cls.sector_label} · CIK ${c.cik}`,
          sector: cls.sector,
          sector_label: cls.sector_label,
          provider: "SEC EDGAR Live Registry + CNBC Feed",
          trading_days_per_year: 252.0,
        });
      }
    }
  }

  return { results: Array.from(bySym.values()).slice(0, 45) };
}

export async function discoverEdge13fInstitutions(env, searchParams) {
  const q = (searchParams.get("q") || "").trim();
  const categoryId = (searchParams.get("category") || "all_recent").trim();
  const page = Math.max(0, Math.min(20, Number(searchParams.get("page")) || 0));
  const windowDays = Math.max(30, Math.min(1825, Number(searchParams.get("days")) || 365));

  const catSpec =
    INSTITUTION_13F_CATEGORIES.find((c) => c.id === categoryId) || INSTITUTION_13F_CATEGORIES[0];

  if (q && /^\d{4,10}$/.test(q)) {
    const cik = padCik(q);
    const subResp = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
      headers: SEC_HEADERS,
      signal: AbortSignal.timeout(7_000),
    });
    if (subResp.ok) {
      const sub = await subResp.json();
      const forms = sub?.filings?.recent?.form || [];
      const dates = sub?.filings?.recent?.filingDate || [];
      const idx = forms.findIndex((f) => f === "13F-HR" || f === "13F-HR/A");
      const name = String(sub?.name || `CIK ${cik}`);
      const formType = idx >= 0 ? forms[idx] : "13F-HR";
      const city = sub?.addresses?.business?.city || "";
      const st = sub?.addresses?.business?.stateOrCountry || "";
      return {
        category: categoryId,
        category_label: catSpec.label,
        categories: INSTITUTION_13F_CATEGORIES.map(({ id, label }) => ({ id, label })),
        page: 0,
        window_days: windowDays,
        total_estimate: 1,
        has_more: false,
        institutions: [
          {
            cik,
            name,
            latest_filing_date: idx >= 0 ? dates[idx] : "",
            form_type: formType,
            category_label: inferInstitutionCategoryLabel(name, formType),
            location: [city, st].filter(Boolean).join(", "),
          },
        ],
      };
    }
    return {
      category: categoryId,
      category_label: catSpec.label,
      categories: INSTITUTION_13F_CATEGORIES.map(({ id, label }) => ({ id, label })),
      page: 0,
      window_days: windowDays,
      total_estimate: 0,
      has_more: false,
      institutions: [],
    };
  }

  const now = new Date();
  const start = new Date(now.getTime() - windowDays * 86400_000).toISOString().slice(0, 10);
  const end = now.toISOString().slice(0, 10);
  const qLower = q.toLowerCase();
  const results = [];
  const seen = new Set();

  if (q) {
    const secCompanies = await getLiveSecCompanies(env).catch(() => []);
    const matchedPublic = secCompanies
      .filter((c) => c.name.toLowerCase().includes(qLower) || c.ticker === q.toUpperCase())
      .slice(0, 4);
    await Promise.all(
      matchedPublic.map(async (c) => {
        try {
          const r = await fetch(`https://data.sec.gov/submissions/CIK${c.cik}.json`, {
            headers: SEC_HEADERS,
            signal: AbortSignal.timeout(4_500),
          });
          if (!r.ok) return;
          const sub = await r.json();
          const forms = sub?.filings?.recent?.form || [];
          const dates = sub?.filings?.recent?.filingDate || [];
          const idx = forms.findIndex((f) => f === "13F-HR" || f === "13F-HR/A");
          if (idx >= 0 && !seen.has(c.cik)) {
            seen.add(c.cik);
            const name = String(sub?.name || c.name);
            results.push({
              cik: c.cik,
              name,
              latest_filing_date: dates[idx] || "",
              form_type: forms[idx],
              category_label: inferInstitutionCategoryLabel(name, forms[idx]),
              location: [sub?.addresses?.business?.city, sub?.addresses?.business?.stateOrCountry]
                .filter(Boolean)
                .join(", "),
              nameMatch: true,
            });
          }
        } catch (_) {}
      })
    );
  }

  const offset = page * 45;
  const eftsUrls = q
    ? [
        `https://efts.sec.gov/LATEST/search-index?entityName=${encodeURIComponent(
          q
        )}&forms=13F-HR,13F-HR/A&dateRange=custom&startdt=${start}&enddt=${end}&from=${offset}&size=60`,
        `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(
          q
        )}&forms=13F-HR,13F-HR/A&dateRange=custom&startdt=${start}&enddt=${end}&from=${offset}&size=60`,
      ]
    : catSpec.facets.map((facet) => {
        const perFrom = page * 20;
        return `https://efts.sec.gov/LATEST/search-index?entityName=${encodeURIComponent(
          facet
        )}&forms=${encodeURIComponent(
          catSpec.form
        )}&dateRange=custom&startdt=${start}&enddt=${end}&from=${perFrom}&size=35`;
      });

  const responses = await Promise.all(
    eftsUrls.map((u) =>
      fetch(u, { headers: SEC_HEADERS, signal: AbortSignal.timeout(7_500) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    )
  );

  let totalEstimate = 0;
  for (const data of responses) {
    totalEstimate += Number(data?.hits?.total?.value || 0);
    for (const h of data?.hits?.hits || []) {
      const src = h?._source;
      const rawCik = Array.isArray(src?.ciks) ? src.ciks[0] : null;
      if (!rawCik) continue;
      const cik = padCik(rawCik);
      if (seen.has(cik)) continue;
      const rawDisplay = Array.isArray(src?.display_names) ? String(src.display_names[0] || "") : "";
      const cleanName = rawDisplay.replace(/\s*\(CIK\s*\d+\)\s*$/i, "").trim() || `CIK ${cik}`;
      const formType =
        src?.form ||
        (Array.isArray(src?.root_forms) ? src.root_forms[0] : null) ||
        catSpec.form;
      const location = Array.isArray(src?.biz_locations) ? String(src.biz_locations[0] || "") : "";
      seen.add(cik);
      results.push({
        cik,
        name: cleanName,
        latest_filing_date: String(src?.file_date || ""),
        form_type: formType,
        category_label: inferInstitutionCategoryLabel(cleanName, formType),
        location,
        nameMatch: q ? cleanName.toLowerCase().includes(qLower) : true,
      });
    }
  }

  results.sort((a, b) => {
    if (a.nameMatch !== b.nameMatch) return a.nameMatch ? -1 : 1;
    return b.latest_filing_date.localeCompare(a.latest_filing_date);
  });

  const maxPerPage = 48;
  const sliced = results.slice(0, maxPerPage).map(({ nameMatch, ...rest }) => rest);
  const hasMore = results.length > maxPerPage || totalEstimate > (page + 1) * maxPerPage;

  return {
    category: categoryId,
    category_label: catSpec.label,
    categories: INSTITUTION_13F_CATEGORIES.map(({ id, label }) => ({ id, label })),
    page,
    window_days: windowDays,
    total_estimate: Math.max(totalEstimate, sliced.length),
    has_more: hasMore,
    institutions: sliced,
  };
}

function extractXmlTag(block, tagName) {
  const re = new RegExp(`<(?:\\w+:)?${tagName}[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?${tagName}>`, "i");
  const m = block.match(re);
  return m ? m[1].trim() : "";
}

function parse13fXmlTable(xmlText) {
  const agg = new Map();
  let callCount = 0;
  let putCount = 0;
  const blockRe = /<(?:\w+:)?infoTable\b[^>]*>([\s\S]*?)<\/(?:\w+:)?infoTable>/gi;
  let match;
  while ((match = blockRe.exec(xmlText)) !== null) {
    const block = match[1];
    const putCall = extractXmlTag(block, "putCall").toUpperCase();
    if (putCall.includes("CALL")) {
      callCount++;
      continue;
    }
    if (putCall.includes("PUT")) {
      putCount++;
      continue;
    }
    const issuer = extractXmlTag(block, "nameOfIssuer").replace(/&amp;/g, "&");
    const cusip = extractXmlTag(block, "cusip");
    const titleOfClass = extractXmlTag(block, "titleOfClass");
    const val = Number(extractXmlTag(block, "value") || "0");
    const shrs = Number(extractXmlTag(block, "sshPrnamt") || "0");
    if (!issuer || !(val > 0)) continue;
    const key = cusip || normalizeCompanyName(issuer);
    const prev = agg.get(key);
    if (prev) {
      prev.value += val;
      prev.shares += shrs;
    } else {
      agg.set(key, { key, cusip, issuer, titleOfClass, value: val, shares: shrs });
    }
  }
  const positions = Array.from(agg.values()).sort((a, b) => b.value - a.value);
  return { positions, callCount, putCount };
}

async function fetchAccession13fXml(numericCik, accessionNumber) {
  const accNoDash = accessionNumber.replace(/-/g, "");
  const dirResp = await fetch(
    `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/index.json`,
    { headers: SEC_HEADERS, signal: AbortSignal.timeout(8_000) }
  );
  if (!dirResp.ok) throw new Error(`SEC 13F archive index HTTP ${dirResp.status}`);
  const dirJson = await dirResp.json();
  const items = dirJson?.directory?.item || [];
  const infoXml = items.find((it) => {
    const n = String(it?.name || "").toLowerCase();
    return n.endsWith(".xml") && !n.includes("primary_doc");
  });
  if (!infoXml) throw new Error(`No 13F informationTable XML found in accession ${accessionNumber}`);

  const xmlResp = await fetch(
    `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/${infoXml.name}`,
    { headers: SEC_HEADERS, signal: AbortSignal.timeout(12_000) }
  );
  if (!xmlResp.ok) throw new Error(`SEC 13F XML HTTP ${xmlResp.status}`);
  return await readBoundedText(xmlResp);
}

async function resolveIssuerSymbol(issuerName, secCompanies) {
  const norm = normalizeCompanyName(issuerName);
  if (!norm) return null;
  if (issuerSymMemo.has(norm)) return issuerSymMemo.get(norm);
  if (issuerSymMemo.size > 4000) issuerSymMemo.clear();

  const exact = secCompanies.find((c) => c.normName === norm);
  if (exact) {
    issuerSymMemo.set(norm, exact.ticker);
    return exact.ticker;
  }

  const firstTwo = norm.split(" ").slice(0, 2).join(" ");
  if (firstTwo.length >= 4) {
    const pref = secCompanies.find(
      (c) => c.normName.startsWith(firstTwo) || norm.startsWith(c.normName)
    );
    if (pref && pref.normName.length >= 3) {
      issuerSymMemo.set(norm, pref.ticker);
      return pref.ticker;
    }
  }

  const query = issuerName.split(/\s+/).slice(0, 2).join(" ");
  const symMatches = await cnbcSymLookup(query, 5);
  const usStock = symMatches.find(
    (m) =>
      (!m.countryCode || m.countryCode === "US") &&
      (m.issueType === "STOCK" || m.issueType === "ETF") &&
      m.symbolName &&
      !m.symbolName.includes("'")
  );
  if (usStock?.symbolName) {
    const sym = usStock.symbolName.trim().toUpperCase();
    issuerSymMemo.set(norm, sym);
    return sym;
  }
  return null;
}

export async function fetchEdgeInstitution13F(env, rawCik, topLimit = 25) {
  const cik = padCik(rawCik);
  const capN = Math.max(10, Math.min(40, Number(topLimit) || 25));

  const subResp = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(8_000),
  });
  if (!subResp.ok) {
    throw new Error(`SEC EDGAR submissions HTTP ${subResp.status} for CIK ${cik}`);
  }
  const sub = await subResp.json();
  const institutionName = String(sub?.name || `CIK ${cik}`);
  const sicDesc = String(sub?.sicDescription || "Institutional Investment Manager");
  const location = [sub?.addresses?.business?.city, sub?.addresses?.business?.stateOrCountry]
    .filter(Boolean)
    .join(", ");

  const recent = sub?.filings?.recent || {};
  const forms = recent.form || [];
  const accessions = recent.accessionNumber || [];
  const filingDates = recent.filingDate || [];
  const reportDates = recent.reportDate || [];

  const matchingIndices = [];
  for (let i = 0; i < forms.length; i++) {
    if (forms[i] === "13F-HR" || forms[i] === "13F-HR/A") matchingIndices.push(i);
  }
  if (!matchingIndices.length) {
    throw new Error(`${institutionName} (CIK ${cik}) has no recent Form 13F-HR filing.`);
  }

  const latestIdx = matchingIndices[0];
  const priorIdx = matchingIndices.length > 1 ? matchingIndices[1] : -1;
  const accessionNumber = accessions[latestIdx];
  const formType = forms[latestIdx] || "13F-HR";
  const filingDate = filingDates[latestIdx] || "";
  const reportDate = reportDates[latestIdx] || "";
  const priorReportDate = priorIdx >= 0 ? reportDates[priorIdx] || "" : "";
  const numericCik = String(Number(cik));

  const [latestXml, priorXml, secCompanies] = await Promise.all([
    fetchAccession13fXml(numericCik, accessionNumber),
    priorIdx >= 0
      ? fetchAccession13fXml(numericCik, accessions[priorIdx]).catch(() => null)
      : Promise.resolve(null),
    getLiveSecCompanies(env).catch(() => []),
  ]);

  const { positions: allPositions, callCount, putCount } = parse13fXmlTable(latestXml);
  const grandTotalValue = allPositions.reduce((s, p) => s + p.value, 0) || 1;

  const priorByKey = new Map();
  let priorTotalValue = null;
  if (priorXml) {
    const parsedPrior = parse13fXmlTable(priorXml);
    const pSum = parsedPrior.positions.reduce((s, p) => s + p.value, 0);
    if (pSum > 0) priorTotalValue = pSum;
    for (const p of parsedPrior.positions) {
      priorByKey.set(p.key, p);
    }
  }

  const qoqAumChangePct =
    priorTotalValue != null
      ? Number((((grandTotalValue - priorTotalValue) / priorTotalValue) * 100).toFixed(1))
      : null;

  let hhi = 0;
  for (const p of allPositions) {
    const w = (p.value / grandTotalValue) * 100;
    hhi += w * w;
  }
  const top5WeightPct = allPositions
    .slice(0, 5)
    .reduce((s, p) => s + (p.value / grandTotalValue) * 100, 0);
  const top10WeightPct = allPositions
    .slice(0, 10)
    .reduce((s, p) => s + (p.value / grandTotalValue) * 100, 0);

  const candidates = allPositions.slice(0, capN + 5);
  const resolved = await Promise.all(
    candidates.map(async (pos) => {
      const symbol = await resolveIssuerSymbol(pos.issuer, secCompanies);
      return { ...pos, symbol };
    })
  );

  const merged = [];
  for (const r of resolved) {
    const sym = r.symbol || r.cusip;
    const existing = merged.find((m) => m.symbol === sym);
    if (existing) {
      existing.value += r.value;
      existing.shares += r.shares;
      existing.weight_pct = (existing.value / grandTotalValue) * 100;
    } else {
      merged.push({
        key: r.key,
        symbol: sym,
        issuer: r.issuer,
        cusip: r.cusip,
        value: r.value,
        shares: r.shares,
        weight_pct: (r.value / grandTotalValue) * 100,
      });
    }
  }
  merged.sort((a, b) => b.value - a.value);
  const topHoldings = merged.slice(0, capN);

  const tradeableSyms = topHoldings
    .map((h) => h.symbol)
    .filter((s) => /^[A-Z.\-]{1,6}$/.test(s));
  const liveQuotes = await cnbcBatchQuotes(tradeableSyms);

  let wSum = 0;
  let roeWeighted = 0;
  let fpeWeighted = 0;
  let fpeWeight = 0;
  let gmWeighted = 0;
  let nmWeighted = 0;
  let betaWeighted = 0;
  let betaWeight = 0;

  const enrichedHoldings = topHoldings.map((h) => {
    const q = liveQuotes.get(h.symbol);
    const liveName = typeof q?.name === "string" && q.name.trim() ? q.name.trim() : h.issuer;
    const lastPrice = parseNum(q?.last);
    const changePct = parseNum(q?.change_pct);
    const fpe = parseNum(q?.fpe) ?? parseNum(q?.pe);
    const roe = parseNum(q?.ROETTM);
    const gm = parseNum(q?.GROSMGNTTM);
    const nm = parseNum(q?.NETPROFTTM);
    const beta = parseNum(q?.beta);
    const divY = parseNum(q?.dividendyield);

    const w = Math.max(0.01, h.weight_pct);
    if (roe != null) {
      roeWeighted += roe * w;
      wSum += w;
    }
    if (fpe != null && fpe > 0 && fpe < 150) {
      fpeWeighted += fpe * w;
      fpeWeight += w;
    }
    if (gm != null) gmWeighted += gm * w;
    if (nm != null) nmWeighted += nm * w;
    if (beta != null) {
      betaWeighted += beta * w;
      betaWeight += w;
    }

    let qoqAction = "REPORTED";
    let qoqSharesChangePct = null;
    if (priorTotalValue != null) {
      const prev = priorByKey.get(h.key) || priorByKey.get(h.cusip);
      if (!prev) {
        qoqAction = "NEW_BUY";
        qoqSharesChangePct = 100.0;
      } else if (prev.shares > 0) {
        const delta = ((h.shares - prev.shares) / prev.shares) * 100;
        qoqSharesChangePct = Number(delta.toFixed(1));
        qoqAction = delta >= 5.0 ? "ADDED" : delta <= -5.0 ? "TRIMMED" : "HELD";
      } else {
        qoqAction = "HELD";
        qoqSharesChangePct = 0.0;
      }
    }

    return {
      symbol: h.symbol,
      name: liveName,
      cusip: h.cusip,
      reported_value_usd: Math.round(h.value),
      shares: Math.round(h.shares),
      weight_pct: Number(h.weight_pct.toFixed(2)),
      qoq_action: qoqAction,
      qoq_shares_change_pct: qoqSharesChangePct,
      live_price: lastPrice,
      day_change_pct: changePct,
      forward_pe: fpe,
      roe_pct: roe,
      gross_margin_pct: gm,
      net_margin_pct: nm,
      dividend_yield_pct: divY,
      beta,
    };
  });

  const accNoDash = accessionNumber.replace(/-/g, "");
  return {
    cik,
    institution_name: institutionName,
    institution_category: inferInstitutionCategoryLabel(institutionName, formType),
    sic_description: sicDesc,
    location,
    form_type: formType,
    accession_number: accessionNumber,
    filing_date: filingDate,
    report_period: reportDate,
    prior_report_period: priorReportDate,
    sec_filing_url: `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/${accessionNumber}-index.htm`,
    total_reported_value_usd: Math.round(grandTotalValue),
    qoq_aum_change_pct: qoqAumChangePct,
    total_positions_count: allPositions.length,
    call_option_positions_count: callCount,
    put_option_positions_count: putCount,
    concentration_metrics: {
      hhi_index: Math.round(hhi),
      top5_weight_pct: Number(top5WeightPct.toFixed(1)),
      top10_weight_pct: Number(top10WeightPct.toFixed(1)),
    },
    empirical_factor_profile: {
      weighted_roe_pct: wSum > 0 ? Number((roeWeighted / wSum).toFixed(1)) : null,
      weighted_forward_pe: fpeWeight > 0 ? Number((fpeWeighted / fpeWeight).toFixed(1)) : null,
      weighted_gross_margin_pct: wSum > 0 ? Number((gmWeighted / wSum).toFixed(1)) : null,
      weighted_net_margin_pct: wSum > 0 ? Number((nmWeighted / wSum).toFixed(1)) : null,
      weighted_beta: betaWeight > 0 ? Number((betaWeighted / betaWeight).toFixed(2)) : null,
    },
    holdings: enrichedHoldings,
  };
}
