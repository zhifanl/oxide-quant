# OxideQuant Business Model — Private Membership Club

Decision (owner, 2026-12-30): OxideQuant is a membership product behind a
private access code, on web and mobile. Not an open freemium tool.

## The model in one line

Public proof, private product. Anyone can see *evidence* (Validation Badge
samples, 13F lag explainers, audit write-ups); only members with an access
code get the terminal.

## Why this fits

- Scarcity is the marketing: an access code people ask for beats a signup
  form people ignore. Distribution runs through the owner's content
  (US stocks / FIRE / options cash flow) and word of mouth.
- The audience pays for trust, not charts. Competitor price anchors
  (Dec 2026): research tools $131-468/yr, backtest/scanner tools
  $360-2,136/yr. A private auditable-quant club at $180/yr is cheap
  against that shelf and expensive enough to filter tourists.
- $0 infrastructure stays $0: invite gate + accounts already exist;
  payment is the only new moving part, added last.

## Tiers

| Tier | Price | Who | Gets |
|---|---|---|---|
| Guest (public) | Free | Anyone | Public proof pages: badge samples, calculators, 13F lag pages, audit posts. No terminal. |
| Member | $15/mo billed annually ($180/yr); $19/mo monthly | Access-code holders | Full terminal: dossier, backtest + Validation Badge, optimizer, paper desk, alerts, wheel tools, mobile app. |
| Founding Member | $299 one-time, first 100 only | Early believers | Member forever, founding badge, direct feedback channel, name in the club ledger. |

Rules:
- Access code is the front door, membership is the house. Code gets you
  in to look; paid membership keeps the desk. Founding code cohorts get a
  trial window (suggest 14 days) before the paywall.
- One shared code is a launch shortcut, not the end state: move to
  per-member codes (revocable, one seat each) before charging. A leaked
  shared code must be rotatable without locking out paying members.
- Never sell signals or returns. Sell the audit: validation, friction
  honesty, Canadian account awareness. That is also the compliance line.
- Annual-first pricing, no fake monthly anchor. Refund: 14 days, no
  questions, then done.

## Funnel

Content (video/posts) -> public proof page -> request access code ->
14-day member trial -> annual membership -> founding upsell while seats last.
Each member gets 2 invite codes to give away; invites are the growth loop,
not ads.

## Metrics that decide

- Code requests per week, trial activation (first audit run) >= 30%,
  trial-to-paid >= 10% (private club, warm traffic), W4 retention >= 25%,
  founding seats claimed. If trial-to-paid < 5% after 100 trials, the
  price or the proof is wrong — fix proof first.

## Build order

1. Membership page + tier config (this PR).
2. Per-member access codes + trial expiry (server-side entitlement).
3. Payment (Stripe Checkout + webhook -> entitlement), annual + founding.
4. Mobile app reads the same entitlement; no separate mobile pricing.
5. Public proof pages (SEO) feeding code requests.

## Open questions for Antigravity / owner review

- Trial length: 14 days vs 7?
- Founding cap 100 at $299 vs 50 at $399?
- Member price test: $12 vs $15 vs $19 annual-billed?
- Code request channel: form, DM, or content comment keyword?
