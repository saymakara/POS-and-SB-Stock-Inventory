-- (1 Dec 2026, owner) POS Offline Count earns no KPI points, in the portal or in the Merchant Visit app (My KPI).
--
-- Why: since Merchant Visit 4.10.2 (20 Nov 2026) a POS Offline Count goes to the POS Terminal review (field_events,
-- kind POS_OFFLINE), no longer to the Merchant Visits table. The KPI turned that record into the task "POS_OFFLINE",
-- but the KPI task is called MV_POS_OFFLINE_COUNT (KPI Rules: Merchant Visit -> POS Offline Count, 1 pt per visit),
-- so every record counted 0. The Merchant Visit app's My KPI reads the same portal figures, so it showed 0 too.
--
-- Fix:
--  1. A POS Offline Count in the POS Terminal review counts as the task MV_POS_OFFLINE_COUNT (one per terminal; every
--     record so far has one terminal). The points follow KPI Rules; switching the task off there stops them.
--     This one change covers KPI Performance, Dashboard and the Merchant Visit app's My KPI / Team-Lead KPI.
--  2. The 23 POS Offline Counts of 15-20 Nov 2026 are in BOTH tables (the Merchant Visits copy is from before 4.10.2;
--     the same records were copied to the POS Terminal review). The Merchant Visits copies are moved out, so each
--     record counts once. They are kept in app.mv_visits_moved (nothing is lost) and stay on the POS Terminal page.
--  3. The saved KPI figures are cleared, so every page shows the new totals at once.
-- Safe to run more than once.

-- 1 ------------------------------------------------------------------------------------------------------------------
create or replace function app.kpi_field_code(p_kind text, p_device text, p_rec text, p_payload jsonb, p_remarks text, p_on jsonb)
 returns text
 language sql
 immutable parallel safe
as $function$
  select case
    when p_kind = 'POS_OFFLINE' then 'MV_POS_OFFLINE_COUNT'                       -- (1 Dec 2026) POS Offline Count
    when p_kind = 'SB_MAINT' and (p_rec ilike 'SBM-%' or (p_payload -> 'entry') ? 'checks')
     and (p_on is null or p_on ? 'SB_MAINTENANCE') then 'SB_MAINTENANCE'
    when p_kind in ('POS_MAINT', 'MAINT') or (coalesce(p_device, '') = 'POS Terminal' and p_kind ilike '%maint%') then
      case
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%inspect%' then 'POS_OP_INSPECT'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%train%' then 'POS_OP_TRAIN'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%paper%' then 'POS_OP_PAPER'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%add%mat%' then 'POS_OP_ADD_MAT'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%return%mat%' then 'POS_OP_RET_MAT'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type') ilike '%other%' then 'POS_OP_OTHERS'
        else 'POS_MAINT'
      end
    when p_kind = 'SB_MAINT' or (p_device = 'Sound Box' and p_kind ilike '%maint%') then
      case
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type') is null then 'SB_MAINT'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%inspect%' then 'SB_OP_INSPECT'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%train%' then 'SB_OP_TRAIN'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%battery%' then 'SB_OP_BATTERY'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%add%mat%' then 'SB_OP_ADD_MAT'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type', p_remarks) ilike '%return%mat%' then 'SB_OP_RET_MAT'
        when coalesce(p_payload->>'request_type', p_payload->'entry'->>'request_type', p_payload->'unit'->>'request_type') ilike '%other%' then 'SB_OP_OTHERS'
        else 'SB_MAINT'
      end
    else p_kind
  end
$function$;

-- 2 ------------------------------------------------------------------------------------------------------------------
create table if not exists app.mv_visits_moved (like public.mv_visits including defaults);
alter table app.mv_visits_moved add column if not exists moved_at timestamptz not null default now();
alter table app.mv_visits_moved add column if not exists moved_reason text;
revoke all on table app.mv_visits_moved from public, anon, authenticated;

with dup as (
  select v.id
    from public.mv_visits v
   where v.activity = 'POS Offline Count'
     and exists (select 1 from public.field_events f
                  where f.kind = 'POS_OFFLINE' and f.source_record_id = v.record_id
                    and f.status in ('APPROVED', 'PENDING'))
), moved as (
  insert into app.mv_visits_moved
  select v.*, now(), 'POS Offline Count: the same record is on the POS Terminal review (counted there)'
    from public.mv_visits v join dup using (id)
  returning id
)
delete from public.mv_visits v using moved where v.id = moved.id;

-- 3 ------------------------------------------------------------------------------------------------------------------
do $$
begin
  if to_regclass('app.kpi_summary_cache') is not null then
    delete from app.kpi_summary_cache where true;
  end if;
end $$;

-- Check (optional): POS Offline Count points per staff this month
-- select f.staff_id, count(*) as offline_counts
--   from public.field_events f
--  where f.kind = 'POS_OFFLINE' and f.status in ('APPROVED', 'PENDING')
--    and f.recorded_at >= date_trunc('month', now() at time zone 'Asia/Phnom_Penh') at time zone 'Asia/Phnom_Penh'
--  group by 1 order by 2 desc;
