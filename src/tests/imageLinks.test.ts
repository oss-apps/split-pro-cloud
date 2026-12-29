import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.SKIP_ENV_VALIDATION = '1';
Object.assign(process.env, {
  R2_URL: 'https://storage.example.test/',
  R2_BUCKET: 'bucket',
  R2_ACCESS_KEY: 'test',
  R2_SECRET_KEY: 'test',
});

void test("signs like Amazon's documented example", async () => {
  const { presignGet } = await import('~/server/imageLinks');
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
  const url = presignGet(new URL('https://examplebucket.s3.amazonaws.com/test.txt'), {
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    date: new Date('2013-05-24T00:00:00Z'),
    expiresIn: 86_400,
  });
  assert.equal(
    new URL(url).searchParams.get('X-Amz-Signature'),
    'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
  );
});

void test('a photo keeps its link all day, and it works for 6 more days', async () => {
  const { signedImageUrl } = await import('~/server/imageLinks');
  const at = (time: string) => signedImageUrl('group-images/1/a.png', Date.parse(time));
  const link = at('2026-12-29T00:00:00Z');
  assert.equal(at('2026-12-29T23:59:59Z'), link);
  assert.notEqual(at('2026-12-30T00:00:00Z'), link);
  const { pathname, searchParams } = new URL(link!);
  assert.equal(pathname, '/bucket/group-images/1/a.png');
  assert.equal(searchParams.get('X-Amz-Date'), '20261229T000000Z');
  assert.equal(searchParams.get('X-Amz-Expires'), '604800');
  assert.equal(signedImageUrl(null), null);
});
