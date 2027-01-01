import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  API_RATE_LIMIT_TIERS,
  DEFAULT_SUPABASE_URL,
  INVITE_COOKIE_NAME,
  InvalidJsonError,
  PayloadTooLargeError,
  SECURITY_HEADERS,
  base64UrlToBytes,
  buildCorsHeaders,
  bytesFromHex,
  checkApiRateLimit,
  checkInviteRateLimit,
  clearInviteFailures,
  constantTimeEqualBytes,
  createSignedInviteCookieValue,
  extractClientIp,
  hexFromBytes,
  isInviteCookieValid,
  isPublicApiPath,
  parseCookieHeader,
  readBoundedJson,
  recordInviteFailure,
  resetRateLimitersForTest,
  resolveAllowedOrigin,
  resolveRateTier,
  sanitizeDeskId,
  sha256Bytes,
  verifyDeskAuth,
  verifySubmittedInviteCode,
  withEnvironmentNamespace,
} from "../cloudflare/edgeSecurity.mjs";

const origFetch = globalThis.fetch;
const origDateNow = Date.now;

afterEach(() => {
  globalThis.fetch = origFetch;
  Date.now = origDateNow;
  resetRateLimitersForTest();
});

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

async function signHs256Jwt(payloadObj, secret, headerExtra = {}) {
  const h = base64UrlEncode(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT", ...headerExtra })));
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

async function generateEs256KeyPair(kid) {
  const kp = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  return {
    privateKey: kp.privateKey,
    publicJwk: { ...pubJwk, kid, use: "sig", alg: "ES256" },
  };
}

async function signEs256Jwt(payloadObj, privateKey, kid) {
  const header = kid ? { alg: "ES256", typ: "JWT", kid } : { alg: "ES256", typ: "JWT" };
  const h = base64UrlEncode(Buffer.from(JSON.stringify(header)));
  const p = base64UrlEncode(Buffer.from(JSON.stringify(payloadObj)));
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new TextEncoder().encode(`${h}.${p}`)
  );
  return `${h}.${p}.${base64UrlEncode(new Uint8Array(sig))}`;
}

test("SECURITY_HEADERS enforces strict CSP, HSTS, framing, and Turnstile allowances", () => {
  assert.equal(SECURITY_HEADERS["X-Content-Type-Options"], "nosniff");
  assert.equal(SECURITY_HEADERS["X-Frame-Options"], "DENY");
  assert.ok(SECURITY_HEADERS["Strict-Transport-Security"].includes("max-age=63072000"));
  assert.ok(SECURITY_HEADERS["Content-Security-Policy"].includes("object-src 'none'"));
  assert.ok(SECURITY_HEADERS["Content-Security-Policy"].includes("frame-ancestors 'none'"));
  assert.match(SECURITY_HEADERS["Content-Security-Policy"], /(?:^|\s)https:\/\/challenges\.cloudflare\.com(?:\s|;|$)/);
  assert.ok(DEFAULT_SUPABASE_URL.startsWith("https://"));
});

test("CORS enforces https:// on workers.dev previews, custom ALLOWED_ORIGINS, and exposes required headers", () => {
  const okReq = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/ai/insight", {
    headers: { Origin: "https://pr-12.zhifanli2000.workers.dev" },
  });
  const cors = buildCorsHeaders(okReq, {});
  assert.equal(cors["Access-Control-Allow-Origin"], "https://pr-12.zhifanli2000.workers.dev");
  assert.ok(!cors["Access-Control-Allow-Headers"].includes("X-Oxide-AI-Key"));
  assert.ok(cors["Access-Control-Allow-Headers"].includes("X-Oxide-Invite-Token"));
  assert.ok(cors["Access-Control-Allow-Headers"].includes("X-Turnstile-Token"));

  for (const allowedOrigin of [
    "http://localhost:8080",
    "http://127.0.0.1:5173",
    "https://oxidequant.ca",
    "https://www.oxidequant.ca",
    "https://oxide-quant.zhifanli2000.workers.dev",
    "https://zhifanl.github.io",
  ]) {
    const req = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/health", {
      headers: { Origin: allowedOrigin },
    });
    assert.equal(resolveAllowedOrigin(req, {}), allowedOrigin);
  }

  const extraReq = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/health", {
    headers: { Origin: "https://desk.example.org" },
  });
  assert.equal(
    resolveAllowedOrigin(extraReq, { ALLOWED_ORIGINS: "https://a.test, https://desk.example.org" }),
    "https://desk.example.org"
  );

  const noOriginReq = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/health");
  const noOriginCors = buildCorsHeaders(noOriginReq, {});
  assert.equal(noOriginCors["Access-Control-Allow-Origin"], undefined);
  assert.equal(noOriginCors.Vary, "Origin");

  const httpSpoof = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/health", {
    headers: { Origin: "http://evil.zhifanli2000.workers.dev" },
  });
  assert.equal(resolveAllowedOrigin(httpSpoof, {}), "");

  const foreign = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/health", {
    headers: { Origin: "https://evil.example.com" },
  });
  assert.equal(resolveAllowedOrigin(foreign, {}), "");
});

test("readBoundedJson handles null body, empty stream, multi-chunk JSON, 413 overflow, and 400 malformed JSON", async () => {
  const noBody = makeReq("https://example.com/api/test", { method: "GET" });
  assert.deepEqual(await readBoundedJson(noBody, 1024), {});

  const emptyStreamReq = {
    body: new ReadableStream({
      start(controller) {
        controller.close();
      },
    }),
  };
  assert.deepEqual(await readBoundedJson(emptyStreamReq, 1024), {});

  const chunkedReq = {
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"hello":'));
        controller.enqueue(new TextEncoder().encode('"world","n":42}'));
        controller.close();
      },
    }),
  };
  assert.deepEqual(await readBoundedJson(chunkedReq, 1024), { hello: "world", n: 42 });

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

test("hex, base64url, sha256, and constantTimeEqualBytes helpers validate edge inputs safely", async () => {
  const raw = new Uint8Array([0x00, 0x0a, 0xff, 0x42]);
  const hex = hexFromBytes(raw);
  assert.equal(hex, "000aff42");
  assert.deepEqual(bytesFromHex("000AFF42"), raw);
  assert.equal(bytesFromHex("abc"), null);
  assert.equal(bytesFromHex("zz"), null);
  assert.equal(bytesFromHex(""), null);

  assert.equal(constantTimeEqualBytes(raw, new Uint8Array([0x00, 0x0a, 0xff, 0x42])), true);
  assert.equal(constantTimeEqualBytes(raw, new Uint8Array([0x00, 0x0a, 0xff, 0x43])), false);
  assert.equal(constantTimeEqualBytes(raw, new Uint8Array([0x00])), false);
  assert.equal(constantTimeEqualBytes(null, raw), false);

  const digest = await sha256Bytes("oxide-test-payload");
  assert.equal(digest.byteLength, 32);

  const b64 = base64UrlEncode(Buffer.from("hello-oxide"));
  assert.equal(new TextDecoder().decode(base64UrlToBytes(b64)), "hello-oxide");
});

test("parseCookieHeader safely handles malformed percent-encoding, missing equals, and multi-cookie strings", () => {
  assert.equal(
    parseCookieHeader("malformedsegment; foo=1; oxide_invite_session=abc%20123", INVITE_COOKIE_NAME),
    "abc 123"
  );
  assert.equal(parseCookieHeader("oxide_invite_session=%E0%A4%A", INVITE_COOKIE_NAME), null);
  assert.equal(parseCookieHeader("other=val", INVITE_COOKIE_NAME), null);
  assert.equal(parseCookieHeader("", INVITE_COOKIE_NAME), null);
});

test("invite code verification, signed cookie, mobile header, and fail-closed guards", async () => {
  const env = { INVITE_CODE: "unit-test-invite-code", INVITE_SIGNING_SECRET: "unit-test-hmac-key" };
  assert.equal(await verifySubmittedInviteCode("unit-test-invite-code", env), true);
  assert.equal(await verifySubmittedInviteCode("wrong-code", env), false);
  assert.equal(await verifySubmittedInviteCode("", env), false);
  assert.equal(await verifySubmittedInviteCode("x".repeat(129), env), false);

  const cookieVal = await createSignedInviteCookieValue(env, 3600);
  const validReq = makeReq("https://oxide-quant.zhifanli2000.workers.dev/api/invite/status", {
    headers: { Cookie: `${INVITE_COOKIE_NAME}=${encodeURIComponent(cookieVal)}` },
  });
  assert.equal(await isInviteCookieValid(validReq, env), true);

  // Fallback signing key from INVITE_CODE alone when INVITE_SIGNING_SECRET is absent
  const envCodeOnly = { INVITE_CODE: "unit-test-code-only" };
  const tokCodeOnly = await createSignedInviteCookieValue(envCodeOnly, 3600);
  const mobileReq = makeReq("https://example.com/api/validate", {
    headers: { "X-Oxide-Invite-Token": tokCodeOnly },
  });
  assert.equal(await isInviteCookieValid(mobileReq, envCodeOnly), true);

  // Tampered HMAC, expired, bad version, bad part count, non-finite expiry, invalid hex sig
  for (const badTok of [
    cookieVal.slice(0, -2) + "00",
    "v1.onlytwo",
    "v2.9999999999999.aabb",
    "v1.NaN.aabb",
    "v1.9999999999999.zzzz",
    await createSignedInviteCookieValue(env, -10),
  ]) {
    const req = makeReq("https://example.com/api/validate", {
      headers: { "X-Oxide-Invite-Token": badTok },
    });
    assert.equal(await isInviteCookieValid(req, env), false, `Expected reject for ${badTok}`);
  }

  // Missing header and cookie
  assert.equal(await isInviteCookieValid(makeReq("https://example.com/api/validate"), env), false);

  // Fail closed without secrets
  assert.equal(await verifySubmittedInviteCode("anything", {}), false);
  await assert.rejects(() => createSignedInviteCookieValue({}));
  const validShapeReq = makeReq("https://example.com/api/backtest", {
    headers: { Cookie: `${INVITE_COOKIE_NAME}=v1.9999999999999.00` },
  });
  assert.equal(await isInviteCookieValid(validShapeReq, {}), false);
});

test("extractClientIp, sanitizeDeskId, withEnvironmentNamespace, and public API paths", () => {
  const cfReq = makeReq("https://example.com/api/health", {
    headers: { "CF-Connecting-IP": "198.51.100.99", "X-Forwarded-For": "203.0.113.1" },
  });
  assert.equal(extractClientIp(cfReq), "198.51.100.99");

  const xffReq = makeReq("https://example.com/api/health", {
    headers: { "X-Forwarded-For": "198.51.100.4, 10.0.0.1" },
  });
  assert.equal(extractClientIp(xffReq), "198.51.100.4");
  assert.equal(extractClientIp(makeReq("https://example.com/api/health")), "unknown");

  assert.equal(sanitizeDeskId("../bad/desk!"), "baddesk");
  assert.equal(sanitizeDeskId("!!!"), "default");
  assert.equal(sanitizeDeskId("a".repeat(80)).length, 64);

  assert.equal(
    withEnvironmentNamespace({ OXIDE_ENV: "preview", PREVIEW_ALIAS: "pr-7" }, "desk_1234"),
    "preview_pr-7_desk_1234"
  );
  assert.equal(
    withEnvironmentNamespace({ OXIDE_ENV: "preview" }, "preview_existing_desk"),
    "preview_existing_desk"
  );
  assert.equal(
    withEnvironmentNamespace({ OXIDE_ENV: "production" }, "desk_1234"),
    "desk_1234"
  );

  for (const p of [
    "/api/health",
    "/api/invite/status",
    "/api/invite/verify",
    "/api/invite/lock",
    "/api/turnstile/verify",
  ]) {
    assert.equal(isPublicApiPath(p), true, p);
  }
  for (const p of [
    "/api/backtest",
    "/api/quote",
    "/api/intel",
    "/api/ai/insight",
    "/api/live/control",
    "/api/candles",
  ]) {
    assert.equal(isPublicApiPath(p), false, p);
  }
});

test("tiered API rate limiter and invite brute-force lockout enforce windows and eviction cleanly", () => {
  resetRateLimitersForTest();
  assert.equal(resolveRateTier("/api/ai/insight"), "ai");
  assert.equal(resolveRateTier("/api/live/control"), "broker");
  assert.equal(resolveRateTier("/api/invite/verify"), "auth");
  assert.equal(resolveRateTier("/api/turnstile/verify"), "auth");
  assert.equal(resolveRateTier("/api/market-pulse"), "read");
  for (const computePath of [
    "/api/screener",
    "/api/backtest",
    "/api/compare",
    "/api/optimize",
    "/api/portfolio",
    "/api/investor/dossier",
    "/api/compare/tickers",
    "/api/valuation/dcf",
    "/api/income/drip",
    "/api/psychology/analyze",
    "/api/tax/canada",
    "/api/disciplines/portfolio",
    "/api/masters/portfolio",
  ]) {
    assert.equal(resolveRateTier(computePath), "compute", computePath);
  }

  let fakeNow = 1_750_000_000_000;
  Date.now = () => fakeNow;

  // AI tier limit is 15/min
  for (let i = 0; i < API_RATE_LIMIT_TIERS.ai.limit; i++) {
    const r = checkApiRateLimit("203.0.113.10", "/api/ai/insight");
    assert.equal(r.allowed, true);
  }
  const blocked = checkApiRateLimit("203.0.113.10", "/api/ai/insight");
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.tier, "ai");
  assert.ok(blocked.retryAfterSec >= 1);
  assert.equal(blocked.headers["X-RateLimit-Remaining"], "0");

  // Advancing past the 60s window resets the bucket
  fakeNow += 61_000;
  assert.equal(checkApiRateLimit("203.0.113.10", "/api/ai/insight").allowed, true);

  // Trigger map size > 1200 expired cleanup and hard eviction
  for (let i = 0; i < 1205; i++) {
    checkApiRateLimit(`10.0.${Math.floor(i / 256)}.${i % 256}`, "/api/market-pulse");
  }
  // Next call with unexpired entries triggers hard clear (>1200)
  assert.equal(checkApiRateLimit("10.9.9.9", "/api/market-pulse").allowed, true);

  // Now create 1205 entries, expire them, and verify expired-entry deletion path
  for (let i = 0; i < 1205; i++) {
    checkApiRateLimit(`172.16.${Math.floor(i / 256)}.${i % 256}`, "/api/market-pulse");
  }
  fakeNow += 65_000;
  assert.equal(checkApiRateLimit("172.16.255.1", "/api/market-pulse").allowed, true);

  // Invite lockout after 10 failures, window expiry, clear, and >500 eviction
  for (let i = 0; i < 5; i++) recordInviteFailure("203.0.113.11");
  assert.equal(checkInviteRateLimit("203.0.113.11").blocked, false);
  for (let i = 0; i < 5; i++) recordInviteFailure("203.0.113.11");
  const locked = checkInviteRateLimit("203.0.113.11");
  assert.equal(locked.blocked, true);
  assert.ok(locked.retryAfterSec >= 1);

  clearInviteFailures("203.0.113.11");
  assert.equal(checkInviteRateLimit("203.0.113.11").blocked, false);

  for (let i = 0; i < 10; i++) recordInviteFailure("203.0.113.12");
  assert.equal(checkInviteRateLimit("203.0.113.12").blocked, true);
  fakeNow += 16 * 60_000;
  assert.equal(checkInviteRateLimit("203.0.113.12").blocked, false);
  recordInviteFailure("203.0.113.12");
  assert.equal(checkInviteRateLimit("203.0.113.12").blocked, false);

  for (let i = 0; i < 505; i++) {
    recordInviteFailure(`192.0.2.${i}`);
  }
  assert.equal(checkInviteRateLimit("192.0.2.999").blocked, false);
});

test("verifyDeskAuth validates HS256 JWTs, WebSocket subprotocol tokens, claims, and guest desk rules", async () => {
  const guestReq = makeReq("https://example.com/api/live/status");
  const guestRes = await verifyDeskAuth(guestReq, {}, "desk_abcdef1234567890");
  assert.equal(guestRes.ok, true);
  assert.equal(guestRes.authenticated, false);
  assert.equal(guestRes.deskId, "desk_abcdef1234567890");

  // REQUIRE_DESK_AUTH blocks even valid guest desk_* without bearer token
  const strictGuest = await verifyDeskAuth(
    guestReq,
    { REQUIRE_DESK_AUTH: "true" },
    "desk_abcdef1234567890"
  );
  assert.equal(strictGuest.ok, false);
  assert.equal(strictGuest.error, "missing_bearer_token");

  // Unauthenticated user_* desk strictly rejected
  const unauthUser = await verifyDeskAuth(guestReq, {}, "user_12345");
  assert.equal(unauthUser.ok, false);
  assert.equal(unauthUser.status, 401);

  const secret = "unit-test-hs256-jwt-secret";
  const env = {
    SUPABASE_JWT_SECRET: secret,
    SUPABASE_URL: "https://hs256.supabase.test",
    OXIDE_ENV: "preview",
    PREVIEW_ALIAS: "pr-9",
  };
  const validExp = Math.floor(Date.now() / 1000) + 3600;

  // Valid HS256 via Sec-WebSocket-Protocol: oxide-auth, <jwt> and array aud
  const wsJwt = await signHs256Jwt(
    {
      sub: "abc-user-1",
      aud: ["authenticated", "extra"],
      iss: "https://hs256.supabase.test/auth/v1",
      exp: validExp,
    },
    secret
  );
  const wsReq = makeReq("https://example.com/api/live/ws", {
    headers: { "Sec-WebSocket-Protocol": `oxide-auth, ${wsJwt}` },
  });
  const wsRes = await verifyDeskAuth(wsReq, env, "desk_ignored");
  assert.equal(wsRes.ok, true);
  assert.equal(wsRes.authenticated, true);
  assert.equal(wsRes.deskId, "preview_pr-9_user_abc-user-1");

  // Malformed JWT format
  const badFmt = await verifyDeskAuth(
    makeReq("https://example.com/api/live/control", { headers: { Authorization: "Bearer not.a.valid.jwt" } }),
    env,
    "desk_ignored"
  );
  assert.equal(badFmt.error, "invalid_jwt_format");

  // Unsupported alg / missing HS256 secret
  const rsJwt = await signHs256Jwt({ sub: "u1", aud: "authenticated", exp: validExp }, secret, {
    alg: "RS256",
  });
  const rsRes = await verifyDeskAuth(
    makeReq("https://example.com/api/live/control", { headers: { Authorization: `Bearer ${rsJwt}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(rsRes.error, "unsupported_jwt_alg");

  // Invalid HS256 signature
  const wrongSecretJwt = await signHs256Jwt(
    { sub: "u1", aud: "authenticated", iss: "https://hs256.supabase.test/auth/v1", exp: validExp },
    "wrong-secret"
  );
  const badSigRes = await verifyDeskAuth(
    makeReq("https://example.com/api/live/control", { headers: { Authorization: `Bearer ${wrongSecretJwt}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(badSigRes.error, "invalid_jwt_signature");

  // Expired JWT
  const expJwt = await signHs256Jwt(
    { sub: "u1", aud: "authenticated", iss: "https://hs256.supabase.test/auth/v1", exp: validExp - 7200 },
    secret
  );
  const expRes = await verifyDeskAuth(
    makeReq("https://example.com/api/live/control", { headers: { Authorization: `Bearer ${expJwt}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(expRes.error, "jwt_expired");

  // Invalid audience
  const badAudJwt = await signHs256Jwt(
    { sub: "u1", aud: "anon", iss: "https://hs256.supabase.test/auth/v1", exp: validExp },
    secret
  );
  const badAudRes = await verifyDeskAuth(
    makeReq("https://example.com/api/live/control", { headers: { Authorization: `Bearer ${badAudJwt}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(badAudRes.error, "invalid_jwt_audience");

  // Invalid issuer
  const badIssJwt = await signHs256Jwt(
    { sub: "u1", aud: "authenticated", iss: "https://evil.supabase.test/auth/v1", exp: validExp },
    secret
  );
  const badIssRes = await verifyDeskAuth(
    makeReq("https://example.com/api/live/control", { headers: { Authorization: `Bearer ${badIssJwt}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(badIssRes.error, "invalid_jwt_issuer");

  // Missing sub
  const noSubJwt = await signHs256Jwt(
    { aud: "authenticated", iss: "https://hs256.supabase.test/auth/v1", exp: validExp },
    secret
  );
  const noSubRes = await verifyDeskAuth(
    makeReq("https://example.com/api/live/control", { headers: { Authorization: `Bearer ${noSubJwt}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(noSubRes.error, "missing_jwt_sub");

  // Malformed base64 header throws and maps to jwt_verification_failed
  const brokenRes = await verifyDeskAuth(
    makeReq("https://example.com/api/live/control", { headers: { Authorization: "Bearer !!!.@@@.###" } }),
    env,
    "desk_ignored"
  );
  assert.equal(brokenRes.error, "jwt_verification_failed");
});

test("verifyDeskAuth validates ES256 JWTs with JWKS caching, kid rotation refresh, and failure cases", async () => {
  const key1 = await generateEs256KeyPair("es256-kid-1");
  const key2 = await generateEs256KeyPair("es256-kid-2");
  const supabaseUrl = "https://es256-jwks.supabase.test";
  const env = { SUPABASE_URL: supabaseUrl };
  const validExp = Math.floor(Date.now() / 1000) + 3600;

  let jwksFetchCount = 0;
  let activeKeys = [key1.publicJwk];
  let failJwks = false;

  globalThis.fetch = async (url) => {
    assert.equal(url, `${supabaseUrl}/auth/v1/.well-known/jwks.json`);
    jwksFetchCount += 1;
    if (failJwks) return new Response("error", { status: 503 });
    return new Response(JSON.stringify({ keys: activeKeys }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  // 1. Valid ES256 token fetches JWKS and succeeds
  const tok1 = await signEs256Jwt(
    { sub: "es-user-1", aud: "authenticated", iss: `${supabaseUrl}/auth/v1`, exp: validExp },
    key1.privateKey,
    "es256-kid-1"
  );
  const res1 = await verifyDeskAuth(
    makeReq("https://example.com/api/live/status", { headers: { Authorization: `Bearer ${tok1}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(res1.ok, true);
  assert.equal(res1.authenticated, true);
  assert.equal(res1.deskId, "user_es-user-1");
  assert.equal(jwksFetchCount, 1);

  // 2. Second request uses cached JWKS (no additional fetch)
  const res2 = await verifyDeskAuth(
    makeReq("https://example.com/api/live/status", { headers: { Authorization: `Bearer ${tok1}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(res2.ok, true);
  assert.equal(jwksFetchCount, 1);

  // 3. Key rotation: unknown kid triggers forceRefresh=true and succeeds with new key2
  activeKeys = [key1.publicJwk, key2.publicJwk];
  const tok2 = await signEs256Jwt(
    { sub: "es-user-2", aud: "authenticated", iss: `${supabaseUrl}/auth/v1`, exp: validExp },
    key2.privateKey,
    "es256-kid-2"
  );
  const res3 = await verifyDeskAuth(
    makeReq("https://example.com/api/live/status", { headers: { Authorization: `Bearer ${tok2}` } }),
    env,
    "desk_ignored"
  );
  assert.equal(res3.ok, true);
  assert.equal(res3.deskId, "user_es-user-2");
  assert.equal(jwksFetchCount, 2);

  // 4. Nonexistent kid returns unknown_jwt_kid after refresh attempt
  const unknownKidTok = await signEs256Jwt(
    { sub: "es-user-3", aud: "authenticated", iss: `${supabaseUrl}/auth/v1`, exp: validExp },
    key2.privateKey,
    "nonexistent-kid"
  );
  const res4 = await verifyDeskAuth(
    makeReq("https://example.com/api/live/status", {
      headers: { Authorization: `Bearer ${unknownKidTok}` },
    }),
    env,
    "desk_ignored"
  );
  assert.equal(res4.ok, false);
  assert.equal(res4.error, "unknown_jwt_kid");
  assert.equal(jwksFetchCount, 3);

  // 5. Wrong issuer on ES256 is strictly rejected even when signature is valid
  const wrongIssTok = await signEs256Jwt(
    { sub: "es-user-4", aud: "authenticated", iss: "https://wrong.supabase.test/auth/v1", exp: validExp },
    key1.privateKey,
    "es256-kid-1"
  );
  const res5 = await verifyDeskAuth(
    makeReq("https://example.com/api/live/status", {
      headers: { Authorization: `Bearer ${wrongIssTok}` },
    }),
    env,
    "desk_ignored"
  );
  assert.equal(res5.ok, false);
  assert.equal(res5.error, "invalid_jwt_issuer");

  // 6. Tampered ES256 signature fails verification
  const tamperedParts = tok1.split(".");
  tamperedParts[2] = base64UrlEncode(new Uint8Array(64).fill(7));
  const res6 = await verifyDeskAuth(
    makeReq("https://example.com/api/live/status", {
      headers: { Authorization: `Bearer ${tamperedParts.join(".")}` },
    }),
    env,
    "desk_ignored"
  );
  assert.equal(res6.ok, false);
  assert.equal(res6.error, "invalid_jwt_signature");

  // 7. JWKS HTTP error on different Supabase URL maps to jwt_verification_failed
  failJwks = true;
  const errEnv = { SUPABASE_URL: "https://broken-jwks.supabase.test" };
  globalThis.fetch = async () => new Response("down", { status: 502 });
  const res7 = await verifyDeskAuth(
    makeReq("https://example.com/api/live/status", { headers: { Authorization: `Bearer ${tok1}` } }),
    errEnv,
    "desk_ignored"
  );
  assert.equal(res7.ok, false);
  assert.equal(res7.error, "jwt_verification_failed");
});
