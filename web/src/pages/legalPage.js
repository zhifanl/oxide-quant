import { buildRouteHref } from "../router.js";
import {
  getLegalDocument,
  LEGAL_CONTACT_EMAIL,
  LEGAL_JURISDICTION,
  LEGAL_LAST_UPDATED,
  LEGAL_REVIEW_BANNER,
  LEGAL_TAB_META,
  normalizeLegalTab,
} from "../services/legalContent.js";
import { state, subscribeStore } from "../store.js";
import { escapeHtml } from "../utils/format.js";
import { t } from "../utils/i18n.js";

function renderSection(sec) {
  const paras = (sec.paragraphs || [])
    .map((p) => `<p class="legal-para">${escapeHtml(p)}</p>`)
    .join("");
  const bullets =
    sec.bullets && sec.bullets.length
      ? `<ul class="legal-bullet-list">${sec.bullets
          .map((b) => `<li>${escapeHtml(b)}</li>`)
          .join("")}</ul>`
      : "";
  return `
    <article class="legal-section">
      <h3 class="legal-section-heading">${escapeHtml(sec.heading)}</h3>
      ${paras}
      ${bullets}
    </article>
  `;
}

export function createPageController({ navigateTo }) {
  let unsubStore = null;

  return {
    async mount(outlet) {
      const render = () => {
        const activeTab = normalizeLegalTab(state.legalActiveTab || state.activeRoute);
        const doc = getLegalDocument(activeTab, state.lang);
        const reviewNotice = state.lang === "zh" ? LEGAL_REVIEW_BANNER.zh : LEGAL_REVIEW_BANNER.en;

        outlet.innerHTML = `
          <section class="route-view active legal-hub-view">
            <div class="section-hero">
              <div>
                <div class="route-breadcrumb">${escapeHtml(t("LEGAL & COMPLIANCE HUB", "法律与合规中心"))}</div>
                <h2>${escapeHtml(doc.title)}</h2>
                <p>${escapeHtml(doc.subtitle)}</p>
              </div>
              <div class="hero-actions">
                <button type="button" class="btn-outline compact" id="btn-legal-print">
                  <svg class="icon-14"><use href="#ic-printer"></use></svg>
                  <span>${escapeHtml(t("Print / Save PDF", "打印 / 另存为 PDF"))}</span>
                </button>
                <a href="${buildRouteHref("membership")}" class="btn-tonal compact" data-route="membership">
                  <span>${escapeHtml(t("Membership", "会员体系"))}</span>
                </a>
                <a href="${buildRouteHref("home")}" class="btn-outline compact" data-route="home">
                  <span>${escapeHtml(t("Back to App", "返回主页"))}</span>
                </a>
              </div>
            </div>

            <div class="page-subtabs legal-tabs-bar" role="tablist" aria-label="${escapeHtml(
              t("Legal documents", "法律文档")
            )}">
              ${LEGAL_TAB_META.map((tab) => {
                const isActive = tab.id === activeTab;
                return `
                  <a
                    href="${buildRouteHref(tab.route)}"
                    class="subtab-btn ${isActive ? "active" : ""}"
                    role="tab"
                    aria-selected="${isActive ? "true" : "false"}"
                    data-route="${tab.route}"
                    data-legal-tab="${tab.id}"
                  >${escapeHtml(state.lang === "zh" ? tab.labelZh : tab.labelEn)}</a>
                `;
              }).join("")}
            </div>

            <div class="info-callout tax-disclaimer legal-review-banner" role="note">
              <strong>${escapeHtml(t("LEGAL REVIEW RECOMMENDED", "建议律师审核"))}:</strong>
              ${escapeHtml(reviewNotice)}
            </div>

            <div class="surface-card legal-doc-card">
              <div class="card-header" style="flex-wrap:wrap;gap:10px;">
                <div>
                  <h2 class="card-title">${escapeHtml(doc.title)}</h2>
                  <span class="card-subtitle">
                    ${escapeHtml(t("Effective Date", "生效日期"))}: ${escapeHtml(LEGAL_LAST_UPDATED)}
                    · ${escapeHtml(t("Jurisdiction", "适用法域"))}: ${escapeHtml(LEGAL_JURISDICTION)}
                    · ${escapeHtml(t("Contact", "联系邮箱"))}: ${escapeHtml(LEGAL_CONTACT_EMAIL)}
                  </span>
                </div>
                <span class="pill-tag mono-val">${escapeHtml(
                  state.lang === "zh" ? "简体中文 · EN/中文 双语" : "EN · Bilingual EN/中文"
                )}</span>
              </div>

              <div class="legal-doc-body">
                <div class="info-callout legal-summary-callout">
                  ${escapeHtml(doc.summaryCallout)}
                </div>
                ${doc.sections.map(renderSection).join("")}
              </div>
            </div>
          </section>
        `;

        outlet.querySelector("#btn-legal-print")?.addEventListener("click", () => {
          window.print();
        });

        outlet.querySelectorAll("[data-legal-tab]").forEach((el) => {
          el.addEventListener("click", (e) => {
            e.preventDefault();
            const targetTab = normalizeLegalTab(el.dataset.legalTab);
            state.legalActiveTab = targetTab;
            navigateTo(targetTab);
          });
        });
      };

      render();
      unsubStore = subscribeStore((topic) => {
        if (topic === "lang" || topic === "route") {
          render();
        }
      });
    },

    unmount() {
      if (unsubStore) unsubStore();
      unsubStore = null;
    },
  };
}
