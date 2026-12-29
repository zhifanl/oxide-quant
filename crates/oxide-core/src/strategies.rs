use crate::types::{
    Candle, ExecutionRiskConfig, IndicatorPoint, MarketRegime, OpenPosition, SignalAction,
    StrategyId, StrategyMetadata, StrategyParameters,
};

pub fn strategy_catalog() -> Vec<StrategyMetadata> {
    vec![
        StrategyMetadata {
            id: StrategyId::RegimeEnsemble,
            name: "Adaptive Regime Ensemble",
            category: "Multi-Regime Hybrid",
            summary: "Routes dynamically between negatively correlated Trend/Breakout and Mean-Reversion sub-models using Wilder's ADX, Bollinger Squeeze, and Macro SMA.",
            entry_rule: "Trending Bull (ADX >= threshold): Donchian breakout or EMA crossover. Squeeze: MACD expansion. Ranging (ADX < threshold): Bollinger/RSI oversold bounce.",
            exit_rule: "Queued for T+1 Open on EMA cross / channel exit, or intrabar ratcheting ATR trailing stop (trend) / 20-SMA midline (range).",
            expected_profile: "Win Rate 50-64% | Smoothest Blended Sharpe Across Sector Regimes",
            ideal_regime: "All Regimes (Adaptive)",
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
            summary: "Modernized Richard Dennis Turtle Trading channel breakout using lag-safe N-bar highs, RSI momentum confirmation, and ATR volatility sizing.",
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
    if idx < 3 || idx >= candles.len() {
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
                "Oversold bounce: RSI {:.1}, Z-score {:.2}σ near Lower Bollinger ({:.2})",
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
                    reason: format!("[Bull Trend ADX {:.1}] {}", ind.adx.unwrap_or(25.0), reason),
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
            SignalAction::Hold
        }
        MarketRegime::TrendingBear | MarketRegime::HighVolatility => {
            if let (Some(rsi), Some(z), Some(bb_low)) = (ind.rsi, ind.z_score, ind.bb_lower) {
                if rsi <= 24.0 && z <= -2.15 && c.close > c.open {
                    return SignalAction::EnterLong {
                        reason: format!(
                            "[Defensive Capitulation] Extreme RSI {:.1} & Z {:.2}σ below BB {:.2}",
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
