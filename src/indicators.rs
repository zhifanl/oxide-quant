use crate::domain::{Candle, IndicatorPoint, MarketRegime, RiskConfig, StrategyParams};

/// Compute Simple Moving Average series.
pub fn compute_sma(values: &[f64], period: usize) -> Vec<Option<f64>> {
    let n = values.len();
    let mut out = vec![None; n];
    if period == 0 || n < period {
        return out;
    }
    let mut sum: f64 = values[..period].iter().sum();
    out[period - 1] = Some(sum / period as f64);
    for i in period..n {
        sum += values[i] - values[i - period];
        out[i] = Some(sum / period as f64);
    }
    out
}

/// Compute Exponential Moving Average series seeded with initial SMA.
pub fn compute_ema(values: &[f64], period: usize) -> Vec<Option<f64>> {
    let n = values.len();
    let mut out = vec![None; n];
    if period == 0 || n < period {
        return out;
    }
    let seed: f64 = values[..period].iter().sum::<f64>() / period as f64;
    let k = 2.0 / (period as f64 + 1.0);
    let mut prev = seed;
    out[period - 1] = Some(prev);
    for i in period..n {
        prev = values[i] * k + prev * (1.0 - k);
        out[i] = Some(prev);
    }
    out
}

/// Compute Bollinger Bands (upper, middle, lower) and rolling Z-score.
pub fn compute_bollinger_and_zscore(
    values: &[f64],
    period: usize,
    std_mult: f64,
) -> (
    Vec<Option<f64>>,
    Vec<Option<f64>>,
    Vec<Option<f64>>,
    Vec<Option<f64>>,
) {
    let n = values.len();
    let mut upper = vec![None; n];
    let mut middle = vec![None; n];
    let mut lower = vec![None; n];
    let mut zscore = vec![None; n];
    if period < 2 || n < period {
        return (upper, middle, lower, zscore);
    }

    for i in (period - 1)..n {
        let window = &values[(i + 1 - period)..=i];
        let mean = window.iter().sum::<f64>() / period as f64;
        let variance = window
            .iter()
            .map(|v| {
                let d = v - mean;
                d * d
            })
            .sum::<f64>()
            / period as f64;
        let std = variance.sqrt();
        middle[i] = Some(mean);
        upper[i] = Some(mean + std_mult * std);
        lower[i] = Some(mean - std_mult * std);
        zscore[i] = if std > 1e-12 {
            Some((values[i] - mean) / std)
        } else {
            Some(0.0)
        };
    }

    (upper, middle, lower, zscore)
}

/// Compute Wilder's Relative Strength Index (RSI).
pub fn compute_rsi(closes: &[f64], period: usize) -> Vec<Option<f64>> {
    let n = closes.len();
    let mut out = vec![None; n];
    if period == 0 || n <= period {
        return out;
    }

    let mut gain_sum = 0.0;
    let mut loss_sum = 0.0;
    for i in 1..=period {
        let diff = closes[i] - closes[i - 1];
        if diff >= 0.0 {
            gain_sum += diff;
        } else {
            loss_sum -= diff;
        }
    }

    let mut avg_gain = gain_sum / period as f64;
    let mut avg_loss = loss_sum / period as f64;
    out[period] = Some(rsi_from_avgs(avg_gain, avg_loss));

    for i in (period + 1)..n {
        let diff = closes[i] - closes[i - 1];
        let (gain, loss) = if diff >= 0.0 { (diff, 0.0) } else { (0.0, -diff) };
        avg_gain = (avg_gain * (period as f64 - 1.0) + gain) / period as f64;
        avg_loss = (avg_loss * (period as f64 - 1.0) + loss) / period as f64;
        out[i] = Some(rsi_from_avgs(avg_gain, avg_loss));
    }

    out
}

fn rsi_from_avgs(avg_gain: f64, avg_loss: f64) -> f64 {
    if avg_loss <= 1e-12 {
        100.0
    } else {
        let rs = avg_gain / avg_loss;
        100.0 - (100.0 / (1.0 + rs))
    }
}

/// Compute Wilder's Average True Range (ATR).
pub fn compute_atr(candles: &[Candle], period: usize) -> Vec<Option<f64>> {
    let n = candles.len();
    let mut out = vec![None; n];
    if period == 0 || n <= period {
        return out;
    }

    let mut tr = vec![0.0; n];
    tr[0] = (candles[0].high - candles[0].low).max(0.0);
    for i in 1..n {
        let hl = candles[i].high - candles[i].low;
        let hc = (candles[i].high - candles[i - 1].close).abs();
        let lc = (candles[i].low - candles[i - 1].close).abs();
        tr[i] = hl.max(hc).max(lc);
    }

    let mut atr: f64 = tr[1..=period].iter().sum::<f64>() / period as f64;
    out[period] = Some(atr);
    for i in (period + 1)..n {
        atr = (atr * (period as f64 - 1.0) + tr[i]) / period as f64;
        out[i] = Some(atr);
    }
    out
}

/// Compute lagged Donchian Channels (prior `period` bars `[i - period .. i - 1]`)
/// so breakout comparisons never suffer from current-bar look-ahead bias.
pub fn compute_donchian_lagged(
    candles: &[Candle],
    period: usize,
) -> (Vec<Option<f64>>, Vec<Option<f64>>) {
    let n = candles.len();
    let mut upper = vec![None; n];
    let mut lower = vec![None; n];
    if period == 0 || n <= period {
        return (upper, lower);
    }

    for i in period..n {
        let slice = &candles[(i - period)..i];
        let max_h = slice
            .iter()
            .map(|c| c.high)
            .fold(f64::NEG_INFINITY, f64::max);
        let min_l = slice.iter().map(|c| c.low).fold(f64::INFINITY, f64::min);
        upper[i] = Some(max_h);
        lower[i] = Some(min_l);
    }
    (upper, lower)
}

/// Compute Wilder's Average Directional Index (ADX) to classify trending vs ranging regimes.
pub fn compute_adx(candles: &[Candle], period: usize) -> Vec<Option<f64>> {
    let n = candles.len();
    let mut out = vec![None; n];
    if period == 0 || n <= period * 2 {
        return out;
    }

    let mut tr = vec![0.0; n];
    let mut plus_dm = vec![0.0; n];
    let mut minus_dm = vec![0.0; n];

    for i in 1..n {
        let up_move = candles[i].high - candles[i - 1].high;
        let down_move = candles[i - 1].low - candles[i].low;

        plus_dm[i] = if up_move > down_move && up_move > 0.0 {
            up_move
        } else {
            0.0
        };
        minus_dm[i] = if down_move > up_move && down_move > 0.0 {
            down_move
        } else {
            0.0
        };

        let hl = candles[i].high - candles[i].low;
        let hc = (candles[i].high - candles[i - 1].close).abs();
        let lc = (candles[i].low - candles[i - 1].close).abs();
        tr[i] = hl.max(hc).max(lc);
    }

    let mut smooth_tr: f64 = tr[1..=period].iter().sum();
    let mut smooth_plus: f64 = plus_dm[1..=period].iter().sum();
    let mut smooth_minus: f64 = minus_dm[1..=period].iter().sum();

    let mut dx = vec![0.0; n];
    dx[period] = calc_dx(smooth_tr, smooth_plus, smooth_minus);

    for i in (period + 1)..n {
        smooth_tr = smooth_tr - (smooth_tr / period as f64) + tr[i];
        smooth_plus = smooth_plus - (smooth_plus / period as f64) + plus_dm[i];
        smooth_minus = smooth_minus - (smooth_minus / period as f64) + minus_dm[i];
        dx[i] = calc_dx(smooth_tr, smooth_plus, smooth_minus);
    }

    let first_adx_idx = period * 2;
    let mut adx = dx[(period + 1)..=first_adx_idx].iter().sum::<f64>() / period as f64;
    out[first_adx_idx] = Some(adx);

    for i in (first_adx_idx + 1)..n {
        adx = (adx * (period as f64 - 1.0) + dx[i]) / period as f64;
        out[i] = Some(adx);
    }

    out
}

fn calc_dx(smooth_tr: f64, smooth_plus: f64, smooth_minus: f64) -> f64 {
    if smooth_tr <= 1e-12 {
        return 0.0;
    }
    let plus_di = 100.0 * (smooth_plus / smooth_tr);
    let minus_di = 100.0 * (smooth_minus / smooth_tr);
    let denom = plus_di + minus_di;
    if denom <= 1e-12 {
        0.0
    } else {
        100.0 * ((plus_di - minus_di).abs() / denom)
    }
}

/// Build the full indicator matrix and classify each bar's market regime.
pub fn build_indicators(
    candles: &[Candle],
    params: &StrategyParams,
    risk: &RiskConfig,
) -> Vec<IndicatorPoint> {
    let closes: Vec<f64> = candles.iter().map(|c| c.close).collect();
    let ema_fast = compute_ema(&closes, params.fast_period);
    let ema_slow = compute_ema(&closes, params.slow_period);
    let sma_regime = compute_sma(&closes, params.regime_period);
    let (bb_upper, bb_middle, bb_lower, z_score) =
        compute_bollinger_and_zscore(&closes, params.bb_period, params.bb_std_dev);
    let (donchian_upper, donchian_lower) = compute_donchian_lagged(candles, params.donchian_period);
    let rsi = compute_rsi(&closes, params.rsi_period);
    let atr = compute_atr(candles, risk.atr_period);
    let adx = compute_adx(candles, params.adx_period);

    candles
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let atr_pct = atr[i].map(|a| a / c.close.max(1e-9)).unwrap_or(0.0);
            let is_high_vol = atr_pct > 0.045;
            let is_trending = adx[i]
                .map(|v| v >= params.adx_trend_threshold)
                .unwrap_or(false);
            let above_macro = sma_regime[i]
                .map(|m| c.close >= m)
                .or_else(|| ema_slow[i].map(|s| c.close >= s))
                .unwrap_or(true);

            let regime = if is_high_vol && !above_macro {
                MarketRegime::HighVolatility
            } else if is_trending && above_macro {
                MarketRegime::TrendingBull
            } else if is_trending && !above_macro {
                MarketRegime::TrendingBear
            } else {
                MarketRegime::Ranging
            };

            IndicatorPoint {
                timestamp: c.timestamp,
                ema_fast: ema_fast[i],
                ema_slow: ema_slow[i],
                sma_regime: sma_regime[i],
                bb_upper: bb_upper[i],
                bb_middle: bb_middle[i],
                bb_lower: bb_lower[i],
                donchian_upper: donchian_upper[i],
                donchian_lower: donchian_lower[i],
                rsi: rsi[i],
                atr: atr[i],
                adx: adx[i],
                z_score: z_score[i],
                regime,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sma_and_ema_precision() {
        let prices = vec![10.0, 12.0, 14.0, 16.0, 18.0];
        let sma = compute_sma(&prices, 3);
        assert_eq!(sma[0], None);
        assert_eq!(sma[1], None);
        assert!((sma[2].unwrap() - 12.0).abs() < 1e-9);
        assert!((sma[4].unwrap() - 16.0).abs() < 1e-9);

        let ema = compute_ema(&prices, 3);
        assert!((ema[2].unwrap() - 12.0).abs() < 1e-9);
        assert!(ema[4].unwrap() > 15.5);
    }

    #[test]
    fn test_rsi_bounds() {
        let rising: Vec<f64> = (1..=30).map(|x| x as f64 * 2.0).collect();
        let rsi = compute_rsi(&rising, 14);
        assert!((rsi[20].unwrap() - 100.0).abs() < 1e-6);

        let oscillating: Vec<f64> = (0..30)
            .map(|i| if i % 2 == 0 { 100.0 } else { 102.0 })
            .collect();
        let rsi_osc = compute_rsi(&oscillating, 14);
        let val = rsi_osc[25].unwrap();
        assert!(val > 40.0 && val < 60.0);
    }
}
