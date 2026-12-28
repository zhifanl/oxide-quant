use crate::domain::Candle;
use chrono::{Duration, Utc};
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde::Deserialize;
use std::time::Duration as StdDuration;

#[derive(Debug, Clone)]
pub struct MarketDataset {
    pub symbol: String,
    pub timeframe: String,
    pub source: String,
    pub candles: Vec<Candle>,
}

pub fn timeframe_to_seconds(timeframe: &str) -> i64 {
    match timeframe {
        "15m" => 900,
        "1h" => 3600,
        "6h" | "4h" => 21_600,
        "1d" => 86_400,
        _ => 3600,
    }
}

/// Fetch historical candles for a symbol.
/// - For `QUANT-*` symbols, generates deterministic multi-regime institutional benchmark data.
/// - For real exchange pairs (`BTC-USD`, `ETH-USD`, `SOL-USD`), queries Coinbase Exchange's
///   public REST API and gracefully falls back to calibrated synthetic data if offline.
pub async fn load_market_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
    seed: Option<u64>,
) -> MarketDataset {
    let limit = limit.clamp(160, 600);
    let upper = symbol.to_uppercase();

    if upper.starts_with("QUANT-") {
        let actual_seed = seed.unwrap_or_else(|| default_seed_for(&upper, timeframe));
        let candles = generate_synthetic_candles(&upper, timeframe, limit, actual_seed);
        return MarketDataset {
            symbol: upper,
            timeframe: timeframe.to_string(),
            source: format!("Markov Multi-Regime Simulator (seed #{})", actual_seed),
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
            let candles = generate_synthetic_candles(&upper, timeframe, limit, actual_seed);
            MarketDataset {
                symbol: upper,
                timeframe: timeframe.to_string(),
                source: format!("Calibrated Market Simulator (offline fallback, seed #{})", actual_seed),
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

    // Coinbase returns up to 300 candles per request: [time, low, high, open, close, volume]
    let batches = ((limit + 299) / 300).clamp(1, 2);
    for b in 0..batches {
        let batch_end = now - Duration::seconds(granularity * 300 * b as i64);
        let batch_start = batch_end - Duration::seconds(granularity * 300);
        let url = format!(
            "https://api.exchange.coinbase.com/products/{}/candles?granularity={}&start={}&end={}",
            symbol,
            granularity,
            batch_start.to_rfc3339(),
            batch_end.to_rfc3339()
        );

        let resp = client
            .get(&url)
            .header("User-Agent", "OxideQuant-Rust-Engine/0.1")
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
    volume: Option<String>,
}

/// Fetch live spot price from Coinbase Exchange public ticker endpoint.
pub async fn fetch_live_spot_price(
    client: &reqwest::Client,
    symbol: &str,
) -> Result<(f64, f64), String> {
    let url = format!(
        "https://api.exchange.coinbase.com/products/{}/ticker",
        symbol.to_uppercase()
    );
    let resp = client
        .get(&url)
        .header("User-Agent", "OxideQuant-Rust-Engine/0.1")
        .timeout(StdDuration::from_secs(4))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let ticker: CoinbaseTicker = resp.json().await.map_err(|e| e.to_string())?;
    let price: f64 = ticker.price.parse().map_err(|e: std::num::ParseFloatError| e.to_string())?;
    let vol: f64 = ticker
        .volume
        .and_then(|v| v.parse().ok())
        .unwrap_or(100.0);
    Ok((price, vol))
}

fn default_seed_for(symbol: &str, timeframe: &str) -> u64 {
    let mut hash = 1469598103934665603_u64;
    for b in symbol.bytes().chain(timeframe.bytes()) {
        hash ^= b as u64;
        hash = hash.wrapping_mul(1099511628211);
    }
    hash
}

/// Markov Regime-Switching OHLCV generator producing realistic market phases:
/// - Bull momentum runs (tests trend-following & breakouts)
/// - Sideways mean-reverting ranges (tests Bollinger + RSI reversion)
/// - Volatility pullbacks & accumulation squeezes (tests macro filters & ATR stops)
pub fn generate_synthetic_candles(
    symbol: &str,
    timeframe: &str,
    count: usize,
    seed: u64,
) -> Vec<Candle> {
    let mut rng = StdRng::seed_from_u64(seed);
    let step_secs = timeframe_to_seconds(timeframe);
    let now_ts = (Utc::now().timestamp() / step_secs) * step_secs;
    let start_ts = now_ts - (count as i64) * step_secs;

    let mut price = match symbol {
        "BTC-USD" => 64_500.0,
        "ETH-USD" => 3_250.0,
        "SOL-USD" => 155.0,
        "QUANT-TREND" => 1_000.0,
        "QUANT-RANGE" => 500.0,
        _ => 1_200.0,
    };

    // Phases: 0 = Bull Trend, 1 = Sideways Mean-Reverting Range, 2 = Sharp Correction, 3 = Breakout Rally
    let mut phase: u8 = match symbol {
        "QUANT-TREND" => 0,
        "QUANT-RANGE" => 1,
        _ => 1,
    };
    let mut phase_anchor = price;
    let mut bars_in_phase = 0_usize;
    let mut prev_ret = 0.0_f64;

    let mut candles = Vec::with_capacity(count);

    for i in 0..count {
        bars_in_phase += 1;

        // Regime transition logic
        let min_phase_len = match symbol {
            "QUANT-TREND" => 75,
            "QUANT-RANGE" => 90,
            _ => 55,
        };
        if bars_in_phase >= min_phase_len && rng.gen_bool(0.045) {
            phase = match symbol {
                "QUANT-TREND" => {
                    if phase == 0 { 2 } else { 0 }
                }
                "QUANT-RANGE" => 1,
                _ => (phase + 1 + rng.gen_range(0..2)) % 4,
            };
            phase_anchor = price;
            bars_in_phase = 0;
        }

        // Standard normal shock via Box-Muller
        let u1 = rng.gen::<f64>().clamp(1e-7, 1.0 - 1e-7);
        let u2 = rng.gen::<f64>();
        let z = (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos();

        let (drift, vol, autocorr) = match phase {
            0 => (0.0022, 0.0085, 0.22), // Steady Bull Trend
            1 => {
                // Ornstein-Uhlenbeck pull toward phase_anchor
                let pull = ((phase_anchor - price) / phase_anchor) * 0.14;
                (pull, 0.0105, -0.18)
            }
            2 => (-0.0026, 0.0135, 0.15), // Bear Correction / Volatility Flush
            _ => (0.0034, 0.0110, 0.26),  // Momentum Breakout Rally
        };

        let ret = drift + autocorr * prev_ret + vol * z;
        prev_ret = ret;

        let open = price;
        let close = (open * (1.0 + ret)).max(open * 0.1);
        let intrabar_wick = open * vol * (0.45 + rng.gen::<f64>() * 0.95);
        let high = open.max(close) + intrabar_wick * (0.4 + rng.gen::<f64>() * 0.8);
        let low = (open.min(close) - intrabar_wick * (0.4 + rng.gen::<f64>() * 0.8)).max(0.01);
        let volume = (1_000.0 + (ret.abs() / vol.max(1e-6)) * 850.0) * (0.7 + rng.gen::<f64>() * 0.6);

        price = close;
        candles.push(Candle {
            timestamp: start_ts + (i as i64) * step_secs,
            open: round4(open),
            high: round4(high),
            low: round4(low),
            close: round4(close),
            volume: round4(volume),
        });
    }

    candles
}

/// Generate the next realistic tick update for the live paper-trading simulator.
pub fn step_simulated_tick(last_candle: &Candle, new_bar: bool, timeframe_secs: i64) -> Candle {
    let mut rng = rand::thread_rng();
    let u1 = rng.gen::<f64>().clamp(1e-7, 1.0 - 1e-7);
    let u2 = rng.gen::<f64>();
    let z = (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos();

    let shock = 0.0004 + 0.0042 * z;
    let next_price = (last_candle.close * (1.0 + shock)).max(0.05);

    if new_bar {
        let open = last_candle.close;
        let wick = open * 0.0025 * rng.gen::<f64>();
        Candle {
            timestamp: last_candle.timestamp + timeframe_secs,
            open: round4(open),
            high: round4(open.max(next_price) + wick),
            low: round4((open.min(next_price) - wick).max(0.01)),
            close: round4(next_price),
            volume: round4(180.0 + rng.gen::<f64>() * 240.0),
        }
    } else {
        Candle {
            timestamp: last_candle.timestamp,
            open: last_candle.open,
            high: round4(last_candle.high.max(next_price)),
            low: round4(last_candle.low.min(next_price)),
            close: round4(next_price),
            volume: round4(last_candle.volume + 65.0 + rng.gen::<f64>() * 120.0),
        }
    }
}

fn round4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}
