import {
  MEMBERSHIP_RULES,
  MEMBERSHIP_RULES_ZH,
  MEMBERSHIP_TIERS,
} from "../services/membership.js";
import { subscribeStore } from "../store.js";
import { t } from "../utils/i18n.js";
import { escapeHtml } from "../utils/format.js";

export function createPageController({ navigateTo }) {
  let unsubStore = null;

  return {
    async mount(outlet) {
      const render = () => {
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
      };

      render();
      unsubStore = subscribeStore((topic) => {
        if (topic === "lang") render();
      });
    },
    unmount() {
      if (unsubStore) unsubStore();
      unsubStore = null;
    },
  };
}
