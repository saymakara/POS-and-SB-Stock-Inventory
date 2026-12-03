-- =====================================================================================================
-- 20261203_05_kpi_regional_grades.sql  (3 Dec 2026)
--
-- Regional KPI grades: three standards (A, B, C) for Regional staff, so a high-potential province
-- (e.g. Siem Reap, 25 pts/day) and a rural branch (e.g. Ratanakiri, 18 pts/day) each have their own target.
--   * each grade: a name the Super Admin can change (default "Grade A/B/C") and its staff targets
--     (daily, weekly, monthly, quarterly)
--   * each Regional staff member: their grade, set in Staff Directory -> Merchant Visit Staff (Super Admin);
--     a staff member with no grade uses the default grade
--   * points per task do not change (KPI Point Matrix -> Regional points)
--
-- Stored in public.kpi_settings.reg_grades (jsonb), so every KPI screen and the Merchant Visit app's
-- "My KPI" get it with the targets they already load. No Merchant Visit app update is needed.
--
--   reg_grades = { "grades":   [ { "id": "A", "name": "Grade A", "staff_daily_target": 25, "staff_weekly_target": 125,
--                                  "staff_monthly_target": 450, "staff_quarterly_target": 1350 }, ...B, C ],
--                  "staff":    { "<staff id, lower case>": "A" | "B" | "C", ... },
--                  "default":  "A" }
--
-- Start: the three grades hold today's Regional staff targets, no staff member has a grade, default A
-- -> every figure stays exactly as today until the Super Admin changes a grade.
--
-- Safe to run more than once.
-- =====================================================================================================

alter table public.kpi_settings add column if not exists reg_grades jsonb;

update public.kpi_settings s set reg_grades = jsonb_build_object(
    'grades', (select jsonb_agg(jsonb_build_object(
                 'id', g.id, 'name', 'Grade ' || g.id,
                 'staff_daily_target',     coalesce(s.reg_staff_daily_target, s.staff_daily_target),
                 'staff_weekly_target',    coalesce(s.reg_staff_weekly_target, s.staff_weekly_target),
                 'staff_monthly_target',   coalesce(s.reg_staff_monthly_target, s.staff_monthly_target),
                 'staff_quarterly_target', coalesce(s.reg_staff_quarterly_target, s.staff_quarterly_target)) order by g.id)
               from unnest(array['A', 'B', 'C']) g(id)),
    'staff', '{}'::jsonb,
    'default', 'A')
 where s.id = 1 and s.reg_grades is null;

-- (an earlier copy of this file gave grades per branch: each Merchant Visit staff member of a graded branch keeps
--  that grade as their own; the branch list is then dropped)
update public.kpi_settings s set reg_grades = (s.reg_grades - 'branches') || jsonb_build_object('staff',
    coalesce(s.reg_grades->'staff', '{}'::jsonb)
    || coalesce((select jsonb_object_agg(lower(btrim(m.staff_id)), b.value)
                   from public.mv_staff m
                   join jsonb_each_text(s.reg_grades->'branches') b on b.key = btrim(m.branch_id::text)
                  where btrim(coalesce(m.staff_id, '')) <> '' and b.value in ('A', 'B', 'C')), '{}'::jsonb))
 where s.id = 1 and s.reg_grades ? 'branches';

-- The grade (A / B / C) of a staff member: their own grade (Staff Directory), else the default grade.
-- p_grades = the reg_grades value.
create or replace function app.kpi_grade_of(p_grades jsonb, p_staff text)
returns text
language sql
immutable
set search_path to ''
as $$
  select coalesce(
    nullif(p_grades->'staff'->>lower(btrim(coalesce(p_staff, ''))), ''),
    nullif(p_grades->>'default', ''),
    'A');
$$;

-- The targets of one staff member: Phnom Penh as before; Regional = the Regional targets, then the staff
-- targets of their grade, plus "grade" and "grade_name" (shown by the app when it wants to).
create or replace function app.kpi_targets_staff(t jsonb, p_staff text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_reg boolean := app.kpi_staff_regional(p_staff);
  v_out jsonb := app.kpi_targets_region(t, v_reg);
  v_grades jsonb;
  v_id text;
  v_g jsonb;
begin
  if not v_reg or v_out is null then return v_out; end if;
  -- the saved grades (a grade set a moment ago counts at once), else the ones the caller has
  v_grades := coalesce((select s.reg_grades from public.kpi_settings s where s.id = 1), nullif(t->'reg_grades', 'null'::jsonb));
  if v_grades is null or jsonb_typeof(v_grades->'grades') <> 'array' then return v_out; end if;
  v_id := app.kpi_grade_of(v_grades, p_staff);
  select g into v_g from jsonb_array_elements(v_grades->'grades') g where g->>'id' = v_id limit 1;
  if v_g is null then return v_out; end if;
  return v_out
    || (select coalesce(jsonb_object_agg(k, v_g->k), '{}'::jsonb)
          from unnest(array['staff_daily_target', 'staff_weekly_target', 'staff_monthly_target', 'staff_quarterly_target']) k
         where jsonb_typeof(v_g->k) = 'number')
    || jsonb_build_object('grade', v_id, 'grade_name', coalesce(v_g->>'name', 'Grade ' || v_id));
end $$;

-- Save the grade names and targets (Super Admin only). p = { grades: [{id, name, staff_daily_target,
-- staff_weekly_target, staff_monthly_target, staff_quarterly_target}], default: "A" }
-- The staff grades are kept (they are set in Staff Directory with kpi_set_staff_grades).
create or replace function public.kpi_save_regional_grades(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  r public.kpi_settings;
  v_grades jsonb := '[]'::jsonb;
  v_staff jsonb;
  v_default text := upper(btrim(coalesce(p->>'default', 'A')));
  v_id text; v_g jsonb; v_name text; v_num numeric; k text;
  v_old jsonb;
  v_t jsonb;
begin
  if coalesce(app.role(), '') <> 'SUPER_ADMIN' then
    raise exception 'Only a Super Admin can change the Regional grades.' using errcode = '42501';
  end if;
  if jsonb_typeof(p->'grades') <> 'array' then
    raise exception 'INPUT: grades is required.' using errcode = '22023';
  end if;
  select s.reg_grades into v_old from public.kpi_settings s where s.id = 1;

  foreach v_id in array array['A', 'B', 'C'] loop
    select g into v_g from jsonb_array_elements(p->'grades') g where upper(btrim(g->>'id')) = v_id limit 1;
    if v_g is null then
      select g into v_g from jsonb_array_elements(coalesce(v_old->'grades', '[]'::jsonb)) g where g->>'id' = v_id limit 1;
    end if;
    v_name := left(regexp_replace(btrim(coalesce(v_g->>'name', '')), '\s+', ' ', 'g'), 40);
    if v_name = '' then v_name := 'Grade ' || v_id; end if;
    v_t := jsonb_build_object('id', v_id, 'name', v_name);
    foreach k in array array['staff_daily_target', 'staff_weekly_target', 'staff_monthly_target', 'staff_quarterly_target'] loop
      begin
        v_num := nullif(btrim(coalesce(v_g->>k, '')), '')::numeric;
      exception when others then
        raise exception 'INPUT: % of % is not a number.', k, v_name using errcode = '22023';
      end;
      if v_num is null then
        raise exception 'INPUT: % of % is required.', k, v_name using errcode = '22023';
      end if;
      if v_num < 0 or v_num > 100000 then
        raise exception 'INPUT: % of % must be between 0 and 100000.', k, v_name using errcode = '22023';
      end if;
      v_t := v_t || jsonb_build_object(k, v_num);
    end loop;
    v_grades := v_grades || jsonb_build_array(v_t);
  end loop;

  if (select count(distinct lower(g->>'name')) from jsonb_array_elements(v_grades) g) < 3 then
    raise exception 'INPUT: each grade needs its own name.' using errcode = '22023';
  end if;
  if v_default not in ('A', 'B', 'C') then v_default := 'A'; end if;

  v_staff := case when jsonb_typeof(v_old->'staff') = 'object' then v_old->'staff' else '{}'::jsonb end;

  -- the old single Regional staff targets follow the default grade (anything still reading them stays right)
  select g into v_g from jsonb_array_elements(v_grades) g where g->>'id' = v_default;
  update public.kpi_settings set
    reg_grades = jsonb_build_object('grades', v_grades, 'staff', v_staff, 'default', v_default),
    reg_staff_daily_target     = (v_g->>'staff_daily_target')::numeric,
    reg_staff_weekly_target    = (v_g->>'staff_weekly_target')::numeric,
    reg_staff_monthly_target   = (v_g->>'staff_monthly_target')::numeric,
    reg_staff_quarterly_target = (v_g->>'staff_quarterly_target')::numeric,
    updated_by = app.label(),
    updated_at = now()
  where id = 1
  returning * into r;

  insert into public.audit_logs (title, detail, action, target, branch_id)
  values ('KPI Regional Grades Updated',
          (select string_agg(g->>'name' || ': ' || (g->>'staff_daily_target') || ' pts/day · ' || (g->>'staff_monthly_target') || ' pts/mo'
                             || ' (' || (select count(*) from jsonb_each_text(v_staff) b where b.value = g->>'id') || ' staff)', ' | ')
             from jsonb_array_elements(v_grades) g)
          || ' · Default: ' || (select g->>'name' from jsonb_array_elements(v_grades) g where g->>'id' = v_default),
          'KPI_REGIONAL_GRADES_SAVE', 'KPI_SETTINGS', '100');
  if to_regclass('app.kpi_summary_cache') is not null then delete from app.kpi_summary_cache where true; end if;
  return to_jsonb(r);
end $$;

revoke all on function public.kpi_save_regional_grades(jsonb) from public, anon;
grant execute on function public.kpi_save_regional_grades(jsonb) to authenticated, service_role;

-- Set the grade of one or more staff members (Super Admin only), from Staff Directory -> Merchant Visit Staff.
-- p = { staff_ids: ["1234", ...], grade: "A" | "B" | "C" | null }   (null = back to the default grade)
-- Only staff of the Merchant Visit Staff tab or with a portal account; at most 500 at a time.
create or replace function public.kpi_set_staff_grades(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  r public.kpi_settings;
  v_grade text := nullif(upper(btrim(coalesce(p->>'grade', ''))), '');
  v_ids text[];
  v_known text[];
  v_g jsonb;
  v_staff jsonb;
  v_name text;
begin
  if coalesce(app.role(), '') <> 'SUPER_ADMIN' then
    raise exception 'Only a Super Admin can set a KPI grade.' using errcode = '42501';
  end if;
  if v_grade is not null and v_grade not in ('A', 'B', 'C') then
    raise exception 'INPUT: grade must be A, B or C.' using errcode = '22023';
  end if;
  if jsonb_typeof(p->'staff_ids') <> 'array' then
    raise exception 'INPUT: staff_ids is required.' using errcode = '22023';
  end if;
  select array_agg(distinct lower(btrim(x))) into v_ids
    from jsonb_array_elements_text(p->'staff_ids') x
   where btrim(x) <> '' and length(btrim(x)) <= 40;
  if coalesce(cardinality(v_ids), 0) = 0 then
    raise exception 'INPUT: choose at least one staff member.' using errcode = '22023';
  end if;
  if cardinality(v_ids) > 500 then
    raise exception 'INPUT: at most 500 staff at a time.' using errcode = '22023';
  end if;
  select array_agg(i) into v_known from unnest(v_ids) i
   where exists (select 1 from public.mv_staff m where lower(btrim(m.staff_id)) = i)
      or exists (select 1 from public.staff_profiles sp where lower(btrim(sp.emp_id)) = i);
  if coalesce(cardinality(v_known), 0) < cardinality(v_ids) then
    raise exception 'INPUT: unknown staff ID: %.',
      (select string_agg(i, ', ') from unnest(v_ids) i where not (i = any(coalesce(v_known, '{}'::text[])))) using errcode = '22023';
  end if;

  select s.reg_grades into v_g from public.kpi_settings s where s.id = 1 for update;
  if v_g is null or jsonb_typeof(v_g->'grades') <> 'array' then
    raise exception 'INPUT: the Regional grades are not set up yet.' using errcode = '22023';
  end if;
  v_staff := case when jsonb_typeof(v_g->'staff') = 'object' then v_g->'staff' else '{}'::jsonb end;
  if v_grade is null then
    v_staff := v_staff - v_ids;
  else
    v_staff := v_staff || (select jsonb_object_agg(i, v_grade) from unnest(v_ids) i);
  end if;

  update public.kpi_settings set
    reg_grades = jsonb_set(v_g - 'branches', '{staff}', v_staff, true),
    updated_by = app.label(),
    updated_at = now()
  where id = 1
  returning * into r;

  select g->>'name' into v_name from jsonb_array_elements(v_g->'grades') g where g->>'id' = v_grade;
  insert into public.audit_logs (title, detail, action, target, branch_id)
  values ('KPI Staff Grade Set',
          coalesce(v_name || ' (' || v_grade || ')', 'Default grade') || ': ' || array_to_string(v_ids, ', '),
          'KPI_STAFF_GRADE_SET', 'KPI_SETTINGS', '100');
  if to_regclass('app.kpi_summary_cache') is not null then delete from app.kpi_summary_cache where true; end if;
  return to_jsonb(r);
end $$;

revoke all on function public.kpi_set_staff_grades(jsonb) from public, anon;
grant execute on function public.kpi_set_staff_grades(jsonb) to authenticated, service_role;
revoke all on function app.kpi_grade_of(jsonb, text) from public, anon, authenticated;
revoke all on function app.kpi_targets_staff(jsonb, text) from public, anon, authenticated;

-- Merchant Visit "My KPI": a Regional staff member's target is the target of their grade (no app update)
CREATE OR REPLACE FUNCTION public.mv_kpi_me(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET max_parallel_workers_per_gather TO '0'
AS $function$
declare
  v_sid text := left(btrim(coalesce(p->>'staff_id', '')), 40);
  v_today date := (now() at time zone 'Asia/Phnom_Penh')::date;
  v_m0 date := date_trunc('month', (now() at time zone 'Asia/Phnom_Penh'))::date;
  v_month jsonb; v_staff jsonb; v_days jsonb := '[]'::jsonb; d date; v_k text;
  v_zero jsonb := '{}'::jsonb;
  v_reg boolean;
  -- (20 Nov 2026, app 4.09.3) a pull down to refresh sends fresh: summaries at most 2 minutes old (else 10, as before)
  v_tol interval := case when lower(coalesce(p->>'fresh', '')) in ('true', '1') then interval '2 minutes' else interval '10 minutes' end;
begin
  if v_sid = '' then raise exception 'INPUT: staff_id is required.' using errcode = '22023'; end if;
  v_reg := app.kpi_staff_regional(v_sid);                              -- (2 Dec 2026)
  select c.result into v_month from app.kpi_summary_cache c
   where c.k = v_m0::text || '|' || v_today::text || '|' || v_today::text and c.built_at > now() - v_tol;
  if v_month is null then v_month := public.kpi_dashboard_summary(v_m0, v_today); end if;
  delete from app.kpi_summary_cache where k like 'MV_KPI_PAST|%' and k not like '%|' || v_today::text;   -- yesterday's
  for d in select generate_series(v_today - 6, v_today, interval '1 day')::date loop
    if d = v_today then
      v_staff := case when v_m0 = v_today then v_month->'staff' else
        coalesce((select c.result from app.kpi_summary_cache c where c.k = d::text || '|' || d::text || '|' || v_today::text and c.built_at > now() - v_tol),
                 public.kpi_dashboard_summary(d, d))->'staff' end;
    else
      v_k := 'MV_KPI_PAST|' || d::text || '|' || v_today::text;
      select c.result into v_staff from app.kpi_summary_cache c where c.k = v_k;
      if v_staff is null then
        v_staff := coalesce(public.kpi_dashboard_summary(d, d)->'staff', '[]'::jsonb);
        insert into app.kpi_summary_cache as c (k, ver, built_at, result) values (v_k, 0, now(), v_staff)
        on conflict (k) do update set built_at = excluded.built_at, result = excluded.result;
      end if;
    end if;
    v_days := v_days || jsonb_build_array(jsonb_build_object('day', d,
      'row', coalesce((select x from jsonb_array_elements(coalesce(v_staff, '[]'::jsonb)) x where x->>'staff_id' = v_sid limit 1), v_zero)));
  end loop;
  return jsonb_build_object(
    'day', v_today, 'month_start', v_m0,
    'region', case when v_reg then 'Regional' else 'Phnom Penh' end,
    'rules', (select coalesce(jsonb_agg(jsonb_build_object('code', r->>'code', 'category', r->>'category', 'sub', r->>'sub_category',
                'points', case when v_reg and nullif(r->>'points_regional', '') is not null then (r->>'points_regional')::numeric else (r->>'points')::numeric end,
                'active', (r->>'active')::boolean)), '[]'::jsonb)
                from jsonb_array_elements(coalesce(v_month->'rules', '[]'::jsonb)) r),
    'targets', app.kpi_targets_staff(v_month->'targets', v_sid) - 'reg_grades',   -- (3 Dec 2026) the grade's targets
    'me', jsonb_build_object(
      'today', v_days->6->'row',
      'month', coalesce((select x from jsonb_array_elements(coalesce(v_month->'staff', '[]'::jsonb)) x where x->>'staff_id' = v_sid limit 1), v_zero),
      'days', v_days));
end $function$;

-- as before: only the Merchant Visit app (service role) calls it
revoke all on function public.mv_kpi_me(jsonb) from public, anon, authenticated;
grant execute on function public.mv_kpi_me(jsonb) to service_role;

-- the old figures were built without the grades
delete from app.kpi_summary_cache where true;

notify pgrst, 'reload schema';
