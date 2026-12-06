// AI-assisted draft - reviewed by team
// Admin laptop interface coordinating date-filtered reports, menu management, user roles, and CSV downloads.

import { BarChart3, BookOpen, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AdminDashboardTab } from '../components/AdminDashboardTab';
import { AdminMenuTab } from '../components/AdminMenuTab';
import { AdminUsersTab } from '../components/AdminUsersTab';
import { AppShell, type NavItem } from '../components/AppShell';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { apiRequest, type AuthUser, type UserRole } from '../lib/api';
import type { AdminReportData, MenuItem } from '../lib/types';

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

interface AdminHomeProps {
  onLogout: () => void;
}

export function AdminHome({ onLogout }: AdminHomeProps) {
  const { token } = useAuth();
  const { t } = useLanguage();

  const [activeTab, setActiveTab] = useState<'overview' | 'menu' | 'users'>('overview');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoDate());
  const [report, setReport] = useState<AdminReportData | null>(null);
  const [isReportLoading, setIsReportLoading] = useState(true);
  const [reportError, setReportError] = useState<string | null>(null);

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isMenuLoading, setIsMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [isUsersLoading, setIsUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);

  const loadReport = useCallback(
    async (dateStr: string) => {
      if (!token) return;
      setIsReportLoading(true);
      try {
        const data = await apiRequest<AdminReportData>(
          `/api/admin/reports?date=${encodeURIComponent(dateStr)}`,
          { token }
        );
        setReport(data);
        setReportError(null);
      } catch {
        setReportError(t('errorGeneric'));
      } finally {
        setIsReportLoading(false);
      }
    },
    [token, t]
  );

  const loadMenu = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<{ items: MenuItem[] }>('/api/admin/menu', { token });
      setMenuItems(data.items);
      setMenuError(null);
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setIsMenuLoading(false);
    }
  }, [token, t]);

  const loadUsers = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<{ users: AuthUser[] }>('/api/admin/users', { token });
      setUsers(data.users);
      setUsersError(null);
    } catch {
      setUsersError(t('errorGeneric'));
    } finally {
      setIsUsersLoading(false);
    }
  }, [token, t]);

  useEffect(() => {
    void loadReport(selectedDate);
  }, [loadReport, selectedDate]);

  useEffect(() => {
    void loadMenu();
    void loadUsers();
  }, [loadMenu, loadUsers]);

  async function handleExportCsv(kind: 'orders' | 'waste') {
    if (!token) return;
    setReportError(null);
    const endpoint = kind === 'orders' ? '/api/admin/export/orders.csv' : '/api/admin/export/waste.csv';
    const filename = kind === 'orders' ? 'mealo-orders.csv' : 'mealo-waste-records.csv';

    try {
      const response = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        setReportError(t('errorGeneric'));
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setReportError(t('errorNetwork'));
    }
  }

  async function handleUploadMenuImage(file: File): Promise<string> {
    if (!token) {
      throw new Error(t('errorGeneric'));
    }
    const formData = new FormData();
    formData.append('image', file);

    let response: Response;
    try {
      response = await fetch('/api/admin/menu/upload-image', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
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

  async function handleCreateMenuItem(payload: {
    name_en: string;
    name_hi: string;
    category_en: string;
    category_hi: string;
    price: number;
    image_path?: string | null;
    is_available: boolean;
  }): Promise<boolean> {
    if (!token) return false;
    setMenuError(null);
    try {
      await apiRequest('/api/admin/menu', {
        method: 'POST',
        body: payload,
        token,
      });
      await loadMenu();
      return true;
    } catch {
      setMenuError(t('errorGeneric'));
      return false;
    }
  }

  async function handleUpdateMenuItem(
    itemId: number,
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
    if (!token) return false;
    setMenuError(null);
    try {
      await apiRequest(`/api/admin/menu/${itemId}`, {
        method: 'PATCH',
        body: payload,
        token,
      });
      await loadMenu();
      return true;
    } catch {
      setMenuError(t('errorGeneric'));
      return false;
    }
  }

  async function handleChangeUserRole(userId: number, role: UserRole): Promise<boolean> {
    if (!token) return false;
    setUsersError(null);
    try {
      const data = await apiRequest<{ user: AuthUser }>(`/api/admin/users/${userId}/role`, {
        method: 'PATCH',
        body: { role },
        token,
      });
      setUsers((prev) => prev.map((entry) => (entry.id === userId ? data.user : entry)));
      return true;
    } catch {
      setUsersError(t('errorGeneric'));
      return false;
    }
  }

  const navItems: NavItem[] = [
    { id: 'overview', label: t('navOverview'), icon: <BarChart3 className="w-4 h-4" aria-hidden="true" /> },
    { id: 'menu', label: t('navMenuManage'), icon: <BookOpen className="w-4 h-4" aria-hidden="true" /> },
    { id: 'users', label: t('navUsers'), icon: <Users className="w-4 h-4" aria-hidden="true" /> },
  ];

  return (
    <AppShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={(tab) => setActiveTab(tab as 'overview' | 'menu' | 'users')}
      onLogout={onLogout}
      variant="desktop-sidebar"
    >
      {activeTab === 'overview' && (
        <AdminDashboardTab
          report={report}
          selectedDate={selectedDate}
          isLoading={isReportLoading}
          errorMessage={reportError}
          onDateChange={(nextDate) => setSelectedDate(nextDate)}
          onResetToday={() => setSelectedDate(getTodayIsoDate())}
          onExportCsv={handleExportCsv}
        />
      )}

      {activeTab === 'menu' && (
        <AdminMenuTab
          items={menuItems}
          isLoading={isMenuLoading}
          errorMessage={menuError}
          onCreateItem={handleCreateMenuItem}
          onUpdateItem={handleUpdateMenuItem}
          onUploadImage={handleUploadMenuImage}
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
    </AppShell>
  );
}
