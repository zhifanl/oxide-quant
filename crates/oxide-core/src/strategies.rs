use crate::types::{
    Candle, ExecutionRiskConfig, IndicatorPoint, MarketRegime, OpenPosition, SignalAction,
    StrategyId, StrategyMetadata, StrategyParameters,
};

pub fn strategy_catalog() -> Vec<StrategyMetadata> {
    vec![
        StrategyMetadata {
            id: StrategyId::RegimeEnsemble,
            name: "Adaptive Regime Ensemble",
            category: "Multi-Regime Fractal Meta-Router",
            summary: "Routes dynamically between Trend, Breakout, KAMA, VWAP, and Mean-Reversion sub-models using Wilder's ADX, Fractal Hurst Exponent, Bollinger Squeeze, and Macro SMA.",
            entry_rule: "Trending Bull (ADX >= threshold or Hurst >= 0.56): Donchian/KAMA/EMA trend. Squeeze: MACD expansion. Ranging / Anti-Persistent: Bollinger/RSI or VWAP reversion.",
            exit_rule: "Queued for T+1 Open on EMA/KAMA cross or channel exit, or intrabar ratcheting ATR trailing stop (trend) / 20-SMA midline (range).",
            expected_profile: "Win Rate 52-66% | Smoothest Blended Sharpe Across Sector Regimes",
            ideal_regime: "All Regimes (Adaptive Meta-Model)",
        },
        StrategyMetadata {
            id: StrategyId::EmaRegime,
            name: "Dual EMA + Macro Regime",
            category: "Systematic Trend Following",
            summary: "Captures sustained directional momentum while filtering out bear-market whipsaws via a 120-bar macro moving average filter.",
            entry_rule: "Signal at bar T close when Fast EMA crosses or reclaims above Slow EMA above Macro SMA; executes at bar T+1 Open.",
            exit_rule: "Exit at T+1 Open on bearish EMA cross / macro breakdown, or intrabar via ratcheting ATR trailing stop.",
            expected_profile: "Win Rate 40-52% | High Payoff Ratio (2.2x-3.5x Winners vs Losers)",
            ideal_regime: "Sustained Equities & Crypto Trends",
        },
        StrategyMetadata {
            id: StrategyId::BbRsiReversion,
            name: "Bollinger + RSI Reversion",
            category: "Statistical Mean Reversion",
            summary: "Exploits short-horizon liquidity overreactions by buying multi-sigma oversold dips in structurally intact markets and exiting on mean snap-back.",
            entry_rule: "Buy at T+1 Open after price pierces Lower Bollinger Band (or Z-Score <= -1.65) with oversold Wilder's RSI and bullish stabilization.",
            exit_rule: "Take profit at 20-SMA Bollinger Midline, RSI recovery, 18-bar time-stop, or protective ATR hard stop.",
            expected_profile: "Win Rate 62-78% | Short Holding Horizon & High Capital Efficiency",
            ideal_regime: "Sideways / Mean-Reverting Equities & ETFs",
        },
        StrategyMetadata {
            id: StrategyId::DonchianTurtle,
            name: "Donchian ATR Breakout",
            category: "Momentum / Turtle System",
            summary: "Modernized multi-horizon channel breakout using lag-safe N-bar Donchian highs, RSI momentum confirmation, and ATR volatility sizing.",
            entry_rule: "Enter at T+1 Open when Close breaks above prior N-bar Donchian High with healthy RSI momentum (50 < RSI < 78).",
            exit_rule: "Exit when Close drops below the Donchian Channel Midline or hits the ratcheting ATR trailing stop.",
            expected_profile: "Win Rate 38-52% | Captures Fat-Tail Asymmetric Breakouts",
            ideal_regime: "Breakout Expansions (High-Momentum Equities & Digital Assets)",
        },
        StrategyMetadata {
            id: StrategyId::MacdSqueeze,
            name: "MACD Volatility Squeeze",
            category: "Volatility Compression Breakout",
            summary: "Identifies low-volatility Bollinger Bandwidth compressions ('coiling springs') and enters as MACD histogram momentum expands upward.",
            entry_rule: "Enter at T+1 Open after Bollinger Bandwidth Squeeze (<84% of 50-bar mean) when MACD Histogram turns positive and expands above Fast EMA.",
            exit_rule: "Exit when MACD Histogram flips negative below Fast EMA or hits ratcheting ATR trailing stop.",
            expected_profile: "Win Rate 46-58% | High Risk-Reward Post-Consolidation Breakouts",
            ideal_regime: "Earnings / Consolidation -> Trend Expansion",
        },
        StrategyMetadata {
            id: StrategyId::KamaAdaptive,
            name: "Kaufman Adaptive (KAMA) Trend",
            category: "Signal-to-Noise Efficiency Trend",
            summary: "Scales smoothing speed quadratically by Perry Kaufman's Efficiency Ratio (ER) so choppy noise stays flat while clean directional moves lock in rapidly.",
            entry_rule: "Enter at T+1 Open when Close crosses or accelerates above rising KAMA with Efficiency Ratio ER >= 0.34 and supportive macro structure.",
            exit_rule: "Exit at T+1 Open when Close closes below KAMA with negative KAMA slope, or via ratcheting ATR trailing stop.",
            expected_profile: "Win Rate 48-60% | Minimal Whipsaw Drag in Noisy Consolidation",
            ideal_regime: "Noisy Equities, Sector ETFs & Regime Transitions",
        },
        StrategyMetadata {
            id: StrategyId::VwapInstitutional,
            name: "Rolling VWAP Institutional Reclaim",
            category: "Volume-Weighted Execution Flow",
            summary: "Tracks institutional accumulation relative to rolling N-bar Volume-Weighted Average Price (VWAP), buying constructive reclaims of institutional cost basis.",
            entry_rule: "Enter at T+1 Open when price dips near or below rolling VWAP and reclaims above VWAP on bullish bar structure with RSI in [38, 68].",
            exit_rule: "Exit at Upper Bollinger Band expansion, extended Z-score (>= +1.85), breakdown below VWAP - 0.9 ATR, or protective ATR stop.",
            expected_profile: "Win Rate 56-70% | Institutional Cost-Basis Alignment",
            ideal_regime: "Liquid Large-Cap Equities, Index ETFs & Spot Crypto",
        },
        StrategyMetadata {
            id: StrategyId::HurstMomentum,
            name: "Fractal Hurst & OU Regime Filter",
            category: "Quantitative Time-Series Physics",
            summary: "Estimates the Rescaled-Range Hurst Exponent (H) and Ornstein-Uhlenbeck half-life in real time to switch between fractal trend persistence and OU mean reversion.",
            entry_rule: "Persistent regime (H >= 0.54): enter trend continuation above Fast EMA. Anti-persistent regime (H <= 0.46): enter oversold Z-score reversion with short OU half-life.",
            exit_rule: "Adaptive exit calibrated to Ornstein-Uhlenbeck half-life horizon (reversion) or trailing ATR / Hurst decay below 0.48 (trend).",
            expected_profile: "Win Rate 54-68% | Regime-Pure Mathematical Filtering",
            ideal_regime: "Cross-Asset Multi-Horizon Portfolios",
        },
    ]
}

pub fn evaluate_signal(
    strategy: StrategyId,
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    if idx < 3 || idx >= candles.len() || idx >= indicators.len() {
        return SignalAction::Hold;
    }
    if indicators[idx].atr.is_none() {
        return SignalAction::Hold;
    }

    match strategy {
        StrategyId::EmaRegime => evaluate_ema_regime(idx, candles, indicators, risk, open_pos),
        StrategyId::BbRsiReversion => {
            evaluate_bb_rsi_reversion(idx, candles, indicators, params, risk, open_pos)
        }
        StrategyId::DonchianTurtle => {
            evaluate_donchian_turtle(idx, candles, indicators, risk, open_pos)
        }
        StrategyId::MacdSqueeze => evaluate_macd_squeeze(idx, candles, indicators, risk, open_pos),
        StrategyId::KamaAdaptive => {
            evaluate_kama_adaptive(idx, candles, indicators, risk, open_pos)
        }
        StrategyId::VwapInstitutional => {
            evaluate_vwap_institutional(idx, candles, indicators, risk, open_pos)
        }
        StrategyId::HurstMomentum => {
            evaluate_hurst_momentum(idx, candles, indicators, params, risk, open_pos)
        }
        StrategyId::RegimeEnsemble => {
            evaluate_regime_ensemble(idx, candles, indicators, params, risk, open_pos)
        }
    }
}

fn evaluate_ema_regime(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let prev_c = &candles[idx - 1];
    let ind = &indicators[idx];
    let prev_ind = &indicators[idx - 1];

    let (Some(fast), Some(slow)) = (ind.ema_fast, ind.ema_slow) else {
        return SignalAction::Hold;
    };
    let (Some(prev_fast), Some(prev_slow)) = (prev_ind.ema_fast, prev_ind.ema_slow) else {
        return SignalAction::Hold;
    };

    let macro_ok = ind
        .sma_regime
        .map(|m| c.close >= m * 0.985)
        .unwrap_or(c.close >= slow);

    if open_pos.is_some() {
        if fast < slow && prev_fast >= prev_slow {
            return SignalAction::ExitLong {
                reason: format!("Bearish EMA cross (Fast {:.2} < Slow {:.2})", fast, slow),
            };
        }
        if let Some(macro_sma) = ind.sma_regime {
            if c.close < macro_sma * 0.965 {
                return SignalAction::ExitLong {
                    reason: format!(
                        "Macro regime breakdown (Close {:.2} < 96.5% of Macro SMA {:.2})",
                        c.close, macro_sma
                    ),
                };
            }
        }
        return SignalAction::Hold;
    }

    let fresh_cross = fast > slow && prev_fast <= prev_slow;
    let trend_reclaim = fast > slow
        && c.close > fast
        && prev_c.close <= prev_fast
        && ind.rsi.map(|r| (48.0..=72.0).contains(&r)).unwrap_or(false);

    if macro_ok && (fresh_cross || trend_reclaim) {
        let reason = if fresh_cross {
            format!(
                "Bullish EMA crossover (Fast {:.2} > Slow {:.2}) in macro uptrend",
                fast, slow
            )
        } else {
            format!(
                "Trend pullback reclaim above Fast EMA ({:.2}) with RSI {:.1}",
                fast,
                ind.rsi.unwrap_or(55.0)
            )
        };
        return SignalAction::EnterLong {
            reason,
            confidence: if fresh_cross { 0.84 } else { 0.74 },
            stop_atr_multiplier: risk.atr_stop_multiplier,
            target_atr_multiplier: None,
            trailing_stop: true,
        };
    }

    SignalAction::Hold
}

fn evaluate_bb_rsi_reversion(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let ind = &indicators[idx];

    let (Some(bb_mid), Some(bb_low), Some(rsi)) = (ind.bb_middle, ind.bb_lower, ind.rsi) else {
        return SignalAction::Hold;
    };
    let z = ind.z_score.unwrap_or(0.0);

    if let Some(pos) = open_pos {
        let bars_held = idx.saturating_sub(pos.entry_bar);
        if c.close >= bb_mid {
            return SignalAction::ExitLong {
                reason: format!(
                    "Mean snap-back complete: Close {:.2} reached 20-SMA Midline {:.2}",
                    c.close, bb_mid
                ),
            };
        }
        if rsi >= (params.rsi_overbought - 5.0).max(58.0) {
            return SignalAction::ExitLong {
                reason: format!("Momentum recovery target reached (RSI {:.1})", rsi),
            };
        }
        if bars_held >= 18 {
            return SignalAction::ExitLong {
                reason: format!("18-bar time-stop exit ({} bars held)", bars_held),
            };
        }
        return SignalAction::Hold;
    }

    let no_freefall = ind.sma_regime.map(|m| c.close >= m * 0.88).unwrap_or(true);

    let prev_ind = &indicators[idx - 1];
    let prev_pierced = prev_ind
        .bb_lower
        .map(|p_low| candles[idx - 1].low <= p_low * 1.004)
        .unwrap_or(false);
    let band_pierced = c.low <= bb_low * 1.004 || z <= -1.55 || prev_pierced;
    let prev_rsi_os = prev_ind
        .rsi
        .map(|pr| pr <= params.rsi_oversold + 3.0)
        .unwrap_or(false);
    let rsi_oversold = rsi <= params.rsi_oversold + 5.0 || prev_rsi_os;
    let below_mean = c.close < bb_mid * 0.994;
    let bullish_stabilization = c.close >= c.open;

    if no_freefall && below_mean && band_pierced && rsi_oversold && bullish_stabilization {
        return SignalAction::EnterLong {
            reason: format!(
                "Oversold bounce: RSI {:.1}, Z-score {:.2}SD near Lower Bollinger ({:.2})",
                rsi, z, bb_low
            ),
            confidence: 0.74 + (-z - 1.5).clamp(0.0, 0.21),
            stop_atr_multiplier: risk.atr_stop_multiplier.max(1.8),
            target_atr_multiplier: risk.take_profit_atr_multiplier.or(Some(3.2)),
            trailing_stop: false,
        };
    }

    SignalAction::Hold
}

fn evaluate_donchian_turtle(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let ind = &indicators[idx];

    let (Some(d_up), Some(d_low)) = (ind.donchian_upper, ind.donchian_lower) else {
        return SignalAction::Hold;
    };
    let d_mid = 0.5 * (d_up + d_low);
    let rsi = ind.rsi.unwrap_or(55.0);

    if open_pos.is_some() {
        if c.close < d_mid {
            return SignalAction::ExitLong {
                reason: format!(
                    "Turtle channel exit: Close {:.2} fell below Donchian Midline {:.2}",
                    c.close, d_mid
                ),
            };
        }
        return SignalAction::Hold;
    }

    if c.close > d_up && (50.0..=78.0).contains(&rsi) {
        return SignalAction::EnterLong {
            reason: format!(
                "Donchian N-bar breakout above {:.2} confirmed by RSI {:.1}",
                d_up, rsi
            ),
            confidence: 0.83,
            stop_atr_multiplier: risk.atr_stop_multiplier,
            target_atr_multiplier: None,
            trailing_stop: true,
        };
    }

    SignalAction::Hold
}

fn evaluate_macd_squeeze(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let ind = &indicators[idx];
    let prev_ind = &indicators[idx - 1];

    let (Some(hist), Some(prev_hist), Some(fast)) =
        (ind.macd_hist, prev_ind.macd_hist, ind.ema_fast)
    else {
        return SignalAction::Hold;
    };

    if open_pos.is_some() {
        if hist < 0.0 && prev_hist >= 0.0 && c.close < fast {
            return SignalAction::ExitLong {
                reason: format!(
                    "MACD histogram flipped negative ({:.3}) below Fast EMA {:.2}",
                    hist, fast
                ),
            };
        }
        return SignalAction::Hold;
    }

    let recent_squeeze = (idx.saturating_sub(4)..=idx).any(|k| indicators[k].is_squeeze);
    let macro_ok = ind.sma_regime.map(|m| c.close >= m * 0.97).unwrap_or(true);
    let rsi = ind.rsi.unwrap_or(55.0);

    if recent_squeeze
        && macro_ok
        && hist > 0.0
        && hist > prev_hist
        && c.close > fast
        && (48.0..=76.0).contains(&rsi)
    {
        return SignalAction::EnterLong {
            reason: format!(
                "Volatility Squeeze release: BW {:.2}%, MACD Hist +{:.3} expanding above EMA {:.2}",
                ind.bb_bandwidth_pct.unwrap_or(2.5),
                hist,
                fast
            ),
            confidence: 0.81,
            stop_atr_multiplier: risk.atr_stop_multiplier,
            target_atr_multiplier: None,
            trailing_stop: true,
        };
    }

    SignalAction::Hold
}

fn evaluate_kama_adaptive(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let prev_c = &candles[idx - 1];
    let ind = &indicators[idx];
    let prev_ind = &indicators[idx - 1];

    let (Some(kama), Some(prev_kama), Some(er)) = (ind.kama, prev_ind.kama, ind.efficiency_ratio)
    else {
        return SignalAction::Hold;
    };

    if open_pos.is_some() {
        if c.close < kama * 0.992 && kama < prev_kama {
            return SignalAction::ExitLong {
                reason: format!(
                    "KAMA efficiency trend breakdown: Close {:.2} < declining KAMA {:.2} (ER {:.2})",
                    c.close, kama, er
                ),
            };
        }
        return SignalAction::Hold;
    }

    let macro_ok = ind.sma_regime.map(|m| c.close >= m * 0.975).unwrap_or(true);
    let rsi = ind.rsi.unwrap_or(55.0);
    let kama_rising = kama > prev_kama;
    let fresh_reclaim = c.close > kama && (prev_c.close <= prev_kama || er >= 0.45);

    if macro_ok && kama_rising && fresh_reclaim && er >= 0.34 && (48.0..=76.0).contains(&rsi) {
        return SignalAction::EnterLong {
            reason: format!(
                "Kaufman Adaptive trend lock: Close {:.2} > rising KAMA {:.2} (Efficiency Ratio {:.2})",
                c.close, kama, er
            ),
            confidence: (0.72 + er * 0.22).clamp(0.72, 0.94),
            stop_atr_multiplier: risk.atr_stop_multiplier,
            target_atr_multiplier: None,
            trailing_stop: true,
        };
    }

    SignalAction::Hold
}

fn evaluate_vwap_institutional(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let prev_c = &candles[idx - 1];
    let ind = &indicators[idx];
    let prev_ind = &indicators[idx - 1];

    let (Some(vwap), Some(prev_vwap)) = (ind.rolling_vwap, prev_ind.rolling_vwap) else {
        return SignalAction::Hold;
    };
    let atr = ind.atr.unwrap_or(c.close * 0.015);
    let z = ind.z_score.unwrap_or(0.0);
    let rsi = ind.rsi.unwrap_or(52.0);

    if let Some(pos) = open_pos {
        let bars_held = idx.saturating_sub(pos.entry_bar);
        if z >= 1.85 || rsi >= 74.0 {
            return SignalAction::ExitLong {
                reason: format!(
                    "Institutional VWAP extension harvest: Z-score +{:.2}SD, RSI {:.1}",
                    z, rsi
                ),
            };
        }
        if c.close < vwap - 0.85 * atr && bars_held >= 2 {
            return SignalAction::ExitLong {
                reason: format!(
                    "Lost institutional VWAP support ({:.2}) by > 0.85 ATR",
                    vwap
                ),
            };
        }
        return SignalAction::Hold;
    }

    let macro_ok = ind.sma_regime.map(|m| c.close >= m * 0.94).unwrap_or(true);
    let touched_vwap = prev_c.low <= prev_vwap * 1.005 || c.low <= vwap * 1.004;
    let reclaimed_vwap = c.close > vwap && c.close > c.open;
    let vol_expansion = c.volume <= 0.0 || prev_c.volume <= 0.0 || c.volume >= prev_c.volume * 0.85;

    if macro_ok && touched_vwap && reclaimed_vwap && vol_expansion && (38.0..=67.0).contains(&rsi) {
        return SignalAction::EnterLong {
            reason: format!(
                "Institutional VWAP reclaim: Close {:.2} reclaimed rolling VWAP {:.2} (RSI {:.1})",
                c.close, vwap, rsi
            ),
            confidence: 0.79,
            stop_atr_multiplier: risk.atr_stop_multiplier.max(1.8),
            target_atr_multiplier: risk.take_profit_atr_multiplier.or(Some(3.8)),
            trailing_stop: true,
        };
    }

    SignalAction::Hold
}

fn evaluate_hurst_momentum(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let ind = &indicators[idx];
    let hurst = ind.hurst_exponent.unwrap_or(0.50);
    let half_life = ind.ou_half_life.unwrap_or(24.0);

    if let Some(pos) = open_pos {
        let bars_held = idx.saturating_sub(pos.entry_bar);
        if pos.trailing_stop {
            if hurst < 0.45 && c.close < ind.ema_fast.unwrap_or(c.close) {
                return SignalAction::ExitLong {
                    reason: format!(
                        "Fractal persistence decayed (Hurst {:.2} < 0.45) below Fast EMA",
                        hurst
                    ),
                };
            }
            if let SignalAction::ExitLong { reason } =
                evaluate_kama_adaptive(idx, candles, indicators, risk, Some(pos))
            {
                return SignalAction::ExitLong { reason };
            }
            return evaluate_donchian_turtle(idx, candles, indicators, risk, Some(pos));
        } else {
            let max_hold = (half_life.round() as usize).clamp(5, 22);
            if let Some(bb_mid) = ind.bb_middle {
                if c.close >= bb_mid {
                    return SignalAction::ExitLong {
                        reason: format!(
                            "Ornstein-Uhlenbeck mean reversion target {:.2} reached (H={:.2})",
                            bb_mid, hurst
                        ),
                    };
                }
            }
            if bars_held >= max_hold {
                return SignalAction::ExitLong {
                    reason: format!(
                        "OU half-life horizon exit ({} bars >= {:.1}B half-life)",
                        bars_held, half_life
                    ),
                };
            }
            return SignalAction::Hold;
        }
    }

    if hurst >= 0.54 {
        if let SignalAction::EnterLong {
            reason,
            confidence,
            stop_atr_multiplier,
            target_atr_multiplier,
            ..
        } = evaluate_kama_adaptive(idx, candles, indicators, risk, None)
        {
            return SignalAction::EnterLong {
                reason: format!("[Persistent Fractal H={:.2}] {}", hurst, reason),
                confidence: (confidence + 0.04).min(0.95),
                stop_atr_multiplier,
                target_atr_multiplier,
                trailing_stop: true,
            };
        }
        if let SignalAction::EnterLong {
            reason,
            confidence,
            stop_atr_multiplier,
            target_atr_multiplier,
            ..
        } = evaluate_donchian_turtle(idx, candles, indicators, risk, None)
        {
            return SignalAction::EnterLong {
                reason: format!("[Persistent Fractal H={:.2}] {}", hurst, reason),
                confidence: (confidence + 0.03).min(0.94),
                stop_atr_multiplier,
                target_atr_multiplier,
                trailing_stop: true,
            };
        }
    } else if hurst <= 0.47 && half_life <= 35.0 {
        if let SignalAction::EnterLong {
            reason,
            confidence,
            stop_atr_multiplier,
            target_atr_multiplier,
            ..
        } = evaluate_bb_rsi_reversion(idx, candles, indicators, params, risk, None)
        {
            return SignalAction::EnterLong {
                reason: format!(
                    "[Anti-Persistent H={:.2}, OU Half-Life {:.1}B] {}",
                    hurst, half_life, reason
                ),
                confidence: (confidence + 0.05).min(0.94),
                stop_atr_multiplier,
                target_atr_multiplier,
                trailing_stop: false,
            };
        }
    }

    SignalAction::Hold
}

fn evaluate_regime_ensemble(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    params: &StrategyParameters,
    risk: &ExecutionRiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let ind = &indicators[idx];

    if let Some(pos) = open_pos {
        if pos.trailing_stop {
            let prev_ind = &indicators[idx - 1];
            if let (Some(fast), Some(slow), Some(prev_fast), Some(prev_slow)) = (
                ind.ema_fast,
                ind.ema_slow,
                prev_ind.ema_fast,
                prev_ind.ema_slow,
            ) {
                if fast < slow && prev_fast >= prev_slow {
                    return SignalAction::ExitLong {
                        reason: format!(
                            "Ensemble trend exit: Fast EMA {:.2} crossed below Slow EMA {:.2}",
                            fast, slow
                        ),
                    };
                }
            }
            if let (Some(d_up), Some(d_low)) = (ind.donchian_upper, ind.donchian_lower) {
                let d_mid = 0.5 * (d_up + d_low);
                if c.close < d_mid {
                    return SignalAction::ExitLong {
                        reason: format!(
                            "Ensemble channel exit below Donchian Midline {:.2}",
                            d_mid
                        ),
                    };
                }
            }
            return SignalAction::Hold;
        }
        return evaluate_bb_rsi_reversion(idx, candles, indicators, params, risk, Some(pos));
    }

    let hurst = ind.hurst_exponent.unwrap_or(0.50);

    match ind.regime {
        MarketRegime::TrendingBull => {
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_multiplier,
                target_atr_multiplier,
                trailing_stop,
            } = evaluate_donchian_turtle(idx, candles, indicators, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!(
                        "[Bull Trend ADX {:.1} · H {:.2}] {}",
                        ind.adx.unwrap_or(25.0),
                        hurst,
                        reason
                    ),
                    confidence: (confidence + 0.05).min(0.95),
                    stop_atr_multiplier,
                    target_atr_multiplier,
                    trailing_stop,
                };
            }

            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_multiplier,
                target_atr_multiplier,
                trailing_stop,
            } = evaluate_kama_adaptive(idx, candles, indicators, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!(
                        "[Bull Trend ADX {:.1} · H {:.2}] {}",
                        ind.adx.unwrap_or(25.0),
                        hurst,
                        reason
                    ),
                    confidence: (confidence + 0.03).min(0.94),
                    stop_atr_multiplier,
                    target_atr_multiplier,
                    trailing_stop,
                };
            }

            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_multiplier,
                target_atr_multiplier,
                trailing_stop,
            } = evaluate_ema_regime(idx, candles, indicators, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!("[Bull Trend ADX {:.1}] {}", ind.adx.unwrap_or(25.0), reason),
                    confidence,
                    stop_atr_multiplier,
                    target_atr_multiplier,
                    trailing_stop,
                };
            }
            SignalAction::Hold
        }
        MarketRegime::VolatilitySqueeze => {
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_multiplier,
                target_atr_multiplier,
                trailing_stop,
            } = evaluate_macd_squeeze(idx, candles, indicators, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!("[Coiling Squeeze] {}", reason),
                    confidence: (confidence + 0.04).min(0.94),
                    stop_atr_multiplier,
                    target_atr_multiplier,
                    trailing_stop,
                };
            }
            SignalAction::Hold
        }
        MarketRegime::Ranging => {
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_multiplier,
                target_atr_multiplier,
                trailing_stop,
            } = evaluate_bb_rsi_reversion(idx, candles, indicators, params, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!("[Ranging ADX {:.1}] {}", ind.adx.unwrap_or(16.0), reason),
                    confidence,
                    stop_atr_multiplier,
                    target_atr_multiplier,
                    trailing_stop,
                };
            }
            if hurst >= 0.48 {
                if let SignalAction::EnterLong {
                    reason,
                    confidence,
                    stop_atr_multiplier,
                    target_atr_multiplier,
                    trailing_stop,
                } = evaluate_vwap_institutional(idx, candles, indicators, risk, None)
                {
                    return SignalAction::EnterLong {
                        reason: format!("[VWAP Accumulation] {}", reason),
                        confidence,
                        stop_atr_multiplier,
                        target_atr_multiplier,
                        trailing_stop,
                    };
                }
            }
            SignalAction::Hold
        }
        MarketRegime::TrendingBear | MarketRegime::HighVolatility => {
            if let (Some(rsi), Some(z), Some(bb_low)) = (ind.rsi, ind.z_score, ind.bb_lower) {
                if rsi <= 24.0 && z <= -2.15 && c.close > c.open {
                    return SignalAction::EnterLong {
                        reason: format!(
                            "[Defensive Capitulation] Extreme RSI {:.1} & Z {:.2}SD below BB {:.2}",
                            rsi, z, bb_low
                        ),
                        confidence: 0.72,
                        stop_atr_multiplier: 1.7,
                        target_atr_multiplier: Some(2.6),
                        trailing_stop: false,
                    };
                }
            }
            SignalAction::Hold
        }
    }
}
