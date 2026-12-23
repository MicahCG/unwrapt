import { trackProductEvent } from '@/lib/productAnalytics';

/**
 * PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
 *
 * Unwrapt does not hold money, keep a stored balance, reserve funds, or check out
 * on the user's behalf. Gift picks link out to a store. VIP subscription stays on
 * (Stripe on the web, Apple In-App Purchase in the iOS app).
 *
 * Flip this to true to restore wallet, credits, Goody checkout, reserved-funds
 * ordering, and top-ups. Do not drop the database tables.
 */
export const WALLET_CHECKOUT_ENABLED = false;

export const PHASE2_MARKER =
  'PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.';

export type GiftLinkPlacement =
  | 'onboarding_story'
  | 'recipient_detail'
  | 'thea_home'
  | 'thea_chat'
  | 'schedule_modal'
  | 'upcoming'
  | 'gift_details'
  | 'automation'
  | 'approval';

/** Amazon search for a curated pick. No affiliate tag — none is configured. */
export function externalStoreUrl(name: string, productUrl?: string | null): string {
  const direct = productUrl?.trim();
  if (direct && /^https?:\/\//i.test(direct)) return direct;
  const query = (name || 'gift').trim();
  return `https://www.amazon.com/s?k=${encodeURIComponent(query)}`;
}

export async function openExternalStore(
  name: string,
  productUrl?: string | null,
  placement?: GiftLinkPlacement,
): Promise<void> {
  const url = externalStoreUrl(name, productUrl);
  let storeHost = 'www.amazon.com';
  try {
    storeHost = new URL(url).hostname;
  } catch {
    /* keep the default store host */
  }
  void trackProductEvent('gift_link_clicked', {
    placement: placement || 'unknown',
    store_host: storeHost,
  });
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url });
      return;
    }
  } catch (error) {
    console.warn('In-app browser unavailable, opening a new tab', error);
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
