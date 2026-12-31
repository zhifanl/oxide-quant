/**
 * Trade Coach -> "Tax (ACB)" sub-tab.
 *
 * Renders the Canadian capital-gains ledger computed by the Rust engine
 * (oxide-core::tax_canada): pooled ACB across non-registered accounts,
 * Bank of Canada CAD conversion, superficial-loss denials, open repurchase
 * windows and a Schedule 3-friendly CSV export. Every number shown comes
 * straight from the engine report; this module only formats it.
 */

import { executeCanadianTaxReport } from "../services/engine.js";
import { saveJsonStorage, state } from "../store.js";
import { $, downloadFile, escapeHtml, fmtUsd, showToast } from "../utils/format.js";
import { t } from "../utils/i18n.js";

export const ACCOUNT_KIND_OPTIONS = [
  { id: "non_registered", en: "Non-registered (taxable)", zh: "非注册账户（应税）" },
  { id: "tfsa", en: "TFSA", zh: "TFSA 免税账户" },
  { id: "rrsp", en: "RRSP / RRIF / LIRA", zh: "RRSP / RRIF / LIRA 退休账户" },
  { id: "fhsa", en: "FHSA", zh: "FHSA 首套房账户" },
  { id: "resp", en: "RESP", zh: "RESP 教育储蓄账户" },
  { id: "other_registered", en: "Other registered", zh: "其他注册账户" },
];

const REVIEW_REASON_LABELS = {
  missing_fx_rate: { en: "No Bank of Canada rate for this date", zh: "该日期没有加拿大央行汇率" },
  unsupported_currency: { en: "Currency not converted to CAD yet", zh: "该币种暂不支持换算加元" },
  option_contract_multiplier: { en: "Option: check the x100 contract multiplier", zh: "期权：请核对每张 100 股的合约乘数" },
  sold_more_than_imported_history: {
    en: "Sold more than the imported history holds; import earlier statements",
    zh: "卖出数量超过已导入的持仓，请导入更早的账单",
  },
  acb_incomplete: { en: "Cost base incomplete (a purchase could not be converted)", zh: "成本不完整（有买入无法换算）" },
};

export function cad(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  return `${fmtUsd(n).replace(/\$/g, "C$")}`;
}

export function reviewReasonText(code) {
  const r = REVIEW_REASON_LABELS[code];
  return r ? t(r.en, r.zh) : code;
}

/** Schedule 3-friendly CSV (one row per disposition, all amounts in CAD). */
export function buildTaxCsv(report) {
  const header = [
    "date",
    "symbol",
    "account",
    "quantity",
    "currency",
    "boc_fx_rate",
    "proceeds_cad",
    "acb_cad",
    "outlays_cad",
    "gain_loss_cad",
    "superficial_loss_denied_cad",
    "allowable_gain_loss_cad",
    "needs_review",
    "review_reasons",
  ];
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const lines = [header.join(",")];
  for (const d of report?.dispositions || []) {
    lines.push(
      [
        d.date,
        q(d.symbol),
        q(d.account_label),
        d.quantity,
        d.currency,
        Number(d.fx_rate || 0).toFixed(4),
        d.proceeds_cad.toFixed(2),
        d.acb_cad.toFixed(2),
        d.outlays_cad.toFixed(2),
        d.gain_cad.toFixed(2),
        d.superficial_denied_cad.toFixed(2),
        d.allowable_gain_cad.toFixed(2),
        d.needs_review ? "yes" : "no",
        q((d.review_reasons || []).join("; ")),
      ].join(",")
    );
  }
  return lines.join("\n");
}

export function mountCoachTaxPanel(container) {
  let running = false;

  function kpi(label, value, sub = "", tone = "") {
    return `<div class="kpi-card">
      <span class="kpi-label">${escapeHtml(label)}</span>
      <div class="kpi-value ${tone}">${escapeHtml(value)}</div>
      ${sub ? `<div class="kpi-sub">${escapeHtml(sub)}</div>` : ""}
    </div>`;
  }

  function renderAccounts(report) {
    const rows = (report?.accounts || [])
      .map((a) => {
        const opts = ACCOUNT_KIND_OPTIONS.map(
          (o) => `<option value="${o.id}" ${o.id === a.kind ? "selected" : ""}>${escapeHtml(t(o.en, o.zh))}</option>`
        ).join("");
        return `<div class="saved-wl-row">
          <div class="saved-wl-meta">
            <strong>${escapeHtml(a.account_label || "—")}</strong>
            <span>${escapeHtml(
              t(`${a.fills} fills · ${a.inferred ? "detected from name" : "set by you"}`, `${a.fills} 笔成交 · ${a.inferred ? "按账户名识别" : "你已手动设置"}`)
            )}</span>
          </div>
          <select class="select-input tax-acct-kind" data-acct="${escapeHtml(a.account_label)}" aria-label="${escapeHtml(
            t("Account type", "账户类型")
          )}">${opts}</select>
        </div>`;
      })
      .join("");
    return rows || `<div class="empty-cell">${escapeHtml(t("No accounts imported yet.", "还没有导入账户。"))}</div>`;
  }

  function render() {
    const report = state.taxReport;
    const fillsCount = (state.syncedTrades || []).length;
    if (!fillsCount) {
      container.innerHTML = `<div class="surface-card" style="padding:18px;">
        <div class="empty-cell">${escapeHtml(
          t(
            "Import a broker CSV first. The tax report is built from the same trade history as Trade Coach.",
            "请先导入券商 CSV。税务报告使用与交易教练相同的交易记录。"
          )
        )}</div>
      </div>`;
      return;
    }
    if (!report) {
      container.innerHTML = `<div class="surface-card" style="padding:18px;"><div class="empty-cell">${escapeHtml(
        running ? t("Building tax report...", "正在生成税务报告...") : t("Tax report not built yet.", "尚未生成税务报告。")
      )}</div></div>`;
      return;
    }

    const s = report.summary || {};
    const years = report.available_years || [];
    const yearOpts = years
      .map((y) => `<option value="${y}" ${y === report.tax_year ? "selected" : ""}>${y}</option>`)
      .join("");

    const windows = report.repurchase_windows || [];
    const windowsHtml = windows.length
      ? windows
          .map(
            (w) => `<div class="saved-wl-row">
              <div class="saved-wl-meta">
                <strong>${escapeHtml(w.symbol)} · ${escapeHtml(cad(w.loss_cad))}</strong>
                <span>${escapeHtml(
                  t(
                    `Sold at a loss on ${w.loss_sale_date}. Buying ${w.symbol} again in any of your accounts (including TFSA/RRSP) on or before ${w.window_closes} can deny this loss.`,
                    `${w.loss_sale_date} 亏损卖出。在 ${w.window_closes}（含）之前，如果在任何账户（包括 TFSA/RRSP）再次买入 ${w.symbol}，这笔亏损可能被认定为表面亏损而不能抵扣。`
                  )
                )}</span>
              </div>
              <span class="pill-tag mono-val">${escapeHtml(t(`${w.days_remaining} days left`, `剩余 ${w.days_remaining} 天`))}</span>
            </div>`
          )
          .join("")
      : `<div class="empty-cell">${escapeHtml(t("No open 30-day windows after recent loss sales.", "最近没有处于 30 天窗口期内的亏损卖出。"))}</div>`;

    const dispRows = (report.dispositions || [])
      .map((d) => {
        const flags = [];
        if (d.superficial_denied_cad > 0) flags.push(t("Superficial loss", "表面亏损"));
        if (d.superficial_window_open) flags.push(t("Window still open", "窗口期未结束"));
        const review = (d.review_reasons || []).map(reviewReasonText).join(" · ");
        return `<tr class="${d.needs_review ? "tax-row-review" : ""}">
          <td class="mono-val">${escapeHtml(d.date)}</td>
          <td class="mono-val sticky-sym-col" style="font-weight:700">${escapeHtml(d.symbol)}</td>
          <td>${escapeHtml(d.account_label)}</td>
          <td class="num-col mono-val">${Number(d.quantity).toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
          <td class="num-col mono-val">${escapeHtml(cad(d.proceeds_cad))}</td>
          <td class="num-col mono-val">${escapeHtml(cad(d.acb_cad + d.outlays_cad))}</td>
          <td class="num-col mono-val ${d.gain_cad >= 0 ? "positive" : "negative"}">${escapeHtml(cad(d.gain_cad))}</td>
          <td class="num-col mono-val">${d.superficial_denied_cad > 0 ? escapeHtml(cad(d.superficial_denied_cad)) : "—"}</td>
          <td class="num-col mono-val ${d.allowable_gain_cad >= 0 ? "positive" : "negative"}" style="font-weight:700">${escapeHtml(
            cad(d.allowable_gain_cad)
          )}</td>
          <td style="font-size:11px;color:var(--text-secondary);min-width:180px;">${escapeHtml([...flags, review].filter(Boolean).join(" · ") || "—")}</td>
        </tr>`;
      })
      .join("");

    const openRows = (report.open_positions || [])
      .map(
        (p) => `<tr>
          <td class="mono-val sticky-sym-col" style="font-weight:700">${escapeHtml(p.symbol)}</td>
          <td class="num-col mono-val">${Number(p.shares).toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
          <td class="num-col mono-val">${escapeHtml(cad(p.acb_total_cad))}</td>
          <td class="num-col mono-val">${escapeHtml(cad(p.acb_per_share_cad))}</td>
          <td>${p.incomplete ? escapeHtml(t("Incomplete", "不完整")) : "—"}</td>
        </tr>`
      )
      .join("");

    const warnings = [...(report.warnings || [])];
    if (report.registered_fills_excluded > 0) {
      warnings.push(
        t(
          `${report.registered_fills_excluded} fills in TFSA/RRSP/FHSA/RESP accounts are excluded: registered accounts do not report capital gains.`,
          `已排除 ${report.registered_fills_excluded} 笔 TFSA/RRSP/FHSA/RESP 账户内的成交：注册账户不申报资本利得。`
        )
      );
    }

    container.innerHTML = `
      <div class="info-callout tax-disclaimer">
        ${escapeHtml(
          t(
            "Calculation aid, not tax advice. Amounts use pooled ACB across your non-registered accounts and the Bank of Canada daily USD/CAD rate. Only the accounts you imported are included (a spouse's accounts can also trigger superficial losses). Check the result against your broker's T5008 and confirm with a tax professional before filing.",
            "这是计算工具，不是税务建议。金额按你所有非注册账户合并计算的 ACB，美元交易按加拿大央行每日汇率换算成加元。只包含你导入的账户（配偶账户的买入同样可能触发表面亏损）。报税前请与券商的 T5008 核对，并向专业税务人士确认。"
          )
        )}
      </div>

      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(t("Capital Gains Summary (CAD)", "资本利得汇总（加元）"))}</h2>
            <span class="card-subtitle">${escapeHtml(
              t(
                `Schedule 3 view · ${s.dispositions || 0} dispositions · 50% inclusion rate`,
                `对应 Schedule 3 · ${s.dispositions || 0} 笔处置 · 50% 计入率`
              )
            )}</span>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            ${
              years.length
                ? `<select id="tax-year-select" class="select-input" aria-label="${escapeHtml(t("Tax year", "纳税年度"))}">${yearOpts}</select>`
                : ""
            }
            <button type="button" class="btn-outline compact" id="btn-tax-export">${escapeHtml(t("Export CSV", "导出 CSV"))}</button>
            <button type="button" class="btn-tonal compact" id="btn-tax-rebuild">${escapeHtml(t("Recalculate", "重新计算"))}</button>
          </div>
        </div>
        <div class="kpi-grid four-col" style="padding:12px 15px;">
          ${kpi(t("Proceeds of disposition", "处置所得"), cad(s.proceeds_cad))}
          ${kpi(t("ACB + outlays", "ACB 成本 + 费用"), cad(s.acb_and_outlays_cad))}
          ${kpi(
            t("Net capital gain / loss", "资本利得净额"),
            cad(s.net_capital_gain_cad),
            s.net_capital_gain_cad >= 0
              ? t(`Taxable (50%): ${cad(s.taxable_capital_gain_cad)}`, `应税部分（50%）：${cad(s.taxable_capital_gain_cad)}`)
              : t(`Net capital loss to carry: ${cad(s.net_capital_loss_cad)}`, `可结转净资本亏损：${cad(s.net_capital_loss_cad)}`),
            s.net_capital_gain_cad >= 0 ? "positive" : "negative"
          )}
          ${kpi(
            t("Superficial losses denied", "被否认的表面亏损"),
            cad(s.superficial_denied_cad),
            s.rows_needing_review
              ? t(`${s.rows_needing_review} rows need review`, `${s.rows_needing_review} 行需要核对`)
              : t("All rows computed", "全部计算完成")
          )}
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header"><div>
          <h2 class="card-title">${escapeHtml(t("Open 30-Day Repurchase Windows", "30 天回购窗口期"))}</h2>
          <span class="card-subtitle">${escapeHtml(t("Recent loss sales whose superficial-loss window has not closed", "最近亏损卖出、表面亏损窗口期尚未结束的标的"))}</span>
        </div></div>
        <div style="padding:10px 14px;display:flex;flex-direction:column;gap:6px;">${windowsHtml}</div>
      </div>

      <div class="surface-card">
        <div class="card-header"><div>
          <h2 class="card-title">${escapeHtml(t(`Dispositions in ${report.tax_year || "—"}`, `${report.tax_year || "—"} 年处置明细`))}</h2>
          <span class="card-subtitle">${escapeHtml(t("Every row traces to your imported fills", "每一行都来自你导入的成交记录"))}</span>
        </div></div>
        <div class="table-scroll">
          <table class="quant-table">
            <thead><tr>
              <th>${escapeHtml(t("Date", "日期"))}</th>
              <th class="sticky-sym-col">${escapeHtml(t("Symbol", "代码"))}</th>
              <th>${escapeHtml(t("Account", "账户"))}</th>
              <th class="num-col">${escapeHtml(t("Qty", "数量"))}</th>
              <th class="num-col">${escapeHtml(t("Proceeds", "所得"))}</th>
              <th class="num-col">${escapeHtml(t("ACB + Outlays", "ACB + 费用"))}</th>
              <th class="num-col">${escapeHtml(t("Gain / Loss", "盈亏"))}</th>
              <th class="num-col">${escapeHtml(t("Denied", "被否认"))}</th>
              <th class="num-col">${escapeHtml(t("Allowable", "可申报"))}</th>
              <th>${escapeHtml(t("Notes", "备注"))}</th>
            </tr></thead>
            <tbody>${
              dispRows ||
              `<tr><td colspan="10" class="empty-cell">${escapeHtml(t("No taxable dispositions in this year.", "该年度没有应税处置。"))}</td></tr>`
            }</tbody>
          </table>
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header"><div>
          <h2 class="card-title">${escapeHtml(t("Current ACB by Security", "当前各标的 ACB 成本"))}</h2>
          <span class="card-subtitle">${escapeHtml(t("Pooled across all non-registered accounts, in CAD", "所有非注册账户合并计算，单位加元"))}</span>
        </div></div>
        <div class="table-scroll">
          <table class="quant-table">
            <thead><tr>
              <th class="sticky-sym-col">${escapeHtml(t("Symbol", "代码"))}</th>
              <th class="num-col">${escapeHtml(t("Shares", "股数"))}</th>
              <th class="num-col">${escapeHtml(t("Total ACB", "总 ACB"))}</th>
              <th class="num-col">${escapeHtml(t("ACB / Share", "每股 ACB"))}</th>
              <th>${escapeHtml(t("Status", "状态"))}</th>
            </tr></thead>
            <tbody>${
              openRows ||
              `<tr><td colspan="5" class="empty-cell">${escapeHtml(t("No open non-registered positions.", "没有非注册账户的持仓。"))}</td></tr>`
            }</tbody>
          </table>
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header"><div>
          <h2 class="card-title">${escapeHtml(t("Account Types", "账户类型"))}</h2>
          <span class="card-subtitle">${escapeHtml(
            t("Registered accounts are excluded from capital gains. Correct any account detected wrongly.", "注册账户不计算资本利得。如有识别错误请手动更正。")
          )}</span>
        </div></div>
        <div style="padding:10px 14px;display:flex;flex-direction:column;gap:6px;">${renderAccounts(report)}</div>
      </div>

      ${
        warnings.length
          ? `<div class="surface-card" style="padding:12px 15px;">
              <strong style="font-size:12.5px;">${escapeHtml(t("Data checks", "数据检查"))}</strong>
              <ul class="membership-feature-list">${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>
            </div>`
          : ""
      }
    `;

    container.querySelector("#tax-year-select")?.addEventListener("change", (e) => {
      state.taxSelectedYear = Number(e.target.value) || 0;
      refresh();
    });
    container.querySelector("#btn-tax-rebuild")?.addEventListener("click", () => refresh({ toast: true }));
    container.querySelector("#btn-tax-export")?.addEventListener("click", () => {
      if (!(report.dispositions || []).length) {
        showToast(t("No dispositions to export for this year", "该年度没有可导出的处置记录"), { tone: "warn" });
        return;
      }
      downloadFile(`oxidequant_capital_gains_${report.tax_year}.csv`, "text/csv;charset=utf-8", buildTaxCsv(report));
      showToast(t(`Exported ${report.dispositions.length} dispositions to CSV`, `已导出 ${report.dispositions.length} 笔处置记录`), {
        tone: "success",
      });
    });
    container.querySelectorAll(".tax-acct-kind").forEach((sel) => {
      sel.addEventListener("change", () => {
        state.taxAccountTypes = { ...(state.taxAccountTypes || {}), [sel.dataset.acct]: sel.value };
        saveJsonStorage("oxide_tax_account_types_v1", state.taxAccountTypes);
        showToast(t(`Saved account type for ${sel.dataset.acct}`, `已保存 ${sel.dataset.acct} 的账户类型`), { tone: "success" });
        refresh();
      });
    });
  }

  async function refresh({ toast = false } = {}) {
    if (running) return;
    if (!(state.syncedTrades || []).length) {
      state.taxReport = null;
      render();
      return;
    }
    running = true;
    render();
    try {
      await executeCanadianTaxReport(state.syncedTrades, {
        taxYear: state.taxSelectedYear || 0,
        accountTypes: state.taxAccountTypes || {},
      });
      if (toast) showToast(t("Tax report recalculated", "税务报告已重新计算"), { tone: "success" });
    } catch (err) {
      showToast(t(`Tax report error: ${err?.message || err}`, `税务报告出错：${err?.message || err}`), { tone: "error" });
    } finally {
      running = false;
      render();
    }
  }

  return { render, refresh };
}
