import assert from "node:assert/strict";
import test from "node:test";
import {
  BROKER_EXPORT_GUIDES,
  EMOTION_TAGS,
  cleanNum,
  findHeaderRow,
  mapActionToSide,
  parseBrokerageCsv,
  parseCsvMatrix,
} from "../web/src/services/brokerImporter.js";

test("BROKER_EXPORT_GUIDES and EMOTION_TAGS expose complete broker metadata", () => {
  assert.equal(BROKER_EXPORT_GUIDES.length, 11);
  assert.ok(BROKER_EXPORT_GUIDES.every((g) => g.exportUrl?.startsWith("https://")));
  assert.ok(BROKER_EXPORT_GUIDES.some((g) => g.id === "TD Direct Investing"));
  // Every guide ships bilingual steps with matching length (EN/zh parity)
  for (const g of BROKER_EXPORT_GUIDES) {
    assert.ok(Array.isArray(g.stepsZh), `${g.id} missing stepsZh`);
    assert.equal(g.stepsZh.length, g.steps.length, `${g.id} EN/zh step count mismatch`);
  }
  // Canadian bank brokerages default to pooled ACB
  for (const id of ["TD Direct Investing", "RBC Direct Investing", "BMO InvestorLine"]) {
    assert.equal(BROKER_EXPORT_GUIDES.find((g) => g.id === id)?.lotDefault, "acb");
  }
  assert.ok(BROKER_EXPORT_GUIDES.some((g) => g.id === "Wealthsimple" && g.lotDefault === "acb"));
  assert.ok(BROKER_EXPORT_GUIDES.some((g) => g.id === "Interactive Brokers" && g.lotDefault === "fifo"));
  assert.ok(EMOTION_TAGS.includes("Calm / Planned"));
  assert.ok(EMOTION_TAGS.includes("Revenge / Tilt"));
});

test("parseCsvMatrix handles UTF-8 BOM, CRLF, quoted commas, escaped quotes, and blank rows", () => {
  const raw = '\uFEFFDate,Symbol,Notes\r\n2026-01-01,AAPL,"Bought ""core"", lot 1"\r\n\r\n2026-01-02,MSFT,Plain';
  const rows = parseCsvMatrix(raw);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], ["Date", "Symbol", "Notes"]);
  assert.deepEqual(rows[1], ["2026-01-01", "AAPL", 'Bought "core", lot 1']);
  assert.deepEqual(rows[2], ["2026-01-02", "MSFT", "Plain"]);
});

test("cleanNum strips full currency codes without mangling arbitrary letters", () => {
  assert.equal(cleanNum("$1,234.56"), 1234.56);
  assert.equal(cleanNum("CAD 42.50"), 42.5);
  assert.equal(cleanNum("EUR 99.10"), 99.1);
  assert.equal(cleanNum("GBP (15.25)"), -15.25);
  assert.ok(Number.isNaN(cleanNum(null)));
  assert.ok(Number.isNaN(cleanNum("")));
  assert.ok(Number.isNaN(cleanNum("--")));
  assert.ok(Number.isNaN(cleanNum("N/A")));
  assert.ok(Number.isNaN(cleanNum("USD")));
  assert.ok(Number.isNaN(cleanNum("not-a-number")));
});

test("mapActionToSide prioritizes explicit Action column over Description company names", () => {
  assert.equal(mapActionToSide("Dividend", "BEST BUY CO INC CASH DIVIDEND"), "dividend");
  assert.equal(mapActionToSide("Cash Dividend", "BEST BUY CO INC"), "dividend");
  assert.equal(mapActionToSide("DRIP", "VANGUARD S&P 500 REINVEST"), "drip");
  assert.equal(mapActionToSide("BTO", "NVDA Call"), "buy");
  assert.equal(mapActionToSide("STC", "NVDA Call"), "sell");
  assert.equal(mapActionToSide("SLD", "AAPL"), "sell");
  assert.equal(mapActionToSide("", "AAPL - Apple Inc.: Bought 5 shares @ $220.00"), "buy");
  assert.equal(mapActionToSide("", ""), "");
});

test("parseBrokerageCsv detects and parses Charles Schwab with Fees & Comm and AM/PM dates", async () => {
  const csv = [
    '"Transactions for account Individual"',
    '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"',
    '"01/15/2026 12:30:15 AM","Buy","$NVDA","NVIDIA CORP","10","$140.50","$0.65","-$1,405.65"',
    '"02/10/2026 2:15 PM","Cash Dividend","BBY","BEST BUY CO INC","","","$0.00","$28.20"',
    '"02/18/2026","Sell","NVDA","NVIDIA CORP","10","$152.00","$0.65","$1,519.35"',
  ].join("\n");

  const parsed = await parseBrokerageCsv(csv);
  assert.equal(parsed.detectedBroker, "Charles Schwab");
  assert.equal(parsed.totalParsedRows, 3);
  assert.equal(parsed.fills.length, 3);
  assert.equal(parsed.fills[0].side, "buy");
  assert.equal(parsed.fills[0].symbol, "NVDA");
  assert.equal(parsed.fills[0].executed_at, "2026-01-15T00:30:15Z");
  assert.equal(parsed.fills[0].fee, 0.65);
  assert.equal(parsed.fills[1].side, "dividend");
  assert.equal(parsed.fills[1].executed_at, "2026-02-10T14:15:00Z");
  assert.equal(parsed.fills[1].symbol, "BBY");
  assert.equal(parsed.fills[1].price, 28.2);
  assert.equal(parsed.fills[2].side, "sell");
  assert.equal(parsed.fills[2].price, 152);
});

test("parseBrokerageCsv detects modern Coinbase CSV without Price Currency collision", async () => {
  const csv = [
    "Transactions",
    "User,Test User",
    "Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes",
    "2026-01-20 14:22:00 UTC,Buy,BTC,0.05,USD,$95000.00,$4750.00,$4775.00,$25.00,Bought 0.05 BTC",
    "2026-02-05 18:00:00 UTC,Sell,BTC,0.05,USD,$102000.00,$5100.00,$5075.00,$25.00,Sold 0.05 BTC",
  ].join("\n");

  const parsed = await parseBrokerageCsv(csv);
  assert.equal(parsed.detectedBroker, "Coinbase");
  assert.equal(parsed.totalParsedRows, 2);
  assert.equal(parsed.fills.length, 2);
  assert.equal(parsed.fills[0].symbol, "BTC-USD");
  assert.equal(parsed.fills[0].price, 95000);
  assert.equal(parsed.fills[0].currency, "USD");
  assert.equal(parsed.fills[0].fee, 25);
  assert.equal(parsed.fills[1].side, "sell");
  assert.equal(parsed.fills[1].price, 102000);
});

test("parseBrokerageCsv parses Wealthsimple, Questrade, Fidelity, Robinhood, Webull, and IBKR Flex CSVs", async () => {
  // Wealthsimple with UTF-8 BOM, Canadian suffixes, and description-packed fills
  const wsCsv = [
    "\uFEFFtransaction_date,transaction,account,description,amount,balance,currency",
    '2026-01-10,BUY,TFSA,"VFV.TO - Vanguard S&P 500: Bought 12 shares @ $135.50",-1626.00,10000.00,CAD',
    '2026-01-28,DIV,TFSA,"XEQT.TO - iShares Core Equity ETF Distribution",42.15,10042.15,CAD',
    '2026-02-01,BUY,TFSA,"SHOP-CA - Shopify: Bought 4 shares",-400.00,9642.15,CAD',
  ].join("\n");
  const wsParsed = await parseBrokerageCsv(wsCsv);
  assert.equal(wsParsed.detectedBroker, "Wealthsimple");
  assert.equal(wsParsed.fills.length, 3);
  assert.equal(wsParsed.fills[0].symbol, "VFV.TO");
  assert.equal(wsParsed.fills[2].symbol, "SHOP.TO");
  assert.equal(wsParsed.fills[2].price, 100);

  // Questrade with TSX exchange hint and .TSX normalization
  const qtCsv = [
    "Transaction Date,Settlement Date,Action,Symbol,Description,Quantity,Price,Gross Amount,Commission,Net Amount,Currency,Account #,Exchange",
    '"Jan 15, 2026","Jan 17, 2026",Buy,RY,Royal Bank of Canada,10,165.00,-1650.00,-4.95,-1654.95,CAD,TFSA-01,TSX',
    "2026-02-01,2026-02-03,Sell,TD.TSX,TD Bank,-5,82.00,410.00,-4.95,405.05,CAD,TFSA-01,TSX",
  ].join("\n");
  const qtParsed = await parseBrokerageCsv(qtCsv);
  assert.equal(qtParsed.detectedBroker, "Questrade");
  assert.equal(qtParsed.fills.length, 2);
  assert.equal(qtParsed.fills[0].symbol, "RY.TO");
  assert.equal(qtParsed.fills[1].symbol, "TD.TO");
  assert.equal(qtParsed.fills[1].side, "sell");

  // Webull skips Cancelled/Rejected/Expired orders and keeps Filled orders
  const wbCsv = [
    "Name,Symbol,Side,Status,Filled,Total Qty,Price,Avg Price,Time-in-Force,Placed Time,Filled Time",
    "NVIDIA,NASDAQ:NVDA,Buy,Filled,8,8,130.00,129.50,DAY,2026-01-05 10:00:00,2026-01-05 10:01:00",
    "NVIDIA,NVDA,Buy,Cancelled,0,8,125.00,0,DAY,2026-01-06 10:00:00,2026-01-06 10:01:00",
    "AMD,AMD,Sell,Rejected,0,5,140.00,0,DAY,2026-01-07 10:00:00,2026-01-07 10:01:00",
  ].join("\n");
  const wbParsed = await parseBrokerageCsv(wbCsv);
  assert.equal(wbParsed.detectedBroker, "Webull");
  assert.equal(wbParsed.fills.length, 1);
  assert.equal(wbParsed.skippedRows, 2);
  assert.equal(wbParsed.fills[0].symbol, "NVDA");
  assert.equal(wbParsed.fills[0].price, 129.5);

  // Fidelity with dividend calculated from qty*price and zero dividend skipped
  const fidCsv = [
    "Run Date,Account,Action,Symbol,Security Description,Quantity,Price ($),Commission ($),Amount ($)",
    "01/20/2026,IRA,YOU BOUGHT,MSFT,MICROSOFT CORP,4,420.00,0,-1680.00",
    "02/01/2026,IRA,DIVIDEND,MSFT,MICROSOFT CORP,4,0.75,0,",
    "02/02/2026,IRA,DIVIDEND,MSFT,MICROSOFT CORP,0,0,0,0",
  ].join("\n");
  const fidParsed = await parseBrokerageCsv(fidCsv);
  assert.equal(fidParsed.detectedBroker, "Fidelity");
  assert.equal(fidParsed.fills.length, 2);
  assert.equal(fidParsed.fills[1].side, "dividend");
  assert.equal(fidParsed.fills[1].price, 3);
  assert.equal(fidParsed.skippedRows, 1);

  // Robinhood
  const rhCsv = [
    "Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount",
    "03/01/2026,03/01/2026,03/03/2026,TSLA,Tesla Inc,Buy,3,$260.00,-$780.00",
    "03/05/2026,03/05/2026,03/07/2026,TSLA,Tesla Inc,Sell,3,$275.00,$825.00",
  ].join("\n");
  const rhParsed = await parseBrokerageCsv(rhCsv);
  assert.equal(rhParsed.detectedBroker, "Robinhood");
  assert.equal(rhParsed.fills.length, 2);

  // IBKR Flex Query (single-table with IBCommission & TradePrice)
  const flexCsv = [
    "DateTime,Symbol,Quantity,TradePrice,IBCommission,CurrencyPrimary",
    "2026-01-11 09:35:00,NYSE:JPM,10,250.00,-1.05,USD",
    "2026-01-22 15:40:00,JPM,-10,260.00,-1.05,USD",
  ].join("\n");
  const flexParsed = await parseBrokerageCsv(flexCsv);
  assert.equal(flexParsed.detectedBroker, "Interactive Brokers");
  assert.equal(flexParsed.fills.length, 2);
  assert.equal(flexParsed.fills[0].side, "buy");
  assert.equal(flexParsed.fills[1].side, "sell");
});

test("parseBrokerageCsv parses IBKR multi-section Activity Statement, skips SubTotals/invalid rows, and assigns unique twin hashes", async () => {
  const csv = [
    "Statement,Header,Field Name,Field Value",
    "Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L",
    'Trades,Data,Order,Stocks,USD,AAPL,"2026-01-12, 10:15:00",5,230.00,231.00,-1150.00,-1.00,1151.00,0',
    'Trades,Data,Order,Stocks,USD,AAPL,"2026-01-12, 10:15:00",5,230.00,231.00,-1150.00,-1.00,1151.00,0',
    'Trades,Data,SubTotal,Stocks,USD,AAPL,"",10,230.00,231.00,-2300.00,-2.00,2302.00,0',
    'Trades,Data,Order,Stocks,USD,,"2026-01-12, 10:15:00",0,bad,0,0,0,0,0',
    'Trades,Data,Order,Stocks,USD,AAPL,"2026-02-01, 14:30:00",-10,245.00,244.00,2450.00,-1.00,-2302.00,147.00',
  ].join("\n");

  const parsed = await parseBrokerageCsv(csv);
  assert.equal(parsed.detectedBroker, "Interactive Brokers");
  assert.equal(parsed.fills.length, 3);
  assert.equal(parsed.skippedRows, 2);
  assert.notEqual(
    parsed.fills[0].dedupe_hash,
    parsed.fills[1].dedupe_hash,
    "twin same-timestamp fills must get distinct occurrence hashes"
  );
  assert.equal(parsed.fills[2].side, "sell");
  assert.equal(parsed.fills[2].quantity, 10);
});

test("parseBrokerageCsv handles generic CSV, overrides, malformed rows, <2 rows error, and FNV-1a fallback", async () => {
  await assert.rejects(() => parseBrokerageCsv("Date,Symbol,Qty,Price"), /fewer than 2 rows/);

  // Header detection covers Generic CSV branches & fallback headerIndex 0
  assert.equal(
    findHeaderRow([["Date", "Type", "Symbol", "Amount"]]).format,
    "Generic CSV"
  );
  assert.equal(
    findHeaderRow([["Ticker", "Date", "Shares", "Price"]]).format,
    "Generic CSV"
  );
  assert.equal(
    findHeaderRow([["ColA", "ColB", "ColC", "ColD"]]).headerIndex,
    0
  );

  // Generic CSV with brokerOverride, defaultAccount, bad date, missing side, missing symbol, invalid qty
  const genericCsv = [
    "Date,Symbol,Qty,Price,Notes",
    "bad-date,AAPL,5,200,invalid date",
    "2026-01-10,AAPL,0,200,zero qty no side",
    "2026-01-11,,5,200,missing symbol",
    "2026-01-12,AAPL,0,bad,bad qty and price with Buy note",
    "2026-01-13,MSFT,4,410,Valid inferred buy",
    "2026-01-14,MSFT,-2,430,Valid inferred sell",
    "short,row",
  ].join("\n");

  const origDigest = crypto.subtle.digest;
  crypto.subtle.digest = async () => {
    throw new Error("no_subtle_digest");
  };
  try {
    const parsed = await parseBrokerageCsv(genericCsv, {
      brokerOverride: "Custom Desk",
      defaultAccount: "Margin-X",
    });
    assert.equal(parsed.detectedBroker, "Custom Desk");
    assert.equal(parsed.fills.length, 2);
    assert.equal(parsed.skippedRows, 4);
    assert.equal(parsed.fills[0].account_label, "Margin-X");
    assert.equal(parsed.fills[0].side, "buy");
    assert.equal(parsed.fills[1].side, "sell");
    assert.ok(parsed.fills[0].dedupe_hash.startsWith("fnv_"));
  } finally {
    crypto.subtle.digest = origDigest;
  }
});

test("parseBrokerageCsv auto-detects and parses TD Direct Investing CSV with preamble metadata and TXPDDV", async () => {
  const tdCsv = [
    "As of Date,2026-03-15",
    "Account,TD Direct Investing - TFSA 123456A",
    "Currency,CAD",
    "Trade Date,Settle Date,Description,Action,Quantity,Price,Commission,Net Amount",
    '15-Jan-2026,17-Jan-2026,"VFV.TO - VANGUARD S&P 500 INDEX ETF",BUY,10,135.50,9.99,-1364.99',
    '28-Jan-2026,28-Jan-2026,"ROYAL BANK OF CANADA (RY.TO)",TXPDDV,,,,45.20',
    '05-Feb-2026,07-Feb-2026,"VFV.TO - VANGUARD S&P 500 INDEX ETF",SELL,-4,142.00,9.99,558.01',
    '10-Feb-2026,10-Feb-2026,"TD BANK CONTRIBUTION",CONTRIBUTION,,,,5000.00',
    '12-Feb-2026,12-Feb-2026,"NON-RESIDENT TAX",WHTX02,,,,-6.78',
  ].join("\n");

  const parsed = await parseBrokerageCsv(tdCsv);
  assert.equal(parsed.detectedBroker, "TD Direct Investing");
  assert.equal(parsed.fills.length, 3);
  assert.equal(parsed.skippedRows, 2);

  assert.equal(parsed.fills[0].symbol, "VFV.TO");
  assert.equal(parsed.fills[0].side, "buy");
  assert.equal(parsed.fills[0].quantity, 10);
  assert.equal(parsed.fills[0].price, 135.5);
  assert.equal(parsed.fills[0].fee, 9.99);
  assert.equal(parsed.fills[0].currency, "CAD");
  assert.equal(parsed.fills[0].account_label, "TD Direct Investing - TFSA 123456A");
  assert.equal(parsed.fills[0].executed_at, "2026-01-15T16:00:00Z");

  assert.equal(parsed.fills[1].symbol, "RY.TO");
  assert.equal(parsed.fills[1].side, "dividend");
  assert.equal(parsed.fills[1].price, 45.2);

  assert.equal(parsed.fills[2].side, "sell");
  assert.equal(parsed.fills[2].quantity, 4);
  assert.equal(parsed.fills[2].price, 142);

  // Header-only TD CSV without preamble still auto-detects as TD Direct Investing
  const tdNoPreamble = [
    "Trade Date,Settle Date,Symbol,Description,Action,Quantity,Price,Commission,Net Amount",
    "2026-03-01,2026-03-03,XEQT-CA,ISHARES CORE EQUITY ETF,BUY,20,33.25,0.00,-665.00",
  ].join("\n");
  const tdBare = await parseBrokerageCsv(tdNoPreamble);
  assert.equal(tdBare.detectedBroker, "TD Direct Investing");
  assert.equal(tdBare.fills.length, 1);
  assert.equal(tdBare.fills[0].symbol, "XEQT.TO");
});

test("parseBrokerageCsv auto-detects and parses RBC Direct Investing CSV with Dividends and Reinvestment", async () => {
  const rbcCsv = [
    "RBC Direct Investing Activity Export",
    "Account: 88776655 - FHSA",
    "Date,Activity,Symbol,Symbol Description,Quantity,Price,Settlement Date,Account,Value,Currency,Description",
    '"Jan 12, 2026",Buy,XEQT:CA,ISHARES CORE EQUITY ETF,25,33.10,"Jan 14, 2026",FHSA-88776655,-837.45,CAD,Bought 25 XEQT',
    '"Jan 30, 2026",Dividends,XEQT.TO,ISHARES CORE EQUITY ETF,,,"Jan 30, 2026",FHSA-88776655,18.40,CAD,Cash dividend',
    '"Feb 02, 2026",Reinvestment,XEQT.TO,ISHARES CORE EQUITY ETF,0.55,33.45,"Feb 02, 2026",FHSA-88776655,-18.40,CAD,DRIP reinvestment',
    '"Feb 10, 2026",Sell,XEQT.TO,ISHARES CORE EQUITY ETF,-10,34.50,"Feb 12, 2026",FHSA-88776655,335.05,CAD,Sold 10 XEQT',
    '"Feb 15, 2026",Deposits & Contributions,,,,"Feb 15, 2026",FHSA-88776655,2000.00,CAD,FHSA contribution',
    '"Feb 20, 2026",Return of Capital,XEQT.TO,ISHARES CORE EQUITY ETF,,,"Feb 20, 2026",FHSA-88776655,4.10,CAD,ROC adjustment',
  ].join("\n");

  const parsed = await parseBrokerageCsv(rbcCsv);
  assert.equal(parsed.detectedBroker, "RBC Direct Investing");
  assert.equal(parsed.fills.length, 4);
  assert.equal(parsed.skippedRows, 2);

  assert.equal(parsed.fills[0].symbol, "XEQT.TO");
  assert.equal(parsed.fills[0].side, "buy");
  assert.equal(parsed.fills[0].currency, "CAD");
  assert.equal(parsed.fills[0].account_label, "FHSA-88776655");
  assert.equal(parsed.fills[0].executed_at, "2026-01-12T16:00:00Z");

  assert.equal(parsed.fills[1].side, "dividend");
  assert.equal(parsed.fills[1].price, 18.4);

  assert.equal(parsed.fills[2].side, "drip");
  assert.equal(parsed.fills[2].quantity, 0.55);

  assert.equal(parsed.fills[3].side, "sell");
  assert.equal(parsed.fills[3].quantity, 10);

  // Header-only RBC CSV without preamble still auto-detects as RBC Direct Investing
  const rbcBare = await parseBrokerageCsv(rbcCsv.split("\n").slice(2).join("\n"));
  assert.equal(rbcBare.detectedBroker, "RBC Direct Investing");
  assert.equal(rbcBare.fills.length, 4);
});

test("parseBrokerageCsv auto-detects and parses BMO InvestorLine CSV variants and preserves dedupe hash", async () => {
  const bmoCsv = [
    "BMO InvestorLine - Transaction History",
    "Account Type: RRSP-9911",
    "Currency: CAD",
    "Transaction Date,Settlement Date,Action,Symbol,Description,Quantity,Price,Commission,Amount,Currency",
    "2026-01-18,2026-01-20,Buy,ZSP-T,BMO S&P 500 INDEX ETF,15,88.40,9.95,-1335.95,CAD",
    "2026-02-04,2026-02-04,Distribution,ZSP-T,BMO S&P 500 INDEX ETF,,,0,22.50,CAD",
    "2026-02-20,2026-02-24,Sell,ZSP-T,BMO S&P 500 INDEX ETF,5,91.00,9.95,445.05,CAD",
    "2026-02-25,2026-02-25,Contribution,,RRSP Cash Contribution,,,0,3000.00,CAD",
  ].join("\n");

  const parsed1 = await parseBrokerageCsv(bmoCsv);
  const parsed2 = await parseBrokerageCsv(bmoCsv);
  assert.equal(parsed1.detectedBroker, "BMO InvestorLine");
  assert.equal(parsed1.fills.length, 3);
  assert.equal(parsed1.skippedRows, 1);

  assert.equal(parsed1.fills[0].symbol, "ZSP.TO");
  assert.equal(parsed1.fills[0].side, "buy");
  assert.equal(parsed1.fills[0].fee, 9.95);
  assert.equal(parsed1.fills[0].account_label, "RRSP-9911");
  assert.equal(parsed1.fills[0].dedupe_hash, parsed2.fills[0].dedupe_hash);

  assert.equal(parsed1.fills[1].side, "dividend");
  assert.equal(parsed1.fills[1].price, 22.5);
  assert.equal(parsed1.fills[2].side, "sell");

  // Alternate BMO Trade Date + Transaction Type variant without preamble
  const bmoAlt = [
    "Trade Date,Settlement Date,Transaction Type,Symbol,Description,Quantity,Price,Commission,Net Amount,Currency",
    "2026-03-02,2026-03-04,Buy,BMO.TO,BANK OF MONTREAL,10,132.00,9.95,-1329.95,CAD",
  ].join("\n");
  const parsedAlt = await parseBrokerageCsv(bmoAlt);
  assert.equal(parsedAlt.detectedBroker, "BMO InvestorLine");
  assert.equal(parsedAlt.fills.length, 1);
  assert.equal(parsedAlt.fills[0].symbol, "BMO.TO");
});
