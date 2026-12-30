use crate::catalog::infer_sector_for_symbol;
use crate::indicators::{build_indicators, estimate_hurst_exponent, estimate_ou_half_life};
use crate::investor_hub::FundamentalSnapshot;
use crate::portfolio::AssetSeriesInput;
use crate::strategies::evaluate_signal;
use crate::types::{
    AssetSector, ExecutionRiskConfig, MarketRegime, SignalAction, StrategyId, StrategyParameters,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenerRow {
    pub symbol: String,
    pub name: String,
    pub universe: String,
    pub issuer_or_industry: String,
    pub last_price: f64,
    pub return_1d_pct: f64,
    pub return_20d_pct: f64,
    pub return_60d_pct: f64,
    pub annualized_volatility_pct: f64,
    pub rsi_14: f64,
    pub adx_14: f64,
    pub z_score_20: f64,
    pub bb_bandwidth_pct: f64,
    #[serde(default)]
    pub hurst_exponent: f64,
    #[serde(default)]
    pub ou_half_life: f64,
    #[serde(default)]
    pub efficiency_ratio: f64,
    #[serde(default)]
    pub drawdown_52w_pct: f64,
    pub is_squeeze: bool,
    pub regime: MarketRegime,
    pub regime_label: String,
    pub signal_badge: String,
    pub composite_alpha_score: f64,
    // Live fundamental & valuation telemetry (when provided by exchange quote feed)
    #[serde(default)]
    pub market_cap_view: Option<String>,
    #[serde(default)]
    pub trailing_pe: Option<f64>,
    #[serde(default)]
    pub forward_pe: Option<f64>,
    #[serde(default)]
    pub implied_eps_growth_pct: Option<f64>,
    #[serde(default)]
    pub peg_ratio: Option<f64>,
    #[serde(default)]
    pub price_to_sales: Option<f64>,
    #[serde(default)]
    pub roe_pct: Option<f64>,
    #[serde(default)]
    pub gross_margin_pct: Option<f64>,
    #[serde(default)]
    pub net_margin_pct: Option<f64>,
    #[serde(default)]
    pub debt_to_equity_pct: Option<f64>,
    #[serde(default)]
    pub dividend_yield_pct: Option<f64>,
    #[serde(default)]
    pub beta: Option<f64>,
    // Continuous 0..100 factor fit scores across all 10 Quantitative Factor Disciplines
    #[serde(default)]
    pub discipline_scores: HashMap<String, f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenerReport {
    pub scanned_count: usize,
    pub bull_regime_count: usize,
    pub squeeze_count: usize,
    pub actionable_signals_count: usize,
    pub rows: Vec<ScreenerRow>,
}

/// Cross-Sectional Multi-Factor, Live Fundamental & 10-Discipline Screener:
/// Computes point-in-time momentum (1D/20D/60D), annualized volatility, Wilder RSI & ADX,
/// Bollinger Bandwidth Squeeze state, Z-score, 4-scale Fractal Hurst + OU Half-Life, Kaufman ER,
/// AND scores every live security across all 10 Quantitative Factor Disciplines using live
/// fundamental ratios (ROE, Fwd P/E, PEG, Gross/Net Margins, Debt/Equity, Dividend Yield, Beta).
pub fn run_multi_factor_screener(
    assets: &[AssetSeriesInput],
    strategy_id: StrategyId,
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
) -> ScreenerReport {
    let mut rows = Vec::with_capacity(assets.len());
    let mut bull_regime_count = 0_usize;
    let mut squeeze_count = 0_usize;
    let mut actionable_signals_count = 0_usize;

    for asset in assets {
        let candles = &asset.candles;
        if candles.len() < 35 {
            continue;
        }
        let n = candles.len();
        let sym = asset.symbol.trim().to_uppercase();
        let sector = infer_sector_for_symbol(&sym);
        let ann_days = sector.trading_days_per_year();

        let fund = asset.fundamentals.clone().unwrap_or_default();
        let name = asset
            .name
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| fund.name.clone().filter(|s| !s.trim().is_empty()))
            .unwrap_or_else(|| sym.clone());
        let universe = asset
            .universe
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| sector.label().to_string());
        let issuer = asset
            .issuer_or_industry
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Live Market Feed".to_string());

        let is_crypto = sector == AssetSector::CryptoSpot || universe == "Crypto Spot";
        let is_fund = sector == AssetSector::MutualFund
            || sector == AssetSector::PassiveEtf
            || sector == AssetSector::FixedIncomeCommodity
            || universe.contains("ETF")
            || universe.contains("Fund");

        let indicators = build_indicators(candles, params, risk);
        let last_c = &candles[n - 1];
        let last_ind = &indicators[n - 1];

        let prev_1 = candles[n.saturating_sub(2)].close.max(1e-9);
        let prev_20 = candles[n.saturating_sub(21)].close.max(1e-9);
        let prev_60 = candles[n.saturating_sub(61)].close.max(1e-9);

        let ret_1d = ((last_c.close / prev_1) - 1.0) * 100.0;
        let ret_20d = ((last_c.close / prev_20) - 1.0) * 100.0;
        let ret_60d = ((last_c.close / prev_60) - 1.0) * 100.0;

        let candle_hi_252 = candles[n.saturating_sub(252)..]
            .iter()
            .map(|c| c.high)
            .fold(last_c.close, f64::max);
        let hi_52w = fund
            .high_52w
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(candle_hi_252)
            .max(last_c.close);
        let drawdown_52w = if hi_52w > 1e-9 {
            (((hi_52w - last_c.close) / hi_52w) * 100.0).max(0.0)
        } else {
            0.0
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
        let ann_vol = (var.sqrt() * ann_days.sqrt() * 100.0).max(1.0);

        let closes_vec: Vec<f64> = candles.iter().map(|c| c.close).collect();
        let rsi = last_ind.rsi.unwrap_or(50.0);
        let adx = last_ind.adx.unwrap_or(18.0);
        let z_score = last_ind.z_score.unwrap_or(0.0);
        let bb_bw = last_ind.bb_bandwidth_pct.unwrap_or(4.0);
        let hurst = last_ind
            .hurst_exponent
            .unwrap_or_else(|| estimate_hurst_exponent(&closes_vec));
        let ou_hl = last_ind
            .ou_half_life
            .unwrap_or_else(|| estimate_ou_half_life(&closes_vec));
        let eff_ratio = last_ind.efficiency_ratio.unwrap_or(0.30);
        let sma_macro = last_ind
            .sma_regime
            .or(last_ind.ema_slow)
            .unwrap_or(last_c.close);
        let is_squeeze = last_ind.is_squeeze;

        if last_ind.regime == MarketRegime::TrendingBull {
            bull_regime_count += 1;
        }
        if is_squeeze {
            squeeze_count += 1;
        }

        let sig = evaluate_signal(strategy_id, n - 1, candles, &indicators, params, risk, None);
        let signal_badge = match sig {
            SignalAction::EnterLong { .. } => {
                actionable_signals_count += 1;
                "ENTRY_SIGNAL".to_string()
            }
            SignalAction::ExitLong { .. } => "TAKE_PROFIT_WARN".to_string(),
            SignalAction::Hold => {
                if is_squeeze && ret_20d >= 0.0 {
                    actionable_signals_count += 1;
                    "SQUEEZE_COIL".to_string()
                } else if rsi <= 34.0 && z_score <= -1.4 {
                    actionable_signals_count += 1;
                    "OVERSOLD_SETUP".to_string()
                } else if last_ind.regime == MarketRegime::TrendingBull && adx >= 25.0 {
                    "TREND_LEADER".to_string()
                } else {
                    "NEUTRAL".to_string()
                }
            }
        };

        let vol_norm = ann_vol.max(8.0);
        let mom_factor = ((0.55 * ret_20d + 0.45 * ret_60d) / vol_norm) * 28.0;
        let trend_bonus = match last_ind.regime {
            MarketRegime::TrendingBull => 14.0 + (adx - 20.0).clamp(0.0, 20.0) * 0.4,
            MarketRegime::VolatilitySqueeze => 10.0,
            MarketRegime::Ranging => 0.0,
            MarketRegime::TrendingBear => -15.0,
            MarketRegime::HighVolatility => -10.0,
        };
        let reversion_adj = if rsi < 33.0 {
            8.0
        } else if rsi > 76.0 {
            -6.0
        } else {
            0.0
        };
        let alpha_score = (mom_factor + trend_bonus + reversion_adj).clamp(-99.0, 99.0);

        let trailing_pe = fund.trailing_pe.filter(|v| v.is_finite() && *v > 0.0);
        let forward_pe = fund
            .forward_pe
            .filter(|v| v.is_finite() && *v > 0.0)
            .or(trailing_pe);
        let implied_eps_growth = match (fund.trailing_eps, fund.forward_eps) {
            (Some(te), Some(fe)) if te > 0.05 && fe > 0.0 => {
                Some(round2((((fe - te) / te) * 100.0).clamp(-80.0, 250.0)))
            }
            _ => match (trailing_pe, forward_pe) {
                (Some(tp), Some(fp)) if fp > 1.0 && tp > 1.0 && (tp - fp).abs() > 0.05 => {
                    Some(round2((((tp / fp) - 1.0) * 100.0).clamp(-60.0, 200.0)))
                }
                _ => None,
            },
        };
        let peg_ratio = match (forward_pe, implied_eps_growth) {
            (Some(fp), Some(gr)) if gr >= 3.0 => Some(round2((fp / gr).clamp(0.1, 15.0))),
            _ => None,
        };
        let ps_val = fund
            .forward_price_to_sales
            .or(fund.price_to_sales)
            .filter(|v| v.is_finite() && *v > 0.0);

        let discipline_scores = compute_ten_discipline_scores(
            is_crypto,
            is_fund,
            last_c.close,
            sma_macro,
            ret_20d,
            ret_60d,
            ann_vol,
            rsi,
            adx,
            z_score,
            hurst,
            ou_hl,
            eff_ratio,
            drawdown_52w,
            is_squeeze,
            trailing_pe,
            forward_pe,
            implied_eps_growth,
            peg_ratio,
            ps_val,
            &fund,
        );

        rows.push(ScreenerRow {
            symbol: sym,
            name,
            universe,
            issuer_or_industry: issuer,
            last_price: round2(last_c.close),
            return_1d_pct: round2(ret_1d),
            return_20d_pct: round2(ret_20d),
            return_60d_pct: round2(ret_60d),
            annualized_volatility_pct: round2(ann_vol),
            rsi_14: round2(rsi),
            adx_14: round2(adx),
            z_score_20: round2(z_score),
            bb_bandwidth_pct: round2(bb_bw),
            hurst_exponent: round2(hurst),
            ou_half_life: round2(ou_hl),
            efficiency_ratio: round2(eff_ratio),
            drawdown_52w_pct: round2(drawdown_52w),
            is_squeeze,
            regime: last_ind.regime,
            regime_label: last_ind.regime.label().to_string(),
            signal_badge,
            composite_alpha_score: round2(alpha_score),
            market_cap_view: fund.market_cap_view,
            trailing_pe: trailing_pe.map(round2),
            forward_pe: forward_pe.map(round2),
            implied_eps_growth_pct: implied_eps_growth,
            peg_ratio,
            price_to_sales: ps_val.map(round2),
            roe_pct: fund.roe_pct.map(round2),
            gross_margin_pct: fund.gross_margin_pct.map(round2),
            net_margin_pct: fund.net_margin_pct.map(round2),
            debt_to_equity_pct: fund.debt_to_equity_pct.map(round2),
            dividend_yield_pct: fund.dividend_yield_pct.map(round2),
            beta: fund.beta.map(round2),
            discipline_scores,
        });
    }

    rows.sort_by(|a, b| {
        b.composite_alpha_score
            .partial_cmp(&a.composite_alpha_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    ScreenerReport {
        scanned_count: rows.len(),
        bull_regime_count,
        squeeze_count,
        actionable_signals_count,
        rows,
    }
}

#[allow(clippy::too_many_arguments)]
fn compute_ten_discipline_scores(
    is_crypto: bool,
    is_fund: bool,
    last_price: f64,
    sma_macro: f64,
    ret_20d: f64,
    ret_60d: f64,
    ann_vol: f64,
    rsi: f64,
    adx: f64,
    z_score: f64,
    hurst: f64,
    ou_hl: f64,
    eff_ratio: f64,
    drawdown_52w: f64,
    is_squeeze: bool,
    trailing_pe: Option<f64>,
    forward_pe: Option<f64>,
    implied_eps_growth: Option<f64>,
    peg_ratio: Option<f64>,
    ps_val: Option<f64>,
    fund: &FundamentalSnapshot,
) -> HashMap<String, f64> {
    let mut map = HashMap::with_capacity(10);

    let roe = fund.roe_pct;
    let gross_m = fund.gross_margin_pct;
    let net_m = fund.net_margin_pct;
    let debt_eq = fund.debt_to_equity_pct;
    let div_y = fund.dividend_yield_pct.unwrap_or(0.0).max(0.0);
    let beta = fund.beta.unwrap_or(if is_crypto {
        1.45
    } else if is_fund {
        0.85
    } else {
        1.05
    });

    // 1. Quality Compounder & Moat: high ROE + high Net/Gross Margin + low Debt/Eq + disciplined Fwd P/E (observed-only, no synthetic equity imputations)
    let quality_moat = if is_crypto {
        12.0
    } else {
        let roe_pts = roe
            .map(|r| r.clamp(-10.0, 65.0) * 0.72)
            .unwrap_or(if is_fund { 16.0 } else { 0.0 });
        let mgn_pts = net_m
            .map(|m| m.clamp(-10.0, 45.0) * 0.85)
            .unwrap_or(if is_fund { 14.0 } else { 0.0 });
        let debt_adj = debt_eq
            .map(|d| (80.0 - d.clamp(0.0, 220.0)) * 0.11)
            .unwrap_or(if is_fund { 4.0 } else { 0.0 });
        let pe_adj = forward_pe
            .map(|p| {
                if p <= 24.0 {
                    8.0
                } else {
                    -((p - 24.0).min(45.0) * 0.35)
                }
            })
            .unwrap_or(0.0);
        let vol_adj = (30.0 - ann_vol.min(55.0)) * 0.32;
        (24.0 + roe_pts + mgn_pts + debt_adj + pe_adj + vol_adj).clamp(5.0, 99.0)
    };
    map.insert("quality_moat".to_string(), round2(quality_moat));

    // 2. Deep Value & Margin of Safety: high Forward Earnings Yield (100 / Fwd P/E), low P/S, low leverage
    let deep_value = if is_crypto {
        10.0
    } else if let Some(fpe) = forward_pe {
        let earn_yield = (100.0 / fpe.max(3.0)).clamp(0.5, 22.0);
        let ps_adj = ps_val.map(|ps| (5.0 - ps.min(18.0)) * 2.4).unwrap_or(0.0);
        let debt_adj = debt_eq
            .map(|d| (75.0 - d.clamp(0.0, 200.0)) * 0.10)
            .unwrap_or(0.0);
        let profit_ok = match net_m {
            Some(m) if m >= 6.0 => 10.0,
            Some(_) => -12.0,
            None => 0.0,
        };
        let div_bonus = div_y.min(6.0) * 1.8;
        (18.0 + earn_yield * 4.2 + ps_adj + debt_adj + profit_ok + div_bonus).clamp(5.0, 99.0)
    } else if is_fund {
        (42.0 + div_y.min(6.0) * 4.5 + (22.0 - ann_vol.min(35.0)) * 0.5).clamp(15.0, 82.0)
    } else {
        20.0
    };
    map.insert("deep_value_margin".to_string(), round2(deep_value));

    // 3. GARP (Growth at a Reasonable Price): low positive PEG + 12..50% implied EPS growth + positive net margin
    let garp = if is_crypto {
        14.0
    } else if let Some(peg) = peg_ratio {
        let peg_pts = ((2.4 - peg.clamp(0.25, 4.0)) * 26.0).clamp(-20.0, 54.0);
        let gr_pts = implied_eps_growth
            .map(|g| g.clamp(0.0, 48.0) * 0.48)
            .unwrap_or(0.0);
        let mgn_pts = net_m.map(|m| m.clamp(-5.0, 30.0) * 0.35).unwrap_or(0.0);
        let rsi_adj = if rsi < 72.0 { 4.0 } else { -8.0 };
        (18.0 + peg_pts + gr_pts + mgn_pts + rsi_adj).clamp(5.0, 99.0)
    } else {
        let fallback_gr = implied_eps_growth.unwrap_or(0.0).clamp(-10.0, 35.0) * 0.6;
        let pe_pen = forward_pe
            .map(|p| (26.0 - p).clamp(-20.0, 12.0))
            .unwrap_or(0.0);
        (28.0 + fallback_gr + pe_pen).clamp(8.0, 74.0)
    };
    map.insert("garp_valuation".to_string(), round2(garp));

    // 4. Global Macro & Trend Leadership: 60D/20D trend + Fractal Hurst persistence + ADX + macro alignment
    let above_macro = if last_price >= sma_macro { 12.0 } else { -12.0 };
    let hurst_pts = ((hurst - 0.50) * 110.0).clamp(-18.0, 24.0);
    let mom_pts = ((0.60 * ret_60d + 0.40 * ret_20d) / ann_vol.max(9.0) * 22.0).clamp(-28.0, 36.0);
    let adx_pts = ((adx - 18.0) * 0.45).clamp(-5.0, 14.0);
    let eps_acc = implied_eps_growth.unwrap_or(0.0).clamp(-10.0, 40.0) * 0.22;
    let macro_trend = (36.0 + above_macro + hurst_pts + mom_pts + adx_pts + eps_acc
        - drawdown_52w * 0.35)
        .clamp(5.0, 99.0);
    map.insert("macro_trend_acceleration".to_string(), round2(macro_trend));

    // 5. Rate-of-Change & Squeeze Inflection: 20D velocity vs 60D baseline + Bollinger Squeeze + Kaufman ER
    let velocity_inflection = (ret_20d - (ret_60d / 3.0)).clamp(-25.0, 30.0) * 1.15;
    let squeeze_pts = if is_squeeze { 20.0 } else { 0.0 };
    let er_pts = (eff_ratio * 24.0).clamp(0.0, 22.0);
    let gm_bonus = gross_m.map(|g| g.clamp(0.0, 75.0) * 0.14).unwrap_or(0.0);
    let roc_inflection = (30.0
        + velocity_inflection
        + squeeze_pts
        + er_pts
        + gm_bonus
        + ret_20d.clamp(-15.0, 25.0) * 0.45)
        .clamp(5.0, 99.0);
    map.insert("roc_inflection".to_string(), round2(roc_inflection));

    // 6. Secular Operating-Margin Scale: high Gross Margin (>= 50%) + Fwd P/E multiple compression + ROE
    let scalable = if is_crypto {
        15.0
    } else {
        let gm_pts = gross_m
            .map(|g| g.clamp(0.0, 85.0) * 0.62)
            .unwrap_or(if is_fund { 14.0 } else { 0.0 });
        let mult_compression = match (trailing_pe, forward_pe) {
            (Some(tp), Some(fp)) if tp > fp => ((tp - fp) / tp.max(1.0) * 55.0).clamp(0.0, 22.0),
            _ => 0.0,
        };
        let eps_pts = implied_eps_growth.unwrap_or(0.0).clamp(-10.0, 45.0) * 0.35;
        let roe_bonus = roe.map(|r| r.clamp(0.0, 45.0) * 0.25).unwrap_or(0.0);
        (16.0 + gm_pts + mult_compression + eps_pts + roe_bonus).clamp(5.0, 99.0)
    };
    map.insert("scalable_compounder".to_string(), round2(scalable));

    // 7. Shareholder Yield & Income: actual live Dividend/Distribution Yield % + payout durability + low Beta
    let dividend_income = if is_crypto || div_y < 0.05 {
        (10.0 + (25.0 - ann_vol.min(40.0)) * 0.25).clamp(4.0, 24.0)
    } else {
        let yield_pts = (div_y.min(7.5) * 10.5).clamp(0.0, 58.0);
        let beta_pts = ((1.15 - beta.clamp(0.1, 2.0)) * 14.0).clamp(-12.0, 15.0);
        let vol_pts = ((26.0 - ann_vol.min(45.0)) * 0.45).clamp(-10.0, 12.0);
        let coverage_pts = if is_fund || net_m.unwrap_or(0.0) >= 10.0 {
            10.0
        } else if net_m.unwrap_or(0.0) > 0.0 {
            3.0
        } else {
            -12.0
        };
        (14.0 + yield_pts + beta_pts + vol_pts + coverage_pts).clamp(5.0, 99.0)
    };
    map.insert("dividend_fcf_yield".to_string(), round2(dividend_income));

    // 8. Minimum-Variance & Core Ballast: multi-holding ETF/Fund structure + lowest Annualized Vol + low Beta
    let basket_bonus = if is_fund {
        22.0
    } else if is_crypto {
        -25.0
    } else {
        0.0
    };
    let low_vol_pts = ((34.0 - ann_vol.min(60.0)) * 1.45).clamp(-20.0, 46.0);
    let low_beta_pts = ((1.15 - beta.clamp(0.05, 2.2)) * 14.0).clamp(-14.0, 15.0);
    let carry_pts = div_y.min(5.0) * 2.2;
    let min_var_score =
        (24.0 + basket_bonus + low_vol_pts + low_beta_pts + carry_pts).clamp(5.0, 99.0);
    map.insert("low_vol_diversification".to_string(), round2(min_var_score));

    // 9. Statistical Mean-Reversion & OU: negative Z-score + pullback off 52W High + anti-persistent Hurst/short OU + intact solvency
    let oversold_z = (-z_score).clamp(-1.5, 3.0) * 14.5;
    let pullback_pts = if (6.0..=38.0).contains(&drawdown_52w) {
        (drawdown_52w * 0.55).min(18.0)
    } else if drawdown_52w > 38.0 {
        6.0
    } else {
        -6.0
    };
    let rsi_rev = ((54.0 - rsi.clamp(18.0, 82.0)) * 0.55).clamp(-16.0, 18.0);
    let ou_pts = ((0.52 - hurst) * 55.0).clamp(-10.0, 14.0) + if ou_hl <= 32.0 { 8.0 } else { 0.0 };
    let solvency_pts = if is_fund || roe.unwrap_or(0.0) >= 12.0 || net_m.unwrap_or(0.0) >= 8.0 {
        12.0
    } else if is_crypto {
        2.0
    } else {
        -10.0
    };
    let contrarian =
        (32.0 + oversold_z + pullback_pts + rsi_rev + ou_pts + solvency_pts).clamp(5.0, 99.0);
    map.insert("contrarian_reversion".to_string(), round2(contrarian));

    // 10. All-Weather Regime Resilience: controlled vol + macro trend stability + balanced beta + carry/risk-adjusted return
    let sharpe_proxy =
        ((0.5 * ret_60d + 0.5 * ret_20d) / ann_vol.max(6.0) * 14.0).clamp(-16.0, 24.0);
    let vol_resilience = ((30.0 - ann_vol.min(55.0)) * 0.95).clamp(-18.0, 24.0);
    let macro_resilience = if last_price >= sma_macro * 0.97 {
        10.0
    } else {
        -6.0
    };
    let all_weather = (34.0
        + sharpe_proxy
        + vol_resilience
        + macro_resilience
        + div_y.min(5.0) * 2.4
        + if is_fund { 10.0 } else { 0.0 })
    .clamp(5.0, 99.0);
    map.insert("risk_parity_all_weather".to_string(), round2(all_weather));

    map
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
    fn test_multi_factor_screener_ranks_assets_and_ten_disciplines() {
        let inputs = vec![
            AssetSeriesInput {
                symbol: "SERIES_1".to_string(),
                name: None,
                universe: None,
                issuer_or_industry: None,
                fundamentals: Some(FundamentalSnapshot {
                    symbol: "SERIES_1".to_string(),
                    forward_pe: Some(11.5),
                    trailing_pe: Some(15.0),
                    roe_pct: Some(28.0),
                    gross_margin_pct: Some(62.0),
                    net_margin_pct: Some(24.0),
                    debt_to_equity_pct: Some(22.0),
                    dividend_yield_pct: Some(3.4),
                    beta: Some(0.82),
                    ..Default::default()
                }),
                candles: generate_stress_scenario_candles(
                    "STRESS-REGIME",
                    "1d",
                    180,
                    42,
                    1_750_000_000,
                ),
            },
            AssetSeriesInput {
                symbol: "SERIES_2".to_string(),
                name: None,
                universe: None,
                issuer_or_industry: None,
                fundamentals: None,
                candles: generate_stress_scenario_candles(
                    "STRESS-CHOP",
                    "1d",
                    180,
                    99,
                    1_750_000_000,
                ),
            },
        ];

        let report = run_multi_factor_screener(
            &inputs,
            StrategyId::RegimeEnsemble,
            &StrategyParameters::default(),
            &ExecutionRiskConfig::default(),
        );
        assert_eq!(report.scanned_count, 2);
        assert!(report.rows[0].composite_alpha_score >= report.rows[1].composite_alpha_score);
        assert_eq!(report.rows[0].discipline_scores.len(), 10);
        let s1 = report
            .rows
            .iter()
            .find(|r| r.symbol == "SERIES_1")
            .expect("series 1");
        assert!(s1.discipline_scores["quality_moat"] > 65.0);
        assert!(s1.discipline_scores["dividend_fcf_yield"] > 50.0);
    }
}
