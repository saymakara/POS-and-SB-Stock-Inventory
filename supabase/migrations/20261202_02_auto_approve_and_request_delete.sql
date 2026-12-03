-- (2 Dec 2026, owner) Merchant App Review: only records that change Stock Inventory wait for approval.
--                     Stock Requests can be deleted.
--
-- 1. Approved automatically (they change nothing in stock): POS Operational Support (POS_MAINT), POS In-Active
--    Maintenance (POS_INACTIVE), Sound Box Operational Support / Sound Box Maintenance (SB_MAINT) - like POS Offline Count
--    since 21 Nov. The unit's history line is still written (when the unit is in the stock list).
--    Still approved by an admin (they move stock): POS / Sound Box New Installation, Replacement (also the faulty-device
--    swap of an Inspection, which comes as its own Replacement record), POS Battery Replacement, POS Return & Terminate,
--    Sound Box Return.
--    An edit from the phone app replaces the earlier line of the same record (no double count in KPI).
--    The records waiting today (about 2,400) are approved now, once. KPI does not change: it already counted them.
-- 2. Stock Requests -> Delete (Super Admin): the request is removed from the portal and the Merchant Visit app.
--    A copy is kept in app.requisitions_deleted. Units or materials already sent are NOT moved back.
-- Safe to run more than once.

-- 1 ------------------------------------------------------------------------------------------------------------------
create or replace function app.field_auto_kind(p_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_kind in ('POS_OFFLINE', 'POS_MAINT', 'POS_INACTIVE', 'SB_MAINT');
$function$;

-- (keeps its name: the trigger field_offline_auto already calls it before each new record is saved)
create or replace function app.field_offline_auto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if app.field_auto_kind(new.kind) and new.status = 'PENDING' then
    new.status := 'APPROVED';
    new.reviewed_by := null; new.reviewed_by_name := null; new.reviewed_at := now();
    if new.kind = 'POS_OFFLINE' then
      new.review_note := 'Recorded automatically - no approval needed';
      new.applied := jsonb_build_object('offline_count', to_char(new.recorded_at at time zone 'Asia/Phnom_Penh', 'YYYY-MM-DD'));
    else
      new.review_note := 'Approved automatically - no stock change';
      new.applied := jsonb_build_object('maintenance', to_char(coalesce(new.recorded_at, now()) at time zone 'Asia/Phnom_Penh', 'YYYY-MM-DD'), 'auto', true);
    end if;
    new.issues := (select coalesce(jsonb_agg(i), '[]'::jsonb) from jsonb_array_elements(coalesce(new.issues, '[]'::jsonb)) i
                    where i->>'code' <> 'EDITED_AFTER_REVIEW');      -- (an edit from the phone app is normal here)
  end if;
  return new;
end $function$;
revoke all on function app.field_offline_auto() from public, anon, authenticated;

-- (keeps its name: the trigger field_offline_superseded calls it after each new record)
create or replace function app.field_offline_superseded()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare v_line text; v_who text;
begin
  if app.field_auto_kind(new.kind) then                               -- an edit from the phone app: the earlier line is replaced
    update public.field_events set status = 'SUPERSEDED', updated_at = now()
     where source_record_id = new.source_record_id and unit_no = new.unit_no and revision < new.revision
       and (status = 'PENDING' or (status = 'APPROVED' and reviewed_by is null));
  end if;
  -- (2 Dec 2026) the unit's history line of an automatically approved maintenance visit (first save only)
  if new.kind in ('POS_MAINT', 'POS_INACTIVE', 'SB_MAINT') and new.status = 'APPROVED' and new.reviewed_by is null
     and coalesce(new.revision, 1) <= 1 and coalesce(new.serial, '') <> '' then
    v_who := coalesce(new.staff_name, '') || case when coalesce(new.staff_id, '') <> '' then ' (' || new.staff_id || ')' else '' end;
    v_line := app.stamp() || ' | '
      || case new.kind when 'POS_MAINT' then 'POS Operational Support' when 'POS_INACTIVE' then 'POS In-Active Maintenance' else 'Sound Box Maintenance' end
      || ' | ' || coalesce(nullif(new.payload->'entry'->>'summary', ''), nullif(new.remarks, ''), 'Maintenance visit')
      || ' · ' || new.source_record_id || case when new.unit_no > 1 then ' #' || new.unit_no else '' end || ' by ' || v_who;
    update public.devices set history = jsonb_build_array(v_line) || coalesce(history, '[]'::jsonb)
     where upper(serial) = upper(new.serial);
  end if;
  return null;
end $function$;
revoke all on function app.field_offline_superseded() from public, anon, authenticated;

-- the records waiting today: approved once (the newest line of each record; an older line, if any, is replaced)
with latest as (
  select distinct on (source_record_id, unit_no) id
    from public.field_events
   where status = 'PENDING' and kind in ('POS_MAINT', 'POS_INACTIVE', 'SB_MAINT')
   order by source_record_id, unit_no, revision desc, id desc
)
update public.field_events f set
  status = case when f.id in (select id from latest) then 'APPROVED' else 'SUPERSEDED' end,
  reviewed_by = null, reviewed_by_name = null,
  reviewed_at = case when f.id in (select id from latest) then now() else f.reviewed_at end,
  review_note = case when f.id in (select id from latest) then 'Approved automatically - no stock change (2 Dec 2026)' else f.review_note end,
  applied = case when f.id in (select id from latest)
                 then jsonb_build_object('maintenance', to_char(coalesce(f.recorded_at, f.received_at) at time zone 'Asia/Phnom_Penh', 'YYYY-MM-DD'), 'auto', true)
                 else f.applied end,
  updated_at = now()
 where f.status = 'PENDING' and f.kind in ('POS_MAINT', 'POS_INACTIVE', 'SB_MAINT');

-- 2 ------------------------------------------------------------------------------------------------------------------
create table if not exists app.requisitions_deleted (like public.requisitions);
alter table app.requisitions_deleted add column if not exists deleted_at timestamptz not null default now();
alter table app.requisitions_deleted add column if not exists deleted_by text;
alter table app.requisitions_deleted add column if not exists delete_reason text;
revoke all on table app.requisitions_deleted from public, anon, authenticated;

-- { ids: ['REQ-…', …], reason: '…' }  →  { deleted, ids }
create or replace function public.admin_delete_requisitions(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ids text[] := array(select left(btrim(x), 60) from jsonb_array_elements_text(coalesce(p->'ids', '[]'::jsonb)) x where btrim(x) <> '');
  v_reason text := nullif(left(btrim(coalesce(p->>'reason', '')), 300), '');
  v_by text := app.label(); v_done text[];
begin
  if coalesce(app.role(), '') <> 'SUPER_ADMIN' then
    raise exception 'Only a Super Admin can delete stock requests.' using errcode = '42501';
  end if;
  if cardinality(v_ids) = 0 then raise exception 'Choose at least one request.' using errcode = '22023'; end if;
  if cardinality(v_ids) > 500 then raise exception 'At most 500 requests at a time.' using errcode = '22023'; end if;

  with gone as (
    delete from public.requisitions r where r.req_id = any(v_ids) returning r.*
  ), kept as (
    insert into app.requisitions_deleted
    select g.*, now(), v_by, v_reason from gone g
    returning req_id
  )
  select coalesce(array_agg(req_id order by req_id), '{}') into v_done from kept;

  if cardinality(v_done) > 0 then
    insert into public.audit_logs (title, detail, branch_id, action, target)
    values ('Stock Request Deleted',
            cardinality(v_done) || ' request(s): ' || left(array_to_string(v_done, ', '), 600)
            || coalesce(' · Reason: ' || v_reason, '') || ' · Units or materials already sent were not moved back',
            '100', 'REQUISITION_DELETE', left(array_to_string(v_done, ','), 200));
  end if;
  return jsonb_build_object('deleted', cardinality(v_done), 'ids', to_jsonb(v_done));
end $function$;
revoke all on function public.admin_delete_requisitions(jsonb) from public, anon;
grant execute on function public.admin_delete_requisitions(jsonb) to authenticated;
