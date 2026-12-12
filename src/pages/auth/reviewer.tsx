import { type GetServerSideProps } from 'next';
import Head from 'next/head';

import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { isReviewerLoginEnabled } from '~/server/reviewerLogin';
import { getSafeCallbackPath } from '~/utils/callbackPath';

/** Sign-in for the app review demo account only (see src/server/reviewerLogin.ts). */
type Props = { callbackPath: string | null; error: 'invalid' | 'rate_limited' | null };

export default function ReviewerSignIn({ callbackPath, error }: Props) {
  return (
    <>
      <Head>
        <title>App review sign-in · SplitPro</title>
        <meta name="robots" content="noindex" />
      </Head>
      <main className="flex min-h-full items-start justify-center px-4 py-12 sm:items-center">
        <form
          method="post"
          action="/api/reviewer-login"
          className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 sm:p-8"
        >
          <h1 className="text-xl font-semibold">App review sign-in</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            For app directory reviewers, with the demo account we gave you. Everyone else signs in
            with their email.
          </p>
          {callbackPath ? <input type="hidden" name="callbackUrl" value={callbackPath} /> : null}
          <label className="mt-6 block text-sm font-medium">
            Email
            <Input name="email" type="email" autoComplete="username" required className="mt-1" />
          </label>
          <label className="mt-4 block text-sm font-medium">
            Password
            <Input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="mt-1"
            />
          </label>
          {error ? (
            <p className="mt-4 text-sm text-destructive" role="alert">
              {'rate_limited' === error
                ? 'Too many attempts. Try again in 15 minutes.'
                : 'That email and password are not the demo account.'}
            </p>
          ) : null}
          <Button type="submit" className="mt-6 w-full">
            Sign in
          </Button>
        </form>
      </main>
    </>
  );
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ query }) => {
  if (!isReviewerLoginEnabled()) {
    return { notFound: true };
  }
  const error = 'invalid' === query.error || 'rate_limited' === query.error ? query.error : null;
  return { props: { callbackPath: getSafeCallbackPath(query.callbackUrl), error } };
};
