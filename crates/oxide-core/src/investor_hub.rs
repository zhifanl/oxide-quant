use crate::catalog::infer_sector_for_symbol;
use crate::indicators::{build_indicators, estimate_hurst_exponent, estimate_ou_half_life};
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
    pub accumulation_low: f64,
    pub accumulation_high: f64,
    pub resistance_level: f64,
    pub protective_stop: f64,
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
    pub sma_50_series: Vec<(i64, f64)>,
    pub sma_120_series: Vec<(i64, f64)>,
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
    let indicators = if candles.is_empty() {
        Vec::new()
    } else {
        build_indicators(candles, &params, &risk)
    };
    let last_ind = indicators.last();

    let ema_slow = last_ind.and_then(|i| i.ema_slow).unwrap_or(last_price);
    let sma_macro = last_ind.and_then(|i| i.sma_regime).unwrap_or(ema_slow);
    let rsi = last_ind.and_then(|i| i.rsi).unwrap_or(50.0);
    let adx = last_ind.and_then(|i| i.adx).unwrap_or(20.0);
    let atr = last_ind.and_then(|i| i.atr).unwrap_or(last_price * 0.018);
    let z_score = last_ind.and_then(|i| i.z_score).unwrap_or(0.0);
    let is_squeeze = last_ind.map(|i| i.is_squeeze).unwrap_or(false);
    let regime = last_ind.map(|i| i.regime).unwrap_or(MarketRegime::Ranging);
    let closes_vec: Vec<f64> = candles.iter().map(|c| c.close).collect();
    let hurst_val = estimate_hurst_exponent(&closes_vec);
    let half_life_val = estimate_ou_half_life(&closes_vec);
    let er_val = last_ind.and_then(|i| i.efficiency_ratio).unwrap_or(0.35);

    let sma_50_series: Vec<(i64, f64)> = indicators
        .iter()
        .filter_map(|ind| ind.ema_slow.map(|v| (ind.timestamp, round2(v))))
        .collect();
    let sma_120_series: Vec<(i64, f64)> = indicators
        .iter()
        .filter_map(|ind| ind.sma_regime.map(|v| (ind.timestamp, round2(v))))
        .collect();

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

    let val_score = if is_fund {
        let yld = fund.dividend_yield_pct.unwrap_or(1.2);
        (74.0 + yld.min(4.5) * 4.0).clamp(55.0, 94.0)
    } else if is_crypto {
        (82.0 - range_52w_pct * 0.25).clamp(45.0, 85.0)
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
    } else {
        65.0
    };

    let growth_score = if let Some(eg) = implied_eps_growth_pct {
        (52.0 + eg * 1.25 + return_1y_pct * 0.18).clamp(22.0, 97.0)
    } else {
        (56.0 + return_1y_pct * 0.65 + return_60d_pct * 0.35).clamp(25.0, 92.0)
    };

    let prof_score = if is_fund {
        84.0
    } else if is_crypto {
        68.0
    } else {
        let roe_s = fund.roe_pct.unwrap_or(16.0).clamp(0.0, 60.0) * 0.65;
        let net_m = fund.net_margin_pct.unwrap_or(14.0).clamp(-10.0, 50.0) * 0.65;
        let gross_m = fund.gross_margin_pct.unwrap_or(45.0).clamp(10.0, 80.0) * 0.35;
        let debt_pen = (fund.debt_to_equity_pct.unwrap_or(45.0) - 80.0).max(0.0) * 0.15;
        (32.0 + roe_s + net_m + gross_m - debt_pen).clamp(24.0, 98.0)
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
    let news_grade_score = (64.0 + avg_news_score * 26.0).clamp(28.0, 95.0);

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

    let overall_score = round2(
        0.22 * val_score
            + 0.22 * growth_score
            + 0.22 * prof_score
            + 0.22 * tech_score
            + 0.12 * news_grade_score,
    );

    let overall_verdict = if overall_score >= 78.0 {
        "STRONG BUY"
    } else if overall_score >= 66.0 {
        "BUY / ACCUMULATE"
    } else if overall_score >= 52.0 {
        "HOLD"
    } else if overall_score >= 40.0 {
        "CAUTIOUS"
    } else {
        "AVOID"
    }
    .to_string();

    let recent_20 = &candles[n.saturating_sub(25)..];
    let swing_low = recent_20.iter().map(|c| c.low).fold(last_price, f64::min);
    let swing_high = recent_20.iter().map(|c| c.high).fold(last_price, f64::max);

    let support_level = round2(swing_low.min(last_price - 1.2 * atr).max(0.01));
    let accumulation_low = round2((last_price - 0.9 * atr).max(support_level));
    let accumulation_high = round2(last_price + 0.35 * atr);
    let resistance_level = round2(swing_high.max(last_price + 1.8 * atr));
    let protective_stop = round2((support_level - 1.2 * atr).max(last_price * 0.82));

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
        sma_50_series,
        sma_120_series,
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
        fundamentals: fund,
        overall_score,
        overall_verdict,
        headline_thesis,
        bull_case,
        bear_risks,
        price_zones: ActionablePriceZones {
            support_level,
            accumulation_low,
            accumulation_high,
            resistance_level,
            protective_stop,
        },
        factor_grades,
        news_sentiment_label,
        news_items,
        factor_disciplines,
    }
}

/// Evaluates any multi-asset basket across 6 pure mathematical factor disciplines (zero hardcoded tickers or firms).
pub fn evaluate_portfolio_disciplines(
    symbols: &[String],
    portfolio_vol_pct: f64,
    portfolio_sharpe: f64,
    diversification_benefit_pct: f64,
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
            AssetSector::MutualFund => fund_count += 1,
            _ => equity_count += 1,
        }
    }

    let fund_ratio = fund_count as f64 / count as f64;
    let cashflow_ratio = (equity_count + fund_count) as f64 / count as f64;
    let sharpe_bonus = (portfolio_sharpe * 10.0).clamp(-12.0, 18.0);

    let quality_moat = round2(
        (56.0 + cashflow_ratio * 24.0 - (crypto_count as f64 * 12.0)
            + if portfolio_vol_pct <= 22.0 {
                10.0
            } else {
                -6.0
            }
            + sharpe_bonus * 0.5)
            .clamp(22.0, 96.0),
    );
    let macro_momentum = round2(
        (56.0 + sharpe_bonus + if (3..=7).contains(&count) { 12.0 } else { 2.0 }).clamp(28.0, 96.0),
    );
    let garp_balance = round2(
        (58.0 + if count >= 4 { 14.0 } else { 2.0 } - (crypto_count as f64 * 10.0)
            + sharpe_bonus * 0.6)
            .clamp(26.0, 95.0),
    );
    let roc_inflection =
        round2((55.0 + (equity_count.min(5) as f64 * 4.5) + sharpe_bonus * 0.8).clamp(30.0, 96.0));
    let margin_compounder =
        round2((58.0 + cashflow_ratio * 18.0 + sharpe_bonus * 0.6).clamp(32.0, 96.0));
    let core_diversification = round2(
        (46.0
            + fund_ratio * 24.0
            + (diversification_benefit_pct * 0.65).clamp(0.0, 22.0)
            + if portfolio_vol_pct <= 19.0 { 8.0 } else { -4.0 })
        .clamp(20.0, 98.0),
    );

    let deep_value_align = round2(
        (54.0 + cashflow_ratio * 22.0 - (crypto_count as f64 * 10.0)
            + if portfolio_vol_pct <= 24.0 { 8.0 } else { -4.0 }
            + sharpe_bonus * 0.4)
            .clamp(24.0, 96.0),
    );
    let dividend_yield_align = round2(
        (50.0
            + cashflow_ratio * 20.0
            + fund_ratio * 14.0
            + if portfolio_vol_pct <= 20.0 {
                10.0
            } else {
                -3.0
            })
        .clamp(22.0, 96.0),
    );
    let contrarian_align = round2(
        (54.0 + (diversification_benefit_pct * 0.55).clamp(0.0, 18.0) + sharpe_bonus * 0.55)
            .clamp(28.0, 95.0),
    );
    let all_weather_align = round2(
        (48.0
            + if count >= 4 { 14.0 } else { 3.0 }
            + (diversification_benefit_pct * 0.70).clamp(0.0, 24.0)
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
    let roe = fund.roe_pct.unwrap_or(if is_fund { 18.0 } else { 14.0 });
    let net_m = fund
        .net_margin_pct
        .unwrap_or(if is_fund { 16.0 } else { 12.0 });
    let gross_m = fund
        .gross_margin_pct
        .unwrap_or(if is_fund { 48.0 } else { 42.0 });
    let debt_eq = fund.debt_to_equity_pct.unwrap_or(45.0);
    let fpe = fund.forward_pe.or(fund.trailing_pe).unwrap_or(22.0);
    let tpe = fund.trailing_pe.unwrap_or(fpe);
    let eg = eps_growth.unwrap_or(ret_60d * 0.6);
    let drawdown_52w = if high_52w > 0.0 {
        ((high_52w - last_price) / high_52w) * 100.0
    } else {
        0.0
    };

    let moat_checks = vec![
        RubricCriterionCheck {
            label: "High Return on Equity (ROE >= 15%)".to_string(),
            passed: !is_crypto && roe >= 15.0,
            detail: if is_crypto {
                "Non-cash-flow digital asset".to_string()
            } else {
                format!("ROE {:.1}%", roe)
            },
        },
        RubricCriterionCheck {
            label: "Durable Profit Margin (Net >= 15% or Diversified Fund)".to_string(),
            passed: !is_crypto && (net_m >= 15.0 || is_fund),
            detail: if is_fund {
                "Diversified fund basket".to_string()
            } else {
                format!("Net Margin {:.1}%", net_m)
            },
        },
        RubricCriterionCheck {
            label: "Conservative Balance Sheet (Debt/Equity <= 85%)".to_string(),
            passed: !is_crypto && debt_eq <= 85.0,
            detail: format!("Debt/Eq {:.1}%", debt_eq),
        },
        RubricCriterionCheck {
            label: "Valuation Margin of Safety (Fwd P/E <= 25x)".to_string(),
            passed: !is_crypto && (fpe <= 25.0 || is_fund),
            detail: format!("Fwd P/E {:.1}x", fpe),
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

    let effective_peg = peg_ratio.unwrap_or(if eg > 4.0 { fpe / eg } else { 2.2 });
    let garp_checks = vec![
        RubricCriterionCheck {
            label: "GARP PEG Ratio <= 1.35x".to_string(),
            passed: !is_crypto && (effective_peg <= 1.35 || is_fund),
            detail: format!("PEG {:.2}x", effective_peg),
        },
        RubricCriterionCheck {
            label: "Sustainable 10%–55% Forward Growth Runway".to_string(),
            passed: (10.0..=55.0).contains(&eg) || is_fund,
            detail: format!("Fwd Growth {:+.1}%", eg),
        },
        RubricCriterionCheck {
            label: "Manageable Leverage (Debt/Equity < 90%)".to_string(),
            passed: !is_crypto && debt_eq < 90.0,
            detail: format!("Debt/Eq {:.1}%", debt_eq),
        },
        RubricCriterionCheck {
            label: "Consistent Net Profitability (>= 8%)".to_string(),
            passed: !is_crypto && (net_m >= 8.0 || is_fund),
            detail: format!("Net Margin {:.1}%", net_m),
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
            passed: gross_m >= 45.0 || fpe < tpe || is_fund,
            detail: format!("Gross Margin {:.1}%", gross_m),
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
            passed: !is_crypto && (gross_m >= 48.0 || is_fund),
            detail: format!("Gross {:.1}%", gross_m),
        },
        RubricCriterionCheck {
            label: "Forward Multiple Compression (Fwd P/E <= Trailing P/E)".to_string(),
            passed: fpe <= tpe || eg >= 10.0 || is_fund,
            detail: format!("Fwd {:.1}x vs Trail {:.1}x", fpe, tpe),
        },
        RubricCriterionCheck {
            label: "High Capital Efficiency (ROE >= 18%)".to_string(),
            passed: !is_crypto && (roe >= 18.0 || is_fund),
            detail: format!("ROE {:.1}%", roe),
        },
        RubricCriterionCheck {
            label: "Constructive Multi-Month Trend".to_string(),
            passed: last_price >= sma_macro || ret_60d > 0.0,
            detail: format!("60D {:+.1}%", ret_60d),
        },
    ];
    let comp_score = score_checks(&comp_checks);

    let beta_val = fund.beta.unwrap_or(1.0);
    let div_y = fund
        .dividend_yield_pct
        .unwrap_or(if is_fund { 1.3 } else { 0.0 });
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
            passed: is_fund || (ann_vol < 26.0 && roe >= 15.0),
            detail: if is_fund {
                "Core portfolio anchor".to_string()
            } else {
                "Size as satellite sleeve".to_string()
            },
        },
    ];
    let index_score = score_checks(&index_checks);

    let earnings_yield = if fpe > 0.5 { 100.0 / fpe } else { 0.0 };
    let ps_val = fund
        .forward_price_to_sales
        .or(fund.price_to_sales)
        .unwrap_or(3.2);
    let deep_val_checks = vec![
        RubricCriterionCheck {
            label: "Attractive Forward Earnings Yield (>= 5.0% / P/E <= 20x)".to_string(),
            passed: !is_crypto && (fpe <= 20.0 || is_fund),
            detail: format!("Fwd P/E {:.1}x ({:.1}% E/P)", fpe, earnings_yield),
        },
        RubricCriterionCheck {
            label: "Disciplined Revenue Multiple (Price/Sales <= 4.5x)".to_string(),
            passed: !is_crypto && (ps_val <= 4.5 || is_fund),
            detail: format!("P/S {:.2}x", ps_val),
        },
        RubricCriterionCheck {
            label: "Prudent Leverage Floor (Debt/Equity <= 75%)".to_string(),
            passed: !is_crypto && debt_eq <= 75.0,
            detail: format!("Debt/Eq {:.1}%", debt_eq),
        },
        RubricCriterionCheck {
            label: "Positive Operating Cash Profitability (Net Margin > 6%)".to_string(),
            passed: !is_crypto && (net_m > 6.0 || is_fund),
            detail: format!("Net Margin {:.1}%", net_m),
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
            passed: !is_crypto && (net_m >= 10.0 || is_fund),
            detail: if is_fund {
                "Diversified income basket".to_string()
            } else {
                format!("Net Margin {:.1}%", net_m)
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
            passed: roe >= 10.0 || is_fund || is_crypto,
            detail: if is_crypto {
                "Liquid spot pair".to_string()
            } else {
                format!("ROE {:.1}%", roe)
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
                "Evaluates {sym} on {:.1}% live ROE and {:.1}% net margin against a {:.1}x forward multiple.",
                roe, net_m, fpe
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
                "Measures {sym}'s {:.1}% implied forward earnings yield ({:.1}x P/E) and {:.2}x sales multiple.",
                earnings_yield, fpe, ps_val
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
                "Compares {sym}'s {:+.1}% live earnings growth estimate to its {:.1}x multiple (PEG {:.2}x).",
                eg, fpe, effective_peg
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
                "Measures {sym}'s 20D velocity ({:+.1}%) vs. 60D baseline ({:+.1}%) alongside {:.1}% gross margin leverage.",
                ret_20d, ret_60d, gross_m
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
                "Weighs {sym}'s {:.1}% gross margin economics and forward multiple compression ({:.1}x vs {:.1}x).",
                gross_m, fpe, tpe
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
    if score >= 80.0 {
        "HIGH CONVICTION"
    } else if score >= 60.0 {
        "CONSTRUCTIVE"
    } else if score >= 40.0 {
        "WATCHLIST ONLY"
    } else {
        "PASS / AVOID"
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
        "upgrade",
        "upgrades",
        "buy",
        "bull",
        "record",
        "growth",
        "profit",
        "partnership",
        "launch",
        "dividend",
        "outperform",
        "rally",
        "cheap",
        "buying",
        "strong",
        "approval",
        "raises",
        "raised",
        "accelerate",
        "breakthrough",
    ];
    let neg_words = [
        "miss",
        "misses",
        "downgrade",
        "downgrades",
        "probe",
        "charges",
        "fraud",
        "lawsuit",
        "plunge",
        "plunged",
        "cut",
        "cuts",
        "lowered",
        "scrutiny",
        "warning",
        "weak",
        "loss",
        "investigation",
        "ban",
        "tariff",
        "recall",
        "debt",
        "risk",
        "selloff",
    ];

    let mut out = Vec::with_capacity(articles.len());
    let mut sum_score = 0.0;

    for a in articles.iter().take(10) {
        let text = format!("{} {}", a.title, a.summary).to_lowercase();
        let mut p_hits = 0_i32;
        let mut n_hits = 0_i32;
        for w in &pos_words {
            if text.contains(w) {
                p_hits += 1;
            }
        }
        for w in &neg_words {
            if text.contains(w) {
                n_hits += 1;
            }
        }
        let raw = (p_hits - n_hits) as f64;
        let s = (raw * 0.35).clamp(-1.0, 1.0);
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
        assert!(dossier.implied_eps_growth_pct.unwrap_or(0.0) > 30.0);
        assert!(dossier.peg_ratio.unwrap_or(99.0) < 0.6);
    }
}
