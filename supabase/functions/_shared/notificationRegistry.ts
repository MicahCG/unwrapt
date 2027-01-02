// Single source of truth for every message Unwrapt can send.
//
// Each event declares its category (which decides the preference gate and
// whether it counts against the per-user frequency cap), its lifecycle status,
// and how long before the same entity may be messaged again. Add a new event
// here first; `notify()` (see notify.ts) enforces the rules for all of them.

export type Category =
  | "transactional" // order/payment/account facts: always sent, never capped
  | "reminder" //      gated on profiles.email_reminders
  | "discovery" //     gated on profiles.marketing_emails, frequency capped
  | "reactivation" //  gated on profiles.marketing_emails, frequency capped
  | "ops"; //          internal/admin alerts

export type EventStatus =
  | "active" //  wired up and sending in production
  | "planned"; // template/idea kept on purpose, nothing sends it yet

export interface EventDef {
  category: Category;
  status: EventStatus;
  /** Don't send the same (user, type, entity) again within this many days. 0 = every time. */
  cooldownDays: number;
  note?: string;
}

export const EVENTS = {
  // Orders & payments
  gift_scheduled: { category: "transactional", status: "active", cooldownDays: 365, note: "once per entity; blocks webhook replays" },
  order_placed: { category: "transactional", status: "active", cooldownDays: 365, note: "once per entity; blocks webhook replays" },
  gift_sent: { category: "transactional", status: "active", cooldownDays: 365, note: "once per entity; blocks webhook replays" },
  gift_delivered: { category: "transactional", status: "active", cooldownDays: 365, note: "once per entity; blocks webhook replays" },
  order_cancelled: { category: "transactional", status: "active", cooldownDays: 365, note: "once per entity; blocks webhook replays" },
  gift_confirmed_with_address: { category: "transactional", status: "active", cooldownDays: 0 },
  gift_confirmed_need_address: { category: "transactional", status: "active", cooldownDays: 0 },
  address_confirmation_reminder: { category: "transactional", status: "active", cooldownDays: 0 },
  address_escalation: { category: "transactional", status: "active", cooldownDays: 0 },
  automation_failed: { category: "transactional", status: "active", cooldownDays: 0 },
  gift_expired: { category: "transactional", status: "active", cooldownDays: 0 },
  funds_reserved: { category: "transactional", status: "active", cooldownDays: 0 },
  low_wallet_balance: { category: "transactional", status: "active", cooldownDays: 0, note: "wallet is being retired" },
  auto_reload_success: { category: "transactional", status: "active", cooldownDays: 0, note: "wallet is being retired" },
  auto_reload_failed: { category: "transactional", status: "active", cooldownDays: 0, note: "wallet is being retired" },
  // Subscription
  trial_ending: { category: "transactional", status: "active", cooldownDays: 14, note: "once per entity; blocks webhook replays" },
  trial_ended: { category: "transactional", status: "active", cooldownDays: 30, note: "once per entity; blocks webhook replays" },
  subscription_cancelled: { category: "transactional", status: "active", cooldownDays: 30, note: "once per entity; blocks webhook replays" },
  // Ops
  goody_balance_low: { category: "ops", status: "active", cooldownDays: 0 },
  // Reminders & discovery
  occasion_reminder: { category: "reminder", status: "active", cooldownDays: 300, note: "once per occurrence (entity includes the date)" },
  gift_tips_digest: { category: "discovery", status: "active", cooldownDays: 0, note: "14-day per-recipient cooldown is applied by send-gift-tips via recentlyNotified(); the frequency cap covers the rest" },

  // Kept on purpose, not sent yet. Build the trigger, flip to "active".
  gift_ready_to_ship: { category: "transactional", status: "planned", cooldownDays: 0, note: "order paid and awaiting placement" },
  address_confirmation_request: {
    category: "transactional",
    status: "planned",
    cooldownDays: 3,
    note: "recipient has no shipping address and an occasion is near",
  },
  gift_idea_reminder: { category: "discovery", status: "planned", cooldownDays: 14, note: "per-recipient nudge using saved interests" },
} as const satisfies Record<string, EventDef>;

export type EventType = keyof typeof EVENTS;

/** Rolling window: at most one capped (discovery/reactivation) email per user per this many days. */
export const FREQUENCY_CAP_DAYS = 3;

/** Categories whose recent sends block a new capped email. Reminders count; transactional never does. */
export const CAP_COUNTS_CATEGORIES: Category[] = ["reminder", "discovery", "reactivation"];
export const CAPPED_CATEGORIES: Category[] = ["discovery", "reactivation"];

export interface PreferenceFlags {
  email_reminders?: boolean | null;
  marketing_emails?: boolean | null;
}

export function allowedByPreference(category: Category, prefs: PreferenceFlags): boolean {
  switch (category) {
    case "reminder":
      return prefs.email_reminders !== false;
    case "discovery":
    case "reactivation":
      return prefs.marketing_emails !== false;
    default:
      return true;
  }
}

export type SkipReason = "inactive_event" | "preference_off" | "duplicate" | "frequency_cap";

/** Pure decision, so it can be unit-tested without a database. */
export function decide(input: {
  type: EventType;
  prefs: PreferenceFlags;
  /** a log row for this (user, type, entity) exists inside the cooldown */
  recentSameEntity: boolean;
  /** user got a reminder/discovery/reactivation email inside FREQUENCY_CAP_DAYS */
  recentCountedEmail: boolean;
}): { send: true } | { send: false; reason: SkipReason } {
  const def: EventDef = EVENTS[input.type];
  if (def.status !== "active") return { send: false, reason: "inactive_event" };
  if (!allowedByPreference(def.category, input.prefs)) return { send: false, reason: "preference_off" };
  if (def.cooldownDays > 0 && input.recentSameEntity) return { send: false, reason: "duplicate" };
  if (CAPPED_CATEGORIES.includes(def.category) && input.recentCountedEmail) {
    return { send: false, reason: "frequency_cap" };
  }
  return { send: true };
}
