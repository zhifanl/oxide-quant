-- OxideQuant v6.13 — Per-Member Access Codes & 14-Day Trial Server Entitlements
-- Enforces strict RLS on all tables; client browsers can only read their own rows
-- and redeem codes atomically through the SECURITY DEFINER RPC.

create table if not exists public.member_access_codes (
  code_hash text primary key,
  code_prefix text not null,
  tier text not null default 'trial' check (tier in ('trial', 'member', 'founding')),
  trial_days integer not null default 14 check (trial_days >= 0 and trial_days <= 365),
  max_redemptions integer not null default 1 check (max_redemptions >= 1 and max_redemptions <= 1000),
  redemption_count integer not null default 0 check (redemption_count >= 0),
  issued_by uuid references auth.users(id) on delete set null,
  claimed_by uuid references auth.users(id) on delete set null,
  claimed_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_member_access_codes_claimed_by
  on public.member_access_codes (claimed_by)
  where claimed_by is not null;

alter table public.member_access_codes enable row level security;

drop policy if exists "Users can view their own issued or claimed access codes" on public.member_access_codes;
create policy "Users can view their own issued or claimed access codes"
  on public.member_access_codes
  for select
  to authenticated
  using (auth.uid() = issued_by or auth.uid() = claimed_by);

create table if not exists public.user_entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tier text not null default 'guest' check (tier in ('guest', 'trial', 'member', 'founding')),
  status text not null default 'inactive' check (status in ('inactive', 'trialing', 'active', 'expired', 'revoked')),
  trial_started_at timestamptz,
  trial_expires_at timestamptz,
  paid_expires_at timestamptz,
  access_code_hash text references public.member_access_codes(code_hash) on delete set null,
  invite_quota integer not null default 0 check (invite_quota >= 0 and invite_quota <= 20),
  stripe_customer_id text,
  stripe_subscription_id text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.user_entitlements enable row level security;

drop policy if exists "Users can view their own entitlement" on public.user_entitlements;
create policy "Users can view their own entitlement"
  on public.user_entitlements
  for select
  to authenticated
  using (auth.uid() = user_id);

create or replace function public.redeem_member_access_code(p_code_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code public.member_access_codes%rowtype;
  v_now timestamptz := now();
  v_status text;
  v_trial_start timestamptz := null;
  v_trial_end timestamptz := null;
  v_quota integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'authentication_required');
  end if;

  if p_code_hash is null or length(trim(p_code_hash)) <> 64 then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;

  select *
    into v_code
    from public.member_access_codes
   where code_hash = lower(trim(p_code_hash))
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;

  if v_code.revoked_at is not null then
    return jsonb_build_object('ok', false, 'error', 'code_revoked');
  end if;

  if v_code.expires_at is not null and v_code.expires_at <= v_now then
    return jsonb_build_object('ok', false, 'error', 'code_expired');
  end if;

  if v_code.redemption_count >= v_code.max_redemptions then
    return jsonb_build_object('ok', false, 'error', 'code_exhausted');
  end if;

  update public.member_access_codes
     set redemption_count = redemption_count + 1,
         claimed_by = v_uid,
         claimed_at = v_now
   where code_hash = v_code.code_hash;

  if v_code.tier = 'founding' then
    v_status := 'active';
    v_quota := 2;
  elsif v_code.tier = 'member' then
    v_status := 'active';
    v_quota := 2;
  else
    v_status := 'trialing';
    v_trial_start := v_now;
    v_trial_end := v_now + make_interval(days => greatest(1, coalesce(v_code.trial_days, 14)));
    v_quota := 0;
  end if;

  insert into public.user_entitlements (
    user_id,
    tier,
    status,
    trial_started_at,
    trial_expires_at,
    access_code_hash,
    invite_quota,
    updated_at
  )
  values (
    v_uid,
    v_code.tier,
    v_status,
    v_trial_start,
    v_trial_end,
    v_code.code_hash,
    v_quota,
    v_now
  )
  on conflict (user_id) do update
    set tier = case
          when public.user_entitlements.tier = 'founding' then 'founding'
          when public.user_entitlements.tier = 'member' and excluded.tier = 'trial' then 'member'
          else excluded.tier
        end,
        status = case
          when public.user_entitlements.tier = 'founding' then 'active'
          when public.user_entitlements.tier = 'member' and excluded.tier = 'trial' then public.user_entitlements.status
          else excluded.status
        end,
        trial_started_at = coalesce(public.user_entitlements.trial_started_at, excluded.trial_started_at),
        trial_expires_at = coalesce(excluded.trial_expires_at, public.user_entitlements.trial_expires_at),
        access_code_hash = excluded.access_code_hash,
        invite_quota = greatest(public.user_entitlements.invite_quota, excluded.invite_quota),
        updated_at = v_now;

  return jsonb_build_object(
    'ok', true,
    'tier', v_code.tier,
    'status', v_status,
    'trial_started_at', v_trial_start,
    'trial_expires_at', v_trial_end,
    'invite_quota', v_quota
  );
end;
$$;

grant execute on function public.redeem_member_access_code(text) to authenticated;
