-- 20261203_04_kpi_rebuild_speed.sql
-- (03 Dec 2026) KPI Performance: the server rebuilds the KPI summary 2-3x faster. Same numbers.
--
-- The KPI summary is kept ready on the server, but every new field record makes it stale, so it is rebuilt often
-- (about every 6 minutes while staff are submitting). Measured on the live data (3 Dec 2026):
--   * the full rebuild (app.kpi_dashboard_summary_compute) took 6.1-7.7 s; with this file 2.9-3.1 s;
--   * finding the branch of a record that has only a branch name (app.resolve_branch) took 428 ms for 424 names;
--     with this file 23 ms (it compared the name with all 99 branch names, one by one, for every record).
-- What changes (results checked identical on the live data, all 10 parts of the summary, same snapshot):
--   1. Branch names are kept in an index in the form they are compared (app.norm), so a name is found in one look-up.
--   2. Staff Daily / Branch Daily points: the Booth Event / Standby difference is joined once (it was searched again
--      for each of ~5,000 staff-days and ~2,000 branch-days), and the branch of each difference is found by one join.
-- Safe to run more than once.

-- 1 ------------------------------------------------------------------------------------------------------------------
create index if not exists branches_name_norm_idx on public.branches (app.norm(name));

create or replace function app.resolve_branch(t text)
returns character varying
language plpgsql
stable security definer
set search_path to ''
as $function$
declare v_code text; v_id varchar; v_norm text;
begin
  if coalesce(trim(t), '') = '' then return null; end if;
  v_code := substring(t from '^([0-9]{3})');
  if v_code is null then
    v_code := substring(t from '([0-9]{3})');
  end if;
  if v_code is not null then
    select b.id into v_id from public.branches b where b.id = v_code or b.code = v_code limit 1;
    if v_id is not null then return v_id; end if;
  end if;
  v_norm := app.norm(t);                                                -- (3 Dec 2026) worked out once
  select a.branch_id into v_id from public.branch_aliases a where a.alias_norm = v_norm;
  if v_id is not null then return v_id; end if;
  select b.id into v_id from public.branches b where app.norm(b.name) = v_norm limit 1;   -- uses branches_name_norm_idx
  return v_id;
end $function$;
-- the same access as before: signed-in users and the service key, never anonymous
revoke all on function app.resolve_branch(text) from public, anon;
grant execute on function app.resolve_branch(text) to authenticated, service_role;

-- 2 ------------------------------------------------------------------------------------------------------------------
do $do$
declare
  v_old text := pg_get_functiondef('app.kpi_dashboard_summary_compute(date,date)'::regprocedure);
  v_new text := v_old;
begin
  if position('/* (3 Dec 2026) one join */' in v_old) > 0 then
    raise notice 'kpi_dashboard_summary_compute: already updated';
    return;
  end if;
  -- Staff Daily points: the Booth / Standby difference joined once
  v_new := regexp_replace(v_new,
    'round\(a\.pts_raw \+ coalesce\(\(select sum\(x\.adj\) from adj x where x\.d::text = a\.day and x\.staff_id = a\.staff_id\), 0\), 2\) as total_pts',
    'round(a.pts_raw + coalesce(ajd.v, 0), 2) as total_pts');
  v_new := regexp_replace(v_new,
    '(left join public\.branches b on b\.id = coalesce\(sp\.branch_id, a\.branch_id\))(\s*\)\s*select\s*\(select coalesce\(jsonb_agg\(\(to_jsonb\(a\))',
    E'\\1\n    left join (select x.d::text as day, x.staff_id, sum(x.adj) as v from adj x group by 1, 2) ajd on ajd.day = a.day and ajd.staff_id = a.staff_id   /* (3 Dec 2026) one join */\\2');
  -- Branch Daily points: the same, per branch
  v_new := regexp_replace(v_new,
    'round\(a\.pts_raw \+ coalesce\(\(select sum\(x\.v\) from adj_br x where x\.day = a\.day and x\.branch_id = a\.branch_id\), 0\), 2\)',
    'round(a.pts_raw + coalesce(xb.v, 0), 2)');
  v_new := regexp_replace(v_new, 'from db_agg a\)', 'from db_agg a left join adj_br xb on xb.day = a.day and xb.branch_id = a.branch_id)');
  -- the branch of each Booth / Standby difference: one grouped join
  v_new := regexp_replace(v_new,
    'cross join lateral \(select max\(e\.branch_id\) as branch_id from ev_5m e where e\.d = x\.d and e\.staff_id = x\.staff_id\) b',
    'left join (select e.d, e.staff_id, max(e.branch_id) as branch_id from ev_5m e group by 1, 2) b on b.d = x.d and b.staff_id = x.staff_id');

  if position('coalesce(ajd.v, 0)' in v_new) = 0 or position('/* (3 Dec 2026) one join */' in v_new) = 0
     or position('coalesce(xb.v, 0)' in v_new) = 0 or position('left join adj_br xb' in v_new) = 0
     or position('group by 1, 2) b on b.d = x.d' in v_new) = 0 then
    raise exception 'kpi_dashboard_summary_compute: the expected text was not found - nothing changed';
  end if;
  execute v_new;
  raise notice 'kpi_dashboard_summary_compute: updated';
end $do$;
revoke all on function app.kpi_dashboard_summary_compute(date, date) from public, anon, authenticated;

analyze public.branches;
