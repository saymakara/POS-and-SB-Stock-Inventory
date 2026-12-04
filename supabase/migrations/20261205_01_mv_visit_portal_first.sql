-- 05 Dec 2026 · Merchant Visit 4.14: the Merchant Visit tab saves straight to the portal (portal-first).
--
-- Why: on 4 Dec every Merchant Visit Submit waited for the Google Sheet (one at a time, behind a lock). Visits are ~60% of
-- the entries that wait there, so at the 3-5 PM peak the queue grew until the app could not sign anyone in. KHQR, saved
-- straight to the portal, kept working. From 4.14 a visit is saved here first, the same way.
--
-- What this adds (nothing existing is removed or changed in behaviour):
--   1. mv_visits: request_id (a phone that sends the same entry twice gets the same Record ID back), source ('portal' =
--      saved here first), photo_count, app_version, sheet_at (when the Apps Script copied it into the Activities tab).
--   2. app.mv_record_seq + app.mv_next_record_id: the REG-yyyymmdd-nnnn numbers, handed out here for visits AND for Booth
--      Event / Standby VIP / Delivery Merchant Credit Card (all share REG-), so a number is never given twice. The first
--      number of a day continues after every REG number already used that day (visits, events, deleted records) and after
--      the app's own counter (p_floor), so the switch-over day is safe too. 9000+ is kept for the app's fallback numbers
--      (used only while the portal cannot be reached).
--   3. Service-key RPCs (same access as mv_visit_sync): mv_visit_submit, mv_next_record_id, mv_visit_set_post,
--      mv_visits_for_sheet, mv_visits_sheeted, mv_visit_staff_stats.
--
-- Safe to run more than once. Run it BEFORE deploying Merchant Visit 4.14 (4.14 also works without it: it then keeps
-- saving visits to the Sheet as 4.13 does, and says so in Executions).

alter table public.mv_visits
  add column if not exists request_id  text,
  add column if not exists source      text,
  add column if not exists photo_count int,
  add column if not exists app_version text,
  add column if not exists sheet_at    timestamptz;

create unique index if not exists mv_visits_request_id_key on public.mv_visits (request_id) where request_id is not null;
create index if not exists mv_visits_to_sheet_idx on public.mv_visits (id) where source = 'portal' and sheet_at is null;

create table if not exists app.mv_record_seq (
  prefix  text not null,
  day     date not null,
  last_no int  not null,
  primary key (prefix, day)
);
revoke all on table app.mv_record_seq from public;

-- The next free Record ID of a day: prefix-yyyymmdd-nnnn (never one already used or deleted).
create or replace function app.mv_next_record_id(p_prefix text, p_day date, p_floor int default 0)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_pre text := p_prefix || '-' || to_char(p_day, 'YYYYMMDD') || '-';
  v_max int;
  v_no  int;
  v_rec text;
begin
  if p_prefix !~ '^[A-Z]{2,5}$' then raise exception 'INPUT: invalid prefix' using errcode = '22023'; end if;
  if not exists (select 1 from app.mv_record_seq s where s.prefix = p_prefix and s.day = p_day) then
    select coalesce(max(x.n), 0) into v_max
      from (select substring(v.record_id from '-(\d+)$')::int as n from public.mv_visits v where v.record_id like v_pre || '%'
            union all
            select substring(d.record_id from '-(\d+)$')::int from public.deleted_phone_records d where d.record_id like v_pre || '%') x
     where x.n < 9000;                                                  -- 9000+: the app's fallback numbers
    insert into app.mv_record_seq (prefix, day, last_no) values (p_prefix, p_day, v_max) on conflict do nothing;
  end if;
  loop
    update app.mv_record_seq s set last_no = greatest(s.last_no, least(coalesce(p_floor, 0), 8999)) + 1
     where s.prefix = p_prefix and s.day = p_day
    returning s.last_no into v_no;
    v_rec := v_pre || lpad(v_no::text, 4, '0');
    exit when not exists (select 1 from public.mv_visits v where v.record_id = v_rec)
          and not exists (select 1 from public.deleted_phone_records d where d.record_id = v_rec);
  end loop;
  return v_rec;
end $function$;
revoke all on function app.mv_next_record_id(text, date, int) from public;

-- A Record ID for an entry the app still saves in the Sheet (Booth Event, Standby VIP, Delivery Merchant Credit Card, or
-- a visit while the portal-first switch is off for that staff member). p: { prefix: 'REG', floor }
create or replace function public.mv_next_record_id(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  return jsonb_build_object('record_id', app.mv_next_record_id(coalesce(nullif(p->>'prefix', ''), 'REG'),
    (now() at time zone 'Asia/Phnom_Penh')::date, coalesce(nullif(p->>'floor', '')::int, 0)));
end $function$;

-- A new Merchant Visit, saved here first. Same request again (a slow phone): the same Record ID, saved once.
-- p: { request_id, staff_id, staff_name, branch, submitted_at, activity, merchant_name, mid, location, khan, latitude,
--      longitude, remarks, answers{}, photo_count, app_version, floor }
create or replace function public.mv_visit_submit(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_req text := nullif(left(btrim(coalesce(p->>'request_id', '')), 120), '');
  v_num constant text := '^-?[0-9]+(\.[0-9]+)?$';
  v_rec text;
  r     public.mv_visits;
begin
  if v_req is null or coalesce(p->>'staff_id', '') = '' then
    raise exception 'INPUT: request_id and staff_id are required.' using errcode = '22023';
  end if;
  select * into r from public.mv_visits v where v.request_id = v_req;
  if found then return jsonb_build_object('record_id', r.record_id, 'duplicate', true); end if;
  if exists (select 1 from public.deleted_phone_records d where d.request_id = v_req) then
    return jsonb_build_object('record_id', null, 'deleted', true);
  end if;

  v_rec := app.mv_next_record_id('REG', (now() at time zone 'Asia/Phnom_Penh')::date, coalesce(nullif(p->>'floor', '')::int, 0));
  insert into public.mv_visits as m (record_id, request_id, source, activity, merchant_name, mid, location, khan, latitude, longitude,
    remarks, answers, staff_id, staff_name, branch_text, branch_id, submitted_at, photo_count, app_version)
  values (v_rec, v_req, 'portal', left(p->>'activity', 200), left(p->>'merchant_name', 300), left(p->>'mid', 40),
    left(p->>'location', 120), left(p->>'khan', 120),
    case when p->>'latitude' ~ v_num then (p->>'latitude')::double precision end,
    case when p->>'longitude' ~ v_num then (p->>'longitude')::double precision end,
    left(p->>'remarks', 2000), case when jsonb_typeof(p->'answers') = 'object' then p->'answers' else '{}'::jsonb end,
    left(p->>'staff_id', 40), left(p->>'staff_name', 120), left(p->>'branch', 200), app.resolve_branch(p->>'branch'),
    coalesce(nullif(p->>'submitted_at', '')::timestamptz, now()),
    case when coalesce(p->>'photo_count', '') ~ '^\d+$' then (p->>'photo_count')::int else 0 end, left(p->>'app_version', 40))
  on conflict (request_id) where request_id is not null do nothing
  returning * into r;
  if r.id is null then                                                 -- the same request saved a moment ago (sent twice at once)
    select * into r from public.mv_visits v where v.request_id = v_req;
    if not found then raise exception 'The visit could not be saved (%).', v_rec; end if;
    return jsonb_build_object('record_id', r.record_id, 'duplicate', true);
  end if;
  return jsonb_build_object('record_id', r.record_id, 'duplicate', false, 'branch_id', r.branch_id);
end $function$;

-- The Telegram link of a visit's photos (posted in the background after Submit). p: { record_id, link }
create or replace function public.mv_visit_set_post(p jsonb)
returns jsonb
language sql
security definer
set search_path to ''
as $function$
  with u as (
    update public.mv_visits v set photo_link = left(p->>'link', 500), updated_at = now()
     where v.record_id = p->>'record_id' and coalesce(p->>'link', '') <> ''
       and v.photo_link is distinct from left(p->>'link', 500)
    returning 1)
  select jsonb_build_object('updated', (select count(*) from u));
$function$;

-- Visits saved here first and not yet copied into the Sheet's Activities tab (oldest first). A visit with photos waits
-- for its Telegram link (so the copy carries it), at most wait_s seconds (default 600). ids: copy these now (an edit).
-- p: { limit, wait_s, ids[] }
create or replace function public.mv_visits_for_sheet(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
           'record_id', v.record_id, 'submitted_at', v.submitted_at, 'staff_id', v.staff_id, 'staff_name', v.staff_name,
           'branch', v.branch_text, 'answers', v.answers, 'photo_link', v.photo_link, 'photo_count', v.photo_count) order by v.id), '[]'::jsonb))
    from (select x.* from public.mv_visits x
           where x.source = 'portal' and x.sheet_at is null
             and (coalesce(x.photo_count, 0) = 0 or x.photo_link is not null
                  or x.received_at < now() - make_interval(secs => coalesce(nullif(p->>'wait_s', '')::int, 600))
                  or x.record_id in (select jsonb_array_elements_text(case when jsonb_typeof(p->'ids') = 'array' then p->'ids' else '[]'::jsonb end)))
           order by x.id
           limit least(greatest(coalesce(nullif(p->>'limit', '')::int, 200), 1), 500)) v;
$function$;

-- Marks visits as copied into the Sheet. p: { ids[] }
create or replace function public.mv_visits_sheeted(p jsonb)
returns jsonb
language sql
security definer
set search_path to ''
as $function$
  with u as (
    update public.mv_visits v set sheet_at = now()
     where v.sheet_at is null
       and v.record_id in (select jsonb_array_elements_text(case when jsonb_typeof(p->'ids') = 'array' then p->'ids' else '[]'::jsonb end))
    returning 1)
  select jsonb_build_object('marked', (select count(*) from u));
$function$;

-- My Merchant Visit numbers (the app's "Today / This month / My recent"): REG- visits of one staff member, without the
-- activities that have their own tabs (Booth Event, Standby VIP, ...: p.exclude). p: { staff_id, exclude[] }
create or replace function public.mv_visit_staff_stats(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  with b as (
    select (date_trunc('day', now() at time zone 'Asia/Phnom_Penh')) at time zone 'Asia/Phnom_Penh' as day0,
           (date_trunc('month', now() at time zone 'Asia/Phnom_Penh')) at time zone 'Asia/Phnom_Penh' as mon0
  ), ex as (
    select jsonb_array_elements_text(case when jsonb_typeof(p->'exclude') = 'array' then p->'exclude' else '[]'::jsonb end) as a
  ), mine as (
    select v.record_id, v.submitted_at, v.merchant_name
      from public.mv_visits v
     where v.staff_id = p->>'staff_id' and v.record_id like 'REG-%'
       and coalesce(v.activity, '') not in (select a from ex)
  ), m as (
    select mine.submitted_at, mine.submitted_at >= b.day0 as today from mine, b where mine.submitted_at >= b.mon0
  )
  select jsonb_build_object(
    'today', (select count(*) from m where today),
    'month', (select count(*) from m),
    'days',  (select count(distinct (submitted_at at time zone 'Asia/Phnom_Penh')::date) from m),
    'first', (select to_char(min(submitted_at) at time zone 'Asia/Phnom_Penh', 'HH24:MI') from m where today),
    'last',  (select to_char(max(submitted_at) at time zone 'Asia/Phnom_Penh', 'HH24:MI') from m where today),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('record_id', r.record_id, 'submitted_at', r.submitted_at,
                 'merchant_name', r.merchant_name) order by r.submitted_at desc), '[]'::jsonb)
                 from (select * from mine order by submitted_at desc limit 5) r));
$function$;

-- Service key only (as mv_visit_sync, qr_submit)
do $g$
declare f text;
begin
  foreach f in array array['public.mv_next_record_id(jsonb)', 'public.mv_visit_submit(jsonb)', 'public.mv_visit_set_post(jsonb)',
                           'public.mv_visits_for_sheet(jsonb)', 'public.mv_visits_sheeted(jsonb)', 'public.mv_visit_staff_stats(jsonb)'] loop
    execute 'revoke all on function ' || f || ' from public';
    if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on function ' || f || ' from anon'; end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on function ' || f || ' from authenticated'; end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'grant execute on function ' || f || ' to service_role'; end if;
  end loop;
end $g$;
-- the same, written out (the deploy safety check reads these lines)
revoke all on function public.mv_next_record_id(jsonb) from public;
revoke all on function public.mv_visit_submit(jsonb) from public;
revoke all on function public.mv_visit_set_post(jsonb) from public;
revoke all on function public.mv_visits_for_sheet(jsonb) from public;
revoke all on function public.mv_visits_sheeted(jsonb) from public;
revoke all on function public.mv_visit_staff_stats(jsonb) from public;

notify pgrst, 'reload schema';
