# Communications audit: email, notifications, Thea (2026-12-28)

Sources: `main` @ fa0828f (this branch is behind it), plus read-only queries on prod (`cron.job`, `notification_queue`, `profiles`).

## 1. Architecture today

- One sender: `send-notification-email` (Resend, `notifications@unwrapt.io`). Every other function calls it with `{type, recipientEmail, userName, data}`. Branded wrapper in `_shared/emailLayout.ts`.
- Two other Resend senders bypass it: `send-support-email` (from `support@unwrapt.com`, a different domain) and `send-account-deletion-request` (from `onboarding@resend.dev`, Resend's sandbox sender).
- Triggers are scattered across 9 functions + 3 cron jobs. No central registry of events, no central preference check, no central dedup.
- Preferences: only `profiles.email_reminders` and `profiles.marketing_emails`, both default true (all 102 users have both on). Settings UI exposes the same two toggles.
- Dedup: only `send-occasion-reminders` and `send-gift-tips` use `notification_queue`. Everything else relies on ad-hoc counters (e.g. `address_reminder_sent`) or webhook idempotency.
- Channels: email only. No push (iOS app exists, no APNs/Capacitor push wired), no SMS, no in-app inbox (`/notifications` redirects to `/settings`).
- Thea: reactive only (`thea-chat`). Nothing proactive, no email in Thea's voice except a `theaNote` snippet inside templates.

## 2. Event inventory (email types)

| Type | Fired by | Trigger | Gate |
|---|---|---|---|
| gift_scheduled | stripe-webhook, verify-payment | paid gift | transactional |
| order_placed | process-gift-fulfillment | Goody order success (all routes) | transactional |
| gift_sent | goody-webhook | order.shipped | transactional |
| gift_delivered | goody-webhook | delivered | transactional |
| order_cancelled | goody-webhook | cancelled | transactional |
| goody_balance_low | `_shared/goodyBalance.ts` | Goody balance low, to admins | ops |
| funds_reserved | process-automation-lifecycle | 14d before | transactional |
| gift_confirmed_with_address / _need_address | confirm-gift, lifecycle | user confirms | transactional |
| address_confirmation_reminder / address_escalation | lifecycle | day 3 / deadline | transactional |
| automation_failed, gift_expired | lifecycle | failure / expiry | transactional |
| low_wallet_balance, auto_reload_success/failed | lifecycle, trigger-auto-reload, stripe-webhook | wallet events | transactional |
| trial_ending, trial_ended, subscription_cancelled | stripe-webhook | Stripe events | transactional |
| occasion_reminder | send-occasion-reminders (daily 13:00 UTC) | 7d before | `email_reminders` |
| gift_tips_digest | send-gift-tips (Mon 14:00 UTC) | upcoming occasion, no gift | `marketing_emails`, 14d cooldown |
| recipient_added, automation_enabled, automation_paused, gift_ready_to_ship, address_confirmation_request, gift_tip, gift_idea_reminder | none | template exists, nothing sends it | dead |

## 3. Findings (prod vs repo)

1. **`process-automation-lifecycle-daily` is inactive in prod.** This job drives funds reserved, address requests/reminders/escalation, nightly ordering and expiry. May be deliberate (wallet checkout was disabled for the App Store launch); confirm, because with it off, ~10 email types cannot fire.
2. **Undocumented cron `check-upcoming-gifts`** runs `check_upcoming_gift_events()` daily, not in any migration. It has written 67 `upcoming_event_reminder` rows (latest 2026-12-26) that stay `pending` forever. Nothing consumes `notification_queue.status='pending'`. Two stale `trial_ending` and one `automation_enabled` rows from 2025-12-02 are also stuck.
3. **Dead templates** (7 types above) plus a duplicate `case 'goody_balance_low'` in the subject switch.
4. **Sender fragmentation**: three different from-addresses across two domains, one on `resend.dev`.
5. **Overlap risk**: `occasion_reminder` (7d, daily) and `gift_tips_digest` (45d lookahead, weekly) can both hit the same person for the same birthday; no shared per-user frequency cap.
6. **Preferences too coarse**: two booleans can't express "orders yes, tips no" for order/delivery issues vs. nudges. Transactional mail correctly ignores them, but this is implicit in code.
7. **Cron auth**: schedules call functions with the anon JWT inline in migrations. Verify `verify_jwt` / internal-secret checks on the cron-targeted functions so they can't be triggered publicly.
8. Logging: sends are not recorded (no `email_log`), so "did X get the shipped email?" can't be answered without Resend's dashboard.

## 4. Proposed model

Every message = **event + audience + channel(s) + timing rule + gate + content builder**.

Categories (drive preferences and footer behavior):
- `transactional` (order placed/shipped/delivered/issue, payment, wallet, account): always send, no unsubscribe.
- `reminder` (occasion, address needed): `email_reminders`.
- `discovery` (gift ideas, interest-based tips): `marketing_emails`.
- `reactivation` (dormant users, unfinished setup, post-order feedback): `marketing_emails`, strict caps.
- `ops` (admin alerts).

Planned pieces:
1. `_shared/notificationRegistry.ts`: one table of event -> category, channels, cooldown, priority, template. Replaces the switch-scatter and gives a single place to see what exists.
2. `notification_events` table (log + dedup key `(user_id, type, entity_id)`); replaces ad-hoc dedup and `notification_queue` pending semantics. Doubles as the audit trail.
3. Dispatcher `notify(event)`: checks category preference, dedup, per-user frequency cap (e.g. max 1 non-transactional/3 days), quiet hours by recipient timezone, then fans out to channels.
4. Channels behind one interface: email now; in-app inbox (Thea home feed) next; push (APNs via Capacitor) later; SMS only if justified.
5. Dynamic content inputs: interests, days to occasion, order state, past picks, Thea conversation memory.

## 5. Events to add (roadmap)

Lifecycle: welcome (Thea intro + "add first person"), incomplete setup nudge (no recipient after 24h/3d), calendar-import follow-up.
Order: order issue / delayed / address problem, delivery check-in + feedback ask 2-3 days after delivered, reorder prompt next year.
Reactivation: dormant 30/60 days with upcoming occasion, post-occasion "how did it land?", lapsed trial win-back, seasonal (Valentine's, Mother's Day, holidays) with lead-time based on shipping.
Thea-voiced: proactive digest "3 birthdays this month" (in-app first, email second).
Account: unsubscribe/preferences link in every non-transactional email (one-click).

## 6. Suggested order of work

1. Decide on the inactive lifecycle cron + clean stuck `pending` rows and the orphan cron/function (small, high value).
2. Registry + `notification_events` log, migrate existing 20 live types without changing copy.
3. Per-category preferences + unsubscribe link.
4. Delete/revive dead templates; unify sender addresses.
5. New events (welcome, feedback, order issue) then reactivation, then in-app/push channels.

## 7. Progress (branch feat/notification-registry)

Done in code (not deployed, migration not applied):
- `_shared/notificationRegistry.ts`: every event with category, active/planned status, cooldown; pure `decide()` with tests.
- `_shared/notify.ts`: preference gate, de-dup, shared frequency cap (1 reminder/discovery email per user per 3 days; gift tips yield to reminders), send, and a row in `notification_events`.
- `send-occasion-reminders` and `send-gift-tips` now go through `notify()`.
- Removed unused templates: recipient_added, automation_enabled, automation_paused, gift_tip. Kept as `planned`: gift_ready_to_ship, address_confirmation_request, gift_idea_reminder.
- Fixed: the `goody_balance_low` email body was inside the subject switch (subject was the HTML, no body template).
- Migration `20261229090000_notification_events.sql`: new log table (backfilled from `notification_queue` so nothing re-sends), unschedules `check-upcoming-gifts`, drops `check_upcoming_gift_events()`, deletes the stuck pending queue rows.
- Wallet-era events (funds_reserved, low_wallet_balance, auto_reload_*) are flagged "wallet is being retired" in the registry; the lifecycle cron stays off.
