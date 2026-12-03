-- =====================================================================================================
-- 20261203_10_regional_head_unit_branch_100.sql  (3 Dec 2026)
--
-- Staff that sit at Head Office are shown at branch 100 in KPI Performance:
--   * Regional Head Unit / Regional Support: their branch text is not a branch code, so they showed no branch.
--     Their region stays Regional (Regional points, targets and filter).
--   * Special Shift (901): the Special Shift team belongs to Head Office. Region stays Phnom Penh.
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
  elsif new.branch_id = '901' or new.branch_text ~* '^\s*(901\s*[-·:]?\s*)?special\s+shift\s*$' then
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
 where (branch_id is null and branch_text ~* '^\s*regional\s+(head\s+unit|support)\s*$')
    or ((branch_id = '901' or branch_text ~* '^\s*(901\s*[-·:]?\s*)?special\s+shift\s*$') and branch_id is distinct from '100');

delete from app.kpi_summary_cache where true;

commit;

-- check: Regional Head Unit / Regional Support / Special Shift staff now show branch 100
select branch_text, branch_id, region, count(*) as staff
  from public.mv_staff
 where branch_text ~* '^\s*regional\s+(head\s+unit|support)\s*$'
    or branch_text ~* '^\s*(901\s*[-·:]?\s*)?special\s+shift\s*$'
 group by 1, 2, 3
 order by 1;
