#!/usr/bin/env node
/**
 * Zero-dependency Cloudflare Workers Direct Upload + Static Assets + SQLite Durable Object
 * deployer & post-deploy invariant verifier for Cloudflare Workers Builds & GitHub Actions.
 * Usage: `node ./scripts/deploy-cloudflare.mjs [--preview]`
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ACCOUNT_ID =
  process.env.CLOUDFLARE_ACCOUNT_ID || "b5f013e6fb597dfcb5d3c62cddde0073";
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const SCRIPT_NAME = process.env.CLOUDFLARE_WORKER_NAME || "oxide-quant";
const SUBDOMAIN = process.env.CLOUDFLARE_SUBDOMAIN || "zhifanli2000";
const KV_NAMESPACE_ID =
  process.env.OXIDE_INTEL_KV_ID || "6f917098cb2a421f89d5d1b22f5d0425";
const TURNSTILE_SITEKEY =
  process.env.TURNSTILE_SITEKEY || "0x4AAAAAAHHAeBSFVwymEVYQ";
const IS_PREVIEW = process.argv.includes("--preview");

if (!API_TOKEN) {
  console.error("Missing CLOUDFLARE_API_TOKEN environment variable.");
  process.exit(1);
}

const API_BASE = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}`;

function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".wasm": "application/wasm",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
  };
  return map[ext] || "application/octet-stream";
}

function collectAssets(dir, prefix = "") {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    if (
      e.name === ".nojekyll" ||
      e.name === ".assetsignore" ||
      e.name === "_headers" ||
      e.name === "_redirects" ||
      e.name === ".DS_Store" ||
      e.name.endsWith(".map")
    ) {
      continue;
    }
    const full = path.join(dir, e.name);
    const rel = `${prefix}/${e.name}`;
    if (e.isDirectory()) {
      files.push(...collectAssets(full, rel));
    } else if (e.isFile()) {
      const bytes = fs.readFileSync(full);
      const b64 = bytes.toString("base64");
      const ext = path.extname(e.name).slice(1);
      const hash = crypto
        .createHash("sha256")
        .update(b64 + ext)
        .digest("hex")
        .slice(0, 32);
      files.push({
        relPath: rel,
        fullPath: full,
        hash,
        size: bytes.length,
        b64,
        mime: mimeFor(full),
      });
    }
  }
  return files;
}

async function cfFetch(url, options = {}, token = API_TOKEN, retries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, {
        ...options,
        signal: options.signal || AbortSignal.timeout(25_000),
        headers: {
          Authorization: `Bearer ${token}`,
          ...(options.headers || {}),
        },
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) {
        const err = new Error(
          `Cloudflare API ${resp.status} on ${url}: ${JSON.stringify(json.errors || json)}`
        );
        err.status = resp.status;
        if (resp.status >= 500 && attempt < retries) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw err;
      }
      return json;
    } catch (err) {
      lastErr = err;
      if (err?.status && err.status < 500) throw err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr;
}

async function verifyLiveDeployment(baseUrl, expectedVersion) {
  let lastSnapshot = "no response";
  const inviteCode = String(process.env.INVITE_CODE || "").trim();
  let authHeaders = {};
  let unauthGateStatus = 0;

  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      if (inviteCode && (!authHeaders["X-Oxide-Invite-Token"] || unauthGateStatus !== 401)) {
        const [unauthProbe, verifyResp] = await Promise.all([
          fetch(`${baseUrl}/api/validate`, { signal: AbortSignal.timeout(12_000) }),
          fetch(`${baseUrl}/api/invite/verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: inviteCode }),
            signal: AbortSignal.timeout(12_000),
          }),
        ]);
        unauthGateStatus = unauthProbe.status;
        const verifyBody = verifyResp.ok ? await verifyResp.json() : null;
        if (verifyBody?.invite_token) {
          authHeaders = { "X-Oxide-Invite-Token": verifyBody.invite_token };
        }
      }
      const [hResp, vResp, cResp, iResp, pResp] = await Promise.all([
        fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(12_000) }),
        fetch(`${baseUrl}/api/validate`, { headers: authHeaders, signal: AbortSignal.timeout(12_000) }),
        fetch(`${baseUrl}/api/catalog`, { headers: authHeaders, signal: AbortSignal.timeout(12_000) }),
        fetch(`${baseUrl}/api/invite/status`, { headers: authHeaders, signal: AbortSignal.timeout(12_000) }),
        fetch(`${baseUrl}/api/market-pulse`, { headers: authHeaders, signal: AbortSignal.timeout(15_000) }),
      ]);
      if (!inviteCode) {
        // Unauthenticated smoke: public endpoints 200, protected API 401.
        if (hResp.ok && iResp.ok && vResp.status === 401) {
          const [health, invite] = await Promise.all([hResp.json(), iResp.json()]);
          const verOk = !expectedVersion || health.version === expectedVersion;
          lastSnapshot = JSON.stringify({
            version: health.version,
            expectedVersion,
            inviteRequired: invite?.required,
            protectedStatus: vResp.status,
          });
          if (health.status === "ok" && verOk && invite?.required === true) {
            return {
              health,
              audit: { passed_count: 0, total_checks: 0 },
              sectorsCount: 0,
            };
          }
        } else {
          lastSnapshot = `HTTP statuses: health=${hResp.status} validate=${vResp.status} invite=${iResp.status}`;
        }
      } else if (hResp.ok && vResp.ok && cResp.ok && iResp.ok && pResp.ok) {
        const [health, audit, catalog, invite, pulse] = await Promise.all([
          hResp.json(),
          vResp.json(),
          cResp.json(),
          iResp.json(),
          pResp.json(),
        ]);
        const verOk = !expectedVersion || health.version === expectedVersion;
        lastSnapshot = JSON.stringify({
          version: health.version,
          expectedVersion,
          auditPassed: audit.all_passed,
          auditTotal: audit.total_checks,
          strategies: catalog?.strategies?.length,
          inviteRequired: invite?.required,
          unauthGateStatus,
          sectors: pulse?.sectors?.length,
        });
        if (
          health.status === "ok" &&
          verOk &&
          unauthGateStatus === 401 &&
          audit.all_passed &&
          audit.total_checks >= 20 &&
          Array.isArray(catalog?.strategies) &&
          catalog.strategies.length === 8 &&
          invite?.required === true &&
          Array.isArray(pulse?.sectors) &&
          pulse.sectors.length >= 20
        ) {
          return { health, audit, sectorsCount: pulse.sectors.length };
        }
      } else {
        lastSnapshot = `HTTP statuses: health=${hResp.status} validate=${vResp.status} catalog=${cResp.status} invite=${iResp.status} pulse=${pResp.status}`;
      }
    } catch (err) {
      lastSnapshot = err?.message || String(err);
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  console.error(`Post-deploy smoke check last snapshot: ${lastSnapshot}`);
  return null;
}

function appendStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  try {
    fs.appendFileSync(summaryPath, `${markdown}\n`, "utf8");
  } catch (_) {}
}

async function main() {
  const distDir = path.resolve("dist");
  const assets = collectAssets(distDir);
  const manifest = {};
  const byHash = new Map();
  for (const a of assets) {
    manifest[a.relPath] = { hash: a.hash, size: a.size };
    byHash.set(a.hash, a);
  }

  console.log(`Registering ${assets.length} static assets with Cloudflare Workers...`);
  const session = await cfFetch(
    `${API_BASE}/workers/scripts/${SCRIPT_NAME}/assets-upload-session`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manifest }),
    }
  );

  let completionJwt = session.result.jwt;
  const buckets = session.result.buckets || [];
  for (let i = 0; i < buckets.length; i++) {
    const form = new FormData();
    for (const hash of buckets[i]) {
      const item = byHash.get(hash);
      if (!item) continue;
      form.append(hash, new Blob([item.b64], { type: item.mime }), hash);
    }
    const up = await cfFetch(
      `${API_BASE}/workers/assets/upload?base64=true`,
      { method: "POST", body: form },
      session.result.jwt
    );
    if (up.result?.jwt) completionJwt = up.result.jwt;
  }

  const headersText = fs.existsSync(path.join(distDir, "_headers"))
    ? fs.readFileSync(path.join(distDir, "_headers"), "utf8")
    : undefined;

  let scriptExists = false;
  try {
    const list = await cfFetch(`${API_BASE}/workers/scripts`);
    scriptExists = (list.result || []).some((s) => s.id === SCRIPT_NAME);
  } catch (err) {
    if (err?.status !== 404) {
      throw new Error(`Unable to inspect existing Workers scripts: ${err.message}`);
    }
  }

  const rawBranch =
    process.env.GITHUB_HEAD_REF ||
    process.env.WORKERS_CI_BRANCH ||
    "preview";
  const branchAlias =
    String(rawBranch)
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "preview";
  const commitSha = (
    process.env.GITHUB_SHA ||
    process.env.WORKERS_CI_COMMIT_SHA ||
    "local"
  ).slice(0, 7);

  const metadata = {
    main_module: "worker.mjs",
    compatibility_date: "2026-12-29",
    compatibility_flags: ["nodejs_compat"],
    assets: {
      jwt: completionJwt,
      config: {
        not_found_handling: "single-page-application",
        run_worker_first: ["/api/*"],
        ...(headersText ? { _headers: headersText } : {}),
      },
    },
    bindings: [
      { type: "assets", name: "ASSETS" },
      { type: "plain_text", name: "OXIDE_ENV", text: IS_PREVIEW ? "preview" : "production" },
      { type: "plain_text", name: "PREVIEW_ALIAS", text: branchAlias },
      { type: "kv_namespace", name: "OXIDE_INTEL_KV", namespace_id: KV_NAMESPACE_ID },
      {
        type: "durable_object_namespace",
        name: "BROKER_DO",
        class_name: "AutonomousBrokerDO",
      },
      {
        type: "plain_text",
        name: "TURNSTILE_HOSTNAMES",
        text: IS_PREVIEW
          ? `${branchAlias}-${SCRIPT_NAME}.${SUBDOMAIN}.workers.dev,${SCRIPT_NAME}.${SUBDOMAIN}.workers.dev,zhifanl.github.io,oxidequant.ca,www.oxidequant.ca`
          : `${SCRIPT_NAME}.${SUBDOMAIN}.workers.dev,zhifanl.github.io,oxidequant.ca,www.oxidequant.ca`,
      },
      {
        type: "plain_text",
        name: "ALLOWED_ORIGINS",
        text: "https://oxidequant.ca,https://www.oxidequant.ca",
      },
      ...(TURNSTILE_SITEKEY
        ? [{ type: "plain_text", name: "TURNSTILE_SITEKEY", text: TURNSTILE_SITEKEY }]
        : []),
    ],
    ...(IS_PREVIEW ? {} : { keep_bindings: ["secret_text"] }),
    observability: {
      enabled: true,
      logs: { enabled: true, invocation_logs: true, head_sampling_rate: 1 },
      traces: { enabled: true, head_sampling_rate: 0.1 },
    },
  };

  if (IS_PREVIEW) {
    metadata.annotations = {
      "workers/alias": branchAlias,
      "workers/message": `Preview (${commitSha})`,
    };
  } else if (!scriptExists) {
    metadata.migrations = {
      new_tag: "v1",
      new_sqlite_classes: ["AutonomousBrokerDO"],
    };
  }

  const form = new FormData();
  form.append(
    "metadata",
    new Blob([JSON.stringify(metadata)], { type: "application/json" })
  );

  for (const modName of [
    "worker.mjs",
    "brokerDO.mjs",
    "edgeSecurity.mjs",
    "entitlements.mjs",
    "stripeBilling.mjs",
    "geminiAi.mjs",
    "marketData.mjs",
    "secEdgar.mjs",
    "wasmEngine.mjs",
  ]) {
    const src = fs.readFileSync(path.resolve("cloudflare", modName), "utf8");
    form.append(
      modName,
      new Blob([src], { type: "application/javascript+module" }),
      modName
    );
  }

  form.append(
    "oxide_wasm.js",
    new Blob([fs.readFileSync(path.resolve("dist/pkg/oxide_wasm.js"), "utf8")], {
      type: "application/javascript+module",
    }),
    "oxide_wasm.js"
  );
  form.append(
    "oxide_wasm_bg.wasm",
    new Blob([fs.readFileSync(path.resolve("dist/pkg/oxide_wasm_bg.wasm"))], {
      type: "application/wasm",
    }),
    "oxide_wasm_bg.wasm"
  );

  let targetUrl = `https://${SCRIPT_NAME}.${SUBDOMAIN}.workers.dev`;
  if (IS_PREVIEW) {
    const ver = await cfFetch(`${API_BASE}/workers/scripts/${SCRIPT_NAME}/versions`, {
      method: "POST",
      body: form,
    });
    targetUrl = `https://${branchAlias}-${SCRIPT_NAME}.${SUBDOMAIN}.workers.dev`;
    console.log(`Uploaded Cloudflare Worker Preview (${ver.result?.id}): ${targetUrl}`);
  } else {
    await cfFetch(`${API_BASE}/workers/scripts/${SCRIPT_NAME}`, {
      method: "PUT",
      body: form,
    });
    await cfFetch(`${API_BASE}/workers/scripts/${SCRIPT_NAME}/schedules`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([{ cron: "*/15 * * * *" }]),
    });
    await cfFetch(`${API_BASE}/workers/scripts/${SCRIPT_NAME}/subdomain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true, previews_enabled: true }),
    });
    console.log(`Deployed Production Cloudflare Worker: ${targetUrl}`);
  }

  const pkgVer = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8")).version;
  const verified = await verifyLiveDeployment(targetUrl, pkgVer);
  if (verified) {
    console.log(
      `Live Edge Verification Passed: v${verified.health.version} (${verified.health.edge_colo}) — ${verified.audit.passed_count}/${verified.audit.total_checks} invariants green, ${verified.sectorsCount} sectors live.`
    );
    appendStepSummary(
      `### Cloudflare Edge Deployment Succeeded\n` +
        `- **Target URL:** [${targetUrl}](${targetUrl})\n` +
        `- **Runtime:** \`${verified.health.engine}\` v\`${verified.health.version}\` (Colo: \`${verified.health.edge_colo}\`)\n` +
        `- **Quantitative Invariant Audit:** \`${verified.audit.passed_count}/${verified.audit.total_checks}\` checks passed\n` +
        `- **Live Sector Heatmap:** \`${verified.sectorsCount}\` sectors live\n` +
        `- **Static Assets Registered:** \`${assets.length}\` files`
    );
  } else {
    appendStepSummary(
      `### Cloudflare Edge Smoke Verification Failed\n- **Target URL:** [${targetUrl}](${targetUrl})`
    );
    throw new Error(
      `Post-deploy smoke check (/api/health v${pkgVer} + 20/20 /api/validate + /api/market-pulse) failed on ${targetUrl}`
    );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "deploy_failed");
  process.exit(1);
});
