import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TRIAL_DAYS,
  evaluateEntitlement,
  fetchUserEntitlementViaSupabase,
  hashAccessCode,
  lookupPerMemberCodeViaSupabase,
  redeemAccessCodeForUserViaSupabase,
} from "../cloudflare/entitlements.mjs";

const NOW = Date.parse("2026-12-30T12:00:00Z");

test("hashAccessCode returns deterministic 64-char SHA-256 hex digest and rejects empty/oversized input", async () => {
  assert.equal(await hashAccessCode(""), "");
  assert.equal(await hashAccessCode("   "), "");
  assert.equal(await hashAccessCode("x".repeat(200)), "");
  const h1 = await hashAccessCode("OXQ-FOUNDER-001");
  const h2 = await hashAccessCode("  OXQ-FOUNDER-001  ");
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.equal(DEFAULT_TRIAL_DAYS, 14);
});

test("evaluateEntitlement handles guest, active 14-day trial, expired trial, member, founding, and revoked states", () => {
  const guest = evaluateEntitlement(null, NOW);
  assert.equal(guest.tier, "guest");
  assert.equal(guest.active, false);
  assert.equal(guest.is_paid, false);

  const activeTrial = evaluateEntitlement(
    {
      tier: "trial",
      status: "trialing",
      trial_expires_at: "2027-01-13T12:00:00Z",
      invite_quota: 0,
    },
    NOW
  );
  assert.equal(activeTrial.tier, "trial");
  assert.equal(activeTrial.active, true);
  assert.equal(activeTrial.is_trial, true);
  assert.equal(activeTrial.is_paid, false);
  assert.equal(activeTrial.trial_days_left, 14);

  const expiredTrial = evaluateEntitlement(
    {
      tier: "trial",
      status: "trialing",
      trial_expires_at: "2026-12-29T12:00:00Z",
    },
    NOW
  );
  assert.equal(expiredTrial.tier, "guest");
  assert.equal(expiredTrial.status, "expired");
  assert.equal(expiredTrial.active, false);
  assert.equal(expiredTrial.trial_expired, true);

  const activeMember = evaluateEntitlement(
    {
      tier: "member",
      status: "active",
      paid_expires_at: "2027-12-30T12:00:00Z",
      invite_quota: 2,
    },
    NOW
  );
  assert.equal(activeMember.tier, "member");
  assert.equal(activeMember.active, true);
  assert.equal(activeMember.is_paid, true);
  assert.equal(activeMember.invite_quota, 2);

  const expiredMember = evaluateEntitlement(
    {
      tier: "member",
      status: "active",
      paid_expires_at: "2026-12-01T00:00:00Z",
    },
    NOW
  );
  assert.equal(expiredMember.tier, "guest");
  assert.equal(expiredMember.status, "expired");
  assert.equal(expiredMember.is_paid, false);

  const founding = evaluateEntitlement(
    { tier: "founding", status: "active", invite_quota: 2 },
    NOW
  );
  assert.equal(founding.tier, "founding");
  assert.equal(founding.active, true);
  assert.equal(founding.is_paid, true);

  const revoked = evaluateEntitlement(
    { tier: "member", status: "revoked" },
    NOW
  );
  assert.equal(revoked.tier, "guest");
  assert.equal(revoked.status, "revoked");
  assert.equal(revoked.active, false);

  const inactive = evaluateEntitlement({ tier: "guest", status: "expired" }, NOW);
  assert.equal(inactive.status, "expired");
  assert.equal(inactive.trial_expired, true);
});

test("lookupPerMemberCodeViaSupabase validates active, revoked, expired, exhausted, and unconfigured codes", async () => {
  const hash = await hashAccessCode("OXQ-ALPHA-01");
  assert.equal((await lookupPerMemberCodeViaSupabase("short", {})).reason, "invalid_code");
  assert.equal((await lookupPerMemberCodeViaSupabase(hash, {})).reason, "not_configured");

  const env = { SUPABASE_SERVICE_ROLE_KEY: "test_srk", SUPABASE_URL: "https://example.supabase.co" };
  const makeFetch = (rows, status = 200) => async () =>
    new Response(JSON.stringify(rows), { status, headers: { "Content-Type": "application/json" } });

  const ok = await lookupPerMemberCodeViaSupabase(
    hash,
    env,
    makeFetch([
      {
        code_hash: hash,
        code_prefix: "OXQ-ALPH",
        tier: "trial",
        trial_days: 14,
        max_redemptions: 1,
        redemption_count: 0,
        expires_at: "2027-02-01T00:00:00Z",
        revoked_at: null,
      },
    ]),
    NOW
  );
  assert.equal(ok.matched, true);
  assert.equal(ok.tier, "trial");
  assert.equal(ok.trial_days, 14);

  const rev = await lookupPerMemberCodeViaSupabase(
    hash,
    env,
    makeFetch([{ code_hash: hash, revoked_at: "2026-12-01T00:00:00Z", max_redemptions: 1, redemption_count: 0 }]),
    NOW
  );
  assert.equal(rev.matched, false);
  assert.equal(rev.reason, "code_revoked");

  const exp = await lookupPerMemberCodeViaSupabase(
    hash,
    env,
    makeFetch([{ code_hash: hash, expires_at: "2026-12-01T00:00:00Z", max_redemptions: 1, redemption_count: 0 }]),
    NOW
  );
  assert.equal(exp.reason, "code_expired");

  const exh = await lookupPerMemberCodeViaSupabase(
    hash,
    env,
    makeFetch([{ code_hash: hash, max_redemptions: 1, redemption_count: 1 }]),
    NOW
  );
  assert.equal(exh.reason, "code_exhausted");

  const miss = await lookupPerMemberCodeViaSupabase(hash, env, makeFetch([]), NOW);
  assert.equal(miss.reason, "not_found");

  const httpErr = await lookupPerMemberCodeViaSupabase(hash, env, makeFetch({}, 500), NOW);
  assert.equal(httpErr.reason, "upstream_http_500");

  const netErr = await lookupPerMemberCodeViaSupabase(
    hash,
    env,
    async () => {
      throw new Error("boom");
    },
    NOW
  );
  assert.equal(netErr.reason, "lookup_error");
});

test("fetchUserEntitlementViaSupabase and redeemAccessCodeForUserViaSupabase cover RLS JWT and error paths", async () => {
  const hash = await hashAccessCode("OXQ-MEMBER-99");
  const env = { SUPABASE_URL: "https://example.supabase.co" };

  assert.equal((await fetchUserEntitlementViaSupabase("", "", env)).tier, "guest");
  assert.equal((await fetchUserEntitlementViaSupabase("u1", "", env)).tier, "guest");

  const ent = await fetchUserEntitlementViaSupabase(
    "u1",
    "jwt_token",
    env,
    async () =>
      new Response(
        JSON.stringify([{ user_id: "u1", tier: "trial", status: "trialing", trial_expires_at: "2027-01-09T12:00:00Z" }]),
        { status: 200 }
      ),
    NOW
  );
  assert.equal(ent.tier, "trial");
  assert.equal(ent.trial_days_left, 10);

  const entErr = await fetchUserEntitlementViaSupabase(
    "u1",
    "jwt_token",
    env,
    async () => new Response("err", { status: 500 }),
    NOW
  );
  assert.equal(entErr.tier, "guest");

  assert.equal((await redeemAccessCodeForUserViaSupabase(hash, "", env)).error, "authentication_required");
  assert.equal((await redeemAccessCodeForUserViaSupabase("bad", "jwt", env)).error, "invalid_code");

  const redeemed = await redeemAccessCodeForUserViaSupabase(
    hash,
    "jwt_token",
    env,
    async () =>
      new Response(
        JSON.stringify({
          ok: true,
          tier: "trial",
          status: "trialing",
          trial_expires_at: "2027-01-13T12:00:00Z",
          invite_quota: 0,
        }),
        { status: 200 }
      ),
    NOW
  );
  assert.equal(redeemed.ok, true);
  assert.equal(redeemed.tier, "trial");
  assert.equal(redeemed.trial_days_left, 14);

  const denied = await redeemAccessCodeForUserViaSupabase(
    hash,
    "jwt_token",
    env,
    async () => new Response(JSON.stringify({ ok: false, error: "code_exhausted" }), { status: 200 }),
    NOW
  );
  assert.equal(denied.ok, false);
  assert.equal(denied.error, "code_exhausted");

  const netFail = await redeemAccessCodeForUserViaSupabase(
    hash,
    "jwt_token",
    env,
    async () => {
      throw new Error("offline");
    },
    NOW
  );
  assert.equal(netFail.ok, false);
  assert.equal(netFail.error, "redeem_network_error");
});

test("checkMemberEntitlement enforces server-side membership without leaking data to non-members", async () => {
  const { checkMemberEntitlement } = await import("../cloudflare/entitlements.mjs");

  const anonReq = { headers: new Headers() };
  const passNonStrict = await checkMemberEntitlement(anonReq, {});
  assert.equal(passNonStrict.ok, true);
  assert.equal(passNonStrict.enforced, false);

  const blockStrict = await checkMemberEntitlement(anonReq, { ENFORCE_MEMBER_ENTITLEMENTS: "1" });
  assert.equal(blockStrict.ok, false);
  assert.equal(blockStrict.status, 403);
  assert.equal(blockStrict.body.error, "membership_required");

  const bearerReq = {
    headers: new Headers({ Authorization: "Bearer test.jwt.token" }),
  };

  const invalidAuth = await checkMemberEntitlement(bearerReq, {}, {
    verifyAuthImpl: async () => ({ ok: false, status: 401, error: "invalid_jwt" }),
  });
  assert.equal(invalidAuth.ok, false);
  assert.equal(invalidAuth.status, 401);

  const inactiveMember = await checkMemberEntitlement(bearerReq, {}, {
    verifyAuthImpl: async () => ({ ok: true, userId: "u-guest" }),
    fetchEntitlementImpl: async () => ({ tier: "guest", status: "expired", active: false }),
  });
  assert.equal(inactiveMember.ok, false);
  assert.equal(inactiveMember.status, 403);
  assert.equal(inactiveMember.body.error, "membership_required");
  assert.equal(inactiveMember.body.tier, "guest");

  const activeMember = await checkMemberEntitlement(bearerReq, {}, {
    verifyAuthImpl: async () => ({ ok: true, userId: "u-pro" }),
    fetchEntitlementImpl: async () => ({ tier: "member", status: "active", active: true }),
  });
  assert.equal(activeMember.ok, true);
  assert.equal(activeMember.enforced, true);
  assert.equal(activeMember.entitlement.tier, "member");
});

