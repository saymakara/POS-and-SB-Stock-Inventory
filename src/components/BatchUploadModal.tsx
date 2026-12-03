import React, { useState, useMemo, useRef, useCallback } from 'react';
import { Branch, LifecycleStage, Device, ThemeMode, User } from '../types';
import { STAGE_META } from '../data/initialData';
import {
  X,
  FilePlus,
  Upload,
  AlertCircle,
  Cpu,
  Volume2,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  AlertTriangle,
  FileSpreadsheet,
  RotateCcw,
  Check,
  Copy,
  ChevronDown,
  ChevronUp,
  Building2,
  Layers,
  FileText,
  Ban,
  User as UserIcon,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { SPRING_TAB_PILL } from '../utils/animationRules';
import {
  RightDrawerFrame,
  SIM_HEADER_CLS,
  SIM_ICON_BOX_CLS,
  SIM_HEADER_TAG_CLS,
  SIM_CLOSE_BTN_CLS,
  SIM_SUBHEADER_CLS,
  simStepPillCls,
  simStepNumCls,
} from './RightDrawerShell';
import { normalizeMid, isValidMidForType, midRuleError } from '../utils/display';
import { parseCsv, detectDelimiter, csvFile } from '../utils/csv';
import { todayPP } from '../utils/time';
import { tidFromMid } from '../utils/tid';
import { validateStaffWithBranch } from '../utils/staffUtils';
import { checkExistingSerialsOnServer, type BatchCommitResult } from '../services/supabaseService';
import {
  PillMotion,
  CAPSULE_TRACK_CLS,
  CAPSULE_TRACK_COMPACT_CLS,
  CAPSULE_PILL_CLS,
  CAPSULE_BTN_ACTIVE_CLS,
  CAPSULE_BTN_INACTIVE_CLS,
} from './PillMotion';

export type IntakeCycle = 'HQ_STOCK' | 'BRANCH_RESERVE' | 'CONFIGURING' | 'COMPLETE';

export interface CycleSchemaCol {
  id: string;
  label: string;
  desc: string;
  req: boolean;
}

export interface CycleSchemaInfo {
  cycle: IntakeCycle;
  name: string;
  tag: string;
  badge: string;
  description: string;
  filename: string;
  columns: CycleSchemaCol[];
  sampleRows: string[][];
}

export const CYCLE_SCHEMAS: Record<IntakeCycle, CycleSchemaInfo> = {
  HQ_STOCK: {
    cycle: 'HQ_STOCK',
    name: 'Admin HQ Stock Intake',
    tag: 'Admin Stock',
    badge: 'No Staff or Merchant required · Stock-In captured dynamically',
    description: 'Bulk intake into central warehouse (Branch 100). Stock-In date is auto-captured dynamically to upload date.',
    filename: 'template_admin_hq_stock.csv',
    columns: [
      { id: 'Serial_SN', label: 'Serial_SN', desc: 'Hardware Serial Number', req: true },
      { id: 'Product_Type', label: 'Product_Type', desc: 'POS Terminal | Sound Box', req: false },
      { id: 'Model', label: 'Model', desc: 'Hardware Model Name', req: false },
      { id: 'Battery_Serial', label: 'Battery_Serial', desc: 'Battery Serial Number', req: false },
      { id: 'Branch_Code', label: 'Branch_Code', desc: 'Branch ID (100 for HQ)', req: false },
      { id: 'Branch_Name', label: 'Branch_Name', desc: 'Head Office', req: false },
      { id: 'Lifecycle_Stage', label: 'Lifecycle_Stage', desc: 'HQ_STOCK', req: false },
    ],
    sampleRows: [
      ['WP5400PQ23200101', 'POS Terminal', 'Wizar POS Q2 Pro', 'BAT-1001', '100', 'Head Office', 'HQ_STOCK'],
      ['SB2026000101', 'Sound Box', 'Q161 Pro', 'BAT-SB-1001', '100', 'Head Office', 'HQ_STOCK'],
    ],
  },
  BRANCH_RESERVE: {
    cycle: 'BRANCH_RESERVE',
    name: 'Branch Staff Reserve Intake',
    tag: 'Branch Staff Reserve',
    badge: 'Staff Assignment REQUIRED · Stock-In captured dynamically',
    description: 'Stock allocated to branch inventory assigned to a staff custodian officer. Stock-In date is auto-captured dynamically to upload date.',
    filename: 'template_branch_staff_reserve.csv',
    columns: [
      { id: 'Serial_SN', label: 'Serial_SN', desc: 'Hardware Serial Number', req: true },
      { id: 'Product_Type', label: 'Product_Type', desc: 'POS Terminal | Sound Box', req: false },
      { id: 'Model', label: 'Model', desc: 'Hardware Model Name', req: false },
      { id: 'Battery_Serial', label: 'Battery_Serial', desc: 'Battery Serial Number', req: false },
      { id: 'Branch_Code', label: 'Branch_Code', desc: 'Branch ID (e.g. 101, 102)', req: true },
      { id: 'Branch_Name', label: 'Branch_Name', desc: 'Branch Location Name', req: false },
      { id: 'Lifecycle_Stage', label: 'Lifecycle_Stage', desc: 'BRANCH_RESERVE', req: false },
      { id: 'Assigned_Staff', label: 'Assigned_Staff', desc: 'Staff Custodian Name / ID (Validated with Directory)', req: true },
    ],
    sampleRows: [
      ['WP5400PQ23200201', 'POS Terminal', 'Wizar POS Q2 Pro', 'BAT-2001', '101', 'Borei Keyla Branch', 'BRANCH_RESERVE', 'KY Vibol (27267)'],
      ['SB2026000201', 'Sound Box', 'Q161 Pro', 'BAT-SB-2001', '101', 'Borei Keyla Branch', 'BRANCH_RESERVE', 'SEOUN Chettra (25490)'],
    ],
  },
  CONFIGURING: {
    cycle: 'CONFIGURING',
    name: 'Under Configuring Intake',
    tag: 'Under Configuring',
    badge: 'Staff & Merchant Info (Name + 15-digit MID) REQUIRED · Stock-In & TID captured dynamically',
    description: 'Hardware undergoing merchant technical setup. Staff & Branch Code are validated with Staff Directory. Stock-In date and TID are auto-captured dynamically.',
    filename: 'template_under_configuring.csv',
    columns: [
      { id: 'Serial_SN', label: 'Serial_SN', desc: 'Hardware Serial Number', req: true },
      { id: 'Product_Type', label: 'Product_Type', desc: 'POS Terminal | Sound Box', req: false },
      { id: 'Model', label: 'Model', desc: 'Hardware Model Name', req: false },
      { id: 'Battery_Serial', label: 'Battery_Serial', desc: 'Battery Serial Number', req: false },
      { id: 'Branch_Code', label: 'Branch_Code', desc: 'Branch ID (e.g. 101)', req: true },
      { id: 'Branch_Name', label: 'Branch_Name', desc: 'Branch Location Name', req: false },
      { id: 'Lifecycle_Stage', label: 'Lifecycle_Stage', desc: 'CONFIGURING', req: false },
      { id: 'Assigned_Staff', label: 'Assigned_Staff', desc: 'Configuring Staff Officer (Validated with Directory)', req: true },
      { id: 'Merchant_Name', label: 'Merchant_Name', desc: 'Merchant Business Name', req: true },
      { id: 'MID', label: 'MID', desc: '15-digit MID (TID auto-derived)', req: true },
    ],
    sampleRows: [
      ['WP5400PQ23200301', 'POS Terminal', 'Wizar POS Q2 Pro', 'BAT-3001', '101', 'Borei Keyla Branch', 'CONFIGURING', 'KY Vibol (27267)', 'Amazon Cafe BKK', '200000000012345'],
      ['SB2026000301', 'Sound Box', 'Q161 Pro', 'BAT-SB-3001', '101', 'Borei Keyla Branch', 'CONFIGURING', 'SEOUN Chettra (25490)', 'Lucky Mart Tuol Kork', '600000000054321'],
    ],
  },
  COMPLETE: {
    cycle: 'COMPLETE',
    name: 'Installed Live Intake',
    tag: 'Live Merchant',
    badge: 'Staff & Merchant Info (Name + 15-digit MID) REQUIRED · Stock-In & TID captured dynamically',
    description: 'Active hardware live at merchant store. Staff & Branch Code are validated with Staff Directory. Stock-In date and TID are auto-captured dynamically.',
    filename: 'template_installed_live.csv',
    columns: [
      { id: 'Serial_SN', label: 'Serial_SN', desc: 'Hardware Serial Number', req: true },
      { id: 'Product_Type', label: 'Product_Type', desc: 'POS Terminal | Sound Box', req: false },
      { id: 'Model', label: 'Model', desc: 'Hardware Model Name', req: false },
      { id: 'Battery_Serial', label: 'Battery_Serial', desc: 'Battery Serial Number', req: false },
      { id: 'Branch_Code', label: 'Branch_Code', desc: 'Branch ID (e.g. 101)', req: true },
      { id: 'Branch_Name', label: 'Branch_Name', desc: 'Branch Location Name', req: false },
      { id: 'Lifecycle_Stage', label: 'Lifecycle_Stage', desc: 'COMPLETE', req: false },
      { id: 'Assigned_Staff', label: 'Assigned_Staff', desc: 'Field Deployment Officer (Validated with Directory)', req: true },
      { id: 'Merchant_Name', label: 'Merchant_Name', desc: 'Active Merchant Store', req: true },
      { id: 'MID', label: 'MID', desc: '15-digit MID (TID auto-derived)', req: true },
    ],
    sampleRows: [
      ['WP5400PQ23200401', 'POS Terminal', 'Wizar POS Q2 Pro', 'BAT-4001', '101', 'Borei Keyla Branch', 'COMPLETE', 'KY Vibol (27267)', 'Lucky Supermarket Monivong', '200000000098765'],
      ['SB2026000401', 'Sound Box', 'Q161 Pro', 'BAT-SB-4001', '101', 'Borei Keyla Branch', 'COMPLETE', 'SEOUN Chettra (25490)', 'Brown Coffee 57', '600000000087654'],
    ],
  },
};

export const SCHEMA_COLUMNS = [
  { id: 'Serial_SN', label: 'Serial_SN', desc: 'Hardware Serial Number', req: true },
  { id: 'Product_Type', label: 'Product_Type', desc: 'POS Terminal | Sound Box', req: false },
  { id: 'Model', label: 'Model', desc: 'Hardware Model Name', req: false },
  { id: 'Battery_Serial', label: 'Battery_Serial', desc: 'Battery Serial Number', req: false },
  { id: 'Branch_Code', label: 'Branch_Code', desc: 'Branch ID (e.g. 100, 101)', req: false },
  { id: 'Branch_Name', label: 'Branch_Name', desc: 'Branch Location Name', req: false },
  { id: 'Lifecycle_Stage', label: 'Lifecycle_Stage', desc: 'Current Stock Stage', req: false },
  { id: 'Assigned_Staff', label: 'Assigned_Staff', desc: 'Staff Directory Officer (Validated with Branch)', req: false },
  { id: 'Merchant_Name', label: 'Merchant_Name', desc: 'Assigned Merchant Business', req: false },
  { id: 'MID', label: 'MID', desc: 'MID (15 digits; TID auto-derived)', req: false },
];

export interface CsvCellValidationError {
  row: number;
  column: number;
  columnName: string;
  category: 'MISSING_REQUIRED' | 'INVALID_TYPE' | 'COLUMN_COUNT' | 'DUPLICATE_IN_FILE' | 'DUPLICATE_IN_DB';
  message: string;
}

export interface StagedItem {
  csvRowNumber?: number;
  serial: string;
  batterySerial: string;
  model: string;
  type: 'POS Terminal' | 'Sound Box';
  branchId: string;
  branchName: string;
  staff: string;
  stage: LifecycleStage;
  stockInDate?: string;
  merchantName?: string;
  mid?: string;
  tid?: string;
  redeployCount?: number;
  isDuplicate: boolean;
  isDuplicateInFile?: boolean;
  isAlreadyInDb?: boolean;
  alreadyInDbMessage?: string;
  stockOrigin?: 'EXISTING_HQ_STOCK' | 'NEW_SERIAL';
  /** Why this row cannot be imported (unknown branch, bad stage/date, column count…); any error halts the upload. */
  error?: string;
  cellErrors?: CsvCellValidationError[];
}

interface BatchUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  branches: Branch[];
  users?: User[];
  existingDevices: Device[];
  /** (22 Nov 2026) Resolves with ok=false and the problems by row (positions in `newDevices`) when nothing was saved. */
  onCommitBatch: (newDevices: Partial<Device>[], onProgress?: (sent: number, total: number) => void) => void | Promise<void | BatchCommitResult>;
  activeBranchId: string;
  theme?: ThemeMode;
  /** Signed-in operator's name/label, recorded as the person who stocked the units in. */
  operatorLabel?: string;
  /** (3 Dec 2026) The stock page the upload was opened from: only this hardware type is accepted (null = both). */
  deviceKind?: 'POS Terminal' | 'Sound Box' | null;
}

// Normalize column header for robust matching
function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Map a stage text to a LifecycleStage. Blank = the chosen default; text that matches nothing = null (row error). */
function parseStageValue(rawStage: string, fallback: LifecycleStage): LifecycleStage | null {
  const s = rawStage.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s) return fallback;
  if (s.includes('hq') || s.includes('admin') || s === 'hqstock') return 'HQ_STOCK';
  if (s.includes('reserve') || s === 'branchreserve') return 'BRANCH_RESERVE';
  if (s.includes('config') || s === 'branchconfig') return 'CONFIGURING';
  if (
    s.includes('live') ||
    s.includes('complete') ||
    s.includes('installed') ||
    s.includes('active') ||
    s.includes('deployed')
  ) {
    return 'COMPLETE';
  }
  if (s.includes('faulty') || s.includes('terminate') || s.includes('return')) return 'FAULTY';
  if (s.includes('lost')) return 'LOST';
  return null;
}

// Parse device type from row or serial format; returns null if an explicit non-empty type is invalid
function parseDeviceTypeStrict(rawType: string, serial: string): 'POS Terminal' | 'Sound Box' | null {
  const t = rawType.trim().toLowerCase();
  if (!t) {
    return serial.toUpperCase().startsWith('SB') ? 'Sound Box' : 'POS Terminal';
  }
  if (t.includes('sound') || t.includes('audio') || t.includes('box') || t === 'sb') {
    return 'Sound Box';
  }
  if (t.includes('pos') || t.includes('terminal') || t.includes('wizar')) {
    return 'POS Terminal';
  }
  return null;
}

/** (22 Nov 2026) Battery values that are not real serials (same list as the server check). */
const BATTERY_PLACEHOLDERS = new Set(['N/A', 'NA', '-', '--', 'NONE', 'NULL', '0', 'NO']);
/** A battery value already shared by this many units is a placeholder too (e.g. a default code), as on the server. */
const BATTERY_SHARED_PLACEHOLDER = 10;
/** Preview rows drawn at a time: 5,000 rows drawn at once froze the window for 8 s. */
const PREVIEW_PAGE_ROWS = 200;

const isDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** A branch picker you can type into: matches the code or any part of the name. */
const BranchSearch: React.FC<{
  value: string;
  branches: Branch[];
  inputClass: string;
  onChange: (id: string) => void;
}> = ({ value, branches, inputClass, onChange }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const current = branches.find((b) => b.id === value);
  const label = current ? `${current.id} · ${current.name}` : '';
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return branches.filter((b) => !t || b.id.toLowerCase().includes(t) || b.name.toLowerCase().includes(t)).slice(0, 60);
  }, [branches, q]);
  return (
    <div className="relative">
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-label="Fallback branch"
        value={open ? q : label}
        placeholder="Search branch code or name…"
        onFocus={() => { setQ(''); setOpen(true); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && list[0]) { e.preventDefault(); onChange(list[0].id); setOpen(false); (e.target as HTMLInputElement).blur(); }
          if (e.key === 'Escape') { setOpen(false); (e.target as HTMLInputElement).blur(); }
        }}
        className={`w-full rounded-xl px-3 py-1.5 text-xs font-semibold border transition ${inputClass}`}
      />
      {open && (
        <ul role="listbox" className="absolute z-30 mt-1 w-full max-h-56 overflow-auto rounded-xl border border-slate-200 bg-white text-slate-900 shadow-lg py-1 text-xs">
          {list.length === 0 && <li className="px-3 py-2 text-slate-500">No branch matches.</li>}
          {list.map((b) => (
            <li key={b.id} role="option" aria-selected={b.id === value}
              onMouseDown={(e) => { e.preventDefault(); onChange(b.id); setOpen(false); }}
              className={`px-3 py-1.5 cursor-pointer hover:bg-slate-100 ${b.id === value ? 'bg-sky-50 font-semibold' : ''}`}>
              <span className="font-mono">{b.id}</span> · {b.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const BatchUploadModal: React.FC<BatchUploadModalProps> = ({
  isOpen,
  onClose,
  branches,
  users = [],
  existingDevices,
  onCommitBatch,
  theme = 'light',
  operatorLabel = '',
  deviceKind = null,
}) => {
  const kindLabel = deviceKind || 'Hardware';
  const otherKind: 'POS Terminal' | 'Sound Box' | null = deviceKind ? (deviceKind === 'POS Terminal' ? 'Sound Box' : 'POS Terminal') : null;
  const showPos = deviceKind !== 'Sound Box';
  const showSb = deviceKind !== 'POS Terminal';
  const directoryUsers: User[] = useMemo(() => {
    if (users && users.length > 0) return users;
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('crm_pos_users_v20') : null;
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  }, [users]);
  const [batchStep, setBatchStep] = useState<'INPUT' | 'PREVIEW'>('INPUT');
  const [method, setMethod] = useState<'tableCsv' | 'paste'>('tableCsv');

  // Master Table CSV State
  const [tableCsvText, setTableCsvText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [showSchemaGuide, setShowSchemaGuide] = useState(false);
  const [copiedHeaders, setCopiedHeaders] = useState(false);
  const [uploadedFileMeta, setUploadedFileMeta] = useState<{ name: string; size: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);

  // Target stock destination defaults (used only for rows that give no branch / stage)
  const [defaultBranchId, setDefaultBranchId] = useState('100');
  const [defaultStage, setDefaultStage] = useState<LifecycleStage>('HQ_STOCK');
  const [defaultStaff, setDefaultStaff] = useState<string>('');

  const [isDraggingPos, setIsDraggingPos] = useState(false);
  const [isDraggingSb, setIsDraggingSb] = useState(false);

  const [inspectedCycle, setInspectedCycle] = useState<IntakeCycle | null>(null);
  const activeCycle: IntakeCycle =
    defaultStage === 'HQ_STOCK' || defaultStage === 'BRANCH_RESERVE' || defaultStage === 'CONFIGURING' || defaultStage === 'COMPLETE'
      ? defaultStage
      : 'HQ_STOCK';
  const activeCycleSchema = CYCLE_SCHEMAS[activeCycle];
  const currentInspectCycle = inspectedCycle || activeCycle;
  const currentInspectSchema = CYCLE_SCHEMAS[currentInspectCycle];

  const [stageFilter, setStageFilter] = useState<'ALL' | IntakeCycle>('ALL');

  const handleSelectStage = useCallback(
    (newStage: LifecycleStage | IntakeCycle) => {
      const cycle: IntakeCycle =
        newStage === 'BRANCH_RESERVE' || newStage === 'CONFIGURING' || newStage === 'COMPLETE'
          ? newStage
          : 'HQ_STOCK';
      setDefaultStage(newStage as LifecycleStage);
      setInspectedCycle(cycle);
      setStageFilter('ALL');

      if (newStage === 'HQ_STOCK') {
        setDefaultBranchId('100');
      } else if (newStage === 'BRANCH_RESERVE' && defaultBranchId === '100') {
        const nonHqBranch = branches.find((b) => b.id !== '100');
        if (nonHqBranch) {
          setDefaultBranchId(nonHqBranch.id);
        }
      }
    },
    [defaultBranchId, branches]
  );

  // Field 1: POS Terminal state (Method B: By Hardware Type)
  const [posModel, setPosModel] = useState('Wizar POS Q2 Pro');
  const [posPasteText, setPosPasteText] = useState('');

  // Field 2: Sound Box state (Method B: By Hardware Type)
  const [sbModel, setSbModel] = useState('Q161 Pro');
  const [sbPasteText, setSbPasteText] = useState('');
  const [commitNotice, setCommitNotice] = useState('');
  const [isCommittingBatches, setIsCommittingBatches] = useState(false);
  const [serverExistingSerials, setServerExistingSerials] = useState<Set<string>>(new Set());
  /** Problems the server found on the last Confirm, by `${csvRowNumber}|${serial}` (cleared when the file changes). */
  const [serverRowErrors, setServerRowErrors] = useState<Map<string, CsvCellValidationError[]>>(new Map());
  const [previewPage, setPreviewPage] = useState(0);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number; rowsSent: number; totalRows: number } | null>(null);

  // Reset step when modal opens
  React.useEffect(() => {
    if (isOpen) {
      setBatchStep('INPUT');
      setCommitNotice('');
      setIsCommittingBatches(false);
      setBatchProgress(null);
    }
  }, [isOpen]);

  const isLight = theme === 'light';
  const existingSerials = useMemo(() => {
    const set = new Set<string>();
    const total = existingDevices.length;
    for (let i = 0; i < total; i++) {
      set.add(existingDevices[i].serial.trim().toUpperCase());
    }
    serverExistingSerials.forEach((s) => set.add(s));
    return set;
  }, [existingDevices, serverExistingSerials]);

  /** (22 Nov 2026) One pass over the inventory: units by serial, TIDs of configuring/installed units, battery owners. */
  const inventoryIndex = useMemo(() => {
    const bySerial = new Map<string, Device>();
    const tidOwner = new Map<string, Device>();
    const batteryOwner = new Map<string, Device>();
    const batteryCount = new Map<string, number>();
    for (let i = 0; i < existingDevices.length; i++) {
      const d = existingDevices[i];
      const sn = d.serial.trim().toUpperCase();
      bySerial.set(sn, d);
      const tid = (d.tid || '').trim();
      if (tid && (d.stage === 'CONFIGURING' || d.stage === 'COMPLETE') && !tidOwner.has(tid)) tidOwner.set(tid, d);
      const bat = (d.batterySerial || '').trim().toUpperCase();
      if (bat) {
        batteryCount.set(bat, (batteryCount.get(bat) || 0) + 1);
        if (!batteryOwner.has(bat)) batteryOwner.set(bat, d);
      }
    }
    return { bySerial, tidOwner, batteryOwner, batteryCount };
  }, [existingDevices]);
  const isRealBattery = (bat: string) =>
    !!bat && !BATTERY_PLACEHOLDERS.has(bat) && (inventoryIndex.batteryCount.get(bat) || 0) < BATTERY_SHARED_PLACEHOLDER;

  const defaultBranch = useMemo(
    () => branches.find((b) => b.id === defaultBranchId || b.code === defaultBranchId),
    [branches, defaultBranchId]
  );

  // Active staff members for the currently selected fallback branch
  const branchStaffOptions = useMemo(() => {
    if (!defaultBranchId || defaultBranchId === '100') {
      return directoryUsers.filter((u) => u.branchId === '100' && u.status !== 'Suspended');
    }
    const branchUsers = directoryUsers.filter(
      (u) => String(u.branchId).trim() === String(defaultBranchId).trim() && u.status !== 'Suspended'
    );
    const branchObj = branches.find((b) => b.id === defaultBranchId || b.code === defaultBranchId);
    const namesInBranch = new Set(branchUsers.map((u) => u.name.toLowerCase()));
    const extraStaff = (branchObj?.staff || [])
      .filter((s) => !namesInBranch.has(s.toLowerCase()))
      .map((s) => ({
        uid: `synth-${s}`,
        empId: '',
        name: s,
        label: s,
        branchId: defaultBranchId,
        branchName: branchObj?.name || '',
      }));
    return [...branchUsers, ...extraStaff];
  }, [defaultBranchId, directoryUsers, branches]);

  // Keep defaultStaff in sync when defaultBranchId changes
  React.useEffect(() => {
    if (branchStaffOptions.length > 0) {
      const exists = branchStaffOptions.some(
        (s: any) => s.name.toLowerCase() === defaultStaff.toLowerCase() || (s.empId && s.empId === defaultStaff)
      );
      if (!exists) {
        setDefaultStaff(branchStaffOptions[0].name);
      }
    } else {
      setDefaultStaff('');
    }
  }, [defaultBranchId, branchStaffOptions, defaultStaff]);
  const findBranch = (code: string) => branches.find((b) => b.id === code || b.code === code);
  const staffLabel = operatorLabel.trim();

  /** Branch for a row: its own code when given (unknown code = error, never defaulted), otherwise the chosen default. */
  const resolveBranch = (rawCode: string): { branch?: Branch; error?: string } => {
    const code = rawCode.trim();
    if (code) {
      if (!/^\d{3}$/.test(code) && !/^branch\s*\d{3}$/i.test(code)) {
        return { error: `Invalid Branch_Code data type "${code}" (expected 3-digit branch ID like 100, 101)` };
      }
      const digits = (code.match(/\d+/) || [''])[0];
      const b = digits ? findBranch(digits) : undefined;
      return b ? { branch: b } : { error: `Unknown branch code "${code}"` };
    }
    return defaultBranch ? { branch: defaultBranch } : { error: 'Missing required Branch_Code (and no fallback branch selected)' };
  };

  // Master Table CSV Parser with strict Client-Side Pre-Validation (Row & Column error pinpointing)
  /** Column positions of the last parsed table CSV (for pointing at the right column in later checks). */
  const tableColMapRef = useRef<Record<string, number>>({});
  const tableCsvBatch = useMemo(() => {
    if (!tableCsvText.trim()) return [];
    const rows = parseCsv(tableCsvText);
    if (rows.length === 0) return [];

    const normalizedTokens = rows[0].map(normalizeHeader);

    // Check if line 0 is a header row
    const hasHeader = normalizedTokens.some((t) =>
      [
        'stockindate',
        'serialsn',
        'serial',
        'sn',
        'producttype',
        'model',
        'branchcode',
        'branchname',
        'stage',
        'lifecyclestage',
        'assignedstaff',
        'staff',
        'merchantname',
        'mid',
        'tid',
      ].some((k) => t.includes(k))
    );

    let colMap: Record<string, number> = {};
    let dataStartIdx = 0;
    const expectedColCount = rows[0].length;
    const headerLabels: string[] = hasHeader
      ? rows[0].map((h, idx) => h.trim() || `Column_${idx + 1}`)
      : expectedColCount >= 6
      ? SCHEMA_COLUMNS.map((c) => c.label)
      : expectedColCount === 3
      ? ['Serial_SN', 'Battery_Serial', 'Branch_Code']
      : ['Serial_SN'];

    if (hasHeader) {
      dataStartIdx = 1;
      normalizedTokens.forEach((token, idx) => {
        if (/stock.*date|date/.test(token) && colMap.stockInDate === undefined) colMap.stockInDate = idx;
        else if (/(battery.*serial|battery.*sn|battery)/.test(token) && colMap.batterySerial === undefined) colMap.batterySerial = idx;
        else if (/(serial.*sn|serial.*num|serial|sn)/.test(token) && !/cycle/.test(token) && colMap.serial === undefined) colMap.serial = idx;
        else if (/(product.*type|hardware.*type|devicetype|type)/.test(token) && colMap.type === undefined) colMap.type = idx;
        else if (/model/.test(token) && colMap.model === undefined) colMap.model = idx;
        else if (/(branch.*code|branch.*id)/.test(token) && colMap.branchCode === undefined) colMap.branchCode = idx;
        else if (/branch.*name/.test(token) && colMap.branchName === undefined) colMap.branchName = idx;
        else if (/branch/.test(token) && colMap.branchCode === undefined) colMap.branchCode = idx;
        else if (/(lifecycle.*stage|stage|status)/.test(token) && colMap.stage === undefined) colMap.stage = idx;
        else if (/(assigned.*staff|staff.*officer|staff.*name|custodian|officer|staff)/.test(token) && colMap.staff === undefined) colMap.staff = idx;
        else if (/(merchant.*name|merchant)/.test(token) && !/merchantid/.test(token) && colMap.merchantName === undefined) colMap.merchantName = idx;
        else if (/(^mid$|merchant.*id)/.test(token) && colMap.mid === undefined) colMap.mid = idx;
        else if (/(^tid$|terminal.*id)/.test(token) && colMap.tid === undefined) colMap.tid = idx;
        else if (/(cycles|redeploy)/.test(token) && colMap.redeployCount === undefined) colMap.redeployCount = idx;
      });
    } else {
      const sample = rows[0];
      if (sample.length >= 6 && /^\d{4}-\d{2}-\d{2}/.test(sample[0])) {
        if (sample.length === 8) {
          colMap = { stockInDate: 0, serial: 1, type: 2, model: 3, batterySerial: 4, branchCode: 5, branchName: 6, stage: 7 };
        } else if (sample.length === 9) {
          colMap = { stockInDate: 0, serial: 1, type: 2, model: 3, batterySerial: 4, branchCode: 5, branchName: 6, stage: 7, staff: 8 };
        } else if (sample.length === 10) {
          colMap = { stockInDate: 0, serial: 1, type: 2, model: 3, batterySerial: 4, branchCode: 5, branchName: 6, stage: 7, staff: 8, merchantName: 9 };
        } else {
          colMap = {
            stockInDate: 0,
            serial: 1,
            type: 2,
            model: 3,
            batterySerial: 4,
            branchCode: 5,
            branchName: 6,
            stage: 7,
            staff: 8,
            merchantName: 9,
            mid: 10,
            tid: 11,
            redeployCount: 12,
          };
        }
      } else if (sample.length === 7) {
        // Exactly 7 columns: Serial_SN, Product_Type, Model, Battery_Serial, Branch_Code, Branch_Name, Lifecycle_Stage
        colMap = {
          serial: 0,
          type: 1,
          model: 2,
          batterySerial: 3,
          branchCode: 4,
          branchName: 5,
          stage: 6,
        };
      } else if (sample.length === 8) {
        // Exactly 8 columns: Serial_SN, Product_Type, Model, Battery_Serial, Branch_Code, Branch_Name, Lifecycle_Stage, Assigned_Staff
        colMap = {
          serial: 0,
          type: 1,
          model: 2,
          batterySerial: 3,
          branchCode: 4,
          branchName: 5,
          stage: 6,
          staff: 7,
        };
      } else if (sample.length === 10) {
        // Exactly 10 columns (TID auto-derived from MID): Serial_SN, Product_Type, Model, Battery_Serial, Branch_Code, Branch_Name, Lifecycle_Stage, Assigned_Staff, Merchant_Name, MID
        colMap = {
          serial: 0,
          type: 1,
          model: 2,
          batterySerial: 3,
          branchCode: 4,
          branchName: 5,
          stage: 6,
          staff: 7,
          merchantName: 8,
          mid: 9,
        };
      } else if (sample.length === 11) {
        // Legacy 11 columns with TID: Serial_SN, Product_Type, Model, Battery_Serial, Branch_Code, Branch_Name, Lifecycle_Stage, Assigned_Staff, Merchant_Name, MID, TID
        colMap = {
          serial: 0,
          type: 1,
          model: 2,
          batterySerial: 3,
          branchCode: 4,
          branchName: 5,
          stage: 6,
          staff: 7,
          merchantName: 8,
          mid: 9,
          tid: 10,
        };
      } else if (sample.length >= 2 && !/^\d{4}-\d{2}-\d{2}/.test(sample[0])) {
        colMap = {
          serial: 0,
          batterySerial: 1,
          branchCode: 2,
        };
      } else {
        colMap = { serial: 0 };
      }
    }

    tableColMapRef.current = colMap;
    const colNumber = (key: string, fallbackCol = 1): number =>
      colMap[key] !== undefined ? colMap[key] + 1 : fallbackCol;
    const colLabel = (key: string, fallbackName: string): string =>
      colMap[key] !== undefined && headerLabels[colMap[key]]
        ? headerLabels[colMap[key]]
        : fallbackName;

    const cell = (row: string[], key: string) => (colMap[key] !== undefined ? row[colMap[key]] || '' : '').trim();
    const parsed: StagedItem[] = [];
    const today = todayPP();

    for (let i = dataStartIdx; i < rows.length; i++) {
      const row = rows[i];
      const csvRowNumber = i + 1; // 1-based row number in the CSV file
      // Skip completely blank lines at the end of the file
      if (row.length === 1 && !row[0].trim()) continue;

      const cellErrors: CsvCellValidationError[] = [];
      const addErr = (
        column: number,
        columnName: string,
        category: CsvCellValidationError['category'],
        message: string
      ) => {
        cellErrors.push({ row: csvRowNumber, column, columnName, category, message });
      };

      // 1. Check Column Count consistency
      if (hasHeader && row.length !== expectedColCount) {
        addErr(
          Math.min(row.length, expectedColCount) || 1,
          'Column_Count',
          'COLUMN_COUNT',
          `Incorrect column count: row has ${row.length} column(s), expected ${expectedColCount} matching header row`
        );
      } else if (!hasHeader && ![1, 2, 3, 7, 8, 9, 10, 11, 12, 13].includes(row.length) && row.length !== expectedColCount) {
        addErr(
          row.length || 1,
          'Column_Count',
          'COLUMN_COUNT',
          `Incorrect column count: row has ${row.length} column(s), expected ${expectedColCount} column(s)`
        );
      }

      // 2. Check Required Field: Serial_SN
      const rawSerial = cell(row, 'serial').toUpperCase();
      if (colMap.serial === undefined) {
        addErr(1, 'Serial_SN', 'MISSING_REQUIRED', 'Missing required column "Serial_SN" in CSV header');
      } else if (!rawSerial) {
        addErr(
          colNumber('serial', 2),
          colLabel('serial', 'Serial_SN'),
          'MISSING_REQUIRED',
          'Missing required field Serial_SN (Hardware Serial Number cannot be empty)'
        );
      } else if (!/^[A-Z0-9_-]{3,40}$/.test(rawSerial)) {
        addErr(
          colNumber('serial', 2),
          colLabel('serial', 'Serial_SN'),
          'INVALID_TYPE',
          `Invalid Serial_SN format "${rawSerial}" (expected 3–40 alphanumeric characters)`
        );
      }

      const serial = rawSerial || `MISSING_SN_ROW_${csvRowNumber}`;

      // 3. Check Product_Type data type
      const rawTypeStr = cell(row, 'type');
      const strictType = parseDeviceTypeStrict(rawTypeStr, serial);
      if (rawTypeStr && !strictType) {
        addErr(
          colNumber('type', 3),
          colLabel('type', 'Product_Type'),
          'INVALID_TYPE',
          `Invalid Product_Type "${rawTypeStr}" (must be "POS Terminal" or "Sound Box")`
        );
      }
      const itemType: 'POS Terminal' | 'Sound Box' = rawTypeStr
        ? strictType || (serial.startsWith('SB') ? 'Sound Box' : 'POS Terminal')
        : deviceKind || strictType || 'POS Terminal';
      if (deviceKind && rawTypeStr && strictType && strictType !== deviceKind) {
        addErr(
          colNumber('type', 3),
          colLabel('type', 'Product_Type'),
          'INVALID_TYPE',
          `This row is a ${strictType}. This upload is for ${deviceKind} only: upload ${strictType} serials from the ${strictType} page`
        );
      }
      const isPos = itemType === 'POS Terminal';
      const rawModel = isPos ? cell(row, 'model') || posModel : 'Q161 Pro';
      const rawBattery = cell(row, 'batterySerial');

      // 4. Check Branch_Code data type & existence
      const { branch: targetBranch, error: branchError } = resolveBranch(cell(row, 'branchCode'));
      if (branchError) {
        addErr(
          colNumber('branchCode', 6),
          colLabel('branchCode', 'Branch_Code'),
          'INVALID_TYPE',
          branchError
        );
      }

      // 5. Check Lifecycle_Stage data type
      const rawStage = cell(row, 'stage');
      const fallbackStage: LifecycleStage = defaultStage;
      const stage = parseStageValue(rawStage, fallbackStage);
      if (!stage) {
        addErr(
          colNumber('stage', 8),
          colLabel('stage', 'Lifecycle_Stage'),
          'INVALID_TYPE',
          `Invalid Lifecycle_Stage "${rawStage}"`
        );
      }

      // 6. Check Stock_In_Date data type (YYYY-MM-DD)
      const rawDate = cell(row, 'stockInDate');
      if (rawDate && !isDate(rawDate)) {
        addErr(
          colNumber('stockInDate', 1),
          colLabel('stockInDate', 'Stock_In_Date'),
          'INVALID_TYPE',
          `Invalid Stock_In_Date "${rawDate}" (must be YYYY-MM-DD calendar date)`
        );
      }
      const stockInDate = isDate(rawDate) ? rawDate : today;

      // Effective stage determination:
      const effectiveStage = stage || fallbackStage;

      // 7. Check Assigned_Staff based on intake cycle & validate strictly with Staff Directory
      const rawStaff = cell(row, 'staff');
      const isStaffRequired =
        effectiveStage === 'CONFIGURING' ||
        effectiveStage === 'COMPLETE' ||
        effectiveStage === 'BRANCH_RESERVE';

      const stageDisplay =
        effectiveStage === 'CONFIGURING'
          ? 'Under Configuring'
          : effectiveStage === 'COMPLETE'
          ? 'Installed Live (COMPLETE)'
          : effectiveStage === 'BRANCH_RESERVE'
          ? 'Branch Staff Reserve'
          : 'HQ Stock';

      if (isStaffRequired && !rawStaff) {
        addErr(
          colNumber('staff', 8),
          colLabel('staff', 'Assigned_Staff'),
          'MISSING_REQUIRED',
          `Missing required Assigned_Staff for ${stageDisplay} device (must match a registered staff in the Staff Directory)`
        );
      }

      let assignedStaff = effectiveStage === 'HQ_STOCK'
        ? (rawStaff || '')
        : (rawStaff || staffLabel);

      if (rawStaff) {
        const staffVal = validateStaffWithBranch(rawStaff, targetBranch, directoryUsers, branches);
        if (!staffVal.valid && staffVal.error) {
          addErr(
            colNumber('staff', 8),
            colLabel('staff', 'Assigned_Staff'),
            'INVALID_TYPE',
            staffVal.error
          );
        } else {
          assignedStaff = staffVal.resolvedStaffName;
        }
      }

      // 8. Check Merchant Information (Merchant_Name, MID, TID) based on cycle
      const rawMerchantName = cell(row, 'merchantName');
      const rawMidInput = cell(row, 'mid');
      const normalizedMidVal = normalizeMid(rawMidInput);
      const rawTidInput = cell(row, 'tid');

      if (rawMidInput && !isValidMidForType(normalizedMidVal, itemType)) {
        addErr(
          colNumber('mid', 11),
          colLabel('mid', 'MID'),
          'INVALID_TYPE',
          midRuleError(normalizedMidVal, itemType) || `Invalid MID "${rawMidInput}"`
        );
      }
      if (rawTidInput && !/^[A-Za-z0-9_-]{4,16}$/.test(rawTidInput)) {
        addErr(
          colNumber('tid', 12),
          colLabel('tid', 'TID'),
          'INVALID_TYPE',
          `Invalid TID "${rawTidInput}" (must be 4–16 alphanumeric characters)`
        );
      }

      if (effectiveStage === 'CONFIGURING' || effectiveStage === 'COMPLETE') {
        // "and if under configuring and live should have merchant information."
        const stageLabel = effectiveStage === 'CONFIGURING' ? 'Under Configuring' : 'Installed Live (COMPLETE)';
        if (!rawMerchantName) {
          addErr(
            colNumber('merchantName', 10),
            colLabel('merchantName', 'Merchant_Name'),
            'MISSING_REQUIRED',
            `Missing required Merchant_Name for ${stageLabel} device`
          );
        }
        if (!rawMidInput) {
          addErr(
            colNumber('mid', 11),
            colLabel('mid', 'MID'),
            'MISSING_REQUIRED',
            `Missing required 15-digit MID for ${stageLabel} device`
          );
        }
      }

      // 9. Check Serial_Cycles_Count data type (non-negative integer)
      const rawCyclesStr = cell(row, 'redeployCount');
      let redeployCount = 0;
      if (rawCyclesStr) {
        if (!/^\d+$/.test(rawCyclesStr)) {
          addErr(
            colNumber('redeployCount', 13),
            colLabel('redeployCount', 'Serial_Cycles_Count'),
            'INVALID_TYPE',
            `Invalid Serial_Cycles_Count "${rawCyclesStr}" (must be a non-negative integer)`
          );
        } else {
          redeployCount = parseInt(rawCyclesStr, 10);
        }
      }

      parsed.push({
        csvRowNumber,
        serial,
        batterySerial: rawBattery,
        model: rawModel,
        type: itemType,
        branchId: targetBranch?.id || cell(row, 'branchCode'),
        branchName: targetBranch?.name || cell(row, 'branchName'),
        staff: assignedStaff,
        stage: effectiveStage,
        stockInDate,
        merchantName: (effectiveStage === 'CONFIGURING' || effectiveStage === 'COMPLETE') ? rawMerchantName : (rawMerchantName || ''),
        mid: (effectiveStage === 'CONFIGURING' || effectiveStage === 'COMPLETE') ? normalizedMidVal : (normalizedMidVal || ''),
        tid: (effectiveStage === 'CONFIGURING' || effectiveStage === 'COMPLETE') ? tidFromMid(normalizedMidVal, rawTidInput) : (rawTidInput || tidFromMid(normalizedMidVal)),
        redeployCount,
        isDuplicate: false,
        error: cellErrors.map((ce) => `Row ${ce.row}, Col ${ce.column} (${ce.columnName}): ${ce.message}`).join('; ') || undefined,
        cellErrors,
      });
    }

    return parsed;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableCsvText, branches, defaultBranch, defaultStage, posModel, sbModel, staffLabel, directoryUsers]);

  // Method B: Parse dual fields for POS Terminal & Sound Box
  const pastedBatch = useMemo(() => {
    const parsed: StagedItem[] = [];
    const today = todayPP();

    const parseLinesForType = (
      raw: string,
      fixedType: 'POS Terminal' | 'Sound Box',
      selectedModel: string
    ) => {
      if (!raw.trim()) return;
      const rows = parseCsv(raw, detectDelimiter(raw.split(/\r?\n/)[0] || ''));

      rows.forEach((parts, rowIdx) => {
        const csvRowNumber = rowIdx + 1;
        const first = (parts[0] || '').trim().toLowerCase();
        if (first.startsWith('serial') || first.startsWith('stock')) return;

        let serial = (parts[0] || '').trim().toUpperCase();
        let batterySerial = '';
        let modelPart = parts[1] || '';
        let branchPart = parts[2] || '';

        if (isDate(parts[0] || '') && parts.length > 1) {
          serial = (parts[1] || '').toUpperCase();
          modelPart = parts[3] || '';
          batterySerial = parts[4] || '';
          branchPart = parts[5] || '';
        } else if (modelPart.toUpperCase().startsWith('BAT-') || modelPart.toUpperCase().startsWith('160525A') || modelPart.toUpperCase().startsWith('SB-BAT')) {
          batterySerial = modelPart.toUpperCase();
          modelPart = parts[2] || '';
          branchPart = parts[3] || '';
        } else if (/^\d{3}$/.test(modelPart)) {
          branchPart = modelPart;
          modelPart = '';
        }

        if (!serial && parts.every((p) => !p.trim())) return;

        const cellErrors: CsvCellValidationError[] = [];
        if (!serial) {
          cellErrors.push({
            row: csvRowNumber,
            column: 1,
            columnName: 'Serial_SN',
            category: 'MISSING_REQUIRED',
            message: 'Missing required Serial_SN',
          });
        }

        const { branch: curBranch, error: branchError } = resolveBranch(branchPart);
        if (branchError && branchPart) {
          cellErrors.push({
            row: csvRowNumber,
            column: 3,
            columnName: 'Branch_Code',
            category: 'INVALID_TYPE',
            message: branchError,
          });
        }

        const targetBranchId = curBranch?.id || defaultBranchId;
        const targetBranchObj = curBranch || defaultBranch;
        const targetStage = defaultStage;

        // Dynamic stock lookup: is this unit currently available in existing stock?
        const inStockDev = inventoryIndex.bySerial.get(serial);
        const isAvailableHqStock = inStockDev && inStockDev.stage === 'HQ_STOCK';

        // Staff assignment: use selected default receiving staff or operator
        const assignedStaff = targetStage === 'BRANCH_RESERVE'
          ? (defaultStaff || staffLabel)
          : (staffLabel);

        // If target stage is BRANCH_RESERVE, validate receiving staff
        if (targetStage === 'BRANCH_RESERVE') {
          if (!assignedStaff) {
            cellErrors.push({
              row: csvRowNumber,
              column: 8,
              columnName: 'Assigned_Staff',
              category: 'MISSING_REQUIRED',
              message: 'Missing required Assigned Receiving Staff for Branch Reserve allocation',
            });
          } else {
            const staffVal = validateStaffWithBranch(assignedStaff, targetBranchObj, directoryUsers, branches);
            if (!staffVal.valid && staffVal.error) {
              cellErrors.push({
                row: csvRowNumber,
                column: 8,
                columnName: 'Assigned_Staff',
                category: 'INVALID_TYPE',
                message: staffVal.error,
              });
            }
          }
        }

        parsed.push({
          csvRowNumber,
          serial: serial || `MISSING_SN_ROW_${csvRowNumber}`,
          batterySerial: inStockDev?.batterySerial || batterySerial,
          model: inStockDev?.model || (fixedType === 'Sound Box' ? 'Q161 Pro' : modelPart || selectedModel),
          type: inStockDev?.type || fixedType,
          branchId: targetBranchId,
          branchName: targetBranchObj?.name || '',
          staff: assignedStaff,
          stage: targetStage,
          stockInDate: today,
          stockOrigin: isAvailableHqStock ? 'EXISTING_HQ_STOCK' : 'NEW_SERIAL',
          isDuplicate: false,
          error: cellErrors.map((ce) => `Row ${ce.row}, Col ${ce.column} (${ce.columnName}): ${ce.message}`).join('; ') || undefined,
          cellErrors,
        });
      });
    };

    if (showPos) parseLinesForType(posPasteText, 'POS Terminal', posModel);
    if (showSb) parseLinesForType(sbPasteText, 'Sound Box', sbModel);

    return parsed;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posPasteText, sbPasteText, posModel, sbModel, defaultBranch, defaultStage, defaultBranchId, defaultStaff, branches, staffLabel, inventoryIndex, directoryUsers, showPos, showSb]);

  const processCsvFile = (file: File) => {
    const sizeKb = (file.size / 1024).toFixed(1);
    setUploadedFileMeta({ name: file.name, size: `${sizeKb} KB` });
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = (evt.target?.result as string) || '';
      setTableCsvText(text);
    };
    reader.onerror = (err) => {
      console.error('Error reading file:', err);
    };
    reader.readAsText(file);
  };

  const handleTableCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    processCsvFile(file);
    if (e.target) e.target.value = '';
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragging) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);

    let file: File | null = null;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      file = e.dataTransfer.files[0];
    } else if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      const item = e.dataTransfer.items[0];
      if (item.kind === 'file') {
        file = item.getAsFile();
      }
    }
    if (!file) return;

    processCsvFile(file);
  };

  const handleClearCsv = () => {
    setTableCsvText('');
    setUploadedFileMeta(null);
  };

  const handleCopyHeaders = (cycleToCopy?: IntakeCycle) => {
    const cycle = cycleToCopy || currentInspectCycle;
    const schema = CYCLE_SCHEMAS[cycle] || CYCLE_SCHEMAS.HQ_STOCK;
    const headerLine = schema.columns.map((c) => c.label).join(',');
    navigator.clipboard.writeText(headerLine);
    setCopiedHeaders(true);
    setTimeout(() => setCopiedHeaders(false), 2000);
  };

  const handleFileUploadForType = (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'POS' | 'SB'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const content = (evt.target?.result as string) || '';
      if (target === 'POS') {
        setPosPasteText((prev) => (prev ? `${prev}\n${content}` : content));
      } else {
        setSbPasteText((prev) => (prev ? `${prev}\n${content}` : content));
      }
    };
    reader.readAsText(file);
    if (e.target) e.target.value = '';
  };

  /** Download sample CSV template tailored strictly for the chosen intake cycle */
  const handleDownloadTemplate = (cycleToDownload?: IntakeCycle) => {
    const cycle = cycleToDownload || activeCycle;
    const schema = CYCLE_SCHEMAS[cycle] || CYCLE_SCHEMAS.HQ_STOCK;
    const rows = [
      schema.columns.map((c) => c.label),
      ...(deviceKind ? schema.sampleRows.filter((r) => r[1] === deviceKind) : schema.sampleRows),
    ];
    const blob = csvFile(rows);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = deviceKind ? schema.filename.replace(/^template_/, deviceKind === 'Sound Box' ? 'template_sound_box_' : 'template_pos_terminal_') : schema.filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  /**
   * The rows for the chosen method, with duplicates flagged against the CURRENT inventory and within the batch,
   * recording exact Row & Column numbers for every duplicate or validation issue.
   */
  const rawStagedItems = method === 'tableCsv' ? tableCsvBatch : pastedBatch;

  // When the database has more rows than the in-memory page (e.g. up to 500,000 rows), query the primary-key B-Tree index
  // for candidate CSV serials so duplicates against the full 500K-row database are flagged with exact Row & Column numbers.
  React.useEffect(() => {
    if (!isOpen || rawStagedItems.length === 0) {
      setServerExistingSerials(new Set());
      return;
    }
    let cancelled = false;
    const candidates = rawStagedItems
      .map((i) => i.serial.trim().toUpperCase())
      .filter((s) => s && !s.startsWith('MISSING_SN_ROW_'));
    if (candidates.length === 0) return;

    const timer = setTimeout(() => {
      checkExistingSerialsOnServer(candidates).then((found) => {
        if (!cancelled) {
          setServerExistingSerials(found);
        }
      });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, rawStagedItems]);

  const activeStagedBatch = useMemo(() => {
    const raw = method === 'tableCsv' ? tableCsvBatch : pastedBatch;
    const firstSeenRowBySerial = new Map<string, number>();
    const firstSeenRowByTid = new Map<string, number>();
    const firstSeenRowByBattery = new Map<string, number>();
    const COL_KEY: Record<string, string> = { TID: 'tid', MID: 'mid', Merchant_Name: 'merchantName', Battery_Serial: 'batterySerial' };
    const colOf = (name: string, fallback: number) => {
      if (method !== 'tableCsv') return 1;
      const idx = tableColMapRef.current[COL_KEY[name]];
      return idx !== undefined ? idx + 1 : fallback;
    };

    return raw.map((item, idx) => {
      const rowNum = item.csvRowNumber || idx + 1;
      const key = item.serial.trim().toUpperCase();
      const inStockDev = inventoryIndex.bySerial.get(key);
      const isAvailableInHqStock = inStockDev && inStockDev.stage === 'HQ_STOCK';
      const isAllocatingToBranch = item.stage === 'BRANCH_RESERVE' || (item.branchId && item.branchId !== '100');
      const isValidHqStockAllocation = isAvailableInHqStock && isAllocatingToBranch;

      const inDb = existingSerials.has(key) && !isValidHqStockAllocation;
      const firstRowInFile = firstSeenRowBySerial.get(key);
      const inFileDup = firstRowInFile !== undefined;
      if (!inFileDup && !key.startsWith('MISSING_SN_ROW_')) {
        firstSeenRowBySerial.set(key, rowNum);
      }

      const isDuplicate = inDb || inFileDup;
      const baseCellErrors = item.cellErrors ? [...item.cellErrors] : [];
      const addIssue = (columnName: string, column: number, message: string, category: CsvCellValidationError['category'] = 'INVALID_TYPE') =>
        baseCellErrors.push({ row: rowNum, column: colOf(columnName, column), columnName, category, message });

      // (22 Nov 2026) The same checks the server makes when saving, so a file that passes here also saves there.
      if (!inDb && !inFileDup && !key.startsWith('MISSING_SN_ROW_')) {
        const isMove = !!isValidHqStockAllocation;
        const hasMerchantInfo = !!((item.mid || '').trim() || (item.merchantName || '').trim());
        // a new HQ / reserve row with merchant details is saved as Under Configuring, which needs both name and MID
        const finalStage = !isMove && (item.stage === 'HQ_STOCK' || item.stage === 'BRANCH_RESERVE') && hasMerchantInfo ? 'CONFIGURING' : item.stage;
        if (!isMove && finalStage === 'CONFIGURING' && item.stage !== 'CONFIGURING') {
          if (!(item.merchantName || '').trim()) addIssue('Merchant_Name', 10, 'A row with a MID is saved as Under Configuring and needs the Merchant_Name too');
          if (!(item.mid || '').trim()) addIssue('MID', 11, 'A row with a merchant name is saved as Under Configuring and needs the 15-digit MID too');
        }
        const tid = !isMove && (finalStage === 'CONFIGURING' || finalStage === 'COMPLETE') ? (item.tid || '').trim() : '';
        if (tid) {
          const firstTidRow = firstSeenRowByTid.get(tid);
          if (firstTidRow !== undefined) addIssue('TID', 12, `TID "${tid}" is twice in the file (first at Row ${firstTidRow})`, 'DUPLICATE_IN_FILE');
          else firstSeenRowByTid.set(tid, rowNum);
          const owner = inventoryIndex.tidOwner.get(tid);
          if (owner && owner.serial.trim().toUpperCase() !== key) {
            addIssue('TID', 12, `TID "${tid}" is already used by ${owner.serial} (${STAGE_META[owner.stage]?.short || owner.stage}${owner.merchantName ? `, ${owner.merchantName}` : ''})`);
          }
        }
        const bat = ((item.batterySerial || (isMove ? inStockDev?.batterySerial : '') || '') as string).trim().toUpperCase();
        if (isRealBattery(bat)) {
          const firstBatRow = firstSeenRowByBattery.get(bat);
          if (firstBatRow !== undefined) addIssue('Battery_Serial', 4, `Battery serial "${bat}" is twice in the file (first at Row ${firstBatRow})`, 'DUPLICATE_IN_FILE');
          else firstSeenRowByBattery.set(bat, rowNum);
          const owner = inventoryIndex.batteryOwner.get(bat);
          if (owner && owner.serial.trim().toUpperCase() !== key) addIssue('Battery_Serial', 4, `Battery serial "${bat}" is already on unit ${owner.serial}`);
        }
      }
      const fromServer = serverRowErrors.get(`${rowNum}|${key}`);
      if (fromServer) baseCellErrors.push(...fromServer);

      if (inFileDup) {
        baseCellErrors.push({
          row: rowNum,
          column: method === 'tableCsv' ? 2 : 1,
          columnName: 'Serial_SN',
          category: 'DUPLICATE_IN_FILE',
          message: `Duplicate serial number "${key}" within batch (first seen at Row ${firstRowInFile})`,
        });
      } else if (inDb) {
        if (!baseCellErrors.some((ce) => ce.category === 'DUPLICATE_IN_DB')) {
          const reserveDetail = inStockDev
            ? `already in ${STAGE_META[inStockDev.stage]?.short || inStockDev.stage} at ${inStockDev.branchName}${inStockDev.merchantName ? ` (${inStockDev.merchantName})` : ''}`
            : 'already in inventory database';
          baseCellErrors.push({
            row: rowNum,
            column: method === 'tableCsv' ? 2 : 1,
            columnName: 'Serial_SN',
            category: 'DUPLICATE_IN_DB',
            message: `Hardware serial "${key}" is ${reserveDetail}`,
          });
        }
      }

      const alreadyInDbMessage = inDb
        ? inStockDev
          ? `Already in ${STAGE_META[inStockDev.stage]?.short || inStockDev.stage} at ${inStockDev.branchName}${inStockDev.merchantName ? ` (${inStockDev.merchantName})` : ''}`
          : 'Already exists in inventory database'
        : undefined;

      const syntaxErrorsOnly = baseCellErrors.filter((ce) => ce.category !== 'DUPLICATE_IN_DB');
      const combinedError =
        syntaxErrorsOnly.map((ce) => `Row ${ce.row}, Col ${ce.column} (${ce.columnName}): ${ce.message}`).join('; ') ||
        (item.error && !item.error.includes('already in') ? item.error : undefined);

      return {
        ...item,
        csvRowNumber: rowNum,
        stockOrigin: item.stockOrigin || (isAvailableInHqStock ? 'EXISTING_HQ_STOCK' : 'NEW_SERIAL'),
        isDuplicate,
        isDuplicateInFile: inFileDup,
        isAlreadyInDb: inDb,
        alreadyInDbMessage,
        error: combinedError,
        cellErrors: baseCellErrors,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, tableCsvBatch, pastedBatch, existingSerials, inventoryIndex, serverRowErrors]);

  /** Flatten all row/column validation issues across the staged batch. */
  const allValidationIssues = useMemo(() => {
    const list: CsvCellValidationError[] = [];
    for (const item of activeStagedBatch) {
      if (item.cellErrors && item.cellErrors.length > 0) {
        list.push(...item.cellErrors);
      }
    }
    return list;
  }, [activeStagedBatch]);

  /** Hard halting validation issues: only intra-batch duplicates and syntax/missing column errors halt upload. Serials already in reserve do NOT halt upload. */
  const haltingValidationIssues = useMemo(() => {
    return allValidationIssues.filter((issue) => issue.category !== 'DUPLICATE_IN_DB');
  }, [allValidationIssues]);

  const isStaffColVisible = useMemo(() => {
    return (
      activeCycle === 'BRANCH_RESERVE' ||
      activeCycle === 'CONFIGURING' ||
      activeCycle === 'COMPLETE' ||
      activeStagedBatch.some((i) => !!i.staff)
    );
  }, [activeCycle, activeStagedBatch]);

  const isMerchantColVisible = useMemo(() => {
    return (
      activeCycle === 'CONFIGURING' ||
      activeCycle === 'COMPLETE' ||
      activeStagedBatch.some((i) => !!i.merchantName || !!i.mid)
    );
  }, [activeCycle, activeStagedBatch]);

  const filteredStagedBatch = useMemo(() => {
    if (stageFilter === 'ALL') return activeStagedBatch;
    return activeStagedBatch.filter((item) => item.stage === stageFilter);
  }, [activeStagedBatch, stageFilter]);
  const previewPageCount = Math.max(1, Math.ceil(filteredStagedBatch.length / PREVIEW_PAGE_ROWS));
  const safePreviewPage = Math.min(previewPage, previewPageCount - 1);
  const displayedStagedBatch = useMemo(
    () => filteredStagedBatch.slice(safePreviewPage * PREVIEW_PAGE_ROWS, (safePreviewPage + 1) * PREVIEW_PAGE_ROWS),
    [filteredStagedBatch, safePreviewPage]
  );
  /** First page that holds a row with a problem (to jump straight to it). */
  const firstProblemPage = useMemo(() => {
    const i = filteredStagedBatch.findIndex((it) => it.error || it.isDuplicateInFile || it.isAlreadyInDb);
    return i < 0 ? -1 : Math.floor(i / PREVIEW_PAGE_ROWS);
  }, [filteredStagedBatch]);
  React.useEffect(() => { setPreviewPage(0); }, [stageFilter, method]);
  // a changed file starts clean: the server's problems were about the previous version
  React.useEffect(() => { setServerRowErrors((m) => (m.size ? new Map() : m)); }, [tableCsvText, posPasteText, sbPasteText, method]);

  const {
    validItems,
    fileDupCount,
    alreadyInDbCount,
    syntaxErrorCount,
    validPosCount,
    validSbCount,
    isUploadHalted,
  } = useMemo(() => {
    const valid = activeStagedBatch.filter(
      (i) => !i.isDuplicateInFile && !i.isAlreadyInDb && !i.error
    );
    const fileDups = activeStagedBatch.filter((i) => i.isDuplicateInFile).length;
    const inDbDups = activeStagedBatch.filter((i) => i.isAlreadyInDb).length;
    const syntaxErrs = activeStagedBatch.filter(
      (i) => !i.isDuplicateInFile && !i.isAlreadyInDb && !!i.error
    ).length;

    // Strict Client-Side Pre-Validation: Only hard syntax errors and intra-file duplicates halt upload completely.
    // Serials already in branch reserve / inventory do NOT halt upload; they are simply marked "Validation: Not OK" in the table.
    const halted = activeStagedBatch.length > 0 && haltingValidationIssues.length > 0;

    return {
      validItems: valid,
      fileDupCount: fileDups,
      alreadyInDbCount: inDbDups,
      syntaxErrorCount: syntaxErrs,
      validPosCount: valid.filter((i) => i.type === 'POS Terminal').length,
      validSbCount: valid.filter((i) => i.type === 'Sound Box').length,
      isUploadHalted: halted,
    };
  }, [activeStagedBatch, haltingValidationIssues]);

  const handleCommit = async () => {
    // Strict Pre-Validation Gate: Never ping the database if any error or duplicate exists in the batch
    if (validItems.length === 0 || isUploadHalted || isCommittingBatches) return;

    const candidatesToCheck = validItems
      .filter((i) => i.stockOrigin !== 'EXISTING_HQ_STOCK')
      .map((i) => i.serial.trim().toUpperCase());
    if (candidatesToCheck.length > 0) {
      const serverDups = await checkExistingSerialsOnServer(candidatesToCheck);
      if (serverDups.size > 0) {
        setServerExistingSerials((prev) => {
          const next = new Set(prev);
          serverDups.forEach((s) => next.add(s));
          return next;
        });
        setCommitNotice(
          `${serverDups.size} new serial(s) already exist in the inventory database. Review the highlighted Row & Column duplicate alert above before uploading.`
        );
        return;
      }
    }

    const stillEligible = validItems.filter((i) => {
      const key = i.serial.trim().toUpperCase();
      if (i.stockOrigin === 'EXISTING_HQ_STOCK') {
        const dev = inventoryIndex.bySerial.get(key);
        return dev && dev.stage === 'HQ_STOCK';
      }
      return !existingSerials.has(key);
    });
    if (stillEligible.length !== validItems.length) {
      setCommitNotice(
        `${validItems.length - stillEligible.length} serial(s) were modified or added to the inventory by someone else while you were reviewing. Please review staged items before uploading.`
      );
      return;
    }

    const cleanPayload = stillEligible.map(
      ({
        isDuplicate: _d,
        isDuplicateInFile: _df,
        isAlreadyInDb: _db,
        alreadyInDbMessage: _adm,
        error: _e,
        cellErrors: _ce,
        csvRowNumber: _r,
        stockOrigin: _so,
        ...rest
      }) => ({
        ...rest,
        serial: rest.serial.trim().toUpperCase(),
      })
    );

    setIsCommittingBatches(true);
    setBatchProgress({
      current: 1,
      total: 1,
      rowsSent: cleanPayload.length,
      totalRows: cleanPayload.length,
    });

    try {
      const result = await Promise.resolve(
        onCommitBatch(cleanPayload, (sent, total) =>
          setBatchProgress({ current: Math.ceil(sent / 2000), total: Math.max(1, Math.ceil(total / 2000)), rowsSent: sent, totalRows: total })
        )
      );
      if (result && !result.ok) {
        // nothing was saved: show the server's problems on their rows and keep the window open
        const byKey = new Map<string, CsvCellValidationError[]>();
        (result.errors || []).forEach((e) => {
          const it = stillEligible[e.row - 1];
          if (!it) return;
          const rowNum = it.csvRowNumber || e.row;
          const k = `${rowNum}|${it.serial.trim().toUpperCase()}`;
          const list = byKey.get(k) || [];
          list.push({ row: rowNum, column: 1, columnName: e.column || 'Row', category: 'INVALID_TYPE', message: `${e.message} (checked on the server)` });
          byKey.set(k, list);
        });
        setServerRowErrors(byKey);
        const n = result.errorCount || result.errors?.length || 0;
        setCommitNotice(
          n > 0
            ? `Nothing was saved: the server found ${n} problem(s)${n > (result.errors?.length || 0) ? ` (first ${result.errors?.length} shown)` : ''}, listed above.`
            : `Nothing was saved: ${result.message || 'the server did not accept the file'}. Please try again.`
        );
        setPreviewPage(0);
        setBatchStep('INPUT');
        return;
      }

      setTableCsvText('');
      setUploadedFileMeta(null);
      setPosPasteText('');
      setSbPasteText('');
      setCommitNotice('');
      onClose();
    } finally {
      setIsCommittingBatches(false);
      setBatchProgress(null);
    }
  };

  const posStats = useMemo(() => {
    if (!posPasteText.trim()) return { total: 0, inHqStock: 0, newSerials: 0, busy: 0 };
    const items = activeStagedBatch.filter((i) => i.type === 'POS Terminal');
    const inHq = items.filter((i) => i.stockOrigin === 'EXISTING_HQ_STOCK' && !i.isAlreadyInDb).length;
    const busy = items.filter((i) => i.isAlreadyInDb).length;
    const news = items.filter((i) => i.stockOrigin === 'NEW_SERIAL' && !i.isAlreadyInDb && !i.error).length;
    return { total: items.length, inHqStock: inHq, newSerials: news, busy };
  }, [posPasteText, activeStagedBatch]);

  const sbStats = useMemo(() => {
    if (!sbPasteText.trim()) return { total: 0, inHqStock: 0, newSerials: 0, busy: 0 };
    const items = activeStagedBatch.filter((i) => i.type === 'Sound Box');
    const inHq = items.filter((i) => i.stockOrigin === 'EXISTING_HQ_STOCK' && !i.isAlreadyInDb).length;
    const busy = items.filter((i) => i.isAlreadyInDb).length;
    const news = items.filter((i) => i.stockOrigin === 'NEW_SERIAL' && !i.isAlreadyInDb && !i.error).length;
    return { total: items.length, inHqStock: inHq, newSerials: news, busy };
  }, [sbPasteText, activeStagedBatch]);

  const inputClass = isLight
    ? 'bg-white border-slate-300 text-slate-900'
    : 'bg-[#181c26] border-slate-700 text-white';

  return (
    <AnimatePresence>
      {isOpen && (
        <RightDrawerFrame
          onClose={onClose}
          zClass="z-50"
          wide
          isLight={isLight}
          busy={isCommittingBatches}
          ariaLabel="Batch Hardware Stock Intake"
        >
        {/* Header matching SIM Card Style */}
        <div className={SIM_HEADER_CLS}>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className={SIM_ICON_BOX_CLS}>
                <FilePlus className="w-4 h-4 text-[#5cc8ff]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-white tracking-tight truncate">
                    Batch {kindLabel} Stock Intake
                  </h3>
                  {deviceKind && (
                    <span data-batch-kind={deviceKind} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${deviceKind === 'Sound Box' ? 'bg-[#a2a5e0]/25 text-white' : 'bg-[#5cc8ff]/20 text-white'}`}>
                      {deviceKind === 'Sound Box' ? <Volume2 className="w-3 h-3" /> : <Cpu className="w-3 h-3" />}
                      {deviceKind} only
                    </span>
                  )}
                  <span className={SIM_HEADER_TAG_CLS}>
                    {method === 'tableCsv' ? 'Table CSV Import' : 'By Hardware Type'}
                  </span>
                </div>
                <p className="text-[11.5px] text-slate-300 mt-0.5 truncate">
                  {deviceKind
                    ? `${deviceKind} serials only · ${otherKind} serials are uploaded from the ${otherKind} page · saved all at once or not at all`
                    : 'Every row checked before upload and again on the server · saved all at once or not at all'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className={SIM_CLOSE_BTN_CLS}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Stepper Progress Bar matching SIM Card */}
        <div className={SIM_SUBHEADER_CLS}>
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setBatchStep('INPUT')}
              className={simStepPillCls(batchStep === 'INPUT', true)}
            >
              <span className={simStepNumCls(batchStep === 'INPUT')}>1</span>
              <span>Stage &amp; Pre-Validate Serials</span>
            </button>

            <ArrowRight className="w-3 h-3 text-slate-300 shrink-0" />

            <button
              type="button"
              onClick={() => {
                if (validItems.length > 0 && !isUploadHalted) setBatchStep('PREVIEW');
              }}
              disabled={validItems.length === 0 || isUploadHalted}
              className={simStepPillCls(batchStep === 'PREVIEW', validItems.length > 0 && !isUploadHalted)}
            >
              <span className={simStepNumCls(batchStep === 'PREVIEW')}>2</span>
              <span>Review &amp; Save (all rows at once)</span>
            </button>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-medium text-slate-500 bg-slate-100 dark:bg-slate-800/60 px-2.5 py-1 rounded-full border border-slate-200/80 dark:border-slate-700/60">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Client-Side Pre-Validation Active</span>
          </div>
        </div>

        {batchStep === 'INPUT' ? (
          <>
            {/* Method Switcher & Intake Metric Strip */}
            <div
              className={`px-6 py-2.5 flex items-center justify-between flex-wrap gap-3 border-b ${
                isLight
                  ? 'bg-slate-50/80 border-slate-200/80'
                  : 'bg-[#131722] border-slate-800/80'
              }`}
            >
              <div className={CAPSULE_TRACK_CLS} role="tablist" aria-label="Import method">
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === 'tableCsv'}
                  onClick={() => setMethod('tableCsv')}
                  className={`relative flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-colors cursor-pointer ${
                    method === 'tableCsv' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                  }`}
                >
                  {method === 'tableCsv' && (
                    <PillMotion
                      layoutId="batch-import-method-pill"
                      aria-hidden
                      transition={SPRING_TAB_PILL}
                      className={CAPSULE_PILL_CLS}
                    />
                  )}
                  <FileSpreadsheet className="w-3.5 h-3.5 relative z-10 text-[#155484] dark:text-sky-400" />
                  <span className="relative z-10">Method A: Table CSV Import</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === 'paste'}
                  onClick={() => setMethod('paste')}
                  className={`relative flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-colors cursor-pointer ${
                    method === 'paste' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                  }`}
                >
                  {method === 'paste' && (
                    <PillMotion
                      layoutId="batch-import-method-pill"
                      aria-hidden
                      transition={SPRING_TAB_PILL}
                      className={CAPSULE_PILL_CLS}
                    />
                  )}
                  <Layers className="w-3.5 h-3.5 relative z-10 text-indigo-500" />
                  <span className="relative z-10">{deviceKind ? `Method B: Paste ${deviceKind} Serials` : 'Method B: By Hardware Type'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 text-xs">
                {showPos && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#184e77]/10 dark:bg-[#184e77]/30 border border-[#184e77]/20 dark:border-[#184e77]/40 text-[#184e77] dark:text-[#5cc8ff] font-mono font-bold text-[11px]">
                  <Cpu className="w-3 h-3 text-[#184e77] dark:text-[#5cc8ff]" />
                  <span>{validPosCount} POS</span>
                </span>
                )}
                {showSb && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#4F518C]/10 dark:bg-[#4F518C]/30 border border-[#4F518C]/20 dark:border-[#4F518C]/40 text-[#4F518C] dark:text-[#a2a5e0] font-mono font-bold text-[11px]">
                  <Volume2 className="w-3 h-3 text-[#4F518C] dark:text-[#a2a5e0]" />
                  <span>{validSbCount} Sound Box</span>
                </span>
                )}
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300 font-mono font-bold text-[11px]">
                  <span>Total: {validItems.length}</span>
                </span>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto flex-col gap-3.5 flex flex-1">
              {/* STRICT CLIENT-SIDE PRE-VALIDATION HALT ALERT */}
              {isUploadHalted && (
                <div
                  role="alert"
                  className="p-4 rounded-2xl border-2 border-rose-500/80 bg-rose-50/95 dark:bg-rose-950/50 text-rose-900 dark:text-rose-100 shadow-md flex flex-col gap-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <Ban className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                          Upload Halted by {serverRowErrors.size ? 'Server Check' : 'Client-Side Pre-Validation'} ({haltingValidationIssues.length} Error{haltingValidationIssues.length === 1 ? '' : 's'} Found)
                        </div>
                        <p className="text-[11px] text-rose-800 dark:text-rose-200 mt-0.5">
                          {serverRowErrors.size ? 'The server checked every row and saved nothing.' : 'Nothing has been sent to the database.'} Fix the exact row and column errors listed below in your CSV and re-upload:
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="max-h-36 overflow-y-auto rounded-xl bg-white/90 dark:bg-slate-900/80 border border-rose-200 dark:border-rose-800/80 p-2.5 font-mono text-[11px] space-y-1">
                    {haltingValidationIssues.slice(0, 50).map((issue, idx) => (
                      <div key={idx} className="flex items-start gap-2 text-rose-700 dark:text-rose-300">
                        <span className="px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-900/60 font-bold shrink-0">
                          Row {issue.row}, Column {issue.column} ({issue.columnName})
                        </span>
                        <span className="font-sans font-medium">{issue.message}</span>
                      </div>
                    ))}
                    {haltingValidationIssues.length > 50 && (
                      <div className="text-rose-600 font-bold pt-1">
                        …and {haltingValidationIssues.length - 50} more validation error(s).
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Target Fallback Stock Location & Stage Bar */}
              <div
                className={`p-4 rounded-2xl border transition-all ${
                  isLight
                    ? 'bg-white/90 border-slate-200/90 shadow-2xs'
                    : 'bg-slate-900/70 border-slate-800 shadow-2xs'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <span className="p-1.5 rounded-lg bg-[#155484]/10 dark:bg-sky-400/10 text-[#155484] dark:text-sky-300">
                      <Building2 className="w-3.5 h-3.5" />
                    </span>
                    <div>
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Default Target Location &amp; Stage
                      </span>
                      <span className="text-[11px] text-slate-400 font-normal ml-2 hidden sm:inline">
                        Applied automatically when omitted in CSV rows
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/60">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
                    <span className="font-semibold">{activeCycleSchema.name}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Fallback Branch
                    </label>
                    <BranchSearch
                      value={defaultBranchId}
                      branches={branches}
                      inputClass={inputClass}
                      onChange={(nextId) => {
                        setDefaultBranchId(nextId);
                        setDefaultStage(nextId === '100' ? 'HQ_STOCK' : 'BRANCH_RESERVE');
                      }}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Fallback Lifecycle Stage
                    </label>
                    <select
                      value={defaultStage}
                      onChange={(e) =>
                        handleSelectStage(e.target.value as LifecycleStage)
                      }
                      className={`w-full rounded-xl px-3 py-1.5 text-xs font-normal border transition ${inputClass}`}
                    >
                      <option value="HQ_STOCK">Admin HQ Stock (Branch Code 100)</option>
                      <option value="BRANCH_RESERVE">Branch Reserve (Stock-In / Allocation)</option>
                      <option value="CONFIGURING">Under Configuring (Merchant Setup)</option>
                      <option value="COMPLETE">Installed Live (Active Store)</option>
                      <option value="LOST">Device Lost / Missing</option>
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        Assigned Receiving Staff
                      </label>
                      {defaultStage === 'BRANCH_RESERVE' && (
                        <span className="text-[9px] font-bold text-rose-500 bg-rose-500/10 px-1 rounded">
                          REQUIRED
                        </span>
                      )}
                    </div>
                    <select
                      value={defaultStaff}
                      onChange={(e) => setDefaultStaff(e.target.value)}
                      className={`w-full rounded-xl px-3 py-1.5 text-xs font-normal border transition ${inputClass}`}
                    >
                      <option value="">-- Select Receiving Staff --</option>
                      {branchStaffOptions.map((s: any) => (
                        <option key={s.uid || s.name} value={s.name}>
                          {s.name} {s.empId ? `(${s.empId})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Sleek inline guidance strip */}
                <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-semibold text-slate-700 dark:text-slate-300 shrink-0">{activeCycleSchema.name}:</span>
                    <span className="truncate">{activeCycleSchema.description}</span>
                  </div>
                  <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 shrink-0">
                    {activeCycleSchema.badge.replace(/REQUIRED/g, 'Required').replace(/DYNAMICALLY/g, 'Dynamically')}
                  </span>
                </div>
              </div>

              {/* METHOD A: TABLE CSV FILE UPLOAD & TEMPLATE */}
              {method === 'tableCsv' && (
                <div className="flex flex-col gap-2.5">
                  {/* Clean Upload Dropzone */}
                  <div
                    onDragEnter={handleDragEnter}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`relative overflow-hidden p-4 rounded-2xl border-2 border-dashed transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-between gap-3.5 select-none ${
                      isDragging
                        ? 'border-[#155484] dark:border-sky-400 bg-sky-50 dark:bg-sky-950/40 ring-4 ring-sky-500/20 scale-[1.01]'
                        : isLight
                        ? 'border-slate-300/80 bg-slate-50/60 hover:bg-slate-100/70 hover:border-slate-400'
                        : 'border-slate-700/80 bg-slate-900/40 hover:bg-slate-900/70 hover:border-slate-600'
                    }`}
                  >
                    {/* Active Drag Overlay */}
                    {isDragging && (
                      <div className="absolute inset-0 z-20 flex items-center justify-center gap-3 bg-[#155484]/90 dark:bg-[#114670]/95 text-white backdrop-blur-xs font-bold text-sm pointer-events-none animate-in fade-in duration-150">
                        <Upload className="w-6 h-6 animate-bounce text-sky-300" />
                        <span>Drop your CSV or TXT file here to upload</span>
                      </div>
                    )}

                    <div className={`flex items-center gap-3 w-full sm:w-auto ${isDragging ? 'pointer-events-none' : ''}`}>
                      <div className="p-2.5 rounded-xl bg-[#155484] text-white shadow-xs shrink-0">
                        <Upload className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                          <span>{deviceKind ? `Upload ${deviceKind} CSV File` : 'Upload Table CSV File'}</span>
                          {uploadedFileMeta && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 text-[10px] font-mono font-medium">
                              <FileText className="w-3 h-3" />
                              <span className="truncate max-w-[140px]">{uploadedFileMeta.name}</span>
                              <span className="opacity-60">({uploadedFileMeta.size})</span>
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Drag &amp; drop <code>.csv</code> file or click to browse. Validated client-side before any write.
                        </p>
                      </div>
                    </div>

                    <div
                      className={`flex items-center gap-2 flex-wrap shrink-0 w-full sm:w-auto justify-end ${
                        isDragging ? 'pointer-events-none' : ''
                      }`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".csv,.txt"
                        onChange={handleTableCsvFileUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                        className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] shadow-2xs transition cursor-pointer flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Browse File</span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownloadTemplate(activeCycle);
                        }}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-2xs transition-all active:scale-[0.985] cursor-pointer flex items-center gap-1.5"
                        title={`Download ${activeCycleSchema.name} CSV template (${activeCycleSchema.columns.length} columns)`}
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>Download Template</span>
                        <span className="text-[10px] font-mono opacity-60">({activeCycleSchema.columns.length} Cols)</span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowSchemaGuide(!showSchemaGuide);
                        }}
                        className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shadow-2xs transition-all active:scale-[0.985] cursor-pointer flex items-center gap-1"
                        title="Toggle column requirements and schemas"
                      >
                        <span>{showSchemaGuide ? 'Hide Schema' : 'Schema Guide'}</span>
                        {showSchemaGuide ? (
                          <ChevronUp className="w-3 h-3 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-3 h-3 text-slate-400" />
                        )}
                      </button>

                      {tableCsvText && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleClearCsv();
                          }}
                          className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer flex items-center gap-1"
                          title="Clear CSV Content"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Integrated Schema Guide Drawer */}
                  {showSchemaGuide && (
                    <div
                      className={`rounded-2xl border p-3.5 transition-all flex flex-col gap-2.5 animate-in fade-in duration-150 ${
                        isLight
                          ? 'bg-slate-50/80 border-slate-200/90 text-slate-700'
                          : 'bg-slate-900/60 border-slate-800 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        {/* Cycle Switcher Tabs */}
                        <div className={`${CAPSULE_TRACK_COMPACT_CLS} overflow-x-auto text-xs`} role="tablist" aria-label="Intake cycle schema">
                          {(['HQ_STOCK', 'BRANCH_RESERVE', 'CONFIGURING', 'COMPLETE'] as IntakeCycle[]).map((cKey) => {
                            const cDef = CYCLE_SCHEMAS[cKey];
                            const isSelected = activeCycle === cKey;
                            const cycleDot =
                              cKey === 'HQ_STOCK' ? 'bg-slate-500' :
                              cKey === 'BRANCH_RESERVE' ? 'bg-sky-500' :
                              cKey === 'CONFIGURING' ? 'bg-amber-500' :
                              'bg-emerald-500';
                            return (
                              <button
                                key={cKey}
                                type="button"
                                role="tab"
                                aria-selected={isSelected}
                                onClick={() => handleSelectStage(cKey)}
                                className={`relative px-2.5 py-1 rounded-full text-[11px] transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                                  isSelected ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                                }`}
                              >
                                {isSelected && (
                                  <PillMotion
                                    layoutId="batch-cycle-schema-pill"
                                    aria-hidden
                                    transition={SPRING_TAB_PILL}
                                    className={CAPSULE_PILL_CLS}
                                  />
                                )}
                                <span className={`w-1.5 h-1.5 rounded-full relative z-10 shrink-0 ${cycleDot}`} aria-hidden />
                                <span className="relative z-10">{cDef.tag}</span>
                                <span className="relative z-10 text-[10px] opacity-75">({cDef.columns.length} Cols)</span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCopyHeaders(currentInspectCycle)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-400 transition flex items-center gap-1 cursor-pointer shadow-2xs"
                            title={`Copy ${currentInspectSchema.tag} column headers to clipboard`}
                          >
                            {copiedHeaders ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-500" />
                                <span className="text-emerald-600 dark:text-emerald-400">Copied!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3 text-slate-400" />
                                <span>Copy Headers</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadTemplate(currentInspectCycle)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#155484] dark:text-sky-400 hover:border-slate-400 transition flex items-center gap-1 cursor-pointer shadow-2xs"
                          >
                            <FileSpreadsheet className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            <span>Download {currentInspectSchema.tag} CSV</span>
                          </button>
                        </div>
                      </div>

                      {/* Cycle Description Note */}
                      <div className="text-[11px] text-slate-500 bg-white/70 dark:bg-slate-800/50 p-2 rounded-xl border border-slate-200/50 dark:border-slate-700/50 flex items-center gap-1.5">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">{currentInspectSchema.name}:</span>
                        <span className="truncate">{currentInspectSchema.description}</span>
                      </div>

                      {/* Columns Grid */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5 font-mono text-[10px]">
                        {currentInspectSchema.columns.map((col, idx) => (
                          <div
                            key={col.id}
                            className="p-1.5 rounded-lg bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 flex flex-col gap-0.5"
                          >
                            <div className="flex items-center justify-between text-slate-900 dark:text-white font-bold">
                              <span className="truncate">{idx + 1}. {col.label}</span>
                              {col.req ? (
                                <span className="text-[9px] font-sans font-bold text-rose-600 dark:text-rose-400">
                                  REQUIRED
                                </span>
                              ) : (
                                <span className="text-[9px] font-sans text-slate-400">
                                  OPTIONAL
                                </span>
                              )}
                            </div>
                            <span className="text-[9px] font-sans text-slate-400 truncate">
                              {col.desc}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* METHOD B: 2 DEDICATED FIELDS (POS Terminal & Sound Box) */}
              {method === 'paste' && (
                <div className={`grid grid-cols-1 gap-4 ${deviceKind ? '' : 'md:grid-cols-2'}`}>
                  {/* Field 1: POS Terminal */}
                  {showPos && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingPos(true);
                    }}
                    onDragEnter={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingPos(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingPos(false);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingPos(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (evt) => {
                          const content = (evt.target?.result as string) || '';
                          setPosPasteText((prev) => (prev ? `${prev}\n${content}` : content));
                        };
                        reader.readAsText(file);
                      }
                    }}
                    className={`relative p-4 rounded-2xl border transition-all ${
                      isDraggingPos
                        ? 'border-sky-500 bg-sky-500/10 ring-2 ring-sky-500/40 shadow-lg'
                        : isLight ? 'border-slate-200/90 bg-white/90 shadow-2xs' : 'border-slate-800 bg-slate-900/70 shadow-2xs'
                    } flex flex-col gap-3`}
                  >
                    {isDraggingPos && (
                      <div className="absolute inset-0 z-20 rounded-2xl bg-sky-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-4 text-center border-2 border-dashed border-sky-400">
                        <Upload className="w-8 h-8 text-sky-400 animate-bounce mb-1" />
                        <span className="text-xs font-bold text-white">Drop POS Serials / CSV File Here</span>
                        <span className="text-[10px] text-sky-200">Auto-populates serials into Field 1</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 rounded-lg bg-[#184e77] text-white">
                          <Cpu className="w-4 h-4" />
                        </span>
                        <div>
                          <div className="text-xs font-extrabold text-[#184e77] dark:text-[#5cc8ff]">
                            {deviceKind ? 'POS Terminal Serials' : 'Field 1: POS Terminal Serials'}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Type: POS Terminal
                          </div>
                        </div>
                      </div>
                      <label className="cursor-pointer text-[11px] font-bold text-[#133e5e] hover:underline flex items-center gap-1 bg-white px-2.5 py-1 rounded-lg border border-slate-200 shadow-2xs">
                        <Upload className="w-3 h-3" />
                        <span>Upload File</span>
                        <input
                          type="file"
                          accept=".csv,.txt"
                          onChange={(e) => handleFileUploadForType(e, 'POS')}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">
                        POS Terminal Model
                      </label>
                      <select
                        value={posModel}
                        onChange={(e) => setPosModel(e.target.value)}
                        className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-normal border ${inputClass}`}
                      >
                        <option value="Wizar POS Q2 Pro">Wizar POS Q2 Pro</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Enter POS Terminal Serials (1 per line or table row)
                      </label>
                      <textarea
                        rows={4}
                        value={posPasteText}
                        onChange={(e) => setPosPasteText(e.target.value)}
                        placeholder={'WP5400PQ23200297\nWP5400PQ23200298, 160525A0005710, 100'}
                        className={`w-full rounded-xl p-3 text-xs font-mono placeholder-slate-400 focus:outline-none focus:border-[#133e5e] border ${inputClass}`}
                      />
                    </div>

                    {posPasteText.trim() && (
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold flex-wrap pt-0.5">
                        <span className="text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          <strong>{posStats.inHqStock}</strong> in HQ Stock
                        </span>
                        <span className="text-sky-700 dark:text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded-md border border-sky-500/20 flex items-center gap-1">
                          <FilePlus className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                          <strong>{posStats.newSerials}</strong> New Serials
                        </span>
                        {posStats.busy > 0 && (
                          <span className="text-amber-700 dark:text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                            <strong>{posStats.busy}</strong> In Another Stage
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  )}
                  {/* Field 2: Sound Box */}
                  {showSb && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingSb(true);
                    }}
                    onDragEnter={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingSb(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingSb(false);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingSb(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (evt) => {
                          const content = (evt.target?.result as string) || '';
                          setSbPasteText((prev) => (prev ? `${prev}\n${content}` : content));
                        };
                        reader.readAsText(file);
                      }
                    }}
                    className={`relative p-4 rounded-2xl border transition-all ${
                      isDraggingSb
                        ? 'border-sky-500 bg-sky-500/10 ring-2 ring-sky-500/40 shadow-lg'
                        : isLight ? 'border-slate-200/90 bg-white/90 shadow-2xs' : 'border-slate-800 bg-slate-900/70 shadow-2xs'
                    } flex flex-col gap-3`}
                  >
                    {isDraggingSb && (
                      <div className="absolute inset-0 z-20 rounded-2xl bg-sky-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-4 text-center border-2 border-dashed border-sky-400">
                        <Upload className="w-8 h-8 text-sky-400 animate-bounce mb-1" />
                        <span className="text-xs font-bold text-white">Drop Sound Box Serials / CSV File Here</span>
                        <span className="text-[10px] text-sky-200">Auto-populates serials into Field 2</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 rounded-lg bg-[#4F518C] text-white">
                          <Volume2 className="w-4 h-4" />
                        </span>
                        <div>
                          <div className="text-xs font-extrabold text-[#4F518C] dark:text-[#a2a5e0]">
                            {deviceKind ? 'Sound Box Serials' : 'Field 2: Sound Box Serials'}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Type: Sound Box
                          </div>
                        </div>
                      </div>
                      <label className="cursor-pointer text-[11px] font-bold text-[#133e5e] hover:underline flex items-center gap-1 bg-white px-2.5 py-1 rounded-lg border border-slate-200 shadow-2xs">
                        <Upload className="w-3 h-3" />
                        <span>Upload File</span>
                        <input
                          type="file"
                          accept=".csv,.txt"
                          onChange={(e) => handleFileUploadForType(e, 'SB')}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">
                        Sound Box Model
                      </label>
                      <select
                        value={sbModel}
                        onChange={(e) => setSbModel(e.target.value)}
                        className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-normal border ${inputClass}`}
                      >
                        <option value="Q161 Pro">Q161 Pro</option>
                        <option value="SB-Max">SB-Max</option>
                        <option value="SB-Standard">SB-Standard</option>
                        <option value="SB-Mini">SB-Mini</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Enter Sound Box Serials (1 per line or table row)
                      </label>
                      <textarea
                        rows={4}
                        value={sbPasteText}
                        onChange={(e) => setSbPasteText(e.target.value)}
                        placeholder={'SB-00071\nSB-00072, BAT-SB-00072, 100'}
                        className={`w-full rounded-xl p-3 text-xs font-mono placeholder-slate-400 focus:outline-none focus:border-[#133e5e] border ${inputClass}`}
                      />
                    </div>

                    {sbPasteText.trim() && (
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold flex-wrap pt-0.5">
                        <span className="text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          <strong>{sbStats.inHqStock}</strong> in HQ Stock
                        </span>
                        <span className="text-sky-700 dark:text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded-md border border-sky-500/20 flex items-center gap-1">
                          <FilePlus className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                          <strong>{sbStats.newSerials}</strong> New Serials
                        </span>
                        {sbStats.busy > 0 && (
                          <span className="text-amber-700 dark:text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                            <strong>{sbStats.busy}</strong> In Another Stage
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  )}
                </div>
              )}

              {/* Staged Output Table (Matches Inventory Table Format) */}
              <div
                onDragEnter={method === 'tableCsv' ? handleDragEnter : undefined}
                onDragOver={method === 'tableCsv' ? handleDragOver : undefined}
                onDragLeave={method === 'tableCsv' ? handleDragLeave : undefined}
                onDrop={method === 'tableCsv' ? handleDrop : undefined}
                className={`border rounded-2xl overflow-hidden shadow-2xs transition-all ${
                  isDragging && method === 'tableCsv' ? 'ring-2 ring-[#155484] border-[#155484]' : ''
                } ${
                  isLight ? 'border-slate-200/90' : 'border-slate-800'
                }`}
              >
                <div
                  className={`px-4 py-2.5 border-b flex items-center justify-between text-xs flex-wrap gap-2.5 ${
                    isLight
                      ? 'bg-slate-50/80 border-slate-200/90 text-slate-800'
                      : 'bg-slate-900/90 border-slate-800 text-white'
                  }`}
                >
                  <div className="font-bold flex items-center gap-2 flex-wrap">
                    <span className="p-1 rounded-lg bg-[#155484]/10 dark:bg-sky-400/10 text-[#155484] dark:text-sky-300">
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                    </span>
                    <span className="text-slate-800 dark:text-slate-200 font-bold">
                      Staged Inventory Table Live Preview
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/60">
                      {activeCycleSchema.tag} Schema ({activeCycleSchema.columns.length} Cols)
                    </span>
                    {activeStagedBatch.length > 0 ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <span>{validItems.length} valid / {activeStagedBatch.length} read</span>
                        <span className="opacity-60">({validPosCount} POS, {validSbCount} SB)</span>
                        {activeStagedBatch.some((i) => i.stockOrigin === 'EXISTING_HQ_STOCK') && (
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                            · {activeStagedBatch.filter((i) => i.stockOrigin === 'EXISTING_HQ_STOCK').length} in HQ
                          </span>
                        )}
                        {activeStagedBatch.some((i) => i.stockOrigin === 'NEW_SERIAL') && (
                          <span className="text-sky-600 dark:text-sky-400 font-bold">
                            · {activeStagedBatch.filter((i) => i.stockOrigin === 'NEW_SERIAL').length} new
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono text-slate-400 bg-white/60 dark:bg-slate-800/60 px-2 py-0.5 rounded-md border border-slate-200/60 dark:border-slate-700/60">
                        0 items staged
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {activeStagedBatch.length > 0 && (
                      <div
                        className={`${CAPSULE_TRACK_CLS} text-[11px] overflow-x-auto no-scrollbar`}
                        role="tablist"
                        aria-label="Stage filter"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={stageFilter === 'ALL'}
                          onClick={() => setStageFilter('ALL')}
                          className={`relative px-2.5 py-1 rounded-full transition-colors cursor-pointer select-none outline-none inline-flex items-center gap-1.5 ${
                            stageFilter === 'ALL' ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                          }`}
                        >
                          {stageFilter === 'ALL' && (
                            <PillMotion
                              layoutId="batch-stage-filter-pill"
                              aria-hidden
                              className={CAPSULE_PILL_CLS}
                              transition={SPRING_TAB_PILL}
                            />
                          )}
                          <span className="w-2 h-2 rounded-full relative z-10 shrink-0 bg-[#004e75]" aria-hidden />
                          <span className="relative z-10">All ({activeStagedBatch.length})</span>
                        </button>
                        {(['HQ_STOCK', 'BRANCH_RESERVE', 'CONFIGURING', 'COMPLETE'] as IntakeCycle[]).map((cKey) => {
                          const count = activeStagedBatch.filter((i) => i.stage === cKey).length;
                          if (count === 0) return null;
                          const cDef = CYCLE_SCHEMAS[cKey];
                          const isActive = stageFilter === cKey;
                          const stageDot =
                            cKey === 'HQ_STOCK' ? 'bg-slate-500' :
                            cKey === 'BRANCH_RESERVE' ? 'bg-sky-500' :
                            cKey === 'CONFIGURING' ? 'bg-amber-500' :
                            'bg-emerald-500';
                          return (
                            <button
                              key={cKey}
                              type="button"
                              role="tab"
                              aria-selected={isActive}
                              onClick={() => setStageFilter(cKey)}
                              className={`relative px-2.5 py-1 rounded-full transition-colors cursor-pointer select-none outline-none inline-flex items-center gap-1.5 ${
                                isActive ? CAPSULE_BTN_ACTIVE_CLS : CAPSULE_BTN_INACTIVE_CLS
                              }`}
                            >
                              {isActive && (
                                <PillMotion
                                  layoutId="batch-stage-filter-pill"
                                  aria-hidden
                                  className={CAPSULE_PILL_CLS}
                                  transition={SPRING_TAB_PILL}
                                />
                              )}
                              <span className={`w-2 h-2 rounded-full relative z-10 shrink-0 ${stageDot}`} aria-hidden />
                              <span className="relative z-10">{cDef.tag} ({count})</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {fileDupCount > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1 text-[11px] bg-rose-500/10 px-2 py-0.5 rounded-full border border-rose-500/20">
                        <AlertCircle className="w-3.5 h-3.5" />
                        {fileDupCount} duplicate(s) in batch halt upload
                      </span>
                    )}
                    {syntaxErrorCount > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1 text-[11px] bg-rose-500/10 px-2 py-0.5 rounded-full border border-rose-500/20">
                        <AlertCircle className="w-3.5 h-3.5" />
                        {syntaxErrorCount} syntax error(s) halt upload
                      </span>
                    )}
                    {alreadyInDbCount > 0 && (
                      <span className="text-amber-700 dark:text-amber-300 font-semibold flex items-center gap-1 text-[11px] bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        {alreadyInDbCount} already in inventory (Validation: Not OK)
                      </span>
                    )}
                  </div>
                </div>

                {(previewPageCount > 1 || firstProblemPage >= 0) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px] border-b border-slate-200/70 dark:border-slate-700/60" aria-label="Preview pages">
                    <span className="text-slate-500 dark:text-slate-400">
                      Rows {filteredStagedBatch.length ? safePreviewPage * PREVIEW_PAGE_ROWS + 1 : 0}–{Math.min(filteredStagedBatch.length, (safePreviewPage + 1) * PREVIEW_PAGE_ROWS)} of {filteredStagedBatch.length.toLocaleString('en-US')}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {firstProblemPage >= 0 && firstProblemPage !== safePreviewPage && (
                        <button type="button" onClick={() => setPreviewPage(firstProblemPage)}
                          className="px-2.5 py-1 rounded-lg border border-rose-300 text-rose-600 dark:text-rose-300 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer">
                          Go to first problem
                        </button>
                      )}
                      {previewPageCount > 1 && (
                        <>
                          <button type="button" aria-label="Previous rows" disabled={safePreviewPage === 0} onClick={() => setPreviewPage(safePreviewPage - 1)}
                            className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                          <span className="tabular-nums font-semibold text-slate-700 dark:text-slate-200">Page {safePreviewPage + 1} / {previewPageCount}</span>
                          <button type="button" aria-label="Next rows" disabled={safePreviewPage >= previewPageCount - 1} onClick={() => setPreviewPage(safePreviewPage + 1)}
                            className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
                <div className="overflow-auto min-h-[240px] max-h-[62vh]">
                  <table className="w-full text-left text-xs min-w-[700px]">
                    <thead className="glass-table-thead text-[10px] uppercase font-extrabold text-white sticky top-0 z-10">
                      <tr>
                        <th className="py-2.5 px-3">Row</th>
                        <th className="py-2.5 px-3">Serial Number</th>
                        <th className="py-2.5 px-3">Device Type</th>
                        <th className="py-2.5 px-3">Model</th>
                        <th className="py-2.5 px-3">Battery Serial</th>
                        <th className="py-2.5 px-3">Branch Name &amp; Code</th>
                        <th className="py-2.5 px-3">Lifecycle Stage</th>
                        {isStaffColVisible && <th className="py-2.5 px-3">Assigned Staff</th>}
                        {isMerchantColVisible && <th className="py-2.5 px-3">Merchant / MID</th>}
                        <th className="py-2.5 px-3 text-right">Pre-Validation</th>
                      </tr>
                    </thead>
                    <tbody
                      className={`divide-y ${
                        isLight ? 'divide-slate-100 bg-white' : 'divide-slate-800/60 bg-[#12151e]'
                      }`}
                    >
                      {displayedStagedBatch.map((item, idx) => (
                        <tr
                          key={`${item.serial}-${idx}`}
                          className={
                            item.error || item.isDuplicateInFile
                              ? 'bg-rose-50/60 dark:bg-rose-950/20'
                              : item.isAlreadyInDb
                              ? 'bg-rose-50/40 dark:bg-rose-950/15'
                              : isLight
                              ? 'hover:bg-slate-50'
                              : 'hover:bg-slate-800/30'
                          }
                        >
                          <td className="py-1.5 px-3 font-mono text-slate-400">
                            #{item.csvRowNumber || idx + 1}
                          </td>
                          <td
                            className={`py-1.5 px-3 font-mono font-normal whitespace-nowrap ${
                              isLight ? 'text-slate-700' : 'text-slate-200'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span>{item.serial}</span>
                              {item.stockOrigin === 'EXISTING_HQ_STOCK' && (
                                <span className="text-[9px] px-1.5 py-0.2 rounded font-sans font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                                  ✓ In HQ Stock
                                </span>
                              )}
                              {item.stockOrigin === 'NEW_SERIAL' && (
                                <span className="text-[9px] px-1.5 py-0.2 rounded font-sans font-bold bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/25">
                                  + New
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {item.type === 'POS Terminal' ? (
                                <Cpu className="w-3.5 h-3.5 text-[#184e77] shrink-0" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5 text-[#4F518C] shrink-0" />
                              )}
                              <span
                                className={`font-bold text-xs ${
                                  item.type === 'Sound Box' ? 'text-[#4F518C]' : 'text-[#184e77]'
                                }`}
                              >
                                {item.type}
                              </span>
                            </div>
                          </td>
                          <td
                            className={`py-1.5 px-3 font-semibold whitespace-nowrap ${
                              isLight ? 'text-slate-800' : 'text-slate-300'
                            }`}
                          >
                            {item.model}
                          </td>
                          <td className="py-1.5 px-3 font-mono font-semibold text-[#155484] dark:text-sky-300 whitespace-nowrap">
                            {item.batterySerial || '—'}
                          </td>
                          <td
                            className={`py-1.5 px-3 whitespace-nowrap ${
                              isLight ? 'text-slate-700' : 'text-slate-300'
                            }`}
                          >
                            <span>{item.branchName}</span>
                            <span className="font-mono text-slate-400 ml-1 text-[11px]">
                              (Code {item.branchId})
                            </span>
                          </td>
                          <td className="py-1.5 px-3 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                              item.stage === 'HQ_STOCK'
                                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/60'
                                : item.stage === 'BRANCH_RESERVE'
                                ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/60'
                                : item.stage === 'CONFIGURING'
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60'
                                : item.stage === 'COMPLETE'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}>
                              {STAGE_META[item.stage]?.short || item.stage}
                            </span>
                          </td>
                          {isStaffColVisible && (
                            <td className="py-1.5 px-3 whitespace-nowrap">
                              {item.staff ? (
                                <div className="flex items-center gap-1 text-slate-800 dark:text-slate-200 font-semibold">
                                  <UserIcon className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                  <span>{item.staff}</span>
                                </div>
                              ) : item.stage === 'BRANCH_RESERVE' || item.stage === 'CONFIGURING' || item.stage === 'COMPLETE' ? (
                                <span className="text-rose-600 dark:text-rose-400 font-bold text-[11px] flex items-center gap-1 bg-rose-500/10 px-1.5 py-0.5 rounded-md border border-rose-500/20">
                                  <AlertCircle className="w-3 h-3" /> Missing Staff
                                </span>
                              ) : (
                                <span className="text-slate-400 italic text-[11px]">Unassigned (HQ Stock)</span>
                              )}
                            </td>
                          )}
                          {isMerchantColVisible && (
                            <td className="py-1.5 px-3 whitespace-nowrap text-slate-500">
                              {item.merchantName ? (
                                <div className="flex flex-col">
                                  <span className="font-bold text-slate-800 dark:text-slate-200 truncate max-w-[140px]">
                                    {item.merchantName}
                                  </span>
                                  {item.mid && (
                                    <span className="text-[10px] font-mono text-slate-400">
                                      MID: {item.mid}
                                    </span>
                                  )}
                                </div>
                              ) : (item.stage === 'CONFIGURING' || item.stage === 'COMPLETE') ? (
                                <span className="text-rose-600 dark:text-rose-400 font-bold text-[11px] flex items-center gap-1 bg-rose-500/10 px-1.5 py-0.5 rounded-md border border-rose-500/20">
                                  <AlertCircle className="w-3 h-3" /> Missing Merchant
                                </span>
                              ) : (
                                <span className="text-slate-400 italic text-[11px]">Unassigned (Stock)</span>
                              )}
                            </td>
                          )}
                          <td className="py-1.5 px-3 text-right whitespace-nowrap">
                            {item.isAlreadyInDb ? (
                              <span
                                title={item.alreadyInDbMessage}
                                className="text-rose-600 dark:text-rose-400 font-bold text-[10px] px-2.5 py-0.5 rounded-full bg-rose-500/10 border border-rose-500/25 inline-flex items-center gap-1 max-w-[340px] truncate align-middle"
                              >
                                <AlertCircle className="w-3 h-3 shrink-0" />
                                <span className="truncate">
                                  Validation: Not OK — {item.alreadyInDbMessage || 'Already in Branch Reserve'}
                                </span>
                              </span>
                            ) : item.isDuplicateInFile ? (
                              <span
                                title="Duplicate serial within uploaded batch"
                                className="text-rose-600 dark:text-rose-400 font-bold text-[10px] px-2.5 py-0.5 rounded-full bg-rose-500/10 border border-rose-500/25 inline-flex items-center gap-1"
                              >
                                <AlertCircle className="w-3 h-3 shrink-0" />
                                <span>Validation: Not OK — Duplicate in batch</span>
                              </span>
                            ) : item.error ? (
                              <span
                                title={item.error}
                                className="text-rose-600 dark:text-rose-400 font-bold text-[10px] px-2.5 py-0.5 rounded-full bg-rose-500/10 border border-rose-500/25 inline-flex items-center gap-1 max-w-[340px] truncate align-middle"
                              >
                                <AlertCircle className="w-3 h-3 shrink-0" />
                                <span className="truncate">Validation: Not OK — {item.error}</span>
                              </span>
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400 font-bold text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                <span>Validated OK</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}

                      {displayedStagedBatch.length === 0 && (
                        <tr>
                          <td
                            colSpan={7 + (isStaffColVisible ? 1 : 0) + (isMerchantColVisible ? 1 : 0) + 1}
                            className="py-14 text-center text-slate-400 text-xs"
                          >
                            <div className="flex flex-col items-center justify-center gap-2 max-w-sm mx-auto">
                              <div className="w-10 h-10 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-400 dark:text-slate-500 shadow-2xs">
                                <FileSpreadsheet className="w-5 h-5 text-slate-400" />
                              </div>
                              <p className="font-semibold text-slate-700 dark:text-slate-200 text-xs">
                                {activeStagedBatch.length > 0
                                  ? `No entries staged matching ${activeCycleSchema.name}`
                                  : `No entries staged yet for ${activeCycleSchema.name}`}
                              </p>
                              <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-normal">
                                {activeStagedBatch.length > 0
                                  ? 'Switch the stage filter pills above to view other staged records'
                                  : method === 'tableCsv'
                                  ? `Upload or drop your ${activeCycleSchema.tag} CSV file above to preview serials`
                                  : 'Paste serial numbers in the text areas above to stage inventory'}
                              </p>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Step 1 Footer */}
            <div
              className={`border-t px-6 py-3 flex items-center justify-between text-xs ${
                isLight
                  ? 'bg-slate-50/90 border-slate-200/80'
                  : 'bg-[#0e111a] border-slate-800/80'
              }`}
            >
              <div className="flex items-center gap-2">
                {isUploadHalted ? (
                  <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-bold text-xs bg-rose-500/10 px-2.5 py-1 rounded-lg border border-rose-500/20">
                    <Ban className="w-3.5 h-3.5" />
                    <span>Upload halted: fix {haltingValidationIssues.length} row/column error(s) in CSV to proceed</span>
                  </span>
                ) : validItems.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-bold text-xs bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {validItems.length} pre-validated serials ready (saved in one step)
                    </span>
                    {alreadyInDbCount > 0 && (
                      <span className="text-amber-700 dark:text-amber-300 font-medium ml-1">
                        ({alreadyInDbCount} already in reserve skipped)
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-slate-400 text-xs">
                    0 valid serials ready for intake staging
                    {alreadyInDbCount > 0 && ` (${alreadyInDbCount} already in reserve skipped)`}
                  </span>
                )}
              </div>
              {commitNotice && (
                <span role="alert" className="flex-1 mx-3 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  {commitNotice}
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all active:scale-[0.985] cursor-pointer ${
                    isLight
                      ? 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300 shadow-2xs'
                      : 'bg-[#181c26] hover:bg-[#202534] text-slate-300 border-slate-700'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (validItems.length > 0 && !isUploadHalted) setBatchStep('PREVIEW');
                  }}
                  disabled={validItems.length === 0 || isUploadHalted}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] disabled:opacity-50 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer flex items-center gap-2"
                >
                  <span>Review Intake Batch (Step 2 Preview)</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </>
        ) : (
          /* STEP 2: INTAKE VERIFICATION & DATABASE WRITE PREVIEW */
          <div className="flex flex-col flex-1 overflow-hidden">
            <div className="p-6 overflow-y-auto flex flex-col gap-4 text-xs">
              {/* Alert Banner */}
              <div
                className={`p-4 rounded-2xl border flex items-start gap-3.5 ${
                  isLight
                    ? 'bg-amber-50/90 border-amber-200 text-amber-900'
                    : 'bg-amber-950/30 border-amber-800/60 text-amber-200'
                }`}
              >
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <span className="font-extrabold text-xs block">
                    Double-Step Safeguard: All or Nothing
                  </span>
                  <p className="text-[11px] mt-0.5 opacity-90 leading-relaxed">
                    All <strong>{validItems.length} hardware items</strong> passed pre-validation. On Confirm the server checks <strong>every row again</strong> and saves <strong>all of them in one step</strong>. If any row has a problem, <strong>nothing is saved</strong> and the problems are shown on their rows.
                  </p>
                </div>
              </div>

              {batchProgress && (
                <div className="p-3.5 rounded-2xl border border-sky-300 bg-sky-50 text-sky-900 flex items-center justify-between gap-3">
                  <span className="font-bold">
                    Uploading Batch {batchProgress.current} of {batchProgress.total} ({batchProgress.rowsSent} / {batchProgress.totalRows} rows)...
                  </span>
                  <span className="font-mono font-bold">
                    {Math.round((batchProgress.rowsSent / Math.max(1, batchProgress.totalRows)) * 100)}%
                  </span>
                </div>
              )}

              {/* Breakdown Stats Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div
                  className={`p-3 rounded-xl border ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181c26] border-slate-700'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                    Total Serials To Write
                  </span>
                  <span className="font-bold text-sm text-[#1e5b88] dark:text-sky-300 mt-0.5 block">
                    {validItems.length} Units
                  </span>
                </div>

                <div
                  className={`p-3 rounded-xl border ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181c26] border-slate-700'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                    Hardware Breakdown
                  </span>
                  <span className="font-bold text-xs text-emerald-600 dark:text-emerald-400 mt-0.5 block">
                    {deviceKind ? `${deviceKind === 'Sound Box' ? validSbCount : validPosCount} ${deviceKind}` : `${validPosCount} POS · ${validSbCount} Sound Box`}
                  </span>
                </div>

                <div
                  className={`p-3 rounded-xl border ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181c26] border-slate-700'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                    Target Branches
                  </span>
                  <span className="font-bold text-xs mt-0.5 block truncate">
                    {Array.from(new Set(validItems.map((i) => `Code ${i.branchId}`))).join(', ') || 'Code 100'}
                  </span>
                </div>

                <div
                  className={`p-3 rounded-xl border ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181c26] border-slate-700'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                    Save
                  </span>
                  <span className="font-bold text-xs text-slate-600 dark:text-slate-300 mt-0.5 block">
                    One step · {Math.max(1, Math.ceil(validItems.length / 2000))} part(s) sent
                  </span>
                </div>
              </div>

              {/* Staged Items Preview Table Aligned with Table Format */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-bold uppercase tracking-wider text-[11px] text-slate-600 dark:text-slate-400">
                    Validated Table Entries To Register ({validItems.length})
                  </span>
                  <span className="text-[10px] text-slate-400 font-medium">
                    Scroll horizontally/vertically to review
                  </span>
                </div>
                <div
                  className={`overflow-x-auto max-h-64 border rounded-2xl ${
                    isLight ? 'border-slate-200 bg-white' : 'border-slate-800 bg-[#12151e]'
                  }`}
                >
                  <table className="w-full text-left text-xs min-w-[750px]">
                    <thead className="glass-table-thead text-[10px] uppercase font-extrabold text-white">
                      <tr>
                        <th className="py-2.5 px-3">No.</th>
                        <th className="py-2.5 px-3">Serial Number</th>
                        <th className="py-2.5 px-3">Device Type</th>
                        <th className="py-2.5 px-3">Model</th>
                        <th className="py-2.5 px-3">Battery Serial</th>
                        <th className="py-2.5 px-3">Stock Location</th>
                        <th className="py-2.5 px-3">Initial Stage</th>
                        {isStaffColVisible && <th className="py-2.5 px-3">Assigned Staff</th>}
                        {isMerchantColVisible && <th className="py-2.5 px-3">Merchant / MID</th>}
                      </tr>
                    </thead>
                    <tbody
                      className={`divide-y ${
                        isLight ? 'divide-slate-200/80' : 'divide-slate-800'
                      }`}
                    >
                      {validItems.slice(0, PREVIEW_PAGE_ROWS).map((item, idx) => (
                        <tr
                          key={idx}
                          className={isLight ? 'hover:bg-slate-50' : 'hover:bg-slate-800/40'}
                        >
                          <td className="py-1.5 px-3 font-mono font-bold text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-3 font-mono font-normal text-slate-700 dark:text-slate-300">
                            {item.serial}
                          </td>
                          <td className="py-1.5 px-3 font-semibold">{item.type}</td>
                          <td className="py-1.5 px-3 text-slate-500">{item.model}</td>
                          <td className="py-1.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                            {item.batterySerial || '—'}
                          </td>
                          <td className="py-1.5 px-3 font-medium text-slate-600 dark:text-slate-300">
                            Code {item.branchId} ({item.branchName})
                          </td>
                          <td className="py-1.5 px-3 font-medium">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                              item.stage === 'HQ_STOCK'
                                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/60'
                                : item.stage === 'BRANCH_RESERVE'
                                ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/60'
                                : item.stage === 'CONFIGURING'
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60'
                                : item.stage === 'COMPLETE'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}>
                              {STAGE_META[item.stage]?.short || item.stage}
                            </span>
                          </td>
                          {isStaffColVisible && (
                            <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">
                              {item.staff ? (
                                <div className="flex items-center gap-1">
                                  <UserIcon className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                  <span>{item.staff}</span>
                                </div>
                              ) : (
                                <span className="text-slate-400 italic">Unassigned</span>
                              )}
                            </td>
                          )}
                          {isMerchantColVisible && (
                            <td className="py-1.5 px-3 text-slate-500">
                              {item.merchantName ? (
                                <span>
                                  {item.merchantName} {item.mid ? `(${item.mid})` : ''}
                                </span>
                              ) : (
                                <span className="text-slate-400 italic">Unassigned</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    {validItems.length > PREVIEW_PAGE_ROWS && (
                        <tr>
                          <td colSpan={7 + (isStaffColVisible ? 1 : 0) + (isMerchantColVisible ? 1 : 0)} className="py-2.5 px-3 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            First {PREVIEW_PAGE_ROWS} shown · all {validItems.length.toLocaleString('en-US')} rows will be saved
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  Saved in one database transaction: every row or none, with one Audit Trail entry.
                </span>
              </div>
            </div>

            {/* Step 2 Footer */}
            <div
              className={`border-t px-6 py-3.5 flex items-center justify-between text-xs ${
                isLight
                  ? 'bg-slate-50 border-slate-200/80'
                  : 'bg-[#0e111a] border-slate-800/80'
              }`}
            >
              <motion.button
                whileTap={{ scale: 0.985 }}
                type="button"
                disabled={isCommittingBatches}
                onClick={() => setBatchStep('INPUT')}
                className={`px-4 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50 ${
                  isLight
                    ? 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                    : 'bg-[#181c26] hover:bg-[#202534] text-slate-300 border-slate-700'
                }`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Edit Intake</span>
              </motion.button>

              {commitNotice && (
                <span role="alert" className="flex-1 mx-3 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  {commitNotice}
                </span>
              )}

              <motion.button
                whileTap={{ scale: 0.985 }}
                type="button"
                onClick={() => void handleCommit()}
                disabled={validItems.length === 0 || isUploadHalted || isCommittingBatches}
                className="px-6 py-2 rounded-xl text-xs font-bold bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] transition shadow-xs cursor-pointer flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CheckCircle2 className="w-4 h-4 text-[#1d5c55]" />
                <span>
                  {isCommittingBatches
                    ? `Uploading Batch ${batchProgress?.current || 1}/${batchProgress?.total || 1}...`
                    : `Confirm & Commit ${validItems.length} Entries to Database`}
                </span>
              </motion.button>
            </div>
          </div>
        )}
        </RightDrawerFrame>
      )}
    </AnimatePresence>
  );
};
