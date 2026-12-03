-- (2 Dec 2026, owner) Phnom Penh AND Regional staff in the portal; Regional KPI points and targets.
--
-- 1. Merchant Visit staff list (public.mv_staff): the Staff tab of the Merchant Visit app, mirrored in the portal
--    (Staff Directory -> Merchant Visit Staff). The app sends it by itself when the Staff tab changes, once a day, and
--    within 5 minutes after "Sync from Merchant Visit" is pressed in the portal. No portal sign-in is created; PIN and
--    Telegram ID are never sent.
-- 2. Region of a staff member (app.kpi_staff_regional): the Region column of the Staff tab; a staff member not in that list
--    follows the region of their portal account's branch; otherwise Phnom Penh.
-- 3. Regional KPI: each KPI task has "Regional points" (empty = the same as Phnom Penh) and Settings has Regional targets
--    (empty = the same as Phnom Penh). Every KPI figure of a Regional staff member uses them: KPI Performance, Dashboard,
--    the daily points and the Merchant Visit app's My KPI.
--    Until Regional points / targets are set, every figure stays exactly as today.
-- Safe to run more than once.

-- 1 ------------------------------------------------------------------------------------------------------------------
create table if not exists public.mv_staff (
  staff_id    text primary key,
  name        text not null default '',
  branch_text text,
  branch_id   varchar,
  supervisor  text,
  region      text not null default 'Phnom Penh' check (region in ('Phnom Penh', 'Regional')),
  active      boolean not null default true,
  manager     boolean not null default false,
  zone_lead   boolean not null default false,
  in_sheet    boolean not null default true,              -- false: no longer in the Staff tab (kept for the KPI history)
  first_seen  timestamptz not null default now(),
  synced_at   timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists mv_staff_region_idx on public.mv_staff (region) where active;
alter table public.mv_staff enable row level security;              -- read through public.mv_staff_list() only
revoke all on table public.mv_staff from anon, authenticated;

create table if not exists app.mv_staff_sync_state (
  id            smallint primary key default 1 check (id = 1),
  requested_at  timestamptz,
  requested_by  text,
  last_sync_at  timestamptz,
  last_count    integer,
  last_regional integer,
  last_hash     text,
  last_result   jsonb
);
insert into app.mv_staff_sync_state (id) values (1) on conflict (id) do nothing;
revoke all on table app.mv_staff_sync_state from public, anon, authenticated;

-- The Merchant Visit app sends its whole Staff tab: { staff: [{ id, name, branch, supervisor, active, manager, zone_lead, region }], hash }
create or replace function public.mv_staff_sync(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set statement_timeout = '30s'
as $function$
declare
  v_list jsonb := coalesce(p->'staff', '[]'::jsonb);
  v_now timestamptz := now();
  v_added int := 0; v_changed int := 0; v_removed int := 0; v_total int; v_reg int; v_kpi boolean := false;
  v_res jsonb;
begin
  if jsonb_typeof(v_list) <> 'array' then raise exception 'INPUT: staff must be a list.' using errcode = '22023'; end if;
  if jsonb_array_length(v_list) > 5000 then raise exception 'INPUT: at most 5,000 staff.' using errcode = '22023'; end if;

  drop table if exists pg_temp._mvs;
  create temp table _mvs on commit drop as
  select distinct on (x.staff_id) x.*
    from (
      select left(btrim(coalesce(e->>'id', '')), 40) as staff_id,
             left(btrim(coalesce(e->>'name', '')), 120) as name,
             nullif(left(btrim(coalesce(e->>'branch', '')), 120), '') as branch_text,
             nullif(left(btrim(coalesce(e->>'supervisor', '')), 120), '') as supervisor,
             case when lower(btrim(coalesce(e->>'region', ''))) in ('regional', 'region', 'province', 'provincial')
                  then 'Regional' else 'Phnom Penh' end as region,
             coalesce((e->>'active')::boolean, true) as active,
             coalesce((e->>'manager')::boolean, false) as manager,
             coalesce((e->>'zone_lead')::boolean, false) as zone_lead,
             ord
        from jsonb_array_elements(v_list) with ordinality as t(e, ord)
    ) x
   where x.staff_id <> ''
   order by x.staff_id, x.ord desc;                                 -- the same ID twice: the lower row of the tab wins

  -- what changes the KPI (region or active) - the saved KPI figures are worked out again
  select exists (select 1 from _mvs n join public.mv_staff o on o.staff_id = n.staff_id
                  where o.region <> n.region or o.active <> n.active)
      or exists (select 1 from _mvs n where not exists (select 1 from public.mv_staff o where o.staff_id = n.staff_id) and n.region = 'Regional')
    into v_kpi;

  select count(*) into v_added from _mvs n where not exists (select 1 from public.mv_staff o where o.staff_id = n.staff_id);
  select count(*) into v_changed from _mvs n join public.mv_staff o on o.staff_id = n.staff_id
   where (o.name, coalesce(o.branch_text, ''), coalesce(o.supervisor, ''), o.region, o.active, o.manager, o.zone_lead, o.in_sheet)
         is distinct from (n.name, coalesce(n.branch_text, ''), coalesce(n.supervisor, ''), n.region, n.active, n.manager, n.zone_lead, true);

  insert into public.mv_staff as o (staff_id, name, branch_text, branch_id, supervisor, region, active, manager, zone_lead, in_sheet, synced_at, updated_at)
  select n.staff_id, n.name, n.branch_text,
         case when n.branch_text is not null then app.resolve_branch(n.branch_text) end,
         n.supervisor, n.region, n.active, n.manager, n.zone_lead, true, v_now, v_now
    from _mvs n
  on conflict (staff_id) do update set
    name = excluded.name, branch_text = excluded.branch_text, branch_id = excluded.branch_id, supervisor = excluded.supervisor,
    region = excluded.region, active = excluded.active, manager = excluded.manager, zone_lead = excluded.zone_lead,
    in_sheet = true, synced_at = v_now,
    updated_at = case when (o.name, coalesce(o.branch_text, ''), coalesce(o.supervisor, ''), o.region, o.active, o.manager, o.zone_lead, o.in_sheet)
                           is distinct from (excluded.name, coalesce(excluded.branch_text, ''), coalesce(excluded.supervisor, ''),
                                             excluded.region, excluded.active, excluded.manager, excluded.zone_lead, true)
                      then v_now else o.updated_at end;

  -- no longer in the Staff tab: kept (their KPI history stays), shown as removed
  update public.mv_staff o set in_sheet = false, active = false, updated_at = v_now
   where o.in_sheet and not exists (select 1 from _mvs n where n.staff_id = o.staff_id);
  get diagnostics v_removed = row_count;
  if v_removed > 0 then v_kpi := true; end if;

  select count(*), count(*) filter (where region = 'Regional') into v_total, v_reg from public.mv_staff where in_sheet;
  v_res := jsonb_build_object('staff', v_total, 'regional', v_reg, 'added', v_added, 'changed', v_changed, 'removed', v_removed, 'at', v_now);

  update app.mv_staff_sync_state set last_sync_at = v_now, last_count = v_total, last_regional = v_reg,
         last_hash = left(coalesce(p->>'hash', ''), 80), last_result = v_res
   where id = 1;

  if v_kpi and to_regclass('app.kpi_summary_cache') is not null then
    delete from app.kpi_summary_cache where true;                       -- region / active changed: the KPI follows at once
  end if;
  if v_added + v_changed + v_removed > 0 then
    insert into public.audit_logs (title, detail, branch_id, action, target, status)
    values ('Merchant Visit Staff Synced',
            v_total || ' staff (' || v_reg || ' Regional) · ' || v_added || ' new, ' || v_changed || ' changed, ' || v_removed || ' removed',
            '100', 'MV_STAFF_SYNC', 'mv_staff', 'Success');
  end if;
  return v_res;
end $function$;
revoke all on function public.mv_staff_sync(jsonb) from public, anon, authenticated;
grant execute on function public.mv_staff_sync(jsonb) to service_role;

-- The app's 5-minute timer asks whether a sync was requested in the portal (and the last hash it sent).
create or replace function public.mv_staff_poll(p jsonb default '{}'::jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select jsonb_build_object(
    'wanted', s.requested_at is not null and (s.last_sync_at is null or s.requested_at > s.last_sync_at),
    'last_hash', s.last_hash, 'last_sync_at', s.last_sync_at)
    from app.mv_staff_sync_state s where s.id = 1;
$function$;
revoke all on function public.mv_staff_poll(jsonb) from public, anon, authenticated;
grant execute on function public.mv_staff_poll(jsonb) to service_role;

-- Portal: "Sync from Merchant Visit" (Admin / Super Admin)
create or replace function public.mv_staff_request_sync()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare s app.mv_staff_sync_state;
begin
  if not app.is_admin() then raise exception 'Only an admin can sync the Merchant Visit staff.' using errcode = '42501'; end if;
  update app.mv_staff_sync_state set requested_at = now(), requested_by = app.label() where id = 1 returning * into s;
  return jsonb_build_object('requested_at', s.requested_at, 'last_sync_at', s.last_sync_at, 'last_count', s.last_count,
                            'last_regional', s.last_regional, 'last_result', s.last_result);
end $function$;
revoke all on function public.mv_staff_request_sync() from public, anon;
grant execute on function public.mv_staff_request_sync() to authenticated;

-- Portal: the list (any active portal user: KPI Performance and Dashboard use it to know each staff member's region)
create or replace function public.mv_staff_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from public.staff_profiles sp where sp.user_id = auth.uid() and sp.active) then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'staff', (select coalesce(jsonb_agg(jsonb_build_object(
                'staff_id', m.staff_id, 'name', m.name, 'branch_text', m.branch_text, 'branch_id', m.branch_id,
                'supervisor', m.supervisor, 'region', m.region, 'active', m.active, 'manager', m.manager,
                'zone_lead', m.zone_lead, 'in_sheet', m.in_sheet, 'first_seen', m.first_seen, 'updated_at', m.updated_at)
                order by m.region, m.branch_text nulls last, m.name), '[]'::jsonb)
                from public.mv_staff m),
    'state', (select jsonb_build_object('requested_at', s.requested_at, 'requested_by', s.requested_by, 'last_sync_at', s.last_sync_at,
                                        'last_count', s.last_count, 'last_regional', s.last_regional, 'last_result', s.last_result)
                from app.mv_staff_sync_state s where s.id = 1));
end $function$;
revoke all on function public.mv_staff_list() from public, anon;
grant execute on function public.mv_staff_list() to authenticated;

-- 2 ------------------------------------------------------------------------------------------------------------------
create or replace function app.kpi_staff_regional(p_staff text)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select coalesce(
    (select m.region = 'Regional' from public.mv_staff m where m.staff_id = btrim(coalesce(p_staff, ''))),
    (select coalesce(b.region, '') ~* '^(provinc|region)'
       from public.staff_profiles sp join public.branches b on b.id = sp.branch_id
      where sp.emp_id = btrim(coalesce(p_staff, '')) limit 1),
    false);
$function$;

-- 3 ------------------------------------------------------------------------------------------------------------------
alter table public.kpi_point_rules add column if not exists points_regional numeric(8, 2)
  check (points_regional is null or (points_regional >= 0 and points_regional <= 10000));
comment on column public.kpi_point_rules.points_regional is 'Points for Regional staff; empty = the same as points (Phnom Penh)';

alter table public.kpi_settings
  add column if not exists reg_branch_daily_target numeric,
  add column if not exists reg_branch_weekly_target numeric,
  add column if not exists reg_branch_monthly_target numeric,
  add column if not exists reg_branch_quarterly_target numeric,
  add column if not exists reg_staff_daily_target numeric,
  add column if not exists reg_staff_weekly_target numeric,
  add column if not exists reg_staff_monthly_target numeric,
  add column if not exists reg_staff_quarterly_target numeric;

/** The points of every active task: { code: points } for Phnom Penh, or for Regional (Regional points, else the same). */
create or replace function app.kpi_points_map(p_regional boolean)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select coalesce(jsonb_object_agg(r.code, case when p_regional then coalesce(r.points_regional, r.points) else r.points end), '{}'::jsonb)
    from public.kpi_point_rules r where r.active;
$function$;

/** The KPI targets (kpi_settings as json) for Regional staff: each Regional target when set, else the Phnom Penh one. */
create or replace function app.kpi_targets_region(t jsonb, p_regional boolean)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case when not coalesce(p_regional, false) or t is null then t
    else t || (select coalesce(jsonb_object_agg(k, coalesce(nullif(t->('reg_' || k), 'null'::jsonb), t->k)), '{}'::jsonb)
                 from unnest(array['branch_daily_target', 'branch_weekly_target', 'branch_monthly_target', 'branch_quarterly_target',
                                   'staff_daily_target', 'staff_weekly_target', 'staff_monthly_target', 'staff_quarterly_target']) k
                where t ? k) end;
$function$;

-- Settings -> KPI Rules: save a task (now with Regional points; "points_regional": null or "" = the same as Phnom Penh)
create or replace function public.kpi_save_rule(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_code text := upper(regexp_replace(trim(coalesce(p->>'code', '')), '[^A-Za-z0-9_]', '_', 'g'));
  v_cat  text := trim(coalesce(p->>'category', ''));
  v_sub  text := trim(coalesce(p->>'sub_category', ''));
  v_desc text := trim(coalesce(p->>'description', ''));
  v_pts  numeric(8, 2) := round(coalesce((p->>'points')::numeric, 0), 2);
  v_has_reg boolean := p ? 'points_regional';
  v_reg  numeric(8, 2) := round(nullif(btrim(coalesce(p->>'points_regional', '')), '')::numeric, 2);
  v_unit text := coalesce(nullif(trim(coalesce(p->>'unit', '')), ''), 'per task');
  v_act  boolean := coalesce((p->>'active')::boolean, true);
  v_sort integer := coalesce((p->>'sort_order')::integer, 100);
  v_by   text := app.label();
  r      public.kpi_point_rules;
begin
  if not app.is_admin() then
    raise exception 'Only Admin HQ can change KPI point rules.' using errcode = '42501';
  end if;
  if v_code = '' or char_length(v_code) < 2 then
    raise exception 'Task code is required (at least 2 characters).' using errcode = '22023';
  end if;
  if v_cat not in ('POS Terminal', 'Sound Box', 'KHQR', 'Credit Card', 'Merchant Visit', 'Other') then
    raise exception 'Invalid KPI category.' using errcode = '22023';
  end if;
  if v_sub = '' then
    raise exception 'Task / Sub-Category name is required.' using errcode = '22023';
  end if;
  if v_pts < 0 or v_pts > 10000 or (v_reg is not null and (v_reg < 0 or v_reg > 10000)) then
    raise exception 'KPI points must be between 0 and 10,000.' using errcode = '22023';
  end if;

  insert into public.kpi_point_rules (code, category, sub_category, description, points, points_regional, unit, active, is_system, sort_order, updated_by, updated_at)
  values (left(v_code, 40), v_cat, left(v_sub, 120), left(v_desc, 400), v_pts, v_reg, left(v_unit, 60), v_act, false, v_sort, v_by, now())
  on conflict (code) do update set
    category        = excluded.category,
    sub_category    = excluded.sub_category,
    description     = excluded.description,
    points          = excluded.points,
    points_regional = case when v_has_reg then excluded.points_regional else public.kpi_point_rules.points_regional end,
    unit            = excluded.unit,
    active          = excluded.active,
    sort_order      = coalesce((p->>'sort_order')::integer, public.kpi_point_rules.sort_order),
    updated_by      = v_by,
    updated_at      = now()
  returning * into r;

  insert into public.audit_logs (title, detail, action, target, branch_id)
  values ('KPI Rule Updated', r.code || ' (' || r.sub_category || ') → ' || r.points || ' pts'
          || case when r.points_regional is not null then ' · Regional ' || r.points_regional || ' pts' else '' end
          || ' (' || case when r.active then 'Active' else 'Inactive' end || ')', 'KPI_RULE_SAVE', r.code, '100');
  if to_regclass('app.kpi_summary_cache') is not null then delete from app.kpi_summary_cache where true; end if;

  return to_jsonb(r);
end $function$;
revoke all on function public.kpi_save_rule(jsonb) from public, anon;
grant execute on function public.kpi_save_rule(jsonb) to authenticated, service_role;

-- Settings -> KPI targets (now with Regional targets; a "reg_..." key with null or "" = the same as Phnom Penh)
create or replace function public.kpi_save_targets(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare r public.kpi_settings; v_by text := app.label();
begin
  if not app.is_admin() then
    raise exception 'Only Admin HQ can change KPI targets.' using errcode = '42501';
  end if;
  update public.kpi_settings set
    branch_daily_target     = greatest(0, coalesce((p->>'branch_daily_target')::numeric, branch_daily_target)),
    branch_weekly_target    = greatest(0, coalesce((p->>'branch_weekly_target')::numeric, branch_weekly_target)),
    branch_monthly_target   = greatest(0, coalesce((p->>'branch_monthly_target')::numeric, branch_monthly_target)),
    branch_quarterly_target = greatest(0, coalesce((p->>'branch_quarterly_target')::numeric, branch_quarterly_target)),
    staff_daily_target      = greatest(0, coalesce((p->>'staff_daily_target')::numeric, staff_daily_target)),
    staff_weekly_target     = greatest(0, coalesce((p->>'staff_weekly_target')::numeric, staff_weekly_target)),
    staff_monthly_target    = greatest(0, coalesce((p->>'staff_monthly_target')::numeric, staff_monthly_target)),
    staff_quarterly_target  = greatest(0, coalesce((p->>'staff_quarterly_target')::numeric, staff_quarterly_target)),
    reg_branch_daily_target     = case when p ? 'reg_branch_daily_target' then greatest(0, nullif(btrim(coalesce(p->>'reg_branch_daily_target', '')), '')::numeric) else reg_branch_daily_target end,
    reg_branch_weekly_target    = case when p ? 'reg_branch_weekly_target' then greatest(0, nullif(btrim(coalesce(p->>'reg_branch_weekly_target', '')), '')::numeric) else reg_branch_weekly_target end,
    reg_branch_monthly_target   = case when p ? 'reg_branch_monthly_target' then greatest(0, nullif(btrim(coalesce(p->>'reg_branch_monthly_target', '')), '')::numeric) else reg_branch_monthly_target end,
    reg_branch_quarterly_target = case when p ? 'reg_branch_quarterly_target' then greatest(0, nullif(btrim(coalesce(p->>'reg_branch_quarterly_target', '')), '')::numeric) else reg_branch_quarterly_target end,
    reg_staff_daily_target      = case when p ? 'reg_staff_daily_target' then greatest(0, nullif(btrim(coalesce(p->>'reg_staff_daily_target', '')), '')::numeric) else reg_staff_daily_target end,
    reg_staff_weekly_target     = case when p ? 'reg_staff_weekly_target' then greatest(0, nullif(btrim(coalesce(p->>'reg_staff_weekly_target', '')), '')::numeric) else reg_staff_weekly_target end,
    reg_staff_monthly_target    = case when p ? 'reg_staff_monthly_target' then greatest(0, nullif(btrim(coalesce(p->>'reg_staff_monthly_target', '')), '')::numeric) else reg_staff_monthly_target end,
    reg_staff_quarterly_target  = case when p ? 'reg_staff_quarterly_target' then greatest(0, nullif(btrim(coalesce(p->>'reg_staff_quarterly_target', '')), '')::numeric) else reg_staff_quarterly_target end,
    work_days_in_month      = greatest(1, coalesce((p->>'work_days_in_month')::numeric, work_days_in_month)),
    exclude_holidays        = coalesce((p->>'exclude_holidays')::boolean, exclude_holidays),
    holiday_days_count      = greatest(0, coalesce((p->>'holiday_days_count')::numeric, holiday_days_count)),
    working_days_mode       = coalesce(p->>'working_days_mode', working_days_mode),
    updated_by              = v_by,
    updated_at              = now()
  where id = 1
  returning * into r;

  insert into public.audit_logs (title, detail, action, target, branch_id)
  values ('KPI Targets Updated',
          'Branch: ' || r.branch_monthly_target || ' · Staff: ' || r.staff_monthly_target
          || case when r.reg_staff_monthly_target is not null or r.reg_branch_monthly_target is not null
                  then ' · Regional branch: ' || coalesce(r.reg_branch_monthly_target, r.branch_monthly_target)
                       || ' · Regional staff: ' || coalesce(r.reg_staff_monthly_target, r.staff_monthly_target) else '' end
          || ' · Work Days: ' || r.work_days_in_month || ' (Holidays ' || case when r.exclude_holidays then 'Excluded' else 'Included' end || ')',
          'KPI_TARGETS_SAVE', 'KPI_SETTINGS', '100');
  if to_regclass('app.kpi_summary_cache') is not null then delete from app.kpi_summary_cache where true; end if;
  return to_jsonb(r);
end $function$;
revoke all on function public.kpi_save_targets(jsonb) from public, anon;
grant execute on function public.kpi_save_targets(jsonb) to authenticated, service_role;

-- Server-side points (Booth Event shares, daily points) use each staff member's own region --------------------------
-- a) app.kpi_event_points / app.kpi_event_points_cat: the same work with the points given (…_m), called once for the
--    Phnom Penh staff and once for the Regional staff.
do $do$
declare d text; f text;
begin
  foreach f in array array['kpi_event_points', 'kpi_event_points_cat'] loop
    d := pg_get_functiondef(('app.' || f || '(timestamp with time zone,timestamp with time zone,text[])')::regprocedure);
    if position(f || '_m(' in d) > 0 then continue; end if;                 -- done before
    if position('CREATE OR REPLACE FUNCTION app.' || f || '(p_from timestamp with time zone, p_to timestamp with time zone, p_staff text[])' in d) = 0
       or position('declare m jsonb;' in d) = 0
       or position('select coalesce(jsonb_object_agg(r.code, r.points), ''{}''::jsonb) into m from public.kpi_point_rules r where r.active;' in d) = 0 then
      raise exception 'app.%: the function is not as expected - nothing was changed.', f;
    end if;
    d := replace(d, 'CREATE OR REPLACE FUNCTION app.' || f || '(p_from timestamp with time zone, p_to timestamp with time zone, p_staff text[])',
                    'CREATE OR REPLACE FUNCTION app.' || f || '_m(p_from timestamp with time zone, p_to timestamp with time zone, p_staff text[], p_m jsonb)');
    d := replace(d, 'declare m jsonb;', 'declare m jsonb := p_m;');
    d := replace(d, 'select coalesce(jsonb_object_agg(r.code, r.points), ''{}''::jsonb) into m from public.kpi_point_rules r where r.active;',
                    '/* (2 Dec 2026) the points are given: Phnom Penh or Regional (app.' || f || ') */');
    execute d;
  end loop;
end $do$;
revoke all on function app.kpi_event_points_m(timestamptz, timestamptz, text[], jsonb) from public, anon, authenticated;
revoke all on function app.kpi_event_points_cat_m(timestamptz, timestamptz, text[], jsonb) from public, anon, authenticated;

create or replace function app.kpi_event_points(p_from timestamptz, p_to timestamptz, p_staff text[])
returns table(staff_id text, ts timestamptz, pts numeric)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_pp text[]; v_reg text[];
begin
  select coalesce(array_agg(x) filter (where not app.kpi_staff_regional(x)), '{}'), coalesce(array_agg(x) filter (where app.kpi_staff_regional(x)), '{}')
    into v_pp, v_reg from unnest(coalesce(p_staff, '{}'::text[])) x;
  if cardinality(v_pp) > 0 then return query select * from app.kpi_event_points_m(p_from, p_to, v_pp, app.kpi_points_map(false)); end if;
  if cardinality(v_reg) > 0 then return query select * from app.kpi_event_points_m(p_from, p_to, v_reg, app.kpi_points_map(true)); end if;
end $function$;

create or replace function app.kpi_event_points_cat(p_from timestamptz, p_to timestamptz, p_staff text[])
returns table(staff_id text, ts timestamptz, pts numeric, cat text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_pp text[]; v_reg text[];
begin
  select coalesce(array_agg(x) filter (where not app.kpi_staff_regional(x)), '{}'), coalesce(array_agg(x) filter (where app.kpi_staff_regional(x)), '{}')
    into v_pp, v_reg from unnest(coalesce(p_staff, '{}'::text[])) x;
  if cardinality(v_pp) > 0 then return query select * from app.kpi_event_points_cat_m(p_from, p_to, v_pp, app.kpi_points_map(false)); end if;
  if cardinality(v_reg) > 0 then return query select * from app.kpi_event_points_cat_m(p_from, p_to, v_reg, app.kpi_points_map(true)); end if;
end $function$;
revoke all on function app.kpi_event_points(timestamptz, timestamptz, text[]) from public, anon, authenticated;
revoke all on function app.kpi_event_points_cat(timestamptz, timestamptz, text[]) from public, anon, authenticated;

-- b) Booth Event / Standby VIP: the booth points of a Regional staff member are the Regional ones
do $do$
declare d text;
begin
  d := pg_get_functiondef('app.kpi_event_adjust_split(date,date)'::regprocedure);
  if position('mr jsonb' in d) > 0 then return; end if;                    -- done before
  if position('declare s public.kpi_event_settings; m jsonb; v_staff text[];' in d) = 0
     or position('select coalesce(jsonb_object_agg(r.code, r.points), ''{}''::jsonb) into m from public.kpi_point_rules r where r.active;' in d) = 0
     or position('(m->>r.code)::numeric as dflt' in d) = 0 then
    raise exception 'app.kpi_event_adjust_split: the function is not as expected - nothing was changed.';
  end if;
  d := replace(d, 'declare s public.kpi_event_settings; m jsonb; v_staff text[];', 'declare s public.kpi_event_settings; m jsonb; mr jsonb; v_staff text[];');
  d := replace(d, 'select coalesce(jsonb_object_agg(r.code, r.points), ''{}''::jsonb) into m from public.kpi_point_rules r where r.active;',
                  'm := app.kpi_points_map(false); mr := app.kpi_points_map(true);   /* (2 Dec 2026) Phnom Penh / Regional */');
  d := replace(d, '(m->>r.code)::numeric as dflt', '((case when app.kpi_staff_regional(r.staff_id) then mr else m end)->>r.code)::numeric as dflt');
  execute d;
end $do$;

-- c) KPI Performance daily points (Staff / Branch Daily): each staff member's row with their own region's points
do $do$
declare d text; v_old text := 'cross join (select coalesce(jsonb_object_agg(r.code, r.points), ''{}''::jsonb) as m from public.kpi_point_rules r where r.active) rp';
begin
  d := pg_get_functiondef('app.kpi_dashboard_summary_compute(date,date)'::regprocedure);
  if position('kpi_points_map' in d) > 0 then return; end if;              -- done before
  if (length(d) - length(replace(d, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'app.kpi_dashboard_summary_compute: the function is not as expected - nothing was changed.';
  end if;
  d := replace(d, v_old,
    'cross join lateral (select case when app.kpi_staff_regional(ev.staff_id) then (select app.kpi_points_map(true)) else (select app.kpi_points_map(false)) end as m) rp   /* (2 Dec 2026) Phnom Penh / Regional points */');
  execute d;
end $do$;

-- d) Merchant Visit app -> My KPI: the staff member's own region (Regional points and targets for Regional staff)
create or replace function public.mv_kpi_me(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set max_parallel_workers_per_gather = '0'
as $function$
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
    'targets', app.kpi_targets_region(v_month->'targets', v_reg),
    'me', jsonb_build_object(
      'today', v_days->6->'row',
      'month', coalesce((select x from jsonb_array_elements(coalesce(v_month->'staff', '[]'::jsonb)) x where x->>'staff_id' = v_sid limit 1), v_zero),
      'days', v_days));
end $function$;
revoke all on function public.mv_kpi_me(jsonb) from public, anon, authenticated;
grant execute on function public.mv_kpi_me(jsonb) to service_role;

-- the saved KPI figures are worked out again with the new rules
do $$ begin
  if to_regclass('app.kpi_summary_cache') is not null then delete from app.kpi_summary_cache where true; end if;
end $$;
