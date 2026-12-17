// Client-side API helpers for persisted non-secret Admin Workspace settings and email dispatch tracking.

import type { TranslationKey } from '../i18n';
import type { OrderEmailEvent } from './firestoreApi';

export interface WorkspaceSettings {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  sheetsAutoSync: boolean;
  gmailAutoOrderEmail: boolean;
  gmailAutoEnabledAt: string;
  lastSheetsSyncAt: string;
  updatedAt: string;
}

export interface OrderEmailDispatchRecord {
  order_number: string;
  event: string;
  recipient_email: string;
  channel: string;
  sent_at: string;
}

export async function fetchWorkspaceSettings(idToken: string | null): Promise<{
  settings: WorkspaceSettings;
  emailConfigured: boolean;
} | null> {
  if (!idToken) return null;
  try {
    const response = await fetch('/api/admin/workspace-settings', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!response.ok) return null;
    return (await response.json()) as {
      settings: WorkspaceSettings;
      emailConfigured: boolean;
    };
  } catch {
    return null;
  }
}

export async function updateWorkspaceSettings(
  idToken: string,
  updates: {
    spreadsheetId?: string;
    spreadsheetTitle?: string;
    spreadsheetUrl?: string;
    sheetsAutoSync?: boolean;
    gmailAutoOrderEmail?: boolean;
    gmailAutoEnabledAt?: string;
    lastSheetsSyncAt?: string;
  }
): Promise<{ settings: WorkspaceSettings; emailConfigured: boolean }> {
  const response = await fetch('/api/admin/workspace-settings', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(updates),
  });
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    settings?: WorkspaceSettings;
    emailConfigured?: boolean;
  };
  if (!response.ok || !data.ok || !data.settings) {
    throw new Error(data.error || 'workspace_settings_update_failed');
  }
  return {
    settings: data.settings,
    emailConfigured: Boolean(data.emailConfigured),
  };
}

export async function fetchOrderEmailStatus(idToken: string | null): Promise<{
  emailConfigured: boolean;
  dispatches: OrderEmailDispatchRecord[];
} | null> {
  if (!idToken) return null;
  try {
    const response = await fetch('/api/notifications/email-status', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!response.ok) return null;
    return (await response.json()) as {
      emailConfigured: boolean;
      dispatches: OrderEmailDispatchRecord[];
    };
  } catch {
    return null;
  }
}

export async function claimGmailOrderDispatch(
  idToken: string,
  payload: {
    orderNumber: string;
    event: OrderEmailEvent;
    recipientEmail: string;
  }
): Promise<boolean> {
  try {
    const response = await fetch('/api/notifications/gmail-dispatch/claim', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return false;
    const data = (await response.json().catch(() => ({}))) as { claimed?: boolean };
    return Boolean(data.claimed);
  } catch {
    return false;
  }
}

export async function releaseGmailOrderDispatch(
  idToken: string,
  payload: {
    orderNumber: string;
    event: OrderEmailEvent;
  }
): Promise<void> {
  await fetch('/api/notifications/gmail-dispatch/release', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

export function isInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function getWorkspaceAuthErrorDetails(
  err: unknown,
  service: 'sheets' | 'gmail'
): { key: TranslationKey; suggestNewTab: boolean } {
  const code =
    typeof (err as { code?: unknown })?.code === 'string'
      ? (err as { code: string }).code
      : err instanceof Error
        ? err.message
        : '';

  if (code === 'google_permission_denied') {
    return {
      key: service === 'gmail' ? 'gmailPermissionError' : 'sheetsPermissionError',
      suggestNewTab: false,
    };
  }
  if (code === 'auth/popup-blocked') {
    return { key: 'workspacePopupBlockedError', suggestNewTab: true };
  }
  if (code === 'auth/popup-closed-by-user') {
    return { key: 'workspacePopupClosedError', suggestNewTab: true };
  }
  if (code === 'auth/cancelled-popup-request') {
    return { key: 'workspacePopupCancelledError', suggestNewTab: false };
  }
  if (code === 'auth/unauthorized-domain') {
    return { key: 'errorUnauthorizedDomain', suggestNewTab: false };
  }
  if (
    code === 'auth/credential-already-in-use' ||
    code === 'auth/email-already-in-use' ||
    code === 'auth/account-exists-with-different-credential'
  ) {
    return { key: 'workspaceAccountConflictError', suggestNewTab: false };
  }
  if (code === 'auth/network-request-failed') {
    return { key: 'errorNetwork', suggestNewTab: false };
  }
  if (code === 'missing_google_access_token') {
    return { key: 'workspaceMissingTokenError', suggestNewTab: true };
  }
  return {
    key: service === 'gmail' ? 'gmailAuthError' : 'sheetsAuthError',
    suggestNewTab: true,
  };
}
