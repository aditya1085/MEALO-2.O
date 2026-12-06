// AI-assisted draft - reviewed by team
// Coordinates Staff tabs (Live Orders, Sold-out, Walk-in Order), 10-second polling, and new-order highlighting.

import { ClipboardCheck, PlusSquare, Power, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell, type NavItem } from '../components/AppShell';
import { StaffOrdersTab } from '../components/StaffOrdersTab';
import { StaffSoldOutTab } from '../components/StaffSoldOutTab';
import { StaffWalkInTab } from '../components/StaffWalkInTab';
import { StaffWasteTab } from '../components/StaffWasteTab';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { apiRequest } from '../lib/api';
import type { MenuItem, OrderRecord, WasteReason, WasteRecord } from '../lib/types';

interface StaffHomeProps {
  onLogout: () => void;
}

export function StaffHome({ onLogout }: StaffHomeProps) {
  const { token } = useAuth();
  const { language, t } = useLanguage();

  const [activeTab, setActiveTab] = useState<'queue' | 'soldout' | 'walkin' | 'waste'>('queue');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<number | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<Set<number>>(new Set());
  const [pulsingNewIds, setPulsingNewIds] = useState<Set<number>>(new Set());

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isMenuLoading, setIsMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [togglingItemId, setTogglingItemId] = useState<number | null>(null);

  const [isSavingWalkIn, setIsSavingWalkIn] = useState(false);
  const [walkInError, setWalkInError] = useState<string | null>(null);
  const [savedWalkInOrder, setSavedWalkInOrder] = useState<OrderRecord | null>(null);

  const [wasteEntries, setWasteEntries] = useState<WasteRecord[]>([]);
  const [isWasteLoading, setIsWasteLoading] = useState(true);
  const [isSavingWaste, setIsSavingWaste] = useState(false);
  const [wasteError, setWasteError] = useState<string | null>(null);

  const seenOrderIdsRef = useRef<Set<number>>(new Set());
  const hasLoadedOrdersRef = useRef(false);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<{ orders: OrderRecord[] }>('/api/staff/orders', { token });
      const fetched = data.orders;

      if (hasLoadedOrdersRef.current) {
        const newlyArrived: number[] = [];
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

      const nextSeen = new Set<number>();
      for (const order of fetched) {
        nextSeen.add(order.id);
      }
      seenOrderIdsRef.current = nextSeen;
      hasLoadedOrdersRef.current = true;

      setOrders(fetched);
      setOrdersError(null);
    } catch {
      setOrdersError(t('errorGeneric'));
    } finally {
      setIsOrdersLoading(false);
    }
  }, [token, t]);

  const loadMenu = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<{ items: MenuItem[] }>('/api/staff/menu', { token });
      setMenuItems(data.items);
      setMenuError(null);
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setIsMenuLoading(false);
    }
  }, [token, t]);

  const loadWaste = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<{ entries: WasteRecord[] }>('/api/staff/waste', { token });
      setWasteEntries(data.entries);
      setWasteError(null);
    } catch {
      setWasteError(t('errorGeneric'));
    } finally {
      setIsWasteLoading(false);
    }
  }, [token, t]);

  useEffect(() => {
    void loadOrders();
    void loadMenu();
    void loadWaste();
  }, [loadOrders, loadMenu, loadWaste]);

  // Auto-refresh live orders every 10 seconds so incoming student orders appear automatically.
  useEffect(() => {
    if (!token) return;
    const intervalId = window.setInterval(() => {
      void loadOrders();
    }, 10000);
    return () => window.clearInterval(intervalId);
  }, [token, loadOrders]);

  async function handleAdvanceOrder(orderId: number) {
    if (!token) return;
    setBusyOrderId(orderId);
    setOrdersError(null);
    try {
      await apiRequest(`/api/staff/orders/${orderId}/advance`, {
        method: 'POST',
        token,
      });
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
      await loadOrders();
    } catch {
      setOrdersError(t('errorGeneric'));
      await loadOrders();
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleCancelOrder(orderId: number) {
    if (!token) return;
    setBusyOrderId(orderId);
    setOrdersError(null);
    try {
      await apiRequest(`/api/staff/orders/${orderId}/cancel`, {
        method: 'POST',
        token,
      });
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
      await loadOrders();
    } catch {
      setOrdersError(t('errorGeneric'));
      await loadOrders();
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleToggleAvailability(item: MenuItem) {
    if (!token) return;
    setTogglingItemId(item.id);
    setMenuError(null);
    try {
      const nextAvailable = item.is_available !== 1;
      const data = await apiRequest<{ item: MenuItem }>(`/api/staff/menu/${item.id}/availability`, {
        method: 'PATCH',
        body: { isAvailable: nextAvailable },
        token,
      });
      setMenuItems((prev) => prev.map((existing) => (existing.id === item.id ? data.item : existing)));
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setTogglingItemId(null);
    }
  }

  async function handleSaveWalkInOrder(quantities: Record<number, number>): Promise<boolean> {
    if (!token) return false;
    const itemsPayload = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([idStr, quantity]) => ({ itemId: Number(idStr), quantity }));

    if (itemsPayload.length === 0) return false;

    setIsSavingWalkIn(true);
    setWalkInError(null);

    try {
      const response = await fetch('/api/staff/walkin-orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ items: itemsPayload }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409 && Array.isArray(data.unavailableItems)) {
          const names = (data.unavailableItems as Array<{ name_en: string; name_hi: string }>)
            .map((entry) => (language === 'hi' ? entry.name_hi : entry.name_en))
            .join(', ');
          setWalkInError(`${t('errorItemsUnavailable')} ${names}`);
          await loadMenu();
        } else {
          setWalkInError(t('errorGeneric'));
        }
        return false;
      }

      setSavedWalkInOrder(data.order as OrderRecord);
      await loadOrders();
      return true;
    } catch {
      setWalkInError(t('errorNetwork'));
      return false;
    } finally {
      setIsSavingWalkIn(false);
    }
  }

  async function handleLogWaste(payload: {
    itemId: number;
    quantity: number;
    reason: WasteReason;
  }): Promise<boolean> {
    if (!token) return false;
    setIsSavingWaste(true);
    setWasteError(null);
    try {
      const data = await apiRequest<{ entry: WasteRecord }>('/api/staff/waste', {
        method: 'POST',
        body: payload,
        token,
      });
      setWasteEntries((prev) => [data.entry, ...prev]);
      return true;
    } catch {
      setWasteError(t('errorGeneric'));
      return false;
    } finally {
      setIsSavingWaste(false);
    }
  }

  const openOrderCount = orders.filter(
    (o) => o.status === 'received' || o.status === 'preparing' || o.status === 'ready'
  ).length;
  const queueTabLabel = openOrderCount > 0 ? `${t('navLiveOrders')} (${openOrderCount})` : t('navLiveOrders');

  const navItems: NavItem[] = [
    { id: 'queue', label: queueTabLabel, icon: <ClipboardCheck className="w-5 h-5" aria-hidden="true" /> },
    { id: 'soldout', label: t('navSoldOut'), icon: <Power className="w-5 h-5" aria-hidden="true" /> },
    { id: 'walkin', label: t('navWalkIn'), icon: <PlusSquare className="w-5 h-5" aria-hidden="true" /> },
    { id: 'waste', label: t('navWaste'), icon: <Trash2 className="w-5 h-5" aria-hidden="true" /> },
  ];

  return (
    <AppShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={(tab) => {
        if (tab !== 'walkin') {
          setSavedWalkInOrder(null);
        }
        setActiveTab(tab as 'queue' | 'soldout' | 'walkin' | 'waste');
      }}
      onLogout={onLogout}
      variant="mobile-first"
    >
      {activeTab === 'queue' && (
        <StaffOrdersTab
          orders={orders}
          isLoading={isOrdersLoading}
          errorMessage={ordersError}
          highlightedIds={highlightedIds}
          pulsingNewIds={pulsingNewIds}
          busyOrderId={busyOrderId}
          onRefresh={() => void loadOrders()}
          onAdvanceOrder={(orderId) => void handleAdvanceOrder(orderId)}
          onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
        />
      )}

      {activeTab === 'soldout' && (
        <StaffSoldOutTab
          items={menuItems}
          isLoading={isMenuLoading}
          errorMessage={menuError}
          togglingItemId={togglingItemId}
          onToggleAvailability={(item) => void handleToggleAvailability(item)}
        />
      )}

      {activeTab === 'walkin' && (
        <StaffWalkInTab
          items={menuItems}
          isSaving={isSavingWalkIn}
          errorMessage={walkInError}
          savedOrder={savedWalkInOrder}
          onSaveWalkInOrder={handleSaveWalkInOrder}
          onResetSaved={() => setSavedWalkInOrder(null)}
          onViewQueue={() => {
            setSavedWalkInOrder(null);
            setActiveTab('queue');
            void loadOrders();
          }}
        />
      )}

      {activeTab === 'waste' && (
        <StaffWasteTab
          items={menuItems}
          entries={wasteEntries}
          isLoading={isWasteLoading}
          isSaving={isSavingWaste}
          errorMessage={wasteError}
          onLogWaste={handleLogWaste}
        />
      )}
    </AppShell>
  );
}
