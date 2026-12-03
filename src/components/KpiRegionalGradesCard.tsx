// (3 Dec 2026) Regional KPI grades: three standards (A, B, C) for Regional staff.
// A high-potential province (e.g. Siem Reap) and a rural branch (e.g. Ratanakiri) each get their own daily target.
// The Super Admin renames the grades, sets their targets and gives each Regional branch a grade; points per task
// do not change (KPI Point Matrix -> Regional points). Everyone else sees the same card, read-only.
import { memo, useEffect, useMemo, useState } from 'react';
import { Layers, Loader2, Save, Search, Star, RotateCcw, Pencil } from 'lucide-react';
import {
  KPI_GRADE_IDS,
  type KpiGradeId,
  type KpiRegionalGrade,
  type KpiRegionalGrades,
  type KpiTargets,
  saveKpiRegionalGradesOnServer,
} from '../services/kpiService';
import { useMvStaff } from '../services/mvStaffService';
import { isPhnomPenhBranch } from '../utils/fieldScope';
import { GRADE_TONE } from '../utils/kpiGrades';
import type { Branch } from '../types';

const NF = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const fmt = (n: number) => NF.format(n);


const sameGrades = (a: KpiRegionalGrades, b: KpiRegionalGrades) => JSON.stringify(a) === JSON.stringify(b);

interface Props {
  /** Super Admin: may edit */
  canEdit: boolean;
  grades: KpiRegionalGrades;
  branches: Branch[];
  /** work days of a month (after holidays): monthly = daily × these days */
  effectiveWorkDays: number;
  workingDaysMode: 'mon_fri' | 'mon_sat' | 'custom';
  onSaved: (t: KpiTargets) => void;
  toast: (m: string) => void;
}

export const KpiRegionalGradesCard = memo(function KpiRegionalGradesCard({
  canEdit, grades, branches, effectiveWorkDays, workingDaysMode, onSaved, toast,
}: Props) {
  const [form, setForm] = useState<KpiRegionalGrades>(grades);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'ALL' | KpiGradeId | 'NONE'>('ALL');
  useEffect(() => { setForm(grades); }, [grades]);
  const dirty = !sameGrades(form, grades);

  const mvStaff = useMvStaff();
  // Regional staff per branch (Merchant Visit Staff tab), so the Super Admin sees who a grade applies to
  const staffByBranch = useMemo(() => {
    const m = new Map<string, number>();
    (mvStaff?.staff || []).forEach((s) => {
      if (!s.active || !s.inSheet || s.region !== 'Regional') return;
      const k = s.branchId || '';
      m.set(k, (m.get(k) || 0) + 1);
    });
    return m;
  }, [mvStaff]);

  const regionalBranches = useMemo(
    () => branches
      .filter((b) => b.id !== '100' && !isPhnomPenhBranch(b))
      .sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true })),
    [branches]
  );

  const gradeOf = (branchId: string): KpiGradeId | null => form.branches[branchId] || null;
  const counts = useMemo(() => {
    const c: Record<KpiGradeId | 'NONE', { branches: number; staff: number }> = {
      A: { branches: 0, staff: 0 }, B: { branches: 0, staff: 0 }, C: { branches: 0, staff: 0 }, NONE: { branches: 0, staff: 0 },
    };
    regionalBranches.forEach((b) => {
      const g = form.branches[b.id] || 'NONE';
      c[g].branches += 1;
      c[g].staff += staffByBranch.get(b.id) || 0;
    });
    return c;
  }, [regionalBranches, form.branches, staffByBranch]);
  const noBranchStaff = staffByBranch.get('') || 0;

  const shownBranches = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return regionalBranches.filter((b) => {
      const g = form.branches[b.id] || 'NONE';
      if (show !== 'ALL' && g !== show) return false;
      return !qq || `${b.id} ${b.name}`.toLowerCase().includes(qq);
    });
  }, [regionalBranches, form.branches, q, show]);

  const setGrade = (id: KpiGradeId, patch: Partial<KpiRegionalGrade>) =>
    setForm((prev) => ({ ...prev, grades: prev.grades.map((g) => (g.id === id ? { ...g, ...patch } : g)) }));

  // the week and quarter follow the day and month, as for the Phnom Penh targets
  const weekDays = workingDaysMode === 'mon_fri' ? 5 : 6;
  const onDaily = (id: KpiGradeId, raw: string) => {
    const d = Math.max(0, Number(raw) || 0);
    const m = Math.round(d * effectiveWorkDays);
    setGrade(id, { staffDailyTarget: d, staffWeeklyTarget: Math.round(d * weekDays), staffMonthlyTarget: m, staffQuarterlyTarget: m * 3 });
  };
  const onMonthly = (id: KpiGradeId, raw: string) => {
    const m = Math.max(0, Number(raw) || 0);
    setGrade(id, { staffMonthlyTarget: m, staffQuarterlyTarget: m * 3 });
  };

  const assign = (branchIds: string[], g: KpiGradeId | null) =>
    setForm((prev) => {
      const next = { ...prev.branches };
      branchIds.forEach((id) => { if (g) next[id] = g; else delete next[id]; });
      return { ...prev, branches: next };
    });

  const save = async () => {
    if (saving) return;
    const names = form.grades.map((g) => g.name.trim().toLowerCase());
    if (names.some((n) => !n)) { toast('Give each grade a name.'); return; }
    if (new Set(names).size !== names.length) { toast('Each grade needs its own name.'); return; }
    setSaving(true);
    try {
      const saved = await saveKpiRegionalGradesOnServer(form);
      onSaved(saved);
      const g = saved.regionalGrades?.grades || form.grades;
      toast(`Saved Regional grades: ${g.map((x) => `${x.name} ${fmt(x.staffDailyTarget)} pts/day`).join(' · ')}.`);
    } catch (e) {
      toast(`Could not save the Regional grades: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const defaultName = form.grades.find((g) => g.id === form.defaultGrade)?.name || `Grade ${form.defaultGrade}`;

  return (
    <div className="space-y-3 pt-1" data-kpi-regional-grades>
      {/* header: what grades are + save */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-slate-900">
            <Layers className="w-4 h-4 text-violet-700" aria-hidden />
            <span>Regional KPI grades</span>
          </div>
          <p className="text-[11.5px] text-slate-500 mt-0.5 max-w-2xl">
            Each Regional branch has a grade. Its staff must reach that grade&apos;s target; the points per task are the same for all grades.
            {canEdit && <> Click a grade name to rename it (up to 40 characters).</>}
          </p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            {dirty && (
              <>
                <span className="text-[11px] font-medium text-amber-700" data-kpi-grades-dirty>Unsaved changes</span>
                <button
                  type="button"
                  onClick={() => setForm(grades)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs text-slate-600 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden /> Undo
                </button>
              </>
            )}
            <button
              type="button"
              disabled={saving || !dirty}
              onClick={save}
              data-kpi-grades-save
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-default transition"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Save className="w-3.5 h-3.5" aria-hidden />} Save grades
            </button>
          </div>
        )}
      </div>

      {/* the three grades */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {form.grades.map((g) => {
          const tone = GRADE_TONE[g.id];
          const isDefault = form.defaultGrade === g.id;
          const n = counts[g.id];
          return (
            <div key={g.id} className={`rounded-xl border ${tone.ring} bg-white p-3 space-y-2.5`} data-kpi-grade={g.id}>
              <div className="flex items-center gap-2">
                <span className={`w-7 h-7 rounded-lg ${tone.badge} flex items-center justify-center text-[13px] font-bold shrink-0`} aria-hidden>{g.id}</span>
                {canEdit ? (
                  // (3 Dec 2026) the grade name: a visible box with a pencil, so it is clear it can be renamed
                  <label className="relative flex-1 min-w-0 group" title="Rename this grade">
                    <span className="sr-only">Grade {g.id} name</span>
                    <input
                      type="text"
                      value={g.name}
                      maxLength={40}
                      aria-label={`Name of grade ${g.id}`}
                      data-kpi-grade-name={g.id}
                      placeholder={`Grade ${g.id} name`}
                      onChange={(e) => setGrade(g.id, { name: e.target.value })}
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full pl-2.5 pr-7 py-1 text-[13px] font-semibold text-slate-900 rounded-lg border border-slate-200 bg-slate-50 hover:bg-white hover:border-slate-300 focus:bg-white focus:border-violet-400 focus:ring-2 focus:ring-violet-100 outline-none transition placeholder:font-normal placeholder:text-slate-400"
                    />
                    <Pencil className="w-3.5 h-3.5 text-slate-400 group-hover:text-violet-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
                  </label>
                ) : (
                  <span className="flex-1 min-w-0 text-[13px] font-semibold text-slate-900 truncate">{g.name}</span>
                )}
                {isDefault && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600" title="Branches with no grade use this grade">
                    <Star className="w-3 h-3" aria-hidden /> Default
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {([
                  ['staffDailyTarget', 'Daily', 'pts/day', onDaily],
                  ['staffMonthlyTarget', 'Monthly', 'pts/mo', onMonthly],
                ] as const).map(([key, label, unit, on]) => (
                  <label key={key} className={`rounded-lg ${tone.soft} px-2.5 py-1.5 block`}>
                    <span className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-slate-600">
                      <span>{label}</span><span className="normal-case tracking-normal font-medium text-slate-500">{unit}</span>
                    </span>
                    {canEdit ? (
                      <input
                        type="number"
                        min="0"
                        step={key === 'staffDailyTarget' ? '1' : '5'}
                        value={g[key]}
                        aria-label={`${label} target of ${g.name}`}
                        data-kpi-grade-target={`${g.id}-${key === 'staffDailyTarget' ? 'daily' : 'monthly'}`}
                        onChange={(e) => on(g.id, e.target.value)}
                        className={`mt-0.5 w-full bg-white/80 focus:bg-white text-lg font-bold ${tone.text} tabular-nums px-2 py-0.5 rounded-md border border-white focus:border-violet-300 outline-none`}
                      />
                    ) : (
                      <span className={`block mt-0.5 text-lg font-bold ${tone.text} tabular-nums`}>{fmt(g[key])}</span>
                    )}
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span data-kpi-grade-count={g.id}>
                  <strong className="text-slate-700">{n.branches}</strong> branch{n.branches === 1 ? '' : 'es'}
                  {n.staff > 0 && <> · <strong className="text-slate-700">{n.staff}</strong> staff</>}
                  {isDefault && counts.NONE.branches > 0 && (
                    <span className="text-slate-400" data-kpi-grade-default-count> + {counts.NONE.branches} by default</span>
                  )}
                </span>
                <span className="tabular-nums">Week {fmt(g.staffWeeklyTarget)} · Qtr {fmt(g.staffQuarterlyTarget)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* default grade */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12px] text-slate-600">
        <span>Branches with no grade{noBranchStaff > 0 ? ` and Regional staff with no branch (${noBranchStaff})` : ''} use</span>
        {canEdit ? (
          <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden" role="radiogroup" aria-label="Default grade">
            {KPI_GRADE_IDS.map((id) => {
              const on = form.defaultGrade === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-kpi-grade-default={id}
                  onClick={() => setForm((prev) => ({ ...prev, defaultGrade: id }))}
                  className={`px-2.5 py-0.5 text-[11.5px] font-semibold cursor-pointer border-r last:border-r-0 border-slate-200 ${on ? GRADE_TONE[id].active : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  {form.grades.find((g) => g.id === id)?.name || id}
                </button>
              );
            })}
          </div>
        ) : (
          <strong className="text-slate-800">{defaultName}</strong>
        )}
        {counts.NONE.branches > 0 && (
          <span className="text-slate-500">· {counts.NONE.branches} branch{counts.NONE.branches === 1 ? '' : 'es'} not graded yet</span>
        )}
      </div>

      {/* branch → grade */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden" data-kpi-grade-branches>
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-100">
          <div className="relative flex-1 min-w-[160px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search branch code or name"
              aria-label="Search Regional branches"
              className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-violet-400 outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Show branches">
            {(['ALL', ...KPI_GRADE_IDS, 'NONE'] as const).map((k) => {
              const on = show === k;
              const label = k === 'ALL' ? `All ${regionalBranches.length}`
                : k === 'NONE' ? `Not graded ${counts.NONE.branches}`
                : `${k} ${counts[k].branches}`;
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  data-kpi-grade-filter={k}
                  onClick={() => setShow(k)}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer ${on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {canEdit && shownBranches.length > 1 && (
            <div className="flex items-center gap-1 ml-auto text-[11px] text-slate-500">
              <span>Set {shownBranches.length} shown to</span>
              {KPI_GRADE_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  data-kpi-grade-bulk={id}
                  onClick={() => assign(shownBranches.map((b) => b.id), id)}
                  className={`w-6 h-6 rounded-md text-[11px] font-bold cursor-pointer border ${GRADE_TONE[id].ring} ${GRADE_TONE[id].soft} ${GRADE_TONE[id].text} hover:brightness-95`}
                  title={`Give the ${shownBranches.length} branches shown ${form.grades.find((g) => g.id === id)?.name || id}`}
                >
                  {id}
                </button>
              ))}
            </div>
          )}
        </div>

        <ul className="max-h-[340px] overflow-y-auto divide-y divide-slate-100">
          {shownBranches.length === 0 && (
            <li className="px-3 py-6 text-center text-xs text-slate-500">
              {regionalBranches.length === 0 ? 'No Regional branch in the branch list.' : 'No branch matches.'}
            </li>
          )}
          {shownBranches.map((b) => {
            const g = gradeOf(b.id);
            const staff = staffByBranch.get(b.id) || 0;
            return (
              <li key={b.id} className="flex items-center gap-3 px-3 py-1.5" data-kpi-grade-branch={b.id}>
                <span className="w-10 shrink-0 tabular-nums text-[11.5px] text-slate-500">{b.id}</span>
                <span className="flex-1 min-w-0 truncate text-[12.5px] text-slate-800">{b.name}</span>
                <span className="hidden sm:inline text-[11px] text-slate-400 tabular-nums w-14 text-right">{staff ? `${staff} staff` : ''}</span>
                {canEdit ? (
                  <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden shrink-0" role="radiogroup" aria-label={`Grade of ${b.name}`}>
                    {KPI_GRADE_IDS.map((id) => {
                      const on = g === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          data-kpi-grade-pick={`${b.id}-${id}`}
                          onClick={() => assign([b.id], on ? null : id)}
                          title={on ? 'Click again to clear (the default grade applies)' : (form.grades.find((x) => x.id === id)?.name || id)}
                          className={`w-8 py-0.5 text-[11.5px] font-bold cursor-pointer border-r last:border-r-0 border-slate-200 transition-colors ${on ? GRADE_TONE[id].active : 'bg-white text-slate-500 hover:bg-slate-50'}`}
                        >
                          {id}
                        </button>
                      );
                    })}
                  </div>
                ) : g ? (
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${GRADE_TONE[g].soft} ${GRADE_TONE[g].text}`}>
                    {form.grades.find((x) => x.id === g)?.name || g}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-400">Default ({defaultName})</span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
});
