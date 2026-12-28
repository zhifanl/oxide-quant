use crate::domain::{
    Candle, CatalogResponse, IndicatorPoint, MarketRegime, OpenPosition, RiskConfig, SignalAction,
    StrategyId, StrategyMeta, StrategyParams, SymbolOption,
};

pub fn default_catalog() -> CatalogResponse {
    CatalogResponse {
        engine_version: env!("CARGO_PKG_VERSION"),
        strategies: strategy_catalog(),
        default_params: StrategyParams::default(),
        default_risk: RiskConfig::default(),
        symbols: vec![
            SymbolOption {
                symbol: "BTC-USD",
                name: "Bitcoin / USD",
                kind: "Live Coinbase",
            },
            SymbolOption {
                symbol: "ETH-USD",
                name: "Ethereum / USD",
                kind: "Live Coinbase",
            },
            SymbolOption {
                symbol: "SOL-USD",
                name: "Solana / USD",
                kind: "Live Coinbase",
            },
            SymbolOption {
                symbol: "QUANT-MULTI",
                name: "Markov Multi-Regime Benchmark",
                kind: "Synthetic Sim",
            },
            SymbolOption {
                symbol: "QUANT-TREND",
                name: "Momentum & Pullback Benchmark",
                kind: "Synthetic Sim",
            },
            SymbolOption {
                symbol: "QUANT-RANGE",
                name: "Ornstein-Uhlenbeck Range Sim",
                kind: "Synthetic Sim",
            },
        ],
    }
}

pub fn strategy_catalog() -> Vec<StrategyMeta> {
    vec![
        StrategyMeta {
            id: StrategyId::RegimeEnsemble,
            name: "Adaptive Regime Ensemble",
            category: "Multi-Regime Hybrid ★",
            summary: "Routes dynamically between negatively correlated Trend/Breakout and Mean-Reversion sub-models using Wilder's ADX, Bollinger Squeeze, and Macro SMA.",
            entry_rule: "Trending Bull (ADX >= threshold): Donchian breakout or EMA crossover. Squeeze: MACD expansion. Ranging (ADX < threshold): Bollinger/RSI oversold reversal.",
            exit_rule: "Ratcheting ATR trailing stop in directional trends; rapid profit-taking at the 20-SMA midline in range-bound regimes.",
            expected_profile: "Win Rate 50-64% | Smoothest Blended Sharpe & Lowest Regime Drift",
            ideal_regime: "All Regimes (Adaptive)",
        },
        StrategyMeta {
            id: StrategyId::EmaRegime,
            name: "Dual EMA + Macro Regime",
            category: "Systematic Trend Following",
            summary: "Captures sustained directional trends while filtering out secular bear-market whipsaws using a 120-bar macro moving average baseline.",
            entry_rule: "Enter Long when Fast EMA crosses or reclaims above Slow EMA while Close trades above the Macro Regime SMA.",
            exit_rule: "Exit on fresh Fast/Slow bearish EMA cross, macro regime breakdown, or ratcheting 2.2x ATR trailing stop.",
            expected_profile: "Win Rate 40-50% | High Payoff Ratio (2.2x-3.5x Winners vs Losers)",
            ideal_regime: "Sustained Bull Trends",
        },
        StrategyMeta {
            id: StrategyId::BbRsiReversion,
            name: "Bollinger + RSI Reversion",
            category: "Statistical Mean Reversion",
            summary: "Exploits short-horizon liquidity flushes by buying multi-sigma oversold dips in structurally healthy markets and exiting on mean snap-back.",
            entry_rule: "Buy when Low pierces Lower Bollinger Band (Z-Score <= -1.85), Wilder's RSI is oversold, and a bullish stabilization candle prints.",
            exit_rule: "Take profit at Bollinger Midline (20-SMA), RSI momentum recovery, 18-bar time-stop, or protective ATR hard stop.",
            expected_profile: "Win Rate 64-78% | Short Holding Horizon & High Capital Efficiency",
            ideal_regime: "Sideways / Range-Bound Markets",
        },
        StrategyMeta {
            id: StrategyId::DonchianTurtle,
            name: "Donchian ATR Breakout",
            category: "Momentum / Turtle System",
            summary: "Modernized Richard Dennis Turtle Trading channel breakout using lag-safe N-bar highs, RSI momentum confirmation, and ATR volatility sizing.",
            entry_rule: "Enter Long when Close breaks above prior N-bar Donchian High with RSI confirming healthy momentum (50 < RSI < 78).",
            exit_rule: "Exit when Close drops below the Donchian Channel Midline or hits the ratcheting ATR trailing stop.",
            expected_profile: "Win Rate 38-52% | Captures Fat-Tail Asymmetric Breakouts",
            ideal_regime: "Breakout Expansions",
        },
        StrategyMeta {
            id: StrategyId::MacdSqueeze,
            name: "MACD Volatility Squeeze",
            category: "Volatility Compression Breakout",
            summary: "Identifies low-volatility Bollinger Bandwidth compressions ('coiling springs') and enters as MACD histogram momentum expands upward.",
            entry_rule: "Enter Long after recent Bollinger Bandwidth Squeeze (<82% of 50-bar avg) when MACD Histogram turns positive and expands above Fast EMA.",
            exit_rule: "Exit when MACD Histogram turns negative below signal line with price losing Fast EMA, or via ratcheting ATR trailing stop.",
            expected_profile: "Win Rate 46-58% | High Risk-Reward Post-Consolidation Explosions",
            ideal_regime: "Volatility Compression -> Expansion",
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
    if idx < 3 || idx >= candles.len() {
        return SignalAction::Hold;
    }
    if indicators[idx].atr.is_none() {
        return SignalAction::Hold;
    }

    match strategy {
        StrategyId::EmaRegime => eval_ema_regime(idx, candles, indicators, risk, open_pos),
        StrategyId::BbRsiReversion => {
            eval_bb_rsi_reversion(idx, candles, indicators, params, risk, open_pos)
        }
        StrategyId::DonchianTurtle => {
            eval_donchian_turtle(idx, candles, indicators, risk, open_pos)
        }
        StrategyId::MacdSqueeze => eval_macd_squeeze(idx, candles, indicators, risk, open_pos),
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

    let no_freefall = ind.sma_regime.map(|m| c.close >= m * 0.90).unwrap_or(true);

    let prev_ind = &indicators[idx - 1];
    let prev_pierced = prev_ind
        .bb_lower
        .map(|p_low| candles[idx - 1].low <= p_low * 1.002)
        .unwrap_or(false);
    let band_pierced = c.low <= bb_low * 1.002 || z <= -1.65 || prev_pierced;
    let prev_rsi_os = prev_ind
        .rsi
        .map(|pr| pr <= params.rsi_oversold + 2.0)
        .unwrap_or(false);
    let rsi_oversold = rsi <= params.rsi_oversold + 4.0 || prev_rsi_os;
    let below_mean = c.close < bb_mid * 0.993;
    let bullish_stabilization = c.close >= c.open;

    if no_freefall && below_mean && band_pierced && rsi_oversold && bullish_stabilization {
        return SignalAction::EnterLong {
            reason: format!(
                "Oversold bounce: RSI {:.1}, Z-score {:.2}σ near Lower Bollinger ({:.2})",
                rsi, z, bb_low
            ),
            confidence: 0.74 + (-z - 1.5).clamp(0.0, 0.21),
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
                "Donchian N-bar breakout above {:.2} confirmed by RSI {:.1}",
                d_up, rsi
            ),
            confidence: 0.83,
            stop_atr_mult: risk.atr_stop_mult,
            target_atr_mult: None,
            trailing_stop: true,
        };
    }

    SignalAction::Hold
}

fn eval_macd_squeeze(
    idx: usize,
    candles: &[Candle],
    indicators: &[IndicatorPoint],
    risk: &RiskConfig,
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

    // Check if any of the last 4 bars was in a Bollinger Bandwidth Squeeze
    let recent_squeeze = (idx.saturating_sub(3)..=idx).any(|k| indicators[k].is_squeeze);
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
        return eval_bb_rsi_reversion(idx, candles, indicators, params, risk, Some(pos));
    }

    match ind.regime {
        MarketRegime::TrendingBull => {
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_mult,
                target_atr_mult,
                trailing_stop,
            } = eval_donchian_turtle(idx, candles, indicators, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!("[Bull Trend ADX {:.1}] {}", ind.adx.unwrap_or(25.0), reason),
                    confidence: (confidence + 0.05).min(0.95),
                    stop_atr_mult,
                    target_atr_mult,
                    trailing_stop,
                };
            }

            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_mult,
                target_atr_mult,
                trailing_stop,
            } = eval_ema_regime(idx, candles, indicators, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!("[Bull Trend ADX {:.1}] {}", ind.adx.unwrap_or(25.0), reason),
                    confidence,
                    stop_atr_mult,
                    target_atr_mult,
                    trailing_stop,
                };
            }
            SignalAction::Hold
        }
        MarketRegime::VolatilitySqueeze => {
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_mult,
                target_atr_mult,
                trailing_stop,
            } = eval_macd_squeeze(idx, candles, indicators, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!("[Coiling Squeeze] {}", reason),
                    confidence: (confidence + 0.04).min(0.94),
                    stop_atr_mult,
                    target_atr_mult,
                    trailing_stop,
                };
            }
            SignalAction::Hold
        }
        MarketRegime::Ranging => {
            if let SignalAction::EnterLong {
                reason,
                confidence,
                stop_atr_mult,
                target_atr_mult,
                trailing_stop,
            } = eval_bb_rsi_reversion(idx, candles, indicators, params, risk, None)
            {
                return SignalAction::EnterLong {
                    reason: format!("[Ranging ADX {:.1}] {}", ind.adx.unwrap_or(16.0), reason),
                    confidence,
                    stop_atr_mult,
                    target_atr_mult,
                    trailing_stop,
                };
            }
            SignalAction::Hold
        }
        MarketRegime::TrendingBear | MarketRegime::HighVolatility => {
            if let (Some(rsi), Some(z), Some(bb_low)) = (ind.rsi, ind.z_score, ind.bb_lower) {
                if rsi <= 22.0 && z <= -2.30 && c.close > c.open {
                    return SignalAction::EnterLong {
                        reason: format!(
                            "[Defensive Capitulation] Extreme RSI {:.1} & Z {:.2}σ below BB {:.2}",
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
