import test from "node:test";
import assert from "node:assert/strict";
import {
  canAccessWheelLab,
  fetchServerEntitlement,
  getEffectiveMembership,
  getUserMembershipTier,
  hasActiveTerminalAccess,
  hasPaidMembership,
  hashMemberAccessCode,
  normalizeServerEntitlement,
  redeemMemberAccessCode,
} from "../web/src/services/membership.js";

const NOW = Date.parse("2026-12-30T12:00:00Z");

test("membership entitlement gating blocks guests and requires explicit opt-in for Wheel Lab", () => {
  assert.equal(getUserMembershipTier(null), "guest");
  assert.equal(hasPaidMembership(null), false);
  assert.equal(canAccessWheelLab(null, true), false);

  const freeUser = { id: "u1", app_metadata: { membership_tier: "guest" } };
  assert.equal(hasPaidMembership(freeUser), false);
  assert.equal(canAccessWheelLab(freeUser, true), false);

  const memberUser = { id: "u2", app_metadata: { membership_tier: "member" } };
  assert.equal(getUserMembershipTier(memberUser), "member");
  assert.equal(hasPaidMembership(memberUser), true);
  // Even for paid members, Wheel Lab is hidden until explicitly opted in
  assert.equal(canAccessWheelLab(memberUser, false), false);
  assert.equal(canAccessWheelLab(memberUser, true), true);

  const foundingUser = { id: "u3", app_metadata: { membership_tier: "founding" } };
  assert.equal(hasPaidMembership(foundingUser), true);
  assert.equal(canAccessWheelLab(foundingUser, true), true);
});

test("server-side entitlement takes precedence and enforces 14-day trial expiry & Wheel Lab paid gate", async () => {
  const user = { id: "u4", app_metadata: { membership_tier: "guest" } };
  const trialEnt = {
    tier: "trial",
    status: "trialing",
    trial_expires_at: "2027-01-13T12:00:00Z",
    invite_quota: 0,
  };
  const effTrial = getEffectiveMembership(user, trialEnt, NOW);
  assert.equal(effTrial.tier, "trial");
  assert.equal(effTrial.trialDaysLeft, 14);
  assert.equal(hasActiveTerminalAccess(user, trialEnt, NOW), true);
  // Trial users have terminal access, but Wheel Lab still requires paid member/founding
  assert.equal(hasPaidMembership(user, trialEnt, NOW), false);
  assert.equal(canAccessWheelLab(user, true, trialEnt, NOW), false);

  const expiredEnt = {
    tier: "trial",
    status: "trialing",
    trial_expires_at: "2026-12-20T00:00:00Z",
  };
  assert.equal(hasActiveTerminalAccess(user, expiredEnt, NOW), false);
  assert.equal(normalizeServerEntitlement(expiredEnt, NOW).trialExpired, true);

  const paidEnt = { tier: "member", status: "active", invite_quota: 2 };
  assert.equal(hasPaidMembership(user, paidEnt, NOW), true);
  assert.equal(canAccessWheelLab(user, true, paidEnt, NOW), true);

  const revokedEnt = { tier: "member", status: "revoked" };
  const spoofedMember = { id: "u5", app_metadata: { membership_tier: "member" } };
  assert.equal(hasPaidMembership(spoofedMember, revokedEnt, NOW), false);

  // Client-writable user_metadata.membership_tier MUST NEVER grant paid access
  const selfSpoofedUser = { id: "u6", user_metadata: { membership_tier: "founding" } };
  assert.equal(getUserMembershipTier(selfSpoofedUser, null, NOW), "guest");
  assert.equal(hasPaidMembership(selfSpoofedUser, null, NOW), false);
  assert.equal(canAccessWheelLab(selfSpoofedUser, true, null, NOW), false);

  // past_due keeps grace access only if paid_expires_at is still in the future
  const pastDueExpired = { tier: "member", status: "past_due", paid_expires_at: "2026-12-01T00:00:00Z" };
  assert.equal(normalizeServerEntitlement(pastDueExpired, NOW).status, "past_due");
  assert.equal(hasPaidMembership(user, pastDueExpired, NOW), false);

  const pastDueGrace = { tier: "member", status: "past_due", paid_expires_at: "2027-01-15T00:00:00Z" };
  assert.equal(normalizeServerEntitlement(pastDueGrace, NOW).status, "past_due");
  assert.equal(hasPaidMembership(user, pastDueGrace, NOW), true);

  const h = await hashMemberAccessCode("OXQ-CLUB-2027");
  assert.equal(h.length, 64);
  assert.equal(await fetchServerEntitlement(null), null);
  assert.equal((await redeemMemberAccessCode("OXQ-CLUB-2027", null)).error, "authentication_required");
});
