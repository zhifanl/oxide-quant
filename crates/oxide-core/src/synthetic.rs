use crate::domain::Candle;
use crate::prng::DeterministicRng;

pub fn timeframe_to_seconds(timeframe: &str) -> i64 {
    match timeframe {
        "15m" => 900,
        "1h" => 3600,
        "6h" | "4h" => 21_600,
        "1d" => 86_400,
        _ => 3600,
    }
}

pub fn default_seed_for(symbol: &str, timeframe: &str) -> u64 {
    let mut hash = 1_469_598_103_934_665_603_u64;
    for b in symbol.bytes().chain(timeframe.bytes()) {
        hash ^= b as u64;
        hash = hash.wrapping_mul(1_099_511_628_211);
    }
    hash
}

/// Deterministic Markov Regime-Switching OHLCV generator producing realistic institutional phases:
/// - Phase 0: Bull Momentum Trend
/// - Phase 1: Ornstein-Uhlenbeck Mean-Reverting Range
/// - Phase 2: Volatility Compression Squeeze -> Breakout
/// - Phase 3: Bear Pullback / Liquidity Flush
pub fn generate_synthetic_candles(
    symbol: &str,
    timeframe: &str,
    count: usize,
    seed: u64,
    anchor_end_ts: i64,
) -> Vec<Candle> {
    let mut rng = DeterministicRng::from_seed(seed);
    let step_secs = timeframe_to_seconds(timeframe);
    let end_ts = (anchor_end_ts / step_secs) * step_secs;
    let start_ts = end_ts - (count as i64) * step_secs;

    let mut price = match symbol {
        "BTC-USD" => 64_500.0,
        "ETH-USD" => 3_250.0,
        "SOL-USD" => 155.0,
        "QUANT-TREND" => 1_000.0,
        "QUANT-RANGE" => 500.0,
        _ => 1_200.0,
    };

    let mut phase: u8 = match symbol {
        "QUANT-TREND" => 0,
        "QUANT-RANGE" => 1,
        _ => 2,
    };
    let mut phase_anchor = price;
    let mut bars_in_phase = 0_usize;
    let mut prev_ret = 0.0_f64;

    let mut candles = Vec::with_capacity(count);

    for i in 0..count {
        bars_in_phase += 1;

        let min_phase_len = match symbol {
            "QUANT-TREND" => 70,
            "QUANT-RANGE" => 85,
            _ => 48,
        };
        if bars_in_phase >= min_phase_len && rng.next_bool(0.05) {
            phase = match symbol {
                "QUANT-TREND" => {
                    if phase == 0 {
                        3
                    } else {
                        0
                    }
                }
                "QUANT-RANGE" => 1,
                _ => (phase + 1 + (rng.next_usize(2) as u8)) % 4,
            };
            phase_anchor = price;
            bars_in_phase = 0;
        }

        let z = rng.next_gaussian();
        let (drift, vol, autocorr) = match phase {
            0 => (0.0024, 0.0082, 0.24), // Bull Trend
            1 => {
                let pull = ((phase_anchor - price) / phase_anchor) * 0.15;
                (pull, 0.0108, -0.19)
            }
            2 => {
                // Tight volatility squeeze for 30 bars, then breakout impulse
                if bars_in_phase < 30 {
                    (0.0002, 0.0042, -0.08)
                } else {
                    (0.0040, 0.0112, 0.28)
                }
            }
            _ => (-0.0024, 0.0130, 0.14), // Bear Pullback
        };

        let ret = drift + autocorr * prev_ret + vol * z;
        prev_ret = ret;

        let open = price;
        let close = (open * (1.0 + ret)).max(open * 0.1);
        let intrabar_wick = open * vol * (0.42 + rng.next_f64() * 0.92);
        let high = open.max(close) + intrabar_wick * (0.4 + rng.next_f64() * 0.8);
        let low = (open.min(close) - intrabar_wick * (0.4 + rng.next_f64() * 0.8)).max(0.01);
        let volume = (1_000.0 + (ret.abs() / vol.max(1e-6)) * 850.0) * (0.7 + rng.next_f64() * 0.6);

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

pub fn step_simulated_tick_with_rng(
    rng: &mut DeterministicRng,
    last_candle: &Candle,
    new_bar: bool,
    timeframe_secs: i64,
) -> Candle {
    let z = rng.next_gaussian();
    let shock = 0.00045 + 0.0044 * z;
    let next_price = (last_candle.close * (1.0 + shock)).max(0.05);

    if new_bar {
        let open = last_candle.close;
        let wick = open * 0.0025 * rng.next_f64();
        Candle {
            timestamp: last_candle.timestamp + timeframe_secs,
            open: round4(open),
            high: round4(open.max(next_price) + wick),
            low: round4((open.min(next_price) - wick).max(0.01)),
            close: round4(next_price),
            volume: round4(180.0 + rng.next_f64() * 240.0),
        }
    } else {
        Candle {
            timestamp: last_candle.timestamp,
            open: last_candle.open,
            high: round4(last_candle.high.max(next_price)),
            low: round4(last_candle.low.min(next_price)),
            close: round4(next_price),
            volume: round4(last_candle.volume + 65.0 + rng.next_f64() * 120.0),
        }
    }
}

fn round4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}
