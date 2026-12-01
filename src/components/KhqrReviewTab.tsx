import React, { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { isFresh, markFresh } from '../utils/freshness';
import { BigKpiCard } from './BigKpiCard';
import { motion, AnimatePresence } from 'motion/react';
import { Search, RefreshCw, ChevronDown, MapPin, ScanLine, CheckCircle2, Loader2, Send, QrCode, Sparkles, Layers, AlertTriangle, Users, Copy, PencilLine, Trash2, X } from 'lucide-react';
import { PhoneRecordEditDialog, EditField } from './PhoneRecordEditDialog';
import { Branch, UserRole } from '../types';
import {
  ClearFiltersButton,
  REVIEW_FILTER_BAR_CLS,
  REVIEW_TAB_GROUP_CLS,
  REVIEW_SELECT_CLS,
  REVIEW_INPUT_CLS,
} from './ClearFiltersButton';
import { ExportCsvButton } from './ExportCsvButton';
import { downloadCsv, collectAll, csvTime } from '../utils/exportCsv';
import { Pager } from './Pager';
import { usePager } from '../utils/usePager';
import { stampPP, stampSecPP } from '../utils/time';
import {
  QrActivity, QrAttempt, QrAttemptKind, QrEntry, QrMonthTotal, QrQuery, QrSummary, QR_ACTIVITY_LABEL,
  deletePhoneRecords, fetchQrAttemptsPage, fetchQrSavedBySessions, fetchQrSharedMids, QrSharedMid, fetchQrEntriesPage, fetchQrMonthHistory, fetchQrSummary, subscribeToQrEntries,
} from '../services/supabaseService';
import {
  clearKhqrCache, Period, periodRange, attemptsKey, getCachedAttempts, setCachedAttempts, entriesKey, getCachedEntries, setCachedEntries, totalKey, getKnownTotal, setKnownTotal, getCachedSummary, setCachedSummary, getCachedHistory, setCachedHistory, afterKhqrPrefetch, hasCachedShared, getCachedShared, setCachedShared,
} from '../services/khqrCache';
import { CopyableRecordId } from './CopyableRecordId';
import { DeleteRecordsDialog, NoCell, SelectBox, SelectionBar, useRecordSelection } from './DeleteRecordsDialog';
import {
  PillMotion,
  CAPSULE_PILL_CLS,
  CAPSULE_BTN_ACTIVE_CLS,
  CAPSULE_BTN_INACTIVE_CLS,
  CAPSULE_COUNT_ACTIVE_CLS,
  CAPSULE_COUNT_WARN_ACTIVE_CLS,
  CAPSULE_COUNT_INACTIVE_CLS,
} from './PillMotion';
import { ACCORDION_EXPAND_VARIANTS } from '../utils/animationRules';
import { FieldScope, isBranchInRegionScope, PHNOM_PENH_BRANCH_CODES, PHNOM_PENH_NAME_REGEX, REGIONAL_KEYWORD_REGEX } from '../utils/fieldScope';
import { onPortalSync, createRefreshScheduler } from '../utils/portalSync';

/**
 * Phone App Review → KHQR (28 Oct 2026).
 * New Installation and QR Replacement entries from the Merchant Visit phone app. Every QR material was scanned with the
 * camera; the app restricts Submit while any QR has another MID and records that as a "failed attempt". There is no
 * approval step here: the page shows the KHQR statistics, who had failed attempts, and every entry (newest first).
 * Up to ~50,000 entries a month: the list is read from the server one page at a time (50 or 100 rows).
 */

// (29 Oct 2026) KHQR details are kept for this month and last month only (older months: monthly totals below)
const PERIOD_LABEL: Record<Period, string> = {
  ALL: 'All time', TODAY: 'Today', '7D': 'Last 7 days', MONTH: 'This month', LAST: 'Last month', BOTH: 'Last 2 months',
};
const SPRING = { type: 'spring', stiffness: 500, damping: 32, mass: 0.55 } as const;
const GRID =
  'grid items-center gap-x-3 grid-cols-[68px_150px_124px_minmax(170px,240px)_156px_52px_minmax(150px,1fr)_minmax(140px,1fr)_20px]';
const LGRID = 'grid items-center gap-x-3 grid-cols-[68px_150px_minmax(130px,1fr)_minmax(100px,0.8fr)_108px_128px_minmax(140px,1fr)_32px_164px]';
const SMGRID = 'grid items-center gap-x-2.5 grid-cols-[60px_88px_134px_minmax(140px,0.85fr)_48px_minmax(170px,1.1fr)_56px_minmax(280px,2.2fr)_98px_20px]';
const HGRID = 'grid items-center gap-x-3 grid-cols-[minmax(150px,1.2fr)_90px_120px_120px_110px_110px_110px_110px]';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ymd: string) => { const [y, m] = ymd.split('-').map(Number); return `${MONTH_NAMES[m - 1]} ${y}`; };

const isMissingTable = (msg: string) => /qr_installations|qr_summary|PGRST20[25]|does not exist|schema cache/i.test(msg);
/** (20 Nov 2026) at most one refresh of the KHQR figures a minute while new entries arrive */
const STATS_REFRESH_MS = 60_000;
const fmt = (iso: string | null) => (iso ? stampPP(new Date(iso)) : '—');

interface Props {
  role: UserRole;
  branches: Branch[];
  triggerToast: (msg: string) => void;
}

export const KhqrReviewTab: React.FC<Props> = ({ role, branches, triggerToast }) => {
  const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN';
  const isSuper = role === 'SUPER_ADMIN';                            // (4 Nov 2026) only a Super Admin deletes
  const pick = useRecordSelection();
  const [delOpen, setDelOpen] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const [period, setPeriod] = useState<Period>('ALL');
  const [activity, setActivity] = useState<'ALL' | QrActivity>('ALL');
  const [region, setRegion] = useState<FieldScope>('ALL');
  const [branchId, setBranchId] = useState('');
  const [staffSel, setStaffSel] = useState<{ id: string; name: string } | null>(null);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [search, setSearch] = useState('');                           // the search sent to the server (after a short pause)
  useEffect(() => {
    const t = setTimeout(() => setSearch(deferredQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [deferredQuery]);

  // the last answers (kept in memory) are shown at once; fresh ones replace them quietly
  const [first] = useState(() => {
    const r = periodRange('ALL');
    return { entries: getCachedEntries(entriesKey({ from: r.from, to: r.to, activity: 'ALL', search: '' }, 1, 50)), summary: getCachedSummary(r.from, r.to) };
  });
  const [rows, setRows] = useState<QrEntry[] | null>(first.entries ? first.entries.rows : null);
  const [total, setTotal] = useState(first.entries ? first.entries.total : 0);
  const [summary, setSummary] = useState<QrSummary | null>(first.summary || null);
  const [history, setHistory] = useState<QrMonthTotal[] | null>(getCachedHistory());
  const [shared, setShared] = useState<QrSharedMid[] | null>(null);   // (30 Oct 2026) one MID, 2+ staff, same day
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [newCount, setNewCount] = useState(0);
  const newCountRef = useRef(0);
  newCountRef.current = newCount;
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<QrEntry | null>(null);   // (7 Nov 2026) Edit details
  // (30 Oct 2026) four views side by side: saved entries, failed attempts, wrong scans, same MID by 2+ staff
  const [view, setView] = useState<'entries' | 'failed' | 'wrong' | 'shared'>('entries');
  // (25 Nov 2026, smooth) a view, once opened (or pointed at), stays mounted and is only hidden: switching back shows it
  // at once with its rows, page and ticks as they were - no skeleton, no reload, no flicker. A hidden list does not ask
  // the database again; it catches up when it is shown (only when its filters changed meanwhile).
  type QrView = 'entries' | 'failed' | 'wrong' | 'shared';
  const [mounted, setMounted] = useState<Set<QrView>>(() => new Set<QrView>(['entries']));
  const warmView = useCallback((v: QrView) => setMounted((p) => (p.has(v) ? p : new Set(p).add(v))), []);
  useEffect(() => { warmView(view); }, [view, warmView]);
  const hoverTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  const showView = (v: 'failed' | 'wrong' | 'shared') => {
    setView(v);
    setTimeout(() => entriesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const [logKey, setLogKey] = useState(0);                            // reloads the failed attempts log

  const range = useMemo(() => periodRange(period), [period]);
  const from = range.from, to = range.to;
  // (28 Oct 2026) every KHQR entry is a request: no Completed / Failed Attempt split (failed attempts: the log)
  const filters = useMemo<QrQuery>(() => ({ from, to, activity, region, branchId: branchId || undefined, staffId: staffSel?.id || undefined, search }),
    [from, to, activity, region, branchId, staffSel, search]);
  const pg = usePager(total, [from, to, activity, region, branchId, staffSel, search]);
  const page = pg.page, pageSize = pg.pageSize;

  // (31 Oct 2026) Export CSV of the view below, with the same filters (all pages; KHQR details are kept for the last 2 months)
  const exportCsv = useCallback(async () => {
    const tag = PERIOD_LABEL[period].replace(/\s+/g, '_');
    if (view === 'entries') {
      const rows = await collectAll((pg1) => fetchQrEntriesPage({ ...filters, page: pg1, pageSize: 1000 }));
      if (!rows.length) return 0;
      downloadCsv(`KHQR_Entries_${tag}`, ['Record ID', 'Date Sent', 'Activity', 'Merchant Name', 'Merchant Name (Khmer)', 'MID', 'QR Expected', 'QR Scanned',
        'Failed Attempts', 'Staff ID', 'Staff Name', 'Branch', 'Branch Code', 'Location', 'Khan', 'Latitude', 'Longitude', 'Photos', 'Remark', 'Telegram'],
        rows.map((e) => [e.recordId, csvTime(e.submittedAt), QR_ACTIVITY_LABEL[e.activity] || e.activity, e.merchantName, e.merchantNameKh, e.mid, e.qrExpected,
          e.qrCount, e.failedAttempts, e.staffId, e.staffName, e.branchText, e.branchId, e.location, e.khan, e.latitude, e.longitude, e.photoCount, e.remark, e.telegramLink ? 'Sent' : 'Waiting for confirmation']));
      return rows.length;
    }
    if (view === 'failed' || view === 'wrong') {
      const kind: QrAttemptKind = view === 'wrong' ? 'WRONG_SCAN' : 'SUBMIT_BLOCKED';
      const rows = await collectAll((pg1) => fetchQrAttemptsPage({ from, to, activity, region, branchId: branchId || undefined, staffId: staffSel?.id || undefined,
        search, kind, page: pg1, pageSize: 1000, withSaved: false }));
      if (!rows.length) return 0;
      const saved = new Map<string, string>();
      const sessions = Array.from(new Set(rows.map((r) => r.sessionId).filter(Boolean)));
      for (let i = 0; i < sessions.length; i += 100) (await fetchQrSavedBySessions(sessions.slice(i, i + 100))).forEach((v, k) => saved.set(k, v));
      downloadCsv(view === 'wrong' ? `KHQR_Wrong_Scans_${tag}` : `KHQR_Failed_Attempts_${tag}`,
        ['Date', 'Kind', 'Activity', 'Staff ID', 'Staff Name', 'Branch', 'Branch Code', 'Expected MID', 'Scanned MID', 'Scanned Merchant', 'QR Scanned Before', 'Saved Later As'],
        rows.map((r) => [csvTime(r.clientAt || r.receivedAt), r.kind === 'WRONG_SCAN' ? 'Wrong scan' : 'Submit blocked', r.activity ? QR_ACTIVITY_LABEL[r.activity] : '',
          r.staffId, r.staffName, r.branchText, r.branchId, r.expectedMid, r.gotMid, r.gotName, r.scannedCount, saved.get(r.sessionId) || 'Not saved']));
      return rows.length;
    }
    const sq = search.toLowerCase();
    const list = ((await fetchQrSharedMids(from, to, 1000)) || []).filter((m) => !sq || JSON.stringify(m).toLowerCase().includes(sq));
    const rows = list.flatMap((m) => m.items.map((it) => [m.day, m.mid, m.merchantName, m.staffCount, m.entries, it.recordId, csvTime(it.at), it.staffId, it.staffName,
      it.branch, it.activity ? QR_ACTIVITY_LABEL[it.activity] : '', it.qr]));
    if (!rows.length) return 0;
    downloadCsv(`KHQR_Same_MID_2plus_Staff_${tag}`, ['Day', 'MID', 'Merchant Name', 'Staff Count', 'Entries', 'Record ID', 'Time', 'Staff ID', 'Staff Name', 'Branch', 'Activity', 'QR'], rows);
    return rows.length;
  }, [view, filters, from, to, activity, region, branchId, staffSel, search, period]);

  // Single fast RPC for summary; monthly history is fetched once and updated on live events
  const statSeq = useRef(0);
  const loadStats = useCallback(async (force = false) => {
    const seq = ++statSeq.current;
    const fk = `qr:sum:${from}|${to}`;
    const hit = getCachedSummary(from, to);
    if (hit) setSummary(hit);
    if (hasCachedShared(fk)) setShared(getCachedShared(fk)!);
    if (hit && hasCachedShared(fk) && force !== true && isFresh(fk)) return;   // (5 Nov 2026) fetched moments ago
    const [sum, sm] = await Promise.all([fetchQrSummary(from, to), fetchQrSharedMids(from, to, 200)]);
    if (seq !== statSeq.current) return;
    if (sum) { setCachedSummary(from, to, sum); setSummary(sum); }
    setShared(sm);
    setCachedShared(fk, sm);
    if (sum) markFresh(fk);
  }, [from, to]);
  useEffect(() => { afterKhqrPrefetch('stats', loadStats); }, [loadStats]);

  const loadMonthHistory = useCallback(async (force = false) => {
    const kept = getCachedHistory();
    if (kept && force !== true && isFresh('qr:hist', 120000)) { setHistory(kept); return; }   // (25 Nov 2026) fetched moments ago (e.g. on hover): shown as it is
    const hist = await fetchQrMonthHistory(1);
    if (hist) { setCachedHistory(hist.slice(0, 1)); setHistory(hist.slice(0, 1)); markFresh('qr:hist'); }
  }, []);
  useEffect(() => { afterKhqrPrefetch('hist', loadMonthHistory); }, [loadMonthHistory]);

  const reqSeq = useRef(0);
  const load = useCallback(async (force = false, silent = false) => {
    const seq = ++reqSeq.current;
    const key = entriesKey(filters, page, pageSize);
    const hit = getCachedEntries(key);
    if (hit) { setRows(hit.rows); setTotal(hit.total); }               // shown at once; the fresh answer replaces it quietly
    if (hit && force !== true && isFresh('qr:e:' + key)) { setLoading(false); return; }   // (5 Nov 2026) fetched moments ago
    setLoading((force || !hit) && !silent);
    try {
      // (26 Nov 2026, speed) other pages of the same filters and quiet refreshes reuse the total counted moments ago;
      // a load the person asked for (↻, "Show", a filter) and any load while new entries are waiting counts afresh
      const tk = totalKey(filters, pageSize);
      const known = (silent || page > 1) && newCountRef.current === 0 ? getKnownTotal(tk) : undefined;
      const res = await fetchQrEntriesPage({ ...filters, page, pageSize }, { knownTotal: known });
      if (seq !== reqSeq.current) return;                             // an older request: a newer one is on its way
      if (known === undefined) setKnownTotal(tk, res.total);
      setCachedEntries(key, { rows: res.rows, total: res.total });
      markFresh('qr:e:' + key);
      setRows(res.rows);
      setTotal(res.total);
      setLoadError('');
      if (page === 1) setNewCount(0);
    } catch (e) {
      if (seq !== reqSeq.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setLoadError(isMissingTable(msg) ? 'SETUP' : msg);
      setRows((r) => r || []);
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, [filters, page, pageSize]);
  useEffect(() => { afterKhqrPrefetch('entries', load); }, [load]);   // (25 Nov 2026) a read already on its way is waited for, not repeated

  // Live: new entries are announced (the list does not jump while someone reads it) – "Show" loads them.
  // (20 Nov 2026) The figures (summary, same MID by 2+ staff, this month) are worked out again at most once a minute
  // while entries come in (was 5 s after every change: about 650 times a day each); ↻ still refreshes them at once.
  useEffect(() => {
    let statTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeToQrEntries(() => {
      setNewCount((n) => n + 1);
      if (!statTimer) statTimer = setTimeout(() => { statTimer = null; loadStats(true); loadMonthHistory(true); setLogKey((k) => k + 1); }, STATS_REFRESH_MS);
    });
    // (26 Nov 2026, speed + quota) a change made in this browser is shown as quickly as before; changes made by others
    // (every failed attempt / wrong scan on the phones is one) refresh the page at most once every 2 minutes, and a page
    // in a background tab waits until it is shown again (createRefreshScheduler, the rule the KPI pages use). Before,
    // each of them re-read the list with a full recount, the summary and the month history straight away.
    const refreshAll = () => {
      void load(true, true);
      void loadStats(true);
      void loadMonthHistory(true);
      setLogKey((k) => k + 1);
    };
    const scheduler = createRefreshScheduler(refreshAll, { delayMs: 450 });
    const unsubSync = onPortalSync(['qr', 'branches'], (_changed, info) => scheduler.trigger(info));
    return () => {
      unsub();
      unsubSync();
      scheduler.dispose();
      if (statTimer) clearTimeout(statTimer);
    };
  }, [load, loadStats, loadMonthHistory]);

  const filtersActive = !!query || activity !== 'ALL' || region !== 'ALL' || !!branchId || !!staffSel || period !== 'ALL';
  const clearAll = () => { setQuery(''); setSearch(''); setActivity('ALL'); setRegion('ALL'); setBranchId(''); setStaffSel(null); setPeriod('ALL'); };
  const branchOptions = useMemo(
    () =>
      branches
        .filter((b) => isBranchInRegionScope(b, region))
        .sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id), undefined, { numeric: true })),
    [branches, region]
  );
  const loadingFirst = rows === null;
  const entriesRef = useRef<HTMLElement | null>(null);

  return (
    <div className="flex flex-col gap-3.5 apple-tab-panel">
      {/* KHQR Hero Statistics (Push Configuring Hub Backdrop Style) */}
      <section className="relative overflow-hidden rounded-3xl p-6 sm:p-8 border shadow-sm bg-slate-100 border-slate-200/90 text-slate-900" aria-label="KHQR statistics">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-3xl">
            <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-extrabold tracking-tight flex items-center gap-3 text-slate-900 leading-tight">
              <QrCode className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 text-[#1e6091]" aria-hidden />
              <span>KHQR</span>
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600">
              Live merchant KHQR Installation stream, materials tracking, and duplicate/wrong-MID inspection from field installations.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
              aria-label="Period"
              className="px-3 py-2 rounded-xl text-xs sm:text-sm font-normal border bg-white hover:bg-slate-50 text-slate-700 border-slate-200/90 shadow-2xs outline-none cursor-pointer"
            >
              {(Object.keys(PERIOD_LABEL) as Period[]).map((p) => <option key={p} value={p}>{PERIOD_LABEL[p]}</option>)}
            </select>
            <ExportCsvButton onExport={exportCsv} toast={triggerToast}
              title="Save the records of the view below (KHQR entries, failed attempts, wrong scans or same MID) that match the filters as a CSV file" />
            <button
              type="button"
              onClick={() => { load(true); loadStats(true); loadMonthHistory(true); setLogKey((k) => k + 1); }}
              aria-label="Refresh"
              title="Refresh KHQR statistics and entries"
              className="group relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl active:scale-[0.985] transition-all font-semibold text-xs sm:text-sm border shadow-2xs cursor-pointer bg-white hover:bg-slate-50 text-slate-700 border-slate-200/90"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600" /> : <RefreshCw className="w-3.5 h-3.5 text-slate-600 group-hover:rotate-180 transition-transform duration-300" />}
              <span>Sync Stream</span>
            </button>
          </div>
        </div>
        {loadError === 'SETUP' ? (
          <div className="py-6 text-center text-sm text-slate-600 mt-6 pt-6 border-t border-slate-200/90">
            <QrCode className="w-6 h-6 mx-auto mb-2 text-slate-400" />
            The KHQR tables are not set up in the database yet. Apply the migration <span className="font-mono text-xs">20261028_02_khqr_installation.sql</span>, then refresh.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-3.5 mt-6 pt-6 border-t border-slate-200/90">
            <BigKpiCard
              label="KHQR entries"
              value={summary?.total}
              sub={summary ? `${summary.install.toLocaleString()} new · ${summary.replace.toLocaleString()} replaced` : 'Registered KHQR installations'}
              icon={QrCode}
              accentColor="blue"
            />
            <BigKpiCard
              label="QR materials"
              value={summary?.qr}
              sub={summary && summary.total ? `${(summary.qr / summary.total).toFixed(1)} materials / entry` : PERIOD_LABEL[period]}
              icon={Layers}
              accentColor="emerald"
              badge="Physical items"
            />
            <BigKpiCard
              label="Failed Attempt"
              value={summary?.attempts}
              sub="Submit tapped with a wrong-MID QR · blocked"
              icon={AlertTriangle}
              accentColor="rose"
              onClick={() => {
                showView('failed');
              }}
            />
            <BigKpiCard
              label="Wrong Scan"
              value={summary?.wrongScans}
              sub={summary && summary.wrongScans > 0 ? `${summary.wrongScanStaff.toLocaleString()} staff · wrong-MID QR scanned` : 'Wrong-MID QR scanned · submitted or not'}
              icon={ScanLine}
              accentColor="orange"
              onClick={() => {
                showView('wrong');
              }}
            />
            <BigKpiCard
              label="Same MID, 2+ staff"
              value={summary?.sharedMids}
              sub={summary && summary.sharedMids > 0 ? `${summary.sharedMidStaff.toLocaleString()} staff · same day` : 'One MID entered by different staff on the same day'}
              icon={Copy}
              accentColor="violet"
              onClick={() => showView('shared')}
            />
            <BigKpiCard
              label="Staff involved"
              value={summary?.staffFailed}
              sub="Staff with failed attempts"
              icon={Users}
              accentColor="amber"
              badge={summary?.staffFailed && summary.staffFailed > 0 ? `${summary.staffFailed} staff` : undefined}
            />
          </div>
        )}
      </section>

      {/* (29 Oct 2026) Monthly history: latest month only */}
      {loadError !== 'SETUP' && history && history.length > 0 && (
        <section className="fr-table-frame bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-x-auto overflow-y-hidden" aria-label="Monthly history">
          <div className="px-4 py-2.5 flex flex-wrap items-center gap-2 border-b border-slate-200">
            <h3 className="text-[13px] font-medium text-slate-900">Monthly history</h3>
            <span className="text-[12px] text-slate-500">· latest month only</span>
          </div>
          <div className="min-w-[880px]">
            <div className={`${HGRID} glass-table-thead navy-header-bar bg-[#002F4A] text-white text-[11px] font-medium uppercase tracking-wider px-3.5 py-2`} role="row">
              <span>Month</span>
              <span className="text-right">Entries</span>
              <span className="text-right">New Installation</span>
              <span className="text-right">QR Replacement</span>
              <span className="text-right">QR materials</span>
              <span className="text-right">Failed attempts</span>
              <span className="text-right">Staff involved</span>
              <span className="text-right" title="Wrong MID scanned, recorded at scan time (submitted or not)">Wrong scans</span>
            </div>
            <div className="divide-y divide-slate-200/90">
              {history.map((h) => (
                <div key={h.month} className={`${HGRID} px-3.5 py-2 text-[13px] text-slate-700`}>
                  <span className="flex items-center gap-2">
                    <span className="text-slate-900">{monthLabel(h.month)}</span>
                    <span className={`text-[11px] px-1.5 py-0.5 rounded-md border ${h.detailed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-500 border-slate-200'}`}>
                      {h.detailed ? 'Details' : 'Totals only'}
                    </span>
                  </span>
                  <span className="text-right tabular-nums font-medium text-slate-900">{h.entries.toLocaleString()}</span>
                  <span className="text-right tabular-nums">{h.install.toLocaleString()}</span>
                  <span className="text-right tabular-nums">{h.replace.toLocaleString()}</span>
                  <span className="text-right tabular-nums">{h.qr.toLocaleString()}</span>
                  <span className={`text-right tabular-nums ${h.attempts ? 'text-rose-700 font-semibold' : ''}`}>{h.attempts.toLocaleString()}</span>
                  <span className="text-right tabular-nums">{h.staffFailed.toLocaleString()}</span>
                  <span className={`text-right tabular-nums ${h.wrongScans ? 'text-orange-700 font-semibold' : ''}`}>{h.wrongScans.toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Entries: filters */}
      <section ref={entriesRef} className={`${REVIEW_FILTER_BAR_CLS} scroll-mt-4`} aria-label="Filters">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <div className={REVIEW_TAB_GROUP_CLS} role="tablist" aria-label="View">
            {([['entries', 'KHQR entries', summary?.total], ['failed', 'Failed attempts', summary?.attempts], ['wrong', 'Wrong scans', summary?.wrongScans], ['shared', 'Same MID, 2+ staff', summary?.sharedMids]] as const).map(([v, label, n]) => {
              const active = view === v;
              return (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setView(v)}
                  onPointerDown={() => warmView(v)}
                  onMouseEnter={() => { window.clearTimeout(hoverTimer.current); hoverTimer.current = window.setTimeout(() => warmView(v), 120); }}
                  onMouseLeave={() => window.clearTimeout(hoverTimer.current)}
                  className={`relative h-[30px] px-2.5 rounded-full text-[11.5px] flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer select-none outline-none ${
                    active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                  }`}
                >
                  {active && (
                    <PillMotion layoutId="qr-view-pill" aria-hidden className={CAPSULE_PILL_CLS} transition={SPRING} />
                  )}
                  <span className="relative z-10 flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${v === 'entries' ? 'bg-[#1e6091]' : v === 'failed' ? 'bg-rose-500' : v === 'wrong' ? 'bg-orange-500' : 'bg-violet-500'}`} aria-hidden />
                    <span>{label}</span>
                    {n !== undefined && (
                      <span className={`font-mono text-[10px] px-1.5 py-[1px] rounded-full transition-colors ${active ? (v === 'failed' || v === 'wrong' ? CAPSULE_COUNT_WARN_ACTIVE_CLS : CAPSULE_COUNT_ACTIVE_CLS) : CAPSULE_COUNT_INACTIVE_CLS}`}>
                        ({n.toLocaleString()})
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="relative inline-flex items-center shrink-0">
            <select
              value={activity}
              onChange={(e) => setActivity(e.target.value as 'ALL' | QrActivity)}
              aria-label="Activity"
              className={`${REVIEW_SELECT_CLS} max-w-[116px] ${
                activity !== 'ALL' ? '!bg-sky-50/70 !text-[#155484] !border-[#155484]/35' : ''
              }`}
            >
              <option value="ALL">All activities</option>
              <option value="NEW_INSTALLATION">New Installation{summary ? ` (${summary.install.toLocaleString()})` : ''}</option>
              <option value="QR_REPLACEMENT">QR Replacement{summary ? ` (${summary.replace.toLocaleString()})` : ''}</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" aria-hidden />
          </div>
          {isAdmin && (
            <div className="relative inline-flex items-center shrink-0">
              <MapPin className="w-3.5 h-3.5 text-slate-500 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden />
              <select
                value={region}
                onChange={(e) => {
                  const next = e.target.value as FieldScope;
                  setRegion(next);
                  setBranchId('');
                }}
                aria-label="Filter by region"
                className={`${REVIEW_SELECT_CLS} !pl-7 max-w-[116px] ${
                  region !== 'ALL'
                    ? '!bg-sky-50/70 !text-[#155484] !border-[#155484]/35'
                    : ''
                }`}
              >
                <option value="ALL">All Regions</option>
                <option value="PHNOM_PENH">Phnom Penh</option>
                <option value="REGIONAL">Regional</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" aria-hidden />
            </div>
          )}
          {isAdmin && (
            <div className="relative inline-flex items-center shrink-0">
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                aria-label="Branch"
                className={`${REVIEW_SELECT_CLS} max-w-[122px] ${
                  branchId ? '!bg-sky-50/70 !text-[#155484] !border-[#155484]/35' : ''
                }`}
              >
                <option value="">All branches</option>
                {branchOptions.map((b) => <option key={b.id} value={b.id}>{b.code ? `${b.code} – ${b.name}` : b.name}</option>)}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" aria-hidden />
            </div>
          )}
          {staffSel && (
            <button
              type="button"
              onClick={() => setStaffSel(null)}
              title="Show every staff member"
              className="btn-press inline-flex items-center gap-1.5 h-[34px] px-2.5 rounded-xl text-xs border border-rose-200 bg-rose-50 text-rose-700 cursor-pointer shrink-0"
            >
              Staff: {staffSel.name} <span aria-hidden>×</span>
            </button>
          )}
          <div className="relative w-full sm:w-[215px] lg:w-[245px] shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={view === 'failed' || view === 'wrong' ? 'Search MID, staff, branch…' : view === 'shared' ? 'Search MID, merchant…' : 'Search MID, staff, ID…'}
              aria-label={view === 'failed' ? 'Search failed attempts' : view === 'wrong' ? 'Search wrong scans' : view === 'shared' ? 'Search same MID by 2+ staff' : 'Search KHQR entries'}
              className={`${REVIEW_INPUT_CLS} ${query ? '!pr-7' : ''}`}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <ClearFiltersButton compact active={filtersActive} onClear={clearAll} />

          {/* Inline Selection Actions — Keeps table frame completely stable with 0px layout shift */}
          {isSuper && pick.sel.size > 0 && view === 'entries' && (
            <div
              className="flex items-center gap-2.5 shrink-0 bg-rose-50/70 border border-rose-200/80 px-3 py-1 rounded-xl transition-all ml-auto"
              aria-label="Selected records"
            >
              <span className="font-mono text-xs font-semibold text-rose-900">
                {pick.sel.size.toLocaleString()} Selected
              </span>
              <span className="text-slate-300 text-xs">|</span>
              <button
                type="button"
                onClick={pick.clear}
                className="text-xs text-slate-600 hover:text-slate-900 underline cursor-pointer"
              >
                Clear selection
              </button>
              <button
                type="button"
                onClick={() => setDelOpen(true)}
                className="px-3 py-1 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-[0.985] transition-all"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden />
                Delete {pick.sel.size.toLocaleString()} permanently
              </button>
            </div>
          )}
        </div>
      </section>

      {loadError !== 'SETUP' && (['failed', 'wrong'] as const).map((v) => mounted.has(v) && (
        <div key={v} hidden={view !== v} className="flex flex-col gap-3.5 page-glide-in">
          <QrAttemptLog active={view === v} from={from} to={to} activity={activity} region={region} branchId={branchId} staffId={staffSel?.id || ''} search={search} reloadKey={logKey}
            kind={v === 'wrong' ? 'WRONG_SCAN' : 'SUBMIT_BLOCKED'} isSuper={isSuper} toast={triggerToast}
            onDeleted={() => { clearKhqrCache(); setLogKey((k) => k + 1); loadStats(true); }} />
        </div>
      ))}

      {loadError !== 'SETUP' && mounted.has('shared') && (
        <div hidden={view !== 'shared'} className="flex flex-col gap-3.5 page-glide-in">
          <SharedMidTable rows={shared} periodLabel={PERIOD_LABEL[period]} region={region} search={search} isSuper={isSuper} toast={triggerToast}
            onDeleted={() => { clearKhqrCache(); load(true); loadStats(true); }} />
        </div>
      )}

      <div hidden={view !== 'entries'} className="flex flex-col gap-3.5 page-glide-in">
      <AnimatePresence initial={false}>
        {newCount > 0 && (
          <motion.button
            key="new"
            type="button"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={SPRING}
            onClick={() => { if (pg.page !== 1) pg.setPage(1); else load(true); setNewCount(0); }}
            className="self-center inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] text-xs font-semibold shadow-xs cursor-pointer transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {newCount} new {newCount === 1 ? 'entry' : 'entries'} · Show
          </motion.button>
        )}
      </AnimatePresence>


      <DeleteRecordsDialog open={delOpen} count={pick.sel.size} what="KHQR entries" sample={Array.from(pick.sel.values())}
        note="The failed-attempt log of these entries is kept (it is the audit of wrong scans)."
        busy={delBusy} onCancel={() => setDelOpen(false)}
        onConfirm={async (reason) => {
          setDelBusy(true);
          try {
            const res = await deletePhoneRecords('KHQR', Array.from(pick.sel.keys()), reason);
            pick.clear(); setDelOpen(false); setOpen(null); clearKhqrCache();
            triggerToast(`${res.deleted} KHQR entr${res.deleted === 1 ? 'y' : 'ies'} deleted permanently`);
            load(true); loadStats(true);
          } catch (err) {
            triggerToast(`Not deleted: ${err instanceof Error ? err.message : String(err)}`);
          } finally { setDelBusy(false); }
        }} />
      {/* Entries */}
      <section className="fr-table-frame bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-x-auto overflow-y-hidden" aria-label="KHQR entries">
        <div className="min-w-[1160px]">
          <div className={`${GRID} glass-table-thead navy-header-bar bg-[#002F4A] text-white border-b border-slate-300 text-[11px] font-medium uppercase tracking-wider px-3.5 py-2`} role="row">
            {(() => {
              const headerItems = isSuper && (rows || []).length > 0 ? (rows || []).map((x) => ({ id: x.id, rec: x.recordId })) : [];
              const allHeader = headerItems.length > 0 && headerItems.every((i) => pick.sel.has(i.id));
              const toggleHeader = () => pick.setMany(headerItems, !allHeader);
              return (
                <NoCell
                  header
                  box={headerItems.length > 0 && <SelectBox light checked={allHeader} onChange={toggleHeader} label={allHeader ? 'Unselect this page' : 'Select this page'} />}
                  onBoxClick={headerItems.length > 0 ? toggleHeader : undefined}
                >
                  No.
                </NoCell>
              );
            })()}
            <span>Date Sent</span>
            <span>Activity</span>
            <span>Merchant Name</span>
            <span>MID</span>
            <span className="text-center">QR</span>
            <span>Staff / Branch</span>
            <span>Location</span>
            <span />
          </div>

          {loadError && loadError !== 'SETUP' && (
            <div className="p-6 text-center text-sm text-rose-700 bg-rose-50/60">
              Could not load the KHQR entries: {loadError}{' '}
              <button type="button" onClick={() => load(true)} className="underline cursor-pointer">Try again</button>
            </div>
          )}
          {loadingFirst && !loadError && (
            <div aria-busy="true" aria-label="Loading">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-[54px] border-b border-slate-100 px-3.5 flex items-center"><div className="skeleton h-3.5 rounded w-2/3" /></div>
              ))}
            </div>
          )}
          {rows && rows.length === 0 && !loadError && (
            <div className="p-10 text-center text-sm font-semibold text-slate-500">No KHQR entries match the current filters.</div>
          )}

          <div data-page-content className={`divide-y divide-slate-200/90 silk-rows table-quiet-body ${(loading && rows) || query !== deferredQuery ? 'is-loading' : ''}`}>
            {(rows || []).slice(0, pg.drawEnd - pg.start).map((e, i) => (
              <QrRow key={e.id} e={e} no={pg.start + i + 1} open={open === e.id} onToggle={() => setOpen((o) => (o === e.id ? null : e.id))}
                checked={pick.sel.has(e.id)} onCheck={isSuper ? () => pick.toggle(e.id, e.recordId) : undefined} onEdit={isAdmin ? () => setEditing(e) : undefined} />
            ))}
          </div>
        </div>
        <Pager pg={pg} label="entries" />
      </section>
      </div>
      {editing && (
        <PhoneRecordEditDialog open={!!editing} source="KHQR" rowId={editing.id} title={`Edit ${editing.recordId || 'KHQR entry'}`}
          sub={`KHQR · ${editing.activity === 'QR_REPLACEMENT' ? 'QR Replacement' : 'New Installation'} · ${editing.staffName || editing.staffId}`}
          fields={qrEditFields(editing)}
          note="KHQR entries are kept only in the portal: the change is saved here at once (no Google Sheet row)."
          onClose={() => setEditing(null)} onSaved={() => { clearKhqrCache(); load(true); }} triggerToast={triggerToast} />
      )}
    </div>
  );
};

/** (28 Oct 2026) Failed attempts log: every blocked Submit (a QR with another MID), newest first, page by page. */
const QrAttemptLog: React.FC<{ from: string | null; to: string | null; activity: 'ALL' | QrActivity; region: FieldScope; branchId: string; staffId: string; search: string; reloadKey: number;
  kind: QrAttemptKind; isSuper: boolean; toast: (m: string) => void; onDeleted: () => void; active?: boolean }> = ({
  from, to, activity, region, branchId, staffId, search, reloadKey, kind, isSuper, toast, onDeleted, active = true,
}) => {
  const pick = useRecordSelection();                                 // (4 Nov 2026) Super Admin: delete failed attempts / wrong scans
  const [delOpen, setDelOpen] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const what = kind === 'WRONG_SCAN' ? 'wrong scans' : 'failed attempts';
  // (30 Oct 2026) two kinds, kept apart: Submit blocked (as before, the default) and Wrong scan (recorded at scan time)
  const [first] = useState(() => getCachedAttempts(attemptsKey({ from, to, activity, region, branchId: branchId || undefined, staffId: staffId || undefined, search, kind }, 1, 50)));
  const [rows, setRows] = useState<QrAttempt[] | null>(first ? first.rows : null);
  const [total, setTotal] = useState(first ? first.total : 0);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const pg = usePager(total, [from, to, activity, region, branchId, staffId, search, kind]);
  const page = pg.page, pageSize = pg.pageSize;
  const seqRef = useRef(0);
  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    const params = { from, to, activity, region, branchId: branchId || undefined, staffId: staffId || undefined, search, kind, page, pageSize };
    const key = attemptsKey(params, page, pageSize);
    const hit = getCachedAttempts(key);
    if (hit) { setRows(hit.rows); setTotal(hit.total); }                // shown at once; the fresh rows replace it quietly
    setLoading(!hit);
    try {
      // the rows arrive first; "saved later" is looked up right after (one placeholder chip until then)
      const res = await fetchQrAttemptsPage({ ...params, withSaved: false });
      if (seq !== seqRef.current) return;
      const before = new Map((hit ? hit.rows : []).map((r) => [r.id, r]));
      const shown = res.rows.map((r) => { const b = before.get(r.id); return b ? { ...r, savedRecordId: b.savedRecordId, savedPending: false } : r; });
      setRows(shown); setTotal(res.total); setErr('');
      setLoading(false);
      const saved = await fetchQrSavedBySessions(Array.from(new Set(res.rows.map((r) => r.sessionId).filter(Boolean))));
      if (seq !== seqRef.current) return;
      const merged = res.rows.map((r) => ({ ...r, savedRecordId: saved.get(r.sessionId) || '', savedPending: false }));
      setCachedAttempts(key, { rows: merged, total: res.total });
      setRows(merged);
    } catch (e) {
      if (seq !== seqRef.current) return;
      setErr(e instanceof Error ? e.message : String(e)); setRows((r) => r || []);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [from, to, activity, region, branchId, staffId, search, kind, page, pageSize]);
  // (25 Nov 2026) loaded once when first mounted (also hidden, after a hover); while hidden, a change of filters only
  // marks it out of date and it is read again when shown - a hidden list never asks the database by itself
  const loadedOnce = useRef(false), stale = useRef(false);
  useEffect(() => {
    if (!active && loadedOnce.current) { stale.current = true; return; }
    loadedOnce.current = true; stale.current = false;
    load();
  }, [load, reloadKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (active && stale.current) { stale.current = false; load(); } }, [active, load]);
  const pageItems = (rows || []).map((a) => ({ id: a.id, rec: (a.gotMid || a.expectedMid || '#' + a.id) + ' · ' + (a.staffName || a.staffId) }));
  const pageAll = pageItems.length > 0 && pageItems.every((x) => pick.sel.has(x.id));
  return (<>
    {isSuper && pick.sel.size > 0 && <SelectionBar count={pick.sel.size} onClear={pick.clear} onDelete={() => setDelOpen(true)} />}
    <DeleteRecordsDialog open={delOpen} count={pick.sel.size} what={what} sample={Array.from(pick.sel.values())}
      note="The KHQR entries themselves are not deleted, only these log records."
      busy={delBusy} onCancel={() => setDelOpen(false)}
      onConfirm={async (reason) => {
        setDelBusy(true);
        try {
          const res = await deletePhoneRecords('KHQR_ATTEMPT', Array.from(pick.sel.keys()), reason);
          pick.clear(); setDelOpen(false);
          toast(`${res.deleted} ${what} deleted permanently`);
          onDeleted();
        } catch (err) {
          toast(`Not deleted: ${err instanceof Error ? err.message : String(err)}`);
        } finally { setDelBusy(false); }
      }} />
    <section className="fr-table-frame bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-x-auto overflow-y-hidden" aria-label={kind === 'WRONG_SCAN' ? 'Wrong scans' : 'Failed attempts'}>
      <div className="px-4 py-2.5 flex flex-wrap items-center gap-2 border-b border-slate-200">
        <span className={`w-2 h-2 rounded-full ${kind === 'WRONG_SCAN' ? 'bg-orange-500' : 'bg-rose-500'}`} aria-hidden />
        <h3 className="text-[13px] font-medium text-slate-900">{kind === 'WRONG_SCAN' ? 'Wrong scans' : 'Failed attempts'}</h3>
        <span className="text-[12px] text-slate-500">
          {kind === 'WRONG_SCAN' ? '· a QR with another MID was scanned (recorded at once, submitted or not)' : '· Submit was tapped while a QR had another MID (blocked)'}
        </span>
      </div>
      <div className="min-w-[1080px]">
        <div className={`${LGRID} glass-table-thead navy-header-bar bg-[#002F4A] text-white text-[11px] font-medium uppercase tracking-wider px-3.5 py-2`} role="row">
          <NoCell
            header
            box={isSuper && pageItems.length > 0 && (
              <SelectBox light checked={pageAll} onChange={() => pick.setMany(pageItems, !pageAll)} label={pageAll ? 'Unselect this page' : 'Select this page'} />
            )}
            onBoxClick={isSuper && pageItems.length > 0 ? () => pick.setMany(pageItems, !pageAll) : undefined}
          >
            No.
          </NoCell>
          <span>Time</span>
          <span>Staff</span>
          <span>Branch</span>
          <span>Activity</span>
          <span>Expected MID</span>
          <span>Wrong MID</span>
          <span className="text-center">QR</span>
          <span>Entry</span>
        </div>
        {err && (
          <div className="p-6 text-center text-sm text-rose-700 bg-rose-50/60">
            Could not load the records: {err}{' '}
            <button type="button" onClick={load} className="underline cursor-pointer">Try again</button>
          </div>
        )}
        {rows === null && !err && (
          <div aria-busy="true" aria-label="Loading">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-[50px] border-b border-slate-100 px-3.5 flex items-center"><div className="skeleton h-3.5 rounded w-2/3" /></div>)}
          </div>
        )}
        {rows && rows.length === 0 && !err && (
          <div className="p-10 text-center text-sm font-semibold text-emerald-700">{kind === 'WRONG_SCAN' ? 'No wrong scan matches the current filters.' : 'No failed attempt matches the current filters.'}</div>
        )}
        <div data-page-content className={`divide-y divide-slate-200/90 silk-rows table-quiet-body ${loading && rows ? 'is-loading' : ''}`}>
          {(rows || []).slice(0, pg.drawEnd - pg.start).map((a, i) => (
            <div key={a.id} className={`${LGRID} px-3.5 py-2.5 text-[13px] text-slate-700 ${pick.sel.has(a.id) ? 'bg-sky-50/80' : 'hover:bg-rose-50/50'}`}>
              <NoCell className="text-slate-500" onBoxClick={isSuper ? () => pick.toggle(a.id, pageItems[i].rec) : undefined} box={isSuper && <SelectBox checked={pick.sel.has(a.id)} onChange={() => pick.toggle(a.id, pageItems[i].rec)} label={`Select ${what.slice(0, -1)} ${pageItems[i].rec}`} />}>{pg.start + i + 1}</NoCell>
              <span className="tabular-nums whitespace-nowrap" title={a.clientAt ? `On the phone: ${stampSecPP(new Date(a.clientAt))}` : undefined}>{stampSecPP(new Date(a.clientAt || a.receivedAt))}</span>
              <span className="leading-tight min-w-0">
                <span className="block truncate text-slate-900">{a.staffName || a.staffId}</span>
                <span className="block text-[11px] text-slate-500 font-mono">{a.staffId}</span>
              </span>
              <span className="truncate">{a.branchText || '—'}</span>
              <span className="truncate">{a.activity ? QR_ACTIVITY_LABEL[a.activity] : '—'}</span>
              <span className="font-mono tabular-nums">{a.expectedMid || '—'}</span>
              <span className="leading-tight min-w-0">
                <span className="block font-mono tabular-nums text-rose-700">{a.gotMid || '—'}</span>
                {a.gotName && <span className="block text-[11px] text-slate-500 truncate">{a.gotName}</span>}
              </span>
              <span className="text-center tabular-nums">{a.scannedCount || '—'}</span>
              <span>
                {a.savedPending ? (
                  <span className="skeleton inline-block h-5 w-20 rounded-full align-middle" aria-label="Checking" />
                ) : a.savedRecordId ? (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200 font-mono" title={a.kind === 'WRONG_SCAN' ? 'Corrected: the entry was saved later in the same scan' : 'Saved later in the same scan'}>
                    <CheckCircle2 className="w-3 h-3" /> {a.savedRecordId}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] px-2 py-0.5 rounded-full border bg-slate-50 text-slate-600 border-slate-200">Not saved</span>
                )}
              </span>
            </div>
          ))}
        </div>
      </div>
      <Pager pg={pg} label={kind === 'WRONG_SCAN' ? 'wrong scans' : 'failed attempts'} />
    </section>
  </>);
};

/** (30 Oct 2026) MIDs entered by two or more different staff on the same day (Phnom Penh time), newest day first. */
const SharedMidTable: React.FC<{ rows: QrSharedMid[] | null; periodLabel: string; region: FieldScope; search: string; isSuper: boolean; toast: (m: string) => void;
  onDeleted: () => void }> = ({ rows: all, periodLabel, region, search, isSuper, toast, onDeleted }) => {
  const [open, setOpen] = useState<string | null>(null);
  // (4 Nov 2026) Super Admin: tick a whole group (all its entries) or single entries, then delete those KHQR entries
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [delOpen, setDelOpen] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const flip = (ids: string[], on: boolean) => setSel((p) => { const n = new Set(p); ids.forEach((x) => (on ? n.add(x) : n.delete(x))); return n; });
  const rows = useMemo(() => {
    if (!all) return all;
    const isPpBranchText = (text: string) => {
      const t = String(text || '').trim();
      if (!t || REGIONAL_KEYWORD_REGEX.test(t)) return false;
      const m = t.match(/\b(\d{3})\b/);
      if (m) return PHNOM_PENH_BRANCH_CODES.has(m[1]);
      return PHNOM_PENH_NAME_REGEX.test(t);
    };
    const q = search.trim().toLowerCase();
    return all.filter((r) => {
      if (region !== 'ALL') {
        const branchList = r.items.map((x) => x.branch).filter(Boolean);
        const hasPp = branchList.length > 0 ? branchList.some(isPpBranchText) : isPpBranchText(r.branches);
        if (region === 'PHNOM_PENH' && !hasPp) return false;
        if (region === 'REGIONAL' && hasPp) return false;
      }
      if (!q) return true;
      return `${r.mid} ${r.merchantName} ${r.branches} ${r.items.map((x) => `${x.staffId} ${x.staffName} ${x.recordId}`).join(' ')}`.toLowerCase().includes(q);
    });
  }, [all, region, search]);
  const allIds = useMemo(() => (rows || []).flatMap((r) => r.items.map((x) => x.recordId)), [rows]);
  const allOn = allIds.length > 0 && allIds.every((x) => sel.has(x));
  return (<>
    {isSuper && sel.size > 0 && <SelectionBar count={sel.size} onClear={() => setSel(new Set())} onDelete={() => setDelOpen(true)} label="KHQR entries" />}
    <DeleteRecordsDialog open={delOpen} count={sel.size} what="KHQR entries" sample={Array.from(sel)}
      busy={delBusy} onCancel={() => setDelOpen(false)}
      onConfirm={async (reason) => {
        setDelBusy(true);
        try {
          const res = await deletePhoneRecords('KHQR', [], reason, Array.from(sel));
          setSel(new Set()); setDelOpen(false);
          toast(`${res.deleted} KHQR entr${res.deleted === 1 ? 'y' : 'ies'} deleted permanently`);
          onDeleted();
        } catch (err) {
          toast(`Not deleted: ${err instanceof Error ? err.message : String(err)}`);
        } finally { setDelBusy(false); }
      }} />
    <section className="fr-table-frame bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-x-auto overflow-y-hidden" aria-label="Same MID by two or more staff">
      <div className="px-4 py-2.5 flex flex-wrap items-center gap-2 border-b border-slate-200">
        <Copy className="w-4 h-4 text-violet-600" />
        <h3 className="text-[13px] font-medium text-slate-900">Same MID by 2+ staff</h3>
        <span className="text-[12px] text-slate-500">· same day (Phnom Penh time) · {periodLabel}</span>
      </div>
      <div className="min-w-[1160px]">
        <div className={`${SMGRID} glass-table-thead navy-header-bar bg-[#002F4A] text-white text-[11px] font-medium uppercase tracking-wider px-3.5 py-2`} role="row">
          {/* (25 Nov 2026) select all: every entry of every group shown (as the other review tables) */}
          <NoCell
            header
            box={isSuper && allIds.length > 0 && (
              <SelectBox light checked={allOn} onChange={() => flip(allIds, !allOn)} label={allOn ? 'Unselect all shown' : 'Select all shown'} />
            )}
            onBoxClick={isSuper && allIds.length > 0 ? () => flip(allIds, !allOn) : undefined}
          >
            No.
          </NoCell>
          <span>Date</span>
          <span>MID</span>
          <span>Merchant</span>
          <span className="text-center">Staff</span>
          <span>Staff names</span>
          <span className="text-center">Entries</span>
          <span>Branches</span>
          <span>First – last</span>
          <span />
        </div>
        {rows === null && (
          <div aria-busy="true" aria-label="Loading">
            {[0, 1, 2].map((i) => <div key={i} className="h-[46px] border-b border-slate-100 px-3.5 flex items-center"><div className="skeleton h-3.5 rounded w-2/3" /></div>)}
          </div>
        )}
        {rows && rows.length === 0 && (
          <div className="p-8 text-center text-sm text-emerald-700 inline-flex w-full justify-center items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> No MID was entered by more than one staff member on the same day.
          </div>
        )}
        <div className="divide-y divide-slate-200/90">
          {(rows || []).map((r, i) => {
            const key = r.day + r.mid;
            const isOpen = open === key;
            const names = Array.from(new Map(r.items.map((x) => [x.staffId, x.staffName || x.staffId])).values());
            const t = (iso: string) => stampPP(new Date(iso)).slice(11, 16);
            return (
              <div key={key}>
                <div role="button" tabIndex={0} onClick={() => setOpen(isOpen ? null : key)} aria-expanded={isOpen}
                  onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setOpen(isOpen ? null : key); } }}
                  className={`${SMGRID} w-full text-left px-3.5 py-2.5 text-[13px] text-slate-700 hover:bg-violet-50/50 cursor-pointer select-none`}>
                  {(() => {
                    const ids = r.items.map((x) => x.recordId);
                    const all = ids.every((x) => sel.has(x));
                    const toggleGroup = () => flip(ids, !all);
                    return (
                      <NoCell
                        className="text-slate-500"
                        box={isSuper && <SelectBox checked={all} onChange={toggleGroup} label={`Select all entries of MID ${r.mid} on ${r.day}`} />}
                        onBoxClick={isSuper ? toggleGroup : undefined}
                      >
                        {i + 1}
                      </NoCell>
                    );
                  })()}
                  <span className="tabular-nums">{r.day}</span>
                  <span className="min-w-0 font-mono tabular-nums flex items-center">
                    <CopyableRecordId id={r.mid} title={r.mid ? `Click to copy MID ${r.mid}` : undefined} className="text-[12.5px] text-slate-900 tabular-nums" />
                  </span>
                  <span className="truncate">{r.merchantName || '—'}</span>
                  <span className="text-center tabular-nums font-semibold text-violet-700">{r.staffCount}</span>
                  <span className="truncate" title={names.join(', ')}>{names.join(', ')}</span>
                  <span className="text-center tabular-nums">{r.entries}</span>
                  <span className="leading-snug" title={r.branches}>{r.branches || '—'}</span>
                  <span className="tabular-nums">{t(r.firstAt)} – {t(r.lastAt)}</span>
                  <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </div>
                {isOpen && (
                  <div className="px-5 pb-3 pt-1 bg-slate-50/60">
                    <table className="w-full text-[12px] text-slate-700">
                      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500">
                        {isSuper && <th className="py-1.5 pr-2 w-8" />}<th className="py-1.5 pr-3 font-medium">Time</th><th className="py-1.5 pr-3 font-medium">Record ID</th><th className="py-1.5 pr-3 font-medium">Staff</th>
                        <th className="py-1.5 pr-3 font-medium">Branch</th><th className="py-1.5 pr-3 font-medium">Activity</th><th className="py-1.5 pr-3 font-medium text-center">QR</th>
                      </tr></thead>
                      <tbody>
                        {r.items.map((x) => (
                          <tr key={x.recordId + x.at} className={`border-t border-slate-200/70 ${sel.has(x.recordId) ? 'bg-sky-50/80' : ''}`}>
                            {isSuper && <td className="py-1.5 pr-2"><SelectBox checked={sel.has(x.recordId)} onChange={() => flip([x.recordId], !sel.has(x.recordId))} label={`Select ${x.recordId}`} /></td>}
                            <td className="py-1.5 pr-3 tabular-nums">{stampSecPP(new Date(x.at))}</td>
                            <td className="py-1.5 pr-3 font-mono"><CopyableRecordId id={x.recordId} /></td>
                            <td className="py-1.5 pr-3">{x.staffName || x.staffId} <span className="text-slate-500 font-mono text-[11px]">{x.staffId}</span></td>
                            <td className="py-1.5 pr-3">{x.branch || '—'}</td>
                            <td className="py-1.5 pr-3">{x.activity ? QR_ACTIVITY_LABEL[x.activity] : '—'}</td>
                            <td className="py-1.5 pr-3 text-center tabular-nums">{x.qr || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  </>);
};

/* (7 Nov 2026) Edit: the merchant, MID, type and place of a KHQR entry (the scanned QR themselves stay as scanned). */
export function qrEditFields(e: QrEntry): EditField[] {
  return [
    { key: 'activity', label: 'Type', value: e.activity, options: ['NEW_INSTALLATION', 'QR_REPLACEMENT'], hint: 'NEW_INSTALLATION = New Installation · QR_REPLACEMENT = QR Replacement' },
    { key: 'merchant_name', label: 'Merchant name', value: e.merchantName },
    { key: 'merchant_name_kh', label: 'Merchant name (Khmer)', value: e.merchantNameKh },
    { key: 'mid', label: 'MID', value: e.mid, numeric: true, hint: '15 digits' },
    { key: 'location', label: 'Location', value: e.location },
    { key: 'khan', label: 'Khan', value: e.khan },
    { key: 'latitude', label: 'Latitude', value: e.latitude },
    { key: 'longitude', label: 'Longitude', value: e.longitude },
    { key: 'remark', label: 'Remark', value: e.remark, multiline: true },
  ];
}

const QrRow = memo(function QrRow({ e, no, open, onToggle, checked, onCheck, onEdit }: {
  e: QrEntry; no: number; open: boolean; onToggle: () => void; checked?: boolean; onCheck?: () => void; onEdit?: () => void;
}) {
  const mapUrl = e.latitude !== null && e.longitude !== null ? `https://www.google.com/maps?q=${e.latitude},${e.longitude}` : '';
  const place = [e.location, e.khan].filter(Boolean).join(' · ');
  return (
    <div className={checked ? 'bg-sky-50/80' : 'hover:bg-slate-50'}>
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            onToggle();
          }
        }}
        aria-expanded={open}
        className={`${GRID} w-full text-left px-3.5 py-2.5 text-[13px] text-slate-700 cursor-pointer relative select-none`}
      >
        <NoCell className="text-slate-500" onBoxClick={onCheck} box={onCheck && <SelectBox checked={!!checked} onChange={onCheck} label={`Select ${e.recordId}`} />}>{no}</NoCell>
        <span className="leading-tight min-w-0">
          <span className="block tabular-nums">{fmt(e.submittedAt)}</span>
          <CopyableRecordId id={e.recordId} />
        </span>
        <span className="truncate">{QR_ACTIVITY_LABEL[e.activity]}</span>
        <span className="block truncate text-slate-900" title={e.merchantNameKh ? `${e.merchantName} · ${e.merchantNameKh}` : e.merchantName}>
          {e.merchantName || e.merchantNameKh || '—'}
        </span>
        <span className="min-w-0 font-mono tabular-nums flex items-center">
          <CopyableRecordId id={e.mid} title={e.mid ? `Click to copy MID ${e.mid}` : undefined} className="text-[12.5px] text-slate-800 tabular-nums" />
        </span>
        <span className="text-center tabular-nums font-medium" title={`${e.qrCount} QR material(s) scanned`}>{e.qrCount}</span>
        <span className="leading-tight min-w-0">
          <span className="block truncate">{e.staffName || e.staffId}</span>
          <span className="block text-[11px] text-slate-500 truncate">{e.branchText || e.branchId || '—'}</span>
        </span>
        <span className="truncate" title={place}>{place || '—'}</span>
        <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} aria-hidden />
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="d"
            variants={ACCORDION_EXPAND_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <div className="px-5 pb-4 pt-1 grid gap-4 md:grid-cols-2 text-[13px] text-slate-700">
              {onEdit && (
                <div className="md:col-span-2 flex justify-end -mb-2">
                  <button type="button" onClick={onEdit} data-testid="edit-record"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shadow-2xs">
                    <PencilLine className="w-3.5 h-3.5" aria-hidden="true" />Edit details
                  </button>
                </div>
              )}
              <div className="space-y-1.5">
                <Detail k="Record ID" v={<CopyableRecordId id={e.recordId} variant="badge" />} />
                <Detail k="Merchant" v={<>{e.merchantName}{e.merchantNameKh && <span className="block text-slate-500">{e.merchantNameKh}</span>}</>} />
                <Detail k="MID" v={<CopyableRecordId id={e.mid} variant="badge" title={e.mid ? `Click to copy MID ${e.mid}` : undefined} />} />
                <Detail k="QR materials" v={`${e.qrCount} scanned, all with the same MID`} />
                <Detail k="Remark" v={e.remark || '—'} />
              </div>
              <div className="space-y-1.5">
                <Detail k="Saved at merchant" v={e.capturedAt ? stampSecPP(new Date(e.capturedAt)) : '—'} />
                <Detail k="Received" v={stampSecPP(new Date(e.submittedAt))} />
                <Detail k="Location" v={place || '—'} />
                <Detail
                  k="GPS"
                  v={mapUrl ? (
                    <a href={mapUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sky-700 hover:underline">
                      <MapPin className="w-3 h-3" /> {e.latitude!.toFixed(6)}, {e.longitude!.toFixed(6)}{e.gpsAccuracy !== null ? ` (± ${Math.round(e.gpsAccuracy)} m)` : ''}
                    </a>
                  ) : '—'}
                />
                <Detail k="Photos" v={String(e.photoCount)} />
                {/* (27 Nov 2026) the status only: posted to the Telegram group or not (no link) */}
                <Detail
                  k="Telegram"
                  v={e.telegramLink ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium" data-tg-status="sent">
                      <Send className="w-3 h-3" /> Sent to Telegram
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-amber-700" data-tg-status="waiting"
                      title="The app has not confirmed the Telegram post yet (it confirms in batches, usually within a few minutes)">
                      Waiting for confirmation
                    </span>
                  )}
                />
                <Detail k="App version" v={e.appVersion || '—'} />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

const Detail: React.FC<{ k: string; v: React.ReactNode }> = ({ k, v }) => (
  <div className="flex gap-2">
    <span className="w-[118px] shrink-0 text-slate-500">{k}</span>
    <span className="min-w-0 break-words text-slate-800">{v}</span>
  </div>
);
