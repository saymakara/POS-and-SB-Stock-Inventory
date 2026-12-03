import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { User as AppUser } from '../types';
import {
  Device,
  Branch,
  UserRole,
  LifecycleStage,
  STAGE_ORDER,
  getBatteryLifecycleStatus,
  ThemeMode,
  CustomFieldDefinition,
  DEFAULT_CUSTOM_FIELDS,
  resolveActiveCustomFieldsForDevice,
} from '../types';
import { fetchSerialsPage } from '../services/materialsService';
import { getCachedMvStaff, mvTelegramMap } from '../services/mvStaffService';
import { STAGE_META } from '../data/initialData';
import { normalizeStaffName, extractEmpIdFromName, resolveStaffFromDirectory } from '../utils/staffUtils';
import { todayPP } from '../utils/time';
import { phoneFor, canSeeFullContact } from '../utils/privacy';
import { isValidMidForType, midRuleError } from '../utils/display';
import { ALLOWED_NEXT, canMove, moveError, onMove } from '../utils/stages';
import { AnimatePresence } from 'motion/react';
import {
  RightDrawerFrame,
  SIM_HEADER_CLS,
  SIM_ICON_BOX_CLS,
  SIM_HEADER_TAG_CLS,
  SIM_HEADER_SUBTAG_CLS,
  SIM_CLOSE_BTN_CLS,
  SIM_SUBHEADER_CLS,
  SIM_BODY_CLS,
  SIM_CARD_CLS,
  SIM_FOOTER_CLS,
  SIM_BTN_CANCEL_CLS,
  SIM_BTN_PRIMARY_CLS,
  simStepPillCls,
  simStepNumCls,
} from './RightDrawerShell';
import {
  Layers,
  UserCheck,
  X,
  RotateCcw,
  Cpu,
  Volume2,
  BatteryCharging,
  Building2,
  Store,
  ChevronDown,
  AlertTriangle,
  Sparkles,
  FileText,
  SearchX,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  SlidersHorizontal,
  AlertCircle,
  Send,
  Pencil,
  Copy,
  Check,
} from 'lucide-react';

const HARDWARE_PRIMARY_STEPS: Record<string, { step: string; title: string; subtitle: string }> = {
  HQ_STOCK: { step: '1', title: 'HQ Stock', subtitle: 'Head Office (100)' },
  BRANCH_RESERVE: { step: '2', title: 'Branch Reserve', subtitle: 'Ready on shelf' },
  CONFIGURING: { step: '3', title: 'Push Config', subtitle: 'Field activation' },
  COMPLETE: { step: '4', title: 'Deployed Live', subtitle: 'Active merchant' },
};

interface BranchStaffOption {
  name: string;
  empId?: string;
  branchId: string;
  telegram?: string;
  label: string;
  isCurrentBranch: boolean;
}

const branchStaffCache = new WeakMap<readonly AppUser[], WeakMap<readonly Branch[], Map<string, BranchStaffOption[]>>>();

function getCachedBranchStaffOptions(
  users: readonly AppUser[],
  branches: readonly Branch[],
  targetBranchId: string,
): BranchStaffOption[] {
  let byBranches = branchStaffCache.get(users);
  if (!byBranches) {
    byBranches = new WeakMap();
    branchStaffCache.set(users, byBranches);
  }
  let byBranchId = byBranches.get(branches);
  if (!byBranchId) {
    byBranchId = new Map();
    byBranches.set(branches, byBranchId);
  }
  const hit = byBranchId.get(targetBranchId);
  if (hit) return hit;

  const list: BranchStaffOption[] = [];
  const mvTg = mvTelegramMap(getCachedMvStaff());   // (3 Dec 2026) Telegram handles live on Merchant Visit staff
  const seenNames = new Set<string>();
  const seenEmpIds = new Set<string>();

  for (let i = 0; i < users.length; i++) {
    const u = users[i];
    if (u.status === 'Suspended') continue;
    const uBranch = String(u.branchId || '').trim();
    if (targetBranchId && uBranch !== targetBranchId) continue;

    const baseName = normalizeStaffName(u.name);
    if (!baseName) continue;
    const nameKey = baseName.toLowerCase();
    const empIdKey = u.empId?.trim().toLowerCase();

    if (seenNames.has(nameKey) || (empIdKey && seenEmpIds.has(empIdKey))) continue;
    seenNames.add(nameKey);
    if (empIdKey) seenEmpIds.add(empIdKey);

    list.push({
      name: baseName,
      empId: u.empId?.trim(),
      branchId: uBranch,
      telegram: mvTg.get(empIdKey || '') || mvTg.get(nameKey) || u.telegramUsername?.trim(),
      label: `${baseName}${u.empId ? ` (${u.empId})` : ''}`,
      isCurrentBranch: true,
    });
  }

  const currentBranchObj = branches.find((b) => String(b.code || b.id).trim() === targetBranchId);
  if (currentBranchObj) {
    for (const s of currentBranchObj.staff || []) {
      const baseName = normalizeStaffName(s);
      if (!baseName) continue;
      const nameKey = baseName.toLowerCase();
      const embeddedEmpId = extractEmpIdFromName(s)?.toLowerCase();

      if (seenNames.has(nameKey) || (embeddedEmpId && seenEmpIds.has(embeddedEmpId))) continue;
      seenNames.add(nameKey);
      if (embeddedEmpId) seenEmpIds.add(embeddedEmpId);

      list.push({
        name: baseName,
        empId: embeddedEmpId,
        branchId: targetBranchId,
        telegram: mvTg.get(embeddedEmpId || '') || mvTg.get(nameKey) || undefined,
        label: `${baseName}${embeddedEmpId ? ` (${embeddedEmpId})` : ''}`,
        isCurrentBranch: true,
      });
    }
  }

  list.sort((a, b) => a.name.localeCompare(b.name));
  byBranchId.set(targetBranchId, list);
  return list;
}

interface WorkflowModalProps {
  device: Device | null;
  isOpen?: boolean;
  branches: Branch[];
  users?: AppUser[];
  role: UserRole;
  theme?: ThemeMode;
  customFields?: CustomFieldDefinition[];
  onClose: () => void;
  onSave: (
    serial: string,
    updates: {
      stage: LifecycleStage;
      branchId: string;
      staff: string;
      merchantName: string;
      merchantPhone?: string;
      location?: string;
      address?: string;
      mid: string;
      tid: string;
      note: string;
      deployedDate: string;
      batteryInstalledDate: string;
      batterySerial?: string;
      customFields?: Record<string, string>;
      /** Status texts that go with the stage (from utils/stages statusOf). */
      deploymentStatus?: string;
      stockStatus?: string;
    }
  ) => void;
  onReturnToAdminStock?: (serial: string, reason: string) => void;
  onRequestReturnToAdminStock?: (serial: string, reason: string) => void;
  onReturnToBranchReserve?: (serial: string, branchId: string, reason: string) => void;
  onRemoveFromDashboard?: (serial: string, reason: string) => void;
  onChangeBattery?: (device: Device) => void;
  onNotifyConfigReady?: (serialOrSerials: string | string[]) => void;
  onRenameSerial?: (oldSerial: string, newSerial: string) => Promise<string>;
  /** Super Admin only: delete this unit from the whole system (database included) */
  onDeletePermanently?: (serial: string) => void;
  /** Signed-in operator's name/label (recorded as custodian when a unit goes to HQ stock). */
  operatorLabel?: string;
  /** 'RETURN': open straight on Return (from the Return button in Stock Inventory) */
  preset?: '' | 'RETURN';
}

type WorkflowDrawerContentProps = Omit<WorkflowModalProps, 'isOpen' | 'device'> & {
  device: Device;
};

const WorkflowDrawerContent: React.FC<WorkflowDrawerContentProps> = ({
  device,
  branches,
  users = [],
  role,
  theme = 'light',
  customFields = DEFAULT_CUSTOM_FIELDS,
  onClose,
  onSave,
  onReturnToAdminStock,
  onRequestReturnToAdminStock,
  onReturnToBranchReserve,
  onRemoveFromDashboard,
  preset = '',
  onChangeBattery,
  onNotifyConfigReady,
  onRenameSerial,
  onDeletePermanently,
  operatorLabel = '',
}) => {
  const isLight = theme === 'light';
  const isAdminLike = role === 'SUPER_ADMIN' || role === 'ADMIN';
  // (22 Oct 2026) once a unit is installed, only Admin HQ can change the merchant's details (branch staff add them while installing)
  const merchantLocked = !isAdminLike;
  const showFullPhone = canSeeFullContact(role);

  const [stage, setStage] = useState<LifecycleStage>(() => device?.stage || 'HQ_STOCK');
  const [terminateDestination, setTerminateDestination] =
    useState<'BRANCH_RESERVE' | 'HQ_STOCK'>('BRANCH_RESERVE');
  const [branchId, setBranchId] = useState(() => device?.branchId || '100');
  const [staff, setStaff] = useState(() =>
    device?.staff ? resolveStaffFromDirectory(device.staff, device.branchId, users) : '',
  );
  const [merchantName, setMerchantName] = useState(() => device?.merchantName || '');
  const [mid, setMid] = useState(() => device?.mid || '');
  const [tid, setTid] = useState(() => device?.tid || '');
  const [deployedDate, setDeployedDate] = useState(() => device?.deployedDate || '');
  const [note, setNote] = useState('');
  const [batteryInstalledDate, setBatteryInstalledDate] = useState(
    () => device?.batteryInstalledDate || device?.stockInDate || '',
  );
  const [batterySerial, setBatterySerial] = useState(() => device?.batterySerial || '');
  const [midError, setMidError] = useState('');
  const [editedSerial, setEditedSerial] = useState(() => device?.serial || '');
  const [editingSerial, setEditingSerial] = useState(false);
  const [renamingSerial, setRenamingSerial] = useState(false);
  const [serialRenameMsg, setSerialRenameMsg] = useState('');
  const [copiedSerial, setCopiedSerial] = useState(false);
  const [showOptionalSetup, setShowOptionalSetup] = useState(false);

  // Dynamic Custom Fields State initialized directly on frame 0
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>(() =>
    device
      ? {
          location: device.location || '',
          merchantPhone: showFullPhone ? device.merchantPhone || '' : '',
          address: device.address || '',
          ...(device.customFields || {}),
        }
      : {},
  );
  // Telegram notification double-click safeguard (1-min confirmation window & 1-min cooldown)
  const [confirmingNotify, setConfirmingNotify] = useState(false);
  const [notifyCooldownExpires, setNotifyCooldownExpires] = useState<number>(0);
  const notifyTimerRef = useRef<NodeJS.Timeout | null>(null);
  const notifyExpiresRef = useRef<number>(0);
  const [modalTickerNow, setModalTickerNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const isConfirming = confirmingNotify;
    const isCooling = notifyCooldownExpires > modalTickerNow;
    if (!isConfirming && !isCooling) return;

    const interval = setInterval(() => {
      setModalTickerNow(Date.now());
    }, 1000);

    return () => clearInterval(interval);
  }, [confirmingNotify, notifyCooldownExpires, modalTickerNow]);

  useEffect(() => {
    return () => {
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    };
  }, []);

  const notifyConfirmSecs = confirmingNotify
    ? Math.max(1, Math.ceil((notifyExpiresRef.current - modalTickerNow) / 1000))
    : 0;
  const notifyCooldownSecs = notifyCooldownExpires > modalTickerNow
    ? Math.max(1, Math.ceil((notifyCooldownExpires - modalTickerNow) / 1000))
    : 0;

  const handleNotifyWith2Clicks = () => {
    if (notifyCooldownSecs > 0) return;

    if (confirmingNotify) {
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
      setConfirmingNotify(false);
      notifyExpiresRef.current = 0;
      setNotifyCooldownExpires(Date.now() + 60000);
      if (device) onNotifyConfigReady?.(device.serial);
    } else {
      setConfirmingNotify(true);
      notifyExpiresRef.current = Date.now() + 60000;
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
      notifyTimerRef.current = setTimeout(() => {
        setConfirmingNotify(false);
        notifyExpiresRef.current = 0;
      }, 60000);
    }
  };

  // Double-Step Verification State
  const [modalStep, setModalStep] = useState<'EDIT' | 'PREVIEW'>('EDIT');
  // (23 Oct 2026) Return: the merchant's details are removed (kept in Merchant History) and the unit goes back to stock
  const [returnMode, setReturnMode] = useState<boolean>(() => {
    if (!device) return false;
    const canRet =
      (device.stage === 'COMPLETE' || device.stage === 'CONFIGURING') &&
      Boolean(device.mid || device.merchantName);
    return preset === 'RETURN' && canRet;
  });
  const [returnTo, setReturnTo] = useState<'BRANCH_RESERVE' | 'HQ_STOCK'>('BRANCH_RESERVE');
  const [returnReason, setReturnReason] = useState('Merchant Closed Business');
  interface PendingPayload {
    actionType: 'SAVE' | 'RETURN_BRANCH_RESERVE' | 'RETURN_ADMIN_STOCK' | 'REMOVE_DASHBOARD';
    actionTitle: string;
    stage: LifecycleStage;
    deploymentStatus?: string;
    stockStatus?: string;
    branchId: string;
    branchName: string;
    staff: string;
    merchantName: string;
    merchantPhone?: string;
    location?: string;
    address?: string;
    mid: string;
    tid: string;
    note: string;
    deployedDate: string;
    batteryInstalledDate: string;
    batterySerial: string;
    isBatteryChanged: boolean;
    customFields?: Record<string, string>;
  }
  const [pendingPayload, setPendingPayload] = useState<PendingPayload | null>(null);

  const isSoundBox = device?.type === 'Sound Box';
  const activeCustomFields = useMemo(() => {
    const targetDeviceType: 'POS' | 'SOUND_BOX' = isSoundBox ? 'SOUND_BOX' : 'POS';
    return resolveActiveCustomFieldsForDevice(customFields, targetDeviceType);
  }, [customFields, isSoundBox]);

  // Reset the form synchronously when a different unit is opened (or preset changes) without a frame-1 double render
  const deviceSerial = device?.serial || '';
  const currentSyncKey = `${deviceSerial}|${preset}`;
  const [syncedDeviceKey, setSyncedDeviceKey] = useState<string>(currentSyncKey);
  if (currentSyncKey !== syncedDeviceKey) {
    setSyncedDeviceKey(currentSyncKey);
    if (device) {
      setStage(device.stage);
      setTerminateDestination('BRANCH_RESERVE');
      setBranchId(device.branchId);
      setStaff(device.staff ? resolveStaffFromDirectory(device.staff, device.branchId, users) : '');
      setMerchantName(device.merchantName || '');
      setMid(device.mid || '');
      setTid(device.tid || '');
      setDeployedDate(device.deployedDate || '');
      setNote('');
      setMidError('');
      setEditedSerial(device.serial);
      setEditingSerial(false);
      setSerialRenameMsg('');
      setBatterySerial(device.batterySerial || '');
      setBatteryInstalledDate(device.batteryInstalledDate || device.stockInDate || '');
      setCustomFieldValues({
        location: device.location || '',
        merchantPhone: showFullPhone ? device.merchantPhone || '' : '',
        address: device.address || '',
        ...(device.customFields || {}),
      });
      setModalStep('EDIT');
      setPendingPayload(null);
      setShowOptionalSetup(false);
      setCopiedSerial(false);
      const canRet =
        (device.stage === 'COMPLETE' || device.stage === 'CONFIGURING') &&
        Boolean(device.mid || device.merchantName);
      setReturnMode(preset === 'RETURN' && canRet);
      setReturnTo('BRANCH_RESERVE');
      setReturnReason('Merchant Closed Business');
    }
  }

  // Auto-populate linked SIM serial from SIM Card inventory after the drawer slide-in animation completes
  useEffect(() => {
    if (!device || device.customFields?.simNumber) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchSerialsPage({ code: 'SIM', search: device.serial, page: 1, pageSize: 5 })
        .then(({ rows }) => {
          if (cancelled) return;
          const linkedSim = rows.find(
            (r) => (r.deviceSerial || '').trim().toUpperCase() === device.serial.trim().toUpperCase()
          );
          if (linkedSim?.serial) {
            setCustomFieldValues((prev) =>
              prev.simNumber ? prev : { ...prev, simNumber: linkedSim.serial }
            );
          }
        })
        .catch(() => {
          // Non-critical lookup; keep user-entered value or blank
        });
    }, 360);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [device?.serial]);

  // Synchronize battery serial and commissioning date when replaced via ChangeBatteryModal
  useEffect(() => {
    if (device) {
      setBatterySerial(device.batterySerial || '');
      setBatteryInstalledDate(device.batteryInstalledDate || device.stockInDate || '');
    }
  }, [device?.batterySerial, device?.batteryInstalledDate]);
  const canReturn = Boolean(device && (device.stage === 'COMPLETE' || device.stage === 'CONFIGURING') && (device.mid || device.merchantName));

  /** Stages this unit may move to from where it is now (plus staying put). Branch users never move a unit into HQ stock. */
  const stageOptions = useMemo(() => {
    if (!device) return [] as LifecycleStage[];
    const allowed = new Set<LifecycleStage>([device.stage, ...ALLOWED_NEXT[device.stage]]);
    return STAGE_ORDER.filter(
      (s) => allowed.has(s) && (s === device.stage || isAdminLike || s !== 'HQ_STOCK')
    );
  }, [device, isAdminLike]);

  // selectedBranchObj resolved dynamically

  // WeakMap-cached O(1) staff options per branch so frame 0 opens cleanly without a post-open second render
  const allStaffOptions = useMemo(() => {
    const targetBranchId = String(branchId || '').trim();
    const base = getCachedBranchStaffOptions(users, branches, targetBranchId);
    if (!staff) return base;

    const baseStaff = normalizeStaffName(resolveStaffFromDirectory(staff, targetBranchId, users));
    if (!baseStaff) return base;
    const lower = baseStaff.toLowerCase();
    if (base.some((s) => s.name.toLowerCase() === lower)) return base;

    return [
      ...base,
      {
        name: baseStaff,
        branchId: targetBranchId,
        label: baseStaff,
        isCurrentBranch: true,
      },
    ].sort((a, b) => a.name.localeCompare(b.name));
  }, [users, branches, branchId, staff]);

  const availableStaff = useMemo(() => {
    return allStaffOptions.map((s) => s.name);
  }, [allStaffOptions]);

  if (!device) return null;

  const handleStageChange = (newStage: LifecycleStage) => {
    setStage(newStage);
    setMidError('');
    if (newStage === 'HQ_STOCK') {
      setBranchId('100');
      setStaff(operatorLabel.trim());
    } else if (newStage === 'COMPLETE' && !deployedDate) {
      setDeployedDate(todayPP());
    }
  };

  const handleBranchChange = (newBranchCode: string) => {
    setBranchId(newBranchCode);
    // The officer is chosen explicitly; nobody is pre-selected on a branch change.
    setStaff('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fail = (msg: string) => {
      setMidError(msg);
      return;
    };

    if (returnMode) {                                                   // Return: merchant details removed, unit back to stock
      const why = `Returned: ${returnReason}${note.trim() ? ' – ' + note.trim() : ''}`;
      if (returnTo === 'HQ_STOCK' && isAdminLike) {
        setPendingPayload({ ...quickMove('HQ_STOCK', 'RETURN_ADMIN_STOCK', 'Return to Stock · Admin HQ (Code 100)', '100', operatorLabel.trim(), why), note: why });
      } else {
        const targetBId = branchId && branchId !== '100' ? branchId : (device.branchId !== '100' ? device.branchId : '');
        if (!targetBId) return fail('This unit has no branch to hold it. Return it to Admin HQ stock instead.');
        setPendingPayload({ ...quickMove('BRANCH_RESERVE', 'RETURN_BRANCH_RESERVE', `Return to Stock · Branch Code ${targetBId} reserve`, targetBId, device.staff || '', why), note: why });
      }
      setMidError('');
      setEditedSerial(device.serial);
      setEditingSerial(false);
      setSerialRenameMsg('');
      setModalStep('PREVIEW');
      return;
    }

    // 1. The move itself must be allowed by the device life cycle.
    const stageErr = role === 'SUPER_ADMIN' ? '' : moveError(device.stage, stage, STAGE_META);   // the super admin may move a unit to any stage
    if (stageErr) return fail(stageErr);
    if (!stageOptions.includes(stage)) return fail('Only Admin HQ can move a unit into Head Office stock.');

    if (stage !== 'FAULTY' && stage !== 'LOST' && mid.trim() && !isValidMidForType(mid.trim(), device.type)) {
      return fail(midRuleError(mid.trim(), device.type) || 'Invalid MID format.');
    }

    // FAULTY stays FAULTY (it is never converted to another stage here). The choice only says where the faulty unit
    // is held: at its branch, or (Admin HQ only) back at Head Office (Branch Code 100).
    let finalBranchId = branchId;
    let finalStaff = staff;
    if (stage === 'HQ_STOCK') {
      finalBranchId = '100';
      finalStaff = operatorLabel.trim() || staff;
    } else if (stage === 'FAULTY' && terminateDestination === 'HQ_STOCK' && isAdminLike) {
      finalBranchId = '100';
      finalStaff = operatorLabel.trim() || staff;
    }
    if ((stage === 'BRANCH_RESERVE' || stage === 'CONFIGURING' || stage === 'COMPLETE') && (!finalBranchId || finalBranchId === '100')) {
      return fail('Choose the branch that holds this unit (not Head Office Code 100).');
    }
    if (stage === 'COMPLETE') {
      if (!merchantName.trim()) return fail('Enter the merchant name for an installed unit.');
      if (!isValidMidForType(mid.trim(), device.type)) return fail(midRuleError(mid.trim(), device.type) || 'Enter a valid 15-digit MID for an installed unit.');
      if (!deployedDate) return fail('Choose the installation date.');
    }

    // Validate required custom fields (branch staff may leave the phone blank to keep the one on record).
    for (const f of activeCustomFields) {
      const v = customFieldValues[f.id]?.trim() || (f.id === 'merchantPhone' ? device.merchantPhone || '' : '');
      if (f.required && !v.trim()) return fail(`Attribute "${f.label}" is required by system settings.`);
    }

    const origBatterySerial = device.batterySerial || '';
    const origBatteryDate = device.batteryInstalledDate || device.stockInDate || '';
    const isBatteryChanged =
      batterySerial.trim() !== origBatterySerial || batteryInstalledDate !== origBatteryDate;
    if (isBatteryChanged && device.type === 'POS Terminal' && !batterySerial.trim()) {
      return fail('Enter the serial printed on the new battery (or use the Battery Replacement Wizard).');
    }
    if (batteryInstalledDate && batteryInstalledDate > todayPP()) return fail('The battery date cannot be in the future.');
    setMidError('');

    const locVal = customFieldValues['location'] ?? device.location ?? '';
    const phoneVal = customFieldValues['merchantPhone']?.trim() || device.merchantPhone || '';
    const addrVal = customFieldValues['address'] ?? device.address ?? '';

    // 2. Apply the move: status texts for the stage, and no merchant details once the unit leaves the merchant.
    const moved = onMove(
      {
        ...device,
        branchId: finalBranchId,
        merchantName: merchantName.trim(),
        mid: mid.trim(),
        tid: (/^\d{15}$/.test(mid.trim()) ? mid.trim().slice(-8) : tid.trim()),
        merchantPhone: phoneVal,
        location: locVal,
        address: addrVal,
      },
      stage
    );

    const targetBranch = branches.find((b) => b.code === finalBranchId);
    const leftMerchant = !!device.merchantName && !moved.merchantName;
    const generatedNote =
      note.trim() ||
      (stage === 'FAULTY'
        ? `Device marked faulty / returned${finalBranchId === '100' ? ' and held at Admin HQ (Branch Code 100)' : ` and held at Branch Code ${finalBranchId}`}`
        : stage === 'LOST'
        ? 'Device marked as Device Lost in system inventory'
        : stage !== device.stage
        ? `Stage changed from ${STAGE_META[device.stage].short} to ${STAGE_META[stage].short}${leftMerchant ? ` (merchant ${device.merchantName} detached)` : ''}`
        : 'Device details updated') +
        (isBatteryChanged && !note.trim() ? ` | Battery ${batterySerial.trim()} installed ${batteryInstalledDate}` : '');

    setPendingPayload({
      actionType: 'SAVE',
      actionTitle: 'Save Device Lifecycle & Custody Updates',
      stage: moved.stage,
      deploymentStatus: moved.deploymentStatus,
      stockStatus: moved.stockStatus,
      branchId: finalBranchId,
      branchName: targetBranch ? targetBranch.name : `Branch Code ${finalBranchId}`,
      staff: normalizeStaffName(finalStaff),
      merchantName: moved.merchantName,
      merchantPhone: moved.merchantPhone,
      location: moved.location,
      address: moved.address,
      mid: moved.mid,
      tid: moved.tid,
      note: generatedNote,
      deployedDate,
      batteryInstalledDate,
      batterySerial: batterySerial.trim(),
      isBatteryChanged,
      customFields: { ...customFieldValues, merchantPhone: moved.merchantPhone || '' },
    });
    setModalStep('PREVIEW');
  };

  /** Payload for a quick action that moves the unit (status texts and merchant clearing from onMove). */
  const quickMove = (
    to: LifecycleStage,
    actionType: PendingPayload['actionType'],
    actionTitle: string,
    targetCode: string,
    targetStaff: string,
    defaultNote: string
  ): PendingPayload => {
    const moved = onMove({ ...device, branchId: targetCode }, to);
    const targetBranch = branches.find((b) => b.code === targetCode);
    return {
      actionType,
      actionTitle,
      stage: moved.stage,
      deploymentStatus: moved.deploymentStatus,
      stockStatus: moved.stockStatus,
      branchId: targetCode,
      branchName: targetBranch ? targetBranch.name : `Branch Code ${targetCode}`,
      staff: targetStaff,
      merchantName: moved.merchantName,
      merchantPhone: moved.merchantPhone,
      location: moved.location,
      address: moved.address,
      mid: moved.mid,
      tid: moved.tid,
      note: note.trim() || defaultNote,
      deployedDate: device.deployedDate || '',
      batteryInstalledDate: device.batteryInstalledDate || device.stockInDate || '',
      batterySerial: device.batterySerial || '',
      isBatteryChanged: false,
    };
  };

  const handleFinalCommit = () => {
    if (!pendingPayload || !device) return;

    if (pendingPayload.actionType === 'RETURN_BRANCH_RESERVE') {
      if (onReturnToBranchReserve) {
        onReturnToBranchReserve(
          device.serial,
          pendingPayload.branchId,
          pendingPayload.note
        );
      } else {
        onSave(device.serial, {
          stage: pendingPayload.stage,
          branchId: pendingPayload.branchId,
          staff: pendingPayload.staff,
          merchantName: pendingPayload.merchantName,
          merchantPhone: pendingPayload.merchantPhone,
          location: pendingPayload.location,
          address: pendingPayload.address,
          mid: pendingPayload.mid,
          tid: pendingPayload.tid,
          note: pendingPayload.note,
          deployedDate: pendingPayload.deployedDate,
          batteryInstalledDate: pendingPayload.batteryInstalledDate,
          batterySerial: pendingPayload.batterySerial,
          customFields: pendingPayload.customFields,
          deploymentStatus: pendingPayload.deploymentStatus,
          stockStatus: pendingPayload.stockStatus,
        });
      }
      onClose();
      return;
    }

    if (pendingPayload.actionType === 'RETURN_ADMIN_STOCK') {
      if (onReturnToAdminStock) {
        onReturnToAdminStock(device.serial, pendingPayload.note);
      } else {
        onSave(device.serial, {
          stage: pendingPayload.stage,
          branchId: pendingPayload.branchId,
          staff: pendingPayload.staff,
          merchantName: pendingPayload.merchantName,
          merchantPhone: pendingPayload.merchantPhone,
          location: pendingPayload.location,
          address: pendingPayload.address,
          mid: pendingPayload.mid,
          tid: pendingPayload.tid,
          note: pendingPayload.note,
          deployedDate: pendingPayload.deployedDate,
          batteryInstalledDate: pendingPayload.batteryInstalledDate,
          batterySerial: pendingPayload.batterySerial,
          customFields: pendingPayload.customFields,
          deploymentStatus: pendingPayload.deploymentStatus,
          stockStatus: pendingPayload.stockStatus,
        });
      }
      onClose();
      return;
    }

    if (pendingPayload.actionType === 'REMOVE_DASHBOARD') {
      if (onRemoveFromDashboard) {
        onRemoveFromDashboard(device.serial, pendingPayload.note);
      }
      onClose();
      return;
    }

    // Default SAVE
    onSave(device.serial, {
      stage: pendingPayload.stage,
      branchId: pendingPayload.branchId,
      staff: pendingPayload.staff,
      merchantName: pendingPayload.merchantName,
      merchantPhone: pendingPayload.merchantPhone,
      location: pendingPayload.location,
      address: pendingPayload.address,
      mid: pendingPayload.mid,
      tid: pendingPayload.tid,
      note: pendingPayload.note,
      deployedDate: pendingPayload.deployedDate,
      batteryInstalledDate: pendingPayload.batteryInstalledDate,
      batterySerial: pendingPayload.batterySerial,
      customFields: pendingPayload.customFields,
      deploymentStatus: pendingPayload.deploymentStatus,
      stockStatus: pendingPayload.stockStatus,
    });
    onClose();
  };

  const previewBatteryInfo = getBatteryLifecycleStatus(
    {
      batteryInstalledDate,
      stockInDate: device.stockInDate,
      deployedDate,
    },
    todayPP()
  );

  // Quick actions are offered only when the life cycle allows the move.
  const canReturnToReserve =
    (!!device.merchantName || device.stage === 'COMPLETE') &&
    device.branchId !== '100' &&
    (role === 'SUPER_ADMIN' || canMove(device.stage, 'BRANCH_RESERVE'));
  const canReturnToHq =
    device.stage !== 'HQ_STOCK' &&
    (role === 'SUPER_ADMIN' || canMove(device.stage, 'HQ_STOCK')) &&
    (isAdminLike ? !!onReturnToAdminStock : !!onRequestReturnToAdminStock);
  const hasQuickActions = canReturnToReserve || (isAdminLike && stage === 'CONFIGURING' && !!onNotifyConfigReady);

  const handleCopySerial = () => {
    navigator.clipboard?.writeText(device.serial);
    setCopiedSerial(true);
    setTimeout(() => setCopiedSerial(false), 1800);
  };

  const currentBranchLabel = (() => {
    if (device.branchId === '100') return '100 · Head Office';
    const b = branches.find((br) => br.code === device.branchId);
    return b ? `${b.code} · ${b.name}` : `Branch ${device.branchId}`;
  })();

  const primaryStages = stageOptions.filter((s) => s !== 'FAULTY' && s !== 'LOST');
  const otherStages = stageOptions.filter((s) => s === 'FAULTY' || s === 'LOST');
  const hasPosBattery =
    device.type === 'POS Terminal' ||
    (Boolean(device.batterySerial) &&
      device.batterySerial?.trim() !== '' &&
      device.batterySerial?.trim().toUpperCase() !== 'N/A');
  const isDeployFlow = !returnMode && (stage === 'CONFIGURING' || stage === 'COMPLETE');
  const isCompactStockMode = !returnMode && !isDeployFlow && !showOptionalSetup;

  return (
      <RightDrawerFrame
        onClose={onClose}
        zClass="z-50"
        isLight={isLight}
        ariaLabel={`Manage ${device.type} ${device.serial}`}
      >
        {/* 1. SIM-CARD STYLE HEADER BAR */}
        <div className={SIM_HEADER_CLS}>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className={SIM_ICON_BOX_CLS}>
                {device.type === 'POS Terminal' ? (
                  <Cpu className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-base font-bold text-white tracking-tight truncate">
                    {device.serial}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopySerial}
                    className="p-1 rounded-md hover:bg-white/15 text-slate-300 hover:text-white transition cursor-pointer"
                    title="Copy Hardware Serial"
                    aria-label="Copy hardware serial"
                  >
                    {copiedSerial ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                  {isAdminLike && onRenameSerial && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSerial((v) => !v);
                        setEditedSerial(device.serial);
                        setSerialRenameMsg('');
                      }}
                      className={`p-1 rounded-md transition cursor-pointer ${
                        editingSerial
                          ? 'bg-sky-400/25 text-sky-200'
                          : 'hover:bg-white/15 text-slate-300 hover:text-white'
                      }`}
                      title="Correct hardware serial number"
                      aria-label="Correct hardware serial number"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <span className={SIM_HEADER_TAG_CLS}>
                    {device.type}
                  </span>
                  <span className={SIM_HEADER_SUBTAG_CLS}>
                    {STAGE_META[device.stage].label}
                  </span>
                </div>
                <p className="text-[11.5px] text-slate-200/85 truncate mt-0.5">
                  Custody: {currentBranchLabel} · {device.merchantName ? device.merchantName : 'Unassigned Pool'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className={SIM_CLOSE_BTN_CLS}
              title="Close Drawer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {isAdminLike && onRenameSerial && editingSerial && (
            <div className="flex flex-wrap items-center gap-2 mt-3 pt-2.5 border-t border-white/15">
              <span className="text-[11px] text-sky-200 font-medium">Serial Correction:</span>
              <input
                type="text"
                value={editedSerial}
                onChange={(e) => {
                  setEditedSerial(e.target.value.toUpperCase());
                  setSerialRenameMsg('');
                }}
                aria-label="Edit hardware serial number"
                className="w-44 rounded-lg px-2.5 py-1 text-xs font-mono font-bold bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-300"
              />
              <button
                type="button"
                disabled={renamingSerial || !editedSerial.trim() || editedSerial.trim().toUpperCase() === device.serial.toUpperCase()}
                onClick={async () => {
                  const nextSn = editedSerial.trim().toUpperCase();
                  if (!nextSn || nextSn === device.serial.toUpperCase()) return;
                  setRenamingSerial(true);
                  setSerialRenameMsg('');
                  try {
                    const err = await onRenameSerial(device.serial, nextSn);
                    if (err) {
                      setSerialRenameMsg(err);
                    } else {
                      setSerialRenameMsg('Serial updated!');
                      setEditingSerial(false);
                    }
                  } finally {
                    setRenamingSerial(false);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-bold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {renamingSerial ? 'Updating…' : 'Apply'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingSerial(false);
                  setEditedSerial(device.serial);
                  setSerialRenameMsg('');
                }}
                className="px-2 py-1 rounded-lg text-[11px] font-medium text-slate-300 hover:bg-white/10 transition cursor-pointer"
              >
                Cancel
              </button>
              {serialRenameMsg && (
                <span className={`text-[11px] font-semibold ${serialRenameMsg === 'Serial updated!' ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {serialRenameMsg}
                </span>
              )}
            </div>
          )}
        </div>

        {/* 2. SUBHEADER STEPPER & QUICK LIFECYCLE PILLS */}
        <div className={SIM_SUBHEADER_CLS}>
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setModalStep('EDIT')}
              className={simStepPillCls(modalStep === 'EDIT', true)}
            >
              <span className={simStepNumCls(modalStep === 'EDIT')}>1</span>
              <span>Configure</span>
            </button>

            <ArrowRight className="w-3 h-3 text-slate-300 shrink-0" />

            <button
              type="button"
              onClick={() => {
                if (pendingPayload) setModalStep('PREVIEW');
              }}
              disabled={!pendingPayload}
              className={simStepPillCls(modalStep === 'PREVIEW', Boolean(pendingPayload))}
            >
              <span className={simStepNumCls(modalStep === 'PREVIEW')}>2</span>
              <span>Impact Review</span>
            </button>
          </div>
          </div>

          {modalStep === 'EDIT' ? (
            <>
              {/* Form Body */}
              <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
                <div className={SIM_BODY_CLS}>
            {/* Sections 1 & 2: Lifecycle Custody & Field Staff */}
            <div className="flex flex-col gap-3.5">
              {/* Section 1: Clickable SIM-Style Hardware Step Card */}
              <div className={SIM_CARD_CLS}>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-700/60">
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers className="w-4 h-4 text-[#155484] dark:text-sky-400 shrink-0" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">
                      1. Choose Hardware Step
                    </h4>
                  </div>
                  <div className="relative shrink-0">
                    <select
                      value={returnMode ? '__RETURN__' : stage}
                      aria-label="Lifecycle stage"
                      onChange={(e) => {
                        if (e.target.value === '__RETURN__') {
                          setReturnMode(true);
                          setMidError('');
                          return;
                        }
                        setReturnMode(false);
                        handleStageChange(e.target.value as LifecycleStage);
                      }}
                      className={`appearance-none rounded-lg pl-2.5 pr-6 py-1 text-[11px] font-semibold border outline-none cursor-pointer transition ${
                        isLight
                          ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 focus:border-[#155484]'
                          : 'bg-slate-900 border-slate-700 text-slate-200 focus:border-sky-500'
                      }`}
                    >
                      {stageOptions.map((s) => (
                        <option key={s} value={s}>
                          {STAGE_META[s].label}
                          {s === device.stage ? ' (current)' : ''}
                        </option>
                      ))}
                      {canReturn && (
                        <option value="__RETURN__">
                          Return (remove merchant, back to stock)
                        </option>
                      )}
                    </select>
                    <ChevronDown className="w-3 h-3 text-slate-400 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
                  </div>
                </div>

                {/* Primary Clickable Lifecycle Step Cards */}
                <div
                  className={`grid grid-cols-2 ${
                    primaryStages.length >= 4 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'
                  } gap-2`}
                >
                  {primaryStages.map((s, idx) => {
                    const active = !returnMode && stage === s;
                    const meta = HARDWARE_PRIMARY_STEPS[s] || {
                      step: String(idx + 1),
                      title: STAGE_META[s].short || STAGE_META[s].label,
                      subtitle: STAGE_META[s].label,
                    };
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setReturnMode(false);
                          handleStageChange(s);
                        }}
                        className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                          active
                            ? 'bg-[#155484] text-white border-[#155484] shadow-xs'
                            : isLight
                              ? 'bg-slate-50/70 hover:bg-slate-100 text-slate-700 border-slate-200'
                              : 'bg-slate-900/60 hover:bg-slate-800 text-slate-200 border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 mb-1">
                          <span
                            className={`w-4 h-4 rounded-full text-[10px] font-bold inline-flex items-center justify-center shrink-0 ${
                              active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {meta.step}
                          </span>
                          <span className="text-[11.5px] font-bold leading-tight truncate">{meta.title}</span>
                        </div>
                        <p className={`text-[10.5px] leading-tight truncate ${active ? 'text-sky-100' : 'text-slate-500'}`}>
                          {meta.subtitle}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Secondary Exception & Return Pills */}
                {(otherStages.length > 0 || canReturn) && (
                  <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                    <span className="text-[10.5px] font-medium text-slate-400">Other status:</span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {otherStages.map((s) => {
                        const active = !returnMode && stage === s;
                        return (
                          <button
                            key={s}
                            type="button"
                            onClick={() => {
                              setReturnMode(false);
                              handleStageChange(s);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                              active
                                ? 'bg-slate-800 text-white border-slate-800'
                                : isLight
                                  ? 'bg-white hover:bg-slate-50 text-slate-500 border-slate-200'
                                  : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                            }`}
                          >
                            {s === 'FAULTY' ? 'Faulty' : 'Lost / Missing'}
                          </button>
                        );
                      })}
                      {canReturn && (
                        <button
                          type="button"
                          onClick={() => {
                            setReturnMode(true);
                            setMidError('');
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                            returnMode
                              ? 'bg-amber-700 text-white border-amber-700'
                              : isLight
                                ? 'bg-amber-50/70 hover:bg-amber-100 text-amber-800 border-amber-200'
                                : 'bg-amber-950/30 hover:bg-amber-900/40 text-amber-300 border-amber-700/60'
                          }`}
                        >
                          Return to Stock
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Branch Custody Selector OR HQ Info Box */}
                {!returnMode && stage !== 'HQ_STOCK' && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-700/60">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Branch Custody <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <select
                        value={branchId}
                        onChange={(e) => handleBranchChange(e.target.value)}
                        aria-label="Assigned branch code"
                        disabled={!isAdminLike}
                        className={`w-full appearance-none pl-3 pr-8 py-2 rounded-xl border text-xs font-medium cursor-pointer outline-none transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                          isLight
                            ? 'bg-white border-slate-200 text-slate-800 focus:border-[#155484] focus:ring-2 focus:ring-[#155484]/10'
                            : 'bg-slate-900 border-slate-700 text-slate-100 focus:border-sky-500'
                        }`}
                      >
                        {branches.map((b) => (
                          <option key={b.code} value={b.code}>
                            {b.code} · {b.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                    </div>
                  </div>
                )}

                {!returnMode && stage === 'HQ_STOCK' && (
                  <div className="px-3 py-2 rounded-xl bg-blue-50/70 dark:bg-sky-950/30 border border-blue-200/80 dark:border-sky-800 text-[11px] text-[#155484] dark:text-sky-200 flex items-center gap-2">
                    <Building2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      <strong>Available In Stock (Head Office 100)</strong> — Unassigned and ready to be dispatched to any branch.
                    </span>
                  </div>
                )}

                {returnMode && (
                  <div className={`p-3 mt-2 rounded-xl border flex flex-col gap-2 ${isLight ? 'bg-amber-50/70 border-amber-200 text-slate-800' : 'bg-amber-950/20 border-amber-800/60 text-slate-100'}`}>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      <RotateCcw className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Return to Stock</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Merchant details detached and kept in <strong>Merchant History</strong>. Unit returns to stock:
                    </p>
                    <div className={`grid grid-cols-1 sm:grid-cols-2 p-1 rounded-full border gap-1 ${isLight ? 'bg-white border-slate-200/90 shadow-2xs' : 'bg-slate-800/90 border-slate-700'}`}>
                      <button type="button" onClick={() => setReturnTo('BRANCH_RESERVE')} aria-pressed={returnTo === 'BRANCH_RESERVE'}
                        className={`px-3 py-1.5 rounded-full text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all ${returnTo === 'BRANCH_RESERVE' ? 'bg-slate-100 dark:bg-slate-700 border border-slate-200/90 dark:border-slate-600 text-slate-900 dark:text-white font-bold shadow-sm' : isLight ? 'text-slate-500 hover:text-slate-900 font-medium' : 'text-slate-300 hover:text-white font-medium'}`}>
                        <Building2 className="w-3 h-3 text-[#004e75] dark:text-sky-400" /><span>Branch Code {branchId && branchId !== '100' ? branchId : device.branchId} reserve</span>
                      </button>
                      {isAdminLike ? (
                        <button type="button" onClick={() => setReturnTo('HQ_STOCK')} aria-pressed={returnTo === 'HQ_STOCK'}
                          className={`px-3 py-1.5 rounded-full text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all ${returnTo === 'HQ_STOCK' ? 'bg-slate-100 dark:bg-slate-700 border border-slate-200/90 dark:border-slate-600 text-slate-900 dark:text-white font-bold shadow-sm' : isLight ? 'text-slate-500 hover:text-slate-900 font-medium' : 'text-slate-300 hover:text-white font-medium'}`}>
                          <RotateCcw className="w-3 h-3 text-amber-500 dark:text-amber-400" /><span>Admin HQ stock (Code 100)</span>
                        </button>
                      ) : (
                        <span className="px-3 py-1.5 rounded-full text-[11px] border border-dashed border-slate-300 text-slate-500 flex items-center justify-center text-center">To send to HQ, submit request</span>
                      )}
                    </div>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Reason for the return *
                      <select value={returnReason} onChange={(e) => setReturnReason(e.target.value)} aria-label="Reason for the return"
                        className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-normal border focus:outline-none cursor-pointer ${isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#181c26] border-slate-700/80 text-white'}`}>
                        {['Merchant Closed Business', 'Merchant Relocated', 'Merchant Requested Return', 'Upgraded / Replaced Hardware', 'Voluntary KHQR Switch', 'Seasonal End', 'Other'].map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                    </label>
                  </div>
                )}

                {stage === 'FAULTY' && (
                  <div className={`p-3 mt-2 rounded-xl border flex flex-col gap-2 ${
                    isLight ? 'bg-amber-50/70 border-amber-200 text-slate-800' : 'bg-amber-950/20 border-amber-800/60 text-slate-100'
                  }`}>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      <RotateCcw className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Where Is the Faulty Unit Held? *</span>
                    </div>
                    <div className={`grid grid-cols-1 sm:grid-cols-2 p-1 rounded-full border gap-1 ${isLight ? 'bg-white border-slate-200/90 shadow-2xs' : 'bg-slate-800/90 border-slate-700'}`}>
                      <button
                        type="button"
                        onClick={() => setTerminateDestination('BRANCH_RESERVE')}
                        className={`px-3 py-1.5 rounded-full text-xs flex items-center justify-center gap-1.5 transition cursor-pointer ${
                          terminateDestination === 'BRANCH_RESERVE'
                            ? 'bg-slate-100 dark:bg-slate-700 border border-slate-200/90 dark:border-slate-600 text-slate-900 dark:text-white font-bold shadow-sm'
                            : isLight
                            ? 'text-slate-500 hover:text-slate-900 font-medium'
                            : 'text-slate-300 hover:text-white font-medium'
                        }`}
                      >
                        <Building2 className="w-3 h-3 text-[#004e75] dark:text-sky-400" />
                        <span>Held at Branch Code {branchId}</span>
                      </button>
                      {isAdminLike ? (
                        <button
                          type="button"
                          onClick={() => setTerminateDestination('HQ_STOCK')}
                          className={`px-3 py-1.5 rounded-full text-xs flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            terminateDestination === 'HQ_STOCK'
                              ? 'bg-slate-100 dark:bg-slate-700 border border-slate-200/90 dark:border-slate-600 text-slate-900 dark:text-white font-bold shadow-sm'
                              : isLight
                              ? 'text-slate-500 hover:text-slate-900 font-medium'
                              : 'text-slate-300 hover:text-white font-medium'
                          }`}
                        >
                          <RotateCcw className="w-3 h-3 text-amber-500 dark:text-amber-400" />
                          <span>Held at HQ (Code 100)</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="px-3 py-1.5 rounded-full text-xs font-semibold border border-transparent flex items-center justify-center gap-1.5 transition opacity-50 cursor-not-allowed text-slate-400"
                        >
                          <span>Return to HQ (Admin Only)</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {stage === 'LOST' && (
                  <div className={`p-2.5 mt-2 rounded-xl border flex flex-col gap-1 ${
                    isLight ? 'bg-amber-50/70 border-amber-200 text-slate-800' : 'bg-amber-950/20 border-amber-800/60 text-slate-100'
                  }`}>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      <SearchX className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Device Status: Device Lost / Missing</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Terminal or sound box flagged as <strong>Device Lost</strong>. Merchant details detached.
                    </p>
                  </div>
                )}
              </div>

              {/* Compact Card 2 on Stock Stages (matches SIM Card uncluttered height & spacing) */}
              {!returnMode && isCompactStockMode && (
                <>
                  {stage === 'BRANCH_RESERVE' && (
                    <div className={SIM_CARD_CLS}>
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-700/60">
                        <div className="flex items-center gap-2 min-w-0">
                          <UserCheck className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">
                            2. Custodian &amp; Hardware Setup
                          </h4>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowOptionalSetup(true)}
                          className="text-[11px] font-semibold text-[#155484] dark:text-sky-300 hover:underline cursor-pointer shrink-0"
                        >
                          + Merchant / Kit Details
                        </button>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Assigned Branch Staff Officer
                          </label>
                          {staff && (
                            <button
                              type="button"
                              onClick={() => setStaff('')}
                              className="text-[11px] text-rose-500 hover:text-rose-600 font-medium cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <select
                            value={staff}
                            aria-label="Assigned branch staff officer"
                            onChange={(e) => setStaff(e.target.value)}
                            className={`w-full appearance-none pl-3 pr-8 py-2 rounded-xl border text-xs font-medium cursor-pointer outline-none transition-colors ${
                              isLight
                                ? 'bg-white border-slate-200 text-slate-800 focus:border-[#155484] focus:ring-2 focus:ring-[#155484]/10'
                                : 'bg-slate-900 border-slate-700 text-slate-100 focus:border-sky-500'
                            }`}
                          >
                            <option value="">-- Unassigned --</option>
                            {staff && !availableStaff.includes(staff) && (
                              <option value={staff}>{staff} (Assigned)</option>
                            )}
                            {allStaffOptions.map((st) => (
                              <option key={`${st.name}__${st.empId || ''}__${st.branchId}`} value={st.name}>
                                {st.label}{st.telegram ? ` (@${st.telegram.replace(/^@/, '')})` : ''}
                              </option>
                            ))}
                            {allStaffOptions.length === 0 && (
                              <option disabled value="">
                                No staff assigned to Branch {branchId}
                              </option>
                            )}
                          </select>
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                        </div>
                      </div>

                      {hasPosBattery && (
                        <div className={`px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                          previewBatteryInfo.state === 'EXPIRED'
                            ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                            : previewBatteryInfo.state === 'DUE_SOON'
                              ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                              : isLight
                                ? 'bg-slate-50/80 border-slate-200 text-slate-700'
                                : 'bg-slate-900/70 border-slate-700 text-slate-200'
                        }`}>
                          <div className="flex items-center gap-2 min-w-0">
                            <BatteryCharging className={`w-3.5 h-3.5 shrink-0 ${
                              previewBatteryInfo.state === 'EXPIRED'
                                ? 'text-rose-600'
                                : previewBatteryInfo.state === 'DUE_SOON'
                                  ? 'text-amber-600'
                                  : 'text-emerald-600'
                            }`} />
                            <span className="truncate">
                              Battery <strong className="font-mono">{batterySerial || 'Unrecorded'}</strong> ·{' '}
                              {previewBatteryInfo.state === 'EXPIRED'
                                ? 'Expired'
                                : previewBatteryInfo.state === 'DUE_SOON'
                                  ? 'Due Soon'
                                  : 'Healthy'} (Exp {previewBatteryInfo.dueDate})
                            </span>
                          </div>
                          {onChangeBattery && (
                            <button
                              type="button"
                              onClick={() => onChangeBattery(device)}
                              className="px-2 py-0.5 rounded-md bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] text-[10.5px] font-semibold cursor-pointer shrink-0 transition"
                            >
                              Replace Battery
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {stage !== 'BRANCH_RESERVE' && hasPosBattery && (
                    <div className={SIM_CARD_CLS}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 text-xs">
                          <BatteryCharging className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            POS Battery: <span className="font-mono">{batterySerial || 'Not recorded'}</span> (Exp {previewBatteryInfo.dueDate})
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setShowOptionalSetup(true)}
                            className="text-[11px] font-semibold text-[#155484] dark:text-sky-300 hover:underline cursor-pointer"
                          >
                            Edit Details
                          </button>
                          {onChangeBattery && (
                            <button
                              type="button"
                              onClick={() => onChangeBattery(device)}
                              className="px-2 py-1 rounded-lg bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] text-[10.5px] font-semibold cursor-pointer transition"
                            >
                              Replace Battery
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Section 2: Staff Officer & Deployment Schedule (Auto-open on Deploy or Optional Expand) */}
              {!returnMode && !isCompactStockMode && (
                <div className={SIM_CARD_CLS}>
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-700/60">
                    <div className="flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                        2. Field Staff &amp; Deployment Schedule
                      </h4>
                    </div>
                    <div className="flex items-center gap-2.5">
                      {!isDeployFlow && showOptionalSetup && (
                        <button
                          type="button"
                          onClick={() => setShowOptionalSetup(false)}
                          className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                        >
                          Compact view
                        </button>
                      )}
                      {staff && (
                        <button
                          type="button"
                          onClick={() => setStaff('')}
                          className="text-[11px] text-rose-500 hover:text-rose-600 font-medium cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
                    {/* Assigned Branch Staff Officer */}
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Assigned Branch Staff Officer <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <select
                          value={staff}
                          aria-label="Assigned branch staff officer"
                          onChange={(e) => setStaff(e.target.value)}
                          className={`w-full appearance-none rounded-xl px-3 py-2 text-xs font-medium border focus:outline-none transition-colors cursor-pointer pr-8 ${
                            isLight
                              ? 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-900 focus:border-[#155484]'
                              : 'bg-[#121620] hover:bg-[#1a202e] border-slate-700 text-white focus:border-sky-500'
                          }`}
                        >
                          <option value="" className={isLight ? 'bg-white text-slate-500 font-normal' : 'bg-slate-900 text-slate-400 font-normal'}>
                            -- Unassigned --
                          </option>
                          {staff && !availableStaff.includes(staff) && (
                            <option value={staff}>{staff} (Assigned)</option>
                          )}
                          {allStaffOptions.map((st) => (
                            <option
                              key={`${st.name}__${st.empId || ''}__${st.branchId}`}
                              value={st.name}
                              className={isLight ? 'bg-white text-slate-900 font-normal' : 'bg-slate-900 text-white font-normal'}
                            >
                              {st.label}{st.telegram ? ` (@${st.telegram.replace(/^@/, '')})` : ''}
                            </option>
                          ))}
                          {allStaffOptions.length === 0 && (
                            <option disabled value="" className="text-slate-400 italic">
                              No staff assigned to Branch {branchId}
                            </option>
                          )}
                        </select>
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                      </div>
                    </div>

                    {/* Installation / Deployment Date */}
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Installation / Deployment Date <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="date"
                        value={deployedDate}
                        onChange={(e) => setDeployedDate(e.target.value)}
                        className={`w-full rounded-xl px-3 py-2 text-xs font-mono font-medium border focus:outline-none transition ${
                          isLight
                            ? 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-900 focus:border-[#155484]'
                            : 'bg-[#121620] hover:bg-[#1a202e] border-slate-700 text-white focus:border-sky-500'
                        }`}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* (23 Oct 2026) Return: the merchant, officer and battery fields are not needed */}
            {!returnMode && !isCompactStockMode && (<>
              {/* Section 3: Merchant & Terminal Setup */}
              <div className={`p-4 rounded-2xl border transition-colors ${
                isLight ? 'bg-white border-slate-200/90 shadow-2xs' : 'bg-[#161a24] border-slate-700/70'
              }`}>
                <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
                  <div className="flex items-center gap-2">
                    <Store className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                      3. Merchant &amp; Terminal Setup
                    </h4>
                  </div>
                </div>

                {merchantLocked && (
                  <div role="note" className="p-2.5 my-2.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs font-medium">
                    The merchant details of an installed unit can be changed by Admin HQ only. Please contact HQ if something is wrong.
                  </div>
                )}

                <fieldset disabled={merchantLocked} className="contents">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
                    {/* Merchant Name */}
                    <div className="flex flex-col gap-1 sm:col-span-2">
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Merchant Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={merchantName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setMerchantName(val);
                          if (isAdminLike && val.trim() && (stage === 'HQ_STOCK' || stage === 'BRANCH_RESERVE')) {
                            setStage('CONFIGURING');
                          }
                        }}
                        placeholder="e.g. Lucky Mart / Heng Heng Coffee"
                        className={`w-full rounded-xl px-3 py-2 text-xs font-medium border focus:outline-none transition ${
                          isLight
                            ? 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-900 placeholder:text-slate-400 focus:border-[#155484]'
                            : 'bg-[#121620] hover:bg-[#1a202e] border-slate-700 text-white placeholder:text-slate-500 focus:border-sky-500'
                        }`}
                      />
                    </div>

                    {/* MID */}
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          MID <span className="text-rose-500">*</span>
                        </label>
                        <span className="font-mono text-[10px] text-slate-400">{mid.length}/15</span>
                      </div>
                      <input
                        type="text"
                        value={mid}
                        onChange={(e) => {
                          const clean = e.target.value.replace(/\D/g, '').slice(0, 15);
                          setMid(clean);
                          if (isAdminLike && clean.length > 0 && (stage === 'HQ_STOCK' || stage === 'BRANCH_RESERVE')) {
                            setStage('CONFIGURING');
                          }
                          setTid(clean.length >= 8 ? clean.slice(-8) : '');
                          if (midError) setMidError('');
                        }}
                        maxLength={15}
                        inputMode="numeric"
                        aria-label="MID"
                        placeholder="15-digit MID"
                        className={`w-full rounded-xl px-3 py-2 text-xs font-mono font-medium border focus:outline-none transition ${
                          midError
                            ? 'border-rose-500 ring-2 ring-rose-500/20 bg-rose-50/50'
                            : isLight
                            ? 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-900 focus:border-[#155484]'
                            : 'bg-[#121620] hover:bg-[#1a202e] border-slate-700 text-white focus:border-sky-500'
                        }`}
                      />
                      {midError && (
                        <span className="text-rose-600 font-semibold text-[10px]">{midError}</span>
                      )}
                    </div>

                    {/* TID */}
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Terminal ID (TID) <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={mid.length >= 8 ? mid.slice(-8) : tid}
                        readOnly
                        title="Filled automatically: the last 8 digits of the MID"
                        placeholder="Auto-filled from MID"
                        className={`w-full rounded-xl px-3 py-2 text-xs font-mono font-medium border focus:outline-none transition ${
                          isLight
                            ? 'bg-slate-100 border-slate-200/90 text-slate-600 placeholder:text-slate-400'
                            : 'bg-[#181c26] border-slate-700 text-white placeholder:text-slate-500'
                        }`}
                      />
                    </div>
                  </div>
                </fieldset>
              </div>

              {/* Dynamic Custom & Additional Fields Section */}
              {activeCustomFields.length > 0 && (
                <div
                  className={`p-4 rounded-2xl border flex flex-col gap-3 transition-colors ${
                    isLight
                      ? 'bg-white border-slate-200/90 shadow-2xs'
                      : 'bg-[#161a24] border-slate-700/70'
                  }`}
                >
                  <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <SlidersHorizontal className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                        4. Kit &amp; Contact Attributes
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeCustomFields.map((field) => {
                      const val = customFieldValues[field.id] ?? '';

                      return (
                        <div key={field.id} className="flex flex-col gap-1">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            {field.label}
                            {field.required && <span className="text-rose-500 ml-0.5">*</span>}
                          </label>

                          {field.type === 'select' && field.options && field.options.length > 0 ? (
                            <div className="relative">
                              <select
                                value={val}
                                onChange={(e) =>
                                  setCustomFieldValues((prev) => ({
                                    ...prev,
                                    [field.id]: e.target.value,
                                  }))
                                }
                                className={`w-full appearance-none rounded-xl px-3 py-2 text-xs font-medium border focus:outline-none transition cursor-pointer pr-8 ${
                                  isLight
                                    ? 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-900 focus:border-[#155484]'
                                    : 'bg-[#121620] hover:bg-[#1a202e] border-slate-700 text-white focus:border-sky-500'
                                }`}
                              >
                                <option value="">-- Choose {field.label} --</option>
                                {field.options.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                            </div>
                          ) : (
                            <input
                              type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : field.type === 'phone' ? 'tel' : 'text'}
                              value={val}
                              placeholder={field.placeholder || ''}
                              onChange={(e) =>
                                setCustomFieldValues((prev) => ({
                                  ...prev,
                                  [field.id]: e.target.value,
                                }))
                              }
                              required={field.required && !(field.id === 'merchantPhone' && device.merchantPhone)}
                              className={`w-full rounded-xl px-3 py-2 text-xs font-medium border focus:outline-none transition ${
                                isLight
                                  ? 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-900 placeholder:text-slate-400 focus:border-[#155484]'
                                  : 'bg-[#121620] hover:bg-[#1a202e] border-slate-700 text-white placeholder:text-slate-500 focus:border-sky-500'
                              }`}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Section 5: 24-Month POS Battery Lifecycle Card (Only displayed for POS Terminal or units with battery) */}
              {(device.type === 'POS Terminal' || (Boolean(device.batterySerial) && device.batterySerial?.trim() !== '' && device.batterySerial?.trim().toUpperCase() !== 'N/A')) && (
                <div
                  className={`p-4 rounded-2xl border flex flex-col gap-3 transition-colors ${
                    previewBatteryInfo.state === 'EXPIRED'
                      ? isLight
                        ? 'bg-rose-50/40 border-rose-200'
                        : 'bg-rose-950/20 border-rose-800/60'
                      : previewBatteryInfo.state === 'DUE_SOON'
                      ? isLight
                        ? 'bg-amber-50/40 border-amber-200'
                        : 'bg-amber-950/20 border-amber-800/60'
                      : isLight
                      ? 'bg-white border-slate-200/90 shadow-2xs'
                      : 'bg-[#161a24] border-slate-700/70'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <BatteryCharging className={`w-4 h-4 shrink-0 ${
                        previewBatteryInfo.state === 'EXPIRED'
                          ? 'text-rose-600'
                          : previewBatteryInfo.state === 'DUE_SOON'
                          ? 'text-amber-600'
                          : 'text-emerald-600'
                      }`} />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                        5. POS Battery Lifecycle (24-Month)
                      </h4>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full border ${
                          previewBatteryInfo.state === 'EXPIRED'
                            ? 'bg-rose-50 text-rose-800 border-rose-200'
                            : previewBatteryInfo.state === 'DUE_SOON'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {previewBatteryInfo.state === 'EXPIRED'
                          ? 'EXPIRED — Change Required'
                          : previewBatteryInfo.state === 'DUE_SOON'
                          ? 'Due Soon (<3M Left)'
                          : 'Active / Healthy'}
                      </span>
                      {onChangeBattery && device && (
                        <button
                          type="button"
                          onClick={() => onChangeBattery(device)}
                          className="px-2.5 py-1 rounded-lg bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer shadow-2xs"
                          title="Open 2-step verification wizard to replace battery from old to new"
                        >
                          <BatteryCharging className="w-3 h-3" />
                          <span>Replace Battery</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Battery Fields */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Battery Serial Number <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={batterySerial}
                        onChange={(e) => setBatterySerial(e.target.value)}
                        id="workflow-battery-serial"
                        aria-label="Battery serial number"
                        className={`w-full rounded-xl px-3 py-2 text-xs font-mono font-medium border focus:outline-none transition ${
                          isLight
                            ? 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-900 focus:border-[#155484]'
                            : 'bg-[#121620] hover:bg-[#1a202e] border-slate-700 text-white focus:border-sky-500'
                        }`}
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Commissioned Date <span className="text-rose-500">*</span>
                        </label>
                        <span className="text-[10px] text-slate-400 font-mono">
                          Expiry: <strong className="text-slate-700 dark:text-slate-200">{previewBatteryInfo.dueDate}</strong>
                        </span>
                      </div>
                      <input
                        type="date"
                        value={batteryInstalledDate}
                        max={todayPP()}
                        aria-label="Battery installed date"
                        onChange={(e) => setBatteryInstalledDate(e.target.value)}
                        className={`w-full rounded-xl px-3 py-2 text-xs font-mono font-medium border focus:outline-none transition ${
                          isLight
                            ? 'bg-white hover:bg-slate-50 border-slate-200/90 text-slate-900 focus:border-[#155484]'
                            : 'bg-[#121620] hover:bg-[#1a202e] border-slate-700 text-white focus:border-sky-500'
                        }`}
                      />
                    </div>
                  </div>
                </div>
              )}
            </>)}

            {/* 3. Operational Remarks Card */}
            <div className={SIM_CARD_CLS}>
              <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-700/60">
                <FileText className="w-4 h-4 text-[#155484] dark:text-sky-400 shrink-0" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  {returnMode || isCompactStockMode ? (stage === 'BRANCH_RESERVE' || hasPosBattery ? '3. Operational Remarks' : '2. Operational Remarks') : '6. Operational Remarks'}
                </h4>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Operational Remarks / Audit Note <span className="text-[11px] font-normal text-slate-400">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add context or remarks regarding this unit update..."
                  className={`w-full rounded-xl px-3 py-2 text-xs font-medium border focus:outline-none transition ${
                    isLight
                      ? 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-[#155484] focus:ring-2 focus:ring-[#155484]/10'
                      : 'bg-slate-900 border-slate-700 text-white focus:border-sky-500'
                  }`}
                />
              </div>
            </div>

            </div>

            {hasQuickActions && (
              <div className="px-5 py-2.5 bg-white dark:bg-slate-900/95 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap shrink-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Quick Actions
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {canReturnToReserve && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingPayload(
                          quickMove(
                            'BRANCH_RESERVE',
                            'RETURN_BRANCH_RESERVE',
                            'Return Unit from Merchant to Branch Reserve',
                            device.branchId,
                            device.staff || '',
                            `Returned from merchant ${device.merchantName || ''} back to Branch Reserve`.replace('  ', ' ')
                          )
                        );
                        setModalStep('PREVIEW');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer inline-flex items-center gap-1 ${
                        isLight
                          ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200/80'
                          : 'border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300'
                      }`}
                      title="Return unit from merchant to Branch Reserve"
                    >
                      <Building2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      <span>Return to Branch Reserve</span>
                    </button>
                  )}

                  {isAdminLike && stage === 'CONFIGURING' && onNotifyConfigReady && (
                    notifyCooldownSecs > 0 ? (
                      <button
                        type="button"
                        disabled
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-not-allowed"
                        title={`Telegram alert sent! 1-minute cooldown active (${notifyCooldownSecs}s remaining)`}
                      >
                        <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                        <span>Pushed · {notifyCooldownSecs}s</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleNotifyWith2Clicks}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-semibold border transition cursor-pointer ${
                          confirmingNotify
                            ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-600 animate-pulse'
                            : 'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-200'
                        }`}
                        title={
                          confirmingNotify
                            ? `Click 2nd time to confirm Telegram notification (${notifyConfirmSecs}s window)`
                            : 'Notify Staff & Alert Telegram (Open Device for App Push) — click twice to confirm'
                        }
                      >
                        {confirmingNotify ? (
                          <>
                            <AlertCircle className="w-3 h-3 text-amber-100" />
                            <span>Confirm Push ({notifyConfirmSecs}s)</span>
                          </>
                        ) : (
                          <>
                            <Send className="w-3 h-3 text-sky-700" />
                            <span>Notify Staff (Telegram)</span>
                          </>
                        )}
                      </button>
                    )
                  )}
                </div>
              </div>
            )}

            {/* SIM-Style Pinned Action Footer Bar */}
            <div className={`${SIM_FOOTER_CLS} flex-wrap`}>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(role === 'SUPER_ADMIN' || role === 'ADMIN') && onDeletePermanently && device && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Delete ${device.serial} permanently from the whole system?\n\nThis removes the unit and its history. It cannot be undone.`)) {
                        onDeletePermanently(device.serial);
                        onClose();
                      }
                    }}
                    className="btn-press px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                  >
                    Delete Permanently
                  </button>
                )}
                {canReturnToHq && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isAdminLike && onReturnToAdminStock) {
                        setPendingPayload(
                          quickMove(
                            'HQ_STOCK',
                            'RETURN_ADMIN_STOCK',
                            'Return Unit to Head Office Admin Stock (Code 100)',
                            '100',
                            operatorLabel.trim(),
                            'Returned back to Admin HQ Stock (Branch Code 100)'
                          )
                        );
                        setModalStep('PREVIEW');
                      } else if (onRequestReturnToAdminStock) {
                        onRequestReturnToAdminStock(
                          device.serial,
                          note.trim() || `Branch requested return of ${device.serial} to Admin Stock`
                        );
                        onClose();
                      }
                    }}
                    className={`btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
                      isLight
                        ? 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800'
                        : 'border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300'
                    }`}
                    title={
                      isAdminLike
                        ? 'Return unit back to Head Office Admin Stock'
                        : 'Submit a return request to Admin HQ for approval'
                    }
                  >
                    <RotateCcw className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      {isAdminLike
                        ? 'Return to Admin Stock'
                        : 'Request Return to Admin Stock'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className={`${SIM_BTN_CANCEL_CLS} !px-3 !py-1.5 active:scale-[0.985] whitespace-nowrap`}
                >
                  Cancel
                </button>
              </div>
              <button
                type="submit"
                className={`${SIM_BTN_PRIMARY_CLS} !px-4 !py-1.5 ml-auto whitespace-nowrap`}
              >
                <span>Review Changes</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        </>
      ) : (
        /* STEP 2: IMPACT PREVIEW & BEFORE/AFTER DIFF CONFIRMATION */
        pendingPayload && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className={SIM_BODY_CLS}>
            {/* Impact Notice Alert Banner */}
            <div
              className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                isLight
                  ? 'bg-amber-50/90 border-amber-200 text-amber-900'
                  : 'bg-amber-950/30 border-amber-800/60 text-amber-200'
              }`}
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="flex-1">
                <div className="font-bold text-xs flex flex-wrap items-center gap-2">
                  <span>{pendingPayload.actionTitle}</span>
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-amber-200/90 text-amber-950 dark:bg-amber-800/80 dark:text-amber-100">
                    Step 2 Verification
                  </span>
                </div>
                <p className="text-[11px] mt-0.5 opacity-90 leading-relaxed">
                  Carefully verify the before-and-after state differences below. Data mutations and lifecycle transitions will only take effect once you click <strong>Confirm &amp; Commit Changes</strong>.
                </p>
              </div>
            </div>

            {/* Before vs After Diff Grid */}
            <div className="flex flex-col gap-3">
              {/* Left Column: Live Record (Before) */}
              <div
                className={`p-3.5 rounded-xl border flex flex-col gap-2.5 ${
                  isLight
                    ? 'bg-slate-50 border-slate-200/90 text-slate-800'
                    : 'bg-slate-900/60 border-slate-800 text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/80 dark:border-slate-800">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Current Record (Before)
                  </span>
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    LIVE SYSTEM
                  </span>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">
                      Lifecycle Stage
                    </span>
                    <div className="mt-1 font-bold flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                        style={{ backgroundColor: STAGE_META[device.stage].color }}
                      />
                      <span>{STAGE_META[device.stage].label}</span>
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">
                      Assigned Branch Custody
                    </span>
                    <div className="mt-1 font-bold text-slate-800 dark:text-slate-100">
                      Branch Code {device.branchId} — {branches.find((b) => b.code === device.branchId)?.name || 'Branch'}
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">
                      Staff &amp; Accountability
                    </span>
                    <div className="mt-1 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                        <span className="text-slate-400 font-medium">Installer:</span>
                        <strong className="text-slate-900 dark:text-slate-100">
                          {device.installedByStaff || device.staff || <span className="text-slate-400 italic">None</span>}
                        </strong>
                      </div>
                      {device.replacedByStaff && (
                        <div className="flex items-center gap-1.5 text-xs flex-wrap">
                          <span className="text-slate-400 font-medium">Replaced by:</span>
                          <strong
                            className={
                              device.replacedByStaff !== (device.installedByStaff || device.staff)
                                ? 'text-amber-700 dark:text-amber-400 font-bold'
                                : 'text-slate-900 dark:text-slate-100'
                            }
                          >
                            {device.replacedByStaff}
                          </strong>
                          {device.replacedByStaff !== (device.installedByStaff || device.staff) && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30">
                              Different Person
                            </span>
                          )}
                        </div>
                      )}
                      {device.returnedByStaff && (
                        <div className="flex items-center gap-1.5 text-xs flex-wrap">
                          <span className="text-slate-400 font-medium">Returned by:</span>
                          <strong
                            className={
                              device.returnedByStaff !== (device.installedByStaff || device.staff)
                                ? 'text-indigo-700 dark:text-indigo-400 font-bold'
                                : 'text-slate-900 dark:text-slate-100'
                            }
                          >
                            {device.returnedByStaff}
                          </strong>
                          {device.returnedByStaff !== (device.installedByStaff || device.staff) && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-300 dark:bg-indigo-500/20 dark:text-indigo-300 dark:border-indigo-500/30">
                              Different Person
                            </span>
                          )}
                          {device.returnedDate && (
                            <span className="text-[10px] text-slate-400 font-mono">
                              ({device.returnedDate})
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">
                      Merchant Deployment
                    </span>
                    <div className="mt-1">
                      {device.merchantName ? (
                        <>
                          <div className="font-bold text-slate-900 dark:text-slate-100">{device.merchantName}</div>
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            MID: {device.mid || '-'} · TID: {device.tid || '-'}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-400 italic">Unassigned (In Stock)</span>
                      )}
                    </div>
                  </div>

                  {activeCustomFields.length > 0 && (
                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
                      <span className="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">
                        Configured Attributes
                      </span>
                      <div className="space-y-1">
                        {activeCustomFields.map((f) => {
                          const val =
                            f.id === 'location'
                              ? device.location
                              : f.id === 'merchantPhone'
                              ? device.merchantPhone
                                ? phoneFor(role, device.merchantPhone)
                                : ''
                              : f.id === 'address'
                              ? device.address
                              : device.customFields?.[f.id];
                          return (
                            <div
                              key={f.id}
                              className="flex items-center justify-between text-[11px] gap-2 py-0.5 border-b border-dashed border-slate-200/40 dark:border-slate-800/40 last:border-0"
                            >
                              <span className="text-slate-500 font-medium truncate shrink-0 max-w-[130px]">
                                {f.label}:
                              </span>
                              <span className="font-semibold text-slate-800 dark:text-slate-200 truncate text-right">
                                {val || <span className="text-slate-400 italic font-normal">Not set</span>}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div>
                    <span className="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">
                      Battery Serial &amp; Age
                    </span>
                    <div className="mt-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {device.batterySerial || 'Not recorded'}
                      <span className="text-slate-400 ml-1.5 font-sans text-[11px]">
                        (Installed: {device.batteryInstalledDate || device.stockInDate || '—'})
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Proposed Mutation (After / Preview) */}
              <div
                className={`p-3.5 rounded-xl border flex flex-col gap-2.5 ${
                  isLight
                    ? 'bg-sky-50/40 border-sky-300 text-slate-800'
                    : 'bg-sky-950/20 border-sky-700/60 text-slate-100'
                }`}
              >
                <div className="flex items-center justify-between pb-1.5 border-b border-sky-200/80 dark:border-sky-800/80">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#1e5b88] dark:text-sky-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-sky-500" />
                    <span>Proposed Update (After / Preview)</span>
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-200/80 text-sky-950 dark:bg-sky-800/80 dark:text-sky-100 font-bold">
                    PROPOSED
                  </span>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div>
                    <span className="text-[10px] text-[#1e5b88] dark:text-sky-300 font-bold block uppercase tracking-wider">
                      Lifecycle Stage
                    </span>
                    <div className="mt-1 font-bold flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                        style={{ backgroundColor: STAGE_META[pendingPayload.stage].color }}
                      />
                      <span className={pendingPayload.stage !== device.stage ? 'text-[#1e5b88] dark:text-sky-300 font-bold' : ''}>
                        {STAGE_META[pendingPayload.stage].label}
                      </span>
                      {pendingPayload.stage !== device.stage && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200">
                          Changed
                        </span>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] text-[#1e5b88] dark:text-sky-300 font-bold block uppercase tracking-wider">
                      Assigned Branch Custody
                    </span>
                    <div className={`mt-1 font-bold ${pendingPayload.branchId !== device.branchId ? 'text-[#1e5b88] dark:text-sky-300' : ''}`}>
                      Branch Code {pendingPayload.branchId} — {pendingPayload.branchName}
                      {pendingPayload.branchId !== device.branchId && (
                        <span className="text-[10px] font-bold ml-1.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200">
                          Transferred
                        </span>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] text-[#1e5b88] dark:text-sky-300 font-bold block uppercase tracking-wider">
                      Assigned Staff
                    </span>
                    <div className="mt-1 font-medium">
                      {pendingPayload.staff || <span className="text-slate-400 italic">None</span>}
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] text-[#1e5b88] dark:text-sky-300 font-bold block uppercase tracking-wider">
                      Merchant Deployment
                    </span>
                    <div className="mt-1">
                      {pendingPayload.merchantName ? (
                        <>
                          <div className="font-bold text-sky-950 dark:text-white">{pendingPayload.merchantName}</div>
                          <div className="text-[11px] font-mono text-[#1e5b88] dark:text-sky-300 mt-0.5">
                            MID: {pendingPayload.mid || '-'} · TID: {pendingPayload.tid || '-'}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-400 italic">Unassigned (In Stock)</span>
                      )}
                    </div>
                  </div>

                  {activeCustomFields.length > 0 && (
                    <div className="pt-2 border-t border-sky-200/60 dark:border-sky-800/60 space-y-1.5">
                      <span className="text-[10px] text-[#1e5b88] dark:text-sky-300 font-bold block uppercase tracking-wider">
                        Configured Attributes
                      </span>
                      <div className="space-y-1">
                        {activeCustomFields.map((f) => {
                          const prevVal =
                            f.id === 'location'
                              ? device.location || ''
                              : f.id === 'merchantPhone'
                              ? device.merchantPhone || ''
                              : f.id === 'address'
                              ? device.address || ''
                              : device.customFields?.[f.id] || '';
                          const nextVal =
                            f.id === 'location'
                              ? pendingPayload.location || ''
                              : f.id === 'merchantPhone'
                              ? pendingPayload.merchantPhone || ''
                              : f.id === 'address'
                              ? pendingPayload.address || ''
                              : pendingPayload.customFields?.[f.id] || '';
                          const isChanged = prevVal.trim() !== nextVal.trim();
                          return (
                            <div
                              key={f.id}
                              className="flex items-center justify-between text-[11px] gap-2 py-0.5 border-b border-dashed border-sky-200/40 dark:border-sky-800/40 last:border-0"
                            >
                              <span className="text-slate-500 dark:text-slate-400 font-medium truncate shrink-0 max-w-[130px]">
                                {f.label}:
                              </span>
                              <span
                                className={`truncate text-right flex items-center justify-end gap-1.5 ${
                                  isChanged
                                    ? 'text-[#1e5b88] dark:text-sky-300 font-bold'
                                    : 'font-semibold text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                <span>
                                  {(f.id === 'merchantPhone' && nextVal ? phoneFor(role, nextVal) : nextVal) || (
                                    <span className="text-slate-400 italic font-normal">Not set</span>
                                  )}
                                </span>
                                {isChanged && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200">
                                    Changed
                                  </span>
                                )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div>
                    <span className="text-[10px] text-[#1e5b88] dark:text-sky-300 font-bold block uppercase tracking-wider">
                      Battery Serial &amp; Age
                    </span>
                    <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-100">
                      {pendingPayload.batterySerial}
                      <span className="text-slate-500 ml-1.5 font-sans text-[11px]">
                        (Installed: {pendingPayload.batteryInstalledDate})
                      </span>
                      {pendingPayload.isBatteryChanged && (
                        <span className="block mt-1 text-[10px] font-sans font-bold text-emerald-600 dark:text-emerald-400">
                          ⚡ Resets 24-month lifespan countdown from {pendingPayload.batteryInstalledDate}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Permanent Audit Log Entry Preview */}
            <div
              className={`p-2.5 rounded-xl border flex items-center gap-2.5 ${
                isLight
                  ? 'bg-slate-50 border-slate-200 text-slate-800'
                  : 'bg-slate-900/80 border-slate-800 text-slate-200'
              }`}
            >
              <FileText className="w-4 h-4 text-slate-500 shrink-0" />
              <div className="text-xs">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                  Permanent Audit Trail Entry
                </span>
                <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                  "{pendingPayload.note}"
                </span>
              </div>
            </div>

            </div>

            {/* Pinned Action Footer Bar */}
            <div className={SIM_FOOTER_CLS}>
              <button
                type="button"
                onClick={() => setModalStep('EDIT')}
                className={`${SIM_BTN_CANCEL_CLS} inline-flex items-center gap-1.5 active:scale-[0.985]`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Edit</span>
              </button>

              <button
                type="button"
                onClick={handleFinalCommit}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition active:scale-[0.985] cursor-pointer inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Confirm &amp; Commit Changes</span>
              </button>
            </div>
          </div>
        )
      )}
      </RightDrawerFrame>
  );
};

const WorkflowModalComponent: React.FC<WorkflowModalProps> = ({ isOpen = true, device, ...rest }) => (
  <AnimatePresence>
    {isOpen && device ? (
      <WorkflowDrawerContent key="workflow-drawer" device={device} {...rest} />
    ) : null}
  </AnimatePresence>
);

export const WorkflowModal = React.memo(WorkflowModalComponent);
