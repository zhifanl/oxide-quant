/**
 * OxideQuant $0.00 Free-Tier Google Gemini Co-Analyst Edge Gateway.
 * - Zero hardcoded stale model IDs: discovers active `generateContent` Gemini models live
 *   from `GET https://generativelanguage.googleapis.com/v1beta/models` (cached 1h in Edge Cache).
 * - Preserves free-tier RPM/RPD quotas via SHA-256 content-addressed Edge Cache (`caches.default`,
 *   zero KV write quota consumed) and a per-isolate sliding-window RPM throttle.
 * - Enforces strict JSON `responseSchema` grounded solely in the supplied live Rust/SEC JSON telemetry.
 */

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MODEL_CACHE_TTL_MS = 60 * 60_000;
const INSIGHT_CACHE_TTL_SEC = 1800;

let cachedModelsBox = null;
const rpmTimestamps = [];

const SPECIALIST_EXCLUDE_RE =
  /(embedding|imagen|veo|tts|audio|live|robotics|computer-use|aqa|learnlm|gemma|medlm)/i;

function parseGeminiVersionScore(modelId) {
  const m = modelId.match(/gemini-(\d+(?:\.\d+)?)/i);
  const ver = m ? Number(m[1]) : 1.5;
  const isFlash = /flash/i.test(modelId);
  const isLite = /lite/i.test(modelId);
  const isExp = /(exp|preview)/i.test(modelId);
  // Prefer modern stable Flash / Flash-Lite models for generous Google AI Studio Free-Tier RPM/RPD
  return (
    (Number.isFinite(ver) ? ver * 100 : 150) +
    (isFlash ? 35 : 0) +
    (isLite ? 8 : 0) -
    (isExp ? 6 : 0)
  );
}

export async function discoverLiveGeminiModels(apiKey) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) return [];
  const keySig = `${cleanKey.slice(0, 8)}:${cleanKey.slice(-4)}:${cleanKey.length}`;

  if (
    cachedModelsBox &&
    cachedModelsBox.keySig === keySig &&
    Date.now() - cachedModelsBox.ts < MODEL_CACHE_TTL_MS
  ) {
    return cachedModelsBox.models;
  }

  const resp = await fetch(`${GEMINI_API_BASE}/models?pageSize=100`, {
    headers: {
      "x-goog-api-key": cleanKey,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(7_500),
  });
  if (!resp.ok) {
    throw new Error(`Gemini model discovery HTTP ${resp.status}`);
  }
  const data = await resp.json();
  const rawList = Array.isArray(data?.models) ? data.models : [];

  const discovered = [];
  for (const item of rawList) {
    const rawName = String(item?.name || "").trim();
    const id = rawName.replace(/^models\//, "");
    if (!id.startsWith("gemini-") || SPECIALIST_EXCLUDE_RE.test(id)) continue;
    const methods = Array.isArray(item?.supportedGenerationMethods)
      ? item.supportedGenerationMethods
      : [];
    if (!methods.includes("generateContent")) continue;
    discovered.push({
      id,
      display_name: String(item?.displayName || id),
      input_token_limit: Number(item?.inputTokenLimit || 0),
      output_token_limit: Number(item?.outputTokenLimit || 0),
      score: parseGeminiVersionScore(id),
    });
  }

  discovered.sort((a, b) => b.score - a.score);
  const cleanModels = discovered.slice(0, 12).map(({ score: _s, ...rest }) => rest);
  if (cleanModels.length > 0) {
    cachedModelsBox = { keySig, ts: Date.now(), models: cleanModels };
  }
  return cleanModels;
}

function checkFreeTierRpmBudget(maxRpm = 12) {
  const now = Date.now();
  while (rpmTimestamps.length > 0 && now - rpmTimestamps[0] > 60_000) {
    rpmTimestamps.shift();
  }
  if (rpmTimestamps.length >= maxRpm) {
    return false;
  }
  rpmTimestamps.push(now);
  return true;
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const INSIGHT_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: [
    "stance_badge",
    "stance_tone",
    "headline",
    "executive_summary",
    "key_drivers",
    "risk_watchpoints",
    "action_plan",
    "citations",
  ],
  properties: {
    stance_badge: { type: "STRING" },
    stance_tone: {
      type: "STRING",
      enum: ["bullish", "neutral", "cautious", "bearish"],
    },
    headline: { type: "STRING" },
    executive_summary: { type: "STRING" },
    key_drivers: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    risk_watchpoints: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    action_plan: { type: "STRING" },
    citations: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["label", "value"],
        properties: {
          label: { type: "STRING" },
          value: { type: "STRING" },
        },
      },
    },
  },
};

const NL_SCREENER_SCHEMA = {
  type: "OBJECT",
  required: ["summary", "filters"],
  properties: {
    summary: { type: "STRING" },
    filters: {
      type: "OBJECT",
      properties: {
        universe: { type: "STRING" },
        max_forward_pe: { type: "NUMBER" },
        min_roe_pct: { type: "NUMBER" },
        min_dividend_yield_pct: { type: "NUMBER" },
        max_volatility_pct: { type: "NUMBER" },
        min_rsi: { type: "NUMBER" },
        max_rsi: { type: "NUMBER" },
        min_hurst: { type: "NUMBER" },
        max_hurst: { type: "NUMBER" },
        min_return_20d_pct: { type: "NUMBER" },
        min_return_60d_pct: { type: "NUMBER" },
        regime: { type: "STRING" },
        squeeze_only: { type: "BOOLEAN" },
        actionable_only: { type: "BOOLEAN" },
        sort_by: { type: "STRING" },
        sort_dir: { type: "STRING" },
      },
    },
  },
};

function sanitizeTextNoEmoji(str) {
  return String(str || "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function handleEdgeAiStatus(env) {
  const hasServerKey = Boolean(env?.GEMINI_API_KEY && String(env.GEMINI_API_KEY).trim());
  let defaultModel = null;
  if (hasServerKey) {
    try {
      const models = await discoverLiveGeminiModels(env.GEMINI_API_KEY);
      defaultModel = models[0]?.id || null;
    } catch (_) {}
  }
  return {
    server_key_configured: hasServerKey,
    default_model: defaultModel,
    free_tier_only: true,
  };
}

export async function handleEdgeAiModels(request, env) {
  const headerKey = request.headers.get("X-Oxide-AI-Key") || "";
  const activeKey = String(headerKey || env?.GEMINI_API_KEY || "").trim();
  if (!activeKey) {
    return { models: [], configured: false };
  }
  const models = await discoverLiveGeminiModels(activeKey);
  return { models, configured: true };
}

export async function handleEdgeAiInsight(request, env, ctx, payload) {
  const headerKey = request.headers.get("X-Oxide-AI-Key") || "";
  const activeKey = String(headerKey || env?.GEMINI_API_KEY || "").trim();
  if (!activeKey) {
    return {
      status: 503,
      body: { error: "no_ai_key_configured" },
    };
  }

  const scope = String(payload?.scope || "investor").slice(0, 32);
  const lang = payload?.lang === "zh" ? "zh" : "en";
  const question = String(payload?.question || "").trim().slice(0, 320);
  const requestedModel = String(payload?.model || "").trim().slice(0, 64);
  const contextJson = JSON.stringify(payload?.context || {}).slice(0, 18_000);

  const hash = await sha256Hex(`v2:${lang}:${scope}:${requestedModel}:${question}:${contextJson}`);
  const cacheUrl = `https://oxide-ai-cache.local/insight/${hash}`;
  const edgeCache = typeof caches !== "undefined" ? caches.default : null;

  if (edgeCache && !headerKey) {
    try {
      const hit = await edgeCache.match(cacheUrl);
      if (hit) {
        const cachedData = await hit.json();
        return {
          status: 200,
          body: { ...cachedData, cache_hit: true },
        };
      }
    } catch (_) {}
  }

  if (!headerKey && !checkFreeTierRpmBudget(12)) {
    return {
      status: 429,
      body: { error: "free_tier_rpm_cooldown" },
    };
  }

  const models = await discoverLiveGeminiModels(activeKey);
  if (!models.length) {
    return {
      status: 502,
      body: { error: "no_compatible_gemini_models_discovered" },
    };
  }

  const chosenModel =
    (requestedModel && models.find((m) => m.id === requestedModel)?.id) || models[0].id;
  const isScreenerNl = scope === "screener_nl";
  const isPsychology = scope === "psychology";

  const langDirective =
    lang === "zh"
      ? " Respond entirely in clear, natural, professional Simplified Chinese (简体中文), keeping ticker symbols, standard financial abbreviations (P/E, EPS, RSI, MACD, ATR, DCF, MFE, MAE, ACB, FIFO), and exact figures accurate."
      : "";

  const systemText = isScreenerNl
    ? "You translate natural-language stock/ETF/crypto screener queries (in English or Chinese) into structured numeric filter thresholds. Only set fields explicitly implied by the user query. Universe values when applicable: EQUITIES, TECH_SEMIS, HEALTH_FIN, REAL_CONS_IND, Passive ETFs, Bond & Commodity ETFs, Mutual Funds, Crypto Spot. Regime values when applicable: trending_bull, volatility_squeeze, ranging, trending_bear. Sort keys when applicable: composite_alpha_score, forward_pe, roe_pct, dividend_yield_pct, return_20d_pct, return_60d_pct, annualized_volatility_pct, rsi_14, hurst_exponent. Never use emojis." + langDirective
    : isPsychology
    ? "You are an objective behavioral finance & trading ledger auditor (data and calculation only — never give personalized buy, sell, or hold advice). Analyze strictly the audited trade-history & behavioral metrics JSON provided. Rules: (1) Your headline MUST be a crisp one-line verdict citing at least 2 of the user's own numbers from the JSON (such as net P&L, largest dollar leak, closed trade count, win rate, specific ticker, or Active vs Zero-Churn delta). (2) Every percentage, dollar figure, hold-day ratio, win rate, ticker, date, or MFE/MAE figure in executive_summary, key_drivers, and risk_watchpoints MUST match the supplied JSON — never invent numbers. (3) Frame action_plan strictly as measurable quantitative audit checkpoints derived from their own numbers (e.g. cooldown win-rate gap, RSI threshold comparison, hold-ratio benchmark) without telling the user what to buy, sell, or hold. (4) Zero emojis, zero internal software jargon, and populate 4 to 6 exact metric citations from the JSON." + langDirective
    : "You are an institutional quantitative & buy-side equity research co-analyst. Analyze strictly the live JSON telemetry provided. Rules: (1) Every single number, price, percentage, ratio, Sharpe, or holding you mention MUST match the provided JSON telemetry — never invent or extrapolate unstated figures. (2) Keep prose crisp, objective, and decision-oriented; zero emojis and zero internal software jargon. (3) Provide balanced upside drivers, concrete risk watchpoints, and a clear risk-managed action framework referencing support/stop/risk metrics when present. (4) Populate 4 to 6 exact metric citations from the JSON." + langDirective;

  const userPrompt = isScreenerNl
    ? `Translate this screener query into structured filter thresholds:\nQuery: "${question}"\nAvailable sample columns JSON: ${contextJson}`
    : `Scope: ${scope}\n${
        question
          ? `Specific Analyst Question: "${question}"\nAnswer the question directly in executive_summary while grounding every figure in the JSON.`
          : "Produce a comprehensive grounded research synthesis from the live telemetry."
      }\nLive Telemetry JSON:\n${contextJson}`;

  // Try top discovered model, falling back to second live model if free quota on first is busy
  const candidateIds = [chosenModel, ...models.map((m) => m.id).filter((id) => id !== chosenModel)].slice(0, 2);
  let parsed = null;
  let usedModel = chosenModel;
  let lastErr = "gemini_upstream_failed";

  for (const modelId of candidateIds) {
    const resp = await fetch(
      `${GEMINI_API_BASE}/models/${encodeURIComponent(modelId)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": activeKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: isScreenerNl ? 350 : 900,
            responseMimeType: "application/json",
            responseSchema: isScreenerNl ? NL_SCREENER_SCHEMA : INSIGHT_RESPONSE_SCHEMA,
          },
        }),
        signal: AbortSignal.timeout(14_000),
      }
    );

    if (!resp.ok) {
      lastErr = `gemini_http_${resp.status}`;
      if (resp.status === 429 || resp.status >= 500) continue;
      break;
    }

    const raw = await resp.json();
    const text = raw?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    try {
      parsed = JSON.parse(text);
      usedModel = modelId;
      break;
    } catch (_) {
      lastErr = "invalid_json_output";
    }
  }

  if (!parsed) {
    return {
      status: 502,
      body: { error: lastErr },
    };
  }

  const responseBody = isScreenerNl
    ? {
        scope,
        model: usedModel,
        generated_at: new Date().toISOString(),
        summary: sanitizeTextNoEmoji(parsed.summary),
        filters: parsed.filters || {},
      }
    : {
        scope,
        model: usedModel,
        generated_at: new Date().toISOString(),
        stance_badge: sanitizeTextNoEmoji(parsed.stance_badge || "EVALUATED"),
        stance_tone: ["bullish", "neutral", "cautious", "bearish"].includes(parsed.stance_tone)
          ? parsed.stance_tone
          : "neutral",
        headline: sanitizeTextNoEmoji(parsed.headline),
        executive_summary: sanitizeTextNoEmoji(parsed.executive_summary),
        key_drivers: (Array.isArray(parsed.key_drivers) ? parsed.key_drivers : [])
          .slice(0, 4)
          .map(sanitizeTextNoEmoji)
          .filter(Boolean),
        risk_watchpoints: (Array.isArray(parsed.risk_watchpoints) ? parsed.risk_watchpoints : [])
          .slice(0, 4)
          .map(sanitizeTextNoEmoji)
          .filter(Boolean),
        action_plan: sanitizeTextNoEmoji(parsed.action_plan),
        citations: (Array.isArray(parsed.citations) ? parsed.citations : [])
          .map((c) => ({
            label: sanitizeTextNoEmoji(c?.label),
            value: sanitizeTextNoEmoji(c?.value),
          }))
          .filter((c) => c.label && c.value)
          .slice(0, 6),
      };

  if (edgeCache && !headerKey) {
    const cacheResp = new Response(JSON.stringify(responseBody), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${INSIGHT_CACHE_TTL_SEC}`,
      },
    });
    if (ctx?.waitUntil) {
      ctx.waitUntil(edgeCache.put(cacheUrl, cacheResp));
    } else {
      await edgeCache.put(cacheUrl, cacheResp).catch(() => {});
    }
  }

  return {
    status: 200,
    body: responseBody,
  };
}
