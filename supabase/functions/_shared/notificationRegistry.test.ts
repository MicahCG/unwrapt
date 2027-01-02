// Run with: deno test --no-check -A supabase/functions/_shared/notificationRegistry.test.ts
import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { decide, EVENTS } from "./notificationRegistry.ts";

const open = { prefs: {}, recentSameEntity: false, recentCountedEmail: false };

Deno.test("transactional mail ignores preferences, cooldown and the cap", () => {
  assertEquals(
    decide({ type: "address_escalation", prefs: { email_reminders: false, marketing_emails: false }, recentSameEntity: true, recentCountedEmail: true }),
    { send: true },
  );
});

Deno.test("order emails send once per gift: a webhook replay is blocked, preferences still ignored", () => {
  const prefs = { email_reminders: false, marketing_emails: false };
  assertEquals(decide({ type: "gift_sent", prefs, recentSameEntity: false, recentCountedEmail: true }), { send: true });
  assertEquals(decide({ type: "gift_sent", prefs, recentSameEntity: true, recentCountedEmail: false }), { send: false, reason: "duplicate" });
  assertEquals(decide({ type: "gift_scheduled", prefs, recentSameEntity: true, recentCountedEmail: false }), { send: false, reason: "duplicate" });
});

Deno.test("reminders follow email_reminders and are not blocked by the cap", () => {
  assertEquals(decide({ type: "occasion_reminder", ...open, prefs: { email_reminders: false } }), { send: false, reason: "preference_off" });
  assertEquals(decide({ type: "occasion_reminder", ...open, recentCountedEmail: true }), { send: true });
});

Deno.test("discovery follows marketing_emails and the frequency cap; reminders de-dup per occurrence", () => {
  assertEquals(decide({ type: "gift_tips_digest", ...open, prefs: { marketing_emails: false } }), { send: false, reason: "preference_off" });
  assertEquals(decide({ type: "occasion_reminder", ...open, recentSameEntity: true }), { send: false, reason: "duplicate" });
  assertEquals(decide({ type: "gift_tips_digest", ...open, recentCountedEmail: true }), { send: false, reason: "frequency_cap" });
  assertEquals(decide({ type: "gift_tips_digest", ...open }), { send: true });
});

Deno.test("planned events never send", () => {
  assertEquals(decide({ type: "gift_idea_reminder", ...open }), { send: false, reason: "inactive_event" });
  assertEquals(EVENTS.gift_ready_to_ship.status, "planned");
});
