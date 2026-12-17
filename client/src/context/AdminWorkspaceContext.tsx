// Persistent Admin Google Workspace context managing continuous Sheets & Gmail sessions, live auto-syncing, and automated order confirmation emails across tab switches.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AuthUser } from '../lib/api';
import {
  buildCombinedWasteExportRows,
  fetchOrdersExportRows,
  getTodayIsoDate,
  subscribeAllWasteRecords,
} from '../lib/firestoreApi';
import {
  buildOrderConfirmationEmailContent,
  createGmailDraft,
  getGmailMessageDetail,
  getGmailProfile,
  listGmailMessages,
  sendGmailMessage,
  setGmailMessageReadState,
  trashGmailMessage,
  type GmailFolderId,
  type GmailMessageDetail,
  type GmailMessageSummary,
  type GmailProfile,
  type GmailSendPayload,
} from '../lib/googleGmail';
import {
  createMealoSpreadsheet,
  extractSpreadsheetId,
  getSpreadsheetMetadata,
  listUserSpreadsheets,
  readSheetValues,
  syncRowsToSheetTab,
  type DriveSpreadsheetItem,
  type SpreadsheetMetadata,
} from '../lib/googleSheets';
import { fetchAdminPaymentLedger } from '../lib/paymentClient';
import type {
  AdminPaymentLedgerResponse,
  MenuItem,
  MerchantSettlementAccount,
  OrderRecord,
  PaymentTransactionRecord,
  WasteRecord,
} from '../lib/types';
import {
  claimGmailOrderDispatch,
  fetchOrderEmailStatus,
  fetchWorkspaceSettings,
  releaseGmailOrderDispatch,
  updateWorkspaceSettings,
  type OrderEmailDispatchRecord,
  type WorkspaceSettings,
} from '../lib/workspaceClient';
import { useAuth } from './AuthContext';
import { useLanguage } from './LanguageContext';

const EMAIL_BASIC_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WORKSPACE_PREFS_STORAGE_KEY = 'mealo_admin_workspace_prefs_v1';

interface PersistedWorkspacePrefs {
  gmailAutoOrderEmail?: boolean;
  gmailAutoEnabledAt?: string;
  gmailAutoExplicitlyDisabled?: boolean;
  sheetsAutoSync?: boolean;
  sheetsExplicitlyDisabled?: boolean;
  spreadsheetId?: string;
  spreadsheetTitle?: string;
  spreadsheetUrl?: string;
  updatedAt?: string;
}

function readPersistedWorkspacePrefs(uid?: string | null): PersistedWorkspacePrefs | null {
  if (typeof window === 'undefined') return null;
  const keys = uid ? [`${WORKSPACE_PREFS_STORAGE_KEY}_${uid}`, WORKSPACE_PREFS_STORAGE_KEY] : [WORKSPACE_PREFS_STORAGE_KEY];
  for (const key of keys) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as PersistedWorkspacePrefs;
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }
  return null;
}

function writePersistedWorkspacePrefs(uid: string | null | undefined, patch: PersistedWorkspacePrefs): void {
  if (typeof window === 'undefined') return;
  const existing = readPersistedWorkspacePrefs(uid) ?? {};
  const merged: PersistedWorkspacePrefs = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  const serialized = JSON.stringify(merged);
  const keys = uid ? [`${WORKSPACE_PREFS_STORAGE_KEY}_${uid}`, WORKSPACE_PREFS_STORAGE_KEY] : [WORKSPACE_PREFS_STORAGE_KEY];
  for (const key of keys) {
    try {
      window.localStorage.setItem(key, serialized);
    } catch {
      // Ignore storage write errors.
    }
  }
}

function prefsToWorkspaceSettings(prefs: PersistedWorkspacePrefs): WorkspaceSettings {
  return {
    spreadsheetId: prefs.spreadsheetId || '',
    spreadsheetTitle: prefs.spreadsheetTitle || '',
    spreadsheetUrl: prefs.spreadsheetUrl || '',
    sheetsAutoSync: Boolean(prefs.sheetsAutoSync) && !prefs.sheetsExplicitlyDisabled,
    gmailAutoOrderEmail: Boolean(prefs.gmailAutoOrderEmail) && !prefs.gmailAutoExplicitlyDisabled,
    gmailAutoEnabledAt: prefs.gmailAutoEnabledAt || '',
    lastSheetsSyncAt: '',
    updatedAt: prefs.updatedAt || '',
  };
}

export function buildMenuExportRows(menuItems: MenuItem[]): string[][] {
  const header = [
    'Item ID',
    'Name (EN)',
    'Name (HI)',
    'Category (EN)',
    'Category (HI)',
    'Item Type',
    'Prep Time (min)',
    'Price (INR)',
    'Out of Stock',
    'Available',
    'Active',
    'Description',
  ];
  return [
    header,
    ...menuItems.map((item) => {
      const isOutOfStock = Boolean(item.out_of_stock) || item.is_available === 0;
      return [
        item.id,
        item.name_en,
        item.name_hi,
        item.category_en,
        item.category_hi,
        item.item_type === 'made_to_order' ? 'Made to Order' : 'Ready to Serve',
        item.item_type === 'made_to_order' ? String(item.prep_time_minutes) : '0 (Instant)',
        String(item.price),
        isOutOfStock ? 'ON' : 'OFF',
        isOutOfStock ? 'No' : 'Yes',
        item.is_active === 1 ? 'Yes' : 'No',
        item.description || '',
      ];
    }),
  ];
}

export function buildPaymentExportRows(
  transactions: PaymentTransactionRecord[]
): Array<Array<string | number>> {
  const header = [
    'Transaction ID',
    'Order Number',
    'Channel',
    'Method',
    'Payment Ref / UTR',
    'Amount (INR)',
    'Status',
    'Student Name',
    'Campus ID',
    'Settled Account',
    'Bank',
    'Account Last 4',
    'IFSC',
    'UPI ID',
    'Timestamp',
  ];
  return [
    header,
    ...transactions.map((tx) => [
      tx.id,
      tx.order_number,
      tx.payment_channel,
      tx.payment_method,
      tx.payment_ref,
      tx.amount,
      tx.status,
      tx.customer_name,
      tx.campus_id || '',
      tx.settled_to_name,
      tx.settled_to_bank,
      tx.settled_to_account_last4,
      tx.settled_to_ifsc,
      tx.settled_to_upi,
      tx.created_at,
    ]),
  ];
}

interface AdminWorkspaceContextValue {
  hasWorkspaceToken: boolean;
  isConnectingWorkspace: boolean;
  workspaceSettings: WorkspaceSettings | null;
  emailConfigured: boolean;
  emailDispatches: OrderEmailDispatchRecord[];
  needsResumePrompt: boolean;
  resumeWorkspaceSession: (forceRefresh?: boolean) => Promise<void>;
  disconnectWorkspace: () => Promise<void>;
  runWithGoogleToken: <T>(operation: (token: string) => Promise<T>) => Promise<T>;

  // Google Sheets shared persistent state
  spreadsheets: DriveSpreadsheetItem[];
  isLoadingSpreadsheets: boolean;
  sheetsSearchQuery: string;
  setSheetsSearchQuery: (q: string) => void;
  selectedMeta: SpreadsheetMetadata | null;
  selectedTab: string;
  setSelectedTab: (tab: string) => void;
  sheetRows: string[][];
  isLoadingMeta: boolean;
  isLoadingRows: boolean;
  isAutoSyncing: boolean;
  autoSyncError: string | null;
  lastSyncedTabCounts: { orders: number; menu: number; waste: number; payments: number } | null;
  loadSpreadsheets: (queryText?: string) => Promise<void>;
  loadSheetTabRows: (spreadsheetId: string, tabTitle: string) => Promise<void>;
  selectSpreadsheet: (spreadsheetId: string) => Promise<SpreadsheetMetadata>;
  linkSpreadsheetByInput: (urlOrId: string) => Promise<SpreadsheetMetadata>;
  linkAndEnableAutoSync: (spreadsheetId: string) => Promise<SpreadsheetMetadata>;
  createAndLinkSpreadsheet: (title: string) => Promise<{
    metadata: SpreadsheetMetadata;
    syncedOrderCount: number;
  }>;
  syncSingleDatasetNow: (
    dataset: 'orders' | 'menu' | 'waste' | 'payments',
    rows: Array<Array<string | number | boolean | null | undefined>>,
    spreadsheetId?: string,
    tabTitleOverride?: string
  ) => Promise<SpreadsheetMetadata>;
  syncAllTabsNow: (forceAll?: boolean, metaOverride?: SpreadsheetMetadata) => Promise<void>;
  setSheetsAutoSyncEnabled: (enabled: boolean) => Promise<void>;

  // Gmail shared persistent state
  gmailProfile: GmailProfile | null;
  gmailFolder: GmailFolderId;
  gmailSearchInput: string;
  setGmailSearchInput: (q: string) => void;
  gmailAppliedSearch: string;
  setGmailAppliedSearch: (q: string) => void;
  gmailMessages: GmailMessageSummary[];
  gmailNextPageToken: string | null;
  isLoadingMailbox: boolean;
  isLoadingMoreMailbox: boolean;
  selectedMessageId: string | null;
  selectedDetail: GmailMessageDetail | null;
  isLoadingDetail: boolean;
  gmailAutoSentCount: number;
  gmailAutoError: string | null;
  loadMailbox: (targetFolder: GmailFolderId, targetQuery: string) => Promise<void>;
  loadMoreMessages: () => Promise<void>;
  selectGmailMessage: (messageId: string) => Promise<void>;
  changeGmailFolder: (nextFolder: GmailFolderId) => void;
  sendGmailAction: (payload: GmailSendPayload) => Promise<void>;
  createDraftAction: (payload: GmailSendPayload) => Promise<void>;
  trashGmailAction: (messageId: string) => Promise<void>;
  toggleGmailReadAction: (messageId: string, markAsRead: boolean) => Promise<void>;
  setGmailAutoOrderEmailEnabled: (enabled: boolean) => Promise<void>;
  sendOrderReceiptViaGmailNow: (order: OrderRecord) => Promise<boolean>;
}

const AdminWorkspaceContext = createContext<AdminWorkspaceContextValue | null>(null);

interface AdminWorkspaceProviderProps {
  children: ReactNode;
  users: AuthUser[];
  orders: OrderRecord[];
  menuItems: MenuItem[];
  paymentLedger: AdminPaymentLedgerResponse | null;
  merchant: MerchantSettlementAccount | null;
}

export function AdminWorkspaceProvider({
  children,
  users,
  orders,
  menuItems,
  paymentLedger,
  merchant,
}: AdminWorkspaceProviderProps) {
  const {
    user,
    hasWorkspaceToken,
    authorizeGoogleWorkspace,
    clearGoogleAccessToken,
    getIdToken,
  } = useAuth();
  const { language, t } = useLanguage();

  const [isConnectingWorkspace, setIsConnectingWorkspace] = useState(false);
  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettings | null>(() => {
    if (user?.role !== 'admin') return null;
    const prefs = readPersistedWorkspacePrefs(user.uid);
    return prefs ? prefsToWorkspaceSettings(prefs) : null;
  });
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [emailDispatches, setEmailDispatches] = useState<OrderEmailDispatchRecord[]>([]);

  // Sheets persistent state
  const [spreadsheets, setSpreadsheets] = useState<DriveSpreadsheetItem[]>([]);
  const [isLoadingSpreadsheets, setIsLoadingSpreadsheets] = useState(false);
  const [sheetsSearchQuery, setSheetsSearchQuery] = useState('');
  const [selectedMeta, setSelectedMeta] = useState<SpreadsheetMetadata | null>(null);
  const [selectedTab, setSelectedTab] = useState('');
  const [sheetRows, setSheetRows] = useState<string[][]>([]);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [isLoadingRows, setIsLoadingRows] = useState(false);
  const [isAutoSyncing, setIsAutoSyncing] = useState(false);
  const [autoSyncError, setAutoSyncError] = useState<string | null>(null);
  const [lastSyncedTabCounts, setLastSyncedTabCounts] = useState<{
    orders: number;
    menu: number;
    waste: number;
    payments: number;
  } | null>(null);

  // Gmail persistent state
  const [gmailProfile, setGmailProfile] = useState<GmailProfile | null>(null);
  const [gmailFolder, setGmailFolder] = useState<GmailFolderId>('INBOX');
  const [gmailSearchInput, setGmailSearchInput] = useState('');
  const [gmailAppliedSearch, setGmailAppliedSearch] = useState('');
  const [gmailMessages, setGmailMessages] = useState<GmailMessageSummary[]>([]);
  const [gmailNextPageToken, setGmailNextPageToken] = useState<string | null>(null);
  const [isLoadingMailbox, setIsLoadingMailbox] = useState(false);
  const [isLoadingMoreMailbox, setIsLoadingMoreMailbox] = useState(false);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<GmailMessageDetail | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [gmailAutoSentCount, setGmailAutoSentCount] = useState(0);
  const [gmailAutoError, setGmailAutoError] = useState<string | null>(null);

  // Live background sync signals
  const [firestoreWasteTick, setFirestoreWasteTick] = useState(0);
  const [pollTick, setPollTick] = useState(0);
  const lastTabSignaturesRef = useRef<Record<string, string>>({});
  const syncInFlightRef = useRef(false);
  const gmailClaimInFlightRef = useRef<Set<string>>(new Set());
  const selectedTabRef = useRef(selectedTab);
  selectedTabRef.current = selectedTab;

  const userEmailById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      if (u.email) {
        map.set(u.uid, u.email);
        map.set(u.id, u.email);
      }
    }
    return map;
  }, [users]);

  const runWithGoogleToken = useCallback(
    async <T,>(operation: (token: string) => Promise<T>): Promise<T> => {
      const token = await authorizeGoogleWorkspace(false);
      try {
        return await operation(token);
      } catch (err) {
        if (err instanceof Error && err.message === 'google_token_expired') {
          clearGoogleAccessToken();
          const refreshed = await authorizeGoogleWorkspace(true);
          return await operation(refreshed);
        }
        throw err;
      }
    },
    [authorizeGoogleWorkspace, clearGoogleAccessToken]
  );

  // Load persisted workspace settings & dispatch log from SQLite on mount, reconciling with non-secret local preferences so enabled toggles stay ON until manually disabled.
  useEffect(() => {
    if (!user || user.role !== 'admin') return;
    const localPrefs = readPersistedWorkspacePrefs(user.uid);
    if (localPrefs) {
      setWorkspaceSettings((prev) => prev ?? prefsToWorkspaceSettings(localPrefs));
    }

    let cancelled = false;
    void getIdToken().then(async (idToken) => {
      if (!idToken || cancelled) return;
      const [wsRes, emailRes] = await Promise.all([
        fetchWorkspaceSettings(idToken),
        fetchOrderEmailStatus(idToken),
      ]);
      if (cancelled) return;

      if (wsRes?.settings) {
        const serverSettings = wsRes.settings;
        const latestLocal = readPersistedWorkspacePrefs(user.uid);
        const restoreUpdates: Parameters<typeof updateWorkspaceSettings>[1] = {};

        if (
          !serverSettings.gmailAutoOrderEmail &&
          latestLocal?.gmailAutoOrderEmail === true &&
          latestLocal.gmailAutoExplicitlyDisabled !== true
        ) {
          restoreUpdates.gmailAutoOrderEmail = true;
          restoreUpdates.gmailAutoEnabledAt =
            latestLocal.gmailAutoEnabledAt || new Date().toISOString();
        }

        if (
          !serverSettings.sheetsAutoSync &&
          latestLocal?.sheetsAutoSync === true &&
          latestLocal.sheetsExplicitlyDisabled !== true
        ) {
          restoreUpdates.sheetsAutoSync = true;
        }

        if (!serverSettings.spreadsheetId && latestLocal?.spreadsheetId) {
          restoreUpdates.spreadsheetId = latestLocal.spreadsheetId;
          if (latestLocal.spreadsheetTitle) {
            restoreUpdates.spreadsheetTitle = latestLocal.spreadsheetTitle;
          }
          if (latestLocal.spreadsheetUrl) {
            restoreUpdates.spreadsheetUrl = latestLocal.spreadsheetUrl;
          }
        }

        if (Object.keys(restoreUpdates).length > 0) {
          const optimisticMerged: WorkspaceSettings = {
            ...serverSettings,
            ...restoreUpdates,
            gmailAutoOrderEmail:
              restoreUpdates.gmailAutoOrderEmail ?? serverSettings.gmailAutoOrderEmail,
            gmailAutoEnabledAt:
              restoreUpdates.gmailAutoEnabledAt ?? serverSettings.gmailAutoEnabledAt,
            sheetsAutoSync: restoreUpdates.sheetsAutoSync ?? serverSettings.sheetsAutoSync,
          };
          setWorkspaceSettings(optimisticMerged);
          setEmailConfigured(wsRes.emailConfigured);

          const restored = await updateWorkspaceSettings(idToken, restoreUpdates).catch(() => null);
          if (!cancelled && restored?.settings) {
            setWorkspaceSettings(restored.settings);
            writePersistedWorkspacePrefs(user.uid, {
              gmailAutoOrderEmail: restored.settings.gmailAutoOrderEmail,
              gmailAutoEnabledAt: restored.settings.gmailAutoEnabledAt,
              gmailAutoExplicitlyDisabled: !restored.settings.gmailAutoOrderEmail,
              sheetsAutoSync: restored.settings.sheetsAutoSync,
              sheetsExplicitlyDisabled: !restored.settings.sheetsAutoSync,
              spreadsheetId: restored.settings.spreadsheetId,
              spreadsheetTitle: restored.settings.spreadsheetTitle,
              spreadsheetUrl: restored.settings.spreadsheetUrl,
            });
          }
        } else {
          setWorkspaceSettings(serverSettings);
          setEmailConfigured(wsRes.emailConfigured);
          writePersistedWorkspacePrefs(user.uid, {
            gmailAutoOrderEmail: serverSettings.gmailAutoOrderEmail,
            gmailAutoEnabledAt: serverSettings.gmailAutoEnabledAt,
            gmailAutoExplicitlyDisabled:
              !serverSettings.gmailAutoOrderEmail && Boolean(latestLocal?.gmailAutoExplicitlyDisabled),
            sheetsAutoSync: serverSettings.sheetsAutoSync,
            sheetsExplicitlyDisabled:
              !serverSettings.sheetsAutoSync && Boolean(latestLocal?.sheetsExplicitlyDisabled),
            spreadsheetId: serverSettings.spreadsheetId,
            spreadsheetTitle: serverSettings.spreadsheetTitle,
            spreadsheetUrl: serverSettings.spreadsheetUrl,
          });
        }
      }
      if (emailRes) {
        setEmailConfigured(emailRes.emailConfigured);
        setEmailDispatches(emailRes.dispatches);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user, getIdToken]);

  const loadSpreadsheets = useCallback(
    async (queryText?: string) => {
      setIsLoadingSpreadsheets(true);
      try {
        const files = await runWithGoogleToken((token) =>
          listUserSpreadsheets(token, queryText ?? sheetsSearchQuery)
        );
        setSpreadsheets(files);
      } finally {
        setIsLoadingSpreadsheets(false);
      }
    },
    [runWithGoogleToken, sheetsSearchQuery]
  );

  const loadSheetTabRows = useCallback(
    async (spreadsheetId: string, tabTitle: string) => {
      setIsLoadingRows(true);
      try {
        const rows = await runWithGoogleToken((token) =>
          readSheetValues(token, spreadsheetId, tabTitle, 200)
        );
        setSheetRows(rows);
      } catch {
        setSheetRows([]);
      } finally {
        setIsLoadingRows(false);
      }
    },
    [runWithGoogleToken]
  );

  const selectSpreadsheet = useCallback(
    async (spreadsheetId: string): Promise<SpreadsheetMetadata> => {
      setIsLoadingMeta(true);
      setAutoSyncError(null);
      try {
        const meta = await runWithGoogleToken((token) =>
          getSpreadsheetMetadata(token, spreadsheetId)
        );
        setSelectedMeta(meta);
        lastTabSignaturesRef.current = {};
        const firstTab = meta.sheets[0]?.title ?? '';
        setSelectedTab(firstTab);
        if (firstTab) {
          await loadSheetTabRows(meta.spreadsheetId, firstTab);
        } else {
          setSheetRows([]);
        }
        setSpreadsheets((prev) => {
          if (prev.some((item) => item.id === meta.spreadsheetId)) return prev;
          return [
            {
              id: meta.spreadsheetId,
              name: meta.title,
              modifiedTime: new Date().toISOString(),
              webViewLink: meta.spreadsheetUrl,
            },
            ...prev,
          ];
        });
        writePersistedWorkspacePrefs(user?.uid, {
          spreadsheetId: meta.spreadsheetId,
          spreadsheetTitle: meta.title,
          spreadsheetUrl: meta.spreadsheetUrl,
        });
        const idToken = await getIdToken();
        if (idToken) {
          const updated = await updateWorkspaceSettings(idToken, {
            spreadsheetId: meta.spreadsheetId,
            spreadsheetTitle: meta.title,
            spreadsheetUrl: meta.spreadsheetUrl,
          }).catch(() => null);
          if (updated?.settings) {
            setWorkspaceSettings(updated.settings);
          }
        }
        return meta;
      } finally {
        setIsLoadingMeta(false);
      }
    },
    [runWithGoogleToken, loadSheetTabRows, getIdToken, user?.uid]
  );

  const linkSpreadsheetByInput = useCallback(
    async (urlOrId: string): Promise<SpreadsheetMetadata> => {
      const extracted = extractSpreadsheetId(urlOrId);
      if (!extracted) {
        throw new Error('invalid_spreadsheet_link');
      }
      return selectSpreadsheet(extracted);
    },
    [selectSpreadsheet]
  );

  const loadMailbox = useCallback(
    async (targetFolder: GmailFolderId, targetQuery: string) => {
      setIsLoadingMailbox(true);
      try {
        const result = await runWithGoogleToken(async (token) => {
          const [prof, list] = await Promise.all([
            gmailProfile ? Promise.resolve(gmailProfile) : getGmailProfile(token),
            listGmailMessages(token, {
              folder: targetFolder,
              query: targetQuery,
              maxResults: 20,
            }),
          ]);
          return { prof, list };
        });
        setGmailProfile(result.prof);
        setGmailMessages(result.list.messages);
        setGmailNextPageToken(result.list.nextPageToken);
      } finally {
        setIsLoadingMailbox(false);
      }
    },
    [gmailProfile, runWithGoogleToken]
  );

  const loadMoreMessages = useCallback(async () => {
    if (!gmailNextPageToken || isLoadingMoreMailbox) return;
    setIsLoadingMoreMailbox(true);
    try {
      const page = await runWithGoogleToken((token) =>
        listGmailMessages(token, {
          folder: gmailFolder,
          query: gmailAppliedSearch,
          maxResults: 20,
          pageToken: gmailNextPageToken,
        })
      );
      setGmailMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const added = page.messages.filter((m) => !seen.has(m.id));
        return [...prev, ...added];
      });
      setGmailNextPageToken(page.nextPageToken);
    } finally {
      setIsLoadingMoreMailbox(false);
    }
  }, [gmailAppliedSearch, gmailFolder, gmailNextPageToken, isLoadingMoreMailbox, runWithGoogleToken]);

  const selectGmailMessage = useCallback(
    async (messageId: string) => {
      setSelectedMessageId(messageId);
      setIsLoadingDetail(true);
      try {
        const detail = await runWithGoogleToken((token) =>
          getGmailMessageDetail(token, messageId)
        );
        setSelectedDetail(detail);
      } finally {
        setIsLoadingDetail(false);
      }
    },
    [runWithGoogleToken]
  );

  const changeGmailFolder = useCallback(
    (nextFolder: GmailFolderId) => {
      setGmailFolder(nextFolder);
      setSelectedMessageId(null);
      setSelectedDetail(null);
      void loadMailbox(nextFolder, gmailAppliedSearch);
    },
    [gmailAppliedSearch, loadMailbox]
  );

  // Hydrate Sheets & Gmail seamlessly once a Google Workspace access token is available in memory
  useEffect(() => {
    if (!hasWorkspaceToken) return;

    if (spreadsheets.length === 0 && !isLoadingSpreadsheets) {
      void loadSpreadsheets('').catch(() => {});
    }

    if (
      workspaceSettings?.spreadsheetId &&
      !selectedMeta &&
      !isLoadingMeta
    ) {
      setIsLoadingMeta(true);
      void runWithGoogleToken((token) =>
        getSpreadsheetMetadata(token, workspaceSettings.spreadsheetId)
      )
        .then(async (meta) => {
          setSelectedMeta(meta);
          const firstTab = meta.sheets[0]?.title ?? '';
          setSelectedTab(firstTab);
          if (firstTab) {
            await loadSheetTabRows(meta.spreadsheetId, firstTab);
          }
        })
        .catch(() => {
          // Non-fatal if saved spreadsheet is inaccessible or moved.
        })
        .finally(() => {
          setIsLoadingMeta(false);
        });
    } else if (
      workspaceSettings &&
      !workspaceSettings.spreadsheetId &&
      !selectedMeta &&
      !isLoadingMeta &&
      spreadsheets.length > 0
    ) {
      const existingMealoSheet = spreadsheets.find((sheet) =>
        /(mealo|canteen|mess)/i.test(sheet.name)
      );
      if (existingMealoSheet) {
        void selectSpreadsheet(existingMealoSheet.id).catch(() => {});
      }
    }

    if (!gmailProfile && !isLoadingMailbox) {
      void loadMailbox(gmailFolder, gmailAppliedSearch).catch(() => {});
    }
  }, [
    hasWorkspaceToken,
    workspaceSettings,
    spreadsheets,
    selectedMeta,
    gmailProfile,
    isLoadingSpreadsheets,
    isLoadingMeta,
    isLoadingMailbox,
    loadSpreadsheets,
    loadSheetTabRows,
    selectSpreadsheet,
    loadMailbox,
    runWithGoogleToken,
    gmailFolder,
    gmailAppliedSearch,
  ]);

  const resumeWorkspaceSession = useCallback(
    async (forceRefresh = false) => {
      setIsConnectingWorkspace(true);
      setAutoSyncError(null);
      setGmailAutoError(null);
      try {
        const token = await authorizeGoogleWorkspace(forceRefresh);
        const [files, prof, list] = await Promise.all([
          listUserSpreadsheets(token, '').catch(() => [] as DriveSpreadsheetItem[]),
          getGmailProfile(token).catch(() => null),
          listGmailMessages(token, {
            folder: gmailFolder,
            query: gmailAppliedSearch,
            maxResults: 20,
          }).catch(() => ({ messages: [], nextPageToken: null })),
        ]);
        setSpreadsheets(files);
        if (prof) setGmailProfile(prof);
        setGmailMessages(list.messages);
        setGmailNextPageToken(list.nextPageToken);

        if (workspaceSettings?.spreadsheetId && !selectedMeta) {
          const meta = await getSpreadsheetMetadata(token, workspaceSettings.spreadsheetId).catch(
            () => null
          );
          if (meta) {
            setSelectedMeta(meta);
            const firstTab = meta.sheets[0]?.title ?? '';
            setSelectedTab(firstTab);
            if (firstTab) {
              await loadSheetTabRows(meta.spreadsheetId, firstTab);
            }
          }
        }
      } catch (err) {
        clearGoogleAccessToken();
        throw err;
      } finally {
        setIsConnectingWorkspace(false);
      }
    },
    [
      authorizeGoogleWorkspace,
      clearGoogleAccessToken,
      gmailAppliedSearch,
      gmailFolder,
      loadSheetTabRows,
      selectedMeta,
      workspaceSettings?.spreadsheetId,
    ]
  );

  const disconnectWorkspace = useCallback(async () => {
    // Only clear the active in-memory OAuth session and transient UI lists;
    // keep saved Auto-Email & Auto-Sync preferences intact until explicitly paused by the admin.
    clearGoogleAccessToken();
    setSpreadsheets([]);
    setSelectedMeta(null);
    setSelectedTab('');
    setSheetRows([]);
    setGmailProfile(null);
    setGmailMessages([]);
    setGmailNextPageToken(null);
    setSelectedMessageId(null);
    setSelectedDetail(null);
    setAutoSyncError(null);
    setGmailAutoError(null);
    lastTabSignaturesRef.current = {};
  }, [clearGoogleAccessToken]);

  const createAndLinkSpreadsheet = useCallback(
    async (title: string): Promise<{ metadata: SpreadsheetMetadata; syncedOrderCount: number }> => {
      const created = await runWithGoogleToken((token) =>
        createMealoSpreadsheet(token, title)
      );
      const idToken = await getIdToken();
      const [orderRows, wasteRows] = await Promise.all([
        fetchOrdersExportRows(users, idToken).catch(() => null),
        buildCombinedWasteExportRows(idToken).catch(() => null),
      ]);
      const menuRows = buildMenuExportRows(menuItems);
      const paymentRows = buildPaymentExportRows(paymentLedger?.transactions ?? []);

      let latestMeta = created;
      if (orderRows) {
        const res = await runWithGoogleToken((token) =>
          syncRowsToSheetTab({
            accessToken: token,
            spreadsheetId: created.spreadsheetId,
            tabTitle: 'Orders',
            rows: orderRows,
          })
        );
        latestMeta = res.metadata;
        lastTabSignaturesRef.current.Orders = JSON.stringify(orderRows);
      }
      if (menuRows.length > 0) {
        const res = await runWithGoogleToken((token) =>
          syncRowsToSheetTab({
            accessToken: token,
            spreadsheetId: created.spreadsheetId,
            tabTitle: 'Menu Items',
            rows: menuRows,
          })
        );
        latestMeta = res.metadata;
        lastTabSignaturesRef.current['Menu Items'] = JSON.stringify(menuRows);
      }
      if (wasteRows) {
        const res = await runWithGoogleToken((token) =>
          syncRowsToSheetTab({
            accessToken: token,
            spreadsheetId: created.spreadsheetId,
            tabTitle: 'Waste Management',
            rows: wasteRows,
          })
        );
        latestMeta = res.metadata;
        lastTabSignaturesRef.current['Waste Management'] = JSON.stringify(wasteRows);
      }
      if (paymentRows) {
        const res = await runWithGoogleToken((token) =>
          syncRowsToSheetTab({
            accessToken: token,
            spreadsheetId: created.spreadsheetId,
            tabTitle: 'Payments',
            rows: paymentRows,
          })
        );
        latestMeta = res.metadata;
        lastTabSignaturesRef.current.Payments = JSON.stringify(paymentRows);
      }

      setSelectedMeta(latestMeta);
      const firstTab = latestMeta.sheets[0]?.title ?? 'Orders';
      setSelectedTab(firstTab);
      await loadSheetTabRows(latestMeta.spreadsheetId, firstTab);
      setSpreadsheets((prev) => [
        {
          id: latestMeta.spreadsheetId,
          name: latestMeta.title,
          modifiedTime: new Date().toISOString(),
          webViewLink: latestMeta.spreadsheetUrl,
        },
        ...prev.filter((item) => item.id !== latestMeta.spreadsheetId),
      ]);

      writePersistedWorkspacePrefs(user?.uid, {
        spreadsheetId: latestMeta.spreadsheetId,
        spreadsheetTitle: latestMeta.title,
        spreadsheetUrl: latestMeta.spreadsheetUrl,
      });
      if (idToken) {
        const updated = await updateWorkspaceSettings(idToken, {
          spreadsheetId: latestMeta.spreadsheetId,
          spreadsheetTitle: latestMeta.title,
          spreadsheetUrl: latestMeta.spreadsheetUrl,
          lastSheetsSyncAt: new Date().toISOString(),
        }).catch(() => null);
        if (updated?.settings) {
          setWorkspaceSettings(updated.settings);
        }
      }

      return {
        metadata: latestMeta,
        syncedOrderCount: orderRows ? Math.max(0, orderRows.length - 1) : 0,
      };
    },
    [getIdToken, loadSheetTabRows, menuItems, paymentLedger?.transactions, runWithGoogleToken, user?.uid, users]
  );

  const syncSingleDatasetNow = useCallback(
    async (
      dataset: 'orders' | 'menu' | 'waste' | 'payments',
      rows: Array<Array<string | number | boolean | null | undefined>>,
      spreadsheetId?: string,
      tabTitleOverride?: string
    ): Promise<SpreadsheetMetadata> => {
      const targetId = spreadsheetId || selectedMeta?.spreadsheetId;
      if (!targetId) throw new Error('no_spreadsheet_selected');

      const tabTitle =
        tabTitleOverride ||
        (dataset === 'orders'
          ? 'Orders'
          : dataset === 'menu'
            ? 'Menu Items'
            : dataset === 'waste'
              ? 'Waste Management'
              : 'Payments');

      const { metadata } = await runWithGoogleToken((token) =>
        syncRowsToSheetTab({
          accessToken: token,
          spreadsheetId: targetId,
          tabTitle,
          rows,
        })
      );

      lastTabSignaturesRef.current[tabTitle] = JSON.stringify(rows);
      setSelectedMeta(metadata);
      const matchedTab =
        metadata.sheets.find((s) => s.title.toLowerCase() === tabTitle.toLowerCase())?.title ??
        tabTitle;
      setSelectedTab(matchedTab);
      await loadSheetTabRows(metadata.spreadsheetId, matchedTab);

      const idToken = await getIdToken().catch(() => null);
      if (idToken) {
        const updated = await updateWorkspaceSettings(idToken, {
          lastSheetsSyncAt: new Date().toISOString(),
        }).catch(() => null);
        if (updated?.settings) setWorkspaceSettings(updated.settings);
      }
      return metadata;
    },
    [getIdToken, loadSheetTabRows, runWithGoogleToken, selectedMeta?.spreadsheetId]
  );

  // Live Firestore waste listener + 12s SQLite polling when auto-sync is ON
  useEffect(() => {
    if (!hasWorkspaceToken || !workspaceSettings?.sheetsAutoSync || !selectedMeta) return;

    const unsubWaste = subscribeAllWasteRecords(
      (_records: WasteRecord[]) => {
        setFirestoreWasteTick((prev) => prev + 1);
      },
      () => {
        // Non-fatal; polling continues.
      }
    );

    const interval = window.setInterval(() => {
      setPollTick((prev) => prev + 1);
    }, 12000);

    return () => {
      unsubWaste();
      window.clearInterval(interval);
    };
  }, [hasWorkspaceToken, workspaceSettings?.sheetsAutoSync, selectedMeta]);

  const syncAllTabsNow = useCallback(
    async (forceAll = false, metaOverride?: SpreadsheetMetadata) => {
      const targetMeta = metaOverride || selectedMeta;
      if (!hasWorkspaceToken || !targetMeta || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setIsAutoSyncing(true);
      setAutoSyncError(null);

      try {
        const idToken = await getIdToken();
        if (!idToken) return;

        const token = await authorizeGoogleWorkspace(false);
        const [orderRows, wasteRows, freshLedger] = await Promise.all([
          fetchOrdersExportRows(users, idToken),
          buildCombinedWasteExportRows(idToken),
          fetchAdminPaymentLedger(idToken).catch(() => paymentLedger),
        ]);
        const menuRows = buildMenuExportRows(menuItems);
        const paymentRows = buildPaymentExportRows(freshLedger?.transactions ?? []);

        const jobs: Array<{
          tabTitle: string;
          rows: Array<Array<string | number | boolean | null | undefined>>;
        }> = [
          { tabTitle: 'Orders', rows: orderRows },
          { tabTitle: 'Menu Items', rows: menuRows },
          { tabTitle: 'Waste Management', rows: wasteRows },
          { tabTitle: 'Payments', rows: paymentRows },
        ];

        let latestMeta = targetMeta;
        let wroteAny = false;
        let currentTabUpdated = false;

        for (const job of jobs) {
          const signature = JSON.stringify(job.rows);
          if (!forceAll && lastTabSignaturesRef.current[job.tabTitle] === signature) {
            continue;
          }
          const res = await syncRowsToSheetTab({
            accessToken: token,
            spreadsheetId: targetMeta.spreadsheetId,
            tabTitle: job.tabTitle,
            rows: job.rows,
            mergeExisting: true,
          });
          latestMeta = res.metadata;
          lastTabSignaturesRef.current[job.tabTitle] = signature;
          if (res.updatedRows > 0) {
            wroteAny = true;
            if (
              selectedTabRef.current &&
              selectedTabRef.current.toLowerCase() === job.tabTitle.toLowerCase()
            ) {
              currentTabUpdated = true;
            }
          }
        }

        setLastSyncedTabCounts({
          orders: Math.max(0, orderRows.length - 1),
          menu: Math.max(0, menuRows.length - 1),
          waste: Math.max(0, wasteRows.length - 1),
          payments: Math.max(0, paymentRows.length - 1),
        });

        if (wroteAny) {
          setSelectedMeta(latestMeta);
          if (currentTabUpdated && selectedTabRef.current) {
            void loadSheetTabRows(latestMeta.spreadsheetId, selectedTabRef.current);
          }
          const updated = await updateWorkspaceSettings(idToken, {
            lastSheetsSyncAt: new Date().toISOString(),
          }).catch(() => null);
          if (updated?.settings) {
            setWorkspaceSettings(updated.settings);
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'google_token_expired') {
          clearGoogleAccessToken();
          setAutoSyncError(t('workspaceResumeNeeded'));
        } else if (err instanceof Error && err.message === 'google_permission_denied') {
          setAutoSyncError(t('sheetsPermissionError'));
        } else {
          setAutoSyncError(t('sheetsAutoSyncError'));
        }
      } finally {
        syncInFlightRef.current = false;
        setIsAutoSyncing(false);
      }
    },
    [
      authorizeGoogleWorkspace,
      clearGoogleAccessToken,
      getIdToken,
      hasWorkspaceToken,
      loadSheetTabRows,
      menuItems,
      paymentLedger,
      selectedMeta,
      t,
      users,
    ]
  );

  // Trigger debounced live auto-sync whenever orders, menu, waste, payments, or poll ticks change
  useEffect(() => {
    if (!hasWorkspaceToken || !workspaceSettings?.sheetsAutoSync || !selectedMeta) return;
    const timer = window.setTimeout(() => {
      void syncAllTabsNow(false);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [
    hasWorkspaceToken,
    workspaceSettings?.sheetsAutoSync,
    selectedMeta,
    orders,
    menuItems,
    users,
    paymentLedger,
    firestoreWasteTick,
    pollTick,
    syncAllTabsNow,
  ]);

  const setSheetsAutoSyncEnabled = useCallback(
    async (enabled: boolean) => {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('missing_auth');
      if (enabled && selectedMeta) {
        writePersistedWorkspacePrefs(user?.uid, {
          sheetsAutoSync: true,
          sheetsExplicitlyDisabled: false,
          spreadsheetId: selectedMeta.spreadsheetId,
          spreadsheetTitle: selectedMeta.title,
          spreadsheetUrl: selectedMeta.spreadsheetUrl,
        });
        const updated = await updateWorkspaceSettings(idToken, {
          spreadsheetId: selectedMeta.spreadsheetId,
          spreadsheetTitle: selectedMeta.title,
          spreadsheetUrl: selectedMeta.spreadsheetUrl,
          sheetsAutoSync: true,
        });
        setWorkspaceSettings(updated.settings);
        setEmailConfigured(updated.emailConfigured);
        lastTabSignaturesRef.current = {};
        await syncAllTabsNow(true, selectedMeta);
      } else {
        writePersistedWorkspacePrefs(user?.uid, {
          sheetsAutoSync: enabled,
          sheetsExplicitlyDisabled: !enabled,
        });
        const updated = await updateWorkspaceSettings(idToken, {
          sheetsAutoSync: enabled,
        });
        setWorkspaceSettings(updated.settings);
        setEmailConfigured(updated.emailConfigured);
      }
    },
    [getIdToken, selectedMeta, syncAllTabsNow, user?.uid]
  );

  const linkAndEnableAutoSync = useCallback(
    async (spreadsheetId: string): Promise<SpreadsheetMetadata> => {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('missing_auth');
      const meta = await selectSpreadsheet(spreadsheetId);
      writePersistedWorkspacePrefs(user?.uid, {
        sheetsAutoSync: true,
        sheetsExplicitlyDisabled: false,
        spreadsheetId: meta.spreadsheetId,
        spreadsheetTitle: meta.title,
        spreadsheetUrl: meta.spreadsheetUrl,
      });
      const updated = await updateWorkspaceSettings(idToken, {
        spreadsheetId: meta.spreadsheetId,
        spreadsheetTitle: meta.title,
        spreadsheetUrl: meta.spreadsheetUrl,
        sheetsAutoSync: true,
      });
      setWorkspaceSettings(updated.settings);
      setEmailConfigured(updated.emailConfigured);
      lastTabSignaturesRef.current = {};
      await syncAllTabsNow(true, meta);
      return meta;
    },
    [getIdToken, selectSpreadsheet, syncAllTabsNow, user?.uid]
  );

  const sendOrderReceiptViaGmailNow = useCallback(
    async (order: OrderRecord): Promise<boolean> => {
      const recipientEmail = (order.notify_email || userEmailById.get(order.user_id || '') || '')
        .trim()
        .toLowerCase();
      if (!EMAIL_BASIC_RE.test(recipientEmail)) {
        return false;
      }

      const idToken = await getIdToken();
      if (!idToken) return false;

      if (gmailClaimInFlightRef.current.has(order.order_number)) {
        return false;
      }
      gmailClaimInFlightRef.current.add(order.order_number);

      try {
        const claimed = await claimGmailOrderDispatch(idToken, {
          orderNumber: order.order_number,
          event: 'received',
          recipientEmail,
        });
        if (!claimed) {
          return false;
        }

        const token = await authorizeGoogleWorkspace(false);
        const content = buildOrderConfirmationEmailContent({
          order,
          merchant,
          recipientEmail,
          language,
        });

        await sendGmailMessage(token, {
          to: recipientEmail,
          subject: content.subject,
          body: content.body,
          htmlBody: content.htmlBody,
        });

        setEmailDispatches((prev) => [
          {
            order_number: order.order_number,
            event: 'received',
            recipient_email: recipientEmail,
            channel: 'gmail',
            sent_at: new Date().toISOString(),
          },
          ...prev,
        ]);
        setGmailAutoSentCount((prev) => prev + 1);
        setGmailAutoError(null);
        return true;
      } catch (err) {
        await releaseGmailOrderDispatch(idToken, {
          orderNumber: order.order_number,
          event: 'received',
        });
        if (err instanceof Error && err.message === 'google_token_expired') {
          clearGoogleAccessToken();
          setGmailAutoError(t('workspaceResumeNeeded'));
        } else {
          setGmailAutoError(t('gmailAutoSendError'));
        }
        return false;
      } finally {
        gmailClaimInFlightRef.current.delete(order.order_number);
      }
    },
    [authorizeGoogleWorkspace, clearGoogleAccessToken, getIdToken, language, merchant, t, userEmailById]
  );

  // Automatic Order Confirmation Email Orchestration via connected Admin Gmail
  useEffect(() => {
    if (!hasWorkspaceToken || !workspaceSettings?.gmailAutoOrderEmail) return;

    const dispatchedReceived = new Set(
      emailDispatches.filter((d) => d.event === 'received').map((d) => d.order_number)
    );
    const todayIso = getTodayIsoDate();
    const enabledAtMs = workspaceSettings.gmailAutoEnabledAt
      ? Date.parse(workspaceSettings.gmailAutoEnabledAt) - 5 * 60 * 1000
      : 0;

    const candidates = orders.filter((order) => {
      if (order.payment_status !== 'paid') return false;
      if (order.status === 'pending_payment' || order.status === 'cancelled') return false;
      if (dispatchedReceived.has(order.order_number)) return false;
      if (gmailClaimInFlightRef.current.has(order.order_number)) return false;

      const orderDate = order.order_date || order.created_at.slice(0, 10);
      if (orderDate !== todayIso) return false;
      if (enabledAtMs > 0) {
        const createdMs = Date.parse(order.created_at);
        if (!Number.isNaN(createdMs) && createdMs < enabledAtMs) {
          return false;
        }
      }

      const recipientEmail = (order.notify_email || userEmailById.get(order.user_id || '') || '').trim();
      return EMAIL_BASIC_RE.test(recipientEmail);
    });

    if (candidates.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const order of candidates.slice(0, 10)) {
        if (cancelled) break;
        await sendOrderReceiptViaGmailNow(order);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    emailDispatches,
    hasWorkspaceToken,
    orders,
    sendOrderReceiptViaGmailNow,
    userEmailById,
    workspaceSettings?.gmailAutoEnabledAt,
    workspaceSettings?.gmailAutoOrderEmail,
  ]);

  const setGmailAutoOrderEmailEnabled = useCallback(
    async (enabled: boolean) => {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('missing_auth');
      const enabledAt = enabled
        ? workspaceSettings?.gmailAutoEnabledAt || new Date().toISOString()
        : '';

      writePersistedWorkspacePrefs(user?.uid, {
        gmailAutoOrderEmail: enabled,
        gmailAutoEnabledAt: enabledAt,
        gmailAutoExplicitlyDisabled: !enabled,
      });
      setWorkspaceSettings((prev) => ({
        spreadsheetId: prev?.spreadsheetId || '',
        spreadsheetTitle: prev?.spreadsheetTitle || '',
        spreadsheetUrl: prev?.spreadsheetUrl || '',
        sheetsAutoSync: prev?.sheetsAutoSync || false,
        gmailAutoOrderEmail: enabled,
        gmailAutoEnabledAt: enabledAt,
        lastSheetsSyncAt: prev?.lastSheetsSyncAt || '',
        updatedAt: new Date().toISOString(),
      }));

      const [updated, statusRes] = await Promise.all([
        updateWorkspaceSettings(idToken, {
          gmailAutoOrderEmail: enabled,
          ...(enabled ? { gmailAutoEnabledAt: enabledAt } : {}),
        }),
        fetchOrderEmailStatus(idToken),
      ]);
      setWorkspaceSettings(updated.settings);
      setEmailConfigured(updated.emailConfigured);
      writePersistedWorkspacePrefs(user?.uid, {
        gmailAutoOrderEmail: updated.settings.gmailAutoOrderEmail,
        gmailAutoEnabledAt: updated.settings.gmailAutoEnabledAt,
        gmailAutoExplicitlyDisabled: !updated.settings.gmailAutoOrderEmail,
      });
      if (statusRes) {
        setEmailDispatches(statusRes.dispatches);
      }
    },
    [getIdToken, user?.uid, workspaceSettings?.gmailAutoEnabledAt]
  );

  const sendGmailAction = useCallback(
    async (payload: GmailSendPayload) => {
      await runWithGoogleToken((token) => sendGmailMessage(token, payload));
      void loadMailbox(gmailFolder, gmailAppliedSearch).catch(() => {});
    },
    [gmailAppliedSearch, gmailFolder, loadMailbox, runWithGoogleToken]
  );

  const createDraftAction = useCallback(
    async (payload: GmailSendPayload) => {
      await runWithGoogleToken((token) => createGmailDraft(token, payload));
      if (gmailFolder === 'DRAFT') {
        void loadMailbox(gmailFolder, gmailAppliedSearch).catch(() => {});
      }
    },
    [gmailAppliedSearch, gmailFolder, loadMailbox, runWithGoogleToken]
  );

  const trashGmailAction = useCallback(
    async (messageId: string) => {
      await runWithGoogleToken((token) => trashGmailMessage(token, messageId));
      setGmailMessages((prev) => prev.filter((m) => m.id !== messageId));
      if (selectedMessageId === messageId) {
        setSelectedMessageId(null);
        setSelectedDetail(null);
      }
    },
    [runWithGoogleToken, selectedMessageId]
  );

  const toggleGmailReadAction = useCallback(
    async (messageId: string, markAsRead: boolean) => {
      await runWithGoogleToken((token) => setGmailMessageReadState(token, messageId, markAsRead));
      setGmailMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                isUnread: !markAsRead,
                labelIds: markAsRead
                  ? m.labelIds.filter((l) => l !== 'UNREAD')
                  : Array.from(new Set([...m.labelIds, 'UNREAD'])),
              }
            : m
        )
      );
      setSelectedDetail((prev) =>
        prev && prev.id === messageId ? { ...prev, isUnread: !markAsRead } : prev
      );
    },
    [runWithGoogleToken]
  );

  const needsResumePrompt = Boolean(
    !hasWorkspaceToken &&
      workspaceSettings &&
      (workspaceSettings.spreadsheetId ||
        workspaceSettings.sheetsAutoSync ||
        workspaceSettings.gmailAutoOrderEmail)
  );

  return (
    <AdminWorkspaceContext.Provider
      value={{
        hasWorkspaceToken,
        isConnectingWorkspace,
        workspaceSettings,
        emailConfigured,
        emailDispatches,
        needsResumePrompt,
        resumeWorkspaceSession,
        disconnectWorkspace,
        runWithGoogleToken,
        spreadsheets,
        isLoadingSpreadsheets,
        sheetsSearchQuery,
        setSheetsSearchQuery,
        selectedMeta,
        selectedTab,
        setSelectedTab,
        sheetRows,
        isLoadingMeta,
        isLoadingRows,
        isAutoSyncing,
        autoSyncError,
        lastSyncedTabCounts,
        loadSpreadsheets,
        loadSheetTabRows,
        selectSpreadsheet,
        linkSpreadsheetByInput,
        linkAndEnableAutoSync,
        createAndLinkSpreadsheet,
        syncSingleDatasetNow,
        syncAllTabsNow,
        setSheetsAutoSyncEnabled,
        gmailProfile,
        gmailFolder,
        gmailSearchInput,
        setGmailSearchInput,
        gmailAppliedSearch,
        setGmailAppliedSearch,
        gmailMessages,
        gmailNextPageToken,
        isLoadingMailbox,
        isLoadingMoreMailbox,
        selectedMessageId,
        selectedDetail,
        isLoadingDetail,
        gmailAutoSentCount,
        gmailAutoError,
        loadMailbox,
        loadMoreMessages,
        selectGmailMessage,
        changeGmailFolder,
        sendGmailAction,
        createDraftAction,
        trashGmailAction,
        toggleGmailReadAction,
        setGmailAutoOrderEmailEnabled,
        sendOrderReceiptViaGmailNow,
      }}
    >
      {children}
    </AdminWorkspaceContext.Provider>
  );
}

export function useAdminWorkspace(): AdminWorkspaceContextValue {
  const ctx = useContext(AdminWorkspaceContext);
  if (!ctx) {
    throw new Error('useAdminWorkspace must be used inside AdminWorkspaceProvider');
  }
  return ctx;
}
