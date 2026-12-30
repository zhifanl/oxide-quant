-- OxideQuant v6.1 — Synced Brokerage Trade History (Wealthsimple, Questrade, IBKR, Fidelity, Schwab, Robinhood, Webull, Coinbase)
-- Strict Supabase RLS: TO authenticated, (select auth.uid()) = user_id on all CRUD + WITH CHECK on UPDATE + idempotent dedupe_hash uniqueness.

create table if not exists public.synced_trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  dedupe_hash text not null check (char_length(dedupe_hash) between 16 and 128),
  broker text not null default 'Wealthsimple' check (char_length(broker) <= 48),
  account_label text not null default 'Personal' check (char_length(account_label) <= 64),
  symbol text not null check (char_length(symbol) between 1 and 20),
  side text not null check (side in ('buy', 'sell', 'dividend', 'drip')),
  quantity numeric(18, 6) not null check (quantity > 0),
  price numeric(18, 6) not null check (price >= 0),
  fee numeric(18, 6) not null default 0 check (fee >= 0),
  currency text not null default 'USD' check (char_length(currency) between 2 and 8),
  executed_at timestamptz not null,
  emotion_tag text check (emotion_tag is null or char_length(emotion_tag) <= 32),
  notes text not null default '' check (char_length(notes) <= 300),
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_hash)
);

create index if not exists idx_synced_trades_user_exec
  on public.synced_trades (user_id, executed_at desc);

alter table public.synced_trades enable row level security;

drop policy if exists "synced_trades_select_own" on public.synced_trades;
create policy "synced_trades_select_own"
  on public.synced_trades for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "synced_trades_insert_own" on public.synced_trades;
create policy "synced_trades_insert_own"
  on public.synced_trades for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "synced_trades_update_own" on public.synced_trades;
create policy "synced_trades_update_own"
  on public.synced_trades for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "synced_trades_delete_own" on public.synced_trades;
create policy "synced_trades_delete_own"
  on public.synced_trades for delete
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.synced_trades from anon;
grant select, insert, update, delete on public.synced_trades to authenticated;
