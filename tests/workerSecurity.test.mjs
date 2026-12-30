import assert from "node:assert/strict";
import test from "node:test";
import {
  INVITE_COOKIE_NAME,
  InvalidJsonError,
  PayloadTooLargeError,
  buildCorsHeaders,
  checkApiRateLimit,
  checkInviteRateLimit,
  clearInviteFailures,
  createSignedInviteCookieValue,
  extractClientIp,
  isInviteCookieValid,
  parseCookieHeader,
  readBoundedJson,
  recordInviteFailure,
  resetRateLimitersForTest,
  resolveAllowedOrigin,
  resolveRateTier,
  sanitizeDeskId,
  verifyDeskAuth,
  verifySubmittedInviteCode,
  isPublicApiPath,
} from "../cloudflare/edgeSecurity.mjs";

function makeReq(url, opts = {}) {
  return new Request(url, opts);
}

function base64UrlEncode(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function signHs256Jwt(payloadObj, secret) {
  const h = base64UrlEncode(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const p = base64UrlEncode(Buffer.from(JSON.stringify(payloadObj)));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${base64UrlEncode(new Uint8Array(sig))}`;
}

test("CORS enforces https:// on workers.dev previews and allows X-Oxide-AI-Key", () => {
  const okReq = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/ai/insight", {
    headers: { Origin: "https://pr-12.zhifanli2000.workers.dev" },
  });
  const cors = buildCorsHeaders(okReq, {});
  assert.equal(cors["Access-Control-Allow-Origin"], "https://pr-12.zhifanli2000.workers.dev");
  assert.ok(cors["Access-Control-Allow-Headers"].includes("X-Oxide-AI-Key"));

  const httpSpoof = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/health", {
    headers: { Origin: "http://evil.zhifanli2000.workers.dev" },
  });
  assert.equal(resolveAllowedOrigin(httpSpoof, {}), "");

  const foreign = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/health", {
    headers: { Origin: "https://evil.example.com" },
  });
  assert.equal(resolveAllowedOrigin(foreign, {}), "");
});

test("readBoundedJson enforces byte limits (413) and rejects invalid JSON (400)", async () => {
  const good = makeReq("https://example.com/api/test", {
    method: "POST",
    body: JSON.stringify({ hello: "world" }),
  });
  assert.deepEqual(await readBoundedJson(good, 1024), { hello: "world" });

  const badJson = makeReq("https://example.com/api/test", {
    method: "POST",
    body: "{not-valid-json",
  });
  await assert.rejects(() => readBoundedJson(badJson, 1024), InvalidJsonError);

  const tooBig = makeReq("https://example.com/api/test", {
    method: "POST",
    body: JSON.stringify({ pad: "x".repeat(500) }),
  });
  await assert.rejects(() => readBoundedJson(tooBig, 100), PayloadTooLargeError);
});

test("parseCookieHeader safely returns null on malformed percent-encoding instead of throwing 500", () => {
  assert.equal(parseCookieHeader("foo=1; oxide_invite_session=abc%20123", INVITE_COOKIE_NAME), "abc 123");
  assert.equal(parseCookieHeader("oxide_invite_session=%E0%A4%A", INVITE_COOKIE_NAME), null);
  assert.equal(parseCookieHeader("", INVITE_COOKIE_NAME), null);
});

test("invite code verification and signed HttpOnly cookie validation", async () => {
  const env = { INVITE_CODE: "test-secret-code-99", INVITE_SIGNING_SECRET: "hmac-key-v1" };
  assert.equal(await verifySubmittedInviteCode("test-secret-code-99", env), true);
  assert.equal(await verifySubmittedInviteCode("wrong-code", env), false);
  assert.equal(await verifySubmittedInviteCode("", env), false);

  const cookieVal = await createSignedInviteCookieValue(env, 3600);
  const validReq = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/invite/status", {
    headers: { Cookie: `${INVITE_COOKIE_NAME}=${encodeURIComponent(cookieVal)}` },
  });
  assert.equal(await isInviteCookieValid(validReq, env), true);

  // Tampered cookie fails HMAC verification
  const tamperedReq = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/invite/status", {
    headers: { Cookie: `${INVITE_COOKIE_NAME}=${encodeURIComponent(cookieVal.slice(0, -2) + "00")}` },
  });
  assert.equal(await isInviteCookieValid(tamperedReq, env), false);

  // Expired cookie fails validation
  const expiredVal = await createSignedInviteCookieValue(env, -10);
  const expiredReq = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/invite/status", {
    headers: { Cookie: `${INVITE_COOKIE_NAME}=${encodeURIComponent(expiredVal)}` },
  });
  assert.equal(await isInviteCookieValid(expiredReq, env), false);
});

test("tiered API rate limiter and invite brute-force lockout enforce bounds cleanly", () => {
  resetRateLimitersForTest();
  assert.equal(resolveRateTier("/api/ai/insight"), "ai");
  assert.equal(resolveRateTier("/api/backtest"), "compute");
  assert.equal(resolveRateTier("/api/live/control"), "broker");
  assert.equal(resolveRateTier("/api/invite/verify"), "auth");
  assert.equal(resolveRateTier("/api/market-pulse"), "read");

  // AI tier limit is 15/min
  for (let i = 0; i < 15; i++) {
    const r = checkApiRateLimit("203.0.113.10", "/api/ai/insight");
    assert.equal(r.allowed, true);
  }
  const blocked = checkApiRateLimit("203.0.113.10", "/api/ai/insight");
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.tier, "ai");
  assert.ok(blocked.retryAfterSec >= 1);

  // Invite lockout after 10 failures
  for (let i = 0; i < 10; i++) recordInviteFailure("203.0.113.11");
  assert.equal(checkInviteRateLimit("203.0.113.11").blocked, true);
  clearInviteFailures("203.0.113.11");
  assert.equal(checkInviteRateLimit("203.0.113.11").blocked, false);

  // Client IP extraction splits X-Forwarded-For chain cleanly
  const xffReq = makeReq("https://example.com/api/health", {
    headers: { "X-Forwarded-For": "198.51.100.4, 10.0.0.1" },
  });
  assert.equal(extractClientIp(xffReq), "198.51.100.4");
});

test("verifyDeskAuth protects user_* desks, validates HS256 JWTs, and namespaces preview desks", async () => {
  assert.equal(sanitizeDeskId("../bad/desk!"), "baddesk");

  // Unauthenticated guest desk_* allowed
  const guestReq = makeReq("https://example.com/api/live/status");
  const guestRes = await verifyDeskAuth(guestReq, {}, "desk_abcdef1234567890");
  assert.equal(guestRes.ok, true);
  assert.equal(guestRes.authenticated, false);
  assert.equal(guestRes.deskId, "desk_abcdef1234567890");

  // Unauthenticated user_* desk strictly rejected
  const unauthUser = await verifyDeskAuth(guestReq, {}, "user_12345");
  assert.equal(unauthUser.ok, false);
  assert.equal(unauthUser.status, 401);

  // Valid HS256 JWT succeeds and namespaces preview environment
  const secret = "super-secret-jwt-test-key";
  const env = {
    SUPABASE_JWT_SECRET: secret,
    SUPABASE_URL: "https://test.supabase.co",
    OXIDE_ENV: "preview",
    PREVIEW_ALIAS: "pr-9",
  };
  const jwt = await signHs256Jwt(
    {
      sub: "abc-user-1",
      aud: "authenticated",
      iss: "https://test.supabase.co/auth/v1",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    secret
  );
  const authReq = makeReq("https://example.com/api/live/control", {
    headers: { Authorization: `Bearer ${jwt}` },
  });
  const authRes = await verifyDeskAuth(authReq, env, "desk_ignored");
  assert.equal(authRes.ok, true);
  assert.equal(authRes.authenticated, true);
  assert.equal(authRes.deskId, "preview_pr-9_user_abc-user-1");

  // Expired JWT is rejected
  const expiredJwt = await signHs256Jwt(
    {
      sub: "abc-user-1",
      aud: "authenticated",
      iss: "https://test.supabase.co/auth/v1",
      exp: Math.floor(Date.now() / 1000) - 60,
    },
    secret
  );
  const expReq = makeReq("https://example.com/api/live/control", {
    headers: { Authorization: `Bearer ${expiredJwt}` },
  });
  const expRes = await verifyDeskAuth(expReq, env, "desk_ignored");
  assert.equal(expRes.ok, false);
  assert.equal(expRes.error, "jwt_expired");
});

test("invite gate fails closed without configured secrets", async () => {
  assert.equal(await verifySubmittedInviteCode("anything", {}), false);
  await assert.rejects(() => createSignedInviteCookieValue({}));
  const req = makeReq("https://example.com/api/backtest", {
    headers: { Cookie: `${INVITE_COOKIE_NAME}=v1.9999999999999.00` },
  });
  assert.equal(await isInviteCookieValid(req, {}), false);
});

test("only health/invite/turnstile API paths are public", () => {
  for (const p of ["/api/health", "/api/invite/status", "/api/invite/verify", "/api/invite/lock", "/api/turnstile/verify"]) {
    assert.equal(isPublicApiPath(p), true, p);
  }
  for (const p of ["/api/backtest", "/api/quote", "/api/intel", "/api/ai/insight", "/api/live/control", "/api/candles"]) {
    assert.equal(isPublicApiPath(p), false, p);
  }
});

test("mobile invite token header verifies with same HMAC as cookie", async () => {
  const env = { INVITE_CODE: "test-secret-code-99", INVITE_SIGNING_SECRET: "hmac-key-v1" };
  const token = await createSignedInviteCookieValue(env, 3600);
  const req = makeReq("https://example.com/api/validate", {
    headers: { "X-Oxide-Invite-Token": token },
  });
  assert.equal(await isInviteCookieValid(req, env), true);
  const bad = makeReq("https://example.com/api/validate", {
    headers: { "X-Oxide-Invite-Token": token.slice(0, -2) + "00" },
  });
  assert.equal(await isInviteCookieValid(bad, env), false);
});
