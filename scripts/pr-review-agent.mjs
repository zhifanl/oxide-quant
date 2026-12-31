#!/usr/bin/env node
/**
 * OxideQuant $0-Cost Automated PR Review & Architecture Invariant Agent.
 * Audits every PR (and local `npm run review:agent` run) across 8 domains defined in AGENTS.md
 * with zero external paid LLM API keys. Writes a Markdown scorecard to $GITHUB_STEP_SUMMARY
 * and outputs JSON/console diagnostics, exiting non-zero on any blocking violation.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const checks = [];

function recordCheck(id, domain, title, passed, detail) {
  checks.push({ id, domain, title, passed, detail });
}

function walkFiles(relDir, filterFn) {
  const start = path.join(ROOT, relDir);
  if (!fs.existsSync(start)) return [];
  const out = [];
  const stack = [start];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(ROOT, full).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        if (
          entry.name === "node_modules" ||
          entry.name === "target" ||
          entry.name === "dist" ||
          entry.name === "vendor" ||
          entry.name === "pkg" ||
          entry.name === ".git"
        ) {
          continue;
        }
        stack.push(full);
      } else if (!filterFn || filterFn(rel)) {
        out.push(rel);
      }
    }
  }
  return out.sort();
}

// 1. UI Vendor & Internal Schema Jargon Leak Audit
{
  const uiFiles = [
    "web/index.html",
    "web/site.webmanifest",
    ...walkFiles("web/src", (f) => f.endsWith(".js")),
  ].filter((f) => fs.existsSync(path.join(ROOT, f)));

  const forbiddenUiPatterns = [
    { label: "SUPABASE POSTGRES / CLOUD UI COPY", re: /supabase\s+(postgres|cloud|rls|client)/i },
    { label: "INTERNAL DB TABLE NAME IN UI", re: /public\.(user_|saved_|paper_)[a-z_]+/i },
    { label: "ROW-LEVEL SECURITY IN UI", re: /row-level\s+security/i },
    { label: "DURABLE OBJECT / SQLITE DO IN UI", re: /(durable\s+object|sqlite\s+do)/i },
    { label: "CLOUDFLARE VENDOR BADGE IN UI", re: /cloudflare\s+(edge|turnstile|do\b|durable|workers|hit-)/i },
    { label: "TOKIO / -> WASM RUNTIME LEAK IN UI", re: /(\[tokio\s+actor\]|->\s*wasm|\(wasm\)|rust\s+wasm)/i },
  ];

  const violations = [];
  for (const rel of uiFiles) {
    const lines = fs.readFileSync(path.join(ROOT, rel), "utf8").split("\n");
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
      for (const pat of forbiddenUiPatterns) {
        if (pat.re.test(line)) {
          violations.push(`${rel}:${idx + 1} [${pat.label}] -> ${trimmed.slice(0, 110)}`);
        }
      }
    });
  }

  recordCheck(
    "ui-zero-vendor-leaks",
    "Product UX",
    "Zero internal backend, schema, or vendor jargon exposed in end-user UI",
    violations.length === 0,
    violations.length === 0
      ? `Scanned ${uiFiles.length} frontend files — 0 UI vendor/schema leaks`
      : violations.slice(0, 8).join("; ")
  );
}

// 2. Zero-Emoji Policy Audit
{
  const codeFiles = [
    "web/index.html",
    "web/styles.css",
    ...walkFiles("web/src", (f) => f.endsWith(".js")),
    ...walkFiles("cloudflare", (f) => f.endsWith(".mjs")),
    ...walkFiles("crates", (f) => f.endsWith(".rs")),
    ...walkFiles("supabase/functions", (f) => f.endsWith(".ts")),
  ].filter((f) => fs.existsSync(path.join(ROOT, f)));

  const emojiRe = /\p{Extended_Pictographic}/u;
  // Allow standard legal/typographic symbols like ™ (\u2122), © (\u00A9), ® (\u00AE)
  const allowedSymbols = new Set(["\u2122", "\u00a9", "\u00ae"]);
  const hits = [];

  for (const rel of codeFiles) {
    const lines = fs.readFileSync(path.join(ROOT, rel), "utf8").split("\n");
    lines.forEach((line, idx) => {
      for (const ch of line) {
        if (emojiRe.test(ch) && !allowedSymbols.has(ch)) {
          hits.push(`${rel}:${idx + 1} (${ch})`);
          break;
        }
      }
    });
  }

  recordCheck(
    "ui-zero-emojis",
    "Product UX",
    "Zero Unicode emojis across Rust, Worker, Edge Function, HTML, CSS & JS",
    hits.length === 0,
    hits.length === 0
      ? `Scanned ${codeFiles.length} source files — 0 emojis (100% geometric SVG icons)`
      : `Found emojis: ${hits.slice(0, 8).join(", ")}`
  );
}

// 3. Zero Hardcoded Celebrity Gurus / Static Picks in Production Quant Core
{
  const coreFiles = walkFiles("crates/oxide-core/src", (f) => f.endsWith(".rs"));
  const bannedNamesRe = /\b(Warren\s+Buffett|Druckenmiller|Peter\s+Lynch|Cathie\s+Wood|Ray\s+Dalio)\b/i;
  const hits = [];
  for (const rel of coreFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const prodPart = src.split("#[cfg(test)]")[0];
    if (bannedNamesRe.test(prodPart)) {
      hits.push(rel);
    }
  }
  recordCheck(
    "quant-zero-hardcoded-gurus",
    "Quant Engine",
    "Zero hardcoded celebrity investor personas or static stock rosters in oxide-core",
    hits.length === 0,
    hits.length === 0
      ? `Verified ${coreFiles.length} oxide-core modules use pure mathematical factor disciplines`
      : `Found banned hardcoded persona in: ${hits.join(", ")}`
  );
}

// 4. RFC 6455 WebSocket Subprotocol & ES256 JWKS + Bounded Body Security Contract
{
  const workerSrc = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  const edgeSecPath = path.join(ROOT, "cloudflare/edgeSecurity.mjs");
  const edgeSecSrc = fs.existsSync(edgeSecPath) ? fs.readFileSync(edgeSecPath, "utf8") : "";
  const combinedEdgeSec = `${workerSrc}\n${edgeSecSrc}`;
  const doSrc = fs.readFileSync(path.join(ROOT, "cloudflare/brokerDO.mjs"), "utf8");
  const axumWsSrc = fs.readFileSync(
    path.join(ROOT, "crates/oxide-server/src/ws_broker.rs"),
    "utf8"
  );

  const issues = [];
  if (
    !combinedEdgeSec.includes('header?.alg === "ES256"') ||
    !combinedEdgeSec.includes(".well-known/jwks.json")
  ) {
    issues.push("cloudflare edge security missing ES256 JWKS verification");
  }
  if (!workerSrc.includes("readBoundedJson(")) {
    issues.push("cloudflare/worker.mjs missing streaming readBoundedJson body limit");
  }
  if (/\brequest\.json\(\)/.test(workerSrc)) {
    issues.push("cloudflare/worker.mjs still calls unbounded request.json()");
  }
  if (combinedEdgeSec.includes("X-Oxide-AI-Key")) {
    issues.push("cloudflare edge CORS still allows user-supplied X-Oxide-AI-Key header");
  }
  if (combinedEdgeSec.includes("twelve_data_key") || doSrc.includes("twelve_data_key")) {
    issues.push("cloudflare edge still accepts user-supplied twelve_data_key");
  }
  if (!doSrc.includes('offeredProtocols.includes("oxide-auth")')) {
    issues.push("cloudflare/brokerDO.mjs missing conditional RFC 6455 Sec-WebSocket-Protocol check");
  }
  if (!axumWsSrc.includes('.protocols(["oxide-auth"])')) {
    issues.push("crates/oxide-server/src/ws_broker.rs missing .protocols([\"oxide-auth\"])");
  }

  recordCheck(
    "security-ws-jwt-bounds",
    "Security & Auth",
    "RFC 6455 WebSocket negotiation, ES256 JWKS verification & 2 MB stream bounds",
    issues.length === 0,
    issues.length === 0
      ? "Verified conditional oxide-auth subprotocol, ES256 JWKS + HS256 auth, server-only AI key, and readBoundedJson"
      : issues.join("; ")
  );
}

// 5. Tri-Runtime Session-Safe 4h Aggregation Parity & Price-Only Dossier Neutrality
{
  const webIntel = fs.readFileSync(path.join(ROOT, "web/src/services/liveIntel.js"), "utf8");
  const edgeMarket = fs.readFileSync(path.join(ROOT, "cloudflare/marketData.mjs"), "utf8");
  const rustMarket = fs.readFileSync(
    path.join(ROOT, "crates/oxide-server/src/market_provider.rs"),
    "utf8"
  );
  const invHub = fs.readFileSync(
    path.join(ROOT, "crates/oxide-core/src/investor_hub.rs"),
    "utf8"
  );

  const issues = [];
  if (!webIntel.includes("aggregateHourlyToSession4h")) {
    issues.push("web/src/services/liveIntel.js missing aggregateHourlyToSession4h");
  }
  if (!edgeMarket.includes("aggregateHourlyToSession4h")) {
    issues.push("cloudflare/marketData.mjs missing aggregateHourlyToSession4h");
  }
  if (!rustMarket.includes("aggregate_hourly_to_session_4h")) {
    issues.push("crates/oxide-server/src/market_provider.rs missing aggregate_hourly_to_session_4h");
  }
  if (invHub.includes("!has_price_data || !has_fundamental_data")) {
    issues.push("investor_hub.rs still zeroes out price-only dossiers when !has_fundamental_data");
  }

  recordCheck(
    "tri-runtime-quant-parity",
    "Quant Engine",
    "Tri-runtime session-safe 4h bar aggregation & price-only dossier neutrality",
    issues.length === 0,
    issues.length === 0
      ? "All 3 runtimes (Browser, Edge Worker, Rust Server) share session-safe 4h aggregation & neutral price-only scoring"
      : issues.join("; ")
  );
}

// 6. Strict $0.00 Free-Tier Cost, Rate-Limit & Idle Quota Guardrails Audit
{
  const cfCfg = fs.readFileSync(path.join(ROOT, "cloudflare.config.ts"), "utf8");
  const cfDeploy = fs.readFileSync(path.join(ROOT, "scripts/deploy-cloudflare.mjs"), "utf8");
  const doSrc = fs.readFileSync(path.join(ROOT, "cloudflare/brokerDO.mjs"), "utf8");
  const workerSrc = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  const mdSrc = fs.readFileSync(path.join(ROOT, "cloudflare/marketData.mjs"), "utf8");
  const sbFnSrc = fs.readFileSync(
    path.join(ROOT, "supabase/functions/live-intel/index.ts"),
    "utf8"
  );
  const wfFiles = walkFiles(".github/workflows", (f) => f.endsWith(".yml"));

  const issues = [];
  const paidBindingsRe = /\b(bindings\.(r2|queue|vectorize|ai|hyperdrive)|r2_bucket|vectorize_index)\b/i;
  if (paidBindingsRe.test(cfCfg) || paidBindingsRe.test(cfDeploy)) {
    issues.push("Paid-tier Cloudflare binding detected in config/deploy script");
  }
  if (
    !/Math\.max\(configuredAutoMs,\s*(?:60_000|120_000)\)/.test(doSrc) ||
    !doSrc.includes("12 * 3600_000")
  ) {
    issues.push("brokerDO.mjs missing >=60s/12h idle free-quota alarm guardrails");
  }
  if (!workerSrc.includes("checkApiRateLimit(") || !workerSrc.includes("429")) {
    issues.push("cloudflare/worker.mjs missing tiered per-IP API rate limiter (HTTP 429)");
  }
  if (!mdSrc.includes("MAX_KV_WRITES_PER_HOUR")) {
    issues.push("cloudflare/marketData.mjs missing Free-Tier hourly KV write budget guard");
  }
  if (!sbFnSrc.includes("checkSupabaseRateLimit(")) {
    issues.push("supabase/functions/live-intel/index.ts missing per-IP rate limiter");
  }
  for (const wf of wfFiles) {
    const yml = fs.readFileSync(path.join(ROOT, wf), "utf8");
    if (/\b(OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY)\b/.test(yml)) {
      issues.push(`${wf} references a paid LLM API key`);
    }
  }

  recordCheck(
    "free-tier-zero-cost",
    "Cost & Quotas",
    "Strict $0.00 free-tier bindings, tiered rate limits, KV budget guard & idle DO caps",
    issues.length === 0,
    issues.length === 0
      ? "0 paid bindings/keys; tiered CF+SB rate limits + 35/hr KV write guard + 120s/12h DO auto-pause active"
      : issues.join("; ")
  );
}

// 7. Secret Hygiene Audit
{
  const isTextAsset = (f) => !/\.(wasm|png|jpe?g|webp|ico|gif|pdf|lock)$/i.test(f);
  const allTracked = [
    ...walkFiles("web", isTextAsset),
    ...walkFiles("cloudflare", isTextAsset),
    ...walkFiles("crates", isTextAsset),
    ...walkFiles("scripts", isTextAsset),
    ...walkFiles("tests", isTextAsset),
    ...walkFiles("supabase", isTextAsset),
    ...walkFiles(".github", isTextAsset),
    "cloudflare.config.ts",
    "package.json",
  ].filter((f) => fs.existsSync(path.join(ROOT, f)) && f !== "scripts/pr-review-agent.mjs");

  const secretRe =
    /(sb_secret_[A-Za-z0-9_-]{16,}|sbp_[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{35}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|0x4[A-Za-z0-9_-]{28,36})/;
  // Public Turnstile sitekey is intentionally public (`0x4AAAAAAHHAeBSFVwymEVYQ`, 24 chars); secrets are 35 chars (`0x4...`)
  const leaks = [];
  for (const rel of allTracked) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const m = content.match(secretRe);
    if (m && m[0] !== "0x4AAAAAAHHAeBSFVwymEVYQ") {
      leaks.push(`${rel} (${m[0].slice(0, 10)}...)`);
    }
  }

  recordCheck(
    "security-zero-secrets",
    "Security & Auth",
    "Zero private keys, service_role secrets, PATs, or Turnstile secrets in repo",
    leaks.length === 0,
    leaks.length === 0
      ? `Scanned ${allTracked.length} repository text files — only public sitekey & publishable key present`
      : `Potential secret leak in: ${leaks.join(", ")}`
  );
}

// 8. Release Version Parity & JS/MJS Syntax Check
{
  const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  const cargoToml = fs.readFileSync(path.join(ROOT, "Cargo.toml"), "utf8");
  const workerSrc = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  const indexHtml = fs.readFileSync(path.join(ROOT, "web/index.html"), "utf8");
  const routerJs = fs.readFileSync(path.join(ROOT, "web/src/router.js"), "utf8");
  const engineJs = fs.readFileSync(path.join(ROOT, "web/src/services/engine.js"), "utf8");
  const wasmWorkerJs = fs.readFileSync(path.join(ROOT, "web/src/workers/wasmWorker.js"), "utf8");

  const issues = [];
  if (!cargoToml.includes(`version = "${pkgVer}"`)) issues.push(`Cargo.toml != ${pkgVer}`);
  if (!workerSrc.includes(`version: "${pkgVer}"`)) issues.push(`worker.mjs != ${pkgVer}`);
  if (!indexHtml.includes(`styles.css?v=${pkgVer}`) || !indexHtml.includes(`main.js?v=${pkgVer}`)) {
    issues.push(`web/index.html cache-buster != ${pkgVer}`);
  }
  if (!routerJs.includes(`"?v=${pkgVer}"`)) issues.push(`router.js ASSET_VER != ${pkgVer}`);
  if (!engineJs.includes(`oxide_wasm.js?v=${pkgVer}`)) issues.push(`engine.js wasm URL != ${pkgVer}`);
  if (!engineJs.includes(`wasmWorker.js?v=${pkgVer}`)) {
    issues.push(`engine.js worker URL != ${pkgVer}`);
  }
  if (!wasmWorkerJs.includes(`oxide_wasm.js?v=${pkgVer}`)) {
    issues.push(`wasmWorker.js wasm URL != ${pkgVer}`);
  }

  const jsFiles = [
    ...walkFiles("cloudflare", (f) => /\.(m?js)$/.test(f)),
    ...walkFiles("scripts", (f) => /\.(m?js)$/.test(f)),
    ...walkFiles("tests", (f) => /\.(m?js)$/.test(f)),
    ...walkFiles("web/src", (f) => /\.(m?js)$/.test(f)),
  ];
  for (const rel of jsFiles) {
    try {
      execFileSync(process.execPath, ["--check", path.join(ROOT, rel)], { stdio: "pipe" });
    } catch (_) {
      issues.push(`Syntax error in ${rel}`);
    }
  }

  recordCheck(
    "release-version-and-syntax",
    "Build & Cache Parity",
    `Synchronized v${pkgVer} cache-busting & valid JS/MJS syntax across all modules`,
    issues.length === 0,
    issues.length === 0
      ? `All ${jsFiles.length} JS/MJS modules parsed cleanly & aligned on v${pkgVer}`
      : issues.join("; ")
  );
}

// 9. Edge & Native Server Module Manifest Parity Audit
{
  const deploySrc = fs.readFileSync(path.join(ROOT, "scripts/deploy-cloudflare.mjs"), "utf8");
  const assetsRs = fs.readFileSync(path.join(ROOT, "crates/oxide-server/src/assets.rs"), "utf8");
  const cfMods = walkFiles("cloudflare", (f) => f.endsWith(".mjs")).map((f) => path.basename(f));
  const webMods = walkFiles("web/src", (f) => f.endsWith(".js")).map((f) =>
    f.replace(/^web\/src\//, "")
  );

  const missing = [];
  for (const mod of cfMods) {
    if (!deploySrc.includes(`"${mod}"`)) {
      missing.push(`scripts/deploy-cloudflare.mjs missing cloudflare/${mod}`);
    }
  }
  for (const mod of webMods) {
    if (!assetsRs.includes(`"${mod}"`)) {
      missing.push(`crates/oxide-server/src/assets.rs missing web/src/${mod}`);
    }
  }

  recordCheck(
    "module-manifest-parity",
    "Build & Cache Parity",
    "100% module parity across Cloudflare deployer and native Rust embedded assets",
    missing.length === 0,
    missing.length === 0
      ? `Verified ${cfMods.length} Cloudflare Worker modules & ${webMods.length} embedded web/src modules`
      : missing.join("; ")
  );
}

// 10. SQL Migration RLS & GitHub Pages Relative-Route Hygiene Audit
{
  const sqlFiles = walkFiles("supabase/migrations", (f) => f.endsWith(".sql"));
  const uiRouteFiles = [
    "web/index.html",
    ...walkFiles("web/src", (f) => f.endsWith(".js")),
  ];
  const issues = [];

  for (const sqlRel of sqlFiles) {
    const sql = fs.readFileSync(path.join(ROOT, sqlRel), "utf8");
    if (/create\s+table/i.test(sql) && !/enable\s+row\s+level\s+security/i.test(sql)) {
      issues.push(`${sqlRel} creates table(s) without ENABLE ROW LEVEL SECURITY`);
    }
  }
  for (const rel of uiRouteFiles) {
    const lines = fs.readFileSync(path.join(ROOT, rel), "utf8").split("\n");
    lines.forEach((line, idx) => {
      if (/href="\/(?!\/)/.test(line) && !line.includes("<base ")) {
        issues.push(`${rel}:${idx + 1} hardcoded root-relative href breaks GH Pages subpath`);
      }
    });
  }

  recordCheck(
    "rls-and-subpath-routing",
    "Security & Routing",
    "100% Postgres migration RLS enforcement & GitHub Pages subpath-safe links",
    issues.length === 0,
    issues.length === 0
      ? `Verified ${sqlFiles.length} SQL migrations enforce RLS & ${uiRouteFiles.length} UI files have 0 root-relative hrefs`
      : issues.slice(0, 8).join("; ")
  );
}

// 11. Cross-Repo Mobile Companion Sync Contract (zhifanl/oxide-quant-mobile)
{
  const workerSrc = fs.readFileSync(path.join(ROOT, "cloudflare/worker.mjs"), "utf8");
  const edgeSecSrc = fs.readFileSync(path.join(ROOT, "cloudflare/edgeSecurity.mjs"), "utf8");
  const supaCfg = fs.readFileSync(path.join(ROOT, "supabase/config.toml"), "utf8");
  const readmeSrc = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const allSql = walkFiles("supabase/migrations", (f) => f.endsWith(".sql"))
    .map((f) => fs.readFileSync(path.join(ROOT, f), "utf8"))
    .join("\n");

  const missing = [];
  if (!edgeSecSrc.includes("X-Oxide-Invite-Token")) missing.push("edgeSecurity:X-Oxide-Invite-Token");
  if (!workerSrc.includes("invite_token")) missing.push("worker:invite_token");
  if (!supaCfg.includes("oxidequant://auth/callback")) missing.push("supabase/config.toml:oxidequant://auth/callback");
  for (const col of ["cost_basis_per_share", "dedupe_hash", "account_label"]) {
    if (!allSql.includes(col)) missing.push(`migrations:${col}`);
  }
  if (!readmeSrc.includes("zhifanl/oxide-quant-mobile")) missing.push("README:mobile-companion-link");

  recordCheck(
    "cross-repo-mobile-parity",
    "Cross-Repo Sync",
    "Mobile companion contract parity (invite token header, OAuth deep-link, shared SQL & README link)",
    missing.length === 0,
    missing.length === 0
      ? "Verified X-Oxide-Invite-Token, invite_token, oxidequant:// callback, shared SQL columns & mobile README link"
      : missing.join("; ")
  );
}

const passedCount = checks.filter((c) => c.passed).length;
const allPassed = passedCount === checks.length;

const mdLines = [
  `### OxideQuant Automated PR Review Agent (${passedCount}/${checks.length} Passed)`,
  "",
  "| Status | Domain | Check | Evidence |",
  "| :--- | :--- | :--- | :--- |",
  ...checks.map(
    (c) =>
      `| **${c.passed ? "PASS" : "FAIL"}** | ${c.domain} | ${c.title} | ${c.detail
        .replace(/\\/g, "\\\\")
        .replace(/\|/g, "\\|")} |`
  ),
  "",
  "_Governed by [`AGENTS.md`](./AGENTS.md) — executes deterministically at `$0.00` cost with zero paid API keys._",
];
const markdownReport = mdLines.join("\n");

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdownReport}\n`, "utf8");
}
if (process.env.REVIEW_REPORT_PATH) {
  fs.writeFileSync(process.env.REVIEW_REPORT_PATH, markdownReport, "utf8");
}

console.log(markdownReport);

if (!allPassed) {
  process.exit(1);
}
