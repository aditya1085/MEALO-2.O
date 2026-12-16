// Admin Google Sheets workspace consuming persistent AdminWorkspaceContext for continuous connection, live auto-syncing, and explicit confirmation before writes.

import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderPlus,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildMenuExportRows,
  buildPaymentExportRows,
  useAdminWorkspace,
} from '../context/AdminWorkspaceContext';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { AuthUser } from '../lib/api';
import {
  buildCombinedWasteExportRows,
  fetchOrdersExportRows,
  getTodayIsoDate,
} from '../lib/firestoreApi';
import {
  parseMenuItemsFromSheetRows,
  type ParsedMenuImportRow,
} from '../lib/googleSheets';
import type {
  AdminPaymentLedgerResponse,
  MenuItem,
  MenuItemType,
} from '../lib/types';
import { getWorkspaceAuthErrorDetails, isInsideIframe } from '../lib/workspaceClient';

interface AdminSheetsTabProps {
  users: AuthUser[];
  menuItems: MenuItem[];
  paymentLedger: AdminPaymentLedgerResponse | null;
  onCreateMenuItem: (payload: {
    name_en: string;
    name_hi: string;
    category_en: string;
    category_hi: string;
    price: number;
    image_path?: string | null;
    is_available: boolean;
    out_of_stock?: boolean;
    item_type?: MenuItemType;
    prep_time_minutes?: number;
    description?: string;
  }) => Promise<boolean>;
}

type PendingAction =
  | {
      kind: 'create';
      title: string;
    }
  | {
      kind: 'sync';
      dataset: 'orders' | 'menu' | 'waste' | 'payments';
      spreadsheetId: string;
      spreadsheetTitle: string;
      tabTitle: string;
      rows: Array<Array<string | number | boolean | null | undefined>>;
    }
  | {
      kind: 'sync_all';
      spreadsheetId: string;
      spreadsheetTitle: string;
      tabTitle: string;
    }
  | {
      kind: 'enable_auto_sync';
      spreadsheetId: string;
      spreadsheetTitle: string;
      tabTitle: string;
    }
  | {
      kind: 'import_menu';
      spreadsheetTitle: string;
      tabTitle: string;
      items: ParsedMenuImportRow[];
    };

function formatModifiedDate(iso: string, locale: 'en' | 'hi'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatSyncTime(iso: string, locale: 'en' | 'hi'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminSheetsTab({
  users,
  menuItems,
  paymentLedger,
  onCreateMenuItem,
}: AdminSheetsTabProps) {
  const { getIdToken } = useAuth();
  const {
    hasWorkspaceToken,
    isConnectingWorkspace,
    workspaceSettings,
    resumeWorkspaceSession,
    disconnectWorkspace,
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
  } = useAdminWorkspace();
  const { language, t } = useLanguage();

  const [newWorkbookTitle, setNewWorkbookTitle] = useState(
    () => `MEALO Canteen Operations — ${getTodayIsoDate()}`
  );
  const [sheetLinkInput, setSheetLinkInput] = useState('');
  const [isLinkingByUrl, setIsLinkingByUrl] = useState(false);
  const [showCreateWorkbook, setShowCreateWorkbook] = useState(false);
  const [preparingSync, setPreparingSync] = useState<
    'orders' | 'menu' | 'waste' | 'payments' | null
  >(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [isExecutingAction, setIsExecutingAction] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [suggestNewTab, setSuggestNewTab] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const isAutoSyncOn = Boolean(workspaceSettings?.sheetsAutoSync);
  const insideIframe = isInsideIframe();

  async function handleConnectGoogleSheets(forceRefresh = false) {
    setErrorMessage(null);
    setSuggestNewTab(false);
    setSuccessMessage(null);
    try {
      await resumeWorkspaceSession(forceRefresh);
    } catch (err) {
      const { key, suggestNewTab: showTabHint } = getWorkspaceAuthErrorDetails(err, 'sheets');
      setErrorMessage(t(key));
      setSuggestNewTab(showTabHint && insideIframe);
    }
  }

  async function handleDisconnect() {
    setPendingAction(null);
    setSuccessMessage(null);
    setErrorMessage(null);
    setSuggestNewTab(false);
    await disconnectWorkspace();
  }

  async function handleSelectSpreadsheet(spreadsheetId: string) {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await selectSpreadsheet(spreadsheetId);
    } catch (err) {
      if (err instanceof Error && err.message === 'google_permission_denied') {
        setErrorMessage(t('sheetsPermissionError'));
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    }
  }

  async function handleLinkByUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!sheetLinkInput.trim()) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsLinkingByUrl(true);
    try {
      const meta = await linkSpreadsheetByInput(sheetLinkInput);
      setSheetLinkInput('');
      setSuccessMessage(`${t('sheetsLinkedExistingNotice')} (${meta.title})`);
    } catch (err) {
      if (err instanceof Error && err.message === 'invalid_spreadsheet_link') {
        setErrorMessage(t('sheetsInvalidLinkError'));
      } else if (err instanceof Error && err.message === 'google_permission_denied') {
        setErrorMessage(t('sheetsPermissionError'));
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsLinkingByUrl(false);
    }
  }

  async function handlePrepareSync(dataset: 'orders' | 'menu' | 'waste' | 'payments') {
    if (!selectedMeta) return;
    setPreparingSync(dataset);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      if (dataset === 'orders') {
        const idToken = await getIdToken();
        const rows = await fetchOrdersExportRows(users, idToken);
        setPendingAction({
          kind: 'sync',
          dataset: 'orders',
          spreadsheetId: selectedMeta.spreadsheetId,
          spreadsheetTitle: selectedMeta.title,
          tabTitle: 'Orders',
          rows,
        });
      } else if (dataset === 'menu') {
        const rows = buildMenuExportRows(menuItems);
        setPendingAction({
          kind: 'sync',
          dataset: 'menu',
          spreadsheetId: selectedMeta.spreadsheetId,
          spreadsheetTitle: selectedMeta.title,
          tabTitle: 'Menu Items',
          rows,
        });
      } else if (dataset === 'waste') {
        const idToken = await getIdToken();
        if (!idToken) throw new Error('missing_auth');
        const rows = await buildCombinedWasteExportRows(idToken);
        setPendingAction({
          kind: 'sync',
          dataset: 'waste',
          spreadsheetId: selectedMeta.spreadsheetId,
          spreadsheetTitle: selectedMeta.title,
          tabTitle: 'Waste Management',
          rows,
        });
      } else {
        const rows = buildPaymentExportRows(paymentLedger?.transactions ?? []);
        setPendingAction({
          kind: 'sync',
          dataset: 'payments',
          spreadsheetId: selectedMeta.spreadsheetId,
          spreadsheetTitle: selectedMeta.title,
          tabTitle: 'Payments',
          rows,
        });
      }
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setPreparingSync(null);
    }
  }

  async function handleToggleAutoSync() {
    if (!selectedMeta) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    if (isAutoSyncOn) {
      try {
        await setSheetsAutoSyncEnabled(false);
        setSuccessMessage(t('sheetsAutoSyncDisabledNotice'));
      } catch {
        setErrorMessage(t('errorGeneric'));
      }
      return;
    }

    setPendingAction({
      kind: 'enable_auto_sync',
      spreadsheetId: selectedMeta.spreadsheetId,
      spreadsheetTitle: selectedMeta.title,
      tabTitle: 'Orders, Menu Items, Waste Management, Payments',
    });
  }

  const detectedImportItems = useMemo(
    () => parseMenuItemsFromSheetRows(sheetRows),
    [sheetRows]
  );

  async function handleConfirmPendingAction() {
    if (!pendingAction) return;
    setIsExecutingAction(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      if (pendingAction.kind === 'create') {
        const { metadata, syncedOrderCount } = await createAndLinkSpreadsheet(pendingAction.title);
        const firstTab = metadata.sheets[0]?.title ?? 'Orders';
        setSuccessMessage(`${t('sheetsCreateSuccessNotice')} (${syncedOrderCount} → ${firstTab})`);
      } else if (pendingAction.kind === 'sync') {
        const metadata = await syncSingleDatasetNow(
          pendingAction.dataset,
          pendingAction.rows,
          pendingAction.spreadsheetId,
          pendingAction.tabTitle
        );
        const matchedTab =
          metadata.sheets.find(
            (s) => s.title.toLowerCase() === pendingAction.tabTitle.toLowerCase()
          )?.title ?? pendingAction.tabTitle;
        setSuccessMessage(
          `${t('sheetsSyncSuccessNotice')} (${Math.max(0, pendingAction.rows.length - 1)} → ${matchedTab})`
        );
      } else if (pendingAction.kind === 'sync_all') {
        await syncAllTabsNow(true);
        setSuccessMessage(t('sheetsSyncAllSuccessNotice'));
      } else if (pendingAction.kind === 'enable_auto_sync') {
        await linkAndEnableAutoSync(pendingAction.spreadsheetId);
        setSuccessMessage(t('sheetsAutoSyncEnabledNotice'));
      } else if (pendingAction.kind === 'import_menu') {
        let importedCount = 0;
        for (const item of pendingAction.items) {
          const ok = await onCreateMenuItem({
            name_en: item.name_en,
            name_hi: item.name_hi,
            category_en: item.category_en,
            category_hi: item.category_hi,
            price: item.price,
            is_available: item.is_available,
            out_of_stock: item.out_of_stock,
            item_type: item.item_type,
            prep_time_minutes: item.prep_time_minutes,
            description: item.description,
          });
          if (ok) importedCount += 1;
        }
        setSuccessMessage(`${t('sheetsImportSuccessNotice')} (${importedCount})`);
      }
      setPendingAction(null);
    } catch (err) {
      if (err instanceof Error && err.message === 'google_permission_denied') {
        setErrorMessage(t('sheetsPermissionError'));
      } else if (err instanceof Error && err.message && !err.message.startsWith('google_api_error_')) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsExecutingAction(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C] flex items-center gap-2.5">
            <FileSpreadsheet className="w-6 h-6 text-[#1B6B4A]" aria-hidden="true" />
            {t('sheetsTitle')}
          </h1>
          <p className="text-sm text-[#5A6275] mt-1 max-w-3xl">{t('sheetsHelper')}</p>
        </div>

        {hasWorkspaceToken && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#E8F5EE] text-[#1B6B4A] border border-[#BFE2CE]">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              {t('sheetsConnectedBadge')}
            </span>
            <button
              type="button"
              onClick={() => void handleConnectGoogleSheets(true)}
              disabled={isConnectingWorkspace}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-white border border-[#E4DDD0] text-[#17378C] hover:bg-[#F7F3EA] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isConnectingWorkspace ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {t('sheetsReconnectButton')}
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-white border border-[#E4DDD0] text-[#5A6275] hover:text-[#C03B2B] hover:border-[#EFC5C0] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              {t('sheetsDisconnectButton')}
            </button>
          </div>
        )}
      </div>

      {/* Feedback Banners */}
      {(errorMessage || autoSyncError) && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl bg-[#FDF2F0] border border-[#F2C6C0] px-4 py-3 text-sm text-[#9B2C20]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="space-y-2">
              <span>{errorMessage || autoSyncError}</span>
              {suggestNewTab && (
                <div>
                  <a
                    href={typeof window !== 'undefined' ? window.location.href : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[#EFC5C0] px-3 py-1.5 text-xs font-semibold text-[#17378C] hover:bg-[#FAF7F0] transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('workspaceOpenNewTabBtn')}</span>
                  </a>
                </div>
              )}
            </div>
          </div>
          {errorMessage && (
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setSuggestNewTab(false);
              }}
              className="text-[#9B2C20]/70 hover:text-[#9B2C20] cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-2xl bg-[#EEF8F2] border border-[#BFE2CE] px-4 py-3 text-sm text-[#1B6B4A]"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span className="font-medium">{successMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="text-[#1B6B4A]/70 hover:text-[#1B6B4A] cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Not Connected Gate */}
      {!hasWorkspaceToken ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-8 max-w-2xl">
          <div className="w-12 h-12 rounded-2xl bg-[#EEF8F2] text-[#1B6B4A] flex items-center justify-center mb-4">
            <FileSpreadsheet className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-bold text-[#17378C]">{t('sheetsConnectTitle')}</h2>
          <p className="text-sm text-[#5A6275] mt-2 leading-relaxed">{t('sheetsConnectDesc')}</p>

          {workspaceSettings?.spreadsheetTitle && (
            <div className="mt-4 rounded-2xl bg-[#FAF7F0] border border-[#E4DDD0] px-4 py-3 text-xs text-[#454D5E]">
              <span className="font-semibold text-[#17378C]">{t('sheetsSavedWorkbookLabel')}:</span>{' '}
              <span>{workspaceSettings.spreadsheetTitle}</span>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleConnectGoogleSheets(false)}
              disabled={isConnectingWorkspace}
              className="inline-flex items-center gap-3 bg-white hover:bg-[#F8F9FA] active:bg-[#F1F3F4] text-[#1F1F1F] border border-[#747775] rounded-full px-5 h-11 text-sm font-medium shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              {isConnectingWorkspace ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#17378C]" aria-hidden="true" />
              ) : (
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
              )}
              <span>{isConnectingWorkspace ? t('sheetsConnecting') : t('sheetsConnectButton')}</span>
            </button>
            {insideIframe && (
              <a
                href={typeof window !== 'undefined' ? window.location.href : '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17378C] hover:underline px-2 py-1"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('workspaceOpenNewTabBtn')}</span>
              </a>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Column: Existing Spreadsheets First + Link by URL + Optional Create */}
          <div className="xl:col-span-4 space-y-5">
            {/* Existing Drive Spreadsheets (Primary) */}
            <div className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#17378C]">{t('sheetsYourSpreadsheets')}</h2>
                <button
                  type="button"
                  onClick={() => void loadSpreadsheets()}
                  disabled={isLoadingSpreadsheets}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#17378C] hover:underline cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isLoadingSpreadsheets ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {t('sheetsRefreshList')}
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void loadSpreadsheets(sheetsSearchQuery);
                }}
                className="relative"
              >
                <Search
                  className="w-4 h-4 text-[#5A6275] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={sheetsSearchQuery}
                  onChange={(e) => setSheetsSearchQuery(e.target.value)}
                  placeholder={t('sheetsSearchPlaceholder')}
                  className="w-full rounded-xl border border-[#DDD4C5] bg-[#FFFDF9] pl-9 pr-3 py-2 text-sm text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#17378C]/20 focus:border-[#17378C]"
                />
              </form>

              {isLoadingSpreadsheets ? (
                <div className="py-8 flex items-center justify-center gap-2 text-sm text-[#5A6275]">
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  {t('sheetsLoadingList')}
                </div>
              ) : spreadsheets.length === 0 ? (
                <p className="text-xs text-[#5A6275] py-4 leading-relaxed">{t('sheetsEmptyList')}</p>
              ) : (
                <ul className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {spreadsheets.map((sheet) => {
                    const isSelected = selectedMeta?.spreadsheetId === sheet.id;
                    return (
                      <li key={sheet.id}>
                        <div
                          className={`rounded-2xl border p-3 transition-colors ${
                            isSelected
                              ? 'border-[#1B6B4A] bg-[#EEF8F2]'
                              : 'border-[#EAE3D7] bg-[#FFFDF9] hover:border-[#CFC4B1]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void handleSelectSpreadsheet(sheet.id)}
                              className="text-left flex-1 min-w-0 cursor-pointer"
                            >
                              <p className="text-sm font-semibold text-[#1F2421] truncate">
                                {sheet.name}
                              </p>
                              <p className="text-xs text-[#5A6275] mt-0.5">
                                {formatModifiedDate(sheet.modifiedTime, language)}
                              </p>
                            </button>
                            <a
                              href={sheet.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded-lg text-[#5A6275] hover:text-[#17378C] hover:bg-white/70 shrink-0"
                              title={t('sheetsOpenExternal')}
                            >
                              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            </a>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Link Any Existing Google Sheet by URL or ID */}
              <form
                onSubmit={(e) => void handleLinkByUrl(e)}
                className="pt-3 border-t border-[#EFE9DE] space-y-2"
              >
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[#454D5E]">
                  <Link2 className="w-3.5 h-3.5 text-[#17378C]" aria-hidden="true" />
                  {t('sheetsPasteLinkLabel')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={sheetLinkInput}
                    onChange={(e) => setSheetLinkInput(e.target.value)}
                    placeholder={t('sheetsPasteLinkPlaceholder')}
                    className="flex-1 min-w-0 rounded-xl border border-[#DDD4C5] bg-[#FFFDF9] px-3 py-2 text-xs text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#17378C]/20 focus:border-[#17378C]"
                  />
                  <button
                    type="submit"
                    disabled={isLinkingByUrl || !sheetLinkInput.trim()}
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-semibold px-3 py-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isLinkingByUrl && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {t('sheetsLinkBtn')}
                  </button>
                </div>
              </form>
            </div>

            {/* Optional Create New Workbook (Collapsed by Default) */}
            <div className="bg-white border border-[#E4DDD0] rounded-3xl p-4">
              <button
                type="button"
                onClick={() => setShowCreateWorkbook((prev) => !prev)}
                className="w-full flex items-center justify-between gap-2 text-xs font-semibold text-[#5A6275] hover:text-[#17378C] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <FolderPlus className="w-4 h-4 text-[#1B6B4A]" aria-hidden="true" />
                  {t('sheetsCreateOptionalToggle')}
                </span>
                {showCreateWorkbook ? (
                  <ChevronUp className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              {showCreateWorkbook && (
                <div className="mt-3 pt-3 border-t border-[#EFE9DE] space-y-2.5">
                  <input
                    type="text"
                    value={newWorkbookTitle}
                    onChange={(e) => setNewWorkbookTitle(e.target.value)}
                    placeholder={t('sheetsCreatePlaceholder')}
                    maxLength={120}
                    className="w-full rounded-xl border border-[#DDD4C5] bg-[#FFFDF9] px-3.5 py-2 text-sm text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#17378C]/20 focus:border-[#17378C]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAction({
                        kind: 'create',
                        title:
                          newWorkbookTitle.trim() ||
                          `MEALO Canteen Operations — ${getTodayIsoDate()}`,
                      })
                    }
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B6B4A] hover:bg-[#15563B] text-white text-xs font-semibold px-4 py-2.5 transition-colors cursor-pointer"
                  >
                    <FolderPlus className="w-4 h-4" aria-hidden="true" />
                    {t('sheetsCreateButton')}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Existing Workbook Quick Picker OR Selected Spreadsheet Sync Controls & Live Table */}
          <div className="xl:col-span-8 space-y-5">
            {isLoadingMeta ? (
              <div className="bg-white border border-[#E4DDD0] rounded-3xl p-12 flex items-center justify-center gap-2.5 text-sm text-[#5A6275]">
                <Loader2 className="w-5 h-5 animate-spin text-[#17378C]" aria-hidden="true" />
                {t('loading')}
              </div>
            ) : !selectedMeta ? (
              <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 space-y-5">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-[#EEF8F2] text-[#1B6B4A] flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-[#17378C]">
                      {t('sheetsPickExistingTitle')}
                    </h2>
                    <p className="text-sm text-[#5A6275] mt-1 leading-relaxed">
                      {t('sheetsSelectPrompt')}
                    </p>
                  </div>
                </div>

                {spreadsheets.length > 0 && (
                  <div className="space-y-2.5">
                    {spreadsheets.slice(0, 8).map((sheet) => (
                      <div
                        key={sheet.id}
                        className="rounded-2xl border border-[#EAE3D7] bg-[#FFFDF9] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#17378C] truncate">{sheet.name}</p>
                          <p className="text-xs text-[#5A6275] mt-0.5">
                            {formatModifiedDate(sheet.modifiedTime, language)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleSelectSpreadsheet(sheet.id)}
                            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white border border-[#DDD4C5] text-[#17378C] hover:bg-[#F7F3EA] transition-colors cursor-pointer"
                          >
                            {t('sheetsOpenPreviewBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingAction({
                                kind: 'enable_auto_sync',
                                spreadsheetId: sheet.id,
                                spreadsheetTitle: sheet.name,
                                tabTitle: 'Orders, Menu Items, Waste Management, Payments',
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#1B6B4A] hover:bg-[#15563B] text-white transition-colors cursor-pointer"
                          >
                            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                            {t('sheetsUseAndAutoSyncBtn')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Selected Workbook Header + Live Auto-Sync Card */}
                <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#EFE9DE] pb-4">
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold text-[#17378C] truncate">
                        {selectedMeta.title}
                      </h2>
                      <p className="text-xs text-[#5A6275] mt-0.5 font-mono truncate">
                        ID: {selectedMeta.spreadsheetId}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            kind: 'sync_all',
                            spreadsheetId: selectedMeta.spreadsheetId,
                            spreadsheetTitle: selectedMeta.title,
                            tabTitle: 'Orders, Menu Items, Waste Management, Payments',
                          })
                        }
                        disabled={isAutoSyncing}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF3FF] hover:bg-[#E0E9FF] text-[#17378C] border border-[#C6D5F7] px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('sheetsSyncAllButton')}
                      </button>
                      <a
                        href={selectedMeta.spreadsheetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF8F2] hover:bg-[#DFF1E6] text-[#1B6B4A] border border-[#BFE2CE] px-4 py-2 text-xs font-semibold transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('sheetsOpenExternal')}
                      </a>
                    </div>
                  </div>

                  {/* Live Automatic Sync Switch */}
                  <div
                    className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                      isAutoSyncOn
                        ? 'bg-[#EEF8F2] border-[#BFE2CE]'
                        : 'bg-[#FAF7F0] border-[#E4DDD0]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Sparkles
                          className={`w-4 h-4 ${isAutoSyncOn ? 'text-[#1B6B4A]' : 'text-[#17378C]'}`}
                          aria-hidden="true"
                        />
                        <span className="text-sm font-bold text-[#17378C]">
                          {t('sheetsAutoSyncTitle')}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            isAutoSyncOn
                              ? 'bg-[#1B6B4A] text-white'
                              : 'bg-[#E4DDD0] text-[#454D5E]'
                          }`}
                        >
                          {isAutoSyncOn ? t('toggleOn') : t('toggleOff')}
                        </span>
                        {isAutoSyncing && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B6B4A]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            {t('sheetsAutoSyncingLabel')}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#454D5E] leading-relaxed">
                        {t('sheetsAutoSyncDesc')}
                      </p>
                      {(workspaceSettings?.lastSheetsSyncAt || lastSyncedTabCounts) && (
                        <p className="text-[11px] text-[#1B6B4A] font-semibold tabular-nums">
                          {workspaceSettings?.lastSheetsSyncAt
                            ? `${t('sheetsLastSyncPrefix')} ${formatSyncTime(
                                workspaceSettings.lastSheetsSyncAt,
                                language
                              )}`
                            : ''}
                          {lastSyncedTabCounts
                            ? ` · Orders: ${lastSyncedTabCounts.orders} · Menu: ${lastSyncedTabCounts.menu} · Waste: ${lastSyncedTabCounts.waste} · Payments: ${lastSyncedTabCounts.payments}`
                            : ''}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleToggleAutoSync()}
                      className={`shrink-0 px-4 py-2.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        isAutoSyncOn
                          ? 'bg-white border border-[#BFE2CE] text-[#9B2C20] hover:bg-[#FDF2F0]'
                          : 'bg-[#1B6B4A] hover:bg-[#15563B] text-white'
                      }`}
                    >
                      {isAutoSyncOn ? t('sheetsDisableAutoSyncBtn') : t('sheetsEnableAutoSyncBtn')}
                    </button>
                  </div>

                  {/* 4 Sync Cards: Orders, Menu, Waste, Payments */}
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#5A6275]">
                      {t('sheetsSyncSectionHeading')}
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                      <button
                        type="button"
                        onClick={() => void handlePrepareSync('orders')}
                        disabled={preparingSync !== null}
                        className="text-left rounded-2xl border border-[#E4DDD0] bg-[#FFFDF9] hover:border-[#17378C] hover:bg-[#F7F9FF] p-4 transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[#17378C]">
                            {t('sheetsSyncOrdersBtn')}
                          </span>
                          {preparingSync === 'orders' ? (
                            <Loader2 className="w-4 h-4 animate-spin text-[#17378C]" />
                          ) : (
                            <UploadCloud className="w-4 h-4 text-[#17378C]" aria-hidden="true" />
                          )}
                        </div>
                        <p className="text-xs text-[#5A6275] mt-1.5 leading-relaxed">
                          {t('sheetsSyncOrdersDesc')}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handlePrepareSync('menu')}
                        disabled={preparingSync !== null}
                        className="text-left rounded-2xl border border-[#E4DDD0] bg-[#FFFDF9] hover:border-[#1B6B4A] hover:bg-[#F2FBF6] p-4 transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[#1B6B4A]">
                            {t('sheetsSyncMenuBtn')}
                          </span>
                          {preparingSync === 'menu' ? (
                            <Loader2 className="w-4 h-4 animate-spin text-[#1B6B4A]" />
                          ) : (
                            <UploadCloud className="w-4 h-4 text-[#1B6B4A]" aria-hidden="true" />
                          )}
                        </div>
                        <p className="text-xs text-[#5A6275] mt-1.5 leading-relaxed">
                          {t('sheetsSyncMenuDesc')}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handlePrepareSync('waste')}
                        disabled={preparingSync !== null}
                        className="text-left rounded-2xl border border-[#E4DDD0] bg-[#FFFDF9] hover:border-[#B77911] hover:bg-[#FFF9EB] p-4 transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[#9A630A]">
                            {t('sheetsSyncWasteBtn')}
                          </span>
                          {preparingSync === 'waste' ? (
                            <Loader2 className="w-4 h-4 animate-spin text-[#9A630A]" />
                          ) : (
                            <UploadCloud className="w-4 h-4 text-[#9A630A]" aria-hidden="true" />
                          )}
                        </div>
                        <p className="text-xs text-[#5A6275] mt-1.5 leading-relaxed">
                          {t('sheetsSyncWasteDesc')}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handlePrepareSync('payments')}
                        disabled={preparingSync !== null}
                        className="text-left rounded-2xl border border-[#E4DDD0] bg-[#FFFDF9] hover:border-[#6B3FA0] hover:bg-[#F9F5FF] p-4 transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[#5C318E]">
                            {t('sheetsSyncPaymentsBtn')}
                          </span>
                          {preparingSync === 'payments' ? (
                            <Loader2 className="w-4 h-4 animate-spin text-[#5C318E]" />
                          ) : (
                            <CreditCard className="w-4 h-4 text-[#5C318E]" aria-hidden="true" />
                          )}
                        </div>
                        <p className="text-xs text-[#5A6275] mt-1.5 leading-relaxed">
                          {t('sheetsSyncPaymentsDesc')}
                        </p>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Sheet Tabs & Live Preview Table */}
                <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-[#17378C]">
                        {t('sheetsTabPreviewHeading')}
                      </h3>
                      {sheetRows.length > 0 && (
                        <span className="text-xs text-[#5A6275] tabular-nums">
                          ({Math.max(0, sheetRows.length - 1)} {t('sheetsRowsShownSuffix')})
                        </span>
                      )}
                    </div>
                    {selectedTab && (
                      <button
                        type="button"
                        onClick={() => void loadSheetTabRows(selectedMeta.spreadsheetId, selectedTab)}
                        disabled={isLoadingRows}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17378C] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isLoadingRows ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        {t('sheetsRefreshList')}
                      </button>
                    )}
                  </div>

                  {/* Actual Sheet Tabs from Metadata */}
                  <div className="flex flex-wrap items-center gap-2 border-b border-[#EFE9DE] pb-3">
                    {selectedMeta.sheets.map((tab) => {
                      const active = tab.title === selectedTab;
                      return (
                        <button
                          key={tab.sheetId}
                          type="button"
                          onClick={() => {
                            setSelectedTab(tab.title);
                            void loadSheetTabRows(selectedMeta.spreadsheetId, tab.title);
                          }}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#17378C] text-white'
                              : 'bg-[#F7F3EA] text-[#454D5E] hover:bg-[#ECE5D7]'
                          }`}
                        >
                          {tab.title}
                        </button>
                      );
                    })}
                  </div>

                  {/* Detected Menu Import Banner */}
                  {detectedImportItems.length > 0 && (
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl bg-[#F4F7FF] border border-[#D4DFF7] px-4 py-3">
                      <div className="text-xs text-[#17378C]">
                        <span className="font-bold">{t('sheetsImportBannerTitle')}:</span>{' '}
                        <span className="tabular-nums font-semibold">
                          {detectedImportItems.length}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            kind: 'import_menu',
                            spreadsheetTitle: selectedMeta.title,
                            tabTitle: selectedTab,
                            items: detectedImportItems,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#17378C] hover:bg-[#112A6B] text-white px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('sheetsImportButton')}
                      </button>
                    </div>
                  )}

                  {/* Data Table */}
                  {isLoadingRows ? (
                    <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#5A6275]">
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      {t('sheetsLoadingRows')}
                    </div>
                  ) : sheetRows.length === 0 ? (
                    <p className="text-sm text-[#5A6275] py-8 text-center">{t('sheetsEmptyTab')}</p>
                  ) : (
                    <div className="overflow-x-auto rounded-2xl border border-[#EAE3D7]">
                      <table className="min-w-full text-left text-xs">
                        <thead className="bg-[#FAF7F0] text-[#454D5E] border-b border-[#EAE3D7]">
                          <tr>
                            {sheetRows[0].map((headerCell, colIdx) => (
                              <th
                                key={colIdx}
                                className="px-3.5 py-2.5 font-semibold whitespace-nowrap"
                              >
                                {headerCell || `Col ${colIdx + 1}`}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0EAE0] bg-white">
                          {sheetRows.slice(1, 201).map((row, rowIdx) => (
                            <tr key={rowIdx} className="hover:bg-[#FFFDF9]">
                              {sheetRows[0].map((_, colIdx) => (
                                <td
                                  key={colIdx}
                                  className="px-3.5 py-2 text-[#1F2421] whitespace-nowrap max-w-[260px] truncate tabular-nums"
                                  title={row[colIdx] ?? ''}
                                >
                                  {row[colIdx] ?? ''}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Modal before any write/create/import/auto-sync enable */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sheets-confirm-title"
        >
          <div className="bg-white rounded-3xl border border-[#E4DDD0] max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-[#FFF6E5] text-[#B77911] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                </div>
                <h2 id="sheets-confirm-title" className="text-base font-bold text-[#17378C]">
                  {t('sheetsConfirmTitle')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !isExecutingAction && setPendingAction(null)}
                className="text-[#5A6275] hover:text-[#1F2421] cursor-pointer"
                aria-label={t('cancel')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-[#454D5E] leading-relaxed">
              {pendingAction.kind === 'create'
                ? t('sheetsConfirmCreateBody')
                : pendingAction.kind === 'sync'
                  ? t('sheetsConfirmSyncBody')
                  : pendingAction.kind === 'sync_all'
                    ? t('sheetsConfirmSyncAllBody')
                    : pendingAction.kind === 'enable_auto_sync'
                      ? t('sheetsConfirmAutoSyncBody')
                      : t('sheetsConfirmImportBody')}
            </p>

            <dl className="rounded-2xl bg-[#FAF7F0] border border-[#EAE3D7] p-3.5 text-xs space-y-2">
              <div className="flex justify-between gap-3">
                <dt className="text-[#5A6275]">{t('sheetsConfirmSpreadsheetLabel')}</dt>
                <dd className="font-semibold text-[#1F2421] text-right truncate">
                  {pendingAction.kind === 'create'
                    ? pendingAction.title
                    : pendingAction.spreadsheetTitle}
                </dd>
              </div>
              {pendingAction.kind !== 'create' && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#5A6275]">{t('sheetsConfirmTabLabel')}</dt>
                  <dd className="font-semibold text-[#17378C] text-right">
                    {pendingAction.tabTitle}
                  </dd>
                </div>
              )}
              {pendingAction.kind === 'sync' && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#5A6275]">{t('sheetsConfirmRowsLabel')}</dt>
                  <dd className="font-semibold text-[#1B6B4A] tabular-nums">
                    {Math.max(0, pendingAction.rows.length - 1)}
                  </dd>
                </div>
              )}
              {pendingAction.kind === 'import_menu' && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#5A6275]">{t('sheetsConfirmRowsLabel')}</dt>
                  <dd className="font-semibold text-[#1B6B4A] tabular-nums">
                    {pendingAction.items.length}
                  </dd>
                </div>
              )}
            </dl>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                disabled={isExecutingAction}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-[#5A6275] bg-[#F4F0E8] hover:bg-[#EAE3D7] transition-colors cursor-pointer disabled:opacity-50"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmPendingAction()}
                disabled={isExecutingAction}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-[#1B6B4A] hover:bg-[#15563B] transition-colors cursor-pointer disabled:opacity-60"
              >
                {isExecutingAction && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {isExecutingAction ? t('sheetsConfirmWorking') : t('sheetsConfirmProceedBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
