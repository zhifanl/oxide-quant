import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const SEC_HEADERS: Record<string, string> = {
  "User-Agent": "OxideQuantLiveResearch/4.1 (live-edgar-client@oxidequant.org)",
  "Accept": "application/json, application/xml, text/xml, */*",
};

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept": "application/json",
};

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
  return raw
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
  const digits = String(raw).replace(/\D/g, "");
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

async function getLiveSecListedCompanies(): Promise<SecTickerEntry[]> {
  if (secTickersCache && Date.now() - secTickersCache.ts < 30 * 60_000) {
    return secTickersCache.data;
  }
  const resp = await fetch("https://www.sec.gov/files/company_tickers_exchange.json", {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(8000),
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

async function cnbcSymLookup(prefix: string, maxResults = 18): Promise<Record<string, string>[]> {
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
      const quotes = json?.FormattedQuoteResult?.FormattedQuote;
      if (!Array.isArray(quotes)) continue;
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

function extractLiveSponsorLabel(companyName: string, isFund: boolean, isEtf: boolean, exchange: string): string {
  if (!isFund && !isEtf) return exchange;
  const tokens = companyName.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return isFund ? "Open-End Mutual Fund" : `${exchange} ETF`;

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
    return isFund ? "Open-End Mutual Fund" : `${exchange} ETF`;
  }
  return isFund ? `${brand} · Mutual Fund` : `${brand} · ETF`;
}

function mapSymbologyItem(item: Record<string, string>) {
  const sym = String(item.symbolName ?? "").trim().toUpperCase();
  const name = String(item.companyName ?? "").trim();
  const issueType = String(item.issueType ?? "").toUpperCase();
  const exchange = String(item.exchangeName ?? "US Market").trim();
  const isFund = issueType === "FUND" || (sym.length === 5 && sym.endsWith("X"));
  const isEtf = issueType === "ETF";
  const sponsorLabel = extractLiveSponsorLabel(name, isFund, isEtf, exchange);
  return {
    symbol: sym,
    name: name || sym,
    universe: isFund ? "Mutual Funds" : isEtf ? "Passive ETFs" : exchange,
    issuer_or_industry: sponsorLabel,
    sector: isFund ? "mutual_fund" : isEtf ? "passive_etf" : "listed_equity",
    sector_label: isFund ? "Mutual Funds" : isEtf ? "Exchange-Traded Funds" : exchange,
    provider: "CNBC Live Symbology & Adjusted Feed",
    trading_days_per_year: 252.0,
  };
}

async function buildLiveMarketUniverse(): Promise<Record<string, unknown>> {
  if (universeCache && Date.now() - universeCache.ts < 5 * 60_000) {
    return universeCache.data;
  }

  // Purely generic asset-class phrases (zero hardcoded tickers or institution names)
  const discoveryPrefixes = [
    "S&P 500",
    "500 Index",
    "Total Stock",
    "Total Bond",
    "Treasury Bond",
    "Dividend Equity",
    "Semiconductor",
    "Large Cap Growth",
    "Technology Select",
    "Health Care Select",
    "Gold Shares",
    "Growth Fund",
  ];

  const [secCompanies, binanceResp, ...symBatches] = await Promise.all([
    getLiveSecListedCompanies().catch(() => [] as SecTickerEntry[]),
    fetch("https://data-api.binance.vision/api/v3/ticker/24hr", {
      signal: AbortSignal.timeout(5500),
    })
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []),
    ...discoveryPrefixes.map((q) => cnbcSymLookup(q, 14)),
  ]);

  const bySymbol = new Map<string, Record<string, unknown>>();

  // 1. Live SEC-listed Equities (sorted naturally by SEC market prominence)
  for (const c of secCompanies.slice(0, 100)) {
    bySymbol.set(c.ticker, {
      symbol: c.ticker,
      name: c.name,
      universe: c.exchange === "Nasdaq" ? "Nasdaq Listed" : "NYSE Listed",
      issuer_or_industry: `${c.exchange} · CIK ${c.cik}`,
      sector: "listed_equity",
      sector_label: `${c.exchange} Equities`,
      provider: "SEC EDGAR Live Registry + CNBC Feed",
      trading_days_per_year: 252.0,
    });
  }

  // 2. Live Discovered ETFs & Open-End Mutual Funds ranked by live quote liquidity
  const rawEtfCandidates: string[] = [];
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
        if (t === "ETF") rawEtfCandidates.push(sym);
        if (t === "FUND") rawFundCandidates.push(sym);
      }
    }
  }

  const fundAndEtfQuotes = await cnbcBatchQuotes([
    ...rawEtfCandidates.slice(0, 25),
    ...rawFundCandidates.slice(0, 25),
  ]);

  const etfSymbols = rawEtfCandidates
    .filter((s) => (parseNum(fundAndEtfQuotes.get(s)?.last) ?? 0) > 5)
    .sort(
      (a, b) =>
        parseLiquidityScore(fundAndEtfQuotes.get(b)) - parseLiquidityScore(fundAndEtfQuotes.get(a))
    );

  const fundSymbols = rawFundCandidates
    .filter((s) => (parseNum(fundAndEtfQuotes.get(s)?.last) ?? 0) > 5)
    .sort(
      (a, b) =>
        (parseNum(fundAndEtfQuotes.get(b)?.last) ?? 0) -
        (parseNum(fundAndEtfQuotes.get(a)?.last) ?? 0)
    );

  // 3. Live Top-Volume 24/7 Spot Crypto Assets from Binance 24hr Feed
  const cryptoSymbols: string[] = [];
  if (Array.isArray(binanceResp)) {
    const activeUsdt = binanceResp
      .filter((r: Record<string, string>) => {
        const s = String(r?.symbol ?? "");
        if (!s.endsWith("USDT")) return false;
        const last = Number(r?.lastPrice ?? 0);
        const qv = Number(r?.quoteVolume ?? 0);
        if (!(qv > 25_000_000 && last > 0)) return false;
        if (last >= 0.96 && last <= 1.04) return false;
        return true;
      })
      .sort(
        (a: Record<string, string>, b: Record<string, string>) =>
          Number(b.quoteVolume) - Number(a.quoteVolume)
      )
      .slice(0, 10);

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

  const instruments = Array.from(bySymbol.values());
  const equitySymbols = secCompanies.slice(0, 24).map((c) => c.ticker);

  const defaultWatchlist = Array.from(
    new Set([
      ...etfSymbols.slice(0, 2),
      ...equitySymbols.slice(0, 5),
      ...fundSymbols.slice(0, 2),
      ...cryptoSymbols.slice(0, 1),
    ])
  ).filter(Boolean);

  const defaultPortfolio = Array.from(
    new Set([
      ...etfSymbols.slice(0, 3),
      ...fundSymbols.slice(0, 1),
      ...equitySymbols.slice(0, 2),
    ])
  )
    .filter(Boolean)
    .slice(0, 5);

  const screenerSymbols = Array.from(
    new Set([
      ...equitySymbols.slice(0, 18),
      ...etfSymbols.slice(0, 8),
      ...fundSymbols.slice(0, 6),
      ...cryptoSymbols.slice(0, 4),
    ])
  ).slice(0, 32);

  const payload = {
    fetched_at: new Date().toISOString(),
    total_sec_equities_indexed: secCompanies.length,
    instruments,
    default_watchlist: defaultWatchlist,
    default_portfolio: defaultPortfolio,
    screener_symbols: screenerSymbols,
  };

  universeCache = { ts: Date.now(), data: payload };
  return payload;
}

async function liveSymbolSearch(query: string) {
  const q = query.trim();
  if (!q) return [];
  const upper = q.toUpperCase();
  const [symRows, secCompanies] = await Promise.all([
    cnbcSymLookup(q, 24),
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
    if (bySym.size >= 40) break;
    if (c.ticker.startsWith(upper) || c.name.toUpperCase().includes(upper)) {
      if (!bySym.has(c.ticker)) {
        bySym.set(c.ticker, {
          symbol: c.ticker,
          name: c.name,
          universe: c.exchange === "Nasdaq" ? "Nasdaq Listed" : "NYSE Listed",
          issuer_or_industry: `${c.exchange} · CIK ${c.cik}`,
          sector: "listed_equity",
          sector_label: `${c.exchange} Equities`,
          provider: "SEC EDGAR Live Registry + CNBC Feed",
          trading_days_per_year: 252.0,
        });
      }
    }
  }

  return Array.from(bySym.values()).slice(0, 35);
}

async function discoverLive13fInstitutions(query: string) {
  const q = query.trim();
  const results: Array<{ cik: string; name: string; latest_filing_date: string; nameMatch: boolean }> = [];
  const seen = new Set<string>();

  if (q && /^\d{4,10}$/.test(q)) {
    const cik = padCik(q);
    const subResp = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
      headers: SEC_HEADERS,
      signal: AbortSignal.timeout(6000),
    });
    if (subResp.ok) {
      const sub = await subResp.json();
      const forms: string[] = sub?.filings?.recent?.form ?? [];
      const dates: string[] = sub?.filings?.recent?.filingDate ?? [];
      const idx = forms.findIndex((f) => f === "13F-HR" || f === "13F-HR/A");
      return [
        {
          cik,
          name: String(sub?.name ?? `CIK ${cik}`),
          latest_filing_date: idx >= 0 ? dates[idx] : "",
        },
      ];
    }
    return [];
  }

  const now = new Date();
  const start = new Date(now.getTime() - 400 * 86400_000).toISOString().slice(0, 10);
  const end = now.toISOString().slice(0, 10);
  const qLower = q.toLowerCase();

  if (q) {
    const secCompanies = await getLiveSecListedCompanies().catch(() => [] as SecTickerEntry[]);
    for (const c of secCompanies) {
      if (c.name.toLowerCase().includes(qLower) && !seen.has(c.cik)) {
        try {
          const subResp = await fetch(`https://data.sec.gov/submissions/CIK${c.cik}.json`, {
            headers: SEC_HEADERS,
            signal: AbortSignal.timeout(4500),
          });
          if (subResp.ok) {
            const sub = await subResp.json();
            const forms: string[] = sub?.filings?.recent?.form ?? [];
            const dates: string[] = sub?.filings?.recent?.filingDate ?? [];
            const idx = forms.findIndex((f) => f === "13F-HR" || f === "13F-HR/A");
            if (idx >= 0) {
              seen.add(c.cik);
              results.push({
                cik: c.cik,
                name: String(sub?.name ?? c.name),
                latest_filing_date: dates[idx],
                nameMatch: true,
              });
            }
          }
        } catch {
          // ignore
        }
        if (results.length >= 4) break;
      }
    }
  }

  const urls = q
    ? [
        `https://efts.sec.gov/LATEST/search-index?entityName=${encodeURIComponent(
          q
        )}&forms=13F-HR&dateRange=custom&startdt=${start}&enddt=${end}`,
        `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(
          q
        )}&forms=13F-HR&dateRange=custom&startdt=${start}&enddt=${end}`,
      ]
    : [
        `https://efts.sec.gov/LATEST/search-index?q=COM&forms=13F-HR&dateRange=custom&startdt=${start}&enddt=${end}`,
      ];

  const responses = await Promise.all(
    urls.map((u) =>
      fetch(u, { headers: SEC_HEADERS, signal: AbortSignal.timeout(7000) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    )
  );

  for (const data of responses) {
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
      const isNameMatch = q ? cleanName.toLowerCase().includes(qLower) : true;
      seen.add(cik);
      results.push({
        cik,
        name: cleanName,
        latest_filing_date: String(src?.file_date ?? ""),
        nameMatch: isNameMatch,
      });
      if (results.length >= 28) break;
    }
  }

  results.sort((a, b) => {
    if (a.nameMatch !== b.nameMatch) return a.nameMatch ? -1 : 1;
    return b.latest_filing_date.localeCompare(a.latest_filing_date);
  });

  return results.slice(0, 16).map(({ cik, name, latest_filing_date }) => ({
    cik,
    name,
    latest_filing_date,
  }));
}

async function resolveIssuerToLiveTicker(
  issuerName: string,
  secCompanies: SecTickerEntry[]
): Promise<string | null> {
  const norm = normalizeCompanyName(issuerName);
  if (!norm) return null;
  if (issuerTickerCache.has(norm)) return issuerTickerCache.get(norm)!;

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

function extractXmlTag(block: string, tagName: string): string {
  const re = new RegExp(`<(?:\\w+:)?${tagName}[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?${tagName}>`, "i");
  const m = block.match(re);
  return m ? m[1].trim() : "";
}

async function fetchLiveInstitution13F(rawCik: string): Promise<Record<string, unknown>> {
  const cik = padCik(rawCik);
  const cached = filing13fCache.get(cik);
  if (cached && Date.now() - cached.ts < 15 * 60_000) {
    return cached.data;
  }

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

  const recent = sub?.filings?.recent ?? {};
  const forms: string[] = recent.form ?? [];
  const accessions: string[] = recent.accessionNumber ?? [];
  const filingDates: string[] = recent.filingDate ?? [];
  const reportDates: string[] = recent.reportDate ?? [];

  const idx = forms.findIndex((f) => f === "13F-HR" || f === "13F-HR/A");
  if (idx < 0) {
    throw new Error(`${institutionName} (CIK ${cik}) has no recent Form 13F-HR filing.`);
  }

  const accessionNumber = accessions[idx];
  const filingDate = filingDates[idx] ?? "";
  const reportDate = reportDates[idx] ?? "";
  const numericCik = String(Number(cik));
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
  const items: Array<{ name: string; size?: string | number }> = dirJson?.directory?.item ?? [];
  const infoXmlItem = items.find((it) => {
    const n = String(it?.name ?? "");
    return n.toLowerCase().endsWith(".xml") && !n.toLowerCase().includes("primary_doc");
  });
  if (!infoXmlItem) {
    throw new Error(`No 13F informationTable XML found in accession ${accessionNumber}`);
  }

  const xmlUrl = `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/${infoXmlItem.name}`;
  const xmlResp = await fetch(xmlUrl, {
    headers: SEC_HEADERS,
    signal: AbortSignal.timeout(10000),
  });
  if (!xmlResp.ok) {
    throw new Error(`SEC 13F XML HTTP ${xmlResp.status}`);
  }
  const xmlText = await xmlResp.text();

  const agg = new Map<
    string,
    { cusip: string; issuer: string; titleOfClass: string; value: number; shares: number }
  >();
  const blockRe = /<(?:\w+:)?infoTable\b[^>]*>([\s\S]*?)<\/(?:\w+:)?infoTable>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(xmlText)) !== null) {
    const block = match[1];
    if (/<(?:\w+:)?putCall\b/i.test(block)) continue;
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
      agg.set(key, { cusip, issuer, titleOfClass, value: val, shares: shrs });
    }
  }

  const allPositions = Array.from(agg.values()).sort((a, b) => b.value - a.value);
  const grandTotalValue = allPositions.reduce((s, p) => s + p.value, 0) || 1;

  const secCompanies = await getLiveSecListedCompanies().catch(() => [] as SecTickerEntry[]);
  const topCandidates = allPositions.slice(0, 14);
  const resolved = await Promise.all(
    topCandidates.map(async (pos) => {
      const symbol = await resolveIssuerToLiveTicker(pos.issuer, secCompanies);
      return { ...pos, symbol };
    })
  );

  const mergedTop: Array<{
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
  const topHoldings = mergedTop.slice(0, 10);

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
    if (beta != null) betaWeighted += beta * w;

    return {
      symbol: h.symbol,
      name: liveName,
      cusip: h.cusip,
      reported_value_usd: Math.round(h.value),
      shares: Math.round(h.shares),
      weight_pct: Number(h.weight_pct.toFixed(2)),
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

  const empiricalProfile = {
    weighted_roe_pct: wSum > 0 ? Number((roeWeighted / wSum).toFixed(1)) : null,
    weighted_forward_pe: fpeWeight > 0 ? Number((fpeWeighted / fpeWeight).toFixed(1)) : null,
    weighted_gross_margin_pct: wSum > 0 ? Number((gmWeighted / wSum).toFixed(1)) : null,
    weighted_net_margin_pct: wSum > 0 ? Number((nmWeighted / wSum).toFixed(1)) : null,
    weighted_beta: wSum > 0 ? Number((betaWeighted / wSum).toFixed(2)) : null,
  };

  const result = {
    cik,
    institution_name: institutionName,
    sic_description: sicDesc,
    form_type: forms[idx],
    accession_number: accessionNumber,
    filing_date: filingDate,
    report_period: reportDate,
    sec_filing_url: `https://www.sec.gov/Archives/edgar/data/${numericCik}/${accNoDash}/`,
    total_reported_value_usd: Math.round(grandTotalValue),
    total_positions_count: allPositions.length,
    empirical_factor_profile: empiricalProfile,
    holdings: enrichedHoldings,
  };

  filing13fCache.set(cik, { ts: Date.now(), data: result });
  return result;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const url = new URL(req.url);
    const action = (url.searchParams.get("action") || "universe").toLowerCase();

    if (action === "universe") {
      const data = await buildLiveMarketUniverse();
      return new Response(JSON.stringify(data), { headers: CORS_HEADERS });
    }

    if (action === "search") {
      const q = url.searchParams.get("q") || "";
      const items = await liveSymbolSearch(q);
      return new Response(JSON.stringify({ query: q, results: items }), {
        headers: CORS_HEADERS,
      });
    }

    if (action === "discover_institutions") {
      const q = url.searchParams.get("q") || "";
      const items = await discoverLive13fInstitutions(q);
      return new Response(JSON.stringify({ query: q, institutions: items }), {
        headers: CORS_HEADERS,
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
      const data = await fetchLiveInstitution13F(cik);
      return new Response(JSON.stringify(data), { headers: CORS_HEADERS });
    }

    return new Response(JSON.stringify({ error: `Unknown action: ${action}` }), {
      status: 400,
      headers: CORS_HEADERS,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: CORS_HEADERS,
    });
  }
});
