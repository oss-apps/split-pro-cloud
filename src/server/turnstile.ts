import { env } from '~/env';

// Read at request time: the Docker build doesn't have Railway's runtime variables.
export const turnstileSiteKey = () =>
  env.TURNSTILE_SECRET_KEY ? env.NEXT_PUBLIC_TURNSTILE_SITE_KEY : undefined;

export const verifyTurnstile = async (token: unknown, remoteip: string) => {
  if (!turnstileSiteKey()) return true;
  if ('string' !== typeof token || !token.trim() || token.length > 2048) return false;

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: boolean };
    return true === result.success;
  } catch {
    // Fail closed, never log a request containing the secret.
    return false;
  }
};
