/**
 * (4 Dec 2026, 4.14) Sidebar -> Back Office KPI: the place where back office (HO Support) staff, who do not use the
 * Merchant Visit app, record their daily KPI tasks with their own portal sign-in. Field staff record theirs in the app.
 *   - HO Support staff ("My daily KPI"): only their own tasks, today or up to 7 days back; they see and can delete only
 *     their own entries.
 *   - Super Admin / Admin HQ who is not HO Support: every HO staff member (check who is updated, correct entries), 31 days.
 *   (decided and checked on the server: SQL 20261204_02_back_office_self_entry.sql)
 *   - the tasks and their points: Settings -> KPI Points & Rules ("Back Office task", code MV_HO_<NAME>)
 *   - the results (points, task count, targets, ranking): KPI Performance
 * Each entry is saved as Merchant Visit task(s) of that staff member, so KPI Performance counts it like an app task.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase, CalendarDays, CheckCircle2, CircleDashed, FileSpreadsheet, ListChecks, Loader2, Minus, Plus, RefreshCw, Save,
  Search, Settings, Trash2, Trophy, Users, AlertTriangle,
} from 'lucide-react';
import { addHoEntry, deleteHoEntry, fetchHoEntries, fetchHoSetup, type HoEntry, type HoMe, type HoStaff, type HoTask } from '../services/hoSupportService';
import { todayPP, addDaysYmd } from '../utils/time';
import { downloadCsv } from '../utils/exportCsv';
import { UserRole } from '../types';

const LOAD_DAYS = 31;                                   // an entry can be added up to 31 days back
const MAX_QTY = 50;
const ROWS_STEP = 100;

const fmtDay = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');
const INPUT = 'w-full mt-1 px-3 py-2 text-[13px] rounded-xl border border-slate-200 bg-white text-slate-900 outline-none focus:border-[#1e5b88] focus:ring-2 focus:ring-[#1e5b88]/10 disabled:opacity-60';
const CARD = 'rounded-3xl border border-slate-200 bg-white shadow-sm';
const BTN2 = 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold border shadow-2xs cursor-pointer disabled:opacity-50';

type Range = 'today' | '7' | '31';
const RANGES: Array<{ id: Range; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7', label: 'Last 7 days' },
  { id: '31', label: 'Last 31 days' },
];

export interface BackOfficeKpiTabProps {
  role: UserRole;
  triggerToast: (m: string) => void;
  /** Settings -> KPI Points & Rules (where the Back Office tasks and points are set) */
  onOpenKpiSettings?: () => void;
  /** KPI Performance (where the results are) */
  onOpenKpiPerformance?: () => void;
}

export const BackOfficeKpiTab: React.FC<BackOfficeKpiTabProps> = ({ role, triggerToast, onOpenKpiSettings, onOpenKpiPerformance }) => {
  const today = todayPP();

  const [tasks, setTasks] = useState<HoTask[]>([]);
  const [staff, setStaff] = useState<HoStaff[]>([]);
  const [entries, setEntries] = useState<HoEntry[]>([]);
  // (4 Dec 2026) the signed-in user: an HO Support staff member records only their own KPI ("My daily KPI");
  // Super Admin / Admin HQ who is not HO Support records for every HO staff member. Checked again on the server.
  const [me, setMe] = useState<HoMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  // daily entry
  const [day, setDay] = useState(today);
  const [staffId, setStaffId] = useState('');
  const [qtys, setQtys] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  // recorded tasks
  const [range, setRange] = useState<Range>('7');
  const [staffFilter, setStaffFilter] = useState('');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(ROWS_STEP);
  const [delBusy, setDelBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [s, e] = await Promise.all([fetchHoSetup(), fetchHoEntries(LOAD_DAYS)]);
      setTasks(s.tasks);
      setStaff(s.staff);
      setEntries(e);
      setMe(s.me);
      if (s.me && s.me.isHo) setStaffId((cur) => cur || s.me!.staffId);   // HO staff: themselves
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);                       // who may use it: decided by the server

  const selfMode = !!me && !me.canAll;
  const backDays = me ? me.days : 31;

  const activeTasks = useMemo(() => tasks.filter((t) => t.active), [tasks]);
  const staffName = useMemo(() => new Map(staff.map((s) => [s.staffId, s.name])), [staff]);

  // who is updated for the chosen day (today by default)
  const dayStatus = useMemo(() => {
    const qty = new Map<string, number>();
    entries.forEach((e) => { if (e.day === day) qty.set(e.staffId, (qty.get(e.staffId) || 0) + e.qty); });
    const rows = staff.map((s) => ({ ...s, qty: qty.get(s.staffId) || 0 }));
    rows.sort((a, b) => Number(a.qty > 0) - Number(b.qty > 0) || a.name.localeCompare(b.name));   // not updated first
    return { rows, done: rows.filter((r) => r.qty > 0).length };
  }, [entries, staff, day]);

  // HO staff: their own last 7 days (tap a day to record for it)
  const myDays = useMemo(() => {
    const out: Array<{ day: string; qty: number }> = [];
    for (let i = 0; i <= Math.min(backDays, 7); i++) {
      const d = addDaysYmd(today, -i);
      out.push({ day: d, qty: entries.filter((e) => e.day === d && e.staffId === staffId).reduce((n, e) => n + e.qty, 0) });
    }
    return out;
  }, [entries, staffId, today, backDays]);
  const canDelete = (e: HoEntry) => !selfMode || e.day >= addDaysYmd(today, -backDays);

  // ── daily entry ──
  const formQty = useMemo(() => activeTasks.reduce((s, t) => s + (qtys[t.code] || 0), 0), [activeTasks, qtys]);
  const alreadyThatDay = useMemo(() => entries.filter((e) => e.staffId === staffId && e.day === day), [entries, staffId, day]);
  const setQty = (code: string, v: number) => setQtys((m) => ({ ...m, [code]: Math.max(0, Math.min(MAX_QTY, Math.round(Number.isFinite(v) ? v : 0))) }));
  const dayOk = !!day && day <= today && day >= addDaysYmd(today, -backDays);
  const canSave = !!staffId && dayOk && formQty > 0 && !saving;

  const saveDaily = async () => {
    if (!canSave) return;
    setSaving(true);
    const list = activeTasks.filter((t) => (qtys[t.code] || 0) > 0);
    const done: string[] = [], failed: string[] = [];
    for (const t of list) {                               // one entry per task (each can be deleted on its own)
      try {
        await addHoEntry({ staffId, code: t.code, date: day, qty: qtys[t.code], note: note.trim() });
        done.push(t.code);
      } catch (x) {
        failed.push(`${t.name}: ${x instanceof Error ? x.message : String(x)}`);
      }
    }
    setQtys((m) => { const n = { ...m }; done.forEach((c) => { delete n[c]; }); return n; });   // what failed stays, to save again
    if (!failed.length) setNote('');
    try { setEntries(await fetchHoEntries(LOAD_DAYS)); } catch { /* the next refresh shows them */ }
    const who = staffName.get(staffId) || staffId;
    if (done.length) triggerToast(`Saved${selfMode ? '' : ` for ${who}`} (${fmtDay(day)}): ${done.length} task${done.length === 1 ? '' : 's'}. KPI Performance updated.`);
    if (failed.length) triggerToast(`Not saved: ${failed.join(' · ')}`);
    setSaving(false);
  };

  const pickStaff = (id: string) => {
    setStaffId(id);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // ── recorded tasks ──
  const filtered = useMemo(() => {
    const from = range === 'today' ? today : range === '7' ? addDaysYmd(today, -6) : '';
    const s = q.trim().toLowerCase();
    return entries.filter((e) => (!from || e.day >= from)
      && (!staffFilter || e.staffId === staffFilter)
      && (!s || `${e.staffName} ${e.staffId} ${e.task} ${e.note} ${e.recordedBy}`.toLowerCase().includes(s)));
  }, [entries, range, staffFilter, q, today]);
  useEffect(() => { setShown(ROWS_STEP); }, [range, staffFilter, q]);
  const filteredQty = useMemo(() => filtered.reduce((s, e) => s + e.qty, 0), [filtered]);

  const remove = async (e: HoEntry) => {
    if (!window.confirm(`Delete ${e.task} × ${e.qty} of ${e.staffName} (${fmtDay(e.day)})?\n\nIt is removed from KPI Performance.`)) return;
    setDelBusy(e.batch);
    try {
      await deleteHoEntry(e.batch);
      setEntries((list) => list.filter((x) => x.batch !== e.batch));
      triggerToast('Entry deleted. KPI Performance updated.');
    } catch (x) {
      triggerToast(`Not deleted: ${x instanceof Error ? x.message : String(x)}`);
    } finally {
      setDelBusy(null);
    }
  };

  const exportCsv = () => {
    downloadCsv(`back-office-kpi-${today}`, ['Date', 'Staff ID', 'Staff', 'Task', 'Qty', 'Note', 'Recorded by'],
      filtered.map((e) => [e.day, e.staffId, e.staffName, e.task, e.qty, e.note, e.recordedBy]));
  };

  return (
    <div className="flex flex-col gap-5 sm:gap-6 apple-tab-panel" aria-label="Back Office KPI" data-bo-kpi>
      {/* header */}
      <section className="relative overflow-hidden rounded-3xl p-6 sm:p-8 border shadow-sm bg-slate-100 border-slate-200/90 text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-3xl">
            <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-medium tracking-tight flex items-center gap-3 text-slate-900 leading-tight">
              <Briefcase className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 text-[#002F4A]" aria-hidden />
              <span>{selfMode ? 'My daily KPI' : 'Back Office KPI'} <span className="text-slate-500 font-normal text-xl sm:text-2xl">· {selfMode ? me!.name : 'daily input'}</span></span>
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600" data-bo-intro>
              {selfMode
                ? <>Record the KPI tasks you did each day: today or up to {backDays} days back. Field staff use the Merchant Visit app; back office staff record here. Your results are in KPI Performance.</>
                : <>Field staff record their KPI tasks in the Merchant Visit app; back office staff record theirs here with their own portal sign-in. The results are in KPI Performance, and the tasks and points are set in Settings → KPI Points &amp; Rules.</>}
            </p>
          </div>
          <div className="flex items-center flex-wrap gap-2.5 shrink-0">
            <button type="button" onClick={() => void load()} disabled={loading} aria-label="Refresh Back Office KPI"
              className={`${BTN2} bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] border-[#c3e0da] disabled:cursor-wait`}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />{loading ? 'Refreshing…' : 'Refresh'}
            </button>
            {onOpenKpiPerformance && (
              <button type="button" onClick={onOpenKpiPerformance} className={`${BTN2} bg-white hover:bg-slate-50 text-[#002F4A] border-slate-200`} data-bo-open-kpi>
                <Trophy className="w-3.5 h-3.5 text-amber-600" aria-hidden />See results in KPI Performance
              </button>
            )}
          </div>
        </div>
      </section>

      {err && (
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 text-rose-800 p-3.5 flex items-center gap-2 text-xs font-semibold">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />{err}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* daily entry */}
        <section ref={formRef} className={`${CARD} xl:col-span-7 p-5 sm:p-6 scroll-mt-4`} data-bo-form>
          <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><CalendarDays className="w-4 h-4 text-[#1e5b88]" aria-hidden />Daily entry</h2>
          <p className="text-[12px] text-slate-500 mt-0.5">{selfMode ? 'Choose the date' : 'Choose the staff member and the date'}, enter how many of each task, then save.</p>

          {loading && !tasks.length && !err ? (
            <div className="py-10 flex items-center justify-center text-xs text-slate-500 gap-2"><Loader2 className="w-4 h-4 animate-spin" />Loading…</div>
          ) : err && !tasks.length ? (
            <p className="mt-4 text-[13px] text-slate-600">Back Office KPI could not be opened (see the message above).</p>
          ) : staff.length === 0 ? (
            <p className="mt-4 text-[13px] text-slate-600">No back office (HO Support) staff yet. Set the KPI role “HO Support” in Staff Directory → Merchant Visit Staff.</p>
          ) : activeTasks.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[13px] text-amber-900" data-bo-no-tasks>
              <p className="font-semibold">No Back Office task yet.</p>
              <p className="mt-1">
                {selfMode ? 'Ask Admin HQ to add them. ' : ''}Super Admin adds them in Settings → KPI Points &amp; Rules → <b>Add KPI Task</b>, with <b>Back Office task</b> ticked (name, category and points).
                They then appear here.
              </p>
              {onOpenKpiSettings && role === 'SUPER_ADMIN' && (
                <button type="button" onClick={onOpenKpiSettings} className={`${BTN2} mt-3 bg-white hover:bg-amber-100 text-amber-900 border-amber-300`} data-bo-open-settings>
                  <Settings className="w-3.5 h-3.5" aria-hidden />Open KPI Points &amp; Rules
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {selfMode ? (
                  <div className="text-[12px] font-medium text-slate-600">Staff
                    <div className={`${INPUT} bg-slate-50 text-slate-700`} data-bo-self>{me!.name} ({me!.staffId})</div>
                  </div>
                ) : (
                  <label className="text-[12px] font-medium text-slate-600">Staff
                    <select className={INPUT} value={staffId} onChange={(e) => setStaffId(e.target.value)} data-bo-staff>
                      <option value="">Choose staff…</option>
                      {staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name} ({s.staffId}){me && s.staffId === me.staffId ? ' · me' : ''}</option>)}
                    </select>
                  </label>
                )}
                <label className="text-[12px] font-medium text-slate-600">Date
                  <input type="date" className={INPUT} value={day} min={addDaysYmd(today, -backDays)} max={today}
                    onChange={(e) => setDay(e.target.value)} data-bo-date />
                </label>
              </div>
              {!dayOk && <p className="mt-1.5 text-[11.5px] text-amber-700">Date: today or up to {backDays} days back.</p>}

              <div className="mt-4 rounded-2xl border border-slate-200 divide-y divide-slate-100" data-bo-tasks>
                {activeTasks.map((t) => {
                  const v = qtys[t.code] || 0;
                  return (
                    <div key={t.code} className={`flex items-center gap-3 px-3.5 py-2.5 ${v ? 'bg-[#f3f8fc]' : ''}`} data-bo-task={t.code}>
                      <div className="flex-1 min-w-0 text-[13px] font-medium text-slate-900 truncate">{t.name}</div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" onClick={() => setQty(t.code, v - 1)} disabled={!v} aria-label={`Less ${t.name}`}
                          className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"><Minus className="w-3.5 h-3.5" /></button>
                        <input type="number" inputMode="numeric" min={0} max={MAX_QTY} value={v || ''} placeholder="0" aria-label={`Quantity of ${t.name}`}
                          onChange={(e) => setQty(t.code, Number(e.target.value))}
                          className="w-12 h-8 rounded-lg border border-slate-200 text-center text-[13px] tabular-nums outline-none focus:border-[#1e5b88]" />
                        <button type="button" onClick={() => setQty(t.code, v + 1)} disabled={v >= MAX_QTY} aria-label={`More ${t.name}`}
                          className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"><Plus className="w-3.5 h-3.5" /></button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <label className="block mt-3 text-[12px] font-medium text-slate-600">Note (optional)
                <input type="text" maxLength={300} className={INPUT} value={note} placeholder="What was done" onChange={(e) => setNote(e.target.value)} data-bo-note />
              </label>

              {staffId && alreadyThatDay.length > 0 && (
                <p className="mt-3 text-[11.5px] text-slate-600 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2" data-bo-already>
                  Already recorded on {fmtDay(day)}: {[...alreadyThatDay.reduce((m, e) => m.set(e.task, (m.get(e.task) || 0) + e.qty), new Map<string, number>())].map(([t, n]) => `${t} × ${n}`).join(', ')}. New tasks are added to these.
                </p>
              )}

              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="text-[12.5px] text-slate-600" data-bo-total>
                  {formQty ? <><b className="text-slate-900 tabular-nums">{num(formQty)}</b> task{formQty === 1 ? '' : 's'} to save</> : 'No task entered'}
                </span>
                <button type="button" onClick={() => void saveDaily()} disabled={!canSave} data-bo-save
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-semibold bg-[#002F4A] text-white hover:bg-[#0F5078] disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Save daily tasks
                </button>
              </div>
            </>
          )}
        </section>

        {/* HO staff: my last days */}
        {selfMode && (
          <section className={`${CARD} xl:col-span-5 p-5 sm:p-6 min-w-0`} data-bo-mydays>
            <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><CalendarDays className="w-4 h-4 text-[#1e5b88]" aria-hidden />My last days</h2>
            <p className="text-[12px] text-slate-500 mt-0.5">Tap a day to record or add tasks for it.</p>
            <ul className="mt-3 divide-y divide-slate-100">
              {myDays.map((d) => (
                <li key={d.day}>
                  <button type="button" onClick={() => { setDay(d.day); formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} data-bo-myday={d.day}
                    className={`w-full flex items-center gap-2.5 py-2 px-1.5 text-left rounded-lg cursor-pointer hover:bg-slate-50 ${day === d.day ? 'bg-[#f3f8fc]' : ''}`}>
                    {d.qty > 0
                      ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-label="Recorded" />
                      : <CircleDashed className="w-4 h-4 text-slate-400 shrink-0" aria-label="Nothing recorded" />}
                    <span className="flex-1 text-[13px] text-slate-900">{d.day === today ? 'Today' : fmtDay(d.day)}</span>
                    <span className={`text-[12px] tabular-nums ${d.qty > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'}`}>
                      {d.qty > 0 ? `${num(d.qty)} task${d.qty === 1 ? '' : 's'}` : 'Nothing yet'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* who is updated on the chosen day */}
        {!selfMode && (
        <section className={`${CARD} xl:col-span-5 p-5 sm:p-6 min-w-0`} data-bo-status>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><Users className="w-4 h-4 text-[#1e5b88]" aria-hidden />
                {day === today ? 'Updated today' : `Updated on ${fmtDay(day)}`}
              </h2>
              <p className="text-[12px] text-slate-500 mt-0.5">Tap a staff member to record their tasks.</p>
            </div>
            <span className="text-[13px] font-semibold tabular-nums text-slate-900 whitespace-nowrap" data-bo-done>{dayStatus.done} / {staff.length}</span>
          </div>
          <div className="mt-3 h-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
            <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${staff.length ? (dayStatus.done / staff.length) * 100 : 0}%` }} />
          </div>
          <ul className="mt-3 divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
            {dayStatus.rows.map((r) => (
              <li key={r.staffId}>
                <button type="button" onClick={() => pickStaff(r.staffId)} data-bo-st={r.staffId}
                  className={`w-full flex items-center gap-2.5 py-2 px-1.5 text-left rounded-lg cursor-pointer hover:bg-slate-50 ${staffId === r.staffId ? 'bg-[#f3f8fc]' : ''}`}>
                  {r.qty > 0
                    ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-label="Updated" />
                    : <CircleDashed className="w-4 h-4 text-slate-400 shrink-0" aria-label="Not updated yet" />}
                  <span className="flex-1 min-w-0 truncate text-[13px] text-slate-900">{r.name} <span className="text-slate-400 tabular-nums">({r.staffId})</span></span>
                  <span className={`text-[12px] tabular-nums whitespace-nowrap ${r.qty > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'}`}>
                    {r.qty > 0 ? `${num(r.qty)} task${r.qty === 1 ? '' : 's'}` : 'Not yet'}
                  </span>
                </button>
              </li>
            ))}
            {!dayStatus.rows.length && !loading && <li className="py-6 text-center text-[13px] text-slate-500">No back office staff.</li>}
          </ul>
        </section>
        )}
      </div>

      {/* recorded tasks: to check and correct the input */}
      <section className={`${CARD} p-5 sm:p-6 min-w-0`} data-bo-entries>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><ListChecks className="w-4 h-4 text-[#1e5b88]" aria-hidden />{selfMode ? 'My recorded tasks' : 'Recorded tasks'}</h2>
            <p className="text-[12px] text-slate-500 mt-0.5">{filtered.length} entr{filtered.length === 1 ? 'y' : 'ies'} · {num(filteredQty)} tasks. A wrong entry: delete it and record it again{selfMode ? ` (your own, up to ${backDays} days back; older: ask Admin HQ)` : ''}.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Period"
              className="px-3 py-2 text-[12.5px] rounded-xl border border-slate-200 bg-white text-slate-800">
              {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
            {!selfMode && (
              <select value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)} aria-label="Staff"
                className="px-3 py-2 text-[12.5px] rounded-xl border border-slate-200 bg-white text-slate-800 max-w-[220px]">
                <option value="">All staff</option>
                {staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}
              </select>
            )}
            <label className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search task, note…" aria-label="Search recorded tasks"
                className="pl-8 pr-3 py-2 text-[12.5px] rounded-xl border border-slate-200 bg-white w-[190px] outline-none focus:border-[#1e5b88]" />
            </label>
            <button type="button" onClick={exportCsv} disabled={!filtered.length} className={`${BTN2} bg-white hover:bg-slate-50 text-slate-700 border-slate-200`}>
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" aria-hidden />CSV
            </button>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-[12.5px] border-collapse">
            <thead>
              <tr className="text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Staff</th><th className="py-2 pr-3">Task</th>
                <th className="py-2 pr-3 text-right">Qty</th><th className="py-2 pr-3">Note</th><th className="py-2 pr-3">Recorded by</th><th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.slice(0, shown).map((e) => (
                <tr key={e.batch} data-bo-entry={e.batch}>
                  <td className="py-2 pr-3 tabular-nums text-slate-600 whitespace-nowrap">{fmtDay(e.day)}</td>
                  <td className="py-2 pr-3 text-slate-900">{e.staffName} <span className="text-slate-400 tabular-nums">({e.staffId})</span></td>
                  <td className="py-2 pr-3 text-slate-700">{e.task}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{e.qty}</td>
                  <td className="py-2 pr-3 text-slate-500 max-w-[260px] truncate" title={e.note}>{e.note || '—'}</td>
                  <td className="py-2 pr-3 text-slate-500 whitespace-nowrap">{e.recordedBy}</td>
                  <td className="py-2 text-right">
                    <button type="button" onClick={() => void remove(e)} disabled={delBusy === e.batch || !canDelete(e)} aria-label={`Delete ${e.task} of ${e.staffName}`}
                      title={canDelete(e) ? 'Delete' : `Older than ${backDays} days: ask Admin HQ`}
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400">
                      {delBusy === e.batch ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr><td colSpan={7} className="py-8 text-center text-slate-500">{loading ? 'Loading…' : 'No task recorded in this period.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > shown && (
          <button type="button" onClick={() => setShown((n) => n + ROWS_STEP)}
            className="mt-3 text-xs font-semibold text-[#1e5b88] hover:underline cursor-pointer">Show {Math.min(ROWS_STEP, filtered.length - shown)} more</button>
        )}
      </section>
    </div>
  );
};
