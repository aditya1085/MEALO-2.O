// Shared frontend TypeScript interfaces for menu items, cart lines, orders, Direct UPI payments, settlement accounts, waste logs, and admin reports.

export type OrderStatus =
  | 'pending_payment'
  | 'received'
  | 'preparing'
  | 'ready'
  | 'collected'
  | 'cancelled';

export type PaymentMethod = 'upi' | 'card' | 'campus_wallet' | 'cash_counter';
export type PaymentStatus = 'pending' | 'paid';
export type WasteReason = 'overcooked' | 'unsold' | 'expired' | 'spoiled' | 'other';

export interface MerchantSettlementAccount {
  business_name: string;
  account_holder_name: string;
  bank_name: string;
  branch_name: string;
  account_type: 'current' | 'savings';
  account_last4: string;
  ifsc_code: string;
  upi_id: string;
  qr_image_path: string;
  support_email: string;
  configured_by_admin: boolean;
  updated_at: string;
}

export interface PaymentConfig {
  upiReady: boolean;
  merchant: MerchantSettlementAccount;
}

export interface PaymentTransactionRecord {
  id: string;
  pending_order_id: string;
  confirmed_order_id: string;
  order_number: string;
  user_id: string;
  customer_name: string;
  campus_id: string;
  amount: number;
  currency: string;
  payment_channel: 'upi' | 'counter';
  payment_method: PaymentMethod;
  instrument_detail: string;
  payment_ref: string;
  status: 'verified' | 'failed';
  settled_to_name: string;
  settled_to_bank: string;
  settled_to_account_last4: string;
  settled_to_ifsc: string;
  settled_to_upi: string;
  created_at: string;
}

export interface AdminPaymentLedgerResponse {
  transactions: PaymentTransactionRecord[];
  summary: {
    upiTotal: number;
    upiCount: number;
    counterTotal: number;
    counterCount: number;
    totalVerifiedAmount: number;
    pendingCount: number;
    pendingAmount: number;
  };
  merchant: MerchantSettlementAccount;
}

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
}

export interface OrderRecord {
  id: string;
  order_number: string;
  user_id: string | null;
  customer_name?: string | null;
  campus_id?: string | null;
  notify_email?: string | null;
  order_type: 'online' | 'walk_in';
  status: OrderStatus;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  payment_ref: string;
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

export type SupportTicketCategory =
  | 'payment_upi'
  | 'order_issue'
  | 'food_quality'
  | 'account'
  | 'other';

export type SupportTicketStatus = 'open' | 'in_progress' | 'resolved';

export interface SupportTicketRecord {
  id: string;
  ticket_number: string;
  user_id: string;
  student_name: string;
  campus_id: string | null;
  category: SupportTicketCategory;
  order_number: string | null;
  subject: string;
  message: string;
  status: SupportTicketStatus;
  staff_reply: string | null;
  replied_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReviewRecord {
  id: string;
  user_id: string;
  student_name: string;
  dish_id: string | null;
  dish_name_en: string | null;
  dish_name_hi: string | null;
  order_number: string | null;
  rating: number;
  comment: string;
  is_published: boolean;
  staff_reply: string | null;
  replied_by: string | null;
  created_at: string;
  updated_at: string;
}
