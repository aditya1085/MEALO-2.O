// Coordinates Staff tabs (Live Orders, Sold-out, Walk-in Order, Waste Log) with real-time Firestore queue & new-order highlighting.

import { ClipboardCheck, PlusSquare, Power, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, type NavItem } from '../components/AppShell';
import { StaffOrdersTab } from '../components/StaffOrdersTab';
import { StaffSoldOutTab } from '../components/StaffSoldOutTab';
import { StaffWalkInTab, type WalkInCustomerDetails } from '../components/StaffWalkInTab';
import { StaffWasteTab } from '../components/StaffWasteTab';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  advanceOrderStatus,
  cancelOrder,
  cancelPendingOrder,
  confirmOrderPayment,
  confirmPendingOrderPayment,
  createWasteRecord,
  fetchStaffPendingOrders,
  getTodayIsoDate,
  isPendingServerOrder,
  listMenuItems,
  listTodayWasteRecords,
  placeOrderAtomic,
  placeOrderPendingPayment,
  subscribeMenuItems,
  subscribeStaffOrders,
  syncMenuAvailabilityToServer,
  syncSingleMenuAvailabilityToServer,
  toggleMenuAvailability,
  triggerOrderNotification,
} from '../lib/firestoreApi';
import { fetchPaymentConfig } from '../lib/paymentClient';
import type {
  MenuItem,
  MerchantSettlementAccount,
  OrderNotificationDelivery,
  OrderRecord,
  OrderStatus,
  WasteReason,
  WasteRecord,
} from '../lib/types';

interface StaffHomeProps {
  onLogout: () => void;
}

export function StaffHome({ onLogout }: StaffHomeProps) {
  const { user, getIdToken } = useAuth();
  const { language, t } = useLanguage();

  const [activeTab, setActiveTab] = useState<'queue' | 'soldout' | 'walkin' | 'waste'>('queue');
  const [firestoreOrders, setFirestoreOrders] = useState<OrderRecord[]>([]);
  const [pendingOrders, setPendingOrders] = useState<OrderRecord[]>([]);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());
  const [pulsingNewIds, setPulsingNewIds] = useState<Set<string>>(new Set());

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isMenuLoading, setIsMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);

  const [isSavingWalkIn, setIsSavingWalkIn] = useState(false);
  const [walkInError, setWalkInError] = useState<string | null>(null);
  const [savedWalkInOrder, setSavedWalkInOrder] = useState<OrderRecord | null>(null);
  const [savedWalkInDelivery, setSavedWalkInDelivery] = useState<OrderNotificationDelivery | null>(null);
  const [merchantAccount, setMerchantAccount] = useState<MerchantSettlementAccount | null>(null);

  const [wasteEntries, setWasteEntries] = useState<WasteRecord[]>([]);
  const [isWasteLoading, setIsWasteLoading] = useState(true);
  const [isSavingWaste, setIsSavingWaste] = useState(false);
  const [wasteError, setWasteError] = useState<string | null>(null);

  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedOrdersRef = useRef(false);

  const loadMenu = useCallback(async () => {
    if (!user) return;
    try {
      const items = await listMenuItems(false);
      setMenuItems(items);
      setMenuError(null);
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setIsMenuLoading(false);
    }
  }, [user, t]);

  const loadWaste = useCallback(async () => {
    if (!user) return;
    try {
      const entries = await listTodayWasteRecords(getTodayIsoDate());
      setWasteEntries(entries);
      setWasteError(null);
    } catch {
      setWasteError(t('errorGeneric'));
    } finally {
      setIsWasteLoading(false);
    }
  }, [user, t]);

  useEffect(() => {
    if (!user) return;
    setIsMenuLoading(true);
    const unsubscribe = subscribeMenuItems(
      false,
      (liveItems) => {
        setMenuItems(liveItems);
        setMenuError(null);
        setIsMenuLoading(false);
        if (liveItems.length > 0) {
          void getIdToken().then((idToken) => {
            if (idToken) {
              void syncMenuAvailabilityToServer(idToken, liveItems);
            }
          });
        }
      },
      () => {
        setMenuError(t('errorGeneric'));
        setIsMenuLoading(false);
      }
    );
    return unsubscribe;
  }, [user, getIdToken, t]);

  useEffect(() => {
    void loadWaste();
    if (user) {
      void getIdToken().then((token) =>
        fetchPaymentConfig(token).then((cfg) => {
          if (cfg?.merchant) setMerchantAccount(cfg.merchant);
        })
      );
    }
  }, [loadWaste, user, getIdToken]);

  // Live Firestore listener for incoming kitchen orders.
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
    const timer = window.setInterval(() => {
      void loadPendingOrders();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [user, loadPendingOrders]);

  const orders = useMemo<OrderRecord[]>(() => {
    const confirmedIds = new Set(firestoreOrders.map((o) => o.id));
    const confirmedNumbers = new Set(firestoreOrders.map((o) => o.order_number));
    const uniquePending = pendingOrders.filter(
      (o) =>
        !confirmedNumbers.has(o.order_number) &&
        !(o.confirmed_order_id && confirmedIds.has(o.confirmed_order_id))
    );
    return [...uniquePending, ...firestoreOrders];
  }, [firestoreOrders, pendingOrders]);

  async function handleConfirmOrderPayment(order: OrderRecord) {
    if (!user) return;
    setBusyOrderId(order.id);
    setOrdersError(null);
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

      void getIdToken().then((idToken) =>
        triggerOrderNotification({
          idToken,
          order: updatedOrder,
          event: 'received',
          language,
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
    const targetOrder = orders.find((o) => o.id === orderId);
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

      if (
        targetOrder &&
        (nextStatus === 'preparing' || nextStatus === 'ready' || nextStatus === 'collected')
      ) {
        void getIdToken().then((idToken) =>
          triggerOrderNotification({
            idToken,
            order: { ...targetOrder, status: nextStatus },
            event: nextStatus,
            language,
          })
        );
      }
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
    const targetOrder = orders.find((o) => o.id === orderId);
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
    } catch {
      setOrdersError(t('errorGeneric'));
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleToggleAvailability(item: MenuItem) {
    if (!user) return;
    setTogglingItemId(item.id);
    setMenuError(null);
    try {
      const currentlyOut = Boolean(item.out_of_stock) || item.is_available === 0;
      const nextAvailable = currentlyOut;
      await toggleMenuAvailability(item.id, nextAvailable);
      setMenuItems((prev) =>
        prev.map((existing) =>
          existing.id === item.id
            ? {
                ...existing,
                is_available: nextAvailable ? 1 : 0,
                out_of_stock: !nextAvailable,
              }
            : existing
        )
      );
      const idToken = await getIdToken();
      if (idToken) {
        void syncSingleMenuAvailabilityToServer(idToken, {
          itemId: item.id,
          nameEn: item.name_en,
          nameHi: item.name_hi,
          outOfStock: !nextAvailable,
          isActive: item.is_active === 1,
          itemType: item.item_type,
          prepTimeMinutes: item.prep_time_minutes,
        });
      }
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setTogglingItemId(null);
    }
  }

  async function handleSaveWalkInOrder(
    quantities: Record<string, number>,
    customer: WalkInCustomerDetails
  ): Promise<boolean> {
    if (!user) return false;
    const itemsPayload = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([itemId, quantity]) => ({ itemId, quantity }));

    if (itemsPayload.length === 0) return false;

    setIsSavingWalkIn(true);
    setWalkInError(null);
    setSavedWalkInDelivery(null);

    try {
      if (!customer.markPaidImmediately) {
        const idToken = await getIdToken();
        if (!idToken) {
          setWalkInError(t('errorGeneric'));
          return false;
        }
        const pendingResult = await placeOrderPendingPayment({
          idToken,
          customerName: customer.customerName || 'Walk-in',
          campusId: customer.campusId,
          notifyEmail: customer.notifyEmail,
          orderType: 'walk_in',
          paymentMethod: customer.paymentMethod,
          language,
          items: itemsPayload,
        });

        if (!pendingResult.ok) {
          const names = pendingResult.unavailableItems
            .map((entry) => (language === 'hi' ? entry.name_hi : entry.name_en))
            .join(', ');
          setWalkInError(`${t('errorItemsUnavailable')} ${names}`);
          await loadMenu();
          return false;
        }

        setSavedWalkInOrder(pendingResult.order);
        setSavedWalkInDelivery(pendingResult.delivery);
        setPendingOrders((prev) => [...prev, pendingResult.order]);
        return true;
      }

      const result = await placeOrderAtomic({
        userId: 'walk_in',
        customerName: customer.customerName || 'Walk-in',
        campusId: customer.campusId,
        notifyEmail: customer.notifyEmail,
        orderType: 'walk_in',
        paymentMethod: customer.paymentMethod,
        markPaidImmediately: true,
        items: itemsPayload,
      });

      if (!result.ok) {
        const names = result.unavailableItems
          .map((entry) => (language === 'hi' ? entry.name_hi : entry.name_en))
          .join(', ');
        setWalkInError(`${t('errorItemsUnavailable')} ${names}`);
        await loadMenu();
        return false;
      }

      setSavedWalkInOrder(result.order);
      if (customer.notifyEmail) {
        const idToken = await getIdToken();
        const delivery = await triggerOrderNotification({
          idToken,
          order: result.order,
          event: 'received',
          language,
        });
        setSavedWalkInDelivery(delivery);
      }
      return true;
    } catch {
      setWalkInError(t('errorGeneric'));
      return false;
    } finally {
      setIsSavingWalkIn(false);
    }
  }

  async function handleLogWaste(payload: {
    itemId: string;
    quantity: number;
    reason: WasteReason;
  }): Promise<boolean> {
    if (!user) return false;
    const item = menuItems.find((m) => m.id === payload.itemId);
    if (!item) return false;

    setIsSavingWaste(true);
    setWasteError(null);
    try {
      const entry = await createWasteRecord({
        item,
        quantity: payload.quantity,
        reason: payload.reason,
        loggedByUid: user.uid,
        loggedByName: user.name,
      });
      setWasteEntries((prev) => [entry, ...prev]);
      return true;
    } catch {
      setWasteError(t('errorGeneric'));
      return false;
    } finally {
      setIsSavingWaste(false);
    }
  }

  const openOrderCount = orders.filter(
    (o) =>
      o.status === 'pending_payment' ||
      o.status === 'received' ||
      o.status === 'preparing' ||
      o.status === 'ready'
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
          onRefresh={() => {
            setOrdersRefreshKey((k) => k + 1);
            void loadPendingOrders();
          }}
          onConfirmPayment={(order) => void handleConfirmOrderPayment(order)}
          onAdvanceOrder={(orderId, currentStatus) => void handleAdvanceOrder(orderId, currentStatus)}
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
          merchant={merchantAccount}
          isSaving={isSavingWalkIn}
          errorMessage={walkInError}
          savedOrder={savedWalkInOrder}
          savedDelivery={savedWalkInDelivery}
          onSaveWalkInOrder={handleSaveWalkInOrder}
          onResetSaved={() => {
            setSavedWalkInOrder(null);
            setSavedWalkInDelivery(null);
          }}
          onViewQueue={() => {
            setSavedWalkInOrder(null);
            setSavedWalkInDelivery(null);
            setActiveTab('queue');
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
