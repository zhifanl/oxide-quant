use crate::types::{Candle, ExecutionRiskConfig, IndicatorPoint, MarketRegime, StrategyParameters};

pub type BollingerOutput = (
    Vec<Option<f64>>,
    Vec<Option<f64>>,
    Vec<Option<f64>>,
    Vec<Option<f64>>,
    Vec<Option<f64>>,
    Vec<bool>,
);

pub type MacdOutput = (Vec<Option<f64>>, Vec<Option<f64>>, Vec<Option<f64>>);

/// Compute Simple Moving Average series in O(N).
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
    for (i, &val) in values.iter().enumerate().skip(period) {
        prev = val * k + prev * (1.0 - k);
        out[i] = Some(prev);
    }
    out
}

/// Compute Perry Kaufman's Adaptive Moving Average (`KAMA`) and Efficiency Ratio (`ER`):
/// `ER_t = |Close_t - Close_{t-n}| / sum_{k=1..n} |Close_{t-k+1} - Close_{t-k}|`
/// `SC_t = (ER_t * (fast_sc - slow_sc) + slow_sc)^2`
/// Strictly point-in-time (`0..=t`).
pub fn compute_kama(
    closes: &[f64],
    er_period: usize,
    fast_period: usize,
    slow_period: usize,
) -> (Vec<Option<f64>>, Vec<Option<f64>>) {
    let n = closes.len();
    let mut kama = vec![None; n];
    let mut er_out = vec![None; n];
    let er_p = er_period.max(2);
    if n <= er_p {
        return (kama, er_out);
    }

    let fast_sc = 2.0 / (fast_period.max(2) as f64 + 1.0);
    let slow_sc = 2.0 / (slow_period.max(fast_period + 4) as f64 + 1.0);

    let mut prev_kama = closes[er_p];
    kama[er_p] = Some(prev_kama);

    for i in er_p..n {
        let direction = (closes[i] - closes[i - er_p]).abs();
        let mut volatility = 0.0;
        for k in (i + 1 - er_p)..=i {
            volatility += (closes[k] - closes[k - 1]).abs();
        }
        let er = if volatility > 1e-12 {
            (direction / volatility).clamp(0.0, 1.0)
        } else {
            0.0
        };
        er_out[i] = Some(er);
        if i > er_p {
            let sc = (er * (fast_sc - slow_sc) + slow_sc).powi(2);
            prev_kama += sc * (closes[i] - prev_kama);
            kama[i] = Some(prev_kama);
        }
    }

    (kama, er_out)
}

/// Compute causal rolling Volume-Weighted Average Price (`VWAP`) over `period` bars.
/// Falls back cleanly to equal-weighted typical price when volume is zero (e.g., open-end mutual fund NAVs).
pub fn compute_rolling_vwap(candles: &[Candle], period: usize) -> Vec<Option<f64>> {
    let n = candles.len();
    let mut out = vec![None; n];
    if period == 0 || n < period {
        return out;
    }

    for i in (period - 1)..n {
        let slice = &candles[(i + 1 - period)..=i];
        let mut tp_vol_sum = 0.0;
        let mut vol_sum = 0.0;
        let mut tp_plain_sum = 0.0;
        for c in slice {
            let tp = (c.high + c.low + c.close) / 3.0;
            let v = c.volume.max(0.0);
            tp_vol_sum += tp * v;
            vol_sum += v;
            tp_plain_sum += tp;
        }
        out[i] = if vol_sum > 1e-6 {
            Some(tp_vol_sum / vol_sum)
        } else {
            Some(tp_plain_sum / period as f64)
        };
    }

    out
}

/// Multi-scale Rescaled-Range (`R/S`) Hurst Exponent estimator (`H` in `[0.08, 0.92]`).
/// - `H > 0.55`: persistent fractal trend (positive long-memory autocorrelation)
/// - `H ~ 0.50`: geometric Brownian motion / memoryless random walk
/// - `H < 0.45`: anti-persistent / mean-reverting process
pub fn estimate_hurst_exponent(closes: &[f64]) -> f64 {
    if closes.len() < 24 {
        return 0.50;
    }
    let mut log_rets = Vec::with_capacity(closes.len() - 1);
    for w in closes.windows(2) {
        let p0 = w[0].max(1e-9);
        let p1 = w[1].max(1e-9);
        log_rets.push((p1 / p0).ln());
    }

    let scales = [8_usize, 16, 32, 64];
    let mut xs = Vec::with_capacity(4);
    let mut ys = Vec::with_capacity(4);

    for &k in &scales {
        if log_rets.len() < k {
            continue;
        }
        let chunks = log_rets.len() / k;
        if chunks == 0 {
            continue;
        }
        let mut rs_sum = 0.0;
        let mut valid_chunks = 0_usize;
        for c_idx in 0..chunks {
            let sub = &log_rets[(c_idx * k)..((c_idx + 1) * k)];
            let mean = sub.iter().sum::<f64>() / k as f64;
            let var = sub.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / k as f64;
            let std = var.sqrt();
            if std <= 1e-12 {
                continue;
            }
            let mut cum = 0.0;
            let mut min_cum = 0.0_f64;
            let mut max_cum = 0.0_f64;
            for &r in sub {
                cum += r - mean;
                if cum < min_cum {
                    min_cum = cum;
                }
                if cum > max_cum {
                    max_cum = cum;
                }
            }
            let range = max_cum - min_cum;
            if range > 1e-12 {
                rs_sum += range / std;
                valid_chunks += 1;
            }
        }
        if valid_chunks > 0 {
            let avg_rs = rs_sum / valid_chunks as f64;
            if avg_rs > 0.0 {
                xs.push((k as f64).ln());
                ys.push(avg_rs.ln());
            }
        }
    }

    if xs.len() < 2 {
        return 0.50;
    }

    let m = xs.len() as f64;
    let mx = xs.iter().sum::<f64>() / m;
    let my = ys.iter().sum::<f64>() / m;
    let mut num = 0.0;
    let mut den = 0.0;
    for (&x, &y) in xs.iter().zip(ys.iter()) {
        num += (x - mx) * (y - my);
        den += (x - mx) * (x - mx);
    }
    if den <= 1e-12 {
        0.50
    } else {
        (num / den).clamp(0.08, 0.92)
    }
}

/// Ornstein-Uhlenbeck AR(1) mean-reversion half-life estimator in bars:
/// Regresses `Delta(log P_t) = alpha + beta * log P_{t-1}`; `half_life = -ln(2) / beta` when `beta < 0`.
pub fn estimate_ou_half_life(closes: &[f64]) -> f64 {
    if closes.len() < 20 {
        return 60.0;
    }
    let logs: Vec<f64> = closes.iter().map(|&p| p.max(1e-9).ln()).collect();
    let n = logs.len() - 1;
    let x = &logs[..n];
    let dy: Vec<f64> = (0..n).map(|i| logs[i + 1] - logs[i]).collect();

    let mx = x.iter().sum::<f64>() / n as f64;
    let my = dy.iter().sum::<f64>() / n as f64;
    let mut num = 0.0;
    let mut den = 0.0;
    for i in 0..n {
        let dx = x[i] - mx;
        num += dx * (dy[i] - my);
        den += dx * dx;
    }
    if den <= 1e-12 {
        return 60.0;
    }
    let beta = num / den;
    if beta >= -1e-5 {
        120.0
    } else {
        (-std::f64::consts::LN_2 / beta).clamp(1.5, 120.0)
    }
}

/// Causal rolling Hurst Exponent and Ornstein-Uhlenbeck Half-Life series (`0..=i`).
pub fn compute_rolling_fractal_metrics(
    closes: &[f64],
    window: usize,
) -> (Vec<Option<f64>>, Vec<Option<f64>>) {
    let n = closes.len();
    let w = window.max(32);
    let mut hurst = vec![None; n];
    let mut halflife = vec![None; n];
    if n < w {
        return (hurst, halflife);
    }
    for i in (w - 1)..n {
        let slice = &closes[(i + 1 - w)..=i];
        hurst[i] = Some(estimate_hurst_exponent(slice));
        halflife[i] = Some(estimate_ou_half_life(slice));
    }
    (hurst, halflife)
}

/// Compute MACD (12, 26, 9): `(macd_line, signal_line, histogram)`.
pub fn compute_macd(values: &[f64], fast_p: usize, slow_p: usize, sig_p: usize) -> MacdOutput {
    let n = values.len();
    let mut line = vec![None; n];
    let mut signal = vec![None; n];
    let mut hist = vec![None; n];
    if n < slow_p + sig_p || fast_p == 0 || slow_p <= fast_p {
        return (line, signal, hist);
    }

    let fast = compute_ema(values, fast_p);
    let slow = compute_ema(values, slow_p);

    let mut valid_macd = Vec::with_capacity(n);
    let mut valid_indices = Vec::with_capacity(n);
    for i in 0..n {
        if let (Some(f), Some(s)) = (fast[i], slow[i]) {
            let m = f - s;
            line[i] = Some(m);
            valid_macd.push(m);
            valid_indices.push(i);
        }
    }

    let sig_emas = compute_ema(&valid_macd, sig_p);
    for (k, &orig_idx) in valid_indices.iter().enumerate() {
        if let (Some(m), Some(s)) = (line[orig_idx], sig_emas[k]) {
            signal[orig_idx] = Some(s);
            hist[orig_idx] = Some(m - s);
        }
    }

    (line, signal, hist)
}

/// Compute Bollinger Bands, Bandwidth %, Volatility Squeeze flag, and Z-score.
pub fn compute_bollinger_suite(values: &[f64], period: usize, std_mult: f64) -> BollingerOutput {
    let n = values.len();
    let mut upper = vec![None; n];
    let mut middle = vec![None; n];
    let mut lower = vec![None; n];
    let mut bw_pct = vec![None; n];
    let mut zscore = vec![None; n];
    let mut squeeze = vec![false; n];

    if period < 2 || n < period {
        return (upper, middle, lower, bw_pct, zscore, squeeze);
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
        let up = mean + std_mult * std;
        let low = mean - std_mult * std;

        middle[i] = Some(mean);
        upper[i] = Some(up);
        lower[i] = Some(low);

        if mean.abs() > 1e-12 {
            bw_pct[i] = Some(((up - low) / mean) * 100.0);
        }
        zscore[i] = if std > 1e-12 {
            Some((values[i] - mean) / std)
        } else {
            Some(0.0)
        };
    }

    let lookback = 50_usize;
    for i in (period + lookback)..n {
        if let Some(curr_bw) = bw_pct[i] {
            let slice = &bw_pct[(i - lookback)..i];
            let (sum, cnt) = slice.iter().fold((0.0, 0_usize), |(acc, c), item| {
                if let Some(v) = item {
                    (acc + v, c + 1)
                } else {
                    (acc, c)
                }
            });
            if cnt > 10 {
                let avg_bw = sum / cnt as f64;
                squeeze[i] = curr_bw < avg_bw * 0.84;
            }
        }
    }

    (upper, middle, lower, bw_pct, zscore, squeeze)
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
        let (gain, loss) = if diff >= 0.0 {
            (diff, 0.0)
        } else {
            (0.0, -diff)
        };
        avg_gain = (avg_gain * (period as f64 - 1.0) + gain) / period as f64;
        avg_loss = (avg_loss * (period as f64 - 1.0) + loss) / period as f64;
        out[i] = Some(rsi_from_avgs(avg_gain, avg_loss));
    }

    out
}

fn rsi_from_avgs(avg_gain: f64, avg_loss: f64) -> f64 {
    if avg_loss <= 1e-12 {
        if avg_gain <= 1e-12 {
            50.0
        } else {
            100.0
        }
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
    for (i, &tr_val) in tr.iter().enumerate().skip(period + 1) {
        atr = (atr * (period as f64 - 1.0) + tr_val) / period as f64;
        out[i] = Some(atr);
    }
    out
}

/// Compute lagged Donchian Channels (`[i - period .. i - 1]`) for zero look-ahead bias.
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

/// Compute Wilder's Average Directional Index (ADX).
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

    for (i, &dx_val) in dx.iter().enumerate().skip(first_adx_idx + 1) {
        adx = (adx * (period as f64 - 1.0) + dx_val) / period as f64;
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

/// Build point-in-time feature matrix (every entry `i` uses strictly bars `0..=i`).
pub fn build_indicators(
    candles: &[Candle],
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> Vec<IndicatorPoint> {
    let closes: Vec<f64> = candles.iter().map(|c| c.close).collect();
    let ema_fast = compute_ema(&closes, params.fast_ema_period);
    let ema_slow = compute_ema(&closes, params.slow_ema_period);
    let sma_regime = compute_sma(&closes, params.macro_sma_period);
    let (bb_upper, bb_middle, bb_lower, bb_bandwidth_pct, z_score, is_squeeze) =
        compute_bollinger_suite(&closes, params.bollinger_period, params.bollinger_std_dev);
    let (donchian_upper, donchian_lower) = compute_donchian_lagged(candles, params.donchian_period);
    let (macd_line, macd_signal, macd_hist) = compute_macd(&closes, 12, 26, 9);
    let rsi = compute_rsi(&closes, params.rsi_period);
    let atr = compute_atr(candles, risk.atr_period);
    let adx = compute_adx(candles, params.adx_period);
    let (kama, efficiency_ratio) =
        compute_kama(&closes, params.fast_ema_period.clamp(8, 25), 2, 30);
    let rolling_vwap = compute_rolling_vwap(candles, params.bollinger_period.max(14));
    let (hurst_exponent, ou_half_life) = compute_rolling_fractal_metrics(&closes, 64);

    candles
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let atr_pct = atr[i].map(|a| a / c.close.max(1e-9)).unwrap_or(0.0);
            let is_high_vol = atr_pct > 0.045;
            let is_trending = adx[i]
                .map(|v| v >= params.adx_trend_threshold)
                .unwrap_or(false)
                || hurst_exponent[i].map(|h| h >= 0.58).unwrap_or(false);
            let above_macro = sma_regime[i]
                .map(|m| c.close >= m)
                .or_else(|| ema_slow[i].map(|s| c.close >= s))
                .unwrap_or(true);

            let regime = if is_high_vol && !above_macro {
                MarketRegime::HighVolatility
            } else if is_squeeze[i] && !is_trending {
                MarketRegime::VolatilitySqueeze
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
                bb_bandwidth_pct: bb_bandwidth_pct[i],
                is_squeeze: is_squeeze[i],
                donchian_upper: donchian_upper[i],
                donchian_lower: donchian_lower[i],
                macd_line: macd_line[i],
                macd_signal: macd_signal[i],
                macd_hist: macd_hist[i],
                rsi: rsi[i],
                atr: atr[i],
                adx: adx[i],
                z_score: z_score[i],
                kama: kama[i],
                efficiency_ratio: efficiency_ratio[i],
                rolling_vwap: rolling_vwap[i],
                hurst_exponent: hurst_exponent[i],
                ou_half_life: ou_half_life[i],
                regime,
            }
        })
        .collect()
}
