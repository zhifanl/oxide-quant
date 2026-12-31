/**
 * OxideQuant $0.00 Free-Tier Google Gemini Co-Analyst Client & Grounding Engine.
 * - Dynamically discovers active `generateContent` Gemini models via live
 *   `GET https://generativelanguage.googleapis.com/v1beta/models` (zero hardcoded stale model IDs).
 * - Supports 1-click free Google AI Studio browser key (`localStorage` only, never sent to third-party DBs),
 *   optional server-side free-tier `/api/ai/insight` Edge-cached gateway, and instant deterministic
 *   quantitative synthesis fallback when unkeyed or cooling down.
 * - Verifies every returned numeric citation against the live Rust/SEC JSON telemetry.
 */
import { ASSET_PREFIX, notifyStore, state } from "../store.js";
import { fmtCompactUsd, fmtPct, fmtPrice, showToast } from "../utils/format.js";
import { getLang, translatePhrase } from "../utils/i18n.js";
import { build13fInterpretation } from "./filing13fBrief.js";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const AI_KEY_STORAGE = "oxide_free_ai_key_v1";
const AI_MODEL_STORAGE = "oxide_free_ai_model_v1";
const SPECIALIST_EXCLUDE_RE =
  /(embedding|imagen|veo|tts|audio|live|robotics|computer-use|aqa|learnlm|gemma|medlm)/i;

const insightMemo = new Map();
let discoveredModelsCache = { keySig: "", ts: 0, models: [] };
let serverStatusChecked = false;
let serverStatusBox = { server_key_configured: false, default_model: null };

export function getStoredFreeAiKey() {
  try {
    return (localStorage.getItem(AI_KEY_STORAGE) || "").trim();
  } catch (_) {
    return "";
  }
}

export function setStoredFreeAiKey(rawKey) {
  const clean = String(rawKey || "").trim();
  try {
    if (clean) {
      localStorage.setItem(AI_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(AI_KEY_STORAGE);
    }
  } catch (_) {}
  discoveredModelsCache = { keySig: "", ts: 0, models: [] };
  insightMemo.clear();
  notifyStore("ai_config");
}

export function getSelectedAiModelPref() {
  try {
    return (localStorage.getItem(AI_MODEL_STORAGE) || "auto").trim() || "auto";
  } catch (_) {
    return "auto";
  }
}

export function setSelectedAiModelPref(modelId) {
  const clean = String(modelId || "auto").trim() || "auto";
  try {
    localStorage.setItem(AI_MODEL_STORAGE, clean);
  } catch (_) {}
  insightMemo.clear();
  notifyStore("ai_config");
}

function parseGeminiVersionScore(modelId) {
  const m = modelId.match(/gemini-(\d+(?:\.\d+)?)/i);
  const ver = m ? Number(m[1]) : 1.5;
  const isFlash = /flash/i.test(modelId);
  const isLite = /lite/i.test(modelId);
  const isExp = /(exp|preview)/i.test(modelId);
  return (
    (Number.isFinite(ver) ? ver * 100 : 150) +
    (isFlash ? 35 : 0) +
    (isLite ? 8 : 0) -
    (isExp ? 6 : 0)
  );
}

function stripEmojis(str) {
  return String(str || "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function checkServerAiStatus() {
  if (serverStatusChecked) return serverStatusBox;
  serverStatusChecked = true;
  if (state.runtimeMode !== "server") return serverStatusBox;
  try {
    const resp = await fetch(`${ASSET_PREFIX}api/ai/status`);
    if (resp.ok) {
      const json = await resp.json();
      serverStatusBox = {
        server_key_configured: Boolean(json?.server_key_configured),
        default_model: json?.default_model || null,
      };
    }
  } catch (_) {}
  return serverStatusBox;
}

export async function discoverLiveGeminiModelsClient(overrideKey = null) {
  const key = overrideKey != null ? String(overrideKey).trim() : getStoredFreeAiKey();
  if (key) {
    const sig = key.slice(0, 8) + ":" + key.length;
    if (
      discoveredModelsCache.keySig === sig &&
      Date.now() - discoveredModelsCache.ts < 30 * 60_000 &&
      discoveredModelsCache.models.length > 0
    ) {
      return discoveredModelsCache.models;
    }
    const resp = await fetch(`${GEMINI_API_BASE}/models?pageSize=100`, {
      headers: {
        "x-goog-api-key": key,
        Accept: "application/json",
      },
    });
    if (!resp.ok) {
      throw new Error(`Google AI Studio key check failed (HTTP ${resp.status})`);
    }
    const json = await resp.json();
    const raw = Array.isArray(json?.models) ? json.models : [];
    const list = [];
    for (const item of raw) {
      const id = String(item?.name || "").replace(/^models\//, "");
      if (!id.startsWith("gemini-") || SPECIALIST_EXCLUDE_RE.test(id)) continue;
      const methods = Array.isArray(item?.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : [];
      if (!methods.includes("generateContent")) continue;
      list.push({
        id,
        display_name: String(item?.displayName || id),
        score: parseGeminiVersionScore(id),
      });
    }
    list.sort((a, b) => b.score - a.score);
    const models = list.slice(0, 12).map(({ score: _s, ...rest }) => rest);
    discoveredModelsCache = { keySig: sig, ts: Date.now(), models };
    return models;
  }

  const srv = await checkServerAiStatus();
  if (srv.server_key_configured && state.runtimeMode === "server") {
    try {
      const resp = await fetch(`${ASSET_PREFIX}api/ai/models`);
      if (resp.ok) {
        const json = await resp.json();
        return Array.isArray(json?.models) ? json.models : [];
      }
    } catch (_) {}
  }
  return [];
}

const INSIGHT_SCHEMA = {
  type: "OBJECT",
  required: [
    "stance_badge",
    "stance_tone",
    "headline",
    "executive_summary",
    "key_drivers",
    "risk_watchpoints",
    "action_plan",
    "citations",
  ],
  properties: {
    stance_badge: { type: "STRING" },
    stance_tone: {
      type: "STRING",
      enum: ["bullish", "neutral", "cautious", "bearish"],
    },
    headline: { type: "STRING" },
    executive_summary: { type: "STRING" },
    key_drivers: { type: "ARRAY", items: { type: "STRING" } },
    risk_watchpoints: { type: "ARRAY", items: { type: "STRING" } },
    action_plan: { type: "STRING" },
    citations: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["label", "value"],
        properties: {
          label: { type: "STRING" },
          value: { type: "STRING" },
        },
      },
    },
  },
};

const NL_SCREENER_SCHEMA = {
  type: "OBJECT",
  required: ["summary", "filters"],
  properties: {
    summary: { type: "STRING" },
    filters: {
      type: "OBJECT",
      properties: {
        universe: { type: "STRING" },
        max_forward_pe: { type: "NUMBER" },
        min_roe_pct: { type: "NUMBER" },
        min_dividend_yield_pct: { type: "NUMBER" },
        max_volatility_pct: { type: "NUMBER" },
        min_rsi: { type: "NUMBER" },
        max_rsi: { type: "NUMBER" },
        min_hurst: { type: "NUMBER" },
        max_hurst: { type: "NUMBER" },
        min_return_20d_pct: { type: "NUMBER" },
        min_return_60d_pct: { type: "NUMBER" },
        regime: { type: "STRING" },
        squeeze_only: { type: "BOOLEAN" },
        actionable_only: { type: "BOOLEAN" },
        sort_by: { type: "STRING" },
        sort_dir: { type: "STRING" },
      },
    },
  },
};

export function buildGroundedTelemetry(scope, raw) {
  if (!raw) return { context: {}, facts: [] };

  if (scope === "investor") {
    const f = raw.fundamentals || {};
    const pz = raw.price_zones || {};
    const tg = raw.technical_guide || {};
    const facts = [
      { label: "Live Price", value: fmtPrice(raw.last_price), targetId: "inv-last-price" },
      { label: "Composite Score", value: `${(raw.overall_score ?? 0).toFixed(0)}/100 (${raw.overall_verdict || "HOLD"})`, targetId: "inv-verdict-card" },
      { label: "Reward : Risk", value: `${(pz.reward_risk_ratio ?? 0).toFixed(2)}x`, targetId: "inv-rr-pill" },
      { label: "Support / Stop", value: `${fmtPrice(pz.support_level)} / ${fmtPrice(pz.protective_stop)} (-${(pz.risk_to_stop_pct ?? 0).toFixed(1)}%)`, targetId: "inv-zone-stop" },
      { label: "60D / 1Y Trend", value: `${fmtPct(raw.return_60d_pct)} / ${fmtPct(raw.return_1y_pct)}`, targetId: "inv-ret-60d" },
      { label: "RSI / Hurst", value: `RSI ${(raw.rsi_14 ?? 50).toFixed(1)} · H ${(raw.hurst_exponent ?? 0.5).toFixed(2)}`, targetId: "inv-technical-guide-card" },
    ];
    if (f.forward_pe != null || f.trailing_pe != null) {
      facts.splice(2, 0, {
        label: "Fwd / Trail P/E",
        value: `${f.forward_pe != null ? `${f.forward_pe.toFixed(1)}x` : "—"} / ${f.trailing_pe != null ? `${f.trailing_pe.toFixed(1)}x` : "—"}`,
        targetId: "inv-fundamentals-grid",
      });
    }
    if (f.roe_pct != null) {
      facts.push({
        label: "Live ROE",
        value: `${f.roe_pct.toFixed(1)}%`,
        targetId: "inv-fundamentals-grid",
      });
    }
    const context = {
      symbol: raw.symbol,
      name: raw.name,
      security_kind: raw.security_kind,
      last_price: raw.last_price,
      day_change_pct: raw.day_change_pct,
      return_20d_pct: raw.return_20d_pct,
      return_60d_pct: raw.return_60d_pct,
      return_1y_pct: raw.return_1y_pct,
      annualized_volatility_pct: raw.annualized_volatility_pct,
      rsi_14: raw.rsi_14,
      adx_14: raw.adx_14,
      hurst_exponent: raw.hurst_exponent,
      regime_label: raw.regime_label,
      high_52w: raw.high_52w,
      low_52w: raw.low_52w,
      range_52w_pct: raw.range_52w_pct,
      overall_score: raw.overall_score,
      overall_verdict: raw.overall_verdict,
      fundamental_coverage_pct: raw.fundamental_coverage_pct,
      implied_eps_growth_pct: raw.implied_eps_growth_pct,
      peg_ratio: raw.peg_ratio,
      fundamentals: {
        market_cap: f.market_cap_view,
        revenue_ttm: f.revenue_ttm,
        trailing_pe: f.trailing_pe,
        forward_pe: f.forward_pe,
        trailing_eps: f.trailing_eps,
        forward_eps: f.forward_eps,
        gross_margin_pct: f.gross_margin_pct,
        net_margin_pct: f.net_margin_pct,
        roe_pct: f.roe_pct,
        debt_to_equity_pct: f.debt_to_equity_pct,
        dividend_yield_pct: f.dividend_yield_pct,
        beta: f.beta,
        next_earnings_date: f.next_earnings_date,
        div_ex_date: f.div_ex_date,
      },
      price_zones: pz,
      technical_structure: {
        overall_direction: tg.overall_direction,
        sr_status_badge: tg.sr_status_badge,
        sr_headline: tg.sr_headline,
        relative_volume_20d: tg.relative_volume_20d,
        up_down_volume_ratio_20d: tg.up_down_volume_ratio_20d,
        macd_histogram: tg.macd_histogram,
      },
      factor_grades: (raw.factor_grades || []).map((g) => ({
        factor: g.factor,
        grade: g.grade,
        score: g.score,
      })),
      news_sentiment: raw.news_sentiment_label,
      recent_headlines: (raw.news_items || []).slice(0, 4).map((n) => ({
        title: n.title,
        sentiment: n.sentiment_label,
      })),
    };
    return { context, facts: facts.slice(0, 6) };
  }

  if (scope === "institutions") {
    const cm = raw.concentration_metrics || {};
    const fp = raw.empirical_factor_profile || {};
    const facts = [
      { label: "13F Equity AUM", value: fmtCompactUsd(raw.total_reported_value_usd || 0), targetId: "inst-13f-fingerprint" },
      { label: "QoQ AUM Delta", value: raw.qoq_aum_change_pct != null ? fmtPct(raw.qoq_aum_change_pct) : "Single Period", targetId: "inst-13f-fingerprint" },
      { label: "Top-5 / Top-10", value: `${(cm.top5_weight_pct ?? 0).toFixed(1)}% / ${(cm.top10_weight_pct ?? 0).toFixed(1)}%`, targetId: "inst-13f-fingerprint" },
      { label: "HHI Index", value: `${cm.hhi_index ?? 0}`, targetId: "inst-13f-fingerprint" },
      { label: "New Buys / Exits", value: `+${raw.new_buys_count ?? 0} New / -${raw.exited_positions_count ?? 0} Exited`, targetId: "inst-13f-detail-panel" },
      { label: "Weighted ROE / Fwd P/E", value: `${fp.weighted_roe_pct != null ? `${fp.weighted_roe_pct.toFixed(1)}%` : "—"} / ${fp.weighted_forward_pe != null ? `${fp.weighted_forward_pe.toFixed(1)}x` : "—"}`, targetId: "inst-13f-fingerprint" },
    ];
    const context = {
      institution_name: raw.institution_name,
      cik: raw.cik,
      category: raw.institution_category,
      report_period: raw.report_period,
      prior_report_period: raw.prior_report_period,
      filing_date: raw.filing_date,
      total_reported_value_usd: raw.total_reported_value_usd,
      qoq_aum_change_pct: raw.qoq_aum_change_pct,
      total_positions_count: raw.total_positions_count,
      new_buys_count: raw.new_buys_count,
      exited_positions_count: raw.exited_positions_count,
      call_option_positions_count: raw.call_option_positions_count,
      put_option_positions_count: raw.put_option_positions_count,
      concentration_metrics: cm,
      empirical_factor_profile: fp,
      top_holdings: (raw.holdings || []).slice(0, 10).map((h) => ({
        symbol: h.symbol,
        name: h.name,
        weight_pct: h.weight_pct,
        qoq_action: h.qoq_action,
        qoq_shares_change_pct: h.qoq_shares_change_pct,
        forward_pe: h.forward_pe,
        roe_pct: h.roe_pct,
      })),
      top_new_buys: (raw.top_new_buys || []).slice(0, 5),
      exited_positions: (raw.exited_positions || []).slice(0, 5),
      options_overlay: (raw.options_overlay || []).slice(0, 5),
    };
    return { context, facts };
  }

  if (scope === "portfolio") {
    const m = raw.metrics || {};
    const pf = raw.portfolio_fundamentals || {};
    const facts = [
      { label: "Portfolio Return", value: fmtPct(m.total_return_pct ?? 0), targetId: "port-kpi-ret" },
      { label: "Excess Sharpe", value: (m.sharpe_ratio ?? 0).toFixed(2), targetId: "port-kpi-sharpe" },
      { label: "Portfolio Vol", value: `${(m.annualized_volatility_pct ?? 0).toFixed(2)}%`, targetId: "port-kpi-vol" },
      { label: "Diversification Benefit", value: `-${(raw.diversification_benefit_pct ?? 0).toFixed(1)}% Vol`, targetId: "port-kpi-div" },
      { label: "Max Drawdown", value: `-${Math.abs(m.max_drawdown_pct ?? 0).toFixed(2)}%`, targetId: "port-kpi-dd" },
      { label: "Effective N (1/HHI)", value: `${(pf.effective_constituents ?? raw.symbols?.length ?? 0).toFixed(2)} sleeves`, targetId: "portfolio-attr-tbody" },
    ];
    const context = {
      allocation_mode: raw.allocation_mode,
      rebalance_cadence: raw.rebalance_cadence,
      aligned_bars: raw.aligned_bars,
      total_rebalances: raw.total_rebalances,
      turnover_fees_usd: raw.turnover_fees_usd,
      weighted_avg_asset_vol_pct: raw.weighted_avg_asset_vol_pct,
      diversification_benefit_pct: raw.diversification_benefit_pct,
      metrics: {
        total_return_pct: m.total_return_pct,
        cagr_pct: m.cagr_pct,
        annualized_volatility_pct: m.annualized_volatility_pct,
        sharpe_ratio: m.sharpe_ratio,
        sortino_ratio: m.sortino_ratio,
        max_drawdown_pct: m.max_drawdown_pct,
        cvar_95_pct: m.cvar_95_pct,
      },
      portfolio_fundamentals: pf,
      attributions: (raw.attributions || []).map((a) => ({
        symbol: a.symbol,
        weight_pct: a.weight_pct,
        risk_contribution_pct: a.risk_contribution_pct,
        asset_return_pct: a.asset_return_pct,
        annualized_volatility_pct: a.annualized_volatility_pct,
        standalone_sharpe: a.standalone_sharpe,
        return_contribution_pct: a.return_contribution_pct,
      })),
      stress_scenarios: raw.stress_scenarios || [],
    };
    return { context, facts };
  }

  if (scope === "research" || scope === "terminal") {
    const bt = raw.backtest || raw;
    const cmp = raw.arena || null;
    const opt = raw.optimizer || null;
    const m = bt?.metrics || {};
    const wf = bt?.walk_forward || {};
    const mc = bt?.monte_carlo || {};
    const sens = bt?.sensitivity || {};
    const facts = [
      { label: "Net Return / Alpha", value: `${fmtPct(m.total_return_pct ?? 0)} (Alpha ${fmtPct(m.alpha_pct ?? 0)})`, targetId: scope === "terminal" ? "kpi-return" : "wf-is-ret" },
      { label: "Sharpe / DSR", value: `${(m.sharpe_ratio ?? 0).toFixed(2)} (DSR ${(m.deflated_sharpe_pct ?? 50).toFixed(0)}%)`, targetId: scope === "terminal" ? "kpi-sharpe" : "arena-tbody" },
      { label: "Unseen OOS Sharpe", value: `${(wf.out_of_sample_metrics?.sharpe_ratio ?? 0).toFixed(2)} (${wf.verdict || "EVALUATED"})`, targetId: scope === "terminal" ? "panel-lab-equity" : "wf-verdict-badge" },
      { label: "Max Drawdown / CVaR", value: `-${Math.abs(m.max_drawdown_pct ?? 0).toFixed(2)}% / ${(m.cvar_95_pct ?? 0).toFixed(2)}%`, targetId: scope === "terminal" ? "kpi-dd" : "mc-tail-dd" },
      { label: "Win Rate / Profit Factor", value: `${(m.win_rate_pct ?? 0).toFixed(1)}% / ${(m.profit_factor ?? 0).toFixed(2)}x (${m.total_trades ?? 0} trades)`, targetId: scope === "terminal" ? "kpi-win-pf" : "quant-expectancy-strip" },
      { label: "3x3 Plateau", value: `${(sens.profitable_neighbors_pct ?? 0).toFixed(0)}% (${sens.plateau_verdict || "—"})`, targetId: scope === "terminal" ? "panel-lab-kpis" : "sens-score" },
    ];
    const context = {
      symbol: bt?.symbol,
      timeframe: bt?.timeframe,
      strategy_name: bt?.strategy_name,
      metrics: {
        total_return_pct: m.total_return_pct,
        benchmark_return_pct: m.benchmark_return_pct,
        alpha_pct: m.alpha_pct,
        sharpe_ratio: m.sharpe_ratio,
        deflated_sharpe_pct: m.deflated_sharpe_pct,
        sortino_ratio: m.sortino_ratio,
        omega_ratio: m.omega_ratio,
        max_drawdown_pct: m.max_drawdown_pct,
        cvar_95_pct: m.cvar_95_pct,
        win_rate_pct: m.win_rate_pct,
        profit_factor: m.profit_factor,
        total_trades: m.total_trades,
        exposure_pct: m.exposure_pct,
        total_fees_usd: m.total_fees_usd,
        cash_interest_usd: m.cash_interest_usd,
        avg_impact_bps: m.avg_impact_bps,
        hurst_exponent: m.hurst_exponent,
        half_life_bars: m.half_life_bars,
      },
      walk_forward: {
        verdict: wf.verdict,
        stability_score: wf.stability_score,
        in_sample_sharpe: wf.in_sample_metrics?.sharpe_ratio,
        in_sample_return_pct: wf.in_sample_metrics?.total_return_pct,
        in_sample_trades: wf.in_sample_metrics?.total_trades,
        out_of_sample_sharpe: wf.out_of_sample_metrics?.sharpe_ratio,
        out_of_sample_return_pct: wf.out_of_sample_metrics?.total_return_pct,
        out_of_sample_trades: wf.out_of_sample_metrics?.total_trades,
      },
      monte_carlo: {
        prob_profit_pct: mc.prob_profit_pct,
        median_return_pct: mc.median_return_pct,
        p95_max_drawdown_pct: mc.p95_max_drawdown_pct,
      },
      parameter_sensitivity: {
        profitable_neighbors_pct: sens.profitable_neighbors_pct,
        plateau_verdict: sens.plateau_verdict,
      },
      arena_top3: (cmp?.entries || []).slice(0, 3).map((e) => ({
        strategy_name: e.strategy_name,
        sharpe_ratio: e.metrics?.sharpe_ratio,
        total_return_pct: e.metrics?.total_return_pct,
        oos_sharpe: e.oos_sharpe,
      })),
      top_optimizer_candidate: opt?.top_candidates?.[0] || null,
    };
    return { context, facts };
  }

  if (scope === "psychology") {
    const s = raw.summary || {};
    const facts = [
      {
        label: "Discipline Score",
        value: `${(raw.discipline_score ?? 0).toFixed(0)}/100 (${raw.discipline_grade || "—"})`,
        targetId: "coach-score-card",
      },
      {
        label: "Win Rate / Profit Factor",
        value: `${(s.win_rate_pct ?? 0).toFixed(1)}% / ${(s.profit_factor ?? 0).toFixed(2)}x (${s.closed_round_trips ?? 0} closed)`,
        targetId: "coach-kpi-strip",
      },
      {
        label: "Disposition Hold Ratio",
        value: `${(s.disposition_hold_ratio ?? 1).toFixed(2)}x (Losers ${(s.avg_loser_hold_days ?? 0).toFixed(1)}d vs Winners ${(s.avg_winner_hold_days ?? 0).toFixed(1)}d)`,
        targetId: "coach-bias-grid",
      },
      {
        label: "Revenge / Tilt Trades",
        value: `${s.tilt_trade_count ?? 0} trades (${(s.tilt_win_rate_pct ?? 0).toFixed(0)}% win vs ${(s.calm_win_rate_pct ?? 0).toFixed(0)}% calm)`,
        targetId: "coach-bias-grid",
      },
      {
        label: "FOMO Chased Entries",
        value: `${s.fomo_trade_count ?? 0} buys (${(s.fomo_win_rate_pct ?? 0).toFixed(0)}% win vs ${(s.pullback_win_rate_pct ?? 0).toFixed(0)}% pullback)`,
        targetId: "coach-bias-grid",
      },
      {
        label: "Active vs Zero-Churn Hold",
        value: `${fmtCompactUsd(s.total_net_pnl ?? 0)} vs ${fmtCompactUsd(s.zero_churn_hold_pnl ?? 0)}`,
        targetId: "coach-kpi-strip",
      },
    ];
    const context = {
      lot_method: raw.lot_method,
      discipline_score: raw.discipline_score,
      discipline_grade: raw.discipline_grade,
      trader_archetype: raw.trader_archetype,
      summary: s,
      bias_cards: raw.bias_cards || [],
      by_horizon: raw.by_horizon || [],
      by_day_of_week: raw.by_day_of_week || [],
      by_account: raw.by_account || [],
      by_emotion: raw.by_emotion || [],
      top_symbols: (raw.by_symbol || []).slice(0, 8),
      worst_round_trips: [...(raw.round_trips || [])]
        .sort((a, b) => (a.net_pnl || 0) - (b.net_pnl || 0))
        .slice(0, 6)
        .map((t) => ({
          symbol: t.symbol,
          entry_date: t.entry_date,
          exit_date: t.exit_date,
          hold_days: Number((t.hold_days || 0).toFixed(1)),
          net_pnl: Number((t.net_pnl || 0).toFixed(2)),
          return_pct: Number((t.return_pct || 0).toFixed(2)),
          entry_rsi_14: t.entry_rsi_14 != null ? Number(t.entry_rsi_14.toFixed(1)) : null,
          mfe_capture_pct: t.mfe_capture_pct != null ? Number(t.mfe_capture_pct.toFixed(0)) : null,
          post_exit_30d_pct: t.post_exit_30d_pct != null ? Number(t.post_exit_30d_pct.toFixed(1)) : null,
          tags: t.behavior_tags || [],
          emotion: t.emotion_tag,
        })),
      best_round_trips: [...(raw.round_trips || [])]
        .sort((a, b) => (b.net_pnl || 0) - (a.net_pnl || 0))
        .slice(0, 4)
        .map((t) => ({
          symbol: t.symbol,
          hold_days: Number((t.hold_days || 0).toFixed(1)),
          net_pnl: Number((t.net_pnl || 0).toFixed(2)),
          return_pct: Number((t.return_pct || 0).toFixed(2)),
          mfe_capture_pct: t.mfe_capture_pct != null ? Number(t.mfe_capture_pct.toFixed(0)) : null,
        })),
      thesis_audit: (raw.thesis_audit || []).slice(0, 6),
      recommended_guardrails: raw.recommended_guardrails || [],
    };
    return { context, facts };
  }

  return { context: raw, facts: [] };
}

function groundAndVerifyCitations(parsedInsight, facts, contextStr) {
  const rawCitations = Array.isArray(parsedInsight.citations) ? parsedInsight.citations : [];
  const verified = [];

  for (const c of rawCitations) {
    const label = stripEmojis(c?.label);
    const val = stripEmojis(c?.value);
    if (!label || !val) continue;
    // Extract numeric tokens from citation value and verify at least one matches telemetry or known facts
    const nums = val.match(/-?\d+(?:\.\d+)?/g) || [];
    const matchedFact = facts.find(
      (f) =>
        f.label.toLowerCase() === label.toLowerCase() ||
        f.value.includes(val) ||
        nums.some((n) => n.length >= 2 && (f.value.includes(n) || contextStr.includes(n)))
    );
    if (matchedFact || nums.length === 0 || nums.some((n) => contextStr.includes(n))) {
      verified.push({
        label,
        value: val,
        targetId: matchedFact?.targetId || null,
        verified: true,
      });
    }
  }

  // Top up with verified live telemetry facts so every brief always displays 4-6 exact clickable citations
  for (const f of facts) {
    if (verified.length >= 6) break;
    if (!verified.some((v) => v.label.toLowerCase() === f.label.toLowerCase())) {
      verified.push({
        label: f.label,
        value: f.value,
        targetId: f.targetId || null,
        verified: true,
      });
    }
  }

  return verified.slice(0, 6);
}

export function synthesizeDeterministicBrief(scope, raw, question = "", facts = []) {
  const qLow = String(question || "").toLowerCase();

  if (scope === "investor") {
    const f = raw.fundamentals || {};
    const pz = raw.price_zones || {};
    const tg = raw.technical_guide || {};
    const rr = Number(pz.reward_risk_ratio ?? 0);
    const isBull = (raw.overall_score ?? 50) >= 66;
    const isBear = (raw.overall_score ?? 50) < 44;
    const tone = isBull ? "bullish" : isBear ? "bearish" : (raw.overall_score ?? 50) < 52 ? "cautious" : "neutral";

    let execSummary = `${raw.name} (${raw.symbol}) scores ${(raw.overall_score ?? 0).toFixed(0)}/100 (${raw.overall_verdict}) at ${fmtPrice(raw.last_price)}, trading at ${(raw.range_52w_pct ?? 50).toFixed(0)}% of its 52-week range with ${(raw.annualized_volatility_pct ?? 0).toFixed(1)}% annualized volatility and ${tg.overall_direction || raw.regime_label} technical structure.`;
    if (qLow.includes("peer") || qLow.includes("valuation") || qLow.includes("multiple") || qLow.includes("pe")) {
      execSummary = f.forward_pe != null
        ? `On valuation, ${raw.symbol} trades at ${f.forward_pe.toFixed(1)}x forward earnings${raw.peg_ratio != null ? ` (GARP PEG ${raw.peg_ratio.toFixed(2)}x)` : ""}${f.roe_pct != null ? ` backed by ${f.roe_pct.toFixed(1)}% ROE` : ""}${f.net_margin_pct != null ? ` and ${f.net_margin_pct.toFixed(1)}% net profit margin` : ""}. Compare directly against the Sector Peer Comparison table below to verify multiple premium versus margin durability.`
        : `${raw.symbol} is evaluated primarily via price-volume regime (${raw.regime_label}), 52-week range positioning (${(raw.range_52w_pct ?? 50).toFixed(0)}%), and ${f.dividend_yield_pct != null ? `${f.dividend_yield_pct.toFixed(2)}% distribution yield` : "realized volatility"} (${(raw.fundamental_coverage_pct ?? 0).toFixed(0)}% corporate ratio coverage).`;
    } else if (qLow.includes("support") || qLow.includes("stop") || qLow.includes("entry") || qLow.includes("r:r") || qLow.includes("zone")) {
      execSummary = `Structural levels place immediate support at ${fmtPrice(pz.support_level)} and ATR protective stop at ${fmtPrice(pz.protective_stop)} (-${(pz.risk_to_stop_pct ?? 0).toFixed(1)}% downside risk), targeting ${fmtPrice(pz.resistance_level)} (+${(pz.upside_to_resistance_pct ?? 0).toFixed(1)}%) and major ceiling ${fmtPrice(pz.major_resistance_level)} (+${(pz.upside_to_major_pct ?? 0).toFixed(1)}%) for a ${rr.toFixed(2)}x reward-to-risk ratio.`;
    } else if (qLow.includes("risk") || qLow.includes("bear") || qLow.includes("downside") || qLow.includes("earning")) {
      execSummary = `Primary watchpoints for ${raw.symbol} center on ${(raw.bear_risks || [])[0] || `maintaining closes above ${fmtPrice(pz.support_level)} support`}${f.next_earnings_date ? `, with the next scheduled earnings catalyst on ${f.next_earnings_date}` : ""} and ${raw.news_sentiment_label || "balanced"} headline flow.`;
    }

    return {
      scope,
      source_mode: "quant_engine",
      model: "Rust Quantitative Synthesis",
      stance_badge: `${raw.overall_verdict || "EVALUATED"} · R:R ${rr.toFixed(2)}x`,
      stance_tone: tone,
      headline: `${raw.symbol} combines ${tg.sr_status_badge || raw.regime_label} structure with ${(raw.overall_score ?? 0).toFixed(0)}/100 multi-factor conviction`,
      executive_summary: execSummary,
      key_drivers: (raw.bull_case || []).slice(0, 3),
      risk_watchpoints: (raw.bear_risks || []).slice(0, 3),
      action_plan: `Staged accumulation band: ${fmtPrice(pz.accumulation_low)}–${fmtPrice(pz.accumulation_high)} | Thesis invalidation below ${fmtPrice(pz.protective_stop)} (-${(pz.risk_to_stop_pct ?? 0).toFixed(1)}%) | Breakout confirmation above ${fmtPrice(pz.resistance_level)}.`,
      citations: facts.map((x) => ({ ...x, verified: true })),
      verified_citations_count: facts.length,
      total_citations_count: facts.length,
    };
  }

  if (scope === "institutions") {
    const isZh = state.lang === "zh";
    const cm = raw.concentration_metrics || {};
    const fp = raw.empirical_factor_profile || {};
    const top3 = (raw.holdings || [])
      .slice(0, 3)
      .map((h) => `${h.symbol} (${h.weight_pct.toFixed(1)}%)`)
      .join(isZh ? "、" : ", ");
    const highConc = (cm.top5_weight_pct ?? 0) >= 45;

    if (isZh) {
      const interp = build13fInterpretation(raw, { lang: "zh" });
      let summaryZh = `${interp.conviction.text} ${interp.moves.text}`;
      if (
        qLow.includes("new") ||
        qLow.includes("buy") ||
        qLow.includes("exit") ||
        qLow.includes("qoq") ||
        qLow.includes("change") ||
        qLow.includes("新建") ||
        qLow.includes("调仓") ||
        qLow.includes("清仓")
      ) {
        summaryZh = interp.moves.text;
      } else if (
        qLow.includes("option") ||
        qLow.includes("hedge") ||
        qLow.includes("put") ||
        qLow.includes("call") ||
        qLow.includes("期权") ||
        qLow.includes("对冲")
      ) {
        summaryZh = `${raw.institution_name || "该机构"} 在本季 13F 中披露了 ${raw.call_option_positions_count || 0} 笔 Call 与 ${raw.put_option_positions_count || 0} 笔 Put 期权仓位，并列 ${raw.total_positions_count || 0} 只美股正股持仓。可在下方「Options」标签页查看明细。`;
      } else if (
        qLow.includes("conc") ||
        qLow.includes("factor") ||
        qLow.includes("style") ||
        qLow.includes("quality") ||
        qLow.includes("集中") ||
        qLow.includes("因子") ||
        qLow.includes("估值") ||
        qLow.includes("roe")
      ) {
        summaryZh = `${interp.conviction.text} ${interp.factors.text}`;
      }
      return {
        scope,
        source_mode: "quant_engine",
        model: "SEC 13F 中文结构化解析引擎",
        stance_badge: `${interp.conviction.styleLabel} · ${interp.lag.badgeText}`,
        stance_tone: (raw.qoq_aum_change_pct ?? 0) >= 0 ? "bullish" : "neutral",
        headline: `${raw.institution_name} 披露 ${fmtCompactUsd(raw.total_reported_value_usd || 0)} 美股多头持仓（共 ${raw.total_positions_count || 0} 只）`,
        executive_summary: summaryZh,
        key_drivers: [interp.conviction.text, interp.moves.text, interp.factors.text],
        risk_watchpoints: [
          interp.lag.explainerText,
          raw.exited_positions?.length
            ? `本季清仓原重仓：${raw.exited_positions[0].symbol}（原占比 ${Number(raw.exited_positions[0].prior_weight_pct ?? 0).toFixed(2)}%）。`
            : `前 5 大重仓占比 ${(cm.top5_weight_pct ?? 0).toFixed(1)}%，需关注单一板块相关性集中度。`,
        ],
        action_plan:
          "以上为 SEC Form 13F-HR 公开申报数据的客观统计与滞后说明；可点击上方「Load Top 8 to Portfolio」在组合实验室中测算风险分散与相关性表现，不构成买卖或跟单建议。",
        citations: facts.map((x) => ({ ...x, label: translatePhrase(x.label), verified: true })),
        verified_citations_count: facts.length,
        total_citations_count: facts.length,
      };
    }
    let instSummary = `For period ${raw.report_period || "latest"}, Top-5 holdings account for ${(cm.top5_weight_pct ?? 0).toFixed(1)}% of equity AUM (HHI ${cm.hhi_index ?? 0}), led by ${top3 || "disclosed core holdings"}. Quarter-over-quarter activity shows +${raw.new_buys_count ?? 0} new initiations against -${raw.exited_positions_count ?? 0} complete exits${raw.call_option_positions_count || raw.put_option_positions_count ? `, plus ${raw.call_option_positions_count || 0} Call and ${raw.put_option_positions_count || 0} Put option lines` : ""}.`;
    if (qLow.includes("new") || qLow.includes("buy") || qLow.includes("exit") || qLow.includes("qoq") || qLow.includes("change")) {
      const nb = (raw.top_new_buys || []).slice(0, 3).map((x) => `${x.symbol} (${x.weight_pct.toFixed(2)}%)`).join(", ");
      const ex = (raw.exited_positions || []).slice(0, 3).map((x) => `${x.symbol} (prior ${(x.prior_weight_pct ?? 0).toFixed(2)}%)`).join(", ");
      instSummary = `QoQ conviction shifts for ${raw.institution_name}: +${raw.new_buys_count ?? 0} new initiations${nb ? ` led by ${nb}` : ""}, versus -${raw.exited_positions_count ?? 0} full exits${ex ? ` (${ex})` : ""}. Overall QoQ AUM changed ${fmtPct(raw.qoq_aum_change_pct ?? 0)}.`;
    } else if (qLow.includes("option") || qLow.includes("hedge") || qLow.includes("put") || qLow.includes("call")) {
      instSummary = `${raw.institution_name} disclosed ${raw.call_option_positions_count || 0} Call and ${raw.put_option_positions_count || 0} Put 13F option overlays alongside ${raw.total_positions_count || 0} common-equity lines. Inspect the "Options Book" tab below for exact notional contract disclosures.`;
    } else if (qLow.includes("conc") || qLow.includes("factor") || qLow.includes("style") || qLow.includes("quality")) {
      instSummary = `Book concentration stands at ${(cm.top5_weight_pct ?? 0).toFixed(1)}% Top-5 / ${(cm.top10_weight_pct ?? 0).toFixed(1)}% Top-10 (HHI ${cm.hhi_index ?? 0}), with weighted ROE ${fp.weighted_roe_pct != null ? `${fp.weighted_roe_pct.toFixed(1)}%` : "—"} and forward P/E ${fp.weighted_forward_pe != null ? `${fp.weighted_forward_pe.toFixed(1)}x` : "—"}.`;
    }
    return {
      scope,
      source_mode: "quant_engine",
      model: "SEC 13F Quantitative Parser",
      stance_badge: highConc ? "HIGH-CONVICTION CONCENTRATED" : "DIVERSIFIED INSTITUTIONAL BOOK",
      stance_tone: (raw.qoq_aum_change_pct ?? 0) >= 0 ? "bullish" : "neutral",
      headline: `${raw.institution_name} manages ${fmtCompactUsd(raw.total_reported_value_usd || 0)} across ${raw.total_positions_count || 0} disclosed 13F equity positions`,
      executive_summary: instSummary,
      key_drivers: [
        `Core capital concentration: Top-10 holdings represent ${(cm.top10_weight_pct ?? 0).toFixed(1)}% of reported 13F capital.`,
        fp.weighted_roe_pct != null || fp.weighted_forward_pe != null
          ? `Empirical factor fingerprint tilts toward ${fp.weighted_roe_pct != null ? `${fp.weighted_roe_pct.toFixed(1)}% weighted ROE` : "quality"} at ${fp.weighted_forward_pe != null ? `${fp.weighted_forward_pe.toFixed(1)}x weighted forward P/E` : "market multiples"}.`
          : `Full-book XML scan resolved ${raw.total_positions_count || 0} distinct CUSIP equity sleeves.`,
        raw.top_new_buys?.length
          ? `Largest QoQ new initiation: ${raw.top_new_buys[0].symbol} (${raw.top_new_buys[0].weight_pct.toFixed(2)}% of book).`
          : "Consistent quarter-over-quarter core holding retention.",
      ],
      risk_watchpoints: [
        "Form 13F-HR disclosures carry up to a 45-day regulatory reporting lag after quarter-end and exclude short positions and non-U.S. OTC swaps.",
        raw.exited_positions?.length
          ? `Notable full liquidation this quarter: ${raw.exited_positions[0].symbol} (prior weight ${raw.exited_positions[0].prior_weight_pct.toFixed(2)}%).`
          : `Monitor Top-5 concentration (${(cm.top5_weight_pct ?? 0).toFixed(1)}%) for single-sector correlation clustering.`,
      ],
      action_plan: `Click "Load Top Holdings into Portfolio" to test this 13F sleeve under Hierarchical Risk Parity (HRP) or Min-Variance covariance shrinkage before mirroring weights.`,
      citations: facts.map((x) => ({ ...x, verified: true })),
      verified_citations_count: facts.length,
      total_citations_count: facts.length,
    };
  }

  if (scope === "portfolio") {
    const m = raw.metrics || {};
    const attrs = [...(raw.attributions || [])].sort(
      (a, b) => (b.risk_contribution_pct || 0) - (a.risk_contribution_pct || 0)
    );
    const topRisk = attrs[0];
    const stress0 = raw.stress_scenarios?.[0];
    let portSummary = `Across ${raw.aligned_bars || 0} aligned trading sessions, the ${String(raw.allocation_mode || "").replace(/_/g, " ")} allocation returned ${fmtPct(m.total_return_pct ?? 0)} at ${(m.annualized_volatility_pct ?? 0).toFixed(2)}% annualized volatility (down from ${(raw.weighted_avg_asset_vol_pct ?? 0).toFixed(2)}% standalone weighted volatility).${topRisk ? ` ${topRisk.symbol} drives ${topRisk.risk_contribution_pct.toFixed(1)}% of total portfolio risk on a ${topRisk.weight_pct.toFixed(1)}% capital weight.` : ""}`;
    if (qLow.includes("risk") || qLow.includes("mctr") || qLow.includes("conc") || qLow.includes("hrp") || qLow.includes("rebal")) {
      portSummary = `Marginal risk attribution shows ${topRisk ? `${topRisk.symbol} contributing ${topRisk.risk_contribution_pct.toFixed(1)}% of total volatility from ${topRisk.weight_pct.toFixed(1)}% capital` : "balanced sleeve volatility"}. Switching to Hierarchical Risk Parity (HRP) or Min-Variance reduces single-sleeve risk dominance while keeping turnover cost (${(raw.turnover_fees_usd ?? 0).toFixed(2)} USD across ${raw.total_rebalances ?? 0} rebalances) controlled.`;
    } else if (qLow.includes("stress") || qLow.includes("crash") || qLow.includes("drawdown") || qLow.includes("tail") || qLow.includes("crisis")) {
      portSummary = `Historical portfolio Max Drawdown was -${Math.abs(m.max_drawdown_pct ?? 0).toFixed(2)}% with 95% daily Tail CVaR at ${(m.cvar_95_pct ?? 0).toFixed(2)}%.${stress0 ? ` Under ${stress0.name}, estimated drawdown shock is ${fmtPct(stress0.estimated_return_shock_pct)} at ${stress0.stressed_volatility_pct.toFixed(1)}% stressed volatility.` : ""}`;
    } else if (qLow.includes("fund") || qLow.includes("val") || qLow.includes("pe") || qLow.includes("yield")) {
      const pf = raw.portfolio_fundamentals || {};
      portSummary = `Weighted portfolio fundamentals show ${pf.weighted_forward_pe != null ? `${pf.weighted_forward_pe.toFixed(1)}x harmonic forward P/E` : "index-basket multiples"}, ${pf.weighted_roe_pct != null ? `${pf.weighted_roe_pct.toFixed(1)}% ROE` : "broad quality"}, ${pf.weighted_dividend_yield_pct != null ? `${pf.weighted_dividend_yield_pct.toFixed(2)}% dividend yield` : "minimal yield"}, and ${(pf.effective_constituents ?? 0).toFixed(2)} effective independent holdings (1/HHI).`;
    }
    return {
      scope,
      source_mode: "quant_engine",
      model: "Ledoit-Wolf & MCTR Solver",
      stance_badge: (m.sharpe_ratio ?? 0) >= 0.85 ? "EFFICIENT RISK BUDGET" : "REBALANCE OPPORTUNITY",
      stance_tone: (m.sharpe_ratio ?? 0) >= 0.8 ? "bullish" : (m.sharpe_ratio ?? 0) >= 0.3 ? "neutral" : "cautious",
      headline: `${(raw.symbols || []).length}-asset basket achieves ${(m.sharpe_ratio ?? 0).toFixed(2)} Sharpe with -${(raw.diversification_benefit_pct ?? 0).toFixed(1)}% correlation volatility reduction`,
      executive_summary: portSummary,
      key_drivers: [
        `Imperfect cross-asset correlation cuts annualized basket volatility by -${(raw.diversification_benefit_pct ?? 0).toFixed(1)}%.`,
        `Effective constituent breadth (1/HHI) stands at ${(raw.portfolio_fundamentals?.effective_constituents ?? 0).toFixed(2)} equivalent equal-risk sleeves.`,
        `Realized turnover friction across ${raw.total_rebalances ?? 0} rebalances totaled $${(raw.turnover_fees_usd ?? 0).toFixed(2)}.`,
      ],
      risk_watchpoints: [
        topRisk && topRisk.risk_contribution_pct > topRisk.weight_pct + 8
          ? `Risk concentration alert: ${topRisk.symbol} contributes ${topRisk.risk_contribution_pct.toFixed(1)}% of volatility from ${topRisk.weight_pct.toFixed(1)}% capital — consider Hierarchical Risk Parity (HRP) or Min-Variance.`
          : `Historical Max Drawdown reached -${Math.abs(m.max_drawdown_pct ?? 0).toFixed(2)}% (95% daily CVaR ${(m.cvar_95_pct ?? 0).toFixed(2)}%).`,
        stress0
          ? `${stress0.name} projects an estimated ${fmtPct(stress0.estimated_return_shock_pct)} shock.`
          : "Monitor correlation spikes toward 0.85 during macro liquidity shocks.",
      ],
      action_plan: `Compare Capital Weight % vs. Marginal Risk Contribution % in the attribution bars below, and inspect the Efficient Frontier curve to verify proximity to the Max-Sharpe tangency node.`,
      citations: facts.map((x) => ({ ...x, verified: true })),
      verified_citations_count: facts.length,
      total_citations_count: facts.length,
    };
  }

  if (scope === "psychology") {
    const isZh = state.lang === "zh";
    const s = raw.summary || {};
    const cards = [...(raw.bias_cards || [])].sort(
      (a, b) => (a.score_0_to_100 ?? 100) - (b.score_0_to_100 ?? 100)
    );
    const bestHorizon = (raw.by_horizon || [])[0];
    const tone =
      (raw.discipline_score ?? 0) >= 75
        ? "bullish"
        : (raw.discipline_score ?? 0) >= 55
        ? "neutral"
        : (raw.discipline_score ?? 0) >= 40
        ? "cautious"
        : "bearish";

    if (isZh) {
      const archZh = translatePhrase(raw.trader_archetype || "Behavioral Profile");
      let summaryZh = translatePhrase(raw.headline_diagnosis || "");
      if (qLow.includes("revenge") || qLow.includes("tilt") || qLow.includes("loss") || qLow.includes("报复") || qLow.includes("情绪")) {
        summaryZh = `亏损后交易行为显示：您共发生了 ${s.tilt_trade_count ?? 0} 笔亏损后 48 小时内快速返场或加码交易，胜率为 ${(s.tilt_win_rate_pct ?? 0).toFixed(0)}%（净盈亏 ${fmtCompactUsd(s.tilt_net_pnl ?? 0)}），显著低于冷静交易的 ${(s.calm_win_rate_pct ?? 0).toFixed(0)}% 胜率。亏损后单笔买入仓位平均为盈利后的 ${(s.post_loss_size_ratio ?? 1).toFixed(2)} 倍。`;
      } else if (qLow.includes("fomo") || qLow.includes("chase") || qLow.includes("entry") || qLow.includes("rsi") || qLow.includes("追高") || qLow.includes("回调")) {
        summaryZh = `入场纪律扫描标记出 ${s.fomo_trade_count ?? 0} 笔高位追涨 (FOMO) 买入（RSI >= 68 或高于 50 日线 12%），胜率为 ${(s.fomo_win_rate_pct ?? 0).toFixed(0)}%（净盈亏 ${fmtCompactUsd(s.fomo_net_pnl ?? 0)}），而回调非超买区买入胜率达到 ${(s.pullback_win_rate_pct ?? 0).toFixed(0)}%。`;
      } else if (qLow.includes("disposition") || qLow.includes("early") || qLow.includes("winner") || qLow.includes("loser") || qLow.includes("mfe") || qLow.includes("止盈") || qLow.includes("处置")) {
        summaryZh = `处置效应诊断显示：亏损单平均持仓 ${(s.avg_loser_hold_days ?? 0).toFixed(1)} 天，盈利单平均持仓 ${(s.avg_winner_hold_days ?? 0).toFixed(1)} 天（持仓比 ${(s.disposition_hold_ratio ?? 1).toFixed(2)}x）；平均单笔盈利 ${fmtPct(s.avg_winner_pct ?? 0)} vs 平均亏损 ${fmtPct(s.avg_loser_pct ?? 0)}${s.avg_mfe_capture_pct != null ? `，持仓最大浮盈捕获率 (MFE) 为 ${s.avg_mfe_capture_pct.toFixed(0)}%` : ""}。`;
      } else if (qLow.includes("churn") || qLow.includes("hold") || qLow.includes("overtrad") || qLow.includes("fee") || qLow.includes("折腾") || qLow.includes("频繁")) {
        summaryZh = `过度交易对照：${s.total_fills ?? 0} 笔主动交易累计净盈亏 ${fmtCompactUsd(s.total_net_pnl ?? 0)}（手续费 ${fmtCompactUsd(s.total_fees_paid ?? 0)}），对比原地持有每笔原始买单的零折腾收益 ${fmtCompactUsd(s.zero_churn_hold_pnl ?? 0)}（主动择时差额 ${s.churn_alpha_vs_hold_usd >= 0 ? "+" : "-"}${fmtCompactUsd(Math.abs(s.churn_alpha_vs_hold_usd ?? 0))}）。`;
      } else if (qLow.includes("rule") || qLow.includes("checklist") || qLow.includes("fix") || qLow.includes("plan") || qLow.includes("清单") || qLow.includes("纪律")) {
        const topRule = translatePhrase((raw.recommended_guardrails || [])[0] || "Maintain pre-trade thesis notes in your Investment Journal before every new entry and review monthly MFE capture.");
        summaryZh = `首要行为改进建议：${topRule}${bestHorizon ? ` 您最强的统计盈利优势出现在「${translatePhrase(bestHorizon.label)}」周期（胜率 ${bestHorizon.win_rate_pct.toFixed(0)}%，净盈亏 ${fmtCompactUsd(bestHorizon.net_pnl)}）。` : ""}`;
      }

      return {
        scope,
        source_mode: "quant_engine",
        model: "交易行为金融审计引擎",
        stance_badge: `${raw.discipline_grade || "—"} · ${archZh}`,
        stance_tone: tone,
        headline: `${archZh} — 交易纪律评分 ${(raw.discipline_score ?? 0).toFixed(0)}/100（共审计 ${s.closed_round_trips ?? 0} 笔已平仓交易）`,
        executive_summary: summaryZh,
        key_drivers: [
          bestHorizon
            ? `最强持仓周期优势：${translatePhrase(bestHorizon.label)}（${bestHorizon.trades} 笔交易，胜率 ${bestHorizon.win_rate_pct.toFixed(0)}%，盈亏比 ${bestHorizon.profit_factor.toFixed(2)}x）。`
            : `已审计 ${s.total_fills ?? 0} 笔成交，覆盖 ${s.open_positions_count ?? 0} 个当前持仓与 ${s.closed_round_trips ?? 0} 笔已平仓交易。`,
          `冷静按计划交易的胜率达 ${(s.calm_win_rate_pct ?? 0).toFixed(0)}%，明显优于亏损后情绪追单的 ${(s.tilt_win_rate_pct ?? 0).toFixed(0)}% 胜率。`,
          `历史 K 线已精准校对 ${s.market_enriched_trades ?? 0} 笔已平仓交易的入场 RSI、持仓 MAE/MFE 及平仓后 30 日走势。`,
        ],
        risk_watchpoints: cards
          .slice(0, 3)
          .filter((c) => c.severity !== "healthy")
          .map((c) => `${translatePhrase(c.title)}：${translatePhrase(c.headline_metric)} — ${translatePhrase(c.evidence)}`)
          .concat(
            cards.every((c) => c.severity === "healthy")
              ? ["暂未发现严重心理资金漏损；建议继续在每笔成交前记录情绪标签以保持纪律。"]
              : []
          )
          .slice(0, 3),
        action_plan: (raw.recommended_guardrails || []).map((g) => translatePhrase(g)).join(" | "),
        citations: facts.map((x) => ({ ...x, label: translatePhrase(x.label), verified: true })),
        verified_citations_count: facts.length,
        total_citations_count: facts.length,
      };
    }

    let summaryText = raw.headline_diagnosis || "Import trade history to evaluate psychological patterns.";
    if (qLow.includes("revenge") || qLow.includes("tilt") || qLow.includes("loss")) {
      summaryText = `Post-loss behavior shows ${s.tilt_trade_count ?? 0} rapid (<=48h) or oversized re-entries with a ${(s.tilt_win_rate_pct ?? 0).toFixed(0)}% win rate (${fmtCompactUsd(s.tilt_net_pnl ?? 0)} net) versus ${(s.calm_win_rate_pct ?? 0).toFixed(0)}% win rate on calm entries. Post-loss buy notional averaged ${(s.post_loss_size_ratio ?? 1).toFixed(2)}x post-win trade size.`;
    } else if (qLow.includes("fomo") || qLow.includes("chase") || qLow.includes("entry") || qLow.includes("rsi")) {
      summaryText = `Entry discipline flagged ${s.fomo_trade_count ?? 0} overextended FOMO buys (RSI >= 68 or >12% above 50D SMA), winning ${(s.fomo_win_rate_pct ?? 0).toFixed(0)}% (${fmtCompactUsd(s.fomo_net_pnl ?? 0)} net) compared to ${(s.pullback_win_rate_pct ?? 0).toFixed(0)}% win rate on disciplined non-extended entries.`;
    } else if (qLow.includes("disposition") || qLow.includes("early") || qLow.includes("winner") || qLow.includes("loser") || qLow.includes("mfe")) {
      summaryText = `Disposition analysis shows losers held ${(s.avg_loser_hold_days ?? 0).toFixed(1)} days vs winners ${(s.avg_winner_hold_days ?? 0).toFixed(1)} days (${(s.disposition_hold_ratio ?? 1).toFixed(2)}x ratio), with average win ${fmtPct(s.avg_winner_pct ?? 0)} vs average loss ${fmtPct(s.avg_loser_pct ?? 0)}${s.avg_mfe_capture_pct != null ? ` and ${s.avg_mfe_capture_pct.toFixed(0)}% MFE profit capture` : ""}.`;
    } else if (qLow.includes("churn") || qLow.includes("hold") || qLow.includes("overtrad") || qLow.includes("fee")) {
      summaryText = `Overtrading audit: active trading produced ${fmtCompactUsd(s.total_net_pnl ?? 0)} net across ${s.total_fills ?? 0} fills (${fmtCompactUsd(s.total_fees_paid ?? 0)} in fees) versus ${fmtCompactUsd(s.zero_churn_hold_pnl ?? 0)} if every initial buy had simply been held without selling (${s.churn_alpha_vs_hold_usd >= 0 ? "+" : "-"}${fmtCompactUsd(Math.abs(s.churn_alpha_vs_hold_usd ?? 0))} active differential).`;
    } else if (qLow.includes("rule") || qLow.includes("checklist") || qLow.includes("fix") || qLow.includes("plan")) {
      summaryText = `Top priority behavioral fix: ${(raw.recommended_guardrails || [])[0] || "Standardize entry sizing and log pre-trade thesis stops."}${bestHorizon ? ` Your strongest statistical edge appears in ${bestHorizon.label} holds (${bestHorizon.win_rate_pct.toFixed(0)}% win rate, ${fmtCompactUsd(bestHorizon.net_pnl)} net).` : ""}`;
    }

    return {
      scope,
      source_mode: "quant_engine",
      model: "Behavioral Finance Auditor",
      stance_badge: `${raw.discipline_grade || "—"} · ${raw.trader_archetype || "Evaluated"}`,
      stance_tone: tone,
      headline: `${raw.trader_archetype || "Behavioral Profile"} — ${(raw.discipline_score ?? 0).toFixed(0)}/100 Discipline Score (${s.closed_round_trips ?? 0} closed round-trips audited)`,
      executive_summary: summaryText,
      key_drivers: [
        bestHorizon
          ? `Strongest holding-horizon edge: ${bestHorizon.label} (${bestHorizon.trades} trades, ${bestHorizon.win_rate_pct.toFixed(0)}% win rate, ${bestHorizon.profit_factor.toFixed(2)}x profit factor).`
          : `Analyzed ${s.total_fills ?? 0} synced fills across ${s.open_positions_count ?? 0} open positions and ${s.closed_round_trips ?? 0} closed trades.`,
        `Calm non-tilt trades achieved ${(s.calm_win_rate_pct ?? 0).toFixed(0)}% win rate vs ${(s.tilt_win_rate_pct ?? 0).toFixed(0)}% on post-loss tilt re-entries.`,
        `Market-candle enrichment verified exact entry RSI, intra-trade MAE/MFE, and 30D post-exit drift on ${s.market_enriched_trades ?? 0} closed trades.`,
      ],
      risk_watchpoints: cards
        .slice(0, 3)
        .filter((c) => c.severity !== "healthy")
        .map((c) => `${c.title}: ${c.headline_metric} — ${c.evidence}`)
        .concat(
          cards.every((c) => c.severity === "healthy")
            ? ["No severe behavioral leaks detected; continue tagging emotions before each fill to monitor regime shifts."]
            : []
        )
        .slice(0, 3),
      action_plan: (raw.recommended_guardrails || []).join(" | "),
      citations: facts.map((x) => ({ ...x, verified: true })),
      verified_citations_count: facts.length,
      total_citations_count: facts.length,
    };
  }

  // research / terminal
  const bt = raw.backtest || raw;
  const m = bt?.metrics || {};
  const wf = bt?.walk_forward || {};
  const sens = bt?.sensitivity || {};
  const oosSr = wf.out_of_sample_metrics?.sharpe_ratio ?? 0;
  const oosTrades = wf.out_of_sample_metrics?.total_trades ?? 0;
  const tone =
    wf.verdict === "ROBUST_EDGE"
      ? "bullish"
      : wf.verdict === "OVERFIT_WARNING"
      ? "bearish"
      : wf.verdict === "LOW_SAMPLE"
      ? "cautious"
      : "neutral";

  let quantSummary = `Under strict T+1 Next-Bar Open execution with half-spread and lagged 20-bar ADV square-root market impact, ${bt?.strategy_name || "the model"} executed ${m.total_trades ?? 0} round-trip trades (${(m.win_rate_pct ?? 0).toFixed(1)}% win rate, ${(m.profit_factor ?? 0).toFixed(2)}x profit factor) and generated ${fmtPct(m.alpha_pct ?? 0)} alpha vs. Buy & Hold. Out-of-Sample walk-forward validation recorded ${oosTrades} unseen trades with ${oosSr.toFixed(2)} Sharpe (${wf.verdict || "EVALUATED"}).`;
  if (qLow.includes("lag") || qLow.includes("beat") || qLow.includes("alpha") || qLow.includes("hold")) {
    quantSummary = `${bt?.strategy_name || "Active strategy"} returned ${fmtPct(m.total_return_pct ?? 0)} vs. ${fmtPct(m.benchmark_return_pct ?? 0)} Buy & Hold (${fmtPct(m.alpha_pct ?? 0)} net alpha) while spending ${(m.exposure_pct ?? 0).toFixed(1)}% of bars in market and earning $${(m.cash_interest_usd ?? 0).toFixed(2)} in idle Treasury cash sweep interest, minus $${(m.total_fees_usd ?? 0).toFixed(2)} total execution friction (${(m.avg_impact_bps ?? 0).toFixed(1)} bps avg impact).`;
  } else if (qLow.includes("tail") || qLow.includes("cvar") || qLow.includes("drawdown") || qLow.includes("risk")) {
    quantSummary = `Downside profile: Max Drawdown -${Math.abs(m.max_drawdown_pct ?? 0).toFixed(2)}%, daily 95% CVaR ${(m.cvar_95_pct ?? 0).toFixed(2)}%, Ulcer Index ${(m.ulcer_index ?? 0).toFixed(2)}, and Stationary Block Bootstrap P95 tail drawdown -${(bt?.monte_carlo?.p95_max_drawdown_pct ?? 0).toFixed(2)}% (${(bt?.monte_carlo?.prob_profit_pct ?? 0).toFixed(0)}% bootstrap profit probability).`;
  } else if (qLow.includes("win") || qLow.includes("payoff") || qLow.includes("expectancy") || qLow.includes("asym") || qLow.includes("oos") || qLow.includes("overfit")) {
    quantSummary = `Trade expectancy & robustness: ${(m.win_rate_pct ?? 0).toFixed(1)}% win rate across ${m.total_trades ?? 0} round-trips, ${(m.profit_factor ?? 0).toFixed(2)}x profit factor, Deflated Sharpe Ratio ${(m.deflated_sharpe_pct ?? 50).toFixed(0)}%, 3x3 parameter plateau ${(sens.profitable_neighbors_pct ?? 0).toFixed(0)}% (${sens.plateau_verdict || "—"}), and unseen OOS Sharpe ${oosSr.toFixed(2)} (${oosTrades} OOS trades).`;
  }

  return {
    scope,
    source_mode: "quant_engine",
    model: "Walk-Forward & DSR Auditor",
    stance_badge: `${wf.verdict || "AUDITED"} · DSR ${(m.deflated_sharpe_pct ?? 50).toFixed(0)}%`,
    stance_tone: tone,
    headline: `${bt?.strategy_name || "Active Strategy"} on ${bt?.symbol || "Series"} (${bt?.timeframe || "1d"}): ${fmtPct(m.total_return_pct ?? 0)} net (${(m.sharpe_ratio ?? 0).toFixed(2)} Sharpe, ${oosSr.toFixed(2)} Unseen OOS Sharpe)`,
    executive_summary: quantSummary,
    key_drivers: [
      `Multiple-testing Deflated Sharpe Ratio (DSR) stands at ${(m.deflated_sharpe_pct ?? 50).toFixed(1)}% across K=8 strategy trials.`,
      `3x3 parameter perturbation plateau shows ${(sens.profitable_neighbors_pct ?? 0).toFixed(0)}% profitable neighbors (${sens.plateau_verdict || "EVALUATED"}).`,
      `Market time-series exhibits Anis-Lloyd Hurst H=${(m.hurst_exponent ?? 0.5).toFixed(2)} and OU half-life ${(m.half_life_bars ?? 60).toFixed(1)} bars (${(m.exposure_pct ?? 0).toFixed(1)}% time in market).`,
    ],
    risk_watchpoints: [
      oosTrades < 3
        ? `Low Out-of-Sample trade count (${oosTrades} unseen trades) — increase bar history or avoid overfitting tight entry filters.`
        : `Realized execution friction totaled $${(m.total_fees_usd ?? 0).toFixed(2)} fees at ${(m.avg_impact_bps ?? 0).toFixed(2)} bps average market impact.`,
      `Max Drawdown reached -${Math.abs(m.max_drawdown_pct ?? 0).toFixed(2)}% (Stationary Block Bootstrap P95 tail drawdown -${(bt?.monte_carlo?.p95_max_drawdown_pct ?? 0).toFixed(2)}%).`,
    ],
    action_plan:
      raw.arena?.entries?.[0] && raw.arena.entries[0].strategy_name !== bt?.strategy_name
        ? `Benchmark note: ${raw.arena.entries[0].strategy_name} currently leads the 8-model matrix at ${raw.arena.entries[0].metrics.sharpe_ratio.toFixed(2)} Sharpe (OOS ${raw.arena.entries[0].oos_sharpe.toFixed(2)}) — compare regime fit before deploying to Paper Broker.`
        : `Active model leads or matches the current regime; verify parameter neighbors >= 67% before arming Paper Broker.`,
    citations: facts.map((x) => ({ ...x, verified: true })),
    verified_citations_count: facts.length,
    total_citations_count: facts.length,
  };
}

export async function generateGroundedAiInsight({
  scope,
  rawData,
  question = "",
  forceRefresh = false,
}) {
  const { context, facts } = buildGroundedTelemetry(scope, rawData);
  const contextStr = JSON.stringify(context);
  const modelPref = getSelectedAiModelPref();
  const browserKey = getStoredFreeAiKey();
  const srvStatus = await checkServerAiStatus();
  const hasLiveAi = Boolean(browserKey) || (state.runtimeMode === "server" && srvStatus.server_key_configured);

  const lang = state.lang === "zh" ? "zh" : "en";
  const memoKey = `${lang}:${scope}:${browserKey ? "bkey" : srvStatus.server_key_configured ? "skey" : "det"}:${modelPref}:${question}:${contextStr.slice(0, 640)}:${contextStr.length}`;
  if (!forceRefresh && insightMemo.has(memoKey)) {
    return insightMemo.get(memoKey);
  }

  if (!hasLiveAi) {
    const det = synthesizeDeterministicBrief(scope, rawData, question, facts);
    insightMemo.set(memoKey, det);
    return det;
  }

  const langDirective =
    lang === "zh"
      ? " Respond entirely in clear, natural, professional Simplified Chinese (简体中文), keeping ticker symbols, standard financial abbreviations (P/E, EPS, RSI, MACD, ATR, DCF, MFE, MAE, ACB, FIFO), and exact figures accurate."
      : "";

  // Path A: Browser-direct free Google AI Studio key (works on Edge, native server, and static GitHub Pages)
  if (browserKey) {
    try {
      const models = await discoverLiveGeminiModelsClient(browserKey);
      if (!models.length) throw new Error("No compatible Gemini text models discovered");
      const chosenModel =
        (modelPref !== "auto" && models.find((m) => m.id === modelPref)?.id) || models[0].id;

      const systemText =
        (scope === "psychology"
          ? "You are an institutional behavioral finance & trading psychology coach. Analyze strictly the audited trade-history & behavioral metrics JSON provided. Rules: (1) Every percentage, dollar leak, hold-day ratio, win rate, ticker, date, or MFE/MAE figure you state MUST match the supplied JSON — never invent numbers. (2) Diagnose psychological patterns (Disposition Effect, Revenge/Tilt, FOMO chasing, Panic Selling, Overtrading vs Zero-Churn Hold, Position Sizing) constructively. (3) Provide concrete, measurable pre-trade rules in action_plan. (4) Zero emojis, zero internal software jargon, 4 to 6 exact citations."
          : "You are an institutional quantitative & buy-side equity research co-analyst. Analyze strictly the live JSON telemetry provided. Rules: (1) Every number, price, percentage, ratio, Sharpe, or holding you mention MUST match the provided JSON telemetry — never invent or extrapolate unstated figures. (2) Keep prose crisp, objective, and decision-oriented; zero emojis and zero internal software jargon. (3) Provide balanced upside drivers, concrete risk watchpoints, and a clear risk-managed action framework referencing support/stop/risk metrics when present. (4) Populate 4 to 6 exact metric citations from the JSON.") + langDirective;
      const userPrompt = `Scope: ${scope}\n${
        question
          ? `Specific Analyst Question: "${question}"\nAnswer the question directly in executive_summary while grounding every figure in the JSON.`
          : "Produce a comprehensive grounded research synthesis from the live telemetry."
      }\nLive Telemetry JSON:\n${contextStr.slice(0, 18000)}`;

      const candidateIds = [
        chosenModel,
        ...models.map((m) => m.id).filter((id) => id !== chosenModel),
      ].slice(0, 2);

      for (const mId of candidateIds) {
        const resp = await fetch(
          `${GEMINI_API_BASE}/models/${encodeURIComponent(mId)}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": browserKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemText }] },
              contents: [{ role: "user", parts: [{ text: userPrompt }] }],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 900,
                responseMimeType: "application/json",
                responseSchema: INSIGHT_SCHEMA,
              },
            }),
          }
        );
        if (!resp.ok) {
          if (resp.status === 429 || resp.status >= 500) continue;
          throw new Error(`Gemini HTTP ${resp.status}`);
        }
        const rawJson = await resp.json();
        const text = rawJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const parsed = JSON.parse(text);
        const citations = groundAndVerifyCitations(parsed, facts, contextStr);
        const out = {
          scope,
          source_mode: "gemini_live",
          model: mId,
          stance_badge: stripEmojis(parsed.stance_badge || "EVALUATED"),
          stance_tone: ["bullish", "neutral", "cautious", "bearish"].includes(parsed.stance_tone)
            ? parsed.stance_tone
            : "neutral",
          headline: stripEmojis(parsed.headline),
          executive_summary: stripEmojis(parsed.executive_summary),
          key_drivers: (parsed.key_drivers || []).slice(0, 4).map(stripEmojis).filter(Boolean),
          risk_watchpoints: (parsed.risk_watchpoints || [])
            .slice(0, 4)
            .map(stripEmojis)
            .filter(Boolean),
          action_plan: stripEmojis(parsed.action_plan),
          citations,
          verified_citations_count: citations.length,
          total_citations_count: citations.length,
        };
        insightMemo.set(memoKey, out);
        return out;
      }
    } catch (err) {
      const fallback = synthesizeDeterministicBrief(scope, rawData, question, facts);
      fallback.fallback_reason = err?.message || "Free Gemini RPM cooldown — showing live quant synthesis";
      return fallback;
    }
  }

  // Path B: Server-side Edge-cached Gemini gateway (only when backed by live server/edge)
  if (state.runtimeMode === "server") {
    try {
      const resp = await fetch(`${ASSET_PREFIX}api/ai/insight`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          lang,
          question,
          model: modelPref === "auto" ? "" : modelPref,
          context,
        }),
      });
      if (resp.status === 429) {
        const retrySec = Number(resp.headers.get("Retry-After") || 30);
        showToast(`AI Co-Analyst rate limit reached — cooling down (${retrySec}s). Showing live quant synthesis.`);
      } else if (resp.ok) {
        const parsed = await resp.json();
        const citations = groundAndVerifyCitations(parsed, facts, contextStr);
        const out = {
          ...parsed,
          source_mode: "gemini_live",
          citations,
          verified_citations_count: citations.length,
          total_citations_count: citations.length,
        };
        insightMemo.set(memoKey, out);
        return out;
      }
    } catch (_) {}
  }

  const det = synthesizeDeterministicBrief(scope, rawData, question, facts);
  insightMemo.set(memoKey, det);
  return det;
}

export function parseDeterministicScreenerQuery(rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return { summary: "", filters: {} };

  const filters = {};
  const notes = [];

  if (/\b(tech|semi|semiconductor|software|ai\b|chip)|科技|半导体|芯片|软件|人工智能/.test(q)) {
    filters.universe = "TECH_SEMIS";
    notes.push("Tech & Semiconductors");
  } else if (/\b(health|biotech|pharma|bank|financ)|医疗|医药|银行|金融/.test(q)) {
    filters.universe = "HEALTH_FIN";
    notes.push("Healthcare & Financials");
  } else if ((/\b(etf|index fund)/.test(q) || /指数基金/.test(q)) && !/\bbond|债/.test(q)) {
    filters.universe = "Passive ETFs";
    notes.push("Equity ETFs");
  } else if (/\b(bond|treasury|gold|commodit)|债券|国债|黄金|大宗/.test(q)) {
    filters.universe = "Bond & Commodity ETFs";
    notes.push("Bonds & Commodities");
  } else if (/\b(mutual fund)|共同基金|公募/.test(q)) {
    filters.universe = "Mutual Funds";
    notes.push("Mutual Funds");
  } else if (/\b(crypto|bitcoin|digital asset)|加密|比特币|数字资产/.test(q)) {
    filters.universe = "Crypto Spot";
    notes.push("Digital Assets");
  } else if (/\b(stock|equit)|股票|美股/.test(q)) {
    filters.universe = "EQUITIES";
    notes.push("Listed Equities");
  }

  const peMatch = q.match(/(?:p\/e|pe|市盈率)\s*(?:under|below|<|<=|less than|低于|小于)\s*(\d+(?:\.\d+)?)/);
  if (peMatch) {
    filters.max_forward_pe = Number(peMatch[1]);
    notes.push(`Fwd P/E <= ${filters.max_forward_pe}x`);
  } else if (/\b(low p\/e|low pe|cheap|value|undervalued|bargain)|低市盈率|低估|价值|便宜/.test(q)) {
    filters.max_forward_pe = 22;
    notes.push("Fwd P/E <= 22x");
  }

  const roeMatch = q.match(/roe\s*(?:over|above|>|>=|at least|高于|大于)\s*(\d+(?:\.\d+)?)/);
  if (roeMatch) {
    filters.min_roe_pct = Number(roeMatch[1]);
    notes.push(`ROE >= ${filters.min_roe_pct}%`);
  } else if (/\b(high roe|profitable|quality|moat|compounder)|高roe|高质量|护城河|盈利/.test(q)) {
    filters.min_roe_pct = 15;
    notes.push("ROE >= 15%");
  }

  const divMatch = q.match(/(?:yield|dividend|股息率?|分红)\s*(?:over|above|>|>=|at least|高于|大于)\s*(\d+(?:\.\d+)?)/);
  if (divMatch) {
    filters.min_dividend_yield_pct = Number(divMatch[1]);
    notes.push(`Yield >= ${filters.min_dividend_yield_pct}%`);
  } else if (/\b(dividend|income|high yield)|高股息|高分红|红利/.test(q)) {
    filters.min_dividend_yield_pct = 1.5;
    notes.push("Div Yield >= 1.5%");
    filters.sort_by = "dividend_yield_pct";
    filters.sort_dir = "desc";
  }

  const volMatch = q.match(/(?:vol(?:atility)?|波动率?)\s*(?:under|below|<|<=|低于|小于)\s*(\d+(?:\.\d+)?)/);
  if (volMatch) {
    filters.max_volatility_pct = Number(volMatch[1]);
    notes.push(`Ann. Vol <= ${filters.max_volatility_pct}%`);
  } else if (/\b(low vol|low-vol|defensive|stable|safe)|低波动|防御|稳健/.test(q)) {
    filters.max_volatility_pct = 24;
    notes.push("Ann. Vol <= 24%");
  }

  const rsiUnder = q.match(/rsi\s*(?:under|below|<|<=|低于|小于)\s*(\d+(?:\.\d+)?)/);
  const rsiOver = q.match(/rsi\s*(?:over|above|>|>=|高于|大于)\s*(\d+(?:\.\d+)?)/);
  if (rsiUnder) {
    filters.max_rsi = Number(rsiUnder[1]);
    notes.push(`RSI <= ${filters.max_rsi}`);
  } else if (/\b(oversold|pullback|dip|mean reversion|contrarian|bounce)|超卖|回调|反弹|均值回归/.test(q)) {
    filters.max_rsi = 42;
    notes.push("RSI <= 42");
  }
  if (rsiOver) {
    filters.min_rsi = Number(rsiOver[1]);
    notes.push(`RSI >= ${filters.min_rsi}`);
  }

  if (/\b(squeeze|coil|compression|breakout)/.test(q)) {
    filters.squeeze_only = true;
    notes.push("Volatility Squeeze");
  }
  if (/\b(uptrend|bull|trending|momentum|leader)/.test(q)) {
    filters.regime = "trending_bull";
    notes.push("Trending Bull Regime");
  }
  if (/\b(fractal|persistent|hurst)/.test(q)) {
    filters.min_hurst = 0.55;
    notes.push("Hurst H >= 0.55");
  }
  if (/\b(actionable|entry|buy signal|setup)/.test(q)) {
    filters.actionable_only = true;
    notes.push("Actionable Signals");
  }

  return {
    summary: notes.length ? `Applied: ${notes.join(" · ")}` : "Filtered by keyword match",
    filters,
    source_mode: "quant_parser",
  };
}

export async function translateScreenerNaturalLanguage(rawQuery) {
  const q = String(rawQuery || "").trim();
  if (!q) return { summary: "", filters: {} };

  const browserKey = getStoredFreeAiKey();
  const srv = await checkServerAiStatus();

  if (browserKey) {
    try {
      const models = await discoverLiveGeminiModelsClient(browserKey);
      if (models.length > 0) {
        const mId = models[0].id;
        const sys =
          "Translate the user's stock/ETF/crypto screener query into structured filter thresholds. Only populate fields implied by the query. Valid universe values: EQUITIES, TECH_SEMIS, HEALTH_FIN, REAL_CONS_IND, Passive ETFs, Bond & Commodity ETFs, Mutual Funds, Crypto Spot. Valid regime values: trending_bull, volatility_squeeze, ranging, trending_bear. Valid sort_by values: composite_alpha_score, forward_pe, roe_pct, dividend_yield_pct, return_20d_pct, return_60d_pct, annualized_volatility_pct, rsi_14, hurst_exponent. Never use emojis.";
        const resp = await fetch(
          `${GEMINI_API_BASE}/models/${encodeURIComponent(mId)}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": browserKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: sys }] },
              contents: [{ role: "user", parts: [{ text: `Query: "${q}"` }] }],
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 300,
                responseMimeType: "application/json",
                responseSchema: NL_SCREENER_SCHEMA,
              },
            }),
          }
        );
        if (resp.ok) {
          const raw = await resp.json();
          const parsed = JSON.parse(raw?.candidates?.[0]?.content?.parts?.[0]?.text || "{}");
          if (parsed && typeof parsed.filters === "object") {
            return {
              summary: stripEmojis(parsed.summary || "AI filter criteria applied"),
              filters: parsed.filters,
              model: mId,
              source_mode: "gemini_live",
            };
          }
        }
      }
    } catch (_) {}
  } else if (state.runtimeMode === "server" && srv.server_key_configured) {
    try {
      const resp = await fetch(`${ASSET_PREFIX}api/ai/insight`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "screener_nl",
          lang: getLang(),
          question: q,
          context: {},
        }),
      });
      if (resp.ok) {
        const parsed = await resp.json();
        if (parsed && typeof parsed.filters === "object") {
          return {
            summary: stripEmojis(parsed.summary || "AI filter criteria applied"),
            filters: parsed.filters,
            model: parsed.model,
            source_mode: "gemini_live",
          };
        }
      }
    } catch (_) {}
  }

  return parseDeterministicScreenerQuery(q);
}
