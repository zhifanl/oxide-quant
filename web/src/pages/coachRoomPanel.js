/**
 * Trade Coach -> "Room Tracker (TFSA / RRSP / FHSA)" sub-tab.
 *
 * Tracks Canadian registered account contribution room using the pure
 * deterministic engine in services/roomTracker.js. Supports CRA My Account /
 * NOA overrides or formula estimation, contribution & withdrawal logging,
 * over-contribution penalty alerts, synced-trade activity reminders, and CSV export.
 */

import {
  buildRoomCsv,
  computeAllRooms,
  defaultRoomTrackerConfig,
  getEffectiveTaxYear,
  ROOM_ACCOUNT_TYPES,
  validateRoomEntry,
} from "../services/roomTracker.js";
import { saveJsonStorage, state } from "../store.js";
import { downloadFile, escapeHtml, fmtUsd, showToast } from "../utils/format.js";
import { t } from "../utils/i18n.js";

const CFG_STORAGE_KEY = "oxide_room_tracker_cfg_v1";
const ENTRIES_STORAGE_KEY = "oxide_room_tracker_entries_v1";

export function fmtCad(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  return fmtUsd(n).replace(/\$/g, "C$");
}

function statusBadge(status) {
  if (status === "over_limit") return { text: t("OVER LIMIT", "已超额"), cls: "badge-fail" };
  if (status === "near_limit") return { text: t("NEAR LIMIT", "接近上限"), cls: "badge-warn" };
  if (status === "not_opened") return { text: t("NOT OPENED", "未开户"), cls: "" };
  return { text: t("OK", "正常"), cls: "badge-pass" };
}

function barColorForStatus(status) {
  if (status === "over_limit") return "var(--neg-color)";
  if (status === "near_limit") return "var(--warn-color)";
  return "var(--pos-color)";
}

export function formatRoomAlert(alert) {
  if (!alert) return "";
  switch (alert.code) {
    case "tfsa_over_limit":
      return t(
        `TFSA over-contribution of ${fmtCad(alert.amount)} — CRA penalty is 1%/month (${fmtCad(alert.monthlyPenalty)}/mo, Form RC243). Withdraw the excess promptly.`,
        `TFSA 已超额供款 ${fmtCad(alert.amount)} — CRA 罚金为每月 1%（约 ${fmtCad(alert.monthlyPenalty)}/月，需申报 RC243）。建议尽快取出超额部分。`
      );
    case "tfsa_near_limit":
      return t(
        `TFSA is near its annual ceiling — only ${fmtCad(alert.remaining)} remaining.`,
        `TFSA 接近额度上限 — 仅剩 ${fmtCad(alert.remaining)} 可供款。`
      );
    case "tfsa_withdrawal_next_year":
      return t(
        `TFSA withdrawal of ${fmtCad(alert.amount)} this year does NOT restore room until Jan 1, ${alert.restoreYear}. Avoid re-contributing it this calendar year.`,
        `今年从 TFSA 取出的 ${fmtCad(alert.amount)} 要到 ${alert.restoreYear} 年 1 月 1 日才会恢复额度，请勿在同一年内重复存回。`
      );
    case "rrsp_over_limit":
      return t(
        `RRSP excess of ${fmtCad(alert.amount)} above the C$2,000 lifetime cushion — CRA penalty is 1%/month (${fmtCad(alert.monthlyPenalty)}/mo, Form T1-OVP).`,
        `RRSP 超出 C$2,000 终身缓冲额度 ${fmtCad(alert.amount)} — CRA 罚金为每月 1%（约 ${fmtCad(alert.monthlyPenalty)}/月，需申报 T1-OVP）。`
      );
    case "rrsp_in_buffer":
      return t(
        `RRSP is ${fmtCad(alert.amount)} over the deduction limit (within the C$2,000 lifetime cushion: no 1% penalty, but excess is not tax-deductible).`,
        `RRSP 超出抵税额度 ${fmtCad(alert.amount)}（尚在 C$2,000 终身缓冲内：暂无 1% 罚金，但超额部分不可抵税）。`
      );
    case "rrsp_near_limit":
      return t(
        `RRSP is near its deduction limit — ${fmtCad(alert.remaining)} remaining.`,
        `RRSP 接近抵税上限 — 仅剩 ${fmtCad(alert.remaining)}。`
      );
    case "fhsa_over_limit":
      return t(
        `FHSA over-contribution of ${fmtCad(alert.amount)} — CRA penalty is 1%/month (${fmtCad(alert.monthlyPenalty)}/mo, Form RC728; no C$2,000 cushion).`,
        `FHSA 已超额供款 ${fmtCad(alert.amount)} — CRA 罚金为每月 1%（约 ${fmtCad(alert.monthlyPenalty)}/月，无缓冲额度，需申报 RC728）。`
      );
    case "fhsa_near_limit":
      return t(
        `FHSA is near this year's limit — ${fmtCad(alert.remaining)} remaining.`,
        `FHSA 接近本年度上限 — 仅剩 ${fmtCad(alert.remaining)}。`
      );
    case "synced_buys_unlogged":
      return t(
        `${alert.account.toUpperCase()} shows ${alert.buyCount} synced buy fill(s) (~${fmtCad(alert.buyVolume)}) in Trade Coach with C$0.00 logged contributions. If funded by new deposits, log them below.`,
        `交易教练中检测到 ${alert.account.toUpperCase()} 有 ${alert.buyCount} 笔买入成交（约 ${fmtCad(alert.buyVolume)}），但尚未记录供款。若来自新入金，请在下方补录。`
      );
    default:
      return String(alert.code || "");
  }
}

export function mountCoachRoomPanel(container) {
  let entryFilter = "all";

  function ensureInitialized() {
    const curYear = new Date().getFullYear();
    if (!state.roomTrackerConfig || typeof state.roomTrackerConfig !== "object") {
      state.roomTrackerConfig = defaultRoomTrackerConfig(curYear);
    }
    if (!Array.isArray(state.roomTrackerEntries)) {
      state.roomTrackerEntries = [];
    }
    if (!state.roomTrackerYear) {
      state.roomTrackerYear = curYear;
    }
  }

  function persistConfig() {
    saveJsonStorage(CFG_STORAGE_KEY, state.roomTrackerConfig);
  }

  function persistEntries() {
    saveJsonStorage(ENTRIES_STORAGE_KEY, state.roomTrackerEntries);
  }

  function renderAccountCard(acc, data) {
    const badge = statusBadge(data.status);
    const pct = Math.max(0, Math.min(100, Number(data.utilizationPct) || 0));
    const barColor = barColorForStatus(data.status);

    let title = "TFSA";
    let subtitle = t("Tax-Free Savings Account", "免税储蓄账户 (CELI)");
    let metaLines = [];

    if (acc === "tfsa") {
      metaLines = [
        `${t("Annual limit", "年度新增额度")}: ${fmtCad(data.annualLimit)}`,
        data.mode === "cra_override"
          ? t("Baseline: CRA My Account Jan 1 override", "基准：CRA My Account 年初额度")
          : t(`Estimated from ${data.eligibilityStartYear || "—"} (18+ & resident)`, `按 ${data.eligibilityStartYear || "—"} 年起（满18岁且税务居民）估算`),
      ];
      if (data.nextYearRestoredRoom > 0) {
        metaLines.push(
          t(
            `Restored Jan 1, ${data.taxYear + 1}: +${fmtCad(data.nextYearRestoredRoom)}`,
            `${data.taxYear + 1} 年 1 月 1 日恢复额度：+${fmtCad(data.nextYearRestoredRoom)}`
          )
        );
      }
      if (data.excessAmount > 0) {
        metaLines.push(
          t(
            `Excess: ${fmtCad(data.excessAmount)} · Est. penalty ${fmtCad(data.monthlyPenalty)}/mo`,
            `超额：${fmtCad(data.excessAmount)} · 预估罚金 ${fmtCad(data.monthlyPenalty)}/月`
          )
        );
      }
    } else if (acc === "rrsp") {
      title = "RRSP";
      subtitle = t("Registered Retirement Savings Plan", "注册退休储蓄计划 (REER)");
      metaLines = [
        `${t("CRA annual cap", "CRA 年度上限")}: ${fmtCad(data.annualMax)}`,
        `${t("First-60-days deadline", "前60天供款截止日")}: ${data.first60DaysDeadline || "—"}`,
      ];
      if (data.first60DaysContributed > 0) {
        metaLines.push(
          t(
            `Includes ${fmtCad(data.first60DaysContributed)} first-60-days contribution`,
            `含前60天供款 ${fmtCad(data.first60DaysContributed)}`
          )
        );
      }
      if (data.bufferUsed > 0) {
        metaLines.push(
          t(
            `C$2,000 cushion used: ${fmtCad(data.bufferUsed)}${data.excessAmount > 0 ? ` · Penalty ${fmtCad(data.monthlyPenalty)}/mo` : ""}`,
            `已用 C$2,000 缓冲：${fmtCad(data.bufferUsed)}${data.excessAmount > 0 ? ` · 罚金 ${fmtCad(data.monthlyPenalty)}/月` : ""}`
          )
        );
      }
    } else {
      title = "FHSA";
      subtitle = t("First Home Savings Account", "首套房储蓄账户 (CELIAPP)");
      if (data.status === "not_opened") {
        metaLines = [
          t("Room starts accruing the year you open an FHSA (2023+).", "FHSA 额度从实际开户年份起算（2023 年及以后）。"),
          t("Set Opened Year below if you have an active FHSA.", "如已开户，请在下方「额度参数设置」填写开户年份。"),
        ];
      } else {
        metaLines = [
          `${t("Opened", "开户年份")}: ${data.openedYear} · ${t("Close by", "最晚关闭")}: ${data.closureYear}`,
          `${t("Carryforward", "结转额度")}: ${fmtCad(data.carryforwardRoom)} · ${t("Lifetime used", "终身已用")}: ${fmtCad(data.lifetimeContributed)} / ${fmtCad(data.lifetimeLimit)}`,
        ];
        if (data.excessAmount > 0) {
          metaLines.push(
            t(
              `Excess: ${fmtCad(data.excessAmount)} · Est. penalty ${fmtCad(data.monthlyPenalty)}/mo`,
              `超额：${fmtCad(data.excessAmount)} · 预估罚金 ${fmtCad(data.monthlyPenalty)}/月`
            )
          );
        }
      }
    }

    const remTone =
      data.status === "over_limit"
        ? "negative"
        : data.status === "near_limit"
        ? ""
        : data.remainingRoom > 0
        ? "positive"
        : "";

    return `
      <div class="surface-card room-card" data-room-acct="${acc}">
        <div class="room-card-top">
          <div>
            <strong class="room-card-title">${title}</strong>
            <span class="room-card-sub">${escapeHtml(subtitle)}</span>
          </div>
          <span class="badge ${badge.cls}">${escapeHtml(badge.text)}</span>
        </div>

        <div class="room-card-kpi">
          <span class="kpi-label">${escapeHtml(t("Remaining Room", "剩余可用额度"))}</span>
          <div class="kpi-value mono-val ${remTone}">${
            data.status === "not_opened" ? "—" : escapeHtml(fmtCad(data.remainingRoom))
          }</div>
        </div>

        <div class="fg-bar" style="height:6px;">
          <div class="fg-bar-fill" style="width:${pct.toFixed(0)}%;background:${barColor};"></div>
        </div>
        <div class="room-progress-meta mono-val">
          <span>${escapeHtml(t("Contributed", "已供款"))}: ${escapeHtml(fmtCad(data.contributedThisYear))}</span>
          <span>${escapeHtml(t("Available", "总额度"))}: ${escapeHtml(fmtCad(data.availableRoom))} (${pct.toFixed(0)}%)</span>
        </div>

        <ul class="room-meta-list">
          ${metaLines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}
        </ul>
      </div>
    `;
  }

  function render() {
    ensureInitialized();
    const cfg = state.roomTrackerConfig;
    const entries = state.roomTrackerEntries;
    const taxYear = state.roomTrackerYear;
    const report = computeAllRooms(
      cfg,
      entries,
      state.syncedTrades || [],
      taxYear,
      state.taxAccountTypes || {}
    );

    const years = [2026, 2025, 2024, 2023];
    if (!years.includes(taxYear)) years.unshift(taxYear);

    const filteredEntries = entries
      .filter((e) => {
        if (entryFilter !== "all" && e.account !== entryFilter) return false;
        const effYear = getEffectiveTaxYear(e);
        return effYear === taxYear || String(e.date || "").startsWith(String(taxYear));
      })
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

    const alertsHtml = report.alerts.length
      ? `<div class="room-alerts-stack">
          ${report.alerts
            .map(
              (a) => `<div class="room-alert-banner sev-${escapeHtml(a.severity)}">
                <span class="badge ${
                  a.severity === "critical" ? "badge-fail" : a.severity === "warn" ? "badge-warn" : ""
                }">${escapeHtml(a.account.toUpperCase())}</span>
                <span>${escapeHtml(formatRoomAlert(a))}</span>
              </div>`
            )
            .join("")}
        </div>`
      : "";

    const tradeHintRows = ROOM_ACCOUNT_TYPES.map((acc) => ({ acc, ...report.tradeHints[acc] })).filter(
      (x) => x.buyCount > 0
    );

    container.innerHTML = `
      <div class="info-callout tax-disclaimer">
        ${escapeHtml(
          t(
            "Calculation aid, not tax or financial advice. Official TFSA, RRSP, and FHSA limits are maintained by the Canada Revenue Agency — always confirm your exact contribution room in CRA My Account or your latest Notice of Assessment before depositing.",
            "本页面仅为额度计算辅助工具，不构成税务或理财建议。TFSA、RRSP 与 FHSA 的官方额度以加拿大税务局（CRA）为准——供款前请务必登录 CRA My Account 或核对最新 Notice of Assessment。"
          )
        )}
      </div>

      <div class="surface-card">
        <div class="card-header">
          <div>
            <div class="route-breadcrumb">${escapeHtml(t("CANADIAN REGISTERED ACCOUNTS · CRA RULES", "加拿大注册账户 · CRA 额度规则"))}</div>
            <h2 class="card-title">${escapeHtml(t("Contribution Room Tracker (TFSA / RRSP / FHSA)", "注册账户供款额度追踪（TFSA / RRSP / FHSA）"))}</h2>
            <span class="card-subtitle">${escapeHtml(
              t(
                "Track remaining room, next-year TFSA withdrawal restoration, RRSP first-60-days deadlines, FHSA carryforward & over-contribution penalties",
                "实时追踪剩余额度、TFSA 取款次年恢复、RRSP 前60天供款截止日、FHSA 结转上限与超额罚金预警"
              )
            )}</span>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <select id="room-year-select" class="select-input" aria-label="${escapeHtml(t("Tax year", "纳税年度"))}">
              ${years.map((y) => `<option value="${escapeHtml(y)}" ${y === taxYear ? "selected" : ""}>${escapeHtml(y)}</option>`).join("")}
            </select>
            <button type="button" class="btn-outline compact" id="btn-room-export">${escapeHtml(t("Export CSV", "导出 CSV"))}</button>
          </div>
        </div>
        <div class="kpi-grid four-col" style="padding:12px 15px;">
          <div class="kpi-card">
            <span class="kpi-label">${escapeHtml(t("Total Remaining Room", "合计剩余额度"))}</span>
            <div class="kpi-value positive">${escapeHtml(fmtCad(report.totals.totalRemainingRoom))}</div>
            <div class="kpi-sub">${escapeHtml(t(`Across active accounts in ${taxYear}`, `${taxYear} 年活跃注册账户合计`))}</div>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">${escapeHtml(t("Contributed This Year", "本年度已供款"))}</span>
            <div class="kpi-value">${escapeHtml(fmtCad(report.totals.totalContributedThisYear))}</div>
            <div class="kpi-sub">${escapeHtml(t(`Of ${fmtCad(report.totals.totalAvailableRoom)} available`, `总额度 ${fmtCad(report.totals.totalAvailableRoom)}`))}</div>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">${escapeHtml(t("Over-Contribution Excess", "超额供款金额"))}</span>
            <div class="kpi-value ${report.totals.totalExcess > 0 ? "negative" : ""}">${escapeHtml(fmtCad(report.totals.totalExcess))}</div>
            <div class="kpi-sub">${
              report.totals.overLimitAccounts.length
                ? escapeHtml(t(`Action needed: ${report.totals.overLimitAccounts.map((a) => a.toUpperCase()).join(", ")}`, `需处理：${report.totals.overLimitAccounts.map((a) => a.toUpperCase()).join("、")}`))
                : escapeHtml(t("Zero taxable excess", "无应罚超额"))
            }</div>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">${escapeHtml(t("Est. Monthly CRA Penalty", "预估每月 CRA 罚金"))}</span>
            <div class="kpi-value ${report.totals.totalMonthlyPenalty > 0 ? "negative" : ""}">${escapeHtml(fmtCad(report.totals.totalMonthlyPenalty))}</div>
            <div class="kpi-sub">${escapeHtml(t("1% / month on taxable excess", "应罚超额部分按 1%/月 计算"))}</div>
          </div>
        </div>
      </div>

      ${alertsHtml}

      <div class="room-cards-grid">
        ${renderAccountCard("tfsa", report.tfsa)}
        ${renderAccountCard("rrsp", report.rrsp)}
        ${renderAccountCard("fhsa", report.fhsa)}
      </div>

      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(t("Log Contribution or Withdrawal", "记录供款或取款"))}</h2>
            <span class="card-subtitle">${escapeHtml(
              t("Stored locally in your browser · Updates all room balances and penalty alerts immediately", "保存在本地浏览器 · 实时更新各账户剩余额度与超额预警")
            )}</span>
          </div>
        </div>
        <form id="room-entry-form" class="room-entry-form">
          <div class="room-form-grid">
            <div class="form-field">
              <label for="rm-account">${escapeHtml(t("Account", "账户"))}</label>
              <select id="rm-account" class="select-input">
                <option value="tfsa">TFSA</option>
                <option value="rrsp">RRSP</option>
                <option value="fhsa">FHSA</option>
              </select>
            </div>
            <div class="form-field">
              <label for="rm-type">${escapeHtml(t("Type", "类型"))}</label>
              <select id="rm-type" class="select-input">
                <option value="contribution">${escapeHtml(t("Contribution", "供款"))}</option>
                <option value="withdrawal">${escapeHtml(t("Withdrawal", "取款"))}</option>
              </select>
            </div>
            <div class="form-field">
              <label for="rm-date">${escapeHtml(t("Date", "日期"))}</label>
              <input id="rm-date" type="date" class="text-input mono-val" value="${escapeHtml(taxYear)}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}" required />
            </div>
            <div class="form-field">
              <label for="rm-amount">${escapeHtml(t("Amount (CAD)", "金额（加元）"))}</label>
              <input id="rm-amount" type="number" step="0.01" min="0.01" class="text-input mono-val" placeholder="1000.00" required />
            </div>
            <div class="form-field">
              <label for="rm-note">${escapeHtml(t("Note (Optional)", "备注（可选）"))}</label>
              <input id="rm-note" type="text" class="text-input" placeholder="${escapeHtml(t("e.g. Wealthsimple deposit", "如：Wealthsimple 入金"))}" maxlength="120" />
            </div>
            <div class="form-field" style="justify-content:flex-end;">
              <button type="submit" class="btn-primary compact">${escapeHtml(t("Add Entry", "添加记录"))}</button>
            </div>
          </div>
          <label class="room-checkbox-row" id="rm-first60-wrap" style="display:none;">
            <input type="checkbox" id="rm-first60" />
            <span>${escapeHtml(t("RRSP first-60-days contribution (count toward prior tax year)", "RRSP 前 60 天供款（计入上一纳税年度）"))}</span>
          </label>
        </form>
      </div>

      <div class="surface-card">
        <div class="card-header" style="flex-wrap:wrap;gap:10px;">
          <div>
            <h2 class="card-title">${escapeHtml(t(`Activity Ledger (${taxYear})`, `${taxYear} 年供款与取款记录`))}</h2>
            <span class="card-subtitle">${escapeHtml(t(`${filteredEntries.length} entry(s) shown`, `当前显示 ${filteredEntries.length} 条记录`))}</span>
          </div>
          <div class="seg-control compact" id="room-entry-filter">
            ${[
              ["all", t("All", "全部")],
              ["tfsa", "TFSA"],
              ["rrsp", "RRSP"],
              ["fhsa", "FHSA"],
            ]
              .map(
                ([k, lbl]) =>
                  `<button type="button" class="seg-item ${entryFilter === k ? "active" : ""}" data-rfilter="${k}">${escapeHtml(lbl)}</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="table-scroll compact">
          <table class="quant-table">
            <thead>
              <tr>
                <th>${escapeHtml(t("Date", "日期"))}</th>
                <th>${escapeHtml(t("Account", "账户"))}</th>
                <th>${escapeHtml(t("Type", "类型"))}</th>
                <th class="num-col">${escapeHtml(t("Amount (CAD)", "金额（加元）"))}</th>
                <th>${escapeHtml(t("Note", "备注"))}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${
                filteredEntries.length
                  ? filteredEntries
                      .map(
                        (e) => `<tr>
                          <td class="mono-val">${escapeHtml(e.date)}</td>
                          <td class="mono-val" style="font-weight:700">${escapeHtml(e.account.toUpperCase())}</td>
                          <td><span class="badge ${e.type === "contribution" ? "badge-pass" : "badge-warn"}">${escapeHtml(
                            e.type === "contribution" ? t("Contribution", "供款") : t("Withdrawal", "取款")
                          )}</span>${
                            e.forPriorTaxYear
                              ? ` <span class="pill-tag">${escapeHtml(t("First 60d", "前60天"))}</span>`
                              : ""
                          }</td>
                          <td class="num-col mono-val" style="font-weight:600">${escapeHtml(fmtCad(e.amount))}</td>
                          <td style="font-size:12px;color:var(--text-secondary)">${escapeHtml(e.note || "—")}</td>
                          <td><button type="button" class="icon-btn xs btn-rm-del" data-entry-id="${escapeHtml(e.id)}" title="${escapeHtml(t("Delete entry", "删除记录"))}"><svg class="icon-13"><use href="#ic-trash"></use></svg></button></td>
                        </tr>`
                      )
                      .join("")
                  : `<tr><td colspan="6" class="empty-cell">${escapeHtml(t("No contributions or withdrawals logged for this year yet.", "本年度尚未记录供款或取款。"))}</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>

      <details class="oxide-disclosure" open>
        <summary class="oxide-disclosure-summary">
          <span>${escapeHtml(t("CRA Room Profile & Baseline Settings", "CRA 额度基准参数设置"))}</span>
          <span class="card-subtitle">${escapeHtml(t("Enter CRA My Account / NOA numbers for exact tracking, or estimate from income & birth year", "填写 CRA My Account / NOA 精确数字，或按收入与出生年份自动估算"))}</span>
        </summary>
        <div class="oxide-disclosure-body">
          <form id="room-profile-form" class="room-profile-grid">
            <div class="surface-card room-profile-box">
              <strong>TFSA</strong>
              <div class="form-field">
                <label for="rp-tfsa-override">${escapeHtml(t(`CRA Jan 1, ${taxYear} Room Override (CAD)`, `CRA ${taxYear} 年 1 月 1 日官方额度（优先）`))}</label>
                <input id="rp-tfsa-override" type="number" step="0.01" min="0" class="text-input mono-val" value="${escapeHtml(cfg.tfsa?.jan1RoomOverride ?? "")}" placeholder="${escapeHtml(t("Leave blank to estimate", "留空则按年份估算"))}" />
              </div>
              <div class="grid-2col">
                <div class="form-field">
                  <label for="rp-tfsa-birth">${escapeHtml(t("Birth Year", "出生年份"))}</label>
                  <input id="rp-tfsa-birth" type="number" min="1920" max="2015" class="text-input mono-val" value="${escapeHtml(cfg.tfsa?.birthYear ?? 1995)}" />
                </div>
                <div class="form-field">
                  <label for="rp-tfsa-res">${escapeHtml(t("CA Residency Year", "成为税务居民年份"))}</label>
                  <input id="rp-tfsa-res" type="number" min="1950" max="2030" class="text-input mono-val" value="${escapeHtml(cfg.tfsa?.residencyYear ?? 2018)}" />
                </div>
              </div>
              <div class="grid-2col">
                <div class="form-field">
                  <label for="rp-tfsa-pcon">${escapeHtml(t("Prior Lifetime Contributions", "往年累计供款"))}</label>
                  <input id="rp-tfsa-pcon" type="number" step="0.01" min="0" class="text-input mono-val" value="${escapeHtml(cfg.tfsa?.priorContributions ?? 0)}" />
                </div>
                <div class="form-field">
                  <label for="rp-tfsa-pwdr">${escapeHtml(t("Prior Lifetime Withdrawals", "往年累计取款"))}</label>
                  <input id="rp-tfsa-pwdr" type="number" step="0.01" min="0" class="text-input mono-val" value="${escapeHtml(cfg.tfsa?.priorWithdrawals ?? 0)}" />
                </div>
              </div>
            </div>

            <div class="surface-card room-profile-box">
              <strong>RRSP</strong>
              <div class="form-field">
                <label for="rp-rrsp-override">${escapeHtml(t(`CRA ${taxYear} NOA Deduction Limit (CAD)`, `CRA ${taxYear} 年 NOA 抵税额度（优先）`))}</label>
                <input id="rp-rrsp-override" type="number" step="0.01" min="0" class="text-input mono-val" value="${escapeHtml(cfg.rrsp?.noaDeductionLimitOverride ?? "")}" placeholder="${escapeHtml(t("Leave blank to estimate", "留空则按 18% 估算"))}" />
              </div>
              <div class="form-field">
                <label for="rp-rrsp-inc">${escapeHtml(t(`${taxYear - 1} Earned Income (18% rule)`, `${taxYear - 1} 年劳动收入（18% 规则）`))}</label>
                <input id="rp-rrsp-inc" type="number" step="100" min="0" class="text-input mono-val" value="${escapeHtml(cfg.rrsp?.priorYearEarnedIncome ?? 0)}" />
              </div>
              <div class="grid-2col">
                <div class="form-field">
                  <label for="rp-rrsp-pa">${escapeHtml(t("Pension Adjustment (PA)", "养老金调整额 (PA)"))}</label>
                  <input id="rp-rrsp-pa" type="number" step="0.01" min="0" class="text-input mono-val" value="${escapeHtml(cfg.rrsp?.pensionAdjustment ?? 0)}" />
                </div>
                <div class="form-field">
                  <label for="rp-rrsp-cf">${escapeHtml(t("Unused Carryforward", "往年结转额度"))}</label>
                  <input id="rp-rrsp-cf" type="number" step="0.01" min="0" class="text-input mono-val" value="${escapeHtml(cfg.rrsp?.unusedCarryforward ?? 0)}" />
                </div>
              </div>
            </div>

            <div class="surface-card room-profile-box">
              <strong>FHSA</strong>
              <div class="form-field">
                <label for="rp-fhsa-open">${escapeHtml(t("Year FHSA Opened (2023+)", "FHSA 开户年份（2023+）"))}</label>
                <input id="rp-fhsa-open" type="number" min="2023" max="2035" class="text-input mono-val" value="${escapeHtml(cfg.fhsa?.openedYear ?? "")}" placeholder="${escapeHtml(t("Not opened yet", "尚未开户"))}" />
              </div>
              <div class="form-field">
                <label for="rp-fhsa-pcon">${escapeHtml(t("Prior Years Total Contributions", "往年累计供款"))}</label>
                <input id="rp-fhsa-pcon" type="number" step="0.01" min="0" class="text-input mono-val" value="${escapeHtml(cfg.fhsa?.priorContributions ?? 0)}" />
              </div>
              <div class="form-field">
                <label for="rp-fhsa-cf">${escapeHtml(t("CRA Carryforward Override (max C$8,000)", "CRA 结转额度覆盖（上限 C$8,000）"))}</label>
                <input id="rp-fhsa-cf" type="number" step="0.01" min="0" max="8000" class="text-input mono-val" value="${escapeHtml(cfg.fhsa?.priorYearCarryforwardOverride ?? "")}" placeholder="${escapeHtml(t("Auto-calculated", "自动计算"))}" />
              </div>
            </div>

            <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn-outline compact" id="btn-room-reset-cfg">${escapeHtml(t("Reset Defaults", "恢复默认"))}</button>
              <button type="submit" class="btn-primary compact">${escapeHtml(t("Save Profile & Recalculate", "保存并重新计算"))}</button>
            </div>
          </form>
        </div>
      </details>

      ${
        tradeHintRows.length
          ? `<div class="surface-card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">${escapeHtml(t(`Synced Registered-Account Buys (${taxYear})`, `${taxYear} 年已同步注册账户买入参考`))}</h2>
                  <span class="card-subtitle">${escapeHtml(
                    t(
                      "Reference only: buys inside an account may come from existing cash or dividends, not new deposits.",
                      "仅供参考：账户内买入可能来自原有现金或分红再投，不等同于新供款。"
                    )
                  )}</span>
                </div>
              </div>
              <div style="padding:10px 14px;display:flex;flex-direction:column;gap:6px;">
                ${tradeHintRows
                  .map(
                    (h) => `<div class="saved-wl-row">
                      <div class="saved-wl-meta">
                        <strong>${escapeHtml(h.acc.toUpperCase())} · ${escapeHtml(fmtCad(h.buyVolume))}</strong>
                        <span>${escapeHtml(t(`${h.buyCount} buy fill(s) · Accounts: ${h.accounts.join(", ") || "—"}`, `${h.buyCount} 笔买入 · 账户：${h.accounts.join("、") || "—"}`))}</span>
                      </div>
                      <span class="pill-tag">${escapeHtml(t("Reference", "参考"))}</span>
                    </div>`
                  )
                  .join("")}
              </div>
            </div>`
          : ""
      }
    `;

    // Bind controls
    container.querySelector("#room-year-select")?.addEventListener("change", (e) => {
      state.roomTrackerYear = Number(e.target.value) || new Date().getFullYear();
      render();
    });

    container.querySelector("#btn-room-export")?.addEventListener("click", () => {
      downloadFile(
        `oxidequant_room_tracker_${taxYear}.csv`,
        "text/csv;charset=utf-8",
        buildRoomCsv(report, entries)
      );
      showToast(t(`Exported ${taxYear} contribution room CSV`, `已导出 ${taxYear} 年额度追踪 CSV`), {
        tone: "success",
      });
    });

    const accSel = container.querySelector("#rm-account");
    const typeSel = container.querySelector("#rm-type");
    const first60Wrap = container.querySelector("#rm-first60-wrap");
    const syncFirst60Visibility = () => {
      if (!first60Wrap) return;
      first60Wrap.style.display =
        accSel?.value === "rrsp" && typeSel?.value === "contribution" ? "inline-flex" : "none";
    };
    accSel?.addEventListener("change", syncFirst60Visibility);
    typeSel?.addEventListener("change", syncFirst60Visibility);
    syncFirst60Visibility();

    container.querySelector("#room-entry-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const res = validateRoomEntry({
        account: accSel?.value,
        type: typeSel?.value,
        date: container.querySelector("#rm-date")?.value,
        amount: container.querySelector("#rm-amount")?.value,
        note: container.querySelector("#rm-note")?.value,
        forPriorTaxYear: container.querySelector("#rm-first60")?.checked,
      });
      if (!res.valid) {
        showToast(res.error, { tone: "error" });
        return;
      }
      state.roomTrackerEntries = [res.entry, ...state.roomTrackerEntries];
      persistEntries();
      showToast(
        t(
          `Logged ${res.entry.account.toUpperCase()} ${res.entry.type} (${fmtCad(res.entry.amount)})`,
          `已记录 ${res.entry.account.toUpperCase()} ${res.entry.type === "contribution" ? "供款" : "取款"} ${fmtCad(res.entry.amount)}`
        ),
        { tone: "success" }
      );
      render();
    });

    container.querySelectorAll("#room-entry-filter .seg-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        entryFilter = btn.dataset.rfilter || "all";
        render();
      });
    });

    container.querySelectorAll(".btn-rm-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.entryId;
        state.roomTrackerEntries = state.roomTrackerEntries.filter((x) => x.id !== id);
        persistEntries();
        showToast(t("Removed ledger entry", "已删除记录"), { tone: "info" });
        render();
      });
    });

    container.querySelector("#room-profile-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const rawOrNull = (sel) => {
        const v = (container.querySelector(sel)?.value ?? "").trim();
        return v === "" ? null : Number(v);
      };
      const numOrZero = (sel) => Number(container.querySelector(sel)?.value) || 0;

      state.roomTrackerConfig = {
        ...state.roomTrackerConfig,
        tfsa: {
          jan1RoomOverride: rawOrNull("#rp-tfsa-override"),
          birthYear: numOrZero("#rp-tfsa-birth") || 1995,
          residencyYear: numOrZero("#rp-tfsa-res") || 2018,
          priorContributions: numOrZero("#rp-tfsa-pcon"),
          priorWithdrawals: numOrZero("#rp-tfsa-pwdr"),
        },
        rrsp: {
          noaDeductionLimitOverride: rawOrNull("#rp-rrsp-override"),
          priorYearEarnedIncome: numOrZero("#rp-rrsp-inc"),
          pensionAdjustment: numOrZero("#rp-rrsp-pa"),
          unusedCarryforward: numOrZero("#rp-rrsp-cf"),
        },
        fhsa: {
          openedYear: rawOrNull("#rp-fhsa-open"),
          priorContributions: numOrZero("#rp-fhsa-pcon"),
          priorYearCarryforwardOverride: rawOrNull("#rp-fhsa-cf"),
        },
      };
      persistConfig();
      showToast(t("Saved contribution room profile", "已保存额度基准参数"), { tone: "success" });
      render();
    });

    container.querySelector("#btn-room-reset-cfg")?.addEventListener("click", () => {
      state.roomTrackerConfig = defaultRoomTrackerConfig(taxYear);
      persistConfig();
      showToast(t("Reset room profile to defaults", "已恢复默认参数"), { tone: "info" });
      render();
    });
  }

  return { render };
}
