# AGENTS.md — OxideQuant Coding & PR Review Agents Guide

This document defines the architecture invariants, review rubrics, and `$0.00` free-tier constraints for all AI coding agents, automated PR reviewers (GitHub Copilot, Antigravity, Claude Code, Cursor, Codex), and CI bots working in `oxide-quant`.

---

## 1. Repository Architecture Overview

OxideQuant compiles a single pure-Rust quantitative core across three execution targets:

1. **`crates/oxide-core`** — Pure Rust quantitative engine:
   - Causal `T+1` next-bar-open backtester (`backtest.rs`) supporting both Long-Only and collateralized Long/Short with daily borrow carry, 8 quantitative strategies (`strategies.rs`), 4 position-sizing engines (`ATR Stop Parity`, `Annualized Vol Target`, `Empirical Half-Kelly`, `95% CVaR Parity`), Almgren-Chriss square-root market-impact friction, walk-forward `70/30` OOS optimizer (`optimizer.rs`), 6-method Markowitz & Shrinkage portfolio allocator with Real 2000/2008/2020/2022 Historical Crisis Replay (`portfolio.rs`), 2-stage DCF & Reverse-DCF solver (`valuation.rs`), 1–40Y DRIP/DCA income simulator (`income.rs`), 2–5 ticker rebased comparator (`comparator.rs`), FIFO & Canadian ACB behavioral trading psychology engine (`psychology.rs`), 10-discipline cross-sectional screener (`screener.rs`), 4-pane technical + Support/Resistance dossier builder (`investor_hub.rs`), event-driven paper execution engine with discretionary market orders (`broker.rs`), and 20 self-auditing mathematical invariants (`validation.rs`).
2. **`crates/oxide-wasm` + `cloudflare/`** — Edge WebAssembly Worker & 24/7 Stateful Paper Broker:
   - `cloudflare/worker.mjs` + `cloudflare/edgeSecurity.mjs` serve `web/` static assets and `/api/*` endpoints (`/api/market-pulse`, `/api/sector-trends`, `/api/watchlist-quotes`, `/api/candles`, `/api/intel`, quant & broker endpoints), verify `ES256` (ECDSA P-256 via JWKS) and `HS256` session tokens, enforce streaming `2 MB` request bounds (`readBoundedJson`), tiered per-IP rate limits (`120/35/45/15/20`), a `*/15 * * * *` cron heartbeat (`<10%` of free KV list budget), and server-side Turnstile verification.
   - `cloudflare/brokerDO.mjs` runs per-desk 24/7 stateful paper execution with WebSocket hibernation, discretionary manual orders, and `>= 120s` unattended free-tier idle quota throttling.
3. **`crates/oxide-server`** — Native Tokio/Axum multi-desk server with full API & WebSocket parity.
4. **`web/`** — Zero-bundler ES-module single-page router (`web/src/router.js` + lazy-loaded route controllers including `homePage.js`, `investorPage.js`, `portfolioPage.js`, `coachPage.js`, `workspacePage.js`) with unified task-based navigation, multi-broker CSV importer (`brokerImporter.js` for Wealthsimple, Questrade, IBKR, Fidelity, Schwab, Robinhood, Webull, Coinbase), toggleable `Quant Lab` tools, responsive mobile layout (`390×844`), and automatic Browser WASM offload for multi-decade backtests / 8-model Arena / 54-grid WFO / Trade Psychology audits.
5. **`supabase/`** — Managed Auth + Postgres RLS migrations (`supabase/migrations/`, including `portfolio_lots`, `price_alerts`, `investment_journal`, `saved_valuations`, `synced_trades`) + `live-intel` Deno Edge Function (`supabase/functions/live-intel/index.ts`) handling heavy 5–25 MB SEC EDGAR XBRL `companyfacts` distillation, Form 4 insider XML parsing, and Reverse-13F holder indexing within Supabase's 2,000 ms free CPU ceiling.

---

## 2. Five-Domain PR Review Rubric

Every pull request must pass all five specialist review angles below (enforced automatically in CI by [`scripts/pr-review-agent.mjs`](./scripts/pr-review-agent.mjs) and `.github/workflows/pr-review-agent.yml`):

### Agent Angle A — Quantitative Causality & Tri-Runtime Parity
- **Zero Look-Ahead Bias**: Strategy signals computed at bar `t` close must **never** fill at bar `t` close. Entries and signal exits stage into the pending order book and fill at bar `t+1` open plus half-spread and square-root market impact.
- **Ledger Reconciliation**: `initial_capital + sum(closed_trade_net_pnl) == final_equity` must hold within `1e-5` (verified by `test_end_of_test_close_reconciles_trade_ledger_with_final_equity` and the 20-point `/api/validate` suite). Terminal price charts must filter synthetic `"End-of-test mark-to-market close"` accounting entries out of live sell-arrow markers.
- **Missing Fundamentals Neutrality**: When an instrument has valid OHLCV bars (`n >= 35`) without equity earnings ratios (custom CSV imports, `STRESS-*` scenarios, commodity trusts), assign neutral `50.0` valuation/profitability grades rather than optimistic defaults or zeroing out the dossier; reserve `"INSUFFICIENT DATA" (0.0)` strictly for missing/short price series.
- **Tri-Runtime Market Data Parity**: Intraday bar transformations (such as session-safe `4h` aggregation from `60M` equity bars that never merges across UTC trading days or Friday-to-Monday weekends) must remain identical across `web/src/services/liveIntel.js`, `cloudflare/marketData.mjs`, and `crates/oxide-server/src/market_provider.rs`.

### Agent Angle B — Security, WebSockets & Database Isolation
- **RFC 6455 WebSocket Handshake**: Never return `Sec-WebSocket-Protocol: oxide-auth` on HTTP `101` unless the client's `Sec-WebSocket-Protocol` request header actually offered `"oxide-auth"`. Unsolicited subprotocol headers cause browsers to abort guest WebSocket connections immediately.
- **Asymmetric `ES256` JWT Verification**: User-scoped broker desks (`user_<uuid>`) must always require a cryptographically verified JWT (`ES256` via cached public JWKS or `HS256` when `SUPABASE_JWT_SECRET` is configured). Unauthenticated requests may only access random `>= 80`-bit guest desks (`/^desk_[a-zA-Z0-9_-]{16,}$/`).
- **Bounded Streams & Secrets**: Never call `request.json()` or `request.text()` on unbounded request streams in Workers; always use `readBoundedJson(request, 2_000_000)`. Never log, inline, or commit `TURNSTILE_SECRET`, `SUPABASE_ACCESS_TOKEN`, `CLOUDFLARE_API_TOKEN`, or `service_role` keys.
- **Postgres RLS**: Every table in `public` must enable Row-Level Security, revoke `anon`, and define explicit per-operation `SELECT`, `INSERT`, `UPDATE` (`USING` + `WITH CHECK`), and `DELETE` policies using cached `(select auth.uid()) = user_id`.

### Agent Angle C — Product UX, Zero Hardcoded Picks & Zero UI Vendor Leaks
- **Zero UI Infrastructure / Vendor Jargon Leaks**: End users must **never** see internal infrastructure, database schema, or vendor strings in rendered HTML, breadcrumbs, card subtitles, badges, modals, error banners, or toasts (for example: no `"SUPABASE POSTGRES + AUTH"`, `"Synced to public.user_*"`, `"Row-Level Security"`, `"SQLite DO"`, `"Cloudflare Durable Object"`, `"Cloudflare Turnstile"`, `"Workers KV"`, or `"[Tokio Actor]"` in `web/`). Keep architecture and vendor documentation in `README.md`, `AGENTS.md`, and `docs/DEPLOYMENT.md`.
- **Zero Hardcoded Financial Picks**: Never hardcode stock tickers, mutual fund sponsor mixes, institutional 13F filers, or celebrity investor names in engine or UI recommendations. All universes and filings are discovered dynamically from live SEC EDGAR, CNBC, Binance Vision, and Coinbase public feeds.
- **Zero Emojis**: Do not place Unicode emojis anywhere in Rust, HTML, CSS, or JavaScript. Use crisp `1.5px–1.7px` geometric `<symbol>` vector icons in `web/index.html`.
- **Version Cache-Busting Parity**: Whenever frontend modules or WASM exports change, keep the version string synchronized across `Cargo.toml`, `package.json`, `cloudflare/worker.mjs`, `web/index.html`, `web/src/router.js`, `web/src/services/engine.js`, and `web/src/workers/wasmWorker.js`.

### Agent Angle D — Strict `$0.00` Out-of-Pocket Free-Tier Guardrails
- **Zero Paid Services or Add-Ons**: Every cloud component must run 100% within free plans (`Cloudflare Workers Free`, `Supabase Free`, `GitHub Free` on public repos, and keyless public market data feeds). Never add paid bindings (`R2`, `Queues`, `Vectorize`, `Hyperdrive`, paid AI/LLM API keys, or paid GitHub runners).
- **Subrequest & Quota Protection**:
  - Keep Cloudflare Worker subrequests `<= 25` per invocation (well under the `50` subrequests/request `Workers Free` hard cap).
  - Keep unattended background Durable Object alarms throttled to `>= 120,000 ms` when `connected_websockets === 0`, keep scheduled cron heartbeat at `*/15 * * * *`, and auto-pause idle desks after `12 hours` without client activity.
  - Isolate PR preview deployments (`OXIDE_ENV === "preview"`) with `preview_<alias>_` desk prefixes and skip KV writes on previews so preview testing never consumes free daily KV write quotas or mutates production state.

### Agent Angle E — Cross-Repo Mobile Companion Sync (`zhifanl/oxide-quant-mobile`)
- **Backward-Compatible Edge API & Invite Token Auth**: `POST /api/invite/verify` must always return `invite_token` alongside `Set-Cookie`, and `isInviteCookieValid()` + `buildCorsHeaders()` must always accept **`X-Oxide-Invite-Token`** so native iOS/Android/Expo clients (`zhifanl/oxide-quant-mobile`) authenticate cleanly without relying on cross-origin cookies.
- **Shared Supabase Schema Contract**: Never rename or break columns consumed by Mobile (`portfolio_lots.cost_basis_per_share`, `portfolio_lots.id uuid`, `synced_trades.dedupe_hash`, `synced_trades.account_label`, `user_watchlists.symbols`) or add new user-owned tables without updating Mobile's `ALL_USER_CLOUD_TABLES` in `src/utils/cloudMappers.ts`.
- **Cross-Device Dedupe Hash Parity**: Preserve the 40-char SHA-256 hex digest formula in `web/src/services/brokerImporter.js` (`broker|account_label|executed_at|symbol|side|qty(6)|price(4)|fee(2)|currency#<occ>`) so importing the same broker CSV on Web and Mobile never duplicates rows.
- **Native Mobile OAuth Redirects**: Preserve `oxidequant://auth/callback`, `oxidequant://**`, `exp://**`, and `http://localhost:8081/**` in `supabase/config.toml` (`additional_redirect_urls`).
- **App Store Compliance (Apple Guideline 3.1.1)**: Any membership entitlements exposed to Mobile must be read-only server entitlements (sign-in only); never require Mobile to render external Stripe checkout links inside the native binary.

---

## 3. Required Pre-Merge Verification Commands

Run all commands below from the repository root before pushing or approving any change:

```bash
# 1. Rust formatting, strict Clippy lints (native + wasm32), full tests & >=90% LLVM line coverage
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo clippy -p oxide-wasm --target wasm32-unknown-unknown -- -D warnings
cargo test --workspace
cargo llvm-cov -p oxide-core -p oxide-wasm --locked --summary-only --fail-under-lines 90

# 2. Build WebAssembly package and stage dist/
bash ./scripts/build-wasm.sh

# 3. Run Node unit test suites with >=90% c8 line coverage, check JS/MJS syntax, and run the 11-check Automated PR Review Agent
npm run test:coverage
npm run check:syntax
npm run review:agent
```

When interacting with Cloudflare from the CLI, prefer `cf` (configured via `cloudflare.config.ts`) rather than adding a Wrangler config file.
