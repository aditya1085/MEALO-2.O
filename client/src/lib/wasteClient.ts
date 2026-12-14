// Typed client API helpers for MEALO Waste Management (Admin, Canteen Staff, Waste Collector).

import type {
  CanteenLocation,
  StaffCanteenAssignment,
  WasteAdminAnalytics,
  WasteCategory,
  WasteCollectorProfile,
  WasteManagementRecord,
  WasteNotificationItem,
  WasteRequestStatus,
  WasteUnit,
} from './types';

function authHeaders(idToken: string, isJson = true): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
  };
  if (isJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error || `request_failed_${response.status}`);
  }
  return data;
}

// --- Shared Upload & Notifications ---

export async function uploadWastePhoto(idToken: string, file: File): Promise<string> {
  const formData = new FormData();
  formData.append('photo', file);
  const res = await fetch('/api/waste/upload-photo', {
    method: 'POST',
    headers: authHeaders(idToken, false),
    body: formData,
  });
  const data = await parseJsonOrThrow<{ photo_path: string }>(res);
  return data.photo_path;
}

export async function fetchWasteNotifications(idToken: string): Promise<{
  notifications: WasteNotificationItem[];
  unreadCount: number;
}> {
  const res = await fetch('/api/waste/notifications', {
    headers: authHeaders(idToken, false),
  });
  return parseJsonOrThrow(res);
}

export async function markWasteNotificationAsRead(idToken: string, id: string): Promise<void> {
  const res = await fetch(`/api/waste/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
    headers: authHeaders(idToken, false),
  });
  await parseJsonOrThrow(res);
}

export async function markAllWasteNotificationsAsRead(idToken: string): Promise<void> {
  const res = await fetch('/api/waste/notifications/read-all', {
    method: 'POST',
    headers: authHeaders(idToken, false),
  });
  await parseJsonOrThrow(res);
}

// --- Canteen Staff ---

export async function fetchStaffWasteOverview(idToken: string): Promise<{
  assignment: StaffCanteenAssignment | null;
  canteens: CanteenLocation[];
  records: WasteManagementRecord[];
}> {
  const res = await fetch('/api/waste/staff/records', {
    headers: authHeaders(idToken, false),
  });
  return parseJsonOrThrow(res);
}

export async function assignStaffCanteen(
  idToken: string,
  payload: { canteenId: string; staffName?: string; staffEmail?: string; staffUid?: string }
): Promise<{ assignment: StaffCanteenAssignment }> {
  const res = await fetch('/api/waste/staff/canteen', {
    method: 'PUT',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function submitStaffWasteRequest(
  idToken: string,
  payload: {
    wasteType: WasteCategory;
    quantity: number;
    unit: WasteUnit;
    description: string;
    collectionInstructions?: string;
    pickupLocation: string;
    pickupDate?: string;
    scheduledTime?: string;
    photoPath?: string;
    staffName?: string;
  }
): Promise<{ record: WasteManagementRecord }> {
  const res = await fetch('/api/waste/staff/records', {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

// --- Waste Collector ---

export async function fetchCollectorDashboard(idToken: string): Promise<{
  collector: WasteCollectorProfile | null;
  availableRequests: WasteManagementRecord[];
  acceptedRequests: WasteManagementRecord[];
  completedRequests: WasteManagementRecord[];
}> {
  const res = await fetch('/api/waste/collector/tasks', {
    headers: authHeaders(idToken, false),
  });
  return parseJsonOrThrow(res);
}

export async function registerCollectorSelfProfile(
  idToken: string,
  payload: { name?: string; phone?: string; zone?: string; mode?: 'sync' | 'edit' }
): Promise<{ collector: WasteCollectorProfile }> {
  const res = await fetch('/api/waste/collector/profile', {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function acceptAvailableWasteRequest(
  idToken: string,
  requestId: string
): Promise<{ request: WasteManagementRecord }> {
  const res = await fetch(`/api/waste/collector/requests/${encodeURIComponent(requestId)}/accept`, {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res);
}

export async function updateCollectorWasteRequestStatus(
  idToken: string,
  requestId: string,
  payload: {
    status: 'accepted' | 'on_the_way' | 'collected';
    collectedQuantity?: number;
    remarks?: string;
    completionPhotoPath?: string;
  }
): Promise<{ request: WasteManagementRecord }> {
  const res = await fetch(`/api/waste/collector/requests/${encodeURIComponent(requestId)}/status`, {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

// --- Admin ---

export interface AdminWasteFilterQuery {
  canteenId?: string;
  wasteType?: WasteCategory | '';
  collectorId?: string;
  status?: WasteRequestStatus | '';
  period?: 'daily' | 'weekly' | 'monthly' | 'all';
  date?: string;
  search?: string;
}

function buildFilterSearchParams(filters: AdminWasteFilterQuery): string {
  const params = new URLSearchParams();
  if (filters.canteenId) params.set('canteenId', filters.canteenId);
  if (filters.wasteType) params.set('wasteType', filters.wasteType);
  if (filters.collectorId) params.set('collectorId', filters.collectorId);
  if (filters.status) params.set('status', filters.status);
  if (filters.period && filters.period !== 'all') params.set('period', filters.period);
  if (filters.date) params.set('date', filters.date);
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchAdminWasteDashboard(idToken: string): Promise<{
  analytics: WasteAdminAnalytics;
  canteens: CanteenLocation[];
  collectors: WasteCollectorProfile[];
}> {
  const res = await fetch('/api/waste/admin/dashboard', {
    headers: authHeaders(idToken, false),
  });
  return parseJsonOrThrow(res);
}

export async function fetchAdminWasteRecords(
  idToken: string,
  filters: AdminWasteFilterQuery
): Promise<{ records: WasteManagementRecord[] }> {
  const res = await fetch(`/api/waste/admin/records${buildFilterSearchParams(filters)}`, {
    headers: authHeaders(idToken, false),
  });
  return parseJsonOrThrow(res);
}

export async function publishAdminWasteRequest(
  idToken: string,
  payload: {
    canteenId: string;
    wasteType: WasteCategory;
    quantity: number;
    unit: WasteUnit;
    pickupLocation: string;
    pickupDate: string;
    scheduledTime: string;
    description?: string;
    collectionInstructions?: string;
    photoPath?: string;
    adminName?: string;
  }
): Promise<{ record: WasteManagementRecord }> {
  const res = await fetch('/api/waste/admin/records', {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function updateAdminWasteRequest(
  idToken: string,
  recordId: string,
  payload: {
    canteenId: string;
    wasteType: WasteCategory;
    quantity: number;
    unit: WasteUnit;
    pickupLocation: string;
    pickupDate: string;
    scheduledTime: string;
    description?: string;
    collectionInstructions?: string;
    photoPath?: string;
  }
): Promise<{ record: WasteManagementRecord }> {
  const res = await fetch(`/api/waste/admin/records/${encodeURIComponent(recordId)}`, {
    method: 'PATCH',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function cancelAdminWasteRequest(
  idToken: string,
  recordId: string,
  cancelledBy: string
): Promise<{ record: WasteManagementRecord }> {
  const res = await fetch(`/api/waste/admin/records/${encodeURIComponent(recordId)}/cancel`, {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify({ cancelledBy }),
  });
  return parseJsonOrThrow(res);
}

export async function completeWasteRecordAdmin(
  idToken: string,
  recordId: string,
  verifiedBy: string
): Promise<{ record: WasteManagementRecord }> {
  const res = await fetch(`/api/waste/admin/records/${encodeURIComponent(recordId)}/complete`, {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify({ verifiedBy }),
  });
  return parseJsonOrThrow(res);
}

export async function saveWasteCollectorAccount(
  idToken: string,
  payload: {
    userId: string;
    name: string;
    email: string;
    phone: string;
    zone: string;
    isActive?: boolean;
  }
): Promise<{ collector: WasteCollectorProfile }> {
  const res = await fetch('/api/waste/admin/collectors', {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function updateWasteCollectorAccount(
  idToken: string,
  collectorId: string,
  payload: { name?: string; phone?: string; zone?: string; is_active?: boolean }
): Promise<{ collector: WasteCollectorProfile }> {
  const res = await fetch(`/api/waste/admin/collectors/${encodeURIComponent(collectorId)}`, {
    method: 'PATCH',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function createCampusCanteen(
  idToken: string,
  payload: { name: string; location: string }
): Promise<{ canteen: CanteenLocation }> {
  const res = await fetch('/api/waste/canteens', {
    method: 'POST',
    headers: authHeaders(idToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function downloadAdminWasteCsv(
  idToken: string,
  filters: AdminWasteFilterQuery
): Promise<void> {
  const res = await fetch(`/api/waste/admin/reports/csv${buildFilterSearchParams(filters)}`, {
    headers: authHeaders(idToken, false),
  });
  if (!res.ok) {
    throw new Error('csv_export_failed');
  }
  const csvText = await res.text();
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `mealo-waste-report-${filters.date || filters.period || 'all'}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
