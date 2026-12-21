import { Agent } from 'https';
import { isIP } from 'net';
import webPush, { type PushSubscription } from 'web-push';

import { env } from '~/env';
import { publicLookup } from '~/server/api/public/oauth/safeFetch';

if (env.WEB_PUSH_EMAIL && env.WEB_PUSH_PUBLIC_KEY && env.WEB_PUSH_PRIVATE_KEY) {
  webPush.setVapidDetails(
    `mailto:${env.WEB_PUSH_EMAIL}`,
    env.WEB_PUSH_PUBLIC_KEY,
    env.WEB_PUSH_PRIVATE_KEY,
  );
}

/**
 * A browser's push endpoint is chosen by the client, so it must be an https URL on the public
 * internet: never an IP literal, a custom port or a host that resolves to our own network.
 */
export const isAllowedPushEndpoint = (endpoint: unknown) => {
  if ('string' !== typeof endpoint || endpoint.length > 2000) {
    return false;
  }
  try {
    const url = new URL(endpoint);
    return (
      'https:' === url.protocol &&
      '' === url.port &&
      '' === url.username &&
      '' === url.password &&
      0 === isIP(url.hostname.replace(/^\[|\]$/g, '')) &&
      url.hostname.includes('.')
    );
  } catch {
    return false;
  }
};

export const isValidPushSubscription = (subscription: string) => {
  try {
    return isAllowedPushEndpoint((JSON.parse(subscription) as { endpoint?: unknown }).endpoint);
  } catch {
    return false;
  }
};

// Checks every resolved address when connecting, so DNS can't point a stored endpoint inward later.
const publicAgent = new Agent({ lookup: publicLookup });

/** The endpoint of a stored subscription, or null. */
export const getPushEndpoint = (subscription: string) => {
  try {
    const { endpoint } = JSON.parse(subscription) as { endpoint?: unknown };
    return 'string' === typeof endpoint ? endpoint : null;
  } catch {
    return null;
  }
};

/**
 * Sends one web push. `gone` means the push service says the subscription no longer exists (the
 * browser unsubscribed or lost permission), so it should be forgotten.
 */
export async function pushNotification(
  subscription: string,
  message: { title: string; message: string },
): Promise<'sent' | 'gone' | 'failed'> {
  try {
    const _subscription = JSON.parse(subscription) as PushSubscription;
    if (!isAllowedPushEndpoint(_subscription.endpoint)) {
      return 'failed';
    }
    await webPush.sendNotification(_subscription, JSON.stringify(message), {
      agent: publicAgent,
      timeout: 10_000,
    });
    return 'sent';
  } catch (error) {
    const { statusCode } = (error ?? {}) as { statusCode?: unknown };
    if (404 === statusCode || 410 === statusCode) {
      return 'gone';
    }
    console.error('Error sending push notification', error instanceof Error && error.name);
    return 'failed';
  }
}
