import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { it } from 'node:test';

import type NextAuthHandler from 'next-auth';

type Provider = (options: object) => never;
const require = createRequire(import.meta.url);
const provider = (name: string) =>
  (require(`next-auth/providers/${name}`) as { default: Provider }).default;

void it('the sign-in page gets the same providers as next-auth serves, and no secrets', async () => {
  Object.assign(process.env, {
    SKIP_ENV_VALIDATION: '1',
    NEXTAUTH_URL: 'https://splitpro.test',
    NEXTAUTH_SECRET: 'secret-nextauth',
    // Added below: in the test runner, auth.ts can't call the providers it imports
    GOOGLE_CLIENT_ID: '',
    EMAIL_SERVER_HOST: '',
    AUTHENTIK_ID: '',
  });
  const { authOptions, getSignInProviders } = await import('~/server/auth');
  const { default: NextAuth } = require('next-auth') as { default: typeof NextAuthHandler };
  authOptions.providers = [
    provider('google')({ clientId: 'google-id', clientSecret: 'secret-google' }),
    provider('email')({ server: { host: 'smtp.test', auth: { user: 'u', pass: 'secret-smtp' } } }),
    provider('authentik')({
      clientId: 'authentik-id',
      clientSecret: 'secret-authentik',
      issuer: 'https://authentik.test',
    }),
  ];

  // What GET /api/auth/providers answers, which the page used to ask for
  const served = await new Promise<Record<string, { id: string; name: string }>>(
    (resolve, reject) => {
      const res = {
        setHeader: () => res,
        getHeader: () => undefined,
        status: () => res,
        send: resolve,
      };
      Promise.resolve(
        NextAuth(
          { method: 'GET', query: { nextauth: ['providers'] }, headers: {}, cookies: {} } as never,
          res as never,
          authOptions,
        ),
      ).catch(reject);
    },
  );

  assert.deepEqual(getSignInProviders(), [
    { id: 'google', name: 'Google' },
    { id: 'email', name: 'Email' },
    { id: 'authentik', name: 'Authentik' },
  ]);
  assert.deepEqual(
    getSignInProviders(),
    Object.values(served).map(({ id, name }) => ({ id, name })),
  );
});
