-- 20261204_01_mv_4_13_ho_support_staff_zone_leads.sql
-- (04 Dec 2026, owner) Merchant Visit 4.13 and the portal:
--
-- 1. Zone-lead: the Merchant Visit app shows each Team Lead's branches (KPI -> Team leads) already ticked.
--    They come with the app's 5-minute check-in (mv_staff_poll) - NO extra Google call - and only when they changed.
-- 2. Google daily limit (20,000 outside calls): the same check-in now says how many portal edits wait, so the app calls
--    mv_edits_pending only when there is something to write (was: every 5 minutes, 288 calls a day for nothing).
-- 3. Merchant Visit Staff: a staff member no longer in the app's Staff tab is named in the notification
--    ("Merchant Visit Staff Removed"), and an admin can delete a staff member from the portal list (mv_staff_delete).
--    Their KPI history is kept (the tasks stay in the KPI under their Staff ID).
-- 4. HO Support: they have no task in the Merchant Visit app, so their work is recorded in the portal
--    (KPI Performance -> HO Support tasks). Each HO task is a KPI rule "MV_HO_..." (category Other) with its own points,
--    added and changed by an admin. An entry goes into public.mv_visits like a Merchant Visit task, so every KPI figure
--    (points, task count, dashboard, My KPI) counts it the same way, with no other change.
-- 5. KPI rule for the new Merchant Visit task "Delivery Merchant Credit Card" (1 point - change it in KPI Rules).
--
-- Safe to run more than once. Nothing is deleted.

-- 1 + 2 ---------------------------------------------------------------------------------------------------------------
create or replace function app.mv_zone_leads()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('staff_id', t.staff_id,
           'branches', (select coalesce(jsonb_agg(b.name order by b.name), '[]'::jsonb) from public.branches b where b.id = any(t.branch_ids)))
           order by t.staff_id), '[]'::jsonb)
    from public.kpi_team_leads t
   where t.active and cardinality(t.branch_ids) > 0;
$function$;
revoke all on function app.mv_zone_leads() from public, anon, authenticated;

create or replace function public.mv_staff_poll(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare s app.mv_staff_sync_state; v_zl jsonb; v_hash text; v_out jsonb;
begin
  update app.mv_staff_sync_state
     set last_poll_at = now(),
         last_poll = jsonb_build_object(
           'version', left(coalesce(p->>'version', ''), 40),
           'staff', case when coalesce(p->>'staff', '') ~ '^\d{1,6}$' then (p->>'staff')::int end,
           'error', left(coalesce(p->>'error', ''), 300))
   where id = 1
   returning * into s;
  v_zl := app.mv_zone_leads();
  v_hash := md5(v_zl::text);
  v_out := jsonb_build_object(
    'wanted', s.requested_at is not null and (s.last_sync_at is null or s.requested_at > s.last_sync_at),
    'last_hash', s.last_hash, 'last_sync_at', s.last_sync_at,
    'edits', (select count(*) from public.phone_record_edits e where e.sheet_status = 'PENDING')::int,
    'zl_hash', v_hash);
  if coalesce(p->>'zl_hash', '') <> v_hash then
    v_out := v_out || jsonb_build_object('zone_leads', v_zl);       -- only when they changed (the app keeps them)
  end if;
  return v_out;
end $function$;
revoke all on function public.mv_staff_poll(jsonb) from public, anon, authenticated;
grant execute on function public.mv_staff_poll(jsonb) to service_role;

-- 3 ------------------------------------------------------------------------------------------------------------------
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
  v_res jsonb; v_gone text;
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

  -- no longer in the Staff tab: kept (their KPI history stays), shown as removed - (4 Dec 2026) and named in the notification
  with gone as (
    update public.mv_staff o set in_sheet = false, active = false, updated_at = v_now
     where o.in_sheet and not exists (select 1 from _mvs n where n.staff_id = o.staff_id)
    returning o.staff_id, o.name, o.branch_text
  )
  select count(*), string_agg(coalesce(nullif(g.name, ''), g.staff_id) || ' (' || g.staff_id || coalesce(', ' || g.branch_text, '') || ')', '; ' order by g.name)
    into v_removed, v_gone from gone g;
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
  if v_removed > 0 then
    insert into public.audit_logs (title, detail, branch_id, action, target, status)
    values ('Merchant Visit Staff Removed',
            v_removed || ' staff no longer in the Merchant Visit app (Staff tab): ' || left(v_gone, 900)
            || ' · Kept in Staff Directory -> Merchant Visit Staff as Removed (KPI history kept); an admin can delete them there.',
            '100', 'MV_STAFF_REMOVED', 'mv_staff', 'Success');
  end if;
  return v_res;
end $function$;
revoke all on function public.mv_staff_sync(jsonb) from public, anon, authenticated;
grant execute on function public.mv_staff_sync(jsonb) to service_role;

-- { staff_ids: ['…'] } -> { deleted, ids, still_in_app }
-- A staff member still in the app's Staff tab comes back with the next sync: delete them in the app first.
create or replace function public.mv_staff_delete(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ids text[] := array(select distinct left(btrim(x), 40) from jsonb_array_elements_text(coalesce(p->'staff_ids', '[]'::jsonb)) x where btrim(x) <> '');
  v_done text[]; v_live int; v_names text;
begin
  if not app.is_admin() then raise exception 'Only Admin HQ can delete Merchant Visit staff.' using errcode = '42501'; end if;
  if cardinality(v_ids) = 0 then raise exception 'Choose at least one staff member.' using errcode = '22023'; end if;
  if cardinality(v_ids) > 500 then raise exception 'At most 500 staff at a time.' using errcode = '22023'; end if;

  select count(*) filter (where m.in_sheet) into v_live from public.mv_staff m where m.staff_id = any(v_ids);
  with gone as (delete from public.mv_staff m where m.staff_id = any(v_ids) returning m.staff_id, m.name)
  select coalesce(array_agg(g.staff_id order by g.staff_id), '{}'),
         string_agg(coalesce(nullif(g.name, ''), g.staff_id) || ' (' || g.staff_id || ')', '; ' order by g.name)
    into v_done, v_names from gone g;

  if cardinality(v_done) > 0 then
    if to_regclass('app.kpi_summary_cache') is not null then delete from app.kpi_summary_cache where true; end if;
    insert into public.audit_logs (title, detail, branch_id, action, target, status)
    values ('Merchant Visit Staff Deleted',
            cardinality(v_done) || ' staff deleted from Merchant Visit Staff by ' || coalesce(app.label(), 'admin') || ': ' || left(v_names, 800)
            || case when v_live > 0 then ' · ' || v_live || ' still in the app''s Staff tab (they come back with the next sync)' else '' end,
            '100', 'MV_STAFF_DELETE', left(array_to_string(v_done, ','), 200), 'Success');
  end if;
  return jsonb_build_object('deleted', cardinality(v_done), 'ids', to_jsonb(v_done), 'still_in_app', v_live);
end $function$;
revoke all on function public.mv_staff_delete(jsonb) from public, anon;
grant execute on function public.mv_staff_delete(jsonb) to authenticated;

-- 4 ------------------------------------------------------------------------------------------------------------------
-- The HO task of a rule "MV_HO_<NAME>": the activity "HO <NAME>" gives back the same KPI code (app.kpi_mv_code).
create or replace function app.ho_activity(p_code text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select 'HO ' || replace(substr(p_code, 7), '_', ' ');
$function$;

-- { } -> { tasks: [{ code, name, points, points_regional, active }], staff: [{ staff_id, name, branch }] }
create or replace function public.ho_support_setup()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not app.is_admin() then raise exception 'Only Admin HQ can record HO Support tasks.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name', r.sub_category, 'points', r.points,
                'points_regional', r.points_regional, 'active', r.active, 'description', r.description) order by r.sort_order, r.sub_category), '[]'::jsonb)
                from public.kpi_point_rules r where r.code like 'MV\_HO\_%'),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', k.staff_id,
                'name', coalesce(nullif(m.name, ''), nullif(k.staff_name, ''), k.staff_id), 'branch', m.branch_text) order by coalesce(nullif(m.name, ''), k.staff_name)), '[]'::jsonb)
                from public.kpi_management_staff k left join public.mv_staff m on m.staff_id = k.staff_id
               where k.level = 'HO_SUPPORT'));
end $function$;
revoke all on function public.ho_support_setup() from public, anon;
grant execute on function public.ho_support_setup() to authenticated;

-- { staff_id, code, date: 'YYYY-MM-DD', qty, note } -> { batch, added }
create or replace function public.ho_entry_add(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_staff text := btrim(coalesce(p->>'staff_id', ''));
  v_code text := upper(btrim(coalesce(p->>'code', '')));
  v_note text := nullif(left(regexp_replace(btrim(coalesce(p->>'note', '')), '[[:cntrl:]]', ' ', 'g'), 300), '');
  v_qty int; v_day date; v_today date := (now() at time zone 'Asia/Phnom_Penh')::date;
  v_rule public.kpi_point_rules; v_name text; v_branch text; v_branch_id varchar; v_at timestamptz;
  v_batch text := 'HO-' || to_char(now() at time zone 'Asia/Phnom_Penh', 'YYYYMMDD-HH24MISS') || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 5);
  v_by text := coalesce(app.label(), 'admin');
begin
  if not app.is_admin() then raise exception 'Only Admin HQ can record HO Support tasks.' using errcode = '42501'; end if;
  begin v_qty := coalesce(nullif(btrim(coalesce(p->>'qty', '')), '')::int, 1); exception when others then v_qty := 0; end;
  if v_qty < 1 or v_qty > 50 then raise exception 'Quantity: a whole number from 1 to 50.' using errcode = '22023'; end if;
  begin v_day := coalesce(nullif(btrim(coalesce(p->>'date', '')), '')::date, v_today); exception when others then v_day := null; end;
  if v_day is null or v_day > v_today or v_day < v_today - 31 then
    raise exception 'Date: today or up to 31 days back.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.kpi_management_staff k where k.staff_id = v_staff and k.level = 'HO_SUPPORT') then
    raise exception 'This staff member is not HO Support (Staff Directory -> KPI role).' using errcode = '22023';
  end if;
  select * into v_rule from public.kpi_point_rules r where r.code = v_code and r.code like 'MV\_HO\_%';
  if v_rule.code is null then raise exception 'Unknown HO task. Please reload the page.' using errcode = '22023'; end if;
  if not v_rule.active then raise exception 'The HO task "%" is turned off.', v_rule.sub_category using errcode = '22023'; end if;
  if app.kpi_mv_code(app.ho_activity(v_code)) <> v_code then
    raise exception 'The code of this HO task cannot be counted (%). Please add it again with a simple name.', v_code using errcode = '22023';
  end if;

  select coalesce(nullif(m.name, ''), nullif(k.staff_name, ''), v_staff), coalesce(m.branch_text, 'Head Office'), coalesce(m.branch_id, '100')
    into v_name, v_branch, v_branch_id
    from public.kpi_management_staff k left join public.mv_staff m on m.staff_id = k.staff_id
   where k.staff_id = v_staff limit 1;
  v_at := case when v_day = v_today then now() else (v_day + time '12:00') at time zone 'Asia/Phnom_Penh' end;

  insert into public.mv_visits (record_id, activity, merchant_name, remarks, answers, staff_id, staff_name, branch_text, branch_id, submitted_at)
  select v_batch || case when v_qty > 1 then '-' || g else '' end, app.ho_activity(v_code), 'HO Support · ' || v_rule.sub_category, v_note,
         jsonb_build_object('HO Task', v_rule.sub_category, 'Batch', v_batch, 'Quantity', v_qty, 'Recorded by', v_by)
           || case when v_note is not null then jsonb_build_object('Note', v_note) else '{}'::jsonb end,
         v_staff, v_name, v_branch, v_branch_id, v_at
    from generate_series(1, v_qty) g;

  insert into public.audit_logs (title, detail, branch_id, action, target, status)
  values ('HO Support Task Recorded', v_name || ' (' || v_staff || '): ' || v_rule.sub_category || ' × ' || v_qty || ' on ' || to_char(v_day, 'DD Mon YYYY')
          || ' by ' || v_by, '100', 'HO_TASK_ADD', v_batch, 'Success');
  return jsonb_build_object('batch', v_batch, 'added', v_qty);
end $function$;
revoke all on function public.ho_entry_add(jsonb) from public, anon;
grant execute on function public.ho_entry_add(jsonb) to authenticated;

-- { days } -> { entries: [{ batch, staff_id, staff_name, code, task, qty, day, note, recorded_by, at }] } (newest first)
create or replace function public.ho_entry_list(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_days int := least(greatest(coalesce(nullif(p->>'days', '')::int, 31), 1), 120);
begin
  if not app.is_admin() then raise exception 'Only Admin HQ can see HO Support tasks.' using errcode = '42501'; end if;
  return jsonb_build_object('entries', (
    select coalesce(jsonb_agg(x order by x->>'at' desc), '[]'::jsonb) from (
      select jsonb_build_object('batch', v.answers->>'Batch', 'staff_id', max(v.staff_id), 'staff_name', max(v.staff_name),
               'code', app.kpi_mv_code(max(v.activity)), 'task', max(v.answers->>'HO Task'), 'qty', count(*),
               'day', to_char(min(v.submitted_at) at time zone 'Asia/Phnom_Penh', 'YYYY-MM-DD'), 'note', max(v.remarks),
               'recorded_by', max(v.answers->>'Recorded by'), 'at', min(v.received_at)) as x
        from public.mv_visits v
       where v.record_id like 'HO-%' and v.answers ? 'Batch'
         and v.submitted_at >= now() - make_interval(days => v_days)
       group by v.answers->>'Batch') b));
end $function$;
revoke all on function public.ho_entry_list(jsonb) from public, anon;
grant execute on function public.ho_entry_list(jsonb) to authenticated;

-- { batch } -> { deleted }
create or replace function public.ho_entry_delete(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare v_batch text := btrim(coalesce(p->>'batch', '')); v_n int; v_what text;
begin
  if not app.is_admin() then raise exception 'Only Admin HQ can delete HO Support tasks.' using errcode = '42501'; end if;
  if v_batch !~ '^HO-[0-9]{8}-[0-9]{6}-[0-9a-f]{5}$' then raise exception 'Unknown entry.' using errcode = '22023'; end if;
  select max(v.staff_name) || ' (' || max(v.staff_id) || '): ' || max(v.answers->>'HO Task') into v_what
    from public.mv_visits v where v.record_id like 'HO-%' and v.answers->>'Batch' = v_batch;
  delete from public.mv_visits v where v.record_id like 'HO-%' and v.answers->>'Batch' = v_batch;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into public.audit_logs (title, detail, branch_id, action, target, status)
    values ('HO Support Task Deleted', coalesce(v_what, v_batch) || ' × ' || v_n || ' by ' || coalesce(app.label(), 'admin'), '100', 'HO_TASK_DELETE', v_batch, 'Success');
  end if;
  return jsonb_build_object('deleted', v_n);
end $function$;
revoke all on function public.ho_entry_delete(jsonb) from public, anon;
grant execute on function public.ho_entry_delete(jsonb) to authenticated;

create index if not exists mv_visits_ho_batch_idx on public.mv_visits ((answers->>'Batch')) where record_id like 'HO-%';

-- 5 ------------------------------------------------------------------------------------------------------------------
insert into public.kpi_point_rules (code, category, sub_category, description, points, points_regional, unit, active, is_system, sort_order, updated_by, updated_at)
values ('MV_DELIVERY_MERCHANT_CREDIT_CARD', 'Credit Card', 'Delivery Merchant Credit Card',
        'Merchant Visit app (Credit Card tab): a credit card delivered to a merchant', 1, 1, 'per delivery', true, true, 139, 'MV 4.13', now())
on conflict (code) do nothing;                                        -- (points already set by an admin are kept)
do $$ begin
  if to_regclass('app.kpi_summary_cache') is not null then execute 'delete from app.kpi_summary_cache where true'; end if;   -- the KPI counts the new rule at once
end $$;

notify pgrst, 'reload schema';
