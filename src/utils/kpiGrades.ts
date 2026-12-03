// (3 Dec 2026) Regional KPI grades A / B / C: one colour per grade (letter badge, picker, counts)
import type { KpiGradeId } from '../services/kpiService';

export const GRADE_TONE: Record<KpiGradeId, { badge: string; ring: string; soft: string; text: string; active: string }> = {
  A: { badge: 'bg-emerald-600 text-white', ring: 'border-emerald-200', soft: 'bg-emerald-50', text: 'text-emerald-700', active: 'bg-emerald-600 text-white border-emerald-600' },
  B: { badge: 'bg-sky-600 text-white', ring: 'border-sky-200', soft: 'bg-sky-50', text: 'text-sky-700', active: 'bg-sky-600 text-white border-sky-600' },
  C: { badge: 'bg-amber-500 text-white', ring: 'border-amber-200', soft: 'bg-amber-50', text: 'text-amber-700', active: 'bg-amber-500 text-white border-amber-500' },
};
