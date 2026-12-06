// Server-side WhatsApp Cloud API notification sender for order bills, tokens, and completion updates.

export type OrderNotificationEvent = 'received' | 'ready' | 'collected' | 'cancelled';

export interface WhatsappOrderPayload {
  to: string;
  event: OrderNotificationEvent;
  orderId: string;
  orderNumber: string;
  orderType: 'online' | 'walk_in';
  customerName: string;
  campusId: string;
  totalAmount: number;
  orderDate: string;
  language: 'en' | 'hi';
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
  }>;
}

const E164_RE = /^\+[1-9]\d{7,14}$/;

function getWhatsappConfig() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  return { accessToken, phoneNumberId };
}

export function isWhatsappConfigured(): boolean {
  const { accessToken, phoneNumberId } = getWhatsappConfig();
  return Boolean(accessToken && phoneNumberId && /^[0-9]+$/.test(phoneNumberId));
}

function buildWhatsappMessageText(payload: WhatsappOrderPayload): string {
  const isHindi = payload.language === 'hi';
  const headline = (() => {
    switch (payload.event) {
      case 'received':
        return isHindi
          ? `🧾 *MEALO ऑर्डर बिल और टोकन #${payload.orderNumber}*`
          : `🧾 *MEALO Bill & Pickup Token #${payload.orderNumber}*`;
      case 'ready':
        return isHindi
          ? `✅ *टोकन #${payload.orderNumber} काउंटर पर तैयार है!*`
          : `✅ *Token #${payload.orderNumber} is READY for pickup!*`;
      case 'collected':
        return isHindi
          ? `🎉 *ऑर्डर #${payload.orderNumber} पूरा हो गया (ले लिया गया)*`
          : `🎉 *Order #${payload.orderNumber} Completed & Collected!*`;
      case 'cancelled':
        return isHindi
          ? `❌ *ऑर्डर #${payload.orderNumber} रद्द किया गया*`
          : `❌ *Order #${payload.orderNumber} Cancelled*`;
    }
  })();

  const statusLine = (() => {
    switch (payload.event) {
      case 'received':
        return isHindi
          ? 'आपका ऑर्डर मिल गया है। तैयार होने पर काउंटर पर यह टोकन दिखाएं।'
          : 'Your order has been received. Show this Token ID at the canteen counter when Ready.';
      case 'ready':
        return isHindi
          ? 'आपका खाना काउंटर पर तैयार है। कृपया आकर अपना ऑर्डर लें।'
          : 'Your food is hot and ready at the pickup counter. Please collect it now.';
      case 'collected':
        return isHindi
          ? 'आपका ऑर्डर सफलतापूर्वक पूरा हो गया है और दे दिया गया है। MEALO का उपयोग करने के लिए धन्यवाद!'
          : 'Your order is completed and marked collected. Thank you for ordering with MEALO!';
      case 'cancelled':
        return isHindi
          ? 'आपका कैंटीन ऑर्डर रद्द कर दिया गया है।'
          : 'Your canteen order has been cancelled.';
    }
  })();

  const itemLines = payload.items
    .map((item) => `• ${item.name} × ${item.quantity} — ₹${Math.round(item.unitPrice * item.quantity * 100) / 100}`)
    .join('\n');

  const lines = [
    headline,
    statusLine,
    '',
    isHindi ? `टोकन नं.: #${payload.orderNumber}` : `Token No: #${payload.orderNumber}`,
    isHindi ? `ऑर्डर आईडी: ${payload.orderId}` : `Order ID: ${payload.orderId}`,
    payload.campusId
      ? isHindi
        ? `कैंपस आईडी: ${payload.campusId}`
        : `Campus ID: ${payload.campusId}`
      : '',
    isHindi ? `ग्राहक: ${payload.customerName}` : `Customer: ${payload.customerName}`,
    payload.orderDate ? (isHindi ? `तारीख: ${payload.orderDate}` : `Date: ${payload.orderDate}`) : '',
    '',
    isHindi ? '*आइटम विवरण:*' : '*Items:*',
    itemLines,
    '',
    isHindi ? `*कुल राशि: ₹${payload.totalAmount}* (पिकअप पर भुगतान)` : `*Total Amount: ₹${payload.totalAmount}* (Pay at pickup)`,
  ].filter(Boolean);

  return lines.join('\n');
}

export async function sendOrderNotificationWhatsapp(
  payload: WhatsappOrderPayload
): Promise<{ sent: boolean; reason?: string }> {
  if (!E164_RE.test(payload.to)) {
    return { sent: false, reason: 'invalid_whatsapp_number' };
  }

  if (!isWhatsappConfigured()) {
    return { sent: false, reason: 'whatsapp_not_configured' };
  }

  const { accessToken, phoneNumberId } = getWhatsappConfig();
  const recipientDigits = payload.to.replace(/^\+/, '');
  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: recipientDigits,
      type: 'text',
      text: {
        preview_url: false,
        body: buildWhatsappMessageText(payload),
      },
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    return { sent: false, reason: 'whatsapp_api_error' };
  }

  return { sent: true };
}
