# Stripe Checkout & Webhook Production Launch TO-DO

This checklist tracks the remaining manual configuration steps in **Cloudflare Workers**, **Stripe Dashboard**, and **Supabase** required before enabling live payments for OxideQuant (`Member Annual`, `Member Monthly`, and `Founding Member`).

> Always run the complete end-to-end checklist in **Stripe Test Mode** first before switching secrets to **Live Mode**.

---

## 1. Supabase Database Migrations

- [ ] Apply `supabase/migrations/20261230220000_v613_member_access_codes.sql`
- [ ] Apply `supabase/migrations/20261230230000_v614_stripe_billing_entitlements.sql`
- [ ] Apply `supabase/migrations/20261230233000_v615_stripe_hardening.sql`
- [ ] Verify RLS is enabled on `member_access_codes`, `user_entitlements`, and `stripe_webhook_events`
- [ ] Verify `apply_stripe_entitlement_event` is executable by `service_role` only (`anon` and `authenticated` revoked)

---

## 2. Cloudflare Worker Secrets

Set via `wrangler secret put <NAME>` (or Cloudflare Dashboard -> Workers & Pages -> `oxide-quant` -> Settings -> Variables and Secrets).

Start with **Stripe Test Mode** values first, verify end-to-end, then replace with **Live Mode** values:

- [ ] `STRIPE_SECRET_KEY` — Stripe API Secret Key (Test key first, then Live key)
- [ ] `STRIPE_WEBHOOK_SECRET` — Stripe Webhook Signing Secret from Step 3
- [ ] `STRIPE_PRICE_MEMBER_ANNUAL` — Stripe Price ID for **Member Annual (US$180/year, recurring yearly)**
- [ ] `STRIPE_PRICE_MEMBER_MONTHLY` — *(Optional)* Stripe Price ID for **Member Monthly (US$19/month, recurring monthly)**
- [ ] `STRIPE_PRICE_FOUNDING` — Stripe Price ID for **Founding Member (US$299 one-time payment)**
- [ ] `SUPABASE_SERVICE_ROLE_KEY` — Required for `/api/billing/webhook` to call `apply_stripe_entitlement_event` and for `/api/invite/verify` per-member code lookup

---

## 3. Stripe Dashboard -> Webhooks & Customer Portal

### 3.1 Webhook Endpoint
- [ ] Worker Host: `oxidequant.ca` (legacy `oxide-quant.zhifanli2000.workers.dev` kept during transition)
- [ ] Endpoint Path: `/api/billing/webhook` (full HTTPS URL: `https://oxidequant.ca/api/billing/webhook`)
- [ ] Subscribe to all **6** required events:
  - [ ] `checkout.session.completed` (initial Member / Founding activation)
  - [ ] `invoice.paid` (subscription renewal & `paid_expires_at` sync)
  - [ ] `invoice.payment_failed` (marks subscription `past_due` and surfaces Billing Portal CTA)
  - [ ] `customer.subscription.updated` (plan/status updates, including `past_due` / `canceled`)
  - [ ] `customer.subscription.deleted` (subscription cancellation -> `expired`)
  - [ ] `charge.refunded` (full refund -> `revoked`; partial refunds preserved)
- [ ] Copy the generated signing secret into Cloudflare Worker secret `STRIPE_WEBHOOK_SECRET`

### 3.2 Stripe Customer Portal
- [ ] Enable **Customer Portal** in Stripe Dashboard -> Settings -> Billing -> Customer portal
- [ ] Allow customers to update payment method, view/download invoices, and cancel subscriptions
- [ ] Set default business return path to `https://oxidequant.ca/#membership`

---

## 4. End-to-End Verification (Stripe Test Mode)

- [ ] `GET /api/billing/status` returns `checkout_enabled: true`, `webhook_enabled: true`, expected `available_plans`, and `founding_seats` (`remaining: 50`)
- [ ] Sign in on the Membership page and click **Subscribe Annual (US$180/yr)** -> completes on Stripe Hosted Checkout with test card -> redirects to `#membership` -> entitlement auto-syncs to `ACTIVE MEMBER` within seconds
- [ ] Verify double-subscribe guard: clicking Subscribe Annual again while active returns `409 already_active_member`
- [ ] Verify upgrade path: active Member can still upgrade to **Founding Member (US$299)** and reuses the same `stripe_customer_id`
- [ ] Verify **Manage Subscription & Invoices** opens Stripe Billing Portal cleanly
- [ ] Trigger `invoice.payment_failed` in Stripe CLI / Dashboard -> status flips to `PAYMENT PAST DUE` with Billing Portal button
- [ ] Trigger `customer.subscription.deleted` -> status flips to `expired` (Founding seats remain unaffected)
- [ ] Trigger full `charge.refunded` -> status flips to `revoked`
- [ ] Sign out -> verify `state.entitlement` clears immediately and Wheel Lab tab disappears

---

## 5. Cutover to Live Mode

- [ ] Create Live Mode products & prices in Stripe (`US$180/yr`, optional `US$19/mo`, `US$299` one-time)
- [ ] Create Live Mode Webhook endpoint with the same Worker path and 6 events above
- [ ] Update Cloudflare Worker secrets with Live Mode values
- [ ] Run a single smoke verification, confirm webhook HTTP 200 and `stripe_webhook_events` row, then refund to confirm full-refund revocation works in production
