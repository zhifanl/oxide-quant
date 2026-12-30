use crate::market_provider::{fetch_live_spot_price, load_market_candles};
use crate::state::{sanitize_desk_id, AppState, DeskHandle, EnrichedBotSnapshot};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::HeaderMap,
    response::IntoResponse,
    Json,
};
use chrono::Utc;
use oxide_core::types::{
    ExecutionRiskConfig, LiveFeedMode, OpenPosition, StrategyId, StrategyParameters, TradeRecord,
};
use serde::Deserialize;
use std::sync::atomic::Ordering;
use std::sync::Arc;

#[derive(Debug, Default, Deserialize)]
pub struct DeskQuery {
    pub desk: Option<String>,
    pub symbol: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LiveControlRequest {
    pub action: String,
    pub desk_id: Option<String>,
    pub symbol: Option<String>,
    pub timeframe: Option<String>,
    pub strategy_id: Option<StrategyId>,
    pub feed_mode: Option<LiveFeedMode>,
    pub speed_multiplier: Option<u32>,
    pub autonomous_interval_ms: Option<u64>,
    pub twelve_data_key: Option<String>,
    pub params: Option<StrategyParameters>,
    pub risk: Option<ExecutionRiskConfig>,
    pub cloud_cash: Option<f64>,
    pub cloud_open_position: Option<OpenPosition>,
    pub cloud_trades: Option<Vec<TradeRecord>>,
    pub manual_side: Option<String>,
    pub manual_notional_usd: Option<f64>,
}

fn extract_desk_id(query: &DeskQuery, headers: &HeaderMap, body_desk: Option<&str>) -> String {
    let from_header = headers.get("X-Oxide-Desk").and_then(|v| v.to_str().ok());
    sanitize_desk_id(body_desk.or(query.desk.as_deref()).or(from_header))
}

pub async fn apply_desk_control(
    state: &AppState,
    desk: &Arc<DeskHandle>,
    req: LiveControlRequest,
) -> EnrichedBotSnapshot {
    if let Some(ms) = req.autonomous_interval_ms {
        desk.autonomous_interval_ms
            .store(ms.clamp(5_000, 300_000), Ordering::Relaxed);
    }

    match req.action.as_str() {
        "start" => {
            let mut guard = desk.broker.write().await;
            guard.running = true;
            let sname = guard.strategy_id.display_name().to_string();
            let sym = guard.symbol.clone();
            guard.push_log(
                "info",
                format!("Autonomous Paper Broker STARTED ({sname} on {sym})"),
            );
        }
        "pause" => {
            let mut guard = desk.broker.write().await;
            guard.running = false;
            guard.push_log("info", "Autonomous Paper Broker PAUSED".to_string());
        }
        "step" => {
            let (fm, sym) = {
                let guard = desk.broker.read().await;
                (guard.feed_mode, guard.symbol.clone())
            };
            if fm == LiveFeedMode::LiveExchangeQuote {
                let spot = fetch_live_spot_price(&state.http_client, &sym).await;
                let mut guard = desk.broker.write().await;
                match spot {
                    Ok(price) if price > 0.0 => {
                        guard.ingest_live_spot_tick(price, Utc::now().timestamp());
                    }
                    _ => guard.step_simulated(true),
                }
            } else {
                let mut guard = desk.broker.write().await;
                guard.step_simulated(true);
            }
        }
        "manual_order" => {
            let mut guard = desk.broker.write().await;
            let side = req.manual_side.as_deref().unwrap_or("buy");
            let notional = req.manual_notional_usd.unwrap_or(2000.0);
            if !guard.place_manual_order(side, notional) {
                guard.push_log(
                    "info",
                    format!("Manual {side} order skipped (position or cash check)"),
                );
            }
        }
        "flatten" => {
            let mut guard = desk.broker.write().await;
            if !guard.flatten_position() {
                guard.push_log("info", "Flatten requested — no open position".to_string());
            }
        }
        "restore_cloud" => {
            let mut guard = desk.broker.write().await;
            let cash = req.cloud_cash.unwrap_or(guard.risk.initial_capital);
            let trades = req.cloud_trades.unwrap_or_default();
            guard.restore_cloud_account(cash, req.cloud_open_position, trades);
        }
        "configure" | "reset" => {
            let (curr_sym, curr_tf) = {
                let guard = desk.broker.read().await;
                (guard.symbol.clone(), guard.timeframe.clone())
            };
            let next_sym = req
                .symbol
                .clone()
                .map(|s| s.trim().to_uppercase())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| curr_sym.clone());
            let next_tf = req.timeframe.clone().unwrap_or_else(|| curr_tf.clone());
            let need_reload = req.action == "reset" || next_sym != curr_sym || next_tf != curr_tf;

            let maybe_ds = if need_reload {
                Some(
                    load_market_candles(
                        &state.http_client,
                        &next_sym,
                        &next_tf,
                        200,
                        None,
                        req.twelve_data_key.as_deref(),
                    )
                    .await,
                )
            } else {
                None
            };

            let mut guard = desk.broker.write().await;
            let mut rebuild_indicators = false;
            if let Some(p) = req.params {
                guard.params = p;
                rebuild_indicators = true;
            }
            if let Some(mut r) = req.risk {
                r.initial_capital = r.initial_capital.max(100.0);
                guard.risk = r;
                rebuild_indicators = true;
            }
            if let Some(st) = req.strategy_id {
                if guard.strategy_id != st {
                    guard.strategy_id = st;
                    guard.push_log(
                        "info",
                        format!("Switched active strategy to {}", st.display_name()),
                    );
                }
            }
            if let Some(fm) = req.feed_mode {
                guard.feed_mode = fm;
            }
            if let Some(spd) = req.speed_multiplier {
                guard.speed_multiplier = spd.clamp(1, 20);
            }
            if let Some(ds) = maybe_ds {
                guard.reload_market(ds.symbol, ds.timeframe, ds.source, ds.candles);
            } else if rebuild_indicators && !guard.candles.is_empty() {
                guard.indicators = oxide_core::indicators::build_indicators(
                    &guard.candles,
                    &guard.params,
                    &guard.risk,
                );
            }
        }
        _ => {}
    }

    desk.broadcast_current().await
}

pub async fn api_live_status(
    State(state): State<AppState>,
    Query(query): Query<DeskQuery>,
    headers: HeaderMap,
) -> Json<EnrichedBotSnapshot> {
    let desk_id = extract_desk_id(&query, &headers, None);
    let desk = state
        .desks
        .get_or_create_with_symbol(Some(&desk_id), query.symbol.as_deref())
        .await;
    Json(desk.enriched_snapshot().await)
}

pub async fn api_live_control(
    State(state): State<AppState>,
    Query(query): Query<DeskQuery>,
    headers: HeaderMap,
    Json(req): Json<LiveControlRequest>,
) -> Json<EnrichedBotSnapshot> {
    let desk_id = extract_desk_id(&query, &headers, req.desk_id.as_deref());
    let init_sym = req.symbol.as_deref().or(query.symbol.as_deref());
    let desk = state
        .desks
        .get_or_create_with_symbol(Some(&desk_id), init_sym)
        .await;
    Json(apply_desk_control(&state, &desk, req).await)
}

pub async fn api_live_ws(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    Query(query): Query<DeskQuery>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let desk_id = extract_desk_id(&query, &headers, None);
    let init_symbol = query.symbol.clone();
    ws.protocols(["oxide-auth"])
        .max_message_size(64 * 1024)
        .max_frame_size(64 * 1024)
        .on_upgrade(move |socket| handle_desk_socket(socket, state, desk_id, init_symbol))
}

struct WsConnectionGuard {
    desk: Arc<DeskHandle>,
    state: AppState,
}

impl WsConnectionGuard {
    fn new(desk: Arc<DeskHandle>, state: AppState) -> Self {
        desk.ws_clients.fetch_add(1, Ordering::Relaxed);
        state
            .telemetry
            .active_websockets
            .fetch_add(1, Ordering::Relaxed);
        Self { desk, state }
    }
}

impl Drop for WsConnectionGuard {
    fn drop(&mut self) {
        self.desk.ws_clients.fetch_sub(1, Ordering::Relaxed);
        self.state
            .telemetry
            .active_websockets
            .fetch_sub(1, Ordering::Relaxed);
    }
}

async fn handle_desk_socket(
    mut socket: WebSocket,
    state: AppState,
    desk_id: String,
    initial_symbol: Option<String>,
) {
    let desk = state
        .desks
        .get_or_create_with_symbol(Some(&desk_id), initial_symbol.as_deref())
        .await;
    let _ws_guard = WsConnectionGuard::new(Arc::clone(&desk), state.clone());

    let mut rx = desk.tx.subscribe();

    // Send immediate initial snapshot on connect
    if let Ok(initial_msg) = serde_json::to_string(&serde_json::json!({
        "type": "snapshot",
        "snapshot": desk.enriched_snapshot().await,
        "server_ts": Utc::now().to_rfc3339(),
    })) {
        let _ = socket.send(Message::Text(initial_msg.into())).await;
    }

    loop {
        tokio::select! {
            bcast = rx.recv() => {
                match bcast {
                    Ok(payload) => {
                        if socket.send(Message::Text(payload.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
                            if val.get("action").and_then(|a| a.as_str()) == Some("ping") {
                                let pong = serde_json::json!({
                                    "type": "pong",
                                    "server_ts": Utc::now().to_rfc3339(),
                                }).to_string();
                                if socket.send(Message::Text(pong.into())).await.is_err() {
                                    break;
                                }
                                continue;
                            }
                            if let Ok(cmd) = serde_json::from_value::<LiveControlRequest>(val) {
                                apply_desk_control(&state, &desk, cmd).await;
                            }
                        }
                    }
                    Some(Ok(Message::Ping(p))) => {
                        if socket.send(Message::Pong(p)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }
}
