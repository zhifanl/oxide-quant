import {
  MEMBERSHIP_RULES,
  MEMBERSHIP_RULES_ZH,
  MEMBERSHIP_TIERS,
  hasPaidMembership,
} from "../services/membership.js";
import { notifyStore, state, subscribeStore } from "../store.js";
import { t } from "../utils/i18n.js";
import { escapeHtml, showToast } from "../utils/format.js";

const WHEEL_OPTIN_STORAGE_KEY = "oxide_wheel_lab_optin_v1";

export function createPageController({ navigateTo }) {
  let unsubStore = null;

  return {
    async mount(outlet) {
      const render = () => {
        const isPaid = hasPaidMembership(state.user);
        const optedIn = Boolean(state.wheelLabOptedIn);
        outlet.innerHTML = `
          <section class="route-view active">
            <div class="section-hero">
              <div>
                <div class="route-breadcrumb">${escapeHtml(t("PRIVATE MEMBERSHIP", "会员体系"))}</div>
                <h2>${escapeHtml(t("Public Proof. Private Terminal.", "公开审计证据，私密投研终端。"))}</h2>
                <p>${escapeHtml(
                  t(
                    "OxideQuant is a members-only quant club. Anyone can read the audit evidence; the terminal itself opens with a private access code and a membership.",
                    "OxideQuant 为邀请制投研与量化俱乐部：审计证据全部公开可查，终端需凭邀请码与会员权限使用。"
                  )
                )}</p>
              </div>
            </div>
            <div class="membership-tier-grid">
              ${MEMBERSHIP_TIERS.map(
                (tier) => `
                <div class="surface-card membership-tier-card">
                  <div class="card-header"><div>
                    <h2 class="card-title">${escapeHtml(t(tier.name, tier.nameZh))}</h2>
                    <span class="card-subtitle">${escapeHtml(t(tier.tagline, tier.taglineZh))}</span>
                  </div></div>
                  <div class="membership-tier-body">
                    <div class="kpi-value">${escapeHtml(t(tier.priceLabel, tier.priceLabelZh))}</div>
                    ${tier.altPriceLabel ? `<div class="kpi-sub">${escapeHtml(t(tier.altPriceLabel, tier.altPriceLabelZh))}</div>` : ""}
                    <ul class="membership-feature-list">
                      ${t(tier.features, tier.featuresZh).map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
                    </ul>
                  </div>
                </div>`
              ).join("")}
            </div>

            <div class="surface-card">
              <div class="card-header" style="flex-wrap:wrap;gap:8px;">
                <div>
                  <div class="route-breadcrumb">${escapeHtml(t("ADVANCED DERIVATIVES OPT-IN", "进阶衍生品模块（默认隐藏）"))}</div>
                  <h2 class="card-title">${escapeHtml(t("Wheel Income & Risk-Reward Lab (CSP / Covered Call)", "Wheel 收租与风险回报实验室（卖 Put / 备兑 Call）"))}</h2>
                  <span class="card-subtitle">${escapeHtml(
                    t(
                      "Hidden from regular users by default. Requires an active Membership plus explicit risk opt-in to unlock as a dedicated tab in Portfolio Hub.",
                      "默认不对普通用户开放。需具备有效会员资格并主动确认风险提示（Opt-in）后，才会在投资组合中心显示独立收租与风险回报标签。"
                    )
                  )}</span>
                </div>
                <span class="badge ${isPaid && optedIn ? "badge-pass" : "badge-warn"}">
                  ${escapeHtml(
                    isPaid
                      ? optedIn
                        ? t("OPTED IN", "已开启")
                        : t("MEMBER READY · OPT-IN OFF", "会员可用 · 未开启")
                      : t("MEMBERS ONLY · OPT-IN REQUIRED", "仅限会员 · 需主动开启")
                  )}
                </span>
              </div>
              <div class="membership-tier-body" style="padding-top:12px;">
                ${
                  isPaid
                    ? `
                      <label class="room-checkbox-row" style="align-items:flex-start;">
                        <input type="checkbox" id="chk-wheel-optin" ${optedIn ? "checked" : ""} />
                        <span>${escapeHtml(
                          t(
                            "I understand Cash-Secured Puts and Covered Calls involve assignment risk and capped upside, and I want to enable the Wheel Income & Risk-Reward tab in Portfolio Hub.",
                            "我已知悉现金担保卖 Put（CSP）与备兑卖 Call（CC）涉及接盘下跌风险与上涨收益封顶风险，确认在投资组合中心开启「Wheel 收租与风险回报」独立标签。"
                          )
                        )}</span>
                      </label>
                      ${
                        optedIn
                          ? `<div><button type="button" class="btn-tonal xs" id="btn-open-wheel-lab">${escapeHtml(t("Open Wheel Income & Risk-Reward Lab", "前往 Wheel 收租与风险回报实验室"))}</button></div>`
                          : ""
                      }
                    `
                    : `
                      <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
                        ${escapeHtml(
                          t(
                            "This module is currently locked for non-members so regular investors are not exposed to options workflows. Once your Member or Founding entitlement is active, you can opt in here.",
                            "为避免普通用户误触期权衍生品操作，该模块目前对非会员隐藏。激活正式会员或创始会员权益后，可在此手动开启。"
                          )
                        )}
                      </div>
                    `
                }
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header"><div>
                <h2 class="card-title">${escapeHtml(t("How Membership Works", "会员使用规则"))}</h2>
              </div></div>
              <div class="membership-tier-body">
                <ul class="membership-feature-list">${t(MEMBERSHIP_RULES, MEMBERSHIP_RULES_ZH).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
                <button type="button" class="btn-primary" id="btn-membership-audit">${escapeHtml(t("Open Trade Coach", "打开交易教练"))}</button>
              </div>
            </div>
          </section>`;

        outlet
          .querySelector("#btn-membership-audit")
          ?.addEventListener("click", () => navigateTo("coach"));

        outlet.querySelector("#chk-wheel-optin")?.addEventListener("change", (e) => {
          const next = Boolean(e.target.checked);
          state.wheelLabOptedIn = next;
          try {
            localStorage.setItem(WHEEL_OPTIN_STORAGE_KEY, next ? "1" : "0");
          } catch (_) {}
          notifyStore("wheel_optin");
          showToast(
            next
              ? t("Enabled Wheel Income & Risk-Reward tab in Portfolio Hub", "已在投资组合中心开启「Wheel 收租与风险回报」标签")
              : t("Hidden Wheel Income & Risk-Reward tab", "已关闭并隐藏「Wheel 收租与风险回报」标签"),
            { tone: "info" }
          );
          render();
        });

        outlet.querySelector("#btn-open-wheel-lab")?.addEventListener("click", () => {
          state.portfolioActiveSubtab = "wheel";
          navigateTo("portfolio");
        });
      };

      render();
      unsubStore = subscribeStore((topic) => {
        if (topic === "lang" || topic === "auth" || topic === "wheel_optin") render();
      });
    },
    unmount() {
      if (unsubStore) unsubStore();
      unsubStore = null;
    },
  };
}
