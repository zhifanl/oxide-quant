/**
 * Portfolio Health Check & Wheel Cash-Flow Panel (4th subtab in Portfolio Hub).
 * Pure client-side diagnostics: concentration (HHI / Effective N), currency & account
 * exposure, and monthly Wheel cash-flow calendar.
 * Displays factual calculations only — zero buy/sell directives.
 */

import { fetchWatchlistQuotes } from "../services/liveIntel.js";
import {
  buildPortfolioHealthReport,
  exportHealthReportCsv,
  normalizeOptionContract,
} from "../services/portfolioHealth.js";
import { notifyStore, saveJsonStorage, state } from "../store.js";
import { renderTickerIconHtml } from "../utils/entityIcons.js";
import { $, escapeHtml, fmtPrice, fmtUsd, showToast } from "../utils/format.js";

const OPTION_STORAGE_KEY = "oxide_option_contracts_v1";

function isZh() {
  return state.lang === "zh" || state.locale === "zh";
}

function tr(en, zh) {
  return isZh() ? zh : en;
}

function persistOptionContracts(list) {
  state.optionContracts = list;
  saveJsonStorage(OPTION_STORAGE_KEY, list);
  notifyStore("option_contracts");
}

export function renderPortfolioHealthShell() {
  const defaultDate = new Date().toISOString().slice(0, 10);
  return `
    <div id="port-health-root" style="display:flex;flex-direction:column;gap:14px;">
      <div class="kpi-grid four-col">
        <div class="kpi-card">
          <div class="kpi-label">${tr("Concentration Score", "持仓集中度评分")}</div>
          <div class="kpi-value" id="ph-kpi-score">—</div>
          <div class="kpi-sub" id="ph-kpi-hhi">HHI: — · Effective N: —</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${tr("Top-1 / Top-3 Weight", "第一大 / 前三大占比")}</div>
          <div class="kpi-value" id="ph-kpi-top">—</div>
          <div class="kpi-sub" id="ph-kpi-source">—</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${tr("Currency & Account Mix", "币种与账户结构")}</div>
          <div class="kpi-value" id="ph-kpi-ccy">—</div>
          <div class="kpi-sub" id="ph-kpi-acct">—</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${tr("Wheel Premium Collected", "Wheel 累计权利金")}</div>
          <div class="kpi-value positive" id="ph-kpi-prem">$0</div>
          <div class="kpi-sub" id="ph-kpi-collat">CSP Collateral: $0</div>
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header" style="flex-wrap:wrap;gap:8px;">
          <div>
            <div class="route-breadcrumb">${tr("WEEKLY & ON-DEMAND PORTFOLIO DIAGNOSTICS", "每周 / 即时组合体检")}</div>
            <h2 class="card-title">${tr("Concentration & Portfolio Risk Checks", "持仓集中度与结构体检")}</h2>
            <span class="card-subtitle">${tr(
              "Factual threshold checks calculated from your holdings and synced broker trades — data only, not advice",
              "基于你的持仓与同步券商成交自动计算的客观阈值提示——仅供数据核对，不构成买卖建议"
            )}</span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn-outline xs" id="btn-ph-refresh">${tr("Refresh Quotes", "刷新报价")}</button>
            <button type="button" class="btn-tonal xs" id="btn-ph-export-csv">${tr("Export Health CSV", "导出体检 CSV")}</button>
          </div>
        </div>
        <div id="ph-alerts-list" style="padding:12px 15px;display:flex;flex-direction:column;gap:8px;"></div>
      </div>

      <div class="grid-2col-balanced">
        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${tr("Position Weight & Single-Name Concentration", "单票权重与集中度分布")}</h2>
              <span class="card-subtitle">${tr("Flags positions exceeding 20% single-name weight", "高亮标注超过 20% 单票权重阈值的持仓")}</span>
            </div>
          </div>
          <div class="table-scroll compact">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>${tr("Symbol", "代码")}</th>
                  <th class="num-col">${tr("Shares", "股数")}</th>
                  <th class="num-col">${tr("Market Value", "市值")}</th>
                  <th class="num-col">${tr("Weight", "权重")}</th>
                  <th>${tr("Account", "账户")}</th>
                </tr>
              </thead>
              <tbody id="ph-positions-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${tr("Currency & Account-Type Exposure", "币种与账户类型敞口")}</h2>
              <span class="card-subtitle">${tr("CAD vs. USD split and registered vs. taxable allocation", "加元 / 美元占比与注册账户 / 应税账户分布")}</span>
            </div>
          </div>
          <div style="padding:12px 15px;display:flex;flex-direction:column;gap:12px;" id="ph-exposure-wrap"></div>
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${tr("Record Wheel Cash-Flow Entry (CSP / Covered Call)", "登记 Wheel 权利金收入（CSP / 备兑 Call）")}</h2>
            <span class="card-subtitle">${tr("Stored locally on your device to aggregate monthly CSP & Covered Call cash flow", "保存在本机，用于按月汇总卖 Put 与备兑 Call 权利金现金流")}</span>
          </div>
        </div>
        <form id="form-add-option" style="padding:14px 16px;" class="holdings-form-grid">
          <div>
            <label class="field-label" for="opt-sym">${tr("Underlying", "标的")}</label>
            <input type="text" id="opt-sym" class="text-input mono-val" placeholder="AAPL / VFV.TO" required maxlength="16" />
          </div>
          <div>
            <label class="field-label" for="opt-strat">${tr("Strategy", "策略")}</label>
            <select id="opt-strat" class="select-input" style="width:100%;">
              <option value="csp">CSP (Short Put)</option>
              <option value="cc">CC (Covered Call)</option>
            </select>
          </div>
          <div>
            <label class="field-label" for="opt-strike">${tr("Strike ($)", "行权价")}</label>
            <input type="number" id="opt-strike" class="text-input mono-val" step="0.5" min="0.5" placeholder="200" required />
          </div>
          <div>
            <label class="field-label" for="opt-expiry">${tr("Income Date", "计入日期")}</label>
            <input type="date" id="opt-expiry" class="text-input mono-val" value="${defaultDate}" required />
          </div>
          <div>
            <label class="field-label" for="opt-contracts">${tr("Contracts", "张数")}</label>
            <input type="number" id="opt-contracts" class="text-input mono-val" step="1" min="1" value="1" required />
          </div>
          <div>
            <label class="field-label" for="opt-prem">${tr("Premium / sh ($)", "每股权利金")}</label>
            <input type="number" id="opt-prem" class="text-input mono-val" step="0.01" min="0" placeholder="2.45" required />
          </div>
          <div>
            <button type="submit" class="btn-primary full-width">${tr("Add Entry", "添加记录")}</button>
          </div>
        </form>
      </div>

      <div class="grid-2col-balanced">
        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${tr("Wheel Cash-Flow Calendar (Monthly)", "Wheel 现金流月度日历")}</h2>
              <span class="card-subtitle">${tr("Aggregates short CSP & Covered Call premiums by month", "按月份汇总卖 Put（CSP）与备兑 Call（CC）权利金收入")}</span>
            </div>
          </div>
          <div class="table-scroll compact">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>${tr("Month", "月份")}</th>
                  <th class="num-col">CSP</th>
                  <th class="num-col">CC</th>
                  <th class="num-col">${tr("Total", "合计")}</th>
                  <th class="num-col">${tr("Contracts", "张数")}</th>
                </tr>
              </thead>
              <tbody id="ph-wheel-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${tr("Recorded Wheel Premium Ledger", "Wheel 权利金明细台账")}</h2>
              <span class="card-subtitle">${tr("Manage recorded CSP & Covered Call income entries", "管理已登记的卖 Put 与备兑 Call 权利金记录")}</span>
            </div>
          </div>
          <div class="table-scroll compact">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>${tr("Date", "日期")}</th>
                  <th>${tr("Strategy", "策略")}</th>
                  <th class="num-col">${tr("Strike", "行权价")}</th>
                  <th class="num-col">${tr("Premium", "权利金")}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id="ph-wheel-ledger-tbody"></tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function bindPortfolioHealthEvents(onNavigate) {
  let lastReport = null;

  async function refreshHealthPanel(forceQuotes = false) {
    const syms = new Set();
    for (const l of state.portfolioLots || []) {
      if (l?.symbol) syms.add(String(l.symbol).toUpperCase());
    }
    if (syms.size === 0) {
      for (const t of state.syncedTrades || []) {
        if (t?.symbol) syms.add(String(t.symbol).toUpperCase());
      }
    }
    if (syms.size > 0) {
      await fetchWatchlistQuotes(Array.from(syms).slice(0, 25), forceQuotes).catch(() => {});
    }

    const report = buildPortfolioHealthReport({
      lots: state.portfolioLots || [],
      syncedTrades: state.syncedTrades || [],
      contracts: state.optionContracts || [],
      quotesMap: state.watchlistQuotes,
    });
    lastReport = report;

    const c = report.concentration;
    const o = report.options;

    if ($("ph-kpi-score")) {
      $("ph-kpi-score").textContent = c.positionCount > 0 ? `${c.score}/100` : "—";
      $("ph-kpi-score").className = `kpi-value ${
        c.positionCount === 0 ? "" : c.score >= 75 ? "positive" : c.score >= 50 ? "" : "negative"
      }`;
    }
    if ($("ph-kpi-hhi")) {
      $("ph-kpi-hhi").textContent =
        c.positionCount > 0
          ? `HHI: ${c.hhi} · Effective N: ${c.effectivePositions.toFixed(1)} (${c.band})`
          : tr("Add holdings or import broker CSV to score", "添加持仓或导入券商 CSV 后生成评分");
    }
    if ($("ph-kpi-top")) {
      $("ph-kpi-top").textContent =
        c.positionCount > 0 ? `${c.top1Pct.toFixed(1)}% / ${c.top3Pct.toFixed(1)}%` : "—";
    }
    if ($("ph-kpi-source")) {
      const srcLabel =
        report.holdingsSource === "lots"
          ? tr(`Source: Tax Lots (${c.positionCount} holdings)`, `来源：税务批次（${c.positionCount} 只持仓）`)
          : report.holdingsSource === "synced_trades"
          ? tr(`Source: Synced Broker Trades (${c.positionCount} holdings)`, `来源：券商同步成交（${c.positionCount} 只持仓）`)
          : tr("No holdings found yet", "暂无持仓记录");
      $("ph-kpi-source").textContent = srcLabel;
    }
    if ($("ph-kpi-ccy")) {
      const topCcy = c.currencyBreakdown?.[0];
      $("ph-kpi-ccy").textContent = topCcy
        ? `${topCcy.currency} ${topCcy.weightPct.toFixed(0)}%`
        : "—";
    }
    if ($("ph-kpi-acct")) {
      const topAcct = c.accountBreakdown?.[0];
      $("ph-kpi-acct").textContent = topAcct
        ? tr(
            `Primary account: ${topAcct.bucket} (${topAcct.weightPct.toFixed(0)}%)`,
            `主账户：${topAcct.bucket}（${topAcct.weightPct.toFixed(0)}%）`
          )
        : tr("Currency & account mix appears with holdings", "录入持仓后自动展示币种与账户结构");
    }
    if ($("ph-kpi-prem")) {
      $("ph-kpi-prem").textContent = fmtUsd(o.totalWheelPremium, 0);
    }
    if ($("ph-kpi-collat")) {
      $("ph-kpi-collat").textContent = tr(
        `YTD: ${fmtUsd(o.ytdWheelPremium, 0)} · CSP Collateral: ${fmtUsd(o.openCspCollateral, 0)}`,
        `年内：${fmtUsd(o.ytdWheelPremium, 0)} · CSP 保证金：${fmtUsd(o.openCspCollateral, 0)}`
      );
    }

    // Filter out option expiry / assignment alerts per user preference
    const filteredAlerts = (report.alerts || []).filter(
      (a) => a.type !== "option_expiry" && a.type !== "assignment"
    );
    const alertsEl = $("ph-alerts-list");
    if (alertsEl) {
      if (!filteredAlerts.length) {
        alertsEl.innerHTML = `<div class="empty-cell">${tr(
          "No concentration flags triggered under current thresholds (20% single-name / 55% top-3).",
          "当前阈值（单票 20% / 前三大 55%）下未触发任何集中度预警。"
        )}</div>`;
      } else {
        alertsEl.innerHTML = filteredAlerts
          .map(
            (a) => `
            <div class="pc-verdict-card">
              <div class="pc-head">
                <strong>${escapeHtml(isZh() ? a.titleZh : a.title)}</strong>
                <span class="badge ${a.severity === "danger" ? "badge-fail" : "badge-warn"}">${
              a.severity === "danger" ? tr("ACTION WATCH", "重点关注") : tr("NOTICE", "提示")
            }</span>
              </div>
              <div class="pc-feedback">${escapeHtml(isZh() ? a.detailZh : a.detail)}</div>
            </div>`
          )
          .join("");
      }
    }

    const posTbody = $("ph-positions-tbody");
    if (posTbody) {
      if (!report.positions.length) {
        posTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${tr(
          "No open equity holdings yet. Add tax lots in the Holdings tab or import a broker CSV in Trade Coach.",
          "暂无股票持仓。可在「持仓」标签录入批次，或在 Trade Coach 导入券商 CSV。"
        )}</td></tr>`;
      } else {
        posTbody.innerHTML = report.positions
          .map((p) => {
            const over = p.weightPct > 20;
            return `
              <tr data-ph-sym="${escapeHtml(p.symbol)}" style="cursor:pointer;">
                <td class="mono-val" style="font-weight:700"><span class="entity-cell">${renderTickerIconHtml(p.symbol, { size: 20 })}<span>${escapeHtml(p.symbol)}</span></span></td>
                <td class="num-col mono-val">${p.shares.toFixed(2)}</td>
                <td class="num-col mono-val">${fmtUsd(p.mktVal, 0)}</td>
                <td class="num-col mono-val" style="font-weight:600;color:${over ? "var(--warn-color)" : "inherit"}">${p.weightPct.toFixed(1)}%${over ? " *" : ""}</td>
                <td><span class="badge">${escapeHtml(p.accountBucket)}</span></td>
              </tr>`;
          })
          .join("");
        posTbody.querySelectorAll("tr[data-ph-sym]").forEach((trEl) => {
          trEl.addEventListener("click", () => onNavigate?.("investor", { symbol: trEl.dataset.phSym }));
        });
      }
    }

    const expWrap = $("ph-exposure-wrap");
    if (expWrap) {
      if (!c.currencyBreakdown.length) {
        expWrap.innerHTML = `<div class="empty-cell">${tr(
          "Currency and account exposure bars appear automatically once holdings are present.",
          "录入持仓或导入券商成交后，将自动展示币种与账户类型分布。"
        )}</div>`;
      } else {
        const renderBars = (title, items, key) => `
          <div>
            <div class="field-label" style="margin-bottom:6px;">${escapeHtml(title)}</div>
            <div style="display:flex;flex-direction:column;gap:7px;">
              ${items
                .map(
                  (it) => `
                <div>
                  <div class="mono-val" style="display:flex;justify-content:space-between;font-size:11.5px;margin-bottom:2px;">
                    <strong>${escapeHtml(it[key])}</strong>
                    <span>${fmtUsd(it.value, 0)} (${it.weightPct.toFixed(1)}%)</span>
                  </div>
                  <div class="dual-weight-track"><div class="dual-weight-fill" style="width:${Math.min(100, it.weightPct).toFixed(1)}%;background:var(--accent-primary)"></div></div>
                </div>`
                )
                .join("")}
            </div>
          </div>`;
        expWrap.innerHTML =
          renderBars(tr("Currency Exposure", "币种分布"), c.currencyBreakdown, "currency") +
          renderBars(tr("Account Type Exposure", "账户类型分布"), c.accountBreakdown, "bucket");
      }
    }

    const wheelTbody = $("ph-wheel-tbody");
    if (wheelTbody) {
      if (!o.monthlyCalendar.length) {
        wheelTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${tr(
          "Monthly CSP & Covered Call cash-flow buckets appear here automatically.",
          "录入卖 Put（CSP）或备兑 Call（CC）后，月度权利金日历会自动汇总。"
        )}</td></tr>`;
      } else {
        wheelTbody.innerHTML = o.monthlyCalendar
          .map(
            (m) => `
            <tr>
              <td class="mono-val" style="font-weight:600">${escapeHtml(m.month)}</td>
              <td class="num-col mono-val">${fmtUsd(m.cspPremium, 0)}</td>
              <td class="num-col mono-val">${fmtUsd(m.ccPremium, 0)}</td>
              <td class="num-col mono-val positive" style="font-weight:700">${fmtUsd(m.totalPremium, 0)}</td>
              <td class="num-col mono-val">${m.contractCount}</td>
            </tr>`
          )
          .join("");
      }
    }

    const ledgerTbody = $("ph-wheel-ledger-tbody");
    if (ledgerTbody) {
      const wheelItems = (state.optionContracts || []).filter(
        (x) => x.strategy === "csp" || x.strategy === "cc"
      );
      if (!wheelItems.length) {
        ledgerTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${tr(
          "No Wheel entries recorded yet. Add a CSP or Covered Call above.",
          "暂无 Wheel 权利金记录。请在上方登记卖 Put 或备兑 Call。"
        )}</td></tr>`;
      } else {
        ledgerTbody.innerHTML = "";
        const ordered = [...wheelItems].sort((a, b) =>
          String(b.expiry || "").localeCompare(String(a.expiry || ""))
        );
        for (const raw of ordered) {
          const grossPrem = Number(raw.premium_per_share || 0) * 100 * Number(raw.contracts || 1);
          const row = document.createElement("tr");
          row.innerHTML = `
            <td class="mono-val">${escapeHtml(raw.expiry)}</td>
            <td class="mono-val"><strong>${escapeHtml(raw.symbol)}</strong> <span class="badge">${escapeHtml(String(raw.strategy).toUpperCase())}</span> x${raw.contracts}</td>
            <td class="num-col mono-val">${fmtPrice(raw.strike)}</td>
            <td class="num-col mono-val positive" style="font-weight:600">${fmtUsd(grossPrem, 0)}</td>
            <td><button type="button" class="icon-btn xs btn-ph-del" title="Delete entry"><svg class="icon-13"><use href="#ic-trash"></use></svg></button></td>
          `;
          row.querySelector(".btn-ph-del").addEventListener("click", () => {
            const updated = (state.optionContracts || []).filter((item) => item.id !== raw.id);
            persistOptionContracts(updated);
            showToast(tr(`Removed ${raw.symbol} entry`, `已删除 ${raw.symbol} 记录`), { tone: "info" });
            refreshHealthPanel(false);
          });
          ledgerTbody.appendChild(row);
        }
      }
    }
  }

  $("form-add-option")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = normalizeOptionContract({
      symbol: $("opt-sym")?.value,
      strategy: $("opt-strat")?.value,
      strike: $("opt-strike")?.value,
      expiry: $("opt-expiry")?.value,
      contracts: $("opt-contracts")?.value,
      premium_per_share: $("opt-prem")?.value,
      status: "open",
      opened_at: new Date().toISOString().slice(0, 10),
    });
    if (!res.ok) {
      showToast(res.errors[0] || "Invalid entry", { tone: "error" });
      return;
    }
    const next = [res.contract, ...(state.optionContracts || [])];
    persistOptionContracts(next);
    if ($("opt-sym")) $("opt-sym").value = "";
    if ($("opt-strike")) $("opt-strike").value = "";
    if ($("opt-prem")) $("opt-prem").value = "";
    showToast(
      tr(
        `Added ${res.contract.symbol} ${res.contract.strategy.toUpperCase()} $${res.contract.strike}`,
        `已添加 ${res.contract.symbol} ${res.contract.strategy.toUpperCase()} $${res.contract.strike}`
      ),
      { tone: "success" }
    );
    await refreshHealthPanel(false);
  });

  $("btn-ph-refresh")?.addEventListener("click", async () => {
    await refreshHealthPanel(true);
    showToast(tr("Refreshed live quotes for health check", "已刷新组合体检实时报价"), { tone: "success" });
  });

  $("btn-ph-export-csv")?.addEventListener("click", () => {
    const rep =
      lastReport ||
      buildPortfolioHealthReport({
        lots: state.portfolioLots || [],
        syncedTrades: state.syncedTrades || [],
        contracts: state.optionContracts || [],
        quotesMap: state.watchlistQuotes,
      });
    const csv = exportHealthReportCsv(rep);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `oxidequant-portfolio-health-${rep.generatedAt}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(tr("Exported Portfolio Health CSV", "已导出组合体检 CSV"), { tone: "success" });
  });

  return { refreshHealthPanel };
}
