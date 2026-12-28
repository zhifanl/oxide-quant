use crate::domain::{
    Candle, IndicatorPoint, MarketRegime, OpenPosition, RiskConfig, SignalAction, StrategyId,
    StrategyMeta, StrategyParams,
};

pub fn strategy_catalog() -> Vec<StrategyMeta> {
    vec![
        StrategyMeta {
            id: StrategyId::RegimeEnsemble,
            name: "Adaptive Regime Ensemble",
            category: "Multi-Regime Hybrid (Recommended)",
            summary: "Combines negatively correlated Trend-Following and Mean-Reversion engines by classifying live market structure via ADX and macro SMA.",
            entry_rule: "If ADX >= threshold & Bull Regime: enter on Donchian breakout or EMA crossover. If ADX < threshold (Ranging): buy Bollinger/RSI oversold dips.",
            exit_rule: "Rides trends with an ATR trailing stop in trending regimes; snaps quick profits at the Bollinger midline or RSI > 62 in ranging regimes.",
            expected_profile: "Balanced Win Rate (52-64%) | Smoothest Equity Curve & Highest Blended Sharpe",
        },
        StrategyMeta {
            id: StrategyId::EmaRegime,
            name: "Dual EMA + Macro Regime",
            category: "Systematic Trend Following",
            summary: "Captures sustained directional momentum while filtering out bear-market whipsaws using a long-horizon macro moving average filter.",
            entry_rule: "Go Long when Fast EMA crosses or holds above Slow EMA while price trades above the Macro Regime SMA.",
            exit_rule: "Exit on Fast/Slow EMA bearish cross, macro regime breakdown, or ratcheting ATR trailing stop.",
            expected_profile: "Moderate Win Rate (40-50%) | High Payoff Ratio (2.2x-3.5x winners vs losers)",
        },
        StrategyMeta {
            id: StrategyId::BbRsiReversion,
            name: "Bollinger + RSI Reversion",
            category: "Statistical Mean Reversion",
            summary: "Exploits short-term liquidity overreactions by buying multi-sigma oversold dips in structurally intact markets and exiting on mean snap-back.",
            entry_rule: "Buy when Price pierces Lower Bollinger Band (Z-score <= -1.8) and Wilder's RSI drops into oversold territory without macro freefall.",
            exit_rule: "Take profit rapidly at Bollinger Midline (20-SMA), RSI recovery, 18-bar time stop, or tight ATR hard stop.",
            expected_profile: "High Win Rate (65-78%) | Short Holding Period & Frequent Compounding",
        },
        StrategyMeta {
            id: StrategyId::DonchianTurtle,
            name: "Donchian ATR Breakout",
            category: "Momentum / Turtle System",
            summary: "Modernized Richard Dennis Turtle Trading breakout system using lagged N-bar price channels, RSI momentum confirmation, and ATR volatility sizing.",
            entry_rule: "Enter Long when Close breaks above prior N-bar Donchian High with RSI confirming healthy momentum (50 < RSI < 78).",
            exit_rule: "Exit when Close drops below the Donchian Channel Midline or hits the ratcheting 2.2x ATR trailing stop.",
            expected_profile: "Classic Trend Profile (38-48% Win Rate) | Captures Fat-Tail Breakouts",
        },
    ]
}

pub fn evaluate_signal(
    strategy: StrategyId,
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    params: &StrategyParams,
    risk: &RiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    if idx < 2 || idx >= candles.len() {
        return SignalAction::Hold;
    }
    let ind = &indicators[idx];
    if ind.atr.is_none() {
        return SignalAction::Hold;
    }

    match strategy {
        StrategyId::EmaRegime => eval_ema_regime(idx, candles, indicators, risk, open_pos),
        StrategyId::BbRsiReversion => {
            eval_bb_rsi_reversion(idx, candles, indicators, params, risk, open_pos)
        }
        StrategyId::DonchianTurtle => eval_donchian_turtle(idx, candles, indicators, risk, open_pos),
        StrategyId::RegimeEnsemble => {
            eval_regime_ensemble(idx, candles, indicators, params, risk, open_pos)
        }
    }
}

fn eval_ema_regime(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    risk: &RiskConfig,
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
                        "Macro regime breakdown (Close {:.2} < 96.5% of Regime SMA {:.2})",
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
            stop_atr_mult: risk.atr_stop_mult,
            target_atr_mult: None,
            trailing_stop: true,
        };
    }

    SignalAction::Hold
}

fn eval_bb_rsi_reversion(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    params: &StrategyParams,
    risk: &RiskConfig,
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
                    "Mean reversion complete: Close {:.2} reached Bollinger Midline {:.2}",
                    c.close, bb_mid
                ),
            };
        }
        if rsi >= (params.rsi_overbought - 5.0).max(58.0) {
            return SignalAction::ExitLong {
                reason: format!("Momentum snap-back target hit (RSI {:.1})", rsi),
            };
        }
        if bars_held >= 18 {
            return SignalAction::ExitLong {
                reason: format!("Time-stop exit after {} bars without full reversion", bars_held),
            };
        }
        return SignalAction::Hold;
    }

    // Macro crash guard: avoid catching falling knives in severe bear cascades.
    let no_freefall = ind
        .sma_regime
        .map(|m| c.close >= m * 0.90)
        .unwrap_or(true);

    let band_pierced = c.low <= bb_low && z <= -1.85;
    let rsi_oversold = rsi <= params.rsi_oversold;
    let bullish_stabilization = c.close > c.open && c.close > candles[idx - 1].close;

    if no_freefall && band_pierced && rsi_oversold && bullish_stabilization {
        return SignalAction::EnterLong {
            reason: format!(
                "Oversold reversal candle: RSI {:.1}, Z-score {:.2}σ at Lower Bollinger ({:.2})",
                rsi, z, bb_low
            ),
            confidence: (0.72 + (-z - 1.7).clamp(0.0, 0.23)),
            stop_atr_mult: risk.atr_stop_mult.max(1.8),
            target_atr_mult: risk.take_profit_atr_mult.or(Some(3.2)),
            trailing_stop: false,
        };
    }

    SignalAction::Hold
}

fn eval_donchian_turtle(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    risk: &RiskConfig,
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
                "Donchian breakout above {:.2} confirmed by RSI {:.1}",
                d_up, rsi
            ),
            confidence: 0.82,
            stop_atr_mult: risk.atr_stop_mult,
            target_atr_mult: None,
            trailing_stop: true,
        };
    }

    SignalAction::Hold
}

fn eval_regime_ensemble(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    params: &StrategyParams,
    risk: &RiskConfig,
    open_pos: Option<&OpenPosition>,
) -> SignalAction {
    let c = &candles[idx];
    let ind = &indicators[idx];

    // Manage exits smoothly according to how the trade was entered (trailing trend vs mean reversion)
    if let Some(pos) = open_pos {
        if pos.trailing_stop {
            let prev_ind = &indicators[idx - 1];
            // Trend trade exit check: only exit on fresh bearish cross (not pre-existing lag) or channel breakdown
            if let (Some(fast), Some(slow), Some(prev_fast), Some(prev_slow)) =
                (ind.ema_fast, ind.ema_slow, prev_ind.ema_fast, prev_ind.ema_slow)
            {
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
        } else {
            // Mean-reversion trade exit check
            return eval_bb_rsi_reversion(idx, candles, indicators, params, risk, Some(pos));
        }
    }

    match ind.regime {
        MarketRegime::TrendingBull => {
            // First check high-conviction Donchian breakout, then EMA trend continuation
            let turtle = eval_donchian_turtle(idx, candles, indicators, risk, None);
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_mult,
                target_atr_mult,
                trailing_stop,
            } = turtle
            {
                return SignalAction::EnterLong {
                    reason: format!(
                        "[Trending Regime ADX {:.1}] {}",
                        ind.adx.unwrap_or(25.0),
                        reason
                    ),
                    confidence: (confidence + 0.05).min(0.95),
                    stop_atr_mult,
                    target_atr_mult,
                    trailing_stop,
                };
            }

            let ema = eval_ema_regime(idx, candles, indicators, risk, None);
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_mult,
                target_atr_mult,
                trailing_stop,
            } = ema
            {
                return SignalAction::EnterLong {
                    reason: format!(
                        "[Trending Regime ADX {:.1}] {}",
                        ind.adx.unwrap_or(25.0),
                        reason
                    ),
                    confidence,
                    stop_atr_mult,
                    target_atr_mult,
                    trailing_stop,
                };
            }
            SignalAction::Hold
        }
        MarketRegime::Ranging => {
            let rev = eval_bb_rsi_reversion(idx, candles, indicators, params, risk, None);
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_mult,
                target_atr_mult,
                trailing_stop,
            } = rev
            {
                return SignalAction::EnterLong {
                    reason: format!(
                        "[Ranging Regime ADX {:.1}] {}",
                        ind.adx.unwrap_or(16.0),
                        reason
                    ),
                    confidence,
                    stop_atr_mult,
                    target_atr_mult,
                    trailing_stop,
                };
            }
            SignalAction::Hold
        }
        MarketRegime::TrendingBear | MarketRegime::HighVolatility => {
            // Capital preservation first; only buy deep 2.3-sigma washout capitulations
            if let (Some(rsi), Some(z), Some(bb_low)) = (ind.rsi, ind.z_score, ind.bb_lower) {
                if rsi <= 23.0 && z <= -2.25 && c.close > c.open {
                    return SignalAction::EnterLong {
                        reason: format!(
                            "[Defensive Capitulation Bounce] Extreme RSI {:.1} & Z {:.2}σ below BB {:.2}",
                            rsi, z, bb_low
                        ),
                        confidence: 0.72,
                        stop_atr_mult: 1.6,
                        target_atr_mult: Some(2.4),
                        trailing_stop: false,
                    };
                }
            }
            SignalAction::Hold
        }
    }
}
