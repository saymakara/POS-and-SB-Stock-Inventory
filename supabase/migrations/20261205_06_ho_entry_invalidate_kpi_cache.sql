-- (5 Dec 2026) My Daily KPI: invalidate app.kpi_summary_cache when adding or deleting a Back Office KPI entry,
-- so the immediate refresh in "My KPI points" / "My last days" and "KPI Performance" reflects the change right away
-- instead of hitting the 6-minute server cache grace window.
-- Safe to run again (one transaction).

begin;

create or replace function public.ho_entry_add(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_me record;
  v_staff text := btrim(coalesce(p->>'staff_id', ''));
  v_code text := upper(btrim(coalesce(p->>'code', '')));
  v_note text := nullif(left(regexp_replace(btrim(coalesce(p->>'note', '')), '[[:cntrl:]]', ' ', 'g'), 300), '');
  v_qty int; v_day date; v_today date := (now() at time zone 'Asia/Phnom_Penh')::date; v_days int;
  v_rule public.kpi_point_rules; v_name text; v_branch text; v_branch_id varchar; v_at timestamptz;
  v_batch text := 'HO-' || to_char(now() at time zone 'Asia/Phnom_Penh', 'YYYYMMDD-HH24MISS') || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 5);
  v_by text := coalesce(app.label(), 'admin');
begin
  select * into v_me from app.ho_me();
  if v_me.emp_id is null then
    raise exception 'My daily KPI: your portal user has no Staff ID. Ask Admin HQ.' using errcode = '42501';
  end if;
  if v_staff = '' then v_staff := v_me.emp_id; end if;
  if v_staff <> v_me.emp_id then
    raise exception 'You can record only your own KPI tasks.' using errcode = '42501';
  end if;
  v_days := v_me.self_days;
  begin v_qty := coalesce(nullif(btrim(coalesce(p->>'qty', '')), '')::int, 1); exception when others then v_qty := 0; end;
  if v_qty < 1 or v_qty > 50 then raise exception 'Quantity: a whole number from 1 to 50.' using errcode = '22023'; end if;
  begin v_day := coalesce(nullif(btrim(coalesce(p->>'date', '')), '')::date, v_today); exception when others then v_day := null; end;
  if v_day is null or v_day > v_today or v_day < v_today - v_days then
    raise exception 'Date: today or up to % days back.', v_days using errcode = '22023';
  end if;
  select * into v_rule from public.kpi_point_rules r where r.code = v_code and r.code like 'MV\_HO\_%';
  if v_rule.code is null then raise exception 'Unknown Back Office task. Please reload the page.' using errcode = '22023'; end if;
  if not v_rule.active then raise exception 'The task "%" is turned off.', v_rule.sub_category using errcode = '22023'; end if;
  if app.ho_task_region(v_code) <> app.ho_my_region() then
    raise exception 'The task "%" is for % users only. Your user type is %.', v_rule.sub_category,
      case when app.ho_task_region(v_code) = 'REG' then 'Regional' else 'Phnom Penh' end,
      case when app.ho_my_region() = 'REG' then 'Regional' else 'Phnom Penh' end using errcode = '42501';
  end if;
  if app.kpi_mv_code(app.ho_activity(v_code)) <> v_code then
    raise exception 'The code of this task cannot be counted (%). Please add it again with a simple name.', v_code using errcode = '22023';
  end if;

  select coalesce(nullif(m.name, ''), nullif(k.staff_name, ''), nullif(v_me.name, ''), v_staff),
         coalesce(nullif(m.branch_text, ''), 'Head Office'), coalesce(nullif(m.branch_id, ''), '100')
    into v_name, v_branch, v_branch_id
    from (select v_staff as staff_id) s
    left join public.kpi_management_staff k on k.staff_id = s.staff_id
    left join public.mv_staff m on m.staff_id = s.staff_id
   limit 1;
  v_at := case when v_day = v_today then now() else (v_day + time '12:00') at time zone 'Asia/Phnom_Penh' end;

  insert into public.mv_visits (record_id, activity, merchant_name, remarks, answers, staff_id, staff_name, branch_text, branch_id, submitted_at)
  select v_batch || case when v_qty > 1 then '-' || g else '' end, app.ho_activity(v_code), 'HO Support · ' || v_rule.sub_category, v_note,
         jsonb_build_object('HO Task', v_rule.sub_category, 'Batch', v_batch, 'Quantity', v_qty, 'Recorded by', v_by)
           || case when v_note is not null then jsonb_build_object('Note', v_note) else '{}'::jsonb end,
         v_staff, v_name, v_branch, v_branch_id, v_at
    from generate_series(1, v_qty) g;

  if to_regclass('app.kpi_summary_cache') is not null then
    delete from app.kpi_summary_cache where true;
  end if;

  insert into public.audit_logs (title, detail, branch_id, action, target, status)
  values ('Daily KPI Task Recorded', v_name || ' (' || v_staff || '): ' || v_rule.sub_category || ' × ' || v_qty || ' on ' || to_char(v_day, 'DD Mon YYYY')
          || ' by ' || v_by, '100', 'HO_TASK_ADD', v_batch, 'Success');
  return jsonb_build_object('batch', v_batch, 'added', v_qty);
end $function$;
revoke all on function public.ho_entry_add(jsonb) from public, anon;
grant execute on function public.ho_entry_add(jsonb) to authenticated;

create or replace function public.ho_entry_delete(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_me record; v_batch text := btrim(coalesce(p->>'batch', '')); v_n int; v_what text; v_owner text; v_day date;
  v_today date := (now() at time zone 'Asia/Phnom_Penh')::date;
begin
  select * into v_me from app.ho_me();
  if v_me.emp_id is null then
    raise exception 'My daily KPI: your portal user has no Staff ID. Ask Admin HQ.' using errcode = '42501';
  end if;
  if v_batch !~ '^HO-[0-9]{8}-[0-9]{6}-[0-9a-f]{5}$' then raise exception 'Unknown entry.' using errcode = '22023'; end if;
  select max(v.staff_name) || ' (' || max(v.staff_id) || '): ' || max(v.answers->>'HO Task'), max(v.staff_id),
         min(v.submitted_at at time zone 'Asia/Phnom_Penh')::date
    into v_what, v_owner, v_day
    from public.mv_visits v where v.record_id like 'HO-%' and v.answers->>'Batch' = v_batch;
  if v_owner is null then return jsonb_build_object('deleted', 0); end if;
  if v_owner <> v_me.emp_id or v_day < v_today - v_me.self_days then
    raise exception 'You can delete only your own entries of the last % days. Older entries are locked.', v_me.self_days using errcode = '42501';
  end if;
  delete from public.mv_visits v where v.record_id like 'HO-%' and v.answers->>'Batch' = v_batch;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    if to_regclass('app.kpi_summary_cache') is not null then
      delete from app.kpi_summary_cache where true;
    end if;
    insert into public.audit_logs (title, detail, branch_id, action, target, status)
    values ('Daily KPI Task Deleted', coalesce(v_what, v_batch) || ' × ' || v_n || ' by ' || coalesce(app.label(), 'admin'), '100', 'HO_TASK_DELETE', v_batch, 'Success');
  end if;
  return jsonb_build_object('deleted', v_n);
end $function$;
revoke all on function public.ho_entry_delete(jsonb) from public, anon;
grant execute on function public.ho_entry_delete(jsonb) to authenticated;

-- Clear any stale cached summary right now
delete from app.kpi_summary_cache where true;

commit;
