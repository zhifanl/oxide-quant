-- OxideQuant v6.0 — One-Stop Investor Hub Tables (Real Holdings Lots, Alerts, Decision Journal, Saved DCF Valuations)
-- Enforces Supabase RLS best practices: TO authenticated, (select auth.uid()) = user_id on all CRUD + WITH CHECK on UPDATE + user_id indexes.

create table if not exists public.portfolio_lots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null check (char_length(symbol) between 1 and 16),
  side text not null default 'buy' check (side in ('buy', 'sell', 'drip')),
  shares numeric(18, 6) not null check (shares > 0),
  cost_basis_per_share numeric(18, 6) not null check (cost_basis_per_share >= 0),
  trade_date date not null default current_date,
  account_label text not null default 'Taxable' check (char_length(account_label) <= 48),
  notes text not null default '' check (char_length(notes) <= 240),
  created_at timestamptz not null default now()
);

create index if not exists idx_portfolio_lots_user_created
  on public.portfolio_lots (user_id, created_at desc);

alter table public.portfolio_lots enable row level security;

drop policy if exists "portfolio_lots_select_own" on public.portfolio_lots;
create policy "portfolio_lots_select_own"
  on public.portfolio_lots for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "portfolio_lots_insert_own" on public.portfolio_lots;
create policy "portfolio_lots_insert_own"
  on public.portfolio_lots for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "portfolio_lots_update_own" on public.portfolio_lots;
create policy "portfolio_lots_update_own"
  on public.portfolio_lots for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "portfolio_lots_delete_own" on public.portfolio_lots;
create policy "portfolio_lots_delete_own"
  on public.portfolio_lots for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------

create table if not exists public.price_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null check (char_length(symbol) between 1 and 16),
  condition_type text not null check (
    condition_type in (
      'price_above', 'price_below', 'rsi_below', 'rsi_above',
      'pe_below', 'resistance_break', 'support_break'
    )
  ),
  threshold_value numeric(18, 4),
  note text not null default '' check (char_length(note) <= 200),
  is_active boolean not null default true,
  triggered_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_price_alerts_user_created
  on public.price_alerts (user_id, created_at desc);

alter table public.price_alerts enable row level security;

drop policy if exists "price_alerts_select_own" on public.price_alerts;
create policy "price_alerts_select_own"
  on public.price_alerts for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "price_alerts_insert_own" on public.price_alerts;
create policy "price_alerts_insert_own"
  on public.price_alerts for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "price_alerts_update_own" on public.price_alerts;
create policy "price_alerts_update_own"
  on public.price_alerts for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "price_alerts_delete_own" on public.price_alerts;
create policy "price_alerts_delete_own"
  on public.price_alerts for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------

create table if not exists public.investment_journal (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null check (char_length(symbol) between 1 and 16),
  stance text not null default 'buy_thesis' check (
    stance in ('buy_thesis', 'hold_review', 'trim_sell', 'watchlist_idea')
  ),
  title text not null check (char_length(title) between 1 and 160),
  thesis_notes text not null default '' check (char_length(thesis_notes) <= 1000),
  target_price numeric(18, 4),
  snapshot_price numeric(18, 4),
  snapshot_pe numeric(12, 2),
  snapshot_verdict text,
  created_at timestamptz not null default now()
);

create index if not exists idx_investment_journal_user_created
  on public.investment_journal (user_id, created_at desc);

alter table public.investment_journal enable row level security;

drop policy if exists "investment_journal_select_own" on public.investment_journal;
create policy "investment_journal_select_own"
  on public.investment_journal for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "investment_journal_insert_own" on public.investment_journal;
create policy "investment_journal_insert_own"
  on public.investment_journal for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "investment_journal_update_own" on public.investment_journal;
create policy "investment_journal_update_own"
  on public.investment_journal for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "investment_journal_delete_own" on public.investment_journal;
create policy "investment_journal_delete_own"
  on public.investment_journal for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------

create table if not exists public.saved_valuations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null check (char_length(symbol) between 1 and 16),
  fair_value numeric(18, 4) not null,
  spot_price numeric(18, 4) not null,
  upside_pct numeric(12, 2),
  implied_cagr_pct numeric(12, 2),
  wacc_pct numeric(8, 2),
  fcf_growth_pct numeric(8, 2),
  terminal_growth_pct numeric(8, 2),
  created_at timestamptz not null default now()
);

create index if not exists idx_saved_valuations_user_created
  on public.saved_valuations (user_id, created_at desc);

alter table public.saved_valuations enable row level security;

drop policy if exists "saved_valuations_select_own" on public.saved_valuations;
create policy "saved_valuations_select_own"
  on public.saved_valuations for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "saved_valuations_insert_own" on public.saved_valuations;
create policy "saved_valuations_insert_own"
  on public.saved_valuations for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "saved_valuations_update_own" on public.saved_valuations;
create policy "saved_valuations_update_own"
  on public.saved_valuations for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "saved_valuations_delete_own" on public.saved_valuations;
create policy "saved_valuations_delete_own"
  on public.saved_valuations for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Explicit least-privilege role grants (revoke anon, grant authenticated Data API CRUD)
revoke all on public.portfolio_lots from anon;
revoke all on public.price_alerts from anon;
revoke all on public.investment_journal from anon;
revoke all on public.saved_valuations from anon;

grant select, insert, update, delete on public.portfolio_lots to authenticated;
grant select, insert, update, delete on public.price_alerts to authenticated;
grant select, insert, update, delete on public.investment_journal to authenticated;
grant select, insert, update, delete on public.saved_valuations to authenticated;
