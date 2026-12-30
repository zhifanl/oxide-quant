import { MEMBERSHIP_RULES, MEMBERSHIP_TIERS } from "../services/membership.js";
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
                  <h2 class="card-title">${escapeHtml(tier.name)}</h2>
                  <span class="card-subtitle">${escapeHtml(tier.tagline)}</span>
                </div></div>
                <div style="padding:0 15px 14px;">
                  <div class="kpi-value">${escapeHtml(tier.priceLabel)}</div>
                  ${tier.altPriceLabel ? `<div class="kpi-sub">${escapeHtml(tier.altPriceLabel)}</div>` : ""}
                  <ul>
                    ${tier.features.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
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
              <ul>${MEMBERSHIP_RULES.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
              <button type="button" class="btn-primary" id="btn-membership-audit">Run the 60-Second Audit</button>
            </div>
          </div>
        </section>`;
      outlet
        .querySelector("#btn-membership-audit")
        ?.addEventListener("click", () => navigateTo("terminal"));
    },
    unmount() {},
  };
}
