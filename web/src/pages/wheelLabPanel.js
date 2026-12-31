/**
 * Members-Only Opt-In Wheel Income & Risk-Reward Lab.
 * Completely hidden from regular users until paid membership + explicit opt-in are active.
 * Factual cash-flow, collateral, breakeven, and return-on-capital math only — never advice.
 */

import {
  buildPortfolioHealthReport,
  normalizeOptionContract,
} from "../services/portfolioHealth.js";
import { notifyStore, saveJsonStorage, state } from "../store.js";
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

export function renderWheelLabShell() {
  const defaultDate = new Date().toISOString().slice(0, 10);
  return `
    <div id="port-wheel-root" style="display:flex;flex-direction:column;gap:14px;">
      <div class="info-callout tax-disclaimer">
        <strong>${tr("MEMBERS-ONLY OPT-IN · DERIVATIVES RISK DISCLOSURE", "会员专属 Opt-in · 衍生品风险提示")}</strong>
        — ${tr(
          "Cash-Secured Puts (CSP) and Covered Calls (CC) involve equity assignment risk and capped upside. All metrics below are factual return-on-capital and cash-flow calculations only.",
          "卖 Put（CSP）与备兑 Call（CC）涉及接盘下跌风险与上涨封顶风险。以下仅为客观资金回报率与权利金现金流测算，不构成交易建议。"
        )}
      </div>

      <div class="kpi-grid four-col">
        <div class="kpi-card">
          <div class="kpi-label">${tr("Total Wheel Premium", "Wheel 累计权利金")}</div>
          <div class="kpi-value positive" id="wl-kpi-prem">$0</div>
          <div class="kpi-sub" id="wl-kpi-count">0 ${tr("entries recorded", "条记录")}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${tr("YTD Wheel Premium", "年内权利金收入")}</div>
          <div class="kpi-value positive" id="wl-kpi-ytd">$0</div>
          <div class="kpi-sub">${tr("Short CSP + Covered Call", "卖 Put + 备兑 Call 合计")}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${tr("Open CSP Collateral", "CSP 占用保证金")}</div>
          <div class="kpi-value" id="wl-kpi-collat">$0</div>
          <div class="kpi-sub">${tr("Cash reserved for open short puts", "未平仓卖 Put 所需现金保证金")}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${tr("Blended Return on Capital", "综合资金回报率 (ROC)")}</div>
          <div class="kpi-value" id="wl-kpi-roc">—</div>
          <div class="kpi-sub">${tr("Gross premium / total notional at risk", "总权利金 / 对应名义风险资金")}</div>
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${tr("Record Wheel Cash-Flow Entry (CSP / Covered Call)", "登记 Wheel 收租记录（CSP / 备兑 Call）")}</h2>
            <span class="card-subtitle">${tr("Stored locally on your device to calculate breakeven, capital at risk, ROC %, and monthly cash flow", "保存在本机，自动测算盈亏平衡价、风险保证金、单笔资金回报率与月度现金流")}</span>
          </div>
        </div>
        <form id="form-add-wheel" style="padding:14px 16px;" class="holdings-form-grid">
          <div>
            <label class="field-label" for="wl-sym">${tr("Underlying", "标的")}</label>
            <input type="text" id="wl-sym" class="text-input mono-val" placeholder="AAPL / VFV.TO" required maxlength="16" />
          </div>
          <div>
            <label class="field-label" for="wl-strat">${tr("Strategy", "策略")}</label>
            <select id="wl-strat" class="select-input" style="width:100%;">
              <option value="csp">${tr("CSP (Short Put)", "CSP（现金担保卖 Put）")}</option>
              <option value="cc">${tr("CC (Covered Call)", "CC（备兑卖 Call）")}</option>
            </select>
          </div>
          <div>
            <label class="field-label" for="wl-strike">${tr("Strike ($)", "行权价 ($)")}</label>
            <input type="number" id="wl-strike" class="text-input mono-val" step="0.5" min="0.5" placeholder="200" required />
          </div>
          <div>
            <label class="field-label" for="wl-date">${tr("Income Date", "计入日期")}</label>
            <input type="date" id="wl-date" class="text-input mono-val" value="${defaultDate}" required />
          </div>
          <div>
            <label class="field-label" for="wl-contracts">${tr("Contracts", "张数")}</label>
            <input type="number" id="wl-contracts" class="text-input mono-val" step="1" min="1" value="1" required />
          </div>
          <div>
            <label class="field-label" for="wl-prem">${tr("Premium / sh ($)", "每股权利金 ($)")}</label>
            <input type="number" id="wl-prem" class="text-input mono-val" step="0.01" min="0" placeholder="2.45" required />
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
              <h2 class="card-title">${tr("Wheel Cash-Flow Calendar (Monthly)", "Wheel 月度收租日历")}</h2>
              <span class="card-subtitle">${tr("Aggregates CSP & Covered Call premiums by month", "按月份汇总卖 Put（CSP）与备兑 Call（CC）权利金收入")}</span>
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
              <tbody id="wl-calendar-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${tr("Risk-Reward & Breakeven Ledger", "单笔风险回报与盈亏平衡台账")}</h2>
              <span class="card-subtitle">${tr("Capital at risk, breakeven price, and return on capital (ROC %)", "展示名义风险资金、盈亏平衡价与单笔资金回报率")}</span>
            </div>
          </div>
          <div class="table-scroll compact">
            <table class="quant-table">
              <thead>
                <tr>
                  <th>${tr("Date", "日期")}</th>
                  <th>${tr("Position", "仓位")}</th>
                  <th class="num-col">${tr("Breakeven", "平衡价")}</th>
                  <th class="num-col">${tr("Premium / ROC", "权利金 / ROC")}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id="wl-ledger-tbody"></tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function bindWheelLabEvents() {
  function refreshWheelPanel() {
    const wheelItems = (state.optionContracts || []).filter(
      (x) => x.strategy === "csp" || x.strategy === "cc"
    );
    const report = buildPortfolioHealthReport({
      lots: [],
      syncedTrades: [],
      contracts: wheelItems,
      quotesMap: state.watchlistQuotes,
    });
    const o = report.options;

    let totalNotional = 0;
    let totalGrossPrem = 0;
    for (const item of wheelItems) {
      const strike = Number(item.strike) || 0;
      const contracts = Number(item.contracts) || 1;
      const prem = Number(item.premium_per_share) || 0;
      totalNotional += strike * 100 * contracts;
      totalGrossPrem += prem * 100 * contracts;
    }
    const blendedRoc = totalNotional > 0 ? (totalGrossPrem / totalNotional) * 100 : null;

    if ($("wl-kpi-prem")) $("wl-kpi-prem").textContent = fmtUsd(o.totalWheelPremium, 0);
    if ($("wl-kpi-count")) {
      $("wl-kpi-count").textContent = tr(
        `${wheelItems.length} entries recorded`,
        `已登记 ${wheelItems.length} 条记录`
      );
    }
    if ($("wl-kpi-ytd")) $("wl-kpi-ytd").textContent = fmtUsd(o.ytdWheelPremium, 0);
    if ($("wl-kpi-collat")) $("wl-kpi-collat").textContent = fmtUsd(o.openCspCollateral, 0);
    if ($("wl-kpi-roc")) {
      $("wl-kpi-roc").textContent = blendedRoc != null ? `${blendedRoc.toFixed(2)}%` : "—";
    }

    const calTbody = $("wl-calendar-tbody");
    if (calTbody) {
      if (!o.monthlyCalendar.length) {
        calTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${tr(
          "Monthly CSP & Covered Call cash-flow buckets appear here automatically.",
          "录入卖 Put（CSP）或备兑 Call（CC）后，月度收租日历会自动汇总。"
        )}</td></tr>`;
      } else {
        calTbody.innerHTML = o.monthlyCalendar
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

    const ledgerTbody = $("wl-ledger-tbody");
    if (ledgerTbody) {
      if (!wheelItems.length) {
        ledgerTbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${tr(
          "No Wheel entries recorded yet. Add a CSP or Covered Call above to compute breakeven & ROC.",
          "暂无 Wheel 记录。请在上方登记卖 Put 或备兑 Call 以测算平衡价与资金回报率。"
        )}</td></tr>`;
      } else {
        ledgerTbody.innerHTML = "";
        const ordered = [...wheelItems].sort((a, b) =>
          String(b.expiry || "").localeCompare(String(a.expiry || ""))
        );
        for (const raw of ordered) {
          const strike = Number(raw.strike) || 0;
          const contracts = Number(raw.contracts) || 1;
          const premSh = Number(raw.premium_per_share) || 0;
          const grossPrem = premSh * 100 * contracts;
          const notional = strike * 100 * contracts;
          const roc = notional > 0 ? (grossPrem / notional) * 100 : 0;
          const breakeven = raw.strategy === "csp" ? Math.max(0, strike - premSh) : strike + premSh;

          const row = document.createElement("tr");
          row.innerHTML = `
            <td class="mono-val">${escapeHtml(raw.expiry)}</td>
            <td class="mono-val"><strong>${escapeHtml(raw.symbol)}</strong> <span class="badge">${escapeHtml(String(raw.strategy).toUpperCase())}</span> ${fmtPrice(strike)} x${contracts}</td>
            <td class="num-col mono-val">${fmtPrice(breakeven)}</td>
            <td class="num-col mono-val positive" style="font-weight:600">${fmtUsd(grossPrem, 0)} <span style="color:var(--text-muted);font-weight:400">(${roc.toFixed(2)}%)</span></td>
            <td><button type="button" class="icon-btn xs btn-wl-del" title="${tr("Delete entry", "删除记录")}"><svg class="icon-13"><use href="#ic-trash"></use></svg></button></td>
          `;
          row.querySelector(".btn-wl-del").addEventListener("click", () => {
            const updated = (state.optionContracts || []).filter((item) => item.id !== raw.id);
            persistOptionContracts(updated);
            showToast(tr(`Removed ${raw.symbol} Wheel entry`, `已删除 ${raw.symbol} 收租记录`), { tone: "info" });
            refreshWheelPanel();
          });
          ledgerTbody.appendChild(row);
        }
      }
    }
  }

  $("form-add-wheel")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const res = normalizeOptionContract({
      symbol: $("wl-sym")?.value,
      strategy: $("wl-strat")?.value,
      strike: $("wl-strike")?.value,
      expiry: $("wl-date")?.value,
      contracts: $("wl-contracts")?.value,
      premium_per_share: $("wl-prem")?.value,
      status: "open",
      opened_at: new Date().toISOString().slice(0, 10),
    });
    if (!res.ok) {
      showToast(res.errors[0] || tr("Invalid entry", "输入参数无效"), { tone: "error" });
      return;
    }
    const next = [res.contract, ...(state.optionContracts || [])];
    persistOptionContracts(next);
    if ($("wl-sym")) $("wl-sym").value = "";
    if ($("wl-strike")) $("wl-strike").value = "";
    if ($("wl-prem")) $("wl-prem").value = "";
    showToast(
      tr(
        `Added ${res.contract.symbol} ${res.contract.strategy.toUpperCase()} $${res.contract.strike}`,
        `已添加 ${res.contract.symbol} ${res.contract.strategy.toUpperCase()} $${res.contract.strike}`
      ),
      { tone: "success" }
    );
    refreshWheelPanel();
  });

  return { refreshWheelPanel };
}
