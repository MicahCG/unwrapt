/** Set only on the build you send to App Review. The password is not in the app. */
export const REVIEW_DEMO_EMAIL = (import.meta.env.VITE_REVIEW_DEMO_EMAIL || '').trim().toLowerCase();

export function isReviewDemoEmail(email: string): boolean {
  return Boolean(REVIEW_DEMO_EMAIL) && email.trim().toLowerCase() === REVIEW_DEMO_EMAIL;
}
