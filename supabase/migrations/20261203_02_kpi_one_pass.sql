-- 20261203_02_kpi_one_pass.sql
-- (03 Dec 2026) Phnom Penh and Regional staff are counted in ONE pass over the same data.
--
-- Before: app.kpi_event_points / app.kpi_event_points_cat split the staff list into Phnom Penh and Regional and read the
-- field records, KHQR, credit cards and visits twice (once per region, through two near-copies of the same function).
-- Now: one function (app.kpi_event_points_cat_rm) reads each table once and picks the Phnom Penh or Regional points for
-- each row from one list of Regional staff (app.kpi_regional_set), worked out once per call. kpi_event_points returns the
-- same rows without the category. The two old copies (_m, _cat_m) are removed.
-- Also: app.kpi_event_adjust_split (Booth Event / Standby) looked up each record's region one by one; it now uses the same
-- list, worked out once.
--
-- Results are the same as before (checked on the live data: same rows, same points). Safe to run more than once.

create or replace function app.kpi_event_points_cat_rm(
  p_from timestamptz, p_to timestamptz, p_staff text[], p_m0 jsonb, p_m1 jsonb, p_regs jsonb)
returns table(staff_id text, ts timestamptz, pts numeric, cat text)
language plpgsql stable security definer set search_path = '' as $function$
#variable_conflict use_column
begin
  /* (3 Dec 2026) one pass: p_m0 = Phnom Penh points, p_m1 = Regional points, p_regs = the Regional staff ({id: true}) */
  return query
  select x.staff_id, x.ts, x.pts, x.cat from (
    select trim(fe.staff_id) as staff_id, coalesce(fe.recorded_at, fe.received_at) as ts,
      (case when fe.status in ('APPROVED', 'PENDING') then
         case
           when coalesce(fe.device_type, 'POS Terminal') <> 'Sound Box' and fe.kind = 'INSTALL' then coalesce((mm.m->>'POS_INSTALL')::numeric, 0)
           when coalesce(fe.device_type, 'POS Terminal') <> 'Sound Box' and fe.kind = 'REPLACE' then coalesce((mm.m->>'POS_REPLACE')::numeric, 0)
           when coalesce(fe.device_type, 'POS Terminal') <> 'Sound Box' and fe.kind = 'BATTERY' then coalesce((mm.m->>'POS_BATTERY')::numeric, 0)
           when fe.device_type = 'Sound Box' and fe.kind = 'INSTALL' then coalesce((mm.m->>'SB_INSTALL')::numeric, 0)
           when fe.device_type = 'Sound Box' and fe.kind = 'REPLACE' then coalesce((mm.m->>'SB_REPLACE')::numeric, 0)
           when fe.device_type = 'Sound Box' and fe.kind = 'SB_MAINT' and app.kpi_field_code(fe.kind, fe.device_type, fe.source_record_id, fe.payload, fe.remarks, mm.m) = 'SB_MAINT' then coalesce((mm.m->>'SB_MAINT')::numeric, 0)
           when fe.device_type = 'Sound Box' and fe.kind = 'SB_RETURN' then coalesce((mm.m->>'SB_RETURN')::numeric, 0)
           else 0 end
       else 0 end)
      + coalesce((mm.m->>(
        case
          when fe.kind not in ('INSTALL', 'REPLACE', 'BATTERY', 'SB_RETURN') and fe.status in ('APPROVED', 'PENDING')
           and app.kpi_field_code(fe.kind, fe.device_type, fe.source_record_id, fe.payload, fe.remarks, mm.m) <> 'SB_MAINT'
          then app.kpi_field_code(fe.kind, fe.device_type, fe.source_record_id, fe.payload, fe.remarks, mm.m)
        end))::numeric, 0) as pts,
      case when fe.device_type = 'Sound Box' then 'SB' else 'POS' end as cat
    from app.kpi_field_events fe
    cross join lateral (select case when p_regs ? trim(fe.staff_id) then p_m1 else p_m0 end as m) mm
    where coalesce(fe.recorded_at, fe.received_at) >= p_from and coalesce(fe.recorded_at, fe.received_at) < p_to
      and trim(fe.staff_id) = any(p_staff)

    union all
    select trim(q.staff_id), q.submitted_at,
      (case when q.activity = 'NEW_INSTALLATION' then coalesce((mm.m->>'KHQR_INSTALL')::numeric, 0) + coalesce((mm.m->>'KHQR_PRINT_LAMINATE')::numeric, 0)
            when q.activity = 'QR_REPLACEMENT' then coalesce((mm.m->>'KHQR_REPLACE')::numeric, 0) + coalesce((mm.m->>'KHQR_PRINT_LAMINATE')::numeric, 0)
            else 0 end)
      + coalesce(q.qr_count, 0) * coalesce((mm.m->>'KHQR_MATERIAL')::numeric, 0)
      + case when (q.activity = 'SUBMITTED' or q.status = 'FAILED_ATTEMPT') then coalesce((mm.m->>'KHQR_ONBOARD_FAIL')::numeric, 0) else 0 end, 'KHQR'
    from app.qr_entries_all q
    cross join lateral (select case when p_regs ? trim(q.staff_id) then p_m1 else p_m0 end as m) mm
    where q.submitted_at >= p_from and q.submitted_at < p_to and trim(q.staff_id) = any(p_staff)

    union all
    select trim(c.staff_id), c.submitted_at,
      (case when c.review_status in ('CONFIRMED', 'PENDING') and c.request_type <> 'Add Supplementary Only' and c.card_status = 'Onboarded Successfully'
            then coalesce((mm.m->>'CC_PRIMARY')::numeric, 0) else 0 end)
      + (case when c.review_status in ('CONFIRMED', 'PENDING') then coalesce(jsonb_array_length(c.supplementary), 0) * coalesce((mm.m->>'CC_SUPP')::numeric, 0) else 0 end)
      + (case when (c.card_status = 'Onboarding Failed' or c.review_status = 'NO_REVIEW') then coalesce((mm.m->>'CC_ONBOARD_FAIL')::numeric, 0) else 0 end), 'CC'
    from public.cc_entries c
    cross join lateral (select case when p_regs ? trim(c.staff_id) then p_m1 else p_m0 end as m) mm
    where (c.review_status in ('CONFIRMED', 'PENDING') or c.card_status = 'Onboarding Failed' or c.review_status = 'NO_REVIEW')
      and c.submitted_at >= p_from and c.submitted_at < p_to and trim(c.staff_id) = any(p_staff)

    union all
    select trim(v.staff_id), v.submitted_at, coalesce((mm.m->>k.code)::numeric, 0),
      coalesce((select case r.category when 'POS Terminal' then 'POS' when 'Sound Box' then 'SB' when 'KHQR' then 'KHQR'
                                        when 'Credit Card' then 'CC' end from public.kpi_point_rules r where r.code = k.code), 'MV')
    from public.mv_visits v
    cross join lateral (select app.kpi_mv_rule_code(v.activity, v.answers, v.remarks) as code) k
    cross join lateral (select case when p_regs ? trim(v.staff_id) then p_m1 else p_m0 end as m) mm
    where v.submitted_at >= p_from and v.submitted_at < p_to and trim(v.staff_id) = any(p_staff)
      and v.activity not in ('Booth Event', 'Standby VIP Merchant')                 -- the booth / standby points themselves
  ) x
  where x.pts <> 0;
end $function$;

-- the two callers: the staff list is no longer split; one call, the region chosen per row
create or replace function app.kpi_event_points_cat(p_from timestamptz, p_to timestamptz, p_staff text[])
returns table(staff_id text, ts timestamptz, pts numeric, cat text)
language sql stable security definer set search_path = '' as $function$
  select e.staff_id, e.ts, e.pts, e.cat
    from app.kpi_event_points_cat_rm(p_from, p_to, coalesce(p_staff, '{}'::text[]),
                                     app.kpi_points_map(false), app.kpi_points_map(true), app.kpi_regional_set()) e
   where cardinality(coalesce(p_staff, '{}'::text[])) > 0;
$function$;

create or replace function app.kpi_event_points(p_from timestamptz, p_to timestamptz, p_staff text[])
returns table(staff_id text, ts timestamptz, pts numeric)
language sql stable security definer set search_path = '' as $function$
  select e.staff_id, e.ts, e.pts from app.kpi_event_points_cat(p_from, p_to, p_staff) e;
$function$;

-- the old per-region copies are no longer used
drop function if exists app.kpi_event_points_m(timestamptz, timestamptz, text[], jsonb);
drop function if exists app.kpi_event_points_cat_m(timestamptz, timestamptz, text[], jsonb);

revoke all on function app.kpi_event_points_cat_rm(timestamptz, timestamptz, text[], jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function app.kpi_event_points(timestamptz, timestamptz, text[]) from public, anon, authenticated;
revoke all on function app.kpi_event_points_cat(timestamptz, timestamptz, text[]) from public, anon, authenticated;

-- Booth Event / Standby: the region of each record from the one list (worked out once), not looked up record by record
do $do$
declare
  v_def text := pg_get_functiondef('app.kpi_event_adjust_split(date, date)'::regprocedure);
  v_slow text := '(case when app.kpi_staff_regional(r.staff_id) then mr else m end)';
  v_fast text := '(case when (select app.kpi_regional_set()) ? r.staff_id then mr else m end)';
begin
  if position(v_fast in v_def) > 0 then
    raise notice 'kpi_event_adjust_split: already updated';
  elsif position(v_slow in v_def) > 0 then
    execute replace(v_def, v_slow, v_fast);
    raise notice 'kpi_event_adjust_split: updated';
  else
    raise exception 'kpi_event_adjust_split: the expected text was not found - nothing changed';
  end if;
end $do$;
revoke all on function app.kpi_event_adjust_split(date, date) from public, anon, authenticated;
