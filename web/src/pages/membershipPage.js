import {
  MEMBERSHIP_RULES,
  MEMBERSHIP_RULES_ZH,
  MEMBERSHIP_TIERS,
} from "../services/membership.js";
import { t } from "../utils/i18n.js";
import { escapeHtml } from "../utils/format.js";

export function createPageController({ navigateTo }) {
  return {
    async mount(outlet) {
      outlet.innerHTML = `
        <section class="route-view active">
          <div class="section-hero">
            <div>
              <div class="route-breadcrumb">PRIVATE MEMBERSHIP</div>
              <h2>Public Proof. Private Terminal.</h2>
              <p>OxideQuant is a members-only quant club. Anyone can read the audit evidence; the terminal itself opens with a private access code and a membership.</p>
            </div>
          </div>
          <div class="kpi-grid">
            ${MEMBERSHIP_TIERS.map(
              (tier) => `
              <div class="surface-card">
                <div class="card-header"><div>
                  <h2 class="card-title">${escapeHtml(t(tier.name, tier.nameZh))}</h2>
                  <span class="card-subtitle">${escapeHtml(t(tier.tagline, tier.taglineZh))}</span>
                </div></div>
                <div style="padding:0 15px 14px;">
                  <div class="kpi-value">${escapeHtml(t(tier.priceLabel, tier.priceLabelZh))}</div>
                  ${tier.altPriceLabel ? `<div class="kpi-sub">${escapeHtml(t(tier.altPriceLabel, tier.altPriceLabelZh))}</div>` : ""}
                  <ul>
                    ${t(tier.features, tier.featuresZh).map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
                  </ul>
                </div>
              </div>`
            ).join("")}
          </div>
          <div class="surface-card">
            <div class="card-header"><div>
              <h2 class="card-title">How Membership Works</h2>
            </div></div>
            <div style="padding:0 15px 14px;">
              <ul>${t(MEMBERSHIP_RULES, MEMBERSHIP_RULES_ZH).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
              <button type="button" class="btn-primary" id="btn-membership-audit">${t("Open Trade Coach", "打开 Trade Coach")}</button>
            </div>
          </div>
        </section>`;
      outlet
        .querySelector("#btn-membership-audit")
        ?.addEventListener("click", () => navigateTo("coach"));
    },
    unmount() {},
  };
}
