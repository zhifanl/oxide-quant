import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanNum,
  findHeaderRow,
  mapActionToSide,
  parseBrokerageCsv,
} from "../web/src/services/brokerImporter.js";

test("cleanNum strips full currency codes without mangling arbitrary letters", () => {
  assert.equal(cleanNum("$1,234.56"), 1234.56);
  assert.equal(cleanNum("CAD 42.50"), 42.5);
  assert.equal(cleanNum("EUR 99.10"), 99.1);
  assert.equal(cleanNum("GBP (15.25)"), -15.25);
  assert.ok(Number.isNaN(cleanNum("--")));
  assert.ok(Number.isNaN(cleanNum("N/A")));
  assert.ok(Number.isNaN(cleanNum("USD")));
});

test("mapActionToSide prioritizes explicit Action column over Description company names", () => {
  // Best Buy Co Inc dividend must NEVER be misclassified as 'buy'
  assert.equal(mapActionToSide("Dividend", "BEST BUY CO INC CASH DIVIDEND"), "dividend");
  assert.equal(mapActionToSide("Cash Dividend", "BEST BUY CO INC"), "dividend");
  assert.equal(mapActionToSide("DRIP", "VANGUARD S&P 500 REINVEST"), "drip");
  // Robinhood option transaction codes
  assert.equal(mapActionToSide("BTO", "NVDA Call"), "buy");
  assert.equal(mapActionToSide("STC", "NVDA Call"), "sell");
  assert.equal(mapActionToSide("SLD", "AAPL"), "sell");
  // Fallback to description only when Action is blank
  assert.equal(mapActionToSide("", "AAPL - Apple Inc.: Bought 5 shares @ $220.00"), "buy");
});

test("parseBrokerageCsv detects and parses Charles Schwab with Fees & Comm", async () => {
  const csv = [
    '"Transactions for account Individual"',
    '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"',
    '"01/15/2026","Buy","NVDA","NVIDIA CORP","10","$140.50","$0.65","-$1,405.65"',
    '"02/10/2026","Cash Dividend","BBY","BEST BUY CO INC","","","$0.00","$28.20"',
    '"02/18/2026","Sell","NVDA","NVIDIA CORP","10","$152.00","$0.65","$1,519.35"',
  ].join("\n");

  const parsed = await parseBrokerageCsv(csv);
  assert.equal(parsed.detectedBroker, "Charles Schwab");
  assert.equal(parsed.totalParsedRows, 3);
  assert.equal(parsed.fills.length, 3);
  assert.equal(parsed.fills[0].side, "buy");
  assert.equal(parsed.fills[0].symbol, "NVDA");
  assert.equal(parsed.fills[0].fee, 0.65);
  assert.equal(parsed.fills[1].side, "dividend");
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

test("parseBrokerageCsv parses Wealthsimple CAD TSX and description-packed rows", async () => {
  const csv = [
    "transaction_date,transaction,account,description,amount,balance,currency",
    '2026-01-10,BUY,TFSA,"VFV.TO - Vanguard S&P 500: Bought 12 shares @ $135.50",-1626.00,10000.00,CAD',
    '2026-01-28,DIV,TFSA,"XEQT.TO - iShares Core Equity ETF Distribution",42.15,10042.15,CAD',
  ].join("\n");

  const parsed = await parseBrokerageCsv(csv);
  assert.equal(parsed.detectedBroker, "Wealthsimple");
  assert.equal(parsed.fills.length, 2);
  assert.equal(parsed.fills[0].symbol, "VFV.TO");
  assert.equal(parsed.fills[0].quantity, 12);
  assert.equal(parsed.fills[0].price, 135.5);
  assert.equal(parsed.fills[0].account_label, "TFSA");
  assert.equal(parsed.fills[1].side, "dividend");
  assert.equal(parsed.fills[1].symbol, "XEQT.TO");
  assert.equal(parsed.fills[1].price, 42.15);
});

test("parseBrokerageCsv parses IBKR multi-section Activity Statement and assigns unique twin hashes", async () => {
  const csv = [
    "Statement,Header,Field Name,Field Value",
    "Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L",
    'Trades,Data,Order,Stocks,USD,AAPL,"2026-01-12, 10:15:00",5,230.00,231.00,-1150.00,-1.00,1151.00,0',
    'Trades,Data,Order,Stocks,USD,AAPL,"2026-01-12, 10:15:00",5,230.00,231.00,-1150.00,-1.00,1151.00,0',
    'Trades,Data,Order,Stocks,USD,AAPL,"2026-02-01, 14:30:00",-10,245.00,244.00,2450.00,-1.00,-2302.00,147.00',
  ].join("\n");

  const parsed = await parseBrokerageCsv(csv);
  assert.equal(parsed.detectedBroker, "Interactive Brokers");
  assert.equal(parsed.fills.length, 3);
  assert.notEqual(
    parsed.fills[0].dedupe_hash,
    parsed.fills[1].dedupe_hash,
    "twin same-timestamp fills must get distinct occurrence hashes"
  );
  assert.equal(parsed.fills[2].side, "sell");
  assert.equal(parsed.fills[2].quantity, 10);
});

test("findHeaderRow detects Robinhood, Fidelity, Questrade, Webull", () => {
  assert.equal(
    findHeaderRow([["Activity Date", "Process Date", "Settle Date", "Instrument", "Description", "Trans Code", "Quantity", "Price", "Amount"]]).format,
    "Robinhood"
  );
  assert.equal(
    findHeaderRow([["Run Date", "Account", "Action", "Symbol", "Security Description", "Quantity", "Price ($)", "Commission ($)", "Amount ($)"]]).format,
    "Fidelity"
  );
  assert.equal(
    findHeaderRow([["Transaction Date", "Settlement Date", "Action", "Symbol", "Description", "Quantity", "Price", "Gross Amount", "Commission", "Net Amount", "Currency", "Account #", "Activity Type"]]).format,
    "Questrade"
  );
  assert.equal(
    findHeaderRow([["Name", "Symbol", "Side", "Status", "Filled", "Total Qty", "Price", "Avg Price", "Time-in-Force", "Placed Time", "Filled Time"]]).format,
    "Webull"
  );
});
