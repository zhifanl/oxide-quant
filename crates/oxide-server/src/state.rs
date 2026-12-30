use crate::market_provider::{fetch_live_spot_price, fetch_live_universe, load_market_candles};
use chrono::Utc;
use oxide_core::{
    broker::{LiveBotSnapshot, PaperBroker},
    stress_scenarios::default_seed_for,
    types::{ExecutionRiskConfig, LiveFeedMode, StrategyId, StrategyParameters},
};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, RwLock};

#[derive(Clone)]
pub struct AppState {
    pub http_client: reqwest::Client,
    pub desks: Arc<DeskRegistry>,
    pub intel_cache: Arc<TtlJsonCache>,
    pub telemetry: Arc<ServerTelemetry>,
}

pub struct ServerTelemetry {
    pub started_at: Instant,
    pub started_iso: String,
    pub total_requests: AtomicU64,
    pub api_requests: AtomicU64,
    pub api_errors: AtomicU64,
    pub cache_hits: AtomicU64,
    pub cache_misses: AtomicU64,
    pub active_websockets: AtomicUsize,
}

impl ServerTelemetry {
    pub fn new() -> Self {
        Self {
            started_at: Instant::now(),
            started_iso: Utc::now().to_rfc3339(),
            total_requests: AtomicU64::new(0),
            api_requests: AtomicU64::new(0),
            api_errors: AtomicU64::new(0),
            cache_hits: AtomicU64::new(0),
            cache_misses: AtomicU64::new(0),
            active_websockets: AtomicUsize::new(0),
        }
    }
}

struct CachedEntry {
    expires_at: Instant,
    payload: serde_json::Value,
}

pub struct TtlJsonCache {
    entries: RwLock<HashMap<String, CachedEntry>>,
}

impl TtlJsonCache {
    pub fn new() -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
        }
    }

    pub async fn get(&self, key: &str) -> Option<serde_json::Value> {
        let guard = self.entries.read().await;
        let item = guard.get(key)?;
        if Instant::now() < item.expires_at {
            Some(item.payload.clone())
        } else {
            None
        }
    }

    pub async fn put(&self, key: String, payload: serde_json::Value, ttl: Duration) {
        let mut guard = self.entries.write().await;
        let now = Instant::now();
        if guard.len() >= 512 {
            guard.retain(|_, v| v.expires_at > now);
            while guard.len() >= 512 {
                if let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, v)| v.expires_at)
                    .map(|(k, _)| k.clone())
                {
                    guard.remove(&oldest_key);
                } else {
                    break;
                }
            }
        }
        guard.insert(
            key,
            CachedEntry {
                expires_at: now + ttl,
                payload,
            },
        );
    }

    pub async fn len(&self) -> usize {
        self.entries.read().await.len()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DeskRuntimeTelemetry {
    pub desk_id: String,
    pub storage_backend: &'static str,
    pub autonomous_24_7: bool,
    pub autonomous_interval_ms: u64,
    pub autonomous_alarms_fired: u64,
    pub last_alarm_at: Option<String>,
    pub connected_websockets: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct EnrichedBotSnapshot {
    #[serde(flatten)]
    pub snapshot: LiveBotSnapshot,
    pub edge_durable_object: DeskRuntimeTelemetry,
}

pub struct DeskHandle {
    pub desk_id: String,
    pub broker: RwLock<PaperBroker>,
    pub autonomous_interval_ms: AtomicU64,
    pub autonomous_alarms_fired: AtomicU64,
    pub last_alarm_at: RwLock<Option<String>>,
    pub last_step_instant: RwLock<Instant>,
    pub ws_clients: AtomicUsize,
    pub tx: broadcast::Sender<String>,
}

impl DeskHandle {
    pub async fn enriched_snapshot(&self) -> EnrichedBotSnapshot {
        let snap = self.broker.read().await.snapshot();
        let running = snap.running;
        let last_alarm_at = self.last_alarm_at.read().await.clone();
        EnrichedBotSnapshot {
            snapshot: snap,
            edge_durable_object: DeskRuntimeTelemetry {
                desk_id: self.desk_id.clone(),
                storage_backend: "native-desk-actor",
                autonomous_24_7: running,
                autonomous_interval_ms: self.autonomous_interval_ms.load(Ordering::Relaxed),
                autonomous_alarms_fired: self.autonomous_alarms_fired.load(Ordering::Relaxed),
                last_alarm_at,
                connected_websockets: self.ws_clients.load(Ordering::Relaxed),
            },
        }
    }

    pub async fn broadcast_current(&self) -> EnrichedBotSnapshot {
        let enriched = self.enriched_snapshot().await;
        if self.tx.receiver_count() > 0 {
            if let Ok(msg) = serde_json::to_string(&serde_json::json!({
                "type": "snapshot",
                "snapshot": enriched,
                "server_ts": Utc::now().to_rfc3339(),
            })) {
                let _ = self.tx.send(msg);
            }
        }
        enriched
    }
}

pub struct DeskRegistry {
    desks: RwLock<HashMap<String, Arc<DeskHandle>>>,
    default_symbol: String,
    client: reqwest::Client,
}

pub fn sanitize_desk_id(raw: Option<&str>) -> String {
    let cleaned: String = raw
        .unwrap_or("default")
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

impl DeskRegistry {
    pub async fn new(client: reqwest::Client) -> Arc<Self> {
        let live_universe = fetch_live_universe(&client).await;
        let default_symbol = live_universe
            .default_watchlist
            .first()
            .cloned()
            .or_else(|| live_universe.instruments.first().map(|i| i.symbol.clone()))
            .unwrap_or_else(|| "STRESS-REGIME".to_string());

        let reg = Arc::new(Self {
            desks: RwLock::new(HashMap::new()),
            default_symbol,
            client,
        });
        Self::spawn_supervisor(Arc::clone(&reg));
        reg
    }

    pub async fn active_desk_count(&self) -> usize {
        self.desks.read().await.len()
    }

    pub async fn get_or_create(&self, raw_id: Option<&str>) -> Arc<DeskHandle> {
        self.get_or_create_with_symbol(raw_id, None).await
    }

    pub async fn get_or_create_with_symbol(
        &self,
        raw_id: Option<&str>,
        initial_symbol: Option<&str>,
    ) -> Arc<DeskHandle> {
        let desk_id = sanitize_desk_id(raw_id);
        if let Some(existing) = self.desks.read().await.get(&desk_id).cloned() {
            return existing;
        }

        let clean_sym = initial_symbol
            .map(str::trim)
            .filter(|s| {
                !s.is_empty()
                    && s.len() <= 16
                    && s.chars()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '^' | '='))
            })
            .map(|s| s.to_ascii_uppercase())
            .unwrap_or_else(|| self.default_symbol.clone());

        let init_ds = load_market_candles(&self.client, &clean_sym, "1h", 200, None, None).await;
        let broker = PaperBroker::new(
            init_ds.symbol,
            init_ds.timeframe,
            init_ds.source,
            init_ds.candles,
            StrategyId::RegimeEnsemble,
            StrategyParameters::default(),
            ExecutionRiskConfig::default(),
            default_seed_for(&clean_sym, "1h"),
        );

        let (tx, _) = broadcast::channel(64);
        let handle = Arc::new(DeskHandle {
            desk_id: desk_id.clone(),
            broker: RwLock::new(broker),
            autonomous_interval_ms: AtomicU64::new(15_000),
            autonomous_alarms_fired: AtomicU64::new(0),
            last_alarm_at: RwLock::new(None),
            last_step_instant: RwLock::new(Instant::now()),
            ws_clients: AtomicUsize::new(0),
            tx,
        });

        let mut guard = self.desks.write().await;
        if !guard.contains_key(&desk_id) && guard.len() >= 64 {
            // Evict an idle (non-running, 0-websocket) desk before inserting a new one
            let evict_candidate = guard
                .keys()
                .find(|k| {
                    *k != "default"
                        && guard
                            .get(*k)
                            .map(|h| h.ws_clients.load(Ordering::Relaxed) == 0)
                            .unwrap_or(false)
                })
                .cloned();
            if let Some(victim) = evict_candidate {
                guard.remove(&victim);
            }
        }
        guard
            .entry(desk_id)
            .or_insert_with(|| Arc::clone(&handle))
            .clone()
    }

    fn spawn_supervisor(reg: Arc<Self>) {
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(300));
            loop {
                ticker.tick().await;
                let handles: Vec<Arc<DeskHandle>> =
                    reg.desks.read().await.values().cloned().collect();

                for desk in handles {
                    let client = reg.client.clone();
                    tokio::spawn(async move {
                        let (running, feed_mode, speed, symbol) = {
                            let guard = desk.broker.read().await;
                            (
                                guard.running,
                                guard.feed_mode,
                                guard.speed_multiplier.clamp(1, 20),
                                guard.symbol.clone(),
                            )
                        };
                        if !running {
                            return;
                        }

                        let has_ws = desk.ws_clients.load(Ordering::Relaxed) > 0;
                        let auto_ms = desk.autonomous_interval_ms.load(Ordering::Relaxed);
                        let target_delay_ms = match feed_mode {
                            LiveFeedMode::SimulatedTicks if has_ws => {
                                (2400 / speed as u64).max(350)
                            }
                            LiveFeedMode::LiveExchangeQuote if has_ws => auto_ms.min(5_000),
                            _ => auto_ms,
                        };

                        let elapsed = desk.last_step_instant.read().await.elapsed();
                        if elapsed < Duration::from_millis(target_delay_ms) {
                            return;
                        }

                        *desk.last_step_instant.write().await = Instant::now();

                        match feed_mode {
                            LiveFeedMode::SimulatedTicks => {
                                let mut guard = desk.broker.write().await;
                                if guard.running {
                                    guard.step_simulated(false);
                                }
                            }
                            LiveFeedMode::LiveExchangeQuote => {
                                let spot = fetch_live_spot_price(&client, &symbol).await;
                                let mut guard = desk.broker.write().await;
                                if guard.running {
                                    match spot {
                                        Ok(price) if price > 0.0 => {
                                            guard.ingest_live_spot_tick(
                                                price,
                                                Utc::now().timestamp(),
                                            );
                                        }
                                        _ => {
                                            guard.step_simulated(false);
                                        }
                                    }
                                }
                            }
                        }

                        desk.autonomous_alarms_fired.fetch_add(1, Ordering::Relaxed);
                        *desk.last_alarm_at.write().await = Some(Utc::now().to_rfc3339());
                        desk.broadcast_current().await;
                    });
                }
            }
        });
    }

    #[cfg(test)]
    pub fn new_for_test(client: reqwest::Client) -> Arc<Self> {
        Arc::new(Self {
            desks: RwLock::new(HashMap::new()),
            default_symbol: "STRESS-REGIME".to_string(),
            client,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sanitize_desk_id_strips_unsafe_chars_and_bounds_length() {
        assert_eq!(sanitize_desk_id(None), "default");
        assert_eq!(sanitize_desk_id(Some("   ")), "default");
        assert_eq!(sanitize_desk_id(Some("../etc/passwd")), "etcpasswd");
        assert_eq!(sanitize_desk_id(Some("desk_abc-123")), "desk_abc-123");
        let long_id = "a".repeat(120);
        assert_eq!(sanitize_desk_id(Some(&long_id)).len(), 64);
    }

    #[tokio::test]
    async fn test_ttl_json_cache_hit_expiry_and_capacity_cap() {
        let cache = TtlJsonCache::new();
        cache
            .put(
                "k1".into(),
                serde_json::json!({"ok": 1}),
                Duration::from_secs(60),
            )
            .await;
        assert_eq!(cache.get("k1").await, Some(serde_json::json!({"ok": 1})));

        cache
            .put(
                "expired".into(),
                serde_json::json!(true),
                Duration::from_nanos(1),
            )
            .await;
        tokio::time::sleep(Duration::from_millis(5)).await;
        assert_eq!(cache.get("expired").await, None);

        for i in 0..540 {
            cache
                .put(
                    format!("bulk_{i}"),
                    serde_json::json!(i),
                    Duration::from_secs(60),
                )
                .await;
        }
        assert!(cache.len().await <= 512);
    }
}
