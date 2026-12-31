/**
 * Portfolio Health Check Panel (4th subtab in Portfolio Hub).
 * Pure client-side diagnostics open to all users: concentration (HHI / Effective N),
 * single-name weight flags, and currency & account-type exposure.
 * Displays factual calculations only — zero buy/sell directives and zero options UI.
 */

import { fetchWatchlistQuotes } from "../services/liveIntel.js";
import {
  buildPortfolioHealthReport,
  exportHealthReportCsv,
} from "../services/portfolioHealth.js";
import { state } from "../store.js";
import { renderTickerIconHtml } from "../utils/entityIcons.js";
import { $, escapeHtml, fmtUsd, showToast } from "../utils/format.js";

function isZh() {
  return state.lang === "zh" || state.locale === "zh";
}

function tr(en, zh) {
  return isZh() ? zh : en;
}

export function renderPortfolioHealthShell() {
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
          <div class="kpi-label">${tr("Currency Mix", "币种敞口")}</div>
          <div class="kpi-value" id="ph-kpi-ccy">—</div>
          <div class="kpi-sub" id="ph-kpi-ccy-sub">—</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${tr("Account Type Mix", "账户类型结构")}</div>
          <div class="kpi-value" id="ph-kpi-acct">—</div>
          <div class="kpi-sub" id="ph-kpi-acct-sub">—</div>
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header" style="flex-wrap:wrap;gap:8px;">
          <div>
            <div class="route-breadcrumb">${tr("PORTFOLIO CONCENTRATION & EXPOSURE DIAGNOSTICS", "组合集中度与敞口体检")}</div>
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
      contracts: [],
      quotesMap: state.watchlistQuotes,
    });
    lastReport = report;

    const c = report.concentration;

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

    const topCcy = c.currencyBreakdown?.[0];
    if ($("ph-kpi-ccy")) {
      $("ph-kpi-ccy").textContent = topCcy
        ? `${topCcy.currency} ${topCcy.weightPct.toFixed(0)}%`
        : "—";
    }
    if ($("ph-kpi-ccy-sub")) {
      const otherCcy = c.currencyBreakdown?.slice(1).map((x) => `${x.currency} ${x.weightPct.toFixed(0)}%`).join(" · ");
      $("ph-kpi-ccy-sub").textContent = topCcy
        ? otherCcy || tr("Single-currency holdings", "单一币种持仓")
        : tr("Appears automatically with holdings", "录入持仓后自动展示");
    }

    const topAcct = c.accountBreakdown?.[0];
    if ($("ph-kpi-acct")) {
      $("ph-kpi-acct").textContent = topAcct
        ? `${topAcct.bucket} ${topAcct.weightPct.toFixed(0)}%`
        : "—";
    }
    if ($("ph-kpi-acct-sub")) {
      const otherAcct = c.accountBreakdown?.slice(1).map((x) => `${x.bucket} ${x.weightPct.toFixed(0)}%`).join(" · ");
      $("ph-kpi-acct-sub").textContent = topAcct
        ? otherAcct || tr("Single account bucket", "单一账户类型")
        : tr("Registered vs. taxable split", "注册账户 / 应税账户分布");
    }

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
  }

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
        contracts: [],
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
