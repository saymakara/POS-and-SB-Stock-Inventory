-- =====================================================================================================
-- 20261203_07_kpi_staff_follow_mv.sql  (3 Dec 2026)
--
-- Staff Directory is split in two:
--   * Staff accounts (staff_profiles)     -> portal sign-in only (role, branch, password, active).
--   * Merchant Visit Staff (mv_staff)     -> the KPI staff list: KPI role, Team lead, Telegram handle, grade.
-- This file
--   1. adds the Telegram handle to Merchant Visit staff (mv_staff.telegram_username) and copies the handles saved
--      on the portal accounts (same Staff ID) - the Merchant Visit sync never overwrites it;
--   2. adds public.mv_staff_set_telegram (Admin / Super Admin) and returns the handle in mv_staff_list;
--   3. makes the KPI figures take each staff member's name, branch and region from Merchant Visit staff only
--      (before: the portal account first). Staff with a portal account only are no longer KPI staff;
--   4. clears the saved KPI figures.
-- Safe to run more than once.
-- =====================================================================================================

begin;

-- 1 ------------------------------------------------------------------------------------------------------------------
alter table public.mv_staff add column if not exists telegram_username text;

update public.mv_staff m
   set telegram_username = left(regexp_replace(btrim(sp.telegram_username), '^@', ''), 64)
  from public.staff_profiles sp
 where sp.emp_id = m.staff_id
   and coalesce(btrim(sp.telegram_username), '') <> ''
   and coalesce(m.telegram_username, '') = '';

-- 2 ------------------------------------------------------------------------------------------------------------------
create or replace function public.mv_staff_set_telegram(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id text := btrim(coalesce(p->>'staff_id', ''));
  v_tg text := nullif(regexp_replace(btrim(coalesce(p->>'telegram', '')), '^@+', ''), '');
  v_name text;
begin
  if coalesce(app.role(), '') not in ('SUPER_ADMIN', 'ADMIN') then
    raise exception 'Only an Admin can set a Telegram handle.' using errcode = '42501';
  end if;
  if v_id = '' then
    raise exception 'INPUT: staff_id is required.' using errcode = '22023';
  end if;
  if v_tg is not null and v_tg !~ '^[A-Za-z0-9_]{3,64}$' then
    raise exception 'INPUT: a Telegram handle has 3 to 64 letters, digits or _ (no spaces).' using errcode = '22023';
  end if;
  update public.mv_staff set telegram_username = v_tg, updated_at = now()
   where staff_id = v_id
  returning name into v_name;
  if v_name is null then
    raise exception 'Staff ID % is not in the Merchant Visit staff list.', v_id using errcode = 'P0002';
  end if;
  insert into public.audit_logs (title, detail, branch_id, action, target, status)
  values ('Telegram Handle Set', v_name || ' (' || v_id || '): ' || coalesce('@' || v_tg, 'removed'),
          '100', 'MV_STAFF_TELEGRAM', v_id, 'Success');
  return jsonb_build_object('staff_id', v_id, 'telegram', v_tg);
end $$;
revoke all on function public.mv_staff_set_telegram(jsonb) from public, anon;
grant execute on function public.mv_staff_set_telegram(jsonb) to authenticated, service_role;

create or replace function public.mv_staff_list()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  if not exists (select 1 from public.staff_profiles sp where sp.user_id = auth.uid() and sp.active) then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'staff', (select coalesce(jsonb_agg(jsonb_build_object(
                'staff_id', m.staff_id, 'name', m.name, 'branch_text', m.branch_text, 'branch_id', m.branch_id,
                'supervisor', m.supervisor, 'region', m.region, 'active', m.active, 'manager', m.manager,
                'zone_lead', m.zone_lead, 'in_sheet', m.in_sheet, 'first_seen', m.first_seen, 'updated_at', m.updated_at,
                'telegram', m.telegram_username)
                order by m.region, m.branch_text nulls last, m.name), '[]'::jsonb)
                from public.mv_staff m),
    'state', (select jsonb_build_object('requested_at', s.requested_at, 'requested_by', s.requested_by, 'last_sync_at', s.last_sync_at,
                                        'last_count', s.last_count, 'last_regional', s.last_regional, 'last_result', s.last_result,
                                        'last_poll_at', s.last_poll_at, 'last_poll', s.last_poll)
                from app.mv_staff_sync_state s where s.id = 1));
end $$;
revoke all on function public.mv_staff_list() from public, anon;
grant execute on function public.mv_staff_list() to authenticated;

-- 3 ------------------------------------------------------------------------------------------------------------------
-- Regional or not: the Merchant Visit staff list only
create or replace function app.kpi_staff_regional(p_staff text)
returns boolean
language sql
stable
set search_path to ''
as $$
  select coalesce((select m.region = 'Regional' from public.mv_staff m where m.staff_id = btrim(coalesce(p_staff, ''))), false);
$$;

create or replace function app.kpi_regional_set()
returns jsonb
language sql
stable
set search_path to ''
as $$
  select coalesce(jsonb_object_agg(m.staff_id, true), '{}'::jsonb) from public.mv_staff m where m.region = 'Regional';
$$;

-- name and branch of each staff member: Merchant Visit staff. The join gives exactly the columns used before
-- (emp_id, name, branch_id) under the same alias "sp", so nothing else in these functions changes.
do $do$
declare
  f text;
  v_old text;
  v_new text;
  v_n int;
begin
  foreach f in array array['app.kpi_dashboard_summary_compute(date,date)', 'app.kpi_dashboard_staff_only(date,date)',
                           'public.kpi_dashboard_summary_base(date,date)'] loop
    if to_regprocedure(f) is null then
      raise notice '%: not found - skipped', f;
      continue;
    end if;
    v_old := pg_get_functiondef(to_regprocedure(f));
    select count(*) into v_n from regexp_matches(v_old, 'left join public\.staff_profiles sp on sp\.emp_id = \w+\.staff_id', 'g');
    if v_n = 0 then
      raise notice '%: already reads Merchant Visit staff', f;
      continue;
    end if;
    v_new := regexp_replace(v_old, 'left join public\.staff_profiles sp on sp\.emp_id = (\w+)\.staff_id',
                            'left join (select ms.staff_id as emp_id, ms.name, ms.branch_id from public.mv_staff ms) sp on sp.emp_id = \1.staff_id', 'g');
    if position('staff_profiles' in v_new) > 0 then
      raise exception '%: unexpected use of staff_profiles left - nothing changed', f;
    end if;
    execute v_new;
    raise notice '%: % join(s) now read Merchant Visit staff', f, v_n;
  end loop;
end $do$;

-- 4 ------------------------------------------------------------------------------------------------------------------
delete from app.kpi_summary_cache where true;

commit;

-- check: the three numbers should be 0, 0, 0
select (select count(*) from regexp_matches(pg_get_functiondef('app.kpi_dashboard_summary_compute(date,date)'::regprocedure), 'staff_profiles', 'g')) as compute_uses_accounts,
       (select count(*) from regexp_matches(pg_get_functiondef('app.kpi_dashboard_staff_only(date,date)'::regprocedure), 'staff_profiles', 'g')) as staff_only_uses_accounts,
       (select count(*) from regexp_matches(pg_get_functiondef('app.kpi_staff_regional(text)'::regprocedure), 'staff_profiles', 'g')) as regional_uses_accounts;
