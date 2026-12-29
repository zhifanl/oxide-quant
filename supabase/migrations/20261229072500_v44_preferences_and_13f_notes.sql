-- OxideQuant v4.4 Schema Alignment:
-- 1. Expand user_preferences timeframe ('4h', '1w') and position_sizing_mode ('cvar_tail_parity') CHECK constraints
-- 2. Add `notes` column on user_tracked_institutions alongside `latest_filing_date`

alter table public.user_preferences
  drop constraint if exists user_preferences_default_timeframe_check,
  add constraint user_preferences_default_timeframe_check
    check (default_timeframe in ('15m', '1h', '4h', '1d', '1w')),
  drop constraint if exists user_preferences_position_sizing_mode_check,
  add constraint user_preferences_position_sizing_mode_check
    check (position_sizing_mode in ('atr_risk_parity', 'volatility_target', 'half_kelly', 'cvar_tail_parity'));

alter table public.user_tracked_institutions
  add column if not exists notes text not null default '';
