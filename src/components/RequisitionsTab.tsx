import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { MATERIALS, materialName, normMaterialSerial } from '../services/materialsService';
import { usePager } from '../utils/usePager';
import { Pager } from './Pager';
import { useSort, SortTh } from '../utils/sort';
import { createPortal } from 'react-dom';
import { Requisition, Device, ArrangedDeviceItem, UserRole, ThemeMode } from '../types';
import { csvFile } from '../utils/csv';
import { todayPP } from '../utils/time';
import { motion, AnimatePresence } from 'motion/react';
import {
  RightDrawerFrame,
  SIM_HEADER_CLS,
  SIM_ICON_BOX_CLS,
  SIM_CLOSE_BTN_CLS,
  SIM_SUBHEADER_CLS,
  SIM_BODY_CLS,
  SIM_FOOTER_CLS,
  SIM_BTN_CANCEL_CLS,
  SIM_BTN_PRIMARY_CLS,
  simStepPillCls,
  simStepNumCls,
} from './RightDrawerShell';
import {
  SendHorizontal,
  RotateCcw,
  CheckCircle2,
  Truck,
  ScrollText,
  BatteryCharging,
  Cpu,
  Volume2,
  X,
  Wand2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Upload,
  Pencil,
  Ban,
  FileSpreadsheet,
  Boxes,
  Package,
  Trash2,
} from 'lucide-react';
import { formatBranchName, fmtNum, showDateTime } from '../utils/format';
import { CopyableRecordId } from './CopyableRecordId';

interface RequisitionsTabProps {
  role: UserRole;
  requisitions: Requisition[];
  hqDevices?: Device[];
  onOpenRequestModal: () => void;
  onApproveRequisition: (reqId: string, arrangedDevices?: ArrangedDeviceItem[], materials?: { qty: Record<string, number>; serials: Record<string, string[]> }) => void;
  onApproveReturnRequisition?: (reqId: string, returnSerials?: string[], reason?: string) => void;
  onRejectRequisition?: (reqId: string, reason: string) => void;
  /** (2 Dec 2026) Super Admin: delete a request (any status); units / materials already sent are not moved back */
  onDeleteRequisition?: (reqId: string, reason: string) => void;
  onReceiveRequisition: (reqId: string) => void;
  onEditRequisition?: (reqId: string, changes: { posQty: number; sbQty: number; reason: string }) => void;
  theme?: ThemeMode;
  onDirectToStockInventory?: (req: Requisition, currentStaged?: ArrangedDeviceItem[]) => void;
  externalArrangingReq?: Requisition | null;
  externalStagedItems?: ArrangedDeviceItem[] | null;
  onClearExternalArranging?: () => void;
}

const norm = (s: string | null | undefined) => String(s || '').trim().toUpperCase();
/** Strip redundant phone-app item count breakdown (e.g. " – SIM Card: POS 2 · Sound Box 2") from Reason. */
const cleanReqReason = (raw?: string | null): string => {
  const s = (raw || '').trim();
  if (!s) return '';
  return s
    .replace(/(?:\s*[–—·\-]\s*)?SIM Card:\s*(?:(?:POS|Sound Box|SB)\s*\d+(?:\s*[·,|]\s*(?:POS|Sound Box|SB)\s*\d+)*)\.?/gi, '')
    .replace(/\s*\(\d+\s*items?\)\s*$/i, '')
    .trim();
};
/** Oldest stock-in first (FIFO); units with no stock-in date go last; serial breaks ties so the order is stable. */
/** Fast deterministic FIFO comparison: date first, then serial number */
const fifo = (a: Device, b: Device) => {
  const da = a.stockInDate || '9999-99-99';
  const db = b.stockInDate || '9999-99-99';
  if (da !== db) return da < db ? -1 : 1;
  return a.serial < b.serial ? -1 : a.serial > b.serial ? 1 : 0;
};

/** Compact display ID (e.g. REQ-20261125-94FEED -> REQ-94FEED) since Date already has its own column. */
const formatShortReqId = (id: string): string =>
  id ? id.replace(/^(REQ|RET)-\d{8}-([A-Z0-9]+)$/i, '$1-$2') : '';

const RequisitionsTabComponent: React.FC<RequisitionsTabProps> = ({
  role,
  requisitions,
  hqDevices = [],
  onOpenRequestModal,
  onApproveRequisition,
  onApproveReturnRequisition,
  onRejectRequisition,
  onDeleteRequisition,
  onReceiveRequisition,
  onEditRequisition,
  theme = 'light',
  externalArrangingReq,
  externalStagedItems,
  onClearExternalArranging,
}) => {
  const { sorted: sortedReqs, sort: reqSort, toggle: reqToggle } = useSort<Requisition>(
    requisitions,
    {
      date: (r) => (r.date ? r.date.padEnd(16, ' 00:00') : '') + ' ' + r.reqId,
      request: (r) => r.reqId,
      type: (r) => r.type || 'STOCK_REQUEST',
      staff: (r) => `${(r.staff || '').toLowerCase()} ${String(r.branchId).padStart(4, '0')}`,
      branch: (r) => Number(r.branchId) || r.branchId,
      qty: (r) => (r.posQty || 0) + (r.sbQty || 0),
      status: (r) => r.status,
      reason: (r) => (r.status === 'REJECTED' && r.rejectReason ? `Rejected: ${r.rejectReason}` : cleanReqReason(r.reason)),
    },
    { key: 'date', dir: 'desc' }
  );
  // (review) long request lists are drawn progressively: 60 rows at once, more while scrolling
  const pg = usePager(sortedReqs.length, [reqSort]);
  const shownReqs = useMemo(() => sortedReqs.slice(pg.start, pg.drawEnd), [sortedReqs, pg.start, pg.drawEnd]);
  const isLight = theme === 'light';
  // Dispatching / approving moves Head Office stock: HQ roles only (the server enforces this too).
  const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN';
  const [selectedRequisition, setSelectedRequisition] = useState<Requisition | null>(null);
  const [arrangingReq, setArrangingReq] = useState<Requisition | null>(null);
  const [stagedItems, setStagedItems] = useState<ArrangedDeviceItem[]>([]);
  const [arrangeStep, setArrangeStep] = useState<'ARRANGE' | 'PREVIEW'>('ARRANGE');
  const [dispatchErrors, setDispatchErrors] = useState<string[]>([]);
  const [shortfall, setShortfall] = useState('');
  const [rejectingReq, setRejectingReq] = useState<Requisition | null>(null);
  const [rejectText, setRejectText] = useState('');
  const [deletingReq, setDeletingReq] = useState<Requisition | null>(null);   // (2 Dec 2026)
  const [deleteText, setDeleteText] = useState('');

  useEffect(() => {
    if (externalArrangingReq && externalStagedItems) {
      if (isAdmin) {
        setArrangingReq(externalArrangingReq);
        setStagedItems(externalStagedItems);
        setArrangeStep('ARRANGE');
        setDispatchErrors([]);
        setShortfall('');
      }
      if (onClearExternalArranging) {
        onClearExternalArranging();
      }
    }
  }, [externalArrangingReq, externalStagedItems, onClearExternalArranging, isAdmin]);

    // Fast HQ stock counts for header: O(N) single pass, no sorting, takes <0.5ms
  const { hqPosCount, hqSbCount } = useMemo(() => {
    let pos = 0;
    let sb = 0;
    const len = hqDevices.length;
    for (let i = 0; i < len; i++) {
      const d = hqDevices[i];
      if (d.stage === 'HQ_STOCK' && !d.archived) {
        if (d.type === 'POS Terminal') pos++;
        else if (d.type === 'Sound Box') sb++;
      }
    }
    return { hqPosCount: pos, hqSbCount: sb };
  }, [hqDevices]);

  const isModalActive = Boolean(arrangingReq);

  // Lazy pools helper: only called on demand when dispatching a request
  const getPools = useCallback((forReq?: Requisition | null) => {
    const allocated = new Map<string, string>();
    requisitions.forEach((r) => {
      if (r.status !== 'DISPATCHED' || r.reqId === forReq?.reqId) return;
      (r.arrangedDevices || []).forEach((a) => {
        if (a.serial) allocated.set(norm(a.serial), r.reqId);
      });
    });
    for (let i = 0; i < hqDevices.length; i++) {
      const d = hqDevices[i];
      const to = String(d.customFields?.allocatedTo || '').trim();
      if (to && to !== forReq?.reqId) allocated.set(norm(d.serial), to);
    }
    const pos: Device[] = [];
    const sb: Device[] = [];
    for (let i = 0; i < hqDevices.length; i++) {
      const d = hqDevices[i];
      if (d.stage === 'HQ_STOCK' && !d.archived && !allocated.has(norm(d.serial))) {
        if (d.type === 'POS Terminal') pos.push(d);
        else if (d.type === 'Sound Box') sb.push(d);
      }
    }
    pos.sort(fifo);
    sb.sort(fifo);
    return { pos, sb, allocated };
  }, [hqDevices, requisitions]);

  // Active pools memoized only when modal is open
  const activePools = useMemo<{ pos: Device[]; sb: Device[]; allocated: Map<string, string> }>(() => {
    if (!isModalActive) return { pos: [], sb: [], allocated: new Map<string, string>() };
    return getPools(arrangingReq);
  }, [isModalActive, getPools, arrangingReq]);

  const availableHqPos = activePools.pos;
  const availableHqSb = activePools.sb;
  const allocatedElsewhere = activePools.allocated;

  const deviceBySerial = useMemo(() => {
    if (!isModalActive) return new Map<string, Device>();
    const m = new Map<string, Device>();
    for (let i = 0; i < hqDevices.length; i++) {
      const d = hqDevices[i];
      m.set(norm(d.serial), d);
    }
    return m;
  }, [hqDevices, isModalActive]);

  /**
   * Auto-match: for each requested row take the oldest HQ_STOCK unit (FIFO) of the same type (and the same model when
   * the row names one) that is not archived, not on another dispatched requisition and not already used in this list.
   * Rows that cannot be filled stay blank and a shortfall message is shown. Battery serials come only from the
   * unit's own record; nothing is invented.
   */
  const buildAutoMatch = (req: Requisition, rows?: ArrangedDeviceItem[], poolsOverride?: { pos: Device[]; sb: Device[] }) => {
    const template: ArrangedDeviceItem[] =
      rows && rows.length
        ? rows.map((r) => ({ ...r }))
        : [
            ...Array.from({ length: req.posQty }, () => ({ serial: '', batterySerial: '', type: 'POS Terminal' as const, model: '' })),
            ...Array.from({ length: req.sbQty }, () => ({ serial: '', batterySerial: '', type: 'Sound Box' as const, model: '' })),
          ];
    const used = new Set<string>();
    const out = template.map((row) => {
      const pool = row.type === 'POS Terminal' ? (poolsOverride ? poolsOverride.pos : availableHqPos) : (poolsOverride ? poolsOverride.sb : availableHqSb);
      const wantModel = norm(row.model);
      const hit = pool.find((d) => !used.has(norm(d.serial)) && (!wantModel || norm(d.model) === wantModel));
      if (!hit) return { ...row, serial: '', batterySerial: '' };
      used.add(norm(hit.serial));
      return { ...row, serial: hit.serial, batterySerial: hit.batterySerial || '', model: hit.model };
    });
    const missingPos = out.filter((r) => r.type === 'POS Terminal' && !r.serial).length;
    const missingSb = out.filter((r) => r.type === 'Sound Box' && !r.serial).length;
    const parts: string[] = [];
    if (missingPos) parts.push(`${missingPos} POS Terminal`);
    if (missingSb) parts.push(`${missingSb} Sound Box`);
    return {
      items: out,
      shortfall: parts.length
        ? `Not enough available Head Office stock: ${parts.join(' and ')} unit(s) could not be matched. Stock in more units or dispatch fewer.`
        : '',
    };
  };

  // (5 Nov 2026) materials to send with the request: quantities, and SIM / battery numbers
  const [matQty, setMatQty] = useState<Record<string, string>>({});
  const [matNums, setMatNums] = useState<Record<string, string>>({});
  const reqMats = arrangingReq ? MATERIALS.filter((m) => (arrangingReq.materials?.[m.code] || 0) > 0) : [];
  const materialsToSend = () => {
    const qty: Record<string, number> = {}; const serials: Record<string, string[]> = {}; const errs: string[] = [];
    reqMats.forEach((m) => {
      const asked = arrangingReq?.materials?.[m.code] || 0;
      if (m.tracking === 'QTY') {
        const n = Math.max(0, Math.floor(Number(matQty[m.code]) || 0));
        if (n > asked) errs.push(`${m.name}: ${n} to send but ${asked} requested.`);
        if (n > 0) qty[m.code] = n;
      } else {
        const seen = new Set<string>();
        (matNums[m.code] || '').split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean).forEach((raw) => {
          const sn = normMaterialSerial(m.code, raw);
          if (!sn) errs.push(`${m.name}: "${raw}" is not a valid number.`);
          else if (seen.has(sn)) errs.push(`${m.name}: ${sn} is listed twice.`);
          else seen.add(sn);
        });
        if (seen.size > asked) errs.push(`${m.name}: ${seen.size} numbers but ${asked} requested.`);
        if (seen.size) serials[m.code] = Array.from(seen);
      }
    });
    const count = Object.values(qty).reduce((a, b) => a + b, 0) + Object.values(serials).reduce((a, b) => a + b.length, 0);
    return { qty, serials, errs, count };
  };

  const openArrangeModal = (req: Requisition) => {
    if (!isAdmin) return;
    setMatQty(Object.fromEntries(MATERIALS.filter((m) => m.tracking === 'QTY' && (req.materials?.[m.code] || 0) > 0).map((m) => [m.code, String(req.materials![m.code])])));
    setMatNums({});
    const pools = getPools(req);
    const { items, shortfall: sf } = buildAutoMatch(req, undefined, pools);
    setStagedItems(items);
    setShortfall(sf);
    setDispatchErrors([]);
    setArrangingReq(req);
    setArrangeStep('ARRANGE');
    setSerialText('');
    setSerialReport([]);
  };

  const rerunAutoMatch = () => {
    if (!arrangingReq) return;
    // Keep each row's type; serial, battery and model are re-picked from the current HQ stock.
    const { items, shortfall: sf } = buildAutoMatch(
      arrangingReq,
      stagedItems.map((r) => ({ ...r, serial: '', batterySerial: '', model: '' }))
    );
    setStagedItems(items);
    setShortfall(sf);
    setDispatchErrors([]);
  };

  const handleUpdateStagedItem = (
    idx: number,
    field: keyof ArrangedDeviceItem,
    value: string
  ) => {
    setDispatchErrors([]);
    setStagedItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, [field]: value };
        if (field === 'serial') {
          const matchedHq = deviceBySerial.get(norm(value));
          // Battery serial and model come only from the unit's own record (blank if unknown: the admin fills it).
          next.batterySerial = matchedHq?.batterySerial || '';
          if (matchedHq) next.model = matchedHq.model;
        }
        return next;
      })
    );
  };

  /** Every reason this list cannot be dispatched (blank, unknown, duplicate, wrong stage/type, allocated elsewhere). */
  const validateDispatch = (items: ArrangedDeviceItem[]): string[] => {
    const errs: string[] = [];
    const ms = materialsToSend();
    if (!items.length && ms.count === 0) errs.push('Nothing to dispatch: the list is empty.');
    errs.push(...ms.errs);
    const seen = new Map<string, number>();
    items.forEach((item, i) => {
      const line = `Line ${i + 1}`;
      const sn = norm(item.serial);
      if (!sn) {
        errs.push(`${line}: choose a device serial.`);
        return;
      }
      if (seen.has(sn)) {
        errs.push(`${line}: ${item.serial} is already on line ${seen.get(sn)! + 1}.`);
        return;
      }
      seen.set(sn, i);
      const dev = deviceBySerial.get(sn);
      if (!dev) {
        errs.push(`${line}: ${item.serial} is not a known serial.`);
        return;
      }
      if (dev.stage !== 'HQ_STOCK' || dev.archived) {
        errs.push(`${line}: ${item.serial} is not in Head Office stock (current stage ${dev.stage}${dev.archived ? ', archived' : ''}).`);
      }
      if (dev.type !== item.type) {
        errs.push(`${line}: ${item.serial} is a ${dev.type}, but this line needs a ${item.type}.`);
      }
      const other = allocatedElsewhere.get(sn);
      if (other) errs.push(`${line}: ${item.serial} is already arranged on requisition ${other}.`);
      if (item.type === 'POS Terminal' && !String(item.batterySerial || '').trim()) {
        errs.push(`${line}: enter the battery serial for POS Terminal ${item.serial}.`);
      }
    });
    if (arrangingReq) {
      const pos = items.filter((it) => it.type === 'POS Terminal').length;
      const sb = items.filter((it) => it.type === 'Sound Box').length;
      if (pos > arrangingReq.posQty) errs.push(`${pos} POS Terminal line(s) but only ${arrangingReq.posQty} requested.`);
      if (sb > arrangingReq.sbQty) errs.push(`${sb} Sound Box line(s) but only ${arrangingReq.sbQty} requested.`);
    }
    return errs;
  };

  const handleProceedToPreview = (e: React.FormEvent) => {
    e.preventDefault();
    if (!arrangingReq || !isAdmin) return;
    const errs = validateDispatch(stagedItems);
    setDispatchErrors(errs);
    if (errs.length) return;
    setArrangeStep('PREVIEW');
  };

  const handleFinalDispatch = () => {
    if (!arrangingReq || !isAdmin) return;
    // Re-check at the moment of dispatch: stock may have changed while the preview was open.
    const errs = validateDispatch(stagedItems);
    if (errs.length) {
      setDispatchErrors(errs);
      setArrangeStep('ARRANGE');
      return;
    }
    const ms = materialsToSend();
    onApproveRequisition(
      arrangingReq.reqId,
      stagedItems.map((it) => ({ ...it, serial: it.serial.trim(), batterySerial: String(it.batterySerial || '').trim(), model: it.model.trim() })),
      ms.count ? { qty: ms.qty, serials: ms.serials } : undefined
    );
    setArrangingReq(null);
    setArrangeStep('ARRANGE');
    setDispatchErrors([]);
    setShortfall('');
  };

  // ---- serial list (paste or file): match many serials to the request lines at once
  const [serialText, setSerialText] = useState('');
  const [serialReport, setSerialReport] = useState<string[]>([]);
  const applySerialList = (text: string) => {
    if (!arrangingReq) return;
    const rows = text
      .split(/\r?\n|;/)
      .map((l) => l.split(/[,\t]/).map((c) => c.trim()))
      .filter((c) => c[0]);
    const problems: string[] = [];
    const seen = new Set<string>();
    const picked: { dev: Device; battery: string }[] = [];
    rows.forEach((cols, i) => {
      const sn = norm(cols[0]);
      if (i === 0 && /^(SERIAL|SN|SERIAL NUMBER)/.test(sn)) return;      // header row
      if (seen.has(sn)) { problems.push(`${cols[0]}: listed twice`); return; }
      seen.add(sn);
      const dev = deviceBySerial.get(sn);
      if (!dev) { problems.push(`${cols[0]}: not in the inventory`); return; }
      if (dev.stage !== 'HQ_STOCK' || dev.archived) { problems.push(`${dev.serial}: not in Head Office stock (${dev.stage}${dev.archived ? ', archived' : ''})`); return; }
      const other = allocatedElsewhere.get(sn);
      if (other) { problems.push(`${dev.serial}: already arranged on ${other}`); return; }
      picked.push({ dev, battery: cols[1] || '' });
    });
    // fill the blank lines of each type in order; lines already filled by hand are kept
    const next = stagedItems.map((r) => ({ ...r }));
    const used = new Set(next.map((r) => norm(r.serial)).filter(Boolean));
    let filled = 0;
    picked.forEach(({ dev, battery }) => {
      if (used.has(norm(dev.serial))) return;
      const line = next.find((r) => r.type === dev.type && !r.serial);
      if (!line) { problems.push(`${dev.serial}: no free ${dev.type} line (the request has ${dev.type === 'POS Terminal' ? arrangingReq.posQty : arrangingReq.sbQty})`); return; }
      line.serial = dev.serial;
      line.model = dev.model;
      line.batterySerial = dev.batterySerial || battery;
      used.add(norm(dev.serial));
      filled += 1;
    });
    setStagedItems(next);
    setDispatchErrors([]);
    setSerialReport([`${filled} serial(s) matched to the request.`, ...problems]);
    if (filled) setSerialText('');
  };
  const onSerialFile = (file: File | undefined) => {
    if (!file) return;
    file.text().then((t) => { setSerialText(t); applySerialList(t); }).catch(() => setSerialReport(['The file could not be read.']));
  };

  // ---- edit a pending request
  const [editingReq, setEditingReq] = useState<Requisition | null>(null);
  const [editPos, setEditPos] = useState('0');
  const [editSb, setEditSb] = useState('0');
  const [editReason, setEditReason] = useState('');
  const openEdit = (req: Requisition) => {
    setEditingReq(req);
    setEditPos(String(req.posQty));
    setEditSb(String(req.sbQty));
    setEditReason(cleanReqReason(req.reason));
  };
  const saveEdit = () => {
    if (!editingReq || !onEditRequisition) return;
    const posQty = Math.max(0, Math.floor(Number(editPos) || 0));
    const sbQty = Math.max(0, Math.floor(Number(editSb) || 0));
    if (posQty + sbQty === 0) return;
    onEditRequisition(editingReq.reqId, { posQty, sbQty, reason: editReason.trim() });
    setEditingReq(null);
  };

  /** Serials chosen on other lines of this list (hidden from a line's dropdown). */
  const chosenSerials = useMemo(() => new Set(stagedItems.map((it) => norm(it.serial)).filter(Boolean)), [stagedItems]);

  const cardClass = isLight
    ? 'surface-card-light text-zinc-900'
    : 'surface-card-dark text-slate-100';
  const cardHeaderClass = isLight
    ? 'sb-card-header-light'
    : 'sb-card-header-dark';

  const subtextClass = isLight ? 'text-zinc-500' : 'text-slate-300';
  const navyTitleClass = isLight ? 'text-zinc-900' : 'text-zinc-100';

    const handleExportCsv = () => {
    const pageReqs = sortedReqs.slice(pg.start, pg.end);   // the whole page, whatever has been drawn so far
    if (pageReqs.length === 0) return;
    const headers = [
      'No.',
      'Request Date',
      'Request ID',
      'Request Type',
      'Staff / Branch',
      'Quantity',
      'Reason',
      'Status',
    ];
    const rows = pageReqs.map((r, idx) => {
      const bName = formatBranchName(r.branchName || `Branch ${r.branchId}`);
      const staffBranch = `${r.staff || '-'} (Code ${r.branchId} · ${bName})`;
      const reqType = r.type === 'STOCK_RETURN' ? 'Stock Return' : 'Stock Request';
      const qtyFormatted = `POS: ${r.posQty || 0}, SB: ${r.sbQty || 0} (Total: ${(r.posQty || 0) + (r.sbQty || 0)})`;
      const statusLabel = r.status === 'RECEIVED' ? (r.type === 'STOCK_RETURN' ? 'Received at HQ' : 'Received') : r.status === 'DISPATCHED' ? 'Dispatched' : r.status === 'REJECTED' ? 'Rejected' : (r.type === 'STOCK_RETURN' ? 'Return Pending' : 'Pending');

      return [
        String(idx + 1),
        r.date,
        r.reqId,
        reqType,
        staffBranch,
        qtyFormatted,
        r.status === 'REJECTED' && r.rejectReason ? `Rejected: ${r.rejectReason}` : cleanReqReason(r.reason) || '-',
        statusLabel,
      ];
    });
    const url = URL.createObjectURL(csvFile([headers, ...rows]));
    const link = document.createElement('a');
    link.href = url;
    link.download = `Branch_Stock_Requests_${todayPP()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Requisitions DataTable Card */}
      <div className={`${cardClass} overflow-hidden`}>
        <div
          className={`${cardHeaderClass} px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3`}
        >
          <div className="flex items-center gap-2">
            <h2
              className={`text-base sm:text-lg font-extrabold tracking-tight ${navyTitleClass} flex items-center gap-2`}
            >
              <ScrollText className="w-4.5 h-4.5" />
              <span>Branch Stock Requests</span>
            </h2>
            <span className={`text-xs font-semibold ${subtextClass}`}>
              ({fmtNum(requisitions.length)} Record(s) · HQ Stock: {fmtNum(hqPosCount)} POS, {fmtNum(hqSbCount)} SB)
            </span>
          </div>

          <div className="flex items-center gap-2">
            <motion.button
              whileTap={{ scale: 0.985 }}
              type="button"
              onClick={handleExportCsv}
              disabled={shownReqs.length === 0}
              className="btn btn-secondary"
              title="Export Stock Requests Table to CSV (matching table columns)"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Export CSV</span>
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.985 }}
              type="button"
              onClick={onOpenRequestModal}
              className="btn btn-primary"
            >
              <SendHorizontal className="w-3.5 h-3.5" />
              <span>New Stock Request</span>
            </motion.button>
          </div>
        </div>

        <div className="overflow-x-auto overflow-y-hidden no-scrollbar">
          <table className="data-table w-full min-w-[980px]">
            <thead className="glass-table-thead">
              <tr>
                <th className="col-no">No.</th>
                <SortTh k="date" sort={reqSort} onSort={reqToggle} className="w-[12%] min-w-[144px] whitespace-nowrap">Date</SortTh>
                <SortTh k="request" sort={reqSort} onSort={reqToggle} className="w-[10%] min-w-[118px] whitespace-nowrap">Request ID</SortTh>
                <SortTh k="type" sort={reqSort} onSort={reqToggle} className="w-[11%] min-w-[126px] whitespace-nowrap">Request Type</SortTh>
                <SortTh k="staff" sort={reqSort} onSort={reqToggle} className="w-[17%] min-w-[190px]">Staff / Branch</SortTh>
                <SortTh k="qty" sort={reqSort} onSort={reqToggle} className="w-[14%] min-w-[165px] whitespace-nowrap">Quantity</SortTh>
                <SortTh k="reason" sort={reqSort} onSort={reqToggle} className="w-[22%] min-w-[200px]">Reason</SortTh>
                <SortTh k="status" sort={reqSort} onSort={reqToggle} className="w-[8%] min-w-[105px] whitespace-nowrap">Status</SortTh>
                <th className="w-[6%] min-w-[92px] text-right col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {shownReqs.map((req, rowIdx) => {
                const isReturnReq = req.type === 'STOCK_RETURN';
                let statusLabel = 'Pending';

                if (req.status === 'PENDING_ADMIN') {
                  if (isReturnReq) {
                    statusLabel = 'Return Pending';
                  }
                } else if (req.status === 'DISPATCHED') {
                  statusLabel = 'Dispatched';
                } else if (req.status === 'REJECTED') {
                  statusLabel = 'Rejected';
                } else if (req.status === 'RECEIVED') {
                  statusLabel = isReturnReq ? 'Received at HQ' : 'Received';
                }

                let statusBadge = (
                  <span className="chip chip-amber">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                    <span>{statusLabel}</span>
                  </span>
                );

                if (req.status === 'DISPATCHED') {
                  statusBadge = (
                    <span className="chip chip-slate">
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
                      <span>{statusLabel}</span>
                    </span>
                  );
                } else if (req.status === 'REJECTED') {
                  statusBadge = (
                    <span className="chip chip-red">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                      <span>{statusLabel}</span>
                    </span>
                  );
                } else if (req.status === 'RECEIVED') {
                  statusBadge = (
                    <span className="chip chip-green">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      <span>{statusLabel}</span>
                    </span>
                  );
                }

                return (
                  <tr
                    key={req.reqId}
                    className="interactive-row"
                  >
                    <td className="col-no">
                      {pg.start + rowIdx + 1}
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="cell-mono text-slate-600 dark:text-slate-300">
                        {showDateTime(req.date)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedRequisition(req)}
                        className="serial-btn font-mono"
                        title={`View requisition details (${req.reqId})`}
                      >
                        {formatShortReqId(req.reqId)}
                      </button>
                    </td>
                    <td className="whitespace-nowrap">
                      {isReturnReq ? (
                        <span className="chip chip-amber">
                          <RotateCcw className="w-3 h-3 text-amber-600 shrink-0" />
                          <span>Stock Return</span>
                        </span>
                      ) : (
                        <span className="chip bg-sky-50 text-sky-800 border-sky-200/90">
                          <SendHorizontal className="w-3 h-3 text-sky-600 shrink-0" />
                          <span>Stock Request</span>
                        </span>
                      )}
                    </td>
                    <td>
                      <div className="cell-main truncate max-w-[220px]" title={req.staff || 'Branch Staff'}>
                        {req.staff || 'Branch Staff'}
                      </div>
                      <div className="cell-sub truncate max-w-[220px]">
                        Code {req.branchId} · {formatBranchName(req.branchName)}
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      {(() => {
                        const matEntries = Object.entries(req.materials || {}).filter(([, n]) => Number(n) > 0);
                        const totalMat = matEntries.reduce((s, [, n]) => s + Number(n), 0);
                        const hasDevices = (req.posQty || 0) > 0 || (req.sbQty || 0) > 0;
                        const matSummaryText = matEntries.map(([c, n]) => `${materialName(c)} ×${n}`).join(' · ');

                        return (
                          <div
                            className="flex flex-col gap-0.5 justify-center cursor-pointer group"
                            title={`Click to view details\n${[
                              req.posQty > 0 ? `POS Terminal: ×${req.posQty}` : '',
                              req.sbQty > 0 ? `Sound Box: ×${req.sbQty}` : '',
                              totalMat > 0 ? `Materials (${totalMat}): ${matSummaryText}` : '',
                            ].filter(Boolean).join('\n')}`}
                            onClick={() => setSelectedRequisition(req)}
                          >
                            {/* Line 1: Primary Hardware Units or Total Materials */}
                            <div className="cell-main flex items-center gap-1.5 whitespace-nowrap">
                              {req.posQty > 0 && (
                                <span className="text-slate-800 dark:text-slate-200">
                                  {req.posQty} POS
                                </span>
                              )}
                              {req.posQty > 0 && req.sbQty > 0 && (
                                <span className="text-slate-300 dark:text-slate-600">·</span>
                              )}
                              {req.sbQty > 0 && (
                                <span className="text-slate-800 dark:text-slate-200">
                                  {req.sbQty} SB
                                </span>
                              )}
                              {!hasDevices && totalMat > 0 && (
                                <span className="text-amber-700 dark:text-amber-400">
                                  {totalMat} Materials
                                </span>
                              )}
                              {!hasDevices && totalMat === 0 && (
                                <span className="cell-sub font-mono">—</span>
                              )}
                            </div>

                            {/* Line 2: Materials Count subtext (only when materials are included) */}
                            {totalMat > 0 && (
                              <div className="cell-sub text-[11px] text-slate-500 truncate whitespace-nowrap max-w-[190px]">
                                {hasDevices ? (
                                  <span className="text-sky-700 dark:text-sky-400 group-hover:underline">
                                    + {totalMat} Material{totalMat > 1 ? 's' : ''} ({matEntries.length} {matEntries.length === 1 ? 'item' : 'items'})
                                  </span>
                                ) : (
                                  <span className="text-slate-500 dark:text-slate-400 group-hover:underline">
                                    {matEntries.length} Material {matEntries.length === 1 ? 'type' : 'types'}
                                  </span>
                                )}
                              </div>
                            )}
                            {/* Keep exact text accessible for tests & search */}
                            <span className="sr-only">{matSummaryText}</span>
                          </div>
                        );
                      })()}
                    </td>
                    <td>
                      {(() => {
                        const displayReason = cleanReqReason(req.reason);
                        return (
                          <div
                            className="cell-main max-w-[340px] xl:max-w-[440px] truncate"
                            title={
                              req.status === 'REJECTED'
                                ? `Rejected: ${req.rejectReason || 'no reason recorded'}${req.rejectedBy ? ` · by ${req.rejectedBy}` : ''}${displayReason ? ` (Original request: ${displayReason})` : ''}`
                                : displayReason
                            }
                          >
                            {req.status === 'REJECTED' ? (
                              <span>Rejected: {req.rejectReason || 'no reason recorded'}</span>
                            ) : (
                              displayReason || <span className="cell-sub font-mono">—</span>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="whitespace-nowrap">
                      {statusBadge}
                    </td>
                    <td className="text-right whitespace-nowrap col-actions">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedRequisition(req)}
                          className="row-btn"
                          title="Manage requisition"
                        >
                          Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {requisitions.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-12 text-center">
                    <p className="cell-main">No stock requests found.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager pg={pg} label="requests" />
      </div>

      {/* Reject a pending request */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {rejectingReq && (
              <RightDrawerFrame
                onClose={() => setRejectingReq(null)}
                zClass="z-50"
                isLight={isLight}
                ariaLabel="Reject request"
              >
                <div className={SIM_HEADER_CLS}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-base font-bold text-white truncate">Reject {rejectingReq.type === 'STOCK_RETURN' ? 'Stock Return' : 'Stock Request'}</div>
                      <div className="text-[11.5px] text-slate-300 font-mono mt-0.5 truncate">{rejectingReq.reqId} · Code {rejectingReq.branchId}</div>
                    </div>
                    <button type="button" onClick={() => setRejectingReq(null)} aria-label="Close" className={SIM_CLOSE_BTN_CLS}><X className="w-4 h-4" /></button>
                  </div>
                </div>
                <div className={`${SIM_BODY_CLS} text-xs`}>
                  <div className="text-slate-600 dark:text-slate-300">The branch will see this reason. A rejected request cannot be dispatched.</div>
                  <div className="flex flex-wrap gap-1.5">
                    {['No stock available at Head Office', 'Quantity is more than the branch needs', 'Request is not clear, please submit again', 'Not approved by management'].map((t) => (
                      <button key={t} type="button" onClick={() => setRejectText(t)} className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 cursor-pointer">{t}</button>
                    ))}
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="text-slate-500 font-semibold">Reason (required)</span>
                    <textarea rows={3} maxLength={500} value={rejectText} onChange={(e) => setRejectText(e.target.value)} className="khmer rounded-xl border border-slate-300 bg-white px-3 py-2 outline-none focus:border-[#155484]" />
                  </label>
                </div>
                <div className={SIM_FOOTER_CLS}>
                  <button type="button" onClick={() => setRejectingReq(null)} className={SIM_BTN_CANCEL_CLS}>Cancel</button>
                  <button type="button" disabled={rejectText.trim().length < 3}
                    onClick={() => { onRejectRequisition?.(rejectingReq.reqId, rejectText.trim()); setRejectingReq(null); }}
                    className="px-5 py-2 rounded-xl text-xs font-bold bg-rose-700 hover:bg-rose-800 disabled:opacity-45 text-white cursor-pointer transition">Reject request</button>
                </div>
              </RightDrawerFrame>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* (2 Dec 2026) Delete a request (Super Admin) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {deletingReq && (
              <RightDrawerFrame
                onClose={() => setDeletingReq(null)}
                zClass="z-50"
                isLight={isLight}
                ariaLabel="Delete request"
              >
                <div className={SIM_HEADER_CLS}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-base font-bold text-white truncate">Delete {deletingReq.type === 'STOCK_RETURN' ? 'Stock Return' : 'Stock Request'}</div>
                      <div className="text-[11.5px] text-slate-300 font-mono mt-0.5 truncate">{deletingReq.reqId} · Code {deletingReq.branchId} · {deletingReq.status}</div>
                    </div>
                    <button type="button" onClick={() => setDeletingReq(null)} aria-label="Close" className={SIM_CLOSE_BTN_CLS}><X className="w-4 h-4" /></button>
                  </div>
                </div>
                <div className={`${SIM_BODY_CLS} text-xs`}>
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
                    The request is removed from the portal and from the Merchant Visit app. This cannot be undone here (a copy is kept in the database).
                    {deletingReq.status !== 'PENDING_ADMIN' && deletingReq.status !== 'REJECTED' && (
                      <> <strong>Units or materials already sent are NOT moved back</strong>: correct the stock separately if needed.</>
                    )}
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="text-slate-500 font-semibold">Reason (optional)</span>
                    <textarea rows={2} maxLength={300} value={deleteText} onChange={(e) => setDeleteText(e.target.value)} className="khmer rounded-xl border border-slate-300 bg-white px-3 py-2 outline-none focus:border-[#155484]" />
                  </label>
                </div>
                <div className={SIM_FOOTER_CLS}>
                  <button type="button" onClick={() => setDeletingReq(null)} className={SIM_BTN_CANCEL_CLS}>Cancel</button>
                  <button type="button" data-req-delete-confirm
                    onClick={() => { onDeleteRequisition?.(deletingReq.reqId, deleteText.trim()); setDeletingReq(null); }}
                    className="px-5 py-2 rounded-xl text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white cursor-pointer transition inline-flex items-center gap-1.5">
                    <Trash2 className="w-3.5 h-3.5" aria-hidden /> Delete request
                  </button>
                </div>
              </RightDrawerFrame>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Edit a pending request */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {editingReq && (
              <RightDrawerFrame
                onClose={() => setEditingReq(null)}
                zClass="z-50"
                isLight={isLight}
                ariaLabel="Edit stock request"
              >
                <div className={SIM_HEADER_CLS}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-base font-bold text-white truncate">Edit Stock Request</div>
                      <div className="text-[11.5px] text-slate-300 font-mono mt-0.5 truncate">{editingReq.reqId} · Code {editingReq.branchId}</div>
                    </div>
                    <button type="button" onClick={() => setEditingReq(null)} aria-label="Close" className={SIM_CLOSE_BTN_CLS}><X className="w-4 h-4" /></button>
                  </div>
                </div>
                <div className={`${SIM_BODY_CLS} text-xs`}>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-slate-500 font-semibold">POS Terminal quantity</span>
                      <input type="number" min={0} inputMode="numeric" value={editPos} onChange={(e) => setEditPos(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2" />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-slate-500 font-semibold">Sound Box quantity</span>
                      <input type="number" min={0} inputMode="numeric" value={editSb} onChange={(e) => setEditSb(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2" />
                    </label>
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="text-slate-500 font-semibold">Reason</span>
                    <textarea rows={3} value={editReason} onChange={(e) => setEditReason(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2" />
                  </label>
                  {(Math.floor(Number(editPos) || 0) + Math.floor(Number(editSb) || 0)) === 0 && (
                    <div role="alert" className="text-rose-700 font-semibold">Enter at least one POS Terminal or Sound Box.</div>
                  )}
                </div>
                <div className={SIM_FOOTER_CLS}>
                  <button type="button" onClick={() => setEditingReq(null)} className={SIM_BTN_CANCEL_CLS}>Cancel</button>
                  <button type="button" onClick={saveEdit} className={SIM_BTN_PRIMARY_CLS}>Save changes</button>
                </div>
              </RightDrawerFrame>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Step 3 & 4 Modal: Head Office Admin Arrange POS Serial + Battery Serial + Sound Box Serial to Branch */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {arrangingReq && isAdmin && (
              <RightDrawerFrame
                onClose={() => setArrangingReq(null)}
                zClass="z-50"
                wide
                isLight={isLight}
                ariaLabel={`Arrange hardware for ${arrangingReq.reqId}`}
              >
              <div className={SIM_HEADER_CLS}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={SIM_ICON_BOX_CLS}>
                      <BatteryCharging className="w-4 h-4 text-[#5cc8ff]" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-white truncate">
                        Arrange Hardware &amp; Battery Serials for Branch
                      </h3>
                      <p className="text-[11.5px] text-slate-300 mt-0.5 truncate">
                        Requisition {arrangingReq.reqId} · Assign to Code {arrangingReq.branchId} ({arrangingReq.branchName}) · {arrangingReq.posQty} POS &amp; {arrangingReq.sbQty} Sound Box
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setArrangingReq(null)}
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
                    onClick={() => setArrangeStep('ARRANGE')}
                    className={simStepPillCls(arrangeStep === 'ARRANGE', true)}
                  >
                    <span className={simStepNumCls(arrangeStep === 'ARRANGE')}>1</span>
                    <span>Arrange Serials</span>
                  </button>

                  <ArrowRight className="w-3 h-3 text-slate-300 shrink-0" />

                  <button
                    type="button"
                    onClick={() => {
                      const errs = validateDispatch(stagedItems);
                      setDispatchErrors(errs);
                      if (!errs.length) setArrangeStep('PREVIEW');
                    }}
                    className={simStepPillCls(arrangeStep === 'PREVIEW', true)}
                  >
                    <span className={simStepNumCls(arrangeStep === 'PREVIEW')}>2</span>
                    <span>Dispatch Impact Preview</span>
                  </button>
                </div>

                <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#1e5b88]" />
                  <span>Double-Step Safeguard</span>
                </div>
              </div>

              {arrangeStep === 'ARRANGE' ? (
                <form onSubmit={handleProceedToPreview} className="p-6 flex flex-col gap-4 text-xs">
                  <div
                    className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                      isLight
                        ? 'bg-slate-50/70 border-slate-200'
                        : 'bg-[#18191e] border-white/10'
                    }`}
                  >
                    <div>
                      <span className="font-bold text-sm">
                        Target Branch: Code {arrangingReq.branchId} — {arrangingReq.branchName}
                      </span>
                      <span className={`block text-xs mt-0.5 ${subtextClass}`}>
                        Requested by {arrangingReq.staff}{cleanReqReason(arrangingReq.reason) ? ` · Reason: ${cleanReqReason(arrangingReq.reason)}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={rerunAutoMatch}
                        title="Fill each line with the oldest available Head Office unit of that type (FIFO)"
                        className="px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] transition shadow-2xs text-xs"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                        <span>Auto-Match from HO Stock</span>
                      </button>
                    </div>
                  </div>

                  <div className={`p-3.5 rounded-xl border flex flex-col gap-2 ${isLight ? 'bg-white border-slate-200' : 'bg-[#18191e] border-white/10'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">Upload or paste the serial list</span>
                      <label className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer inline-flex items-center gap-1.5">
                        <Upload className="w-3.5 h-3.5" aria-hidden />
                        <span>Choose CSV / TXT file</span>
                        <input type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(e) => { onSerialFile(e.target.files?.[0]); e.target.value = ''; }} />
                      </label>
                    </div>
                    <textarea
                      rows={3}
                      value={serialText}
                      onChange={(e) => setSerialText(e.target.value)}
                      placeholder={'One serial per line. For a POS Terminal you can add the battery serial after a comma, for example:\nP12345678, B98765432'}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[11px] ${subtextClass}`}>Serials fill the free lines by type. Units not in Head Office stock are reported, not added.</span>
                      <button type="button" disabled={!serialText.trim()} onClick={() => applySerialList(serialText)} className="px-3 py-1.5 rounded-lg bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] font-semibold disabled:opacity-40 cursor-pointer transition">Match serials</button>
                    </div>
                    {serialReport.length > 0 && (
                      <ul role="status" className="text-[11px] space-y-0.5">
                        {serialReport.slice(0, 8).map((l, i) => <li key={i} className={i === 0 ? 'text-emerald-700' : 'text-amber-700'}>{l}</li>)}
                        {serialReport.length > 8 && <li className="text-amber-700">…and {serialReport.length - 8} more.</li>}
                      </ul>
                    )}
                  </div>

                  {shortfall && (
                    <div role="status" className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 font-semibold flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{shortfall}</span>
                    </div>
                  )}

                  {dispatchErrors.length > 0 && (
                    <div role="alert" className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-semibold">
                      <div className="flex items-center gap-2 mb-1">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>Fix these before dispatching:</span>
                      </div>
                      <ul className="list-disc pl-6 space-y-0.5 font-medium">
                        {dispatchErrors.slice(0, 12).map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                        {dispatchErrors.length > 12 && <li>…and {dispatchErrors.length - 12} more.</li>}
                      </ul>
                    </div>
                  )}

                  <div className="overflow-x-auto max-h-[520px] rounded-xl border border-slate-200 dark:border-[#003b5c] shadow-2xs">
                    <table className="w-full text-left text-xs">
                      <thead className="glass-table-thead text-[11px] uppercase font-extrabold sticky top-0 z-10 shadow-xs">
                        <tr>
                          <th className="py-3 px-3.5 w-12 text-center">No.</th>
                          <th className="py-3 px-4 w-36">Device Type</th>
                          <th className="py-3 px-4 w-44">Model</th>
                          <th className="py-3 px-4 min-w-[280px]">Arranged Device Serial *</th>
                          <th className="py-3 px-4 w-56">Arranged Battery Serial *</th>
                        </tr>
                      </thead>
                      <tbody
                        className={`divide-y ${
                          isLight ? 'divide-[#d8e2ea]' : 'divide-[#003b5c]'
                        }`}
                      >
                        {stagedItems.map((item, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/80 dark:hover:bg-white/5 transition-colors">
                            <td className="py-2.5 px-3.5 font-mono font-bold text-center text-slate-500">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-4 font-bold">
                              {item.type === 'POS Terminal' ? (
                                <span className="inline-flex items-center gap-1.5 text-[#184e77] dark:text-[#5cc8ff]">
                                  <Cpu className="w-3.5 h-3.5 shrink-0" />
                                  POS Terminal
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-[#4F518C] dark:text-[#a2a5e0]">
                                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                                  Sound Box
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4">
                              <input
                                type="text"
                                aria-label={`Model for line ${idx + 1}`}
                                value={item.model}
                                onChange={(e) =>
                                  handleUpdateStagedItem(idx, 'model', e.target.value)
                                }
                                className={`w-full rounded-lg px-3 py-2 text-xs border ${
                                  isLight
                                    ? 'bg-white border-slate-300 text-[#002f49] focus:border-[#155484]'
                                    : 'bg-[#001a2c] border-[#003b5c] text-white focus:border-sky-400'
                                }`}
                              />
                            </td>
                            <td className="py-2.5 px-4">
                              {(() => {
                                const availableForType =
                                  (item.type === 'POS Terminal' ? availableHqPos : availableHqSb).filter(
                                    (d) => norm(d.serial) === norm(item.serial) || !chosenSerials.has(norm(d.serial))
                                  );
                                return (
                                  <select
                                    required
                                    aria-label={`Device serial for line ${idx + 1}`}
                                    value={item.serial}
                                    onChange={(e) =>
                                      handleUpdateStagedItem(idx, 'serial', e.target.value)
                                    }
                                    className={`w-full rounded-lg px-3 py-2 text-xs font-mono font-normal border ${
                                      isLight
                                        ? 'bg-white border-slate-300 text-[#002f49] focus:border-[#155484]'
                                        : 'bg-[#001a2c] border-[#003b5c] text-white focus:border-sky-400'
                                    }`}
                                  >
                                    <option value="">-- Select from Stock Inventory --</option>
                                    {availableForType.map((d) => (
                                      <option key={d.serial} value={d.serial}>
                                        {d.serial} — {d.model} {d.batterySerial ? `(Bat: ${d.batterySerial})` : ''}
                                      </option>
                                    ))}
                                    {item.serial &&
                                      !availableForType.some((d) => d.serial === item.serial) && (
                                        <option value={item.serial}>
                                          {item.serial} (not available in HQ stock)
                                        </option>
                                      )}
                                  </select>
                                );
                              })()}
                            </td>
                            <td className="py-2.5 px-4">
                              <input
                                type="text"
                                required={item.type === 'POS Terminal'}
                                aria-label={`Battery serial for line ${idx + 1}`}
                                placeholder={item.type === 'POS Terminal' ? 'Battery serial on the unit' : 'Optional'}
                                value={item.batterySerial}
                                onChange={(e) =>
                                  handleUpdateStagedItem(
                                    idx,
                                    'batterySerial',
                                    e.target.value
                                  )
                                }
                                className={`w-full rounded-lg px-3 py-2 text-xs font-mono font-bold border ${
                                  isLight
                                    ? 'bg-white border-slate-300 text-slate-900 focus:border-[#155484]'
                                    : 'bg-black/20 border-white/10 text-white focus:border-sky-400'
                                }`}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {reqMats.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 flex flex-col gap-2.5">
                      <div className="font-bold text-slate-800 text-[13px]">Materials requested · sent from Head Office stock</div>
                      <div className="grid sm:grid-cols-2 gap-2.5">
                        {reqMats.map((m) => (
                          <label key={m.code} className="flex flex-col gap-1 font-semibold text-slate-600">
                            <span>{m.name} <span className="font-normal text-slate-500">(requested {arrangingReq.materials?.[m.code]})</span></span>
                            {m.tracking === 'QTY' ? (
                              <input type="number" min={0} max={arrangingReq.materials?.[m.code]} value={matQty[m.code] ?? ''} onChange={(e) => setMatQty((x) => ({ ...x, [m.code]: e.target.value }))}
                                className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-bold" aria-label={`${m.name} to send`} />
                            ) : (
                              <textarea rows={3} value={matNums[m.code] || ''} onChange={(e) => setMatNums((x) => ({ ...x, [m.code]: e.target.value }))}
                                placeholder={m.code === 'SIM' ? 'One SIM number per line, e.g. 096 555 0142' : 'One battery serial per line'}
                                className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono" aria-label={`${m.name} numbers`} />
                            )}
                          </label>
                        ))}
                      </div>
                      <span className="text-[11px] text-slate-500 font-normal">Each SIM and battery must be in Head Office stock. Devices and materials are dispatched together: if one item is refused, nothing is sent.</span>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-[#003b5c]">
                    <button
                      type="button"
                      onClick={() => setArrangingReq(null)}
                      className="px-4 py-2 rounded-lg text-xs font-semibold border bg-white hover:bg-slate-100 text-slate-700 border-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 rounded-lg text-xs font-bold bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] shadow-2xs cursor-pointer flex items-center gap-2 transition"
                    >
                      <span>Review Dispatch (Step 2 Preview)</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </form>
              ) : (
                /* STEP 2: DISPATCH PREVIEW & VERIFICATION */
                <div className="p-6 flex flex-col gap-4 text-xs">
                  {(() => { const ms = materialsToSend(); return ms.count > 0 && (
                    <div className="p-3 rounded-xl border border-sky-200 bg-sky-50 text-sky-900">
                      <b>Materials to send:</b> {[...Object.entries(ms.qty).map(([c, n]) => `${materialName(c)} ×${n}`), ...Object.entries(ms.serials).map(([c, l]) => `${materialName(c)} ${l.length} (${l.slice(0, 3).join(', ')}${l.length > 3 ? '…' : ''})`)].join(' · ')}
                    </div>
                  ); })()}
                  {/* Alert Banner */}
                  <div className="p-3.5 rounded-xl border bg-amber-50 border-amber-200 text-amber-900 flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-extrabold text-xs block">
                        Verify Stock Transfer Custody Before Dispatching
                      </span>
                      <p className="text-[11px] mt-0.5 opacity-90 leading-relaxed">
                        Dispatching allocates <strong>{stagedItems.length} hardware unit(s)</strong> in Head Office Admin Stock (Code 100) to <strong>Branch Code {arrangingReq.branchId} ({arrangingReq.branchName})</strong>. Custody moves to the branch when the branch confirms receipt.
                      </p>
                    </div>
                  </div>

                  {/* Summary Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-xl border bg-slate-50 border-slate-200">
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">Requisition ID</span>
                      <span className="font-mono font-bold text-xs text-slate-800 mt-0.5 block">{arrangingReq.reqId}</span>
                    </div>

                    <div className="p-3 rounded-xl border bg-slate-50 border-slate-200">
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">Target Branch</span>
                      <span className="font-bold text-xs text-slate-800 mt-0.5 block truncate">Code {arrangingReq.branchId} — {arrangingReq.branchName}</span>
                    </div>

                    <div className="p-3 rounded-xl border bg-slate-50 border-slate-200">
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">Requested By</span>
                      <span className="font-medium text-xs text-slate-800 mt-0.5 block truncate">{arrangingReq.staff}</span>
                    </div>

                    <div className="p-3 rounded-xl border bg-slate-50 border-slate-200">
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">Total Dispatched</span>
                      <span className="font-bold text-xs text-emerald-700 mt-0.5 block">{stagedItems.filter((it) => it.type === 'POS Terminal').length} POS · {stagedItems.filter((it) => it.type === 'Sound Box').length} SB</span>
                    </div>
                  </div>

                  {/* Arranged Items Preview Table */}
                  <div className="overflow-x-auto max-h-[460px] rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="glass-table-thead text-[11px] uppercase font-extrabold sticky top-0 z-10 shadow-xs">
                        <tr>
                          <th className="py-2.5 px-3.5 w-12 text-center">No.</th>
                          <th className="py-2.5 px-4 w-36">Device Type</th>
                          <th className="py-2.5 px-4 w-44">Model</th>
                          <th className="py-2.5 px-4 min-w-[280px]">Serial Number</th>
                          <th className="py-2.5 px-4 w-56">Battery Serial</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {stagedItems.map((item, idx) => (
                          <tr key={idx} className="hover:bg-slate-50">
                            <td className="py-2 px-3.5 font-mono font-bold text-center text-slate-500">{idx + 1}</td>
                            <td className="py-2 px-4 font-semibold text-slate-800">{item.type}</td>
                            <td className="py-2 px-4 text-slate-600">{item.model}</td>
                            <td className="py-2 px-4 font-mono font-normal text-slate-700 dark:text-slate-300">{item.serial}</td>
                            <td className="py-2 px-4 font-mono text-slate-700">{item.batterySerial}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Branch personnel will receive an automated dispatch notification to acknowledge physical receipt.</span>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setArrangeStep('ARRANGE')}
                      className="px-4 py-2 rounded-lg text-xs font-semibold border bg-white hover:bg-slate-100 text-slate-700 border-slate-300 cursor-pointer flex items-center gap-1.5"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Back to Edit Serials</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleFinalDispatch}
                      className="px-5 py-2 rounded-lg text-xs font-bold bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] shadow-2xs cursor-pointer flex items-center gap-2 transition"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>Confirm &amp; Dispatch to Branch Code {arrangingReq.branchId}</span>
                    </button>
                  </div>
                </div>
              )}
              </RightDrawerFrame>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Requisition Details Modal */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {selectedRequisition && (
              <RightDrawerFrame
                onClose={() => setSelectedRequisition(null)}
                zClass="z-50"
                isLight={isLight}
                ariaLabel={`Requisition ${selectedRequisition.reqId}`}
              >
                  {/* SIM-Style Header Bar */}
                  <div className={SIM_HEADER_CLS}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={SIM_ICON_BOX_CLS}>
                          <ScrollText className="w-4 h-4 text-[#5cc8ff]" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-base font-bold text-white tracking-tight truncate">
                              {selectedRequisition.type === 'STOCK_RETURN' ? 'Stock Return' : 'Stock Request'}
                            </h3>
                            <CopyableRecordId id={selectedRequisition.reqId} variant="pill" />
                          </div>
                          <p className="text-[11.5px] text-slate-300 font-mono mt-0.5 truncate">
                            {selectedRequisition.staff || 'Branch Staff'} · Branch Code {selectedRequisition.branchId} ({selectedRequisition.branchName})
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedRequisition(null)}
                        className={SIM_CLOSE_BTN_CLS}
                        title="Close modal"
                        aria-label="Close"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Body Content */}
                  <div className={`${SIM_BODY_CLS} text-xs`}>
                    {/* Summary Cards Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className={`p-3 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Requested Date</span>
                        <span className="font-mono text-xs font-semibold mt-0.5 block">{selectedRequisition.date}</span>
                      </div>
                      <div className={`p-3 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Requested By</span>
                        <span className="text-xs font-semibold truncate mt-0.5 block">{selectedRequisition.staff || 'Branch Staff'}</span>
                      </div>
                      <div className={`p-3 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Branch Location</span>
                        <span className="text-xs font-semibold truncate mt-0.5 block" title={selectedRequisition.branchName}>Code {selectedRequisition.branchId} · {formatBranchName(selectedRequisition.branchName)}</span>
                      </div>
                      <div className={`p-3 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Requested Qty</span>
                        <span className="text-xs font-semibold mt-0.5 block">
                          {(selectedRequisition.posQty || 0) + (selectedRequisition.sbQty || 0)} Hardware Units
                          {Object.keys(selectedRequisition.materials || {}).length > 0 && (
                            <> · {Object.values(selectedRequisition.materials || {}).reduce((s, n) => s + Number(n), 0)} Materials</>
                          )}
                        </span>
                        <span className="text-[11px] text-slate-500 mt-0.5 block">
                          {selectedRequisition.posQty || 0} POS · {selectedRequisition.sbQty || 0} Sound Box
                        </span>
                      </div>
                    </div>

                    {/* Reason */}
                    <div className={`p-3 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Request Reason</span>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{cleanReqReason(selectedRequisition.reason) || 'No specific reason entered.'}</p>
                      {selectedRequisition.status === 'REJECTED' && (
                        <div className="mt-2 p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs">
                          <strong>Rejection Note:</strong> {selectedRequisition.rejectReason || 'Rejected by management'}
                          {selectedRequisition.rejectedBy && ` (by ${selectedRequisition.rejectedBy})`}
                        </div>
                      )}
                    </div>

                    {/* Detailed Requested Quantities & Materials Breakdown */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                          <Package className="w-4 h-4 text-[#184e77]" />
                          <span>Detailed Requested Quantities</span>
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-slate-500">
                          {(selectedRequisition.posQty || 0) + (selectedRequisition.sbQty || 0)} Units · {Object.values(selectedRequisition.materials || {}).reduce((s, n) => s + Number(n), 0)} Materials
                        </span>
                      </div>
                      <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-x-auto bg-white dark:bg-slate-800/60 shadow-2xs">
                        <table className="w-full text-left text-xs">
                          <thead className="glass-table-thead text-[10.5px] uppercase text-white font-extrabold">
                            <tr>
                              <th className="py-2 px-2.5 w-9 text-center">No.</th>
                              <th className="py-2 px-2.5">Item</th>
                              <th className="py-2 px-2.5">Category</th>
                              <th className="py-2 px-2.5 text-right whitespace-nowrap">Qty</th>
                              <th className="py-2 px-2.5 whitespace-nowrap">Fulfillment</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                            {selectedRequisition.posQty > 0 && (
                              <tr className="hover:bg-slate-50 dark:hover:bg-white/5">
                                <td className="py-2.5 px-3 text-center font-mono text-slate-400">1</td>
                                <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                                  <Cpu className="w-4 h-4 text-[#184e77]" />
                                  <span>POS Terminal</span>
                                </td>
                                <td className="py-2.5 px-3 text-slate-500">Hardware Unit</td>
                                <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                                  {selectedRequisition.posQty} Units
                                </td>
                                <td className="py-2.5 px-3">
                                  {selectedRequisition.arrangedDevices?.filter((d) => d.type === 'POS Terminal').length ? (
                                    <span className="chip chip-green font-mono text-[11px]">
                                      {selectedRequisition.arrangedDevices.filter((d) => d.type === 'POS Terminal').length} allocated
                                    </span>
                                  ) : (
                                    <span className="text-slate-400 italic">Pending Allocation</span>
                                  )}
                                </td>
                              </tr>
                            )}
                            {selectedRequisition.sbQty > 0 && (
                              <tr className="hover:bg-slate-50 dark:hover:bg-white/5">
                                <td className="py-2.5 px-3 text-center font-mono text-slate-400">
                                  {selectedRequisition.posQty > 0 ? 2 : 1}
                                </td>
                                <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                                  <Volume2 className="w-4 h-4 text-[#4F518C]" />
                                  <span>Sound Box</span>
                                </td>
                                <td className="py-2.5 px-3 text-slate-500">Hardware Unit</td>
                                <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                                  {selectedRequisition.sbQty} Units
                                </td>
                                <td className="py-2.5 px-3">
                                  {selectedRequisition.arrangedDevices?.filter((d) => d.type === 'Sound Box').length ? (
                                    <span className="chip chip-green font-mono text-[11px]">
                                      {selectedRequisition.arrangedDevices.filter((d) => d.type === 'Sound Box').length} allocated
                                    </span>
                                  ) : (
                                    <span className="text-slate-400 italic">Pending Allocation</span>
                                  )}
                                </td>
                              </tr>
                            )}
                            {Object.entries(selectedRequisition.materials || {})
                              .filter(([, n]) => Number(n) > 0)
                              .map(([code, qty], idx) => {
                                const baseIdx = (selectedRequisition.posQty > 0 ? 1 : 0) + (selectedRequisition.sbQty > 0 ? 1 : 0);
                                const sentQty = selectedRequisition.materialsSent?.qty?.[code];
                                const sentSerials = selectedRequisition.materialsSent?.serials?.[code];
                                return (
                                  <tr key={code} className="hover:bg-slate-50 dark:hover:bg-white/5">
                                    <td className="py-2.5 px-3 text-center font-mono text-slate-400">{baseIdx + idx + 1}</td>
                                    <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                                      <Boxes className="w-3.5 h-3.5 text-amber-600" />
                                      <span>{materialName(code)}</span>
                                    </td>
                                    <td className="py-2.5 px-3 text-slate-500">
                                      {code === 'SIM' ? 'SIM Card' : code === 'BATTERY' ? 'Battery' : 'Accessory'}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                                      {qty} pcs
                                    </td>
                                    <td className="py-2.5 px-3">
                                      {sentSerials && sentSerials.length > 0 ? (
                                        <div className="flex flex-col gap-0.5">
                                          <span className="chip chip-sky font-mono text-[11px] w-fit">
                                            {sentSerials.length} sent
                                          </span>
                                          <span className="text-[10px] text-slate-500 font-mono truncate max-w-[200px]" title={sentSerials.join(', ')}>
                                            {sentSerials.join(', ')}
                                          </span>
                                        </div>
                                      ) : sentQty !== undefined && sentQty > 0 ? (
                                        <span className="chip chip-sky font-mono text-[11px]">
                                          {sentQty} dispatched
                                        </span>
                                      ) : (
                                        <span className="text-slate-400 italic">Pending Dispatch</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            {selectedRequisition.posQty === 0 &&
                              selectedRequisition.sbQty === 0 &&
                              Object.entries(selectedRequisition.materials || {}).filter(([, n]) => Number(n) > 0).length === 0 && (
                                <tr>
                                  <td colSpan={5} className="py-6 text-center text-slate-400 text-xs">
                                    No hardware or materials requested.
                                  </td>
                                </tr>
                              )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Hardware Items Table */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          Allocated Serials ({((selectedRequisition.arrangedDevices || []).length || (selectedRequisition.returnSerials || []).length)} Units)
                        </span>
                      </div>
                      <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden">
                        <table className="w-full text-left text-xs">
                          <thead className="glass-table-thead text-[11px] uppercase text-white font-extrabold">
                            <tr>
                              <th className="py-2 px-3 w-10 text-center">No.</th>
                              <th className="py-2 px-3">Device Type</th>
                              <th className="py-2 px-3">Model</th>
                              <th className="py-2 px-3">Serial Number</th>
                              <th className="py-2 px-3">Battery Serial</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                            {selectedRequisition.arrangedDevices && selectedRequisition.arrangedDevices.length > 0 ? (
                              selectedRequisition.arrangedDevices.map((dev, idx) => (
                                <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-white/5">
                                  <td className="py-2 px-3 text-center font-mono text-slate-400">{idx + 1}</td>
                                  <td className="py-2 px-3 font-medium">{dev.type}</td>
                                  <td className="py-2 px-3 text-slate-500">{dev.model || '-'}</td>
                                  <td className="py-2 px-3 font-mono font-normal text-slate-700 dark:text-slate-300">{dev.serial}</td>
                                  <td className="py-2 px-3 font-mono text-slate-500">{dev.batterySerial || '-'}</td>
                                </tr>
                              ))
                            ) : selectedRequisition.returnSerials && selectedRequisition.returnSerials.length > 0 ? (
                              selectedRequisition.returnSerials.map((sn, idx) => (
                                <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-white/5">
                                  <td className="py-2 px-3 text-center font-mono text-slate-400">{idx + 1}</td>
                                  <td className="py-2 px-3 font-medium">Returned Unit</td>
                                  <td className="py-2 px-3 text-slate-500">-</td>
                                  <td className="py-2 px-3 font-mono font-normal text-slate-700 dark:text-slate-300">{sn}</td>
                                  <td className="py-2 px-3 font-mono text-slate-500">-</td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                                  No serial numbers have been allocated to this request yet.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="px-6 py-3.5 border-t border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/40 shrink-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedRequisition.status === 'PENDING_ADMIN' && (
                        <>
                          {Boolean(onEditRequisition) && selectedRequisition.type !== 'STOCK_RETURN' && (
                            <button
                              type="button"
                              onClick={() => {
                                const r = selectedRequisition;
                                setSelectedRequisition(null);
                                openEdit(r);
                              }}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition shadow-2xs active:scale-[0.985]"
                              title="Edit the quantity or reason"
                              aria-label="Edit"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden />
                              <span>Edit</span>
                            </button>
                          )}
                          {role === 'SUPER_ADMIN' && onDeleteRequisition && (
                            <button
                              type="button"
                              onClick={() => {
                                const r = selectedRequisition;
                                setSelectedRequisition(null);
                                setDeletingReq(r);
                                setDeleteText('');
                              }}
                              data-req-delete={selectedRequisition.reqId}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 cursor-pointer transition shadow-2xs active:scale-[0.985]"
                              title="Delete this request (Super Admin)"
                              aria-label="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden />
                              <span>Delete</span>
                            </button>
                          )}
                          {isAdmin && onRejectRequisition && (
                            <button
                              type="button"
                              onClick={() => {
                                const r = selectedRequisition;
                                setSelectedRequisition(null);
                                setRejectingReq(r);
                                setRejectText('');
                              }}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 cursor-pointer transition shadow-2xs active:scale-[0.985]"
                              title="Reject this request with a reason (for example no stock)"
                              aria-label="Reject"
                            >
                              <Ban className="w-3.5 h-3.5" aria-hidden />
                              <span>Reject</span>
                            </button>
                          )}
                          {selectedRequisition.type === 'STOCK_RETURN' ? (
                            isAdmin ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const r = selectedRequisition;
                                  setSelectedRequisition(null);
                                  onApproveReturnRequisition?.(r.reqId, r.returnSerials, r.reason);
                                }}
                                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition active:scale-[0.985]"
                                title="Approve and receive the returned units into Head Office stock"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden />
                                <span>Approve &amp; Receive</span>
                              </button>
                            ) : (
                              <span className="cell-sub italic">Awaiting HQ</span>
                            )
                          ) : isAdmin ? (
                            <button
                              type="button"
                              onClick={() => {
                                const r = selectedRequisition;
                                setSelectedRequisition(null);
                                openArrangeModal(r);
                              }}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/40 text-sky-700 dark:text-sky-300 inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition active:scale-[0.985]"
                              title="Choose the serials and dispatch to the branch"
                              aria-label="Dispatch"
                            >
                              <Truck className="w-3.5 h-3.5" aria-hidden />
                              <span>Dispatch</span>
                            </button>
                          ) : (
                            <span className="cell-sub italic">Awaiting HQ</span>
                          )}
                        </>
                      )}
                      {selectedRequisition.status === 'DISPATCHED' && (
                        <button
                          type="button"
                          onClick={() => {
                            const r = selectedRequisition;
                            setSelectedRequisition(null);
                            onReceiveRequisition(r.reqId);
                          }}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition active:scale-[0.985]"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden />
                          <span>Confirm Receipt</span>
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedRequisition(null)}
                      className={`${SIM_BTN_PRIMARY_CLS} ml-auto`}
                    >
                      Close Details
                    </button>
                  </div>
              </RightDrawerFrame>
            )}
          </AnimatePresence>,
          document.body
        )}

    </div>
  );
};

export const RequisitionsTab = React.memo(RequisitionsTabComponent);
