-- (4 Dec 2026) Back Office KPI: each Head Office (HO Support) staff member records their OWN daily KPI tasks with their
-- own portal sign-in (Portal > Back Office KPI). Replaces the four functions of 20261204_01 (same names and inputs).
--
-- Who can do what (checked here, on the server):
--   HO Support staff (their portal Staff ID is in KPI > HO Support): only their own tasks; today or up to 7 days back;
--     they see and can delete only their own entries (also up to 7 days back).
--   Super Admin, and Admin HQ who are not HO Support: every HO Support staff member; up to 31 days back.
-- The tasks and their points: Settings > KPI Points & Rules ("Back Office task", code MV_HO_<NAME>).
-- The results: KPI Performance (each entry is a Merchant Visit task of that staff member, counted like an app task).
--
-- Safe to run again. Run in the Supabase SQL Editor.

-- 1 ------------------------------------------------------------------------------------------------------------------
-- The signed-in user: Staff ID, name, HO Support or not, and whether they may record for every HO Support staff member.
create or replace function app.ho_me()
returns table (emp_id text, name text, is_ho boolean, can_all boolean, self_days int)
language sql
stable
security definer
set search_path = ''
as $function$
  select p.emp_id, p.name, x.is_ho,
         (p.role = 'SUPER_ADMIN' or (p.role = 'ADMIN' and not x.is_ho)) as can_all,
         7 as self_days                                                    -- HO staff: today or up to 7 days back
    from public.staff_profiles p
    cross join lateral (select exists (select 1 from public.kpi_management_staff k
                                        where k.staff_id = p.emp_id and k.level = 'HO_SUPPORT') as is_ho) x
   where p.user_id = auth.uid() and p.active and not p.must_change_password
   limit 1;
$function$;
revoke all on function app.ho_me() from public, anon, authenticated;

-- 2 ------------------------------------------------------------------------------------------------------------------
-- { } -> { tasks: [...], staff: [...], me: { staff_id, name, is_ho, can_all, days } }
-- staff: every HO Support staff member (can_all), else only the signed-in HO staff member.
create or replace function public.ho_support_setup()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_me record;
begin
  select * into v_me from app.ho_me();
  if v_me.emp_id is null or not (v_me.can_all or v_me.is_ho) then
    raise exception 'Back Office KPI: for Admin HQ and HO Support staff only.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'me', jsonb_build_object('staff_id', v_me.emp_id, 'name', v_me.name, 'is_ho', v_me.is_ho, 'can_all', v_me.can_all,
                             'days', case when v_me.can_all then 31 else v_me.self_days end),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name', r.sub_category, 'points', r.points,
                'points_regional', r.points_regional, 'active', r.active, 'description', r.description) order by r.sort_order, r.sub_category), '[]'::jsonb)
                from public.kpi_point_rules r where r.code like 'MV\_HO\_%'),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', k.staff_id,
                'name', coalesce(nullif(m.name, ''), nullif(k.staff_name, ''), k.staff_id), 'branch', m.branch_text) order by coalesce(nullif(m.name, ''), k.staff_name)), '[]'::jsonb)
                from public.kpi_management_staff k left join public.mv_staff m on m.staff_id = k.staff_id
               where k.level = 'HO_SUPPORT' and (v_me.can_all or k.staff_id = v_me.emp_id)));
end $function$;
revoke all on function public.ho_support_setup() from public, anon;
grant execute on function public.ho_support_setup() to authenticated;

-- 3 ------------------------------------------------------------------------------------------------------------------
-- { staff_id, code, date: 'YYYY-MM-DD', qty, note } -> { batch, added }
create or replace function public.ho_entry_add(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_me record;
  v_staff text := btrim(coalesce(p->>'staff_id', ''));
  v_code text := upper(btrim(coalesce(p->>'code', '')));
  v_note text := nullif(left(regexp_replace(btrim(coalesce(p->>'note', '')), '[[:cntrl:]]', ' ', 'g'), 300), '');
  v_qty int; v_day date; v_today date := (now() at time zone 'Asia/Phnom_Penh')::date; v_days int;
  v_rule public.kpi_point_rules; v_name text; v_branch text; v_branch_id varchar; v_at timestamptz;
  v_batch text := 'HO-' || to_char(now() at time zone 'Asia/Phnom_Penh', 'YYYYMMDD-HH24MISS') || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 5);
  v_by text := coalesce(app.label(), 'admin');
begin
  select * into v_me from app.ho_me();
  if v_me.emp_id is null or not (v_me.can_all or v_me.is_ho) then
    raise exception 'Back Office KPI: for Admin HQ and HO Support staff only.' using errcode = '42501';
  end if;
  if v_staff = '' and not v_me.can_all then v_staff := v_me.emp_id; end if;
  if not v_me.can_all and v_staff <> v_me.emp_id then
    raise exception 'You can record only your own KPI tasks.' using errcode = '42501';
  end if;
  v_days := case when v_me.can_all then 31 else v_me.self_days end;
  begin v_qty := coalesce(nullif(btrim(coalesce(p->>'qty', '')), '')::int, 1); exception when others then v_qty := 0; end;
  if v_qty < 1 or v_qty > 50 then raise exception 'Quantity: a whole number from 1 to 50.' using errcode = '22023'; end if;
  begin v_day := coalesce(nullif(btrim(coalesce(p->>'date', '')), '')::date, v_today); exception when others then v_day := null; end;
  if v_day is null or v_day > v_today or v_day < v_today - v_days then
    raise exception 'Date: today or up to % days back.', v_days using errcode = '22023';
  end if;
  if not exists (select 1 from public.kpi_management_staff k where k.staff_id = v_staff and k.level = 'HO_SUPPORT') then
    raise exception 'This staff member is not HO Support (Staff Directory -> KPI role).' using errcode = '22023';
  end if;
  select * into v_rule from public.kpi_point_rules r where r.code = v_code and r.code like 'MV\_HO\_%';
  if v_rule.code is null then raise exception 'Unknown Back Office task. Please reload the page.' using errcode = '22023'; end if;
  if not v_rule.active then raise exception 'The task "%" is turned off.', v_rule.sub_category using errcode = '22023'; end if;
  if app.kpi_mv_code(app.ho_activity(v_code)) <> v_code then
    raise exception 'The code of this task cannot be counted (%). Please add it again with a simple name.', v_code using errcode = '22023';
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

-- 4 ------------------------------------------------------------------------------------------------------------------
-- { days } -> { entries: [...] } (newest first). HO staff: only their own entries.
create or replace function public.ho_entry_list(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_me record; v_days int := least(greatest(coalesce(nullif(p->>'days', '')::int, 31), 1), 120);
begin
  select * into v_me from app.ho_me();
  if v_me.emp_id is null or not (v_me.can_all or v_me.is_ho) then
    raise exception 'Back Office KPI: for Admin HQ and HO Support staff only.' using errcode = '42501';
  end if;
  return jsonb_build_object('entries', (
    select coalesce(jsonb_agg(x order by x->>'at' desc), '[]'::jsonb) from (
      select jsonb_build_object('batch', v.answers->>'Batch', 'staff_id', max(v.staff_id), 'staff_name', max(v.staff_name),
               'code', app.kpi_mv_code(max(v.activity)), 'task', max(v.answers->>'HO Task'), 'qty', count(*),
               'day', to_char(min(v.submitted_at) at time zone 'Asia/Phnom_Penh', 'YYYY-MM-DD'), 'note', max(v.remarks),
               'recorded_by', max(v.answers->>'Recorded by'), 'at', min(v.received_at)) as x
        from public.mv_visits v
       where v.record_id like 'HO-%' and v.answers ? 'Batch'
         and v.submitted_at >= now() - make_interval(days => v_days)
         and (v_me.can_all or v.staff_id = v_me.emp_id)
       group by v.answers->>'Batch') b));
end $function$;
revoke all on function public.ho_entry_list(jsonb) from public, anon;
grant execute on function public.ho_entry_list(jsonb) to authenticated;

-- 5 ------------------------------------------------------------------------------------------------------------------
-- { batch } -> { deleted }. HO staff: only their own entries, of today or up to 7 days back.
create or replace function public.ho_entry_delete(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_me record; v_batch text := btrim(coalesce(p->>'batch', '')); v_n int; v_what text; v_owner text; v_day date;
  v_today date := (now() at time zone 'Asia/Phnom_Penh')::date;
begin
  select * into v_me from app.ho_me();
  if v_me.emp_id is null or not (v_me.can_all or v_me.is_ho) then
    raise exception 'Back Office KPI: for Admin HQ and HO Support staff only.' using errcode = '42501';
  end if;
  if v_batch !~ '^HO-[0-9]{8}-[0-9]{6}-[0-9a-f]{5}$' then raise exception 'Unknown entry.' using errcode = '22023'; end if;
  select max(v.staff_name) || ' (' || max(v.staff_id) || '): ' || max(v.answers->>'HO Task'), max(v.staff_id),
         min(v.submitted_at at time zone 'Asia/Phnom_Penh')::date
    into v_what, v_owner, v_day
    from public.mv_visits v where v.record_id like 'HO-%' and v.answers->>'Batch' = v_batch;
  if v_owner is null then return jsonb_build_object('deleted', 0); end if;
  if not v_me.can_all and (v_owner <> v_me.emp_id or v_day < v_today - v_me.self_days) then
    raise exception 'You can delete only your own entries of the last % days. Ask Admin HQ for older ones.', v_me.self_days using errcode = '42501';
  end if;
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
