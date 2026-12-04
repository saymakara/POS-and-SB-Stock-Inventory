import React, { Suspense, useState, useMemo, useEffect, useCallback, useDeferredValue, startTransition } from 'react';
import { setPendingTab } from './utils/navPending';
import { setDrawerOpen, getDrawerOpen, closeDrawer } from './utils/drawerStore';
import {
  Device,
  Branch,
  Requisition,
  UserRole,
  LifecycleStage,
  User,
  UserStatus,
  ThemeMode,
  MobileWebhookEvent,
  MobileInstallSyncPayload,
  SystemNotification,
  ArrangedDeviceItem,
  HistoricalMerchantRecord,
  AppSettings,
} from './types';
import {
  buildInitialBranches,
  buildInitialDevices,
  createInitialRequisitions,
  buildInitialUsers,
  STAGE_META,
} from './data/initialData';
import {
  INITIAL_HISTORICAL_MERCHANTS,
  DEFAULT_APP_SETTINGS,
} from './data/historicalMerchantsData';
import { onTabReturn } from './utils/tabReturn';
import { todayPP, stampPP, stampSecPP } from './utils/time';
import { newRecordId } from './utils/ids';
import { canMove, moveError, statusOf, onMove } from './utils/stages';
import { csvFile } from './utils/csv';
import { deduplicateStaffList, normalizeStaffName, getStaffAliases } from './utils/staffUtils';
import { fetchMvStaff, getCachedMvStaff, useMvStaff } from './services/mvStaffService';
import { buildPpDirectoryScope, getControlledBranches, isPhnomPenhBranch, isUserInPhnomPenh } from './utils/fieldScope';
import { tidFromMid } from './utils/tid';
import { SaveGuard, throttled, watchNewVersion } from './utils/saveGuard';
import { phoneFor } from './utils/privacy';
import { formatBranchName } from './utils/format';
import type { MerchantBindPayload } from './components/MerchantsCrmTab';
import { Header, Sidebar } from './components/Header';
import { PipelineBar } from './components/PipelineBar';
import { KpiCards } from './components/KpiCards';
import { DashboardTab } from './components/DashboardTab';
import { InventoryTab } from './components/InventoryTab';
import { ProductStockPage } from './components/MaterialStockPanel';
import type { SettingsSubTab } from './components/SettingsTab';
import { SignInPage } from './components/SignInPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConnectionNotice } from './components/ConnectionNotice';
import { getCachedStaff, loadStaff, onStaffList } from './services/staffCache';
import { motion, AnimatePresence } from 'motion/react';
import { SessionLockModal } from './components/SessionLockModal';
import {
  isWorkstationLocked,
  lockWorkstation,
  unlockWorkstation,
  clearWorkstationLock,
  notifySessionSignOut,
  subscribeSessionSecurity,
  recordCrossTabActivity,
} from './utils/sessionSecurity';

import { useKeptMemo } from './utils/useKeptMemo';
import { clearInventoryCache } from './services/inventoryCache';
import { clearMaterialsCache, fetchOpenLostCounts, adminSimUpdate, cleanMaterialError, materialName } from './services/materialsService';
import { SendHorizontal, Lock, CheckCircle2, AlertCircle, AlertTriangle, Info, X, Building2, Users } from 'lucide-react';
import {
  RightDrawerFrame,
  getCachedDeviceBySerialMap,
  SIM_HEADER_CLS,
  SIM_ICON_BOX_CLS,
  SIM_HEADER_TAG_CLS,
  SIM_CLOSE_BTN_CLS,
  SIM_BODY_CLS,
  SIM_CARD_CLS,
  SIM_FOOTER_CLS,
  SIM_BTN_CANCEL_CLS,
  SIM_BTN_PRIMARY_CLS,
} from './components/RightDrawerShell';
import { isSupabaseConfigured } from './lib/supabase';
import { fetchDevicesFromSupabase, fetchDevicesChangedSince, countDevicesOnServer, fetchConfiguringDevicesFromSupabase, hydrateDevicePushFromHistory, saveDevicePushStatusToSupabase, fetchDevicesPageFromSupabase, fetchDeviceStageCountsFromSupabase, type DeviceStageSummary, type DeviceQueryParams, fetchRequisitionsFromSupabase, subscribeToRealtimeChanges, subscribeToAllPortalChanges, saveDevicesStrict, saveRequisitionStrict, deleteDevicesOnServer, confirmReceiptOnServer, writeAuditLog, fetchHistoricalMerchantsFromSupabase, insertHistoricalMerchantToSupabase, countPendingFieldEventsByType, subscribeToFieldEvents, dispatchRequisitionOnServer, dispatchRequestWithMaterialsOnServer, rejectRequisitionOnServer, deleteRequisitionsOnServer, deleteHistoricalMerchantsOnServer, receiveReturnOnServer, fetchBranchesFromSupabase, saveBranchOnServer, StaffAccount, renameDeviceSerialOnServer, subscribeToOnlinePresence, OnlineOperatorPresence, commitStockBatch, type StockBatchRowError, type BatchCommitResult, fetchNotificationReads, readLocalNotifReads, markNotificationIdsRead, subscribeToNotificationReads } from './services/supabaseService';
import { onPortalSync, emitPortalSync, type SyncDomain } from './utils/portalSync';
import { signOutEverywhere, clearLocalCaches } from './components/AuthGate';
import {
  setErrorLoggerContext,
  sendDeviceConfigTelegramAlert,
  sendBatchDeviceConfigTelegramAlert,
  generatePushTrackingId,
} from './utils/errorLogger';
import {
  saveDevicesToIdb,
  persistDevicesIncremental,
  clearDevicesFromIdb,
  loadFullCacheFromIdb,
  saveRequisitionsToIdb,
  saveHistoricalMerchantsToIdb,
  saveBranchesToIdb,
  saveFullSnapshotToIdb,
} from './utils/idbStorage';
// (07 Nov 2026, refactor) shell setup (lazy pages, storage keys, tab lists, session helpers): src/app/appSetup.tsx
import { WorkflowModal } from './components/WorkflowModal';
import { workflowDrawer, useWorkflowDrawer } from './components/workflowDrawerStore';
import {
  isNetworkFailure, prefetchTabs, BranchesTab, IamUsersTab, MerchantsCrmTab, MerchantHistoryTab, RequisitionsTab,
  MobileSyncTab, LogoPageTab, AuditLogTab, SettingsTab, FieldReviewTab, KhqrReviewTab, CreditCardReviewTab,
  SimCardTab, MerchantVisitTab, KpiPerformanceTab, BackOfficeKpiTab, StaffAccountsTab, PushConfiguringTab, TraceModal,
  ChangeBatteryModal, ExportDataModal, BatchUploadModal, RequestStockModal, DELTA_SYNC_ENABLED, KEY_DEVICES_FULL_AT,
  DELTA_FULL_RELOAD_AFTER_MS, DELTA_OVERLAP_MS, DELTA_MAX_ROWS, markCacheHydrated, cacheHydrated, DeviceLoad, markStockLoaded,
  STORAGE_KEY_DEVICES, STORAGE_KEY_REQS, STORAGE_KEY_BRANCHES, STORAGE_KEY_USERS, STORAGE_KEY_LOGS,
  STORAGE_KEY_WEBHOOKS, STORAGE_KEY_NOTIFS, STORAGE_KEY_HISTORICAL_MERCHANTS, STORAGE_KEY_STAGE_SUMMARY,
  STORAGE_KEY_SETTINGS, STORAGE_KEY_AUTH_SESSION, STORAGE_KEY_PUSHED_CONFIGURING, STORAGE_KEY_PUSH_TRACKING,
  STORAGE_KEY_ACTIVE_TAB, STORAGE_KEY_SETTINGS_SUB_TAB, VALID_TABS, HIDE_STAGE_HEADER_TABS, VALID_SETTINGS_SUB_TABS,
  StoredAuthSession, getInitialAuthSession, INITIAL_WEBHOOK_EVENTS, historyRecordFor, TabLoading,
  loadServerAuditLogs, staffToUser, INITIAL_NOTIFICATIONS, AppProfile, sessionFromProfile,
} from './app/appSetup';


function buildRequisitionNotification(req: Requisition): SystemNotification {
  const matParts = Object.entries(req.materials || {})
    .filter(([, q]) => Number(q) > 0)
    .map(([code, q]) => `${Number(q)}x ${materialName(code)}`);
  const qtyParts: string[] = [];
  if (req.posQty > 0) qtyParts.push(`${req.posQty}x POS`);
  if (req.sbQty > 0) qtyParts.push(`${req.sbQty}x Sound Box`);
  if (req.type === 'STOCK_RETURN' && qtyParts.length === 0 && (req.returnSerials?.length || 0) > 0) {
    qtyParts.push(`${req.returnSerials!.length} unit(s)`);
  }
  const summaryParts = [...qtyParts, ...matParts];
  const summary = summaryParts.length ? summaryParts.join(', ') : 'stock replenishment';
  const branchLabel = req.branchName
    ? `Branch Code ${req.branchId} — ${req.branchName}`
    : `Branch Code ${req.branchId}`;
  const isReturn = req.type === 'STOCK_RETURN';
  const title = isReturn
    ? `Return Request from Branch Staff • ${req.reqId}`
    : `Request from Branch Staff • ${req.reqId}`;
  const serialSuffix = isReturn && req.returnSerials?.length ? ` (${req.returnSerials.join(', ')})` : '';
  const message = isReturn
    ? `Branch Staff ${req.staff} (${branchLabel}) requested return of ${summary}${serialSuffix}: "${req.reason}"`
    : `${req.staff} (${branchLabel}) requested ${summary}: "${req.reason}"`;
  const rawDate = String(req.date || '').trim();
  const timestamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(rawDate)
    ? `${rawDate}:00`
    : /^\d{4}-\d{2}-\d{2}/.test(rawDate)
    ? rawDate
    : stampSecPP();

  return {
    id: `REQ:${req.reqId}`,
    title,
    message,
    category: 'REQUEST',
    timestamp,
    read: false,
    branchId: req.branchId,
    targetTab: 'requisitions',
  };
}

export function App({ profile }: { profile?: AppProfile | null } = {}) {
  // (22 Oct 2026) with the shared database the session is the server profile (never the browser's stored copy)
  const bootSession = React.useRef<StoredAuthSession | null | undefined>(undefined);
  if (bootSession.current === undefined) bootSession.current = profile ? sessionFromProfile(profile) : getInitialAuthSession();
  const getBootSession = () => bootSession.current || null;
  // Always use Light Mode (Single theme with Charcoal Sidebar)
  const theme: ThemeMode = 'light';

  useEffect(() => {                                                  // the other screens' JS chunks arrive quietly while the first one is in use
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let cancelled = false;
    const warm = () => { if (!cancelled) prefetchTabs(); };
    // (24 Nov 2026, speed) Warm static JS chunks as soon as the initial paint goes idle (static CDN files never contend
    // with Supabase DB queries), so clicking KPI Performance or any sidebar tab never stalls on a lazy-chunk download.
    let idleId: number | null = null;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      if (w.requestIdleCallback) idleId = w.requestIdleCallback(warm, { timeout: 900 });
      else warm();
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (idleId !== null && w.cancelIdleCallback) w.cancelIdleCallback(idleId);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.removeItem('pos_apple_glass_theme');
      localStorage.removeItem('pos_portal_palette_v1');
      localStorage.removeItem('pos_portal_mode_v1');
    } catch {}
    document.documentElement.removeAttribute('data-apple-theme');
    document.documentElement.removeAttribute('data-portal-theme');
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = 'light';
  }, []);

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    return Boolean(getBootSession());
  });
  const [isSessionLocked, setIsSessionLocked] = useState<boolean>(() => isWorkstationLocked());

  // Multi-tab session lock synchronization
  useEffect(() => {
    const unsub = subscribeSessionSecurity({
      onLock: () => setIsSessionLocked(true),
      onUnlock: () => setIsSessionLocked(false),
      onSignOut: () => {
        setIsSessionLocked(false);
        setIsAuthenticated(false);
      },
    });
    return unsub;
  }, []);
  const [authUsername, setAuthUsername] = useState<string>(() => {
    return getBootSession()?.operatorLabel || '';
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  // (31 Oct 2026, native-like) phone menu state lives in utils/drawerStore: toggling it does not redraw this whole page
  const setMobileDrawerOpen = setDrawerOpen;

  const handleToggleSidebar = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setMobileDrawerOpen((prev) => !prev);
    } else {
      setSidebarCollapsed((prev) => !prev);
    }
  }, []);

  const [users, setUsers] = useState<User[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_USERS);
      if (saved) {
        const parsed: User[] = JSON.parse(saved);
        const seen = new Set<string>();
        const unique: User[] = [];
        for (const u of parsed) {
          const cleanName = normalizeStaffName(u.name);
          const key = (u.empId || cleanName).toLowerCase().trim();
          if (!seen.has(key)) {
            seen.add(key);
            unique.push({
              ...u,
              name: cleanName,
              branchName: u.branchId === '100' ? 'Head Office' : u.branchName,
              password: u.password || u.empId,
            });
          }
        }
        return unique;
      }
    } catch (e) {
      console.error(e);
    }
    return buildInitialUsers();
  });

  const [branches, setBranches] = useState<Branch[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_BRANCHES);
      if (saved) {
        const parsed: Branch[] = JSON.parse(saved);
        return parsed.map((b) => ({
          ...b,
          name: b.id === '100' ? 'Head Office' : b.name,
          staff: deduplicateStaffList(b.staff || []),
        }));
      }
    } catch (e) {
      console.error(e);
    }
    return buildInitialBranches(buildInitialUsers());
  });

  const [devices, setDevices] = useState<Device[]>(() => {
    try {
      // Purge any legacy benchmark cache
      localStorage.removeItem('crm_pos_devices_v11');
      const saved = localStorage.getItem(STORAGE_KEY_DEVICES);
      if (saved) {
        let pushTrackingMap: Record<string, { pushId: string; pushTime: string; pushedBy: string }> = {};
        try {
          const rawPt = localStorage.getItem(STORAGE_KEY_PUSH_TRACKING);
          if (rawPt) pushTrackingMap = JSON.parse(rawPt);
        } catch (e) {}

        const parsed: Device[] = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((d, idx) => {
            const isSoundBox = d.type === 'Sound Box';
            // Normalize serial to WP5400PQ format if old POS-
            const serial = d.serial.startsWith('POS-')
              ? `WP5400PQ${23200297 + idx}`
              : d.serial;
            // Ensure 15-digit MID
            let mid = d.mid || '';
            if (mid && !/^\d{15}$/.test(mid)) {
              const digits = mid.replace(/\D/g, '');
              mid = `100000880${d.branchId || '101'}${digits.slice(-3).padStart(3, '0')}`;
            }
            // Normalize battery serial to standard format (POS Terminal only)
            const batterySerial = isSoundBox
              ? undefined
              : (!d.batterySerial || d.batterySerial.startsWith('BAT-') || d.batterySerial === 'N/A'
                ? `160525A${String(5709 + idx).padStart(7, '0')}`
                : d.batterySerial);
            const stage = ((d.stage as string) === 'OUT_FOR_INSTALL'
              ? 'CONFIGURING'
              : d.serial === 'WP5400PQ23200305' || (d.stage === 'FAULTY' && !d.merchantName && d.returnReason === 'Merchant Closed Business')
              ? 'BRANCH_RESERVE'
              : d.stage) as LifecycleStage;
            const ptRecord = pushTrackingMap[serial] || pushTrackingMap[d.serial];
            return {
              ...d,
              serial,
              batterySerial,
              mid,
              stage,
              pushTrackingId: d.pushTrackingId || ptRecord?.pushId,
              pushDate: d.pushDate || ptRecord?.pushTime,
              pushedBy: d.pushedBy || ptRecord?.pushedBy,
              type: (isSoundBox ? 'Sound Box' : 'POS Terminal') as Device['type'],
              model: d.model || (isSoundBox ? 'Aisino S90' : 'Wizar POS Q2 Pro'),
              branchName: d.branchId === '100' ? 'Head Office' : d.branchName,
            };
          });
        }
      }
    } catch (e) {
      console.error(e);
    }
    if (isSupabaseConfigured) return [];
    return buildInitialDevices(buildInitialBranches(buildInitialUsers()));
  });

  const [requisitions, setRequisitions] = useState<Requisition[]>(() => {
    if (isSupabaseConfigured) return [];
    try {
      const saved = localStorage.getItem(STORAGE_KEY_REQS);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error(e);
    }
    return createInitialRequisitions();
  });
  const [traceQuery, setTraceQuery] = useState('');
  const [auditLogs, setAuditLogs] = useState<string[]>(() => {
    try {
      if (isSupabaseConfigured) return [];                             // (review) the server keeps the audit log
      const saved = localStorage.getItem(STORAGE_KEY_LOGS);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error(e);
    }
    return [];
  });

  const [webhookEvents, setWebhookEvents] = useState<MobileWebhookEvent[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_WEBHOOKS);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error(e);
    }
    return INITIAL_WEBHOOK_EVENTS;
  });

  const [notifications, setNotifications] = useState<SystemNotification[]>(() => {
    if (isSupabaseConfigured) return [];
    try {
      const saved = localStorage.getItem(STORAGE_KEY_NOTIFS);
      if (saved) {
        const parsed: SystemNotification[] = JSON.parse(saved);
        const filtered = parsed.filter((n) => n.category === 'REQUEST');
        if (filtered.length > 0) return filtered;
      }
    } catch (e) {
      console.error(e);
    }
    return INITIAL_NOTIFICATIONS;
  });

  const [historicalMerchants, setHistoricalMerchants] = useState<HistoricalMerchantRecord[]>(() => {
    if (isSupabaseConfigured) return [];
    try {
      const saved = localStorage.getItem(STORAGE_KEY_HISTORICAL_MERCHANTS);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error(e);
    }
    return INITIAL_HISTORICAL_MERCHANTS;
  });
  const [appSettings, setAppSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SETTINGS);
      if (saved) {
        const parsed = JSON.parse(saved);
        const legacyTitles = new Set([
          'POS & SB Stock Inventory',
          'POS & Sound Box Stock',
          'POS & Sound Box Stock Inventory',
          'POS & Sound Box Management',
        ]);
        const normalizedTitle =
          !parsed.customLogoTitle || legacyTitles.has(String(parsed.customLogoTitle).trim())
            ? 'In-Store Management Portal'
            : parsed.customLogoTitle;
        return {
          ...DEFAULT_APP_SETTINGS,
          ...parsed,
          customLogoTitle: normalizedTitle,
          logoPresetId: 'quantum-sound',
          customFields:
            parsed.customFields && Array.isArray(parsed.customFields) && parsed.customFields.length > 0
              ? parsed.customFields
              : DEFAULT_APP_SETTINGS.customFields,
        };
      }
    } catch (e) {
      console.error(e);
    }
    return DEFAULT_APP_SETTINGS;
  });

  const [sseConnected, setSseConnected] = useState<boolean>(true);

  // Set of hardware serial numbers in CONFIGURING stage that have been pushed/notified
  const [pushedConfiguringSerials, setPushedConfiguringSerials] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PUSHED_CONFIGURING);
      if (saved) {
        const arr = JSON.parse(saved);
        if (Array.isArray(arr)) return new Set(arr);
      }
    } catch (e) {
      console.warn('Failed to load pushedConfiguringSerials:', e);
    }
    return new Set();
  });

  const inFlightPushSerials = React.useRef<Set<string>>(new Set());
  const backfilledPushSerials = React.useRef<Set<string>>(new Set());

  const markConfiguringSerialsPushed = useCallback((serialOrSerials: string | string[]) => {
    const list = Array.isArray(serialOrSerials) ? serialOrSerials : [serialOrSerials];
    if (list.length === 0) return;

    setPushedConfiguringSerials((prev) => {
      let changed = false;
      const next = new Set(prev);
      list.forEach((sn) => {
        if (sn && !next.has(sn)) {
          next.add(sn);
          changed = true;
        }
      });
      if (changed) {
        try {
          localStorage.setItem(STORAGE_KEY_PUSHED_CONFIGURING, JSON.stringify([...next]));
        } catch (e) {
          // ignore
        }
        return next;
      }
      return prev;
    });
  }, []);

  // Synchronize pushedConfiguringSerials from backend devices state (ensures all PCs, Laptops, and Phones stay identical)
  useEffect(() => {
    if (devices.length === 0) return;
    setPushedConfiguringSerials((prev) => {
      if (isSupabaseConfigured) {
        const authoritative = new Set<string>();
        devices.forEach((d) => {
          if (d.stage === 'CONFIGURING' && (d.pushTrackingId || d.pushDate || inFlightPushSerials.current.has(d.serial))) {
            authoritative.add(d.serial);
          }
        });
        const same =
          authoritative.size === prev.size &&
          Array.from(authoritative).every((sn) => prev.has(sn));
        if (!same) {
          try {
            localStorage.setItem(STORAGE_KEY_PUSHED_CONFIGURING, JSON.stringify([...authoritative]));
          } catch (e) {
            // ignore
          }
          return authoritative;
        }
        return prev;
      }

      let changed = false;
      const next = new Set(prev);
      devices.forEach((d) => {
        if (d.stage === 'CONFIGURING' && (d.pushTrackingId || d.pushDate)) {
          if (!next.has(d.serial)) {
            next.add(d.serial);
            changed = true;
          }
        }
      });
      if (changed) {
        try {
          localStorage.setItem(STORAGE_KEY_PUSHED_CONFIGURING, JSON.stringify([...next]));
        } catch (e) {
          // ignore
        }
        return next;
      }
      return prev;
    });
  }, [devices]);

  useEffect(() => {
    if (historicalMerchants.length > 0) {
      saveHistoricalMerchantsToIdb(historicalMerchants).catch(() => {});
      try {
        if (historicalMerchants.length <= 2000) {
          localStorage.setItem(
            STORAGE_KEY_HISTORICAL_MERCHANTS,
            JSON.stringify(historicalMerchants)
          );
        }
      } catch (e) {
        console.error(e);
      }
    }
  }, [historicalMerchants]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(appSettings));
    } catch (e) {
      console.error(e);
    }

    try {
      if (appSettings.customLogoUrl) {
        let link: HTMLLinkElement | null = document.querySelector("link[rel*='icon']");
        if (!link) {
          link = document.createElement('link');
          link.type = 'image/svg+xml';
          link.rel = 'icon';
          document.head.appendChild(link);
        }
        link.href = appSettings.customLogoUrl;
      }
    } catch (e) {
      // ignore
    }
  }, [appSettings]);

  useEffect(() => {
    // (21 Oct 2026) the phone app's records come through the database (Phone App Review); the old /api/v1 stream needs a
    // server that GitHub Pages cannot run, so it is only used in the local preview
    if (isSupabaseConfigured) { setSseConnected(false); return; }
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/v1/stream');
      es.onopen = () => setSseConnected(true);
      es.onerror = () => setSseConnected(false);
      es.addEventListener('installation:updated', (evt: MessageEvent) => {
        try {
          const incoming: MobileWebhookEvent = JSON.parse(evt.data);
          setWebhookEvents((prev) => {
            if (prev.some((e) => e.eventId === incoming.eventId)) return prev;
            return [incoming, ...prev.slice(0, 99)];
          });
        } catch {
          // ignore malformed event
        }
      });
    } catch {
      setSseConnected(false);
    }
    return () => {
      es?.close();
    };
  }, []);


  // (21 Oct 2026) The shared database is the record. Everything is loaded from it (nothing from this browser is pushed
  // up), live changes come in from it, and every change made here goes back to it (see the change watchers below).
  const syncedDevices = React.useRef<Map<string, Device>>(new Map());
  const syncedReqs = React.useRef<Map<string, Requisition>>(new Map());
  const syncedHist = React.useRef<Set<string>>(new Set());
  const lastCdcDeviceAtRef = React.useRef(0);
  const lastCdcReqAtRef = React.useRef(0);
  // (22 Oct 2026, review) every copy that came FROM the server (load or live feed). Such a copy is never sent back:
  // before, a screen update that was still running with the previous list could send a unit's old copy back right after
  // another user changed it – the server refused it as stale, a "changed by someone else" message appeared and the
  // whole stock was reloaded on every viewer's screen.
  const serverCopies = React.useRef<WeakSet<object>>(new WeakSet());
  const [serverReady, setServerReady] = useState<boolean>(false);
  const [serverError, setServerError] = useState<string>('');
  const SIDEBAR_COUNTS_KEY = 'crm_pos_sidebar_counts_v1';
  const readCachedSidebarCounts = (): { pos: number; sb: number; cc: number; lostPos: number; lostSb: number; lostSim: number } | null => {
    try {
      const raw = sessionStorage.getItem(SIDEBAR_COUNTS_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw);
      return p && typeof p === 'object' ? p : null;
    } catch { return null; }
  };
  const writeCachedSidebarCounts = useCallback((patch: Partial<{ pos: number; sb: number; cc: number; lostPos: number; lostSb: number; lostSim: number }>) => {
    try {
      const cur = readCachedSidebarCounts() || { pos: 0, sb: 0, cc: 0, lostPos: 0, lostSb: 0, lostSim: 0 };
      sessionStorage.setItem(SIDEBAR_COUNTS_KEY, JSON.stringify({ ...cur, ...patch }));
    } catch { /* storage blocked */ }
  }, []);
  const cachedSidebar = React.useMemo(() => (isSupabaseConfigured ? readCachedSidebarCounts() : null), []);
  const [pendingFieldSettled, setPendingFieldSettled] = useState<boolean>(
    () => !isSupabaseConfigured || (cachedSidebar !== null && typeof cachedSidebar.pos === 'number' && typeof cachedSidebar.sb === 'number')
  );
  const [pendingFieldCount, setPendingFieldCount] = useState<number>(() => (cachedSidebar ? (cachedSidebar.pos || 0) + (cachedSidebar.sb || 0) : 0));
  // (28 Oct 2026) Phone App Review sub-menus: waiting POS / Sound Box records (KHQR has no approval step: no count)
  const [pendingByType, setPendingByType] = useState<{ pos: number; sb: number }>(() => (
    cachedSidebar ? { pos: cachedSidebar.pos || 0, sb: cachedSidebar.sb || 0 } : { pos: 0, sb: 0 }
  ));
  // (31 Oct 2026) Credit Card entries waiting for Head Office review (sidebar number)
  const [ccPending, setCcPending] = useState(() => (cachedSidebar ? cachedSidebar.cc || 0 : 0));
  // (5 Nov 2026) open lost materials per page (menu numbers under Stock Inventory)
  const [lostCounts, setLostCounts] = useState<{ pos: number; sb: number; sim: number }>(() => (
    cachedSidebar ? { pos: cachedSidebar.lostPos || 0, sb: cachedSidebar.lostSb || 0, sim: cachedSidebar.lostSim || 0 } : { pos: 0, sb: 0, sim: 0 }
  ));
  const refreshLostCounts = useCallback(() => {
    if (!isSupabaseConfigured) return;
    fetchOpenLostCounts().then((c) => {
      writeCachedSidebarCounts({ lostPos: c.pos, lostSb: c.sb, lostSim: c.sim });
      setLostCounts((p) => (p.pos === c.pos && p.sb === c.sb && p.sim === c.sim ? p : c));
    }).catch(() => {});
  }, [writeCachedSidebarCounts]);
  // (24 Nov 2026, speed) Read-only sidebar badges load immediately on mount instead of waiting behind the full 27k-row devices download
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    refreshLostCounts();
    return onTabReturn(refreshLostCounts, { minGapMs: 180_000 });   // (25 Nov 2026) at most every 3 minutes on tab returns
  }, [refreshLostCounts]);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let alive = true;
    const ask = () => import('./services/ccService').then((m) => m.fetchCcCounts(null, null, 45000)).then((c) => {
      if (alive && c) {
        writeCachedSidebarCounts({ cc: c.pendingAll });
        setCcPending(c.pendingAll);
      }
    }).catch(() => {});
    ask();
    const off = onTabReturn(ask, { minGapMs: 180_000 });         // back to the tab: fresh again, at most every 3 minutes
    return () => { alive = false; off(); };
  }, [writeCachedSidebarCounts]);
  const applyPendingByType = useCallback((c: { pos: number; sb: number }) => {
    writeCachedSidebarCounts({ pos: c.pos, sb: c.sb });
    setPendingFieldSettled(true);
    setPendingByType((prev) => (prev.pos === c.pos && prev.sb === c.sb ? prev : c));
    const nextTotal = c.pos + c.sb;
    setPendingFieldCount((prev) => (prev === nextTotal ? prev : nextTotal));
  }, [writeCachedSidebarCounts]);
  const phoneReviewScopeRef = React.useRef<'PHNOM_PENH' | 'ALL'>(appSettings.phoneReviewScope || 'PHNOM_PENH');
  phoneReviewScopeRef.current = appSettings.phoneReviewScope || 'PHNOM_PENH';
  const branchesRef = React.useRef<Branch[]>(branches);
  branchesRef.current = branches;
  const [onlineOperators, setOnlineOperators] = useState<OnlineOperatorPresence[]>([]);
  // (29 Oct 2026) the connection-speed reading (a request every 45 s per open screen) was removed: nothing displays it any more
  useEffect(() => {
    let alive = true;
    const presenceSub = subscribeToOnlinePresence(
      {
        id: profile?.emp_id || authUsername || 'OP-100',
        uid: profile?.user_id || profile?.emp_id || authUsername || 'OP-100',
        empId: profile?.emp_id || authUsername || 'OP-100',
        name: profile?.name || authUsername || 'System Operator',
        role: profile?.role || 'SUPER_ADMIN',
        branchId: profile?.branch_id || '100',
        branchName: profile?.branch_id === '100' ? 'Head Office' : `Branch Code ${profile?.branch_id || '100'}`,
        activeTab: 'inventory_pos',
        onlineAt: stampSecPP(),
        location: 'Phnom Penh',
      },
      (list) => {
        if (alive) setOnlineOperators(list);
      }
    );
    return () => {
      alive = false;
      presenceSub.unsubscribe();
    };
  }, [profile?.emp_id, profile?.name, profile?.role, profile?.branch_id, authUsername]);
  const [serverDeviceTotal, setServerDeviceTotal] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_STAGE_SUMMARY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.all === 'number') return parsed.all + (parsed.archived || 0);
      }
    } catch {}
    return null;
  });
  const [serverStageSummary, setServerStageSummary] = useState<DeviceStageSummary | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_STAGE_SUMMARY);
      if (saved) return JSON.parse(saved);
    } catch {}
    return null;
  });

  // versions this browser's own saves produced (serial → sent version → new version): a later edit of the same unit
  // made from the older copy is sent with the right version, while a change by someone else is still refused
  const versionAlias = React.useRef<Map<string, Map<number, number>>>(new Map());
  /**
   * The units, as cheaply as is safe. With a usable saved copy: only the units changed on the server since that copy, merged into it;
   * the result is accepted only when the merged unit count equals the server's count. Anything else (no copy, copy older than 12 h,
   * a failed read, too many changes, a count that does not match, `full` asked for) falls back to the full read below.
   */
  const tryDeltaDevices = useCallback(async (): Promise<DeviceLoad | null> => {
    const base = syncedDevices.current;
    if (!DELTA_SYNC_ENABLED || base.size === 0) return null;
    let fullAt = 0;
    try { fullAt = Number(localStorage.getItem(KEY_DEVICES_FULL_AT) || 0); } catch { /* storage blocked: full reload */ }
    const now = Date.now();
    if (!fullAt || now - fullAt > DELTA_FULL_RELOAD_AFTER_MS || fullAt > now + 60000) return null;
    // the starting point comes only from timestamps the SERVER wrote (full ISO time, on a copy that came from the server); a unit
    // edited on this screen carries a plain date and must never move it
    let maxMs = 0;
    base.forEach((d) => {
      if (serverCopies.current.has(d) && /^\d{4}-\d{2}-\d{2}T/.test(d.updatedAt || '')) {
        const t = Date.parse(d.updatedAt);
        if (t > maxMs) maxMs = t;
      }
    });
    if (!maxMs) return null;
    const [rows, total, configuringDevs] = await Promise.all([
      fetchDevicesChangedSince(new Date(maxMs - DELTA_OVERLAP_MS).toISOString(), DELTA_MAX_ROWS),
      countDevicesOnServer(),
      fetchConfiguringDevicesFromSupabase(true),
    ]);
    if (!rows || rows === 'TOO_MANY' || total === null) return null;
    const merged = new Map(base);
    let changed = 0;
    for (const r of rows) {
      const cur = merged.get(r.serial);
      if (cur && (cur.rowVersion || 0) > (r.rowVersion || 0)) continue;                     // this screen already has a newer copy
      if (
        cur &&
        serverCopies.current.has(cur) &&
        cur.rowVersion === r.rowVersion &&
        cur.updatedAt === r.updatedAt &&
        cur.pushTrackingId === r.pushTrackingId &&
        cur.pushDate === r.pushDate
      ) {
        continue; // same copy
      }
      merged.set(r.serial, r);
      changed++;
    }
    if (configuringDevs) {
      const configBySn = new Map(configuringDevs.map((cd) => [cd.serial, cd]));
      for (const cd of configuringDevs) {
        const cur = merged.get(cd.serial);
        if (
          !cur ||
          cur.stage !== cd.stage ||
          cur.pushTrackingId !== cd.pushTrackingId ||
          cur.pushDate !== cd.pushDate ||
          cur.pushedBy !== cd.pushedBy ||
          cur.rowVersion !== cd.rowVersion ||
          cur.updatedAt !== cd.updatedAt ||
          cur.staff !== cd.staff ||
          cur.branchId !== cd.branchId ||
          cur.mid !== cd.mid ||
          cur.tid !== cd.tid ||
          cur.merchantName !== cd.merchantName
        ) {
          merged.set(cd.serial, cd);
          changed++;
        }
      }
      for (const d of merged.values()) {
        if (d.stage === 'CONFIGURING' && !d.archived && !configBySn.has(d.serial)) {
          return null; // a unit left CONFIGURING on another device and was missed: do a full reload
        }
      }
    }
    if (merged.size !== total) return null;                                                   // a unit was added or removed that we missed
    setServerDeviceTotal(total);
    return { list: Array.from(merged.values()), delta: true, unchanged: changed === 0 };
  }, []);
  const loadDevicesSmart = useCallback(async (full: boolean): Promise<DeviceLoad> => {
    if (DELTA_SYNC_ENABLED && !full) {
      let fullAt = 0;
      try { fullAt = Number(localStorage.getItem(KEY_DEVICES_FULL_AT) || 0); } catch { /* storage blocked */ }
      const now = Date.now();
      const hasUsableMarker = fullAt > 0 && now - fullAt <= DELTA_FULL_RELOAD_AFTER_MS && fullAt <= now + 60000;
      if (hasUsableMarker) {
        await Promise.race([cacheHydrated, new Promise<void>((r) => setTimeout(r, 1200))]);   // start from the saved copy when there is one
        const d = await tryDeltaDevices();
        if (d) return d;
      }
    }
    // the units being configured are read again on a full reload so that the push queue is always complete
    const [devs, configuringDevs] = await Promise.all([
      fetchDevicesFromSupabase(2000, 0, (_firstBatch, total) => {
        setServerDeviceTotal(total);
      }),
      fetchConfiguringDevicesFromSupabase(true),
    ]);
    if (!devs) return { list: null };                                    // the read failed: the list on the screen is kept
    let list = devs;
    if (configuringDevs && configuringDevs.length > 0) {
      const devMap = new Map(devs.map((d) => [d.serial, d]));
      for (const cd of configuringDevs) devMap.set(cd.serial, cd);
      list = Array.from(devMap.values());
    }
    return { list };
  }, [tryDeltaDevices]);
  const lastBranchesFetchAtRef = React.useRef<number>(0);
  const reloadFromServerOnce = useCallback(async (opts?: { full?: boolean }): Promise<boolean> => {
    versionAlias.current = new Map();
    const isAdminProfile = profile?.role === 'SUPER_ADMIN' || profile?.role === 'ADMIN';
    const effectiveBranch = role === 'BRANCH' ? selectedBranch : (branchFilter !== 'ALL' ? branchFilter : undefined);
    const shouldFetchBranches = Boolean(opts?.full) || Date.now() - lastBranchesFetchAtRef.current > 900_000;

    // Fire fast independent reads immediately so UI shell, KPI counts, branches & requests render right away
    // instead of blocking inside Promise.all behind 56 full-fleet device pages.
    const devPromise = loadDevicesSmart(Boolean(opts?.full));
    const reqPromise = fetchRequisitionsFromSupabase().then((reqs) => {
      if (reqs) {
        syncedReqs.current = new Map(reqs.map((r) => [r.reqId, r]));
        reqs.forEach((r) => serverCopies.current.add(r));
        setRequisitions(reqs);
      }
      return reqs;
    });
    const histPromise = fetchHistoricalMerchantsFromSupabase().then((hist) => {
      if (hist) {
        syncedHist.current = new Set(hist.map((h) => h.recordId));
        setHistoricalMerchants(hist);
      }
      return hist;
    });
    const branchPromise = shouldFetchBranches
      ? fetchBranchesFromSupabase().then((srvBranches) => {
          if (srvBranches && srvBranches.length) {
            lastBranchesFetchAtRef.current = Date.now();
            setBranches((prev) => {
              const local = new Map(prev.map((b) => [b.id, b]));
              return srvBranches.map((b) => ({
                ...(local.get(b.id) || { staff: [], staffDetails: [] }),
                id: b.id,
                code: b.code,
                name: b.id === '100' ? 'Head Office' : b.name,
                region: b.region,
              }));
            });
          }
          return srvBranches;
        })
      : Promise.resolve(null);
    const stagePromise = fetchDeviceStageCountsFromSupabase(effectiveBranch).then((stageSummary) => {
      if (stageSummary) {
        setServerStageSummary(stageSummary);
        try { localStorage.setItem(STORAGE_KEY_STAGE_SUMMARY, JSON.stringify(stageSummary)); } catch {}
        setServerDeviceTotal((prev) => prev ?? stageSummary.all + stageSummary.archived);
      }
      return stageSummary;
    });

    if (isAdminProfile) {
      Promise.all([loadStaff({ maxAgeMs: opts?.full ? 0 : 300_000 }), branchPromise]).then(([staffList, srvBranches]) => {
        if (staffList) {
          const bn = new Map((srvBranches || branchesRef.current).map((b) => [b.id, b.name]));
          const nextUsers = staffList.map((a: StaffAccount) => staffToUser(a, bn.get(a.branchId)));
          setUsers(nextUsers);
          setBranches((prev) => {
            const byBranch = new Map<string, string[]>();
            for (const u of nextUsers) {
              if (u.status === 'Suspended' || !isUserInPhnomPenh(u)) continue;
              const bId = String(u.branchId).trim();
              const displayName = u.name.trim();
              if (!byBranch.has(bId)) byBranch.set(bId, []);
              const list = byBranch.get(bId)!;
              if (!list.includes(displayName)) list.push(displayName);
            }
            return prev.map((b) => {
              const sList = byBranch.get(String(b.code).trim()) || byBranch.get(String(b.id).trim()) || [];
              return {
                ...b,
                staff: staffList.length > 0 ? sList : deduplicateStaffList(b.staff || []),
              };
            });
          });
        }
      });
    }

    const [devLoad, reqs, hist, srvBranches, stageSummary] = await Promise.all([
      devPromise,
      reqPromise,
      histPromise,
      branchPromise,
      stagePromise,
    ]);
    const devs = devLoad.list;
    const devsUnchanged = Boolean(devLoad.unchanged);
    if (stageSummary && devs && devs.length > 0 && stageSummary.all > devs.length) {
      setServerDeviceTotal(devs.length);
    }
    const allDevs = devs || [];
    if (!devsUnchanged && devs) {
      if (!stageSummary) {
        setServerDeviceTotal(allDevs.length);
      }
      syncedDevices.current = new Map(allDevs.map((d) => [d.serial, d]));
      allDevs.forEach((d) => serverCopies.current.add(d));
      setDevices(allDevs);
    }
    if (devs || reqs || hist || srvBranches) {
      saveFullSnapshotToIdb({
        requisitions: reqs || undefined,
        historicalMerchants: hist || undefined,
        branches: (srvBranches as any) || undefined,
      }).catch(() => {});
    }
    return Boolean(devs && reqs && hist);
  }, [profile?.role, loadDevicesSmart]);
  // (29 Oct 2026) one reload at a time: the live feed reconnecting, the tab coming back and the network
  // returning often fire together; they now share the reload already running instead of each starting their own.
  // A reload that must be complete (`full`, after a refused save) never shares a changed-only reload: it runs after it.
  const reloadInFlight = React.useRef<{ p: Promise<boolean>; full: boolean } | null>(null);
  const reloadFromServer = useCallback((opts?: { full?: boolean }): Promise<boolean> => {
    const wantFull = Boolean(opts?.full);
    const cur = reloadInFlight.current;
    if (cur && (cur.full || !wantFull)) return cur.p;
    const start = () => reloadFromServerOnce(opts);
    const p: Promise<boolean> = (cur ? cur.p.catch(() => false).then(start) : start()).finally(() => {
      if (reloadInFlight.current?.p === p) reloadInFlight.current = null;
      markStockLoaded();                                                  // (13 Nov 2026) the other screens' data may come now
    });
    reloadInFlight.current = { p, full: wantFull };
    return p;
  }, [reloadFromServerOnce]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let alive = true;
    let unsubscribe: () => void = () => {};
    let unsubscribeField: () => void = () => {};
    const countPending = () =>
      countPendingFieldEventsByType(phoneReviewScopeRef.current, branchesRef.current).then((c) => {
        if (alive && c !== null) applyPendingByType(c);
      });

    // (22 Oct 2026) a burst of phone records is counted once, at most every 15 seconds (fewer server requests)
    let countTimer: ReturnType<typeof setTimeout> | null = null;
    const countPendingSoon = () => {
      if (countTimer) return;
      countTimer = setTimeout(() => { countTimer = null; countPending(); }, 15000);
    };
    // (22 Oct 2026, review) Live changes are collected and applied together once per frame: a burst of changes
    // (a dispatch of 50 units, a bulk approval) is one screen update, not 50 copies of the whole list. The feed is
    // opened BEFORE the first load, so a change made while the stock is loading is not lost; an older copy of a unit
    // (lower version) never replaces a newer one.
    let loadedOnce = false;
    const pendingDev = new Map<string, Device | null>();               // serial → new copy, or null = deleted
    const pendingReq = new Map<string, Requisition | null>();
    let flushHandle: number | null = null;
    const flush = () => {
      flushHandle = null;
      if (!alive || !loadedOnce) return;
      if (pendingDev.size) {
        const batch = new Map(pendingDev); pendingDev.clear(); batch.forEach((d, serial) => { if (d) syncedDevices.current.set(serial, d); else syncedDevices.current.delete(serial); });
        setDevices((prev) => {
          const next: Device[] = [];
          const seen = new Set<string>();
          for (const d of prev) {
            if (!batch.has(d.serial)) { next.push(d); continue; }
            seen.add(d.serial);
            const inc = batch.get(d.serial);
            if (!inc) continue;                                         // deleted on the server
            if ((d.rowVersion || 0) > (inc.rowVersion || 0)) {
              next.push(d);                                             // this copy is newer: keep it, and do not send it again
              syncedDevices.current.set(d.serial, d);
            } else next.push(inc);
          }
          const added: Device[] = [];
          batch.forEach((d, serial) => { if (d && !seen.has(serial)) added.push(d); });
          return added.length ? [...added, ...next] : next;
        });
      }
      if (pendingReq.size) {
        const batch = new Map(pendingReq); pendingReq.clear();
        batch.forEach((r, id) => { if (r) syncedReqs.current.set(id, r); else syncedReqs.current.delete(id); });
        setRequisitions((prev) => {
          const seen = new Set<string>();
          const next = prev.flatMap((r) => {
            if (!batch.has(r.reqId)) return [r];
            seen.add(r.reqId);
            const inc = batch.get(r.reqId);
            return inc ? [inc] : [];
          });
          const added: Requisition[] = [];
          batch.forEach((r, id) => { if (r && !seen.has(id)) added.push(r); });
          return added.length ? [...added, ...next] : next;
        });
      }
    };
    const scheduleFlush = () => {
      if (flushHandle !== null || !loadedOnce) return;
      flushHandle = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(flush) : (setTimeout(flush, 16) as unknown as number);
    };
    unsubscribe = subscribeToRealtimeChanges(
      (d) => { lastCdcDeviceAtRef.current = Date.now(); serverCopies.current.add(d); pendingDev.set(d.serial, d); scheduleFlush(); },
      (r) => { lastCdcReqAtRef.current = Date.now(); serverCopies.current.add(r); pendingReq.set(r.reqId, r); scheduleFlush(); },
      {
        onDeviceDelete: (serial) => { lastCdcDeviceAtRef.current = Date.now(); pendingDev.set(serial, null); setServerDeviceTotal((prev) => (typeof prev === "number" && prev > 0 ? prev - 1 : prev)); scheduleFlush(); },
        onRequisitionDelete: (reqId) => { lastCdcReqAtRef.current = Date.now(); pendingReq.set(reqId, null); scheduleFlush(); },
        onHistoryInsert: (rec) => {
          syncedHist.current.add(rec.recordId);                         // (came from the server: not sent back)
          setHistoricalMerchants((prev) => (prev.some((h) => h.recordId === rec.recordId) ? prev : [rec, ...prev]));
        },
        onReconnect: () => {
          // the live feed was down for a while: changes made meanwhile were missed
          reloadFromServer().then((ok) => setServerError(ok ? '' : 'The connection to the server is unstable. Please reload the page.'));
        },
      }
    );
    (async () => {
      const ownerKey = profile?.user_id || authUsername || 'local';
      const [loaded, dbReadIds] = await Promise.all([
        reloadFromServer(),
        fetchNotificationReads(ownerKey),
      ]);
      if (!alive) return;
      if (dbReadIds && dbReadIds.size > 0) {
        dbReadIds.forEach((id) => persistedReadNotifIdsRef.current.add(id));
        setReadNotifVersion((v) => v + 1);
      }
      if (!loaded) {
        setServerError('The stock could not be loaded from the server. Nothing you change now is saved – please reload the page.');
        return;
      }
      setServerReady(true);
      loadedOnce = true;
      // changes that arrived while loading: keep only those newer than what was loaded
      pendingDev.forEach((d, serial) => {
        const have = syncedDevices.current.get(serial);
        if (d && have && (have.rowVersion || 0) >= (d.rowVersion || 0)) pendingDev.delete(serial);
      });
      scheduleFlush();
      unsubscribeField = subscribeToFieldEvents(() => countPendingSoon());
    })();

    return () => {
      alive = false;
      if (countTimer) clearTimeout(countTimer);
      if (flushHandle !== null) { try { cancelAnimationFrame(flushHandle); } catch { /* not a frame */ } }
      unsubscribe();
      unsubscribeField();
    };
  }, [reloadFromServer, applyPendingByType]);

  const notifOwnerKey = profile?.user_id || authUsername || getBootSession()?.username || 'local';
  const persistedReadNotifIdsRef = React.useRef<Set<string>>(readLocalNotifReads(notifOwnerKey));
  const [readNotifVersion, setReadNotifVersion] = useState(0);
  useEffect(() => {
    persistedReadNotifIdsRef.current = readLocalNotifReads(notifOwnerKey);
    setReadNotifVersion((v) => v + 1);
  }, [notifOwnerKey]);
  const persistReadNotifs = useCallback(
    (ids: string[]) => {
      const clean = Array.from(new Set(ids.map((x) => String(x || '').trim()).filter(Boolean)));
      if (clean.length === 0) return;
      const idSet = new Set(clean);
      clean.forEach((id) => persistedReadNotifIdsRef.current.add(id));
      setNotifications((prev) => {
        let changed = false;
        const next = prev.map((n) => {
          if (idSet.has(n.id) && !n.read) {
            changed = true;
            return { ...n, read: true };
          }
          return n;
        });
        return changed ? next : prev;
      });
      void markNotificationIdsRead(clean, notifOwnerKey);
    },
    [notifOwnerKey]
  );

  // Live portal-wide sync (all tables + cross-user broadcast + cross-tab notification read receipts)
  useEffect(() => {
    if (!isSupabaseConfigured || !serverReady) return;
    let alive = true;
    const isAdminProfile = profile?.role === 'SUPER_ADMIN' || profile?.role === 'ADMIN';
    const timers: Record<string, number> = {};
    const scheduleDomain = (key: string, delayMs: number, fn: () => void) => {
      if (timers[key]) window.clearTimeout(timers[key]);
      timers[key] = window.setTimeout(() => {
        delete timers[key];
        if (alive) fn();
      }, delayMs);
    };

    const unsubAll = subscribeToAllPortalChanges();
    const unsubNotifReads = subscribeToNotificationReads(profile?.user_id, (ids) => {
      if (!alive || !ids.length) return;
      let added = false;
      ids.forEach((id) => {
        if (!persistedReadNotifIdsRef.current.has(id)) {
          persistedReadNotifIdsRef.current.add(id);
          added = true;
        }
      });
      if (added) setReadNotifVersion((v) => v + 1);
    });

    const unsubBus = onPortalSync(
      ['branches', 'staff', 'materials', 'cc', 'field', 'devices', 'requisitions'],
      (changed: Set<SyncDomain>) => {
        if (changed.has('branches')) {
          scheduleDomain('branches', 300, () => {
            void fetchBranchesFromSupabase().then((srvBranches) => {
              if (!alive || !srvBranches || !srvBranches.length) return;
              setBranches((prev) => {
                const local = new Map(prev.map((b) => [b.id, b]));
                return srvBranches.map((b) => ({
                  ...(local.get(b.id) || { staff: [], staffDetails: [] }),
                  id: b.id,
                  code: b.code,
                  name: b.id === '100' ? 'Head Office' : b.name,
                  region: b.region,
                }));
              });
            });
          });
        }
        if (changed.has('staff') && isAdminProfile) {
          scheduleDomain('staff', 350, () => {
            void Promise.all([loadStaff({ maxAgeMs: 0 }), fetchBranchesFromSupabase()]).then(([staffList, srvBranches]) => {
              if (!alive || !staffList) return;
              const bn = new Map((srvBranches || branchesRef.current).map((b) => [b.id, b.name]));
              const nextUsers = staffList.map((a: StaffAccount) => staffToUser(a, bn.get(a.branchId)));
              setUsers(nextUsers);
              setBranches((prev) => {
                const byBranch = new Map<string, string[]>();
                for (const u of nextUsers) {
                  if (u.status === 'Suspended' || !isUserInPhnomPenh(u)) continue;
                  const bId = String(u.branchId).trim();
                  const displayName = u.name.trim();
                  if (!byBranch.has(bId)) byBranch.set(bId, []);
                  const list = byBranch.get(bId)!;
                  if (!list.includes(displayName)) list.push(displayName);
                }
                return prev.map((b) => {
                  const sList = byBranch.get(String(b.code).trim()) || byBranch.get(String(b.id).trim()) || [];
                  return {
                    ...b,
                    staff: staffList.length > 0 ? sList : deduplicateStaffList(b.staff || []),
                  };
                });
              });
            });
          });
        }
        if (changed.has('materials')) {
          scheduleDomain('materials', 350, () => {
            refreshLostCounts();
          });
        }
        if (changed.has('cc')) {
          scheduleDomain('cc', 400, () => {
            void import('./services/ccService')
              .then((m) => m.fetchCcCounts(null, null, 0))
              .then((c) => {
                if (alive && c) setCcPending(c.pendingAll);
              })
              .catch(() => {});
          });
        }
        if (changed.has('field')) {
          scheduleDomain('field', 450, () => {
            void countPendingFieldEventsByType(phoneReviewScopeRef.current, branchesRef.current).then((c) => {
              if (alive && c !== null) applyPendingByType(c);
            });
          });
        }
        if (changed.has('devices')) {
          scheduleDomain('devices', 900, () => {
            if (Date.now() - lastCdcDeviceAtRef.current > 1200) {
              void reloadFromServer();
            }
          });
        }
        if (changed.has('requisitions')) {
          scheduleDomain('requisitions', 700, () => {
            if (Date.now() - lastCdcReqAtRef.current > 1200) {
              void fetchRequisitionsFromSupabase().then((reqs) => {
                if (!alive || !reqs) return;
                syncedReqs.current = new Map(reqs.map((r) => [r.reqId, r]));
                reqs.forEach((r) => serverCopies.current.add(r));
                setRequisitions(reqs);
              });
            }
          });
        }
      }
    );

    return () => {
      alive = false;
      Object.values(timers).forEach((t) => window.clearTimeout(t));
      unsubAll();
      unsubNotifReads();
      unsubBus();
    };
  }, [serverReady, profile?.role, profile?.user_id, reloadFromServer, refreshLostCounts, applyPendingByType]);

  // Keep sidebar POS / Sound Box badges synced on mount and only when scope or branch IDs/regions actually change
  // (avoids re-firing pending_field_event_groups every time setBranches produces a new array reference).
  const branchScopeSig = React.useMemo(
    () => branches.map((b) => `${b.id}:${b.region || ''}`).join('|'),
    [branches]
  );
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let alive = true;
    const scope = appSettings.phoneReviewScope || 'PHNOM_PENH';
    countPendingFieldEventsByType(scope, branchesRef.current).then((c) => {
      if (!alive) return;
      if (c !== null) applyPendingByType(c);
      else setPendingFieldSettled(true);
    });
    return () => { alive = false; };
  }, [appSettings.phoneReviewScope, branchScopeSig, applyPendingByType]);

  // Mobile & Background Resume: re-sync when the tab returns after a long absence. (25 Nov 2026, free-plan quota) 10
  // minutes, was 2: Supabase Realtime keeps an open portal current, so a quick switch to Telegram and back re-downloaded
  // the requisitions, merchant history and stock changes for nothing (hundreds of requests a day across 30 staff).
  // A lost connection still reloads at once ('online').
  useEffect(() => {
    if (!isSupabaseConfigured || !serverReady) return;
    const off = onTabReturn(() => { reloadFromServer().catch(() => {}); }, { minHiddenMs: 600_000 });
    const handleOnline = () => {
      reloadFromServer().catch(() => {});
    };
    window.addEventListener('online', handleOnline);
    return () => {
      off();
      window.removeEventListener('online', handleOnline);
    };
  }, [serverReady, reloadFromServer]);

  // Instant Cache Hydration from IndexedDB (runs on initial mount for instant UI load)
  useEffect(() => {
    let isMounted = true;
    loadFullCacheFromIdb()
      .then((cache) => {
        if (!isMounted) return;
        if (cache.devices && cache.devices.length > 0) {
          const hydratedDevs = cache.devices.map(hydrateDevicePushFromHistory);
          hydratedDevs.forEach((d) => {
            syncedDevices.current.set(d.serial, d);
            serverCopies.current.add(d);
          });
          setDevices((prev) => (prev.length === 0 ? hydratedDevs : prev));
          setServerDeviceTotal((prev) => (prev === null ? hydratedDevs.length : prev));
        }
        if (cache.requisitions && cache.requisitions.length > 0) {
          cache.requisitions.forEach((r) => {
            syncedReqs.current.set(r.reqId, r);
            serverCopies.current.add(r);
          });
          setRequisitions((prev) => (prev.length === 0 ? cache.requisitions! : prev));
        }
        if (cache.historicalMerchants && cache.historicalMerchants.length > 0) {
          cache.historicalMerchants.forEach((h) => syncedHist.current.add(h.recordId));
          setHistoricalMerchants((prev) => (prev.length === 0 ? cache.historicalMerchants! : prev));
        }
        if (cache.branches && cache.branches.length > 0) {
          setBranches((prev) => (prev.length === 0 ? cache.branches! : prev));
        }
      })
      .catch((err) => {
        console.warn('[IndexedDB Cache Hydration Warning]', err);
      })
      .finally(() => markCacheHydrated());
    return () => {
      isMounted = false;
    };
  }, []);

  // (29 Oct 2026, speed review) the saved copy of the stock is brought up to date after the last change, and only the
  // units that changed are written; KEY_DEVICES_FULL_AT is stamped once IndexedDB finishes committing so delta sync
  // on the next refresh never hits a half-written cache.
  useEffect(() => {
    if (devices.length > 0) {
      const t = window.setTimeout(() => {
        persistDevicesIncremental(devices)
          .then((ok) => {
            if (ok && isSupabaseConfigured && syncedDevices.current.size > 0) {
              try { localStorage.setItem(KEY_DEVICES_FULL_AT, String(Date.now())); } catch { /* storage blocked */ }
            }
          })
          .catch((err) =>
            console.warn('[IndexedDB Save Devices Warning]', err)
          );
        try {
          if (devices.length <= 5000) {
            localStorage.setItem(STORAGE_KEY_DEVICES, JSON.stringify(devices));
          } else {
            localStorage.removeItem(STORAGE_KEY_DEVICES);
          }
        } catch (e) {
          // LocalStorage Quota Exceeded (Gracefully handled; IndexedDB stores up to 500K)
        }
      }, 500);
      return () => window.clearTimeout(t);
    } else if (!isSupabaseConfigured) {
      clearDevicesFromIdb().catch(() => {});
    }
  }, [devices]);

  useEffect(() => {
    if (requisitions.length > 0) {
      saveRequisitionsToIdb(requisitions).catch(() => {});
      // (13 Nov 2026, speed, phase 2) the quick-start copy is written once the list has stopped changing, in an idle moment
      // (one JSON copy of every request: before, on every change, in the same task as the change)
      const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
      let idle = 0;
      const t = window.setTimeout(() => {
        const write = () => {
          try {
            localStorage.setItem(STORAGE_KEY_REQS, JSON.stringify(requisitions));
          } catch (e) {
            console.error(e);
          }
        };
        if (w.requestIdleCallback) idle = w.requestIdleCallback(write, { timeout: 5000 }); else write();
      }, 1500);
      return () => { window.clearTimeout(t); if (idle && w.cancelIdleCallback) w.cancelIdleCallback(idle); };
    }
  }, [requisitions]);

  useEffect(() => {
    if (branches.length > 0) {
      saveBranchesToIdb(branches).catch(() => {});
      try {
        localStorage.setItem(STORAGE_KEY_BRANCHES, JSON.stringify(branches));
      } catch (e) { 
        console.error(e);
      }
    }
  }, [branches]);

  useEffect(() => {
    if (isSupabaseConfigured) return;                                  // accounts live on the server (no passwords in the browser)
    try {
      localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(users));
    } catch (e) {
      console.error(e);
    }
  }, [users]);

  useEffect(() => {
    if (isSupabaseConfigured) return;                                  // (review) never left in a shared browser
    try {
      localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(auditLogs));
    } catch (e) {
      console.error(e);
    }
  }, [auditLogs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_WEBHOOKS, JSON.stringify(webhookEvents));
    } catch (e) {
      console.error(e);
    }
  }, [webhookEvents]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_NOTIFS, JSON.stringify(notifications));
    } catch (e) {
      console.error(e);
    }
  }, [notifications]);

  const [role, setRole] = useState<UserRole>(() => {
    return getBootSession()?.role || 'BRANCH';
  });
  const [selectedBranch, setSelectedBranch] = useState<string>(() => {
    return getBootSession()?.branchId || '105';
  });
  const [selectedStaffUser, setSelectedStaffUser] = useState<string>(() => {
    const session = getBootSession();
    if (session && session.role === 'BRANCH') {
      return session.operatorLabel;
    }
    return '';
  });
  const [activeAdminStaff, setActiveAdminStaff] = useState<string>(() => {
    const session = getBootSession();
    if (session && session.role !== 'BRANCH') {
      return session.operatorLabel;
    }
    return '';
  });
  // Drop legacy 'inventory' tab requests directly into POS Terminal (standalone Stock Inventory page removed)
  const normalizeTab = (tab: string) => (tab === 'inventory' ? 'inventory_pos' : tab);
  const [activeTab, setActiveTabRaw] = useState<string>(() => {
    if (typeof window !== 'undefined' && window.location.hash) {
      const hashTab = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
      if (hashTab && VALID_TABS.has(hashTab)) {
        return normalizeTab(hashTab);
      }
    }
    if (typeof localStorage !== 'undefined') {
      try {
        const savedTab = localStorage.getItem(STORAGE_KEY_ACTIVE_TAB);
        if (savedTab && VALID_TABS.has(savedTab)) {
          return normalizeTab(savedTab);
        }
      } catch {}
    }
    return 'dashboard';
  });
  // (22 Oct 2026) changing page glides: the browser morphs the old page into the new one (View Transitions);
  // older browsers get a short CSS glide-in instead. Respects "reduce motion".
  // (13 Nov 2026, speed) a page change is a background (transition) render: React draws the new page in short slices between
  // frames instead of one long block inside the tap, so the tap answers in the next frame (the sidebar / tab bar already show
  // the chosen page, see navPending) and scrolling or a second tap are never held up by a page being built
  const setActiveTab = useCallback((tab: string) => { startTransition(() => setActiveTabRaw(normalizeTab(tab))); }, []);
  // (23 Oct 2026) the menu highlight moves at once; the new page is prepared in the background (React keeps drawing
  // frames meanwhile, so nothing freezes) and glides in when ready
  const shownTab = useDeferredValue(activeTab);
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>(() => {
    if (typeof localStorage !== 'undefined') {
      try {
        const savedSub = localStorage.getItem(STORAGE_KEY_SETTINGS_SUB_TAB) as SettingsSubTab | null;
        if (savedSub && VALID_SETTINGS_SUB_TABS.has(savedSub)) {
          return savedSub;
        }
      } catch {}
    }
    return 'policy';
  });

  const handleSelectTab = (rawTabId: string, subTab?: string) => {
    const tabId = normalizeTab(rawTabId);
    if ((tabId === 'settings' || tabId === 'brand_logo') && role !== 'SUPER_ADMIN') {
      triggerToast('Access Restricted: Settings is only accessible by Super Admin.');
      return;
    }
    if (tabId === 'brand_logo') {
      setSettingsSubTab('brand_logo');
      setPendingTab('settings');
      setActiveTab('settings');
      setMobileDrawerOpen(false);
      return;
    }
    if (tabId === 'settings' && subTab) {
      setSettingsSubTab(subTab as any);
    }
    if (tabId === 'inventory_pos') {
      setTypeFilter('POS Terminal');
    } else if (tabId === 'inventory_sb') {
      setTypeFilter('Sound Box');
    }
    // (31 Oct 2026, native-like) On a phone the drawer closes on this tap at once; the new page is drawn from the next
    // frames on (the page itself is a background render, see shownTab), so the tap answers immediately instead of waiting for the whole page to render.
    setPendingTab(tabId);                                                // the sidebar / tab bar show the choice at once
    if (getDrawerOpen()) {
      setMobileDrawerOpen(false);
      requestAnimationFrame(() => requestAnimationFrame(() => setActiveTab(tabId)));
      return;
    }
    React.startTransition(() => setActiveTab(tabId));
  };

  useEffect(() => {
    if ((activeTab === 'settings' || activeTab === 'brand_logo') && role !== 'SUPER_ADMIN') {
      setActiveTabRaw('dashboard');
    } else if (activeTab === 'brand_logo') {
      setSettingsSubTab('brand_logo');
      setActiveTabRaw('settings');
    }
  }, [activeTab, role]);

  // Persist activeTab to localStorage and keep URL hash in sync for instant browser reload retention
  useEffect(() => {
    setPendingTab(null);                                                 // (13 Nov 2026) the chosen page is on screen now
    try {
      localStorage.setItem(STORAGE_KEY_ACTIVE_TAB, activeTab);
      if (typeof window !== 'undefined') {
        const currentHash = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
        if (currentHash !== activeTab) {
          window.history.replaceState(null, '', '#' + activeTab);
        }
      }
    } catch {}
  }, [activeTab]);

  // Persist settingsSubTab to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS_SUB_TAB, settingsSubTab);
    } catch {}
  }, [settingsSubTab]);

  // Handle browser back / forward navigation via hash change
  useEffect(() => {
    const handleHashChange = () => {
      const hashTab = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
      if (hashTab && VALID_TABS.has(hashTab)) {
        setActiveTabRaw((prev) => (prev !== hashTab ? hashTab : prev));
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Relative dynamic device updates when a SIM card changes
  useEffect(() => {
    const handleSimUpdated = (e: any) => {
      const p = e.detail;
      if (!p || !p.serial) return;
      const targetDevSerial = p.device_serial ? String(p.device_serial).toUpperCase() : null;
      setDevices((prev) =>
        prev.map((d) => {
          if (targetDevSerial && d.serial.toUpperCase() === targetDevSerial) {
            return {
              ...d,
              customFields: { ...(d.customFields || {}), simCard: p.new_serial || p.serial },
              ...(p.mid && !d.mid ? { mid: p.mid } : {}),
              ...(p.merchant_name && !d.merchantName ? { merchantName: p.merchant_name } : {}),
            };
          }
          if (
            (d.customFields?.simCard === p.serial || d.customFields?.simCard === p.new_serial) &&
            (!targetDevSerial || d.serial.toUpperCase() !== targetDevSerial)
          ) {
            return {
              ...d,
              customFields: { ...(d.customFields || {}), simCard: '' },
            };
          }
          return d;
        })
      );
    };

    window.addEventListener('sim-card-updated', handleSimUpdated);
    return () => window.removeEventListener('sim-card-updated', handleSimUpdated);
  }, []);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [activeAlertNotif, setActiveAlertNotif] = useState<SystemNotification | null>(null);

  // Inventory Filters
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  // (5 Nov 2026) the product pages show one product: the unit list follows the page; back on the all-units page, all types again
  const [productView, setProductView] = useState<'UNITS' | 'PUSH'>('UNITS');
  const lastStockTab = React.useRef('');
  useEffect(() => {
    // (5 Nov 2026) Push Configuring lives inside the POS Terminal / Sound Box pages: old links (notifications) open it there
    if (activeTab === 'push_configuring') { setProductView('PUSH'); setActiveTab('inventory_pos'); return; }
    if (activeTab === 'inventory') { setActiveTab('inventory_pos'); return; }
    if (activeTab === 'inventory_pos') setTypeFilter('POS Terminal');
    else if (activeTab === 'inventory_sb') setTypeFilter('Sound Box');
    if (activeTab.startsWith('inventory')) lastStockTab.current = activeTab;
  }, [activeTab]);
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Modals
  // (18 Nov 2026) The unit open in the Manage drawer lives in workflowDrawer (not App state): a Manage click no longer
  // re-renders the whole portal, so the POS Terminal / Sound Box drawer opens as fast as the SIM Card one.
  const setEditingDeviceSerial = workflowDrawer.open;
  const [batteryModalDevice, setBatteryModalDevice] = useState<Device | null>(null);
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [isReqModalOpen, setIsReqModalOpen] = useState(false);
  const [fulfillingRequisition, setFulfillingRequisition] = useState<Requisition | null>(null);
  const [stagedFulfillmentItems, setStagedFulfillmentItems] = useState<ArrangedDeviceItem[] | null>(null);
  const [isNewBranchModalOpen, setIsNewBranchModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Branch & User Modal Form State
  const [branchCodeInput, setBranchCodeInput] = useState('');
  const [branchNameInput, setBranchNameInput] = useState('');
  const [branchStaffInput, setBranchStaffInput] = useState('');

  const [userEmpIdInput, setUserEmpIdInput] = useState('');
  const [userNameInput, setUserNameInput] = useState('');
  const [userTitleInput, setUserTitleInput] = useState('MS Officer');
  const [userBranchInput, setUserBranchInput] = useState('105');
  const [userRoleInput, setUserRoleInput] = useState<UserRole>('BRANCH');
  const [userStatusInput, setUserStatusInput] = useState<UserStatus>('Operating');
  const [userPasswordInput, setUserPasswordInput] = useState('');

  const toastTimerRef = React.useRef<any>(null);
  const triggerToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    const duration = Math.min(9000, Math.max(4500, (msg || '').length * 55));
    toastTimerRef.current = setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, duration);
  }, []);

  const reqAlertTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerReqAlertBanner = useCallback((notif: SystemNotification) => {
    setActiveAlertNotif(notif);
    if (reqAlertTimerRef.current) clearTimeout(reqAlertTimerRef.current);
    reqAlertTimerRef.current = setTimeout(() => {
      setActiveAlertNotif((prev) => (prev?.id === notif.id ? null : prev));
    }, 7000);
  }, []);

  const addNotification = useCallback(
    (
      title: string,
      message: string,
      category: SystemNotification['category'],
      branchId: string,
      targetTab?: string
    ) => {
      // Notification alert only when having request from branch
      if (category !== 'REQUEST') {
        return;
      }

      const notif: SystemNotification = {
        id: newRecordId('NOTIF'),
        title,
        message,
        category,
        timestamp: stampSecPP(),
        read: false,
        branchId,
        targetTab: targetTab || 'requisitions',
      };
      setNotifications((prev) => [notif, ...prev.slice(0, 59)]);
      triggerReqAlertBanner(notif);
    },
    [triggerReqAlertBanner]
  );

  useEffect(() => {
    return () => {
      if (reqAlertTimerRef.current) clearTimeout(reqAlertTimerRef.current);
    };
  }, []);

  // (22 Oct 2026) the signed-in person, and what a branch account may act on (its own branch only)
  const operatorLabel = role === 'BRANCH' ? selectedStaffUser : activeAdminStaff || authUsername;

  useEffect(() => {
    setErrorLoggerContext({
      staffId: profile?.emp_id || operatorLabel || authUsername || 'UNKNOWN_STAFF',
      staffName: profile?.name || operatorLabel || authUsername || 'Staff',
      role,
      branchId: selectedBranch,
    });
  }, [profile?.emp_id, profile?.name, operatorLabel, authUsername, role, selectedBranch]);
  const inScope = useCallback((d: Device | undefined) => Boolean(d) && (role !== 'BRANCH' || d!.branchId === selectedBranch), [role, selectedBranch]);

  const addAuditLog = useCallback(
    (actionTitle: string, detailText: string, customRole?: UserRole) => {
      const now = stampSecPP();
      const activeRole = customRole || role;
      const actorDesc =
        activeRole === 'SUPER_ADMIN'
          ? `Super Admin ${authUsername}`
          : activeRole === 'ADMIN'
          ? `Admin HQ ${activeAdminStaff}`
          : `Branch Code ${selectedBranch} (${selectedStaffUser || 'Staff'})`;
      setAuditLogs((prev) => [
        `${now} | ${actionTitle} | ${actorDesc} — ${detailText}`,
        ...prev.slice(0, 199),
      ]);
      // (21 Oct 2026) also in the server's audit log, where the database stamps who and when (nobody can edit it)
      // Error-Only Server Logging: only write to Supabase audit_logs when an actual error occurs
      if (/error|fail/i.test(actionTitle)) {
        void writeAuditLog(actionTitle, detailText, undefined, 'Error');
      }
    },
    [role, authUsername, activeAdminStaff, selectedBranch, selectedStaffUser]
  );

  // ---- (21 Oct 2026) change watchers: every device, request and merchant-history record changed in this app goes to
  // the database. A change the server refuses (e.g. not your branch) is said plainly and the lists are reloaded, so the
  // screen never shows something that was not saved.
  const saveQueue = React.useRef<Promise<void>>(Promise.resolve());
  // (23 Oct 2026) protection against runaway save loops: see utils/saveGuard.ts
  const guard = React.useRef(new SaveGuard());
  const [savePaused, setSavePaused] = useState(false);
  const [newVersion, setNewVersion] = useState(false);
  useEffect(() => watchNewVersion(() => setNewVersion(true)), []);
  const reloadAfterFailure = React.useMemo(() => throttled(() => reloadFromServer({ full: true }), () => guard.current.backoffMs()), [reloadFromServer]);
  /** Counts a failed save; when too many fail in a row, saving is paused and the user is asked to reload. */
  const noteSaveFailure = useCallback((what: string, err?: string) => {
    // (31 Oct 2026) no internet: say so plainly. Not counted as a refusal (the server never saw it); when the connection
    // returns, the app reloads the server's data by itself ('online' handler), which removes the unsaved change.
    if (isNetworkFailure(err)) {
      triggerToast(`No internet connection: ${what.toLowerCase()} did NOT reach the server. The change will be undone when the connection is back; please make it again then.`);
      // a short network drop does not always fire the browser's 'online' event: show the server's data again in 15 s
      // (a failed read never replaces the list, so trying while still offline is harmless)
      window.setTimeout(() => { void reloadFromServer({ full: true }).catch(() => false); }, 15_000);
      return true;
    }
    const opened = guard.current.fail();
    if (opened) {
      setSavePaused(true);
      window.setTimeout(() => { setSavePaused(guard.current.isOpen()); }, 121_000);
      triggerToast(`${what} failed several times, so saving is paused for 2 minutes. Please reload the page.`);
    }
    return opened;
  }, [triggerToast, reloadFromServer]);
  const pushDevices = useCallback((changed: Device[]) => {
    // (22 Oct 2026) optimistic UI: the screen already shows the change; these rows pulse until the server confirms it
    const syncSerials = changed.map((d) => d.serial);
    setSyncingSerials((prev) => { const n = new Set(prev); syncSerials.forEach((sn) => n.add(sn)); return n; });
    const settle = () => window.setTimeout(() => setSyncingSerials((prev) => { const n = new Set(prev); syncSerials.forEach((sn) => n.delete(sn)); return n; }), 450);
    // saves run one after another, so a second edit of a unit waits for the first and uses its new version
    saveQueue.current = saveQueue.current.then(async () => {
      if (guard.current.isOpen()) return;                              // paused: nothing is sent while the breaker is open
      const sent = changed.map((d) => {
        const aliases = versionAlias.current.get(d.serial);
        let v = d.rowVersion || 0;
        while (aliases && aliases.has(v)) v = aliases.get(v)!;
        return { ...d, rowVersion: v || undefined };
      });
      const res = await saveDevicesStrict(sent);
      sent.forEach((d) => {
        const nv = res.versions.get(d.serial);
        if (nv === undefined) return;
        if (!versionAlias.current.has(d.serial)) versionAlias.current.set(d.serial, new Map());
        versionAlias.current.get(d.serial)!.set(d.rowVersion || 0, nv);
      });
      if (res.versions.size > 0) {
        setDevices((prev) => {
          let hasDiff = false;
          const next = prev.map((d) => {
            const nv = res.versions.get(d.serial);
            if (nv !== undefined && d.rowVersion !== nv) {
              hasDiff = true;
              const updated = { ...d, rowVersion: nv };
              serverCopies.current.add(updated);
              syncedDevices.current.set(d.serial, updated);
              return updated;
            }
            return d;
          });
          return hasDiff ? next : prev;
        });
      }
      if (res.error) {
        if (!noteSaveFailure('Saving', res.error)) {
          triggerToast(res.stale
            ? `Not saved: ${res.error}. The latest data was loaded – please check it and make your change again.`
            : `Not saved to the server: ${/row-level security|permission|42501/i.test(res.error) ? 'you do not have access to change this device' : res.error}. The list was reloaded.`);
          await reloadAfterFailure();
        }
      } else guard.current.ok();
    }).catch(() => undefined).then(() => { settle(); });
  }, [triggerToast, noteSaveFailure, reloadAfterFailure]);
  useEffect(() => {
    if (!isSupabaseConfigured || !serverReady) return;
    const changed = devices.filter((d) => syncedDevices.current.get(d.serial) !== d && !serverCopies.current.has(d));
    if (!changed.length) return;
    changed.forEach((d) => syncedDevices.current.set(d.serial, d));
    pushDevices(changed);
  }, [devices, serverReady, pushDevices]);
  useEffect(() => {
    if (!isSupabaseConfigured || !serverReady) return;
    const changed = requisitions.filter((r) => syncedReqs.current.get(r.reqId) !== r && !serverCopies.current.has(r));
    if (!changed.length) return;
    if (guard.current.isOpen()) return;
    const jobs = changed.map((r) => {
      const prior = syncedReqs.current.get(r.reqId);
      syncedReqs.current.set(r.reqId, r);
      // a status change is made by the database functions (dispatch, receipt, return) – never by saving the row
      if (prior && prior.status !== r.status) return Promise.resolve('');
      // Postgres requisitions_guard rejects inserts if status is not PENDING_ADMIN
      if (!prior && r.status !== 'PENDING_ADMIN') return Promise.resolve('');
      return saveRequisitionStrict(r, !prior);
    });
    Promise.all(jobs).then((errs) => {
      const err = errs.find(Boolean);
      if (err) {
        if (!noteSaveFailure('Saving requests', err)) {
          triggerToast(`Request not saved to the server: ${/row-level security|permission|42501/i.test(err) ? 'you do not have access to this request' : err}. The list was reloaded.`);
          void reloadAfterFailure();
        }
      } else guard.current.ok();
    });
  }, [requisitions, serverReady, triggerToast, noteSaveFailure, reloadAfterFailure]);
  useEffect(() => {
    if (!isSupabaseConfigured || !serverReady) return;
    const fresh = historicalMerchants.filter((h) => !syncedHist.current.has(h.recordId));
    if (!fresh.length || guard.current.isOpen()) return;
    fresh.forEach((h) => syncedHist.current.add(h.recordId));
    Promise.all(fresh.map((h) => insertHistoricalMerchantToSupabase(h))).then((oks) => {
      if (oks.some((x) => !x)) {
        if (!noteSaveFailure('Saving merchant history', navigator.onLine ? undefined : 'offline')) {
          triggerToast('A merchant history record was not saved to the server. The list was reloaded.');
          void reloadAfterFailure();                                   // the screen never keeps a record the server does not have
        }
      } else guard.current.ok();
    });
  }, [historicalMerchants, serverReady, triggerToast, noteSaveFailure, reloadAfterFailure]);

  const handleExportBackup = useCallback(() => {
    if (role !== 'SUPER_ADMIN') {
      triggerToast('Access Denied: Only Super Admin is authorized to export JSON system backup.');
      return;
    }
    const backupData = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      devices,
      branches,
      requisitions,
      // (22 Oct 2026) never passwords, user names or contacts in a file
      users: users.map(({ password: _p, username: _u, contact: _c, ...u }) => u),
      appSettings,
      auditLogs,
      historicalMerchants,
    };
    const blob = new Blob([JSON.stringify(backupData, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pos-soundbox-inventory-backup-${todayPP()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    triggerToast('Complete system JSON backup downloaded.');
    addAuditLog('Backup Exported', 'Full system state snapshot exported to JSON');
  }, [devices, branches, requisitions, users, appSettings, auditLogs, historicalMerchants, triggerToast, addAuditLog, role]);

  const handleImportBackup = useCallback((jsonStr: string) => {
    if (isSupabaseConfigured) {
      // a file must never overwrite the shared database (it would push old data over everyone's live records)
      triggerToast('Restoring a backup file is not available when the shared database is in use. Restore from the database backups instead.');
      return;
    }
    try {
      const data = JSON.parse(jsonStr);
      if (!data || typeof data !== 'object') {
        throw new Error('Invalid backup file format');
      }
      if (data.devices && Array.isArray(data.devices)) {
        setDevices(data.devices);
        saveDevicesToIdb(data.devices).catch(() => {});
        try {
          if (data.devices.length <= 5000) {
            localStorage.setItem(STORAGE_KEY_DEVICES, JSON.stringify(data.devices));
          } else {
            localStorage.removeItem(STORAGE_KEY_DEVICES);
          }
        } catch {}
      }
      if (data.branches && Array.isArray(data.branches)) {
        setBranches(data.branches);
        localStorage.setItem(STORAGE_KEY_BRANCHES, JSON.stringify(data.branches));
      }
      if (data.requisitions && Array.isArray(data.requisitions)) {
        setRequisitions(data.requisitions);
        localStorage.setItem(STORAGE_KEY_REQS, JSON.stringify(data.requisitions));
      }
      if (data.users && Array.isArray(data.users)) {
        setUsers(data.users);
        localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(data.users));
      }
      if (data.appSettings) {
        setAppSettings(data.appSettings);
        localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(data.appSettings));
      }
      if (data.auditLogs && Array.isArray(data.auditLogs)) {
        setAuditLogs(data.auditLogs);
        localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(data.auditLogs));
      }
      if (data.historicalMerchants && Array.isArray(data.historicalMerchants)) {
        setHistoricalMerchants(data.historicalMerchants);
        localStorage.setItem(STORAGE_KEY_HISTORICAL_MERCHANTS, JSON.stringify(data.historicalMerchants));
      }
      triggerToast('System backup restored successfully!');
      addAuditLog('Backup Restored', 'System state successfully restored from JSON file');
    } catch (err) {
      console.error('Failed to import backup:', err);
      triggerToast('Failed to import backup: Invalid JSON file');
    }
  }, [triggerToast, addAuditLog]);

  // Banking Security: Workstation Inactivity Auto-Lock Protection
  useEffect(() => {
    if (!isAuthenticated || isSessionLocked) return;
    const timeoutMinutes = appSettings.sessionTimeoutMinutes || 15;
    const timeoutMs = timeoutMinutes * 60 * 1000;
    let timer: ReturnType<typeof setTimeout>;

    const resetTimer = () => {
      clearTimeout(timer);
      recordCrossTabActivity();
      timer = setTimeout(() => {
        lockWorkstation({
          operatorName: role === 'BRANCH' ? selectedStaffUser : activeAdminStaff,
          operatorRole: role === 'BRANCH' ? `Branch Staff · Branch ${selectedBranch}` : 'System Administrator',
          empId: (role === 'BRANCH' ? selectedStaffUser : activeAdminStaff).match(/\((\d+)\)/)?.[1],
          reason: 'inactivity',
        });
        setIsSessionLocked(true);
        addAuditLog(
          'Security Inactivity Lock',
          `Workstation session auto-locked due to ${timeoutMinutes}m of inactivity`
        );
      }, timeoutMs);
    };

    const activityEvents = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    activityEvents.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      clearTimeout(timer);
      activityEvents.forEach((evt) => window.removeEventListener(evt, resetTimer));
    };
  }, [isAuthenticated, isSessionLocked, appSettings.sessionTimeoutMinutes, addAuditLog]);

  const handleBranchChange = (bCode: string) => {
    // a branch account always works in its own branch
    if (role === 'BRANCH' && isSupabaseConfigured && bCode !== selectedBranch) {
      triggerToast('Branch accounts work in their own branch only.');
      return;
    }
    setSelectedBranch(bCode);
    const bObj = branches.find((b) => b.code === bCode);
    if (bObj && bObj.staff && bObj.staff.length > 0) {
      setSelectedStaffUser(bObj.staff[0]);
    } else {
      setSelectedStaffUser('Branch Staff');
    }
    if (role === 'BRANCH') {
      setBranchFilter(bCode);
    }
  };

  const handleSignInSuccess = (params: {
    role: UserRole;
    operatorLabel: string;
    branchId: string;
    username: string;
    rememberMe?: boolean;
  }) => {
    const sessionData: StoredAuthSession = {
      role: params.role,
      operatorLabel: params.operatorLabel,
      branchId: params.branchId,
      username: params.username,
    };
    try {
      if (params.rememberMe !== false) {
        localStorage.setItem(STORAGE_KEY_AUTH_SESSION, JSON.stringify(sessionData));
        sessionStorage.removeItem(STORAGE_KEY_AUTH_SESSION);
      } else {
        sessionStorage.setItem(STORAGE_KEY_AUTH_SESSION, JSON.stringify(sessionData));
        localStorage.removeItem(STORAGE_KEY_AUTH_SESSION);
      }
    } catch (e) {
      console.error('Failed to persist auth session:', e);
    }

    setRole(params.role);
    setAuthUsername(params.operatorLabel);
    if (params.role === 'BRANCH') {
      setSelectedBranch(params.branchId);
      setSelectedStaffUser(params.operatorLabel);
      setBranchFilter(params.branchId);
    } else {
      setSelectedBranch(params.branchId === '100' ? '105' : params.branchId);
      setActiveAdminStaff(params.operatorLabel);
      setBranchFilter('ALL');
    }
    clearWorkstationLock();
    setIsSessionLocked(false);
    setIsAuthenticated(true);
    addAuditLog(
      'User Session Sign-In',
      `Authenticated into workstation as ${params.role} (${params.operatorLabel})`,
      params.role
    );
    triggerToast(`Welcome ${params.operatorLabel} (${params.role})`);
  };

  const [cachedStaffList, setCachedStaffList] = useState<StaffAccount[] | null>(() => getCachedStaff());
  useEffect(() => onStaffList(setCachedStaffList), []);

  // (3 Dec 2026) Merchant Visit Staff is the staff list: its Phnom Penh staff decide which branches and which stock count
  // (portal accounts only add to it - most field staff no longer have one)
  const mvStaffData = useMvStaff();
  const mvStaffList = mvStaffData?.staff;
  const ppDirectoryScope = useMemo(
    () => buildPpDirectoryScope(branches, users, cachedStaffList, { mvStaff: mvStaffList }),
    [branches, users, cachedStaffList, mvStaffList]
  );

  const { ppScopedDevices, excludedDeviceSerials } = useMemo(() => {
    const allowed: Device[] = [];
    const excluded = new Set<string>();
    // (29 Nov 2026) Branch logins cannot read the Staff Directory (Admin HQ only), so their "directory" was the staff list
    // built into the app: units installed by newer staff were hidden from their own branch's stock. They keep the Phnom
    // Penh branch scope (and see their own branch only, below); the staff check applies where the directory is loaded.
    const staffCheck = role === 'SUPER_ADMIN' || role === 'ADMIN';
    for (let i = 0; i < devices.length; i++) {
      const d = devices[i];
      if (staffCheck ? ppDirectoryScope.isDeviceInScope(d) : ppDirectoryScope.isDeviceInScope({ branchId: d.branchId, branchName: d.branchName, stage: d.stage, staff: '', installedByStaff: '' })) {
        allowed.push(d);
      } else if (d.serial) {
        excluded.add(d.serial.toUpperCase());
      }
    }
    return { ppScopedDevices: allowed, excludedDeviceSerials: excluded };
  }, [devices, ppDirectoryScope, role]);

  // Pre-warm the WeakMap device serial cache after initial dashboard entrance settles so Manage drawers open in 0ms
  useEffect(() => {
    if (ppScopedDevices.length === 0) return;
    const t = setTimeout(() => {
      getCachedDeviceBySerialMap(ppScopedDevices);
    }, 1200);
    return () => clearTimeout(t);
  }, [ppScopedDevices]);

  const ppScopedHistory = useMemo(
    () => historicalMerchants.filter((r) => ppDirectoryScope.isHistoryRecordInScope(r)),
    [historicalMerchants, ppDirectoryScope]
  );

  const ppActiveUsers = useMemo(() => {
    if (cachedStaffList && cachedStaffList.length > 0) {
      const bn = new Map(branches.map((b) => [b.id, b.name]));
      return cachedStaffList
        .map((a) => staffToUser(a, bn.get(a.branchId)))
        .filter((u) => u.status !== 'Suspended' && ppDirectoryScope.isBranchInScope(u.branchId, u.branchName) && isUserInPhnomPenh(u));
    }
    return users.filter(
      (u) => u.status !== 'Suspended' && ppDirectoryScope.isBranchInScope(u.branchId, u.branchName) && isUserInPhnomPenh(u)
    );
  }, [cachedStaffList, branches, users, ppDirectoryScope]);

  const scopedDevices = useMemo(() => {
    if (role === 'SUPER_ADMIN' || role === 'ADMIN') return ppScopedDevices;
    return ppScopedDevices.filter((d) => d.branchId === selectedBranch);
  }, [ppScopedDevices, role, selectedBranch]);

  const phnomPenhBranches = useMemo(
    () => branches.filter(isPhnomPenhBranch),
    [branches]
  );

  const controlledBranches = useMemo(
    () => getControlledBranches(branches, users, ppScopedDevices, mvStaffList),
    [branches, users, ppScopedDevices, mvStaffList]
  );

  // All connected branch codes (Phnom Penh + Regional from branches directory and live Merchant Visit staff)
  const connectedBranchCount = useMemo(() => {
    const ids = new Set<string>();
    branches.forEach((b) => {
      const id = String(b.code || b.id || '').trim();
      if (id && id !== 'UNASSIGNED') ids.add(id);
    });
    (mvStaffList || []).forEach((m) => {
      if (!m.active || !m.inSheet) return;
      const id = String(m.branchId || '').trim();
      if (id && id !== 'UNASSIGNED') ids.add(id);
    });
    return ids.size || controlledBranches.length;
  }, [branches, mvStaffList, controlledBranches.length]);

  // Branch Codes: the staff of each branch = Phnom Penh Merchant Visit Staff (accounts only when that list is not loaded)
  const ppBranchStaff = useMemo<User[]>(() => {
    const live = (mvStaffList || []).filter((m) => m.active && m.inSheet && m.region === 'Phnom Penh');
    if (!live.length) return ppActiveUsers;
    const bn = new Map(branches.map((b) => [String(b.id), b.name]));
    return live.map((m) => ({
      uid: `mv:${m.staffId}`,
      empId: m.staffId,
      name: m.name,
      label: m.name,
      accessRole: 'BRANCH' as UserRole,
      branchId: m.branchId,
      branchName: bn.get(m.branchId) || m.branchText,
      position: m.manager ? 'Manager' : m.zoneLead ? 'Zone Lead' : 'Merchant Support',
      contact: '',
      status: 'Operating' as UserStatus,
      updatedAt: m.updatedAt,
      location: 'Phnom Penh',
      telegramUsername: m.telegram || undefined,
    }));
  }, [mvStaffList, ppActiveUsers, branches]);

  const useRawServerSummary = Boolean(serverStageSummary) && devices.length === 0;

  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Refresh server stage counts when branch scope changes
  // (31 Oct 2026) not on start-up: the first full load already reads them (it was read twice)
  const stageScopeSeen = React.useRef(false);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    if (!stageScopeSeen.current) { stageScopeSeen.current = true; return; }
    let cancelled = false;
    const effectiveBranch = role === 'BRANCH' ? selectedBranch : (branchFilter !== 'ALL' ? branchFilter : undefined);
    fetchDeviceStageCountsFromSupabase(effectiveBranch).then((summary) => {
      if (!cancelled && summary) {
        setServerStageSummary(summary);
        try { localStorage.setItem(STORAGE_KEY_STAGE_SUMMARY, JSON.stringify(summary)); } catch {}
        setServerDeviceTotal(summary.all + summary.archived);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [role, selectedBranch, branchFilter]);

  // Synchronize Push Configuring Hub devices when entering tab, and backfill any local push tracking records to Supabase
  useEffect(() => {
    const onPush = productView === 'PUSH' && (shownTab === 'inventory_pos' || shownTab === 'inventory_sb');
    if (!isSupabaseConfigured || !onPush) return;
    let cancelled = false;
    fetchConfiguringDevicesFromSupabase(true).then((cDevs) => {
      if (cancelled || !cDevs) return;
      setDevices((prev) => {
        const map = new Map(prev.map((d) => [d.serial, d]));
        let modified = false;
        for (const cd of cDevs) {
          const existing = map.get(cd.serial);
          if (
            !existing ||
            existing.stage !== cd.stage ||
            existing.updatedAt !== cd.updatedAt ||
            existing.rowVersion !== cd.rowVersion ||
            existing.pushTrackingId !== cd.pushTrackingId ||
            existing.pushDate !== cd.pushDate ||
            existing.pushedBy !== cd.pushedBy ||
            existing.staff !== cd.staff ||
            existing.branchId !== cd.branchId
          ) {
            map.set(cd.serial, cd);
            syncedDevices.current.set(cd.serial, cd);
            serverCopies.current.add(cd);
            modified = true;
          }
        }
        return modified ? Array.from(map.values()) : prev;
      });

      // Self-healing backfill: if any CONFIGURING row on the server is missing custom_fields.pushTrackingId
      // (e.g. pushed before custom_fields persistence or saved only in this browser's STORAGE_KEY_PUSH_TRACKING),
      // persist its push metadata to Supabase once so all other PCs/devices immediately see the same status.
      try {
        const rawTracking = localStorage.getItem(STORAGE_KEY_PUSH_TRACKING);
        const trackingMap: Record<string, { pushId: string; pushTime: string; pushedBy: string }> = rawTracking
          ? JSON.parse(rawTracking)
          : {};
        for (const cd of cDevs) {
          if (backfilledPushSerials.current.has(cd.serial)) continue;
          const localRec = trackingMap[cd.serial];
          const pushIdToSync = cd.pushTrackingId || localRec?.pushId;
          const pushTimeToSync = cd.pushDate || localRec?.pushTime || cd.updatedAt || stampSecPP();
          const pushedByToSync = cd.pushedBy || localRec?.pushedBy || 'System Admin';
          const missingOnServerRow = !cd.pushTrackingId && Boolean(localRec?.pushId);
          if (pushIdToSync && missingOnServerRow) {
            backfilledPushSerials.current.add(cd.serial);
            void saveDevicePushStatusToSupabase([cd.serial], pushIdToSync, pushTimeToSync, pushedByToSync).then(
              (savedList) => {
                if (!savedList.length) return;
                const saved = savedList[0];
                serverCopies.current.add(saved);
                syncedDevices.current.set(saved.serial, saved);
                setDevices((prev) => prev.map((d) => (d.serial === saved.serial ? saved : d)));
              }
            );
          }
        }
      } catch {}
    });
    return () => {
      cancelled = true;
    };
  }, [shownTab, productView]);

  const handleRefreshConfiguringQueue = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const cDevs = await fetchConfiguringDevicesFromSupabase(true);
    if (cDevs) {
      setDevices((prev) => {
        const map = new Map(prev.map((d) => [d.serial, d]));
        let modified = false;
        for (const cd of cDevs) {
          const existing = map.get(cd.serial);
          if (
            !existing ||
            existing.stage !== cd.stage ||
            existing.updatedAt !== cd.updatedAt ||
            existing.rowVersion !== cd.rowVersion ||
            existing.pushTrackingId !== cd.pushTrackingId ||
            existing.pushDate !== cd.pushDate ||
            existing.pushedBy !== cd.pushedBy ||
            existing.staff !== cd.staff ||
            existing.branchId !== cd.branchId
          ) {
            map.set(cd.serial, cd);
            syncedDevices.current.set(cd.serial, cd);
            serverCopies.current.add(cd);
            modified = true;
          }
        }
        return modified ? Array.from(map.values()) : prev;
      });
      triggerToast('Hardware configuring queue synchronized.');
    }
  }, []);

  // Fetch a specific 50/100-row page from Supabase and merge into syncedDevices + devices (capped at 400 rows in RAM)
  const handleFetchInventoryPage = useCallback(
    async (params: DeviceQueryParams) => {
      const res = await fetchDevicesPageFromSupabase(params);
      if (!res) return null;
      const incoming = res.rows;
      incoming.forEach((d) => {
        serverCopies.current.add(d);
        syncedDevices.current.set(d.serial, d);
      });
      setDevices((prev) => {
        if (incoming.length === 0) return prev;
        if (prev.length >= 1000) {
          const incomingBySn = new Map(incoming.map((d) => [d.serial, d]));
          let changed = false;
          const next = prev.map((d) => {
            const fresh = incomingBySn.get(d.serial);
            if (!fresh) return d;
            if (
              fresh.updatedAt === d.updatedAt &&
              fresh.stage === d.stage &&
              fresh.branchId === d.branchId &&
              fresh.mid === d.mid &&
              fresh.merchantName === d.merchantName
            ) {
              return d;
            }
            changed = true;
            return fresh;
          });
          return changed ? next : prev;
        }
        const incomingBySn = new Map(incoming.map((d) => [d.serial, d]));
        const merged: Device[] = [...incoming];
        for (const existing of prev) {
          if (incomingBySn.has(existing.serial)) continue;
          const isUnsavedLocalEdit = !serverCopies.current.has(existing);
          const isCriticalWorkflow =
            existing.stage === 'CONFIGURING' ||
            existing.serial === workflowDrawer.get().serial;
          if (isUnsavedLocalEdit || isCriticalWorkflow || merged.length < 400) {
            merged.push(existing);
          } else {
            syncedDevices.current.delete(existing.serial);
          }
        }
        return merged;
      });
      return { rows: incoming, total: res.total };
    },
    []
  );

  // When searching from the global header bar on a >100-row dataset outside InventoryTab, fetch matching page from server
  useEffect(() => {
    const q = deferredSearchQuery.trim();
    if (!isSupabaseConfigured || !serverDeviceTotal || serverDeviceTotal <= 10000 || q.length < 2 || shownTab === 'inventory') {
      return;
    }
    const timer = setTimeout(() => {
      void handleFetchInventoryPage({
        page: 1,
        pageSize: 100,
        search: q,
        branchId: role === 'BRANCH' ? selectedBranch : branchFilter,
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [deferredSearchQuery, serverDeviceTotal, shownTab, role, selectedBranch, branchFilter, handleFetchInventoryPage]);

  // (5 Nov 2026) on the POS Terminal and Sound Box stock pages the stock strip counts
  // that product only; elsewhere both products together
  const productType: 'POS Terminal' | 'Sound Box' | null =
    shownTab === 'inventory_pos' ? 'POS Terminal' : shownTab === 'inventory_sb' ? 'Sound Box' : null;
  const pipelineCounts = useMemo(() => {
    if (useRawServerSummary && serverStageSummary && productType) {
      const n = (st: keyof typeof serverStageSummary.byStage) => {
        const b = serverStageSummary.byStage[st];
        return b ? (productType === 'POS Terminal' ? b.posCount : b.sbCount) : 0;
      };
      const hq = n('HQ_STOCK'), reserve = n('BRANCH_RESERVE'), config = n('CONFIGURING'), complete = n('COMPLETE'), faulty = n('FAULTY'), lost = n('LOST');
      return { all: hq + reserve + config + complete + faulty + lost, hq, reserve, config, complete, faulty, lost };
    }
    if (useRawServerSummary && serverStageSummary) {
      return {
        all: serverStageSummary.all,
        hq: serverStageSummary.hq,
        reserve: serverStageSummary.reserve,
        config: serverStageSummary.config,
        complete: serverStageSummary.complete,
        faulty: serverStageSummary.faulty,
        lost: serverStageSummary.lost,
      };
    }
    let all = 0, hq = 0, reserve = 0, config = 0, complete = 0, faulty = 0, lost = 0;
    const len = scopedDevices.length;
    for (let i = 0; i < len; i++) {
      const d = scopedDevices[i];
      if (d.archived || (productType && d.type !== productType)) continue;
      all++;
      switch (d.stage) {
        case 'HQ_STOCK': hq++; break;
        case 'BRANCH_RESERVE': reserve++; break;
        case 'CONFIGURING': config++; break;
        case 'COMPLETE': complete++; break;
        case 'FAULTY': faulty++; break;
        case 'LOST': lost++; break;
      }
    }
    return { all, hq, reserve, config, complete, faulty, lost };
  }, [scopedDevices, serverStageSummary, productType, useRawServerSummary]);
  /** a stage chosen on the stock strip opens the unit list of the same product (defaulting to POS Terminal elsewhere) */
  const stockTabForStage = productType === 'Sound Box' ? 'inventory_sb' : 'inventory_pos';

  // Count of devices in CONFIGURING stage that have NOT yet been pushed (controls sidebar badge pill)
  // waiting to be pushed, per product (the POS Terminal / Sound Box menu numbers and their Push Configuring tabs)
  const unpushedByType = useMemo(() => {
    const c = { pos: 0, sb: 0 };
    scopedDevices.forEach((d) => {
      if (!d.archived && d.stage === 'CONFIGURING' && !d.pushTrackingId && !d.pushDate && !pushedConfiguringSerials.has(d.serial)) {
        if (d.type === 'Sound Box') c.sb++; else c.pos++;
      }
    });
    return c;
  }, [scopedDevices, pushedConfiguringSerials]);
  const unpushedConfiguringCount = unpushedByType.pos + unpushedByType.sb;

/**
 * High-Throughput Search Indexer:
 * Caches a normalized lowercased string per device record to eliminate 240,000 allocations per keystroke.
 * Search execution runs at native C++ V8 speed using Boyer-Moore / Two-Way algorithm (up to 20x faster).
 */
function getDeviceSearchBlob(d: Device, isAdmin: boolean): string {
  const prop = isAdmin ? '_sbA' : '_sbB';
  let blob = (d as any)[prop];
  if (blob !== undefined) return blob;
  const cf = d.customFields ? Object.values(d.customFields).join(' ') : '';
  const phone = isAdmin && d.merchantPhone ? d.merchantPhone : '';
  blob = `${d.serial} ${d.mid || ''} ${d.tid || ''} ${d.merchantName || ''} ${d.model || ''} ${d.batterySerial || ''} ${d.branchId || ''} ${d.staff || ''} ${d.location || ''} ${phone} ${d.address || ''} ${cf}`.toLowerCase();
  (d as any)[prop] = blob;
  return blob;
}

  const effectiveTypeFilter = productType || typeFilter;
  const filteredInventory = useKeptMemo(
    `inv.filtered.${effectiveTypeFilter}.${stageFilter}.${branchFilter}.${deferredSearchQuery}.${role === 'BRANCH' ? selectedBranch : ''}`,
    () => {
      const q = deferredSearchQuery.trim().toLowerCase();
      const hasSearch = q !== '';
      const isStageAll = stageFilter === 'ALL';
      const isTypeAll = effectiveTypeFilter === 'ALL';
      const isBranchAll = branchFilter === 'ALL';
      const isAdminOrSuper = role === 'SUPER_ADMIN' || role === 'ADMIN';

      // Fast-path: When no filters or search are active, single pass without string operations
      if (!hasSearch && isStageAll && isTypeAll && (isBranchAll || !isAdminOrSuper)) {
        const active: Device[] = [];
        const len = scopedDevices.length;
        for (let i = 0; i < len; i++) {
          if (!scopedDevices[i].archived) active.push(scopedDevices[i]);
        }
        return active;
      }

      const result: Device[] = [];
      const len = scopedDevices.length;
      for (let i = 0; i < len; i++) {
        const d = scopedDevices[i];
        if (d.archived) continue;
        if (!isStageAll && d.stage !== stageFilter) continue;
        if (!isTypeAll && d.type !== effectiveTypeFilter) continue;
        if (isAdminOrSuper && !isBranchAll && d.branchId !== branchFilter) continue;

        if (hasSearch) {
          const blob = getDeviceSearchBlob(d, isAdminOrSuper);
          if (!blob.includes(q)) continue;
        }
        result.push(d);
      }
      return result;
    },
    [scopedDevices, stageFilter, effectiveTypeFilter, branchFilter, deferredSearchQuery, role]
  );

  const scopedRequisitions = useMemo(() => {
    const inScope = requisitions.filter((r) => ppDirectoryScope.isRequisitionInScope(r));
    if (role === 'SUPER_ADMIN' || role === 'ADMIN') return inScope;
    return inScope.filter((r) => r.branchId === selectedBranch);
  }, [requisitions, ppDirectoryScope, role, selectedBranch]);

  // Sync pending stock requests (from Merchant Visit app via Supabase Realtime, server loads, and local submits)
  // directly into portal Bell notifications and trigger the live floating alert banner for brand new arrivals.
  const reqSyncInitRef = React.useRef(false);
  const knownPendingReqIdsRef = React.useRef<Set<string>>(new Set());
  useEffect(() => {
    if (isSupabaseConfigured && !serverReady) return;

    const allPendingIds = requisitions.filter((r) => r.status === 'PENDING_ADMIN').map((r) => r.reqId);
    const pendingReqs = scopedRequisitions
      .filter((r) => r.status === 'PENDING_ADMIN')
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.reqId.localeCompare(a.reqId));
    const builtList = pendingReqs.map(buildRequisitionNotification);
    const builtByNotifId = new Map(builtList.map((n) => [n.id, n]));

    let newestArrival: SystemNotification | null = null;
    if (reqSyncInitRef.current) {
      for (let i = 0; i < pendingReqs.length; i++) {
        if (!knownPendingReqIdsRef.current.has(pendingReqs[i].reqId)) {
          newestArrival = builtList[i];
          break;
        }
      }
    } else {
      reqSyncInitRef.current = true;
    }
    knownPendingReqIdsRef.current = new Set(allPendingIds);

    setNotifications((prev) => {
      const prevReadById = new Map<string, boolean>();
      const nonReqNotifs: SystemNotification[] = [];
      for (const n of prev) {
        if (n.id.startsWith('REQ:')) {
          prevReadById.set(n.id, n.read);
          continue;
        }
        const m = n.title.match(/\b((?:REQ|RET)-[A-Z0-9-]+)\b/);
        if (m) {
          prevReadById.set(`REQ:${m[1]}`, n.read);
          continue;
        }
        nonReqNotifs.push(n);
      }

      const persistedReads = persistedReadNotifIdsRef.current;
      const mergedReqNotifs = builtList.map((n) => {
        const isRead = persistedReads.has(n.id) || Boolean(prevReadById.get(n.id));
        return isRead ? { ...n, read: true } : n;
      });
      const next = [...mergedReqNotifs, ...nonReqNotifs].slice(0, 60);
      if (
        next.length === prev.length &&
        next.every(
          (n, idx) =>
            n.id === prev[idx].id &&
            n.read === prev[idx].read &&
            n.title === prev[idx].title &&
            n.message === prev[idx].message &&
            n.timestamp === prev[idx].timestamp
        )
      ) {
        return prev;
      }
      return next;
    });

    setActiveAlertNotif((prev) => {
      if (prev && prev.id.startsWith('REQ:') && !builtByNotifId.has(prev.id)) {
        return null;
      }
      return prev;
    });

    if (newestArrival && !persistedReadNotifIdsRef.current.has(newestArrival.id)) {
      triggerReqAlertBanner(newestArrival);
    }
  }, [requisitions, scopedRequisitions, serverReady, triggerReqAlertBanner, readNotifVersion]);

  // Fast O(1) serial index map for instant lookups
  const deviceBySerialMap = useMemo(() => {
    const map = new Map<string, Device>();
    const len = devices.length;
    for (let i = 0; i < len; i++) {
      map.set(devices[i].serial, devices[i]);
    }
    return map;
  }, [devices]);


  // Optimistic UI Background Cloud Sync System (Instant Perception, 60fps)
  const [syncingSerials, setSyncingSerials] = useState<Set<string>>(new Set());

  const devicesRef = React.useRef(devices);
  useEffect(() => {
    devicesRef.current = devices; }, [devices]);

  const triggerOptimisticSync = useCallback((serials: string[], _actionText: string, syncPayload?: Device[]) => {
    clearInventoryCache();
    // 1. Immediately mark serials for instant row highlight
    setSyncingSerials((prev) => {
      const next = new Set(prev);
      serials.forEach((sn) => next.add(sn));
      return next;
    });

    // 3. (21 Oct 2026) saved to the database by the change watcher (devices), with an error shown if refused
    void syncPayload;

    // 4. Asynchronous background cloud persistence queue (simulating Supabase/REST commit without blocking user thread)
    setTimeout(() => {
      // Clear row highlight gently after brief confirmation window (with the shared database the real save clears it)
      if (isSupabaseConfigured) return;
      setTimeout(() => {
        setSyncingSerials((prev) => {
          const next = new Set(prev);
          serials.forEach((sn) => next.delete(sn));
          return next;
        });
      }, 1400);
    }, 750);
  }, []);

  // Save single device workflow & append Serial Cycle History (22 Oct 2026: only allowed moves; one state update each)
  const handleSaveWorkflow = (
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
      note?: string;
      deployedDate?: string;
      batteryInstalledDate?: string;
      customFields?: Record<string, string>;
      deploymentStatus?: string;
      stockStatus?: string;
    }
  ) => {
    const d = devices.find((x) => x.serial === serial);
    if (!d) return;
    if (!inScope(d)) { triggerToast('This unit belongs to another branch.'); return; }
    if (role === 'BRANCH' && updates.branchId !== d.branchId) { triggerToast('Branch staff cannot move a unit to another branch.'); return; }
    if ((d.stage === 'HQ_STOCK' || d.stage === 'BRANCH_RESERVE') && (updates.stage === 'HQ_STOCK' || updates.stage === 'BRANCH_RESERVE') && (updates.mid?.trim() || updates.merchantName?.trim())) {
      updates = { ...updates, stage: 'CONFIGURING' };
    }
    const err = role === 'SUPER_ADMIN' ? '' : moveError(d.stage, updates.stage, STAGE_META);   // the super admin may move a unit to any stage
    if (err) { triggerToast(err); return; }
    const today = todayPP();
    const nowTime = stampSecPP();
    const branchObj = branches.find((b) => b.code === updates.branchId);
    const actor = operatorLabel || 'Staff';
    const stageLabel = STAGE_META[updates.stage].short;
    const toMerchant = updates.stage === 'COMPLETE' || updates.stage === 'CONFIGURING';
    const hadMerchant = Boolean(d.mid?.trim());
    const leftMerchant = hadMerchant && (!toMerchant || (updates.mid || '').trim() !== d.mid.trim());
    const userNote = (updates.note || '').trim();
    const logNote =
      userNote ||
      `Moved to ${stageLabel} at Branch Code ${updates.branchId}${updates.merchantName && toMerchant ? ` for ${updates.merchantName}` : ''}`;

    const histRec = leftMerchant
      ? historyRecordFor(d, {
          reason: (userNote.replace(/^Returned:\s*/i, '')) || (updates.stage === 'LOST' ? 'Device lost at merchant' : 'Taken back from merchant'),
          status: 'RETURNED',
          actor,
          notes: `Unit moved to ${stageLabel}.`,
        })
      : null;

    const moved = onMove(
      {
        ...d,
        branchId: updates.branchId,
        branchName: branchObj?.name || d.branchName,
        staff: updates.staff,
        merchantName: toMerchant ? updates.merchantName : '',
        merchantPhone: toMerchant ? (updates.merchantPhone !== undefined ? updates.merchantPhone : d.merchantPhone) : '',
        address: toMerchant ? (updates.address !== undefined ? updates.address : d.address) : '',
        location: updates.location !== undefined ? updates.location : d.location,
        mid: toMerchant ? updates.mid : '',
        tid: toMerchant ? updates.tid : '',
      },
      updates.stage
    );
    const next: Device = {
      ...moved,
      ...(updates.deploymentStatus ? { deploymentStatus: updates.deploymentStatus } : {}),
      ...(updates.stockStatus ? { stockStatus: updates.stockStatus } : {}),
      installedByStaff: updates.stage === 'COMPLETE' && d.stage !== 'COMPLETE' ? updates.staff || actor : leftMerchant ? '' : d.installedByStaff,
      replacedByStaff: leftMerchant ? '' : d.replacedByStaff,   // (23 Oct 2026) a returned unit keeps no merchant details: they live on in Merchant History
      returnedByStaff: leftMerchant ? actor : d.returnedByStaff,
      returnedDate: leftMerchant ? today : d.returnedDate,
      pushTrackingId: updates.stage === 'CONFIGURING' ? d.pushTrackingId : undefined,
      pushDate: updates.stage === 'CONFIGURING' ? d.pushDate : undefined,
      pushedBy: updates.stage === 'CONFIGURING' ? d.pushedBy : undefined,
      customFields: {
        ...(d.customFields || {}),
        ...(updates.customFields || {}),
        ...(updates.stage !== 'CONFIGURING' ? { pushTrackingId: '', pushDate: '', pushedBy: '' } : {}),
      },
      deployedDate: updates.stage === 'COMPLETE' ? updates.deployedDate || d.deployedDate || today : leftMerchant ? '' : d.deployedDate,
      batteryInstalledDate: updates.batteryInstalledDate !== undefined ? updates.batteryInstalledDate : (d.batteryInstalledDate || ''),
      redeployCount: leftMerchant ? (d.redeployCount || 0) + 1 : d.redeployCount || 0,
      updatedAt: today,
      history: [`${nowTime} | ${stageLabel} | ${logNote} — Officer: ${actor}`, ...(d.history || [])],
    };
    setDevices((prev) => prev.map((x) => (x.serial === serial ? next : x)));
    if (histRec) setHistoricalMerchants((h) => [histRec, ...h]);

    if (updates.stage !== 'CONFIGURING') {
      setPushedConfiguringSerials((prev) => {
        if (!prev.has(serial)) return prev;
        const nextSet = new Set(prev);
        nextSet.delete(serial);
        try {
          localStorage.setItem(STORAGE_KEY_PUSHED_CONFIGURING, JSON.stringify([...nextSet]));
        } catch (e) {
          // ignore
        }
        return nextSet;
      });
      try {
        const rawPt = localStorage.getItem(STORAGE_KEY_PUSH_TRACKING);
        if (rawPt) {
          const ptMap = JSON.parse(rawPt);
          if (ptMap[serial]) {
            delete ptMap[serial];
            localStorage.setItem(STORAGE_KEY_PUSH_TRACKING, JSON.stringify(ptMap));
          }
        }
      } catch (e) {
        // ignore
      }
    }

    // Relative Dynamic SIM Card Synchronization
    const prevSim = d.customFields?.simCard || d.customFields?.sim;
    const nextSim = updates.customFields?.simCard ?? updates.customFields?.sim ?? prevSim;
    if (nextSim && nextSim !== prevSim) {
      if (prevSim) {
        adminSimUpdate({
          serial: prevSim,
          device_serial: null,
          mid: null,
          merchant_name: null,
          status: 'BRANCH_RESERVE',
          note: `Unlinked from ${serial}`,
        }).catch(() => { /* the old SIM may not be in the register: nothing to take back */ });
      }
      adminSimUpdate({
        serial: nextSim,
        device_serial: serial,
        branch_id: updates.branchId,
        mid: updates.mid || null,
        merchant_name: updates.merchantName || null,
        status: toMerchant ? 'AT_MERCHANT' : 'BRANCH_RESERVE',
        note: `Assigned to ${serial}`,
      }).catch((e) => { if (role === 'ADMIN' || role === 'SUPER_ADMIN') triggerToast(`Unit ${serial} saved, but SIM ${nextSim} was not updated in the SIM register: ${cleanMaterialError(e)}`); });
    } else if (nextSim && leftMerchant) {
      adminSimUpdate({
        serial: nextSim,
        device_serial: null,
        mid: null,
        merchant_name: null,
        status: 'BRANCH_RESERVE',
        note: `Device ${serial} returned to ${stageLabel}`,
      }).catch((e) => { if (role === 'ADMIN' || role === 'SUPER_ADMIN') triggerToast(`Unit ${serial} saved, but SIM ${nextSim} was not updated in the SIM register: ${cleanMaterialError(e)}`); });
    }

    addAuditLog('Serial Cycle Updated', `Updated serial ${serial}: ${STAGE_META[d.stage].short} → ${stageLabel} (Branch Code ${updates.branchId})`);
    setEditingDeviceSerial(null);
    triggerOptimisticSync([serial], `Updated ${serial} -> ${stageLabel} (${branchObj?.name || 'Code ' + updates.branchId})`);
    triggerToast(`Serial ${serial} updated (${stageLabel})`);
  };

  // Dedicated POS Terminal Battery Replacement
  const handleConfirmChangeBattery = (
    serial: string,
    newBatterySerial: string,
    installedDate: string,
    reason: string
  ) => {
    const target = devices.find((d) => d.serial === serial);
    if (!target || !inScope(target)) { triggerToast('This unit is not in your branch.'); return; }
    if (target.type !== 'POS Terminal') { triggerToast('Battery changes apply to POS Terminals only.'); return; }
    if (!newBatterySerial.trim()) { triggerToast('Enter the new battery serial.'); return; }
    const today = installedDate || todayPP();
    const nowTime = stampSecPP();
    const actor =
      role === 'SUPER_ADMIN'
        ? `Super Admin (${authUsername})`
        : role === 'ADMIN'
        ? `Admin HQ (${activeAdminStaff})`
        : `${selectedStaffUser || 'Staff'} (Branch Code ${selectedBranch})`;

    setDevices((prev) =>
      prev.map((d) => {
        if (d.serial !== serial) return d;
        const oldBatt = d.batterySerial || 'none recorded';
        const logEntry = `${nowTime} | Battery Replacement | Installed fresh battery SN ${newBatterySerial} (Replaced: ${oldBatt}) · Reason: ${reason} (Fresh 24-Month Lifespan Activated) — Officer: ${actor}`;
        return {
          ...d,
          batterySerial: newBatterySerial,
          batteryInstalledDate: today,
          history: [logEntry, ...(d.history || [])],
          updatedAt: today,
        };
      })
    );

    addAuditLog(
      'POS Terminal Battery Replaced',
      `Replaced battery for POS Terminal SN ${serial} with fresh battery SN ${newBatterySerial} (Installed Date: ${today}). Reason: ${reason}`
    );

    addNotification(
      `Battery Replaced • ${serial}`,
      `POS Terminal ${serial} battery changed to ${newBatterySerial} by ${actor}. 24-month lifespan reset to fresh standing.`,
      'HEALTH',
      selectedBranch,
      'inventory_pos'
    );

    triggerOptimisticSync([serial], `Battery replaced for ${serial} with SN ${newBatterySerial}`);
    triggerToast(`Battery for POS Terminal ${serial} successfully replaced with SN ${newBatterySerial} (24M reset).`);
    setBatteryModalDevice(null);
  };

  // Bulk Selection & Assignment (e.g. Select 10 assign to Branch Code)
  const handleBulkAssignBranch = (
    serials: string[],
    targetBranchCode: string,
    note?: string,
    skipNotif?: boolean
  ) => {
    const today = todayPP();
    const nowTime = stampSecPP();
    const branchObj = branches.find((b) => b.code === targetBranchCode);
    const actor = operatorLabel || 'HQ';
    if (role === 'BRANCH') { triggerToast('Only HQ can assign units to a branch.'); return; }
    if (!branchObj || targetBranchCode === '100') { triggerToast('Choose a valid branch.'); return; }
    // (22 Oct 2026) only free stock moves: HQ stock or branch reserve, not archived, not allocated to a request
    const wanted = new Set(serials);
    const blocked = devices.filter((d) => wanted.has(d.serial) &&
      (!(d.stage === 'HQ_STOCK' || d.stage === 'BRANCH_RESERVE') || d.archived || d.customFields?.allocatedTo));
    if (blocked.length) {
      triggerToast(`Not assigned: ${blocked.slice(0, 5).map((d) => `${d.serial} (${d.archived ? 'archived' : d.customFields?.allocatedTo ? 'allocated to ' + d.customFields.allocatedTo : STAGE_META[d.stage].short})`).join(', ')}${blocked.length > 5 ? '…' : ''}. Only free HQ stock or branch reserve can be assigned.`);
      return;
    }

    setDevices((prev) =>
      prev.map((d) => {
        if (!wanted.has(d.serial)) return d;
        const nextCycleNum = (d.history || []).length + 1;
        return {
          ...onMove(d, 'BRANCH_RESERVE'),
          branchId: targetBranchCode,
          branchName: branchObj.name,
          staff: '',
          updatedAt: today,
          history: [
            `${nowTime} | Cycle #${nextCycleNum}: Bulk Branch Dispatch | ${
              note ||
              `Bulk assigned (${serials.length} units) to Branch Code ${targetBranchCode} (${
                branchObj?.name || ''
              })`
            } — Officer: ${actor}`,
            ...(d.history || []),
          ],
        };
      })
    );

    addAuditLog(
      'Bulk Branch Assignment',
      `Assigned ${serials.length} serials (${serials.slice(0, 3).join(', ')}${
        serials.length > 3 ? '...' : ''
      }) to Branch Code ${targetBranchCode}`
    );
    if (!skipNotif) {
      addNotification(
        `Assigned from Admin • ${serials.length} Unit(s) to Code ${targetBranchCode}`,
        `${actor} assigned ${serials.length} hardware serial(s) (${serials
          .slice(0, 3)
          .join(', ')}${serials.length > 3 ? '...' : ''}) to Branch Code ${targetBranchCode} (${
          branchObj?.name || ''
        }).`,
        'STOCK',
        targetBranchCode,
        'inventory_pos'
      );
    }
    triggerOptimisticSync(serials, `Transferred ${serials.length} unit(s) to Branch Code ${targetBranchCode}`);
    triggerToast(`Assigned ${serials.length} serials to Branch Code ${targetBranchCode}`);
  };

  // Return Back to Admin HQ Stock (Branch Code 100). (22 Oct 2026) HQ only; a faulty unit stays "Faulty" (held at HQ);
  // a unit at a merchant is first recorded in Merchant History; a lost or allocated unit is not moved.
  const handleReturnToAdminStock = (serials: string[], reason?: string) => {
    if (role === 'BRANCH') { triggerToast('Branch staff send a Return Request instead; HQ approves it.'); return; }
    const today = todayPP();
    const nowTime = stampSecPP();
    const actor = operatorLabel || 'HQ';
    const wanted = new Set(serials);
    const targets = devices.filter((d) => wanted.has(d.serial));
    const skipped = targets.filter((d) => d.stage === 'LOST' || d.customFields?.allocatedTo || (d.stage === 'HQ_STOCK' && d.branchId === '100'));
    const moving = targets.filter((d) => !skipped.includes(d));
    if (!moving.length) { triggerToast('Nothing to return: the units are already in HQ stock, lost or allocated to a request.'); return; }
    const why = reason || 'Returned to HQ stock';
    const records = moving.filter((d) => d.mid || d.merchantName).map((d) => historyRecordFor(d, {
      reason: why, status: 'RETURNED', actor, notes: 'Returned to HQ.' }));
    const movedMap = new Map(moving.map((d) => {
      const to: LifecycleStage = d.stage === 'FAULTY' ? 'FAULTY' : 'HQ_STOCK';
      const next: Device = {
        ...onMove(d, to),
        branchId: '100',
        branchName: 'Head Office',
        staff: '',
        returnedByStaff: d.mid ? actor : d.returnedByStaff,
        returnedDate: d.mid ? today : d.returnedDate,
        deployedDate: d.mid ? '' : d.deployedDate,
        updatedAt: today,
        redeployCount: d.mid ? (d.redeployCount || 0) + 1 : d.redeployCount || 0,
        history: [`${nowTime} | Return to HQ | ${why}${to === 'FAULTY' ? ' (kept as Faulty)' : ''} — Officer: ${actor}`, ...(d.history || [])],
      };
      return [d.serial, next] as const;
    }));
    if (records.length) setHistoricalMerchants((prev) => [...records, ...prev]);
    setDevices((prev) => prev.map((d) => movedMap.get(d.serial) || d));
    const done = [...movedMap.keys()];
    addAuditLog('Return to Admin Stock', `Returned ${done.length} unit(s) (${done.join(', ')}) to HQ${skipped.length ? `; not moved: ${skipped.map((d) => d.serial).join(', ')}` : ''}`);
    triggerOptimisticSync(done, `Returned ${done.length} unit(s) to Admin HQ Stock`);
    triggerToast(`Returned ${done.length} unit(s) to HQ` + (skipped.length ? `; ${skipped.length} not moved (lost, allocated or already in HQ stock)` : ''));
  };

  // Branch Staff Return Request: Submits a formal Stock Return Request to Admin HQ for approval
  const handleRequestReturnToAdminStock = (
    serials: string[],
    reason: string = 'Return to Admin HQ Stock requested by branch'
  ) => {
    if (!serials.length) return;
    const nowTime = stampSecPP();
    const affected = devices.filter((d) => serials.includes(d.serial));
    // (22 Oct 2026) the same rules the server applies when HQ approves the return
    const targetBranchId = affected[0]?.branchId || selectedBranch;
    const pendingReturn = new Set(requisitions.filter((r) => r.type === 'STOCK_RETURN' && r.status === 'PENDING_ADMIN').flatMap((r) => r.returnSerials || []));
    const bad = affected.filter((d) => !inScope(d) || d.branchId !== targetBranchId || d.branchId === '100' ||
      !(d.stage === 'BRANCH_RESERVE' || d.stage === 'CONFIGURING' || d.stage === 'FAULTY') || pendingReturn.has(d.serial));
    if (affected.length !== serials.length || bad.length) {
      triggerToast(`Return not requested: ${bad.map((d) => `${d.serial} (${pendingReturn.has(d.serial) ? 'already waiting for return' : STAGE_META[d.stage].short + ', Branch ' + d.branchId})`).join(', ') || 'unknown serial'}. Only reserve, configuring or faulty units of one branch can be returned.`);
      return;
    }
    const branchObj = branches.find((b) => b.code === targetBranchId || b.id === targetBranchId);
    const posCount = affected.filter((d) => d.type === 'POS Terminal').length;
    const sbCount = affected.filter((d) => d.type === 'Sound Box').length;
    const actor = operatorLabel || 'Branch Staff';

    const newReq: Requisition = {
      reqId: newRecordId('RET'),
      date: nowTime.slice(0, 16),
      branchId: targetBranchId,
      branchName: branchObj?.name || `Branch Code ${targetBranchId}`,
      staff: actor,
      posQty: posCount,
      sbQty: sbCount,
      reason: reason || 'Return device to Admin HQ Stock',
      status: 'PENDING_ADMIN',
      type: 'STOCK_RETURN',
      returnSerials: [...serials],
    };

    setRequisitions((prev) => [newReq, ...prev]);

    // Update devices to record that a return request has been submitted
    setDevices((prev) =>
      prev.map((d) => {
        if (!serials.includes(d.serial)) return d;
        const nextCycleNum = (d.history || []).length + 1;
        return {
          ...d,
          note: `Pending Return Approval (${newReq.reqId}). ${d.note || ''}`.trim(),
          history: [
            `${nowTime} | Cycle #${nextCycleNum}: Stock Return Requested | Submitted ${newReq.reqId} to Admin HQ Stock — Requested by: ${actor}`,
            ...(d.history || []),
          ],
        };
      })
    );

    addAuditLog(
      'Stock Return Request Submitted',
      `Submitted return request ${newReq.reqId} for ${serials.length} unit(s) (${serials.join(', ')}) from Branch Code ${targetBranchId}`
    );

    triggerToast(`Return Request ${newReq.reqId} submitted! Notified Admin HQ & Super Admin`);
  };

  // Return Back to Branch Reserve (BRANCH_RESERVE)
  const handleReturnToBranchReserve = (
    serials: string[],
    targetBranchId?: string,
    reason?: string
  ) => {
    const today = todayPP();
    const nowTime = stampSecPP();
    const actor = operatorLabel || 'Staff';
    const wanted = new Set(serials);
    const targets = devices.filter((d) => wanted.has(d.serial));
    const problems: string[] = [];
    const nextMap = new Map<string, Device>();
    const records: HistoricalMerchantRecord[] = [];
    targets.forEach((d) => {
      // (22 Oct 2026) the unit stays in its own branch unless HQ names another; no default branch is guessed
      const bId = targetBranchId || (d.branchId !== '100' ? d.branchId : '');
      const bObj = branches.find((b) => b.id === bId || b.code === bId);
      if (!inScope(d)) { problems.push(`${d.serial} (another branch)`); return; }
      if (!bObj || bId === '100') { problems.push(`${d.serial} (choose the branch to hold it)`); return; }
      if (!canMove(d.stage, 'BRANCH_RESERVE') || d.customFields?.allocatedTo) { problems.push(`${d.serial} (${d.customFields?.allocatedTo ? 'allocated to ' + d.customFields.allocatedTo : STAGE_META[d.stage].short})`); return; }
      if (role === 'BRANCH' && d.stage === 'HQ_STOCK') { problems.push(`${d.serial} (HQ stock)`); return; }
      const why = reason || `Returned to Branch Code ${bId} reserve`;
      const hadMerchant = !!(d.mid || d.merchantName);
      if (hadMerchant) records.push(historyRecordFor(d, { reason: why, status: 'RETURNED', actor, notes: 'Unit kept in branch reserve.' }));
      nextMap.set(d.serial, {
        ...onMove(d, 'BRANCH_RESERVE'),
        branchId: bId,
        branchName: bObj.name,
        returnedByStaff: hadMerchant ? actor : d.returnedByStaff,
        returnedDate: hadMerchant ? today : d.returnedDate,
        deployedDate: hadMerchant ? '' : d.deployedDate,
        updatedAt: today,
        redeployCount: hadMerchant ? (d.redeployCount || 0) + 1 : d.redeployCount || 0,
        history: [`${nowTime} | Return to Branch Reserve | ${why} — Officer: ${actor}`, ...(d.history || [])],
      });
    });
    if (!nextMap.size) { triggerToast(`Not moved: ${problems.join(', ') || 'no unit selected'}.`); return; }
    if (records.length) setHistoricalMerchants((prev) => [...records, ...prev]);
    setDevices((prev) => prev.map((d) => nextMap.get(d.serial) || d));
    const done = [...nextMap.keys()];
    addAuditLog('Return to Branch Reserve', `Returned ${done.length} unit(s) (${done.join(', ')}) to branch reserve${problems.length ? `; not moved: ${problems.join(', ')}` : ''}`);
    triggerOptimisticSync(done, `Returned ${done.length} unit(s) to Branch Reserve`);
    triggerToast(`Returned ${done.length} unit(s) to branch reserve` + (problems.length ? `; not moved: ${problems.join(', ')}` : ''));
  };

  // Universal Single Device Stock Return (to HQ Stock or Branch Reserve)
  const handleReturnSingleDeviceStock = (
    serial: string,
    destination: 'HQ_STOCK' | 'BRANCH_RESERVE',
    branchId?: string,
    reason?: string
  ) => {
    if (destination === 'HQ_STOCK') {
      handleReturnToAdminStock([serial], reason);
    } else {
      handleReturnToBranchReserve([serial], branchId, reason);
    }
  };

  // Terminate Merchant & Return All Assigned Devices. (22 Oct 2026) A working unit goes to its branch reserve or (HQ
  // only) to HQ stock; each unit is recorded once in Merchant History with its real details.
  const handleTerminateMerchant = (
    mid: string,
    destination: 'HQ_STOCK' | 'BRANCH_RESERVE',
    reason: string = 'Returned by Merchant',
    notes?: string,
    targetBranchId?: string,
    returnedByStaff?: string
  ) => {
    const today = todayPP();
    const nowTime = stampSecPP();
    const actor = returnedByStaff?.trim() || operatorLabel || 'Staff';
    const affected = devices.filter((d) => d.mid === mid && inScope(d));
    if (!affected.length) { triggerToast('No unit of this merchant is in your branch.'); return; }
    if (destination === 'HQ_STOCK' && role === 'BRANCH') { triggerToast('Branch staff return units to the branch reserve; HQ approves a return to HQ.'); return; }
    const merchantName = affected[0].merchantName || mid;
    const toHq = destination === 'HQ_STOCK';
    const fallbackBranchId = affected[0].branchId !== '100' ? affected[0].branchId : (branches.find((b) => (b.code || b.id) !== '100')?.code || '101');
    const bId = toHq ? '100' : (targetBranchId || fallbackBranchId);
    const bObj = branches.find((b) => b.id === bId || b.code === bId);
    const destLabel = toHq ? 'HQ Central Stock (Code 100)' : `Branch Reserve (${bObj?.name || 'Branch Code ' + bId})`;

    const records = affected.map((d) => historyRecordFor(d, {
      reason,
      status: 'RETURNED',
      actor,
      notes: notes || `Unit returned to ${destLabel} by ${actor}.`,
    }));

    const nextMap = new Map(affected.map((d) => {
      const devBId = toHq ? '100' : (targetBranchId || (d.branchId !== '100' ? d.branchId : fallbackBranchId));
      const devBObj = branches.find((b) => b.id === devBId || b.code === devBId);
      const to: LifecycleStage = toHq ? 'HQ_STOCK' : 'BRANCH_RESERVE';
      const isBranchChanged = !toHq && devBId !== d.branchId;
      const next: Device = {
        ...onMove(d, to),
        branchId: devBId,
        branchName: toHq ? 'Head Office' : devBObj?.name || d.branchName,
        staff: toHq ? '' : (isBranchChanged ? '' : d.staff),
        returnedByStaff: actor,
        returnedDate: today,
        returnReason: reason,
        deployedDate: '',
        redeployCount: (d.redeployCount || 0) + 1,
        updatedAt: today,
        note: `Returned to ${destLabel} (${reason}) by ${actor}`,
        history: [
          `${nowTime} | Hardware Return | Returned from ${d.merchantName || 'merchant'} to ${destLabel}${isBranchChanged ? ` (transferred from Branch ${d.branchId})` : ''} — Reason: ${reason} — Officer: ${actor}`,
          ...(d.history || [])
        ],
      };
      return [d.serial, next] as const;
    }));

    setDevices((prev) => prev.map((d) => nextMap.get(d.serial) || d));
    setHistoricalMerchants((prev) => [...records, ...prev]);
    addAuditLog('Hardware Returned', `Returned ${affected.length} unit(s) from merchant ${merchantName} (${mid}) to ${destLabel} by ${actor}`);
    triggerToast(`Returned ${affected.length} unit(s) from ${merchantName} to ${destLabel} by ${actor}.`);
  };

  // Remove from Dashboard (Archive) & Restore
  const handleRemoveFromDashboard = (serials: string[], reason?: string) => {
    if (role === 'BRANCH') { triggerToast('Only HQ can archive units.'); return; }
    const today = todayPP();
    const nowTime = stampSecPP();
    const actor = operatorLabel || 'HQ';

    setDevices((prev) =>
      prev.map((d) => {
        if (!serials.includes(d.serial)) return d;
        const nextCycleNum = (d.history || []).length + 1;
        return {
          ...d,
          archived: true,
          updatedAt: today,
          history: [
            `${nowTime} | Cycle #${nextCycleNum}: Removed from Dashboard | ${
              reason || 'Archived from active dashboard view'
            } — Officer: ${actor}`,
            ...(d.history || []),
          ],
        };
      })
    );

    addAuditLog(
      'Removed from Dashboard',
      `Removed ${serials.length} serial(s) (${serials.join(', ')}) from active dashboard view`
    );
    triggerToast(`Removed ${serials.length} unit(s) from active dashboard`);
  };

  // Admin & Super Admin: remove units for good
  const handleDeletePermanently = (serials: string[]) => {
    const isAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';
    if (!isAdmin) {
      triggerToast('Only administrators can delete units permanently.');
      return;
    }
    const gone = new Set(serials);
    const names = serials.slice(0, 20).join(', ') + (serials.length > 20 ? '…' : '');
    const finish = () => {
      clearInventoryCache();
      setDevices((prev) => {
        return prev.filter((d) => !gone.has(d.serial));          // (the saved copy follows through the effect on `devices`)
      });
      serials.forEach((sn) => {
        syncedDevices.current.delete(sn);
      });
      setServerDeviceTotal((prev) => (typeof prev === 'number' ? Math.max(0, prev - serials.length) : null));
      const effectiveBranch = branchFilter !== 'ALL' ? branchFilter : undefined;
      fetchDeviceStageCountsFromSupabase(effectiveBranch).then((summary) => {
        if (summary) {
          setServerStageSummary(summary);
          try { localStorage.setItem(STORAGE_KEY_STAGE_SUMMARY, JSON.stringify(summary)); } catch {}
          setServerDeviceTotal(summary.all + summary.archived);
        }
      });
      addAuditLog('Units Deleted Permanently', `Deleted ${serials.length} serial(s): ${names}`);
      triggerToast(`Deleted ${serials.length} unit(s) permanently`);
    };
    if (isSupabaseConfigured) {
      deleteDevicesOnServer(serials).then((err) => { if (err) triggerToast(`Not deleted: ${err}`); else finish(); });
      return;
    }
    finish();
  };

  const handleRestoreToDashboard = (serials: string[]) => {
    if (role === 'BRANCH') { triggerToast('Only HQ can restore archived units.'); return; }
    clearInventoryCache();
    const today = todayPP();
    const nowTime = stampSecPP();
    setDevices((prev) =>
      prev.map((d) => {
        if (!serials.includes(d.serial)) return d;
        const nextCycleNum = (d.history || []).length + 1;
        return {
          ...d,
          archived: false,
          updatedAt: today,
          history: [
            `${nowTime} | Cycle #${nextCycleNum}: Restored to Dashboard | Restored serial back to active dashboard inventory`,
            ...(d.history || []),
          ],
        };
      })
    );
    addAuditLog(
      'Restored to Dashboard',
      `Restored ${serials.length} serial(s) (${serials.join(', ')}) back to active dashboard`
    );
    triggerToast(`Restored ${serials.length} serial(s) to active dashboard`);
  };

  const reloadStaffAccounts = useCallback(async () => {
    try {
      const staffList = await loadStaff({ maxAgeMs: 0 });
      if (staffList && staffList.length > 0) {
        setBranches((prev) => {
          const bn = new Map(prev.map((b) => [b.id, b.name]));
          const nextUsers = staffList.map((a: StaffAccount) => staffToUser(a, bn.get(a.branchId)));
          setUsers(nextUsers);

          const byBranch = new Map<string, string[]>();
          for (const u of nextUsers) {
            if (u.status === 'Suspended' || !isUserInPhnomPenh(u)) continue;
            const bId = String(u.branchId).trim();
            const displayName = u.name.trim();
            if (!byBranch.has(bId)) byBranch.set(bId, []);
            const list = byBranch.get(bId)!;
            if (!list.includes(displayName)) list.push(displayName);
          }

          // (29 Oct 2026) devices are not rewritten to the directory spelling here (it saved them in a loop): see reloadFromServerOnce

          return prev.map((b) => {
            const sList = byBranch.get(String(b.code).trim()) || byBranch.get(String(b.id).trim()) || [];
            return {
              ...b,
              staff: sList,
            };
          });
        });
      }
    } catch (err) {
      console.error('Error reloading staff accounts:', err);
    }
  }, []);

  const handleBulkAssignStaff = useCallback((serials: string[], staffName: string) => {
    if (!serials.length || !staffName.trim()) return;
    const cleanStaff = staffName.trim();
    const today = todayPP();

    for (const sn of serials) {
      const dev = devices.find((d) => d.serial === sn);
      if (dev) {
        handleSaveWorkflow(sn, {
          stage: dev.stage,
          branchId: dev.branchId,
          staff: cleanStaff,
          merchantName: dev.merchantName || '',
          mid: dev.mid || '',
          tid: dev.tid || '',
          note: `Assigned configure officer to ${cleanStaff}`,
          deployedDate: dev.deployedDate || today,
        });
      }
    }
    triggerToast(`Assigned ${serials.length} unit(s) to ${cleanStaff}`);
  }, [devices, handleSaveWorkflow, triggerToast]);

  // (3 Dec 2026) Telegram handles live on Merchant Visit staff (Staff Directory -> Merchant Visit Staff); a handle still
  // saved on a portal account is used only when the staff member has none there. Built when a push is sent.
  const buildStaffTelegramMap = useCallback(() => {
    const map = new Map<string, string>();
    (getCachedMvStaff()?.staff || []).forEach((m) => {
      if (!m.telegram) return;
      map.set(m.staffId.toLowerCase().trim(), m.telegram);
      if (m.name) map.set(m.name.toLowerCase().trim(), m.telegram);
    });
    users.forEach((u) => {
      if (u.telegramUsername) {
        const clean = u.telegramUsername.trim().replace(/^@/, '');
        if (clean) {
          const own = map.get(u.empId.toLowerCase().trim());
          const tg = own || clean;
          if (!map.has(u.name.toLowerCase().trim())) map.set(u.name.toLowerCase().trim(), tg);
          if (!own) map.set(u.empId.toLowerCase().trim(), tg);
          if (u.label && !map.has(u.label.toLowerCase().trim())) map.set(u.label.toLowerCase().trim(), tg);
        }
      }
    });
    const aliases = getStaffAliases();
    for (const [alias, canonical] of Object.entries(aliases)) {
      const canonicalTg = map.get(canonical.toLowerCase().trim());
      if (canonicalTg && !map.has(alias.toLowerCase().trim())) {
        map.set(alias.toLowerCase().trim(), canonicalTg);
      }
    }
    return map;
  }, [users]);

  // Notify Handling Staff & Telegram Group when devices Under Configuring are ready for App Push (#11)
  // Supports single or batch selection, with consolidated Total CSV file per staff (e.g. 10 merchants for Khon Rithy in 1 file)
  const handleNotifyConfigReady = async (
    serialOrSerials: string | string[],
    options?: {
      forceCsvFile?: boolean;
      combineAllStaffCsv?: boolean;
      targetStaffName?: string;
      targetStaffTelegram?: string;
      pushTrackingId?: string;
    }
  ) => {
    const list = Array.isArray(serialOrSerials) ? serialOrSerials : [serialOrSerials];
    if (list.length === 0) return;

    // Immediately mark serials as pushed (removes them from sidebar badge count)
    list.forEach((sn) => inFlightPushSerials.current.add(sn));
    markConfiguringSerialsPushed(list);
    await fetchMvStaff().catch(() => undefined);   // Telegram handles (a copy younger than 2 minutes is reused)
    const staffTelegramMap = buildStaffTelegramMap();

    const operator = operatorLabel || profile?.name || 'System Admin';
    const nowTime = stampSecPP();

    // 1. Resolve or generate unique Push Tracking ID (e.g. PUSH-261025-4819)
    let pushId = options?.pushTrackingId || '';
    if (!pushId) {
      try {
        const rawTracking = localStorage.getItem(STORAGE_KEY_PUSH_TRACKING);
        if (rawTracking) {
          const trackingMap = JSON.parse(rawTracking);
          for (const sn of list) {
            if (trackingMap[sn]?.pushId) {
              pushId = trackingMap[sn].pushId;
              break;
            }
          }
        }
      } catch (e) {
        // ignore
      }
    }
    if (!pushId) {
      pushId = generatePushTrackingId();
    }

    // 2. Persist push tracking metadata in localStorage so it persists across reloads
    try {
      const rawTracking = localStorage.getItem(STORAGE_KEY_PUSH_TRACKING);
      const trackingMap: Record<string, { pushId: string; pushTime: string; pushedBy: string }> = rawTracking ? JSON.parse(rawTracking) : {};
      list.forEach((sn) => {
        trackingMap[sn] = { pushId, pushTime: nowTime, pushedBy: operator };
      });
      localStorage.setItem(STORAGE_KEY_PUSH_TRACKING, JSON.stringify(trackingMap));
    } catch (e) {
      // ignore
    }

    // 3. Update in-memory devices state with push tracking metadata and history event
    const updatedDevices: Device[] = [];
    setDevices((prev) =>
      prev.map((d) => {
        if (!list.includes(d.serial)) return d;
        const cf = {
          ...(d.customFields || {}),
          pushTrackingId: pushId,
          pushDate: nowTime,
          pushedBy: operator,
        };
        const updated: Device = {
          ...d,
          pushTrackingId: pushId,
          pushDate: nowTime,
          pushedBy: operator,
          customFields: cf,
          history: [
            `${nowTime} | App Push Notified | Push ID: ${pushId} — Officer: ${operator}`,
            ...(d.history || []),
          ],
        };
        if (isSupabaseConfigured) {
          // Mark as server-handled so the generic watcher does not race with saveDevicePushStatusToSupabase
          serverCopies.current.add(updated);
          syncedDevices.current.set(d.serial, updated);
        }
        updatedDevices.push(updated);
        return updated;
      })
    );

    // Persist directly to Supabase using latest server row_version so push status is 100% consistent across all PCs/Laptops
    if (isSupabaseConfigured) {
      void saveDevicePushStatusToSupabase(list, pushId, nowTime, operator)
        .then((savedRows) => {
          if (savedRows.length > 0) {
            const bySn = new Map(savedRows.map((r) => [r.serial, r]));
            savedRows.forEach((r) => {
              serverCopies.current.add(r);
              syncedDevices.current.set(r.serial, r);
            });
            setDevices((prev) => prev.map((d) => bySn.get(d.serial) || d));
          }
        })
        .finally(() => {
          list.forEach((sn) => inFlightPushSerials.current.delete(sn));
        });
    } else {
      list.forEach((sn) => inFlightPushSerials.current.delete(sn));
    }

    const targets = devices.filter((d) => list.includes(d.serial));
    if (targets.length === 0) return;

    // 4. Trigger optimistic sync and row pulse across all connected devices
    triggerOptimisticSync(list, `Dispatched App Push alert for ${list.length} device(s) [${pushId}]`, updatedDevices);

    // If targets.length === 1 and NOT forcing CSV file, send single-unit alert
    if (targets.length === 1 && !options?.forceCsvFile) {
      const dev = targets[0];
      const staffTarget = dev.staff || dev.installedByStaff || options?.targetStaffName || 'Assigned Branch Staff';
      const bName = dev.branchName || `Branch ${dev.branchId}`;
      const mName = dev.merchantName || 'Merchant Profile';

      addNotification(
        `Open Device for App Push • ${dev.serial}`,
        `Assigned By: ${operator}. Configure By: ${staffTarget}. Push Tracking ID: ${pushId}. Please power ON and open ${dev.type} (${mName}) to wait for app push.`,
        'REQUEST',
        dev.branchId,
        dev.type === 'Sound Box' ? 'inventory_sb' : 'inventory_pos'
      );

      const singleStaffTg =
        dev.staffTelegram ||
        options?.targetStaffTelegram ||
        staffTelegramMap.get((dev.staff || dev.installedByStaff || '').toLowerCase().trim()) ||
        staffTelegramMap.get((dev.staff || '').toLowerCase().trim());

      const res = await sendDeviceConfigTelegramAlert({
        serial: dev.serial,
        deviceType: dev.type,
        model: dev.model,
        mid: dev.mid || '—',
        tid: dev.tid || '—',
        merchantName: mName,
        branchId: dev.branchId,
        branchName: bName,
        staffName: staffTarget,
        staffTelegram: singleStaffTg,
        adminOperator: operator,
        pushId,
        regionalGroups: appSettings.telegramRegionalGroups,
        branches: branches,
      });

      addAuditLog(
        'App Push Notification Sent',
        `Assigned by ${operator}. Push ID: ${pushId}. Configure by staff (${staffTarget}): alert sent for ${dev.type} ${dev.serial} (${mName})`
      );

      triggerToast(
        res.ok
          ? `[${pushId}] Notification sent to ${staffTarget} & Telegram (${res.groupName || 'Group'}): Open ${dev.serial} to wait for app push!`
          : `[${pushId}] In-app alert recorded for SN ${dev.serial}. (Telegram: ${res.error || 'Check settings'})`
      );
    } else {
      const isCombineAllStaff = options?.combineAllStaffCsv === true;

      if (isCombineAllStaff) {
        // Master Total CSV notification: All staff included together in one single file & message
        const sampleB = targets[0]?.branchId || '100';
        addNotification(
          `Batch App Push Ready (${targets.length} Units - All Staff Master File) [${pushId}]`,
          `Assigned By: ${operator}. Batch Tracking ID: ${pushId}. 1 combined master CSV file covering ${targets.length} device(s) across all staff to wait for app push.`,
          'REQUEST',
          sampleB,
          'inventory'
        );

        const res = await sendBatchDeviceConfigTelegramAlert({
          devices: targets.map((d) => {
            const sName = d.staff || d.installedByStaff || options?.targetStaffName || '';
            const tg =
              d.staffTelegram ||
              staffTelegramMap.get(sName.toLowerCase().trim()) ||
              staffTelegramMap.get((d.staff || '').toLowerCase().trim());
            return {
              serial: d.serial,
              type: d.type,
              deviceType: d.type,
              model: d.model,
              mid: d.mid,
              tid: d.tid,
              merchantName: d.merchantName,
              branchId: d.branchId,
              branchName: d.branchName,
              staff: sName,
              staffName: sName,
              staffTelegram: tg,
              pushId,
            };
          }),
          pushId,
          adminOperator: operator,
          actor: operator,
          regionalGroups: appSettings.telegramRegionalGroups,
          branches: branches,
          groupByStaff: false,
          targetStaffName: options?.targetStaffName,
          targetStaffTelegram: options?.targetStaffTelegram,
        });

        addAuditLog(
          'Bulk App Push Total CSV (All Staff Master) Notification Sent',
          `Assigned by ${operator}. Batch Push ID: ${pushId}. Dispatched 1 combined master CSV file for all staff with ${targets.length} unit(s) to Telegram.`
        );

        triggerToast(
          res.ok
            ? `[${pushId}] Sent 1 Combined CSV file for all staff (${targets.length} units) to Telegram!`
            : `[${pushId}] Sent in-app batch alert for ${targets.length} units. (Telegram: ${res.error || 'Check settings'})`
        );
      } else {
        // Consolidated Total CSV notification (1 file per assigned staff containing all their merchants)
        const byStaff = new Map<string, typeof targets>();
        for (const dev of targets) {
          const staffKey = dev.staff || dev.installedByStaff || options?.targetStaffName || 'Assigned Branch Staff';
          if (!byStaff.has(staffKey)) byStaff.set(staffKey, []);
          byStaff.get(staffKey)!.push(dev);
        }

        // Add in-app notification per staff group/branch
        for (const [staffKey, groupDevs] of byStaff.entries()) {
          const sampleB = groupDevs[0]?.branchId || '100';
          addNotification(
            `Batch App Push Ready (${groupDevs.length} Units) [${pushId}]`,
            `Assigned By: ${operator}. Configure By: ${staffKey}. Batch Tracking ID: ${pushId}. Please power ON and open ${groupDevs.length} assigned device(s) to wait for app push.`,
            'REQUEST',
            sampleB,
            'inventory'
          );
        }

        const res = await sendBatchDeviceConfigTelegramAlert({
          devices: targets.map((d) => {
            const sName = d.staff || d.installedByStaff || options?.targetStaffName || '';
            const tg =
              d.staffTelegram ||
              (options?.targetStaffName && sName.toLowerCase().trim() === options.targetStaffName.toLowerCase().trim()
                ? options.targetStaffTelegram
                : undefined) ||
              staffTelegramMap.get(sName.toLowerCase().trim()) ||
              staffTelegramMap.get((d.staff || '').toLowerCase().trim());
            return {
              serial: d.serial,
              type: d.type,
              deviceType: d.type,
              model: d.model,
              mid: d.mid,
              tid: d.tid,
              merchantName: d.merchantName,
              branchId: d.branchId,
              branchName: d.branchName,
              staff: sName,
              staffName: sName,
              staffTelegram: tg,
              pushId,
            };
          }),
          pushId,
          adminOperator: operator,
          actor: operator,
          regionalGroups: appSettings.telegramRegionalGroups,
          branches: branches,
          groupByStaff: true,
          targetStaffName: options?.targetStaffName,
          targetStaffTelegram: options?.targetStaffTelegram,
        });

        addAuditLog(
          'Bulk App Push Total CSV Notification Sent',
          `Assigned by ${operator}. Batch Push ID: ${pushId}. Dispatched Total CSV alert for ${targets.length} unit(s) across ${byStaff.size} staff member(s) and ${res.groupsSent} Telegram regional destination(s).`
        );

        triggerToast(
          res.ok
            ? `[${pushId}] Sent Total CSV alert for ${targets.length} unit(s) (${byStaff.size} staff member(s)) across ${res.groupsSent} Telegram destination(s)!`
            : `[${pushId}] Sent in-app batch alert for ${targets.length} units. (Telegram: ${res.error || 'Check settings'})`
        );
      }
    }
  };

  // Super Admin & Admin: Edit / Rename Device Serial Number if uploaded wrong (#28)
  const handleRenameSerial = async (oldSerial: string, newSerial: string): Promise<string> => {
    if (role === 'BRANCH') {
      const msg = 'Only Admin and Super Admin can edit device serial numbers.';
      triggerToast(msg);
      return msg;
    }
    const cleanOld = oldSerial.trim().toUpperCase();
    const cleanNew = newSerial.trim().toUpperCase();
    if (!cleanNew || cleanOld === cleanNew) return 'Invalid serial number.';
    if (devices.some((d) => d.serial.toUpperCase() === cleanNew)) {
      const msg = `Serial ${cleanNew} already exists in inventory.`;
      triggerToast(msg);
      return msg;
    }
    if (isSupabaseConfigured) {
      const err = await renameDeviceSerialOnServer(cleanOld, cleanNew);
      if (err) {
        triggerToast(`Could not rename serial: ${err}`);
        return err;
      }
    }
    const nowTime = stampSecPP();
    const today = todayPP();
    setDevices((prev) =>
      prev.map((d) =>
        d.serial.toUpperCase() === cleanOld
          ? {
              ...d,
              serial: cleanNew,
              updatedAt: today,
              history: [
                `${nowTime} | Serial Corrected | Renamed serial ${cleanOld} → ${cleanNew} — Officer: ${operatorLabel || 'Admin'}`,
                ...(d.history || []),
              ],
            }
          : d
      )
    );
    setEditingDeviceSerial(cleanNew);
    addAuditLog('Serial Number Corrected', `Corrected device serial ${cleanOld} → ${cleanNew}`);
    triggerToast(`Serial number updated: ${cleanOld} → ${cleanNew}`);
    return '';
  };

  // Merchant Deployment 360 View: Record Broken Device Replacement & Update Front Table Serial (#23)
  const handleReplaceMerchantDevice = (
    oldSerial: string,
    newSerial: string,
    replacedByStaff: string,
    reason: string
  ) => {
    const oldDev = devices.find((d) => d.serial.toUpperCase() === oldSerial.trim().toUpperCase());
    const newDev = devices.find((d) => d.serial.toUpperCase() === newSerial.trim().toUpperCase());
    if (!oldDev || !newDev) {
      triggerToast('Select both the current broken device and the replacement serial.');
      return;
    }
    const today = todayPP();
    const nowTime = stampSecPP();
    const staffActor = replacedByStaff.trim() || operatorLabel || 'Field Staff';
    const why = reason.trim() || 'Broken hardware replaced at merchant';
    const histRec = historyRecordFor(oldDev, {
      reason: `Device Replaced by ${newDev.serial}: ${why}`,
      status: 'RETURNED',
      actor: staffActor,
      notes: `Replaced broken serial ${oldDev.serial} with ${newDev.serial} by ${staffActor}.`,
    });
    const updatedOld: Device = {
      ...onMove(oldDev, 'FAULTY'),
      returnedByStaff: staffActor,
      returnedDate: today,
      returnReason: `Replaced by ${newDev.serial} (${why})`,
      deployedDate: '',
      redeployCount: (oldDev.redeployCount || 0) + 1,
      updatedAt: today,
      note: `Broken / Replaced by ${newDev.serial} (${why}) — Staff: ${staffActor}`,
      history: [
        `${nowTime} | Device Replacement (Out) | Broken unit replaced by ${newDev.serial} for ${oldDev.merchantName} (${oldDev.mid}) · Reason: ${why} — Staff: ${staffActor}`,
        ...(oldDev.history || []),
      ],
    };
    const updatedNew: Device = {
      ...onMove(newDev, 'COMPLETE'),
      branchId: oldDev.branchId,
      branchName: oldDev.branchName,
      staff: staffActor,
      mid: oldDev.mid,
      tid: oldDev.tid,
      merchantName: oldDev.merchantName,
      merchantPhone: oldDev.merchantPhone,
      address: oldDev.address,
      location: oldDev.location,
      deployedDate: today,
      installedByStaff: oldDev.installedByStaff || staffActor,
      replacedByStaff: staffActor,
      replacedFromSerial: oldDev.serial,
      replacedPrevSerial: oldDev.serial,
      replacementDate: today,
      replacedDate: today,
      updatedAt: today,
      note: `Replacement for broken SN ${oldDev.serial} (${why}) — Replaced by: ${staffActor}`,
      history: [
        `${nowTime} | Device Replacement (Live) | Swapped in to replace broken SN ${oldDev.serial} at ${oldDev.merchantName} (MID ${oldDev.mid}) · Reason: ${why} — Staff: ${staffActor}`,
        ...(newDev.history || []),
      ],
    };
    setDevices((prev) =>
      prev.map((d) => {
        if (d.serial === oldDev.serial) return updatedOld;
        if (d.serial === newDev.serial) return updatedNew;
        return d;
      })
    );
    setHistoricalMerchants((prev) => [histRec, ...prev]);
    addAuditLog(
      'Merchant Device Replacement',
      `Replaced broken ${oldDev.serial} with ${newDev.serial} for ${oldDev.merchantName} (MID ${oldDev.mid}) — Staff: ${staffActor}`
    );
    triggerOptimisticSync([oldDev.serial, newDev.serial], `Replaced ${oldDev.serial} -> ${newDev.serial}`);
    triggerToast(`Device replaced! Front table updated to new serial ${newDev.serial} (Replaced by ${staffActor}).`);
  };

  // Batch Stock Upload Handler (from classic BatchUploadModal). Supports both:
  // 1. Reallocating available HQ Stock to Branch Reserve under assigned receiving staff.
  // 2. Registering brand new serials into inventory.
  // (22 Nov 2026) All or nothing: the whole file goes to the server in one step (commitStockBatch), which checks every row
  // again and saves every row, or none and returns the problems by row. The list and the "Registered" message change only
  // after the server has saved; the change watcher does not save these units a second time.
  const handleCommitBatch = async (
    newBatchItems: Partial<Device>[],
    onProgress?: (sent: number, total: number) => void
  ): Promise<BatchCommitResult> => {
    if (role === 'BRANCH') { triggerToast('Only HQ can register or allocate stock.'); return { ok: false, message: 'Only HQ can register or allocate stock.' }; }
    const today = todayPP();
    const nowTime = stampSecPP();
    const existingMap = new Map(devices.map((d) => [d.serial.toUpperCase(), d]));
    const seen = new Set<string>();
    const problems: StockBatchRowError[] = [];
    const created: Device[] = [];
    const updated: Device[] = [];
    const ordered: { op: 'create' | 'move'; device: Device }[] = [];
    let reserveMoved = 0;

    newBatchItems.forEach((item, idx) => {
      const pos = idx + 1;
      const sn = String(item.serial || '').trim().toUpperCase();
      if (!sn) { problems.push({ row: pos, column: 'Serial_SN', message: 'Row without a serial.' }); return; }
      if (seen.has(sn)) { problems.push({ row: pos, column: 'Serial_SN', message: `Serial "${sn}" is twice in the file.` }); return; }
      seen.add(sn);

      const bCode = item.branchId || '100';
      const branchObj = branches.find((b) => b.code === bCode || b.id === bCode);
      if (!branchObj && bCode !== '100') { problems.push({ row: pos, column: 'Branch_Code', message: `Branch code "${bCode}" does not exist.` }); return; }

      const existingDev = existingMap.get(sn);
      if (existingDev) {
        if (existingDev.stage === 'HQ_STOCK') {
          // Reallocate available HQ Stock to Branch Reserve!
          const stg: LifecycleStage = item.stage || (bCode !== '100' ? 'BRANCH_RESERVE' : 'HQ_STOCK');
          const nextCycleNum = (existingDev.history || []).length + 1;
          const nextDev: Device = {
            ...existingDev,
            ...onMove(existingDev, stg),
            branchId: stg === 'HQ_STOCK' ? '100' : bCode,
            branchName: stg === 'HQ_STOCK' ? 'Head Office' : branchObj!.name,
            staff: item.staff || existingDev.staff,
            model: item.model || existingDev.model,
            batterySerial: item.batterySerial || existingDev.batterySerial,
            type: item.type || existingDev.type,
            updatedAt: today,
            history: [
              `${nowTime} | Cycle #${nextCycleNum}: Branch Allocation | Assigned from HQ Stock to Branch Code ${bCode} (${branchObj?.name || ''}) Reserve — Received by Staff: ${item.staff || operatorLabel || 'Branch Custodian'}`,
              ...(existingDev.history || []),
            ],
          };
          updated.push(nextDev);
          ordered.push({ op: 'move', device: nextDev });
          return;
        } else if (existingDev.stage === 'BRANCH_RESERVE' && item.stage === 'CONFIGURING') {
          // (3 Dec 2026) A unit already in Branch Reserve moves on to Under Configuring for the merchant in the file.
          if (!(item.merchantName || '').trim() || !(item.mid || '').trim()) {
            problems.push({ row: pos, column: 'MID', message: `Serial "${sn}" needs the Merchant_Name and MID to move to Under Configuring.` });
            return;
          }
          const nextCycleNum = (existingDev.history || []).length + 1;
          const mid = (item.mid || '').trim();
          const nextDev: Device = {
            ...existingDev,
            ...onMove(existingDev, 'CONFIGURING'),
            branchId: bCode === '100' ? existingDev.branchId : bCode,
            branchName: bCode === '100' ? existingDev.branchName : (branchObj?.name || existingDev.branchName),
            staff: item.staff || existingDev.staff,
            model: item.model || existingDev.model,
            batterySerial: item.batterySerial || existingDev.batterySerial,
            type: item.type || existingDev.type,
            merchantName: (item.merchantName || '').trim(),
            mid,
            tid: item.tid || tidFromMid(mid),
            location: item.location || existingDev.location,
            updatedAt: today,
            history: [
              `${nowTime} | Cycle #${nextCycleNum}: Under Configuring | Moved from Branch Reserve (${existingDev.branchName}) to Under Configuring for ${(item.merchantName || '').trim()} (MID ${mid}) by batch upload — Staff: ${item.staff || existingDev.staff || operatorLabel || 'HQ'}`,
              ...(existingDev.history || []),
            ],
          };
          updated.push(nextDev);
          reserveMoved += 1;
          ordered.push({ op: 'move', device: nextDev });
          return;
        } else {
          problems.push({ row: pos, column: 'Serial_SN', message: `Serial "${sn}" is already in ${STAGE_META[existingDev.stage]?.short || existingDev.stage}.` });
          return;
        }
      }

      // Brand New Serial Intake
      const hasMerchantInfo = Boolean((item.mid && item.mid.trim()) || (item.merchantName && item.merchantName.trim()));
      const rawStage: LifecycleStage = item.stage || (bCode !== '100' ? 'BRANCH_RESERVE' : 'HQ_STOCK');
      const stg: LifecycleStage = (rawStage === 'HQ_STOCK' || rawStage === 'BRANCH_RESERVE') && hasMerchantInfo ? 'CONFIGURING' : rawStage;
      const newDev: Device = {
        serial: sn,
        batterySerial: item.batterySerial || '',
        batteryInstalledDate: item.batteryInstalledDate || '',
        type: item.type || 'POS Terminal',
        model: item.model || '',
        stockInDate: item.stockInDate || today,
        branchId: stg === 'HQ_STOCK' ? '100' : bCode,
        branchName: stg === 'HQ_STOCK' ? 'Head Office' : branchObj!.name,
        staff: item.staff || '',
        stage: stg,
        ...statusOf(stg),
        mid: (stg === 'CONFIGURING' || stg === 'COMPLETE') ? (item.mid || '') : '',
        tid: (stg === 'CONFIGURING' || stg === 'COMPLETE') ? (item.tid || (item.mid ? tidFromMid(item.mid) : '')) : '',
        merchantName: (stg === 'CONFIGURING' || stg === 'COMPLETE') ? (item.merchantName || '') : '',
        merchantPhone: '',
        location: item.location || '',
        address: '',
        deployedDate: '',
        returnReason: '',
        redeployCount: 0,
        hoursInStage: 0,
        updatedAt: today,
        note: item.note || '',
        history: [`${nowTime} | Stock Intake | Registered into ${stg === 'HQ_STOCK' ? 'HQ stock' : 'Branch Code ' + bCode + ' reserve'} — Received by Staff: ${item.staff || operatorLabel || 'HQ'}`],
        archived: false,
      };
      created.push(newDev);
      ordered.push({ op: 'create', device: newDev });
    });

    if (problems.length) return { ok: false, errors: problems, errorCount: problems.length };
    if (!ordered.length) return { ok: false, message: 'Nothing to upload.' };

    const res = await commitStockBatch(ordered, onProgress);
    if (!res.ok) {
      if (res.error) addAuditLog('Batch Stock Operation Failed', `Not saved: ${res.error}`);
      return { ok: false, message: res.error, errors: res.errors, errorCount: res.errorCount };
    }

    // saved: show the server's copies (with their versions) without sending them again
    const versions = res.versions || new Map<string, number>();
    const adopt = (d: Device): Device => {
      const v = versions.get(d.serial);
      const saved = v !== undefined ? { ...d, rowVersion: v } : d;
      serverCopies.current.add(saved);
      syncedDevices.current.set(saved.serial, saved);
      return saved;
    };
    const savedCreated = created.map(adopt);
    const updatedMap = new Map(updated.map((u) => [u.serial, adopt(u)]));
    setDevices((prev) => [...savedCreated, ...(updatedMap.size ? prev.map((d) => updatedMap.get(d.serial) || d) : prev)]);

    const summaryParts: string[] = [];
    if (updated.length - reserveMoved > 0) summaryParts.push(`Allocated ${updated.length - reserveMoved} unit(s) from HQ Stock to Branch Reserve`);
    if (reserveMoved > 0) summaryParts.push(`Moved ${reserveMoved} unit(s) from Branch Reserve to Under Configuring`);
    if (created.length > 0) summaryParts.push(`Registered ${created.length} new serial(s)`);
    addAuditLog('Batch Stock Operation', summaryParts.join('; '));
    triggerToast(`Saved: ${summaryParts.join(' · ')}.`);
    return { ok: true };
  };

  // Every Request Must Alert Notification (from classic RequestStockModal)
  const handleSubmitStockRequest = (reqData: {
    branchId: string;
    staff: string;
    posQty: number;
    sbQty: number;
    reason: string;
    materials?: Record<string, number>;
  }) => {
    const nowStr = stampPP();
    const materials = Object.fromEntries(Object.entries(reqData.materials || {}).filter(([, n]) => Number(n) > 0).map(([k, n]) => [k, Math.floor(Number(n))]));
    const matText = Object.entries(materials).map(([k, n]) => `${n}x ${k.replace(/_/g, ' ')}`).join(', ');
    // (22 Oct 2026) a branch account always requests for its own branch, in its own name
    const branchId = role === 'BRANCH' ? selectedBranch : reqData.branchId;
    const branchObj = branches.find((b) => b.code === branchId);
    const posQty = Math.max(0, Math.floor(Number(reqData.posQty) || 0));
    const sbQty = Math.max(0, Math.floor(Number(reqData.sbQty) || 0));
    if (!branchObj || branchId === '100') { triggerToast('Choose the branch the stock is for.'); return; }
    if (posQty + sbQty === 0 && !matText) { triggerToast('Enter at least one POS Terminal, Sound Box or material.'); return; }
    const newReq: Requisition = {
      reqId: newRecordId('REQ'),
      date: nowStr,
      branchId,
      branchName: branchObj.name,
      staff: role === 'BRANCH' ? operatorLabel : reqData.staff || operatorLabel,
      posQty,
      sbQty,
      reason: reqData.reason,
      status: 'PENDING_ADMIN',
      type: 'STOCK_REQUEST',
      returnSerials: [],
      materials,
    };

    setRequisitions((prev) => [newReq, ...prev]);
    addAuditLog(
      'Stock Request Submitted',
      `Submitted ${newReq.reqId} for ${newReq.posQty}x POS & ${newReq.sbQty}x Sound Box${matText ? ` + ${matText}` : ''} (Branch Code ${reqData.branchId})`
    );

    triggerToast(`Alert Sent! Request ${newReq.reqId} notified to Admin HQ & Super Admin`);
  };

  // (22 Oct 2026) HQ, or the branch that made it, can change the quantity or reason of a request that is still pending
  const handleEditRequisition = (reqId: string, changes: { posQty: number; sbQty: number; reason: string }) => {
    const target = requisitions.find((r) => r.reqId === reqId);
    if (!target) return;
    if (target.status !== 'PENDING_ADMIN' || target.type === 'STOCK_RETURN') { triggerToast(`Request ${reqId} can no longer be edited (${target.status}).`); return; }
    if (role === 'BRANCH' && target.branchId !== selectedBranch) { triggerToast('You can edit only your own branch requests.'); return; }
    const posQty = Math.max(0, Math.floor(changes.posQty || 0));
    const sbQty = Math.max(0, Math.floor(changes.sbQty || 0));
    if (posQty + sbQty === 0) { triggerToast('Enter at least one POS Terminal or Sound Box.'); return; }
    setRequisitions((prev) => prev.map((r) => (r.reqId === reqId ? { ...r, posQty, sbQty, reason: changes.reason } : r)));
    addAuditLog('Stock Request Edited', `${reqId}: ${target.posQty}x POS & ${target.sbQty}x Sound Box → ${posQty}x POS & ${sbQty}x Sound Box`);
    triggerToast(`Request ${reqId} updated.`);
  };

  // Approve & Dispatch Requisitions (for RequisitionsTab). (22 Oct 2026) With the shared database the server checks every
  // unit and keeps it allocated in HQ stock until the branch confirms receipt; no unit is ever created here.
  const handleApproveRequisition = (
    reqId: string,
    arrangedDevices?: ArrangedDeviceItem[],
    materials?: { qty: Record<string, number>; serials: Record<string, string[]> }
  ) => {
    const targetReq = requisitions.find((r) => r.reqId === reqId);
    if (!targetReq) return;
    if (role === 'BRANCH') { triggerToast('Only HQ can dispatch stock.'); return; }
    if (targetReq.status !== 'PENDING_ADMIN' || targetReq.type === 'STOCK_RETURN') { triggerToast(`Request ${reqId} cannot be dispatched (${targetReq.status}).`); return; }
    const serials = (arrangedDevices || []).map((a) => (a.serial || '').trim()).filter(Boolean);
    const matCount = materials ? Object.values(materials.qty).reduce((a, b) => a + b, 0) + Object.values(materials.serials).reduce((a, b) => a + b.length, 0) : 0;
    if (!serials.length && !matCount) { triggerToast('Choose the units to dispatch first.'); return; }

    const finish = (count: number) => {
      const what = `${count} unit(s)${matCount ? ` and ${matCount} material item(s)` : ''}`;
      addAuditLog('Requisition Approved & Dispatched', `Dispatched ${what} for ${reqId} to Branch Code ${targetReq.branchId}`);
      triggerToast(`Dispatched ${what} for ${reqId} to Branch Code ${targetReq.branchId}. They stay allocated in HQ stock until the branch confirms receipt.`);
      setFulfillingRequisition(null);
      setStagedFulfillmentItems(null);
    };
    if (isSupabaseConfigured) {
      // (5 Nov 2026) with materials: devices and materials in one all-or-nothing call
      (matCount ? dispatchRequestWithMaterialsOnServer(reqId, serials, materials!) : dispatchRequisitionOnServer(reqId, serials))
        .then((items) => finish(items.length))                  // the live feed brings the changed rows
        .catch((e) => triggerToast(e instanceof Error ? e.message : String(e)));
      return;
    }
    // local preview: the same checks as the server
    const bySerial = new Map(devices.map((d) => [d.serial.toUpperCase(), d]));
    const seen = new Set<string>();
    const errors: string[] = [];
    let pos = 0; let sb = 0;
    serials.forEach((sn) => {
      const key = sn.toUpperCase(); const d = bySerial.get(key);
      if (seen.has(key)) { errors.push(`${sn} is listed twice`); return; }
      seen.add(key);
      if (!d) { errors.push(`${sn} is not in the inventory`); return; }
      if (d.stage !== 'HQ_STOCK' || d.archived) { errors.push(`${sn} is not in HQ stock`); return; }
      if (d.customFields?.allocatedTo && d.customFields.allocatedTo !== reqId) { errors.push(`${sn} is allocated to ${d.customFields.allocatedTo}`); return; }
      if (d.type === 'Sound Box') sb++; else pos++;
    });
    if (pos > targetReq.posQty || sb > targetReq.sbQty) errors.push('more units than requested');
    if (errors.length) { triggerToast(`Not dispatched: ${errors.join('; ')}.`); return; }
    const nowTime = stampSecPP();
    const items: ArrangedDeviceItem[] = serials.map((sn) => { const d = bySerial.get(sn.toUpperCase())!; return { serial: d.serial, batterySerial: d.batterySerial || '', type: d.type, model: d.model }; });
    setDevices((prev) => prev.map((d) => !seen.has(d.serial.toUpperCase()) ? d : {
      ...d,
      customFields: { ...(d.customFields || {}), allocatedTo: reqId },
      history: [`${nowTime} | Dispatched from HQ | Request ${reqId} to Branch Code ${targetReq.branchId} — Officer: ${operatorLabel || 'HQ'}`, ...(d.history || [])],
    }));
    setRequisitions((prev) => prev.map((r) => (r.reqId === reqId ? { ...r, status: 'DISPATCHED', arrangedDevices: items } : r)));
    finish(items.length);
  };

  const handleRejectRequisition = (reqId: string, reason: string) => {
    const target = requisitions.find((r) => r.reqId === reqId);
    if (!target) return;
    if (role === 'BRANCH') { triggerToast('Only HQ can reject a request.'); return; }
    if (target.status !== 'PENDING_ADMIN') { triggerToast(`Request ${reqId} is already ${target.status} and cannot be rejected.`); return; }
    const why = reason.trim();
    if (why.length < 3) { triggerToast('Write the reason for rejecting this request.'); return; }
    const finish = () => { addAuditLog('Requisition Rejected', `Request ${reqId} from Branch Code ${target.branchId} rejected: ${why}`); triggerToast(`Request ${reqId} rejected. The branch can see the reason.`); };
    if (isSupabaseConfigured) {
      rejectRequisitionOnServer(reqId, why).then(() => {
        setRequisitions((prev) => prev.map((r) => (r.reqId === reqId && r.status === 'PENDING_ADMIN' ? { ...r, status: 'REJECTED', rejectReason: why, rejectedBy: operatorLabel || 'HQ', rejectedAt: stampSecPP() } : r)));
        finish();
      }).catch((e) => triggerToast(e instanceof Error ? e.message : String(e)));   
      return;
    }
    setRequisitions((prev) => prev.map((r) => (r.reqId === reqId ? { ...r, status: 'REJECTED', rejectReason: why, rejectedBy: operatorLabel || 'HQ', rejectedAt: stampSecPP() } : r)));
    finish();
  };

  // (2 Dec 2026) Super Admin: delete a stock request
  const handleDeleteRequisition = (reqId: string, reason: string) => {
    if (role !== 'SUPER_ADMIN') { triggerToast('Only a Super Admin can delete stock requests.'); return; }
    if (!isSupabaseConfigured) {
      setRequisitions((prev) => prev.filter((r) => r.reqId !== reqId));
      triggerToast(`Request ${reqId} deleted.`);
      return;
    }
    deleteRequisitionsOnServer([reqId], reason).then((r) => {
      setRequisitions((prev) => prev.filter((x) => !r.ids.includes(x.reqId) && x.reqId !== reqId));
      emitPortalSync(['requisitions'], { broadcast: true, skipInvalidate: true });
      triggerToast(r.deleted ? `Request ${reqId} deleted.` : `Request ${reqId} was already deleted.`);
    }).catch((e) => triggerToast(e instanceof Error ? e.message : String(e)));
  };

  // (3 Dec 2026) Super Admin: delete Merchant History records
  const handleDeleteHistory = async (recs: HistoricalMerchantRecord[], reason: string): Promise<boolean> => {
    if (role !== 'SUPER_ADMIN') { triggerToast('Only a Super Admin can delete Merchant History records.'); return false; }
    const ids = new Set(recs.map((r) => r.recordId));
    if (!isSupabaseConfigured) {
      setHistoricalMerchants((prev) => prev.filter((h) => !ids.has(h.recordId)));
      triggerToast(`${ids.size} Merchant History record(s) deleted.`);
      return true;
    }
    try {
      const gone = new Set(await deleteHistoricalMerchantsOnServer(recs, reason, operatorLabel || ''));
      gone.forEach((id) => syncedHist.current.add(id));                  // never sent back to the server
      setHistoricalMerchants((prev) => prev.filter((h) => !gone.has(h.recordId)));
      const missed = recs.length - gone.size;
      triggerToast(`${gone.size} Merchant History record(s) deleted.${missed > 0 ? ` ${missed} could not be deleted.` : ''}`);
      return true;
    } catch (e) {
      triggerToast(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  const handleConfirmFulfillment = (selectedSerials: string[]) => {
    if (!fulfillingRequisition) return;
    const chosen = new Set(selectedSerials);
    const selectedDevices = devices.filter((d) => chosen.has(d.serial));
    // (22 Oct 2026) only the units chosen – no invented battery serials and no blank padding lines
    const staged: ArrangedDeviceItem[] = selectedDevices.map((d) => ({
      serial: d.serial,
      batterySerial: d.batterySerial || '',
      type: d.type,
      model: d.model,
    }));

    setStagedFulfillmentItems(staged);
    setActiveTab('requisitions');
    triggerToast(
      `Loaded ${selectedDevices.length} serial(s) from Stock Inventory into Requisition ${fulfillingRequisition.reqId}.`
    );
  };

  const handleCancelFulfillment = () => {
    setFulfillingRequisition(null);
    setStagedFulfillmentItems(null);
    setStageFilter('ALL');
    setBranchFilter('ALL');
  };

  const handleReceiveRequisition = (reqId: string) => {
    if (isSupabaseConfigured) {
      confirmReceiptOnServer(reqId)
        .then(({ moved, skipped }) => {
          addAuditLog('Requisition Received', `Receipt of ${reqId} confirmed: ${moved.length} unit(s) received`);
          triggerToast(`Confirmed receipt of ${reqId}: ${moved.length} unit(s) received` + (skipped.length ? `; not moved (not in HQ stock): ${skipped.join(', ')}` : ''));
        })
        .catch((e) => triggerToast(`Receipt not confirmed: ${e instanceof Error ? e.message : e}`));
      return;
    }
    // local preview: the same rule as the server (only units still allocated in HQ stock move to the branch)
    const req = requisitions.find((r) => r.reqId === reqId);
    if (!req || req.status !== 'DISPATCHED' || !inScope({ branchId: req.branchId } as Device)) { triggerToast(`Request ${reqId} cannot be received.`); return; }
    const arranged = new Set((req.arrangedDevices || []).map((a) => a.serial));
    const bObj = branches.find((b) => b.code === req.branchId);
    const nowTime = stampSecPP();
    setDevices((prev) => prev.map((d) => {
      if (!arranged.has(d.serial) || d.stage !== 'HQ_STOCK' || (d.customFields?.allocatedTo || reqId) !== reqId) return d;
      const { allocatedTo: _a, ...cf } = d.customFields || {};
      return { ...onMove(d, 'BRANCH_RESERVE'), branchId: req.branchId, branchName: bObj?.name || req.branchName, customFields: cf,
        history: [`${nowTime} | Received at Branch | Request ${reqId} confirmed by ${operatorLabel}`, ...(d.history || [])] };
    }));
    setRequisitions((prev) => prev.map((r) => (r.reqId === reqId ? { ...r, status: 'RECEIVED' } : r)));
    addAuditLog('Requisition Received', `Branch confirmed receipt of ${reqId}`);
    triggerToast(`Confirmed receipt of ${reqId}`);
  };

  // Approve & Finalize Return Requisition (HQ receives units). (22 Oct 2026) Only a pending return; with the shared
  // database the server moves only units still at that branch (a faulty unit stays "Faulty").
  const handleApproveReturnRequisition = (
    reqId: string,
    _returnSerials?: string[],
    reason?: string
  ) => {
    const targetReq = requisitions.find((r) => r.reqId === reqId);
    if (!targetReq) return;
    if (role === 'BRANCH') { triggerToast('Only HQ can approve a return.'); return; }
    if (targetReq.type !== 'STOCK_RETURN' || targetReq.status !== 'PENDING_ADMIN') { triggerToast(`Return ${reqId} cannot be approved (${targetReq.status}).`); return; }
    const serialsToReturn = targetReq.returnSerials || [];
    if (isSupabaseConfigured) {
      receiveReturnOnServer(reqId, reason)
        .then(({ moved, skipped }) => {
          addAuditLog('Return Request Approved & Received', `Return ${reqId}: ${moved.length} unit(s) received at HQ`);
          triggerToast(`Return ${reqId}: ${moved.length} unit(s) received at HQ` + (skipped.length ? `; not moved: ${skipped.join(', ')}` : ''));
        })
        .catch((e) => triggerToast(e instanceof Error ? e.message : String(e)));
      return;
    }
    const eligible = devices.filter((d) => serialsToReturn.includes(d.serial) && d.branchId === targetReq.branchId &&
      (d.stage === 'BRANCH_RESERVE' || d.stage === 'CONFIGURING' || d.stage === 'FAULTY'));
    if (eligible.length) handleReturnToAdminStock(eligible.map((d) => d.serial), `Approved Return Request ${reqId}: ${reason || targetReq.reason}`);
    setRequisitions((prev) => prev.map((r) => (r.reqId === reqId ? { ...r, status: 'RECEIVED' } : r)));
    addAuditLog('Return Request Approved & Received', `Return ${reqId}: ${eligible.length} of ${serialsToReturn.length} unit(s) received at HQ`);
    triggerToast(`Approved return ${reqId}: ${eligible.length} unit(s) received at HQ`);
  };

  // Merchant CRM Bindings (22 Oct 2026): only a unit already in the inventory, waiting at a branch (reserve or being set
  // up), not archived, not allocated and not bound to another MID can be bound. No unit is created here.
  const bindProblem = (d: Device | undefined, mid: string): string => {
    if (!d) return 'is not in the inventory (register it first)';
    if (!inScope(d)) return 'belongs to another branch';
    if (d.archived) return 'is archived';
    if (d.customFields?.allocatedTo) return `is allocated to ${d.customFields.allocatedTo}`;
    if (!(d.stage === 'BRANCH_RESERVE' || d.stage === 'CONFIGURING')) return `is in ${STAGE_META[d.stage].short} (only Branch Reserve or Configuring units can be bound)`;
    if (d.branchId === '100') return 'is still at Head Office (dispatch it to a branch first)';
    if (d.mid && d.mid.trim() !== mid.trim()) return `is already bound to MID ${d.mid}`;
    if (!/^\d{15}$/.test(mid.trim())) return 'needs a 15-digit MID';
    return '';
  };
  const handleBindDeviceToMerchant = (serial: string, merchantData: MerchantBindPayload) => {
    const cleanSn = serial.trim().toUpperCase();
    const dev = devices.find((d) => d.serial.toUpperCase() === cleanSn);
    const problem = bindProblem(dev, merchantData.mid);
    if (problem) { triggerToast(`Not bound: ${cleanSn} ${problem}.`); return; }
    handleSaveWorkflow(dev!.serial, {
      stage: 'COMPLETE',
      branchId: dev!.branchId,
      staff: dev!.staff || operatorLabel,
      merchantName: merchantData.merchantName,
      merchantPhone: merchantData.merchantPhone,
      address: merchantData.address,
      mid: merchantData.mid.trim(),
      tid: tidFromMid(merchantData.mid, merchantData.tid),
      note: `Bound to ${merchantData.merchantName} (MID ${merchantData.mid}${merchantData.tid ? ' / TID ' + merchantData.tid : ''})`,
      deployedDate: merchantData.deployedDate || todayPP(),
      batteryInstalledDate: dev!.batteryInstalledDate || '',
      deploymentStatus: merchantData.deploymentStatus,
      stockStatus: merchantData.stockStatus,
    });
  };

  const handleBulkBindDevicesToMerchants = (assignments: Array<MerchantBindPayload & { serial: string }>) => {
    if (assignments.length === 0) return;
    const today = todayPP();
    const nowTime = stampSecPP();
    const bySn = new Map(devices.map((d) => [d.serial.toUpperCase(), d]));
    const problems: string[] = [];
    const seen = new Set<string>();
    const nextMap = new Map<string, Device>();
    assignments.forEach((a) => {
      const sn = a.serial.trim().toUpperCase();
      const d = bySn.get(sn);
      if (seen.has(sn)) { problems.push(`${sn} is listed twice`); return; }
      seen.add(sn);
      const p = bindProblem(d, a.mid);
      if (p) { problems.push(`${sn} ${p}`); return; }
      nextMap.set(d!.serial, {
        ...onMove(d!, 'COMPLETE'),
        ...(a.deploymentStatus ? { deploymentStatus: a.deploymentStatus } : {}),
        ...(a.stockStatus ? { stockStatus: a.stockStatus } : {}),
        merchantName: a.merchantName,
        merchantPhone: a.merchantPhone,
        address: a.address,
        mid: a.mid.trim(),
        tid: tidFromMid(a.mid, a.tid),
        deployedDate: a.deployedDate || today,
        installedByStaff: d!.installedByStaff || operatorLabel,
        updatedAt: today,
        history: [`${nowTime} | Installed (Live) | Bulk bound to ${a.merchantName} (MID ${a.mid}${a.tid ? ' / TID ' + a.tid : ''}) — Officer: ${operatorLabel}`, ...(d!.history || [])],
      });
    });
    if (nextMap.size) setDevices((prev) => prev.map((d) => nextMap.get(d.serial) || d));
    addAuditLog('Bulk Merchant Binding', `Bound ${nextMap.size} unit(s) to merchants${problems.length ? `; refused: ${problems.slice(0, 20).join('; ')}` : ''}`);
    triggerToast(`Bound ${nextMap.size} unit(s)` + (problems.length ? `; ${problems.length} refused: ${problems.slice(0, 3).join('; ')}${problems.length > 3 ? '…' : ''}` : '.'));
  };

  const saveBranchRecord = useCallback(async (
    editingTarget: Branch | null,
    rawCode: string,
    rawName: string,
    rawStaff: string
  ): Promise<boolean> => {
    const code = rawCode.trim();
    const name = rawName.trim();
    const staffArr = rawStaff
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (!code || !name) return false;
    if (!editingTarget && branches.some((b) => b.code === code)) {
      triggerToast(`Branch Code ${code} already exists!`);
      return false;
    }
    if (!/^[A-Za-z0-9-]{1,10}$/.test(code)) {
      triggerToast('Branch Code: up to 10 letters or digits.');
      return false;
    }
    if (isSupabaseConfigured) {
      // (22 Oct 2026, review) saved on the server first, so every admin sees the same branches
      const err = await saveBranchOnServer({ id: editingTarget ? editingTarget.id : code, name });
      if (err) { triggerToast(`Branch Code ${code} was not saved: ${err}`); return false; }
    }

    if (editingTarget) {
      setBranches((prev) =>
        prev.map((b) =>
          b.code === editingTarget.code
            ? { ...b, name, staff: staffArr.length ? staffArr : b.staff }
            : b
        )
      );
      addAuditLog('Branch Code Updated', `Updated Branch Code ${code} (${name})`);
      triggerToast(`Branch Code ${code} updated`);
    } else {
      if (branches.some((b) => b.code === code)) {
        triggerToast(`Branch Code ${code} already exists!`);
        return false;
      }
      setBranches((prev) => [
        ...prev,
        {
          id: code,
          code,
          name,
          region: 'Phnom Penh',
          staff: staffArr.length ? staffArr : ['Branch Officer'],
          staffDetails: [],
        },
      ]);
      addAuditLog('Branch Code Created', `Created new Branch Code ${code} (${name})`);
      triggerToast(`Branch Code ${code} created`);
    }
    return true;
  }, [branches, addAuditLog, triggerToast]);

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await saveBranchRecord(editingBranch, branchCodeInput, branchNameInput, branchStaffInput);
    if (!ok) return;
    setIsNewBranchModalOpen(false);
    setEditingBranch(null);
  };

  const handleSaveUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!userEmpIdInput.trim() || !userNameInput.trim()) return;
    const today = todayPP();
    const bObj = branches.find((b) => b.code === userBranchInput);

    if (editingUser) {
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === editingUser.uid
            ? {
                ...u,
                empId: userEmpIdInput.trim(),
                name: userNameInput.trim(),
                label: `${userNameInput.trim()} (${userEmpIdInput.trim()})`,
                position: userTitleInput.trim(),
                branchId: userBranchInput,
                branchName: bObj?.name || `Branch Code ${userBranchInput}`,
                accessRole: userRoleInput,
                status: userStatusInput,
                password: userPasswordInput.trim() ? userPasswordInput.trim() : (editingUser.password || userEmpIdInput.trim()),
                updatedAt: today,
              }
            : u
        )
      );
      addAuditLog(
        'IAM Account Updated',
        `Updated ${userNameInput} (${userRoleInput}, Branch Code ${userBranchInput})`
      );
      triggerToast(`Updated user ${userNameInput}`);
    } else {
      const newUser: User = {
        uid: newRecordId('USR'),
        empId: userEmpIdInput.trim(),
        name: userNameInput.trim(),
        label: `${userNameInput.trim()} (${userEmpIdInput.trim()})`,
        position: userTitleInput.trim(),
        branchId: userBranchInput,
        branchName: bObj?.name || `Branch Code ${userBranchInput}`,
        accessRole: userRoleInput,
        contact: '',
        status: userStatusInput,
        password: userPasswordInput.trim() || userEmpIdInput.trim(),
        updatedAt: today,
      };
      setUsers((prev) => [newUser, ...prev]);
      addAuditLog(
        'IAM Account Created',
        `Created ${newUser.name} (${newUser.accessRole}, Branch Code ${newUser.branchId})`
      );
      triggerToast(`Created user ${newUser.name}`);
    }
    setIsUserModalOpen(false);
    setEditingUser(null);
  };

  const handleExportInventoryCsv = (onlyStage?: LifecycleStage) => {
    const exportListExact = onlyStage ? filteredInventory.filter((d) => d.stage === onlyStage) : filteredInventory;
    const activeCustomExact = (appSettings.customFields || []).filter((f) => f.enabled && (!f.targetTab || f.targetTab === 'all' || f.targetTab === 'inventory'));
    const headersExactTable = [
      'No.',
      'Stock-In Date',
      'Serial Number',
      'Battery Serial',
      'Device Type',
      'Model',
      'Branch Code & Name',
      'Staff',
      'Lifecycle Stage',
      'Merchant Name',
      'Merchant ID (MID)',
      'Terminal ID (TID)',
      'Serial Cycles',
      'Note',
      ...activeCustomExact.map((f) => f.label),
    ];
    const rowsExactTable = exportListExact.map((d, idx) => {
      const bObj = branches.find((b) => b.code === d.branchId);
      const bName = formatBranchName(bObj?.name || d.branchName || `Branch ${d.branchId}`);
      const branchDisplay = `${d.branchId} · ${bName}`;
      const staffDisplay = d.installedByStaff || d.staff || '-';
      const cycleCount = d.redeployCount || 0;
      const cycleDisplay = `${cycleCount} Cycle${cycleCount === 1 ? '' : 's'}`;
      const batteryDisplay = d.batterySerial?.trim() || (d.type === 'POS Terminal' ? 'No battery serial' : '');
      const customCells = activeCustomExact.map((f) => {
        if (f.id === 'location') return d.location || '';
        if (f.id === 'merchantPhone') return d.merchantPhone ? phoneFor(role, d.merchantPhone) : '';
        if (f.id === 'address') return d.address || '';
        return d.customFields?.[f.id] || '';
      });
      return [
        String(idx + 1),
        d.stockInDate || d.updatedAt || '',
        d.serial,
        batteryDisplay,
        d.type,
        d.model || '',
        branchDisplay,
        staffDisplay,
        STAGE_META[d.stage]?.short || d.stage,
        d.merchantName || 'Unassigned',
        d.mid || '-',
        d.tid || '-',
        cycleDisplay,
        d.note || '',
        ...customCells,
      ];
    });
    const blobExact = csvFile([headersExactTable, ...rowsExactTable]);
    const urlExact = URL.createObjectURL(blobExact);
    const linkExact = document.createElement('a');
    linkExact.href = urlExact;
    linkExact.download = `POS_Soundbox_Inventory_${onlyStage ? STAGE_META[onlyStage].short.replace(/[^A-Za-z0-9]+/g, '_') + '_' : ''}${todayPP()}.csv`;
    document.body.appendChild(linkExact);
    linkExact.click();
    document.body.removeChild(linkExact);
    URL.revokeObjectURL(urlExact);
    addAuditLog('Inventory CSV Exported', `Exported ${exportListExact.length} hardware serials matching table view`);
    triggerToast(`Exported ${exportListExact.length} rows to CSV (matching table columns)`);
  };

  const handleTriggerMobileSync = async (payload: MobileInstallSyncPayload) => {
    const nowTime = stampSecPP();
    const existingDev = devices.find(
      (d) => d.serial.toUpperCase() === payload.serial.trim().toUpperCase()
    );
    const newEvent: MobileWebhookEvent = {
      eventId:
        payload.eventId || newRecordId('WH'),
      timestamp: nowTime,
      serial: payload.serial,
      previousStage: existingDev?.stage || 'CONFIGURING',
      newStage: payload.stage,
      mid: payload.mid || '',
      tid: tidFromMid(payload.mid, payload.tid),
      merchantName: payload.merchantName || '',
      merchantPhone: payload.merchantPhone || '',
      address: payload.address || '',
      installerStaff: payload.installerStaff || selectedStaffUser || 'Field Installer',
      branchId: payload.branchId || selectedBranch,
      note: payload.note || 'Synced via Mobile Field System API',
      source: payload.source || 'COMPANION_SIMULATOR',
      status: 'APPLIED',
    };
    setWebhookEvents((prev) => [newEvent, ...prev]);
    handleSaveWorkflow(payload.serial, {
      stage: payload.stage,
      branchId: payload.branchId || selectedBranch,
      staff: payload.installerStaff || selectedStaffUser || 'Field Installer',
      merchantName: payload.merchantName || '',
      merchantPhone: payload.merchantPhone,
      address: payload.address,
      mid: payload.mid || '',
      tid: tidFromMid(payload.mid, payload.tid),
      note: payload.note || 'Synced via Mobile Field System API',
      deployedDate: todayPP(),
      batteryInstalledDate:
        existingDev?.batteryInstalledDate ||
        todayPP(),
    });

    try {
      await fetch('/api/v1/installations/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          eventId: newEvent.eventId,
          previousStage: newEvent.previousStage,
        }),
      });
    } catch {
      // Local state already synced
    }
  };

  const handleReconcileWebhookEvents = (
    eventsToApply: MobileWebhookEvent[],
    mode: 'SINGLE' | 'BATCH'
  ) => {
    if (eventsToApply.length === 0) return;
    const today = todayPP();
    const nowTime = stampSecPP();

    setDevices((prev) => {
      const existingMap = new Map<string, Device>();
      prev.forEach((d) => existingMap.set(d.serial.toUpperCase(), d));

      const updated = prev.map((d) => {
        const evt = eventsToApply.find(
          (e) => e.serial.trim().toUpperCase() === d.serial.toUpperCase()
        );
        if (!evt) return d;
        const bObj = branches.find((b) => b.code === evt.branchId);
        const nextCycleNum = (d.history || []).length + 1;
        return {
          ...d,
          stage: evt.newStage,
          branchId: evt.branchId || d.branchId,
          branchName: bObj?.name || d.branchName,
          staff: evt.installerStaff || d.staff,
          mid: evt.mid || d.mid,
          tid: tidFromMid(evt.mid || d.mid, evt.tid || d.tid),
          merchantName: evt.merchantName || d.merchantName,
          merchantPhone: evt.merchantPhone || d.merchantPhone,
          address: evt.address || d.address,
          updatedAt: today,
          archived: false,
          history: [
            `${nowTime} | Cycle #${nextCycleNum}: Reconciled (${
              STAGE_META[evt.newStage]?.short || evt.newStage
            }) | Synced with mobile event ${evt.eventId}`,
            ...(d.history || []),
          ],
        };
      });

      const unregistered = eventsToApply
        .filter((e) => !existingMap.has(e.serial.trim().toUpperCase()))
        .map((e) => {
          const cleanSn = e.serial.trim().toUpperCase();
          const bObj = branches.find((b) => b.code === e.branchId);
          const isSb = cleanSn.startsWith('SB');
          return {
            serial: cleanSn,
            batterySerial: isSb
              ? `BAT-SB-${cleanSn.replace(/^SB-?/i, '')}`
              : `BAT-${cleanSn.replace(/^POS-?/i, '')}`,
            batteryInstalledDate: today,
            type: (isSb ? 'Sound Box' : 'POS Terminal') as
              | 'POS Terminal'
              | 'Sound Box',
            model: isSb ? 'Q161 Pro' : 'Wizar POS Q2 Pro',
            stockInDate: today,
            branchId: e.branchId || selectedBranch,
            branchName: bObj?.name || `Branch Code ${e.branchId || selectedBranch}`,
            staff: e.installerStaff || selectedStaffUser,
            stage: e.newStage,
            deploymentStatus: 'Deployed',
            stockStatus: 'Deployed',
            mid: e.mid || '',
            tid: e.tid || '',
            merchantName: e.merchantName || '',
            merchantPhone: e.merchantPhone || '',
            location: 'Phnom Penh',
            address: e.address || '',
            deployedDate: today,
            returnReason: '',
            redeployCount: 0,
            hoursInStage: 1,
            updatedAt: today,
            note: e.note || 'Registered via Mobile Reconciliation',
            history: [
              `${nowTime} | Cycle #1: Registered via Reconciliation | Event ${e.eventId}`,
            ],
            archived: false,
          };
        });

      return [...unregistered, ...updated];
    });

    setWebhookEvents((prev) => {
      const existingIds = new Set(prev.map((e) => e.eventId));
      const newSynthetics = eventsToApply
        .filter((e) => !existingIds.has(e.eventId))
        .map((e) => ({ ...e, status: 'APPLIED' as const }));
      return [
        ...newSynthetics,
        ...prev.map((e) =>
          eventsToApply.some(
            (x) => x.serial.toUpperCase() === e.serial.toUpperCase()
          )
            ? { ...e, status: 'APPLIED' as const }
            : e
        ),
      ];
    });

    addAuditLog(
      'Mobile Sync Reconciled',
      `Reconciled ${eventsToApply.length} hardware serial(s) (${mode})`
    );
    triggerToast(
      `Reconciled ${eventsToApply.length} serial(s) with mobile webhook ledger`
    );
  };

  const handleReplaceDevice = (
    faultySerial: string,
    replacementSerial: string,
    reason: string,
    replaceStaff?: string
  ) => {
    const today = todayPP();
    const nowTime = stampSecPP();
    const faultyDev = devices.find((d) => d.serial === faultySerial);
    if (!faultyDev) return;
    // (22 Oct 2026) the swap must be possible: the old unit is installed, the new one waits in the same branch
    const newDev = devices.find((d) => d.serial === replacementSerial);
    const swapProblem =
      !inScope(faultyDev) ? `${faultySerial} belongs to another branch`
      : faultyDev.stage !== 'COMPLETE' ? `${faultySerial} is not installed at a merchant`
      : !newDev ? `${replacementSerial} is not in the inventory`
      : newDev.serial === faultyDev.serial ? 'the new unit must be a different unit'
      : newDev.type !== faultyDev.type ? `${replacementSerial} is a ${newDev.type}, not a ${faultyDev.type}`
      : !(newDev.stage === 'BRANCH_RESERVE' || newDev.stage === 'CONFIGURING') || newDev.archived || newDev.customFields?.allocatedTo
        ? `${replacementSerial} is not free branch stock (${STAGE_META[newDev.stage].short})`
      : newDev.branchId !== faultyDev.branchId ? `${replacementSerial} is in another branch`
      : newDev.mid ? `${replacementSerial} is already bound to MID ${newDev.mid}` : '';
    if (swapProblem) { triggerToast(`Not replaced: ${swapProblem}.`); return; }

    const originalInstaller = faultyDev.installedByStaff || faultyDev.staff || selectedStaffUser;
    const replacementOfficer = replaceStaff || selectedStaffUser;
    const isDifferentOfficer = originalInstaller !== replacementOfficer;

    setDevices((prev) =>
      prev.map((d) => {
        if (d.serial === faultySerial) {
          const nextCycle = (d.history || []).length + 1;
          return {
            ...onMove(d, 'BRANCH_RESERVE'),   // the replaced unit goes back to the branch reserve (HQ can return it); no Terminated & Returned stock
            deployedDate: '',
            returnReason: reason,
            installedByStaff: originalInstaller,
            replacedByStaff: replacementOfficer,
            returnedByStaff: replacementOfficer,
            returnedDate: today,
            redeployCount: (d.redeployCount || 0) + 1,
            updatedAt: today,
            history: [
              `${nowTime} | Cycle #${nextCycle}: Marked Faulty & Swapped | Replaced by ${replacementSerial} (${reason}) — Replaced by: ${replacementOfficer}${isDifferentOfficer ? ` (Original Installer: ${originalInstaller})` : ''}`,
              ...(d.history || []),
            ],
          };
        }
        if (d.serial === replacementSerial) {
          const nextCycle = (d.history || []).length + 1;
          return {
            ...onMove(d, 'COMPLETE'),
            branchId: faultyDev.branchId,
            branchName: faultyDev.branchName,
            staff: replacementOfficer,
            installedByStaff: replacementOfficer,
            replacedByStaff: replacementOfficer,
            replacementDate: today,
            replacedFromSerial: faultySerial,
            merchantName: faultyDev.merchantName,
            merchantPhone: faultyDev.merchantPhone,
            address: faultyDev.address,
            mid: faultyDev.mid,
            tid: faultyDev.tid,
            deployedDate: today,
            updatedAt: today,
            history: [
              `${nowTime} | Cycle #${nextCycle}: Replacement Deployed | Swapped in for faulty unit ${faultySerial} at ${
                faultyDev.merchantName || 'Merchant'
              } — Replaced by: ${replacementOfficer}${isDifferentOfficer ? ` (Original Installer: ${originalInstaller})` : ''}`,
              ...(d.history || []),
            ],
          };
        }
        return d;
      })
    );

    if (faultyDev.mid) {
      const histRec = historyRecordFor(faultyDev, {
        reason: `Faulty unit replaced by ${replacementSerial} (${reason})`, status: 'RETURNED', actor: replacementOfficer,
        notes: `Installed by ${originalInstaller}; replaced on site by ${replacementOfficer} with ${replacementSerial}.`,
      });
      setHistoricalMerchants((hPrev) => [histRec, ...hPrev]);
    }

    addAuditLog(
      'Hardware Replacement Swap',
      `Swapped faulty ${faultySerial} with reserve unit ${replacementSerial} (${reason}) — Replaced by ${replacementOfficer}${isDifferentOfficer ? ` (Original Installer: ${originalInstaller})` : ''}`
    );
    triggerToast(
      isDifferentOfficer
        ? `Replaced ${faultySerial} with ${replacementSerial} (Replaced by: ${replacementOfficer} · Installer: ${originalInstaller})`
        : `Replaced faulty ${faultySerial} with ${replacementSerial}`
    );
  };

  // (29 Oct 2026) removed: adminUsersList, uniqueMerchantsCount, activeDeviceCount - the header and sidebar no longer show them,
  // and the two counts walked the whole device list (up to ~27,000 units) on every change for nothing

  const pendingReqsCount = useMemo(
    () => scopedRequisitions.filter((r) => r.status === 'PENDING_ADMIN').length,
    [scopedRequisitions]
  );

  const outOfSyncWebhooksCount = useMemo(() => {
    if (!webhookEvents.length) return 0;
    let count = 0;
    for (let i = 0; i < webhookEvents.length; i++) {
      const evt = webhookEvents[i];
      const dev = deviceBySerialMap.get(evt.serial) || deviceBySerialMap.get(evt.serial.toUpperCase());
      if (dev && dev.stage !== evt.newStage) {
        count++;
      }
    }
    return count;
  }, [webhookEvents, deviceBySerialMap]);

  // Show Sign-In Page when signed out (placed AFTER all hooks have executed!)
  if (!isAuthenticated) {
    return (
      <ErrorBoundary>
        <SignInPage
          users={users}
          theme={theme}
          appSettings={appSettings}
          onSignInSuccess={handleSignInSuccess}
        />
      </ErrorBoundary>
    );
  }

  return (
    <>
    <div className={`min-h-screen flex items-start fintech-ambient-light ${isSessionLocked ? 'pointer-events-none select-none filter blur-sm transition-all duration-200' : ''}`} aria-hidden={isSessionLocked}>
      {/* Full-Height Sidebar covering the top-left corner all the way from top to bottom */}
      <Sidebar
        role={role}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        webhookCount={isSupabaseConfigured ? pendingFieldCount + ccPending : outOfSyncWebhooksCount}
        reviewCounts={isSupabaseConfigured ? { pos: pendingByType.pos, sb: pendingByType.sb, cc: ccPending, lostPos: lostCounts.pos, lostSb: lostCounts.sb, lostSim: lostCounts.sim, pushPos: unpushedByType.pos, pushSb: unpushedByType.sb } : undefined}
        pendingReqs={pendingReqsCount}
        configuringCount={unpushedConfiguringCount}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        onCloseMobile={closeDrawer}
        theme={theme}
        appSettings={appSettings}
      />

      {/* Live Alert Notification Card (Branch Staff Request / Admin Assignment) */}
      {/* Real-time Branch Alert Toast Notification */}
      <AnimatePresence>
        {activeAlertNotif && (
          <motion.div
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 28 }}
            className="fixed top-20 right-6 z-50 w-80 sm:w-96 rounded-2xl shadow-2xl border bg-white/98 backdrop-blur-2xl border-slate-200 text-slate-900 overflow-hidden"
          >
            <div className="px-4 py-2.5 bg-slate-50/90 flex items-center justify-between border-b border-slate-100">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-800">
                  New Stock Requisition
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveAlertNotif(null)}
                className="text-xs font-semibold text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <div className="p-4 flex flex-col gap-2.5">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-800 border border-slate-200 flex items-center justify-center shrink-0">
                  <SendHorizontal className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-900">
                    {activeAlertNotif.title}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                    {activeAlertNotif.message}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    persistReadNotifs([activeAlertNotif.id]);
                    if (activeAlertNotif.targetTab) {
                      setActiveTab(activeAlertNotif.targetTab);
                    }
                    setActiveAlertNotif(null);
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] cursor-pointer shadow-xs transition"
                >
                  Review Request
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Toast Notification with Smooth Motion & Corporate Navy System Styling */}
      <div
        aria-live="polite"
        role="status"
        className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[75] w-[min(94vw,560px)] pointer-events-none"
      >
        <AnimatePresence>
          {toastMessage && (() => {
            const raw = toastMessage.trim();
            const tagMatch = raw.match(/^(\[[A-Z0-9_-]+\])\s*(.*)$/);
            const tag = tagMatch ? tagMatch[1].replace(/[\[\]]/g, '') : null;
            const content = tagMatch ? tagMatch[2] : raw;

            const isError = /error|failed|failure|denied|restricted|refused|problem|invalid|not saved|exception/i.test(raw);
            const isWarning = !isError && /unable|insufficient|not enough|warning|caution|not dispatched|not assigned|not moved|not replaced|not bound|not requested|cannot|already exists|already approved|already rejected|already dispatched|already received|rejected/i.test(raw);
            const isPush = /\[PUSH-|telegram|push|sync/i.test(raw);
            const isSuccess = !isError && !isWarning && !isPush && /success|completed|saved|updated|dispatched|confirmed|approved|restored|bound|created|welcome|downloaded|cleared|synchronized/i.test(raw);

            // Clean title and body separation
            let title: string | null = null;
            let body = content;
            const sepMatch = content.match(/^([^—:\n]{3,45}?)\s*(?:—|:\s+)\s*(.+)$/s);
            if (sepMatch && sepMatch[1] && sepMatch[2]) {
              title = sepMatch[1].trim();
              body = sepMatch[2].trim();
              body = body.charAt(0).toUpperCase() + body.slice(1);
            }

            const theme = isError
              ? {
                  iconBox: 'bg-rose-500/25 text-rose-200 border-rose-400/35',
                  titleColor: 'text-rose-200',
                  Icon: AlertCircle,
                }
              : isWarning
              ? {
                  iconBox: 'bg-amber-400/20 text-amber-300 border-amber-300/35',
                  titleColor: 'text-amber-200',
                  Icon: AlertTriangle,
                }
              : isPush
              ? {
                  iconBox: 'bg-sky-400/20 text-sky-200 border-sky-300/35',
                  titleColor: 'text-sky-200',
                  Icon: SendHorizontal,
                }
              : isSuccess
              ? {
                  iconBox: 'bg-emerald-400/20 text-emerald-300 border-emerald-300/35',
                  titleColor: 'text-emerald-200',
                  Icon: CheckCircle2,
                }
              : {
                  iconBox: 'bg-sky-400/20 text-sky-200 border-sky-300/35',
                  titleColor: 'text-sky-200',
                  Icon: Info,
                };
            const { iconBox, titleColor, Icon } = theme;

            return (
              <motion.div
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 450, damping: 30, mass: 0.6 }}
                className="pointer-events-auto flex items-start gap-3 rounded-2xl p-3.5 sm:p-4 text-xs font-medium text-white backdrop-blur-md border border-white/20 bg-[#002F4A]/95 dark:bg-[#002840]/95 shadow-[0_16px_40px_-8px_rgba(0,34,56,0.65),0_6px_16px_-4px_rgba(0,0,0,0.35),inset_0_1px_0_0_rgba(255,255,255,0.22)]"
              >
                <div className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 border mt-0.5 ${iconBox}`}>
                  <Icon className="w-4 h-4" />
                </div>

                <div className="flex-1 min-w-0 pt-0.5 leading-relaxed">
                  {tag && (
                    <span className="inline-block font-mono text-[10px] font-bold text-sky-200 bg-white/10 border border-white/20 px-2 py-0.5 rounded-md mr-1.5 align-baseline uppercase shadow-2xs">
                      {tag}
                    </span>
                  )}
                  {title ? (
                    <div>
                      <div className={`text-[13px] font-bold ${titleColor} mb-0.5 tracking-tight`}>
                        {title}
                      </div>
                      <div className="text-[12px] text-white/95 leading-relaxed font-normal">
                        {body}
                      </div>
                    </div>
                  ) : (
                    <span className="text-[12px] text-white/95 font-medium leading-relaxed">{body}</span>
                  )}
                </div>

                <motion.button
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.985 }}
                  type="button"
                  onClick={() => setToastMessage(null)}
                  aria-label="Dismiss message"
                  className="p-1.5 -mr-1 -mt-1 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </motion.button>
              </motion.div>
            );
          })()}
        </AnimatePresence>
      </div>
      {serverError && (
        <div role="alert" className="fixed top-0 inset-x-0 z-[70] bg-rose-700 text-white text-xs font-bold px-4 py-2.5 flex items-center justify-center gap-3">
          <span>{serverError}</span>
          <button type="button" onClick={() => window.location.reload()} className="underline cursor-pointer">Reload</button>
        </div>
      )}
      {!serverError && (savePaused || newVersion) && (
        <div role="alert" className={`fixed top-0 inset-x-0 z-[70] text-white text-xs font-bold px-4 py-2.5 flex items-center justify-center gap-3 ${savePaused ? 'bg-rose-700' : 'bg-[#002F4A]'}`}>
          <span>{savePaused ? 'Saving is paused because several saves failed. Your last change may not be saved – please reload the page.' : 'A new version of this system is available. Please reload to use it.'}</span>
          <button type="button" onClick={() => window.location.reload()} className="underline cursor-pointer">Reload now</button>
        </div>
      )}

      {/* Right Column: Sticky Header at top + Pipeline Bar + Workspace + Footer */}
      <div className="flex-1 w-full min-w-0 flex flex-col justify-between min-h-screen">
        <div>
          <Header
            appSettings={appSettings}
            role={role}
            branches={branches}
            activeAdminStaff={activeAdminStaff}
            activeBranchId={selectedBranch}
            onChangeBranchId={handleBranchChange}
            activeStaff={selectedStaffUser}
            onOpenRequestModal={() => setIsReqModalOpen(true)}
            onOpenExportModal={() => setIsExportModalOpen(true)}
            onLockSession={() => {
              lockWorkstation({
                operatorName: role === 'BRANCH' ? selectedStaffUser : activeAdminStaff,
                operatorRole: role === 'BRANCH' ? `Branch Staff · Branch ${selectedBranch}` : 'System Administrator',
                empId: (role === 'BRANCH' ? selectedStaffUser : activeAdminStaff).match(/\((\d+)\)/)?.[1],
                reason: 'manual',
              });
              setIsSessionLocked(true);
              addAuditLog('Session Manually Locked', 'Workstation session manually locked by operator');
            }}
            onSignOut={() => {
              clearInventoryCache();
              clearMaterialsCache();
              clearInventoryCache();
            clearMaterialsCache();
            clearWorkstationLock();
              notifySessionSignOut();
              if (isSupabaseConfigured) {                                  // (21 Oct 2026) the server session ends; this browser keeps nothing
                writeAuditLog('Session Ended', 'Signed out').finally(() => signOutEverywhere());
                return;
              }
              try {
                localStorage.removeItem(STORAGE_KEY_AUTH_SESSION);
                sessionStorage.removeItem(STORAGE_KEY_AUTH_SESSION);
                try { localStorage.removeItem(STORAGE_KEY_ACTIVE_TAB); } catch {}
              } catch {}
              addAuditLog('Session Ended', 'Operator signed out of workstation session');
              setIsSessionLocked(false);
              setIsBatchModalOpen(false);
              setIsReqModalOpen(false);
              setIsNewBranchModalOpen(false);
              setEditingBranch(null);
              setIsUserModalOpen(false);
              setEditingUser(null);
              setIsExportModalOpen(false);
              setEditingDeviceSerial(null);
              setBatteryModalDevice(null);
              setIsAuthenticated(false);
            }}
            activeTab={activeTab}
            onSelectTab={handleSelectTab}
            webhookCount={isSupabaseConfigured ? pendingFieldCount + ccPending : outOfSyncWebhooksCount}
            sseConnected={sseConnected}
            pendingReqs={pendingReqsCount}
            notifications={notifications}
            onMarkAllNotificationsRead={() =>
              persistReadNotifs(notifications.map((n) => n.id))
            }
            onSelectNotification={(n) => {
              persistReadNotifs([n.id]);
              if (n.targetTab) handleSelectTab(n.targetTab);
            }}
            theme={theme}
            onToggleSidebar={handleToggleSidebar}
            devices={scopedDevices}
            onSelectDevice={(sn) => setEditingDeviceSerial(sn)}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onTrace={setTraceQuery}
            onlineOperators={onlineOperators}
          />

          {/* Classic Pipeline Stage Filter Bar (hidden on product subpages where it lives under Units, and non-inventory tabs) */}
          {!HIDE_STAGE_HEADER_TABS.has(shownTab) && shownTab !== 'inventory_pos' && shownTab !== 'inventory_sb' && (
          <PipelineBar
              role={role}
              counts={pipelineCounts}
              allLabel={productType ? `All ${productType}` : undefined}
              currentStageFilter={stageFilter}
              onSelectStage={(st) => {
                setStageFilter(st);
                if (activeTab !== stockTabForStage && st !== 'ALL') {
                  setProductView('UNITS');
                  setActiveTab(stockTabForStage);
                }
              }}
              theme={theme}
            />
          )}

            {/* (31 Oct 2026) at least one screen high: switching to a shorter screen no longer makes the footer jump up and down */}
            <main className="px-4 sm:px-6 py-5 min-h-[calc(100vh-4rem)]">
              {isSupabaseConfigured && <ConnectionNotice />}
              {/* 6 Elevated KPI Cards with Shadows (hidden on product subpages where it lives under Units, and non-inventory tabs) */}
              {!HIDE_STAGE_HEADER_TABS.has(shownTab) && shownTab !== 'inventory_pos' && shownTab !== 'inventory_sb' && (
              <KpiCards
                devices={scopedDevices}
                deviceType={productType || undefined}
                theme={theme}
                activeStageFilter={stageFilter}
                serverStatsByStage={useRawServerSummary ? serverStageSummary?.byStage : undefined}
                serverTotal={useRawServerSummary ? serverStageSummary?.all : undefined}
                historicalMerchants={ppScopedHistory}
                onOpenHistoryTab={() => handleSelectTab('merchant_history')}
                onSelectStage={(st) => {
                  setStageFilter(st);
                  if (activeTab !== stockTabForStage && st !== 'ALL') {
                    setProductView('UNITS');
                    setActiveTab(stockTabForStage);
                  }
                }}
              />
              )}

              {/* Robust Responsive Tab Content with Error Boundary */}
              {/* (22 Oct 2026) the new page shows at once (no waiting for the old one to fade out) and glides in */}
              <div key={shownTab} className={`tab-view${activeTab !== shownTab ? ' tab-pending' : ''}`} aria-busy={activeTab !== shownTab}>
                  <ErrorBoundary>
                  <Suspense fallback={<TabLoading />}>
                  {shownTab === 'dashboard' && (
                    <DashboardTab
                      devices={scopedDevices}
                      allDevices={ppScopedDevices}
                      branches={controlledBranches}
                      requisitions={scopedRequisitions}
                      users={users}
                      excludedDeviceSerials={excludedDeviceSerials}
                      role={role}
                      selectedBranch={selectedBranch}
                      theme={theme}
                      onSelectDevice={(sn) => setEditingDeviceSerial(sn)}
                      onOpenExportModal={() => setIsExportModalOpen(true)}
                      onNavigateTab={handleSelectTab}
                      batteryLifespanMonths={appSettings.batteryLifespanMonths}
                      batteryWarningMonths={appSettings.batteryWarningMonths}
                      actionQueues={{
                        posFieldPending: isSupabaseConfigured ? pendingByType.pos : outOfSyncWebhooksCount,
                        sbFieldPending: isSupabaseConfigured ? pendingByType.sb : 0,
                        ccPending: isSupabaseConfigured ? ccPending : 0,
                        pushPosPending: unpushedByType.pos,
                        pushSbPending: unpushedByType.sb,
                        lostPos: lostCounts.pos,
                        lostSb: lostCounts.sb,
                        lostSim: lostCounts.sim,
                        loading: isSupabaseConfigured && !pendingFieldSettled,
                      }}
                      serverTotalDevices={useRawServerSummary ? (serverStageSummary ? serverStageSummary.all : serverDeviceTotal) : ppScopedDevices.length}
                      serverStageCounts={
                        useRawServerSummary && serverStageSummary
                          ? {
                              HQ_STOCK: serverStageSummary.hq,
                              BRANCH_RESERVE: serverStageSummary.reserve,
                              CONFIGURING: serverStageSummary.config,
                              COMPLETE: serverStageSummary.complete,
                              FAULTY: serverStageSummary.faulty,
                              LOST: serverStageSummary.lost,
                            }
                          : undefined
                      }
                    />
                  )}

                  {shownTab === 'merchants' && (
                    <MerchantsCrmTab
                      role={role}
                      devices={scopedDevices}
                      allDevices={ppScopedDevices}
                      branches={controlledBranches}
                      activeBranchId={selectedBranch}
                      activeStaff={selectedStaffUser}
                      onOpenWorkflow={(sn) => setEditingDeviceSerial(sn)}
                      onBindDeviceToMerchant={handleBindDeviceToMerchant}
                      onBulkBindDevicesToMerchants={
                        handleBulkBindDevicesToMerchants
                      }
                      onTerminateMerchant={handleTerminateMerchant}
                      onReplaceMerchantDevice={handleReplaceMerchantDevice}
                      theme={theme}
                    />
                  )}

                  {shownTab === 'merchant_history' && (
                    <MerchantHistoryTab
                      onDeleteRecords={handleDeleteHistory}
                      records={ppScopedHistory}
                      branches={controlledBranches}
                      role={role}
                      selectedBranch={selectedBranch}
                      theme={theme}
                      devices={ppScopedDevices}
                      onAddRecord={(rec) => {
                        setHistoricalMerchants((prev) => [rec, ...prev]);
                        addAuditLog(
                          'Merchant History Archived',
                          `Recorded returned MID ${rec.mid} (${rec.merchantName}) with reason: ${rec.returnReason}`
                        );
                        triggerToast(`Historical record for ${rec.merchantName} saved.`);
                      }}
                      onReturnDeviceStock={handleReturnSingleDeviceStock}
                      onSelectDevice={(sn) => setEditingDeviceSerial(sn)}
                      onToast={(msg) => triggerToast(msg)}
                      operatorLabel={operatorLabel}
                    />
                  )}

                  {shownTab === 'requisitions' && (
                    <RequisitionsTab
                      role={role}
                      requisitions={scopedRequisitions}
                      hqDevices={ppScopedDevices}
                      onOpenRequestModal={() => setIsReqModalOpen(true)}
                      onApproveRequisition={handleApproveRequisition}
                      onApproveReturnRequisition={handleApproveReturnRequisition}
                      onRejectRequisition={handleRejectRequisition}
                      onDeleteRequisition={handleDeleteRequisition}
                      onReceiveRequisition={handleReceiveRequisition}
                      theme={theme}
                      onEditRequisition={handleEditRequisition}
                      externalArrangingReq={fulfillingRequisition}
                      externalStagedItems={stagedFulfillmentItems}
                      onClearExternalArranging={() => {
                        setFulfillingRequisition(null);
                        setStagedFulfillmentItems(null);
                      }}
                    />
                  )}


                  {(shownTab === 'inventory_pos' || shownTab === 'inventory_sb') && (() => {
                    const renderUnitsNode = (ctx?: {
                      stockScopeControl?: React.ReactNode;
                      materialSummaryStrip?: React.ReactNode | null;
                      heroControlsContainer?: HTMLElement | null;
                    }) => (
                    <InventoryTab
                      lockType={true}
                      stockScopeControl={ctx?.stockScopeControl}
                      materialSummaryStrip={ctx?.materialSummaryStrip}
                      heroControlsContainer={ctx?.heroControlsContainer}
                      onReturnDevice={(sn) => workflowDrawer.open(sn, 'RETURN')}
                      devices={filteredInventory}
                      allDevices={scopedDevices}
                      branches={phnomPenhBranches}
                      role={role}
                      selectedBranch={selectedBranch}
                      theme={theme}
                      stageFilter={stageFilter}
                      typeFilter={effectiveTypeFilter}
                      branchFilter={branchFilter}
                      searchQuery={searchQuery}
                      onStageFilterChange={setStageFilter}
                      onTypeFilterChange={setTypeFilter}
                      onBranchFilterChange={setBranchFilter}
                      onSearchChange={setSearchQuery}
                      onSelectDevice={(sn) => setEditingDeviceSerial(sn)}
                      onOpenReqModal={() => setIsReqModalOpen(true)}
                      onOpenBatchModal={() => setIsBatchModalOpen(true)}
                      onExportCsv={(st) => handleExportInventoryCsv(st)}
                      onBulkAssignBranch={handleBulkAssignBranch}
                      onReturnToAdminStock={handleReturnToAdminStock}
                      onRequestReturnToAdminStock={handleRequestReturnToAdminStock}
                      onRemoveFromDashboard={handleRemoveFromDashboard}
                      onDeletePermanently={handleDeletePermanently}
                      onRestoreToDashboard={handleRestoreToDashboard}
                      onChangeBattery={(sn) => {
                        const target = deviceBySerialMap.get(sn);
                        if (target) setBatteryModalDevice(target);
                      }}
                      syncingSerials={syncingSerials}
                      fulfillingRequisition={fulfillingRequisition}
                      onConfirmFulfillment={handleConfirmFulfillment}
                      onCancelFulfillment={handleCancelFulfillment}
                      serverTotalDevices={useRawServerSummary ? (serverStageSummary ? serverStageSummary.all : serverDeviceTotal) : undefined}
                      serverArchivedCount={useRawServerSummary ? (serverStageSummary ? serverStageSummary.archived : null) : undefined}
                      serverStageCounts={
                        useRawServerSummary && serverStageSummary
                          ? {
                              HQ_STOCK: serverStageSummary.hq,
                              BRANCH_RESERVE: serverStageSummary.reserve,
                              CONFIGURING: serverStageSummary.config,
                              COMPLETE: serverStageSummary.complete,
                              FAULTY: serverStageSummary.faulty,
                              LOST: serverStageSummary.lost,
                            }
                          : undefined
                      }
                      onFetchServerPage={handleFetchInventoryPage}
                    />
                    );

                    const pipelineBarNode = (
                      <PipelineBar
                        role={role}
                        counts={pipelineCounts}
                        allLabel={productType ? `All ${productType}` : undefined}
                        currentStageFilter={stageFilter}
                        onSelectStage={(st) => {
                          setStageFilter(st);
                          if (activeTab !== stockTabForStage && st !== 'ALL') {
                            setProductView('UNITS');
                            setActiveTab(stockTabForStage);
                          }
                        }}
                        theme={theme}
                        noPadding
                        embedded
                      />
                    );

                    return (
                      <ProductStockPage
                        group={shownTab === 'inventory_pos' ? 'POS' : 'SB'}
                        role={role}
                        branches={phnomPenhBranches}
                        myBranch={selectedBranch}
                        triggerToast={triggerToast}
                        pipelineBar={pipelineBarNode}
                        renderUnits={renderUnitsNode}
                        users={users}
                        excludedSerials={excludedDeviceSerials}
                        push={
                          <PushConfiguringTab
                            hideHero
                            devices={
                              productView === 'PUSH'
                                ? scopedDevices.filter((d) => d.type === (shownTab === 'inventory_pos' ? 'POS Terminal' : 'Sound Box'))
                                : []
                            }
                            lockType={shownTab === 'inventory_pos' ? 'POS Terminal' : 'Sound Box'}
                            branches={phnomPenhBranches}
                            role={role}
                            operatorLabel={operatorLabel || profile?.name || 'System Admin'}
                            onNotifyConfigReady={handleNotifyConfigReady}
                            onSelectDevice={(sn) => setEditingDeviceSerial(sn)}
                            onAssignStaff={handleBulkAssignStaff}
                            regionalGroups={appSettings.telegramRegionalGroups}
                            users={ppActiveUsers}
                            pushedSerials={pushedConfiguringSerials}
                            onMarkPushed={markConfiguringSerialsPushed}
                            onRefreshQueue={handleRefreshConfiguringQueue}
                            theme={theme}
                          />
                        }
                        pushCount={shownTab === 'inventory_pos' ? unpushedByType.pos : unpushedByType.sb}
                        lostCount={shownTab === 'inventory_pos' ? lostCounts.pos : lostCounts.sb}
                        view={productView}
                        onViewChange={setProductView}
                        onLostChanged={refreshLostCounts}
                        devices={scopedDevices}
                        hardwareSummary={{
                          total: pipelineCounts.all,
                          adminStock: pipelineCounts.hq,
                          branchReserve: pipelineCounts.reserve,
                          live: pipelineCounts.config + pipelineCounts.complete,
                        }}
                      />
                    );
                  })()}

                  {shownTab === 'sim_cards' && (
                    <SimCardTab
                      role={role}
                      branches={phnomPenhBranches}
                      myBranch={selectedBranch}
                      devices={ppScopedDevices}
                      users={users}
                      excludedSerials={excludedDeviceSerials}
                      triggerToast={triggerToast}
                      onLostChanged={refreshLostCounts}
                      onUpdateDevice={(sn, u) => {
                        // Manage SIM changes only the unit's SIM number. The unit save needs the full record, so the unit keeps
                        // its stage, branch and merchant exactly as they are (a MID is changed in the unit editor, not here).
                        const d = devices.find((x) => x.serial === sn);
                        const sim = String(u?.customFields?.simCard || '');
                        if (!d || !sim || (d.customFields?.simCard || '') === sim) return;
                        handleSaveWorkflow(sn, {
                          stage: d.stage, branchId: d.branchId, staff: d.staff || '', merchantName: d.merchantName || '', merchantPhone: d.merchantPhone,
                          location: d.location, address: d.address, mid: d.mid || '', tid: d.tid || '', deployedDate: d.deployedDate,
                          batteryInstalledDate: d.batteryInstalledDate, deploymentStatus: d.deploymentStatus, stockStatus: d.stockStatus,
                          customFields: { ...(d.customFields || {}), simCard: sim },
                          note: `SIM card ${sim} recorded (Manage SIM)`,
                        });
                      }}
                    />
                  )}

                  {shownTab === 'branches' && (
                    <BranchesTab
                      branches={controlledBranches}
                      devices={ppScopedDevices}
                      users={ppBranchStaff}
                      role={role}
                      theme={theme}
                      activeBranchId={selectedBranch}
                      onSelectBranchFilter={(bCode) => {
                        setBranchFilter(bCode);
                        setActiveTab('inventory_pos');
                      }}
                      onOpenNewBranchModal={() => {
                        setEditingBranch(null);
                        setBranchCodeInput('');
                        setBranchNameInput('');
                        setBranchStaffInput('');
                        setIsNewBranchModalOpen(true);
                      }}
                      onOpenEditBranchModal={(b) => {
                        setEditingBranch(b);
                        setBranchCodeInput(b.code);
                        setBranchNameInput(b.name);
                        setBranchStaffInput(b.staff.join(', '));
                        setIsNewBranchModalOpen(true);
                      }}
                      onSaveBranch={(b, updates) => saveBranchRecord(b, b.code, updates.name, updates.staff)}
                      onSelectDevice={(sn) => setEditingDeviceSerial(sn)}
                    />
                  )}

                  {shownTab === 'audit_log' && (
                    <AuditLogTab
                      auditLogs={auditLogs}
                      role={role}
                      theme={theme}
                      onToast={(msg) => triggerToast(msg)}
                      loadServerLogs={isSupabaseConfigured ? loadServerAuditLogs : undefined}
                    />
                  )}

                  {(shownTab === 'users' || shownTab === 'iam') && isSupabaseConfigured && (
                    <StaffAccountsTab
                      role={role}
                      branches={phnomPenhBranches}
                      triggerToast={triggerToast}
                      onStaffUpdated={reloadStaffAccounts}
                      onlineOperators={onlineOperators}
                      currentEmpId={profile?.emp_id}
                      allBranches={branches}
                    />
                  )}
                  {(shownTab === 'users' || shownTab === 'iam') && !isSupabaseConfigured && (
                    <IamUsersTab
                      users={users}
                      branches={branches}
                      role={role}
                      theme={theme}
                      onlineOperators={onlineOperators}
                      onOpenUserModal={(u) => {
                        if (u) {
                          setEditingUser(u);
                          setUserEmpIdInput(u.empId);
                          setUserNameInput(u.name);
                          setUserTitleInput(u.position);
                          setUserBranchInput(u.branchId);
                          setUserRoleInput(u.accessRole);
                          setUserStatusInput(u.status);
                          setUserPasswordInput(u.password || '');
                        } else {
                          setEditingUser(null);
                          setUserEmpIdInput('');
                          setUserNameInput('');
                          setUserTitleInput('MS Officer');
                          setUserBranchInput('105');
                          setUserRoleInput('BRANCH');
                          setUserStatusInput('Operating');
                          setUserPasswordInput('');
                        }
                        setIsUserModalOpen(true);
                      }}
                      onUpdateStatus={(uid, st) => {
                        setUsers((prev) =>
                          prev.map((u) =>
                            u.uid === uid ? { ...u, status: st } : u
                          )
                        );
                        addAuditLog(
                          'IAM Status Updated',
                          `Updated user ${uid} status to ${st}`
                        );
                      }}
                      onDeleteUser={(uid) => {
                        setUsers((prev) => prev.filter((u) => u.uid !== uid));
                        addAuditLog(
                          'IAM Account Deleted',
                          `Deleted user account ${uid}`
                        );
                      }}
                      onBulkUpdateStatus={(uids, st) => {
                        setUsers((prev) =>
                          prev.map((u) =>
                            uids.includes(u.uid) ? { ...u, status: st } : u
                          )
                        );
                        addAuditLog(
                          'Bulk IAM Status',
                          `Bulk updated ${uids.length} users to ${st}`
                        );
                      }}
                      onBulkDeleteUsers={(uids) => {
                        setUsers((prev) =>
                          prev.filter((u) => !uids.includes(u.uid))
                        );
                        addAuditLog(
                          'Bulk IAM Delete',
                          `Bulk deleted ${uids.length} user accounts`
                        );
                      }}
                    />
                  )}

                  {(shownTab === 'mobile_sync' || shownTab === 'mobile_sync_sb') && isSupabaseConfigured && (
                    <FieldReviewTab
                      role={role}
                      branches={branches}
                      devices={devices}
                      triggerToast={triggerToast}
                      onApplied={() => {
                        // the live feed brings the changed units and history; verify the scoped waiting count
                        countPendingFieldEventsByType(appSettings.phoneReviewScope || 'PHNOM_PENH', branches).then(
                          (c) => c !== null && applyPendingByType(c)
                        );
                      }}
                      onOpenWorkflow={(sn) => setEditingDeviceSerial(sn)}
                      scope={appSettings.phoneReviewScope || 'PHNOM_PENH'}
                      onPendingCountChange={applyPendingByType}
                      deviceType={shownTab === 'mobile_sync_sb' ? 'Sound Box' : 'POS Terminal'}
                    />
                  )}
                  {shownTab === 'mobile_sync_khqr' && isSupabaseConfigured && (
                    <KhqrReviewTab
                      role={role}
                      branches={branches}
                      triggerToast={triggerToast}
                    />
                  )}
                  {shownTab === 'kpi_performance' && (
                    <KpiPerformanceTab
                      role={role}
                      userBranchId={selectedBranch}
                      branches={branches}
                      users={users}
                      triggerToast={triggerToast}
                      onNavigateToSettings={(subTab) => {
                        if (subTab) setSettingsSubTab(subTab as SettingsSubTab);
                        setActiveTab('settings');
                      }}
                    />
                  )}
                  {shownTab === 'back_office_kpi' && isSupabaseConfigured && (
                    <BackOfficeKpiTab
                      role={role}
                      triggerToast={triggerToast}
                      onOpenKpiSettings={() => {
                        setSettingsSubTab('kpi' as SettingsSubTab);
                        setActiveTab('settings');
                      }}
                      onOpenKpiPerformance={() => setActiveTab('kpi_performance')}
                    />
                  )}
                  {shownTab === 'mobile_sync_cc' && isSupabaseConfigured && (
                    <CreditCardReviewTab
                      role={role}
                      branches={branches}
                      triggerToast={triggerToast}
                      onPendingChange={setCcPending}
                    />
                  )}
                  {shownTab === 'mobile_sync_visit' && isSupabaseConfigured && (
                    <MerchantVisitTab
                      role={role}
                      branches={branches}
                      triggerToast={triggerToast}
                    />
                  )}
                  {(shownTab === 'mobile_sync' || shownTab === 'mobile_sync_sb' || shownTab === 'mobile_sync_khqr' || shownTab === 'mobile_sync_cc' || shownTab === 'mobile_sync_visit') && !isSupabaseConfigured && (
                    <MobileSyncTab
                      devices={devices}
                      branches={branches}
                      activeBranchId={selectedBranch}
                      activeStaff={selectedStaffUser}
                      webhookEvents={webhookEvents}
                      sseConnected={sseConnected}
                      onTriggerMobileSync={handleTriggerMobileSync}
                      onReconcileWebhookEvents={handleReconcileWebhookEvents}
                      onReplaceDevice={handleReplaceDevice}
                      onOpenWorkflow={(sn) => setEditingDeviceSerial(sn)}
                      theme={theme}
                    />
                  )}

                  {shownTab === 'brand_logo' && (
                    <LogoPageTab
                      appSettings={appSettings}
                      onUpdateAppSettings={setAppSettings}
                      triggerToast={triggerToast}
                      addAuditLog={addAuditLog}
                      theme={theme}
                    />
                  )}

                  {shownTab === 'settings' && role === 'SUPER_ADMIN' && (
                    <SettingsTab
                      settings={appSettings}
                      onUpdateSettings={(newSettings) => {
                        setAppSettings(newSettings);
                        addAuditLog(
                          'System Settings Updated',
                          'Super Admin updated operational policies, prefix rules and hardware timeouts'
                        );
                        triggerToast('System settings and policy configuration saved.');
                      }}
                      role={role}
                      theme={theme}
                      onToast={(msg) => triggerToast(msg)}
                      onExportBackup={handleExportBackup}
                      onImportBackup={handleImportBackup}
                      onResetData={() => {
                        // (22 Oct 2026) with the shared database this clears only this browser's saved settings; the
                        // stock, requests and history on the server are not touched
                        if (isSupabaseConfigured) { clearLocalCaches(); try { localStorage.removeItem(STORAGE_KEY_SETTINGS); } catch {} }
                        else localStorage.clear();
                        window.location.reload();
                      }}
                      sharedDatabase={isSupabaseConfigured}
                      initialSubTab={settingsSubTab}
                      onSubTabChange={(st) => setSettingsSubTab(st)}
                      branches={branches}
                      addAuditLog={addAuditLog}
                      onUpdateAppSettings={setAppSettings}
                    />
                  )}

                  {shownTab === 'settings' && role !== 'SUPER_ADMIN' && (
                    <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm max-w-lg mx-auto my-12">
                      <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto mb-3">
                        <Lock className="w-6 h-6" />
                      </div>
                      <h2 className="text-base font-extrabold text-slate-800 dark:text-white">
                        Access Restricted
                      </h2>
                      <p className="text-xs text-slate-500 mt-1">
                        System configuration and security settings are restricted to Super Admin role only.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('dashboard')}
                        className="mt-4 px-4 py-2 rounded-xl bg-[#eaf4f2] hover:bg-[#d5eae6] text-[#1d5c55] hover:text-[#144741] border border-[#c3e0da] hover:border-[#9fd0c7] text-xs font-bold transition cursor-pointer"
                      >
                        Return to Dashboard
                      </button>
                    </div>
                  )}
                  </Suspense>
                  </ErrorBoundary>
              </div>
            </main>
          </div>

          {/* Mandatory Copyright Footer at Bottom */}
          <footer className="mx-4 sm:mx-6 mt-8 pt-5 pb-4 border-t border-slate-200/90 text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="text-[11px] font-mono text-slate-500">
              Copyright © In-Store Management Portal 2026
            </div>
            <div className="flex items-center gap-4 text-[11px] font-mono text-slate-500">
              <span
                className="inline-flex items-center gap-1.5"
                title={`${controlledBranches.length} Phnom Penh · ${Math.max(0, connectedBranchCount - controlledBranches.length)} Regional`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                {connectedBranchCount} Branch Codes Connected
              </span>
              {!isSupabaseConfigured && (
                <>
                  <span>·</span>
                  <span className="text-slate-500">Local preview (not shared)</span>
                </>
              )}
            </div>
          </footer>
        </div>

      {/* Modals */}
        {/* Classic Batch Upload & Stock Intake Modal */}
        <AnimatePresence>
          {isBatchModalOpen && (
            <Suspense fallback={null}>
              <BatchUploadModal
                isOpen={isBatchModalOpen}
                onClose={() => setIsBatchModalOpen(false)}
                branches={branches}
                users={users}
                existingDevices={devices}
                onCommitBatch={handleCommitBatch}
                activeBranchId={selectedBranch}
                theme={theme}
                operatorLabel={operatorLabel}
                deviceKind={productType}
              />
            </Suspense>
          )}
        </AnimatePresence>

        {/* Classic Request Stock Modal (Triggers Alert Notification) */}
        {isReqModalOpen && (
          <Suspense fallback={null}>
            <RequestStockModal
              isOpen={isReqModalOpen}
              onClose={() => setIsReqModalOpen(false)}
              branches={phnomPenhBranches}
              activeBranchId={selectedBranch}
              onSubmitRequest={handleSubmitStockRequest}
              theme={theme}
              role={role}
              operatorLabel={operatorLabel}
            />
          </Suspense>
        )}

        {traceQuery && (
          <Suspense fallback={null}>
            <TraceModal
              query={traceQuery}
              devices={scopedDevices}
              history={ppScopedHistory}
              requisitions={scopedRequisitions}
              isAdmin={role === 'SUPER_ADMIN' || role === 'ADMIN'}
              onOpenDevice={(sn) => setEditingDeviceSerial(sn)}
              onClose={() => setTraceQuery('')}
            />
          </Suspense>
        )}

        {/* Session Lock Modal moved outside blurred container */}

        {/* Workflow & Serial Cycle History Modal (eagerly mounted so open + close transitions glide identically to ManageSimModal) */}
        <WorkflowDrawerHost
          deviceBySerialMap={deviceBySerialMap}
          branches={phnomPenhBranches}
          users={ppActiveUsers}
          role={role}
          theme={theme}
          onSave={(sn, u) => { workflowDrawer.clearPreset(); handleSaveWorkflow(sn, u); }}
          onDeletePermanently={(sn) => handleDeletePermanently([sn])}
          onReturnToAdminStock={(sn, reason) =>
            handleReturnToAdminStock([sn], reason)
          }
          onRequestReturnToAdminStock={(sn, reason) =>
            handleRequestReturnToAdminStock([sn], reason)
          }
          onReturnToBranchReserve={(sn, branchId, reason) =>
            handleReturnToBranchReserve([sn], branchId, reason)
          }
          onRemoveFromDashboard={(sn, reason) =>
            handleRemoveFromDashboard([sn], reason)
          }
          onChangeBattery={(dev) => setBatteryModalDevice(dev)}
          customFields={appSettings.customFields}
          onRenameSerial={handleRenameSerial}
          onNotifyConfigReady={handleNotifyConfigReady}
          operatorLabel={operatorLabel}
        />

        {/* POS Terminal Change Battery Modal (24-Month Lifespan Replacement) */}
        {batteryModalDevice && (
          <Suspense fallback={null}>
            <ChangeBatteryModal
              device={batteryModalDevice}
              onClose={() => setBatteryModalDevice(null)}
              onConfirm={handleConfirmChangeBattery}
              theme={theme}
            />
          </Suspense>
        )}

        {/* Export Data Modal */}
        {isExportModalOpen && (
          <Suspense fallback={null}>
            <ExportDataModal
              isOpen={isExportModalOpen}
              onClose={() => setIsExportModalOpen(false)}
              devices={ppScopedDevices}
              requisitions={scopedRequisitions}
              users={ppActiveUsers}
              auditLogs={auditLogs}
              theme={theme}
              onToast={(msg) => triggerToast(msg)}
              role={role}
            />
          </Suspense>
        )}

      {/* Branch Code Create/Edit Drawer */}
      <AnimatePresence>
        {isNewBranchModalOpen && (
          <RightDrawerFrame
            onClose={() => setIsNewBranchModalOpen(false)}
            ariaLabel={editingBranch ? `Edit Branch Code ${editingBranch.code}` : 'Add New Branch Code'}
          >
            <div className={SIM_HEADER_CLS}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={SIM_ICON_BOX_CLS}>
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-black text-white leading-tight truncate">
                        {editingBranch
                          ? `Edit Branch Code ${editingBranch.code}`
                          : 'Add New Branch Code'}
                      </h3>
                      <span className={SIM_HEADER_TAG_CLS}>
                        {editingBranch ? 'Update Branch' : 'New Branch'}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-white/75 mt-0.5 truncate">
                      Configure branch custody code, official name &amp; assigned staff roster
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsNewBranchModalOpen(false)}
                  className={SIM_CLOSE_BTN_CLS}
                  aria-label="Close drawer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveBranch} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className={`${SIM_BODY_CLS} space-y-4`}>
                <div className={`${SIM_CARD_CLS} space-y-3.5`}>
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                    Branch Identity &amp; Staff Assignment
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Branch Code
                    </label>
                    <input
                      type="text"
                      required
                      disabled={Boolean(editingBranch)}
                      value={branchCodeInput}
                      onChange={(e) => setBranchCodeInput(e.target.value)}
                      placeholder="e.g. 505"
                      className="w-full px-3 py-2 rounded-xl text-xs font-mono border disabled:opacity-60 bg-slate-50 border-slate-200 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Branch Name
                    </label>
                    <input
                      type="text"
                      required
                      value={branchNameInput}
                      onChange={(e) => setBranchNameInput(e.target.value)}
                      placeholder="Branch Name"
                      className="w-full px-3 py-2 rounded-xl text-xs border bg-slate-50 border-slate-200 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Assigned Staff (Comma Separated)
                    </label>
                    <input
                      type="text"
                      value={branchStaffInput}
                      onChange={(e) => setBranchStaffInput(e.target.value)}
                      placeholder="e.g. SOK Dara (27811), NI Oudomroth (10811)"
                      className="w-full px-3 py-2 rounded-xl text-xs border bg-slate-50 border-slate-200 text-slate-900"
                    />
                  </div>
                </div>
              </div>

              <div className={SIM_FOOTER_CLS}>
                <button
                  type="button"
                  onClick={() => setIsNewBranchModalOpen(false)}
                  className={SIM_BTN_CANCEL_CLS}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={SIM_BTN_PRIMARY_CLS}
                >
                  Save Branch Code
                </button>
              </div>
            </form>
          </RightDrawerFrame>
        )}
      </AnimatePresence>

      {/* User Account Drawer */}
      <AnimatePresence>
        {isUserModalOpen && (
          <RightDrawerFrame
            onClose={() => { setIsUserModalOpen(false); setEditingUser(null); }}
            ariaLabel={editingUser ? 'Update IAM Account & Role' : 'Create IAM Account'}
          >
            <div className={SIM_HEADER_CLS}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={SIM_ICON_BOX_CLS}>
                    <Users className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-black text-white leading-tight truncate">
                        {editingUser ? 'Update IAM Account & Role' : 'Create IAM Account'}
                      </h3>
                      <span className={SIM_HEADER_TAG_CLS}>
                        {editingUser ? editingUser.empId : 'New Account'}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-white/75 mt-0.5 truncate">
                      Manage workstation role permissions, branch assignment &amp; credentials
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setIsUserModalOpen(false); setEditingUser(null); }}
                  className={SIM_CLOSE_BTN_CLS}
                  aria-label="Close drawer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveUser} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className={`${SIM_BODY_CLS} space-y-4`}>
                <div className={`${SIM_CARD_CLS} space-y-3.5`}>
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                    1. Identity &amp; Role Assignment
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Employee ID
                      </label>
                      <input
                        type="text"
                        required
                        value={userEmpIdInput}
                        onChange={(e) => setUserEmpIdInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-xs font-mono border bg-slate-50 border-slate-200 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        System Role
                      </label>
                      <select
                        value={userRoleInput}
                        onChange={(e) =>
                          setUserRoleInput(e.target.value as UserRole)
                        }
                        className="w-full px-3 py-2 rounded-xl text-xs font-normal border bg-slate-50 border-slate-200 text-slate-900"
                      >
                        <option value="SUPER_ADMIN">SUPER ADMIN</option>
                        <option value="ADMIN">ADMIN HQ</option>
                        <option value="BRANCH">BRANCH STAFF</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={userNameInput}
                      onChange={(e) => setUserNameInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl text-xs border bg-slate-50 border-slate-200 text-slate-900"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Branch Code &amp; Name
                      </label>
                      <select
                        value={userBranchInput}
                        onChange={(e) => setUserBranchInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-xs font-normal border bg-slate-50 border-slate-200 text-slate-900"
                      >
                        {branches.map((b) => (
                          <option key={b.code} value={b.code}>
                            Branch Code {b.code} — {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Status
                      </label>
                      <select
                        value={userStatusInput}
                        onChange={(e) =>
                          setUserStatusInput(e.target.value as UserStatus)
                        }
                        className="w-full px-3 py-2 rounded-xl text-xs font-normal border bg-slate-50 border-slate-200 text-slate-900"
                      >
                        <option value="Operating">Operating</option>
                        <option value="Pending">Pending</option>
                        <option value="Suspended">Suspended</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className={`${SIM_CARD_CLS} space-y-2`}>
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                    2. Workstation Security
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      Workstation Password {editingUser ? '(Leave blank to retain current)' : ''}
                    </label>
                    <input
                      type="text"
                      value={userPasswordInput}
                      onChange={(e) => setUserPasswordInput(e.target.value)}
                      placeholder={editingUser ? 'Enter new password or leave blank' : 'Defaults to Staff ID if left blank'}
                      className="w-full px-3 py-2 rounded-xl text-xs font-mono font-bold border bg-slate-50 border-slate-200 text-slate-900"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      Defaults to the same Staff ID if left blank. Can be customized by Super Admin.
                    </p>
                  </div>
                </div>
              </div>

              <div className={SIM_FOOTER_CLS}>
                <button
                  type="button"
                  onClick={() => { setIsUserModalOpen(false); setEditingUser(null); }}
                  className={SIM_BTN_CANCEL_CLS}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={SIM_BTN_PRIMARY_CLS}
                >
                  Save Account
                </button>
              </div>
            </form>
          </RightDrawerFrame>
        )}
      </AnimatePresence>
    </div>

      {/* Operator Session Lock Modal rendered outside blurred container to guarantee pointer events */}
      {isSessionLocked && (
        <SessionLockModal
          isOpen={isSessionLocked}
          onUnlock={() => {
            unlockWorkstation();
            setIsSessionLocked(false);
            addAuditLog('Session Security Unlock', 'Workstation unlocked successfully via operator security PIN');
            triggerToast('Workstation unlocked. Welcome back.');
          }}
          operatorName={
            role === 'BRANCH' ? selectedStaffUser : activeAdminStaff
          }
          operatorRole={
            role === 'BRANCH'
              ? `Branch Staff · Branch ${selectedBranch}`
              : 'System Administrator'
          }
          theme={theme}
          onSignOut={() => {
            clearInventoryCache();
            clearMaterialsCache();
            clearWorkstationLock();
            notifySessionSignOut();
            setIsSessionLocked(false);
            setIsAuthenticated(false);
          }}
        />
      )}
    </>
  );
}

/** (18 Nov 2026) The Manage drawer of a POS Terminal / Sound Box: only this re-renders when a unit is opened or closed. */
type WorkflowHostProps = Omit<React.ComponentProps<typeof WorkflowModal>, 'device' | 'isOpen' | 'onClose' | 'preset'> & { deviceBySerialMap: Map<string, Device> };
const WorkflowDrawerHost: React.FC<WorkflowHostProps> = React.memo(({ deviceBySerialMap, ...rest }) => {
  const { serial, preset } = useWorkflowDrawer();
  const device = serial ? deviceBySerialMap.get(serial) || null : null;
  return <WorkflowModal {...rest} device={device} isOpen={Boolean(device)} preset={preset} onClose={workflowDrawer.close} />;
});

export default App;
