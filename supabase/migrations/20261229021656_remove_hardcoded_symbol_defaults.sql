-- OxideQuant v4.1.2: Remove all hardcoded ticker defaults from Postgres tables
alter table public.user_preferences alter column default_symbol set default '';
alter table public.user_watchlists alter column symbols set default '{}'::text[];
alter table public.paper_broker_accounts alter column symbol set default '';
