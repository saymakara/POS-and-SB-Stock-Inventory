/**
 * (4 Dec 2026) KPI Performance -> HO Support tasks (Admin / Super Admin).
 * HO Support staff have no task in the Merchant Visit app: their work is recorded here, and it counts in KPI (points and
 * task count) exactly like a phone app task. The HO tasks and their points are KPI rules "MV_HO_..." (category Other),
 * added and changed here or in Settings -> KPI Points & Rules.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, ChevronDown, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import {
  addHoEntry, deleteHoEntry, fetchHoEntries, fetchHoSetup, hoTaskCode, saveHoTask,
  type HoEntry, type HoStaff, type HoTask,
} from '../services/hoSupportService';
import { todayPP, addDaysYmd } from '../utils/time';

const fmtDay = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');
const INPUT = 'w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-white outline-none focus:border-[#1e5b88] disabled:opacity-60';

export const HoSupportTasksCard: React.FC<{ triggerToast: (m: string) => void }> = ({ triggerToast }) => {
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<HoTask[]>([]);
  const [staff, setStaff] = useState<HoStaff[]>([]);
  const [entries, setEntries] = useState<HoEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const today = todayPP();
  const [form, setForm] = useState({ staffId: '', code: '', date: today, qty: '1', note: '' });
  const [busy, setBusy] = useState(false);
  const [delBusy, setDelBusy] = useState<string | null>(null);
  const [manage, setManage] = useState(false);
  const [newTask, setNewTask] = useState({ name: '', points: '1' });
  const [taskEdits, setTaskEdits] = useState<Record<string, string>>({});
  const [taskBusy, setTaskBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [s, e] = await Promise.all([fetchHoSetup(), fetchHoEntries(31)]);
      setTasks(s.tasks);
      setStaff(s.staff);
      setEntries(e);
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { if (open) void load(); }, [open, load]);

  const activeTasks = useMemo(() => tasks.filter((t) => t.active), [tasks]);
  const pointsOf = useMemo(() => new Map(tasks.map((t) => [t.code, t.points])), [tasks]);
  const qty = Number(form.qty);
  const canSave = !!form.staffId && !!form.code && Number.isInteger(qty) && qty >= 1 && qty <= 50 && !!form.date && !busy;

  const record = async () => {
    if (!canSave) return;
    setBusy(true);
    try {
      const r = await addHoEntry({ staffId: form.staffId, code: form.code, date: form.date, qty, note: form.note.trim() });
      const t = tasks.find((x) => x.code === form.code);
      const s = staff.find((x) => x.staffId === form.staffId);
      triggerToast(`Recorded: ${s?.name || form.staffId} · ${t?.name || form.code} × ${r.added}. KPI updated.`);
      setForm((f) => ({ ...f, qty: '1', note: '' }));
      setEntries(await fetchHoEntries(31));
    } catch (x) {
      triggerToast(`Not recorded: ${x instanceof Error ? x.message : String(x)}`);
    } finally {
      setBusy(false);
    }
  };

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
      triggerToast(`HO task saved: ${saved.name} · ${num(saved.points)} point${saved.points === 1 ? '' : 's'}${saved.active ? '' : ' (off)'}.`);
    } catch (x) {
      triggerToast(`Not saved: ${x instanceof Error ? x.message : String(x)}`);
    } finally {
      setTaskBusy(null);
    }
  };
  const newCode = hoTaskCode(newTask.name);
  const newPts = Number(newTask.points);
  const newDup = !!newCode && tasks.some((t) => t.code === newCode);

  return (
    <section className="rounded-3xl border border-slate-200 bg-white shadow-sm overflow-hidden" data-ho-tasks>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-50/70"
      >
        <span className="min-w-0">
          <span className="text-[14px] font-semibold text-slate-900 flex items-center gap-2">
            <Briefcase className="w-4 h-4 text-[#1e5b88]" aria-hidden />HO Support tasks
          </span>
          <span className="block text-[11.5px] text-slate-500 mt-0.5">
            HO Support staff have no Merchant Visit app task: record their work here. It counts in KPI points and tasks like any task.
          </span>
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>

      {open && (
        <div className="px-5 pb-5 border-t border-slate-100">
          {err && <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{err}</div>}
          {loading && !tasks.length && !err && (
            <div className="py-6 flex items-center justify-center text-xs text-slate-500 gap-2"><Loader2 className="w-4 h-4 animate-spin" />Loading…</div>
          )}

          {!err && !loading && staff.length === 0 && (
            <p className="mt-3 text-xs text-slate-500">No HO Support staff yet. Set the KPI role "HO Support" in Staff Directory → Merchant Visit Staff.</p>
          )}
          {!err && !loading && tasks.length === 0 && (
            <p className="mt-3 text-xs text-slate-500">No HO tasks yet. Open “Manage HO tasks” below and add the first one with its points.</p>
          )}

          {!err && staff.length > 0 && activeTasks.length > 0 && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 items-end" data-ho-form>
              <label className="lg:col-span-3 text-[11px] text-slate-500">Staff
                <select className={INPUT} value={form.staffId} onChange={(e) => setForm({ ...form, staffId: e.target.value })} data-ho-staff>
                  <option value="">Choose…</option>
                  {staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name} ({s.staffId})</option>)}
                </select>
              </label>
              <label className="lg:col-span-3 text-[11px] text-slate-500">Task
                <select className={INPUT} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} data-ho-task>
                  <option value="">Choose…</option>
                  {activeTasks.map((t) => <option key={t.code} value={t.code}>{t.name} · {num(t.points)} pt</option>)}
                </select>
              </label>
              <label className="lg:col-span-2 text-[11px] text-slate-500">Date
                <input type="date" className={INPUT} value={form.date} min={addDaysYmd(today, -31)} max={today}
                  onChange={(e) => setForm({ ...form, date: e.target.value })} data-ho-date />
              </label>
              <label className="lg:col-span-1 text-[11px] text-slate-500">Qty
                <input type="number" min={1} max={50} step={1} className={INPUT} value={form.qty}
                  onChange={(e) => setForm({ ...form, qty: e.target.value })} data-ho-qty />
              </label>
              <label className="lg:col-span-3 text-[11px] text-slate-500 sm:col-span-2">Note (optional)
                <input type="text" maxLength={300} className={INPUT} value={form.note} placeholder="What was done"
                  onChange={(e) => setForm({ ...form, note: e.target.value })} data-ho-note />
              </label>
              <div className="lg:col-span-12 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500" data-ho-preview>
                  {form.code && Number.isInteger(qty) && qty > 0 ? `${num((pointsOf.get(form.code) || 0) * qty)} points (Phnom Penh rate)` : ''}
                </span>
                <button type="button" onClick={() => void record()} disabled={!canSave} data-ho-record
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#002F4A] text-white hover:bg-[#0F5078] disabled:opacity-50 cursor-pointer">
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}Record task
                </button>
              </div>
            </div>
          )}

          {!err && entries.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Last 31 days</div>
              <table className="w-full min-w-[720px] text-left text-[12px] border-collapse" data-ho-entries>
                <thead>
                  <tr className="text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <th className="py-1.5 pr-3">Date</th><th className="py-1.5 pr-3">Staff</th><th className="py-1.5 pr-3">Task</th>
                    <th className="py-1.5 pr-3 text-right">Qty</th><th className="py-1.5 pr-3 text-right">Points</th>
                    <th className="py-1.5 pr-3">Note</th><th className="py-1.5 pr-3">Recorded by</th><th className="py-1.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {entries.map((e) => (
                    <tr key={e.batch} data-ho-entry={e.batch}>
                      <td className="py-1.5 pr-3 tabular-nums text-slate-600 whitespace-nowrap">{fmtDay(e.day)}</td>
                      <td className="py-1.5 pr-3 text-slate-900">{e.staffName} <span className="text-slate-400 tabular-nums">({e.staffId})</span></td>
                      <td className="py-1.5 pr-3 text-slate-700">{e.task}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{e.qty}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{pointsOf.has(e.code) ? num((pointsOf.get(e.code) || 0) * e.qty) : '—'}</td>
                      <td className="py-1.5 pr-3 text-slate-500 max-w-[220px] truncate" title={e.note}>{e.note || '—'}</td>
                      <td className="py-1.5 pr-3 text-slate-500 whitespace-nowrap">{e.recordedBy}</td>
                      <td className="py-1.5 text-right">
                        <button type="button" onClick={() => void remove(e)} disabled={delBusy === e.batch} aria-label={`Delete ${e.task} of ${e.staffName}`}
                          className="p-1 rounded-md text-slate-300 hover:text-rose-600 hover:bg-rose-50 cursor-pointer disabled:cursor-wait">
                          {delBusy === e.batch ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!err && (
            <div className="mt-4">
              <button type="button" onClick={() => setManage((m) => !m)} aria-expanded={manage} data-ho-manage
                className="text-xs font-semibold text-[#1e5b88] hover:underline cursor-pointer inline-flex items-center gap-1">
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${manage ? 'rotate-180' : ''}`} aria-hidden />Manage HO tasks ({tasks.length})
              </button>
              {manage && (
                <div className="mt-2 rounded-2xl border border-slate-200 p-3 space-y-2">
                  <p className="text-[11px] text-slate-500">
                    Each HO task is a KPI rule (category Other). Points apply to every entry, past and new. Regional points can be set in Settings → KPI Points &amp; Rules.
                  </p>
                  {tasks.map((t) => {
                    const v = taskEdits[t.code] ?? String(t.points);
                    const p = Number(v);
                    const dirty = v !== String(t.points) && Number.isFinite(p) && p >= 0;
                    return (
                      <div key={t.code} className="flex flex-wrap items-center gap-2 text-xs" data-ho-task-row={t.code}>
                        <span className={`flex-1 min-w-[160px] ${t.active ? 'text-slate-800' : 'text-slate-400 line-through'}`}>{t.name}
                          <span className="ml-1.5 text-[10px] text-slate-400 font-mono">{t.code}</span></span>
                        <input type="number" min={0} step={0.5} value={v} aria-label={`Points of ${t.name}`}
                          onChange={(e) => setTaskEdits((m) => ({ ...m, [t.code]: e.target.value }))}
                          className="w-20 px-2 py-1 rounded-lg border border-slate-200 text-right tabular-nums" />
                        <span className="text-slate-400">pt</span>
                        <button type="button" disabled={!dirty || taskBusy === t.code} onClick={() => void saveTask({ code: t.code, name: t.name, points: p, active: t.active })}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer" aria-label={`Save points of ${t.name}`}>
                          {taskBusy === t.code ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        </button>
                        <button type="button" disabled={taskBusy === t.code} onClick={() => void saveTask({ code: t.code, name: t.name, points: t.points, active: !t.active })}
                          className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 cursor-pointer">
                          {t.active ? 'Turn off' : 'Turn on'}
                        </button>
                      </div>
                    );
                  })}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs" data-ho-new-task>
                    <input type="text" maxLength={60} value={newTask.name} placeholder="New HO task, e.g. Stock count"
                      onChange={(e) => setNewTask({ ...newTask, name: e.target.value })}
                      className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-xl border border-slate-200" aria-label="New HO task name" />
                    <input type="number" min={0} step={0.5} value={newTask.points} aria-label="Points of the new HO task"
                      onChange={(e) => setNewTask({ ...newTask, points: e.target.value })}
                      className="w-20 px-2 py-1.5 rounded-xl border border-slate-200 text-right tabular-nums" />
                    <span className="text-slate-400">pt</span>
                    <button type="button" disabled={!newCode || newDup || !Number.isFinite(newPts) || newPts < 0 || taskBusy === 'new'}
                      onClick={() => void saveTask({ name: newTask.name.trim(), points: newPts, active: true })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold bg-[#eaf4f2] text-[#1d5c55] border border-[#c3e0da] hover:bg-[#d5eae6] disabled:opacity-50 cursor-pointer">
                      {taskBusy === 'new' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}Add task
                    </button>
                    {newDup && <span className="text-amber-700 text-[11px]">This task already exists.</span>}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
