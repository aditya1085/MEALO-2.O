// Student Help Desk (support tickets + quick FAQs) and Food Review system backed by live Firestore subscriptions.

import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  LifeBuoy,
  Mail,
  MessageSquare,
  Send,
  Star,
  Trash2,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type {
  MenuItem,
  OrderRecord,
  ReviewRecord,
  SupportTicketCategory,
  SupportTicketRecord,
  SupportTicketStatus,
} from '../lib/types';

interface StudentHelpReviewsTabProps {
  currentUserUid: string;
  menuItems: MenuItem[];
  orders: OrderRecord[];
  reviews: ReviewRecord[];
  tickets: SupportTicketRecord[];
  supportEmail?: string | null;
  isReviewsLoading: boolean;
  isTicketsLoading: boolean;
  reviewsError: string | null;
  ticketsError: string | null;
  onSubmitReview: (payload: {
    dishId: string;
    orderNumber: string;
    rating: number;
    comment: string;
  }) => Promise<boolean>;
  onDeleteReview: (reviewId: string) => Promise<void>;
  onSubmitTicket: (payload: {
    category: SupportTicketCategory;
    orderNumber: string;
    subject: string;
    message: string;
  }) => Promise<string | null>;
  onResolveTicket: (ticketId: string) => Promise<void>;
}

type ActiveSection = 'reviews' | 'helpdesk';
type ReviewFilter = 'all' | 'mine' | '5' | '4' | 'low';

const TICKET_CATEGORIES: SupportTicketCategory[] = [
  'payment_upi',
  'order_issue',
  'food_quality',
  'account',
  'other',
];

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

function getTicketStatusClass(status: SupportTicketStatus): string {
  switch (status) {
    case 'open':
      return 'text-[#B77911]';
    case 'in_progress':
      return 'text-[#17378C]';
    case 'resolved':
      return 'text-[#1B6B4A]';
  }
}

export function StudentHelpReviewsTab({
  currentUserUid,
  menuItems,
  orders,
  reviews,
  tickets,
  supportEmail,
  isReviewsLoading,
  isTicketsLoading,
  reviewsError,
  ticketsError,
  onSubmitReview,
  onDeleteReview,
  onSubmitTicket,
  onResolveTicket,
}: StudentHelpReviewsTabProps) {
  const { language, t } = useLanguage();

  const [section, setSection] = useState<ActiveSection>('reviews');

  // Review form & filter state
  const [rating, setRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [selectedDishId, setSelectedDishId] = useState<string>('');
  const [reviewOrderNumber, setReviewOrderNumber] = useState<string>('');
  const [reviewComment, setReviewComment] = useState<string>('');
  const [reviewFormError, setReviewFormError] = useState<string | null>(null);
  const [reviewSuccess, setReviewSuccess] = useState<boolean>(false);
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingReviewId, setDeletingReviewId] = useState<string | null>(null);

  // Help desk form & FAQ state
  const [ticketCategory, setTicketCategory] = useState<SupportTicketCategory>('payment_upi');
  const [ticketOrderNumber, setTicketOrderNumber] = useState<string>('');
  const [ticketSubject, setTicketSubject] = useState<string>('');
  const [ticketMessage, setTicketMessage] = useState<string>('');
  const [ticketFormError, setTicketFormError] = useState<string | null>(null);
  const [ticketSuccessCode, setTicketSuccessCode] = useState<string | null>(null);
  const [isSubmittingTicket, setIsSubmittingTicket] = useState<boolean>(false);
  const [resolvingTicketId, setResolvingTicketId] = useState<string | null>(null);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const ratingStats = useMemo(() => {
    const counts = [0, 0, 0, 0, 0]; // index 0 = 1 star ... index 4 = 5 stars
    let total = 0;
    for (const r of reviews) {
      const clamped = Math.max(1, Math.min(5, Math.round(r.rating)));
      counts[clamped - 1] += 1;
      total += clamped;
    }
    const average = reviews.length > 0 ? total / reviews.length : 0;
    return { counts, average, count: reviews.length };
  }, [reviews]);

  const filteredReviews = useMemo(() => {
    return reviews.filter((r) => {
      if (reviewFilter === 'mine') return r.user_id === currentUserUid;
      if (reviewFilter === '5') return r.rating === 5;
      if (reviewFilter === '4') return r.rating === 4;
      if (reviewFilter === 'low') return r.rating <= 3;
      return true;
    });
  }, [reviews, reviewFilter, currentUserUid]);

  const openTicketsCount = useMemo(
    () => tickets.filter((tk) => tk.status !== 'resolved').length,
    [tickets]
  );

  function getRatingWord(stars: number): string {
    switch (stars) {
      case 1:
        return t('ratingWord1');
      case 2:
        return t('ratingWord2');
      case 3:
        return t('ratingWord3');
      case 4:
        return t('ratingWord4');
      default:
        return t('ratingWord5');
    }
  }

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

  function getTicketStatusLabel(status: SupportTicketStatus): string {
    switch (status) {
      case 'open':
        return t('ticketStatusOpen');
      case 'in_progress':
        return t('ticketStatusInProgress');
      case 'resolved':
        return t('ticketStatusResolved');
    }
  }

  async function handleReviewSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReviewFormError(null);
    setReviewSuccess(false);

    const trimmed = reviewComment.trim();
    if (trimmed.length < 5) {
      setReviewFormError(t('errorReviewCommentShort'));
      return;
    }

    setIsSubmittingReview(true);
    try {
      const ok = await onSubmitReview({
        dishId: selectedDishId,
        orderNumber: reviewOrderNumber,
        rating,
        comment: trimmed,
      });
      if (ok) {
        setReviewComment('');
        setSelectedDishId('');
        setReviewOrderNumber('');
        setRating(5);
        setReviewSuccess(true);
      } else {
        setReviewFormError(t('errorGeneric'));
      }
    } finally {
      setIsSubmittingReview(false);
    }
  }

  async function handleTicketSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTicketFormError(null);
    setTicketSuccessCode(null);

    const trimmedSubject = ticketSubject.trim();
    const trimmedMessage = ticketMessage.trim();
    if (trimmedSubject.length < 3) {
      setTicketFormError(t('errorTicketSubjectShort'));
      return;
    }
    if (trimmedMessage.length < 10) {
      setTicketFormError(t('errorTicketMessageShort'));
      return;
    }

    setIsSubmittingTicket(true);
    try {
      const ticketNumber = await onSubmitTicket({
        category: ticketCategory,
        orderNumber: ticketOrderNumber,
        subject: trimmedSubject,
        message: trimmedMessage,
      });
      if (ticketNumber) {
        setTicketSubject('');
        setTicketMessage('');
        setTicketOrderNumber('');
        setTicketSuccessCode(ticketNumber);
      } else {
        setTicketFormError(t('errorGeneric'));
      }
    } finally {
      setIsSubmittingTicket(false);
    }
  }

  async function handleDeleteOwnReview(reviewId: string) {
    setDeletingReviewId(reviewId);
    try {
      await onDeleteReview(reviewId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingReviewId(null);
    }
  }

  async function handleResolveOwnTicket(ticketId: string) {
    setResolvingTicketId(ticketId);
    try {
      await onResolveTicket(ticketId);
    } finally {
      setResolvingTicketId(null);
    }
  }

  const faqs = [
    { q: t('faq1Q'), a: t('faq1A') },
    { q: t('faq2Q'), a: t('faq2A') },
    { q: t('faq3Q'), a: t('faq3A') },
    { q: t('faq4Q'), a: t('faq4A') },
  ];

  const activeStarValue = hoverRating || rating;

  return (
    <div className="space-y-6">
      {/* Header + Segmented Section Switch */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C] text-balance">{t('helpReviewsTitle')}</h1>
          <p className="text-sm text-[#5A6275] mt-1">{t('helpReviewsSubtitle')}</p>
        </div>

        <div
          role="tablist"
          aria-label={t('helpReviewsTitle')}
          className="inline-flex items-center p-1 bg-white border border-[#E4DDD0] rounded-full self-start sm:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={section === 'reviews'}
            onClick={() => setSection('reviews')}
            className={`min-h-[40px] px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              section === 'reviews'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            <Star className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {t('sectionTabReviews')} ({reviews.length})
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'helpdesk'}
            onClick={() => setSection('helpdesk')}
            className={`min-h-[40px] px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              section === 'helpdesk'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            <LifeBuoy className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {t('sectionTabHelpDesk')}
              {openTicketsCount > 0 ? ` (${openTicketsCount})` : ''}
            </span>
          </button>
        </div>
      </div>

      {/* SECTION 1: FOOD REVIEWS */}
      {section === 'reviews' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Rating Summary + Write a Review Form */}
          <div className="lg:col-span-5 space-y-5">
            {/* Live Canteen Rating Overview */}
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-[#17378C]">{t('reviewsSummaryHeading')}</h2>
                  <p className="text-xs text-[#5A6275] mt-0.5 tabular-nums">
                    {ratingStats.count > 0
                      ? `${t('reviewsBasedOn')} ${ratingStats.count} ${
                          ratingStats.count === 1
                            ? t('reviewsCountSingle')
                            : t('reviewsCountPlural')
                        }`
                      : t('reviewsNoRatingsYet')}
                  </p>
                </div>
                {ratingStats.count > 0 && (
                  <div className="text-right shrink-0">
                    <p className="text-3xl font-bold text-[#17378C] leading-none tabular-nums">
                      {ratingStats.average.toFixed(1)}
                    </p>
                    <div
                      className="flex items-center justify-end gap-0.5 mt-1"
                      aria-label={`${ratingStats.average.toFixed(1)} / 5`}
                    >
                      {[1, 2, 3, 4, 5].map((star) => (
                        <Star
                          key={star}
                          className={`w-3.5 h-3.5 ${
                            star <= Math.round(ratingStats.average)
                              ? 'text-[#E5A11E] fill-[#E5A11E]'
                              : 'text-[#D8CFC0]'
                          }`}
                          aria-hidden="true"
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {ratingStats.count > 0 && (
                <div className="border-t border-[#E4DDD0] pt-3.5 space-y-2">
                  {[5, 4, 3, 2, 1].map((star) => {
                    const count = ratingStats.counts[star - 1];
                    const pct = ratingStats.count > 0 ? Math.round((count / ratingStats.count) * 100) : 0;
                    return (
                      <div key={star} className="flex items-center gap-2.5 text-xs">
                        <span className="w-8 font-semibold text-[#1B243B] tabular-nums shrink-0">
                          {star}★
                        </span>
                        <div className="flex-1 h-2 bg-[#FAF7F0] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#E5A11E] rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="w-8 text-right text-[#5A6275] tabular-nums shrink-0">
                          {count}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Write a Review Form */}
            <form
              onSubmit={(e) => void handleReviewSubmit(e)}
              className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
            >
              <div>
                <h2 className="text-base font-bold text-[#17378C]">{t('writeReviewTitle')}</h2>
                <p className="text-xs text-[#5A6275] mt-1 leading-relaxed">{t('writeReviewHelper')}</p>
              </div>

              {/* Interactive Star Selector */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs font-bold text-[#1B243B]">{t('reviewRatingLabel')}</span>
                  <span className="text-xs font-semibold text-[#17378C] tabular-nums">
                    {activeStarValue} / 5 · {getRatingWord(activeStarValue)}
                  </span>
                </div>
                <div
                  className="flex items-center gap-1"
                  onMouseLeave={() => setHoverRating(0)}
                  role="radiogroup"
                  aria-label={t('reviewRatingLabel')}
                >
                  {[1, 2, 3, 4, 5].map((star) => {
                    const filled = star <= activeStarValue;
                    return (
                      <button
                        key={star}
                        type="button"
                        role="radio"
                        aria-checked={rating === star}
                        aria-label={`${star} / 5 ${getRatingWord(star)}`}
                        onMouseEnter={() => setHoverRating(star)}
                        onClick={() => setRating(star)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[#FAF7F0] transition-colors cursor-pointer"
                      >
                        <Star
                          className={`w-7 h-7 transition-transform ${
                            filled
                              ? 'text-[#E5A11E] fill-[#E5A11E] scale-105'
                              : 'text-[#D0C7B8]'
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dish & Order selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="review-dish-select"
                    className="block text-xs font-bold text-[#1B243B] mb-1"
                  >
                    {t('reviewDishLabel')}
                  </label>
                  <select
                    id="review-dish-select"
                    value={selectedDishId}
                    onChange={(e) => setSelectedDishId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                  >
                    <option value="">{t('reviewDishOverall')}</option>
                    {menuItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {language === 'hi' ? item.name_hi : item.name_en} (₹{item.price})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="review-order-select"
                    className="block text-xs font-bold text-[#1B243B] mb-1"
                  >
                    {t('reviewOrderLabel')}
                  </label>
                  <select
                    id="review-order-select"
                    value={reviewOrderNumber}
                    onChange={(e) => setReviewOrderNumber(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C] tabular-nums"
                  >
                    <option value="">{t('reviewOrderNone')}</option>
                    {orders.slice(0, 20).map((order) => (
                      <option key={order.id} value={order.order_number}>
                        #{order.order_number} · ₹{order.total_amount}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Feedback Textarea */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="review-comment" className="text-xs font-bold text-[#1B243B]">
                    {t('reviewCommentLabel')}
                  </label>
                  <span className="text-[11px] text-[#5A6275] tabular-nums">
                    {reviewComment.length}/600
                  </span>
                </div>
                <textarea
                  id="review-comment"
                  rows={4}
                  required
                  minLength={5}
                  maxLength={600}
                  value={reviewComment}
                  onChange={(e) => {
                    setReviewComment(e.target.value);
                    if (reviewSuccess) setReviewSuccess(false);
                  }}
                  placeholder={t('reviewCommentPlaceholder')}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#5A6275]/65 focus:outline-none focus:bg-white focus:border-[#17378C] resize-y"
                />
              </div>

              {reviewFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 text-xs font-medium text-[#C03B2B] bg-[#FDECEC] border border-[#C03B2B]/30 rounded-xl px-3 py-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{reviewFormError}</span>
                </div>
              )}

              {reviewSuccess && (
                <div
                  role="status"
                  className="flex items-start gap-2 text-xs font-semibold text-[#1B6B4A] bg-[#DCF0E6] border border-[#1B6B4A]/30 rounded-xl px-3 py-2.5"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{t('reviewSubmittedNotice')}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmittingReview}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>{isSubmittingReview ? t('submittingReview') : t('submitReviewButton')}</span>
              </button>
            </form>
          </div>

          {/* Right Column: Live Student Reviews Feed */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <h2 className="text-base font-bold text-[#17378C]">{t('reviewsFeedHeading')}</h2>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', t('reviewsFilterAll')],
                    ['mine', t('reviewsFilterMine')],
                    ['5', t('reviewsFilter5Star')],
                    ['4', t('reviewsFilter4Star')],
                    ['low', t('reviewsFilterLow')],
                  ] as Array<[ReviewFilter, string]>
                ).map(([key, label]) => {
                  const active = reviewFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setReviewFilter(key)}
                      className={`min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#17378C] text-white'
                          : 'bg-white border border-[#E4DDD0] text-[#5A6275] hover:text-[#17378C]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {reviewsError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#FDECEC] text-sm text-[#C03B2B]"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{reviewsError}</span>
              </div>
            )}

            {isReviewsLoading && reviews.length === 0 ? (
              <div className="space-y-3">
                <div className="h-32 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
                <div className="h-32 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
              </div>
            ) : filteredReviews.length === 0 ? (
              <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
                {reviews.length === 0 ? t('reviewsNoRatingsYet') : t('reviewsEmptyFiltered')}
              </div>
            ) : (
              <div className="space-y-3.5">
                {filteredReviews.map((review) => {
                  const isOwn = review.user_id === currentUserUid;
                  const dishLabel = review.dish_id
                    ? language === 'hi'
                      ? review.dish_name_hi || review.dish_name_en
                      : review.dish_name_en || review.dish_name_hi
                    : t('reviewDishOverall');
                  const isConfirmingDel = confirmDeleteId === review.id;
                  const isDeleting = deletingReviewId === review.id;

                  return (
                    <article
                      key={review.id}
                      className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                            <span className="font-bold text-[#1B243B]">{review.student_name}</span>
                            <span aria-hidden="true" className="text-[#5A6275]">
                              ·
                            </span>
                            <span className="font-semibold text-[#17378C]">{dishLabel}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5A6275] mt-0.5 tabular-nums">
                            <span>{formatDate(review.created_at, language)}</span>
                            {review.order_number && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#1B6B4A] font-medium">
                                  {t('reviewVerifiedOrderLabel')}
                                  {review.order_number}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0" aria-label={`${review.rating} / 5`}>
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

                      {review.staff_reply && (
                        <div className="border-t border-[#E4DDD0] pt-3 space-y-1">
                          <p className="text-xs font-bold text-[#17378C]">
                            {t('reviewCanteenReplyLabel')}
                            {review.replied_by ? ` · ${review.replied_by}` : ''}
                          </p>
                          <p className="text-xs text-[#5A6275] leading-relaxed whitespace-pre-wrap">
                            {review.staff_reply}
                          </p>
                        </div>
                      )}

                      {isOwn && (
                        <div className="border-t border-[#E4DDD0] pt-2.5 flex items-center justify-end gap-2">
                          {isConfirmingDel ? (
                            <>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDeleteOwnReview(review.id)}
                                className="min-h-[36px] px-3.5 py-1 rounded-full bg-[#C03B2B] hover:bg-[#A33022] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                              >
                                {t('reviewConfirmDeleteButton')}
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteId(null)}
                                className="min-h-[36px] px-3.5 py-1 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] text-[#1B243B] text-xs font-semibold cursor-pointer"
                              >
                                {t('reviewCancelDeleteButton')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(review.id)}
                              className="min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold text-[#C03B2B] hover:bg-[#FDECEC] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('reviewDeleteButton')}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: HELP DESK */}
      {section === 'helpdesk' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Raise a Support Ticket + Quick FAQs */}
          <div className="lg:col-span-5 space-y-5">
            <form
              onSubmit={(e) => void handleTicketSubmit(e)}
              className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
            >
              <div>
                <h2 className="text-base font-bold text-[#17378C]">{t('helpDeskFormTitle')}</h2>
                <p className="text-xs text-[#5A6275] mt-1 leading-relaxed">
                  {t('helpDeskFormHelper')}
                </p>
              </div>

              {/* Category selector */}
              <div>
                <label
                  htmlFor="ticket-category-select"
                  className="block text-xs font-bold text-[#1B243B] mb-1"
                >
                  {t('ticketCategoryLabel')}
                </label>
                <select
                  id="ticket-category-select"
                  value={ticketCategory}
                  onChange={(e) => setTicketCategory(e.target.value as SupportTicketCategory)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                >
                  {TICKET_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {getCategoryLabel(cat)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Related Order selector */}
              <div>
                <label
                  htmlFor="ticket-order-select"
                  className="block text-xs font-bold text-[#1B243B] mb-1"
                >
                  {t('ticketOrderLabel')}
                </label>
                <select
                  id="ticket-order-select"
                  value={ticketOrderNumber}
                  onChange={(e) => setTicketOrderNumber(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C] tabular-nums"
                >
                  <option value="">{t('ticketOrderNone')}</option>
                  {orders.slice(0, 20).map((order) => (
                    <option key={order.id} value={order.order_number}>
                      #{order.order_number} · ₹{order.total_amount}
                    </option>
                  ))}
                </select>
              </div>

              {/* Subject */}
              <div>
                <label
                  htmlFor="ticket-subject"
                  className="block text-xs font-bold text-[#1B243B] mb-1"
                >
                  {t('ticketSubjectLabel')}
                </label>
                <input
                  id="ticket-subject"
                  type="text"
                  required
                  minLength={3}
                  maxLength={120}
                  value={ticketSubject}
                  onChange={(e) => {
                    setTicketSubject(e.target.value);
                    if (ticketSuccessCode) setTicketSuccessCode(null);
                  }}
                  placeholder={t('ticketSubjectPlaceholder')}
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/65 focus:outline-none focus:bg-white focus:border-[#17378C]"
                />
              </div>

              {/* Message */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="ticket-message" className="text-xs font-bold text-[#1B243B]">
                    {t('ticketMessageLabel')}
                  </label>
                  <span className="text-[11px] text-[#5A6275] tabular-nums">
                    {ticketMessage.length}/1000
                  </span>
                </div>
                <textarea
                  id="ticket-message"
                  rows={4}
                  required
                  minLength={10}
                  maxLength={1000}
                  value={ticketMessage}
                  onChange={(e) => {
                    setTicketMessage(e.target.value);
                    if (ticketSuccessCode) setTicketSuccessCode(null);
                  }}
                  placeholder={t('ticketMessagePlaceholder')}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#5A6275]/65 focus:outline-none focus:bg-white focus:border-[#17378C] resize-y"
                />
              </div>

              {ticketFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 text-xs font-medium text-[#C03B2B] bg-[#FDECEC] border border-[#C03B2B]/30 rounded-xl px-3 py-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{ticketFormError}</span>
                </div>
              )}

              {ticketSuccessCode && (
                <div
                  role="status"
                  className="flex items-start gap-2 text-xs font-semibold text-[#1B6B4A] bg-[#DCF0E6] border border-[#1B6B4A]/30 rounded-xl px-3 py-2.5 tabular-nums"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    {t('ticketSubmittedNotice')}
                    {ticketSuccessCode}
                  </span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmittingTicket}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <MessageSquare className="w-4 h-4" aria-hidden="true" />
                <span>{isSubmittingTicket ? t('submittingTicket') : t('submitTicketButton')}</span>
              </button>

              {supportEmail && (
                <p className="text-xs text-[#5A6275] pt-1 flex items-center gap-1.5 break-all">
                  <Mail className="w-3.5 h-3.5 text-[#17378C] shrink-0" aria-hidden="true" />
                  <span>
                    {t('ticketSupportEmailPrefix')}{' '}
                    <span className="font-semibold text-[#17378C]">{supportEmail}</span>
                  </span>
                </p>
              )}
            </form>

            {/* Quick FAQ Accordion */}
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-3">
              <h2 className="text-base font-bold text-[#17378C]">{t('faqHeading')}</h2>
              <div className="divide-y divide-[#E4DDD0]">
                {faqs.map((faq, idx) => {
                  const isOpen = openFaqIdx === idx;
                  return (
                    <div key={faq.q} className="py-2 first:pt-0 last:pb-0">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                        className="w-full min-h-[44px] py-1.5 flex items-center justify-between gap-3 text-left text-sm font-semibold text-[#1B243B] hover:text-[#17378C] cursor-pointer"
                      >
                        <span>{faq.q}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-[#5A6275] shrink-0 transition-transform ${
                            isOpen ? 'rotate-180 text-[#17378C]' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                      {isOpen && (
                        <p className="text-xs text-[#5A6275] leading-relaxed pb-2">{faq.a}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Right Column: Student's Live Support Tickets */}
          <div className="lg:col-span-7 space-y-4">
            <h2 className="text-base font-bold text-[#17378C]">{t('myTicketsHeading')}</h2>

            {ticketsError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#FDECEC] text-sm text-[#C03B2B]"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{ticketsError}</span>
              </div>
            )}

            {isTicketsLoading && tickets.length === 0 ? (
              <div className="space-y-3">
                <div className="h-32 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
                <div className="h-32 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
              </div>
            ) : tickets.length === 0 ? (
              <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
                {t('myTicketsEmpty')}
              </div>
            ) : (
              <div className="space-y-3.5">
                {tickets.map((ticket) => {
                  const isResolving = resolvingTicketId === ticket.id;
                  return (
                    <article
                      key={ticket.id}
                      className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5A6275] tabular-nums">
                            <span className="font-bold text-[#17378C]">#{ticket.ticket_number}</span>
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
                          <h3 className="text-sm font-bold text-[#1B243B] mt-1">
                            {ticket.subject}
                          </h3>
                        </div>

                        <span
                          className={`text-xs font-bold shrink-0 ${getTicketStatusClass(ticket.status)}`}
                        >
                          {getTicketStatusLabel(ticket.status)}
                        </span>
                      </div>

                      <p className="text-sm text-[#1B243B] leading-relaxed whitespace-pre-wrap">
                        {ticket.message}
                      </p>

                      {ticket.staff_reply && (
                        <div className="border-t border-[#E4DDD0] pt-3 space-y-1">
                          <p className="text-xs font-bold text-[#1B6B4A]">
                            {t('reviewCanteenReplyLabel')}
                            {ticket.replied_by ? ` · ${ticket.replied_by}` : ''}
                          </p>
                          <p className="text-xs text-[#1B243B] leading-relaxed whitespace-pre-wrap">
                            {ticket.staff_reply}
                          </p>
                        </div>
                      )}

                      {ticket.status !== 'resolved' && (
                        <div className="border-t border-[#E4DDD0] pt-3 flex items-center justify-end">
                          <button
                            type="button"
                            disabled={isResolving}
                            onClick={() => void handleResolveOwnTicket(ticket.id)}
                            className="min-h-[38px] px-4 py-1.5 rounded-full border border-[#1B6B4A]/40 bg-white hover:bg-[#DCF0E6]/60 disabled:opacity-60 text-[#1B6B4A] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {isResolving ? t('ticketResolving') : t('ticketMarkResolvedButton')}
                            </span>
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
