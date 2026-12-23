import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/components/auth/AuthProvider';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import GiftScheduledSuccess from '@/components/GiftScheduledSuccess';
import { toast } from '@/hooks/use-toast';
import AddRecipientModal from '@/components/AddRecipientModal';
import ScheduleGiftModal from '@/components/ScheduleGiftModal';
import EditRecipientModal from '@/components/EditRecipientModal';
import { AddFundsModal } from '@/components/wallet/AddFundsModal';
import { WALLET_CHECKOUT_ENABLED } from '@/lib/middlewareLaunch';
import { syncOccasionReminders } from '@/lib/occasionReminders';
import { VIPWelcomeModal } from '@/components/onboarding/VIPWelcomeModal';
import { MobileShell } from '@/components/unwrapt2/MobileShell';
import { ApprovalScreen } from '@/components/unwrapt2/ApprovalScreen';
import { U } from '@/components/unwrapt2/theme';
import { Settings } from 'lucide-react';
import RecipientDetailSheet from '@/components/RecipientDetailSheet';
import { useAutoCalendarSync } from '@/hooks/useCalendarConnection';
import CatalogPreviewSheet, { catalogPreviewQuery } from '@/components/CatalogPreviewSheet';
import { type RecipientRecord, type GiftRecord } from '@/lib/giftStatus';
import { findResumableGift, resumeGiftPayment, hasCompleteShippingAddress } from '@/lib/giftPayment';
import TheaHomeTab from '@/components/dashboard/TheaHomeTab';
import ManualHomeTab, { type InlinePanelMode } from '@/components/dashboard/ManualHomeTab';
import AccountMenu from '@/components/dashboard/AccountMenu';
import { AUTOPILOT_THRESHOLDS, type BriefingItem } from '@/lib/dashboardBriefing';
import type { GiftCatalogItem } from '@/lib/giftCatalog';
import { trackProductEvent } from '@/lib/productAnalytics';

type DashboardTab = 'thea' | 'manual';

const Dashboard = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showSuccessAnimation, setShowSuccessAnimation] = useState(false);
  const [successRecipient, setSuccessRecipient] = useState(null);
  const [showAddRecipient, setShowAddRecipient] = useState(false);
  const [showScheduleGift, setShowScheduleGift] = useState(false);
  const [selectedRecipient, setSelectedRecipient] = useState(null);
  const [resumingGiftId, setResumingGiftId] = useState<string | null>(null);
  const [scheduleProduct, setScheduleProduct] = useState<GiftCatalogItem | null>(null);
  // Held by id so the open sheet always shows the latest saved data.
  const [recipientDetailId, setRecipientDetailId] = useState<string | null>(null);
  const [catalogRecipient, setCatalogRecipient] = useState<RecipientRecord | null>(null);
  const [showCatalog, setShowCatalog] = useState(false);
  const [showAddFunds, setShowAddFunds] = useState(false);
  const [showVIPOnboarding, setShowVIPOnboarding] = useState(false);
  const [previousTier, setPreviousTier] = useState<string | null>(null);
  const [showEditRecipient, setShowEditRecipient] = useState(false);
  const [editingRecipient, setEditingRecipient] = useState<any>(null);
  // True when the editor was opened for one specific person from Thea, so their name stays fixed.
  const [editLockName, setEditLockName] = useState(false);
  // Pre-fills AddRecipientModal's name field on mobile (desktop uses inlinePanelMode instead).
  const [addRecipientPrefillName, setAddRecipientPrefillName] = useState<string | undefined>(undefined);
  // Desktop only: renders the add/edit form inline in ManualHomeTab's side panel instead of
  // a modal, since that panel is already visible next to the chat (see compactChrome below).
  const [inlinePanelMode, setInlinePanelMode] = useState<InlinePanelMode | null>(null);
  const [approval, setApproval] = useState<{ gift: any; recipient: any } | null>(null);
  const [theaQueue, setTheaQueue] = useState<{ id: number; text: string } | null>(null);
  const [composerFocused, setComposerFocused] = useState(false);
  // Match MobileShell's `lg:hidden` tab bar — phones/tablets, not the side-by-side desktop layout.
  const [compactChrome, setCompactChrome] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches,
  );
  useEffect(() => {
    if (!user?.id) return;
    const completedKey = `unwrapt_onboarding_completed:${user.id}`;
    if (localStorage.getItem(completedKey) === 'true') return;
    if (
      localStorage.getItem('unwrapt_onboarding_reached_pay') !== 'true' &&
      localStorage.getItem('onboardingPaymentFlow') !== 'true'
    ) {
      return;
    }
    localStorage.setItem(completedKey, 'true');
    localStorage.removeItem('unwrapt_onboarding_reached_pay');
    void trackProductEvent('onboarding_completed', { variant: 'middleware' });
  }, [user?.id]);
  useEffect(() => {
    const mql = window.matchMedia('(max-width: 1023px)');
    const sync = () => setCompactChrome(mql.matches);
    sync();
    mql.addEventListener('change', sync);
    return () => mql.removeEventListener('change', sync);
  }, []);

  // Desktop (ManualHomeTab's panel already visible) opens the form inline; mobile keeps
  // the existing modal. Both routes end up here so every add/edit entry point - Thea's
  // chat, the side panel's own buttons, RecipientDetailSheet - gets the switch for free.
  const openAddRecipient = useCallback((prefillName?: string) => {
    if (compactChrome) {
      setAddRecipientPrefillName(prefillName);
      setShowAddRecipient(true);
    } else {
      setInlinePanelMode({ kind: 'add', prefillName });
    }
  }, [compactChrome]);

  const openEditRecipient = useCallback((recipient: RecipientRecord, lockName: boolean) => {
    if (compactChrome) {
      setEditingRecipient(recipient);
      setEditLockName(lockName);
      setShowEditRecipient(true);
    } else {
      setInlinePanelMode({ kind: 'edit', recipient, lockName });
    }
  }, [compactChrome]);

  const tabParam = searchParams.get('tab');
  const activeTab: DashboardTab = tabParam === 'manual' ? 'manual' : 'thea';
  // Only pin to the visual viewport while Thea's composer is focused under the tab-bar
  // layout — that's when the software keyboard otherwise zooms/shifts the shell. The
  // keyboard resize itself is left entirely to CSS (100dvh + index.html's
  // interactive-widget=resizes-content) plus the html/body scroll lock below, rather
  // than measuring window.visualViewport in JS and forcing an explicit canvas height -
  // that measure-and-force approach went through several rounds (squished canvas,
  // multi-second blanks, a shorter blank that cleared on the first keystroke) because
  // it kept racing the keyboard's own in-progress resize/predictive-bar animation on a
  // real device. Native CSS has no such race, and is consistent across browsers.
  const pinToKeyboard = compactChrome && activeTab === 'thea' && composerFocused;

  useEffect(() => {
    if (activeTab !== 'thea') setComposerFocused(false);
  }, [activeTab]);

  // Lock the body for the whole time we're on the compact (phone-width) shell, not just
  // while the composer is focused. A reactive, focus-triggered lock still left a gap
  // between the native focus event and React's effect catching up - iOS filled that gap
  // with its own "scroll the focused input into view" behavior, scrolling the document
  // body itself (confirmed on a real device: the native scrollbar indicator was drawn
  // along the page during the resulting blank, not just the chat list). Locking it ahead
  // of time, before any focus can happen, removes the gap instead of racing it. Every
  // scroll area on this route (the chat list, the Manual tab's list) already has its own
  // internal overflow-y-auto container, so the body never needs to scroll here anyway.
  useLayoutEffect(() => {
    if (!compactChrome) return;
    // html can still scroll even when only body is locked - iOS used that gap for the
    // same native focus-scroll behavior this is meant to shut out. Lock both, with an
    // explicit height so neither has any overflow left to scroll in the first place.
    const html = document.documentElement;
    const body = document.body;
    const previous = {
      htmlOverflow: html.style.overflow,
      htmlHeight: html.style.height,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyHeight: body.style.height,
      bodyOverscroll: body.style.overscrollBehavior,
    };
    html.style.overflow = 'hidden';
    html.style.height = '100%';
    html.style.overscrollBehavior = 'none';
    body.style.overflow = 'hidden';
    body.style.height = '100%';
    body.style.overscrollBehavior = 'none';
    return () => {
      html.style.overflow = previous.htmlOverflow;
      html.style.height = previous.htmlHeight;
      html.style.overscrollBehavior = previous.htmlOverscroll;
      body.style.overflow = previous.bodyOverflow;
      body.style.height = previous.bodyHeight;
      body.style.overscrollBehavior = previous.bodyOverscroll;
    };
  }, [compactChrome]);

  const setActiveTab = useCallback((tab: DashboardTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === 'thea') next.delete('tab');
      else next.set('tab', 'manual');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const { data: userProfile, refetch: refetchProfile } = useQuery({
    queryKey: ['user-profile', user?.id],
    queryFn: async () => {
      if (!user?.id) return null;
      const { data, error } = await supabase
        .from('profiles')
        .select('subscription_tier, trial_ends_at, gift_wallet_balance, autopilot_level')
        .eq('id', user.id)
        .single();
      if (error) throw error;
      return data;
    },
    enabled: !!user?.id,
  });

  useEffect(() => {
    if (!user?.id) return;
    const channel = supabase
      .channel('wallet-balance-changes')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${user.id}` }, () => {
        refetchProfile();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id, refetchProfile]);

  useEffect(() => {
    if (!userProfile?.subscription_tier) return;
    const currentTier = userProfile.subscription_tier;
    if (currentTier === 'vip' && previousTier !== null && previousTier !== 'vip') {
      setShowVIPOnboarding(true);
    }
    setPreviousTier(currentTier);
  }, [userProfile?.subscription_tier, previousTier]);

  const { data: recipients = [], isSuccess: recipientsLoaded } = useQuery({
    queryKey: ['recipients', user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const { data, error } = await supabase
        .from('recipients')
        .select(`*, scheduled_gifts(*)`)
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    },
    enabled: !!user?.id,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const { data: recentGift } = useQuery({
    queryKey: ['recent-gift', user?.id],
    queryFn: async () => {
      if (!user?.id) return null;
      const giftSuccess = sessionStorage.getItem('giftScheduledSuccess');
      if (!giftSuccess) return null;
      const { recipientId, timestamp } = JSON.parse(giftSuccess);
      if (Date.now() - timestamp > 30000) {
        sessionStorage.removeItem('giftScheduledSuccess');
        return null;
      }
      const { data: recipient, error } = await supabase
        .from('recipients')
        .select(`*, scheduled_gifts:scheduled_gifts(id, gift_description, status, created_at)`)
        .eq('id', recipientId)
        .eq('user_id', user.id)
        .single();
      if (error || !recipient) {
        sessionStorage.removeItem('giftScheduledSuccess');
        return null;
      }
      const recentScheduledGift = recipient.scheduled_gifts
        ?.filter((gift) => gift.created_at)
        ?.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())?.[0];
      return { ...recipient, recentGift: recentScheduledGift };
    },
    enabled: !!user?.id,
  });

  // A person just added from the calendar: jump to Manual and open them so the details can be confirmed.
  useAutoCalendarSync((recipientId) => {
    setActiveTab('manual');
    setRecipientDetailId(recipientId);
  });

  useEffect(() => {
    const action = searchParams.get('action');
    if (action === 'add-person') {
      openAddRecipient();
      setActiveTab('manual');
    }
    if (action === 'catalog') {
      setShowCatalog(true);
      setActiveTab('manual');
    }
    if (action) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('action');
        return next;
      }, { replace: true });
    }
  }, [searchParams, setSearchParams, setActiveTab, openAddRecipient]);

  useEffect(() => {
    if (recentGift) {
      setSuccessRecipient(recentGift);
      setShowSuccessAnimation(true);
    }
  }, [recentGift]);

  const handleSuccessComplete = () => {
    setShowSuccessAnimation(false);
    setSuccessRecipient(null);
    sessionStorage.removeItem('giftScheduledSuccess');
  };

  const resumeOrCollectAddress = async (gift: GiftRecord, recipient: RecipientRecord) => {
    if (!hasCompleteShippingAddress(recipient)) {
      setSelectedRecipient(recipient);
      setResumingGiftId(gift.id || null);
      setShowScheduleGift(true);
      return;
    }
    try {
      const url = await resumeGiftPayment(gift, recipient);
      window.location.href = url;
    } catch (error) {
      console.error('Failed to resume gift payment:', error);
      toast({
        title: 'Payment error',
        description: 'Could not resume payment for this gift. Please try again.',
        variant: 'destructive',
      });
    }
  };

  const handleScheduleGift = (recipient: RecipientRecord) => {
    setRecipientDetailId(null);
    const resumable = findResumableGift(recipient);
    if (resumable) {
      void resumeOrCollectAddress(resumable, recipient);
      return;
    }
    setSelectedRecipient(recipient);
    setScheduleProduct(null);
    setShowScheduleGift(true);
  };

  const handleResumeGift = (gift: GiftRecord, recipient: RecipientRecord) => {
    setRecipientDetailId(null);
    void resumeOrCollectAddress(gift, recipient);
  };

  useEffect(() => {
    const handleProceedWithPayment = async (event: Event) => {
      const detail = (event as CustomEvent<{ giftId: string }>).detail;
      if (!detail?.giftId) return;
      try {
        const { data: gift, error } = await supabase
          .from('scheduled_gifts')
          .select('*, recipients(*)')
          .eq('id', detail.giftId)
          .single();
        if (error || !gift) throw error || new Error('Gift not found');
        const { recipients: recipient, ...giftFields } = gift as typeof gift & { recipients: RecipientRecord };
        const url = await resumeGiftPayment(giftFields, recipient);
        window.location.href = url;
      } catch (error) {
        console.error('Failed to resume gift payment:', error);
        toast({
          title: 'Payment error',
          description: 'Could not resume payment for this gift. Please try again.',
          variant: 'destructive',
        });
      } finally {
        setResumingGiftId(null);
      }
    };

    window.addEventListener('proceedWithPayment', handleProceedWithPayment);
    return () => window.removeEventListener('proceedWithPayment', handleProceedWithPayment);
  }, []);

  const handleOpenRecipient = (recipient: RecipientRecord) => {
    setRecipientDetailId(recipient.id);
  };

  const handleOpenRecipientById = (recipientId: string, intent?: BriefingItem['action']) => {
    const recipient = (recipients as RecipientRecord[]).find((r) => r.id === recipientId);
    if (!recipient) return;

    if (intent === 'review') {
      const gift = (recipient.scheduled_gifts || []).find(
        (g) => g?.wallet_reserved && !g?.fulfilled_at && g?.status !== 'ordered' && g?.status !== 'delivered',
      );
      if (gift) {
        setApproval({ gift, recipient });
        return;
      }
    }

    if (intent === 'payment') {
      const resumable = findResumableGift(recipient);
      if (resumable) {
        void resumeOrCollectAddress(resumable, recipient);
        return;
      }
    }

    if (intent === 'address') {
      // The edit form opens over whichever tab is active, so Thea's conversation stays put.
      openEditRecipient(recipient, true);
      return;
    }
    if (intent === 'interests') setActiveTab('manual');

    setRecipientDetailId(recipient.id);
  };

  const handleBrowseCatalog = (recipient?: RecipientRecord) => {
    setRecipientDetailId(null);
    setCatalogRecipient(recipient || null);
    setShowCatalog(true);
  };

  // A gift picked for a known person opens Manual's review with that gift; otherwise Thea
  // works out who it's for and builds the review in chat.
  const handleCatalogSelect = (product: GiftCatalogItem) => {
    setShowCatalog(false);
    if (catalogRecipient) {
      setSelectedRecipient(catalogRecipient);
      setScheduleProduct(product);
      setResumingGiftId(null);
      setShowScheduleGift(true);
      return;
    }
    setActiveTab('thea');
    const forWhom = catalogRecipient ? ` for ${catalogRecipient.name}` : '';
    setTheaQueue({ id: Date.now(), text: `I'd like the ${product.name} (product ${product.id})${forWhom}.` });
  };

  const handleEditRecipient = (recipient: RecipientRecord) => {
    setRecipientDetailId(null);
    openEditRecipient(recipient, false);
  };

  const displayName = (user?.user_metadata?.full_name || user?.email || 'there').split(' ')[0].split('@')[0];
  const tier = (userProfile?.subscription_tier as 'free' | 'vip') || 'free';
  const planLabel = tier === 'vip' ? 'VIP' : (userProfile?.trial_ends_at ? 'Free trial' : 'Free');

  const typedRecipients = recipients as RecipientRecord[];
  useEffect(() => {
    if (!recipientsLoaded) return;
    void syncOccasionReminders((recipients as RecipientRecord[]).map((person) => ({
      id: person.id,
      name: person.name,
      birthday: person.birthday,
      anniversary: person.anniversary,
    })));
  }, [recipientsLoaded, recipients]);
  const recipientDetail = useMemo(
    () => typedRecipients.find((r) => r.id === recipientDetailId) || null,
    [typedRecipients, recipientDetailId],
  );
  const autopilotThreshold = AUTOPILOT_THRESHOLDS[(userProfile as any)?.autopilot_level] ?? AUTOPILOT_THRESHOLDS.ask100;

  // Opening a person's panel is the strongest hint that the Ideas catalog is next: start loading it now
  // (same query key the sheet uses) so it's usually ready by the time they tap through.
  const detailInterests = recipientDetail?.interests;
  useEffect(() => {
    const saved = (detailInterests || []).slice(0, 3);
    if (!recipientDetail || !saved.length) return;
    void queryClient.prefetchQuery(catalogPreviewQuery(saved));
  }, [recipientDetail?.id, detailInterests, queryClient]);

  return (
    <>
      {successRecipient && (
        <GiftScheduledSuccess recipient={successRecipient} onComplete={handleSuccessComplete} isVisible={showSuccessAnimation} />
      )}

      {approval && (
        <ApprovalScreen
          gift={approval.gift}
          recipient={approval.recipient}
          onClose={() => setApproval(null)}
          onApproved={() => setApproval(null)}
        />
      )}

      {/* Phones: gear opens Manual; desktop still shows Thea + Manual side by side. No bottom tab bar. */}
      <MobileShell
        maxWidthClassName="max-w-[440px] md:max-w-[680px] lg:max-w-[1180px] xl:max-w-[1400px]"
        contentClassName={`relative flex min-h-0 flex-col px-5 pb-2 md:px-8 lg:overflow-hidden lg:pb-6 ${
          pinToKeyboard ? 'overflow-hidden pt-3' : 'pt-3'
        } ${activeTab === 'thea' ? 'overflow-hidden' : 'overflow-y-auto'}`}
      >
        {/* Frost + chrome stay visible while the keyboard is open (composer focus). */}
        <div className={`u-dashboard-frost-nav${activeTab === 'manual' ? ' u-dashboard-frost-nav--manual' : ''} pointer-events-none absolute inset-x-0 top-0 z-20 -mx-5 px-5 md:-mx-8 md:px-8`}>
          <div className="pointer-events-auto flex items-center justify-between gap-2 px-1 pt-2.5 md:px-1.5 md:pt-3">
            <button
              type="button"
              className="u-press u-account-glass-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
              aria-label={activeTab === 'manual' ? 'Back to Thea' : 'Open Manual'}
              aria-current={activeTab === 'manual' ? 'page' : undefined}
              onClick={() => setActiveTab(activeTab === 'manual' ? 'thea' : 'manual')}
            >
              <Settings className="h-[18px] w-[18px]" aria-hidden="true" style={{ color: U.inkSoft }} />
            </button>
            <AccountMenu
              displayName={displayName}
              planLabel={planLabel}
              tier={tier}
              walletBalance={userProfile?.gift_wallet_balance}
              autopilotThreshold={autopilotThreshold}
              onAddFunds={() => { if (WALLET_CHECKOUT_ENABLED) setShowAddFunds(true); }}
              onOpenSettings={() => navigate('/settings')}
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(360px,480px)] lg:gap-6">
          {/* Both panels stay mounted so switching never loses Thea's conversation or Manual's place. */}
          <div className={`${activeTab === 'thea' ? 'h-full' : 'hidden'} lg:block lg:h-full lg:min-h-0`}>
            <TheaHomeTab
              displayName={displayName}
              recipients={typedRecipients}
              autopilotThreshold={autopilotThreshold}
              onOpenRecipient={handleOpenRecipientById}
              onAddRecipient={openAddRecipient}
              onEditRecipient={(recipientId) => {
                const recipient = typedRecipients.find((r) => r.id === recipientId);
                if (!recipient) return;
                // Same path as address chips: keep Thea chat put and open the existing editor.
                openEditRecipient(recipient, true);
              }}
              onSwitchToManual={() => setActiveTab('manual')}
              queuedMessage={theaQueue}
              recipientsLoaded={recipientsLoaded}
              onComposerFocusChange={setComposerFocused}
              hidePresenceOrb={compactChrome && activeTab !== 'thea'}
            />
          </div>
          <div className={`${activeTab === 'manual' ? 'h-full' : 'hidden'} ${pinToKeyboard ? '' : 'pt-[4.25rem] md:pt-12'} lg:block lg:h-full lg:min-h-0 lg:rounded-[24px] lg:border lg:border-[rgba(42,37,32,0.09)] lg:bg-[rgba(250,246,238,0.6)] lg:px-5 lg:pt-5`}>
            <ManualHomeTab
              recipients={typedRecipients}
              autopilotThreshold={autopilotThreshold}
              onOpenRecipient={handleOpenRecipient}
              onAddRecipient={openAddRecipient}
              onBrowseCatalog={() => handleBrowseCatalog()}
              inlinePanelMode={inlinePanelMode}
              onCloseInlinePanel={() => setInlinePanelMode(null)}
            />
          </div>
        </div>
      </MobileShell>

      {showAddRecipient && (
        <AddRecipientModal
          isOpen={showAddRecipient}
          onClose={() => { setShowAddRecipient(false); setAddRecipientPrefillName(undefined); }}
          onRecipientAdded={() => { setShowAddRecipient(false); setAddRecipientPrefillName(undefined); }}
          initialName={addRecipientPrefillName}
        />
      )}
      {showScheduleGift && selectedRecipient && (
        <ScheduleGiftModal
          isOpen={showScheduleGift}
          onClose={() => { setShowScheduleGift(false); setResumingGiftId(null); setScheduleProduct(null); }}
          recipient={selectedRecipient}
          payingForGiftId={resumingGiftId}
          initialProduct={scheduleProduct}
        />
      )}
      <RecipientDetailSheet
        recipient={recipientDetail}
        open={Boolean(recipientDetail)}
        onOpenChange={(open) => { if (!open) setRecipientDetailId(null); }}
        onSchedule={handleScheduleGift}
        onResumeGift={handleResumeGift}
        onEdit={handleEditRecipient}
        onBrowseCatalog={handleBrowseCatalog}
      />
      <CatalogPreviewSheet
        open={showCatalog}
        onOpenChange={setShowCatalog}
        recipientName={catalogRecipient?.name}
        interests={catalogRecipient?.interests || []}
        onSelect={handleCatalogSelect}
      />
      {/* PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120. */}
      {WALLET_CHECKOUT_ENABLED && showAddFunds && userProfile && (
        <AddFundsModal isOpen={showAddFunds} onClose={() => setShowAddFunds(false)} currentBalance={userProfile.gift_wallet_balance || 0} />
      )}
      {showEditRecipient && editingRecipient && (
        <EditRecipientModal isOpen={showEditRecipient} onClose={() => { setShowEditRecipient(false); setEditingRecipient(null); }} recipient={editingRecipient} lockName={editLockName} />
      )}
      <VIPWelcomeModal open={showVIPOnboarding} onComplete={() => { setShowVIPOnboarding(false); refetchProfile(); }} />
    </>
  );
};

export default Dashboard;
