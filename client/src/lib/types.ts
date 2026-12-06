// Shared frontend TypeScript interfaces for menu items, cart lines, orders, waste logs, and admin reports.

export type OrderStatus = 'received' | 'preparing' | 'ready' | 'collected' | 'cancelled';
export type WasteReason = 'overcooked' | 'unsold' | 'expired' | 'spoiled' | 'other';

export interface MenuItem {
  id: string;
  name_en: string;
  name_hi: string;
  category_en: string;
  category_hi: string;
  price: number;
  image_path: string | null;
  is_available: number;
  is_active: number;
  sort_order?: number;
}

export interface CartLine {
  item: MenuItem;
  quantity: number;
}

export interface OrderItemDetail {
  id: string;
  order_id: string;
  item_id: string;
  quantity: number;
  unit_price: number;
  name_en: string;
  name_hi: string;
  image_path: string | null;
}

export interface OrderNotificationDelivery {
  emailSent: boolean;
  emailConfigured: boolean;
  whatsappSent: boolean;
  whatsappConfigured: boolean;
}

export interface OrderRecord {
  id: string;
  order_number: string;
  user_id: string | null;
  customer_name?: string | null;
  campus_id?: string | null;
  notify_email?: string | null;
  notify_whatsapp?: string | null;
  order_type: 'online' | 'walk_in';
  status: OrderStatus;
  total_amount: number;
  order_date?: string;
  items_summary?: string;
  created_at: string;
  updated_at: string;
  items: OrderItemDetail[];
}

export interface WasteRecord {
  id: string;
  waste_date: string;
  item_id: string;
  quantity: number;
  reason: WasteReason;
  created_at: string;
  name_en: string;
  name_hi: string;
  logged_by_name: string | null;
}

export interface AdminReportData {
  selectedDate: string;
  ordersToday: number;
  revenueToday: number;
  statusCounts: Record<OrderStatus, number>;
  topItems: Array<{
    id: string;
    name_en: string;
    name_hi: string;
    total_quantity: number;
    total_sales: number;
  }>;
  wasteByReason: Array<{
    reason: WasteReason;
    total_quantity: number;
    entry_count: number;
  }>;
  wasteEntries: WasteRecord[];
  ordersPerDay: Array<{
    date: string;
    count: number;
  }>;
}
