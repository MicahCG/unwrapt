import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Send, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { TheaAvatar } from '@/components/unwrapt2/TheaAvatar';
import { TheaCharacter } from '@/components/unwrapt2/TheaCharacter';
import { U } from '@/components/unwrapt2/theme';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ChatUiModules,
  ProductCards,
  type ShipTo,
  ReviewCard,
  type ChatProduct,
  type ChatUiFocus,
  type ChatUiModule,
  type GiftReview,
  type GiftStage,
  type ReviewAddress,
  type ReviewState,
} from '@/components/dashboard/TheaChatCards';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  buildBriefingMessage,
  addressChipForm,
  briefingQuickChips,
  buildDashboardBriefing,
  priorityPaymentItems,
  type BriefingItem,
} from '@/lib/dashboardBriefing';
import { getRecipientStatus, giftStage, hasRecipientAddress, isSettledGiftStatus, isWalletGift, type GiftRecord, type RecipientRecord } from '@/lib/giftStatus';
import { VoiceDictateButton } from '@/components/dashboard/VoiceDictateButton';
import { useSpeechDictation } from '@/hooks/useSpeechDictation';
import { resumeGiftPayment } from '@/lib/giftPayment';
import { calculateGiftCost, getAvailableBalance, getGiftReservedAmount, holdGiftFunds, notifyWalletChanged, startGiftTopUp, takePendingWalletHold } from '@/lib/wallet';
import { externalStoreUrl, WALLET_CHECKOUT_ENABLED } from '@/lib/middlewareLaunch';
import { formatGiftTimingLine, giftOrderTiming } from '@/lib/giftTiming';
import {
  WalletHoldSuccessModal,
  type WalletHoldSuccess,
} from '@/components/wallet/WalletHoldSuccessModal';
import { trackProductEvent } from '@/lib/productAnalytics';
import { useTheaReaction } from '@/hooks/useTheaReaction';
import { chatSuggestions } from '@/lib/chatSuggestions';
import { importNewPeople, importRemainingCalendarPeople, useCalendarConnected } from '@/hooks/useCalendarConnection';
import { clearOnboardingFoundPeople, loadOnboardingFoundPeople } from '@/lib/onboardingFoundPeople';
import CalendarSyncButton from '@/components/CalendarSyncButton';
import { cleanTheaText, hideProductIds, renderTheaText } from '@/lib/theaText';
import { theaChatPose } from '@/lib/theaState';
import {
  ensureAddressFormUi,
  ensureCalendarConnectUi,
  ensureRecipientStatusUi,
  ensureWalletTopUpUi,
  looksLikePaymentIntent,
} from '@/lib/theaChatUi';
import type { TheaPose, TheaReaction } from '@/components/unwrapt2/TheaFigure';
import {
  buildGiftResumeMessage,
  consumePendingGiftResume,
  type PendingGiftResume,
} from '@/lib/postSubscribeResume';

/** Live identity state Thea reports so the dashboard can share one header row with the account pill. */
export type TheaHeaderChrome = {
  pose: TheaPose | TheaReaction;
  lively: boolean;
  status: string;
};

const THEA_REACTIONS = new Set<string>(['thumbsup', 'sparkle', 'clap', 'toss', 'magnify', 'laugh', 'upset']);

function splitChromePose(pose: TheaPose | TheaReaction): { pose: TheaPose; reaction: TheaReaction | null } {
  if (THEA_REACTIONS.has(pose)) return { pose: 'basic', reaction: pose as TheaReaction };
  return { pose: pose as TheaPose, reaction: null };
}

/**
 * Freestanding Thea (ChatGPT Athena-style) with a frosted “Thea” name pill under her.
 * Tap opens a frosted presence modal with her full animation.
 */
export type UpcomingEventPreview = {
  id: string;
  recipient: string;
  status: string;
  when: string;
  /** Funds are reserved, or the gift is already ordered, shipped, or delivered. */
  handled: boolean;
};

export const TheaIdentityChip: React.FC<{
  chrome: TheaHeaderChrome;
  className?: string;
  upcoming?: UpcomingEventPreview[];
  onSeeCalendar?: () => void;
}> = ({
  chrome,
  className = '',
  upcoming = [],
  onSeeCalendar,
}) => {
  const [open, setOpen] = useState(false);
  const { pose, reaction } = splitChromePose(chrome.pose);

  return (
    <>
      <button
        type="button"
        className={`u-thea-presence-orb u-press${chrome.lively ? ' u-thea-presence-orb--lively' : ''}${className ? ` ${className}` : ''}`}
        aria-label="Thea, your gifting agent. Open to see her."
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <TheaCharacter
          size="chip"
          pose={pose}
          reaction={reaction}
          speaking={false}
          className="u-thea-character--orb-inline"
        />
        <span className="u-thea-name-pill" aria-hidden="true">
          Thea
        </span>
        <span className="sr-only" aria-live="polite">
          {chrome.status}
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="u-thea-presence-modal max-h-[min(88dvh,640px)] max-w-[min(400px,calc(100vw-1.5rem))] gap-0 overflow-y-auto rounded-[28px] border p-0 shadow-[0_24px_60px_rgba(42,37,32,0.18)] sm:rounded-[28px]">
          <DialogClose
            className="absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-full border opacity-100"
            style={{ background: 'rgba(250,246,238,0.85)', borderColor: 'rgba(42,37,32,0.1)', color: U.ink }}
          >
            <X className="h-4 w-4" />
            <span className="sr-only">Close</span>
          </DialogClose>
          <div className="flex flex-col items-center px-5 pb-6 pt-8">
            <TheaCharacter
              size="large"
              pose={pose}
              reaction={reaction}
              speaking
              bubble={chrome.lively ? undefined : 'Here when you need me'}
              className="u-thea-character--presence"
            />
            <DialogTitle className="mt-1 font-display text-[28px] font-normal leading-tight" style={{ color: U.ink }}>
              Thea
            </DialogTitle>
            <DialogDescription
              className="mt-1 text-[11px] font-semibold uppercase tracking-[0.16em]"
              style={{ color: U.accent }}
            >
              Your gifting agent
            </DialogDescription>
            <p className="mt-2 text-center text-[13px] leading-5" style={{ color: U.textSecondary }}>
              {chrome.status}
            </p>
            <section className="mt-5 w-full text-left" aria-labelledby="upcoming-events-heading">
              <h3
                id="upcoming-events-heading"
                className="text-[10px] font-semibold uppercase tracking-[0.16em]"
                style={{ color: U.muted }}
              >
                Upcoming events
              </h3>
              {upcoming.length === 0 ? (
                <p className="mt-2 text-[13px] leading-5" style={{ color: U.textSecondary }}>
                  Nothing coming up yet.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {upcoming.slice(0, 3).map((event) => (
                    <li
                      key={event.id}
                      className="flex items-center justify-between gap-3 rounded-[14px] border px-3 py-2"
                      style={{
                        background: event.handled ? U.sageSoft : U.surface,
                        borderColor: event.handled ? 'rgba(110,123,91,0.35)' : 'rgba(182,91,60,0.28)',
                      }}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-medium" style={{ color: U.ink }}>
                          {event.recipient}
                        </span>
                        <span className="block truncate text-[12px]" style={{ color: U.muted }}>
                          {event.when}
                        </span>
                      </span>
                      <span
                        className="shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold"
                        style={{
                          background: event.handled ? '#E3E8DA' : '#F7E4DA',
                          color: event.handled ? '#4F5C3F' : '#87432E',
                        }}
                      >
                        {event.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onSeeCalendar?.();
                }}
                className="u-press mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-full text-[13px] font-semibold"
                style={{ background: U.ink, color: U.buttonText }}
              >
                <CalendarDays className="h-4 w-4" aria-hidden="true" />
                See the calendar
              </button>
            </section>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

/** Per user+gift: unpaid return nudge already shown this browser session. */
const UNPAID_NUDGE_KEY = 'unwrapt_unpaid_nudge';

type WriteResult = {
  tool: string;
  ok: boolean;
  recordId?: string;
  error?: string;
  saved?: { recipientName?: string; gift_type?: string; price?: number; occasion_date?: string; image?: string | null };
};

type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  products?: ChatProduct[];
  /** Who the gifts are for (from the server), so cards can show real shipping & tax. */
  activeRecipient?: { id: string; name: string } | null;
  review?: GiftReview | null;
  /** Interactive modules from present_ui (calendar connect, add/edit recipient). */
  ui?: ChatUiModule[];
  /** A write Thea attempted this turn that did not save. */
  unsaved?: boolean;
  /** A user message that never reached Thea. */
  failed?: boolean;
};

type HistoryState = 'loading' | 'ready' | 'error';
type WalletTopUpModule = Extract<ChatUiModule, { module: 'wallet_topup' }>;

const money = (amount: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
/** A top-up's deposit lands by Stripe webhook, so holding right after the redirect may need a few tries. */
const HOLD_RETRY_MS = 2500;
const HOLD_ATTEMPTS = 5;
/** Per user and device: when the calendar was last checked for people who aren't saved yet. */
const CALENDAR_SYNC_KEY = 'unwrapt_calendar_synced_at';
/** Re-check the calendar this often, so birthdays added later still reach Thea. */
const CALENDAR_SYNC_EVERY_MS = 6 * 60 * 60 * 1000;

const TYPEWRITER_BASE_MS = 28;
const TYPEWRITER_MAX_DURATION_MS = 4000;
const MAX_SENT_MESSAGES = 40;
const SUCCESS_POSE_MS = 3500;

const reviewKey = (review: GiftReview) => `${review.recipientId}:${review.productId}:${review.occasionDate}`;

const TypewriterText: React.FC<{ text: string }> = ({ text }) => {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!text) {
      setShown(0);
      return;
    }
    setShown(0);
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout>;
    const stepChars = Math.max(1, Math.ceil((text.length * TYPEWRITER_BASE_MS) / TYPEWRITER_MAX_DURATION_MS));
    let index = 0;
    const tick = () => {
      if (cancelled) return;
      index = Math.min(text.length, index + stepChars);
      setShown(index);
      if (index >= text.length) return;
      timeoutId = setTimeout(tick, TYPEWRITER_BASE_MS);
    };
    timeoutId = setTimeout(tick, TYPEWRITER_BASE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [text]);

  return (
    <span>
      {renderTheaText(text.slice(0, shown))}
      {shown < text.length ? <span style={{ opacity: 0.35 }}>|</span> : null}
    </span>
  );
};

interface TheaHomeTabProps {
  displayName: string;
  recipients: RecipientRecord[];
  autopilotThreshold?: number;
  onOpenRecipient: (recipientId: string, intent?: BriefingItem['action']) => void;
  onAddRecipient: (prefillName?: string) => void;
  onEditRecipient: (recipientId: string, focus?: ChatUiFocus) => void;
  onSwitchToManual: () => void;
  /** A message another screen asks Thea to handle (e.g. a gift chosen in the catalog). */
  queuedMessage?: { id: number; text: string } | null;
  /** False until the recipients query has loaded, so the greeting isn't written for an empty list. */
  recipientsLoaded?: boolean;
  /** Lets the dashboard hide the Thea/Manual tab bar and pin to the visual viewport while typing. */
  onComposerFocusChange?: (focused: boolean) => void;
  /** Hide the freestanding Thea orb while the keyboard chrome is pinned. */
  hidePresenceOrb?: boolean;
}

const STATUS_LINE: Partial<Record<TheaPose, string>> = {
  thinking: 'Working on it…',
  gift: 'Gift scheduled',
  oops: 'Something didn’t go through',
  listening: 'Listening…',
};

const TheaHomeTab: React.FC<TheaHomeTabProps> = ({
  displayName,
  recipients,
  autopilotThreshold,
  onOpenRecipient,
  onAddRecipient,
  onEditRecipient,
  onSwitchToManual,
  queuedMessage,
  recipientsLoaded = true,
  onComposerFocusChange,
  hidePresenceOrb = false,
}) => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const briefing = useMemo(() => buildDashboardBriefing(recipients, autopilotThreshold), [recipients, autopilotThreshold]);
  const seed = useMemo(() => buildBriefingMessage(displayName, briefing), [displayName, briefing]);
  const chips = useMemo(() => briefingQuickChips(briefing), [briefing]);
  const paymentPriority = useMemo(() => priorityPaymentItems(briefing), [briefing]);
  const { data: calendarConnected = true, isSuccess: calendarChecked } = useCalendarConnected();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [history, setHistory] = useState<HistoryState>('loading');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [reviewStates, setReviewStates] = useState<Record<string, ReviewState>>({});
  const [celebrating, setCelebrating] = useState(false);
  const [holdSuccess, setHoldSuccess] = useState<WalletHoldSuccess | null>(null);
  const { reaction, reactTo } = useTheaReaction();
  const seeded = useRef(false);
  const giftResumeApplied = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const chatContentRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** Stay glued to the newest message unless the user scrolls up to read history. */
  const stickToBottomRef = useRef(true);
  const celebrateTimer = useRef<number>();
  const blurTimer = useRef<number>();
  const [listPadBottom, setListPadBottom] = useState(20);

  const setFocused = useCallback((focused: boolean) => {
    setComposerFocused(focused);
    onComposerFocusChange?.(focused);
  }, [onComposerFocusChange]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => () => {
    window.clearTimeout(blurTimer.current);
    onComposerFocusChange?.(false);
  }, [onComposerFocusChange]);

  // Track near-bottom; re-pin when content grows (typewriter) or the list shrinks (keyboard).
  useEffect(() => {
    const scrollEl = scrollRef.current;
    const contentEl = chatContentRef.current;
    if (!scrollEl || !contentEl) return;

    const NEAR_BOTTOM_PX = 80;
    // Only a finger, wheel, or scrollbar drag may unstick. The keyboard opening shrinks the
    // list and fires scroll events too, and those used to unpin it mid-animation.
    let userScrolling = false;
    let wheelTimer: number | undefined;
    const startUserScroll = () => { userScrolling = true; };
    const endUserScroll = () => { userScrolling = false; };
    const onWheel = () => {
      userScrolling = true;
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(endUserScroll, 200);
    };
    const handleScroll = () => {
      const nearBottom = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < NEAR_BOTTOM_PX;
      if (nearBottom) stickToBottomRef.current = true;
      else if (userScrolling) stickToBottomRef.current = false;
    };
    scrollEl.addEventListener('scroll', handleScroll, { passive: true });
    scrollEl.addEventListener('touchstart', startUserScroll, { passive: true });
    scrollEl.addEventListener('pointerdown', startUserScroll, { passive: true });
    scrollEl.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchend', endUserScroll, { passive: true });
    window.addEventListener('touchcancel', endUserScroll, { passive: true });
    window.addEventListener('pointerup', endUserScroll, { passive: true });

    const pinIfSticky = () => {
      if (stickToBottomRef.current) scrollEl.scrollTop = scrollEl.scrollHeight;
    };
    const observer = new ResizeObserver(pinIfSticky);
    observer.observe(contentEl);
    observer.observe(scrollEl);

    return () => {
      window.clearTimeout(wheelTimer);
      scrollEl.removeEventListener('scroll', handleScroll);
      scrollEl.removeEventListener('touchstart', startUserScroll);
      scrollEl.removeEventListener('pointerdown', startUserScroll);
      scrollEl.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchend', endUserScroll);
      window.removeEventListener('touchcancel', endUserScroll);
      window.removeEventListener('pointerup', endUserScroll);
      observer.disconnect();
    };
  }, []);

  // Clearance under the last bubble so it doesn't sit flush against the composer rim.
  // Composer is a flex sibling (not an overlay); pad is breathing room, not a keyboard spacer —
  // visualViewport pinning in Dashboard already shrinks the shell above the keyboard.
  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    const syncPad = () => {
      const next = Math.max(28, Math.round(composer.getBoundingClientRect().height * 0.45));
      setListPadBottom(next);
    };
    syncPad();
    const ro = new ResizeObserver(syncPad);
    ro.observe(composer);
    return () => ro.disconnect();
  }, []);

  // Grow the composer with its text so long messages stay readable; CSS max-height caps it and scrolls past that.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  // Composer focus / keyboard open: always jump to the latest message. A layout effect
  // (not a plain effect) so the first pin lands before paint, ahead of iOS's own
  // scroll-focused-input-into-view — otherwise that fires first and the list visibly
  // jumps/blanks for a frame while our pin catches up.
  useLayoutEffect(() => {
    if (!composerFocused) return;
    stickToBottomRef.current = true;
    const pin = () => {
      if (stickToBottomRef.current) scrollToBottom('auto');
    };
    pin();
    const raf = requestAnimationFrame(pin);
    // iOS keyboard + chrome collapse settle over a couple frames.
    const t1 = window.setTimeout(pin, 50);
    const t2 = window.setTimeout(pin, 280);
    const t3 = window.setTimeout(pin, 600);

    const vv = window.visualViewport;
    const onViewport = () => pin();
    vv?.addEventListener('resize', onViewport);
    vv?.addEventListener('scroll', onViewport);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      vv?.removeEventListener('resize', onViewport);
      vv?.removeEventListener('scroll', onViewport);
    };
  }, [composerFocused, scrollToBottom]);

  const giftResumeMessage = (resume: PendingGiftResume): ChatMessage => ({
    role: 'assistant',
    content: buildGiftResumeMessage(resume),
    products: resume.products,
  });

  // Resume the saved conversation for this account; a new one starts from the briefing.
  const loadHistory = useCallback(async () => {
    setHistory('loading');
    try {
      const { data, error } = await supabase.functions.invoke('thea-chat', { body: { action: 'history', mode: 'dashboard' } });
      if (error || !data?.success) throw error || new Error(data?.error || 'History unavailable');
      const restored = ((data.messages || []) as Pick<ChatMessage, 'role' | 'content' | 'products' | 'review' | 'activeRecipient'>[])
        .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map((m): ChatMessage => ({
          role: m.role,
          content: m.role === 'assistant' ? cleanTheaText(m.content) : m.content,
          // Cards the server saved with the turn, so a reload/other device shows the same chat.
          ...(m.products?.length ? { products: m.products } : {}),
          ...(m.review ? { review: m.review } : {}),
          ...(m.activeRecipient ? { activeRecipient: m.activeRecipient } : {}),
        }));
      setMessages((current) => (current.some((m) => m.role === 'user') ? current : restored));
      setHistory('ready');
    } catch (err) {
      console.error('Thea history failed to load', err);
      setHistory('error');
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Prefer pre-subscribe gift options over the generic status briefing after VIP checkout.
  useEffect(() => {
    if (history === 'loading' || !recipientsLoaded || giftResumeApplied.current) return;

    const wantsResume =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('resume') === 'gifts';

    const pending = consumePendingGiftResume();
    if (!pending?.products?.length) {
      // Still clear the resume query so a later briefing seed can run normally.
      if (wantsResume) {
        const url = new URL(window.location.href);
        url.searchParams.delete('resume');
        window.history.replaceState({}, '', url.pathname + url.search);
      }
      return;
    }

    giftResumeApplied.current = true;
    seeded.current = true;
    setMessages((current) => {
      const alreadyHasProducts = current.some((m) => (m.products?.length || 0) > 0);
      if (alreadyHasProducts) return current;
      // Drop a lone status briefing so the gift reveal is the first thing they see.
      const withoutBriefing =
        current.length === 1 && current[0].role === 'assistant' && !current[0].products
          ? []
          : current;
      return [...withoutBriefing, giftResumeMessage(pending)];
    });
    void trackProductEvent('dashboard_thea_gift_resume_shown', {
      recipient: pending.recipientName,
      product_count: pending.products.length,
      from_query: wantsResume,
    });
    if (wantsResume) {
      const url = new URL(window.location.href);
      url.searchParams.delete('resume');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  }, [history, recipientsLoaded, messages.length]);

  // With no saved conversation (and no gift resume), open with the briefing once.
  // Adding or editing a person later must not replay the greeting.
  useEffect(() => {
    if (history === 'loading' || !recipientsLoaded || seeded.current) return;
    seeded.current = true;
    if (messages.length) return;
    setMessages([{ role: 'assistant', content: seed }]);
    void trackProductEvent('dashboard_thea_briefing_shown', {
      upcoming: briefing.upcoming.length,
      needs_info: briefing.needsInfo.length,
      in_motion: briefing.inMotion.length,
      recent: briefing.recentlyDelivered.length,
    });
  }, [history, recipientsLoaded, seed, briefing, messages.length]);

  const showHoldSuccess = useCallback((detail: WalletHoldSuccess) => {
    setHoldSuccess(detail);
    const first = detail.recipientName.split(' ')[0] || detail.recipientName;
    const timingLine = detail.timing ? ` ${formatGiftTimingLine(detail.timing)}` : '';
    const lead = detail.fromTopUp === false ? 'Funds held.' : 'Funds added.';
    stickToBottomRef.current = true;
    setMessages((current) => [...current, {
      role: 'assistant',
      content: `${lead} ${money(detail.amount)} is set aside for ${first}'s ${detail.giftTitle}.${timingLine}`,
    }]);
    void trackProductEvent('dashboard_thea_wallet_hold_success_modal', {
      amount: detail.amount,
      gift: detail.giftTitle,
    });
  }, []);

  // Back from a wallet top-up started in chat: hold the funds for the gift it was for, then celebrate.
  // Runs after the greeting seed and only appends, so neither replaces the other.
  const walletHoldApplied = useRef(false);
  useEffect(() => {
    if (history === 'loading' || !recipientsLoaded || !seeded.current || walletHoldApplied.current) return;
    walletHoldApplied.current = true;
    // PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
    if (!WALLET_CHECKOUT_ENABLED) {
      takePendingWalletHold();
      return;
    }
    const pending = takePendingWalletHold();
    if (!pending) return;
    const first = pending.recipientName.split(' ')[0] || pending.recipientName;
    void (async () => {
      for (let attempt = 1; attempt <= HOLD_ATTEMPTS; attempt += 1) {
        const hold = await holdGiftFunds(pending.scheduledGiftId).catch(() => null);
        if (hold?.held) {
          await queryClient.invalidateQueries({ queryKey: ['recipients'] });
          const gift = recipients.flatMap((r) => r.scheduled_gifts || []).find((g) => g.id === pending.scheduledGiftId);
          const occasionDate = pending.occasionDate || gift?.occasion_date || null;
          showHoldSuccess({
            amount: hold.amount,
            recipientName: pending.recipientName,
            giftTitle: pending.giftTitle,
            timing: occasionDate ? giftOrderTiming(occasionDate) : null,
            fromTopUp: true,
          });
          return;
        }
        if (hold && attempt === HOLD_ATTEMPTS) {
          const available = user?.id ? await getAvailableBalance(user.id) : 0;
          const reservedApplied = !hold.held ? (hold.reservedApplied || 0) : 0;
          setMessages((current) => [...current, {
            role: 'assistant',
            content: `Your wallet still doesn't cover ${first}'s gift. If you just added funds they may take a moment to land.`,
            ui: [{
              module: 'wallet_topup',
              scheduledGiftId: pending.scheduledGiftId,
              recipientName: pending.recipientName,
              giftTitle: pending.giftTitle,
              needed: hold.needed,
              available,
              reservedApplied: reservedApplied > 0.009 ? reservedApplied : undefined,
            }],
          }]);
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, HOLD_RETRY_MS));
      }
    })();
  }, [history, recipientsLoaded, queryClient, user?.id, recipients, showHoldSuccess]);

  // Onboarding focuses on a few people and saves only the one the user picked. Once they're
  // subscribed and in the chat, bring in everyone else it found (and anyone else on a connected
  // Google Calendar), then say so, so Thea isn't working from a partial list.
  const calendarImportStarted = useRef(false);
  useEffect(() => {
    if (history === 'loading' || !recipientsLoaded || !seeded.current || calendarImportStarted.current) return;
    if (!user?.id || !calendarChecked) return;
    const userId = user.id;
    const key = `${CALENDAR_SYNC_KEY}:${userId}`;
    let lastSync = 0;
    try {
      lastSync = Number(localStorage.getItem(key)) || 0;
    } catch {
      /* storage unavailable; imports skip people already saved, so running again is safe */
    }
    const found = loadOnboardingFoundPeople(userId);
    const importCalendar = calendarConnected && Date.now() - lastSync > CALENDAR_SYNC_EVERY_MS;
    if (!found?.people.length && !importCalendar) return;
    calendarImportStarted.current = true;
    void (async () => {
      let added = 0;
      try {
        if (found?.people.length) {
          added += (await importNewPeople(userId, found.people, found.sourceLabel)).length;
          clearOnboardingFoundPeople(userId);
        }
        if (importCalendar) {
          added += (await importRemainingCalendarPeople(userId)).length;
          try {
            localStorage.setItem(key, String(Date.now()));
          } catch {
            /* storage unavailable */
          }
        }
      } catch (err) {
        console.error('Importing the rest of the calendar failed', err);
      }
      if (!added) return;
      await queryClient.invalidateQueries({ queryKey: ['recipients'] });
      // The first import follows onboarding's few people; later checks only find newly added birthdays.
      const firstImport = Boolean(found?.people.length) || !lastSync;
      const people = added === 1 ? 'person' : 'people';
      const content = firstImport
        ? `I've imported the other ${added === 1 ? 'person' : `${added} people`} from ${found?.sourceLabel || 'your calendar'}, so I can remember their dates too. You can always see and reference them in your calendar. I'll keep my focus on dates in the next 30 days, and you can ask me about anyone further out. If someone's missing, just tell me and I'll add them.`
        : `I found ${added} new ${people} in your calendar and added them. You'll see them in your calendar, and I'll bring them up as their dates get close.`;
      setMessages((current) => [...current, { role: 'assistant', content }]);
      void trackProductEvent('dashboard_calendar_remaining_imported', { count: added });
    })();
  }, [history, recipientsLoaded, calendarChecked, calendarConnected, queryClient, user?.id]);

  // Return / session open: if a scheduled gift still needs payment, surface a priority
  // wallet_topup card immediately — don't wait for "did we pay for Ulan?".
  const unpaidNudgeStarted = useRef(false);
  useEffect(() => {
    // PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
    if (!WALLET_CHECKOUT_ENABLED) return;
    if (history === 'loading' || !recipientsLoaded || !seeded.current || unpaidNudgeStarted.current) return;
    if (!user?.id) return;

    const pick = paymentPriority.find((item) => {
      const gift = item.giftId ? recipients
        .flatMap((r) => r.scheduled_gifts || [])
        .find((g) => g.id === item.giftId) : undefined;
      return Boolean(gift?.id && isWalletGift(gift) && giftStage(gift) === 'scheduled');
    });
    if (!pick?.giftId) {
      // Nothing unpaid yet; allow a later recipients refresh to try again.
      return;
    }

    const gift = recipients.flatMap((r) => r.scheduled_gifts || []).find((g) => g.id === pick.giftId);
    if (!gift?.id) return;

    const storageKey = `${UNPAID_NUDGE_KEY}:${user.id}:${gift.id}`;
    try {
      if (sessionStorage.getItem(storageKey)) {
        unpaidNudgeStarted.current = true;
        return;
      }
    } catch {
      /* sessionStorage unavailable — still nudge once via the ref */
    }

    unpaidNudgeStarted.current = true;
    void (async () => {
      const first = pick.recipientName.split(' ')[0] || pick.recipientName;
      const giftTitle = gift.gift_type || gift.gift_description || 'their gift';
      const [available, reservedApplied] = await Promise.all([
        getAvailableBalance(user.id).catch(() => 0),
        getGiftReservedAmount(user.id, gift.id!).catch(() => 0),
      ]);
      stickToBottomRef.current = true;
      setMessages((current) => {
        if (current.some((m) => m.ui?.some((mod) => mod.module === 'wallet_topup' && mod.scheduledGiftId === gift.id))) {
          return current;
        }
        // This is a greeting, not an interruption: once the user is talking about something, stay out of it.
        if (current.some((m) => m.role === 'user')) return current;
        return [...current, {
          role: 'assistant',
          content: `${first}'s ${giftTitle} is scheduled but payment isn't finished yet. Add funds below and I'll hold them until I place the order.`,
          ui: [{
            module: 'wallet_topup',
            scheduledGiftId: gift.id!,
            recipientName: pick.recipientName,
            giftTitle,
            needed: calculateGiftCost(Number(gift.payment_amount ?? gift.estimated_cost) || 0),
            available,
            reservedApplied: reservedApplied > 0.009 ? reservedApplied : undefined,
          }],
        }];
      });
      try {
        sessionStorage.setItem(storageKey, '1');
      } catch {
        /* ignore */
      }
      void trackProductEvent('dashboard_thea_unpaid_nudge_shown', {
        gift_id: gift.id,
        recipient: pick.recipientName,
      });
    })();
  }, [history, recipientsLoaded, paymentPriority, recipients, user?.id]);

  // New turns / typing indicator: stay pinned only when already near the bottom (or forced by send/focus).
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    scrollToBottom('smooth');
  }, [messages, sending, scrollToBottom]);

  // A reply that ends in a Review card or gift cards is something to act on, so always bring it fully
  // into view (not just when the "near bottom" heuristic happens to hold). Re-pin a few times because
  // the card keeps growing as images load and the chip row below it appears/disappears.
  const lastChatMessage = messages[messages.length - 1];
  const endsInActionable = lastChatMessage?.role === 'assistant' && Boolean(lastChatMessage.review || lastChatMessage.products?.length);
  useEffect(() => {
    if (!endsInActionable) return;
    stickToBottomRef.current = true;
    const timers = [0, 150, 400, 900].map((ms) => window.setTimeout(() => scrollToBottom('auto'), ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [messages.length, endsInActionable, scrollToBottom]);

  useEffect(() => () => window.clearTimeout(celebrateTimer.current), []);

  // Chat confirmations never emailed anyone (only the manual form and card checkout did). Once per gift.
  const emailGiftScheduled = async (write: WriteResult) => {
    const email = user?.email;
    const saved = write.saved;
    if (!email || !write.recordId || !saved?.gift_type) return;
    const key = `unwrapt:gift-email:${write.recordId}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      /* sessionStorage unavailable: send anyway */
    }
    const person = recipients.find((r) => r.name === saved.recipientName);
    const md = (iso?: string | null) => (iso || '').slice(5, 10);
    const occasion = person?.anniversary && md(person.anniversary) === md(saved.occasion_date) ? 'Anniversary' : 'Birthday';
    try {
      await supabase.functions.invoke('send-notification-email', {
        body: {
          type: 'gift_scheduled',
          recipientEmail: email,
          userName: (user?.user_metadata as { full_name?: string } | undefined)?.full_name || email.split('@')[0],
          data: {
            recipientName: saved.recipientName,
            occasion,
            occasionDate: saved.occasion_date,
            giftType: saved.gift_type,
            priceRange: saved.price != null ? `$${Number(saved.price).toFixed(2)}` : undefined,
            giftImage: saved.image || undefined,
            chosenInChat: true,
          },
        },
      });
    } catch (error) {
      console.error('Failed to send gift scheduled email:', error);
    }
  };

  const celebrate = () => {
    setCelebrating(true);
    window.clearTimeout(celebrateTimer.current);
    celebrateTimer.current = window.setTimeout(() => setCelebrating(false), SUCCESS_POSE_MS);
  };

  /** Sends one user turn. Resolves with the write results, or null if Thea never answered. */
  const send = async (text: string, base: ChatMessage[] = messages): Promise<WriteResult[] | null> => {
    const trimmed = text.trim();
    if (!trimmed || sending) return null;
    stickToBottomRef.current = true;
    const nextMessages: ChatMessage[] = [...base, { role: 'user', content: trimmed }];
    setMessages(nextMessages);
    setInput('');
    setSending(true);
    reactTo(trimmed);
    void trackProductEvent('dashboard_thea_message_sent', {
      turn: nextMessages.filter((m) => m.role === 'user').length,
    });

    try {
      const { data, error } = await supabase.functions.invoke('thea-chat', {
        body: {
          messages: nextMessages.filter((m) => !m.failed).slice(-MAX_SENT_MESSAGES).map(({ role, content }) => ({ role, content })),
          mode: 'dashboard',
          briefing: {
            upcoming: briefing.upcoming,
            needsInfo: briefing.needsInfo,
            inMotion: briefing.inMotion,
            recentlyDelivered: briefing.recentlyDelivered,
          },
        },
      });
      if (error || !data?.success || typeof data.reply !== 'string') {
        throw error || new Error(data?.error || 'Thea request failed');
      }
      const writes = (data.writes || []) as WriteResult[];
      // Only a confirmed write changes what the rest of the app shows.
      if (writes.some((w) => w.ok)) {
        await queryClient.invalidateQueries({ queryKey: ['recipients'] });
      }
      if (writes.some((w) => w.ok)) notifyWalletChanged();
      if (writes.some((w) => w.ok && w.tool === 'confirm_scheduled_gift')) celebrate();
      for (const w of writes) {
        if (w.ok && w.tool === 'confirm_scheduled_gift') void emailGiftScheduled(w);
      }
      // Client safety net: if the edge function is stale or the model refuses
      // calendar connect after a poisoned history, still surface the module.
      const calendarEnsured = ensureCalendarConnectUi(
        trimmed,
        nextMessages,
        cleanTheaText(data.reply),
        (Array.isArray(data.ui) ? data.ui : []) as ChatUiModule[],
      );
      // Same idea for who's-scheduled / status overviews: show cards, not only prose.
      const statusEnsured = ensureRecipientStatusUi(
        trimmed,
        calendarEnsured.reply,
        calendarEnsured.ui,
        recipients,
      );
      // Payment / "did we pay" asks should open the wallet card, not only prose.
      let ensured = statusEnsured;
      if (WALLET_CHECKOUT_ENABLED && looksLikePaymentIntent(trimmed) && !statusEnsured.ui.some((m) => m.module === 'wallet_topup')) {
        const available = user?.id ? await getAvailableBalance(user.id).catch(() => 0) : 0;
        const provisional = ensureWalletTopUpUi(trimmed, statusEnsured.reply, statusEnsured.ui, recipients, available);
        const topUp = provisional.ui.find((m): m is WalletTopUpModule => m.module === 'wallet_topup');
        if (topUp && user?.id) {
          const reservedApplied = await getGiftReservedAmount(user.id, topUp.scheduledGiftId).catch(() => 0);
          ensured = ensureWalletTopUpUi(
            trimmed,
            statusEnsured.reply,
            statusEnsured.ui,
            recipients,
            available,
            reservedApplied,
          );
        } else {
          ensured = provisional;
        }
      }
      // Same safety net for a missing address: open the form, and don't repeat a false "address is missing".
      const addressEnsured = ensureAddressFormUi(trimmed, nextMessages.slice(0, -1), ensured.reply, ensured.ui, recipients);
      const ui = addressEnsured.ui;
      // place_order_now / shortfall failures are not "saves"; only recipient/gift writes are.
      const saveTools = new Set(['update_recipient', 'create_recipient', 'confirm_scheduled_gift', 'set_place_date']);
      setMessages([
        ...nextMessages,
        {
          role: 'assistant',
          content: addressEnsured.reply,
          products: (data.products || []) as ChatProduct[],
          activeRecipient: (data.activeRecipient || null) as { id: string; name: string } | null,
          review: (data.review || null) as GiftReview | null,
          ui: ui.length ? ui : undefined,
          unsaved: writes.some((w) => !w.ok && saveTools.has(w.tool)),
        },
      ]);
      // Add-person still opens the full form. Address edits happen inline on the chat card.
      for (const mod of ui) {
        if (mod.module === 'add_recipient') onAddRecipient();
      }
      return writes;
    } catch (err) {
      console.error('Dashboard Thea chat failed', err);
      // Say plainly that it didn't go through; never invent a reply.
      setMessages(nextMessages.map((m, i) => (i === nextMessages.length - 1 ? { ...m, failed: true } : m)));
      return null;
    } finally {
      setSending(false);
    }
  };

  // Send a handed-off message once Thea is ready (history loaded, nothing in flight).
  const handledQueue = useRef<number | null>(null);
  useEffect(() => {
    if (!queuedMessage || handledQueue.current === queuedMessage.id) return;
    if (history === 'loading' || sending) return;
    handledQueue.current = queuedMessage.id;
    void send(queuedMessage.text);
    // send is recreated each render; the queue id guards against repeats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedMessage, history, sending]);

  const retry = (index: number) => {
    const failed = messages[index];
    void send(failed.content, messages.filter((_, i) => i !== index));
  };

  const selectProduct = (product: ChatProduct) => {
    setSelectedProductId(product.id);
    void trackProductEvent('dashboard_thea_gift_selected', { product_id: product.id });
    void send(`I'd like the ${product.title} (product ${product.id}).`);
  };

  const confirmReview = async (review: GiftReview, acceptLate = false) => {
    const key = reviewKey(review);
    setReviewStates((s) => ({ ...s, [key]: 'confirming' }));
    const confirmText = acceptLate
      ? `Yes, confirm the ${review.productTitle} for ${review.recipientName}. I accept a late arrival.`
      : review.replacesGiftTitle
      ? `Yes, swap to the ${review.productTitle} for ${review.recipientName} (replace ${review.replacesGiftTitle}).`
      : `Yes, confirm the ${review.productTitle} for ${review.recipientName}.`;
    const writes = await send(confirmText);
    const scheduled = writes?.some((w) => w.ok && w.tool === 'confirm_scheduled_gift');
    setReviewStates((s) => ({ ...s, [key]: scheduled ? 'scheduled' : 'pending' }));
  };

  // Live gift state from the recipients query, so cards follow a top-up or an order webhook without a new reply.
  const giftsById = useMemo(() => {
    const map = new Map<string, GiftRecord>();
    for (const recipient of recipients) {
      for (const gift of recipient.scheduled_gifts || []) if (gift.id) map.set(gift.id, gift);
    }
    return map;
  }, [recipients]);
  const stageOf = useCallback((giftId: string): GiftStage | null => {
    const gift = giftsById.get(giftId);
    return gift ? giftStage(gift) : null;
  }, [giftsById]);

  /** True once the gift this review approved has its funds held (or is further along). */
  const reviewFunded = (review: GiftReview) => {
    const recipient = recipients.find((r) => r.id === review.recipientId);
    const gift = (recipient?.scheduled_gifts || []).find(
      (g) => g.gift_variant_id === review.productId && g.occasion_date === review.occasionDate,
    );
    return Boolean(gift && giftStage(gift) !== 'scheduled');
  };

  const topUp = (mod: WalletTopUpModule, amount: number) => {
    // PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
    if (!WALLET_CHECKOUT_ENABLED) return Promise.resolve();
    void trackProductEvent('dashboard_thea_wallet_topup_started', { amount });
    const gift = giftsById.get(mod.scheduledGiftId);
    return startGiftTopUp(amount, {
      scheduledGiftId: mod.scheduledGiftId,
      recipientName: mod.recipientName,
      giftTitle: mod.giftTitle,
      occasionDate: gift?.occasion_date || null,
    });
  };

  const holdFromBalance = async (mod: WalletTopUpModule) => {
    // PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
    if (!WALLET_CHECKOUT_ENABLED) return false;
    const hold = await holdGiftFunds(mod.scheduledGiftId);
    if (hold.held) {
      await queryClient.invalidateQueries({ queryKey: ['recipients'] });
      const gift = giftsById.get(mod.scheduledGiftId);
      showHoldSuccess({
        amount: hold.amount || mod.needed,
        recipientName: mod.recipientName,
        giftTitle: mod.giftTitle,
        timing: gift?.occasion_date ? giftOrderTiming(gift.occasion_date) : null,
        fromTopUp: false,
      });
    }
    return hold.held;
  };

  // "Finish payment" / "Add funds" chips fund the gift from the wallet right here in chat.
  const showWalletTopUp = async (item: BriefingItem) => {
    const gift = item.giftId ? giftsById.get(item.giftId) : undefined;
    // PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
    if (!WALLET_CHECKOUT_ENABLED) {
      const giftTitle = gift?.gift_type || gift?.gift_description || 'a gift';
      window.open(externalStoreUrl(giftTitle), '_blank', 'noopener,noreferrer');
      return;
    }
    if (!gift?.id) {
      onOpenRecipient(item.recipientId, 'open');
      return;
    }
    const first = item.recipientName.split(' ')[0] || item.recipientName;
    const giftTitle = gift.gift_type || gift.gift_description || 'their gift';
    const available = user?.id ? await getAvailableBalance(user.id) : 0;
    const reservedApplied = user?.id ? await getGiftReservedAmount(user.id, gift.id!).catch(() => 0) : 0;
    stickToBottomRef.current = true;
    setMessages((current) => [...current, {
      role: 'assistant',
      content: `${first}'s ${giftTitle} is approved and just needs wallet funds. Add some below and I'll hold them until I place the order.`,
      ui: [{
        module: 'wallet_topup',
        scheduledGiftId: gift.id!,
        recipientName: item.recipientName,
        giftTitle,
        needed: calculateGiftCost(Number(gift.payment_amount ?? gift.estimated_cost) || 0),
        available,
        reservedApplied: reservedApplied > 0.009 ? reservedApplied : undefined,
      }],
    }]);
  };

  // A review's address comes from the live recipient, so saving one (here or anywhere) updates the card.
  // Real shipping & tax on gift cards needs the recipient's full US address; otherwise cards just say it's added later.
  const shipToFor = (active?: { id: string } | null): ShipTo | null => {
    const recipient = active ? recipients.find((r) => r.id === active.id) : null;
    if (!recipient || !hasRecipientAddress(recipient)) return null;
    const country = (recipient.country || 'United States').trim();
    return {
      name: recipient.name, street: recipient.street!, city: recipient.city!, state: recipient.state!,
      zip_code: recipient.zip_code!, country: country === 'US' || country === 'USA' ? 'United States' : country,
    };
  };

  const reviewAddress = (review: GiftReview): ReviewAddress | null => {
    const recipient = recipients.find((r) => r.id === review.recipientId);
    if (!recipient || !hasRecipientAddress(recipient)) return null;
    return { street: recipient.street!, city: recipient.city!, state: recipient.state!, zipCode: recipient.zip_code! };
  };

  // Writes only the address fields for one recipient (review card or inline edit_recipient card).
  const saveRecipientAddress = async (recipientId: string, address: ReviewAddress) => {
    if (!user?.id) return false;
    const recipient = recipients.find((r) => r.id === recipientId);
    const { error } = await supabase.from('recipients').update({
      street: address.street, city: address.city, state: address.state, zip_code: address.zipCode,
      country: recipient?.country || 'United States', updated_at: new Date().toISOString(),
    }).eq('id', recipientId).eq('user_id', user.id);
    if (error) {
      console.error('Saving recipient address failed', error);
      return false;
    }
    void trackProductEvent('dashboard_thea_review_address_saved', {});
    await queryClient.invalidateQueries({ queryKey: ['recipients'] });
    return true;
  };

  const saveReviewAddress = (review: GiftReview, address: ReviewAddress) =>
    saveRecipientAddress(review.recipientId, address);

  const recipientAddress = (recipientId: string): ReviewAddress | null => {
    const recipient = recipients.find((r) => r.id === recipientId);
    if (!recipient || !hasRecipientAddress(recipient)) return null;
    return { street: recipient.street!, city: recipient.city!, state: recipient.state!, zipCode: recipient.zip_code! };
  };

  const handleChip = (item: BriefingItem) => {
    const addressForm = addressChipForm(item);
    if (addressForm) {
      onEditRecipient(addressForm.recipientId, addressForm.focus);
      return;
    }
    if (item.action === 'payment') {
      const gift = item.giftId ? giftsById.get(item.giftId) : undefined;
      // VIP / wallet gifts stay in chat; Stripe abandoned checkouts resume checkout.
      if (gift && !isWalletGift(gift)) {
        const recipient = recipients.find((r) => r.id === item.recipientId);
        if (recipient) {
          void resumeGiftPayment(gift, recipient)
            .then((url) => {
              window.location.href = url;
            })
            .catch((err) => {
              console.error('Resuming gift payment failed', err);
              onOpenRecipient(item.recipientId, 'payment');
            });
          return;
        }
        onOpenRecipient(item.recipientId, 'payment');
        return;
      }
      void showWalletTopUp(item);
      return;
    }
    if (item.action === 'interests' || item.action === 'open' || item.action === 'review') {
      onOpenRecipient(item.recipientId, item.action);
      if (item.action === 'interests') onSwitchToManual();
      return;
    }
    void send(item.label);
  };

  const lastMessage = messages[messages.length - 1];
  const dictation = useSpeechDictation();
  const pose = dictation.listening
    ? 'listening'
    : theaChatPose({
      sending,
      failed: history === 'error' || Boolean(lastMessage?.failed || lastMessage?.unsaved),
      succeeded: celebrating,
      typing: input.trim().length > 0,
      lastReply: lastMessage?.role === 'assistant' && !lastMessage.products?.length && !lastMessage.review ? lastMessage.content : null,
    });
  const latestReviewIndex = messages.reduce((latest, m, i) => (m.review ? i : latest), -1);
  // Soft expand while she reacts, thinks, or a send is in flight — then settle.
  const chipLively = sending || Boolean(reaction) || pose === 'thinking' || pose === 'listening';
  const headerStatus = STATUS_LINE[pose] || 'Here when you need me';
  const orbChrome: TheaHeaderChrome = {
    pose: reaction ?? pose,
    lively: chipLively,
    status: headerStatus,
  };
  const upcomingEvents = briefing.upcoming.slice(0, 3).map((item) => {
    const recipient = recipients.find((row) => row.id === item.recipientId);
    const giftStatus = recipient?.scheduled_gifts?.length ? getRecipientStatus(recipient) : null;
    const handled = giftStatus != null && isSettledGiftStatus(giftStatus.key);
    return {
      id: `${item.recipientId}:${item.label}`,
      recipient: item.recipientName,
      when: item.detail,
      status: giftStatus?.label ?? 'No gift yet',
      handled,
    };
  });

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <div className="relative min-h-0 flex-1">
        {!hidePresenceOrb && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-[25] flex justify-center pt-2 md:pt-2.5">
            <div className="pointer-events-auto">
              <TheaIdentityChip
                chrome={orbChrome}
                upcoming={upcomingEvents}
                onSeeCalendar={onSwitchToManual}
              />
            </div>
          </div>
        )}
        <div
          ref={scrollRef}
          className={`h-full min-h-0 overflow-x-hidden overflow-y-auto pr-1 ${hidePresenceOrb ? 'pt-1' : 'pt-[10.25rem]'}`}
          style={{ scrollPaddingBottom: listPadBottom }}
          aria-live="polite"
        >
          <div
            ref={chatContentRef}
            className="space-y-3"
            style={{ paddingBottom: listPadBottom }}
          >
          {history === 'loading' && (
            <p className="text-center text-[12.5px]" style={{ color: U.muted }}>Loading your conversation…</p>
          )}
          {history === 'error' && (
            <div className="rounded-[14px] px-3.5 py-2.5 text-[12.5px]" style={{ background: U.accentSoft, color: U.inkSoft }}>
              Couldn’t load your earlier conversation.{' '}
              <button type="button" onClick={() => void loadHistory()} className="min-h-8 font-semibold" style={{ color: U.accent }}>
                Try again
              </button>
            </div>
          )}
          {messages.map((message, index) =>
            message.role === 'user' ? (
              <div key={index} className="flex flex-col items-end">
                <div
                  className="max-w-[85%] rounded-[18px] rounded-tr-[6px] px-3.5 py-2.5 text-[14px] leading-5"
                  style={{ background: U.ink, color: U.buttonText, opacity: message.failed ? 0.6 : 1 }}
                >
                  {hideProductIds(message.content)}
                </div>
                {message.failed && (
                  <p className="mt-1 text-[12px]" style={{ color: U.accent }}>
                    Didn’t send.{' '}
                    <button type="button" onClick={() => retry(index)} disabled={sending} className="min-h-8 font-semibold underline-offset-2 hover:underline">
                      Retry
                    </button>
                  </p>
                )}
              </div>
            ) : (
              <div key={index} className="flex items-start gap-2">
                <TheaAvatar size={26} />
                <div className="min-w-0 max-w-[88%] flex-1">
                  <div
                    className="inline-block rounded-[18px] rounded-tl-[6px] border px-3.5 py-2.5 text-[14px] leading-5"
                    style={{ background: U.surface, borderColor: U.border, color: U.ink }}
                  >
                    {index === messages.length - 1 && !sending ? (
                      <TypewriterText text={message.content} />
                    ) : (
                      <span>{renderTheaText(message.content)}</span>
                    )}
                  </div>
                  {message.unsaved && (
                    <p className="mt-1 text-[12px]" style={{ color: U.accent }}>Something here didn’t save, so nothing changed.</p>
                  )}
                  {message.products && message.products.length > 0 && (
                    <ProductCards products={message.products} selectedId={selectedProductId} disabled={sending} shipTo={shipToFor(message.activeRecipient)} onSelect={selectProduct} />
                  )}
                  {message.review && (
                    <ReviewCard
                      review={message.review}
                      state={reviewStates[reviewKey(message.review)] || 'pending'}
                      disabled={sending || index !== latestReviewIndex}
                      address={reviewAddress(message.review)}
                      funded={reviewFunded(message.review)}
                      onConfirm={(acceptLate) => void confirmReview(message.review!, acceptLate)}
                      onChange={() => void send('Let’s look at other options.')}
                      onSaveAddress={(address) => saveReviewAddress(message.review!, address)}
                      onViewPlan={() => onOpenRecipient(message.review!.recipientId, 'open')}
                    />
                  )}
                  {message.ui && message.ui.length > 0 && (
                    <ChatUiModules
                      modules={message.ui}
                      disabled={sending}
                      onAddRecipient={onAddRecipient}
                      onEditRecipient={onEditRecipient}
                      onOpenRecipient={(recipientId) => onOpenRecipient(recipientId, 'open')}
                      addressOf={recipientAddress}
                      onSaveRecipientAddress={saveRecipientAddress}
                      stageOf={stageOf}
                      onTopUp={topUp}
                      onUseBalance={holdFromBalance}
                    />
                  )}
                </div>
              </div>
            ),
          )}
          {sending && (
            <div className="flex items-start gap-2">
              <TheaAvatar size={26} pose="thinking" />
              <div
                className="rounded-[18px] rounded-tl-[6px] border px-3.5 py-2.5 text-[13.5px]"
                style={{ background: U.surface, borderColor: U.border, color: U.subtle }}
              >
                Thinking…
              </div>
            </div>
          )}
          </div>
        </div>
      </div>

      {(() => {
        // Once a conversation is under way, the buttons follow it: options and price limits while choosing a gift,
        // the other people once one is scheduled, and people to pick from when the user wants to switch.
        const reviewAt = messages.reduce((latest, m, i) => (m.review ? i : latest), -1);
        const latestReview = reviewAt >= 0 ? messages[reviewAt].review : null;
        const justScheduled = Boolean(latestReview && reviewStates[reviewKey(latestReview)] === 'scheduled' && messages.length - reviewAt <= 3);
        const seen = new Set<string>();
        const people = [
          ...briefing.upcoming.map((i) => ({ id: i.recipientId, name: i.recipientName })),
          ...recipients.map((r) => ({ id: r.id, name: r.name })),
        ].filter((p) => p.id && p.name && !seen.has(p.id) && seen.add(p.id));
        const flow = messages.length > 2 && history === 'ready'
          ? chatSuggestions({ messages, justScheduled, people })
          : [];
        if (flow.length > 0 && !composerFocused && latestReviewIndex !== messages.length - 1) {
          return (
            <div className="mb-3 flex flex-wrap gap-2" aria-label="Suggested replies">
              {flow.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  disabled={sending}
                  onClick={() => void send(chip.send)}
                  className="u-press min-h-10 rounded-full border px-3 py-2 text-left text-[12.5px] font-medium disabled:opacity-50"
                  style={{ background: U.chip, borderColor: 'rgba(42,37,32,0.1)', color: '#5A5147' }}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          );
        }
        // Fresh session: full chip set. Longer threads: only unpaid payment chips stay sticky
        // so softer "need address" noise doesn't compete with finishing payment.
        const earlySession = messages.length <= 2;
        const stickyPayment = !earlySession && paymentPriority.length > 0;
        const chipsToShow = earlySession ? chips : paymentPriority.slice(0, 2);
        // The Review card carries its own confirm / funding actions; payment chips under it just
        // squeeze the chat and compete with it, so hold them back until the card is dealt with.
        const reviewIsLatest = latestReviewIndex === messages.length - 1;
        const showBar = !composerFocused && !reviewIsLatest && ((earlySession && (chips.length > 0 || !calendarConnected)) || stickyPayment);
        if (!showBar) return null;
        return (
          <div className="mb-3 flex flex-wrap gap-2">
            {chipsToShow.map((chip) => (
              <button
                key={`${chip.recipientId}-${chip.label}`}
                type="button"
                onClick={() => handleChip(chip)}
                className="u-press min-h-10 rounded-full border px-3 py-2 text-left text-[12.5px] font-medium"
                style={{ background: U.chip, borderColor: 'rgba(42,37,32,0.1)', color: '#5A5147' }}
              >
                {chip.label}
              </button>
            ))}
            {earlySession && !calendarConnected && chipsToShow.length < 2 && (
              <CalendarSyncButton
                appearance="pill"
                onAddManually={onSwitchToManual}
                className="u-press min-h-10 rounded-full border px-3 py-2 text-[12.5px] font-medium"
                style={{ background: U.surface, borderColor: U.border, color: U.ink }}
              />
            )}
            {earlySession && chipsToShow.length === 0 && (
              <button
                type="button"
                onClick={onSwitchToManual}
                className="u-press min-h-10 rounded-full border px-3 py-2 text-[12.5px] font-medium"
                style={{ background: U.surface, borderColor: U.border, color: U.muted }}
              >
                Open calendar
              </button>
            )}
          </div>
        );
      })()}

      <form
        ref={composerRef}
        onSubmit={(event) => {
          event.preventDefault();
          void send(input);
        }}
        className={`u-thea-composer shrink-0${composerFocused ? ' u-thea-composer--focused' : ''}`}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onFocus={() => {
              window.clearTimeout(blurTimer.current);
              setFocused(true);
            }}
            onBlur={() => {
              // Delay so tapping Send still counts as an in-composer interaction
              // before we restore the tab bar.
              window.clearTimeout(blurTimer.current);
              blurTimer.current = window.setTimeout(() => setFocused(false), 120);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send(input);
              }
            }}
            placeholder="Ask Thea about gifts, people, or what's next…"
            aria-label="Message Thea"
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="on"
            className="u-thea-composer__input min-w-0 flex-1"
          />
          <VoiceDictateButton
            listening={dictation.listening}
            disabled={sending}
            onClick={() => dictation.toggle(input, setInput)}
          />
          <button
            type="submit"
            disabled={!input.trim() || sending}
            className="u-press flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-35"
            style={{ background: U.accent, color: '#fff' }}
            aria-label="Send to Thea"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        <p className="sr-only" role="status">
          {dictation.listening ? 'Listening. Your words will appear in the message.' : ''}
        </p>
        {dictation.error && (
          <p className="px-1 pt-1 text-[12px]" role="status" style={{ color: U.accent }}>
            {dictation.error}
          </p>
        )}
      </form>

      <WalletHoldSuccessModal
        open={Boolean(holdSuccess)}
        detail={holdSuccess}
        onClose={() => setHoldSuccess(null)}
      />
    </div>
  );
};

export default TheaHomeTab;
