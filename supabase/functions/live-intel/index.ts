import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "X-RateLimit-Limit, X-RateLimit-Remaining, Retry-After",
  "Content-Type": "application/json; charset=utf-8",
};

// Free-Tier Guardrail: per-IP sliding-window rate limiter protecting 500k/mo Supabase Edge quota
const SB_RATE_LIMIT = 90;
const SB_RATE_WINDOW_MS = 60_000;
const sbRateMap = new Map<string, { count: number; resetAt: number }>();

function checkSupabaseRateLimit(req: Request) {
  const ip =
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  const now = Date.now();
  if (sbRateMap.size > 1000) sbRateMap.clear();
  let rec = sbRateMap.get(ip);
  if (!rec || now >= rec.resetAt) {
    rec = { count: 1, resetAt: now + SB_RATE_WINDOW_MS };
    sbRateMap.set(ip, rec);
  } else {
    rec.count += 1;
  }
  const remaining = Math.max(0, SB_RATE_LIMIT - rec.count);
  const retryAfterSec = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
  return {
    allowed: rec.count <= SB_RATE_LIMIT,
    retryAfterSec,
    headers: {
      "X-RateLimit-Limit": String(SB_RATE_LIMIT),
      "X-RateLimit-Remaining": String(remaining),
    },
  };
}

const SEC_HEADERS: Record<string, string> = {
  "User-Agent": "OxideQuantLiveResearch/5.0 (live-edgar-institutional-engine@oxidequant.org)",
  Accept: "application/json, application/xml, text/xml, */*",
};

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json",
};

const MAX_XML_BYTES = 12 * 1024 * 1024;

interface InstitutionCategorySpec {
  id: string;
  label: string;
  form: string;
  facets: string[];
}

const INSTITUTION_13F_CATEGORIES: InstitutionCategorySpec[] = [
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

interface SecTickerEntry {
  cik: string;
  name: string;
  ticker: string;
  exchange: string;
  normName: string;
}

interface CacheBox<T> {
  ts: number;
  data: T;
}

let secTickersCache: CacheBox<SecTickerEntry[]> | null = null;
let universeCache: CacheBox<Record<string, unknown>> | null = null;
const filing13fCache = new Map<string, CacheBox<Record<string, unknown>>>();
const issuerTickerCache = new Map<string, string>();

function normalizeCompanyName(raw: string): string {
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

function padCik(raw: string | number): string {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.padStart(10, "0");
}

function parseNum(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const cleaned = String(val).trim().replace(/%$/, "").replace(/,/g, "");
  if (!cleaned || cleaned === "--" || cleaned === "N/A" || cleaned === "UNCH") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function inferInstitutionCategoryLabel(name: string, formType = "13F-HR"): string {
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

function classifyEquityOrEtfSector(
  companyName: string,
  isFund: boolean,
  isEtf: boolean,
  exchange: string
): { sector: string; sector_label: string; universe: string } {
  const u = String(companyName || "").toUpperCase();
  if (isFund) {
    return {
      sector: "mutual_fund",
      sector_label: "Open-End Mutual Funds",
      universe: "Mutual Funds",
    };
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
  if (
    /(PHARMA|BIOTECH|THERAPEUTIC|MEDICAL|HEALTH|SURGICAL|DIAGNOSTIC|ONCOLOGY|BIO|LIFE SCIENCE)/.test(
      u
    )
  ) {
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
  if (
    /(RETAIL|CONSUMER|BEVERAGE|FOOD|APPAREL|RESTAURANT|HOTEL|AUTO|MOTOR|COMMERCE|STORE)/.test(u)
  ) {
    return {
      sector: "consumer",
      sector_label: "Consumer Discretionary & Staples",
      universe: exchange || "Listed Equities",
    };
  }
  if (
    /(AEROSPACE|DEFENSE|ENERGY|PETROLEUM|OIL|GAS|SOLAR|INDUSTRIAL|MACHINERY|TRANSPORT|RAIL|LOGISTICS|AVIATION)/.test(
      u
    )
  ) {
    return {
      sector: "industrials_energy",
      sector_label: "Industrials, Aerospace & Energy",
      universe: exchange || "Listed Equities",
    };
  }
  if (
    /(TELECOM|COMMUNICATION|MEDIA|BROADCAST|ENTERTAINMENT|ELECTRIC|UTILITY|POWER|WATER|GRID)/.test(
      u
    )
  ) {
    return {
      sector: "communication_utilities",
      sector_label: "Media, Telecom & Utilities",
      universe: exchange || "Listed Equities",
    };
  }
  if (
    /(REIT|REAL ESTATE|REALTY|PROPERT|CHEMICAL|MINING|STEEL|COPPER|LITHIUM|MATERIAL|FOREST)/.test(u)
  ) {
    return {
      sector: "real_estate_materials",
      sector_label: "Real Estate (REITs) & Materials",
      universe: exchange || "Listed Equities",
    };
  }
  return {
    sector: "listed_equity",
    sector_label: exchange ? `${exchange} Equities` : "Listed Equities",
    universe:
      exchange === "Nasdaq"
        ? "Nasdaq Listed"
        : exchange === "NYSE"
        ? "NYSE Listed"
        : exchange || "Listed Equities",
  };
}

function parseLiquidityScore(q: Record<string, unknown> | undefined): number {
  if (!q) return 0;
  const vol = parseNum(q.volume) ?? 0;
  const last = parseNum(q.last) ?? 0;
  const mktStr = String(q.mktcapView ?? q.mktcap ?? "").trim().toUpperCase();
  let mktUsd = 0;
  const m = mktStr.match(/([\d,.]+)\s*([TBMK])?/);
  if (m) {
    const base = Number(m[1].replace(/,/g, ""));
    const mult =
      m[2] === "T" ? 1e12 : m[2] === "B" ? 1e9 : m[2] === "M" ? 1e6 : m[2] === "K" ? 1e3 : 1;
    if (Number.isFinite(base)) mktUsd = base * mult;
  }
  return mktUsd + vol * last * 20;
}

async function readBoundedText(resp: Response, maxBytes = MAX_XML_BYTES): Promise<string> {
  if (!resp.body) return await resp.text();
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  const chunks: string[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      chunks.push(
        decoder.decode(
          value.subarray(0, Math.max(0, maxBytes - (total - value.byteLength))),
          { stream: false }
        )
      );
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      break;
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

async function getLiveSecListedCompanies(): Promise<SecTickerEntry[]> {
  if (secTickersCache && Date.now() - secTickersCache.ts < 30 * 60_000) {
    return secTickersCache.data;
  }
  const resp = await fetch("https://www.sec.gov/files/company_tickers_exchange.json", {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(8500),
  });
  if (!resp.ok) throw new Error(`SEC tickers HTTP ${resp.status}`);
  const json = await resp.json();
  const rows: unknown[][] = Array.isArray(json?.data) ? json.data : [];
  const entries: SecTickerEntry[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const cik = padCik(String(r[0] ?? ""));
    const name = String(r[1] ?? "").trim();
    const ticker = String(r[2] ?? "").trim().toUpperCase();
    const exchange = String(r[3] ?? "").trim();
    if (!ticker || !name || seen.has(ticker)) continue;
    if (ticker.includes("/") || ticker.length > 6) continue;
    seen.add(ticker);
    entries.push({
      cik,
      name,
      ticker,
      exchange: exchange || "US Exchange",
      normName: normalizeCompanyName(name),
    });
  }
  secTickersCache = { ts: Date.now(), data: entries };
  return entries;
}

async function cnbcSymLookup(prefix: string, maxResults = 16): Promise<Record<string, string>[]> {
  try {
    const url = `https://symlookup.cnbc.com/symservice/symlookup.do?prefix=${encodeURIComponent(
      prefix
    )}&maxresults=${maxResults}`;
    const resp = await fetch(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return [];
    const arr = await resp.json();
    if (!Array.isArray(arr) || arr.length < 2) return [];
    return arr.slice(1);
  } catch {
    return [];
  }
}

async function cnbcBatchQuotes(symbols: string[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  const aliasToOrig = new Map<string, string[]>();
  const querySyms: string[] = [];

  for (const raw of symbols) {
    const orig = raw.trim().toUpperCase();
    if (!orig) continue;
    const cnbcSym = orig.endsWith("-USD") ? orig : orig.replace(/-/g, ".");
    if (!aliasToOrig.has(cnbcSym)) {
      aliasToOrig.set(cnbcSym, []);
      querySyms.push(cnbcSym);
    }
    aliasToOrig.get(cnbcSym)!.push(orig);
  }
  if (querySyms.length === 0) return out;

  for (let i = 0; i < querySyms.length; i += 25) {
    const chunk = querySyms.slice(i, i + 25);
    try {
      const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        chunk.join("|")
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
      const resp = await fetch(url, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) continue;
      const json = await resp.json();
      const rawQuotes = json?.FormattedQuoteResult?.FormattedQuote;
      const quotes = Array.isArray(rawQuotes)
        ? rawQuotes
        : rawQuotes && typeof rawQuotes === "object"
        ? [rawQuotes]
        : [];
      for (const q of quotes) {
        const sym = String(q?.symbol ?? "").trim().toUpperCase();
        if (sym) {
          out.set(sym, q);
          for (const orig of aliasToOrig.get(sym) ?? []) {
            out.set(orig, q);
          }
        }
      }
    } catch {
      // ignore chunk error
    }
  }
  return out;
}

function extractLiveSponsorLabel(
  companyName: string,
  isFund: boolean,
  isEtf: boolean,
  fallbackLabel: string
): string {
  if (!isFund && !isEtf) return fallbackLabel;
  const tokens = companyName.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return isFund ? "Open-End Mutual Fund" : "Exchange-Traded Fund";

  const genericProductWords = new Set([
    "INDEX", "TOTAL", "CORE", "GROWTH", "VALUE", "SELECT", "GLOBAL", "INTERNATIONAL",
    "INTL", "US", "U.S.", "EMERGING", "LARGE", "MID", "SMALL", "SHORT", "LONG",
    "ULTRA", "HIGH", "LOW", "DIVIDEND", "INCOME", "BOND", "TREASURY", "GOLD", "SILVER",
    "STRATEGIC", "BALANCED", "TARGET", "RETIREMENT", "500", "S&P", "NASDAQ", "RUSSELL",
    "EQUITY", "STOCK", "MARKET", "FUND", "ETF", "TRUST", "SHARES", "PORTFOLIO",
  ]);

  const brandParts: string[] = [tokens[0]];
  if (
    tokens.length > 1 &&
    (tokens[0].endsWith(".") || tokens[0].length <= 2) &&
    !genericProductWords.has(tokens[1].toUpperCase())
  ) {
    brandParts.push(tokens[1]);
    if (
      tokens.length > 2 &&
      tokens[1].length <= 4 &&
      !genericProductWords.has(tokens[2].toUpperCase())
    ) {
      brandParts.push(tokens[2]);
    }
  }

  const brand = brandParts.join(" ").replace(/[,.:;]+$/, "").trim();
  if (!brand || genericProductWords.has(brand.toUpperCase())) {
    return isFund ? "Open-End Mutual Fund" : "Exchange-Traded Fund";
  }
  return isFund ? `${brand} · Mutual Fund` : `${brand} · ETF`;
}

function mapSymbologyItem(item: Record<string, string>) {
  const sym = String(item.symbolName ?? "").trim().toUpperCase();
  const name = String(item.companyName ?? "").trim() || sym;
  const issueType = String(item.issueType ?? "").toUpperCase();
  const exchange = String(item.exchangeName ?? "US Market").trim();
  const isFund = issueType === "FUND" || (sym.length === 5 && sym.endsWith("X"));
  const isEtf = issueType === "ETF";
  const cls = classifyEquityOrEtfSector(name, isFund, isEtf, exchange);
  const sponsorLabel = extractLiveSponsorLabel(name, isFund, isEtf, cls.sector_label);
  return {
    symbol: sym,
    name,
    universe: cls.universe,
    issuer_or_industry: sponsorLabel,
    sector: cls.sector,
    sector_label: cls.sector_label,
    provider: "CNBC Live Symbology & Adjusted Feed",
    trading_days_per_year: 252.0,
  };
}

async function buildLiveMarketUniverse(): Promise<Record<string, unknown>> {
  if (universeCache && Date.now() - universeCache.ts < 5 * 60_000) {
    return universeCache.data;
  }

  // 24 generic asset-class & sector phrases (zero hardcoded tickers or institution names)
  const discoveryPrefixes = [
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
    getLiveSecListedCompanies().catch(() => [] as SecTickerEntry[]),
    fetch("https://data-api.binance.vision/api/v3/ticker/24hr", {
      signal: AbortSignal.timeout(5500),
    })
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []),
    fetch("https://api.coinbase.com/api/v3/brokerage/market/products?product_type=SPOT&limit=80", {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(5500),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    ...discoveryPrefixes.map((q) => cnbcSymLookup(q, 18)),
  ]);

  const bySymbol = new Map<string, Record<string, unknown>>();

  const primaryListedEquities = secCompanies.filter((c) => {
    const ex = String(c.exchange || "").toUpperCase();
    return ex === "NASDAQ" || ex === "NYSE" || ex === "CBOE";
  });
  const equityPool = primaryListedEquities.length >= 200 ? primaryListedEquities : secCompanies;
  const classifiedEquities: Array<Record<string, unknown>> = [];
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

  const rawEtfCandidates: string[] = [];
  const rawBondCmdCandidates: string[] = [];
  const rawFundCandidates: string[] = [];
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
        if (mapped.sector === "fixed_income_commodity") rawBondCmdCandidates.push(sym);
        else if (mapped.sector === "passive_etf") rawEtfCandidates.push(sym);
        else if (mapped.sector === "mutual_fund") rawFundCandidates.push(sym);
      }
    }
  }

  const fundAndEtfQuotes = await cnbcBatchQuotes([
    ...rawEtfCandidates.slice(0, 50),
    ...rawBondCmdCandidates.slice(0, 30),
    ...rawFundCandidates.slice(0, 45),
  ]);

  const etfSymbols = rawEtfCandidates
    .filter((s) => (parseNum(fundAndEtfQuotes.get(s)?.last) ?? 0) > 4)
    .sort(
      (a, b) =>
        parseLiquidityScore(fundAndEtfQuotes.get(b)) - parseLiquidityScore(fundAndEtfQuotes.get(a))
    );

  const bondCmdSymbols = rawBondCmdCandidates
    .filter((s) => (parseNum(fundAndEtfQuotes.get(s)?.last) ?? 0) > 4)
    .sort(
      (a, b) =>
        parseLiquidityScore(fundAndEtfQuotes.get(b)) - parseLiquidityScore(fundAndEtfQuotes.get(a))
    );

  const fundSymbols = rawFundCandidates
    .filter((s) => (parseNum(fundAndEtfQuotes.get(s)?.last) ?? 0) > 4)
    .sort(
      (a, b) =>
        (parseNum(fundAndEtfQuotes.get(b)?.last) ?? 0) -
        (parseNum(fundAndEtfQuotes.get(a)?.last) ?? 0)
    );

  const cryptoSymbols: string[] = [];
  if (Array.isArray(binanceResp)) {
    const activeUsdt = binanceResp
      .filter((r: Record<string, string>) => {
        const s = String(r?.symbol ?? "");
        if (!s.endsWith("USDT")) return false;
        const last = Number(r?.lastPrice ?? 0);
        const qv = Number(r?.quoteVolume ?? 0);
        if (!(qv > 15_000_000 && last > 0)) return false;
        if (last >= 0.96 && last <= 1.04) return false;
        return true;
      })
      .sort(
        (a: Record<string, string>, b: Record<string, string>) =>
          Number(b.quoteVolume) - Number(a.quoteVolume)
      )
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
    const cbUsd = (coinbaseResp.products as Array<Record<string, unknown>>)
      .filter((p) => {
        if (p?.quote_currency_id !== "USD" || p?.is_disabled || p?.trading_disabled) return false;
        const px = Number(p?.price ?? 0);
        const qv = Number(p?.approximate_quote_24h_volume ?? 0);
        if (!(px > 0 && qv > 5_000_000)) return false;
        if (px >= 0.96 && px <= 1.04) return false;
        return true;
      })
      .sort(
        (a, b) =>
          Number(b.approximate_quote_24h_volume ?? 0) - Number(a.approximate_quote_24h_volume ?? 0)
      )
      .slice(0, 18);

    for (const p of cbUsd) {
      const pair = String(p.product_id ?? "").trim().toUpperCase();
      const base = String(p.base_currency_id ?? pair.replace("-USD", ""));
      if (pair && !bySymbol.has(pair)) {
        cryptoSymbols.push(pair);
        bySymbol.set(pair, {
          symbol: pair,
          name: `${String(p.base_name ?? base)} / USD Live Spot`,
          universe: "Crypto Spot",
          issuer_or_industry: `24h Vol $${(Number(p.approximate_quote_24h_volume ?? 0) / 1e6).toFixed(0)}M`,
          sector: "crypto_spot",
          sector_label: "Digital Assets (24/7)",
          provider: "Coinbase Spot Exchange Live Feed",
          trading_days_per_year: 365.25,
        });
      }
    }
  }

  const sampleStratifiedEquities = (startIdx: number, endIdx: number, targetCount: number) => {
    const slice = classifiedEquities.slice(startIdx, endIdx);
    const buckets = new Map<string, string[]>();
    for (const item of slice) {
      const key = String(item.sector || "listed_equity");
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(String(item.symbol));
    }
    const queues = Array.from(buckets.values());
    const picked: string[] = [];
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

  const payload = {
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

  universeCache = { ts: Date.now(), data: payload };
  return payload;
}

async function liveSymbolSearch(query: string) {
  const q = query.trim();
  if (!q) return [];
  const upper = q.toUpperCase();
  const [symRows, secCompanies] = await Promise.all([
    cnbcSymLookup(q, 28),
    getLiveSecListedCompanies().catch(() => [] as SecTickerEntry[]),
  ]);

  const bySym = new Map<string, Record<string, unknown>>();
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

  return Array.from(bySym.values()).slice(0, 45);
}

const SUPERSTAR_13F_SPECS: Array<{ re: RegExp; style: string }> = [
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
  const candidateQuarters: Array<{ yr: number; qtr: number }> = [];
  for (let i = 0; i < 3; i++) {
    candidateQuarters.push({ yr, qtr });
    qtr -= 1;
    if (qtr <= 0) {
      qtr = 4;
      yr -= 1;
    }
  }

  const matchedBySpecIdx = new Map<
    number,
    {
      cik: string;
      name: string;
      latest_filing_date: string;
      form_type: string;
      category_label: string;
      location: string;
    }
  >();
  let total13fIndexed = 0;

  for (const { yr: y, qtr: q } of candidateQuarters) {
    if (matchedBySpecIdx.size >= 40) break;
    try {
      const resp = await fetch(
        `https://www.sec.gov/Archives/edgar/full-index/${y}/QTR${q}/form.idx`,
        { headers: SEC_HEADERS, signal: AbortSignal.timeout(8500) }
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
    } catch {
      // ignore
    }
  }

  const ordered = [];
  const seenCik = new Set<string>();
  for (let sIdx = 0; sIdx < SUPERSTAR_13F_SPECS.length; sIdx++) {
    const item = matchedBySpecIdx.get(sIdx);
    if (item && !seenCik.has(item.cik)) {
      seenCik.add(item.cik);
      ordered.push(item);
    }
  }
  return { institutions: ordered, total13fIndexed };
}

async function discoverLive13fInstitutions(searchParams: URLSearchParams) {
  const q = (searchParams.get("q") || "").trim();
  const categoryId = (searchParams.get("category") || "superstar_funds").trim();
  const page = Math.max(0, Math.min(20, Number(searchParams.get("page")) || 0));
  const windowDays = Math.max(30, Math.min(1825, Number(searchParams.get("days")) || 365));

  const catSpec =
    INSTITUTION_13F_CATEGORIES.find((c) => c.id === categoryId) || INSTITUTION_13F_CATEGORIES[0];

  if (!q && categoryId === "superstar_funds") {
    const { institutions, total13fIndexed } = await discoverLiveSuperstar13fFunds();
    if (institutions.length > 0) {
      return {
        query: "",
        category: "superstar_funds",
        category_label: catSpec.label,
        categories: INSTITUTION_13F_CATEGORIES.map(({ id, label }) => ({ id, label })),
        page: 0,
        window_days: windowDays,
        total_estimate: Math.max(total13fIndexed, institutions.length),
        has_more: false,
        institutions: institutions.slice(0, 48),
      };
    }
  }

  if (q && /^\d{4,10}$/.test(q)) {
    const cik = padCik(q);
    const subResp = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
      headers: SEC_HEADERS,
      signal: AbortSignal.timeout(7000),
    });
    if (subResp.ok) {
      const sub = await subResp.json();
      const forms: string[] = sub?.filings?.recent?.form ?? [];
      const dates: string[] = sub?.filings?.recent?.filingDate ?? [];
      const idx = forms.findIndex((f) => f === "13F-HR" || f === "13F-HR/A");
      const name = String(sub?.name ?? `CIK ${cik}`);
      const formType = idx >= 0 ? forms[idx] : "13F-HR";
      const location = [sub?.addresses?.business?.city, sub?.addresses?.business?.stateOrCountry]
        .filter(Boolean)
        .join(", ");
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
            location,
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

  const results: Array<{
    cik: string;
    name: string;
    latest_filing_date: string;
    form_type: string;
    category_label: string;
    location: string;
    nameMatch: boolean;
  }> = [];
  const seen = new Set<string>();

  if (q) {
    const secCompanies = await getLiveSecListedCompanies().catch(() => [] as SecTickerEntry[]);
    const matchedPublic = secCompanies
      .filter((c) => c.name.toLowerCase().includes(qLower) || c.ticker === q.toUpperCase())
      .slice(0, 4);
    await Promise.all(
      matchedPublic.map(async (c) => {
        try {
          const subResp = await fetch(`https://data.sec.gov/submissions/CIK${c.cik}.json`, {
            headers: SEC_HEADERS,
            signal: AbortSignal.timeout(4500),
          });
          if (!subResp.ok) return;
          const sub = await subResp.json();
          const forms: string[] = sub?.filings?.recent?.form ?? [];
          const dates: string[] = sub?.filings?.recent?.filingDate ?? [];
          const idx = forms.findIndex((f) => f === "13F-HR" || f === "13F-HR/A");
          if (idx >= 0 && !seen.has(c.cik)) {
            seen.add(c.cik);
            const name = String(sub?.name ?? c.name);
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
        } catch {
          // ignore
        }
      })
    );
  }

  const offset = page * 45;
  const urls = q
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
    urls.map((u) =>
      fetch(u, { headers: SEC_HEADERS, signal: AbortSignal.timeout(7500) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    )
  );

  let totalEstimate = 0;
  for (const data of responses) {
    totalEstimate += Number(data?.hits?.total?.value || 0);
    const hits = data?.hits?.hits;
    if (!Array.isArray(hits)) continue;
    for (const h of hits) {
      const src = h?._source;
      const rawCik = Array.isArray(src?.ciks) ? src.ciks[0] : null;
      if (!rawCik) continue;
      const cik = padCik(rawCik);
      if (seen.has(cik)) continue;
      const rawDisplay = Array.isArray(src?.display_names) ? String(src.display_names[0] ?? "") : "";
      const cleanName = rawDisplay.replace(/\s*\(CIK\s*\d+\)\s*$/i, "").trim() || `CIK ${cik}`;
      const formType =
        src?.form ||
        (Array.isArray(src?.root_forms) ? src.root_forms[0] : null) ||
        catSpec.form;
      const location = Array.isArray(src?.biz_locations) ? String(src.biz_locations[0] ?? "") : "";
      seen.add(cik);
      results.push({
        cik,
        name: cleanName,
        latest_filing_date: String(src?.file_date ?? ""),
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
  const sliced = results.slice(0, maxPerPage).map(({ nameMatch: _nm, ...rest }) => rest);
  const hasMore = results.length > maxPerPage || totalEstimate > (page + 1) * maxPerPage;

  return {
    query: q,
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

async function resolveIssuerToLiveTicker(
  issuerName: string,
  secCompanies: SecTickerEntry[],
  allowRemoteLookup = true
): Promise<string | null> {
  const norm = normalizeCompanyName(issuerName);
  if (!norm) return null;
  if (issuerTickerCache.has(norm)) return issuerTickerCache.get(norm)!;
  if (issuerTickerCache.size > 4000) issuerTickerCache.clear();

  const exact = secCompanies.find((c) => c.normName === norm);
  if (exact) {
    issuerTickerCache.set(norm, exact.ticker);
    return exact.ticker;
  }

  const firstTokens = norm.split(" ").slice(0, 2).join(" ");
  if (firstTokens.length >= 4) {
    const pref = secCompanies.find(
      (c) => c.normName.startsWith(firstTokens) || norm.startsWith(c.normName)
    );
    if (pref && pref.normName.length >= 3) {
      issuerTickerCache.set(norm, pref.ticker);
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
    issuerTickerCache.set(norm, sym);
    return sym;
  }

  return null;
}

function isXmlBoundaryChar(ch: string): boolean {
  return ch === ">" || ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "/";
}

const XML_ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
};

function decodeXmlEntities(str: string): string {
  return String(str || "").replace(
    /&(?:amp|lt|gt|quot|apos|#39);/g,
    (m) => XML_ENTITY_MAP[m] ?? m
  );
}

function extractXmlTag(block: string, tagName: string, lowerBlock?: string): string {
  const hay = lowerBlock ?? block.toLowerCase();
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

function parse13fXmlTable(xmlText: string, valueMultiplier = 1) {
  const agg = new Map<
    string,
    { key: string; cusip: string; issuer: string; titleOfClass: string; value: number; shares: number }
  >();
  const optAgg = new Map<
    string,
    {
      cusip: string;
      issuer: string;
      title_of_class: string;
      option_type: string;
      value: number;
      shares: number;
    }
  >();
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

async function fetchAccession13fXml(numericCik: string, accessionNumber: string): Promise<string> {
  const accNoDash = accessionNumber.replace(/-/g, "");
  const dirUrl = `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/index.json`;
  const dirResp = await fetch(dirUrl, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(8000),
  });
  if (!dirResp.ok) {
    throw new Error(`SEC 13F archive index HTTP ${dirResp.status}`);
  }
  const dirJson = await dirResp.json();
  const items: Array<{ name: string }> = dirJson?.directory?.item ?? [];
  const infoXmlItem = items.find((it) => {
    const n = String(it?.name ?? "").toLowerCase();
    return n.endsWith(".xml") && !n.includes("primary_doc");
  });
  if (!infoXmlItem) {
    throw new Error(`No 13F informationTable XML found in accession ${accessionNumber}`);
  }
  const xmlUrl = `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/${infoXmlItem.name}`;
  const xmlResp = await fetch(xmlUrl, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(11000),
  });
  if (!xmlResp.ok) {
    throw new Error(`SEC 13F XML HTTP ${xmlResp.status}`);
  }
  return await readBoundedText(xmlResp);
}

async function fetchLiveInstitution13F(
  rawCik: string,
  topLimit = 25
): Promise<Record<string, unknown>> {
  const cik = padCik(rawCik);
  const capN = Math.max(10, Math.min(40, Number(topLimit) || 25));
  const cacheKey = `${cik}:${capN}`;
  const cached = filing13fCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 15 * 60_000) {
    return cached.data;
  }
  if (filing13fCache.size > 200) filing13fCache.clear();

  const subResp = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(8000),
  });
  if (!subResp.ok) {
    throw new Error(`SEC EDGAR submissions HTTP ${subResp.status} for CIK ${cik}`);
  }
  const sub = await subResp.json();
  const institutionName = String(sub?.name ?? `CIK ${cik}`);
  const sicDesc = String(sub?.sicDescription ?? "Institutional Investment Manager");
  const location = [sub?.addresses?.business?.city, sub?.addresses?.business?.stateOrCountry]
    .filter(Boolean)
    .join(", ");

  const recent = sub?.filings?.recent ?? {};
  const forms: string[] = recent.form ?? [];
  const accessions: string[] = recent.accessionNumber ?? [];
  const filingDates: string[] = recent.filingDate ?? [];
  const reportDates: string[] = recent.reportDate ?? [];

  const matchingIndices: number[] = [];
  for (let i = 0; i < forms.length; i++) {
    if (forms[i] === "13F-HR" || forms[i] === "13F-HR/A") matchingIndices.push(i);
  }
  if (!matchingIndices.length) {
    throw new Error(`${institutionName} (CIK ${cik}) has no recent Form 13F-HR filing.`);
  }

  const latestIdx = matchingIndices[0];
  const reportDate = reportDates[latestIdx] ?? "";
  let priorIdx = -1;
  for (let k = 1; k < matchingIndices.length; k++) {
    const candIdx = matchingIndices[k];
    const candDate = reportDates[candIdx] ?? "";
    if (!reportDate || !candDate || candDate !== reportDate) {
      priorIdx = candIdx;
      break;
    }
  }
  const accessionNumber = accessions[latestIdx];
  const formType = forms[latestIdx] || "13F-HR";
  const filingDate = filingDates[latestIdx] ?? "";
  const priorReportDate = priorIdx >= 0 ? reportDates[priorIdx] ?? "" : "";
  const numericCik = String(Number(cik));

  const [latestXml, priorXml, secCompanies] = await Promise.all([
    fetchAccession13fXml(numericCik, accessionNumber),
    priorIdx >= 0
      ? fetchAccession13fXml(numericCik, accessions[priorIdx]).catch(() => null)
      : Promise.resolve(null),
    getLiveSecListedCompanies().catch(() => [] as SecTickerEntry[]),
  ]);

  const latestMult = reportDate && reportDate < "2023-01-01" ? 1000 : 1;
  const priorMult = priorReportDate && priorReportDate < "2023-01-01" ? 1000 : 1;

  const {
    positions: allPositions,
    options: allOptionPositions,
    callCount,
    putCount,
  } = parse13fXmlTable(latestXml, latestMult);
  const grandTotalValue = allPositions.reduce((s, p) => s + p.value, 0) || 1;

  const currentKeys = new Set<string>();
  for (const p of allPositions) {
    currentKeys.add(p.key);
    if (p.cusip) currentKeys.add(p.cusip);
  }

  const priorByKey = new Map<
    string,
    { key: string; cusip: string; issuer: string; value: number; shares: number }
  >();
  let priorPositionsList: Array<{
    key: string;
    cusip: string;
    issuer: string;
    value: number;
    shares: number;
  }> = [];
  let priorTotalValue: number | null = null;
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

  let fullBookNewBuysCount = 0;
  const rawNewBuys: typeof allPositions = [];
  if (priorTotalValue != null) {
    for (const p of allPositions) {
      const prev = priorByKey.get(p.key) || (p.cusip ? priorByKey.get(p.cusip) : undefined);
      if (!prev) {
        fullBookNewBuysCount++;
        if (rawNewBuys.length < 12) rawNewBuys.push(p);
      }
    }
  }

  let exitedCount = 0;
  const rawExited: typeof priorPositionsList = [];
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

  let remoteLookupsRemaining = 6;
  const topCandidates = allPositions.slice(0, capN + 5);
  const resolved = [];
  for (const pos of topCandidates) {
    let symbol = await resolveIssuerToLiveTicker(pos.issuer, secCompanies, false);
    if (!symbol && remoteLookupsRemaining > 0) {
      remoteLookupsRemaining--;
      symbol = await resolveIssuerToLiveTicker(pos.issuer, secCompanies, true);
    }
    resolved.push({ ...pos, symbol });
  }

  const mergedTop: Array<{
    key: string;
    symbol: string;
    issuer: string;
    cusip: string;
    value: number;
    shares: number;
    weight_pct: number;
  }> = [];
  for (const r of resolved) {
    const sym = r.symbol || r.cusip;
    const existing = mergedTop.find((m) => m.symbol === sym);
    if (existing) {
      existing.value += r.value;
      existing.shares += r.shares;
      existing.weight_pct = (existing.value / grandTotalValue) * 100;
    } else {
      mergedTop.push({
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
  mergedTop.sort((a, b) => b.value - a.value);
  const topHoldings = mergedTop.slice(0, capN);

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
    let qoqSharesChangePct: number | null = null;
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

  const topNewBuys = [];
  for (const nb of rawNewBuys) {
    const sym = (await resolveIssuerToLiveTicker(nb.issuer, secCompanies, false)) || nb.cusip;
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

  const exitedPositions = [];
  for (const ex of rawExited) {
    const sym = (await resolveIssuerToLiveTicker(ex.issuer, secCompanies, false)) || ex.cusip;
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

  const optionsOverlay = [];
  for (const opt of allOptionPositions.slice(0, 12)) {
    const sym = (await resolveIssuerToLiveTicker(opt.issuer, secCompanies, false)) || opt.cusip;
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
  const result = {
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

  filing13fCache.set(cacheKey, { ts: Date.now(), data: result });
  return result;
}

const SEC_8K_ITEM_LABELS: Record<string, string> = {
  "1.01": "Material Definitive Agreement",
  "1.02": "Termination of Material Agreement",
  "1.03": "Bankruptcy / Receivership",
  "1.05": "Cybersecurity Incident",
  "2.01": "Acquisition / Disposition of Assets",
  "2.02": "Earnings / Results of Operations",
  "2.03": "Direct Financial Obligation",
  "2.05": "Exit / Restructuring Costs",
  "2.06": "Material Asset Impairment",
  "3.01": "Delisting / Listing Transfer Notice",
  "3.02": "Unregistered Equity Sales",
  "4.01": "Change in Certifying Accountant",
  "4.02": "Non-Reliance / Accounting Restatement",
  "5.01": "Change in Control",
  "5.02": "Executive / Director Change",
  "5.03": "Charter / Bylaw Amendment",
  "5.07": "Shareholder Vote Results",
  "7.01": "Regulation FD Disclosure",
  "8.01": "Other Material Event",
  "9.01": "Financial Statements & Exhibits",
};

function decode8kItems(itemsRaw: unknown): { labels: string[]; isAlert: boolean } {
  const arr = Array.isArray(itemsRaw)
    ? itemsRaw.map((x) => String(x || "").trim()).filter(Boolean)
    : String(itemsRaw || "")
        .split(/[,\s]+/)
        .map((x) => x.trim())
        .filter(Boolean);
  const labels: string[] = [];
  let isAlert = false;
  for (const code of arr) {
    if (code === "9.01" && arr.length > 1) continue;
    if (code === "4.01" || code === "4.02" || code === "1.03" || code === "1.05" || code === "2.06" || code === "5.02") {
      isAlert = true;
    }
    labels.push(SEC_8K_ITEM_LABELS[code] ? `${code} ${SEC_8K_ITEM_LABELS[code]}` : `Item ${code}`);
  }
  return { labels, isAlert };
}

async function resolveTickerToCik(
  rawSymbolOrCik: string
): Promise<{ cik: string; symbol: string; companyName: string } | null> {
  const query = String(rawSymbolOrCik || "").trim().toUpperCase();
  if (!query || query.startsWith("STRESS-") || query.endsWith("-USD")) return null;
  const secCompanies = await getLiveSecListedCompanies().catch(() => [] as SecTickerEntry[]);
  if (/^\d{4,10}$/.test(query)) {
    const cik = padCik(query);
    const byCik = secCompanies.find((c) => c.cik === cik);
    return { cik, symbol: byCik?.ticker || query, companyName: byCik?.name || query };
  }
  const cleanTicker = query.replace(/\./g, "-");
  const hit =
    secCompanies.find((c) => c.ticker === query || c.ticker === cleanTicker) ||
    secCompanies.find((c) => c.ticker === query.replace(/-/g, "."));
  if (!hit) return null;
  return { cik: hit.cik, symbol: hit.ticker, companyName: hit.name };
}

async function fetchLiveCompanyFilings(rawSymbolOrCik: string): Promise<Record<string, unknown>> {
  const query = String(rawSymbolOrCik || "").trim().toUpperCase();
  const resolved = await resolveTickerToCik(query);
  if (!resolved) return { symbol: query, cik: null, filings: [] };
  const { cik, symbol: resolvedSym } = resolved;

  const subResp = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(8000),
  });
  if (!subResp.ok) return { symbol: resolvedSym, cik, filings: [] };
  const sub = await subResp.json();
  const companyName = String(sub?.name || resolvedSym);
  const sicDesc = String(sub?.sicDescription || "");
  const fiscalYearEnd = String(sub?.fiscalYearEnd || "");
  const recent = sub?.filings?.recent || {};
  const forms: string[] = recent.form ?? [];
  const accessions: string[] = recent.accessionNumber ?? [];
  const filingDates: string[] = recent.filingDate ?? [];
  const reportDates: string[] = recent.reportDate ?? [];
  const primaryDocs: string[] = recent.primaryDocument ?? [];
  const primaryDescs: string[] = recent.primaryDocDescription ?? [];
  const itemsArr: unknown[] = recent.items ?? [];

  const materialForms = new Set([
    "10-K", "10-K/A", "10-Q", "10-Q/A", "8-K", "8-K/A", "20-F", "40-F", "6-K", "4",
    "SC 13D", "SC 13D/A", "SC 13G", "SC 13G/A", "DEF 14A", "S-1", "S-3",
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

interface XbrlFactPoint {
  end: string;
  start?: string;
  val: number;
  form: string;
  filed: string;
  fy?: number;
  fp?: string;
  frame?: string;
}

const xbrlCache = new Map<string, CacheBox<Record<string, unknown>>>();

function extractXbrlSeries(
  factsRoot: Record<string, unknown>,
  namespaces: string[],
  tagCandidates: string[],
  unitCandidates: string[],
  isInstant: boolean
): { annual: Map<string, number>; quarterly: Map<string, number> } {
  const annual = new Map<string, { val: number; filed: string }>();
  const quarterly = new Map<string, { val: number; filed: string }>();

  for (const ns of namespaces) {
    const nsObj = factsRoot[ns] as Record<string, unknown> | undefined;
    if (!nsObj || typeof nsObj !== "object") continue;
    for (const tag of tagCandidates) {
      const concept = nsObj[tag] as { units?: Record<string, XbrlFactPoint[]> } | undefined;
      if (!concept?.units) continue;
      for (const unitKey of unitCandidates) {
        const pts = concept.units[unitKey];
        if (!Array.isArray(pts) || pts.length === 0) continue;

        for (const p of pts) {
          const val = Number(p.val);
          if (!Number.isFinite(val) || !p.end) continue;
          const form = String(p.form || "").toUpperCase();
          const is10k = form === "10-K" || form === "10-K/A" || form === "20-F" || form === "40-F";
          const is10q = form === "10-Q" || form === "10-Q/A";
          if (!is10k && !is10q) continue;

          const filed = String(p.filed || "");
          let durationDays = 0;
          if (!isInstant && p.start && p.end) {
            durationDays = Math.round((Date.parse(p.end) - Date.parse(p.start)) / 86_400_000);
          }

          if (is10k && (isInstant || (durationDays >= 300 && durationDays <= 400))) {
            const yrKey = p.end.slice(0, 4);
            const prev = annual.get(yrKey);
            if (!prev || filed >= prev.filed) {
              annual.set(yrKey, { val, filed });
            }
          } else if (
            (is10q || is10k) &&
            (isInstant ? p.fp && p.fp !== "FY" : durationDays >= 70 && durationDays <= 115)
          ) {
            const qKey = p.end.slice(0, 7);
            const prev = quarterly.get(qKey);
            if (!prev || filed >= prev.filed) {
              quarterly.set(qKey, { val, filed });
            }
          }
        }
        if (annual.size >= 3) break;
      }
      if (annual.size >= 3) break;
    }
    if (annual.size >= 3) break;
  }

  return {
    annual: new Map(Array.from(annual.entries()).map(([k, v]) => [k, v.val])),
    quarterly: new Map(Array.from(quarterly.entries()).map(([k, v]) => [k, v.val])),
  };
}

function calcCagrPct(startVal: number | null, endVal: number | null, years: number): number | null {
  if (startVal == null || endVal == null || startVal <= 0 || endVal <= 0 || years <= 0) return null;
  return Number(((Math.pow(endVal / startVal, 1 / years) - 1) * 100).toFixed(2));
}

async function fetchLiveXbrlFinancials(rawSymbolOrCik: string): Promise<Record<string, unknown>> {
  const resolved = await resolveTickerToCik(rawSymbolOrCik);
  if (!resolved) {
    return { symbol: rawSymbolOrCik.toUpperCase(), cik: null, available: false, annual: [], quarterly: [] };
  }
  const { cik, symbol, companyName } = resolved;
  const cached = xbrlCache.get(cik);
  if (cached && Date.now() - cached.ts < 6 * 3600_000) {
    return cached.data;
  }
  if (xbrlCache.size > 120) xbrlCache.clear();

  const resp = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    return {
      symbol,
      cik,
      company_name: companyName,
      available: false,
      error: `SEC XBRL companyfacts HTTP ${resp.status}`,
      annual: [],
      quarterly: [],
    };
  }
  const json = await resp.json();
  const facts = (json?.facts || {}) as Record<string, unknown>;
  const entityName = String(json?.entityName || companyName);

  const nsFlow = ["us-gaap", "ifrs-full"];
  const usdUnits = ["USD"];
  const epsUnits = ["USD/shares"];
  const shareUnits = ["shares"];

  const rev = extractXbrlSeries(
    facts,
    nsFlow,
    [
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "Revenues",
      "SalesRevenueNet",
      "RevenueFromContractWithCustomerIncludingAssessedTax",
      "SalesRevenueGoodsNet",
      "SalesRevenueServicesNet",
      "Revenue",
    ],
    usdUnits,
    false
  );
  const gross = extractXbrlSeries(facts, nsFlow, ["GrossProfit"], usdUnits, false);
  const opInc = extractXbrlSeries(
    facts,
    nsFlow,
    ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"],
    usdUnits,
    false
  );
  const netInc = extractXbrlSeries(
    facts,
    nsFlow,
    ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
    usdUnits,
    false
  );
  const eps = extractXbrlSeries(
    facts,
    nsFlow,
    ["EarningsPerShareDiluted", "DilutedEarningsLossPerShare", "EarningsPerShareBasic"],
    epsUnits,
    false
  );
  const ocf = extractXbrlSeries(
    facts,
    nsFlow,
    ["NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities"],
    usdUnits,
    false
  );
  const capex = extractXbrlSeries(
    facts,
    nsFlow,
    [
      "PaymentsToAcquirePropertyPlantAndEquipment",
      "PaymentsToAcquireProductiveAssets",
      "CapitalExpendituresIncurredButNotYetPaid",
    ],
    usdUnits,
    false
  );
  const sbc = extractXbrlSeries(
    facts,
    nsFlow,
    ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
    usdUnits,
    false
  );
  const buybacks = extractXbrlSeries(
    facts,
    nsFlow,
    ["PaymentsForRepurchaseOfCommonStock"],
    usdUnits,
    false
  );
  const divs = extractXbrlSeries(
    facts,
    nsFlow,
    ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"],
    usdUnits,
    false
  );
  const cash = extractXbrlSeries(
    facts,
    nsFlow,
    [
      "CashAndCashEquivalentsAtCarryingValue",
      "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
      "CashAndCashEquivalents",
    ],
    usdUnits,
    true
  );
  const ltDebt = extractXbrlSeries(
    facts,
    nsFlow,
    ["LongTermDebtNoncurrent", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"],
    usdUnits,
    true
  );
  const stDebt = extractXbrlSeries(
    facts,
    nsFlow,
    ["LongTermDebtCurrent", "ShortTermBorrowings", "DebtCurrent"],
    usdUnits,
    true
  );
  const equity = extractXbrlSeries(
    facts,
    nsFlow,
    ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    usdUnits,
    true
  );
  const shares = extractXbrlSeries(
    facts,
    ["us-gaap", "dei", "ifrs-full"],
    [
      "WeightedAverageNumberOfDilutedSharesOutstanding",
      "CommonStockSharesOutstanding",
      "EntityCommonStockSharesOutstanding",
    ],
    shareUnits,
    false
  );
  const sharesInstant = extractXbrlSeries(
    facts,
    ["dei", "us-gaap"],
    ["EntityCommonStockSharesOutstanding", "CommonStockSharesOutstanding"],
    shareUnits,
    true
  );

  const allYears = Array.from(
    new Set([
      ...rev.annual.keys(),
      ...netInc.annual.keys(),
      ...ocf.annual.keys(),
    ])
  )
    .sort()
    .slice(-25);

  const annual = allYears.map((yr) => {
    const r = rev.annual.get(yr) ?? null;
    const g = gross.annual.get(yr) ?? null;
    const op = opInc.annual.get(yr) ?? null;
    const ni = netInc.annual.get(yr) ?? null;
    const cfo = ocf.annual.get(yr) ?? null;
    const cx = capex.annual.get(yr) != null ? Math.abs(capex.annual.get(yr)!) : null;
    const fcf = cfo != null ? cfo - (cx ?? 0) : null;
    const csh = cash.annual.get(yr) ?? null;
    const debt =
      ltDebt.annual.get(yr) != null || stDebt.annual.get(yr) != null
        ? (ltDebt.annual.get(yr) ?? 0) + (stDebt.annual.get(yr) ?? 0)
        : null;
    const sh = shares.annual.get(yr) ?? sharesInstant.annual.get(yr) ?? null;
    const eq = equity.annual.get(yr) ?? null;
    const sbcVal = sbc.annual.get(yr) ?? null;
    const bbVal = buybacks.annual.get(yr) != null ? Math.abs(buybacks.annual.get(yr)!) : null;
    const dvVal = divs.annual.get(yr) != null ? Math.abs(divs.annual.get(yr)!) : null;

    return {
      period: yr,
      revenue: r,
      gross_profit: g,
      operating_income: op,
      net_income: ni,
      eps_diluted: eps.annual.get(yr) ?? null,
      operating_cash_flow: cfo,
      capex: cx,
      free_cash_flow: fcf,
      sbc: sbcVal,
      buybacks: bbVal,
      dividends_paid: dvVal,
      cash: csh,
      total_debt: debt,
      net_debt: debt != null && csh != null ? debt - csh : null,
      stockholders_equity: eq,
      shares_diluted: sh,
      gross_margin_pct: r && g != null && r > 0 ? Number(((g / r) * 100).toFixed(1)) : null,
      operating_margin_pct: r && op != null && r > 0 ? Number(((op / r) * 100).toFixed(1)) : null,
      net_margin_pct: r && ni != null && r > 0 ? Number(((ni / r) * 100).toFixed(1)) : null,
      fcf_margin_pct: r && fcf != null && r > 0 ? Number(((fcf / r) * 100).toFixed(1)) : null,
      roic_proxy_pct:
        op != null && eq != null && debt != null && eq + debt - (csh ?? 0) > 0
          ? Number((((op * 0.79) / (eq + debt - (csh ?? 0))) * 100).toFixed(1))
          : null,
    };
  });

  const allQuarters = Array.from(
    new Set([...rev.quarterly.keys(), ...netInc.quarterly.keys()])
  )
    .sort()
    .slice(-24);

  const quarterly = allQuarters.map((q) => {
    const r = rev.quarterly.get(q) ?? null;
    const ni = netInc.quarterly.get(q) ?? null;
    const cfo = ocf.quarterly.get(q) ?? null;
    const cx = capex.quarterly.get(q) != null ? Math.abs(capex.quarterly.get(q)!) : null;
    return {
      period: q,
      revenue: r,
      gross_profit: gross.quarterly.get(q) ?? null,
      operating_income: opInc.quarterly.get(q) ?? null,
      net_income: ni,
      eps_diluted: eps.quarterly.get(q) ?? null,
      free_cash_flow: cfo != null ? cfo - (cx ?? 0) : null,
      net_margin_pct: r && ni != null && r > 0 ? Number(((ni / r) * 100).toFixed(1)) : null,
    };
  });

  const latest = annual[annual.length - 1] || null;
  const yr3 = annual.length >= 4 ? annual[annual.length - 4] : null;
  const yr5 = annual.length >= 6 ? annual[annual.length - 6] : null;
  const yrOldest = annual.length >= 2 ? annual[0] : null;
  const fullSpanYears = annual.length >= 2 ? annual.length - 1 : 0;

  const summary = {
    latest_fiscal_year: latest?.period || null,
    years_available: annual.length,
    revenue_cagr_3y_pct: calcCagrPct(yr3?.revenue ?? null, latest?.revenue ?? null, 3),
    revenue_cagr_5y_pct: calcCagrPct(yr5?.revenue ?? null, latest?.revenue ?? null, 5),
    revenue_cagr_full_pct: calcCagrPct(
      yrOldest?.revenue ?? null,
      latest?.revenue ?? null,
      fullSpanYears
    ),
    fcf_cagr_5y_pct: calcCagrPct(yr5?.free_cash_flow ?? null, latest?.free_cash_flow ?? null, 5),
    eps_cagr_5y_pct: calcCagrPct(yr5?.eps_diluted ?? null, latest?.eps_diluted ?? null, 5),
    latest_fcf: latest?.free_cash_flow ?? null,
    latest_cash: latest?.cash ?? null,
    latest_debt: latest?.total_debt ?? null,
    latest_shares_diluted: latest?.shares_diluted ?? null,
    sbc_pct_of_fcf:
      latest?.sbc != null && latest?.free_cash_flow && latest.free_cash_flow > 0
        ? Number(((latest.sbc / latest.free_cash_flow) * 100).toFixed(1))
        : null,
    fcf_payout_ratio_pct:
      latest?.dividends_paid != null && latest?.free_cash_flow && latest.free_cash_flow > 0
        ? Number(((latest.dividends_paid / latest.free_cash_flow) * 100).toFixed(1))
        : null,
  };

  const result = {
    symbol,
    cik,
    company_name: entityName,
    available: annual.length > 0,
    fetched_at: new Date().toISOString(),
    summary,
    annual,
    quarterly,
  };
  xbrlCache.set(cik, { ts: Date.now(), data: result });
  return result;
}

const insiderCache = new Map<string, CacheBox<Record<string, unknown>>>();

async function fetchLiveInsiderFlow(rawSymbolOrCik: string): Promise<Record<string, unknown>> {
  const resolved = await resolveTickerToCik(rawSymbolOrCik);
  if (!resolved) {
    return { symbol: rawSymbolOrCik.toUpperCase(), cik: null, transactions: [], summary: null };
  }
  const { cik, symbol, companyName } = resolved;
  const cached = insiderCache.get(cik);
  if (cached && Date.now() - cached.ts < 3 * 3600_000) return cached.data;

  const subResp = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(8000),
  });
  if (!subResp.ok) return { symbol, cik, transactions: [], summary: null };
  const sub = await subResp.json();
  const recent = sub?.filings?.recent || {};
  const forms: string[] = recent.form ?? [];
  const accessions: string[] = recent.accessionNumber ?? [];
  const filingDates: string[] = recent.filingDate ?? [];
  const primaryDocs: string[] = recent.primaryDocument ?? [];
  const numericCik = String(Number(cik));

  const form4Targets: Array<{ acc: string; date: string; doc: string }> = [];
  for (let i = 0; i < forms.length && form4Targets.length < 10; i++) {
    if (String(forms[i] || "").trim() === "4") {
      const rawDoc = String(primaryDocs[i] || "").trim();
      const xmlDoc = rawDoc.includes("/") ? rawDoc.split("/").pop() || rawDoc : rawDoc;
      if (xmlDoc.toLowerCase().endsWith(".xml")) {
        form4Targets.push({
          acc: String(accessions[i] || ""),
          date: String(filingDates[i] || ""),
          doc: xmlDoc,
        });
      }
    }
  }

  const transactions: Array<{
    filing_date: string;
    transaction_date: string;
    owner_name: string;
    role: string;
    code: string;
    action_label: string;
    shares: number;
    price: number | null;
    value_usd: number;
    url: string;
  }> = [];

  await Promise.all(
    form4Targets.map(async (f4) => {
      const accNoDash = f4.acc.replace(/-/g, "");
      const xmlUrl = `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/${f4.doc}`;
      try {
        const r = await fetch(xmlUrl, {
          headers: SEC_HEADERS,
          signal: AbortSignal.timeout(6000),
        });
        if (!r.ok) return;
        const xml = await readBoundedText(r, 256 * 1024);
        const lower = xml.toLowerCase();
        const ownerName = decodeXmlEntities(extractXmlTag(xml, "rptOwnerName", lower)) || "Insider";
        const officerTitle = decodeXmlEntities(extractXmlTag(xml, "officerTitle", lower));
        const isDir = extractXmlTag(xml, "isDirector", lower) === "1" || extractXmlTag(xml, "isDirector", lower).toLowerCase() === "true";
        const isOff = extractXmlTag(xml, "isOfficer", lower) === "1" || extractXmlTag(xml, "isOfficer", lower).toLowerCase() === "true";
        const role = officerTitle || (isOff ? "Officer" : isDir ? "Director" : "10% Owner");

        let cursor = 0;
        while (cursor < lower.length) {
          const idx = lower.indexOf("<nonderivativetransaction", cursor);
          if (idx < 0) break;
          const endIdx = lower.indexOf("</nonderivativetransaction>", idx);
          if (endIdx < 0) break;
          const blk = xml.slice(idx, endIdx);
          const lBlk = lower.slice(idx, endIdx);
          cursor = endIdx + 27;

          const code = extractXmlTag(blk, "transactionCode", lBlk).toUpperCase();
          if (!code || !["P", "S", "M", "A"].includes(code)) continue;
          const txDate = extractXmlTag(extractXmlTag(blk, "transactionDate", lBlk), "value") || f4.date;
          const sh = Number(extractXmlTag(extractXmlTag(blk, "transactionShares", lBlk), "value") || "0");
          const pxRaw = extractXmlTag(extractXmlTag(blk, "transactionPricePerShare", lBlk), "value");
          const px = pxRaw ? Number(pxRaw) : null;
          if (!(sh > 0)) continue;

          const valueUsd = px && Number.isFinite(px) && px > 0 ? sh * px : 0;
          const actionLabel =
            code === "P"
              ? "Open-Market Buy"
              : code === "S"
              ? "Open-Market Sale"
              : code === "M"
              ? "Option Exercise"
              : "Grant / Award";

          transactions.push({
            filing_date: f4.date,
            transaction_date: txDate,
            owner_name: ownerName,
            role,
            code,
            action_label: actionLabel,
            shares: Math.round(sh),
            price: px && Number.isFinite(px) && px > 0 ? Number(px.toFixed(2)) : null,
            value_usd: Math.round(valueUsd),
            url: `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/${f4.acc}-index.htm`,
          });
        }
      } catch {
        // ignore single malformed xml
      }
    })
  );

  transactions.sort((a, b) => b.transaction_date.localeCompare(a.transaction_date));

  const cutoff90d = Date.now() - 90 * 86_400_000;
  let buyUsd90d = 0;
  let sellUsd90d = 0;
  const uniqueBuyers = new Set<string>();
  const uniqueSellers = new Set<string>();
  for (const tx of transactions) {
    const ts = Date.parse(tx.transaction_date || tx.filing_date);
    if (!Number.isFinite(ts) || ts < cutoff90d) continue;
    if (tx.code === "P") {
      buyUsd90d += tx.value_usd;
      uniqueBuyers.add(tx.owner_name);
    } else if (tx.code === "S") {
      sellUsd90d += tx.value_usd;
      uniqueSellers.add(tx.owner_name);
    }
  }

  let signalBadge = "NEUTRAL INSIDER FLOW";
  let signalTone = "neutral";
  if (uniqueBuyers.size >= 2 && buyUsd90d > 100_000) {
    signalBadge = "CLUSTER INSIDER BUYING";
    signalTone = "bullish";
  } else if (buyUsd90d > sellUsd90d && buyUsd90d > 50_000) {
    signalBadge = "NET INSIDER ACCUMULATION";
    signalTone = "bullish";
  } else if (sellUsd90d > 5_000_000 && buyUsd90d === 0) {
    signalBadge = "HEAVY INSIDER SELLING";
    signalTone = "warning";
  }

  const data = {
    symbol,
    cik,
    company_name: String(sub?.name || companyName),
    fetched_at: new Date().toISOString(),
    summary: {
      open_market_buy_usd_90d: Math.round(buyUsd90d),
      open_market_sell_usd_90d: Math.round(sellUsd90d),
      net_flow_usd_90d: Math.round(buyUsd90d - sellUsd90d),
      unique_buyers_90d: uniqueBuyers.size,
      unique_sellers_90d: uniqueSellers.size,
      signal_badge: signalBadge,
      signal_tone: signalTone,
    },
    transactions: transactions.slice(0, 25),
  };
  insiderCache.set(cik, { ts: Date.now(), data });
  return data;
}

async function fetchReverse13fHolders(
  symbolRaw: string,
  companyHint = ""
): Promise<Record<string, unknown>> {
  const resolved = await resolveTickerToCik(symbolRaw);
  const symbol = resolved?.symbol || symbolRaw.toUpperCase();
  const baseName = (companyHint || resolved?.companyName || symbol)
    .replace(/\b(INC|CORP|CORPORATION|CO|PLC|LTD|HOLDINGS|GROUP|NV)\b\.?/gi, "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join(" ");

  if (!baseName) return { symbol, holders: [] };
  const startDt = new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10);
  const endDt = new Date().toISOString().slice(0, 10);
  const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(
    `"${baseName}"`
  )}&forms=13F-HR&dateRange=custom&startdt=${startDt}&enddt=${endDt}&size=25`;

  const resp = await fetch(url, { headers: SEC_HEADERS, signal: AbortSignal.timeout(7500) });
  if (!resp.ok) return { symbol, query: baseName, holders: [] };
  const json = await resp.json();
  const seen = new Set<string>();
  const holders = [];
  for (const h of json?.hits?.hits || []) {
    const src = h?._source;
    const rawCik = Array.isArray(src?.ciks) ? src.ciks[0] : null;
    if (!rawCik) continue;
    const cik = padCik(rawCik);
    if (seen.has(cik)) continue;
    seen.add(cik);
    const rawName = Array.isArray(src?.display_names) ? String(src.display_names[0] || "") : "";
    const cleanName = rawName.replace(/\s*\(CIK\s*\d+\)\s*$/i, "").trim() || `CIK ${cik}`;
    holders.push({
      cik,
      institution_name: cleanName,
      category: inferInstitutionCategoryLabel(cleanName, src?.form || "13F-HR"),
      filing_date: String(src?.file_date || ""),
      location: Array.isArray(src?.biz_locations) ? String(src.biz_locations[0] || "") : "",
    });
  }
  return {
    symbol,
    query: baseName,
    total_filers_matched: Number(json?.hits?.total?.value || holders.length),
    holders: holders.slice(0, 18),
  };
}

const analystTargetsCache = new Map<string, CacheBox<Record<string, unknown>>>();

function unflattenSvelteKitData(arr: unknown[], idx: unknown = 0, depth = 0): unknown {
  if (depth > 12 || typeof idx !== "number" || !Number.isInteger(idx) || idx < 0 || idx >= arr.length) {
    return idx;
  }
  const v = arr[idx];
  if (v && typeof v === "object") {
    if (Array.isArray(v)) {
      return v.map((item) => unflattenSvelteKitData(arr, item, depth + 1));
    }
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = unflattenSvelteKitData(arr, val, depth + 1);
    }
    return out;
  }
  return v;
}

async function fetchLiveAnalystTargets(rawSymbol: string): Promise<Record<string, unknown>> {
  const symbol = String(rawSymbol || "").trim().toUpperCase();
  if (!symbol || symbol.startsWith("STRESS-") || symbol.endsWith("-USD") || symbol.includes(".")) {
    return { symbol, available: false, individual_ratings: [], monthly_recommendations: [] };
  }
  const cached = analystTargetsCache.get(symbol);
  if (cached && Date.now() - cached.ts < 4 * 3600_000) return cached.data;
  if (analystTargetsCache.size > 200) analystTargetsCache.clear();

  const slug = symbol.toLowerCase().replace(/\./g, "-");
  const [fResp, rResp] = await Promise.all([
    fetch(`https://stockanalysis.com/stocks/${encodeURIComponent(slug)}/forecast/__data.json`, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(8000),
    }).catch(() => null),
    fetch(`https://stockanalysis.com/stocks/${encodeURIComponent(slug)}/ratings/__data.json`, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(8000),
    }).catch(() => null),
  ]);

  if (!fResp?.ok && !rResp?.ok) {
    return { symbol, available: false, individual_ratings: [], monthly_recommendations: [] };
  }

  let forecastObj: Record<string, unknown> = {};
  if (fResp?.ok) {
    try {
      const fJson = await fResp.json();
      const node2 = fJson?.nodes?.[2]?.data;
      if (Array.isArray(node2)) {
        forecastObj = (unflattenSvelteKitData(node2, 0) as Record<string, unknown>) || {};
      }
    } catch {
      // ignore parse failure
    }
  }

  let ratingsObj: Record<string, unknown> = {};
  if (rResp?.ok) {
    try {
      const rJson = await rResp.json();
      const node2 = rJson?.nodes?.[2]?.data;
      if (Array.isArray(node2)) {
        ratingsObj = (unflattenSvelteKitData(node2, 0) as Record<string, unknown>) || {};
      }
    } catch {
      // ignore parse failure
    }
  }

  const ptObj = (forecastObj.priceTargets || {}) as Record<string, unknown>;
  const targetsObj = (forecastObj.targets || {}) as Record<string, unknown>;
  const curRatings = (forecastObj.currentRatings || {}) as Record<string, unknown>;

  const avgTarget = parseNum(ptObj.avg) ?? parseNum(targetsObj.average);
  const medianTarget = parseNum(ptObj.median) ?? parseNum(targetsObj.median);
  const highTarget = parseNum(ptObj.high) ?? parseNum(targetsObj.high);
  const lowTarget = parseNum(ptObj.low) ?? parseNum(targetsObj.low);
  const targetCount = Number(ptObj.numPriceTargets ?? targetsObj.count ?? 0) || 0;

  const rawIndividual = [
    ...(Array.isArray(ratingsObj.ratings) ? (ratingsObj.ratings as Record<string, unknown>[]) : []),
    ...(Array.isArray(forecastObj.ratings) ? (forecastObj.ratings as Record<string, unknown>[]) : []),
  ];
  const seenRat = new Set<string>();
  const individualRatings = [];
  for (const r of rawIndividual) {
    const firm = String(r.firm || "").trim();
    const analyst = String(r.analyst || "").trim();
    const date = String(r.date || "").trim();
    if (!firm && !analyst) continue;
    const key = `${firm}|${analyst}|${date}|${r.pt_now}`;
    if (seenRat.has(key)) continue;
    seenRat.add(key);
    const ptNow = parseNum(r.pt_now);
    const ptOld = parseNum(r.pt_old);
    const scores = (r.scores || {}) as Record<string, unknown>;
    individualRatings.push({
      firm: firm || "Wall Street Desk",
      analyst: analyst || "Research Desk",
      stars: parseNum(scores.stars),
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

  const monthlyRecs = (
    Array.isArray(forecastObj.recommendations)
      ? (forecastObj.recommendations as Record<string, unknown>[])
      : []
  ).map((m) => ({
    month: String(m.month || ""),
    strong_buy: Number(m.strongBuy || 0),
    buy: Number(m.buy || 0),
    hold: Number(m.hold || 0),
    sell: Number(m.sell || 0),
    strong_sell: Number(m.strongSell || 0),
    total: Number(m.total || 0),
  }));

  const targetChart = (
    Array.isArray(targetsObj.chart)
      ? (targetsObj.chart as Record<string, unknown>[])
      : []
  )
    .map((pt) => ({
      date: String(pt.t || ""),
      close: parseNum(pt.c),
    }))
    .filter((pt) => pt.date);

  // Extract forward consensus annual & quarterly Revenue, Adjusted EPS, Gross Margin & Free Cash Flow estimates
  const parseEstimateTable = (tbl: Record<string, unknown> | undefined) => {
    if (!tbl || !Array.isArray(tbl.dates)) return [];
    const dates = tbl.dates as string[];
    const lastIdx = typeof tbl.lastDate === "number" ? tbl.lastDate : -1;
    const fyArr = Array.isArray(tbl.fiscalYear) ? (tbl.fiscalYear as unknown[]) : [];
    const fqArr = Array.isArray(tbl.fiscalQuarter) ? (tbl.fiscalQuarter as unknown[]) : [];
    const revs = Array.isArray(tbl.revenue) ? (tbl.revenue as unknown[]) : [];
    const revGr = Array.isArray(tbl.revenueGrowth) ? (tbl.revenueGrowth as unknown[]) : [];
    const epsArr = Array.isArray(tbl.adjustedEps)
      ? (tbl.adjustedEps as unknown[])
      : Array.isArray(tbl.eps)
      ? (tbl.eps as unknown[])
      : [];
    const epsGr = Array.isArray(tbl.adjustedEpsGrowth)
      ? (tbl.adjustedEpsGrowth as unknown[])
      : Array.isArray(tbl.epsGrowth)
      ? (tbl.epsGrowth as unknown[])
      : [];
    const niArr = Array.isArray(tbl.netIncome) ? (tbl.netIncome as unknown[]) : [];
    const gmArr = Array.isArray(tbl.grossMargin) ? (tbl.grossMargin as unknown[]) : [];
    const fcfArr = Array.isArray(tbl.freeCashFlow) ? (tbl.freeCashFlow as unknown[]) : [];
    const dpsArr = Array.isArray(tbl.dps) ? (tbl.dps as unknown[]) : [];
    const peFwdArr = Array.isArray(tbl.peForward) ? (tbl.peForward as unknown[]) : [];
    const anArr = Array.isArray(tbl.analysts) ? (tbl.analysts as unknown[]) : [];

    const out = [];
    for (let i = 0; i < dates.length; i++) {
      const revenue = parseNum(revs[i]);
      const eps = parseNum(epsArr[i]);
      const netIncome = parseNum(niArr[i]);
      const freeCashFlow = parseNum(fcfArr[i]);
      const dps = parseNum(dpsArr[i]);
      // Drop gated placeholder rows where every numeric field is absent
      if (
        revenue == null &&
        eps == null &&
        netIncome == null &&
        freeCashFlow == null &&
        dps == null
      ) {
        continue;
      }
      const fy = fyArr[i] != null && String(fyArr[i]) !== "[PRO]" ? String(fyArr[i]) : "";
      const fq = fqArr[i] != null && String(fqArr[i]) !== "[PRO]" ? String(fqArr[i]) : "";
      const label = fq && fy ? `${fq} ${fy}` : fy ? `FY ${fy}` : String(dates[i] || "");
      out.push({
        fiscal_date: String(dates[i] || ""),
        period_label: label,
        is_estimate: lastIdx >= 0 ? i > lastIdx : false,
        revenue,
        revenue_growth_pct: parseNum(revGr[i]),
        eps,
        eps_growth_pct: parseNum(epsGr[i]),
        net_income: netIncome,
        gross_margin_pct: parseNum(gmArr[i]),
        free_cash_flow: freeCashFlow,
        dps,
        pe_forward: parseNum(peFwdArr[i]),
        analyst_count: parseNum(anArr[i]),
      });
    }
    return out;
  };

  const estRoot = (forecastObj.estimates || {}) as Record<string, unknown>;
  const estTable = (estRoot.table || {}) as Record<string, unknown>;
  const forwardAnnual = parseEstimateTable(estTable.annual as Record<string, unknown> | undefined);
  const forwardQuarterly = parseEstimateTable(
    estTable.quarterly as Record<string, unknown> | undefined
  );

  const parseStatNode = (node: unknown) => {
    const o = (node || {}) as Record<string, unknown>;
    const current = parseNum(o.this);
    const prior = parseNum(o.last);
    const growth = parseNum(o.growth);
    if (current == null && prior == null) return null;
    return { value: current, prior, growth_pct: growth };
  };
  const estStats = (estRoot.stats || {}) as Record<string, unknown>;
  const annStats = (estStats.annual || {}) as Record<string, unknown>;
  const qtrStats = (estStats.quarterly || {}) as Record<string, unknown>;
  const estimateSummary = {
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
  };

  const available = avgTarget != null || individualRatings.length > 0 || monthlyRecs.length > 0;
  const payload = {
    symbol,
    available,
    fetched_at: new Date().toISOString(),
    consensus: String(curRatings.consensus || "Evaluated"),
    consensus_score: parseNum(curRatings.score),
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
    estimate_summary: estimateSummary,
    forward_estimates: forwardAnnual.slice(-8),
    quarterly_estimates: forwardQuarterly.slice(-8),
  };

  analystTargetsCache.set(symbol, { ts: Date.now(), data: payload });
  return payload;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const rl = checkSupabaseRateLimit(req);
  if (!rl.allowed) {
    return new Response(
      JSON.stringify({
        error: "rate_limited",
        retry_after_sec: rl.retryAfterSec,
      }),
      {
        status: 429,
        headers: {
          ...CORS_HEADERS,
          ...rl.headers,
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "no-store",
        },
      }
    );
  }
  const okHeaders = {
    ...CORS_HEADERS,
    ...rl.headers,
    "Cache-Control": "public, max-age=300, s-maxage=900",
  };

  try {
    const url = new URL(req.url);
    const action = (url.searchParams.get("action") || "universe").toLowerCase();

    if (action === "universe") {
      const data = await buildLiveMarketUniverse();
      return new Response(JSON.stringify(data), { headers: okHeaders });
    }

    if (action === "search") {
      const q = url.searchParams.get("q") || "";
      const items = await liveSymbolSearch(q);
      return new Response(JSON.stringify({ query: q, results: items }), {
        headers: okHeaders,
      });
    }

    if (action === "discover_institutions") {
      const data = await discoverLive13fInstitutions(url.searchParams);
      return new Response(JSON.stringify(data), {
        headers: okHeaders,
      });
    }

    if (action === "institution_13f") {
      const cik = url.searchParams.get("cik") || "";
      if (!cik.trim()) {
        return new Response(JSON.stringify({ error: "Missing cik parameter" }), {
          status: 400,
          headers: CORS_HEADERS,
        });
      }
      const limit = Math.max(10, Math.min(100, Number(url.searchParams.get("limit")) || 25));
      const data = await fetchLiveInstitution13F(cik, limit);
      return new Response(JSON.stringify(data), { headers: okHeaders });
    }

    if (action === "company_filings") {
      const target =
        url.searchParams.get("symbol") ||
        url.searchParams.get("cik") ||
        url.searchParams.get("q") ||
        "";
      const data = await fetchLiveCompanyFilings(target);
      return new Response(JSON.stringify(data), { headers: okHeaders });
    }

    if (action === "xbrl_financials") {
      const target =
        url.searchParams.get("symbol") ||
        url.searchParams.get("cik") ||
        url.searchParams.get("q") ||
        "";
      const data = await fetchLiveXbrlFinancials(target);
      return new Response(JSON.stringify(data), { headers: okHeaders });
    }

    if (action === "insider_flow") {
      const target =
        url.searchParams.get("symbol") ||
        url.searchParams.get("cik") ||
        url.searchParams.get("q") ||
        "";
      const data = await fetchLiveInsiderFlow(target);
      return new Response(JSON.stringify(data), { headers: okHeaders });
    }

    if (action === "reverse_13f") {
      const target =
        url.searchParams.get("symbol") ||
        url.searchParams.get("cik") ||
        "";
      const hint = url.searchParams.get("q") || "";
      const data = await fetchReverse13fHolders(target, hint);
      return new Response(JSON.stringify(data), { headers: okHeaders });
    }

    if (action === "analyst_targets") {
      const target =
        url.searchParams.get("symbol") ||
        url.searchParams.get("q") ||
        "";
      const data = await fetchLiveAnalystTargets(target);
      return new Response(JSON.stringify(data), { headers: okHeaders });
    }

    return new Response(JSON.stringify({ error: `Unknown action: ${action}` }), {
      status: 400,
      headers: CORS_HEADERS,
    });
  } catch (err) {
    console.error("live-intel error:", err instanceof Error ? err.message : String(err));
    return new Response(JSON.stringify({ error: "internal_server_error" }), {
      status: 500,
      headers: CORS_HEADERS,
    });
  }
});
