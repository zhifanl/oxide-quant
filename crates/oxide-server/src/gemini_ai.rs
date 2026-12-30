use crate::state::AppState;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const GEMINI_API_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredGeminiModel {
    pub id: String,
    pub display_name: String,
    pub input_token_limit: u64,
    pub output_token_limit: u64,
}

#[derive(Debug, Deserialize)]
pub struct AiInsightRequest {
    #[serde(default)]
    pub scope: String,
    #[serde(default)]
    pub question: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub lang: String,
    #[serde(default)]
    pub context: serde_json::Value,
}

fn truncate_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = 0_usize;
    for (idx, ch) in input.char_indices() {
        let next = idx + ch.len_utf8();
        if next > max_bytes {
            break;
        }
        end = next;
    }
    input[..end].to_string()
}

fn normalize_ai_lang(raw: &str) -> &'static str {
    let low = raw.trim().to_ascii_lowercase();
    if low == "zh" || low.starts_with("zh-") {
        "zh"
    } else {
        "en"
    }
}

fn is_excluded_specialist_model(id: &str) -> bool {
    let low = id.to_ascii_lowercase();
    [
        "embedding",
        "imagen",
        "veo",
        "tts",
        "audio",
        "live",
        "robotics",
        "computer-use",
        "aqa",
        "learnlm",
        "gemma",
        "medlm",
    ]
    .iter()
    .any(|kw| low.contains(kw))
}

fn score_gemini_model(id: &str) -> i64 {
    let low = id.to_ascii_lowercase();
    let ver_num: f64 = low
        .strip_prefix("gemini-")
        .and_then(|rest| {
            let num_prefix: String = rest
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == '.')
                .collect();
            num_prefix.parse::<f64>().ok()
        })
        .unwrap_or(1.5);
    let mut score = (ver_num * 100.0) as i64;
    if low.contains("flash") {
        score += 35;
    }
    if low.contains("lite") {
        score += 8;
    }
    if low.contains("exp") || low.contains("preview") {
        score -= 6;
    }
    score
}

async fn discover_live_gemini_models(
    state: &AppState,
    api_key: &str,
    use_shared_cache: bool,
) -> Result<Vec<DiscoveredGeminiModel>, String> {
    if use_shared_cache {
        if let Some(cached) = state.intel_cache.get("gemini:models:v1").await {
            if let Ok(models) = serde_json::from_value::<Vec<DiscoveredGeminiModel>>(cached) {
                if !models.is_empty() {
                    return Ok(models);
                }
            }
        }
    }

    let resp = state
        .http_client
        .get(format!("{GEMINI_API_BASE}/models?pageSize=100"))
        .header("x-goog-api-key", api_key)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Gemini models HTTP {}", resp.status()));
    }
    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut scored: Vec<(i64, DiscoveredGeminiModel)> = Vec::new();

    if let Some(arr) = body["models"].as_array() {
        for item in arr {
            let raw_name = item["name"].as_str().unwrap_or("").trim();
            let id = raw_name.strip_prefix("models/").unwrap_or(raw_name);
            if !id.starts_with("gemini-") || is_excluded_specialist_model(id) {
                continue;
            }
            let supports_gen = item["supportedGenerationMethods"]
                .as_array()
                .map(|m| m.iter().any(|x| x.as_str() == Some("generateContent")))
                .unwrap_or(false);
            if !supports_gen {
                continue;
            }
            scored.push((
                score_gemini_model(id),
                DiscoveredGeminiModel {
                    id: id.to_string(),
                    display_name: item["displayName"].as_str().unwrap_or(id).to_string(),
                    input_token_limit: item["inputTokenLimit"].as_u64().unwrap_or(0),
                    output_token_limit: item["outputTokenLimit"].as_u64().unwrap_or(0),
                },
            ));
        }
    }

    scored.sort_by_key(|a| std::cmp::Reverse(a.0));
    let models: Vec<DiscoveredGeminiModel> = scored.into_iter().take(12).map(|(_, m)| m).collect();
    if use_shared_cache && !models.is_empty() {
        if let Ok(val) = serde_json::to_value(&models) {
            state
                .intel_cache
                .put(
                    "gemini:models:v1".to_string(),
                    val,
                    Duration::from_secs(3600),
                )
                .await;
        }
    }
    Ok(models)
}

fn resolve_active_key(headers: &HeaderMap) -> (Option<String>, bool) {
    if let Some(hdr) = headers
        .get("X-Oxide-AI-Key")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return (Some(hdr.to_string()), false);
    }
    let env_key = std::env::var("GEMINI_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    (env_key, true)
}

pub async fn api_ai_status(State(state): State<AppState>) -> Json<serde_json::Value> {
    let env_key = std::env::var("GEMINI_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut default_model: Option<String> = None;
    if let Some(ref k) = env_key {
        if let Ok(models) = discover_live_gemini_models(&state, k, true).await {
            default_model = models.first().map(|m| m.id.clone());
        }
    }
    Json(serde_json::json!({
        "server_key_configured": env_key.is_some(),
        "default_model": default_model,
        "free_tier_only": true,
    }))
}

pub async fn api_ai_models(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Json<serde_json::Value> {
    let (key_opt, is_server_key) = resolve_active_key(&headers);
    let Some(key) = key_opt else {
        return Json(serde_json::json!({ "models": [], "configured": false }));
    };
    match discover_live_gemini_models(&state, &key, is_server_key).await {
        Ok(models) => Json(serde_json::json!({ "models": models, "configured": true })),
        Err(err) => Json(serde_json::json!({ "models": [], "configured": false, "error": err })),
    }
}

pub async fn api_ai_insight(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AiInsightRequest>,
) -> Response {
    let (key_opt, is_server_key) = resolve_active_key(&headers);
    let Some(key) = key_opt else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "no_ai_key_configured" })),
        )
            .into_response();
    };

    let scope = if req.scope.trim().is_empty() {
        "investor".to_string()
    } else {
        req.scope.trim().chars().take(32).collect()
    };
    let question: String = req.question.trim().chars().take(320).collect();
    let lang = normalize_ai_lang(&req.lang);
    let raw_ctx = serde_json::to_string(&req.context).unwrap_or_else(|_| "{}".to_string());
    let ctx_str = truncate_utf8(&raw_ctx, 18_000);

    let mut fnv: u64 = 0xcbf29ce484222325;
    for b in ctx_str.as_bytes() {
        fnv ^= *b as u64;
        fnv = fnv.wrapping_mul(0x100000001b3);
    }
    let cache_key = format!(
        "ai:v3:{lang}:{scope}:{}:{}:{:016x}",
        req.model.trim(),
        question,
        fnv
    );
    if is_server_key {
        if let Some(hit) = state.intel_cache.get(&cache_key).await {
            return (StatusCode::OK, Json(hit)).into_response();
        }
    }

    let Ok(models) = discover_live_gemini_models(&state, &key, is_server_key).await else {
        return (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": "gemini_model_discovery_failed" })),
        )
            .into_response();
    };
    if models.is_empty() {
        return (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": "no_compatible_gemini_models_discovered" })),
        )
            .into_response();
    }

    let chosen = models
        .iter()
        .find(|m| m.id == req.model.trim())
        .map(|m| m.id.clone())
        .unwrap_or_else(|| models[0].id.clone());

    let is_nl = scope == "screener_nl";
    let is_psych = scope == "psychology";
    let lang_directive = if lang == "zh" {
        " Write all prose fields (headline, executive_summary, key_drivers, risk_watchpoints, action_plan, summary, stance_badge, citation labels) in clear, idiomatic Simplified Chinese (简体中文). Keep ticker symbols, numeric values, ratios, and enum fields (stance_tone) exact."
    } else {
        ""
    };
    let (base_sys_text, schema) = if is_nl {
        (
            "You translate natural-language stock/ETF/crypto screener queries into structured numeric filter thresholds. Only set fields explicitly implied by the user query. Never use emojis.",
            serde_json::json!({
                "type": "OBJECT",
                "required": ["summary", "filters"],
                "properties": {
                    "summary": { "type": "STRING" },
                    "filters": {
                        "type": "OBJECT",
                        "properties": {
                            "universe": { "type": "STRING" },
                            "max_forward_pe": { "type": "NUMBER" },
                            "min_roe_pct": { "type": "NUMBER" },
                            "min_dividend_yield_pct": { "type": "NUMBER" },
                            "max_volatility_pct": { "type": "NUMBER" },
                            "min_rsi": { "type": "NUMBER" },
                            "max_rsi": { "type": "NUMBER" },
                            "min_hurst": { "type": "NUMBER" },
                            "max_hurst": { "type": "NUMBER" },
                            "min_return_20d_pct": { "type": "NUMBER" },
                            "min_return_60d_pct": { "type": "NUMBER" },
                            "regime": { "type": "STRING" },
                            "squeeze_only": { "type": "BOOLEAN" },
                            "actionable_only": { "type": "BOOLEAN" },
                            "sort_by": { "type": "STRING" },
                            "sort_dir": { "type": "STRING" }
                        }
                    }
                }
            }),
        )
    } else {
        (
            if is_psych {
                "You are an institutional behavioral finance & trading psychology coach. Diagnose strictly from the audited trade-history & behavioral metrics JSON; never invent figures. Zero emojis, constructive actionable guardrails, 4 to 6 exact citations."
            } else {
                "You are an institutional quantitative & buy-side equity research co-analyst. Use strictly figures present in the live JSON telemetry; never invent prices, ratios, or metrics. Zero emojis, crisp institutional prose, 4 to 6 exact citations."
            },
            serde_json::json!({
                "type": "OBJECT",
                "required": ["stance_badge", "stance_tone", "headline", "executive_summary", "key_drivers", "risk_watchpoints", "action_plan", "citations"],
                "properties": {
                    "stance_badge": { "type": "STRING" },
                    "stance_tone": { "type": "STRING", "enum": ["bullish", "neutral", "cautious", "bearish"] },
                    "headline": { "type": "STRING" },
                    "executive_summary": { "type": "STRING" },
                    "key_drivers": { "type": "ARRAY", "items": { "type": "STRING" } },
                    "risk_watchpoints": { "type": "ARRAY", "items": { "type": "STRING" } },
                    "action_plan": { "type": "STRING" },
                    "citations": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "required": ["label", "value"],
                            "properties": {
                                "label": { "type": "STRING" },
                                "value": { "type": "STRING" }
                            }
                        }
                    }
                }
            }),
        )
    };

    let sys_text = format!("{base_sys_text}{lang_directive}");

    let user_prompt = if is_nl {
        format!("Translate this screener query:\nQuery: \"{question}\"\nSample context: {ctx_str}")
    } else if !question.is_empty() {
        format!("Scope: {scope}\nAnalyst Question: \"{question}\"\nLive Telemetry JSON:\n{ctx_str}")
    } else {
        format!("Scope: {scope}\nProduce a grounded research synthesis.\nLive Telemetry JSON:\n{ctx_str}")
    };

    let url = format!("{GEMINI_API_BASE}/models/{chosen}:generateContent");
    let resp = state
        .http_client
        .post(&url)
        .header("x-goog-api-key", &key)
        .json(&serde_json::json!({
            "systemInstruction": { "parts": [{ "text": sys_text }] },
            "contents": [{ "role": "user", "parts": [{ "text": user_prompt }] }],
            "generationConfig": {
                "temperature": 0.2,
                "maxOutputTokens": if is_nl { 350 } else { 900 },
                "responseMimeType": "application/json",
                "responseSchema": schema
            }
        }))
        .timeout(Duration::from_secs(15))
        .send()
        .await;

    let Ok(r) = resp else {
        return (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": "gemini_upstream_timeout" })),
        )
            .into_response();
    };
    if !r.status().is_success() {
        return (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": format!("gemini_http_{}", r.status().as_u16()) })),
        )
            .into_response();
    }

    let Ok(raw_body) = r.json::<serde_json::Value>().await else {
        return (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": "gemini_invalid_payload" })),
        )
            .into_response();
    };
    let text = raw_body["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap_or("{}");
    let Ok(mut parsed) = serde_json::from_str::<serde_json::Value>(text) else {
        return (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": "gemini_invalid_schema_json" })),
        )
            .into_response();
    };

    if let Some(obj) = parsed.as_object_mut() {
        obj.insert("scope".to_string(), serde_json::json!(scope));
        obj.insert("model".to_string(), serde_json::json!(chosen));
        obj.insert(
            "generated_at".to_string(),
            serde_json::json!(chrono::Utc::now().to_rfc3339()),
        );
    }

    if is_server_key {
        state
            .intel_cache
            .put(cache_key, parsed.clone(), Duration::from_secs(1800))
            .await;
    }

    (StatusCode::OK, Json(parsed)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_truncate_utf8_handles_multibyte_chinese_safely() {
        let zh = "量化交易心理诊断报告与多因子估值分析".repeat(500);
        assert!(zh.len() > 18_000);
        let out = truncate_utf8(&zh, 18_000);
        assert!(out.len() <= 18_000);
        assert!(out.is_char_boundary(out.len()));
        assert!(zh.starts_with(&out));
    }

    #[test]
    fn test_normalize_ai_lang_and_model_scoring() {
        assert_eq!(normalize_ai_lang("zh"), "zh");
        assert_eq!(normalize_ai_lang("zh-CN"), "zh");
        assert_eq!(normalize_ai_lang("en-US"), "en");
        assert_eq!(normalize_ai_lang(""), "en");

        assert!(is_excluded_specialist_model("gemini-embedding-001"));
        assert!(!is_excluded_specialist_model("gemini-2.5-flash"));
        assert!(score_gemini_model("gemini-2.5-flash") > score_gemini_model("gemini-2.5-pro"));
        assert!(
            score_gemini_model("gemini-2.5-flash") > score_gemini_model("gemini-2.5-flash-preview")
        );
    }
}
