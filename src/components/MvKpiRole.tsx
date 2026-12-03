/**
 * (3 Dec 2026) KPI role of a Merchant Visit staff member: KPI level (Branch Staff / HO Support / Management),
 * Team lead (Team KPI in the Merchant Visit app) and the Telegram handle (@mention in push messages).
 * Moved here from Staff accounts: the KPI staff list is the Merchant Visit staff list; portal accounts are sign-in only.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  KPI_LEVEL_LABEL, KPI_MANAGEMENT_EXEMPT_EVENT, getManagementExemptStaff, loadManagementList, migrateLegacyManagementList,
  setManagementLevel, type StaffKpiLevel,
} from '../utils/kpiManagementUtils';
import { deleteTeamLead, fetchTeamLeads, saveTeamLead, type KpiTeamLead } from '../services/kpiTeamLeadService';
import { setMvStaffTelegram, type MvStaff } from '../services/mvStaffService';
import { onPortalSync } from '../utils/portalSync';
import type { Branch } from '../types';

export const LEVEL_OPTIONS: Array<{ v: StaffKpiLevel; title: string; note: string }> = [
  { v: 'BRANCH_STAFF', title: 'Branch Staff', note: 'Frontline staff at a branch · full KPI target' },
  { v: 'HO_SUPPORT', title: 'HO Support', note: 'Head Office staff supporting the branches · full KPI target' },
  { v: 'REGIONAL_SUPPORT', title: 'Regional Support', note: 'Staff supporting the Regional branches · full KPI target' },
  { v: 'SPECIAL_SHIFT', title: 'Special Shift', note: 'Special Shift staff · full KPI target · KPI shows "100 Special Shift"' },
  { v: 'MANAGEMENT', title: 'Management Level', note: '0 KPI target, non-mandatory · figures shown, not ranked' },
];
export const LEVEL_BADGE: Record<StaffKpiLevel, string> = {
  BRANCH_STAFF: 'bg-slate-50 text-slate-600 border-slate-200',
  HO_SUPPORT: 'bg-teal-50 text-teal-700 border-teal-200',
  REGIONAL_SUPPORT: 'bg-slate-100 text-slate-600 border-slate-300',
  SPECIAL_SHIFT: 'bg-[#eaf4f2] text-[#1d5c55] border-[#c3e0da]',
  MANAGEMENT: 'bg-slate-100 text-slate-700 border-slate-300/90',
};
export const LEVEL_RANK: Record<StaffKpiLevel, number> = { MANAGEMENT: 0, HO_SUPPORT: 1, REGIONAL_SUPPORT: 2, SPECIAL_SHIFT: 3, BRANCH_STAFF: 4 };
const idKey = (x: string) => String(x || '').trim().toLowerCase();
const splitIds = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const sameList = (x: string[], y: string[]) => x.length === y.length && [...x].sort().join(',') === [...y].sort().join(',');

type KpiRoleForm = { level: StaffKpiLevel; tl: boolean; tlBranches: string[]; tlMembers: string; tlActive: boolean; telegram: string };

/** KPI levels and Team leads, kept fresh (Admin only: the lists are read with Admin rights) */
const levelMap = () => new Map(getManagementExemptStaff().filter((m) => m.staffId).map((m) => [idKey(m.staffId), m.level as StaffKpiLevel]));
export function useKpiRoles(isAdmin: boolean, triggerToast: (m: string) => void) {
  const [levels, setLevels] = useState<Map<string, StaffKpiLevel>>(levelMap);
  const [teamLeads, setTeamLeads] = useState<Map<string, KpiTeamLead>>(new Map());
  const [kpiErr, setKpiErr] = useState('');
  const loadTeamLeads = useCallback(async () => {
    try {
      const rows = await fetchTeamLeads();
      setTeamLeads(new Map(rows.map((t) => [idKey(t.staffId), t])));
      setKpiErr('');
    } catch (e) { setKpiErr(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => {
    if (!isAdmin) return;
    const onMgmt = () => setLevels(levelMap());
    window.addEventListener(KPI_MANAGEMENT_EXEMPT_EVENT, onMgmt);
    void loadManagementList().then(onMgmt).catch((e) => setKpiErr(e instanceof Error ? e.message : String(e)));
    void loadTeamLeads();
    // a browser's old Management list (kept on this computer only before 28 Nov 2026) is copied to the database once
    void migrateLegacyManagementList()
      .then((r) => {
        if (r.copied) triggerToast(`Management Level: ${r.copied} staff copied from this browser to the database.`);
        if (r.skipped.length) triggerToast(`Management Level: set these with Edit KPI role (no Staff ID saved): ${r.skipped.join(', ')}`);
      })
      .catch(() => undefined);
    let timer = 0;
    const unsub = onPortalSync(['kpi'], () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void loadTeamLeads(); }, 600); });
    return () => { window.removeEventListener(KPI_MANAGEMENT_EXEMPT_EVENT, onMgmt); window.clearTimeout(timer); unsub(); };
  }, [isAdmin, loadTeamLeads, triggerToast]);
  const levelOf = useCallback((id: string): StaffKpiLevel => levels.get(idKey(id)) || 'BRANCH_STAFF', [levels]);
  const teamLeadOf = useCallback((id: string) => teamLeads.get(idKey(id)), [teamLeads]);
  return { levelOf, teamLeadOf, kpiErr, loadTeamLeads };
}

/** the badges of the KPI Role column */
export const KpiRoleBadges: React.FC<{ level: StaffKpiLevel; teamLead?: KpiTeamLead }> = ({ level, teamLead }) => (
  <span className="inline-flex flex-wrap items-center gap-1">
    <span title={LEVEL_OPTIONS.find((o) => o.v === level)?.note} data-badge-level={level}
      className={`inline-flex items-center whitespace-nowrap px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${LEVEL_BADGE[level]}`}>
      {KPI_LEVEL_LABEL[level]}
    </span>
    {teamLead && (
      <span title={`Team lead (Team KPI in the Merchant Visit app): branches ${teamLead.branchIds.join(', ') || '—'}${teamLead.memberIds.length ? ` + ${teamLead.memberIds.length} staff` : ''}${teamLead.active ? '' : ' · switched off'}`} data-badge-tl
        className={`inline-flex items-center whitespace-nowrap px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${teamLead.active ? 'bg-[#002F4A]/5 text-[#002F4A] border-[#002F4A]/20' : 'bg-slate-50 text-slate-400 border-slate-200'}`}>
        Team lead · {teamLead.branchIds.length} br.
      </span>
    )}
  </span>
);

export const TelegramTag: React.FC<{ handle: string }> = ({ handle }) => (
  <span title="Telegram handle: @mention in push messages" data-mv-telegram
    className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-sky-50 text-sky-700 border border-sky-200">
    @{handle}
  </span>
);

/** Edit KPI role + Telegram of one Merchant Visit staff member (Admin) */
export const MvKpiRoleDialog: React.FC<{
  staff: MvStaff;
  level: StaffKpiLevel;
  teamLead?: KpiTeamLead;
  branches: Branch[];
  kpiErr: string;
  onClose: () => void;
  onSaved: (msg: string) => void;
  reloadTeamLeads: () => Promise<void>;
}> = ({ staff, level, teamLead, branches, kpiErr, onClose, onSaved, reloadTeamLeads }) => {
  const before: KpiRoleForm = useMemo(() => ({
    level,
    tl: !!teamLead,
    tlBranches: teamLead ? [...teamLead.branchIds] : [],
    tlMembers: teamLead ? teamLead.memberIds.join(', ') : '',
    tlActive: teamLead ? teamLead.active : true,
    telegram: staff.telegram || '',
  }), [level, teamLead, staff.telegram]);
  const [f, setF] = useState<KpiRoleForm>(before);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const sortedBranches = useMemo(
    () => branches.filter((b) => String(b.id) !== '100').sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true })),
    [branches]
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const save = async () => {
    setErr('');
    const tg = f.telegram.trim().replace(/^@+/, '');
    if (tg && !/^[A-Za-z0-9_]{3,64}$/.test(tg)) { setErr('Telegram handle: 3 to 64 letters, digits or _ (no spaces).'); return; }
    const members = splitIds(f.tlMembers);
    if (f.tl && !f.tlBranches.length && !members.length) { setErr('Team lead: choose at least one branch or add a Staff ID to the team.'); return; }
    if (members.some((x) => !/^[A-Za-z0-9._-]{1,40}$/.test(x))) { setErr('Team lead: the extra Staff IDs must be letters or digits, separated by commas.'); return; }
    const id = staff.staffId;
    const name = staff.name || id;
    const msgs: string[] = [];
    setBusy(true);
    try {
      if (tg !== before.telegram) {
        await setMvStaffTelegram(id, tg);
        msgs.push(tg ? `Telegram @${tg}` : 'Telegram removed');
      }
      if (f.level !== before.level) {
        await setManagementLevel([{ staffId: id, staffName: name, on: f.level !== 'BRANCH_STAFF', level: f.level }]);
        msgs.push(`${KPI_LEVEL_LABEL[f.level]} (KPI level)`);
      }
      if (f.tl && (!before.tl || !sameList(before.tlBranches, f.tlBranches) || !sameList(splitIds(before.tlMembers), members)
          || before.tlActive !== f.tlActive || (teamLead?.staffName || '') !== name)) {
        await saveTeamLead({ staffId: id, staffName: name, branchIds: f.tlBranches, memberIds: members, active: f.tlActive });
        msgs.push('Team lead saved');
      } else if (!f.tl && before.tl) {
        await deleteTeamLead(id);
        msgs.push('Team lead removed');
      }
      if (msgs.some((m) => m.startsWith('Team lead'))) await reloadTeamLeads();
      onSaved(msgs.length ? `${name} (${id}): ${msgs.join(' · ')}` : `${name} (${id}): nothing changed`);
    } catch (e) {
      setErr((msgs.length ? `Saved: ${msgs.join(', ')}. Not saved: ` : '') + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  const input = 'px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold outline-none focus:border-[#002F4A]';
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="mv-kpi-role-title" data-mv-kpi-dialog>
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="mv-kpi-role-title" className="text-sm font-bold text-slate-900">KPI role · {staff.name || staff.staffId}</h3>
            <p className="text-[11px] text-slate-500">Staff ID {staff.staffId} · {staff.region} · used by KPI Performance and the Merchant Visit app</p>
          </div>
          <button type="button" onClick={() => !busy && onClose()} disabled={busy} aria-label="Close"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 flex flex-col gap-3.5 overflow-y-auto">
          {kpiErr && <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">{kpiErr}</div>}
          <label className="flex flex-col gap-1 text-xs font-bold text-slate-700 max-w-xs">
            <span>Telegram Handle <span className="text-[10px] text-sky-600 font-normal">(@mention tag)</span></span>
            <span className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold">@</span>
              <input className={input + ' pl-7 font-mono w-full'} value={f.telegram} placeholder="username" data-mv-kpi-telegram
                onChange={(e) => setF({ ...f, telegram: e.target.value.replace(/^@+/, '') })} />
            </span>
          </label>
          <div role="radiogroup" aria-label="KPI level" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2" data-staff-kpi-level>
            {LEVEL_OPTIONS.map((o) => {
              const on = f.level === o.v;
              // (3 Dec 2026) Special Shift has its own colour (soft mint-teal), matching its badge in the staff list
              const ss = o.v === 'SPECIAL_SHIFT';
              const cls = ss
                ? (on ? 'bg-[#eaf4f2] border-[#1d5c55] ring-2 ring-[#1d5c55]/20 shadow-2xs' : 'bg-[#eaf4f2]/60 border-[#c3e0da] hover:bg-[#eaf4f2]')
                : (on ? 'bg-white border-[#002F4A] ring-2 ring-[#002F4A]/15 shadow-2xs' : 'bg-slate-50/70 border-slate-200 hover:bg-white');
              return (
                <button key={o.v} type="button" role="radio" aria-checked={on} data-level={o.v}
                  onClick={() => setF({ ...f, level: o.v })}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${cls}`}>
                  <span className={`block text-xs ${on ? 'font-extrabold' : 'font-bold'} ${ss ? 'text-[#164a44]' : on ? 'text-slate-900' : 'text-slate-700'}`}>{o.title}</span>
                  <span className={`block text-[10.5px] mt-0.5 ${ss ? 'text-[#1d5c55]/80' : 'text-slate-500'}`}>{o.note}</span>
                </button>
              );
            })}
          </div>
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={f.tl} onChange={(e) => setF({ ...f, tl: e.target.checked })} data-staff-kpi-tl />
            <span>
              <span className="block text-xs font-bold text-slate-900">Team lead · Team KPI in the Merchant Visit app</span>
              <span className="block text-[11px] text-slate-500">Sees the KPI of the staff in the branches below (More → Team KPI), plus any Staff IDs added by hand.</span>
            </span>
          </label>
          {f.tl && (
            <div className="flex flex-col gap-2 pl-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-700">Branches ({f.tlBranches.length})</span>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                  <input type="checkbox" checked={f.tlActive} onChange={(e) => setF({ ...f, tlActive: e.target.checked })} />
                  Team KPI switched on
                </label>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto" data-staff-kpi-branches>
                {sortedBranches.map((b) => {
                  const bid = String(b.id);
                  const on = f.tlBranches.includes(bid);
                  return (
                    <button key={bid} type="button" aria-pressed={on}
                      onClick={() => setF({ ...f, tlBranches: on ? f.tlBranches.filter((x) => x !== bid) : [...f.tlBranches, bid] })}
                      className={`px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition ${on ? 'bg-[#002F4A] border-[#002F4A] text-white font-bold' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'}`}>
                      {bid} · {b.name}
                    </button>
                  );
                })}
              </div>
              <label className="flex flex-col gap-1 text-[11px] font-bold text-slate-700">
                Extra Staff IDs in the team (optional, separated by commas)
                <input className={input} value={f.tlMembers} placeholder="e.g. 20011, 20012" onChange={(e) => setF({ ...f, tlMembers: e.target.value })} data-staff-kpi-members />
              </label>
            </div>
          )}
          {err && <div role="alert" className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{err}</div>}
        </div>
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy}
            className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 cursor-pointer">
            Cancel
          </button>
          <button type="button" onClick={() => void save()} disabled={busy} data-mv-kpi-save
            className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-[#002F4A] hover:bg-[#013a5b] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer">
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Save
          </button>
        </div>
      </div>
    </div>
  );
};
