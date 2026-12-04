/**
 * (4 Dec 2026, 4.14) Sidebar -> Back Office KPI (Admin / Super Admin).
 * Head Office (HO Support) staff have no task in the Merchant Visit app, so Admin HQ records their daily work here.
 * Each entry is saved as Merchant Visit task(s) of that staff member, so KPI Performance counts it (points and task
 * count) exactly like a phone app task. The HO tasks and their points are KPI rules "MV_HO_..." (category Other).
 * Database: 20261204_01_mv_4_13_ho_support_staff_zone_leads.sql (no new SQL for this page).
 * Replaces the "HO Support tasks" card that was on KPI Performance.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase, CalendarDays, ChevronDown, FileSpreadsheet, Loader2, Minus, Plus, RefreshCw, Save, Search, Trash2,
  Trophy, Users, ListChecks, AlertTriangle,
} from 'lucide-react';
import {
  addHoEntry, deleteHoEntry, fetchHoEntries, fetchHoSetup, hoTaskCode, saveHoTask,
  type HoEntry, type HoStaff, type HoTask,
} from '../services/hoSupportService';
import { todayPP, addDaysYmd } from '../utils/time';
import { downloadCsv } from '../utils/exportCsv';
import { UserRole } from '../types';

const LOAD_DAYS = 63;                                   // this month + the same days of last month (for the comparison)
const MAX_QTY = 50;
const ROWS_STEP = 100;

const fmtDay = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');
const INPUT = 'w-full mt-1 px-3 py-2 text-[13px] rounded-xl border border-slate-200 bg-white text-slate-900 outline-none focus:border-[#1e5b88] focus:ring-2 focus:ring-[#1e5b88]/10 disabled:opacity-60';
const CARD = 'rounded-3xl border border-slate-200 bg-white shadow-sm';

type Range = 'today' | '7' | 'month' | '31' | 'all';
const RANGES: Array<{ id: Range; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7', label: 'Last 7 days' },
  { id: 'month', label: 'This month' },
  { id: '31', label: 'Last 31 days' },
  { id: 'all', label: `Last ${LOAD_DAYS} days` },
];

/** Same period of last month: 1st .. same day (capped at that month's last day). */
function prevPeriod(today: string): { from: string; to: string } {
  const [y, m, d] = today.split('-').map(Number);
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const p = (n: number) => String(n).padStart(2, '0');
  return { from: `${py}-${p(pm)}-01`, to: `${py}-${p(pm)}-${p(Math.min(d, last))}` };
}
const delta = (now: number, before: number) => {
  if (!before) return now ? 'New this month' : 'No change';
  const pct = ((now - before) / before) * 100;
  return `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(0)}% vs same days last month`;
};

const StatCard: React.FC<{ label: string; value: string; sub: string; icon: React.ElementType; tone: string }> = ({ label, value, sub, icon: Icon, tone }) => (
  <div className={`${CARD} p-5 flex flex-col gap-3 min-w-0`}>
    <div className="flex items-start justify-between gap-3">
      <span className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-600">{label}</span>
      <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${tone}`}><Icon className="w-4 h-4" aria-hidden /></span>
    </div>
    <div className="text-[28px] leading-none font-semibold tracking-tight text-slate-900 tabular-nums">{value}</div>
    <div className="text-[11.5px] text-slate-500 truncate" title={sub}>{sub}</div>
  </div>
);

export const BackOfficeKpiTab: React.FC<{ role: UserRole; triggerToast: (m: string) => void }> = ({ role, triggerToast }) => {
  const isAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';
  const today = todayPP();
  const monthStart = `${today.slice(0, 8)}01`;
  const prev = useMemo(() => prevPeriod(today), [today]);

  const [tasks, setTasks] = useState<HoTask[]>([]);
  const [staff, setStaff] = useState<HoStaff[]>([]);
  const [entries, setEntries] = useState<HoEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  // daily entry
  const [day, setDay] = useState(today);
  const [staffId, setStaffId] = useState('');
  const [qtys, setQtys] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  // entries list
  const [range, setRange] = useState<Range>('month');
  const [staffFilter, setStaffFilter] = useState('');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(ROWS_STEP);
  const [delBusy, setDelBusy] = useState<string | null>(null);

  // HO tasks & points
  const [manage, setManage] = useState(false);
  const [newTask, setNewTask] = useState({ name: '', points: '1' });
  const [taskEdits, setTaskEdits] = useState<Record<string, string>>({});
  const [taskBusy, setTaskBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [s, e] = await Promise.all([fetchHoSetup(), fetchHoEntries(LOAD_DAYS)]);
      setTasks(s.tasks);
      setStaff(s.staff);
      setEntries(e);
      if (!s.tasks.length) setManage(true);              // first use: open the task list so the first task can be added
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { if (isAdmin) void load(); else setLoading(false); }, [isAdmin, load]);

  const activeTasks = useMemo(() => tasks.filter((t) => t.active), [tasks]);
  const pointsOf = useMemo(() => new Map(tasks.map((t) => [t.code, t.points])), [tasks]);
  const ptsOf = useCallback((e: HoEntry) => (pointsOf.get(e.code) || 0) * e.qty, [pointsOf]);

  // ── figures ──
  const stats = useMemo(() => {
    let mPts = 0, mQty = 0, pPts = 0, pQty = 0, tQty = 0;
    const todayStaff = new Set<string>(), monthStaff = new Set<string>();
    entries.forEach((e) => {
      if (e.day >= monthStart && e.day <= today) { mPts += ptsOf(e); mQty += e.qty; monthStaff.add(e.staffId); }
      if (e.day >= prev.from && e.day <= prev.to) { pPts += ptsOf(e); pQty += e.qty; }
      if (e.day === today) { tQty += e.qty; todayStaff.add(e.staffId); }
    });
    return { mPts, mQty, pPts, pQty, tQty, todayStaff: todayStaff.size, monthStaff: monthStaff.size };
  }, [entries, monthStart, today, prev, ptsOf]);

  const summary = useMemo(() => {
    const rows = new Map<string, { staffId: string; name: string; branch: string; ho: boolean; mQty: number; mPts: number; tQty: number; last: string }>();
    staff.forEach((s) => rows.set(s.staffId, { staffId: s.staffId, name: s.name, branch: s.branch, ho: true, mQty: 0, mPts: 0, tQty: 0, last: '' }));
    entries.forEach((e) => {
      let r = rows.get(e.staffId);
      if (!r) { r = { staffId: e.staffId, name: e.staffName || e.staffId, branch: '', ho: false, mQty: 0, mPts: 0, tQty: 0, last: '' }; rows.set(e.staffId, r); }
      if (e.day > r.last) r.last = e.day;
      if (e.day >= monthStart && e.day <= today) { r.mQty += e.qty; r.mPts += ptsOf(e); }
      if (e.day === today) r.tQty += e.qty;
    });
    return [...rows.values()].sort((a, b) => b.mPts - a.mPts || a.name.localeCompare(b.name));
  }, [staff, entries, monthStart, today, ptsOf]);

  // ── daily entry ──
  const formTotal = useMemo(() => activeTasks.reduce((s, t) => ({ qty: s.qty + (qtys[t.code] || 0), pts: s.pts + (qtys[t.code] || 0) * t.points }), { qty: 0, pts: 0 }), [activeTasks, qtys]);
  const alreadyThatDay = useMemo(() => entries.filter((e) => e.staffId === staffId && e.day === day), [entries, staffId, day]);
  const setQty = (code: string, v: number) => setQtys((m) => ({ ...m, [code]: Math.max(0, Math.min(MAX_QTY, Math.round(Number.isFinite(v) ? v : 0))) }));
  const dayOk = !!day && day <= today && day >= addDaysYmd(today, -31);
  const canSave = isAdmin && !!staffId && dayOk && formTotal.qty > 0 && !saving;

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
    // keep what failed in the form, so it can be saved again
    setQtys((m) => { const n = { ...m }; done.forEach((c) => { delete n[c]; }); return n; });
    if (!failed.length) setNote('');
    try { setEntries(await fetchHoEntries(LOAD_DAYS)); } catch { /* the next refresh shows them */ }
    const who = staff.find((s) => s.staffId === staffId)?.name || staffId;
    if (done.length) triggerToast(`Saved for ${who} (${fmtDay(day)}): ${done.length} task${done.length === 1 ? '' : 's'}. KPI updated.`);
    if (failed.length) triggerToast(`Not saved: ${failed.join(' · ')}`);
    setSaving(false);
  };

  const pickStaff = (id: string) => {
    setStaffId(id);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // ── entries list ──
  const filtered = useMemo(() => {
    const from = range === 'today' ? today : range === '7' ? addDaysYmd(today, -6) : range === 'month' ? monthStart : range === '31' ? addDaysYmd(today, -30) : '';
    const s = q.trim().toLowerCase();
    return entries.filter((e) => (!from || e.day >= from)
      && (!staffFilter || e.staffId === staffFilter)
      && (!s || `${e.staffName} ${e.staffId} ${e.task} ${e.note} ${e.recordedBy}`.toLowerCase().includes(s)));
  }, [entries, range, staffFilter, q, today, monthStart]);
  useEffect(() => { setShown(ROWS_STEP); }, [range, staffFilter, q]);
  const filteredTotals = useMemo(() => filtered.reduce((s, e) => ({ qty: s.qty + e.qty, pts: s.pts + ptsOf(e) }), { qty: 0, pts: 0 }), [filtered, ptsOf]);

  const remove = async (e: HoEntry) => {
    if (!window.confirm(`Delete ${e.task} × ${e.qty} of ${e.staffName} (${fmtDay(e.day)})?\n\nThe KPI points of this entry are removed.`)) return;
    setDelBusy(e.batch);
    try {
      await deleteHoEntry(e.batch);
      setEntries((list) => list.filter((x) => x.batch !== e.batch));
      triggerToast('Entry deleted. KPI updated.');
    } catch (x) {
      triggerToast(`Not deleted: ${x instanceof Error ? x.message : String(x)}`);
    } finally {
      setDelBusy(null);
    }
  };

  const exportCsv = () => {
    downloadCsv(`back-office-kpi-${today}`, ['Date', 'Staff ID', 'Staff', 'Task', 'Qty', 'Points', 'Note', 'Recorded by'],
      filtered.map((e) => [e.day, e.staffId, e.staffName, e.task, e.qty, pointsOf.has(e.code) ? Math.round(ptsOf(e) * 100) / 100 : '', e.note, e.recordedBy]));
  };

  // ── HO tasks & points ──
  const saveTask = async (t: { code?: string; name: string; points: number; active: boolean }) => {
    setTaskBusy(t.code || 'new');
    try {
      const saved = await saveHoTask(t);
      setTasks((list) => {
        const i = list.findIndex((x) => x.code === saved.code);
        return i < 0 ? [...list, saved] : list.map((x) => (x.code === saved.code ? saved : x));
      });
      setTaskEdits((m) => { const n = { ...m }; delete n[saved.code]; return n; });
      if (!t.code) setNewTask({ name: '', points: '1' });
      triggerToast(`Task saved: ${saved.name} · ${num(saved.points)} point${saved.points === 1 ? '' : 's'}${saved.active ? '' : ' (off)'}.`);
    } catch (x) {
      triggerToast(`Not saved: ${x instanceof Error ? x.message : String(x)}`);
    } finally {
      setTaskBusy(null);
    }
  };
  const newCode = hoTaskCode(newTask.name);
  const newPts = Number(newTask.points);
  const newDup = !!newCode && tasks.some((t) => t.code === newCode);

  if (!isAdmin) {
    return (
      <div className={`${CARD} p-8 text-center text-sm text-slate-600`} aria-label="Back Office KPI">
        Back Office KPI is available to Admin HQ only.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 sm:gap-6 apple-tab-panel" aria-label="Back Office KPI" data-bo-kpi>
      {/* header */}
      <section className="relative overflow-hidden rounded-3xl p-6 sm:p-8 border shadow-sm bg-slate-100 border-slate-200/90 text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-3xl">
            <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-medium tracking-tight flex items-center gap-3 text-slate-900 leading-tight">
              <Briefcase className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 text-[#002F4A]" aria-hidden />
              <span>Back Office KPI <span className="text-slate-500 font-normal text-xl sm:text-2xl">· Head Office daily tasks</span></span>
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600">
              Record the daily work of Head Office (HO Support) staff. Every task counts in KPI Performance, both points and task count, the same as a Merchant Visit app task.
            </p>
          </div>
          <div className="flex items-center flex-wrap gap-2.5 shrink-0">
            <button type="button" onClick={() => void load()} disabled={loading} aria-label="Refresh Back Office KPI"
              className="group inline-flex items-center gap-2 px-4 py-2 rounded-xl font-semibold text-xs sm:text-sm border shadow-2xs cursor-pointer bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] border-[#c3e0da] disabled:opacity-60 disabled:cursor-wait">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />{loading ? 'Refreshing…' : 'Refresh'}
            </button>
            <button type="button" onClick={exportCsv} disabled={!filtered.length}
              className="btn btn-secondary px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50">
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" aria-hidden />Export CSV
            </button>
          </div>
        </div>
      </section>

      {err && (
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 text-rose-800 p-3.5 flex items-center gap-2 text-xs font-semibold">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />{err}
        </div>
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" data-bo-cards>
        <StatCard label="Points this month" value={num(stats.mPts)} sub={delta(stats.mPts, stats.pPts)} icon={Trophy} tone="bg-amber-50 text-amber-600" />
        <StatCard label="Tasks this month" value={num(stats.mQty)} sub={delta(stats.mQty, stats.pQty)} icon={ListChecks} tone="bg-sky-50 text-sky-700" />
        <StatCard label="Updated today" value={`${stats.todayStaff} / ${staff.length}`} sub={`${num(stats.tQty)} task${stats.tQty === 1 ? '' : 's'} recorded today`} icon={Users} tone="bg-violet-50 text-violet-600" />
        <StatCard label="HO tasks" value={String(activeTasks.length)} sub={`${tasks.length - activeTasks.length} turned off · ${stats.monthStaff} staff with tasks this month`} icon={Briefcase} tone="bg-emerald-50 text-emerald-700" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* daily entry */}
        <section ref={formRef} className={`${CARD} xl:col-span-5 p-5 sm:p-6 scroll-mt-4`} data-bo-form>
          <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><CalendarDays className="w-4 h-4 text-[#1e5b88]" aria-hidden />Daily entry</h2>
          <p className="text-[12px] text-slate-500 mt-0.5">Choose the staff member and the date, enter how many of each task, then save.</p>

          {loading && !tasks.length && !err ? (
            <div className="py-10 flex items-center justify-center text-xs text-slate-500 gap-2"><Loader2 className="w-4 h-4 animate-spin" />Loading…</div>
          ) : staff.length === 0 ? (
            <p className="mt-4 text-[13px] text-slate-600">No HO Support staff yet. Set the KPI role “HO Support” in Staff Directory → Merchant Visit Staff.</p>
          ) : activeTasks.length === 0 ? (
            <p className="mt-4 text-[13px] text-slate-600">No HO task yet. Add the first task and its points in “HO tasks &amp; points” below.</p>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-[12px] font-medium text-slate-600">Staff
                  <select className={INPUT} value={staffId} onChange={(e) => setStaffId(e.target.value)} data-bo-staff>
                    <option value="">Choose staff…</option>
                    {staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name} ({s.staffId})</option>)}
                  </select>
                </label>
                <label className="text-[12px] font-medium text-slate-600">Date
                  <input type="date" className={INPUT} value={day} min={addDaysYmd(today, -31)} max={today}
                    onChange={(e) => setDay(e.target.value)} data-bo-date />
                </label>
              </div>
              {!dayOk && <p className="mt-1.5 text-[11.5px] text-amber-700">Date: today or up to 31 days back.</p>}

              <div className="mt-4 rounded-2xl border border-slate-200 divide-y divide-slate-100" data-bo-tasks>
                {activeTasks.map((t) => {
                  const v = qtys[t.code] || 0;
                  return (
                    <div key={t.code} className={`flex items-center gap-3 px-3.5 py-2.5 ${v ? 'bg-[#f3f8fc]' : ''}`} data-bo-task={t.code}>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium text-slate-900 truncate">{t.name}</div>
                        <div className="text-[11px] text-slate-500">{num(t.points)} pt each{v ? ` · ${num(v * t.points)} pts` : ''}</div>
                      </div>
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
                  Already recorded on {fmtDay(day)}: {alreadyThatDay.map((e) => `${e.task} × ${e.qty}`).join(', ')}. New tasks are added to these.
                </p>
              )}

              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="text-[12.5px] text-slate-600" data-bo-total>
                  {formTotal.qty ? <><b className="text-slate-900 tabular-nums">{num(formTotal.qty)}</b> task{formTotal.qty === 1 ? '' : 's'} · <b className="text-slate-900 tabular-nums">{num(formTotal.pts)}</b> pts</> : 'No task entered'}
                </span>
                <button type="button" onClick={() => void saveDaily()} disabled={!canSave} data-bo-save
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-semibold bg-[#002F4A] text-white hover:bg-[#0F5078] disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Save daily tasks
                </button>
              </div>
            </>
          )}
        </section>

        {/* staff summary */}
        <section className={`${CARD} xl:col-span-7 p-5 sm:p-6 min-w-0`} data-bo-summary>
          <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><Users className="w-4 h-4 text-[#1e5b88]" aria-hidden />HO staff · this month</h2>
          <p className="text-[12px] text-slate-500 mt-0.5">Tap a staff member to record their tasks.</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-[12.5px] border-collapse">
              <thead>
                <tr className="text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="py-2 pr-3">Staff</th><th className="py-2 pr-3 text-right">Today</th><th className="py-2 pr-3 text-right">Tasks (month)</th>
                  <th className="py-2 pr-3 text-right">Points (month)</th><th className="py-2">Last entry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.map((r) => (
                  <tr key={r.staffId} onClick={() => r.ho && pickStaff(r.staffId)} data-bo-sum={r.staffId}
                    className={`${r.ho ? 'cursor-pointer hover:bg-slate-50' : ''} ${staffId === r.staffId ? 'bg-[#f3f8fc]' : ''}`}>
                    <td className="py-2 pr-3">
                      <span className="text-slate-900 font-medium">{r.name}</span> <span className="text-slate-400 tabular-nums">({r.staffId})</span>
                      {!r.ho && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200">no longer HO Support</span>}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.tQty ? num(r.tQty) : <span className="text-rose-500" title="No task recorded today">0</span>}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{num(r.mQty)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums font-semibold text-slate-900">{num(r.mPts)}</td>
                    <td className="py-2 text-slate-500 whitespace-nowrap">{r.last ? fmtDay(r.last) : '—'}</td>
                  </tr>
                ))}
                {!summary.length && !loading && (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-500">No HO Support staff.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* entries */}
      <section className={`${CARD} p-5 sm:p-6 min-w-0`} data-bo-entries>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><ListChecks className="w-4 h-4 text-[#1e5b88]" aria-hidden />Recorded tasks</h2>
            <p className="text-[12px] text-slate-500 mt-0.5">
              {filtered.length} entr{filtered.length === 1 ? 'y' : 'ies'} · {num(filteredTotals.qty)} tasks · {num(filteredTotals.pts)} pts. Entries older than 31 days are kept, but they can no longer be added.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Period"
              className="px-3 py-2 text-[12.5px] rounded-xl border border-slate-200 bg-white text-slate-800">
              {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
            <select value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)} aria-label="Staff"
              className="px-3 py-2 text-[12.5px] rounded-xl border border-slate-200 bg-white text-slate-800 max-w-[220px]">
              <option value="">All staff</option>
              {summary.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}
            </select>
            <label className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search task, note…" aria-label="Search recorded tasks"
                className="pl-8 pr-3 py-2 text-[12.5px] rounded-xl border border-slate-200 bg-white w-[200px] outline-none focus:border-[#1e5b88]" />
            </label>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[12.5px] border-collapse">
            <thead>
              <tr className="text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Staff</th><th className="py-2 pr-3">Task</th>
                <th className="py-2 pr-3 text-right">Qty</th><th className="py-2 pr-3 text-right">Points</th>
                <th className="py-2 pr-3">Note</th><th className="py-2 pr-3">Recorded by</th><th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.slice(0, shown).map((e) => (
                <tr key={e.batch} data-bo-entry={e.batch}>
                  <td className="py-2 pr-3 tabular-nums text-slate-600 whitespace-nowrap">{fmtDay(e.day)}</td>
                  <td className="py-2 pr-3 text-slate-900">{e.staffName} <span className="text-slate-400 tabular-nums">({e.staffId})</span></td>
                  <td className="py-2 pr-3 text-slate-700">{e.task}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{e.qty}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{pointsOf.has(e.code) ? num(ptsOf(e)) : '—'}</td>
                  <td className="py-2 pr-3 text-slate-500 max-w-[240px] truncate" title={e.note}>{e.note || '—'}</td>
                  <td className="py-2 pr-3 text-slate-500 whitespace-nowrap">{e.recordedBy}</td>
                  <td className="py-2 text-right">
                    <button type="button" onClick={() => void remove(e)} disabled={delBusy === e.batch} aria-label={`Delete ${e.task} of ${e.staffName}`}
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer disabled:cursor-wait">
                      {delBusy === e.batch ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr><td colSpan={8} className="py-8 text-center text-slate-500">{loading ? 'Loading…' : 'No task recorded in this period.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > shown && (
          <button type="button" onClick={() => setShown((n) => n + ROWS_STEP)}
            className="mt-3 text-xs font-semibold text-[#1e5b88] hover:underline cursor-pointer">Show {Math.min(ROWS_STEP, filtered.length - shown)} more</button>
        )}
      </section>

      {/* HO tasks & points */}
      <section className={`${CARD} overflow-hidden`} data-bo-manage>
        <button type="button" onClick={() => setManage((m) => !m)} aria-expanded={manage}
          className="w-full px-5 sm:px-6 py-4 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-50/70">
          <span className="min-w-0">
            <span className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><Trophy className="w-4 h-4 text-[#1e5b88]" aria-hidden />HO tasks &amp; points ({tasks.length})</span>
            <span className="block text-[12px] text-slate-500 mt-0.5">The task list for the daily entry. Points apply to every entry, past and new.</span>
          </span>
          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${manage ? 'rotate-180' : ''}`} aria-hidden />
        </button>
        {manage && (
          <div className="px-5 sm:px-6 pb-5 border-t border-slate-100 pt-3 space-y-2">
            {tasks.map((t) => {
              const v = taskEdits[t.code] ?? String(t.points);
              const p = Number(v);
              const dirty = v !== String(t.points) && v.trim() !== '' && Number.isFinite(p) && p >= 0;
              return (
                <div key={t.code} className="flex flex-wrap items-center gap-2 text-[12.5px]" data-bo-task-row={t.code}>
                  <span className={`flex-1 min-w-[160px] ${t.active ? 'text-slate-800' : 'text-slate-400 line-through'}`}>{t.name}
                    <span className="ml-1.5 text-[10px] text-slate-400 font-mono">{t.code}</span></span>
                  <input type="number" min={0} step={0.5} value={v} aria-label={`Points of ${t.name}`}
                    onChange={(e) => setTaskEdits((m) => ({ ...m, [t.code]: e.target.value }))}
                    className="w-20 px-2 py-1.5 rounded-lg border border-slate-200 text-right tabular-nums" />
                  <span className="text-slate-400">pt</span>
                  <button type="button" disabled={!dirty || taskBusy === t.code} onClick={() => void saveTask({ code: t.code, name: t.name, points: p, active: t.active })}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer" aria-label={`Save points of ${t.name}`}>
                    {taskBusy === t.code ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  </button>
                  <button type="button" disabled={taskBusy === t.code} onClick={() => void saveTask({ code: t.code, name: t.name, points: t.points, active: !t.active })}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11.5px] text-slate-600 hover:bg-slate-50 cursor-pointer">
                    {t.active ? 'Turn off' : 'Turn on'}
                  </button>
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 text-[12.5px]" data-bo-new-task>
              <input type="text" maxLength={60} value={newTask.name} placeholder="New task, e.g. Stock count"
                onChange={(e) => setNewTask({ ...newTask, name: e.target.value })}
                className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border border-slate-200" aria-label="New HO task name" />
              <input type="number" min={0} step={0.5} value={newTask.points} aria-label="Points of the new HO task"
                onChange={(e) => setNewTask({ ...newTask, points: e.target.value })}
                className="w-20 px-2 py-2 rounded-xl border border-slate-200 text-right tabular-nums" />
              <span className="text-slate-400">pt</span>
              <button type="button" disabled={!newCode || newDup || newTask.points.trim() === '' || !Number.isFinite(newPts) || newPts < 0 || taskBusy === 'new'}
                onClick={() => void saveTask({ name: newTask.name.trim(), points: newPts, active: true })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-semibold bg-[#eaf4f2] text-[#1d5c55] border border-[#c3e0da] hover:bg-[#d5eae6] disabled:opacity-50 cursor-pointer">
                {taskBusy === 'new' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}Add task
              </button>
              {newDup && <span className="text-amber-700 text-[11.5px]">This task already exists.</span>}
            </div>
            <p className="text-[11px] text-slate-500">Regional points can be set in Settings → KPI Points &amp; Rules (category Other).</p>
          </div>
        )}
      </section>
    </div>
  );
};
