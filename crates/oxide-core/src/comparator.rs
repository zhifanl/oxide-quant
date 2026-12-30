use crate::types::Candle;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Deserialize)]
pub struct ComparatorSeriesInput {
    pub symbol: String,
    #[serde(default)]
    pub name: String,
    pub candles: Vec<Candle>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RelativeComparatorRequest {
    pub assets: Vec<ComparatorSeriesInput>,
    #[serde(default = "default_rf")]
    pub risk_free_rate_pct: f64,
}

fn default_rf() -> f64 {
    4.0
}

#[derive(Debug, Clone, Serialize)]
pub struct ComparatorAssetSummary {
    pub symbol: String,
    pub name: String,
    pub start_price: f64,
    pub end_price: f64,
    pub total_return_pct: f64,
    pub cagr_pct: f64,
    pub annualized_volatility_pct: f64,
    pub sharpe_ratio: f64,
    pub max_drawdown_pct: f64,
    pub correlation_to_primary: f64,
    pub beta_to_primary: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ComparatorRebasedSeries {
    pub symbol: String,
    pub points: Vec<(i64, f64)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PairwiseSpreadReport {
    pub primary_symbol: String,
    pub secondary_symbol: String,
    pub full_correlation: f64,
    pub rolling_60d_correlation: f64,
    pub current_z_score: f64,
    pub ou_half_life_bars: f64,
    pub relative_strength_series: Vec<(i64, f64)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RelativeComparatorReport {
    pub aligned_bars: usize,
    pub start_timestamp: i64,
    pub end_timestamp: i64,
    pub summaries: Vec<ComparatorAssetSummary>,
    pub rebased_curves: Vec<ComparatorRebasedSeries>,
    pub correlation_matrix: Vec<Vec<f64>>,
    pub primary_pair: Option<PairwiseSpreadReport>,
}

fn pearson_corr(xs: &[f64], ys: &[f64]) -> f64 {
    let n = xs.len().min(ys.len());
    if n < 3 {
        return 0.0;
    }
    let mx = xs[..n].iter().sum::<f64>() / n as f64;
    let my = ys[..n].iter().sum::<f64>() / n as f64;
    let mut num = 0.0;
    let mut vx = 0.0;
    let mut vy = 0.0;
    for i in 0..n {
        let dx = xs[i] - mx;
        let dy = ys[i] - my;
        num += dx * dy;
        vx += dx * dx;
        vy += dy * dy;
    }
    if vx <= 1e-12 || vy <= 1e-12 {
        return 0.0;
    }
    (num / (vx * vy).sqrt()).clamp(-1.0, 1.0)
}

fn estimate_ou_half_life(spread: &[f64]) -> f64 {
    if spread.len() < 15 {
        return 40.0;
    }
    let n = spread.len() - 1;
    let mut sum_x = 0.0;
    let mut sum_y = 0.0;
    let mut sum_xx = 0.0;
    let mut sum_xy = 0.0;
    for i in 0..n {
        let x = spread[i];
        let y = spread[i + 1] - spread[i];
        sum_x += x;
        sum_y += y;
        sum_xx += x * x;
        sum_xy += x * y;
    }
    let nf = n as f64;
    let denom = nf * sum_xx - sum_x * sum_x;
    if denom.abs() < 1e-12 {
        return 60.0;
    }
    let beta = (nf * sum_xy - sum_x * sum_y) / denom;
    if beta >= -1e-4 {
        return 120.0;
    }
    (-2.0_f64.ln() / beta).clamp(2.0, 250.0)
}

pub fn run_relative_comparator(
    req: &RelativeComparatorRequest,
) -> Result<RelativeComparatorReport, String> {
    if req.assets.len() < 2 {
        return Err("Provide at least 2 securities to compare.".to_string());
    }
    let capped: Vec<&ComparatorSeriesInput> = req.assets.iter().take(5).collect();

    // Align by UTC calendar day (timestamp / 86400) so equities & 24/7 crypto line up cleanly
    let mut maps: Vec<BTreeMap<i64, (i64, f64)>> = Vec::with_capacity(capped.len());
    for asset in &capped {
        let mut m = BTreeMap::new();
        for c in &asset.candles {
            if c.close > 0.0 && c.close.is_finite() {
                m.insert(c.timestamp.div_euclid(86_400), (c.timestamp, c.close));
            }
        }
        maps.push(m);
    }

    let common_days: Vec<i64> = maps[0]
        .keys()
        .copied()
        .filter(|day| maps[1..].iter().all(|m| m.contains_key(day)))
        .collect();

    if common_days.len() < 20 {
        return Err(
            "Insufficient overlapping trading history (<20 sessions) across selected tickers."
                .to_string(),
        );
    }

    let aligned_ts: Vec<i64> = common_days.iter().map(|d| maps[0][d].0).collect();
    let aligned_prices: Vec<Vec<f64>> = maps
        .iter()
        .map(|m| common_days.iter().map(|d| m[d].1).collect())
        .collect();

    let n_bars = common_days.len();
    let returns: Vec<Vec<f64>> = aligned_prices
        .iter()
        .map(|px| {
            px.windows(2)
                .map(|w| {
                    if w[0] > 0.0 {
                        (w[1] - w[0]) / w[0]
                    } else {
                        0.0
                    }
                })
                .collect()
        })
        .collect();

    let years = ((aligned_ts[n_bars - 1] - aligned_ts[0]) as f64 / (365.25 * 86_400.0)).max(0.1);
    let rf_daily = (req.risk_free_rate_pct / 100.0) / 252.0;

    let mut corr_matrix = vec![vec![1.0; capped.len()]; capped.len()];
    for i in 0..capped.len() {
        for j in (i + 1)..capped.len() {
            let c = (pearson_corr(&returns[i], &returns[j]) * 1000.0).round() / 1000.0;
            corr_matrix[i][j] = c;
            corr_matrix[j][i] = c;
        }
    }

    let mut summaries = Vec::with_capacity(capped.len());
    let mut rebased_curves = Vec::with_capacity(capped.len());

    let primary_rets = &returns[0];
    let p_mean = primary_rets.iter().sum::<f64>() / primary_rets.len().max(1) as f64;
    let p_var = primary_rets
        .iter()
        .map(|r| (r - p_mean).powi(2))
        .sum::<f64>()
        / primary_rets.len().saturating_sub(1).max(1) as f64;

    for (idx, asset) in capped.iter().enumerate() {
        let px = &aligned_prices[idx];
        let rets = &returns[idx];
        let start_p = px[0];
        let end_p = px[n_bars - 1];
        let total_ret_pct = ((end_p / start_p) - 1.0) * 100.0;
        let cagr_pct = ((end_p / start_p).powf(1.0 / years) - 1.0) * 100.0;

        let mean_r = rets.iter().sum::<f64>() / rets.len().max(1) as f64;
        let var_r = rets.iter().map(|r| (r - mean_r).powi(2)).sum::<f64>()
            / rets.len().saturating_sub(1).max(1) as f64;
        let std_r = var_r.sqrt();
        let ann_vol_pct = std_r * 252.0_f64.sqrt() * 100.0;
        let sharpe = if std_r > 1e-12 {
            ((mean_r - rf_daily) / std_r) * 252.0_f64.sqrt()
        } else {
            0.0
        };

        let mut peak = px[0];
        let mut max_dd = 0.0_f64;
        for &p in px {
            if p > peak {
                peak = p;
            }
            let dd = ((peak - p) / peak) * 100.0;
            if dd > max_dd {
                max_dd = dd;
            }
        }

        let beta = if idx == 0 {
            1.0
        } else if p_var > 1e-12 {
            let cov = rets
                .iter()
                .zip(primary_rets.iter())
                .map(|(a, b)| (a - mean_r) * (b - p_mean))
                .sum::<f64>()
                / rets.len().saturating_sub(1).max(1) as f64;
            cov / p_var
        } else {
            0.0
        };

        summaries.push(ComparatorAssetSummary {
            symbol: asset.symbol.to_uppercase(),
            name: if asset.name.is_empty() {
                asset.symbol.to_uppercase()
            } else {
                asset.name.clone()
            },
            start_price: start_p,
            end_price: end_p,
            total_return_pct: (total_ret_pct * 100.0).round() / 100.0,
            cagr_pct: (cagr_pct * 100.0).round() / 100.0,
            annualized_volatility_pct: (ann_vol_pct * 100.0).round() / 100.0,
            sharpe_ratio: (sharpe * 100.0).round() / 100.0,
            max_drawdown_pct: (max_dd * 100.0).round() / 100.0,
            correlation_to_primary: corr_matrix[0][idx],
            beta_to_primary: (beta * 100.0).round() / 100.0,
        });

        let step = (n_bars / 800).max(1);
        let mut pts = Vec::with_capacity(n_bars / step + 2);
        for i in (0..n_bars).step_by(step) {
            pts.push((
                aligned_ts[i],
                ((px[i] / start_p) * 100.0 * 100.0).round() / 100.0,
            ));
        }
        if pts.last().map(|p| p.0) != Some(aligned_ts[n_bars - 1]) {
            pts.push((
                aligned_ts[n_bars - 1],
                ((end_p / start_p) * 100.0 * 100.0).round() / 100.0,
            ));
        }
        rebased_curves.push(ComparatorRebasedSeries {
            symbol: asset.symbol.to_uppercase(),
            points: pts,
        });
    }

    // Primary pair (0 vs 1): Relative strength ratio, 60D rolling correlation, Z-score & OU half-life
    let log_spread: Vec<f64> = aligned_prices[0]
        .iter()
        .zip(aligned_prices[1].iter())
        .map(|(a, b)| (a / b).ln())
        .collect();
    let base_ratio = aligned_prices[0][0] / aligned_prices[1][0];
    let step = (n_bars / 600).max(1);
    let mut rs_series = Vec::new();
    for i in (0..n_bars).step_by(step) {
        let ratio = (aligned_prices[0][i] / aligned_prices[1][i]) / base_ratio * 100.0;
        rs_series.push((aligned_ts[i], (ratio * 100.0).round() / 100.0));
    }
    if !(n_bars - 1).is_multiple_of(step) {
        let last_ratio =
            (aligned_prices[0][n_bars - 1] / aligned_prices[1][n_bars - 1]) / base_ratio * 100.0;
        rs_series.push((aligned_ts[n_bars - 1], (last_ratio * 100.0).round() / 100.0));
    }

    let z_win = log_spread.len().min(60);
    let tail = &log_spread[log_spread.len() - z_win..];
    let t_mean = tail.iter().sum::<f64>() / z_win as f64;
    let t_std = (tail.iter().map(|v| (v - t_mean).powi(2)).sum::<f64>() / z_win.max(2) as f64)
        .sqrt()
        .max(1e-9);
    let cur_z = (tail[z_win - 1] - t_mean) / t_std;

    let r_win = returns[0].len().min(60);
    let corr_60d = pearson_corr(
        &returns[0][returns[0].len() - r_win..],
        &returns[1][returns[1].len() - r_win..],
    );
    let half_life = estimate_ou_half_life(&log_spread[log_spread.len().saturating_sub(252)..]);

    let primary_pair = Some(PairwiseSpreadReport {
        primary_symbol: capped[0].symbol.to_uppercase(),
        secondary_symbol: capped[1].symbol.to_uppercase(),
        full_correlation: corr_matrix[0][1],
        rolling_60d_correlation: (corr_60d * 1000.0).round() / 1000.0,
        current_z_score: (cur_z * 100.0).round() / 100.0,
        ou_half_life_bars: (half_life * 10.0).round() / 10.0,
        relative_strength_series: rs_series,
    });

    Ok(RelativeComparatorReport {
        aligned_bars: n_bars,
        start_timestamp: aligned_ts[0],
        end_timestamp: aligned_ts[n_bars - 1],
        summaries,
        rebased_curves,
        correlation_matrix: corr_matrix,
        primary_pair,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identical_series_rebased_to_100_with_unit_correlation() {
        let mut candles = Vec::new();
        for i in 0..80 {
            let px = 100.0 + (i as f64) * 0.8 + ((i as f64) * 0.4).sin() * 2.0;
            candles.push(Candle {
                timestamp: 1_700_000_000 + i * 86_400,
                open: px,
                high: px * 1.01,
                low: px * 0.99,
                close: px,
                volume: 100_000.0,
            });
        }
        let rep = run_relative_comparator(&RelativeComparatorRequest {
            assets: vec![
                ComparatorSeriesInput {
                    symbol: "AAA".to_string(),
                    name: "Asset A".to_string(),
                    candles: candles.clone(),
                },
                ComparatorSeriesInput {
                    symbol: "BBB".to_string(),
                    name: "Asset B".to_string(),
                    candles,
                },
            ],
            risk_free_rate_pct: 4.0,
        })
        .expect("comparator should succeed");

        assert_eq!(rep.aligned_bars, 80);
        assert!((rep.rebased_curves[0].points[0].1 - 100.0).abs() < 1e-6);
        assert!((rep.correlation_matrix[0][1] - 1.0).abs() < 1e-6);
    }
}
