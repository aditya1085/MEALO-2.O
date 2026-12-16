// Admin laptop interface coordinating date-filtered Firestore reports, menu management, Google Drive Picker, user roles, and CSV downloads.

import {
  BarChart3,
  BookOpen,
  ClipboardCheck,
  ExternalLink,
  FileSpreadsheet,
  Landmark,
  LifeBuoy,
  Mail,
  Power,
  Recycle,
  RefreshCw,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminAvailabilityTab } from '../components/AdminAvailabilityTab';
import { AdminDashboardTab } from '../components/AdminDashboardTab';
import { AdminGmailTab } from '../components/AdminGmailTab';
import { AdminMenuTab } from '../components/AdminMenuTab';
import { AdminPaymentsTab } from '../components/AdminPaymentsTab';
import { AdminSheetsTab } from '../components/AdminSheetsTab';
import { AdminSupportTab } from '../components/AdminSupportTab';
import { AdminUsersTab } from '../components/AdminUsersTab';
import { AdminWasteTab } from '../components/AdminWasteTab';
import { AppShell, type NavItem } from '../components/AppShell';
import { StaffOrdersTab } from '../components/StaffOrdersTab';
import { AdminWorkspaceProvider, useAdminWorkspace } from '../context/AdminWorkspaceContext';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { AuthUser, UserRole } from '../lib/api';
import {
  advanceOrderStatus,
  cancelOrder,
  cancelPendingOrder,
  confirmOrderPayment,
  confirmPendingOrderPayment,
  createMenuItem,
  exportOrdersCsvString,
  exportWasteCsvString,
  fetchAdminReportData,
  fetchStaffPendingOrders,
  getTodayIsoDate,
  isMenuSeeded,
  isPendingServerOrder,
  listAllUsers,
  listMenuItems,
  replyToStudentReview,
  seedInitialMenu,
  subscribeAllReviewsAdmin,
  subscribeAllSupportTickets,
  subscribeMenuItems,
  subscribeStaffOrders,
  syncMenuAvailabilityToServer,
  syncSingleMenuAvailabilityToServer,
  toggleMenuAvailability,
  triggerOrderNotification,
  updateMenuItem,
  updateSupportTicketResponse,
  updateUserRole,
} from '../lib/firestoreApi';
import {
  fetchDriveFileAsUpload,
  openGooglePicker,
  type PickedDriveFile,
} from '../lib/googlePicker';
import {
  deleteMerchantQrImage,
  fetchAdminPaymentLedger,
  fetchPaymentConfig,
  updateMerchantSettlementAccount,
  uploadMerchantQrImage,
} from '../lib/paymentClient';
import type {
  AdminPaymentLedgerResponse,
  AdminReportData,
  MenuItem,
  MenuItemType,
  MerchantSettlementAccount,
  OrderRecord,
  OrderStatus,
  PaymentConfig,
  ReviewRecord,
  SupportTicketRecord,
  SupportTicketStatus,
} from '../lib/types';
import { getWorkspaceAuthErrorDetails, isInsideIframe } from '../lib/workspaceClient';

const ALLOWED_DRIVE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

type AdminTabId =
  | 'overview'
  | 'orders'
  | 'payments'
  | 'waste'
  | 'sheets'
  | 'gmail'
  | 'availability'
  | 'menu'
  | 'users'
  | 'support';

interface AdminHomeProps {
  onLogout: () => void;
  initialTab?: AdminTabId;
}

function AdminWorkspaceResumeBanner() {
  const {
    needsResumePrompt,
    isConnectingWorkspace,
    workspaceSettings,
    resumeWorkspaceSession,
  } = useAdminWorkspace();
  const { t } = useLanguage();
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [suggestNewTab, setSuggestNewTab] = useState(false);

  if (!needsResumePrompt) return null;

  const insideIframe = isInsideIframe();

  return (
    <div className="mb-5 rounded-2xl border border-[#C6D5F7] bg-[#EEF3FF] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="space-y-1 min-w-0">
        <p className="text-sm font-bold text-[#17378C]">{t('workspaceResumeBannerTitle')}</p>
        <p className="text-xs text-[#454D5E] leading-relaxed">
          {t('workspaceResumeBannerDesc')}
          {workspaceSettings?.spreadsheetTitle ? ` (${workspaceSettings.spreadsheetTitle})` : ''}
        </p>
        {resumeError && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <p className="text-xs font-medium text-[#9B2C20]">{resumeError}</p>
            {suggestNewTab && (
              <a
                href={typeof window !== 'undefined' ? window.location.href : '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full bg-white border border-[#C6D5F7] px-2.5 py-1 text-[11px] font-semibold text-[#17378C] hover:bg-[#FAF7F0] transition-colors"
              >
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                <span>{t('workspaceOpenNewTabBtn')}</span>
              </a>
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        disabled={isConnectingWorkspace}
        onClick={() => {
          setResumeError(null);
          setSuggestNewTab(false);
          void resumeWorkspaceSession(false).catch((err) => {
            const { key, suggestNewTab: showTabHint } = getWorkspaceAuthErrorDetails(err, 'sheets');
            setResumeError(t(key));
            setSuggestNewTab(showTabHint && insideIframe);
          });
        }}
        className="shrink-0 inline-flex items-center justify-center gap-2 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-semibold px-4 py-2.5 transition-colors cursor-pointer"
      >
        <RefreshCw
          className={`w-3.5 h-3.5 ${isConnectingWorkspace ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        <span>
          {isConnectingWorkspace ? t('workspaceResumingBtn') : t('workspaceResumeBannerBtn')}
        </span>
      </button>
    </div>
  );
}

export function AdminHome({ onLogout, initialTab = 'overview' }: AdminHomeProps) {
  const { user, getIdToken, authorizeGooglePicker, clearGoogleAccessToken } = useAuth();
  const { language, t } = useLanguage();

  const [activeTab, setActiveTab] = useState<AdminTabId>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoDate());
  const [report, setReport] = useState<AdminReportData | null>(null);
  const [isReportLoading, setIsReportLoading] = useState(true);
  const [reportError, setReportError] = useState<string | null>(null);
  const [pickedDriveFile, setPickedDriveFile] = useState<PickedDriveFile | null>(null);
  const [isPickingDrive, setIsPickingDrive] = useState(false);

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isMenuLoading, setIsMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [canSeedMenu, setCanSeedMenu] = useState(false);
  const [isSeedingMenu, setIsSeedingMenu] = useState(false);
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [isUsersLoading, setIsUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);

  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig | null>(null);
  const [paymentLedger, setPaymentLedger] = useState<AdminPaymentLedgerResponse | null>(null);
  const [isPaymentsLoading, setIsPaymentsLoading] = useState(true);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);

  const [supportTickets, setSupportTickets] = useState<SupportTicketRecord[]>([]);
  const [studentReviews, setStudentReviews] = useState<ReviewRecord[]>([]);
  const [isSupportLoading, setIsSupportLoading] = useState(true);
  const [supportError, setSupportError] = useState<string | null>(null);

  const [firestoreOrders, setFirestoreOrders] = useState<OrderRecord[]>([]);
  const [pendingOrders, setPendingOrders] = useState<OrderRecord[]>([]);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [ordersSuccess, setOrdersSuccess] = useState<string | null>(null);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());
  const [pulsingNewIds, setPulsingNewIds] = useState<Set<string>>(new Set());

  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedOrdersRef = useRef(false);

  const loadReport = useCallback(
    async (dateStr: string) => {
      if (!user) return;
      setIsReportLoading(true);
      try {
        const data = await fetchAdminReportData(dateStr);
        setReport(data);
        setReportError(null);
      } catch {
        setReportError(t('errorGeneric'));
      } finally {
        setIsReportLoading(false);
      }
    },
    [user, t]
  );

  const loadMenu = useCallback(async () => {
    if (!user) return;
    try {
      const [items, seeded] = await Promise.all([listMenuItems(true), isMenuSeeded()]);
      setMenuItems(items);
      setCanSeedMenu(items.length === 0 && !seeded);
      setMenuError(null);
      const idToken = await getIdToken();
      if (idToken && items.length > 0) {
        void syncMenuAvailabilityToServer(idToken, items);
      }
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setIsMenuLoading(false);
    }
  }, [user, getIdToken, t]);

  // Live Firestore subscription for menu items so Availability changes sync in real time with Staff & Students.
  useEffect(() => {
    if (!user) return;
    setIsMenuLoading(true);
    let cancelled = false;

    void isMenuSeeded()
      .then((seeded) => {
        if (!cancelled) {
          setCanSeedMenu((prev) => prev && !seeded);
        }
      })
      .catch(() => {
        // Non-fatal seed marker check.
      });

    const unsubscribe = subscribeMenuItems(
      true,
      (liveItems) => {
        setMenuItems(liveItems);
        setMenuError(null);
        setIsMenuLoading(false);
        if (liveItems.length > 0) {
          setCanSeedMenu(false);
          void getIdToken().then((idToken) => {
            if (idToken) {
              void syncMenuAvailabilityToServer(idToken, liveItems);
            }
          });
        } else {
          void isMenuSeeded()
            .then((seeded) => {
              if (!cancelled) setCanSeedMenu(!seeded);
            })
            .catch(() => {});
        }
      },
      () => {
        setMenuError(t('errorGeneric'));
        setIsMenuLoading(false);
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [user, getIdToken, t]);

  const loadUsers = useCallback(async () => {
    if (!user) return;
    try {
      const list = await listAllUsers();
      setUsers(list);
      setUsersError(null);
    } catch {
      setUsersError(t('errorGeneric'));
    } finally {
      setIsUsersLoading(false);
    }
  }, [user, t]);

  const loadPayments = useCallback(async () => {
    if (!user) return;
    setIsPaymentsLoading(true);
    try {
      const idToken = await getIdToken();
      const [cfg, ledger] = await Promise.all([
        fetchPaymentConfig(idToken),
        fetchAdminPaymentLedger(idToken),
      ]);
      if (cfg) setPaymentConfig(cfg);
      setPaymentLedger(ledger);
      setPaymentsError(null);
    } catch {
      setPaymentsError(t('errorGeneric'));
    } finally {
      setIsPaymentsLoading(false);
    }
  }, [user, getIdToken, t]);

  useEffect(() => {
    void loadReport(selectedDate);
  }, [loadReport, selectedDate]);

  useEffect(() => {
    void loadUsers();
    void loadPayments();
  }, [loadUsers, loadPayments]);

  useEffect(() => {
    if (!user) return;
    setIsSupportLoading(true);
    const unsubTickets = subscribeAllSupportTickets(
      (list) => {
        setSupportTickets(list);
        setSupportError(null);
        setIsSupportLoading(false);
      },
      () => {
        setSupportError(t('errorGeneric'));
        setIsSupportLoading(false);
      }
    );
    const unsubReviews = subscribeAllReviewsAdmin(
      (list) => {
        setStudentReviews(list);
        setSupportError(null);
        setIsSupportLoading(false);
      },
      () => {
        setSupportError(t('errorGeneric'));
        setIsSupportLoading(false);
      }
    );
    return () => {
      unsubTickets();
      unsubReviews();
    };
  }, [user, t]);

  // Live Firestore listener for incoming canteen orders so Admin can accept and manage orders directly.
  useEffect(() => {
    if (!user) return;
    setIsOrdersLoading(true);
    const unsubscribe = subscribeStaffOrders(
      (fetched) => {
        if (hasLoadedOrdersRef.current) {
          const newlyArrived: string[] = [];
          for (const order of fetched) {
            if (!seenOrderIdsRef.current.has(order.id) && order.status === 'received') {
              newlyArrived.push(order.id);
            }
          }
          if (newlyArrived.length > 0) {
            setHighlightedIds((prev) => {
              const next = new Set(prev);
              for (const id of newlyArrived) next.add(id);
              return next;
            });
            setPulsingNewIds((prev) => {
              const next = new Set(prev);
              for (const id of newlyArrived) next.add(id);
              return next;
            });
            window.setTimeout(() => {
              setPulsingNewIds((prev) => {
                const next = new Set(prev);
                for (const id of newlyArrived) next.delete(id);
                return next;
              });
            }, 3000);
          }
        }

        const nextSeen = new Set<string>();
        for (const order of fetched) {
          nextSeen.add(order.id);
        }
        seenOrderIdsRef.current = nextSeen;
        hasLoadedOrdersRef.current = true;

        setFirestoreOrders(fetched);
        setOrdersError(null);
        setIsOrdersLoading(false);
      },
      () => {
        setOrdersError(t('errorGeneric'));
        setIsOrdersLoading(false);
      }
    );

    return unsubscribe;
  }, [user, ordersRefreshKey, t]);

  const loadPendingOrders = useCallback(async () => {
    if (!user) return;
    const token = await getIdToken();
    const list = await fetchStaffPendingOrders(token);
    setPendingOrders(list);
  }, [user, getIdToken]);

  useEffect(() => {
    void loadPendingOrders();
  }, [loadPendingOrders, ordersRefreshKey]);

  useEffect(() => {
    if (!user) return;
    const intervalMs = activeTab === 'orders' ? 6000 : 15000;
    const timer = window.setInterval(() => {
      void loadPendingOrders();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [user, activeTab, loadPendingOrders]);

  const liveOrders = useMemo<OrderRecord[]>(() => {
    const confirmedIds = new Set(firestoreOrders.map((o) => o.id));
    const confirmedNumbers = new Set(firestoreOrders.map((o) => o.order_number));
    const uniquePending = pendingOrders.filter(
      (o) =>
        !confirmedNumbers.has(o.order_number) &&
        !(o.confirmed_order_id && confirmedIds.has(o.confirmed_order_id))
    );
    return [...uniquePending, ...firestoreOrders];
  }, [firestoreOrders, pendingOrders]);

  const showOrdersSuccess = useCallback((message: string) => {
    setOrdersSuccess(message);
    window.setTimeout(() => {
      setOrdersSuccess((prev) => (prev === message ? null : prev));
    }, 3500);
  }, []);

  async function handleConfirmOrderPayment(order: OrderRecord) {
    if (!user) return;
    setBusyOrderId(order.id);
    setOrdersError(null);
    setOrdersSuccess(null);
    try {
      if (isPendingServerOrder(order.id)) {
        const idToken = await getIdToken();
        if (!idToken) {
          setOrdersError(t('errorGeneric'));
          return;
        }
        const result = await confirmPendingOrderPayment({
          mode: 'staff',
          idToken,
          actorUid: user.uid,
          order,
          paymentMethod: order.payment_method,
          language,
        });
        if (!result.ok) {
          const names = result.unavailableItems
            .map((entry) => (language === 'hi' ? entry.name_hi : entry.name_en))
            .join(', ');
          setOrdersError(`${t('errorItemsUnavailable')} ${names}`);
          await loadMenu();
          return;
        }
        setPendingOrders((prev) => prev.filter((o) => o.id !== order.id));
        showOrdersSuccess(`${t('adminOrderAcceptedNotice')} (#${order.order_number})`);
        void loadPayments();
        void loadReport(selectedDate);
        return;
      }

      const confirmed = await confirmOrderPayment(order.id, {
        paymentMethod: order.payment_method,
      });

      const updatedOrder: OrderRecord = {
        ...order,
        status: 'received',
        payment_status: 'paid',
        payment_method: confirmed.paymentMethod,
        payment_ref: confirmed.paymentRef,
      };

      showOrdersSuccess(`${t('adminOrderAcceptedNotice')} (#${order.order_number})`);
      void loadPayments();
      void loadReport(selectedDate);

      void getIdToken().then((idToken) =>
        triggerOrderNotification({
          idToken,
          order: updatedOrder,
          event: 'received',
          language,
          fallbackEmail: users.find((u) => u.uid === order.user_id)?.email ?? null,
        })
      );
    } catch {
      setOrdersError(t('errorGeneric'));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleAdvanceOrder(orderId: string, currentStatus: OrderStatus) {
    if (!user) return;
    setBusyOrderId(orderId);
    setOrdersError(null);
    setOrdersSuccess(null);
    const targetOrder = liveOrders.find((o) => o.id === orderId);
    const nextStatus: OrderStatus | null =
      currentStatus === 'received'
        ? 'preparing'
        : currentStatus === 'preparing'
          ? 'ready'
          : currentStatus === 'ready'
            ? 'collected'
            : null;

    try {
      await advanceOrderStatus(orderId, currentStatus);
      setHighlightedIds((prev) => {
        if (!prev.has(orderId)) return prev;
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
      setPulsingNewIds((prev) => {
        if (!prev.has(orderId)) return prev;
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });

      if (targetOrder) {
        if (currentStatus === 'received') {
          showOrdersSuccess(`${t('adminOrderAcceptedNotice')} (#${targetOrder.order_number})`);
        }
        if (nextStatus === 'preparing' || nextStatus === 'ready' || nextStatus === 'collected') {
          void getIdToken().then((idToken) =>
            triggerOrderNotification({
              idToken,
              order: { ...targetOrder, status: nextStatus },
              event: nextStatus,
              language,
              fallbackEmail:
                targetOrder.notify_email ||
                users.find((u) => u.uid === targetOrder.user_id)?.email ||
                null,
            })
          );
        }
      }
      void loadReport(selectedDate);
    } catch {
      setOrdersError(t('errorGeneric'));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleCancelOrder(orderId: string) {
    if (!user) return;
    setBusyOrderId(orderId);
    setOrdersError(null);
    setOrdersSuccess(null);
    const targetOrder = liveOrders.find((o) => o.id === orderId);
    try {
      if (isPendingServerOrder(orderId)) {
        const idToken = await getIdToken();
        if (!idToken) throw new Error('missing_token');
        await cancelPendingOrder(orderId, idToken, language);
        setPendingOrders((prev) => prev.filter((o) => o.id !== orderId));
        return;
      }

      await cancelOrder(orderId);
      setHighlightedIds((prev) => {
        if (!prev.has(orderId)) return prev;
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
      setPulsingNewIds((prev) => {
        if (!prev.has(orderId)) return prev;
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });

      if (targetOrder) {
        void getIdToken().then((idToken) =>
          triggerOrderNotification({
            idToken,
            order: { ...targetOrder, status: 'cancelled' },
            event: 'cancelled',
            language,
          })
        );
      }
      void loadReport(selectedDate);
    } catch {
      setOrdersError(t('errorGeneric'));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleSeedMenu() {
    if (!user) return;
    setIsSeedingMenu(true);
    setMenuError(null);
    try {
      await seedInitialMenu(user.uid);
      await loadMenu();
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setIsSeedingMenu(false);
    }
  }

  async function handleExportCsv(kind: 'orders' | 'waste') {
    if (!user) return;
    setReportError(null);
    const filename = kind === 'orders' ? 'mealo-orders.csv' : 'mealo-waste-records.csv';

    try {
      const idToken = kind === 'orders' ? await getIdToken() : null;
      const csvText =
        kind === 'orders' ? await exportOrdersCsvString(users, idToken) : await exportWasteCsvString();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setReportError(t('errorGeneric'));
    }
  }

  async function handleUploadMenuImage(file: File): Promise<string> {
    const idToken = await getIdToken();
    if (!idToken) {
      throw new Error(t('errorGeneric'));
    }
    const formData = new FormData();
    formData.append('image', file);

    let response: Response;
    try {
      response = await fetch('/api/admin/menu/upload-image', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
        body: formData,
      });
    } catch {
      throw new Error(t('errorNetwork'));
    }

    const data = (await response.json().catch(() => null)) as
      | { image_path?: string; error?: string }
      | null;

    if (!response.ok || !data?.image_path) {
      if (data?.error === 'image_too_large') {
        throw new Error(t('imageTooLargeError'));
      }
      if (data?.error === 'invalid_image_type') {
        throw new Error(t('imageTypeError'));
      }
      throw new Error(t('errorGeneric'));
    }

    return data.image_path;
  }

  async function handlePickMenuImageFromDrive(): Promise<{
    image_path: string;
    driveFileName: string;
  } | null> {
    let accessToken: string;
    try {
      accessToken = await authorizeGooglePicker();
    } catch {
      throw new Error(t('drivePickerError'));
    }

    const picked = await openGooglePicker({ accessToken, imagesOnly: true }).catch(() => {
      throw new Error(t('drivePickerError'));
    });
    if (!picked) {
      return null;
    }

    if (!ALLOWED_DRIVE_IMAGE_TYPES.has(picked.mimeType)) {
      throw new Error(t('driveImageUnsupportedError'));
    }

    let file: File;
    try {
      file = await fetchDriveFileAsUpload(picked, accessToken);
    } catch (err) {
      if (err instanceof Error && err.message === 'drive_token_expired') {
        clearGoogleAccessToken();
        const refreshedToken = await authorizeGooglePicker(true).catch(() => {
          throw new Error(t('drivePickerError'));
        });
        file = await fetchDriveFileAsUpload(picked, refreshedToken).catch(() => {
          throw new Error(t('drivePickerError'));
        });
      } else {
        throw new Error(t('drivePickerError'));
      }
    }

    if (file.size > MAX_IMAGE_BYTES) {
      throw new Error(t('imageTooLargeError'));
    }

    const imagePath = await handleUploadMenuImage(file);
    return { image_path: imagePath, driveFileName: picked.name };
  }

  async function handleOpenDrivePicker() {
    setReportError(null);
    setIsPickingDrive(true);
    try {
      const accessToken = await authorizeGooglePicker();
      const picked = await openGooglePicker({ accessToken, imagesOnly: false });
      if (picked) {
        setPickedDriveFile(picked);
      }
    } catch {
      clearGoogleAccessToken();
      setReportError(t('drivePickerError'));
    } finally {
      setIsPickingDrive(false);
    }
  }

  async function handleCreateMenuItem(payload: {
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
  }): Promise<boolean> {
    if (!user) return false;
    setMenuError(null);
    try {
      const createdId = await createMenuItem(payload);
      const idToken = await getIdToken();
      if (idToken) {
        const outOfStock =
          typeof payload.out_of_stock === 'boolean' ? payload.out_of_stock : !payload.is_available;
        const itemType = payload.item_type ?? 'ready_to_serve';
        const prepTimeMinutes =
          itemType === 'made_to_order' ? payload.prep_time_minutes ?? 10 : 0;
        void syncSingleMenuAvailabilityToServer(idToken, {
          itemId: createdId,
          nameEn: payload.name_en,
          nameHi: payload.name_hi,
          outOfStock,
          isActive: true,
          itemType,
          prepTimeMinutes,
        });
      }
      return true;
    } catch {
      setMenuError(t('errorGeneric'));
      return false;
    }
  }

  async function handleUpdateMenuItem(
    itemId: string,
    payload: {
      name_en?: string;
      name_hi?: string;
      category_en?: string;
      category_hi?: string;
      price?: number;
      image_path?: string | null;
      is_available?: boolean;
      out_of_stock?: boolean;
      is_active?: boolean;
      item_type?: MenuItemType;
      prep_time_minutes?: number;
      description?: string;
    }
  ): Promise<boolean> {
    if (!user) return false;
    setMenuError(null);
    try {
      await updateMenuItem(itemId, payload);
      const existing = menuItems.find((item) => item.id === itemId);
      const idToken = await getIdToken();
      if (idToken && existing) {
        const nextOutOfStock =
          typeof payload.out_of_stock === 'boolean'
            ? payload.out_of_stock
            : typeof payload.is_available === 'boolean'
              ? !payload.is_available
              : existing.out_of_stock;
        const nextType = payload.item_type ?? existing.item_type;
        const nextPrep =
          nextType === 'ready_to_serve'
            ? 0
            : typeof payload.prep_time_minutes === 'number'
              ? payload.prep_time_minutes
              : existing.prep_time_minutes;
        void syncSingleMenuAvailabilityToServer(idToken, {
          itemId,
          nameEn: payload.name_en ?? existing.name_en,
          nameHi: payload.name_hi ?? existing.name_hi,
          outOfStock: nextOutOfStock,
          isActive: typeof payload.is_active === 'boolean' ? payload.is_active : existing.is_active === 1,
          itemType: nextType,
          prepTimeMinutes: nextPrep,
        });
      }
      return true;
    } catch {
      setMenuError(t('errorGeneric'));
      return false;
    }
  }

  async function handleToggleOutOfStock(item: MenuItem, nextOutOfStock: boolean): Promise<boolean> {
    if (!user) return false;
    setTogglingItemId(item.id);
    setMenuError(null);
    try {
      await toggleMenuAvailability(item.id, !nextOutOfStock);
      const idToken = await getIdToken();
      if (idToken) {
        void syncSingleMenuAvailabilityToServer(idToken, {
          itemId: item.id,
          nameEn: item.name_en,
          nameHi: item.name_hi,
          outOfStock: nextOutOfStock,
          isActive: item.is_active === 1,
          itemType: item.item_type,
          prepTimeMinutes: item.prep_time_minutes,
        });
      }
      return true;
    } catch {
      setMenuError(t('errorGeneric'));
      return false;
    } finally {
      setTogglingItemId(null);
    }
  }

  async function handleChangeUserRole(userId: string, role: UserRole): Promise<boolean> {
    if (!user) return false;
    setUsersError(null);
    try {
      await updateUserRole(userId, role);
      setUsers((prev) => prev.map((entry) => (entry.id === userId ? { ...entry, role } : entry)));
      return true;
    } catch {
      setUsersError(t('errorGeneric'));
      return false;
    }
  }

  async function handleSaveMerchantAccount(
    account: Omit<MerchantSettlementAccount, 'configured_by_admin' | 'updated_at' | 'qr_image_path'>
  ): Promise<boolean> {
    if (!user) return false;
    setPaymentsError(null);
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('missing_token');
      const updated = await updateMerchantSettlementAccount({ idToken, account });
      setPaymentConfig((prev) =>
        prev ? { ...prev, upiReady: Boolean(updated.upi_id), merchant: updated } : prev
      );
      setPaymentLedger((prev) => (prev ? { ...prev, merchant: updated } : prev));
      return true;
    } catch {
      setPaymentsError(t('errorGeneric'));
      return false;
    }
  }

  async function handleUploadQrImage(file: File): Promise<boolean> {
    if (!user) return false;
    setPaymentsError(null);
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('missing_token');
      const updated = await uploadMerchantQrImage({ idToken, file });
      setPaymentConfig((prev) => (prev ? { ...prev, merchant: updated } : prev));
      setPaymentLedger((prev) => (prev ? { ...prev, merchant: updated } : prev));
      return true;
    } catch {
      return false;
    }
  }

  async function handleDeleteQrImage(): Promise<boolean> {
    if (!user) return false;
    setPaymentsError(null);
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('missing_token');
      const updated = await deleteMerchantQrImage(idToken);
      setPaymentConfig((prev) => (prev ? { ...prev, merchant: updated } : prev));
      setPaymentLedger((prev) => (prev ? { ...prev, merchant: updated } : prev));
      return true;
    } catch {
      return false;
    }
  }

  async function handleUpdateTicket(
    ticketId: string,
    payload: { status: SupportTicketStatus; staffReply: string }
  ): Promise<boolean> {
    if (!user) return false;
    setSupportError(null);
    try {
      await updateSupportTicketResponse(ticketId, {
        status: payload.status,
        staffReply: payload.staffReply,
        repliedBy: user.name,
      });
      return true;
    } catch {
      setSupportError(t('errorGeneric'));
      return false;
    }
  }

  async function handleUpdateReview(
    reviewId: string,
    payload: { staffReply: string; isPublished: boolean }
  ): Promise<boolean> {
    if (!user) return false;
    setSupportError(null);
    try {
      await replyToStudentReview(reviewId, {
        staffReply: payload.staffReply,
        repliedBy: user.name,
        isPublished: payload.isPublished,
      });
      return true;
    } catch {
      setSupportError(t('errorGeneric'));
      return false;
    }
  }

  const openOrderCount = liveOrders.filter(
    (o) =>
      o.status === 'pending_payment' ||
      o.status === 'received' ||
      o.status === 'preparing' ||
      o.status === 'ready'
  ).length;
  const ordersNavLabel =
    openOrderCount > 0 ? `${t('navAdminOrders')} (${openOrderCount})` : t('navAdminOrders');

  const navItems: NavItem[] = [
    { id: 'overview', label: t('navOverview'), icon: <BarChart3 className="w-4 h-4" aria-hidden="true" /> },
    { id: 'orders', label: ordersNavLabel, icon: <ClipboardCheck className="w-4 h-4" aria-hidden="true" /> },
    { id: 'payments', label: t('navPayments'), icon: <Landmark className="w-4 h-4" aria-hidden="true" /> },
    { id: 'waste', label: t('navAdminWaste'), icon: <Recycle className="w-4 h-4" aria-hidden="true" /> },
    { id: 'sheets', label: t('navAdminSheets'), icon: <FileSpreadsheet className="w-4 h-4" aria-hidden="true" /> },
    { id: 'gmail', label: t('navAdminGmail'), icon: <Mail className="w-4 h-4" aria-hidden="true" /> },
    { id: 'availability', label: t('navItemAvailability'), icon: <Power className="w-4 h-4" aria-hidden="true" /> },
    { id: 'menu', label: t('navMenuManage'), icon: <BookOpen className="w-4 h-4" aria-hidden="true" /> },
    { id: 'users', label: t('navUsers'), icon: <Users className="w-4 h-4" aria-hidden="true" /> },
    { id: 'support', label: t('navAdminSupport'), icon: <LifeBuoy className="w-4 h-4" aria-hidden="true" /> },
  ];

  return (
    <AdminWorkspaceProvider
      users={users}
      orders={liveOrders}
      menuItems={menuItems}
      paymentLedger={paymentLedger}
      merchant={paymentLedger?.merchant ?? paymentConfig?.merchant ?? null}
    >
      <AppShell
        navItems={navItems}
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab as AdminTabId)}
        onLogout={onLogout}
        variant="desktop-sidebar"
      >
        <AdminWorkspaceResumeBanner />
        {activeTab === 'overview' && (
        <AdminDashboardTab
          report={report}
          selectedDate={selectedDate}
          isLoading={isReportLoading}
          errorMessage={reportError}
          pickedDriveFile={pickedDriveFile}
          isPickingDrive={isPickingDrive}
          onOpenDrivePicker={handleOpenDrivePicker}
          onClearPickedDriveFile={() => setPickedDriveFile(null)}
          onDateChange={(nextDate) => setSelectedDate(nextDate)}
          onResetToday={() => setSelectedDate(getTodayIsoDate())}
          onExportCsv={handleExportCsv}
          openOrdersCount={openOrderCount}
          onOpenOrders={() => setActiveTab('orders')}
        />
      )}

      {activeTab === 'orders' && (
        <StaffOrdersTab
          orders={liveOrders}
          isLoading={isOrdersLoading}
          errorMessage={ordersError}
          successMessage={ordersSuccess}
          highlightedIds={highlightedIds}
          pulsingNewIds={pulsingNewIds}
          busyOrderId={busyOrderId}
          title={t('adminOrdersTitle')}
          helper={t('adminOrdersHelper')}
          portalMode="admin"
          onRefresh={() => {
            setOrdersRefreshKey((k) => k + 1);
            void loadPendingOrders();
          }}
          onConfirmPayment={(order) => void handleConfirmOrderPayment(order)}
          onAdvanceOrder={(orderId, currentStatus) => void handleAdvanceOrder(orderId, currentStatus)}
          onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
        />
      )}

      {activeTab === 'payments' && (
        <AdminPaymentsTab
          paymentConfig={paymentConfig}
          ledger={paymentLedger}
          isLoading={isPaymentsLoading}
          errorMessage={paymentsError}
          onRefresh={() => void loadPayments()}
          onSaveMerchantAccount={handleSaveMerchantAccount}
          onUploadQrImage={handleUploadQrImage}
          onDeleteQrImage={handleDeleteQrImage}
        />
      )}

      {activeTab === 'availability' && (
        <AdminAvailabilityTab
          items={menuItems}
          isLoading={isMenuLoading}
          errorMessage={menuError}
          togglingItemId={togglingItemId}
          onToggleOutOfStock={handleToggleOutOfStock}
        />
      )}

      {activeTab === 'menu' && (
        <AdminMenuTab
          items={menuItems}
          isLoading={isMenuLoading}
          errorMessage={menuError}
          canSeedMenu={canSeedMenu}
          isSeedingMenu={isSeedingMenu}
          togglingItemId={togglingItemId}
          onSeedMenu={handleSeedMenu}
          onCreateItem={handleCreateMenuItem}
          onUpdateItem={handleUpdateMenuItem}
          onToggleOutOfStock={handleToggleOutOfStock}
          onUploadImage={handleUploadMenuImage}
          onPickImageFromDrive={handlePickMenuImageFromDrive}
        />
      )}

      {activeTab === 'users' && (
        <AdminUsersTab
          users={users}
          isLoading={isUsersLoading}
          errorMessage={usersError}
          onChangeUserRole={handleChangeUserRole}
        />
      )}

      {activeTab === 'support' && (
        <AdminSupportTab
          tickets={supportTickets}
          reviews={studentReviews}
          isLoading={isSupportLoading}
          errorMessage={supportError}
          onUpdateTicket={handleUpdateTicket}
          onUpdateReview={handleUpdateReview}
        />
      )}

      {activeTab === 'waste' && (
        <AdminWasteTab
          users={users}
          onChangeUserRole={handleChangeUserRole}
        />
      )}

      {activeTab === 'sheets' && (
        <AdminSheetsTab
          users={users}
          menuItems={menuItems}
          paymentLedger={paymentLedger}
          onCreateMenuItem={handleCreateMenuItem}
        />
      )}

      {activeTab === 'gmail' && (
        <AdminGmailTab
          users={users}
          orders={liveOrders}
          tickets={supportTickets}
          merchant={paymentLedger?.merchant ?? paymentConfig?.merchant ?? null}
        />
      )}
      </AppShell>
    </AdminWorkspaceProvider>
  );
}
