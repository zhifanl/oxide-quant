import { initSync } from "./oxide_wasm.js";
import * as wasmExports from "./oxide_wasm.js";
import wasmModule from "./oxide_wasm_bg.wasm";

let initialized = false;

export function getWasm() {
  if (!initialized) {
    initSync({ module: wasmModule });
    initialized = true;
  }
  return wasmExports;
}
