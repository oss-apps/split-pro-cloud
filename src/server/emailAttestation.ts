import { createHash, randomBytes } from 'node:crypto';
import { JWT } from 'google-auth-library';
import { verifyAssertion, verifyAttestation } from 'node-app-attest';
import { z } from 'zod';

import { env } from '~/env';
import { db } from './db';
import { MobileAuthError } from './mobileAuth';
import { classifyPlatform } from './platformActivity';
import { consumeRateLimit } from './rateLimit';

const APP = 'app.splitpro';
const appleApp = { bundleIdentifier: APP, teamIdentifier: 'G5MR932BV5' };
const PURPOSE = 'mobile-email-attestation';
const LIFETIME_MS = 2 * 60_000;
const challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const emailProof = z.discriminatedUnion('platform', [
  z
    .object({
      platform: z.literal('IOS'),
      challenge,
      keyId: z.string().length(44),
      attestation: z.string().min(1).max(32_768).optional(),
      assertion: z.string().min(1).max(4096),
    })
    .strict(),
  z
    .object({
      platform: z.literal('ANDROID'),
      challenge,
      token: z.string().min(1).max(32_768),
    })
    .strict(),
]);
type Proof = z.infer<typeof emailProof>;

export const nativePlatform = (userAgent: string | undefined) => {
  const platform = classifyPlatform(userAgent);
  if ('IOS' !== platform && 'ANDROID' !== platform) {
    throw new MobileAuthError(
      403,
      'Please request a code in the SplitPro app or on the sign-in page.',
    );
  }
  return platform;
};

// The opaque request hash sent to Google (or signed by App Attest) reveals no address.
const binding = (platform: Proof['platform'], email: string, nonce: string) =>
  createHash('sha256')
    .update(JSON.stringify([PURPOSE, platform, email, nonce]))
    .digest('hex');

export const issueEmailChallenge = async (
  platform: Proof['platform'],
  email: string,
  ip: string,
) => {
  if ('ANDROID' === platform && !env.PLAY_INTEGRITY_SERVICE_ACCOUNT) return null;
  const limit = await consumeRateLimit(
    { name: 'mobile-email-challenge:ip:1h', limit: 80, windowSeconds: 3600 },
    ip,
  );
  if (!limit.allowed) throw new MobileAuthError(429, 'Too many requests', limit.retryAfterSeconds);

  const nonce = randomBytes(32).toString('base64url');
  await db.verificationToken.deleteMany({
    where: { identifier: PURPOSE, expires: { lt: new Date() } },
  });
  await db.verificationToken.create({
    data: {
      identifier: PURPOSE,
      token: binding(platform, email, nonce),
      expires: new Date(Date.now() + LIFETIME_MS),
    },
  });
  return nonce;
};

const verifyApple = async (proof: Extract<Proof, { platform: 'IOS' }>) => {
  const { keyId, challenge, attestation, assertion } = proof;
  const allowDevelopmentEnvironment = 'development' === env.NODE_ENV;
  const registered = attestation
    ? null
    : await db.appAttestKey.findUnique({ where: { id: keyId } });
  const enrollment = attestation
    ? verifyAttestation({
        ...appleApp,
        keyId,
        challenge,
        attestation: Buffer.from(attestation, 'base64'),
        allowDevelopmentEnvironment,
      })
    : null;
  if (registered?.development && !allowDevelopmentEnvironment) return false;
  const publicKey: unknown = registered?.publicKey ?? enrollment?.publicKey;
  if ('string' !== typeof publicKey) return false;

  const { signCount } = verifyAssertion({
    ...appleApp,
    publicKey,
    assertion: Buffer.from(assertion, 'base64'),
    payload: challenge,
    signCount: registered?.signCount ?? 0,
  }) as { signCount: number };
  if (enrollment) {
    // Never reset an existing key's counter, even on a concurrent enrollment.
    await db.appAttestKey.create({
      data: {
        id: keyId,
        publicKey,
        signCount,
        development: 'development' === enrollment.environment,
      },
    });
    return true;
  }
  const { count } = await db.appAttestKey.updateMany({
    where: { id: keyId, signCount: { lt: signCount } },
    data: { signCount },
  });
  return 1 === count;
};

let playClient: JWT | undefined;
const getPlayClient = () => {
  if (playClient) return playClient;
  const credentials = z
    .object({ client_email: z.string(), private_key: z.string() })
    .parse(JSON.parse(env.PLAY_INTEGRITY_SERVICE_ACCOUNT!));
  playClient = new JWT({
    email: credentials.client_email,
    key: credentials.private_key,
    scopes: ['https://www.googleapis.com/auth/playintegrity'],
  });
  return playClient;
};

const verifyPlay = async (proof: Extract<Proof, { platform: 'ANDROID' }>) => {
  const { token } = await getPlayClient().getAccessToken();
  const response = await fetch(
    `https://playintegrity.googleapis.com/v1/${APP}:decodeIntegrityToken`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ integrity_token: proof.token }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) return false;
  const verdict = z
    .object({
      requestDetails: z.object({
        requestPackageName: z.literal(APP),
        requestHash: z.literal(proof.challenge),
        timestampMillis: z.coerce.number(),
      }),
      appIntegrity: z.object({
        packageName: z.literal(APP),
        appRecognitionVerdict: z.literal('PLAY_RECOGNIZED'),
      }),
      deviceIntegrity: z.object({ deviceRecognitionVerdict: z.array(z.string()) }),
    })
    .parse(((await response.json()) as { tokenPayloadExternal: unknown }).tokenPayloadExternal);
  return (
    Math.abs(Date.now() - verdict.requestDetails.timestampMillis) <= LIFETIME_MS &&
    verdict.deviceIntegrity.deviceRecognitionVerdict.includes('MEETS_DEVICE_INTEGRITY')
  );
};

export const verifyEmailProof = async (
  platform: Proof['platform'],
  email: string,
  proof: Proof,
) => {
  const invalid = new MobileAuthError(401, 'Could not verify this app. Please try again.');
  if (platform !== proof.platform) throw invalid;
  // Consume exactly once across replicas, before doing expensive verification or using Play quota.
  const { count } = await db.verificationToken.deleteMany({
    where: {
      identifier: PURPOSE,
      token: binding(platform, email, proof.challenge),
      expires: { gt: new Date() },
    },
  });
  if (1 !== count) throw invalid;
  // Crypto and Google errors may contain request data. Never log them or downgrade a failed proof.
  const valid = await ('IOS' === proof.platform ? verifyApple(proof) : verifyPlay(proof)).catch(
    () => false,
  );
  if (!valid) throw invalid;
};
