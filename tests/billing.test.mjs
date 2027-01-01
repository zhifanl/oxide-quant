import test from "node:test";
import assert from "node:assert/strict";
import { hexFromBytes } from "../cloudflare/edgeSecurity.mjs";
import {
  FOUNDING_SEAT_LIMIT,
  createStripeBillingPortalSession,
  createStripeCheckoutSession,
  fetchFoundingSeatStats,
  parseStripeSignatureHeader,
  processStripeWebhookEvent,
  resolveBillingConfig,
  resolveSafeReturnOrigin,
  translateStripeEventToAction,
  verifyStripeWebhookSignature,
} from "../cloudflare/stripeBilling.mjs";

const TEST_USER_ID = "11111111-2222-4333-8444-555555555555";
const TEST_WEBHOOK_SECRET = "test_webhook_signing_secret_value";
const TEST_STRIPE_KEY = "test_stripe_secret_key_value";
const LOCAL_ORIGIN = "http://localhost:8787";

async function signStripePayload(rawBody, secret, timestamp) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${rawBody}`)
  );
  return `t=${timestamp},v1=${hexFromBytes(new Uint8Array(sig))}`;
}

test("Stripe webhook signature verification enforces HMAC-SHA256, multi-v1 rotation, replay tolerance, and fail-closed", async () => {
  const nowSec = 1_798_600_000;
  const rawBody = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });

  assert.equal(parseStripeSignatureHeader(""), null);
  assert.equal(parseStripeSignatureHeader("t=abc,v1=123"), null);

  const validSig = await signStripePayload(rawBody, TEST_WEBHOOK_SECRET, nowSec);
  const ok = await verifyStripeWebhookSignature(rawBody, validSig, TEST_WEBHOOK_SECRET, nowSec + 10);
  assert.equal(ok.ok, true);

  // Multi-v1 key rotation header
  const rotatedHeader = `t=${nowSec},v1=${"0".repeat(64)},${validSig.split(",")[1]}`;
  const okRotated = await verifyStripeWebhookSignature(rawBody, rotatedHeader, TEST_WEBHOOK_SECRET, nowSec);
  assert.equal(okRotated.ok, true);

  // Tampered body must fail
  const tampered = await verifyStripeWebhookSignature(rawBody + " ", validSig, TEST_WEBHOOK_SECRET, nowSec);
  assert.equal(tampered.ok, false);
  assert.equal(tampered.reason, "signature_mismatch");

  // Replay attack (>300s old) must fail
  const stale = await verifyStripeWebhookSignature(rawBody, validSig, TEST_WEBHOOK_SECRET, nowSec + 301);
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, "signature_timestamp_out_of_tolerance");

  // Missing webhook secret fails closed
  const noSecret = await verifyStripeWebhookSignature(rawBody, validSig, "", nowSec);
  assert.equal(noSecret.ok, false);
  assert.equal(noSecret.reason, "webhook_not_configured");

  // Empty body fails
  const empty = await verifyStripeWebhookSignature("", validSig, TEST_WEBHOOK_SECRET, nowSec);
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, "empty_body");
});

test("resolveBillingConfig, resolveSafeReturnOrigin, and fetchFoundingSeatStats guard open redirects and seat counts", async () => {
  const cfg = resolveBillingConfig({
    STRIPE_SECRET_KEY: TEST_STRIPE_KEY,
    STRIPE_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    STRIPE_PRICE_MEMBER_ANNUAL: "price_annual_test",
    STRIPE_PRICE_FOUNDING: "price_founding_test",
    SUPABASE_SERVICE_ROLE_KEY: "test_srk",
  });
  assert.equal(cfg.checkoutEnabled, true);
  assert.equal(cfg.webhookEnabled, true);
  assert.deepEqual(cfg.availablePlans, ["member_annual", "founding"]);
  assert.equal(cfg.seatLimit, FOUNDING_SEAT_LIMIT);

  // Untrusted origin is rejected and falls back to canonical Worker origin
  const evilReq = new Request("https://untrusted.invalid/api/billing/checkout", {
    headers: { Origin: "https://untrusted.invalid" },
  });
  assert.equal(resolveSafeReturnOrigin(evilReq, {}), "https://oxidequant.ca");

  for (const origin of [
    "https://oxidequant.ca",
    "https://www.oxidequant.ca",
    "https://oxide-quant.zhifanli2000.workers.dev",
    "https://zhifanl.github.io",
  ]) {
    const req = new Request(`${origin}/api/billing/checkout`, { headers: { Origin: origin } });
    assert.equal(resolveSafeReturnOrigin(req, {}), origin);
  }

  // Allowed localhost origin is preserved
  const localReq = new Request(`${LOCAL_ORIGIN}/api/billing/checkout`, {
    headers: { Origin: LOCAL_ORIGIN },
  });
  assert.equal(resolveSafeReturnOrigin(localReq, {}), LOCAL_ORIGIN);

  const seats = await fetchFoundingSeatStats(
    { SUPABASE_URL: "https://db.invalid" },
    async () => new Response(JSON.stringify({ claimed: 12, limit: 50, remaining: 38 }), { status: 200 })
  );
  assert.equal(seats.claimed, 12);
  assert.equal(seats.remaining, 38);
});

test("createStripeCheckoutSession enforces plan allowlist, 50-seat founding cap, duplicate guard, and safe Stripe form payload", async () => {
  const env = {
    STRIPE_SECRET_KEY: TEST_STRIPE_KEY,
    STRIPE_PRICE_MEMBER_ANNUAL: "price_annual_test",
    STRIPE_PRICE_FOUNDING: "price_founding_test",
    SUPABASE_URL: "https://db.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "test_srk",
  };
  const req = new Request(`${LOCAL_ORIGIN}/api/billing/checkout`, {
    headers: { Origin: LOCAL_ORIGIN },
  });

  // Invalid plan rejected
  const badPlan = await createStripeCheckoutSession({
    userId: TEST_USER_ID,
    plan: "free_forever",
    request: req,
    env,
  });
  assert.equal(badPlan.status, 400);
  assert.equal(badPlan.error, "invalid_plan");

  // Unauthenticated / invalid UUID rejected
  const badAuth = await createStripeCheckoutSession({
    userId: "not-a-uuid",
    plan: "member_annual",
    request: req,
    env,
  });
  assert.equal(badAuth.status, 401);

  // Founding sold out -> 409
  const soldOut = await createStripeCheckoutSession({
    userId: TEST_USER_ID,
    plan: "founding",
    request: req,
    env,
    fetchImpl: async (url) => {
      if (String(url).includes("user_entitlements")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({ claimed: 50, limit: 50, remaining: 0 }), { status: 200 });
    },
  });
  assert.equal(soldOut.status, 409);
  assert.equal(soldOut.error, "founding_seats_sold_out");

  // Already founding -> 409
  const alreadyFounding = await createStripeCheckoutSession({
    userId: TEST_USER_ID,
    plan: "member_annual",
    request: req,
    env,
    fetchImpl: async () =>
      new Response(JSON.stringify([{ tier: "founding", status: "active", invite_quota: 2 }]), { status: 200 }),
  });
  assert.equal(alreadyFounding.status, 409);
  assert.equal(alreadyFounding.error, "already_founding_member");

  // Already active member cannot double-subscribe (409), but CAN upgrade to founding
  const doubleSub = await createStripeCheckoutSession({
    userId: TEST_USER_ID,
    plan: "member_annual",
    request: req,
    env,
    fetchImpl: async () =>
      new Response(
        JSON.stringify([{ tier: "member", status: "active", stripe_customer_id: "cus_existing_1" }]),
        { status: 200 }
      ),
  });
  assert.equal(doubleSub.status, 409);
  assert.equal(doubleSub.error, "already_active_member");

  // Active member upgrading to Founding reuses existing stripe_customer_id + sends Idempotency-Key
  let upgradeBody = "";
  let upgradeHeaders = {};
  const upgradeOk = await createStripeCheckoutSession({
    userId: TEST_USER_ID,
    userEmail: "member@example.invalid",
    plan: "founding",
    request: req,
    env,
    fetchImpl: async (url, init) => {
      if (String(url).includes("user_entitlements")) {
        return new Response(
          JSON.stringify([{ tier: "member", status: "active", stripe_customer_id: "cus_existing_1" }]),
          { status: 200 }
        );
      }
      if (String(url).includes("get_founding_seat_summary")) {
        return new Response(JSON.stringify({ claimed: 10, limit: 50, remaining: 40 }), { status: 200 });
      }
      upgradeBody = String(init?.body || "");
      upgradeHeaders = init?.headers || {};
      return new Response(
        JSON.stringify({ id: "cs_upgrade_1", url: "https://pay.invalid/cs_upgrade_1" }),
        { status: 200 }
      );
    },
  });
  assert.equal(upgradeOk.ok, true);
  assert.ok(upgradeBody.includes("customer=cus_existing_1"));
  assert.ok(!upgradeBody.includes("customer_email="));
  assert.ok(!upgradeBody.includes("customer_creation="));
  assert.ok(String(upgradeHeaders["Idempotency-Key"] || "").startsWith(`checkout_${TEST_USER_ID}_founding_`));

  // Happy path annual subscription checkout
  let capturedStripeBody = "";
  let capturedHeaders = {};
  const ok = await createStripeCheckoutSession({
    userId: TEST_USER_ID,
    userEmail: "member@example.invalid",
    plan: "member_annual",
    request: req,
    env,
    fetchImpl: async (url, init) => {
      if (String(url).includes("user_entitlements")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      capturedStripeBody = String(init?.body || "");
      capturedHeaders = init?.headers || {};
      return new Response(
        JSON.stringify({ id: "cs_test_123", url: "https://pay.invalid/cs_test_123" }),
        { status: 200 }
      );
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.checkout_url, "https://pay.invalid/cs_test_123");
  assert.ok(capturedStripeBody.includes("mode=subscription"));
  assert.ok(capturedStripeBody.includes("price_annual_test"));
  assert.ok(capturedStripeBody.includes(`client_reference_id=${TEST_USER_ID}`));
  assert.ok(String(capturedHeaders["Idempotency-Key"] || "").startsWith(`checkout_${TEST_USER_ID}_member_annual_`));
});

test("createStripeBillingPortalSession uses server-stored stripe_customer_id and blocks users without customer record", async () => {
  const env = {
    STRIPE_SECRET_KEY: TEST_STRIPE_KEY,
    SUPABASE_URL: "https://db.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "test_srk",
  };
  const req = new Request(`${LOCAL_ORIGIN}/api/billing/portal`, {
    headers: { Origin: LOCAL_ORIGIN },
  });

  const noCust = await createStripeBillingPortalSession({
    userId: TEST_USER_ID,
    request: req,
    env,
    fetchImpl: async () => new Response(JSON.stringify([]), { status: 200 }),
  });
  assert.equal(noCust.status, 404);
  assert.equal(noCust.error, "no_billing_customer");

  const ok = await createStripeBillingPortalSession({
    userId: TEST_USER_ID,
    request: req,
    env,
    fetchImpl: async (url) => {
      if (String(url).includes("user_entitlements")) {
        return new Response(JSON.stringify([{ stripe_customer_id: "cus_123" }]), { status: 200 });
      }
      return new Response(JSON.stringify({ url: "https://portal.invalid/session_123" }), {
        status: 200,
      });
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.portal_url, "https://portal.invalid/session_123");
});

test("End-to-end Stripe webhook event translation and idempotent fulfillment cover full billing lifecycle", async () => {
  // 1. Checkout completed (Founding one-time)
  const foundingAction = translateStripeEventToAction({
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "payment",
        payment_status: "paid",
        client_reference_id: TEST_USER_ID,
        customer: "cus_f1",
        payment_intent: "pi_f1",
        metadata: { plan_id: "founding" },
      },
    },
  });
  assert.equal(foundingAction.action, "activate_founding");
  assert.equal(foundingAction.user_id, TEST_USER_ID);

  // 2. Invoice paid (legacy top-level subscription & Stripe 2026+ Basil/Endive nested parent.subscription_details)
  const renewAction = translateStripeEventToAction({
    type: "invoice.paid",
    data: {
      object: {
        subscription: "sub_1",
        customer: "cus_m1",
        lines: { data: [{ period: { end: 1_830_000_000 } }] },
      },
    },
  });
  assert.equal(renewAction.action, "renew_member");
  assert.ok(renewAction.period_end.startsWith("2027-"));

  const endiveInvoiceAction = translateStripeEventToAction({
    type: "invoice.paid",
    data: {
      object: {
        customer: "cus_m2",
        parent: {
          type: "subscription_details",
          subscription_details: {
            subscription: "sub_endive_1",
            metadata: { user_id: TEST_USER_ID, plan_id: "member_monthly" },
          },
        },
        lines: { data: [{ period: { end: 1_830_000_000 } }] },
      },
    },
  });
  assert.equal(endiveInvoiceAction.action, "renew_member");
  assert.equal(endiveInvoiceAction.subscription_id, "sub_endive_1");
  assert.equal(endiveInvoiceAction.user_id, TEST_USER_ID);
  assert.equal(endiveInvoiceAction.plan_id, "member_monthly");

  // 2b. Invoice payment failed & subscription past_due -> mark_past_due
  const failedInv = translateStripeEventToAction({
    type: "invoice.payment_failed",
    data: {
      object: {
        subscription: "sub_1",
        customer: "cus_m1",
        lines: { data: [{ period: { end: 1_830_000_000 } }] },
      },
    },
  });
  assert.equal(failedInv.action, "mark_past_due");
  const pastDueSub = translateStripeEventToAction({
    type: "customer.subscription.updated",
    data: { object: { id: "sub_1", status: "past_due", customer: "cus_m1", current_period_end: 1_830_000_000 } },
  });
  assert.equal(pastDueSub.action, "mark_past_due");

  // 3. Subscription deleted -> expire_member
  const cancelAction = translateStripeEventToAction({
    type: "customer.subscription.deleted",
    data: { object: { id: "sub_1", customer: "cus_m1", ended_at: 1_800_000_000 } },
  });
  assert.equal(cancelAction.action, "expire_member");

  // 4. Partial refund ignored, full refund revokes
  assert.equal(
    translateStripeEventToAction({
      type: "charge.refunded",
      data: { object: { amount: 18000, amount_refunded: 5000, customer: "cus_m1" } },
    }).action,
    "ignore"
  );
  assert.equal(
    translateStripeEventToAction({
      type: "charge.refunded",
      data: { object: { amount: 18000, amount_refunded: 18000, customer: "cus_m1", payment_intent: "pi_1" } },
    }).action,
    "revoke_refund"
  );

  // 5. Full processStripeWebhookEvent E2E with real HMAC + idempotent duplicate replay
  const nowSec = 1_798_600_000;
  const eventPayload = JSON.stringify({
    id: "evt_live_checkout_001",
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "subscription",
        payment_status: "paid",
        client_reference_id: TEST_USER_ID,
        customer: "cus_m1",
        subscription: "sub_m1",
        metadata: { plan_id: "member_annual" },
      },
    },
  });
  const sigHeader = await signStripePayload(eventPayload, TEST_WEBHOOK_SECRET, nowSec);
  const env = {
    STRIPE_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    SUPABASE_URL: "https://db.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "test_srk",
  };
  const seenEvents = new Set();
  const mockSupabaseFetch = async (_url, init) => {
    const rpcBody = JSON.parse(String(init?.body || "{}"));
    if (seenEvents.has(rpcBody.p_event_id)) {
      return new Response(
        JSON.stringify({ ok: true, duplicate: true, action: rpcBody.p_action }),
        { status: 200 }
      );
    }
    seenEvents.add(rpcBody.p_event_id);
    return new Response(
      JSON.stringify({ ok: true, duplicate: false, action: rpcBody.p_action, user_id: rpcBody.p_user_id }),
      { status: 200 }
    );
  };

  const first = await processStripeWebhookEvent({
    rawBody: eventPayload,
    sigHeader,
    env,
    fetchImpl: mockSupabaseFetch,
    nowSec,
  });
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.action, "activate_member");

  const second = await processStripeWebhookEvent({
    rawBody: eventPayload,
    sigHeader,
    env,
    fetchImpl: mockSupabaseFetch,
    nowSec,
  });
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
});
