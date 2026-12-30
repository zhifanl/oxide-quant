## Summary

- 

## Automated & Agent Review Checklist (`AGENTS.md`)

- [ ] **Quant Causality & Tri-Runtime Parity**: `T+1` next-bar-open fills preserved, 20/20 `/api/validate` invariants pass, and data transforms match across Rust, Edge Worker, and Browser engines.
- [ ] **Auth, WebSocket & Stream Security**: Conditional RFC 6455 `Sec-WebSocket-Protocol`, `ES256` JWKS verification on `user_*` desks, and bounded request bodies (`<= 2 MB`).
- [ ] **Clean Product UX**: Zero hardcoded tickers/firms, zero Unicode emojis, and zero internal vendor/database names (`Supabase`, `Postgres`, `public.*`, `Durable Object`, `SQLite`, `Turnstile`) exposed in end-user UI strings.
- [ ] **`$0.00` Free-Tier Safety**: Zero paid cloud services, add-ons, or paid API keys; Worker subrequests and idle background alarms remain within free-tier guardrails.
