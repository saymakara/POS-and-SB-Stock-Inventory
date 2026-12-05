-- 20261205_06_kpi_count_all_days.sql
-- (5 Dec 2026) Tasks submitted on any day count toward KPI: today, weekends and
-- Cambodian public holidays included, in the portal and in the Merchant Visit app.
--
-- Before: the KPI settings "Working days = Mon–Fri" and "Exclude holidays" were used
-- for two things: (1) the number of work days in the target (correct), and (2) as a
-- filter that removed Saturday, Sunday and holiday TASKS from each staff member's
-- totals (wrong). Weekend and holiday work therefore earned no points, and on a
-- Saturday "My KPI" in the Merchant Visit app showed 0 for today.
--
-- This script removes only the task filters (2). The targets and the work-day count
-- (1) do not change. It edits the live text of the three functions in place, so no
-- other part of them changes, and it is safe to run more than once.
--
--   public.kpi_dashboard_summary_base     staff totals + monthly staff totals
--   app.kpi_dashboard_staff_only          staff totals (fast path) + event adjustments
--   app.kpi_dashboard_summary_compute     monthly staff totals + event adjustments
--
-- Then it clears app.kpi_summary_cache so every screen recomputes.

do $mig$
declare
  r record;
  v_def text;
  v_new text;
  v_done int;
  v_total int := 0;
  c_true constant text := 'true /* KPI: every day counts (5 Dec 2026) */';
begin
  for r in
    select * from (values
      ('public', 'kpi_dashboard_summary_base', 'p_since date, p_until date', array[
        'and (not v_exclude_weekend or extract(isodow from r.d) not in (6, 7))',
        'and (not v_exclude_holiday or not (r.d = any(v_hol_dates) or (r.d < date ''2024-01-01'' and public.get_cambodia_holiday_name(r.d) is not null)))',
        'where (not v_exclude_weekend or extract(isodow from t.d) not in (6, 7))',
        'and (not v_exclude_holiday or not (t.d = any(v_hol_dates) or (t.d < date ''2024-01-01'' and public.get_cambodia_holiday_name(t.d) is not null)))'
      ]),
      ('app', 'kpi_dashboard_staff_only', 'p_since date, p_until date', array[
        'and (not v_exclude_weekend or extract(isodow from r.d) not in (6, 7))',
        'and (not v_exclude_holiday or not (r.d = any(v_hol_dates)))',
        'where (not v_exclude_weekend or extract(isodow from a.d) not in (6, 7))',
        'and (not v_exclude_holiday or not (a.d = any(v_hol_dates)))'
      ]),
      ('app', 'kpi_dashboard_summary_compute', 'p_since date, p_until date', array[
        'and (not v_wk or extract(isodow from a.d) not in (6, 7)) and (not v_hol or not (a.d = any(v_hol_dates)))',
        'where (not v_wk or extract(isodow from d) not in (6, 7))',
        'and (not v_hol or not (d = any(v_hol_dates)))'
      ])
    ) as t(sch, fn, args, filters)
  loop
    select pg_get_functiondef(p.oid) into v_def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = r.sch and p.proname = r.fn
       and pg_get_function_identity_arguments(p.oid) = r.args;
    if v_def is null then
      raise notice '%.%(%) not found - skipped', r.sch, r.fn, r.args;
      continue;
    end if;

    v_new := v_def;
    v_done := 0;
    for i in 1 .. coalesce(array_length(r.filters, 1), 0) loop
      if position(r.filters[i] in v_new) > 0 then
        -- keep the leading "and"/"where" so the SQL around it stays valid
        v_new := replace(v_new, r.filters[i], split_part(r.filters[i], ' ', 1) || ' ' || c_true);
        v_done := v_done + 1;
      end if;
    end loop;

    if v_done = 0 then
      raise notice '%.%: already counts every day - nothing to change', r.sch, r.fn;
      continue;
    end if;
    if v_new ~ 'isodow from' then
      raise exception '%.%: a weekend filter is still present after the change - stopped, nothing saved', r.sch, r.fn;
    end if;

    execute v_new;
    v_total := v_total + v_done;
    raise notice '%.%: % task filter(s) removed', r.sch, r.fn, v_done;
  end loop;

  raise notice 'Total task filters removed: %', v_total;
end
$mig$;

-- Recompute every cached KPI summary (portal + Merchant Visit "My KPI", incl. past days).
delete from app.kpi_summary_cache;

-- Check (should return 0 rows): KPI functions that still drop weekend tasks.
select n.nspname || '.' || p.proname as still_filtering
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'app')
   and p.proname in ('kpi_dashboard_summary_base', 'kpi_dashboard_staff_only', 'kpi_dashboard_summary_compute')
   and pg_get_functiondef(p.oid) ~ 'isodow from';
