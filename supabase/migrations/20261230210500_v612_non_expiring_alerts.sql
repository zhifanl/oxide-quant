-- OxideQuant v6.12 — Non-Expiring Alerts (IV/Vol, Earnings, Persistent & Snooze)
-- Extends existing public.price_alerts table (RLS already enabled and enforced).

alter table public.price_alerts
  drop constraint if exists price_alerts_condition_type_check;

alter table public.price_alerts
  add constraint price_alerts_condition_type_check check (
    condition_type in (
      'price_above', 'price_below',
      'iv_above', 'iv_below',
      'earnings_within_days',
      'rsi_below', 'rsi_above',
      'pe_below', 'resistance_break', 'support_break'
    )
  );

alter table public.price_alerts
  add column if not exists persistent boolean not null default true,
  add column if not exists snoozed_until timestamptz;
