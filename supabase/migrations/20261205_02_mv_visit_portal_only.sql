-- Merchant Visit 4.14.1: visits saved in the portal only (like KHQR Installation) - no copy into the Google Sheet.
-- The app reads them from here for the exports, the management report, the Dashboard and "already logged today".
-- "Portal-only" = source 'portal' and not in the Sheet (sheet_at is null). Every other visit is still in the Sheet's
-- Activities tab, so Sheet + these = every visit, never one twice.
-- Run after 20261205_01_mv_visit_portal_first.sql. Safe to run again.

create index if not exists mv_visits_portal_only_at_idx
  on public.mv_visits (submitted_at) where source = 'portal' and sheet_at is null;

-- (4.14.1) The copy into the Sheet: with ids (a staff edit), ONLY those visits - before, any visit with its photo link
-- came too (the oldest 200), so with visits no longer copied the one being edited could be missed. p: { limit, wait_s, ids[] }
create or replace function public.mv_visits_for_sheet(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  with w as (
    select array(select jsonb_array_elements_text(case when jsonb_typeof(p->'ids') = 'array' then p->'ids' else '[]'::jsonb end)) ids
  )
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
           'record_id', v.record_id, 'submitted_at', v.submitted_at, 'staff_id', v.staff_id, 'staff_name', v.staff_name,
           'branch', v.branch_text, 'answers', v.answers, 'photo_link', v.photo_link, 'photo_count', v.photo_count) order by v.id), '[]'::jsonb))
    from (select x.* from public.mv_visits x, w
           where x.source = 'portal' and x.sheet_at is null
             and case when cardinality(w.ids) > 0 then x.record_id = any(w.ids)
                      else (coalesce(x.photo_count, 0) = 0 or x.photo_link is not null
                            or x.received_at < now() - make_interval(secs => coalesce(nullif(p->>'wait_s', '')::int, 600))) end
           order by x.id
           limit least(greatest(coalesce(nullif(p->>'limit', '')::int, 200), 1), 500)) v;
$function$;

-- Portal-only visits in [from, to), oldest first, one page. p: { from, to, staff_id, offset, limit (max 5000) }
create or replace function public.mv_visits_portal_rows(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'record_id', v.record_id, 'submitted_at', v.submitted_at, 'staff_id', v.staff_id, 'staff_name', v.staff_name,
           'branch', v.branch_text, 'answers', v.answers, 'photo_link', v.photo_link, 'photo_count', v.photo_count) order by v.submitted_at, v.id), '[]'::jsonb)
    from (select x.* from public.mv_visits x
           where x.source = 'portal' and x.sheet_at is null
             and x.submitted_at >= coalesce(nullif(p->>'from', '')::timestamptz, '-infinity')
             and x.submitted_at <  coalesce(nullif(p->>'to', '')::timestamptz, 'infinity')
             and (coalesce(p->>'staff_id', '') = '' or upper(trim(x.staff_id)) = upper(trim(p->>'staff_id')))
           order by x.submitted_at, x.id
           offset greatest(coalesce(nullif(p->>'offset', '')::int, 0), 0)
           limit least(greatest(coalesce(nullif(p->>'limit', '')::int, 5000), 1), 5000)) v;
$function$;

-- Dashboard: portal-only visits per Phnom Penh day, staff and branch since `from`. p: { from } -> [{ d, sid, br, n }]
create or replace function public.mv_visit_dash_counts(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('d', g.d, 'sid', g.sid, 'br', g.br, 'n', g.n)), '[]'::jsonb)
    from (select to_char(x.submitted_at at time zone 'Asia/Phnom_Penh', 'YYYY-MM-DD') d, x.staff_id sid, coalesce(x.branch_text, '') br, count(*) n
            from public.mv_visits x
           where x.source = 'portal' and x.sheet_at is null
             and x.submitted_at >= coalesce(nullif(p->>'from', '')::timestamptz, now() - interval '62 days')
           group by 1, 2, 3) g;
$function$;

-- "Already logged today": today's portal-only visits (Phnom Penh day), newest first.
-- -> [{ record_id, mid, submitted_at, staff_id, staff_name, branch }]
create or replace function public.mv_visit_mid_today(p jsonb default '{}'::jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('record_id', x.record_id, 'mid', x.mid, 'submitted_at', x.submitted_at,
           'staff_id', x.staff_id, 'staff_name', x.staff_name, 'branch', x.branch_text) order by x.submitted_at desc), '[]'::jsonb)
    from public.mv_visits x
   where x.source = 'portal' and x.sheet_at is null
     and x.submitted_at >= (date_trunc('day', now() at time zone 'Asia/Phnom_Penh')) at time zone 'Asia/Phnom_Penh'
     and coalesce(x.mid, '') <> '';
$function$;

revoke all on function public.mv_visits_for_sheet(jsonb) from public, anon, authenticated;
revoke all on function public.mv_visits_portal_rows(jsonb) from public, anon, authenticated;
revoke all on function public.mv_visit_dash_counts(jsonb) from public, anon, authenticated;
revoke all on function public.mv_visit_mid_today(jsonb) from public, anon, authenticated;
grant execute on function public.mv_visits_for_sheet(jsonb) to service_role;
grant execute on function public.mv_visits_portal_rows(jsonb) to service_role;
grant execute on function public.mv_visit_dash_counts(jsonb) to service_role;
grant execute on function public.mv_visit_mid_today(jsonb) to service_role;

notify pgrst, 'reload schema';
