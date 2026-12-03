-- 20261203_03_mv_staff_heartbeat.sql
-- (03 Dec 2026) Staff Directory -> Merchant Visit Staff: show when the Merchant Visit app last checked in.
--
-- Seen 3 Dec 2026: "Sync from Merchant Visit" was pressed, but the Merchant Visit app never called the portal for the
-- staff list, and nothing in the portal could show it. From Merchant Visit 4.12.1, the app checks in on every run of
-- its 5-minute timer (mv_staff_poll) with its version, the number of staff in its Staff tab and the last problem, if any.
-- The portal keeps that check-in and shows it under Merchant Visit Staff.
-- Works with 4.12.0 too (it sends no details: only the time is kept). Safe to run more than once.

alter table app.mv_staff_sync_state add column if not exists last_poll_at timestamptz;
alter table app.mv_staff_sync_state add column if not exists last_poll jsonb;

-- the app's check-in: keeps the time and the details, answers whether the Sync button was pressed
create or replace function public.mv_staff_poll(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare s app.mv_staff_sync_state;
begin
  update app.mv_staff_sync_state
     set last_poll_at = now(),
         last_poll = jsonb_build_object(
           'version', left(coalesce(p->>'version', ''), 40),
           'staff', case when coalesce(p->>'staff', '') ~ '^\d{1,6}$' then (p->>'staff')::int end,
           'error', left(coalesce(p->>'error', ''), 300))
   where id = 1
   returning * into s;
  return jsonb_build_object(
    'wanted', s.requested_at is not null and (s.last_sync_at is null or s.requested_at > s.last_sync_at),
    'last_hash', s.last_hash, 'last_sync_at', s.last_sync_at);
end $function$;
revoke all on function public.mv_staff_poll(jsonb) from public, anon, authenticated;
grant execute on function public.mv_staff_poll(jsonb) to service_role;

-- the list for the portal: the same as before, plus the last check-in
create or replace function public.mv_staff_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from public.staff_profiles sp where sp.user_id = auth.uid() and sp.active) then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'staff', (select coalesce(jsonb_agg(jsonb_build_object(
                'staff_id', m.staff_id, 'name', m.name, 'branch_text', m.branch_text, 'branch_id', m.branch_id,
                'supervisor', m.supervisor, 'region', m.region, 'active', m.active, 'manager', m.manager,
                'zone_lead', m.zone_lead, 'in_sheet', m.in_sheet, 'first_seen', m.first_seen, 'updated_at', m.updated_at)
                order by m.region, m.branch_text nulls last, m.name), '[]'::jsonb)
                from public.mv_staff m),
    'state', (select jsonb_build_object('requested_at', s.requested_at, 'requested_by', s.requested_by, 'last_sync_at', s.last_sync_at,
                                        'last_count', s.last_count, 'last_regional', s.last_regional, 'last_result', s.last_result,
                                        'last_poll_at', s.last_poll_at, 'last_poll', s.last_poll)
                from app.mv_staff_sync_state s where s.id = 1));
end $function$;
revoke all on function public.mv_staff_list() from public, anon;
grant execute on function public.mv_staff_list() to authenticated;

notify pgrst, 'reload schema';
