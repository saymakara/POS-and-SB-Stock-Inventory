-- =====================================================================================================
-- 20261203_10_regional_head_unit_branch_100.sql  (3 Dec 2026)
--
-- In the Merchant Visit Staff tab, the Regional Head Unit and the Regional Support team have "Regional Head Unit" /
-- "Regional Support" as their branch, which is not a branch code, so KPI Performance showed them with no branch.
-- They sit at Head Office: branch 100. Their region stays Regional (Regional points, targets and filter).
--   1. a small rule on public.mv_staff: that branch text -> branch 100 (kept after every sync from the app);
--   2. the staff already in the list are set to branch 100;
--   3. the saved KPI figures are cleared, so KPI Performance shows the new branch at once.
-- Safe to run more than once.
-- =====================================================================================================

begin;

create or replace function app.mv_staff_head_office_branch()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.branch_id is null and new.branch_text ~* '^\s*regional\s+(head\s+unit|support)\s*$' then
    new.branch_id := '100';
  end if;
  return new;
end $$;
revoke all on function app.mv_staff_head_office_branch() from public, anon, authenticated;

drop trigger if exists mv_staff_head_office_branch on public.mv_staff;
create trigger mv_staff_head_office_branch
  before insert or update of branch_id, branch_text on public.mv_staff
  for each row execute function app.mv_staff_head_office_branch();

update public.mv_staff
   set branch_id = '100'
 where branch_id is null
   and branch_text ~* '^\s*regional\s+(head\s+unit|support)\s*$';

delete from app.kpi_summary_cache where true;

commit;

-- check: every Regional Head Unit / Regional Support staff member now shows branch 100 (region stays Regional)
select staff_id, name, branch_text, branch_id, region
  from public.mv_staff
 where branch_text ~* '^\s*regional\s+(head\s+unit|support)\s*$'
 order by branch_text, name;
