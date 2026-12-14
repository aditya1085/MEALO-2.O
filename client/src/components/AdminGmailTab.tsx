// Admin Gmail workspace for reading canteen inbox messages, replying to students/staff, and composing order or support emails with explicit confirmation dialogs.

import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Inbox,
  Loader2,
  LogOut,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { AuthUser } from '../lib/api';
import {
  createGmailDraft,
  extractEmailAddress,
  getGmailMessageDetail,
  getGmailProfile,
  listGmailMessages,
  sendGmailMessage,
  setGmailMessageReadState,
  trashGmailMessage,
  type GmailFolderId,
  type GmailMessageDetail,
  type GmailMessageSummary,
  type GmailProfile,
} from '../lib/googleGmail';
import type { OrderRecord, SupportTicketRecord } from '../lib/types';

interface AdminGmailTabProps {
  users: AuthUser[];
  orders: OrderRecord[];
  tickets: SupportTicketRecord[];
}

type PendingGmailAction =
  | {
      kind: 'send';
      to: string;
      cc: string;
      subject: string;
      body: string;
      threadId?: string;
      inReplyTo?: string;
    }
  | {
      kind: 'draft';
      to: string;
      cc: string;
      subject: string;
      body: string;
      threadId?: string;
      inReplyTo?: string;
    }
  | {
      kind: 'trash';
      messageId: string;
      subject: string;
      from: string;
    }
  | {
      kind: 'toggle_read';
      messageId: string;
      subject: string;
      markAsRead: boolean;
    };

const EMAIL_BASIC_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatGmailDate(ms: number, locale: 'en' | 'hi'): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    return date.toLocaleTimeString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return date.toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

function formatSenderShort(fromHeader: string): string {
  const trimmed = fromHeader.trim();
  const angleIdx = trimmed.indexOf('<');
  if (angleIdx > 0) {
    return trimmed.slice(0, angleIdx).replace(/^["']|["']$/g, '').trim() || trimmed;
  }
  return trimmed;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AdminGmailTab({ users, orders, tickets }: AdminGmailTabProps) {
  const { hasWorkspaceToken, authorizeGoogleWorkspace, clearGoogleAccessToken } = useAuth();
  const { language, t } = useLanguage();

  const [isConnecting, setIsConnecting] = useState(false);
  const [profile, setProfile] = useState<GmailProfile | null>(null);
  const [folder, setFolder] = useState<GmailFolderId>('INBOX');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<GmailMessageDetail | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  const [showCompose, setShowCompose] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [replyThreadId, setReplyThreadId] = useState<string | undefined>(undefined);
  const [replyInReplyTo, setReplyInReplyTo] = useState<string | undefined>(undefined);

  const [pendingAction, setPendingAction] = useState<PendingGmailAction | null>(null);
  const [isExecutingAction, setIsExecutingAction] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const userEmailById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      if (u.email) {
        map.set(u.uid, u.email);
        map.set(u.id, u.email);
      }
    }
    return map;
  }, [users]);

  const recentOrdersWithEmail = useMemo(() => {
    return orders
      .map((order) => ({
        order,
        email: (order.notify_email || userEmailById.get(order.user_id || '') || '').trim(),
      }))
      .filter((entry) => EMAIL_BASIC_RE.test(entry.email))
      .slice(0, 25);
  }, [orders, userEmailById]);

  const openTicketsWithEmail = useMemo(() => {
    return tickets
      .filter((tk) => tk.status !== 'resolved')
      .map((ticket) => ({
        ticket,
        email: (userEmailById.get(ticket.user_id) || '').trim(),
      }))
      .filter((entry) => EMAIL_BASIC_RE.test(entry.email))
      .slice(0, 20);
  }, [tickets, userEmailById]);

  const runWithGoogleToken = useCallback(
    async <T,>(operation: (token: string) => Promise<T>): Promise<T> => {
      const token = await authorizeGoogleWorkspace(false);
      try {
        return await operation(token);
      } catch (err) {
        if (err instanceof Error && err.message === 'google_token_expired') {
          clearGoogleAccessToken();
          const refreshed = await authorizeGoogleWorkspace(true);
          return await operation(refreshed);
        }
        throw err;
      }
    },
    [authorizeGoogleWorkspace, clearGoogleAccessToken]
  );

  const loadMailbox = useCallback(
    async (targetFolder: GmailFolderId, targetQuery: string) => {
      setIsLoadingList(true);
      setErrorMessage(null);
      try {
        const result = await runWithGoogleToken(async (token) => {
          const [prof, list] = await Promise.all([
            profile ? Promise.resolve(profile) : getGmailProfile(token),
            listGmailMessages(token, {
              folder: targetFolder,
              query: targetQuery,
              maxResults: 20,
            }),
          ]);
          return { prof, list };
        });
        setProfile(result.prof);
        setMessages(result.list.messages);
        setNextPageToken(result.list.nextPageToken);
      } catch (err) {
        if (err instanceof Error && err.message === 'google_permission_denied') {
          setErrorMessage(t('gmailPermissionError'));
        } else {
          setErrorMessage(t('gmailAuthError'));
        }
      } finally {
        setIsLoadingList(false);
      }
    },
    [profile, runWithGoogleToken, t]
  );

  const loadMoreMessages = useCallback(async () => {
    if (!nextPageToken || isLoadingMore) return;
    setIsLoadingMore(true);
    setErrorMessage(null);
    try {
      const page = await runWithGoogleToken((token) =>
        listGmailMessages(token, {
          folder,
          query: appliedSearch,
          maxResults: 20,
          pageToken: nextPageToken,
        })
      );
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const added = page.messages.filter((m) => !seen.has(m.id));
        return [...prev, ...added];
      });
      setNextPageToken(page.nextPageToken);
    } catch (err) {
      if (err instanceof Error && err.message === 'google_permission_denied') {
        setErrorMessage(t('gmailPermissionError'));
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsLoadingMore(false);
    }
  }, [appliedSearch, folder, isLoadingMore, nextPageToken, runWithGoogleToken, t]);

  const handleSelectMessage = useCallback(
    async (messageId: string) => {
      setSelectedMessageId(messageId);
      setShowCompose(false);
      setIsLoadingDetail(true);
      setErrorMessage(null);
      try {
        const detail = await runWithGoogleToken((token) =>
          getGmailMessageDetail(token, messageId)
        );
        setSelectedDetail(detail);
      } catch (err) {
        if (err instanceof Error && err.message === 'google_permission_denied') {
          setErrorMessage(t('gmailPermissionError'));
        } else {
          setErrorMessage(t('errorGeneric'));
        }
        setSelectedDetail(null);
      } finally {
        setIsLoadingDetail(false);
      }
    },
    [runWithGoogleToken, t]
  );

  useEffect(() => {
    if (hasWorkspaceToken && !profile && !isLoadingList) {
      void loadMailbox(folder, appliedSearch);
    }
  }, [hasWorkspaceToken]);

  async function handleConnectGmail(forceRefresh = false) {
    setIsConnecting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const token = await authorizeGoogleWorkspace(forceRefresh);
      const [prof, list] = await Promise.all([
        getGmailProfile(token),
        listGmailMessages(token, { folder, query: appliedSearch, maxResults: 20 }),
      ]);
      setProfile(prof);
      setMessages(list.messages);
      setNextPageToken(list.nextPageToken);
    } catch (err) {
      clearGoogleAccessToken();
      setProfile(null);
      if (err instanceof Error && err.message === 'google_permission_denied') {
        setErrorMessage(t('gmailPermissionError'));
      } else {
        setErrorMessage(t('gmailAuthError'));
      }
    } finally {
      setIsConnecting(false);
    }
  }

  function handleDisconnect() {
    clearGoogleAccessToken();
    setProfile(null);
    setMessages([]);
    setNextPageToken(null);
    setSelectedMessageId(null);
    setSelectedDetail(null);
    setShowCompose(false);
    setPendingAction(null);
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  function handleChangeFolder(nextFolder: GmailFolderId) {
    setFolder(nextFolder);
    setSelectedMessageId(null);
    setSelectedDetail(null);
    void loadMailbox(nextFolder, appliedSearch);
  }

  function openNewCompose() {
    setReplyThreadId(undefined);
    setReplyInReplyTo(undefined);
    setComposeTo('');
    setComposeCc('');
    setComposeSubject('');
    setComposeBody('');
    setShowCompose(true);
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  function openReplyForSelected() {
    if (!selectedDetail) return;
    const replyTarget = extractEmailAddress(selectedDetail.from);
    const subjectBase = selectedDetail.subject.replace(/^re:\s*/i, '');
    setReplyThreadId(selectedDetail.threadId);
    setReplyInReplyTo(selectedDetail.messageIdHeader || undefined);
    setComposeTo(replyTarget);
    setComposeCc('');
    setComposeSubject(`Re: ${subjectBase}`);
    setComposeBody(`\n\n--- ${t('gmailOriginalMessageLabel')} ---\n${selectedDetail.from}:\n${selectedDetail.bodyText.slice(0, 600)}`);
    setShowCompose(true);
    setErrorMessage(null);
  }

  function applyOrderTemplate(orderId: string) {
    const found = recentOrdersWithEmail.find((entry) => entry.order.id === orderId);
    if (!found) return;
    const { order, email } = found;
    setReplyThreadId(undefined);
    setReplyInReplyTo(undefined);
    setComposeTo(email);
    setComposeSubject(`MEALO Canteen Order #${order.order_number} Update`);
    const itemLines =
      order.items.length > 0
        ? order.items
            .map(
              (item) =>
                `- ${language === 'hi' ? item.name_hi : item.name_en} x ${item.quantity} (₹${item.unit_price * item.quantity})`
            )
            .join('\n')
        : `- ${order.items_summary || 'Order items'}`;

    setComposeBody(
      [
        `Hello ${order.customer_name},`,
        '',
        `Here is an update on your MEALO College Canteen order #${order.order_number}:`,
        '',
        itemLines,
        '',
        `Total Amount: ₹${order.total_amount}`,
        `Payment Status: ${order.payment_status.toUpperCase()}${order.payment_ref ? ` (Ref: ${order.payment_ref})` : ''}`,
        `Order Status: ${order.status.replace('_', ' ').toUpperCase()}`,
        '',
        'Thank you for ordering from MEALO Campus Canteen.',
      ].join('\n')
    );
  }

  function applyTicketTemplate(ticketId: string) {
    const found = openTicketsWithEmail.find((entry) => entry.ticket.id === ticketId);
    if (!found) return;
    const { ticket, email } = found;
    setReplyThreadId(undefined);
    setReplyInReplyTo(undefined);
    setComposeTo(email);
    setComposeSubject(`MEALO Help Desk [#${ticket.ticket_number}]: ${ticket.subject}`);
    setComposeBody(
      [
        `Hello ${ticket.student_name},`,
        '',
        `Regarding your Help Desk ticket #${ticket.ticket_number}${ticket.order_number ? ` (Order #${ticket.order_number})` : ''}:`,
        `"${ticket.message}"`,
        '',
        'Our canteen team has reviewed your request:',
        '',
        '',
        'Best regards,',
        'MEALO Campus Canteen Administration',
      ].join('\n')
    );
  }

  function requestComposeConfirmation(kind: 'send' | 'draft') {
    const trimmedTo = composeTo.trim();
    const trimmedCc = composeCc.trim();
    const trimmedSubject = composeSubject.trim();
    const trimmedBody = composeBody.trim();

    if (kind === 'send' && !EMAIL_BASIC_RE.test(extractEmailAddress(trimmedTo))) {
      setErrorMessage(t('gmailInvalidRecipientError'));
      return;
    }
    if (!trimmedSubject) {
      setErrorMessage(t('gmailMissingSubjectError'));
      return;
    }
    if (!trimmedBody) {
      setErrorMessage(t('gmailMissingBodyError'));
      return;
    }

    setErrorMessage(null);
    setPendingAction({
      kind,
      to: trimmedTo,
      cc: trimmedCc,
      subject: trimmedSubject,
      body: trimmedBody,
      threadId: replyThreadId,
      inReplyTo: replyInReplyTo,
    });
  }

  async function handleConfirmPendingAction() {
    if (!pendingAction) return;
    setIsExecutingAction(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      if (pendingAction.kind === 'send') {
        await runWithGoogleToken((token) =>
          sendGmailMessage(token, {
            to: pendingAction.to,
            cc: pendingAction.cc || undefined,
            subject: pendingAction.subject,
            body: pendingAction.body,
            threadId: pendingAction.threadId,
            inReplyTo: pendingAction.inReplyTo,
          })
        );
        setShowCompose(false);
        setComposeTo('');
        setComposeCc('');
        setComposeSubject('');
        setComposeBody('');
        setReplyThreadId(undefined);
        setReplyInReplyTo(undefined);
        setSuccessMessage(`${t('gmailSentSuccessNotice')} (${pendingAction.to})`);
        void loadMailbox(folder, appliedSearch);
      } else if (pendingAction.kind === 'draft') {
        await runWithGoogleToken((token) =>
          createGmailDraft(token, {
            to: pendingAction.to,
            cc: pendingAction.cc || undefined,
            subject: pendingAction.subject,
            body: pendingAction.body,
            threadId: pendingAction.threadId,
            inReplyTo: pendingAction.inReplyTo,
          })
        );
        setSuccessMessage(t('gmailDraftSavedNotice'));
        if (folder === 'DRAFT') {
          void loadMailbox(folder, appliedSearch);
        }
      } else if (pendingAction.kind === 'trash') {
        await runWithGoogleToken((token) => trashGmailMessage(token, pendingAction.messageId));
        setMessages((prev) => prev.filter((m) => m.id !== pendingAction.messageId));
        if (selectedMessageId === pendingAction.messageId) {
          setSelectedMessageId(null);
          setSelectedDetail(null);
        }
        setSuccessMessage(t('gmailTrashedNotice'));
      } else if (pendingAction.kind === 'toggle_read') {
        await runWithGoogleToken((token) =>
          setGmailMessageReadState(token, pendingAction.messageId, pendingAction.markAsRead)
        );
        setMessages((prev) =>
          prev.map((m) =>
            m.id === pendingAction.messageId
              ? {
                  ...m,
                  isUnread: !pendingAction.markAsRead,
                  labelIds: pendingAction.markAsRead
                    ? m.labelIds.filter((l) => l !== 'UNREAD')
                    : Array.from(new Set([...m.labelIds, 'UNREAD'])),
                }
              : m
          )
        );
        setSelectedDetail((prev) =>
          prev && prev.id === pendingAction.messageId
            ? { ...prev, isUnread: !pendingAction.markAsRead }
            : prev
        );
        setSuccessMessage(
          pendingAction.markAsRead ? t('gmailMarkedReadNotice') : t('gmailMarkedUnreadNotice')
        );
      }

      setPendingAction(null);
    } catch (err) {
      if (err instanceof Error && err.message === 'google_permission_denied') {
        setErrorMessage(t('gmailPermissionError'));
      } else if (err instanceof Error && err.message && !err.message.startsWith('gmail_api_error_')) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsExecutingAction(false);
    }
  }

  const folders: Array<{ id: GmailFolderId; label: string; icon: typeof Inbox }> = [
    { id: 'INBOX', label: t('gmailFolderInbox'), icon: Inbox },
    { id: 'UNREAD', label: t('gmailFolderUnread'), icon: Mail },
    { id: 'SENT', label: t('gmailFolderSent'), icon: Send },
    { id: 'DRAFT', label: t('gmailFolderDrafts'), icon: FileText },
    { id: 'STARRED', label: t('gmailFolderStarred'), icon: Star },
    { id: 'ALL', label: t('gmailFolderAll'), icon: MailOpen },
  ];

  const isConnected = hasWorkspaceToken && Boolean(profile);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C] flex items-center gap-2.5">
            <Mail className="w-6 h-6 text-[#C03B2B]" aria-hidden="true" />
            {t('gmailTitle')}
          </h1>
          <p className="text-sm text-[#5A6275] mt-1 max-w-3xl">{t('gmailHelper')}</p>
        </div>

        {hasWorkspaceToken && (
          <div className="flex flex-wrap items-center gap-2">
            {profile?.emailAddress && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#E8F5EE] text-[#1B6B4A] border border-[#BFE2CE]">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                {profile.emailAddress}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleConnectGmail(true)}
              disabled={isConnecting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-white border border-[#E4DDD0] text-[#17378C] hover:bg-[#F7F3EA] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isConnecting ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {t('gmailReconnectButton')}
            </button>
            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-white border border-[#E4DDD0] text-[#5A6275] hover:text-[#C03B2B] hover:border-[#EFC5C0] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              {t('gmailDisconnectButton')}
            </button>
          </div>
        )}
      </div>

      {/* Feedback Banners */}
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl bg-[#FDF2F0] border border-[#F2C6C0] px-4 py-3 text-sm text-[#9B2C20]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-[#9B2C20]/70 hover:text-[#9B2C20] cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-2xl bg-[#EEF8F2] border border-[#BFE2CE] px-4 py-3 text-sm text-[#1B6B4A]"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span className="font-medium">{successMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="text-[#1B6B4A]/70 hover:text-[#1B6B4A] cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Not Connected Gate */}
      {!hasWorkspaceToken || (!isConnected && !isLoadingList) ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-8 max-w-2xl">
          <div className="w-12 h-12 rounded-2xl bg-[#FDF2F0] text-[#C03B2B] flex items-center justify-center mb-4">
            <Mail className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-bold text-[#17378C]">{t('gmailConnectTitle')}</h2>
          <p className="text-sm text-[#5A6275] mt-2 leading-relaxed">{t('gmailConnectDesc')}</p>

          <div className="mt-6">
            <button
              type="button"
              onClick={() => void handleConnectGmail(hasWorkspaceToken)}
              disabled={isConnecting}
              className="inline-flex items-center gap-3 bg-white hover:bg-[#F8F9FA] active:bg-[#F1F3F4] text-[#1F1F1F] border border-[#747775] rounded-full px-5 h-11 text-sm font-medium shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              {isConnecting ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#17378C]" aria-hidden="true" />
              ) : (
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
              )}
              <span>{isConnecting ? t('gmailConnecting') : t('gmailConnectButton')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Toolbar: Compose + Folders + Search */}
          <div className="bg-white border border-[#E4DDD0] rounded-3xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openNewCompose}
                className="inline-flex items-center gap-2 rounded-xl bg-[#17378C] hover:bg-[#112A6B] text-white text-xs font-semibold px-4 py-2.5 transition-colors cursor-pointer"
              >
                <PenSquare className="w-4 h-4" aria-hidden="true" />
                {t('gmailComposeButton')}
              </button>

              <div className="flex flex-wrap items-center gap-1.5">
                {folders.map((entry) => {
                  const Icon = entry.icon;
                  const active = folder === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => handleChangeFolder(entry.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EEF3FF] text-[#17378C] border border-[#C6D5F7]'
                          : 'bg-[#FAF7F0] text-[#454D5E] border border-transparent hover:bg-[#EFE9DE]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                      {entry.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const nextQ = searchInput.trim();
                  setAppliedSearch(nextQ);
                  void loadMailbox(folder, nextQ);
                }}
                className="relative flex-1 lg:w-64"
              >
                <Search
                  className="w-4 h-4 text-[#5A6275] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={t('gmailSearchPlaceholder')}
                  className="w-full rounded-xl border border-[#DDD4C5] bg-[#FFFDF9] pl-9 pr-3 py-2 text-xs text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#17378C]/20 focus:border-[#17378C]"
                />
              </form>
              <button
                type="button"
                onClick={() => void loadMailbox(folder, appliedSearch)}
                disabled={isLoadingList}
                className="inline-flex items-center justify-center p-2.5 rounded-xl border border-[#DDD4C5] bg-white text-[#17378C] hover:bg-[#F7F3EA] transition-colors cursor-pointer disabled:opacity-50"
                title={t('gmailRefreshButton')}
                aria-label={t('gmailRefreshButton')}
              >
                <RefreshCw
                  className={`w-4 h-4 ${isLoadingList ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Main Split View: Message List + Reader/Composer */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Message List */}
            <div className="xl:col-span-5 bg-white border border-[#E4DDD0] rounded-3xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[#EFE9DE] flex items-center justify-between text-xs text-[#5A6275]">
                <span className="font-semibold text-[#17378C]">
                  {folders.find((f) => f.id === folder)?.label}
                </span>
                <span className="tabular-nums">
                  {messages.length} {t('gmailMessagesCountSuffix')}
                </span>
              </div>

              {isLoadingList ? (
                <div className="p-5 space-y-3">
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl border border-[#EFE9DE] p-3.5 animate-pulse space-y-2"
                    >
                      <div className="flex justify-between gap-2">
                        <div className="h-3.5 w-32 bg-[#ECE5D7] rounded" />
                        <div className="h-3 w-12 bg-[#ECE5D7] rounded" />
                      </div>
                      <div className="h-3.5 w-3/4 bg-[#F3EEE4] rounded" />
                      <div className="h-3 w-full bg-[#F7F3EA] rounded" />
                    </div>
                  ))}
                </div>
              ) : messages.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Inbox className="w-8 h-8 text-[#5A6275]/50 mx-auto" aria-hidden="true" />
                  <p className="text-sm text-[#5A6275]">{t('gmailEmptyFolder')}</p>
                </div>
              ) : (
                <div className="divide-y divide-[#F0EAE0] max-h-[640px] overflow-y-auto">
                  {messages.map((msg) => {
                    const isSelected = selectedMessageId === msg.id && !showCompose;
                    return (
                      <button
                        key={msg.id}
                        type="button"
                        onClick={() => void handleSelectMessage(msg.id)}
                        className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#EEF3FF]'
                            : msg.isUnread
                              ? 'bg-[#FFFDF7] hover:bg-[#F7F3EA]'
                              : 'bg-white hover:bg-[#FAF7F0]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {msg.isUnread && (
                              <span
                                className="w-2 h-2 rounded-full bg-[#17378C] shrink-0"
                                aria-label="Unread"
                              />
                            )}
                            <span
                              className={`text-xs truncate ${
                                msg.isUnread
                                  ? 'font-bold text-[#1B243B]'
                                  : 'font-medium text-[#454D5E]'
                              }`}
                            >
                              {formatSenderShort(folder === 'SENT' ? msg.to || msg.from : msg.from)}
                            </span>
                          </div>
                          <span className="text-[11px] text-[#5A6275] shrink-0 tabular-nums">
                            {formatGmailDate(msg.internalDate, language)}
                          </span>
                        </div>
                        <p
                          className={`text-sm truncate mt-1 ${
                            msg.isUnread
                              ? 'font-bold text-[#17378C]'
                              : 'font-semibold text-[#1F2421]'
                          }`}
                        >
                          {msg.subject}
                        </p>
                        <p className="text-xs text-[#5A6275] line-clamp-2 mt-0.5 leading-relaxed">
                          {msg.snippet}
                        </p>
                      </button>
                    );
                  })}

                  {nextPageToken && (
                    <div className="p-3 text-center bg-[#FAF7F0]">
                      <button
                        type="button"
                        onClick={() => void loadMoreMessages()}
                        disabled={isLoadingMore}
                        className="inline-flex items-center gap-2 text-xs font-semibold text-[#17378C] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        {isLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {t('gmailLoadMoreButton')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Pane: Compose Form OR Message Reader */}
            <div className="xl:col-span-7 bg-white border border-[#E4DDD0] rounded-3xl p-6 min-h-[460px]">
              {showCompose ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 border-b border-[#EFE9DE] pb-3">
                    <h2 className="text-base font-bold text-[#17378C] flex items-center gap-2">
                      <PenSquare className="w-4 h-4" aria-hidden="true" />
                      {replyThreadId ? t('gmailReplyHeading') : t('gmailComposeHeading')}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setShowCompose(false)}
                      className="text-xs font-semibold text-[#5A6275] hover:text-[#1F2421] cursor-pointer"
                    >
                      {t('cancel')}
                    </button>
                  </div>

                  {/* Quick-Fill Bar from Live MEALO Data */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 bg-[#FAF7F0] border border-[#EAE3D7] rounded-2xl p-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#5A6275] mb-1">
                        {t('gmailQuickUserLabel')}
                      </label>
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) setComposeTo(e.target.value);
                        }}
                        className="w-full rounded-xl border border-[#DDD4C5] bg-white px-2.5 py-1.5 text-xs text-[#1F2421]"
                      >
                        <option value="">{t('gmailQuickSelectPlaceholder')}</option>
                        {users
                          .filter((u) => Boolean(u.email))
                          .slice(0, 60)
                          .map((u) => (
                            <option key={u.id} value={u.email}>
                              {u.name} ({u.role})
                            </option>
                          ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[#5A6275] mb-1">
                        {t('gmailQuickOrderLabel')}
                      </label>
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) applyOrderTemplate(e.target.value);
                        }}
                        className="w-full rounded-xl border border-[#DDD4C5] bg-white px-2.5 py-1.5 text-xs text-[#1F2421]"
                      >
                        <option value="">{t('gmailQuickSelectPlaceholder')}</option>
                        {recentOrdersWithEmail.map(({ order }) => (
                          <option key={order.id} value={order.id}>
                            #{order.order_number} · {order.customer_name} (₹{order.total_amount})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[#5A6275] mb-1">
                        {t('gmailQuickTicketLabel')}
                      </label>
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) applyTicketTemplate(e.target.value);
                        }}
                        className="w-full rounded-xl border border-[#DDD4C5] bg-white px-2.5 py-1.5 text-xs text-[#1F2421]"
                      >
                        <option value="">{t('gmailQuickSelectPlaceholder')}</option>
                        {openTicketsWithEmail.map(({ ticket }) => (
                          <option key={ticket.id} value={ticket.id}>
                            #{ticket.ticket_number} · {ticket.student_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Fields */}
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#454D5E] mb-1">
                          {t('gmailToLabel')}
                        </label>
                        <input
                          type="email"
                          value={composeTo}
                          onChange={(e) => setComposeTo(e.target.value)}
                          placeholder="student@campus.edu"
                          className="w-full rounded-xl border border-[#DDD4C5] bg-[#FFFDF9] px-3.5 py-2 text-sm text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#17378C]/20 focus:border-[#17378C]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#454D5E] mb-1">
                          {t('gmailCcLabel')}
                        </label>
                        <input
                          type="text"
                          value={composeCc}
                          onChange={(e) => setComposeCc(e.target.value)}
                          placeholder="optional@campus.edu"
                          className="w-full rounded-xl border border-[#DDD4C5] bg-[#FFFDF9] px-3.5 py-2 text-sm text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#17378C]/20 focus:border-[#17378C]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#454D5E] mb-1">
                        {t('gmailSubjectLabel')}
                      </label>
                      <input
                        type="text"
                        value={composeSubject}
                        onChange={(e) => setComposeSubject(e.target.value)}
                        placeholder={t('gmailSubjectPlaceholder')}
                        maxLength={200}
                        className="w-full rounded-xl border border-[#DDD4C5] bg-[#FFFDF9] px-3.5 py-2 text-sm text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#17378C]/20 focus:border-[#17378C]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#454D5E] mb-1">
                        {t('gmailMessageBodyLabel')}
                      </label>
                      <textarea
                        rows={10}
                        value={composeBody}
                        onChange={(e) => setComposeBody(e.target.value)}
                        placeholder={t('gmailMessageBodyPlaceholder')}
                        className="w-full rounded-xl border border-[#DDD4C5] bg-[#FFFDF9] px-3.5 py-2.5 text-sm text-[#1F2421] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#17378C]/20 focus:border-[#17378C]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#EFE9DE]">
                    <button
                      type="button"
                      onClick={() => requestComposeConfirmation('draft')}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold bg-[#FAF7F0] hover:bg-[#EFE9DE] text-[#17378C] border border-[#DDD4C5] transition-colors cursor-pointer"
                    >
                      <FileText className="w-4 h-4" aria-hidden="true" />
                      {t('gmailSaveDraftButton')}
                    </button>
                    <button
                      type="button"
                      onClick={() => requestComposeConfirmation('send')}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold bg-[#1B6B4A] hover:bg-[#15563B] text-white transition-colors cursor-pointer"
                    >
                      <Send className="w-4 h-4" aria-hidden="true" />
                      {t('gmailSendButton')}
                    </button>
                  </div>
                </div>
              ) : isLoadingDetail ? (
                <div className="h-full min-h-[360px] flex items-center justify-center gap-2 text-sm text-[#5A6275]">
                  <Loader2 className="w-5 h-5 animate-spin text-[#17378C]" aria-hidden="true" />
                  {t('loading')}
                </div>
              ) : !selectedDetail ? (
                <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center space-y-3">
                  <MailOpen className="w-10 h-10 text-[#17378C]/35" aria-hidden="true" />
                  <p className="text-sm text-[#5A6275] max-w-sm">{t('gmailSelectMessagePrompt')}</p>
                  <button
                    type="button"
                    onClick={openNewCompose}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#EEF3FF] hover:bg-[#DFE9FF] text-[#17378C] text-xs font-semibold px-4 py-2 transition-colors cursor-pointer"
                  >
                    <PenSquare className="w-3.5 h-3.5" aria-hidden="true" />
                    {t('gmailComposeButton')}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Action Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE9DE] pb-3">
                    <h2 className="text-lg font-bold text-[#17378C] break-words">
                      {selectedDetail.subject}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={openReplyForSelected}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#17378C] hover:bg-[#112A6B] text-white transition-colors cursor-pointer"
                      >
                        <Reply className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('gmailReplyButton')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            kind: 'toggle_read',
                            messageId: selectedDetail.id,
                            subject: selectedDetail.subject,
                            markAsRead: selectedDetail.isUnread,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#FAF7F0] hover:bg-[#EFE9DE] text-[#454D5E] border border-[#DDD4C5] transition-colors cursor-pointer"
                      >
                        <MailOpen className="w-3.5 h-3.5" aria-hidden="true" />
                        {selectedDetail.isUnread
                          ? t('gmailMarkReadButton')
                          : t('gmailMarkUnreadButton')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            kind: 'trash',
                            messageId: selectedDetail.id,
                            subject: selectedDetail.subject,
                            from: selectedDetail.from,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#FDF2F0] hover:bg-[#F9E1DD] text-[#9B2C20] border border-[#F2C6C0] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('gmailTrashButton')}
                      </button>
                    </div>
                  </div>

                  {/* Metadata */}
                  <dl className="rounded-2xl bg-[#FAF7F0] border border-[#EAE3D7] p-3.5 text-xs space-y-1.5">
                    <div className="flex gap-2">
                      <dt className="text-[#5A6275] font-semibold w-14 shrink-0">
                        {t('gmailFromLabel')}:
                      </dt>
                      <dd className="text-[#1F2421] break-all">{selectedDetail.from}</dd>
                    </div>
                    {selectedDetail.to && (
                      <div className="flex gap-2">
                        <dt className="text-[#5A6275] font-semibold w-14 shrink-0">
                          {t('gmailToLabel')}:
                        </dt>
                        <dd className="text-[#1F2421] break-all">{selectedDetail.to}</dd>
                      </div>
                    )}
                    {selectedDetail.cc && (
                      <div className="flex gap-2">
                        <dt className="text-[#5A6275] font-semibold w-14 shrink-0">
                          {t('gmailCcLabel')}:
                        </dt>
                        <dd className="text-[#1F2421] break-all">{selectedDetail.cc}</dd>
                      </div>
                    )}
                    <div className="flex gap-2">
                      <dt className="text-[#5A6275] font-semibold w-14 shrink-0">
                        {t('gmailDateLabel')}:
                      </dt>
                      <dd className="text-[#1F2421]">
                        {selectedDetail.dateHeader ||
                          formatGmailDate(selectedDetail.internalDate, language)}
                      </dd>
                    </div>
                  </dl>

                  {/* Attachments */}
                  {selectedDetail.attachments.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedDetail.attachments.map((att, idx) => (
                        <span
                          key={`${att.filename}-${idx}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F4F7FF] border border-[#D4DFF7] text-xs text-[#17378C]"
                        >
                          <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                          <span className="font-medium truncate max-w-[200px]">{att.filename}</span>
                          <span className="text-[#5A6275]">({formatBytes(att.size)})</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Safe Plain-Text Body */}
                  <div className="rounded-2xl border border-[#EAE3D7] bg-[#FFFDF9] p-4 max-h-[420px] overflow-y-auto">
                    <pre className="whitespace-pre-wrap break-words font-sans text-sm text-[#1F2421] leading-relaxed">
                      {selectedDetail.bodyText || t('gmailEmptyBody')}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Dialog for ALL mutating/destructive Gmail operations */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gmail-confirm-title"
        >
          <div className="bg-white rounded-3xl border border-[#E4DDD0] max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                    pendingAction.kind === 'trash'
                      ? 'bg-[#FDF2F0] text-[#C03B2B]'
                      : 'bg-[#FFF6E5] text-[#B77911]'
                  }`}
                >
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                </div>
                <h2 id="gmail-confirm-title" className="text-base font-bold text-[#17378C]">
                  {pendingAction.kind === 'send'
                    ? t('gmailConfirmSendTitle')
                    : pendingAction.kind === 'draft'
                      ? t('gmailConfirmDraftTitle')
                      : pendingAction.kind === 'trash'
                        ? t('gmailConfirmTrashTitle')
                        : t('gmailConfirmReadTitle')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !isExecutingAction && setPendingAction(null)}
                className="text-[#5A6275] hover:text-[#1F2421] cursor-pointer"
                aria-label={t('cancel')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-[#454D5E] leading-relaxed">
              {pendingAction.kind === 'send'
                ? t('gmailConfirmSendBody')
                : pendingAction.kind === 'draft'
                  ? t('gmailConfirmDraftBody')
                  : pendingAction.kind === 'trash'
                    ? t('gmailConfirmTrashBody')
                    : pendingAction.markAsRead
                      ? t('gmailConfirmMarkReadBody')
                      : t('gmailConfirmMarkUnreadBody')}
            </p>

            <dl className="rounded-2xl bg-[#FAF7F0] border border-[#EAE3D7] p-3.5 text-xs space-y-2">
              {(pendingAction.kind === 'send' || pendingAction.kind === 'draft') && (
                <>
                  {pendingAction.to && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-[#5A6275]">{t('gmailToLabel')}</dt>
                      <dd className="font-semibold text-[#1F2421] text-right truncate">
                        {pendingAction.to}
                      </dd>
                    </div>
                  )}
                  {pendingAction.cc && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-[#5A6275]">{t('gmailCcLabel')}</dt>
                      <dd className="font-semibold text-[#1F2421] text-right truncate">
                        {pendingAction.cc}
                      </dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#5A6275]">{t('gmailSubjectLabel')}</dt>
                    <dd className="font-semibold text-[#17378C] text-right truncate">
                      {pendingAction.subject}
                    </dd>
                  </div>
                  <div className="pt-1 border-t border-[#EAE3D7]">
                    <p className="text-[#454D5E] line-clamp-3 whitespace-pre-wrap">
                      {pendingAction.body}
                    </p>
                  </div>
                </>
              )}

              {pendingAction.kind === 'trash' && (
                <>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#5A6275]">{t('gmailFromLabel')}</dt>
                    <dd className="font-semibold text-[#1F2421] text-right truncate">
                      {pendingAction.from}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#5A6275]">{t('gmailSubjectLabel')}</dt>
                    <dd className="font-semibold text-[#9B2C20] text-right truncate">
                      {pendingAction.subject}
                    </dd>
                  </div>
                </>
              )}

              {pendingAction.kind === 'toggle_read' && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#5A6275]">{t('gmailSubjectLabel')}</dt>
                  <dd className="font-semibold text-[#17378C] text-right truncate">
                    {pendingAction.subject}
                  </dd>
                </div>
              )}
            </dl>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                disabled={isExecutingAction}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-[#5A6275] bg-[#F4F0E8] hover:bg-[#EAE3D7] transition-colors cursor-pointer disabled:opacity-50"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmPendingAction()}
                disabled={isExecutingAction}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white transition-colors cursor-pointer disabled:opacity-60 ${
                  pendingAction.kind === 'trash'
                    ? 'bg-[#C03B2B] hover:bg-[#9E2E21]'
                    : 'bg-[#1B6B4A] hover:bg-[#15563B]'
                }`}
              >
                {isExecutingAction && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {isExecutingAction
                  ? t('gmailWorkingBtn')
                  : pendingAction.kind === 'send'
                    ? t('gmailConfirmSendBtn')
                    : pendingAction.kind === 'draft'
                      ? t('gmailConfirmDraftBtn')
                      : pendingAction.kind === 'trash'
                        ? t('gmailConfirmTrashBtn')
                        : t('gmailConfirmProceedBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
