import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./cloudflare/worker.mjs" with { type: "cf-worker" };

const rawBranch = process.env.WORKERS_CI_BRANCH || process.env.GITHUB_HEAD_REF || "preview";
const sanitizedAlias =
  String(rawBranch)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "preview";

export default defineConfig(({ isPreview }) => ({
  accountId: "b5f013e6fb597dfcb5d3c62cddde0073",
  worker: {
    name: "oxide-quant",
    entrypoint,
    compatibilityDate: "2026-12-29",
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    triggers: isPreview
      ? []
      : [
          triggers.scheduled({
            schedule: "*/15 * * * *",
          }),
        ],
    exports: {
      AutonomousBrokerDO: exports.durableObject({
        storage: "sqlite",
      }),
    },
    env: {
      ASSETS: bindings.assets(),
      OXIDE_ENV: bindings.text(isPreview ? "preview" : "production"),
      PREVIEW_ALIAS: bindings.text(sanitizedAlias),
      OXIDE_INTEL_KV: bindings.kv({
        id: "6f917098cb2a421f89d5d1b22f5d0425",
      }),
      BROKER_DO: bindings.durableObject({
        worker: "oxide-quant",
        exportName: "AutonomousBrokerDO",
      }),
      TURNSTILE_SITEKEY: bindings.text(
        process.env.TURNSTILE_SITEKEY || "0x4AAAAAAHHAeBSFVwymEVYQ"
      ),
      TURNSTILE_HOSTNAMES: bindings.text(
        isPreview
          ? `${sanitizedAlias}-oxide-quant.zhifanli2000.workers.dev,oxide-quant.zhifanli2000.workers.dev,zhifanl.github.io,oxidequant.ca,www.oxidequant.ca`
          : "oxide-quant.zhifanli2000.workers.dev,zhifanl.github.io,oxidequant.ca,www.oxidequant.ca"
      ),
    },
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
      },
    },
  },
}));
