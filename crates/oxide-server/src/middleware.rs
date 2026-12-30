use crate::state::AppState;
use axum::{
    body::Body,
    extract::State,
    http::{HeaderValue, Request},
    middleware::Next,
    response::Response,
};
use std::sync::atomic::Ordering;
use std::time::Instant;

const CSP_POLICY: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https:; frame-src https://challenges.cloudflare.com; connect-src 'self' ws: wss: https://oxide-quant.zhifanli2000.workers.dev https://ocelzaeagahhwmreothi.supabase.co wss://ocelzaeagahhwmreothi.supabase.co https://challenges.cloudflare.com https://generativelanguage.googleapis.com https://quote.cnbc.com https://ts-api.cnbc.com https://symlookup.cnbc.com https://api.queryly.com https://api.rss2json.com https://data-api.binance.vision https://api.exchange.coinbase.com https://api.coinbase.com https://api.twelvedata.com https://www.bankofcanada.ca; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

pub async fn security_and_telemetry_middleware(
    State(state): State<AppState>,
    req: Request<Body>,
    next: Next,
) -> Response {
    let start = Instant::now();
    let is_api = req.uri().path().starts_with("/api/");
    state
        .telemetry
        .total_requests
        .fetch_add(1, Ordering::Relaxed);
    if is_api {
        state.telemetry.api_requests.fetch_add(1, Ordering::Relaxed);
    }

    let mut resp = next.run(req).await;
    if is_api && resp.status().is_server_error() {
        state.telemetry.api_errors.fetch_add(1, Ordering::Relaxed);
    }

    let elapsed_us = start.elapsed().as_micros();
    let headers = resp.headers_mut();
    headers.insert(
        "X-Content-Type-Options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("X-Frame-Options", HeaderValue::from_static("DENY"));
    headers.insert(
        "Referrer-Policy",
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        "Permissions-Policy",
        HeaderValue::from_static("camera=(), microphone=(), geolocation=(), payment=()"),
    );
    headers.insert(
        "Strict-Transport-Security",
        HeaderValue::from_static("max-age=63072000; includeSubDomains; preload"),
    );
    headers.insert(
        "Content-Security-Policy",
        HeaderValue::from_static(CSP_POLICY),
    );
    headers.insert(
        "X-Oxide-Engine",
        HeaderValue::from_static("oxide-server-rust-tokio"),
    );
    if let Ok(hv) = HeaderValue::from_str(&elapsed_us.to_string()) {
        headers.insert("X-Response-Time-Us", hv);
    }
    resp
}
