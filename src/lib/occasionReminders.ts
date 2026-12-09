import { isNativeApp } from '@/lib/native';

type ReminderPerson = {
  id: string;
  name: string;
  birthday?: string | null;
  anniversary?: string | null;
};

const dayBeforeAtNine = (iso: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = new Date(now.getFullYear(), month - 1, day, 9, 0, 0, 0);
  if (next < start) next = new Date(now.getFullYear() + 1, month - 1, day, 9, 0, 0, 0);
  next.setDate(next.getDate() - 1);
  if (next.getTime() < Date.now() + 60_000) return null;
  return next;
};

const notificationId = (key: string) => {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return (hash % 2000000000) + 1;
};

/**
 * On-device reminders the day before a saved occasion. iOS only, after the
 * system permission prompt. Nothing is sent to a server.
 */
export async function syncOccasionReminders(people: ReminderPerson[]): Promise<void> {
  if (!isNativeApp() || !people.length) return;
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') return;

    const pending = await LocalNotifications.getPending();
    const ours = pending.notifications.filter((item) => {
      const extra = item.extra as { unwrapt?: string } | undefined;
      return extra?.unwrapt === 'occasion';
    });
    if (ours.length) {
      await LocalNotifications.cancel({ notifications: ours.map((item) => ({ id: item.id })) });
    }

    const notifications = [];
    for (const person of people) {
      const first = person.name.trim().split(/\s+/)[0] || 'Someone';
      const events: Array<['birthday' | 'anniversary', string | null | undefined]> = [
        ['birthday', person.birthday],
        ['anniversary', person.anniversary],
      ];
      for (const [kind, iso] of events) {
        if (!iso) continue;
        const at = dayBeforeAtNine(iso);
        if (!at) continue;
        notifications.push({
          id: notificationId(`${person.id}:${kind}`),
          title: kind === 'birthday' ? `${first}'s birthday is tomorrow` : `${first}'s anniversary is tomorrow`,
          body: 'Open Unwrapt for a reminder and a few gift ideas.',
          schedule: { at },
          extra: { unwrapt: 'occasion', recipientId: person.id },
        });
      }
    }
    if (notifications.length) {
      await LocalNotifications.schedule({ notifications: notifications.slice(0, 30) });
    }
  } catch (error) {
    console.warn('Occasion reminders were not scheduled', error);
  }
}
