/**
 * (4 Dec 2026, 4.14) Sidebar -> My Daily KPI: EVERY portal user (Super Admin, Admin, Branch) records their own daily
 * KPI tasks here with their own sign-in (back office staff do not use the Merchant Visit app; field staff use the app).
 *   - one view only: the signed-in user's own tasks, today or up to 7 days back; they see and can delete only their own
 *     entries of the last 7 days. Nobody records, sees or deletes for someone else here.
 *   (decided and checked on the server: SQL 20261204_03_my_daily_kpi_all_users.sql)
 *   - the tasks and their points: only Super Admin, in Settings -> KPI Points & Rules ("Back Office task", code MV_HO_<NAME>)
 *   - the results (points, task count, targets, ranking): KPI Performance
 * Each entry is saved as Merchant Visit task(s) of that staff member, so KPI Performance counts it like an app task.
 * (5 Dec 2026) My KPI points: today, each of the last days and this month, with the targets - the SAME figures as
 * KPI Performance (its KPI summary, read with the user's own sign-in; points of every task: app tasks and these).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3, Briefcase, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, FileSpreadsheet, ListChecks, Loader2, Minus, Plus, RefreshCw, Save,
  Search, Settings, Trash2, Trophy, AlertTriangle, Target,
} from 'lucide-react';
import { addHoEntry, deleteHoEntry, fetchHoEntries, fetchHoSetup, HO_SQL3_MSG, HO_REGION_LABEL, hoTaskRegion, type HoEntry, type HoMe, type HoTask } from '../services/hoSupportService';
import { todayPP, addDaysYmd } from '../utils/time';
import { getMonthWorkDaysSummary } from '../utils/cambodiaHolidays';
import { downloadCsv } from '../utils/exportCsv';
import { UserRole } from '../types';
import { fetchKpiSummary, kpiPeriodRange, computeKpiPoints, kpiRegionalRuleMap, type KpiDashboardData, type KpiPointRule } from '../services/kpiService';

const normId = (v: string) => String(v || '').trim().toLowerCase();
const pct = (v: number, t: number) => (t > 0 ? Math.round((v / t) * 100) : 0);

const LOAD_DAYS = 31;                                   // own entries of the last 31 days
const MAX_QTY = 50;
const ROWS_STEP = 100;

const fmtDay = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const fmtMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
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
  const [entries, setEntries] = useState<HoEntry[]>([]);
  // (4 Dec 2026) the signed-in portal user: records only their own KPI. Checked again on the server.
  const [me, setMe] = useState<HoMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  // (5 Dec 2026) my KPI points: the KPI summary of this month (also holds the day-by-day points of the last months)
  const [kpi, setKpi] = useState<KpiDashboardData | null>(null);
  const [kpiBusy, setKpiBusy] = useState(false);
  const [kpiErr, setKpiErr] = useState('');
  const [kpiAt, setKpiAt] = useState<number>(0);

  // daily entry
  const [day, setDay] = useState(today);
  const [staffId, setStaffId] = useState('');
  const [qtys, setQtys] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  // recorded tasks
  const [range, setRange] = useState<Range>('7');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(ROWS_STEP);
  const [delBusy, setDelBusy] = useState<string | null>(null);
  const [monthlyYear, setMonthlyYear] = useState<string>(() => today.slice(0, 4));

  const loadKpi = useCallback(async (force = false) => {
    setKpiBusy(true);
    try {
      const r = kpiPeriodRange('MONTH');
      setKpi(await fetchKpiSummary(r.from, r.to, force));
      setKpiErr('');
      setKpiAt(Date.now());
    } catch (x) {
      setKpiErr(x instanceof Error ? x.message : String(x));
    } finally {
      setKpiBusy(false);
    }
  }, []);
  useEffect(() => { void loadKpi(); }, [loadKpi]);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [s, e] = await Promise.all([fetchHoSetup(), fetchHoEntries(LOAD_DAYS)]);
      setTasks(s.tasks);
      setEntries(e);
      setMe(s.me);
      if (s.me) setStaffId(s.me.staffId);                           // always themselves
      else setErr(HO_SQL3_MSG);
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);                       // who may use it: decided by the server

  const selfMode = !!me;                                          // every portal user, for themselves only
  const backDays = me ? me.days : 7;
  const starting = !me && loading;                                // first load: who is signed in is not known yet

  // (5 Dec 2026) Phnom Penh and Regional Back Office tasks are kept apart: only the tasks of my user type
  const myRegion = me?.region || 'PP';
  const activeTasks = useMemo(() => tasks.filter((t) => t.active && hoTaskRegion(t.code) === myRegion), [tasks, myRegion]);

  // HO staff: their own last 7 days (tap a day to record for it)
  const myDays = useMemo(() => {
    const out: Array<{ day: string; qty: number }> = [];
    for (let i = 0; i <= Math.min(backDays, 7); i++) {
      const d = addDaysYmd(today, -i);
      out.push({ day: d, qty: entries.filter((e) => e.day === d && e.staffId === staffId).reduce((n, e) => n + e.qty, 0) });
    }
    return out;
  }, [entries, staffId, today, backDays]);
  // ── (5 Dec 2026) my KPI points: as KPI Performance works them out ──
  const ruleMap = useMemo(() => {
    const m = new Map<string, KpiPointRule>();
    (kpi?.rules || []).forEach((r) => m.set(r.code, r));
    return myRegion === 'REG' ? kpiRegionalRuleMap(m) : m;          // (5 Dec 2026) a Regional user: the Regional points of shared tasks
  }, [kpi, myRegion]);
  const taskPts = useCallback((code: string) => {
    const r = ruleMap.get(code);
    if (r) return r.active ? r.points : 0;
    return tasks.find((t) => t.code === code)?.points || 0;
  }, [ruleMap, tasks]);
  const myKey = normId(me?.staffId || '');
  const dayPts = useMemo(() => {
    const m = new Map<string, { pts: number; tasks: number }>();
    if (!myKey) return m;
    (kpi?.dailyStaff || []).forEach((d) => {
      if (normId(d.staffId) !== myKey) return;
      const o = m.get(d.day) || { pts: 0, tasks: 0 };
      o.pts += Number(d.totalPts) || 0;
      o.tasks += Number(d.totalTasks) || 0;
      m.set(d.day, o);
    });
    return m;
  }, [kpi, myKey]);
  const monthPts = useMemo(() => {
    const row = myKey ? (kpi?.staff || []).find((x) => normId(x.staffId) === myKey) : undefined;
    if (!row) return { pts: 0, tasks: 0 };
    const c = computeKpiPoints(row, ruleMap, { splitBooth: true });
    return { pts: c.totalPoints, tasks: c.totalTasks };
  }, [kpi, myKey, ruleMap]);
  const todayPts = dayPts.get(today) || { pts: 0, tasks: 0 };
  const dailyTarget = Number(kpi?.targets?.staffDailyTarget) || 0;
  const monthlyTarget = Number(kpi?.targets?.staffMonthlyTarget) || 0;
  const availableMonthlyYears = useMemo(() => {
    const yrs = new Set<string>([today.slice(0, 4)]);
    (kpi?.monthlyStaff || []).forEach((r) => {
      if (r.month && /^\d{4}-/.test(r.month)) yrs.add(r.month.slice(0, 4));
    });
    (kpi?.monthly || []).forEach((m) => {
      if (m.period && /^\d{4}-/.test(m.period)) yrs.add(m.period.slice(0, 4));
    });
    return Array.from(yrs).sort((a, b) => a.localeCompare(b));
  }, [today, kpi]);

  const monthlyAchievement = useMemo(() => {
    const curYm = today.slice(0, 7);
    const yrNum = Number(monthlyYear) || Number(today.slice(0, 4));
    const excludeHolidays = kpi?.targets?.excludeHolidays !== false;
    const byMonth = new Map<string, { pts: number; tasks: number }>();
    if (myKey) {
      (kpi?.monthlyStaff || []).forEach((r) => {
        if (normId(r.staffId) !== myKey || !r.month) return;
        const c = computeKpiPoints(r, ruleMap, { splitBooth: true });
        const prev = byMonth.get(r.month) || { pts: 0, tasks: 0 };
        prev.pts += c.totalPoints;
        prev.tasks += c.totalTasks;
        byMonth.set(r.month, prev);
      });
    }
    const rows = Array.from({ length: 12 }, (_, idx) => {
      const m = idx + 1;
      const ym = `${yrNum}-${String(m).padStart(2, '0')}`;
      const summary = getMonthWorkDaysSummary(yrNum, m);
      const workDays = excludeHolidays ? summary.workDays : summary.workDays + summary.weekdayHolidays;
      const target = dailyTarget > 0 ? Math.round(dailyTarget * (workDays || kpi?.targets?.workDaysInMonth || 21)) : monthlyTarget;
      const isCurrent = ym === curYm;
      const isFuture = ym > curYm;
      const val = isCurrent ? monthPts : (byMonth.get(ym) || { pts: 0, tasks: 0 });
      const achievementPct = pct(val.pts, target);
      return { month: ym, label: fmtMonth(ym), isCurrent, isFuture, tasks: val.tasks, pts: val.pts, target, pct: achievementPct };
    });
    const elapsedRows = rows.filter((r) => !r.isFuture);
    const totalTasks = elapsedRows.reduce((s, r) => s + r.tasks, 0);
    const totalPts = elapsedRows.reduce((s, r) => s + r.pts, 0);
    const totalTarget = elapsedRows.reduce((s, r) => s + r.target, 0);
    return { year: String(yrNum), rows, totalTasks, totalPts, totalTarget, totalPct: pct(totalPts, totalTarget) };
  }, [today, monthlyYear, kpi, myKey, ruleMap, dailyTarget, monthlyTarget, monthPts]);

  const canDelete = (e: HoEntry) => selfMode && e.staffId === me?.staffId && e.day >= addDaysYmd(today, -backDays);

  // ── daily entry ──
  const formQty = useMemo(() => activeTasks.reduce((s, t) => s + (qtys[t.code] || 0), 0), [activeTasks, qtys]);
  const formPts = useMemo(() => activeTasks.reduce((s, t) => s + (qtys[t.code] || 0) * taskPts(t.code), 0), [activeTasks, qtys, taskPts]);
  const alreadyThatDay = useMemo(() => entries.filter((e) => e.staffId === staffId && e.day === day), [entries, staffId, day]);
  const setQty = (code: string, v: number) => setQtys((m) => ({ ...m, [code]: Math.max(0, Math.min(MAX_QTY, Math.round(Number.isFinite(v) ? v : 0))) }));
  const dayOk = !!day && day <= today && day >= addDaysYmd(today, -backDays);
  const canSave = selfMode && !!staffId && dayOk && formQty > 0 && !saving;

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
    if (done.length) void loadKpi(true);                               // my points follow at once
    if (done.length) triggerToast(`Saved (${fmtDay(day)}): ${done.length} task${done.length === 1 ? '' : 's'}. KPI Performance updated.`);
    if (failed.length) triggerToast(`Not saved: ${failed.join(' · ')}`);
    setSaving(false);
  };

  // ── recorded tasks ──
  const filtered = useMemo(() => {
    const from = range === 'today' ? today : range === '7' ? addDaysYmd(today, -6) : '';
    const s = q.trim().toLowerCase();
    return entries.filter((e) => (!from || e.day >= from)
      && e.staffId === me?.staffId
      && (!s || `${e.staffName} ${e.staffId} ${e.task} ${e.note} ${e.recordedBy}`.toLowerCase().includes(s)));
  }, [entries, range, q, today, me]);
  useEffect(() => { setShown(ROWS_STEP); }, [range, q]);
  const filteredQty = useMemo(() => filtered.reduce((s, e) => s + e.qty, 0), [filtered]);
  const filteredPts = useMemo(() => filtered.reduce((s, e) => s + e.qty * taskPts(e.code), 0), [filtered, taskPts]);

  const remove = async (e: HoEntry) => {
    if (!window.confirm(`Delete ${e.task} × ${e.qty} of ${e.staffName} (${fmtDay(e.day)})?\n\nIt is removed from KPI Performance.`)) return;
    setDelBusy(e.batch);
    try {
      await deleteHoEntry(e.batch);
      setEntries((list) => list.filter((x) => x.batch !== e.batch));
      void loadKpi(true);
      triggerToast('Entry deleted. KPI Performance updated.');
    } catch (x) {
      triggerToast(`Not deleted: ${x instanceof Error ? x.message : String(x)}`);
    } finally {
      setDelBusy(null);
    }
  };

  const exportCsv = () => {
    downloadCsv(`back-office-kpi-${today}`, ['Date', 'Staff ID', 'Staff', 'Task', 'Qty', 'Points', 'Note', 'Recorded by'],
      filtered.map((e) => [e.day, e.staffId, e.staffName, e.task, e.qty, num(e.qty * taskPts(e.code)), e.note, e.recordedBy]));
  };

  return (
    <div className="flex flex-col gap-5 sm:gap-6 apple-tab-panel" aria-label="My Daily KPI" data-bo-kpi>
      {/* header */}
      <section className="relative overflow-hidden rounded-3xl p-6 sm:p-8 border shadow-sm bg-slate-100 border-slate-200/90 text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-3xl">
            <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-medium tracking-tight flex items-center gap-3 text-slate-900 leading-tight">
              <Briefcase className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 text-[#002F4A]" aria-hidden />
              <span>My Daily KPI{selfMode && <span className="text-slate-500 font-normal text-xl sm:text-2xl"> · {me!.name}</span>}</span>
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600" data-bo-intro>
              Log your daily KPI tasks (today or up to {backDays} days back). Results sync to KPI Performance.
            </p>
            {selfMode && (
              <p className="text-[12.5px] text-slate-600" data-bo-region={myRegion}>
                <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold mr-1.5 ${myRegion === 'REG' ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-sky-50 text-sky-800 border-sky-200'}`}>{HO_REGION_LABEL[myRegion]}</span>
                Your user type: you see the {HO_REGION_LABEL[myRegion]} Back Office tasks only.
              </p>
            )}
          </div>
          <div className="flex items-center flex-wrap gap-2.5 shrink-0">
            <button type="button" onClick={() => { void load(); void loadKpi(true); }} disabled={loading} aria-label="Refresh My Daily KPI"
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

      {me && !me.inKpi && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 text-amber-900 p-3.5 flex items-start gap-2 text-xs font-semibold" data-bo-not-kpi>
          <AlertTriangle className="w-4 h-4 shrink-0 mt-px" aria-hidden />
          <span>Your Staff ID ({me.staffId}) is not in the KPI staff list yet, so your tasks do not show in KPI Performance. Ask Admin HQ to add you (Staff Directory → KPI role).</span>
        </div>
      )}

      {selfMode && (
        <section className={`${CARD} p-5 sm:p-6`} data-bo-points aria-label="My KPI points">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><Trophy className="w-4 h-4 text-amber-600" aria-hidden />My KPI points</h2>
            <span className="text-[11.5px] text-slate-500" data-bo-points-note>
              {kpiBusy && !kpi ? 'Loading…' : kpiErr && !kpi ? 'Points could not be read now – tap Refresh.' : <>All your KPI tasks (app and portal) · same figures as KPI Performance{kpiAt ? ` · ${new Date(kpiAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}{kpiBusy ? ' · updating…' : ''}</>}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { id: 'today', label: 'Today', v: todayPts, t: dailyTarget, tl: 'Daily target' },
              { id: 'month', label: 'This month', v: monthPts, t: monthlyTarget, tl: 'Monthly target' },
            ].map((x) => {
              const p = pct(x.v.pts, x.t);
              return (
                <div key={x.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4" data-bo-pts={x.id}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[12px] font-semibold uppercase tracking-wider text-slate-500">{x.label}</span>
                    <span className="text-[11.5px] text-slate-500 tabular-nums">{num(x.v.tasks)} task{x.v.tasks === 1 ? '' : 's'}</span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-[28px] leading-none font-semibold text-slate-900 tabular-nums" data-bo-pts-value>{num(x.v.pts)}</span>
                    <span className="text-[13px] text-slate-500">pts</span>
                  </div>
                  {x.t > 0 ? (
                    <>
                      <div className="mt-3 h-2 rounded-full bg-slate-200 overflow-hidden" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100} aria-label={`${x.label}: ${p}% of the ${x.tl.toLowerCase()}`}>
                        <div className={`h-full rounded-full ${p >= 100 ? 'bg-emerald-500' : p >= 70 ? 'bg-[#1e5b88]' : 'bg-amber-500'}`} style={{ width: `${Math.min(100, p)}%` }} />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11.5px] text-slate-600">
                        <span className="inline-flex items-center gap-1"><Target className="w-3 h-3" aria-hidden />{x.tl}: {num(x.t)} pts</span>
                        <span className={`font-semibold tabular-nums ${p >= 100 ? 'text-emerald-700' : 'text-slate-700'}`} data-bo-pts-pct>{p}%</span>
                      </div>
                    </>
                  ) : <p className="mt-3 text-[11.5px] text-slate-500">No target set.</p>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {selfMode && (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* daily entry */}
        <section ref={formRef} className={`${CARD} xl:col-span-7 p-5 sm:p-6 scroll-mt-4`} data-bo-form>
          <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><CalendarDays className="w-4 h-4 text-[#1e5b88]" aria-hidden />Daily entry</h2>
          <p className="text-[12px] text-slate-500 mt-0.5">Choose the date, enter how many of each task, then save.</p>

          {loading && !tasks.length && !err ? (
            <div className="py-10 flex items-center justify-center text-xs text-slate-500 gap-2"><Loader2 className="w-4 h-4 animate-spin" />Loading…</div>
          ) : err && !tasks.length ? (
            <p className="mt-4 text-[13px] text-slate-600">My Daily KPI could not be opened (see the message above).</p>
          ) : activeTasks.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[13px] text-amber-900" data-bo-no-tasks>
              <p className="font-semibold">No {HO_REGION_LABEL[myRegion]} Back Office task to record yet.</p>
              <p className="mt-1">
                {role === 'SUPER_ADMIN' ? 'Add them' : 'Super Admin adds them'} in Settings → KPI Points &amp; Rules → <b>Add KPI Task</b>, with <b>Back Office task</b> ticked, on the <b>{HO_REGION_LABEL[myRegion]}</b> tab (name, category and points).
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
                <div className="text-[12px] font-medium text-slate-600">Staff
                  <div className={`${INPUT} bg-slate-50 text-slate-700`} data-bo-self>{me!.name} ({me!.staffId})</div>
                </div>
                <label className="text-[12px] font-medium text-slate-600">Date
                  <input type="date" className={INPUT} value={day} min={addDaysYmd(today, -backDays)} max={today}
                    onChange={(e) => setDay(e.target.value)} data-bo-date />
                </label>
              </div>
              {!dayOk && <p className="mt-1.5 text-[11.5px] text-amber-700">Date: today or up to {backDays} days back.</p>}

              <div className="mt-4 rounded-2xl border border-slate-200 divide-y divide-slate-100" data-bo-tasks>
                {activeTasks.map((t, idx) => {
                  const v = qtys[t.code] || 0;
                  return (
                    <div key={t.code} className={`flex items-center gap-3 px-3.5 py-2.5 ${v ? 'bg-[#f3f8fc]' : ''}`} data-bo-task={t.code}>
                      <span className="w-6 text-right text-xs font-medium text-slate-400 tabular-nums shrink-0">{idx + 1}</span>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium text-slate-900 truncate">{t.name}</div>
                        <div className="text-[11px] text-slate-500 tabular-nums" data-bo-task-pts>{num(taskPts(t.code))} pts each{v ? ` · ${num(v * taskPts(t.code))} pts` : ''}</div>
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
                  Already recorded on {fmtDay(day)}: {[...alreadyThatDay.reduce((m, e) => m.set(e.task, (m.get(e.task) || 0) + e.qty), new Map<string, number>())].map(([t, n]) => `${t} × ${n}`).join(', ')}. New tasks are added to these.
                </p>
              )}

              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="text-[12.5px] text-slate-600" data-bo-total>
                  {formQty ? <><b className="text-slate-900 tabular-nums">{num(formQty)}</b> task{formQty === 1 ? '' : 's'} to save · <b className="text-slate-900 tabular-nums" data-bo-form-pts>{num(formPts)}</b> pts</> : 'No task entered'}
                </span>
                <button type="button" onClick={() => void saveDaily()} disabled={!canSave} data-bo-save
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-semibold bg-[#002F4A] text-white hover:bg-[#0F5078] disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Save daily tasks
                </button>
              </div>
            </>
          )}
        </section>

        {/* Right column: My last days + Monthly KPI Achievement */}
        <div className="xl:col-span-5 flex flex-col gap-5 min-w-0">
          <section className={`${CARD} p-5 sm:p-6 min-w-0`} data-bo-mydays>
            <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><CalendarDays className="w-4 h-4 text-[#1e5b88]" aria-hidden />My last days</h2>
            <p className="text-[12px] text-slate-500 mt-0.5">Points of each day (all your KPI tasks). Tap a day to record or add tasks for it.</p>
            <ul className="mt-3 divide-y divide-slate-100">
              {myDays.map((d) => (
                <li key={d.day}>
                  <button type="button" onClick={() => { setDay(d.day); formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} data-bo-myday={d.day}
                    className={`w-full flex items-center gap-2.5 py-2 px-1.5 text-left rounded-lg cursor-pointer hover:bg-slate-50 ${day === d.day ? 'bg-[#f3f8fc]' : ''}`}>
                    {d.qty > 0 || (dayPts.get(d.day)?.pts || 0) > 0
                      ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-label="Recorded" />
                      : <CircleDashed className="w-4 h-4 text-slate-400 shrink-0" aria-label="Nothing recorded" />}
                    <span className="flex-1 text-[13px] text-slate-900">{d.day === today ? 'Today' : fmtDay(d.day)}</span>
                    {(() => {
                      const dp = dayPts.get(d.day);
                      const pts = dp?.pts || 0, n = Math.max(dp?.tasks || 0, d.qty);
                      return (
                        <span className={`text-[12px] tabular-nums ${pts > 0 || n > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'}`} data-bo-myday-pts>
                          {pts > 0 || n > 0 ? `${num(pts)} pts · ${num(n)} task${n === 1 ? '' : 's'}` : 'Nothing yet'}
                        </span>
                      );
                    })()}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className={`${CARD} p-5 sm:p-6 min-w-0`} data-bo-monthly aria-label="Monthly KPI Achievement">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#1e5b88]" aria-hidden />Monthly KPI Achievement
              </h2>
              {availableMonthlyYears.length > 1 ? (
                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 text-[11.5px] font-semibold text-slate-700">
                  <button
                    type="button"
                    aria-label="Previous year"
                    disabled={availableMonthlyYears.indexOf(monthlyYear) <= 0}
                    onClick={() => {
                      const idx = availableMonthlyYears.indexOf(monthlyYear);
                      if (idx > 0) setMonthlyYear(availableMonthlyYears[idx - 1]);
                    }}
                    className="p-0.5 rounded hover:bg-slate-200/70 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1.5 tabular-nums">Jan – Dec {monthlyAchievement.year}</span>
                  <button
                    type="button"
                    aria-label="Next year"
                    disabled={availableMonthlyYears.indexOf(monthlyYear) >= availableMonthlyYears.length - 1}
                    onClick={() => {
                      const idx = availableMonthlyYears.indexOf(monthlyYear);
                      if (idx >= 0 && idx < availableMonthlyYears.length - 1) setMonthlyYear(availableMonthlyYears[idx + 1]);
                    }}
                    className="p-0.5 rounded hover:bg-slate-200/70 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <span className="text-[11.5px] font-medium text-slate-500 tabular-nums">Jan – Dec {monthlyAchievement.year}</span>
              )}
            </div>
            <p className="text-[12px] text-slate-500 mt-0.5">All months ({monthlyAchievement.year}) — points vs. target across all your KPI tasks.</p>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-[12.5px] border-collapse">
                <thead>
                  <tr className="text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-2 font-semibold">Month</th>
                    <th className="py-2 px-2 text-right font-semibold">Tasks</th>
                    <th className="py-2 px-2 text-right font-semibold">Points</th>
                    <th className="py-2 px-2 text-right font-semibold">Target</th>
                    <th className="py-2 pl-2 text-right font-semibold">Achievement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthlyAchievement.rows.map((r) => (
                    <tr key={r.month} className={r.isCurrent ? 'bg-[#f3f8fc]/70' : r.isFuture ? 'opacity-50' : ''}>
                      <td className="py-2 pr-2 whitespace-nowrap font-medium text-slate-900">
                        <span>{r.label}</span>
                        {r.isCurrent && (
                          <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-100 text-[#1e5b88]">Now</span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums text-slate-600">{r.isFuture ? '—' : num(r.tasks)}</td>
                      <td className="py-2 px-2 text-right tabular-nums font-semibold text-slate-900">{r.isFuture ? '—' : num(r.pts)}</td>
                      <td className="py-2 px-2 text-right tabular-nums text-slate-500">{r.target > 0 ? num(r.target) : '—'}</td>
                      <td className="py-2 pl-2 text-right whitespace-nowrap">
                        {!r.isFuture && r.target > 0 ? (
                          <div className="inline-flex items-center justify-end gap-2">
                            <div className="hidden sm:block w-14 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${r.pct >= 100 ? 'bg-emerald-500' : r.pct >= 70 ? 'bg-[#1e5b88]' : r.pct > 0 ? 'bg-amber-500' : 'bg-slate-300'}`}
                                style={{ width: `${Math.min(100, r.pct)}%` }}
                              />
                            </div>
                            <span className={`inline-flex items-center justify-end min-w-[40px] text-[12px] font-semibold tabular-nums ${
                              r.pct >= 100 ? 'text-emerald-700' : r.pct >= 70 ? 'text-[#1e5b88]' : r.pct > 0 ? 'text-amber-700' : 'text-slate-400'
                            }`}>
                              {r.pct}%
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50/80 font-semibold text-slate-900">
                    <td className="py-2.5 pr-2 text-[12px]">{monthlyAchievement.year} Total</td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-[12px]">{num(monthlyAchievement.totalTasks)}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-[12px]">{num(monthlyAchievement.totalPts)}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-[12px] text-slate-600">{monthlyAchievement.totalTarget > 0 ? num(monthlyAchievement.totalTarget) : '—'}</td>
                    <td className="py-2.5 pl-2 text-right tabular-nums text-[12px]">
                      {monthlyAchievement.totalTarget > 0 ? (
                        <span className={monthlyAchievement.totalPct >= 100 ? 'text-emerald-700' : monthlyAchievement.totalPct >= 70 ? 'text-[#1e5b88]' : 'text-slate-700'}>
                          {monthlyAchievement.totalPct}%
                        </span>
                      ) : '—'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        </div>

      </div>
      )}

      {starting && (
        <div className={`${CARD} py-12 flex items-center justify-center text-xs text-slate-500 gap-2`}><Loader2 className="w-4 h-4 animate-spin" />Loading…</div>
      )}

      {/* recorded tasks: to check and correct the input */}
      {selfMode && (
      <section className={`${CARD} p-5 sm:p-6 min-w-0`} data-bo-entries>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2"><ListChecks className="w-4 h-4 text-[#1e5b88]" aria-hidden />My recorded tasks</h2>
            <p className="text-[12px] text-slate-500 mt-0.5">{filtered.length} entr{filtered.length === 1 ? 'y' : 'ies'} · {num(filteredQty)} tasks · {num(filteredPts)} pts. A wrong entry: delete it and record it again (up to {backDays} days back; older entries are locked).</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Period"
              className="px-3 py-2 text-[12.5px] rounded-xl border border-slate-200 bg-white text-slate-800">
              {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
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
          <table className="w-full min-w-[560px] text-left text-[12.5px] border-collapse">
            <thead>
              <tr className="text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Task</th>
                <th className="py-2 pr-3 text-right">Qty</th><th className="py-2 pr-3 text-right">Points</th><th className="py-2 pr-3">Note</th><th className="py-2 pr-3">Recorded by</th><th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.slice(0, shown).map((e) => (
                <tr key={e.batch} data-bo-entry={e.batch}>
                  <td className="py-2 pr-3 tabular-nums text-slate-600 whitespace-nowrap">{fmtDay(e.day)}</td>
                  <td className="py-2 pr-3 text-slate-700">{e.task}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{e.qty}</td>
                  <td className="py-2 pr-3 text-right tabular-nums text-slate-700" data-bo-entry-pts>{num(e.qty * taskPts(e.code))}</td>
                  <td className="py-2 pr-3 text-slate-500 max-w-[260px] truncate" title={e.note}>{e.note || '—'}</td>
                  <td className="py-2 pr-3 text-slate-500 whitespace-nowrap">{e.recordedBy}</td>
                  <td className="py-2 text-right">
                    <button type="button" onClick={() => void remove(e)} disabled={delBusy === e.batch || !canDelete(e)} aria-label={`Delete ${e.task} of ${e.staffName}`}
                      title={canDelete(e) ? 'Delete' : `Older than ${backDays} days: locked`}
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
      )}
    </div>
  );
};
