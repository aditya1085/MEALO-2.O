// Client-side authenticated Direct UPI confirmation and merchant bank/QR configuration API helpers.

import type { Language } from '../i18n';
import { makeIdempotencyKey } from './orderEngineClient';
import type {
  AdminPaymentLedgerResponse,
  MerchantSettlementAccount,
  OrderNotificationDelivery,
  PaymentConfig,
} from './types';

export async function fetchPaymentConfig(idToken: string | null): Promise<PaymentConfig | null> {
  if (!idToken) return null;
  try {
    const response = await fetch('/api/payments/config', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!response.ok) return null;
    return (await response.json()) as PaymentConfig;
  } catch {
    return null;
  }
}

export async function confirmDirectUpiPayment(params: {
  idToken: string;
  pendingOrderId: string;
  utr?: string;
  language: Language;
}): Promise<{
  paymentRef: string;
  merchant: MerchantSettlementAccount;
  delivery: OrderNotificationDelivery;
}> {
  const response = await fetch('/api/payments/upi/confirm', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
      'Idempotency-Key': makeIdempotencyKey(`upi_${params.pendingOrderId}`),
    },
    body: JSON.stringify({
      pendingOrderId: params.pendingOrderId,
      utr: params.utr?.trim() || '',
      language: params.language,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    unavailableItems?: Array<{ id: string; name_en: string; name_hi: string }>;
    paymentRef?: string;
    merchant?: MerchantSettlementAccount;
    delivery?: OrderNotificationDelivery;
  };

  if (!response.ok || !data.ok || !data.paymentRef || !data.merchant) {
    if (
      response.status === 409 &&
      data.error === 'items_unavailable' &&
      Array.isArray(data.unavailableItems)
    ) {
      const names = data.unavailableItems
        .map((item) => (params.language === 'hi' ? item.name_hi : item.name_en))
        .join(', ');
      throw new Error(`items_unavailable:${names}`);
    }
    throw new Error(data.error || 'upi_confirm_failed');
  }

  return {
    paymentRef: data.paymentRef,
    merchant: data.merchant,
    delivery: data.delivery ?? { emailSent: false, emailConfigured: false },
  };
}

export async function updateMerchantSettlementAccount(params: {
  idToken: string;
  account: Omit<MerchantSettlementAccount, 'configured_by_admin' | 'updated_at' | 'qr_image_path'>;
}): Promise<MerchantSettlementAccount> {
  const response = await fetch('/api/payments/merchant-account', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify(params.account),
  });

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    merchant?: MerchantSettlementAccount;
  };

  if (!response.ok || !data.ok || !data.merchant) {
    throw new Error(data.error || 'merchant_update_failed');
  }

  return data.merchant;
}

export async function uploadMerchantQrImage(params: {
  idToken: string;
  file: File;
}): Promise<MerchantSettlementAccount> {
  const formData = new FormData();
  formData.append('qr', params.file);

  const response = await fetch('/api/payments/merchant-qr', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.idToken}`,
    },
    body: formData,
  });

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    merchant?: MerchantSettlementAccount;
  };

  if (!response.ok || !data.ok || !data.merchant) {
    throw new Error(data.error || 'qr_upload_failed');
  }

  return data.merchant;
}

export async function deleteMerchantQrImage(idToken: string): Promise<MerchantSettlementAccount> {
  const response = await fetch('/api/payments/merchant-qr', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    merchant?: MerchantSettlementAccount;
  };

  if (!response.ok || !data.ok || !data.merchant) {
    throw new Error(data.error || 'qr_delete_failed');
  }

  return data.merchant;
}

export async function fetchAdminPaymentLedger(
  idToken: string | null
): Promise<AdminPaymentLedgerResponse> {
  if (!idToken) {
    throw new Error('missing_token');
  }
  const response = await fetch('/api/payments/transactions', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'ledger_fetch_failed');
  }
  return (await response.json()) as AdminPaymentLedgerResponse;
}
