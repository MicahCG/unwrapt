// Dispatcher for registry events: preference gate, de-dup, frequency cap,
// send via send-notification-email, and an audit row in notification_events.
// Use for new/cron-driven messages; transactional call sites may keep invoking
// send-notification-email directly until they are migrated.

import {
  CAP_COUNTS_CATEGORIES,
  CAPPED_CATEGORIES,
  decide,
  EVENTS,
  FREQUENCY_CAP_DAYS,
  type EventType,
  type PreferenceFlags,
  type SkipReason,
} from "./notificationRegistry.ts";

// Structural on purpose: edge functions pin different supabase-js versions.
// deno-lint-ignore no-explicit-any
type Admin = { from: (table: string) => any; functions: { invoke: (name: string, opts?: any) => Promise<{ error: any }> } };

export interface NotifyInput {
  userId: string;
  email: string;
  userName?: string | null;
  type: EventType;
  /** What the message is about (recipient id + date, order id, ...). Used for de-dup. */
  entityKey: string;
  /** Log one row per key instead of a single row (e.g. a digest covering several recipients). */
  entityKeys?: string[];
  prefs: PreferenceFlags;
  data: Record<string, unknown>;
  /** Email `type` to send if it differs from the registry key. */
  emailType?: string;
}

export type NotifyResult = { status: "sent" } | { status: "skipped"; reason: SkipReason } | { status: "failed"; error: string };

const daysAgoISO = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const errText = (e: unknown) =>
  e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);

/** True if (user, type, entityKey) was sent within `days`. For per-item cooldowns inside a batch. */
export async function recentlyNotified(admin: Admin, userId: string, type: EventType, entityKey: string, days: number): Promise<boolean> {
  const { data } = await admin
    .from("notification_events")
    .select("id")
    .eq("user_id", userId)
    .eq("type", type)
    .eq("entity_key", entityKey)
    .eq("status", "sent")
    .gte("created_at", daysAgoISO(days))
    .limit(1);
  return (data?.length ?? 0) > 0;
}

export async function notify(admin: Admin, input: NotifyInput): Promise<NotifyResult> {
  const def = EVENTS[input.type];

  const { data: same } = def.cooldownDays > 0
    ? await admin
      .from("notification_events")
      .select("id")
      .eq("user_id", input.userId)
      .eq("type", input.type)
      .eq("entity_key", input.entityKey)
      .eq("status", "sent")
      .gte("created_at", daysAgoISO(def.cooldownDays))
      .limit(1)
    : { data: [] };

  const countedTypes = (Object.keys(EVENTS) as EventType[]).filter((t) => CAP_COUNTS_CATEGORIES.includes(EVENTS[t].category));
  const { data: counted } = CAPPED_CATEGORIES.includes(def.category)
    ? await admin
      .from("notification_events")
      .select("id")
      .eq("user_id", input.userId)
      .in("type", countedTypes)
      .eq("status", "sent")
      .gte("created_at", daysAgoISO(FREQUENCY_CAP_DAYS))
      .limit(1)
    : { data: [] };

  const verdict = decide({
    type: input.type,
    prefs: input.prefs,
    recentSameEntity: (same?.length ?? 0) > 0,
    recentCountedEmail: (counted?.length ?? 0) > 0,
  });

  const log = (status: "sent" | "skipped" | "failed", extra: Record<string, unknown> = {}) =>
    admin.from("notification_events").insert(
      (input.entityKeys ?? [input.entityKey]).map((entity_key) => ({
        user_id: input.userId,
        type: input.type,
        category: def.category,
        channel: "email",
        entity_key,
        status,
        ...extra,
      })),
    );

  if (!verdict.send) {
    // Preference/inactive skips are not logged: they would repeat daily and add noise.
    if (verdict.reason === "frequency_cap" || verdict.reason === "duplicate") {
      await log("skipped", { reason: verdict.reason });
    }
    return { status: "skipped", reason: verdict.reason };
  }

  try {
    const { error } = await admin.functions.invoke("send-notification-email", {
      body: { type: input.emailType ?? input.type, recipientEmail: input.email, userName: input.userName, data: input.data },
    });
    if (error) throw error;
    await log("sent");
    return { status: "sent" };
  } catch (e) {
    await log("failed", { reason: errText(e) });
    return { status: "failed", error: errText(e) };
  }
}
