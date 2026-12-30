-- Central audit log + de-dup store for registry-driven notifications
-- (see functions/_shared/notificationRegistry.ts and notify.ts).
CREATE TABLE IF NOT EXISTS public.notification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type text NOT NULL,
  category text NOT NULL,
  channel text NOT NULL DEFAULT 'email',
  entity_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('sent', 'skipped', 'failed')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notification_events_user_type_created_idx
  ON public.notification_events (user_id, type, created_at DESC);

-- Service role only: written by edge functions, never read by the client.
ALTER TABLE public.notification_events ENABLE ROW LEVEL SECURITY;

-- Carry over history so deploying doesn't re-send reminders/tips already sent.
-- Entity keys match what the senders now use: "<recipient name>|<occasion date>" for
-- reminders and "<recipient name>" for digest items.
INSERT INTO public.notification_events (user_id, type, category, entity_key, status, created_at)
SELECT p.id,
       CASE q.notification_type WHEN 'gift_tip' THEN 'gift_tips_digest' ELSE q.notification_type END,
       CASE q.notification_type WHEN 'gift_tip' THEN 'discovery' ELSE 'reminder' END,
       CASE q.notification_type
         WHEN 'gift_tip' THEN q.recipient_name
         ELSE q.recipient_name || '|' || COALESCE(q.occasion_date::text, '')
       END,
       'sent',
       COALESCE(q.processed_at, q.created_at, now())
FROM public.notification_queue q
JOIN public.profiles p ON p.email = q.user_email
WHERE q.status = 'sent' AND q.notification_type IN ('gift_tip', 'occasion_reminder');

-- Retire the legacy 7-day reminder: it duplicated send-occasion-reminders and only
-- ever queued rows that nothing sends. Remove the job, the function and its stuck rows.
SELECT cron.unschedule('check-upcoming-gifts')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-upcoming-gifts');

DROP FUNCTION IF EXISTS public.check_upcoming_gift_events();

DELETE FROM public.notification_queue
WHERE status = 'pending'
  AND notification_type IN ('upcoming_event_reminder', 'trial_ending', 'automation_enabled');
