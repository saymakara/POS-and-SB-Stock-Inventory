-- Merchant Visit 4.15.0: the Merchant Visit tab works 100% on the portal, like KHQR Installation.
-- The app reads EVERY visit from mv_visits (every visit since 1 Nov 2026 is here: portal-saved ones, and the ones
-- the Sheet sent before) for the staff export, the management report, the Dashboard and "already logged today",
-- and a staff member's correction of a portal visit is saved here (no Google Sheet).
-- Visits = Record ID REG-…, without the activities that have their own tabs (Booth Event, Standby VIP, …: p.exclude).
-- Run after 20261205_01 (and 02). Safe to run again.

create index if not exists mv_visits_reg_at_idx on public.mv_visits (submitted_at) where record_id like 'REG-%';

-- Visits in [from, to), oldest first, one page. p: { from, to, staff_id, exclude[], offset, limit (max 5000) }
create or replace function public.mv_visit_rows(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  with ex as (
    select array(select jsonb_array_elements_text(case when jsonb_typeof(p->'exclude') = 'array' then p->'exclude' else '[]'::jsonb end)) a
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'record_id', v.record_id, 'submitted_at', v.submitted_at, 'staff_id', v.staff_id, 'staff_name', v.staff_name,
           'branch', v.branch_text, 'answers', v.answers, 'photo_link', v.photo_link, 'photo_count', v.photo_count) order by v.submitted_at, v.id), '[]'::jsonb)
    from (select x.* from public.mv_visits x, ex
           where x.record_id like 'REG-%' and coalesce(x.activity, '') <> all (ex.a)
             and x.submitted_at >= coalesce(nullif(p->>'from', '')::timestamptz, '-infinity')
             and x.submitted_at <  coalesce(nullif(p->>'to', '')::timestamptz, 'infinity')
             and (coalesce(p->>'staff_id', '') = '' or x.staff_id = btrim(p->>'staff_id'))
           order by x.submitted_at, x.id
           offset greatest(coalesce(nullif(p->>'offset', '')::int, 0), 0)
           limit least(greatest(coalesce(nullif(p->>'limit', '')::int, 5000), 1), 5000)) v;
$function$;

-- Dashboard: visits per Phnom Penh day, staff and branch since `from`. p: { from, exclude[] } -> [{ d, sid, br, n }]
create or replace function public.mv_visit_counts(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  with ex as (
    select array(select jsonb_array_elements_text(case when jsonb_typeof(p->'exclude') = 'array' then p->'exclude' else '[]'::jsonb end)) a
  )
  select coalesce(jsonb_agg(jsonb_build_object('d', g.d, 'sid', g.sid, 'br', g.br, 'n', g.n)), '[]'::jsonb)
    from (select to_char(x.submitted_at at time zone 'Asia/Phnom_Penh', 'YYYY-MM-DD') d, x.staff_id sid, coalesce(x.branch_text, '') br, count(*) n
            from public.mv_visits x, ex
           where x.record_id like 'REG-%' and coalesce(x.activity, '') <> all (ex.a)
             and x.submitted_at >= coalesce(nullif(p->>'from', '')::timestamptz, now() - interval '62 days')
           group by 1, 2, 3) g;
$function$;

-- "Already logged today": today's visits with a MID (Phnom Penh day), newest first. p: { exclude[] }
create or replace function public.mv_visit_today(p jsonb default '{}'::jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  with ex as (
    select array(select jsonb_array_elements_text(case when jsonb_typeof(p->'exclude') = 'array' then p->'exclude' else '[]'::jsonb end)) a
  )
  select coalesce(jsonb_agg(jsonb_build_object('record_id', x.record_id, 'mid', x.mid, 'submitted_at', x.submitted_at,
           'staff_id', x.staff_id, 'staff_name', x.staff_name, 'branch', x.branch_text) order by x.submitted_at desc), '[]'::jsonb)
    from public.mv_visits x, ex
   where x.record_id like 'REG-%' and coalesce(x.activity, '') <> all (ex.a)
     and x.submitted_at >= (date_trunc('day', now() at time zone 'Asia/Phnom_Penh')) at time zone 'Asia/Phnom_Penh'
     and coalesce(x.mid, '') <> '';
$function$;

-- One visit (for a staff correction). p: { record_id } -> { found, record_id, source, in_sheet, staff_id, submitted_at, answers, ... }
create or replace function public.mv_visit_get(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce((select jsonb_build_object('found', true, 'record_id', x.record_id, 'source', x.source, 'in_sheet', x.sheet_at is not null,
           'staff_id', x.staff_id, 'staff_name', x.staff_name, 'branch', x.branch_text, 'submitted_at', x.submitted_at, 'activity', x.activity,
           'answers', x.answers, 'photo_count', x.photo_count, 'photo_link', x.photo_link)
      from public.mv_visits x where x.record_id = btrim(coalesce(p->>'record_id', ''))), jsonb_build_object('found', false));
$function$;

-- A staff member's correction of their own portal visit (the app has checked the edit time and the values).
-- Only a visit saved in the portal and not in the Sheet (a Sheet visit is corrected in the Sheet, as before).
-- p: { record_id, staff_id, answers{}, activity, merchant_name, mid, location, khan, remarks, latitude, longitude } -> { updated }
create or replace function public.mv_visit_staff_update(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_num constant text := '^-?[0-9]+(\.[0-9]+)?$';
  n int;
begin
  if coalesce(p->>'record_id', '') = '' or coalesce(p->>'staff_id', '') = '' or jsonb_typeof(p->'answers') is distinct from 'object' then
    raise exception 'INPUT: record_id, staff_id and answers are required.' using errcode = '22023';
  end if;
  update public.mv_visits x set
    answers       = (select coalesce(jsonb_object_agg(a.key, a.value), '{}'::jsonb) from jsonb_each(p->'answers') a where a.value <> '""'::jsonb and a.value <> 'null'::jsonb),
    activity      = left(p->>'activity', 200),
    merchant_name = left(p->>'merchant_name', 300),
    mid           = nullif(left(p->>'mid', 40), ''),
    location      = left(p->>'location', 120),
    khan          = left(p->>'khan', 120),
    remarks       = left(p->>'remarks', 2000),
    latitude      = case when p->>'latitude' ~ v_num then (p->>'latitude')::double precision end,
    longitude     = case when p->>'longitude' ~ v_num then (p->>'longitude')::double precision end,
    edited_at     = now(),
    updated_at    = now()
   where x.record_id = btrim(p->>'record_id') and x.staff_id = btrim(p->>'staff_id')
     and x.source = 'portal' and x.sheet_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('updated', n);
end $function$;

revoke all on function public.mv_visit_rows(jsonb) from public, anon, authenticated;
revoke all on function public.mv_visit_counts(jsonb) from public, anon, authenticated;
revoke all on function public.mv_visit_today(jsonb) from public, anon, authenticated;
revoke all on function public.mv_visit_get(jsonb) from public, anon, authenticated;
revoke all on function public.mv_visit_staff_update(jsonb) from public, anon, authenticated;
grant execute on function public.mv_visit_rows(jsonb) to service_role;
grant execute on function public.mv_visit_counts(jsonb) to service_role;
grant execute on function public.mv_visit_today(jsonb) to service_role;
grant execute on function public.mv_visit_get(jsonb) to service_role;
grant execute on function public.mv_visit_staff_update(jsonb) to service_role;

notify pgrst, 'reload schema';
