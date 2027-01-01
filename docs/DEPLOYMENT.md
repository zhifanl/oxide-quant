# OxideQuant Cloud Deployment Record & Operations Runbook

This document is the version-controlled source of truth for **every function, Worker module, SQLite Durable Object, Workers KV namespace, Cron schedule, Turnstile policy, and Supabase Postgres migration / Edge Function** deployed for OxideQuant, together with reproducible CLI and GitHub Actions deployment instructions.

---

## 1. Deployed Cloud Architecture Ledger (Source-of-Truth Inventory)

### A. Cloudflare Edge Stack (`https://oxidequant.ca`, www alias `https://www.oxidequant.ca`; legacy `https://oxide-quant.zhifanli2000.workers.dev` kept during transition)

| Component | Cloud Identifier / Binding | Source Files in Repository | Purpose & Runtime Contract |
| :--- | :--- | :--- | :--- |
| **Edge Worker & API Router** | Worker `oxide-quant` (Account `b5f013e6fb597dfcb5d3c62cddde0073`, Subdomain `zhifanli2000`) | [`cloudflare.config.ts`](../cloudflare.config.ts), [`cloudflare/worker.mjs`](../cloudflare/worker.mjs), [`cloudflare/edgeSecurity.mjs`](../cloudflare/edgeSecurity.mjs), [`cloudflare/wasmEngine.mjs`](../cloudflare/wasmEngine.mjs) | Instantiates `oxide_wasm_bg.wasm` inside Cloudflare V8 isolates (`compatibility_date: "2026-12-29"`, `nodejs_compat`), serving `/api/health`, `/api/catalog`, `/api/validate`, `/api/market-pulse`, `/api/sector-trends`, `/api/intel`, `/api/investor/dossier`, `/api/backtest`, `/api/compare`, `/api/optimize`, `/api/screener`, `/api/portfolio`, `/api/disciplines/portfolio`, `/api/turnstile/verify`, `/api/invite/*`, and `/api/live/*` with tiered rate limits. |
| **Workers Static Assets** | Binding `env.ASSETS` (`./dist`) | [`scripts/build-wasm.sh`](../scripts/build-wasm.sh), [`web/`](../web/) | Serves the modular ES-router SPA and browser WebAssembly bundle from 330+ edge PoPs with `not_found_handling = "single-page-application"`, `run_worker_first = ["/api/*"]`, and strict CSP/HSTS headers ([`web/_headers`](../web/_headers)). |
| **24/7 SQLite Durable Object** | Binding `env.BROKER_DO` -> class `AutonomousBrokerDO` (`new_sqlite_classes` migration `v1`) | [`cloudflare/brokerDO.mjs`](../cloudflare/brokerDO.mjs), [`crates/oxide-core/src/broker.rs`](../crates/oxide-core/src/broker.rs) | Per-desk stateful forward paper broker (`desk_meta`, `desk_candles`, `desk_ledger`, `desk_trades` SQLite tables) with `setAlarm()` autonomous ticks (`>= 120s` unattended throttle, `12h` idle auto-pause) and **WebSocket Hibernation** (`/api/live/ws?desk=<id>&symbol=<sym>`). |
| **Cron Trigger Watchdog** | Schedule `*/15 * * * *` | [`cloudflare.config.ts`](../cloudflare.config.ts), [`cloudflare/worker.mjs`](../cloudflare/worker.mjs) (`scheduled()`) | Sweeps active running desk keys (`active_desk:v2:*`) every 15 minutes (`<10%` of free daily KV list quota) and calls `stub.ensureHeartbeat(deskId)` so autonomous 24/7 desks never stall across isolate upgrades. |
| **Workers KV Cache** | Binding `env.OXIDE_INTEL_KV` (Namespace ID `6f917098cb2a421f89d5d1b22f5d0425`) | [`cloudflare/marketData.mjs`](../cloudflare/marketData.mjs), [`cloudflare/secEdgar.mjs`](../cloudflare/secEdgar.mjs) | 2-tier cache (`caches.default` + KV) for SEC EDGAR rate-limit discipline: `universe:v6` (15m TTL), `13f:v2:<cik>:<limit>` (24h TTL), `13f_disc:v2:*` (30m TTL), `sec_tickers_compact:v2` (1h TTL), and `active_desk:v2:<deskId>`. |
| **Cloudflare Turnstile Verification** | `env.TURNSTILE_SITEKEY` (plain text), `env.TURNSTILE_HOSTNAMES` (plain text), `env.TURNSTILE_SECRET` (`secret_text` binding — **never committed**) | [`cloudflare/worker.mjs`](../cloudflare/worker.mjs), [`crates/oxide-server/src/main.rs`](../crates/oxide-server/src/main.rs), [`web/src/pages/authPage.js`](../web/src/pages/authPage.js) | Server-side `POST /api/turnstile/verify` validating `challenges.cloudflare.com/turnstile/v0/siteverify` (`success === true`, `action === "auth_submit"`, and `hostname` in `TURNSTILE_HOSTNAMES`). `keep_bindings: ["secret_text"]` preserves `TURNSTILE_SECRET` across deployments. |

---

### B. Supabase Cloud Stack (`https://ocelzaeagahhwmreothi.supabase.co`)

| Component | Cloud Identifier | Source Files in Repository | Purpose & Security Contract |
| :--- | :--- | :--- | :--- |
| **Deno Edge Function (`live-intel`)** | Project `ocelzaeagahhwmreothi`, slug `live-intel` (`verify_jwt = false`) | [`supabase/config.toml`](../supabase/config.toml), [`supabase/functions/live-intel/index.ts`](../supabase/functions/live-intel/index.ts) | Live market discovery & SEC EDGAR Form 13F-HR XML + QoQ diff service (`?action=universe`, `search`, `discover_institutions`, `institution_13f`). Powers the static GitHub Pages WASM mirror directly and acts as a cross-cloud fallback for Cloudflare Workers. |
| **Postgres Schema & RLS Policies** | `public` schema (7 user tables, 100% RLS enabled) | [`supabase/migrations/`](../supabase/migrations/) | Stores user profiles, preferences, custom watchlists, pinned 13F institutions, saved strategy snapshots, saved multi-asset portfolios, and cloud paper-broker ledgers. Enforces `(select auth.uid()) = user_id` on `SELECT`, `INSERT`, `UPDATE` (`USING` + `WITH CHECK`), and `DELETE`. |
| **Supabase Auth** | Publishable client key (`sb_publishable_...`) + `ES256` JWKS | [`web/src/store.js`](../web/src/store.js), [`web/src/pages/authPage.js`](../web/src/pages/authPage.js), [`web/src/services/cloudSync.js`](../web/src/services/cloudSync.js) | 1-click Google & GitHub OAuth (`signInWithOAuth` + PKCE), Password, 6-digit Email OTP, and Magic-Link authentication. Uses Supabase's publishable key only (`service_role` is never used in client or Worker code). |

#### Tracked SQL Migrations (Ordered — Exact Match with Remote `supabase_migrations.schema_migrations`)
1. [`20261228234541_oxidequant_v3_schema.sql`](../supabase/migrations/20261228234541_oxidequant_v3_schema.sql) — Creates `user_preferences`, `user_watchlists`, `saved_strategies`, `saved_portfolios`, `paper_broker_accounts`, triggers, indexes, and strict `(select auth.uid()) = user_id` RLS policies.
2. [`20261229013755_user_tracked_institutions.sql`](../supabase/migrations/20261229013755_user_tracked_institutions.sql) — Creates `user_tracked_institutions` (10-digit CIK constraint + RLS policies) for cloud-synced SEC 13F pins.
3. [`20261229021656_remove_hardcoded_symbol_defaults.sql`](../supabase/migrations/20261229021656_remove_hardcoded_symbol_defaults.sql) — Removes legacy static ticker defaults from `user_preferences` and `paper_broker_accounts`.
4. [`20261229072236_v44_preferences_and_13f_notes.sql`](../supabase/migrations/20261229072236_v44_preferences_and_13f_notes.sql) — Adds expanded strategy/sizing `CHECK` constraints (`kama_adaptive`, `vwap_institutional`, `hurst_momentum`, `cvar_tail_parity`) and institutional category/notes columns.
5. [`20261230013403_v6_one_stop_hub.sql`](../supabase/migrations/20261230013403_v6_one_stop_hub.sql) — Creates `portfolio_lots`, `price_alerts`, `investment_journal`, and `saved_valuations` with strict RLS.
6. [`20261230030000_v61_synced_trades.sql`](../supabase/migrations/20261230030000_v61_synced_trades.sql) — Creates `synced_trades` with SHA-256 `dedupe_hash` uniqueness and strict RLS for multi-broker Trade Coach sync.

---

### C. GitHub Pages Static WebAssembly Mirror (`https://zhifanl.github.io/oxide-quant/`)

- Built and deployed automatically on every push to `main` via [`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml).
- Runs 100% client-side in Browser WebAssembly (`./dist/pkg/oxide_wasm_bg.wasm`), calling Supabase `live-intel` for SEC 13F / universe discovery and Supabase Auth/Postgres for cloud workspace sync.

---

### Desk Auth, OAuth Providers & `$0.00` Free-Tier Guardrails
- **Automatic `ES256` JWKS Verification**: `cloudflare/worker.mjs` verifies user-scoped `/api/live/*` tokens against `https://ocelzaeagahhwmreothi.supabase.co/auth/v1/.well-known/jwks.json` (ECDSA P-256 cached for 1 hour in isolate memory, with optional `HS256` fallback if `SUPABASE_JWT_SECRET` is set). Unauthenticated requests can only access `>= 80`-bit random `desk_<id>` guest desks.
- **Enabling 1-Click Google & GitHub OAuth + Identity Linking (`$0` Free Tier)**:
  1. In **Supabase Dashboard -> Project `ocelzaeagahhwmreothi` -> Authentication -> URL Configuration**, ensure `https://oxidequant.ca/**`, `https://www.oxidequant.ca/**`, `https://oxidequant.ca/auth`, `https://oxidequant.ca/workspace`, `https://oxide-quant.zhifanli2000.workers.dev/**`, and `https://zhifanl.github.io/oxide-quant/**` are in **Redirect URLs** (also update Site URL to `https://oxidequant.ca`).
  2. In **Authentication -> User Signups** (or General Auth Settings), toggle **Allow manual linking** ON so signed-in users can link Google/GitHub from the `/auth` Profile Hub via `supabase.auth.linkIdentity()`.
  3. Under **Authentication -> Sign In / Providers -> GitHub** (create a free GitHub OAuth App at `https://github.com/settings/applications/new` with Homepage `https://oxidequant.ca` and Authorization callback URL `https://ocelzaeagahhwmreothi.supabase.co/auth/v1/callback`) and **Providers -> Google** (create a free Web OAuth Client at `https://console.cloud.google.com/apis/credentials` with Authorized JavaScript origins `https://oxidequant.ca` and `https://www.oxidequant.ca` and Authorized redirect URI `https://ocelzaeagahhwmreothi.supabase.co/auth/v1/callback`), paste the Client ID + Secret and toggle **Enable**. Both `/auth` sign-in and Profile Hub `Connect` buttons activate live via `/auth/v1/settings` discovery without redeploying.
- **`$0.00` Free-Tier Cost Protection**:
  - **Cloudflare `Workers Free`**: 0 paid bindings (no R2, Queues, or Vectorize); Static Assets are unlimited; tiered per-IP rate limiting + `35/hr` KV write budget guard + live email billing alert policies (`>= $1` spend & Workers issues); unattended Durable Object alarms throttle automatically to `>= 120s` when `0` WebSockets are open and auto-pause after `12 hours` idle; PR previews namespace desks as `preview_<branch>_*` and skip KV writes.
  - **Supabase `Free` Plan**: Org `tvfnfvvuodswngsizarx` runs strictly on `tier_free` with hard free caps and zero overage billing.
  - **GitHub Free (Public Repo)**: Unlimited free GitHub Actions minutes on standard runners, free GitHub Pages, and `$0` deterministic PR auditing via [`.github/workflows/pr-review-agent.yml`](../.github/workflows/pr-review-agent.yml) ([`AGENTS.md`](../AGENTS.md)).
- `ALLOWED_ORIGINS` (optional comma-separated list): Extends the default CORS origin allowlist (`localhost`, `127.0.0.1`, `https://oxidequant.ca`, `https://www.oxidequant.ca`, `https://oxide-quant.zhifanli2000.workers.dev`, `https://zhifanl.github.io`, `*.zhifanli2000.workers.dev`); the deploy script sets it to the two oxidequant.ca origins in `cloudflare/worker.mjs`.

## 2. Reproducible Deployment Instructions

### Prerequisites
- **Rust** (`stable` toolchain + `wasm32-unknown-unknown` target)
- **Node.js 22+**
- **Supabase CLI** (`npx supabase ...`) for manual Supabase deployments

---

### Deploying Cloudflare Edge (`Worker + Static Assets + SQLite DO + Cron`)

#### Option 1 — Local / Manual CLI Deploy
1. Compile `oxide-core` -> `oxide-wasm` and verify all Worker & Frontend ES modules:
   ```bash
   npm run build:wasm
   npm run check:syntax
   ```
2. Export a scoped Cloudflare API Token (`Workers Scripts: Edit`, `Workers KV Storage: Edit`, `Account Settings: Read`) and deploy:
   ```bash
   export CLOUDFLARE_API_TOKEN="<your-scoped-cloudflare-token>"
   # Production deploy (updates static assets, Worker modules, DO bindings, and */15 * * * * Cron)
   npm run deploy:cloudflare

   # Or deploy an isolated branch preview URL:
   npm run preview:cloudflare
   ```
3. *(One-Time Secret Setup)* Set or rotate the private Turnstile secret key without ever writing it to git:
   ```bash
   npx wrangler secret put TURNSTILE_SECRET --name oxide-quant
   ```

#### Option 2 — Automated Git CI/CD (Two Pre-Configured Paths)
- **Cloudflare Native Workers Builds**: Connect `zhifanl/oxide-quant` under **Cloudflare Dashboard -> Workers & Pages -> `oxide-quant` -> Settings -> Build** (`Build command: npm run build:wasm`, `Deploy command: npm run deploy:cloudflare`, `Non-production branch command: npm run preview:cloudflare`).
- **GitHub Actions** ([`.github/workflows/deploy-cloudflare.yml`](../.github/workflows/deploy-cloudflare.yml)): Add `CLOUDFLARE_API_TOKEN` under **GitHub Repository -> Settings -> Secrets and variables -> Actions**. Every push to `main` deploys production and runs a live `/api/health` + `20/20` `/api/validate` + `/api/market-pulse` smoke check.

---

### Deploying Supabase (`Postgres Migrations + live-intel Edge Function`)

#### Option 1 — Local / Manual CLI Deploy
1. Authenticate with a scoped Supabase Personal Access Token and link the project (`ocelzaeagahhwmreothi` is pre-configured in [`supabase/config.toml`](../supabase/config.toml)):
   ```bash
   export SUPABASE_ACCESS_TOKEN="<your-scoped-supabase-pat>"
   npx supabase link --project-ref ocelzaeagahhwmreothi
   ```
2. Push any new SQL migrations in `supabase/migrations/`:
   ```bash
   npx supabase db push
   ```
3. Deploy the `live-intel` Edge Function (`verify_jwt = false` is declared in `supabase/config.toml`):
   ```bash
   npx supabase functions deploy live-intel --project-ref ocelzaeagahhwmreothi --no-verify-jwt
   ```

#### Option 2 — Automated GitHub Actions CI/CD
- Workflow: [`.github/workflows/deploy-supabase.yml`](../.github/workflows/deploy-supabase.yml)
- On every Pull Request touching `supabase/**`, GitHub Actions automatically type-checks `supabase/functions/live-intel/index.ts` with Deno 2.
- Add `SUPABASE_ACCESS_TOKEN` (and optional `SUPABASE_DB_PASSWORD` for automatic `supabase db push`) in **GitHub Repository -> Settings -> Secrets and variables -> Actions** to automatically deploy `live-intel` and verify live SEC universe indexing whenever `supabase/**` changes on `main`.

---

## 3. Post-Deploy Verification Checklist

Run these three read-only checks after any production deployment to confirm all runtimes and invariants are green:

```bash
# 1. Cloudflare Edge Worker, KV, SQLite DO & Turnstile capability check
curl -fsSL https://oxidequant.ca/api/health

# 2. 20/20 Quantitative Invariant Suite inside Cloudflare V8 Rust-WASM
curl -s -o /dev/null -w '%{http_code}\n' https://oxidequant.ca/api/validate  # expect 401 without invite

# 3. Supabase live-intel multi-cap universe & 4-cohort check
curl -fsSL "https://ocelzaeagahhwmreothi.supabase.co/functions/v1/live-intel?action=universe" | head -c 400
```
