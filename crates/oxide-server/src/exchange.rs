use chrono::{Duration, Utc};
use oxide_core::{
    domain::Candle,
    synthetic::{default_seed_for, generate_synthetic_candles, timeframe_to_seconds},
};
use serde::Deserialize;
use std::time::Duration as StdDuration;

#[derive(Debug, Clone)]
pub struct MarketDataset {
    pub symbol: String,
    pub timeframe: String,
    pub source: String,
    pub candles: Vec<Candle>,
}

pub async fn load_market_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
    seed: Option<u64>,
) -> MarketDataset {
    let limit = limit.clamp(160, 600);
    let upper = symbol.to_uppercase();
    let now_ts = Utc::now().timestamp();

    if upper.starts_with("QUANT-") {
        let actual_seed = seed.unwrap_or_else(|| default_seed_for(&upper, timeframe));
        let candles = generate_synthetic_candles(&upper, timeframe, limit, actual_seed, now_ts);
        return MarketDataset {
            symbol: upper,
            timeframe: timeframe.to_string(),
            source: format!("Markov Multi-Regime Simulator (seed #{actual_seed})"),
            candles,
        };
    }

    match fetch_coinbase_candles(client, &upper, timeframe, limit).await {
        Ok(candles) if candles.len() >= 120 => MarketDataset {
            symbol: upper,
            timeframe: timeframe.to_string(),
            source: "Coinbase Exchange Live Historical Feed".to_string(),
            candles,
        },
        _ => {
            let actual_seed = seed.unwrap_or_else(|| default_seed_for(&upper, timeframe));
            let candles = generate_synthetic_candles(&upper, timeframe, limit, actual_seed, now_ts);
            MarketDataset {
                symbol: upper,
                timeframe: timeframe.to_string(),
                source: format!(
                    "Calibrated Market Simulator (offline fallback, seed #{actual_seed})"
                ),
                candles,
            }
        }
    }
}

async fn fetch_coinbase_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
) -> Result<Vec<Candle>, String> {
    let granularity = timeframe_to_seconds(timeframe);
    let now = Utc::now();
    let mut all_rows: Vec<[f64; 6]> = Vec::with_capacity(limit);

    let batches = limit.div_ceil(300).clamp(1, 2);
    for b in 0..batches {
        let batch_end = now - Duration::seconds(granularity * 300 * b as i64);
        let batch_start = batch_end - Duration::seconds(granularity * 300);
        let url = format!(
            "https://api.exchange.coinbase.com/products/{symbol}/candles?granularity={granularity}&start={}&end={}",
            batch_start.to_rfc3339(),
            batch_end.to_rfc3339()
        );

        let resp = client
            .get(&url)
            .header("User-Agent", "OxideQuant-Rust-Engine/0.2")
            .timeout(StdDuration::from_secs(6))
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status()));
        }

        let rows: Vec<[f64; 6]> = resp.json().await.map_err(|e| e.to_string())?;
        all_rows.extend(rows);
    }

    let mut candles: Vec<Candle> = all_rows
        .into_iter()
        .map(|r| Candle {
            timestamp: r[0] as i64,
            low: r[1],
            high: r[2],
            open: r[3],
            close: r[4],
            volume: r[5],
        })
        .collect();

    candles.sort_by_key(|c| c.timestamp);
    candles.dedup_by_key(|c| c.timestamp);
    if candles.len() > limit {
        candles = candles.split_off(candles.len() - limit);
    }
    Ok(candles)
}

#[derive(Deserialize)]
struct CoinbaseTicker {
    price: String,
}

pub async fn fetch_live_spot_price(client: &reqwest::Client, symbol: &str) -> Result<f64, String> {
    let url = format!(
        "https://api.exchange.coinbase.com/products/{}/ticker",
        symbol.to_uppercase()
    );
    let resp = client
        .get(&url)
        .header("User-Agent", "OxideQuant-Rust-Engine/0.2")
        .timeout(StdDuration::from_secs(4))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let ticker: CoinbaseTicker = resp.json().await.map_err(|e| e.to_string())?;
    ticker.price.parse::<f64>().map_err(|e| e.to_string())
}
