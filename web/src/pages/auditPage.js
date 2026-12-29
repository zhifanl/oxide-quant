import { executeValidationAudit } from "../services/engine.js";
import { state, subscribeStore } from "../store.js";
import { $, escapeHtml, showToast } from "../utils/format.js";

export function createPageController() {
  let unsubStore = null;

  function renderAudit() {
    const rep = state.validationReport;
    if (!rep || !$("audit-tbody")) return;
    $("audit-summary-heading").textContent = `Industry-Standard Invariant Verification — ${rep.passed_count}/${rep.total_checks} Passed`;
    $("audit-tbody").innerHTML = (rep.checks || [])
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
      outlet.innerHTML = `
        <section class="route-view active">
          <div class="section-hero">
            <div>
              <div class="route-breadcrumb">PURE QUANT LAB / ENGINE AUDIT</div>
              <h2>Automated Quantitative Engine Invariant Audit</h2>
              <p>Executes 12 mathematical, fractal time-series, risk-coherence, accounting, and market-microstructure invariants directly inside the active Rust engine to verify institutional backtesting integrity.</p>
            </div>
            <button type="button" class="btn-primary" id="btn-rerun-audit">
              <svg class="icon-15"><use href="#ic-shield"></use></svg>
              <span>Run Live Invariant Audit</span>
            </button>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <h2 class="card-title" id="audit-summary-heading">Industry-Standard Invariant Verification</h2>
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
