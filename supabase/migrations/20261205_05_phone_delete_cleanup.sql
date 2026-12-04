-- Merchant Visit 4.15.2 (5 Dec 2026): a Super Admin's Delete removes the entry 100% - also its Telegram group post and its
-- Google Sheet row (owner: "when we delete a mistaken entry, make it lost").
--
-- Before: Delete removed the entry from the portal (and a lock stops it coming back), but its post stayed in the Telegram
-- group and its row in the Google Sheet. Now:
--   1. deleted_phone_records keeps the entry's Telegram link (KHQR, Merchant Visit; for the other kinds the app reads it
--      from the Sheet row) and when the app has cleaned it up (cleaned_at, clean_note).
--   2. admin_delete_phone_records: as before, and it keeps that link.
--   3. phone_deletes_pending / phone_deletes_done: the phone app (5-minute timer) takes the entries to clean, deletes the
--      Telegram messages and the Sheet row(s), and reports what it did - written in the Audit Log ("Phone Record Clean-up").
-- Entries deleted before this file are not touched (marked as cleaned: "deleted before 4.15.2").
-- The Audit Log line of a delete (who, when, reason, Record ID) is kept on purpose: it holds no merchant details.
-- Safe to run again.

do $c$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'deleted_phone_records' and column_name = 'cleaned_at') then
    alter table public.deleted_phone_records add column tg_link text, add column cleaned_at timestamptz, add column clean_note text;
    update public.deleted_phone_records set cleaned_at = deleted_at, clean_note = 'deleted before 4.15.2';
  end if;
end $c$;
create index if not exists deleted_phone_records_clean_idx on public.deleted_phone_records (deleted_at) where cleaned_at is null;

create or replace function public.admin_delete_phone_records(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src    text := upper(btrim(coalesce(p->>'source', '')));
  v_reason text := nullif(left(btrim(coalesce(p->>'reason', '')), 300), '');
  v_by     text := app.label();
  v_ids    bigint[];
  v_del    int := 0;
  v_recs   text[];
  v_ref    jsonb := '[]'::jsonb;
  v_label  text;
  v_names  int := 0;
begin
  if coalesce(app.role(), '') <> 'SUPER_ADMIN' then
    raise exception 'Only a Super Admin can delete phone app records.' using errcode = '42501';
  end if;
  if v_src not in ('FIELD', 'KHQR', 'KHQR_ATTEMPT', 'CC', 'VISIT') then
    raise exception 'INPUT: unknown record type.' using errcode = '22023';
  end if;
  select array_agg(distinct x::bigint) into v_ids
    from jsonb_array_elements_text(case when jsonb_typeof(p->'ids') = 'array' then p->'ids' else '[]'::jsonb end) x
   where x ~ '^\d{1,18}$';
  -- KHQR entries named by Record ID
  if v_src = 'KHQR' and jsonb_typeof(p->'record_ids') = 'array' then
    select count(*) into v_names from jsonb_array_elements_text(p->'record_ids');
    select array_agg(distinct q.id) into v_ids
      from (select unnest(coalesce(v_ids, '{}'::bigint[])) as id
            union select q2.id from public.qr_installations q2
             where q2.record_id in (select jsonb_array_elements_text(p->'record_ids'))) q;
  end if;
  if v_ids is null then raise exception 'INPUT: choose at least one record.' using errcode = '22023'; end if;
  if cardinality(v_ids) > 500 then raise exception 'INPUT: at most 500 records at a time.' using errcode = '22023'; end if;

  if v_src = 'FIELD' then
    v_label := 'POS Terminal / Sound Box';
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'record', e.source_record_id,
             'why', 'Approved: it already changed the stock, so it cannot be deleted.')), '[]'::jsonb)
      into v_ref from public.field_events e where e.id = any(v_ids) and e.status = 'APPROVED';
    with d as (delete from public.field_events e where e.id = any(v_ids) and e.status <> 'APPROVED' returning e.source_record_id)
    select count(*), array_agg(distinct d.source_record_id) into v_del, v_recs from d;
    insert into public.deleted_phone_records (record_id, source, deleted_by, reason)
    select r, 'FIELD', v_by, v_reason from unnest(coalesce(v_recs, '{}'::text[])) r
     where not exists (select 1 from public.field_events e where e.source_record_id = r)
    on conflict (record_id) do nothing;

  elsif v_src = 'KHQR' then
    v_label := 'KHQR';
    with d as (delete from public.qr_installations q where q.id = any(v_ids) returning q.id, q.record_id, q.request_id, q.telegram_link),
    t as (insert into public.deleted_phone_records (record_id, request_id, source, deleted_by, reason, tg_link)
          select coalesce(d.record_id, 'QR-ROW-' || d.id), d.request_id, 'KHQR', v_by, v_reason, d.telegram_link from d
          on conflict (record_id) do nothing returning 1)
    select count(*), array_agg(coalesce(d.record_id, 'QR-ROW-' || d.id)) into v_del, v_recs from d;

  elsif v_src = 'KHQR_ATTEMPT' then
    v_label := 'KHQR failed attempts / wrong scans';
    with d as (delete from public.qr_attempts a where a.id = any(v_ids) returning a.id, a.event_id, a.kind, a.got_mid),
    t as (insert into public.deleted_phone_records (record_id, source, deleted_by, reason)
          select 'ATTEMPT:' || d.event_id, 'KHQR_ATTEMPT', v_by, v_reason from d where d.event_id is not null
          on conflict (record_id) do nothing returning 1)
    select count(*), array_agg(initcap(replace(d.kind, '_', ' ')) || ' ' || coalesce(d.got_mid, '#' || d.id)) into v_del, v_recs from d;

  elsif v_src = 'CC' then
    v_label := 'Credit Card';
    with d as (delete from public.cc_entries c where c.id = any(v_ids) returning c.record_id),
    t as (insert into public.deleted_phone_records (record_id, source, deleted_by, reason)
          select d.record_id, 'CC', v_by, v_reason from d where d.record_id is not null
          on conflict (record_id) do nothing returning 1)
    select count(*), array_agg(d.record_id) into v_del, v_recs from d;

  else
    v_label := 'Merchant Visit';
    with d as (delete from public.mv_visits m where m.id = any(v_ids) returning m.record_id, m.photo_link),
    t as (insert into public.deleted_phone_records (record_id, source, deleted_by, reason, tg_link)
          select d.record_id, 'VISIT', v_by, v_reason, d.photo_link from d
          on conflict (record_id) do nothing returning 1)
    select count(*), array_agg(d.record_id) into v_del, v_recs from d;
  end if;

  if v_del > 0 then
    insert into public.audit_logs (title, detail, action, target, branch_id, actor_name)
    values ('Phone Records Deleted', v_label || ': ' || v_del || ' record(s) deleted permanently'
            || coalesce(' · Reason: ' || v_reason, '') || ' · ' || left(array_to_string(v_recs, ', '), 1500),
            'PHONE_RECORD_DELETE', v_src, '100', v_by);
  end if;
  return jsonb_build_object('deleted', v_del, 'refused', v_ref,
                            'not_found', greatest(greatest(cardinality(v_ids), v_names) - v_del - jsonb_array_length(v_ref), 0));
end $$;

revoke all on function public.admin_delete_phone_records(jsonb) from public, anon;
grant execute on function public.admin_delete_phone_records(jsonb) to authenticated;

-- The entries the phone app still has to clean up (oldest first). p: { limit } -> [{ record_id, source, tg_link, deleted_at }]
create or replace function public.phone_deletes_pending(p jsonb default '{}'::jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('record_id', d.record_id, 'source', d.source, 'tg_link', d.tg_link,
           'deleted_at', d.deleted_at) order by d.deleted_at), '[]'::jsonb)
    from (select x.* from public.deleted_phone_records x
           where x.cleaned_at is null and x.source <> 'KHQR_ATTEMPT'
           order by x.deleted_at
           limit least(greatest(coalesce(nullif(p->>'limit', '')::int, 50), 1), 200)) d;
$function$;

-- What the phone app did. p: { items: [{ record_id, note, manual }] } -> { done }
-- manual: a Telegram post the bot could not delete (a group admin deletes it by hand: the link is in the note).
create or replace function public.phone_deletes_done(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare n int; v_lines text;
begin
  with i as (
    select distinct on (btrim(e->>'record_id')) btrim(e->>'record_id') rid, left(coalesce(e->>'note', ''), 500) note,
           coalesce(e->>'manual', '') in ('true', '1') manual
      from jsonb_array_elements(case when jsonb_typeof(p->'items') = 'array' then p->'items' else '[]'::jsonb end) e
     where coalesce(e->>'record_id', '') <> ''),
  u as (
    update public.deleted_phone_records d set cleaned_at = now(), clean_note = i.note
      from i where d.record_id = i.rid and d.cleaned_at is null
    returning d.record_id, i.note, i.manual)
  select count(*), string_agg(u.record_id || ': ' || u.note || case when u.manual then ' (DELETE BY HAND)' else '' end, ' · ' order by u.record_id)
    into n, v_lines from u;
  if n > 0 then
    insert into public.audit_logs (title, detail, action, target, branch_id, actor_name)
    values ('Phone Record Clean-up', left(n || ' deleted record(s) cleaned up · ' || v_lines, 3000),
            'PHONE_RECORD_CLEANUP', 'PHONE_APP', '100', 'Merchant Visit app');
  end if;
  return jsonb_build_object('done', n);
end $function$;

revoke all on function public.phone_deletes_pending(jsonb) from public, anon, authenticated;
revoke all on function public.phone_deletes_done(jsonb) from public, anon, authenticated;
grant execute on function public.phone_deletes_pending(jsonb) to service_role;
grant execute on function public.phone_deletes_done(jsonb) to service_role;

notify pgrst, 'reload schema';
