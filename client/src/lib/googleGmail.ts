// Client-side Gmail REST API v1 helper using in-memory OAuth Bearer access tokens.

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export type GmailFolderId = 'INBOX' | 'UNREAD' | 'SENT' | 'DRAFT' | 'STARRED' | 'ALL';

export interface GmailProfile {
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  labelIds: string[];
  snippet: string;
  internalDate: number;
  from: string;
  to: string;
  subject: string;
  dateHeader: string;
  isUnread: boolean;
  isStarred: boolean;
}

export interface GmailAttachmentMeta {
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailMessageDetail extends GmailMessageSummary {
  cc: string;
  messageIdHeader: string;
  bodyText: string;
  attachments: GmailAttachmentMeta[];
}

export interface GmailSendPayload {
  to: string;
  cc?: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
}

interface RawGmailHeader {
  name?: string;
  value?: string;
}

interface RawGmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: RawGmailHeader[];
  body?: {
    size?: number;
    data?: string;
    attachmentId?: string;
  };
  parts?: RawGmailPart[];
}

interface RawGmailMessage {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: RawGmailPart;
}

async function gmailFetchJson<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (response.status === 401) {
    throw new Error('google_token_expired');
  }
  if (response.status === 403) {
    throw new Error('google_permission_denied');
  }

  const payload = (await response.json().catch(() => null)) as
    | ({ error?: { message?: string; status?: string } } & T)
    | null;

  if (!response.ok || !payload) {
    throw new Error(payload?.error?.message || `gmail_api_error_${response.status}`);
  }

  return payload;
}

function getHeaderValue(headers: RawGmailHeader[] | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  const match = headers.find((h) => (h.name ?? '').toLowerCase() === target);
  return (match?.value ?? '').trim();
}

function decodeBase64UrlUtf8(encoded: string): string {
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const binary = window.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function encodeMimeHeaderUtf8(value: string): string {
  const cleaned = value.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7E]*$/.test(cleaned)) {
    return cleaned;
  }
  const bytes = new TextEncoder().encode(cleaned);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${window.btoa(binary)}?=`;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function htmlToSafePlainText(html: string): string {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    for (const bad of Array.from(doc.querySelectorAll('script, style, noscript'))) {
      bad.remove();
    }
    const text = doc.body?.innerText || doc.body?.textContent || '';
    return text.replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

function extractBodyAndAttachments(root: RawGmailPart | undefined): {
  bodyText: string;
  attachments: GmailAttachmentMeta[];
} {
  const plainChunks: string[] = [];
  const htmlChunks: string[] = [];
  const attachments: GmailAttachmentMeta[] = [];

  function walk(part: RawGmailPart | undefined): void {
    if (!part) return;
    const mime = (part.mimeType ?? '').toLowerCase();
    const filename = (part.filename ?? '').trim();

    if (filename && part.body?.attachmentId) {
      attachments.push({
        filename,
        mimeType: mime || 'application/octet-stream',
        size: part.body.size ?? 0,
      });
    } else if (mime === 'text/plain' && part.body?.data) {
      const decoded = decodeBase64UrlUtf8(part.body.data).trim();
      if (decoded) plainChunks.push(decoded);
    } else if (mime === 'text/html' && part.body?.data) {
      const decoded = decodeBase64UrlUtf8(part.body.data).trim();
      if (decoded) htmlChunks.push(decoded);
    }

    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  }

  walk(root);

  if (plainChunks.length > 0) {
    return { bodyText: plainChunks.join('\n\n'), attachments };
  }
  if (htmlChunks.length > 0) {
    return { bodyText: htmlToSafePlainText(htmlChunks.join('\n')), attachments };
  }
  if (root?.body?.data) {
    const decoded = decodeBase64UrlUtf8(root.body.data).trim();
    if (decoded) {
      return {
        bodyText: (root.mimeType ?? '').toLowerCase().includes('html')
          ? htmlToSafePlainText(decoded)
          : decoded,
        attachments,
      };
    }
  }
  return { bodyText: '', attachments };
}

function decodeHtmlEntities(text: string): string {
  if (!text) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'text/html');
    return doc.documentElement.textContent ?? text;
  } catch {
    return text;
  }
}

function mapSummary(raw: RawGmailMessage): GmailMessageSummary {
  const headers = raw.payload?.headers;
  const labels = raw.labelIds ?? [];
  return {
    id: raw.id,
    threadId: raw.threadId || raw.id,
    labelIds: labels,
    snippet: decodeHtmlEntities(raw.snippet || ''),
    internalDate: Number(raw.internalDate ?? 0) || Date.now(),
    from: getHeaderValue(headers, 'From') || '(Unknown sender)',
    to: getHeaderValue(headers, 'To'),
    subject: getHeaderValue(headers, 'Subject') || '(No subject)',
    dateHeader: getHeaderValue(headers, 'Date'),
    isUnread: labels.includes('UNREAD'),
    isStarred: labels.includes('STARRED'),
  };
}

function buildRawMimeMessage(payload: GmailSendPayload): string {
  const to = sanitizeHeaderValue(payload.to);
  const cc = payload.cc ? sanitizeHeaderValue(payload.cc) : '';
  const subject = encodeMimeHeaderUtf8(payload.subject || '(No subject)');
  const inReplyTo = payload.inReplyTo ? sanitizeHeaderValue(payload.inReplyTo) : '';

  const lines: string[] = [
    `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []),
    `Subject: ${subject}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    payload.body.replace(/\r?\n/g, '\r\n'),
  ];

  return encodeBase64UrlUtf8(lines.join('\r\n'));
}

export function extractEmailAddress(headerValue: string): string {
  const angleMatch = headerValue.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angleMatch?.[1]) return angleMatch[1].trim();
  const bareMatch = headerValue.match(/([^\s,;<>]+@[^\s,;<>]+)/);
  return bareMatch?.[1]?.trim() ?? headerValue.trim();
}

export async function getGmailProfile(accessToken: string): Promise<GmailProfile> {
  const data = await gmailFetchJson<{
    emailAddress?: string;
    messagesTotal?: number;
    threadsTotal?: number;
  }>(`${GMAIL_API_BASE}/profile`, accessToken);

  return {
    emailAddress: data.emailAddress || '',
    messagesTotal: data.messagesTotal ?? 0,
    threadsTotal: data.threadsTotal ?? 0,
  };
}

export async function listGmailMessages(
  accessToken: string,
  options: {
    folder: GmailFolderId;
    query?: string;
    maxResults?: number;
    pageToken?: string;
  }
): Promise<{ messages: GmailMessageSummary[]; nextPageToken: string | null }> {
  const params = new URLSearchParams();
  params.set('maxResults', String(Math.max(1, Math.min(25, options.maxResults ?? 20))));

  if (options.folder !== 'ALL') {
    params.append('labelIds', options.folder);
  }
  const trimmedQ = (options.query ?? '').trim();
  if (trimmedQ) {
    params.set('q', trimmedQ);
  }
  if (options.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const listData = await gmailFetchJson<{
    messages?: Array<{ id: string; threadId: string }>;
    nextPageToken?: string;
  }>(`${GMAIL_API_BASE}/messages?${params.toString()}`, accessToken);

  const refs = listData.messages ?? [];
  if (refs.length === 0) {
    return { messages: [], nextPageToken: listData.nextPageToken ?? null };
  }

  const metaParams = new URLSearchParams();
  metaParams.set('format', 'metadata');
  metaParams.append('metadataHeaders', 'Subject');
  metaParams.append('metadataHeaders', 'From');
  metaParams.append('metadataHeaders', 'To');
  metaParams.append('metadataHeaders', 'Date');
  const metaQuery = metaParams.toString();

  const detailed = await Promise.all(
    refs.map((ref) =>
      gmailFetchJson<RawGmailMessage>(
        `${GMAIL_API_BASE}/messages/${encodeURIComponent(ref.id)}?${metaQuery}`,
        accessToken
      ).catch(() => null)
    )
  );

  const messages = detailed
    .filter((entry): entry is RawGmailMessage => entry !== null)
    .map(mapSummary);

  return {
    messages,
    nextPageToken: listData.nextPageToken ?? null,
  };
}

export async function getGmailMessageDetail(
  accessToken: string,
  messageId: string
): Promise<GmailMessageDetail> {
  const raw = await gmailFetchJson<RawGmailMessage>(
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}?format=full`,
    accessToken
  );

  const summary = mapSummary(raw);
  const headers = raw.payload?.headers;
  const { bodyText, attachments } = extractBodyAndAttachments(raw.payload);

  return {
    ...summary,
    cc: getHeaderValue(headers, 'Cc'),
    messageIdHeader: getHeaderValue(headers, 'Message-ID'),
    bodyText: bodyText || summary.snippet,
    attachments,
  };
}

export async function sendGmailMessage(
  accessToken: string,
  payload: GmailSendPayload
): Promise<{ id: string; threadId: string }> {
  const raw = buildRawMimeMessage(payload);
  const bodyObj: { raw: string; threadId?: string } = { raw };
  if (payload.threadId) {
    bodyObj.threadId = payload.threadId;
  }

  const data = await gmailFetchJson<{ id: string; threadId?: string }>(
    `${GMAIL_API_BASE}/messages/send`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(bodyObj),
    }
  );

  return { id: data.id, threadId: data.threadId || data.id };
}

export async function createGmailDraft(
  accessToken: string,
  payload: GmailSendPayload
): Promise<{ id: string }> {
  const raw = buildRawMimeMessage(payload);
  const messageObj: { raw: string; threadId?: string } = { raw };
  if (payload.threadId) {
    messageObj.threadId = payload.threadId;
  }

  const data = await gmailFetchJson<{ id: string }>(`${GMAIL_API_BASE}/drafts`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ message: messageObj }),
  });

  return { id: data.id };
}

export async function setGmailMessageReadState(
  accessToken: string,
  messageId: string,
  markAsRead: boolean
): Promise<void> {
  await gmailFetchJson(
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/modify`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(
        markAsRead ? { removeLabelIds: ['UNREAD'] } : { addLabelIds: ['UNREAD'] }
      ),
    }
  );
}

export async function trashGmailMessage(accessToken: string, messageId: string): Promise<void> {
  await gmailFetchJson(
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/trash`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );
}
