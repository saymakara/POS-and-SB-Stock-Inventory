import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { Device, Requisition, HistoricalMerchantRecord, LifecycleStage, ArrangedDeviceItem, Branch } from '../types';
import { normalizeMid } from '../utils/display';
import { reportCaughtError } from '../utils/errorLogger';
import { isFresh, markFresh, clearFresh, setLiveSync } from '../utils/freshness';
import { getCachedDevicePage, setCachedDevicePage, makeDevicePageKey, clearInventoryCache } from './inventoryCache';
import { FieldScope, PHNOM_PENH_BRANCH_CODE_LIST, countPendingFieldEventsScoped } from '../utils/fieldScope';
import {
  emitPortalSync,
  getPortalTabId,
  registerPortalBroadcastSender,
  registerPortalCacheInvalidator,
  type SyncDomain,
} from '../utils/portalSync';
import { clearOnUserChange, cacheOwner, shareInflight, hasEarly, takeEarly } from '../utils/userScopedCache';

/** Batch size and inter-batch delay for CSV / bulk device inserts (prevents connection pool exhaustion & payload timeouts). */
export const CSV_BATCH_SIZE = 250;
export const CSV_BATCH_DELAY_MS = 30;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A search box text made safe for the database filter (29 Oct 2026). Used by every list search instead of eight copies.
 * Commas and brackets would split the filter, a trailing backslash makes the LIKE pattern invalid (the search then
 * fails with an error), and % * act as wildcards: all become a space, and repeated spaces are collapsed.
 */
export function cleanSearchTerm(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface PaginatedResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Ensures any CONFIGURING device whose `history` already recorded an "App Push Notified" event
 * in the current configuring cycle exposes `pushTrackingId`, `pushDate`, and `pushedBy` even if
 * the push was recorded before `custom_fields.pushTrackingId` was introduced.
 */
export function hydrateDevicePushFromHistory(dev: Device): Device {
  if (dev.stage !== 'CONFIGURING' || (dev.pushTrackingId && dev.pushDate)) {
    return dev;
  }
  const history = Array.isArray(dev.history) ? dev.history : [];
  if (history.length === 0) return dev;

  let pushTrackingId = dev.pushTrackingId || dev.customFields?.pushTrackingId || undefined;
  let pushDate = dev.pushDate || dev.customFields?.pushDate || undefined;
  let pushedBy = dev.pushedBy || dev.customFields?.pushedBy || undefined;

  for (const h of history) {
    if (typeof h !== 'string') continue;
    if (/App Push Notified/i.test(h)) {
      const idMatch = h.match(/Push ID:\s*(PUSH-[A-Z0-9-]+)/i);
      const timeMatch = h.match(/^(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/);
      const officerMatch = h.match(/Officer:\s*([^|—\n]+)/i);
      if (!pushDate && timeMatch?.[1]) {
        const rawTime = timeMatch[1].trim();
        pushDate = rawTime.length === 10 ? `${rawTime} 08:30:00` : rawTime;
      }
      if (!pushTrackingId) {
        if (idMatch?.[1]) {
          pushTrackingId = idMatch[1].trim();
        } else {
          const dSource = pushDate || String(dev.updatedAt || '');
          const dStr = /^\d{4}-\d{2}-\d{2}/.test(dSource) ? dSource.slice(2, 10).replace(/-/g, '') : '261026';
          const sn = String(dev.serial || '');
          let hash = 0;
          for (let i = 0; i < sn.length; i++) {
            hash = ((hash << 5) - hash) + sn.charCodeAt(i);
            hash |= 0;
          }
          pushTrackingId = `PUSH-${dStr}-${String((Math.abs(hash) % 9000) + 1000)}`;
        }
      }
      if (!pushedBy && officerMatch?.[1]) {
        pushedBy = officerMatch[1].trim();
      }
      const nextCf: Record<string, string> = { ...(dev.customFields || {}) };
      if (pushTrackingId) nextCf.pushTrackingId = pushTrackingId;
      if (pushDate) nextCf.pushDate = pushDate;
      if (pushedBy) nextCf.pushedBy = pushedBy;
      return {
        ...dev,
        pushTrackingId,
        pushDate,
        pushedBy,
        customFields: nextCf,
      };
    }
    if (
      /\|\s*(?:Cycle #\d+:\s*)?(?:Branch Reserve|HQ Stock|Head Office|Complete|At Merchant|Hardware Return|Faulty|Lost)\b/i.test(
        h
      )
    ) {
      break;
    }
  }
  return dev;
}

/**
 * Maps Supabase snake_case / postgres schema to application Device type
 */
function mapRowToDevice(row: any): Device {
  const stage = (row.stage || 'HQ_STOCK') as LifecycleStage;
  const cf: Record<string, string> = {};
  Object.entries(row.custom_fields && typeof row.custom_fields === 'object' ? row.custom_fields : {}).forEach(
    ([k, v]) => {
      if (v !== null && v !== undefined) cf[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
    }
  );
  const mapped: Device = {
    installedByStaff: cf.installedByStaff || undefined,
    replacedByStaff: cf.replacedByStaff || undefined,
    returnedByStaff: cf.returnedByStaff || undefined,
    returnedDate: cf.returnedDate || undefined,
    replacementDate: cf.replacementDate || undefined,
    replacedDate: cf.replacedDate || undefined,
    replacedFromSerial: cf.replacedFromSerial || undefined,
    replacedPrevSerial: cf.replacedPrevSerial || undefined,
    pushTrackingId: cf.pushTrackingId || row.push_tracking_id || undefined,
    pushDate: cf.pushDate || row.push_date || undefined,
    pushedBy: cf.pushedBy || row.pushed_by || undefined,
    staffTelegram: cf.staffTelegram || row.staff_telegram || undefined,
    serial: row.serial,
    batterySerial: row.battery_serial || undefined,
    batteryInstalledDate: row.battery_installed_date || undefined,
    type: row.type || 'POS Terminal',
    model: row.model || '',
    stockInDate: row.stock_in_date || '',
    branchId: row.branch_id || '100',
    branchName:
      row.branch_name ||
      (row.branch_id === '100' || !row.branch_id ? 'Head Office' : `Branch Code ${row.branch_id}`),
    staff: row.staff || '',
    stage,
    deploymentStatus:
      row.deployment_status ||
      (stage === 'COMPLETE'
        ? 'Deployed'
        : stage === 'BRANCH_RESERVE' || stage === 'HQ_STOCK'
        ? 'In-Stock (Reserve)'
        : 'In-process'),
    stockStatus: row.stock_status || (stage === 'COMPLETE' ? 'At Merchant' : 'In-Stock'),
    mid: normalizeMid(row.mid),
    tid: row.tid || '',
    merchantName: row.merchant_name || '',
    merchantPhone: row.merchant_phone || '',
    location: row.location || '',
    address: row.address || '',
    deployedDate: row.deployed_date || '',
    returnReason: row.return_reason || '',
    redeployCount: row.redeploy_count || 0,
    hoursInStage: row.hours_in_stage || 0,
    updatedAt: row.updated_at || '',
    note: row.note || '',
    history: Array.isArray(row.history) ? row.history : [],
    archived: Boolean(row.archived),
    integrityHash: row.integrity_hash || undefined,
    customFields: cf,
    rowVersion: typeof row.row_version === 'number' ? row.row_version : Number(row.row_version) || undefined,
  };
  return hydrateDevicePushFromHistory(mapped);
}

/**
 * Maps application Device to Supabase database row format
 */
function mapDeviceToRow(dev: Device): any {
  return {
    serial: dev.serial,
    type: dev.type,
    model: dev.model,
    stage: dev.stage,
    branch_id: dev.branchId,
    branch_name: dev.branchName,
    stock_in_date: dev.stockInDate || null,
    deployed_date: dev.deployedDate || null,
    battery_installed_date: dev.batteryInstalledDate || null,
    battery_serial: dev.batterySerial || null,
    redeploy_count: dev.redeployCount || 0,
    staff: dev.staff || null,
    merchant_name: dev.merchantName || null,
    merchant_phone: dev.merchantPhone || null,
    location: dev.location || null,
    address: dev.address || null,
    mid: normalizeMid(dev.mid) || null,
    tid: dev.tid || null,
    note: dev.note || null,
    history: dev.history || [],
    archived: Boolean(dev.archived),
    custom_fields: Object.assign(
      {},
      dev.customFields || {},
      Object.fromEntries(
        (
          [
            'installedByStaff',
            'replacedByStaff',
            'returnedByStaff',
            'returnedDate',
            'replacementDate',
            'replacedDate',
            'replacedFromSerial',
            'replacedPrevSerial',
            'staffTelegram',
            'pushTrackingId',
            'pushDate',
            'pushedBy',
          ] as const
        )
          .filter((k) => dev[k])
          .map((k) => [k, String(dev[k])])
      )
    ),
    return_reason: dev.returnReason || null,
    deployment_status: dev.deploymentStatus || null,
    stock_status: dev.stockStatus || null,
    hours_in_stage: dev.hoursInStage || 0,
    integrity_hash: dev.integrityHash || null,
    ...(dev.rowVersion ? { row_version: dev.rowVersion } : {}),
  };
}

/**
 * Maps Supabase row to application Requisition type
 */
function mapRowToRequisition(row: any): Requisition {
  return {
    reqId: row.req_id || row.id,
    date: row.date || row.created_at || new Date().toISOString(),
    branchId: row.branch_id || '100',
    branchName: row.branch_name || '',
    staff: row.staff || row.request_officer || '',
    posQty: Number(row.pos_qty) || 0,
    sbQty: Number(row.sb_qty || row.soundbox_qty) || 0,
    reason: row.reason || '',
    status: row.status || 'PENDING_ADMIN',
    arrangedDevices: Array.isArray(row.arranged_devices) ? row.arranged_devices : [],
    type: row.type === 'STOCK_RETURN' ? 'STOCK_RETURN' : 'STOCK_REQUEST',
    returnSerials: Array.isArray(row.return_serials) ? row.return_serials.map(String) : [],
    rejectReason: row.reject_reason || undefined,
    rejectedBy: row.rejected_by || undefined,
    rejectedAt: row.rejected_at || undefined,
    materials: row.materials && typeof row.materials === 'object' ? row.materials : {},
    materialsSent: row.materials_sent && typeof row.materials_sent === 'object' ? row.materials_sent : {},
  };
}

/**
 * Maps application Requisition to Supabase row format
 */
function mapRequisitionToRow(req: Requisition): any {
  return {
    req_id: req.reqId,
    date: req.date,
    branch_id: req.branchId,
    branch_name: req.branchName,
    staff: req.staff,
    pos_qty: req.posQty,
    sb_qty: req.sbQty,
    reason: req.reason,
    status: req.status,
    arranged_devices: req.arrangedDevices || [],
    type: req.type || 'STOCK_REQUEST',
    return_serials: req.returnSerials || [],
    // (5 Nov 2026) sent only when materials were requested, so a request without materials also saves before the migration
    ...(req.materials && Object.keys(req.materials).length ? { materials: req.materials } : {}),
  };
}

/**
 * Strict Server-Side Paginated table reader using Supabase limit() and range(offset, offset + limit - 1).
 * Never downloads the entire dataset to slice locally; only fetches the active page.
 */
async function fetchPaginatedRows(
  table: string,
  orderCol: string,
  options: {
    limit?: number;
    offset?: number;
    ascending?: boolean;
    skipCount?: boolean;
    filters?: (query: any) => any;
  } = {}
): Promise<{ rows: any[]; count: number } | null> {
  const limit = Math.max(1, Math.min(options.limit || 50, 1000));
  const offset = Math.max(0, options.offset || 0);
  const ascending = options.ascending !== false;

  try {
    let q: any = supabase
      .from(table)
      .select('*', options.skipCount ? undefined : { count: 'exact' })
      .order(orderCol, { ascending });

    if (options.filters) {
      q = options.filters(q);
    }

    const { data, error, count } = await q.limit(limit).range(offset, offset + limit - 1);
    if (error) {
      throw error;
    }
    return {
      rows: data || [],
      count: typeof count === 'number' ? count : (data || []).length,
    };
  } catch (err) {
    await reportCaughtError(`fetchPaginatedRows(${table})`, err, { target: table, showPopup: false });
    return null;
  }
}

// -----------------------------------------------------------------------------
// DEVICES API (Strict Server-Side Pagination + Batch 100 Inserts)
// -----------------------------------------------------------------------------

export interface DeviceQueryParams {
  page?: number;
  pageSize?: number;
  stage?: string;
  type?: string;
  branchId?: string;
  search?: string;
  archived?: boolean;
  orderCol?: string;
  ascending?: boolean;
  afterSerial?: string;
}

export interface DeviceStageBreakdown {
  count: number;
  posCount: number;
  sbCount: number;
}

export interface DeviceStageSummary {
  all: number;
  hq: number;
  reserve: number;
  config: number;
  complete: number;
  faulty: number;
  lost: number;
  archived: number;
  byStage: Record<LifecycleStage, DeviceStageBreakdown>;
}

const ALL_LIFECYCLE_STAGES: LifecycleStage[] = [
  'HQ_STOCK',
  'BRANCH_RESERVE',
  'CONFIGURING',
  'COMPLETE',
  'FAULTY',
  'LOST',
];

function createEmptyStageSummary(): DeviceStageSummary {
  return {
    all: 0,
    hq: 0,
    reserve: 0,
    config: 0,
    complete: 0,
    faulty: 0,
    lost: 0,
    archived: 0,
    byStage: {
      HQ_STOCK: { count: 0, posCount: 0, sbCount: 0 },
      BRANCH_RESERVE: { count: 0, posCount: 0, sbCount: 0 },
      CONFIGURING: { count: 0, posCount: 0, sbCount: 0 },
      COMPLETE: { count: 0, posCount: 0, sbCount: 0 },
      FAULTY: { count: 0, posCount: 0, sbCount: 0 },
      LOST: { count: 0, posCount: 0, sbCount: 0 },
    },
  };
}

/**
 * Fetches exact 500K-row server-side stage & hardware-type counts without downloading device rows.
 * Uses RPC `get_device_stage_counts` when deployed, with automatic fallback to indexed PostgREST head count queries.
 */
export async function fetchDeviceStageCountsFromSupabase(
  branchId?: string
): Promise<DeviceStageSummary | null> {
  if (!isSupabaseConfigured) return null;
  if (hasEarly('stage:' + (branchId && branchId !== 'ALL' ? branchId : ''))) { const e = await takeEarly<any>('stage:' + (branchId && branchId !== 'ALL' ? branchId : '')); if (e) return e; }   // (25 Nov 2026) started at sign-in
  const normalizedBranch = branchId && branchId !== 'ALL' ? branchId : null;

  try {
    const { data, error } = await supabase.rpc('get_device_stage_counts', {
      p_branch_id: normalizedBranch,
    });
    if (!error && data && typeof data === 'object') {
      const summary = createEmptyStageSummary();
      summary.archived = Number((data as any).archived) || 0;
      const stagesObj = (data as any).stages || {};
      for (const st of ALL_LIFECYCLE_STAGES) {
        const item = stagesObj[st];
        if (item) {
          const count = Number(item.count) || 0;
          const posCount = Number(item.posCount) || 0;
          const sbCount = Number(item.sbCount) || 0;
          summary.byStage[st] = { count, posCount, sbCount };
          summary.all += count;
        }
      }
      summary.hq = summary.byStage.HQ_STOCK.count;
      summary.reserve = summary.byStage.BRANCH_RESERVE.count;
      summary.config = summary.byStage.CONFIGURING.count;
      summary.complete = summary.byStage.COMPLETE.count;
      summary.faulty = summary.byStage.FAULTY.count;
      summary.lost = summary.byStage.LOST.count;
      return summary;
    }
  } catch {
    // Fallback to head-only exact count queries below if RPC is not yet installed
  }

  try {
    const countQuery = async (opts: { archived: boolean; stage?: LifecycleStage; type?: string }) => {
      let q: any = supabase
        .from('devices')
        .select('serial', { count: 'exact', head: true })
        .eq('archived', opts.archived);
      if (normalizedBranch) q = q.eq('branch_id', normalizedBranch);
      if (opts.stage) q = q.eq('stage', opts.stage);
      if (opts.type) q = q.eq('type', opts.type);
      const { count, error } = await q;
      if (error) throw error;
      return typeof count === 'number' ? count : 0;
    };

    const [totalTableCount, archivedCount, ...stageBreakdowns] = await Promise.all([
      countQuery({ archived: false }),
      countQuery({ archived: true }),
      ...ALL_LIFECYCLE_STAGES.map(async (st) => {
        const [posCount, sbCount] = await Promise.all([
          countQuery({ archived: false, stage: st, type: 'POS Terminal' }),
          countQuery({ archived: false, stage: st, type: 'Sound Box' }),
        ]);
        return { stage: st, count: posCount + sbCount, posCount, sbCount };
      }),
    ]);

    if (totalTableCount > 0 && archivedCount === totalTableCount && stageBreakdowns.every((sb) => sb.posCount === totalTableCount)) {
      return null;
    }

    const summary = createEmptyStageSummary();
    summary.archived = archivedCount;
    for (const item of stageBreakdowns) {
      summary.byStage[item.stage] = {
        count: item.count,
        posCount: item.posCount,
        sbCount: item.sbCount,
      };
      summary.all += item.count;
    }
    summary.hq = summary.byStage.HQ_STOCK.count;
    summary.reserve = summary.byStage.BRANCH_RESERVE.count;
    summary.config = summary.byStage.CONFIGURING.count;
    summary.complete = summary.byStage.COMPLETE.count;
    summary.faulty = summary.byStage.FAULTY.count;
    summary.lost = summary.byStage.LOST.count;
    return summary;
  } catch (err) {
    await reportCaughtError('fetchDeviceStageCountsFromSupabase', err, { showPopup: false });
    return null;
  }
}

export interface PosBatterySummary {
  fleetTotal: number;
  total: number;
  healthy: number;
  replaceSoon: number;
  critical: number;
  fresh0to11: number;
  mid12toWarn: number;
  avgMonthsUsed: number;
  avgLifePct: number;
}

const POS_BATTERY_CACHE_PREFIX = 'pos_battery_summary_v1_';
const posBatteryMemCache = new Map<string, { data: PosBatterySummary; at: number }>();
const posBatteryInflight = new Map<string, Promise<PosBatterySummary | null>>();
let posBatteryRpcSupported: boolean | null = null;

export function clearPosBatterySummaryCache(): void {
  posBatteryMemCache.clear();
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(POS_BATTERY_CACHE_PREFIX)) sessionStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}

registerPortalCacheInvalidator(['devices'], clearPosBatterySummaryCache);
clearOnUserChange(clearPosBatterySummaryCache);

function posBatteryCacheKey(branchIds: string[] | null | undefined, lifespan: number, warn: number): string {
  const scope = branchIds && branchIds.length > 0 ? branchIds.slice().sort().join(',') : 'ALL';
  return `${scope}|${lifespan}|${warn}`;
}

export function getCachedPosBatterySummary(
  branchIds?: string[] | null,
  lifespanMonths = 24,
  warningMonths = 21
): PosBatterySummary | null {
  const key = posBatteryCacheKey(branchIds, lifespanMonths, warningMonths);
  const mem = posBatteryMemCache.get(key);
  if (mem) return mem.data;
  try {
    const raw = sessionStorage.getItem(POS_BATTERY_CACHE_PREFIX + key);
    if (raw) {
      const parsed = JSON.parse(raw) as { data?: PosBatterySummary; at?: number };
      if (parsed?.data && typeof parsed.data.fleetTotal === 'number') {
        posBatteryMemCache.set(key, { data: parsed.data, at: parsed.at || 0 });
        return parsed.data;
      }
    }
  } catch { /* ignore storage errors */ }
  return null;
}

export async function fetchPosBatterySummary(
  branchIds?: string[] | null,
  lifespanMonths = 24,
  warningMonths = 21,
  force = false
): Promise<PosBatterySummary | null> {
  if (!isSupabaseConfigured || posBatteryRpcSupported === false) return null;
  const key = posBatteryCacheKey(branchIds, lifespanMonths, warningMonths);
  const mem = posBatteryMemCache.get(key);
  if (!force && mem && Date.now() - mem.at < 45_000) return mem.data;
  const existing = posBatteryInflight.get(key);
  if (!force && existing) return existing;

  let p!: Promise<PosBatterySummary | null>;
  p = (async (): Promise<PosBatterySummary | null> => {
    try {
      const { data, error } = await supabase.rpc('get_pos_battery_summary', {
        p_branch_ids: branchIds && branchIds.length > 0 ? branchIds : null,
        p_lifespan_months: lifespanMonths,
        p_warning_months: warningMonths,
      });
      if (error || !data || typeof data !== 'object') {
        if (/PGRST202|42883|does not exist|not in the stand-in/i.test(error?.message || '')) {
          posBatteryRpcSupported = false;
        }
        return null;
      }
      posBatteryRpcSupported = true;
      const d = data as Record<string, unknown>;
      const out: PosBatterySummary = {
        fleetTotal: Number(d.fleetTotal) || 0,
        total: Number(d.total) || 0,
        healthy: Number(d.healthy) || 0,
        replaceSoon: Number(d.replaceSoon) || 0,
        critical: Number(d.critical) || 0,
        fresh0to11: Number(d.fresh0to11) || 0,
        mid12toWarn: Number(d.mid12toWarn) || 0,
        avgMonthsUsed: Number(d.avgMonthsUsed) || 0,
        avgLifePct: Number(d.avgLifePct) || 0,
      };
      const entry = { data: out, at: Date.now() };
      posBatteryMemCache.set(key, entry);
      try { sessionStorage.setItem(POS_BATTERY_CACHE_PREFIX + key, JSON.stringify(entry)); } catch { /* ignore */ }
      return out;
    } catch {
      return null;
    } finally {
      if (posBatteryInflight.get(key) === p) posBatteryInflight.delete(key);
    }
  })();
  posBatteryInflight.set(key, p);
  return p;
}

/**
 * Checks an array of candidate CSV serial numbers against the full 500K-row `public.devices` table
 * using B-Tree primary key index `.in('serial', chunk)` lookups in chunks of 200.
 */
export async function checkExistingSerialsOnServer(serials: string[]): Promise<Set<string>> {
  const existing = new Set<string>();
  if (!isSupabaseConfigured || serials.length === 0) return existing;

  const uniqueSerials = Array.from(
    new Set(serials.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))
  );
  const CHUNK_SIZE = 500;

  try {
    const chunks: string[][] = [];
    for (let i = 0; i < uniqueSerials.length; i += CHUNK_SIZE) {
      chunks.push(uniqueSerials.slice(i, i + CHUNK_SIZE));
    }
    await Promise.all(
      chunks.map(async (chunk) => {
        const { data, error } = await supabase
          .from('devices')
          .select('serial')
          .in('serial', chunk);

        if (error) {
          throw error;
        }
        for (const row of data || []) {
          if (row && row.serial) {
            existing.add(String(row.serial).trim().toUpperCase());
          }
        }
      })
    );
  } catch (err) {
    await reportCaughtError('checkExistingSerialsOnServer', err, { showPopup: false });
  }
  return existing;
}

export async function fetchDevicesPageFromSupabase(
  params: DeviceQueryParams = {},
  force = false
): Promise<PaginatedResult<Device> | null> {
  if (!isSupabaseConfigured) return null;
  const pageSize = params.pageSize === 100 ? 100 : 50;
  const page = Math.max(1, params.page || 1);
  const key = makeDevicePageKey(params);
  const hit = getCachedDevicePage(key);
  if (!force && hit && isFresh('inv:p:' + key, 60000)) {
    return {
      rows: hit.rows,
      total: hit.total,
      page: hit.page || page,
      pageSize: hit.pageSize || pageSize,
    };
  }
  const offset = (page - 1) * pageSize;
  const orderCol = params.orderCol || 'serial';
  const ascending = params.ascending !== false;

  const deviceOffset = params.afterSerial ? 0 : offset;
  const res = await fetchPaginatedRows('devices', orderCol, {
    limit: pageSize,
    offset: deviceOffset,
    ascending,
    filters: (q) => {
      let query = q;
      if (params.afterSerial) {
        query = query.gt('serial', params.afterSerial);
      }
      if (params.archived !== undefined) {
        query = query.eq('archived', params.archived);
      }
      if (params.stage && params.stage !== 'ALL') {
        query = query.eq('stage', params.stage);
      }
      if (params.type && params.type !== 'ALL') {
        query = query.eq('type', params.type);
      }
      if (params.branchId && params.branchId !== 'ALL') {
        query = query.eq('branch_id', params.branchId);
      }
      const term = cleanSearchTerm(params.search);
      if (term) {
        query = query.or(
          `serial.ilike.%${term}%,mid.ilike.%${term}%,tid.ilike.%${term}%,merchant_name.ilike.%${term}%,model.ilike.%${term}%,battery_serial.ilike.%${term}%,branch_id.ilike.%${term}%,staff.ilike.%${term}%`
        );
      }
      return query;
    },
  });

  if (!res) return null;
  const result: PaginatedResult<Device> = {
    rows: res.rows.map(mapRowToDevice),
    total: res.count,
    page,
    pageSize,
  };
  setCachedDevicePage(key, result);
  return result;
}

let configuringCache: Device[] | null = null;
export function clearConfiguringCache(): void {
  configuringCache = null;
  clearFresh('devices:configuring');
}

/**
 * Fetches all active devices currently in CONFIGURING stage directly from Supabase.
 * Uses index `idx_devices_stage` to return the complete live app push queue in <10ms,
 * ensuring no configuring devices are missed regardless of overall inventory table size.
 */
export async function fetchConfiguringDevicesFromSupabase(force = false): Promise<Device[] | null> {
  if (!isSupabaseConfigured) return null;
  if (!force && configuringCache && isFresh('devices:configuring', 45000)) {
    return configuringCache;
  }
  try {
    const PAGE = 1000;
    const allRows: any[] = [];
    for (let off = 0; off < 10000; off += PAGE) {
      const { data, error } = await supabase
        .from('devices')
        .select('*')
        .eq('stage', 'CONFIGURING')
        .eq('archived', false)
        .order('updated_at', { ascending: false })
        .order('serial', { ascending: true })
        .range(off, off + PAGE - 1);

      if (error) {
        throw error;
      }
      const rows = data || [];
      allRows.push(...rows);
      if (rows.length < PAGE) break;
    }
    configuringCache = allRows.map(mapRowToDevice);
    markFresh('devices:configuring');
    return configuringCache;
  } catch (err) {
    await reportCaughtError('fetchConfiguringDevicesFromSupabase', err, { showPopup: false });
    return null;
  }
}

/**
 * Persists App Push status (`pushTrackingId`, `pushDate`, `pushedBy`) directly to `public.devices`
 * by reading the latest server `row_version`, `custom_fields`, and `history` for each serial first.
 * This guarantees cross-device consistency without `STALE_ROW` conflicts or dropped pre-hydration saves.
 */
export async function saveDevicePushStatusToSupabase(
  serials: string[],
  pushId: string,
  pushTime: string,
  pushedBy: string
): Promise<Device[]> {
  if (!isSupabaseConfigured || !serials.length) return [];
  const updated: Device[] = [];
  try {
    for (let i = 0; i < serials.length; i += CSV_BATCH_SIZE) {
      const slice = serials.slice(i, i + CSV_BATCH_SIZE);
      const { data: rows, error } = await supabase
        .from('devices')
        .select('*')
        .in('serial', slice);
      if (error || !rows) {
        if (error) await reportCaughtError('saveDevicePushStatusToSupabase.select', error, { showPopup: false });
        continue;
      }
      const CONCURRENT = 15;
      for (let j = 0; j < rows.length; j += CONCURRENT) {
        await Promise.all(
          rows.slice(j, j + CONCURRENT).map(async (row: any) => {
            const applyOnRow = async (r: any): Promise<any | null> => {
              const existingCf = r.custom_fields && typeof r.custom_fields === 'object' ? r.custom_fields : {};
              const cf = {
                ...existingCf,
                pushTrackingId: pushId,
                pushDate: pushTime,
                pushedBy,
              };
              const existingHist: string[] = Array.isArray(r.history) ? r.history : [];
              const logLine = `${pushTime} | App Push Notified | Push ID: ${pushId} — Officer: ${pushedBy}`;
              const hasPushLine = existingHist.some((h) => typeof h === 'string' && h.includes(pushId));
              const nextHist = hasPushLine ? existingHist : [logLine, ...existingHist];
              const payload: Record<string, any> = {
                custom_fields: cf,
                history: nextHist,
              };
              if (typeof r.row_version === 'number') {
                payload.row_version = r.row_version;
              }
              const { data: savedRows, error: upErr } = await supabase
                .from('devices')
                .update(payload)
                .eq('serial', r.serial)
                .select('*');
              if (upErr) {
                if (/STALE_ROW|PT409/.test(upErr.message + (upErr as any).code)) {
                  const { data: freshRows } = await supabase
                    .from('devices')
                    .select('*')
                    .eq('serial', r.serial)
                    .limit(1);
                  if (freshRows && freshRows[0]) {
                    const fresh = freshRows[0];
                    const freshCf = fresh.custom_fields && typeof fresh.custom_fields === 'object' ? fresh.custom_fields : {};
                    const freshHist: string[] = Array.isArray(fresh.history) ? fresh.history : [];
                    const retryPayload: Record<string, any> = {
                      custom_fields: { ...freshCf, pushTrackingId: pushId, pushDate: pushTime, pushedBy },
                      history: freshHist.some((h) => typeof h === 'string' && h.includes(pushId))
                        ? freshHist
                        : [logLine, ...freshHist],
                      ...(typeof fresh.row_version === 'number' ? { row_version: fresh.row_version } : {}),
                    };
                    const { data: retrySaved } = await supabase
                      .from('devices')
                      .update(retryPayload)
                      .eq('serial', r.serial)
                      .select('*');
                    return retrySaved?.[0] || null;
                  }
                }
                await reportCaughtError('saveDevicePushStatusToSupabase.update', upErr, { target: r.serial, showPopup: false });
                return null;
              }
              return savedRows?.[0] || null;
            };
            const saved = await applyOnRow(row);
            if (saved) updated.push(mapRowToDevice(saved));
          })
        );
      }
    }
    clearInventoryCache();
    clearConfiguringCache();
    if (updated.length > 0) {
      emitPortalSync(['devices'], { broadcast: true, skipInvalidate: true });
    }
  } catch (err) {
    await reportCaughtError('saveDevicePushStatusToSupabase', err, { showPopup: false });
  }
  return updated;
}

// (13 Nov 2026, speed, phase 2) The stock list as arrays in this fixed column order (migration 20261113_02,
// public.devices_page_compact): about half the bytes of table rows (no column names repeated 27,649 times), read faster by the
// browser. The order is a contract with that function: new columns are added at the END in both places.
const DEVICE_COMPACT_COLUMNS = [
  'serial', 'type', 'model', 'stage', 'branch_id', 'branch_name', 'stock_in_date', 'deployed_date', 'battery_installed_date',
  'battery_serial', 'redeploy_count', 'staff', 'merchant_name', 'merchant_phone', 'location', 'address', 'mid', 'tid', 'note',
  'history', 'archived', 'custom_fields', 'return_reason', 'deployment_status', 'stock_status', 'hours_in_stage',
  'integrity_hash', 'updated_at', 'row_version',
] as const;
/** null: not tried yet; false: this database has no compact read (older migration level) - the table is read as before. */
let compactDeviceReadOk: boolean | null = null;
function compactToRow(a: unknown[]): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (let i = 0; i < DEVICE_COMPACT_COLUMNS.length; i++) row[DEVICE_COMPACT_COLUMNS[i]] = a[i];
  return row;
}
/** Units with from <= serial < to (to null: to the end), at most `limit`, as table-shaped rows; null: use the table read. */
async function readDeviceRangeCompact(from: string, to: string | null, limit: number): Promise<any[] | null> {
  if (compactDeviceReadOk === false) return null;
  const { data, error } = await supabase.rpc('devices_page_compact', { p_from: from, p_to: to, p_limit: limit });
  if (error || !Array.isArray(data) || (data.length && !Array.isArray(data[0]))) {
    if (compactDeviceReadOk === null || /PGRST202|42883|does not exist/i.test(error?.message || '')) {
      compactDeviceReadOk = false;
    }
    // Fall back gracefully to the indexed table range query for this page instead of aborting the whole load
    return null;
  }
  compactDeviceReadOk = true;
  return (data as unknown[][]).map(compactToRow);
}

/** The whole stock list by serial ranges (see fetchDevicesFromSupabase). null: not available (older database) or a read failed. */
async function fetchDevicesByRanges(size: number, onFirstPage?: (rows: Device[], total: number) => void): Promise<Device[] | null> {
  try {
    // (24 Nov 2026, speed) Request 2,000-row ranges (halves RPC calls from ~28 -> ~14); devices_page_compact already allows up to 5,000.
    const rangeSize = Math.max(size, 2000);
    const { data, error } = await supabase.rpc('device_page_bounds', { p_size: rangeSize });
    if (error || !data || !Array.isArray((data as any).bounds)) return null;
    const total = Number((data as any).total) || 0;
    let bounds: string[] = (data as any).bounds;
    if (!bounds.length) { onFirstPage?.([], 0); return []; }
    // Backward compatibility: if an older DB capped device_page_bounds at 1,000, pair every 2nd bound into 2,000-row ranges
    if (bounds.length > 6 && total > 0 && total / bounds.length < 1500) {
      const mergedBounds: string[] = [];
      for (let i = 0; i < bounds.length; i += 2) mergedBounds.push(bounds[i]);
      bounds = mergedBounds;
    }
    const CAP = 4000;                                                    // well within devices_page_compact's 5,000-row cap
    const readRange = async (from: string, to: string | null): Promise<Device[]> => {
      const compact = await readDeviceRangeCompact(from, to, CAP);
      if (compact) {
        let out = compact;
        // very rare: more than CAP units in one range: read on from the last serial (inclusive, so drop that one)
        while (out.length && out.length % CAP === 0) {
          const last = out[out.length - 1].serial as string;
          const more = await readDeviceRangeCompact(last, to, CAP + 1);
          const next = (more || []).filter((r) => (r.serial as string) > last);
          if (!next.length) break;
          out = out.concat(next);
        }
        return out.map(mapRowToDevice);
      }
      let q: any = supabase.from('devices').select('*').gte('serial', from);
      if (to !== null) q = q.lt('serial', to);
      const { data: rows, error: e } = await q.order('serial', { ascending: true }).limit(CAP);
      if (e) throw e;
      let out = rows || [];
      // very rare: more than CAP units in one range (many added at once): read on from the last serial
      while (out.length && out.length % CAP === 0) {
        let q2: any = supabase.from('devices').select('*').gt('serial', out[out.length - 1].serial);
        if (to !== null) q2 = q2.lt('serial', to);
        const { data: more, error: e2 } = await q2.order('serial', { ascending: true }).limit(CAP);
        if (e2) throw e2;
        if (!more || !more.length) break;
        out = out.concat(more);
      }
      return out.map(mapRowToDevice);
    };
    const pages: Device[][] = new Array(bounds.length);
    const CONCURRENCY = 6;
    for (let i = 0; i < bounds.length; i += CONCURRENCY) {
      const idx = Array.from({ length: Math.min(CONCURRENCY, bounds.length - i) }, (_, k) => i + k);
      const got = await Promise.all(
        idx.map((j) => readRange(j === 0 ? '' : bounds[j], bounds[j + 1] ?? null))
      );
      idx.forEach((j, k) => { pages[j] = got[k]; });
      if (i === 0) {
        onFirstPage?.(pages[0] || [], total);
      }
    }
    const all: Device[] = [];
    for (const pg of pages) {
      for (let k = 0; k < pg.length; k++) all.push(pg[k]);
    }
    return all;
  } catch (err) {
    await reportCaughtError('fetchDevicesByRanges', err, { showPopup: false });
    return null;
  }
}

export async function fetchDevicesFromSupabase(
  limit = 1000,
  offset = 0,
  onFirstPage?: (rows: Device[], total: number) => void
): Promise<Device[] | null> {
  if (!isSupabaseConfigured) return null;
  const safeLimit = Math.max(100, Math.min(limit, 1000));
  // (31 Oct 2026, speed) read by serial ranges: the database returns where each page of 1,000 starts, then every page is a
  // direct index read (~3 ms) instead of OFFSET (up to 0.6 s for the last pages). Before migration 14: the OFFSET way below.
  if (offset === 0) {
    const ranged = await fetchDevicesByRanges(safeLimit, onFirstPage);
    if (ranged) return ranged;
  }
  try {
    const first = await fetchPaginatedRows('devices', 'serial', {
      limit: safeLimit,
      offset: Math.max(0, offset),
      ascending: true,
    });
    if (!first) return null;
    const all: Device[] = first.rows.map(mapRowToDevice);
    const totalToFetch = first.count;
    if (onFirstPage) {
      onFirstPage(all.slice(), totalToFetch);
    }
    if (first.rows.length < safeLimit || all.length >= totalToFetch) {
      return all;
    }

    // Fetch remaining 1,000-row pages in parallel without recounting (`skipCount: true`)
    const offsets: number[] = [];
    for (let nextOff = Math.max(0, offset) + safeLimit; nextOff < totalToFetch; nextOff += safeLimit) {
      offsets.push(nextOff);
    }
    const CONCURRENCY = 4;
    for (let i = 0; i < offsets.length; i += CONCURRENCY) {
      const chunk = offsets.slice(i, i + CONCURRENCY);
      const pages = await Promise.all(
        chunk.map((off) =>
          fetchPaginatedRows('devices', 'serial', {
            limit: safeLimit,
            offset: off,
            ascending: true,
            skipCount: true,
          })
        )
      );
      for (const p of pages) {
        if (p && p.rows.length > 0) {
          all.push(...p.rows.map(mapRowToDevice));
        }
      }
    }
    
    return all;
  } catch (err) {
    await reportCaughtError('fetchDevicesFromSupabase', err, { showPopup: false });
    return null;
  }
}

/**
 * (29 Oct 2026, speed review) Units changed on the server since a point in time: the "reload only what changed" read.
 * The caller merges them into the copy it already holds. Returns null when the read failed and 'TOO_MANY' when more than
 * `maxRows` units changed (a full reload is then cheaper and simpler) - both mean "do the full reload instead".
 */
export async function fetchDevicesChangedSince(sinceIso: string, maxRows = 3000): Promise<Device[] | null | 'TOO_MANY'> {
  if (!isSupabaseConfigured) return null;
  const PAGE = 1000;
  try {
    const out: Device[] = [];
    for (let off = 0; off <= maxRows; off += PAGE) {
      const { data, error } = await supabase
        .from('devices')
        .select('*')
        .gte('updated_at', sinceIso)
        .order('updated_at', { ascending: true })
        .order('serial', { ascending: true })
        .range(off, off + PAGE - 1);
      if (error) throw error;
      const rows = data || [];
      for (const r of rows) out.push(mapRowToDevice(r));
      if (rows.length < PAGE) return out;
      if (out.length > maxRows) return 'TOO_MANY';
    }
    return 'TOO_MANY';
  } catch (err) {
    await reportCaughtError('fetchDevicesChangedSince', err, { showPopup: false });
    return null;
  }
}

/** How many units this account can see on the server (head request, no rows): checks that a changed-only reload is complete. */
export async function countDevicesOnServer(): Promise<number | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { count, error } = await supabase.from('devices').select('serial', { count: 'exact', head: true });
    if (error) throw error;
    return typeof count === 'number' ? count : null;
  } catch (err) {
    await reportCaughtError('countDevicesOnServer', err, { showPopup: false });
    return null;
  }
}

// -----------------------------------------------------------------------------
// REQUISITIONS API (Strict Server-Side Pagination)
// -----------------------------------------------------------------------------

export interface RequisitionQueryParams {
  page?: number;
  pageSize?: number;
  status?: string;
  type?: string;
  branchId?: string;
  search?: string;
}

export async function fetchRequisitionsFromSupabase(limit = 1000, offset = 0): Promise<Requisition[] | null> {
  if (!isSupabaseConfigured) return null;
  if (limit === 1000 && offset === 0 && hasEarly('req')) { const e = await takeEarly<any>('req'); if (e) return e; }   // (25 Nov 2026) started at sign-in
  const safeLimit = Math.max(100, Math.min(limit, 1000));
  try {
    const allRows: any[] = [];
    let curOffset = Math.max(0, offset);
    while (true) {
      const res = await fetchPaginatedRows('requisitions', 'req_id', {
        limit: safeLimit,
        offset: curOffset,
        ascending: true,
        skipCount: true,
      });
      if (!res) return allRows.length > 0 ? allRows.map(mapRowToRequisition) : null;
      allRows.push(...res.rows);
      if (res.rows.length < safeLimit || allRows.length >= 2000) break;
      curOffset += safeLimit;
    }
    return allRows
      .map(mapRowToRequisition)
      .sort((x, y) => String(y.date).localeCompare(String(x.date)) || y.reqId.localeCompare(x.reqId));
  } catch (err) {
    await reportCaughtError('fetchRequisitionsFromSupabase', err, { showPopup: false });
    return null;
  }
}

// -----------------------------------------------------------------------------
// HISTORICAL MERCHANTS API (Strict Server-Side Pagination)
// -----------------------------------------------------------------------------

function mapRowToHistory(row: any): HistoricalMerchantRecord {
  return {
    recordId: row.record_id,
    merchantName: row.merchant_name,
    merchantPhone: row.merchant_phone,
    address: row.address,
    mid: normalizeMid(row.mid),
    tid: row.tid,
    deviceType: row.device_type,
    model: row.model,
    serial: row.serial,
    batterySerial: row.battery_serial,
    branchId: row.branch_id,
    branchName: row.branch_name,
    installedDate: row.installed_date,
    returnedDate: row.returned_date,
    activeDurationMonths: row.active_duration_months,
    returnReason: row.return_reason,
    status: row.status,
    handledByStaff: row.handled_by_staff,
    installedByStaff: row.installed_by_staff || undefined,
    replacedByStaff: row.replaced_by_staff || undefined,
    returnedByStaff: row.returned_by_staff || undefined,
    settlementFinalized: Boolean(row.settlement_finalized),
    notes: row.notes,
  };
}

export interface HistoricalMerchantsQueryParams {
  page?: number;
  pageSize?: number;
  branchId?: string;
  deviceType?: string;
  reason?: string;
  search?: string;
}

export async function fetchHistoricalMerchantsFromSupabase(
  limit = 1000,
  offset = 0
): Promise<HistoricalMerchantRecord[] | null> {
  if (!isSupabaseConfigured) return null;
  if (limit === 1000 && offset === 0 && hasEarly('hist')) { const e = await takeEarly<any>('hist'); if (e) return e; }   // (25 Nov 2026) started at sign-in
  try {
    const res = await fetchPaginatedRows('historical_merchants', 'record_id', {
      limit: Math.max(100, Math.min(limit, 1000)),
      offset,
      ascending: false,
      skipCount: true,
    });
    if (!res) return null;
    res.rows.sort((x: any, y: any) => String(y.returned_date || '').localeCompare(String(x.returned_date || '')));
    return res.rows.map(mapRowToHistory);
  } catch (err) {
    await reportCaughtError('fetchHistoricalMerchantsFromSupabase', err, { showPopup: false });
    return null;
  }
}

export async function insertHistoricalMerchantToSupabase(rec: HistoricalMerchantRecord): Promise<boolean> {
  if (!isSupabaseConfigured) return false;

  try {
    const row = {
      record_id: rec.recordId,
      merchant_name: rec.merchantName,
      merchant_phone: rec.merchantPhone,
      address: rec.address,
      mid: normalizeMid(rec.mid),
      tid: rec.tid,
      device_type: rec.deviceType,
      model: rec.model,
      serial: rec.serial,
      battery_serial: rec.batterySerial,
      branch_id: rec.branchId,
      branch_name: rec.branchName,
      installed_date: /^\d{4}-\d{2}-\d{2}/.test(rec.installedDate || '') ? rec.installedDate.slice(0, 10) : null,
      returned_date: /^\d{4}-\d{2}-\d{2}/.test(rec.returnedDate || '') ? rec.returnedDate.slice(0, 10) : null,
      active_duration_months: rec.activeDurationMonths,
      return_reason: rec.returnReason,
      status: rec.status,
      handled_by_staff: rec.handledByStaff,
      installed_by_staff: rec.installedByStaff || null,
      replaced_by_staff: rec.replacedByStaff || null,
      returned_by_staff: rec.returnedByStaff || null,
      settlement_finalized: rec.settlementFinalized,
      notes: rec.notes,
    };

    const { error } = await supabase.from('historical_merchants').upsert(row, { onConflict: 'record_id' });
    if (error) {
      throw error;
    }
    emitPortalSync(['devices'], { broadcast: true, skipInvalidate: true });
    return true;
  } catch (err) {
    await reportCaughtError('insertHistoricalMerchantToSupabase', err, { target: rec.serial || rec.recordId });
    return false;
  }
}

// -----------------------------------------------------------------------------
// REALTIME SUBSCRIPTION
// -----------------------------------------------------------------------------

let channelSeq = 0;
const channelName = (base: string) => `${base}_${Date.now().toString(36)}_${++channelSeq}`;

export function subscribeToRealtimeChanges(
  onDeviceChange: (updatedDevice: Device) => void,
  onRequisitionChange?: (updatedReq: Requisition) => void,
  extra?: {
    onDeviceDelete?: (serial: string) => void;
    onRequisitionDelete?: (reqId: string) => void;
    onHistoryInsert?: (rec: HistoricalMerchantRecord) => void;
    onReconnect?: () => void;
  }
): () => void {
  if (!isSupabaseConfigured) return () => {};
  let dropped = false;
  const channel = supabase
    .channel(channelName('inventory_realtime_feed'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'devices' }, (payload) => {
      emitPortalSync(['devices', 'materials', 'kpi'], { source: 'remote', broadcast: false });
      if (payload.eventType === 'DELETE') {
        const serial = (payload.old as any)?.serial;
        if (serial) extra?.onDeviceDelete?.(serial);
        return;
      }
      if (payload.new && (payload.new as any).serial) onDeviceChange(mapRowToDevice(payload.new));
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'requisitions' }, (payload) => {
      emitPortalSync(['requisitions', 'materials'], { source: 'remote', broadcast: false });
      if (payload.eventType === 'DELETE') {
        const id = (payload.old as any)?.req_id;
        if (id) extra?.onRequisitionDelete?.(id);
        return;
      }
      if (payload.new && (payload.new as any).req_id && onRequisitionChange)
        onRequisitionChange(mapRowToRequisition(payload.new));
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'historical_merchants' }, (payload) => {
      if (payload.new && (payload.new as any).record_id) extra?.onHistoryInsert?.(mapRowToHistory(payload.new));
    })
    .subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') dropped = true;
      else if (status === 'SUBSCRIBED' && dropped) {
        dropped = false;
        extra?.onReconnect?.();
      }
    });

  return () => {
    supabase.removeChannel(channel);
  };
}

// -----------------------------------------------------------------------------
// SAVING WITH BATCH INSERTS (100 ROWS PER BATCH + DELAY), REVIEW QUEUE, STAFF
// -----------------------------------------------------------------------------

function friendlyDbError(msg: string, serial?: string): string {
  if (/mid_digits/.test(msg))
    return `the MID${serial ? ' of ' + serial : ''} must be digits only (15 digits; a number shortened by Excel such as "1.00001E+14" cannot be saved)`;
  return msg;
}

export interface SaveResult {
  error: string;
  stale: boolean;
  versions: Map<string, number>;
}

/**
 * Saves devices using Batch Inserts of 100 rows at a time with a slight delay (150ms) between batches,
 * protecting the Supabase connection pool and preventing payload timeouts on large CSV uploads.
 * Wrapped in try/catch with Error-Only Logging (no logs on success).
 */
export async function saveDevicesStrict(
  devices: Device[],
  onBatchProgress?: (inserted: number, total: number, batchNum: number, totalBatches: number) => void
): Promise<SaveResult> {
  const versions = new Map<string, number>();
  if (!isSupabaseConfigured || devices.length === 0) return { error: '', stale: false, versions };
  const note = (data: any[] | null) =>
    (data || []).forEach((r: any) => versions.set(r.serial, Number(r.row_version)));

  try {
    const fresh = devices.filter((d) => !d.rowVersion);
    const known = devices.filter((d) => d.rowVersion);
    const totalBatches = Math.max(1, Math.ceil(fresh.length / CSV_BATCH_SIZE));

    for (let i = 0; i < fresh.length; i += CSV_BATCH_SIZE) {
      const batchSlice = fresh.slice(i, i + CSV_BATCH_SIZE);
      const batchNum = Math.floor(i / CSV_BATCH_SIZE) + 1;

      // Use upsert with ignoreDuplicates: true to safely skip rows that already exist in devices without aborting the batch
      const { data, error } = await supabase
        .from('devices')
        .upsert(batchSlice.map(mapDeviceToRow), { onConflict: 'serial', ignoreDuplicates: true })
        .select('serial,row_version');

      if (error) {
        const dup = /duplicate key|23505/i.test(error.message + (error as any).code);
        const friendly = dup
          ? 'a unit with this serial already exists in the inventory'
          : friendlyDbError(error.message);
        await reportCaughtError('saveDevicesStrict.batchInsert', error, {
          target: batchSlice[0]?.serial,
        });
        return { error: friendly, stale: false, versions };
      }

      note(data);

      // If any units already existed on the server, fetch their versions so client state tracks them
      if (data && data.length < batchSlice.length) {
        const missingSerials = batchSlice
          .filter((d) => !data.some((r: any) => r.serial === d.serial))
          .map((d) => d.serial);
        if (missingSerials.length > 0) {
          try {
            const { data: existingRows } = await supabase
              .from('devices')
              .select('serial,row_version')
              .in('serial', missingSerials);
            note(existingRows);
          } catch {}
        }
      }

      const insertedSoFar = Math.min(fresh.length, i + batchSlice.length);
      if (onBatchProgress) {
        onBatchProgress(insertedSoFar, fresh.length, batchNum, totalBatches);
      }

      // Brief delay between batches of rows so we never exhaust the connection pool
      if (i + CSV_BATCH_SIZE < fresh.length) {
        await sleep(CSV_BATCH_DELAY_MS);
      }
    }

    let first: { error: string; stale: boolean } | null = null;
    const CONCURRENT_UPDATES = 15;
    for (let i = 0; i < known.length && !first; i += CONCURRENT_UPDATES) {
      await Promise.all(
        known.slice(i, i + CONCURRENT_UPDATES).map(async (d) => {
          try {
            const { data, error } = await supabase
              .from('devices')
              .update(mapDeviceToRow(d))
              .eq('serial', d.serial)
              .select('serial,row_version');

            // (29 Oct 2026, review) A refused save (STALE_ROW / PT409: someone else changed this unit first) is NOT retried
            // with the server's newer version. That retry sent this older copy over the other person's change and made
            // the version check useless. The caller shows "Not saved ... the latest data was loaded" and reloads instead.

            if (error) {
              const stale = /STALE_ROW|PT409/.test(error.message + (error as any).code);
              first = first || {
                error: stale
                  ? `${d.serial} was changed by someone else just now`
                  : friendlyDbError(error.message, d.serial),
                stale,
              };
              // Concurrency conflicts (STALE_ROW) are handled gracefully by UI toast/refresh — skip intrusive fatal error modal
              await reportCaughtError('saveDevicesStrict.update', error, {
                target: d.serial,
                showPopup: !stale,
              });
            } else if (!data || data.length === 0) {
              const accessErr = `you do not have access to change ${d.serial}`;
              first = first || { error: accessErr, stale: false };
              await reportCaughtError(
                'saveDevicesStrict.updateAccess',
                { code: '42501', message: accessErr },
                { target: d.serial }
              );
            } else {
              note(data);
            }
          } catch (innerErr) {
            first = first || {
              error: innerErr instanceof Error ? innerErr.message : 'Network error',
              stale: false,
            };
            await reportCaughtError('saveDevicesStrict.updateException', innerErr, { target: d.serial });
          }
        })
      );
    }
    clearInventoryCache();
    clearConfiguringCache();
    emitPortalSync(['devices', 'materials', 'kpi'], { broadcast: true, skipInvalidate: true });
    return first ? { ...(first as { error: string; stale: boolean }), versions } : { error: '', stale: false, versions };
  } catch (err) {
    await reportCaughtError('saveDevicesStrict', err, { target: devices[0]?.serial });
    return { error: err instanceof Error ? err.message : 'Network error', stale: false, versions };
  }
}

/** (22 Nov 2026) One problem the server found in an uploaded stock file. `row` is the 1-based position in the rows sent. */
export interface StockBatchRowError { row: number; column: string; message: string }
export interface StockBatchResult {
  ok: boolean;
  /** Set when the whole call failed (network, access, incomplete upload). Nothing was saved. */
  error?: string;
  /** Row problems found by the server. Nothing was saved. */
  errors?: StockBatchRowError[];
  errorCount?: number;
  created?: number;
  moved?: number;
  versions?: Map<string, number>;
}
/** What the upload window gets back from App after pressing Confirm. ok=false: nothing was saved. */
export interface BatchCommitResult { ok: boolean; message?: string; errors?: StockBatchRowError[]; errorCount?: number }
const STOCK_STAGE_ROWS = 2000;
const newBatchId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });

/**
 * (22 Nov 2026) Stock Inventory > Upload CSV: the whole file in one server step (stock_batch_stage + stock_batch_commit,
 * migration 20261122_01). The server checks every row again and saves ALL rows in one transaction, or NONE and returns the
 * problems by row. `move` rows are HQ stock units sent to a branch and carry the version the page loaded (stale = refused).
 */
export async function commitStockBatch(
  rows: { op: 'create' | 'move'; device: Device }[],
  onProgress?: (sent: number, total: number) => void
): Promise<StockBatchResult> {
  if (!isSupabaseConfigured) return { ok: true, created: 0, moved: 0, versions: new Map() };
  const batchId = newBatchId();
  const payload = rows.map((r, i) => {
    const row = mapDeviceToRow({ ...r.device, rowVersion: undefined });
    return { row_no: i + 1, op: r.op, row_version: r.op === 'move' ? r.device.rowVersion ?? null : null, device: row };
  });
  try {
    for (let i = 0; i < payload.length; i += STOCK_STAGE_ROWS) {
      const part = payload.slice(i, i + STOCK_STAGE_ROWS);
      const { error } = await supabase.rpc('stock_batch_stage', { p: { batch_id: batchId, rows: part } });
      if (error) {
        await reportCaughtError('commitStockBatch.stage', error, { target: part[0]?.device?.serial, showPopup: false });
        return { ok: false, error: /PGRST202|42883|does not exist/i.test(error.message) ? 'the server is not updated yet (run SQL 20261122_01)' : friendlyDbError(error.message) };
      }
      onProgress?.(Math.min(payload.length, i + part.length), payload.length);
    }
    const { data, error } = await supabase.rpc('stock_batch_commit', { p: { batch_id: batchId, total: payload.length } });
    if (error) {
      await reportCaughtError('commitStockBatch.commit', error, { target: payload[0]?.device?.serial, showPopup: false });
      return { ok: false, error: friendlyDbError(error.message) };
    }
    const d = (data || {}) as any;
    if (!d.ok) {
      return { ok: false, errors: Array.isArray(d.errors) ? d.errors : [], errorCount: Number(d.error_count) || 0 };
    }
    const versions = new Map<string, number>();
    (Array.isArray(d.versions) ? d.versions : []).forEach((v: any) => versions.set(String(v.serial), Number(v.row_version)));
    clearInventoryCache();
    clearConfiguringCache();
    emitPortalSync(['devices', 'materials', 'kpi'], { broadcast: true, skipInvalidate: true });
    return { ok: true, created: Number(d.created) || 0, moved: Number(d.moved) || 0, versions };
  } catch (err) {
    await reportCaughtError('commitStockBatch', err, { target: rows[0]?.device?.serial, showPopup: false });
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

/** Saves a new or edited requisition (Error-Only Logging). */
export async function saveRequisitionStrict(req: Requisition, isNew: boolean): Promise<string> {
  if (!isSupabaseConfigured) return '';
  try {
    const row = mapRequisitionToRow(req);
    let error: any = null;
    // Postgres requisitions_guard trigger enforces that only PENDING_ADMIN requests can be inserted.
    // Non-pending requests can only be updated, or were already finalized via stored procedures.
    if (isNew && req.status === 'PENDING_ADMIN') {
      const res = await supabase.from('requisitions').insert(row);
      error = res.error;
    } else {
      const res = await supabase
        .from('requisitions')
        .update({ reason: row.reason, staff: row.staff, pos_qty: row.pos_qty, sb_qty: row.sb_qty })
        .eq('req_id', req.reqId);
      error = res.error;
    }
    if (error) {
      throw error;
    }
    emitPortalSync(['requisitions'], { broadcast: true });
    return '';
  } catch (err) {
    await reportCaughtError('saveRequisitionStrict', err, { target: req.reqId });
    return err instanceof Error ? err.message : String((err as any)?.message || 'Network error');
  }
}

/** Admin deletes units permanently in batches with delay and verification (Error-Only Logging). */
export async function deleteDevicesOnServer(serials: string[]): Promise<string> {
  if (!isSupabaseConfigured || !serials.length) return '';
  try {
    // 1. Proactively refresh auth session if expiring soon to prevent stale token refusal
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData?.session) {
        const expiresAt = sessionData.session.expires_at || 0;
        if (expiresAt * 1000 - Date.now() < 120000) {
          await supabase.auth.refreshSession();
        }
      }
    } catch {}

    for (let i = 0; i < serials.length; i += CSV_BATCH_SIZE) {
      const batch = serials.slice(i, i + CSV_BATCH_SIZE);
      let { data, error } = await supabase
        .from('devices')
        .delete()
        .in('serial', batch)
        .select('serial');

      // 2. If token expired or permission error, attempt one token refresh and retry
      if (
        error &&
        ((error as any).code === '42501' ||
          (error as any).code === 'PGRST301' ||
          /permission|jwt/i.test(error.message))
      ) {
        try {
          const { data: refData } = await supabase.auth.refreshSession();
          if (refData?.session) {
            const retry = await supabase
              .from('devices')
              .delete()
              .in('serial', batch)
              .select('serial');
            if (!retry.error) {
              data = retry.data;
              error = null;
            }
          }
        } catch {}
      }

      if (error) {
        const isPermission =
          (error as any).code === '42501' ||
          /permission|policy|privilege/i.test(error.message);
        const friendly = isPermission
          ? 'Database refused deletion. Please verify admin permissions.'
          : friendlyDbError(error.message, batch[0]);
        await reportCaughtError('deleteDevicesOnServer', error, {
          target: batch[0],
          showPopup: !isPermission,
        });
        return friendly;
      }

      // 3. If no rows were returned in data, check whether the rows actually still exist on the server
      if (batch.length > 0 && (!data || data.length === 0)) {
        try {
          const { count, error: countErr } = await supabase
            .from('devices')
            .select('serial', { count: 'exact', head: true })
            .in('serial', batch);

          if (!countErr && (count === 0 || count === null)) {
            // Devices are already absent from the server database — treat as successful deletion
            continue;
          }
        } catch {}

        const permErr = 'Database refused deletion. Please verify admin permissions.';
        await reportCaughtError('deleteDevicesOnServer', new Error(permErr), {
          target: batch[0],
          showPopup: false,
        });
        return permErr;
      }

      if (i + CSV_BATCH_SIZE < serials.length) {
        await sleep(CSV_BATCH_DELAY_MS);
      }
    }
    clearInventoryCache();
    clearConfiguringCache();
    emitPortalSync(['devices', 'materials', 'kpi'], { broadcast: true, skipInvalidate: true });
    return '';
  } catch (err) {
    await reportCaughtError('deleteDevicesOnServer', err, { target: serials[0], showPopup: false });
    return err instanceof Error ? err.message : String((err as any)?.message || 'Network error');
  }
}

/**
 * (3 Dec 2026) Super Admin: delete Merchant History records (the database allows it for Super Admin only).
 * Returns the record IDs actually removed; one "Merchant History Deleted" line per record goes to the Audit Trail.
 */
export async function deleteHistoricalMerchantsOnServer(
  recs: Pick<HistoricalMerchantRecord, 'recordId' | 'mid' | 'merchantName' | 'serial' | 'branchId'>[],
  reason: string,
  actor: string
): Promise<string[]> {
  const ids = Array.from(new Set(recs.map((r) => r.recordId).filter(Boolean)));
  if (!ids.length) return [];
  const { data, error } = await supabase.from('historical_merchants').delete().in('record_id', ids).select('record_id');
  if (error) throw new Error(error.message);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gone = new Set(((data || []) as any[]).map((r) => String(r.record_id)));
  if (!gone.size) throw new Error('Nothing was deleted. Only a Super Admin can delete Merchant History records.');
  const why = reason.trim();
  const rows = recs.filter((r) => gone.has(r.recordId)).map((r) => ({
    title: 'Merchant History Deleted',
    detail: `${r.recordId} · MID ${r.mid || '-'} · ${r.merchantName || '-'} · SN ${r.serial || '-'}${why ? ` · Reason: ${why}` : ''}`,
    branch_id: r.branchId || null,
    action: 'HIST_DELETE',
    target: r.recordId,
    actor_name: actor || null,
    status: 'Success',
  }));
  if (rows.length) {
    const { error: aErr } = await supabase.from('audit_logs').insert(rows);
    if (aErr) console.warn('Merchant History delete: audit line not written', aErr.message);
  }
  return Array.from(gone);
}

/** Super Admin: delete all Merchant History records (Error-Only Logging). */
export async function deleteAllHistoricalMerchantsOnServer(): Promise<string> {
  if (!isSupabaseConfigured) return '';
  try {
    const { error } = await supabase.from('historical_merchants').delete().not('record_id', 'is', null);
    if (error) {
      throw error;
    }
    emitPortalSync(['requisitions'], { broadcast: true });
    return '';
  } catch (err) {
    await reportCaughtError('deleteAllHistoricalMerchantsOnServer', err);
    return err instanceof Error ? err.message : String((err as any)?.message || 'Network error');
  }
}

export async function dispatchRequisitionOnServer(
  reqId: string,
  serials: string[],
  note?: string
): Promise<ArrangedDeviceItem[]> {
  try {
    const { data, error } = await supabase.rpc('admin_dispatch_requisition', {
      p_req_id: reqId,
      p_serials: serials,
      p_note: note || null,
    });
    if (error) throw error;
    emitPortalSync(['requisitions', 'devices', 'materials'], { broadcast: true });
    return (data && data.arranged) || [];
  } catch (err) {
    await reportCaughtError('dispatchRequisitionOnServer', err, { target: reqId });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

/** (5 Nov 2026) Dispatch devices and materials together (all or nothing): admin_dispatch_request. */
export async function dispatchRequestWithMaterialsOnServer(
  reqId: string,
  serials: string[],
  materials: { qty: Record<string, number>; serials: Record<string, string[]> },
  note?: string
): Promise<ArrangedDeviceItem[]> {
  try {
    const { data, error } = await supabase.rpc('admin_dispatch_request', { p: { req_id: reqId, serials, note: note || null, materials } });
    if (error) throw error;
    emitPortalSync(['requisitions', 'devices', 'materials'], { broadcast: true });
    return (data && data.arranged) || [];
  } catch (err) {
    const payload = await reportCaughtError('dispatchRequestWithMaterialsOnServer', err, { target: reqId });
    throw new Error(payload.message);
  }
}

/** (2 Dec 2026) Super Admin: delete stock requests (a copy is kept in the database; stock already sent is not moved back). */
export async function deleteRequisitionsOnServer(reqIds: string[], reason: string): Promise<{ deleted: number; ids: string[] }> {
  const { data, error } = await supabase.rpc('admin_delete_requisitions', { p: { ids: reqIds, reason } });
  if (error) {
    if (/admin_delete_requisitions|does not exist|schema cache/i.test(error.message)) {
      throw new Error('Run the SQL of 2 Dec 2026 (20261202_02_auto_approve_and_request_delete.sql) first.');
    }
    throw new Error(error.message);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d: any = data || {};
  return { deleted: Number(d.deleted) || 0, ids: Array.isArray(d.ids) ? d.ids.map(String) : [] };
}

export async function rejectRequisitionOnServer(reqId: string, reason: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('admin_reject_requisition', { p_req_id: reqId, p_reason: reason });
    if (error) throw error;
    emitPortalSync(['requisitions'], { broadcast: true });
  } catch (err) {
    await reportCaughtError('rejectRequisitionOnServer', err, { target: reqId });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

export async function receiveReturnOnServer(
  reqId: string,
  note?: string
): Promise<{ moved: string[]; skipped: string[] }> {
  try {
    const { data, error } = await supabase.rpc('admin_receive_return', { p_req_id: reqId, p_note: note || null });
    if (error) throw error;
    emitPortalSync(['requisitions', 'devices', 'materials'], { broadcast: true });
    return { moved: (data && data.moved) || [], skipped: (data && data.skipped) || [] };
  } catch (err) {
    await reportCaughtError('receiveReturnOnServer', err, { target: reqId });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

export async function confirmReceiptOnServer(reqId: string): Promise<{ moved: string[]; skipped: string[] }> {
  try {
    const { data, error } = await supabase.rpc('branch_confirm_receipt', { p_req_id: reqId });
    if (error) throw error;
    emitPortalSync(['requisitions', 'devices', 'materials'], { broadcast: true });
    return { moved: (data && data.moved) || [], skipped: (data && data.skipped) || [] };
  } catch (err) {
    await reportCaughtError('confirmReceiptOnServer', err, { target: reqId });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

/**
 * Error-Only Audit Logging (25 Oct 2026).
 * To protect the Supabase log ingestion quota, routine 'Success' or 'Info' operations DO NOT write to the database.
 * Only actual errors (where action === 'ERROR' or title/detail indicates a failure) are written to Supabase.
 */
export async function writeAuditLog(
  title: string,
  detail: string,
  action?: string,
  target?: string
): Promise<void> {
  if (!isSupabaseConfigured) return;
  const isError =
    action === 'ERROR' || /\b(error|failed|failure|exception|refused|halted)\b/i.test(`${title} ${action || ''}`);
  if (!isError) {
    // Error-Only logging model: do not ping the database on successful or informational operations
    return;
  }
  try {
    const { error } = await supabase.from('audit_logs').insert({
      title: title.slice(0, 160),
      detail,
      action: action || 'ERROR',
      target: target || null,
    });
    if (error) throw error;
  } catch (err) {
    await reportCaughtError('writeErrorAuditLog', err, { skipDbLog: true, showPopup: false });
  }
}

export interface ServerAuditEntry {
  id: number;
  title: string;
  detail: string;
  role: string | null;
  branchId: string | null;
  createdAt: string;
  actorEmp: string | null;
  actorName: string | null;
  action: string | null;
  target: string | null;
}

export async function fetchAuditLogs(limit = 50, offset = 0): Promise<ServerAuditEntry[] | null> {
  if (!isSupabaseConfigured) return null;
  const safeLimit = Math.max(1, Math.min(limit, 100));
  const safeOffset = Math.max(0, offset);
  try {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(safeLimit)
      .range(safeOffset, safeOffset + safeLimit - 1);
    if (error) throw error;
    return (data || []).map((r: any) => ({
      id: r.id,
      title: r.title,
      detail: r.detail,
      role: r.role,
      branchId: r.branch_id,
      createdAt: r.created_at,
      actorEmp: r.actor_emp,
      actorName: r.actor_name,
      action: r.action,
      target: r.target,
    }));
  } catch (err) {
    await reportCaughtError('fetchAuditLogs', err, { showPopup: false });
    return null;
  }
}

export type FieldEventStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED' | 'CANCELLED';
export interface FieldIssue {
  code: string;
  level: 'warn' | 'block';
  text: string;
}
export interface FieldEvent {
  id: number;
  sourceRecordId: string;
  unitNo: number;
  revision: number;
  kind: 'INSTALL' | 'REPLACE' | 'BATTERY' | 'SB_MAINT' | 'SB_RETURN' | 'POS_MAINT' | 'POS_INACTIVE' | 'POS_RETURN' | 'POS_OFFLINE';
  deviceType: 'POS Terminal' | 'Sound Box';
  serial: string;
  oldSerial: string | null;
  oldBattery: string | null;
  newBattery: string | null;
  mid: string | null;
  tid: string | null;
  terminalName: string | null;
  outletName: string | null;
  branchText: string | null;
  branchId: string | null;
  staffId: string | null;
  staffName: string | null;
  recordedAt: string;
  latitude: number | null;
  longitude: number | null;
  remarks: string | null;
  payload: any;
  issues: FieldIssue[];
  status: FieldEventStatus;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  applied: any;
  receivedAt: string;
}

function mapFieldEvent(r: any): FieldEvent {
  return {
    id: r.id,
    sourceRecordId: r.source_record_id,
    unitNo: r.unit_no,
    revision: r.revision,
    kind: r.kind,
    deviceType: r.device_type,
    serial: r.serial,
    oldSerial: r.old_serial,
    oldBattery: r.old_battery,
    newBattery: r.new_battery,
    mid: r.mid,
    tid: r.tid,
    terminalName: r.terminal_name,
    outletName: r.outlet_name,
    branchText: r.branch_text,
    branchId: r.branch_id,
    staffId: r.staff_id,
    staffName: r.staff_name,
    recordedAt: r.recorded_at,
    latitude: r.latitude,
    longitude: r.longitude,
    remarks: r.remarks,
    payload: r.payload !== undefined ? (r.payload || {})
      : { __slim: true, entry: r.p_rt != null ? { request_type: r.p_rt } : {}, ...(r.p_unit != null ? { unit: r.p_unit } : {}), ...(r.p_top_rt != null ? { request_type: r.p_top_rt } : {}) },
    issues: Array.isArray(r.issues) ? r.issues : [],
    status: r.status,
    reviewedByName: r.reviewed_by_name,
    reviewedAt: r.reviewed_at,
    reviewNote: r.review_note,
    applied: r.applied,
    receivedAt: r.received_at,
  };
}

let cachedBranchRegions: Record<string, string> | null = null;

export const getCachedBranchRegions = (): Record<string, string> | null => cachedBranchRegions;

export async function fetchBranchRegions(): Promise<Record<string, string>> {
  if (cachedBranchRegions) return cachedBranchRegions;
  return shareInflight('branchRegions', readBranchRegions);           // (25 Nov 2026) one read when asked twice at once
}
async function readBranchRegions(): Promise<Record<string, string>> {
  try {
    const { data, error } = await supabase.from('branches').select('id,region').limit(1000);
    if (error) throw error;
    const m: Record<string, string> = {};
    (data || []).forEach((b: any) => {
      m[String(b.id)] = String(b.region || '');
    });
    cachedBranchRegions = m;
    return m;
  } catch (err) {
    await reportCaughtError('fetchBranchRegions', err, { showPopup: false });
    return {};
  }
}

const FIELD_EVENT_FULL_COLUMNS =
  'id,source_record_id,unit_no,revision,kind,device_type,serial,old_serial,old_battery,new_battery,mid,tid,terminal_name,outlet_name,branch_text,branch_id,staff_id,staff_name,recorded_at,latitude,longitude,remarks,payload,issues,status,reviewed_by_name,reviewed_at,review_note,applied,received_at';
/**
 * (26 Nov 2026, less data) The review lists read each record WITHOUT its full app entry (payload): ~60% of the bytes, and
 * most of it repeats the columns. Only what the list itself uses is read from it - the request type (New Installation /
 * Integrated, inspection type) and the device part (how each number was entered: scanned / typed). The full entry
 * (details, checks, feedback) is read for one record when it is opened or edited (fetchFieldEventFull).
 */
const FIELD_EVENT_COLUMNS =
  'id,source_record_id,unit_no,revision,kind,device_type,serial,old_serial,old_battery,new_battery,mid,tid,terminal_name,outlet_name,branch_text,branch_id,staff_id,staff_name,recorded_at,latitude,longitude,remarks,issues,status,reviewed_by_name,reviewed_at,review_note,applied,received_at,' +
  'p_rt:payload->entry->>request_type,p_unit:payload->unit,p_top_rt:payload->>request_type';
/** The whole record (its full app entry included), or null. */
export async function fetchFieldEventFull(id: number): Promise<FieldEvent | null> {
  try {
    const { data, error } = await supabase.from('field_events').select(FIELD_EVENT_FULL_COLUMNS).eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? mapFieldEvent(data) : null;
  } catch (err) {
    await reportCaughtError('fetchFieldEventFull', err, { target: String(id), showPopup: false });
    return null;
  }
}
/** True when the record was read for a list (its full entry not here yet). */
export const isSlimFieldEvent = (e: FieldEvent | null | undefined): boolean => Boolean(e && e.payload && e.payload.__slim);

/** Waiting records fetched with strict server-side limit() and range(offset, offset + limit - 1). */
export async function fetchPendingFieldEvents(limit = 1000, offset = 0): Promise<FieldEvent[] | null> {
  const safeLimit = Math.max(1, Math.min(limit, 1000));
  const safeOffset = Math.max(0, offset);
  try {
    const { data, error } = await supabase
      .from('field_events')
      .select(FIELD_EVENT_COLUMNS)
      .eq('status', 'PENDING')
      .order('received_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(safeLimit)
      .range(safeOffset, safeOffset + safeLimit - 1);
    if (error) throw error;
    return (data || []).map(mapFieldEvent);
  } catch (err) {
    await reportCaughtError('fetchPendingFieldEvents', err, { showPopup: false });
    return null;
  }
}

/**
 * Fetches every PENDING record across 1,000-row pages so >1,000 waiting items are never truncated.
 * Calls `onFirstPage` immediately once page 1 arrives, then fetches any remaining pages in parallel.
 */
export async function fetchAllPendingFieldEvents(onFirstPage?: (rows: FieldEvent[]) => void): Promise<FieldEvent[] | null> {
  const out: FieldEvent[] = [];
  const seenIds = new Set<number>();
  try {
    const first = await supabase
      .from('field_events')
      .select(FIELD_EVENT_COLUMNS, { count: 'exact' })
      .eq('status', 'PENDING')
      .order('received_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1000)
      .range(0, 999);
    if (first.error) throw first.error;
    const firstRows = first.data || [];
    const firstPage: FieldEvent[] = [];
    for (const r of firstRows) {
      const mapped = mapFieldEvent(r);
      if (!seenIds.has(mapped.id)) {
        seenIds.add(mapped.id);
        out.push(mapped);
        firstPage.push(mapped);
      }
    }
    if (firstPage.length > 0 && firstRows.length === 1000) {
      onFirstPage?.(firstPage);
    }
    if (firstRows.length < 1000) return out;

    const total = typeof first.count === 'number' ? first.count : null;
    if (total !== null && total > 1000) {
      const offsets: number[] = [];
      for (let off = 1000; off < Math.min(total, 100000); off += 1000) offsets.push(off);
      const CONCURRENCY = 4;
      for (let i = 0; i < offsets.length; i += CONCURRENCY) {
        const chunk = offsets.slice(i, i + CONCURRENCY);
        const pages = await Promise.all(
          chunk.map((off) =>
            supabase
              .from('field_events')
              .select(FIELD_EVENT_COLUMNS)
              .eq('status', 'PENDING')
              .order('received_at', { ascending: false })
              .order('id', { ascending: false })
              .limit(1000)
              .range(off, off + 999)
          )
        );
        for (const res of pages) {
          if (res.error) throw res.error;
          for (const r of res.data || []) {
            const mapped = mapFieldEvent(r);
            if (!seenIds.has(mapped.id)) {
              seenIds.add(mapped.id);
              out.push(mapped);
            }
          }
        }
      }
      return out;
    }

    for (let offset = 1000; offset < 100000; offset += 1000) {
      const { data, error } = await supabase
        .from('field_events')
        .select(FIELD_EVENT_COLUMNS)
        .eq('status', 'PENDING')
        .order('received_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1000)
        .range(offset, offset + 999);
      if (error) throw error;
      const rows = data || [];
      let added = 0;
      for (const r of rows) {
        const mapped = mapFieldEvent(r);
        if (!seenIds.has(mapped.id)) {
          seenIds.add(mapped.id);
          out.push(mapped);
          added++;
        }
      }
      if (added === 0 || rows.length !== 1000) break;
    }
    return out;
  } catch (err) {
    await reportCaughtError('fetchAllPendingFieldEvents', err, { showPopup: false });
    return null;
  }
}

/** (31 Oct 2026) CSV export: every merchant app record (all statuses, kept without time limit), newest first, 1,000 per request. */
export async function fetchAllFieldEvents(status: 'ALL' | FieldEventStatus = 'ALL'): Promise<FieldEvent[]> {
  const out: FieldEvent[] = [];
  for (let offset = 0; offset < 500000; offset += 1000) {
    let q: any = supabase.from('field_events').select(FIELD_EVENT_COLUMNS);
    if (status !== 'ALL') q = q.eq('status', status);
    const { data, error } = await q.order('received_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []).map(mapFieldEvent));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Fetch merchant app field records within a YYYY-MM-DD Phnom Penh (+07:00) date window so historical dates beyond the initial 1,000 reviewed cap load on demand. */
export async function fetchFieldEventsByDateRange(
  fromYmd?: string,
  toYmd?: string,
  status: 'ALL' | FieldEventStatus = 'ALL'
): Promise<FieldEvent[] | null> {
  const out: FieldEvent[] = [];
  const seenIds = new Set<number>();
  const fromIso = fromYmd ? `${fromYmd}T00:00:00+07:00` : '';
  const toIso = toYmd ? `${toYmd}T23:59:59.999+07:00` : '';
  try {
    for (let offset = 0; offset < 50000; offset += 1000) {
      let q: any = supabase.from('field_events').select(FIELD_EVENT_COLUMNS);
      if (status !== 'ALL') q = q.eq('status', status);
      if (fromIso) q = q.gte('received_at', fromIso);
      if (toIso) q = q.lte('received_at', toIso);
      const { data, error } = await q
        .order('received_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1000)
        .range(offset, offset + 999);
      if (error) throw error;
      const rows = data || [];
      let added = 0;
      for (const r of rows) {
        const mapped = mapFieldEvent(r);
        if (!seenIds.has(mapped.id)) {
          seenIds.add(mapped.id);
          out.push(mapped);
          added++;
        }
      }
      if (added === 0 || rows.length < 1000) break;
    }
    return out;
  } catch (err) {
    await reportCaughtError('fetchFieldEventsByDateRange', err, { showPopup: false });
    return null;
  }
}

export async function fetchReviewedFieldEvents(limit = 1000, offset = 0): Promise<FieldEvent[] | null> {
  const safeLimit = Math.max(1, Math.min(limit, 1000));
  const safeOffset = Math.max(0, offset);
  try {
    const { data, error } = await supabase
      .from('field_events')
      .select(FIELD_EVENT_COLUMNS)
      .neq('status', 'PENDING')
      .order('received_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(safeLimit)
      .range(safeOffset, safeOffset + safeLimit - 1);
    if (error) throw error;
    return (data || []).map(mapFieldEvent);
  } catch (err) {
    await reportCaughtError('fetchReviewedFieldEvents', err, { showPopup: false });
    return null;
  }
}

export async function countPendingFieldEvents(): Promise<number | null> {
  try {
    const { count, error } = await supabase
      .from('field_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'PENDING');
    if (error) throw error;
    return count || 0;
  } catch (err) {
    await reportCaughtError('countPendingFieldEvents', err, { showPopup: false });
    return null;
  }
}

let pendingGroupsRpcSupported: boolean | null = null;

/**
 * Waiting records per device type (badges of the Merchant App Review sub-menus).
 * Uses grouped server RPC (~3ms, ~300 rows) with paginated fallback for older/mocked backends.
 */
/** (25 Nov 2026) The raw waiting-record groups (null when they could not be read) - read once at sign-in, used by the
 *  first count of the app (countPendingFieldEventsByType). */
export async function fetchPendingFieldEventGroups(): Promise<Array<Record<string, any>> | null> {
  if (!isSupabaseConfigured || pendingGroupsRpcSupported === false) return null;
  const { data, error } = await supabase.rpc('pending_field_event_groups');
  return !error && Array.isArray(data) ? (data as Array<Record<string, any>>) : null;
}

/** (26 Nov 2026) The number of waiting records on the server (all of them, any area) - a cheap check that the list on the
 *  screen is complete. null when it could not be read. */
export async function countAllPendingFieldEvents(): Promise<number | null> {
  try {
    const { count, error } = await supabase.from('field_events').select('id', { count: 'exact', head: true }).eq('status', 'PENDING');
    if (error) throw error;
    return typeof count === 'number' ? count : null;
  } catch { return null; }
}

export async function countPendingFieldEventsByType(
  scope: FieldScope = 'ALL',
  branches: Branch[] = []
): Promise<{ pos: number; sb: number } | null> {
  try {
    if (scope !== 'PHNOM_PENH') {
      const [all, sb] = await Promise.all([
        supabase.from('field_events').select('id', { count: 'exact', head: true }).eq('status', 'PENDING'),
        supabase.from('field_events').select('id', { count: 'exact', head: true }).eq('status', 'PENDING').eq('device_type', 'Sound Box'),
      ]);
      if (all.error) throw all.error;
      if (sb.error) throw sb.error;
      const s = sb.count || 0;
      return { pos: Math.max(0, (all.count || 0) - s), sb: s };
    }

    const regionsPromise = fetchBranchRegions();
    if (pendingGroupsRpcSupported !== false) {
      // (25 Nov 2026) the first count after sign-in uses the groups read at the sign-in tap (see startEarly in AuthGate)
      const early = await takeEarly<Array<Record<string, any>>>('pendgroups');
      const { data: grpData, error: grpErr } = early ? { data: early, error: null } : await supabase.rpc('pending_field_event_groups');
      if (!grpErr && Array.isArray(grpData)) {
        pendingGroupsRpcSupported = true;
        const targets = (grpData as Array<Record<string, any>>).map((r) => ({
          deviceType: r.device_type === 'Sound Box' ? 'Sound Box' : 'POS Terminal',
          branchId: r.branch_id ?? null,
          branchText: r.branch_text ?? '',
          staffId: r.staff_id ?? null,
          count: Number(r.n) || 0,
        }));
        const regions = await regionsPromise;
        return countPendingFieldEventsScoped(targets, scope, branches, regions);
      }
      if (/PGRST202|42883|does not exist|not in the stand-in/i.test(grpErr?.message || '')) {
        pendingGroupsRpcSupported = false;
      }
    }

    const seenIds = new Set<number>();
    const targets: Array<{ deviceType: string; branchId: string | null; branchText: string; staffId: string | null }> = [];
    for (let offset = 0; offset < 100000; offset += 1000) {
      const { data, error } = await supabase
        .from('field_events')
        .select('id,device_type,branch_id,branch_text,staff_id')
        .eq('status', 'PENDING')
        .order('id', { ascending: false })
        .limit(1000)
        .range(offset, offset + 999);
      if (error) throw error;
      const rows = data || [];
      let added = 0;
      for (const r of rows as Array<Record<string, any>>) {
        const id = Number(r.id);
        if (!seenIds.has(id)) {
          seenIds.add(id);
          targets.push({
            deviceType: r.device_type === 'Sound Box' ? 'Sound Box' : 'POS Terminal',
            branchId: r.branch_id ?? null,
            branchText: r.branch_text ?? '',
            staffId: r.staff_id ?? null,
          });
          added++;
        }
      }
      if (added === 0 || rows.length !== 1000) break;
    }
    const regions = await regionsPromise;
    return countPendingFieldEventsScoped(targets, scope, branches, regions);
  } catch (err) {
    await reportCaughtError('countPendingFieldEventsByType', err, { showPopup: false });
    return null;
  }
}

export interface FieldInstallSummaryRow {
  id: number;
  sourceRecordId: string;
  unitNo: number;
  revision: number;
  deviceType: 'POS Terminal' | 'Sound Box';
  status: FieldEventStatus;
  branchId: string | null;
  branchText: string;
  staffId: string;
  staffName: string;
  mid?: string;
  outletName?: string;
  terminalName?: string;
  recordedAt: string;
  receivedAt: string;
}

const FIELD_INSTALL_SUMMARY_COLUMNS =
  'id,source_record_id,unit_no,revision,kind,device_type,status,branch_id,branch_text,staff_id,staff_name,mid,outlet_name,terminal_name,recorded_at,received_at,updated_at';

export interface MonthlyInstallSessionBucket {
  key: string;
  pos: number;
  sb: number;
  pendingPos: number;
  pendingSb: number;
}

const INSTALL_SESSION_CACHE_PREFIX = 'dash_monthly_installs_v1:';
const INSTALL_SESSION_TTL_MS = 10 * 60_000;

let fieldInstallsCache: FieldInstallSummaryRow[] | null = null;
let fieldInstallsCacheAt = 0;
let fieldInstallsCoveredDays = 0;
let fieldInstallsInflight: Promise<FieldInstallSummaryRow[] | null> | null = null;
let fieldInstallsInflightDays = 0;
/** (23 Nov 2026, speed) the newest updated_at seen: a refresh asks only for install records changed since then */
let fieldInstallsDeltaFrom: string | null = null;

function clearMonthlyInstallSessionStorage(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(INSTALL_SESSION_CACHE_PREFIX)) sessionStorage.removeItem(k);
    }
  } catch { /* ignore storage restrictions */ }
}

clearOnUserChange(() => {
  fieldInstallsCache = null;
  fieldInstallsCacheAt = 0;
  fieldInstallsCoveredDays = 0;
  fieldInstallsInflight = null;
  fieldInstallsInflightDays = 0;
  fieldInstallsDeltaFrom = null;
  clearMonthlyInstallSessionStorage();
});

export function getCachedMonthlyInstallFieldEvents(): FieldInstallSummaryRow[] | null {
  return fieldInstallsCache;
}

export function getCachedMonthlyInstallFieldEventsCoveredDays(): number {
  return fieldInstallsCoveredDays;
}

export function getCachedMonthlyInstallBuckets(
  scopeKey: string,
  minDays: number
): { buckets: MonthlyInstallSessionBucket[]; coveredDays: number; totalMerchants?: number } | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(`${INSTALL_SESSION_CACHE_PREFIX}${scopeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      at?: number;
      uid?: string | null;
      coveredDays?: number;
      buckets?: MonthlyInstallSessionBucket[];
      totalMerchants?: number;
    };
    if (!parsed || !Array.isArray(parsed.buckets)) return null;
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > INSTALL_SESSION_TTL_MS) return null;
    if ((parsed.coveredDays || 0) < minDays) return null;
    if (cacheOwner() !== undefined && parsed.uid !== cacheOwner()) return null;
    return {
      buckets: parsed.buckets,
      coveredDays: parsed.coveredDays || 0,
      totalMerchants: typeof parsed.totalMerchants === 'number' ? parsed.totalMerchants : undefined,
    };
  } catch {
    return null;
  }
}

export function setCachedMonthlyInstallBuckets(
  scopeKey: string,
  coveredDays: number,
  buckets: MonthlyInstallSessionBucket[],
  totalMerchants?: number
): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(
      `${INSTALL_SESSION_CACHE_PREFIX}${scopeKey}`,
      JSON.stringify({
        at: Date.now(),
        uid: cacheOwner() ?? null,
        coveredDays,
        buckets,
        ...(typeof totalMerchants === 'number' ? { totalMerchants } : {}),
      })
    );
  } catch { /* ignore storage quota errors */ }
}

export function clearMonthlyInstallFieldEventsCache(): void {
  fieldInstallsDeltaFrom = null;
  fieldInstallsCache = null;
  fieldInstallsCacheAt = 0;
  fieldInstallsCoveredDays = 0;
  clearMonthlyInstallSessionStorage();
}
registerPortalCacheInvalidator(['field'], () => { fieldInstallsCacheAt = 0; });

async function fetchFieldInstallStatusStream(
  status: 'APPROVED' | 'PENDING',
  sinceIso: string,
  beforeIso?: string
): Promise<Array<Record<string, any>>> {
  const PAGE = 1000;
  const WAVE_PAGES = 3;
  const collected: Array<Record<string, any>> = [];
  const seenIds = new Set<number>();

  const fetchPage = async (offset: number): Promise<Array<Record<string, any>>> => {
    let q = supabase
      .from('field_events')
      .select(FIELD_INSTALL_SUMMARY_COLUMNS)
      .eq('status', status)
      .eq('kind', 'INSTALL')
      .gte('received_at', sinceIso);
    if (beforeIso) q = q.lt('received_at', beforeIso);
    const { data, error } = await q
      .order('received_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PAGE)
      .range(offset, offset + PAGE - 1);
    if (error) throw error;
    return (data || []) as Array<Record<string, any>>;
  };

  const ingest = (rows: Array<Record<string, any>>): number => {
    let added = 0;
    for (const r of rows) {
      const id = Number(r.id);
      if (!seenIds.has(id)) {
        seenIds.add(id);
        added++;
        collected.push(r);
      }
    }
    return added;
  };

  const first = await fetchPage(0);
  const firstAdded = ingest(first);
  if (firstAdded === 0 || first.length < PAGE) return collected;

  for (let base = PAGE; base < 50000; base += PAGE * WAVE_PAGES) {
    const offsets: number[] = [];
    for (let i = 0; i < WAVE_PAGES && base + i * PAGE < 50000; i++) {
      offsets.push(base + i * PAGE);
    }
    const wave = await Promise.all(offsets.map((off) => fetchPage(off)));
    let waveAdded = 0;
    let shouldContinue = true;
    for (const page of wave) {
      waveAdded += ingest(page);
      if (page.length < PAGE) {
        shouldContinue = false;
        break;
      }
    }
    if (!shouldContinue || waveAdded === 0) break;
  }

  return collected;
}

/** One counted install row (APPROVED or PENDING INSTALL), or null when the record no longer counts. */
function mapFieldInstallRow(r: Record<string, any>): FieldInstallSummaryRow | null {
  if (r.kind !== 'INSTALL') return null;
  if (r.status !== 'APPROVED' && r.status !== 'PENDING') return null;
  return {
    id: Number(r.id),
    sourceRecordId: String(r.source_record_id || ''),
    unitNo: Number(r.unit_no) || 1,
    revision: Number(r.revision) || 1,
    deviceType: r.device_type === 'Sound Box' ? 'Sound Box' : 'POS Terminal',
    status: r.status,
    branchId: r.branch_id ?? null,
    branchText: String(r.branch_text || ''),
    staffId: String(r.staff_id || ''),
    staffName: String(r.staff_name || ''),
    mid: String(r.mid || ''),
    outletName: String(r.outlet_name || ''),
    terminalName: String(r.terminal_name || ''),
    recordedAt: String(r.recorded_at || ''),
    receivedAt: String(r.received_at || ''),
  };
}

/** Remembers the newest server updated_at (minus 2 minutes of overlap: two saves in the same moment are never missed). */
function noteFieldInstallsSeen(rows: Array<Record<string, any>>): void {
  let max = fieldInstallsDeltaFrom ? Date.parse(fieldInstallsDeltaFrom) + 120_000 : 0;
  for (const r of rows) { const t = Date.parse(String(r.updated_at || '')); if (t > max) max = t; }
  if (max) fieldInstallsDeltaFrom = new Date(max - 120_000).toISOString();
}

/** INSTALL records saved since `sinceIso` (any status: one approved, rejected or superseded since is in it too). */
async function fetchFieldInstallChanges(sinceIso: string): Promise<Array<Record<string, any>>> {
  const out: Array<Record<string, any>> = [];
  for (let offset = 0; offset < 50000; offset += 1000) {
    const { data, error } = await supabase
      .from('field_events')
      .select(FIELD_INSTALL_SUMMARY_COLUMNS)
      .eq('kind', 'INSTALL')
      .gte('updated_at', sinceIso)
      .order('updated_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + 999);
    if (error) throw error;
    out.push(...((data || []) as Array<Record<string, any>>));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** How many installs count (APPROVED or PENDING, received since `sinceIso`) - the check that the merged copy is complete. */
async function countFieldInstalls(sinceIso: string): Promise<number | null> {
  const { count, error } = await supabase
    .from('field_events')
    .select('id', { count: 'exact', head: true })
    .eq('kind', 'INSTALL')
    .in('status', ['APPROVED', 'PENDING'])
    .gte('received_at', sinceIso);
  return error ? null : count ?? null;
}

/**
 * Fetches Merchant Visit app INSTALL submissions (`APPROVED` and `PENDING` — unapproved updates
 * still count) using parallel index-aligned status streams and batched parallel pagination.
 * Defaults to 220 days (~7 months for fast default 6M/3M paint) and expands up to 430 days on demand.
 */
export async function fetchMonthlyInstallFieldEvents(
  force = false,
  minDays = 220
): Promise<FieldInstallSummaryRow[] | null> {
  if (!isSupabaseConfigured) return null;
  const targetDays = Math.max(220, minDays);
  if (
    !force &&
    fieldInstallsCache &&
    fieldInstallsCoveredDays >= targetDays &&
    Date.now() - fieldInstallsCacheAt < 300_000
  ) {
    return fieldInstallsCache;
  }
  if (!force && fieldInstallsInflight && fieldInstallsInflightDays >= targetDays) {
    return fieldInstallsInflight;
  }

  let task!: Promise<FieldInstallSummaryRow[] | null>;
  task = (async () => {
    try {
      const sinceIso = new Date(Date.now() - targetDays * 86400000).toISOString();
      const cached = fieldInstallsCache;
      const coveredDays = fieldInstallsCoveredDays;
      let rows: Map<number, FieldInstallSummaryRow> | null = null;
      if (cached && fieldInstallsDeltaFrom) {
        // (23 Nov 2026, speed) the copy we hold is reused: only the install records changed since (and, when the window
        // grows from 220 to 430 days, only the older days still missing) are asked for - not the whole history again
        rows = new Map(cached.map((r) => [r.id, r]));
        const parts: Array<Promise<Array<Record<string, any>>>> = [fetchFieldInstallChanges(fieldInstallsDeltaFrom)];
        if (coveredDays < targetDays) {
          const oldSince = new Date(Date.now() - coveredDays * 86400000).toISOString();
          parts.push(fetchFieldInstallStatusStream('APPROVED', sinceIso, oldSince), fetchFieldInstallStatusStream('PENDING', sinceIso, oldSince));
        }
        const [changed, ...older] = await Promise.all(parts);
        for (const r of [...older.flat(), ...changed]) {
          const id = Number(r.id);
          rows.delete(id);
          const m = mapFieldInstallRow(r);
          if (m) rows.set(id, m);
        }
        for (const [id, r] of rows) if (r.receivedAt && r.receivedAt < sinceIso) rows.delete(id);
        // a record deleted on the server cannot show up as "changed": the server's count decides whether to read all again
        const expected = await countFieldInstalls(sinceIso);
        if (expected === null || expected !== rows.size) rows = null;
        noteFieldInstallsSeen([...changed, ...older.flat()]);
      }
      if (!rows) {
        const [approvedRows, pendingRows] = await Promise.all([
          fetchFieldInstallStatusStream('APPROVED', sinceIso),
          fetchFieldInstallStatusStream('PENDING', sinceIso),
        ]);
        rows = new Map();
        for (const r of [...pendingRows, ...approvedRows]) {
          const id = Number(r.id);
          if (rows.has(id)) continue;
          const m = mapFieldInstallRow(r);
          if (m) rows.set(id, m);
        }
        fieldInstallsDeltaFrom = null;
        noteFieldInstallsSeen([...pendingRows, ...approvedRows]);
      }

      const out = [...rows.values()];
      fieldInstallsCache = out;
      fieldInstallsCacheAt = Date.now();
      fieldInstallsCoveredDays = targetDays;
      return out;
    } catch (err) {
      await reportCaughtError('fetchMonthlyInstallFieldEvents', err, { showPopup: false });
      return null;
    } finally {
      if (fieldInstallsInflight === task) {
        fieldInstallsInflight = null;
        fieldInstallsInflightDays = 0;
      }
    }
  })();

  fieldInstallsInflight = task;
  fieldInstallsInflightDays = targetDays;
  return task;
}

export function subscribeToFieldEvents(
  onChange: (e: FieldEvent) => void,
  opts: { onDelete?: (id: number) => void; onStatus?: (live: boolean) => void } = {}
): () => void {
  if (!isSupabaseConfigured) return () => {};
  const channel = supabase
    .channel(channelName('field_events_feed'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'field_events' }, (payload) => {
      if (payload.eventType === 'DELETE') {                              // (26 Nov 2026) a deleted record leaves the list at once
        const id = Number((payload.old as any)?.id);
        if (id && opts.onDelete) opts.onDelete(id);
        return;
      }
      if (payload.new && (payload.new as any).id) onChange(mapFieldEvent(payload.new));
    })
    .subscribe((status) => { if (opts.onStatus) opts.onStatus(status === 'SUBSCRIBED'); });
  return () => {
    supabase.removeChannel(channel);
  };
}

export async function recheckFieldEvent(id: number, branchId?: string): Promise<FieldIssue[]> {
  try {
    const { data, error } = await supabase.rpc('field_recheck', { p_id: id, p_branch: branchId || null });
    if (error) throw error;
    return Array.isArray(data) ? data : [];
  } catch (err) {
    await reportCaughtError('recheckFieldEvent', err, { target: String(id) });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

export async function approveFieldEvent(
  id: number,
  note: string,
  opt: { branch_id?: string; return_stage?: string; acknowledge?: boolean }
): Promise<any> {
  try {
    const { data, error } = await supabase.rpc('field_approve', { p_id: id, p_note: note || null, p_opt: opt });
    if (error) throw error;
    clearMonthlyInstallFieldEventsCache();
    emitPortalSync(['field', 'devices', 'materials', 'kpi'], { broadcast: true });
    return data;
  } catch (err) {
    await reportCaughtError('approveFieldEvent', err, { target: String(id) });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

export async function rejectFieldEvent(id: number, note: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('field_reject', { p_id: id, p_note: note });
    if (error) throw error;
    emitPortalSync(['field', 'kpi'], { broadcast: true });
  } catch (err) {
    await reportCaughtError('rejectFieldEvent', err, { target: String(id) });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

/* ---------------------------------------------------------------------------------------------------------------------
 * (28 Oct 2026) KHQR entries from the Merchant Visit phone app: New Installation and QR Replacement.
 * Written only by the phone app's server (qr_submit / qr_log_attempt); the dashboard reads them page by page (50 or
 * 100 rows, newest first). No review step: a "failed attempt" is a Submit the app restricted because a QR had another
 * MID; the dashboard tracks who had them.
 * ------------------------------------------------------------------------------------------------------------------- */
export type QrActivity = 'NEW_INSTALLATION' | 'QR_REPLACEMENT';
export interface QrMismatch {
  at?: string;
  expectedMid?: string;
  gotMid?: string;
  gotName?: string;
}
export interface QrEntry {
  id: number;
  recordId: string;
  activity: QrActivity;
  staffId: string;
  staffName: string;
  branchText: string;
  branchId: string | null;
  merchantName: string;
  merchantNameKh: string;
  mid: string;
  qrExpected: number;
  qrCount: number;
  failedAttempts: number;
  status: 'COMPLETED' | 'FAILED_ATTEMPT';
  attempts: QrMismatch[];
  location: string;
  khan: string;
  latitude: number | null;
  longitude: number | null;
  gpsAccuracy: number | null;
  remark: string;
  photoCount: number;
  telegramLink: string;
  appVersion: string;
  capturedAt: string | null;
  submittedAt: string;
}
export interface QrSummary {
  total: number;
  completed: number;
  failed: number;
  install: number;
  replace: number;
  qr: number;
  attempts: number;
  staffFailed: number;
  wrongScans: number;         // (30 Oct 2026) wrong MID scanned, recorded at scan time (0 until migration 08 is run)
  wrongScanStaff: number;
  sharedMids: number;         // (30 Oct 2026) MID-days entered by 2+ different staff
  sharedMidStaff: number;
}
export const QR_ACTIVITY_LABEL: Record<QrActivity, string> = {
  NEW_INSTALLATION: 'New Installation',
  QR_REPLACEMENT: 'QR Replacement',
};

const QR_COLUMNS =
  'id,record_id,activity,staff_id,staff_name,branch_text,branch_id,merchant_name,merchant_name_kh,mid,qr_expected,qr_count,' +
  'failed_attempts,status,attempts,location,khan,latitude,longitude,gps_accuracy,remark,photo_count,telegram_link,app_version,' +
  'captured_at,submitted_at';

const num = (v: any): number | null => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
export function mapQrEntry(r: any): QrEntry {
  const attempts = Array.isArray(r.attempts) ? r.attempts : [];
  return {
    id: Number(r.id),
    recordId: r.record_id || '',
    activity: r.activity === 'QR_REPLACEMENT' ? 'QR_REPLACEMENT' : 'NEW_INSTALLATION',
    staffId: r.staff_id || '',
    staffName: r.staff_name || '',
    branchText: r.branch_text || '',
    branchId: r.branch_id ?? null,
    merchantName: r.merchant_name || '',
    merchantNameKh: r.merchant_name_kh || '',
    mid: r.mid || '',
    qrExpected: Number(r.qr_expected) || 0,
    qrCount: Number(r.qr_count) || 0,
    failedAttempts: Number(r.failed_attempts) || 0,
    status: Number(r.failed_attempts) > 0 ? 'FAILED_ATTEMPT' : 'COMPLETED',
    attempts: attempts.map((a: any) => ({
      at: a?.at || undefined,
      expectedMid: a?.expected_mid || a?.expected || undefined,
      gotMid: a?.got_mid || a?.got || undefined,
      gotName: a?.got_name || a?.gotName || undefined,
    })),
    location: r.location || '',
    khan: r.khan || '',
    latitude: num(r.latitude),
    longitude: num(r.longitude),
    gpsAccuracy: num(r.gps_accuracy),
    remark: r.remark || '',
    photoCount: Number(r.photo_count) || 0,
    telegramLink: r.telegram_link || '',
    appVersion: r.app_version || '',
    capturedAt: r.captured_at || null,
    submittedAt: r.submitted_at,
  };
}

// ============================== PERMANENT DELETE (4 Nov 2026) ==============================
// Phone App Review: a Super Admin deletes records for good. The server refuses approved POS / Sound Box records (they
// changed the stock) and keeps the Record IDs so the Merchant Visit app never sends them again.
export type PhoneRecordSource = 'FIELD' | 'KHQR' | 'KHQR_ATTEMPT' | 'CC' | 'VISIT';
export interface PhoneDeleteResult {
  deleted: number;
  refused: { id: number; record: string; why: string }[];
  notFound: number;
}
export async function deletePhoneRecords(source: PhoneRecordSource, ids: number[], reason: string, recordIds: string[] = []): Promise<PhoneDeleteResult> {
  const out: PhoneDeleteResult = { deleted: 0, refused: [], notFound: 0 };
  const n = Math.max(ids.length, recordIds.length);
  for (let i = 0; i < n; i += 500) {                                 // (the server takes 500 per call; KHQR may be named by Record ID)
    const p: Record<string, unknown> = { source, ids: ids.slice(i, i + 500), reason };
    if (recordIds.length) p.record_ids = recordIds.slice(i, i + 500);
    const { data, error } = await supabase.rpc('admin_delete_phone_records', { p });
    if (error) throw new Error(error.message);
    const d: any = data || {};
    out.deleted += Number(d.deleted) || 0;
    out.notFound += Number(d.not_found) || 0;
    if (Array.isArray(d.refused)) out.refused.push(...d.refused.map((r: any) => ({ id: Number(r.id), record: String(r.record || ''), why: String(r.why || '') })));
  }
  if (out.deleted > 0) {
    const domain: SyncDomain =
      source === 'FIELD' ? 'field' : source === 'VISIT' ? 'mv' : source === 'CC' ? 'cc' : 'qr';
    emitPortalSync([domain, 'kpi'], { broadcast: true });
  }
  return out;
}

// ============================== MERCHANT VISITS (4 Nov 2026) ==============================
// Every Merchant Visit form activity (Account Opening, QR Merchant Onboarding, KHQR Issue, ...) from the phone app.
// Written by the phone app's server only (mv_visit_sync); read here with the row rules (admins: all, branch users: theirs).
export interface MvVisit {
  id: number;
  recordId: string;
  activity: string;
  merchantName: string;
  mid: string;
  location: string;
  khan: string;
  latitude: number | null;
  longitude: number | null;
  remarks: string;
  answers: Record<string, string>;
  photoLink: string;
  staffId: string;
  staffName: string;
  branchText: string;
  branchId: string;
  submittedAt: string;
  editedAt: string | null;
}
export interface MvVisitQuery {
  from?: string | null;
  to?: string | null;
  activity?: string;
  region?: FieldScope;
  branchId?: string;
  search?: string;
}
export interface MvVisitSummary {
  total: number;
  staff: number;
  branches: number;
  noBranch: number;
  withGps: number;
  byActivity: { activity: string; n: number }[];
}
const MV_COLUMNS = 'id,record_id,activity,merchant_name,mid,location,khan,latitude,longitude,remarks,answers,photo_link,staff_id,staff_name,branch_text,branch_id,submitted_at,edited_at';
function mapMvVisit(r: any): MvVisit {
  const num = (v: any) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));
  return {
    id: r.id, recordId: r.record_id, activity: r.activity || '', merchantName: r.merchant_name || '', mid: r.mid || '',
    location: r.location || '', khan: r.khan || '', latitude: num(r.latitude), longitude: num(r.longitude), remarks: r.remarks || '',
    answers: r.answers && typeof r.answers === 'object' ? r.answers : {}, photoLink: r.photo_link || '',
    staffId: r.staff_id || '', staffName: r.staff_name || '', branchText: r.branch_text || '', branchId: r.branch_id || '',
    submittedAt: r.submitted_at, editedAt: r.edited_at || null,
  };
}
function applyMvFilters(q: any, p: MvVisitQuery) {
  let query = q;
  if (p.from) query = query.gte('submitted_at', p.from);
  if (p.to) query = query.lt('submitted_at', p.to);
  if (p.activity) query = query.eq('activity', p.activity);
  if (p.branchId === 'NONE') query = query.is('branch_id', null);
  else if (p.branchId) query = query.eq('branch_id', p.branchId);
  else if (p.region === 'PHNOM_PENH') query = query.in('branch_id', PHNOM_PENH_BRANCH_CODE_LIST);
  else if (p.region === 'REGIONAL') query = query.not('branch_id', 'in', `(${PHNOM_PENH_BRANCH_CODE_LIST.join(',')})`);
  const term = cleanSearchTerm(p.search);
  if (term) {
    if (/^\d{4,15}$/.test(term)) query = query.like('mid', `%${term}%`);
    else query = query.or(`merchant_name.ilike.%${term}%,record_id.ilike.%${term}%,staff_name.ilike.%${term}%,staff_id.ilike.%${term}%`);
  }
  return query;
}
/** One page of merchant visits, newest first. The total counts the same filters. */
export async function fetchMvVisitsPage(p: MvVisitQuery & { page?: number; pageSize?: number }): Promise<PaginatedResult<MvVisit>> {
  const pageSize = p.pageSize === 1000 ? 1000 : p.pageSize === 100 ? 100 : 50;
  const page = Math.max(1, p.page || 1);
  const offset = (page - 1) * pageSize;
  try {
    const { data, count, error } = await applyMvFilters(supabase.from('mv_visits').select(MV_COLUMNS, { count: 'exact' }), p)
      .order('submitted_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    return { rows: (data || []).map(mapMvVisit), total: count || 0, page, pageSize };
  } catch (err) {
    await reportCaughtError('fetchMvVisitsPage', err, { showPopup: false });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}
/** Totals of a period (the reader's row rules apply). */
export async function fetchMvVisitSummary(from: string | null, to: string | null): Promise<MvVisitSummary | null> {
  try {
    const { data, error } = await supabase.rpc('mv_visit_summary', { p_from: from, p_to: to });
    if (error) throw error;
    const d: any = data || {};
    return {
      total: Number(d.total) || 0, staff: Number(d.staff) || 0, branches: Number(d.branches) || 0, noBranch: Number(d.no_branch) || 0,
      withGps: Number(d.with_gps) || 0,
      byActivity: Array.isArray(d.by_activity) ? d.by_activity.map((x: any) => ({ activity: String(x.activity || ''), n: Number(x.n) || 0 })) : [],
    };
  } catch (err) {
    await reportCaughtError('fetchMvVisitSummary', err, { showPopup: false });
    return null;
  }
}

export interface QrQuery {
  from?: string | null;        // ISO, inclusive
  to?: string | null;          // ISO, exclusive
  status?: 'ALL' | 'COMPLETED' | 'FAILED_ATTEMPT';
  activity?: 'ALL' | QrActivity;
  region?: FieldScope;
  branchId?: string;
  staffId?: string;
  search?: string;
}

function applyQrFilters(q: any, p: QrQuery) {
  let query = q;
  if (p.from) query = query.gte('submitted_at', p.from);
  if (p.to) query = query.lt('submitted_at', p.to);
  if (p.status === 'COMPLETED') query = query.eq('failed_attempts', 0);
  else if (p.status === 'FAILED_ATTEMPT') query = query.gt('failed_attempts', 0);
  if (p.activity && p.activity !== 'ALL') query = query.eq('activity', p.activity);
  if (p.branchId) query = query.eq('branch_id', p.branchId);
  else if (p.region === 'PHNOM_PENH') query = query.in('branch_id', PHNOM_PENH_BRANCH_CODE_LIST);
  else if (p.region === 'REGIONAL') query = query.not('branch_id', 'in', `(${PHNOM_PENH_BRANCH_CODE_LIST.join(',')})`);
  if (p.staffId) query = query.eq('staff_id', p.staffId);
  const term = cleanSearchTerm(p.search);
  if (term) {
    if (/^\d{15}$/.test(term)) query = query.eq('mid', term);                       // a full MID: the index is used
    else if (/^\d{4,14}$/.test(term)) query = query.like('mid', `%${term}%`);
    else query = query.or(`merchant_name.ilike.%${term}%,merchant_name_kh.ilike.%${term}%,record_id.ilike.%${term}%,staff_name.ilike.%${term}%,staff_id.ilike.%${term}%`);
  }
  return query;
}

/** One page of KHQR entries, newest first. The total counts the same filters.
 *  (26 Nov 2026, speed) `knownTotal`: the total of the same filters counted moments ago - the page is then read without
 *  counting again (counting all ~28,000 entries took ~95% of the time of this read; the 50 rows themselves ~35 ms). */
export async function fetchQrEntriesPage(p: QrQuery & { page?: number; pageSize?: number }, opts: { knownTotal?: number } = {}): Promise<PaginatedResult<QrEntry>> {
  const pageSize = p.pageSize === 1000 ? 1000 : p.pageSize === 100 ? 100 : 50;   // (1,000: CSV export)
  const page = Math.max(1, p.page || 1);
  const offset = (page - 1) * pageSize;
  const known = typeof opts.knownTotal === 'number' && opts.knownTotal >= 0 ? opts.knownTotal : null;
  try {
    const q = applyQrFilters(supabase.from('qr_installations').select(QR_COLUMNS, known === null ? { count: 'exact' } : undefined), p)
      .order('submitted_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageSize - 1);
    const { data, count, error } = await q;
    if (error) throw error;
    return { rows: (data || []).map(mapQrEntry), total: known ?? (count || 0), page, pageSize };
  } catch (err) {
    await reportCaughtError('fetchQrEntriesPage', err, { showPopup: false });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

/** KHQR statistics of a period (one request; the reader's branch rules apply). */
/** (25 Nov 2026) the KHQR screen and its background warm-up asked at the same moment: one request now serves both */
export function fetchQrSummary(from: string | null, to: string | null): Promise<QrSummary | null> {
  return shareInflight(`qr_summary|${from}|${to}`, () => fetchQrSummaryOnce(from, to));
}
async function fetchQrSummaryOnce(from: string | null, to: string | null): Promise<QrSummary | null> {
  try {
    const { data, error } = await supabase.rpc('qr_summary', { p_from: from, p_to: to });
    if (error) throw error;
    const d: any = data || {};
    return {
      total: Number(d.total) || 0,
      completed: Number(d.completed) || 0,
      failed: Number(d.failed) || 0,
      install: Number(d.install) || 0,
      replace: Number(d.replace) || 0,
      qr: Number(d.qr) || 0,
      attempts: Number(d.attempts) || 0,
      staffFailed: Number(d.staff_failed) || 0,
      wrongScans: Number(d.wrong_scans) || 0,
      wrongScanStaff: Number(d.wrong_scan_staff) || 0,
      sharedMids: Number(d.shared_mids) || 0,
      sharedMidStaff: Number(d.shared_mid_staff) || 0,
    };
  } catch (err) {
    await reportCaughtError('fetchQrSummary', err, { showPopup: false });
    return null;
  }
}

/** (29 Oct 2026) Monthly KHQR totals (newest first): months still kept in detail + older months from the summary. */
export interface QrMonthTotal {
  month: string;          // yyyy-mm-dd (first day)
  entries: number;
  install: number;
  replace: number;
  qr: number;
  attempts: number;
  staffFailed: number;
  detailed: boolean;
  wrongScans: number;
}
export function fetchQrMonthHistory(months = 12): Promise<QrMonthTotal[] | null> {
  return shareInflight(`qr_month_history|${months}`, () => fetchQrMonthHistoryOnce(months));
}
async function fetchQrMonthHistoryOnce(months: number): Promise<QrMonthTotal[] | null> {
  try {
    const { data, error } = await supabase.rpc('qr_month_history', { p_months: months });
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map((r: any) => ({
      month: String(r.month || '').slice(0, 10),
      entries: Number(r.entries) || 0,
      install: Number(r.install) || 0,
      replace: Number(r.replace) || 0,
      qr: Number(r.qr) || 0,
      attempts: Number(r.attempts) || 0,
      staffFailed: Number(r.staff_failed) || 0,
      detailed: !!r.detailed,
      wrongScans: Number(r.wrong_scans) || 0,
    }));
  } catch (err) {
    await reportCaughtError('fetchQrMonthHistory', err, { showPopup: false });
    return null;
  }
}

/** (28 Oct 2026) One blocked Submit (a QR with another MID), as logged by the phone app. */
export interface QrAttempt {
  id: number;
  sessionId: string;
  activity: QrActivity | '';
  staffId: string;
  staffName: string;
  branchText: string;
  branchId: string | null;
  expectedMid: string;
  gotMid: string;
  gotName: string;
  scannedCount: number;
  clientAt: string | null;
  receivedAt: string;
  /** the entry saved later in the same scanning session (empty: never saved) */
  savedRecordId: string;
  savedPending?: boolean;     // the 'saved later' lookup is still on its way (shown as a placeholder)
  /** (30 Oct 2026) SUBMIT_BLOCKED: Submit tapped and blocked; WRONG_SCAN: wrong MID scanned (recorded at scan time) */
  kind: QrAttemptKind;
}
export type QrAttemptKind = 'SUBMIT_BLOCKED' | 'WRONG_SCAN';

/** The failed attempts log: one page, newest first; each row says whether its entry was saved later. */
/** (30 Oct 2026) One MID entered by two or more staff on the same day (Phnom Penh time), newest day first. */
export interface QrSharedMidItem { recordId: string; staffId: string; staffName: string; branch: string; activity: QrActivity | ''; qr: number; at: string }
export interface QrSharedMid {
  day: string; mid: string; merchantName: string; staffCount: number; entries: number; branches: string;
  firstAt: string; lastAt: string; items: QrSharedMidItem[];
}
export function fetchQrSharedMids(from: string | null, to: string | null, limit = 200): Promise<QrSharedMid[] | null> {
  return shareInflight(`qr_shared_mids|${from}|${to}|${limit}`, () => fetchQrSharedMidsOnce(from, to, limit));
}
async function fetchQrSharedMidsOnce(from: string | null, to: string | null, limit: number): Promise<QrSharedMid[] | null> {
  try {
    const { data, error } = await supabase.rpc('qr_shared_mids', { p_from: from, p_to: to, p_limit: limit });
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map((r: any) => ({
      day: String(r.day || '').slice(0, 10),
      mid: r.mid || '',
      merchantName: r.merchant_name || '',
      staffCount: Number(r.staff_count) || 0,
      entries: Number(r.entries) || 0,
      branches: r.branches || '',
      firstAt: r.first_at,
      lastAt: r.last_at,
      items: (Array.isArray(r.items) ? r.items : []).map((x: any) => ({
        recordId: x.record_id || '', staffId: x.staff_id || '', staffName: x.staff_name || '', branch: x.branch || '',
        activity: x.activity === 'NEW_INSTALLATION' || x.activity === 'QR_REPLACEMENT' ? x.activity : '',
        qr: Number(x.qr) || 0, at: x.at,
      })),
    }));
  } catch (err) {
    await reportCaughtError('fetchQrSharedMids', err, { showPopup: false });   // before migration 09: the section stays hidden
    return null;
  }
}

/** The entries saved later in the given scan sessions (session id -> record id). */
export async function fetchQrSavedBySessions(sessions: string[]): Promise<Map<string, string>> {
  const saved = new Map<string, string>();
  if (!sessions.length) return saved;
  const { data: ent, error } = await supabase.from('qr_installations').select('session_id,record_id').in('session_id', sessions);
  if (!error) (ent || []).forEach((r: any) => saved.set(r.session_id, r.record_id || ''));
  return saved;
}

export async function fetchQrAttemptsPage(p: {
  from?: string | null; to?: string | null; activity?: 'ALL' | QrActivity; region?: FieldScope; branchId?: string; staffId?: string; search?: string; page?: number; pageSize?: number;
  withSaved?: boolean;       // false: return the rows at once and look up 'saved later' separately (fetchQrSavedBySessions)
  kind?: 'ALL' | QrAttemptKind;
}): Promise<PaginatedResult<QrAttempt>> {
  const pageSize = p.pageSize === 1000 ? 1000 : p.pageSize === 100 ? 100 : 50;   // (1,000: CSV export)
  const page = Math.max(1, p.page || 1);
  const offset = (page - 1) * pageSize;
  const COLS = 'id,session_id,activity,staff_id,staff_name,branch_text,branch_id,expected_mid,got_mid,got_name,scanned_count,client_at,received_at';
  const kind = p.kind || 'ALL';
  try {
    const run = (withKind: boolean) => {
    let q: any = supabase
      .from('qr_attempts')
      .select(withKind ? `${COLS},kind` : COLS, { count: 'exact' });
    if (withKind && kind !== 'ALL') q = q.eq('kind', kind);
    if (p.from) q = q.gte('received_at', p.from);
    if (p.to) q = q.lt('received_at', p.to);
    if (p.activity && p.activity !== 'ALL') q = q.eq('activity', p.activity);
    if (p.branchId) q = q.eq('branch_id', p.branchId);
    else if (p.region === 'PHNOM_PENH') q = q.in('branch_id', PHNOM_PENH_BRANCH_CODE_LIST);
    else if (p.region === 'REGIONAL') q = q.not('branch_id', 'in', `(${PHNOM_PENH_BRANCH_CODE_LIST.join(',')})`);
    if (p.staffId) q = q.eq('staff_id', p.staffId);
    const term = cleanSearchTerm(p.search);
    if (term) {
      if (/^\d{4,15}$/.test(term)) q = q.or(`expected_mid.like.%${term}%,got_mid.like.%${term}%,staff_id.eq.${term}`);
      else q = q.or(`staff_name.ilike.%${term}%,got_name.ilike.%${term}%,branch_text.ilike.%${term}%`);
    }
    return q.order('received_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + pageSize - 1);
    };
    let { data, count, error } = await run(true);
    // before migration 08 there is no 'kind' column: every record is then a blocked Submit
    if (error && (error.code === '42703' || /kind/i.test(String(error.message || '')))) {
      if (kind === 'WRONG_SCAN') return { rows: [], total: 0, page, pageSize };
      ({ data, count, error } = await run(false));
    }
    if (error) throw error;
    const list = (data || []) as any[];
    // the entries saved later in these sessions (one request for the page)
    const sessions = Array.from(new Set(list.map((r) => r.session_id).filter(Boolean)));
    const saved = p.withSaved === false ? new Map<string, string>() : await fetchQrSavedBySessions(sessions);
    return {
      rows: list.map((r) => ({
        id: Number(r.id),
        sessionId: r.session_id || '',
        activity: r.activity === 'QR_REPLACEMENT' || r.activity === 'NEW_INSTALLATION' ? r.activity : '',
        staffId: r.staff_id || '',
        staffName: r.staff_name || '',
        branchText: r.branch_text || '',
        branchId: r.branch_id ?? null,
        expectedMid: r.expected_mid || '',
        gotMid: r.got_mid || '',
        gotName: r.got_name || '',
        scannedCount: Number(r.scanned_count) || 0,
        clientAt: r.client_at || null,
        receivedAt: r.received_at,
        savedRecordId: saved.get(r.session_id) || '',
        savedPending: p.withSaved === false && !!r.session_id,
        kind: (r.kind === 'WRONG_SCAN' ? 'WRONG_SCAN' : 'SUBMIT_BLOCKED') as QrAttemptKind,
      })),
      total: count || 0,
      page,
      pageSize,
    };
  } catch (err) {
    await reportCaughtError('fetchQrAttemptsPage', err, { showPopup: false });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

/** New entries, live.
 *  (20 Nov 2026) New entries only: each entry is changed again after it is saved (its Telegram link and photo count), and
 *  those changes were counted as "new" and made the page work out all its KHQR figures again (about 650 times a day). */
export function subscribeToQrEntries(onChange: (e: QrEntry) => void): () => void {
  if (!isSupabaseConfigured) return () => {};
  const channel = supabase
    .channel(channelName('qr_installations_feed'))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'qr_installations' }, (payload) => {
      if (payload.new && (payload.new as any).id) onChange(mapQrEntry(payload.new));
    })
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

export interface StaffAccount {
  userId: string;
  empId: string;
  name: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'BRANCH';
  branchId: string;
  position: string | null;
  contact: string | null;
  telegramUsername?: string | null;
  location?: string | null;
  /** (5 Dec 2026) User type: Phnom Penh or Regional (which Back Office KPI tasks the user records). null = the SQL of 5 Dec is not run */
  kpiRegion?: 'Phnom Penh' | 'Regional' | null;
  active: boolean;
  mustChangePassword: boolean;
  updatedAt: string;
}

const mapStaff = (r: any): StaffAccount => ({
  userId: r.user_id,
  empId: r.emp_id,
  name: r.name,
  role: r.role,
  branchId: r.branch_id,
  position: r.position,
  contact: r.contact,
  telegramUsername: r.telegram_username || null,
  location: r.location || 'Phnom Penh',
  kpiRegion: r.kpi_region === 'Regional' ? 'Regional' : r.kpi_region ? 'Phnom Penh' : null,
  active: !!r.active,
  mustChangePassword: !!r.must_change_password,
  updatedAt: r.updated_at,
});

export async function fetchStaffAccounts(limit = 100, offset = 0): Promise<StaffAccount[] | null> {
  const safeLimit = Math.max(1, Math.min(limit, 1000));   // (4 Nov 2026) pages of up to 1,000 (the API maximum): 1 request instead of 16
  try {
    const all: any[] = [];
    let curOffset = Math.max(0, offset);
    while (true) {
      const { data, error } = await supabase
        .from('staff_profiles')
        .select('*')
        .order('emp_id')
        .limit(safeLimit)
        .range(curOffset, curOffset + safeLimit - 1);
      if (error) throw error;
      const rows = data || [];
      all.push(...rows);
      if (rows.length < safeLimit || all.length >= 2000) break;
      curOffset += safeLimit;
    }
    return all.map(mapStaff);
  } catch (err) {
    await reportCaughtError('fetchStaffAccounts', err, { showPopup: false });
    return null;
  }
}

export async function saveStaffAccount(p: {
  emp_id: string;
  name: string;
  role: string;
  branch_id: string;
  position?: string;
  contact?: string;
  telegram_username?: string;
  location?: string;
  kpi_region?: 'Phnom Penh' | 'Regional';
  active: boolean;
  password?: string;
}): Promise<StaffAccount> {
  try {
    const body: any = Object.assign({}, p);
    if (!body.password) delete body.password;
    delete body.kpi_region;
    const { data, error } = await supabase.rpc('admin_save_staff', { p: body });
    if (error) throw error;
    let row: any = data;
    // (5 Dec 2026) the User type (Phnom Penh / Regional): its own call, only once the SQL of 5 Dec is run (the column exists)
    if (p.kpi_region && row && 'kpi_region' in row && row.kpi_region !== p.kpi_region) {
      const t = await supabase.rpc('admin_set_user_type', { p: { emp_id: p.emp_id, kpi_region: p.kpi_region } });
      if (t.error) throw t.error;
      row = t.data;
    }
    emitPortalSync(['staff', 'kpi'], { broadcast: true });
    return mapStaff(row);
  } catch (err) {
    await reportCaughtError('saveStaffAccount', err, { target: p.emp_id });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

export async function deleteStaffAccount(p: {
  emp_id: string;
  reason?: string;
}): Promise<{ deleted: boolean; emp_id: string; name?: string }> {
  try {
    const { data, error } = await supabase.rpc('admin_delete_staff', { p });
    if (error) {
      if (/could not find the function|admin_delete_staff/i.test(error.message || '')) {
        throw new Error('Database update required: run 20261120_04_staff_delete.sql in the Supabase SQL Editor.');
      }
      throw error;
    }
    emitPortalSync(['staff', 'kpi'], { broadcast: true });
    return data || { deleted: true, emp_id: p.emp_id };
  } catch (err) {
    await reportCaughtError('deleteStaffAccount', err, { target: p.emp_id });
    throw new Error(err instanceof Error ? err.message : String((err as any)?.message || err));
  }
}

export async function fetchBranchesFromSupabase(
  limit = 500,
  offset = 0
): Promise<{ id: string; code: string; name: string; region: string }[] | null> {
  if (!isSupabaseConfigured) return null;
  if (limit === 500 && offset === 0 && hasEarly('branches')) { const e = await takeEarly<any>('branches'); if (e) return e; }   // (25 Nov 2026) started at sign-in
  const safeLimit = Math.max(1, Math.min(limit, 1000));
  const safeOffset = Math.max(0, offset);
  try {
    const { data, error } = await supabase
      .from('branches')
      .select('id,code,name,region,active')
      .order('id')
      .limit(safeLimit)
      .range(safeOffset, safeOffset + safeLimit - 1);
    if (error) throw error;
    return (data || [])
      .filter((b: any) => b.active !== false)
      .map((b: any) => ({
        id: String(b.id),
        code: String(b.code || b.id),
        name: String(b.name || ''),
        region: String(b.region || ''),
      }));
  } catch (err) {
    await reportCaughtError('fetchBranchesFromSupabase', err, { showPopup: false });
    return null;
  }
}

export async function saveBranchOnServer(b: { id: string; name: string }): Promise<string> {
  if (!isSupabaseConfigured) return '';
  try {
    const { error } = await supabase
      .from('branches')
      .upsert({ id: b.id, code: b.id, name: b.name, active: true, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (error) throw error;
    emitPortalSync(['branches', 'kpi'], { broadcast: true });
    return '';
  } catch (err) {
    await reportCaughtError('saveBranchOnServer', err, { target: b.id });
    return err instanceof Error ? err.message : String((err as any)?.message || 'Network error');
  }
}

export async function traceOnServer(
  q: string
): Promise<{ events: FieldEvent[]; audit: ServerAuditEntry[]; ok: boolean }> {
  const term = q.trim().replace(/[^A-Za-z0-9\-_ ]/g, '');
  if (!isSupabaseConfigured || term.length < 4) return { events: [], audit: [], ok: true };
  try {
    const [ev, au] = await Promise.all([
      supabase
        .from('field_events')
        .select('*')
        .or(
          `serial.ilike.%${term}%,old_serial.ilike.%${term}%,mid.ilike.%${term}%,tid.ilike.%${term}%,old_battery.ilike.%${term}%,new_battery.ilike.%${term}%`
        )
        .order('received_at', { ascending: false })
        .limit(50)
        .range(0, 49),
      supabase
        .from('audit_logs')
        .select('*')
        .or(`detail.ilike.%${term}%,target.ilike.%${term}%`)
        .order('created_at', { ascending: false })
        .limit(50)
        .range(0, 49),
    ]);
    if (ev.error) throw ev.error;
    if (au.error) throw au.error;
    return {
      ok: true,
      events: (ev.data || []).map(mapFieldEvent),
      audit: (au.data || []).map((r: any) => ({
        id: r.id,
        title: r.title,
        detail: r.detail,
        role: r.role,
        branchId: r.branch_id,
        createdAt: r.created_at,
        actorEmp: r.actor_emp,
        actorName: r.actor_name,
        action: r.action,
        target: r.target,
      })),
    };
  } catch (err) {
    await reportCaughtError('traceOnServer', err, { target: term, showPopup: false });
    return { events: [], audit: [], ok: false };
  }
}

/**
 * Policy #28: Allows Super Admin and Admin to rename/correct a device serial number on Supabase
 * in case it was uploaded wrong. Inserts the new serial row (or updates primary key) and removes the old serial row.
 */
export async function renameDeviceSerialOnServer(
  oldSerial: string,
  newSerial: string,
  updatedDevice?: Device
): Promise<string> {
  if (!isSupabaseConfigured) return '';
  const cleanOld = oldSerial.trim();
  const cleanNew = newSerial.trim().toUpperCase();
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return '';

  try {
    let devToInsert = updatedDevice;
    if (!devToInsert) {
      const { data: oldRow, error: fetchErr } = await supabase
        .from('devices')
        .select('*')
        .eq('serial', cleanOld)
        .maybeSingle();
      if (fetchErr) throw fetchErr;
      if (!oldRow) {
        return `Original serial "${cleanOld}" not found in database.`;
      }
      devToInsert = mapRowToDevice(oldRow);
    }
    const newRow = mapDeviceToRow({ ...devToInsert, serial: cleanNew, rowVersion: undefined });
    delete newRow.row_version;

    // 1. Check if newSerial already exists
    const { data: existing } = await supabase
      .from('devices')
      .select('serial')
      .eq('serial', cleanNew)
      .maybeSingle();
    if (existing && existing.serial) {
      return `Serial "${cleanNew}" already exists in the database.`;
    }

    // 2. Insert the corrected serial row
    const { error: insertErr } = await supabase.from('devices').insert(newRow);
    if (insertErr) {
      throw insertErr;
    }

    // 3. Delete the old mistyped serial row
    const { error: deleteErr } = await supabase.from('devices').delete().eq('serial', cleanOld);
    if (deleteErr) {
      throw deleteErr;
    }
    clearInventoryCache();
    clearConfiguringCache();
    emitPortalSync(['devices', 'materials', 'kpi'], { broadcast: true, skipInvalidate: true });
    return '';
  } catch (err) {
    await reportCaughtError('renameDeviceSerialOnServer', err, { target: `${cleanOld} -> ${cleanNew}` });
    return err instanceof Error ? err.message : String((err as any)?.message || 'Failed to rename serial');
  }
}

/**
 * Policy #32: Live System Presence — see who is currently online and using the system in real time.
 */
export interface OnlineOperatorPresence {
  id?: string;
  uid: string;
  empId: string;
  name: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'BRANCH' | string;
  branchId: string;
  branchName?: string;
  activeTab?: string;
  onlineAt?: string;
  location?: string;
}

export function subscribeToOnlinePresence(
  currentOperator: OnlineOperatorPresence,
  onPresenceSync: (operators: OnlineOperatorPresence[]) => void
): { updateTab: (tab: string) => void; unsubscribe: () => void } {
  if (!isSupabaseConfigured) {
    onPresenceSync([currentOperator]);
    return {
      updateTab: (tab: string) => {
        onPresenceSync([{ ...currentOperator, activeTab: tab }]);
      },
      unsubscribe: () => {},
    };
  }

  let latestPayload: OnlineOperatorPresence = { ...currentOperator };
  const channel = supabase.channel('online_operators_presence', {
    config: {
      presence: {
        key: currentOperator.empId || currentOperator.uid,
      },
    },
  });

  const emitPresenceList = () => {
    try {
      const state = channel.presenceState<OnlineOperatorPresence>();
      const byEmp = new Map<string, OnlineOperatorPresence>();
      Object.values(state).forEach((entries) => {
        if (Array.isArray(entries)) {
          entries.forEach((entry) => {
            if (entry && (entry.empId || entry.uid)) {
              byEmp.set(entry.empId || entry.uid, entry);
            }
          });
        }
      });
      if (!byEmp.has(latestPayload.empId || latestPayload.uid)) {
        byEmp.set(latestPayload.empId || latestPayload.uid, latestPayload);
      }
      onPresenceSync(Array.from(byEmp.values()));
    } catch {
      onPresenceSync([latestPayload]);
    }
  };

  channel
    .on('presence', { event: 'sync' }, emitPresenceList)
    .on('presence', { event: 'join' }, emitPresenceList)
    .on('presence', { event: 'leave' }, emitPresenceList)
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        try {
          await channel.track(latestPayload);
          emitPresenceList();
        } catch {
          onPresenceSync([latestPayload]);
        }
      }
    });

  return {
    updateTab: (tab: string) => {
      latestPayload = { ...latestPayload, activeTab: tab };
      void channel.track(latestPayload).catch(() => {});
    },
    unsubscribe: () => {
      supabase.removeChannel(channel);
    },
  };
}

registerPortalCacheInvalidator(['devices'], clearConfiguringCache);
registerPortalCacheInvalidator(['field'], clearMonthlyInstallFieldEventsCache);

/**
 * Portal-wide real-time sync channel:
 *  1) Listens to Postgres CDC for all non-core portal tables (branches, staff, CC, KHQR, KPI, materials, MV, audit).
 *  2) Connects a shared Supabase Realtime broadcast channel (`portal_live_broadcast_v1`) so mutations propagate
 *     immediately across all connected users regardless of publication replication lag.
 */
export function subscribeToAllPortalChanges(): () => void {
  if (!isSupabaseConfigured) return () => {};

  const emitRemote = (domains: SyncDomain[]) => {
    emitPortalSync(domains, { source: 'remote', broadcast: false });
  };

  let broadcastReady = false;
  const broadcastCh = supabase
    .channel('portal_live_broadcast_v1', {
      config: {
        broadcast: { self: false, ack: false },
      },
    })
    .on('broadcast', { event: 'domain_sync' }, (msg: any) => {
      const p = msg?.payload;
      if (!p || p.sender === getPortalTabId() || !Array.isArray(p.domains)) return;
      emitRemote(p.domains as SyncDomain[]);
    })
    .subscribe((status) => {
      broadcastReady = status === 'SUBSCRIBED';
    });

  registerPortalBroadcastSender((domains) => {
    if (!broadcastReady) return;
    void broadcastCh
      .send({
        type: 'broadcast',
        event: 'domain_sync',
        payload: { sender: getPortalTabId(), domains },
      })
      .catch(() => {});
  });

  const cdcCh = supabase
    .channel(channelName('portal_cdc_feed'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'branches' }, () => emitRemote(['branches', 'kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'branch_aliases' }, () => emitRemote(['branches', 'kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_profiles' }, () => emitRemote(['staff', 'kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cc_entries' }, () => emitRemote(['cc', 'kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cc_settings' }, () => emitRemote(['cc']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'kpi_point_rules' }, () => emitRemote(['kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'kpi_settings' }, () => emitRemote(['kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'kpi_team_leads' }, () => emitRemote(['kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'mv_visits' }, () => emitRemote(['mv', 'kpi']))
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'qr_installations' }, () => emitRemote(['qr', 'kpi']))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'qr_installations' }, () => emitRemote(['kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'qr_attempts' }, () => emitRemote(['qr']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'field_events' }, () => emitRemote(['field', 'kpi']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'material_types' }, () => emitRemote(['materials']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'material_qty' }, () => emitRemote(['materials']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'material_lost' }, () => emitRemote(['materials']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'material_movements' }, () => emitRemote(['materials']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'material_serials' }, () => emitRemote(['materials']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'material_counts' }, () => emitRemote(['materials']))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'device_kits' }, () => emitRemote(['materials']))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'audit_logs' }, () => emitRemote(['audit']))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'phone_record_edits' }, () => emitRemote(['field', 'mv', 'cc', 'qr']))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'deleted_phone_records' }, () => emitRemote(['field', 'mv', 'cc', 'qr', 'kpi']))
    .subscribe((status) => { setLiveSync(status === 'SUBSCRIBED'); });   // (26 Nov 2026) copies stay valid while this feed is live

  return () => {
    setLiveSync(false);
    broadcastReady = false;
    registerPortalBroadcastSender(null);
    supabase.removeChannel(broadcastCh);
    supabase.removeChannel(cdcCh);
  };
}

const LOCAL_NOTIF_READS_PREFIX = 'crm_pos_notif_reads_v1_';
const MAX_STORED_NOTIF_READS = 500;
let notifReadsSchemaMissing = false;

function localNotifReadsKey(userKey?: string | null): string | null {
  const clean = String(userKey || '').trim();
  return clean ? `${LOCAL_NOTIF_READS_PREFIX}${clean}` : null;
}

export function readLocalNotifReads(userKey?: string | null): Set<string> {
  const out = new Set<string>();
  const key = localNotifReadsKey(userKey);
  if (!key || typeof localStorage === 'undefined') return out;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const s = String(item || '').trim();
        if (s) out.add(s);
      }
    }
  } catch {
    /* ignore storage errors */
  }
  return out;
}

function writeLocalNotifReads(userKey: string | null | undefined, ids: Iterable<string>): void {
  const key = localNotifReadsKey(userKey);
  if (!key || typeof localStorage === 'undefined') return;
  try {
    const arr = Array.from(new Set(Array.from(ids).map((s) => String(s || '').trim()).filter(Boolean)));
    const trimmed = arr.length > MAX_STORED_NOTIF_READS ? arr.slice(arr.length - MAX_STORED_NOTIF_READS) : arr;
    localStorage.setItem(key, JSON.stringify(trimmed));
  } catch {
    /* ignore storage errors */
  }
}

function isMissingNotifSchemaError(err: any): boolean {
  const msg = String(err?.message || err || '');
  const code = String(err?.code || '');
  return (
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    code === '42P01' ||
    code === '42883' ||
    /notification_reads|mark_notifications_read|schema cache|does not exist|not in the stand-in/i.test(msg)
  );
}

/**
 * Fetches notification IDs previously marked as read by the current authenticated user.
 * Falls back gracefully to a per-user opaque localStorage set when offline or before migration runs.
 */
export async function fetchNotificationReads(userKey?: string | null): Promise<Set<string>> {
  const merged = readLocalNotifReads(userKey);
  if (!isSupabaseConfigured || notifReadsSchemaMissing) return merged;
  try {
    const { data, error } = await supabase
      .from('notification_reads')
      .select('notif_id')
      .order('read_at', { ascending: false })
      .limit(MAX_STORED_NOTIF_READS);

    if (error) {
      if (isMissingNotifSchemaError(error)) {
        notifReadsSchemaMissing = true;
      }
      return merged;
    }

    let changed = false;
    (data || []).forEach((r: any) => {
      const id = String(r?.notif_id || '').trim();
      if (id && !merged.has(id)) {
        merged.add(id);
        changed = true;
      }
    });
    if (changed) writeLocalNotifReads(userKey, merged);
  } catch {
    /* non-fatal: keep local fallback */
  }
  return merged;
}

/**
 * Persists one or more notification IDs as read for the signed-in user in PostgreSQL + local per-user backup.
 */
export async function markNotificationIdsRead(notifIds: string[], userKey?: string | null): Promise<void> {
  const cleanIds = Array.from(new Set((notifIds || []).map((x) => String(x || '').trim()).filter(Boolean)));
  if (cleanIds.length === 0) return;

  const localSet = readLocalNotifReads(userKey);
  cleanIds.forEach((id) => localSet.add(id));
  writeLocalNotifReads(userKey, localSet);

  if (!isSupabaseConfigured || notifReadsSchemaMissing) return;

  try {
    const { error: rpcErr } = await supabase.rpc('mark_notifications_read', { p_notif_ids: cleanIds });
    if (!rpcErr) {
      return;
    }
    if (!isMissingNotifSchemaError(rpcErr)) {
      return;
    }

    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    const uid = !sessionErr ? sessionData?.session?.user?.id : null;
    if (!uid) return;

    const nowIso = new Date().toISOString();
    const rows = cleanIds.map((notif_id) => ({ user_id: uid, notif_id, read_at: nowIso }));
    const { error: upErr } = await supabase
      .from('notification_reads')
      .upsert(rows, { onConflict: 'user_id,notif_id' });
    if (upErr && isMissingNotifSchemaError(upErr)) {
      notifReadsSchemaMissing = true;
    }
  } catch {
    /* keep local persistence silently on network errors */
  }
}

/**
 * Syncs notification read receipts for the same user across browser tabs/devices live.
 */
export function subscribeToNotificationReads(
  userId: string | null | undefined,
  onReadIds: (ids: string[]) => void
): () => void {
  const uid = String(userId || '').trim();
  if (!isSupabaseConfigured || !uid || notifReadsSchemaMissing) return () => {};

  const channel = supabase
    .channel(channelName('notif_reads_feed'))
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'notification_reads', filter: `user_id=eq.${uid}` },
      (payload) => {
        const id = String((payload.new as any)?.notif_id || '').trim();
        if (id) onReadIds([id]);
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
