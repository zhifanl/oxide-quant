-- OxideQuant v6.15 — Stripe Billing Security & Concurrency Hardening
-- 1. Adds 'past_due' status to user_entitlements for invoice.payment_failed handling.
-- 2. Adds pg_advisory_xact_lock around Founding 50-seat cap counting to prevent race oversell.
-- 3. Adds mark_past_due action in apply_stripe_entitlement_event.

alter table public.user_entitlements
  drop constraint if exists user_entitlements_status_check;

alter table public.user_entitlements
  add constraint user_entitlements_status_check
  check (status in ('inactive', 'trialing', 'active', 'past_due', 'expired', 'revoked'));

create or replace function public.apply_stripe_entitlement_event(
  p_event_id text,
  p_event_type text,
  p_action text,
  p_user_id uuid default null,
  p_plan_id text default null,
  p_customer_id text default null,
  p_subscription_id text default null,
  p_payment_intent_id text default null,
  p_period_end timestamptz default null,
  p_founding_limit integer default 50
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_uid uuid := p_user_id;
  v_inserted integer := 0;
  v_founding_count integer := 0;
begin
  if p_event_id is null or length(trim(p_event_id)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'missing_event_id');
  end if;

  -- Idempotency gate: claim event_id once atomically
  insert into public.stripe_webhook_events (event_id, event_type, user_id, action, processed_at)
  values (trim(p_event_id), coalesce(p_event_type, 'unknown'), v_uid, coalesce(p_action, 'noop'), v_now)
  on conflict (event_id) do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return jsonb_build_object('ok', true, 'duplicate', true, 'action', p_action);
  end if;

  -- Resolve user_id from existing Stripe IDs when webhook lacks client_reference_id
  if v_uid is null and p_subscription_id is not null then
    select user_id into v_uid
      from public.user_entitlements
     where stripe_subscription_id = p_subscription_id
     limit 1;
  end if;

  if v_uid is null and p_payment_intent_id is not null then
    select user_id into v_uid
      from public.user_entitlements
     where stripe_payment_intent_id = p_payment_intent_id
     limit 1;
  end if;

  if v_uid is null and p_customer_id is not null then
    select user_id into v_uid
      from public.user_entitlements
     where stripe_customer_id = p_customer_id
     limit 1;
  end if;

  if v_uid is null then
    return jsonb_build_object('ok', true, 'duplicate', false, 'action', 'unmatched_user');
  end if;

  update public.stripe_webhook_events
     set user_id = v_uid
   where event_id = trim(p_event_id);

  if p_action = 'activate_founding' then
    -- Serialize concurrent Founding seat activations to strictly enforce the 50-seat cap
    perform pg_advisory_xact_lock(hashtext('oxidequant_founding_seats'));

    select count(*)::integer into v_founding_count
      from public.user_entitlements
     where tier = 'founding' and status = 'active' and user_id <> v_uid;

    if v_founding_count >= greatest(1, coalesce(p_founding_limit, 50)) then
      return jsonb_build_object('ok', false, 'error', 'founding_seats_sold_out');
    end if;

    insert into public.user_entitlements (
      user_id, tier, status, paid_expires_at, invite_quota,
      plan_id, stripe_customer_id, stripe_payment_intent_id, updated_at
    )
    values (
      v_uid, 'founding', 'active', null, 2,
      coalesce(p_plan_id, 'founding'), p_customer_id, p_payment_intent_id, v_now
    )
    on conflict (user_id) do update
      set tier = 'founding',
          status = 'active',
          paid_expires_at = null,
          invite_quota = greatest(public.user_entitlements.invite_quota, 2),
          plan_id = coalesce(excluded.plan_id, public.user_entitlements.plan_id),
          stripe_customer_id = coalesce(excluded.stripe_customer_id, public.user_entitlements.stripe_customer_id),
          stripe_payment_intent_id = coalesce(excluded.stripe_payment_intent_id, public.user_entitlements.stripe_payment_intent_id),
          updated_at = v_now;

  elsif p_action in ('activate_member', 'renew_member') then
    insert into public.user_entitlements (
      user_id, tier, status, paid_expires_at, invite_quota,
      plan_id, stripe_customer_id, stripe_subscription_id, stripe_payment_intent_id, updated_at
    )
    values (
      v_uid, 'member', 'active', p_period_end, 2,
      coalesce(p_plan_id, 'member_annual'), p_customer_id, p_subscription_id, p_payment_intent_id, v_now
    )
    on conflict (user_id) do update
      set tier = case
            when public.user_entitlements.tier = 'founding' and public.user_entitlements.status = 'active' then 'founding'
            else 'member'
          end,
          status = 'active',
          paid_expires_at = case
            when public.user_entitlements.tier = 'founding' and public.user_entitlements.status = 'active' then null
            else coalesce(excluded.paid_expires_at, public.user_entitlements.paid_expires_at)
          end,
          invite_quota = greatest(public.user_entitlements.invite_quota, 2),
          plan_id = coalesce(excluded.plan_id, public.user_entitlements.plan_id),
          stripe_customer_id = coalesce(excluded.stripe_customer_id, public.user_entitlements.stripe_customer_id),
          stripe_subscription_id = coalesce(excluded.stripe_subscription_id, public.user_entitlements.stripe_subscription_id),
          stripe_payment_intent_id = coalesce(excluded.stripe_payment_intent_id, public.user_entitlements.stripe_payment_intent_id),
          updated_at = v_now;

  elsif p_action = 'mark_past_due' then
    update public.user_entitlements
       set status = 'past_due',
           paid_expires_at = coalesce(p_period_end, paid_expires_at),
           updated_at = v_now
     where user_id = v_uid
       and tier <> 'founding'
       and status in ('active', 'past_due');

  elsif p_action = 'expire_member' then
    update public.user_entitlements
       set status = 'expired',
           paid_expires_at = coalesce(p_period_end, paid_expires_at, v_now),
           updated_at = v_now
     where user_id = v_uid
       and tier <> 'founding';

  elsif p_action = 'revoke_refund' then
    update public.user_entitlements
       set status = 'revoked',
           updated_at = v_now
     where user_id = v_uid;
  end if;

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'action', p_action,
    'user_id', v_uid
  );
end;
$$;

revoke all on function public.apply_stripe_entitlement_event(text, text, text, uuid, text, text, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.apply_stripe_entitlement_event(text, text, text, uuid, text, text, text, text, timestamptz, integer) to service_role;
