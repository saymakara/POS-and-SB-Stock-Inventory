-- =====================================================================================================
-- 20261203_12_kpi_level_special_shift.sql  (3 Dec 2026)
--
-- One more KPI role in Staff Directory -> Merchant Visit Staff: "Special Shift" (SPECIAL_SHIFT).
-- Full KPI target, like HO Support; the KPI Performance page shows these staff under "100 Special Shift".
-- Stored in public.kpi_management_staff like the other roles. Only the allowed values change
-- (table check + public.kpi_management_set); nothing else in the function changes.
-- Needs 20261203_09 (Regional Support) - already on the live database. Safe to run more than once.
-- =====================================================================================================

begin;

alter table public.kpi_management_staff drop constraint if exists kpi_management_staff_level_chk;
alter table public.kpi_management_staff add constraint kpi_management_staff_level_chk
  check (level in ('MANAGEMENT', 'HO_SUPPORT', 'REGIONAL_SUPPORT', 'SPECIAL_SHIFT'));

do $do$
declare
  v_old text := pg_get_functiondef('public.kpi_management_set(jsonb)'::regprocedure);
  v_new text;
begin
  if position('SPECIAL_SHIFT' in v_old) > 0 then
    raise notice 'kpi_management_set already accepts SPECIAL_SHIFT';
    return;
  end if;
  v_new := replace(v_old, $q$v_level not in ('MANAGEMENT', 'HO_SUPPORT', 'REGIONAL_SUPPORT')$q$,
                          $q$v_level not in ('MANAGEMENT', 'HO_SUPPORT', 'REGIONAL_SUPPORT', 'SPECIAL_SHIFT')$q$);
  if v_new = v_old then
    raise exception 'kpi_management_set: the level check was not found (run 20261203_09 first) - nothing changed';
  end if;
  execute v_new;
  raise notice 'kpi_management_set now accepts SPECIAL_SHIFT';
end $do$;

commit;

notify pgrst, 'reload schema';

-- check: both should be true
select position('SPECIAL_SHIFT' in pg_get_constraintdef(c.oid)) > 0 as table_accepts,
       position('SPECIAL_SHIFT' in pg_get_functiondef('public.kpi_management_set(jsonb)'::regprocedure)) > 0 as function_accepts
  from pg_constraint c where c.conname = 'kpi_management_staff_level_chk';
