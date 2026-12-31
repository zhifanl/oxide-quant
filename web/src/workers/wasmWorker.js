/**
 * Dedicated Browser-WASM Web Worker offloading heavy multi-decade backtests,
 * 8-model Arena sweeps, 54-grid Walk-Forward Optimization, HRP/Markowitz Portfolio
 * & Crisis Replay, and Trading Psychology audits off the main UI thread (0ms CF CPU).
 */

let wasmInitPromise = null;

async function getWasm() {
  if (!wasmInitPromise) {
    wasmInitPromise = import("../../pkg/oxide_wasm.js?v=6.10.0").then(async (mod) => {
      await mod.default();
      return mod;
    });
  }
  return wasmInitPromise;
}

const ALLOWED_METHODS = new Set([
  "wasm_run_backtest_json",
  "wasm_compare_strategies_json",
  "wasm_optimize_strategy_json",
  "wasm_run_portfolio_json",
  "wasm_analyze_trading_psychology_json",
  "wasm_build_canadian_tax_report_json",
  "wasm_build_investor_dossier_json",
  "wasm_run_screener_json",
  "wasm_run_comparator_json",
  "wasm_compute_dcf_json",
  "wasm_compute_drip_json",
  "wasm_evaluate_portfolio_disciplines_json",
  "wasm_run_validation_suite_json",
  "wasm_catalog_json",
]);

self.onmessage = async (event) => {
  const { id, fnName, payloadJson } = event.data || {};
  if (!id || !ALLOWED_METHODS.has(fnName)) {
    self.postMessage({ id, ok: false, error: `Unsupported worker method: ${String(fnName)}` });
    return;
  }
  try {
    const wasm = await getWasm();
    const fn = wasm[fnName];
    if (typeof fn !== "function") {
      throw new Error(`WASM export missing: ${fnName}`);
    }
    const raw = payloadJson === undefined ? fn() : fn(payloadJson);
    self.postMessage({ id, ok: true, result: raw });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
