# GitHub Copilot Code Review & Agent Instructions for OxideQuant

Follow the full engineering contract in [`AGENTS.md`](../AGENTS.md) when authoring or reviewing pull requests in this repository.

## High-Priority PR Review Checklist

1. **Quantitative Causality (`crates/oxide-core/`)**:
   - Reject any signal that fills at the same bar's close (`T+0` look-ahead bias); orders must stage for `T+1` bar open with half-spread + square-root market impact.
   - Ensure `initial_capital + sum(trades.net_pnl) == final_equity` and all 20 checks in `validation.rs` pass.
   - Ensure price-only datasets (`CSV`, `STRESS-*`, commodity ETPs without earnings ratios) receive neutral `50.0` fundamental scores rather than `0.0` `"INSUFFICIENT DATA"` or inflated defaults.

2. **WebSocket, JWT & Stream Security (`cloudflare/`, `crates/oxide-server/`)**:
   - `Sec-WebSocket-Protocol: oxide-auth` must be echoed on HTTP `101` **only** when the client offered `"oxide-auth"`.
   - `user_<uuid>` desks require verified `ES256` (JWKS) or `HS256` JWTs; guest desks must match `/^desk_[a-zA-Z0-9_-]{16,}$/`.
   - Request bodies in Workers must use bounded streaming (`readBoundedJson`), never unbounded `request.json()`.

3. **Clean End-User UI & Zero Vendor Jargon (`web/`)**:
   - Flag any user-visible UI text, breadcrumb, subtitle, badge, modal, or toast exposing internal vendor/schema details (`Supabase`, `Postgres`, `public.user_*`, `Row-Level Security`, `Cloudflare`, `Durable Object`, `SQLite`, `Turnstile`, `Workers KV`, `Tokio`).
   - Flag any hardcoded stock/fund picks or any Unicode emojis.

4. **Strict `$0.00` Free-Tier Cost Safety**:
   - Reject any configuration introducing paid Cloudflare bindings (`R2`, `Queues`, `Vectorize`, `Hyperdrive`), paid Supabase add-ons, or paid third-party/LLM API tokens.
   - Preserve the `<= 25` subrequests/invocation budget and the `>= 120s` / `12h` idle Durable Object alarm guardrails.
