/**
 * (4 Dec 2026) HO Support tasks. HO Support staff have no task in the Merchant Visit app, so an admin records their work
 * in the portal (sidebar -> Back Office KPI). Each HO task is a KPI rule "MV_HO_<NAME>", made in Settings -> KPI Points
 * & Rules ("Back Office task") with its own points and category; an entry is saved as Merchant Visit task(s) of that staff member, so every KPI figure counts it the
 * same way as a phone app task. Database: 20261204_01_mv_4_13_ho_support_staff_zone_leads.sql.
 */
import { supabase } from '../lib/supabase';
import { emitPortalSync } from '../utils/portalSync';

export interface HoTask {
  code: string;
  name: string;
  points: number;
  pointsRegional: number | null;
  active: boolean;
}
export interface HoStaff {
  staffId: string;
  name: string;
  branch: string;
}
/** The signed-in portal user (SQL 20261204_03): every portal user records only their own daily KPI.
 *  inKpi: the Staff ID is in the KPI staff list (only then the tasks count in KPI Performance).
 *  days: how far back an entry can be dated. */
export interface HoMe {
  staffId: string;
  name: string;
  inKpi: boolean;
  days: number;
}
export interface HoEntry {
  batch: string;
  staffId: string;
  staffName: string;
  code: string;
  task: string;
  qty: number;
  day: string;
  note: string;
  recordedBy: string;
  at: string;
}

export const HO_SQL_MSG = 'Run the SQL of 4 Dec 2026 (20261204_01_mv_4_13_ho_support_staff_zone_leads.sql) first.';
export const HO_SQL3_MSG = 'My Daily KPI needs the SQL 20261204_03_my_daily_kpi_all_users.sql. Please ask Super Admin to run it.';
const missing = (m: string) => /ho_support_setup|ho_entry_|does not exist|schema cache/i.test(m);

/** A Back Office task's KPI code (made in Settings -> KPI Points & Rules, "Back Office task"). */
export const isHoTaskCode = (code: string): boolean => /^MV_HO_[A-Z0-9_]+$/.test(String(code || ''));

/** The KPI code of an HO task name: "Stock count" -> MV_HO_STOCK_COUNT ('' = not a usable name). */
export function hoTaskCode(name: string): string {
  const core = String(name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!core) return '';
  return ('MV_HO_' + core).slice(0, 40).replace(/_+$/, '');
}

export async function fetchHoSetup(): Promise<{ tasks: HoTask[]; staff: HoStaff[]; me: HoMe | null }> {
  const { data, error } = await supabase.rpc('ho_support_setup');
  if (error) throw new Error(missing(error.message) ? HO_SQL_MSG : error.message);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d: any = data || {};
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tasks: (Array.isArray(d.tasks) ? d.tasks : []).map((t: any) => ({
      code: String(t.code || ''), name: String(t.name || ''), points: Number(t.points) || 0,
      pointsRegional: t.points_regional == null ? null : Number(t.points_regional), active: t.active !== false,
    })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    staff: (Array.isArray(d.staff) ? d.staff : []).map((s: any) => ({
      staffId: String(s.staff_id || ''), name: String(s.name || s.staff_id || ''), branch: String(s.branch || ''),
    })).filter((s: HoStaff) => s.staffId),
    // null: the SQL of 20261204_03 is not run yet (no in_kpi) -> the page asks for it
    me: d.me && d.me.staff_id && 'in_kpi' in d.me ? {
      staffId: String(d.me.staff_id), name: String(d.me.name || d.me.staff_id), inKpi: d.me.in_kpi === true,
      days: Number(d.me.days) || 7,
    } : null,
  };
}

export async function fetchHoEntries(days = 31): Promise<HoEntry[]> {
  const { data, error } = await supabase.rpc('ho_entry_list', { p: { days } });
  if (error) throw new Error(missing(error.message) ? HO_SQL_MSG : error.message);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list: any[] = Array.isArray((data as any)?.entries) ? (data as any).entries : [];
  return list.map((e) => ({
    batch: String(e.batch || ''), staffId: String(e.staff_id || ''), staffName: String(e.staff_name || ''), code: String(e.code || ''),
    task: String(e.task || ''), qty: Number(e.qty) || 0, day: String(e.day || ''), note: String(e.note || ''),
    recordedBy: String(e.recorded_by || ''), at: String(e.at || ''),
  })).filter((e) => e.batch);
}

export async function addHoEntry(e: { staffId: string; code: string; date: string; qty: number; note: string }): Promise<{ batch: string; added: number }> {
  const { data, error } = await supabase.rpc('ho_entry_add', { p: { staff_id: e.staffId, code: e.code, date: e.date, qty: e.qty, note: e.note } });
  if (error) throw new Error(missing(error.message) ? HO_SQL_MSG : error.message);
  emitPortalSync(['mv', 'kpi'], { broadcast: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { batch: String((data as any)?.batch || ''), added: Number((data as any)?.added) || 0 };
}

export async function deleteHoEntry(batch: string): Promise<number> {
  const { data, error } = await supabase.rpc('ho_entry_delete', { p: { batch } });
  if (error) throw new Error(missing(error.message) ? HO_SQL_MSG : error.message);
  emitPortalSync(['mv', 'kpi'], { broadcast: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return Number((data as any)?.deleted) || 0;
}
