create table if not exists public.user_tracked_institutions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  cik text not null,
  institution_name text not null,
  latest_filing_date text,
  created_at timestamptz not null default now(),
  unique (user_id, cik)
);

create index if not exists idx_user_tracked_institutions_user_created
  on public.user_tracked_institutions (user_id, created_at desc);

alter table public.user_tracked_institutions enable row level security;

revoke all on table public.user_tracked_institutions from anon;
grant select, insert, update, delete on table public.user_tracked_institutions to authenticated;
grant usage, select on sequence public.user_tracked_institutions_id_seq to authenticated;

create policy "Users can select own tracked institutions"
  on public.user_tracked_institutions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert own tracked institutions"
  on public.user_tracked_institutions
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update own tracked institutions"
  on public.user_tracked_institutions
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete own tracked institutions"
  on public.user_tracked_institutions
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);
