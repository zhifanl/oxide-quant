import { executeValidationAudit } from "../services/engine.js";
import { state, subscribeStore } from "../store.js";
import { $, downloadFile, escapeHtml, fmtIsoDate, showToast } from "../utils/format.js";

export function createPageController() {
  let unsubStore = null;
  let activeCategory = "ALL";

  function renderAudit() {
    const rep = state.validationReport;
    if (!rep || !$("audit-tbody")) return;
    $("audit-summary-heading").textContent = `Industry-Standard Invariant Verification — ${rep.passed_count}/${rep.total_checks} Passed`;
    if ($("audit-hero-desc")) {
      $("audit-hero-desc").textContent = `Executes ${rep.total_checks} mathematical, fractal time-series, Anis-Lloyd Hurst, Ledoit-Wolf/HRP covariance, risk-free cash-sweep conservation, purged walk-forward, and market-microstructure invariants directly inside the active Rust engine.`;
    }

    const cats = Array.from(new Set((rep.checks || []).map((c) => c.category)));
    const catWrap = $("audit-category-pills");
    if (catWrap) {
      catWrap.innerHTML = ["ALL", ...cats]
        .map(
          (cat) =>
            `<button type="button" class="filter-pill ${
              activeCategory === cat ? "active" : ""
            }" data-acat="${escapeHtml(cat)}">${
              cat === "ALL" ? `All Domains (${rep.total_checks})` : escapeHtml(cat)
            }</button>`
        )
        .join("");
      catWrap.querySelectorAll("[data-acat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeCategory = btn.dataset.acat;
          renderAudit();
        });
      });
    }

    const visibleChecks = (rep.checks || []).filter(
      (c) => activeCategory === "ALL" || c.category === activeCategory
    );

    $("audit-tbody").innerHTML = visibleChecks
      .map(
        (c) => `
        <tr>
          <td><span class="badge ${c.passed ? "badge-pass" : "badge-fail"}">${
          c.passed ? "PASSED" : "FAILED"
        }</span></td>
          <td style="font-weight:500">${escapeHtml(c.category)}</td>
          <td style="font-weight:600">${escapeHtml(c.name)}</td>
          <td class="mono-val">${escapeHtml(c.measured_value)}</td>
          <td style="color:var(--text-secondary)">${escapeHtml(c.standard_requirement)}</td>
        </tr>`
      )
      .join("");
  }

  return {
    async mount(outlet) {
      const totalCnt = state.validationReport?.total_checks || 16;
      outlet.innerHTML = `
        <section class="route-view active">
          <div class="section-hero">
            <div>
              <div class="route-breadcrumb">PURE QUANT LAB / ENGINE AUDIT</div>
              <h2>Automated Quantitative Engine Invariant Audit</h2>
              <p id="audit-hero-desc">Executes ${totalCnt} mathematical, fractal time-series, risk-coherence, accounting, and market-microstructure invariants directly inside the active Rust engine to verify institutional backtesting integrity.</p>
            </div>
            <div class="hero-actions">
              <button type="button" class="btn-outline" id="btn-export-audit-json">
                <svg class="icon-14"><use href="#ic-download"></use></svg>
                <span>Export Audit Certificate</span>
              </button>
              <button type="button" class="btn-primary" id="btn-rerun-audit">
                <svg class="icon-15"><use href="#ic-shield"></use></svg>
                <span>Run Live Invariant Audit</span>
              </button>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:10px;">
              <h2 class="card-title" id="audit-summary-heading">Industry-Standard Invariant Verification</h2>
              <div class="cmd-filter-bar" id="audit-category-pills" style="padding:0;border:none;background:transparent;flex-wrap:wrap;overflow:visible;"></div>
            </div>
            <div class="table-scroll" style="max-height:none;">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Domain</th>
                    <th>Invariant Specification</th>
                    <th>Measured Proof</th>
                    <th>Standard Requirement</th>
                  </tr>
                </thead>
                <tbody id="audit-tbody"></tbody>
              </table>
            </div>
          </div>
        </section>
      `;

      $("btn-export-audit-json").addEventListener("click", () => {
        if (!state.validationReport) return;
        downloadFile(
          `oxidequant_invariant_audit_${fmtIsoDate(Math.floor(Date.now() / 1000))}.json`,
          "application/json",
          JSON.stringify(
            {
              certified_at: new Date().toISOString(),
              ...state.validationReport,
            },
            null,
            2
          )
        );
      });

      $("btn-rerun-audit").addEventListener("click", async () => {
        $("btn-rerun-audit").disabled = true;
        try {
          const rep = await executeValidationAudit();
          renderAudit();
          showToast(`Engine audit complete: ${rep.passed_count}/${rep.total_checks} invariants passed`);
        } finally {
          if ($("btn-rerun-audit")) $("btn-rerun-audit").disabled = false;
        }
      });

      unsubStore = subscribeStore((topic) => {
        if (topic === "audit") renderAudit();
      });

      if (!state.validationReport) await executeValidationAudit();
      renderAudit();
    },

    unmount() {
      if (unsubStore) unsubStore();
    },
  };
}
