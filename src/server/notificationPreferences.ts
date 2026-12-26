/**
 * Notification preferences: one switch per kind of notification and channel, stored in
 * `NotificationPreference` only once someone changes it. Account settings, the API and the email's
 * unsubscribe link all read and write them here.
 *
 * To add a kind: add it to the `NotificationKind` enum (an additive migration) and give it its
 * channels and defaults below.
 */
import { NotificationChannel, NotificationKind, type PrismaClient } from '@prisma/client';

export { NotificationChannel, NotificationKind };

/** The channels each kind goes out on, and whether it's on when someone never chose. */
export const NOTIFICATION_DEFAULTS = {
  [NotificationKind.MONTHLY_SUMMARY]: { [NotificationChannel.EMAIL]: true },
} as const satisfies Record<NotificationKind, Partial<Record<NotificationChannel, boolean>>>;

export type NotificationSetting = {
  kind: NotificationKind;
  channel: NotificationChannel;
  enabled: boolean;
};

/** Every kind and channel that exists, with its default. */
export const SUPPORTED_NOTIFICATIONS: NotificationSetting[] = Object.entries(
  NOTIFICATION_DEFAULTS,
).flatMap(([kind, channels]) =>
  Object.entries(channels).map(([channel, enabled]) => ({
    kind: kind as NotificationKind,
    channel: channel as NotificationChannel,
    enabled,
  })),
);

export const isSupportedNotification = (kind: NotificationKind, channel: NotificationChannel) =>
  SUPPORTED_NOTIFICATIONS.some((setting) => setting.kind === kind && setting.channel === channel);

/** Someone's settings: what they chose where they did, the default everywhere else. */
export const resolveNotificationSettings = (stored: NotificationSetting[]): NotificationSetting[] =>
  SUPPORTED_NOTIFICATIONS.map((setting) => ({
    ...setting,
    enabled:
      stored.find((row) => row.kind === setting.kind && row.channel === setting.channel)?.enabled ??
      setting.enabled,
  }));

type Db = Pick<PrismaClient, 'notificationPreference'>;

export const getNotificationSettings = async (db: Db, userId: number) =>
  resolveNotificationSettings(
    await db.notificationPreference.findMany({
      where: { userId },
      select: { kind: true, channel: true, enabled: true },
    }),
  );

export const isNotificationEnabled = async (
  db: Db,
  userId: number,
  kind: NotificationKind,
  channel: NotificationChannel,
) =>
  (await getNotificationSettings(db, userId)).find(
    (setting) => setting.kind === kind && setting.channel === channel,
  )?.enabled ?? false;

export const setNotificationPreference = async (
  db: Db,
  userId: number,
  { kind, channel, enabled }: NotificationSetting,
) => {
  if (!isSupportedNotification(kind, channel)) {
    throw new Error(`Unsupported notification: ${kind} by ${channel}`);
  }
  const row = await db.notificationPreference.upsert({
    where: { userId_kind_channel: { userId, kind, channel } },
    create: { userId, kind, channel, enabled },
    update: { enabled },
    select: { kind: true, channel: true, enabled: true },
  });
  return row;
};
