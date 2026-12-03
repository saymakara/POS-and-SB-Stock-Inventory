-- =====================================================================================================
-- 20261203_08_remove_first_login_accounts.sql  (3 Dec 2026)
--
-- Removes every portal account that is still at "1st login": the person never set their own password
-- (staff_profiles.must_change_password = true). On 3 Dec 2026 that is 121 of the 134 accounts; the 13 accounts
-- that are in use (3 Super Admins among them) stay.
--
-- Run 20261203_07_kpi_staff_follow_mv.sql FIRST: the KPI staff list then comes from Merchant Visit staff, and the
-- Telegram handles saved on these accounts are moved to Merchant Visit staff. This file stops if 07 is not run.
--
-- What is removed: the sign-in (auth.users, with its sessions and notification reads) and the Staff accounts row.
-- What stays: everything the person did (devices, KHQR / POS / Sound Box / Credit Card / visits, KPI history,
-- audit trail - their Staff ID stays on every record as text), their KPI role, Team lead and grade (kept by Staff ID).
-- A copy of each removed row is kept in app.staff_accounts_removed (so an account can be created again from it).
-- One "Account Deleted" line per account goes to the Audit Trail.
--
-- To KEEP some of these accounts, put their Staff IDs in v_keep below, e.g. array['3370', '3845'].
-- Safe to run more than once (a second run removes nothing more unless new "1st login" accounts exist).
-- =====================================================================================================

begin;

create table if not exists app.staff_accounts_removed (
  user_id uuid,
  emp_id text,
  name text,
  role text,
  branch_id text,
  position text,
  contact text,
  telegram_username text,
  created_at timestamptz,
  removed_at timestamptz not null default now(),
  reason text
);
revoke all on table app.staff_accounts_removed from public, anon, authenticated;

do $do$
declare
  v_keep text[] := array[]::text[];          -- Staff IDs to keep, e.g. array['3370', '3845']
  v_supers int;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'mv_staff' and column_name = 'telegram_username') then
    raise exception 'Run 20261203_07_kpi_staff_follow_mv.sql first (nothing was changed).';
  end if;

  create temp table _rm on commit drop as
    select sp.* from public.staff_profiles sp
     where sp.must_change_password and sp.active
       and not (lower(btrim(sp.emp_id)) = any (select lower(btrim(k)) from unnest(v_keep) k));

  select count(*) into v_supers from public.staff_profiles s
   where s.role = 'SUPER_ADMIN' and s.active and s.user_id not in (select user_id from _rm);
  if v_supers = 0 then
    raise exception 'No active Super Admin would remain - nothing was changed.';
  end if;

  -- Telegram handles: kept on Merchant Visit staff (07 copied them; this catches any saved since)
  update public.mv_staff m
     set telegram_username = left(regexp_replace(btrim(r.telegram_username), '^@+', ''), 64)
    from _rm r
   where r.emp_id = m.staff_id
     and coalesce(btrim(r.telegram_username), '') <> ''
     and coalesce(m.telegram_username, '') = '';

  insert into app.staff_accounts_removed (user_id, emp_id, name, role, branch_id, position, contact, telegram_username, created_at, reason)
  select user_id, emp_id, name, role, branch_id, position, contact, telegram_username, created_at, 'Never signed in (1st login) - removed 3 Dec 2026'
    from _rm;

  insert into public.audit_logs (title, detail, branch_id, action, target, actor_name, status)
  select 'Account Deleted',
         r.emp_id || ' · ' || r.name || ' · ' || r.role || ' · Branch ' || coalesce(r.branch_id, '-') || ' · Never signed in (1st login)',
         r.branch_id, 'USER_DELETE', r.emp_id, 'SQL Editor', 'Success'
    from _rm r;

  delete from auth.users u using _rm r where u.id = r.user_id;            -- staff_profiles + notification reads go with it
  delete from public.staff_profiles s using _rm r where s.user_id = r.user_id;   -- (in case the link was missing)

  raise notice 'Removed % "1st login" account(s); % active Super Admin(s) remain.', (select count(*) from _rm), v_supers;
end $do$;

notify pgrst, 'reload schema';

commit;

-- check: the accounts left (all of them have signed in and set their own password)
select emp_id, name, role, branch_id, active, must_change_password
  from public.staff_profiles
 order by role, emp_id;
