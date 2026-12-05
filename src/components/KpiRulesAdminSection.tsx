import React, { memo, useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useSort, SortTh } from '../utils/sort';
import {
  Settings2,
  Target,
  Calendar,
  ShieldCheck,
  Save,
  Plus,
  Loader2,
  CheckCircle2,
  Calculator,
  Cpu,
  Volume2,
  QrCode,
  CreditCard,
  Layers,
  Trash2,
  ClipboardList,
  AlertTriangle,
  X,
  RefreshCw,
  MapPin,
} from 'lucide-react';
import {
  KpiPointRule,
  KpiTargets,
  KpiCategory,
  saveKpiRuleOnServer,
  deleteKpiRuleOnServer,
  saveKpiTargetsOnServer,
  syncKpiFromMerchantVisitApp,
  type KpiSyncResult,
} from '../services/kpiService';
import { Branch } from '../types';
import {
  PillMotion,
  CAPSULE_TRACK_COMPACT_CLS,
  CAPSULE_PILL_CLS,
  CAPSULE_BTN_ACTIVE_CLS,
  CAPSULE_BTN_INACTIVE_CLS,
} from './PillMotion';
import { SPRING_TAB_PILL } from '../utils/animationRules';
import { KpiEventSettingsCard } from './KpiEventSettingsCard';
import { KpiRegionalGradesCard } from './KpiRegionalGradesCard';
import { hoTaskCode, hoTaskRegion, isHoTaskCode, HO_REGION_LABEL } from '../services/hoSupportService';
import { BackOfficeTaskBatch } from './BackOfficeTaskBatch';

export const CAT_COLORS: Record<KpiCategory, { hex: string; badge: string; bar: string; dot: string; Icon: React.ElementType }> = {
  'POS Terminal': { hex: '#184e77', badge: 'bg-[#184e77]/10 text-[#184e77] border-[#184e77]/20 font-semibold', bar: 'bg-[#184e77]', dot: 'bg-[#184e77]', Icon: Cpu },
  'Sound Box': { hex: '#4F518C', badge: 'bg-[#4F518C]/10 text-[#4F518C] border-[#4F518C]/20', bar: 'bg-[#4F518C]', dot: 'bg-[#4F518C]', Icon: Volume2 },
  KHQR: { hex: '#1e6091', badge: 'bg-[#1e6091]/10 text-[#1e6091] border-[#1e6091]/20', bar: 'bg-[#1e6091]', dot: 'bg-[#1e6091]', Icon: QrCode },
  'Credit Card': { hex: '#f59e0b', badge: 'bg-amber-50 text-amber-700 border-amber-200/90', bar: 'bg-[#f59e0b]', dot: 'bg-[#f59e0b]', Icon: CreditCard },
  'Merchant Visit': { hex: '#2d6a4f', badge: 'bg-[#2d6a4f]/10 text-[#2d6a4f] border-[#2d6a4f]/20 font-semibold', bar: 'bg-[#2d6a4f]', dot: 'bg-[#2d6a4f]', Icon: ClipboardList },
  Other: { hex: '#64748b', badge: 'bg-slate-50 text-slate-600 border-slate-200', bar: 'bg-slate-500', dot: 'bg-slate-500', Icon: Layers },
};

/** The KPI rule code of a Merchant Visit activity, as the server counts it: "Account Opening" -> MV_ACCOUNT_OPENING. */
export const mvCodeOf = (activity: string): string =>
  ('MV_' + (activity.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'OTHER')).slice(0, 40);

const NF_PTS = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 });   // reused (same text as toLocaleString)
const fmtPts = (n: number) => NF_PTS.format(n);

export interface KpiRulesAdminSectionProps {
  isAdmin: boolean;
  rules: KpiPointRule[];
  targets: KpiTargets;
  onRuleSaved: (r: KpiPointRule) => void;
  onRuleDeleted?: (code: string) => void;
  onTargetsSaved: (t: KpiTargets) => void;
  toast: (m: string) => void;
  branches?: Branch[];
}

interface KpiRuleRowProps {
  rule: KpiPointRule;
  index: number;
  isAdmin: boolean;
  onSaveRule: (r: KpiPointRule, nextPoints?: number, nextActive?: boolean, nextRegional?: number | null) => Promise<void>;
  onRequestDelete: (r: KpiPointRule) => void;
  savingCode: string | null;
  deletingCode: string | null;
  /** Added by "Sync from Merchant Visit" in this session: highlighted until the points are set. */
  isNew?: boolean;
  /** (03 Dec 2026) which points this row shows and saves: Phnom Penh or Regional */
  region: KpiSettingsRegion;
}

/** (03 Dec 2026) The KPI settings are shown for one region at a time (targets + point matrix). */
export type KpiSettingsRegion = 'PP' | 'REG';

const KpiRuleRow = memo(function KpiRuleRow({
  rule,
  index,
  isAdmin,
  onSaveRule,
  onRequestDelete,
  savingCode,
  deletingCode,
  isNew,
  region,
}: KpiRuleRowProps) {
  const [draft, setDraft] = useState(String(rule.points));
  useEffect(() => {
    setDraft(String(rule.points));
  }, [rule.points]);
  // (2 Dec 2026) Regional points: empty = the same as Phnom Penh
  const regSaved = typeof rule.pointsRegional === 'number' ? String(rule.pointsRegional) : '';
  const [regDraft, setRegDraft] = useState(regSaved);
  useEffect(() => {
    setRegDraft(regSaved);
  }, [regSaved]);
  const regTrim = regDraft.trim();
  const regValid = regTrim === '' || (!isNaN(Number(regTrim)) && Number(regTrim) >= 0);
  const regChanged = regValid && regTrim !== regSaved && !(regTrim !== '' && regSaved !== '' && Number(regTrim) === Number(regSaved));

  const isBackOffice = isHoTaskCode(rule.code);
  const catStyle = isBackOffice ? CAT_COLORS.Other : (CAT_COLORS[rule.category] || CAT_COLORS.Other);
  const CatIcon = catStyle.Icon;
  const catLabel = isBackOffice ? 'Back Office' : rule.category;
  const ptsChanged = Number(draft) !== rule.points && !isNaN(Number(draft));
  // (5 Dec 2026) a Back Office task belongs to one region (its own tab): its points are edited as they are, never as a Regional override
  const isReg = region === 'REG' && !isBackOffice;
  const changed = isReg ? regChanged : ptsChanged;
  const busy = savingCode === rule.code || deletingCode === rule.code;

  return (
    <tr className={`hover:bg-slate-50/70 transition-colors ${isNew ? 'bg-sky-50/70' : !rule.active ? 'opacity-60' : ''}`}>
      <td className="py-2.5 px-3.5 text-right tabular-nums text-slate-500">{index + 1}</td>
      <td className="py-2.5 px-3.5">
        <span
          className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-0.5 rounded-lg border whitespace-nowrap ${catStyle.badge}`}
          title={isBackOffice ? 'Recorded in the portal: My Daily KPI' : undefined}
        >
          <CatIcon className="w-3.5 h-3.5 shrink-0" /> {catLabel}
        </span>
      </td>
      <td className="py-2.5 px-3.5 leading-tight">
        <div className="text-slate-900" title={rule.code}>
          {rule.subCategory}
          {isNew && <span className="ml-1.5 align-middle text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-sky-100 text-sky-700 border border-sky-200">New · set points</span>}
        </div>
      </td>
      <td className="py-2.5 px-3.5 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          {rule.description || 'Verified system record'}
        </span>
      </td>
      <td className="py-2.5 px-3.5 text-xs text-slate-500">{rule.unit}</td>
      {!isReg ? (
      <td className="py-2.5 px-3.5 text-right">
        {isAdmin ? (
          <div className="inline-flex items-center justify-end gap-1">
            <input
              type="number"
              step="0.1"
              min="0"
              max="10000"
              aria-label={`Points for ${rule.subCategory}`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="w-20 px-2 py-1 text-right font-figure font-medium text-slate-900 rounded-lg border border-slate-200 bg-white tabular-nums focus:ring-1 focus:ring-[#002F4A] outline-none"
            />
            <span className="text-xs text-slate-500">pts</span>
          </div>
        ) : (
          <span className="font-figure font-medium text-slate-900 tabular-nums">{fmtPts(rule.points)} pts</span>
        )}
      </td>
      ) : (
      <td className="py-2.5 px-3.5 text-right">
        {isAdmin ? (
          <div className="inline-flex items-center justify-end gap-1">
            <input
              type="number"
              step="0.1"
              min="0"
              max="10000"
              aria-label={`Regional points for ${rule.subCategory}`}
              data-kpi-regional-points={rule.code}
              value={regDraft}
              placeholder={fmtPts(rule.points)}
              title="Points for Regional staff. Empty = the same as Phnom Penh."
              onChange={(e) => setRegDraft(e.target.value)}
              className={`w-20 px-2 py-1 text-right font-figure font-medium rounded-lg border bg-white tabular-nums focus:ring-1 focus:ring-[#002F4A] outline-none placeholder:text-slate-400 ${
                regValid ? 'border-slate-200 text-slate-600' : 'border-rose-300 text-rose-700'
              }`}
            />
            <span className="text-xs text-slate-500">pts</span>
          </div>
        ) : (
          <span className="font-figure font-medium tabular-nums text-slate-600" title="Regional staff">
            {typeof rule.pointsRegional === 'number' ? `${fmtPts(rule.pointsRegional)} pts` : <span className="text-slate-400">{fmtPts(rule.points)} pts (same)</span>}
          </span>
        )}
      </td>
      )}
      <td className="py-2.5 px-3.5 text-center">
        {isAdmin ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onSaveRule(rule, undefined, !rule.active)}
            className={`px-2.5 py-0.5 rounded-full text-[11px] border cursor-pointer transition ${
              rule.active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            {rule.active ? 'Active' : 'Inactive'}
          </button>
        ) : (
          <span className={`px-2.5 py-0.5 rounded-full text-[11px] border ${
            rule.active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
          }`}>
            {rule.active ? 'Active' : 'Inactive'}
          </span>
        )}
      </td>
      {isAdmin && (
        <td className="py-2.5 px-3.5 text-right">
          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
            <button
              type="button"
              disabled={busy || !changed}
              onClick={() => isReg
                ? onSaveRule(rule, undefined, undefined, regTrim === '' ? null : Math.max(0, Number(regTrim)))
                : onSaveRule(rule, Math.max(0, Number(draft) || 0))}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs cursor-pointer transition border ${
                changed ? 'bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border-[#c3e0da] hover:border-[#9fd0c7]' : 'bg-slate-100 text-slate-400 border-transparent cursor-default'
              }`}
            >
              {savingCode === rule.code ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />} Save
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onRequestDelete(rule)}
              data-kpi-delete-rule={rule.code}
              aria-label={`Delete ${rule.subCategory}`}
              title={`Delete ${rule.subCategory} (${rule.code})`}
              className="inline-flex items-center justify-center p-1.5 rounded-lg border border-rose-200/75 bg-rose-50/40 text-rose-600 hover:bg-rose-50 hover:border-rose-300 disabled:opacity-50 cursor-pointer transition"
            >
              {deletingCode === rule.code ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </td>
      )}
    </tr>
  );
});

export const KpiRulesAdminSection = memo(function KpiRulesAdminSection({
  isAdmin,
  rules,
  targets,
  onRuleSaved,
  onRuleDeleted,
  onTargetsSaved,
  toast,
}: KpiRulesAdminSectionProps) {
  const [catFilter, setCatFilter] = useState<'ALL' | KpiCategory | 'SUPPORT'>('ALL');
  // (03 Dec 2026) Phnom Penh or Regional: the targets and the point matrix below show that region only
  const [region, setRegion] = useState<KpiSettingsRegion>('PP');
  const isReg = region === 'REG';
  // (3 Dec 2026) Regional grades A / B / C (null until the SQL of 3 Dec 2026 is run: the single Regional targets show)
  const regGrades = targets.regionalGrades || null;
  const gradesOn = isReg && !!regGrades;
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [deletingCode, setDeletingCode] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<KpiPointRule | null>(null);
  // (22 Nov 2026) Sync from Merchant Visit: the preview, the "also bring back deleted" choice, and the tasks just added
  const [syncPreview, setSyncPreview] = useState<KpiSyncResult | null>(null);
  const [syncBusy, setSyncBusy] = useState<'' | 'check' | 'apply'>('');
  const [syncIncludeDeleted, setSyncIncludeDeleted] = useState(false);
  const [newlySynced, setNewlySynced] = useState<Set<string>>(new Set());
  const [showAdd, setShowAdd] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newCat, setNewCat] = useState<KpiCategory>('POS Terminal');
  const [newSub, setNewSub] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPts, setNewPts] = useState('5');
  const [newUnit, setNewUnit] = useState('per task');
  // (4 Dec 2026) Back Office task: recorded in the portal (sidebar -> My Daily KPI), code MV_HO_<NAME>
  const [newBo, setNewBo] = useState(false);

  const existingCodes = useMemo(() => new Set(rules.map((r) => r.code)), [rules]);
  const [tForm, setTForm] = useState(targets);
  const shownDaily = isReg && typeof tForm.regional?.staffDailyTarget === 'number' ? tForm.regional.staffDailyTarget : tForm.staffDailyTarget;
  const [savingTargets, setSavingTargets] = useState(false);
  useEffect(() => { setTForm(targets); }, [targets]);

  const filteredRules = useMemo(
    () =>
      rules
        .filter((r) =>
          catFilter === 'ALL'
            ? true
            : catFilter === 'SUPPORT'
            ? isHoTaskCode(r.code) || r.category === 'Other'
            : r.category === catFilter
        )
        // (5 Dec 2026) Back Office tasks are kept apart: Phnom Penh ones on the Phnom Penh tab, Regional ones on the Regional tab
        .filter((r) => !isHoTaskCode(r.code) || hoTaskRegion(r.code) === region)
        .sort((a, b) => (a.sortOrder - b.sortOrder) || a.code.localeCompare(b.code)),
    // (region: a new list when the region changes, so a sort by points uses that region's points)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rules, catFilter, region]
  );

  const { sorted: sortedRules, sort: ruleSort, toggle: toggleRuleSort } = useSort<KpiPointRule>(filteredRules, {
    category: (r) => (isHoTaskCode(r.code) ? 'Back Office' : r.category),
    subCategory: (r) => r.subCategory,
    description: (r) => r.description,
    unit: (r) => r.unit,
    points: (r) => (isReg && !isHoTaskCode(r.code) && typeof r.pointsRegional === 'number' ? r.pointsRegional : r.points),
    status: (r) => (r.active ? 'Active' : 'Inactive'),
  });

  const saveRule = async (r: KpiPointRule, nextPoints?: number, nextActive?: boolean, nextRegional?: number | null) => {
    setSavingCode(r.code);
    try {
      const saved = await saveKpiRuleOnServer({
        code: r.code,
        category: r.category,
        subCategory: r.subCategory,
        description: r.description,
        points: nextPoints !== undefined ? nextPoints : r.points,
        ...(nextRegional !== undefined ? { pointsRegional: nextRegional } : {}),
        unit: r.unit,
        active: nextActive !== undefined ? nextActive : r.active,
        sortOrder: r.sortOrder,
      });
      onRuleSaved(saved);
      if (saved.active && saved.points > 0) {
        setNewlySynced((prev) => {
          if (!prev.has(saved.code)) return prev;
          const next = new Set(prev);
          next.delete(saved.code);
          return next;
        });
      }
      toast(`Saved ${saved.subCategory}: ${saved.points} pts${typeof saved.pointsRegional === 'number' ? ` · Regional ${saved.pointsRegional} pts` : ''} (${saved.active ? 'Active' : 'Inactive'})`);
    } catch (e) {
      toast(`Could not save KPI rule: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSavingCode(null);
    }
  };

  useEffect(() => {
    if (!deleteTarget) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingCode) setDeleteTarget(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [deleteTarget, deletingCode]);

  const handleConfirmDeleteRule = async () => {
    if (!deleteTarget || deletingCode) return;
    const target = deleteTarget;
    setDeletingCode(target.code);
    try {
      await deleteKpiRuleOnServer(target.code);
      onRuleDeleted?.(target.code);
      setDeleteTarget(null);
      toast(`Deleted KPI type "${target.subCategory}" (${target.code}).`);
    } catch (e) {
      toast(`Could not delete KPI type: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDeletingCode(null);
    }
  };

  // (28 Nov 2026) one Sync for the whole Merchant Visit app: visit activities + POS Terminal / Sound Box forms
  const handleSyncCheck = async () => {
    if (syncBusy) return;
    setSyncBusy('check');
    try {
      const r = await syncKpiFromMerchantVisitApp(false);
      if (!r.candidates.length && !r.deletedSkipped.length) {
        toast(`Up to date: all ${r.activitiesChecked} Merchant Visit app tasks already have a KPI task.`);
      } else {
        setSyncIncludeDeleted(false);
        setSyncPreview(r);
      }
    } catch (e) {
      toast(`Could not check Merchant Visit app tasks: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSyncBusy('');
    }
  };

  const handleSyncApply = async () => {
    if (syncBusy || !syncPreview) return;
    setSyncBusy('apply');
    try {
      const r = await syncKpiFromMerchantVisitApp(true, syncIncludeDeleted);
      const fromForms = r.rules.some((x) => x.points > 0 && !x.active);
      r.rules.forEach((rule) => onRuleSaved(rule));
      setNewlySynced((prev) => {
        const next = new Set(prev);
        r.rules.filter((rule) => !rule.active || rule.points === 0).forEach((rule) => next.add(rule.code));
        return next;
      });
      setSyncPreview(null);
      if (r.rules.length) setCatFilter('ALL');
      toast(
        r.added
          ? `Added ${r.added} KPI task(s) from Merchant Visit. They start Inactive${fromForms ? ' (POS & Sound Box tasks at the points these visits earn today, visits at 0 pts)' : ' at 0 pts'}: check the points, Save, then switch them to Active.`
          : 'Nothing to add: the KPI tasks are already up to date.'
      );
    } catch (e) {
      toast(`Could not sync KPI tasks: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSyncBusy('');
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCode.trim() || !newSub.trim()) {
      toast('Enter both a Task Code and Sub-Category name.');
      return;
    }
    if (newBo && (!isHoTaskCode(newCode.trim().toUpperCase()) || newCode.trim().toUpperCase() !== hoTaskCode(newSub, region))) {
      toast('Back Office task: give it a name with letters or digits.');
      return;
    }
    setSavingCode('NEW');
    try {
      const saved = await saveKpiRuleOnServer({
        code: newCode.trim().toUpperCase(),
        category: newCat,
        subCategory: newSub.trim(),
        description: newDesc.trim(),
        points: Math.max(0, Number(newPts) || 0),
        unit: newUnit.trim() || 'per task',
        active: true,
        sortOrder: 200,
      });
      onRuleSaved(saved);
      setShowAdd(false);
      setNewCode('');
      setNewSub('');
      setNewDesc('');
      setNewBo(false);
      toast(`Added KPI task "${saved.subCategory}" (${saved.points} pts)`);
    } catch (err) {
      toast(`Could not add KPI task: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSavingCode(null);
    }
  };

  const effectiveWorkDays = useMemo(() => {
    const baseDays = Math.max(1, Number(tForm.workDaysInMonth) || 24);
    if (!tForm.excludeHolidays) return baseDays;
    const holidays = Math.max(0, Number(tForm.holidayDaysCount) || 0);
    return Math.max(1, baseDays - holidays);
  }, [tForm.workDaysInMonth, tForm.excludeHolidays, tForm.holidayDaysCount]);

  const handleAutoCalculateTargets = () => {
    const eff = effectiveWorkDays;
    const staffDaily = Math.max(0, Number(tForm.staffDailyTarget) || 5);
    const staffPerBranchMultiplier = 5;
    const branchDaily = staffDaily * staffPerBranchMultiplier;
    const weeklyDays = tForm.workingDaysMode === 'mon_fri' ? 5 : 6;

    const staffMonthly = Math.round(staffDaily * eff);
    const staffWeekly = Math.round(staffDaily * weeklyDays);
    const staffQuarterly = staffMonthly * 3;

    const branchMonthly = Math.round(branchDaily * eff);
    const branchWeekly = Math.round(branchDaily * weeklyDays);
    const branchQuarterly = branchMonthly * 3;

    setTForm((prev) => ({
      ...prev,
      branchDailyTarget: branchDaily,
      branchMonthlyTarget: branchMonthly,
      branchWeeklyTarget: branchWeekly,
      branchQuarterlyTarget: branchQuarterly,
      staffDailyTarget: staffDaily,
      staffMonthlyTarget: staffMonthly,
      staffWeeklyTarget: staffWeekly,
      staffQuarterlyTarget: staffQuarterly,
    }));
    toast(`Targets auto-calculated: Branch Daily ${branchDaily} pts (${branchMonthly} pts/mo) · Staff Daily ${staffDaily} pts (${staffMonthly} pts/mo) based on ${eff} work days.`);
  };

  const handleScheduleModeChange = (mode: 'mon_fri' | 'mon_sat' | 'custom') => {
    let defaultDays = 24;
    if (mode === 'mon_fri') defaultDays = 22;
    else if (mode === 'mon_sat') defaultDays = 26;
    setTForm((prev) => ({
      ...prev,
      workingDaysMode: mode,
      workDaysInMonth: mode === 'custom' ? prev.workDaysInMonth : defaultDays,
    }));
  };

  const handleSaveTargets = async () => {
    setSavingTargets(true);
    try {
      const saved = await saveKpiTargetsOnServer(tForm);
      onTargetsSaved(saved);
      toast(`Updated KPI targets: Staff ${saved.staffMonthlyTarget} pts/mo · Branch ${saved.branchMonthlyTarget} pts/mo (${saved.workDaysInMonth} work days, holidays ${saved.excludeHolidays ? 'excluded' : 'included'}).`);
    } catch (err) {
      toast(`Could not save targets: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSavingTargets(false);
    }
  };

  return (
    <div className="space-y-5" aria-label="Management KPI and KPI Point Settings">
      {/* ───────────── 1. Booth Event, Standby VIP & Per-Submission Rules ───────────── */}
      {isAdmin && <KpiEventSettingsCard toast={toast} />}

      {/* (03 Dec 2026) Phnom Penh | Regional: the targets and the KPI Point Matrix below show one region at a time */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3 shadow-2xs" data-kpi-settings-region>
        <div className="flex items-center gap-2 text-[13px] font-semibold text-slate-900">
          <MapPin className="w-4 h-4 text-[#1e5b88]" aria-hidden />
          <span>KPI settings for</span>
        </div>
        <div className={`${CAPSULE_TRACK_COMPACT_CLS} text-[12px]`} role="tablist" aria-label="KPI settings region">
          {([['PP', 'Phnom Penh'], ['REG', 'Regional']] as const).map(([id, label]) => {
            const active = region === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                data-kpi-region-tab={id}
                onClick={() => setRegion(id)}
                className={`relative px-4 py-1 rounded-full cursor-pointer transition-colors whitespace-nowrap ${active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS}`}
              >
                {active && <PillMotion layoutId="kpi-settings-region-pill" aria-hidden transition={SPRING_TAB_PILL} className={CAPSULE_PILL_CLS} />}
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ───────────── 2. KPI Target Points, Work Days & Holiday Settings ───────────── */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden" aria-label="KPI Target Points, Work Days and Holiday Settings">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-900">
            <Target className="w-4 h-4 text-[#002F4A]" />
            <span>KPI Target Points, Work Days &amp; Holiday Settings</span>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${isReg ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-sky-50 text-[#1e5b88] border-sky-200'}`}>
              {isReg ? 'Regional' : 'Phnom Penh'}
            </span>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              {!gradesOn && (
              <button
                type="button"
                onClick={handleAutoCalculateTargets}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 text-[#1e5b88] border border-sky-200 hover:bg-sky-100 text-xs font-medium cursor-pointer transition"
                title="Auto-calculate Monthly & Quarterly targets: Daily target × Effective Work Days"
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>Auto-calculate targets ({effectiveWorkDays}d)</span>
              </button>
              )}
              <button
                type="button"
                disabled={savingTargets}
                onClick={handleSaveTargets}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] text-xs font-medium cursor-pointer disabled:opacity-50 transition"
                >
                  {savingTargets ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} {gradesOn ? 'Save work days' : 'Save targets'}
                </button>
              </div>
            )}
          </div>

          <div className="p-5 bg-slate-50/40 space-y-3.5">
          {/* Working Days in Month & Exclude/Include Holiday Rules */}
          <div className="rounded-xl border border-slate-200 bg-white p-3 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            {/* Work Days & Schedule (5 cols) */}
            <div className="md:col-span-5 space-y-1.5 border-b md:border-b-0 md:border-r border-slate-100 pb-2.5 md:pb-0 md:pr-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#1e5b88]" />
                  <span>Work Days in Month</span>
                </label>
                {isAdmin && (
                  <div className={`${CAPSULE_TRACK_COMPACT_CLS} text-[10.5px] shrink-0`} role="tablist" aria-label="Working days mode">
                    {([
                      { id: 'mon_fri' as const, label: 'Mon–Fri (22d)' },
                      { id: 'mon_sat' as const, label: 'Mon–Sat (26d)' },
                      { id: 'custom' as const, label: 'Custom' },
                    ]).map(({ id, label }) => {
                      const active = tForm.workingDaysMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => handleScheduleModeChange(id)}
                          className={`relative px-2 py-0.5 rounded-full cursor-pointer transition-colors whitespace-nowrap ${
                            active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                          }`}
                        >
                          {active && (
                            <PillMotion
                              layoutId="kpi-rules-workdays-pill"
                              aria-hidden
                              transition={SPRING_TAB_PILL}
                              className={CAPSULE_PILL_CLS}
                            />
                          )}
                          <span className="relative z-10">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {isAdmin ? (
                  <div className="relative flex-1">
                    <input
                      type="number"
                      min="1"
                      max="31"
                      step="0.5"
                      value={tForm.workDaysInMonth}
                      onChange={(e) => setTForm((prev) => ({ ...prev, workDaysInMonth: Math.max(1, Number(e.target.value) || 0) }))}
                      className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-slate-50 focus:bg-white text-slate-900 tabular-nums outline-none focus:border-[#1e5b88]"
                    />
                    <span className="absolute right-2.5 top-1.5 text-xs text-slate-400 pointer-events-none">days / mo</span>
                  </div>
                ) : (
                  <span className="text-xs font-semibold text-slate-800 tabular-nums">{tForm.workDaysInMonth} days / month</span>
                )}
              </div>
            </div>

            {/* Public Holiday Configuration (Exclude or Include Holiday) (4 cols) */}
            <div className="md:col-span-4 space-y-1.5 border-b md:border-b-0 md:border-r border-slate-100 pb-2.5 md:pb-0 md:pr-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-700">Public Holidays</label>
                {isAdmin ? (
                  <div className={`${CAPSULE_TRACK_COMPACT_CLS} text-[10.5px] shrink-0`} role="tablist" aria-label="Public holidays mode">
                    {([
                      { id: true, label: 'Exclude Holidays' },
                      { id: false, label: 'Include Holidays' },
                    ] as const).map(({ id, label }) => {
                      const active = tForm.excludeHolidays === id;
                      return (
                        <button
                          key={label}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setTForm((prev) => ({ ...prev, excludeHolidays: id }))}
                          className={`relative px-2 py-0.5 rounded-full cursor-pointer transition-colors whitespace-nowrap ${
                            active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                          }`}
                        >
                          {active && (
                            <PillMotion
                              layoutId="kpi-rules-holidays-pill"
                              aria-hidden
                              transition={SPRING_TAB_PILL}
                              className={CAPSULE_PILL_CLS}
                            />
                          )}
                          <span className="relative z-10">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                    {tForm.excludeHolidays ? 'Excluded' : 'Included'}
                  </span>
                )}
              </div>

              {tForm.excludeHolidays ? (
                <div className="flex items-center gap-2">
                  {isAdmin ? (
                    <div className="relative flex-1">
                      <input
                        type="number"
                        min="0"
                        max="15"
                        step="0.5"
                        value={tForm.holidayDaysCount}
                        onChange={(e) => setTForm((prev) => ({ ...prev, holidayDaysCount: Math.max(0, Number(e.target.value) || 0) }))}
                        className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-slate-50 focus:bg-white text-slate-900 tabular-nums outline-none focus:border-[#1e5b88]"
                      />
                      <span className="absolute right-2.5 top-1.5 text-xs text-slate-400 pointer-events-none">holidays deducted</span>
                    </div>
                  ) : (
                    <span className="text-xs text-rose-600 font-medium tabular-nums">-{tForm.holidayDaysCount} days deducted</span>
                  )}
                </div>
              ) : (
                <div className="text-xs text-slate-600 py-1.5">No public holidays deducted from target days.</div>
              )}
            </div>

            {/* Effective Target Days Summary (3 cols) */}
            <div className="md:col-span-3 bg-slate-50 rounded-lg p-2.5 border border-slate-100 flex flex-col justify-center">
              <div className="text-[10.5px] uppercase tracking-wider font-semibold text-slate-600">Effective Workdays</div>
              <div className="text-lg font-bold text-[#002F4A] tabular-nums leading-tight">
                {effectiveWorkDays} <span className="text-xs font-normal text-slate-600">days in month</span>
              </div>
              <div className="text-[10.5px] text-slate-600">
                {tForm.excludeHolidays && tForm.holidayDaysCount > 0
                  ? `${tForm.workDaysInMonth} days - ${tForm.holidayDaysCount} holidays`
                  : `${tForm.workDaysInMonth} days full count`}
              </div>
            </div>
          </div>

          {/* D / M Targets Grid (4 Clean Cards: Staff base first, Branch dynamically follows) - Phnom Penh tab */}
          {!isReg && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 pt-1" data-kpi-pp-targets>
            {([
              { key: 'staffDailyTarget', label: 'Staff · Daily (Individual)', unit: 'pts/day', helper: 'Individual base daily target' },
              { key: 'staffMonthlyTarget', label: 'Staff · Monthly (Individual)', unit: 'pts/mo', helper: `Daily × Work Days (${tForm.staffDailyTarget * effectiveWorkDays} pts)` },
              { key: 'branchDailyTarget', label: 'Branch · Daily (Benchmark)', unit: 'pts/day', helper: `Dynamic: Staff Daily (${tForm.staffDailyTarget} pts) × 5 staff benchmark` },
              { key: 'branchMonthlyTarget', label: 'Branch · Monthly (Benchmark)', unit: 'pts/mo', helper: `Dynamic: Staff Monthly (${tForm.staffMonthlyTarget} pts) × 5 staff benchmark` },
            ] as const).map(({ key, label, unit, helper }) => (
              <div key={key} className="bg-white rounded-lg border border-slate-200 p-2.5">
                <div className="flex items-center justify-between gap-1">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">{label}</label>
                  <span className="text-[10px] font-medium text-slate-500">{unit}</span>
                </div>
                {isAdmin ? (
                  <div className="relative mt-1">
                    <input
                      type="number"
                      min="0"
                      step={key.includes('Daily') ? '1' : '5'}
                      value={tForm[key]}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        setTForm((prev) => {
                          const next = { ...prev, [key]: val };
                          const eff = effectiveWorkDays;
                          const weeklyDays = prev.workingDaysMode === 'mon_fri' ? 5 : 6;
                          const staffPerBranchMultiplier = 5;

                          if (key === 'staffDailyTarget') {
                            next.staffMonthlyTarget = Math.round(val * eff);
                            next.staffWeeklyTarget = Math.round(val * weeklyDays);
                            next.staffQuarterlyTarget = next.staffMonthlyTarget * 3;
                            // Branch target dynamically follows individual target (auto-multiplies by staff benchmark)
                            next.branchDailyTarget = val * staffPerBranchMultiplier;
                            next.branchMonthlyTarget = next.staffMonthlyTarget * staffPerBranchMultiplier;
                            next.branchWeeklyTarget = next.staffWeeklyTarget * staffPerBranchMultiplier;
                            next.branchQuarterlyTarget = next.staffQuarterlyTarget * staffPerBranchMultiplier;
                          } else if (key === 'staffMonthlyTarget') {
                            next.staffDailyTarget = eff > 0 ? Math.round(val / eff) : val;
                            next.staffWeeklyTarget = Math.round(next.staffDailyTarget * weeklyDays);
                            next.staffQuarterlyTarget = val * 3;
                            // Branch target dynamically follows individual target
                            next.branchMonthlyTarget = val * staffPerBranchMultiplier;
                            next.branchDailyTarget = next.staffDailyTarget * staffPerBranchMultiplier;
                            next.branchWeeklyTarget = next.staffWeeklyTarget * staffPerBranchMultiplier;
                            next.branchQuarterlyTarget = next.branchMonthlyTarget * 3;
                          } else if (key === 'branchDailyTarget') {
                            next.branchMonthlyTarget = Math.round(val * eff);
                            next.branchWeeklyTarget = Math.round(val * weeklyDays);
                            next.branchQuarterlyTarget = next.branchMonthlyTarget * 3;
                          } else if (key === 'branchMonthlyTarget') {
                            next.branchQuarterlyTarget = val * 3;
                          }
                          return next;
                        });
                      }}
                      className="w-full text-base font-bold text-[#002F4A] tabular-nums px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#1e5b88] outline-none"
                    />
                  </div>
                ) : (
                  <div className="text-base font-bold text-[#002F4A] tabular-nums mt-1">{fmtPts(tForm[key])} <span className="text-xs font-normal text-slate-500">pts</span></div>
                )}
                <p className="text-[11px] text-slate-500 mt-1 leading-tight">{helper}</p>
              </div>
            ))}
          </div>
          )}

          {/* (2 Dec 2026) Regional targets: empty = the same as Phnom Penh - Regional tab (03 Dec 2026) */}
          {gradesOn && regGrades && (
            <KpiRegionalGradesCard
              canEdit={isAdmin}
              grades={regGrades}
              effectiveWorkDays={effectiveWorkDays}
              workingDaysMode={tForm.workingDaysMode}
              onSaved={onTargetsSaved}
              toast={toast}
            />
          )}
          {isReg && !regGrades && (
          <div className="space-y-2 pt-1" data-kpi-regional-targets>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              {([
                { key: 'staffDailyTarget', label: 'Staff · Daily', unit: 'pts/day' },
                { key: 'staffMonthlyTarget', label: 'Staff · Monthly', unit: 'pts/mo' },
                { key: 'branchDailyTarget', label: 'Branch · Daily', unit: 'pts/day' },
                { key: 'branchMonthlyTarget', label: 'Branch · Monthly', unit: 'pts/mo' },
              ] as const).map(({ key, label, unit }) => {
                const v = tForm.regional?.[key];
                return (
                  <div key={key} className="bg-white rounded-lg border border-slate-200 p-2.5">
                    <div className="flex items-center justify-between gap-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-600" htmlFor={`kpi-reg-${key}`}>{label}</label>
                      <span className="text-[10px] font-medium text-slate-500">{unit}</span>
                    </div>
                    {isAdmin ? (
                      <input
                        id={`kpi-reg-${key}`}
                        type="number"
                        min="0"
                        step={key.includes('Daily') ? '1' : '5'}
                        value={typeof v === 'number' ? v : ''}
                        placeholder={String(tForm[key])}
                        data-kpi-regional-target={key}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          const val = raw === '' ? null : Math.max(0, Number(raw) || 0);
                          setTForm((prev) => {
                            const eff = effectiveWorkDays;
                            const weeklyDays = prev.workingDaysMode === 'mon_fri' ? 5 : 6;
                            const reg = { ...(prev.regional || {}), [key]: val };
                            // the week / quarter follow the day / month (as for Phnom Penh)
                            if (key === 'staffDailyTarget') {
                              reg.staffWeeklyTarget = val === null ? null : Math.round(val * weeklyDays);
                              if (val !== null && (reg.staffMonthlyTarget === null || reg.staffMonthlyTarget === undefined)) reg.staffMonthlyTarget = Math.round(val * eff);
                            }
                            if (key === 'branchDailyTarget') {
                              reg.branchWeeklyTarget = val === null ? null : Math.round(val * weeklyDays);
                              if (val !== null && (reg.branchMonthlyTarget === null || reg.branchMonthlyTarget === undefined)) reg.branchMonthlyTarget = Math.round(val * eff);
                            }
                            reg.staffQuarterlyTarget = typeof reg.staffMonthlyTarget === 'number' ? reg.staffMonthlyTarget * 3 : null;
                            reg.branchQuarterlyTarget = typeof reg.branchMonthlyTarget === 'number' ? reg.branchMonthlyTarget * 3 : null;
                            return { ...prev, regional: reg };
                          });
                        }}
                        className="mt-1 w-full text-base font-bold text-slate-700 tabular-nums px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none placeholder:text-slate-400 placeholder:font-normal"
                      />
                    ) : (
                      <div className="text-base font-bold text-slate-700 tabular-nums mt-1">
                        {typeof v === 'number' ? <>{fmtPts(v)} <span className="text-xs font-normal text-slate-500">pts</span></> : <span className="text-sm font-medium text-slate-400">Same</span>}
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500 mt-1 leading-tight">
                      {typeof v === 'number' ? 'Regional target' : `Empty: the Phnom Penh target (${fmtPts(tForm[key])} pts)`}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
          )}

          {gradesOn && regGrades ? (
          <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60">
            <span>
              Individual Target by grade: {regGrades.grades.map((g, i) => (
                <React.Fragment key={g.id}>{i > 0 && ' · '}{g.name} <strong className="text-slate-800">{fmtPts(g.staffDailyTarget)} pts/day</strong></React.Fragment>
              ))}
            </span>
            <span>Branch Target: the sum of its staff&apos;s grade targets</span>
          </div>
          ) : (
          <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60">
            <span>
              Individual Target: Daily (<strong>{shownDaily} pts</strong>) × {effectiveWorkDays} work days = <strong className="text-slate-800">{Math.round(shownDaily * effectiveWorkDays)} pts/mo</strong>
            </span>
          </div>
          )}
          </div>
      </section>

      {/* ───────────── 4. KPI Point Matrix ───────────── */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden" aria-label="KPI Point Matrix">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Settings2 className="w-4 h-4 text-[#1e5b88] shrink-0" aria-hidden />
            <h3 className="text-[13.5px] font-semibold text-slate-900">KPI Point Matrix</h3>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${isReg ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-sky-50 text-[#1e5b88] border-sky-200'}`}>
              {isReg ? 'Regional' : 'Phnom Penh'}
            </span>
            <span className="text-[12px] text-slate-500 font-medium">
              · {isAdmin ? 'admin editable point weights' : 'official scoring guide'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className={`${CAPSULE_TRACK_COMPACT_CLS} text-[11px] flex-wrap`} role="tablist" aria-label="KPI category filter">
              {(['ALL', 'POS Terminal', 'Sound Box', 'KHQR', 'Credit Card', 'Merchant Visit', 'SUPPORT'] as const).map((c) => {
                const active = catFilter === c;
                const label = c === 'ALL' ? 'All categories' : c === 'SUPPORT' ? (isReg ? 'Regional Support' : 'HO Support') : c;
                return (
                  <button
                    key={c}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setCatFilter(c)}
                    className={`relative px-2.5 py-1 rounded-full cursor-pointer transition-colors whitespace-nowrap ${
                      active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                    }`}
                  >
                    {active && (
                      <PillMotion
                        layoutId="kpi-rules-cat-pill"
                        aria-hidden
                        transition={SPRING_TAB_PILL}
                        className={CAPSULE_PILL_CLS}
                      />
                    )}
                    <span className="relative z-10">{label}</span>
                  </button>
                );
              })}
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={handleSyncCheck}
                disabled={Boolean(syncBusy)}
                data-kpi-sync
                title="Find every Merchant Visit app task (visits, POS Terminal and Sound Box forms) that has no KPI task yet and add it"
                className="btn btn-secondary text-xs py-1.5 px-3 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncBusy === 'check' ? 'animate-spin' : ''}`} /> Sync from Merchant Visit
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAdd((s) => !s)}
                className="btn btn-primary text-xs py-1.5 px-3 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add KPI Task
              </button>
            )}
          </div>
        </div>

        {isAdmin && showAdd && (
          <div className="p-4 border-b border-slate-200 bg-slate-50/70">
            <form onSubmit={handleAddRule} className={newBo ? 'block' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end'}>
              <label className="sm:col-span-2 lg:col-span-6 flex items-start gap-2 text-xs text-slate-700 cursor-pointer" data-kpi-bo-toggle>
                <input
                  type="checkbox"
                  checked={newBo}
                  onChange={(e) => {
                    const on = e.target.checked;
                    setNewBo(on);
                    setNewCode(on ? hoTaskCode(newSub, region) : newCat === 'Merchant Visit' && newSub.trim() ? mvCodeOf(newSub) : '');
                  }}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-semibold">Back Office task · {HO_REGION_LABEL[region]}</span>
                  <span className="text-slate-500"> · recorded in the portal, not in the Merchant Visit app: each portal user records their own in My Daily KPI (sidebar); it counts in KPI Performance like any task. </span>
                  <span className="text-slate-700" data-kpi-bo-region={region}>Only for {HO_REGION_LABEL[region]} portal users (Staff Accounts → User type); {region === 'REG' ? 'Phnom Penh' : 'Regional'} tasks are on the {region === 'REG' ? 'Phnom Penh' : 'Regional'} tab. </span>
                  <span className="text-slate-500">The code is made from the task name. Add several at once below.</span>
                </span>
              </label>
              {!newBo && (<>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Task Code</label>
                <input
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  readOnly={newBo}
                  placeholder="e.g. POS_TRAINING"
                  className={`w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 font-mono uppercase ${newBo ? 'bg-slate-100 text-slate-500' : 'bg-white'}`}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Category</label>
                <select
                  value={newCat}
                  onChange={(e) => {
                    const c = e.target.value as KpiCategory;
                    setNewCat(c);
                    if (c === 'Merchant Visit' && newSub.trim() && !newBo) setNewCode(mvCodeOf(newSub));
                  }}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                >
                  <option value="POS Terminal">POS Terminal</option>
                  <option value="Sound Box">Sound Box</option>
                  <option value="KHQR">KHQR</option>
                  <option value="Credit Card">Credit Card</option>
                  <option value="Merchant Visit">Merchant Visit</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Sub-Category / Task Name</label>
                <input
                  value={newSub}
                  onChange={(e) => {
                    setNewSub(e.target.value);
                    if (newBo) setNewCode(hoTaskCode(e.target.value, region));
                    else if (newCat === 'Merchant Visit') setNewCode(mvCodeOf(e.target.value));
                  }}
                  placeholder={newCat === 'Merchant Visit' ? 'The activity name, exactly as in the app (e.g. Account Opening)' : 'e.g. Merchant Staff Training'}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Description / Rule</label>
                <input
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="How this task is verified"
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">KPI Points</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={newPts}
                    onChange={(e) => setNewPts(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Unit</label>
                  <input
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="submit" disabled={savingCode === 'NEW'} className="btn btn-primary text-xs py-1.5 px-3 flex-1 justify-center">
                  {savingCode === 'NEW' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
                </button>
                <button type="button" onClick={() => setShowAdd(false)} className="btn btn-secondary text-xs py-1.5 px-2.5">Cancel</button>
              </div>
              </>)}
            </form>
            {newBo && (
              <BackOfficeTaskBatch
                key={region}
                region={region}
                existingCodes={existingCodes}
                defaultCategory={newCat}
                onSaved={onRuleSaved}
                onClose={() => { setShowAdd(false); setNewBo(false); setNewCode(''); setNewSub(''); }}
                toast={toast}
              />
            )}
          </div>
        )}

        <div className="overflow-x-auto overflow-y-hidden min-h-[380px] transition-all">
          <table className="w-full text-left border-collapse min-w-[900px]">
            <thead>
              <tr className="glass-table-thead navy-header-bar bg-[#002F4A] text-white text-[11px] font-medium uppercase tracking-wider">
                <th className="py-2.5 px-3.5 text-right w-12">No.</th>
                <SortTh k="category" sort={ruleSort} onSort={toggleRuleSort} className="py-2.5 px-3.5 whitespace-nowrap">Category</SortTh>
                <SortTh k="subCategory" sort={ruleSort} onSort={toggleRuleSort} className="py-2.5 px-3.5 whitespace-nowrap">Sub-Category / KPI Task</SortTh>
                <SortTh k="description" sort={ruleSort} onSort={toggleRuleSort} className="py-2.5 px-3.5 whitespace-nowrap">Verification &amp; Source Rule</SortTh>
                <SortTh k="unit" sort={ruleSort} onSort={toggleRuleSort} className="py-2.5 px-3.5 whitespace-nowrap">Unit</SortTh>
                <SortTh k="points" sort={ruleSort} onSort={toggleRuleSort} align="right" className="py-2.5 px-3.5 text-right whitespace-nowrap">
                  {isReg ? 'Regional Point' : 'KPI Point'}
                </SortTh>
                <SortTh k="status" sort={ruleSort} onSort={toggleRuleSort} align="center" className="py-2.5 px-3.5 text-center whitespace-nowrap">Status</SortTh>
                {isAdmin && <th className="py-2.5 px-3.5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/90 text-[13px] text-slate-700 silk-rows">
              {sortedRules.map((r, i) => (
                <KpiRuleRow
                  key={r.code}
                  rule={r}
                  index={i}
                  isAdmin={isAdmin}
                  onSaveRule={saveRule}
                  onRequestDelete={setDeleteTarget}
                  savingCode={savingCode}
                  deletingCode={deletingCode}
                  isNew={newlySynced.has(r.code)}
                  region={region}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {syncPreview && (
        createPortal(
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kpi-sync-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !syncBusy) setSyncPreview(null);
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-sky-50 border border-sky-200 flex items-center justify-center text-sky-700 shrink-0">
                  <RefreshCw className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="kpi-sync-title" className="text-sm font-bold text-slate-900">Sync KPI tasks from Merchant Visit</h3>
                  <p className="text-[11px] text-slate-500">
                    {syncPreview.activitiesChecked} task type(s) in the app · {syncPreview.alreadyHaveRule} already have a KPI task
                  </p>
                </div>
              </div>
              <button type="button" aria-label="Close" disabled={Boolean(syncBusy)} onClick={() => setSyncPreview(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer disabled:opacity-50">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-5 py-4 overflow-y-auto flex flex-col gap-3 text-xs">
              {syncPreview.candidates.length > 0 ? (
                <>
                  <p className="text-slate-600">
                    These Merchant Visit app tasks have <span className="font-semibold">no KPI task of their own yet</span>. They will be added
                    <span className="font-semibold"> Inactive</span>: no KPI total changes until you check the points and switch them on.
                    Visit activities start at 0 pts; POS Terminal / Sound Box form tasks (e.g. Sound Box Maintenance) start at the points they earn today.
                  </p>
                  <ul className="rounded-xl border border-slate-200 divide-y divide-slate-100" data-kpi-sync-list>
                    {syncPreview.candidates.map((c) => (
                      <li key={c.code} className="px-3 py-2 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{c.subCategory}</div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">{c.code} · {c.category}{c.source === 'field' ? ' · POS / SB form' : ''}</div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-semibold text-slate-800 tabular-nums">{c.visits.toLocaleString('en-US')} visit(s){c.points != null ? ` · ${c.points} pts` : ''}</div>
                          {c.lastSeen && <div className="text-[11px] text-slate-500">last {new Date(c.lastSeen).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</div>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-slate-600">Every Merchant Visit app task already has a KPI task, except the ones you deleted.</p>
              )}
              {syncPreview.deletedSkipped.length > 0 && (
                <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2.5 cursor-pointer">
                  <input type="checkbox" checked={syncIncludeDeleted} onChange={(e) => setSyncIncludeDeleted(e.target.checked)} className="mt-0.5" data-kpi-sync-include-deleted />
                  <span className="text-amber-900">
                    Also bring back {syncPreview.deletedSkipped.length} task(s) you deleted, with their old points and setting:{' '}
                    <span className="font-semibold">{syncPreview.deletedSkipped.map((d) => d.subCategory).join(', ')}</span>
                  </span>
                </label>
              )}
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setSyncPreview(null)} disabled={Boolean(syncBusy)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={handleSyncApply} data-kpi-sync-apply
                disabled={Boolean(syncBusy) || (!syncPreview.candidates.length && !syncIncludeDeleted)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition">
                {syncBusy === 'apply' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Add {syncPreview.candidates.length + (syncIncludeDeleted ? syncPreview.deletedSkipped.length : 0)} KPI task(s)
              </button>
            </div>
          </div>
        </div>,
        document.body
        )
      )}

      {deleteTarget && (
        createPortal(
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-kpi-rule-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingCode) setDeleteTarget(null);
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="delete-kpi-rule-title" className="text-sm font-bold text-slate-900">
                    Delete KPI Type
                  </h3>
                  <p className="text-[11px] text-slate-500">Permanent rule removal</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !deletingCode && setDeleteTarget(null)}
                disabled={Boolean(deletingCode)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                aria-label="Close delete dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 text-sm">{deleteTarget.subCategory}</span>
                  <span className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md border shrink-0 ${(isHoTaskCode(deleteTarget.code) ? CAT_COLORS.Other : (CAT_COLORS[deleteTarget.category] || CAT_COLORS.Other)).badge}`}>
                    {isHoTaskCode(deleteTarget.code) ? 'Back Office' : deleteTarget.category}
                  </span>
                </div>
                <div className="text-slate-600">
                  Code: <span className="font-mono font-semibold text-slate-800">{deleteTarget.code}</span>
                  {' · '}
                  Weight: <span className="font-semibold text-slate-800 tabular-nums">{fmtPts(deleteTarget.points)} pts</span>{' '}
                  <span className="text-slate-500">({deleteTarget.unit})</span>
                </div>
                {deleteTarget.description && (
                  <div className="text-[11px] text-slate-500 leading-snug">{deleteTarget.description}</div>
                )}
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                This permanently removes <span className="font-semibold text-slate-800">{deleteTarget.subCategory}</span> from KPI Points &amp; Rules and stops counting it toward KPI points and tasks. Underlying activity submissions and the Audit Trail are preserved. &quot;Sync from Merchant Visit&quot; will not add it back unless you choose to.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={Boolean(deletingCode)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-kpi-confirm-delete={deleteTarget.code}
                onClick={handleConfirmDeleteRule}
                disabled={Boolean(deletingCode)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {deletingCode ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {deletingCode ? 'Deleting...' : 'Delete KPI Type'}
              </button>
            </div>
          </div>
        </div>,
        document.body
        )
      )}
    </div>
  );
});
