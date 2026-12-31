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
    id: "superstar_funds",
    label: "Superstar Funds & Legends",
    form: "13F-HR",
    facets: [],
  },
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

export function padCik(raw) {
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

export function normalizeCompanyName(raw) {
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
      /(TREASURY|BOND|FIXED INCOME|CORPORATE BOND|AGGREGATE|TIPS|INFLATION|MUNICIPAL|YIELD|GOLD|SILVER|COMMODIT|OIL|METAL)/.test(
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
      const rawFq = json?.FormattedQuoteResult?.FormattedQuote;
      const fqList = Array.isArray(rawFq) ? rawFq : rawFq ? [rawFq] : [];
      for (const q of fqList) {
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
  // 24 generic asset-class & sector phrases (zero hardcoded tickers or institution names)
  const discoveryPhrases = [
    "S&P 500",
    "500 Index",
    "Total Stock",
    "Nasdaq 100",
    "Russell 2000",
    "Small Cap ETF",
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
    "Growth Fund",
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
      headers: { "User-Agent": "OxideQuant-Cloudflare-Edge/6.5", Accept: "application/json" },
      signal: AbortSignal.timeout(5_500),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    ...discoveryPhrases.map((p) => cnbcSymLookup(p, 18)),
  ]);

  const bySymbol = new Map();

  // 1. Top 1,000 primary US exchange-listed (NYSE / Nasdaq / CBOE) SEC Equities across 12 sectors & 4 cap tiers
  const primaryListedEquities = secCompanies.filter((c) => {
    const ex = String(c.exchange || "").toUpperCase();
    return ex === "NASDAQ" || ex === "NYSE" || ex === "CBOE";
  });
  const equityPool = primaryListedEquities.length >= 200 ? primaryListedEquities : secCompanies;
  const classifiedEquities = [];
  for (let idx = 0; idx < Math.min(1000, equityPool.length); idx++) {
    const c = equityPool[idx];
    const cls = classifyEquityOrEtfSector(c.name, false, false, c.exchange);
    const tier =
      idx < 80
        ? "Mega-Cap"
        : idx < 280
        ? "Large-Cap"
        : idx < 620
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
    ...rawEtfSyms.slice(0, 50),
    ...rawBondCmdSyms.slice(0, 30),
    ...rawFundSyms.slice(0, 45),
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
  const megaStratified = sampleStratifiedEquities(0, 80, 55);
  const largeStratified = sampleStratifiedEquities(80, 280, 75);
  const midStratified = sampleStratifiedEquities(280, 620, 55);
  const emergingStratified = sampleStratifiedEquities(620, 1000, 25);
  const megaLargePool = sampleStratifiedEquities(0, 280, 150);
  const specialistMidPool = sampleStratifiedEquities(220, 650, 106);
  const emergingGrowthPool = sampleStratifiedEquities(520, 1000, 106);
  const deepSec500Pool = sampleStratifiedEquities(0, 1000, 500);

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
      ...emergingStratified,
      ...etfSymbols.slice(0, 16),
      ...bondCmdSymbols.slice(0, 10),
      ...fundSymbols.slice(0, 10),
      ...cryptoSymbols.slice(0, 8),
    ])
  ).slice(0, 250);

  const megaLargeLeadersCohort = Array.from(new Set(megaLargePool)).slice(0, 150);

  const midCapSpecialistsCohort = Array.from(
    new Set([
      ...specialistMidPool,
      ...etfSymbols.slice(3, 12),
      ...fundSymbols.slice(0, 8),
    ])
  ).slice(0, 120);

  const emergingGrowthCohort = Array.from(
    new Set([
      ...emergingGrowthPool,
      ...etfSymbols.slice(0, 6),
      ...cryptoSymbols.slice(0, 10),
    ])
  ).slice(0, 120);

  const etfsFundsIncomeCohort = Array.from(
    new Set([
      ...etfSymbols.slice(0, 32),
      ...bondCmdSymbols.slice(0, 22),
      ...fundSymbols.slice(0, 26),
    ])
  ).slice(0, 80);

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
      mega_large_leaders: megaLargeLeadersCohort,
      mid_cap_specialists: midCapSpecialistsCohort,
      emerging_growth: emergingGrowthCohort,
      etfs_funds_income: etfsFundsIncomeCohort,
      deep_sec_500: deepSec500Pool,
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

// World's most-followed institutional 13F filers matched LIVE against official SEC EDGAR
// quarterly form.idx (zero hardcoded CIKs, zero hardcoded holdings or static picks).
const SUPERSTAR_13F_SPECS = [
  { re: /^BERKSHIRE HATHAWAY INC$/i, style: "Value Compounder · Berkshire" },
  { re: /^DUQUESNE FAMILY OFFICE/i, style: "Macro & Growth · Family Office" },
  { re: /^PERSHING SQUARE/i, style: "Concentrated Activist" },
  { re: /^BRIDGEWATER ASSOCIATES/i, style: "Global Macro · All-Weather" },
  { re: /^CITADEL ADVISORS/i, style: "Multi-Strategy Giant" },
  { re: /^RENAISSANCE TECHNOLOGIES/i, style: "Quantitative Systematic" },
  { re: /^HIMALAYA CAPITAL MANAGEMENT/i, style: "Global Quality Value" },
  { re: /^BAUPOST GROUP/i, style: "Margin-of-Safety Value" },
  { re: /^APPALOOSA\b/i, style: "Opportunistic Macro & Event" },
  { re: /^COATUE MANAGEMENT/i, style: "Tech & AI Growth" },
  { re: /^TIGER GLOBAL MANAGEMENT/i, style: "Tiger Cub · Tech Growth" },
  { re: /^VIKING GLOBAL INVESTORS/i, style: "Tiger Cub · Long/Short" },
  { re: /^LONE PINE CAPITAL/i, style: "Tiger Cub · Growth" },
  { re: /^THIRD POINT LLC/i, style: "Event-Driven Activist" },
  { re: /^POINT72 ASSET MANAGEMENT/i, style: "Multi-Strategy Platform" },
  { re: /^MILLENNIUM MANAGEMENT/i, style: "Multi-Strategy Platform" },
  { re: /^TWO SIGMA ADVISERS/i, style: "Quantitative Systematic" },
  { re: /^D\.?\s*E\.?\s*SHAW/i, style: "Quantitative & Macro" },
  { re: /^SOROS FUND MANAGEMENT/i, style: "Global Macro · Family Office" },
  { re: /^ELLIOTT INVESTMENT MANAGEMENT/i, style: "Global Activist & Credit" },
  { re: /^STARBOARD VALUE/i, style: "Constructive Activist" },
  { re: /^VALUEACT HOLDINGS/i, style: "Constructive Activist" },
  { re: /^TCI FUND MANAGEMENT/i, style: "Concentrated Quality Compounder" },
  { re: /^AKRE CAPITAL MANAGEMENT/i, style: "Compounding Machine" },
  { re: /^FUNDSMITH INVESTMENT/i, style: "Quality Compounders" },
  { re: /^ALTIMETER CAPITAL MANAGEMENT/i, style: "Cloud & AI Crossover" },
  { re: /^DRAGONEER INVESTMENT GROUP/i, style: "Growth Crossover" },
  { re: /^ARK INVESTMENT MANAGEMENT/i, style: "Disruptive Innovation" },
  { re: /^GATES FOUNDATION TRUST/i, style: "Iconic Foundation Trust" },
  { re: /^DALAL STREET,\s*LLC$/i, style: "Concentrated Deep Value" },
  { re: /^DAILY JOURNAL CORP$/i, style: "Concentrated Value" },
  { re: /^MARKEL GROUP INC/i, style: "Insurance Float Compounder" },
  { re: /^FAIRFAX FINANCIAL HOLDINGS/i, style: "Value & Insurance Holding" },
  { re: /^ICAHN CARL C$/i, style: "Activist Value Investor" },
  { re: /^BLACKROCK,\s*INC/i, style: "Global Asset Manager" },
  { re: /^VANGUARD ADVISERS INC$/i, style: "Index & Asset Manager" },
  { re: /^FMR LLC$/i, style: "Fidelity Institutional" },
  { re: /^STATE STREET CORP$/i, style: "Global Index & Custody" },
  { re: /^NORGES BANK$/i, style: "Sovereign Wealth Fund" },
  { re: /^T\.?\s*ROWE PRICE INVESTMENT MANAGEMENT/i, style: "Active Fundamental Manager" },
  { re: /^DODGE & COX$/i, style: "Long-Term Fundamental Value" },
  { re: /^BAILLIE GIFFORD & CO$/i, style: "Long-Duration Growth" },
  { re: /^SANDS CAPITAL MANAGEMENT/i, style: "Concentrated Growth" },
  { re: /^AQR CAPITAL MANAGEMENT/i, style: "Factor Quantitative" },
  { re: /^JANE STREET GROUP/i, style: "Quantitative Market Maker" },
  { re: /^SUSQUEHANNA INTERNATIONAL GROUP/i, style: "Quantitative Options & Equity" },
  { re: /^MAVERICK CAPITAL LTD$/i, style: "Tiger Cub · Fundamental L/S" },
  { re: /^GLENVIEW CAPITAL MANAGEMENT/i, style: "Healthcare & Event Hedge Fund" },
  { re: /^CAUSEWAY CAPITAL MANAGEMENT/i, style: "Global Fundamental Value" },
  { re: /^HARVARD MANAGEMENT CO/i, style: "University Endowment" },
  { re: /^CALIFORNIA PUBLIC EMPLOYEES RETIREMENT/i, style: "Public Pension Giant" },
];

async function discoverLiveSuperstar13fFunds() {
  const now = new Date();
  let yr = now.getUTCFullYear();
  let qtr = Math.floor(now.getUTCMonth() / 3) + 1;
  const candidateQuarters = [];
  for (let i = 0; i < 3; i++) {
    candidateQuarters.push({ yr, qtr });
    qtr -= 1;
    if (qtr <= 0) {
      qtr = 4;
      yr -= 1;
    }
  }

  const matchedBySpecIdx = new Map();
  let total13fIndexed = 0;

  for (const { yr: y, qtr: q } of candidateQuarters) {
    if (matchedBySpecIdx.size >= 40) break;
    try {
      const resp = await fetch(
        `https://www.sec.gov/Archives/edgar/full-index/${y}/QTR${q}/form.idx`,
        { headers: SEC_HEADERS, signal: AbortSignal.timeout(8_500) }
      );
      if (!resp.ok) continue;
      const txt = await resp.text();
      const startIdx = txt.indexOf("\n13F-HR ");
      if (startIdx < 0) continue;
      const endIdx = txt.indexOf("\n13F-NT", startIdx);
      const block = txt.slice(startIdx + 1, endIdx > startIdx ? endIdx : undefined);

      let pos = 0;
      while (pos < block.length) {
        let nl = block.indexOf("\n", pos);
        if (nl < 0) nl = block.length;
        const line = block.slice(pos, nl);
        pos = nl + 1;
        if (!line.startsWith("13F-HR ")) {
          if (line.startsWith("13F-HR/A")) continue;
          if (line.length > 0 && !line.startsWith("13F-HR")) break;
          continue;
        }
        total13fIndexed += 1;
        // Official SEC fixed-width form.idx columns: form(0..12) name(12..74) cik(74..86) date(86..98)
        const name = line.slice(12, 74).trim();
        if (!name) continue;
        const rest = line.slice(74).trim().split(/\s+/);
        const rawCik = rest[0] || "";
        const fileDate = rest[1] || "";
        if (!/^\d+$/.test(rawCik)) continue;

        for (let sIdx = 0; sIdx < SUPERSTAR_13F_SPECS.length; sIdx++) {
          const spec = SUPERSTAR_13F_SPECS[sIdx];
          if (spec.re.test(name)) {
            const prev = matchedBySpecIdx.get(sIdx);
            if (!prev || fileDate > prev.latest_filing_date) {
              matchedBySpecIdx.set(sIdx, {
                cik: padCik(rawCik),
                name,
                latest_filing_date: fileDate,
                form_type: "13F-HR",
                category_label: spec.style,
                location: "",
              });
            }
            break;
          }
        }
      }
      if (matchedBySpecIdx.size >= 30) break;
    } catch (_) {}
  }

  const ordered = [];
  const seenCik = new Set();
  for (let sIdx = 0; sIdx < SUPERSTAR_13F_SPECS.length; sIdx++) {
    const item = matchedBySpecIdx.get(sIdx);
    if (item && !seenCik.has(item.cik)) {
      seenCik.add(item.cik);
      ordered.push(item);
    }
  }
  return { institutions: ordered, total13fIndexed };
}

export function extractWebsiteDomain(rawUrl) {
  const s = String(rawUrl || "").trim().toLowerCase();
  if (!s) return "";
  const cleaned = s
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0]
    .trim();
  return /^[a-z0-9][a-z0-9.-]{2,80}\.[a-z]{2,12}$/.test(cleaned) ? cleaned : "";
}

async function attachLiveSecInstitutionTickers(institutions, env) {
  if (!Array.isArray(institutions) || !institutions.length) return institutions;
  const secCompanies = await getLiveSecCompanies(env).catch(() => []);
  if (!secCompanies.length) return institutions;
  const byCik = new Map();
  for (const c of secCompanies) {
    if (c?.cik && c?.ticker && !byCik.has(c.cik)) {
      byCik.set(c.cik, c.ticker);
    }
  }
  return institutions.map((inst) => {
    if (inst.ticker) return inst;
    const t = byCik.get(inst.cik);
    return t ? { ...inst, ticker: t } : inst;
  });
}

export async function discoverEdge13fInstitutions(env, searchParams) {
  const q = (searchParams.get("q") || "").trim();
  const categoryId = (searchParams.get("category") || "superstar_funds").trim();
  const page = Math.max(0, Math.min(20, Number(searchParams.get("page")) || 0));
  const windowDays = Math.max(30, Math.min(1825, Number(searchParams.get("days")) || 365));

  const catSpec =
    INSTITUTION_13F_CATEGORIES.find((c) => c.id === categoryId) || INSTITUTION_13F_CATEGORIES[0];

  if (!q && categoryId === "superstar_funds") {
    const { institutions, total13fIndexed } = await discoverLiveSuperstar13fFunds();
    if (institutions.length > 0) {
      const enriched = await attachLiveSecInstitutionTickers(institutions.slice(0, 48), env);
      return {
        category: "superstar_funds",
        category_label: catSpec.label,
        categories: INSTITUTION_13F_CATEGORIES.map(({ id, label }) => ({ id, label })),
        page: 0,
        window_days: windowDays,
        total_estimate: Math.max(total13fIndexed, enriched.length),
        has_more: false,
        institutions: enriched,
      };
    }
  }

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
      const ticker =
        Array.isArray(sub?.tickers) && sub.tickers[0] ? String(sub.tickers[0]).trim().toUpperCase() : "";
      const websiteDomain = extractWebsiteDomain(sub?.website || sub?.investorWebsite);
      const enrichedOne = await attachLiveSecInstitutionTickers(
        [
          {
            cik,
            name,
            latest_filing_date: idx >= 0 ? dates[idx] : "",
            form_type: formType,
            category_label: inferInstitutionCategoryLabel(name, formType),
            location: [city, st].filter(Boolean).join(", "),
            ...(ticker ? { ticker } : {}),
            ...(websiteDomain ? { website_domain: websiteDomain } : {}),
          },
        ],
        env
      );
      return {
        category: categoryId,
        category_label: catSpec.label,
        categories: INSTITUTION_13F_CATEGORIES.map(({ id, label }) => ({ id, label })),
        page: 0,
        window_days: windowDays,
        total_estimate: 1,
        has_more: false,
        institutions: enrichedOne,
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
            const websiteDomain = extractWebsiteDomain(sub?.website || sub?.investorWebsite);
            results.push({
              cik: c.cik,
              name,
              latest_filing_date: dates[idx] || "",
              form_type: forms[idx],
              category_label: inferInstitutionCategoryLabel(name, forms[idx]),
              location: [sub?.addresses?.business?.city, sub?.addresses?.business?.stateOrCountry]
                .filter(Boolean)
                .join(", "),
              ...(c.ticker ? { ticker: c.ticker } : {}),
              ...(websiteDomain ? { website_domain: websiteDomain } : {}),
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
  const slicedRaw = results.slice(0, maxPerPage).map(({ nameMatch, ...rest }) => rest);
  const sliced = await attachLiveSecInstitutionTickers(slicedRaw, env);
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

function isXmlBoundaryChar(ch) {
  return ch === ">" || ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "/";
}

export function extractXmlTag(block, tagName, lowerBlock = null) {
  const hay = lowerBlock || block.toLowerCase();
  const tLow = tagName.toLowerCase();
  const tLen = tLow.length;
  let searchFrom = 0;

  while (searchFrom < hay.length) {
    const idx = hay.indexOf(tLow, searchFrom);
    if (idx < 0) return "";
    if (idx === 0) {
      searchFrom = tLen;
      continue;
    }
    const prev = hay[idx - 1];
    const next = hay[idx + tLen] || "";
    if ((prev === "<" || prev === ":") && isXmlBoundaryChar(next)) {
      // Ensure this is an opening tag, not a closing </ns:tag>
      let scanBack = idx - 1;
      if (prev === ":") {
        while (scanBack > 0 && hay[scanBack] !== "<") scanBack--;
      }
      if (hay[scanBack + 1] === "/") {
        searchFrom = idx + tLen;
        continue;
      }
      const openEnd = block.indexOf(">", idx + tLen);
      if (openEnd < 0 || block[openEnd - 1] === "/") return "";
      const contentStart = openEnd + 1;

      let closeSearch = contentStart;
      while (closeSearch < hay.length) {
        const cIdx = hay.indexOf(tLow, closeSearch);
        if (cIdx < 0) return "";
        const cPrev = hay[cIdx - 1];
        const cNext = hay[cIdx + tLen] || "";
        if ((cPrev === "/" || cPrev === ":") && isXmlBoundaryChar(cNext)) {
          const slashPos = hay.lastIndexOf("</", cIdx);
          if (slashPos >= contentStart && cIdx - slashPos <= 24) {
            return block.slice(contentStart, slashPos).trim();
          }
        }
        closeSearch = cIdx + tLen;
      }
      return "";
    }
    searchFrom = idx + tLen;
  }
  return "";
}

const XML_ENTITY_MAP = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
};

export function decodeXmlEntities(str) {
  return String(str || "").replace(
    /&(?:amp|lt|gt|quot|apos|#39);/g,
    (m) => XML_ENTITY_MAP[m] || m
  );
}

export function parse13fXmlTable(xmlText, valueMultiplier = 1) {
  const agg = new Map();
  const optAgg = new Map();
  let callCount = 0;
  let putCount = 0;

  const lowerXml = xmlText.toLowerCase();
  let cursor = 0;
  while (cursor < lowerXml.length) {
    const idx = lowerXml.indexOf("infotable", cursor);
    if (idx < 0) break;
    if (idx === 0) {
      cursor = 9;
      continue;
    }
    const prev = lowerXml[idx - 1];
    const next = lowerXml[idx + 9] || "";
    if ((prev !== "<" && prev !== ":") || !isXmlBoundaryChar(next)) {
      cursor = idx + 9;
      continue;
    }
    let openStart = idx - 1;
    if (prev === ":") {
      while (openStart > 0 && lowerXml[openStart] !== "<") openStart--;
    }
    if (lowerXml[openStart + 1] === "/") {
      cursor = idx + 9;
      continue;
    }
    const bodyStart = xmlText.indexOf(">", idx + 9);
    if (bodyStart < 0) break;

    let closeCursor = bodyStart + 1;
    let blockEnd = -1;
    let afterClose = -1;
    while (closeCursor < lowerXml.length) {
      const cIdx = lowerXml.indexOf("infotable", closeCursor);
      if (cIdx < 0) break;
      const cPrev = lowerXml[cIdx - 1];
      const cNext = lowerXml[cIdx + 9] || "";
      if ((cPrev === "/" || cPrev === ":") && isXmlBoundaryChar(cNext)) {
        const slashPos = lowerXml.lastIndexOf("</", cIdx);
        if (slashPos > bodyStart && cIdx - slashPos <= 24) {
          blockEnd = slashPos;
          const gt = xmlText.indexOf(">", cIdx + 9);
          afterClose = gt >= 0 ? gt + 1 : xmlText.length;
          break;
        }
      }
      closeCursor = cIdx + 9;
    }
    if (blockEnd < 0) break;

    const block = xmlText.slice(bodyStart + 1, blockEnd);
    const lowerBlock = lowerXml.slice(bodyStart + 1, blockEnd);
    cursor = afterClose;

    const issuer = decodeXmlEntities(extractXmlTag(block, "nameOfIssuer", lowerBlock));
    const cusip = extractXmlTag(block, "cusip", lowerBlock);
    const titleOfClass = decodeXmlEntities(extractXmlTag(block, "titleOfClass", lowerBlock));
    const rawVal = Number(extractXmlTag(block, "value", lowerBlock).replace(/,/g, "") || "0");
    const val = Number.isFinite(rawVal) && rawVal >= 0 ? rawVal * valueMultiplier : 0;
    const rawShrs = Number(extractXmlTag(block, "sshPrnamt", lowerBlock).replace(/,/g, "") || "0");
    const shrs = Number.isFinite(rawShrs) && rawShrs >= 0 ? rawShrs : 0;
    const putCall = extractXmlTag(block, "putCall", lowerBlock).toUpperCase();

    if (putCall.includes("CALL") || putCall.includes("PUT")) {
      const optType = putCall.includes("CALL") ? "CALL" : "PUT";
      if (optType === "CALL") callCount++;
      else putCount++;
      if (issuer && val > 0) {
        const optKey = `${cusip || normalizeCompanyName(issuer)}:${optType}`;
        const prevOpt = optAgg.get(optKey);
        if (prevOpt) {
          prevOpt.value += val;
          prevOpt.shares += Number.isFinite(shrs) ? shrs : 0;
        } else {
          optAgg.set(optKey, {
            cusip,
            issuer,
            title_of_class: titleOfClass,
            option_type: optType,
            value: val,
            shares: Number.isFinite(shrs) ? shrs : 0,
          });
        }
      }
      continue;
    }

    if (!issuer || !(val > 0)) continue;
    const key = cusip || normalizeCompanyName(issuer);
    const prevPos = agg.get(key);
    if (prevPos) {
      prevPos.value += val;
      prevPos.shares += Number.isFinite(shrs) ? shrs : 0;
    } else {
      agg.set(key, {
        key,
        cusip,
        issuer,
        titleOfClass,
        value: val,
        shares: Number.isFinite(shrs) ? shrs : 0,
      });
    }
  }

  const positions = Array.from(agg.values()).sort((a, b) => b.value - a.value);
  const options = Array.from(optAgg.values()).sort((a, b) => b.value - a.value);
  return { positions, options, callCount, putCount };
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

async function resolveIssuerSymbol(issuerName, secCompanies, allowRemoteLookup = true) {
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

  if (!allowRemoteLookup) return null;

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
  const reportDate = reportDates[latestIdx] || "";
  // Skip same-quarter 13F-HR/A amendments so QoQ compares against a genuinely prior reporting period
  let priorIdx = -1;
  for (let k = 1; k < matchingIndices.length; k++) {
    const candidateIdx = matchingIndices[k];
    const candDate = reportDates[candidateIdx] || "";
    if (!reportDate || !candDate || candDate !== reportDate) {
      priorIdx = candidateIdx;
      break;
    }
  }
  const accessionNumber = accessions[latestIdx];
  const formType = forms[latestIdx] || "13F-HR";
  const filingDate = filingDates[latestIdx] || "";
  const priorReportDate = priorIdx >= 0 ? reportDates[priorIdx] || "" : "";
  const numericCik = String(Number(cik));

  const [latestXml, priorXml, secCompanies] = await Promise.all([
    fetchAccession13fXml(numericCik, accessionNumber),
    priorIdx >= 0
      ? fetchAccession13fXml(numericCik, accessions[priorIdx]).catch(() => null)
      : Promise.resolve(null),
    getLiveSecCompanies(env).catch(() => []),
  ]);

  // SEC Form 13F switched <value> units from $000s to exact $1 USD for report periods >= 2023-01-01
  const latestMult = reportDate && reportDate < "2023-01-01" ? 1000 : 1;
  const priorMult = priorReportDate && priorReportDate < "2023-01-01" ? 1000 : 1;

  const {
    positions: allPositions,
    options: allOptionPositions,
    callCount,
    putCount,
  } = parse13fXmlTable(latestXml, latestMult);
  const grandTotalValue = allPositions.reduce((s, p) => s + p.value, 0) || 1;

  const currentKeys = new Set();
  for (const p of allPositions) {
    currentKeys.add(p.key);
    if (p.cusip) currentKeys.add(p.cusip);
  }

  const priorByKey = new Map();
  let priorPositionsList = [];
  let priorTotalValue = null;
  if (priorXml) {
    const parsedPrior = parse13fXmlTable(priorXml, priorMult);
    priorPositionsList = parsedPrior.positions;
    const pSum = priorPositionsList.reduce((s, p) => s + p.value, 0);
    if (pSum > 0) priorTotalValue = pSum;
    for (const p of priorPositionsList) {
      priorByKey.set(p.key, p);
      if (p.cusip) priorByKey.set(p.cusip, p);
    }
  }

  // Full-book QoQ summary (before Top-N slicing) so complete exits and mid-book initiations are never hidden
  let fullBookNewBuysCount = 0;
  const rawNewBuys = [];
  if (priorTotalValue != null) {
    for (const p of allPositions) {
      const prev = priorByKey.get(p.key) || (p.cusip ? priorByKey.get(p.cusip) : null);
      if (!prev) {
        fullBookNewBuysCount++;
        if (rawNewBuys.length < 12) rawNewBuys.push(p);
      }
    }
  }

  const rawExited = [];
  let exitedCount = 0;
  if (priorTotalValue != null) {
    for (const prev of priorPositionsList) {
      const stillHeld = currentKeys.has(prev.key) || (prev.cusip && currentKeys.has(prev.cusip));
      if (!stillHeld) {
        exitedCount++;
        if (rawExited.length < 12) rawExited.push(prev);
      }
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

  // Strict Workers Free subrequest guardrail: cap remote CNBC symbology lookups to <= 6 per 13F miss
  let remoteLookupsRemaining = 6;
  const resolveWithBudget = async (issuer) => {
    const localHit = await resolveIssuerSymbol(issuer, secCompanies, false);
    if (localHit) return localHit;
    if (remoteLookupsRemaining > 0) {
      remoteLookupsRemaining--;
      return await resolveIssuerSymbol(issuer, secCompanies, true);
    }
    return null;
  };

  const candidates = allPositions.slice(0, capN + 5);
  const resolved = [];
  for (const pos of candidates) {
    const symbol = await resolveWithBudget(pos.issuer);
    resolved.push({ ...pos, symbol });
  }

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
        title_of_class: r.titleOfClass || "",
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
  let gmWeight = 0;
  let nmWeighted = 0;
  let nmWeight = 0;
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
    if (gm != null) {
      gmWeighted += gm * w;
      gmWeight += w;
    }
    if (nm != null) {
      nmWeighted += nm * w;
      nmWeight += w;
    }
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
      title_of_class: h.title_of_class || "",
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

  const exitedPositions = [];
  for (const ex of rawExited) {
    const sym = (await resolveIssuerSymbol(ex.issuer, secCompanies, false)) || ex.cusip;
    exitedPositions.push({
      symbol: sym,
      name: ex.issuer,
      cusip: ex.cusip,
      prior_value_usd: Math.round(ex.value),
      prior_shares: Math.round(ex.shares),
      prior_weight_pct:
        priorTotalValue && priorTotalValue > 0
          ? Number(((ex.value / priorTotalValue) * 100).toFixed(2))
          : 0,
      qoq_action: "SOLD_OUT",
      qoq_shares_change_pct: -100.0,
    });
  }

  const topNewBuys = [];
  for (const nb of rawNewBuys) {
    const sym = (await resolveIssuerSymbol(nb.issuer, secCompanies, false)) || nb.cusip;
    topNewBuys.push({
      symbol: sym,
      name: nb.issuer,
      cusip: nb.cusip,
      reported_value_usd: Math.round(nb.value),
      shares: Math.round(nb.shares),
      weight_pct: Number(((nb.value / grandTotalValue) * 100).toFixed(2)),
      qoq_action: "NEW_BUY",
      qoq_shares_change_pct: 100.0,
    });
  }

  const optionsOverlay = [];
  for (const opt of allOptionPositions.slice(0, 12)) {
    const sym = (await resolveIssuerSymbol(opt.issuer, secCompanies, false)) || opt.cusip;
    optionsOverlay.push({
      symbol: sym,
      name: opt.issuer,
      cusip: opt.cusip,
      option_type: opt.option_type,
      reported_value_usd: Math.round(opt.value),
      shares_or_contracts: Math.round(opt.shares),
      pct_of_equity_aum: Number(((opt.value / grandTotalValue) * 100).toFixed(2)),
    });
  }

  const accNoDash = accessionNumber.replace(/-/g, "");
  const instTicker =
    (Array.isArray(sub?.tickers) && sub.tickers[0] ? String(sub.tickers[0]).trim().toUpperCase() : "") ||
    secCompanies.find((c) => c?.cik === cik)?.ticker ||
    "";
  const instWebsiteDomain = extractWebsiteDomain(sub?.website || sub?.investorWebsite);
  return {
    cik,
    institution_name: institutionName,
    institution_category: inferInstitutionCategoryLabel(institutionName, formType),
    ...(instTicker ? { ticker: instTicker } : {}),
    ...(instWebsiteDomain ? { website_domain: instWebsiteDomain } : {}),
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
    new_buys_count: fullBookNewBuysCount,
    exited_positions_count: exitedCount,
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
      weighted_gross_margin_pct: gmWeight > 0 ? Number((gmWeighted / gmWeight).toFixed(1)) : null,
      weighted_net_margin_pct: nmWeight > 0 ? Number((nmWeighted / nmWeight).toFixed(1)) : null,
      weighted_beta: betaWeight > 0 ? Number((betaWeighted / betaWeight).toFixed(2)) : null,
    },
    holdings: enrichedHoldings,
    top_new_buys: topNewBuys,
    exited_positions: exitedPositions,
    options_overlay: optionsOverlay,
  };
}

const SEC_8K_ITEM_LABELS = {
  "1.01": "Material Definitive Agreement",
  "1.02": "Termination of Material Agreement",
  "1.03": "Bankruptcy / Receivership",
  "1.05": "Cybersecurity Incident",
  "2.01": "Acquisition / Disposition",
  "2.02": "Earnings / Results of Operations",
  "2.03": "Direct Financial Obligation",
  "2.05": "Exit / Restructuring Costs",
  "2.06": "Material Asset Impairment",
  "3.01": "Delisting / Listing Notice",
  "3.02": "Unregistered Equity Sales",
  "4.01": "Change in Certifying Accountant",
  "4.02": "Non-Reliance / Restatement Alert",
  "5.01": "Change in Control",
  "5.02": "Executive / Director Change",
  "5.03": "Charter / Bylaw Amendment",
  "5.07": "Shareholder Vote Results",
  "7.01": "Regulation FD Disclosure",
  "8.01": "Other Material Event",
  "9.01": "Financial Statements & Exhibits",
};

function decode8kItems(itemsRaw) {
  const arr = Array.isArray(itemsRaw)
    ? itemsRaw.map((x) => String(x || "").trim()).filter(Boolean)
    : String(itemsRaw || "")
        .split(/[,\s]+/)
        .map((x) => x.trim())
        .filter(Boolean);
  const labels = [];
  let isAlert = false;
  for (const code of arr) {
    if (code === "9.01" && arr.length > 1) continue;
    if (
      code === "4.01" ||
      code === "4.02" ||
      code === "1.03" ||
      code === "1.05" ||
      code === "2.06" ||
      code === "5.02"
    ) {
      isAlert = true;
    }
    labels.push(SEC_8K_ITEM_LABELS[code] ? `${code} ${SEC_8K_ITEM_LABELS[code]}` : `Item ${code}`);
  }
  return { labels, isAlert };
}

export async function fetchEdgeCompanyFilings(env, rawSymbolOrCik) {
  const query = String(rawSymbolOrCik || "").trim().toUpperCase();
  if (!query || query.startsWith("STRESS-") || query.endsWith("-USD")) {
    return { symbol: query, cik: null, filings: [] };
  }

  let cik = /^\d{4,10}$/.test(query) ? padCik(query) : null;
  let resolvedSym = query;
  const secCompanies = await getLiveSecCompanies(env).catch(() => []);

  if (!cik) {
    const cleanTicker = query.replace(/\./g, "-");
    const hit =
      secCompanies.find((c) => c.ticker === query || c.ticker === cleanTicker) ||
      secCompanies.find((c) => c.ticker === query.replace(/-/g, "."));
    if (!hit) {
      return { symbol: query, cik: null, filings: [] };
    }
    cik = hit.cik;
    resolvedSym = hit.ticker;
  } else {
    const byCik = secCompanies.find((c) => c.cik === cik);
    if (byCik) resolvedSym = byCik.ticker;
  }

  const subResp = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(8_000),
  });
  if (!subResp.ok) {
    return { symbol: resolvedSym, cik, filings: [] };
  }
  const sub = await subResp.json();
  const companyName = String(sub?.name || resolvedSym);
  const sicDesc = String(sub?.sicDescription || "");
  const fiscalYearEnd = String(sub?.fiscalYearEnd || "");
  const recent = sub?.filings?.recent || {};
  const forms = recent.form || [];
  const accessions = recent.accessionNumber || [];
  const filingDates = recent.filingDate || [];
  const reportDates = recent.reportDate || [];
  const primaryDocs = recent.primaryDocument || [];
  const primaryDescs = recent.primaryDocDescription || [];
  const itemsArr = recent.items || [];

  const materialForms = new Set([
    "10-K",
    "10-K/A",
    "10-Q",
    "10-Q/A",
    "8-K",
    "8-K/A",
    "20-F",
    "40-F",
    "6-K",
    "4",
    "SC 13D",
    "SC 13D/A",
    "SC 13G",
    "SC 13G/A",
    "DEF 14A",
    "S-1",
    "S-3",
  ]);

  const numericCik = String(Number(cik));
  const filings = [];
  let form4Count = 0;

  for (let i = 0; i < forms.length && filings.length < 16; i++) {
    const form = String(forms[i] || "").trim();
    if (!materialForms.has(form)) continue;
    if (form === "4") {
      if (form4Count >= 4) continue;
      form4Count++;
    }
    const acc = String(accessions[i] || "");
    const accNoDash = acc.replace(/-/g, "");
    const primDoc = String(primaryDocs[i] || "");
    const decoded = decode8kItems(itemsArr[i]);
    const desc = String(primaryDescs[i] || "").trim();

    const category =
      form.startsWith("10-K") || form === "20-F" || form === "40-F"
        ? "Annual Report"
        : form.startsWith("10-Q")
        ? "Quarterly Report"
        : form.startsWith("8-K") || form === "6-K"
        ? decoded.labels.length
          ? decoded.labels.join(" · ")
          : "Current Material Event"
        : form === "4"
        ? "Insider Ownership Change"
        : form.startsWith("SC 13")
        ? "5%+ Beneficial Ownership"
        : form === "DEF 14A"
        ? "Proxy Statement"
        : desc || "SEC Filing";

    const docUrl = primDoc
      ? `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/${primDoc}`
      : `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/${acc}-index.htm`;

    filings.push({
      form,
      category,
      is_material_alert: form.startsWith("8-K") && decoded.isAlert,
      decoded_items: decoded.labels,
      filing_date: String(filingDates[i] || ""),
      report_date: String(reportDates[i] || ""),
      accession_number: acc,
      description: desc || category,
      url: docUrl,
    });
  }

  return {
    symbol: resolvedSym,
    cik,
    company_name: companyName,
    sic_description: sicDesc,
    fiscal_year_end: fiscalYearEnd,
    filings,
  };
}
