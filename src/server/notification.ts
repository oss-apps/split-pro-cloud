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

/** The endpoint of a stored subscription, or null if it isn't one we would send to. */
export const getPushEndpoint = (subscription: string) => {
  try {
    const { endpoint } = JSON.parse(subscription) as { endpoint?: unknown };
    return isAllowedPushEndpoint(endpoint) ? (endpoint as string) : null;
  } catch {
    return null;
  }
};

export const isValidPushSubscription = (subscription: string) =>
  null !== getPushEndpoint(subscription);

// Checks every resolved address when connecting, so DNS can't point a stored endpoint inward later.
const publicAgent = new Agent({ lookup: publicLookup });

export async function pushNotification(
  subscription: string,
  message: { title: string; message: string },
) {
  try {
    const _subscription = JSON.parse(subscription) as PushSubscription;
    if (!isAllowedPushEndpoint(_subscription.endpoint)) {
      return;
    }
    await webPush.sendNotification(_subscription, JSON.stringify(message), {
      agent: publicAgent,
      timeout: 10_000,
    });
  } catch (error) {
    console.error('Error sending push notification', error instanceof Error && error.name);
  }
}
