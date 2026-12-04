-- Merchant Visit 4.15.1: the Telegram status of every visit in the portal, as KHQR Installation.
-- A visit whose Telegram post waited in the queue (the group was busy) got its link in the Sheet only, so the portal showed
-- no Telegram post for it (881 visits since 1 Nov 2026). The app now sends that link to the portal too, and these two
-- functions let it send the missing links once from the Sheet ("Portal > Send visit Telegram links to the portal").
-- Run after 20261205_03. Safe to run again.

-- Visits since `from` without a Telegram link (Record IDs). p: { from } -> [record_id, ...]
create or replace function public.mv_visit_nolink(p jsonb default '{}'::jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(jsonb_agg(x.record_id order by x.submitted_at), '[]'::jsonb)
    from public.mv_visits x
   where x.record_id like 'REG-%' and x.photo_link is null
     and x.submitted_at >= coalesce(nullif(p->>'from', '')::timestamptz, now() - interval '62 days');
$function$;

-- Telegram links of many visits in one call. Only a Telegram post link is taken, and only into a visit that has none
-- (a link already there is never replaced). p: { items: [{ record_id, link }] } (max 1000) -> { updated }
create or replace function public.mv_visit_set_posts(p jsonb)
returns jsonb
language sql
security definer
set search_path to ''
as $function$
  with i as (
    select distinct on (btrim(e->>'record_id')) btrim(e->>'record_id') rid, left(btrim(e->>'link'), 500) link
      from jsonb_array_elements(case when jsonb_typeof(p->'items') = 'array' then p->'items' else '[]'::jsonb end) with ordinality t(e, n)
     where n <= 1000 and coalesce(e->>'record_id', '') <> '' and btrim(e->>'link') ~ '^https://t\.me/'
     order by btrim(e->>'record_id'), n desc),
  u as (
    update public.mv_visits v set photo_link = i.link, updated_at = now()
      from i where v.record_id = i.rid and v.photo_link is null
    returning 1)
  select jsonb_build_object('updated', (select count(*) from u));
$function$;

revoke all on function public.mv_visit_nolink(jsonb) from public, anon, authenticated;
revoke all on function public.mv_visit_set_posts(jsonb) from public, anon, authenticated;
grant execute on function public.mv_visit_nolink(jsonb) to service_role;
grant execute on function public.mv_visit_set_posts(jsonb) to service_role;

notify pgrst, 'reload schema';
