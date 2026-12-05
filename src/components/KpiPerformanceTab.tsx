import React, { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { buildAnnularArcPath } from './Charts';
import {
  Trophy, BarChart3, Building2, Users, Calendar, Layers, Award, Search, RefreshCw, Loader2,
  ChevronDown, ChevronLeft, ChevronRight, Cpu, Volume2, QrCode, CreditCard, TrendingUp, TrendingDown, Target,
  Sun, CheckSquare, Diamond, X, ArrowUpDown, ArrowUp, ArrowDown, ShieldCheck,
  ClipboardList, List, MapPin, Tent, GripVertical, Briefcase,
} from 'lucide-react';
import {
  Bar, Cell, XAxis, YAxis, Tooltip, CartesianGrid, ComposedChart, ReferenceArea,
} from 'recharts';
import { Branch, User, UserRole } from '../types';
import { Pager } from './Pager';
import { usePager } from '../utils/usePager';
import { useLatestFn } from '../utils/useLatestFn';
import { ClearFiltersButton } from './ClearFiltersButton';
import { ExportCsvButton } from './ExportCsvButton';
import { downloadCsv } from '../utils/exportCsv';
import { getHoSupportSet, getRegionalSupportSet, getSpecialShiftSet, getManagementExemptSet, isStaffManagementExempt, KPI_MANAGEMENT_EXEMPT_EVENT, loadManagementList, watchManagementList } from '../utils/kpiManagementUtils';
import { fetchTeamLeads } from '../services/kpiTeamLeadService';
import { getCachedStaff, loadStaff, onStaffList } from '../services/staffCache';
import type { StaffAccount } from '../services/supabaseService';
import { normalizeStaffName } from '../utils/staffUtils';
import { isPhnomPenhBranch, isRegionalStaff, branchLookup } from '../utils/fieldScope';
import { useMvStaff, mvStaffRegionMap } from '../services/mvStaffService';
import { computeKpiPointsByRegion, addRawCounts, subtractRawCounts } from '../utils/kpiPoints';
import {
  KpiCategory, KpiPeriod, KPI_PERIOD_LABEL, kpiPeriodRange, kpiCustomRange, ppYmdOf, KpiPointRule, KpiDashboardData,
  KpiRawCounts, computeKpiPoints, isBoothEventCode, addExtraCounts, rulePts, fetchKpiSummary, fetchKpiOlderDays, getCachedKpiSummary, prefetchKpi,
  KpiDailyBranchRaw, KpiDailyStaffRaw, KpiTimeBucketRaw, kpiRegionalRuleMap, kpiTargetsForRegion, kpiHasRegionalPoints,
  kpiGradeForStaff, kpiDefaultGrade, kpiGradeStaffTarget, type KpiRegionalGrade,
} from '../services/kpiService';
import { isHoTaskCode } from '../services/hoSupportService';
import { getCambodiaHoliday, getMonthWorkDaysSummary, isWeekendDay } from '../utils/cambodiaHolidays';
import { todayPP, addDaysYmd, diffDaysYmd, formatRangeLabelPP } from '../utils/time';
import { SPRING_TAB_PILL, SHARED_LAYOUT_IDS, ACCORDION_EXPAND_VARIANTS } from '../utils/animationRules';
import {
  PillMotion,
  CAPSULE_TRACK_CLS,
  CAPSULE_TRACK_COMPACT_CLS,
  CAPSULE_PILL_CLS,
  CAPSULE_BTN_ACTIVE_CLS,
  CAPSULE_BTN_INACTIVE_CLS,
  CAPSULE_COUNT_ACTIVE_CLS,
  CAPSULE_COUNT_INACTIVE_CLS,
} from './PillMotion';
import { AfterPaint } from './AfterPaint';
import { MeasuredChart } from './MeasuredChart';
import { onPortalSync, createRefreshScheduler } from '../utils/portalSync';

const SPRING = { type: 'spring', stiffness: 500, damping: 32, mass: 0.55 } as const;

type KpiView = 'all' | 'branches' | 'staff' | 'timeline' | 'top10';
type Granularity = 'daily' | 'weekly' | 'monthly' | 'quarterly';
type KpiRating = 'Outstanding' | 'Meet Target' | 'Near/Below Target' | 'Needs Improvement' | 'Management (Exempt)';

function getKpiRating(pct: number, isManagement = false): KpiRating {
  if (isManagement) return 'Management (Exempt)';
  if (pct >= 120) return 'Outstanding';
  if (pct >= 100) return 'Meet Target';
  if (pct >= 70) return 'Near/Below Target';
  return 'Needs Improvement';
}

// (27 Nov 2026) name and branch get the room (shown in full), figures are narrower, Status fits its widest label
const KPI_BRANCH_GRID =
  'grid items-center gap-x-1.5 grid-cols-[24px_minmax(150px,1.7fr)_minmax(40px,0.32fr)_minmax(50px,0.56fr)_minmax(50px,0.56fr)_minmax(50px,0.56fr)_minmax(50px,0.56fr)_minmax(62px,0.58fr)_minmax(54px,0.58fr)_minmax(50px,0.52fr)_minmax(44px,0.42fr)_minmax(58px,0.6fr)_minmax(50px,0.44fr)_minmax(142px,0.95fr)_14px]';
const KPI_BRANCH_TASK_GRID =
  'grid items-center gap-x-1.5 grid-cols-[24px_minmax(145px,1.6fr)_minmax(40px,0.32fr)_minmax(86px,0.75fr)_minmax(48px,0.52fr)_minmax(48px,0.52fr)_minmax(48px,0.52fr)_minmax(48px,0.52fr)_minmax(58px,0.55fr)_minmax(52px,0.54fr)_minmax(48px,0.5fr)_minmax(44px,0.42fr)_minmax(56px,0.58fr)_minmax(50px,0.44fr)_minmax(136px,0.9fr)_14px]';

const KPI_STAFF_GRID =
  'grid items-center gap-x-1.5 grid-cols-[24px_minmax(145px,1.55fr)_minmax(58px,0.48fr)_minmax(120px,1.3fr)_minmax(48px,0.54fr)_minmax(48px,0.54fr)_minmax(48px,0.54fr)_minmax(48px,0.54fr)_minmax(62px,0.58fr)_minmax(52px,0.56fr)_minmax(42px,0.42fr)_minmax(56px,0.58fr)_minmax(50px,0.44fr)_minmax(142px,0.95fr)_14px]';
const KPI_STAFF_TASK_GRID =
  'grid items-center gap-x-1.5 grid-cols-[24px_minmax(138px,1.45fr)_minmax(56px,0.46fr)_minmax(112px,1.18fr)_minmax(86px,0.75fr)_minmax(46px,0.5fr)_minmax(46px,0.5fr)_minmax(46px,0.5fr)_minmax(46px,0.5fr)_minmax(58px,0.54fr)_minmax(50px,0.52fr)_minmax(42px,0.42fr)_minmax(56px,0.56fr)_minmax(50px,0.44fr)_minmax(136px,0.9fr)_14px]';

// Balanced proportional column widths for Top 10 Leaderboard tables (100% total prevents oversized text-column voids)
const TOP10_STAFF_COL_WIDTHS = [
  '2.5%', '10%', '4.5%', '12%', '6%',
  '8%', '7.6%', '7.2%', '7.8%', '8%', '7.4%',
  '6.6%', '6.2%', '6.2%',
] as const;

const TOP10_BRANCH_COL_WIDTHS = [
  '2.5%', '12%', '6%', '6%',
  '8%', '7.6%', '7.2%', '7.8%', '8%', '7.4%',
  '7.5%', '7%', '6.5%', '6.5%',
] as const;

/** (27 Nov 2026) Booth Event is shown as its own category on this page (on the server it is a Merchant Visit task). */
type KpiViewCategory = KpiCategory | 'Booth Event' | 'Back Office';
const SPLIT_BOOTH = { splitBooth: true } as const;

const CAT_COLORS: Record<KpiViewCategory, { hex: string; badge: string; bar: string; dot: string; Icon: React.ElementType }> = {
  'POS Terminal': { hex: '#184e77', badge: 'bg-[#184e77]/10 text-[#184e77] border-[#184e77]/20 font-semibold', bar: 'bg-[#184e77]', dot: 'bg-[#184e77]', Icon: Cpu },
  'Sound Box': { hex: '#4F518C', badge: 'bg-[#4F518C]/10 text-[#4F518C] border-[#4F518C]/20', bar: 'bg-[#4F518C]', dot: 'bg-[#4F518C]', Icon: Volume2 },
  KHQR: { hex: '#1e6091', badge: 'bg-[#1e6091]/10 text-[#1e6091] border-[#1e6091]/20', bar: 'bg-[#1e6091]', dot: 'bg-[#1e6091]', Icon: QrCode },
  'Credit Card': { hex: '#f59e0b', badge: 'bg-amber-50 text-amber-700 border-amber-200/90', bar: 'bg-[#f59e0b]', dot: 'bg-[#f59e0b]', Icon: CreditCard },
  'Merchant Visit': { hex: '#2d6a4f', badge: 'bg-[#2d6a4f]/10 text-[#2d6a4f] border-[#2d6a4f]/20 font-semibold', bar: 'bg-[#2d6a4f]', dot: 'bg-[#2d6a4f]', Icon: ClipboardList },
  'Booth Event': { hex: '#b5446e', badge: 'bg-[#b5446e]/10 text-[#b5446e] border-[#b5446e]/20 font-semibold', bar: 'bg-[#b5446e]', dot: 'bg-[#b5446e]', Icon: Tent },
  'Back Office': { hex: '#64748b', badge: 'bg-slate-50 text-slate-600 border-slate-200', bar: 'bg-slate-500', dot: 'bg-slate-500', Icon: Briefcase },
  Other: { hex: '#64748b', badge: 'bg-slate-50 text-slate-600 border-slate-200', bar: 'bg-slate-500', dot: 'bg-slate-500', Icon: Layers },
};

const isPointsOnlyBonusRule = (code: string): boolean =>
  code === 'KHQR_PRINT_LAMINATE' || code === 'KHQR_MATERIAL';

const subCatTaskVolume = (sc: { code: string; count: number }): number =>
  isPointsOnlyBonusRule(sc.code) ? 0 : sc.count;

const formatSubCatSharePct = (v: number): string =>
  v >= 1 ? `${Math.round(v)}%` : v > 0 ? `${v.toFixed(1)}%` : '0%';

const STAFF_LOCATION_KEY = 'staff_locations_map_v1';
const KPI_CAT_CARDS_ORDER_KEY = 'kpi_category_cards_order_v1';
const DEFAULT_KPI_CAT_ORDER: KpiViewCategory[] = [
  'KHQR',
  'Sound Box',
  'Credit Card',
  'POS Terminal',
  'Merchant Visit',
];

function loadKpiCatOrder(): KpiViewCategory[] {
  try {
    const raw = localStorage.getItem(KPI_CAT_CARDS_ORDER_KEY);
    if (!raw) return DEFAULT_KPI_CAT_ORDER;
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === DEFAULT_KPI_CAT_ORDER.length &&
      DEFAULT_KPI_CAT_ORDER.every((c) => parsed.includes(c))
    ) {
      return parsed as KpiViewCategory[];
    }
  } catch { /* ignore */ }
  return DEFAULT_KPI_CAT_ORDER;
}

function loadLocationOverrides(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STAFF_LOCATION_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

interface PpDirMember {
  empId: string;
  name: string;
  branchId: string;
  position: string;
  role: string;
  isManagement: boolean;
  /** (2 Dec 2026) Regional staff (Merchant Visit Staff tab "Region", else the branch's region) */
  isRegional: boolean;
  /** (3 Dec 2026) the branch / unit as written in the Merchant Visit Staff tab, used when the branch list has no name for it */
  branchName?: string;
  /** (3 Dec 2026) KPI role Special Shift (a Phnom Penh staff member shown under 100 Special Shift) */
  isSpecialShift?: boolean;
}

/** (2 Dec 2026) KPI Performance shows All staff, Phnom Penh only or Regional only */
type KpiRegionView = 'ALL' | 'PP' | 'REG' | 'SS';   // (3 Dec 2026) SS = Special Shift staff only
const KPI_REGION_KEY = 'kpi_region_view_v1';
const KPI_REGION_TABS: Array<{ id: KpiRegionView; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'PP', label: 'Phnom Penh' },
  { id: 'REG', label: 'Regional' },
  { id: 'SS', label: 'Special Shift' },
];

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return `${MONTH_NAMES[m - 1] || m} ${y}`;
}
function monthShortParts(ym: string): { shortMonth: string; year: string } {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return { shortMonth: ym, year: '' };
  return { shortMonth: MONTH_NAMES[m - 1] || String(m), year: String(y) };
}
function emptyRawCounts(): KpiRawCounts {
  return {
    posInstall: 0, posReplace: 0, posBattery: 0,
    sbInstall: 0, sbReplace: 0, sbMaint: 0, sbReturn: 0,
    khqrInstall: 0, khqrReplace: 0, khqrMaterials: 0,
    ccPrimary: 0, ccSupp: 0,
    adjPts: 0,
    adjBooth: 0,
    boPos: 0, boSb: 0, boKhqr: 0, boCc: 0, boMv: 0,
  };
}
function accumulateRawCounts(acc: KpiRawCounts, src: KpiRawCounts): void {
  acc.posInstall += src.posInstall || 0;
  acc.posReplace += src.posReplace || 0;
  acc.posBattery += src.posBattery || 0;
  acc.sbInstall += src.sbInstall || 0;
  acc.sbReplace += src.sbReplace || 0;
  acc.sbMaint += src.sbMaint || 0;
  acc.sbReturn += src.sbReturn || 0;
  acc.khqrInstall += src.khqrInstall || 0;
  acc.khqrReplace += src.khqrReplace || 0;
  acc.khqrMaterials += src.khqrMaterials || 0;
  acc.ccPrimary += src.ccPrimary || 0;
  acc.ccSupp += src.ccSupp || 0;
  acc.adjPts = (acc.adjPts || 0) + (src.adjPts || 0);
  acc.adjBooth = (acc.adjBooth || 0) + (src.adjBooth || 0);
  acc.boPos = (acc.boPos || 0) + (src.boPos || 0);
  acc.boSb = (acc.boSb || 0) + (src.boSb || 0);
  acc.boKhqr = (acc.boKhqr || 0) + (src.boKhqr || 0);
  acc.boCc = (acc.boCc || 0) + (src.boCc || 0);
  acc.boMv = (acc.boMv || 0) + (src.boMv || 0);
  addExtraCounts(acc, src);
}
function pickCategoryKpiVal(
  pts: ReturnType<typeof computeKpiPoints>,
  cat: 'ALL' | KpiViewCategory,
  isTask: boolean
): number {
  switch (cat) {
    case 'POS Terminal': return isTask ? pts.posTasks : pts.posPoints;
    case 'Sound Box': return isTask ? pts.sbTasks : pts.sbPoints;
    case 'KHQR': return isTask ? pts.khqrTasks : pts.khqrPoints;
    case 'Credit Card': return isTask ? pts.ccTasks : pts.ccPoints;
    case 'Merchant Visit': return isTask ? pts.mvTasks : pts.mvPoints;
    case 'Booth Event': return isTask ? pts.boothTasks : pts.boothPoints;
    default: return isTask ? pts.totalTasks : pts.totalPoints;
  }
}

interface SubCategoryItem {
  code: string;
  category: KpiViewCategory;
  label: string;
  count: number;
  unitPts: number;
  points: number;
  unit: string;
}

const STATIC_SUBCATEGORY_DEFS: ReadonlyArray<{
  code: string;
  category: KpiViewCategory;
  defaultLabel: string;
  unit: string;
  getCount: (r: KpiRawCounts) => number;
}> = [
  { code: 'POS_INSTALL', category: 'POS Terminal', defaultLabel: 'POS New Installation', unit: 'terminals', getCount: (r) => r.posInstall || 0 },
  { code: 'POS_REPLACE', category: 'POS Terminal', defaultLabel: 'POS Replacement / Swap', unit: 'swaps', getCount: (r) => r.posReplace || 0 },
  { code: 'POS_BATTERY', category: 'POS Terminal', defaultLabel: 'POS Battery Replacement', unit: 'batteries', getCount: (r) => r.posBattery || 0 },
  { code: 'POS_MAINT', category: 'POS Terminal', defaultLabel: 'POS Operational Support', unit: 'visits', getCount: (r) => Number(r.extra?.['POS_MAINT']) || Number(r.posMaint) || 0 },
  { code: 'POS_OP_INSPECT', category: 'POS Terminal', defaultLabel: 'POS Terminal Inspection', unit: 'visits', getCount: (r) => Number(r.extra?.['POS_OP_INSPECT']) || 0 },
  { code: 'POS_OP_TRAIN', category: 'POS Terminal', defaultLabel: 'Refreshment Training', unit: 'visits', getCount: (r) => Number(r.extra?.['POS_OP_TRAIN']) || 0 },
  { code: 'POS_OP_PAPER', category: 'POS Terminal', defaultLabel: 'Request Paper Roll', unit: 'visits', getCount: (r) => Number(r.extra?.['POS_OP_PAPER']) || 0 },
  { code: 'POS_OP_ADD_MAT', category: 'POS Terminal', defaultLabel: 'Request Add Material', unit: 'visits', getCount: (r) => Number(r.extra?.['POS_OP_ADD_MAT']) || 0 },
  { code: 'POS_OP_RET_MAT', category: 'POS Terminal', defaultLabel: 'Request Return Materials', unit: 'visits', getCount: (r) => Number(r.extra?.['POS_OP_RET_MAT']) || 0 },
  { code: 'POS_OP_OTHERS', category: 'POS Terminal', defaultLabel: 'Others (POS Support)', unit: 'visits', getCount: (r) => Number(r.extra?.['POS_OP_OTHERS']) || 0 },
  { code: 'POS_INACTIVE', category: 'POS Terminal', defaultLabel: 'POS In-Active Maintenance', unit: 'visits', getCount: (r) => Number(r.extra?.['POS_INACTIVE']) || Number(r.posInactive) || 0 },
  { code: 'POS_RETURN', category: 'POS Terminal', defaultLabel: 'POS Return & Terminate', unit: 'terminals', getCount: (r) => Number(r.extra?.['POS_RETURN']) || Number(r.posReturn) || 0 },
  { code: 'POS_ADAPTOR', category: 'POS Terminal', defaultLabel: 'POS AC Adaptor Delivery', unit: 'adaptors', getCount: (r) => Number(r.extra?.['POS_ADAPTOR']) || Number(r.posAdaptor) || 0 },
  { code: 'POS_STAND', category: 'POS Terminal', defaultLabel: 'POS Stand Setup', unit: 'stands', getCount: (r) => Number(r.extra?.['POS_STAND']) || Number(r.posStand) || 0 },
  { code: 'POS_DOCK', category: 'POS Terminal', defaultLabel: 'Charging Dock Installation', unit: 'docks', getCount: (r) => Number(r.extra?.['POS_DOCK']) || Number(r.posDock) || 0 },
  { code: 'SB_INSTALL', category: 'Sound Box', defaultLabel: 'Sound Box New Installation', unit: 'units', getCount: (r) => r.sbInstall || 0 },
  { code: 'SB_REPLACE', category: 'Sound Box', defaultLabel: 'Sound Box Replacement / Swap', unit: 'swaps', getCount: (r) => r.sbReplace || 0 },
  { code: 'SB_MAINTENANCE', category: 'Sound Box', defaultLabel: 'Sound Box Maintenance', unit: 'visits', getCount: (r) => Number(r.extra?.['SB_MAINTENANCE']) || 0 },
  { code: 'SB_MAINT', category: 'Sound Box', defaultLabel: 'Sound Box Operational Support', unit: 'visits', getCount: (r) => r.sbMaint || 0 },
  { code: 'SB_OP_INSPECT', category: 'Sound Box', defaultLabel: 'SB Inspection', unit: 'visits', getCount: (r) => Number(r.extra?.['SB_OP_INSPECT']) || 0 },
  { code: 'SB_OP_TRAIN', category: 'Sound Box', defaultLabel: 'SB Refresh Training', unit: 'visits', getCount: (r) => Number(r.extra?.['SB_OP_TRAIN']) || 0 },
  { code: 'SB_OP_BATTERY', category: 'Sound Box', defaultLabel: 'Battery Replacement', unit: 'batteries', getCount: (r) => Number(r.extra?.['SB_OP_BATTERY']) || 0 },
  { code: 'SB_OP_ADD_MAT', category: 'Sound Box', defaultLabel: 'Add Material', unit: 'visits', getCount: (r) => Number(r.extra?.['SB_OP_ADD_MAT']) || 0 },
  { code: 'SB_OP_RET_MAT', category: 'Sound Box', defaultLabel: 'Returns Material', unit: 'visits', getCount: (r) => Number(r.extra?.['SB_OP_RET_MAT']) || 0 },
  { code: 'SB_OP_OTHERS', category: 'Sound Box', defaultLabel: 'Others (SB Support)', unit: 'visits', getCount: (r) => Number(r.extra?.['SB_OP_OTHERS']) || 0 },
  { code: 'SB_RETURN', category: 'Sound Box', defaultLabel: 'Sound Box Return / Recovery', unit: 'units', getCount: (r) => r.sbReturn || 0 },
  { code: 'SB_ADAPTOR', category: 'Sound Box', defaultLabel: 'Sound Box AC Adaptor Delivery', unit: 'adaptors', getCount: (r) => Number(r.extra?.['SB_ADAPTOR']) || Number(r.sbAdaptor) || 0 },
  { code: 'KHQR_INSTALL', category: 'KHQR', defaultLabel: 'KHQR New Installation', unit: 'merchants', getCount: (r) => r.khqrInstall || 0 },
  { code: 'KHQR_REPLACE', category: 'KHQR', defaultLabel: 'KHQR Replacement', unit: 'merchants', getCount: (r) => r.khqrReplace || 0 },
  { code: 'KHQR_PRINT_LAMINATE', category: 'KHQR', defaultLabel: 'KHQR Print & Laminate', unit: 'submissions', getCount: (r) => (r.khqrInstall || 0) + (r.khqrReplace || 0) },
  { code: 'CC_PRIMARY', category: 'Credit Card', defaultLabel: 'Primary Credit Card Onboarded', unit: 'cards', getCount: (r) => r.ccPrimary || 0 },
  { code: 'CC_SUPP', category: 'Credit Card', defaultLabel: 'Supplementary Card Onboarded', unit: 'supp. cards', getCount: (r) => r.ccSupp || 0 },
  { code: 'CC_ONBOARD_FAIL', category: 'Credit Card', defaultLabel: 'Credit Card Onboarding Failed', unit: 'applications', getCount: (r) => Number(r.extra?.['CC_ONBOARD_FAIL']) || 0 },
];
const STATIC_SUBCATEGORY_MAP = new Map(STATIC_SUBCATEGORY_DEFS.map((d) => [d.code, d]));

function resolveTaskRuleCategory(code: string, ruleMap: Map<string, KpiPointRule>): KpiViewCategory {
  if (isBoothEventCode(code)) return 'Booth Event';
  if (isHoTaskCode(code)) return 'Back Office';
  const stat = STATIC_SUBCATEGORY_MAP.get(code);
  if (stat) return stat.category;
  const rule = ruleMap.get(code);
  if (rule?.category) return rule.category;
  if (code.startsWith('MV_')) return 'Merchant Visit';
  if (code.startsWith('POS_')) return 'POS Terminal';
  if (code.startsWith('SB_')) return 'Sound Box';
  if (code.startsWith('KHQR_')) return 'KHQR';
  if (code.startsWith('CC_')) return 'Credit Card';
  return 'Other';
}

function getTaskMetric(
  r: KpiRawCounts,
  code: string,
  ruleMap: Map<string, KpiPointRule>
): { count: number; points: number; unitPts: number } {
  if (!code || code === 'ALL') return { count: 0, points: 0, unitPts: 0 };
  const stat = STATIC_SUBCATEGORY_MAP.get(code);
  if (stat) {
    const count = stat.getCount(r);
    const unitPts = rulePts(ruleMap, code);
    return { count, unitPts, points: Math.round(count * unitPts * 100) / 100 };
  }
  const count = Number(r.extra?.[code]) || 0;
  const rule = ruleMap.get(code);
  const unitPts = isBoothEventCode(code)
    ? (rule && (rule.active || rule.points > 0) ? rule.points : 0)
    : (rulePts(ruleMap, code) || (rule?.points ?? 1));
  return { count, unitPts, points: Math.round(count * unitPts * 100) / 100 };
}

function buildSubCategoryItems(
  r: KpiRawCounts,
  ruleMap: Map<string, KpiPointRule>,
  includeAdjustments = true
): SubCategoryItem[] {
  const items: SubCategoryItem[] = [];
  if (ruleMap.size > 0) {
    // Mirror the exact rules configured in Settings -> KPI Rules
    ruleMap.forEach((rule, code) => {
      const stat = STATIC_SUBCATEGORY_MAP.get(code);
      const count = stat ? stat.getCount(r) : (Number(r.extra?.[code]) || 0);
      const unitPts = isBoothEventCode(code)
        ? (rule.active || rule.points > 0 ? rule.points : 0)
        : rulePts(ruleMap, code);
      items.push({
        code,
        category: resolveTaskRuleCategory(code, ruleMap),
        label: rule.subCategory || stat?.defaultLabel || code.replace(/^MV_|^POS_|^SB_/, '').replace(/_/g, ' '),
        count,
        unitPts,
        points: count * unitPts,
        unit: stat?.unit || rule.unit || 'visits',
      });
    });
  } else {
    for (const def of STATIC_SUBCATEGORY_DEFS) {
      const count = def.getCount(r);
      const unitPts = rulePts(ruleMap, def.code);
      items.push({
        code: def.code,
        category: def.category,
        label: def.defaultLabel,
        count,
        unitPts,
        points: count * unitPts,
        unit: def.unit,
      });
    }
  }
  if (includeAdjustments) {
    // (22 Nov 2026) Booth Event / Standby VIP: points adjustment for shared booth tags
    const adjBooth = Math.round((Number(r.adjBooth) || 0) * 100) / 100;
    const adj = Math.round(((Number(r.adjPts) || 0) - adjBooth) * 100) / 100;
    if (adjBooth) items.push({ code: 'BOOTH_ADJ', category: 'Booth Event', label: 'Booth Event sharing (same Booth Tag)', count: 0, unitPts: 0, points: adjBooth, unit: 'points' });
    if (adj) items.push({ code: 'BOOTH_STANDBY_ADJ', category: 'Merchant Visit', label: 'Standby VIP adjustment', count: 0, unitPts: 0, points: adj, unit: 'points' });
  }
  return items
    .map((it) => ({ ...it, points: Math.round(it.points * 100) / 100 }))
    .sort((a, b) => b.points - a.points || b.count - a.count || a.label.localeCompare(b.label));
}
/** (2 Dec 2026) The task breakdown of a total that mixes Phnom Penh and Regional staff: the Regional part (`rawReg`, part
 *  of `raw`) with the Regional points, the rest with the Phnom Penh points; one line per task (pts/task = the average). */
function buildSubCategoryItemsByRegion(
  raw: KpiRawCounts,
  rawReg: KpiRawCounts | null | undefined,
  ruleMap: Map<string, KpiPointRule>,
  regionalRuleMap: Map<string, KpiPointRule>
): SubCategoryItem[] {
  if (!rawReg || ruleMap === regionalRuleMap) return buildSubCategoryItems(raw, ruleMap, false);
  const merged = new Map<string, SubCategoryItem>();
  for (const it of buildSubCategoryItems(subtractRawCounts(raw, rawReg), ruleMap, false)) merged.set(it.code, { ...it });
  for (const it of buildSubCategoryItems(rawReg, regionalRuleMap, false)) {
    const cur = merged.get(it.code);
    if (!cur) { merged.set(it.code, { ...it }); continue; }
    cur.count += it.count;
    cur.points += it.points;
    if (cur.count > 0) cur.unitPts = Math.round((cur.points / cur.count) * 100) / 100;
  }
  return Array.from(merged.values())
    .map((it) => ({ ...it, points: Math.round(it.points * 100) / 100 }))
    .sort((a, b) => b.points - a.points || b.count - a.count || a.label.localeCompare(b.label));
}
/** (27 Nov 2026) day tooltips: Merchant Visit without the Booth Event days, then the Booth Event days */
function mvBoothNote(raw?: { mvTasks?: number; boothTasks?: number } | null): string {
  const booth = Number(raw?.boothTasks) || 0;
  const mv = Math.max(0, (Number(raw?.mvTasks) || 0) - booth);
  return `${mv > 0 ? ` · MV: ${mv}` : ''}${booth > 0 ? ` · Booth Event: ${booth}` : ''}`;
}
function fmtShortDate(ymd: string): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!m || !d) return ymd;
  return `${MONTH_NAMES[m - 1] || parts[1]} ${String(d).padStart(2, '0')}`;
}

const NF_PTS = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 });   // reused (same text as toLocaleString)
const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;
const fmtPts = (n: number) => NF_PTS.format(round2(n));
const NF_INT = new Intl.NumberFormat('en-US');
const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const fmtInt = (n: number) => NF_INT.format(n);

/**
 * (3 Dec 2026) Search: digits only = a Staff ID or a branch code (matches from the start: "105" finds branch 105 and
 * Staff IDs starting 105); anything else = name, ID, branch or position containing the text.
 */
const isCodeQuery = (q: string) => /^\d+$/.test(q);
function matchStaffQuery(q: string, s: { staffId?: string; staffName?: string; branchId?: string; branchName?: string; position?: string }): boolean {
  if (!q) return true;
  if (isCodeQuery(q)) return String(s.staffId || '').startsWith(q) || String(s.branchId || '').startsWith(q);
  return `${s.staffId || ''} ${s.staffName || ''} ${s.branchId || ''} ${s.branchName || ''} ${s.position || ''}`.toLowerCase().includes(q);
}
function matchBranchQuery(q: string, branchId: string, branchName: string): boolean {
  if (!q) return true;
  if (isCodeQuery(q)) return String(branchId || '').startsWith(q);
  return `${branchId} ${branchName}`.toLowerCase().includes(q);
}

function cleanBranchName(name: string, _stripSuffix = false): string {
  const base = (name || '')
    .replace(/^Code\s+\d+\s*[·-]\s*|^\d{3}\s*[-·]\s*/i, '')
    .trim();
  if (!base || base.toLowerCase() === 'unassigned') return 'Unassigned';
  if (/^head\s*office(\s+branch)?$/i.test(base)) return 'Head Office'; // (3 Dec 2026) Head Office is not a branch
  if (/^special\s+shift$/i.test(base)) return 'Special Shift'; // (3 Dec 2026) nor is Special Shift (code 100)
  if (/^Branch\s+\d+/i.test(base) || /\bbranch$/i.test(base)) {
    return base;
  }
  return `${base} Branch`;
}

function fmtBranchLabel(branchId: string, branchName: string, _short = false): string {
  const clean = cleanBranchName(branchName);
  if (!branchId || branchId === 'UNASSIGNED') return clean;
  if (clean.endsWith(`(${branchId})`)) return clean;
  return `${clean} (${branchId})`;
}

/**
 * (3 Dec 2026) "524-Ponhea Kraek District Branch" -> code 524 + name; "Regional Support" -> no code + name.
 * A staff member whose branch is not (yet) in the portal's branch list still shows their own branch, never "Unassigned".
 */
function splitBranchText(text?: string | null): { code: string; name: string } {
  const t = String(text || '').trim();
  const m = t.match(/^(\d{3})\s*[-·:]?\s*(.*)$/);
  return m ? { code: m[1], name: m[2].trim() } : { code: '', name: t };
}

/** the small line under a branch name: its code; a unit with no code (e.g. Regional Support): "No branch code" */
function branchCodeLine(id?: string | null, name?: string | null): string {
  if (id && id !== 'UNASSIGNED' && id.toLowerCase() !== 'unassigned') return id;
  const n = String(name || '').trim();
  return n && n.toLowerCase() !== 'unassigned' ? 'No branch code' : 'Unassigned';
}

function fmtBranchCode(id?: string | null): string {
  if (!id || id === 'UNASSIGNED' || id.toLowerCase() === 'unassigned') return '—';
  return id;
}

/**
 * Ensures that daily time-series data always contains every calendar date
 * in the requested period (or up to today), populating zero-activity placeholder
 * buckets so dates without data are never omitted from graphs and tables.
 */
function buildDailyContiguousSeries(
  rawDaily: KpiTimeBucketRaw[] | undefined,
  period: KpiPeriod,
  range: { from: string | null; to: string | null }
): KpiTimeBucketRaw[] {
  const today = todayPP(); // 'YYYY-MM-DD'
  const map = new Map<string, KpiTimeBucketRaw>();
  let minRecorded: string | null = null;
  let maxRecorded: string | null = null;

  for (const row of rawDaily || []) {
    if (row && row.period) {
      map.set(row.period, row);
      if (!minRecorded || row.period < minRecorded) minRecorded = row.period;
      if (!maxRecorded || row.period > maxRecorded) maxRecorded = row.period;
    }
  }

  // Determine start date
  let startIso: string;
  if (range.from) {
    startIso = ppYmdOf(range.from);
  } else if (minRecorded) {
    startIso = minRecorded;
  } else {
    // Fallback: 29 days before today
    const [y, m, d] = today.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() - 29);
    startIso = dt.toISOString().split('T')[0];
  }

  // Determine end date
  let endIso: string;
  if (range.to) {
    // range.to is an exclusive midnight (+07:00) boundary; subtract 1 calendar day
    endIso = addDaysYmd(ppYmdOf(range.to), -1);
  } else if (period === 'WEEK') {
    // Show entire week Monday through Sunday
    const [sy, sm, sd] = startIso.split('-').map(Number);
    const dt = new Date(Date.UTC(sy, sm - 1, sd));
    dt.setUTCDate(dt.getUTCDate() + 6);
    endIso = dt.toISOString().split('T')[0];
  } else {
    // Upper bound is at least today (or latest recorded date if in the future)
    endIso = maxRecorded && maxRecorded > today ? maxRecorded : today;
  }

  // Safety check: ensure startIso <= endIso
  if (startIso > endIso) {
    startIso = endIso;
  }

  // Generate contiguous dates from startIso to endIso
  const result: KpiTimeBucketRaw[] = [];
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));

  while (true) {
    const curIso = cur.toISOString().split('T')[0];
    const existing = map.get(curIso);
    if (existing) {
      result.push(existing);
    } else {
      result.push({
        period: curIso,
        activeBranches: 0,
        activeStaff: 0,
        posInstall: 0,
        posReplace: 0,
        posBattery: 0,
        sbInstall: 0,
        sbReplace: 0,
        sbMaint: 0,
        sbReturn: 0,
        khqrInstall: 0,
        khqrReplace: 0,
        khqrMaterials: 0,
        ccPrimary: 0,
        ccSupp: 0,
      });
    }

    if (curIso >= endIso) break;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }

  // Return descending (newest first) to maintain compatibility with data.daily
  return result.reverse();
}

type KpiMetricMode = 'points' | 'tasks';

function remapMetricSortKey(key: string, next: KpiMetricMode, allowStaffPerRatio: boolean): string {
  if (next === 'tasks') {
    if (key === 'totalPoints') return 'totalTasks';
    if (key.endsWith('Points')) return key.replace(/Points$/, 'Tasks');
    if (allowStaffPerRatio && key === 'ptsPerStaff') return 'tasksPerStaff';
    return key;
  }
  if (key === 'totalTasks') return 'totalPoints';
  if (key.endsWith('Tasks')) return key.replace(/Tasks$/, 'Points');
  if (allowStaffPerRatio && key === 'tasksPerStaff') return 'ptsPerStaff';
  return key;
}

interface KpiTargetComparisonDonutProps {
  periodLabel: string;
  targetLabel: string;
  actualPoints: number;
  targetPoints: number;
  showPacing: boolean;
  pacingRatio: number;
  elapsedWorkDays: number;
  totalWorkDays: number;
  selectedMonth?: string;
  monthOptions?: string[];
  onSelectMonth?: (ym: string) => void;
}

const KT_VB_W = 592;
const KT_VB_H = 348;
const KT_CX = 296;
const KT_CY = 174;
const KT_R_INNER = 88;
const KT_R_OUTER = 104;
const KT_R_TRACK = (KT_R_INNER + KT_R_OUTER) / 2;
const KT_TRACK_W = KT_R_OUTER - KT_R_INNER;
const KT_R_TICK = KT_R_OUTER + 5;

const KpiTargetComparisonDonut = React.memo<KpiTargetComparisonDonutProps>(({
  periodLabel,
  targetLabel,
  actualPoints,
  targetPoints,
  showPacing,
  pacingRatio,
  elapsedWorkDays,
  totalWorkDays,
  selectedMonth,
  monthOptions,
  onSelectMonth,
}) => {
  const [hoveredKey, setHoveredKey] = useState<'actual' | 'remaining' | 'pace' | 'target' | null>(null);
  const shadowFilterId = useId();
  const safeTarget = Math.max(0, targetPoints);
  const safeActual = Math.max(0, actualPoints);
  const gapPts = Math.max(0, safeTarget - safeActual);
  const surplusPts = Math.max(0, safeActual - safeTarget);
  const isMet = safeTarget > 0 && safeActual >= safeTarget;
  const achievementPct = safeTarget > 0 ? Math.min(999, Math.round((safeActual / safeTarget) * 1000) / 10) : 0;
  const gapPct = safeTarget > 0 ? Math.max(0, Math.round((gapPts / safeTarget) * 1000) / 10) : 0;

  const effectivePaceRatio = showPacing ? Math.min(1, Math.max(0.01, pacingRatio)) : 1;
  const expectedPacePct = Math.round(effectivePaceRatio * 1000) / 10;
  const expectedPacePts = Math.round(safeTarget * effectivePaceRatio * 10) / 10;

  const actualColor = isMet ? '#2d6a4f' : '#155484';
  const paceColor = isMet ? '#10b981' : '#7ca2c1';
  const remainingColor = '#94a3b8';
  const actualFrac = safeTarget > 0 ? Math.min(1, safeActual / safeTarget) : 0;
  const paceFrac = showPacing ? Math.min(1, Math.max(0.01, effectivePaceRatio)) : 1;

  interface DonutSlice {
    key: 'actual' | 'pace' | 'remaining';
    f0: number;
    f1: number;
    color: string;
    title: string;
  }

  const ringSlices: DonutSlice[] = (() => {
    if (safeTarget <= 0 || actualFrac <= 0.002) {
      if (showPacing && paceFrac < 0.998) {
        return [
          {
            key: 'pace',
            f0: 0,
            f1: paceFrac,
            color: paceColor,
            title: `Expected Pace (Day ${elapsedWorkDays}/${totalWorkDays}): ${expectedPacePct}% (${fmtPts(expectedPacePts)} pts)`,
          },
          {
            key: 'remaining',
            f0: paceFrac,
            f1: 1,
            color: '#cbd5e1',
            title: `Remaining to Target: ${fmtPts(gapPts)} / ${fmtPts(safeTarget)} pts (${gapPct}% left)`,
          },
        ];
      }
      return [
        {
          key: 'remaining',
          f0: 0,
          f1: 1,
          color: '#cbd5e1',
          title: `Remaining to Target: ${fmtPts(gapPts)} / ${fmtPts(safeTarget)} pts`,
        },
      ];
    }

    if (isMet || actualFrac >= 0.998) {
      return [
        {
          key: 'actual',
          f0: 0,
          f1: 1,
          color: actualColor,
          title: `Actual Achievement: ${fmtPts(safeActual)} pts (${achievementPct}% of ${fmtPts(safeTarget)} target)`,
        },
      ];
    }

    const out: DonutSlice[] = [];
    if (showPacing && actualFrac < paceFrac - 0.004) {
      // Behind pace: Actual (navy) | Pace Gap (amber) | Remaining Beyond Pace (cool slate)
      out.push({
        key: 'actual',
        f0: 0,
        f1: actualFrac,
        color: actualColor,
        title: `Actual Achievement: ${fmtPts(safeActual)} pts (${achievementPct}% of ${fmtPts(safeTarget)} target)`,
      });
      out.push({
        key: 'pace',
        f0: actualFrac,
        f1: paceFrac,
        color: paceColor,
        title: `Pace Gap to Day ${elapsedWorkDays}/${totalWorkDays}: ${fmtPts(Math.max(0, expectedPacePts - safeActual))} pts (${expectedPacePct}% expected)`,
      });
      if (1 - paceFrac > 0.004) {
        out.push({
          key: 'remaining',
          f0: paceFrac,
          f1: 1,
          color: '#cbd5e1',
          title: `Remaining Beyond Pace: ${fmtPts(gapPts)} / ${fmtPts(safeTarget)} pts (${gapPct}% total left)`,
        });
      }
    } else if (showPacing && actualFrac > paceFrac + 0.004) {
      // Ahead of pace: Expected Pace (0 -> paceFrac, glacier steel) | Actual Lead Beyond Pace (paceFrac -> actualFrac, navy) | Remaining (slate)
      out.push({
        key: 'pace',
        f0: 0,
        f1: paceFrac,
        color: paceColor,
        title: `Expected Pace (Day ${elapsedWorkDays}/${totalWorkDays}): ${expectedPacePct}% (${fmtPts(expectedPacePts)} pts)`,
      });
      out.push({
        key: 'actual',
        f0: paceFrac,
        f1: actualFrac,
        color: actualColor,
        title: `Actual Achievement: ${fmtPts(safeActual)} pts (${achievementPct}% of ${fmtPts(safeTarget)} target · +${fmtPts(safeActual - expectedPacePts)} pts ahead of pace)`,
      });
      out.push({
        key: 'remaining',
        f0: actualFrac,
        f1: 1,
        color: '#cbd5e1',
        title: `Remaining to Target: ${fmtPts(gapPts)} / ${fmtPts(safeTarget)} pts (${gapPct}% left)`,
      });
    } else {
      out.push({
        key: 'actual',
        f0: 0,
        f1: actualFrac,
        color: actualColor,
        title: `Actual Achievement: ${fmtPts(safeActual)} pts (${achievementPct}% of ${fmtPts(safeTarget)} target)`,
      });
      out.push({
        key: 'remaining',
        f0: actualFrac,
        f1: 1,
        color: '#cbd5e1',
        title: `Remaining to Target: ${fmtPts(gapPts)} / ${fmtPts(safeTarget)} pts (${gapPct}% left)`,
      });
    }
    return out;
  })();

  const targetTitle = targetLabel === 'Monthly target' ? 'Monthly Target' : targetLabel;

  interface KpiCalloutSpec {
    key: 'actual' | 'pace' | 'remaining';
    rowKey: 'actual' | 'pace' | 'target';
    label: string;
    pctText: string;
    subText: string;
    color: string;
    pctColor: string;
    midFrac: number;
  }

  const calloutSpecs: KpiCalloutSpec[] = (() => {
    const sliceMid = (k: 'actual' | 'pace' | 'remaining', fallbackFrac: number) => {
      const s = ringSlices.find((sl) => sl.key === k);
      return s ? (s.f0 + s.f1) / 2 : fallbackFrac;
    };
    const specs: KpiCalloutSpec[] = [
      {
        key: 'actual',
        rowKey: 'actual',
        label: 'Actual',
        pctText: `${achievementPct}%`,
        subText: `${fmtPts(safeActual)} pts`,
        color: actualColor,
        pctColor: isMet ? '#047857' : '#1e6091',
        midFrac: isMet ? 0.25 : sliceMid('actual', Math.max(0.08, actualFrac / 2)),
      },
    ];
    if (showPacing) {
      specs.push({
        key: 'pace',
        rowKey: 'pace',
        label: `Pace (Day ${elapsedWorkDays}/${totalWorkDays})`,
        pctText: `${expectedPacePct}%`,
        subText: `${fmtPts(expectedPacePts)} pts`,
        color: paceColor,
        pctColor: isMet ? '#047857' : '#476d8c',
        midFrac: sliceMid('pace', Math.min(0.92, effectivePaceRatio)),
      });
    }
    specs.push({
      key: 'remaining',
      rowKey: 'target',
      label: isMet ? 'Surplus' : 'Remaining',
      pctText: isMet ? `+${fmtPts(surplusPts)}` : `${gapPct}%`,
      subText: isMet ? 'above target' : `${fmtPts(gapPts)} left`,
      color: isMet ? '#10b981' : remainingColor,
      pctColor: isMet ? '#047857' : '#475569',
      midFrac: isMet ? 0.85 : sliceMid('remaining', 0.9),
    });
    return specs;
  })();

  const calloutLayouts = (() => {
    const items = calloutSpecs.map((spec) => {
      const midAngle = -Math.PI / 2 + spec.midFrac * Math.PI * 2;
      const sx = KT_CX + KT_R_TICK * Math.cos(midAngle);
      const sy = KT_CY + KT_R_TICK * Math.sin(midAngle);
      const side: 'left' | 'right' = Math.cos(midAngle) >= 0 ? 'right' : 'left';
      const targetY = KT_CY + (KT_R_OUTER + 28) * Math.sin(midAngle);
      return { spec, sx, sy, side, targetY };
    });

    const CALLOUT_H = 46;
    const MIN_GAP = 62;
    const Y_MIN = 32;
    const Y_MAX = KT_VB_H - 32;

    const placeSide = (side: 'left' | 'right') => {
      const group = items
        .filter((it) => it.side === side)
        .sort((a, b) => a.targetY - b.targetY);
      if (!group.length) return [];

      const ys = group.map((g) => Math.max(Y_MIN, Math.min(Y_MAX, g.targetY)));
      for (let i = 1; i < ys.length; i++) {
        if (ys[i] - ys[i - 1] < MIN_GAP) ys[i] = ys[i - 1] + MIN_GAP;
      }
      if (ys[ys.length - 1] > Y_MAX) {
        ys[ys.length - 1] = Y_MAX;
        for (let i = ys.length - 2; i >= 0; i--) {
          if (ys[i + 1] - ys[i] < MIN_GAP) ys[i] = ys[i + 1] - MIN_GAP;
        }
      }
      for (let i = 0; i < ys.length; i++) {
        ys[i] = Math.max(Y_MIN, Math.min(Y_MAX, ys[i]));
      }

      return group.map((g, i) => {
        const ey = ys[i];
        const dyNearest =
          ey + CALLOUT_H / 2 < KT_CY
            ? KT_CY - (ey + CALLOUT_H / 2)
            : ey - CALLOUT_H / 2 > KT_CY
              ? ey - CALLOUT_H / 2 - KT_CY
              : 0;
        const minRingR = KT_R_TICK + 4;
        const clearDx =
          dyNearest >= minRingR
            ? 32
            : Math.sqrt(Math.max(0, minRingR * minRingR - dyNearest * dyNearest));
        const rawEx =
          side === 'left'
            ? Math.min(g.sx - 24, KT_CX - clearDx - 20)
            : Math.max(g.sx + 28, KT_CX + clearDx + 24);
        const ex =
          side === 'left'
            ? Math.max(168, Math.min(KT_CX - 28, rawEx))
            : Math.min(KT_VB_W - 164, Math.max(KT_CX + 28, rawEx));
        const qpx =
          side === 'left'
            ? Math.min(g.sx - 6, ex + 10)
            : Math.max(g.sx + 6, ex - 10);
        return { ...g, qpx, qpy: ey, ex, ey };
      });
    };

    return [...placeSide('left'), ...placeSide('right')];
  })();

  const isTargetHovered = hoveredKey === 'remaining' || hoveredKey === 'target';
  const centerReadout = (() => {
    if (hoveredKey === 'actual') {
      return {
        pct: `${achievementPct}%`,
        top: 'ACTUAL',
        sub: `${fmtPts(safeActual)} pts`,
        dot: actualColor,
        pillCls: 'bg-slate-100/95 text-slate-700',
      };
    }
    if (hoveredKey === 'pace') {
      return {
        pct: `${expectedPacePct}%`,
        top: showPacing ? `PACE · DAY ${elapsedWorkDays}/${totalWorkDays}` : 'TARGET PACE',
        sub: `${fmtPts(expectedPacePts)} pts`,
        dot: paceColor,
        pillCls: isMet ? 'bg-emerald-50 text-emerald-700' : 'bg-[#7ca2c1]/15 text-[#476d8c]',
      };
    }
    if (isTargetHovered) {
      return {
        pct: isMet ? `+${fmtPts(surplusPts)}` : `${gapPct}%`,
        top: isMet ? 'SURPLUS' : 'REMAINING',
        sub: `${fmtPts(gapPts)} left`,
        dot: isMet ? '#10b981' : remainingColor,
        pillCls: 'bg-slate-100/95 text-slate-700',
      };
    }
    return {
      pct: fmtPts(safeTarget),
      top: targetTitle.toUpperCase(),
      sub: '',
      dot: actualColor,
      pillCls: '',
    };
  })();

  const centerPctSizeCls =
    centerReadout.pct.length >= 8
      ? 'text-[16px] @[340px]:text-[20px] @[440px]:text-[24px]'
      : centerReadout.pct.length >= 6
        ? 'text-[19px] @[340px]:text-[24px] @[440px]:text-[30px]'
        : 'text-[21px] @[340px]:text-[27px] @[440px]:text-[34px]';

  return (
    <div
      data-testid="kpi-target-donut-card"
      className="min-w-0 @container bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden flex flex-col justify-between"
    >
      <div className="px-4 sm:px-5 pt-4 pb-2 border-b border-slate-100">
        <div className="min-w-0 flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-slate-900 truncate">
            {targetTitle} vs Actual Achievement{' '}
            <span className="text-slate-400 font-normal">· {periodLabel}</span>
          </h3>
          {monthOptions && monthOptions.length > 0 && selectedMonth && onSelectMonth && (
            <select
              aria-label="Select month for Monthly Target"
              value={selectedMonth}
              onChange={(e) => onSelectMonth(e.target.value)}
              className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200/90 outline-none cursor-pointer transition-colors"
            >
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  {fmtMonth(m)}
                </option>
              ))}
            </select>
          )}
        </div>
        <p className="text-[11px] text-slate-500 truncate mt-0.5">
          Achievement &amp; pace share · Target <span className="font-figure font-semibold text-slate-700">{fmtPts(safeTarget)} pts</span>
        </p>
      </div>

      <div className="px-1 sm:px-1.5 pt-1 pb-2 flex-1 flex items-center justify-center">
        {/* Dashboard-Style Slim Donut + Curved Leaders + 3 Floating Pill Callouts */}
        <div
          className="relative w-full max-w-[592px] aspect-[592/348] flex items-center justify-center"
          onMouseLeave={() => setHoveredKey(null)}
        >
          <svg
            viewBox={`0 0 ${KT_VB_W} ${KT_VB_H}`}
            className="w-full h-full overflow-visible"
            role="img"
            aria-label={`${targetTitle} vs Actual Achievement Donut: ${achievementPct}% achieved (${fmtPts(safeActual)} of ${fmtPts(safeTarget)} points), Expected pace ${expectedPacePct}%`}
            data-testid="kpi-target-donut-svg"
            onMouseLeave={() => setHoveredKey(null)}
          >
            <defs>
              <filter id={shadowFilterId} x="-20%" y="-20%" width="140%" height="140%">
                <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#1e6091" floodOpacity="0.16" />
              </filter>
            </defs>

            {/* Recessed donut track */}
            <circle
              cx={KT_CX}
              cy={KT_CY}
              r={KT_R_TRACK}
              fill="none"
              stroke="rgba(15, 23, 42, 0.045)"
              strokeWidth={KT_TRACK_W}
            />

            {/* Sculpted separated annular sectors */}
            <g filter={`url(#${shadowFilterId})`}>
              {ringSlices.length === 1 ? (
                <circle
                  data-kpi-target-slice={ringSlices[0].key}
                  cx={KT_CX}
                  cy={KT_CY}
                  r={KT_R_TRACK}
                  fill="none"
                  stroke={ringSlices[0].color}
                  strokeWidth={hoveredKey === ringSlices[0].key ? KT_TRACK_W + 4 : KT_TRACK_W}
                  className="cursor-pointer transition-all duration-150"
                  onMouseEnter={() => setHoveredKey(ringSlices[0].key)}
                  onMouseLeave={() => setHoveredKey(null)}
                >
                  <title>{ringSlices[0].title}</title>
                </circle>
              ) : (
                ringSlices.map((sl) => {
                  const isActive = hoveredKey === sl.key || (hoveredKey === 'target' && sl.key === 'remaining');
                  const isDimmed = hoveredKey !== null && !isActive;
                  const spanRad = (sl.f1 - sl.f0) * Math.PI * 2;
                  const gapTrim = Math.min(0.036, spanRad * 0.22);
                  const startRad = -Math.PI / 2 + sl.f0 * Math.PI * 2 + gapTrim / 2;
                  const endRad = startRad + spanRad - gapTrim;
                  const rInner = isActive ? KT_R_INNER - 3 : KT_R_INNER;
                  const rOuter = isActive ? KT_R_OUTER + 4 : KT_R_OUTER;
                  const d = buildAnnularArcPath(KT_CX, KT_CY, rInner, rOuter, startRad, endRad);
                  return (
                    <path
                      key={sl.key}
                      data-kpi-target-slice={sl.key}
                      d={d}
                      fill={sl.key === 'remaining' && isActive ? '#94a3b8' : sl.color}
                      opacity={isDimmed ? 0.32 : 1}
                      style={{
                        filter: isActive ? `drop-shadow(0 4px 10px ${sl.color}55)` : undefined,
                        transition: 'opacity 150ms ease, filter 150ms ease',
                      }}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredKey(sl.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                    >
                      <title>{sl.title}</title>
                    </path>
                  );
                })
              )}
            </g>

            {/* Smooth curved Bezier leader lines anchored at slice rim */}
            {calloutLayouts.map((c) => {
              const isActive = hoveredKey === c.spec.key || (hoveredKey === 'target' && c.spec.key === 'remaining');
              const isDimmed = hoveredKey !== null && !isActive;
              return (
                <g
                  key={`leader-${c.spec.key}`}
                  opacity={isDimmed ? 0.24 : isActive ? 1 : 0.72}
                  style={{ transition: 'opacity 150ms ease' }}
                >
                  <path
                    d={`M ${c.sx.toFixed(1)} ${c.sy.toFixed(1)} Q ${c.qpx.toFixed(1)} ${c.qpy.toFixed(1)} ${c.ex.toFixed(1)} ${c.ey.toFixed(1)}`}
                    fill="none"
                    stroke={c.spec.color}
                    strokeWidth={isActive ? 1.85 : 1.35}
                    strokeLinecap="round"
                  />
                  <circle
                    cx={c.sx}
                    cy={c.sy}
                    r={isActive ? 3.2 : 2.5}
                    fill={c.spec.color}
                  />
                </g>
              );
            })}

            {/* Elevated central frosted hub ring */}
            <circle
              cx={KT_CX}
              cy={KT_CY}
              r={KT_R_INNER - 5}
              fill="#ffffff"
              stroke="rgba(15, 23, 42, 0.08)"
              strokeWidth="1"
              onMouseEnter={() => setHoveredKey(null)}
            />
          </svg>

          {/* Center Interactive Focus Readout */}
          <div
            className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center pointer-events-none text-center px-1.5"
            style={{
              left: `${(KT_CX / KT_VB_W) * 100}%`,
              top: `${(KT_CY / KT_VB_H) * 100}%`,
              width: `${(((KT_R_INNER - 5) * 1.8) / KT_VB_W) * 100}%`,
            }}
          >
            <span className="inline-flex items-center gap-1 text-[7px] @[360px]:text-[8px] @[430px]:text-[9px] font-bold tracking-wide uppercase text-slate-500 whitespace-nowrap">
              <i
                className="w-1.5 h-1.5 rounded-full inline-block shrink-0"
                style={{ backgroundColor: centerReadout.dot }}
              />
              {centerReadout.top}
            </span>
            <span
              className={`font-bold font-figure leading-none tracking-tight mt-1 tabular-nums text-slate-900 ${centerPctSizeCls}`}
            >
              {centerReadout.pct}
            </span>
            {centerReadout.sub && (
              <span
                className={`text-[8.5px] @[360px]:text-[9.5px] @[430px]:text-[10.5px] font-figure font-semibold px-2 @[430px]:px-2.5 py-0.5 rounded-full mt-1.5 @[430px]:mt-2 tabular-nums whitespace-nowrap ${centerReadout.pillCls}`}
              >
                {centerReadout.sub}
              </span>
            )}
          </div>

          {/* 3 Floating Pill Callout Badges */}
          {calloutLayouts.map((c) => {
            const isActive = hoveredKey === c.spec.key || (hoveredKey === 'target' && c.spec.key === 'remaining');
            const isDimmed = hoveredKey !== null && !isActive;
            const posStyle: React.CSSProperties =
              c.side === 'left'
                ? {
                    right: `${((KT_VB_W - c.ex) / KT_VB_W) * 100}%`,
                    top: `${(c.ey / KT_VB_H) * 100}%`,
                    transform: 'translateY(-50%)',
                  }
                : {
                    left: `${(c.ex / KT_VB_W) * 100}%`,
                    top: `${(c.ey / KT_VB_H) * 100}%`,
                    transform: 'translateY(-50%)',
                  };

            return (
              <button
                key={c.spec.key}
                type="button"
                data-kpi-comparison-row={c.spec.rowKey}
                data-donut-callout={c.spec.key}
                onMouseEnter={() => setHoveredKey(c.spec.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onFocus={() => setHoveredKey(c.spec.key)}
                onBlur={() => setHoveredKey(null)}
                style={{
                  ...posStyle,
                  ...(isActive
                    ? {
                        borderColor: c.spec.color,
                        backgroundColor: '#ffffff',
                      }
                    : undefined),
                }}
                className={`absolute px-2 py-1 @[380px]:px-3 @[380px]:py-1.5 rounded-xl border transition-all duration-150 cursor-pointer flex flex-col items-start justify-center gap-0.5 text-left leading-snug ${
                  isActive
                    ? 'shadow-sm'
                    : 'bg-slate-50/95 border-slate-200/90 hover:bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)]'
                } ${isDimmed ? 'opacity-40' : ''}`}
              >
                <span className="inline-flex items-center gap-1.5 text-[8.5px] @[360px]:text-[9.5px] @[440px]:text-[11px] font-bold whitespace-nowrap text-slate-900">
                  <span className="w-1.5 h-1.5 @[440px]:w-2 @[440px]:h-2 rounded-full shrink-0" style={{ backgroundColor: c.spec.color }} />
                  <span>{c.spec.label}</span>
                </span>
                <span className="text-[8px] @[360px]:text-[9px] @[440px]:text-[10.5px] font-figure font-semibold tabular-nums whitespace-nowrap pl-3 @[440px]:pl-3.5 text-slate-500">
                  <strong className="font-bold" style={{ color: c.spec.pctColor }}>
                    {c.spec.pctText}
                  </strong>{' '}
                  · {c.spec.subText}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});

interface Props {
  role: UserRole;
  userBranchId?: string;
  branches: Branch[];
  users?: User[];
  triggerToast: (msg: string) => void;
  onNavigateToSettings?: (subTab?: string) => void;
}

export const KpiPerformanceTab: React.FC<Props> = ({ role, userBranchId, branches, users = [], triggerToast }) => {
  const isAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';
  const [period, setPeriod] = useState<KpiPeriod>('MONTH');
  const [customFrom, setCustomFrom] = useState<string>(() => todayPP());
  const [customTo, setCustomTo] = useState<string>(() => todayPP());
  const [periodMenuOpen, setPeriodMenuOpen] = useState(false);
  const periodMenuRef = useRef<HTMLDivElement | null>(null);
  // (3 Dec 2026) the same menu also opens from the floating switch at the bottom right
  const [periodMenuAt, setPeriodMenuAt] = useState<'hero' | 'float'>('hero');
  const floatPeriodRef = useRef<HTMLDivElement | null>(null);
  const togglePeriodMenu = (where: 'hero' | 'float') => {
    if (periodMenuOpen && periodMenuAt === where) { setPeriodMenuOpen(false); return; }
    setPeriodMenuAt(where);
    setPeriodMenuOpen(true);
  };

  useEffect(() => {
    if (!periodMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!periodMenuRef.current?.contains(t) && !floatPeriodRef.current?.contains(t)) {
        setPeriodMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPeriodMenuOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [periodMenuOpen]);
  const [metricMode, setMetricMode] = useState<KpiMetricMode>('points');
  const isTaskMode = metricMode === 'tasks';
  // (27 Nov 2026) Staff / Branch Daily views follow the By Points / Task Count switch
  const fmtDay = useCallback((n: number) => (isTaskMode ? fmtInt(n) : fmtPts(n)), [isTaskMode]);
  const dayUnit = isTaskMode ? 'tasks' : 'pts';
  const [view, setView] = useState<KpiView>('all');
  const [granularity, setGranularity] = useState<Granularity>('daily');
  const [branchFilter, setBranchFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | KpiViewCategory>('ALL');
  const [taskFilter, setTaskFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [cachedStaff, setCachedStaff] = useState<StaffAccount[] | null>(() => getCachedStaff());
  useEffect(() => {
    const unsub = onStaffList(setCachedStaff);
    if (!getCachedStaff() && isAdmin) {
      loadStaff({ maxAgeMs: 30000 }).then((x) => { if (x) setCachedStaff(x); });
    }
    return unsub;
  }, [isAdmin]);
  const deferredQuery = useDeferredValue(query);
  const [selectedTopMonth, setSelectedTopMonth] = useState<string>('ALL');
  const [leaderboardMode, setLeaderboardMode] = useState<'staff' | 'branch'>('staff');
  const [openBranch, setOpenBranch] = useState<string | null>(null);
  const [openStaff, setOpenStaff] = useState<string | null>(null);
  const [showSubCategories, setShowSubCategories] = useState(false);
  const [catCardOrder, setCatCardOrder] = useState<KpiViewCategory[]>(loadKpiCatOrder);
  const [draggingCat, setDraggingCat] = useState<KpiViewCategory | null>(null);
  const didDragCatRef = useRef(false);

  const moveCatCard = useCallback((fromCat: KpiViewCategory, toCat: KpiViewCategory) => {
    if (fromCat === toCat) return;
    setCatCardOrder((prev) => {
      const fromIdx = prev.indexOf(fromCat);
      const toIdx = prev.indexOf(toCat);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      try { localStorage.setItem(KPI_CAT_CARDS_ORDER_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);
  const [subCatSearch, setSubCatSearch] = useState('');
  const [subCatActiveOnly, setSubCatActiveOnly] = useState(true);
  const [subCatIncludeBackOffice, setSubCatIncludeBackOffice] = useState(false);
  const [subCatRankBy, setSubCatRankBy] = useState<'points' | 'tasks'>('points');
  const [subCatViewMode, setSubCatViewMode] = useState<'graph' | 'table'>('graph');
  const [hoveredSubCatCode, setHoveredSubCatCode] = useState<string | null>(null);

  useEffect(() => {
    setSubCatRankBy(metricMode);
  }, [metricMode]);
  const [tableMode, setTableMode] = useState<'branch' | 'staff'>('staff');
  const [branchSubView, setBranchSubView] = useState<'summary' | 'monthly' | 'daily'>('summary');
  const [staffSubView, setStaffSubView] = useState<'summary' | 'monthly' | 'daily'>('summary');
  const [visitedDailyBranch, setVisitedDailyBranch] = useState(false);
  const [visitedDailyStaff, setVisitedDailyStaff] = useState(false);
  const [visitedMonthly, setVisitedMonthly] = useState(false);
  const [isMatrixPending, startMatrixTransition] = useTransition();
  // (2 Dec 2026) All / Phnom Penh / Regional (remembered on this computer)
  const [regionView, setRegionView] = useState<KpiRegionView>(() => {
    try {
      const v = localStorage.getItem(KPI_REGION_KEY);
      return v === 'PP' || v === 'REG' || v === 'SS' ? v : 'ALL';
    } catch {
      return 'ALL';
    }
  });
  /** (3 Dec 2026) the branches of the All / Phnom Penh / Regional / Special Shift view (Special Shift staff are on code 100) */
  const inRegionView = useCallback((b: Pick<Branch, 'id' | 'code' | 'name' | 'region'>) => (
    regionView === 'ALL' ? true : regionView === 'SS' ? String(b.id) === '100' : (regionView === 'PP') === isPhnomPenhBranch(b)
  ), [regionView]);
  const handleRegionViewChange = useCallback((next: KpiRegionView) => {
    try { localStorage.setItem(KPI_REGION_KEY, next); } catch { /* storage blocked: this visit only */ }
    startMatrixTransition(() => setRegionView(next));
  }, []);
  const mvStaff = useMvStaff();
  const mvRegion = useMemo(() => mvStaffRegionMap(mvStaff), [mvStaff]);
  const [monthlySortKey, setMonthlySortKey] = useState<string>('total');
  const [monthlySortDir, setMonthlySortDir] = useState<'asc' | 'desc'>('desc');
  const [monthlyMatrixYear, setMonthlyMatrixYear] = useState<string>(() => todayPP().slice(0, 4));
  
  const [staffLevelFilter, setStaffLevelFilter] = useState<'all' | 'field' | 'ho_support' | 'reg_support' | 'team_lead' | 'management'>('all');
  const [statusFilter, setStatusFilter] = useState<'ALL' | KpiRating>('ALL');
  const [dailyMatrixMonth, setDailyMatrixMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [donutMonth, setDonutMonth] = useState<string>(() => todayPP().slice(0, 7));
  const [dailySortKey, setDailySortKey] = useState<string>('monthTotalTasks');
  const [dailySortDir, setDailySortDir] = useState<'asc' | 'desc'>('desc');
  const [dailyStaffSortKey, setDailyStaffSortKey] = useState<string>('monthTotalTasks');
  const [dailyStaffSortDir, setDailyStaffSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedCard, setSelectedCard] = useState<string | null>(null);
  const [timelineExpanded, setTimelineExpanded] = useState(false);
  const heroMetricToggleRef = useRef<HTMLDivElement>(null);
  const [showFloatingMetricToggle, setShowFloatingMetricToggle] = useState(false);

  useEffect(() => {
    const el = heroMetricToggleRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const rect = entry.boundingClientRect;
        setShowFloatingMetricToggle(!entry.isIntersecting && rect.height > 0 && rect.bottom < 0);
      },
      { threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!showFloatingMetricToggle && periodMenuAt === 'float') setPeriodMenuOpen(false);
  }, [showFloatingMetricToggle, periodMenuAt]);

  // Management KPI Exemption reactive synchronization
  const [exemptVersion, setExemptVersion] = useState(0);
  useEffect(() => {
    const handler = () => setExemptVersion((v) => v + 1);
    window.addEventListener(KPI_MANAGEMENT_EXEMPT_EVENT, handler);
    // (28 Nov 2026) the Management Level list comes from the database (set in the Staff Directory)
    watchManagementList();
    void loadManagementList().catch(() => undefined);
    return () => window.removeEventListener(KPI_MANAGEMENT_EXEMPT_EVENT, handler);
  }, []);
  const exemptSet = useMemo(() => getManagementExemptSet(), [exemptVersion]);
  // (28 Nov 2026) HO Support (Staff Directory -> KPI level): full target, shown as "HO Support"
  const hoSet = useMemo(() => getHoSupportSet(), [exemptVersion]);
  // (3 Dec 2026) Regional Support (Merchant Visit Staff -> KPI role): full target, shown as "Regional Support"
  const regSupSet = useMemo(() => getRegionalSupportSet(), [exemptVersion]);
  // (3 Dec 2026) Special Shift (Merchant Visit Staff -> KPI role): full target, shown as "100 Special Shift"
  const specialShiftSet = useMemo(() => getSpecialShiftSet(), [exemptVersion]);
  const supportLabel = useCallback((id?: string | null, name?: string | null): string =>
    (isStaffManagementExempt(id, name, hoSet) ? 'HO Support' : isStaffManagementExempt(id, name, regSupSet) ? 'Regional Support'
      : isStaffManagementExempt(id, name, specialShiftSet) ? 'Special Shift' : ''), [hoSet, regSupSet, specialShiftSet]);
  // Active Team Leads (Staff Directory -> KPI role -> Team lead)
  const [teamLeadSet, setTeamLeadSet] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let alive = true, denied = false, timer = 0;
    const loadTls = async () => {
      if (denied) return;
      try {
        const rows = await fetchTeamLeads(60_000);   // (03 Dec 2026) a copy up to 1 minute old (was a call on every live update)
        if (!alive) return;
        const next = new Set<string>();
        rows.forEach((t) => {
          if (t.active === false) return;
          if (t.staffId) next.add(t.staffId.trim().toLowerCase());
          if (t.staffName) next.add(t.staffName.trim().toLowerCase());
        });
        setTeamLeadSet((prev) => (prev.size === next.size && [...next].every((x) => prev.has(x)) ? prev : next));   // same list: no re-render
      } catch {
        // (29 Nov 2026) Branch users may not read the team leads: stop asking (was one failing call per live update)
        denied = true;
      }
    };
    void loadTls();
    // (29 Nov 2026) live updates come in bursts: one reload 0.8 s after the last one
    const unsub = onPortalSync(['kpi', 'staff'], () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void loadTls(); }, 800); });
    return () => { alive = false; window.clearTimeout(timer); unsub(); };
  }, []);

  const handleViewChange = useCallback((newView: KpiView) => {
    setSelectedCard(null);
    startMatrixTransition(() => {
      setView(newView);
      if (newView === 'branches') {
        setTableMode('branch');
        setBranchSubView('summary');
      }
      if (newView === 'staff') {
        setTableMode('staff');
        setStaffSubView('summary');
      }
    });
  }, []);

  const handleTableModeChange = useCallback(
    (mode: 'branch' | 'staff' | 'branch_monthly' | 'staff_monthly' | 'branch_daily' | 'staff_daily') => {
      startMatrixTransition(() => {
        if (mode === 'branch_daily') {
          setVisitedDailyBranch(true);
          setTableMode('branch');
          setBranchSubView('daily');
        } else if (mode === 'staff_daily') {
          setVisitedDailyStaff(true);
          setTableMode('staff');
          setStaffSubView('daily');
        } else if (mode === 'branch_monthly') {
          setVisitedMonthly(true);
          setTableMode('branch');
          setBranchSubView('monthly');
          setStatusFilter((prev) => (prev === 'Management (Exempt)' ? 'ALL' : prev));
        } else if (mode === 'staff_monthly') {
          setVisitedMonthly(true);
          setTableMode('staff');
          setStaffSubView('monthly');
        } else if (mode === 'branch') {
          setTableMode('branch');
          setBranchSubView('summary');
          setStatusFilter((prev) => (prev === 'Management (Exempt)' ? 'ALL' : prev));
        } else if (mode === 'staff') {
          setTableMode('staff');
          setStaffSubView('summary');
        }
      });
    },
    []
  );

  const handleCardClick = useCallback((cardKey: string, targetView: KpiView, mode?: 'branch' | 'staff') => {
    setSelectedCard((c) => (c === cardKey ? null : cardKey));
    startMatrixTransition(() => {
      setView(targetView);
      if (mode === 'branch') {
        setTableMode('branch');
        setBranchSubView('summary');
      } else if (mode === 'staff') {
        setTableMode('staff');
        setStaffSubView('summary');
      }
    });
  }, []);

  // Sorting state for tables
  const [branchSortKey, setBranchSortKey] = useState<string>('totalPoints');
  const [branchSortDir, setBranchSortDir] = useState<'asc' | 'desc'>('desc');
  const [staffSortKey, setStaffSortKey] = useState<string>('totalPoints');
  const [staffSortDir, setStaffSortDir] = useState<'asc' | 'desc'>('desc');
  const [timelineSortKey, setTimelineSortKey] = useState<string>('period');
  const [timelineSortDir, setTimelineSortDir] = useState<'asc' | 'desc'>('desc');

  const handleMetricModeChange = useCallback((next: KpiMetricMode) => {
    startMatrixTransition(() => {
      setMetricMode(next);
      setBranchSortKey((k) => remapMetricSortKey(k, next, true));
      setStaffSortKey((k) => remapMetricSortKey(k, next, false));
      setTimelineSortKey((k) => remapMetricSortKey(k, next, true));
    });
  }, []);

  const today = todayPP();
  const range = useMemo(
    () => (period === 'CUSTOM' ? kpiCustomRange(customFrom, customTo) : kpiPeriodRange(period)),
    [period, customFrom, customTo],
  );
  const activePeriodLabel = useMemo(
    () => (period === 'CUSTOM' ? formatRangeLabelPP(customFrom, customTo, today) : KPI_PERIOD_LABEL[period]),
    [period, customFrom, customTo, today],
  );
  const [baseData, setData] = useState<KpiDashboardData | null>(() => getCachedKpiSummary(range.from, range.to) || getCachedKpiSummary(null, null) || null);
  // (26 Nov 2026) the KPI answer holds about 3 months of day-by-day rows (months and totals stay complete). The daily
  // table of an older month reads that month's days once, on demand, and they are added here.
  const dailyTableOpen = (tableMode === 'branch' && branchSubView === 'daily') || (tableMode === 'staff' && staffSubView === 'daily');
  const needDayFrom = dailyTableOpen ? `${dailyMatrixMonth}-01` : '';
  const haveDayFrom = baseData?.dailyFrom || '';
  const needsOlderDays = Boolean(needDayFrom && haveDayFrom && needDayFrom < haveDayFrom);
  const [olderDays, setOlderDays] = useState<{ from: string; before: string; staff: KpiDailyStaffRaw[]; branch: KpiDailyBranchRaw[] } | null>(null);
  const [olderDaysError, setOlderDaysError] = useState('');
  const olderCovered = Boolean(olderDays && olderDays.before === haveDayFrom && olderDays.from <= needDayFrom);
  useEffect(() => {
    if (!needsOlderDays || olderCovered) return;
    let alive = true;
    setOlderDaysError('');
    // read from the earliest month already asked for, so going back and forth costs one read
    const from = olderDays && olderDays.before === haveDayFrom && olderDays.from < needDayFrom ? olderDays.from : needDayFrom;
    fetchKpiOlderDays(from, haveDayFrom)
      .then((r) => { if (alive) setOlderDays({ from: r.dailyFrom, before: haveDayFrom, staff: r.dailyStaff, branch: r.dailyBranch }); })
      .catch((e) => { if (alive) setOlderDaysError(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [needsOlderDays, olderCovered, needDayFrom, haveDayFrom, olderDays]);
  const loadingOlderDays = needsOlderDays && !olderCovered && !olderDaysError;
  const data = useMemo<KpiDashboardData | null>(() => {
    if (!baseData || !olderDays || olderDays.before !== haveDayFrom) return baseData;
    return {
      ...baseData,
      dailyStaff: [...olderDays.staff, ...(baseData.dailyStaff || [])],
      dailyBranch: [...olderDays.branch, ...(baseData.dailyBranch || [])],
      dailyFrom: olderDays.from,
    };
  }, [baseData, olderDays, haveDayFrom]);
  const [loading, setLoading] = useState(!data);
  const [loadError, setLoadError] = useState('');
  // (26 Nov 2026, speed) today's figures restored from disk while the app opened: shown at once if nothing came yet
  useEffect(() => {
    const onRestored = () => {
      const hit = getCachedKpiSummary(range.from, range.to) || getCachedKpiSummary(null, null);
      if (!hit) return;
      setData((prev) => prev || hit);
      setLoading(false);
    };
    window.addEventListener('portal:kpi-restored', onRestored);
    return () => window.removeEventListener('portal:kpi-restored', onRestored);
  }, [range.from, range.to]);

  const seqRef = useRef(0);
  const loadImpl = useCallback(async (quiet: boolean, force = false) => {
    const seq = ++seqRef.current;
    const hit = getCachedKpiSummary(range.from, range.to);
    if (hit) setData(hit);
    setLoading((force || !hit) && !quiet);
    try {
      const res = await fetchKpiSummary(range.from, range.to, force);
      if (seq !== seqRef.current) return;
      setData(res);
      setLoadError('');
    } catch (e) {
      if (seq !== seqRef.current) return;
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [range.from, range.to]);
  const load = useCallback(() => loadImpl(false, false), [loadImpl]);
  const forceReload = useCallback(() => loadImpl(false, true), [loadImpl]);

  useEffect(() => { void load(); }, [load]);

  const [allTimeKpi, setAllTimeKpi] = useState<KpiDashboardData | null>(() => getCachedKpiSummary(null, null) || null);
  useEffect(() => {
    let alive = true;
    if (period === 'ALL' && data) {
      setAllTimeKpi(data);
      return () => { alive = false; };
    }
    void prefetchKpi().then((d) => {
      if (alive && d) setAllTimeKpi(d);
    });
    return () => { alive = false; };
  }, [period, data]);

  useEffect(() => {
    // (25 Nov 2026) one shared refresh rule with the Dashboard (see createRefreshScheduler)
    const refresh = createRefreshScheduler(() => { void loadImpl(true); });
    const unsub = onPortalSync(
      ['kpi', 'field', 'qr', 'cc', 'mv', 'staff', 'branches', 'devices'],
      (_changed, info) => refresh.trigger(info)
    );
    return () => {
      refresh.dispose();
      unsub();
    };
  }, [loadImpl]);

  const branchNameMap = useMemo(() => {
    const m = new Map<string, string>();
    m.set('100', 'Head Office');
    branches.forEach((b) => m.set(String(b.id), cleanBranchName(b.name)));
    return m;
  }, [branches]);

  // Active staff scoped from Staff Directory -> Merchant Visit Staff (portal accounts only while that list is missing)
  const ppDirectoryScope = useMemo(() => {
    const branchById = branchLookup(branches);
    const scopeView: KpiRegionView = regionView === 'SS' ? 'PP' : regionView;

    const locOverrides = loadLocationOverrides();
    const byEmpId = new Map<string, PpDirMember>();
    const byName = new Map<string, PpDirMember>();
    const members: PpDirMember[] = [];

    const addIfEligible = (
      empIdRaw: string | null | undefined,
      nameRaw: string | null | undefined,
      branchIdRaw: string | null | undefined,
      positionRaw: string | null | undefined,
      roleRaw: string | null | undefined,
      locationRaw: string | null | undefined,
      active: boolean,
      branchNameRaw?: string | null
    ) => {
      if (!active) return;
      const empId = String(empIdRaw || '').trim();
      const name = String(nameRaw || '').trim();
      const branchId = String(branchIdRaw || '').trim();
      if (!empId && !name) return;

      // (2 Dec 2026) Phnom Penh AND Regional: the region is the Merchant Visit Staff tab's "Region", else the branch's
      // (and the old "Location" of the staff form); the All / Phnom Penh / Regional view keeps the staff of that region
      const isRegional = isRegionalStaff(empId, branchId, String((empId && locOverrides[empId]) || locationRaw || ''), branchById, mvRegion);   // (03 Dec 2026) the shared rule
      // (3 Dec 2026) Special Shift view: the scope keeps the Phnom Penh staff (Special Shift staff follow the Phnom Penh KPI and
      // its target is worked out over all Phnom Penh staff); matchViewStaff / viewMembers then keep the Special Shift staff only
      if (scopeView !== 'ALL' && (scopeView === 'REG') !== isRegional) return;

      const isManagement = isStaffManagementExempt(empId, name, exemptSet);
      const entry: PpDirMember = {
        empId,
        name,
        branchId,
        position: supportLabel(empId, name) || String(positionRaw || '').trim() || (isManagement ? 'Management' : 'MS Officer'),
        role: String(roleRaw || 'BRANCH'),
        isManagement,
        isRegional,
        branchName: String(branchNameRaw || '').trim() || undefined,
        isSpecialShift: isStaffManagementExempt(empId, name, specialShiftSet),
      };
      members.push(entry);
      if (empId) {
        byEmpId.set(empId, entry);
        byEmpId.set(empId.toLowerCase(), entry);
      }
      if (name) {
        const norm = normalizeStaffName(name).toLowerCase();
        if (norm) byName.set(norm, entry);
        byName.set(name.toLowerCase(), entry);
      }
    };

    // (3 Dec 2026) the KPI staff are the Merchant Visit staff (Staff tab, synced to the portal) - Phnom Penh and Regional.
    // Portal accounts are sign-in only; they are used only while the Merchant Visit list is not there (SQL of 2 Dec not run).
    const mvList = (mvStaff?.staff || []).filter((m) => m.active && m.inSheet);
    mvList.forEach((m) => {
      if (byEmpId.has(m.staffId) || byEmpId.has(m.staffId.toLowerCase())) return;
      // (3 Dec 2026) a branch missing from the branch list ("524-Ponhea Kraek ...") keeps its code and name from the tab
      const own = splitBranchText(m.branchText);
      addIfEligible(m.staffId, m.name, m.branchId || own.code, '', 'BRANCH', m.region, true, own.name);
    });
    const hasCached = !mvList.length && Boolean(cachedStaff && cachedStaff.length > 0);
    const hasUsers = !mvList.length && Boolean(users && users.length > 0);
    if (hasCached) {
      cachedStaff!.forEach((a) =>
        addIfEligible(a.empId, a.name, a.branchId, a.position, a.role, a.location, a.active !== false)
      );
    } else if (hasUsers) {
      users.forEach((u) =>
        addIfEligible(u.empId || u.uid, u.name, u.branchId, u.position, u.accessRole, u.location, u.status !== 'Suspended')
      );
    }

    const hasDirectory = mvList.length > 0 || hasCached || hasUsers;
    const matchPpStaff = (
      staffId?: string | null,
      staffName?: string | null,
      fallbackBranchId?: string | null,
      fallbackBranchName?: string | null
    ): PpDirMember | null => {
      const idKey = String(staffId || '').trim();
      const rawName = String(staffName || '').trim();
      const normName = normalizeStaffName(rawName).toLowerCase();
      const dirHit =
        (idKey && (byEmpId.get(idKey) || byEmpId.get(idKey.toLowerCase()))) ||
        (normName && byName.get(normName)) ||
        (rawName && byName.get(rawName.toLowerCase())) ||
        null;
      if (hasDirectory) return dirHit;

      const fbId = String(fallbackBranchId || '').trim();
      const fbBranch = branchById.get(fbId);
      const fbName = String(fallbackBranchName || '').trim();
      const isPPFallback = fbBranch
        ? isPhnomPenhBranch(fbBranch)
        : isPhnomPenhBranch({ id: fbId, code: fbId, name: fbName });
      const fbRegional = mvRegion.has(idKey.toLowerCase()) ? mvRegion.get(idKey.toLowerCase()) === 'Regional' : !isPPFallback;
      if (scopeView !== 'ALL' && (scopeView === 'REG') !== fbRegional) return null;
      const isManagement = isStaffManagementExempt(idKey, rawName, exemptSet);
      return {
        empId: idKey,
        name: rawName || idKey,
        branchId: fbId,
        position: isManagement ? 'Management' : supportLabel(idKey, rawName) || 'MS Officer',
        role: 'BRANCH',
        isManagement,
        isRegional: fbRegional,
        isSpecialShift: isStaffManagementExempt(idKey, rawName, specialShiftSet),
      };
    };

    // (3 Dec 2026) the staff of the view shown: in the Special Shift view only the Special Shift staff
    const inView = (m: PpDirMember | null): PpDirMember | null => (m && (regionView !== 'SS' || m.isSpecialShift) ? m : null);
    const matchViewStaff = (...a: Parameters<typeof matchPpStaff>) => inView(matchPpStaff(...a));
    const viewMembers = regionView === 'SS' ? members.filter((m) => m.isSpecialShift) : members;
    return { hasDirectory, members, viewMembers, byEmpId, byName, matchPpStaff, matchViewStaff };
  }, [cachedStaff, users, branches, exemptSet, supportLabel, mvStaff, mvRegion, regionView, specialShiftSet]);

  const staffMetaMap = useMemo(() => {
    const map = new Map<string, { position: string; role: string; isManagement: boolean; name: string }>();

    // Populate from active Phnom Penh Staff Directory (and overlay branches.staffDetails if directory not loaded)
    if (!ppDirectoryScope.hasDirectory) {
      branches.filter((b) => isPhnomPenhBranch(b)).forEach((b) => {
        (b.staffDetails || []).forEach((u) => {
          const isMgt = isStaffManagementExempt(u.empId, u.name, exemptSet);
          const entry = {
            position: supportLabel(u.empId, u.name) || u.position || (isMgt ? 'Management' : 'MS Officer'),
            role: u.accessRole || 'BRANCH',
            isManagement: isMgt,
            name: u.name,
          };
          if (u.empId) map.set(u.empId, entry);
          if (u.name) map.set(u.name.toLowerCase(), entry);
        });
      });
    }

    ppDirectoryScope.members.forEach((m) => {
      const entry = {
        position: m.position,
        role: m.role,
        isManagement: m.isManagement,
        name: m.name,
      };
      if (m.empId) map.set(m.empId, entry);
      if (m.name) map.set(m.name.toLowerCase(), entry);
    });

    return map;
  }, [branches, exemptSet, supportLabel, ppDirectoryScope]);

  const ruleMap = useMemo(() => {
    const m = new Map<string, KpiPointRule>();
    (data?.rules || []).forEach((r) => m.set(r.code, r));
    return m;
  }, [data?.rules]);

  const activeTargets = useMemo(() => {
    const t = data?.targets;
    if (!t) return { branch: 500, staff: 120, label: 'Monthly target' };
    if (range.targetKind === 'daily') return { branch: t.branchDailyTarget, staff: t.staffDailyTarget, label: 'Daily target' };
    if (range.targetKind === 'weekly') return { branch: t.branchWeeklyTarget, staff: t.staffWeeklyTarget, label: 'Weekly target' };
    if (range.targetKind === 'quarterly') return { branch: t.branchQuarterlyTarget, staff: t.staffQuarterlyTarget, label: 'Quarterly target' };
    return { branch: t.branchMonthlyTarget, staff: t.staffMonthlyTarget, label: 'Monthly target' };
  }, [data?.targets, range.targetKind]);

  // (2 Dec 2026) Regional staff: their own points (KPI Rules -> Regional points) and targets (Regional targets).
  // Without any Regional points set, regionalRuleMap IS ruleMap and every figure is exactly as before.
  const hasRegionalPts = useMemo(() => kpiHasRegionalPoints(data?.rules || []), [data?.rules]);
  const regionalRuleMap = useMemo(() => (hasRegionalPts ? kpiRegionalRuleMap(ruleMap) : ruleMap), [hasRegionalPts, ruleMap]);
  const rmFor = useCallback((regional?: boolean) => (regional ? regionalRuleMap : ruleMap), [regionalRuleMap, ruleMap]);
  const regTargets = useMemo(() => (data?.targets ? kpiTargetsForRegion(data.targets, true) : null), [data?.targets]);
  const activeTargetsReg = useMemo(() => {
    const t = regTargets;
    if (!t) return activeTargets;
    if (range.targetKind === 'daily') return { branch: t.branchDailyTarget, staff: t.staffDailyTarget, label: activeTargets.label };
    if (range.targetKind === 'weekly') return { branch: t.branchWeeklyTarget, staff: t.staffWeeklyTarget, label: activeTargets.label };
    if (range.targetKind === 'quarterly') return { branch: t.branchQuarterlyTarget, staff: t.staffQuarterlyTarget, label: activeTargets.label };
    return { branch: t.branchMonthlyTarget, staff: t.staffMonthlyTarget, label: activeTargets.label };
  }, [regTargets, range.targetKind, activeTargets]);
  /** Regional monthly / daily staff target ÷ the Phnom Penh one (1 = the same): the monthly and daily matrices scale with it */
  const regMonthlyRatio = data?.targets && regTargets && data.targets.staffMonthlyTarget > 0
    ? regTargets.staffMonthlyTarget / data.targets.staffMonthlyTarget : 1;
  const regDailyRatio = data?.targets && regTargets && data.targets.staffDailyTarget > 0
    ? regTargets.staffDailyTarget / data.targets.staffDailyTarget : 1;
  // (3 Dec 2026) Regional grades A / B / C: each Regional staff member has a grade (Staff Directory) and its target;
  // a branch's target is the sum of its staff's targets. Without grades (SQL of 3 Dec 2026 not run) every figure is
  // as before (the single Regional target).
  const regGrades = data?.targets?.regionalGrades || null;
  const gradeOf = useCallback((staffId?: string | null) => kpiGradeForStaff(regGrades, staffId), [regGrades]);
  /** the staff target of a grade for the period shown (no grade: the single Regional target) */
  const gradeTarget = useCallback((g: KpiRegionalGrade | null): number => (
    g ? kpiGradeStaffTarget(g, range.targetKind) : activeTargetsReg.staff
  ), [range.targetKind, activeTargetsReg.staff]);
  /** a grade's daily / monthly staff target ÷ the Phnom Penh one: the monthly and daily matrices scale with it */
  const gradeRatio = useCallback((g: KpiRegionalGrade | null, kind: 'daily' | 'monthly'): number => {
    if (!g || !data?.targets) return kind === 'daily' ? regDailyRatio : regMonthlyRatio;
    const pp = kind === 'daily' ? data.targets.staffDailyTarget : data.targets.staffMonthlyTarget;
    const v = kind === 'daily' ? g.staffDailyTarget : g.staffMonthlyTarget;
    return pp > 0 ? v / pp : 1;
  }, [data?.targets, regDailyRatio, regMonthlyRatio]);
  /** the ratio of one Regional staff member (their own grade) */
  const regRatioForStaff = useCallback((staffId: string | null | undefined, kind: 'daily' | 'monthly'): number =>
    gradeRatio(gradeOf(staffId), kind), [gradeRatio, gradeOf]);

  const monthWorkDaysSummary = useMemo(() => {
    const [yStr, mStr] = (dailyMatrixMonth || '').split('-');
    const year = parseInt(yStr, 10) || new Date().getFullYear();
    const month = parseInt(mStr, 10) || (new Date().getMonth() + 1);
    return getMonthWorkDaysSummary(year, month);
  }, [dailyMatrixMonth]);

  const matrixDays = useMemo(() => {
    const [yStr, mStr] = (dailyMatrixMonth || '').split('-');
    const year = parseInt(yStr, 10) || new Date().getFullYear();
    const month = parseInt(mStr, 10) || (new Date().getMonth() + 1);
    const daysInMonth = new Date(year, month, 0).getDate();
    const todayIso = todayPP();

    return Array.from({ length: daysInMonth }, (_, i) => {
      const dayNum = i + 1;
      const dateObj = new Date(year, month - 1, dayNum);
      const isoDay = `${year}-${String(month).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const dayOfWeek = WEEKDAY.format(dateObj);
      const isSunday = dateObj.getDay() === 0;
      const isSaturday = dateObj.getDay() === 6;
      // Saturdays and Sundays are not target work days (tasks done on them still count, 5 Dec 2026)
      const isWeekend = isSunday || (data?.targets?.workingDaysMode === 'mon_sat' ? false : isSaturday);
      const holidayName = getCambodiaHoliday(isoDay);
      const isHoliday = Boolean(holidayName);
      // Day counts as a target work day only if it's not a weekend and not a Cambodian holiday (when excludeHolidays is true, default true)
      const excludeHolidays = data?.targets?.excludeHolidays !== false;
      const isWorkDay = !isWeekend && (!excludeHolidays || !isHoliday);
      const isToday = isoDay === todayIso;
      return {
        dayNum,
        isoDay,
        dayOfWeek,
        isSunday,
        isSaturday,
        isWeekend,
        isHoliday,
        holidayName,
        isWorkDay,
        isToday,
      };
    });
  }, [dailyMatrixMonth, data?.targets?.workingDaysMode, data?.targets?.excludeHolidays]);

  // Dynamic Pacing calculation: ratings count pacing so far (e.g. Day 1: 25 pts = 100% Meet Target)
  const pacingInfo = useMemo(() => {
    const totalWorkDays = monthWorkDaysSummary.workDays > 0 ? monthWorkDaysSummary.workDays : (data?.targets?.workDaysInMonth ?? 21);
    const [yStr, mStr] = (dailyMatrixMonth || '').split('-');
    const viewYear = parseInt(yStr, 10) || new Date().getFullYear();
    const viewMonth = parseInt(mStr, 10) || (new Date().getMonth() + 1);
    const today = todayPP();
    const [curYear, curMonth] = today.split('-').map(Number);

    const viewYm = `${viewYear}-${String(viewMonth).padStart(2, '0')}`;
    const curYm = `${curYear}-${String(curMonth).padStart(2, '0')}`;

    let elapsedWorkDays = 1;
    if (viewYm < curYm) {
      // Past month completed: all work days have passed
      elapsedWorkDays = totalWorkDays;
    } else if (viewYm > curYm) {
      // Future month: baseline 1 day
      elapsedWorkDays = 1;
    } else {
      // Current month: count work days up to today (at least 1)
      const workDaysSoFar = matrixDays.filter((d) => d.isWorkDay && d.isoDay <= today).length;
      elapsedWorkDays = Math.max(1, Math.min(totalWorkDays, workDaysSoFar));
    }

    const pacingRatio = Math.min(1, Math.max(0.01, elapsedWorkDays / totalWorkDays));
    return {
      totalWorkDays,
      elapsedWorkDays,
      pacingRatio,
    };
  }, [monthWorkDaysSummary.workDays, data?.targets?.workDaysInMonth, dailyMatrixMonth, matrixDays]);

  // (5 Dec 2026) The Status of the Branch / Staff tables follows the PERIOD shown, like the % column. Before, it always
  // used this month's pace (e.g. Day 4/22), so on "Today" a daily target of 8 pts became ~1 pt and 2.4 pts (30%) read
  // "Outstanding". Now: a day, a 7-day, a past or a custom period is rated on its full target; only a period still
  // running (this week, this month, this quarter) is rated on the work days elapsed so far.
  const periodPacing = useMemo(() => {
    // known false (All time): the cards keep the month view's pace
    if (!range.from) return { totalWorkDays: 1, elapsedWorkDays: 1, pacingRatio: 1, known: false };
    const today = todayPP();
    const monSat = data?.targets?.workingDaysMode === 'mon_sat';
    const exclHol = data?.targets?.excludeHolidays !== false;
    const isWork = (ymd: string) => {
      const [y, m, d] = ymd.split('-').map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      if (dow === 0 || (!monSat && dow === 6)) return false;
      return !(exclHol && getCambodiaHoliday(ymd));
    };
    const firstOfNext = (ymd: string, months: number) => {
      const [y, m] = ymd.split('-').map(Number);
      const t = y * 12 + (m - 1) + months;
      return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-01`;
    };
    let lo = ppYmdOf(range.from);
    let hi = today;
    if (range.to) hi = addDaysYmd(ppYmdOf(range.to), -1);
    else if (period === 'WEEK') hi = addDaysYmd(lo, 6);
    else if (period === 'MONTH' || period === 'BOTH') { lo = `${today.slice(0, 7)}-01`; hi = addDaysYmd(firstOfNext(today, 1), -1); }
    else if (period === 'QUARTER') hi = addDaysYmd(firstOfNext(lo, 3), -1);
    let total = 0;
    let elapsed = 0;
    for (let d = lo, i = 0; d <= hi && i < 400; d = addDaysYmd(d, 1), i++) {
      if (isWork(d)) { total += 1; if (d <= today) elapsed += 1; }
    }
    total = Math.max(1, total);                       // a weekend / holiday only period: 1 day
    const e = Math.max(1, Math.min(total, elapsed));
    // a finished period (or one that ends today) is rated on its full target
    const pacingRatio = hi <= today ? 1 : Math.min(1, Math.max(0.01, e / total));
    return { totalWorkDays: total, elapsedWorkDays: e, pacingRatio, known: true };
  }, [range.from, range.to, period, data?.targets?.workingDaysMode, data?.targets?.excludeHolidays]);
  // (5 Dec 2026) the table header names the target of the period and region shown (Regional: its own target / grades)
  const headerTargetEl = useMemo(() => {
    const per = range.targetKind === 'daily' ? 'per day' : range.targetKind === 'weekly' ? 'per week'
      : range.targetKind === 'quarterly' ? 'per quarter' : `${monthWorkDaysSummary.workDays} work days`;
    if (regionView === 'REG' && regGrades?.grades?.length) {
      return <>Target by Regional grade <span className="text-slate-400 font-normal">({per})</span></>;
    }
    const v = regionView === 'REG' ? activeTargetsReg.staff : activeTargets.staff;
    return <>Target <strong className="font-semibold text-slate-800 tabular-nums">{fmtPts(v)}</strong> pts/staff <span className="text-slate-400 font-normal">({per})</span></>;
  }, [range.targetKind, monthWorkDaysSummary.workDays, regionView, regGrades, activeTargetsReg.staff, activeTargets.staff]);

  const enrichedStaff = useMemo(() => {
    if (!data) return [];

    // Strictly filter & canonicalize KPI staff against active Phnom Penh Staff Directory
    type RawStaffRow = (typeof data.staff)[number];
    const canonicalByStaff = new Map<string, RawStaffRow>();
    const regionalKeys = new Set<string>();                         // (2 Dec 2026) the Regional staff (canonical id)
    const existingStaffIds = new Set<string>();
    const existingStaffNames = new Set<string>();

    for (const s of data.staff) {
      const dir = ppDirectoryScope.matchPpStaff(s.staffId, s.staffName, s.branchId, s.branchName);
      if (!dir) continue;
      const canonId = dir.empId || s.staffId;
      const canonName = dir.name || s.staffName;
      const canonBranch = dir.branchId || s.branchId;
      const key = canonId || canonName.toLowerCase();
      if (dir.isRegional) regionalKeys.add(key);
      if (canonId) existingStaffIds.add(canonId);
      if (canonName) existingStaffNames.add(canonName.toLowerCase());

      const prev = canonicalByStaff.get(key);
      if (!prev) {
        const extraClone = s.extra ? { ...s.extra } : undefined;
        canonicalByStaff.set(key, {
          ...s,
          staffId: canonId,
          staffName: canonName,
          branchId: canonBranch,
          branchName: branchNameMap.get(canonBranch) || (dir.branchName && canonBranch === dir.branchId ? dir.branchName : '') || s.branchName || canonBranch,
          extra: extraClone,
        });
      } else {
        accumulateRawCounts(prev, s);   // (03 Dec 2026) one shared sum
        prev.posSubmitted += s.posSubmitted;
        prev.posRejected += s.posRejected;
        prev.sbSubmitted += s.sbSubmitted;
        prev.sbRejected += s.sbRejected;
        prev.khqrFailed += s.khqrFailed;
        prev.ccSubmitted += s.ccSubmitted;
        prev.ccRejected += s.ccRejected;
      }
    }

    // (3 Dec 2026) every staff member of the Staff Directory and the Merchant Visit Staff tab (Phnom Penh and Regional) is
    // listed, also with no task yet in the period (0 points) - as in the monthly table; before, only Management / HO Support /
    // Team Lead were added, so field staff with no task yet (many at the start of a month) were missing
    const managementRosterExtras: RawStaffRow[] = [];
    ppDirectoryScope.members.forEach((m) => {
      const empId = m.empId || '';
      const nameLower = (m.name || '').toLowerCase();
      if ((!empId || !existingStaffIds.has(empId)) && (!nameLower || !existingStaffNames.has(nameLower))) {
        if (empId) existingStaffIds.add(empId);
        if (nameLower) existingStaffNames.add(nameLower);
        if (m.isRegional) regionalKeys.add(empId || nameLower);
        managementRosterExtras.push({
          staffId: empId,
          staffName: m.name,
          branchId: m.branchId,
          branchName: branchNameMap.get(m.branchId) || m.branchName || m.branchId,
          posInstall: 0, posReplace: 0, posBattery: 0,
          sbInstall: 0, sbReplace: 0, sbMaint: 0, sbReturn: 0,
          khqrInstall: 0, khqrReplace: 0, khqrMaterials: 0,
          ccPrimary: 0, ccSupp: 0,
          posSubmitted: 0, posRejected: 0,
          sbSubmitted: 0, sbRejected: 0,
          khqrFailed: 0,
          ccSubmitted: 0, ccRejected: 0,
        });
      }
    });

    const combinedList = [...Array.from(canonicalByStaff.values()), ...managementRosterExtras];

    const base = combinedList
      .map((s) => {
        const meta = staffMetaMap.get(s.staffId) || staffMetaMap.get(s.staffName.toLowerCase());
        const isManagement = meta?.isManagement ?? isStaffManagementExempt(s.staffId, s.staffName, exemptSet);
        const isHoSupport = !isManagement && isStaffManagementExempt(s.staffId, s.staffName, hoSet);
        const isRegSupport = !isManagement && !isHoSupport && isStaffManagementExempt(s.staffId, s.staffName, regSupSet);
        const isTeamLead = isStaffManagementExempt(s.staffId, s.staffName, teamLeadSet);
        const isSpecialShift = !isManagement && !isHoSupport && !isRegSupport && isStaffManagementExempt(s.staffId, s.staffName, specialShiftSet);
        const position = isSpecialShift ? 'Special Shift' : meta?.position || (isManagement ? 'Management' : isHoSupport ? 'HO Support' : isRegSupport ? 'Regional Support' : 'MS Officer');

        const isRegional = regionalKeys.has(s.staffId || s.staffName.toLowerCase());
        const pts = computeKpiPoints(s, rmFor(isRegional), SPLIT_BOOTH);
        const canonicalBranchName = isSpecialShift ? 'Special Shift' : branchNameMap.get(s.branchId) || s.branchName || s.branchId;
        const totalSubmitted = s.posSubmitted + s.sbSubmitted + pts.khqrTasks + s.ccSubmitted;
        const totalIssues = s.posRejected + s.sbRejected + s.khqrFailed + s.ccRejected;
        const qualityPct = totalSubmitted > 0 ? Math.max(0, Math.round(((totalSubmitted - totalIssues) / totalSubmitted) * 100)) : 100;
        return {
          ...s,
          position,
          isManagement,
          isHoSupport,
          isRegSupport,
          isTeamLead,
          isSpecialShift,
          ...(isSpecialShift ? { branchId: '100' } : {}),
          branchName: canonicalBranchName,
          isPP: !isRegional,
          isRegional,
          ...pts,
          qualityPct,
          hasActivity: pts.totalTasks > 0 || s.posSubmitted > 0 || s.sbSubmitted > 0 || s.ccSubmitted > 0,
          // (3 Dec 2026) the staff member's Regional grade (Staff Directory)
          gradeId: isRegional ? (gradeOf(s.staffId)?.id || '') : '',
          gradeName: isRegional ? (gradeOf(s.staffId)?.name || '') : '',
        };
      });

    // (5 Dec 2026) Each staff member is measured against the CONFIGURED target of their group (KPI Settings): the
    // Phnom Penh target, or their Regional grade's target. The automatic fallback (when under 8% of a group reached the
    // target, the group's average, at least 8 pts, replaced it) is removed: it changed the target without showing it,
    // e.g. 24 pts against Grade A's 25 read 300% (24 / 8) instead of 96%, and the Branch table did not use it.
    const groupOf = (s: { isRegional: boolean; gradeId: string }) => (s.isRegional ? 'R' + s.gradeId : 'P');
    const benchmark = (group: string, gradeId: string): number => (
      group === 'P' ? activeTargets.staff : gradeTarget(regGrades?.grades.find((g) => g.id === gradeId) || null)
    );
    const effByGroup = new Map<string, number>();
    const effTargetOf = (s: { isRegional: boolean; gradeId: string }): number => {
      const g = groupOf(s);
      let v = effByGroup.get(g);
      if (v === undefined) { v = benchmark(g, s.gradeId); effByGroup.set(g, v); }
      return v;
    };

    // (3 Dec 2026) the targets are worked out over all Phnom Penh staff; the Special Shift view then lists its staff only
    return base
      .filter((s) => regionView !== 'SS' || s.isSpecialShift)
      .map((s) => {
        const effectiveStaffTarget = effTargetOf(s);
        const targetPct = s.isManagement
          ? (s.totalPoints > 0 && effectiveStaffTarget > 0 ? Math.min(999, Math.round((s.totalPoints / effectiveStaffTarget) * 1000) / 10) : 0)
          : (effectiveStaffTarget > 0 ? Math.min(999, Math.round((s.totalPoints / effectiveStaffTarget) * 1000) / 10) : 100);

        // Pacing target based on elapsed work days (e.g. Day 1: target = daily target)
        const pacingStaffTarget = Math.max(1, Math.round(effectiveStaffTarget * periodPacing.pacingRatio));
        const pacingPct = s.isManagement
          ? (s.totalPoints > 0 && pacingStaffTarget > 0 ? Math.min(999, Math.round((s.totalPoints / pacingStaffTarget) * 1000) / 10) : 0)
          : (pacingStaffTarget > 0 ? Math.min(999, Math.round((s.totalPoints / pacingStaffTarget) * 1000) / 10) : 100);
        const rating = getKpiRating(pacingPct, s.isManagement);
        return {
          ...s,
          targetPct,
          pacingPct,
          pacingTarget: pacingStaffTarget,
          rating,
          effectiveTarget: s.isManagement ? 0 : effectiveStaffTarget,
        };
      })
      .sort((a, b) => {
        if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
        if (b.totalTasks !== a.totalTasks) return b.totalTasks - a.totalTasks;
        if (a.isManagement !== b.isManagement) return a.isManagement ? 1 : -1;
        return a.staffName.localeCompare(b.staffName);
      });
  }, [data, rmFor, branchNameMap, activeTargets.staff, gradeTarget, gradeOf, regGrades, ppDirectoryScope, staffMetaMap, exemptSet, hoSet, regSupSet, specialShiftSet, teamLeadSet, periodPacing, regionView]);

  // (3 Dec 2026) the grades of each branch's Regional field staff: a branch's Regional target is the sum of theirs
  const regBranchGrades = useMemo(() => {
    const m = new Map<string, Array<KpiRegionalGrade | null>>();
    if (!regGrades) return m;
    enrichedStaff.forEach((s) => {
      if (!s.isRegional || s.isManagement || !s.branchId) return;
      const list = m.get(s.branchId) || [];
      list.push(gradeOf(s.staffId));
      m.set(s.branchId, list);
    });
    return m;
  }, [enrichedStaff, regGrades, gradeOf]);
  /** a branch's average Regional ratio (its staff's grades; none known: the default grade) */
  const regRatioFor = useCallback((branchId: string | null | undefined, kind: 'daily' | 'monthly'): number => {
    const list = branchId ? regBranchGrades.get(branchId) : undefined;
    if (!list || !list.length) return gradeRatio(kpiDefaultGrade(regGrades), kind);
    return list.reduce((a, g) => a + gradeRatio(g, kind), 0) / list.length;
  }, [regBranchGrades, gradeRatio, regGrades]);
  /** a branch's average Regional staff target for the period shown */
  const regStaffTargetFor = useCallback((branchId?: string | null): number => {
    const list = branchId ? regBranchGrades.get(branchId) : undefined;
    if (!list || !list.length) return gradeTarget(kpiDefaultGrade(regGrades));
    return list.reduce((a, g) => a + gradeTarget(g), 0) / list.length;
  }, [regBranchGrades, gradeTarget, regGrades]);

  const branchRows = useMemo(() => {
    const map = new Map<string, {
      branchId: string;
      branchName: string;
      isPP: boolean;
      staffCount: number;
      kpiStaffCount: number;
      /** (2 Dec 2026) the Regional part: their KPI staff and their counts (scored with the Regional points) */
      kpiStaffCountReg: number;
      /** (3 Dec 2026) the sum of the Regional KPI staff's grade targets */
      regTargetSum: number;
      rawReg: KpiRawCounts;
      mgtStaffCount: number;
      staffList: typeof enrichedStaff;
      raw: KpiRawCounts;
      totalSubmitted: number;
      totalIssues: number;
    }>();

    enrichedStaff.forEach((s) => {
      // (3 Dec 2026) field staff with no task yet are listed in the staff table but leave the branch figures as before
      if (!s.hasActivity && !s.isManagement && !s.isHoSupport && !s.isRegSupport && !s.isTeamLead) return;
      const key = (s.branchId && s.branchId !== 'UNASSIGNED') ? s.branchId : (s.branchName || 'UNASSIGNED');
      let b = map.get(key);
      if (!b) {
        b = {
          branchId: s.branchId || 'UNASSIGNED',
          branchName: (s.branchId && branchNameMap.get(s.branchId)) || s.branchName || 'Unassigned',
          isPP: s.isPP,
          staffCount: 0,
          kpiStaffCount: 0,
          kpiStaffCountReg: 0,
          regTargetSum: 0,
          rawReg: emptyRawCounts(),
          mgtStaffCount: 0,
          staffList: [],
          raw: {
            posInstall: 0, posReplace: 0, posBattery: 0,
            sbInstall: 0, sbReplace: 0, sbMaint: 0, sbReturn: 0,
            khqrInstall: 0, khqrReplace: 0, khqrMaterials: 0,
            ccPrimary: 0, ccSupp: 0,
          },
          totalSubmitted: 0,
          totalIssues: 0,
        };
        map.set(key, b);
      }
      b.staffCount += 1;
      if (s.isManagement) {
        b.mgtStaffCount += 1;
      } else {
        b.kpiStaffCount += 1;
        if (s.isRegional) { b.kpiStaffCountReg += 1; b.regTargetSum += gradeTarget(gradeOf(s.staffId)); }
      }
      if (s.isRegional) addRawCounts(b.rawReg, s);
      b.staffList.push(s);
      accumulateRawCounts(b.raw, s);   // (03 Dec 2026) one shared sum
      b.totalSubmitted += s.posSubmitted + s.sbSubmitted + s.khqrTasks + s.ccSubmitted;
      b.totalIssues += s.posRejected + s.sbRejected + s.khqrFailed + s.ccRejected;
    });

    const baseBranches = Array.from(map.values()).map((b) => {
      const regionalCount = b.staffList.filter((x) => x.isRegional).length;
      const isPP = regionalCount * 2 < b.staffList.length;              // (2 Dec 2026) a branch's region: most of its staff
      const pts = computeKpiPointsByRegion(b.raw, regionalCount > 0 ? b.rawReg : null, ruleMap, regionalRuleMap, SPLIT_BOOTH);
      const kpiCount = b.kpiStaffCount > 0 ? b.kpiStaffCount : b.staffCount;
      const ptsPerStaff = kpiCount > 0 ? Math.round((pts.totalPoints / kpiCount) * 10) / 10 : 0;
      const tasksPerStaff = kpiCount > 0 ? Math.round((pts.totalTasks / kpiCount) * 10) / 10 : 0;
      const qualityPct = b.totalSubmitted > 0 ? Math.max(0, Math.round(((b.totalSubmitted - b.totalIssues) / b.totalSubmitted) * 100)) : 100;
      return {
        ...b,
        isPP,
        isRegional: !isPP,
        ...pts,
        ptsPerStaff,
        tasksPerStaff,
        qualityPct,
      };
    });

    return baseBranches
      .map((b) => {
        // Branch target auto-multiplies by active field officers only (Management is exempt from field KPIs)
        const targetStaffCount = Math.max(1, b.kpiStaffCount > 0 ? b.kpiStaffCount : b.staffCount);
        // (2 Dec 2026) each Regional officer counts with the Regional staff target
        const regOfficers = b.kpiStaffCount > 0 ? b.kpiStaffCountReg : (b.isPP ? 0 : targetStaffCount);
        // (3 Dec 2026) each Regional officer with their own grade's target
        const regTarget = b.kpiStaffCount > 0 ? b.regTargetSum : regOfficers * regStaffTargetFor(b.branchId);
        const dynamicBranchTarget = (targetStaffCount - regOfficers) * activeTargets.staff + regTarget;
        const targetPct = dynamicBranchTarget > 0 ? Math.min(999, Math.round((b.totalPoints / dynamicBranchTarget) * 1000) / 10) : 100;

        // Pacing target based on elapsed work days (e.g. Day 1: 25 pts = 100% Meet Target)
        const pacingBranchTarget = Math.max(1, Math.round(dynamicBranchTarget * periodPacing.pacingRatio));
        const pacingPct = pacingBranchTarget > 0 ? Math.min(999, Math.round((b.totalPoints / pacingBranchTarget) * 1000) / 10) : 100;
        const rating = getKpiRating(pacingPct, false);
        return {
          ...b,
          targetPct,
          pacingPct,
          pacingTarget: pacingBranchTarget,
          rating,
          effectiveTarget: dynamicBranchTarget,
        };
      })
      .sort((a, b) => b.totalPoints - a.totalPoints || b.totalTasks - a.totalTasks);
  }, [enrichedStaff, branchNameMap, ruleMap, regionalRuleMap, activeTargets.staff, regStaffTargetFor, gradeTarget, gradeOf, periodPacing]);

  const taskCatalog = useMemo(() => {
    const agg = new Map<string, {
      code: string;
      category: KpiViewCategory;
      label: string;
      count: number;
      unitPts: number;
      points: number;
      unit: string;
      staffIds: Set<string>;
      branchIds: Set<string>;
    }>();

    // Seed directly from Settings KPI Rules so the task catalog stays 1:1 with Settings
    if (ruleMap.size > 0) {
      ruleMap.forEach((rule, code) => {
        const stat = STATIC_SUBCATEGORY_MAP.get(code);
        agg.set(code, {
          code,
          category: resolveTaskRuleCategory(code, ruleMap),
          label: rule.subCategory || stat?.defaultLabel || code.replace(/^MV_|^POS_|^SB_/, '').replace(/_/g, ' '),
          count: 0,
          unitPts: isBoothEventCode(code) ? (rule.active || rule.points > 0 ? rule.points : 0) : rulePts(ruleMap, code),
          points: 0,
          unit: stat?.unit || rule.unit || 'visits',
          staffIds: new Set(),
          branchIds: new Set(),
        });
      });
    } else {
      for (const def of STATIC_SUBCATEGORY_DEFS) {
        agg.set(def.code, {
          code: def.code,
          category: def.category,
          label: def.defaultLabel,
          count: 0,
          unitPts: rulePts(ruleMap, def.code),
          points: 0,
          unit: def.unit,
          staffIds: new Set(),
          branchIds: new Set(),
        });
      }
    }

    for (const s of enrichedStaff) {
      if (!isAdmin && userBranchId && s.branchId !== userBranchId) continue;
      if (branchFilter && s.branchId !== branchFilter) continue;
      const items = buildSubCategoryItems(s, rmFor(s.isRegional), false);
      const sKey = s.staffId || s.staffName.toLowerCase();
      for (const it of items) {
        if (it.count <= 0) continue;
        let cur = agg.get(it.code);
        if (!cur) {
          cur = {
            code: it.code,
            category: it.category,
            label: it.label,
            count: 0,
            unitPts: it.unitPts,
            points: 0,
            unit: it.unit,
            staffIds: new Set(),
            branchIds: new Set(),
          };
          agg.set(it.code, cur);
        }
        cur.count += it.count;
        cur.points += it.points;
        cur.staffIds.add(sKey);
        if (s.branchId) cur.branchIds.add(s.branchId);
      }
    }

    const list = Array.from(agg.values())
      .map((entry) => ({
        code: entry.code,
        category: entry.category,
        label: entry.label,
        count: entry.count,
        unitPts: entry.unitPts,
        points: Math.round(entry.points * 100) / 100,
        unit: entry.unit,
        staffCount: entry.staffIds.size,
        branchCount: entry.branchIds.size,
      }))
      .sort((a, b) => (b.count - a.count) || (b.points - a.points) || a.label.localeCompare(b.label));

    const byCode = new Map(list.map((it) => [it.code, it]));
    return { list, byCode };
  }, [enrichedStaff, ruleMap, rmFor, isAdmin, userBranchId, branchFilter]);

  const activeTaskMeta = useMemo(() => {
    if (taskFilter === 'ALL') return null;
    const hit = taskCatalog.byCode.get(taskFilter);
    if (hit) return hit;
    const rule = ruleMap.get(taskFilter);
    return {
      code: taskFilter,
      category: resolveTaskRuleCategory(taskFilter, ruleMap),
      label: rule?.subCategory || taskFilter,
      count: 0,
      unitPts: rulePts(ruleMap, taskFilter),
      points: 0,
      unit: rule?.unit || 'visits',
      staffCount: 0,
      branchCount: 0,
    };
  }, [taskFilter, taskCatalog, ruleMap]);

  const handleCategoryChange = useCallback((nextCat: 'ALL' | KpiViewCategory) => {
    startMatrixTransition(() => {
      setCategoryFilter(nextCat);
      if (nextCat !== 'ALL' && taskFilter !== 'ALL') {
        const meta = taskCatalog.byCode.get(taskFilter);
        if (meta && meta.category !== nextCat) {
          setTaskFilter('ALL');
        }
      }
    });
  }, [taskFilter, taskCatalog]);

  const handleSelectTaskFilter = useCallback((code: string, jumpToStaff = false) => {
    startMatrixTransition(() => {
      setTaskFilter(code);
      if (code !== 'ALL') {
        const metaCat = taskCatalog.byCode.get(code)?.category ?? resolveTaskRuleCategory(code, ruleMap);
        if (categoryFilter !== 'ALL' && categoryFilter !== metaCat) {
          setCategoryFilter(metaCat);
        }
      }
      if (jumpToStaff && code !== 'ALL') {
        setView('staff');
        setTableMode('staff');
        setStaffSubView('summary');
      }
    });
  }, [taskCatalog, ruleMap, categoryFilter]);

  const filteredBranches = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = branchRows.filter((b) => {
      if (branchFilter && b.branchId !== branchFilter) return false;
      if (categoryFilter === 'POS Terminal' && b.posTasks === 0) return false;
      if (categoryFilter === 'Sound Box' && b.sbTasks === 0) return false;
      if (categoryFilter === 'KHQR' && b.khqrTasks === 0) return false;
      if (categoryFilter === 'Credit Card' && b.ccTasks === 0) return false;
      if (categoryFilter === 'Merchant Visit' && b.mvTasks === 0) return false;
      if (categoryFilter === 'Booth Event' && b.boothTasks === 0) return false;
      if (!matchBranchQuery(q, b.branchId, b.branchName)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      let av: string | number = 0;
      let bv: string | number = 0;
      switch (branchSortKey) {
        case 'branchId':
          av = a.branchId;
          bv = b.branchId;
          break;
        case 'branchName':
          av = cleanBranchName(a.branchName);
          bv = cleanBranchName(b.branchName);
          break;
        case 'staffCount':
          av = a.staffCount;
          bv = b.staffCount;
          break;
        case 'posPoints':
          av = a.posPoints;
          bv = b.posPoints;
          break;
        case 'posTasks':
          av = a.posTasks;
          bv = b.posTasks;
          break;
        case 'sbPoints':
          av = a.sbPoints;
          bv = b.sbPoints;
          break;
        case 'sbTasks':
          av = a.sbTasks;
          bv = b.sbTasks;
          break;
        case 'khqrPoints':
          av = a.khqrPoints;
          bv = b.khqrPoints;
          break;
        case 'khqrTasks':
          av = a.khqrTasks;
          bv = b.khqrTasks;
          break;
        case 'ccPoints':
          av = a.ccPoints;
          bv = b.ccPoints;
          break;
        case 'ccTasks':
          av = a.ccTasks;
          bv = b.ccTasks;
          break;
        case 'mvPoints':
          av = a.mvPoints;
          bv = b.mvPoints;
          break;
        case 'mvTasks':
          av = a.mvTasks;
          bv = b.mvTasks;
          break;
        case 'boothPoints':
          av = a.boothPoints;
          bv = b.boothPoints;
          break;
        case 'boothTasks':
          av = a.boothTasks;
          bv = b.boothTasks;
          break;
        case 'ptsPerStaff':
          av = a.ptsPerStaff;
          bv = b.ptsPerStaff;
          break;
        case 'tasksPerStaff':
          av = a.tasksPerStaff;
          bv = b.tasksPerStaff;
          break;
        case 'totalTasks':
          av = a.totalTasks;
          bv = b.totalTasks;
          break;
        case 'targetPct':
          av = a.targetPct;
          bv = b.targetPct;
          break;
        case 'totalPoints':
        default:
          av = a.totalPoints;
          bv = b.totalPoints;
          break;
      }
      if (typeof av === 'string') {
        const cmp = String(av).localeCompare(String(bv), 'en', { numeric: true });
        return branchSortDir === 'asc' ? cmp : -cmp;
      }
      const numA = Number(av) || 0;
      const numB = Number(bv) || 0;
      return branchSortDir === 'asc' ? numA - numB : numB - numA;
    });
  }, [branchRows, branchFilter, categoryFilter, deferredQuery, branchSortKey, branchSortDir]);

  const filteredStaff = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = enrichedStaff.filter((s) => {
      if (!isAdmin && userBranchId && s.branchId !== userBranchId) return false;
      if (staffLevelFilter === 'field' && (s.isManagement || s.isHoSupport || s.isRegSupport)) return false;
      if (staffLevelFilter === 'ho_support' && !s.isHoSupport) return false;
      if (staffLevelFilter === 'reg_support' && !s.isRegSupport) return false;
      if (staffLevelFilter === 'team_lead' && !s.isTeamLead) return false;
      if (staffLevelFilter === 'management' && !s.isManagement) return false;
      if (branchFilter && s.branchId !== branchFilter) return false;
      if (categoryFilter === 'POS Terminal' && s.posTasks === 0) return false;
      if (categoryFilter === 'Sound Box' && s.sbTasks === 0) return false;
      if (categoryFilter === 'KHQR' && s.khqrTasks === 0) return false;
      if (categoryFilter === 'Credit Card' && s.ccTasks === 0) return false;
      if (categoryFilter === 'Merchant Visit' && s.mvTasks === 0) return false;
      if (categoryFilter === 'Booth Event' && s.boothTasks === 0) return false;
      if (!matchStaffQuery(q, s)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      let av: string | number = 0;
      let bv: string | number = 0;
      switch (staffSortKey) {
        case 'staffId':
          av = a.staffId;
          bv = b.staffId;
          break;
        case 'staffName':
          av = a.staffName;
          bv = b.staffName;
          break;
        case 'branchId':
          av = a.branchId;
          bv = b.branchId;
          break;
        case 'branchName':
          av = cleanBranchName(a.branchName);
          bv = cleanBranchName(b.branchName);
          break;
        case 'posPoints':
          av = a.posPoints;
          bv = b.posPoints;
          break;
        case 'posTasks':
          av = a.posTasks;
          bv = b.posTasks;
          break;
        case 'sbPoints':
          av = a.sbPoints;
          bv = b.sbPoints;
          break;
        case 'sbTasks':
          av = a.sbTasks;
          bv = b.sbTasks;
          break;
        case 'khqrPoints':
          av = a.khqrPoints;
          bv = b.khqrPoints;
          break;
        case 'khqrTasks':
          av = a.khqrTasks;
          bv = b.khqrTasks;
          break;
        case 'ccPoints':
          av = a.ccPoints;
          bv = b.ccPoints;
          break;
        case 'ccTasks':
          av = a.ccTasks;
          bv = b.ccTasks;
          break;
        case 'mvPoints':
          av = a.mvPoints;
          bv = b.mvPoints;
          break;
        case 'mvTasks':
          av = a.mvTasks;
          bv = b.mvTasks;
          break;
        case 'boothPoints':
          av = a.boothPoints;
          bv = b.boothPoints;
          break;
        case 'boothTasks':
          av = a.boothTasks;
          bv = b.boothTasks;
          break;
        case 'qualityPct':
          av = a.qualityPct;
          bv = b.qualityPct;
          break;
        case 'totalTasks':
          av = a.totalTasks;
          bv = b.totalTasks;
          break;
        case 'targetPct':
          av = a.targetPct;
          bv = b.targetPct;
          break;
        case 'totalPoints':
        default:
          av = a.totalPoints;
          bv = b.totalPoints;
          break;
      }
      if (typeof av === 'string') {
        const cmp = String(av).localeCompare(String(bv), 'en', { numeric: true });
        return staffSortDir === 'asc' ? cmp : -cmp;
      }
      const numA = Number(av) || 0;
      const numB = Number(bv) || 0;
      return staffSortDir === 'asc' ? numA - numB : numB - numA;
    });
  }, [enrichedStaff, isAdmin, userBranchId, branchFilter, categoryFilter, deferredQuery, staffSortKey, staffSortDir, staffLevelFilter]);

  const matrixTaskBranches = useMemo(() => {
    if (taskFilter === 'ALL') return filteredBranches;
    const matching = filteredBranches.filter((b) => getTaskMetric(b.raw, taskFilter, rmFor(b.isRegional)).count > 0);
    if (branchSortKey !== 'totalPoints' && branchSortKey !== 'selectedTask') return matching;
    const dirMul = branchSortKey === 'selectedTask' && branchSortDir === 'asc' ? 1 : -1;
    return [...matching].sort((a, b) => {
      const ma = getTaskMetric(a.raw, taskFilter, rmFor(a.isRegional));
      const mb = getTaskMetric(b.raw, taskFilter, rmFor(b.isRegional));
      const va = isTaskMode ? ma.count : ma.points;
      const vb = isTaskMode ? mb.count : mb.points;
      if (va !== vb) return (va - vb) * dirMul;
      return ((isTaskMode ? ma.points : ma.count) - (isTaskMode ? mb.points : mb.count)) * dirMul;
    });
  }, [filteredBranches, taskFilter, rmFor, branchSortKey, branchSortDir, isTaskMode]);

  const matrixTaskStaff = useMemo(() => {
    if (taskFilter === 'ALL') return filteredStaff;
    const matching = filteredStaff.filter((s) => getTaskMetric(s, taskFilter, rmFor(s.isRegional)).count > 0);
    if (staffSortKey !== 'totalPoints' && staffSortKey !== 'selectedTask') return matching;
    const dirMul = staffSortKey === 'selectedTask' && staffSortDir === 'asc' ? 1 : -1;
    return [...matching].sort((a, b) => {
      const ma = getTaskMetric(a, taskFilter, rmFor(a.isRegional));
      const mb = getTaskMetric(b, taskFilter, rmFor(b.isRegional));
      const va = isTaskMode ? ma.count : ma.points;
      const vb = isTaskMode ? mb.count : mb.points;
      if (va !== vb) return (va - vb) * dirMul;
      return ((isTaskMode ? ma.points : ma.count) - (isTaskMode ? mb.points : mb.count)) * dirMul;
    });
  }, [filteredStaff, taskFilter, rmFor, staffSortKey, staffSortDir, isTaskMode]);

  const statusFilteredBranches = useMemo(
    () => (statusFilter === 'ALL' ? matrixTaskBranches : matrixTaskBranches.filter((b) => b.rating === statusFilter)),
    [matrixTaskBranches, statusFilter]
  );

  const statusFilteredStaff = useMemo(
    () => (statusFilter === 'ALL' ? matrixTaskStaff : matrixTaskStaff.filter((s) => s.rating === statusFilter)),
    [matrixTaskStaff, statusFilter]
  );

  const totals = useMemo(() => {
    const raw: KpiRawCounts = {
      posInstall: 0, posReplace: 0, posBattery: 0,
      sbInstall: 0, sbReplace: 0, sbMaint: 0, sbReturn: 0,
      khqrInstall: 0, khqrReplace: 0, khqrMaterials: 0,
      ccPrimary: 0, ccSupp: 0,
    };
    let submitted = 0, issues = 0;
    const rawReg = emptyRawCounts();                                 // (2 Dec 2026) the Regional staff's part
    let anyReg = false;
    filteredBranches.forEach((b) => {
      if (b.kpiStaffCountReg > 0 || b.staffList.some((x) => x.isRegional)) { addRawCounts(rawReg, b.rawReg); anyReg = true; }
      raw.posInstall += b.raw.posInstall;
      raw.posReplace += b.raw.posReplace;
      raw.posBattery += b.raw.posBattery;
      raw.sbInstall += b.raw.sbInstall;
      raw.sbReplace += b.raw.sbReplace;
      raw.sbMaint += b.raw.sbMaint;
      raw.sbReturn += b.raw.sbReturn;
      raw.khqrInstall += b.raw.khqrInstall;
      raw.khqrReplace += b.raw.khqrReplace;
      raw.khqrMaterials += b.raw.khqrMaterials;
      raw.ccPrimary += b.raw.ccPrimary;
      raw.ccSupp += b.raw.ccSupp;
      raw.adjPts = (raw.adjPts || 0) + (b.raw.adjPts || 0);
      raw.adjBooth = (raw.adjBooth || 0) + (b.raw.adjBooth || 0);
      raw.boPos = (raw.boPos || 0) + (b.raw.boPos || 0);
      raw.boSb = (raw.boSb || 0) + (b.raw.boSb || 0);
      raw.boKhqr = (raw.boKhqr || 0) + (b.raw.boKhqr || 0);
      raw.boCc = (raw.boCc || 0) + (b.raw.boCc || 0);
      raw.boMv = (raw.boMv || 0) + (b.raw.boMv || 0);
      addExtraCounts(raw, b.raw);
      submitted += b.totalSubmitted;
      issues += b.totalIssues;
    });
    const pts = computeKpiPointsByRegion(raw, anyReg ? rawReg : null, ruleMap, regionalRuleMap, SPLIT_BOOTH);
    const activeBranchCount = filteredBranches.length;
    const kpiStaffOnly = filteredStaff.filter((s) => !s.isManagement);
    const mgtStaffOnly = filteredStaff.filter((s) => s.isManagement);
    const activeStaffCount = kpiStaffOnly.length;
    const totalStaffCount = filteredStaff.length;
    const avgBranchPts = activeBranchCount > 0 ? Math.round((pts.totalPoints / activeBranchCount) * 10) / 10 : 0;
    const avgStaffPts = activeStaffCount > 0 ? Math.round((pts.totalPoints / activeStaffCount) * 10) / 10 : 0;
    const avgBranchTasks = activeBranchCount > 0 ? Math.round((pts.totalTasks / activeBranchCount) * 10) / 10 : 0;
    const avgStaffTasks = activeStaffCount > 0 ? Math.round((pts.totalTasks / activeStaffCount) * 10) / 10 : 0;
    const qualityPct = submitted > 0 ? Math.max(0, Math.round(((submitted - issues) / submitted) * 100)) : 100;
    const branchesOnTarget = filteredBranches.filter((b) => (b.pacingPct ?? b.targetPct) >= 100).length;
    const staffOnTarget = kpiStaffOnly.filter((s) => (s.pacingPct ?? s.targetPct) >= 100).length;
    const totalBranchTargetPoints = filteredBranches.reduce((acc, b) => acc + (b.effectiveTarget || (Math.max(1, b.staffCount) * activeTargets.staff)), 0);
    const targetAchievementPct = totalBranchTargetPoints > 0
      ? Math.min(999, Math.round((pts.totalPoints / totalBranchTargetPoints) * 100))
      : (activeBranchCount > 0 ? Math.round(filteredBranches.reduce((acc, b) => acc + b.targetPct, 0) / activeBranchCount) : 0);
    const topBranch = [...filteredBranches].sort((a, b) => b.totalPoints - a.totalPoints || b.totalTasks - a.totalTasks)[0] || null;
    const topTaskBranch = [...filteredBranches].sort((a, b) => b.totalTasks - a.totalTasks || b.totalPoints - a.totalPoints)[0] || null;
    const topStaff = [...filteredStaff].sort((a, b) => b.totalPoints - a.totalPoints || b.totalTasks - a.totalTasks)[0] || null;
    const topTaskStaff = [...filteredStaff].sort((a, b) => b.totalTasks - a.totalTasks || b.totalPoints - a.totalPoints)[0] || null;
    return {
      raw,
      rawReg: anyReg ? rawReg : null,
      ...pts,
      activeBranchCount,
      activeStaffCount,
      totalStaffCount,
      mgtStaffCount: mgtStaffOnly.length,
      avgBranchPts,
      avgStaffPts,
      avgBranchTasks,
      avgStaffTasks,
      qualityPct,
      branchesOnTarget,
      staffOnTarget,
      totalBranchTargetPoints,
      targetAchievementPct,
      topBranch,
      topTaskBranch,
      topStaff,
      topTaskStaff,
    };
  }, [filteredBranches, filteredStaff, ruleMap, regionalRuleMap, activeTargets]);

  const timeSeries = useMemo(() => {
    const useRollingHistory = period === 'MONTH' && Boolean(allTimeKpi);
    const seriesData = useRollingHistory ? allTimeKpi : data;
    const seriesPeriod: KpiPeriod = useRollingHistory ? 'ALL' : period;
    const seriesRange = useRollingHistory ? { from: null, to: null } : range;
    if (!seriesData) return [];

    type SeriesBucket = KpiTimeBucketRaw & {
      posPoints: number;
      sbPoints: number;
      khqrPoints: number;
      ccPoints: number;
      mvPoints: number;
      boothPoints: number;
      posTasks: number;
      sbTasks: number;
      khqrTasks: number;
      ccTasks: number;
      mvTasks: number;
      boothTasks: number;
      totalTasks: number;
      totalPoints: number;
    };

    const emptyRawBucket = (p: string): KpiTimeBucketRaw => ({
      period: p,
      activeBranches: 0,
      activeStaff: 0,
      posInstall: 0, posReplace: 0, posBattery: 0,
      sbInstall: 0, sbReplace: 0, sbMaint: 0, sbReturn: 0,
      khqrInstall: 0, khqrReplace: 0, khqrMaterials: 0,
      ccPrimary: 0, ccSupp: 0,
    });

    const weekStartIso = (ymd: string): string => {
      const [yy, mm, dd] = ymd.split('-').map(Number);
      if (!yy || !mm || !dd) return ymd;
      const d = new Date(Date.UTC(yy, mm - 1, dd));
      const offset = (d.getUTCDay() + 6) % 7;
      d.setUTCDate(d.getUTCDate() - offset);
      return d.toISOString().slice(0, 10);
    };

    const quarterOfMonth = (ym: string): string => {
      const [yy, mm] = ym.split('-').map(Number);
      if (!yy || !mm) return ym;
      return `${yy}-Q${Math.ceil(mm / 3)}`;
    };

    let enriched: SeriesBucket[] = [];

    if ((granularity === 'monthly' || granularity === 'quarterly') && Array.isArray(seriesData.monthlyStaff) && seriesData.monthlyStaff.length > 0) {
      const buckets = new Map<string, { raw: KpiTimeBucketRaw; rawReg: KpiRawCounts | null; branches: Set<string>; staff: Set<string> }>();
      for (const ms of seriesData.monthlyStaff) {
        const dir = ppDirectoryScope.matchViewStaff(ms.staffId, ms.staffName, ms.branchId, ms.branchName);
        if (!dir) continue;
        if (!isAdmin && userBranchId && dir.branchId !== userBranchId) continue;
        if (branchFilter && dir.branchId !== branchFilter) continue;
        const pKey = granularity === 'quarterly' ? quarterOfMonth(ms.month) : ms.month;
        let b = buckets.get(pKey);
        if (!b) {
          b = { raw: emptyRawBucket(pKey), rawReg: null, branches: new Set(), staff: new Set() };
          buckets.set(pKey, b);
        }
        if (dir.isRegional) addRawCounts(b.rawReg || (b.rawReg = emptyRawCounts()), ms);   // (2 Dec 2026) Regional points
        b.branches.add(dir.branchId);
        b.staff.add(dir.empId || dir.name.toLowerCase());
        accumulateRawCounts(b.raw, ms);   // (03 Dec 2026) one shared sum
      }
      enriched = Array.from(buckets.values())
        .sort((a, b) => b.raw.period.localeCompare(a.raw.period))
        .map(({ raw, rawReg, branches: bSet, staff: sSet }) => ({
          ...raw,
          activeBranches: bSet.size,
          activeStaff: sSet.size,
          ...computeKpiPointsByRegion(raw, rawReg, ruleMap, regionalRuleMap, SPLIT_BOOTH),
        }));
    } else if ((granularity === 'daily' || granularity === 'weekly') && Array.isArray(seriesData.dailyStaff) && seriesData.dailyStaff.length > 0) {
      const posRate = totals.posTasks > 0 ? totals.posPoints / totals.posTasks : (rulePts(ruleMap, 'POS_INSTALL') || 2);
      const sbRate = totals.sbTasks > 0 ? totals.sbPoints / totals.sbTasks : (rulePts(ruleMap, 'SB_INSTALL') || 1);
      const khqrRate = totals.khqrTasks > 0 ? totals.khqrPoints / totals.khqrTasks : (rulePts(ruleMap, 'KHQR_INSTALL') || 1);
      const ccRate = totals.ccTasks > 0 ? totals.ccPoints / totals.ccTasks : (rulePts(ruleMap, 'CC_PRIMARY') || 2);
      const mvRate = totals.mvTasks > 0 ? totals.mvPoints / totals.mvTasks : (rulePts(ruleMap, 'MV_VISIT') || 1);
      const boothRate = totals.boothTasks > 0 ? totals.boothPoints / totals.boothTasks : (rulePts(ruleMap, 'MV_BOOTH_EVENT_FULL_DAY') || 30);

      const buckets = new Map<string, {
        period: string;
        branches: Set<string>;
        staff: Set<string>;
        posTasks: number;
        sbTasks: number;
        khqrTasks: number;
        ccTasks: number;
        mvTasks: number;
        boothTasks: number;
      }>();

      const rangeFromYmd = seriesRange.from ? ppYmdOf(seriesRange.from) : '';
      const rangeToYmd = seriesRange.to ? ppYmdOf(seriesRange.to) : '';
      for (const ds of seriesData.dailyStaff) {
        if (!ds.day) continue;
        if (rangeFromYmd && ds.day < rangeFromYmd) continue;
        if (rangeToYmd && ds.day >= rangeToYmd) continue;
        const dir = ppDirectoryScope.matchViewStaff(ds.staffId, ds.staffName, ds.branchId, ds.branchName);
        if (!dir) continue;
        if (!isAdmin && userBranchId && dir.branchId !== userBranchId) continue;
        if (branchFilter && dir.branchId !== branchFilter) continue;
        const pKey = granularity === 'weekly' ? weekStartIso(ds.day) : ds.day;
        let b = buckets.get(pKey);
        if (!b) {
          b = { period: pKey, branches: new Set(), staff: new Set(), posTasks: 0, sbTasks: 0, khqrTasks: 0, ccTasks: 0, mvTasks: 0, boothTasks: 0 };
          buckets.set(pKey, b);
        }
        if ((ds.totalTasks || 0) > 0) {
          b.branches.add(dir.branchId);
          b.staff.add(dir.empId || dir.name.toLowerCase());
        }
        b.posTasks += Number(ds.posTasks) || 0;
        b.sbTasks += Number(ds.sbTasks) || 0;
        b.khqrTasks += Number(ds.khqrTasks) || 0;
        b.ccTasks += Number(ds.ccTasks) || 0;
        // (27 Nov 2026) Booth Event days are a part of mv_tasks on the server: shown apart here
        const boothT = Number(ds.boothTasks) || 0;
        b.mvTasks += Math.max(0, (Number(ds.mvTasks) || 0) - boothT);
        b.boothTasks += boothT;
      }

      const toBucket = (p: string, b?: (typeof buckets extends Map<string, infer V> ? V : never)): SeriesBucket => {
        const posT = b?.posTasks || 0;
        const sbT = b?.sbTasks || 0;
        const khqrT = b?.khqrTasks || 0;
        const ccT = b?.ccTasks || 0;
        const mvT = b?.mvTasks || 0;
        const boothT = b?.boothTasks || 0;
        const posPoints = Math.round(posT * posRate * 10) / 10;
        const sbPoints = Math.round(sbT * sbRate * 10) / 10;
        const khqrPoints = Math.round(khqrT * khqrRate * 10) / 10;
        const ccPoints = Math.round(ccT * ccRate * 10) / 10;
        const mvPoints = Math.round(mvT * mvRate * 10) / 10;
        const boothPoints = Math.round(boothT * boothRate * 10) / 10;
        const totalPoints = Math.round((posPoints + sbPoints + khqrPoints + ccPoints + mvPoints + boothPoints) * 10) / 10;
        return {
          ...emptyRawBucket(p),
          activeBranches: b?.branches.size || 0,
          activeStaff: b?.staff.size || 0,
          posPoints,
          sbPoints,
          khqrPoints,
          ccPoints,
          mvPoints,
          boothPoints,
          posTasks: posT,
          sbTasks: sbT,
          khqrTasks: khqrT,
          ccTasks: ccT,
          mvTasks: mvT,
          boothTasks: boothT,
          totalTasks: posT + sbT + khqrT + ccT + mvT + boothT,
          totalPoints,
        };
      };

      if (granularity === 'daily') {
        const contiguous = buildDailyContiguousSeries(
          Array.from(buckets.keys()).map((d) => emptyRawBucket(d)),
          seriesPeriod,
          seriesRange
        );
        enriched = contiguous.map((c) => toBucket(c.period, buckets.get(c.period)));
      } else {
        enriched = Array.from(buckets.values())
          .sort((a, b) => b.period.localeCompare(a.period))
          .map((b) => toBucket(b.period, b));
      }
    } else {
      const rawDailyFilled = buildDailyContiguousSeries(seriesData.daily, seriesPeriod, seriesRange);
      const src =
        granularity === 'daily' ? rawDailyFilled :
        granularity === 'weekly' ? seriesData.weekly :
        granularity === 'quarterly' ? seriesData.quarterly :
        seriesData.monthly;
      enriched = src.map((row) => ({
        ...row,
        ...computeKpiPoints(row, ruleMap, SPLIT_BOOTH),
      }));
    }
    const workingDaysMode = seriesData?.targets?.workingDaysMode;
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
    const mapped = enriched.map((row, idx) => {
      const prev = enriched[idx + 1];
      const curMetric = isTaskMode ? row.totalTasks : row.totalPoints;
      const prevMetric = prev ? (isTaskMode ? prev.totalTasks : prev.totalPoints) : 0;
      const growthPct = prev && prevMetric > 0
        ? Math.round(((curMetric - prevMetric) / prevMetric) * 100)
        : null;
      const shortLabel =
        granularity === 'monthly' ? fmtMonth(row.period) :
        granularity === 'weekly' ? `Wk ${fmtShortDate(row.period)}` :
        granularity === 'daily' ? fmtShortDate(row.period) :
        row.period;
      const parsedMs = granularity === 'daily' && row.period.length >= 10 ? Date.parse(`${row.period.slice(0, 10)}T00:00:00Z`) : NaN;
      const utcDay = Number.isNaN(parsedMs) ? -1 : new Date(parsedMs).getUTCDay();
      const holidayName = granularity === 'daily' ? getCambodiaHoliday(row.period.slice(0, 10)) : null;
      const isHoliday = Boolean(holidayName);
      const isWeekend =
        granularity === 'daily' && utcDay >= 0
          ? workingDaysMode === 'mon_sat'
            ? utcDay === 0
            : isWeekendDay(row.period.slice(0, 10))
          : false;
      return {
        ...row,
        label: shortLabel,
        fullPeriod: row.period,
        growthPct,
        isWeekend,
        isHoliday,
        holidayName,
        dayOfWeek: utcDay >= 0 ? weekdayNames[utcDay] : undefined,
        ptsPerStaff: row.activeStaff > 0 ? Math.round((row.totalPoints / row.activeStaff) * 10) / 10 : 0,
        tasksPerStaff: row.activeStaff > 0 ? Math.round((row.totalTasks / row.activeStaff) * 10) / 10 : 0,
      };
    });

    const timelinePool = granularity === 'daily' ? mapped.slice(0, 30) : mapped;

    return [...timelinePool].sort((a, b) => {
      let av: string | number = 0;
      let bv: string | number = 0;
      switch (timelineSortKey) {
        case 'activeBranches':
          av = a.activeBranches;
          bv = b.activeBranches;
          break;
        case 'activeStaff':
          av = a.activeStaff;
          bv = b.activeStaff;
          break;
        case 'posPoints':
          av = a.posPoints;
          bv = b.posPoints;
          break;
        case 'posTasks':
          av = a.posTasks;
          bv = b.posTasks;
          break;
        case 'sbPoints':
          av = a.sbPoints;
          bv = b.sbPoints;
          break;
        case 'sbTasks':
          av = a.sbTasks;
          bv = b.sbTasks;
          break;
        case 'khqrPoints':
          av = a.khqrPoints;
          bv = b.khqrPoints;
          break;
        case 'khqrTasks':
          av = a.khqrTasks;
          bv = b.khqrTasks;
          break;
        case 'ccPoints':
          av = a.ccPoints;
          bv = b.ccPoints;
          break;
        case 'ccTasks':
          av = a.ccTasks;
          bv = b.ccTasks;
          break;
        case 'mvPoints':
          av = a.mvPoints;
          bv = b.mvPoints;
          break;
        case 'mvTasks':
          av = a.mvTasks;
          bv = b.mvTasks;
          break;
        case 'boothPoints':
          av = a.boothPoints;
          bv = b.boothPoints;
          break;
        case 'boothTasks':
          av = a.boothTasks;
          bv = b.boothTasks;
          break;
        case 'totalTasks':
          av = a.totalTasks;
          bv = b.totalTasks;
          break;
        case 'ptsPerStaff':
          av = a.ptsPerStaff;
          bv = b.ptsPerStaff;
          break;
        case 'tasksPerStaff':
          av = a.tasksPerStaff;
          bv = b.tasksPerStaff;
          break;
        case 'totalPoints':
          av = a.totalPoints;
          bv = b.totalPoints;
          break;
        case 'growthPct':
          av = a.growthPct ?? -9999;
          bv = b.growthPct ?? -9999;
          break;
        case 'period':
        default:
          av = a.period;
          bv = b.period;
          break;
      }
      if (typeof av === 'string') {
        const cmp = String(av).localeCompare(String(bv));
        return timelineSortDir === 'asc' ? cmp : -cmp;
      }
      const numA = Number(av) || 0;
      const numB = Number(bv) || 0;
      return timelineSortDir === 'asc' ? numA - numB : numB - numA;
    });
  }, [data, allTimeKpi, granularity, period, range, ruleMap, regionalRuleMap, timelineSortKey, timelineSortDir, ppDirectoryScope, totals, isAdmin, userBranchId, branchFilter, isTaskMode]);

  const rawSubCategoryBreakdown = useMemo(
    () => buildSubCategoryItemsByRegion(totals.raw, totals.rawReg, ruleMap, regionalRuleMap),
    [totals.raw, totals.rawReg, ruleMap, regionalRuleMap]
  );
  const backOfficeSubCatCount = useMemo(
    () => rawSubCategoryBreakdown.filter((sc) => isHoTaskCode(sc.code)).length,
    [rawSubCategoryBreakdown]
  );
  const subCategoryBreakdown = useMemo(
    () => (subCatIncludeBackOffice ? rawSubCategoryBreakdown : rawSubCategoryBreakdown.filter((sc) => !isHoTaskCode(sc.code))),
    [rawSubCategoryBreakdown, subCatIncludeBackOffice]
  );
  // (3 Dec 2026) KHQR Print & Laminate shows as many tasks as all KHQR Installations (New Installation + Replacement);
  // still not added to the task totals, so the installations are not counted twice
  const printLamTasks = useMemo(
    () =>
      (subCategoryBreakdown.find((sc) => sc.code === 'KHQR_INSTALL')?.count || 0) +
      (subCategoryBreakdown.find((sc) => sc.code === 'KHQR_REPLACE')?.count || 0),
    [subCategoryBreakdown]
  );
  const taskVol = useCallback(
    (sc: { code: string; count: number }): number => (sc.code === 'KHQR_PRINT_LAMINATE' ? printLamTasks : subCatTaskVolume(sc)),
    [printLamTasks]
  );

  const activeSubCategoryCount = useMemo(() => {
    const pool = categoryFilter === 'Back Office' ? rawSubCategoryBreakdown : subCategoryBreakdown;
    const list = categoryFilter === 'ALL'
      ? pool
      : pool.filter((sc) => sc.category === categoryFilter);
    return list.filter((sc) => sc.points !== 0 || sc.count > 0).length;
  }, [rawSubCategoryBreakdown, subCategoryBreakdown, categoryFilter]);

  const totalInSelectedCategory = useMemo(() => {
    const pool = categoryFilter === 'Back Office' ? rawSubCategoryBreakdown : subCategoryBreakdown;
    return categoryFilter === 'ALL'
      ? pool.length
      : pool.filter((sc) => sc.category === categoryFilter).length;
  }, [rawSubCategoryBreakdown, subCategoryBreakdown, categoryFilter]);

  const displayedSubCategories = useMemo(() => {
    if (!showSubCategories) return [];
    let list = categoryFilter === 'Back Office' ? rawSubCategoryBreakdown : subCategoryBreakdown;
    if (categoryFilter !== 'ALL') {
      list = list.filter((sc) => sc.category === categoryFilter);
    }
    if (subCatActiveOnly) {
      list = list.filter((sc) => sc.points !== 0 || sc.count > 0);
    }
    const q = subCatSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (sc) =>
          sc.label.toLowerCase().includes(q) ||
          sc.category.toLowerCase().includes(q) ||
          sc.code.toLowerCase().includes(q) ||
          sc.unit.toLowerCase().includes(q)
      );
    }
    if (subCatRankBy === 'tasks') {
      return [...list].sort(
        (a, b) => taskVol(b) - taskVol(a) || b.points - a.points || b.count - a.count
      );
    }
    return list;
  }, [showSubCategories, rawSubCategoryBreakdown, subCategoryBreakdown, categoryFilter, subCatActiveOnly, subCatSearch, subCatRankBy, taskVol]);

  const displayedSubCategoryPoints = useMemo(() => {
    return displayedSubCategories.reduce((acc, sc) => acc + sc.points, 0);
  }, [displayedSubCategories]);

  const displayedSubCategoryTasks = useMemo(() => {
    return displayedSubCategories.reduce((acc, sc) => acc + subCatTaskVolume(sc), 0);
  }, [displayedSubCategories]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    (data?.monthly || []).forEach((m) => { if (m.period) set.add(m.period); });
    (data?.monthlyStaff || []).forEach((m) => { if (m.month) set.add(m.month); });
    (data?.dailyBranch || []).forEach((d) => {
      if (d.day && d.day.length >= 7) set.add(d.day.substring(0, 7));
    });
    (data?.dailyStaff || []).forEach((d) => {
      if (d.day && d.day.length >= 7) set.add(d.day.substring(0, 7));
    });
    const now = new Date();
    set.add(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
    set.add(todayPP().slice(0, 7));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [data?.monthly, data?.monthlyStaff, data?.dailyBranch, data?.dailyStaff]);

  const donutMonthOptions = useMemo(() => {
    const set = new Set<string>(availableMonths);
    const cachedAll = allTimeKpi || getCachedKpiSummary(null, null);
    (cachedAll?.monthly || []).forEach((m) => { if (m.period) set.add(m.period); });
    (cachedAll?.monthlyStaff || []).forEach((m) => { if (m.month) set.add(m.month); });
    set.add(todayPP().slice(0, 7));
    if (donutMonth) set.add(donutMonth);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableMonths, allTimeKpi, donutMonth]);

  const donutStats = useMemo(() => {
    const todayIso = todayPP();
    const curYm = todayIso.slice(0, 7);
    const targetYm = donutMonth || curYm;
    const [yStr, mStr] = targetYm.split('-');
    const viewYear = parseInt(yStr, 10) || parseInt(curYm.slice(0, 4), 10);
    const viewMonth = parseInt(mStr, 10) || parseInt(curYm.slice(5, 7), 10);
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const excludeHolidays = data?.targets?.excludeHolidays !== false;
    const monSat = data?.targets?.workingDaysMode === 'mon_sat';

    let totalWorkDays = 0;
    let workDaysSoFar = 0;
    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dateObj = new Date(viewYear, viewMonth - 1, dayNum);
      const isoDay = `${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const dow = dateObj.getDay();
      const isWeekend = dow === 0 || (!monSat && dow === 6);
      const isHoliday = Boolean(getCambodiaHoliday(isoDay));
      const isWorkDay = !isWeekend && !(excludeHolidays && isHoliday);
      if (isWorkDay) {
        totalWorkDays += 1;
        if (isoDay <= todayIso) workDaysSoFar += 1;
      }
    }
    if (totalWorkDays <= 0) {
      const summary = getMonthWorkDaysSummary(viewYear, viewMonth);
      totalWorkDays = summary.workDays > 0 ? summary.workDays : (data?.targets?.workDaysInMonth ?? 21);
    }

    let elapsedWorkDays = 1;
    if (targetYm < curYm) {
      elapsedWorkDays = totalWorkDays;
    } else if (targetYm > curYm) {
      elapsedWorkDays = 1;
    } else {
      elapsedWorkDays = Math.max(1, Math.min(totalWorkDays, workDaysSoFar));
    }
    const pacingRatio = Math.min(1, Math.max(0.01, elapsedWorkDays / Math.max(1, totalWorkDays)));

    // Monthly target points for current branch/filter scope
    const monthlyStaffTarget = data?.targets?.staffMonthlyTarget ?? activeTargets.staff;
    const targetPoints = filteredBranches.reduce((acc, b) => {
      const n = Math.max(1, b.kpiStaffCount > 0 ? b.kpiStaffCount : b.staffCount);
      const reg = b.kpiStaffCount > 0 ? b.kpiStaffCountReg : (b.isPP ? 0 : n);       // (2 Dec 2026) Regional target
      return acc + (n - reg) * monthlyStaffTarget + reg * monthlyStaffTarget * regRatioFor(b.branchId, 'monthly');
    }, 0);

    // Month-specific actual points from monthlyStaff (falling back to all-time cache if narrowed period excludes targetYm)
    const primaryRows = (data?.monthlyStaff || []).filter((ms) => ms.month === targetYm);
    const useCacheFallback = primaryRows.length === 0 && period !== 'ALL' && !(period === 'MONTH' && targetYm === curYm);
    const monthRows = useCacheFallback
      ? ((allTimeKpi || getCachedKpiSummary(null, null))?.monthlyStaff || []).filter((ms) => ms.month === targetYm)
      : primaryRows;

    const q = deferredQuery.trim().toLowerCase();
    const branchAcc = new Map<string, { branchId: string; branchName: string; raw: KpiRawCounts; rawReg: KpiRawCounts | null }>();
    for (const ms of monthRows) {
      const dir = ppDirectoryScope.matchViewStaff(ms.staffId, ms.staffName, ms.branchId, ms.branchName);
      if (!dir) continue;
      const canonBranch = dir.branchId || ms.branchId || 'UNASSIGNED';
      const canonName = branchNameMap.get(canonBranch) || ms.branchName || canonBranch;
      if (branchFilter && canonBranch !== branchFilter) continue;
      if (!matchBranchQuery(q, canonBranch, canonName)) continue;
      let b = branchAcc.get(canonBranch);
      if (!b) {
        b = {
          branchId: canonBranch,
          branchName: canonName,
          raw: {
            posInstall: 0, posReplace: 0, posBattery: 0,
            sbInstall: 0, sbReplace: 0, sbMaint: 0, sbReturn: 0,
            khqrInstall: 0, khqrReplace: 0, khqrMaterials: 0,
            ccPrimary: 0, ccSupp: 0,
          },
          rawReg: null,
        };
        branchAcc.set(canonBranch, b);
      }
      if (dir.isRegional) addRawCounts(b.rawReg || (b.rawReg = emptyRawCounts()), ms);
      accumulateRawCounts(b.raw, ms);   // (03 Dec 2026) one shared sum
    }

    let actualPoints = 0;
    branchAcc.forEach((b) => {
      const pts = computeKpiPointsByRegion(b.raw, b.rawReg, ruleMap, regionalRuleMap, SPLIT_BOOTH);
      if (categoryFilter === 'POS Terminal' && pts.posTasks === 0) return;
      if (categoryFilter === 'Sound Box' && pts.sbTasks === 0) return;
      if (categoryFilter === 'KHQR' && pts.khqrTasks === 0) return;
      if (categoryFilter === 'Credit Card' && pts.ccTasks === 0) return;
      if (categoryFilter === 'Merchant Visit' && pts.mvTasks === 0) return;
      if (categoryFilter === 'Booth Event' && pts.boothTasks === 0) return;
      actualPoints += pts.totalPoints;
    });
    actualPoints = Math.round(actualPoints * 10) / 10;

    return {
      month: targetYm,
      periodLabel: fmtMonth(targetYm),
      actualPoints,
      targetPoints,
      elapsedWorkDays,
      totalWorkDays,
      pacingRatio,
    };
  }, [
    donutMonth,
    allTimeKpi,
    data?.monthlyStaff,
    data?.targets?.excludeHolidays,
    data?.targets?.workingDaysMode,
    data?.targets?.workDaysInMonth,
    data?.targets?.staffMonthlyTarget,
    activeTargets.staff,
    filteredBranches,
    period,
    deferredQuery,
    ppDirectoryScope,
    branchNameMap,
    branchFilter,
    ruleMap,
    regionalRuleMap,
    regRatioFor,
    categoryFilter,
  ]);

  const dailyBranchReady = visitedDailyBranch || (tableMode === 'branch' && branchSubView === 'daily');
  const dailyBranchMap = useMemo(() => {
    const map = new Map<string, KpiDailyBranchRaw>();
    if (!dailyBranchReady) return map;
    if (Array.isArray(data?.dailyBranch)) {
      for (const item of data.dailyBranch) {
        map.set(`${item.branchId}__${item.day}`, item);
      }
    }
    return map;
  }, [dailyBranchReady, data?.dailyBranch]);

  const matrixDaysMap = useMemo(() => {
    const map = new Map<number, (typeof matrixDays)[number]>();
    for (const d of matrixDays) {
      map.set(d.dayNum, d);
    }
    return map;
  }, [matrixDays]);

  const dailyBranchRows = useMemo(() => {
    if (!dailyBranchReady) return [];
    // Effective work days in this selected month (Mon-Fri excluding Cambodian public holidays)
    const workDays = monthWorkDaysSummary.workDays > 0 ? monthWorkDaysSummary.workDays : (data?.targets?.workDaysInMonth ?? 21);
    const staffDailyTarget = data?.targets?.staffDailyTarget ?? 5;
    const staffMonthlyTarget = Math.round(staffDailyTarget * workDays);

    return matrixTaskBranches.map((b) => {
      let monthTotal = 0; // (5 Dec 2026) KPI total: every day counts, weekends and holidays included
      let allDaysTotal = 0; // raw sum of all calendar days
      let weekendHolidayTasks = 0;

      const days = matrixDays.map((d) => {
        const item = dailyBranchMap.get(`${b.branchId}__${d.isoDay}`);
        const count = isTaskMode ? round2(item?.totalTasks ?? 0) : round2(item?.totalPts ?? 0);
        allDaysTotal += count;
        monthTotal += count; // (5 Dec 2026) weekend / holiday work counts too (targets still use work days)
        if (!d.isWorkDay) weekendHolidayTasks += count;
        return {
          dayNum: d.dayNum,
          isoDay: d.isoDay,
          count,
          raw: item,
          isWorkDay: d.isWorkDay,
          isWeekend: d.isWeekend,
          isHoliday: d.isHoliday,
          holidayName: d.holidayName,
        };
      });

      monthTotal = round2(monthTotal);
      allDaysTotal = round2(allDaysTotal);
      weekendHolidayTasks = round2(weekendHolidayTasks);

      // Branch target dynamically follows Individual Target multiplied by number of staff in branch
      const staffCount = Math.max(1, b.staffCount);
      const regN = Math.min(staffCount, b.kpiStaffCountReg || 0);        // (2 Dec 2026) Regional officers: Regional target
      const staffMul = staffCount - regN + regN * regRatioFor(b.branchId, 'daily');
      const bDailyTarget = staffDailyTarget * staffMul;
      const bMonthlyTarget = staffMonthlyTarget * staffMul;

      const dailyAvg = workDays > 0 ? Math.round((monthTotal / workDays) * 10) / 10 : 0;
      const targetPct = bMonthlyTarget > 0 ? Math.round((monthTotal / bMonthlyTarget) * 100) : 0;

      // Pacing target: elapsed work days × daily target (e.g. yesterday got 25 = 100% pacing -> Meet Target)
      const pacingTarget = Math.max(1, bDailyTarget * pacingInfo.elapsedWorkDays);
      const pacingPct = pacingTarget > 0 ? Math.round((monthTotal / pacingTarget) * 100) : 0;
      const rating = getKpiRating(pacingPct);

      return {
        branchId: b.branchId,
        branchName: b.branchName,
        staffCount: b.staffCount,
        days,
        monthTotalTasks: monthTotal,
        allDaysTotal,
        weekendHolidayTasks,
        dailyAvg,
        target: bMonthlyTarget,
        dailyTarget: bDailyTarget,
        pacingTarget,
        targetPct,
        pacingPct,
        rating,
      };
    });
  }, [dailyBranchReady, matrixTaskBranches, matrixDays, dailyBranchMap, data?.targets, monthWorkDaysSummary, pacingInfo, isTaskMode, regRatioFor]);

  const matrixDayTotals = useMemo(() => {
    if (dailyBranchRows.length === 0) {
      return { totalsByDay: {}, allGrandTotal: 0, avgDailyTotal: 0 };
    }
    const totalsByDay: { [dayNum: number]: number } = {};
    let allGrandTotal = 0;
    matrixDays.forEach((d) => { totalsByDay[d.dayNum] = 0; });

    for (const row of dailyBranchRows) {
      allGrandTotal += row.monthTotalTasks;
      for (const d of row.days) {
        totalsByDay[d.dayNum] += d.count;
      }
    }

    for (const d of matrixDays) {
      totalsByDay[d.dayNum] = round2(totalsByDay[d.dayNum]);
    }
    allGrandTotal = round2(allGrandTotal);

    const workDays = monthWorkDaysSummary.workDays > 0 ? monthWorkDaysSummary.workDays : (data?.targets?.workDaysInMonth ?? 21);
    const avgDailyTotal = workDays > 0 ? Math.round((allGrandTotal / workDays) * 10) / 10 : 0;

    return {
      totalsByDay,
      allGrandTotal,
      avgDailyTotal,
    };
  }, [dailyBranchRows, matrixDays, monthWorkDaysSummary, data?.targets?.workDaysInMonth]);

  const sortedDailyBranchRows = useMemo(() => {
    return [...dailyBranchRows].sort((a, b) => {
      let cmp = 0;
      if (dailySortKey.startsWith('day_')) {
        const dNum = parseInt(dailySortKey.replace('day_', ''), 10);
        const countA = a.days[dNum - 1]?.count ?? 0;
        const countB = b.days[dNum - 1]?.count ?? 0;
        cmp = countA - countB;
      } else if (dailySortKey === 'branchId') {
        cmp = a.branchId.localeCompare(b.branchId, 'en', { numeric: true });
      } else if (dailySortKey === 'branchName') {
        cmp = a.branchName.localeCompare(b.branchName);
      } else if (dailySortKey === 'dailyAvg') {
        cmp = a.dailyAvg - b.dailyAvg;
      } else if (dailySortKey === 'targetPct') {
        cmp = a.targetPct - b.targetPct;
      } else {
        cmp = a.monthTotalTasks - b.monthTotalTasks;
      }
      return dailySortDir === 'asc' ? cmp : -cmp;
    });
  }, [dailyBranchRows, dailySortKey, dailySortDir]);

  const dailyBranchPg = usePager(sortedDailyBranchRows.length, [dailyMatrixMonth, branchFilter, categoryFilter, taskFilter, deferredQuery], `${tableMode}:${branchSubView}`);

  const stepDailyMonth = useLatestFn((direction: -1 | 1) => {
    const [yStr, mStr] = (dailyMatrixMonth || '').split('-');
    const curYear = parseInt(yStr, 10) || new Date().getFullYear();
    const curMonth = parseInt(mStr, 10) || (new Date().getMonth() + 1);
    const dateObj = new Date(curYear, curMonth - 1 + direction, 1);
    const newMonthStr = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;
    startMatrixTransition(() => setDailyMatrixMonth(newMonthStr));
  });

  const exportDailyBranchCsv = useLatestFn(async () => {
    if (!matrixTaskBranches.length) return 0;
    const header = [
      'No.',
      'Branch Name',
      'Branch Code',
      ...matrixDays.map((d) =>
        d.isHoliday
          ? `${d.dayNum} (${d.dayOfWeek} · HOL - ${d.holidayName})`
          : d.isWeekend
          ? `${d.dayNum} (${d.dayOfWeek} · Weekend)`
          : `${d.dayNum} (${d.dayOfWeek})`
      ),
      isTaskMode ? 'Month KPI Tasks (Work Days)' : 'Month KPI Points (Work Days)',
      'Daily Average (per work day)',
      'Monthly Target',
      'Achievement %',
      'Performance',
    ];
    const rows = sortedDailyBranchRows.map((r, i) => [
      i + 1,
      r.branchName,
      r.branchId,
      ...r.days.map((d) => d.count),
      r.monthTotalTasks,
      r.dailyAvg,
      r.target,
      `${r.targetPct}%`,
      r.rating,
    ]);

    // Footer summary row
    rows.push([
      'Total',
      'Total Across All Branches (Work Days KPI)',
      'ALL',
      ...matrixDays.map((d) => matrixDayTotals.totalsByDay[d.dayNum] || 0),
      matrixDayTotals.allGrandTotal,
      matrixDayTotals.avgDailyTotal,
      '',
      '',
      '',
    ]);

    downloadCsv(`KPI_Daily_Tasks_Branch_${dailyMatrixMonth}`, header, rows);
    return matrixTaskBranches.length;
  });

  const dailyStaffReady = visitedDailyStaff || (tableMode === 'staff' && staffSubView === 'daily');
  const dailyStaffMap = useMemo(() => {
    const map = new Map<string, KpiDailyStaffRaw>();
    if (!dailyStaffReady) return map;
    if (Array.isArray(data?.dailyStaff)) {
      for (const item of data.dailyStaff) {
        map.set(`${item.staffId}__${item.day}`, item);
      }
    }
    return map;
  }, [dailyStaffReady, data?.dailyStaff]);

  const dailyStaffRows = useMemo(() => {
    if (!dailyStaffReady) return [];
    const workDays = monthWorkDaysSummary.workDays > 0 ? monthWorkDaysSummary.workDays : (data?.targets?.workDaysInMonth ?? 21);
    const staffDailyTarget = data?.targets?.staffDailyTarget ?? 5;
    const monthlyTarget = Math.round(staffDailyTarget * workDays);

    return matrixTaskStaff.map((s) => {
      let monthTotal = 0;
      let allDaysTotal = 0;
      let weekendHolidayTasks = 0;
      const sDaily = s.isRegional ? staffDailyTarget * regRatioForStaff(s.staffId, 'daily') : staffDailyTarget;   // (2 Dec 2026; grade 3 Dec)
      const sMonthly = s.isRegional ? Math.round(sDaily * workDays) : monthlyTarget;

      const days = matrixDays.map((d) => {
        const item = dailyStaffMap.get(`${s.staffId}__${d.isoDay}`);
        const count = isTaskMode ? round2(item?.totalTasks ?? 0) : round2(item?.totalPts ?? 0);
        allDaysTotal += count;
        monthTotal += count; // (5 Dec 2026) weekend / holiday work counts too (targets still use work days)
        if (!d.isWorkDay) weekendHolidayTasks += count;
        return {
          dayNum: d.dayNum,
          isoDay: d.isoDay,
          count,
          raw: item,
          isWorkDay: d.isWorkDay,
          isWeekend: d.isWeekend,
          isHoliday: d.isHoliday,
          holidayName: d.holidayName,
        };
      });

      monthTotal = round2(monthTotal);
      allDaysTotal = round2(allDaysTotal);
      weekendHolidayTasks = round2(weekendHolidayTasks);

      const isManagement = s.isManagement;
      const dailyAvg = workDays > 0 ? Math.round((monthTotal / workDays) * 10) / 10 : 0;
      const targetPct = isManagement ? 0 : (sMonthly > 0 ? Math.round((monthTotal / sMonthly) * 100) : 0);

      // Pacing target: elapsed work days × daily target
      const pacingStaffTarget = Math.max(1, sDaily * pacingInfo.elapsedWorkDays);
      const pacingPct = isManagement ? 0 : (pacingStaffTarget > 0 ? Math.round((monthTotal / pacingStaffTarget) * 100) : 0);
      const rating = getKpiRating(pacingPct, isManagement);

      return {
        staffId: s.staffId,
        staffName: s.staffName,
        position: s.position,
        isManagement,
        branchId: s.branchId,
        branchName: s.branchName,
        days,
        monthTotalTasks: monthTotal,
        allDaysTotal,
        weekendHolidayTasks,
        dailyAvg,
        target: isManagement ? 0 : sMonthly,
        dailyTarget: sDaily,
        pacingTarget: pacingStaffTarget,
        targetPct,
        pacingPct,
        rating,
      };
    });
  }, [dailyStaffReady, matrixTaskStaff, matrixDays, dailyStaffMap, data?.targets, monthWorkDaysSummary, pacingInfo, isTaskMode, regRatioForStaff]);

  const matrixStaffDayTotals = useMemo(() => {
    if (dailyStaffRows.length === 0) {
      return { totalsByDay: {}, allGrandTotal: 0, avgDailyTotal: 0 };
    }
    const totalsByDay: { [dayNum: number]: number } = {};
    let allGrandTotal = 0;
    matrixDays.forEach((d) => { totalsByDay[d.dayNum] = 0; });

    for (const row of dailyStaffRows) {
      allGrandTotal += row.monthTotalTasks;
      for (const d of row.days) {
        totalsByDay[d.dayNum] += d.count;
      }
    }

    for (const d of matrixDays) {
      totalsByDay[d.dayNum] = round2(totalsByDay[d.dayNum]);
    }
    allGrandTotal = round2(allGrandTotal);

    const workDays = monthWorkDaysSummary.workDays > 0 ? monthWorkDaysSummary.workDays : (data?.targets?.workDaysInMonth ?? 21);
    const avgDailyTotal = workDays > 0 ? Math.round((allGrandTotal / workDays) * 10) / 10 : 0;

    return {
      totalsByDay,
      allGrandTotal,
      avgDailyTotal,
    };
  }, [dailyStaffRows, matrixDays, monthWorkDaysSummary, data?.targets?.workDaysInMonth]);

  const sortedDailyStaffRows = useMemo(() => {
    return [...dailyStaffRows].sort((a, b) => {
      let cmp = 0;
      if (dailyStaffSortKey.startsWith('day_')) {
        const dNum = parseInt(dailyStaffSortKey.replace('day_', ''), 10);
        const countA = a.days[dNum - 1]?.count ?? 0;
        const countB = b.days[dNum - 1]?.count ?? 0;
        cmp = countA - countB;
      } else if (dailyStaffSortKey === 'staffId') {
        cmp = a.staffId.localeCompare(b.staffId, 'en', { numeric: true });
      } else if (dailyStaffSortKey === 'staffName') {
        cmp = a.staffName.localeCompare(b.staffName);
      } else if (dailyStaffSortKey === 'branchId') {
        cmp = a.branchId.localeCompare(b.branchId, 'en', { numeric: true });
      } else if (dailyStaffSortKey === 'dailyAvg') {
        cmp = a.dailyAvg - b.dailyAvg;
      } else if (dailyStaffSortKey === 'targetPct') {
        cmp = a.targetPct - b.targetPct;
      } else {
        cmp = a.monthTotalTasks - b.monthTotalTasks;
      }
      return dailyStaffSortDir === 'asc' ? cmp : -cmp;
    });
  }, [dailyStaffRows, dailyStaffSortKey, dailyStaffSortDir]);

  const dailyStaffPg = usePager(sortedDailyStaffRows.length, [dailyMatrixMonth, branchFilter, categoryFilter, taskFilter, deferredQuery], `${tableMode}:${staffSubView}`);

  const exportDailyStaffCsv = useLatestFn(async () => {
    if (!matrixTaskStaff.length) return 0;
    const header = [
      'No.',
      'Staff Name',
      'Staff ID',
      'Position',
      'Role / Level',
      'Branch Name',
      'Branch Code',
      ...matrixDays.map((d) =>
        d.isHoliday
          ? `${d.dayNum} (${d.dayOfWeek} · HOL - ${d.holidayName})`
          : d.isWeekend
          ? `${d.dayNum} (${d.dayOfWeek} · Weekend)`
          : `${d.dayNum} (${d.dayOfWeek})`
      ),
      isTaskMode ? 'Month KPI Tasks (Work Days)' : 'Month KPI Points (Work Days)',
      'Daily Average (per work day)',
      'Monthly Target',
      'Achievement %',
      'Performance',
    ];
    const rows = sortedDailyStaffRows.map((r, i) => [
      i + 1,
      r.staffName,
      r.staffId,
      r.position || '—',
      r.isManagement ? 'Management' : 'Field Officer',
      cleanBranchName(r.branchName),
      r.branchId,
      ...r.days.map((d) => d.count),
      r.monthTotalTasks,
      r.dailyAvg,
      r.isManagement ? '—' : r.target,
      r.isManagement ? '—' : `${r.targetPct}%`,
      r.rating,
    ]);

    // Footer summary row
    rows.push([
      'Total',
      'ALL',
      'Total Across All Staff (Work Days KPI)',
      '',
      '',
      '',
      '',
      ...matrixDays.map((d) => matrixStaffDayTotals.totalsByDay[d.dayNum] || 0),
      matrixStaffDayTotals.allGrandTotal,
      matrixStaffDayTotals.avgDailyTotal,
      '',
      '',
      '',
    ]);

    downloadCsv(`KPI_Daily_Tasks_Staff_${dailyMatrixMonth}`, header, rows);
    return matrixTaskStaff.length;
  });

  const top10Data = useMemo(() => {
    const rankCompare = (a: { totalPoints: number; totalTasks: number }, b: { totalPoints: number; totalTasks: number }) =>
      isTaskMode ? (b.totalTasks - a.totalTasks || b.totalPoints - a.totalPoints) : (b.totalPoints - a.totalPoints || b.totalTasks - a.totalTasks);

    if (selectedTopMonth === 'ALL' || !data) {
      const topBranches = isTaskMode ? [...branchRows].sort(rankCompare).slice(0, 10) : branchRows.slice(0, 10);
      const fieldOnly = enrichedStaff.filter((s) => !s.isManagement);
      const topStaff = isTaskMode ? [...fieldOnly].sort(rankCompare).slice(0, 10) : fieldOnly.slice(0, 10);
      return {
        branches: topBranches,
        staff: topStaff,
      };
    }
    const primaryMonthStaff = data.monthlyStaff.filter((ms) => ms.month === selectedTopMonth);
    const sourceMonthStaff =
      primaryMonthStaff.length > 0
        ? primaryMonthStaff
        : ((allTimeKpi || getCachedKpiSummary(null, null))?.monthlyStaff || []).filter((ms) => ms.month === selectedTopMonth);
    const monthStaff = sourceMonthStaff
      .map((ms) => {
        const dir = ppDirectoryScope.matchViewStaff(ms.staffId, ms.staffName, ms.branchId, ms.branchName);
        if (!dir) return null;
        const canonBranch = dir.branchId || ms.branchId;
        const pts = computeKpiPoints(ms, rmFor(dir.isRegional), SPLIT_BOOTH);
        return {
          ...ms,
          staffId: dir.empId || ms.staffId,
          staffName: dir.name || ms.staffName,
          branchId: canonBranch,
          branchName: branchNameMap.get(canonBranch) || ms.branchName || canonBranch,
          isManagement: dir.isManagement,
          isRegional: dir.isRegional,
          ...pts,
        };
      })
      .filter((ms): ms is NonNullable<typeof ms> => ms !== null && ms.totalTasks > 0 && !ms.isManagement)
      .sort(rankCompare);

    const bMap = new Map<string, { branchId: string; branchName: string; staffCount: number; raw: KpiRawCounts; rawReg: KpiRawCounts | null }>();
    monthStaff.forEach((s) => {
      const k = s.branchId || 'UNASSIGNED';
      let b = bMap.get(k);
      if (!b) {
        b = {
          branchId: k,
          branchName: branchNameMap.get(k) || s.branchName || 'Unassigned',
          staffCount: 0,
          raw: {
            posInstall: 0, posReplace: 0, posBattery: 0,
            sbInstall: 0, sbReplace: 0, sbMaint: 0, sbReturn: 0,
            khqrInstall: 0, khqrReplace: 0, khqrMaterials: 0,
            ccPrimary: 0, ccSupp: 0,
          },
          rawReg: null,
        };
        bMap.set(k, b);
      }
      b.staffCount += 1;
      if (s.isRegional) addRawCounts(b.rawReg || (b.rawReg = emptyRawCounts()), s);
      accumulateRawCounts(b.raw, s);   // (03 Dec 2026) one shared sum
    });

    const monthBranches = Array.from(bMap.values())
      .map((b) => {
        const pts = computeKpiPointsByRegion(b.raw, b.rawReg, ruleMap, regionalRuleMap, SPLIT_BOOTH);
        return {
          ...b,
          ...pts,
          ptsPerStaff: b.staffCount > 0 ? Math.round((pts.totalPoints / b.staffCount) * 10) / 10 : 0,
          tasksPerStaff: b.staffCount > 0 ? Math.round((pts.totalTasks / b.staffCount) * 10) / 10 : 0,
        };
      })
      .sort(rankCompare);

    return {
      branches: monthBranches.slice(0, 10),
      staff: monthStaff.slice(0, 10),
    };
  }, [selectedTopMonth, data, allTimeKpi, branchRows, enrichedStaff, ruleMap, regionalRuleMap, rmFor, branchNameMap, ppDirectoryScope, isTaskMode]);

  // ── Monthly KPI Matrix (12 calendar months Jan–Dec for the selected year, defaulting to current year) ──
  const availableMatrixYears = useMemo(() => {
    const curYear = todayPP().slice(0, 4);
    const yrs = new Set<string>([curYear]);
    (data?.monthlyStaff || []).forEach((m) => {
      if (m.month && /^\d{4}-\d{2}$/.test(m.month) && m.month.slice(0, 4) <= curYear) yrs.add(m.month.slice(0, 4));
    });
    availableMonths.forEach((m) => {
      if (m && /^\d{4}-\d{2}$/.test(m) && m.slice(0, 4) <= curYear) yrs.add(m.slice(0, 4));
    });
    return Array.from(yrs).sort((a, b) => a.localeCompare(b));
  }, [data?.monthlyStaff, availableMonths]);

  const stepMatrixYear = useCallback(
    (dir: -1 | 1) => {
      const idx = availableMatrixYears.indexOf(monthlyMatrixYear);
      const nextIdx = idx + dir;
      if (nextIdx >= 0 && nextIdx < availableMatrixYears.length) {
        startMatrixTransition(() => setMonthlyMatrixYear(availableMatrixYears[nextIdx]));
      }
    },
    [availableMatrixYears, monthlyMatrixYear]
  );

  const monthlyMatrixMonths = useMemo(() => {
    const curYear = todayPP().slice(0, 4);
    const yr = /^\d{4}$/.test(monthlyMatrixYear) ? monthlyMatrixYear : curYear;
    return Array.from({ length: 12 }, (_, idx) => `${yr}-${String(idx + 1).padStart(2, '0')}`);
  }, [monthlyMatrixYear]);

  const monthlyMatrixMeta = useMemo(() => {
    const curYm = todayPP().slice(0, 7);
    const yrPrefix = `${monthlyMatrixMonths[0]?.slice(0, 4) || curYm.slice(0, 4)}-`;
    const staffDailyTarget = data?.targets?.staffDailyTarget ?? 5;
    const configuredMonthlyPts = data?.targets?.staffMonthlyTarget || Math.round(staffDailyTarget * (data?.targets?.workDaysInMonth || 22));

    let firstDataYm = '';
    (data?.monthlyStaff || []).forEach((m) => {
      if (m.month && m.month.startsWith(yrPrefix) && m.month <= curYm) {
        if (!firstDataYm || m.month < firstDataYm) firstDataYm = m.month;
      }
    });

    return monthlyMatrixMonths.map((ym) => {
      const [yStr, mStr] = ym.split('-');
      const yr = parseInt(yStr, 10) || new Date().getFullYear();
      const mo = parseInt(mStr, 10) || (new Date().getMonth() + 1);
      const wd = getMonthWorkDaysSummary(yr, mo);
      const workDays = wd.workDays > 0 ? wd.workDays : (data?.targets?.workDaysInMonth ?? 21);
      const isCurrent = ym === curYm;
      const isFuture = ym > curYm;
      const isBeforeData = Boolean(firstDataYm && ym < firstDataYm);
      const isTrackedElapsed = !isFuture && !isBeforeData;
      const elapsedRatio = isFuture ? 0 : ym < curYm ? 1 : isCurrent ? pacingInfo.pacingRatio : 1;
      const staffTarget = isTaskMode ? Math.round(staffDailyTarget * workDays) : configuredMonthlyPts;
      const staffPacingTarget = Math.max(1, Math.round(staffTarget * (isFuture ? 1 : elapsedRatio)));
      const { shortMonth, year } = monthShortParts(ym);
      return {
        ym,
        shortMonth,
        year,
        fullLabel: fmtMonth(ym),
        workDays,
        isCurrent,
        isFuture,
        isBeforeData,
        isTrackedElapsed,
        elapsedRatio,
        staffTarget,
        staffPacingTarget,
      };
    });
  }, [monthlyMatrixMonths, data?.monthlyStaff, data?.targets, isTaskMode, pacingInfo.pacingRatio]);

  const trackedMatrixMonthCount = useMemo(() => {
    const n = monthlyMatrixMeta.filter((m) => m.isTrackedElapsed).length;
    return n > 0 ? n : Math.max(1, monthlyMatrixMeta.filter((m) => !m.isFuture).length || 1);
  }, [monthlyMatrixMeta]);

  interface MonthlyCellData {
    ym: string;
    val: number;
    selPoints: number;
    selTasks: number;
    points: number;
    tasks: number;
    pts: ReturnType<typeof computeKpiPoints>;
    pct: number;
    pacingPct: number;
    target: number;
  }
  interface MonthlyMatrixRow {
    id: string;
    name: string;
    subLabel: string;
    branchId: string;
    branchName: string;
    isManagement: boolean;
    isHoSupport?: boolean;
    isRegSupport?: boolean;
    isTeamLead?: boolean;
    staffCount: number;
    kpiStaffCount: number;
    cells: MonthlyCellData[];
    cellByMonth: Record<string, MonthlyCellData>;
    total: number;
    totalPoints: number;
    totalTasks: number;
    avgPerMonth: number;
    targetPerMonth: number;
    targetPct: number;
    pacingPct: number;
    cumulativeTarget: number;
    cumulativePacingTarget: number;
    rating: KpiRating;
    rawTotal: KpiRawCounts;
  }

  const isMonthlySubView =
    (tableMode === 'branch' && branchSubView === 'monthly') ||
    (tableMode === 'staff' && staffSubView === 'monthly');
  const monthlyReady = visitedMonthly || isMonthlySubView;

  const monthlyMatrixData = useMemo(() => {
    const emptyRes = {
      allStaffRows: [] as MonthlyMatrixRow[],
      staffRows: [] as MonthlyMatrixRow[],
      branchRows: [] as MonthlyMatrixRow[],
      levelCounts: { all: 0, field: 0, hoSupport: 0, regSupport: 0, teamLead: 0, management: 0 },
    };
    if (!data || !monthlyReady) return emptyRes;

    const monthSet = new Set(monthlyMatrixMeta.map((m) => m.ym));
    const latestMeta = monthlyMatrixMeta[monthlyMatrixMeta.length - 1];
    const staffBuckets = new Map<string, {
      staffId: string;
      staffName: string;
      branchId: string;
      branchName: string;
      position: string;
      isManagement: boolean;
      isHoSupport: boolean;
      isRegSupport: boolean;
      isTeamLead: boolean;
      isRegional: boolean;
      byMonth: Map<string, KpiRawCounts>;
    }>();

    const ensureStaffEntry = (
      empIdRaw: string,
      nameRaw: string,
      branchIdRaw: string,
      branchNameRaw: string,
      positionRaw?: string,
      isMgtOverride?: boolean,
      isRegional = false
    ) => {
      const key = empIdRaw || nameRaw.toLowerCase();
      if (!key) return null;
      let entry = staffBuckets.get(key);
      if (!entry) {
        const meta = staffMetaMap.get(empIdRaw) || staffMetaMap.get(nameRaw.toLowerCase());
        const isManagement = isMgtOverride ?? meta?.isManagement ?? isStaffManagementExempt(empIdRaw, nameRaw, exemptSet);
        const isHoSupport = !isManagement && isStaffManagementExempt(empIdRaw, nameRaw, hoSet);
        const isRegSupport = !isManagement && !isHoSupport && isStaffManagementExempt(empIdRaw, nameRaw, regSupSet);
        const isTeamLead = isStaffManagementExempt(empIdRaw, nameRaw, teamLeadSet);
        const isSpecialShift = !isManagement && !isHoSupport && !isRegSupport && isStaffManagementExempt(empIdRaw, nameRaw, specialShiftSet);
        const position = isSpecialShift ? 'Special Shift' : positionRaw || meta?.position || (isManagement ? 'Management' : isHoSupport ? 'HO Support' : isRegSupport ? 'Regional Support' : 'MS Officer');
        const branchId = isSpecialShift ? '100' : branchIdRaw || 'UNASSIGNED';
        entry = {
          staffId: empIdRaw,
          staffName: nameRaw || empIdRaw,
          branchId,
          branchName: isSpecialShift ? 'Special Shift' : branchNameMap.get(branchId) || branchNameRaw || branchId,
          position,
          isManagement,
          isHoSupport,
          isRegSupport,
          isTeamLead,
          isRegional,
          byMonth: new Map(),
        };
        staffBuckets.set(key, entry);
      }
      return entry;
    };

    ppDirectoryScope.viewMembers.forEach((m) => {
      ensureStaffEntry(m.empId, m.name, m.branchId, branchNameMap.get(m.branchId) || m.branchId, m.position, m.isManagement, m.isRegional);
    });

    (data.monthlyStaff || []).forEach((ms) => {
      if (!ms.month || !monthSet.has(ms.month)) return;
      const dir = ppDirectoryScope.matchViewStaff(ms.staffId, ms.staffName, ms.branchId, ms.branchName);
      if (!dir) return;
      const canonId = dir.empId || ms.staffId;
      const canonName = dir.name || ms.staffName;
      const canonBranch = dir.branchId || ms.branchId;
      const entry = ensureStaffEntry(canonId, canonName, canonBranch, branchNameMap.get(canonBranch) || ms.branchName || canonBranch, dir.position, dir.isManagement, dir.isRegional);
      if (!entry) return;
      let mRaw = entry.byMonth.get(ms.month);
      if (!mRaw) {
        mRaw = emptyRawCounts();
        entry.byMonth.set(ms.month, mRaw);
      }
      accumulateRawCounts(mRaw, ms);
    });

    // Also build full scoped staff rows (for branch rollup and Level pill counts)
    const builtStaffAll: MonthlyMatrixRow[] = [];
    const branchAccum = new Map<string, {
      branchId: string;
      branchName: string;
      staffCount: number;
      kpiStaffCount: number;
      kpiStaffCountReg: number;
      /** (3 Dec 2026) the sum of the Regional KPI staff's grade ratios */
      regMulSum: number;
      byMonth: Map<string, KpiRawCounts>;
      byMonthReg: Map<string, KpiRawCounts>;
    }>();

    branches.filter((b) => inRegionView(b)).forEach((b) => {
      if (!isAdmin && userBranchId && b.id !== userBranchId) return;
      if (branchFilter && b.id !== branchFilter) return;
      branchAccum.set(b.id, {
        branchId: b.id,
        branchName: branchNameMap.get(b.id) || b.name,
        staffCount: 0,
        kpiStaffCount: 0,
        kpiStaffCountReg: 0,
        regMulSum: 0,
        byMonth: new Map(),
        byMonthReg: new Map(),
      });
    });

    const q = deferredQuery.trim().toLowerCase();

    staffBuckets.forEach((s) => {
      if (!isAdmin && userBranchId && s.branchId !== userBranchId) return;
      if (branchFilter && s.branchId !== branchFilter) return;

      // Roll into branch metrics prior to staff-level/search filtering (unless branch itself was filtered)
      let br = branchAccum.get(s.branchId);
      if (!br && s.branchId) {
        br = {
          branchId: s.branchId,
          branchName: s.branchName,
          staffCount: 0,
          kpiStaffCount: 0,
          kpiStaffCountReg: 0,
          regMulSum: 0,
          byMonth: new Map(),
          byMonthReg: new Map(),
        };
        branchAccum.set(s.branchId, br);
      }
      if (br) {
        br.staffCount += 1;
        if (!s.isManagement) br.kpiStaffCount += 1;
      }
      const sRm = rmFor(s.isRegional);                                  // (2 Dec 2026) Regional points / targets
      const sTargetMul = s.isRegional ? regRatioForStaff(s.staffId, isTaskMode ? 'daily' : 'monthly') : 1;   // (3 Dec 2026) the staff's grade
      if (br && !s.isManagement && s.isRegional) { br.kpiStaffCountReg += 1; br.regMulSum += sTargetMul; }

      const rawTotal = emptyRawCounts();
      const cellByMonth: Record<string, MonthlyCellData> = {};
      let total = 0;
      let totalSelCount = 0;
      let totalPoints = 0;
      let totalTasks = 0;
      let cumulativeTarget = 0;
      let cumulativePacingTarget = 0;

      const cells = monthlyMatrixMeta.map((m) => {
        const mRaw = s.byMonth.get(m.ym);
        if (mRaw) {
          accumulateRawCounts(rawTotal, mRaw);
          if (br) {
            let bMonthRaw = br.byMonth.get(m.ym);
            if (!bMonthRaw) {
              bMonthRaw = emptyRawCounts();
              br.byMonth.set(m.ym, bMonthRaw);
            }
            accumulateRawCounts(bMonthRaw, mRaw);
            if (s.isRegional) {
              let bMonthReg = br.byMonthReg.get(m.ym);
              if (!bMonthReg) {
                bMonthReg = emptyRawCounts();
                br.byMonthReg.set(m.ym, bMonthReg);
              }
              accumulateRawCounts(bMonthReg, mRaw);
            }
          }
        }
        const safeRaw = mRaw || emptyRawCounts();
        const pts = computeKpiPoints(safeRaw, sRm, SPLIT_BOOTH);
        const tm = taskFilter !== 'ALL' ? getTaskMetric(safeRaw, taskFilter, sRm) : null;
        const selPoints = tm ? tm.points : pickCategoryKpiVal(pts, categoryFilter, false);
        const selTasks = tm ? tm.count : pickCategoryKpiVal(pts, categoryFilter, true);
        const val = isTaskMode ? selTasks : selPoints;
        const target = s.isManagement ? 0 : m.staffTarget * sTargetMul;
        const mPacingTarget = s.isManagement ? 0 : m.staffPacingTarget * sTargetMul;
        const pct = target > 0 ? Math.min(999, Math.round((val / target) * 1000) / 10) : 0;
        const pacingPct = mPacingTarget > 0 ? Math.min(999, Math.round((val / mPacingTarget) * 1000) / 10) : 0;

        total += val;
        totalSelCount += selTasks;
        totalPoints += pts.totalPoints;
        totalTasks += pts.totalTasks;
        if (m.isTrackedElapsed) {
          cumulativeTarget += target;
          cumulativePacingTarget += mPacingTarget;
        }

        const cell: MonthlyCellData = {
          ym: m.ym,
          val: Math.round(val * 100) / 100,
          selPoints: round2(selPoints),
          selTasks,
          points: pts.totalPoints,
          tasks: pts.totalTasks,
          pts,
          pct,
          pacingPct,
          target,
        };
        cellByMonth[m.ym] = cell;
        return cell;
      });

      if (!matchStaffQuery(q, s)) {
        return;
      }
      if ((categoryFilter !== 'ALL' || taskFilter !== 'ALL') && totalSelCount === 0 && total === 0) {
        return;
      }

      const activeMeta = monthlyMatrixMeta.filter((m) => m.isTrackedElapsed);
      const refMeta = activeMeta[activeMeta.length - 1] || latestMeta;
      const targetPerMonth = s.isManagement ? 0 : (refMeta?.staffTarget ?? 0) * sTargetMul;
      const targetPct = s.isManagement
        ? (total > 0 && (refMeta?.staffTarget || 0) > 0 && trackedMatrixMonthCount > 0
            ? Math.min(999, Math.round((total / ((refMeta?.staffTarget || 1) * trackedMatrixMonthCount)) * 1000) / 10)
            : 0)
        : (cumulativeTarget > 0 ? Math.min(999, Math.round((total / cumulativeTarget) * 1000) / 10) : 100);
      const pacingPct = s.isManagement
        ? 0
        : (cumulativePacingTarget > 0 ? Math.min(999, Math.round((total / cumulativePacingTarget) * 1000) / 10) : 100);
      const rating = getKpiRating(pacingPct, s.isManagement);

      builtStaffAll.push({
        id: s.staffId || s.staffName,
        name: s.staffName,
        subLabel: s.position,
        branchId: s.branchId,
        branchName: s.branchName,
        isManagement: s.isManagement,
        isHoSupport: s.isHoSupport,
        isRegSupport: s.isRegSupport,
        isTeamLead: s.isTeamLead,
        staffCount: 1,
        kpiStaffCount: s.isManagement ? 0 : 1,
        cells,
        cellByMonth,
        total: Math.round(total * 100) / 100,
        totalPoints: Math.round(totalPoints * 100) / 100,
        totalTasks,
        avgPerMonth: Math.round((total / trackedMatrixMonthCount) * 10) / 10,
        targetPerMonth,
        targetPct,
        pacingPct,
        cumulativeTarget,
        cumulativePacingTarget,
        rating,
        rawTotal,
      });
    });

    const levelCounts = {
      all: builtStaffAll.length,
      field: builtStaffAll.filter((s) => !s.isManagement && !s.isHoSupport && !s.isRegSupport).length,
      hoSupport: builtStaffAll.filter((s) => s.isHoSupport).length,
      regSupport: builtStaffAll.filter((s) => s.isRegSupport).length,
      teamLead: builtStaffAll.filter((s) => s.isTeamLead).length,
      management: builtStaffAll.filter((s) => s.isManagement).length,
    };

    const staffRows = builtStaffAll.filter((s) => {
      if (staffLevelFilter === 'field' && (s.isManagement || s.isHoSupport || s.isRegSupport)) return false;
      if (staffLevelFilter === 'ho_support' && !s.isHoSupport) return false;
      if (staffLevelFilter === 'reg_support' && !s.isRegSupport) return false;
      if (staffLevelFilter === 'team_lead' && !s.isTeamLead) return false;
      if (staffLevelFilter === 'management' && !s.isManagement) return false;
      return true;
    });

    const builtBranches: MonthlyMatrixRow[] = [];
    branchAccum.forEach((b) => {
      if (!matchBranchQuery(q, b.branchId, b.branchName)) return;
      const targetStaffMult = Math.max(1, b.kpiStaffCount > 0 ? b.kpiStaffCount : b.staffCount);
      // (2 Dec 2026) Regional officers count with the Regional target; the branch's region = most of its officers
      const regOfficers = Math.min(targetStaffMult, b.kpiStaffCountReg);
      // (3 Dec 2026) each Regional officer with their own grade
      const targetMul = targetStaffMult - regOfficers + (b.kpiStaffCountReg > 0 ? b.regMulSum * (regOfficers / b.kpiStaffCountReg) : 0);
      const bRm = rmFor(regOfficers * 2 > targetStaffMult);
      const rawTotal = emptyRawCounts();
      const cellByMonth: Record<string, MonthlyCellData> = {};
      let total = 0;
      let totalSelCount = 0;
      let totalPoints = 0;
      let totalTasks = 0;
      let cumulativeTarget = 0;
      let cumulativePacingTarget = 0;

      const cells = monthlyMatrixMeta.map((m) => {
        const mRaw = b.byMonth.get(m.ym);
        if (mRaw) accumulateRawCounts(rawTotal, mRaw);
        const safeRaw = mRaw || emptyRawCounts();
        const pts = computeKpiPointsByRegion(safeRaw, b.byMonthReg.get(m.ym) || null, ruleMap, regionalRuleMap, SPLIT_BOOTH);
        const tm = taskFilter !== 'ALL' ? getTaskMetric(safeRaw, taskFilter, bRm) : null;
        const selPoints = tm ? tm.points : pickCategoryKpiVal(pts, categoryFilter, false);
        const selTasks = tm ? tm.count : pickCategoryKpiVal(pts, categoryFilter, true);
        const val = isTaskMode ? selTasks : selPoints;
        const target = m.staffTarget * targetMul;
        const mPacingTarget = m.staffPacingTarget * targetMul;
        const pct = target > 0 ? Math.min(999, Math.round((val / target) * 1000) / 10) : 0;
        const pacingPct = mPacingTarget > 0 ? Math.min(999, Math.round((val / mPacingTarget) * 1000) / 10) : 0;

        total += val;
        totalSelCount += selTasks;
        totalPoints += pts.totalPoints;
        totalTasks += pts.totalTasks;
        if (m.isTrackedElapsed) {
          cumulativeTarget += target;
          cumulativePacingTarget += mPacingTarget;
        }

        const cell: MonthlyCellData = {
          ym: m.ym,
          val: Math.round(val * 100) / 100,
          selPoints: round2(selPoints),
          selTasks,
          points: pts.totalPoints,
          tasks: pts.totalTasks,
          pts,
          pct,
          pacingPct,
          target,
        };
        cellByMonth[m.ym] = cell;
        return cell;
      });

      if ((categoryFilter !== 'ALL' || taskFilter !== 'ALL') && totalSelCount === 0 && total === 0) return;

      const activeMeta = monthlyMatrixMeta.filter((m) => m.isTrackedElapsed);
      const refMeta = activeMeta[activeMeta.length - 1] || latestMeta;
      const targetPerMonth = (refMeta?.staffTarget ?? 0) * targetMul;
      const targetPct = cumulativeTarget > 0 ? Math.min(999, Math.round((total / cumulativeTarget) * 1000) / 10) : 100;
      const pacingPct = cumulativePacingTarget > 0 ? Math.min(999, Math.round((total / cumulativePacingTarget) * 1000) / 10) : 100;
      const rating = getKpiRating(pacingPct, false);

      builtBranches.push({
        id: b.branchId,
        name: b.branchName,
        subLabel: `${b.staffCount} staff`,
        branchId: b.branchId,
        branchName: b.branchName,
        isManagement: false,
        staffCount: b.staffCount,
        kpiStaffCount: targetStaffMult,
        cells,
        cellByMonth,
        total: Math.round(total * 100) / 100,
        totalPoints: Math.round(totalPoints * 100) / 100,
        totalTasks,
        avgPerMonth: Math.round((total / trackedMatrixMonthCount) * 10) / 10,
        targetPerMonth,
        targetPct,
        pacingPct,
        cumulativeTarget,
        cumulativePacingTarget,
        rating,
        rawTotal,
      });
    });

    return {
      allStaffRows: builtStaffAll,
      staffRows,
      branchRows: builtBranches,
      levelCounts,
    };
  }, [
    data,
    monthlyReady,
    monthlyMatrixMeta,
    trackedMatrixMonthCount,
    ppDirectoryScope,
    staffMetaMap,
    exemptSet,
    hoSet,
    regSupSet,
    specialShiftSet,
    teamLeadSet,
    branchNameMap,
    branches,
    isAdmin,
    userBranchId,
    branchFilter,
    deferredQuery,
    ruleMap,
    regionalRuleMap,
    rmFor,
    regRatioForStaff,
    inRegionView,
    categoryFilter,
    taskFilter,
    isTaskMode,
    staffLevelFilter,
  ]);

  const activeMonthlyBaseRows = tableMode === 'branch' ? monthlyMatrixData.branchRows : monthlyMatrixData.staffRows;

  const matrixStatusCounts = useMemo(() => {
    const isMonthlyView =
      (tableMode === 'branch' && branchSubView === 'monthly') ||
      (tableMode === 'staff' && staffSubView === 'monthly');
    const base = isMonthlyView
      ? activeMonthlyBaseRows
      : tableMode === 'branch'
      ? matrixTaskBranches
      : matrixTaskStaff;
    const counts: Record<'ALL' | KpiRating, number> = {
      ALL: base.length,
      Outstanding: 0,
      'Meet Target': 0,
      'Near/Below Target': 0,
      'Needs Improvement': 0,
      'Management (Exempt)': 0,
    };
    for (const row of base) {
      counts[row.rating] = (counts[row.rating] || 0) + 1;
    }
    return counts;
  }, [tableMode, branchSubView, staffSubView, activeMonthlyBaseRows, matrixTaskBranches, matrixTaskStaff]);

  const statusFilteredMonthlyRows = useMemo(
    () => (statusFilter === 'ALL' ? activeMonthlyBaseRows : activeMonthlyBaseRows.filter((r) => r.rating === statusFilter)),
    [activeMonthlyBaseRows, statusFilter]
  );

  const sortedMonthlyRows = useMemo(() => {
    return [...statusFilteredMonthlyRows].sort((a, b) => {
      if (monthlySortKey.startsWith('m_')) {
        const ym = monthlySortKey.slice(2);
        const av = a.cellByMonth[ym]?.val ?? 0;
        const bv = b.cellByMonth[ym]?.val ?? 0;
        const cmp = av - bv;
        return monthlySortDir === 'asc' ? cmp : -cmp;
      }
      if (monthlySortKey === 'name') {
        const cmp = (tableMode === 'branch' ? cleanBranchName(a.name) : a.name).localeCompare(
          tableMode === 'branch' ? cleanBranchName(b.name) : b.name
        );
        return monthlySortDir === 'asc' ? cmp : -cmp;
      }
      if (monthlySortKey === 'staffId') {
        const cmp = a.id.localeCompare(b.id, 'en', { numeric: true });
        return monthlySortDir === 'asc' ? cmp : -cmp;
      }
      if (monthlySortKey === 'branchId') {
        const cmp = a.branchId.localeCompare(b.branchId, 'en', { numeric: true });
        return monthlySortDir === 'asc' ? cmp : -cmp;
      }
      if (monthlySortKey === 'avg') {
        const cmp = a.avgPerMonth - b.avgPerMonth;
        return monthlySortDir === 'asc' ? cmp : -cmp;
      }
      if (monthlySortKey === 'oppositeTotal') {
        const getOpp = (r: typeof a) =>
          (categoryFilter === 'ALL' && taskFilter === 'ALL')
            ? (isTaskMode ? r.totalPoints : r.totalTasks)
            : r.cells.reduce((acc, c) => acc + (isTaskMode ? c.selPoints : c.selTasks), 0);
        const cmp = getOpp(a) - getOpp(b);
        return monthlySortDir === 'asc' ? cmp : -cmp;
      }
      if (monthlySortKey === 'targetPct') {
        const cmp = a.targetPct - b.targetPct;
        return monthlySortDir === 'asc' ? cmp : -cmp;
      }
      const cmp = a.total - b.total || a.totalTasks - b.totalTasks;
      return monthlySortDir === 'asc' ? cmp : -cmp;
    });
  }, [statusFilteredMonthlyRows, monthlySortKey, monthlySortDir, tableMode, isTaskMode, categoryFilter, taskFilter]);

  const monthlyTotals = useMemo(() => {
    const byMonth: Record<string, number> = {};
    const byMonthPoints: Record<string, number> = {};
    const byMonthTasks: Record<string, number> = {};
    monthlyMatrixMeta.forEach((m) => {
      byMonth[m.ym] = 0;
      byMonthPoints[m.ym] = 0;
      byMonthTasks[m.ym] = 0;
    });
    let grandTotal = 0;
    let grandPoints = 0;
    let grandTasks = 0;
    let totalTargetPerMonth = 0;
    let totalCumulativeTarget = 0;
    let totalCumulativePacingTarget = 0;
    sortedMonthlyRows.forEach((r) => {
      grandTotal += r.total;
      if (!r.isManagement) {
        totalTargetPerMonth += r.targetPerMonth;
        totalCumulativeTarget += r.cumulativeTarget;
        totalCumulativePacingTarget += r.cumulativePacingTarget;
      }
      r.cells.forEach((c) => {
        const cPts = (categoryFilter === 'ALL' && taskFilter === 'ALL') ? c.points : c.selPoints;
        const cTasks = (categoryFilter === 'ALL' && taskFilter === 'ALL') ? c.tasks : c.selTasks;
        byMonth[c.ym] = (byMonth[c.ym] || 0) + c.val;
        byMonthPoints[c.ym] = (byMonthPoints[c.ym] || 0) + cPts;
        byMonthTasks[c.ym] = (byMonthTasks[c.ym] || 0) + cTasks;
        grandPoints += cPts;
        grandTasks += cTasks;
      });
    });
    const avgPerMonth = Math.round((grandTotal / trackedMatrixMonthCount) * 10) / 10;
    const avgPtsPerMonth = Math.round((grandPoints / trackedMatrixMonthCount) * 10) / 10;
    const avgTasksPerMonth = Math.round((grandTasks / trackedMatrixMonthCount) * 10) / 10;
    const pct = totalCumulativeTarget > 0 ? Math.round((grandTotal / totalCumulativeTarget) * 1000) / 10 : 0;
    return {
      byMonth,
      byMonthPoints,
      byMonthTasks,
      grandTotal: Math.round(grandTotal * 100) / 100,
      grandPoints: Math.round(grandPoints * 100) / 100,
      grandTasks,
      avgPerMonth,
      avgPtsPerMonth,
      avgTasksPerMonth,
      totalTargetPerMonth,
      totalCumulativeTarget,
      totalCumulativePacingTarget,
      pct,
    };
  }, [sortedMonthlyRows, monthlyMatrixMeta, trackedMatrixMonthCount, categoryFilter, taskFilter]);

  const monthlyPg = usePager(sortedMonthlyRows.length, [
    tableMode, branchSubView, staffSubView, branchFilter, categoryFilter, taskFilter, deferredQuery,
    staffLevelFilter, statusFilter, metricMode, monthlyMatrixYear,
  ], `${tableMode}:${branchSubView}:${staffSubView}`);

  const exportMonthlyCsv = useLatestFn(async () => {
    if (!sortedMonthlyRows.length) return 0;
    const isBr = tableMode === 'branch';
    const unitTag = isTaskMode ? 'Tasks' : 'Points';
    const spanTag = monthlyMatrixYear || todayPP().slice(0, 4);
    const header = isBr
      ? [
          'No.', 'Branch Name', 'Branch Code', 'Active Staff',
          ...monthlyMatrixMeta.map((m) => `${m.fullLabel} (${unitTag})`),
          `Total ${unitTag}`, `Monthly Avg (${unitTag})`, `Target / Month (${unitTag})`, 'Achievement %', 'Performance',
        ]
      : [
          'No.', 'Staff Name', 'Staff ID', 'Position', 'Role / Level', 'Branch Name', 'Branch Code',
          ...monthlyMatrixMeta.map((m) => `${m.fullLabel} (${unitTag})`),
          `Total ${unitTag}`, `Monthly Avg (${unitTag})`, `Target / Month (${unitTag})`, 'Achievement %', 'Performance',
        ];

    const rows = sortedMonthlyRows.map((r, i) =>
      isBr
        ? [
            i + 1, cleanBranchName(r.name), r.branchId, r.staffCount,
            ...r.cells.map((c) => c.val),
            r.total, r.avgPerMonth, r.targetPerMonth, `${r.targetPct}%`, r.rating,
          ]
        : [
            i + 1, r.name, r.id, r.subLabel || 'MS Officer',
            r.isManagement ? 'Management' : 'Field Officer',
            cleanBranchName(r.branchName), r.branchId,
            ...r.cells.map((c) => c.val),
            r.total, r.avgPerMonth,
            r.isManagement ? '—' : r.targetPerMonth,
            r.isManagement ? '—' : `${r.targetPct}%`,
            r.rating,
          ]
    );

    rows.push(
      isBr
        ? [
            'Total', `All Branches (${sortedMonthlyRows.length})`, 'ALL', '',
            ...monthlyMatrixMeta.map((m) => Math.round((monthlyTotals.byMonth[m.ym] || 0) * 100) / 100),
            monthlyTotals.grandTotal, monthlyTotals.avgPerMonth, monthlyTotals.totalTargetPerMonth, `${monthlyTotals.pct}%`, '',
          ]
        : [
            'Total', `All Staff (${sortedMonthlyRows.length})`, '', '', '', '', '',
            ...monthlyMatrixMeta.map((m) => Math.round((monthlyTotals.byMonth[m.ym] || 0) * 100) / 100),
            monthlyTotals.grandTotal, monthlyTotals.avgPerMonth, monthlyTotals.totalTargetPerMonth, `${monthlyTotals.pct}%`, '',
          ]
    );

    downloadCsv(`KPI_Monthly_${isBr ? 'Branch' : 'Staff'}_${unitTag}_${spanTag}`, header, rows);
    return sortedMonthlyRows.length;
  });

  const branchPg = usePager(statusFilteredBranches.length, [period, customFrom, customTo, branchFilter, categoryFilter, taskFilter, deferredQuery, statusFilter], `${tableMode}:${branchSubView}`);
  const staffPg = usePager(statusFilteredStaff.length, [period, customFrom, customTo, branchFilter, categoryFilter, taskFilter, deferredQuery, staffLevelFilter, statusFilter], `${tableMode}:${staffSubView}`);

  const effCustomLo = customFrom <= customTo ? customFrom : customTo;
  const effCustomHi = customFrom <= customTo ? customTo : customFrom;
  const isSingleCustomDate = period === 'CUSTOM' && effCustomLo === effCustomHi;
  const customStepDays = isSingleCustomDate ? 1 : Math.max(1, diffDaysYmd(effCustomLo, effCustomHi) + 1);
  const canStepCustomForward = isSingleCustomDate
    ? effCustomHi < today
    : addDaysYmd(effCustomLo, customStepDays) <= today;

  const applyCustomDates = useLatestFn((nextFrom: string, nextTo?: string) => {
    const rawFrom = (nextFrom || today).slice(0, 10);
    const rawTo = (nextTo ?? rawFrom).slice(0, 10);
    const lo = rawFrom <= rawTo ? rawFrom : rawTo;
    const hi = rawFrom <= rawTo ? rawTo : rawFrom;
    const clampedLo = lo > today ? today : lo;
    const clampedHi = hi > today ? today : hi;
    startMatrixTransition(() => {
      setCustomFrom(clampedLo);
      setCustomTo(clampedHi);
      setPeriod('CUSTOM');
      setSelectedTopMonth('ALL');
      if (clampedLo.slice(0, 7) === clampedHi.slice(0, 7)) {
        setDailyMatrixMonth(clampedLo.slice(0, 7));
        setDonutMonth(clampedLo.slice(0, 7));
      }
    });
  });

  const selectPresetPeriod = (p: Exclude<KpiPeriod, 'CUSTOM'>) => {
    startMatrixTransition(() => {
      setPeriod(p);
      setSelectedTopMonth('ALL');
      if (p === 'MONTH') {
        setDonutMonth(todayPP().slice(0, 7));
      } else if (p === 'LAST') {
        const [yy, mm] = todayPP().split('-').map(Number);
        const prev = new Date(yy, mm - 2, 1);
        setDonutMonth(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`);
      }
    });
    setPeriodMenuOpen(false);
  };

  const stepCustomPeriod = useLatestFn((dir: -1 | 1) => {
    const delta = dir * customStepDays;
    const nextFrom = addDaysYmd(effCustomLo, delta);
    const nextTo = addDaysYmd(effCustomHi, delta);
    if (dir > 0 && nextFrom > today) return;
    applyCustomDates(nextFrom, nextTo > today ? today : nextTo);
  });

  const filtersActive = period !== 'MONTH' || !!branchFilter || categoryFilter !== 'ALL' || !!query || statusFilter !== 'ALL';
  const clearAll = useLatestFn(() => {
    setPeriod('MONTH');
    setDonutMonth(todayPP().slice(0, 7));
    setCustomFrom(today);
    setCustomTo(today);
    setPeriodMenuOpen(false);
    setBranchFilter('');
    setCategoryFilter('ALL');
    setTaskFilter('ALL');
    setStatusFilter('ALL');
    setQuery('');
  });

  // (29 Nov 2026) matrix tabs / Level tabs / By Points-Task Count: the tapped tab lights up at once (InstantPillTabs)
  type MatrixTabKey = 'branch' | 'staff' | 'branch_monthly' | 'staff_monthly' | 'branch_daily' | 'staff_daily';
  const matrixTabValue: MatrixTabKey = tableMode === 'staff'
    ? (staffSubView === 'summary' ? 'staff' : staffSubView === 'monthly' ? 'staff_monthly' : 'staff_daily')
    : (branchSubView === 'summary' ? 'branch' : branchSubView === 'monthly' ? 'branch_monthly' : 'branch_daily');
  const staffTabCount = statusFilteredStaff.length;
  const branchTabCount = statusFilteredBranches.length;
  const matrixDayCount = matrixDays.length;
  const matrixTabItems = useMemo<InstantTabItem<MatrixTabKey>[]>(() => {
    const tab = (id: MatrixTabKey, Icon: typeof Users, onCls: string, label: string, badge: React.ReactNode): InstantTabItem<MatrixTabKey> => ({
      id,
      render: (active) => (
        <>
          <Icon className={`w-3.5 h-3.5 relative z-10 transition-colors ${onCls}`} aria-hidden />
          <span className="relative z-10">{label}</span>
          <span className={`relative z-10 text-[10px] px-1.5 py-0.2 rounded-full font-figure tabular-nums transition-colors ${active ? CAPSULE_COUNT_ACTIVE_CLS : CAPSULE_COUNT_INACTIVE_CLS}`}>
            {badge}
          </span>
        </>
      ),
    });
    return [
      tab('staff', Users, 'text-sky-600', 'KPI by Staff', staffTabCount),
      tab('branch', Building2, 'text-emerald-600', 'KPI by Branch', branchTabCount),
      tab('staff_monthly', Users, 'text-teal-600', 'Staff Monthly KPI', monthlyMatrixYear),
      tab('branch_monthly', Building2, 'text-cyan-600', 'Branch Monthly KPI', monthlyMatrixYear),
      tab('staff_daily', Calendar, 'text-amber-500', isTaskMode ? 'Staff Daily Tasks' : 'Staff Daily Points', `1–${matrixDayCount}d`),
      tab('branch_daily', Calendar, 'text-indigo-600', isTaskMode ? 'Branch Daily Tasks' : 'Branch Daily Points', `1–${matrixDayCount}d`),
    ];
  }, [staffTabCount, branchTabCount, monthlyMatrixYear, matrixDayCount, isTaskMode]);
  // (2 Dec 2026) All / Phnom Penh / Regional
  const regionTabItems = useMemo<InstantTabItem<KpiRegionView>[]>(() => KPI_REGION_TABS.map(({ id, label }) => ({
    id,
    title: id === 'ALL' ? 'Phnom Penh and Regional staff' : id === 'PP' ? 'Phnom Penh staff only' : id === 'SS' ? 'Special Shift staff only (KPI role Special Shift)' : 'Regional staff only (Regional points and targets)',
    render: () => (
      <>
        <MapPin className={`w-3.5 h-3.5 relative z-10 shrink-0 ${id === 'REG' ? 'text-slate-400' : id === 'PP' ? 'text-sky-600' : id === 'SS' ? 'text-[#1d5c55]' : 'text-slate-500'}`} aria-hidden />
        <span className="relative z-10">{label}</span>
      </>
    ),
  })), []);
  const metricModeItems = useMemo<InstantTabItem<KpiMetricMode>[]>(() => ([
    { m: 'points' as const, label: 'By Points', Icon: Award, accent: 'text-amber-500' },
    { m: 'tasks' as const, label: 'Task Count', Icon: CheckSquare, accent: 'text-emerald-600' },
  ]).map(({ m, label, Icon, accent }) => ({
    id: m,
    render: () => (
      <>
        <Icon className={`w-3.5 h-3.5 relative z-10 shrink-0 transition-colors ${accent}`} aria-hidden />
        <span className="relative z-10">{label}</span>
      </>
    ),
  })), []);
  const handleStaffLevelChange = useCallback((next: 'all' | 'field' | 'ho_support' | 'reg_support' | 'team_lead' | 'management') => {
    startMatrixTransition(() => setStaffLevelFilter(next));
  }, []);
  const handleStatusFilterChange = useCallback((v: string) => {
    startMatrixTransition(() => setStatusFilter(v as 'ALL' | KpiRating));
  }, []);

  // (3 Dec 2026) the table's "Task" drop-down is now a search by Staff ID or branch code (same search as the top bar).
  // A task picked from the sub-category graph still filters the table; it shows here as a chip that clears it.
  const tableTaskFilterEl = useMemo(() => ((
    <div className="inline-flex items-center gap-1.5">
      <div className="relative w-[200px]" data-kpi-table-search>
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
        <KpiSearchInput value={query} onCommit={setQuery} label="Search by Staff ID or branch code" placeholder="Staff ID or branch code…" />
      </div>
      {taskFilter !== 'ALL' && (
        <button
          type="button"
          onClick={() => handleSelectTaskFilter('ALL', false)}
          title="Clear task filter"
          aria-label="Clear task filter"
          className="inline-flex items-center gap-1 text-xs rounded-xl border px-2 py-1 border-[#c3e0da] bg-[#eaf4f2] text-[#1d5c55] font-semibold cursor-pointer max-w-[220px]"
        >
          <span className="truncate">{taskCatalog.byCode.get(taskFilter)?.label || ruleMap.get(taskFilter)?.subCategory || taskFilter}</span>
          <X className="w-3.5 h-3.5 shrink-0" aria-hidden />
        </button>
      )}
    </div>
  )), [handleSelectTaskFilter, query, ruleMap, taskCatalog.byCode, taskFilter]);

  const exportBranchCsv = useLatestFn(async () => {
    if (!statusFilteredBranches.length) return 0;
    const pTag = activePeriodLabel.replace(/[^A-Za-z0-9]+/g, '_');
    const tTag = activeTaskMeta ? `_${activeTaskMeta.code}` : '';
    const extraTaskCols = activeTaskMeta ? [`${activeTaskMeta.label} (${activeTaskMeta.unit})`, `${activeTaskMeta.label} (Points)`] : [];
    downloadCsv(
      `KPI_Branch_Performance_${pTag}${tTag}`,
      ['Rank', 'Branch Name', 'Branch Code', 'Region', 'Active Staff', ...extraTaskCols, 'POS Tasks', 'POS Points', 'Sound Box Tasks', 'Sound Box Points',
        'KHQR Tasks', 'QR Materials', 'KHQR Points', 'Credit Card Tasks', 'Credit Card Points', 'Merchant Visit Tasks', 'Merchant Visit Points', 'Booth Event Days', 'Booth Event Points', 'Total Tasks', 'Pts / Staff', 'Total KPI Points', 'Achievement %', 'Performance'],
      statusFilteredBranches.map((b, i) => {
        const tm = activeTaskMeta ? getTaskMetric(b.raw, activeTaskMeta.code, rmFor(b.isRegional)) : null;
        return [
          i + 1, cleanBranchName(b.branchName), b.branchId, b.isRegional ? 'Regional' : 'Phnom Penh', b.staffCount,
          ...(tm ? [tm.count, tm.points] : []),
          b.posTasks, b.posPoints, b.sbTasks, b.sbPoints,
          b.khqrTasks, b.khqrMaterials, b.khqrPoints, b.ccTasks, b.ccPoints, b.mvTasks, b.mvPoints, b.boothTasks, b.boothPoints, b.totalTasks, b.ptsPerStaff, b.totalPoints, `${b.targetPct}%`, b.rating,
        ];
      })
    );
    return statusFilteredBranches.length;
  });

  const exportStaffCsv = useLatestFn(async () => {
    if (!statusFilteredStaff.length) return 0;
    const pTag = activePeriodLabel.replace(/[^A-Za-z0-9]+/g, '_');
    const tTag = activeTaskMeta ? `_${activeTaskMeta.code}` : '';
    const extraTaskCols = activeTaskMeta ? [`${activeTaskMeta.label} (${activeTaskMeta.unit})`, `${activeTaskMeta.label} (Points)`] : [];
    downloadCsv(
      `KPI_Individual_Staff_${pTag}${tTag}`,
      ['Rank', 'Staff Name', 'Staff ID', 'Position', 'Role / Level', 'Branch Name', 'Branch Code', 'Region', 'Regional Grade', ...extraTaskCols, 'POS Install', 'POS Replace', 'POS Battery', 'POS Operational Support', 'POS Points',
        'SB Install', 'SB Replace', 'SB Maintenance', 'SB Operational Support', 'SB Return', 'Sound Box Points', 'KHQR Install', 'KHQR Replace', 'QR Materials', 'KHQR Points',
        'CC Primary', 'CC Supplementary', 'Credit Card Points', 'Merchant Visit Tasks', 'Merchant Visit Points', 'Booth Event Days', 'Booth Event Points', 'Total Tasks', 'Total KPI Points', 'Achievement %', 'Performance'],
      statusFilteredStaff.map((s, i) => {
        const tm = activeTaskMeta ? getTaskMetric(s, activeTaskMeta.code, rmFor(s.isRegional)) : null;
        return [
          i + 1, s.staffName, s.staffId, s.position || (s.isManagement ? 'Management' : 'MS Officer'), s.isManagement ? 'Management' : 'Field Officer', cleanBranchName(s.branchName), s.branchId,
          s.isRegional ? 'Regional' : 'Phnom Penh', s.gradeName || '',
          ...(tm ? [tm.count, tm.points] : []),
          s.posInstall, s.posReplace, s.posBattery, Number(s.extra?.['POS_MAINT']) || Number(s.posMaint) || 0, s.posPoints,
          s.sbInstall, s.sbReplace, Number(s.extra?.['SB_MAINTENANCE']) || 0, s.sbMaint, s.sbReturn, s.sbPoints, s.khqrInstall, s.khqrReplace, s.khqrMaterials, s.khqrPoints,
          s.ccPrimary, s.ccSupp, s.ccPoints, s.mvTasks, s.mvPoints, s.boothTasks, s.boothPoints, s.totalTasks, s.totalPoints, s.isManagement ? '—' : `${s.targetPct}%`, s.rating,
        ];
      })
    );
    return statusFilteredStaff.length;
  });
  

  const sortedBranches = useMemo(
    () =>
      [...branches]
        .filter((b) => inRegionView(b))   // (2 Dec 2026)
        .sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true })),
    [branches, inRegionView]
  );

  const navTabs: { id: KpiView; label: string; Icon: React.ElementType; accentColor: string; count?: number }[] = useMemo(() => ([
    { id: 'all', label: 'Overview', Icon: BarChart3, accentColor: 'text-[#002F4A]' },
    { id: 'staff', label: 'Staff KPI', Icon: Users, accentColor: 'text-sky-600', count: filteredStaff.length },
    { id: 'branches', label: 'Branch KPI', Icon: Building2, accentColor: 'text-emerald-600', count: filteredBranches.length },
    { id: 'timeline', label: 'Performance Trend', Icon: Calendar, accentColor: 'text-indigo-600' },
    { id: 'top10', label: 'Top 10 Leaderboard', Icon: Trophy, accentColor: 'text-amber-500' },
  ]), [filteredBranches.length, filteredStaff.length]);

  const showSection = (sec: KpiView) => view === 'all' || view === sec;

  const chronologicalTimeSeries = useMemo(() => {
    const sorted = [...timeSeries].sort((a, b) => a.period.localeCompare(b.period));
    const windowed = granularity === 'daily' ? sorted.slice(-15) : sorted;
    return windowed.map((r) => {
      const totalPoints = Math.max(0, Math.round(((r.totalPoints || 0) - (r.boothPoints || 0)) * 100) / 100);
      const totalTasks = Math.max(0, (r.totalTasks || 0) - (r.boothTasks || 0));
      const ptsPerStaff = r.activeStaff > 0 ? Math.round((totalPoints / r.activeStaff) * 10) / 10 : 0;
      const tasksPerStaff = r.activeStaff > 0 ? Math.round((totalTasks / r.activeStaff) * 10) / 10 : 0;
      return {
        ...r,
        boothPoints: 0,
        boothTasks: 0,
        totalPoints,
        totalTasks,
        ptsPerStaff,
        tasksPerStaff,
      };
    });
  }, [timeSeries, granularity]);
  const reversedTimeSeries = chronologicalTimeSeries;

  const velocitySummary = useMemo(() => {
    let total = 0;
    let staffSum = 0;
    let activePeriods = 0;
    let peakVal = 0;
    let peakLabel = '';
    for (const r of reversedTimeSeries) {
      const val = isTaskMode ? r.totalTasks : r.totalPoints;
      total += val;
      if (r.activeStaff > 0) {
        staffSum += r.activeStaff;
        activePeriods++;
      }
      if (val >= peakVal && val > 0) {
        peakVal = val;
        peakLabel = r.label;
      }
    }
    const avgStaff = activePeriods > 0 ? Math.round(staffSum / activePeriods) : 0;
    return { total, avgStaff, peakVal, peakLabel };
  }, [reversedTimeSeries, isTaskMode]);

  const velocityCalendar = useMemo(() => {
    const bandsByStartIdx = new Map<
      number,
      { kind: 'weekend' | 'holiday'; startIdx: number; endIdx: number; spanCount: number; holidayName?: string | null }
    >();
    const holidayDetails: string[] = [];
    let weekendCount = 0;
    let holidayCount = 0;

    if (granularity === 'daily' && reversedTimeSeries.length > 0) {
      let i = 0;
      while (i < reversedTimeSeries.length) {
        const cur = reversedTimeSeries[i];
        const kind: 'work' | 'weekend' | 'holiday' = cur.isHoliday
          ? 'holiday'
          : cur.isWeekend
            ? 'weekend'
            : 'work';
        if (cur.isHoliday) {
          holidayCount++;
          if (cur.holidayName) holidayDetails.push(`${cur.label}: ${cur.holidayName}`);
        } else if (cur.isWeekend) {
          weekendCount++;
        }
        if (kind === 'work') {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 < reversedTimeSeries.length) {
          const nxt = reversedTimeSeries[j + 1];
          const nxtKind: 'work' | 'weekend' | 'holiday' = nxt.isHoliday
            ? 'holiday'
            : nxt.isWeekend
              ? 'weekend'
              : 'work';
          if (nxtKind !== kind) break;
          if (nxt.isHoliday) {
            holidayCount++;
            if (nxt.holidayName) holidayDetails.push(`${nxt.label}: ${nxt.holidayName}`);
          } else if (nxt.isWeekend) {
            weekendCount++;
          }
          j++;
        }
        bandsByStartIdx.set(i, {
          kind,
          startIdx: i,
          endIdx: j,
          spanCount: j - i + 1,
          holidayName: cur.holidayName,
        });
        i = j + 1;
      }
    }

    return {
      weekendCount,
      holidayCount,
      holidayTitle: holidayDetails.join(' · '),
      bandsByStartIdx,
    };
  }, [reversedTimeSeries, granularity]);

  // (3 Dec 2026) the period button + its date menu: in the page header and in the floating switch (menu opens upward there)
  const renderPeriodControl = (where: 'hero' | 'float') => (
            <div ref={where === 'float' ? floatPeriodRef : periodMenuRef} className="relative" data-kpi-period={where}>
              {period === 'CUSTOM' ? (
                <div className={`inline-flex items-center p-0.5 ${where === 'float' ? 'rounded-full' : 'rounded-xl'} border bg-white border-slate-200/90 text-slate-800 shadow-2xs gap-0.5`}>
                  <button
                    type="button"
                    onClick={() => stepCustomPeriod(-1)}
                    aria-label={isSingleCustomDate ? 'Previous day' : 'Previous date range'}
                    title={isSingleCustomDate ? 'Previous day' : 'Previous date range'}
                    className="btn-press p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label="Period and custom date filter"
                    aria-expanded={periodMenuOpen && periodMenuAt === where}
                    aria-haspopup="dialog"
                    onClick={() => togglePeriodMenu(where)}
                    className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-slate-800 hover:bg-slate-100 cursor-pointer transition-colors"
                  >
                    <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden />
                    <span className="whitespace-nowrap">{activePeriodLabel}</span>
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${periodMenuOpen && periodMenuAt === where ? 'rotate-180' : ''}`} aria-hidden />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepCustomPeriod(1)}
                    disabled={!canStepCustomForward}
                    aria-label={isSingleCustomDate ? 'Next day' : 'Next date range'}
                    title={isSingleCustomDate ? 'Next day' : 'Next date range'}
                    className="btn-press p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
                  >
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label="Period and custom date filter"
                  aria-expanded={periodMenuOpen && periodMenuAt === where}
                  aria-haspopup="dialog"
                  onClick={() => togglePeriodMenu(where)}
                  className={`btn-press inline-flex items-center gap-2 ${where === 'float' ? 'px-3 py-1.5 rounded-full' : 'px-3.5 py-2 rounded-xl'} text-xs sm:text-sm border shadow-2xs cursor-pointer transition-colors bg-white hover:bg-slate-50 text-slate-800 border-slate-200/90 font-medium`}
                >
                  <Calendar className="w-3.5 h-3.5 shrink-0 text-slate-500" aria-hidden />
                  <span className="whitespace-nowrap">{activePeriodLabel}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${periodMenuOpen && periodMenuAt === where ? 'rotate-180' : ''}`} aria-hidden />
                </button>
              )}

              {periodMenuOpen && periodMenuAt === where && (
                <div
                  role="dialog"
                  aria-label="Filter KPI view by date or period"
                  className={`absolute right-0 ${where === 'float' ? 'bottom-full mb-2 max-h-[calc(100vh-7rem)] overflow-y-auto' : 'mt-2'} w-[330px] sm:w-[376px] rounded-2xl border border-slate-200/90 bg-white text-slate-900 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.22)] p-3.5 space-y-3 z-50`}
                >
                  {/* 1. Specific Single Date */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Select Any Date
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => { applyCustomDates(today, today); setPeriodMenuOpen(false); }}
                          className={`btn-press px-2 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                            period === 'CUSTOM' && effCustomLo === today && effCustomHi === today
                              ? 'bg-[#eaf4f2] text-[#1d5c55] border-[#c3e0da]'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          Today
                        </button>
                        <button
                          type="button"
                          onClick={() => { const y = addDaysYmd(today, -1); applyCustomDates(y, y); setPeriodMenuOpen(false); }}
                          className={`btn-press px-2 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                            period === 'CUSTOM' && effCustomLo === addDaysYmd(today, -1) && effCustomHi === addDaysYmd(today, -1)
                              ? 'bg-[#eaf4f2] text-[#1d5c55] border-[#c3e0da]'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          Yesterday
                        </button>
                      </div>
                    </div>
                    <input
                      type="date"
                      aria-label="Select specific date"
                      max={today}
                      value={effCustomLo}
                      style={{ colorScheme: 'light' }}
                      onChange={(e) => {
                        if (e.target.value) applyCustomDates(e.target.value, e.target.value);
                      }}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#155484] text-xs font-medium text-slate-800 outline-none tabular-nums"
                    />
                  </div>

                  {/* 2. Custom Date Range */}
                  <div className="pt-2.5 border-t border-slate-100">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Custom Date Range
                      </span>
                      {period === 'CUSTOM' && effCustomLo !== effCustomHi && (
                        <span className="text-[11px] font-semibold text-[#1d5c55] tabular-nums">
                          {Math.max(1, diffDaysYmd(effCustomLo, effCustomHi) + 1)} days
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="block text-[10px] font-semibold text-slate-500">From</span>
                        <input
                          type="date"
                          aria-label="Custom start date"
                          max={today}
                          value={effCustomLo}
                          style={{ colorScheme: 'light' }}
                          onChange={(e) => {
                            if (e.target.value) applyCustomDates(e.target.value, effCustomHi < e.target.value ? e.target.value : effCustomHi);
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#155484] text-xs font-medium text-slate-800 outline-none tabular-nums"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="block text-[10px] font-semibold text-slate-500">To</span>
                        <input
                          type="date"
                          aria-label="Custom end date"
                          max={today}
                          value={effCustomHi}
                          style={{ colorScheme: 'light' }}
                          onChange={(e) => {
                            if (e.target.value) applyCustomDates(effCustomLo > e.target.value ? e.target.value : effCustomLo, e.target.value);
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#155484] text-xs font-medium text-slate-800 outline-none tabular-nums"
                        />
                      </label>
                    </div>
                  </div>

                  {/* 3. Standard Period Presets */}
                  <div className="pt-2.5 border-t border-slate-100">
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                      Quick Periods
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(Object.keys(KPI_PERIOD_LABEL) as KpiPeriod[])
                        .filter((p): p is Exclude<KpiPeriod, 'CUSTOM'> => p !== 'CUSTOM')
                        .map((p) => {
                          const isActive = period === p;
                          return (
                            <button
                              key={p}
                              type="button"
                              onClick={() => selectPresetPeriod(p)}
                              className={`btn-press px-2.5 py-1.5 rounded-lg text-[11px] text-left border cursor-pointer transition-colors ${
                                isActive
                                  ? 'bg-[#eaf4f2] text-[#1d5c55] border-[#c3e0da] font-semibold'
                                  : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200/80 font-medium'
                              }`}
                            >
                              {KPI_PERIOD_LABEL[p]}
                            </button>
                          );
                        })}
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500 truncate">
                      {activePeriodLabel} · {activeTargets.label}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {period !== 'MONTH' && (
                        <button
                          type="button"
                          onClick={() => selectPresetPeriod('MONTH')}
                          className="btn-press px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
                        >
                          Reset
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPeriodMenuOpen(false)}
                        className="btn-press px-3 py-1 rounded-lg text-[11px] font-semibold bg-[#eaf4f2] hover:bg-[#e1efec] text-[#1d5c55] border border-[#c3e0da] cursor-pointer transition-colors"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
  );

  // (3 Dec 2026, speed) drawn again only when what it shows changes
  const statsSection = useMemo(() => (
    <section
        className={`relative ${periodMenuOpen ? 'z-30' : 'overflow-hidden'} rounded-3xl p-6 sm:p-8 border shadow-sm bg-slate-100 border-slate-200/90 text-slate-900`}
        aria-label="KPI Performance statistics"
      >
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-3xl">
            <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-extrabold tracking-tight flex items-center gap-3 text-slate-900 leading-tight">
              <BarChart3 className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 text-[#002F4A]" aria-hidden />
              <span>
                KPI Performance{' '}
                <span className="text-slate-500 font-semibold text-xl sm:text-2xl lg:text-[26px]">
                  · Branch &amp; Staff Analytics
                </span>
              </span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <InstantPillTabs
              value={regionView}
              onChange={handleRegionViewChange}
              items={regionTabItems}
              ariaLabel="KPI region"
              trackCls={`${CAPSULE_TRACK_CLS} shrink-0 whitespace-nowrap`}
              btnCls="relative px-3 py-1.5 rounded-full text-xs cursor-pointer transition-colors duration-150 inline-flex items-center gap-1.5"
              layoutId="kpi-region-pill"
              transition={SPRING}
            />
            <InstantPillTabs
              trackRef={heroMetricToggleRef}
              value={metricMode}
              onChange={handleMetricModeChange}
              items={metricModeItems}
              ariaLabel="KPI metric mode"
              trackCls={`${CAPSULE_TRACK_CLS} shrink-0 whitespace-nowrap`}
              btnCls="relative px-3 py-1.5 rounded-full text-xs cursor-pointer transition-colors duration-150 inline-flex items-center gap-1.5"
              layoutId="kpi-metric-mode-pill"
              transition={SPRING}
            />
            {renderPeriodControl('hero')}
            <button
              type="button"
              onClick={forceReload}
              aria-label="Refresh KPI Performance"
              title="Refresh KPI Performance"
              className="group relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl active:scale-[0.985] transition-all duration-150 font-semibold text-xs sm:text-sm border shadow-2xs cursor-pointer bg-white hover:bg-slate-50 text-slate-800 border-slate-200/90"
              data-allow-repeat
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-700" />
              ) : (
                <RefreshCw className="w-4 h-4 text-slate-700 group-hover:rotate-180 transition-transform duration-300" />
              )}
              <span>Sync KPI</span>
            </button>
          </div>
        </div>

        {loadError && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            Could not load KPI summary: {loadError}{' '}
            <button type="button" onClick={load} className="underline cursor-pointer">Try again</button>
          </div>
        )}

        <div
          data-testid="kpi-summary-cards"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5 mt-4 pt-4 border-t border-slate-200/90"
        >
          {loading && !data ? (
            Array.from({ length: 5 }).map((_, i) => <KpiCardSkeleton key={i} />)
          ) : (
            <>
              {(() => {
                // (5 Dec 2026) the days of the period shown (Today: 1 day), not of this month
                const runPace = periodPacing.known ? periodPacing : pacingInfo;
                const elapsedDays = Math.max(1, runPace.elapsedWorkDays);
                const totalDays = Math.max(1, runPace.totalWorkDays);
                const dailyRunRatePts = Math.round((totals.totalPoints / elapsedDays) * 10) / 10;
                const dailyRunRateTasks = Math.round((totals.totalTasks / elapsedDays) * 10) / 10;
                const targetPerDayPts = totals.totalBranchTargetPoints > 0
                  ? Math.round((totals.totalBranchTargetPoints / totalDays) * 10) / 10
                  : 0;
                const dailyTasksPerStaff = totals.activeStaffCount > 0
                  ? Math.round((dailyRunRateTasks / totals.activeStaffCount) * 10) / 10
                  : 0;
                const boothFullDays = Number(totals.raw.extra?.['MV_BOOTH_EVENT_FULL_DAY']) || 0;
                const boothHalfDays = Number(totals.raw.extra?.['MV_BOOTH_EVENT_HALF_DAY']) || 0;
                const boothStaffCount = enrichedStaff.filter((s) => s.boothTasks > 0).length;
                return (
                  <>
                    <BigKpiCard
                      label={isTaskMode ? 'Total KPI Tasks' : 'Total KPI Points'}
                      value={isTaskMode ? fmtInt(totals.totalTasks) : fmtPts(totals.totalPoints)}
                      sub={isTaskMode ? `Avg ${fmtPts(totals.avgBranchTasks)} tasks / branch` : `Avg ${fmtPts(totals.avgBranchPts)} pts / branch`}
                      icon={Trophy}
                      accentColor="blue"
                      badge={activePeriodLabel}
                      onClick={() => handleCardClick('points', 'all')}
                      active={selectedCard === 'points'}
                      staggerIndex={0}
                    />
                    <BigKpiCard
                      label="Branches & Staff"
                      valueNode={
                        <span className="inline-flex items-center gap-3.5 sm:gap-4">
                          <span className="inline-flex flex-col">
                            <span className="text-[24px] xl:text-[26px] leading-none">{fmtInt(totals.activeBranchCount)}</span>
                            <span className="text-[10.5px] font-medium text-slate-500 tracking-normal mt-1">Branches</span>
                          </span>
                          <span className="h-8 w-px bg-slate-200/90 shrink-0" aria-hidden="true" />
                          <span className="inline-flex flex-col">
                            <span className="text-[24px] xl:text-[26px] leading-none">{fmtInt(totals.activeStaffCount)}</span>
                            <span className="text-[10.5px] font-medium text-slate-500 tracking-normal mt-1">Staff</span>
                          </span>
                        </span>
                      }
                      sub={
                        isTaskMode
                          ? (totals.mgtStaffCount > 0 ? `Avg ${fmtPts(totals.avgStaffTasks)} tasks/field (${totals.mgtStaffCount} mgt)` : `Avg ${fmtPts(totals.avgStaffTasks)} tasks/st`)
                          : (totals.mgtStaffCount > 0 ? `Avg ${fmtPts(totals.avgStaffPts)} pts/field (${totals.mgtStaffCount} mgt)` : `Avg ${fmtPts(totals.avgStaffPts)} pts/staff`)
                      }
                      icon={Users}
                      accentColor="violet"
                      badge={`${totals.staffOnTarget} on target`}
                      onClick={() => handleCardClick('staff', 'all', 'staff')}
                      active={selectedCard === 'staff' || selectedCard === 'branches'}
                      staggerIndex={1}
                    />
                    <BigKpiCard
                      label="Daily Run Rate"
                      value={isTaskMode ? `${fmtPts(dailyRunRateTasks)} / day` : `${fmtPts(dailyRunRatePts)} / day`}
                      sub={
                        isTaskMode
                          ? `Avg ${fmtPts(dailyTasksPerStaff)} tasks / staff`
                          : (targetPerDayPts > 0 ? `Target ${fmtPts(targetPerDayPts)} pts / day` : 'Daily point pace')
                      }
                      icon={TrendingUp}
                      accentColor="emerald"
                      badge={totalDays === 1 ? '1 day' : `Day ${elapsedDays}/${totalDays}`}
                      onClick={() => handleCardClick('daily-run-rate', 'timeline')}
                      active={selectedCard === 'daily-run-rate'}
                      staggerIndex={2}
                    />
                    <BigKpiCard
                      label="Booth Event"
                      value={isTaskMode ? `${fmtInt(totals.boothTasks)} ${totals.boothTasks === 1 ? 'task' : 'tasks'}` : `${fmtPts(totals.boothPoints)} pts`}
                      sub={`${fmtInt(boothFullDays)} full day · ${fmtInt(boothHalfDays)} half day`}
                      icon={Tent}
                      accentColor="rose"
                      badge={boothStaffCount > 0 ? `${fmtInt(boothStaffCount)} staff` : undefined}
                      onClick={() => {
                        const next: KpiViewCategory | 'ALL' = categoryFilter === 'Booth Event' ? 'ALL' : 'Booth Event';
                        setSelectedCard(next === 'Booth Event' ? 'booth-event' : null);
                        startMatrixTransition(() => {
                          setCategoryFilter(next);
                          setTableMode('staff');
                          setStaffSubView('summary');
                        });
                      }}
                      active={selectedCard === 'booth-event' || categoryFilter === 'Booth Event'}
                      staggerIndex={3}
                    />
                    <BigKpiCard
                      label="Target Achievement"
                      value={`${totals.targetAchievementPct}%`}
                      sub={`${totals.branchesOnTarget} branches · ${totals.staffOnTarget} staff on target`}
                      icon={Target}
                      accentColor={totals.targetAchievementPct >= 100 ? 'emerald' : totals.targetAchievementPct >= 75 ? 'blue' : 'amber'}
                      badge={activeTargets.label}
                      onClick={() => handleCardClick('achievement', 'all', 'branch')}
                      active={selectedCard === 'achievement'}
                      staggerIndex={4}
                    />
                  </>
                );
              })()}
            </>
          )}
        </div>
      </section>
    // renderPeriodControl is rebuilt each render; everything it shows is listed here (periodMenuAt, periodMenuOpen, period...)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [activePeriodLabel, activeTargets.label, applyCustomDates, canStepCustomForward, categoryFilter, data, effCustomHi, effCustomLo, enrichedStaff, forceReload, handleCardClick, handleMetricModeChange, handleRegionViewChange, isSingleCustomDate, isTaskMode, load, loadError, loading, metricMode, metricModeItems, pacingInfo.elapsedWorkDays, pacingInfo.totalWorkDays, periodPacing, period, periodMenuAt, periodMenuOpen, regionTabItems, regionView, selectedCard, stepCustomPeriod, today, totals.activeBranchCount, totals.activeStaffCount, totals.avgBranchPts, totals.avgBranchTasks, totals.avgStaffPts, totals.avgStaffTasks, totals.boothPoints, totals.boothTasks, totals.branchesOnTarget, totals.mgtStaffCount, totals.raw.extra, totals.staffOnTarget, totals.targetAchievementPct, totals.totalBranchTargetPoints, totals.totalPoints, totals.totalTasks]);

  // (3 Dec 2026, speed) drawn again only when what it shows changes
  const navSection = useMemo(() => (
    <section
        className="bg-white rounded-2xl border border-slate-200/90 px-3.5 py-2.5 shadow-2xs silk-lift"
        style={{ '--silk-i': 4 } as React.CSSProperties}
        aria-label="KPI Navigation and Filters"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="w-full sm:w-auto overflow-x-auto no-scrollbar py-0.5">
            <div className={`${CAPSULE_TRACK_CLS} shrink-0 whitespace-nowrap`} role="tablist" aria-label="KPI Views">
            {navTabs.map((t) => {
              const active = view === t.id;
              const Icon = t.Icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleViewChange(t.id)}
                  className={`group relative px-3 py-1.5 rounded-full text-xs cursor-pointer transition-colors duration-150 inline-flex items-center gap-1.5 ${
                    active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                  }`}
                >
                  {active && (
                    <PillMotion
                      layoutId="kpi-view-pill"
                      aria-hidden
                      className={CAPSULE_PILL_CLS}
                      transition={SPRING}
                    />
                  )}
                  <Icon
                    className={`w-3.5 h-3.5 relative z-10 shrink-0 transition-colors ${t.accentColor}`}
                    aria-hidden
                  />
                  <span className="relative z-10">{t.label}</span>
                  {t.count !== undefined && (
                    <span
                      className={`relative z-10 font-figure tabular-nums text-[10px] px-1.5 py-0.5 rounded-full leading-none transition-colors ${
                        active ? CAPSULE_COUNT_ACTIVE_CLS : CAPSULE_COUNT_INACTIVE_CLS
                      }`}
                    >
                      {t.count.toLocaleString()}
                    </span>
                  )}
                </button>
              );
            })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-start sm:justify-end w-full sm:w-auto">
              <select
                aria-label="Branch filter"
                value={branchFilter}
                onChange={(e) => {
                  const v = e.target.value;
                  startMatrixTransition(() => setBranchFilter(v));
                }}
                className="text-xs rounded-xl border border-slate-200/90 bg-slate-50/70 hover:bg-white px-2.5 py-1.5 cursor-pointer max-w-full sm:max-w-[175px] text-slate-800 font-normal outline-none focus:border-slate-400 transition min-w-[120px] flex-1 sm:flex-initial"
              >
                <option value="">All branches</option>
                <option value="100">Head Office (100)</option>
                {sortedBranches.filter((b) => String(b.id) !== '100').map((b) => (
                  <option key={b.id} value={b.id}>{fmtBranchLabel(String(b.id), b.name)}</option>
                ))}
              </select>

              <select
                aria-label="Category filter"
                value={categoryFilter}
                onChange={(e) => {
                  const v = e.target.value as 'ALL' | KpiViewCategory;
                  handleCategoryChange(v);
                }}
                className="text-xs rounded-xl border border-slate-200/90 bg-slate-50/70 hover:bg-white px-2.5 py-1.5 cursor-pointer text-slate-800 font-normal outline-none focus:border-slate-400 transition"
              >
                <option value="ALL">All KPI types</option>
                <option value="POS Terminal">POS Terminal</option>
                <option value="Sound Box">Sound Box</option>
                <option value="KHQR">KHQR</option>
                <option value="Credit Card">Credit Card</option>
                <option value="Merchant Visit">Merchant Visit</option>
                <option value="Booth Event">Booth Event</option>
              </select>

              <div className="relative flex-1 min-w-[170px] max-w-[240px]">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
                <KpiSearchInput value={query} onCommit={setQuery} />
              </div>
              {filtersActive && <ClearFiltersButton active={filtersActive} onClear={clearAll} />}
            </div>
        </div>
      </section>
  ), [branchFilter, categoryFilter, clearAll, filtersActive, handleCategoryChange, handleViewChange, navTabs, query, regionView, sortedBranches, view]);

  // (3 Dec 2026, speed) drawn again only when what it shows changes
  const chartsSection = useMemo(() => (
    <section
            className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden p-4 sm:p-5 space-y-4 silk-lift"
            style={{ '--silk-i': 5 } as React.CSSProperties}
            aria-label="Executive KPI Charts"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-sky-50 text-[#002F4A] border border-sky-100 flex items-center justify-center shrink-0">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Performance Velocity &amp; Monthly Target Achievement</h3>
                  <p className="text-[11.5px] text-slate-500 font-medium">
                    {isTaskMode
                      ? 'Tasks trend over time and monthly target progress'
                      : 'Points trend over time and monthly target progress'}
                  </p>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-5">
            {/* Chart 1 (~62%): Gradient Daily Columns alongside Monthly Target Donut */}
            <div
              data-testid="kpi-velocity-chart-card"
              className="min-w-0 bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden flex flex-col justify-between"
            >
              <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[13px] font-semibold text-slate-900">
                      {granularity === 'daily'
                        ? 'Daily Performance Graph'
                        : granularity === 'weekly'
                          ? 'Weekly Performance Graph'
                          : granularity === 'monthly'
                            ? 'Monthly Performance Graph'
                            : 'Quarterly Performance Graph'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {granularity === 'daily'
                        ? (isTaskMode ? 'Daily task volume output' : 'Daily point performance output')
                        : (isTaskMode ? 'Task volume output across period' : 'Point performance output across period')}
                    </p>
                  </div>

                  <div className={`${CAPSULE_TRACK_CLS} shrink-0`} role="tablist" aria-label="Chart granularity">
                    {([
                      { g: 'daily' as const, label: 'Daily', dot: 'bg-sky-500' },
                      { g: 'weekly' as const, label: 'Weekly', dot: 'bg-emerald-500' },
                      { g: 'monthly' as const, label: 'Monthly', dot: 'bg-[#004e75]' },
                      { g: 'quarterly' as const, label: 'Quarterly', dot: 'bg-amber-500' },
                    ]).map(({ g, label, dot }) => {
                      const active = granularity === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => startMatrixTransition(() => setGranularity(g))}
                          aria-pressed={active}
                          className={`relative px-3 py-1 rounded-full text-[11px] cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                            active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                          }`}
                        >
                          {active && (
                            <PillMotion
                              layoutId="kpi-chart-granularity-pill"
                              aria-hidden
                              transition={SPRING}
                              className={CAPSULE_PILL_CLS}
                            />
                          )}
                          <span className={`w-2 h-2 rounded-full relative z-10 shrink-0 ${dot}`} aria-hidden />
                          <span className="relative z-10">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Headline Metrics Row */}
                <div className="flex flex-wrap items-end justify-between gap-4 pt-1">
                  <div className="flex items-center gap-6">
                    <div>
                      <div className="font-figure text-2xl font-bold tracking-tight text-slate-900 tabular-nums leading-none">
                        {isTaskMode ? fmtInt(velocitySummary.total) : fmtPts(velocitySummary.total)}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {isTaskMode ? 'Window Total Tasks' : 'Window Total Points'}
                      </p>
                    </div>
                    <div className="h-8 w-px bg-slate-200/80 hidden sm:block" aria-hidden />
                    <div>
                      <div className="font-figure text-2xl font-bold tracking-tight text-[#004e75] tabular-nums leading-none">
                        {fmtInt(velocitySummary.avgStaff)}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">Avg Active Staff</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="px-4 sm:px-5 pt-3 pb-4">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 pb-2.5 text-[11px] font-semibold text-slate-600">
                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                    <span className="inline-flex items-center gap-1.5 text-[#155484]">
                      <span className="w-2.5 h-2.5 rounded-[3px] bg-[#155484] inline-block" aria-hidden />
                      <span>{isTaskMode ? 'Total Tasks (bars)' : 'Total Points (bars)'}</span>
                    </span>
                    {velocitySummary.peakLabel && (
                      <span className="inline-flex items-center gap-1.5 text-teal-700">
                        <span className="w-2.5 h-2.5 rounded-[3px] bg-teal-600 inline-block" aria-hidden />
                        <span>Peak ({velocitySummary.peakLabel})</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="h-[316px] w-full">
                  {reversedTimeSeries.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-xs text-slate-400">
                      No trend data available for this granularity.
                    </div>
                  ) : (
                    <MeasuredChart height={316}>{(chartW) => (
                      <ComposedChart width={chartW} height={316} data={reversedTimeSeries} margin={{ top: 32, right: 4, left: -14, bottom: 0 }}>
                        <defs>
                          <linearGradient id="kpiVelocityBarGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#155484" />
                            <stop offset="100%" stopColor="#5da9d9" />
                          </linearGradient>
                          <linearGradient id="kpiVelocityPeakGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#0d9488" />
                            <stop offset="100%" stopColor="#14b8a6" />
                          </linearGradient>
                          <linearGradient id="kpiVelocityWkndGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="rgba(100, 116, 139, 0.085)" />
                            <stop offset="100%" stopColor="rgba(100, 116, 139, 0.02)" />
                          </linearGradient>
                          <linearGradient id="kpiVelocityHolGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="rgba(245, 158, 11, 0.13)" />
                            <stop offset="100%" stopColor="rgba(245, 158, 11, 0.03)" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 4" stroke="rgba(148, 163, 184, 0.25)" vertical={false} />
                        <XAxis
                          dataKey="label"
                          axisLine={{ stroke: '#cbd5e1' }}
                          tickLine={false}
                          interval={granularity === 'daily' ? 0 : Math.max(0, Math.ceil(chronologicalTimeSeries.length / 15) - 1)}
                          tick={(tickProps: { x?: number | string; y?: number | string; payload?: { value?: string | number; index?: number } }) => {
                            const tx = Number(tickProps.x || 0);
                            const ty = Number(tickProps.y || 0);
                            const idx = Number(tickProps.payload?.index ?? -1);
                            const row = idx >= 0 ? reversedTimeSeries[idx] : undefined;
                            const isHol = granularity === 'daily' && Boolean(row?.isHoliday);
                            const isWknd = granularity === 'daily' && Boolean(row?.isWeekend) && !isHol;
                            const fill = isHol ? '#d97706' : isWknd ? '#475569' : '#64748b';
                            return (
                              <g transform={`translate(${tx},${ty})`}>
                                <text
                                  x={0}
                                  y={4}
                                  dy={8}
                                  textAnchor="middle"
                                  fill={fill}
                                  fontSize={10}
                                  fontWeight={isHol ? 700 : 600}
                                >
                                  {tickProps.payload?.value}
                                </text>
                              </g>
                            );
                          }}
                        />
                        <YAxis
                          yAxisId="left"
                          axisLine={false}
                          tickLine={false}
                          tickCount={5}
                          domain={[0, (dataMax: number) => {
                            if (dataMax <= 0) return 10;
                            const raw = dataMax * 1.18;
                            const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, raw / 4))));
                            const step = ([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10].map((m) => m * mag).find((v) => v >= raw / 4) || 10 * mag);
                            return Math.ceil(raw / step) * step;
                          }]}
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))}
                        />
                        <Tooltip
                          content={<CustomTrendTooltip metricMode={metricMode} />}
                          cursor={{ fill: 'rgba(21, 84, 132, 0.05)' }}
                          isAnimationActive={false}
                        />
                        {granularity === 'daily' && velocityCalendar.bandsByStartIdx.size > 0 && reversedTimeSeries.length > 0 && (
                          <ReferenceArea
                            yAxisId="left"
                            x1={reversedTimeSeries[0].label}
                            x2={reversedTimeSeries[reversedTimeSeries.length - 1].label}
                            shape={(raProps: { x?: number; y?: number; width?: number; height?: number; viewBox?: { x?: number; y?: number; width?: number; height?: number } }) => {
                              const rawX = raProps.x ?? raProps.viewBox?.x;
                              const rawY = raProps.y ?? raProps.viewBox?.y;
                              const rawW = raProps.width ?? raProps.viewBox?.width;
                              const rawH = raProps.height ?? raProps.viewBox?.height;
                              const plotX = typeof rawX === 'number' && Number.isFinite(rawX) ? rawX : 46;
                              const plotY = typeof rawY === 'number' && Number.isFinite(rawY) ? rawY : 32;
                              const plotW = typeof rawW === 'number' && Number.isFinite(rawW) && rawW > 0 ? rawW : Math.max(200, chartW - 50);
                              const plotH = typeof rawH === 'number' && Number.isFinite(rawH) && rawH > 0 ? rawH : 254;
                              const count = Math.max(1, reversedTimeSeries.length);
                              const slotW = plotW / count;
                              const bandInset = slotW >= 14 ? 1.5 : 0.75;

                              return (
                                <g className="pointer-events-none">
                                  {Array.from(velocityCalendar.bandsByStartIdx.values()).map((band) => {
                                    const bandX = plotX + band.startIdx * slotW + bandInset;
                                    const bandW = Math.max(6, band.spanCount * slotW - bandInset * 2);
                                    const isHol = band.kind === 'holiday';

                                    const hasPeakInside = (() => {
                                      if (!velocitySummary.peakLabel || velocitySummary.peakVal <= 0) return false;
                                      for (let k = band.startIdx; k <= band.endIdx; k++) {
                                        if (reversedTimeSeries[k]?.label === velocitySummary.peakLabel) return true;
                                      }
                                      return false;
                                    })();

                                    const badgeLabel = isHol
                                      ? (bandW >= 78 && band.holidayName
                                          ? band.holidayName.replace(/\s*\(.*?\)/g, '').trim().slice(0, 14)
                                          : bandW >= 48
                                            ? 'Holiday'
                                            : bandW >= 28
                                              ? 'Hol'
                                              : 'H')
                                      : (bandW >= 54 ? 'Weekend' : bandW >= 36 ? 'Wknd' : 'W');
                                    const badgeW = Math.min(bandW + 6, badgeLabel.length * 5.2 + 10);
                                    const badgeX = bandX + bandW / 2 - badgeW / 2;
                                    const badgeY = Math.max(4, plotY - 20);

                                    return (
                                      <g key={`band-${band.kind}-${band.startIdx}`} data-kpi-band={band.kind}>
                                        <rect
                                          x={bandX}
                                          y={plotY}
                                          width={bandW}
                                          height={plotH}
                                          rx={4}
                                          fill={isHol ? 'url(#kpiVelocityHolGrad)' : 'url(#kpiVelocityWkndGrad)'}
                                          stroke={isHol ? 'rgba(217, 119, 6, 0.36)' : 'rgba(148, 163, 184, 0.24)'}
                                          strokeWidth={isHol ? 1 : 0.75}
                                          strokeDasharray={isHol ? '2.5 2.5' : undefined}
                                        />
                                        <rect
                                          x={bandX + 0.5}
                                          y={plotY}
                                          width={Math.max(2, bandW - 1)}
                                          height={isHol ? 2.5 : 2}
                                          rx={1.25}
                                          fill={isHol ? 'rgba(217, 119, 6, 0.85)' : 'rgba(100, 116, 139, 0.45)'}
                                        />
                                        {!hasPeakInside && (
                                          <g>
                                            <rect
                                              x={badgeX}
                                              y={badgeY}
                                              width={badgeW}
                                              height={14}
                                              rx={4}
                                              fill={isHol ? 'rgba(255, 251, 235, 0.96)' : 'rgba(248, 250, 252, 0.96)'}
                                              stroke={isHol ? 'rgba(245, 158, 11, 0.5)' : 'rgba(148, 163, 184, 0.42)'}
                                              strokeWidth={0.85}
                                            />
                                            <text
                                              x={bandX + bandW / 2}
                                              y={badgeY + 10}
                                              textAnchor="middle"
                                              fill={isHol ? '#b45309' : '#475569'}
                                              fontSize="8.5"
                                              fontWeight="700"
                                            >
                                              {badgeLabel}
                                            </text>
                                          </g>
                                        )}
                                      </g>
                                    );
                                  })}
                                </g>
                              );
                            }}
                          />
                        )}
                        <Bar
                          yAxisId="left"
                          dataKey={isTaskMode ? 'totalTasks' : 'totalPoints'}
                          name={isTaskMode ? 'Total Tasks' : 'Total Points'}
                          barSize={granularity === 'daily' ? 18 : 26}
                          radius={[4, 4, 2, 2]}
                          isAnimationActive={false}
                          label={(lblProps) => {
                            const val = Number(lblProps.value || 0);
                            if (val <= 0) return <g key={`v-zero-${lblProps.index}`} />;
                            const isPeak = velocitySummary.peakVal > 0 && Math.abs(val - velocitySummary.peakVal) < 0.05;
                            const slotW = (chartW - 40) / Math.max(1, reversedTimeSeries.length);
                            if (!isPeak && slotW < 24) return <g key={`v-skip-${lblProps.index}`} />;

                            const valLabel =
                              val >= 1_000_000
                                ? `${(val / 1_000_000).toFixed(1)}M`
                                : val >= 1000
                                  ? `${(val / 1000).toFixed(1)}k`
                                  : val >= 100 || Number.isInteger(val)
                                    ? String(Math.round(val))
                                    : val.toFixed(1);

                            const barY = Number(lblProps.y || 0);
                            const cx = Number(lblProps.x || 0) + Number(lblProps.width || 0) / 2;
                            const numY = Math.max(12, barY - 5);

                            if (!isPeak || !velocitySummary.peakLabel) {
                              return (
                                <text
                                  key={`v-lbl-${lblProps.index}`}
                                  x={cx}
                                  y={numY}
                                  textAnchor="middle"
                                  fill="#334155"
                                  fontSize="9.5"
                                  fontWeight="700"
                                >
                                  {valLabel}
                                </text>
                              );
                            }

                            const pillX = Math.max(46, Math.min(chartW - 46, cx));
                            const pillY = Math.max(2, numY - 26);
                            const pillText = `${velocitySummary.peakLabel} Peak`;
                            const pillW = Math.max(62, pillText.length * 5.6 + 14);
                            return (
                              <g key={`pk-lbl-${lblProps.index}`}>
                                <rect
                                  x={pillX - pillW / 2}
                                  y={pillY}
                                  width={pillW}
                                  height={14}
                                  rx={7}
                                  fill="#0d9488"
                                />
                                <text
                                  x={pillX}
                                  y={pillY + 10}
                                  textAnchor="middle"
                                  fill="#ffffff"
                                  fontSize="8.5"
                                  fontWeight="700"
                                >
                                  {pillText}
                                </text>
                                <text
                                  x={cx}
                                  y={numY}
                                  textAnchor="middle"
                                  fill="#0f766e"
                                  fontSize="9.5"
                                  fontWeight="800"
                                >
                                  {valLabel}
                                </text>
                              </g>
                            );
                          }}
                        >
                          {reversedTimeSeries.map((row) => {
                            const val = isTaskMode ? row.totalTasks : row.totalPoints;
                            const isPeak = velocitySummary.peakVal > 0 && Math.abs(val - velocitySummary.peakVal) < 0.05;
                            const fill = val <= 0
                              ? '#cbd5e1'
                              : isPeak
                                ? 'url(#kpiVelocityPeakGrad)'
                                : 'url(#kpiVelocityBarGrad)';
                            return <Cell key={`bar-${row.period}`} fill={fill} />;
                          })}
                        </Bar>
                      </ComposedChart>
                    )}</MeasuredChart>
                  )}
                </div>
              </div>
            </div>

            {/* Chart 2 (5 cols): Monthly Target vs Actual Achievement & Pace Donut */}
            <KpiTargetComparisonDonut
              periodLabel={donutStats.periodLabel}
              targetLabel="Monthly target"
              actualPoints={donutStats.actualPoints}
              targetPoints={donutStats.targetPoints}
              showPacing
              pacingRatio={donutStats.pacingRatio}
              elapsedWorkDays={donutStats.elapsedWorkDays}
              totalWorkDays={donutStats.totalWorkDays}
              selectedMonth={donutStats.month}
              monthOptions={donutMonthOptions}
              onSelectMonth={setDonutMonth}
            />
          </div>
        </section>
  ), [chronologicalTimeSeries.length, donutMonthOptions, donutStats.actualPoints, donutStats.elapsedWorkDays, donutStats.month, donutStats.pacingRatio, donutStats.periodLabel, donutStats.targetPoints, donutStats.totalWorkDays, granularity, isTaskMode, metricMode, reversedTimeSeries, velocityCalendar.bandsByStartIdx, velocitySummary.avgStaff, velocitySummary.peakLabel, velocitySummary.peakVal, velocitySummary.total]);

  // (3 Dec 2026, speed) drawn again only when what it shows changes
  const typesSection = useMemo(() => (
    <section
          className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden p-4 sm:p-5 space-y-4 silk-lift"
          style={{ '--silk-i': 6 } as React.CSSProperties}
          aria-label="Most KPI Types Consumed"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-sky-50 text-[#002F4A] border border-sky-100 flex items-center justify-center shrink-0">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {isTaskMode ? 'KPI Types & Task Breakdown' : 'KPI Types & Point Breakdown'}
                </h3>
                <p className="text-[11.5px] text-slate-500 font-medium">Breakdown across all field channels · click to filter · drag cards to reorder</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSubCategories((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold text-xs border shadow-2xs cursor-pointer bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200/90 transition"
              >
                <span>{showSubCategories ? 'Hide sub-category tasks' : `Show ${subCategoryBreakdown.length} sub-category tasks (${activeSubCategoryCount} active)`}</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showSubCategories ? 'rotate-180' : ''}`} />
              </button>
            </div>
          </div>

          <div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
              {(() => {
                const catDataMap: Record<string, { cat: KpiViewCategory; tasks: number; pts: number; extra: string }> = {
                  KHQR: { cat: 'KHQR', tasks: totals.khqrTasks, pts: totals.khqrPoints, extra: `${fmtInt(totals.raw.khqrInstall)} new · ${fmtInt(totals.raw.khqrReplace)} replaced · ${fmtInt(totals.khqrMaterials)} QR items` },
                  'Sound Box': { cat: 'Sound Box', tasks: totals.sbTasks, pts: totals.sbPoints, extra: `${fmtInt(totals.raw.sbInstall)} install · ${fmtInt(Number(totals.raw.extra?.['SB_MAINTENANCE']) || 0)} maint · ${fmtInt(totals.raw.sbMaint)} op. support` },
                  'Credit Card': { cat: 'Credit Card', tasks: totals.ccTasks, pts: totals.ccPoints, extra: `${fmtInt(totals.raw.ccPrimary)} primary · ${fmtInt(totals.raw.ccSupp)} supplementary` },
                  'POS Terminal': { cat: 'POS Terminal', tasks: totals.posTasks, pts: totals.posPoints, extra: `${fmtInt(totals.raw.posInstall)} install · ${fmtInt(totals.raw.posReplace)} swap · ${fmtInt(Number(totals.raw.extra?.['POS_MAINT']) || Number(totals.raw.posMaint) || 0)} op. support` },
                  'Merchant Visit': { cat: 'Merchant Visit', tasks: totals.mvTasks, pts: totals.mvPoints, extra: `${fmtInt(totals.mvTasks)} field visits logged` },
                };
                return catCardOrder.map((catKey) => {
                  const item = catDataMap[catKey];
                  if (!item) return null;
                  const volShare = totals.totalTasks > 0 ? Math.round((item.tasks / totals.totalTasks) * 100) : 0;
                  const ptShare = totals.totalPoints > 0 ? Math.round((item.pts / totals.totalPoints) * 100) : 0;
                  const style = CAT_COLORS[item.cat];
                  const Icon = style.Icon;
                  const activeFilter = categoryFilter === item.cat;
                  const isDragging = draggingCat === item.cat;
                  return (
                    <motion.div
                      key={item.cat}
                      // (3 Dec 2026, speed) the slide animation only while a card is dragged: a layout animation
                      // measures the whole page after every update, which froze each tap for ~300 ms
                      layout={draggingCat ? 'position' : false}
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="min-w-0"
                    >
                      <div
                        draggable
                        onDragStart={(e) => {
                          didDragCatRef.current = true;
                          setDraggingCat(item.cat);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', item.cat);
                        }}
                        onDragEnter={(e) => {
                          e.preventDefault();
                          if (draggingCat && draggingCat !== item.cat) {
                            moveCatCard(draggingCat, item.cat);
                          }
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                        }}
                        onDragEnd={() => {
                          setDraggingCat(null);
                          window.setTimeout(() => { didDragCatRef.current = false; }, 0);
                        }}
                        className="h-full"
                      >
                      <button
                        type="button"
                        onClick={() => {
                          if (didDragCatRef.current) return;
                          handleCategoryChange(categoryFilter === item.cat ? 'ALL' : item.cat);
                          setShowSubCategories(true);
                        }}
                        title="Click to filter · Drag to reorder"
                        className={`group w-full h-full text-left rounded-2xl border p-4 transition-all cursor-grab active:cursor-grabbing shadow-2xs hover:shadow-md hover:-translate-y-0.5 bg-white ${
                          isDragging
                            ? 'opacity-50 scale-[0.98] border-dashed border-[#002F4A]/50 ring-2 ring-[#002F4A]/15'
                            : activeFilter
                              ? 'border-[#1e5b88] ring-2 ring-sky-100'
                              : 'border-slate-200/90 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2.5">
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <GripVertical className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500 transition-colors shrink-0 -ml-1" aria-hidden />
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 truncate">
                              <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: style.hex }} />
                              <span className="truncate">{item.cat}</span>
                            </span>
                          </span>
                          <span className="font-figure text-xl font-bold text-slate-900 tabular-nums shrink-0">
                            {isTaskMode ? (
                              <>{fmtInt(item.tasks)} <span className="text-xs font-medium text-slate-600">tasks</span></>
                            ) : (
                              <>{fmtPts(item.pts)} <span className="text-xs font-medium text-slate-600">pts</span></>
                            )}
                          </span>
                        </div>
                        <div className="flex items-start justify-between gap-2 my-2.5 text-xs">
                          <div className="text-left min-w-0">
                            <div className="text-[11px] font-medium text-slate-600">Task volume</div>
                            <div className="font-semibold text-slate-900 tabular-nums mt-0.5">{fmtInt(item.tasks)} <span className="font-normal text-slate-600">({volShare}%)</span></div>
                          </div>
                          <div className="text-right min-w-0">
                            <div className="text-[11px] font-medium text-slate-600">{isTaskMode ? 'Points earned' : 'Point share'}</div>
                            <div className="font-semibold text-slate-900 tabular-nums mt-0.5">
                              {isTaskMode ? (
                                <>{fmtPts(item.pts)} <span className="font-normal text-slate-600">pts ({ptShare}%)</span></>
                              ) : (
                                <>{ptShare}% <span className="font-normal text-slate-600">of total</span></>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden mb-2.5">
                          <div className={`h-full rounded-full transition-all duration-300 ${style.bar}`} style={{ width: `${Math.max(4, isTaskMode ? volShare : ptShare)}%` }} />
                        </div>
                        <div className="pt-2 border-t border-slate-100 text-[11.5px] font-medium text-slate-700 truncate">{item.extra}</div>
                      </button>
                      </div>
                    </motion.div>
                  );
                });
              })()}
            </div>

            <AnimatePresence initial={false}>
              {showSubCategories && (
                <motion.div
                  variants={ACCORDION_EXPAND_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  <div className="mt-4 rounded-2xl border border-slate-200/90 bg-white shadow-2xs overflow-hidden">
                    {/* Header Toolbar */}
                    <div className="bg-slate-50/90 border-b border-slate-200/90 p-3 sm:p-4 space-y-3">
                      {/* Top Row: Title, badges, and controls */}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                            Sub-Category Task Breakdown
                          </span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200/80 text-slate-700">
                            {displayedSubCategories.length} {displayedSubCategories.length === 1 ? 'task' : 'tasks'}
                          </span>
                          {categoryFilter !== 'ALL' && (
                            <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${CAT_COLORS[categoryFilter].badge}`}>
                              <span>{categoryFilter}</span>
                              <button
                                type="button"
                                onClick={() => handleCategoryChange('ALL')}
                                className="hover:opacity-75 cursor-pointer ml-0.5 inline-flex items-center"
                                title="Clear category filter"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          )}
                        </div>

                        {/* View Options & Active Filter */}
                        <div className="flex flex-wrap items-center gap-2">
                          {/* Back Office KPI Include / Exclude Toggle (default: Exclude) */}
                          <button
                            type="button"
                            onClick={() => setSubCatIncludeBackOffice((v) => !v)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border shadow-2xs cursor-pointer transition ${
                              subCatIncludeBackOffice
                                ? 'bg-sky-50 text-[#1e5b88] border-sky-200 hover:bg-sky-100/80'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                            title={subCatIncludeBackOffice ? 'Click to exclude Back Office KPI tasks' : 'Click to include Back Office KPI tasks'}
                            aria-pressed={subCatIncludeBackOffice}
                          >
                            <Briefcase className={`w-3.5 h-3.5 ${subCatIncludeBackOffice ? 'text-[#1e5b88]' : 'text-slate-400'}`} />
                            <span>
                              {subCatIncludeBackOffice ? 'Back Office: Included' : 'Back Office: Excluded'}
                              {backOfficeSubCatCount > 0 ? ` (${backOfficeSubCatCount})` : ''}
                            </span>
                          </button>

                          {/* Active Only Filter */}
                          <button
                            type="button"
                            onClick={() => setSubCatActiveOnly((v) => !v)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border shadow-2xs cursor-pointer transition ${
                              subCatActiveOnly
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100/80'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                            title={subCatActiveOnly ? 'Click to show all rules (including 0 pts)' : 'Click to hide 0-pt standby rules'}
                          >
                            <span className={`w-2 h-2 rounded-full ${subCatActiveOnly ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                            <span>{subCatActiveOnly ? `Active Only (${activeSubCategoryCount})` : `All Rules (${totalInSelectedCategory})`}</span>
                          </button>

                          {/* Rank By Switcher */}
                          <div className={CAPSULE_TRACK_CLS} role="tablist" aria-label="Rank sub-categories by">
                            <button
                              type="button"
                              role="tab"
                              aria-selected={subCatRankBy === 'points'}
                              onClick={() => setSubCatRankBy('points')}
                              className={`relative px-3 py-1.5 rounded-full text-xs flex items-center gap-1.5 cursor-pointer transition-colors select-none outline-none ${
                                subCatRankBy === 'points' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                              }`}
                              title="Rank and chart by KPI Points"
                            >
                              {subCatRankBy === 'points' && (
                                <PillMotion
                                  layoutId={SHARED_LAYOUT_IDS.KPI_SUBCAT_RANK_PILL}
                                  aria-hidden
                                  transition={SPRING_TAB_PILL}
                                  className={CAPSULE_PILL_CLS}
                                />
                              )}
                              <Award className="w-3.5 h-3.5 relative z-10 text-amber-500" />
                              <span className="relative z-10">By Points</span>
                            </button>
                            <button
                              type="button"
                              role="tab"
                              aria-selected={subCatRankBy === 'tasks'}
                              onClick={() => setSubCatRankBy('tasks')}
                              className={`relative px-3 py-1.5 rounded-full text-xs flex items-center gap-1.5 cursor-pointer transition-colors select-none outline-none ${
                                subCatRankBy === 'tasks' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                              }`}
                              title="Rank and chart by Task Count"
                            >
                              {subCatRankBy === 'tasks' && (
                                <PillMotion
                                  layoutId={SHARED_LAYOUT_IDS.KPI_SUBCAT_RANK_PILL}
                                  aria-hidden
                                  transition={SPRING_TAB_PILL}
                                  className={CAPSULE_PILL_CLS}
                                />
                              )}
                              <CheckSquare className="w-3.5 h-3.5 relative z-10 text-emerald-600" />
                              <span className="relative z-10">Task Count</span>
                            </button>
                          </div>

                          {/* View Mode Switcher */}
                          <div className={CAPSULE_TRACK_CLS} role="tablist" aria-label="View mode">
                            <button
                              type="button"
                              role="tab"
                              aria-selected={subCatViewMode === 'graph'}
                              onClick={() => setSubCatViewMode('graph')}
                              className={`relative px-3 py-1.5 rounded-full text-xs flex items-center gap-1.5 cursor-pointer transition-colors select-none outline-none ${
                                subCatViewMode === 'graph' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                              }`}
                              title="Sorted Horizontal Bar Graph"
                            >
                              {subCatViewMode === 'graph' && (
                                <PillMotion
                                  layoutId={SHARED_LAYOUT_IDS.KPI_SUBCAT_VIEW_PILL}
                                  aria-hidden
                                  transition={SPRING_TAB_PILL}
                                  className={CAPSULE_PILL_CLS}
                                />
                              )}
                              <BarChart3 className="w-3.5 h-3.5 relative z-10 text-sky-600" />
                              <span className="hidden sm:inline relative z-10">Graph</span>
                            </button>
                            <button
                              type="button"
                              role="tab"
                              aria-selected={subCatViewMode === 'table'}
                              onClick={() => setSubCatViewMode('table')}
                              className={`relative px-3 py-1.5 rounded-full text-xs flex items-center gap-1.5 cursor-pointer transition-colors select-none outline-none ${
                                subCatViewMode === 'table' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                              }`}
                              title="Detailed Table View"
                            >
                              {subCatViewMode === 'table' && (
                                <PillMotion
                                  layoutId={SHARED_LAYOUT_IDS.KPI_SUBCAT_VIEW_PILL}
                                  aria-hidden
                                  transition={SPRING_TAB_PILL}
                                  className={CAPSULE_PILL_CLS}
                                />
                              )}
                              <List className="w-3.5 h-3.5 relative z-10 text-emerald-600" />
                              <span className="hidden sm:inline relative z-10">Table</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Second Row: Category Pills + Search Filter */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2 border-t border-slate-200/60">
                        {/* Segmented Category Filter Tabs (29 Nov 2026: own component, the tapped tab lights up at once) */}
                        <SubCatCategoryTabs
                          value={categoryFilter}
                          onChange={handleCategoryChange}
                          items={([
                            { id: 'ALL' as const, label: 'All', catStyle: null, count: subCategoryBreakdown.length },
                            ...(['KHQR', 'Sound Box', 'Credit Card', 'POS Terminal', 'Merchant Visit', 'Booth Event', 'Back Office'] as KpiViewCategory[]).map((cat) => {
                              const pool = cat === 'Back Office' ? rawSubCategoryBreakdown : subCategoryBreakdown;
                              return {
                                id: cat,
                                label: cat,
                                catStyle: CAT_COLORS[cat],
                                count: subCatActiveOnly
                                  ? pool.filter((sc) => sc.category === cat && (sc.points > 0 || sc.count > 0)).length
                                  : pool.filter((sc) => sc.category === cat).length,
                              };
                            }),
                          ])}
                        />

                        {/* Search Input */}
                        <div className="relative w-full sm:w-72 md:w-80 lg:w-96 shrink-0">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={subCatSearch}
                            onChange={(e) => setSubCatSearch(e.target.value)}
                            placeholder="Filter tasks (e.g. roll, swap)..."
                            className="w-full pl-10 pr-9 py-2.5 text-[13px] sm:text-sm rounded-xl border border-slate-200 bg-white shadow-2xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-500/20 transition-all"
                          />
                          {subCatSearch && (
                            <button
                              type="button"
                              onClick={() => setSubCatSearch('')}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                              title="Clear search"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Content: Empty State, Cards, or Table */}
                    {displayedSubCategories.length === 0 ? (
                      <div className="p-8 text-center bg-white">
                        <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-2">
                          <Search className="w-5 h-5" />
                        </div>
                        <p className="text-sm font-semibold text-slate-700">No sub-category tasks found</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          No tasks match your active filters {subCatActiveOnly ? '(0-pt standby rules are currently hidden)' : ''}.
                        </p>
                        <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
                          {subCatSearch && (
                            <button
                              type="button"
                              onClick={() => setSubCatSearch('')}
                              className="px-3 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
                            >
                              Clear search query
                            </button>
                          )}
                          {categoryFilter !== 'ALL' && (
                            <button
                              type="button"
                              onClick={() => handleCategoryChange('ALL')}
                              className="px-3 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
                            >
                              Show all categories
                            </button>
                          )}
                          {subCatActiveOnly && (
                            <button
                              type="button"
                              onClick={() => setSubCatActiveOnly(false)}
                              className="px-3 py-1 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 transition cursor-pointer"
                            >
                              Show all {totalInSelectedCategory} rules
                            </button>
                          )}
                        </div>
                      </div>
                    ) : subCatViewMode === 'graph' ? (
                      (() => {
                        const isTaskRank = subCatRankBy === 'tasks';
                        const metricValOf = (item: typeof displayedSubCategories[number]) =>
                          isTaskRank ? taskVol(item) : item.points;
                        const maxMetricVal = displayedSubCategories.reduce(
                          (m, item) => Math.max(m, metricValOf(item)),
                          0
                        );
                        const metricDenom = isTaskRank ? totals.totalTasks : totals.totalPoints;
                        const activeItem =
                          (hoveredSubCatCode
                            ? displayedSubCategories.find((item) => item.code === hoveredSubCatCode)
                            : null) ?? displayedSubCategories[0];
                        const activeRank = activeItem
                          ? displayedSubCategories.findIndex((item) => item.code === activeItem.code) + 1
                          : 0;
                        const activeMetricVal = activeItem ? metricValOf(activeItem) : 0;
                        const activePct = metricDenom > 0 ? (activeMetricVal / metricDenom) * 100 : 0;
                        const activePctDisplay = formatSubCatSharePct(activePct);
                        const fmtAxisTick = (val: number) => {
                          if (val <= 0) return '0';
                          if (val >= 1000) {
                            return `${(val / 1000).toFixed(val >= 10000 || val % 1000 === 0 ? 0 : 1)}k`;
                          }
                          return isTaskRank ? fmtInt(Math.round(val)) : fmtPts(val);
                        };
                        const scaleTicks = maxMetricVal > 0 ? [0, 0.25, 0.5, 0.75, 1] : [0];

                        return (
                          <div className="p-3.5 sm:p-5 bg-slate-50/50">
                            <div
                              data-testid="subcat-horizontal-graph"
                              className="rounded-xl border border-slate-200/85 bg-white px-3.5 py-4 sm:px-5 sm:py-5 shadow-2xs"
                            >
                              {/* Legend + Live Task Inspector */}
                              <div className="mb-4 pb-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
                                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                                    <span className="w-3 h-2.5 rounded-r-[3px] bg-[#0284c7] inline-block" />
                                    Top Contributor
                                  </span>
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3 h-2.5 rounded-r-[3px] bg-[#94a3b8] inline-block" />
                                    {isTaskRank ? 'Sorted by Task Count (High → Low)' : 'Sorted High → Low'}
                                  </span>
                                </div>
                                {activeItem && (() => {
                                  const activeStyle = CAT_COLORS[activeItem.category];
                                  const ActiveIcon = activeStyle.Icon;
                                  const activeIsBo = isHoTaskCode(activeItem.code);
                                  return (
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1 text-slate-600 tabular-nums">
                                      <span className="font-bold text-slate-800">{activeRank}.</span>
                                      <span className={`inline-flex items-center px-1.5 py-0.2 rounded border text-[10px] font-semibold ${
                                        activeIsBo ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-sky-50 text-[#1e5b88] border-sky-200/80'
                                      }`}>
                                        {activeIsBo ? 'Back Office' : 'Field Staff'}
                                      </span>
                                      <span className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border text-[10px] font-semibold ${activeStyle.badge}`}>
                                        <ActiveIcon className="w-2.5 h-2.5 shrink-0" />
                                        {activeItem.category}
                                      </span>
                                      <span className="font-semibold text-slate-800 max-w-[180px] sm:max-w-[240px] truncate">
                                        {activeItem.label}
                                      </span>
                                      <span className="text-slate-400">·</span>
                                      <span>
                                        <span className="font-semibold text-slate-700">{fmtInt(activeItem.count)}</span> {activeItem.unit} × {activeItem.unitPts} pt
                                      </span>
                                      <span className="text-slate-400">=</span>
                                      {isTaskRank ? (
                                        <>
                                          <span className="font-bold text-slate-900">
                                            {fmtInt(activeMetricVal)} tasks
                                          </span>
                                          <span className="text-slate-400">
                                            ({activePctDisplay} · {fmtPts(activeItem.points)} pts)
                                          </span>
                                        </>
                                      ) : (
                                        <>
                                          <span className="font-bold text-slate-900">
                                            {fmtPts(activeItem.points)} pts
                                          </span>
                                          <span className="text-slate-400">({activePctDisplay})</span>
                                        </>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>

                              {/* Sorted Horizontal Bars + Crisp Vertical Y-Axis Spine */}
                              <div className="relative flex flex-col">
                                {/* Vertical Y-axis spine + dashed X-axis gridlines aligned to bar scale */}
                                <div className="pointer-events-none absolute inset-0 flex">
                                  <div className="w-[180px] sm:w-[330px] md:w-[400px] lg:w-[460px] shrink-0" />
                                  <div className="flex-1 min-w-0 relative mr-[76px] sm:mr-[136px]">
                                    <div className="absolute inset-y-0 left-0 border-l-2 border-slate-400/85 z-10" />
                                    {scaleTicks.slice(1).map((tick) => (
                                      <div
                                        key={tick}
                                        className={`absolute inset-y-0 border-l border-dashed border-slate-200/85 ${
                                          tick > 0 && tick < 1 ? 'hidden sm:block' : ''
                                        }`}
                                        style={{ left: `${tick * 100}%` }}
                                      />
                                    ))}
                                  </div>
                                </div>

                                <div className="relative z-10 py-1.5 space-y-1.5" role="list" aria-label="Sorted sub-category tasks bar graph">
                                  {displayedSubCategories.map((sc, i) => {
                                    const metricVal = metricValOf(sc);
                                    const pct = metricDenom > 0 ? (metricVal / metricDenom) * 100 : 0;
                                    const pctDisplay = formatSubCatSharePct(pct);
                                    const barPct = maxMetricVal > 0 ? (metricVal / maxMetricVal) * 100 : 0;
                                    const catStyle = CAT_COLORS[sc.category];
                                    const isBoTask = isHoTaskCode(sc.code);
                                    const isBonusOnly = isTaskRank && isPointsOnlyBonusRule(sc.code) && sc.code !== 'KHQR_PRINT_LAMINATE';
                                    const isZero = metricVal === 0;
                                    const isTop = i === 0 && !isZero;
                                    const isHovered = hoveredSubCatCode === sc.code;
                                    const isHighlighted = !isZero && (isHovered || (isTop && !hoveredSubCatCode));

                                    return (
                                      <div
                                        key={sc.code}
                                        tabIndex={0}
                                        role="listitem"
                                        aria-label={`${i + 1} ${sc.label}, ${sc.category}, ${fmtInt(sc.count)} ${sc.unit}, ${
                                          isTaskRank
                                            ? `${fmtInt(metricVal)} tasks (${pctDisplay} task share)`
                                            : `${fmtPts(sc.points)} points (${pctDisplay} point share)`
                                        }`}
                                        title={`${sc.label} (${sc.category}) — ${fmtInt(sc.count)} ${sc.unit} × ${sc.unitPts} pt = ${fmtPts(sc.points)} pts${
                                          isBonusOnly ? ' (bonus multiplier — not counted as separate task)' : ''
                                        }`}
                                        onMouseEnter={() => setHoveredSubCatCode(sc.code)}
                                        onMouseLeave={() =>
                                          setHoveredSubCatCode((cur) => (cur === sc.code ? null : cur))
                                        }
                                        onFocus={() => setHoveredSubCatCode(sc.code)}
                                        onBlur={() =>
                                          setHoveredSubCatCode((cur) => (cur === sc.code ? null : cur))
                                        }
                                        className="group flex items-center rounded-md py-0.5 transition-colors hover:bg-sky-50/45 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                                      >
                                        {/* Y-Axis Label (Aligned rank + dot + Field Staff / Back Office tag + full wrapped task name) */}
                                        <div className="w-[180px] sm:w-[330px] md:w-[400px] lg:w-[460px] shrink-0 pl-1 sm:pl-1.5 pr-2.5 sm:pr-3.5 flex items-center gap-1.5 sm:gap-2 min-w-0">
                                          <span
                                            className={`hidden sm:inline-block w-5 text-right text-[11px] font-mono tabular-nums shrink-0 ${
                                              isTop
                                                ? 'font-bold text-sky-600'
                                                : isZero
                                                ? 'text-slate-300'
                                                : 'text-slate-400'
                                            }`}
                                          >
                                            {i + 1}
                                          </span>
                                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${catStyle.dot} ${isZero ? 'opacity-40' : ''}`} />
                                          <span
                                            className={`hidden sm:inline-flex items-center justify-center w-[66px] py-0.5 rounded text-[9.5px] font-semibold border whitespace-nowrap shrink-0 ${
                                              isBoTask
                                                ? 'bg-slate-100 text-slate-600 border-slate-200'
                                                : 'bg-sky-50 text-[#1e5b88] border-sky-200/80'
                                            } ${isZero ? 'opacity-65' : ''}`}
                                          >
                                            {isBoTask ? 'Back Office' : 'Field Staff'}
                                          </span>
                                          <span
                                            className={`flex-1 min-w-0 text-left text-[11.5px] sm:text-[12.5px] leading-snug break-words transition-colors ${
                                              isZero
                                                ? 'text-slate-400 font-normal'
                                                : isHighlighted
                                                ? 'font-semibold text-slate-900'
                                                : 'font-medium text-slate-600 group-hover:text-slate-900'
                                            }`}
                                          >
                                            {sc.label}
                                          </span>
                                        </div>

                                        {/* Plot Track + Flush Horizontal Bar + Inline Readout */}
                                        <div className="flex-1 min-w-0 pr-[76px] sm:pr-[136px]">
                                          <div className="relative h-6 sm:h-[26px] flex items-center">
                                            <div
                                              className={`h-full rounded-r-[4px] transition-all duration-300 shrink-0 ${
                                                isZero
                                                  ? 'bg-slate-200/90'
                                                  : isHovered
                                                  ? 'bg-[#0284c7] shadow-[0_1px_4px_rgba(2,132,199,0.28)]'
                                                  : isTop
                                                  ? hoveredSubCatCode
                                                    ? 'bg-[#0284c7]/70'
                                                    : 'bg-[#0284c7]'
                                                  : 'bg-[#94a3b8] group-hover:bg-[#0284c7]'
                                              }`}
                                              style={{
                                                width: isZero ? '3px' : `${Math.max(1.2, barPct)}%`,
                                              }}
                                            />
                                            <div className="ml-2 sm:ml-2.5 shrink-0 whitespace-nowrap tabular-nums text-[11px] sm:text-[11.5px] leading-none flex items-center gap-1.5">
                                              <span
                                                className={
                                                  isZero
                                                    ? 'text-slate-400 font-normal'
                                                    : isHighlighted
                                                    ? 'font-bold text-slate-900'
                                                    : 'font-semibold text-slate-700'
                                                }
                                              >
                                                {isTaskRank ? fmtInt(metricVal) : fmtPts(sc.points)}
                                                <span className="hidden sm:inline font-normal text-slate-400">
                                                  {isTaskRank ? ' tasks' : ' pts'}
                                                </span>
                                              </span>
                                              {!isZero ? (
                                                <span className="text-[10px] font-medium text-slate-400">
                                                  {pctDisplay}
                                                </span>
                                              ) : isBonusOnly && sc.count > 0 ? (
                                                <span className="hidden sm:inline text-[10px] font-normal text-slate-400">
                                                  (bonus)
                                                </span>
                                              ) : null}
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* X-Axis Metric Scale */}
                              <div className="mt-1 flex items-start">
                                <div className="w-[180px] sm:w-[330px] md:w-[400px] lg:w-[460px] shrink-0 pr-2.5 sm:pr-3.5 pt-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                  {isTaskRank ? 'Tasks' : 'Points'}
                                </div>
                                <div className="flex-1 min-w-0 pr-[76px] sm:pr-[136px]">
                                  <div className="relative h-5 border-t border-slate-200/80">
                                    {scaleTicks.map((tick) => (
                                      <span
                                        key={tick}
                                        className={`absolute top-1.5 text-[10px] font-medium text-slate-400 tabular-nums whitespace-nowrap ${
                                          tick === 0
                                            ? 'left-0'
                                            : tick === 1
                                            ? 'right-0'
                                            : 'hidden sm:inline -translate-x-1/2'
                                        }`}
                                        style={tick > 0 && tick < 1 ? { left: `${tick * 100}%` } : undefined}
                                      >
                                        {fmtAxisTick(maxMetricVal * tick)}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()
                    ) : (() => {
                      return (
                        <div className="overflow-x-auto bg-white">
                          <table className="w-full text-left text-[13px] text-slate-700">
                            <thead className="bg-slate-50/90 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                              <tr>
                                <th className="py-2.5 px-2.5 w-10 text-center">#</th>
                                <th className="py-2.5 px-2.5 whitespace-nowrap">Sub-Category Task</th>
                                <th className="py-2.5 px-2.5 whitespace-nowrap">Category</th>
                                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Recorded Volume</th>
                                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Weight</th>
                                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">
                                  Task Count{subCatRankBy === 'tasks' ? ' ↓' : ''}
                                </th>
                                <th className="py-2.5 px-2.5 text-right w-32 whitespace-nowrap">Task Share</th>
                                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">
                                  Total Points{subCatRankBy === 'points' ? ' ↓' : ''}
                                </th>
                                <th className="py-2.5 px-2.5 text-right w-32 whitespace-nowrap">Point Share</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {displayedSubCategories.map((sc, i) => {
                                const pct = totals.totalPoints > 0 ? (sc.points / totals.totalPoints) * 100 : 0;
                                const pctDisplay = formatSubCatSharePct(pct);
                                const isPointsOnlyRule = isPointsOnlyBonusRule(sc.code) && sc.code !== 'KHQR_PRINT_LAMINATE';
                                const taskCount = sc.code === 'KHQR_PRINT_LAMINATE' ? printLamTasks : isPointsOnlyRule ? null : sc.count;
                                const taskPct =
                                  taskCount !== null && totals.totalTasks > 0
                                    ? (taskCount / totals.totalTasks) * 100
                                    : 0;
                                const taskPctDisplay = formatSubCatSharePct(taskPct);
                                const catStyle = CAT_COLORS[sc.category];
                                const isZero = sc.points === 0 && sc.count === 0;

                                return (
                                  <tr key={sc.code} className={`hover:bg-slate-50/80 transition-colors ${isZero ? 'opacity-50' : ''}`}>
                                    <td className="py-3 px-2.5 text-center font-mono text-[13px] text-slate-400 tabular-nums whitespace-nowrap">
                                      {i + 1}
                                    </td>
                                    <td className="py-3 px-2.5 font-semibold text-slate-900 max-w-[440px]">
                                      <div className="flex items-start gap-2">
                                        <span
                                          className={`inline-flex items-center justify-center w-[68px] py-0.5 rounded-md text-[10px] font-semibold border shrink-0 mt-0.5 ${
                                            isHoTaskCode(sc.code)
                                              ? 'bg-slate-100 text-slate-600 border-slate-200'
                                              : 'bg-sky-50 text-[#1e5b88] border-sky-200/80'
                                          }`}
                                        >
                                          {isHoTaskCode(sc.code) ? 'Back Office' : 'Field Staff'}
                                        </span>
                                        <span className="leading-snug break-words">{sc.label}</span>
                                      </div>
                                    </td>
                                    <td className="py-3 px-2.5 text-slate-600 whitespace-nowrap">
                                      {sc.category}
                                    </td>
                                    <td className="py-3 px-2.5 text-right font-medium text-slate-700 tabular-nums whitespace-nowrap">
                                      {fmtInt(sc.count)} <span className="text-slate-400 font-normal">{sc.unit}</span>
                                    </td>
                                    <td className="py-3 px-2.5 text-right text-slate-600 tabular-nums whitespace-nowrap">
                                      {sc.unitPts} pt
                                    </td>
                                    <td
                                      className="py-3 px-2.5 text-right font-semibold text-slate-900 tabular-nums text-[13.5px] whitespace-nowrap"
                                      title={isPointsOnlyRule ? 'Points-only bonus multiplier (counted under primary KHQR tasks)' : undefined}
                                    >
                                      {taskCount !== null ? fmtInt(taskCount) : <span className="text-slate-400 font-normal">—</span>}
                                    </td>
                                    <td className="py-3 px-2.5 text-right tabular-nums whitespace-nowrap">
                                      {taskCount !== null ? (
                                        <div className="flex items-center justify-end gap-2">
                                          <span className="font-semibold text-slate-700 text-[13px] min-w-[36px] text-right">{taskPctDisplay}</span>
                                          <div className="w-16 bg-slate-100 rounded-full h-2.5 overflow-hidden shrink-0">
                                            <div
                                              className={`h-full rounded-full ${catStyle.bar}`}
                                              style={{ width: `${Math.min(100, Math.max(taskCount === 0 ? 0 : 6, taskPct))}%` }}
                                            />
                                          </div>
                                        </div>
                                      ) : (
                                        <span className="text-slate-400 font-normal">—</span>
                                      )}
                                    </td>
                                    <td className="py-3 px-2.5 text-right font-bold text-slate-900 tabular-nums text-[13.5px] whitespace-nowrap">
                                      {fmtPts(sc.points)} pts
                                    </td>
                                    <td className="py-3 px-2.5 text-right tabular-nums whitespace-nowrap">
                                      <div className="flex items-center justify-end gap-2">
                                        <span className="font-semibold text-slate-700 text-[13px] min-w-[36px] text-right">{pctDisplay}</span>
                                        <div className="w-16 bg-slate-100 rounded-full h-2.5 overflow-hidden shrink-0">
                                          <div
                                            className={`h-full rounded-full ${catStyle.bar}`}
                                            style={{ width: `${Math.min(100, Math.max(sc.points === 0 ? 0 : 6, pct))}%` }}
                                          />
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                            {displayedSubCategories.length > 0 && (() => {
                              const totalSharePct =
                                totals.totalPoints > 0 ? (displayedSubCategoryPoints / totals.totalPoints) * 100 : 0;
                              const totalShareDisplay = formatSubCatSharePct(totalSharePct);
                              const totalTaskSharePct =
                                totals.totalTasks > 0 ? (displayedSubCategoryTasks / totals.totalTasks) * 100 : 0;
                              const totalTaskShareDisplay = formatSubCatSharePct(totalTaskSharePct);
                              const hasBonusOnlyRules = displayedSubCategories.some((sc) =>
                                isPointsOnlyBonusRule(sc.code)
                              );

                              return (
                                <tfoot>
                                  <tr className="bg-slate-50/95 border-t-2 border-slate-300 text-[13px] font-semibold text-slate-800 whitespace-nowrap">
                                    <td colSpan={3} className="py-3 px-2.5 text-slate-900">
                                      Total
                                      <span className="ml-1.5 font-normal text-slate-500">
                                        ({displayedSubCategories.length} sub-categories)
                                      </span>
                                    </td>
                                    <td className="py-3 px-2.5 text-right text-slate-400 font-normal">—</td>
                                    <td className="py-3 px-2.5 text-right text-slate-400 font-normal">—</td>
                                    <td
                                      className="py-3 px-2.5 text-right font-bold text-slate-900 tabular-nums text-[13.5px] whitespace-nowrap"
                                      title={
                                        hasBonusOnlyRules
                                          ? 'Sum of KPI tasks across displayed sub-categories (excludes points-only bonus multipliers such as Print & Laminate / QR Materials)'
                                          : 'Sum of KPI tasks across displayed sub-categories'
                                      }
                                    >
                                      {fmtInt(displayedSubCategoryTasks)} tasks
                                    </td>
                                    <td className="py-3 px-2.5 text-right tabular-nums whitespace-nowrap">
                                      <div className="flex items-center justify-end gap-2">
                                        <span className="font-bold text-slate-800 text-[13px] min-w-[36px] text-right">{totalTaskShareDisplay}</span>
                                        <div className="w-16 bg-slate-200/70 rounded-full h-2.5 overflow-hidden shrink-0">
                                          <div
                                            className="h-full rounded-full bg-slate-700"
                                            style={{ width: `${Math.min(100, Math.max(displayedSubCategoryTasks > 0 ? 6 : 0, totalTaskSharePct))}%` }}
                                          />
                                        </div>
                                      </div>
                                    </td>
                                    <td className="py-3 px-2.5 text-right font-bold text-slate-900 tabular-nums text-[13.5px] whitespace-nowrap">
                                      {fmtPts(displayedSubCategoryPoints)} pts
                                    </td>
                                    <td className="py-3 px-2.5 text-right tabular-nums whitespace-nowrap">
                                      <div className="flex items-center justify-end gap-2">
                                        <span className="font-bold text-slate-800 text-[13px] min-w-[36px] text-right">{totalShareDisplay}</span>
                                        <div className="w-16 bg-slate-200/70 rounded-full h-2.5 overflow-hidden shrink-0">
                                          <div
                                            className="h-full rounded-full bg-slate-700"
                                            style={{ width: `${Math.min(100, Math.max(displayedSubCategoryPoints > 0 ? 6 : 0, totalSharePct))}%` }}
                                          />
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                </tfoot>
                              );
                            })()}
                          </table>
                        </div>
                      );
                    })()}

                    {/* Footer Summary Bar */}
                    <div className="bg-slate-50 px-4 py-2.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <div>
                        {subCatActiveOnly ? (
                          <span>
                            Showing <strong>{displayedSubCategories.length}</strong> active tasks ({fmtPts(displayedSubCategoryPoints)} pts).
                            {totalInSelectedCategory - activeSubCategoryCount > 0 && (
                              <span className="text-slate-400"> · {totalInSelectedCategory - activeSubCategoryCount} standby rules with 0 pts hidden</span>
                            )}
                          </span>
                        ) : (
                          <span>
                            Showing all <strong>{displayedSubCategories.length}</strong> rules ({fmtPts(displayedSubCategoryPoints)} pts).
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 font-medium">
                        <button
                          type="button"
                          onClick={() => setSubCatActiveOnly((v) => !v)}
                          className="text-sky-700 hover:text-sky-800 hover:underline cursor-pointer"
                        >
                          {subCatActiveOnly ? `Show all ${totalInSelectedCategory} rules` : `Show active tasks only (${activeSubCategoryCount})`}
                        </button>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </section>
  ), [printLamTasks, taskVol, activeSubCategoryCount, backOfficeSubCatCount, catCardOrder, categoryFilter, displayedSubCategories, displayedSubCategoryPoints, displayedSubCategoryTasks, draggingCat, handleCategoryChange, hoveredSubCatCode, isTaskMode, moveCatCard, rawSubCategoryBreakdown, showSubCategories, subCatActiveOnly, subCatIncludeBackOffice, subCatRankBy, subCatSearch, subCatViewMode, subCategoryBreakdown, totalInSelectedCategory, totals.ccPoints, totals.ccTasks, totals.khqrMaterials, totals.khqrPoints, totals.khqrTasks, totals.mvPoints, totals.mvTasks, totals.posPoints, totals.posTasks, totals.raw.ccPrimary, totals.raw.ccSupp, totals.raw.extra, totals.raw.khqrInstall, totals.raw.khqrReplace, totals.raw.posInstall, totals.raw.posMaint, totals.raw.posReplace, totals.raw.sbInstall, totals.raw.sbMaint, totals.sbPoints, totals.sbTasks, totals.totalPoints, totals.totalTasks]);

  // (3 Dec 2026, speed) drawn again only when what it shows changes
  const top10Section = useMemo(() => (
    <section
          className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden p-4 sm:p-5 space-y-4 silk-lift"
          style={{ '--silk-i': view === 'all' ? 6 : 4 } as React.CSSProperties}
          aria-label="Top 10 Institutional Leaderboard"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 border border-amber-100 flex items-center justify-center shrink-0">
                <Trophy className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Institutional Leaderboards</h3>
                <p className="text-[11.5px] text-slate-500 font-medium">
                  Top 10 institutional performers and branches ranked by {isTaskMode ? 'total task count' : 'KPI points'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Switch View by Staff or Branch */}
              <div className={`${CAPSULE_TRACK_CLS} text-xs shrink-0 whitespace-nowrap`} role="tablist" aria-label="Leaderboard mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={leaderboardMode === 'staff'}
                  onClick={() => startMatrixTransition(() => setLeaderboardMode('staff'))}
                  className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full cursor-pointer transition-colors ${
                    leaderboardMode === 'staff' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                  }`}
                >
                  {leaderboardMode === 'staff' && (
                    <PillMotion
                      layoutId="kpi-top10-mode-pill"
                      aria-hidden
                      transition={SPRING}
                      className={CAPSULE_PILL_CLS}
                    />
                  )}
                  <Users className="w-3.5 h-3.5 relative z-10 text-sky-600" aria-hidden />
                  <span className="relative z-10">Top 10 Staff</span>
                  <span className={`relative z-10 text-[10px] px-1.5 py-0.2 rounded-full font-figure tabular-nums transition-colors ${leaderboardMode === 'staff' ? CAPSULE_COUNT_ACTIVE_CLS : CAPSULE_COUNT_INACTIVE_CLS}`}>
                    {top10Data.staff.length}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={leaderboardMode === 'branch'}
                  onClick={() => startMatrixTransition(() => setLeaderboardMode('branch'))}
                  className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full cursor-pointer transition-colors ${
                    leaderboardMode === 'branch' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                  }`}
                >
                  {leaderboardMode === 'branch' && (
                    <PillMotion
                      layoutId="kpi-top10-mode-pill"
                      aria-hidden
                      transition={SPRING}
                      className={CAPSULE_PILL_CLS}
                    />
                  )}
                  <Building2 className="w-3.5 h-3.5 relative z-10 text-emerald-600" aria-hidden />
                  <span className="relative z-10">Top 10 Branches</span>
                  <span className={`relative z-10 text-[10px] px-1.5 py-0.2 rounded-full font-figure tabular-nums transition-colors ${leaderboardMode === 'branch' ? CAPSULE_COUNT_ACTIVE_CLS : CAPSULE_COUNT_INACTIVE_CLS}`}>
                    {top10Data.branches.length}
                  </span>
                </button>
              </div>

              {/* Month Selector Dropdown */}
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-slate-100 hover:bg-slate-200/70 px-2.5 py-1.5 shadow-2xs transition-colors">
                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden />
                <select
                  aria-label="Leaderboard month"
                  value={selectedTopMonth}
                  onChange={(e) => {
                    const v = e.target.value;
                    startMatrixTransition(() => setSelectedTopMonth(v));
                  }}
                  className="bg-transparent text-xs font-semibold text-slate-800 outline-none cursor-pointer pr-1"
                >
                  <option value="ALL">{activePeriodLabel}</option>
                  {donutMonthOptions.map((m) => (
                    <option key={m} value={m}>
                      {fmtMonth(m)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Unified Big Detailed Table */}
          <div className="rounded-2xl border border-slate-200/90 bg-white shadow-2xs overflow-hidden flex flex-col">
            <div className="bg-slate-50/90 border-b border-slate-200/90 px-4 h-[42px] flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider">
              <span className="inline-flex items-center gap-2 text-slate-900 font-bold">
                {leaderboardMode === 'staff' ? (
                  <>
                    <Users className="w-4 h-4 text-[#002F4A]" />
                    <span>Top 10 Individual Performers · {selectedTopMonth === 'ALL' ? activePeriodLabel : fmtMonth(selectedTopMonth)}</span>
                  </>
                ) : (
                  <>
                    <Building2 className="w-4 h-4 text-[#002F4A]" />
                    <span>Top 10 Branches · {selectedTopMonth === 'ALL' ? activePeriodLabel : fmtMonth(selectedTopMonth)}</span>
                  </>
                )}
              </span>
              <span className="text-slate-500 font-medium normal-case text-xs">
                {isTaskMode ? 'ranked by total task count' : 'ranked by total KPI points'}
              </span>
            </div>

            <div className="overflow-x-auto overflow-y-hidden w-full overscroll-x-contain">
              {(() => {
                const top10ChannelCols = [
                  { key: 'pos', label: 'POS Terminal' },
                  { key: 'sb', label: 'Sound Box' },
                  { key: 'khqr', label: 'KHQR' },
                  { key: 'cc', label: 'Credit Card' },
                  { key: 'mv', label: 'Merchant Visit' },
                  { key: 'booth', label: 'Booth Event' },
                ] as const;

                const renderMetricCell = (key: string, tasks: number, pts: number) => (
                  <td key={key} className="py-2.5 px-1.5 text-center tabular-nums whitespace-nowrap">
                    <TaskPtsCell tasks={tasks} pts={pts} mode={metricMode} align="center" signed={key === 'booth'} />
                  </td>
                );

                const colWidths = leaderboardMode === 'staff' ? TOP10_STAFF_COL_WIDTHS : TOP10_BRANCH_COL_WIDTHS;

                return (
                  <table className="top10-table w-full min-w-[1300px] table-fixed text-left border-separate border-spacing-0 text-[13px]">
                    <colgroup>
                      {colWidths.map((w, idx) => (
                        <col key={idx} style={{ width: w }} />
                      ))}
                    </colgroup>
                    <thead>
                      <tr className="navy-header-bar bg-[#002F4A] text-white text-[11px] font-semibold uppercase tracking-wide select-none">
                        <th className="text-center border-b border-white/20">No.</th>
                        {leaderboardMode === 'staff' ? (
                          <>
                            <th className="text-left border-b border-white/20">Staff Name</th>
                            <th className="text-center border-b border-white/20">Staff ID</th>
                            <th className="text-left border-b border-white/20">Branch Name</th>
                            <th className="text-center border-b border-white/20">Branch Code</th>
                          </>
                        ) : (
                          <>
                            <th className="text-left border-b border-white/20">Branch Name</th>
                            <th className="text-center border-b border-white/20">Branch Code</th>
                            <th className="text-center border-b border-white/20">Active Staff</th>
                          </>
                        )}
                        {top10ChannelCols.map(({ key, label }) => (
                          <th key={key} className="text-center border-b border-white/20 whitespace-nowrap">
                            {label}
                          </th>
                        ))}
                        <th className="text-center border-b border-white/20 whitespace-nowrap">Category Mix</th>
                        {leaderboardMode === 'branch' && (
                          <th className="text-center border-b border-white/20 whitespace-nowrap">Avg / Staff</th>
                        )}
                        <th className="text-center border-b border-white/20 whitespace-nowrap">{isTaskMode ? 'Total Pts' : 'Total Tasks'}</th>
                        <th className="text-center border-b border-white/20 whitespace-nowrap">{isTaskMode ? 'Total Tasks' : 'Total Pts'}</th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-100 text-[13px] text-slate-700">
                      {leaderboardMode === 'staff' ? (
                        top10Data.staff.length === 0 ? (
                          <tr>
                            <td colSpan={14} className="py-12 text-center text-xs text-slate-400">
                              No staff records in this period.
                            </td>
                          </tr>
                        ) : (
                          top10Data.staff.map((s, i) => (
                            <tr key={s.staffId} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-2.5 px-1.5 text-center">
                                <div className="flex justify-center items-center">
                                  <RankBadge rank={i + 1} />
                                </div>
                              </td>
                              <td className="py-2.5 px-1.5">
                                <span className="font-semibold text-slate-900 text-[13px] block truncate" title={s.staffName}>
                                  {s.staffName}
                                </span>
                              </td>
                              <td className="py-2.5 px-1.5 text-center">
                                <span className="font-mono text-xs text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200/80 tabular-nums whitespace-nowrap">
                                  {s.staffId || '—'}
                                </span>
                              </td>
                              <td className="py-2.5 px-1.5">
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-[13px] text-slate-800 font-medium truncate" title={cleanBranchName(s.branchName)}>
                                    {cleanBranchName(s.branchName)}
                                  </span>
                                </span>
                              </td>
                              <td className="py-2.5 px-1.5 text-center">
                                <span
                                  className="font-mono text-xs text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200/80 tabular-nums whitespace-nowrap"
                                  title={branchCodeLine(s.branchId, s.branchName)}
                                >
                                  {fmtBranchCode(s.branchId)}
                                </span>
                              </td>
                              {renderMetricCell('pos', s.posTasks, s.posPoints)}
                              {renderMetricCell('sb', s.sbTasks, s.sbPoints)}
                              {renderMetricCell('khqr', s.khqrTasks, s.khqrPoints)}
                              {renderMetricCell('cc', s.ccTasks, s.ccPoints)}
                              {renderMetricCell('mv', s.mvTasks, s.mvPoints)}
                              {renderMetricCell('booth', s.boothTasks, s.boothPoints)}
                              <td className="py-2.5 px-1.5">
                                <div className="flex justify-center items-center">
                                  <MiniMixBar
                                    pos={isTaskMode ? s.posTasks : s.posPoints}
                                    sb={isTaskMode ? s.sbTasks : s.sbPoints}
                                    khqr={isTaskMode ? s.khqrTasks : s.khqrPoints}
                                    cc={isTaskMode ? s.ccTasks : s.ccPoints}
                                    mv={isTaskMode ? s.mvTasks : s.mvPoints}
                                    booth={isTaskMode ? s.boothTasks : s.boothPoints}
                                    total={isTaskMode ? s.totalTasks : s.totalPoints}
                                  />
                                </div>
                              </td>
                              <td className="py-2.5 px-1.5 text-center tabular-nums text-slate-600 font-medium whitespace-nowrap">
                                {isTaskMode ? fmtPts(s.totalPoints) : fmtInt(s.totalTasks)}
                              </td>
                              <td className="py-2.5 px-1.5 text-center tabular-nums whitespace-nowrap">
                                <span className="font-bold text-[#002F4A] text-[13.5px]">
                                  {isTaskMode ? fmtInt(s.totalTasks) : fmtPts(s.totalPoints)}
                                </span>
                              </td>
                            </tr>
                          ))
                        )
                      ) : top10Data.branches.length === 0 ? (
                        <tr>
                          <td colSpan={14} className="py-12 text-center text-xs text-slate-400">
                            No branch records in this period.
                          </td>
                        </tr>
                      ) : (
                        top10Data.branches.map((b, i) => (
                          <tr key={b.branchId} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-2.5 px-1.5 text-center">
                              <div className="flex justify-center items-center">
                                <RankBadge rank={i + 1} />
                              </div>
                            </td>
                            <td className="py-2.5 px-1.5">
                              <span className="font-semibold text-slate-900 text-[13px] block truncate" title={cleanBranchName(b.branchName)}>
                                {cleanBranchName(b.branchName)}
                              </span>
                            </td>
                            <td className="py-2.5 px-1.5 text-center">
                              <span
                                className="font-mono text-xs text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200/80 tabular-nums whitespace-nowrap"
                                title={branchCodeLine(b.branchId, b.branchName)}
                              >
                                {fmtBranchCode(b.branchId)}
                              </span>
                            </td>
                            <td className="py-2.5 px-1.5 text-center">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-normal bg-slate-100 text-slate-600 border border-slate-200/80 tabular-nums whitespace-nowrap">
                                {b.staffCount} staff
                              </span>
                            </td>
                            {renderMetricCell('pos', b.posTasks, b.posPoints)}
                            {renderMetricCell('sb', b.sbTasks, b.sbPoints)}
                            {renderMetricCell('khqr', b.khqrTasks, b.khqrPoints)}
                            {renderMetricCell('cc', b.ccTasks, b.ccPoints)}
                            {renderMetricCell('mv', b.mvTasks, b.mvPoints)}
                            {renderMetricCell('booth', b.boothTasks, b.boothPoints)}
                            <td className="py-2.5 px-1.5">
                              <div className="flex justify-center items-center">
                                <MiniMixBar
                                  pos={isTaskMode ? b.posTasks : b.posPoints}
                                  sb={isTaskMode ? b.sbTasks : b.sbPoints}
                                  khqr={isTaskMode ? b.khqrTasks : b.khqrPoints}
                                  cc={isTaskMode ? b.ccTasks : b.ccPoints}
                                  mv={isTaskMode ? b.mvTasks : b.mvPoints}
                                  booth={isTaskMode ? b.boothTasks : b.boothPoints}
                                  total={isTaskMode ? b.totalTasks : b.totalPoints}
                                />
                              </div>
                            </td>
                            <td className="py-2.5 px-1.5 text-center tabular-nums whitespace-nowrap">
                              <TaskPtsCell tasks={b.tasksPerStaff} pts={b.ptsPerStaff} mode={metricMode} align="center" decimalTasks />
                            </td>
                            <td className="py-2.5 px-1.5 text-center tabular-nums text-slate-600 font-medium whitespace-nowrap">
                              {isTaskMode ? fmtPts(b.totalPoints) : fmtInt(b.totalTasks)}
                            </td>
                            <td className="py-2.5 px-1.5 text-center tabular-nums whitespace-nowrap">
                              <span className="font-bold text-[#002F4A] text-[13.5px]">
                                {isTaskMode ? fmtInt(b.totalTasks) : fmtPts(b.totalPoints)}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </div>
        </section>
  ), [activePeriodLabel, donutMonthOptions, isTaskMode, leaderboardMode, metricMode, selectedTopMonth, top10Data.branches, top10Data.staff, view]);

  // (3 Dec 2026, speed) drawn again only when what it shows changes
  const timelineSection = useMemo(() => (
    <section
          className="fr-table-frame bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden silk-lift"
          style={{ '--silk-i': view === 'all' ? 7 : 4 } as React.CSSProperties}
          aria-label="Overall Performance by Period"
        >
          <div className="px-5 py-3.5 border-b border-slate-200/90 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-sky-50 text-[#002F4A] border border-sky-100 flex items-center justify-center shrink-0 shadow-2xs">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900 leading-snug">Overall Performance Timeline</h3>
                </div>
                <p className="text-[11.5px] text-slate-500 font-medium">
                  {isTaskMode
                    ? 'Historical periodic trend of branch activity, staff deployment, and task volume'
                    : 'Historical periodic trend of branch activity, staff deployment, and point production'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {granularity === 'daily' && timeSeries.length > 10 && (
                <button
                  type="button"
                  onClick={() => setTimelineExpanded((v) => !v)}
                  aria-expanded={timelineExpanded}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border border-slate-200/90 bg-white text-[#002F4A] hover:bg-slate-50 shadow-2xs transition cursor-pointer"
                >
                  <span>{timelineExpanded ? 'Collapse (10d)' : `Expand (1 mo · ${Math.min(30, timeSeries.length)}d)`}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${timelineExpanded ? 'rotate-180' : ''}`} />
                </button>
              )}
              <div className={`${CAPSULE_TRACK_CLS} text-[11px]`} role="tablist" aria-label="Timeline granularity">
              {([
                { g: 'daily' as const, label: 'Daily', dot: 'bg-sky-500' },
                { g: 'weekly' as const, label: 'Weekly', dot: 'bg-emerald-500' },
                { g: 'monthly' as const, label: 'Monthly', dot: 'bg-[#004e75]' },
                { g: 'quarterly' as const, label: 'Quarterly', dot: 'bg-amber-500' },
              ]).map(({ g, label, dot }) => {
                const active = granularity === g;
                return (
                  <button
                    key={g}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => startMatrixTransition(() => setGranularity(g))}
                    className={`relative px-3 py-1 rounded-full cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                      active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                    }`}
                  >
                    {active && (
                      <PillMotion
                        layoutId="kpi-timeline-granularity-pill"
                        aria-hidden
                        transition={SPRING}
                        className={CAPSULE_PILL_CLS}
                      />
                    )}
                    <span className={`w-2 h-2 rounded-full relative z-10 shrink-0 ${dot}`} aria-hidden />
                    <span className="relative z-10">{label}</span>
                  </button>
                );
              })}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto overflow-y-hidden w-full overscroll-x-contain">
            <div className="min-w-[1140px] w-full">
              <div className="grid items-center gap-x-2 grid-cols-[minmax(88px,1fr)_minmax(60px,0.65fr)_minmax(50px,0.55fr)_minmax(96px,1.02fr)_minmax(92px,0.98fr)_minmax(86px,0.92fr)_minmax(94px,1fr)_minmax(102px,1.08fr)_minmax(90px,0.94fr)_minmax(86px,0.92fr)_minmax(82px,0.86fr)_minmax(88px,0.94fr)_minmax(58px,0.65fr)] glass-table-thead navy-header-bar bg-[#002F4A] text-white text-[11px] font-semibold normal-case tracking-normal px-3.5 py-2.5">
              <SortableHeader label="Period" sortKey="period" activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} />
              <SortableHeader label="Branches" sortKey="activeBranches" activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="Staff" sortKey="activeStaff" activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="POS Terminal" sortKey={isTaskMode ? 'posTasks' : 'posPoints'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="Sound Box" sortKey={isTaskMode ? 'sbTasks' : 'sbPoints'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="KHQR" sortKey={isTaskMode ? 'khqrTasks' : 'khqrPoints'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="Credit Card" sortKey={isTaskMode ? 'ccTasks' : 'ccPoints'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="Merchant Visit" sortKey={isTaskMode ? 'mvTasks' : 'mvPoints'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="Booth Event" sortKey={isTaskMode ? 'boothTasks' : 'boothPoints'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="Avg / Staff" sortKey={isTaskMode ? 'tasksPerStaff' : 'ptsPerStaff'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label={isTaskMode ? 'Total Pts' : 'Total Tasks'} sortKey={isTaskMode ? 'totalPoints' : 'totalTasks'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label={isTaskMode ? 'Total Tasks' : 'Total Pts'} sortKey={isTaskMode ? 'totalTasks' : 'totalPoints'} activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
              <SortableHeader label="Change" sortKey="growthPct" activeKey={timelineSortKey} dir={timelineSortDir} onSort={(k) => { setTimelineSortKey(k); setTimelineSortDir((d) => (timelineSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
            </div>
            <div className={`divide-y divide-slate-200/80 silk-rows table-quiet-body ${isMatrixPending || loadingOlderDays || (loading && data) || query !== deferredQuery ? 'is-loading' : ''}`}>
              {timeSeries.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">No historical records found.</div>
              ) : (
                (granularity === 'daily'
                  ? timeSeries.slice(0, timelineExpanded ? 30 : 10)
                  : timeSeries
                ).map((t) => (
                  <div
                    key={t.period}
                    className="grid items-center gap-x-2 grid-cols-[minmax(88px,1fr)_minmax(60px,0.65fr)_minmax(50px,0.55fr)_minmax(96px,1.02fr)_minmax(92px,0.98fr)_minmax(86px,0.92fr)_minmax(94px,1fr)_minmax(102px,1.08fr)_minmax(90px,0.94fr)_minmax(86px,0.92fr)_minmax(82px,0.86fr)_minmax(88px,0.94fr)_minmax(58px,0.65fr)] px-3.5 py-2.5 text-[13px] text-slate-700 hover:bg-slate-50/80 transition-colors"
                  >
                    <span className="font-normal text-slate-900 tabular-nums">{t.label}</span>
                    <span className="text-center tabular-nums font-normal text-slate-800">{fmtInt(t.activeBranches)}</span>
                    <span className="text-center tabular-nums font-normal text-slate-800">{fmtInt(t.activeStaff)}</span>
                    <span className="text-center tabular-nums"><TaskPtsCell tasks={t.posTasks} pts={t.posPoints} mode={metricMode} /></span>
                    <span className="text-center tabular-nums"><TaskPtsCell tasks={t.sbTasks} pts={t.sbPoints} mode={metricMode} /></span>
                    <span className="text-center tabular-nums"><TaskPtsCell tasks={t.khqrTasks} pts={t.khqrPoints} mode={metricMode} /></span>
                    <span className="text-center tabular-nums"><TaskPtsCell tasks={t.ccTasks} pts={t.ccPoints} mode={metricMode} /></span>
                    <span className="text-center tabular-nums"><TaskPtsCell tasks={t.mvTasks} pts={t.mvPoints} mode={metricMode} /></span>
                    <span className="text-center tabular-nums"><TaskPtsCell tasks={t.boothTasks} pts={t.boothPoints} mode={metricMode} signed /></span>
                    <span className="text-center tabular-nums">
                      <TaskPtsCell tasks={t.tasksPerStaff} pts={t.ptsPerStaff} mode={metricMode} decimalTasks />
                    </span>
                    <span className="text-center tabular-nums font-normal text-slate-800">
                      {isTaskMode ? fmtPts(t.totalPoints) : fmtInt(t.totalTasks)}
                    </span>
                    <span className="text-center tabular-nums font-figure font-normal text-[#002F4A]">
                      {isTaskMode ? fmtInt(t.totalTasks) : fmtPts(t.totalPoints)}
                    </span>
                    <span className="text-center tabular-nums">
                      {t.growthPct === null ? (
                        <span className="text-xs text-slate-400 font-light">—</span>
                      ) : (
                        <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${t.growthPct >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {t.growthPct >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                          {t.growthPct > 0 ? `+${t.growthPct}%` : `${t.growthPct}%`}
                        </span>
                      )}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
          </div>
          {granularity === 'daily' && timeSeries.length > 10 && (
            <div className="px-5 py-2.5 border-t border-slate-200/80 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 font-medium">
                Showing <strong className="text-slate-800">{timelineExpanded ? Math.min(30, timeSeries.length) : Math.min(10, timeSeries.length)}</strong> of{' '}
                <strong className="text-slate-800">{Math.min(30, timeSeries.length)}</strong> days
                <span className="text-slate-400"> · min 10 days, max 1 month (30 days)</span>
              </span>
              <button
                type="button"
                onClick={() => setTimelineExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold text-[#002F4A] hover:bg-white border border-slate-200/90 bg-white/80 shadow-2xs transition cursor-pointer"
              >
                <span>{timelineExpanded ? 'Collapse to 10 Days' : `Expand to 1 Month (${Math.min(30, timeSeries.length)} Days)`}</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${timelineExpanded ? 'rotate-180' : ''}`} />
              </button>
            </div>
          )}
        </section>
  ), [data, deferredQuery, granularity, isMatrixPending, isTaskMode, loading, loadingOlderDays, metricMode, query, timeSeries, timelineExpanded, timelineSortDir, timelineSortKey, view]);

  // (3 Dec 2026, speed) drawn again only when what it shows changes
  const tableSection = useMemo(() => (
    <section
          className="fr-table-frame bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden relative silk-lift"
          style={{ '--silk-i': view === 'all' ? 7 : 4 } as React.CSSProperties}
          aria-label="KPI Performance Table"
        >

          {/* Section 7 Header Bar */}
          <div className="px-5 py-3.5 border-b border-slate-200/90 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#002F4A] text-white flex items-center justify-center shrink-0 shadow-2xs">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 leading-snug">Branch &amp; Staff Performance Matrix</h3>
                <p className="text-[11.5px] text-slate-500 font-medium">Rankings, points, targets, monthly &amp; daily activity</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 max-w-full ml-auto">
              <div className="overflow-x-auto no-scrollbar max-w-full py-0.5">
                <InstantPillTabs
                  value={matrixTabValue}
                  onChange={handleTableModeChange}
                  items={matrixTabItems}
                  ariaLabel="Matrix mode"
                  trackCls={`${CAPSULE_TRACK_CLS} text-[11px] shrink-0 whitespace-nowrap`}
                  btnCls="group relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full cursor-pointer transition-colors"
                  layoutId="kpi-table-mode-pill"
                  transition={SPRING}
                />
              </div>

              <ExportCsvButton
                onExport={
                  tableMode === 'staff'
                    ? staffSubView === 'daily'
                      ? exportDailyStaffCsv
                      : staffSubView === 'monthly'
                      ? exportMonthlyCsv
                      : exportStaffCsv
                    : branchSubView === 'daily'
                    ? exportDailyBranchCsv
                    : branchSubView === 'monthly'
                    ? exportMonthlyCsv
                    : exportBranchCsv
                }
                toast={triggerToast}
                title={`Export ${
                  tableMode === 'staff'
                    ? staffSubView === 'daily'
                      ? `Daily Tasks Matrix (${fmtMonth(dailyMatrixMonth)}) by Staff`
                      : staffSubView === 'monthly'
                      ? 'Monthly KPI Matrix by Staff'
                      : 'KPI Performance by Staff'
                    : branchSubView === 'daily'
                    ? `Daily Tasks Matrix (${fmtMonth(dailyMatrixMonth)}) by Branch`
                    : branchSubView === 'monthly'
                    ? 'Monthly KPI Matrix by Branch'
                    : 'KPI Performance by Branch'
                } to CSV`}
              />
            </div>
          </div>

          {/* Sub-bar with Date picker / Work days badge or Target info */}
          <div className="px-5 py-2.5 bg-slate-50/40 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            {(tableMode === 'branch' && branchSubView === 'daily') || (tableMode === 'staff' && staffSubView === 'daily') ? (
              <div className="flex flex-wrap items-center gap-2.5 w-full justify-between">
                <div className="inline-flex items-center gap-0.5 bg-slate-100 rounded-lg p-0.5 border border-slate-200/90 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => stepDailyMonth(-1)}
                    title="Previous Month"
                    className="p-1 rounded hover:bg-white text-slate-700 transition cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <select
                    aria-label="Daily table month"
                    value={dailyMatrixMonth}
                    onChange={(e) => { const v = e.target.value; startMatrixTransition(() => setDailyMatrixMonth(v)); }}
                    className="bg-transparent text-xs font-normal text-slate-800 outline-none px-1.5 py-0.5 cursor-pointer"
                  >
                    {availableMonths.map((m) => (
                      <option key={m} value={m}>
                        {fmtMonth(m)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => stepDailyMonth(1)}
                    title="Next Month"
                    className="p-1 rounded hover:bg-white text-slate-700 transition cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="text-xs font-medium text-slate-600 flex flex-wrap items-center gap-2">
                  <span>Work Days: <strong className="text-slate-800 font-semibold">{monthWorkDaysSummary.workDays} days</strong> ({monthWorkDaysSummary.daysInMonth}d total − {monthWorkDaysSummary.weekendDays} weekend − {monthWorkDaysSummary.weekdayHolidays} Cambodian hol.)</span>
                  <span className="text-slate-300">·</span>
                  <span>{isTaskMode ? 'Month Tasks' : 'Month Points'}: <strong className="text-slate-800 font-semibold">{fmtDay(tableMode === 'staff' ? matrixStaffDayTotals.allGrandTotal : matrixDayTotals.allGrandTotal)} {dayUnit}</strong></span>
                  <span className="text-slate-300">·</span>
                  <span>Daily Avg: <strong className="text-slate-800 font-semibold">{tableMode === 'staff' ? matrixStaffDayTotals.avgDailyTotal : matrixDayTotals.avgDailyTotal} {dayUnit}/day</strong></span>
                  {loadingOlderDays && (
                    <span className="inline-flex items-center gap-1 text-slate-500" role="status" data-testid="older-days-loading">
                      <Loader2 className="w-3 h-3 animate-spin" /> Loading this month's days…
                    </span>
                  )}
                  {olderDaysError && needsOlderDays && !olderCovered && (
                    <span className="text-rose-600" role="alert">This month's days could not be loaded. {olderDaysError}</span>
                  )}
                  <span className="ml-1">{tableTaskFilterEl}</span>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between w-full text-xs font-medium text-slate-600 gap-2">
                {(tableMode === 'branch' && branchSubView === 'monthly') || (tableMode === 'staff' && staffSubView === 'monthly') ? (
                  <div
                    className="flex flex-wrap items-center gap-2 text-slate-600"
                    title="Weekends (Sat/Sun) and Cambodian public holidays are not counted as target work days; tasks done on them still count toward KPI"
                  >
                    <div className="inline-flex items-center gap-0.5 bg-slate-100 rounded-lg p-0.5 border border-slate-200/90 shadow-2xs">
                      <button
                        type="button"
                        onClick={() => stepMatrixYear(-1)}
                        disabled={availableMatrixYears.indexOf(monthlyMatrixYear) <= 0}
                        title="Previous Year"
                        aria-label="Previous Year"
                        className="p-1 rounded hover:bg-white text-slate-700 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <select
                        aria-label="Select KPI year"
                        value={monthlyMatrixYear}
                        onChange={(e) => { const v = e.target.value; startMatrixTransition(() => setMonthlyMatrixYear(v)); }}
                        className="bg-transparent text-xs font-semibold text-slate-800 outline-none px-1.5 py-0.5 cursor-pointer tabular-nums"
                      >
                        {availableMatrixYears.map((yr) => (
                          <option key={yr} value={yr}>
                            {yr}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => stepMatrixYear(1)}
                        disabled={availableMatrixYears.indexOf(monthlyMatrixYear) >= availableMatrixYears.length - 1}
                        title="Next Year"
                        aria-label="Next Year"
                        className="p-1 rounded hover:bg-white text-slate-700 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <span>
                      <strong className="font-semibold text-slate-800 tabular-nums">{sortedMonthlyRows.length}</strong>{' '}
                      {tableMode === 'branch' ? 'branches' : 'staff'}
                      {statusFilter !== 'ALL' && (
                        <span className="text-slate-400 font-normal"> of {activeMonthlyBaseRows.length}</span>
                      )}
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span>
                        Jan – Dec {monthlyMatrixYear}
                        {trackedMatrixMonthCount < 12 && (
                          <span className="text-slate-400 font-normal"> ({trackedMatrixMonthCount} tracked)</span>
                        )}
                      </span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      Target{' '}
                      <strong className="font-semibold text-slate-800 tabular-nums">
                        {fmtPts((monthlyMatrixMeta.filter((m) => m.isTrackedElapsed).slice(-1)[0] ?? monthlyMatrixMeta[monthlyMatrixMeta.length - 1])?.staffTarget ?? activeTargets.staff)}
                      </strong>{' '}
                      {isTaskMode ? 'tasks' : 'pts'}/staff{tableMode === 'branch' ? ' × active officers' : '/mo'}
                    </span>
                  </div>
                ) : (
                <span
                  className="text-slate-600"
                  title="Weekends (Sat/Sun) and Cambodian public holidays are not counted as target work days; tasks done on them still count toward KPI"
                >
                  {tableMode === 'branch' ? (
                    <>
                      <strong className="font-semibold text-slate-800 tabular-nums">{statusFilteredBranches.length}</strong> branches
                      {(statusFilter !== 'ALL' || taskFilter !== 'ALL') && (
                        <span className="text-slate-400 font-normal"> of {filteredBranches.length}</span>
                      )}
                      <span className="mx-1.5 text-slate-300">·</span>
                      {headerTargetEl}{' '}× active officers
                    </>
                  ) : (
                    <>
                      <strong className="font-semibold text-slate-800 tabular-nums">{statusFilteredStaff.length}</strong> staff
                      {(statusFilter !== 'ALL' || taskFilter !== 'ALL') && (
                        <span className="text-slate-400 font-normal"> of {filteredStaff.length}</span>
                      )}
                      <span className="mx-1.5 text-slate-300">·</span>
                      {headerTargetEl}
                    </>
                  )}
                </span>
                )}
                <div className="flex flex-wrap items-center gap-2.5">
                  {tableTaskFilterEl}
                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 font-medium">Status:</span>
                    <InstantSelect
                      aria-label="Filter by performance status"
                      value={statusFilter}
                      onChange={handleStatusFilterChange}
                      className={(v) => `text-xs rounded-xl border px-2.5 py-1 cursor-pointer font-medium outline-none transition ${
                        v !== 'ALL'
                          ? 'border-[#004e75]/40 bg-sky-50/90 text-[#002F4A]'
                          : 'border-slate-200/90 bg-white hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <option value="ALL">All Statuses ({matrixStatusCounts.ALL})</option>
                      <option value="Outstanding">Outstanding ({matrixStatusCounts.Outstanding})</option>
                      <option value="Meet Target">Meet Target ({matrixStatusCounts['Meet Target']})</option>
                      <option value="Near/Below Target">Near/Below Target ({matrixStatusCounts['Near/Below Target']})</option>
                      <option value="Needs Improvement">Needs Improvement ({matrixStatusCounts['Needs Improvement']})</option>
                      {tableMode === 'staff' && (
                        <option value="Management (Exempt)">Management ({matrixStatusCounts['Management (Exempt)']})</option>
                      )}
                    </InstantSelect>
                    {statusFilter !== 'ALL' && (
                      <button
                        type="button"
                        onClick={() => setStatusFilter('ALL')}
                        title="Clear status filter"
                        aria-label="Clear status filter"
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden />
                      </button>
                    )}
                  </div>
                  {tableMode === 'staff' && (() => {
                    const isMon = staffSubView === 'monthly';
                    const taskScopedStaff = taskFilter === 'ALL'
                      ? enrichedStaff
                      : enrichedStaff.filter((s) => getTaskMetric(s, taskFilter, rmFor(s.isRegional)).count > 0);
                    const allLvlCount = isMon ? monthlyMatrixData.levelCounts.all : taskScopedStaff.length;
                    const fldLvlCount = isMon ? monthlyMatrixData.levelCounts.field : taskScopedStaff.filter((s) => !s.isManagement && !s.isHoSupport && !s.isRegSupport).length;
                    const hoLvlCount = isMon ? monthlyMatrixData.levelCounts.hoSupport : taskScopedStaff.filter((s) => s.isHoSupport).length;
                    const rsLvlCount = isMon ? monthlyMatrixData.levelCounts.regSupport : taskScopedStaff.filter((s) => s.isRegSupport).length;
                    const tlLvlCount = isMon ? monthlyMatrixData.levelCounts.teamLead : taskScopedStaff.filter((s) => s.isTeamLead).length;
                    const mgtLvlCount = isMon ? monthlyMatrixData.levelCounts.management : taskScopedStaff.filter((s) => s.isManagement).length;
                    const levelTabs: Array<{
                      id: 'all' | 'field' | 'ho_support' | 'reg_support' | 'team_lead' | 'management';
                      label: string;
                      count: number;
                      dotCls: string;
                      title?: string;
                    }> = [
                      { id: 'all', label: 'All', count: allLvlCount, dotCls: 'bg-[#004e75]' },
                      { id: 'field', label: 'Field Officers', count: fldLvlCount, dotCls: 'bg-emerald-500', title: 'Frontline branch field officers' },
                      { id: 'ho_support', label: 'HO Support', count: hoLvlCount, dotCls: 'bg-teal-500', title: 'Head Office support staff (set in Staff Directory)' },
                      { id: 'reg_support', label: 'Regional Support', count: rsLvlCount, dotCls: 'bg-slate-400', title: 'Regional support staff (set in Staff Directory)' },
                      { id: 'team_lead', label: 'Team Lead', count: tlLvlCount, dotCls: 'bg-sky-600', title: 'Active Team Leads overseeing branch KPIs' },
                      { id: 'management', label: 'Management', count: mgtLvlCount, dotCls: 'bg-slate-500', title: 'Management level staff exempt from field KPI targets' },
                    ];
                    return (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 font-medium">Level:</span>
                      <InstantPillTabs
                        value={staffLevelFilter}
                        onChange={handleStaffLevelChange}
                        items={levelTabs.map((t) => ({
                          id: t.id,
                          title: t.title,
                          render: () => (
                            <>
                              <span className={`w-2 h-2 rounded-full relative z-10 shrink-0 ${t.dotCls}`} aria-hidden />
                              <span className="relative z-10">{t.label} ({t.count})</span>
                            </>
                          ),
                        }))}
                        ariaLabel="Staff level filter"
                        trackCls={`${CAPSULE_TRACK_COMPACT_CLS} text-xs flex-wrap`}
                        btnCls="relative px-2.5 py-1 rounded-full text-[11px] transition-colors cursor-pointer inline-flex items-center gap-1.5"
                        layoutId="kpi-staff-level-pill"
                        transition={SPRING}
                      />
                    </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>

          {loading && !data ? (
            <div className="p-4">
              <KpiTableSkeleton rows={8} />
            </div>
          ) : (
            <div className={`table-quiet-body ${isMatrixPending || loadingOlderDays || (loading && data) || query !== deferredQuery ? 'is-loading' : ''}`}>
                {((tableMode === 'branch' && branchSubView === 'monthly') || (tableMode === 'staff' && staffSubView === 'monthly')) ? (
                  <>
                    <div className="overflow-x-auto overflow-y-hidden w-full overscroll-x-contain">
                      <table className="kpi-matrix-table w-full text-left border-separate border-spacing-0 text-[13px]">
                        <thead>
                          <tr className="navy-header-bar bg-[#002F4A] text-white text-[11px] font-semibold uppercase tracking-wider select-none">
                            <th className="sticky left-0 bg-[#002F4A] z-30 px-1.5 py-2.5 text-center w-[36px] min-w-[36px] font-semibold text-[11px] text-white/90 border-b border-white/20">
                              No.
                            </th>
                            <th
                              className={`sticky left-[36px] bg-[#002F4A] z-30 px-3 py-2.5 text-left ${tableMode === 'staff' ? 'w-[216px] min-w-[216px]' : 'w-[248px] min-w-[248px] border-r border-slate-700/90 shadow-[2px_0_5px_rgba(0,0,0,0.18)]'} cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20`}
                              onClick={() => {
                                setMonthlySortKey('name');
                                setMonthlySortDir((d) => (monthlySortKey === 'name' ? (d === 'asc' ? 'desc' : 'asc') : 'asc'));
                              }}
                            >
                              <div className="flex items-center gap-1 font-semibold text-[11px] text-white">
                                <span>{tableMode === 'branch' ? 'Branch' : 'Staff'}</span>
                                <SortIcon active={monthlySortKey === 'name'} dir={monthlySortDir} />
                              </div>
                            </th>
                            {tableMode === 'staff' && (
                              <>
                                <th
                                  className="sticky left-[252px] bg-[#002F4A] z-30 px-1.5 py-2.5 text-center w-[68px] min-w-[68px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20 whitespace-nowrap"
                                  onClick={() => {
                                    setMonthlySortKey('staffId');
                                    setMonthlySortDir((d) => (monthlySortKey === 'staffId' ? (d === 'asc' ? 'desc' : 'asc') : 'asc'));
                                  }}
                                >
                                  <div className="flex items-center justify-center gap-0.5 font-semibold text-[11px] text-white">
                                    <span>Staff ID</span>
                                    <SortIcon active={monthlySortKey === 'staffId'} dir={monthlySortDir} />
                                  </div>
                                </th>
                                <th
                                  className="sticky left-[320px] bg-[#002F4A] z-30 px-1.5 py-2.5 text-center w-[56px] min-w-[56px] cursor-pointer select-none hover:bg-white/10 transition-colors border-r border-slate-700/90 border-b border-white/20 shadow-[2px_0_5px_rgba(0,0,0,0.18)]"
                                  onClick={() => {
                                    setMonthlySortKey('branchId');
                                    setMonthlySortDir((d) => (monthlySortKey === 'branchId' ? (d === 'asc' ? 'desc' : 'asc') : 'asc'));
                                  }}
                                >
                                  <div className="flex items-center justify-center gap-0.5 font-semibold text-[11px] text-white">
                                    <span>Code</span>
                                    <SortIcon active={monthlySortKey === 'branchId'} dir={monthlySortDir} />
                                  </div>
                                </th>
                              </>
                            )}

                            {monthlyMatrixMeta.map((m) => {
                              const sKey = `m_${m.ym}`;
                              return (
                                <th
                                  key={m.ym}
                                  onClick={() => {
                                    setMonthlySortKey(sKey);
                                    setMonthlySortDir((d) => (monthlySortKey === sKey ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                                  }}
                                  title={`${m.fullLabel} (${m.workDays} official work days)${m.isCurrent ? ' · Current month-to-date' : m.isFuture ? ' · Upcoming month' : ''} — Click to sort`}
                                  className={`px-1.5 py-2 text-center min-w-[60px] cursor-pointer select-none transition-colors border-b border-white/20 ${
                                    m.isCurrent
                                      ? 'bg-sky-400/20 text-sky-100 hover:bg-sky-400/30'
                                      : m.isFuture
                                      ? 'text-white/50 hover:bg-white/10'
                                      : 'text-white hover:bg-white/10'
                                  }`}
                                >
                                  <div className="flex items-center justify-center gap-0.5">
                                    <div className="leading-tight flex flex-col items-center">
                                      <span className="text-[11px] font-semibold leading-none">{m.shortMonth}</span>
                                    </div>
                                    <SortIcon active={monthlySortKey === sKey} dir={monthlySortDir} />
                                  </div>
                                </th>
                              );
                            })}

                            <th
                              className="px-1.5 py-2.5 text-center w-[74px] min-w-[74px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20"
                              onClick={() => {
                                setMonthlySortKey('oppositeTotal');
                                setMonthlySortDir((d) => (monthlySortKey === 'oppositeTotal' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                              }}
                            >
                              <div className="flex items-center justify-center gap-1 font-medium text-[11px] text-white whitespace-nowrap">
                                <span>{isTaskMode ? 'Total Pts' : 'Total Tasks'}</span>
                                <SortIcon active={monthlySortKey === 'oppositeTotal'} dir={monthlySortDir} />
                              </div>
                            </th>
                            <th
                              className="px-1.5 py-2.5 text-center w-[82px] min-w-[82px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20"
                              onClick={() => {
                                setMonthlySortKey('total');
                                setMonthlySortDir((d) => (monthlySortKey === 'total' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                              }}
                            >
                              <div className="flex items-center justify-center gap-1 font-medium text-[11px] text-white whitespace-nowrap">
                                <span>{isTaskMode ? 'Total Tasks' : 'Total Pts'}</span>
                                <SortIcon active={monthlySortKey === 'total'} dir={monthlySortDir} />
                              </div>
                            </th>
                            <th
                              className="px-1.5 py-2.5 text-center w-[62px] min-w-[62px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20"
                              onClick={() => {
                                setMonthlySortKey('avg');
                                setMonthlySortDir((d) => (monthlySortKey === 'avg' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                              }}
                            >
                              <div className="flex items-center justify-center gap-1 font-medium text-[11px] text-white whitespace-nowrap">
                                <span>Avg/Mo</span>
                                <SortIcon active={monthlySortKey === 'avg'} dir={monthlySortDir} />
                              </div>
                            </th>
                            <th className="px-1.5 py-2.5 text-center w-[66px] min-w-[66px] font-medium text-[11px] text-white border-b border-white/20 whitespace-nowrap">
                              Target/Mo
                            </th>
                            <th
                              className="px-1.5 py-2.5 text-center w-[56px] min-w-[56px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20"
                              onClick={() => {
                                setMonthlySortKey('targetPct');
                                setMonthlySortDir((d) => (monthlySortKey === 'targetPct' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                              }}
                            >
                              <div className="flex items-center justify-center gap-1 font-medium text-[11px] text-white whitespace-nowrap">
                                <span>% Tgt</span>
                                <SortIcon active={monthlySortKey === 'targetPct'} dir={monthlySortDir} />
                              </div>
                            </th>
                            <th className="px-2 py-2.5 text-center w-[134px] min-w-[134px] font-medium text-[11px] text-white border-b border-white/20">
                              Performance
                            </th>
                          </tr>
                        </thead>

                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {sortedMonthlyRows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={monthlyMatrixMeta.length + (tableMode === 'staff' ? 10 : 8)}
                                className="p-10 text-center text-sm text-slate-500"
                              >
                                No {tableMode === 'branch' ? 'branch' : 'staff'} records match the current filters.
                              </td>
                            </tr>
                          ) : (
                            sortedMonthlyRows.slice(monthlyPg.start, monthlyPg.drawEnd).map((row, idx) => {
                              const rank = monthlyPg.start + idx + 1;
                              return (
                                <tr key={row.id} className="group hover:bg-slate-50/80 transition-colors">
                                  <td className="sticky left-0 bg-white group-hover:bg-slate-50 z-10 px-1.5 py-2 text-center tabular-nums text-slate-400 text-xs border-r border-slate-100 font-normal">
                                    {rank}
                                  </td>
                                  {tableMode === 'branch' ? (
                                    <td
                                      className="sticky left-[36px] bg-white group-hover:bg-slate-50 z-10 px-3 py-2 text-slate-900 shadow-[2px_0_5px_rgba(15,23,42,0.06)] border-r border-slate-200/70 font-normal w-[248px] min-w-[248px] max-w-[248px]"
                                      title={`${cleanBranchName(row.name)} (${fmtBranchCode(row.branchId)})`}
                                    >
                                      <span className="block truncate font-medium text-slate-900 leading-snug">
                                        {cleanBranchName(row.name)}
                                      </span>
                                      <span className="block font-mono text-[11px] text-slate-400 tabular-nums leading-tight mt-0.5">
                                        {branchCodeLine(row.branchId, row.branchName)} · {row.staffCount} staff
                                      </span>
                                    </td>
                                  ) : (
                                    <>
                                      <td
                                        className="sticky left-[36px] bg-white group-hover:bg-slate-50 z-10 px-3 py-2 text-slate-900 border-r border-slate-100 font-normal w-[216px] min-w-[216px] max-w-[216px]"
                                        title={`${row.name}${row.id ? ` (${row.id})` : ''}${row.subLabel ? ` · ${row.subLabel}` : ''}${row.branchName ? ` · ${cleanBranchName(row.branchName)}` : ''}`}
                                      >
                                        <span className="flex items-center gap-1.5 min-w-0">
                                          {row.isManagement && <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden />}
                                          <span className="truncate font-medium text-slate-900 leading-snug">{row.name}</span>
                                        </span>
                                        {row.subLabel && (
                                          <span className={`block text-[11px] truncate leading-tight mt-0.5 ${row.isManagement ? 'text-slate-600 font-medium' : 'text-slate-500'}`}>
                                            {row.subLabel}
                                          </span>
                                        )}
                                      </td>
                                      <td
                                        className="sticky left-[252px] bg-white group-hover:bg-slate-50 z-10 px-1.5 py-2 text-center font-figure font-medium text-[13px] text-slate-800 tabular-nums border-r border-slate-100 w-[68px] min-w-[68px] max-w-[68px] whitespace-nowrap"
                                        title={row.id || undefined}
                                      >
                                        {row.id || '—'}
                                      </td>
                                      <td
                                        className="sticky left-[320px] bg-white group-hover:bg-slate-50 z-10 px-1.5 py-2 text-center font-mono text-xs text-slate-600 shadow-[2px_0_5px_rgba(15,23,42,0.06)] border-r border-slate-200/70 font-normal w-[56px] min-w-[56px]"
                                        title={`${row.branchId} - ${cleanBranchName(row.branchName)}`}
                                      >
                                        {fmtBranchCode(row.branchId)}
                                      </td>
                                    </>
                                  )}

                                  {row.cells.map((c, mIdx) => {
                                    const meta = monthlyMatrixMeta[mIdx];
                                    const hasVal = c.val > 0;
                                    const paceRatio = c.pacingPct;
                                    const tip = `${tableMode === 'branch' ? cleanBranchName(row.name) : `${row.name} (${row.id})`} · ${meta.fullLabel}: ${
                                      meta.isFuture
                                        ? 'Upcoming month'
                                        : isTaskMode
                                        ? `${fmtInt(c.val)} tasks (${fmtPts(c.points)} pts)`
                                        : `${fmtPts(c.val)} pts (${fmtInt(c.tasks)} tasks)`
                                    }${!meta.isFuture && c.target > 0 ? `\nTarget: ${fmtPts(c.target)} (${c.pct}%${meta.isCurrent ? ` · MTD pace ${c.pacingPct}%` : ''})` : ''}${
                                      !meta.isFuture
                                        ? `\nPOS: ${c.pts.posTasks} (${fmtPts(c.pts.posPoints)} pts) · SB: ${c.pts.sbTasks} (${fmtPts(c.pts.sbPoints)} pts) · KHQR: ${c.pts.khqrTasks} (${fmtPts(c.pts.khqrPoints)} pts) · CC: ${c.pts.ccTasks} (${fmtPts(c.pts.ccPoints)} pts)${c.pts.mvTasks > 0 ? ` · MV: ${c.pts.mvTasks} (${fmtPts(c.pts.mvPoints)} pts)` : ''}${c.pts.boothTasks > 0 ? ` · Booth Event: ${c.pts.boothTasks} (${fmtPts(c.pts.boothPoints)} pts)` : ''}`
                                        : ''
                                    }`;
                                    return (
                                      <td
                                        key={c.ym}
                                        title={tip}
                                        className={`px-1 py-1.5 text-center border-r border-slate-100 transition-colors ${
                                          meta.isCurrent ? 'bg-sky-50/40' : meta.isFuture ? 'bg-slate-50/35' : ''
                                        }`}
                                      >
                                        {hasVal ? (
                                          <span
                                            className={`text-[11.5px] font-figure tabular-nums ${
                                              row.isManagement
                                                ? 'text-slate-600 font-medium'
                                                : paceRatio >= 100
                                                ? 'text-[#1d5c55] font-semibold'
                                                : paceRatio >= 70
                                                ? 'text-slate-600 font-normal'
                                                : 'text-slate-400 font-normal'
                                            }`}
                                          >
                                            {isTaskMode ? fmtInt(c.val) : fmtPts(c.val)}
                                          </span>
                                        ) : (
                                          <span className="text-slate-300 text-xs font-light select-none">
                                            {meta.isFuture ? '—' : '·'}
                                          </span>
                                        )}
                                      </td>
                                    );
                                  })}

                                  {(() => {
                                    const rowPts = (categoryFilter === 'ALL' && taskFilter === 'ALL')
                                      ? row.totalPoints
                                      : Math.round(row.cells.reduce((acc, c) => acc + c.selPoints, 0) * 100) / 100;
                                    const rowTasks = (categoryFilter === 'ALL' && taskFilter === 'ALL')
                                      ? row.totalTasks
                                      : row.cells.reduce((acc, c) => acc + c.selTasks, 0);
                                    return (
                                      <>
                                        <td className="px-1.5 py-2 text-center tabular-nums font-normal text-slate-600 border-l border-slate-200/60 whitespace-nowrap">
                                          {isTaskMode ? fmtPts(rowPts) : fmtInt(rowTasks)}
                                        </td>
                                        <td className="px-2 py-2 text-center tabular-nums font-figure font-medium text-[#002F4A] whitespace-nowrap">
                                          {isTaskMode ? fmtInt(row.total) : fmtPts(row.total)}
                                        </td>
                                        <td className="px-1.5 py-2 text-center tabular-nums font-normal text-slate-700">
                                          {fmtPts(row.avgPerMonth)}
                                        </td>
                                      </>
                                    );
                                  })()}
                                  <td className="px-1.5 py-2 text-center tabular-nums font-normal text-slate-500">
                                    {row.isManagement ? '—' : fmtPts(row.targetPerMonth)}
                                  </td>
                                  <td
                                    className="px-1.5 py-2 text-center tabular-nums font-normal text-slate-900"
                                    title={row.isManagement ? 'Management: no individual field KPI target' : `Cumulative achievement: ${fmtPts(row.total)} / ${fmtPts(row.cumulativeTarget)} across ${trackedMatrixMonthCount} tracked month(s) (Pacing: ${row.pacingPct}%)`}
                                  >
                                    {row.isManagement ? <span className="text-slate-400">—</span> : (
                                      `${row.targetPct}%`
                                    )}
                                  </td>
                                  <td className="px-2 py-2 text-center whitespace-nowrap">
                                    <RatingBadge
                                      rating={row.rating}
                                      pacingPct={row.pacingPct}
                                      title={row.isManagement ? 'Management level staff are exempt from individual field KPIs' : `Pacing across ${trackedMatrixMonthCount} tracked month(s): ${row.pacingPct}% (${fmtPts(row.total)} / ${fmtPts(row.cumulativePacingTarget)} pacing target)`}
                                    />
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>

                        {sortedMonthlyRows.length > 0 && (
                          <tfoot>
                            <tr className="bg-slate-100/90 font-medium text-slate-800 border-t-2 border-slate-300 text-[12px]">
                              <td
                                colSpan={tableMode === 'staff' ? 4 : 2}
                                className="sticky left-0 bg-slate-100 z-10 px-3 py-2.5 text-left font-medium text-slate-900 shadow-[2px_0_5px_rgba(15,23,42,0.06)] border-r border-slate-300"
                              >
                                Total Across All {tableMode === 'branch' ? `Branches (${sortedMonthlyRows.length})` : `Staff (${sortedMonthlyRows.length})`}
                              </td>
                              {monthlyMatrixMeta.map((m) => {
                                const mSum = Math.round((monthlyTotals.byMonth[m.ym] || 0) * 100) / 100;
                                const mPts = Math.round((monthlyTotals.byMonthPoints[m.ym] || 0) * 100) / 100;
                                const mTasks = monthlyTotals.byMonthTasks[m.ym] || 0;
                                return (
                                  <td
                                    key={m.ym}
                                    className={`px-1 py-2 text-center tabular-nums text-[11.5px] font-figure border-r border-slate-200 ${
                                      m.isCurrent ? 'bg-sky-100/50 text-[#002F4A] font-medium' : mSum > 0 ? 'text-slate-900 font-medium' : 'text-slate-400 font-light'
                                    }`}
                                    title={`All ${tableMode === 'branch' ? 'branches' : 'staff'} in ${m.fullLabel}: ${m.isFuture ? 'Upcoming month' : `${fmtPts(mPts)} pts · ${fmtInt(mTasks)} tasks`}`}
                                  >
                                    {m.isFuture ? '—' : mSum > 0 ? (isTaskMode ? fmtInt(mSum) : fmtPts(mSum)) : '·'}
                                  </td>
                                );
                              })}
                              <td className="px-1.5 py-2.5 text-center tabular-nums font-normal text-slate-700 border-l border-slate-300 text-xs whitespace-nowrap">
                                {isTaskMode ? fmtPts(monthlyTotals.grandPoints) : fmtInt(monthlyTotals.grandTasks)}
                              </td>
                              <td className="px-2 py-2.5 text-center tabular-nums font-medium text-[#002F4A] text-xs whitespace-nowrap">
                                {isTaskMode ? fmtInt(monthlyTotals.grandTotal) : fmtPts(monthlyTotals.grandTotal)}
                              </td>
                              <td className="px-1.5 py-2.5 text-center tabular-nums font-normal text-slate-700 text-xs">
                                {fmtPts(monthlyTotals.avgPerMonth)}
                              </td>
                              <td className="px-1.5 py-2.5 text-center tabular-nums text-slate-500 text-xs">
                                {fmtPts(monthlyTotals.totalTargetPerMonth)}
                              </td>
                              <td className="px-1.5 py-2.5 text-center tabular-nums font-medium text-slate-900 text-xs">
                                {monthlyTotals.pct}%
                              </td>
                              <td className="px-2 py-2.5 text-center">
                                <span className="text-[11px] text-slate-500 font-medium">{monthlyMatrixYear} Total</span>
                              </td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                    <Pager pg={monthlyPg} label={tableMode === 'branch' ? 'branches' : 'staff members'} />
                  </>
                ) : tableMode === 'branch' ? (
                  branchSubView === 'daily' ? (
                    <>
                      <div className="overflow-x-auto overflow-y-hidden w-full overscroll-x-contain">
                        <table className="kpi-matrix-table w-full text-left border-separate border-spacing-0 text-[13px]">
                          <thead>
                            <tr className="navy-header-bar bg-[#002F4A] text-white text-[11px] font-semibold uppercase tracking-wider select-none">
                              <th className="sticky left-0 bg-[#002F4A] z-30 px-2 py-2.5 text-center w-[36px] min-w-[36px] font-semibold text-[11px] text-white/90 border-b border-white/20">
                                No.
                              </th>
                              <th
                                className="sticky left-[36px] bg-[#002F4A] z-30 px-3 py-2.5 text-left w-[248px] min-w-[248px] cursor-pointer select-none hover:bg-white/10 transition-colors border-r border-slate-700/90 border-b border-white/20 shadow-[2px_0_4px_rgba(0,0,0,0.18)]"
                                onClick={() => {
                                  setDailySortKey('branchName');
                                  setDailySortDir((d) => (dailySortKey === 'branchName' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                                }}
                              >
                                <div className="flex items-center gap-1 font-semibold text-[11px] text-white">
                                  <span>Branch</span>
                                  <SortIcon active={dailySortKey === 'branchName'} dir={dailySortDir} />
                                </div>
                              </th>

                              {/* Days 1..N */}
                              {matrixDays.map((d) => {
                                const isHol = d.isHoliday;
                                const isWk = d.isWeekend;
                                const titleText = isHol
                                  ? `🇰🇭 ${d.holidayName} · ${d.isoDay} (${d.dayOfWeek})\nOfficial Cambodian Public Holiday (Not a work day · tasks still count toward KPI)`
                                  : isWk
                                  ? `Weekend · ${d.isoDay} (${d.dayOfWeek})\nNot a work day · tasks still count toward KPI`
                                  : `${d.isoDay} (${d.dayOfWeek}) · Official Work Day\nClick to sort branches by tasks`;

                                return (
                                  <th
                                    key={d.dayNum}
                                    onClick={() => {
                                      const key = `day_${d.dayNum}`;
                                      setDailySortKey(key);
                                      setDailySortDir((dir) => (dailySortKey === key ? (dir === 'asc' ? 'desc' : 'asc') : 'desc'));
                                    }}
                                    title={titleText}
                                    className={`matrix-day-th px-1 py-1.5 text-center w-[52px] min-w-[52px] max-w-[52px] cursor-pointer select-none transition-colors border-b border-white/20 ${
                                      isHol || isWk
                                        ? 'bg-amber-400/20 text-amber-200 hover:bg-amber-400/30'
                                        : 'text-white hover:bg-white/10'
                                    }`}
                                  >
                                    <div className="leading-tight flex flex-col items-center justify-center">
                                      <span
                                        className={`block text-[10px] font-medium leading-none ${
                                          isHol || d.isSunday || d.isSaturday
                                            ? 'text-amber-300 font-semibold tracking-wide'
                                            : 'text-white font-medium'
                                        }`}
                                      >
                                        {d.dayOfWeek}
                                      </span>
                                      <span className={`block text-xs font-semibold tabular-nums leading-none mt-1 ${isWk || isHol ? 'text-white font-bold' : 'text-white'}`}>
                                        {d.dayNum}
                                      </span>
                                    </div>
                                  </th>
                                );
                              })}

                              {/* Summary Headers */}
                              <th
                                className="px-3 py-2.5 text-center w-[110px] min-w-[110px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20 whitespace-nowrap"
                                onClick={() => {
                                  setDailySortKey('monthTotalTasks');
                                  setDailySortDir((d) => (dailySortKey === 'monthTotalTasks' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                                }}
                              >
                                <div className="flex items-center justify-center gap-1 font-medium text-xs text-white">
                                  <span>{isTaskMode ? 'Month Tasks' : 'Month Points'}</span>
                                  <SortIcon active={dailySortKey === 'monthTotalTasks'} dir={dailySortDir} />
                                </div>
                              </th>
                              <th
                                className="px-2.5 py-2.5 text-center w-[88px] min-w-[88px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20 whitespace-nowrap"
                                onClick={() => {
                                  setDailySortKey('dailyAvg');
                                  setDailySortDir((d) => (dailySortKey === 'dailyAvg' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                                }}
                              >
                                <div className="flex items-center justify-center gap-1 font-medium text-xs text-white">
                                  <span>Daily Avg</span>
                                  <SortIcon active={dailySortKey === 'dailyAvg'} dir={dailySortDir} />
                                </div>
                              </th>
                              <th className="px-2.5 py-2.5 text-center w-[82px] min-w-[82px] font-medium text-xs text-white border-b border-white/20 whitespace-nowrap">
                                Target
                              </th>
                              <th
                                className="px-2.5 py-2.5 text-center w-[90px] min-w-[90px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20 whitespace-nowrap"
                                onClick={() => {
                                  setDailySortKey('targetPct');
                                  setDailySortDir((d) => (dailySortKey === 'targetPct' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                                }}
                              >
                                <div className="flex items-center justify-center gap-1 font-medium text-xs text-white">
                                  <span>% Target</span>
                                  <SortIcon active={dailySortKey === 'targetPct'} dir={dailySortDir} />
                                </div>
                              </th>
                              <th className="px-3 py-2.5 text-center w-[158px] min-w-[158px] font-medium text-xs text-white border-b border-white/20 whitespace-nowrap">
                                Performance
                              </th>
                            </tr>
                          </thead>

                          <tbody className="divide-y divide-slate-100 text-slate-700">
                            {sortedDailyBranchRows.length === 0 ? (
                              <tr>
                                <td colSpan={matrixDays.length + 7} className="p-10 text-center text-sm text-slate-500">
                                  No branch records match the current filters.
                                </td>
                              </tr>
                            ) : (
                              sortedDailyBranchRows.slice(dailyBranchPg.start, dailyBranchPg.drawEnd).map((row, idx) => {
                                const rank = dailyBranchPg.start + idx + 1;
                                return (
                                  <tr key={row.branchId} className="group hover:bg-slate-50/80 transition-colors">
                                    <td className="sticky left-0 bg-white group-hover:bg-slate-50 z-10 px-2 py-2 text-center tabular-nums text-slate-400 text-xs border-r border-slate-100 font-normal">
                                      {rank}
                                    </td>
                                    <td
                                      className="sticky left-[36px] bg-white group-hover:bg-slate-50 z-10 px-3 py-2 text-slate-900 shadow-[2px_0_4px_rgba(0,0,0,0.06)] border-r border-slate-200/70 font-normal w-[248px] min-w-[248px] max-w-[248px]"
                                      title={`${cleanBranchName(row.branchName)} (${fmtBranchCode(row.branchId)})`}
                                    >
                                      <span className="block truncate font-medium text-slate-900 leading-snug">
                                        {cleanBranchName(row.branchName)}
                                      </span>
                                      <span className="block font-mono text-[11px] text-slate-400 tabular-nums leading-tight mt-0.5">
                                        {branchCodeLine(row.branchId, row.branchName)}
                                      </span>
                                    </td>

                                    {/* Day cells 1..N */}
                                    {row.days.map((d) => {
                                      const dayMeta = matrixDaysMap.get(d.dayNum);
                                      const isHol = dayMeta?.isHoliday;
                                      const isWk = dayMeta?.isWeekend;
                                      const hasTasks = d.count > 0;

                                      let tooltip = '';
                                      if (isHol) {
                                        tooltip = hasTasks
                                          ? `🎉 ${cleanBranchName(row.branchName)} · ${d.isoDay} (${dayMeta?.dayOfWeek}): ${fmtDay(d.count)} ${dayUnit} completed\n🇰🇭 ${dayMeta?.holidayName} (Cambodian Public Holiday · tasks still count toward KPI)\nPOS: ${d.raw?.posTasks || 0} · SB: ${d.raw?.sbTasks || 0} · KHQR: ${d.raw?.khqrTasks || 0} · CC: ${d.raw?.ccTasks || 0}${mvBoothNote(d.raw)}`
                                          : `🎉 0 tasks · 🇰🇭 ${dayMeta?.holidayName} (Cambodian Public Holiday)`;
                                      } else if (isWk) {
                                        tooltip = hasTasks
                                          ? `⚠️ ${cleanBranchName(row.branchName)} · ${d.isoDay} (${dayMeta?.dayOfWeek}): ${fmtDay(d.count)} ${dayUnit} completed\nWeekend (${dayMeta?.dayOfWeek} · tasks still count toward KPI)\nPOS: ${d.raw?.posTasks || 0} · SB: ${d.raw?.sbTasks || 0} · KHQR: ${d.raw?.khqrTasks || 0} · CC: ${d.raw?.ccTasks || 0}${mvBoothNote(d.raw)}`
                                          : `Weekend (${dayMeta?.dayOfWeek} · tasks still count toward KPI)`;
                                      } else {
                                        tooltip = d.raw
                                          ? `${cleanBranchName(row.branchName)} · ${d.isoDay} (${dayMeta?.dayOfWeek}): ${fmtDay(d.count)} ${dayUnit}\nPOS: ${d.raw.posTasks} · SB: ${d.raw.sbTasks} · KHQR: ${d.raw.khqrTasks} · CC: ${d.raw.ccTasks}${mvBoothNote(d.raw)}\nActive Staff: ${d.raw.activeStaff}`
                                          : `${cleanBranchName(row.branchName)} · ${d.isoDay} (${dayMeta?.dayOfWeek}): 0 tasks`;
                                      }

                                      return (
                                        <td
                                          key={d.dayNum}
                                          className={`px-1 py-1.5 text-center w-[52px] min-w-[52px] max-w-[52px] transition-colors ${
                                            isHol || isWk
                                              ? 'bg-amber-50/40 border-r border-slate-100'
                                              : 'border-r border-slate-100'
                                          }`}
                                          title={tooltip}
                                        >
                                          {hasTasks ? (
                                            <span
                                              className={`text-[11.5px] tabular-nums ${
                                                isHol || isWk
                                                  ? 'text-amber-800 font-normal'
                                                  : d.count >= 25
                                                  ? 'text-[#1d5c55] font-semibold'
                                                  : d.count >= 10
                                                  ? 'text-slate-600 font-normal'
                                                  : 'text-slate-400 font-normal'
                                              }`}
                                            >
                                              {fmtDay(d.count)}
                                            </span>
                                          ) : (
                                            <span className="text-slate-300 text-xs font-light select-none" title={isHol ? (dayMeta?.holidayName || 'Holiday') : undefined}>·</span>
                                          )}
                                        </td>
                                      );
                                    })}

                                    {/* Summary Columns */}
                                    <td className="px-3 py-2 text-center tabular-nums font-normal text-slate-900 border-l border-slate-200/60">
                                      {fmtDay(row.monthTotalTasks)}
                                    </td>
                                    <td className="px-2 py-2 text-center tabular-nums font-normal text-slate-700">
                                      {row.dailyAvg}
                                    </td>
                                    <td className="px-2 py-2 text-center tabular-nums font-normal text-slate-500" title={`${row.staffCount} staff × ${Math.round((data?.targets?.staffDailyTarget ?? 5) * (monthWorkDaysSummary.workDays > 0 ? monthWorkDaysSummary.workDays : (data?.targets?.workDaysInMonth ?? 21)))} pts (${row.dailyTarget} pts/day)`}>
                                      {fmtInt(row.target)}
                                    </td>
                                    <td className="px-2 py-2 text-center tabular-nums font-normal text-slate-900" title={`Pacing target so far: ${row.pacingTarget} tasks (${row.pacingPct}% pacing for Day ${pacingInfo.elapsedWorkDays}/${pacingInfo.totalWorkDays})`}>
                                      {row.targetPct}%
                                    </td>
                                    <td className="px-3 py-2 text-center whitespace-nowrap">
                                      <RatingBadge rating={row.rating} pacingPct={row.pacingPct} title={`Pacing: ${row.pacingPct}% (${fmtDay(row.monthTotalTasks)} / ${row.pacingTarget} ${dayUnit} pacing target for Day ${pacingInfo.elapsedWorkDays}/${pacingInfo.totalWorkDays})`} />
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>

                          {sortedDailyBranchRows.length > 0 && (
                            <tfoot>
                              <tr className="bg-slate-100/90 font-medium text-slate-800 border-t-2 border-slate-300 text-[12px]">
                                <td
                                  colSpan={2}
                                  className="sticky left-0 bg-slate-100 z-10 px-3 py-2.5 text-left font-medium text-slate-900 shadow-[2px_0_4px_rgba(0,0,0,0.06)] border-r border-slate-300"
                                >
                                  Total Across All Branches ({sortedDailyBranchRows.length})
                                </td>

                                {matrixDays.map((d) => {
                                  const count = matrixDayTotals.totalsByDay[d.dayNum] || 0;
                                  const countLabel = count > 0 ? fmtDay(count) : '·';
                                  return (
                                    <td
                                      key={d.dayNum}
                                      className={`px-1 py-2 text-center w-[52px] min-w-[52px] max-w-[52px] tabular-nums text-[11px] whitespace-nowrap ${
                                        d.isHoliday || d.isWeekend
                                          ? 'bg-amber-100/50 text-amber-900 font-medium border-r border-slate-200'
                                          : 'border-r border-slate-200 ' + (count > 0 ? 'text-slate-900 font-medium' : 'text-slate-400 font-light')
                                      }`}
                                      title={`All branches on ${d.isoDay} (${d.dayOfWeek}${d.isHoliday ? ` · HOL: ${d.holidayName}` : ''}): ${fmtDay(count)} ${dayUnit}`}
                                    >
                                      {countLabel}
                                    </td>
                                  );
                                })}

                                <td className="px-3 py-2.5 text-center tabular-nums font-normal text-slate-800 border-l border-slate-300 text-xs" title={`Total KPI-eligible ${dayUnit} on official working days`}>
                                  {fmtDay(matrixDayTotals.allGrandTotal)}
                                </td>
                                <td className="px-2 py-2.5 text-center tabular-nums font-normal text-slate-700 text-xs" title="Average tasks per official working day">
                                  {matrixDayTotals.avgDailyTotal}
                                </td>
                                <td className="px-2 py-2.5 text-center tabular-nums text-slate-500 text-xs" title="Sum of all dynamic branch targets (Individual Target × Staff Count)">
                                  {fmtInt(sortedDailyBranchRows.reduce((acc, r) => acc + r.target, 0))}
                                </td>
                                <td className="px-2 py-2.5 text-center tabular-nums font-medium text-slate-900 text-xs">
                                  {(() => {
                                    const totalTarget = sortedDailyBranchRows.reduce((acc, r) => acc + r.target, 0);
                                    return totalTarget > 0 ? `${Math.round((matrixDayTotals.allGrandTotal / totalTarget) * 100)}%` : '0%';
                                  })()}
                                </td>
                                <td className="px-3 py-2.5 text-center">
                                  <span className="text-[11px] text-slate-500 font-medium">Month Total</span>
                                </td>
                              </tr>
                            </tfoot>
                          )}
                        </table>
                      </div>
                      <Pager pg={dailyBranchPg} label="branches" />
                    </>
                  ) : (
            <>
              <div className="overflow-x-auto overflow-y-hidden w-full overscroll-x-contain">
                <div className={`${activeTaskMeta ? 'min-w-[1120px]' : 'min-w-[1020px]'} w-full`}>
                <div className={`${activeTaskMeta ? KPI_BRANCH_TASK_GRID : KPI_BRANCH_GRID} glass-table-thead navy-header-bar bg-[#002F4A] text-white text-[10.5px] font-semibold uppercase tracking-wide px-3 py-2.5`}>
                  <span className="text-center text-white/80">No.</span>
                  <SortableHeader wrap label="Branch" sortKey="branchName" activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} />
                  <SortableHeader wrap label="Staff" sortKey="staffCount" activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  {activeTaskMeta && (
                    <SortableHeader
                      wrap
                      label={activeTaskMeta.label}
                      title={`Selected task: ${activeTaskMeta.label} — click to sort`}
                      sortKey="selectedTask"
                      activeKey={branchSortKey === 'totalPoints' ? 'selectedTask' : branchSortKey}
                      dir={branchSortDir}
                      onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }}
                      align="center"
                      className="text-sky-200"
                    />
                  )}
                  <SortableHeader wrap label="POS Terminal" title="Sort by POS Terminal" sortKey={isTaskMode ? 'posTasks' : 'posPoints'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Sound Box" title="Sort by Sound Box" sortKey={isTaskMode ? 'sbTasks' : 'sbPoints'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="KHQR" title="Sort by KHQR" sortKey={isTaskMode ? 'khqrTasks' : 'khqrPoints'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Credit Card" title="Sort by Credit Card" sortKey={isTaskMode ? 'ccTasks' : 'ccPoints'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Merchant Visit" title="Sort by Merchant Visit" sortKey={isTaskMode ? 'mvTasks' : 'mvPoints'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Booth Event" title="Sort by Booth Event (booth days / booth points after sharing)" sortKey={isTaskMode ? 'boothTasks' : 'boothPoints'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Avg" sortKey={isTaskMode ? 'tasksPerStaff' : 'ptsPerStaff'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" title="Average KPI points & tasks per active staff member in the branch" />
                  <SortableHeader wrap label={isTaskMode ? 'Pts' : 'Tasks'} sortKey={isTaskMode ? 'totalPoints' : 'totalTasks'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label={isTaskMode ? 'Total Tasks' : 'Total Pts'} sortKey={isTaskMode ? 'totalTasks' : 'totalPoints'} activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="right" className="pr-1" />
                  <SortableHeader wrap label="Target" title={activeTargets.label} sortKey="targetPct" activeKey={branchSortKey} dir={branchSortDir} onSort={(k) => { setBranchSortKey(k); setBranchSortDir((d) => (branchSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="right" className="pl-1 pr-1.5" />
                  <span className="text-slate-200 pl-2">Status</span>
                  <span />
                </div>

                <div className="divide-y divide-slate-100 silk-rows">
                  {statusFilteredBranches.length === 0 ? (
                    <div className="p-10 text-center text-sm text-slate-500">No branches match the current filters.</div>
                  ) : (
                    statusFilteredBranches.slice(branchPg.start, branchPg.drawEnd).map((b, i) => {
                      const rank = branchPg.start + i + 1;
                      const isOpen = openBranch === b.branchId;
                      const brTaskMetric = activeTaskMeta ? getTaskMetric(b.raw, activeTaskMeta.code, rmFor(b.isRegional)) : null;
                      const brContributors = activeTaskMeta
                        ? b.staffList
                            .filter((s) => getTaskMetric(s, activeTaskMeta.code, rmFor(s.isRegional)).count > 0)
                            .sort((a, c) => {
                              const ma = getTaskMetric(a, activeTaskMeta.code, rmFor(a.isRegional));
                              const mc = getTaskMetric(c, activeTaskMeta.code, rmFor(c.isRegional));
                              return isTaskMode ? (mc.count - ma.count || mc.points - ma.points) : (mc.points - ma.points || mc.count - ma.count);
                            })
                        : b.staffList;
                      return (
                        <div key={b.branchId} className="hover:bg-slate-50/80 transition-colors">
                          <button
                            type="button"
                            onClick={() => setOpenBranch((o) => (o === b.branchId ? null : b.branchId))}
                            aria-expanded={isOpen}
                            className={`${activeTaskMeta ? KPI_BRANCH_TASK_GRID : KPI_BRANCH_GRID} w-full text-left px-3 py-2.5 text-[13px] text-slate-700 cursor-pointer`}
                          >
                            <span className="text-center tabular-nums text-xs text-slate-400">{rank}</span>
                            <span className="min-w-0 block" title={`${cleanBranchName(b.branchName)} (${fmtBranchCode(b.branchId)})`}>
                              <span className="block text-slate-900 font-medium break-words leading-snug">
                                {cleanBranchName(b.branchName)}
                              </span>
                              <span className="block font-mono text-[11px] text-slate-400 tabular-nums leading-tight mt-0.5">
                                {branchCodeLine(b.branchId, b.branchName)}
                              </span>
                            </span>
                            <span className="text-center tabular-nums text-slate-700" title={activeTaskMeta ? `${brContributors.length} involved of ${b.staffCount} staff` : undefined}>
                              {activeTaskMeta ? brContributors.length : b.staffCount}
                            </span>
                            {brTaskMetric && (
                              <span className="text-center tabular-nums bg-[#eaf4f2]/70 text-[#1d5c55] rounded-md py-0.5 px-1">
                                <TaskPtsCell tasks={brTaskMetric.count} pts={brTaskMetric.points} mode={metricMode} emphasis />
                              </span>
                            )}
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={b.posTasks} pts={b.posPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={b.sbTasks} pts={b.sbPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={b.khqrTasks} pts={b.khqrPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={b.ccTasks} pts={b.ccPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={b.mvTasks} pts={b.mvPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={b.boothTasks} pts={b.boothPoints} mode={metricMode} signed /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={b.tasksPerStaff} pts={b.ptsPerStaff} mode={metricMode} decimalTasks /></span>
                            <span className="text-center tabular-nums text-slate-600">
                              {isTaskMode ? `${fmtPts(b.totalPoints)}` : fmtInt(b.totalTasks)}
                            </span>
                            <span className="text-right tabular-nums font-figure font-medium text-[#002F4A] whitespace-nowrap pr-1">
                              {isTaskMode ? fmtInt(b.totalTasks) : fmtPts(b.totalPoints)}
                            </span>
                            <span className="min-w-0 pl-1 pr-1.5"><TargetBar pct={b.targetPct} points={b.totalPoints} target={b.effectiveTarget} pacingPct={b.pacingPct} pacingTarget={b.pacingTarget} /></span>
                            <span className="min-w-0 pl-2 flex items-center"><RatingBadge rating={b.rating} pacingPct={b.pacingPct} title={`Pacing: ${b.pacingPct}% (${fmtPts(b.totalPoints)} / ${fmtPts(b.pacingTarget)} pts ${periodPacing.pacingRatio < 1 ? `pacing target for Day ${periodPacing.elapsedWorkDays}/${periodPacing.totalWorkDays}` : 'target for this period'})`} /></span>
                            <ChevronDown className={`w-4 h-4 text-slate-400 justify-self-end transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                          </button>

                          <AnimatePresence initial={false}>
                            {isOpen && (
                              <motion.div
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -6, transition: { duration: 0.14 } }}
                                transition={SPRING}
                                className="px-4 pb-4 pt-2 bg-slate-50/60 border-t border-slate-100"
                              >
                                <SubCategoryMiniGrid raw={b.raw} ruleMap={ruleMap} mode={metricMode} highlightCode={activeTaskMeta?.code} />
                                <div className="mt-3 rounded-xl border border-slate-200 bg-white overflow-hidden">
                                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                                    {activeTaskMeta
                                      ? `Staff involved in ${activeTaskMeta.label} · ${cleanBranchName(b.branchName)} (${brContributors.length})`
                                      : `Staff contributors in ${cleanBranchName(b.branchName)} (${brContributors.length})`}
                                  </div>
                                  <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto text-[13px] text-slate-700">
                                    {brContributors.map((s, idx) => {
                                      const stMetric = activeTaskMeta ? getTaskMetric(s, activeTaskMeta.code, rmFor(s.isRegional)) : null;
                                      return (
                                        <div key={s.staffId} className="px-3.5 py-2 flex items-center justify-between gap-2">
                                          <div>
                                            <span className="text-slate-400 font-mono mr-2">{idx + 1}.</span>
                                            <span className="font-medium text-slate-900">{s.staffName}</span>{' '}
                                            <span className="text-slate-500">({s.staffId})</span>
                                          </div>
                                          <div className="flex items-center gap-4 tabular-nums text-xs">
                                            {stMetric && (
                                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#eaf4f2] text-[#1d5c55] border border-[#c3e0da]">
                                                {fmtInt(stMetric.count)} {activeTaskMeta?.unit || 'tasks'} · {fmtPts(stMetric.points)} pts
                                              </span>
                                            )}
                                            <span className="text-slate-500">POS: {isTaskMode ? fmtInt(s.posTasks) : fmtPts(s.posPoints)}</span>
                                            <span className="text-slate-500">SB: {isTaskMode ? fmtInt(s.sbTasks) : fmtPts(s.sbPoints)}</span>
                                            <span className="text-slate-500">KHQR: {isTaskMode ? fmtInt(s.khqrTasks) : fmtPts(s.khqrPoints)}</span>
                                            <span className="text-slate-500">CC: {isTaskMode ? fmtInt(s.ccTasks) : fmtPts(s.ccPoints)}</span>
                                            <span className="text-slate-500">MV: {isTaskMode ? fmtInt(s.mvTasks) : fmtPts(s.mvPoints)}</span>
                                            {s.boothTasks > 0 && <span className="text-slate-500">Booth: {isTaskMode ? fmtInt(s.boothTasks) : fmtPts(s.boothPoints)}</span>}
                                            <span className="font-medium text-slate-900">
                                              {isTaskMode ? `${fmtInt(s.totalTasks)} tasks` : `${fmtPts(s.totalPoints)} pts`}
                                            </span>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
              </div>
              <Pager pg={branchPg} label="branches" />
            </>
          )
        ) : staffSubView === 'daily' ? (
          <>
            <div className="overflow-x-auto overflow-y-hidden w-full overscroll-x-contain">
              <table className="kpi-matrix-table w-full text-left border-separate border-spacing-0 text-[13px]">
                <thead>
                  <tr className="navy-header-bar bg-[#002F4A] text-white text-[11px] font-semibold uppercase tracking-wider select-none">
                    <th className="sticky left-0 bg-[#002F4A] z-30 px-2 py-2.5 text-center w-[36px] min-w-[36px] font-semibold text-[11px] text-white/90 border-b border-white/20">
                      No.
                    </th>
                    <th
                      className="sticky left-[36px] bg-[#002F4A] z-30 px-3 py-2.5 text-left w-[216px] min-w-[216px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20"
                      onClick={() => {
                        setDailyStaffSortKey('staffName');
                        setDailyStaffSortDir((d) => (dailyStaffSortKey === 'staffName' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                      }}
                    >
                      <div className="flex items-center gap-1 font-semibold text-[11px] text-white">
                        <span>Staff</span>
                        <SortIcon active={dailyStaffSortKey === 'staffName'} dir={dailyStaffSortDir} />
                      </div>
                    </th>
                    <th
                      className="sticky left-[252px] bg-[#002F4A] z-30 px-1.5 py-2.5 text-center w-[68px] min-w-[68px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20 whitespace-nowrap"
                      onClick={() => {
                        setDailyStaffSortKey('staffId');
                        setDailyStaffSortDir((d) => (dailyStaffSortKey === 'staffId' ? (d === 'asc' ? 'desc' : 'asc') : 'asc'));
                      }}
                    >
                      <div className="flex items-center justify-center gap-0.5 font-semibold text-[11px] text-white">
                        <span>Staff ID</span>
                        <SortIcon active={dailyStaffSortKey === 'staffId'} dir={dailyStaffSortDir} />
                      </div>
                    </th>
                    <th
                      className="sticky left-[320px] bg-[#002F4A] z-30 px-2 py-2.5 text-center w-[56px] min-w-[56px] cursor-pointer select-none hover:bg-white/10 transition-colors border-r border-slate-700/90 border-b border-white/20 shadow-[2px_0_4px_rgba(0,0,0,0.18)]"
                      onClick={() => {
                        setDailyStaffSortKey('branchId');
                        setDailyStaffSortDir((d) => (dailyStaffSortKey === 'branchId' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                      }}
                    >
                      <div className="flex items-center justify-center gap-0.5 font-semibold text-[11px] text-white">
                        <span>Code</span>
                        <SortIcon active={dailyStaffSortKey === 'branchId'} dir={dailyStaffSortDir} />
                      </div>
                    </th>

                    {/* Days 1..N */}
                    {matrixDays.map((d) => {
                      const isHol = d.isHoliday;
                      const isWk = d.isWeekend;
                      const titleText = isHol
                        ? `🇰🇭 ${d.holidayName} · ${d.isoDay} (${d.dayOfWeek})\nOfficial Cambodian Public Holiday (Not a work day · tasks still count toward KPI)`
                        : isWk
                        ? `Weekend · ${d.isoDay} (${d.dayOfWeek})\nNot a work day · tasks still count toward KPI`
                        : `${d.isoDay} (${d.dayOfWeek}) · Official Work Day\nClick to sort staff by tasks`;

                      return (
                        <th
                          key={d.dayNum}
                          onClick={() => {
                            const key = `day_${d.dayNum}`;
                            setDailyStaffSortKey(key);
                            setDailyStaffSortDir((dir) => (dailyStaffSortKey === key ? (dir === 'asc' ? 'desc' : 'asc') : 'desc'));
                          }}
                          title={titleText}
                          className={`matrix-day-th px-1 py-1.5 text-center w-[52px] min-w-[52px] max-w-[52px] cursor-pointer select-none transition-colors border-b border-white/20 ${
                            isHol || isWk
                                        ? 'bg-amber-400/20 text-amber-200 hover:bg-amber-400/30'
                                        : 'text-white hover:bg-white/10'
                          }`}
                        >
                          <div className="leading-tight flex flex-col items-center justify-center">
                            <span
                              className={`block text-[10px] font-medium leading-none ${
                                isHol || d.isSunday || d.isSaturday
                                            ? 'text-amber-300 font-semibold tracking-wide'
                                            : 'text-white font-medium'
                              }`}
                            >
                              {d.dayOfWeek}
                            </span>
                            <span className={`block text-xs font-semibold tabular-nums leading-none mt-1 ${isWk || isHol ? 'text-white font-bold' : 'text-white'}`}>
                              {d.dayNum}
                            </span>
                          </div>
                        </th>
                      );
                    })}

                    {/* Summary Headers */}
                    <th
                      className="px-3 py-2.5 text-center w-[110px] min-w-[110px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20 whitespace-nowrap"
                      onClick={() => {
                        setDailyStaffSortKey('monthTotalTasks');
                        setDailyStaffSortDir((d) => (dailyStaffSortKey === 'monthTotalTasks' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                      }}
                    >
                      <div className="flex items-center justify-center gap-1 font-medium text-xs text-white">
                        <span>{isTaskMode ? 'Month Tasks' : 'Month Points'}</span>
                        <SortIcon active={dailyStaffSortKey === 'monthTotalTasks'} dir={dailyStaffSortDir} />
                      </div>
                    </th>
                    <th
                      className="px-2.5 py-2.5 text-center w-[88px] min-w-[88px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20 whitespace-nowrap"
                      onClick={() => {
                        setDailyStaffSortKey('dailyAvg');
                        setDailyStaffSortDir((d) => (dailyStaffSortKey === 'dailyAvg' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                      }}
                    >
                      <div className="flex items-center justify-center gap-1 font-medium text-xs text-white">
                        <span>Daily Avg</span>
                        <SortIcon active={dailyStaffSortKey === 'dailyAvg'} dir={dailyStaffSortDir} />
                      </div>
                    </th>
                    <th className="px-2.5 py-2.5 text-center w-[82px] min-w-[82px] font-medium text-xs text-white border-b border-white/20 whitespace-nowrap">
                      Target
                    </th>
                    <th
                      className="px-2.5 py-2.5 text-center w-[90px] min-w-[90px] cursor-pointer select-none hover:bg-white/10 transition-colors border-b border-white/20 whitespace-nowrap"
                      onClick={() => {
                        setDailyStaffSortKey('targetPct');
                        setDailyStaffSortDir((d) => (dailyStaffSortKey === 'targetPct' ? (d === 'asc' ? 'desc' : 'asc') : 'desc'));
                      }}
                    >
                      <div className="flex items-center justify-center gap-1 font-semibold text-xs text-white">
                        <span>% Target</span>
                        <SortIcon active={dailyStaffSortKey === 'targetPct'} dir={dailyStaffSortDir} />
                      </div>
                    </th>
                    <th className="px-3 py-2.5 text-center w-[158px] min-w-[158px] font-medium text-xs text-white border-b border-white/20 whitespace-nowrap">
                      Performance
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {sortedDailyStaffRows.length === 0 ? (
                    <tr>
                      <td colSpan={matrixDays.length + 9} className="p-10 text-center text-sm text-slate-500">
                        No staff records match the current filters.
                      </td>
                    </tr>
                  ) : (
                    sortedDailyStaffRows.slice(dailyStaffPg.start, dailyStaffPg.drawEnd).map((row, idx) => {
                      const rank = dailyStaffPg.start + idx + 1;
                      return (
                        <tr key={row.staffId} className="group hover:bg-slate-50/80 transition-colors">
                          <td className="sticky left-0 bg-white group-hover:bg-slate-50 z-10 px-2 py-2 text-center tabular-nums text-slate-400 text-xs border-r border-slate-100 font-normal">
                            {rank}
                          </td>
                          <td
                            className="sticky left-[36px] bg-white group-hover:bg-slate-50 z-10 px-3 py-2 text-slate-900 border-r border-slate-100 font-normal w-[216px] min-w-[216px] max-w-[216px]"
                            title={`${row.staffName}${row.staffId ? ` (${row.staffId})` : ''}${row.position ? ` · ${row.position}` : ''}`}
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              {row.isManagement && <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden />}
                              <span className="truncate font-medium text-slate-900 leading-snug">{row.staffName}</span>
                            </span>
                            {row.position && (
                              <span className={`block text-[11px] truncate leading-tight mt-0.5 ${row.isManagement ? 'text-slate-600 font-medium' : 'text-slate-500'}`}>
                                {row.position}
                              </span>
                            )}
                          </td>
                          <td
                            className="sticky left-[252px] bg-white group-hover:bg-slate-50 z-10 px-1.5 py-2 text-center font-figure font-medium text-[13px] text-slate-800 tabular-nums border-r border-slate-100 w-[68px] min-w-[68px] max-w-[68px] whitespace-nowrap"
                            title={row.staffId || undefined}
                          >
                            {row.staffId || '—'}
                          </td>
                          <td
                            className="sticky left-[320px] bg-white group-hover:bg-slate-50 z-10 px-2 py-2 text-center font-mono text-xs text-slate-600 shadow-[2px_0_4px_rgba(0,0,0,0.06)] border-r border-slate-200/70 font-normal w-[56px] min-w-[56px] max-w-[56px]"
                            title={`${row.branchId} - ${cleanBranchName(row.branchName)}`}
                          >
                            {fmtBranchCode(row.branchId)}
                          </td>

                          {/* Day cells 1..N */}
                          {row.days.map((d) => {
                            const dayMeta = matrixDaysMap.get(d.dayNum);
                            const isHol = dayMeta?.isHoliday;
                            const isWk = dayMeta?.isWeekend;
                            const hasTasks = d.count > 0;

                            let tooltip = '';
                            if (isHol) {
                              tooltip = hasTasks
                                ? `🎉 ${row.staffName} (ID: ${row.staffId}) · Branch ${row.branchId}\n${d.isoDay} (${dayMeta?.dayOfWeek}): ${fmtDay(d.count)} ${dayUnit} completed\n🇰🇭 ${dayMeta?.holidayName} (Cambodian Public Holiday · tasks still count toward KPI)\nPOS: ${d.raw?.posTasks || 0} · SB: ${d.raw?.sbTasks || 0} · KHQR: ${d.raw?.khqrTasks || 0} · CC: ${d.raw?.ccTasks || 0}${mvBoothNote(d.raw)}`
                                : `🎉 0 tasks · 🇰🇭 ${dayMeta?.holidayName} (Cambodian Public Holiday)`;
                            } else if (isWk) {
                              tooltip = hasTasks
                                ? `⚠️ ${row.staffName} (ID: ${row.staffId}) · Branch ${row.branchId}\n${d.isoDay} (${dayMeta?.dayOfWeek}): ${fmtDay(d.count)} ${dayUnit} completed\nWeekend (${dayMeta?.dayOfWeek} · tasks still count toward KPI)\nPOS: ${d.raw?.posTasks || 0} · SB: ${d.raw?.sbTasks || 0} · KHQR: ${d.raw?.khqrTasks || 0} · CC: ${d.raw?.ccTasks || 0}${mvBoothNote(d.raw)}`
                                : `Weekend (${dayMeta?.dayOfWeek} · tasks still count toward KPI)`;
                            } else {
                              tooltip = d.raw
                                ? `${row.staffName} (ID: ${row.staffId}) · Branch ${row.branchId}\n${d.isoDay} (${dayMeta?.dayOfWeek}): ${fmtDay(d.count)} ${dayUnit}\nPOS: ${d.raw.posTasks} · SB: ${d.raw.sbTasks} · KHQR: ${d.raw.khqrTasks} · CC: ${d.raw.ccTasks}${mvBoothNote(d.raw)}`
                                : `${row.staffName} · ${d.isoDay} (${dayMeta?.dayOfWeek}): 0 tasks`;
                            }

                            return (
                              <td
                                key={d.dayNum}
                                className={`px-1 py-1.5 text-center w-[52px] min-w-[52px] max-w-[52px] transition-colors ${
                                  isHol || isWk
                                              ? 'bg-amber-50/40 border-r border-slate-100'
                                              : 'border-r border-slate-100'
                                }`}
                                title={tooltip}
                              >
                                {hasTasks ? (
                                  <span
                                    className={`text-[11.5px] tabular-nums ${
                                      isHol || isWk
                                        ? 'text-amber-800 font-normal'
                                        : d.count >= 25
                                        ? 'text-[#1d5c55] font-semibold'
                                        : d.count >= 10
                                        ? 'text-slate-600 font-normal'
                                        : 'text-slate-400 font-normal'
                                    }`}
                                  >
                                    {fmtDay(d.count)}
                                  </span>
                                ) : (
                                  <span className="text-slate-300 text-xs font-light select-none" title={isHol ? (dayMeta?.holidayName || 'Holiday') : undefined}>·</span>
                                )}
                              </td>
                            );
                          })}

                          {/* Summary Columns */}
                          <td className="px-3 py-2 text-center tabular-nums font-normal text-slate-900 border-l border-slate-200/60">
                            {fmtDay(row.monthTotalTasks)}
                          </td>
                          <td className="px-2 py-2 text-center tabular-nums font-normal text-slate-700">
                            {row.dailyAvg}
                          </td>
                          <td className="px-2 py-2 text-center tabular-nums font-normal text-slate-500">
                            {row.isManagement ? '—' : fmtInt(row.target)}
                          </td>
                          <td className="px-2 py-2 text-center tabular-nums font-normal text-slate-900">
                            {row.isManagement ? <span className="text-slate-400">—</span> : (
                              <span title={`Pacing target so far: ${row.pacingTarget} tasks (${row.pacingPct}% pacing for Day ${pacingInfo.elapsedWorkDays}/${pacingInfo.totalWorkDays})`}>
                                {row.targetPct}%
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <RatingBadge rating={row.rating} pacingPct={row.pacingPct} title={row.isManagement ? 'Management level staff are exempt from individual field KPIs' : `Pacing: ${row.pacingPct}% (${fmtDay(row.monthTotalTasks)} / ${row.pacingTarget} ${dayUnit} pacing target for Day ${pacingInfo.elapsedWorkDays}/${pacingInfo.totalWorkDays})`} />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {sortedDailyStaffRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100/90 font-medium text-slate-800 border-t-2 border-slate-300 text-[12px]">
                      <td
                        colSpan={4}
                        className="sticky left-0 bg-slate-100 z-10 px-3 py-2.5 text-left font-medium text-slate-900 shadow-[2px_0_4px_rgba(0,0,0,0.06)] border-r border-slate-300"
                      >
                        Total Across All Staff ({sortedDailyStaffRows.length}{sortedDailyStaffRows.some((r) => r.isManagement) ? ` · ${sortedDailyStaffRows.filter((r) => !r.isManagement).length} Field Officers` : ''})
                      </td>

                      {matrixDays.map((d) => {
                        const count = matrixStaffDayTotals.totalsByDay[d.dayNum] || 0;
                        const countLabel = count > 0 ? fmtDay(count) : '·';
                        return (
                          <td
                            key={d.dayNum}
                            className={`px-1 py-2 text-center w-[52px] min-w-[52px] max-w-[52px] tabular-nums text-[11px] whitespace-nowrap ${
                              d.isHoliday || d.isWeekend
                                          ? 'bg-amber-100/50 text-amber-900 font-medium border-r border-slate-200'
                                          : 'border-r border-slate-200 ' + (count > 0 ? 'text-slate-900 font-medium' : 'text-slate-400 font-light')
                            }`}
                            title={`All staff on ${d.isoDay} (${d.dayOfWeek}${d.isHoliday ? ` · HOL: ${d.holidayName}` : ''}): ${fmtDay(count)} ${dayUnit}`}
                          >
                            {countLabel}
                          </td>
                        );
                      })}

                      <td className="px-3 py-2.5 text-center tabular-nums font-normal text-slate-800 border-l border-slate-300 text-xs" title={`Total KPI-eligible ${dayUnit} on official working days`}>
                        {fmtDay(matrixStaffDayTotals.allGrandTotal)}
                      </td>
                      <td className="px-2 py-2.5 text-center tabular-nums font-normal text-slate-700 text-xs" title="Average tasks per official working day">
                        {matrixStaffDayTotals.avgDailyTotal}
                      </td>
                      {(() => {
                        const fieldStaffCount = sortedDailyStaffRows.filter((r) => !r.isManagement).length;
                        const totalFieldTarget = Math.round((data?.targets?.staffDailyTarget ?? 5) * (monthWorkDaysSummary.workDays) * fieldStaffCount);
                        return (
                          <>
                            <td className="px-2 py-2.5 text-center tabular-nums text-slate-500 text-xs" title={`Target based on ${fieldStaffCount} field officers (management exempt)`}>
                              {fmtInt(totalFieldTarget)}
                            </td>
                            <td className="px-2 py-2.5 text-center tabular-nums font-medium text-slate-900 text-xs">
                              {totalFieldTarget > 0
                                ? `${Math.round((matrixStaffDayTotals.allGrandTotal / totalFieldTarget) * 100)}%`
                                : '0%'}
                            </td>
                          </>
                        );
                      })()}
                      <td className="px-3 py-2.5 text-center">
                        <span className="text-[11px] text-slate-500 font-medium">Month Total</span>
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <Pager pg={dailyStaffPg} label="staff members" />
          </>
        ) : (
          <>
            <div className="overflow-x-auto overflow-y-hidden w-full overscroll-x-contain">
              <div className={`${activeTaskMeta ? 'min-w-[1180px]' : 'min-w-[1080px]'} w-full`}>
                <div className={`${activeTaskMeta ? KPI_STAFF_TASK_GRID : KPI_STAFF_GRID} glass-table-thead navy-header-bar bg-[#002F4A] text-white text-[10.5px] font-semibold uppercase tracking-wide px-3 py-2.5`}>
                  <span className="text-center text-white/80">No.</span>
                  <SortableHeader wrap label="Staff" sortKey="staffName" activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} />
                  <SortableHeader wrap label="Staff ID" sortKey="staffId" activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'asc')); }} align="center" />
                  <SortableHeader wrap label="Branch" sortKey="branchName" activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} />
                  {activeTaskMeta && (
                    <SortableHeader
                      wrap
                      label={activeTaskMeta.label}
                      title={`Selected task: ${activeTaskMeta.label} — click to sort`}
                      sortKey="selectedTask"
                      activeKey={staffSortKey === 'totalPoints' ? 'selectedTask' : staffSortKey}
                      dir={staffSortDir}
                      onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }}
                      align="center"
                      className="text-sky-200"
                    />
                  )}
                  <SortableHeader wrap label="POS Terminal" title="Sort by POS Terminal" sortKey={isTaskMode ? 'posTasks' : 'posPoints'} activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Sound Box" title="Sort by Sound Box" sortKey={isTaskMode ? 'sbTasks' : 'sbPoints'} activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="KHQR" title="Sort by KHQR" sortKey={isTaskMode ? 'khqrTasks' : 'khqrPoints'} activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Credit Card" title="Sort by Credit Card" sortKey={isTaskMode ? 'ccTasks' : 'ccPoints'} activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Merchant Visit" title="Sort by Merchant Visit" sortKey={isTaskMode ? 'mvTasks' : 'mvPoints'} activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label="Booth Event" title="Sort by Booth Event (booth days / booth points after sharing)" sortKey={isTaskMode ? 'boothTasks' : 'boothPoints'} activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label={isTaskMode ? 'Pts' : 'Tasks'} sortKey={isTaskMode ? 'totalPoints' : 'totalTasks'} activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="center" />
                  <SortableHeader wrap label={isTaskMode ? 'Total Tasks' : 'Total Pts'} sortKey={isTaskMode ? 'totalTasks' : 'totalPoints'} activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="right" className="pr-1" />
                  <SortableHeader wrap label="Target" title={activeTargets.label} sortKey="targetPct" activeKey={staffSortKey} dir={staffSortDir} onSort={(k) => { setStaffSortKey(k); setStaffSortDir((d) => (staffSortKey === k ? (d === 'asc' ? 'desc' : 'asc') : 'desc')); }} align="right" className="pl-1 pr-1.5" />
                  <span className="text-slate-200 pl-2">Status</span>
                  <span />
                </div>

                <div className="divide-y divide-slate-100 silk-rows">
                  {statusFilteredStaff.length === 0 ? (
                    <div className="p-10 text-center text-sm text-slate-500">No staff records match the current filters.</div>
                  ) : (
                    statusFilteredStaff.slice(staffPg.start, staffPg.drawEnd).map((s, i) => {
                      const rank = staffPg.start + i + 1;
                      const isOpen = openStaff === s.staffId;
                      const stTaskMetric = activeTaskMeta ? getTaskMetric(s, activeTaskMeta.code, rmFor(s.isRegional)) : null;
                      return (
                        <div key={s.staffId} className="hover:bg-slate-50/80 transition-colors">
                          <button
                            type="button"
                            onClick={() => setOpenStaff((o) => (o === s.staffId ? null : s.staffId))}
                            aria-expanded={isOpen}
                            className={`${activeTaskMeta ? KPI_STAFF_TASK_GRID : KPI_STAFF_GRID} w-full text-left px-3 py-2.5 text-[13px] text-slate-700 cursor-pointer`}
                          >
                            <span className="text-center tabular-nums text-xs text-slate-400">{rank}</span>
                            <span
                              className="min-w-0 block"
                              title={`${s.staffName}${s.staffId ? ` (${s.staffId})` : ''}${s.position ? ` · ${s.position}` : ''}`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                {s.isManagement && (
                                  <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden />
                                )}
                                <span className="text-slate-900 font-medium break-words leading-snug">{s.staffName}</span>
                              </span>
                              {s.position && (
                                <span className={`text-[11px] break-words block leading-tight mt-0.5 ${s.isManagement ? 'text-slate-600 font-medium' : 'text-slate-500'}`}>
                                  {s.position}
                                </span>
                              )}
                            </span>
                            <span className="text-center font-figure font-medium text-[13px] text-slate-800 tabular-nums whitespace-nowrap">
                              {s.staffId || '—'}
                            </span>
                            <span
                              className="min-w-0 block"
                              title={`${cleanBranchName(s.branchName)}${s.branchId && s.branchId !== 'UNASSIGNED' ? ` (${fmtBranchCode(s.branchId)})` : ''}`}
                            >
                              <span className="block break-words font-medium text-slate-900 leading-snug">
                                {cleanBranchName(s.branchName)}
                              </span>
                              <span className="block font-mono text-[11px] text-slate-400 tabular-nums leading-tight mt-0.5">
                                {branchCodeLine(s.branchId, s.branchName)}
                              </span>
                            </span>
                            {stTaskMetric && (
                              <span className="text-center tabular-nums bg-[#eaf4f2]/70 text-[#1d5c55] rounded-md py-0.5 px-1">
                                <TaskPtsCell tasks={stTaskMetric.count} pts={stTaskMetric.points} mode={metricMode} emphasis />
                              </span>
                            )}
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={s.posTasks} pts={s.posPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={s.sbTasks} pts={s.sbPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={s.khqrTasks} pts={s.khqrPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={s.ccTasks} pts={s.ccPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={s.mvTasks} pts={s.mvPoints} mode={metricMode} /></span>
                            <span className="text-center tabular-nums"><TaskPtsCell tasks={s.boothTasks} pts={s.boothPoints} mode={metricMode} signed /></span>
                            <span className="text-center tabular-nums text-slate-600">
                              {isTaskMode ? fmtPts(s.totalPoints) : fmtInt(s.totalTasks)}
                            </span>
                            <span className="text-right tabular-nums font-figure font-medium text-[#002F4A] whitespace-nowrap pr-1">
                              {isTaskMode ? fmtInt(s.totalTasks) : fmtPts(s.totalPoints)}
                            </span>
                            <span className="min-w-0 pl-1 pr-1.5"><TargetBar pct={s.targetPct} points={s.totalPoints} target={s.effectiveTarget} pacingPct={s.pacingPct} pacingTarget={s.pacingTarget} isManagement={s.isManagement} /></span>
                            <span className="min-w-0 pl-2 flex items-center"><RatingBadge rating={s.rating} pacingPct={s.pacingPct} title={`Pacing: ${s.pacingPct}% (${fmtPts(s.totalPoints)} / ${fmtPts(s.pacingTarget)} pts ${periodPacing.pacingRatio < 1 ? `pacing target for Day ${periodPacing.elapsedWorkDays}/${periodPacing.totalWorkDays}` : 'target for this period'})`} /></span>
                            <ChevronDown className={`w-4 h-4 text-slate-400 justify-self-end transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                          </button>

                          <AnimatePresence initial={false}>
                            {isOpen && (
                              <motion.div
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -6, transition: { duration: 0.14 } }}
                                transition={SPRING}
                                className="px-4 pb-4 pt-2 bg-slate-50/60 border-t border-slate-100"
                              >
                                <SubCategoryMiniGrid raw={s} ruleMap={ruleMap} mode={metricMode} highlightCode={activeTaskMeta?.code} />
                                <div className="mt-2.5 flex flex-wrap items-center gap-4 text-xs text-slate-500">
                                  <span>POS rejected: <span className="text-slate-800">{s.posRejected}</span> / {s.posSubmitted}</span>
                                  <span>Sound Box rejected: <span className="text-slate-800">{s.sbRejected}</span> / {s.sbSubmitted}</span>
                                  <span>KHQR blocked submits: <span className="text-slate-800">{s.khqrFailed}</span></span>
                                  <span>Credit Card rejected: <span className="text-slate-800">{s.ccRejected}</span> / {s.ccSubmitted}</span>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
              </div>
              <Pager pg={staffPg} label="staff members" />
            </>
          )}
        </div>
    )}
  </section>
  ), [activeMonthlyBaseRows.length, activeTargets.label, activeTargets.staff, activeTaskMeta, availableMatrixYears, availableMonths, branchPg, branchSortDir, branchSortKey, branchSubView, categoryFilter, dailyBranchPg, dailyMatrixMonth, dailySortDir, dailySortKey, dailyStaffPg, dailyStaffSortDir, dailyStaffSortKey, data, dayUnit, deferredQuery, enrichedStaff, exportBranchCsv, exportDailyBranchCsv, exportDailyStaffCsv, exportMonthlyCsv, exportStaffCsv, filteredBranches.length, filteredStaff.length, fmtDay, handleStaffLevelChange, handleStatusFilterChange, handleTableModeChange, isMatrixPending, isTaskMode, loading, loadingOlderDays, matrixDayTotals.allGrandTotal, matrixDayTotals.avgDailyTotal, matrixDayTotals.totalsByDay, matrixDays, matrixDaysMap, matrixStaffDayTotals.allGrandTotal, matrixStaffDayTotals.avgDailyTotal, matrixStaffDayTotals.totalsByDay, matrixStatusCounts, matrixTabItems, matrixTabValue, metricMode, monthWorkDaysSummary.daysInMonth, monthWorkDaysSummary.weekdayHolidays, monthWorkDaysSummary.weekendDays, monthWorkDaysSummary.workDays, monthlyMatrixData.levelCounts.all, monthlyMatrixData.levelCounts.field, monthlyMatrixData.levelCounts.hoSupport, monthlyMatrixData.levelCounts.regSupport, monthlyMatrixData.levelCounts.management, monthlyMatrixData.levelCounts.teamLead, monthlyMatrixMeta, monthlyMatrixYear, monthlyPg, monthlySortDir, monthlySortKey, monthlyTotals.avgPerMonth, monthlyTotals.byMonth, monthlyTotals.byMonthPoints, monthlyTotals.byMonthTasks, monthlyTotals.grandPoints, monthlyTotals.grandTasks, monthlyTotals.grandTotal, monthlyTotals.pct, monthlyTotals.totalTargetPerMonth, needsOlderDays, olderCovered, olderDaysError, openBranch, openStaff, pacingInfo.elapsedWorkDays, pacingInfo.totalWorkDays, periodPacing, headerTargetEl, query, rmFor, ruleMap, sortedDailyBranchRows, sortedDailyStaffRows, sortedMonthlyRows, staffLevelFilter, staffPg, staffSortDir, staffSortKey, staffSubView, statusFilter, statusFilteredBranches, statusFilteredStaff, stepDailyMonth, stepMatrixYear, tableMode, tableTaskFilterEl, taskFilter, trackedMatrixMonthCount, triggerToast, view]);

  return (
    <div className="flex flex-col gap-6 sm:gap-7 apple-tab-panel" aria-label="KPI Performance">
      {/* ───────────── 1. HERO HEADER & 6 BIG KPI CARDS (Push Configuring Hub Backdrop Style) ───────────── */}
      {statsSection}

      {/* ───────────── Navigation & Filter Bar ───────────── */}
      {navSection}

      {/* ───────────── Executive Graphs & Charts (Push Configuring Hub Backdrop Style) ───────────── */}
      <div className={showSection('all') ? 'contents' : 'hidden'}>
        {loading && !data ? (
          <KpiChartsSkeleton />
        ) : (
          <AfterPaint order={1} minHeight={556}>
          {chartsSection}
          </AfterPaint>
        )}
      </div>

      {/* ───────────── Most KPI Types Consumed (Push Configuring Hub Backdrop Style) ───────────── */}
      <div className={showSection('all') ? 'contents' : 'hidden'}>
        <AfterPaint order={2} minHeight={249}>
        {typesSection}
        </AfterPaint>
      </div>

      {/* ───────────── Combined Institutional Leaderboard (Top 10 Staff & Branch Switchable) ───────────── */}
      <div className={showSection('all') || showSection('top10') ? 'contents' : 'hidden'}>
        <AfterPaint order={view === 'all' ? 2 : 1} minHeight={420}>
        {top10Section}
        </AfterPaint>
      </div>

      {/* ───────────── Overall Performance Breakdown by Daily, Weekly, Monthly & Quarterly ───────────── */}
      <div className={showSection('all') || showSection('timeline') ? 'contents' : 'hidden'}>
        <AfterPaint order={view === 'all' ? 3 : 1} minHeight={timelineExpanded ? 1100 : 480}>
        {timelineSection}
        </AfterPaint>
      </div>

      {/* ───────────── KPI Performance by Branch & Staff (Switchable Combined Table) ───────────── */}
      <div className={showSection('all') || showSection('branches') || showSection('staff') ? 'contents' : 'hidden'}>
        {tableSection}
      </div>

      {/* Floating bottom-right All / Phnom Penh / Regional and By Points / Task Count switches, shown once scrolled past the top header */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {showFloatingMetricToggle && (
            <motion.div
              key="kpi-floating-metric-toggle"
              initial={{ opacity: 0, y: 16, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.94 }}
              transition={SPRING}
              className="fixed bottom-5 right-5 sm:bottom-6 sm:right-6 z-40 rounded-[22px] sm:rounded-full p-1 bg-white/92 backdrop-blur-md border border-slate-200/90 shadow-[0_14px_36px_-8px_rgba(15,23,42,0.22)] ring-1 ring-slate-900/5 flex flex-col sm:flex-row items-end sm:items-center gap-1"
              data-kpi-floating-switches
            >
              {/* (3 Dec 2026) the region filter travels with the page too */}
              <InstantPillTabs
                value={regionView}
                onChange={handleRegionViewChange}
                items={regionTabItems}
                ariaLabel="KPI region quick switch"
                trackCls={`${CAPSULE_TRACK_CLS} shrink-0 whitespace-nowrap`}
                btnCls="relative px-3 py-1.5 rounded-full text-xs cursor-pointer transition-colors duration-150 inline-flex items-center gap-1.5"
                layoutId="kpi-region-pill-floating"
                transition={SPRING}
              />
              <InstantPillTabs
                value={metricMode}
                onChange={handleMetricModeChange}
                items={metricModeItems}
                ariaLabel="KPI metric mode quick switch"
                trackCls={`${CAPSULE_TRACK_CLS} shrink-0 whitespace-nowrap`}
                btnCls="relative px-3 py-1.5 rounded-full text-xs cursor-pointer transition-colors duration-150 inline-flex items-center gap-1.5"
                layoutId="kpi-metric-mode-pill-floating"
                transition={SPRING}
              />
              {renderPeriodControl('float')}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
};

/* ───────────── Custom High-Readability Institutional Chart Tooltips & Axis Ticks ───────────── */

/* ───────────── Helper Sub-Components ───────────── */

const TaskPtsCell: React.FC<{
  tasks?: number;
  pts: number;
  mode?: KpiMetricMode;
  align?: 'center' | 'right';
  decimalTasks?: boolean;
  emphasis?: boolean;
  /** (27 Nov 2026) Booth Event: points can be below zero (the booth's share minus tasks already counted elsewhere) */
  signed?: boolean;
}> = React.memo(({ tasks = 0, pts, mode = 'points', align = 'center', decimalTasks = false, emphasis = false, signed = false }) => {
  const isTasks = mode === 'tasks';
  const val = isTasks ? tasks : pts;
  const alignCls = align === 'right' ? 'text-right' : 'text-center';
  if (signed && !isTasks && val < 0) {
    return (
      <span
        className={`font-figure tabular-nums block w-full whitespace-nowrap ${alignCls} text-rose-700 font-medium`}
        title={`${fmtPts(pts)} pts · ${fmtInt(tasks)} booth ${tasks === 1 ? 'day' : 'days'} - booth points after sharing, minus this person's own task points that day (already counted in their own columns)`}
      >
        −{fmtPts(-val)}
      </span>
    );
  }
  if (val <= 0) {
    return (
      <span className={`text-slate-300 font-light block w-full select-none ${alignCls}`}>
        —
      </span>
    );
  }
  const taskStr = decimalTasks ? fmtPts(tasks) : fmtInt(tasks);
  const taskUnit = tasks === 1 ? 'task' : 'tasks';
  const ptsStr = fmtPts(pts);
  const primaryColor = emphasis ? 'text-[#002F4A] font-semibold' : 'text-slate-800 font-medium';
  return (
    <span
      className={`font-figure tabular-nums block w-full whitespace-nowrap ${alignCls} ${primaryColor}`}
      title={`${ptsStr} pts · ${taskStr} ${taskUnit}`}
    >
      {isTasks ? taskStr : ptsStr}
    </span>
  );
});
TaskPtsCell.displayName = 'TaskPtsCell';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const KpiTooltipCategories: React.FC<{ row: any; isTasks: boolean }> = ({ row, isTasks }) => {
  const fmt = (tasks: number, pts: number) => (isTasks ? `${fmtInt(tasks || 0)} tasks` : `${fmtPts(pts || 0)} pts`);
  const mvVal = isTasks ? (row.mvTasks ?? 0) : (row.mvPoints ?? 0);
  const boothVal = isTasks ? (row.boothTasks ?? 0) : (row.boothPoints ?? 0);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-slate-600"><span className="w-2 h-2 rounded-xs bg-[#184e77]" />POS Terminal</span>
        <span className="text-slate-900 tabular-nums">{fmt(row.posTasks, row.posPoints)}</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-slate-600"><span className="w-2 h-2 rounded-xs bg-[#4F518C]" />Sound Box</span>
        <span className="text-slate-900 tabular-nums">{fmt(row.sbTasks, row.sbPoints)}</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-slate-600"><span className="w-2 h-2 rounded-xs bg-[#1e6091]" />KHQR</span>
        <span className="text-slate-900 tabular-nums">{fmt(row.khqrTasks, row.khqrPoints)}</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-slate-600"><span className="w-2 h-2 rounded-xs bg-[#f59e0b]" />Credit Card</span>
        <span className="text-slate-900 tabular-nums">{fmt(row.ccTasks, row.ccPoints)}</span>
      </div>
      {mvVal > 0 && (
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-600"><span className="w-2 h-2 rounded-xs bg-[#2d6a4f]" />Merchant Visit</span>
          <span className="text-slate-900 tabular-nums">{fmt(row.mvTasks, row.mvPoints)}</span>
        </div>
      )}
      {boothVal !== 0 && (
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-600"><span className="w-2 h-2 rounded-xs bg-[#b5446e]" />Booth Event</span>
          <span className="text-slate-900 tabular-nums">{fmt(row.boothTasks, row.boothPoints)}</span>
        </div>
      )}
    </div>
  );
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CustomTrendTooltip: React.FC<any> = React.memo(({ active, payload, label, metricMode = 'points' }: any) => {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  const isTasks = metricMode === 'tasks';
  const tasksPerStaff = row.activeStaff > 0 ? Math.round((row.totalTasks / row.activeStaff) * 10) / 10 : 0;
  return (
    <div className="rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-md p-3.5 shadow-xl text-xs min-w-[242px] pointer-events-none">
      <div className="flex items-center justify-between gap-4 pb-1.5 mb-2 border-b border-slate-100">
        <span className="font-semibold text-slate-900">{label}</span>
        <span className="font-figure font-bold text-[#004e75] tabular-nums">
          {isTasks ? `${fmtInt(row.totalTasks)} tasks` : `${fmtPts(row.totalPoints)} pts`}
        </span>
      </div>
      {(row.holidayName || row.isWeekend) && (
        <div
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 mb-2 rounded-md border text-[10.5px] font-semibold ${
            row.holidayName
              ? 'bg-amber-50 border-amber-200/90 text-amber-800'
              : 'bg-slate-100/90 border-slate-200/90 text-slate-600'
          }`}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: row.holidayName ? '#d97706' : '#64748b' }}
          />
          <span>
            {row.holidayName
              ? `Holiday${row.dayOfWeek ? ` (${row.dayOfWeek})` : ''} · ${row.holidayName}${row.isWeekend ? ' · Weekend' : ''}`
              : `Weekend${row.dayOfWeek ? ` · ${row.dayOfWeek}` : ''}`}
          </span>
        </div>
      )}
      <KpiTooltipCategories row={row} isTasks={isTasks} />
      <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-4 text-[11px] text-slate-500">
        <span>{row.activeStaff} active staff · {row.activeBranches} branches</span>
        <span className="text-slate-700 font-medium shrink-0">
          {isTasks ? `${fmtPts(tasksPerStaff)} tasks/staff` : `${fmtPts(row.ptsPerStaff)} pts/staff`}
        </span>
      </div>
    </div>
  );
});
CustomTrendTooltip.displayName = 'CustomTrendTooltip';

/* ───────────── Helper Sub-Components ───────────── */

const KpiCardSkeleton: React.FC = () => (
  <div className="flex flex-col justify-between p-4.5 sm:p-5 rounded-2xl border border-slate-200/90 bg-white shadow-2xs min-h-[142px]">
    <div className="flex items-center justify-between gap-2.5">
      <div className="skeleton h-3.5 w-24 rounded-md" />
      <div className="skeleton w-9.5 h-9.5 rounded-xl shrink-0" />
    </div>
    <div className="my-2.5">
      <div className="skeleton h-7 w-28 rounded-lg" />
    </div>
    <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
      <div className="skeleton h-3 w-32 rounded-md" />
      <div className="skeleton h-4 w-14 rounded-md shrink-0" />
    </div>
  </div>
);

const KpiChartsSkeleton: React.FC = () => (
  <section className="relative overflow-hidden rounded-2xl p-4 border shadow-2xs bg-slate-100 border-slate-200/90" aria-label="Loading KPI charts">
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/90 p-4 min-h-[390px] flex flex-col justify-between">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="skeleton h-4 w-48 rounded-md" />
          <div className="skeleton h-6 w-32 rounded-lg" />
        </div>
        <div className="flex items-center gap-4 py-2">
          <div className="skeleton h-3 w-20 rounded" />
          <div className="skeleton h-3 w-20 rounded" />
          <div className="skeleton h-3 w-20 rounded" />
          <div className="skeleton h-3 w-20 rounded" />
        </div>
        <div className="h-[220px] w-full flex items-end gap-3 px-2 pt-4">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (   // (25 Nov 2026) axis labels only: no fake bars while loading
            <div key={i} className="flex-1 flex flex-col gap-1 items-center h-full justify-end">
              <div className="skeleton h-2.5 w-6 rounded mt-1" />
            </div>
          ))}
        </div>
      </div>
      <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/90 p-4 min-h-[390px] flex flex-col justify-between">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="skeleton h-4 w-36 rounded-md" />
          <div className="skeleton h-3.5 w-16 rounded" />
        </div>
        <div className="space-y-3 py-3">
          {[88, 74, 65, 55, 48, 40, 32].map((w, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="skeleton h-3 w-20 rounded shrink-0" />
              <div className="skeleton h-4 rounded-md flex-1" style={{ width: `${w}%` }} />
              <div className="skeleton h-3 w-10 rounded shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  </section>
);

const KPI_SKEL_WIDTHS = ['76%', '84%', '78%', '66%', '80%', '72%', '82%', '68%'] as const;

const KpiTableSkeleton: React.FC<{ rows?: number }> = ({ rows = 8 }) => (
  <div className="divide-y divide-slate-100 loading-in" role="status" aria-label="Loading performance rows">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="px-4 py-3 flex items-center gap-4 min-h-[50px]">
        <div className="skeleton h-3 w-5 rounded shrink-0" />
        <div className="space-y-1.5 min-w-[160px] flex-1 max-w-[260px]">
          <div className="skeleton h-3.5 rounded" style={{ width: KPI_SKEL_WIDTHS[i % KPI_SKEL_WIDTHS.length] }} />
          <div className="skeleton h-2.5 w-24 rounded" />
        </div>
        <div className="skeleton h-3 w-10 rounded shrink-0 hidden md:block" />
        <div className="skeleton h-3 w-12 rounded shrink-0 hidden md:block" />
        <div className="skeleton h-3 w-12 rounded shrink-0 hidden md:block" />
        <div className="skeleton h-3 w-14 rounded shrink-0 hidden lg:block" />
        <div className="skeleton h-3.5 w-16 rounded shrink-0 ml-auto" />
        <div className="skeleton h-5 w-20 rounded-full shrink-0" />
      </div>
    ))}
  </div>
);

const BigKpiCard: React.FC<{
  label: string;
  value?: string;
  valueNode?: React.ReactNode;
  sub?: string;
  icon: React.ElementType;
  accentColor?: 'blue' | 'emerald' | 'amber' | 'violet' | 'rose';
  badge?: string;
  onClick?: () => void;
  active?: boolean;
  staggerIndex?: number;
}> = React.memo(({ label, value, valueNode, sub, icon: Icon, accentColor = 'blue', badge, onClick, active, staggerIndex = 0 }) => {
  const theme = {
    blue: {
      iconBg: 'bg-sky-50 text-sky-600 border-sky-100',
    },
    emerald: {
      iconBg: 'bg-emerald-50 text-emerald-600 border-emerald-100',
    },
    violet: {
      iconBg: 'bg-violet-50 text-violet-600 border-violet-100',
    },
    amber: {
      iconBg: 'bg-amber-50 text-amber-600 border-amber-100',
    },
    rose: {
      iconBg: 'bg-[#b5446e]/10 text-[#b5446e] border-[#b5446e]/20',
    },
  }[accentColor];

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{ '--silk-i': staggerIndex } as React.CSSProperties}
      className={`relative flex flex-col justify-between p-4 2xl:p-5 rounded-2xl border bg-white shadow-2xs transition-all duration-200 text-left cursor-pointer min-h-[142px] hover:border-slate-300 hover:shadow-md hover:-translate-y-0.5 group silk-lift ${
        active ? 'border-[#1e5b88] ring-2 ring-sky-100' : 'border-slate-200/90'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide truncate">
          {label}
        </span>
        <div className={`w-8.5 h-8.5 2xl:w-9.5 2xl:h-9.5 rounded-xl flex items-center justify-center border shrink-0 transition-transform group-hover:scale-105 ${theme.iconBg}`}>
          <Icon className="w-4.5 h-4.5 2xl:w-5 2xl:h-5" />
        </div>
      </div>

      <div className="my-2">
        <div className="font-figure text-[26px] 2xl:text-[28px] font-semibold tracking-tight tabular-nums leading-tight text-slate-700 truncate">
          {valueNode ?? (value === undefined ? '—' : value)}
        </div>
      </div>

      <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-600">
        <span className="truncate font-medium text-slate-700" title={sub}>
          {sub || '—'}
        </span>
        {badge ? (
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 shrink-0 border border-slate-200/60">
            {badge}
          </span>
        ) : null}
      </div>
    </button>
  );
});
BigKpiCard.displayName = 'BigKpiCard';

const RankBadge: React.FC<{ rank: number }> = ({ rank }) => {
  if (rank === 1) return <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold text-xs tabular-nums shrink-0">1</span>;
  if (rank === 2) return <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-semibold text-xs tabular-nums shrink-0">2</span>;
  if (rank === 3) return <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-orange-50 text-orange-700 border border-orange-200 font-semibold text-xs tabular-nums shrink-0">3</span>;
  return <span className="inline-flex items-center justify-center w-6 h-6 text-xs font-medium text-slate-500 tabular-nums shrink-0">{rank}</span>;
};

const MiniMixBar: React.FC<{ pos: number; sb: number; khqr: number; cc: number; mv?: number; booth?: number; total: number }> = ({ pos, sb, khqr, cc, mv = 0, booth = 0, total }) => {
  if (total <= 0) return null;
  const pPos = (pos / total) * 100;
  const pSb = (sb / total) * 100;
  const pKhqr = (khqr / total) * 100;
  const pCc = (cc / total) * 100;
  const pMv = (mv / total) * 100;
  const pBooth = (booth / total) * 100;
  return (
    <div
      className="w-20 h-2 rounded-full bg-slate-100 overflow-hidden flex gap-[1px]"
      title={`POS: ${fmtPts(pos)} pts · Sound Box: ${fmtPts(sb)} pts · KHQR: ${fmtPts(khqr)} pts · Credit Card: ${fmtPts(cc)} pts${mv > 0 ? ` · MV: ${fmtPts(mv)} pts` : ''}${booth ? ` · Booth Event: ${fmtPts(booth)} pts` : ''}`}
    >
      {pPos > 0 && <div className="bg-[#184e77] h-full" style={{ width: `${pPos}%` }} />}
      {pSb > 0 && <div className="bg-[#4F518C] h-full" style={{ width: `${pSb}%` }} />}
      {pKhqr > 0 && <div className="bg-[#1e6091] h-full" style={{ width: `${pKhqr}%` }} />}
      {pCc > 0 && <div className="bg-[#f59e0b] h-full" style={{ width: `${pCc}%` }} />}
      {pMv > 0 && <div className="bg-[#2d6a4f] h-full" style={{ width: `${pMv}%` }} />}
      {pBooth > 0 && <div className="bg-[#b5446e] h-full" style={{ width: `${pBooth}%` }} />}
    </div>
  );
};

const SortIcon: React.FC<{ active: boolean; dir: 'asc' | 'desc' }> = ({ active, dir }) => {
  if (!active) {
    return <ArrowUpDown className="w-2.5 h-2.5 opacity-0 group-hover:opacity-60 transition-opacity shrink-0" aria-hidden />;
  }
  return dir === 'asc' ? (
    <ArrowUp className="w-3 h-3 text-sky-300 shrink-0" aria-hidden />
  ) : (
    <ArrowDown className="w-3 h-3 text-sky-300 shrink-0" aria-hidden />
  );
};

const SortableHeader: React.FC<{
  label: string;
  sortKey: string;
  activeKey: string;
  dir: 'asc' | 'desc';
  onSort: (key: string) => void;
  align?: 'left' | 'right' | 'center';
  className?: string;
  title?: string;
  icon?: React.ReactNode;
  /** (27 Nov 2026) the label may take two lines (narrow figure columns) */
  wrap?: boolean;
}> = ({ label, sortKey, activeKey, dir, onSort, align = 'left', className = '', title, icon, wrap = false }) => {
  const active = activeKey === sortKey;
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      title={title || `Sort by ${label} (${active ? (dir === 'asc' ? 'ascending' : 'descending') : 'click to sort'})`}
      className={`inline-flex items-center gap-1 min-w-0 max-w-full overflow-hidden cursor-pointer select-none transition-colors group uppercase tracking-wide ${
        align === 'right' ? 'justify-end text-right w-full' : align === 'center' ? 'justify-center text-center w-full' : 'justify-start text-left w-full'
      } ${active ? 'text-white font-semibold' : 'text-white/85 hover:text-white font-semibold'} ${className}`}
    >
      {icon}
      <span className={wrap ? 'whitespace-normal break-words leading-tight' : 'truncate'}>{label}</span>
      {active ? (
        dir === 'asc' ? (
          <ArrowUp className="w-3 h-3 text-sky-300 shrink-0" aria-hidden />
        ) : (
          <ArrowDown className="w-3 h-3 text-sky-300 shrink-0" aria-hidden />
        )
      ) : (
        <ArrowUpDown className="w-2.5 h-2.5 hidden group-hover:inline-block opacity-75 transition-opacity shrink-0" aria-hidden />
      )}
    </button>
  );
};

/**
 * (29 Nov 2026) KPI Performance -> Sub-Category breakdown category tabs. The tapped tab shows as selected at once (its own
 * small state); the page's category filter follows in a transition, so on a slow computer the highlight no longer waits for
 * every KPI table to redraw (~200 ms at 4x slower CPU before).
 */
type SubCatTabItem = { id: 'ALL' | KpiViewCategory; label: string; catStyle: { dot: string } | null; count: number };
const SubCatCategoryTabs = React.memo(function SubCatCategoryTabs({ value, onChange, items }: {
  value: 'ALL' | KpiViewCategory;
  onChange: (next: 'ALL' | KpiViewCategory) => void;
  items: SubCatTabItem[];
}) {
  const [shown, setShown] = useState(value);
  useEffect(() => { setShown(value); }, [value]);
  return (
    <div role="tablist" aria-label="Filter tasks by category" className={`${CAPSULE_TRACK_CLS} flex-wrap`}>
      {items.map(({ id, label, catStyle, count }) => {
        const active = shown === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              const next = active && id !== 'ALL' ? 'ALL' : id;
              setShown(next);
              runAfterPaint(() => onChange(next));
            }}
            className={`relative px-3 py-1.5 rounded-full text-xs transition-colors cursor-pointer select-none outline-none inline-flex items-center gap-1.5 ${
              active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
            }`}
          >
            {active && (
              <PillMotion layoutId={SHARED_LAYOUT_IDS.KPI_SUBCAT_CATEGORY_PILL} aria-hidden transition={SPRING_TAB_PILL} className={CAPSULE_PILL_CLS} />
            )}
            <span className={`w-2 h-2 rounded-full relative z-10 shrink-0 transition-colors ${catStyle ? catStyle.dot : 'bg-[#004e75]'}`} />
            <span className="relative z-10">{label}</span>
            <span className={`relative z-10 text-[10.5px] px-1.5 py-0.2 rounded-full font-mono transition-colors ${active ? CAPSULE_COUNT_ACTIVE_CLS : CAPSULE_COUNT_INACTIVE_CLS}`}>
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
});

/**
 * (29 Nov 2026) KPI Performance -> Branch & Staff Performance Matrix: the matrix tabs, the Level tabs and the By Points /
 * Task Count switch. The tapped tab shows as selected at once (its own small state); the page follows in a transition, so
 * on a slow computer the highlight no longer waits for the KPI tables to redraw (650-820 ms at 4x slower CPU before).
 * A change made elsewhere (a KPI card, Clear filters) still moves the highlight: `value` always wins when it changes.
 */
type InstantTabItem<T extends string> = { id: T; title?: string; render: (active: boolean) => React.ReactNode };
/** Run `fn` once the browser has painted the next frame, so a highlight set just before shows first (the KPI page's
 *  own redraw is one long piece of work that cannot pause for a paint). */
function runAfterPaint(fn: () => void) {
  if (typeof requestAnimationFrame !== 'function') { fn(); return; }
  requestAnimationFrame(() => fn());
}
function useInstantValue<T>(value: T): [T, (v: T) => void] {
  const [shown, setShown] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setShown(value); }
  return [shown, setShown];
}
function InstantPillTabsInner<T extends string>({ value, onChange, items, ariaLabel, trackCls, btnCls, layoutId, transition, trackRef }: {
  value: T;
  onChange: (next: T) => void;
  items: InstantTabItem<T>[];
  ariaLabel: string;
  trackCls: string;
  btnCls: string;
  layoutId: string;
  transition: typeof SPRING;
  trackRef?: React.Ref<HTMLDivElement>;
}) {
  const [shown, setShown] = useInstantValue(value);
  return (
    <div ref={trackRef} className={trackCls} role="tablist" aria-label={ariaLabel}>
      {items.map((it) => {
        const active = shown === it.id;
        return (
          <button
            key={it.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={it.title}
            onClick={() => {
              if (active) return;
              setShown(it.id);
              runAfterPaint(() => onChange(it.id));
            }}
            className={`${btnCls} ${active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS}`}
          >
            {active && <PillMotion layoutId={layoutId} aria-hidden transition={transition} className={CAPSULE_PILL_CLS} />}
            {it.render(active)}
          </button>
        );
      })}
    </div>
  );
}
const InstantPillTabs = React.memo(InstantPillTabsInner) as typeof InstantPillTabsInner;

/** (29 Nov 2026) A filter list (Task / Status) that shows the picked choice at once while the table follows in a transition.
 *  Before, React put the old choice back on screen until the table had redrawn. */
function InstantSelect({ value, onChange, className, children, ...rest }: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'className'> & {
  value: string;
  onChange: (next: string) => void;
  className: (shown: string) => string;
}) {
  const [shown, setShown] = useInstantValue(value);
  return (
    <select
      {...rest}
      value={shown}
      onChange={(e) => {
        const next = e.target.value;
        setShown(next);
        runAfterPaint(() => onChange(next));
      }}
      className={className(shown)}
    >
      {children}
    </select>
  );
}

const TargetBar: React.FC<{
  pct: number;
  points?: number;
  target?: number;
  pacingPct?: number;
  pacingTarget?: number;
  isManagement?: boolean;
  title?: string;
}> = React.memo(({ pct, points, target, pacingPct, pacingTarget, isManagement, title }) => {
  if (isManagement) {
    const mgtTooltip =
      title ||
      `Management: no individual field KPI target (Completed: ${points !== undefined ? fmtPts(points) : '0'} pts)`;
    return (
      <div className="flex items-center justify-end min-w-0" title={mgtTooltip}>
        <span className="text-[12px] text-slate-400">—</span>
      </div>
    );
  }
  const tooltip =
    title ||
    (points !== undefined && target !== undefined
      ? `${pct}% of target (${fmtPts(points)} / ${fmtPts(target)} pts)${pacingPct !== undefined && pacingTarget !== undefined ? ` · Pacing: ${pacingPct}% (${fmtPts(points)} / ${fmtPts(pacingTarget)} pts)` : ''}`
      : `${pct}% of target`);
  return (
    // (27 Nov 2026) the percentage only (the bar was removed to save space)
    <div className="min-w-0 text-right" title={tooltip}>
      <span className="text-[12px] font-figure font-medium tabular-nums text-slate-700 whitespace-nowrap">{pct}%</span>
    </div>
  );
});
TargetBar.displayName = 'TargetBar';

const RatingBadge: React.FC<{ rating: KpiRating; pacingPct?: number; title?: string }> = React.memo(({ rating, pacingPct, title }) => {
  const hoverTitle = title || (pacingPct !== undefined ? `Pacing: ${pacingPct}% against elapsed days` : undefined);
  if (rating === 'Management (Exempt)') {
    return (
      <span
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap bg-slate-100 text-slate-600 border border-slate-200/90"
        title={title || "Management level (Branch Manager, Supervisor, Team Lead, Head, Admin) — no frontline field KPI target"}
      >
        <ShieldCheck className="w-3 h-3 text-slate-500 shrink-0" aria-hidden />
        <span>Management</span>
      </span>
    );
  }
  if (rating === 'Outstanding') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap bg-emerald-50 text-emerald-700 border border-emerald-200/90" title={hoverTitle}>
        <Sun className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden />
        <span>Outstanding</span>
      </span>
    );
  }
  if (rating === 'Meet Target') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap bg-teal-50 text-teal-700 border border-teal-200/90" title={hoverTitle}>
        <CheckSquare className="w-3 h-3 text-teal-600 shrink-0" aria-hidden />
        <span>Meet Target</span>
      </span>
    );
  }
  if (rating === 'Near/Below Target') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap bg-amber-50 text-amber-700 border border-amber-200/90" title={hoverTitle}>
        <Diamond className="w-3 h-3 text-amber-600 shrink-0" aria-hidden />
        <span>Near/Below Target</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap bg-rose-50 text-rose-700 border border-rose-200/90" title={hoverTitle}>
      <X className="w-3 h-3 text-rose-600 shrink-0" aria-hidden />
      <span>Needs Improvement</span>
    </span>
  );
});
RatingBadge.displayName = 'RatingBadge';

const SubCategoryMiniGrid: React.FC<{ raw: KpiRawCounts; ruleMap: Map<string, KpiPointRule>; mode?: KpiMetricMode; highlightCode?: string }> = ({ raw, ruleMap, mode = 'points', highlightCode }) => {
  const isTasks = mode === 'tasks';
  const posOpMaint = Number(raw.extra?.['POS_MAINT']) || Number(raw.posMaint) || 0;
  const sbMaintenanceCount = Number(raw.extra?.['SB_MAINTENANCE']) || 0;
  const cells: { code: string; label: string; n: number; pts: number }[] = [
    { code: 'POS_INSTALL', label: 'POS Install', n: raw.posInstall, pts: raw.posInstall * rulePts(ruleMap, 'POS_INSTALL') },
    { code: 'POS_REPLACE', label: 'POS Replace', n: raw.posReplace, pts: raw.posReplace * rulePts(ruleMap, 'POS_REPLACE') },
    { code: 'POS_BATTERY', label: 'POS Battery', n: raw.posBattery, pts: raw.posBattery * rulePts(ruleMap, 'POS_BATTERY') },
    { code: 'POS_MAINT', label: 'POS Op. Support', n: posOpMaint, pts: posOpMaint * rulePts(ruleMap, 'POS_MAINT') },
    { code: 'SB_INSTALL', label: 'SB Install', n: raw.sbInstall, pts: raw.sbInstall * rulePts(ruleMap, 'SB_INSTALL') },
    { code: 'SB_REPLACE', label: 'SB Replace', n: raw.sbReplace, pts: raw.sbReplace * rulePts(ruleMap, 'SB_REPLACE') },
    { code: 'SB_MAINTENANCE', label: 'SB Maintenance', n: sbMaintenanceCount, pts: sbMaintenanceCount * rulePts(ruleMap, 'SB_MAINTENANCE') },
    { code: 'SB_MAINT', label: 'SB Op. Support', n: raw.sbMaint, pts: raw.sbMaint * rulePts(ruleMap, 'SB_MAINT') },
    { code: 'SB_RETURN', label: 'SB Return', n: raw.sbReturn, pts: raw.sbReturn * rulePts(ruleMap, 'SB_RETURN') },
    { code: 'KHQR_INSTALL', label: 'KHQR Install', n: raw.khqrInstall, pts: raw.khqrInstall * rulePts(ruleMap, 'KHQR_INSTALL') },
    { code: 'KHQR_REPLACE', label: 'KHQR Replace', n: raw.khqrReplace, pts: raw.khqrReplace * rulePts(ruleMap, 'KHQR_REPLACE') },
    { code: 'KHQR_PRINT_LAMINATE', label: 'KHQR Print & Laminate', n: raw.khqrInstall + raw.khqrReplace, pts: (raw.khqrInstall + raw.khqrReplace) * rulePts(ruleMap, 'KHQR_PRINT_LAMINATE') },
    { code: 'CC_PRIMARY', label: 'CC Primary', n: raw.ccPrimary, pts: raw.ccPrimary * rulePts(ruleMap, 'CC_PRIMARY') },
    { code: 'CC_SUPP', label: 'CC Supp.', n: raw.ccSupp, pts: raw.ccSupp * rulePts(ruleMap, 'CC_SUPP') },
  ].filter((c) => ruleMap.size === 0 || ruleMap.has(c.code));
  for (const [code, n] of Object.entries(raw.extra || {})) {
    if (!n || code === 'POS_MAINT' || code === 'SB_MAINTENANCE' || (ruleMap.size > 0 && !ruleMap.has(code))) continue;
    const rule = ruleMap.get(code);
    const label = rule?.subCategory || code.replace(/^MV_|^POS_|^SB_/, '').replace(/_/g, ' ');
    const pts = n * (rulePts(ruleMap, code) || (rule?.points ?? 1));
    cells.push({ code, label, n, pts });
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
      {cells.map((c) => {
        const isHi = highlightCode === c.code;
        return (
          <div
            key={c.code}
            className={`rounded-lg border px-2.5 py-1.5 transition-colors ${
              isHi
                ? 'border-[#1d5c55] bg-[#eaf4f2] ring-1 ring-[#1d5c55]/25'
                : 'border-slate-200 bg-white'
            }`}
          >
            <div className={`text-[10px] uppercase tracking-wider ${isHi ? 'text-[#1d5c55] font-semibold' : 'text-slate-500'}`}>{c.label}</div>
            <div className={`text-xs font-semibold tabular-nums mt-0.5 ${isHi ? 'text-[#1d5c55]' : 'text-slate-900'}`}>
              {isTasks ? (
                <>{fmtInt(c.n)} <span className={`text-[10.5px] font-normal ${isHi ? 'text-[#1d5c55]/80' : 'text-slate-500'}`}>tasks</span></>
              ) : (
                <>{fmtPts(c.pts)} <span className={`text-[10.5px] font-normal ${isHi ? 'text-[#1d5c55]/80' : 'text-slate-500'}`}>pts</span></>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

/**
 * (3 Dec 2026, speed) The search box keeps its own text, so every key shows at once; the page (hundreds of rows,
 * charts) follows 160 ms after the last key, as a background update. A change from outside (Clear filters) is shown.
 */
const KpiSearchInput = React.memo(function KpiSearchInput({ value, onCommit, label = 'Search branch or staff', placeholder = 'Search branch or staff…' }: { value: string; onCommit: (v: string) => void; label?: string; placeholder?: string }) {
  const [text, setText] = useState(value);
  const [, startSearch] = useTransition();
  const timer = useRef<number | null>(null);
  const sent = useRef(value);
  useEffect(() => {
    if (value !== sent.current) { sent.current = value; setText(value); }
  }, [value]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  const commit = (v: string) => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      sent.current = v;
      startSearch(() => onCommit(v));
    }, v ? 160 : 0);
  };
  return (
    <input
      aria-label={label}
      value={text}
      onChange={(e) => { setText(e.target.value); commit(e.target.value); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { if (timer.current) window.clearTimeout(timer.current); timer.current = null; sent.current = text; startSearch(() => onCommit(text)); } }}
      placeholder={placeholder}
      className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200/90 bg-slate-50/70 focus:bg-white outline-none focus:border-slate-400 text-slate-800 placeholder:text-slate-400 font-medium transition"
    />
  );
});
