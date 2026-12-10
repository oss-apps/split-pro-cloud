import { AlertTriangle, Check, Eye, PencilLine, ShieldCheck } from 'lucide-react';
import { type GetServerSideProps } from 'next';
import Head from 'next/head';
import { useState } from 'react';

import { Button } from '~/components/ui/button';
import { cn } from '~/lib/utils';
import { isApiEnabled } from '~/server/api/public/config';
import {
  checkAuthorizationRequest,
  describeRedirect,
  signConsent,
} from '~/server/api/public/oauth/authorization';
import { getServerAuthSession } from '~/server/auth';

/**
 * The OAuth consent screen MCP clients (Claude, ChatGPT, Cursor…) send people to: who is asking,
 * where they'll be sent back, and read-only or read and write access. Signs in first if needed.
 */

type Props =
  | { kind: 'error'; message: string }
  | {
      kind: 'consent';
      consent: string;
      clientName: string;
      /** The host of the app's metadata document, when it has one (a verified identity) */
      clientHost: string | null;
      redirectHost: string;
      isLoopback: boolean;
      wantsWrite: boolean;
      email: string;
    };

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <>
    <Head>
      <title>Connect an app to SplitPro</title>
      <meta name="robots" content="noindex" />
    </Head>
    <main className="flex min-h-full items-start justify-center px-4 py-10 sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-2 text-primary">
          <ShieldCheck className="h-5 w-5" />
          <span className="text-lg font-semibold">SplitPro</span>
        </div>
        {children}
      </div>
    </main>
  </>
);

const AccessOption: React.FC<{
  selected: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  title: string;
  hint: string;
}> = ({ selected, onSelect, icon, title, hint }) => (
  <button
    type="button"
    role="radio"
    aria-checked={selected}
    onClick={onSelect}
    className={cn(
      'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
      selected ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/50',
    )}
  >
    <span className="mt-0.5 text-muted-foreground">{icon}</span>
    <span className="flex-1">
      <span className="block font-medium">{title}</span>
      <span className="block text-sm text-muted-foreground">{hint}</span>
    </span>
    {selected ? <Check className="mt-0.5 h-4 w-4 text-primary" /> : null}
  </button>
);

const AuthorizePage: React.FC<Props> = (props) => {
  const [access, setAccess] = useState<'read' | 'write'>(
    'consent' === props.kind && props.wantsWrite ? 'write' : 'read',
  );

  if ('error' === props.kind) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold">Can&apos;t connect this app</h1>
        <p className="mt-3 text-muted-foreground">{props.message}</p>
        <p className="mt-6 text-sm text-muted-foreground">
          You can close this page. Nothing was shared.
        </p>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="text-xl font-semibold leading-snug">
        <span className="text-primary">{props.clientName}</span> wants to connect to your SplitPro
        account
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Signed in as <span className="font-medium text-foreground">{props.email}</span>
      </p>

      <dl className="mt-5 space-y-1 rounded-lg bg-muted/40 p-3 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">App</dt>
          <dd className="truncate font-medium">{props.clientHost ?? 'Not verified'}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Sends you back to</dt>
          <dd className="truncate font-medium">{props.redirectHost}</dd>
        </div>
      </dl>

      {props.isLoopback ? (
        <div className="mt-4 flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <span>
            This app runs on your own computer ({props.redirectHost}). Only allow it if you just
            started connecting it yourself.
          </span>
        </div>
      ) : null}

      <form method="post" action="/api/oauth/authorize" className="mt-6">
        <input type="hidden" name="consent" value={props.consent} />
        <input type="hidden" name="access" value={access} />
        <fieldset>
          <legend className="mb-2 text-sm font-medium">What it can do</legend>
          <div className="space-y-2" role="radiogroup">
            <AccessOption
              selected={'read' === access}
              onSelect={() => setAccess('read')}
              icon={<Eye className="h-4 w-4" />}
              title="Read only"
              hint="See your balances, friends, groups and expenses"
            />
            {props.wantsWrite ? (
              <AccessOption
                selected={'write' === access}
                onSelect={() => setAccess('write')}
                icon={<PencilLine className="h-4 w-4" />}
                title="Read and write"
                hint="Also add, change and delete expenses and record settle-ups"
              />
            ) : null}
          </div>
        </fieldset>
        <p className="mt-4 text-xs text-muted-foreground">
          SplitPro only keeps track of who owes whom: it never moves money. You can disconnect the
          app any time in Account &gt; API &amp; AI.
        </p>
        <div className="mt-6 flex gap-3">
          <Button type="submit" name="decision" value="deny" variant="secondary" className="flex-1">
            Cancel
          </Button>
          <Button type="submit" name="decision" value="allow" className="flex-1">
            Allow
          </Button>
        </div>
      </form>
    </Shell>
  );
};

export const getServerSideProps: GetServerSideProps<Props> = async (context) => {
  if (!isApiEnabled()) {
    return { notFound: true };
  }
  // Never shown inside another site's frame (clickjacking)
  context.res.setHeader('x-frame-options', 'DENY');
  context.res.setHeader('content-security-policy', "frame-ancestors 'none'");

  const params = new URLSearchParams(
    Object.entries(context.query).flatMap(([key, value]) =>
      (Array.isArray(value) ? value : [value]).filter((v): v is string => 'string' === typeof v).map((v) => [key, v]),
    ),
  );
  const check = await checkAuthorizationRequest(params);
  if ('show_error' === check.kind) {
    return { props: { kind: 'error', message: check.message } };
  }
  if ('redirect' === check.kind) {
    return { redirect: { destination: check.url, permanent: false } };
  }

  const session = await getServerAuthSession(context);
  if (!session?.user) {
    const back = `/oauth/authorize?${params.toString()}`;
    return {
      redirect: { destination: `/auth/signin?callbackUrl=${encodeURIComponent(back)}`, permanent: false },
    };
  }

  const { request } = check;
  const redirect = describeRedirect(request.redirectUri);
  return {
    props: {
      kind: 'consent',
      consent: signConsent(request, session.user.id),
      clientName: request.client.name,
      clientHost: 'cimd' === request.client.kind ? new URL(request.client.id).host : null,
      redirectHost: redirect.host,
      isLoopback: redirect.isLoopback,
      wantsWrite: request.wantsWrite,
      email: session.user.email ?? session.user.name ?? '',
    },
  };
};

export default AuthorizePage;
