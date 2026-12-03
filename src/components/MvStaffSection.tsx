/**
 * (2 Dec 2026) Staff Directory -> Merchant Visit Staff: the Staff tab of the Merchant Visit app (Phnom Penh AND Regional),
 * mirrored in the portal. KPI Performance and the Dashboard count every staff member of this list.
 * "Sync from Merchant Visit" asks the app to send its Staff tab now (its 5-minute timer does it; this page follows).
 * The app also sends it by itself whenever the Staff tab changes. No portal sign-in is created for these staff.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, MapPin, RefreshCw, Search, Smartphone, UserCheck } from 'lucide-react';
import { fetchMvStaff, requestMvStaffSync, useMvStaff, type MvStaff } from '../services/mvStaffService';
import { usePager } from '../utils/usePager';
import { Pager } from './Pager';
import { useSort, SortTh } from '../utils/sort';
import type { Branch } from '../types';

type RegionTab = 'ALL' | 'Phnom Penh' | 'Regional';
const POLL_MS = 20_000;
const WAIT_MS = 8 * 60_000;

const fmtWhen = (iso: string | null): string => {
  if (!iso) return 'never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', { timeZone: 'Asia/Phnom_Penh', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export const MvStaffSection: React.FC<{
  isAdmin: boolean;
  branches: Branch[];
  portalEmpIds: Set<string>;
  triggerToast: (m: string) => void;
}> = ({ isAdmin, branches, portalEmpIds, triggerToast }) => {
  const data = useMvStaff();
  const [region, setRegion] = useState<RegionTab>('ALL');
  const [q, setQ] = useState('');
  const [showRemoved, setShowRemoved] = useState(false);
  const [waiting, setWaiting] = useState<string | null>(null);         // requested_at we wait for
  const [err, setErr] = useState('');
  const pollRef = useRef<number | null>(null);

  const branchName = useMemo(() => {
    const m = new Map<string, string>();
    branches.forEach((b) => m.set(String(b.id), b.name));
    return m;
  }, [branches]);

  const all = data?.staff || [];
  const counts = useMemo(() => {
    const live = all.filter((s) => s.inSheet);
    return {
      all: live.length,
      pp: live.filter((s) => s.region === 'Phnom Penh').length,
      reg: live.filter((s) => s.region === 'Regional').length,
      removed: all.length - live.length,
    };
  }, [all]);

  const matched = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return all.filter((s) => {
      if (!showRemoved && !s.inSheet) return false;
      if (region !== 'ALL' && s.region !== region) return false;
      if (!qq) return true;
      return `${s.staffId} ${s.name} ${s.branchText} ${s.branchId} ${branchName.get(s.branchId) || ''} ${s.supervisor} ${s.region}`.toLowerCase().includes(qq);
    });
  }, [all, q, region, showRemoved, branchName]);

  const { sorted, sort, toggle } = useSort<MvStaff>(matched, {
    id: (s) => s.staffId,
    name: (s) => s.name,
    branch: (s) => branchName.get(s.branchId) || s.branchText,
    region: (s) => s.region,
    status: (s) => (s.inSheet ? (s.active ? 'Active' : 'Inactive') : 'Removed'),
  });
  const pg = usePager(sorted.length, [q, region, showRemoved]);

  const stopPoll = () => {
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = null;
  };
  useEffect(() => stopPoll, []);

  // waiting for the app: the list is read again every 20 s until it has been sent after the request
  useEffect(() => {
    if (!waiting) return;
    const started = Date.now();
    stopPoll();
    pollRef.current = window.setInterval(() => {
      void fetchMvStaff(true).then((d) => {
        const last = d.state.lastSyncAt ? Date.parse(d.state.lastSyncAt) : 0;
        if (last && last >= Date.parse(waiting)) {
          stopPoll();
          setWaiting(null);
          const r = d.state.lastResult || {};
          triggerToast(`Merchant Visit staff synced: ${d.state.lastCount ?? d.staff.length} staff (${d.state.lastRegional ?? 0} Regional) · ${r.added ?? 0} new, ${r.changed ?? 0} changed, ${r.removed ?? 0} removed`);
        } else if (Date.now() - started > WAIT_MS) {
          stopPoll();
          setWaiting(null);
          setErr('The Merchant Visit app has not answered yet. It needs version 4.12.1 or later (it sends the Staff tab on its 5-minute timer). In the Merchant Visit Sheet, use the menu Portal > "Send staff list to the portal now" to send it at once.');
        }
      }).catch(() => undefined);
    }, POLL_MS);
    return stopPoll;
  }, [waiting, triggerToast]);

  const onSync = useCallback(async () => {
    setErr('');
    try {
      const st = await requestMvStaffSync();
      setWaiting(st.requestedAt || new Date().toISOString());
      triggerToast('Sync requested: the Merchant Visit app sends its Staff tab within 5 minutes.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [triggerToast]);

  const tabs: Array<{ id: RegionTab; label: string; n: number }> = [
    { id: 'ALL', label: 'All', n: counts.all },
    { id: 'Phnom Penh', label: 'Phnom Penh', n: counts.pp },
    { id: 'Regional', label: 'Regional', n: counts.reg },
  ];

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden" aria-label="Merchant Visit staff" data-mv-staff>
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-slate-900 flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#1e5b88]" aria-hidden />
            Merchant Visit Staff
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 tabular-nums">{counts.all}</span>
          </h3>
          <p className="text-[11.5px] text-slate-500 mt-0.5">
            The Staff tab of the Merchant Visit app (Phnom Penh and Regional). Counted in KPI Performance and the Dashboard. No portal sign-in.
            {' '}Last sync: <strong className="font-semibold text-slate-700" data-mv-staff-last>{fmtWhen(data?.state.lastSyncAt || null)}</strong>
            {data?.state.lastPollAt && (
              <span data-mv-staff-checkin>
                {' '}· App checked in: <strong className="font-semibold text-slate-700">{fmtWhen(data.state.lastPollAt)}</strong>
                {data.state.lastPoll?.version ? ` (${data.state.lastPoll.version.split(' ')[0]})` : ''}
              </span>
            )}
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={onSync}
            disabled={!!waiting || data?.ready === false}
            data-mv-staff-sync
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-[#c3e0da] bg-[#eaf4f2] text-[#1d5c55] hover:bg-[#d5eae6] disabled:opacity-60 cursor-pointer"
          >
            {waiting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            {waiting ? 'Waiting for the app…' : 'Sync from Merchant Visit'}
          </button>
        )}
      </div>

      {data?.ready === false && (
        <div className="mx-5 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          The Merchant Visit staff list is not set up yet: run the SQL of 2 Dec 2026 (20261202_01_regional_staff_and_kpi.sql), then press Sync.
        </div>
      )}
      {waiting && (
        <div className="mx-5 mt-3 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800" role="status">
          Sync requested at {fmtWhen(waiting)}. The app sends its Staff tab on its 5-minute timer; this list updates by itself.
        </div>
      )}
      {err && <div className="mx-5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">{err}</div>}
      {/* (03 Dec 2026) the app's own check-in (4.12.1+): a problem it reported, or no check-in at all */}
      {isAdmin && data?.ready !== false && data?.state.lastPoll?.error && (
        <div className="mx-5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert" data-mv-staff-app-error>
          The Merchant Visit app reported a problem at {fmtWhen(data.state.lastPollAt)}: {data.state.lastPoll.error}
        </div>
      )}
      {isAdmin && !waiting && !err && data?.ready !== false && !data?.state.lastSyncAt && data?.state.requestedAt
        && Date.now() - Date.parse(data.state.requestedAt) > 10 * 60_000 && (
        <div className="mx-5 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status" data-mv-staff-never>
          Sync was requested at {fmtWhen(data.state.requestedAt)}, but the Merchant Visit app has never sent its Staff tab
          {data.state.lastPollAt ? '.' : ', and it has never checked in.'}
          {' '}Install Merchant Visit <strong>4.12.1</strong> (Code.gs only), then in the Merchant Visit Sheet use the menu
          Portal &gt; <strong>Send staff list to the portal now</strong>: it sends the list at once, or shows why it cannot.
        </div>
      )}

      <div className="px-5 py-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-full bg-slate-100 p-0.5 text-xs" role="tablist" aria-label="Merchant Visit staff region">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={region === t.id}
              onClick={() => setRegion(t.id)}
              className={`px-3 py-1 rounded-full inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                region === t.id ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.id !== 'ALL' && <MapPin className={`w-3 h-3 ${t.id === 'Regional' ? 'text-violet-500' : 'text-sky-600'}`} aria-hidden />}
              {t.label} <span className="tabular-nums text-slate-500">{t.n}</span>
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[180px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search ID, name, branch…"
            aria-label="Search Merchant Visit staff"
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white outline-none focus:border-[#1e5b88]"
          />
        </div>
        {counts.removed > 0 && (
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
            <input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} />
            Show removed ({counts.removed})
          </label>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[760px] text-[12.5px]">
          <thead>
            <tr className="bg-[#002F4A] text-white text-[11px] font-medium uppercase tracking-wider">
              <SortTh k="id" sort={sort} onSort={toggle} className="px-3 py-2.5">Staff ID</SortTh>
              <SortTh k="name" sort={sort} onSort={toggle} className="px-3 py-2.5">Name</SortTh>
              <SortTh k="branch" sort={sort} onSort={toggle} className="px-3 py-2.5">Branch</SortTh>
              <SortTh k="region" sort={sort} onSort={toggle} className="px-3 py-2.5">Region</SortTh>
              <th className="px-3 py-2.5">Access</th>
              <th className="px-3 py-2.5">Portal sign-in</th>
              <SortTh k="status" sort={sort} onSort={toggle} className="px-3 py-2.5">Status</SortTh>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.slice(pg.start, pg.drawEnd).map((s) => (
              <tr key={s.staffId} className={`hover:bg-slate-50/70 ${s.inSheet ? '' : 'opacity-55'}`} data-mv-staff-row={s.staffId}>
                <td className="px-3 py-2 font-figure tabular-nums text-slate-700">{s.staffId}</td>
                <td className="px-3 py-2 text-slate-900">{s.name || '—'}</td>
                <td className="px-3 py-2 text-slate-700">
                  {s.branchId ? <span className="tabular-nums text-slate-500 mr-1">{s.branchId}</span> : null}
                  {branchName.get(s.branchId) || (s.branchId ? s.branchText.replace(/^\s*\d+\s*-\s*/, '') : s.branchText) || '—'}
                </td>
                <td className="px-3 py-2">
                  <span className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border ${
                    s.region === 'Regional' ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-sky-50 text-sky-700 border-sky-200'
                  }`}>
                    <MapPin className="w-3 h-3" aria-hidden />{s.region}
                  </span>
                </td>
                <td className="px-3 py-2 text-[11.5px] text-slate-600">
                  {[s.manager ? 'Management' : '', s.zoneLead ? 'Zone-Lead' : ''].filter(Boolean).join(' · ') || 'Staff'}
                </td>
                <td className="px-3 py-2 text-[11.5px]">
                  {portalEmpIds.has(s.staffId.toLowerCase())
                    ? <span className="inline-flex items-center gap-1 text-emerald-700"><UserCheck className="w-3.5 h-3.5" aria-hidden />Yes</span>
                    : <span className="text-slate-400">No</span>}
                </td>
                <td className="px-3 py-2 text-[11.5px]">
                  {!s.inSheet
                    ? <span className="text-slate-500">Removed from the Staff tab</span>
                    : s.active
                      ? <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="w-3.5 h-3.5" aria-hidden />Active</span>
                      : <span className="text-amber-700">Inactive</span>}
                </td>
              </tr>
            ))}
            {sorted.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-xs text-slate-500">
                  {all.length === 0 ? 'No Merchant Visit staff yet. Press "Sync from Merchant Visit".' : 'No staff match these filters.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="px-5 py-2.5"><Pager pg={pg} label="staff" /></div>
    </section>
  );
};
