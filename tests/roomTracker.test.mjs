import assert from "node:assert/strict";
import test from "node:test";

import { fmtCad, formatRoomAlert } from "../web/src/pages/coachRoomPanel.js";
import {
  buildRoomCsv,
  computeAllRooms,
  computeFhsaRoom,
  computeRrspRoom,
  computeTfsaRoom,
  defaultRoomTrackerConfig,
  estimateRegisteredActivityFromSyncedTrades,
  getEffectiveTaxYear,
  getRrspAnnualMax,
  getRrspFirst60DaysDeadline,
  getTfsaAnnualLimit,
  inferRegisteredAccountType,
  validateRoomEntry,
} from "../web/src/services/roomTracker.js";

test("CRA annual TFSA and RRSP limit tables and first-60-days deadline", () => {
  assert.equal(getTfsaAnnualLimit(2008), 0);
  assert.equal(getTfsaAnnualLimit(2009), 5000);
  assert.equal(getTfsaAnnualLimit(2015), 10000);
  assert.equal(getTfsaAnnualLimit(2023), 6500);
  assert.equal(getTfsaAnnualLimit(2026), 7000);
  assert.equal(getTfsaAnnualLimit(2029), 7000);

  assert.equal(getRrspAnnualMax(2019), 27230);
  assert.equal(getRrspAnnualMax(2024), 31560);
  assert.equal(getRrspAnnualMax(2025), 32490);
  assert.equal(getRrspAnnualMax(2026), 33810);
  assert.equal(getRrspAnnualMax(2028), 33810);

  // 2024 tax year -> 60th day of 2025 is March 1, 2025 (Saturday) -> rolls to Monday 2025-03-03
  assert.equal(getRrspFirst60DaysDeadline(2024), "2025-03-03");
  // 2025 tax year -> 60th day of 2026 is March 1, 2026 (Sunday) -> rolls to Monday 2026-03-02
  assert.equal(getRrspFirst60DaysDeadline(2025), "2026-03-02");
  // 2026 tax year -> 60th day of 2027 is March 1, 2027 (Monday)
  assert.equal(getRrspFirst60DaysDeadline(2026), "2027-03-01");
  // 2023 tax year -> 2024 is leap year -> 60th day is Feb 29, 2024 (Thursday)
  assert.equal(getRrspFirst60DaysDeadline(2023), "2024-02-29");
  assert.equal(getRrspFirst60DaysDeadline(1990), "");
});

test("inferRegisteredAccountType detects English and French CRA account labels", () => {
  assert.equal(inferRegisteredAccountType("Wealthsimple TFSA"), "tfsa");
  assert.equal(inferRegisteredAccountType("CELI - CAD"), "tfsa");
  assert.equal(inferRegisteredAccountType("Tax-Free Savings"), "tfsa");
  assert.equal(inferRegisteredAccountType("Questrade RRSP"), "rrsp");
  assert.equal(inferRegisteredAccountType("Spousal RRSP"), "rrsp");
  assert.equal(inferRegisteredAccountType("REER"), "rrsp");
  assert.equal(inferRegisteredAccountType("FHSA First Home"), "fhsa");
  assert.equal(inferRegisteredAccountType("CELIAPP"), "fhsa");

  assert.equal(inferRegisteredAccountType("RRIF"), null);
  assert.equal(inferRegisteredAccountType("LIRA"), null);
  assert.equal(inferRegisteredAccountType("RESP"), null);
  assert.equal(inferRegisteredAccountType("Personal Non-Registered"), null);
  assert.equal(inferRegisteredAccountType(""), null);
});

test("validateRoomEntry and getEffectiveTaxYear enforce schema and RRSP first-60-days rules", () => {
  assert.equal(validateRoomEntry(null).valid, false);
  assert.equal(validateRoomEntry({ account: "resp", type: "contribution", date: "2026-01-10", amount: 500 }).valid, false);
  assert.equal(validateRoomEntry({ account: "tfsa", type: "transfer", date: "2026-01-10", amount: 500 }).valid, false);
  assert.equal(validateRoomEntry({ account: "tfsa", type: "contribution", date: "01/10/2026", amount: 500 }).valid, false);
  assert.equal(validateRoomEntry({ account: "tfsa", type: "contribution", date: "2026-01-10", amount: -50 }).valid, false);

  const okRrsp = validateRoomEntry({
    account: "RRSP",
    type: "contribution",
    date: "2026-02-15",
    amount: 2500.556,
    note: "First 60 days",
    forPriorTaxYear: true,
  });
  assert.equal(okRrsp.valid, true);
  assert.equal(okRrsp.entry.account, "rrsp");
  assert.equal(okRrsp.entry.amount, 2500.56);
  assert.equal(okRrsp.entry.forPriorTaxYear, true);
  assert.equal(getEffectiveTaxYear(okRrsp.entry), 2025);

  const okTfsa = validateRoomEntry({
    account: "tfsa",
    type: "contribution",
    date: "2026-02-15",
    amount: 1000,
    forPriorTaxYear: true, // Ignored for non-RRSP
  });
  assert.equal(okTfsa.valid, true);
  assert.equal(okTfsa.entry.forPriorTaxYear, false);
  assert.equal(getEffectiveTaxYear(okTfsa.entry), 2026);
  assert.equal(getEffectiveTaxYear({ date: "invalid" }), null);
});

test("computeTfsaRoom handles cumulative lifetime room, CRA override, withdrawal restoration, and over-contribution penalty", () => {
  // Full 2009–2026 lifetime limit = $109,000
  const full = computeTfsaRoom({ birthYear: 1985, residencyYear: 2005, priorContributions: 0, priorWithdrawals: 0 }, [], 2026);
  assert.equal(full.eligibilityStartYear, 2009);
  assert.equal(full.lifetimeLimitAccrued, 109000);
  assert.equal(full.availableRoom, 109000);
  assert.equal(full.remainingRoom, 109000);
  assert.equal(full.status, "ok");

  // CRA override mode + current-year withdrawal does NOT restore room until Jan 1 next year
  const entries = [
    { id: "1", account: "tfsa", type: "contribution", date: "2026-01-10", amount: 5000 },
    { id: "2", account: "tfsa", type: "withdrawal", date: "2026-03-01", amount: 3000 },
    { id: "3", account: "tfsa", type: "contribution", date: "2026-05-01", amount: 4000 },
  ];
  const over = computeTfsaRoom({ jan1RoomOverride: 7000 }, entries, 2026);
  assert.equal(over.mode, "cra_override");
  assert.equal(over.contributedThisYear, 9000);
  assert.equal(over.withdrawnThisYear, 3000);
  assert.equal(over.nextYearRestoredRoom, 3000);
  assert.equal(over.remainingRoom, -2000);
  assert.equal(over.excessAmount, 2000);
  assert.equal(over.monthlyPenalty, 20);
  assert.equal(over.status, "over_limit");

  // Estimated mode incorporates prior-year logged withdrawals and near-limit detection
  const est = computeTfsaRoom(
    { birthYear: 2000, residencyYear: 2024, priorContributions: 7000, priorWithdrawals: 0 },
    [
      { id: "p1", account: "tfsa", type: "withdrawal", date: "2025-06-01", amount: 1000 },
      { id: "c1", account: "tfsa", type: "contribution", date: "2026-02-01", amount: 14000 },
    ],
    2026
  );
  // 2024 (7000) + 2025 (7000) + 2026 (7000) = 21000 - 7000 + 1000 = 15000
  assert.equal(est.availableRoom, 15000);
  assert.equal(est.remainingRoom, 1000);
  assert.equal(est.status, "near_limit");
});

test("computeRrspRoom enforces 18% cap, PA, first-60-days attribution, and $2,000 over-contribution cushion", () => {
  // High income hits 2026 CRA cap ($33,810) minus $3,810 PA + $5,000 carryforward = $35,000
  const est = computeRrspRoom(
    { priorYearEarnedIncome: 250000, pensionAdjustment: 3810, unusedCarryforward: 5000 },
    [
      { id: "r1", account: "rrsp", type: "contribution", date: "2026-06-01", amount: 10000 },
      { id: "r2", account: "rrsp", type: "contribution", date: "2027-02-15", amount: 5000, forPriorTaxYear: true },
      { id: "r3", account: "rrsp", type: "withdrawal", date: "2026-08-01", amount: 2000 },
    ],
    2026
  );
  assert.equal(est.newRoomEarned, 30000);
  assert.equal(est.availableRoom, 35000);
  assert.equal(est.contributedThisYear, 15000);
  assert.equal(est.first60DaysContributed, 5000);
  assert.equal(est.withdrawnThisYear, 2000);
  assert.equal(est.remainingRoom, 20000);
  assert.equal(est.status, "ok");

  // Over by $1,500 -> inside $2,000 buffer: no 1% penalty, status = near_limit
  const inBuffer = computeRrspRoom(
    { noaDeductionLimitOverride: 10000 },
    [{ id: "b1", account: "rrsp", type: "contribution", date: "2026-04-01", amount: 11500 }],
    2026
  );
  assert.equal(inBuffer.rawOverContribution, 1500);
  assert.equal(inBuffer.bufferUsed, 1500);
  assert.equal(inBuffer.excessAmount, 0);
  assert.equal(inBuffer.monthlyPenalty, 0);
  assert.equal(inBuffer.status, "near_limit");

  // Over by $4,500 -> $2,000 buffer + $2,500 taxable excess -> $25/mo penalty
  const penalized = computeRrspRoom(
    { noaDeductionLimitOverride: 10000 },
    [{ id: "b2", account: "rrsp", type: "contribution", date: "2026-04-01", amount: 14500 }],
    2026
  );
  assert.equal(penalized.bufferUsed, 2000);
  assert.equal(penalized.excessAmount, 2500);
  assert.equal(penalized.monthlyPenalty, 25);
  assert.equal(penalized.status, "over_limit");
});

test("computeFhsaRoom handles not-opened state, $8,000 carryforward cap, $40,000 lifetime cap, and penalty", () => {
  const closed = computeFhsaRoom({ openedYear: null }, [], 2026);
  assert.equal(closed.status, "not_opened");
  assert.equal(closed.availableRoom, 0);

  // Opened 2023, $0 contributed in 2023–2025 -> carryforward capped at $8,000 -> 2026 max = $16,000
  const cappedCf = computeFhsaRoom({ openedYear: 2023 }, [], 2026);
  assert.equal(cappedCf.carryforwardRoom, 8000);
  assert.equal(cappedCf.availableRoom, 16000);
  assert.equal(cappedCf.closureYear, 2038);
  assert.equal(cappedCf.status, "ok");

  // Opened 2023, $36,000 prior contributions -> lifetime remaining is $4,000 (caps 2026 availableRoom to $4,000)
  const lifetimeCap = computeFhsaRoom(
    { openedYear: 2023, priorContributions: 36000 },
    [{ id: "f1", account: "fhsa", type: "contribution", date: "2026-03-10", amount: 5000 }],
    2026
  );
  assert.equal(lifetimeCap.availableRoom, 4000);
  assert.equal(lifetimeCap.remainingRoom, -1000);
  assert.equal(lifetimeCap.excessAmount, 1000);
  assert.equal(lifetimeCap.monthlyPenalty, 10);
  assert.equal(lifetimeCap.lifetimeRemaining, 0);
  assert.equal(lifetimeCap.status, "over_limit");

  // Explicit CRA carryforward override capped at $8,000
  const cfOverride = computeFhsaRoom({ openedYear: 2024, priorYearCarryforwardOverride: 12000 }, [], 2026);
  assert.equal(cfOverride.carryforwardRoom, 8000);
  assert.equal(cfOverride.availableRoom, 16000);
});

test("estimateRegisteredActivityFromSyncedTrades, computeAllRooms, buildRoomCsv, and UI formatters", () => {
  const trades = [
    { executed_at: "2026-02-10T16:00:00Z", side: "buy", account_label: "Wealthsimple TFSA", quantity: 10, price: 140 },
    { executed_at: "2026-02-12T16:00:00Z", side: "sell", account_label: "Wealthsimple TFSA", quantity: 5, price: 145 },
    { executed_at: "2026-03-01T16:00:00Z", side: "buy", account_label: "Custom Account", quantity: 20, price: 50 },
    { executed_at: "2025-11-01T16:00:00Z", side: "buy", account_label: "RRSP", quantity: 10, price: 100 },
  ];
  const hints = estimateRegisteredActivityFromSyncedTrades(trades, 2026, { "Custom Account": "fhsa" });
  assert.equal(hints.tfsa.buyCount, 1);
  assert.equal(hints.tfsa.buyVolume, 1400);
  assert.equal(hints.fhsa.buyCount, 1);
  assert.equal(hints.fhsa.buyVolume, 1000);
  assert.equal(hints.rrsp.buyCount, 0);

  const cfg = defaultRoomTrackerConfig(2026);
  cfg.tfsa.jan1RoomOverride = 7000;
  cfg.rrsp.noaDeductionLimitOverride = 20000;
  cfg.fhsa.openedYear = 2025;
  const entries = [
    { id: "e1", account: "rrsp", type: "contribution", date: "2026-01-20", amount: 18000, note: "Bonus" },
  ];
  const rep = computeAllRooms(cfg, entries, trades, 2026, { "Custom Account": "fhsa" });
  assert.equal(rep.totals.totalContributedThisYear, 18000);
  assert.equal(rep.rrsp.status, "near_limit");
  assert.ok(rep.alerts.some((a) => a.code === "rrsp_near_limit"));
  assert.ok(rep.alerts.some((a) => a.code === "synced_buys_unlogged" && a.account === "tfsa"));

  const csv = buildRoomCsv(rep, entries);
  assert.ok(csv.includes("summary,TFSA,2026"));
  assert.ok(csv.includes("entry,RRSP,2026,2026-01-20,contribution,18000.00"));

  assert.equal(fmtCad(7000), "C$7,000.00");
  assert.equal(fmtCad(NaN), "—");
  assert.ok(formatRoomAlert({ code: "tfsa_over_limit", amount: 500, monthlyPenalty: 5 }).includes("RC243"));
  assert.ok(formatRoomAlert({ code: "rrsp_in_buffer", amount: 1000 }).includes("C$2,000"));
  assert.ok(formatRoomAlert({ code: "fhsa_over_limit", amount: 500, monthlyPenalty: 5 }).includes("RC728"));
});
