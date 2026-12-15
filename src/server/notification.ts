import webPush, { type PushSubscription } from 'web-push';
import { env } from '~/env';

if (env.WEB_PUSH_EMAIL && env.WEB_PUSH_PUBLIC_KEY && env.WEB_PUSH_PRIVATE_KEY) {
  webPush.setVapidDetails(
    `mailto:${env.WEB_PUSH_EMAIL}`,
    env.WEB_PUSH_PUBLIC_KEY,
    env.WEB_PUSH_PRIVATE_KEY,
  );
}

export async function pushNotification(
  subscription: string,
  message: { title: string; message: string },
) {
  try {
    const _subscription = JSON.parse(subscription) as PushSubscription;
    await webPush.sendNotification(_subscription, JSON.stringify(message));
  } catch (error) {
    console.error('Error sending push notification', error instanceof Error && error.name);
  }
}
