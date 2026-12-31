import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  discoverLiveGeminiModels,
  handleEdgeAiInsight,
  handleEdgeAiModels,
  handleEdgeAiStatus,
} from "../cloudflare/geminiAi.mjs";

const origFetch = globalThis.fetch;
const origCaches = globalThis.caches;
const origDateNow = Date.now;

afterEach(() => {
  globalThis.fetch = origFetch;
  globalThis.caches = origCaches;
  Date.now = origDateNow;
});

function createMockEdgeCache() {
  const store = new Map();
  return {
    store,
    default: {
      async match(key) {
        const k = typeof key === "string" ? key : key.url;
        const entry = store.get(k);
        return entry ? entry.clone() : undefined;
      },
      async put(key, resp) {
        const k = typeof key === "string" ? key : key.url;
        store.set(k, resp.clone());
      },
    },
  };
}

function makeModelsPayload() {
  return {
    models: [
      {
        name: "models/gemini-2.5-pro",
        displayName: "Gemini 2.5 Pro",
        supportedGenerationMethods: ["generateContent"],
        inputTokenLimit: 1000000,
        outputTokenLimit: 8192,
      },
      {
        name: "models/gemini-2.5-flash",
        displayName: "Gemini 2.5 Flash",
        supportedGenerationMethods: ["generateContent"],
        inputTokenLimit: 1000000,
        outputTokenLimit: 8192,
      },
      {
        name: "models/gemini-2.5-flash-lite",
        displayName: "Gemini 2.5 Flash-Lite",
        supportedGenerationMethods: ["generateContent"],
        inputTokenLimit: 1000000,
        outputTokenLimit: 8192,
      },
      {
        name: "models/gemini-2.5-flash-preview",
        displayName: "Gemini 2.5 Flash Preview",
        supportedGenerationMethods: ["generateContent"],
        inputTokenLimit: 1000000,
        outputTokenLimit: 8192,
      },
      {
        name: "models/gemini-2.0-flash",
        displayName: "Gemini 2.0 Flash",
        supportedGenerationMethods: ["generateContent"],
        inputTokenLimit: 1000000,
        outputTokenLimit: 8192,
      },
      // Excluded specialist / non-generateContent / non-gemini models
      {
        name: "models/gemini-embedding-001",
        supportedGenerationMethods: ["embedContent"],
      },
      {
        name: "models/imagen-3.0-generate-002",
        supportedGenerationMethods: ["generateContent"],
      },
      {
        name: "models/gemini-2.0-flash-live-001",
        supportedGenerationMethods: ["generateContent"],
      },
      {
        name: "models/gemini-2.5-flash-tts",
        supportedGenerationMethods: ["generateContent"],
      },
      {
        name: "models/gemma-3-27b-it",
        supportedGenerationMethods: ["generateContent"],
      },
      {
        name: "models/gemini-2.5-nodirect",
        supportedGenerationMethods: ["countTokens"],
      },
    ],
  };
}

test("discoverLiveGeminiModels filters specialist models, scores Flash-Lite/Flash highest, and caches per key", async () => {
  assert.deepEqual(await discoverLiveGeminiModels(""), []);
  assert.deepEqual(await discoverLiveGeminiModels("   "), []);

  let fetchCalls = 0;
  let capturedKeyHeader = "";
  globalThis.fetch = async (url, init) => {
    fetchCalls += 1;
    capturedKeyHeader = init?.headers?.["x-goog-api-key"] || "";
    assert.ok(url.includes("/v1beta/models?pageSize=100"));
    return new Response(JSON.stringify(makeModelsPayload()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const models = await discoverLiveGeminiModels("unit-test-gemini-key-alpha-1");
  assert.equal(fetchCalls, 1);
  assert.equal(capturedKeyHeader, "unit-test-gemini-key-alpha-1");
  assert.deepEqual(
    models.map((m) => m.id),
    [
      "gemini-2.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-2.5-flash-preview",
      "gemini-2.5-pro",
      "gemini-2.0-flash",
    ]
  );

  // Cache hit for identical key signature
  const cached = await discoverLiveGeminiModels("unit-test-gemini-key-alpha-1");
  assert.equal(fetchCalls, 1);
  assert.equal(cached.length, 5);

  // Empty compatible list does NOT poison cache
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ models: [] }), { status: 200 });
  };
  assert.deepEqual(await discoverLiveGeminiModels("unit-test-empty-key-2"), []);
  assert.equal(fetchCalls, 2);
  assert.deepEqual(await discoverLiveGeminiModels("unit-test-empty-key-2"), []);
  assert.equal(fetchCalls, 3);

  // Upstream HTTP error throws clearly
  globalThis.fetch = async () => new Response("rate limited", { status: 503 });
  await assert.rejects(
    () => discoverLiveGeminiModels("unit-test-failing-key-3"),
    /Gemini model discovery HTTP 503/
  );
});

test("handleEdgeAiStatus and handleEdgeAiModels use server key only and ignore user key header", async () => {
  const unconfigured = await handleEdgeAiStatus({});
  assert.deepEqual(unconfigured, {
    server_key_configured: false,
    default_model: null,
    free_tier_only: true,
  });

  globalThis.fetch = async () =>
    new Response(JSON.stringify(makeModelsPayload()), { status: 200 });
  const configured = await handleEdgeAiStatus({ GEMINI_API_KEY: "unit-test-status-key-1" });
  assert.equal(configured.server_key_configured, true);
  assert.equal(configured.default_model, "gemini-2.5-flash-lite");
  assert.equal(configured.free_tier_only, true);

  // Discovery failure inside handleEdgeAiStatus degrades gracefully
  globalThis.fetch = async () => new Response("err", { status: 500 });
  const degraded = await handleEdgeAiStatus({ GEMINI_API_KEY: "unit-test-status-fail-2" });
  assert.equal(degraded.server_key_configured, true);
  assert.equal(degraded.default_model, null);

  // handleEdgeAiModels with no key
  const noKeyModels = await handleEdgeAiModels(new Request("https://example.com/api/ai/models"), {});
  assert.deepEqual(noKeyModels, { models: [], configured: false });

  // handleEdgeAiModels ignores X-Oxide-AI-Key and uses the server key
  let usedHeader = "";
  globalThis.fetch = async (_url, init) => {
    usedHeader = init?.headers?.["x-goog-api-key"] || "";
    return new Response(JSON.stringify(makeModelsPayload()), { status: 200 });
  };
  const byokReq = new Request("https://example.com/api/ai/models", {
    headers: { "X-Oxide-AI-Key": "unit-test-byok-models-key" },
  });
  const byokRes = await handleEdgeAiModels(byokReq, { GEMINI_API_KEY: "unit-test-server-ignored" });
  assert.equal(byokRes.configured, true);
  assert.equal(usedHeader, "unit-test-server-ignored");
  assert.ok(byokRes.models.length > 0);
});

test("handleEdgeAiInsight handles missing key 503, Edge Cache hit/write, emoji stripping, and scopes", async () => {
  const req = new Request("https://example.com/api/ai/insight", { method: "POST" });

  // 1. Missing API key -> 503
  const missing = await handleEdgeAiInsight(req, {}, null, { scope: "investor" });
  assert.equal(missing.status, 503);
  assert.equal(missing.body.error, "no_ai_key_configured");

  // 2. Live investor call + emoji stripping + Edge Cache put via ctx.waitUntil + subsequent cache hit
  const mockCache = createMockEdgeCache();
  globalThis.caches = mockCache;

  let generateCalls = 0;
  let lastRequestBody = null;
  globalThis.fetch = async (url, init) => {
    if (url.includes("/models?pageSize=")) {
      return new Response(JSON.stringify(makeModelsPayload()), { status: 200 });
    }
    generateCalls += 1;
    lastRequestBody = JSON.parse(init.body);
    const rocket = "\u{1F680}";
    const fire = "\u{1F525}";
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    stance_badge: `${rocket} STRONG MOAT`,
                    stance_tone: "unexpected_tone",
                    headline: `NVDA  ${fire}  Compounding  Growth`,
                    executive_summary: `Revenue grew 40% ${rocket} cleanly.`,
                    key_drivers: ["Driver 1", `Driver 2 ${fire}`, "Driver 3", "Driver 4", "Driver 5", ""],
                    risk_watchpoints: ["Risk A", "Risk B", "Risk C", "Risk D", "Risk E"],
                    action_plan: `Maintain 15% ATR stop ${rocket}`,
                    citations: [
                      { label: `ROE ${fire}`, value: "42.5%" },
                      { label: "", value: "ignored" },
                      { label: "P/E", value: "31.2x" },
                      { label: "M3", value: "3" },
                      { label: "M4", value: "4" },
                      { label: "M5", value: "5" },
                      { label: "M6", value: "6" },
                      { label: "M7", value: "7" },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200 }
    );
  };

  const pendingPromises = [];
  const ctx = { waitUntil: (p) => pendingPromises.push(p) };
  const env = { GEMINI_API_KEY: "unit-test-insight-key-1" };
  const payload = {
    scope: "investor",
    lang: "zh",
    model: "gemini-2.5-flash",
    question: "Is valuation stretched?",
    context: { symbol: "NVDA", roe_pct: 42.5 },
  };

  const liveRes = await handleEdgeAiInsight(req, env, ctx, payload);
  await Promise.all(pendingPromises);
  assert.equal(liveRes.status, 200);
  assert.equal(liveRes.body.model, "gemini-2.5-flash");
  assert.equal(liveRes.body.stance_badge, "STRONG MOAT");
  assert.equal(liveRes.body.stance_tone, "neutral");
  assert.equal(liveRes.body.headline, "NVDA Compounding Growth");
  assert.equal(liveRes.body.executive_summary, "Revenue grew 40% cleanly.");
  assert.equal(liveRes.body.key_drivers.length, 4);
  assert.equal(liveRes.body.risk_watchpoints.length, 4);
  // Blank citations are filtered before capping to 6, keeping M6 and dropping M7
  assert.equal(liveRes.body.citations.length, 6);
  assert.equal(liveRes.body.citations[0].label, "ROE");
  assert.equal(liveRes.body.citations.some((c) => c.label === "M6"), true);
  assert.equal(liveRes.body.citations.some((c) => c.label === "M7"), false);
  assert.ok(lastRequestBody.systemInstruction.parts[0].text.includes("Simplified Chinese"));
  assert.ok(lastRequestBody.contents[0].parts[0].text.includes("Is valuation stretched?"));

  // Identical payload hits Edge Cache with 0 extra Gemini calls
  const hitRes = await handleEdgeAiInsight(req, env, ctx, payload);
  assert.equal(hitRes.status, 200);
  assert.equal(hitRes.body.cache_hit, true);
  assert.equal(generateCalls, 1);

  // 3. Psychology scope + direct cache put without ctx
  const psychRes = await handleEdgeAiInsight(req, env, null, {
    scope: "psychology",
    lang: "en",
    context: { discipline_score: 78 },
  });
  assert.equal(psychRes.status, 200);
  const psychPrompt = lastRequestBody.systemInstruction.parts[0].text;
  assert.ok(psychPrompt.includes("behavioral finance"));
  assert.ok(psychPrompt.includes("one-line verdict"));
  assert.ok(psychPrompt.includes("never give personalized buy, sell,"));

  // 4. screener_nl scope returns structured filters
  globalThis.fetch = async (url) => {
    if (url.includes("/models?pageSize=")) {
      return new Response(JSON.stringify(makeModelsPayload()), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    summary: "Quality tech compounders \u{1F4C8}",
                    filters: { universe: "TECH_SEMIS", max_forward_pe: 28, min_roe_pct: 20 },
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200 }
    );
  };
  const nlRes = await handleEdgeAiInsight(req, env, null, {
    scope: "screener_nl",
    question: "profitable semiconductor stocks under 28 PE",
    context: { columns: ["forward_pe", "roe_pct"] },
  });
  assert.equal(nlRes.status, 200);
  assert.equal(nlRes.body.scope, "screener_nl");
  assert.equal(nlRes.body.summary, "Quality tech compounders");
  assert.equal(nlRes.body.filters.max_forward_pe, 28);
});

test("handleEdgeAiInsight handles model failover, upstream errors, invalid JSON, and free-tier RPM budget", async () => {
  // Mock caches.default throwing on match to verify resilient fallback
  globalThis.caches = {
    default: {
      async match() {
        throw new Error("cache_unavailable");
      },
      async put() {},
    },
  };

  // 1. No compatible models -> 502
  globalThis.fetch = async () => new Response(JSON.stringify({ models: [] }), { status: 200 });
  const noModReq = new Request("https://example.com/api/ai/insight", {
    method: "POST",
    headers: { "X-Oxide-AI-Key": "unit-test-nomodels-key" },
  });
  const noModRes = await handleEdgeAiInsight(noModReq, { GEMINI_API_KEY: "unit-test-nomodels-server" }, null, { scope: "investor" });
  assert.equal(noModRes.status, 502);
  assert.equal(noModRes.body.error, "no_compatible_gemini_models_discovered");

  // 2. First candidate returns 429, second candidate succeeds
  const attemptedUrls = [];
  globalThis.fetch = async (url) => {
    if (url.includes("/models?pageSize=")) {
      return new Response(JSON.stringify(makeModelsPayload()), { status: 200 });
    }
    attemptedUrls.push(url);
    if (attemptedUrls.length === 1) {
      return new Response("quota busy", { status: 429 });
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    stance_badge: "BALANCED",
                    stance_tone: "bullish",
                    headline: "Recovered on backup model",
                    executive_summary: "Backup model succeeded.",
                    key_drivers: ["A"],
                    risk_watchpoints: ["B"],
                    action_plan: "Hold",
                    citations: [{ label: "Price", value: "$100" }],
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200 }
    );
  };
  const byokReq = new Request("https://example.com/api/ai/insight", {
    method: "POST",
    headers: { "X-Oxide-AI-Key": "unit-test-failover-key" },
  });
  const failoverRes = await handleEdgeAiInsight(byokReq, { GEMINI_API_KEY: "unit-test-failover-server" }, null, { scope: "investor" });
  assert.equal(failoverRes.status, 200);
  assert.equal(attemptedUrls.length, 2);
  assert.equal(failoverRes.body.model, "gemini-2.5-flash");

  // 3. Non-retryable 400 stops immediately (does NOT try 2nd candidate)
  let badReqCalls = 0;
  globalThis.fetch = async (url) => {
    if (url.includes("/models?pageSize=")) {
      return new Response(JSON.stringify(makeModelsPayload()), { status: 200 });
    }
    badReqCalls += 1;
    return new Response("bad schema", { status: 400 });
  };
  const badRes = await handleEdgeAiInsight(byokReq, { GEMINI_API_KEY: "unit-test-failover-server" }, null, { scope: "investor" });
  assert.equal(badRes.status, 502);
  assert.equal(badRes.body.error, "gemini_http_400");
  assert.equal(badReqCalls, 1);

  // 4. Invalid JSON output across both candidates -> 502 invalid_json_output
  globalThis.fetch = async (url) => {
    if (url.includes("/models?pageSize=")) {
      return new Response(JSON.stringify(makeModelsPayload()), { status: 200 });
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: "{broken json" }] } }] }),
      { status: 200 }
    );
  };
  const invalidJsonRes = await handleEdgeAiInsight(byokReq, { GEMINI_API_KEY: "unit-test-failover-server" }, null, { scope: "investor" });
  assert.equal(invalidJsonRes.status, 502);
  assert.equal(invalidJsonRes.body.error, "invalid_json_output");

  // 5. Free-tier sliding-window RPM budget (12/min) blocks 13th server-key call, resets after 61s
  let fakeNow = Date.now() + 120_000;
  Date.now = () => fakeNow;
  globalThis.caches = undefined;
  globalThis.fetch = async (url) => {
    if (url.includes("/models?pageSize=")) {
      return new Response(JSON.stringify(makeModelsPayload()), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    stance_badge: "OK",
                    stance_tone: "cautious",
                    headline: "H",
                    executive_summary: "E",
                    key_drivers: [],
                    risk_watchpoints: [],
                    action_plan: "A",
                    citations: [],
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200 }
    );
  };

  const serverReq = new Request("https://example.com/api/ai/insight", { method: "POST" });
  const env = { GEMINI_API_KEY: "unit-test-rpm-key-99" };
  for (let i = 0; i < 12; i++) {
    const r = await handleEdgeAiInsight(serverReq, env, null, {
      scope: "investor",
      question: `q-${i}`,
    });
    assert.equal(r.status, 200, `Request ${i + 1} should fit inside 12 RPM budget`);
  }
  const throttled = await handleEdgeAiInsight(serverReq, env, null, {
    scope: "investor",
    question: "q-13",
  });
  assert.equal(throttled.status, 429);
  assert.equal(throttled.body.error, "free_tier_rpm_cooldown");

  // A user-supplied key header does not bypass the RPM budget
  const byokPass = await handleEdgeAiInsight(byokReq, env, null, {
    scope: "investor",
    question: "q-byok",
  });
  assert.equal(byokPass.status, 429);

  // Advancing 61s expires old timestamps from rpmTimestamps
  fakeNow += 61_000;
  const recovered = await handleEdgeAiInsight(serverReq, env, null, {
    scope: "investor",
    question: "q-after-window",
  });
  assert.equal(recovered.status, 200);
});
