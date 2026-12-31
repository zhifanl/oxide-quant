import test from "node:test";
import assert from "node:assert/strict";
import {
  canAccessWheelLab,
  fetchBillingStatus,
  fetchServerEntitlement,
  getEffectiveMembership,
  getUserMembershipTier,
  hasActiveTerminalAccess,
  hasPaidMembership,
  hashMemberAccessCode,
  normalizeServerEntitlement,
  openStripeBillingPortal,
  redeemMemberAccessCode,
  startStripeCheckout,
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

  const expiredPaidEnt = { tier: "member", status: "active", paid_expires_at: "2026-12-01T00:00:00Z" };
  assert.equal(normalizeServerEntitlement(expiredPaidEnt, NOW).status, "expired");
  assert.equal(hasPaidMembership(user, expiredPaidEnt, NOW), false);

  const foundingEnt = { tier: "founding", status: "active", invite_quota: 2 };
  const normFounding = normalizeServerEntitlement(foundingEnt, NOW);
  assert.equal(normFounding.tier, "founding");
  assert.equal(normFounding.active, true);
  assert.equal(normFounding.paidExpiresAt, null);

  const guestEnt = { tier: "guest", status: "inactive" };
  assert.equal(normalizeServerEntitlement(guestEnt, NOW).tier, "guest");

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
  assert.equal(await hashMemberAccessCode("   "), "");
  assert.equal(await fetchServerEntitlement(null), null);
  assert.equal((await redeemMemberAccessCode("OXQ-CLUB-2027", null)).error, "authentication_required");
});

test("membership client helpers handle Supabase entitlement queries, access-code redemption, and Stripe billing APIs", async () => {
  // fetchServerEntitlement: valid session, missing session, error, and thrown exception
  const mockSbOk = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" }, access_token: "tok_1" } } }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { user_id: "u1", tier: "member", status: "active" }, error: null }),
        }),
      }),
    }),
    rpc: async () => ({ data: { ok: true, tier: "trial", status: "trialing" }, error: null }),
  };
  const fetched = await fetchServerEntitlement(mockSbOk);
  assert.equal(fetched.tier, "member");

  const mockSbNoSession = { auth: { getSession: async () => ({ data: { session: null } }) } };
  assert.equal(await fetchServerEntitlement(mockSbNoSession), null);

  const mockSbErr = {
    auth: { getSession: async () => { throw new Error("boom"); } },
    rpc: async () => ({ data: null, error: { message: "rpc_boom" } }),
  };
  assert.equal(await fetchServerEntitlement(mockSbErr), null);

  // redeemMemberAccessCode: empty, ok, rpc error, rejected code, and exception
  assert.equal((await redeemMemberAccessCode("", mockSbOk)).error, "invalid_code");
  assert.equal((await redeemMemberAccessCode("OXQ-1234", mockSbOk)).ok, true);
  assert.equal((await redeemMemberAccessCode("OXQ-1234", mockSbErr)).error, "rpc_boom");
  const mockSbRejected = { rpc: async () => ({ data: { ok: false, error: "code_expired" }, error: null }) };
  assert.equal((await redeemMemberAccessCode("OXQ-1234", mockSbRejected)).error, "code_expired");
  const mockSbThrow = { rpc: async () => { throw new Error("net"); } };
  assert.equal((await redeemMemberAccessCode("OXQ-1234", mockSbThrow)).error, "redeem_network_error");

  // fetchBillingStatus: ok, non-ok, network error
  const stOk = await fetchBillingStatus(async () => new Response(JSON.stringify({ checkout_enabled: true }), { status: 200 }));
  assert.equal(stOk.checkout_enabled, true);
  assert.equal(await fetchBillingStatus(async () => new Response("err", { status: 500 })), null);
  assert.equal(await fetchBillingStatus(async () => { throw new Error("offline"); }), null);

  // startStripeCheckout: no sb, no session, ok, error, network error
  assert.equal((await startStripeCheckout("member_annual", null)).error, "authentication_required");
  assert.equal((await startStripeCheckout("member_annual", mockSbNoSession)).error, "authentication_required");
  const ckOk = await startStripeCheckout(
    "member_annual",
    mockSbOk,
    async () => new Response(JSON.stringify({ checkout_url: "https://pay.invalid/cs_1", session_id: "cs_1" }), { status: 200 })
  );
  assert.equal(ckOk.ok, true);
  assert.equal(ckOk.checkout_url, "https://pay.invalid/cs_1");
  const ckErr = await startStripeCheckout(
    "member_annual",
    mockSbOk,
    async () => new Response(JSON.stringify({ error: "already_active_member" }), { status: 409 })
  );
  assert.equal(ckErr.error, "already_active_member");
  const ckBadJson = await startStripeCheckout(
    "member_annual",
    mockSbOk,
    async () => new Response("not-json", { status: 502 })
  );
  assert.equal(ckBadJson.error, "checkout_failed");
  const ckNet = await startStripeCheckout("member_annual", mockSbOk, async () => { throw new Error("net"); });
  assert.equal(ckNet.error, "checkout_network_error");

  // openStripeBillingPortal: no sb, no session, ok, error, non-JSON, network error
  assert.equal((await openStripeBillingPortal(null)).error, "authentication_required");
  assert.equal((await openStripeBillingPortal(mockSbNoSession)).error, "authentication_required");
  const pOk = await openStripeBillingPortal(
    mockSbOk,
    async () => new Response(JSON.stringify({ portal_url: "https://portal.invalid/s_1" }), { status: 200 })
  );
  assert.equal(pOk.ok, true);
  assert.equal(pOk.portal_url, "https://portal.invalid/s_1");
  const pErr = await openStripeBillingPortal(
    mockSbOk,
    async () => new Response(JSON.stringify({ error: "no_billing_customer" }), { status: 404 })
  );
  assert.equal(pErr.error, "no_billing_customer");
  const pBadJson = await openStripeBillingPortal(
    mockSbOk,
    async () => new Response("not-json", { status: 502 })
  );
  assert.equal(pBadJson.error, "portal_failed");
  const pNet = await openStripeBillingPortal(mockSbOk, async () => { throw new Error("net"); });
  assert.equal(pNet.error, "portal_network_error");
});
