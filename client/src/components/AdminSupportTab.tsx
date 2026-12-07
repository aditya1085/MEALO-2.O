// Admin workspace tab for managing student Help Desk support tickets and replying to or moderating student reviews.

import { AlertCircle, CheckCircle2, Eye, EyeOff, LifeBuoy, Send, Star } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type {
  ReviewRecord,
  SupportTicketCategory,
  SupportTicketRecord,
  SupportTicketStatus,
} from '../lib/types';

interface AdminSupportTabProps {
  tickets: SupportTicketRecord[];
  reviews: ReviewRecord[];
  isLoading: boolean;
  errorMessage: string | null;
  onUpdateTicket: (
    ticketId: string,
    payload: { status: SupportTicketStatus; staffReply: string }
  ) => Promise<boolean>;
  onUpdateReview: (
    reviewId: string,
    payload: { staffReply: string; isPublished: boolean }
  ) => Promise<boolean>;
}

function formatDate(iso: string, language: 'en' | 'hi'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStatusColor(status: SupportTicketStatus): string {
  switch (status) {
    case 'open':
      return 'text-[#B77911]';
    case 'in_progress':
      return 'text-[#17378C]';
    case 'resolved':
      return 'text-[#1B6B4A]';
  }
}

export function AdminSupportTab({
  tickets,
  reviews,
  isLoading,
  errorMessage,
  onUpdateTicket,
  onUpdateReview,
}: AdminSupportTabProps) {
  const { language, t } = useLanguage();
  const [subTab, setSubTab] = useState<'tickets' | 'reviews'>('tickets');

  const [ticketDraftStatus, setTicketDraftStatus] = useState<Record<string, SupportTicketStatus>>({});
  const [ticketDraftReply, setTicketDraftReply] = useState<Record<string, string>>({});
  const [savingTicketId, setSavingTicketId] = useState<string | null>(null);
  const [savedTicketNoticeId, setSavedTicketNoticeId] = useState<string | null>(null);

  const [reviewDraftReply, setReviewDraftReply] = useState<Record<string, string>>({});
  const [savingReviewId, setSavingReviewId] = useState<string | null>(null);
  const [savedReviewNoticeId, setSavedReviewNoticeId] = useState<string | null>(null);

  function getCategoryLabel(category: SupportTicketCategory): string {
    switch (category) {
      case 'payment_upi':
        return t('ticketCatPaymentUpi');
      case 'order_issue':
        return t('ticketCatOrderIssue');
      case 'food_quality':
        return t('ticketCatFoodQuality');
      case 'account':
        return t('ticketCatAccount');
      case 'other':
        return t('ticketCatOther');
    }
  }

  function getStatusLabel(status: SupportTicketStatus): string {
    switch (status) {
      case 'open':
        return t('ticketStatusOpen');
      case 'in_progress':
        return t('ticketStatusInProgress');
      case 'resolved':
        return t('ticketStatusResolved');
    }
  }

  async function handleSaveTicket(event: FormEvent<HTMLFormElement>, ticket: SupportTicketRecord) {
    event.preventDefault();
    const status = ticketDraftStatus[ticket.id] ?? ticket.status;
    const reply = ticketDraftReply[ticket.id] ?? ticket.staff_reply ?? '';
    setSavingTicketId(ticket.id);
    setSavedTicketNoticeId(null);
    try {
      const ok = await onUpdateTicket(ticket.id, { status, staffReply: reply });
      if (ok) {
        setSavedTicketNoticeId(ticket.id);
      }
    } finally {
      setSavingTicketId(null);
    }
  }

  async function handleSaveReview(
    review: ReviewRecord,
    nextPublished: boolean
  ) {
    const reply = reviewDraftReply[review.id] ?? review.staff_reply ?? '';
    setSavingReviewId(review.id);
    setSavedReviewNoticeId(null);
    try {
      const ok = await onUpdateReview(review.id, {
        staffReply: reply,
        isPublished: nextPublished,
      });
      if (ok) {
        setSavedReviewNoticeId(review.id);
      }
    } finally {
      setSavingReviewId(null);
    }
  }

  const openTicketCount = tickets.filter((tk) => tk.status !== 'resolved').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C]">{t('adminSupportTitle')}</h1>
          <p className="text-sm text-[#5A6275] mt-1">{t('adminSupportHelper')}</p>
        </div>

        <div className="inline-flex items-center p-1 bg-white border border-[#E4DDD0] rounded-full self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setSubTab('tickets')}
            className={`min-h-[40px] px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'tickets'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            <LifeBuoy className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {t('adminTicketsTab')} ({openTicketCount}/{tickets.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('reviews')}
            className={`min-h-[40px] px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'reviews'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            <Star className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {t('adminReviewsTab')} ({reviews.length})
            </span>
          </button>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#FDECEC] text-sm text-[#C03B2B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {isLoading && tickets.length === 0 && reviews.length === 0 ? (
        <div className="space-y-3">
          <div className="h-36 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
          <div className="h-36 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
        </div>
      ) : subTab === 'tickets' ? (
        tickets.length === 0 ? (
          <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
            {t('adminTicketsEmpty')}
          </div>
        ) : (
          <div className="space-y-4">
            {tickets.map((ticket) => {
              const currentStatus = ticketDraftStatus[ticket.id] ?? ticket.status;
              const currentReply = ticketDraftReply[ticket.id] ?? ticket.staff_reply ?? '';
              const isSaving = savingTicketId === ticket.id;

              return (
                <article
                  key={ticket.id}
                  className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5A6275] tabular-nums">
                        <span className="font-bold text-[#17378C]">#{ticket.ticket_number}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#1B243B]">{ticket.student_name}</span>
                        {ticket.campus_id && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{ticket.campus_id}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{getCategoryLabel(ticket.category)}</span>
                        {ticket.order_number && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {t('reviewVerifiedOrderLabel')}
                              {ticket.order_number}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{formatDate(ticket.created_at, language)}</span>
                      </div>
                      <h2 className="text-base font-bold text-[#1B243B] mt-1">{ticket.subject}</h2>
                    </div>

                    <span className={`text-xs font-bold ${getStatusColor(ticket.status)}`}>
                      {getStatusLabel(ticket.status)}
                    </span>
                  </div>

                  <p className="text-sm text-[#1B243B] leading-relaxed whitespace-pre-wrap">
                    {ticket.message}
                  </p>

                  <form
                    onSubmit={(e) => void handleSaveTicket(e, ticket)}
                    className="border-t border-[#E4DDD0] pt-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div className="sm:col-span-1">
                        <select
                          aria-label={t('ticketCategoryLabel')}
                          value={currentStatus}
                          onChange={(e) =>
                            setTicketDraftStatus((prev) => ({
                              ...prev,
                              [ticket.id]: e.target.value as SupportTicketStatus,
                            }))
                          }
                          className="w-full min-h-[42px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                        >
                          <option value="open">{t('ticketStatusOpen')}</option>
                          <option value="in_progress">{t('ticketStatusInProgress')}</option>
                          <option value="resolved">{t('ticketStatusResolved')}</option>
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          type="text"
                          maxLength={1000}
                          value={currentReply}
                          onChange={(e) =>
                            setTicketDraftReply((prev) => ({
                              ...prev,
                              [ticket.id]: e.target.value,
                            }))
                          }
                          placeholder={t('adminReplyPlaceholder')}
                          className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/65 focus:outline-none focus:bg-white focus:border-[#17378C]"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        {savedTicketNoticeId === ticket.id && (
                          <span className="text-xs font-semibold text-[#1B6B4A] inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('adminTicketUpdatedNotice')}</span>
                          </span>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={isSaving}
                        className="min-h-[40px] px-4 py-1.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {isSaving ? t('adminSavingTicketReply') : t('adminSaveTicketReply')}
                        </span>
                      </button>
                    </div>
                  </form>
                </article>
              );
            })}
          </div>
        )
      ) : reviews.length === 0 ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
          {t('adminReviewsEmpty')}
        </div>
      ) : (
        <div className="space-y-4">
          {reviews.map((review) => {
            const dishLabel = review.dish_id
              ? language === 'hi'
                ? review.dish_name_hi || review.dish_name_en
                : review.dish_name_en || review.dish_name_hi
              : t('reviewDishOverall');
            const currentReply = reviewDraftReply[review.id] ?? review.staff_reply ?? '';
            const isSaving = savingReviewId === review.id;

            return (
              <article
                key={review.id}
                className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-bold text-[#1B243B]">{review.student_name}</span>
                      <span aria-hidden="true" className="text-[#5A6275]">
                        ·
                      </span>
                      <span className="font-semibold text-[#17378C]">{dishLabel}</span>
                      {!review.is_published && (
                        <>
                          <span aria-hidden="true" className="text-[#5A6275]">
                            ·
                          </span>
                          <span className="text-xs font-bold text-[#C03B2B]">
                            {t('adminReviewHiddenLabel')}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-[#5A6275] mt-0.5 tabular-nums">
                      {formatDate(review.created_at, language)}
                      {review.order_number ? ` · ${t('reviewVerifiedOrderLabel')}${review.order_number}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        className={`w-4 h-4 ${
                          star <= review.rating
                            ? 'text-[#E5A11E] fill-[#E5A11E]'
                            : 'text-[#DDD5C7]'
                        }`}
                        aria-hidden="true"
                      />
                    ))}
                    <span className="ml-1 text-xs font-bold text-[#17378C] tabular-nums">
                      {review.rating}.0
                    </span>
                  </div>
                </div>

                <p className="text-sm text-[#1B243B] leading-relaxed whitespace-pre-wrap">
                  {review.comment}
                </p>

                <div className="border-t border-[#E4DDD0] pt-4 space-y-3">
                  <input
                    type="text"
                    maxLength={600}
                    value={currentReply}
                    onChange={(e) =>
                      setReviewDraftReply((prev) => ({
                        ...prev,
                        [review.id]: e.target.value,
                      }))
                    }
                    placeholder={t('adminReplyPlaceholder')}
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/65 focus:outline-none focus:bg-white focus:border-[#17378C]"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      {savedReviewNoticeId === review.id && (
                        <span className="text-xs font-semibold text-[#1B6B4A] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('adminReviewUpdatedNotice')}</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handleSaveReview(review, !review.is_published)}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-[#1B243B] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        {review.is_published ? (
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {review.is_published
                            ? t('adminHideReviewButton')
                            : t('adminShowReviewButton')}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handleSaveReview(review, review.is_published)}
                        className="min-h-[38px] px-4 py-1.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('adminReplyReviewButton')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
