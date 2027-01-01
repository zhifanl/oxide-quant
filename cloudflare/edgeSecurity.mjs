/**
 * OxideQuant Edge Security, CORS, Bounded JSON, JWT Auth, Signed Invite Cookies & Tiered Rate Limits.
 * Pure Web Standards ES module (zero `cloudflare:workers` runtime imports) so it runs identically
 * in Cloudflare Workers and Node.js unit tests.
 */

export const SECURITY_HEADERS = {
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
    "connect-src 'self' ws: wss: https://oxidequant.ca https://www.oxidequant.ca https://oxide-quant.zhifanli2000.workers.dev https://ocelzaeagahhwmreothi.supabase.co wss://ocelzaeagahhwmreothi.supabase.co https://challenges.cloudflare.com https://generativelanguage.googleapis.com https://quote.cnbc.com https://ts-api.cnbc.com https://symlookup.cnbc.com https://api.queryly.com https://api.rss2json.com https://data-api.binance.vision https://api.exchange.coinbase.com https://api.coinbase.com https://www.bankofcanada.ca",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
};

export const DEFAULT_SUPABASE_URL = "https://ocelzaeagahhwmreothi.supabase.co";
export const MAX_JSON_BODY_BYTES = 2_000_000;
export const INVITE_COOKIE_NAME = "oxide_invite_session";
export const INVITE_SALT = "oxidequant-invite-v1:";
export const INVITE_FALLBACK_SHA256 =
  "13a8af6c056369992fd5739031970e1b8434eea02d64baa3a15a02022bfb4121";
export const INVITE_TTL_SEC = 30 * 24 * 3600;

export const API_RATE_LIMIT_TIERS = {
  read: { limit: 120, windowMs: 60_000 },
  compute: { limit: 35, windowMs: 60_000 },
  broker: { limit: 45, windowMs: 60_000 },
  ai: { limit: 15, windowMs: 60_000 },
  auth: { limit: 20, windowMs: 15 * 60_000 },
};

let cachedPublicJwks = {
  url: "",
  keys: null,
  expiresAt: 0,
};

const inviteAttemptMap = new Map();
const apiRateMap = new Map();

export class PayloadTooLargeError extends Error {
  constructor() {
    super("request_too_large");
    this.name = "PayloadTooLargeError";
  }
}

export class InvalidJsonError extends Error {
  constructor(detail = "invalid_json_body") {
    super(detail);
    this.name = "InvalidJsonError";
  }
}

export function resolveAllowedOrigin(request, env) {
  const origin = request?.headers?.get("Origin") || "";
  if (!origin) return "";
  const extra = String(env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    origin.startsWith("http://localhost:") ||
    origin.startsWith("http://127.0.0.1:") ||
    origin === "https://oxidequant.ca" ||
    origin === "https://www.oxidequant.ca" ||
    origin === "https://oxide-quant.zhifanli2000.workers.dev" ||
    origin === "https://zhifanl.github.io" ||
    (origin.startsWith("https://") && origin.endsWith(".zhifanli2000.workers.dev")) ||
    extra.includes(origin)
  ) {
    return origin;
  }
  return "";
}

export function buildCorsHeaders(request, env) {
  const allowed = resolveAllowedOrigin(request, env);
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Oxide-Desk, X-Oxide-Invite-Token, X-Turnstile-Token",
    "Access-Control-Expose-Headers":
      "X-Oxide-Colo, X-Oxide-Edge-Cache, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After",
    Vary: "Origin",
  };
  if (allowed) {
    headers["Access-Control-Allow-Origin"] = allowed;
  }
  return headers;
}

export function extractClientIp(request) {
  const cfIp = request?.headers?.get("CF-Connecting-IP")?.trim();
  if (cfIp) return cfIp;
  const xff = request?.headers?.get("X-Forwarded-For") || "";
  const first = xff.split(",")[0]?.trim();
  return first || "unknown";
}

export async function readBoundedText(request, maxBytes = MAX_JSON_BODY_BYTES) {
  if (!request?.body) return "";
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
  if (total === 0) return "";
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    merged.set(ch, offset);
    offset += ch.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export async function readBoundedJson(request, maxBytes = MAX_JSON_BODY_BYTES) {
  const raw = await readBoundedText(request, maxBytes);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (_) {
    throw new InvalidJsonError();
  }
}

export function sanitizeDeskId(raw) {
  const cleaned = String(raw || "default")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);
  return cleaned || "default";
}

export function withEnvironmentNamespace(env, rawDeskId) {
  const clean = sanitizeDeskId(rawDeskId);
  if (String(env?.OXIDE_ENV || "") === "preview") {
    const alias = sanitizeDeskId(env?.PREVIEW_ALIAS || "pr").slice(0, 18);
    if (clean.startsWith("preview_")) return clean;
    return sanitizeDeskId(`preview_${alias}_${clean}`);
  }
  return clean;
}

export function base64UrlToBytes(input) {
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

export async function verifyDeskAuth(request, env, fallbackDeskId) {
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
    const userEmail = String(payload?.email || "").trim();
    return {
      ok: true,
      deskId: withEnvironmentNamespace(env, `user_${sub}`),
      userId: sub,
      userEmail,
      authenticated: true,
    };
  } catch (_) {
    return { ok: false, status: 401, error: "jwt_verification_failed" };
  }
}

export function bytesFromHex(hex) {
  const clean = String(hex || "").trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function hexFromBytes(bytes) {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqualBytes(a, b) {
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

export async function sha256Bytes(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(buf);
}

async function getInviteSigningKey(env) {
  // Fail closed: without a configured secret there is no valid cookie.
  // Never fall back to a public value an attacker can read from source.
  const rawSecret = String(env?.INVITE_SIGNING_SECRET || env?.INVITE_CODE || "").trim();
  if (!rawSecret) return null;
  const keyBytes = await sha256Bytes(`oxide-cookie-sign-v1:${rawSecret}`);
  return crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
}

export async function createSignedInviteCookieValue(env, ttlSec = INVITE_TTL_SEC) {
  const expMs = Date.now() + ttlSec * 1000;
  const payload = `v1.${expMs}`;
  const key = await getInviteSigningKey(env);
  if (!key) throw new Error("invite signing secret not configured");
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${hexFromBytes(sig)}`;
}

export function parseCookieHeader(headerVal, name) {
  const raw = String(headerVal || "");
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      const val = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch (_) {
        return null;
      }
    }
  }
  return null;
}

export async function isInviteCookieValid(request, env) {
  // Cookie for same-origin web; X-Oxide-Invite-Token for mobile/cross-origin
  // clients that cannot rely on cookies. Same signed value, same HMAC check.
  const token =
    parseCookieHeader(request?.headers?.get("Cookie"), INVITE_COOKIE_NAME) ||
    String(request?.headers?.get("X-Oxide-Invite-Token") || "").trim() ||
    null;
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const expMs = Number(parts[1]);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return false;
  const providedSig = bytesFromHex(parts[2]);
  if (!providedSig) return false;
  const key = await getInviteSigningKey(env);
  if (!key) return false;
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`v1.${parts[1]}`))
  );
  return constantTimeEqualBytes(providedSig, expectedSig);
}

export async function verifySubmittedInviteCode(submitted, env) {
  const clean = String(submitted || "").trim();
  if (!clean || clean.length > 128) return false;
  // Fail closed: no configured code means no code is valid.
  if (!env?.INVITE_CODE) return false;
  const submittedDigest = await sha256Bytes(`${INVITE_SALT}${clean}`);
  const expectedDigest = await sha256Bytes(
    `${INVITE_SALT}${String(env.INVITE_CODE).trim()}`
  );
  return constantTimeEqualBytes(submittedDigest, expectedDigest);
}

export function checkInviteRateLimit(ip) {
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

export function recordInviteFailure(ip) {
  const now = Date.now();
  const windowMs = 15 * 60_000;
  const rec = inviteAttemptMap.get(ip);
  if (!rec || now - rec.firstTs > windowMs) {
    inviteAttemptMap.set(ip, { count: 1, firstTs: now });
  } else {
    rec.count += 1;
  }
}

export function clearInviteFailures(ip) {
  inviteAttemptMap.delete(ip);
}

const PUBLIC_API_PATHS = new Set([
  "/api/health",
  "/api/invite/status",
  "/api/invite/verify",
  "/api/invite/lock",
  "/api/turnstile/verify",
  "/api/billing/webhook",
  "/api/billing/status",
]);

export function isPublicApiPath(path) {
  return PUBLIC_API_PATHS.has(path);
}

export function resolveRateTier(path) {
  if (
    path === "/api/invite/verify" ||
    path === "/api/turnstile/verify" ||
    path === "/api/entitlement/redeem" ||
    path === "/api/billing/checkout" ||
    path === "/api/billing/portal"
  ) {
    return "auth";
  }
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
    path === "/api/tax/canada" ||
    path === "/api/disciplines/portfolio" ||
    path === "/api/masters/portfolio"
  ) {
    return "compute";
  }
  return "read";
}

export function checkApiRateLimit(ip, path) {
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

export function resetRateLimitersForTest() {
  inviteAttemptMap.clear();
  apiRateMap.clear();
}
