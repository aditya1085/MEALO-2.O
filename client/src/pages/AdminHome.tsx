// Admin laptop interface coordinating date-filtered Firestore reports, menu management, Google Drive Picker, user roles, and CSV downloads.

import { BarChart3, BookOpen, Landmark, LifeBuoy, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AdminDashboardTab } from '../components/AdminDashboardTab';
import { AdminMenuTab } from '../components/AdminMenuTab';
import { AdminPaymentsTab } from '../components/AdminPaymentsTab';
import { AdminSupportTab } from '../components/AdminSupportTab';
import { AdminUsersTab } from '../components/AdminUsersTab';
import { AppShell, type NavItem } from '../components/AppShell';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { AuthUser, UserRole } from '../lib/api';
import {
  createMenuItem,
  exportOrdersCsvString,
  exportWasteCsvString,
  fetchAdminReportData,
  getTodayIsoDate,
  isMenuSeeded,
  listAllUsers,
  listMenuItems,
  replyToStudentReview,
  seedInitialMenu,
  subscribeAllReviewsAdmin,
  subscribeAllSupportTickets,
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
  MerchantSettlementAccount,
  PaymentConfig,
  ReviewRecord,
  SupportTicketRecord,
  SupportTicketStatus,
} from '../lib/types';

const ALLOWED_DRIVE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

interface AdminHomeProps {
  onLogout: () => void;
  initialTab?: 'overview' | 'payments' | 'menu' | 'users' | 'support';
}

export function AdminHome({ onLogout, initialTab = 'overview' }: AdminHomeProps) {
  const { user, getIdToken, authorizeGooglePicker, clearGoogleAccessToken } = useAuth();
  const { t } = useLanguage();

  const [activeTab, setActiveTab] = useState<'overview' | 'payments' | 'menu' | 'users' | 'support'>(
    initialTab
  );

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
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setIsMenuLoading(false);
    }
  }, [user, t]);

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
    void loadMenu();
    void loadUsers();
    void loadPayments();
  }, [loadMenu, loadUsers, loadPayments]);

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
      const csvText =
        kind === 'orders' ? await exportOrdersCsvString(users) : await exportWasteCsvString();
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
  }): Promise<boolean> {
    if (!user) return false;
    setMenuError(null);
    try {
      await createMenuItem(payload);
      await loadMenu();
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
      is_active?: boolean;
    }
  ): Promise<boolean> {
    if (!user) return false;
    setMenuError(null);
    try {
      await updateMenuItem(itemId, payload);
      await loadMenu();
      return true;
    } catch {
      setMenuError(t('errorGeneric'));
      return false;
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

  const navItems: NavItem[] = [
    { id: 'overview', label: t('navOverview'), icon: <BarChart3 className="w-4 h-4" aria-hidden="true" /> },
    { id: 'payments', label: t('navPayments'), icon: <Landmark className="w-4 h-4" aria-hidden="true" /> },
    { id: 'menu', label: t('navMenuManage'), icon: <BookOpen className="w-4 h-4" aria-hidden="true" /> },
    { id: 'users', label: t('navUsers'), icon: <Users className="w-4 h-4" aria-hidden="true" /> },
    { id: 'support', label: t('navAdminSupport'), icon: <LifeBuoy className="w-4 h-4" aria-hidden="true" /> },
  ];

  return (
    <AppShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={(tab) => setActiveTab(tab as 'overview' | 'payments' | 'menu' | 'users' | 'support')}
      onLogout={onLogout}
      variant="desktop-sidebar"
    >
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

      {activeTab === 'menu' && (
        <AdminMenuTab
          items={menuItems}
          isLoading={isMenuLoading}
          errorMessage={menuError}
          canSeedMenu={canSeedMenu}
          isSeedingMenu={isSeedingMenu}
          onSeedMenu={handleSeedMenu}
          onCreateItem={handleCreateMenuItem}
          onUpdateItem={handleUpdateMenuItem}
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
    </AppShell>
  );
}
