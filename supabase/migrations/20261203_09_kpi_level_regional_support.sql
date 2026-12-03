-- =====================================================================================================
-- 20261203_09_kpi_level_regional_support.sql  (3 Dec 2026)
--
-- One more KPI role in Staff Directory -> Merchant Visit Staff: "Regional Support" (REGIONAL_SUPPORT).
-- Staff who support the Regional (provincial) branches: full KPI target, like HO Support; the KPI page shows
-- "Regional Support" as their position. Stored in public.kpi_management_staff like HO Support and Management.
-- Only the allowed values change (table check + public.kpi_management_set); nothing else in the function changes.
-- Safe to run more than once.
-- =====================================================================================================

begin;

alter table public.kpi_management_staff drop constraint if exists kpi_management_staff_level_chk;
alter table public.kpi_management_staff add constraint kpi_management_staff_level_chk
  check (level in ('MANAGEMENT', 'HO_SUPPORT', 'REGIONAL_SUPPORT'));

do $do$
declare
  v_old text := pg_get_functiondef('public.kpi_management_set(jsonb)'::regprocedure);
  v_new text;
begin
  if position('REGIONAL_SUPPORT' in v_old) > 0 then
    raise notice 'kpi_management_set already accepts REGIONAL_SUPPORT';
    return;
  end if;
  v_new := replace(v_old, $q$v_level not in ('MANAGEMENT', 'HO_SUPPORT')$q$, $q$v_level not in ('MANAGEMENT', 'HO_SUPPORT', 'REGIONAL_SUPPORT')$q$);
  if v_new = v_old then
    raise exception 'kpi_management_set: the level check was not found - nothing changed';
  end if;
  execute v_new;
  raise notice 'kpi_management_set now accepts REGIONAL_SUPPORT';
end $do$;

commit;

-- check: both should be true
select position('REGIONAL_SUPPORT' in pg_get_constraintdef(c.oid)) > 0 as table_accepts,
       position('REGIONAL_SUPPORT' in pg_get_functiondef('public.kpi_management_set(jsonb)'::regprocedure)) > 0 as function_accepts
  from pg_constraint c where c.conname = 'kpi_management_staff_level_chk';
