-- (2 Dec 2026, owner) Clear all Stock Inventory data before the real stock is loaded.
--
-- RUN THIS ONLY WHEN YOU ARE READY. It empties, for every user of the portal:
--   POS Terminal and Sound Box units (in stock AND at merchants: Stock Inventory, Merchant Deployment), SIM cards,
--   material quantities / movements / monthly counts / lost list, merchant kits, Stock Requests and the batch-upload
--   staging table.
-- It keeps: the material catalogue (types), branches, staff, KPI rules and history, Merchant App Review records
--   (POS Terminal, Sound Box, KHQR, Credit Card, Merchant Visits), Merchant History (returned merchants), audit log.
-- A full copy of everything removed is kept in the app schema (app.cleared_20261202_<table>), never shown to anyone.
-- It runs once only: a second run does nothing (so it can never empty the real stock loaded later).

do $clear$
declare
  t text;
  v_tables text[] := array['devices', 'device_kits', 'material_serials', 'material_qty', 'material_movements',
                           'material_counts', 'material_lost', 'requisitions', 'stock_batch_staging'];
  v_counts jsonb := '{}'::jsonb; n bigint;
begin
  if to_regclass('app.cleared_20261202_done') is not null then
    raise notice 'Stock data was already cleared on 2 Dec 2026 - nothing done.';
    return;
  end if;

  -- 1. copies
  foreach t in array v_tables loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('create table app.%I as table public.%I', 'cleared_20261202_' || t, t);
    execute format('revoke all on table app.%I from public, anon, authenticated', 'cleared_20261202_' || t);
    execute format('select count(*) from app.%I', 'cleared_20261202_' || t) into n;
    v_counts := v_counts || jsonb_build_object(t, n);
  end loop;

  -- 2. empty (all together)
  execute 'truncate table ' || (select string_agg(format('public.%I', x), ', ') from unnest(v_tables) x where to_regclass('public.' || x) is not null);

  -- 3. done (marker) + audit
  create table app.cleared_20261202_done (cleared_at timestamptz not null default now(), counts jsonb);
  insert into app.cleared_20261202_done (counts) values (v_counts);
  revoke all on table app.cleared_20261202_done from public, anon, authenticated;
  insert into public.audit_logs (title, detail, branch_id, action, target, status)
  values ('Stock Data Cleared', 'Before loading the real stock. Removed (a copy is kept): ' || v_counts::text,
          '100', 'STOCK_CLEAR', 'stock', 'Success');
  if to_regclass('app.kpi_summary_cache') is not null then delete from app.kpi_summary_cache where true; end if;
  raise notice 'Stock data cleared: %', v_counts;
end $clear$;

-- Check (optional): select * from app.cleared_20261202_done;
