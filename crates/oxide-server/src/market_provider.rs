use chrono::{Duration, Utc};
use oxide_core::{
    catalog::infer_sector_for_symbol,
    stress_scenarios::{default_seed_for, generate_stress_scenario_candles, timeframe_to_seconds},
    types::{AssetSector, Candle},
};
use serde::Deserialize;
use std::collections::HashMap;
use std::time::Duration as StdDuration;

const REAL_SNAPSHOTS_EMBED: &str = include_str!("../../../web/data/real_snapshots.json");

#[derive(Debug, Clone)]
pub struct MarketDataset {
    pub symbol: String,
    pub timeframe: String,
    pub source: String,
    pub candles: Vec<Candle>,
}

/// Multi-provider zero-pipeline real market data loader:
/// 1. Controlled stress scenarios (`STRESS-*`) -> deterministic stress generator.
/// 2. Digital Assets (`BTC-USD`, `ETH-USD`, `SOL-USD`, `*-USD`) -> Binance Vision Global CDN -> Coinbase Exchange -> Real Snapshot.
/// 3. US Equities & Sector ETFs (`SPY`, `MSFT`, `NVDA`, `LLY`, `UNH`, `COST`, or any custom ticker) ->
///    Optional Twelve Data BYOK -> CNBC Harmony Split/Dividend-Adjusted Feed -> Real Snapshot.
pub async fn load_market_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
    seed: Option<u64>,
    twelve_data_key: Option<&str>,
) -> MarketDataset {
    let limit = limit.clamp(120, 750);
    let upper = symbol.trim().to_uppercase();
    let now_ts = Utc::now().timestamp();
    let sector = infer_sector_for_symbol(&upper);

    if sector == AssetSector::StressScenario {
        let actual_seed = seed.unwrap_or_else(|| default_seed_for(&upper, timeframe));
        let candles =
            generate_stress_scenario_candles(&upper, timeframe, limit, actual_seed, now_ts);
        return MarketDataset {
            symbol: upper,
            timeframe: timeframe.to_string(),
            source: format!("Controlled Multi-Regime Stress Scenario (seed #{actual_seed})"),
            candles,
        };
    }

    if sector == AssetSector::CryptoSpot {
        if let Ok(candles) = fetch_binance_vision_candles(client, &upper, timeframe, limit).await {
            if candles.len() >= 80 {
                return MarketDataset {
                    symbol: upper,
                    timeframe: timeframe.to_string(),
                    source: "Binance Vision Public Market Data CDN (Live)".to_string(),
                    candles,
                };
            }
        }
        if let Ok(candles) = fetch_coinbase_candles(client, &upper, timeframe, limit).await {
            if candles.len() >= 80 {
                return MarketDataset {
                    symbol: upper,
                    timeframe: timeframe.to_string(),
                    source: "Coinbase Exchange Public Feed (Live)".to_string(),
                    candles,
                };
            }
        }
    } else {
        let api_key = twelve_data_key
            .map(str::trim)
            .filter(|k| !k.is_empty())
            .map(String::from)
            .or_else(|| std::env::var("TWELVE_DATA_API_KEY").ok());

        if let Some(key) = api_key.as_deref() {
            if let Ok(candles) =
                fetch_twelve_data_candles(client, &upper, timeframe, limit, key).await
            {
                if candles.len() >= 80 {
                    return MarketDataset {
                        symbol: upper,
                        timeframe: timeframe.to_string(),
                        source: "Twelve Data API (Live Adjusted Bars)".to_string(),
                        candles,
                    };
                }
            }
        }

        if let Ok((company, candles)) =
            fetch_cnbc_adjusted_equity_candles(client, &upper, timeframe, limit).await
        {
            if candles.len() >= 60 {
                let label = if company.is_empty() {
                    "Live Split/Dividend-Adjusted Equities Feed".to_string()
                } else {
                    format!("{company} · Live Adjusted Equities Feed")
                };
                return MarketDataset {
                    symbol: upper,
                    timeframe: timeframe.to_string(),
                    source: label,
                    candles,
                };
            }
        }
    }

    // Fallback to genuine bundled real historical snapshot (never fake data for real symbols)
    if let Some(candles) = load_bundled_real_snapshot(&upper, limit) {
        return MarketDataset {
            symbol: upper,
            timeframe: "1d".to_string(),
            source: "Bundled Verified Historical Market Snapshot (Adjusted Daily)".to_string(),
            candles,
        };
    }

    // Last-resort fallback only for unknown custom tickers when offline
    let actual_seed = seed.unwrap_or_else(|| default_seed_for(&upper, timeframe));
    let candles = generate_stress_scenario_candles(&upper, timeframe, limit, actual_seed, now_ts);
    MarketDataset {
        symbol: upper,
        timeframe: timeframe.to_string(),
        source: "Offline Fallback Stress Series (Ticker Unreachable)".to_string(),
        candles,
    }
}

#[derive(Deserialize)]
struct CnbcRoot {
    #[serde(rename = "barData")]
    bar_data: Option<CnbcBarData>,
}

#[derive(Deserialize)]
struct CnbcBarData {
    #[serde(rename = "companyName")]
    company_name: Option<String>,
    #[serde(rename = "priceBars", default)]
    price_bars: Vec<CnbcPriceBar>,
}

#[derive(Deserialize)]
struct CnbcPriceBar {
    open: Option<String>,
    high: Option<String>,
    low: Option<String>,
    close: Option<String>,
    volume: Option<serde_json::Value>,
    #[serde(rename = "tradeTimeinMills")]
    trade_time_ms: Option<serde_json::Value>,
}

async fn fetch_cnbc_adjusted_equity_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
) -> Result<(String, Vec<Candle>), String> {
    let now = Utc::now();
    let (interval, lookback_days) = match timeframe {
        "15m" => ("15M", 35_i64),
        "1h" => ("60M", 130_i64),
        _ => ("1D", ((limit as i64) * 370 / 240).max(540)),
    };
    let start = (now - Duration::days(lookback_days)).format("%Y%m%d000000");
    let end = (now + Duration::days(1)).format("%Y%m%d235959");

    let url = format!(
        "https://ts-api.cnbc.com/harmony/app/bars/{symbol}/{interval}/{start}/{end}/adjusted/EST5EDT.json"
    );

    let resp = client
        .get(&url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/124 Safari/537.36",
        )
        .timeout(StdDuration::from_secs(8))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }

    let root: CnbcRoot = resp.json().await.map_err(|e| e.to_string())?;
    let bd = root.bar_data.ok_or_else(|| "Missing barData".to_string())?;
    let company = bd.company_name.unwrap_or_default();

    let mut candles: Vec<Candle> = bd
        .price_bars
        .into_iter()
        .filter_map(|b| {
            let open = b.open?.parse::<f64>().ok()?;
            let high = b.high?.parse::<f64>().ok()?;
            let low = b.low?.parse::<f64>().ok()?;
            let close = b.close?.parse::<f64>().ok()?;
            if close <= 0.0 || open <= 0.0 {
                return None;
            }
            let ts_ms = match b.trade_time_ms? {
                serde_json::Value::Number(n) => n.as_i64()?,
                serde_json::Value::String(s) => s.parse::<i64>().ok()?,
                _ => return None,
            };
            let volume = match b.volume {
                Some(serde_json::Value::Number(n)) => n.as_f64().unwrap_or(0.0),
                Some(serde_json::Value::String(s)) => s.parse::<f64>().unwrap_or(0.0),
                _ => 0.0,
            };
            Some(Candle {
                timestamp: ts_ms / 1000,
                open,
                high: high.max(open).max(close),
                low: low.min(open).min(close),
                close,
                volume: volume.max(0.0),
            })
        })
        .collect();

    candles.sort_by_key(|c| c.timestamp);
    candles.dedup_by_key(|c| c.timestamp);
    if candles.len() > limit {
        candles = candles.split_off(candles.len() - limit);
    }
    Ok((company, candles))
}

async fn fetch_binance_vision_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
) -> Result<Vec<Candle>, String> {
    let pair = to_binance_pair(symbol);
    let interval = match timeframe {
        "15m" => "15m",
        "1h" => "1h",
        "4h" | "6h" => "4h",
        _ => "1d",
    };
    let url = format!(
        "https://data-api.binance.vision/api/v3/klines?symbol={pair}&interval={interval}&limit={}",
        limit.min(1000)
    );

    let resp = client
        .get(&url)
        .timeout(StdDuration::from_secs(6))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }

    let rows: Vec<Vec<serde_json::Value>> = resp.json().await.map_err(|e| e.to_string())?;
    let mut candles: Vec<Candle> = rows
        .into_iter()
        .filter_map(|r| {
            if r.len() < 6 {
                return None;
            }
            let ts_ms = r[0].as_i64()?;
            let open = r[1].as_str()?.parse::<f64>().ok()?;
            let high = r[2].as_str()?.parse::<f64>().ok()?;
            let low = r[3].as_str()?.parse::<f64>().ok()?;
            let close = r[4].as_str()?.parse::<f64>().ok()?;
            let volume = r[5].as_str()?.parse::<f64>().ok()?;
            Some(Candle {
                timestamp: ts_ms / 1000,
                open,
                high,
                low,
                close,
                volume,
            })
        })
        .collect();

    candles.sort_by_key(|c| c.timestamp);
    candles.dedup_by_key(|c| c.timestamp);
    Ok(candles)
}

fn to_binance_pair(symbol: &str) -> String {
    if let Some(base) = symbol.strip_suffix("-USD") {
        format!("{base}USDT")
    } else {
        symbol.replace('-', "")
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
            .header("User-Agent", "OxideQuant-Rust-Engine/1.0")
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
struct TwelveDataResponse {
    values: Option<Vec<TwelveDataBar>>,
}

#[derive(Deserialize)]
struct TwelveDataBar {
    datetime: String,
    open: String,
    high: String,
    low: String,
    close: String,
    volume: Option<String>,
}

async fn fetch_twelve_data_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
    api_key: &str,
) -> Result<Vec<Candle>, String> {
    let interval = match timeframe {
        "15m" => "15min",
        "1h" => "1h",
        "4h" | "6h" => "4h",
        _ => "1day",
    };
    let url = format!(
        "https://api.twelvedata.com/time_series?symbol={symbol}&interval={interval}&outputsize={limit}&apikey={api_key}"
    );
    let resp = client
        .get(&url)
        .timeout(StdDuration::from_secs(7))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let parsed: TwelveDataResponse = resp.json().await.map_err(|e| e.to_string())?;
    let vals = parsed.values.ok_or_else(|| "No values".to_string())?;

    let mut candles: Vec<Candle> = vals
        .into_iter()
        .filter_map(|v| {
            let ts = parse_twelve_datetime(&v.datetime)?;
            Some(Candle {
                timestamp: ts,
                open: v.open.parse().ok()?,
                high: v.high.parse().ok()?,
                low: v.low.parse().ok()?,
                close: v.close.parse().ok()?,
                volume: v.volume.and_then(|s| s.parse().ok()).unwrap_or(0.0),
            })
        })
        .collect();
    candles.sort_by_key(|c| c.timestamp);
    candles.dedup_by_key(|c| c.timestamp);
    Ok(candles)
}

fn parse_twelve_datetime(s: &str) -> Option<i64> {
    if let Ok(nd) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S") {
        return Some(nd.and_utc().timestamp());
    }
    if let Ok(d) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return Some(d.and_hms_opt(0, 0, 0)?.and_utc().timestamp());
    }
    None
}

#[derive(Deserialize)]
struct SnapshotBundle {
    symbols: HashMap<String, Vec<[f64; 6]>>,
}

pub fn load_bundled_real_snapshot(symbol: &str, limit: usize) -> Option<Vec<Candle>> {
    let raw = std::fs::read_to_string("web/data/real_snapshots.json")
        .unwrap_or_else(|_| REAL_SNAPSHOTS_EMBED.to_string());
    let bundle: SnapshotBundle = serde_json::from_str(&raw).ok()?;
    let rows = bundle.symbols.get(symbol)?;
    let mut candles: Vec<Candle> = rows
        .iter()
        .map(|r| Candle {
            timestamp: r[0] as i64,
            open: r[1],
            high: r[2],
            low: r[3],
            close: r[4],
            volume: r[5],
        })
        .collect();
    if candles.len() > limit {
        candles = candles.split_off(candles.len() - limit);
    }
    Some(candles)
}

#[derive(Deserialize)]
struct BinancePriceTicker {
    price: String,
}

#[derive(Deserialize)]
struct CoinbaseTicker {
    price: String,
}

pub async fn fetch_live_spot_price(client: &reqwest::Client, symbol: &str) -> Result<f64, String> {
    let upper = symbol.to_uppercase();
    let sector = infer_sector_for_symbol(&upper);

    if sector == AssetSector::CryptoSpot {
        let pair = to_binance_pair(&upper);
        let b_url = format!("https://data-api.binance.vision/api/v3/ticker/price?symbol={pair}");
        if let Ok(resp) = client
            .get(&b_url)
            .timeout(StdDuration::from_secs(4))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(t) = resp.json::<BinancePriceTicker>().await {
                    if let Ok(p) = t.price.parse::<f64>() {
                        return Ok(p);
                    }
                }
            }
        }

        let cb_url = format!("https://api.exchange.coinbase.com/products/{upper}/ticker");
        let resp = client
            .get(&cb_url)
            .header("User-Agent", "OxideQuant-Rust-Engine/1.0")
            .timeout(StdDuration::from_secs(4))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if resp.status().is_success() {
            let t: CoinbaseTicker = resp.json().await.map_err(|e| e.to_string())?;
            return t.price.parse::<f64>().map_err(|e| e.to_string());
        }
        return Err("Crypto live ticker unavailable".to_string());
    }

    // Live intraday quote for US Equities & Sector ETFs
    let (_, bars) = fetch_cnbc_adjusted_equity_candles(client, &upper, "15m", 5).await?;
    bars.last()
        .map(|b| b.close)
        .ok_or_else(|| "No equity quote".to_string())
}
