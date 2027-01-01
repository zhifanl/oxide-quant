use crate::catalog::infer_sector_for_symbol;
use crate::indicators::{
    build_indicators, compute_bollinger_suite, compute_ema, compute_macd, compute_rsi, compute_sma,
    estimate_hurst_exponent, estimate_ou_half_life,
};
use crate::types::{AssetSector, Candle, ExecutionRiskConfig, MarketRegime, StrategyParameters};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct FundamentalSnapshot {
    pub symbol: String,
    pub name: Option<String>,
    pub security_subtype: Option<String>,
    pub exchange: Option<String>,
    pub market_cap_view: Option<String>,
    pub trailing_pe: Option<f64>,
    pub forward_pe: Option<f64>,
    pub trailing_eps: Option<f64>,
    pub forward_eps: Option<f64>,
    pub price_to_sales: Option<f64>,
    pub forward_price_to_sales: Option<f64>,
    pub revenue_ttm: Option<String>,
    pub gross_margin_pct: Option<f64>,
    pub net_margin_pct: Option<f64>,
    pub roe_pct: Option<f64>,
    pub debt_to_equity_pct: Option<f64>,
    pub dividend_yield_pct: Option<f64>,
    pub beta: Option<f64>,
    pub high_52w: Option<f64>,
    pub low_52w: Option<f64>,
    pub next_earnings_date: Option<String>,
    pub div_ex_date: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct NewsArticleInput {
    pub title: String,
    pub summary: String,
    pub source: String,
    pub published_at: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoredNewsItem {
    pub title: String,
    pub summary: String,
    pub source: String,
    pub published_at: String,
    pub url: String,
    pub sentiment_label: String,
    pub sentiment_score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FactorGrade {
    pub factor: String,
    pub grade: String,
    pub score: f64,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RubricCriterionCheck {
    pub label: String,
    pub passed: bool,
    pub detail: String,
}

/// Pure mathematical investment factor discipline evaluation (zero hardcoded individuals, institutions, or tickers).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FactorDisciplineEvaluation {
    pub id: String,
    pub title: String,
    pub category: String,
    pub methodology: String,
    pub conviction_score: f64,
    pub verdict: String,
    pub commentary: String,
    pub checks: Vec<RubricCriterionCheck>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionablePriceZones {
    pub support_level: f64,
    pub major_support_level: f64,
    pub accumulation_low: f64,
    pub accumulation_high: f64,
    pub resistance_level: f64,
    pub major_resistance_level: f64,
    pub protective_stop: f64,
    #[serde(default)]
    pub risk_to_stop_pct: f64,
    #[serde(default)]
    pub upside_to_resistance_pct: f64,
    #[serde(default)]
    pub upside_to_major_pct: f64,
    #[serde(default)]
    pub reward_risk_ratio: f64,
    #[serde(default)]
    pub drawdown_from_52w_high_pct: f64,
    #[serde(default)]
    pub recovery_to_52w_high_pct: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct IndicatorTrendSignal {
    pub indicator: String,
    pub reading: String,
    pub direction_badge: String,
    pub tone: String, // "bullish" | "bearish" | "warning" | "neutral"
    pub guidance: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TechnicalStructureGuide {
    pub overall_direction: String,
    pub overall_tone: String,
    pub overall_summary: String,
    pub sr_status_code: String,
    pub sr_status_badge: String,
    pub sr_tone: String,
    pub sr_headline: String,
    pub sr_instruction: String,
    pub prior_resistance: f64,
    pub prior_support: f64,
    pub broken_level: Option<f64>,
    pub event_bar_timestamp: Option<i64>,
    pub event_marker_label: Option<String>,
    pub relative_volume_20d: f64,
    pub up_down_volume_ratio_20d: f64,
    pub macd_line: f64,
    pub macd_signal: f64,
    pub macd_histogram: f64,
    pub indicator_signals: Vec<IndicatorTrendSignal>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortfolioDisciplineVerdict {
    pub id: String,
    pub title: String,
    pub category: String,
    pub alignment_score: f64,
    pub verdict: String,
    pub feedback: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvestorDossierReport {
    pub symbol: String,
    pub name: String,
    pub universe: String,
    pub issuer_or_industry: String,
    pub security_kind: String,
    pub data_source: String,
    pub candles: Vec<Candle>,
    #[serde(default)]
    pub ema_20_series: Vec<(i64, f64)>,
    pub sma_50_series: Vec<(i64, f64)>,
    pub sma_120_series: Vec<(i64, f64)>,
    #[serde(default)]
    pub bollinger_upper_series: Vec<(i64, f64)>,
    #[serde(default)]
    pub bollinger_lower_series: Vec<(i64, f64)>,
    #[serde(default)]
    pub volume_ma_20_series: Vec<(i64, f64)>,
    #[serde(default)]
    pub rsi_14_series: Vec<(i64, f64)>,
    #[serde(default)]
    pub macd_line_series: Vec<(i64, f64)>,
    #[serde(default)]
    pub macd_signal_series: Vec<(i64, f64)>,
    #[serde(default)]
    pub macd_hist_series: Vec<(i64, f64)>,
    #[serde(default)]
    pub technical_guide: TechnicalStructureGuide,
    pub last_price: f64,
    pub day_change_pct: f64,
    pub return_20d_pct: f64,
    pub return_60d_pct: f64,
    pub return_1y_pct: f64,
    pub annualized_volatility_pct: f64,
    pub rsi_14: f64,
    pub adx_14: f64,
    #[serde(default)]
    pub hurst_exponent: f64,
    #[serde(default)]
    pub half_life_bars: f64,
    #[serde(default)]
    pub efficiency_ratio: f64,
    pub regime_label: String,
    pub high_52w: f64,
    pub low_52w: f64,
    pub range_52w_pct: f64,
    pub implied_eps_growth_pct: Option<f64>,
    pub peg_ratio: Option<f64>,
    #[serde(default)]
    pub fundamental_coverage_pct: f64,
    pub fundamentals: FundamentalSnapshot,
    pub overall_score: f64,
    pub overall_verdict: String,
    pub headline_thesis: String,
    pub bull_case: Vec<String>,
    pub bear_risks: Vec<String>,
    pub price_zones: ActionablePriceZones,
    pub factor_grades: Vec<FactorGrade>,
    pub news_sentiment_label: String,
    pub news_items: Vec<ScoredNewsItem>,
    pub factor_disciplines: Vec<FactorDisciplineEvaluation>,
}

pub fn build_investor_dossier(
    symbol: &str,
    candles: &[Candle],
    raw_fund: &FundamentalSnapshot,
    raw_news: &[NewsArticleInput],
) -> InvestorDossierReport {
    build_investor_dossier_with_source(symbol, "Live Market Feed", candles, raw_fund, raw_news)
}

/// Synthesizes live OHLCV technicals, live fundamental ratios, Seeking Alpha-style A+..F factor grades,
/// live news catalyst sentiment, actionable price zones, and 10 pure quantitative factor disciplines.
/// Holds strictly zero hardcoded stock tickers, institution names, or investor names.
pub fn build_investor_dossier_with_source(
    symbol: &str,
    data_source: &str,
    candles: &[Candle],
    raw_fund: &FundamentalSnapshot,
    raw_news: &[NewsArticleInput],
) -> InvestorDossierReport {
    let sym = symbol.trim().to_uppercase();
    let subtype_upper = raw_fund
        .security_subtype
        .as_deref()
        .unwrap_or("")
        .to_uppercase();

    let inferred_sector = infer_sector_for_symbol(&sym);
    let is_crypto = inferred_sector == AssetSector::CryptoSpot;
    let is_mutual_fund = inferred_sector == AssetSector::MutualFund
        || subtype_upper.contains("MUTUAL")
        || subtype_upper == "FUND"
        || subtype_upper.contains("OPEN-END");
    let is_etf = subtype_upper.contains("ETF") || subtype_upper.contains("EXCHANGE TRADED");
    let is_fund = is_mutual_fund || is_etf;

    let security_kind = if is_mutual_fund {
        "Mutual Fund"
    } else if is_etf {
        "Exchange-Traded Fund"
    } else if is_crypto {
        "Digital Asset"
    } else {
        "Listed Equity"
    }
    .to_string();

    let name = raw_fund
        .name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| sym.clone());

    let universe = raw_fund
        .exchange
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if is_crypto {
                "Crypto Spot".to_string()
            } else if is_mutual_fund {
                "Mutual Funds".to_string()
            } else if is_etf {
                "Exchange-Traded Funds".to_string()
            } else {
                "Listed Equities".to_string()
            }
        });

    let issuer = raw_fund
        .security_subtype
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| security_kind.clone());

    let ann_days: f64 = if is_crypto { 365.25 } else { 252.0 };

    let n = candles.len();
    let last_price = candles
        .last()
        .map(|c| c.close)
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(100.0);
    let safe_last = last_price.max(1e-9);
    let prev_1 = if n >= 2 {
        candles[n - 2].close.max(1e-9)
    } else {
        safe_last
    };
    let prev_20 = if n >= 21 {
        candles[n - 21].close.max(1e-9)
    } else {
        candles
            .first()
            .map(|c| c.close.max(1e-9))
            .unwrap_or(safe_last)
    };
    let prev_60 = if n >= 61 {
        candles[n - 61].close.max(1e-9)
    } else {
        candles
            .first()
            .map(|c| c.close.max(1e-9))
            .unwrap_or(safe_last)
    };
    let prev_252 = if n >= 252 {
        candles[n - 252].close.max(1e-9)
    } else {
        candles
            .first()
            .map(|c| c.close.max(1e-9))
            .unwrap_or(safe_last)
    };

    let day_change_pct = ((last_price / prev_1) - 1.0) * 100.0;
    let return_20d_pct = ((last_price / prev_20) - 1.0) * 100.0;
    let return_60d_pct = ((last_price / prev_60) - 1.0) * 100.0;
    let return_1y_pct = ((last_price / prev_252) - 1.0) * 100.0;

    let lookback_252 = &candles[n.saturating_sub(252)..];
    let candle_hi = lookback_252
        .iter()
        .map(|c| c.high)
        .fold(last_price, f64::max);
    let candle_lo = lookback_252
        .iter()
        .map(|c| c.low)
        .fold(last_price, f64::min);
    let high_52w = raw_fund
        .high_52w
        .filter(|&v| v > 0.0)
        .unwrap_or(candle_hi)
        .max(last_price);
    let low_52w = raw_fund
        .low_52w
        .filter(|&v| v > 0.0)
        .unwrap_or(candle_lo)
        .min(last_price);
    let range_52w_pct = if high_52w > low_52w + 1e-9 {
        ((last_price - low_52w) / (high_52w - low_52w) * 100.0).clamp(0.0, 100.0)
    } else {
        50.0
    };

    let start_v = n.saturating_sub(31);
    let mut rets = Vec::with_capacity(30);
    for i in (start_v + 1)..n {
        let p0 = candles[i - 1].close.max(1e-9);
        rets.push((candles[i].close - p0) / p0);
    }
    let mean = if rets.is_empty() {
        0.0
    } else {
        rets.iter().sum::<f64>() / rets.len() as f64
    };
    let var = if rets.is_empty() {
        0.0
    } else {
        rets.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / rets.len() as f64
    };
    let ann_vol = (var.sqrt() * ann_days.sqrt() * 100.0).max(2.0);

    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();
    let closes_vec: Vec<f64> = candles.iter().map(|c| c.close).collect();

    // Compute full-history O(N) chart overlay & oscillator series across the entire multi-decade dataset,
    // while running rolling fractal/regime classification on a bounded trailing window (<= 520 bars)
    // so 45+ year IPO-to-present dossiers execute in <1ms on Cloudflare Workers Free Plan.
    let ema_fast_vec = compute_ema(&closes_vec, params.fast_ema_period);
    let ema_slow_vec = compute_ema(&closes_vec, params.slow_ema_period);
    let sma_macro_vec = compute_sma(&closes_vec, params.macro_sma_period);
    let (bb_upper_vec, _, bb_lower_vec, _, z_score_vec, squeeze_vec) = compute_bollinger_suite(
        &closes_vec,
        params.bollinger_period,
        params.bollinger_std_dev,
    );
    let rsi_vec = compute_rsi(&closes_vec, params.rsi_period);
    let (macd_line_vec, macd_sig_vec, macd_hist_vec) = compute_macd(&closes_vec, 12, 26, 9);

    let tail_start = n.saturating_sub(520);
    let indicators = if candles.is_empty() {
        Vec::new()
    } else {
        build_indicators(&candles[tail_start..], &params, &risk)
    };
    let last_ind = indicators.last();

    let ema_fast = ema_fast_vec
        .last()
        .and_then(|v| *v)
        .or_else(|| last_ind.and_then(|i| i.ema_fast))
        .unwrap_or(last_price);
    let ema_slow = ema_slow_vec
        .last()
        .and_then(|v| *v)
        .or_else(|| last_ind.and_then(|i| i.ema_slow))
        .unwrap_or(last_price);
    let sma_macro = sma_macro_vec
        .last()
        .and_then(|v| *v)
        .or_else(|| last_ind.and_then(|i| i.sma_regime))
        .unwrap_or(ema_slow);
    let rsi = rsi_vec
        .last()
        .and_then(|v| *v)
        .or_else(|| last_ind.and_then(|i| i.rsi))
        .unwrap_or(50.0);
    let adx = last_ind.and_then(|i| i.adx).unwrap_or(20.0);
    let atr = last_ind.and_then(|i| i.atr).unwrap_or(last_price * 0.018);
    let z_score = z_score_vec
        .last()
        .and_then(|v| *v)
        .or_else(|| last_ind.and_then(|i| i.z_score))
        .unwrap_or(0.0);
    let is_squeeze = squeeze_vec
        .last()
        .copied()
        .unwrap_or_else(|| last_ind.map(|i| i.is_squeeze).unwrap_or(false));
    let regime = last_ind.map(|i| i.regime).unwrap_or(MarketRegime::Ranging);

    // Evaluate active fractal memory & mean-reversion half-life on the trailing 1-year (252-bar) regime window
    let regime_closes = &closes_vec[closes_vec.len().saturating_sub(252)..];
    let hurst_val = estimate_hurst_exponent(regime_closes);
    let half_life_val = estimate_ou_half_life(regime_closes);
    let er_val = last_ind.and_then(|i| i.efficiency_ratio).unwrap_or(0.35);

    let ema_20_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(ema_fast_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round2(val))))
        .collect();
    let sma_50_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(ema_slow_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round2(val))))
        .collect();
    let sma_120_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(sma_macro_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round2(val))))
        .collect();
    let bollinger_upper_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(bb_upper_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round2(val))))
        .collect();
    let bollinger_lower_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(bb_lower_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round2(val))))
        .collect();
    let rsi_14_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(rsi_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round2(val))))
        .collect();
    let macd_line_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(macd_line_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round4(val))))
        .collect();
    let macd_signal_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(macd_sig_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round4(val))))
        .collect();
    let macd_hist_series: Vec<(i64, f64)> = candles
        .iter()
        .zip(macd_hist_vec.iter())
        .filter_map(|(c, v)| v.map(|val| (c.timestamp, round4(val))))
        .collect();

    let mut volume_ma_20_series: Vec<(i64, f64)> = Vec::with_capacity(n);
    let mut rolling_vol_sum = 0.0_f64;
    for (idx, c) in candles.iter().enumerate() {
        rolling_vol_sum += c.volume.max(0.0);
        if idx >= 20 {
            rolling_vol_sum -= candles[idx - 20].volume.max(0.0);
        }
        let denom = (idx + 1).min(20) as f64;
        volume_ma_20_series.push((c.timestamp, round2(rolling_vol_sum / denom)));
    }

    let mut fund = raw_fund.clone();
    fund.symbol = sym.clone();
    fund.high_52w = Some(round2(high_52w));
    fund.low_52w = Some(round2(low_52w));

    let implied_eps_growth_pct = match (fund.trailing_eps, fund.forward_eps) {
        (Some(teps), Some(feps)) if teps > 0.05 && feps > 0.0 => {
            Some(round2(((feps - teps) / teps * 100.0).clamp(-60.0, 180.0)))
        }
        _ => match (fund.trailing_pe, fund.forward_pe) {
            (Some(tpe), Some(fpe)) if tpe > 1.0 && fpe > 1.0 => {
                Some(round2(((tpe / fpe - 1.0) * 100.0).clamp(-50.0, 150.0)))
            }
            _ => None,
        },
    };

    let peg_ratio = match (fund.forward_pe.or(fund.trailing_pe), implied_eps_growth_pct) {
        (Some(pe), Some(g)) if pe > 0.0 && g >= 4.0 => Some(round2(pe / g)),
        _ => None,
    };

    let (news_items, avg_news_score, news_sentiment_label) = score_news_catalysts(raw_news);

    let has_price_data = n >= 35
        && candles
            .last()
            .map(|c| c.close.is_finite() && c.close > 0.0)
            .unwrap_or(false);
    let observed_fund_fields = [
        fund.forward_pe.or(fund.trailing_pe).is_some(),
        fund.forward_eps.or(fund.trailing_eps).is_some(),
        fund.roe_pct.is_some(),
        fund.net_margin_pct.is_some(),
        fund.gross_margin_pct.is_some(),
        fund.debt_to_equity_pct.is_some(),
        fund.forward_price_to_sales
            .or(fund.price_to_sales)
            .is_some(),
    ]
    .into_iter()
    .filter(|&b| b)
    .count();
    let fundamental_coverage_pct = if is_fund || is_crypto {
        100.0
    } else {
        round2((observed_fund_fields as f64 / 7.0) * 100.0)
    };
    let has_fundamental_data = is_fund || is_crypto || observed_fund_fields > 0;

    let val_score = if is_fund {
        let yld = fund.dividend_yield_pct.unwrap_or(1.2);
        (74.0 + yld.min(4.5) * 4.0).clamp(55.0, 94.0)
    } else if is_crypto {
        (82.0 - range_52w_pct * 0.25).clamp(45.0, 85.0)
    } else if !has_fundamental_data {
        50.0
    } else if let Some(peg) = peg_ratio {
        if peg <= 0.85 {
            94.0
        } else if peg <= 1.25 {
            86.0
        } else if peg <= 1.75 {
            74.0
        } else if peg <= 2.4 {
            61.0
        } else {
            44.0
        }
    } else if let Some(fpe) = fund.forward_pe.or(fund.trailing_pe) {
        if fpe <= 15.0 {
            88.0
        } else if fpe <= 22.0 {
            77.0
        } else if fpe <= 30.0 {
            64.0
        } else if fpe <= 45.0 {
            50.0
        } else {
            36.0
        }
    } else if let Some(ps) = fund.forward_price_to_sales.or(fund.price_to_sales) {
        if ps <= 2.5 {
            82.0
        } else if ps <= 5.0 {
            68.0
        } else if ps <= 10.0 {
            52.0
        } else {
            38.0
        }
    } else {
        50.0
    };

    let growth_score = if let Some(eg) = implied_eps_growth_pct {
        (52.0 + eg * 1.25 + return_1y_pct * 0.18).clamp(22.0, 97.0)
    } else {
        (56.0 + return_1y_pct * 0.65 + return_60d_pct * 0.35).clamp(25.0, 92.0)
    };

    // Score strictly over observed profitability & balance-sheet metrics (zero synthetic imputations)
    let prof_score = if is_fund {
        84.0
    } else if is_crypto {
        68.0
    } else {
        let mut weighted_pts = 0.0_f64;
        let mut weight_sum = 0.0_f64;
        if let Some(roe_v) = fund.roe_pct {
            let s = (32.0 + roe_v.clamp(-20.0, 60.0) * 1.15).clamp(15.0, 98.0);
            weighted_pts += 0.36 * s;
            weight_sum += 0.36;
        }
        if let Some(nm_v) = fund.net_margin_pct {
            let s = (35.0 + nm_v.clamp(-20.0, 50.0) * 1.35).clamp(15.0, 98.0);
            weighted_pts += 0.34 * s;
            weight_sum += 0.34;
        }
        if let Some(gm_v) = fund.gross_margin_pct {
            let s = (22.0 + gm_v.clamp(0.0, 85.0) * 0.90).clamp(18.0, 96.0);
            weighted_pts += 0.18 * s;
            weight_sum += 0.18;
        }
        if let Some(de_v) = fund.debt_to_equity_pct {
            let s = (88.0 - de_v.clamp(0.0, 260.0) * 0.28).clamp(18.0, 95.0);
            weighted_pts += 0.12 * s;
            weight_sum += 0.12;
        }
        if weight_sum > 0.0 {
            (weighted_pts / weight_sum).clamp(18.0, 98.0)
        } else {
            50.0
        }
    };

    let mut tech_score: f64 = 52.0;
    if last_price >= ema_slow {
        tech_score += 14.0;
    } else {
        tech_score -= 10.0;
    }
    if last_price >= sma_macro {
        tech_score += 14.0;
    } else {
        tech_score -= 12.0;
    }
    if return_20d_pct > 0.0 {
        tech_score += (return_20d_pct * 0.8).min(10.0);
    } else {
        tech_score += (return_20d_pct * 0.6).max(-10.0);
    }
    if (45.0..=68.0).contains(&rsi) {
        tech_score += 8.0;
    } else if rsi < 33.0 {
        tech_score += 4.0;
    } else if rsi > 76.0 {
        tech_score -= 6.0;
    }
    if is_squeeze {
        tech_score += 6.0;
    }
    let tech_score = tech_score.clamp(18.0, 96.0);
    // Quiet headline tape is strictly neutral (50.0), never inflating grades without actual news catalysts
    let news_grade_score = if news_items.is_empty() {
        50.0
    } else {
        (56.0 + avg_news_score * 32.0).clamp(24.0, 96.0)
    };

    let factor_grades = vec![
        FactorGrade {
            factor: "Valuation".to_string(),
            grade: score_to_letter_grade(val_score),
            score: round2(val_score),
            summary: if is_fund {
                format!(
                    "Diversified fund vehicle · Yield {:.2}%",
                    fund.dividend_yield_pct.unwrap_or(1.1)
                )
            } else if let Some(fpe) = fund.forward_pe {
                format!(
                    "Fwd P/E {:.1}x{}",
                    fpe,
                    peg_ratio
                        .map(|p| format!(" · PEG {:.2}", p))
                        .unwrap_or_default()
                )
            } else {
                format!("52W Range Position {:.0}%", range_52w_pct)
            },
        },
        FactorGrade {
            factor: "Growth".to_string(),
            grade: score_to_letter_grade(growth_score),
            score: round2(growth_score),
            summary: if let Some(eg) = implied_eps_growth_pct {
                format!("Implied Fwd EPS {:+.1}% · 1Y {:+.1}%", eg, return_1y_pct)
            } else {
                format!(
                    "1Y Trend {:+.1}% · 60D {:+.1}%",
                    return_1y_pct, return_60d_pct
                )
            },
        },
        FactorGrade {
            factor: "Profitability & Moat".to_string(),
            grade: score_to_letter_grade(prof_score),
            score: round2(prof_score),
            summary: if let (Some(gm), Some(nm)) = (fund.gross_margin_pct, fund.net_margin_pct) {
                format!(
                    "Gross {:.1}% · Net {:.1}% · ROE {:.1}%",
                    gm,
                    nm,
                    fund.roe_pct.unwrap_or(0.0)
                )
            } else if is_fund {
                "Multi-holding diversification".to_string()
            } else {
                "Live market liquidity & operating scale".to_string()
            },
        },
        FactorGrade {
            factor: "Technical Health".to_string(),
            grade: score_to_letter_grade(tech_score),
            score: round2(tech_score),
            summary: format!("{} · RSI {:.1} · ADX {:.1}", regime.label(), rsi, adx),
        },
        FactorGrade {
            factor: "News & Catalysts".to_string(),
            grade: score_to_letter_grade(news_grade_score),
            score: round2(news_grade_score),
            summary: if news_items.is_empty() {
                "Quiet headline tape · Price-driven regime".to_string()
            } else {
                format!(
                    "{} ({} live headlines analyzed)",
                    news_sentiment_label,
                    news_items.len()
                )
            },
        },
    ];

    let insufficient_data = !has_price_data;
    let overall_score = if insufficient_data {
        0.0
    } else {
        round2(
            0.22 * val_score
                + 0.22 * growth_score
                + 0.22 * prof_score
                + 0.22 * tech_score
                + 0.12 * news_grade_score,
        )
    };

    let overall_verdict = if insufficient_data {
        "INSUFFICIENT DATA"
    } else if overall_score >= 85.0 {
        "STRONG BUY"
    } else if overall_score >= 75.0 {
        "BUY"
    } else if overall_score >= 66.0 {
        "ACCUMULATE"
    } else if overall_score >= 58.0 {
        "HOLD"
    } else if overall_score >= 50.0 {
        "NEUTRAL"
    } else if overall_score >= 42.0 {
        "REDUCE"
    } else if overall_score >= 34.0 {
        "SELL"
    } else {
        "STRONG SELL"
    }
    .to_string();

    let (price_zones, technical_guide) = build_technical_structure_and_zones(
        candles,
        &indicators,
        last_price,
        ema_fast,
        ema_slow,
        sma_macro,
        rsi,
        adx,
        atr,
        high_52w,
        low_52w,
        is_squeeze,
    );

    let (bull_case, bear_risks, headline_thesis) = synthesize_plain_english_thesis(
        &sym,
        &name,
        is_fund,
        last_price,
        sma_macro,
        rsi,
        ann_vol,
        return_60d_pct,
        implied_eps_growth_pct,
        peg_ratio,
        &fund,
        &news_sentiment_label,
        &overall_verdict,
    );

    let factor_disciplines = evaluate_factor_disciplines(
        &sym,
        &security_kind,
        is_fund,
        is_crypto,
        last_price,
        ema_slow,
        sma_macro,
        rsi,
        adx,
        z_score,
        hurst_val,
        half_life_val,
        is_squeeze,
        return_20d_pct,
        return_60d_pct,
        ann_vol,
        high_52w,
        implied_eps_growth_pct,
        peg_ratio,
        avg_news_score,
        &fund,
    );

    InvestorDossierReport {
        symbol: sym,
        name,
        universe,
        issuer_or_industry: issuer,
        security_kind,
        data_source: data_source.to_string(),
        candles: candles.to_vec(),
        ema_20_series,
        sma_50_series,
        sma_120_series,
        bollinger_upper_series,
        bollinger_lower_series,
        volume_ma_20_series,
        rsi_14_series,
        macd_line_series,
        macd_signal_series,
        macd_hist_series,
        technical_guide,
        last_price: round2(last_price),
        day_change_pct: round2(day_change_pct),
        return_20d_pct: round2(return_20d_pct),
        return_60d_pct: round2(return_60d_pct),
        return_1y_pct: round2(return_1y_pct),
        annualized_volatility_pct: round2(ann_vol),
        rsi_14: round2(rsi),
        adx_14: round2(adx),
        hurst_exponent: round2(hurst_val),
        half_life_bars: round2(half_life_val),
        efficiency_ratio: round2(er_val),
        regime_label: regime.label().to_string(),
        high_52w: round2(high_52w),
        low_52w: round2(low_52w),
        range_52w_pct: round2(range_52w_pct),
        implied_eps_growth_pct,
        peg_ratio,
        fundamental_coverage_pct,
        fundamentals: fund,
        overall_score,
        overall_verdict,
        headline_thesis,
        bull_case,
        bear_risks,
        price_zones,
        factor_grades,
        news_sentiment_label,
        news_items,
        factor_disciplines,
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct PortfolioFundamentalContext {
    pub weighted_forward_pe: Option<f64>,
    pub weighted_roe_pct: Option<f64>,
    pub weighted_dividend_yield_pct: Option<f64>,
    pub portfolio_return_pct: Option<f64>,
}

/// Evaluates any multi-asset basket across 10 pure mathematical factor disciplines (zero hardcoded tickers or firms).
pub fn evaluate_portfolio_disciplines(
    symbols: &[String],
    portfolio_vol_pct: f64,
    portfolio_sharpe: f64,
    diversification_benefit_pct: f64,
) -> Vec<PortfolioDisciplineVerdict> {
    evaluate_portfolio_disciplines_with_context(
        symbols,
        portfolio_vol_pct,
        portfolio_sharpe,
        diversification_benefit_pct,
        &PortfolioFundamentalContext::default(),
    )
}

pub fn evaluate_portfolio_disciplines_with_context(
    symbols: &[String],
    portfolio_vol_pct: f64,
    portfolio_sharpe: f64,
    diversification_benefit_pct: f64,
    ctx: &PortfolioFundamentalContext,
) -> Vec<PortfolioDisciplineVerdict> {
    let clean_syms: Vec<String> = symbols
        .iter()
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty())
        .collect();
    let count = clean_syms.len().max(1);

    let mut fund_count = 0usize;
    let mut crypto_count = 0usize;
    let mut equity_count = 0usize;

    for sym in &clean_syms {
        match infer_sector_for_symbol(sym) {
            AssetSector::CryptoSpot => crypto_count += 1,
            AssetSector::MutualFund
            | AssetSector::PassiveEtf
            | AssetSector::FixedIncomeCommodity => fund_count += 1,
            _ => equity_count += 1,
        }
    }

    let fund_ratio = fund_count as f64 / count as f64;
    let cashflow_ratio = (equity_count + fund_count) as f64 / count as f64;
    let sharpe_bonus = (portfolio_sharpe * 10.0).clamp(-12.0, 18.0);
    let roe_adj = ctx
        .weighted_roe_pct
        .map(|r| ((r - 14.0) * 0.45).clamp(-10.0, 14.0))
        .unwrap_or(0.0);
    let pe_val_adj = ctx
        .weighted_forward_pe
        .map(|pe| ((24.0 - pe) * 0.65).clamp(-12.0, 15.0))
        .unwrap_or(0.0);
    let div_adj = ctx
        .weighted_dividend_yield_pct
        .map(|dy| (dy.min(6.0) * 3.5).clamp(0.0, 18.0))
        .unwrap_or(0.0);
    let ret_adj = ctx
        .portfolio_return_pct
        .map(|ret| (ret * 0.18).clamp(-10.0, 12.0))
        .unwrap_or(0.0);

    let quality_moat = round2(
        (54.0 + cashflow_ratio * 22.0 - (crypto_count as f64 * 12.0)
            + roe_adj
            + if portfolio_vol_pct <= 22.0 {
                10.0
            } else {
                -6.0
            }
            + sharpe_bonus * 0.5)
            .clamp(22.0, 97.0),
    );
    let macro_momentum = round2(
        (54.0 + sharpe_bonus + ret_adj + if (3..=7).contains(&count) { 12.0 } else { 2.0 })
            .clamp(28.0, 97.0),
    );
    let garp_balance = round2(
        (56.0 + if count >= 4 { 12.0 } else { 2.0 } - (crypto_count as f64 * 10.0)
            + 0.5 * pe_val_adj
            + 0.4 * roe_adj
            + sharpe_bonus * 0.6)
            .clamp(26.0, 96.0),
    );
    let roc_inflection = round2(
        (54.0 + (equity_count.min(5) as f64 * 4.2) + ret_adj * 0.7 + sharpe_bonus * 0.8)
            .clamp(30.0, 96.0),
    );
    let margin_compounder = round2(
        (56.0 + cashflow_ratio * 16.0 + roe_adj * 0.8 + sharpe_bonus * 0.6).clamp(32.0, 97.0),
    );
    let core_diversification = round2(
        (46.0
            + fund_ratio * 24.0
            + (diversification_benefit_pct * 0.65).clamp(0.0, 22.0)
            + if portfolio_vol_pct <= 19.0 { 8.0 } else { -4.0 })
        .clamp(20.0, 98.0),
    );

    let deep_value_align = round2(
        (52.0 + cashflow_ratio * 20.0 - (crypto_count as f64 * 10.0)
            + pe_val_adj
            + if portfolio_vol_pct <= 24.0 { 8.0 } else { -4.0 }
            + sharpe_bonus * 0.4)
            .clamp(24.0, 97.0),
    );
    let dividend_yield_align = round2(
        (46.0
            + cashflow_ratio * 16.0
            + fund_ratio * 12.0
            + div_adj
            + if portfolio_vol_pct <= 20.0 {
                10.0
            } else {
                -3.0
            })
        .clamp(22.0, 97.0),
    );
    let contrarian_align = round2(
        (54.0 + (diversification_benefit_pct * 0.55).clamp(0.0, 18.0) + sharpe_bonus * 0.55)
            .clamp(28.0, 95.0),
    );
    let all_weather_align = round2(
        (48.0
            + if count >= 4 { 14.0 } else { 3.0 }
            + (diversification_benefit_pct * 0.70).clamp(0.0, 24.0)
            + div_adj * 0.35
            + sharpe_bonus * 0.5)
            .clamp(25.0, 98.0),
    );

    vec![
        PortfolioDisciplineVerdict {
            id: "quality_moat".to_string(),
            title: "Quality Moat & Capital Efficiency".to_string(),
            category: "ROE, Free Cash Flow & Balance-Sheet Discipline".to_string(),
            alignment_score: quality_moat,
            verdict: discipline_verdict(quality_moat),
            feedback: format!(
                "{} of {} holdings are cash-flow equity/fund vehicles with {:.1}% annualized basket volatility.",
                count.saturating_sub(crypto_count),
                count,
                portfolio_vol_pct
            ),
        },
        PortfolioDisciplineVerdict {
            id: "deep_value_margin".to_string(),
            title: "Deep Value & Intrinsic Margin of Safety".to_string(),
            category: "Earnings Yield, Multiple Compression & Downside Floor".to_string(),
            alignment_score: deep_value_align,
            verdict: discipline_verdict(deep_value_align),
            feedback: format!(
                "Assesses intrinsic cash-flow coverage and drawdown protection across {} sleeves.",
                count
            ),
        },
        PortfolioDisciplineVerdict {
            id: "garp_valuation".to_string(),
            title: "Growth at a Reasonable Price (GARP)".to_string(),
            category: "PEG Valuation & Cross-Sector Balance".to_string(),
            alignment_score: garp_balance,
            verdict: discipline_verdict(garp_balance),
            feedback: format!(
                "Evaluates {}-security concentration against single-asset drawdown risk.",
                count
            ),
        },
        PortfolioDisciplineVerdict {
            id: "macro_trend_acceleration".to_string(),
            title: "Macro Trend & Asymmetric Leadership".to_string(),
            category: "Directional Sharpe & Concentrated Leadership".to_string(),
            alignment_score: macro_momentum,
            verdict: discipline_verdict(macro_momentum),
            feedback: format!(
                "Realized portfolio Sharpe of {:.2} across {} active sleeves.",
                portfolio_sharpe, count
            ),
        },
        PortfolioDisciplineVerdict {
            id: "roc_inflection".to_string(),
            title: "Rate-of-Change Momentum Inflection".to_string(),
            category: "Positive 20D/60D Velocity & Squeeze Asymmetry".to_string(),
            alignment_score: roc_inflection,
            verdict: discipline_verdict(roc_inflection),
            feedback: "Rewards sleeves exhibiting positive short-to-medium-term momentum inflection.".to_string(),
        },
        PortfolioDisciplineVerdict {
            id: "scalable_compounder".to_string(),
            title: "Secular Operating-Margin Compounding".to_string(),
            category: "Gross Margin Scale & Forward EPS Expansion".to_string(),
            alignment_score: margin_compounder,
            verdict: discipline_verdict(margin_compounder),
            feedback: "Measures durable risk-adjusted compounding efficiency across aligned sessions.".to_string(),
        },
        PortfolioDisciplineVerdict {
            id: "dividend_fcf_yield".to_string(),
            title: "Shareholder Yield & Income Compounding".to_string(),
            category: "Cash Distribution Yield & Low-Beta Stability".to_string(),
            alignment_score: dividend_yield_align,
            verdict: discipline_verdict(dividend_yield_align),
            feedback: "Scores cash distribution durability and defensive beta characteristics.".to_string(),
        },
        PortfolioDisciplineVerdict {
            id: "low_vol_diversification".to_string(),
            title: "Minimum-Variance & Defensive Ballast".to_string(),
            category: "Cross-Asset Covariance Reduction".to_string(),
            alignment_score: core_diversification,
            verdict: discipline_verdict(core_diversification),
            feedback: format!(
                "Cross-asset correlation structure reduces standalone volatility by -{:.1}%.",
                diversification_benefit_pct
            ),
        },
        PortfolioDisciplineVerdict {
            id: "contrarian_reversion".to_string(),
            title: "Statistical Mean-Reversion & OU Turnaround".to_string(),
            category: "Negative Z-Score Dislocations & Rebalancing Harvest".to_string(),
            alignment_score: contrarian_align,
            verdict: discipline_verdict(contrarian_align),
            feedback: "Captures rebalancing alpha across imperfectly correlated mean-reverting sleeves.".to_string(),
        },
        PortfolioDisciplineVerdict {
            id: "risk_parity_all_weather".to_string(),
            title: "All-Weather Risk-Parity Resilience".to_string(),
            category: "Multi-Regime Tail-Risk CVaR & Inflation Balance".to_string(),
            alignment_score: all_weather_align,
            verdict: discipline_verdict(all_weather_align),
            feedback: format!(
                "Balances {} orthogonal exposures with -{:.1}% correlation volatility reduction.",
                count, diversification_benefit_pct
            ),
        },
    ]
}

#[allow(clippy::too_many_arguments)]
fn synthesize_plain_english_thesis(
    sym: &str,
    name: &str,
    is_fund: bool,
    last_price: f64,
    sma_macro: f64,
    rsi: f64,
    ann_vol: f64,
    return_60d_pct: f64,
    implied_eps_growth_pct: Option<f64>,
    peg_ratio: Option<f64>,
    fund: &FundamentalSnapshot,
    news_sentiment: &str,
    verdict: &str,
) -> (Vec<String>, Vec<String>, String) {
    let mut bull = Vec::new();
    let mut bear = Vec::new();

    if let Some(eg) = implied_eps_growth_pct {
        if eg >= 12.0 {
            bull.push(format!(
                "Consensus forward earnings imply {:+.1}% expansion, compressing Forward P/E to {:.1}x.",
                eg,
                fund.forward_pe.unwrap_or(20.0)
            ));
        } else if eg < 0.0 {
            bear.push(format!(
                "Forward EPS estimates imply a {:.1}% contraction versus trailing earnings.",
                eg
            ));
        }
    }

    if let Some(peg) = peg_ratio {
        if peg <= 1.3 {
            bull.push(format!(
                "Favorable GARP valuation with a live PEG ratio of {:.2}x.",
                peg
            ));
        } else if peg >= 2.5 {
            bear.push(format!(
                "Elevated growth multiple (PEG {:.2}x) leaves narrower margin for earnings misses.",
                peg
            ));
        }
    }

    if let Some(nm) = fund.net_margin_pct {
        if nm >= 18.0 {
            bull.push(format!(
                "Strong net profit margin ({:.1}%) and ROE ({:.1}%) demonstrate durable operating economics.",
                nm,
                fund.roe_pct.unwrap_or(18.0)
            ));
        } else if nm < 5.0 {
            bear.push(format!(
                "Thin net profit margin ({:.1}%) increases sensitivity to cost pressure.",
                nm
            ));
        }
    }

    if last_price >= sma_macro {
        bull.push(format!(
            "Trading above its 120-bar macro trend (${:.2}) with {:+.1}% 60-day momentum.",
            sma_macro, return_60d_pct
        ));
    } else {
        bear.push(format!(
            "Price trades below its 120-bar macro trend (${:.2}); wait for trend reclaim or stage entries near support.",
            sma_macro
        ));
    }

    if rsi <= 34.0 {
        bull.push(format!(
            "Wilder RSI ({:.1}) is near oversold territory, offering mean-reversion entry asymmetry.",
            rsi
        ));
    } else if rsi >= 74.0 {
        bear.push(format!(
            "Near-term momentum is stretched (RSI {:.1}); pullbacks toward accumulation levels offer better risk/reward.",
            rsi
        ));
    }

    if ann_vol >= 38.0 {
        bear.push(format!(
            "Elevated annualized volatility ({:.1}%) warrants disciplined position sizing.",
            ann_vol
        ));
    } else if is_fund {
        bull.push(format!(
            "Multi-holding fund diversification moderates annualized volatility to {:.1}%.",
            ann_vol
        ));
    }

    if bull.is_empty() {
        bull.push(format!(
            "{sym} exhibits active market liquidity with balanced technical structure."
        ));
    }
    if bear.is_empty() {
        bear.push(
            "Monitor broader macro interest-rate sensitivity and upcoming earnings catalysts."
                .to_string(),
        );
    }

    let trend_phrase = if last_price >= sma_macro {
        "constructive primary uptrend"
    } else {
        "consolidation below macro resistance"
    };
    let headline = format!(
        "{name} ({sym}) carries a live {verdict} rating, combining {trend_phrase} with {news_sentiment} headline flow and {:.1}% annualized volatility.",
        ann_vol
    );

    (bull, bear, headline)
}

#[allow(clippy::too_many_arguments)]
fn evaluate_factor_disciplines(
    sym: &str,
    security_kind: &str,
    is_fund: bool,
    is_crypto: bool,
    last_price: f64,
    ema_slow: f64,
    sma_macro: f64,
    rsi: f64,
    adx: f64,
    z_score: f64,
    hurst_val: f64,
    half_life_val: f64,
    is_squeeze: bool,
    ret_20d: f64,
    ret_60d: f64,
    ann_vol: f64,
    high_52w: f64,
    eps_growth: Option<f64>,
    peg_ratio: Option<f64>,
    avg_news_score: f64,
    fund: &FundamentalSnapshot,
) -> Vec<FactorDisciplineEvaluation> {
    let roe_opt = fund.roe_pct;
    let net_m_opt = fund.net_margin_pct;
    let gross_m_opt = fund.gross_margin_pct;
    let debt_eq_opt = fund.debt_to_equity_pct;
    let fpe_opt = fund.forward_pe.or(fund.trailing_pe);
    let tpe_opt = fund.trailing_pe.or(fpe_opt);
    let eg = eps_growth.unwrap_or(ret_60d * 0.6);
    let drawdown_52w = if high_52w > 0.0 {
        ((high_52w - last_price) / high_52w) * 100.0
    } else {
        0.0
    };

    let fmt_opt_pct = |v: Option<f64>, prefix: &str| -> String {
        v.map(|x| format!("{prefix} {x:.1}%"))
            .unwrap_or_else(|| format!("{prefix} not reported"))
    };
    let fmt_opt_mult = |v: Option<f64>, prefix: &str| -> String {
        v.map(|x| format!("{prefix} {x:.1}x"))
            .unwrap_or_else(|| format!("{prefix} not reported"))
    };

    let moat_checks = vec![
        RubricCriterionCheck {
            label: "High Return on Equity (ROE >= 15%)".to_string(),
            passed: !is_crypto && (is_fund || roe_opt.map(|r| r >= 15.0).unwrap_or(false)),
            detail: if is_crypto {
                "Non-cash-flow digital asset".to_string()
            } else if is_fund && roe_opt.is_none() {
                "Diversified fund basket".to_string()
            } else {
                fmt_opt_pct(roe_opt, "ROE")
            },
        },
        RubricCriterionCheck {
            label: "Durable Profit Margin (Net >= 15% or Diversified Fund)".to_string(),
            passed: !is_crypto && (is_fund || net_m_opt.map(|m| m >= 15.0).unwrap_or(false)),
            detail: if is_fund {
                "Diversified fund basket".to_string()
            } else {
                fmt_opt_pct(net_m_opt, "Net Margin")
            },
        },
        RubricCriterionCheck {
            label: "Conservative Balance Sheet (Debt/Equity <= 85%)".to_string(),
            passed: !is_crypto && (is_fund || debt_eq_opt.map(|d| d <= 85.0).unwrap_or(false)),
            detail: if is_fund && debt_eq_opt.is_none() {
                "Unlevered fund structure".to_string()
            } else {
                fmt_opt_pct(debt_eq_opt, "Debt/Eq")
            },
        },
        RubricCriterionCheck {
            label: "Valuation Margin of Safety (Fwd P/E <= 25x)".to_string(),
            passed: !is_crypto && (is_fund || fpe_opt.map(|p| p <= 25.0).unwrap_or(false)),
            detail: if is_fund && fpe_opt.is_none() {
                "Index basket valuation".to_string()
            } else {
                fmt_opt_mult(fpe_opt, "Fwd P/E")
            },
        },
        RubricCriterionCheck {
            label: "Controlled Realized Volatility (< 35%)".to_string(),
            passed: ann_vol < 35.0,
            detail: format!("Ann. Vol {:.1}%", ann_vol),
        },
    ];
    let moat_score = score_checks(&moat_checks);

    let trend_checks = vec![
        RubricCriterionCheck {
            label: "Forward Growth / Momentum Acceleration (>= +12%)".to_string(),
            passed: eg >= 12.0 || ret_60d >= 10.0,
            detail: format!("Growth {:+.1}%", eg),
        },
        RubricCriterionCheck {
            label: "Price Above 50D & 120D Primary Trend".to_string(),
            passed: last_price >= ema_slow && last_price >= sma_macro,
            detail: format!("Price ${:.2} vs Macro ${:.2}", last_price, sma_macro),
        },
        RubricCriterionCheck {
            label: "Directional Trend Conviction (ADX >= 19 & 20D > 0)".to_string(),
            passed: ret_20d > 0.0 && adx >= 19.0,
            detail: format!("20D {:+.1}% · ADX {:.1}", ret_20d, adx),
        },
        RubricCriterionCheck {
            label: "Constructive Live News Catalyst Flow".to_string(),
            passed: avg_news_score >= -0.05,
            detail: format!("Catalyst Net {:+.2}", avg_news_score),
        },
        RubricCriterionCheck {
            label: "Tight Drawdown From 52W High (<= 18%)".to_string(),
            passed: drawdown_52w <= 18.0,
            detail: format!("-{:.1}% off 52W High", drawdown_52w),
        },
    ];
    let trend_score = score_checks(&trend_checks);

    let effective_peg_opt =
        peg_ratio.or_else(|| fpe_opt.and_then(|fp| if eg > 4.0 { Some(fp / eg) } else { None }));
    let garp_checks = vec![
        RubricCriterionCheck {
            label: "GARP PEG Ratio <= 1.35x".to_string(),
            passed: !is_crypto
                && (is_fund || effective_peg_opt.map(|p| p <= 1.35).unwrap_or(false)),
            detail: effective_peg_opt
                .map(|p| format!("PEG {:.2}x", p))
                .unwrap_or_else(|| {
                    if is_fund {
                        "Diversified basket".to_string()
                    } else {
                        "PEG not available".to_string()
                    }
                }),
        },
        RubricCriterionCheck {
            label: "Sustainable 10%–55% Forward Growth Runway".to_string(),
            passed: (10.0..=55.0).contains(&eg) || is_fund,
            detail: format!("Fwd Growth {:+.1}%", eg),
        },
        RubricCriterionCheck {
            label: "Manageable Leverage (Debt/Equity < 90%)".to_string(),
            passed: !is_crypto && (is_fund || debt_eq_opt.map(|d| d < 90.0).unwrap_or(false)),
            detail: fmt_opt_pct(debt_eq_opt, "Debt/Eq"),
        },
        RubricCriterionCheck {
            label: "Consistent Net Profitability (>= 8%)".to_string(),
            passed: !is_crypto && (is_fund || net_m_opt.map(|m| m >= 8.0).unwrap_or(false)),
            detail: fmt_opt_pct(net_m_opt, "Net Margin"),
        },
        RubricCriterionCheck {
            label: "Unstretched Oscillator (RSI < 74)".to_string(),
            passed: rsi < 74.0,
            detail: format!("RSI {:.1}", rsi),
        },
    ];
    let garp_score = score_checks(&garp_checks);

    let is_inflecting = eg >= 18.0 || (z_score <= -1.0 && ret_20d > ret_60d * 0.35) || is_squeeze;
    let not_value_trap = !(last_price < sma_macro && eg <= 2.0 && ret_20d < 0.0);
    let has_pe_compression = match (fpe_opt, tpe_opt) {
        (Some(f), Some(t)) => f < t,
        _ => false,
    };
    let roc_checks = vec![
        RubricCriterionCheck {
            label: "Positive Rate-of-Change Inflection or Squeeze Coil".to_string(),
            passed: is_inflecting,
            detail: if eg >= 18.0 {
                format!("Fwd EPS {:+.1}%", eg)
            } else if is_squeeze {
                "Volatility squeeze coil".to_string()
            } else {
                format!("Z-Score {:.2}", z_score)
            },
        },
        RubricCriterionCheck {
            label: "20D Velocity Improving vs. 60D Baseline".to_string(),
            passed: ret_20d >= ret_60d / 3.0 || is_squeeze,
            detail: format!("20D {:+.1}% vs 60D {:+.1}%", ret_20d, ret_60d),
        },
        RubricCriterionCheck {
            label: "Operating Leverage (Gross Margin >= 45% or Fwd P/E Compression)".to_string(),
            passed: gross_m_opt.map(|g| g >= 45.0).unwrap_or(false)
                || has_pe_compression
                || is_fund,
            detail: fmt_opt_pct(gross_m_opt, "Gross Margin"),
        },
        RubricCriterionCheck {
            label: "Anti-Value-Trap Filter (Avoids Stagnant Downtrends)".to_string(),
            passed: not_value_trap,
            detail: if not_value_trap {
                "Active catalyst / structure intact".to_string()
            } else {
                "Downtrend without earnings inflection".to_string()
            },
        },
        RubricCriterionCheck {
            label: "Non-Negative Headline Catalyst Tape".to_string(),
            passed: avg_news_score >= -0.1,
            detail: format!("Sentiment {:+.2}", avg_news_score),
        },
    ];
    let roc_score = score_checks(&roc_checks);

    let comp_checks = vec![
        RubricCriterionCheck {
            label: "Scalable Gross Margin Economics (>= 48%)".to_string(),
            passed: !is_crypto && (is_fund || gross_m_opt.map(|g| g >= 48.0).unwrap_or(false)),
            detail: fmt_opt_pct(gross_m_opt, "Gross"),
        },
        RubricCriterionCheck {
            label: "Forward Multiple Compression (Fwd P/E <= Trailing P/E)".to_string(),
            passed: match (fpe_opt, tpe_opt) {
                (Some(f), Some(t)) => f <= t,
                _ => false,
            } || eg >= 10.0
                || is_fund,
            detail: match (fpe_opt, tpe_opt) {
                (Some(f), Some(t)) => format!("Fwd {:.1}x vs Trail {:.1}x", f, t),
                _ => "P/E trajectory not reported".to_string(),
            },
        },
        RubricCriterionCheck {
            label: "High Capital Efficiency (ROE >= 18%)".to_string(),
            passed: !is_crypto && (is_fund || roe_opt.map(|r| r >= 18.0).unwrap_or(false)),
            detail: fmt_opt_pct(roe_opt, "ROE"),
        },
        RubricCriterionCheck {
            label: "Constructive Multi-Month Trend".to_string(),
            passed: last_price >= sma_macro || ret_60d > 0.0,
            detail: format!("60D {:+.1}%", ret_60d),
        },
    ];
    let comp_score = score_checks(&comp_checks);

    let beta_val = fund.beta.unwrap_or(1.0);
    let div_y = fund.dividend_yield_pct.unwrap_or(0.0);
    let index_checks = vec![
        RubricCriterionCheck {
            label: "Multi-Holding Basket Diversification".to_string(),
            passed: is_fund,
            detail: security_kind.to_string(),
        },
        RubricCriterionCheck {
            label: "Moderated Volatility & Market Beta (Vol < 24%, Beta <= 1.25)".to_string(),
            passed: ann_vol < 24.0 && beta_val <= 1.25,
            detail: format!("Vol {:.1}% · Beta {:.2}", ann_vol, beta_val),
        },
        RubricCriterionCheck {
            label: "Cash Dividend / Yield Distribution (>= 0.50%)".to_string(),
            passed: div_y >= 0.5,
            detail: format!("Yield {:.2}%", div_y),
        },
        RubricCriterionCheck {
            label: "Core Anchor Suitability".to_string(),
            passed: is_fund || (ann_vol < 26.0 && roe_opt.map(|r| r >= 15.0).unwrap_or(false)),
            detail: if is_fund {
                "Core portfolio anchor".to_string()
            } else {
                "Size as satellite sleeve".to_string()
            },
        },
    ];
    let index_score = score_checks(&index_checks);

    let earnings_yield_opt = fpe_opt.filter(|&p| p > 0.5).map(|p| 100.0 / p);
    let ps_opt = fund.forward_price_to_sales.or(fund.price_to_sales);
    let deep_val_checks = vec![
        RubricCriterionCheck {
            label: "Attractive Forward Earnings Yield (>= 5.0% / P/E <= 20x)".to_string(),
            passed: !is_crypto && (is_fund || fpe_opt.map(|p| p <= 20.0).unwrap_or(false)),
            detail: match (fpe_opt, earnings_yield_opt) {
                (Some(fp), Some(ey)) => format!("Fwd P/E {:.1}x ({:.1}% E/P)", fp, ey),
                _ => "Fwd P/E not reported".to_string(),
            },
        },
        RubricCriterionCheck {
            label: "Disciplined Revenue Multiple (Price/Sales <= 4.5x)".to_string(),
            passed: !is_crypto && (is_fund || ps_opt.map(|ps| ps <= 4.5).unwrap_or(false)),
            detail: ps_opt
                .map(|ps| format!("P/S {:.2}x", ps))
                .unwrap_or_else(|| "P/S not reported".to_string()),
        },
        RubricCriterionCheck {
            label: "Prudent Leverage Floor (Debt/Equity <= 75%)".to_string(),
            passed: !is_crypto && (is_fund || debt_eq_opt.map(|d| d <= 75.0).unwrap_or(false)),
            detail: fmt_opt_pct(debt_eq_opt, "Debt/Eq"),
        },
        RubricCriterionCheck {
            label: "Positive Operating Cash Profitability (Net Margin > 6%)".to_string(),
            passed: !is_crypto && (is_fund || net_m_opt.map(|m| m > 6.0).unwrap_or(false)),
            detail: fmt_opt_pct(net_m_opt, "Net Margin"),
        },
    ];
    let deep_val_score = score_checks(&deep_val_checks);

    let div_checks = vec![
        RubricCriterionCheck {
            label: "Meaningful Cash Dividend / Distribution Yield (>= 1.50%)".to_string(),
            passed: div_y >= 1.50,
            detail: format!("Yield {:.2}%", div_y),
        },
        RubricCriterionCheck {
            label: "Payout Backed by Durable Net Margin (>= 10% or Fund)".to_string(),
            passed: !is_crypto && (is_fund || net_m_opt.map(|m| m >= 10.0).unwrap_or(false)),
            detail: if is_fund {
                "Diversified income basket".to_string()
            } else {
                fmt_opt_pct(net_m_opt, "Net Margin")
            },
        },
        RubricCriterionCheck {
            label: "Low Market Beta Sensitivity (Beta <= 1.10)".to_string(),
            passed: beta_val <= 1.10,
            detail: format!("Beta {:.2}", beta_val),
        },
        RubricCriterionCheck {
            label: "Moderate Realized Volatility (< 25%)".to_string(),
            passed: ann_vol < 25.0,
            detail: format!("Ann. Vol {:.1}%", ann_vol),
        },
    ];
    let div_score = score_checks(&div_checks);

    let contrarian_checks = vec![
        RubricCriterionCheck {
            label: "Discounted From 52W High (>= 8% Pullback) or Negative Z-Score".to_string(),
            passed: drawdown_52w >= 8.0 || z_score <= -0.8,
            detail: format!("-{:.1}% off 52W High · Z {:+.2}SD", drawdown_52w, z_score),
        },
        RubricCriterionCheck {
            label: "Mean-Reverting or Coiling Structure (Hurst <= 0.53 or OU <= 45B)".to_string(),
            passed: hurst_val <= 0.53 || half_life_val <= 45.0,
            detail: format!(
                "Hurst {:.2} · OU Half-Life {:.1}B",
                hurst_val, half_life_val
            ),
        },
        RubricCriterionCheck {
            label: "Unstretched Wilder RSI (<= 52)".to_string(),
            passed: rsi <= 52.0,
            detail: format!("RSI {:.1}", rsi),
        },
        RubricCriterionCheck {
            label: "Underlying Solvency Intact (ROE >= 10% or Fund/Major Spot)".to_string(),
            passed: roe_opt.map(|r| r >= 10.0).unwrap_or(false)
                || net_m_opt.map(|m| m >= 8.0).unwrap_or(false)
                || is_fund
                || is_crypto,
            detail: if is_crypto {
                "Liquid spot pair".to_string()
            } else {
                fmt_opt_pct(roe_opt, "ROE")
            },
        },
    ];
    let contrarian_score = score_checks(&contrarian_checks);

    let all_weather_checks = vec![
        RubricCriterionCheck {
            label: "Controlled Multi-Regime Volatility (< 28%)".to_string(),
            passed: ann_vol < 28.0,
            detail: format!("Ann. Vol {:.1}%", ann_vol),
        },
        RubricCriterionCheck {
            label: "Primary Macro Trend Intact or Tight Consolidation".to_string(),
            passed: last_price >= sma_macro * 0.96 || is_squeeze,
            detail: format!("Price ${:.2} vs Macro ${:.2}", last_price, sma_macro),
        },
        RubricCriterionCheck {
            label: "Balanced Beta / Tail Profile (Beta in [0.35, 1.25])".to_string(),
            passed: (0.35..=1.25).contains(&beta_val),
            detail: format!("Beta {:.2}", beta_val),
        },
        RubricCriterionCheck {
            label: "Positive Carry or Constructive Catalyst Flow".to_string(),
            passed: div_y >= 0.8 || avg_news_score >= 0.0,
            detail: format!("Yield {:.2}% · News {:+.2}", div_y, avg_news_score),
        },
    ];
    let all_weather_score = score_checks(&all_weather_checks);

    vec![
        FactorDisciplineEvaluation {
            id: "quality_moat".to_string(),
            title: "Quality Compounder & Moat".to_string(),
            category: "Intrinsic ROE & Margin Durability".to_string(),
            methodology: "Requires high return on equity, durable net margins, conservative debt, and reasonable forward earnings multiples.".to_string(),
            conviction_score: moat_score,
            verdict: discipline_verdict(moat_score),
            commentary: format!(
                "Evaluates {sym} on {} and {} against {}.",
                fmt_opt_pct(roe_opt, "ROE"),
                fmt_opt_pct(net_m_opt, "net margin"),
                fmt_opt_mult(fpe_opt, "forward P/E")
            ),
            checks: moat_checks,
        },
        FactorDisciplineEvaluation {
            id: "deep_value_margin".to_string(),
            title: "Deep Value & Margin of Safety".to_string(),
            category: "Earnings Yield & Multiple Discipline".to_string(),
            methodology: "Demands elevated forward earnings yield (>= 5%), restrained revenue multiples, low leverage, and positive net profitability.".to_string(),
            conviction_score: deep_val_score,
            verdict: discipline_verdict(deep_val_score),
            commentary: format!(
                "Measures {sym}'s {} and {}.",
                earnings_yield_opt
                    .map(|ey| format!("{ey:.1}% implied forward earnings yield"))
                    .unwrap_or_else(|| "reported valuation floor".to_string()),
                ps_opt
                    .map(|ps| format!("{ps:.2}x sales multiple"))
                    .unwrap_or_else(|| "balance-sheet margin of safety".to_string())
            ),
            checks: deep_val_checks,
        },
        FactorDisciplineEvaluation {
            id: "garp_valuation".to_string(),
            title: "GARP (Growth at Reasonable Price)".to_string(),
            category: "PEG Valuation Discipline".to_string(),
            methodology: "Targets profitable compounders where forward earnings growth outpaces the P/E multiple (PEG <= 1.35x).".to_string(),
            conviction_score: garp_score,
            verdict: discipline_verdict(garp_score),
            commentary: format!(
                "Compares {sym}'s {:+.1}% growth trajectory against {} ({}).",
                eg,
                fmt_opt_mult(fpe_opt, "P/E"),
                effective_peg_opt
                    .map(|p| format!("PEG {p:.2}x"))
                    .unwrap_or_else(|| "PEG unrated".to_string())
            ),
            checks: garp_checks,
        },
        FactorDisciplineEvaluation {
            id: "macro_trend_acceleration".to_string(),
            title: "Global Macro & Trend Leadership".to_string(),
            category: "Fractal Persistence & Growth Acceleration".to_string(),
            methodology: "Aligns 12-month forward earnings acceleration with primary 50D/120D price trend leadership, Hurst persistence, and tight drawdown control.".to_string(),
            conviction_score: trend_score,
            verdict: discipline_verdict(trend_score),
            commentary: format!(
                "Scores {sym} on {:+.1}% forward trajectory, Hurst H={:.2}, and price relative to its ${:.2} macro trend.",
                eg, hurst_val, sma_macro
            ),
            checks: trend_checks,
        },
        FactorDisciplineEvaluation {
            id: "roc_inflection".to_string(),
            title: "Rate-of-Change & Squeeze Inflection".to_string(),
            category: "Velocity Acceleration & Breakout".to_string(),
            methodology: "Detects secular innovators with accelerating momentum and volatility squeezes inflecting higher while filtering out stagnant value traps.".to_string(),
            conviction_score: roc_score,
            verdict: discipline_verdict(roc_score),
            commentary: format!(
                "Measures {sym}'s 20D velocity ({:+.1}%) vs. 60D baseline ({:+.1}%) alongside {}.",
                ret_20d,
                ret_60d,
                fmt_opt_pct(gross_m_opt, "gross margin")
            ),
            checks: roc_checks,
        },
        FactorDisciplineEvaluation {
            id: "scalable_compounder".to_string(),
            title: "Secular Operating-Margin Scale".to_string(),
            category: "Gross Margin & EPS Expansion".to_string(),
            methodology: "Focuses on high-gross-margin businesses whose forward P/E compresses below trailing P/E via multi-quarter earnings growth.".to_string(),
            conviction_score: comp_score,
            verdict: discipline_verdict(comp_score),
            commentary: format!(
                "Weighs {sym}'s {} and forward multiple compression ({} vs {}).",
                fmt_opt_pct(gross_m_opt, "gross margin"),
                fmt_opt_mult(fpe_opt, "Fwd"),
                fmt_opt_mult(tpe_opt, "Trail")
            ),
            checks: comp_checks,
        },
        FactorDisciplineEvaluation {
            id: "dividend_fcf_yield".to_string(),
            title: "Shareholder Yield & Income".to_string(),
            category: "Cash Distribution & Low-Beta Compounding".to_string(),
            methodology: "Selects securities delivering durable cash dividend or fund distributions backed by healthy profit margins and low market beta.".to_string(),
            conviction_score: div_score,
            verdict: discipline_verdict(div_score),
            commentary: format!(
                "Evaluates {sym}'s {:.2}% cash distribution yield against beta {:.2} and {:.1}% volatility.",
                div_y, beta_val, ann_vol
            ),
            checks: div_checks,
        },
        FactorDisciplineEvaluation {
            id: "low_vol_diversification".to_string(),
            title: "Minimum-Variance & Core Ballast".to_string(),
            category: "Defensive Volatility & Index Anchor".to_string(),
            methodology: "Prioritizes broad multi-holding index diversification, low realized volatility, and steady cash yield.".to_string(),
            conviction_score: index_score,
            verdict: discipline_verdict(index_score),
            commentary: if is_fund {
                format!("{sym} qualifies as a diversified multi-holding core allocation vehicle.")
            } else {
                format!(
                    "{sym} ({:.1}% annualized vol) is evaluated as a single-issuer sleeve on defensive variance criteria.",
                    ann_vol
                )
            },
            checks: index_checks,
        },
        FactorDisciplineEvaluation {
            id: "contrarian_reversion".to_string(),
            title: "Statistical Mean-Reversion & OU".to_string(),
            category: "Oversold Z-Score & Half-Life Snapback".to_string(),
            methodology: "Identifies fundamentally solvent securities trading at negative Z-score dislocations with anti-persistent Hurst / short Ornstein-Uhlenbeck half-life.".to_string(),
            conviction_score: contrarian_score,
            verdict: discipline_verdict(contrarian_score),
            commentary: format!(
                "Inspects {sym} for oversold asymmetry (Z {:+.2}SD, RSI {:.1}, OU Half-Life {:.1} bars).",
                z_score, rsi, half_life_val
            ),
            checks: contrarian_checks,
        },
        FactorDisciplineEvaluation {
            id: "risk_parity_all_weather".to_string(),
            title: "All-Weather Regime Resilience".to_string(),
            category: "Balanced Carry, Macro Trend & Tail Control".to_string(),
            methodology: "Balances controlled volatility, constructive macro structure, moderate beta, and positive yield or catalyst carry across economic regimes.".to_string(),
            conviction_score: all_weather_score,
            verdict: discipline_verdict(all_weather_score),
            commentary: format!(
                "Scores {sym}'s cross-regime resilience ({:.1}% vol, Beta {:.2}, Macro ${:.2}).",
                ann_vol, beta_val, sma_macro
            ),
            checks: all_weather_checks,
        },
    ]
}

fn score_checks(checks: &[RubricCriterionCheck]) -> f64 {
    if checks.is_empty() {
        return 50.0;
    }
    let passed = checks.iter().filter(|c| c.passed).count() as f64;
    round2((passed / checks.len() as f64) * 100.0)
}

fn discipline_verdict(score: f64) -> String {
    if score >= 85.0 {
        "STRONG BUY"
    } else if score >= 70.0 {
        "BUY"
    } else if score >= 55.0 {
        "HOLD"
    } else if score >= 40.0 {
        "REDUCE"
    } else {
        "SELL"
    }
    .to_string()
}

fn score_to_letter_grade(score: f64) -> String {
    if score >= 90.0 {
        "A+"
    } else if score >= 83.0 {
        "A"
    } else if score >= 77.0 {
        "A-"
    } else if score >= 71.0 {
        "B+"
    } else if score >= 64.0 {
        "B"
    } else if score >= 57.0 {
        "B-"
    } else if score >= 50.0 {
        "C+"
    } else if score >= 43.0 {
        "C"
    } else if score >= 35.0 {
        "D"
    } else {
        "F"
    }
    .to_string()
}

fn score_news_catalysts(articles: &[NewsArticleInput]) -> (Vec<ScoredNewsItem>, f64, String) {
    let pos_words = [
        "beat",
        "beats",
        "surge",
        "surges",
        "surged",
        "upgrade",
        "upgrades",
        "upgraded",
        "buy",
        "buyback",
        "repurchase",
        "bull",
        "bullish",
        "record",
        "growth",
        "profit",
        "profitable",
        "partnership",
        "launch",
        "launches",
        "dividend",
        "outperform",
        "rally",
        "rallies",
        "strong",
        "approval",
        "approved",
        "raises",
        "raised",
        "accelerate",
        "accelerates",
        "breakthrough",
        "expansion",
    ];
    let neg_words = [
        "miss",
        "misses",
        "missed",
        "downgrade",
        "downgrades",
        "downgraded",
        "probe",
        "charges",
        "fraud",
        "lawsuit",
        "plunge",
        "plunges",
        "plunged",
        "cut",
        "cuts",
        "lowered",
        "scrutiny",
        "warning",
        "warns",
        "weak",
        "loss",
        "losses",
        "investigation",
        "ban",
        "bans",
        "banned",
        "tariff",
        "tariffs",
        "recall",
        "recalls",
        "default",
        "bankruptcy",
        "selloff",
        "slump",
    ];
    let negations = [
        "not",
        "no",
        "never",
        "without",
        "avoids",
        "avoided",
        "dismissed",
        "dropped",
        "settled",
        "clears",
        "cleared",
    ];

    let mut out = Vec::with_capacity(articles.len());
    let mut sum_score = 0.0;

    for a in articles.iter().take(10) {
        let lower_full = format!("{} {}", a.title, a.summary).to_lowercase();
        let tokens: Vec<&str> = lower_full
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|t| !t.is_empty())
            .collect();

        let mut net_pts = 0.0_f64;

        // Compound financial phrase overrides before single-token scan
        for pair in tokens.windows(2) {
            match (pair[0], pair[1]) {
                (
                    "cost" | "costs" | "debt" | "expense",
                    "cut" | "cuts" | "reduction" | "paydown",
                )
                | ("cut" | "cuts" | "reduces" | "reduced", "debt" | "costs" | "losses")
                | (
                    "lawsuit" | "probe" | "charges" | "investigation",
                    "dismissed" | "dropped" | "settled" | "cleared",
                )
                | ("rate", "cut" | "cuts") => {
                    net_pts += 1.8;
                }
                (
                    "guidance" | "forecast" | "outlook" | "dividend",
                    "cut" | "cuts" | "lowered" | "slashed",
                ) => {
                    net_pts -= 1.2;
                }
                _ => {}
            }
        }

        for (idx, &tok) in tokens.iter().enumerate() {
            let win_start = idx.saturating_sub(3);
            let has_negation = tokens[win_start..idx]
                .iter()
                .any(|prev| negations.contains(prev))
                || tokens
                    .get(idx + 1)
                    .map(|next| matches!(*next, "dismissed" | "dropped" | "settled" | "cleared"))
                    .unwrap_or(false);

            if pos_words.contains(&tok) {
                net_pts += if has_negation { -0.8 } else { 1.0 };
            } else if neg_words.contains(&tok) {
                net_pts += if has_negation { 0.5 } else { -1.0 };
            }
        }

        let s = (net_pts * 0.35).clamp(-1.0, 1.0);
        let label = if s >= 0.25 {
            "Bullish Catalyst"
        } else if s <= -0.25 {
            "Risk / Headwind"
        } else {
            "Neutral Update"
        };
        sum_score += s;
        out.push(ScoredNewsItem {
            title: a.title.clone(),
            summary: a.summary.clone(),
            source: a.source.clone(),
            published_at: a.published_at.clone(),
            url: a.url.clone(),
            sentiment_label: label.to_string(),
            sentiment_score: round2(s),
        });
    }

    let avg = if out.is_empty() {
        0.0
    } else {
        sum_score / out.len() as f64
    };
    let overall_label = if avg >= 0.18 {
        "Positive Catalyst Tape"
    } else if avg <= -0.18 {
        "Cautious / Headwind Tape"
    } else {
        "Balanced Headline Tape"
    }
    .to_string();

    (out, avg, overall_label)
}

fn round2(v: f64) -> f64 {
    if v.is_finite() {
        (v * 100.0).round() / 100.0
    } else {
        0.0
    }
}

fn round4(v: f64) -> f64 {
    if v.is_finite() {
        (v * 10_000.0).round() / 10_000.0
    } else {
        0.0
    }
}

#[allow(clippy::too_many_arguments)]
fn build_technical_structure_and_zones(
    candles: &[Candle],
    indicators: &[crate::types::IndicatorPoint],
    last_price: f64,
    ema_fast: f64,
    ema_slow: f64,
    sma_macro: f64,
    rsi: f64,
    adx: f64,
    atr: f64,
    high_52w: f64,
    low_52w: f64,
    is_squeeze: bool,
) -> (ActionablePriceZones, TechnicalStructureGuide) {
    let n = candles.len();
    // Separate the most recent 4 bars from the prior 20-day and 60-day structural windows
    // so genuine breakouts above prior resistance or breakdowns below prior support are detected accurately.
    let recent_breakout_bars = 4_usize.min(n.saturating_sub(5));
    let prior_end = n.saturating_sub(recent_breakout_bars).min(n);
    let prior_20_start = prior_end.saturating_sub(22);
    let prior_60_start = prior_end.saturating_sub(62);

    let prior_20 = &candles[prior_20_start..prior_end];
    let prior_60 = &candles[prior_60_start..prior_end];

    let raw_res_20 = prior_20
        .iter()
        .map(|c| c.high)
        .fold(f64::NEG_INFINITY, f64::max);
    let prior_res_20 = if raw_res_20.is_finite() && raw_res_20 > 0.0 {
        raw_res_20
    } else {
        last_price
    };
    let raw_sup_20 = prior_20.iter().map(|c| c.low).fold(f64::INFINITY, f64::min);
    let prior_sup_20 = if raw_sup_20.is_finite() && raw_sup_20 > 0.0 {
        raw_sup_20
    } else {
        last_price
    };
    let prior_res_60 = prior_60.iter().map(|c| c.high).fold(prior_res_20, f64::max);
    let prior_sup_60 = prior_60.iter().map(|c| c.low).fold(prior_sup_20, f64::min);

    // Volume participation & accumulation/distribution over last 20 sessions
    let vol_window = &candles[n.saturating_sub(20)..];
    let avg_vol_20 = if vol_window.is_empty() {
        1.0
    } else {
        (vol_window.iter().map(|c| c.volume.max(0.0)).sum::<f64>() / vol_window.len() as f64)
            .max(1e-6)
    };
    let last_vol = candles.last().map(|c| c.volume.max(0.0)).unwrap_or(0.0);
    let rel_vol = if avg_vol_20 > 1e-5 && last_vol > 0.0 {
        (last_vol / avg_vol_20).clamp(0.05, 12.0)
    } else {
        1.0
    };

    let mut up_vol_sum = 0.0_f64;
    let mut down_vol_sum = 0.0_f64;
    for i in n.saturating_sub(20)..n {
        let prev_c = if i > 0 {
            candles[i - 1].close
        } else {
            candles[i].open
        };
        if candles[i].close >= prev_c {
            up_vol_sum += candles[i].volume.max(0.0);
        } else {
            down_vol_sum += candles[i].volume.max(0.0);
        }
    }
    let up_down_vol_ratio = if down_vol_sum > 1e-5 {
        (up_vol_sum / down_vol_sum).clamp(0.15, 6.0)
    } else if up_vol_sum > 0.0 {
        2.5
    } else {
        1.0
    };

    // MACD telemetry & recent crossover / slope detection
    let last_ind = indicators.last();
    let prev_ind = if indicators.len() >= 2 {
        Some(&indicators[indicators.len() - 2])
    } else {
        None
    };
    let ind_3_ago = if indicators.len() >= 4 {
        Some(&indicators[indicators.len() - 4])
    } else {
        prev_ind
    };

    let macd_line = last_ind.and_then(|i| i.macd_line).unwrap_or(0.0);
    let macd_sig = last_ind.and_then(|i| i.macd_signal).unwrap_or(0.0);
    let macd_hist = last_ind.and_then(|i| i.macd_hist).unwrap_or(0.0);
    let prev_hist = prev_ind.and_then(|i| i.macd_hist).unwrap_or(macd_hist);
    let hist_3_ago = ind_3_ago.and_then(|i| i.macd_hist).unwrap_or(prev_hist);
    let hist_rising = macd_hist > hist_3_ago;

    let recent_bull_cross = indicators[indicators.len().saturating_sub(4)..]
        .windows(2)
        .any(|w| w[0].macd_hist.unwrap_or(0.0) <= 0.0 && w[1].macd_hist.unwrap_or(0.0) > 0.0);
    let recent_bear_cross = indicators[indicators.len().saturating_sub(4)..]
        .windows(2)
        .any(|w| w[0].macd_hist.unwrap_or(0.0) >= 0.0 && w[1].macd_hist.unwrap_or(0.0) < 0.0);

    // Determine Support & Resistance Breakout / Breakdown State
    let broke_res_60 = prior_end < n && last_price > prior_res_60 * 1.0015;
    let broke_res_20 = prior_end < n && last_price > prior_res_20 * 1.0025;
    let broke_sup_60 = prior_end < n && last_price < prior_sup_60 * 0.9985;
    let broke_sup_20 = prior_end < n && last_price < prior_sup_20 * 0.9975;

    let (
        sr_code,
        sr_badge,
        sr_tone,
        sr_headline,
        sr_instruction,
        active_support,
        major_support,
        active_resistance,
        major_resistance,
        broken_level,
        event_ts,
        event_label,
    ) = if broke_res_60 || broke_res_20 {
        let broken = if broke_res_60 {
            prior_res_60
        } else {
            prior_res_20
        };
        let window_lbl = if broke_res_60 { "60-day" } else { "20-day" };
        let pct_above = ((last_price - broken) / broken.max(1e-9)) * 100.0;
        let next_res = if high_52w > last_price * 1.012 {
            high_52w
        } else {
            last_price + 2.0 * atr
        };
        let far_res = next_res.max(last_price + 3.2 * atr);
        let ev_ts = candles[prior_end..]
            .iter()
            .find(|c| c.close > broken)
            .or_else(|| candles.last())
            .map(|c| c.timestamp);
        let vol_note = if rel_vol >= 1.15 || up_down_vol_ratio >= 1.2 {
            format!(
                "Volume confirms buyer conviction ({:.2}x 20D avg, {:.2}x up/down flow).",
                rel_vol, up_down_vol_ratio
            )
        } else {
            format!(
                "Breakout occurred on {:.2}x 20D average volume — watch for a successful retest of ${:.2} to confirm strength.",
                rel_vol, broken
            )
        };
        (
            "PRIOR_RESISTANCE_BROKEN".to_string(),
            "PRIOR RESISTANCE BROKEN".to_string(),
            "bullish".to_string(),
            format!(
                "Cleared prior {} resistance at ${:.2} (+{:.2}% breakout)",
                window_lbl, broken, pct_above
            ),
            format!(
                "Former resistance at ${:.2} now flips into your primary pullback support floor. {} Holding daily closes above ${:.2} keeps the upward breakout targeting ${:.2}.",
                broken, vol_note, broken, next_res
            ),
            broken,
            prior_sup_20.min(broken - 1.5 * atr).max(0.01),
            next_res,
            far_res,
            Some(round2(broken)),
            ev_ts,
            Some(format!("RES BROKEN ${:.2}", broken)),
        )
    } else if broke_sup_60 || broke_sup_20 {
        let broken = if broke_sup_60 {
            prior_sup_60
        } else {
            prior_sup_20
        };
        let window_lbl = if broke_sup_60 { "60-day" } else { "20-day" };
        let pct_below = ((broken - last_price) / broken.max(1e-9)) * 100.0;
        let next_sup = if low_52w < last_price * 0.985 && low_52w > 0.0 {
            low_52w.max(last_price - 3.0 * atr)
        } else {
            (last_price - 1.8 * atr).max(0.01)
        };
        let far_sup = (next_sup - 1.4 * atr).max(0.01);
        let ev_ts = candles[prior_end..]
            .iter()
            .find(|c| c.close < broken)
            .or_else(|| candles.last())
            .map(|c| c.timestamp);
        (
            "PRIOR_SUPPORT_BROKEN".to_string(),
            "PRIOR SUPPORT BROKEN".to_string(),
            "bearish".to_string(),
            format!(
                "Slipped -{:.2}% below prior {} support floor (${:.2})",
                pct_below, window_lbl, broken
            ),
            format!(
                "Breakdown alert: former support at ${:.2} now acts as overhead supply resistance. Wait for price to reclaim ${:.2} on expanding volume or stabilize near next demand support (${:.2}) before adding.",
                broken, broken, next_sup
            ),
            next_sup,
            far_sup,
            broken,
            prior_res_20.max(broken + 1.5 * atr),
            Some(round2(broken)),
            ev_ts,
            Some(format!("SUP BROKEN ${:.2}", broken)),
        )
    } else {
        let dist_to_res_pct = ((prior_res_20 - last_price) / last_price.max(1e-9)) * 100.0;
        let dist_to_sup_pct = ((last_price - prior_sup_20) / last_price.max(1e-9)) * 100.0;
        if dist_to_res_pct <= 1.8 {
            (
                "TESTING_RESISTANCE".to_string(),
                "TESTING RESISTANCE CEILING".to_string(),
                "warning".to_string(),
                format!(
                    "Pressing within {:.2}% of prior 20-day resistance (${:.2})",
                    dist_to_res_pct.max(0.0),
                    prior_res_20
                ),
                format!(
                    "Price is challenging overhead supply at ${:.2}. Look for a decisive daily close above ${:.2} with >1.2x average volume to confirm an upward breakout toward ${:.2}; avoid chasing into resistance without volume.",
                    prior_res_20,
                    prior_res_20,
                    prior_res_60.max(prior_res_20 + 1.5 * atr)
                ),
                prior_sup_20,
                prior_sup_60.min(prior_sup_20),
                prior_res_20,
                prior_res_60.max(high_52w),
                None,
                None,
                None,
            )
        } else if dist_to_sup_pct <= 2.0 {
            (
                "TESTING_SUPPORT".to_string(),
                "TESTING SUPPORT FLOOR".to_string(),
                "neutral".to_string(),
                format!(
                    "Holding +{:.2}% above prior 20-day support floor (${:.2})",
                    dist_to_sup_pct.max(0.0),
                    prior_sup_20
                ),
                format!(
                    "Price is testing buyer demand near ${:.2}. Favorable risk/reward zone if RSI holds/reclaims 35+ and MACD histogram turns higher; a daily close below ${:.2} warns of a support breakdown.",
                    prior_sup_20,
                    (prior_sup_20 - 0.8 * atr).max(0.01)
                ),
                prior_sup_20,
                prior_sup_60.min(low_52w.max(0.01)),
                prior_res_20,
                prior_res_60.max(high_52w),
                None,
                None,
                None,
            )
        } else {
            (
                "ACTIVE_STRUCTURE_CHANNEL".to_string(),
                "BETWEEN SUPPORT & RESISTANCE".to_string(),
                if last_price >= ema_slow {
                    "bullish".to_string()
                } else {
                    "neutral".to_string()
                },
                format!(
                    "Trading between ${:.2} support (-{:.1}%) and ${:.2} resistance (+{:.1}%)",
                    prior_sup_20, dist_to_sup_pct, prior_res_20, dist_to_res_pct
                ),
                format!(
                    "Mid-channel structure: staged accumulation favors pullbacks toward ${:.2}–${:.2}. A close above ${:.2} triggers an upside breakout, while a close below ${:.2} breaks structural support.",
                    prior_sup_20,
                    (last_price - 0.6 * atr).max(prior_sup_20),
                    prior_res_20,
                    prior_sup_20
                ),
                prior_sup_20,
                prior_sup_60.min(prior_sup_20),
                prior_res_20,
                prior_res_60.max(high_52w),
                None,
                None,
                None,
            )
        }
    };

    let support_level = round2(active_support.max(0.01));
    let major_support_level = round2(major_support.min(support_level).max(0.01));
    let resistance_level = round2(active_resistance.max(last_price + 0.25 * atr));
    let major_resistance_level = round2(major_resistance.max(resistance_level));
    let accumulation_low = round2((last_price - 0.85 * atr).max(support_level));
    let accumulation_high = round2((last_price + 0.30 * atr).min(resistance_level));
    let protective_stop = round2(
        (support_level - 1.15 * atr)
            .max(last_price * 0.82)
            .max(0.01),
    );
    let safe_px = last_price.max(1e-9);
    let risk_to_stop_pct = round2((((last_price - protective_stop) / safe_px) * 100.0).max(0.15));
    let upside_to_resistance_pct =
        round2((((resistance_level - last_price) / safe_px) * 100.0).max(0.0));
    let upside_to_major_pct =
        round2((((major_resistance_level - last_price) / safe_px) * 100.0).max(0.0));
    let reward_target_pct = if upside_to_resistance_pct >= 1.2 {
        upside_to_resistance_pct
    } else {
        upside_to_major_pct.max(upside_to_resistance_pct)
    };
    let reward_risk_ratio =
        round2((reward_target_pct / risk_to_stop_pct.max(0.25)).clamp(0.0, 25.0));
    let drawdown_from_52w_high_pct = if high_52w > 1e-9 {
        round2((((high_52w - last_price) / high_52w) * 100.0).max(0.0))
    } else {
        0.0
    };
    let recovery_to_52w_high_pct = round2((((high_52w - last_price) / safe_px) * 100.0).max(0.0));

    // 1. Volume Signal Card
    let vol_signal = if avg_vol_20 <= 1.0 && last_vol <= 0.0 {
        IndicatorTrendSignal {
            indicator: "Volume Participation (20D)".to_string(),
            reading: "NAV / Index Feed".to_string(),
            direction_badge: "NAV PRICING".to_string(),
            tone: "neutral".to_string(),
            guidance: "End-of-day NAV series does not report intraday exchange share volume; rely on MACD, RSI, and moving-average trend alignment.".to_string(),
        }
    } else if up_down_vol_ratio >= 1.22 && rel_vol >= 1.10 {
        IndicatorTrendSignal {
            indicator: "Volume Participation (20D)".to_string(),
            reading: format!("{:.2}x 20D Avg · {:.2}x Up/Down Flow", rel_vol, up_down_vol_ratio),
            direction_badge: "UPWARD ACCUMULATION".to_string(),
            tone: "bullish".to_string(),
            guidance: format!(
                "Up-day volume is {:.2}x heavier than down-day volume with {:.2}x recent turnover, confirming institutional buying behind upward moves.",
                up_down_vol_ratio, rel_vol
            ),
        }
    } else if up_down_vol_ratio >= 1.15 {
        IndicatorTrendSignal {
            indicator: "Volume Participation (20D)".to_string(),
            reading: format!("{:.2}x 20D Avg · {:.2}x Up/Down Flow", rel_vol, up_down_vol_ratio),
            direction_badge: "CONSTRUCTIVE DEMAND".to_string(),
            tone: "bullish".to_string(),
            guidance: format!(
                "20-session buying volume outweighs selling volume ({:.2}x ratio), supporting an upward bias on dips.",
                up_down_vol_ratio
            ),
        }
    } else if up_down_vol_ratio <= 0.82 && rel_vol >= 1.10 {
        IndicatorTrendSignal {
            indicator: "Volume Participation (20D)".to_string(),
            reading: format!("{:.2}x 20D Avg · {:.2}x Up/Down Flow", rel_vol, up_down_vol_ratio),
            direction_badge: "DOWNWARD DISTRIBUTION".to_string(),
            tone: "bearish".to_string(),
            guidance: format!(
                "Heavier volume is occurring on red down-days ({:.2}x up/down ratio, {:.2}x avg turnover), signaling active institutional distribution.",
                up_down_vol_ratio, rel_vol
            ),
        }
    } else if up_down_vol_ratio <= 0.88 {
        IndicatorTrendSignal {
            indicator: "Volume Participation (20D)".to_string(),
            reading: format!("{:.2}x 20D Avg · {:.2}x Up/Down Flow", rel_vol, up_down_vol_ratio),
            direction_badge: "SELLING PRESSURE".to_string(),
            tone: "warning".to_string(),
            guidance: "Down-day volume exceeds up-day volume over the past 20 sessions; demand a high-volume reversal bar before assuming a bottom.".to_string(),
        }
    } else {
        IndicatorTrendSignal {
            indicator: "Volume Participation (20D)".to_string(),
            reading: format!("{:.2}x 20D Avg · {:.2}x Up/Down Flow", rel_vol, up_down_vol_ratio),
            direction_badge: "BALANCED VOLUME".to_string(),
            tone: "neutral".to_string(),
            guidance: "Up-day and down-day volume are balanced; watch for a >1.3x volume expansion to validate the next directional break.".to_string(),
        }
    };

    // 2. MACD (12, 26, 9) Signal Card
    let macd_signal_card = if recent_bull_cross || (macd_hist > 0.0 && hist_rising) {
        IndicatorTrendSignal {
            indicator: "MACD (12, 26, 9) Momentum".to_string(),
            reading: format!(
                "MACD {:+.2} · Sig {:+.2} · Hist {:+.2}",
                macd_line, macd_sig, macd_hist
            ),
            direction_badge: if recent_bull_cross {
                "BULLISH CROSSOVER (UPWARD)".to_string()
            } else {
                "UPWARD ACCELERATION".to_string()
            },
            tone: "bullish".to_string(),
            guidance: if macd_line >= 0.0 {
                "MACD is above its signal line and above zero with an expanding positive histogram — strong upward trend momentum.".to_string()
            } else {
                "MACD crossed above its signal line with rising histogram bars — early upward momentum recovery turning up from oversold territory.".to_string()
            },
        }
    } else if macd_hist > 0.0 && !hist_rising {
        IndicatorTrendSignal {
            indicator: "MACD (12, 26, 9) Momentum".to_string(),
            reading: format!("MACD {:+.2} · Sig {:+.2} · Hist {:+.2}", macd_line, macd_sig, macd_hist),
            direction_badge: "UPTREND COOLING".to_string(),
            tone: "neutral".to_string(),
            guidance: "MACD remains positive above its signal line, but shrinking histogram bars show upward speed is moderating into consolidation.".to_string(),
        }
    } else if recent_bear_cross || (macd_hist < 0.0 && !hist_rising) {
        IndicatorTrendSignal {
            indicator: "MACD (12, 26, 9) Momentum".to_string(),
            reading: format!("MACD {:+.2} · Sig {:+.2} · Hist {:+.2}", macd_line, macd_sig, macd_hist),
            direction_badge: if recent_bear_cross {
                "BEARISH CROSSOVER (DOWNWARD)".to_string()
            } else {
                "DOWNWARD MOMENTUM".to_string()
            },
            tone: "bearish".to_string(),
            guidance: "MACD is below its signal line with deepening negative histogram bars — downward momentum is active; wait for histogram bars to flatten before catching knives.".to_string(),
        }
    } else {
        IndicatorTrendSignal {
            indicator: "MACD (12, 26, 9) Momentum".to_string(),
            reading: format!("MACD {:+.2} · Sig {:+.2} · Hist {:+.2}", macd_line, macd_sig, macd_hist),
            direction_badge: "DOWNSIDE DECELERATING".to_string(),
            tone: "warning".to_string(),
            guidance: "MACD is still below its signal line, but rising negative histogram bars indicate downward selling pressure is losing force — watch for a bullish signal crossover.".to_string(),
        }
    };

    // 3. Wilder RSI (14) Signal Card
    let rsi_card = if rsi >= 70.0 {
        IndicatorTrendSignal {
            indicator: "Wilder RSI (14) Strength".to_string(),
            reading: format!("RSI {:.1} (ADX {:.1})", rsi, adx),
            direction_badge: "OVERBOUGHT STRETCH".to_string(),
            tone: "warning".to_string(),
            guidance: "Strong upward trend, but RSI >= 70 signals short-term extension. Avoid chasing vertical spikes; stage entries on pullbacks toward the 20-day EMA.".to_string(),
        }
    } else if rsi >= 53.0 {
        IndicatorTrendSignal {
            indicator: "Wilder RSI (14) Strength".to_string(),
            reading: format!("RSI {:.1} (ADX {:.1})", rsi, adx),
            direction_badge: "UPWARD BULLISH ZONE".to_string(),
            tone: "bullish".to_string(),
            guidance: "RSI is holding firmly in the 53–69 bullish regime above the 50 midline, confirming upward trend control without overbought exhaustion.".to_string(),
        }
    } else if rsi >= 45.0 {
        IndicatorTrendSignal {
            indicator: "Wilder RSI (14) Strength".to_string(),
            reading: format!("RSI {:.1} (ADX {:.1})", rsi, adx),
            direction_badge: "NEUTRAL MIDLINE (45–53)".to_string(),
            tone: "neutral".to_string(),
            guidance: "Momentum is balanced near the 50 equilibrium line; a push above 54 favors upward continuation while a drop under 44 shifts momentum downward.".to_string(),
        }
    } else if rsi <= 33.0 {
        IndicatorTrendSignal {
            indicator: "Wilder RSI (14) Strength".to_string(),
            reading: format!("RSI {:.1} (ADX {:.1})", rsi, adx),
            direction_badge: "OVERSOLD BOUNCE WATCH".to_string(),
            tone: "warning".to_string(),
            guidance: "Downward selling is stretched (RSI <= 33). Watch for support stabilization at the floor rather than panic-selling into exhaustion.".to_string(),
        }
    } else {
        IndicatorTrendSignal {
            indicator: "Wilder RSI (14) Strength".to_string(),
            reading: format!("RSI {:.1} (ADX {:.1})", rsi, adx),
            direction_badge: "DOWNWARD BEARISH ZONE".to_string(),
            tone: "bearish".to_string(),
            guidance: "RSI is suppressed below 45, reflecting downward seller control; wait for RSI to reclaim 50 to confirm a durable trend reversal.".to_string(),
        }
    };

    // 4. Moving-Average Trend Stack Card
    let ma_card = if last_price >= ema_fast && ema_fast >= ema_slow && ema_slow >= sma_macro {
        IndicatorTrendSignal {
            indicator: "Trend Stack (20D · 50D · 120D)".to_string(),
            reading: format!("Px ${:.2} > 20D ${:.2} > 50D ${:.2}", last_price, ema_fast, ema_slow),
            direction_badge: "FULL UPWARD ALIGNMENT".to_string(),
            tone: "bullish".to_string(),
            guidance: format!(
                "Price leads a rising 20D EMA (${:.2}), 50D trend (${:.2}), and 120D macro baseline (${:.2}) — textbook institutional uptrend alignment.",
                ema_fast, ema_slow, sma_macro
            ),
        }
    } else if last_price >= sma_macro && last_price < ema_fast {
        IndicatorTrendSignal {
            indicator: "Trend Stack (20D · 50D · 120D)".to_string(),
            reading: format!("20D ${:.2} · Px ${:.2} · 120D ${:.2}", ema_fast, last_price, sma_macro),
            direction_badge: "PULLBACK IN UPTREND".to_string(),
            tone: "neutral".to_string(),
            guidance: format!(
                "Long-term macro uptrend holds above the 120D line (${:.2}), while short-term price digests below the 20D EMA (${:.2}). Reclaiming ${:.2} resumes upward momentum.",
                sma_macro, ema_fast, ema_fast
            ),
        }
    } else if last_price < ema_fast && ema_fast < ema_slow && last_price < sma_macro {
        IndicatorTrendSignal {
            indicator: "Trend Stack (20D · 50D · 120D)".to_string(),
            reading: format!("Px ${:.2} < 20D ${:.2} < 50D ${:.2}", last_price, ema_fast, ema_slow),
            direction_badge: "FULL DOWNWARD STACK".to_string(),
            tone: "bearish".to_string(),
            guidance: format!(
                "Price trades below declining 20D (${:.2}), 50D (${:.2}), and 120D (${:.2}) averages — downward trend dominates until ${:.2} is reclaimed.",
                ema_fast, ema_slow, sma_macro, ema_fast
            ),
        }
    } else {
        IndicatorTrendSignal {
            indicator: "Trend Stack (20D · 50D · 120D)".to_string(),
            reading: format!("20D ${:.2} · 50D ${:.2} · 120D ${:.2}", ema_fast, ema_slow, sma_macro),
            direction_badge: "TRANSITIONAL / INFLECTION".to_string(),
            tone: "neutral".to_string(),
            guidance: format!(
                "Moving averages are crossing between regimes (50D ${:.2} vs 120D ${:.2}); rely on support (${:.2}) and resistance (${:.2}) breakouts for directional confirmation.",
                ema_slow, sma_macro, support_level, resistance_level
            ),
        }
    };

    // Synthesize overall trend verdict across price structure, MACD, RSI & Volume
    let mut bull_votes = 0_i32;
    let mut bear_votes = 0_i32;
    if last_price >= ema_slow {
        bull_votes += 1;
    } else {
        bear_votes += 1;
    }
    if last_price >= sma_macro {
        bull_votes += 1;
    } else {
        bear_votes += 1;
    }
    if macd_hist > 0.0 {
        bull_votes += 1;
    } else {
        bear_votes += 1;
    }
    if rsi >= 52.0 {
        bull_votes += 1;
    } else if rsi <= 45.0 {
        bear_votes += 1;
    }
    if up_down_vol_ratio >= 1.15 {
        bull_votes += 1;
    } else if up_down_vol_ratio <= 0.85 {
        bear_votes += 1;
    }

    let (overall_direction, overall_tone, overall_summary) = if is_squeeze
        && (bull_votes - bear_votes).abs() <= 2
    {
        (
            "VOLATILITY SQUEEZE COIL".to_string(),
            "warning".to_string(),
            format!(
                "Bollinger Bandwidth is tightly compressed between ${:.2} support and ${:.2} resistance — coiling energy typically precedes a sharp directional breakout.",
                support_level, resistance_level
            ),
        )
    } else if bull_votes >= 4 {
        (
            "CONFIRMED UPWARD TREND".to_string(),
            "bullish".to_string(),
            format!(
                "{}/5 trend pillars align upward (Price vs MAs, MACD {:+.2}, RSI {:.1}, {:.2}x Up/Down Volume). Favor holding strength or buying pullbacks above ${:.2} support.",
                bull_votes, macd_hist, rsi, up_down_vol_ratio, support_level
            ),
        )
    } else if bear_votes >= 4 {
        (
            "DOWNWARD TREND PRESSURE".to_string(),
            "bearish".to_string(),
            format!(
                "{}/5 trend pillars point downward (MACD {:+.2}, RSI {:.1}, {:.2}x Up/Down Volume). Respect protective support at ${:.2} and wait for price to reclaim ${:.2} before sizing up.",
                bear_votes, macd_hist, rsi, up_down_vol_ratio, support_level, ema_fast
            ),
        )
    } else {
        (
            "MIXED / CONSOLIDATING TREND".to_string(),
            "neutral".to_string(),
            format!(
                "Indicators show a transitional range ({} bullish vs {} bearish signals; RSI {:.1}, MACD Hist {:+.2}). Trade the boundaries: accumulation near ${:.2} support, breakout confirmation above ${:.2}.",
                bull_votes, bear_votes, rsi, macd_hist, support_level, resistance_level
            ),
        )
    };

    let zones = ActionablePriceZones {
        support_level,
        major_support_level,
        accumulation_low,
        accumulation_high,
        resistance_level,
        major_resistance_level,
        protective_stop,
        risk_to_stop_pct,
        upside_to_resistance_pct,
        upside_to_major_pct,
        reward_risk_ratio,
        drawdown_from_52w_high_pct,
        recovery_to_52w_high_pct,
    };

    let guide = TechnicalStructureGuide {
        overall_direction,
        overall_tone,
        overall_summary,
        sr_status_code: sr_code,
        sr_status_badge: sr_badge,
        sr_tone,
        sr_headline,
        sr_instruction,
        prior_resistance: round2(prior_res_20),
        prior_support: round2(prior_sup_20),
        broken_level,
        event_bar_timestamp: event_ts,
        event_marker_label: event_label,
        relative_volume_20d: round2(rel_vol),
        up_down_volume_ratio_20d: round2(up_down_vol_ratio),
        macd_line: round4(macd_line),
        macd_signal: round4(macd_sig),
        macd_histogram: round4(macd_hist),
        indicator_signals: vec![vol_signal, macd_signal_card, rsi_card, ma_card],
    };

    (zones, guide)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stress_scenarios::generate_stress_scenario_candles;

    #[test]
    fn test_investor_dossier_and_pure_factor_disciplines() {
        let candles =
            generate_stress_scenario_candles("STRESS-REGIME", "1d", 260, 42, 1_750_000_000);
        let fund = FundamentalSnapshot {
            symbol: "TEST_ASSET".to_string(),
            trailing_pe: Some(18.5),
            forward_pe: Some(13.2),
            trailing_eps: Some(9.30),
            forward_eps: Some(13.50),
            gross_margin_pct: Some(74.5),
            net_margin_pct: Some(58.0),
            roe_pct: Some(85.0),
            debt_to_equity_pct: Some(14.0),
            ..Default::default()
        };
        let news = vec![NewsArticleInput {
            title: "Issuer beats quarterly growth estimates and raises guidance".to_string(),
            summary: "Strong demand drives record profit.".to_string(),
            source: "Live Feed".to_string(),
            published_at: "2026-12-28".to_string(),
            url: "https://example.org".to_string(),
        }];

        let dossier = build_investor_dossier("TEST_ASSET", &candles, &fund, &news);
        assert_eq!(dossier.factor_grades.len(), 5);
        assert_eq!(dossier.factor_disciplines.len(), 10);
        assert_eq!(dossier.technical_guide.indicator_signals.len(), 4);
        assert!(!dossier.rsi_14_series.is_empty());
        assert!(!dossier.macd_hist_series.is_empty());
        assert!(!dossier.volume_ma_20_series.is_empty());
        assert!(dossier.implied_eps_growth_pct.unwrap_or(0.0) > 30.0);
        assert!(dossier.peg_ratio.unwrap_or(99.0) < 0.6);

        // Verify resistance breakout detection when final bars surge above prior 60D high
        let mut breakout_candles = candles.clone();
        let prior_max = breakout_candles
            .iter()
            .map(|c| c.high)
            .fold(100.0_f64, f64::max);
        if let Some(last_bar) = breakout_candles.last_mut() {
            last_bar.open = prior_max * 1.01;
            last_bar.low = prior_max * 1.005;
            last_bar.high = prior_max * 1.04;
            last_bar.close = prior_max * 1.035;
            last_bar.volume *= 2.2;
        }
        let bo_dossier = build_investor_dossier("TEST_ASSET", &breakout_candles, &fund, &news);
        assert_eq!(
            bo_dossier.technical_guide.sr_status_code,
            "PRIOR_RESISTANCE_BROKEN"
        );
        assert!(dossier.price_zones.risk_to_stop_pct > 0.0);
        assert!(dossier.price_zones.reward_risk_ratio >= 0.0);
        assert!(dossier.fundamental_coverage_pct > 70.0);
        assert!(bo_dossier.technical_guide.broken_level.is_some());

        // Verify support breakdown detection when final bar drops below prior 60D low
        let mut breakdown_candles = candles.clone();
        let prior_min = breakdown_candles
            .iter()
            .map(|c| c.low)
            .fold(f64::INFINITY, f64::min);
        if let Some(last_bar) = breakdown_candles.last_mut() {
            last_bar.open = prior_min * 0.99;
            last_bar.high = prior_min * 0.995;
            last_bar.low = prior_min * 0.95;
            last_bar.close = prior_min * 0.96;
            last_bar.volume *= 2.0;
        }
        let bd_dossier = build_investor_dossier("TEST_ASSET", &breakdown_candles, &fund, &news);
        assert_eq!(
            bd_dossier.technical_guide.sr_status_code,
            "PRIOR_SUPPORT_BROKEN"
        );
        assert!(bd_dossier.technical_guide.broken_level.is_some());
    }

    #[test]
    fn test_word_boundary_and_negation_news_scoring() {
        let articles = vec![NewsArticleInput {
            title: "Bank executes cost cuts and debt reduction as lawsuit dismissed".to_string(),
            summary: "Bancorp avoids default and raises dividend.".to_string(),
            source: "UnitTest".to_string(),
            published_at: "2026-12-29".to_string(),
            url: "https://example.org".to_string(),
        }];
        let (items, avg, label) = score_news_catalysts(&articles);
        assert_eq!(items.len(), 1);
        assert!(
            avg > 0.20,
            "Expected positive score despite 'bank'/'cuts'/'debt'/'lawsuit', got {avg}"
        );
        assert_eq!(label, "Positive Catalyst Tape");
    }

    #[test]
    fn test_empty_dossier_is_insufficient_data_not_buy() {
        let dossier =
            build_investor_dossier("TEST_ASSET", &[], &FundamentalSnapshot::default(), &[]);
        assert_eq!(dossier.overall_verdict, "INSUFFICIENT DATA");
        assert_eq!(dossier.overall_score, 0.0);
    }

    #[test]
    fn test_price_only_dossier_uses_neutral_fundamentals_not_zero() {
        let candles =
            generate_stress_scenario_candles("STRESS-REGIME", "1d", 260, 42, 1_750_000_000);
        let dossier = build_investor_dossier(
            "STRESS-REGIME",
            &candles,
            &FundamentalSnapshot::default(),
            &[],
        );
        assert_ne!(dossier.overall_verdict, "INSUFFICIENT DATA");
        assert!(dossier.overall_score > 0.0);
        assert_eq!(dossier.factor_grades[0].score, 50.0);
        assert_eq!(dossier.factor_grades[2].score, 50.0);
    }

    #[test]
    fn test_multi_decade_12000_bar_dossier_preserves_full_history_and_trailing_52w_bounds() {
        let mut candles =
            generate_stress_scenario_candles("STRESS-REGIME", "1d", 12_000, 42, 1_760_000_000);
        // Inject an ancient 1985 price spike/trough far outside the trailing 252-day window
        candles[50].high = 99_999.0;
        candles[50].low = 0.01;

        let trailing_hi = candles[candles.len() - 252..]
            .iter()
            .map(|c| c.high)
            .fold(f64::NEG_INFINITY, f64::max);
        let trailing_lo = candles[candles.len() - 252..]
            .iter()
            .map(|c| c.low)
            .fold(f64::INFINITY, f64::min);

        let dossier = build_investor_dossier(
            "TEST_LONG_HISTORY",
            &candles,
            &FundamentalSnapshot::default(),
            &[],
        );
        assert_eq!(dossier.candles.len(), 12_000);
        assert!(dossier.ema_20_series.len() > 11_950);
        assert!(dossier.sma_120_series.len() > 11_850);
        assert!(dossier.rsi_14_series.len() > 11_950);
        assert!(dossier.macd_hist_series.len() > 11_950);
        assert!((dossier.high_52w - round2(trailing_hi)).abs() < 0.05);
        assert!((dossier.low_52w - round2(trailing_lo)).abs() < 0.05);
        assert!(dossier.high_52w < 90_000.0);
    }
}
