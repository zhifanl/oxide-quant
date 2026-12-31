/**
 * OxideQuant Server-Side Per-Member Access Codes & 14-Day Trial Entitlement Engine.
 * Pure Web Standards ES module (zero Node-only or Cloudflare-only imports) so it runs
 * identically in Cloudflare Workers and Node.js unit tests.
 */

import { DEFAULT_SUPABASE_URL, hexFromBytes, sha256Bytes, verifyDeskAuth } from "./edgeSecurity.mjs";

export const DEFAULT_TRIAL_DAYS = 14;
export const ACCESS_CODE_SALT = "oxidequant-access-v1:";
const DEFAULT_SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_TKJzWZz4-zj-gJlORJLEcA_nPpWbArB";

export async function hashAccessCode(rawCode) {
  const clean = String(rawCode || "").trim();
  if (!clean || clean.length > 128) return "";
  const bytes = await sha256Bytes(`${ACCESS_CODE_SALT}${clean}`);
  return hexFromBytes(bytes);
}

export function evaluateEntitlement(record, nowMs = Date.now()) {
  const base = {
    tier: "guest",
    status: "inactive",
    active: false,
    is_paid: false,
    is_trial: false,
    trial_expired: false,
    trial_days_left: 0,
    trial_expires_at: null,
    paid_expires_at: null,
    invite_quota: 0,
    stripe_customer_id: null,
  };
  if (!record || typeof record !== "object") return base;

  const rawTier = String(record.tier || "guest").trim().toLowerCase();
  const rawStatus = String(record.status || "inactive").trim().toLowerCase();
  const inviteQuota = Math.max(0, Number(record.invite_quota || 0) || 0);
  const trialExpiresAt = record.trial_expires_at ? String(record.trial_expires_at) : null;
  const paidExpiresAt = record.paid_expires_at ? String(record.paid_expires_at) : null;
  const stripeCustomerId = record.stripe_customer_id ? String(record.stripe_customer_id).trim() : null;

  if (rawStatus === "revoked") {
    return {
      ...base,
      status: "revoked",
      trial_expires_at: trialExpiresAt,
      paid_expires_at: paidExpiresAt,
      stripe_customer_id: stripeCustomerId,
    };
  }

  if (rawTier === "founding" && rawStatus === "active") {
    return {
      ...base,
      tier: "founding",
      status: "active",
      active: true,
      is_paid: true,
      invite_quota: inviteQuota,
      trial_expires_at: trialExpiresAt,
      paid_expires_at: null,
      stripe_customer_id: stripeCustomerId,
    };
  }

  if ((rawTier === "member" || rawTier === "pro") && rawStatus === "past_due") {
    const paidExpMs = paidExpiresAt ? Date.parse(paidExpiresAt) : NaN;
    const withinGrace = Number.isFinite(paidExpMs) && paidExpMs > nowMs;
    return {
      ...base,
      tier: rawTier,
      status: "past_due",
      active: withinGrace,
      is_paid: withinGrace,
      invite_quota: withinGrace ? inviteQuota : 0,
      trial_expires_at: trialExpiresAt,
      paid_expires_at: paidExpiresAt,
      stripe_customer_id: stripeCustomerId,
    };
  }

  if ((rawTier === "member" || rawTier === "pro") && rawStatus === "active") {
    const paidExpMs = paidExpiresAt ? Date.parse(paidExpiresAt) : NaN;
    if (Number.isFinite(paidExpMs) && paidExpMs <= nowMs) {
      return {
        ...base,
        tier: "guest",
        status: "expired",
        active: false,
        is_paid: false,
        paid_expires_at: paidExpiresAt,
        trial_expires_at: trialExpiresAt,
        stripe_customer_id: stripeCustomerId,
      };
    }
    return {
      ...base,
      tier: rawTier,
      status: "active",
      active: true,
      is_paid: true,
      invite_quota: inviteQuota,
      trial_expires_at: trialExpiresAt,
      paid_expires_at: paidExpiresAt,
      stripe_customer_id: stripeCustomerId,
    };
  }

  if (rawTier === "trial" || rawStatus === "trialing") {
    const expMs = trialExpiresAt ? Date.parse(trialExpiresAt) : NaN;
    if (!Number.isFinite(expMs) || expMs <= nowMs) {
      return {
        ...base,
        tier: "guest",
        status: "expired",
        active: false,
        is_trial: false,
        trial_expired: true,
        trial_days_left: 0,
        trial_expires_at: trialExpiresAt,
        stripe_customer_id: stripeCustomerId,
      };
    }
    const daysLeft = Math.max(1, Math.ceil((expMs - nowMs) / 86_400_000));
    return {
      ...base,
      tier: "trial",
      status: "trialing",
      active: true,
      is_paid: false,
      is_trial: true,
      trial_expired: false,
      trial_days_left: daysLeft,
      trial_expires_at: trialExpiresAt,
      invite_quota: inviteQuota,
      stripe_customer_id: stripeCustomerId,
    };
  }

  return {
    ...base,
    status: rawStatus === "expired" ? "expired" : "inactive",
    trial_expired: rawStatus === "expired",
    trial_expires_at: trialExpiresAt,
    paid_expires_at: paidExpiresAt,
    stripe_customer_id: stripeCustomerId,
  };
}

function resolveSupabaseBase(env) {
  return String(env?.SUPABASE_URL || DEFAULT_SUPABASE_URL)
    .trim()
    .replace(/\/+$/, "");
}

function resolveSupabaseApiKey(env, preferServiceRole = false) {
  const srk = String(env?.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (preferServiceRole && srk) return { key: srk, isServiceRole: true };
  const pub = String(
    env?.SUPABASE_PUBLISHABLE_KEY || env?.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY
  ).trim();
  return { key: pub, isServiceRole: false };
}

export async function lookupPerMemberCodeViaSupabase(
  codeHash,
  env,
  fetchImpl = fetch,
  nowMs = Date.now()
) {
  if (!codeHash || codeHash.length !== 64) {
    return { matched: false, reason: "invalid_code" };
  }
  const srk = String(env?.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!srk) {
    return { matched: false, reason: "not_configured" };
  }
  const baseUrl = resolveSupabaseBase(env);
  try {
    const url = `${baseUrl}/rest/v1/member_access_codes?code_hash=eq.${encodeURIComponent(
      codeHash
    )}&select=code_hash,code_prefix,tier,trial_days,max_redemptions,redemption_count,expires_at,revoked_at&limit=1`;
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: {
        apikey: srk,
        Authorization: `Bearer ${srk}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5_000),
    });
    if (!resp.ok) {
      return { matched: false, reason: `upstream_http_${resp.status}` };
    }
    const rows = await resp.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return { matched: false, reason: "not_found" };
    if (row.revoked_at) return { matched: false, reason: "code_revoked" };
    if (row.expires_at && Date.parse(row.expires_at) <= nowMs) {
      return { matched: false, reason: "code_expired" };
    }
    if (Number(row.redemption_count || 0) >= Number(row.max_redemptions || 1)) {
      return { matched: false, reason: "code_exhausted" };
    }
    const tier = String(row.tier || "trial").toLowerCase();
    const trialDays = Math.max(1, Number(row.trial_days ?? DEFAULT_TRIAL_DAYS) || DEFAULT_TRIAL_DAYS);
    return {
      matched: true,
      tier,
      trial_days: trialDays,
      code_prefix: String(row.code_prefix || ""),
      code_hash: row.code_hash,
    };
  } catch (_) {
    return { matched: false, reason: "lookup_error" };
  }
}

export async function fetchUserEntitlementViaSupabase(
  userId,
  userJwt,
  env,
  fetchImpl = fetch,
  nowMs = Date.now()
) {
  if (!userId) return evaluateEntitlement(null, nowMs);
  const baseUrl = resolveSupabaseBase(env);
  const { key, isServiceRole } = resolveSupabaseApiKey(env, true);
  const bearer = isServiceRole ? key : String(userJwt || "").trim();
  if (!bearer) return evaluateEntitlement(null, nowMs);

  try {
    const url = `${baseUrl}/rest/v1/user_entitlements?user_id=eq.${encodeURIComponent(
      userId
    )}&select=user_id,tier,status,trial_started_at,trial_expires_at,paid_expires_at,invite_quota,stripe_customer_id&limit=1`;
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: {
        apikey: key,
        Authorization: `Bearer ${bearer}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5_000),
    });
    if (!resp.ok) return evaluateEntitlement(null, nowMs);
    const rows = await resp.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    return evaluateEntitlement(row, nowMs);
  } catch (_) {
    return evaluateEntitlement(null, nowMs);
  }
}

export async function redeemAccessCodeForUserViaSupabase(
  codeHash,
  userJwt,
  env,
  fetchImpl = fetch,
  nowMs = Date.now()
) {
  const token = String(userJwt || "").trim();
  if (!token) return { ok: false, error: "authentication_required" };
  if (!codeHash || codeHash.length !== 64) return { ok: false, error: "invalid_code" };

  const baseUrl = resolveSupabaseBase(env);
  const { key } = resolveSupabaseApiKey(env, false);
  try {
    const resp = await fetchImpl(`${baseUrl}/rest/v1/rpc/redeem_member_access_code`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      body: JSON.stringify({ p_code_hash: codeHash }),
      signal: AbortSignal.timeout(6_000),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        error: String(data?.error || data?.message || `redeem_http_${resp.status}`),
      };
    }
    return {
      ok: true,
      ...evaluateEntitlement(data, nowMs),
    };
  } catch (_) {
    return { ok: false, error: "redeem_network_error" };
  }
}

/**
 * Server-side member entitlement guard for member-only API routes (#16 / #23).
 * Lock UI is presentation-only; this guard prevents non-members from receiving
 * member API responses when authenticated with an inactive/expired/guest JWT
 * or when ENFORCE_MEMBER_ENTITLEMENTS === "1".
 */
export async function checkMemberEntitlement(
  request,
  env,
  {
    verifyAuthImpl = verifyDeskAuth,
    fetchEntitlementImpl = fetchUserEntitlementViaSupabase,
    fetchImpl = fetch,
    nowMs = Date.now(),
  } = {}
) {
  const authHeader = String(request?.headers?.get?.("Authorization") || "").trim();
  const hasBearer = /^Bearer\s+\S+/i.test(authHeader);
  const strictMode = String(env?.ENFORCE_MEMBER_ENTITLEMENTS || "").trim() === "1";

  if (!hasBearer && !strictMode) {
    return { ok: true, enforced: false, entitlement: null };
  }

  if (!hasBearer && strictMode) {
    return {
      ok: false,
      enforced: true,
      status: 403,
      body: {
        error: "membership_required",
        required_tier: "member",
        message: "Active OxideQuant membership is required for this endpoint.",
      },
    };
  }

  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  const auth = await verifyAuthImpl(request, env, "member-guard");
  if (!auth?.ok || !auth.userId) {
    return {
      ok: false,
      enforced: true,
      status: auth?.status || 401,
      body: {
        error: auth?.error || "invalid_token",
        required_tier: "member",
      },
    };
  }

  const entitlement = await fetchEntitlementImpl(auth.userId, jwt, env, fetchImpl, nowMs);
  if (!entitlement?.active) {
    return {
      ok: false,
      enforced: true,
      status: 403,
      body: {
        error: "membership_required",
        required_tier: "member",
        tier: entitlement?.tier || "guest",
        status: entitlement?.status || "inactive",
        message: "Active OxideQuant membership is required for this endpoint.",
      },
    };
  }

  return { ok: true, enforced: true, entitlement };
}
