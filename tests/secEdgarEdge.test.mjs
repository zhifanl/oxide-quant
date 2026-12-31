import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  INSTITUTION_13F_CATEGORIES,
  buildBroadEdgeUniverse,
  classifyEquityOrEtfSector,
  decodeXmlEntities,
  discoverEdge13fInstitutions,
  extractWebsiteDomain,
  extractXmlTag,
  fetchEdgeCompanyFilings,
  fetchEdgeInstitution13F,
  inferInstitutionCategoryLabel,
  normalizeCompanyName,
  padCik,
  parse13fXmlTable,
  searchEdgeLiveSymbols,
} from "../cloudflare/secEdgar.mjs";

const origFetch = globalThis.fetch;
const origDateNow = Date.now;

afterEach(() => {
  globalThis.fetch = origFetch;
  Date.now = origDateNow;
});

function makeSecCompaniesRows(count = 220) {
  const sectors = [
    "Semiconductor Systems Corp",
    "Cloud Software Technologies Inc",
    "Biotech Therapeutics Pharma Inc",
    "National Financial Bancorp",
    "Retail Consumer Foods Corp",
    "Aerospace Industrial Energy Corp",
    "Telecom Media Electric Utility Corp",
    "Realty Property Materials Corp",
    "Holdings Group Inc",
  ];
  const rows = [
    [320193, "Apple Inc.", "AAPL", "Nasdaq"],
    [1045810, "NVIDIA CORP", "NVDA", "Nasdaq"],
    [789019, "MICROSOFT CORP", "MSFT", "Nasdaq"],
    [1067983, "BERKSHIRE HATHAWAY INC", "BRK-B", "NYSE"],
    [1318605, "Tesla, Inc.", "TSLA", "Nasdaq"],
    [1652044, "Alphabet Inc.", "GOOGL", "Nasdaq"],
    [1018724, "AMAZON COM INC", "AMZN", "Nasdaq"],
    [1326801, "Meta Platforms, Inc.", "META", "Nasdaq"],
  ];
  for (let i = rows.length; i < count; i++) {
    const ex = i % 3 === 0 ? "Nasdaq" : i % 3 === 1 ? "NYSE" : "CBOE";
    rows.push([2_000_000 + i, `Alpha${i} ${sectors[i % sectors.length]}`, `EQ${i}`, ex]);
  }
  return rows;
}

function makeFixedWidthFormIdxLine(form, name, cik, date, filePath) {
  return (
    form.padEnd(12, " ") +
    name.padEnd(62, " ") +
    String(cik).padEnd(12, " ") +
    date.padEnd(12, " ") +
    filePath
  );
}

test("secEdgar classifiers cover all institution categories, equity/ETF/fund sectors, and XML parser edge cases", () => {
  assert.ok(INSTITUTION_13F_CATEGORIES.length >= 10);
  assert.equal(padCik("320193"), "0000320193");
  assert.equal(
    normalizeCompanyName("Intl Pete Finl Svcs Sys Mfg Pharm Corp Cl A"),
    "INTERNATIONAL PETROLEUM FINANCIAL SERVICES SYSTEMS MANUFACTURING PHARMACEUTICALS A"
  );

  // Every inferInstitutionCategoryLabel branch
  assert.equal(inferInstitutionCategoryLabel("Any Fund", "13F-HR/A"), "13F-HR/A Amendment");
  assert.equal(inferInstitutionCategoryLabel("State Teachers Retirement Board"), "Pension / Sovereign Board");
  assert.equal(inferInstitutionCategoryLabel("Harvard University Endowment"), "Endowment / Foundation");
  assert.equal(inferInstitutionCategoryLabel("Renaissance Quantitative Technologies"), "Quantitative / Systematic");
  assert.equal(inferInstitutionCategoryLabel("JPMorgan Bank & Insurance"), "Bank / Insurer");
  assert.equal(inferInstitutionCategoryLabel("Sequoia Venture Sciences"), "Venture / Sector Specialist");
  assert.equal(inferInstitutionCategoryLabel("Duquesne Family Office"), "Wealth / Family Office");
  assert.equal(inferInstitutionCategoryLabel("BlackRock Asset Management"), "Institutional Asset Manager");
  assert.equal(inferInstitutionCategoryLabel("Citadel Capital Partners"), "Hedge Fund / Alternative");
  assert.equal(inferInstitutionCategoryLabel("Berkshire Hathaway Inc"), "SEC 13F Institutional Manager");

  // Every classifyEquityOrEtfSector branch
  assert.equal(classifyEquityOrEtfSector("Vanguard 500", true, false, "MF").sector, "mutual_fund");
  assert.equal(classifyEquityOrEtfSector("iShares Treasury Bond ETF", false, true, "NYSE").sector, "fixed_income_commodity");
  assert.equal(classifyEquityOrEtfSector("SPDR S&P 500 ETF", false, true, "NYSE").sector, "passive_etf");
  assert.equal(classifyEquityOrEtfSector("Micron Semiconductor", false, false, "Nasdaq").sector, "technology_semis");
  assert.equal(classifyEquityOrEtfSector("Snowflake Cloud Software", false, false, "NYSE").sector, "information_technology");
  assert.equal(classifyEquityOrEtfSector("Eli Lilly Pharma", false, false, "NYSE").sector, "healthcare");
  assert.equal(classifyEquityOrEtfSector("JPMorgan Bank", false, false, "NYSE").sector, "financials");
  assert.equal(classifyEquityOrEtfSector("Costco Retail Stores", false, false, "Nasdaq").sector, "consumer");
  assert.equal(classifyEquityOrEtfSector("Lockheed Aerospace Defense", false, false, "NYSE").sector, "industrials_energy");
  assert.equal(classifyEquityOrEtfSector("NextEra Electric Utility", false, false, "NYSE").sector, "communication_utilities");
  assert.equal(classifyEquityOrEtfSector("Prologis Realty REIT", false, false, "NYSE").sector, "real_estate_materials");
  assert.equal(classifyEquityOrEtfSector("Acme Holdings", false, false, "Nasdaq").universe, "Nasdaq Listed");
  assert.equal(classifyEquityOrEtfSector("Acme Holdings", false, false, "NYSE").universe, "NYSE Listed");
  assert.equal(classifyEquityOrEtfSector("Acme Holdings", false, false, "").universe, "Listed Equities");

  // extractXmlTag edge cases: self-closing, missing close, closing-before-open, index 0
  assert.equal(extractXmlTag("tag><other>x</other>", "tag"), "");
  assert.equal(extractXmlTag("<putCall/>", "putCall"), "");
  assert.equal(extractXmlTag("<nameOfIssuer>Unclosed", "nameOfIssuer"), "");
  assert.equal(extractXmlTag("</ns:value><ns:value>500</ns:value>", "value"), "500");
  assert.equal(decodeXmlEntities("&lt;A &amp; &quot;B&quot; &#39;C&#39;&gt;"), `<A & "B" 'C'>`);
  assert.equal(extractWebsiteDomain("https://www.BlackRock.com/us/individual"), "blackrock.com");
  assert.equal(extractWebsiteDomain("http://berkshirehathaway.com"), "berkshirehathaway.com");
  assert.equal(extractWebsiteDomain("invalid"), "");
  assert.equal(extractWebsiteDomain(""), "");

  // parse13fXmlTable aggregates duplicate CUSIPs for both equities and options (CALL + PUT)
  const xml = `
    <ns1:informationTable>
      <ns1:infoTable>
        <ns1:nameOfIssuer>APPLE INC</ns1:nameOfIssuer>
        <ns1:cusip>037833100</ns1:cusip>
        <ns1:value>100</ns1:value>
        <ns1:shrsOrPrnAmt><ns1:sshPrnamt>50</ns1:sshPrnamt></ns1:shrsOrPrnAmt>
      </ns1:infoTable>
      <ns1:infoTable>
        <ns1:nameOfIssuer>APPLE INC</ns1:nameOfIssuer>
        <ns1:cusip>037833100</ns1:cusip>
        <ns1:value>200</ns1:value>
        <ns1:shrsOrPrnAmt><ns1:sshPrnamt>75</ns1:sshPrnamt></ns1:shrsOrPrnAmt>
      </ns1:infoTable>
      <ns1:infoTable>
        <ns1:nameOfIssuer>NVIDIA CORP</ns1:nameOfIssuer>
        <ns1:cusip>67066G104</ns1:cusip>
        <ns1:value>400</ns1:value>
        <ns1:shrsOrPrnAmt><ns1:sshPrnamt>10</ns1:sshPrnamt></ns1:shrsOrPrnAmt>
        <ns1:putCall>Call</ns1:putCall>
      </ns1:infoTable>
      <ns1:infoTable>
        <ns1:nameOfIssuer>NVIDIA CORP</ns1:nameOfIssuer>
        <ns1:cusip>67066G104</ns1:cusip>
        <ns1:value>100</ns1:value>
        <ns1:shrsOrPrnAmt><ns1:sshPrnamt>5</ns1:sshPrnamt></ns1:shrsOrPrnAmt>
        <ns1:putCall>Call</ns1:putCall>
      </ns1:infoTable>
      <ns1:infoTable>
        <ns1:nameOfIssuer>ZERO ROW</ns1:nameOfIssuer>
        <ns1:value>0</ns1:value>
      </ns1:infoTable>
    </ns1:informationTable>
  `;
  const parsed = parse13fXmlTable(xml, 1);
  assert.equal(parsed.positions.length, 1);
  assert.equal(parsed.positions[0].value, 300);
  assert.equal(parsed.positions[0].shares, 125);
  assert.equal(parsed.callCount, 2);
  assert.equal(parsed.options.length, 1);
  assert.equal(parsed.options[0].value, 500);
  assert.equal(parsed.options[0].shares, 15);
});

test("buildBroadEdgeUniverse and searchEdgeLiveSymbols build multi-asset universe across SEC, CNBC, Binance, Coinbase, and Supabase fallbacks", async () => {
  const secRows = makeSecCompaniesRows(1050);
  let kvPutCalled = false;
  const kv = {
    async get() {
      return null;
    },
    async put(key, val) {
      if (key === "sec_tickers_compact:v2" && JSON.parse(val).length > 1000) kvPutCalled = true;
    },
  };

  let cryptoMode = "binance";
  globalThis.fetch = async (url) => {
    if (url.includes("company_tickers_exchange.json")) {
      return new Response(JSON.stringify({ data: secRows }), { status: 200 });
    }
    if (new URL(url).hostname === "data-api.binance.vision" && new URL(url).pathname === "/api/v3/ticker/24hr") {
      if (cryptoMode !== "binance") return new Response("[]", { status: 200 });
      return new Response(
        JSON.stringify([
          { symbol: "BTCUSDT", lastPrice: "95000", quoteVolume: "500000000" },
          { symbol: "ETHUSDT", lastPrice: "3200", quoteVolume: "250000000" },
          { symbol: "SOLUSDT", lastPrice: "180", quoteVolume: "120000000" },
          { symbol: "AVAXUSDT", lastPrice: "35", quoteVolume: "60000000" },
          { symbol: "LINKUSDT", lastPrice: "20", quoteVolume: "50000000" },
          { symbol: "ADAUSDT", lastPrice: "0.75", quoteVolume: "45000000" },
          { symbol: "USDCUSDT", lastPrice: "1.0001", quoteVolume: "900000000" }, // stablecoin excluded
          { symbol: "TINYUSDT", lastPrice: "0.10", quoteVolume: "100000" }, // low volume excluded
        ]),
        { status: 200 }
      );
    }
    if (new URL(url).hostname === "api.coinbase.com" && new URL(url).pathname === "/api/v3/brokerage/market/products") {
      if (cryptoMode !== "coinbase") return new Response(JSON.stringify({ products: [] }), { status: 200 });
      return new Response(
        JSON.stringify({
          products: [
            { product_id: "BTC-USD", base_currency_id: "BTC", base_name: "Bitcoin", quote_currency_id: "USD", price: "95000", approximate_quote_24h_volume: "300000000" },
            { product_id: "ETH-USD", base_currency_id: "ETH", base_name: "Ethereum", quote_currency_id: "USD", price: "3200", approximate_quote_24h_volume: "180000000" },
            { product_id: "SOL-USD", base_currency_id: "SOL", base_name: "Solana", quote_currency_id: "USD", price: "180", approximate_quote_24h_volume: "90000000" },
            { product_id: "XRP-USD", base_currency_id: "XRP", base_name: "XRP", quote_currency_id: "USD", price: "2.2", approximate_quote_24h_volume: "80000000" },
            { product_id: "DOGE-USD", base_currency_id: "DOGE", base_name: "Dogecoin", quote_currency_id: "USD", price: "0.25", approximate_quote_24h_volume: "70000000" },
            { product_id: "LINK-USD", base_currency_id: "LINK", base_name: "Chainlink", quote_currency_id: "USD", price: "20", approximate_quote_24h_volume: "50000000" },
            { product_id: "USDT-USD", base_currency_id: "USDT", quote_currency_id: "USD", price: "1.0", approximate_quote_24h_volume: "500000000" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("live-intel?action=universe")) {
      return new Response(
        JSON.stringify({
          instruments: [
            { symbol: "BTC-USD", name: "Bitcoin / USD", sector: "crypto_spot", universe: "Crypto Spot" },
          ],
        }),
        { status: 200 }
      );
    }
    if (new URL(url).hostname === "symlookup.cnbc.com") {
      return new Response(
        JSON.stringify([
          { header: true },
          { symbolName: "SPY", companyName: "SPDR S&P 500 ETF Trust", issueType: "ETF", countryCode: "US", exchangeName: "NYSE" },
          { symbolName: "TLT", companyName: "iShares 20+ Year Treasury Bond ETF", issueType: "ETF", countryCode: "US", exchangeName: "Nasdaq" },
          { symbolName: "PRGFX", companyName: "T. Rowe Price Growth Stock Fund", issueType: "FUND", countryCode: "US", exchangeName: "MF" },
          { symbolName: "IDXFX", companyName: "Index Total Market Fund", issueType: "FUND", countryCode: "US", exchangeName: "MF" },
          { symbolName: "FOREIGN", companyName: "Non US ETF", issueType: "ETF", countryCode: "GB" },
        ]),
        { status: 200 }
      );
    }
    if (new URL(url).hostname === "quote.cnbc.com" && new URL(url).pathname.startsWith("/quote-html-webservice/restQuote")) {
      return new Response(
        JSON.stringify({
          FormattedQuoteResult: {
            FormattedQuote: [
              { symbol: "SPY", last: "590.00", volume: "50000000", mktcapView: "600B" },
              { symbol: "TLT", last: "91.50", volume: "20000000", mktcapView: "50B" },
              { symbol: "PRGFX", last: "105.00", volume: "0", mktcapView: "500M" },
              { symbol: "IDXFX", last: "42.00", volume: "0", mktcapView: "1.2T" },
            ],
          },
        }),
        { status: 200 }
      );
    }
    return new Response("err", { status: 404 });
  };

  // Path 1: Binance primary + KV persistence of SEC companies (>1000)
  const uni1 = await buildBroadEdgeUniverse({ OXIDE_INTEL_KV: kv });
  assert.equal(kvPutCalled, true);
  assert.equal(uni1.total_sec_equities_indexed, 1050);
  assert.ok(uni1.default_watchlist.includes("BTC-USD"));
  assert.ok(uni1.default_watchlist.includes("SPY"));
  assert.ok(uni1.default_watchlist.includes("TLT"));
  assert.ok(uni1.screener_cohorts.deep_sec_500.length === 500);
  assert.equal(
    uni1.instruments.some((i) => i.symbol === "USDC-USD"),
    false,
    "stablecoins must be filtered out"
  );

  // Path 2: Coinbase fallback when Binance returns empty
  cryptoMode = "coinbase";
  const uni2 = await buildBroadEdgeUniverse({});
  assert.ok(uni2.instruments.some((i) => i.symbol === "BTC-USD" && i.provider.includes("Coinbase")));

  // Path 3: Supabase cross-cloud fallback when both Binance & Coinbase return empty
  cryptoMode = "supabase";
  const uni3 = await buildBroadEdgeUniverse({});
  assert.ok(uni3.instruments.some((i) => i.symbol === "BTC-USD"));

  // searchEdgeLiveSymbols: empty query and non-empty query combining CNBC + SEC registry
  assert.deepEqual(await searchEdgeLiveSymbols({}, ""), { results: [] });
  const searchRes = await searchEdgeLiveSymbols({}, "NVDA");
  assert.ok(searchRes.results.some((r) => r.symbol === "NVDA"));
  assert.ok(searchRes.results.some((r) => r.symbol === "SPY"));
  assert.equal(searchRes.results.some((r) => r.symbol === "FOREIGN"), false);
});

test("discoverEdge13fInstitutions covers superstar form.idx, numeric CIK lookup, name search + EFTS, and facet categories", async () => {
  // 1. Superstar funds via fixed-width SEC form.idx (with duplicate newer filing override & 13F-HR/A skip)
  const formIdxText = [
    "Description: Master Index of EDGAR Dissemination Feed",
    "--------------------------------------------------------------------",
    makeFixedWidthFormIdxLine("10-K", "APPLE INC", "320193", "2026-01-15", "edgar/data/320193/a.txt"),
    makeFixedWidthFormIdxLine("13F-HR", "BERKSHIRE HATHAWAY INC", "1067983", "2025-11-14", "edgar/data/1067983/1.txt"),
    makeFixedWidthFormIdxLine("13F-HR", "BERKSHIRE HATHAWAY INC", "1067983", "2026-02-14", "edgar/data/1067983/2.txt"),
    makeFixedWidthFormIdxLine("13F-HR/A", "BERKSHIRE HATHAWAY INC", "1067983", "2026-02-18", "edgar/data/1067983/3.txt"),
    makeFixedWidthFormIdxLine("13F-HR", "DUQUESNE FAMILY OFFICE LLC", "1536411", "2026-02-14", "edgar/data/1536411/1.txt"),
    makeFixedWidthFormIdxLine("13F-HR", "PERSHING SQUARE CAPITAL MANAGEMENT, L.P.", "1336528", "2026-02-14", "edgar/data/1336528/1.txt"),
    makeFixedWidthFormIdxLine("13F-NT", "OTHER TRUST", "999999", "2026-02-14", "edgar/data/999999/1.txt"),
  ].join("\n");

  globalThis.fetch = async (url) => {
    if (url.includes("/full-index/")) {
      return new Response(formIdxText, { status: 200 });
    }
    return new Response("err", { status: 404 });
  };
  const stars = await discoverEdge13fInstitutions({}, new URLSearchParams({ category: "superstar_funds" }));
  assert.equal(stars.category, "superstar_funds");
  assert.equal(stars.institutions.length, 3);
  assert.equal(stars.institutions[0].cik, "0001067983");
  assert.equal(stars.institutions[0].latest_filing_date, "2026-02-14");

  // 2. Numeric CIK lookup (found & 404 empty)
  globalThis.fetch = async (url) => {
    if (url.includes("CIK0001067983.json")) {
      return new Response(
        JSON.stringify({
          name: "BERKSHIRE HATHAWAY INC",
          addresses: { business: { city: "Omaha", stateOrCountry: "NE" } },
          filings: { recent: { form: ["10-K", "13F-HR"], filingDate: ["2026-02-20", "2026-02-14"] } },
        }),
        { status: 200 }
      );
    }
    return new Response("not found", { status: 404 });
  };
  const byCik = await discoverEdge13fInstitutions({}, new URLSearchParams({ q: "1067983" }));
  assert.equal(byCik.institutions.length, 1);
  assert.equal(byCik.institutions[0].location, "Omaha, NE");

  const missingCik = await discoverEdge13fInstitutions({}, new URLSearchParams({ q: "9999999" }));
  assert.deepEqual(missingCik.institutions, []);

  // 3. Text search combines SEC public companies check + EFTS search-index
  globalThis.fetch = async (url) => {
    if (url.includes("CIK0001067983.json")) {
      return new Response(
        JSON.stringify({
          name: "BERKSHIRE HATHAWAY INC",
          addresses: { business: { city: "Omaha", stateOrCountry: "NE" } },
          filings: { recent: { form: ["13F-HR"], filingDate: ["2026-02-14"] } },
        }),
        { status: 200 }
      );
    }
    if (new URL(url).hostname === "efts.sec.gov" && new URL(url).pathname === "/LATEST/search-index") {
      return new Response(
        JSON.stringify({
          hits: {
            total: { value: 120 },
            hits: [
              {
                _source: {
                  ciks: ["1536411"],
                  display_names: ["DUQUESNE FAMILY OFFICE LLC (CIK 0001536411)"],
                  form: "13F-HR",
                  file_date: "2026-02-14",
                  biz_locations: ["New York, NY"],
                },
              },
              {
                _source: {
                  ciks: ["1067983"], // already seen via public check
                  display_names: ["BERKSHIRE HATHAWAY INC (CIK 0001067983)"],
                  form: "13F-HR",
                  file_date: "2026-02-14",
                },
              },
            ],
          },
        }),
        { status: 200 }
      );
    }
    return new Response("err", { status: 404 });
  };
  const searched = await discoverEdge13fInstitutions({}, new URLSearchParams({ q: "Berkshire", category: "all_recent" }));
  assert.equal(searched.institutions.length, 2);
  assert.equal(searched.institutions[0].cik, "0001067983", "nameMatch sorts first");
  assert.equal(searched.has_more, true);

  // 4. Faceted category (hedge_funds)
  const hedged = await discoverEdge13fInstitutions({}, new URLSearchParams({ category: "hedge_funds", page: "0" }));
  assert.equal(hedged.category, "hedge_funds");
  assert.ok(hedged.institutions.length >= 1);
});

test("fetchEdgeInstitution13F computes QoQ diffs, skips same-quarter amendments, merges symbols, enforces lookup budget, and enriches live factors", async () => {
  const latestXml = `
    <informationTable>
      <infoTable>
        <nameOfIssuer>APPLE INC</nameOfIssuer>
        <titleOfClass>COM</titleOfClass>
        <cusip>037833100</cusip>
        <value>600000000</value>
        <shrsOrPrnAmt><sshPrnamt>3000000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>MICROSOFT CORPORATION</nameOfIssuer>
        <titleOfClass>COM</titleOfClass>
        <cusip>594918104</cusip>
        <value>300000000</value>
        <shrsOrPrnAmt><sshPrnamt>700000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>NVIDIA CORP</nameOfIssuer>
        <titleOfClass>COM</titleOfClass>
        <cusip>67066G104</cusip>
        <value>200000000</value>
        <shrsOrPrnAmt><sshPrnamt>1500000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>TESLA INC</nameOfIssuer>
        <titleOfClass>COM</titleOfClass>
        <cusip>88160R101</cusip>
        <value>150000000</value>
        <shrsOrPrnAmt><sshPrnamt>600000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>MYSTERY UNKNOWN CO</nameOfIssuer>
        <titleOfClass>COM</titleOfClass>
        <cusip>999999001</cusip>
        <value>50000000</value>
        <shrsOrPrnAmt><sshPrnamt>500000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>APPLE INC</nameOfIssuer>
        <titleOfClass>OPT</titleOfClass>
        <cusip>037833100</cusip>
        <value>25000000</value>
        <shrsOrPrnAmt><sshPrnamt>100000</sshPrnamt></shrsOrPrnAmt>
        <putCall>Put</putCall>
      </infoTable>
    </informationTable>
  `;

  const priorXml = `
    <informationTable>
      <infoTable>
        <nameOfIssuer>APPLE INC</nameOfIssuer>
        <cusip>037833100</cusip>
        <value>400000000</value>
        <shrsOrPrnAmt><sshPrnamt>2000000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>MICROSOFT CORPORATION</nameOfIssuer>
        <cusip>594918104</cusip>
        <value>400000000</value>
        <shrsOrPrnAmt><sshPrnamt>1000000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>TESLA INC</nameOfIssuer>
        <cusip>88160R101</cusip>
        <value>148000000</value>
        <shrsOrPrnAmt><sshPrnamt>595000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>AMAZON COM INC</nameOfIssuer>
        <cusip>023135106</cusip>
        <value>100000000</value>
        <shrsOrPrnAmt><sshPrnamt>500000</sshPrnamt></shrsOrPrnAmt>
      </infoTable>
    </informationTable>
  `;

  globalThis.fetch = async (url) => {
    if (url.includes("CIK0001067983.json")) {
      return new Response(
        JSON.stringify({
          name: "BERKSHIRE HATHAWAY INC",
          sicDescription: "Fire, Marine & Casualty Insurance",
          addresses: { business: { city: "Omaha", stateOrCountry: "NE" } },
          filings: {
            recent: {
              form: ["10-K", "13F-HR", "13F-HR/A", "13F-HR"],
              accessionNumber: ["000-0", "0001-26-0001", "0001-26-0002", "0001-25-0004"],
              filingDate: ["2026-02-20", "2026-02-14", "2026-02-10", "2025-11-14"],
              reportDate: ["2025-12-31", "2025-12-31", "2025-12-31", "2025-09-30"],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes("/0001260001/index.json") || url.includes("/0001250004/index.json")) {
      return new Response(
        JSON.stringify({
          directory: {
            item: [{ name: "primary_doc.xml" }, { name: "infotable.xml" }],
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes("/0001260001/infotable.xml")) {
      return new Response(latestXml, { status: 200 });
    }
    if (url.includes("/0001250004/infotable.xml")) {
      return new Response(priorXml, { status: 200 });
    }
    if (new URL(url).hostname === "symlookup.cnbc.com") {
      return new Response(
        JSON.stringify([
          { header: true },
          { symbolName: "MYST", companyName: "Mystery Unknown Co", issueType: "STOCK", countryCode: "US" },
        ]),
        { status: 200 }
      );
    }
    if (new URL(url).hostname === "quote.cnbc.com" && new URL(url).pathname.startsWith("/quote-html-webservice/restQuote")) {
      return new Response(
        JSON.stringify({
          FormattedQuoteResult: {
            FormattedQuote: [
              { symbol: "AAPL", name: "Apple Inc.", last: "220", change_pct: "1.1", fpe: "28", ROETTM: "140", GROSMGNTTM: "46", NETPROFTTM: "25", beta: "1.2", dividendyield: "0.5" },
              { symbol: "MSFT", name: "Microsoft Corp", last: "430", change_pct: "0.4", fpe: "30", ROETTM: "38", GROSMGNTTM: "69", NETPROFTTM: "35", beta: "0.9" },
              { symbol: "NVDA", name: "NVIDIA Corp", last: "135", change_pct: "2.3", fpe: "32", ROETTM: "90", GROSMGNTTM: "75", NETPROFTTM: "55", beta: "1.7" },
            ],
          },
        }),
        { status: 200 }
      );
    }
    return new Response("not found", { status: 404 });
  };

  const report = await fetchEdgeInstitution13F({}, "1067983", 25);
  assert.equal(report.cik, "0001067983");
  assert.equal(report.report_period, "2025-12-31");
  assert.equal(report.prior_report_period, "2025-09-30", "same-quarter 13F-HR/A must be skipped");
  assert.equal(report.new_buys_count, 2); // NVDA + MYST
  assert.equal(report.exited_positions_count, 1); // AMZN
  assert.equal(report.put_option_positions_count, 1);
  assert.equal(report.options_overlay.length, 1);
  assert.equal(report.exited_positions[0].symbol, "AMZN");
  assert.equal(report.exited_positions[0].qoq_action, "SOLD_OUT");

  const bySym = new Map(report.holdings.map((h) => [h.symbol, h]));
  assert.equal(bySym.get("AAPL").qoq_action, "ADDED");
  assert.equal(bySym.get("MSFT").qoq_action, "TRIMMED");
  assert.equal(bySym.get("NVDA").qoq_action, "NEW_BUY");
  assert.equal(bySym.get("TSLA").qoq_action, "HELD");
  assert.equal(bySym.get("MYST").qoq_action, "NEW_BUY");
  assert.ok(report.empirical_factor_profile.weighted_roe_pct > 50);
  assert.ok(report.concentration_metrics.hhi_index > 2000);

  // Error cases: submissions HTTP 404 and no 13F-HR filings
  globalThis.fetch = async () => new Response("nope", { status: 404 });
  await assert.rejects(() => fetchEdgeInstitution13F({}, "999999"), /HTTP 404/);

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ name: "No 13F Co", filings: { recent: { form: ["10-K"] } } }), {
      status: 200,
    });
  await assert.rejects(() => fetchEdgeInstitution13F({}, "888888"), /no recent Form 13F-HR/);
});

test("fetchEdgeCompanyFilings resolves tickers & CIKs, decodes 8-K alert items, caps Form 4 rows, and guards invalid symbols", async () => {
  assert.deepEqual(await fetchEdgeCompanyFilings({}, ""), { symbol: "", cik: null, filings: [] });
  assert.deepEqual(await fetchEdgeCompanyFilings({}, "STRESS-1"), { symbol: "STRESS-1", cik: null, filings: [] });
  assert.deepEqual(await fetchEdgeCompanyFilings({}, "BTC-USD"), { symbol: "BTC-USD", cik: null, filings: [] });
  assert.deepEqual(await fetchEdgeCompanyFilings({}, "ZZZZZZ"), { symbol: "ZZZZZZ", cik: null, filings: [] });

  globalThis.fetch = async (url) => {
    if (url.includes("CIK0001067983.json") || url.includes("CIK0000320193.json")) {
      return new Response(
        JSON.stringify({
          name: "APPLE INC",
          sicDescription: "Electronic Computers",
          fiscalYearEnd: "0928",
          filings: {
            recent: {
              form: ["10-K", "10-Q", "8-K", "8-K", "8-K", "6-K", "4", "4", "4", "4", "4", "SC 13G", "DEF 14A", "S-3", "NOISE"],
              accessionNumber: Array.from({ length: 15 }, (_, i) => `0000320193-26-0000${String(i).padStart(2, "0")}`),
              filingDate: Array.from({ length: 15 }, (_, i) => `2026-02-${String(28 - i).padStart(2, "0")}`),
              reportDate: Array.from({ length: 15 }, () => "2025-12-31"),
              primaryDocument: ["a10k.htm", "a10q.htm", "a8k1.htm", "a8k2.htm", "", "a6k.htm", "f4.xml", "f4.xml", "f4.xml", "f4.xml", "f4.xml", "sc13g.htm", "def14a.htm", "s3.htm", "skip.htm"],
              primaryDocDescription: ["Annual", "Quarterly", "", "", "", "", "", "", "", "", "", "", "", "Shelf Registration", ""],
              items: ["", "", ["4.02", "9.01"], "2.02, 7.01", ["9.99"], "", "", "", "", "", "", "", "", "", ""],
            },
          },
        }),
        { status: 200 }
      );
    }
    return new Response("err", { status: 500 });
  };

  // Lookup by dotted ticker BRK.B -> matches SEC BRK-B
  const byTicker = await fetchEdgeCompanyFilings({}, "BRK.B");
  assert.equal(byTicker.cik, "0001067983");
  assert.equal(byTicker.filings.filter((f) => f.form === "4").length, 4, "Form 4 must be capped at 4");
  const alert8k = byTicker.filings.find((f) => f.form === "8-K" && f.is_material_alert);
  assert.ok(alert8k, "8-K Item 4.02 must set is_material_alert=true");
  assert.equal(alert8k.decoded_items.includes("9.01 Financial Statements & Exhibits"), false);
  const noPrimDoc = byTicker.filings.find((f) => f.decoded_items.includes("Item 9.99"));
  assert.ok(noPrimDoc.url.endsWith("-index.htm"));
  assert.ok(byTicker.filings.some((f) => f.category === "Annual Report"));
  assert.ok(byTicker.filings.some((f) => f.category === "Quarterly Report"));
  assert.ok(byTicker.filings.some((f) => f.category === "Current Material Event"));
  assert.ok(byTicker.filings.some((f) => f.category === "5%+ Beneficial Ownership"));
  assert.ok(byTicker.filings.some((f) => f.category === "Proxy Statement"));
  assert.ok(byTicker.filings.some((f) => f.category === "Shelf Registration"));

  // Lookup by numeric CIK resolves symbol AAPL
  const byCik = await fetchEdgeCompanyFilings({}, "320193");
  assert.equal(byCik.symbol, "AAPL");
  assert.equal(byCik.company_name, "APPLE INC");

  // Submissions HTTP error degrades cleanly
  globalThis.fetch = async () => new Response("err", { status: 502 });
  const errRes = await fetchEdgeCompanyFilings({}, "320193");
  assert.deepEqual(errRes, { symbol: "AAPL", cik: "0000320193", filings: [] });
});
