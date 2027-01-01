import test from "node:test";
import assert from "node:assert/strict";
import {
  FREE_ALERT_QUOTA,
  MEMBER_LOCK_SURFACES,
  getAlertQuotaStatus,
  getMemberLockSpec,
  isMemberFeatureUnlocked,
  isRouteMemberGated,
  memberLockSurfaceForRoute,
  renderGoldLockBadgeHtml,
  renderGoldLockCardHtml,
} from "../web/src/services/memberLocks.js";
import { buildMemberHoldingsOverlay } from "../web/src/services/morningBrief.js";

const NOW = Date.parse("2026-12-31T14:00:00Z");

test("isMemberFeatureUnlocked unlocks active member/trial/founding and locks guest/expired/revoked", () => {
  assert.equal(isMemberFeatureUnlocked(null, null, NOW), false);
  assert.equal(isMemberFeatureUnlocked({ id: "u1" }, { tier: "guest", active: false }, NOW), false);
  assert.equal(isMemberFeatureUnlocked({ id: "u1" }, { tier: "member", status: "revoked", active: false }, NOW), false);
  assert.equal(
    isMemberFeatureUnlocked(
      { id: "u1" },
      { tier: "trial", status: "trialing", trial_expires_at: "2027-01-13T12:00:00Z", active: true },
      NOW
    ),
    true
  );
  assert.equal(
    isMemberFeatureUnlocked(
      { id: "u1" },
      { tier: "trial", status: "trialing", trial_expires_at: "2026-12-20T12:00:00Z", active: false },
      NOW
    ),
    false
  );
  assert.equal(
    isMemberFeatureUnlocked({ id: "u1" }, { tier: "member", status: "active", active: true }, NOW),
    true
  );
  assert.equal(
    isMemberFeatureUnlocked({ id: "u1" }, { tier: "founding", status: "active", active: true }, NOW),
    true
  );
});

test("all 6 member lock surfaces render bilingual EN/zh gold-lock cards with explicit sample labels and membership CTA", () => {
  const keys = [
    "coach_deep_audit",
    "morning_brief_holdings",
    "institutional_audit_full",
    "institutions_13f",
    "investor_research",
    "alerts_quota",
  ];
  assert.deepEqual(Object.keys(MEMBER_LOCK_SURFACES).sort(), [...keys].sort());

  for (const key of keys) {
    const enSpec = getMemberLockSpec(key, "en");
    const zhSpec = getMemberLockSpec(key, "zh");

    assert.equal(enSpec.key, key);
    assert.equal(zhSpec.key, key);
    assert.match(enSpec.sampleTag, /sample/i);
    assert.match(zhSpec.sampleTag, /示例/);
    assert.ok(enSpec.sampleMetrics.length >= 3);
    assert.ok(enSpec.sampleRows.length >= 1);

    const htmlEn = renderGoldLockCardHtml(key, { lang: "en", ctaHref: "./membership" });
    assert.match(htmlEn, /gold-lock-surface/);
    assert.match(htmlEn, /gold-lock-preview-blur/);
    assert.match(htmlEn, /gold-lock-badge/);
    assert.match(htmlEn, /data-route="membership"/);
    assert.match(htmlEn, /href="\.\/membership"/);
    assert.match(htmlEn, /#ic-lock/);
    assert.match(htmlEn, /#ic-unlock/);
    assert.match(htmlEn, /SAMPLE PREVIEW/i);
    // Zero root-relative href="/..."
    assert.doesNotMatch(htmlEn, /href="\/membership"/);

    const htmlZh = renderGoldLockCardHtml(key, {
      lang: "zh",
      ctaHref: "./membership",
      compact: true,
    });
    assert.match(htmlZh, /gold-lock-surface compact/);
    assert.match(htmlZh, /示例预览/);
    assert.match(htmlZh, /data-route="membership"/);
  }

  // Fallback surface key defaults cleanly
  const fallback = getMemberLockSpec("unknown_key", "en");
  assert.equal(fallback.key, "coach_deep_audit");
});

test("renderGoldLockBadgeHtml supports both standard and compact tab badges in EN and zh", () => {
  const stdEn = renderGoldLockBadgeHtml("en");
  assert.match(stdEn, /gold-lock-badge/);
  assert.match(stdEn, /MEMBER/);

  const stdZh = renderGoldLockBadgeHtml("zh");
  assert.match(stdZh, /会员专属/);

  const cmpEn = renderGoldLockBadgeHtml("en", { compact: true });
  assert.match(cmpEn, /gold-lock-tab-badge/);
  assert.match(cmpEn, /Member-only feature/);

  const cmpZh = renderGoldLockBadgeHtml("zh", { compact: true });
  assert.match(cmpZh, /会员专属功能/);
});

test("getAlertQuotaStatus enforces FREE_ALERT_QUOTA = 3 for non-members and unlimited for active members", () => {
  assert.equal(FREE_ALERT_QUOTA, 3);
  const alerts = [
    { id: "1", symbol: "NVDA", is_active: true },
    { id: "2", symbol: "AAPL", is_active: true },
    { id: "3", symbol: "MSFT", is_active: true },
    { id: "4", symbol: "TSLA", is_active: true },
    { id: "5", symbol: "META", is_active: false },
  ];

  const guestTwo = getAlertQuotaStatus(alerts.slice(0, 2), null, null, NOW);
  assert.equal(guestTwo.unlocked, false);
  assert.equal(guestTwo.limit, 3);
  assert.equal(guestTwo.activeCount, 2);
  assert.equal(guestTwo.remaining, 1);
  assert.equal(guestTwo.exceeded, false);
  assert.equal(guestTwo.lockedCount, 0);

  const guestFour = getAlertQuotaStatus(alerts, null, null, NOW);
  assert.equal(guestFour.unlocked, false);
  assert.equal(guestFour.activeCount, 4);
  assert.equal(guestFour.totalCount, 5);
  assert.equal(guestFour.remaining, 0);
  assert.equal(guestFour.exceeded, true);
  assert.equal(guestFour.lockedCount, 1);

  const memberFour = getAlertQuotaStatus(
    alerts,
    { id: "u1" },
    { tier: "member", status: "active", active: true },
    NOW
  );
  assert.equal(memberFour.unlocked, true);
  assert.equal(memberFour.limit, Infinity);
  assert.equal(memberFour.remaining, Infinity);
  assert.equal(memberFour.exceeded, false);
  assert.equal(memberFour.lockedCount, 0);

  const emptyGuest = getAlertQuotaStatus(null, null, null, NOW);
  assert.equal(emptyGuest.activeCount, 0);
  assert.equal(emptyGuest.remaining, 3);
});

test("buildMemberHoldingsOverlay aggregates real holdings, 1D P&L impact, and 7D catalysts", () => {
  const quotes = new Map([
    [
      "NVDA",
      {
        last: 140,
        change_pct: 2.5,
        next_earnings_date: "2027-01-03",
      },
    ],
    [
      "MSFT",
      {
        last: 420,
        extended_last: 428.4,
        extended_change_pct: 2.0,
        div_ex_date: "2027-01-05",
        dividend_yield_pct: 0.72,
      },
    ],
  ]);

  const overlay = buildMemberHoldingsOverlay({
    portfolioLots: [
      { symbol: "NVDA", shares: 10 },
      { symbol: "NVDA", shares: 5 },
      { symbol: "MSFT", shares: 2 },
      { symbol: "BAD", shares: -1 },
    ],
    quotesMap: quotes,
    referenceIso: "2026-12-31",
    horizonDays: 7,
  });

  assert.equal(overlay.holdingsCount, 2);
  assert.ok(overlay.totalMarketValue > 2900);
  assert.ok(overlay.estDailyPnl > 0);
  assert.ok(overlay.estDailyPct > 0);
  assert.equal(overlay.topMovers.length, 2);
  assert.equal(overlay.catalysts.length, 2);
  assert.equal(overlay.catalysts[0].symbol, "NVDA");
  assert.equal(overlay.catalysts[0].kind, "earnings");
  assert.equal(overlay.catalysts[1].symbol, "MSFT");
  assert.equal(overlay.catalysts[1].kind, "ex_div");

  const empty = buildMemberHoldingsOverlay({ portfolioLots: [], quotesMap: quotes });
  assert.equal(empty.holdingsCount, 0);
  assert.equal(empty.estDailyPct, null);
});

test("13F and stock research routes are member-gated, other routes are not", () => {
  assert.equal(memberLockSurfaceForRoute("institutions"), "institutions_13f");
  assert.equal(memberLockSurfaceForRoute("investor"), "investor_research");
  assert.equal(isRouteMemberGated("institutions"), true);
  assert.equal(isRouteMemberGated("investor"), true);
  assert.equal(isRouteMemberGated("home"), false);
  assert.equal(isRouteMemberGated("coach"), false);
  assert.equal(memberLockSurfaceForRoute("home"), null);
  assert.equal(memberLockSurfaceForRoute(null), null);

  const zh13f = getMemberLockSpec("institutions_13f", "zh");
  assert.match(zh13f.title, /机构 13F/);
  const zhStock = getMemberLockSpec("investor_research", "zh");
  assert.match(zhStock.title, /个股研究/);
});
