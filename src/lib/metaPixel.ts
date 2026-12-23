import { isNativeApp } from '@/lib/native';
import { analyticsAllowed } from '@/lib/productAnalytics';

type MetaStandardEvent =
  | 'PageView'
  | 'CompleteRegistration'
  | 'InitiateCheckout'
  | 'Subscribe';

type MetaParams = Record<string, string | number | boolean>;

declare global {
  interface Window {
    fbq?: MetaFbq;
    _fbq?: MetaFbq;
  }
}

type MetaFbq = {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  loaded: boolean;
  version: string;
  push: MetaFbq;
};

const PIXEL_SCRIPT_SRC = 'https://connect.facebook.net/en_US/fbevents.js';

let pixelInitialized = false;

export const getMetaPixelId = () =>
  ((import.meta as ImportMeta & { env?: { VITE_META_PIXEL_ID?: string } }).env?.VITE_META_PIXEL_ID || '').trim();

/** Pixel ID, analytics consent, and a web (not Capacitor) runtime are all required. */
export const canLoadMetaPixel = (pixelId: string, analyticsOk: boolean, native: boolean) =>
  Boolean(pixelId) && analyticsOk && !native;

export const shouldLoadMetaPixel = () =>
  canLoadMetaPixel(getMetaPixelId(), analyticsAllowed(), isNativeApp());

const installFbqStub = () => {
  if (window.fbq) return;

  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue.push(args);
  } as MetaFbq;

  fbq.queue = [];
  fbq.loaded = true;
  fbq.version = '2.0';
  fbq.push = fbq;
  window.fbq = fbq;
  if (!window._fbq) window._fbq = fbq;

  const script = document.createElement('script');
  script.async = true;
  script.src = PIXEL_SCRIPT_SRC;
  const firstScript = document.getElementsByTagName('script')[0];
  firstScript?.parentNode?.insertBefore(script, firstScript);
};

/** Load the Meta Pixel once, only on the web when an id is configured and analytics is allowed. */
export const loadMetaPixel = () => {
  if (typeof window === 'undefined' || pixelInitialized) return false;
  if (!shouldLoadMetaPixel()) return false;

  const pixelId = getMetaPixelId();
  installFbqStub();
  // Keep automatic advanced matching and extra button-click collection off.
  window.fbq?.('set', 'autoConfig', false, pixelId);
  window.fbq?.('init', pixelId);
  pixelInitialized = true;
  return true;
};

const withPixel = (send: () => void) => {
  if (!shouldLoadMetaPixel()) return;
  loadMetaPixel();
  send();
};

export const trackMetaStandard = (event: MetaStandardEvent, params?: MetaParams) => {
  withPixel(() => {
    if (params) window.fbq?.('track', event, params);
    else window.fbq?.('track', event);
  });
};

export const trackMetaCustom = (event: string, params?: MetaParams) => {
  withPixel(() => {
    if (params) window.fbq?.('trackCustom', event, params);
    else window.fbq?.('trackCustom', event);
  });
};

const metaSafeParams = (properties: Record<string, string | number | boolean | null>): MetaParams => {
  const params: MetaParams = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value === null) continue;
    if (/email|name|phone|address|token|code|secret/i.test(key)) continue;
    params[key] = value;
  }
  return params;
};

/** Map first-party funnel events onto Meta standard or custom events. */
export const mirrorProductEventToMeta = (
  eventName: string,
  properties: Record<string, string | number | boolean | null> = {},
) => {
  if (!shouldLoadMetaPixel()) return;

  const params = metaSafeParams(properties);

  switch (eventName) {
    case 'page_viewed':
      trackMetaStandard('PageView');
      return;
    case 'landing_cta_clicked':
      trackMetaCustom('LandingCtaClicked', params);
      return;
    case 'auth_started':
      trackMetaCustom('AuthStarted', params);
      return;
    case 'signup_completed':
      trackMetaStandard('CompleteRegistration', params);
      return;
    case 'calendar_connected':
      trackMetaCustom('CalendarConnected', params);
      return;
    case 'recipient_added':
      trackMetaCustom('RecipientAdded', params);
      return;
    case 'gift_link_clicked':
      trackMetaCustom('GiftLinkClicked', params);
      return;
    case 'onboarding_subscription_checkout_started':
    case 'subscribe_gate_checkout_started':
      trackMetaStandard('InitiateCheckout', params);
      return;
    case 'subscription_completed':
      trackMetaStandard('Subscribe', { ...params, value: 4.99, currency: 'USD' });
      return;
    default:
      return;
  }
};
