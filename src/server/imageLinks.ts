import { createHash, createHmac } from 'crypto';

import { env } from '~/env';

const DAY_SECONDS = 24 * 60 * 60;
/** The longest a signed link can work. */
const LINK_SECONDS = 7 * DAY_SECONDS;

const hmac = (key: string | Buffer, value: string) =>
  createHmac('sha256', key).update(value).digest();

/**
 * A signed GET link (AWS Signature V4). The SDK's presigner does the same, but asynchronously and
 * far slower, and a list signs a link for every row. `url` must not need escaping.
 */
export const presignGet = (
  url: URL,
  {
    accessKeyId,
    secretAccessKey,
    region,
    date,
    expiresIn,
    query = {},
  }: {
    accessKeyId: string;
    secretAccessKey: string;
    region: string;
    date: Date;
    expiresIn: number;
    query?: Record<string, string>;
  },
) => {
  const time = date.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = time.slice(0, 8);
  const scope = `${day}/${region}/s3/aws4_request`;
  const params = Object.entries({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': time,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': 'host',
    ...query,
  })
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .sort()
    .join('&');
  const request = `GET\n${url.pathname}\n${params}\nhost:${url.host}\n\nhost\nUNSIGNED-PAYLOAD`;
  const digest = createHash('sha256').update(request).digest('hex');
  const signingKey = [region, 's3', 'aws4_request'].reduce<Buffer>(
    hmac,
    hmac(`AWS4${secretAccessKey}`, day),
  );
  const signature = hmac(signingKey, `AWS4-HMAC-SHA256\n${time}\n${scope}\n${digest}`);
  return `${url.origin}${url.pathname}?${params}&X-Amz-Signature=${signature.toString('hex')}`;
};

/**
 * The link to a stored photo, for people who may see it. Signed as of the start of the UTC day, so
 * it stays the same (and cached) all day, and works for at least 6 more days.
 */
export const signedImageUrl = (key: string | null, now = Date.now()) => {
  const { R2_URL, R2_BUCKET, R2_ACCESS_KEY, R2_SECRET_KEY } = env;
  if (!key || !R2_URL || !R2_BUCKET || !R2_ACCESS_KEY || !R2_SECRET_KEY) return null;
  return presignGet(new URL(`${R2_URL.replace(/\/+$/, '')}/${R2_BUCKET}/${key}`), {
    accessKeyId: R2_ACCESS_KEY,
    secretAccessKey: R2_SECRET_KEY,
    region: 'auto',
    date: new Date(now - (now % (DAY_SECONDS * 1000))),
    expiresIn: LINK_SECONDS,
    query: { 'response-cache-control': `private, max-age=${LINK_SECONDS}, immutable` },
  });
};
