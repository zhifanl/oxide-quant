/**
 * Bilingual SEC Form 13F-HR Interpretation & 45-Day Reporting Lag Engine.
 * Produces deterministic, factual EN / Simplified Chinese 13F research notes,
 * reporting lag calculations, and copy-ready markdown summaries.
 * Strictly factual SEC filing data — zero buy/sell/copy-trade directives.
 */

import { fmtCompactUsd, fmtPct } from "../utils/format.js";

function parseIsoDateUtc(raw) {
  if (!raw) return null;
  const s = String(raw).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function compute13fLagMetrics(report, nowDate = new Date()) {
  const reportPeriod = String(report?.report_period || "").trim().slice(0, 10) || null;
  const filingDate = String(report?.filing_date || "").trim().slice(0, 10) || null;
  const periodMs = parseIsoDateUtc(reportPeriod);
  const filingMs = parseIsoDateUtc(filingDate);
  const nowMs = nowDate instanceof Date ? nowDate.getTime() : Date.parse(String(nowDate));

  const filingDelayDays =
    periodMs != null && filingMs != null
      ? Math.max(0, Math.round((filingMs - periodMs) / 86_400_000))
      : null;

  const daysSinceQuarterEnd =
    periodMs != null && Number.isFinite(nowMs)
      ? Math.max(0, Math.round((nowMs - periodMs) / 86_400_000))
      : null;

  let band = "unknown";
  if (daysSinceQuarterEnd != null) {
    if (daysSinceQuarterEnd <= 55) band = "fresh";
    else if (daysSinceQuarterEnd <= 105) band = "aging";
    else band = "stale";
  }

  return {
    reportPeriod,
    filingDate,
    filingDelayDays,
    daysSinceQuarterEnd,
    band,
  };
}

export function build13fInterpretation(report, { lang = "en", nowDate = new Date() } = {}) {
  const isZh = lang === "zh";
  const r = report || {};
  const holdings = Array.isArray(r.holdings) ? r.holdings : [];
  const conc = r.concentration_metrics || {};
  const fp = r.empirical_factor_profile || {};
  const lag = compute13fLagMetrics(r, nowDate);

  const aumStr = fmtCompactUsd(r.total_reported_value_usd || 0);
  const posCount = Number(r.total_positions_count || holdings.length || 0);
  const top5 = Number(conc.top5_weight_pct ?? 0);
  const top10 = Number(conc.top10_weight_pct ?? 0);
  const hhi = Number(conc.hhi_index ?? 0);
  const effectiveN = hhi > 0 ? 10000 / hhi : posCount;

  const newBuys = Array.isArray(r.top_new_buys) && r.top_new_buys.length
    ? r.top_new_buys
    : holdings.filter((h) => h.qoq_action === "NEW_BUY");
  const exits = Array.isArray(r.exited_positions) ? r.exited_positions : [];
  const newCount = Number(r.new_buys_count ?? newBuys.length);
  const exitCount = Number(r.exited_positions_count ?? exits.length);
  const addedCount = holdings.filter((h) => h.qoq_action === "ADDED").length;
  const trimmedCount = holdings.filter((h) => h.qoq_action === "TRIMMED").length;
  const callCount = Number(r.call_option_positions_count || 0);
  const putCount = Number(r.put_option_positions_count || 0);

  const top3List = holdings
    .slice(0, 3)
    .map((h) => `${h.symbol || h.issuer_name} (${Number(h.weight_pct || 0).toFixed(1)}%)`)
    .join(isZh ? "、" : ", ");

  const topNewList = newBuys
    .slice(0, 3)
    .map((h) => `${h.symbol || h.issuer_name} (${Number(h.weight_pct || 0).toFixed(2)}%)`)
    .join(isZh ? "、" : ", ");

  const topExitList = exits
    .slice(0, 3)
    .map(
      (h) =>
        `${h.symbol || h.issuer_name} (${Number(h.prior_weight_pct ?? h.weight_pct ?? 0).toFixed(2)}%)`
    )
    .join(isZh ? "、" : ", ");

  const styleLabel = isZh
    ? top5 >= 55
      ? "高度集中重仓"
      : top5 >= 30
      ? "适度聚焦组合"
      : "高度分散化组合"
    : top5 >= 55
    ? "High-Conviction Concentrated"
    : top5 >= 30
    ? "Focused Book"
    : "Diversified Book";

  const lagBadgeText = isZh
    ? lag.daysSinceQuarterEnd != null
      ? `距季末滞后 ${lag.daysSinceQuarterEnd} 天${lag.filingDelayDays != null ? ` · 季后第 ${lag.filingDelayDays} 天披露` : ""}`
      : "SEC 13F 45 天滞后窗口"
    : lag.daysSinceQuarterEnd != null
    ? `${lag.daysSinceQuarterEnd}d Since Quarter-End${lag.filingDelayDays != null ? ` · Filed +${lag.filingDelayDays}d` : ""}`
    : "SEC 45-Day Reporting Window";

  const lagExplainer = isZh
    ? `本份 Form 13F-HR 仅反映截至 ${lag.reportPeriod || "最近报告期"} 的美股多头持仓快照（SEC 披露日 ${lag.filingDate || "近期"}）。机构可在季度末后 45 天内申报，且无需披露空头仓位、现金、债券、非美股挂牌资产及季末之后的调仓。`
    : `This Form 13F-HR snapshot reflects U.S. long equity holdings strictly as of ${lag.reportPeriod || "the latest quarter-end"} (filed ${lag.filingDate || "recently"}). Filers have up to 45 calendar days after quarter-end to report and exclude short positions, cash, bonds, foreign-listed shares, and post-quarter trades.`;

  const convictionLine = isZh
    ? `${r.institution_name || "该机构"} 披露美股多头规模 ${aumStr}（共 ${posCount} 只标的），属于「${styleLabel}」：前 5 大重仓占比 ${top5.toFixed(1)}%、前 10 大占比 ${top10.toFixed(1)}%（HHI ${hhi.toFixed(0)}，等效持股 ${effectiveN.toFixed(1)} 只）${top3List ? `，核心重仓为 ${top3List}` : ""}。`
    : `${r.institution_name || "This filer"} reported ${aumStr} across ${posCount} U.S. equity lines (${styleLabel}): Top-5 weight is ${top5.toFixed(1)}% and Top-10 is ${top10.toFixed(1)}% (HHI ${hhi.toFixed(0)}, Effective N ${effectiveN.toFixed(1)})${top3List ? `, led by ${top3List}` : ""}.`;

  const qoqAumPart =
    r.qoq_aum_change_pct != null
      ? isZh
        ? `环比组合规模变动 ${fmtPct(r.qoq_aum_change_pct)}；`
        : `QoQ reported equity AUM changed ${fmtPct(r.qoq_aum_change_pct)}; `
      : "";

  const movesLine = isZh
    ? `${qoqAumPart}本季共新建仓 ${newCount} 只${topNewList ? `（前排：${topNewList}）` : ""}、增持 ${addedCount} 只、减持 ${trimmedCount} 只、清仓退出 ${exitCount} 只${topExitList ? `（原重仓：${topExitList}）` : ""}${callCount || putCount ? `；另披露 ${callCount} 笔 Call 与 ${putCount} 笔 Put 期权仓位。` : "。"}`
    : `${qoqAumPart}Quarter-over-quarter activity shows +${newCount} new buys${topNewList ? ` (${topNewList})` : ""}, ${addedCount} added, ${trimmedCount} trimmed, and -${exitCount} full exits${topExitList ? ` (${topExitList})` : ""}${callCount || putCount ? `, plus ${callCount} Call and ${putCount} Put option lines.` : "."}`;

  const peVal = fp.weighted_forward_pe != null ? `${Number(fp.weighted_forward_pe).toFixed(1)}x` : "—";
  const roeVal = fp.weighted_roe_pct != null ? `${Number(fp.weighted_roe_pct).toFixed(1)}%` : "—";
  const betaVal = fp.weighted_beta != null ? Number(fp.weighted_beta).toFixed(2) : "—";

  const factorLine = isZh
    ? `组合加权画像：远期市盈率 ${peVal} · 加权 ROE ${roeVal} · 加权 Beta ${betaVal}。以上为公开 SEC 申报数据的客观统计，不构成跟随买卖建议。`
    : `Weighted factor profile: Forward P/E ${peVal} · Weighted ROE ${roeVal} · Beta ${betaVal}. Factual SEC filing telemetry only — not a copy-trade or investment recommendation.`;

  const markdownBrief = isZh
    ? [
        `# ${r.institution_name || "SEC 13F"} — 13F 中文结构化解读`,
        `- 报告期：${lag.reportPeriod || "—"} | 披露日：${lag.filingDate || "—"} | ${lagBadgeText}`,
        `- 规模与集中度：${convictionLine}`,
        `- 季度调仓与期权：${movesLine}`,
        `- 因子画像与边界：${factorLine}`,
        `- 滞后说明：${lagExplainer}`,
      ].join("\n")
    : [
        `# ${r.institution_name || "SEC 13F"} — Form 13F-HR Brief`,
        `- Period: ${lag.reportPeriod || "—"} | Filed: ${lag.filingDate || "—"} | ${lagBadgeText}`,
        `- Scale & Concentration: ${convictionLine}`,
        `- Quarterly Moves & Options: ${movesLine}`,
        `- Factor Profile & Scope: ${factorLine}`,
        `- Lag Disclosure: ${lagExplainer}`,
      ].join("\n");

  return {
    lang: isZh ? "zh" : "en",
    lag: {
      ...lag,
      badgeText: lagBadgeText,
      explainerText: lagExplainer,
    },
    conviction: {
      top5Pct: top5,
      top10Pct: top10,
      hhi,
      effectiveN,
      styleLabel,
      text: convictionLine,
    },
    moves: {
      newCount,
      exitCount,
      addedCount,
      trimmedCount,
      callCount,
      putCount,
      text: movesLine,
    },
    factors: {
      weightedPe: peVal,
      weightedRoe: roeVal,
      weightedBeta: betaVal,
      text: factorLine,
    },
    markdownBrief,
  };
}
