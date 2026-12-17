// Real server-side Twilio REST SMS/WhatsApp dispatcher for Waste Collector pickup alerts.

export interface SmsDispatchResult {
  configured: boolean;
  sent: boolean;
  target: string;
  channel: 'sms' | 'whatsapp' | 'none';
  error: string;
}

export interface CollectorPhoneDispatchSummary {
  configured: boolean;
  totalCollectors: number;
  totalWithPhone: number;
  sentCount: number;
  failedCount: number;
}

function getTwilioConfig() {
  const accountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const fromSms = (process.env.TWILIO_FROM_NUMBER || '').trim();
  const fromWhatsapp = (process.env.TWILIO_WHATSAPP_FROM || '').trim();

  return {
    accountSid,
    authToken,
    fromSms,
    fromWhatsapp,
    configured: Boolean(accountSid && authToken && (fromSms || fromWhatsapp)),
  };
}

export function isSmsConfigured(): boolean {
  return getTwilioConfig().configured;
}

export function normalizePhoneE164(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  const cleaned = trimmed.replace(/[\s().-]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    return cleaned;
  }

  const digits = cleaned.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) {
    return `+91${digits}`;
  }
  if (/^0[6-9]\d{9}$/.test(digits)) {
    return `+91${digits.slice(1)}`;
  }
  if (/^91[6-9]\d{9}$/.test(digits)) {
    return `+${digits}`;
  }
  if (/^[1-9]\d{8,14}$/.test(digits)) {
    return `+${digits}`;
  }
  return '';
}

export async function sendWastePickupPhoneAlert(params: {
  to: string;
  collectorName: string;
  requestCode: string;
  canteenName: string;
  wasteType: string;
  quantityLabel: string;
  pickupLocation: string;
  scheduleLabel: string;
  instructions?: string;
}): Promise<SmsDispatchResult> {
  const config = getTwilioConfig();
  const target = normalizePhoneE164(params.to);

  if (!target) {
    return {
      configured: config.configured,
      sent: false,
      target: '',
      channel: 'none',
      error: 'missing_or_invalid_phone',
    };
  }

  if (!config.configured) {
    return {
      configured: false,
      sent: false,
      target,
      channel: 'none',
      error: 'sms_not_configured',
    };
  }

  const instructionLine = params.instructions?.trim()
    ? ` Note: ${params.instructions.trim().slice(0, 120)}.`
    : '';
  const bodyText =
    `MEALO Waste Pickup (${params.requestCode}): Collect ${params.quantityLabel} (${params.wasteType}) from ${params.canteenName} - ${params.pickupLocation} (${params.scheduleLabel}).` +
    `${instructionLine} Open MEALO Collector Portal to accept.`;

  const useSms = Boolean(config.fromSms);
  const fromValue = useSms
    ? config.fromSms
    : config.fromWhatsapp.startsWith('whatsapp:')
      ? config.fromWhatsapp
      : `whatsapp:${config.fromWhatsapp}`;
  const toValue = useSms ? target : `whatsapp:${target}`;

  const authHeader = Buffer.from(`${config.accountSid}:${config.authToken}`, 'utf-8').toString('base64');
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`;

  try {
    const form = new URLSearchParams();
    form.set('To', toValue);
    form.set('From', fromValue);
    form.set('Body', bodyText);

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const errText = (await response.text().catch(() => '')).slice(0, 240);
      return {
        configured: true,
        sent: false,
        target,
        channel: useSms ? 'sms' : 'whatsapp',
        error: errText || `twilio_http_${response.status}`,
      };
    }

    return {
      configured: true,
      sent: true,
      target,
      channel: useSms ? 'sms' : 'whatsapp',
      error: '',
    };
  } catch (err) {
    return {
      configured: true,
      sent: false,
      target,
      channel: useSms ? 'sms' : 'whatsapp',
      error: err instanceof Error ? err.message.slice(0, 200) : 'sms_request_failed',
    };
  }
}
