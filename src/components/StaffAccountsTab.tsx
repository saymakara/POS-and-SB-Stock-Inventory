import { ClearFiltersButton } from './ClearFiltersButton';
import React, { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { MvStaffSection } from './MvStaffSection';
import { useSort, SortTh } from '../utils/sort';
import { usePager } from '../utils/usePager';
import { Pager } from './Pager';
import { UserCog, Plus, Search, Loader2, KeyRound, ShieldCheck, RefreshCw, CheckCircle2, Ban, Trash2, AlertTriangle, X } from 'lucide-react';
import { Branch, UserRole } from '../types';
import { StaffAccount, saveStaffAccount, deleteStaffAccount, OnlineOperatorPresence } from '../services/supabaseService';
import { getCachedStaff, loadStaff, onStaffList, setCachedStaff } from '../services/staffCache';
import { saveStaffAlias } from '../utils/staffUtils';

/**
 * Accounts & Access / Staff Directory: sign-in accounts of the inventory dashboard, kept in the database.
 * Policy #21: Includes Location field (all current staff set to "Phnom Penh").
 * Policy #32: Shows live "Online Now" indicator next to staff currently using the system.
 * (3 Dec 2026) Portal sign-in only: the KPI role, Team lead and Telegram handle moved to Merchant Visit Staff
 * (MvStaffSection), the KPI staff list. An account's saved Telegram handle is passed back unchanged on save.
 */

const ROLE_LABEL: Record<string, string> = { SUPER_ADMIN: 'Super Admin', ADMIN: 'Admin (HQ)', BRANCH: 'Branch staff' };
const blank = {
  emp_id: '',
  name: '',
  role: 'BRANCH',
  branch_id: '',
  position: '',
  contact: '',
  telegram_username: '',
  location: 'Phnom Penh',
  kpi_region: 'Phnom Penh' as 'Phnom Penh' | 'Regional',
  active: true,
  password: '',
};

function makePassword(): string {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789',
    bytes = new Uint32Array(10);
  crypto.getRandomValues(bytes);
  const s = Array.from(bytes, (n) => a[n % a.length]).join('');
  return s.slice(0, 5) + '-' + s.slice(5) + (/\d/.test(s) ? '' : '7');
}

const STAFF_LOCATION_KEY = 'staff_locations_map_v1';

function loadLocationMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STAFF_LOCATION_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export const StaffAccountsTab: React.FC<{
  role: UserRole;
  branches: Branch[];
  triggerToast: (m: string) => void;
  onlineOperators?: OnlineOperatorPresence[];
  onStaffUpdated?: () => void;
  currentEmpId?: string;
  /** (3 Dec 2026) every branch (Phnom Penh and Regional) for the Merchant Visit Staff list */
  allBranches?: Branch[];
}> = ({ role, branches, triggerToast, onlineOperators = [], onStaffUpdated, currentEmpId, allBranches }) => {
  const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN';
  const [list, setList] = useState<StaffAccount[] | null>(() => getCachedStaff());   // shown at once; the fresh list replaces it quietly
  const [locationMap, setLocationMap] = useState<Record<string, string>>(loadLocationMap);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ONLINE' | 'OFFLINE' | 'ACTIVE' | 'REVOKED'>('ALL');
  const [form, setForm] = useState<typeof blank | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [shownPassword, setShownPassword] = useState<{ emp: string; pw: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StaffAccount | null>(null);
  const [deleteReason, setDeleteReason] = useState('Staff resigned');
  const [deleting, setDeleting] = useState(false);

  const portalEmpIds = useMemo(() => new Set((list || []).map((x) => x.empId.trim().toLowerCase())), [list]);
  const onlineByEmp = useMemo(() => {
    const m = new Map<string, OnlineOperatorPresence>();
    onlineOperators.forEach((op) => {
      const id = (op.empId || op.id || '').trim();
      if (id) {
        m.set(id, op);
        m.set(id.toLowerCase(), op);
      }
      if (op.name) {
        m.set(op.name.trim().toLowerCase(), op);
      }
    });
    return m;
  }, [onlineOperators]);

  const isStaffOnline = useCallback(
    (a: StaffAccount) => {
      const id = String(a.empId || '').trim();
      const name = String(a.name || '').trim().toLowerCase();
      return onlineByEmp.has(id) || onlineByEmp.has(id.toLowerCase()) || onlineByEmp.has(name);
    },
    [onlineByEmp]
  );

  const load = useCallback(async (fresh = false) => {
    const x = await loadStaff({ maxAgeMs: fresh ? 0 : 30000 });   // the list fetched at sign-in is reused for 30 s
    if (!x) {
      setErr('The accounts could not be loaded.');
      return;
    }
    setErr('');
    setList(x);
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => onStaffList(setList), []);   // a fresh list fetched anywhere (e.g. after a save) shows here at once

  const branchNames = useMemo(() => {
    const m = new Map<string, string>();
    branches.forEach((b) => m.set(b.id, b.name));
    return m;
  }, [branches]);
  const branchName = useCallback((id: string) => branchNames.get(id) || 'Branch ' + id, [branchNames]);
  const getLocation = useCallback(
    (a: StaffAccount) => locationMap[a.empId] || a.location || 'Phnom Penh',
    [locationMap]
  );

  const userTypeReady = useMemo(() => (list || []).some((a) => a.kpiRegion != null), [list]);   // (5 Dec 2026)
  const dq = useDeferredValue(q);
  const matched = useMemo(() => {
    const s = dq.trim().toLowerCase();
    return (list || []).filter((a) => {
      if (statusFilter === 'ONLINE' && !isStaffOnline(a)) return false;
      if (statusFilter === 'OFFLINE' && isStaffOnline(a)) return false;
      if (statusFilter === 'ACTIVE' && !a.active) return false;
      if (statusFilter === 'REVOKED' && a.active) return false;
      if (!s) return true;
      return [a.empId, a.name, a.branchId, branchName(a.branchId), ROLE_LABEL[a.role], getLocation(a)].some((v) =>
        String(v).toLowerCase().includes(s)
      );
    });
  }, [list, dq, statusFilter, branchName, getLocation, isStaffOnline]);

  const { sorted: shown, sort: stSort, toggle: stToggle } = useSort<StaffAccount>(matched, {
    emp: (a) => Number(a.empId) || a.empId,
    name: (a) => a.name,
    online: (a) => (isStaffOnline(a) ? 0 : 1),
    role: (a) => ROLE_LABEL[a.role],
    branch: (a) => Number(a.branchId) || a.branchId,
    location: (a) => getLocation(a),
    status: (a) => (a.active ? '1_retained' : '2_revoked'),
  });

  const pg = usePager(shown.length, [dq, stSort]);
  const openEdit = useCallback(
    (a: StaffAccount) => {
      setIsNew(false);
      setFormErr('');
      setForm({
        emp_id: a.empId,
        name: a.name,
        role: a.role,
        branch_id: a.branchId,
        position: a.position || '',
        contact: a.contact || '',
        telegram_username: (a.telegramUsername || '').replace(/^@/, ''),
        location: getLocation(a),
        kpi_region: a.kpiRegion === 'Regional' ? 'Regional' : 'Phnom Penh',
        active: a.active,
        password: '',
      });
    },
    [getLocation]
  );

  const roleOptions = role === 'SUPER_ADMIN' ? ['BRANCH', 'ADMIN', 'SUPER_ADMIN'] : ['BRANCH'];
  const canEdit = (a: StaffAccount) => role === 'SUPER_ADMIN' || (role === 'ADMIN' && a.role === 'BRANCH');
  const editingAccount = useMemo(
    () => (!isNew && form ? (list || []).find((x) => x.empId === form.emp_id) || null : null),
    [isNew, form, list]
  );
  const canDeleteEditing = Boolean(
    editingAccount &&
    isAdmin &&
    canEdit(editingAccount) &&
    !(currentEmpId && editingAccount.empId.trim().toLowerCase() === currentEmpId.trim().toLowerCase())
  );

  const handleToggleStatus = useCallback(
    async (a: StaffAccount) => {
      if (!isAdmin || !canEdit(a)) return;
      const nextActive = !a.active;
      const actionText = nextActive ? 'retained' : 'revoked';
      try {
        await saveStaffAccount({
          emp_id: a.empId,
          name: a.name,
          role: a.role,
          branch_id: a.branchId,
          position: a.position || undefined,
          contact: a.contact || undefined,
          telegram_username: a.telegramUsername || undefined,
          location: getLocation(a),
          active: nextActive,
        });
        triggerToast(`Access ${actionText} for ${a.name} (${a.empId}).`);
        if (onStaffUpdated) onStaffUpdated(); else load(true);   // one fresh download, shared
      } catch (err) {
        triggerToast(`Failed to update status: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [isAdmin, canEdit, getLocation, triggerToast, load, onStaffUpdated]
  );

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const target = deleteTarget;
      await deleteStaffAccount({
        emp_id: target.empId,
        reason: deleteReason.trim() || 'Staff resigned',
      });
      setList((prev) => {
        if (!prev) return prev;
        const next = prev.filter((item) => item.empId !== target.empId);
        setCachedStaff(next);
        return next;
      });
      setLocationMap((prev) => {
        if (!(target.empId in prev)) return prev;
        const next = { ...prev };
        delete next[target.empId];
        try { localStorage.setItem(STAFF_LOCATION_KEY, JSON.stringify(next)); } catch {}
        return next;
      });
      if (form && !isNew && form.emp_id === target.empId) {
        setForm(null);
      }
      setDeleteTarget(null);
      triggerToast(`Deleted user ${target.name} (${target.empId}).`);
      if (onStaffUpdated) onStaffUpdated(); else load(true);
    } catch (err) {
      triggerToast(`Failed to delete user: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDeleting(false);
    }
  };

  const save = async () => {
    if (!form) return;
    setFormErr('');
    if (!/^[A-Za-z0-9._-]{2,32}$/.test(form.emp_id.trim())) {
      setFormErr('Employee ID: 2–32 letters or digits.');
      return;
    }
    if (!form.name.trim()) {
      setFormErr('Enter the name.');
      return;
    }
    if (!form.branch_id) {
      setFormErr('Choose the branch.');
      return;
    }
    if (isNew && !form.password) {
      setFormErr('Set a first password (tap "Make one").');
      return;
    }
    if (form.password && form.password.length < 8) {
      setFormErr('The password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      const cleanEmp = form.emp_id.trim();
      const existingAccount = (list || []).find((a) => a.empId.trim().toLowerCase() === cleanEmp.toLowerCase());
      if (existingAccount && existingAccount.name.trim().toLowerCase() !== form.name.trim().toLowerCase()) {
        saveStaffAlias(existingAccount.name.trim(), form.name.trim());
      }
      const cleanLoc = (form.location || 'Phnom Penh').trim();
      await saveStaffAccount({
        emp_id: cleanEmp,
        name: form.name.trim(),
        role: form.role,
        branch_id: form.branch_id,
        position: form.position || undefined,
        contact: form.contact || undefined,
        telegram_username: form.telegram_username ? form.telegram_username.trim().replace(/^@/, '') : undefined,
        location: cleanLoc,
        kpi_region: form.kpi_region === 'Regional' ? 'Regional' : 'Phnom Penh',
        active: form.active,
        password: form.password || undefined,
      });
      const nextLocMap = { ...locationMap, [cleanEmp]: cleanLoc };
      setLocationMap(nextLocMap);
      try {
        localStorage.setItem(STAFF_LOCATION_KEY, JSON.stringify(nextLocMap));
      } catch {
        // ignore storage errors
      }
      if (form.password) setShownPassword({ emp: cleanEmp, pw: form.password });
      triggerToast(isNew ? `Account ${cleanEmp} created` : `Account ${cleanEmp} saved`);
      setForm(null);
      if (onStaffUpdated) onStaffUpdated(); else load(true);
    } catch (x) {
      setFormErr(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  };

  const input =
    'px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold outline-none focus:border-[#002F4A]';
  return (
    <div className="flex flex-col gap-4 apple-tab-panel">
      <section className="relative overflow-hidden rounded-3xl p-6 sm:p-8 border shadow-sm bg-slate-100 border-slate-200/90 text-slate-900" aria-label="Staff accounts header">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-3xl">
            <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-extrabold tracking-tight flex items-center gap-3 text-slate-900 leading-tight">
              <UserCog className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 text-[#002F4A]" aria-hidden />
              <span>
                Staff Accounts
                <span className="text-slate-500 font-semibold text-xl sm:text-2xl lg:text-[26px]"> · Access &amp; Permissions</span>
              </span>
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600">
              Manage portal sign-in accounts, roles, and branch access.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/90 inline-flex items-center gap-1.5 shadow-2xs">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>{(list || []).filter(isStaffOnline).length || onlineOperators.length || 1} Online Now</span>
              </span>
              <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-200/80 text-slate-700">
                <span>{(list || []).length} Total Accounts</span>
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => load(true)}
              className="btn btn-secondary px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" /> <span>Refresh</span>
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setIsNew(true);
                  setForm({ ...blank, password: makePassword() });
                  setFormErr('');
                }}
                className="btn btn-primary shadow-sm flex items-center gap-1.5 px-4 py-2 text-xs font-bold"
              >
                <Plus className="w-3.5 h-3.5" /> <span>New Account</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {shownPassword && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900 flex flex-wrap items-center gap-3"
        >
          <KeyRound className="w-4 h-4" />
          <span>
            First password for <b>{shownPassword.emp}</b>:{' '}
            <code className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-emerald-200">
              {shownPassword.pw}
            </code>{' '}
            – give it to the person directly (not in a group chat). They must change it at their first sign-in.
          </span>
          <button
            type="button"
            onClick={() => setShownPassword(null)}
            className="ml-auto font-bold underline cursor-pointer"
          >
            Done
          </button>
        </div>
      )}

      {form && (
        <div className="bg-white rounded-2xl border border-[#002F4A]/30 p-6 shadow-md flex flex-col gap-3.5">
          <div className="text-sm font-extrabold text-slate-900">
            {isNew ? 'New account' : `Edit ${form.emp_id}`}
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
              Employee ID
              <input
                className={input}
                value={form.emp_id}
                disabled={!isNew}
                onChange={(e) => setForm({ ...form, emp_id: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
              Name
              <input
                className={input}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
              Role
              <select
                className={input}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              >
                {roleOptions.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
              Branch
              <select
                className={input}
                value={form.branch_id}
                onChange={(e) => setForm({ ...form, branch_id: e.target.value })}
              >
                <option value="">Choose…</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.id} · {b.name}
                  </option>
                ))}
              </select>
            </label>
            {/* (5 Dec 2026) User type: which Back Office KPI tasks this user records in My Daily KPI (kept apart by region).
                Shown once the SQL of 5 Dec 2026 is run (the accounts then carry it). */}
            {userTypeReady && <label className="flex flex-col gap-1 text-xs font-bold text-slate-700" data-account-user-type>
              User type
              <select
                className={input}
                value={form.kpi_region}
                onChange={(e) => setForm({ ...form, kpi_region: e.target.value === 'Regional' ? 'Regional' : 'Phnom Penh' })}
              >
                <option value="Phnom Penh">Phnom Penh</option>
                <option value="Regional">Regional</option>
              </select>
              <span className="font-normal text-[11px] text-slate-500">Back Office KPI: the user records only the tasks of this type (My Daily KPI).</span>
            </label>}
            <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
              Location
              <input
                className={input}
                value={form.location}
                placeholder="Phnom Penh"
                onChange={(e) => setForm({ ...form, location: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
              Position (optional)
              <input
                className={input}
                value={form.position}
                onChange={(e) => setForm({ ...form, position: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-slate-700 sm:col-span-2 lg:col-span-3">
              {isNew ? 'First password' : 'New password (leave empty to keep)'}
              <div className="flex gap-2">
                <input
                  className={input + ' flex-1 font-mono'}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  onClick={() => setForm({ ...form, password: makePassword() })}
                  className="px-2.5 rounded-lg border border-slate-300 text-[11px] font-bold cursor-pointer"
                >
                  Make one
                </button>
              </div>
            </label>
          </div>
          <div className="flex flex-col gap-2 p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 sm:col-span-2 lg:col-span-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">Account Access Status (Retain or Revoke)</span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  form.active
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                {form.active ? 'Retained (Can sign in & use)' : 'Revoked (Sign-in blocked)'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Admin can select to retain access (allow user to keep using the system) or revoke access (block user immediately).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-0.5">
              <button
                type="button"
                onClick={() => setForm({ ...form, active: true })}
                className={`p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition cursor-pointer ${
                  form.active
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-900 ring-2 ring-emerald-500/20 font-bold shadow-2xs'
                    : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                <CheckCircle2 className={`w-4 h-4 shrink-0 ${form.active ? 'text-emerald-600' : 'text-slate-400'}`} />
                <div>
                  <div className="text-xs font-bold">Retain Access (Active)</div>
                  <div className="text-[10px] font-normal text-slate-500">Allow user to sign in and keep using</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setForm({ ...form, active: false })}
                className={`p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition cursor-pointer ${
                  !form.active
                    ? 'bg-rose-50 border-rose-500 text-rose-900 ring-2 ring-rose-500/20 font-bold shadow-2xs'
                    : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                <Ban className={`w-4 h-4 shrink-0 ${!form.active ? 'text-rose-600' : 'text-slate-400'}`} />
                <div>
                  <div className="text-xs font-bold">Revoke Access (Revoked)</div>
                  <div className="text-[10px] font-normal text-slate-500">Revoke access &amp; block user from dashboard</div>
                </div>
              </button>
            </div>
          </div>
          {formErr && (
            <div
              role="alert"
              className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
            >
              {formErr}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              {!isNew && canDeleteEditing && editingAccount && (
                <button
                  type="button"
                  onClick={() => {
                    setDeleteReason('Staff resigned');
                    setDeleteTarget(editingAccount);
                  }}
                  disabled={busy || deleting}
                  title={`Delete user ${editingAccount.name} (${editingAccount.empId})`}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete User
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setForm(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold border border-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={save}
                disabled={busy}
                className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] disabled:opacity-60 flex items-center gap-1.5 cursor-pointer transition"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {err && (
        <div
          role="alert"
          className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3"
        >
          {err}
        </div>
      )}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search ID, name, branch, location…"
                aria-label="Search accounts"
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-[#002F4A]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-normal bg-slate-50 text-slate-800 outline-none focus:border-[#002F4A] cursor-pointer"
            >
              <option value="ALL">All Statuses ({list?.length || 0})</option>
              <option value="ONLINE">Online Now ({(list || []).filter(isStaffOnline).length})</option>
              <option value="OFFLINE">Offline ({(list || []).filter((a) => !isStaffOnline(a)).length})</option>
              <option value="ACTIVE">Retained / Active ({(list || []).filter((a) => a.active).length})</option>
              <option value="REVOKED">Revoked ({(list || []).filter((a) => !a.active).length})</option>
            </select>
            <ClearFiltersButton active={!!q || statusFilter !== 'ALL'} onClear={() => { setQ(''); setStatusFilter('ALL'); }} />
          </div>
        </div>
        {!list && !err && (
          <div className="p-4 flex flex-col gap-2" aria-busy="true" aria-label="Loading accounts">
            {Array.from({ length: 6 }, (_, i) => (
              <div
                key={i}
                className="h-8 rounded-lg bg-slate-100 animate-pulse"
                style={{ opacity: 1 - i * 0.12 }}
              />
            ))}
          </div>
        )}
        <div className="overflow-x-auto overflow-y-hidden">
          <table className="w-full text-xs">
            <thead className="glass-table-thead">
              <tr>
                <th className="text-right px-3 py-2.5 w-10">No.</th>
                <SortTh k="emp" sort={stSort} onSort={stToggle} className="text-left px-3 py-2.5">
                  Employee ID
                </SortTh>
                <SortTh k="name" sort={stSort} onSort={stToggle} className="text-left px-3 py-2.5">
                  Staff Name
                </SortTh>
                <SortTh k="online" sort={stSort} onSort={stToggle} className="text-left px-3 py-2.5">
                  Live Status
                </SortTh>
                <SortTh k="role" sort={stSort} onSort={stToggle} className="text-left px-3 py-2.5">
                  System Role
                </SortTh>
                <SortTh k="branch" sort={stSort} onSort={stToggle} className="text-left px-3 py-2.5">
                  Branch Name &amp; Code
                </SortTh>
                <SortTh k="location" sort={stSort} onSort={stToggle} className="text-left px-3 py-2.5">
                  Location
                </SortTh>
                <SortTh k="status" sort={stSort} onSort={stToggle} align="right" className="text-right px-3 py-2.5">
                  Status &amp; Actions
                </SortTh>
              </tr>
            </thead>
            <tbody>
              {shown.slice(pg.start, pg.drawEnd).map((a, rowIdx) => (
                <StaffRow
                  key={a.userId}
                  a={a}
                  no={pg.start + rowIdx + 1}
                  branchLabel={branchName(a.branchId)}
                  locationLabel={getLocation(a)}
                  onlineInfo={onlineByEmp.get(String(a.empId).trim()) || onlineByEmp.get(a.name.trim().toLowerCase())}
                  editable={isAdmin && canEdit(a)}
                  onEdit={openEdit}
                  onToggleStatus={handleToggleStatus}
                />
              ))}
              {list && shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    No accounts match the search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <Pager pg={pg} label="accounts" />
        </div>
      </div>

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-staff-title"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="delete-staff-title" className="text-sm font-bold text-slate-900">
                    Delete Staff Account
                  </h3>
                  <p className="text-[11px] text-slate-500">Permanent user removal</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !deleting && setDeleteTarget(null)}
                disabled={deleting}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                aria-label="Close delete dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1">
                <div className="font-bold text-slate-900 text-sm">{deleteTarget.name}</div>
                <div className="text-slate-600">
                  Employee ID: <span className="font-mono font-semibold text-slate-800">{deleteTarget.empId}</span>
                </div>
                <div className="text-slate-600">
                  Role: <span className="font-medium text-slate-800">{ROLE_LABEL[deleteTarget.role] || deleteTarget.role}</span>
                  {' · '}
                  Branch: <span className="font-medium text-slate-800">{branchName(deleteTarget.branchId)}</span>
                </div>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                This permanently deletes this staff member&apos;s sign-in credentials and removes them from the Staff Directory. Historical deployments and audit trail records are preserved.
              </p>

              <div>
                <label htmlFor="delete-staff-reason" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Reason for deletion
                </label>
                <input
                  id="delete-staff-reason"
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  disabled={deleting}
                  placeholder="Staff resigned"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleting ? 'Deleting...' : 'Delete User'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* (2 Dec 2026) the Merchant Visit app's staff (Phnom Penh and Regional), counted in KPI and Dashboard */}
      <MvStaffSection
        isAdmin={isAdmin}
        isSuperAdmin={role === 'SUPER_ADMIN'}
        branches={allBranches || branches}
        portalEmpIds={portalEmpIds}
        triggerToast={triggerToast}
      />
    </div>
  );
};

const StaffRow = memo(function StaffRow({
  a,
  no,
  branchLabel,
  locationLabel,
  onlineInfo,
  editable,
  onEdit,
  onToggleStatus,
}: {
  a: StaffAccount;
  no: number;
  branchLabel: string;
  locationLabel: string;
  onlineInfo?: OnlineOperatorPresence;
  editable: boolean;
  onEdit: (a: StaffAccount) => void;
  onToggleStatus: (a: StaffAccount) => void;
}) {
  return (
    <tr className="border-t border-slate-100 hover:bg-slate-50/80 transition-colors">
      <td className="px-3 py-2.5 text-right text-slate-500 tabular-nums">{no}</td>
      <td className="px-3 py-2.5 font-mono font-bold text-slate-900">{a.empId}</td>
      <td className="px-3 py-2.5 font-semibold text-slate-900">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{a.name}</span>
        </div>
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        {onlineInfo ? (
          <span
            title={`Online now · Viewing ${onlineInfo.activeTab || 'system'}`}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-2xs"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span>Online</span>
          </span>
        ) : (
          <span
            title="Offline (not currently signed in or active)"
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-medium bg-slate-50 text-slate-400 border border-slate-200"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
            <span>Offline</span>
          </span>
        )}
      </td>
      <td className="px-3 py-2.5">
        {a.role !== 'BRANCH' && <ShieldCheck className="w-3.5 h-3.5 inline mr-1 text-[#002F4A]" />}
        {ROLE_LABEL[a.role]}
      </td>
      <td className="px-3 py-2.5">
        {branchLabel} · {a.branchId}
      </td>
      <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
        {locationLabel}
        {a.kpiRegion && (
          <span data-account-type={a.kpiRegion}
            className={`ml-1.5 align-middle text-[10px] font-semibold px-1.5 py-0.5 rounded-md border ${a.kpiRegion === 'Regional' ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-sky-50 text-sky-800 border-sky-200'}`}
            title="User type (Back Office KPI)">{a.kpiRegion === 'Regional' ? 'Regional user' : 'PP user'}</span>
        )}
      </td>
      <td className="px-3 py-2.5 text-right whitespace-nowrap">
        <div className="flex items-center justify-end gap-2.5">
          <div className="inline-flex items-center gap-1.5 text-xs">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                !a.active ? 'bg-rose-500' : a.mustChangePassword ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
            />
            <span
              className={
                !a.active
                  ? 'text-slate-400 font-medium'
                  : a.mustChangePassword
                    ? 'text-slate-600 font-medium'
                    : 'text-slate-800 font-medium'
              }
            >
              {!a.active ? 'Revoked' : a.mustChangePassword ? '1st login' : 'Retained'}
            </span>
          </div>

          {editable && (
            <>
              <span className="text-slate-200 select-none">|</span>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onToggleStatus(a)}
                  title={a.active ? `Revoke access for ${a.name} (${a.empId})` : `Retain access for ${a.name} (${a.empId})`}
                  className="px-2 py-0.5 rounded-md text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition cursor-pointer"
                >
                  {a.active ? 'Revoke' : 'Retain'}
                </button>
                <button
                  type="button"
                  onClick={() => onEdit(a)}
                  className="px-2 py-0.5 rounded-md text-[11px] font-semibold text-[#002F4A] hover:bg-slate-100 border border-slate-200 transition cursor-pointer"
                >
                  Edit
                </button>
              </div>
            </>
          )}
        </div>
      </td>
    </tr>
  );
});
