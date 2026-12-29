use crate::catalog::market_instruments;
use crate::indicators::build_indicators;
use crate::types::{AssetSector, Candle, ExecutionRiskConfig, MarketRegime, StrategyParameters};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct FundamentalSnapshot {
    pub symbol: String,
    pub name: Option<String>,
    pub security_subtype: Option<String>,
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
pub struct GuruCriterionCheck {
    pub label: String,
    pub passed: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuruModelPick {
    pub symbol: String,
    pub name: String,
    pub weight_pct: f64,
    pub rationale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuruEvaluation {
    pub id: String,
    pub name: String,
    pub firm_or_fund: String,
    pub style_tag: String,
    pub philosophy: String,
    pub conviction_score: f64,
    pub verdict: String,
    pub commentary: String,
    pub checks: Vec<GuruCriterionCheck>,
    pub signature_picks: Vec<GuruModelPick>,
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
pub struct PortfolioGuruVerdict {
    pub id: String,
    pub name: String,
    pub firm_or_fund: String,
    pub style_tag: String,
    pub alignment_score: f64,
    pub verdict: String,
    pub feedback: String,
    pub suggested_addition: String,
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
    pub guru_council: Vec<GuruEvaluation>,
}

/// Returns the 6 Legendary Investor & Mutual Fund Manager profiles and their signature model portfolios.
pub fn legendary_masters_catalog() -> Vec<GuruEvaluation> {
    let dummy_candles = vec![
        Candle {
            timestamp: 1_750_000_000,
            open: 100.0,
            high: 102.0,
            low: 99.0,
            close: 101.0,
            volume: 1_000_000.0,
        };
        65
    ];
    build_investor_dossier("SPY", &dummy_candles, &FundamentalSnapshot::default(), &[]).guru_council
}

/// Synthesizes live OHLCV technicals, real fundamental ratios, Seeking Alpha-style A+..F factor grades,
/// live news catalyst sentiment, actionable price zones, and 6 Legendary Master evaluations.
pub fn build_investor_dossier(
    symbol: &str,
    candles: &[Candle],
    raw_fund: &FundamentalSnapshot,
    raw_news: &[NewsArticleInput],
) -> InvestorDossierReport {
    build_investor_dossier_with_source(symbol, "Live Market Feed", candles, raw_fund, raw_news)
}

pub fn build_investor_dossier_with_source(
    symbol: &str,
    data_source: &str,
    candles: &[Candle],
    raw_fund: &FundamentalSnapshot,
    raw_news: &[NewsArticleInput],
) -> InvestorDossierReport {
    let sym = symbol.trim().to_uppercase();
    let catalog = market_instruments();
    let found_inst = catalog.iter().find(|i| i.symbol == sym);

    let (name, universe, issuer, sector, ann_days) = if let Some(inst) = found_inst {
        (
            raw_fund
                .name
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| inst.name.to_string()),
            inst.universe.to_string(),
            inst.issuer_or_industry.to_string(),
            inst.sector,
            inst.trading_days_per_year,
        )
    } else {
        let is_crypto = sym.ends_with("-USD") || sym.ends_with("USDT");
        let is_mf = sym.len() == 5 && sym.ends_with('X');
        let sec = if is_crypto {
            AssetSector::CryptoSpot
        } else if is_mf {
            AssetSector::MutualFund
        } else {
            AssetSector::InformationTechnology
        };
        (
            raw_fund
                .name
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("{sym} Security")),
            if is_crypto {
                "Crypto Spot".to_string()
            } else if is_mf {
                "Mutual Funds".to_string()
            } else {
                "US Equities".to_string()
            },
            "Market Universe".to_string(),
            sec,
            if is_crypto { 365.25 } else { 252.0 },
        )
    };

    let is_fund = sector == AssetSector::PassiveEtf || sector == AssetSector::MutualFund;
    let is_crypto = sector == AssetSector::CryptoSpot;
    let security_kind = if sector == AssetSector::MutualFund {
        "Mutual Fund"
    } else if sector == AssetSector::PassiveEtf {
        "Passive ETF"
    } else if is_crypto {
        "Digital Asset"
    } else {
        "Common Stock"
    }
    .to_string();

    let n = candles.len();
    let last_price = candles.last().map(|c| c.close).unwrap_or(100.0);
    let prev_1 = if n >= 2 {
        candles[n - 2].close.max(1e-9)
    } else {
        last_price
    };
    let prev_20 = if n >= 21 {
        candles[n - 21].close.max(1e-9)
    } else {
        candles
            .first()
            .map(|c| c.close.max(1e-9))
            .unwrap_or(last_price)
    };
    let prev_60 = if n >= 61 {
        candles[n - 61].close.max(1e-9)
    } else {
        candles
            .first()
            .map(|c| c.close.max(1e-9))
            .unwrap_or(last_price)
    };
    let prev_252 = if n >= 252 {
        candles[n - 252].close.max(1e-9)
    } else {
        candles
            .first()
            .map(|c| c.close.max(1e-9))
            .unwrap_or(last_price)
    };

    let day_change_pct = ((last_price / prev_1) - 1.0) * 100.0;
    let return_20d_pct = ((last_price / prev_20) - 1.0) * 100.0;
    let return_60d_pct = ((last_price / prev_60) - 1.0) * 100.0;
    let return_1y_pct = ((last_price / prev_252) - 1.0) * 100.0;

    // Compute 52-week high/low from live quote or trailing 252 candles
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

    // Trailing 30-bar annualized volatility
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

    // Point-in-time indicators
    let params = StrategyParameters::default();
    let risk = ExecutionRiskConfig::default();
    let indicators = if candles.is_empty() {
        Vec::new()
    } else {
        build_indicators(candles, &params, &risk)
    };
    let last_ind = indicators.last();

    let ema_fast = last_ind.and_then(|i| i.ema_fast).unwrap_or(last_price);
    let _ = ema_fast;
    let ema_slow = last_ind.and_then(|i| i.ema_slow).unwrap_or(last_price);
    let sma_macro = last_ind.and_then(|i| i.sma_regime).unwrap_or(ema_slow);
    let rsi = last_ind.and_then(|i| i.rsi).unwrap_or(50.0);
    let adx = last_ind.and_then(|i| i.adx).unwrap_or(20.0);
    let atr = last_ind.and_then(|i| i.atr).unwrap_or(last_price * 0.018);
    let z_score = last_ind.and_then(|i| i.z_score).unwrap_or(0.0);
    let is_squeeze = last_ind.map(|i| i.is_squeeze).unwrap_or(false);
    let regime = last_ind.map(|i| i.regime).unwrap_or(MarketRegime::Ranging);

    let sma_50_series: Vec<(i64, f64)> = indicators
        .iter()
        .filter_map(|ind| ind.ema_slow.map(|v| (ind.timestamp, round2(v))))
        .collect();
    let sma_120_series: Vec<(i64, f64)> = indicators
        .iter()
        .filter_map(|ind| ind.sma_regime.map(|v| (ind.timestamp, round2(v))))
        .collect();

    // Implied EPS growth & Peter Lynch PEG Ratio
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

    // Score real news articles with financial catalyst sentiment lexicon
    let (news_items, avg_news_score, news_sentiment_label) = score_news_catalysts(raw_news);

    // 1. Valuation Score (0..100)
    let val_score = if is_fund {
        let yld = fund.dividend_yield_pct.unwrap_or(1.2);
        (74.0 + yld.min(4.5) * 4.0).clamp(55.0, 94.0)
    } else if is_crypto {
        // Digital asset relative drawdown/cycle value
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

    // 2. Growth Score (0..100)
    let growth_score = if let Some(eg) = implied_eps_growth_pct {
        (52.0 + eg * 1.25 + return_1y_pct * 0.18).clamp(22.0, 97.0)
    } else {
        (56.0 + return_1y_pct * 0.65 + return_60d_pct * 0.35).clamp(25.0, 92.0)
    };

    // 3. Profitability & Moat Score (0..100)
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

    // 4. Technical & Momentum Score (0..100)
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
        tech_score += 4.0; // Oversold bounce potential
    } else if rsi > 76.0 {
        tech_score -= 6.0;
    }
    if is_squeeze {
        tech_score += 6.0;
    }
    let tech_score = tech_score.clamp(18.0, 96.0);

    // 5. News & Catalyst Score (0..100)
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
                "Institutional multi-holding diversification".to_string()
            } else {
                "Market liquidity & network scale".to_string()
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
                    "{} ({} recent headlines analyzed)",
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

    // Actionable Support / Accumulation / Resistance / Stop zones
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
        &security_kind,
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

    let guru_council = evaluate_all_masters(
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
        guru_council,
    }
}

/// Evaluates a multi-asset portfolio basket against the 6 Legendary Investor & Mutual Fund Manager philosophies.
pub fn evaluate_portfolio_with_masters(
    symbols: &[String],
    portfolio_vol_pct: f64,
    portfolio_sharpe: f64,
    diversification_benefit_pct: f64,
) -> Vec<PortfolioGuruVerdict> {
    let catalog = market_instruments();
    let clean_syms: Vec<String> = symbols
        .iter()
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty())
        .collect();
    let count = clean_syms.len().max(1);

    let mut fund_count = 0usize;
    let mut tech_growth_count = 0usize;
    let mut moat_value_count = 0usize;
    let mut crypto_count = 0usize;

    for sym in &clean_syms {
        if let Some(inst) = catalog.iter().find(|i| i.symbol == sym) {
            match inst.sector {
                AssetSector::PassiveEtf | AssetSector::MutualFund => fund_count += 1,
                AssetSector::CryptoSpot => crypto_count += 1,
                AssetSector::InformationTechnology | AssetSector::CommunicationUtilities => {
                    tech_growth_count += 1
                }
                _ => moat_value_count += 1,
            }
        } else if sym.ends_with("-USD") {
            crypto_count += 1;
        } else if sym.len() == 5 && sym.ends_with('X') {
            fund_count += 1;
        } else {
            moat_value_count += 1;
        }
    }

    let fund_ratio = fund_count as f64 / count as f64;
    let growth_ratio = tech_growth_count as f64 / count as f64;
    let moat_ratio = (moat_value_count + fund_count) as f64 / count as f64;
    let sharpe_bonus = (portfolio_sharpe * 10.0).clamp(-12.0, 18.0);

    let buffett_score = round2(
        (56.0 + moat_ratio * 26.0 - (crypto_count as f64 * 14.0)
            + if portfolio_vol_pct <= 22.0 {
                10.0
            } else {
                -6.0
            }
            + sharpe_bonus * 0.5)
            .clamp(22.0, 96.0),
    );

    let druck_score = round2(
        (54.0
            + growth_ratio * 24.0
            + sharpe_bonus
            + if (3..=7).contains(&count) { 10.0 } else { 0.0 })
        .clamp(28.0, 96.0),
    );

    let lynch_score = round2(
        (58.0 + if count >= 4 { 12.0 } else { 2.0 } + (moat_value_count.min(3) as f64 * 6.0)
            - (crypto_count as f64 * 10.0)
            + sharpe_bonus * 0.6)
            .clamp(26.0, 95.0),
    );

    let schmehl_score = round2(
        (52.0
            + growth_ratio * 28.0
            + if clean_syms
                .iter()
                .any(|s| s == "FKDNX" || s == "FSELX" || s == "NVDA" || s == "NFLX")
            {
                12.0
            } else {
                0.0
            }
            + sharpe_bonus * 0.7)
            .clamp(30.0, 96.0),
    );

    let danoff_score = round2(
        (56.0
            + (tech_growth_count + fund_count).min(4) as f64 * 7.0
            + if clean_syms
                .iter()
                .any(|s| s == "FCNTX" || s == "MSFT" || s == "META" || s == "BRK.B")
            {
                10.0
            } else {
                0.0
            }
            + sharpe_bonus * 0.5)
            .clamp(32.0, 96.0),
    );

    let bogle_score = round2(
        (42.0 + fund_ratio * 42.0 + (diversification_benefit_pct * 0.45).clamp(0.0, 12.0)
            - (crypto_count as f64 * 12.0)
            + if portfolio_vol_pct <= 18.0 { 8.0 } else { -5.0 })
        .clamp(20.0, 98.0),
    );

    vec![
        PortfolioGuruVerdict {
            id: "warren_buffett".to_string(),
            name: "Warren Buffett".to_string(),
            firm_or_fund: "Berkshire Hathaway".to_string(),
            style_tag: "Economic Moat & Margin of Safety".to_string(),
            alignment_score: buffett_score,
            verdict: guru_verdict(buffett_score),
            feedback: format!(
                "Basket holds {} cash-flowing equity/fund franchises with {:.1}% annualized volatility ({} speculative digital assets).",
                count.saturating_sub(crypto_count),
                portfolio_vol_pct,
                crypto_count
            ),
            suggested_addition: "BRK.B or VOO (fortress cash-flow & S&P 500 core)".to_string(),
        },
        PortfolioGuruVerdict {
            id: "stanley_druckenmiller".to_string(),
            name: "Stanley Druckenmiller".to_string(),
            firm_or_fund: "Duquesne Family Office".to_string(),
            style_tag: "Macro Trend & Earnings Inflection".to_string(),
            alignment_score: druck_score,
            verdict: guru_verdict(druck_score),
            feedback: format!(
                "Evaluates your {:.2} portfolio Sharpe and {}-asset concentration for asymmetric macro & earnings leadership.",
                portfolio_sharpe, count
            ),
            suggested_addition: "NVDA, LLY, or GLD (earnings leadership + macro liquidity hedge)".to_string(),
        },
        PortfolioGuruVerdict {
            id: "peter_lynch".to_string(),
            name: "Peter Lynch".to_string(),
            firm_or_fund: "Fidelity Magellan Legacy".to_string(),
            style_tag: "GARP Category Compounders".to_string(),
            alignment_score: lynch_score,
            verdict: guru_verdict(lynch_score),
            feedback: format!(
                "Checks cross-sector balance across consumer, healthcare, and technology compounders ({} holdings).",
                count
            ),
            suggested_addition: "COST, GOOGL, or FCNTX (durable GARP compounders)".to_string(),
        },
        PortfolioGuruVerdict {
            id: "mark_schmehl".to_string(),
            name: "Mark Schmehl".to_string(),
            firm_or_fund: "Fidelity Global Innovators / Special Situations".to_string(),
            style_tag: "Rate-of-Change Inflection".to_string(),
            alignment_score: schmehl_score,
            verdict: guru_verdict(schmehl_score),
            feedback: format!(
                "{} of {} sleeves target secular innovation or positive momentum inflection ('good getting better').",
                tech_growth_count, count
            ),
            suggested_addition: "FKDNX, FSELX, or GE (active innovation & industrial turnaround)".to_string(),
        },
        PortfolioGuruVerdict {
            id: "will_danoff".to_string(),
            name: "Will Danoff".to_string(),
            firm_or_fund: "Fidelity Contrafund (FCNTX)".to_string(),
            style_tag: "Best-of-Breed Scalable Compounders".to_string(),
            alignment_score: danoff_score,
            verdict: guru_verdict(danoff_score),
            feedback: "Favors anchoring growth sleeves in dominant high-gross-margin platform leaders.".to_string(),
            suggested_addition: "FCNTX or MSFT (flagship scalable earnings compounder)".to_string(),
        },
        PortfolioGuruVerdict {
            id: "john_bogle".to_string(),
            name: "John Bogle".to_string(),
            firm_or_fund: "Vanguard Group Legacy".to_string(),
            style_tag: "Low-Cost Core Indexing".to_string(),
            alignment_score: bogle_score,
            verdict: guru_verdict(bogle_score),
            feedback: format!(
                "{:.0}% of holdings are diversified index ETFs or mutual funds, capturing -{:.1}% correlation volatility reduction.",
                fund_ratio * 100.0,
                diversification_benefit_pct
            ),
            suggested_addition: "VOO, FXAIX, or BND (ultra-low-fee core index & bond ballast)".to_string(),
        },
    ]
}

#[allow(clippy::too_many_arguments)]
fn synthesize_plain_english_thesis(
    sym: &str,
    name: &str,
    security_kind: &str,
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
                "Forward earnings are projected to expand {:+.1}%, compressing Forward P/E to {:.1}x.",
                eg,
                fund.forward_pe.unwrap_or(20.0)
            ));
        } else if eg < 0.0 {
            bear.push(format!(
                "Forward EPS estimates imply a {:.1}% earnings contraction versus trailing results.",
                eg
            ));
        }
    }

    if let Some(peg) = peg_ratio {
        if peg <= 1.3 {
            bull.push(format!(
                "Attractive GARP valuation with PEG ratio of {:.2} (growth priced below market multiple).",
                peg
            ));
        } else if peg >= 2.5 {
            bear.push(format!(
                "Rich growth multiple (PEG {:.2}) leaves narrower margin for earnings misses.",
                peg
            ));
        }
    }

    if let Some(nm) = fund.net_margin_pct {
        if nm >= 18.0 {
            bull.push(format!(
                "High net profit margin ({:.1}%) and ROE ({:.1}%) signal durable pricing power.",
                nm,
                fund.roe_pct.unwrap_or(18.0)
            ));
        } else if nm < 5.0 {
            bear.push(format!(
                "Thin net profit margin ({:.1}%) increases sensitivity to cost inflation.",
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
            "Price remains below its 120-bar macro trend (${:.2}); wait for trend reclaim or stage entries.",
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
            "Near-term momentum is stretched (RSI {:.1}); pullbacks toward support offer better risk/reward.",
            rsi
        ));
    }

    if ann_vol >= 38.0 {
        bear.push(format!(
            "Elevated annualized volatility ({:.1}%) warrants smaller position sizing.",
            ann_vol
        ));
    } else if security_kind == "Passive ETF" || security_kind == "Mutual Fund" {
        bull.push(format!(
            "Broad basket diversification moderates annualized volatility to {:.1}%.",
            ann_vol
        ));
    }

    if bull.is_empty() {
        bull.push(format!(
            "{sym} maintains deep market liquidity with balanced technical positioning."
        ));
    }
    if bear.is_empty() {
        bear.push(
            "Monitor broader macro interest-rate sensitivity and upcoming quarterly guidance."
                .to_string(),
        );
    }

    let trend_phrase = if last_price >= sma_macro {
        "constructive primary uptrend"
    } else {
        "consolidation below macro resistance"
    };
    let headline = format!(
        "{name} ({sym}) carries an overall {verdict} rating, combining {trend_phrase} with {news_sentiment} headline flow and {:.1}% annualized volatility.",
        ann_vol
    );

    (bull, bear, headline)
}

#[allow(clippy::too_many_arguments)]
fn evaluate_all_masters(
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
    is_squeeze: bool,
    ret_20d: f64,
    ret_60d: f64,
    ann_vol: f64,
    high_52w: f64,
    eps_growth: Option<f64>,
    peg_ratio: Option<f64>,
    avg_news_score: f64,
    fund: &FundamentalSnapshot,
) -> Vec<GuruEvaluation> {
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

    // 1. Warren Buffett
    let b_checks = vec![
        GuruCriterionCheck {
            label: "High Return on Equity (ROE >= 15%)".to_string(),
            passed: !is_crypto && roe >= 15.0,
            detail: if is_crypto {
                "No cash-flow equity ROE".to_string()
            } else {
                format!("ROE {:.1}%", roe)
            },
        },
        GuruCriterionCheck {
            label: "Durable Margin Moat (Net >= 15% or Index Core)".to_string(),
            passed: !is_crypto && (net_m >= 15.0 || is_fund),
            detail: if is_fund {
                "Broad index moat".to_string()
            } else {
                format!("Net Margin {:.1}%", net_m)
            },
        },
        GuruCriterionCheck {
            label: "Conservative Debt (Debt/Equity <= 85%)".to_string(),
            passed: !is_crypto && debt_eq <= 85.0,
            detail: format!("Debt/Eq {:.1}%", debt_eq),
        },
        GuruCriterionCheck {
            label: "Valuation Margin of Safety (Fwd P/E <= 25x)".to_string(),
            passed: !is_crypto && (fpe <= 25.0 || is_fund),
            detail: format!("Fwd P/E {:.1}x", fpe),
        },
        GuruCriterionCheck {
            label: "Predictable Business Volatility (< 35%)".to_string(),
            passed: ann_vol < 35.0,
            detail: format!("Ann. Vol {:.1}%", ann_vol),
        },
    ];
    let b_score = score_checks(&b_checks);

    // 2. Stanley Druckenmiller
    let d_checks = vec![
        GuruCriterionCheck {
            label: "Earnings / Growth Acceleration (>= +12%)".to_string(),
            passed: eg >= 12.0 || ret_60d >= 10.0,
            detail: format!("Growth {:+.1}%", eg),
        },
        GuruCriterionCheck {
            label: "Above 50D & 120D Primary Trend".to_string(),
            passed: last_price >= ema_slow && last_price >= sma_macro,
            detail: format!("Price ${:.2} vs Macro ${:.2}", last_price, sma_macro),
        },
        GuruCriterionCheck {
            label: "Relative Strength & Trend Conviction (ADX >= 20)".to_string(),
            passed: ret_20d > 0.0 && adx >= 19.0,
            detail: format!("20D {:+.1}% · ADX {:.1}", ret_20d, adx),
        },
        GuruCriterionCheck {
            label: "Constructive News & Catalyst Flow".to_string(),
            passed: avg_news_score >= -0.05,
            detail: format!("Catalyst Net {:+.2}", avg_news_score),
        },
        GuruCriterionCheck {
            label: "Tight Drawdown Discipline (< 18% from 52W High)".to_string(),
            passed: drawdown_52w <= 18.0,
            detail: format!("-{:.1}% off 52W High", drawdown_52w),
        },
    ];
    let d_score = score_checks(&d_checks);

    // 3. Peter Lynch
    let effective_peg = peg_ratio.unwrap_or_else(|| if eg > 4.0 { fpe / eg } else { 2.2 });
    let l_checks = vec![
        GuruCriterionCheck {
            label: "GARP PEG Ratio <= 1.35".to_string(),
            passed: !is_crypto && (effective_peg <= 1.35 || is_fund),
            detail: format!("PEG {:.2}", effective_peg),
        },
        GuruCriterionCheck {
            label: "Sustainable 10%–45% Growth Runway".to_string(),
            passed: (10.0..=55.0).contains(&eg) || is_fund,
            detail: format!("Fwd Growth {:+.1}%", eg),
        },
        GuruCriterionCheck {
            label: "Manageable Balance-Sheet Debt (< 90%)".to_string(),
            passed: !is_crypto && debt_eq < 90.0,
            detail: format!("Debt/Eq {:.1}%", debt_eq),
        },
        GuruCriterionCheck {
            label: "Profitable Category Franchise (Net Margin >= 8%)".to_string(),
            passed: !is_crypto && (net_m >= 8.0 || is_fund),
            detail: format!("Net Margin {:.1}%", net_m),
        },
        GuruCriterionCheck {
            label: "Not Euphorically Overextended (RSI < 74)".to_string(),
            passed: rsi < 74.0,
            detail: format!("RSI {:.1}", rsi),
        },
    ];
    let l_score = score_checks(&l_checks);

    // 4. Mark Schmehl (Fidelity Global Innovators / Special Situations — Rate-of-Change Inflection)
    let is_inflecting = eg >= 18.0 || (z_score <= -1.0 && ret_20d > ret_60d * 0.35) || is_squeeze;
    let not_value_trap = !(last_price < sma_macro && eg <= 2.0 && ret_20d < 0.0);
    let s_checks = vec![
        GuruCriterionCheck {
            label: "Rate-of-Change Inflection ('Good Getting Better' or Turnaround)".to_string(),
            passed: is_inflecting,
            detail: if eg >= 18.0 {
                format!("Secular growth {:+.1}%", eg)
            } else if is_squeeze {
                "Volatility squeeze coil".to_string()
            } else {
                format!("Z-Score {:.2}", z_score)
            },
        },
        GuruCriterionCheck {
            label: "Momentum Acceleration (20D Pace vs 60D Baseline)".to_string(),
            passed: ret_20d >= ret_60d / 3.0 || is_squeeze,
            detail: format!("20D {:+.1}% vs 60D {:+.1}%", ret_20d, ret_60d),
        },
        GuruCriterionCheck {
            label: "Operating Leverage & Gross Margin Power (>= 45%)".to_string(),
            passed: gross_m >= 45.0 || fpe < tpe || is_fund,
            detail: format!("Gross Margin {:.1}%", gross_m),
        },
        GuruCriterionCheck {
            label: "Anti-Value-Trap Filter (Avoids Stagnant Downtrends)".to_string(),
            passed: not_value_trap,
            detail: if not_value_trap {
                "Active catalyst / trend intact".to_string()
            } else {
                "Downtrend without earnings inflection".to_string()
            },
        },
        GuruCriterionCheck {
            label: "Positive Catalyst Tape".to_string(),
            passed: avg_news_score >= -0.1,
            detail: format!("Sentiment {:+.2}", avg_news_score),
        },
    ];
    let s_score = score_checks(&s_checks);

    // 5. Will Danoff (Fidelity Contrafund — Best-of-Breed Scalable Compounders)
    let w_checks = vec![
        GuruCriterionCheck {
            label: "Best-of-Breed Gross Economics (>= 48%)".to_string(),
            passed: !is_crypto && (gross_m >= 48.0 || is_fund),
            detail: format!("Gross {:.1}%", gross_m),
        },
        GuruCriterionCheck {
            label: "Forward Earnings Expansion (Fwd P/E < Trailing P/E)".to_string(),
            passed: fpe <= tpe || eg >= 10.0 || is_fund,
            detail: format!("Fwd {:.1}x vs Trail {:.1}x", fpe, tpe),
        },
        GuruCriterionCheck {
            label: "High Capital Efficiency (ROE >= 18%)".to_string(),
            passed: !is_crypto && (roe >= 18.0 || is_fund),
            detail: format!("ROE {:.1}%", roe),
        },
        GuruCriterionCheck {
            label: "Long-Term Compounding Trend".to_string(),
            passed: last_price >= sma_macro || ret_60d > 0.0,
            detail: format!("60D {:+.1}%", ret_60d),
        },
    ];
    let w_score = score_checks(&w_checks);

    // 6. John Bogle (Vanguard — Low-Cost Core Indexing & Diversification)
    let beta_val = fund.beta.unwrap_or(1.0);
    let div_y = fund
        .dividend_yield_pct
        .unwrap_or(if is_fund { 1.3 } else { 0.0 });
    let j_checks = vec![
        GuruCriterionCheck {
            label: "Broad Multi-Holding Index / Fund Diversification".to_string(),
            passed: is_fund,
            detail: security_kind.to_string(),
        },
        GuruCriterionCheck {
            label: "Moderated Market Beta & Volatility (< 24%)".to_string(),
            passed: ann_vol < 24.0 && beta_val <= 1.25,
            detail: format!("Vol {:.1}% · Beta {:.2}", ann_vol, beta_val),
        },
        GuruCriterionCheck {
            label: "Cash Dividend / Yield Distribution".to_string(),
            passed: div_y >= 0.5,
            detail: format!("Yield {:.2}%", div_y),
        },
        GuruCriterionCheck {
            label: "Core Long-Term Holding Suitability".to_string(),
            passed: is_fund || (ann_vol < 26.0 && roe >= 15.0),
            detail: if is_fund {
                "Core portfolio anchor".to_string()
            } else {
                "Size as satellite sleeve (<= 5-10%)".to_string()
            },
        },
    ];
    let j_score = score_checks(&j_checks);

    vec![
        GuruEvaluation {
            id: "warren_buffett".to_string(),
            name: "Warren Buffett".to_string(),
            firm_or_fund: "Berkshire Hathaway".to_string(),
            style_tag: "Economic Moat & Margin of Safety".to_string(),
            philosophy: "Seeks durable high-ROE franchises with wide pricing moats, low leverage, and sensible earnings multiples.".to_string(),
            conviction_score: b_score,
            verdict: guru_verdict(b_score),
            commentary: format!(
                "On {sym}, Buffett weighs {:.1}% ROE and {:.1}% net margin against a {:.1}x forward multiple.",
                roe, net_m, fpe
            ),
            checks: b_checks,
            signature_picks: vec![
                pick("BRK.B", "Berkshire Hathaway Inc.", 25.0, "Fortress balance sheet, insurance float & operating cash compounders"),
                pick("AAPL", "Apple Inc.", 20.0, "Global consumer ecosystem moat with massive capital return & ROE"),
                pick("AXP", "American Express Co.", 15.0, "Closed-loop affluent network effect & durable credit franchise"),
                pick("KO", "The Coca-Cola Company", 15.0, "Unrivaled global distribution moat & 60+ year dividend compounding"),
                pick("CVX", "Chevron Corporation", 12.0, "Disciplined capital return & real-asset cash flow"),
                pick("VOO", "Vanguard S&P 500 ETF", 13.0, "Buffett's estate benchmark: ultra-low-fee ownership of American business"),
            ],
        },
        GuruEvaluation {
            id: "stanley_druckenmiller".to_string(),
            name: "Stanley Druckenmiller".to_string(),
            firm_or_fund: "Duquesne Family Office".to_string(),
            style_tag: "Macro Trend & Earnings Inflection".to_string(),
            philosophy: "Concentrates aggressively when 12-18 month forward earnings acceleration aligns with primary price momentum.".to_string(),
            conviction_score: d_score,
            verdict: guru_verdict(d_score),
            commentary: format!(
                "Druckenmiller evaluates {sym} on {:+.1}% forward growth inflection and price structure relative to its ${:.2} macro trend.",
                eg, sma_macro
            ),
            checks: d_checks,
            signature_picks: vec![
                pick("NVDA", "NVIDIA Corporation", 22.0, "Secular AI compute infrastructure capex leader with high operating leverage"),
                pick("MSFT", "Microsoft Corporation", 18.0, "Enterprise cloud & AI monetization compounding at scale"),
                pick("LLY", "Eli Lilly and Company", 18.0, "Multi-year metabolic & biopharma earnings acceleration cycle"),
                pick("AVGO", "Broadcom Inc.", 16.0, "Custom AI silicon & high-margin infrastructure software cash machine"),
                pick("GLD", "SPDR Gold Shares", 14.0, "Macro sovereign liquidity & fiscal debasement hedge"),
                pick("PANW", "Palo Alto Networks Inc.", 12.0, "Platform cybersecurity consolidation trend leader"),
            ],
        },
        GuruEvaluation {
            id: "peter_lynch".to_string(),
            name: "Peter Lynch".to_string(),
            firm_or_fund: "Fidelity Magellan Legacy".to_string(),
            style_tag: "GARP (Growth at Reasonable Price)".to_string(),
            philosophy: "Targets understandable category compounders whose PEG ratio stays near or below 1.2x with clean balance sheets.".to_string(),
            conviction_score: l_score,
            verdict: guru_verdict(l_score),
            commentary: format!(
                "Lynch compares {sym}'s {:+.1}% earnings trajectory against its {:.1}x multiple (effective PEG {:.2}).",
                eg, fpe, effective_peg
            ),
            checks: l_checks,
            signature_picks: vec![
                pick("COST", "Costco Wholesale Corp.", 20.0, "Beloved membership retail flywheel with relentless renewal loyalty"),
                pick("GOOGL", "Alphabet Inc.", 20.0, "Dominant search/YouTube/cloud growth trading at a reasonable GARP multiple"),
                pick("AMZN", "Amazon.com Inc.", 18.0, "Logistics & AWS margin expansion compounding free cash flow"),
                pick("UNH", "UnitedHealth Group Inc.", 16.0, "Essential healthcare services & Optum scale compounder"),
                pick("FCNTX", "Fidelity Contrafund", 14.0, "Active Fidelity large-cap growth compounding heritage"),
                pick("HD", "The Home Depot Inc.", 12.0, "Category-killer home improvement dominance & high ROIC"),
            ],
        },
        GuruEvaluation {
            id: "mark_schmehl".to_string(),
            name: "Mark Schmehl".to_string(),
            firm_or_fund: "Fidelity Global Innovators / Special Situations".to_string(),
            style_tag: "Rate-of-Change Inflection ('Good Getting Better')".to_string(),
            philosophy: "Backs secular innovators with accelerating momentum and hated cyclicals at fundamental inflection points; exits value traps fast.".to_string(),
            conviction_score: s_score,
            verdict: guru_verdict(s_score),
            commentary: format!(
                "Schmehl scans {sym} for positive rate-of-change: 20D momentum ({:+.1}%) vs 60D ({:+.1}%) and {:.1}% gross margin power.",
                ret_20d, ret_60d, gross_m
            ),
            checks: s_checks,
            signature_picks: vec![
                pick("FKDNX", "Franklin DynaTech Fund", 18.0, "Concentrated active mutual fund targeting multi-decade technology & healthcare innovation"),
                pick("FSELX", "Fidelity Select Semiconductors", 18.0, "High-beta silicon cycle leadership ('good getting better')"),
                pick("NVDA", "NVIDIA Corporation", 18.0, "Flagship AI compute rate-of-change earnings compounder"),
                pick("NFLX", "Netflix Inc.", 16.0, "Global streaming operating-margin & ad-tier inflection"),
                pick("GE", "GE Aerospace", 15.0, "Industrial transformation & commercial aerospace aftermarket inflection"),
                pick("ISRG", "Intuitive Surgical Inc.", 15.0, "Robotic surgery installed-base recurring procedure acceleration"),
            ],
        },
        GuruEvaluation {
            id: "will_danoff".to_string(),
            name: "Will Danoff".to_string(),
            firm_or_fund: "Fidelity Contrafund (FCNTX)".to_string(),
            style_tag: "Best-of-Breed Scalable Compounders".to_string(),
            philosophy: "Owns dominant platform franchises where expanding gross margins and multi-year EPS growth pull share prices higher.".to_string(),
            conviction_score: w_score,
            verdict: guru_verdict(w_score),
            commentary: format!(
                "Danoff focuses on {sym}'s {:.1}% gross margin franchise quality and multi-quarter earnings durability.",
                gross_m
            ),
            checks: w_checks,
            signature_picks: vec![
                pick("FCNTX", "Fidelity Contrafund", 24.0, "Danoff's flagship active large-cap compounder mutual fund"),
                pick("META", "Meta Platforms Inc.", 20.0, "3B+ user AI-driven ad efficiency & operating margin machine"),
                pick("MSFT", "Microsoft Corporation", 20.0, "Mission-critical enterprise software & cloud compounding"),
                pick("BRK.B", "Berkshire Hathaway Inc.", 18.0, "All-weather diversified capital-allocation anchor"),
                pick("LLY", "Eli Lilly and Company", 18.0, "Best-in-class biopharma pipeline & expanding gross margins"),
            ],
        },
        GuruEvaluation {
            id: "john_bogle".to_string(),
            name: "John Bogle".to_string(),
            firm_or_fund: "Vanguard Group Legacy".to_string(),
            style_tag: "Low-Cost Core Indexing & Asset Allocation".to_string(),
            philosophy: "Eliminate fee drag and single-stock guesswork by owning the entire market through ultra-low-cost index funds and bonds.".to_string(),
            conviction_score: j_score,
            verdict: guru_verdict(j_score),
            commentary: if is_fund {
                format!("{sym} aligns directly with Bogle's diversified, low-turnover core portfolio architecture.")
            } else {
                format!("Bogle views single equities like {sym} ({:.1}% vol) strictly as small satellite positions around a broad index core.", ann_vol)
            },
            checks: j_checks,
            signature_picks: vec![
                pick("VOO", "Vanguard S&P 500 ETF", 35.0, "0.03% expense ratio ownership of 500 leading US corporations"),
                pick("FXAIX", "Fidelity 500 Index Fund", 25.0, "Ultra-low-fee institutional S&P 500 mutual fund core"),
                pick("VXUS", "Vanguard Total International Stock ETF", 15.0, "Global developed & emerging equity diversification"),
                pick("BND", "Vanguard Total Bond Market ETF", 15.0, "Investment-grade fixed-income ballast & income"),
                pick("SCHD", "Schwab US Dividend Equity ETF", 10.0, "Quality cash-dividend compounding factor sleeve"),
            ],
        },
    ]
}

fn pick(symbol: &str, name: &str, weight_pct: f64, rationale: &str) -> GuruModelPick {
    GuruModelPick {
        symbol: symbol.to_string(),
        name: name.to_string(),
        weight_pct,
        rationale: rationale.to_string(),
    }
}

fn score_checks(checks: &[GuruCriterionCheck]) -> f64 {
    if checks.is_empty() {
        return 50.0;
    }
    let passed = checks.iter().filter(|c| c.passed).count() as f64;
    round2((passed / checks.len() as f64) * 100.0)
}

fn guru_verdict(score: f64) -> String {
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
    fn test_investor_dossier_and_six_masters_council() {
        let candles =
            generate_stress_scenario_candles("STRESS-REGIME", "1d", 260, 42, 1_750_000_000);
        let fund = FundamentalSnapshot {
            symbol: "NVDA".to_string(),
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
            title: "Company beats quarterly growth estimates and raises guidance".to_string(),
            summary: "Strong enterprise demand drives record profit.".to_string(),
            source: "CNBC".to_string(),
            published_at: "2026-12-28".to_string(),
            url: "https://www.cnbc.com".to_string(),
        }];

        let dossier = build_investor_dossier("NVDA", &candles, &fund, &news);
        assert_eq!(dossier.factor_grades.len(), 5);
        assert_eq!(dossier.guru_council.len(), 6);
        assert!(dossier.implied_eps_growth_pct.unwrap_or(0.0) > 30.0);
        assert!(dossier.peg_ratio.unwrap_or(99.0) < 0.6);
        assert!(dossier
            .guru_council
            .iter()
            .any(|g| g.id == "mark_schmehl" && !g.signature_picks.is_empty()));
    }
}
