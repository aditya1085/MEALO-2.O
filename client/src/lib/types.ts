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

export type MenuItemType = 'ready_to_serve' | 'made_to_order';

export interface MenuItem {
  id: string;
  name_en: string;
  name_hi: string;
  category_en: string;
  category_hi: string;
  price: number;
  image_path: string | null;
  is_available: number;
  out_of_stock: boolean;
  item_type: MenuItemType;
  prep_time_minutes: number;
  description: string;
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
  item_type?: MenuItemType;
  prep_time_minutes?: number;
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
  confirmed_order_id?: string;
  total_amount: number;
  order_date?: string;
  items_summary?: string;
  estimated_prep_minutes?: number;
  has_made_to_order?: boolean;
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

export type WasteCategory = 'solid' | 'liquid' | 'compostable' | 'recyclable';
export type WasteUnit = 'kg' | 'liters';
export type WasteRequestStatus =
  | 'available'
  | 'accepted'
  | 'on_the_way'
  | 'collected'
  | 'completed'
  | 'cancelled';

export interface CanteenLocation {
  id: string;
  name: string;
  location: string;
  is_active: number;
  created_at: string;
}

export interface StaffCanteenAssignment {
  staff_uid: string;
  staff_name: string;
  staff_email: string;
  canteen_id: string;
  canteen_name: string;
  assigned_by: string;
  updated_at: string;
}

export interface WasteCollectorProfile {
  id: string;
  user_id: string;
  name: string;
  email: string;
  phone: string;
  zone: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface WasteManagementRecord {
  id: string;
  request_code: string;
  canteen_id: string;
  canteen_name: string;
  staff_uid: string;
  staff_name: string;
  staff_email: string;
  published_by_role: 'admin' | 'staff';
  waste_type: WasteCategory;
  quantity: number;
  unit: WasteUnit;
  description: string;
  collection_instructions: string;
  pickup_location: string;
  staff_photo_path: string;
  status: WasteRequestStatus;
  collector_id: string;
  collector_uid: string;
  collector_name: string;
  collector_email: string;
  collector_phone: string;
  collector_zone: string;
  pickup_date: string;
  scheduled_time: string;
  collected_quantity: number | null;
  collector_remarks: string;
  completion_photo_path: string;
  record_date: string;
  assigned_at: string;
  accepted_at: string;
  collected_at: string;
  verified_at: string;
  verified_by: string;
  cancelled_at: string;
  cancelled_by: string;
  created_at: string;
  updated_at: string;
}

export interface WasteUnitTotals {
  kg: number;
  liters: number;
  count: number;
}

export interface WasteAdminAnalytics {
  todayDate: string;
  statusCounts: {
    total: number;
    available: number;
    unaccepted: number;
    accepted: number;
    onTheWay: number;
    collected: number;
    completed: number;
    cancelled: number;
  };
  cards: {
    generatedToday: WasteUnitTotals;
    pendingCollection: WasteUnitTotals;
    collectedTotal: WasteUnitTotals;
    compostableTotal: WasteUnitTotals;
    liquidTotal: WasteUnitTotals;
    solidTotal: WasteUnitTotals;
    recyclableTotal: WasteUnitTotals;
    activeCollectors: number;
    pendingPickupRequests: number;
  };
  periodTotals: {
    daily: WasteUnitTotals;
    weekly: WasteUnitTotals;
    monthly: WasteUnitTotals;
  };
  byType: Record<WasteCategory, WasteUnitTotals>;
  dailyTrend: Array<{
    date: string;
    kg: number;
    liters: number;
    solidKg: number;
    compostableKg: number;
    recyclableKg: number;
    liquidLiters: number;
    count: number;
  }>;
  monthlyTrend: Array<{
    month: string;
    kg: number;
    liters: number;
    count: number;
  }>;
}

export interface WasteNotificationItem {
  id: string;
  recipient_role: 'admin' | 'staff' | 'waste_collector';
  recipient_uid: string;
  recipient_email: string;
  waste_record_id: string;
  event_type:
    | 'request_published'
    | 'request_submitted'
    | 'request_accepted'
    | 'request_collected'
    | 'request_completed'
    | 'request_cancelled';
  title: string;
  message: string;
  is_read: number;
  email_sent: number;
  created_at: string;
}

