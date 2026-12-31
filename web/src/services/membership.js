// Single source of truth for membership tiers & server-side entitlement evaluation.
// Server entitlements (`user_entitlements` table / `/api/entitlement`) always take
// precedence over client state; never gate paid features on untrusted client flags alone.
// All prices USD.
import { ASSET_PREFIX, CLOUDFLARE_EDGE_API_BASE, edgeFetch, state } from "../store.js";

export const PAID_MEMBERSHIP_TIERS = new Set(["member", "founding", "pro"]);
export const DEFAULT_TRIAL_DAYS = 14;
export const ACCESS_CODE_SALT = "oxidequant-access-v1:";

export async function hashMemberAccessCode(rawCode) {
  const clean = String(rawCode || "").trim();
  if (!clean || clean.length > 128) return "";
  const bytes = new TextEncoder().encode(`${ACCESS_CODE_SALT}${clean}`);
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function normalizeServerEntitlement(ent, nowMs = Date.now()) {
  if (!ent || typeof ent !== "object") return null;
  const rawTier = String(ent.tier || "guest").trim().toLowerCase();
  const rawStatus = String(ent.status || "inactive").trim().toLowerCase();
  const trialExpiresAt = ent.trial_expires_at ? String(ent.trial_expires_at) : null;
  const paidExpiresAt = ent.paid_expires_at ? String(ent.paid_expires_at) : null;
  const inviteQuota = Math.max(0, Number(ent.invite_quota || 0) || 0);

  if (rawStatus === "revoked") {
    return {
      tier: "guest",
      status: "revoked",
      active: false,
      isPaid: false,
      isTrial: false,
      trialExpired: false,
      trialDaysLeft: 0,
      trialExpiresAt,
      paidExpiresAt,
      inviteQuota: 0,
    };
  }

  if (rawTier === "founding" && rawStatus === "active") {
    return {
      tier: "founding",
      status: "active",
      active: true,
      isPaid: true,
      isTrial: false,
      trialExpired: false,
      trialDaysLeft: 0,
      trialExpiresAt,
      paidExpiresAt: null,
      inviteQuota,
    };
  }

  if ((rawTier === "member" || rawTier === "pro") && rawStatus === "past_due") {
    const paidExpMs = paidExpiresAt ? Date.parse(paidExpiresAt) : NaN;
    const withinGrace = Number.isFinite(paidExpMs) && paidExpMs > nowMs;
    return {
      tier: rawTier,
      status: "past_due",
      active: withinGrace,
      isPaid: withinGrace,
      isTrial: false,
      trialExpired: false,
      trialDaysLeft: 0,
      trialExpiresAt,
      paidExpiresAt,
      inviteQuota: withinGrace ? inviteQuota : 0,
    };
  }

  if ((rawTier === "member" || rawTier === "pro") && rawStatus === "active") {
    const paidExpMs = paidExpiresAt ? Date.parse(paidExpiresAt) : NaN;
    if (Number.isFinite(paidExpMs) && paidExpMs <= nowMs) {
      return {
        tier: "guest",
        status: "expired",
        active: false,
        isPaid: false,
        isTrial: false,
        trialExpired: false,
        trialDaysLeft: 0,
        trialExpiresAt,
        paidExpiresAt,
        inviteQuota: 0,
      };
    }
    return {
      tier: rawTier,
      status: "active",
      active: true,
      isPaid: true,
      isTrial: false,
      trialExpired: false,
      trialDaysLeft: 0,
      trialExpiresAt,
      paidExpiresAt,
      inviteQuota,
    };
  }

  if (rawTier === "trial" || rawStatus === "trialing") {
    const expMs = trialExpiresAt ? Date.parse(trialExpiresAt) : NaN;
    if (!Number.isFinite(expMs) || expMs <= nowMs) {
      return {
        tier: "guest",
        status: "expired",
        active: false,
        isPaid: false,
        isTrial: false,
        trialExpired: true,
        trialDaysLeft: 0,
        trialExpiresAt,
        paidExpiresAt,
        inviteQuota: 0,
      };
    }
    const daysLeft = Math.max(1, Math.ceil((expMs - nowMs) / 86_400_000));
    return {
      tier: "trial",
      status: "trialing",
      active: true,
      isPaid: false,
      isTrial: true,
      trialExpired: false,
      trialDaysLeft: daysLeft,
      trialExpiresAt,
      paidExpiresAt,
      inviteQuota,
    };
  }

  return {
    tier: "guest",
    status: rawStatus === "expired" ? "expired" : "inactive",
    active: false,
    isPaid: false,
    isTrial: false,
    trialExpired: rawStatus === "expired",
    trialDaysLeft: 0,
    trialExpiresAt,
    paidExpiresAt,
    inviteQuota: 0,
  };
}

export function getUserMembershipTier(user, serverEntitlement = null, nowMs = Date.now()) {
  const norm = normalizeServerEntitlement(serverEntitlement, nowMs);
  if (norm && norm.active) return norm.tier;
  if (norm && (norm.status === "expired" || norm.status === "revoked" || norm.status === "past_due")) {
    return "guest";
  }
  if (!user || typeof user !== "object") return "guest";
  // Only trust admin-controlled app_metadata (never client-writable user_metadata)
  const raw = String(user?.app_metadata?.membership_tier ?? "")
    .trim()
    .toLowerCase();
  if (PAID_MEMBERSHIP_TIERS.has(raw)) return raw;
  return "guest";
}

export function getEffectiveMembership(user, serverEntitlement = null, nowMs = Date.now()) {
  const norm = normalizeServerEntitlement(serverEntitlement, nowMs);
  if (norm) return norm;
  const fallbackTier = getUserMembershipTier(user, null, nowMs);
  const isPaid = PAID_MEMBERSHIP_TIERS.has(fallbackTier);
  return {
    tier: fallbackTier,
    status: isPaid ? "active" : "inactive",
    active: isPaid,
    isPaid,
    isTrial: false,
    trialExpired: false,
    trialDaysLeft: 0,
    trialExpiresAt: null,
    paidExpiresAt: null,
    inviteQuota: isPaid ? 2 : 0,
  };
}

export function hasPaidMembership(user, serverEntitlement = null, nowMs = Date.now()) {
  return PAID_MEMBERSHIP_TIERS.has(getUserMembershipTier(user, serverEntitlement, nowMs));
}

export function hasActiveTerminalAccess(user, serverEntitlement = null, nowMs = Date.now()) {
  const eff = getEffectiveMembership(user, serverEntitlement, nowMs);
  return Boolean(eff.active);
}

export function canAccessWheelLab(user, optedIn, serverEntitlement = null, nowMs = Date.now()) {
  return hasPaidMembership(user, serverEntitlement, nowMs) && Boolean(optedIn);
}

export async function fetchServerEntitlement(sb) {
  if (!sb) return null;
  try {
    const { data: sessionData } = await sb.auth.getSession();
    const userId = sessionData?.session?.user?.id;
    if (!userId) return null;
    const { data, error } = await sb
      .from("user_entitlements")
      .select("user_id,tier,status,trial_started_at,trial_expires_at,paid_expires_at,invite_quota")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return null;
    return data;
  } catch (_) {
    return null;
  }
}

export async function redeemMemberAccessCode(rawCode, sb) {
  if (!sb) return { ok: false, error: "authentication_required" };
  const codeHash = await hashMemberAccessCode(rawCode);
  if (!codeHash) return { ok: false, error: "invalid_code" };
  try {
    const { data, error } = await sb.rpc("redeem_member_access_code", {
      p_code_hash: codeHash,
    });
    if (error) {
      return { ok: false, error: String(error.message || "redeem_failed") };
    }
    if (!data?.ok) {
      return { ok: false, error: String(data?.error || "invalid_code") };
    }
    return { ok: true, entitlement: data };
  } catch (_) {
    return { ok: false, error: "redeem_network_error" };
  }
}

function billingApiUrl(path) {
  const clean = String(path || "").replace(/^\/+/, "");
  if (state.runtimeMode === "server") return `${ASSET_PREFIX}${clean}`;
  return `${CLOUDFLARE_EDGE_API_BASE}/${clean}`;
}

export async function fetchBillingStatus(fetchImpl = edgeFetch) {
  try {
    const resp = await fetchImpl(billingApiUrl("api/billing/status"), {
      method: "GET",
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch (_) {
    return null;
  }
}

export async function startStripeCheckout(plan, sb, fetchImpl = edgeFetch) {
  if (!sb) return { ok: false, error: "authentication_required" };
  try {
    const { data: sessionData } = await sb.auth.getSession();
    const session = sessionData?.session;
    if (!session?.access_token) {
      return { ok: false, error: "authentication_required" };
    }
    const resp = await fetchImpl(billingApiUrl("api/billing/checkout"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ plan }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.checkout_url) {
      return { ok: false, error: String(data?.error || "checkout_failed") };
    }
    return { ok: true, checkout_url: data.checkout_url, session_id: data.session_id };
  } catch (_) {
    return { ok: false, error: "checkout_network_error" };
  }
}

export async function openStripeBillingPortal(sb, fetchImpl = edgeFetch) {
  if (!sb) return { ok: false, error: "authentication_required" };
  try {
    const { data: sessionData } = await sb.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) return { ok: false, error: "authentication_required" };
    const resp = await fetchImpl(billingApiUrl("api/billing/portal"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.portal_url) {
      return { ok: false, error: String(data?.error || "portal_failed") };
    }
    return { ok: true, portal_url: data.portal_url };
  } catch (_) {
    return { ok: false, error: "portal_network_error" };
  }
}

export const MEMBERSHIP_TIERS = [
  {
    id: "guest",
    name: "Guest",
    nameZh: "访客",
    priceLabel: "Free",
    priceLabelZh: "免费",
    tagline: "Public proof, no terminal",
    taglineZh: "只看公开证据，不进终端",
    features: [
      "Validation Badge samples and audit write-ups",
      "13F lag explainers and free calculators",
      "Request a private access code",
    ],
    featuresZh: ["Validation Badge 样例与审计文章", "13F 滞后讲解与免费计算器", "申请私人 access code"],
  },
  {
    id: "member",
    name: "Member",
    nameZh: "会员",
    priceLabel: "US$15/mo billed annually",
    priceLabelZh: "US$15/月（年付）",
    altPriceLabel: "US$19/mo monthly",
    altPriceLabelZh: "月付 US$19/月",
    tagline: "The full private terminal",
    taglineZh: "完整私人终端",
    features: [
      "Trade Coach: Canada ACB / US FIFO cost basis + psychological bias audits",
      "Stock dossier, backtest with Validation Badge, walk-forward optimizer",
      "Live SEC 13F explorer and sector rotation heatmap",
      "Paper trading desk, web and mobile, one membership",
      "Non-expiring alerts & Members-only opt-in Wheel Income & Risk-Reward Lab",
    ],
    featuresZh: [
      "Trade Coach：加拿大 ACB / 美国 FIFO 成本 + 心理偏差审计",
      "个股 dossier、带 Validation Badge 的回测、walk-forward 优化",
      "实时 SEC 13F 探索与板块轮动热力图",
      "Paper 交易台，网页与移动端一个会员",
      "永不过期预警 & 会员专属 Opt-in：Wheel 收租与风险回报实验室",
    ],
  },
  {
    id: "founding",
    name: "Founding Member",
    nameZh: "创始会员",
    priceLabel: "US$299 one-time",
    priceLabelZh: "US$299 一次性",
    altPriceLabel: "First 50 seats only",
    altPriceLabelZh: "仅限前 50 席",
    tagline: "Member forever",
    taglineZh: "终身会员",
    features: [
      "Everything in Member, for life",
      "Founding badge and club ledger listing",
      "Direct feedback channel and 2 invite codes to give away",
    ],
    featuresZh: ["会员全部权益，终身有效", "创始徽章与俱乐部名册", "直达反馈通道 + 2 个可赠送的邀请码"],
  },
];

export const MEMBERSHIP_RULES = [
  "Access code is the front door; membership keeps the desk.",
  "14-day trial for access-code cohorts before the paywall.",
  "14-day refund, no questions. Annual-first pricing, no fake anchors. All prices USD.",
  "We sell the audit, never signals or promised returns.",
  "Mobile app is sign-in only and reads server entitlement; checkout happens on the web.",
];

export const MEMBERSHIP_RULES_ZH = [
  "Access code 是大门，会员费是房子。",
  "Access code 用户先享 14 天 trial，再进付费墙。",
  "14 天无理由退款。年付优先，不玩假锚点。价格均为美元。",
  "我们卖审计，不卖信号、不承诺收益。",
  "移动端只登录、读服务端会员状态；结账在网页完成。",
];
