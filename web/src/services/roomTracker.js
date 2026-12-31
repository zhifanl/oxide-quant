/**
 * Canadian Registered Account Contribution Room Tracker (TFSA / RRSP / FHSA).
 *
 * Pure deterministic calculation engine (zero DOM dependencies) implementing
 * Canada Revenue Agency (CRA) contribution room rules through 2026:
 *   - TFSA: 2009–2026 annual limits, eligibility from max(2009, birthYear+18, residencyYear),
 *     CRA Jan 1 room override, next-year withdrawal restoration rule, 1%/month excess penalty.
 *   - RRSP: 2020–2026 CRA dollar caps, 18% of prior-year earned income minus PA + carryforward
 *     (or CRA Notice of Assessment deduction limit override), first-60-days deadline & attribution,
 *     $2,000 lifetime over-contribution cushion before 1%/month penalty.
 *   - FHSA: $8,000/yr starting from open year (>= 2023), $8,000 carryforward cap ($16,000/yr max),
 *     $40,000 lifetime limit, 1%/month excess penalty, 15-year closure year.
 *   - Cross-checks Trade Coach synced fills in registered accounts as a non-binding reminder.
 */

export const TFSA_FIRST_YEAR = 2009;
export const FHSA_FIRST_YEAR = 2023;
export const FHSA_ANNUAL_LIMIT = 8000;
export const FHSA_CARRYFORWARD_CAP = 8000;
export const FHSA_LIFETIME_LIMIT = 40000;
export const FHSA_MAX_PARTICIPATION_YEARS = 15;
export const RRSP_EARNED_INCOME_RATE = 0.18;
export const RRSP_OVERCONTRIB_BUFFER = 2000;
export const OVERCONTRIB_MONTHLY_PENALTY_RATE = 0.01;
export const NEAR_LIMIT_UTILIZATION_PCT = 85;

/** Official CRA annual TFSA dollar limits (CAD). */
export const TFSA_ANNUAL_LIMITS = Object.freeze({
  2009: 5000,
  2010: 5000,
  2011: 5000,
  2012: 5000,
  2013: 5500,
  2014: 5500,
  2015: 10000,
  2016: 5500,
  2017: 5500,
  2018: 5500,
  2019: 6000,
  2020: 6000,
  2021: 6000,
  2022: 6000,
  2023: 6500,
  2024: 7000,
  2025: 7000,
  2026: 7000,
});

/** Official CRA annual RRSP maximum dollar limits (CAD). */
export const RRSP_ANNUAL_MAX = Object.freeze({
  2020: 27230,
  2021: 27830,
  2022: 29210,
  2023: 30780,
  2024: 31560,
  2025: 32490,
  2026: 33810,
});

export const ROOM_ACCOUNT_TYPES = Object.freeze(["tfsa", "rrsp", "fhsa"]);

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function nonNegNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
}

function nullableNonNegNum(v) {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? round2(n) : null;
}

function parseEntryYear(dateStr) {
  const m = String(dateStr || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    iso: `${m[1]}-${m[2]}-${m[3]}`,
  };
}

/**
 * Returns the CRA annual TFSA dollar limit for a given calendar year.
 * Years before 2009 return 0; years beyond the latest indexed year fall back to the latest published limit.
 */
export function getTfsaAnnualLimit(year) {
  const y = Math.trunc(Number(year));
  if (!Number.isFinite(y) || y < TFSA_FIRST_YEAR) return 0;
  if (Object.prototype.hasOwnProperty.call(TFSA_ANNUAL_LIMITS, y)) {
    return TFSA_ANNUAL_LIMITS[y];
  }
  const latestYear = Math.max(...Object.keys(TFSA_ANNUAL_LIMITS).map(Number));
  return y > latestYear ? TFSA_ANNUAL_LIMITS[latestYear] : 0;
}

/**
 * Returns the CRA annual RRSP maximum dollar limit for a given tax year.
 */
export function getRrspAnnualMax(year) {
  const y = Math.trunc(Number(year));
  if (!Number.isFinite(y) || y < 2020) return RRSP_ANNUAL_MAX[2020];
  if (Object.prototype.hasOwnProperty.call(RRSP_ANNUAL_MAX, y)) {
    return RRSP_ANNUAL_MAX[y];
  }
  const latestYear = Math.max(...Object.keys(RRSP_ANNUAL_MAX).map(Number));
  return y > latestYear ? RRSP_ANNUAL_MAX[latestYear] : RRSP_ANNUAL_MAX[2020];
}

/**
 * Computes the CRA RRSP first-60-days contribution deadline (YYYY-MM-DD) for a given tax year.
 * It is the 60th calendar day of (taxYear + 1), rolled forward to Monday if it falls on a weekend.
 */
export function getRrspFirst60DaysDeadline(taxYear) {
  const y = Math.trunc(Number(taxYear));
  if (!Number.isFinite(y) || y < 2000) return "";
  // Jan 1 is day 1; day 60 is Jan 1 + 59 days in UTC.
  const d = new Date(Date.UTC(y + 1, 0, 1 + 59));
  const dow = d.getUTCDay();
  if (dow === 6) d.setUTCDate(d.getUTCDate() + 2); // Saturday -> Monday
  else if (dow === 0) d.setUTCDate(d.getUTCDate() + 1); // Sunday -> Monday
  return d.toISOString().slice(0, 10);
}

/**
 * Infers whether a brokerage account label corresponds to TFSA, RRSP, or FHSA.
 * Supports English and French CRA labels (CELI, REER, CELIAPP).
 * Returns "tfsa" | "rrsp" | "fhsa" | null.
 */
export function inferRegisteredAccountType(accountLabel) {
  const s = String(accountLabel || "").trim().toUpperCase();
  if (!s) return null;
  if (/\b(FHSA|CELIAPP|FIRST\s*HOME)\b/.test(s)) return "fhsa";
  if (/\b(TFSA|CELI|TAX[\s-]*FREE)\b/.test(s)) return "tfsa";
  if (/\b(RRSP|REER|SPOUSAL\s*RRSP|GROUP\s*RRSP)\b/.test(s) && !/\b(RRIF|LIRA|LIF|LRSP)\b/.test(s)) {
    return "rrsp";
  }
  return null;
}

/**
 * Returns default configuration for the room tracker.
 */
export function defaultRoomTrackerConfig(currentYear = new Date().getFullYear()) {
  const y = Math.trunc(Number(currentYear)) || 2026;
  return {
    tfsa: {
      jan1RoomOverride: null, // CRA My Account Jan 1 room for selected year (most accurate)
      birthYear: 1995,
      residencyYear: 2018,
      priorContributions: 0, // Lifetime contributions before selected taxYear
      priorWithdrawals: 0, // Lifetime withdrawals before selected taxYear
    },
    rrsp: {
      noaDeductionLimitOverride: null, // CRA Notice of Assessment deduction limit for selected year
      priorYearEarnedIncome: 0,
      pensionAdjustment: 0,
      unusedCarryforward: 0,
    },
    fhsa: {
      openedYear: null, // null = not opened yet, or integer >= 2023
      priorContributions: 0, // Total contributions made in years before selected taxYear (fallback if not logged)
      priorYearCarryforwardOverride: null, // Optional exact carryforward from CRA NOA (capped at $8,000)
    },
    defaultYear: y,
  };
}

/**
 * Validates and normalizes a single contribution/withdrawal ledger entry.
 */
export function validateRoomEntry(raw) {
  if (!raw || typeof raw !== "object") {
    return { valid: false, error: "Entry must be an object." };
  }
  const account = String(raw.account || "").trim().toLowerCase();
  if (!ROOM_ACCOUNT_TYPES.includes(account)) {
    return { valid: false, error: "Account must be tfsa, rrsp, or fhsa." };
  }
  const type = String(raw.type || "").trim().toLowerCase();
  if (type !== "contribution" && type !== "withdrawal") {
    return { valid: false, error: "Entry type must be contribution or withdrawal." };
  }
  const parsedDate = parseEntryYear(raw.date);
  if (!parsedDate) {
    return { valid: false, error: "Date must be in YYYY-MM-DD format." };
  }
  const amount = Number(raw.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { valid: false, error: "Amount must be a positive number." };
  }
  const forPriorTaxYear = account === "rrsp" && type === "contribution" && Boolean(raw.forPriorTaxYear);
  return {
    valid: true,
    entry: {
      id: String(raw.id || "").trim() || `rm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      account,
      type,
      date: parsedDate.iso,
      amount: round2(amount),
      note: String(raw.note || "").trim().slice(0, 120),
      forPriorTaxYear,
    },
  };
}

/**
 * Determines which tax year an entry applies to.
 * For RRSP contributions marked `forPriorTaxYear` in Jan–Mar, attributes to (calendarYear - 1).
 */
export function getEffectiveTaxYear(entry) {
  const parsed = parseEntryYear(entry?.date);
  if (!parsed) return null;
  if (entry.account === "rrsp" && entry.type === "contribution" && entry.forPriorTaxYear && parsed.month <= 3) {
    return parsed.year - 1;
  }
  return parsed.year;
}

function classifyRoomStatus(availableRoom, contributed, excess) {
  if (excess > 0) return "over_limit";
  if (availableRoom <= 0) return contributed > 0 ? "over_limit" : "ok";
  const pct = (contributed / availableRoom) * 100;
  if (pct >= NEAR_LIMIT_UTILIZATION_PCT) return "near_limit";
  return "ok";
}

/**
 * Computes TFSA contribution room for `taxYear`.
 */
export function computeTfsaRoom(profile = {}, entries = [], taxYear = new Date().getFullYear()) {
  const y = Math.trunc(Number(taxYear)) || 2026;
  const tfsaEntries = (Array.isArray(entries) ? entries : []).filter((e) => e && e.account === "tfsa");

  const jan1Override = nullableNonNegNum(profile.jan1RoomOverride);
  const usingOverride = jan1Override !== null;

  let startYear = null;
  let lifetimeLimitAccrued = 0;
  let jan1AvailableRoom = 0;

  if (usingOverride) {
    jan1AvailableRoom = jan1Override;
  } else {
    const birthYear = Math.trunc(Number(profile.birthYear));
    const residencyYear = Math.trunc(Number(profile.residencyYear));
    const eligibleYear18 = Number.isFinite(birthYear) && birthYear > 1900 ? birthYear + 18 : TFSA_FIRST_YEAR;
    const resYear = Number.isFinite(residencyYear) && residencyYear > 1900 ? residencyYear : TFSA_FIRST_YEAR;
    startYear = Math.max(TFSA_FIRST_YEAR, eligibleYear18, resYear);

    if (startYear <= y) {
      for (let yr = startYear; yr <= y; yr++) {
        lifetimeLimitAccrued += getTfsaAnnualLimit(yr);
      }
    }

    const loggedPriorContrib = tfsaEntries
      .filter((e) => e.type === "contribution" && (parseEntryYear(e.date)?.year ?? 9999) < y)
      .reduce((acc, e) => acc + nonNegNum(e.amount), 0);
    const loggedPriorWithdraw = tfsaEntries
      .filter((e) => e.type === "withdrawal" && (parseEntryYear(e.date)?.year ?? 9999) < y)
      .reduce((acc, e) => acc + nonNegNum(e.amount), 0);

    const priorContrib = nonNegNum(profile.priorContributions) + loggedPriorContrib;
    const priorWithdraw = nonNegNum(profile.priorWithdrawals) + loggedPriorWithdraw;
    jan1AvailableRoom = round2(lifetimeLimitAccrued - priorContrib + priorWithdraw);
  }

  const contributedThisYear = round2(
    tfsaEntries
      .filter((e) => e.type === "contribution" && parseEntryYear(e.date)?.year === y)
      .reduce((acc, e) => acc + nonNegNum(e.amount), 0)
  );
  const withdrawnThisYear = round2(
    tfsaEntries
      .filter((e) => e.type === "withdrawal" && parseEntryYear(e.date)?.year === y)
      .reduce((acc, e) => acc + nonNegNum(e.amount), 0)
  );

  // CRA rule: current-year withdrawals do NOT restore room until Jan 1 of next year.
  const remainingRoom = round2(jan1AvailableRoom - contributedThisYear);
  const excessAmount = remainingRoom < 0 ? round2(Math.abs(remainingRoom)) : 0;
  const monthlyPenalty = round2(excessAmount * OVERCONTRIB_MONTHLY_PENALTY_RATE);
  const utilizationPct =
    jan1AvailableRoom > 0
      ? round2(Math.min(999, (contributedThisYear / jan1AvailableRoom) * 100))
      : contributedThisYear > 0
      ? 100
      : 0;
  const status = classifyRoomStatus(jan1AvailableRoom, contributedThisYear, excessAmount);

  return {
    account: "tfsa",
    taxYear: y,
    mode: usingOverride ? "cra_override" : "estimated",
    annualLimit: getTfsaAnnualLimit(y),
    eligibilityStartYear: startYear,
    lifetimeLimitAccrued: round2(lifetimeLimitAccrued),
    availableRoom: round2(jan1AvailableRoom),
    contributedThisYear,
    withdrawnThisYear,
    nextYearRestoredRoom: withdrawnThisYear,
    nextYearNewAnnualLimit: getTfsaAnnualLimit(y + 1),
    remainingRoom,
    excessAmount,
    monthlyPenalty,
    utilizationPct,
    status,
  };
}

/**
 * Computes RRSP deduction/contribution room for `taxYear`.
 */
export function computeRrspRoom(profile = {}, entries = [], taxYear = new Date().getFullYear()) {
  const y = Math.trunc(Number(taxYear)) || 2026;
  const rrspEntries = (Array.isArray(entries) ? entries : []).filter((e) => e && e.account === "rrsp");

  const noaOverride = nullableNonNegNum(profile.noaDeductionLimitOverride);
  const usingOverride = noaOverride !== null;
  const annualMax = getRrspAnnualMax(y);

  let newRoomEarned = 0;
  let availableRoom = 0;

  if (usingOverride) {
    availableRoom = noaOverride;
  } else {
    const earnedIncome = nonNegNum(profile.priorYearEarnedIncome);
    const pa = nonNegNum(profile.pensionAdjustment);
    const carryforward = nonNegNum(profile.unusedCarryforward);
    const grossNew = Math.min(round2(earnedIncome * RRSP_EARNED_INCOME_RATE), annualMax);
    newRoomEarned = round2(Math.max(0, grossNew - pa));
    availableRoom = round2(carryforward + newRoomEarned);
  }

  const contributedThisYear = round2(
    rrspEntries
      .filter((e) => e.type === "contribution" && getEffectiveTaxYear(e) === y)
      .reduce((acc, e) => acc + nonNegNum(e.amount), 0)
  );
  const first60DaysContributed = round2(
    rrspEntries
      .filter((e) => e.type === "contribution" && e.forPriorTaxYear && getEffectiveTaxYear(e) === y)
      .reduce((acc, e) => acc + nonNegNum(e.amount), 0)
  );
  const withdrawnThisYear = round2(
    rrspEntries
      .filter((e) => e.type === "withdrawal" && parseEntryYear(e.date)?.year === y)
      .reduce((acc, e) => acc + nonNegNum(e.amount), 0)
  );

  const remainingRoom = round2(availableRoom - contributedThisYear);
  const rawOverContribution = remainingRoom < 0 ? round2(Math.abs(remainingRoom)) : 0;
  const bufferUsed = round2(Math.min(rawOverContribution, RRSP_OVERCONTRIB_BUFFER));
  const taxableExcess = round2(Math.max(0, rawOverContribution - RRSP_OVERCONTRIB_BUFFER));
  const monthlyPenalty = round2(taxableExcess * OVERCONTRIB_MONTHLY_PENALTY_RATE);
  const utilizationPct =
    availableRoom > 0
      ? round2(Math.min(999, (contributedThisYear / availableRoom) * 100))
      : contributedThisYear > 0
      ? 100
      : 0;

  let status = classifyRoomStatus(availableRoom, contributedThisYear, rawOverContribution);
  if (rawOverContribution > 0 && taxableExcess === 0) {
    status = "near_limit"; // Within $2,000 lifetime cushion (no 1% penalty yet, but non-deductible)
  }

  return {
    account: "rrsp",
    taxYear: y,
    mode: usingOverride ? "cra_override" : "estimated",
    annualMax,
    newRoomEarned,
    availableRoom: round2(availableRoom),
    contributedThisYear,
    first60DaysContributed,
    withdrawnThisYear,
    remainingRoom,
    rawOverContribution,
    bufferLimit: RRSP_OVERCONTRIB_BUFFER,
    bufferUsed,
    excessAmount: taxableExcess,
    monthlyPenalty,
    first60DaysDeadline: getRrspFirst60DaysDeadline(y),
    utilizationPct,
    status,
  };
}

/**
 * Computes FHSA contribution room for `taxYear`, enforcing the $8,000 annual limit,
 * $8,000 carryforward cap ($16,000 max in a single year), and $40,000 lifetime limit.
 */
export function computeFhsaRoom(profile = {}, entries = [], taxYear = new Date().getFullYear()) {
  const y = Math.trunc(Number(taxYear)) || 2026;
  const fhsaEntries = (Array.isArray(entries) ? entries : []).filter((e) => e && e.account === "fhsa");

  const rawOpened = profile.openedYear === "" || profile.openedYear == null ? null : Math.trunc(Number(profile.openedYear));
  const openedYear =
    rawOpened !== null && Number.isFinite(rawOpened) && rawOpened >= FHSA_FIRST_YEAR ? rawOpened : null;

  if (openedYear === null || openedYear > y) {
    return {
      account: "fhsa",
      taxYear: y,
      openedYear,
      closureYear: openedYear ? openedYear + FHSA_MAX_PARTICIPATION_YEARS : null,
      annualLimit: FHSA_ANNUAL_LIMIT,
      carryforwardRoom: 0,
      availableRoom: 0,
      contributedThisYear: 0,
      withdrawnThisYear: 0,
      lifetimeContributed: 0,
      lifetimeLimit: FHSA_LIFETIME_LIMIT,
      lifetimeRemaining: FHSA_LIFETIME_LIMIT,
      remainingRoom: 0,
      excessAmount: 0,
      monthlyPenalty: 0,
      utilizationPct: 0,
      status: "not_opened",
    };
  }

  // Group logged contributions by calendar year
  const contribByYear = new Map();
  for (const e of fhsaEntries) {
    if (e.type !== "contribution") continue;
    const yr = parseEntryYear(e.date)?.year;
    if (!yr) continue;
    contribByYear.set(yr, round2((contribByYear.get(yr) || 0) + nonNegNum(e.amount)));
  }

  const carryOverride = nullableNonNegNum(profile.priorYearCarryforwardOverride);
  const manualPriorContrib = nonNegNum(profile.priorContributions);
  const loggedPriorContrib = Array.from(contribByYear.entries())
    .filter(([yr]) => yr >= openedYear && yr < y)
    .reduce((acc, [, amt]) => acc + amt, 0);

  let carryforwardIntoYear = 0;
  let lifetimeBeforeYear = 0;

  if (carryOverride !== null) {
    carryforwardIntoYear = round2(Math.min(FHSA_CARRYFORWARD_CAP, carryOverride));
    lifetimeBeforeYear = round2(manualPriorContrib + loggedPriorContrib);
  } else {
    // Year-by-year CRA carryforward simulation from openedYear to y - 1
    let carry = 0;
    let lifetime = 0;
    // If user entered manualPriorContrib without per-year logs, distribute it across prior years sequentially
    let unallocatedManualPrior = manualPriorContrib;
    for (let yr = openedYear; yr < y; yr++) {
      const lifetimeLeft = Math.max(0, FHSA_LIFETIME_LIMIT - lifetime);
      const yrRoom = Math.min(FHSA_ANNUAL_LIMIT + carry, lifetimeLeft);
      const logged = contribByYear.get(yr) || 0;
      const allocManual = Math.min(unallocatedManualPrior, Math.max(0, yrRoom - logged));
      unallocatedManualPrior = round2(Math.max(0, unallocatedManualPrior - allocManual));
      const yrContrib = round2(logged + allocManual);
      lifetime = round2(lifetime + yrContrib);
      const unused = Math.max(0, yrRoom - yrContrib);
      carry = round2(Math.min(FHSA_CARRYFORWARD_CAP, unused));
    }
    if (unallocatedManualPrior > 0) {
      lifetime = round2(lifetime + unallocatedManualPrior);
    }
    carryforwardIntoYear = openedYear === y ? 0 : carry;
    lifetimeBeforeYear = lifetime;
  }

  const lifetimeRemainingBeforeYear = round2(Math.max(0, FHSA_LIFETIME_LIMIT - lifetimeBeforeYear));
  const availableRoom = round2(Math.min(FHSA_ANNUAL_LIMIT + carryforwardIntoYear, lifetimeRemainingBeforeYear));

  const contributedThisYear = round2(contribByYear.get(y) || 0);
  const withdrawnThisYear = round2(
    fhsaEntries
      .filter((e) => e.type === "withdrawal" && parseEntryYear(e.date)?.year === y)
      .reduce((acc, e) => acc + nonNegNum(e.amount), 0)
  );

  const lifetimeContributed = round2(lifetimeBeforeYear + contributedThisYear);
  const lifetimeRemaining = round2(Math.max(0, FHSA_LIFETIME_LIMIT - lifetimeContributed));
  const remainingRoom = round2(availableRoom - contributedThisYear);
  const excessAmount = remainingRoom < 0 ? round2(Math.abs(remainingRoom)) : 0;
  const monthlyPenalty = round2(excessAmount * OVERCONTRIB_MONTHLY_PENALTY_RATE);
  const utilizationPct =
    availableRoom > 0
      ? round2(Math.min(999, (contributedThisYear / availableRoom) * 100))
      : contributedThisYear > 0
      ? 100
      : 0;
  const status = classifyRoomStatus(availableRoom, contributedThisYear, excessAmount);

  return {
    account: "fhsa",
    taxYear: y,
    openedYear,
    closureYear: openedYear + FHSA_MAX_PARTICIPATION_YEARS,
    annualLimit: FHSA_ANNUAL_LIMIT,
    carryforwardRoom: carryforwardIntoYear,
    availableRoom,
    contributedThisYear,
    withdrawnThisYear,
    lifetimeContributed,
    lifetimeLimit: FHSA_LIFETIME_LIMIT,
    lifetimeRemaining,
    remainingRoom,
    excessAmount,
    monthlyPenalty,
    utilizationPct,
    status,
  };
}

/**
 * Summarizes Trade Coach synced buy activity in registered accounts for `taxYear`
 * as a non-binding cross-check (buys inside an account may come from existing cash
 * or dividends, so this never auto-modifies the official contribution ledger).
 */
export function estimateRegisteredActivityFromSyncedTrades(
  syncedTrades = [],
  taxYear = new Date().getFullYear(),
  accountTypeOverrides = {}
) {
  const y = Math.trunc(Number(taxYear)) || 2026;
  const summary = {
    tfsa: { buyVolume: 0, buyCount: 0, accounts: new Set() },
    rrsp: { buyVolume: 0, buyCount: 0, accounts: new Set() },
    fhsa: { buyVolume: 0, buyCount: 0, accounts: new Set() },
  };

  for (const fill of Array.isArray(syncedTrades) ? syncedTrades : []) {
    if (!fill) continue;
    const parsed = parseEntryYear(fill.executed_at);
    if (!parsed || parsed.year !== y) continue;
    const side = String(fill.side || "").toLowerCase();
    if (side !== "buy") continue;

    const label = String(fill.account_label || "").trim();
    const overrideKind = accountTypeOverrides?.[label];
    const kind = ROOM_ACCOUNT_TYPES.includes(overrideKind)
      ? overrideKind
      : inferRegisteredAccountType(label);
    if (!kind || !summary[kind]) continue;

    const notional = nonNegNum(Number(fill.quantity) * Number(fill.price));
    summary[kind].buyVolume = round2(summary[kind].buyVolume + notional);
    summary[kind].buyCount += 1;
    if (label) summary[kind].accounts.add(label);
  }

  return {
    tfsa: {
      buyVolume: summary.tfsa.buyVolume,
      buyCount: summary.tfsa.buyCount,
      accounts: Array.from(summary.tfsa.accounts),
    },
    rrsp: {
      buyVolume: summary.rrsp.buyVolume,
      buyCount: summary.rrsp.buyCount,
      accounts: Array.from(summary.rrsp.accounts),
    },
    fhsa: {
      buyVolume: summary.fhsa.buyVolume,
      buyCount: summary.fhsa.buyCount,
      accounts: Array.from(summary.fhsa.accounts),
    },
  };
}

/**
 * Computes the complete TFSA / RRSP / FHSA contribution room report and alerts for `taxYear`.
 */
export function computeAllRooms(
  config = {},
  entries = [],
  syncedTrades = [],
  taxYear = new Date().getFullYear(),
  accountTypeOverrides = {}
) {
  const y = Math.trunc(Number(taxYear)) || 2026;
  const tfsa = computeTfsaRoom(config?.tfsa || {}, entries, y);
  const rrsp = computeRrspRoom(config?.rrsp || {}, entries, y);
  const fhsa = computeFhsaRoom(config?.fhsa || {}, entries, y);
  const tradeHints = estimateRegisteredActivityFromSyncedTrades(syncedTrades, y, accountTypeOverrides);

  const accounts = [tfsa, rrsp, fhsa];
  const overLimitAccounts = accounts.filter((a) => a.status === "over_limit").map((a) => a.account);
  const nearLimitAccounts = accounts.filter((a) => a.status === "near_limit").map((a) => a.account);

  const totals = {
    totalAvailableRoom: round2(accounts.reduce((s, a) => s + Math.max(0, a.availableRoom), 0)),
    totalContributedThisYear: round2(accounts.reduce((s, a) => s + a.contributedThisYear, 0)),
    totalRemainingRoom: round2(accounts.reduce((s, a) => s + Math.max(0, a.remainingRoom), 0)),
    totalExcess: round2(accounts.reduce((s, a) => s + a.excessAmount, 0)),
    totalMonthlyPenalty: round2(accounts.reduce((s, a) => s + a.monthlyPenalty, 0)),
    overLimitAccounts,
    nearLimitAccounts,
  };

  const alerts = [];
  if (tfsa.excessAmount > 0) {
    alerts.push({
      severity: "critical",
      account: "tfsa",
      code: "tfsa_over_limit",
      amount: tfsa.excessAmount,
      monthlyPenalty: tfsa.monthlyPenalty,
    });
  } else if (tfsa.status === "near_limit") {
    alerts.push({
      severity: "warn",
      account: "tfsa",
      code: "tfsa_near_limit",
      remaining: tfsa.remainingRoom,
    });
  }

  if (tfsa.withdrawnThisYear > 0) {
    alerts.push({
      severity: "info",
      account: "tfsa",
      code: "tfsa_withdrawal_next_year",
      amount: tfsa.withdrawnThisYear,
      restoreYear: y + 1,
    });
  }

  if (rrsp.excessAmount > 0) {
    alerts.push({
      severity: "critical",
      account: "rrsp",
      code: "rrsp_over_limit",
      amount: rrsp.excessAmount,
      monthlyPenalty: rrsp.monthlyPenalty,
    });
  } else if (rrsp.rawOverContribution > 0 && rrsp.excessAmount === 0) {
    alerts.push({
      severity: "warn",
      account: "rrsp",
      code: "rrsp_in_buffer",
      amount: rrsp.rawOverContribution,
    });
  } else if (rrsp.status === "near_limit") {
    alerts.push({
      severity: "warn",
      account: "rrsp",
      code: "rrsp_near_limit",
      remaining: rrsp.remainingRoom,
    });
  }

  if (fhsa.excessAmount > 0) {
    alerts.push({
      severity: "critical",
      account: "fhsa",
      code: "fhsa_over_limit",
      amount: fhsa.excessAmount,
      monthlyPenalty: fhsa.monthlyPenalty,
    });
  } else if (fhsa.status === "near_limit") {
    alerts.push({
      severity: "warn",
      account: "fhsa",
      code: "fhsa_near_limit",
      remaining: fhsa.remainingRoom,
    });
  }

  for (const acc of ROOM_ACCOUNT_TYPES) {
    const roomObj = acc === "tfsa" ? tfsa : acc === "rrsp" ? rrsp : fhsa;
    if (tradeHints[acc].buyCount > 0 && roomObj.contributedThisYear === 0) {
      alerts.push({
        severity: "info",
        account: acc,
        code: "synced_buys_unlogged",
        buyCount: tradeHints[acc].buyCount,
        buyVolume: tradeHints[acc].buyVolume,
      });
    }
  }

  return {
    taxYear: y,
    tfsa,
    rrsp,
    fhsa,
    tradeHints,
    totals,
    alerts,
  };
}

/**
 * Exports the contribution room summary and ledger entries for `taxYear` as RFC-4180 CSV.
 */
export function buildRoomCsv(report, entries = []) {
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const lines = [
    "section,account,tax_year,date,type,amount_cad,available_room_cad,contributed_cad,remaining_room_cad,excess_cad,monthly_penalty_cad,note",
  ];
  const y = report?.taxYear || "";
  for (const acc of ROOM_ACCOUNT_TYPES) {
    const r = report?.[acc];
    if (!r) continue;
    lines.push(
      [
        "summary",
        acc.toUpperCase(),
        y,
        "",
        r.status,
        "",
        r.availableRoom.toFixed(2),
        r.contributedThisYear.toFixed(2),
        r.remainingRoom.toFixed(2),
        r.excessAmount.toFixed(2),
        r.monthlyPenalty.toFixed(2),
        "",
      ].join(",")
    );
  }
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e) continue;
    lines.push(
      [
        "entry",
        String(e.account || "").toUpperCase(),
        getEffectiveTaxYear(e) || "",
        e.date || "",
        e.type || "",
        Number(e.amount || 0).toFixed(2),
        "",
        "",
        "",
        "",
        "",
        q(e.note || ""),
      ].join(",")
    );
  }
  return lines.join("\n");
}
