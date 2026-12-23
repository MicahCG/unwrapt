import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { CalendarHeart, Heart, Sparkles } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/components/auth/AuthProvider';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { MobileShell, Display, Eyebrow, PrimaryButton } from '@/components/unwrapt2/MobileShell';
import { TheaCharacter } from '@/components/unwrapt2/TheaCharacter';
import { PersonAvatar } from '@/components/unwrapt2/TheaAvatar';
import { U, initialsOf, toneForIndex } from '@/components/unwrapt2/theme';
import { withAccountPicker } from '@/lib/calendarConnection';
import {
  BirthdaySourceError,
  canReadDevice,
  readAppleCalendar,
  readDeviceContacts,
  type FoundOccasion,
} from '@/lib/birthdaySources';
import { externalStoreUrl, openExternalStore } from '@/lib/middlewareLaunch';
import { purchaseVipSubscription } from '@/lib/iap';
import { isNativeApp } from '@/lib/native';
import SubscriptionTerms, { useVipPrice } from '@/components/subscription/SubscriptionTerms';
import {
  loadOnboardingProgress,
  setOnboardingStep,
  shouldResumeOnboarding,
  upsertDraftRecipient,
} from '@/lib/onboardingProgress';
import { trackProductEvent } from '@/lib/productAnalytics';

interface MiddlewareOnboardingProps {
  onComplete: () => void | Promise<void>;
  /** Dev preview: story and paywall with no account writes. */
  preview?: boolean;
}

type Screen = 'connect' | 'story' | 'paywall';
type Beat = 'contacts' | 'scheduled' | 'gifts' | 'delivery' | 'thanks' | 'tagline';

const BEATS: Beat[] = ['contacts', 'scheduled', 'gifts', 'delivery', 'thanks', 'tagline'];

const STORY_GIFTS = [
  { name: 'Linen journal', why: 'For the one who writes everything down' },
  { name: 'Pour-over coffee set', why: 'A slow morning, ready when they are' },
  { name: 'Small olive tree', why: 'Something alive on the table' },
  { name: 'Soft wool throw', why: 'Warm, and easy to love' },
];

const SAMPLE_PEOPLE = ['Maya', 'Jordan', 'Sam'];

function firstName(name: string) {
  return (name || '').trim().split(/\s+/)[0] || 'them';
}

/**
 * Duolingo-style first run. Calendar connect is real; the beats after it reuse
 * TheaFigure (src/components/unwrapt2) and its CSS poses. Paywall is last and
 * uses the existing VIP purchase (Apple IAP on iOS, Stripe on the web).
 */
const MiddlewareOnboarding: React.FC<MiddlewareOnboardingProps> = ({ onComplete, preview = false }) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [params] = useSearchParams();
  const reduce = useReducedMotion();
  const price = useVipPrice();
  const native = isNativeApp();
  const iapMissing = native && !import.meta.env.VITE_REVENUECAT_IOS_API_KEY;

  const freeze = preview && params.get('still') === '1';
  const requestedBeat = params.get('beat') as Beat | null;
  const [screen, setScreen] = useState<Screen>(
    preview && params.get('at') === 'paywall' ? 'paywall'
      : preview && params.get('at') === 'story' ? 'story'
        : 'connect',
  );
  const [beat, setBeat] = useState<Beat>(requestedBeat && BEATS.includes(requestedBeat) ? requestedBeat : 'contacts');
  const [people, setPeople] = useState<string[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [buying, setBuying] = useState(false);
  const [booted, setBooted] = useState(preview);

  const shownPeople = useMemo(() => {
    const names = people.length ? people : SAMPLE_PEOPLE;
    return names.slice(0, 4).map((name, index) => ({
      name: firstName(name),
      tone: toneForIndex(index),
    }));
  }, [people]);

  const illustrative = people.length === 0;

  const persistPeople = useCallback(async (names: string[]) => {
    if (preview || !user?.id || names.length === 0) return;
    for (const name of names.slice(0, 8)) {
      await upsertDraftRecipient(user.id, {
        name,
        relationship: null,
        birthday: null,
        anniversary: null,
        interests: [],
        fromCalendar: true,
        sourceLabel: 'calendar',
      });
    }
    await setOnboardingStep(user.id, 'reveal');
  }, [preview, user?.id]);

  const beginStory = useCallback(async (names: string[]) => {
    setPeople(names);
    setBeat('contacts');
    setScreen('story');
    await persistPeople(names);
    void trackProductEvent('onboarding_step_viewed', { step: 'story' });
  }, [persistPeople]);

  const fetchGoogleEvents = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return [] as string[];
    const { data, error } = await supabase.functions.invoke('google-calendar', {
      body: { action: 'fetch_events' },
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    if (error) throw new Error(error.message || 'Could not read the calendar');
    const events = (data?.events || []) as Array<{ personName?: string }>;
    const unique = new Map<string, string>();
    for (const event of events) {
      const name = (event.personName || '').trim();
      if (!name) continue;
      unique.set(name.toLowerCase(), name);
    }
    return Array.from(unique.values());
  }, []);

  useEffect(() => {
    if (preview) return;
    let cancelled = false;
    (async () => {
      if (!user?.id) {
        setBooted(true);
        return;
      }
      try {
        const progress = await loadOnboardingProgress(user.id);
        if (cancelled) return;
        const names = progress.recipients.map((row) => row.name).filter(Boolean);
        if (params.get('calendar') === 'connected') {
          const found = await fetchGoogleEvents().catch(() => names);
          if (cancelled) return;
          void trackProductEvent('calendar_connected', {
            provider: 'google',
            people_found_count: found.length,
          });
          await beginStory(found.length ? found : names);
          return;
        }
        if (progress.step === 'subscription' || progress.step === 'done') {
          setPeople(names);
          setScreen('paywall');
        } else if (shouldResumeOnboarding(progress.step) && names.length) {
          setPeople(names);
          setScreen('story');
        }
      } catch (error) {
        console.error('Onboarding resume failed', error);
      } finally {
        if (!cancelled) setBooted(true);
      }
    })();
    return () => { cancelled = true; };
  }, [preview, user?.id, params, fetchGoogleEvents, beginStory]);

  useEffect(() => {
    if (preview || !booted || screen !== 'connect') return;
    void trackProductEvent('onboarding_step_viewed', { step: 'connect' });
  }, [preview, booted, screen]);

  useEffect(() => {
    if (preview || screen !== 'story') return;
    void trackProductEvent('onboarding_step_viewed', {
      step: `story_${beat}`,
      beat_index: BEATS.indexOf(beat),
    });
  }, [preview, screen, beat]);

  useEffect(() => {
    if (screen !== 'story' || reduce || freeze) return;
    const index = BEATS.indexOf(beat);
    if (index >= BEATS.length - 1) return;
    const timer = window.setTimeout(() => setBeat(BEATS[index + 1]), 3400);
    return () => window.clearTimeout(timer);
  }, [screen, beat, reduce]);

  const connectGoogle = async () => {
    if (preview) {
      await beginStory(SAMPLE_PEOPLE);
      return;
    }
    void trackProductEvent('calendar_connect_started', { provider: 'google' });
    if (!user) {
      toast({ title: 'Sign in required', description: 'Please sign in again to connect your calendar.', variant: 'destructive' });
      return;
    }
    setConnecting(true);
    try {
      const { appOrigin, isNativeApp: nativeApp } = await import('@/lib/native');
      const { openExternalAuthUrl } = await import('@/lib/nativeBootstrap');
      const redirectUri = `${appOrigin()}/auth/calendar/callback`;
      try {
        sessionStorage.setItem('unwrapt_calendar_redirect_uri', redirectUri);
        sessionStorage.setItem('unwrapt_calendar_return_to', '/');
      } catch { /* ignore */ }
      let { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        const refreshed = await supabase.auth.refreshSession();
        session = refreshed.data.session;
      }
      if (!session?.access_token) throw new Error('Please sign in again.');
      const { data, error } = await supabase.functions.invoke('google-calendar', {
        body: { action: 'get_auth_url', redirectUri },
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (error) throw new Error(error.message || 'Could not start calendar connect');
      const authUrl = data && typeof data === 'object' ? (data as { authUrl?: string }).authUrl : null;
      if (!authUrl) throw new Error('No authorization URL returned.');
      const destination = withAccountPicker(authUrl);
      if (nativeApp()) {
        await openExternalAuthUrl(destination);
        setConnecting(false);
      } else {
        window.location.assign(destination);
      }
    } catch (error) {
      toast({
        title: 'Connection failed',
        description: error instanceof Error ? error.message : 'Try again in a moment.',
        variant: 'destructive',
      });
      setConnecting(false);
    }
  };

  const connectDeviceCalendar = async () => {
    if (preview) {
      await beginStory(SAMPLE_PEOPLE);
      return;
    }
    void trackProductEvent('calendar_connect_started', { provider: 'device' });
    setConnecting(true);
    try {
      const occasions = await readAppleCalendar();
      const names = uniqueNames(occasions);
      void trackProductEvent('calendar_connected', {
        provider: 'device',
        people_found_count: names.length,
      });
      await beginStory(names);
    } catch (error) {
      const denied = error instanceof BirthdaySourceError && error.reason === 'denied';
      toast({
        title: denied ? 'Calendar access is off' : 'Could not read the calendar',
        description: denied ? 'You can continue and add people later.' : 'Try Google Calendar, or continue without connecting.',
        variant: 'destructive',
      });
    } finally {
      setConnecting(false);
    }
  };

  const advance = async () => {
    const index = BEATS.indexOf(beat);
    if (beat === 'contacts' && canReadDevice() && !preview) {
      try {
        const contacts = uniqueNames(await readDeviceContacts());
        if (contacts.length) {
          const merged = Array.from(new Set([...people, ...contacts]));
          setPeople(merged);
          void persistPeople(merged);
        }
      } catch {
        /* A denied contacts prompt still continues the story. */
      }
    }
    if (index < BEATS.length - 1) {
      setBeat(BEATS[index + 1]);
      return;
    }
    if (!preview && user?.id) await setOnboardingStep(user.id, 'subscription');
    setScreen('paywall');
    void trackProductEvent('onboarding_step_viewed', { step: 'subscription' });
  };

  const subscribe = async () => {
    if (preview) {
      toast({ title: 'Preview', description: 'Purchases run in the signed-in app.' });
      return;
    }
    setBuying(true);
    try {
      localStorage.setItem('onboardingPaymentFlow', 'true');
      localStorage.setItem('unwrapt_checkout_source', 'onboarding');
      void trackProductEvent('onboarding_subscription_checkout_started', { people_count: people.length });
      const result = await purchaseVipSubscription();
      if (result.cancelled) {
        setBuying(false);
        return;
      }
      if (!result.success) throw new Error(result.error || 'Checkout failed');
      if (result.checkoutUrl) {
        window.location.href = result.checkoutUrl;
        return;
      }
      window.location.href = '/payment/success?type=subscription';
    } catch (error) {
      toast({
        title: native ? 'Couldn’t complete purchase' : 'Couldn’t open checkout',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
      setBuying(false);
      await onComplete();
    }
  };

  if (!booted) {
    return (
      <MobileShell glow animate={false}>
        <div className="flex h-full flex-col items-center justify-center text-center">
          <TheaCharacter size="large" pose="thinking" speaking={false} />
          <Display className="mt-6 text-[28px]">One moment…</Display>
        </div>
      </MobileShell>
    );
  }

  if (screen === 'connect') {
    return (
      <MobileShell
        glow
        contentClassName="px-6 pt-14 pb-6 flex flex-col"
        footer={
          <>
            <PrimaryButton onClick={() => void connectGoogle()} disabled={connecting}>
              {connecting ? 'Connecting…' : 'Connect Google Calendar'}
            </PrimaryButton>
            {canReadDevice() && (
              <button
                type="button"
                className="mt-3 min-h-11 w-full text-[14px] font-semibold"
                style={{ color: U.ink }}
                disabled={connecting}
                onClick={() => void connectDeviceCalendar()}
              >
                Use the calendar on this iPhone
              </button>
            )}
            <button
              type="button"
              className="mt-2 min-h-11 w-full text-[13px] font-semibold"
              style={{ color: U.textSecondary }}
              onClick={() => {
                void trackProductEvent('calendar_skipped', {});
                void beginStory([]);
              }}
            >
              Continue without connecting
            </button>
          </>
        }
      >
        <Eyebrow>Step 1 · Calendar</Eyebrow>
        <TheaCharacter size="large" pose="welcome" bubble="Dates first. I’ll take it from there." />
        <Display className="mt-2 text-[34px]">Connect your calendar.</Display>
        <p className="mt-3 text-[16px] leading-6" style={{ color: U.textSecondary }}>
          Thea reads birthdays and anniversaries so the reminders are yours. Nothing on your calendar is changed.
        </p>
        <div className="mt-8 flex items-center gap-3 rounded-[18px] p-4" style={{ background: U.surface, border: `1px solid ${U.border}` }}>
          <CalendarHeart color={U.accent} aria-hidden="true" />
          <p className="text-[14px] leading-5" style={{ color: U.inkSoft }}>
            Contacts, scheduled gifts, and a thank-you come next — then membership.
          </p>
        </div>
      </MobileShell>
    );
  }

  if (screen === 'paywall') {
    return (
      <MobileShell
        glow
        contentClassName="px-6 pt-12 pb-6 flex flex-col"
        footer={
          <>
            <PrimaryButton onClick={() => void subscribe()} disabled={buying}>
              {buying ? (native ? 'Starting purchase…' : 'Opening checkout…') : `Start membership · ${price}/month`}
            </PrimaryButton>
            <SubscriptionTerms price={price} onRestored={() => { window.location.href = '/payment/success?type=subscription'; }} />
          </>
        }
      >
        <Eyebrow>Membership</Eyebrow>
        <TheaCharacter size="large" pose="gift" bubble="I’ll remember. You stay in charge." />
        <Display className="mt-2 text-[32px]">Thea, on every occasion.</Display>
        <p className="mt-3 text-[15px] leading-6" style={{ color: U.textSecondary }}>
          {price} a month. Calendar, contacts, reminders, wish lists, and gift ideas that open in the store. Unwrapt does not buy them for you.
        </p>
        <ul className="mt-6 grid gap-2">
          {['Occasion reminders before the date', 'Curated picks for the people you add', 'You approve, then shop the link'].map((line) => (
            <li key={line} className="flex items-center gap-2 rounded-[14px] px-3 py-3 text-[14px]" style={{ background: U.surface }}>
              <Sparkles size={16} color={U.accent} aria-hidden="true" />
              {line}
            </li>
          ))}
        </ul>
        {iapMissing && (
          <p className="mt-4 text-[12px] leading-5" style={{ color: U.accent }}>
            In-app purchases need VITE_REVENUECAT_IOS_API_KEY and the App Store product unwrapt_vip_monthly at the existing price ({price}/month). This build cannot charge until that product is in App Store Connect.
          </p>
        )}
      </MobileShell>
    );
  }

  const beatIndex = BEATS.indexOf(beat);
  return (
    <MobileShell
      glow
      contentClassName="px-6 pt-8 pb-4 flex flex-col"
      footer={
        <PrimaryButton onClick={() => void advance()}>
          {beat === 'tagline' ? 'Continue' : 'Next'}
        </PrimaryButton>
      }
    >
      <div className="mb-4 flex gap-1.5" aria-hidden="true">
        {BEATS.map((id, index) => (
          <span
            key={id}
            className="h-1.5 flex-1 rounded-full"
            style={{ background: index <= beatIndex ? U.accent : 'rgba(42,37,32,0.12)' }}
          />
        ))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div
          key={beat}
          initial={reduce ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? undefined : { opacity: 0, y: -12 }}
          transition={{ duration: 0.35 }}
        >
          <StoryBeat beat={beat} people={shownPeople} illustrative={illustrative} />
        </motion.div>
      </AnimatePresence>
    </MobileShell>
  );
};

function uniqueNames(occasions: FoundOccasion[]) {
  const unique = new Map<string, string>();
  for (const occasion of occasions) {
    const name = occasion.personName?.trim();
    if (!name) continue;
    unique.set(name.toLowerCase(), name);
  }
  return Array.from(unique.values());
}

const StoryBeat: React.FC<{
  beat: Beat;
  people: Array<{ name: string; tone: string }>;
  illustrative: boolean;
}> = ({ beat, people, illustrative }) => {
  const reduce = useReducedMotion();
  if (beat === 'contacts') {
    return (
      <>
        <TheaCharacter size="medium" pose="welcome" bubble="They’re in." />
        <Eyebrow className="mt-2">Contacts synced</Eyebrow>
        <Display className="mt-2 text-[32px]">The people you care about.</Display>
        <p className="mt-2 text-[15px] leading-6" style={{ color: U.textSecondary }}>
          {illustrative
            ? 'A preview of how contacts land. Connect a calendar anytime to use your own.'
            : 'Pulled from your calendar. I’ll keep an eye on their dates.'}
        </p>
        <div className="mt-5 grid gap-2">
          {people.map((person, index) => (
            <motion.div
              key={person.name}
              className="flex items-center gap-3 rounded-[16px] px-3 py-3"
              style={{ background: U.surface }}
              initial={reduce ? false : { opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: index * 0.12 }}
            >
              <PersonAvatar initials={initialsOf(person.name)} tone={person.tone} size={42} />
              <div>
                <p className="text-[15px] font-semibold">{person.name}</p>
                <p className="text-[12px]" style={{ color: U.muted }}>On your list</p>
              </div>
            </motion.div>
          ))}
        </div>
      </>
    );
  }

  if (beat === 'scheduled') {
    return (
      <>
        <TheaCharacter size="medium" pose="gift" bubble="Marked." />
        <Eyebrow className="mt-2">Gifts scheduled</Eyebrow>
        <Display className="mt-2 text-[32px]">A reminder, already on the calendar.</Display>
        <div className="mt-5 grid gap-2">
          {people.slice(0, 3).map((person, index) => (
            <motion.div
              key={person.name}
              className="flex items-center justify-between rounded-[16px] px-4 py-3"
              style={{ background: U.surface }}
              initial={reduce ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15 + index * 0.12 }}
            >
              <span className="text-[15px] font-semibold">{person.name}</span>
              <span className="font-mono text-[11px] uppercase tracking-[0.14em]" style={{ color: U.accent }}>Reminder set</span>
            </motion.div>
          ))}
        </div>
      </>
    );
  }

  if (beat === 'gifts') {
    return (
      <>
        <TheaCharacter size="compact" pose="surprised" reaction="sparkle" bubble="A few I’d pick." />
        <Eyebrow className="mt-1">Available gifts</Eyebrow>
        <Display className="mt-2 text-[30px]">Ideas, not a checkout.</Display>
        <div className="mt-4 grid gap-2">
          {STORY_GIFTS.map((gift, index) => (
            <motion.a
              key={gift.name}
              href={externalStoreUrl(gift.name)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => { event.preventDefault(); void openExternalStore(gift.name, null, 'onboarding_story'); }}
              className="flex items-center justify-between rounded-[16px] px-4 py-3"
              style={{ background: U.surface, border: `1px solid ${U.border}` }}
              initial={reduce ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.1 }}
            >
              <span>
                <span className="block text-[15px] font-semibold">{gift.name}</span>
                <span className="block text-[12px]" style={{ color: U.muted }}>{gift.why}</span>
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.14em]" style={{ color: U.accent }}>Amazon</span>
            </motion.a>
          ))}
        </div>
      </>
    );
  }

  if (beat === 'delivery') {
    const recipient = people[0]?.name || 'them';
    return (
      <>
        <Eyebrow>On its way</Eyebrow>
        <Display className="mt-2 text-[30px]">Thea sends it toward {recipient}.</Display>
        <div className="relative mt-6 flex items-end justify-between px-2" style={{ minHeight: 280 }}>
          <TheaCharacter size="medium" pose="gift" reaction="toss" speaking={false} />
          <motion.div
            aria-hidden="true"
            className="absolute left-[42%] top-8 flex h-14 w-14 items-center justify-center rounded-[16px] text-[26px]"
            style={{ background: U.accentSoft }}
            initial={reduce ? { x: 70, y: 20 } : { x: 0, y: 30, rotate: -8 }}
            animate={reduce ? { x: 70, y: 20 } : { x: 78, y: 36, rotate: 6 }}
            transition={{ duration: 1.4, ease: 'easeInOut' }}
          >
            <Sparkles color={U.accent} />
          </motion.div>
          <div className="mb-6 text-center">
            <PersonAvatar initials={initialsOf(recipient)} tone={people[0]?.tone || U.accent} size={64} />
            <p className="mt-2 text-[13px] font-semibold">{recipient}</p>
          </div>
        </div>
      </>
    );
  }

  if (beat === 'thanks') {
    const recipient = people[0]?.name || 'They';
    return (
      <>
        <TheaCharacter size="medium" pose="gift" reaction="clap" bubble="They loved it." />
        <motion.div
          className="mx-auto mt-2 max-w-[260px] rounded-[20px] px-4 py-3 text-center"
          style={{ background: U.ink, color: U.buttonText }}
          initial={reduce ? false : { scale: 0.92, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
        >
          <Heart className="mx-auto mb-1" size={16} color={U.accent} aria-hidden="true" />
          <p className="font-display text-[20px]">Thank you.</p>
          <p className="mt-1 text-[12px]" style={{ color: '#D8CFC1' }}>{recipient} sent it back.</p>
        </motion.div>
      </>
    );
  }

  return (
    <div className="pt-6 text-center">
      <TheaCharacter size="large" pose="welcome" bubble="That’s the whole job." />
      <Display className="mt-4 text-[36px] leading-[1.05]">Never forget a special occasion again</Display>
    </div>
  );
};

export default MiddlewareOnboarding;
