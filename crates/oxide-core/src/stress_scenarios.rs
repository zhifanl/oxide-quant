use crate::prng::DeterministicRng;
use crate::types::Candle;

pub fn timeframe_to_seconds(timeframe: &str) -> i64 {
    match timeframe {
        "15m" => 900,
        "1h" => 3600,
        "4h" => 14_400,
        "6h" => 21_600,
        "1d" => 86_400,
        "1w" => 604_800,
        _ => 86_400,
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

/// Opt-in controlled stress-test scenario generator (`STRESS-REGIME`).
/// Only used when the trader explicitly selects a controlled stress scenario
/// or for deterministic unit-test causality checks — never substituted silently for real tickers.
pub fn generate_stress_scenario_candles(
    scenario: &str,
    timeframe: &str,
    count: usize,
    seed: u64,
    anchor_end_ts: i64,
) -> Vec<Candle> {
    let count = count.min(20_000);
    let mut rng = DeterministicRng::from_seed(seed);
    let step_secs = timeframe_to_seconds(timeframe);
    let end_ts = (anchor_end_ts / step_secs) * step_secs;
    let start_ts = end_ts - (count as i64) * step_secs;

    let mut price = if scenario.contains("RANGE") {
        500.0
    } else {
        1_000.0
    };

    let mut phase: u8 = if scenario.contains("RANGE") { 1 } else { 2 };
    let mut phase_anchor = price;
    let mut bars_in_phase = 0_usize;
    let mut prev_ret = 0.0_f64;
    let mut candles = Vec::new();

    for i in 0..count {
        bars_in_phase += 1;
        if bars_in_phase >= 50 && rng.next_bool(0.05) {
            phase = if scenario.contains("RANGE") {
                1
            } else {
                (phase + 1 + (rng.next_usize(2) as u8)) % 4
            };
            phase_anchor = price;
            bars_in_phase = 0;
        }

        let z = rng.next_gaussian();
        let (drift, vol, autocorr) = match phase {
            0 => (0.0022, 0.0085, 0.22),
            1 => {
                let pull = ((phase_anchor - price) / phase_anchor) * 0.15;
                (pull, 0.0108, -0.19)
            }
            2 => {
                if bars_in_phase < 28 {
                    (0.0002, 0.0042, -0.08)
                } else {
                    (0.0038, 0.0112, 0.26)
                }
            }
            _ => (-0.0024, 0.0132, 0.14),
        };

        let ret = drift + autocorr * prev_ret + vol * z;
        prev_ret = ret;

        let open = price;
        let close = (open * (1.0 + ret)).max(open * 0.1);
        let intrabar_wick = open * vol * (0.42 + rng.next_f64() * 0.90);
        let high = open.max(close) + intrabar_wick * (0.4 + rng.next_f64() * 0.8);
        let low = (open.min(close) - intrabar_wick * (0.4 + rng.next_f64() * 0.8)).max(0.01);
        let volume =
            (250_000.0 + (ret.abs() / vol.max(1e-6)) * 180_000.0) * (0.7 + rng.next_f64() * 0.6);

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

/// Micro-tick stepper for forward paper-trading rehearsal when exchange markets are closed.
pub fn step_rehearsal_tick(
    rng: &mut DeterministicRng,
    last_candle: &Candle,
    new_bar: bool,
    timeframe_secs: i64,
) -> Candle {
    let z = rng.next_gaussian();
    let shock = 0.00035 + 0.0040 * z;
    let next_price = (last_candle.close * (1.0 + shock)).max(0.05);

    if new_bar {
        let open = last_candle.close;
        let wick = open * 0.0022 * rng.next_f64();
        Candle {
            timestamp: last_candle.timestamp + timeframe_secs,
            open: round4(open),
            high: round4(open.max(next_price) + wick),
            low: round4((open.min(next_price) - wick).max(0.01)),
            close: round4(next_price),
            volume: round4(15_000.0 + rng.next_f64() * 25_000.0),
        }
    } else {
        Candle {
            timestamp: last_candle.timestamp,
            open: last_candle.open,
            high: round4(last_candle.high.max(next_price)),
            low: round4(last_candle.low.min(next_price)),
            close: round4(next_price),
            volume: round4(last_candle.volume + 3_500.0 + rng.next_f64() * 6_000.0),
        }
    }
}

fn round4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}
