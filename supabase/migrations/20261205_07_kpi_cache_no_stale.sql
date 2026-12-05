-- 20261205_07_kpi_cache_no_stale.sql
-- (5 Dec 2026) A KPI recalculation that started BEFORE a change can no longer save its old result AFTER the change.
--
-- What happened: deleting 6 Back Office tasks within 16 seconds. Each delete cleared app.kpi_summary_cache, and the
-- page recalculated. The recalculation started by the FIRST delete was still running during the next deletes; it
-- finished last and saved its result (still counting the deleted tasks). Readers accept a saved result for up to
-- 6 minutes, so "My KPI points" kept showing 76.2 pts / 16 tasks after every task was gone.
--
-- Fix:
--   1. app.kpi_cache_floor holds the time of the last full reset.
--   2. app.kpi_cache_reset() moves that time forward and clears the cache (replaces every
--      "delete from app.kpi_summary_cache where true;" in the KPI functions: adding / deleting a Back Office task,
--      saving rules, targets, grades, staff sync ...).
--   3. A trigger on app.kpi_summary_cache refuses to save a result whose built_at (the start of its calculation)
--      is older than the last reset. Readers are unchanged.
-- Safe to run more than once. Ends by clearing the cache (KPI figures are recalculated on the next view).

create table if not exists app.kpi_cache_floor (
  id int primary key default 1 check (id = 1),
  at timestamptz not null default '-infinity'
);
insert into app.kpi_cache_floor (id, at) values (1, '-infinity') on conflict (id) do nothing;
revoke all on app.kpi_cache_floor from public;
do $g$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on app.kpi_cache_floor from anon, authenticated'; end if;
end $g$;

create or replace function app.kpi_cache_reset()
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  update app.kpi_cache_floor f set at = greatest(f.at, clock_timestamp()) where f.id = 1;
  delete from app.kpi_summary_cache where true;
end
$function$;
revoke all on function app.kpi_cache_reset() from public;

create or replace function app.kpi_cache_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  -- a calculation that started before the last reset may hold data that no longer exists: do not save it
  if new.built_at < coalesce((select f.at from app.kpi_cache_floor f where f.id = 1), '-infinity'::timestamptz) then
    return null;
  end if;
  return new;
end
$function$;
revoke all on function app.kpi_cache_guard() from public;

drop trigger if exists kpi_cache_guard on app.kpi_summary_cache;
create trigger kpi_cache_guard
  before insert or update on app.kpi_summary_cache
  for each row execute function app.kpi_cache_guard();

-- Every KPI function that clears the whole cache now uses app.kpi_cache_reset() (edited in place: nothing else changes).
do $mig$
declare
  r record;
  v_new text;
  c_old constant text := 'delete from app.kpi_summary_cache where true;';
  c_new constant text := 'perform app.kpi_cache_reset();';
  v_n int := 0;
begin
  for r in
    select p.oid, n.nspname || '.' || p.proname as fn, pg_get_functiondef(p.oid) as def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'app') and p.prokind = 'f'
       and p.proname not in ('kpi_cache_reset')
       and position(c_old in pg_get_functiondef(p.oid)) > 0
  loop
    v_new := replace(r.def, c_old, c_new);
    execute v_new;
    v_n := v_n + 1;
    raise notice '%: full cache clear now uses app.kpi_cache_reset()', r.fn;
  end loop;
  raise notice 'Functions updated: %', v_n;
end
$mig$;

-- Clear today's out-of-date results now.
select app.kpi_cache_reset();

-- Check (should return 0 rows): functions that still clear the cache without moving the reset time.
select n.nspname || '.' || p.proname as still_old_clear
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'app') and p.prokind = 'f' and p.proname <> 'kpi_cache_reset'
   and position('delete from app.kpi_summary_cache where true;' in pg_get_functiondef(p.oid)) > 0;
