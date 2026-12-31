import assert from "node:assert/strict";
import test from "node:test";
import {
  HEALTH_DEFAULTS,
  buildPortfolioHealthReport,
  classifyAccountBucket,
  computeConcentrationHealth,
  computeOptionExpiryAndWheel,
  daysBetweenIso,
  deriveHealthPositions,
  exportHealthReportCsv,
  inferCurrencyFromSymbol,
  normalizeOptionContract,
} from "../web/src/services/portfolioHealth.js";

test("daysBetweenIso, inferCurrencyFromSymbol, and classifyAccountBucket handle edge cases", () => {
  assert.equal(daysBetweenIso("2026-03-01", "2026-03-15"), 14);
  assert.equal(daysBetweenIso("2026-03-15", "2026-03-10"), -5);
  assert.equal(daysBetweenIso("bad", "2026-03-15"), null);

  assert.equal(inferCurrencyFromSymbol("VFV.TO"), "CAD");
  assert.equal(inferCurrencyFromSymbol("SHOP.V"), "CAD");
  assert.equal(inferCurrencyFromSymbol("AAPL"), "USD");
  assert.equal(inferCurrencyFromSymbol("AAPL", "CAD"), "CAD");

  assert.equal(classifyAccountBucket("Wealthsimple TFSA"), "TFSA");
  assert.equal(classifyAccountBucket("TD FHSA-01"), "FHSA");
  assert.equal(classifyAccountBucket("BMO RRSP"), "RRSP");
  assert.equal(classifyAccountBucket("Fidelity Roth IRA"), "IRA");
  assert.equal(classifyAccountBucket("Non-Registered Margin"), "Taxable");
  assert.equal(classifyAccountBucket("Custom Vault"), "Other");
});

test("deriveHealthPositions prefers tax lots and falls back to syncedTrades with sells & dividends", () => {
  const quotes = new Map([
    ["AAPL", { last: 220, name: "Apple Inc." }],
    ["VFV.TO", { last: 140, name: "Vanguard S&P 500" }],
  ]);

  // Fallback to syncedTrades when lots is empty
  const fromSynced = deriveHealthPositions({
    lots: [],
    syncedTrades: [
      { symbol: "AAPL", side: "buy", quantity: 10, price: 200, executed_at: "2026-01-01T16:00:00Z", account_label: "Margin", currency: "USD" },
      { symbol: "AAPL", side: "sell", quantity: 4, price: 215, executed_at: "2026-01-15T16:00:00Z", account_label: "Margin", currency: "USD" },
      { symbol: "AAPL", side: "dividend", quantity: 1, price: 5.5, executed_at: "2026-02-01T16:00:00Z", account_label: "Margin", currency: "USD" },
      { symbol: "VFV.TO", side: "buy", quantity: 20, price: 130, executed_at: "2026-01-10T16:00:00Z", account_label: "TFSA", currency: "CAD" },
      { symbol: "SOLD", side: "buy", quantity: 5, price: 10, executed_at: "2026-01-02T16:00:00Z" },
      { symbol: "SOLD", side: "sell", quantity: 5, price: 12, executed_at: "2026-01-05T16:00:00Z" },
    ],
    quotesMap: quotes,
  });
  assert.equal(fromSynced.source, "synced_trades");
  assert.equal(fromSynced.positions.length, 2);
  assert.equal(fromSynced.positions[0].symbol, "VFV.TO");
  assert.equal(fromSynced.positions[0].mktVal, 2800);
  assert.equal(fromSynced.positions[1].symbol, "AAPL");
  assert.equal(fromSynced.positions[1].shares, 6);
  assert.equal(fromSynced.positions[1].mktVal, 1320);

  // Explicit lots take precedence over syncedTrades
  const fromLots = deriveHealthPositions({
    lots: [{ symbol: "MSFT", side: "buy", shares: 5, cost_basis_per_share: 400, trade_date: "2026-02-01", account_label: "RRSP" }],
    syncedTrades: [{ symbol: "AAPL", side: "buy", quantity: 10, price: 200 }],
    quotesMap: { MSFT: { last: 420 } },
  });
  assert.equal(fromLots.source, "lots");
  assert.equal(fromLots.positions.length, 1);
  assert.equal(fromLots.positions[0].mktVal, 2100);

  // Empty inputs
  const empty = deriveHealthPositions({});
  assert.equal(empty.source, "none");
  assert.equal(empty.positions.length, 0);
});

test("computeConcentrationHealth computes HHI, Effective N, overweight flags, and currency/account splits", () => {
  const empty = computeConcentrationHealth([]);
  assert.equal(empty.band, "Empty");
  assert.equal(empty.hhi, 0);

  // Balanced 5-position equal-weight portfolio: HHI = 5 * 20^2 = 2000, Effective N = 5.0
  const balanced = computeConcentrationHealth([
    { symbol: "VFV.TO", mktVal: 2000, currency: "CAD", accountBucket: "TFSA" },
    { symbol: "XEQT.TO", mktVal: 2000, currency: "CAD", accountBucket: "TFSA" },
    { symbol: "AAPL", mktVal: 2000, currency: "USD", accountBucket: "RRSP" },
    { symbol: "MSFT", mktVal: 2000, currency: "USD", accountBucket: "RRSP" },
    { symbol: "RY.TO", mktVal: 2000, currency: "CAD", accountBucket: "Taxable" },
  ]);
  assert.equal(balanced.hhi, 2000);
  assert.equal(balanced.effectivePositions, 5);
  assert.equal(balanced.top1Pct, 20);
  assert.equal(balanced.top3Pct, 60);
  assert.equal(balanced.overweightPositions.length, 0);
  assert.equal(balanced.band, "Balanced");
  assert.equal(balanced.currencyBreakdown[0].currency, "CAD");
  assert.equal(balanced.currencyBreakdown[0].weightPct, 60);
  assert.equal(balanced.accountBreakdown[0].bucket, "TFSA");

  // Concentrated portfolio: single name 60%, HHI > 4000
  const concentrated = computeConcentrationHealth([
    { symbol: "NVDA", mktVal: 6000, currency: "USD", accountBucket: "Taxable" },
    { symbol: "AMD", mktVal: 2500, currency: "USD", accountBucket: "Taxable" },
    { symbol: "INTC", mktVal: 1500, currency: "USD", accountBucket: "Taxable" },
  ]);
  assert.equal(concentrated.overweightPositions.length, 2);
  assert.equal(concentrated.overweightPositions[0].symbol, "NVDA");
  assert.equal(concentrated.overweightPositions[0].excessPct, 40);
  assert.equal(concentrated.band, "High Concentration");
  assert.ok(concentrated.score < 50);
});

test("normalizeOptionContract validates required fields and normalizes defaults", () => {
  const bad = normalizeOptionContract({ symbol: "", strike: -5, expiry: "invalid" });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 3);

  const ok = normalizeOptionContract({
    symbol: " aapl ",
    strategy: "CSP",
    strike: "210",
    expiry: "2026-04-17",
    contracts: 2,
    premium_per_share: 3.25,
    status: "open",
    opened_at: "2026-03-18",
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.contract.symbol, "AAPL");
  assert.equal(ok.contract.strategy, "csp");
  assert.equal(ok.contract.strike, 210);
  assert.equal(ok.contract.contracts, 2);
  assert.equal(ok.contract.currency, "USD");
});

test("computeOptionExpiryAndWheel tracks DTE urgency, ITM assignment risk, and monthly Wheel cash flow", () => {
  const quotes = new Map([
    ["AAPL", { last: 195 }], // below 200 CSP strike -> ITM
    ["MSFT", { last: 430 }], // above 420 CC strike -> ITM
    ["NVDA", { last: 150 }], // above 130 CSP strike -> OTM
    ["SPY", { last: 505 }], // near 500 CSP strike (1% above) -> ATM
  ]);

  const res = computeOptionExpiryAndWheel(
    [
      { id: "c1", symbol: "AAPL", strategy: "csp", strike: 200, expiry: "2026-03-20", contracts: 1, premium_per_share: 3.5, status: "open", opened_at: "2026-02-20" },
      { id: "c2", symbol: "MSFT", strategy: "cc", strike: 420, expiry: "2026-03-27", contracts: 1, premium_per_share: 4.0, status: "open", opened_at: "2026-03-01" },
      { id: "c3", symbol: "NVDA", strategy: "csp", strike: 130, expiry: "2026-04-17", contracts: 2, premium_per_share: 2.2, status: "open", opened_at: "2026-03-10" },
      { id: "c4", symbol: "SPY", strategy: "csp", strike: 500, expiry: "2026-03-10", contracts: 1, premium_per_share: 2.0, status: "open" }, // past expiry
      { id: "c5", symbol: "AAPL", strategy: "csp", strike: 190, expiry: "2026-02-20", contracts: 1, premium_per_share: 2.5, status: "expired" },
      { id: "c6", symbol: "QQQ", strategy: "long_call", strike: 500, expiry: "2026-05-15", contracts: 1, premium_per_share: 8.0, status: "open" },
      { symbol: "", strike: 0, expiry: "bad" }, // invalid skipped
    ],
    quotes,
    { todayIso: "2026-03-15", expiryWarnDays: HEALTH_DEFAULTS.expiryWarnDays, expiryUrgentDays: HEALTH_DEFAULTS.expiryUrgentDays }
  );

  assert.equal(res.openCount, 5);
  assert.equal(res.urgentExpiries, 1); // c1 (5d)
  assert.equal(res.expiringWithinWarn, 2); // c1 (5d) + c2 (12d)
  assert.equal(res.itmShortCount, 2); // c1 AAPL CSP ITM + c2 MSFT CC ITM
  assert.equal(res.openCspCollateral, 20000 + 26000 + 50000); // c1 + c3 + c4
  assert.equal(res.openCcNotional, 42000); // c2
  // Total wheel premium: c1(350) + c2(400) + c3(440) + c4(200) + c5(250) = 1640 (excludes long_call c6)
  assert.equal(res.totalWheelPremium, 1640);
  assert.equal(res.ytdWheelPremium, 1640);
  assert.equal(res.monthlyCalendar.length, 3); // 2026-02, 2026-03, 2026-04
  assert.equal(res.monthlyCalendar[1].month, "2026-03");
  assert.equal(res.monthlyCalendar[1].cspPremium, 550);
  assert.equal(res.monthlyCalendar[1].ccPremium, 400);
  assert.equal(res.monthlyCalendar[1].totalPremium, 950);

  // Sorted by nearest expiry (past expiry c4 first)
  assert.equal(res.openPositions[0].id, "c4");
  assert.equal(res.openPositions[0].urgency, "expired_unsettled");
  assert.equal(res.openPositions[0].moneyness, "ATM");
  assert.equal(res.openPositions[1].id, "c1");
  assert.equal(res.openPositions[1].urgency, "urgent");
  assert.equal(res.openPositions[1].moneyness, "ITM");
});

test("buildPortfolioHealthReport generates diagnostic alerts and exports valid CSV", () => {
  const quotes = new Map([
    ["NVDA", { last: 140 }],
    ["AAPL", { last: 195 }],
    ["VFV.TO", { last: 135 }],
  ]);

  const report = buildPortfolioHealthReport({
    lots: [
      { symbol: "NVDA", side: "buy", shares: 50, cost_basis_per_share: 120, trade_date: "2026-01-05", account_label: "Taxable" },
      { symbol: "AAPL", side: "buy", shares: 10, cost_basis_per_share: 190, trade_date: "2026-01-10", account_label: "RRSP" },
      { symbol: "VFV.TO", side: "buy", shares: 10, cost_basis_per_share: 130, trade_date: "2026-01-15", account_label: "TFSA" },
    ],
    contracts: [
      { id: "opt1", symbol: "AAPL", strategy: "csp", strike: 200, expiry: "2026-03-18", contracts: 1, premium_per_share: 3.0, status: "open" },
      { id: "opt2", symbol: "NVDA", strategy: "cc", strike: 135, expiry: "2026-04-17", contracts: 1, premium_per_share: 4.5, status: "open" },
      { id: "opt3", symbol: "VFV.TO", strategy: "csp", strike: 130, expiry: "2026-03-10", contracts: 1, premium_per_share: 1.5, status: "open" },
    ],
    quotesMap: quotes,
    todayIso: "2026-03-15",
  });

  const codes = report.alerts.map((a) => a.code);
  assert.ok(codes.includes("single_name_concentration"));
  assert.ok(codes.includes("top3_concentration"));
  assert.ok(codes.includes("option_past_expiry"));
  assert.ok(codes.includes("option_expiry_urgent"));
  assert.ok(codes.includes("wheel_itm_assignment_watch"));
  assert.ok(report.alerts.every((a) => a.title && a.titleZh && a.detail && a.detailZh));

  const csv = exportHealthReportCsv(report);
  assert.ok(csv.startsWith("Section,Symbol,Category,Metric1,Metric2,Metric3,Currency,Notes"));
  assert.ok(csv.includes("Holding,NVDA,Taxable"));
  assert.ok(csv.includes("OpenOption,AAPL,CSP"));
  assert.ok(csv.includes("WheelCalendar,2026-03,MonthlyPremium"));
});
