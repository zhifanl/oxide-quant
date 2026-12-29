-- OxideQuant v3.0 Cloud Persistence & Auth-Scoped RLS Schema
-- Follows Supabase Postgres Best Practices:
--   1. IDENTITY bigint primary keys & timestamptz / numeric / jsonb types
--   2. Explicit foreign-key composite indexes on (user_id, created_at desc)
--   3. Least-privilege grants (anon revoked, authenticated granted CRUD)
--   4. Cached scalar (select auth.uid()) = user_id per-operation RLS policies
--   5. SECURITY INVOKER trigger function in non-exposed private schema

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

create table public.user_preferences (
  user_id uuid primary key default (auth.uid()) references auth.users(id) on delete cascade,
  display_name text not null default '',
  theme text not null default 'dark' check (theme in ('dark', 'light')),
  colorblind_safe boolean not null default false,
  default_symbol text not null default 'SPY',
  default_timeframe text not null default '1d' check (default_timeframe in ('15m', '1h', '1d')),
  default_strategy text not null default 'regime_ensemble',
  initial_capital numeric(14, 2) not null default 10000.00 check (initial_capital >= 100),
  risk_per_trade_pct numeric(6, 3) not null default 2.000,
  commission_bps numeric(6, 2) not null default 4.00,
  position_sizing_mode text not null default 'atr_risk_parity' check (position_sizing_mode in ('atr_risk_parity', 'volatility_target', 'half_kelly')),
  target_volatility_pct numeric(6, 2) not null default 15.00,
  trade_direction_mode text not null default 'long_only' check (trade_direction_mode in ('long_only', 'long_short')),
  ui_layout jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_user_preferences_updated_at
before update on public.user_preferences
for each row execute function private.set_updated_at();

alter table public.user_preferences enable row level security;
revoke all on table public.user_preferences from anon, authenticated;
grant select, insert, update, delete on table public.user_preferences to authenticated;

create policy "user_preferences_select_own"
on public.user_preferences for select to authenticated
using ((select auth.uid()) = user_id);

create policy "user_preferences_insert_own"
on public.user_preferences for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "user_preferences_update_own"
on public.user_preferences for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "user_preferences_delete_own"
on public.user_preferences for delete to authenticated
using ((select auth.uid()) = user_id);

create table public.user_watchlists (
  id bigint generated always as identity primary key,
  user_id uuid not null default (auth.uid()) references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  symbols text[] not null default array['SPY', 'QQQM', 'FXAIX', 'FKDNX', 'NVDA']::text[],
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index user_watchlists_user_id_created_idx on public.user_watchlists (user_id, created_at desc);

create trigger trg_user_watchlists_updated_at
before update on public.user_watchlists
for each row execute function private.set_updated_at();

alter table public.user_watchlists enable row level security;
revoke all on table public.user_watchlists from anon, authenticated;
grant select, insert, update, delete on table public.user_watchlists to authenticated;
grant usage, select on sequence public.user_watchlists_id_seq to authenticated;

create policy "user_watchlists_select_own"
on public.user_watchlists for select to authenticated
using ((select auth.uid()) = user_id);

create policy "user_watchlists_insert_own"
on public.user_watchlists for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "user_watchlists_update_own"
on public.user_watchlists for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "user_watchlists_delete_own"
on public.user_watchlists for delete to authenticated
using ((select auth.uid()) = user_id);

create table public.saved_strategies (
  id bigint generated always as identity primary key,
  user_id uuid not null default (auth.uid()) references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  symbol text not null,
  timeframe text not null default '1d',
  strategy_id text not null,
  params jsonb not null default '{}'::jsonb,
  risk_config jsonb not null default '{}'::jsonb,
  metrics_snapshot jsonb not null default '{}'::jsonb,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create index saved_strategies_user_id_created_idx on public.saved_strategies (user_id, created_at desc);

alter table public.saved_strategies enable row level security;
revoke all on table public.saved_strategies from anon, authenticated;
grant select, insert, update, delete on table public.saved_strategies to authenticated;
grant usage, select on sequence public.saved_strategies_id_seq to authenticated;

create policy "saved_strategies_select_own"
on public.saved_strategies for select to authenticated
using ((select auth.uid()) = user_id);

create policy "saved_strategies_insert_own"
on public.saved_strategies for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "saved_strategies_update_own"
on public.saved_strategies for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "saved_strategies_delete_own"
on public.saved_strategies for delete to authenticated
using ((select auth.uid()) = user_id);

create table public.saved_portfolios (
  id bigint generated always as identity primary key,
  user_id uuid not null default (auth.uid()) references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  symbols text[] not null,
  allocation_mode text not null default 'inverse_volatility',
  rebalance_cadence text not null default 'monthly',
  custom_weights jsonb not null default '{}'::jsonb,
  metrics_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index saved_portfolios_user_id_created_idx on public.saved_portfolios (user_id, created_at desc);

create trigger trg_saved_portfolios_updated_at
before update on public.saved_portfolios
for each row execute function private.set_updated_at();

alter table public.saved_portfolios enable row level security;
revoke all on table public.saved_portfolios from anon, authenticated;
grant select, insert, update, delete on table public.saved_portfolios to authenticated;
grant usage, select on sequence public.saved_portfolios_id_seq to authenticated;

create policy "saved_portfolios_select_own"
on public.saved_portfolios for select to authenticated
using ((select auth.uid()) = user_id);

create policy "saved_portfolios_insert_own"
on public.saved_portfolios for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "saved_portfolios_update_own"
on public.saved_portfolios for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "saved_portfolios_delete_own"
on public.saved_portfolios for delete to authenticated
using ((select auth.uid()) = user_id);

create table public.paper_broker_accounts (
  user_id uuid primary key default (auth.uid()) references auth.users(id) on delete cascade,
  symbol text not null default 'BTC-USD',
  timeframe text not null default '1h',
  strategy_id text not null default 'regime_ensemble',
  cash numeric(14, 2) not null default 10000.00,
  equity numeric(14, 2) not null default 10000.00,
  realized_pnl numeric(14, 2) not null default 0.00,
  open_position jsonb,
  trade_history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create trigger trg_paper_broker_accounts_updated_at
before update on public.paper_broker_accounts
for each row execute function private.set_updated_at();

alter table public.paper_broker_accounts enable row level security;
revoke all on table public.paper_broker_accounts from anon, authenticated;
grant select, insert, update, delete on table public.paper_broker_accounts to authenticated;

create policy "paper_broker_accounts_select_own"
on public.paper_broker_accounts for select to authenticated
using ((select auth.uid()) = user_id);

create policy "paper_broker_accounts_insert_own"
on public.paper_broker_accounts for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "paper_broker_accounts_update_own"
on public.paper_broker_accounts for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "paper_broker_accounts_delete_own"
on public.paper_broker_accounts for delete to authenticated
using ((select auth.uid()) = user_id);
