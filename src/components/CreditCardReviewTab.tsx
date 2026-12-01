import React, { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { CreditCard, Search, RefreshCw, Loader2, ChevronDown, ChevronLeft, ChevronRight, CheckCircle2, XCircle, Clock, MinusCircle, Send, ExternalLink, Users, Pencil, PencilLine, Trash2, Inbox, BellRing, MapPin, Columns3, List, GripVertical, X } from 'lucide-react';
import { Branch, UserRole } from '../types';
import { Pager } from './Pager';
import {
  ClearFiltersButton,
  REVIEW_FILTER_BAR_CLS,
  REVIEW_TAB_GROUP_CLS,
  REVIEW_SELECT_CLS,
  REVIEW_INPUT_CLS,
} from './ClearFiltersButton';
import { ExportCsvButton } from './ExportCsvButton';
import { downloadCsv, collectAll, csvTime } from '../utils/exportCsv';
import { usePager } from '../utils/usePager';
import { stampPP } from '../utils/time';
import { Period, periodRange } from '../services/khqrCache';
import { CcCounts, CcEntry, CcFilter, CcReview, docsCc, fetchCcCounts, fetchCcList, reviewCc, ccListKey, getCachedCcList, setCachedCcList, getCachedCcCounts, setCachedCcCounts, patchCachedCcEntry, clearCcCache } from '../services/ccService';
import { deletePhoneRecords } from '../services/supabaseService';
import { DeleteRecordsDialog, NoCell, SelectBox, useRecordSelection } from './DeleteRecordsDialog';
import { CopyableRecordId } from './CopyableRecordId';
import { PhoneRecordEditDialog, EditField } from './PhoneRecordEditDialog';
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
import { FieldScope, isBranchInRegionScope } from '../utils/fieldScope';
import { safeHref } from '../utils/safeUrl';
import { onPortalSync } from '../utils/portalSync';

const SPRING = { type: 'spring', stiffness: 500, damping: 32, mass: 0.55 } as const;

/**
 * Phone App Review → Credit Card (31 Oct 2026).
 * Credit Card entries sent by staff from the Merchant Visit phone app. Kept forever (never deleted like KHQR) and shown in full when opened.
 * Head Office reviews every successful onboarding: Confirm, or Reject with a reason (e.g. adverse CBC record); Admin HQ can change a decision later.
 * The bot replies in the staff group under the entry's own post. "Cards onboarded" counts confirmed entries only. A failed onboarding needs no review.
 * Admins see full account numbers; branch staff see their own branch only, with account numbers masked (****1234), and cannot review.
 */
type CcPeriod = 'ALL' | Period;
const PERIOD_LABEL: Record<CcPeriod, string> = { ALL: 'All time', TODAY: 'Today', '7D': 'Last 7 days', MONTH: 'This month', LAST: 'Last month', BOTH: 'Last 2 months' };
const ccPeriodRange = (p: CcPeriod): { from: string | null; to: string | null } => (p === 'ALL' ? { from: null, to: null } : periodRange(p));
const REVIEW_TABS: {
  v: CcFilter | '';
  label: string;
  Icon: React.ElementType;
  accentColor: string;
  badgeTone: string;
}[] = [
  { v: '', label: 'All', Icon: CreditCard, accentColor: 'text-[#f59e0b]', badgeTone: 'bg-slate-100 text-slate-800 border-slate-200' },
  { v: 'PENDING', label: 'Waiting review', Icon: Clock, accentColor: 'text-amber-500', badgeTone: 'bg-amber-50 text-amber-700 border-amber-200' },
  { v: 'WAITING_DOCS', label: 'Waiting documents', Icon: Inbox, accentColor: 'text-sky-600', badgeTone: 'bg-sky-50 text-sky-700 border-sky-200' },   // (11 Nov 2026)
  { v: 'CONFIRMED', label: 'Confirmed', Icon: CheckCircle2, accentColor: 'text-emerald-600', badgeTone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { v: 'REJECTED', label: 'Rejected', Icon: XCircle, accentColor: 'text-rose-600', badgeTone: 'bg-rose-50 text-rose-700 border-rose-200' },
  { v: 'NO_REVIEW', label: 'Not onboarded', Icon: MinusCircle, accentColor: 'text-slate-400', badgeTone: 'bg-slate-100 text-slate-600 border-slate-200' },
];
export const CC_REJECT_REASONS = ['Adverse CBC record', 'Incorrect account number', 'Customer details do not match ID',
  'Missing or unclear documents', 'Credit limit not approved', 'Other'];
const GRID = 'grid items-center gap-x-4 grid-cols-[68px_165px_minmax(185px,1fr)_110px_120px_minmax(205px,1.25fr)_145px_24px]';
const fmt = (iso: string | null) => (iso ? stampPP(new Date(iso)) : '—');
const NF_USD = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const usd = (n: number | null) => (n === null ? '—' : `USD ${NF_USD.format(n)}`);
const isMissing = (msg: string) => /cc_list|cc_counts|PGRST20[25]|does not exist|schema cache/i.test(msg);

const STATUS_UI: Record<CcReview, { label: string; cls: string; Icon: React.ElementType }> = {
  PENDING: { label: 'Waiting review', cls: 'chip chip-amber', Icon: Clock },
  CONFIRMED: { label: 'Confirmed', cls: 'chip chip-green', Icon: CheckCircle2 },
  REJECTED: { label: 'Rejected', cls: 'chip chip-red', Icon: XCircle },
  NO_REVIEW: { label: 'Not onboarded', cls: 'chip chip-slate', Icon: MinusCircle },
};

type CcViewMode = 'board' | 'table';
type BoardCol = 'PENDING' | 'WAITING_DOCS' | 'CONFIRMED' | 'REJECTED';
const CC_VIEW_MODE_KEY = 'cc_review_view_mode_v1';
const loadCcViewMode = (): CcViewMode => {
  try {
    const v = localStorage.getItem(CC_VIEW_MODE_KEY);
    if (v === 'table' || v === 'board') return v;
  } catch { /* ignore */ }
  return 'board';
};
const BOARD_PAGE_SIZE = 10;
const BOARD_COLS: {
  id: BoardCol;
  label: string;
  emptyText: string;
  dotCls: string;
  dropCls: string;
  badgeCls: string;
  Icon: React.ElementType;
}[] = [
  { id: 'PENDING', label: 'Waiting Review', emptyText: 'Nothing waiting for review', dotCls: 'bg-amber-500', dropCls: 'border-amber-400 bg-amber-50/60', badgeCls: 'bg-amber-50 text-amber-700 border-amber-200', Icon: Clock },
  { id: 'WAITING_DOCS', label: 'Waiting Documents', emptyText: 'No entries waiting for documents', dotCls: 'bg-sky-500', dropCls: 'border-sky-400 bg-sky-50/60', badgeCls: 'bg-sky-50 text-sky-700 border-sky-200', Icon: Inbox },
  { id: 'CONFIRMED', label: 'Confirmed', emptyText: 'No confirmed entries', dotCls: 'bg-emerald-500', dropCls: 'border-emerald-400 bg-emerald-50/60', badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200', Icon: CheckCircle2 },
  { id: 'REJECTED', label: 'Rejected', emptyText: 'No rejected entries', dotCls: 'bg-rose-500', dropCls: 'border-rose-400 bg-rose-50/60', badgeCls: 'bg-rose-50 text-rose-700 border-rose-200', Icon: XCircle },
];
const ccBoardCol = (e: CcEntry): BoardCol | null => {
  if (e.reviewStatus === 'NO_REVIEW') return null;
  if (e.reviewStatus === 'PENDING') return e.docStatus === 'WAITING' ? 'WAITING_DOCS' : 'PENDING';
  if (e.reviewStatus === 'CONFIRMED') return 'CONFIRMED';
  if (e.reviewStatus === 'REJECTED') return 'REJECTED';
  return null;
};
const canBoardDrop = (from: BoardCol | null, to: BoardCol): boolean => {
  if (!from || from === to) return false;
  if (to === 'PENDING') return false;
  if (to === 'WAITING_DOCS') return from === 'PENDING';
  return to === 'CONFIRMED' || to === 'REJECTED';
};

interface Props { role: UserRole; branches: Branch[]; triggerToast: (msg: string) => void; onPendingChange?: (n: number) => void }

export const CreditCardReviewTab: React.FC<Props> = ({ role, branches, triggerToast, onPendingChange }) => {
  const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN';
  const isSuper = role === 'SUPER_ADMIN';                            // (4 Nov 2026) only a Super Admin deletes
  const pick = useRecordSelection();
  const [delOpen, setDelOpen] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const [period, setPeriod] = useState<CcPeriod>('ALL');
  const [review, setReview] = useState<CcFilter | ''>('');
  const [region, setRegion] = useState<FieldScope>('ALL');
  const [branchId, setBranchId] = useState('');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [search, setSearch] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearch(deferredQuery.trim()), 350); return () => clearTimeout(t); }, [deferredQuery]);

  const [first] = useState(() => getCachedCcList(ccListKey({ from: null, to: null, review: '', region: 'ALL', branchId: '', search: '', page: 1, pageSize: 50 })));
  const [rows, setRows] = useState<CcEntry[] | null>(first ? first.rows : null);
  const [total, setTotal] = useState(first ? first.total : 0);
  const [masked, setMasked] = useState(first ? first.masked : !isAdmin);
  const [counts, setCounts] = useState<CcCounts | null>(() => getCachedCcCounts('|') || null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<CcEntry | null>(null);   // (7 Nov 2026) Edit details
  const [viewMode, setViewMode] = useState<CcViewMode>(loadCcViewMode);
  const [boardRows, setBoardRows] = useState<CcEntry[] | null>(first ? first.rows : null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [draggingEntry, setDraggingEntry] = useState<CcEntry | null>(null);
  const [dragOverCol, setDragOverCol] = useState<BoardCol | null>(null);
  const [pendingDrop, setPendingDrop] = useState<{ entry: CcEntry; target: Exclude<BoardCol, 'PENDING'> } | null>(null);
  const [detailEntryId, setDetailEntryId] = useState<number | null>(null);
  const [highlightCol, setHighlightCol] = useState<BoardCol | null>(null);
  const [colPage, setColPage] = useState<Record<BoardCol, number>>({ PENDING: 1, WAITING_DOCS: 1, CONFIRMED: 1, REJECTED: 1 });

  const changeViewMode = useCallback((next: CcViewMode) => {
    setViewMode(next);
    try { localStorage.setItem(CC_VIEW_MODE_KEY, next); } catch { /* ignore */ }
  }, []);

  const range = useMemo(() => ccPeriodRange(period), [period]);
  const pg = usePager(total, [range.from, range.to, review, region, branchId, search]);
  useEffect(() => {
    setColPage({ PENDING: 1, WAITING_DOCS: 1, CONFIRMED: 1, REJECTED: 1 });
  }, [range.from, range.to, region, branchId, search]);

  const cSeq = useRef(0);
  const loadCounts = useCallback(async (fresh = false) => {
    const seq = ++cSeq.current;
    const ck = `${range.from || ''}|${range.to || ''}`;
    const hitC = getCachedCcCounts(ck);
    if (hitC) setCounts(hitC);                                         // shown at once; the fresh numbers replace them
    try {
      const c = await fetchCcCounts(range.from, range.to, fresh ? 0 : 30000);
      if (seq !== cSeq.current || !c) return;
      setCachedCcCounts(ck, c);
      setCounts(c);
      onPendingChange?.(c.pendingAll);
    } catch { /* the list shows the error */ }
  }, [range.from, range.to, onPendingChange]);
  useEffect(() => { loadCounts(); }, [loadCounts]);

  const seqRef = useRef(0);
  const load = useCallback(async (fresh = false, silent = false) => {
    const seq = ++seqRef.current;
    const q = { from: range.from, to: range.to, review, region, branchId, search, page: pg.page, pageSize: pg.pageSize };
    const key = ccListKey(q);
    let hit = getCachedCcList(key);
    // Instant client-side derivation from the cached "All" list when switching status tabs on page 1
    if (!hit && review && pg.page === 1) {
      const allHit = getCachedCcList(ccListKey({ ...q, review: '' }));
      if (allHit && allHit.rows.length === allHit.total) {
        const filtered = allHit.rows.filter((r) => r.reviewStatus === review);
        hit = { rows: filtered, total: filtered.length, masked: allHit.masked };
      }
    }
    if (hit) { setRows(hit.rows); setTotal(hit.total); setMasked(hit.masked); }   // the last answer at once (no waiting)
    setLoading((fresh || !hit) && !silent);
    try {
      const res = await fetchCcList(q, fresh ? 0 : 30000);   // an answer from the last 30 s (sign-in warm-up, last visit) is reused
      if (seq !== seqRef.current) return;
      setCachedCcList(key, res);
      setRows(res.rows); setTotal(res.total); setMasked(res.masked); setLoadError('');
    } catch (e) {
      if (seq !== seqRef.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setLoadError(isMissing(msg) ? 'SETUP' : msg);
      setRows((r) => r || []);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [range.from, range.to, review, region, branchId, search, pg.page, pg.pageSize]);
  const boardSeqRef = useRef(0);
  const loadBoard = useCallback(async (fresh = false, silent = false) => {
    const seq = ++boardSeqRef.current;
    const q = { from: range.from, to: range.to, review: '' as const, region, branchId, search, page: 1, pageSize: 200 };
    const key = ccListKey(q);
    const hit = getCachedCcList(key);
    if (hit) { setBoardRows(hit.rows); setMasked(hit.masked); }
    setBoardLoading((fresh || !hit) && !silent);
    try {
      const res = await fetchCcList(q, fresh ? 0 : 30000);
      if (seq !== boardSeqRef.current) return;
      setCachedCcList(key, res);
      setBoardRows(res.rows); setMasked(res.masked); setLoadError('');
    } catch (e) {
      if (seq !== boardSeqRef.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setLoadError(isMissing(msg) ? 'SETUP' : msg);
      setBoardRows((r) => r || []);
    } finally {
      if (seq === boardSeqRef.current) setBoardLoading(false);
    }
  }, [range.from, range.to, region, branchId, search]);

  useEffect(() => {
    if (viewMode === 'board') { void loadBoard(); }
    else { void load(); }
  }, [viewMode, load, loadBoard]);

  useEffect(() => {
    let timer = 0;
    const unsub = onPortalSync(['cc', 'branches'], () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (viewMode === 'board') void loadBoard(true, true);
        else void load(true, true);
        void loadCounts(true);
      }, 400);
    });
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, [viewMode, load, loadBoard, loadCounts]);

  const refresh = () => {
    if (viewMode === 'board') loadBoard(true);
    else load(true);
    loadCounts(true);
  };
  const filtersActive = period !== 'ALL' || review !== '' || region !== 'ALL' || !!branchId || !!query;
  const clearAll = () => { setPeriod('ALL'); setReview(''); setRegion('ALL'); setBranchId(''); setQuery(''); setSearch(''); };
  // (31 Oct 2026) Export CSV: every entry that matches the filters (all pages). Branch staff get masked account numbers.
  const exportCsv = async () => {
    const rows = await collectAll((page) => fetchCcList({ from: range.from, to: range.to, review, region, branchId, search, page, pageSize: 200 }, 0).then((r) => ({ rows: r.rows, total: r.total })), 200);
    if (!rows.length) return 0;
    const label: Record<CcFilter, string> = { PENDING: 'Waiting review', WAITING_DOCS: 'Waiting documents', CONFIRMED: 'Confirmed', REJECTED: 'Rejected', NO_REVIEW: 'Not onboarded' };
    downloadCsv(`Credit_Card_${review ? label[review].replace(/\s+/g, '_') : 'All'}_${PERIOD_LABEL[period].replace(/\s+/g, '_')}`,
      ['Record ID', 'Date Sent', 'Edited At', 'Request Type', 'Card Status', 'Failure Reason', 'Full Name', 'Contact Number', 'Status of Marriage',
        'Account Number', 'MID or Acc Number', 'Limit (USD)', 'Repayment', 'Email', 'Supplementary Cards', 'Supplementary Details', 'Cards Requested', 'Confirmed Cards Onboarded',
        'Remarks', 'Photos', 'Staff ID', 'Staff Name', 'Branch', 'Branch Code', 'Review', 'Reject Reason', 'Review Note', 'Reviewed By', 'Reviewed At', 'Telegram Reply',
        'Documents', 'Well Received At', 'Follow-ups', 'Last Follow-up'],
      rows.map((e) => [e.recordId, csvTime(e.submittedAt), csvTime(e.editedAt), e.requestType, e.cardStatus, e.failReason, e.fullName, e.contact, e.marital,
        e.primaryAcc, e.midOrAcc, e.limitUsd, e.repayment, e.email, e.supplementary.length,
        e.supplementary.map((x, i) => `${i + 1}. ${x.full_name || ''} · ${x.marital || ''} · ${x.account || ''}${x.email ? ' · ' + x.email : ''}`).join(' | '),
        (e.requestType === 'Add Supplementary Only' ? 0 : e.cardStatus === 'Onboarded Successfully' ? 1 : 0) + e.supplementary.length,
        e.reviewStatus === 'CONFIRMED' ? ((e.requestType === 'Add Supplementary Only' ? 0 : 1) + e.supplementary.length) : 0,
        e.remarks, e.photoCount, e.staffId, e.staffName, e.branchText, e.branchId, label[e.reviewStatus], e.reviewReason, e.reviewNote, e.reviewedBy,
        csvTime(e.reviewedAt), e.notifyState === 'SENT' ? 'Posted' : e.notifyState === 'FAILED' ? 'Not posted' : e.notifyState ? 'Posting' : '',
        e.docStatus === 'WAITING' ? 'Waiting' : e.docStatus === 'RECEIVED' ? 'Received' : '', csvTime(e.docSince), e.docFollowups || '', csvTime(e.docLastFollowup)]));
    return rows.length;
  };
  const onReviewed = (recordId: string, next: Partial<CcEntry>) => {
    patchCachedCcEntry(recordId, next);
    setRows((rs) => (rs || []).map((r) => (r.recordId === recordId ? { ...r, ...next } : r)));
    setBoardRows((rs) => (rs || []).map((r) => (r.recordId === recordId ? { ...r, ...next } : r)));
    loadCounts(true);
    window.setTimeout(() => { if (viewMode === 'board') loadBoard(true, true); else load(true, true); }, 4500);
    window.setTimeout(() => { if (viewMode === 'board') loadBoard(true, true); else load(true, true); }, 9500);
  };

  const boardColumnsData = useMemo(() => {
    const map: Record<BoardCol, CcEntry[]> = { PENDING: [], WAITING_DOCS: [], CONFIRMED: [], REJECTED: [] };
    for (const e of boardRows || []) {
      const col = ccBoardCol(e);
      if (col) map[col].push(e);
    }
    return map;
  }, [boardRows]);

  const branchOptions = useMemo(
    () =>
      branches
        .filter((b) => b.id !== '100' && isBranchInRegionScope(b, region))
        .sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true })),
    [branches, region]
  );

  const tabCount = (v: CcFilter | ''): number | undefined => {
    if (!counts) return undefined;
    if (v === '') return counts.total;
    if (v === 'PENDING') return counts.pending;
    if (v === 'WAITING_DOCS') return counts.waitingDocs;
    if (v === 'CONFIRMED') return counts.confirmed;
    if (v === 'REJECTED') return counts.rejected;
    return counts.noReview;
  };

  return (
    <div className="flex flex-col gap-4 apple-tab-panel" aria-label="Credit Card review">
      {/* Hero Header & 5 KPI Cards (Push Configuring Hub Backdrop Style) */}
      <section className="relative overflow-hidden rounded-3xl p-6 sm:p-8 border shadow-sm bg-slate-100 border-slate-200/90 text-slate-900" aria-label="Credit Card review">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-3xl">
            <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-extrabold tracking-tight flex items-center gap-3 text-slate-900 leading-tight">
              <CreditCard className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 text-[#f59e0b]" aria-hidden />
              <span>Credit Card</span>
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600">
              {isAdmin ? 'Check each successful onboarding, then Confirm or Reject. The bot replies in the staff group under the entry.' : 'Credit Card entries of your branch and their review result.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              className="inline-flex items-center p-1 rounded-full bg-slate-200/80 border border-slate-300/60 gap-0.5"
              role="tablist"
              aria-label="Credit Card view mode"
            >
              {([
                { id: 'board' as const, label: 'Board', Icon: Columns3 },
                { id: 'table' as const, label: 'Table', Icon: List },
              ]).map((m) => {
                const active = viewMode === m.id;
                const Icon = m.Icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => changeViewMode(m.id)}
                    className={`relative h-[28px] px-3 rounded-full text-xs cursor-pointer transition-colors duration-150 inline-flex items-center gap-1.5 select-none whitespace-nowrap ${
                      active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                    }`}
                  >
                    {active && (
                      <PillMotion
                        layoutId="cc-view-mode-pill"
                        aria-hidden
                        className={CAPSULE_PILL_CLS}
                        transition={SPRING}
                      />
                    )}
                    <Icon className={`w-3.5 h-3.5 relative z-10 ${active ? 'text-[#002F4A]' : 'text-slate-500'}`} aria-hidden />
                    <span className="relative z-10">{m.label}</span>
                  </button>
                );
              })}
            </div>
            <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value as CcPeriod)}
              className="px-3 py-2 rounded-xl text-xs sm:text-sm font-normal border bg-white hover:bg-slate-50 text-slate-700 border-slate-200/90 shadow-2xs outline-none cursor-pointer">
              {(Object.keys(PERIOD_LABEL) as CcPeriod[]).map((p) => <option key={p} value={p}>{PERIOD_LABEL[p]}</option>)}
            </select>
            <ExportCsvButton onExport={exportCsv} toast={triggerToast} />
            <button type="button" onClick={refresh} aria-label="Refresh" title="Refresh"
              className="group relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl active:scale-[0.985] transition-all font-semibold text-xs sm:text-sm border shadow-2xs cursor-pointer bg-white hover:bg-slate-50 text-slate-700 border-slate-200/90" data-allow-repeat>
              {loading || boardLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600" /> : <RefreshCw className="w-3.5 h-3.5 text-slate-600 group-hover:rotate-180 transition-transform duration-300" />}
              <span>Sync Review</span>
            </button>
          </div>
        </div>
        {loadError === 'SETUP' ? (
          <div className="py-6 text-center text-sm text-slate-600 mt-6 pt-6 border-t border-slate-200/90">
            <CreditCard className="w-6 h-6 mx-auto mb-2 text-slate-400" />
            The Credit Card tables are not set up in the database yet. Apply the migration <span className="font-mono text-xs">20261031_11_credit_card_review.sql</span>, then refresh.
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 mt-6 pt-6 border-t border-slate-200/90" aria-label="Credit Card statistics">
            <Kpi
              label="Waiting review"
              value={counts?.pending}
              sub={counts?.waitingDocs ? `Onboarded · ${counts.waitingDocs} waiting documents` : 'Onboarded · to confirm'}
              tone="amber"
              Icon={Clock}
              onClick={() => {
                if (viewMode === 'board') setHighlightCol((c) => (c === 'PENDING' ? null : 'PENDING'));
                else setReview('PENDING');
              }}
              active={viewMode === 'board' ? highlightCol === 'PENDING' : review === 'PENDING'}
            />
            <Kpi
              label="Confirmed"
              value={counts?.confirmed}
              sub="Checked by Head Office"
              tone="emerald"
              Icon={CheckCircle2}
              onClick={() => {
                if (viewMode === 'board') setHighlightCol((c) => (c === 'CONFIRMED' ? null : 'CONFIRMED'));
                else setReview('CONFIRMED');
              }}
              active={viewMode === 'board' ? highlightCol === 'CONFIRMED' : review === 'CONFIRMED'}
            />
            <Kpi
              label="Rejected"
              value={counts?.rejected}
              sub="Returned with a reason"
              tone="rose"
              Icon={XCircle}
              onClick={() => {
                if (viewMode === 'board') setHighlightCol((c) => (c === 'REJECTED' ? null : 'REJECTED'));
                else setReview('REJECTED');
              }}
              active={viewMode === 'board' ? highlightCol === 'REJECTED' : review === 'REJECTED'}
            />
            <Kpi
              label="Not onboarded"
              value={counts?.noReview}
              sub="Onboarding failed · view in Table"
              tone="slate"
              Icon={MinusCircle}
              onClick={() => {
                setHighlightCol(null);
                setReview('NO_REVIEW');
                changeViewMode('table');
              }}
              active={viewMode === 'table' && review === 'NO_REVIEW'}
            />
            <Kpi
              label="Cards onboarded"
              value={counts?.cards}
              sub={counts && (counts.primaryCards !== undefined || counts.suppCards !== undefined)
                ? `Confirmed · ${counts.primaryCards ?? 0} primary + ${counts.suppCards ?? 0} supp.`
                : 'Confirmed by Head Office · primary + supplementary'}
              tone="blue"
              Icon={Users}
              onClick={() => {
                if (viewMode === 'board') setHighlightCol((c) => (c === 'CONFIRMED' ? null : 'CONFIRMED'));
                else setReview('CONFIRMED');
              }}
              active={viewMode === 'board' ? highlightCol === 'CONFIRMED' : review === 'CONFIRMED'}
            />
          </div>
        )}
      </section>

      {loadError !== 'SETUP' && (<>
        <section className={REVIEW_FILTER_BAR_CLS} aria-label="Filters">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {viewMode === 'table' && (
              <div className={REVIEW_TAB_GROUP_CLS} role="tablist" aria-label="Review status">
                {REVIEW_TABS.map((t) => {
                  const active = review === t.v;
                  const n = tabCount(t.v);
                  const Icon = t.Icon;
                  return (
                    <button
                      key={t.label}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setReview(t.v)}
                      className={`relative h-[30px] px-2.5 rounded-full text-[11px] cursor-pointer transition-colors duration-150 inline-flex items-center gap-1.5 select-none whitespace-nowrap ${
                        active ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                      }`}
                    >
                      {active && (
                        <PillMotion
                          layoutId="cc-review-pill"
                          aria-hidden
                          className={CAPSULE_PILL_CLS}
                          transition={SPRING}
                        />
                      )}
                      <Icon
                        className={`w-3 h-3 shrink-0 relative z-10 transition-colors duration-150 ${t.accentColor}`}
                        aria-hidden
                      />
                      <span className="relative z-10 whitespace-nowrap">{t.label}</span>
                      {n !== undefined && (
                        <span
                          className={`font-figure tabular-nums text-[9.5px] px-1.5 py-[1px] rounded-full leading-tight relative z-10 transition-colors duration-150 ${
                            active
                              ? t.v === 'PENDING'
                                ? CAPSULE_COUNT_WARN_ACTIVE_CLS
                                : CAPSULE_COUNT_ACTIVE_CLS
                              : CAPSULE_COUNT_INACTIVE_CLS
                          }`}
                        >
                          {n.toLocaleString()}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              )}
              {isAdmin && (
                <div className="relative inline-flex items-center shrink-0">
                  <MapPin className="w-3.5 h-3.5 text-slate-500 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden />
                  <select
                    aria-label="Filter by region"
                    value={region}
                    onChange={(e) => {
                      const next = e.target.value as FieldScope;
                      setRegion(next);
                      setBranchId('');
                    }}
                    className={`${REVIEW_SELECT_CLS} !pl-7 ${
                      viewMode === 'board' ? 'w-[140px]' : 'max-w-[118px]'
                    } ${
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
                    aria-label="Branch"
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value)}
                    className={`${REVIEW_SELECT_CLS} ${
                      viewMode === 'board' ? 'w-[188px]' : 'max-w-[132px]'
                    } ${
                      branchId ? '!bg-sky-50/70 !text-[#155484] !border-[#155484]/35' : ''
                    }`}
                  >
                    <option value="">All branches</option>
                    {region !== 'REGIONAL' && <option value="100">100 · Head Office</option>}
                    {branchOptions.map((b) => <option key={b.id} value={b.id}>{b.id} · {b.name}</option>)}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" aria-hidden />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto sm:ml-auto">
              <div className={`relative ${viewMode === 'board' ? 'flex-1 sm:flex-none sm:w-[280px] lg:w-[320px]' : 'flex-1 sm:w-[220px] lg:w-[250px]'}`}>
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden />
                <input
                  aria-label="Search credit card entries"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search ID, customer…"
                  className={`${REVIEW_INPUT_CLS} ${query ? '!pr-7' : ''}`}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => { setQuery(''); setSearch(''); }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <ClearFiltersButton compact active={filtersActive} onClear={clearAll} />

              {/* Inline Selection Actions — Keeps table frame completely stable with 0px layout shift */}
              {isSuper && pick.sel.size > 0 && (
                <div
                  className="flex items-center gap-2.5 shrink-0 bg-rose-50/70 border border-rose-200/80 px-3 py-1 rounded-xl transition-all"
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
          </div>
          {masked && <p className="mt-2 text-[11px] text-slate-500">Account numbers are shown masked (last 4 digits). Head Office sees the full numbers.</p>}
        </section>
        <DeleteRecordsDialog open={delOpen} count={pick.sel.size} what="Credit Card entries" sample={Array.from(pick.sel.values())}
          note="Any review reply still waiting to be posted in the staff group is cancelled."
          busy={delBusy} onCancel={() => setDelOpen(false)}
          onConfirm={async (reason) => {
            setDelBusy(true);
            try {
              const res = await deletePhoneRecords('CC', Array.from(pick.sel.keys()), reason);
              pick.clear(); setDelOpen(false); setOpen(null); clearCcCache();
              triggerToast(`${res.deleted} Credit Card entr${res.deleted === 1 ? 'y' : 'ies'} deleted permanently`);
              refresh();
            } catch (err) {
              triggerToast(`Not deleted: ${err instanceof Error ? err.message : String(err)}`);
            } finally { setDelBusy(false); }
          }} />
        {viewMode === 'board' ? (
          <section className="space-y-3" aria-label="Credit Card Kanban board">
            {loadError && (
              <div className="rounded-2xl border border-rose-200 p-5 text-center text-sm text-rose-700 bg-rose-50/70">
                Could not load the Credit Card entries: {loadError}{' '}
                <button type="button" onClick={refresh} className="underline cursor-pointer">Try again</button>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 items-stretch">
              {BOARD_COLS.map((col) => {
                const colItems = boardColumnsData[col.id];
                const totalPages = Math.max(1, Math.ceil(colItems.length / BOARD_PAGE_SIZE));
                const safePage = Math.min(colPage[col.id] || 1, totalPages);
                const startIdx = (safePage - 1) * BOARD_PAGE_SIZE;
                const pageItems = colItems.slice(startIdx, startIdx + BOARD_PAGE_SIZE);
                const dragFrom = draggingEntry ? ccBoardCol(draggingEntry) : null;
                const acceptsDrop = isAdmin && canBoardDrop(dragFrom, col.id);
                const isOver = dragOverCol === col.id && acceptsDrop;
                const isHighlighted = highlightCol === col.id;
                const ColIcon = col.Icon;

                return (
                  <div
                    key={col.id}
                    onDragOver={(e) => {
                      if (!acceptsDrop) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverCol !== col.id) setDragOverCol(col.id);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        if (dragOverCol === col.id) setDragOverCol(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverCol(null);
                      if (!acceptsDrop || !draggingEntry || col.id === 'PENDING') return;
                      setPendingDrop({ entry: draggingEntry, target: col.id });
                      setDraggingEntry(null);
                    }}
                    className={`rounded-2xl border p-3 transition-all duration-150 flex flex-col min-h-[520px] ${
                      isOver
                        ? `${col.dropCls} border-dashed ring-2 ring-[#002F4A]/15 shadow-sm`
                        : acceptsDrop
                          ? 'bg-slate-50/90 border-dashed border-slate-300'
                          : isHighlighted
                            ? 'bg-slate-50/80 border-[#002F4A] ring-2 ring-sky-100'
                            : 'bg-slate-50/80 border-slate-200/90'
                    }`}
                  >
                    {/* Column Header */}
                    <div
                      className={`sticky top-[4.5rem] z-10 -mx-3 -mt-3 px-4 pt-3 pb-2.5 mb-2.5 rounded-t-2xl border-b border-slate-200/80 flex items-center justify-between gap-2 shrink-0 backdrop-blur-xs ${
                        isOver ? 'bg-white/75' : 'bg-slate-50/95'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${col.dotCls}`} aria-hidden />
                        <ColIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden />
                        <h3 className="text-xs font-bold text-slate-800 truncate">{col.label}</h3>
                      </div>
                      <span className={`text-[10.5px] font-bold font-figure tabular-nums px-2 py-0.5 rounded-full border ${col.badgeCls}`}>
                        {colItems.length}
                      </span>
                    </div>

                    {/* Column Body */}
                    <div className="space-y-2.5 flex-1">
                      {boardRows === null && !loadError ? (
                        [0, 1, 2].map((s) => (
                          <div key={s} className="rounded-xl border border-slate-200/80 bg-white p-3 space-y-2">
                            <div className="skeleton h-3.5 w-2/3 rounded" />
                            <div className="skeleton h-3 w-1/2 rounded" />
                          </div>
                        ))
                      ) : colItems.length === 0 ? (
                        <div className={`rounded-xl border border-dashed px-3 py-8 text-center text-xs ${
                          isOver ? 'border-[#002F4A]/40 text-[#002F4A] font-semibold bg-white/70' : 'border-slate-200 text-slate-400'
                        }`}>
                          {isOver ? `Drop to move to ${col.label}` : col.emptyText}
                        </div>
                      ) : (
                        pageItems.map((e) => (
                          <CcBoardCard
                            key={e.id}
                            e={e}
                            colId={col.id}
                            expanded={detailEntryId === e.id}
                            onToggle={() => setDetailEntryId((cur) => (cur === e.id ? null : e.id))}
                            canReview={isAdmin}
                            isDragging={draggingEntry?.id === e.id}
                            onDragStartCard={() => setDraggingEntry(e)}
                            onDragEndCard={() => {
                              setDraggingEntry(null);
                              setDragOverCol(null);
                            }}
                            onReviewed={onReviewed}
                            onEdit={isAdmin ? () => setEditing(e) : undefined}
                            toast={triggerToast}
                          />
                        ))
                      )}
                    </div>

                    {/* Per-column pagination (10 cards per page) */}
                    {totalPages > 1 && (
                      <div className="mt-3 pt-2.5 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px] text-slate-500 shrink-0">
                        <span className="font-figure tabular-nums">
                          {startIdx + 1}–{Math.min(startIdx + BOARD_PAGE_SIZE, colItems.length)} of {colItems.length}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={safePage <= 1}
                            onClick={() => setColPage((prev) => ({ ...prev, [col.id]: Math.max(1, safePage - 1) }))}
                            aria-label={`Previous ${col.label} page`}
                            className="btn-tactile p-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer disabled:cursor-default"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-figure tabular-nums min-w-[36px] text-center font-semibold text-slate-700">
                            {safePage} / {totalPages}
                          </span>
                          <button
                            type="button"
                            disabled={safePage >= totalPages}
                            onClick={() => setColPage((prev) => ({ ...prev, [col.id]: Math.min(totalPages, safePage + 1) }))}
                            aria-label={`Next ${col.label} page`}
                            className="btn-tactile p-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer disabled:cursor-default"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ) : (
        <section className="fr-table-frame bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-x-auto overflow-y-hidden" aria-label="Credit Card entries">
          <div className="min-w-[1080px]">
            <div className={`${GRID} glass-table-thead navy-header-bar bg-[#002F4A] text-white text-[11px] font-bold uppercase tracking-wider px-4 py-2`} role="row">
              {(() => {
                const headerItems = isSuper && (rows || []).length > 0 ? (rows || []).map((x) => ({ id: x.id, rec: x.recordId })) : [];
                const allHeader = headerItems.length > 0 && headerItems.every((i) => pick.sel.has(i.id));
                const toggleHeader = () => pick.setMany(headerItems, !allHeader);
                return (
                  <NoCell
                    header
                    pad="wide"
                    className="font-bold"
                    box={headerItems.length > 0 && <SelectBox light checked={allHeader} onChange={toggleHeader} label={allHeader ? 'Unselect this page' : 'Select this page'} />}
                    onBoxClick={headerItems.length > 0 ? toggleHeader : undefined}
                  >
                    No.
                  </NoCell>
                );
              })()}
              <span>Date Sent</span>
              <span>Customer / Request</span>
              <span className="text-right">Limit</span>
              <span className="text-center">Cards</span>
              <span>Staff / Branch</span>
              <span className="pl-1">Review</span>
              <span />
            </div>
            {loadError && (
              <div className="p-6 text-center text-sm text-rose-700 bg-rose-50/60">
                Could not load the Credit Card entries: {loadError}{' '}
                <button type="button" onClick={() => { load(true); loadCounts(true); }} className="underline cursor-pointer">Try again</button>
              </div>
            )}
            {rows === null && !loadError && (
              <div aria-busy="true" aria-label="Loading">
                {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-[60px] border-b border-slate-100 px-4 flex items-center"><div className="skeleton h-3.5 rounded w-2/3" /></div>)}
              </div>
            )}
            {rows && rows.length === 0 && !loadError && (
              <div className="p-10 text-center text-sm font-semibold text-slate-500">
                {review === 'PENDING' ? 'Nothing is waiting for review.' : 'No Credit Card entries match the current filters.'}
              </div>
            )}
            <div data-page-content className={`divide-y divide-slate-200/90 silk-rows table-quiet-body ${(loading && rows) || query !== deferredQuery ? 'is-loading' : ''}`}>
              {(rows || []).slice(0, pg.drawEnd - pg.start).map((e, i) => (
                <CcRow key={e.id} e={e} no={pg.start + i + 1} open={open === e.id} onToggle={() => setOpen((o) => (o === e.id ? null : e.id))}
                  canReview={isAdmin} onReviewed={onReviewed} toast={triggerToast}
                  checked={pick.sel.has(e.id)} onCheck={isSuper ? () => pick.toggle(e.id, e.recordId) : undefined} onEdit={isAdmin ? () => setEditing(e) : undefined} />
              ))}
            </div>
          </div>
          <Pager pg={pg} label="entries" />
        </section>
        )}
      </>)}
      {pendingDrop && (
        <CcDropConfirmModal
          entry={pendingDrop.entry}
          target={pendingDrop.target}
          onClose={() => setPendingDrop(null)}
          onReviewed={onReviewed}
          toast={triggerToast}
        />
      )}
      {editing && (
        <PhoneRecordEditDialog open={!!editing} source="CC" rowId={editing.id} title={`Edit ${editing.recordId}`}
          sub={`Credit Card · ${editing.requestType} · ${editing.staffName || editing.staffId}`}
          fields={ccEditFields(editing)}
          note="Saved in the portal at once, and written to the same rows of the Merchant Visit Google Sheet (Credit Card tab) within a few minutes. The review decision does not change."
          onClose={() => setEditing(null)} onSaved={() => { clearCcCache(); refresh(); }} triggerToast={triggerToast} />
      )}
    </div>
  );
};

/* (7 Nov 2026) Edit: the customer's details and each supplementary card (cards are corrected, not added or removed). */
export function ccEditFields(e: CcEntry): EditField[] {
  const suppOnly = e.requestType === 'Add Supplementary Only';
  const out: EditField[] = [];
  if (!suppOnly) out.push({ key: 'card_status', label: 'Card status', value: e.cardStatus, options: ['Onboarded Successfully', 'Onboarding Failed'], section: 'Customer' });
  if (!suppOnly && e.cardStatus === 'Onboarding Failed') out.push({ key: 'fail_reason', label: 'Onboarding failure reason', value: e.failReason, section: 'Customer' });
  out.push(
    { key: 'full_name', label: suppOnly ? 'Primary cardholder name' : 'Full name', value: e.fullName, section: 'Customer' },
    { key: 'contact', label: 'Contact number', value: e.contact, numeric: true, section: 'Customer' },
    { key: 'marital', label: 'Status of marriage', value: e.marital, options: ['', 'Single', 'Married', 'Divorced', 'Widowed'], section: 'Customer' },
    { key: 'primary_acc', label: 'Account number', value: e.primaryAcc, numeric: true, section: 'Customer' },
    { key: 'mid_or_acc', label: 'MID or Acc Number', value: e.midOrAcc, numeric: true, section: 'Customer' },
  );
  if (!suppOnly) out.push(
    { key: 'limit_usd', label: 'Limit (USD)', value: e.limitUsd, numeric: true, section: 'Customer' },
    { key: 'repayment', label: 'Repayment', value: e.repayment, options: ['', 'Full Payment 100%', 'Minimum Payment 20%'], section: 'Customer' },
    { key: 'email', label: 'Email', value: e.email, section: 'Customer' },
  );
  e.supplementary.forEach((c, i) => out.push(
    { key: `supp.${i}.full_name`, label: 'Full name', value: c.full_name, section: `Supplementary card ${i + 1}` },
    { key: `supp.${i}.marital`, label: 'Status of marriage', value: c.marital, options: ['', 'Single', 'Married', 'Divorced', 'Widowed'], section: `Supplementary card ${i + 1}` },
    { key: `supp.${i}.account`, label: 'Account number', value: c.account, numeric: true, section: `Supplementary card ${i + 1}` },
    { key: `supp.${i}.email`, label: 'Email', value: c.email, section: `Supplementary card ${i + 1}` },
  ));
  out.push({ key: 'remarks', label: 'Remarks', value: e.remarks, multiline: true, section: 'Remarks' });
  return out;
}

const TONES = {
  amber: 'bg-amber-50 text-amber-600 border-amber-100', emerald: 'bg-emerald-50 text-emerald-600 border-emerald-100',
  rose: 'bg-rose-50 text-rose-600 border-rose-100', slate: 'bg-slate-50 text-slate-500 border-slate-200', blue: 'bg-sky-50 text-sky-600 border-sky-100',
} as const;
const Kpi: React.FC<{ label: string; value?: number; sub: string; tone: keyof typeof TONES; Icon: React.ElementType; onClick: () => void; active: boolean }> = ({ label, value, sub, tone, Icon, onClick, active }) => (
  <button type="button" onClick={onClick} aria-pressed={active}
    className={`text-left p-4 rounded-2xl border bg-white shadow-2xs transition-all cursor-pointer hover:border-slate-300 hover:shadow-md hover:-translate-y-0.5 ${active ? 'border-[#002F4A] ring-2 ring-sky-100' : 'border-slate-200/90'}`}>
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider truncate">{label}</span>
      <span className={`w-9 h-9 rounded-xl flex items-center justify-center border ${TONES[tone]}`}><Icon className="w-4.5 h-4.5" aria-hidden /></span>
    </div>
    <div className="font-figure text-3xl font-bold tabular-nums text-slate-700 my-2">{value === undefined ? '—' : value.toLocaleString()}</div>
    <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 truncate" title={sub}>{sub}</div>
  </button>
);

const StatusChip: React.FC<{ s: CcReview; doc?: CcEntry['docStatus'] }> = ({ s, doc }) => {
  if (s === 'PENDING' && doc === 'WAITING') return <span className="chip chip-sky inline-flex items-center gap-1"><Inbox className="w-3 h-3" aria-hidden />Waiting documents</span>;   // (11 Nov 2026)
  const u = STATUS_UI[s];
  return <span className={`${u.cls} inline-flex items-center gap-1`}><u.Icon className="w-3 h-3" aria-hidden />{u.label}</span>;
};

const Field: React.FC<{ k: string; v: React.ReactNode; mono?: boolean }> = ({ k, v, mono }) => (
  <div className="min-w-0">
    <div className="text-[11px] uppercase tracking-wider text-slate-500">{k}</div>
    <div className={`text-[13px] text-slate-900 break-words ${mono ? 'font-mono' : ''}`}>{v === null || v === undefined || v === '' ? '—' : v}</div>
  </div>
);

const CardCountCell: React.FC<{
  cards: number;
  isRejected?: boolean;
}> = ({ cards, isRejected }) => {
  if (cards <= 0) {
    return <span className="text-slate-300 font-mono text-xs select-none">—</span>;
  }

  return (
    <div className={`inline-flex items-center justify-center ${isRejected ? 'opacity-50' : ''}`}>
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100/90 border border-slate-200/80 text-slate-600 text-xs tabular-nums font-normal">
        <CreditCard className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden />
        <span>{cards} {cards === 1 ? 'card' : 'cards'}</span>
      </span>
    </div>
  );
};

const CcRow = memo(function CcRow({ e, no, open, onToggle, canReview, onReviewed, toast, checked, onCheck, onEdit }: {
  e: CcEntry; no: number; open: boolean; onToggle: () => void; canReview: boolean;
  onReviewed: (recordId: string, next: Partial<CcEntry>) => void; toast: (m: string) => void; checked?: boolean; onCheck?: () => void; onEdit?: () => void;
}) {
  const supp = e.requestType === 'Add Supplementary Only';
  const cards = (supp ? 0 : e.cardStatus === 'Onboarded Successfully' ? 1 : 0) + e.supplementary.length;
  const [mode, setMode] = useState<'none' | 'reject' | 'change'>('none');
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const act = async (action: 'CONFIRM' | 'REJECT', noteText: string = note) => {
    const finalReason = action === 'REJECT' ? (reason === 'Other' ? other.trim() : reason) : '';
    if (action === 'REJECT' && !finalReason) { toast('Choose or write the reason for rejecting.'); return; }
    setBusy(true);
    try {
      const r = await reviewCc(e.recordId, action, finalReason, noteText.trim());
      const was = e.reviewStatus === 'CONFIRMED' || e.reviewStatus === 'REJECTED' ? e.reviewStatus : null;
      const now = action === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED';
      onReviewed(e.recordId, { reviewStatus: now, reviewReason: finalReason || null, reviewNote: noteText.trim() || null,
        reviewedBy: r.reviewedBy, reviewedAt: r.reviewedAt, notifyState: 'PENDING',
        reviewHistory: [...e.reviewHistory, { at: r.reviewedAt, action: now, by: r.reviewedBy, reason: finalReason || undefined, note: noteText.trim() || undefined, was: was || undefined }] });
      toast(`${e.recordId} ${was ? `changed to ${now.toLowerCase()} (was ${was.toLowerCase()})` : now.toLowerCase()} · the reply is being posted in the staff group.`);
      setMode('none');
    } catch (err) {
      toast(`Not saved: ${err instanceof Error ? err.message : String(err)}`);
    } finally { setBusy(false); }
  };

  // (11 Nov 2026) Well Received: waiting for the documents at Head Office · Follow Up: a reminder to the staff member
  const docs = async (action: 'WELL_RECEIVED' | 'FOLLOW_UP') => {
    setBusy(true);
    try {
      const r = await docsCc(e.recordId, action, note.trim());
      onReviewed(e.recordId, { docStatus: r.docStatus, docSince: r.docSince, docFollowups: r.docFollowups, docLastFollowup: r.docLastFollowup, notifyState: 'PENDING',
        reviewHistory: [...e.reviewHistory, { at: r.at, action, by: r.by, note: note.trim() || undefined }] });
      toast(`${e.recordId} ${action === 'WELL_RECEIVED' ? 'well received · waiting for the documents' : `followed up (${r.docFollowups})`} · the reply is being posted in the staff group.`);
      setNote('');
    } catch (err) {
      toast(`Not saved: ${err instanceof Error ? err.message : String(err)}`);
    } finally { setBusy(false); }
  };
  const followSoon = !!e.docLastFollowup && Date.now() - new Date(e.docLastFollowup).getTime() < 10 * 60 * 1000;

  return (
    <div className={checked ? "bg-sky-50/80" : "hover:bg-slate-50/70"}>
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
        className={`${GRID} w-full text-left px-4 py-3 text-[13px] text-slate-700 cursor-pointer select-none transition-colors duration-150`}
      >
        <NoCell className="text-slate-500" pad="wide" onBoxClick={onCheck} box={onCheck && <SelectBox checked={!!checked} onChange={onCheck} label={`Select ${e.recordId}`} />}>{no}</NoCell>
        <span className="leading-tight min-w-0">
          <span className="block tabular-nums font-medium text-slate-800">{fmt(e.submittedAt)}</span>
          <CopyableRecordId id={e.recordId} onCopied={(id) => toast(`Copied Record ID: ${id}`)} />
        </span>
        <span className="leading-tight min-w-0 pr-2">
          <span className="block text-slate-800 font-medium truncate uppercase">{e.fullName || '—'}</span>
          <span className="block text-[11px] text-slate-500 truncate mt-0.5">
            {supp ? `Add supplementary · ${e.supplementary.length} card(s)` : e.cardStatus === 'Onboarding Failed' ? `Onboarding failed${e.failReason ? ' · ' + e.failReason : ''}` : `New card${e.supplementary.length ? ` + ${e.supplementary.length} supplementary` : ''}`}
          </span>
        </span>
        <span className="text-right tabular-nums font-medium text-slate-800 text-[13px]">
          {supp ? (
            <span className="text-slate-300 font-mono select-none">—</span>
          ) : e.limitUsd ? (
            usd(e.limitUsd)
          ) : (
            <span className="text-slate-300 font-mono select-none">—</span>
          )}
        </span>
        <span className="text-center">
          <CardCountCell
            cards={cards}
            isRejected={e.reviewStatus === 'REJECTED'}
          />
        </span>
        <span className="leading-tight min-w-0 pr-2">
          <span className="block truncate font-medium text-slate-800">
            {e.staffName || '—'}{e.staffId ? ` (${e.staffId})` : ''}
          </span>
          <span className="block text-[11px] text-slate-500 truncate mt-0.5">
            {e.branchText ? `${e.branchText}${e.branchId ? ` · ${e.branchId}` : ''}` : (e.branchId || '')}
          </span>
        </span>
        <span className="leading-tight pl-1">
          <StatusChip s={e.reviewStatus} doc={e.docStatus} />
          {e.editedAt && (
            <span className="block text-[10.5px] text-slate-400 mt-1">
              edited {fmt(e.editedAt)}
            </span>
          )}
        </span>
        <div className="flex items-center justify-center">
          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${open ? 'rotate-180 text-slate-600' : ''}`} aria-hidden />
        </div>
      </div>

      <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="cc-details"
          variants={ACCORDION_EXPAND_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          className="px-4 pb-4 pt-1 bg-slate-50/60 border-t border-slate-100"
        >
          {onEdit && (
            <div className="flex justify-end pt-2 -mb-1">
              <button type="button" onClick={onEdit} data-testid="edit-record"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shadow-2xs">
                <PencilLine className="w-3.5 h-3.5" aria-hidden="true" />Edit details
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3 py-3">
            <Field k="Record ID" v={<CopyableRecordId id={e.recordId} onCopied={(id) => toast(`Copied Record ID: ${id}`)} variant="badge" />} />
            <Field k="Request type" v={e.requestType} />
            {!supp && <Field k="Card status" v={e.cardStatus} />}
            {e.failReason && <Field k="Failure reason" v={e.failReason} />}
            <Field k={supp ? 'Primary cardholder' : 'Full name'} v={e.fullName ? <span className="uppercase">{e.fullName}</span> : null} />
            {!supp && <Field k="Contact number" v={e.contact} mono />}
            {!supp && <Field k="Status of marriage" v={e.marital} />}
            <Field k={supp ? 'Primary account number' : 'Settlement account'} v={e.primaryAcc} mono />
            {e.midOrAcc && <Field k="MID or account number" v={e.midOrAcc} mono />}
            {!supp && <Field k="Limit offer" v={usd(e.limitUsd)} />}
            {!supp && <Field k="Repayment" v={e.repayment} />}
            {e.email && <Field k="Email" v={e.email} />}
            <Field k="Cards" v={cards} />
            <Field k="Photos" v={e.photoCount ? `${e.photoCount} (in the Telegram group)` : 'None'} />
          </div>
          {e.supplementary.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden mb-3">
              <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">Supplementary cards</div>
              <table className="w-full text-[12px]">
                <thead><tr className="text-left text-slate-500"><th className="px-3 py-1.5 font-medium">#</th><th className="px-3 py-1.5 font-medium">Full name</th><th className="px-3 py-1.5 font-medium">Status of marriage</th><th className="px-3 py-1.5 font-medium">Account number</th><th className="px-3 py-1.5 font-medium">Email</th></tr></thead>
                <tbody>
                  {e.supplementary.map((s, i) => (
                    <tr key={i} className="border-t border-slate-100"><td className="px-3 py-1.5">{i + 1}</td><td className="px-3 py-1.5 uppercase">{s.full_name || '—'}</td><td className="px-3 py-1.5">{s.marital || '—'}</td><td className="px-3 py-1.5 font-mono">{s.account || '—'}</td><td className="px-3 py-1.5">{s.email || '—'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {e.remarks && <div className="text-[13px] text-slate-700 mb-3"><span className="text-[11px] uppercase tracking-wider text-slate-500 block">Remarks</span>{e.remarks}</div>}

          {e.reviewStatus !== 'PENDING' && e.reviewStatus !== 'NO_REVIEW' && (
            <div className={`rounded-xl border px-3 py-2 text-[13px] mb-3 ${e.reviewStatus === 'CONFIRMED' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
              <strong>{e.reviewStatus === 'CONFIRMED' ? 'Confirmed' : 'Rejected'}</strong> by {e.reviewedBy || '—'} · {fmt(e.reviewedAt)}
              {e.reviewReason && <> · Reason: {e.reviewReason}</>}{e.reviewNote && <> · Note: {e.reviewNote}</>}
              <span className="block text-[11px] opacity-80 mt-0.5">
                Telegram reply: {e.notifyState === 'SENT' ? `posted ${fmt(e.notifiedAt)}` : e.notifyState === 'FAILED' ? 'could not be posted (tried 5 times)' : 'being posted…'}
              </span>
            </div>
          )}
          {e.reviewStatus === 'PENDING' && e.docStatus === 'WAITING' && (
            <div className="rounded-xl border px-3 py-2 text-[13px] mb-3 bg-sky-50 border-sky-200 text-sky-900">
              <strong>Well received</strong> {fmt(e.docSince)} · waiting for the documents at Head Office
              {e.docFollowups > 0 && <> · followed up {e.docFollowups}× (last {fmt(e.docLastFollowup)})</>}
              <span className="block text-[11px] opacity-80 mt-0.5">Confirm once the documents have arrived and are in order.</span>
            </div>
          )}
          {e.reviewHistory.length > 1 && (
            <div className="text-[12px] text-slate-600 mb-3">
              History: {e.reviewHistory.map((h) => `${h.action === 'RESUBMITTED' ? 'corrected by staff' : h.action === 'WELL_RECEIVED' ? 'well received' : h.action === 'FOLLOW_UP' ? 'followed up' : h.action.toLowerCase()}${h.reason ? ` (${h.reason})` : ''}${h.by && h.action !== 'RESUBMITTED' ? ` by ${h.by}` : ''} ${fmt(h.at)}`).join(' → ')}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {safeHref(e.telegramLink) && (
              <a href={safeHref(e.telegramLink)} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
                <ExternalLink className="w-3.5 h-3.5" aria-hidden />Open group post
              </a>
            )}
            {canReview && e.reviewStatus === 'PENDING' && mode === 'none' && !e.docStatus && (
              <button type="button" disabled={busy} onClick={() => docs('WELL_RECEIVED')} className="btn btn-secondary"
                title="Acknowledge the onboarding; Head Office now waits for the staff member to bring the documents">
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Inbox className="w-3.5 h-3.5" />}Well Received
              </button>
            )}
            {canReview && e.reviewStatus === 'PENDING' && mode === 'none' && e.docStatus === 'WAITING' && (
              <button type="button" disabled={busy || followSoon} onClick={() => docs('FOLLOW_UP')} className="btn btn-secondary"
                title={followSoon ? 'A follow-up was sent less than 10 minutes ago' : 'Remind the staff member in the group to bring the documents'}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellRing className="w-3.5 h-3.5" />}Follow Up{e.docFollowups ? ` (${e.docFollowups})` : ''}
              </button>
            )}
            {canReview && e.reviewStatus === 'PENDING' && mode === 'none' && (<>
              <button type="button" disabled={busy} onClick={() => act('CONFIRM')}
                className="btn btn-primary">
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}Confirm
              </button>
              <button type="button" disabled={busy} onClick={() => setMode('reject')}
                className="btn btn-danger">
                <XCircle className="w-3.5 h-3.5" />Reject…
              </button>
            </>)}
            {canReview && (e.reviewStatus === 'CONFIRMED' || e.reviewStatus === 'REJECTED') && mode === 'none' && (
              <button type="button" onClick={() => { setMode('change'); setReason(e.reviewReason && CC_REJECT_REASONS.includes(e.reviewReason) ? e.reviewReason : e.reviewReason ? 'Other' : ''); setOther(e.reviewReason && !CC_REJECT_REASONS.includes(e.reviewReason) ? e.reviewReason : ''); setNote(e.reviewNote || ''); }}
                className="btn btn-secondary">
                <Pencil className="w-3.5 h-3.5" />Change decision
              </button>
            )}
          </div>

          {canReview && mode === 'change' && (
            <div className="mt-3 rounded-xl border border-slate-300 bg-white p-3" aria-label="Change decision">
              <div className="text-[12px] font-semibold text-slate-800 mb-2">
                Change the decision (now {e.reviewStatus === 'CONFIRMED' ? 'Confirmed' : 'Rejected'}). The new decision is posted under the entry in the staff group.
              </div>
              {e.reviewStatus === 'REJECTED' && (
                <button type="button" disabled={busy} onClick={() => act('CONFIRM', '')}
                  className="mb-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60">
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}Change to Confirmed
                </button>
              )}
              <div className="text-[12px] text-slate-600 mb-1.5">{e.reviewStatus === 'REJECTED' ? 'Or keep it rejected with another reason / note:' : 'Reject instead – reason (shown in the staff group):'}</div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {CC_REJECT_REASONS.map((r) => (
                  <button key={r} type="button" onClick={() => setReason(r)} aria-pressed={reason === r} data-allow-repeat
                    className={`px-2.5 py-1 rounded-lg border text-[12px] cursor-pointer ${reason === r ? 'bg-rose-600 text-white border-rose-600' : 'bg-white border-slate-200 hover:bg-slate-50'}`}>{r}</button>
                ))}
              </div>
              {reason === 'Other' && (
                <input aria-label="Other reason" value={other} onChange={(ev) => setOther(ev.target.value)} maxLength={200} placeholder="Write the reason"
                  className="w-full mb-2 px-3 py-2 text-xs rounded-lg border border-slate-200" />
              )}
              <textarea aria-label="Note to staff" value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={500} rows={2}
                placeholder="Optional note to the staff member" className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200" />
              <div className="flex items-center gap-2 mt-2">
                <button type="button" disabled={busy || !(reason === 'Other' ? other.trim() : reason)} onClick={() => act('REJECT')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50">
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}{e.reviewStatus === 'REJECTED' ? 'Update rejection & reply in group' : 'Change to Rejected & reply in group'}
                </button>
                <button type="button" onClick={() => setMode('none')} className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs cursor-pointer">Cancel</button>
              </div>
            </div>
          )}

          {canReview && e.reviewStatus === 'PENDING' && mode === 'reject' && (
            <div className="mt-3 rounded-xl border border-rose-200 bg-white p-3" aria-label="Reject entry">
              <div className="text-[12px] font-semibold text-rose-800 mb-2">Reason for rejecting (shown in the staff group)</div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {CC_REJECT_REASONS.map((r) => (
                  <button key={r} type="button" onClick={() => setReason(r)} aria-pressed={reason === r} data-allow-repeat
                    className={`px-2.5 py-1 rounded-lg border text-[12px] cursor-pointer ${reason === r ? 'bg-rose-600 text-white border-rose-600' : 'bg-white border-slate-200 hover:bg-slate-50'}`}>{r}</button>
                ))}
              </div>
              {reason === 'Other' && (
                <input aria-label="Other reason" value={other} onChange={(ev) => setOther(ev.target.value)} maxLength={200} placeholder="Write the reason"
                  className="w-full mb-2 px-3 py-2 text-xs rounded-lg border border-slate-200" />
              )}
              <textarea aria-label="Note to staff" value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={500} rows={2}
                placeholder="Optional note to the staff member, e.g. what to do next" className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200" />
              <div className="flex items-center gap-2 mt-2">
                <button type="button" disabled={busy || !(reason === 'Other' ? other.trim() : reason)} onClick={() => act('REJECT')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50">
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}Reject &amp; reply in group
                </button>
                <button type="button" onClick={() => setMode('none')} className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs cursor-pointer">Cancel</button>
              </div>
            </div>
          )}
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
});

const CcDropConfirmModal: React.FC<{
  entry: CcEntry;
  target: Exclude<BoardCol, 'PENDING'>;
  onClose: () => void;
  onReviewed: (recordId: string, next: Partial<CcEntry>) => void;
  toast: (m: string) => void;
}> = ({ entry, target, onClose, onReviewed, toast }) => {
  const [reason, setReason] = useState(
    entry.reviewReason && CC_REJECT_REASONS.includes(entry.reviewReason) ? entry.reviewReason : CC_REJECT_REASONS[0]
  );
  const [other, setOther] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const supp = entry.requestType === 'Add Supplementary Only';
  const cards = (supp ? 0 : entry.cardStatus === 'Onboarded Successfully' ? 1 : 0) + entry.supplementary.length;
  const isChange = entry.reviewStatus === 'CONFIRMED' || entry.reviewStatus === 'REJECTED';

  const commit = async () => {
    setBusy(true);
    try {
      if (target === 'WAITING_DOCS') {
        const r = await docsCc(entry.recordId, 'WELL_RECEIVED', note.trim());
        onReviewed(entry.recordId, {
          docStatus: r.docStatus,
          docSince: r.docSince,
          docFollowups: r.docFollowups,
          docLastFollowup: r.docLastFollowup,
          notifyState: 'PENDING',
          reviewHistory: [...entry.reviewHistory, { at: r.at, action: 'WELL_RECEIVED', by: r.by, note: note.trim() || undefined }],
        });
        toast(`${entry.recordId} well received · waiting for documents · reply is being posted in the staff group.`);
        onClose();
        return;
      }

      const action = target === 'CONFIRMED' ? 'CONFIRM' : 'REJECT';
      const finalReason = action === 'REJECT' ? (reason === 'Other' ? other.trim() : reason) : '';
      if (action === 'REJECT' && !finalReason) {
        toast('Choose or write the reason for rejecting.');
        setBusy(false);
        return;
      }
      const r = await reviewCc(entry.recordId, action, finalReason, note.trim());
      const was = isChange ? entry.reviewStatus : null;
      onReviewed(entry.recordId, {
        reviewStatus: target,
        reviewReason: finalReason || null,
        reviewNote: note.trim() || null,
        reviewedBy: r.reviewedBy,
        reviewedAt: r.reviewedAt,
        notifyState: 'PENDING',
        reviewHistory: [
          ...entry.reviewHistory,
          { at: r.reviewedAt, action: target, by: r.reviewedBy, reason: finalReason || undefined, note: note.trim() || undefined, was: was || undefined },
        ],
      });
      toast(`${entry.recordId} ${was ? `changed to ${target.toLowerCase()} (was ${was.toLowerCase()})` : target.toLowerCase()} · the reply is being posted in the staff group.`);
      onClose();
    } catch (err) {
      toast(`Not saved: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm Credit Card status change"
      onClick={(ev) => { if (ev.target === ev.currentTarget && !busy) onClose(); }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            {target === 'CONFIRMED'
              ? (isChange ? 'Change Decision to Confirmed' : 'Confirm Credit Card Application')
              : target === 'REJECTED'
                ? (isChange ? 'Change Decision to Rejected' : 'Reject Credit Card Application')
                : 'Mark Well Received (Waiting Documents)'}
          </h3>
          <button type="button" disabled={busy} onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-slate-600">
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-slate-900 uppercase truncate">{entry.fullName || '—'}</div>
              <div className="font-mono text-[11px] text-slate-500">{entry.recordId}</div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-bold text-[#002F4A]">{supp ? 'Supplementary' : usd(entry.limitUsd)}</div>
              <div className="text-[11px] text-slate-500">{cards} {cards === 1 ? 'card' : 'cards'}</div>
            </div>
          </div>

          {target === 'REJECTED' && (
            <div className="space-y-2">
              <div className="font-semibold text-slate-800">Reason for rejecting (shown in the staff group)</div>
              <div className="flex flex-wrap gap-1.5">
                {CC_REJECT_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReason(r)}
                    aria-pressed={reason === r}
                    className={`px-2.5 py-1 rounded-lg border text-[11.5px] font-medium cursor-pointer transition-colors ${
                      reason === r ? 'bg-rose-600 text-white border-rose-600' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              {reason === 'Other' && (
                <input
                  aria-label="Other rejection reason"
                  value={other}
                  onChange={(ev) => setOther(ev.target.value)}
                  maxLength={200}
                  placeholder="Write the rejection reason…"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 outline-none focus:border-[#002F4A]"
                />
              )}
            </div>
          )}

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Note to staff <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              value={note}
              onChange={(ev) => setNote(ev.target.value)}
              maxLength={500}
              rows={2}
              placeholder={
                target === 'WAITING_DOCS'
                  ? 'e.g. Please submit physical NID / income proof to Head Office'
                  : 'Optional note posted under the staff group message'
              }
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 outline-none focus:border-[#002F4A]"
            />
          </div>

          <p className="text-[11px] text-slate-500">
            The portal will save the decision, refresh KPI counts, and post a Telegram reply under the staff post.
          </p>
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || (target === 'REJECTED' && !(reason === 'Other' ? other.trim() : reason))}
            onClick={commit}
            className={`px-4 py-1.5 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-2xs ${
              target === 'CONFIRMED'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : target === 'REJECTED'
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-sky-600 hover:bg-sky-700'
            }`}
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : target === 'CONFIRMED' ? <CheckCircle2 className="w-3.5 h-3.5" /> : target === 'REJECTED' ? <Send className="w-3.5 h-3.5" /> : <Inbox className="w-3.5 h-3.5" />}
            <span>
              {target === 'CONFIRMED'
                ? 'Confirm & Reply'
                : target === 'REJECTED'
                  ? 'Reject & Reply'
                  : 'Mark Waiting Docs'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

const CcBoardCard = memo(function CcBoardCard({
  e,
  colId,
  expanded,
  onToggle,
  canReview,
  isDragging,
  onDragStartCard,
  onDragEndCard,
  onReviewed,
  onEdit,
  toast,
}: {
  e: CcEntry;
  colId: BoardCol;
  expanded: boolean;
  onToggle: () => void;
  canReview: boolean;
  isDragging: boolean;
  onDragStartCard: () => void;
  onDragEndCard: () => void;
  onReviewed: (recordId: string, next: Partial<CcEntry>) => void;
  onEdit?: () => void;
  toast: (m: string) => void;
}) {
  const supp = e.requestType === 'Add Supplementary Only';
  const cards = (supp ? 0 : e.cardStatus === 'Onboarded Successfully' ? 1 : 0) + e.supplementary.length;
  const [busy, setBusy] = useState(false);
  const followSoon = !!e.docLastFollowup && Date.now() - new Date(e.docLastFollowup).getTime() < 10 * 60 * 1000;

  const sendFollowUp = async () => {
    setBusy(true);
    try {
      const r = await docsCc(e.recordId, 'FOLLOW_UP', '');
      onReviewed(e.recordId, {
        docStatus: r.docStatus,
        docSince: r.docSince,
        docFollowups: r.docFollowups,
        docLastFollowup: r.docLastFollowup,
        notifyState: 'PENDING',
        reviewHistory: [...e.reviewHistory, { at: r.at, action: 'FOLLOW_UP', by: r.by }],
      });
      toast(`${e.recordId} followed up (${r.docFollowups}) · reminder is being posted in the staff group.`);
    } catch (err) {
      toast(`Not saved: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div layout transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
      <div
        draggable={canReview && !expanded}
        onDragStart={(ev) => {
          if (!canReview || expanded) {
            ev.preventDefault();
            return;
          }
          onDragStartCard();
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', e.recordId);
        }}
        onDragEnd={onDragEndCard}
        className={`group rounded-xl border bg-white transition-all ${
          isDragging
            ? 'opacity-45 scale-[0.98] border-dashed border-[#002F4A]/50'
            : expanded
              ? 'border-[#002F4A]/40 ring-2 ring-sky-100/80 shadow-sm'
              : 'border-slate-200/90 hover:border-slate-300 hover:shadow-md hover:-translate-y-0.5 shadow-2xs'
        }`}
      >
        <div
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={onToggle}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              onToggle();
            }
          }}
          title={canReview ? 'Drag to another column · Click to expand details' : 'Click to expand details'}
          className={`p-3 select-none ${canReview && !expanded ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5 min-w-0">
              {canReview && (
                <GripVertical
                  className={`w-3.5 h-3.5 shrink-0 mt-0.5 transition-colors ${
                    colId === 'PENDING'
                      ? 'text-amber-500/50 group-hover:text-amber-700'
                      : colId === 'WAITING_DOCS'
                        ? 'text-sky-500/50 group-hover:text-sky-700'
                        : colId === 'CONFIRMED'
                          ? 'text-emerald-500/50 group-hover:text-emerald-700'
                          : 'text-rose-500/50 group-hover:text-rose-700'
                  }`}
                  aria-hidden
                />
              )}
              <div className="min-w-0">
                <div className="text-[12.5px] font-bold text-slate-900 uppercase truncate leading-snug">
                  {e.fullName || '—'}
                </div>
                <div className="font-mono text-[10.5px] text-slate-400 truncate mt-0.5">
                  {e.recordId}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11.5px] font-bold font-figure tabular-nums text-[#002F4A]">
                {supp ? 'Supp.' : e.limitUsd ? usd(e.limitUsd) : '—'}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${expanded ? 'rotate-180 text-[#002F4A]' : ''}`}
                aria-hidden
              />
            </div>
          </div>

          {!expanded && colId === 'WAITING_DOCS' && (
            <div className="mt-2 px-2 py-1 rounded-lg bg-sky-50/80 border border-sky-200/70 text-[10.5px] text-sky-800 flex items-center justify-between gap-1.5">
              <span className="truncate">Well received {fmt(e.docSince)}</span>
              {e.docFollowups > 0 && <span className="font-semibold shrink-0">{e.docFollowups}×</span>}
            </div>
          )}

          <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="truncate" title={`${e.staffName || e.staffId}${e.branchText ? ` · ${e.branchText}` : ''}`}>
              {e.staffName || e.staffId || '—'}
            </span>
            <span className="inline-flex items-center gap-1 shrink-0 font-medium text-slate-600">
              <CreditCard className="w-3 h-3 text-slate-400" aria-hidden />
              {cards}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-400">
            <span className="truncate">{e.branchText || (e.branchId ? `Branch ${e.branchId}` : '—')}</span>
            <span className="tabular-nums shrink-0">{fmt(e.submittedAt)}</span>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              key="board-card-details"
              variants={ACCORDION_EXPAND_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(ev) => ev.stopPropagation()}
              className="px-3 pb-3 pt-2.5 bg-slate-50/80 border-t border-slate-100 rounded-b-xl space-y-2.5 text-xs"
            >
              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                <div className="col-span-2">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Record ID</div>
                  <div className="mt-0.5">
                    <CopyableRecordId id={e.recordId} onCopied={(id) => toast(`Copied Record ID: ${id}`)} variant="badge" />
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Request Type</div>
                  <div className="text-[11.5px] font-medium text-slate-800 break-words">{e.requestType || '—'}</div>
                </div>
                {!supp && (
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Contact</div>
                    <div className="text-[11.5px] font-mono text-slate-800 break-words">{e.contact || '—'}</div>
                  </div>
                )}
                {!supp && (
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Marriage</div>
                    <div className="text-[11.5px] text-slate-800 break-words">{e.marital || '—'}</div>
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">{supp ? 'Primary Acc' : 'Settlement Acc'}</div>
                  <div className="text-[11.5px] font-mono text-slate-800 break-all">{e.primaryAcc || '—'}</div>
                </div>
                {e.midOrAcc && (
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">MID / Acc</div>
                    <div className="text-[11.5px] font-mono text-slate-800 break-all">{e.midOrAcc}</div>
                  </div>
                )}
                {!supp && (
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Repayment</div>
                    <div className="text-[11.5px] text-slate-800 break-words">{e.repayment || '—'}</div>
                  </div>
                )}
                {e.email && (
                  <div className="col-span-2 min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Email</div>
                    <div className="text-[11.5px] text-slate-800 break-all">{e.email}</div>
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Staff</div>
                  <div className="text-[11.5px] text-slate-800 break-words">{e.staffName || '—'}{e.staffId ? ` (${e.staffId})` : ''}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Photos</div>
                  <div className="text-[11.5px] text-slate-800">{e.photoCount ? `${e.photoCount} in Telegram` : 'None'}</div>
                </div>
              </div>

              {e.supplementary.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Supplementary Cards ({e.supplementary.length})
                  </div>
                  {e.supplementary.map((s, idx) => (
                    <div key={idx} className="pt-1 border-t border-slate-100 first:border-t-0 first:pt-0 text-[11px]">
                      <div className="font-semibold text-slate-800 uppercase">{idx + 1}. {s.full_name || '—'}</div>
                      <div className="text-slate-500 font-mono break-all">
                        {s.account || '—'}{s.marital ? ` · ${s.marital}` : ''}
                      </div>
                      {s.email && <div className="text-slate-500 break-all">{s.email}</div>}
                    </div>
                  ))}
                </div>
              )}

              {e.remarks && (
                <div className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-1.5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Remarks</div>
                  <div className="text-[11.5px] text-slate-700 break-words mt-0.5">{e.remarks}</div>
                </div>
              )}

              {e.reviewStatus !== 'PENDING' && e.reviewStatus !== 'NO_REVIEW' && (
                <div className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${e.reviewStatus === 'CONFIRMED' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
                  <strong>{e.reviewStatus === 'CONFIRMED' ? 'Confirmed' : 'Rejected'}</strong> by {e.reviewedBy || '—'} · {fmt(e.reviewedAt)}
                  {e.reviewReason && <div className="mt-0.5">Reason: {e.reviewReason}</div>}
                  {e.reviewNote && <div className="mt-0.5">Note: {e.reviewNote}</div>}
                </div>
              )}

              {e.reviewStatus === 'PENDING' && e.docStatus === 'WAITING' && (
                <div className="rounded-lg border px-2.5 py-1.5 text-[11px] bg-sky-50 border-sky-200 text-sky-900">
                  <strong>Well received</strong> {fmt(e.docSince)}
                  {e.docFollowups > 0 && <> · followed up {e.docFollowups}×</>}
                </div>
              )}

              <div className="pt-1.5 border-t border-slate-200/70 flex flex-wrap items-center gap-1.5">
                {safeHref(e.telegramLink) && (
                  <a
                    href={safeHref(e.telegramLink)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700"
                  >
                    <ExternalLink className="w-3 h-3" aria-hidden />Group post
                  </a>
                )}
                {onEdit && (
                  <button
                    type="button"
                    onClick={onEdit}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                  >
                    <PencilLine className="w-3 h-3" aria-hidden />Edit
                  </button>
                )}
                {canReview && e.reviewStatus === 'PENDING' && e.docStatus === 'WAITING' && (
                  <button
                    type="button"
                    disabled={busy || followSoon}
                    onClick={sendFollowUp}
                    title={followSoon ? 'A follow-up was sent less than 10 minutes ago' : 'Remind staff in group'}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[11px] font-semibold text-sky-800 cursor-pointer disabled:opacity-50"
                  >
                    {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <BellRing className="w-3 h-3" />}
                    Follow Up{e.docFollowups ? ` (${e.docFollowups})` : ''}
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
});
