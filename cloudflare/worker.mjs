import { AutonomousBrokerDO } from "./brokerDO.mjs";
import {
  handleEdgeAiInsight,
  handleEdgeAiModels,
  handleEdgeAiStatus,
} from "./geminiAi.mjs";
import {
  fetchCachedIntel,
  fetchEdgeBatchFundamentals,
  fetchEdgeFundamentals,
  fetchEdgeMarketPulse,
  fetchEdgeNews,
  fetchEdgeSectorTrends,
  fetchEdgeWatchlistQuotes,
  getKvBudgetSnapshot,
  isCryptoSymbol,
  loadEdgeMarketCandles,
} from "./marketData.mjs";
import { getWasm } from "./wasmEngine.mjs";

export { AutonomousBrokerDO };

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https:",
    "frame-src https://challenges.cloudflare.com",
    "connect-src 'self' ws: wss: https://oxide-quant.zhifanli2000.workers.dev https://ocelzaeagahhwmreothi.supabase.co wss://ocelzaeagahhwmreothi.supabase.co https://challenges.cloudflare.com https://generativelanguage.googleapis.com https://quote.cnbc.com https://ts-api.cnbc.com https://symlookup.cnbc.com https://api.queryly.com https://api.rss2json.com https://data-api.binance.vision https://api.exchange.coinbase.com https://api.coinbase.com https://api.twelvedata.com",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
};

function resolveAllowedOrigin(request, env) {
  const origin = request?.headers?.get("Origin") || "";
  if (!origin) return "";
  const extra = String(env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    origin.startsWith("http://localhost:") ||
    origin.startsWith("http://127.0.0.1:") ||
    origin === "https://oxide-quant.zhifanli2000.workers.dev" ||
    origin === "https://zhifanl.github.io" ||
    origin.endsWith(".zhifanli2000.workers.dev") ||
    extra.includes(origin)
  ) {
    return origin;
  }
  return "";
}

function buildCorsHeaders(request, env) {
  const allowed = resolveAllowedOrigin(request, env);
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Oxide-Desk, X-Turnstile-Token",
    "Access-Control-Expose-Headers":
      "X-Oxide-Colo, X-Oxide-Edge-Cache, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After",
    Vary: "Origin",
  };
  if (allowed) {
    headers["Access-Control-Allow-Origin"] = allowed;
  }
  return headers;
}

const DEFAULT_SUPABASE_URL = "https://ocelzaeagahhwmreothi.supabase.co";
const MAX_JSON_BODY_BYTES = 2_000_000;

let cachedPublicJwks = {
  url: "",
  keys: null,
  expiresAt: 0,
};

class PayloadTooLargeError extends Error {
  constructor() {
    super("request_too_large");
    this.name = "PayloadTooLargeError";
  }
}

async function readBoundedJson(request, maxBytes = MAX_JSON_BODY_BYTES) {
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel("payload_too_large");
          } catch (_) {}
          throw new PayloadTooLargeError();
        }
        chunks.push(value);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch (_) {}
  }
  if (total === 0) return {};
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    merged.set(ch, offset);
    offset += ch.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(merged));
}

function base64UrlToBytes(input) {
  const padded = String(input || "").replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + "=".repeat(padLen));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function getSupabasePublicJwks(supabaseBaseUrl, forceRefresh = false) {
  const jwksUrl = `${supabaseBaseUrl}/auth/v1/.well-known/jwks.json`;
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedPublicJwks.keys &&
    cachedPublicJwks.url === jwksUrl &&
    now < cachedPublicJwks.expiresAt
  ) {
    return cachedPublicJwks.keys;
  }
  const resp = await fetch(jwksUrl, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5_000),
  });
  if (!resp.ok) throw new Error(`jwks_http_${resp.status}`);
  const data = await resp.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  cachedPublicJwks = {
    url: jwksUrl,
    keys,
    expiresAt: now + 3_600_000,
  };
  return keys;
}

function withEnvironmentNamespace(env, rawDeskId) {
  const clean = sanitizeDeskId(rawDeskId);
  if (String(env?.OXIDE_ENV || "") === "preview") {
    const alias = sanitizeDeskId(env?.PREVIEW_ALIAS || "pr").slice(0, 18);
    if (clean.startsWith("preview_")) return clean;
    return sanitizeDeskId(`preview_${alias}_${clean}`);
  }
  return clean;
}

async function verifyDeskAuth(request, env, fallbackDeskId) {
  const jwtSecret = String(env?.SUPABASE_JWT_SECRET || "").trim();
  const supabaseBaseUrl = String(env?.SUPABASE_URL || DEFAULT_SUPABASE_URL)
    .trim()
    .replace(/\/+$/, "");
  const requireAuth = String(env?.REQUIRE_DESK_AUTH || "").toLowerCase() === "true";

  const authHeader = request.headers.get("Authorization") || "";
  let token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    const protocols = (request.headers.get("Sec-WebSocket-Protocol") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const idx = protocols.indexOf("oxide-auth");
    if (idx >= 0 && protocols[idx + 1]) token = protocols[idx + 1];
  }

  if (!token) {
    if (requireAuth) {
      return { ok: false, status: 401, error: "missing_bearer_token" };
    }
    const fallback = sanitizeDeskId(fallbackDeskId);
    // Guest desks are random >=80-bit IDs minted client-side; user_* desks
    // strictly require a verified ES256/HS256 JWT so they can never be claimed by UUID.
    if (/^desk_[a-zA-Z0-9_-]{16,}$/.test(fallback)) {
      return {
        ok: true,
        deskId: withEnvironmentNamespace(env, fallback),
        authenticated: false,
      };
    }
    return { ok: false, status: 401, error: "missing_bearer_token" };
  }

  try {
    const parts = token.split(".");
    if (parts.length !== 3) return { ok: false, status: 401, error: "invalid_jwt_format" };
    const [hB64, pB64, sB64] = parts;
    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(hB64)));
    const signedInput = new TextEncoder().encode(`${hB64}.${pB64}`);
    const sigBytes = base64UrlToBytes(sB64);

    let valid = false;
    if (header?.alg === "ES256") {
      let keys = await getSupabasePublicJwks(supabaseBaseUrl, false);
      let jwk = keys.find(
        (k) => k?.kty === "EC" && k?.crv === "P-256" && (!header.kid || k.kid === header.kid)
      );
      if (!jwk && header.kid) {
        keys = await getSupabasePublicJwks(supabaseBaseUrl, true);
        jwk = keys.find((k) => k?.kty === "EC" && k?.crv === "P-256" && k.kid === header.kid);
      }
      if (!jwk) return { ok: false, status: 401, error: "unknown_jwt_kid" };
      const pubKey = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      );
      valid = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        pubKey,
        sigBytes,
        signedInput
      );
    } else if (header?.alg === "HS256" && jwtSecret) {
      const hmacKey = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(jwtSecret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["verify"]
      );
      valid = await crypto.subtle.verify("HMAC", hmacKey, sigBytes, signedInput);
    } else {
      return { ok: false, status: 401, error: "unsupported_jwt_alg" };
    }

    if (!valid) return { ok: false, status: 401, error: "invalid_jwt_signature" };

    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(pB64)));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload?.exp || Number(payload.exp) <= nowSec) {
      return { ok: false, status: 401, error: "jwt_expired" };
    }
    const aud = Array.isArray(payload?.aud) ? payload.aud : [payload?.aud];
    if (!aud.includes("authenticated")) {
      return { ok: false, status: 401, error: "invalid_jwt_audience" };
    }
    if (header?.alg === "ES256" && payload?.iss !== `${supabaseBaseUrl}/auth/v1`) {
      return { ok: false, status: 401, error: "invalid_jwt_issuer" };
    } else if (payload?.iss && payload.iss !== `${supabaseBaseUrl}/auth/v1`) {
      return { ok: false, status: 401, error: "invalid_jwt_issuer" };
    }
    const sub = String(payload?.sub || "").trim();
    if (!sub) return { ok: false, status: 401, error: "missing_jwt_sub" };
    return {
      ok: true,
      deskId: withEnvironmentNamespace(env, `user_${sub}`),
      authenticated: true,
    };
  } catch (_) {
    return { ok: false, status: 401, error: "jwt_verification_failed" };
  }
}

function jsonResponse(body, status = 200, extraHeaders = {}, corsHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders,
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function rawJsonResponse(rawJson, status = 200, extraHeaders = {}, corsHeaders = {}) {
  return new Response(rawJson, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders,
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function sanitizeDeskId(raw) {
  const cleaned = String(raw || "default")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);
  return cleaned || "default";
}

function inferMeta(symbol, universeMap) {
  const upper = String(symbol || "").toUpperCase();
  const found = universeMap.get(upper);
  if (found) return found;
  const isCrypto = isCryptoSymbol(upper);
  const isMf = upper.length === 5 && upper.endsWith("X");
  return {
    symbol: upper,
    name: `${upper} (Live Exchange Security)`,
    universe: isCrypto ? "Crypto Spot" : isMf ? "Mutual Funds" : "Listed Equities",
    issuer_or_industry: isCrypto
      ? "Digital Asset"
      : isMf
      ? "Open-End Mutual Fund"
      : "Live Market Series",
    sector: isCrypto ? "crypto_spot" : isMf ? "mutual_fund" : "listed_equity",
    sector_label: isCrypto ? "Digital Assets (24/7)" : isMf ? "Mutual Funds" : "Listed Equities",
    trading_days_per_year: isCrypto ? 365.25 : 252,
  };
}

async function getLiveUniverseMap(env, ctx) {
  const map = new Map();
  let uni = null;
  try {
    const res = await fetchCachedIntel(env, ctx, "universe", new URLSearchParams());
    uni = res.data;
    for (const inst of uni?.instruments || []) {
      if (inst?.symbol) map.set(inst.symbol.toUpperCase(), inst);
    }
  } catch (_) {}
  return { uni, map };
}

async function resolveSymbolOrDefault(env, ctx, requested) {
  const clean = String(requested || "").trim().toUpperCase();
  if (clean) return clean;
  const { uni } = await getLiveUniverseMap(env, ctx);
  return (
    uni?.default_watchlist?.[0] ||
    uni?.instruments?.[0]?.symbol ||
    "STRESS-REGIME"
  );
}

async function verifyTurnstileCanonical(request, env, token, expectedAction) {
  const expectedHostnames = new Set(
    String(env.TURNSTILE_HOSTNAMES || "")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean)
  );

  if (
    !env.TURNSTILE_SECRET ||
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 2048 ||
    expectedHostnames.size === 0
  ) {
    return { ok: false, status: 403, reason: "missing_or_invalid_turnstile_input" };
  }

  let result;
  try {
    const clientIp = request.headers.get("CF-Connecting-IP") || "";
    const body = new URLSearchParams({
      secret: env.TURNSTILE_SECRET,
      response: token,
    });
    if (clientIp) body.set("remoteip", clientIp);

    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body,
    });
    if (!r.ok) throw new Error(`siteverify_http_${r.status}`);
    result = await r.json();
  } catch (_) {
    return { ok: false, status: 403, reason: "siteverify_upstream_error" };
  }

  const errCodes = Array.isArray(result?.["error-codes"]) ? result["error-codes"] : [];
  if (
    !result?.success ||
    result.action !== expectedAction ||
    !expectedHostnames.has(result.hostname)
  ) {
    return {
      ok: false,
      status: 403,
      reason: "turnstile_verification_failed",
      error_codes: errCodes,
    };
  }

  return { ok: true, hostname: result.hostname, action: result.action };
}

const INVITE_COOKIE_NAME = "oxide_invite_session";
const INVITE_SALT = "oxidequant-invite-v1:";
const INVITE_FALLBACK_SHA256 =
  "13a8af6c056369992fd5739031970e1b8434eea02d64baa3a15a02022bfb4121";
const INVITE_TTL_SEC = 30 * 24 * 3600;
const inviteAttemptMap = new Map();

function bytesFromHex(hex) {
  const clean = String(hex || "").trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function hexFromBytes(bytes) {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqualBytes(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  if (typeof crypto?.subtle?.timingSafeEqual === "function") {
    try {
      return crypto.subtle.timingSafeEqual(a, b);
    } catch (_) {}
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256Bytes(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(buf);
}

async function getInviteSigningKey(env) {
  const rawSecret =
    String(env?.INVITE_SIGNING_SECRET || env?.INVITE_CODE || INVITE_FALLBACK_SHA256);
  const keyBytes = await sha256Bytes(`oxide-cookie-sign-v1:${rawSecret}`);
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function createSignedInviteCookieValue(env) {
  const expMs = Date.now() + INVITE_TTL_SEC * 1000;
  const payload = `v1.${expMs}`;
  const key = await getInviteSigningKey(env);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${hexFromBytes(sig)}`;
}

function parseCookieHeader(headerVal, name) {
  const raw = String(headerVal || "");
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

async function isInviteCookieValid(request, env) {
  const token = parseCookieHeader(request.headers.get("Cookie"), INVITE_COOKIE_NAME);
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const expMs = Number(parts[1]);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return false;
  const providedSig = bytesFromHex(parts[2]);
  if (!providedSig) return false;
  const key = await getInviteSigningKey(env);
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`v1.${parts[1]}`))
  );
  return constantTimeEqualBytes(providedSig, expectedSig);
}

async function verifySubmittedInviteCode(submitted, env) {
  const clean = String(submitted || "").trim();
  if (!clean || clean.length > 128) return false;
  const submittedDigest = await sha256Bytes(`${INVITE_SALT}${clean}`);
  const expectedDigest = env?.INVITE_CODE
    ? await sha256Bytes(`${INVITE_SALT}${String(env.INVITE_CODE).trim()}`)
    : bytesFromHex(INVITE_FALLBACK_SHA256);
  return constantTimeEqualBytes(submittedDigest, expectedDigest);
}

function checkInviteRateLimit(ip) {
  const now = Date.now();
  const windowMs = 15 * 60_000;
  if (inviteAttemptMap.size > 500) inviteAttemptMap.clear();
  const rec = inviteAttemptMap.get(ip);
  if (!rec || now - rec.firstTs > windowMs) {
    return { blocked: false };
  }
  if (rec.count >= 10) {
    return { blocked: true, retryAfterSec: Math.ceil((windowMs - (now - rec.firstTs)) / 1000) };
  }
  return { blocked: false };
}

function recordInviteFailure(ip) {
  const now = Date.now();
  const windowMs = 15 * 60_000;
  const rec = inviteAttemptMap.get(ip);
  if (!rec || now - rec.firstTs > windowMs) {
    inviteAttemptMap.set(ip, { count: 1, firstTs: now });
  } else {
    rec.count += 1;
  }
}

// Tiered Per-IP API Rate Limiter & $0.00 Free-Tier Budget Guardrail
const API_RATE_LIMIT_TIERS = {
  read: { limit: 120, windowMs: 60_000 },
  compute: { limit: 35, windowMs: 60_000 },
  broker: { limit: 45, windowMs: 60_000 },
  ai: { limit: 15, windowMs: 60_000 },
  auth: { limit: 20, windowMs: 15 * 60_000 },
};
const apiRateMap = new Map();
let isolateDayBucket = Math.floor(Date.now() / 86_400_000);
let isolateRequestsToday = 0;
let lastBudgetWebhookMs = 0;

function resolveRateTier(path) {
  if (path === "/api/invite/verify" || path === "/api/turnstile/verify") return "auth";
  if (path.startsWith("/api/ai/")) return "ai";
  if (path.startsWith("/api/live/")) return "broker";
  if (
    path === "/api/screener" ||
    path === "/api/backtest" ||
    path === "/api/compare" ||
    path === "/api/optimize" ||
    path === "/api/portfolio" ||
    path === "/api/investor/dossier" ||
    path === "/api/compare/tickers" ||
    path === "/api/valuation/dcf" ||
    path === "/api/income/drip" ||
    path === "/api/psychology/analyze" ||
    path === "/api/disciplines/portfolio" ||
    path === "/api/masters/portfolio"
  ) {
    return "compute";
  }
  return "read";
}

function checkApiRateLimit(ip, path) {
  const tier = resolveRateTier(path);
  const spec = API_RATE_LIMIT_TIERS[tier] || API_RATE_LIMIT_TIERS.read;
  const now = Date.now();
  if (apiRateMap.size > 1200) {
    for (const [k, v] of apiRateMap.entries()) {
      if (now >= v.resetAt) apiRateMap.delete(k);
    }
    if (apiRateMap.size > 1200) apiRateMap.clear();
  }
  const key = `${tier}:${ip}`;
  let rec = apiRateMap.get(key);
  if (!rec || now >= rec.resetAt) {
    rec = { count: 1, resetAt: now + spec.windowMs };
    apiRateMap.set(key, rec);
  } else {
    rec.count += 1;
  }
  const remaining = Math.max(0, spec.limit - rec.count);
  const retryAfterSec = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
  const headers = {
    "X-RateLimit-Limit": String(spec.limit),
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Reset": String(Math.ceil(rec.resetAt / 1000)),
  };
  if (rec.count > spec.limit) {
    return { allowed: false, tier, limit: spec.limit, retryAfterSec, headers };
  }
  return { allowed: true, tier, limit: spec.limit, retryAfterSec: 0, headers };
}

function notifyBudgetWebhookIfConfigured(env, ctx, eventName, detail) {
  const hookUrl = String(env?.BUDGET_ALERT_WEBHOOK_URL || "").trim();
  if (!hookUrl || !/^https:\/\//.test(hookUrl)) return;
  const now = Date.now();
  if (now - lastBudgetWebhookMs < 6 * 3_600_000) return;
  lastBudgetWebhookMs = now;
  const text = `[OxideQuant $0 Budget Guard] ${eventName}: ${JSON.stringify(detail)}`;
  const p = fetch(hookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: text, text }),
    signal: AbortSignal.timeout(4_000),
  }).catch(() => {});
  if (ctx) ctx.waitUntil(p);
}

function trackIsolateTrafficBudget(env, ctx, colo) {
  const curDay = Math.floor(Date.now() / 86_400_000);
  if (curDay !== isolateDayBucket) {
    isolateDayBucket = curDay;
    isolateRequestsToday = 0;
  }
  isolateRequestsToday += 1;
  // Soft alert if a single isolate handles >= 25,000 API calls in one UTC day (25% of 100k Free Plan)
  if (isolateRequestsToday === 25_000) {
    console.warn(
      JSON.stringify({
        event: "free_tier_request_guard_warning",
        isolate_requests_today: isolateRequestsToday,
        colo,
      })
    );
    notifyBudgetWebhookIfConfigured(env, ctx, "High Daily API Volume", {
      isolate_requests_today: isolateRequestsToday,
      daily_free_cap: 100000,
      colo,
    });
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const colo = request.cf?.colo || "EDGE";

    const corsHeaders = buildCorsHeaders(request, env);
    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (path.startsWith("/api/") && contentLength > 2_000_000) {
      return jsonResponse({ error: "request_too_large" }, 413, {}, corsHeaders);
    }

    if (request.method === "OPTIONS" && path.startsWith("/api/")) {
      return new Response(null, {
        status: 204,
        headers: {
          ...corsHeaders,
          ...SECURITY_HEADERS,
        },
      });
    }

    if (!path.startsWith("/api/")) {
      if (env.ASSETS) {
        const assetResp = await env.ASSETS.fetch(request);
        const headers = new Headers(assetResp.headers);
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
          if (!headers.has(k)) headers.set(k, v);
        }
        headers.set("X-Oxide-Colo", colo);
        return new Response(assetResp.body, {
          status: assetResp.status,
          statusText: assetResp.statusText,
          headers,
        });
      }
      return new Response("Not Found", { status: 404, headers: SECURITY_HEADERS });
    }

    const clientIp =
      request.headers.get("CF-Connecting-IP") ||
      request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
      "unknown";
    trackIsolateTrafficBudget(env, ctx, colo);
    const rl = checkApiRateLimit(clientIp, path);
    if (!rl.allowed) {
      console.warn(
        JSON.stringify({
          event: "api_rate_limited",
          tier: rl.tier,
          path,
          colo,
        })
      );
      return jsonResponse(
        {
          error: "rate_limited",
          tier: rl.tier,
          limit: rl.limit,
          retry_after_sec: rl.retryAfterSec,
          message: `Rate limit exceeded (${rl.limit} req/window for ${rl.tier} tier). Retry in ${rl.retryAfterSec}s.`,
        },
        429,
        {
          ...rl.headers,
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "no-store",
          "X-Oxide-Colo": colo,
        },
        corsHeaders
      );
    }

    const replyJson = (body, status = 200, extraHeaders = {}) =>
      jsonResponse(body, status, { ...rl.headers, ...extraHeaders }, corsHeaders);
    const replyRawJson = (rawJson, status = 200, extraHeaders = {}) =>
      rawJsonResponse(rawJson, status, { ...rl.headers, ...extraHeaders }, corsHeaders);

    try {
      // 1. Edge Health & Capabilities Discovery
      if (path === "/api/health" && request.method === "GET") {
        const tsEnabled = Boolean(env.TURNSTILE_SECRET && env.TURNSTILE_SITEKEY);
        return replyJson(
          {
            status: "ok",
            engine: "cloudflare-edge-rust-wasm",
            version: "6.6.0",
            edge_colo: colo,
            turnstile_sitekey: tsEnabled ? env.TURNSTILE_SITEKEY : null,
            capabilities: {
              durable_object_sqlite_24_7: Boolean(env.BROKER_DO),
              websocket_streaming: Boolean(env.BROKER_DO),
              kv_13f_cache: Boolean(env.OXIDE_INTEL_KV),
              turnstile_siteverify: tsEnabled,
              invite_gate: true,
              sec_13f_categories: 11,
              market_sectors: 31,
              sector_heatmap_horizons: ["1d", "3d", "5d", "30d", "90d", "ytd"],
              quant_strategies: 8,
              factor_disciplines: 10,
              validation_invariants: 20,
              browser_wasm_offload: true,
              multi_cap_screener_max: 500,
              tiered_rate_limiting: true,
            },
            rate_limits: {
              read_per_min: API_RATE_LIMIT_TIERS.read.limit,
              compute_per_min: API_RATE_LIMIT_TIERS.compute.limit,
              broker_per_min: API_RATE_LIMIT_TIERS.broker.limit,
              ai_per_min: API_RATE_LIMIT_TIERS.ai.limit,
              auth_per_15m: 10,
            },
            cost_guard: {
              plan: "free_tier_hard_capped",
              target_spend_usd: 0,
              kv_budget: getKvBudgetSnapshot(),
              webhook_alert_configured: Boolean(env?.BUDGET_ALERT_WEBHOOK_URL),
            },
          },
          200,
          { "X-Oxide-Colo": colo }
        );
      }

      // 1b. Invitation-Only Access Gate Endpoints (Constant-Time + Signed HttpOnly Cookie)
      if (path === "/api/invite/status" && request.method === "GET") {
        const unlocked = await isInviteCookieValid(request, env);
        return replyJson(
          { required: true, unlocked },
          200,
          { "Cache-Control": "no-store", "X-Oxide-Colo": colo }
        );
      }

      if (path === "/api/invite/verify" && request.method === "POST") {
        const clientIp =
          request.headers.get("CF-Connecting-IP") ||
          request.headers.get("X-Forwarded-For") ||
          "unknown";
        const rl = checkInviteRateLimit(clientIp);
        if (rl.blocked) {
          return replyJson(
            { unlocked: false, error: "rate_limited", retry_after_sec: rl.retryAfterSec },
            429,
            { "Cache-Control": "no-store", "Retry-After": String(rl.retryAfterSec || 60) }
          );
        }
        const body = await readBoundedJson(request);
        const ok = await verifySubmittedInviteCode(body?.code, env);
        if (!ok) {
          recordInviteFailure(clientIp);
          return replyJson(
            { unlocked: false, error: "invalid_invite_code" },
            401,
            { "Cache-Control": "no-store" }
          );
        }
        inviteAttemptMap.delete(clientIp);
        const cookieVal = await createSignedInviteCookieValue(env);
        const isHttps = url.protocol === "https:";
        const setCookie = `${INVITE_COOKIE_NAME}=${encodeURIComponent(
          cookieVal
        )}; Path=/; Max-Age=${INVITE_TTL_SEC}; HttpOnly; SameSite=Lax${isHttps ? "; Secure" : ""}`;
        return replyJson(
          { unlocked: true },
          200,
          { "Cache-Control": "no-store", "Set-Cookie": setCookie, "X-Oxide-Colo": colo }
        );
      }

      if (path === "/api/invite/lock" && request.method === "POST") {
        const isHttps = url.protocol === "https:";
        const clearCookie = `${INVITE_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${
          isHttps ? "; Secure" : ""
        }`;
        return replyJson(
          { unlocked: false },
          200,
          { "Cache-Control": "no-store", "Set-Cookie": clearCookie, "X-Oxide-Colo": colo }
        );
      }

      // 2. 2-Tier Cloudflare Edge Cache + Workers KV SEC 13F & Universe Endpoint
      if (path === "/api/intel" && request.method === "GET") {
        const action = url.searchParams.get("action") || "universe";
        const { data, status, cacheStatus, kvKey } = await fetchCachedIntel(
          env,
          ctx,
          action,
          url.searchParams,
          (info) =>
            notifyBudgetWebhookIfConfigured(env, ctx, "KV Write Budget >= 80%", {
              ...info,
              colo,
            })
        );
        console.log(
          JSON.stringify({
            event: "edge_intel_query",
            action,
            kvKey,
            cacheStatus,
            colo,
          })
        );
        return replyJson(data, status, {
          "X-Oxide-Edge-Cache": cacheStatus,
          "X-Oxide-Colo": colo,
        });
      }

      // 2b. Live Macro Pulse, Yield Curve & 31-Sector Heatmap (Edge-Cached 90s, 0 KV writes)
      if (path === "/api/market-pulse" && request.method === "GET") {
        const pulse = await fetchEdgeMarketPulse(ctx);
        return replyJson(pulse, 200, { "X-Oxide-Colo": colo });
      }

      // 2b-ii. Multi-Horizon Sector & Industry Rotation Trends (1D, 3D, 5D, 30D, 90D, YTD — Edge-Cached 10m)
      if (path === "/api/sector-trends" && request.method === "GET") {
        const rawSyms = (url.searchParams.get("symbols") || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const trends = await fetchEdgeSectorTrends(ctx, rawSyms.length ? rawSyms : null);
        return replyJson(trends, 200, {
          "X-Oxide-Colo": colo,
          "Cache-Control": "public, max-age=300",
        });
      }

      // 2c. Batched Watchlist Live Quotes, Extended Hours, Catalyst Dates & Optional Sparklines
      if (path === "/api/watchlist-quotes" && request.method === "POST") {
        const body = await readBoundedJson(request);
        const includeSpark = Boolean(body.include_sparklines);
        const wasmForSpark = includeSpark ? getWasm() : null;
        const result = await fetchEdgeWatchlistQuotes(
          wasmForSpark,
          body.symbols || [],
          includeSpark,
          ctx
        );
        return replyJson(result, 200, { "X-Oxide-Colo": colo });
      }

      // 2c-ii. Batched Live Fundamentals & Peer Snapshots (CORS-enabled for static WASM mirror)
      if (path === "/api/fundamentals/batch" && request.method === "POST") {
        const body = await readBoundedJson(request);
        const syms = Array.from(
          new Set(
            (body.symbols || [])
              .map((s) => String(s || "").trim().toUpperCase())
              .filter(Boolean)
          )
        ).slice(0, 50);
        const batchMap = await fetchEdgeBatchFundamentals(syms);
        const fundamentals = {};
        for (const [k, v] of batchMap.entries()) fundamentals[k] = v;
        return replyJson(
          { fetched_at: new Date().toISOString(), fundamentals },
          200,
          { "X-Oxide-Colo": colo, "Cache-Control": "public, max-age=90" }
        );
      }

      // 2d. Edge-Cached Raw OHLCV Candles Endpoint (allows Browser WASM to offload 12,000-bar compute at 0ms CF CPU)
      if (path === "/api/candles" && request.method === "GET") {
        const wasm = getWasm();
        const symbol = await resolveSymbolOrDefault(env, ctx, url.searchParams.get("symbol"));
        const tf = url.searchParams.get("timeframe") || "1d";
        const limit = Math.max(60, Math.min(12_000, Number(url.searchParams.get("limit")) || 2_520));
        const seed = Number(url.searchParams.get("seed")) || 0;
        const tdKey = url.searchParams.get("twelve_data_key") || "";
        const ds = await loadEdgeMarketCandles(wasm, symbol, tf, limit, seed, ctx, tdKey, false);
        return replyJson(ds, 200, {
          "X-Oxide-Colo": colo,
          "Cache-Control": "public, max-age=60",
        });
      }

      // 3. Canonical Cloudflare Turnstile Server-Side Siteverify Endpoint
      if (path === "/api/turnstile/verify" && request.method === "POST") {
        const payload = await readBoundedJson(request).catch((e) => {
          if (e instanceof PayloadTooLargeError) throw e;
          return {};
        });
        const token = payload["cf-turnstile-response"] || payload.token || "";
        const verdict = await verifyTurnstileCanonical(request, env, token, "auth_submit");
        if (!verdict.ok) {
          return replyJson(
            {
              verified: false,
              reason: verdict.reason,
              error_codes: verdict.error_codes || [],
            },
            verdict.status,
            { "X-Oxide-Colo": colo }
          );
        }
        return replyJson(
          { verified: true, action: verdict.action, hostname: verdict.hostname },
          200,
          { "X-Oxide-Colo": colo }
        );
      }

      // 3b. $0.00 Free-Tier Google Gemini Co-Analyst Endpoints (Live Model Discovery + Edge-Cached Grounded JSON)
      if (path === "/api/ai/status" && request.method === "GET") {
        const st = await handleEdgeAiStatus(env);
        return replyJson(st, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/ai/models" && request.method === "GET") {
        const modelsPayload = await handleEdgeAiModels(request, env);
        return replyJson(modelsPayload, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/ai/insight" && request.method === "POST") {
        const payload = await readBoundedJson(request);
        const result = await handleEdgeAiInsight(request, env, ctx, payload);
        return replyJson(result.body, result.status, { "X-Oxide-Colo": colo });
      }

      // 4. Phase 2: 24/7 Autonomous SQLite Durable Object Paper Broker + WebSocket Streaming
      if (path === "/api/live/ws") {
        if (!env.BROKER_DO) {
          return replyJson({ error: "Durable Object binding unavailable" }, 503);
        }
        const auth = await verifyDeskAuth(request, env, url.searchParams.get("desk") || "default");
        if (!auth.ok) {
          return replyJson({ error: auth.error }, auth.status);
        }
        const stub = env.BROKER_DO.getByName(auth.deskId);
        const forwarded = new URL(request.url);
        forwarded.searchParams.set("desk", auth.deskId);
        return stub.fetch(new Request(forwarded.toString(), request));
      }

      if (path === "/api/live/status" && request.method === "GET") {
        if (!env.BROKER_DO) return replyJson({ error: "Durable Object binding unavailable" }, 503);
        const auth = await verifyDeskAuth(
          request,
          env,
          url.searchParams.get("desk") || request.headers.get("X-Oxide-Desk") || "default"
        );
        if (!auth.ok) {
          return replyJson({ error: auth.error }, auth.status);
        }
        const prefSym = url.searchParams.get("symbol") || "";
        const stub = env.BROKER_DO.getByName(auth.deskId);
        const snap = await stub.getStatus(auth.deskId, prefSym);
        return replyJson(snap, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/live/control" && request.method === "POST") {
        if (!env.BROKER_DO) return replyJson({ error: "Durable Object binding unavailable" }, 503);
        const body = await readBoundedJson(request);
        const auth = await verifyDeskAuth(
          request,
          env,
          body.desk_id ||
            url.searchParams.get("desk") ||
            request.headers.get("X-Oxide-Desk") ||
            "default"
        );
        if (!auth.ok) {
          return replyJson({ error: auth.error }, auth.status);
        }
        const stub = env.BROKER_DO.getByName(auth.deskId);
        const snap = await stub.applyControl(auth.deskId, body);
        return replyJson(snap, 200, { "X-Oxide-Colo": colo });
      }

      // 5. Edge Rust-WASM Quantitative & Dossier Endpoints
      const wasm = getWasm();

      if (path === "/api/catalog" && request.method === "GET") {
        const cat = JSON.parse(wasm.wasm_catalog_json());
        const { uni } = await getLiveUniverseMap(env, ctx);
        if (Array.isArray(uni?.instruments) && uni.instruments.length > 0) {
          cat.instruments = uni.instruments;
        }
        return replyJson(cat, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/validate" && request.method === "GET") {
        return replyRawJson(wasm.wasm_run_validation_suite_json(), 200, {
          "X-Oxide-Colo": colo,
        });
      }

      if (path === "/api/valuation/dcf" && request.method === "POST") {
        const req = await readBoundedJson(request);
        return replyRawJson(wasm.wasm_compute_dcf_json(JSON.stringify(req)), 200, {
          "X-Oxide-Colo": colo,
        });
      }

      if (path === "/api/income/drip" && request.method === "POST") {
        const req = await readBoundedJson(request);
        return replyRawJson(wasm.wasm_compute_drip_json(JSON.stringify(req)), 200, {
          "X-Oxide-Colo": colo,
        });
      }

      if (path === "/api/psychology/analyze" && request.method === "POST") {
        const req = await readBoundedJson(request);
        return replyRawJson(
          wasm.wasm_analyze_trading_psychology_json(JSON.stringify(req)),
          200,
          { "X-Oxide-Colo": colo }
        );
      }

      if (path === "/api/compare/tickers" && request.method === "POST") {
        const req = await readBoundedJson(request);
        const syms = Array.from(
          new Set(
            (req.symbols || [])
              .map((s) => String(s || "").trim().toUpperCase())
              .filter(Boolean)
          )
        ).slice(0, 5);
        if (syms.length < 2) {
          return replyJson({ error: "Select at least 2 tickers to compare." }, 400);
        }
        const limit = Math.max(60, Math.min(5_000, Number(req.limit) || 1_260));
        const { map } = await getLiveUniverseMap(env, ctx);
        const datasets = await Promise.all(
          syms.map((s) => loadEdgeMarketCandles(wasm, s, "1d", limit, 0, ctx, req.twelve_data_key))
        );
        const cmpJson = wasm.wasm_run_comparator_json(
          JSON.stringify({
            assets: datasets.map((ds) => ({
              symbol: ds.symbol,
              name: inferMeta(ds.symbol, map).name,
              candles: ds.candles,
            })),
            risk_free_rate_pct: Number(req.risk_free_rate_pct) || 4.0,
          })
        );
        return replyRawJson(cmpJson, 200, { "X-Oxide-Colo": colo });
      }

      if (
        (path === "/api/disciplines/portfolio" || path === "/api/masters/portfolio") &&
        request.method === "POST"
      ) {
        const req = await readBoundedJson(request);
        return replyRawJson(
          wasm.wasm_evaluate_portfolio_disciplines_json(JSON.stringify(req)),
          200,
          { "X-Oxide-Colo": colo }
        );
      }

      if (path === "/api/investor/dossier" && request.method === "POST") {
        const req = await readBoundedJson(request);
        const symbol = await resolveSymbolOrDefault(env, ctx, req.symbol);
        const limit = Math.max(160, Math.min(12_000, Number(req.limit) || 12_000));

        const hasCustom = Array.isArray(req.custom_candles) && req.custom_candles.length >= 30;
        const [ds, fundamentals] = await Promise.all([
          hasCustom
            ? Promise.resolve({
                symbol,
                source: req.custom_source || "Imported OHLCV CSV",
                candles: req.custom_candles.slice(-12_000),
              })
            : loadEdgeMarketCandles(wasm, symbol, "1d", limit, 0, ctx, req.twelve_data_key),
          fetchEdgeFundamentals(symbol, ctx),
        ]);
        const news = await fetchEdgeNews(symbol, fundamentals?.name || "", ctx);
        const dossierJson = wasm.wasm_build_investor_dossier_json(
          JSON.stringify({
            symbol: ds.symbol,
            data_source: ds.source,
            candles: ds.candles,
            fundamentals,
            news,
          })
        );
        return replyRawJson(dossierJson, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/backtest" && request.method === "POST") {
        const req = await readBoundedJson(request);
        const symbol = await resolveSymbolOrDefault(env, ctx, req.symbol);
        const tf = req.timeframe || "1d";
        const limit = Math.max(60, Math.min(12_000, Number(req.limit) || 2_520));
        const hasCustom = Array.isArray(req.custom_candles) && req.custom_candles.length >= 30;
        const ds = hasCustom
          ? {
              symbol,
              timeframe: tf,
              source: req.custom_source || "Imported OHLCV CSV",
              candles: req.custom_candles.slice(-12_000),
            }
          : await loadEdgeMarketCandles(wasm, symbol, tf, limit, req.seed || 0, ctx, req.twelve_data_key);

        const resJson = wasm.wasm_run_backtest_json(
          JSON.stringify({
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            data_source: ds.source,
            candles: ds.candles,
            strategy_id: req.strategy_id,
            params: req.params,
            risk: req.risk,
          })
        );
        return replyRawJson(resJson, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/compare" && request.method === "POST") {
        const req = await readBoundedJson(request);
        const symbol = await resolveSymbolOrDefault(env, ctx, req.symbol);
        const tf = req.timeframe || "1d";
        const limit = Math.max(60, Math.min(12_000, Number(req.limit) || 2_520));
        const hasCustom = Array.isArray(req.custom_candles) && req.custom_candles.length >= 30;
        const ds = hasCustom
          ? {
              symbol,
              timeframe: tf,
              source: req.custom_source || "Imported OHLCV CSV",
              candles: req.custom_candles.slice(-12_000),
            }
          : await loadEdgeMarketCandles(wasm, symbol, tf, limit, req.seed || 0, ctx, req.twelve_data_key);

        const cmpJson = wasm.wasm_compare_strategies_json(
          JSON.stringify({
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            data_source: ds.source,
            candles: ds.candles,
            params: req.params,
            risk: req.risk,
          })
        );
        return replyRawJson(cmpJson, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/optimize" && request.method === "POST") {
        const req = await readBoundedJson(request);
        const symbol = await resolveSymbolOrDefault(env, ctx, req.symbol);
        const tf = req.timeframe || "1d";
        const limit = Math.max(80, Math.min(2_520, Number(req.limit) || 1_260));
        const candles =
          Array.isArray(req.custom_candles) && req.custom_candles.length >= 50
            ? req.custom_candles.slice(-2_520)
            : (await loadEdgeMarketCandles(wasm, symbol, tf, limit, 0, ctx, req.twelve_data_key)).candles;

        const reportJson = wasm.wasm_optimize_strategy_json(
          JSON.stringify({
            symbol,
            candles,
            strategy_id: req.strategy_id,
            objective: req.objective,
            params: req.params,
            risk: req.risk,
          })
        );
        return replyRawJson(reportJson, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/screener" && request.method === "POST") {
        const req = await readBoundedJson(request);
        const { uni, map } = await getLiveUniverseMap(env, ctx);
        const syms =
          Array.isArray(req.symbols) && req.symbols.length > 0
            ? req.symbols.slice(0, 24)
            : uni?.screener_symbols?.length > 0
            ? uni.screener_symbols.slice(0, 20)
            : Array.from(map.keys()).slice(0, 20);

        const [datasets, fundMap] = await Promise.all([
          Promise.all(
            syms.map((s) =>
              loadEdgeMarketCandles(wasm, s, "1d", 160, 0, ctx, req.twelve_data_key, false)
            )
          ),
          fetchEdgeBatchFundamentals(syms),
        ]);
        const assets = datasets.map((ds) => {
          const meta = inferMeta(ds.symbol, map);
          return {
            symbol: ds.symbol,
            name: meta.name,
            universe: meta.universe,
            issuer_or_industry: meta.issuer_or_industry,
            fundamentals: fundMap.get(ds.symbol) || null,
            candles: ds.candles,
          };
        });

        const reportJson = wasm.wasm_run_screener_json(
          JSON.stringify({
            assets,
            strategy_id: req.strategy_id,
            params: req.params,
            risk: req.risk,
          })
        );
        return replyRawJson(reportJson, 200, { "X-Oxide-Colo": colo });
      }

      if (path === "/api/portfolio" && request.method === "POST") {
        const req = await readBoundedJson(request);
        const uniqueSyms = Array.from(
          new Set(
            (req.symbols || [])
              .map((s) => String(s || "").trim().toUpperCase())
              .filter(Boolean)
          )
        ).slice(0, 10);

        if (uniqueSyms.length < 2) {
          return replyJson(
            { error: "Select at least 2 distinct symbols for a multi-asset portfolio." },
            400
          );
        }

        const { map } = await getLiveUniverseMap(env, ctx);
        const limit = Math.max(120, Math.min(12_000, Number(req.limit) || 2_520));
        const [datasets, fundMap] = await Promise.all([
          Promise.all(
            uniqueSyms.map((s) =>
              loadEdgeMarketCandles(wasm, s, "1d", limit, 0, ctx, req.twelve_data_key)
            )
          ),
          fetchEdgeBatchFundamentals(uniqueSyms),
        ]);

        const reportJson = wasm.wasm_run_portfolio_json(
          JSON.stringify({
            assets: datasets.map((ds) => {
              const meta = inferMeta(ds.symbol, map);
              return {
                symbol: ds.symbol,
                name: meta.name,
                universe: meta.universe,
                issuer_or_industry: meta.issuer_or_industry,
                fundamentals: fundMap.get(ds.symbol) || null,
                candles: ds.candles,
              };
            }),
            allocation_mode: req.allocation_mode,
            rebalance_cadence: req.rebalance_cadence,
            custom_weights: req.custom_weights || null,
            strategy_id: req.strategy_id,
            params: req.params,
            risk: req.risk,
          })
        );
        return replyRawJson(reportJson, 200, { "X-Oxide-Colo": colo });
      }

      return replyJson({ error: `Unknown API endpoint: ${path}` }, 404);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return replyJson({ error: "request_too_large" }, 413, { "X-Oxide-Colo": colo });
      }
      console.error(
        JSON.stringify({
          event: "edge_api_error",
          path,
          colo,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return replyJson(
        { error: "internal_error" },
        500,
        { "X-Oxide-Colo": colo }
      );
    }
  },

  // Scheduled Cron Trigger (every 15 minutes — <10% of Free Plan 1k/day KV list quota)
  async scheduled(controller, env, ctx) {
    console.log(
      JSON.stringify({
        event: "cron_scheduled_tick",
        cron: controller.cron,
        scheduledTime: controller.scheduledTime,
      })
    );

    ctx.waitUntil(
      (async () => {
        try {
          await fetchCachedIntel(env, ctx, "universe", new URLSearchParams());
        } catch (_) {}

        if (!env.OXIDE_INTEL_KV || !env.BROKER_DO) return;
        try {
          const listed = await env.OXIDE_INTEL_KV.list({ prefix: "active_desk:v2:", limit: 20 });
          const deskKeys = listed?.keys || [];
          if (deskKeys.length === 0) return;
          await Promise.all(
            deskKeys.map(async (k) => {
              const deskId = sanitizeDeskId(k.name.slice("active_desk:v2:".length));
              const stub = env.BROKER_DO.getByName(deskId);
              const res = await stub.ensureHeartbeat(deskId);
              if (!res?.running) {
                await env.OXIDE_INTEL_KV.delete(k.name);
              }
            })
          );
        } catch (err) {
          console.error(
            JSON.stringify({
              event: "cron_desk_watchdog_error",
              error: err instanceof Error ? err.message : String(err),
            })
          );
        }
      })()
    );
  },
};
