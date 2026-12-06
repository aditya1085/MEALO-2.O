// AI-assisted draft - reviewed by team
// Coordinates Student tabs (Menu, Cart, My Orders), live cart state, and 10-second order auto-refresh.

import { ClipboardList, ShoppingBag, UtensilsCrossed } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell, type NavItem } from '../components/AppShell';
import { StudentCartTab } from '../components/StudentCartTab';
import { StudentMenuTab } from '../components/StudentMenuTab';
import { StudentOrdersTab } from '../components/StudentOrdersTab';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { apiRequest, type ApiError } from '../lib/api';
import type { CartLine, MenuItem, OrderRecord } from '../lib/types';

const GUIDE_DISMISSED_KEY = 'mealo_how_it_works_dismissed';

interface StudentHomeProps {
  onLogout: () => void;
}

export function StudentHome({ onLogout }: StudentHomeProps) {
  const { token } = useAuth();
  const { language, t } = useLanguage();

  const [activeTab, setActiveTab] = useState<'menu' | 'cart' | 'orders'>('menu');
  const [showGuide, setShowGuide] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(GUIDE_DISMISSED_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isMenuLoading, setIsMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);

  const [cartQuantities, setCartQuantities] = useState<Record<number, number>>({});
  const [cartBumpTick, setCartBumpTick] = useState(0);
  const [animateCards, setAnimateCards] = useState(true);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<OrderRecord | null>(null);

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<number | null>(null);

  const loadMenu = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<{ items: MenuItem[] }>('/api/student/menu', { token });
      setMenuItems(data.items);
      setMenuError(null);
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setIsMenuLoading(false);
    }
  }, [token, t]);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<{ orders: OrderRecord[] }>('/api/student/orders', { token });
      setOrders(data.orders);
      setOrdersError(null);
    } catch {
      setOrdersError(t('errorGeneric'));
    } finally {
      setIsOrdersLoading(false);
    }
  }, [token, t]);

  useEffect(() => {
    void loadMenu();
    void loadOrders();
  }, [loadMenu, loadOrders]);

  // Auto-refresh orders every 10 seconds so status changes from kitchen staff appear promptly.
  useEffect(() => {
    if (!token) return;
    const intervalId = window.setInterval(() => {
      void loadOrders();
    }, 10000);
    return () => window.clearInterval(intervalId);
  }, [token, loadOrders]);

  // Play staggered entrance only once on the initial menu load.
  useEffect(() => {
    if (isMenuLoading || menuItems.length === 0 || !animateCards) return;
    const timer = window.setTimeout(() => {
      setAnimateCards(false);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [isMenuLoading, menuItems.length, animateCards]);

  function handleDismissGuide() {
    setShowGuide(false);
    try {
      window.localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors in restricted iframes.
    }
  }

  function handleAddItem(item: MenuItem) {
    if (item.is_available === 0) return;
    setConfirmedOrder(null);
    setCartError(null);
    setCartBumpTick((prev) => prev + 1);
    setCartQuantities((prev) => ({
      ...prev,
      [item.id]: (prev[item.id] ?? 0) + 1,
    }));
  }

  function handleChangeQuantity(itemId: number, delta: number) {
    setCartError(null);
    if (delta > 0) {
      setCartBumpTick((prev) => prev + 1);
    }
    setCartQuantities((prev) => {
      const next = (prev[itemId] ?? 0) + delta;
      if (next <= 0) {
        const updated = { ...prev };
        delete updated[itemId];
        return updated;
      }
      return { ...prev, [itemId]: Math.min(next, 50) };
    });
  }

  function handleRemoveItem(itemId: number) {
    setCartError(null);
    setCartQuantities((prev) => {
      const updated = { ...prev };
      delete updated[itemId];
      return updated;
    });
  }

  const cartLines = useMemo<CartLine[]>(() => {
    const itemById = new Map(menuItems.map((item) => [item.id, item]));
    const lines: CartLine[] = [];
    for (const [idStr, quantity] of Object.entries(cartQuantities)) {
      const item = itemById.get(Number(idStr));
      if (item && quantity > 0) {
        lines.push({ item, quantity });
      }
    }
    return lines;
  }, [menuItems, cartQuantities]);

  const totalCartCount = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.quantity, 0),
    [cartLines]
  );

  const totalCartAmount = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.item.price * line.quantity, 0),
    [cartLines]
  );

  async function handlePlaceOrder() {
    if (!token || cartLines.length === 0) return;
    setIsPlacingOrder(true);
    setCartError(null);

    try {
      const payload = {
        items: cartLines.map((line) => ({
          itemId: line.item.id,
          quantity: line.quantity,
        })),
      };

      const response = await fetch('/api/student/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409 && Array.isArray(data.unavailableItems)) {
          const names = (data.unavailableItems as Array<{ name_en: string; name_hi: string }>)
            .map((item) => (language === 'hi' ? item.name_hi : item.name_en))
            .join(', ');
          setCartError(`${t('errorItemsUnavailable')} ${names}`);
          await loadMenu();
        } else {
          setCartError(t('errorGeneric'));
        }
        return;
      }

      setConfirmedOrder(data.order as OrderRecord);
      setCartQuantities({});
      await loadOrders();
    } catch {
      setCartError(t('errorNetwork'));
    } finally {
      setIsPlacingOrder(false);
    }
  }

  async function handleCancelOrder(orderId: number) {
    if (!token) return;
    setCancellingOrderId(orderId);
    setOrdersError(null);
    try {
      await apiRequest(`/api/student/orders/${orderId}/cancel`, {
        method: 'POST',
        token,
      });
      await loadOrders();
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.code === 'cannot_cancel_order') {
        setOrdersError(t('errorCannotCancel'));
        await loadOrders();
      } else {
        setOrdersError(t('errorGeneric'));
      }
    } finally {
      setCancellingOrderId(null);
    }
  }

  const cartLabel = totalCartCount > 0 ? `${t('navCart')} (${totalCartCount})` : t('navCart');

  const navItems: NavItem[] = [
    { id: 'menu', label: t('navMenu'), icon: <UtensilsCrossed className="w-5 h-5" aria-hidden="true" /> },
    {
      id: 'cart',
      label: cartLabel,
      icon: <ShoppingBag className="w-5 h-5" aria-hidden="true" />,
      bumpKey: cartBumpTick,
    },
    { id: 'orders', label: t('navMyOrders'), icon: <ClipboardList className="w-5 h-5" aria-hidden="true" /> },
  ];

  return (
    <AppShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={(tab) => {
        if (tab !== 'cart') {
          setConfirmedOrder(null);
        }
        setActiveTab(tab as 'menu' | 'cart' | 'orders');
      }}
      onLogout={onLogout}
      variant="mobile-first"
    >
      <div key={activeTab} className="mealo-page-fade">
        {activeTab === 'menu' && (
          <StudentMenuTab
            items={menuItems}
            isLoading={isMenuLoading}
            error={menuError}
            cartQuantities={cartQuantities}
            showGuide={showGuide}
            animateCards={animateCards}
            cartBumpTick={cartBumpTick}
            onDismissGuide={handleDismissGuide}
            onAddItem={handleAddItem}
            onChangeQuantity={handleChangeQuantity}
            onGoToCart={() => {
              setConfirmedOrder(null);
              setActiveTab('cart');
            }}
          />
        )}

        {activeTab === 'cart' && (
          <StudentCartTab
            cartLines={cartLines}
            totalAmount={totalCartAmount}
            isPlacing={isPlacingOrder}
            errorMessage={cartError}
            confirmedOrder={confirmedOrder}
            onChangeQuantity={handleChangeQuantity}
            onRemoveItem={handleRemoveItem}
            onPlaceOrder={() => void handlePlaceOrder()}
            onGoToMenu={() => {
              setConfirmedOrder(null);
              setActiveTab('menu');
            }}
            onTrackOrder={() => {
              setConfirmedOrder(null);
              setActiveTab('orders');
              void loadOrders();
            }}
          />
        )}

        {activeTab === 'orders' && (
          <StudentOrdersTab
            orders={orders}
            isLoading={isOrdersLoading}
            errorMessage={ordersError}
            cancellingId={cancellingOrderId}
            onRefresh={() => void loadOrders()}
            onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
            onGoToMenu={() => setActiveTab('menu')}
          />
        )}
      </div>
    </AppShell>
  );
}
