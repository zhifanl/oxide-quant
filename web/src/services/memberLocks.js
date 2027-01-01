/**
 * Gold-Lock Upsell Presentation Layer for Member-Only Surfaces (Issue #23).
 *
 * IMPORTANT: Lock UI is presentation-only — NEVER the security boundary.
 * Server-side entitlement enforcement (#16) remains authoritative.
 *
 * Guarantees:
 * - Bilingual (EN / 简体中文) lock badges, value props, sample labels, and CTAs.
 * - Teaser previews strictly use static sample data explicitly labeled as sample;
 *   never accepts or renders real user/member data when locked.
 * - Zero Unicode emojis; uses SVG sprite icon `#ic-lock` and `#ic-unlock`.
 */

import { hasActiveTerminalAccess } from "./membership.js";
import { escapeHtml } from "../utils/format.js";

export const FREE_ALERT_QUOTA = 3;

export const MEMBER_LOCK_SURFACES = Object.freeze({
  coach_deep_audit: {
    key: "coach_deep_audit",
    badgeEn: "MEMBER ONLY",
    badgeZh: "会员专属",
    sampleTagEn: "SAMPLE PREVIEW · ILLUSTRATIVE DATA",
    sampleTagZh: "示例预览 · 仅作展示",
    titleEn: "Unlock Trade Coach Deep Audits",
    titleZh: "解锁 Trade Coach 深度交易审计",
    valuePropEn:
      "Measure your exact Disposition Effect, Revenge Tilt, FOMO chasing, MAE/MFE capture, Canadian ACB / superficial loss tax audit, and TFSA/RRSP/FHSA room.",
    valuePropZh:
      "基于你的真实成交与历史 K 线，量化处置效应、报复交易、FOMO 追高、MAE/MFE 捕获率、加拿大平均成本 / 表面亏损税务审计与 TFSA/RRSP/FHSA 额度。",
    ctaEn: "Unlock with Membership",
    ctaZh: "开通会员解锁",
    sampleMetrics: [
      {
        labelEn: "Discipline Score (Sample)",
        labelZh: "纪律评分（示例）",
        value: "74 / 100 · B",
        tone: "pos",
      },
      {
        labelEn: "Disposition Ratio (Sample)",
        labelZh: "处置效应比（示例）",
        value: "1.92x Hold",
        tone: "neg",
      },
      {
        labelEn: "FOMO Leak Est. (Sample)",
        labelZh: "追高漏损估算（示例）",
        value: "-$1,420",
        tone: "neg",
      },
      {
        labelEn: "MFE Capture (Sample)",
        labelZh: "MFE 捕获率（示例）",
        value: "58% Avg",
        tone: "warn",
      },
    ],
    sampleRows: [
      {
        en: "Sample Finding: 4 revenge re-entries within 24h of a stop-out cost -$680.",
        zh: "示例发现：止损后 24 小时内 4 次情绪返场累计亏损 -$680。",
      },
      {
        en: "Sample Guardrail: Pause new entries when RSI(14) > 70 and wait 1 session after a -2R loss.",
        zh: "示例护栏：RSI(14) > 70 暂停追高，单笔亏损达 -2R 后强制冷静 1 个交易日。",
      },
    ],
  },

  morning_brief_holdings: {
    key: "morning_brief_holdings",
    badgeEn: "MEMBER LAYER",
    badgeZh: "会员持仓",
    sampleTagEn: "SAMPLE PREVIEW · ILLUSTRATIVE DATA",
    sampleTagZh: "示例预览 · 仅作展示",
    titleEn: "Your Holdings in the Morning Brief",
    titleZh: "晨报里直接看持仓今天受什么影响",
    valuePropEn:
      "Overlay your real portfolio's pre-market P&L impact, 7-day earnings/ex-dividend risk, and concentration alerts directly inside your daily brief.",
    valuePropZh:
      "在每日盘前简报中直接叠加你真实持仓的盘前盈亏影响、7 日财报/除息催化与仓位风险提示。",
    ctaEn: "Unlock Holdings View",
    ctaZh: "开通会员查看",
    sampleMetrics: [
      {
        labelEn: "Sample 1D Impact",
        labelZh: "示例单日影响",
        value: "+$412 (+0.84%)",
        tone: "pos",
      },
      {
        labelEn: "Sample Catalysts (7D)",
        labelZh: "示例 7 日催化",
        value: "2 Earnings · 1 Ex-Div",
        tone: "warn",
      },
      {
        labelEn: "Sample Top Mover",
        labelZh: "示例最大异动",
        value: "EXMP +3.40%",
        tone: "pos",
      },
    ],
    sampleRows: [
      {
        en: "Sample Catalyst: EXMP reports earnings in 2d — 14.2% sample portfolio weight.",
        zh: "示例催化：EXMP 距财报 2 天 — 示例组合权重 14.2%。",
      },
    ],
  },

  institutional_audit_full: {
    key: "institutional_audit_full",
    badgeEn: "MEMBER AUDIT",
    badgeZh: "会员完整解读",
    sampleTagEn: "SAMPLE PREVIEW · ILLUSTRATIVE DATA",
    sampleTagZh: "示例预览 · 仅作展示",
    titleEn: "Unlock Full Institutional 13F Audit & AI Conviction Brief",
    titleZh: "解锁机构 13F 完整审计全文与 AI 持仓简报",
    valuePropEn:
      "Read the full structured conviction, quarter-over-quarter shift breakdown, factor tilt analysis, and AI Institutional Brief for 8,500+ SEC 13F filers.",
    valuePropZh:
      "查看 8,500+ 家 SEC 13F 机构的完整集中度拆解、季度调仓全文、因子风格画像与 AI 深度持仓简报。",
    ctaEn: "Unlock Full 13F Audits",
    ctaZh: "开通会员解锁 13F 全文",
    sampleMetrics: [
      {
        labelEn: "Sample Top-5 Weight",
        labelZh: "示例前五大权重",
        value: "64.2% Concentrated",
        tone: "pos",
      },
      {
        labelEn: "Sample QoQ Rotation",
        labelZh: "示例季度换手",
        value: "+3 New · -2 Exits",
        tone: "warn",
      },
      {
        labelEn: "Sample Quality Tilt",
        labelZh: "示例质量因子",
        value: "18.4x P/E · 29% ROE",
        tone: "pos",
      },
    ],
    sampleRows: [
      {
        en: "Sample Audit Text: Top-5 positions account for 64.2% of disclosed equity value with net additions concentrated in cash-generative compounders.",
        zh: "示例审计全文：前五大重仓占披露美股总市值的 64.2%，本季净加仓集中于高现金流复利标的。",
      },
      {
        en: "Sample AI Brief: Weighted ROE of 29.1% and beta of 0.88 indicate a defensive quality book despite a 45-day SEC reporting lag.",
        zh: "示例 AI 简报：加权 ROE 29.1%、Beta 0.88，在 45 天 SEC 披露滞后窗口下仍呈现稳健高质量风格。",
      },
    ],
  },

  institutions_13f: {
    key: "institutions_13f",
    badgeEn: "MEMBER ONLY",
    badgeZh: "会员专属",
    sampleTagEn: "SAMPLE PREVIEW · ILLUSTRATIVE DATA",
    sampleTagZh: "示例预览 · 仅作展示",
    titleEn: "Unlock Institutional 13F Holdings",
    titleZh: "解锁机构 13F 持仓",
    valuePropEn:
      "See what large funds bought, added, trimmed, or exited last quarter, with position weights and quarter-over-quarter changes. 13F filings are quarterly and disclosed with a lag, and the page shows that lag plainly.",
    valuePropZh:
      "看大基金上个季度买了什么、加了什么、减了什么、退出了什么，仓位权重和季度变化都列清楚。13F 是季度披露、存在滞后，页面会把滞后天数写明。",
    ctaEn: "Unlock with Membership",
    ctaZh: "开通会员解锁",
    sampleMetrics: [
      { labelEn: "Sample Top-5 Weight", labelZh: "示例前五大权重", value: "61.4%", tone: "pos" },
      { labelEn: "Sample New Buys", labelZh: "示例新建仓", value: "3", tone: "pos" },
      { labelEn: "Sample Exits", labelZh: "示例清仓退出", value: "2", tone: "warn" },
    ],
    sampleRows: [
      {
        en: "Sample: top holding is 33.5% of disclosed equity value, added 4.1% this quarter.",
        zh: "示例：第一大持仓占披露市值 33.5%，本季加仓 4.1%。",
      },
    ],
  },

  investor_research: {
    key: "investor_research",
    badgeEn: "MEMBER ONLY",
    badgeZh: "会员专属",
    sampleTagEn: "SAMPLE PREVIEW · ILLUSTRATIVE DATA",
    sampleTagZh: "示例预览 · 仅作展示",
    titleEn: "Unlock Stock Research",
    titleZh: "解锁个股研究",
    valuePropEn:
      "One page per stock: composite rating, up to 20 years of financials, valuation bands, analyst targets, insider trades, and who owns it in 13F filings.",
    valuePropZh:
      "一只股票一页看全：综合评级、最多 20 年财报、估值区间、华尔街目标价、内部人交易，还有哪些机构在 13F 里持有它。",
    ctaEn: "Unlock with Membership",
    ctaZh: "开通会员解锁",
    sampleMetrics: [
      { labelEn: "Sample Rating", labelZh: "示例评级", value: "73 / 100", tone: "pos" },
      { labelEn: "Sample Valuation", labelZh: "示例估值分位", value: "P/E 62nd pct", tone: "warn" },
      { labelEn: "Sample Analyst Target", labelZh: "示例目标价中枢", value: "+12% vs price", tone: "pos" },
    ],
    sampleRows: [
      {
        en: "Sample: revenue grew 5 years straight, free cash flow positive, insiders net sellers this quarter.",
        zh: "示例：营收连续 5 年增长，自由现金流为正，本季内部人净卖出。",
      },
    ],
  },

  alerts_quota: {
    key: "alerts_quota",
    badgeEn: "FREE QUOTA REACHED",
    badgeZh: "免费额度已满",
    sampleTagEn: "SAMPLE PREVIEW · UNLIMITED MEMBER ALERTS",
    sampleTagZh: "示例预览 · 会员无限预警",
    titleEn: "Unlock Unlimited Non-Expiring Alerts",
    titleZh: "解锁无限条永不过期预警",
    valuePropEn:
      "Free accounts include 3 active alerts. Upgrade to monitor unlimited price, IV/volatility, earnings, valuation, and 20D breakout rules simultaneously.",
    valuePropZh:
      "免费账户含 3 条活跃预警。开通会员可同时监控无限条价格、波动率、财报、估值与 20 日突破规则。",
    ctaEn: "Upgrade for Unlimited Alerts",
    ctaZh: "升级解锁无限预警",
    sampleMetrics: [
      {
        labelEn: "Sample Alert #4",
        labelZh: "示例预警 #4",
        value: "EXMP · IV > 55%",
        tone: "warn",
      },
      {
        labelEn: "Sample Alert #5",
        labelZh: "示例预警 #5",
        value: "DEMO · Earnings <= 7d",
        tone: "pos",
      },
      {
        labelEn: "Sample Alert #6",
        labelZh: "示例预警 #6",
        value: "TEST · 20D Breakout",
        tone: "pos",
      },
    ],
    sampleRows: [
      {
        en: "Sample Rule: Non-expiring alerts stay armed across sessions with 24h snooze and instant re-arm.",
        zh: "示例规则：永不过期预警跨交易日持续值守，支持 24 小时免打扰与一键重新布防。",
      },
    ],
  },
});

/** Routes that require membership. Visitors see the gold-lock preview only. */
export const MEMBER_GATED_ROUTES = Object.freeze({
  institutions: "institutions_13f",
  investor: "investor_research",
});

export function memberLockSurfaceForRoute(route) {
  return MEMBER_GATED_ROUTES[String(route || "").toLowerCase()] || null;
}

export function isRouteMemberGated(route) {
  return memberLockSurfaceForRoute(route) !== null;
}

export function isMemberFeatureUnlocked(user, serverEntitlement = null, nowMs = Date.now()) {
  return hasActiveTerminalAccess(user, serverEntitlement, nowMs);
}

export function getAlertQuotaStatus(alerts = [], user = null, serverEntitlement = null, nowMs = Date.now()) {
  const list = Array.isArray(alerts) ? alerts : [];
  const unlocked = isMemberFeatureUnlocked(user, serverEntitlement, nowMs);
  const activeCount = list.filter((a) => a && a.is_active !== false).length;
  const totalCount = list.length;
  if (unlocked) {
    return {
      unlocked: true,
      limit: Infinity,
      activeCount,
      totalCount,
      remaining: Infinity,
      exceeded: false,
      lockedCount: 0,
    };
  }
  const remaining = Math.max(0, FREE_ALERT_QUOTA - activeCount);
  const lockedCount = Math.max(0, activeCount - FREE_ALERT_QUOTA);
  return {
    unlocked: false,
    limit: FREE_ALERT_QUOTA,
    activeCount,
    totalCount,
    remaining,
    exceeded: activeCount >= FREE_ALERT_QUOTA,
    lockedCount,
  };
}

export function getMemberLockSpec(surfaceKey, lang = "en") {
  const spec = MEMBER_LOCK_SURFACES[surfaceKey] || MEMBER_LOCK_SURFACES.coach_deep_audit;
  const isZh = lang === "zh";
  return {
    key: spec.key,
    badge: isZh ? spec.badgeZh : spec.badgeEn,
    sampleTag: isZh ? spec.sampleTagZh : spec.sampleTagEn,
    title: isZh ? spec.titleZh : spec.titleEn,
    valueProp: isZh ? spec.valuePropZh : spec.valuePropEn,
    ctaLabel: isZh ? spec.ctaZh : spec.ctaEn,
    sampleMetrics: spec.sampleMetrics.map((m) => ({
      label: isZh ? m.labelZh : m.labelEn,
      value: m.value,
      tone: m.tone,
    })),
    sampleRows: spec.sampleRows.map((r) => (isZh ? r.zh : r.en)),
  };
}

export function renderGoldLockBadgeHtml(lang = "en", { compact = false } = {}) {
  const isZh = lang === "zh";
  const label = isZh ? "会员" : "Member";
  if (compact) {
    return `<span class="gold-lock-tab-badge" aria-label="${escapeHtml(label)}" title="${escapeHtml(
      isZh ? "会员专属功能" : "Member-only feature"
    )}"><svg class="icon-12" aria-hidden="true"><use href="#ic-lock"></use></svg></span>`;
  }
  return `<span class="gold-lock-badge"><svg class="icon-12" aria-hidden="true"><use href="#ic-lock"></use></svg><span>${escapeHtml(
    isZh ? "会员专属" : "MEMBER"
  )}</span></span>`;
}

export function renderGoldLockCardHtml(
  surfaceKey,
  { lang = "en", ctaHref = "./membership", compact = false } = {}
) {
  const spec = getMemberLockSpec(surfaceKey, lang);
  const safeHref = escapeHtml(String(ctaHref || "./membership"));
  const metricsHtml = spec.sampleMetrics
    .map((m) => {
      const valCls =
        m.tone === "pos" ? "positive" : m.tone === "neg" ? "negative" : "";
      return `
        <div class="gold-lock-sample-kpi">
          <span>${escapeHtml(m.label)}</span>
          <strong class="mono-val ${valCls}">${escapeHtml(m.value)}</strong>
        </div>`;
    })
    .join("");
  const rowsHtml = spec.sampleRows
    .map((line) => `<div class="gold-lock-sample-row">${escapeHtml(line)}</div>`)
    .join("");

  return `
    <div class="gold-lock-surface${compact ? " compact" : ""}" data-lock-surface="${escapeHtml(
      spec.key
    )}">
      <div class="gold-lock-preview-blur" aria-hidden="true">
        <div class="gold-lock-sample-grid">${metricsHtml}</div>
        <div class="gold-lock-sample-rows">${rowsHtml}</div>
      </div>
      <div class="gold-lock-overlay" role="region" aria-label="${escapeHtml(spec.title)}">
        <div class="gold-lock-pills">
          <span class="gold-lock-badge">
            <svg class="icon-13" aria-hidden="true"><use href="#ic-lock"></use></svg>
            <span>${escapeHtml(spec.badge)}</span>
          </span>
          <span class="gold-lock-sample-pill">${escapeHtml(spec.sampleTag)}</span>
        </div>
        <h3 class="gold-lock-title">${escapeHtml(spec.title)}</h3>
        <p class="gold-lock-desc">${escapeHtml(spec.valueProp)}</p>
        <a href="${safeHref}" class="btn-gold-unlock" data-route="membership">
          <svg class="icon-14" aria-hidden="true"><use href="#ic-unlock"></use></svg>
          <span>${escapeHtml(spec.ctaLabel)}</span>
        </a>
      </div>
    </div>
  `;
}
