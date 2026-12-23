import { supabase } from '@/integrations/supabase/client';
import { APP_ORIGIN } from '@/seo/site';

type AnalyticsProperty = string | number | boolean | null;
type AnalyticsProperties = Record<string, AnalyticsProperty>;

type AnalyticsPayload = {
  event_id: string;
  event_name: string;
  anonymous_id: string;
  session_id: string;
  user_id: string | null;
  client_created_at: string;
  page_path: string;
  referrer_host: string | null;
  properties: AnalyticsProperties;
  experiment_key: string | null;
  variant: string | null;
};

type QueuedAnalyticsEvent = {
  payload: AnalyticsPayload;
  attempts: number;
  queuedAt: number;
};

export type AttributionTouch = {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  fbclid_present?: boolean;
};

const ANONYMOUS_ID_KEY = 'unwrapt_anonymous_id';
const SESSION_ID_KEY = 'unwrapt_session_id';
const OPT_OUT_KEY = 'unwrapt_analytics_opt_out';
const RETRY_QUEUE_KEY = 'unwrapt_analytics_retry_queue_v1';
const ATTRIBUTION_FIRST_KEY = 'unwrapt_attribution_first';
const ATTRIBUTION_LAST_KEY = 'unwrapt_attribution_last';
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
const MAX_PROPERTY_COUNT = 32;
const MAX_STRING_LENGTH = 160;
const MAX_QUEUED_EVENTS = 25;
const MAX_RETRY_ATTEMPTS = 3;
const MAX_QUEUE_AGE_MS = 24 * 60 * 60 * 1000;
const ANONYMOUS_ID_PATTERN = /^[A-Za-z0-9._-]{8,80}$/;

let retryInProgress = false;

const createId = () => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

const getStoredId = (storage: Storage, key: string) => {
  const existing = storage.getItem(key);
  if (existing) return existing;

  const value = createId();
  storage.setItem(key, value);
  return value;
};

const readSearchParams = () => {
  if (typeof window === 'undefined') return new URLSearchParams();
  return new URLSearchParams(window.location.search);
};

const clip = (value: string) => value.trim().slice(0, MAX_STRING_LENGTH);

const readTouch = (key: string): AttributionTouch => {
  try {
    const stored = window.localStorage.getItem(key);
    if (!stored) return {};
    const parsed = JSON.parse(stored) as AttributionTouch;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const writeTouch = (key: string, touch: AttributionTouch) => {
  window.localStorage.setItem(key, JSON.stringify(touch));
};

const touchFromParams = (params: URLSearchParams): AttributionTouch => {
  const touch: AttributionTouch = {};
  for (const key of UTM_KEYS) {
    const value = params.get(key);
    if (value) touch[key] = clip(value);
  }
  if (params.get('fbclid')) touch.fbclid_present = true;
  return touch;
};

const hasTouchValues = (touch: AttributionTouch) =>
  UTM_KEYS.some((key) => Boolean(touch[key])) || touch.fbclid_present === true;

/** Adopt a marketing-site anonymous id when this origin does not have one yet. */
export const adoptAnonymousIdFromUrl = () => {
  if (typeof window === 'undefined') return;

  const params = readSearchParams();
  const uid = params.get('uid');
  if (!uid || !ANONYMOUS_ID_PATTERN.test(uid)) return;

  if (!window.localStorage.getItem(ANONYMOUS_ID_KEY)) {
    window.localStorage.setItem(ANONYMOUS_ID_KEY, uid);
  }

  params.delete('uid');
  const next = `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', next);
};

/**
 * Persist first-touch and last-touch campaign parameters from the current URL.
 * UTMs cannot go in page_path, so they live in localStorage and event properties.
 */
export const captureAttribution = () => {
  if (typeof window === 'undefined') return;

  adoptAnonymousIdFromUrl();

  const incoming = touchFromParams(readSearchParams());
  if (!hasTouchValues(incoming)) return;

  const first = readTouch(ATTRIBUTION_FIRST_KEY);
  if (!hasTouchValues(first)) writeTouch(ATTRIBUTION_FIRST_KEY, incoming);
  writeTouch(ATTRIBUTION_LAST_KEY, incoming);
};

export const getAttributionProperties = (): AnalyticsProperties => {
  if (typeof window === 'undefined') return {};

  const last = readTouch(ATTRIBUTION_LAST_KEY);
  const properties: AnalyticsProperties = {};
  for (const key of UTM_KEYS) {
    if (last[key]) properties[key] = last[key] as string;
  }
  if (typeof last.fbclid_present === 'boolean') {
    properties.fbclid_present = last.fbclid_present;
  }
  return properties;
};

/** Marketing-site links to the app carry saved UTMs and the anonymous id. */
export const appEntryUrl = (base: string = APP_ORIGIN) => {
  if (typeof window === 'undefined') return base;

  captureAttribution();
  const url = new URL(base, window.location.origin);
  if (!analyticsAllowed()) return url.toString();

  const last = readTouch(ATTRIBUTION_LAST_KEY);
  for (const key of UTM_KEYS) {
    if (last[key]) url.searchParams.set(key, last[key] as string);
  }
  url.searchParams.set('uid', getAnonymousId());
  return url.toString();
};

export const getAnonymousId = () => {
  if (typeof window === 'undefined') return 'server';
  adoptAnonymousIdFromUrl();
  return getStoredId(window.localStorage, ANONYMOUS_ID_KEY);
};

const getSessionId = () => {
  if (typeof window === 'undefined') return 'server';
  return getStoredId(window.sessionStorage, SESSION_ID_KEY);
};

export const analyticsAllowed = () => {
  if (typeof window === 'undefined') return false;

  const navigatorWithPrivacy = navigator as Navigator & {
    globalPrivacyControl?: boolean;
  };

  return (
    window.localStorage.getItem(OPT_OUT_KEY) !== 'true' &&
    navigatorWithPrivacy.globalPrivacyControl !== true
  );
};

const cleanProperties = (properties: AnalyticsProperties) =>
  Object.fromEntries(
    Object.entries(properties)
      .filter(([key]) => !/email|name|phone|address|token|code|secret/i.test(key))
      .slice(0, MAX_PROPERTY_COUNT)
      .map(([key, value]) => [
        key,
        typeof value === 'string' ? value.slice(0, MAX_STRING_LENGTH) : value,
      ]),
  );

const getReferrerHost = () => {
  if (!document.referrer) return null;

  try {
    return new URL(document.referrer).hostname;
  } catch {
    return null;
  }
};

const getSafePagePath = () => window.location.pathname || '/';

const readRetryQueue = (): QueuedAnalyticsEvent[] => {
  try {
    const stored = window.localStorage.getItem(RETRY_QUEUE_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    if (!Array.isArray(parsed)) return [];

    const cutoff = Date.now() - MAX_QUEUE_AGE_MS;
    return parsed
      .filter(
        (event): event is QueuedAnalyticsEvent =>
          Boolean(event?.payload?.event_id) &&
          typeof event.queuedAt === 'number' &&
          event.queuedAt >= cutoff &&
          Number.isInteger(event.attempts) &&
          event.attempts < MAX_RETRY_ATTEMPTS,
      )
      .slice(-MAX_QUEUED_EVENTS);
  } catch {
    return [];
  }
};

const writeRetryQueue = (queue: QueuedAnalyticsEvent[]) => {
  if (queue.length === 0) {
    window.localStorage.removeItem(RETRY_QUEUE_KEY);
    return;
  }

  window.localStorage.setItem(
    RETRY_QUEUE_KEY,
    JSON.stringify(queue.slice(-MAX_QUEUED_EVENTS)),
  );
};

const queueForRetry = (payload: AnalyticsPayload, attempts = 0) => {
  const queue = readRetryQueue();
  const existingIndex = queue.findIndex(
    (event) => event.payload.event_id === payload.event_id,
  );
  const queuedEvent = { payload, attempts, queuedAt: Date.now() };

  if (existingIndex >= 0) queue[existingIndex] = queuedEvent;
  else queue.push(queuedEvent);

  writeRetryQueue(queue);
};

const insertPayload = async (payload: AnalyticsPayload) => {
  const { error } = await supabase
    .from('product_analytics_events' as never)
    .insert(payload as never);

  if (!error || error.code === '23505') return true;

  console.warn('Product analytics delivery failed', {
    eventName: payload.event_name,
    eventId: payload.event_id,
    reason: error.code || 'unknown',
  });
  return false;
};

export const retryQueuedAnalyticsEvents = async () => {
  if (!analyticsAllowed() || retryInProgress) return;

  const queue = readRetryQueue();
  if (queue.length === 0) return;

  retryInProgress = true;
  const remaining: QueuedAnalyticsEvent[] = [];

  try {
    for (const event of queue) {
      const recorded = await insertPayload(event.payload);
      if (!recorded && event.attempts + 1 < MAX_RETRY_ATTEMPTS) {
        remaining.push({ ...event, attempts: event.attempts + 1 });
      }
    }
    writeRetryQueue(remaining);
  } finally {
    retryInProgress = false;
  }
};

export const trackProductEvent = async (
  eventName: string,
  properties: AnalyticsProperties = {},
  experiment?: { key: string; variant: string },
) => {
  if (!analyticsAllowed()) return false;

  captureAttribution();

  const { data } = await supabase.auth.getSession();
  const merged = cleanProperties({
    ...getAttributionProperties(),
    host: window.location.hostname,
    ...properties,
  });
  const payload: AnalyticsPayload = {
    event_id: createId(),
    event_name: eventName,
    anonymous_id: getAnonymousId(),
    session_id: getSessionId(),
    user_id: data.session?.user.id ?? null,
    client_created_at: new Date().toISOString(),
    page_path: getSafePagePath(),
    referrer_host: getReferrerHost(),
    properties: merged,
    experiment_key: experiment?.key ?? null,
    variant: experiment?.variant ?? null,
  };

  void import('@/lib/metaPixel').then(({ mirrorProductEventToMeta }) => {
    mirrorProductEventToMeta(eventName, merged);
  });

  const recorded = await insertPayload(payload);
  if (!recorded) queueForRetry(payload);
  else void retryQueuedAnalyticsEvents();

  return recorded;
};

export const trackPageView = (path: string) =>
  trackProductEvent('page_viewed', { path: path.split(/[?#]/, 1)[0] || '/' });

export const trackRecipientAdded = (source: 'calendar' | 'contacts' | 'manual') =>
  trackProductEvent('recipient_added', { source });

const SIGNUP_WINDOW_MS = 10 * 60 * 1000;

export const maybeTrackSignupCompleted = (user: {
  id: string;
  created_at?: string;
  app_metadata?: { provider?: string };
  identities?: Array<{ provider?: string }> | null;
}) => {
  if (!analyticsAllowed() || typeof window === 'undefined') return;

  const createdAt = user.created_at ? Date.parse(user.created_at) : NaN;
  if (!Number.isFinite(createdAt) || Date.now() - createdAt > SIGNUP_WINDOW_MS) return;

  const dedupeKey = `unwrapt_signup_completed:${user.id}`;
  if (window.localStorage.getItem(dedupeKey) === 'true') return;
  window.localStorage.setItem(dedupeKey, 'true');

  const provider =
    user.app_metadata?.provider ||
    user.identities?.[0]?.provider ||
    'unknown';

  void trackProductEvent('signup_completed', { provider });
};
