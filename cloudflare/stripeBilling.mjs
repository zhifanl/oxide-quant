/**
 * OxideQuant Stripe Hosted Checkout, Customer Portal & Webhook Verification Engine.
 * - Zero card data handled (Stripe Hosted Checkout / SAQ-A).
 * - Server-side price allowlist only (never trusts client amounts or price IDs).
 * - Constant-time HMAC-SHA256 webhook signature verification over raw request bytes
 *   with +/-300s replay protection and multi-v1 key rotation support.
 * - Enforces 50-seat Founding Member cap and idempotent Postgres fulfillment.
 */

import {
  DEFAULT_SUPABASE_URL,
  bytesFromHex,
  constantTimeEqualBytes,
  resolveAllowedOrigin,
} from "./edgeSecurity.mjs";
import { fetchUserEntitlementViaSupabase } from "./entitlements.mjs";

export const FOUNDING_SEAT_LIMIT = 50;
export const WEBHOOK_TOLERANCE_SEC = 300;
const STRIPE_API_BASE = "https://api.stripe.com/v1";
const CANONICAL_WORKER_ORIGIN = "https://oxidequant.ca";
const LEGACY_WORKER_ORIGIN = "https://oxide-quant.zhifanli2000.workers.dev";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STRIPE_PLANS = {
  member_annual: {
    id: "member_annual",
    tier: "member",
    mode: "subscription",
    envPriceKey: "STRIPE_PRICE_MEMBER_ANNUAL",
  },
  member_monthly: {
    id: "member_monthly",
    tier: "member",
    mode: "subscription",
    envPriceKey: "STRIPE_PRICE_MEMBER_MONTHLY",
  },
  founding: {
    id: "founding",
    tier: "founding",
    mode: "payment",
    envPriceKey: "STRIPE_PRICE_FOUNDING",
  },
};

function resolveSupabaseBase(env) {
  return String(env?.SUPABASE_URL || DEFAULT_SUPABASE_URL)
    .trim()
    .replace(/\/+$/, "");
}

export function resolveBillingConfig(env) {
  const secretKey = String(env?.STRIPE_SECRET_KEY || "").trim();
  const webhookSecret = String(env?.STRIPE_WEBHOOK_SECRET || "").trim();
  const seatLimit = Math.max(
    1,
    Number(env?.FOUNDING_SEAT_LIMIT || FOUNDING_SEAT_LIMIT) || FOUNDING_SEAT_LIMIT
  );
  const prices = {
    member_annual: String(env?.STRIPE_PRICE_MEMBER_ANNUAL || "").trim(),
    member_monthly: String(env?.STRIPE_PRICE_MEMBER_MONTHLY || "").trim(),
    founding: String(env?.STRIPE_PRICE_FOUNDING || "").trim(),
  };
  const availablePlans = Object.entries(prices)
    .filter(([, priceId]) => Boolean(priceId))
    .map(([planId]) => planId);
  return {
    secretKey,
    webhookSecret,
    seatLimit,
    prices,
    availablePlans,
    checkoutEnabled: Boolean(secretKey && availablePlans.length > 0),
    webhookEnabled: Boolean(webhookSecret && String(env?.SUPABASE_SERVICE_ROLE_KEY || "").trim()),
  };
}

export function resolveSafeReturnOrigin(request, env) {
  const allowed = resolveAllowedOrigin(request, env);
  if (allowed) return allowed;
  try {
    const reqOrigin = new URL(request.url).origin;
    if (
      reqOrigin.startsWith("http://localhost:") ||
      reqOrigin.startsWith("http://127.0.0.1:") ||
      reqOrigin === CANONICAL_WORKER_ORIGIN ||
      reqOrigin === "https://www.oxidequant.ca" ||
      reqOrigin === LEGACY_WORKER_ORIGIN ||
      (reqOrigin.startsWith("https://") && reqOrigin.endsWith(".zhifanli2000.workers.dev"))
    ) {
      return reqOrigin;
    }
  } catch (_) {}
  return CANONICAL_WORKER_ORIGIN;
}

export function parseStripeSignatureHeader(headerVal) {
  const raw = String(headerVal || "").trim();
  if (!raw) return null;
  let timestamp = null;
  const v1 = [];
  for (const part of raw.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t" && /^\d+$/.test(v)) {
      timestamp = Number(v);
    } else if (k === "v1" && /^[0-9a-f]{64}$/i.test(v)) {
      v1.push(v.toLowerCase());
    }
  }
  if (!Number.isFinite(timestamp) || v1.length === 0) return null;
  return { timestamp, v1 };
}

export async function verifyStripeWebhookSignature(
  rawBody,
  sigHeader,
  webhookSecret,
  nowSec = Math.floor(Date.now() / 1000)
) {
  const secret = String(webhookSecret || "").trim();
  if (!secret) return { ok: false, reason: "webhook_not_configured" };
  if (typeof rawBody !== "string" || rawBody.length === 0) {
    return { ok: false, reason: "empty_body" };
  }
  const parsed = parseStripeSignatureHeader(sigHeader);
  if (!parsed) return { ok: false, reason: "invalid_signature_header" };
  if (Math.abs(nowSec - parsed.timestamp) > WEBHOOK_TOLERANCE_SEC) {
    return { ok: false, reason: "signature_timestamp_out_of_tolerance" };
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signedPayload = `${parsed.timestamp}.${rawBody}`;
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload))
  );

  for (const hex of parsed.v1) {
    const provided = bytesFromHex(hex);
    if (provided && constantTimeEqualBytes(provided, expectedSig)) {
      return { ok: true, timestamp: parsed.timestamp };
    }
  }
  return { ok: false, reason: "signature_mismatch" };
}

export async function fetchFoundingSeatStats(env, fetchImpl = fetch) {
  const cfg = resolveBillingConfig(env);
  const fallback = {
    claimed: 0,
    limit: cfg.seatLimit,
    remaining: cfg.seatLimit,
  };
  const baseUrl = resolveSupabaseBase(env);
  const apiKey = String(
    env?.SUPABASE_SERVICE_ROLE_KEY ||
      env?.SUPABASE_PUBLISHABLE_KEY ||
      env?.SUPABASE_ANON_KEY ||
      "sb_publishable_TKJzWZz4-zj-gJlORJLEcA_nPpWbArB"
  ).trim();
  try {
    const resp = await fetchImpl(`${baseUrl}/rest/v1/rpc/get_founding_seat_summary`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      body: JSON.stringify({ p_seat_limit: cfg.seatLimit }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!resp.ok) return fallback;
    const data = await resp.json();
    const claimed = Math.max(0, Number(data?.claimed ?? 0) || 0);
    const limit = Math.max(1, Number(data?.limit ?? cfg.seatLimit) || cfg.seatLimit);
    return {
      claimed,
      limit,
      remaining: Math.max(0, limit - claimed),
    };
  } catch (_) {
    return fallback;
  }
}

export async function createStripeCheckoutSession({
  userId,
  userEmail = "",
  userJwt = "",
  plan,
  request,
  env,
  fetchImpl = fetch,
}) {
  const planSpec = STRIPE_PLANS[String(plan || "").trim()];
  if (!planSpec) {
    return { ok: false, status: 400, error: "invalid_plan" };
  }
  if (!userId || !UUID_RE.test(String(userId))) {
    return { ok: false, status: 401, error: "authentication_required" };
  }

  const cfg = resolveBillingConfig(env);
  const priceId = cfg.prices[planSpec.id];
  if (!cfg.secretKey || !priceId) {
    return { ok: false, status: 503, error: "billing_not_configured" };
  }

  // Prevent duplicate founding purchase, block double subscriptions, & enforce 50-seat cap
  const currentEnt = await fetchUserEntitlementViaSupabase(userId, userJwt, env, fetchImpl);
  if (currentEnt.tier === "founding" && currentEnt.active) {
    return { ok: false, status: 409, error: "already_founding_member" };
  }
  if (
    planSpec.mode === "subscription" &&
    (currentEnt.tier === "member" || currentEnt.tier === "pro") &&
    (currentEnt.active || currentEnt.status === "past_due")
  ) {
    return { ok: false, status: 409, error: "already_active_member" };
  }
  if (planSpec.id === "founding") {
    const seats = await fetchFoundingSeatStats(env, fetchImpl);
    if (seats.remaining <= 0) {
      return { ok: false, status: 409, error: "founding_seats_sold_out" };
    }
  }

  const origin = resolveSafeReturnOrigin(request, env);
  const basePath = origin === "https://zhifanl.github.io" ? "/oxide-quant" : "";
  const successUrl = `${origin}${basePath}/?checkout=success&plan=${encodeURIComponent(
    planSpec.id
  )}#membership`;
  const cancelUrl = `${origin}${basePath}/?checkout=cancelled#membership`;

  const existingCustomerId = String(currentEnt.stripe_customer_id || "").trim();
  const form = new URLSearchParams();
  form.set("mode", planSpec.mode);
  form.set("line_items[0][price]", priceId);
  form.set("line_items[0][quantity]", "1");
  form.set("success_url", successUrl);
  form.set("cancel_url", cancelUrl);
  form.set("client_reference_id", userId);
  form.set("allow_promotion_codes", "true");
  form.set("metadata[user_id]", userId);
  form.set("metadata[plan_id]", planSpec.id);
  form.set("metadata[tier]", planSpec.tier);
  if (existingCustomerId) {
    // Reuse existing Stripe Customer to prevent duplicate billing profiles
    form.set("customer", existingCustomerId);
  } else if (userEmail) {
    form.set("customer_email", String(userEmail).trim());
  }
  if (planSpec.mode === "subscription") {
    form.set("subscription_data[metadata][user_id]", userId);
    form.set("subscription_data[metadata][plan_id]", planSpec.id);
  } else {
    if (!existingCustomerId) {
      form.set("customer_creation", "always");
    }
    form.set("payment_intent_data[metadata][user_id]", userId);
    form.set("payment_intent_data[metadata][plan_id]", planSpec.id);
  }

  const idempotencyKey = `checkout_${userId}_${planSpec.id}_${Math.floor(Date.now() / 30_000)}`;

  try {
    const resp = await fetchImpl(`${STRIPE_API_BASE}/checkout/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": idempotencyKey,
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.url) {
      return {
        ok: false,
        status: resp.status >= 400 && resp.status < 500 ? 400 : 502,
        error: String(data?.error?.code || "stripe_checkout_failed"),
      };
    }
    return {
      ok: true,
      status: 200,
      checkout_url: data.url,
      session_id: data.id,
      plan: planSpec.id,
    };
  } catch (_) {
    return { ok: false, status: 502, error: "stripe_network_error" };
  }
}

export async function createStripeBillingPortalSession({
  userId,
  userJwt = "",
  request,
  env,
  fetchImpl = fetch,
}) {
  if (!userId || !UUID_RE.test(String(userId))) {
    return { ok: false, status: 401, error: "authentication_required" };
  }
  const cfg = resolveBillingConfig(env);
  if (!cfg.secretKey) {
    return { ok: false, status: 503, error: "billing_not_configured" };
  }

  const baseUrl = resolveSupabaseBase(env);
  const srk = String(env?.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const apiKey =
    srk ||
    String(
      env?.SUPABASE_PUBLISHABLE_KEY ||
        env?.SUPABASE_ANON_KEY ||
        "sb_publishable_TKJzWZz4-zj-gJlORJLEcA_nPpWbArB"
    ).trim();
  const bearer = srk || String(userJwt || "").trim();
  if (!bearer) return { ok: false, status: 401, error: "authentication_required" };

  let customerId = "";
  try {
    const r = await fetchImpl(
      `${baseUrl}/rest/v1/user_entitlements?user_id=eq.${encodeURIComponent(
        userId
      )}&select=stripe_customer_id&limit=1`,
      {
        method: "GET",
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${bearer}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(5_000),
      }
    );
    if (r.ok) {
      const rows = await r.json();
      customerId = String(rows?.[0]?.stripe_customer_id || "").trim();
    }
  } catch (_) {}

  if (!customerId) {
    return { ok: false, status: 404, error: "no_billing_customer" };
  }

  const origin = resolveSafeReturnOrigin(request, env);
  const basePath = origin === "https://zhifanl.github.io" ? "/oxide-quant" : "";
  const form = new URLSearchParams();
  form.set("customer", customerId);
  form.set("return_url", `${origin}${basePath}/#membership`);

  try {
    const resp = await fetchImpl(`${STRIPE_API_BASE}/billing_portal/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.url) {
      return { ok: false, status: 502, error: "stripe_portal_failed" };
    }
    return { ok: true, status: 200, portal_url: data.url };
  } catch (_) {
    return { ok: false, status: 502, error: "stripe_network_error" };
  }
}

function isoFromUnixSec(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toISOString();
}

function validUuidOrNull(raw) {
  const s = String(raw || "").trim();
  return UUID_RE.test(s) ? s : null;
}

function extractInvoiceSubscription(obj) {
  const direct = obj?.subscription ? String(obj.subscription) : null;
  if (direct) return direct;
  const parentSub = obj?.parent?.subscription_details?.subscription
    ? String(obj.parent.subscription_details.subscription)
    : null;
  if (parentSub) return parentSub;
  const lineSub = obj?.lines?.data?.[0]?.parent?.subscription_item_details?.subscription
    ? String(obj.lines.data[0].parent.subscription_item_details.subscription)
    : null;
  return lineSub;
}

function extractInvoiceMetadata(obj) {
  const candidates = [
    obj?.parent?.subscription_details?.metadata,
    obj?.subscription_details?.metadata,
    obj?.lines?.data?.[0]?.metadata,
    obj?.metadata,
  ];
  for (const m of candidates) {
    if (m && typeof m === "object" && (m.user_id || m.plan_id)) {
      return m;
    }
  }
  return (
    obj?.parent?.subscription_details?.metadata ||
    obj?.subscription_details?.metadata ||
    obj?.lines?.data?.[0]?.metadata ||
    obj?.metadata ||
    {}
  );
}

export function translateStripeEventToAction(event) {
  const type = String(event?.type || "").trim();
  const obj = event?.data?.object || {};

  if (type === "checkout.session.completed") {
    const paymentStatus = String(obj.payment_status || "").toLowerCase();
    const mode = String(obj.mode || "").toLowerCase();
    if (paymentStatus !== "paid" && paymentStatus !== "no_payment_required") {
      return { action: "ignore", reason: "unpaid_checkout_session" };
    }
    const userId = validUuidOrNull(obj.client_reference_id || obj.metadata?.user_id);
    if (!userId) return { action: "ignore", reason: "missing_user_id" };
    const planId = String(obj.metadata?.plan_id || "").trim();
    const isFounding = planId === "founding" || mode === "payment";
    return {
      action: isFounding ? "activate_founding" : "activate_member",
      user_id: userId,
      plan_id: isFounding ? "founding" : planId || "member_annual",
      customer_id: obj.customer ? String(obj.customer) : null,
      subscription_id: obj.subscription ? String(obj.subscription) : null,
      payment_intent_id: obj.payment_intent ? String(obj.payment_intent) : null,
      period_end: null,
    };
  }

  if (type === "invoice.paid") {
    const subId = extractInvoiceSubscription(obj);
    if (!subId) return { action: "ignore", reason: "non_subscription_invoice" };
    const linePeriodEnd = obj.lines?.data?.[0]?.period?.end;
    const subMeta = extractInvoiceMetadata(obj);
    return {
      action: "renew_member",
      user_id: validUuidOrNull(subMeta.user_id),
      plan_id: subMeta.plan_id ? String(subMeta.plan_id) : null,
      customer_id: obj.customer ? String(obj.customer) : null,
      subscription_id: subId,
      payment_intent_id: obj.payment_intent ? String(obj.payment_intent) : null,
      period_end: isoFromUnixSec(linePeriodEnd),
    };
  }

  if (type === "invoice.payment_failed") {
    const subId = extractInvoiceSubscription(obj);
    if (!subId) return { action: "ignore", reason: "non_subscription_invoice" };
    const linePeriodEnd = obj.lines?.data?.[0]?.period?.end;
    const subMeta = extractInvoiceMetadata(obj);
    return {
      action: "mark_past_due",
      user_id: validUuidOrNull(subMeta.user_id),
      plan_id: subMeta.plan_id ? String(subMeta.plan_id) : null,
      customer_id: obj.customer ? String(obj.customer) : null,
      subscription_id: subId,
      payment_intent_id: obj.payment_intent ? String(obj.payment_intent) : null,
      period_end: isoFromUnixSec(linePeriodEnd),
    };
  }

  if (type === "customer.subscription.updated") {
    const status = String(obj.status || "").toLowerCase();
    const subId = obj.id ? String(obj.id) : null;
    if (!subId) return { action: "ignore", reason: "missing_subscription_id" };
    const periodEnd = isoFromUnixSec(
      obj.current_period_end || obj.items?.data?.[0]?.current_period_end
    );
    const meta = obj.metadata || {};
    if (status === "active" || status === "trialing") {
      return {
        action: "renew_member",
        user_id: validUuidOrNull(meta.user_id),
        plan_id: meta.plan_id ? String(meta.plan_id) : null,
        customer_id: obj.customer ? String(obj.customer) : null,
        subscription_id: subId,
        payment_intent_id: null,
        period_end: periodEnd,
      };
    }
    if (status === "past_due") {
      return {
        action: "mark_past_due",
        user_id: validUuidOrNull(meta.user_id),
        plan_id: meta.plan_id ? String(meta.plan_id) : null,
        customer_id: obj.customer ? String(obj.customer) : null,
        subscription_id: subId,
        payment_intent_id: null,
        period_end: periodEnd,
      };
    }
    if (status === "canceled" || status === "unpaid" || status === "incomplete_expired") {
      return {
        action: "expire_member",
        user_id: validUuidOrNull(meta.user_id),
        plan_id: null,
        customer_id: obj.customer ? String(obj.customer) : null,
        subscription_id: subId,
        payment_intent_id: null,
        period_end: periodEnd,
      };
    }
    return { action: "ignore", reason: `subscription_status_${status}` };
  }

  if (type === "customer.subscription.deleted") {
    const subId = obj.id ? String(obj.id) : null;
    const meta = obj.metadata || {};
    return {
      action: "expire_member",
      user_id: validUuidOrNull(meta.user_id),
      plan_id: null,
      customer_id: obj.customer ? String(obj.customer) : null,
      subscription_id: subId,
      payment_intent_id: null,
      period_end: isoFromUnixSec(
        obj.ended_at || obj.current_period_end || obj.items?.data?.[0]?.current_period_end
      ),
    };
  }

  if (type === "charge.refunded") {
    const amount = Number(obj.amount || 0);
    const refunded = Number(obj.amount_refunded || 0);
    if (amount <= 0 || refunded < amount) {
      return { action: "ignore", reason: "partial_refund_no_revoke" };
    }
    return {
      action: "revoke_refund",
      user_id: validUuidOrNull(obj.metadata?.user_id),
      plan_id: null,
      customer_id: obj.customer ? String(obj.customer) : null,
      subscription_id: null,
      payment_intent_id: obj.payment_intent ? String(obj.payment_intent) : null,
      period_end: null,
    };
  }

  return { action: "ignore", reason: "unhandled_event_type" };
}

export async function processStripeWebhookEvent({
  rawBody,
  sigHeader,
  env,
  fetchImpl = fetch,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const cfg = resolveBillingConfig(env);
  const sigCheck = await verifyStripeWebhookSignature(rawBody, sigHeader, cfg.webhookSecret, nowSec);
  if (!sigCheck.ok) {
    return {
      ok: false,
      status: sigCheck.reason === "webhook_not_configured" ? 503 : 401,
      error: sigCheck.reason,
    };
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch (_) {
    return { ok: false, status: 400, error: "invalid_webhook_json" };
  }

  const eventId = String(event?.id || "").trim();
  const eventType = String(event?.type || "").trim();
  if (!eventId || !eventType) {
    return { ok: false, status: 400, error: "invalid_stripe_event" };
  }

  const translated = translateStripeEventToAction(event);
  if (translated.action === "ignore") {
    return {
      ok: true,
      status: 200,
      received: true,
      action: "ignored",
      reason: translated.reason,
    };
  }

  const srk = String(env?.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!srk) {
    return { ok: false, status: 503, error: "supabase_service_role_not_configured" };
  }
  if (/[^\x21-\x7E]/.test(srk)) {
    return { ok: false, status: 500, error: "invalid_supabase_service_role_key_format" };
  }
  const baseUrl = resolveSupabaseBase(env);
  if (!/^https?:\/\/[^/\s]+/i.test(baseUrl)) {
    return { ok: false, status: 500, error: "invalid_supabase_url" };
  }

  const rpcHeaders = {
    "Content-Type": "application/json",
    apikey: srk,
    Accept: "application/json",
  };
  // Legacy service_role JWTs use Authorization: Bearer; newer opaque secret keys authenticate via apikey.
  if (!srk.startsWith("sb_secret_")) {
    rpcHeaders.Authorization = `Bearer ${srk}`;
  }

  try {
    const resp = await fetchImpl(`${baseUrl}/rest/v1/rpc/apply_stripe_entitlement_event`, {
      method: "POST",
      headers: rpcHeaders,
      body: JSON.stringify({
        p_event_id: eventId,
        p_event_type: eventType,
        p_action: translated.action,
        p_user_id: translated.user_id,
        p_plan_id: translated.plan_id,
        p_customer_id: translated.customer_id,
        p_subscription_id: translated.subscription_id,
        p_payment_intent_id: translated.payment_intent_id,
        p_period_end: translated.period_end,
        p_founding_limit: cfg.seatLimit,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        status: 500,
        error: String(data?.error || data?.message || `fulfillment_http_${resp.status}`),
      };
    }
    return {
      ok: true,
      status: 200,
      received: true,
      action: data.action || translated.action,
      duplicate: Boolean(data.duplicate),
    };
  } catch (err) {
    const detail = String(err?.name || "fetch_error").slice(0, 64);
    return { ok: false, status: 502, error: "fulfillment_network_error", detail };
  }
}
