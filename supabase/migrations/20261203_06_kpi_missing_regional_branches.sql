-- =====================================================================================================
-- 20261203_06_kpi_missing_regional_branches.sql  (3 Dec 2026)
--
-- "Unassigned" on KPI Performance: 16 Regional staff and their records point to six branches that were
-- missing from the portal's branch list, so no branch could be found for them:
--   201 Stung Treng Provincial · 436 Romeas Haek District · 504 Tboung Khmum Provincial
--   524 Ponhea Kraek District · 534 Ou Reang Ov District · 607 Oddar Meanchey Provincial
-- This file
--   1. adds the six branches (Provincial; a branch already there is left as it is),
--   2. sets the branch of the Merchant Visit staff and of the records that name one of them
--      (only rows with no branch yet; nothing else changes),
--   3. clears the saved KPI figures, so KPI Performance shows the branches at once.
-- "Regional Support" (9 staff) and "Regional Head Unit" (1) are teams, not branches: they get no branch code;
-- the portal shows the team name instead of "Unassigned".
-- Safe to run more than once.
-- =====================================================================================================

begin;

insert into public.branches (id, name, code, region, active)
values
  ('201', 'Stung Treng Provincial Branch',   '201', 'Provincial', true),
  ('436', 'Romeas Haek District Branch',     '436', 'Provincial', true),
  ('504', 'Tboung Khmum Provincial Branch',  '504', 'Provincial', true),
  ('524', 'Ponhea Kraek District Branch',    '524', 'Provincial', true),
  ('534', 'Ou Reang Ov District Branch',     '534', 'Provincial', true),
  ('607', 'Oddar Meanchey Provincial Branch', '607', 'Provincial', true)
on conflict do nothing;

-- the spelling used in the Merchant Visit Staff tab ("436 -Romeas Haek Brach")
insert into public.branch_aliases (alias_norm, branch_id)
select app.norm('Romeas Haek Brach'), '436'
 where exists (select 1 from public.branches where id = '436')
on conflict do nothing;

-- the rows that name one of the six branches and have no branch yet
do $$
declare
  v_tab text;
  v_n int;
begin
  foreach v_tab in array array['mv_staff', 'mv_visits', 'field_events', 'qr_installations', 'qr_attempts'] loop
    execute format(
      'update public.%I t set branch_id = r.bid
         from (select ctid as rid, app.resolve_branch(branch_text) as bid
                 from public.%I
                where branch_id is null and branch_text ~ ''(^|\D)(201|436|504|524|534|607)(\D|$)'') r
        where t.ctid = r.rid and r.bid in (''201'', ''436'', ''504'', ''524'', ''534'', ''607'')', v_tab, v_tab);
    get diagnostics v_n = row_count;
    raise notice '% : % row(s) now have their branch', v_tab, v_n;
  end loop;
end $$;

-- KPI Performance shows the branches at once
delete from app.kpi_summary_cache where true;

insert into public.audit_logs (title, detail, branch_id, action, target, status)
select 'Regional Branches Added',
       'Added the branches 201, 436, 504, 524, 534 and 607 (missing from the branch list) and set the branch of the staff and records that name them',
       '100', 'BRANCH_ADD', 'branches', 'Success'
 where not exists (select 1 from public.audit_logs where action = 'BRANCH_ADD' and title = 'Regional Branches Added');

commit;

-- check: no Merchant Visit staff member with a branch number left without a branch (expect 0)
select count(*) as staff_still_without_branch
  from public.mv_staff
 where active and branch_id is null and branch_text ~ '^\s*\d{3}';
