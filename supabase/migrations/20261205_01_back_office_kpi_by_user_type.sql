-- (5 Dec 2026) Back Office KPI: Phnom Penh and Regional kept apart, by the portal user type.
-- Run after 20261204_03_my_daily_kpi_all_users.sql. Safe to run again (one transaction). Run in the Supabase SQL Editor.
--
--  * Settings > Staff Accounts: every portal account has a User type, Phnom Penh or Regional (staff_profiles.kpi_region).
--    The first time, it is filled from the Merchant Visit staff list (region Regional there = Regional here); the rest
--    are Phnom Penh. After that, only an admin changes it (admin_set_user_type).
--  * Settings > KPI Points & Rules: a Back Office task belongs to the tab it is added on. Its code says which:
--    MV_HO_REG_<NAME> = Regional, any other MV_HO_<NAME> = Phnom Penh (the tasks made before today are Phnom Penh).
--  * My Daily KPI: a user sees and records only the Back Office tasks of their own user type (checked here, on the server).
-- Nothing else changes: entries already recorded stay as they are, and every KPI figure counts them as before.

begin;

-- 1 ------------------------------------------------------------------------------------------------------------------
-- The User type of each portal account (first time only: from the Merchant Visit staff list).
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'staff_profiles' and column_name = 'kpi_region') then
    alter table public.staff_profiles add column kpi_region text not null default 'Phnom Penh';
    alter table public.staff_profiles add constraint staff_profiles_kpi_region_chk check (kpi_region in ('Phnom Penh', 'Regional'));
    update public.staff_profiles p set kpi_region = 'Regional'
      from public.mv_staff m where m.staff_id = p.emp_id and m.region = 'Regional';
  end if;
end $$;

-- 2 ------------------------------------------------------------------------------------------------------------------
-- The region of a Back Office task (from its code) and of the signed-in user ('PP' | 'REG').
create or replace function app.ho_task_region(p_code text)
returns text language sql immutable set search_path = '' as $function$
  select case when coalesce(p_code, '') like 'MV\_HO\_REG\_%' then 'REG' else 'PP' end;
$function$;
revoke all on function app.ho_task_region(text) from public, anon, authenticated;

create or replace function app.ho_my_region()
returns text language sql stable security definer set search_path = '' as $function$
  select coalesce((select case when p.kpi_region = 'Regional' then 'REG' else 'PP' end
                     from public.staff_profiles p where p.user_id = auth.uid() limit 1), 'PP');
$function$;
revoke all on function app.ho_my_region() from public, anon, authenticated;

-- 3 ------------------------------------------------------------------------------------------------------------------
-- An admin sets the User type of an account: { emp_id, kpi_region: 'Phnom Penh' | 'Regional' } -> the account.
-- Admin HQ: Branch accounts only; Super Admin: every account (as for the other account settings).
create or replace function public.admin_set_user_type(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me public.staff_profiles; cur public.staff_profiles;
  v_emp text := btrim(coalesce(p->>'emp_id', ''));
  v_type text := btrim(coalesce(p->>'kpi_region', ''));
begin
  select * into me from public.staff_profiles where user_id = auth.uid() and active and not must_change_password;
  if not found or me.role not in ('SUPER_ADMIN', 'ADMIN') then
    raise exception 'Only an admin can manage accounts.' using errcode = '42501';
  end if;
  if v_type not in ('Phnom Penh', 'Regional') then raise exception 'User type: Phnom Penh or Regional.' using errcode = '22023'; end if;
  select * into cur from public.staff_profiles where lower(emp_id) = lower(v_emp);
  if cur.user_id is null then raise exception 'Unknown account %.', v_emp using errcode = '22023'; end if;
  if me.role = 'ADMIN' and cur.role <> 'BRANCH' then
    raise exception 'Only a Super Admin can change admin accounts.' using errcode = '42501';
  end if;
  if cur.kpi_region is distinct from v_type then
    update public.staff_profiles set kpi_region = v_type, updated_at = now() where user_id = cur.user_id;
    insert into public.audit_logs (title, detail, branch_id, action, target)
    values ('Account Updated', cur.emp_id || ' · ' || cur.name || ' · User type ' || coalesce(cur.kpi_region, '-') || ' → ' || v_type,
            cur.branch_id, 'USER_UPDATE', cur.emp_id);
  end if;
  return (select to_jsonb(s) from public.staff_profiles s where s.user_id = cur.user_id);
end $function$;
revoke all on function public.admin_set_user_type(jsonb) from public, anon;
grant execute on function public.admin_set_user_type(jsonb) to authenticated;

-- 4 ------------------------------------------------------------------------------------------------------------------
-- { } -> { tasks: [my user type's tasks], staff: [me], me: { staff_id, name, in_kpi, days, region } }
create or replace function public.ho_support_setup()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_me record; v_reg text := app.ho_my_region();
begin
  select * into v_me from app.ho_me();
  if v_me.emp_id is null then
    raise exception 'My daily KPI: your portal user has no Staff ID. Ask Admin HQ.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'me', jsonb_build_object('staff_id', v_me.emp_id, 'name', v_me.name, 'in_kpi', v_me.in_kpi, 'days', v_me.self_days,
                     'region', case when v_reg = 'REG' then 'Regional' else 'Phnom Penh' end),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name', r.sub_category, 'points', r.points,
                'points_regional', r.points_regional, 'active', r.active, 'description', r.description) order by r.sort_order, r.sub_category), '[]'::jsonb)
                from public.kpi_point_rules r where r.code like 'MV\_HO\_%' and app.ho_task_region(r.code) = v_reg),   -- only my user type's tasks
    'staff', jsonb_build_array(jsonb_build_object('staff_id', v_me.emp_id, 'name', v_me.name, 'branch', '')));
end $function$;
revoke all on function public.ho_support_setup() from public, anon;
grant execute on function public.ho_support_setup() to authenticated;

-- 5 ------------------------------------------------------------------------------------------------------------------
-- { staff_id, code, date: 'YYYY-MM-DD', qty, note } -> { batch, added }: as before, plus only a task of my user type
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
  if v_me.emp_id is null then
    raise exception 'My daily KPI: your portal user has no Staff ID. Ask Admin HQ.' using errcode = '42501';
  end if;
  if v_staff = '' then v_staff := v_me.emp_id; end if;
  if v_staff <> v_me.emp_id then
    raise exception 'You can record only your own KPI tasks.' using errcode = '42501';
  end if;
  v_days := v_me.self_days;
  begin v_qty := coalesce(nullif(btrim(coalesce(p->>'qty', '')), '')::int, 1); exception when others then v_qty := 0; end;
  if v_qty < 1 or v_qty > 50 then raise exception 'Quantity: a whole number from 1 to 50.' using errcode = '22023'; end if;
  begin v_day := coalesce(nullif(btrim(coalesce(p->>'date', '')), '')::date, v_today); exception when others then v_day := null; end;
  if v_day is null or v_day > v_today or v_day < v_today - v_days then
    raise exception 'Date: today or up to % days back.', v_days using errcode = '22023';
  end if;
  select * into v_rule from public.kpi_point_rules r where r.code = v_code and r.code like 'MV\_HO\_%';
  if v_rule.code is null then raise exception 'Unknown Back Office task. Please reload the page.' using errcode = '22023'; end if;
  if not v_rule.active then raise exception 'The task "%" is turned off.', v_rule.sub_category using errcode = '22023'; end if;
  -- (5 Dec 2026) Phnom Penh and Regional Back Office tasks are kept apart: only the tasks of my user type
  if app.ho_task_region(v_code) <> app.ho_my_region() then
    raise exception 'The task "%" is for % users only. Your user type is %.', v_rule.sub_category,
      case when app.ho_task_region(v_code) = 'REG' then 'Regional' else 'Phnom Penh' end,
      case when app.ho_my_region() = 'REG' then 'Regional' else 'Phnom Penh' end using errcode = '42501';
  end if;
  if app.kpi_mv_code(app.ho_activity(v_code)) <> v_code then
    raise exception 'The code of this task cannot be counted (%). Please add it again with a simple name.', v_code using errcode = '22023';
  end if;

  -- name and branch: Merchant Visit staff list, else the KPI staff list, else the portal user (Head Office)
  select coalesce(nullif(m.name, ''), nullif(k.staff_name, ''), nullif(v_me.name, ''), v_staff),
         coalesce(nullif(m.branch_text, ''), 'Head Office'), coalesce(nullif(m.branch_id, ''), '100')
    into v_name, v_branch, v_branch_id
    from (select v_staff as staff_id) s
    left join public.kpi_management_staff k on k.staff_id = s.staff_id
    left join public.mv_staff m on m.staff_id = s.staff_id
   limit 1;
  v_at := case when v_day = v_today then now() else (v_day + time '12:00') at time zone 'Asia/Phnom_Penh' end;

  insert into public.mv_visits (record_id, activity, merchant_name, remarks, answers, staff_id, staff_name, branch_text, branch_id, submitted_at)
  select v_batch || case when v_qty > 1 then '-' || g else '' end, app.ho_activity(v_code), 'HO Support · ' || v_rule.sub_category, v_note,
         jsonb_build_object('HO Task', v_rule.sub_category, 'Batch', v_batch, 'Quantity', v_qty, 'Recorded by', v_by)
           || case when v_note is not null then jsonb_build_object('Note', v_note) else '{}'::jsonb end,
         v_staff, v_name, v_branch, v_branch_id, v_at
    from generate_series(1, v_qty) g;

  insert into public.audit_logs (title, detail, branch_id, action, target, status)
  values ('Daily KPI Task Recorded', v_name || ' (' || v_staff || '): ' || v_rule.sub_category || ' × ' || v_qty || ' on ' || to_char(v_day, 'DD Mon YYYY')
          || ' by ' || v_by, '100', 'HO_TASK_ADD', v_batch, 'Success');
  return jsonb_build_object('batch', v_batch, 'added', v_qty);
end $function$;
revoke all on function public.ho_entry_add(jsonb) from public, anon;
grant execute on function public.ho_entry_add(jsonb) to authenticated;

commit;

-- Check (optional): the User type of every portal account
-- select emp_id, name, role, kpi_region from public.staff_profiles order by kpi_region, emp_id;
