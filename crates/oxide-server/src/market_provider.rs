use chrono::{Duration, Utc};
use oxide_core::{
    catalog::infer_sector_for_symbol,
    investor_hub::{FundamentalSnapshot, NewsArticleInput},
    stress_scenarios::{default_seed_for, generate_stress_scenario_candles},
    types::{AssetSector, Candle, MarketInstrument},
};
use serde::{Deserialize, Serialize};
use std::time::Duration as StdDuration;

const DEFAULT_LIVE_INTEL_URL: &str =
    "https://ocelzaeagahhwmreothi.supabase.co/functions/v1/live-intel";

#[derive(Debug, Clone)]
pub struct MarketDataset {
    pub symbol: String,
    pub timeframe: String,
    pub source: String,
    pub candles: Vec<Candle>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LiveUniversePayload {
    pub fetched_at: String,
    pub total_sec_equities_indexed: usize,
    pub instruments: Vec<MarketInstrument>,
    pub default_watchlist: Vec<String>,
    pub default_portfolio: Vec<String>,
    pub screener_symbols: Vec<String>,
    pub screener_cohorts: std::collections::HashMap<String, Vec<String>>,
}

fn live_intel_base_url() -> String {
    std::env::var("OXIDE_LIVE_INTEL_URL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_LIVE_INTEL_URL.to_string())
}

/// Discovers the live market universe dynamically from SEC EDGAR, CNBC live symbology,
/// and Binance 24h market volume via the live-intel Edge Function (with direct SEC fallback).
/// Contains strictly zero hardcoded tickers, institutions, or investors.
pub async fn fetch_live_universe(client: &reqwest::Client) -> LiveUniversePayload {
    let url = format!("{}?action=universe", live_intel_base_url());
    if let Ok(resp) = client
        .get(&url)
        .timeout(StdDuration::from_secs(9))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(payload) = resp.json::<LiveUniversePayload>().await {
                if !payload.instruments.is_empty() {
                    return payload;
                }
            }
        }
    }

    // Direct live SEC EDGAR fallback if Edge Function is unreachable
    if let Ok(resp) = client
        .get("https://www.sec.gov/files/company_tickers_exchange.json")
        .header(
            "User-Agent",
            "OxideQuantLiveResearch/4.1 (live-edgar-client@oxidequant.org)",
        )
        .timeout(StdDuration::from_secs(8))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(rows) = json.get("data").and_then(|d| d.as_array()) {
                    let mut instruments = Vec::new();
                    for r in rows.iter().take(60) {
                        let cik = r.get(0).and_then(|v| v.as_i64()).unwrap_or(0);
                        let name = r
                            .get(1)
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        let sym = r
                            .get(2)
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_uppercase();
                        let exch = r
                            .get(3)
                            .and_then(|v| v.as_str())
                            .unwrap_or("US Listed")
                            .trim()
                            .to_string();
                        if sym.is_empty() || name.is_empty() || sym.len() > 6 || sym.contains('/') {
                            continue;
                        }
                        instruments.push(MarketInstrument {
                            symbol: sym,
                            name,
                            universe: exch.clone(),
                            issuer_or_industry: format!("{exch} · CIK {cik:010}"),
                            sector: AssetSector::ListedEquity,
                            sector_label: exch,
                            provider: "SEC EDGAR Live Registry".to_string(),
                            trading_days_per_year: 252.0,
                        });
                    }
                    let syms: Vec<String> = instruments.iter().map(|i| i.symbol.clone()).collect();
                    return LiveUniversePayload {
                        fetched_at: Utc::now().to_rfc3339(),
                        total_sec_equities_indexed: rows.len(),
                        default_watchlist: syms.iter().take(8).cloned().collect(),
                        default_portfolio: syms.iter().take(5).cloned().collect(),
                        screener_symbols: syms.iter().take(24).cloned().collect(),
                        screener_cohorts: std::collections::HashMap::new(),
                        instruments,
                    };
                }
            }
        }
    }

    LiveUniversePayload::default()
}

fn sanitize_market_symbol(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '^' | '='))
        .take(16)
        .collect();
    if cleaned.is_empty() {
        "STRESS-REGIME".to_string()
    } else {
        cleaned
    }
}

fn percent_encode_param(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() * 2);
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn normalize_cnbc_equity_symbol(symbol: &str) -> String {
    let upper = sanitize_market_symbol(symbol);
    if upper.ends_with("-USD") || upper.starts_with("STRESS-") {
        upper
    } else if let Some(base) = upper.strip_suffix(".TO") {
        format!("{base}-CA")
    } else if let Some(base) = upper.strip_suffix(".V") {
        format!("{base}-V")
    } else if upper.ends_with("-CA") || upper.ends_with("-V") {
        upper
    } else {
        upper.replace('-', ".")
    }
}

/// Multi-provider zero-hardcoded live market data loader:
/// 1. Controlled mathematical stress scenarios (`STRESS-*`) -> deterministic stress generator.
/// 2. Digital Assets (`*-USD`) -> Binance Vision Global CDN -> Coinbase Exchange live public feeds.
/// 3. Listed Equities, ETFs & Mutual Funds -> Optional Twelve Data BYOK -> CNBC Harmony Live Split/Dividend-Adjusted Feed.
pub async fn load_market_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
    seed: Option<u64>,
    twelve_data_key: Option<&str>,
) -> MarketDataset {
    let limit = limit.clamp(60, 12_000);
    let upper = sanitize_market_symbol(symbol);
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
        let mut exchange_ds: Option<(String, Vec<Candle>)> = None;
        if let Ok(candles) = fetch_binance_vision_candles(client, &upper, timeframe, limit).await {
            if candles.len() >= 80 {
                exchange_ds = Some((
                    "Binance Vision Public Market Data CDN (Live)".to_string(),
                    candles,
                ));
            }
        }
        if exchange_ds.is_none() {
            if let Ok(candles) = fetch_coinbase_candles(client, &upper, timeframe, limit).await {
                if candles.len() >= 80 {
                    exchange_ds =
                        Some(("Coinbase Exchange Public Feed (Live)".to_string(), candles));
                }
            }
        }

        let want_deep_backfill = (timeframe == "1d"
            && limit > 2_500
            && exchange_ds
                .as_ref()
                .map(|(_, c)| c.len() < limit.min(4_000))
                .unwrap_or(true))
            || (timeframe == "1w"
                && limit > 450
                && exchange_ds
                    .as_ref()
                    .map(|(_, c)| c.len() < limit.min(700))
                    .unwrap_or(true));

        if exchange_ds.is_none() || want_deep_backfill {
            let cm_sym = to_coin_metrics_symbol(&upper);
            if let Ok((company, cm_candles)) =
                fetch_cnbc_adjusted_equity_candles(client, &cm_sym, timeframe, limit).await
            {
                if cm_candles.len() >= 40 {
                    if let Some((src, ex_candles)) = exchange_ds.take() {
                        let earliest = ex_candles.first().map(|c| c.timestamp).unwrap_or(0);
                        let latest = ex_candles.last().map(|c| c.timestamp).unwrap_or(i64::MAX);
                        let mut merged: Vec<Candle> = cm_candles
                            .iter()
                            .copied()
                            .filter(|c| c.timestamp < earliest - 43_200)
                            .collect();
                        let forward: Vec<Candle> = cm_candles
                            .into_iter()
                            .filter(|c| c.timestamp > latest + 43_200)
                            .collect();
                        let added = !merged.is_empty() || !forward.is_empty();
                        merged.extend(ex_candles);
                        merged.extend(forward);
                        merged.sort_by_key(|c| c.timestamp);
                        merged.dedup_by_key(|c| c.timestamp);
                        if merged.len() > limit {
                            merged = merged.split_off(merged.len() - limit);
                        }
                        let final_src = if added {
                            format!("{src} + Coin Metrics Historical Archive")
                        } else {
                            src
                        };
                        return MarketDataset {
                            symbol: upper,
                            timeframe: timeframe.to_string(),
                            source: final_src,
                            candles: merged,
                        };
                    }
                    let label = if company.is_empty() {
                        "Live Spot Reference Feed".to_string()
                    } else {
                        format!("{company} · Live Spot Reference Feed")
                    };
                    return MarketDataset {
                        symbol: upper,
                        timeframe: timeframe.to_string(),
                        source: label,
                        candles: cm_candles,
                    };
                }
            }
        }

        if let Some((source, candles)) = exchange_ds {
            return MarketDataset {
                symbol: upper,
                timeframe: timeframe.to_string(),
                source,
                candles,
            };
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
            if candles.len() >= 40 {
                let label = if company.is_empty() {
                    "Live Split/Dividend-Adjusted Market Feed".to_string()
                } else {
                    format!("{company} · Live Adjusted Market Feed")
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

    // Last-resort synthetic fallback only when upstream network is offline
    let actual_seed = seed.unwrap_or_else(|| default_seed_for(&upper, timeframe));
    let candles = generate_stress_scenario_candles(&upper, timeframe, limit, actual_seed, now_ts);
    MarketDataset {
        symbol: upper,
        timeframe: timeframe.to_string(),
        source: "Offline Fallback Stress Series (Network Unreachable)".to_string(),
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
    let cnbc_sym = normalize_cnbc_equity_symbol(symbol);
    let now = Utc::now();
    let (interval, start) = match timeframe {
        "15m" => {
            let days = ((limit as i64) / 24).clamp(25, 95);
            (
                "5M",
                (now - Duration::days(days))
                    .format("%Y%m%d000000")
                    .to_string(),
            )
        }
        "1h" | "4h" => (
            "60M",
            (now - Duration::days(365))
                .format("%Y%m%d000000")
                .to_string(),
        ),
        "1w" if limit >= 1_500 => ("1W", "19700101000000".to_string()),
        "1w" => {
            let days = ((limit as i64) * 8).clamp(1_825, 20_000);
            (
                "1W",
                (now - Duration::days(days))
                    .format("%Y%m%d000000")
                    .to_string(),
            )
        }
        _ if limit >= 5_000 => ("1D", "19700101000000".to_string()),
        _ => {
            let days = ((limit as i64) * 375 / 240).clamp(540, 20_000);
            (
                "1D",
                (now - Duration::days(days))
                    .format("%Y%m%d000000")
                    .to_string(),
            )
        }
    };
    let end = (now + Duration::days(1)).format("%Y%m%d235959");

    let url = format!(
        "https://ts-api.cnbc.com/harmony/app/bars/{cnbc_sym}/{interval}/{start}/{end}/adjusted/EST5EDT.json"
    );

    let resp = client
        .get(&url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/124 Safari/537.36",
        )
        .timeout(StdDuration::from_secs(14))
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
    if timeframe == "15m" {
        candles = aggregate_fixed_bucket(&candles, 900);
    } else if timeframe == "4h" {
        candles = aggregate_hourly_to_session_4h(&candles);
    }
    if candles.len() > limit {
        candles = candles.split_off(candles.len() - limit);
    }
    Ok((company, candles))
}

fn aggregate_fixed_bucket(candles: &[Candle], bucket_secs: i64) -> Vec<Candle> {
    let mut agg: Vec<Candle> = Vec::with_capacity(candles.len() / 3 + 2);
    for c in candles {
        let b_ts = c.timestamp.div_euclid(bucket_secs) * bucket_secs;
        if let Some(last) = agg.last_mut().filter(|b| b.timestamp == b_ts) {
            last.high = last.high.max(c.high);
            last.low = last.low.min(c.low);
            last.close = c.close;
            last.volume += c.volume.max(0.0);
        } else {
            agg.push(Candle {
                timestamp: b_ts,
                open: c.open,
                high: c.high,
                low: c.low,
                close: c.close,
                volume: c.volume.max(0.0),
            });
        }
    }
    agg
}

fn aggregate_hourly_to_session_4h(hourly: &[Candle]) -> Vec<Candle> {
    let mut out = Vec::with_capacity(hourly.len() / 3 + 1);
    let mut day_buf: Vec<&Candle> = Vec::with_capacity(8);
    let mut current_utc_day: Option<i64> = None;

    let flush_day = |buf: &mut Vec<&Candle>, dest: &mut Vec<Candle>| {
        for chunk in buf.chunks(4) {
            if chunk.is_empty() {
                continue;
            }
            let first = chunk[0];
            let last = chunk[chunk.len() - 1];
            let high = chunk
                .iter()
                .map(|c| c.high)
                .fold(f64::NEG_INFINITY, f64::max);
            let low = chunk.iter().map(|c| c.low).fold(f64::INFINITY, f64::min);
            let volume: f64 = chunk.iter().map(|c| c.volume.max(0.0)).sum();
            dest.push(Candle {
                timestamp: first.timestamp,
                open: first.open,
                high: high.max(first.open).max(last.close),
                low: low.min(first.open).min(last.close),
                close: last.close,
                volume,
            });
        }
        buf.clear();
    };

    for c in hourly {
        // Anchor session boundary at 00:00 EST (05:00 UTC) so US regular & extended hours stay in one session day
        let session_day = (c.timestamp - 18_000).div_euclid(86_400);
        if current_utc_day != Some(session_day) {
            if !day_buf.is_empty() {
                flush_day(&mut day_buf, &mut out);
            }
            current_utc_day = Some(session_day);
        }
        day_buf.push(c);
    }
    if !day_buf.is_empty() {
        flush_day(&mut day_buf, &mut out);
    }
    out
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
        "1w" => "1w",
        _ => "1d",
    };
    let max_pages = limit.div_ceil(1000).clamp(1, 6);
    let mut candles: Vec<Candle> = Vec::new();
    let mut cursor_end_ms: Option<i64> = None;

    for _ in 0..max_pages {
        let remaining = limit.saturating_sub(candles.len());
        if remaining == 0 {
            break;
        }
        let page_lim = remaining.clamp(200, 1000);
        let url = match cursor_end_ms {
            Some(end_ms) => format!(
                "https://data-api.binance.vision/api/v3/klines?symbol={pair}&interval={interval}&limit={page_lim}&endTime={end_ms}"
            ),
            None => format!(
                "https://data-api.binance.vision/api/v3/klines?symbol={pair}&interval={interval}&limit={page_lim}"
            ),
        };

        let resp = client
            .get(&url)
            .timeout(StdDuration::from_secs(7))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            if candles.is_empty() {
                return Err(format!("HTTP {}", resp.status()));
            }
            break;
        }

        let rows: Vec<Vec<serde_json::Value>> = resp.json().await.map_err(|e| e.to_string())?;
        if rows.is_empty() {
            break;
        }
        let earliest_ms = rows
            .first()
            .and_then(|r| r.first())
            .and_then(|v| v.as_i64());
        let row_count = rows.len();

        candles.extend(rows.into_iter().filter_map(|r| {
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
        }));

        match earliest_ms {
            Some(ms) if row_count >= page_lim => cursor_end_ms = Some(ms - 1),
            _ => break,
        }
    }

    candles.sort_by_key(|c| c.timestamp);
    candles.dedup_by_key(|c| c.timestamp);
    if candles.len() > limit {
        candles = candles.split_off(candles.len() - limit);
    }
    Ok(candles)
}

fn to_binance_pair(symbol: &str) -> String {
    let clean = sanitize_market_symbol(symbol);
    if let Some(base) = clean.strip_suffix("-USD") {
        format!("{base}USDT")
    } else {
        clean.replace('-', "")
    }
}

fn to_coin_metrics_symbol(symbol: &str) -> String {
    let clean = sanitize_market_symbol(symbol);
    let base = clean
        .strip_suffix("-USD")
        .or_else(|| clean.strip_suffix("USDT"))
        .unwrap_or_else(|| clean.split('-').next().unwrap_or(&clean));
    format!("{base}.CM=")
}

async fn fetch_coinbase_candles(
    client: &reqwest::Client,
    symbol: &str,
    timeframe: &str,
    limit: usize,
) -> Result<Vec<Candle>, String> {
    let safe_sym = sanitize_market_symbol(symbol);
    // Coinbase Exchange supports {60, 300, 900, 3600, 21600, 86400}; aggregate 1h (3600s) into exact 4h UTC buckets
    let is_4h = timeframe == "4h";
    let granularity = if is_4h {
        3_600_i64
    } else {
        match timeframe {
            "15m" => 900,
            "1h" => 3_600,
            "6h" => 21_600,
            _ => 86_400,
        }
    };
    let safe_limit = limit.min(12_000);
    let fetch_target = if is_4h {
        safe_limit * 4
    } else {
        safe_limit
    };
    let now = Utc::now();
    let mut all_rows: Vec<[f64; 6]> = Vec::new();

    let batches = fetch_target.div_ceil(300).clamp(1, 10);
    for b in 0..batches {
        let batch_end = now - Duration::seconds(granularity * 300 * b as i64);
        let batch_start = batch_end - Duration::seconds(granularity * 300);
        let url = format!(
            "https://api.exchange.coinbase.com/products/{safe_sym}/candles?granularity={granularity}&start={}&end={}",
            batch_start.to_rfc3339(),
            batch_end.to_rfc3339()
        );

        let Ok(resp) = client
            .get(&url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/126 Safari/537.36",
            )
            .timeout(StdDuration::from_secs(6))
            .send()
            .await
        else {
            if all_rows.is_empty() {
                return Err("Coinbase request timeout".to_string());
            }
            break;
        };

        if !resp.status().is_success() {
            if all_rows.is_empty() {
                return Err(format!("HTTP {}", resp.status()));
            }
            break;
        }

        let Ok(rows) = resp.json::<Vec<[f64; 6]>>().await else {
            break;
        };
        if rows.is_empty() {
            break;
        }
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
    if is_4h {
        let mut agg: Vec<Candle> = Vec::with_capacity(candles.len() / 4 + 2);
        for c in candles {
            let bucket_ts = c.timestamp.div_euclid(14_400) * 14_400;
            if let Some(last) = agg.last_mut().filter(|b| b.timestamp == bucket_ts) {
                last.high = last.high.max(c.high);
                last.low = last.low.min(c.low);
                last.close = c.close;
                last.volume += c.volume.max(0.0);
            } else {
                agg.push(Candle {
                    timestamp: bucket_ts,
                    open: c.open,
                    high: c.high,
                    low: c.low,
                    close: c.close,
                    volume: c.volume.max(0.0),
                });
            }
        }
        candles = agg;
    }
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
    let clean_sym = normalize_cnbc_equity_symbol(symbol);
    let outputsize = limit.clamp(1, 5_000).to_string();
    let safe_key = api_key.trim();
    let resp = client
        .get("https://api.twelvedata.com/time_series")
        .query(&[
            ("symbol", clean_sym.as_str()),
            ("interval", interval),
            ("outputsize", outputsize.as_str()),
            ("apikey", safe_key),
        ])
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
struct BinancePriceTicker {
    price: String,
}

#[derive(Deserialize)]
struct CoinbaseTicker {
    price: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct LiveQuoteDetail {
    pub symbol: String,
    pub available: bool,
    pub last: Option<f64>,
    pub change: Option<f64>,
    pub change_pct: Option<f64>,
    pub open: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub prev_close: Option<f64>,
    pub volume: Option<f64>,
    pub market_status: Option<String>,
    pub last_time: Option<String>,
    pub extended_last: Option<f64>,
    pub extended_change: Option<f64>,
    pub extended_change_pct: Option<f64>,
    pub extended_type: Option<String>,
    pub source: Option<String>,
}

pub async fn fetch_live_quote_detail(client: &reqwest::Client, symbol: &str) -> LiveQuoteDetail {
    let upper = sanitize_market_symbol(symbol);
    let mut out = LiveQuoteDetail {
        symbol: upper.clone(),
        ..Default::default()
    };
    if upper.is_empty() || upper.starts_with("STRESS-") {
        return out;
    }

    if infer_sector_for_symbol(&upper) == AssetSector::CryptoSpot {
        let pair = to_binance_pair(&upper);
        let bn_url = format!("https://data-api.binance.vision/api/v3/ticker/24hr?symbol={pair}");
        if let Ok(resp) = client
            .get(&bn_url)
            .timeout(StdDuration::from_secs(4))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(v) = resp.json::<serde_json::Value>().await {
                    if let Some(last) = parse_clean_f64(v.get("lastPrice")).filter(|p| *p > 0.0) {
                        out.available = true;
                        out.last = Some(last);
                        out.change = parse_clean_f64(v.get("priceChange"));
                        out.change_pct = parse_clean_f64(v.get("priceChangePercent"));
                        out.open = parse_clean_f64(v.get("openPrice"));
                        out.high = parse_clean_f64(v.get("highPrice"));
                        out.low = parse_clean_f64(v.get("lowPrice"));
                        out.prev_close = parse_clean_f64(v.get("prevClosePrice"));
                        out.volume = parse_clean_f64(v.get("volume"));
                        out.market_status = Some("LIVE_24_7".to_string());
                        out.last_time = Some(Utc::now().to_rfc3339());
                        out.source = Some("Binance Spot".to_string());
                        return out;
                    }
                }
            }
        }

        let cb_url = format!("https://api.exchange.coinbase.com/products/{upper}/ticker");
        if let Ok(resp) = client
            .get(&cb_url)
            .header("User-Agent", "OxideQuant-Rust-Engine/6.8")
            .timeout(StdDuration::from_secs(4))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(v) = resp.json::<serde_json::Value>().await {
                    if let Some(last) = parse_clean_f64(v.get("price")).filter(|p| *p > 0.0) {
                        let open = parse_clean_f64(v.get("open_24h"));
                        out.available = true;
                        out.last = Some(last);
                        out.open = open;
                        out.prev_close = open;
                        out.high = parse_clean_f64(v.get("high_24h"));
                        out.low = parse_clean_f64(v.get("low_24h"));
                        out.volume = parse_clean_f64(v.get("volume"));
                        if let Some(o) = open.filter(|x| *x > 0.0) {
                            out.change = Some(last - o);
                            out.change_pct = Some(((last - o) / o) * 100.0);
                        }
                        out.market_status = Some("LIVE_24_7".to_string());
                        out.last_time = parse_clean_str(v.get("time"))
                            .or_else(|| Some(Utc::now().to_rfc3339()));
                        out.source = Some("Coinbase Spot".to_string());
                        return out;
                    }
                }
            }
        }
        return out;
    }

    let cnbc_sym = normalize_cnbc_equity_symbol(&upper);
    let url = format!(
        "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols={}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json",
        cnbc_sym.replace('.', "%2E")
    );
    if let Ok(resp) = client
        .get(&url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        )
        .header("Accept", "application/json")
        .timeout(StdDuration::from_secs(5))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                let raw_q = json
                    .get("FormattedQuoteResult")
                    .and_then(|r| r.get("FormattedQuote"));
                let quote = raw_q
                    .and_then(|v| v.as_array().and_then(|a| a.first()))
                    .or(raw_q);
                if let Some(q) = quote {
                    if let Some(last) = parse_clean_f64(q.get("last")).filter(|p| *p > 0.0) {
                        let prev_close = parse_clean_f64(q.get("previous_day_closing"));
                        let ext = q.get("ExtendedMktQuote");
                        out.available = true;
                        out.last = Some(last);
                        out.prev_close = prev_close;
                        out.change = parse_clean_f64(q.get("change")).or_else(|| {
                            prev_close
                                .filter(|pc| *pc > 0.0)
                                .map(|pc| last - pc)
                        });
                        out.change_pct = parse_clean_f64(q.get("change_pct")).or_else(|| {
                            prev_close
                                .filter(|pc| *pc > 0.0)
                                .map(|pc| ((last - pc) / pc) * 100.0)
                        });
                        out.open = parse_clean_f64(q.get("open"));
                        out.high = parse_clean_f64(q.get("high"));
                        out.low = parse_clean_f64(q.get("low"));
                        out.volume = parse_clean_f64(q.get("volume"));
                        out.market_status = parse_clean_str(q.get("curmktstatus"))
                            .or_else(|| Some("CLOSED".to_string()));
                        out.last_time = parse_clean_str(q.get("last_time"))
                            .or_else(|| Some(Utc::now().to_rfc3339()));
                        out.extended_last = ext.and_then(|e| parse_clean_f64(e.get("last")));
                        out.extended_change = ext.and_then(|e| parse_clean_f64(e.get("change")));
                        out.extended_change_pct =
                            ext.and_then(|e| parse_clean_f64(e.get("change_pct")));
                        out.extended_type = ext.and_then(|e| parse_clean_str(e.get("type")));
                        out.source = parse_clean_str(q.get("source"))
                            .or_else(|| Some("Live Exchange".to_string()));
                    }
                }
            }
        }
    }
    out
}

pub async fn fetch_live_spot_price(client: &reqwest::Client, symbol: &str) -> Result<f64, String> {
    let upper = sanitize_market_symbol(symbol);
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
            .header("User-Agent", "OxideQuant-Rust-Engine/4.1")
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

    let (_, bars) = fetch_cnbc_adjusted_equity_candles(client, &upper, "15m", 5).await?;
    bars.last()
        .map(|b| b.close)
        .ok_or_else(|| "No equity quote".to_string())
}

fn parse_clean_f64(val: Option<&serde_json::Value>) -> Option<f64> {
    let v = val?;
    match v {
        serde_json::Value::Number(n) => n.as_f64().filter(|x| x.is_finite()),
        serde_json::Value::String(s) => {
            let cleaned = s.trim().trim_end_matches('%').replace(',', "");
            if cleaned.is_empty() || cleaned == "--" || cleaned == "N/A" || cleaned == "UNCH" {
                None
            } else {
                cleaned.parse::<f64>().ok().filter(|x| x.is_finite())
            }
        }
        _ => None,
    }
}

fn parse_clean_str(val: Option<&serde_json::Value>) -> Option<String> {
    let s = val?.as_str()?.trim();
    if s.is_empty() || s == "--" || s == "N/A" {
        None
    } else {
        Some(s.to_string())
    }
}

fn strip_html_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        if ch == '<' {
            in_tag = true;
        } else if ch == '>' {
            in_tag = false;
        } else if !in_tag {
            out.push(ch);
        }
    }
    out.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn parse_cnbc_quote_to_snapshot(symbol: String, quote: &serde_json::Value) -> FundamentalSnapshot {
    let events = quote.get("EventData");
    FundamentalSnapshot {
        symbol,
        name: parse_clean_str(quote.get("name")),
        security_subtype: parse_clean_str(quote.get("subType")),
        exchange: parse_clean_str(quote.get("exchange")),
        market_cap_view: parse_clean_str(quote.get("mktcapView"))
            .or_else(|| parse_clean_str(quote.get("mktcap"))),
        trailing_pe: parse_clean_f64(quote.get("pe")),
        forward_pe: parse_clean_f64(quote.get("fpe")),
        trailing_eps: parse_clean_f64(quote.get("eps")),
        forward_eps: parse_clean_f64(quote.get("feps")),
        price_to_sales: parse_clean_f64(quote.get("psales")),
        forward_price_to_sales: parse_clean_f64(quote.get("fpsales")),
        revenue_ttm: parse_clean_str(quote.get("revenuettm")),
        gross_margin_pct: parse_clean_f64(quote.get("GROSMGNTTM")),
        net_margin_pct: parse_clean_f64(quote.get("NETPROFTTM")),
        roe_pct: parse_clean_f64(quote.get("ROETTM")),
        debt_to_equity_pct: parse_clean_f64(quote.get("DEBTEQTYQ")),
        dividend_yield_pct: parse_clean_f64(quote.get("dividendyield")),
        beta: parse_clean_f64(quote.get("beta")),
        high_52w: parse_clean_f64(quote.get("yrhiprice")),
        low_52w: parse_clean_f64(quote.get("yrloprice")),
        next_earnings_date: events.and_then(|e| parse_clean_str(e.get("next_earnings_date"))),
        div_ex_date: events.and_then(|e| parse_clean_str(e.get("div_ex_date"))),
    }
}

/// Batch-fetches real-time fundamental valuation, margin, ROE, leverage, dividend yield, and beta
/// snapshots for up to 100 symbols in 25-symbol pipe-delimited chunks (only 1 HTTP request per 25 tickers).
pub async fn fetch_batch_fundamental_snapshots(
    client: &reqwest::Client,
    symbols: &[String],
) -> std::collections::HashMap<String, FundamentalSnapshot> {
    let mut out = std::collections::HashMap::new();
    let mut alias_to_orig: std::collections::HashMap<String, Vec<String>> =
        std::collections::HashMap::new();
    let mut query_syms: Vec<String> = Vec::new();

    for raw in symbols {
        let upper = sanitize_market_symbol(raw);
        if upper.starts_with("STRESS-") || upper.ends_with("-USD") || upper.ends_with("USDT") {
            continue;
        }
        let cnbc_sym = normalize_cnbc_equity_symbol(&upper);
        let entry = alias_to_orig.entry(cnbc_sym.clone()).or_default();
        if entry.is_empty() {
            query_syms.push(cnbc_sym);
        }
        if !entry.contains(&upper) {
            entry.push(upper);
        }
    }

    for chunk in query_syms.chunks(25) {
        let joined = percent_encode_param(&chunk.join("|"));
        let url = format!(
            "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols={joined}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1"
        );
        let resp = match client
            .get(&url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            )
            .header("Accept", "application/json")
            .timeout(StdDuration::from_secs(6))
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => continue,
        };
        let root: serde_json::Value = match resp.json().await {
            Ok(v) => v,
            Err(_) => continue,
        };
        let fq = root
            .get("FormattedQuoteResult")
            .and_then(|r| r.get("FormattedQuote"));
        let items: Vec<&serde_json::Value> = match fq {
            Some(serde_json::Value::Array(arr)) => arr.iter().collect(),
            Some(obj @ serde_json::Value::Object(_)) => vec![obj],
            _ => Vec::new(),
        };
        for q in items {
            let Some(q_sym) = parse_clean_str(q.get("symbol")).map(|s| s.to_uppercase()) else {
                continue;
            };
            if let Some(origs) = alias_to_orig.get(&q_sym) {
                for orig in origs {
                    out.insert(orig.clone(), parse_cnbc_quote_to_snapshot(orig.clone(), q));
                }
            }
            out.entry(q_sym.clone())
                .or_insert_with(|| parse_cnbc_quote_to_snapshot(q_sym, q));
        }
    }

    out
}

/// Fetches real-time fundamental valuation, margin, ROE, leverage, 52W range, exchange, and
/// earnings/dividend calendar snapshot from CNBC's public REST quote service.
pub async fn fetch_fundamental_snapshot(
    client: &reqwest::Client,
    symbol: &str,
) -> FundamentalSnapshot {
    let upper = sanitize_market_symbol(symbol);
    if upper.starts_with("STRESS-") || upper.ends_with("-USD") || upper.ends_with("USDT") {
        return FundamentalSnapshot {
            symbol: upper,
            ..Default::default()
        };
    }

    let mut map = fetch_batch_fundamental_snapshots(client, std::slice::from_ref(&upper)).await;
    map.remove(&upper).unwrap_or(FundamentalSnapshot {
        symbol: upper,
        ..Default::default()
    })
}

/// Fetches recent live financial headlines & news catalysts for any symbol using live company name
/// resolution + CNBC Queryly JSON with automatic fallback to Yahoo Finance RSS2JSON.
pub async fn fetch_ticker_news(
    client: &reqwest::Client,
    symbol: &str,
    live_company_name: Option<&str>,
) -> Vec<NewsArticleInput> {
    let upper = sanitize_market_symbol(symbol);
    if upper.starts_with("STRESS-") {
        return Vec::new();
    }

    let search_term = if upper.ends_with("-USD") {
        upper.replace("-USD", " crypto")
    } else if let Some(name) = live_company_name.filter(|n| !n.trim().is_empty()) {
        let first_words = name
            .split_whitespace()
            .take(2)
            .collect::<Vec<_>>()
            .join(" ");
        if upper.len() <= 2 || (upper.len() == 5 && upper.ends_with('X')) {
            format!("{upper} {first_words}")
        } else {
            upper.clone()
        }
    } else {
        upper.clone()
    };

    let mut articles: Vec<NewsArticleInput> = Vec::new();
    let encoded_q: String = search_term
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b == b'-' || b == b'.' {
                (b as char).to_string()
            } else if b == b' ' {
                "%20".to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();

    let queryly_url = format!(
        "https://api.queryly.com/cnbc/json.aspx?queryly_key=31a35d40a9a64ab3&query={encoded_q}&endindex=0&batchsize=6&callback=&showfaceted=false&timezoneoffset=420&facetedfields=formats&facetedkey=formats%7C&facetedvalue=!Press%20Release%7C&additionalindexes=4cd6f71fbf22424d,937d600b0d0d4e23,3bfbe40caee7443e,626fdfcd96444f28"
    );

    if let Ok(resp) = client
        .get(&queryly_url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124 Safari/537.36",
        )
        .timeout(StdDuration::from_secs(5))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(results) = json.get("results").and_then(|r| r.as_array()) {
                    for item in results.iter().take(6) {
                        let title = item
                            .get("cn:title")
                            .or_else(|| item.get("title"))
                            .and_then(|v| v.as_str())
                            .map(strip_html_tags)
                            .unwrap_or_default();
                        if title.is_empty() {
                            continue;
                        }
                        let summary = item
                            .get("description")
                            .or_else(|| item.get("summary"))
                            .and_then(|v| v.as_str())
                            .map(strip_html_tags)
                            .unwrap_or_default();
                        let url = item
                            .get("cn:liveURL")
                            .or_else(|| item.get("url"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("https://www.cnbc.com")
                            .to_string();
                        let published_at = item
                            .get("datePublished")
                            .or_else(|| item.get("_pubDate"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .chars()
                            .take(16)
                            .collect();
                        articles.push(NewsArticleInput {
                            title,
                            summary,
                            source: "CNBC".to_string(),
                            published_at,
                            url,
                        });
                    }
                }
            }
        }
    }

    if articles.len() < 2 {
        let yahoo_sym = upper.replace('.', "-");
        let rss_url = format!(
            "https://api.rss2json.com/v1/api.json?rss_url=https%3A%2F%2Ffeeds.finance.yahoo.com%2Frss%2F2.0%2Fheadline%3Fs%3D{yahoo_sym}%26region%3DUS%26lang%3Den-US"
        );
        if let Ok(resp) = client
            .get(&rss_url)
            .timeout(StdDuration::from_secs(5))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(items) = json.get("items").and_then(|r| r.as_array()) {
                        for item in items.iter().take(6) {
                            let title = item
                                .get("title")
                                .and_then(|v| v.as_str())
                                .map(strip_html_tags)
                                .unwrap_or_default();
                            if title.is_empty()
                                || articles
                                    .iter()
                                    .any(|a| a.title.eq_ignore_ascii_case(&title))
                            {
                                continue;
                            }
                            let summary = item
                                .get("description")
                                .and_then(|v| v.as_str())
                                .map(strip_html_tags)
                                .unwrap_or_default();
                            let url = item
                                .get("link")
                                .and_then(|v| v.as_str())
                                .unwrap_or("https://finance.yahoo.com")
                                .to_string();
                            let published_at = item
                                .get("pubDate")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .chars()
                                .take(16)
                                .collect();
                            articles.push(NewsArticleInput {
                                title,
                                summary,
                                source: "Yahoo Finance".to_string(),
                                published_at,
                                url,
                            });
                        }
                    }
                }
            }
        }
    }

    articles
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_aggregate_hourly_to_session_4h_never_merges_across_days() {
        // Friday 2024-12-27 00:00:00 UTC = 1_735_257_600; 09:30 EST = 14:30 UTC
        let fri_base = 1_735_257_600_i64 + 14 * 3600 + 1800;
        let mon_base = fri_base + 3 * 86_400;
        let mut hourly = Vec::new();
        for i in 0..7 {
            hourly.push(Candle {
                timestamp: fri_base + i * 3600,
                open: 100.0 + i as f64,
                high: 101.0 + i as f64,
                low: 99.0 + i as f64,
                close: 100.5 + i as f64,
                volume: 10.0,
            });
        }
        for i in 0..7 {
            hourly.push(Candle {
                timestamp: mon_base + i * 3600,
                open: 200.0 + i as f64,
                high: 202.0 + i as f64,
                low: 198.0 + i as f64,
                close: 201.0 + i as f64,
                volume: 20.0,
            });
        }

        let bars_4h = aggregate_hourly_to_session_4h(&hourly);
        // 7 bars on Friday -> 2 session bars (4h + 3h); 7 bars on Monday -> 2 session bars (4h + 3h)
        assert_eq!(bars_4h.len(), 4);
        assert_eq!(bars_4h[0].timestamp, fri_base);
        assert_eq!(bars_4h[0].volume, 40.0);
        assert_eq!(bars_4h[1].timestamp, fri_base + 4 * 3600);
        assert_eq!(bars_4h[1].close, 106.5);
        assert_eq!(bars_4h[1].volume, 30.0);
        assert_eq!(bars_4h[2].timestamp, mon_base);
        assert_eq!(bars_4h[2].open, 200.0);
        assert_eq!(bars_4h[2].volume, 80.0);
        assert_eq!(bars_4h[3].timestamp, mon_base + 4 * 3600);
        assert_eq!(bars_4h[3].volume, 60.0);
    }
}
