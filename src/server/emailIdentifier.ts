import { z } from 'zod';

/**
 * Share the normalized identifier with NextAuth, the app and rate limits. Validate the
 * final address like the web form, so display names can't disguise a disposable domain.
 */
export function normalizeEmailIdentifier(identifier: string) {
  const trimmed = identifier.normalize('NFKC').trim();

  if (1 !== (trimmed.match(/@/g) ?? []).length || trimmed.includes('"')) {
    throw new Error('Invalid email address format.');
  }

  const [local, rawDomain] = trimmed.toLowerCase().split('@');
  const domain = rawDomain?.split(',')[0];

  if (!local || !domain?.includes('.')) {
    throw new Error('Invalid email address format.');
  }

  return z.string().max(320).email().parse(`${local}@${domain}`);
}

export function tryNormalizeEmail(email: unknown) {
  if ('string' !== typeof email) {
    return null;
  }

  try {
    return normalizeEmailIdentifier(email);
  } catch {
    return null;
  }
}
