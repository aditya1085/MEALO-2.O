// Coordinates Staff tabs (Live Orders, Sold-out, Walk-in Order, Waste Log) with real-time Firestore queue & new-order highlighting.

import { ClipboardCheck, PlusSquare, Power, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountProfileSection } from '../components/AccountProfileSection';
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
import {
  cancelAndRefundOrderOnEngine,
  fetchQueueInsights,
  makeIdempotencyKey,
  syncOrderToEngine,
  transitionOrderOnEngine,
} from '../lib/orderEngineClient';
import { fetchPaymentConfig } from '../lib/paymentClient';
import type {
  KitchenBatchSummary,
  MenuItem,
  MerchantSettlementAccount,
  OrderNotificationDelivery,
  OrderQueueInsight,
  OrderRecord,
  OrderRefundRecord,
  OrderStatus,
  WasteReason,
  WasteRecord,
} from '../lib/types';

interface StaffHomeProps {
  onLogout: () => void;
}

export function StaffHome({ onLogout }: StaffHomeProps) {
  const { user, getIdToken, refreshProfile } = useAuth();
  const { language, t } = useLanguage();

  const [activeTab, setActiveTab] = useState<'queue' | 'soldout' | 'walkin' | 'waste'>('queue');
  const [showAccount, setShowAccount] = useState(false);
  const [firestoreOrders, setFirestoreOrders] = useState<OrderRecord[]>([]);
  const [pendingOrders, setPendingOrders] = useState<OrderRecord[]>([]);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [ordersSuccess, setOrdersSuccess] = useState<string | null>(null);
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
  const [insightsByOrderNumber, setInsightsByOrderNumber] = useState<
    Record<string, OrderQueueInsight>
  >({});
  const [kitchenBatches, setKitchenBatches] = useState<KitchenBatchSummary[]>([]);
  const [refundsByOrderNumber, setRefundsByOrderNumber] = useState<
    Record<string, OrderRefundRecord>
  >({});

  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedOrdersRef = useRef(false);
  const syncedToEngineRef = useRef<Set<string>>(new Set());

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

  const loadQueueInsights = useCallback(async () => {
    if (!user) return;
    const token = await getIdToken();
    const snap = await fetchQueueInsights(token);
    if (!snap) return;
    const insightMap: Record<string, OrderQueueInsight> = {};
    for (const item of snap.insights) {
      insightMap[item.orderNumber] = item;
    }
    const refundMap: Record<string, OrderRefundRecord> = {};
    for (const ref of snap.refunds) {
      refundMap[ref.order_number] = ref;
    }
    setInsightsByOrderNumber(insightMap);
    setKitchenBatches(snap.batches);
    setRefundsByOrderNumber(refundMap);
  }, [user, getIdToken]);

  useEffect(() => {
    void loadPendingOrders();
    void loadQueueInsights();
  }, [loadPendingOrders, loadQueueInsights, ordersRefreshKey]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      void loadPendingOrders();
      void loadQueueInsights();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [user, loadPendingOrders, loadQueueInsights]);

  // Backfill any live Firestore kitchen orders missing from the SQLite execution engine so Counter LED TV is complete.
  useEffect(() => {
    if (!user || firestoreOrders.length === 0) return;
    const missing = firestoreOrders.filter(
      (o) =>
        (o.status === 'received' || o.status === 'preparing' || o.status === 'ready') &&
        !insightsByOrderNumber[o.order_number] &&
        !syncedToEngineRef.current.has(o.order_number)
    );
    if (missing.length === 0) return;

    for (const o of missing) {
      syncedToEngineRef.current.add(o.order_number);
    }

    void getIdToken().then(async (token) => {
      if (!token) return;
      await Promise.all(
        missing.map((o) =>
          syncOrderToEngine({
            idToken: token,
            order: o,
            language,
            emitEvent: false,
          })
        )
      );
      void loadQueueInsights();
    });
  }, [user, firestoreOrders, insightsByOrderNumber, getIdToken, language, loadQueueInsights]);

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

      void getIdToken().then(async (idToken) => {
        await syncOrderToEngine({
          idToken,
          order: updatedOrder,
          language,
          emitEvent: false,
        });
        await loadQueueInsights();
        void triggerOrderNotification({
          idToken,
          order: updatedOrder,
          event: 'received',
          language,
        });
      });
    } catch {
      void refreshProfile();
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
      const idToken = await getIdToken();
      if (targetOrder && idToken) {
        const engineRes = await transitionOrderOnEngine({
          idToken,
          order: targetOrder,
          targetStatus: nextStatus ?? undefined,
          advance: true,
          language,
          idempotencyKey: makeIdempotencyKey(`adv_${targetOrder.order_number}_${currentStatus}`),
        });
        if (!engineRes.ok) {
          setOrdersError(t('errorGeneric'));
          setOrdersRefreshKey((k) => k + 1);
          return;
        }
      }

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
        showOrdersSuccess(`${t('adminOrderAcceptedNotice')} (#${targetOrder.order_number})`);
      }

      void loadQueueInsights();

      if (
        targetOrder &&
        (nextStatus === 'preparing' || nextStatus === 'ready' || nextStatus === 'collected')
      ) {
        void triggerOrderNotification({
          idToken,
          order: { ...targetOrder, status: nextStatus },
          event: nextStatus,
          language,
        });
      }
    } catch {
      void refreshProfile();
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
      const idToken = await getIdToken();
      if (isPendingServerOrder(orderId)) {
        if (!idToken) throw new Error('missing_token');
        await cancelPendingOrder(orderId, idToken, language);
        setPendingOrders((prev) => prev.filter((o) => o.id !== orderId));
        return;
      }

      if (targetOrder && idToken) {
        const engineRes = await cancelAndRefundOrderOnEngine({
          idToken,
          order: targetOrder,
          reason: 'Cancelled by canteen staff',
          language,
          idempotencyKey: makeIdempotencyKey(`stcancel_${targetOrder.order_number}`),
        });
        if (!engineRes.ok) {
          setOrdersError(t('errorGeneric'));
          return;
        }
        if (engineRes.refund && engineRes.refund.refund_amount > 0) {
          const refRecord = engineRes.refund;
          setRefundsByOrderNumber((prev) => ({
            ...prev,
            [refRecord.order_number]: refRecord,
          }));
        }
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

      void loadQueueInsights();

      if (targetOrder) {
        void triggerOrderNotification({
          idToken,
          order: { ...targetOrder, status: 'cancelled' },
          event: 'cancelled',
          language,
        });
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
      const idToken = await getIdToken();
      await syncOrderToEngine({
        idToken,
        order: result.order,
        language,
        emitEvent: false,
      });
      void loadQueueInsights();
      if (customer.notifyEmail) {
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
    {
      id: 'queue',
      label: queueTabLabel,
      icon: <ClipboardCheck className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'soldout',
      label: t('navSoldOut'),
      icon: <Power className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'walkin',
      label: t('navWalkIn'),
      icon: <PlusSquare className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'waste',
      label: t('navWaste'),
      icon: <Trash2 className="w-5 h-5" aria-hidden="true" />,
    },
  ];

  return (
    <AppShell
      navItems={navItems}
      activeTab={showAccount ? '' : activeTab}
      onTabChange={(tab) => {
        setShowAccount(false);
        if (tab !== 'walkin') {
          setSavedWalkInOrder(null);
        }
        setActiveTab(tab as 'queue' | 'soldout' | 'walkin' | 'waste');
      }}
      onOpenAccount={() => setShowAccount((prev) => !prev)}
      accountActive={showAccount}
      onLogout={onLogout}
      variant="mobile-first"
    >
      {showAccount ? (
        <AccountProfileSection onBack={() => setShowAccount(false)} />
      ) : (
        <>
          {activeTab === 'queue' && (
        <StaffOrdersTab
          orders={orders}
          isLoading={isOrdersLoading}
          errorMessage={ordersError}
          successMessage={ordersSuccess}
          highlightedIds={highlightedIds}
          pulsingNewIds={pulsingNewIds}
          busyOrderId={busyOrderId}
          insightsByOrderNumber={insightsByOrderNumber}
          kitchenBatches={kitchenBatches}
          refundsByOrderNumber={refundsByOrderNumber}
          onRefresh={() => {
            setOrdersRefreshKey((k) => k + 1);
            void loadPendingOrders();
            void loadQueueInsights();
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
        </>
      )}
    </AppShell>
  );
}
