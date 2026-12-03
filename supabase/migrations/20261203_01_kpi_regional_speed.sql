-- (3 Dec 2026) KPI figures: back to their speed before the Regional points (SQL of 2 Dec 2026).
--
-- The daily points of KPI Performance looked up each row's region one row at a time (thousands of lookups): working out
-- the month's KPI took about 6 s instead of about 4 s. Now the Regional staff are listed ONCE per calculation and each
-- row only checks that list. Same figures (checked on the live data: identical result), about 4 s again.
-- Safe to run more than once.

-- The Regional staff, as one small list { staff ID: true } (Merchant Visit Staff tab "Region"; a staff member not in that
-- list follows the region of their portal account's branch) - the same rule as app.kpi_staff_regional.
create or replace function app.kpi_regional_set()
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select coalesce(jsonb_object_agg(s, true), '{}'::jsonb) from (
    select m.staff_id as s from public.mv_staff m where m.region = 'Regional'
    union
    select sp.emp_id from public.staff_profiles sp join public.branches b on b.id = sp.branch_id
     where coalesce(b.region, '') ~* '^(provinc|region)'
       and not exists (select 1 from public.mv_staff m where m.staff_id = sp.emp_id)) x;
$function$;
revoke all on function app.kpi_regional_set() from public, anon, authenticated;

do $do$
declare d text;
  v_slow text := 'cross join lateral (select case when app.kpi_staff_regional(ev.staff_id) then (select app.kpi_points_map(true)) else (select app.kpi_points_map(false)) end as m) rp';
  v_fast text := 'cross join (select app.kpi_points_map(false) as m0, app.kpi_points_map(true) as m1, app.kpi_regional_set() as regs offset 0) rpm cross join lateral (select case when rpm.regs ? ev.staff_id then rpm.m1 else rpm.m0 end as m) rp';
begin
  d := pg_get_functiondef('app.kpi_dashboard_summary_compute(date,date)'::regprocedure);
  if position('app.kpi_regional_set()' in d) > 0 then return; end if;          -- done before
  if position(v_slow in d) = 0 then
    raise exception 'app.kpi_dashboard_summary_compute: the function is not as expected (run the SQL of 2 Dec 2026 first) - nothing was changed.';
  end if;
  execute replace(d, v_slow, v_fast);
end $do$;
