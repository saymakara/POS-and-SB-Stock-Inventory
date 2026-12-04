-- Self-test for 20261205_01_mv_visit_portal_first.sql. Runs in a transaction and rolls back (changes nothing).
begin;
do $t$
declare r jsonb; r2 jsonb; d text := to_char((now() at time zone 'Asia/Phnom_Penh')::date, 'YYYYMMDD'); n int; x jsonb;
begin
  -- the day already has REG-...-0473 (synced from the Sheet), a deleted 0474, and a fallback 9001
  insert into public.mv_visits (record_id, staff_id, activity, submitted_at) values ('REG-' || d || '-0473', 'S1', 'Key Merchant Visit', now()),
    ('REG-' || d || '-9001', 'S1', 'Key Merchant Visit', now());
  insert into public.deleted_phone_records (record_id) values ('REG-' || d || '-0474');
  delete from app.mv_record_seq where prefix = 'REG';

  r := public.mv_visit_submit(jsonb_build_object('request_id', 'S5:abc', 'staff_id', 'S5', 'staff_name', 'Five', 'branch', 'Branch 7',
        'activity', 'Key Merchant Visit', 'merchant_name', 'Shop A', 'latitude', '11.5', 'longitude', '104.9',
        'answers', jsonb_build_object('Merchant Name', 'Shop A'), 'photo_count', 2, 'floor', 0));
  if r->>'record_id' <> 'REG-' || d || '-0475' then raise exception 'FAIL 1 numbering after used + deleted: %', r; end if;
  raise notice 'PASS 1 first number continues after used (0473) and deleted (0474) numbers, skips fallback 9001: %', r->>'record_id';

  r2 := public.mv_visit_submit(jsonb_build_object('request_id', 'S5:abc', 'staff_id', 'S5'));
  if r2->>'record_id' <> r->>'record_id' or (r2->>'duplicate')::boolean is not true then raise exception 'FAIL 2 %', r2; end if;
  raise notice 'PASS 2 same request again: same Record ID, saved once';

  r2 := public.mv_next_record_id(jsonb_build_object('prefix', 'REG'));
  if r2->>'record_id' <> 'REG-' || d || '-0476' then raise exception 'FAIL 3 %', r2; end if;
  raise notice 'PASS 3 Booth / VIP number comes from the same sequence: %', r2->>'record_id';

  r2 := public.mv_next_record_id(jsonb_build_object('prefix', 'REG', 'floor', 500));
  if r2->>'record_id' <> 'REG-' || d || '-0501' then raise exception 'FAIL 4 %', r2; end if;
  raise notice 'PASS 4 the app''s own counter (floor 500, switch-over day) is never repeated: %', r2->>'record_id';

  select branch_id, source, photo_count into x from public.mv_visits where request_id = 'S5:abc';
  if (select branch_id from public.mv_visits where request_id = 'S5:abc') is distinct from '7'
     or (select source from public.mv_visits where request_id = 'S5:abc') <> 'portal' then raise exception 'FAIL 5'; end if;
  raise notice 'PASS 5 saved with branch, source=portal';

  -- sheet copy: waits for the photo link (photo_count 2, no link yet), unless asked by id or old enough
  r2 := public.mv_visits_for_sheet('{}');
  if jsonb_array_length(r2->'items') <> 0 then raise exception 'FAIL 6 %', r2; end if;
  r2 := public.mv_visits_for_sheet(jsonb_build_object('ids', jsonb_build_array(r->>'record_id')));
  if jsonb_array_length(r2->'items') <> 1 then raise exception 'FAIL 7 %', r2; end if;
  raise notice 'PASS 6-7 copy waits for the Telegram link; an edit can ask for it at once';
  perform public.mv_visit_set_post(jsonb_build_object('record_id', r->>'record_id', 'link', 'https://t.me/c/1/2'));
  r2 := public.mv_visits_for_sheet('{}');
  if jsonb_array_length(r2->'items') <> 1 or r2->'items'->0->>'photo_link' <> 'https://t.me/c/1/2' then raise exception 'FAIL 8 %', r2; end if;
  raise notice 'PASS 8 after the post: ready to copy, with its link';
  r2 := public.mv_visits_sheeted(jsonb_build_object('ids', jsonb_build_array(r->>'record_id')));
  if (r2->>'marked')::int <> 1 or jsonb_array_length(public.mv_visits_for_sheet('{}')->'items') <> 0 then raise exception 'FAIL 9 %', r2; end if;
  raise notice 'PASS 9 copied once only';

  -- an edit synced from the Sheet keeps request_id / source / sheet_at
  perform public.mv_visit_sync(jsonb_build_object('record_id', r->>'record_id', 'activity', 'Key Merchant Visit', 'merchant_name', 'Shop A2', 'staff_id', 'S5', 'branch', 'Branch 7'));
  if (select request_id from public.mv_visits where record_id = r->>'record_id') <> 'S5:abc'
     or (select sheet_at from public.mv_visits where record_id = r->>'record_id') is null
     or (select merchant_name from public.mv_visits where record_id = r->>'record_id') <> 'Shop A2' then raise exception 'FAIL 10'; end if;
  raise notice 'PASS 10 edit from the Sheet updates the visit and keeps its portal fields';

  -- deleted request: not saved again
  insert into public.deleted_phone_records (record_id, request_id) values ('REG-x', 'S5:gone');
  r2 := public.mv_visit_submit(jsonb_build_object('request_id', 'S5:gone', 'staff_id', 'S5'));
  if (r2->>'deleted')::boolean is not true then raise exception 'FAIL 11 %', r2; end if;
  raise notice 'PASS 11 a deleted entry sent again is not saved again';

  -- stats: Booth Event excluded, today / month / recent
  insert into public.mv_visits (record_id, staff_id, activity, merchant_name, submitted_at) values ('REG-' || d || '-0600', 'S5', 'Booth Event', 'Booth', now());
  r2 := public.mv_visit_staff_stats(jsonb_build_object('staff_id', 'S5', 'exclude', jsonb_build_array('Booth Event', 'Standby VIP Merchant')));
  if (r2->>'today')::int <> 1 or (r2->>'month')::int <> 1 or (r2->>'days')::int <> 1 or jsonb_array_length(r2->'recent') <> 1 or r2->>'first' is null then raise exception 'FAIL 12 %', r2; end if;
  raise notice 'PASS 12 My numbers: %', r2;

  -- missing input
  begin perform public.mv_visit_submit('{"staff_id":"S5"}'); raise exception 'FAIL 13'; exception when sqlstate '22023' then raise notice 'PASS 13 request_id required'; end;
end $t$;
rollback;
