/**
 * (2 Dec 2026) Merchant Visit staff (the Staff tab of the Merchant Visit app), mirrored in the portal: Phnom Penh AND
 * Regional staff. KPI Performance and the Dashboard use it to know each staff member's region; Staff Directory shows it
 * with a "Sync from Merchant Visit" button. The list lives in the database (public.mv_staff, read by mv_staff_list) and
 * is sent by the app itself: when its Staff tab changes, once a day, and within 5 minutes after the Sync button.
 */
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { emitPortalSync } from '../utils/portalSync';

export type MvRegion = 'Phnom Penh' | 'Regional';

export interface MvStaff {
  staffId: string;
  name: string;
  branchText: string;
  branchId: string;
  supervisor: string;
  region: MvRegion;
  active: boolean;
  manager: boolean;
  zoneLead: boolean;
  /** false: no longer in the Staff tab (kept for the KPI history) */
  inSheet: boolean;
  firstSeen: string;
  updatedAt: string;
  /** (3 Dec 2026) Telegram handle without "@" ('' = none), for @mentions; set in Staff Directory › Merchant Visit Staff */
  telegram: string;
}

export interface MvStaffSyncState {
  requestedAt: string | null;
  requestedBy: string | null;
  lastSyncAt: string | null;
  lastCount: number | null;
  lastRegional: number | null;
  lastResult: { staff?: number; regional?: number; added?: number; changed?: number; removed?: number } | null;
  /** (03 Dec 2026) when the Merchant Visit app last checked in (its 5-minute timer, 4.12.1+; null: never) */
  lastPollAt: string | null;
  /** what it said then: its version, the staff in its Staff tab, its last problem ('' = none) */
  lastPoll: { version: string; staff: number | null; error: string } | null;
}

export interface MvStaffData {
  staff: MvStaff[];
  state: MvStaffSyncState;
  /** false: the database function is not there yet (SQL of 2 Dec 2026 not run) */
  ready: boolean;
}

export const MV_STAFF_EVENT = 'portal:mv-staff';
const LS_KEY = 'mv_staff_v1';
const EMPTY_STATE: MvStaffSyncState = { requestedAt: null, requestedBy: null, lastSyncAt: null, lastCount: null, lastRegional: null, lastResult: null, lastPollAt: null, lastPoll: null };

let cache: MvStaffData | null = (() => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    if (!raw) return null;
    const v = JSON.parse(raw) as MvStaffData;
    return v && Array.isArray(v.staff) ? v : null;
  } catch {
    return null;
  }
})();
let cacheAt = 0;
let inflight: Promise<MvStaffData> | null = null;

/* eslint-disable @typescript-eslint/no-explicit-any */
const mapStaff = (r: any): MvStaff => ({
  staffId: String(r.staff_id || '').trim(),
  name: String(r.name || '').trim(),
  branchText: String(r.branch_text || ''),
  branchId: String(r.branch_id || ''),
  supervisor: String(r.supervisor || ''),
  region: r.region === 'Regional' ? 'Regional' : 'Phnom Penh',
  active: r.active !== false,
  manager: !!r.manager,
  zoneLead: !!r.zone_lead,
  inSheet: r.in_sheet !== false,
  firstSeen: String(r.first_seen || ''),
  updatedAt: String(r.updated_at || ''),
  telegram: String(r.telegram || '').trim().replace(/^@+/, ''),
});
const mapState = (s: any): MvStaffSyncState => ({
  requestedAt: s?.requested_at || null,
  requestedBy: s?.requested_by || null,
  lastSyncAt: s?.last_sync_at || null,
  lastCount: s?.last_count ?? null,
  lastRegional: s?.last_regional ?? null,
  lastResult: s?.last_result || null,
  lastPollAt: s?.last_poll_at || null,
  lastPoll: s?.last_poll
    ? { version: String(s.last_poll.version || ''), staff: s.last_poll.staff ?? null, error: String(s.last_poll.error || '') }
    : null,
});
/* eslint-enable @typescript-eslint/no-explicit-any */

export function getCachedMvStaff(): MvStaffData | null {
  return cache;
}

function store(d: MvStaffData) {
  cache = d;
  cacheAt = Date.now();
  try { localStorage.setItem(LS_KEY, JSON.stringify(d)); } catch { /* storage full / blocked: memory copy only */ }
  try { window.dispatchEvent(new CustomEvent(MV_STAFF_EVENT)); } catch { /* not in a browser */ }
}

/** The list from the database (a copy younger than 2 minutes is reused unless `force`). */
export function fetchMvStaff(force = false): Promise<MvStaffData> {
  if (!force && cache && Date.now() - cacheAt < 120_000) return Promise.resolve(cache);
  if (inflight) return inflight;
  inflight = (async () => {
    const { data, error } = await supabase.rpc('mv_staff_list');
    if (error) {
      if (/mv_staff_list|does not exist|schema cache/i.test(error.message)) {
        const d: MvStaffData = { staff: cache?.staff || [], state: cache?.state || EMPTY_STATE, ready: false };
        cache = d; cacheAt = Date.now();
        return d;
      }
      throw new Error(error.message);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d: any = data || {};
    const out: MvStaffData = {
      staff: (Array.isArray(d.staff) ? d.staff : []).map(mapStaff).filter((s: MvStaff) => s.staffId),
      state: mapState(d.state),
      ready: true,
    };
    store(out);
    return out;
  })().finally(() => { inflight = null; });
  return inflight;
}

/** Staff Directory → "Sync from Merchant Visit": the app sends its Staff tab within 5 minutes. */
export async function requestMvStaffSync(): Promise<MvStaffSyncState> {
  const { data, error } = await supabase.rpc('mv_staff_request_sync');
  if (error) {
    if (/mv_staff_request_sync|does not exist|schema cache/i.test(error.message)) {
      throw new Error('Run the SQL of 2 Dec 2026 (20261202_01_regional_staff_and_kpi.sql) first.');
    }
    throw new Error(error.message);
  }
  const st = mapState(data);
  if (cache) store({ ...cache, state: { ...cache.state, ...st } });
  emitPortalSync(['staff'], { broadcast: true, skipInvalidate: true });
  return st;
}

/**
 * (4 Dec 2026) Deletes staff from the Merchant Visit staff list (Admin). Their KPI history is kept (tasks stay under
 * their Staff ID). A staff member still in the app's Staff tab comes back with the next sync.
 */
export async function deleteMvStaff(staffIds: string[]): Promise<{ deleted: number; stillInApp: number }> {
  const ids = [...new Set(staffIds.map((x) => String(x || '').trim()).filter(Boolean))];
  if (!ids.length) return { deleted: 0, stillInApp: 0 };
  const { data, error } = await supabase.rpc('mv_staff_delete', { p: { staff_ids: ids } });
  if (error) {
    if (/mv_staff_delete|does not exist|schema cache/i.test(error.message)) {
      throw new Error('Run the SQL of 4 Dec 2026 (20261204_01_mv_4_13_ho_support_staff_zone_leads.sql) first.');
    }
    throw new Error(error.message);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d: any = data || {};
  const gone = new Set<string>(Array.isArray(d.ids) ? d.ids.map(String) : ids);
  if (cache) store({ ...cache, staff: cache.staff.filter((s) => !gone.has(s.staffId)) });
  emitPortalSync(['staff', 'kpi'], { broadcast: true });
  return { deleted: Number(d.deleted) || 0, stillInApp: Number(d.still_in_app) || 0 };
}

/**
 * (3 Dec 2026) Saves a staff member's Telegram handle ('' removes it). Admin / Super Admin.
 * The list in memory is updated at once and every open screen is told.
 */
export async function setMvStaffTelegram(staffId: string, telegram: string): Promise<string> {
  const clean = String(telegram || '').trim().replace(/^@+/, '');
  if (clean && !/^[A-Za-z0-9_]{3,64}$/.test(clean)) {
    throw new Error('A Telegram handle has 3 to 64 letters, digits or _ (no spaces).');
  }
  const { data, error } = await supabase.rpc('mv_staff_set_telegram', { p: { staff_id: staffId, telegram: clean } });
  if (error) {
    if (/mv_staff_set_telegram|does not exist|schema cache/i.test(error.message)) {
      throw new Error('Run the SQL of 3 Dec 2026 (20261203_07_kpi_staff_follow_mv.sql) first.');
    }
    throw new Error(error.message);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const saved = String((data as any)?.telegram || '');
  if (cache) {
    store({ ...cache, staff: cache.staff.map((x) => (x.staffId === staffId ? { ...x, telegram: saved } : x)) });
  }
  emitPortalSync(['staff'], { broadcast: true, skipInvalidate: true });
  return saved;
}

/**
 * (3 Dec 2026) Telegram handle by staff ID and by name (both lower case), from the Merchant Visit staff list -
 * the one place handles are kept (no longer on the portal accounts).
 */
export function mvTelegramMap(d: MvStaffData | null): Map<string, string> {
  const m = new Map<string, string>();
  (d?.staff || []).forEach((s) => {
    if (!s.telegram) return;
    m.set(s.staffId.toLowerCase(), s.telegram);
    if (s.name) m.set(s.name.toLowerCase(), s.telegram);
  });
  return m;
}

/** staff ID (lower case) → region, for every staff member in the list (also those no longer in the Staff tab). */
export function mvStaffRegionMap(d: MvStaffData | null): Map<string, MvRegion> {
  const m = new Map<string, MvRegion>();
  (d?.staff || []).forEach((s) => m.set(s.staffId.toLowerCase(), s.region));
  return m;
}

/** The list for a screen: the saved copy at once, the fresh one when it arrives (and after each sync). */
export function useMvStaff(): MvStaffData | null {
  const [d, setD] = useState<MvStaffData | null>(() => cache);
  useEffect(() => {
    let alive = true;
    const onUpd = () => { if (alive) setD(cache); };
    window.addEventListener(MV_STAFF_EVENT, onUpd);
    void fetchMvStaff().then((x) => { if (alive) setD(x); }).catch(() => undefined);
    return () => { alive = false; window.removeEventListener(MV_STAFF_EVENT, onUpd); };
  }, []);
  return d;
}
