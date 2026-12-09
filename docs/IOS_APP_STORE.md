# Unwrapt iOS App Store launch

Capacitor shell around the existing React app. Bundle ID: **`io.unwrapt.app`**.

## Prerequisites (on a Mac with full Xcode)

1. Install [Xcode](https://developer.apple.com/xcode/) from the Mac App Store (not just Command Line Tools).
2. `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`
3. `sudo gem install cocoapods` (or `brew install cocoapods`)
4. Apple Developer Program membership ($99/yr).
5. RevenueCat account + App Store Connect app + auto-renewable subscription.

## Build & open in Xcode

```bash
cd Code/unwrapt
npm install
# Set VITE_REVENUECAT_IOS_API_KEY in .env before production builds
npm run ios
```

Then in Xcode:

1. Select your Team under Signing & Capabilities.
2. Confirm Associated Domains: `applinks:app.unwrapt.io`, `webcredentials:app.unwrapt.io`.
3. `TEAMID` in `public/.well-known/apple-app-site-association` is a placeholder until Apple enrollment finishes. Replace it with the 10-character Team ID, then redeploy the web app. Do not invent one.
4. Archive → Distribute → TestFlight / App Store.

## App Store Connect — VIP subscription

| Field | Value |
| --- | --- |
| Product ID | `unwrapt_vip_monthly` |
| Type | Auto-renewable subscription |
| Price | $4.99 / month (match web VIP) |
| Subscription group | Unwrapt VIP |

## RevenueCat

1. Create iOS app with bundle `io.unwrapt.app`.
2. Entitlement ID: **`vip`** (must match `VIP_ENTITLEMENT_ID` in `src/lib/iap.ts`).
3. Attach `unwrapt_vip_monthly` to a Monthly package in the current Offering.
4. Webhook URL: `https://<project>.supabase.co/functions/v1/revenuecat-webhook`
5. Authorization header: `Bearer <REVENUECAT_WEBHOOK_SECRET>` (same secret as Supabase secret).
6. Put the public iOS SDK key in `VITE_REVENUECAT_IOS_API_KEY` for production builds.

Deploy edge functions:

```bash
supabase functions deploy revenuecat-webhook
supabase functions deploy revenuecat-sync
supabase secrets set REVENUECAT_WEBHOOK_SECRET=your-secret
# Secret (sk_...) API key from RevenueCat › Project settings › API keys; revenuecat-sync
# uses it to confirm a purchase before granting VIP.
supabase secrets set REVENUECAT_SECRET_API_KEY=sk_xxxxxxxx
```

## OAuth / Universal Links checklist

- [ ] `https://app.unwrapt.io/.well-known/apple-app-site-association` is served as `application/json` (no `.json` extension). The file still contains the placeholder app id `TEAMID.io.unwrapt.app` until the Apple Team ID exists.
- [ ] Replace `TEAMID` with your Apple Team ID in that file after enrollment.
- [ ] Supabase Auth → redirect URLs include `https://app.unwrapt.io/**`.
- [ ] Google Cloud OAuth client includes `https://app.unwrapt.io/auth/calendar/callback`.
- [ ] Google Calendar edge function allows that redirect URI.

## Privacy Nutrition Labels (suggested)

| Data | Linked to user | Used for tracking | Purpose |
| --- | --- | --- | --- |
| Email | Yes | No | Account |
| Name | Yes | No | Account / gifting |
| Product interaction | Yes | No | App functionality |
| Purchase history | Yes | No | App functionality |
| Other user content (recipient notes) | Yes | No | App functionality |

Privacy policy URL: `https://www.unwrapt.io/privacy`

Support URL: `https://www.unwrapt.io/support` (same page as `/contact`). Email: support@unwrapt.io.

## App Review demo account

Password sign-in is hidden unless `VITE_REVIEW_DEMO_EMAIL` is set on the iOS build. It accepts only that address. The password is not in the repo.

1. In Supabase Auth, enable the Email provider and create the user with a password.
2. Set `profiles.subscription_tier` to `vip` and `subscription_status` to `active` for that user. After sign-in the app also calls `grant-vip`, which grants VIP only when the signed-in email matches the Supabase secret `REVIEW_DEMO_EMAIL` (same address as `VITE_REVIEW_DEMO_EMAIL`). Set that secret before relying on the call:
   `supabase secrets set REVIEW_DEMO_EMAIL=review@unwrapt.io`
3. `grant-vip` has `verify_jwt = true`. The public anon key still reaches the function, and the function rejects it. Internal scripts must send `Authorization: Bearer <service role key>`. Stripe and RevenueCat do not use this function; they update `profiles` from their own webhooks.
4. Set `VITE_REVIEW_DEMO_EMAIL` to that address for the archive.
5. Paste the email and password into App Store Connect review notes. Do not commit the password.

## Sign in with Apple revocation

`delete-account` revokes the Apple token when these Supabase secrets are set. If any of the first three is missing, deletion still completes and revocation is skipped.

```bash
supabase secrets set APPLE_TEAM_ID=YOUR_TEAM_ID
supabase secrets set APPLE_KEY_ID=YOUR_KEY_ID
supabase secrets set APPLE_CLIENT_ID=io.unwrapt.app
supabase secrets set APPLE_PRIVATE_KEY="$(cat AuthKey_XXXX.p8)"
supabase functions deploy delete-account
```

`APPLE_TEAM_ID` is the same placeholder until enrollment: do not guess it.

## Local reminders

The iOS app asks for notification permission and schedules an on-device reminder at 9:00 the day before a saved birthday or anniversary. No push server is involved.

## Review notes (paste into App Store Connect)

```
Unwrapt is a gifting concierge. It does not hold money or check out for the user.

Support: https://www.unwrapt.io/support (support@unwrapt.io)

Login: On the sign-in screen, tap "App Review sign-in".
Email: <the VITE_REVIEW_DEMO_EMAIL you configured>
Password: <the password you set in Supabase, not in git>
That account is already VIP, so the paywall opens into the app.

Subscription: VIP is an auto-renewable IAP (unwrapt_vip_monthly, $4.99/month, entitlement vip) via RevenueCat/StoreKit. Digital membership is IAP-only in the iOS app.
Gifts: Curated ideas open in the store (Amazon search) inside the in-app browser. Unwrapt does not place the order or store a gift balance.
Calendar: Optional. Reads birthdays and anniversaries. Nothing in the calendar is changed.
Contacts: Optional on iOS, to find birthdays. Contacts are not changed or sold.
Notifications: Optional local reminders the day before a saved occasion.
Account deletion: Settings → Delete account. Also cancel the Apple subscription in Settings › Apple ID › Subscriptions.
```

## Screenshots

Capture on iPhone 15 Pro Max (6.7") and iPhone 14/15 (6.1"):

1. Thea / home briefing
2. Manual calendar + people
3. Onboarding / interest discovery
4. Subscribe / VIP paywall
5. Recipient detail

## Monetization split

| Surface | Billing |
| --- | --- |
| iOS VIP membership | Apple IAP (`unwrapt_vip_monthly`, entitlement `vip`) |
| Web VIP membership | Stripe (`VIP_MONTHLY_AMOUNT_LABEL` in `src/lib/stripe.ts`, currently $4.99) |
| Gift wallet / Goody checkout | Disabled for this launch (`WALLET_CHECKOUT_ENABLED` in `src/lib/middlewareLaunch.ts`) |

Both VIP paths set `profiles.subscription_tier = 'vip'`. Gift picks open an external store. No affiliate tag is configured.
