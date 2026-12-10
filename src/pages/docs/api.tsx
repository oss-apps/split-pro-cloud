import { Check, Copy } from 'lucide-react';
import { type GetServerSideProps } from 'next';
import Link from 'next/link';
import { useState } from 'react';

import { Seo } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { getMcpUrl, getRestBaseUrl } from '~/server/api/public/config';
import { API_ERROR_CODES } from '~/server/api/public/errors';
import { OPERATIONS } from '~/server/api/public/operations';

/**
 * Public docs for the REST API and the MCP server: connecting an AI assistant, authentication,
 * money, errors, idempotency, and every operation (listed from the operations themselves).
 */

type Operation = {
  name: string;
  title: string;
  description: string;
  method: string;
  path: string;
  write: boolean;
};

type Props = {
  mcpUrl: string;
  cursorLink: string;
  vscodeLink: string;
  restBaseUrl: string;
  operations: Operation[];
  errors: { code: string; status: number; retryable: boolean; summary: string }[];
};

const Code: React.FC<{ children: string; label?: string }> = ({ children, label }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative mt-3">
      {label ? (
        <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      ) : null}
      <pre className="overflow-x-auto rounded-lg border border-gray-800 bg-gray-950 p-4 pr-12 text-[13px] leading-relaxed text-gray-200">
        <code>{children}</code>
      </pre>
      <button
        type="button"
        aria-label="Copy"
        className="absolute right-2 top-2 rounded-md p-1.5 text-gray-400 hover:bg-gray-800 hover:text-white"
        style={label ? { top: '1.75rem' } : undefined}
        onClick={() => {
          navigator.clipboard
            .writeText(children)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
            .catch(console.error);
        }}
      >
        {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
};

const H2: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => (
  <h2 id={id} className="mt-14 scroll-mt-20 text-2xl font-semibold tracking-tight text-foreground">
    <a href={`#${id}`} className="hover:underline">
      {children}
    </a>
  </h2>
);

const H3: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="mt-8 text-lg font-semibold text-foreground">{children}</h3>
);

const P: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="mt-3 leading-relaxed text-foreground/80">{children}</p>
);

const C: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <code className="rounded bg-muted px-1.5 py-0.5 text-[0.9em] text-foreground">{children}</code>
);

const InstallButton: React.FC<{ href: string; children: React.ReactNode }> = ({
  href,
  children,
}) => (
  <a
    href={href}
    className="inline-flex items-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
  >
    {children}
  </a>
);

const TOC = [
  ['connect', 'Connect an AI assistant'],
  ['auth', 'Authentication'],
  ['money', 'Amounts and money'],
  ['errors', 'Errors'],
  ['idempotency', 'Retries and idempotency'],
  ['limits', 'Rate limits'],
  ['operations', 'Operations'],
  ['examples', 'Examples'],
] as const;

export default function ApiDocsPage({
  mcpUrl,
  cursorLink,
  vscodeLink,
  restBaseUrl,
  operations,
  errors,
}: Props) {
  return (
    <SiteLayout>
      <Seo
        title="SplitPro API and MCP server: connect Claude, ChatGPT, Cursor and your scripts"
        description="Add SplitPro to an AI assistant with its MCP server, or use the REST API with an API key: balances, groups, expenses and settle-ups, with exact amounts."
        path="/docs/api"
      />
      <article className="mx-auto max-w-3xl px-5 pb-20 pt-10 sm:pt-14 lg:px-8">
        <h1 className="text-balance text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
          SplitPro API and MCP server
        </h1>
        <p className="mt-3 text-pretty text-lg leading-relaxed text-muted-foreground">
          Let an AI assistant read your balances and add expenses for you, or automate SplitPro from
          your own scripts. Both use the same operations, with the same rules as the app.
        </p>

        <nav aria-label="On this page" className="mt-8 rounded-xl border border-border p-4">
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {TOC.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="text-primary hover:underline">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <H2 id="connect">Connect an AI assistant</H2>
        <P>
          SplitPro is an MCP server at this URL. Assistants that sign in with OAuth open SplitPro in
          your browser, where you choose read only or read and write access. Others take an API key.
        </P>
        <Code>{mcpUrl}</Code>

        <H3>Claude (web, desktop and mobile)</H3>
        <P>
          Settings › Connectors › Add custom connector, paste the URL above, then Connect and sign
          in to SplitPro. On Team and Enterprise plans an owner adds it first.
        </P>

        <H3>Claude Code</H3>
        <Code label="Sign in with OAuth">{`claude mcp add --transport http splitpro ${mcpUrl}`}</Code>
        <Code label="Or with an API key">{`claude mcp add --transport http splitpro ${mcpUrl} \\
  --header "Authorization: Bearer $SPLITPRO_API_KEY"`}</Code>

        <H3>Cursor</H3>
        <div className="mt-3">
          <InstallButton href={cursorLink}>Add to Cursor</InstallButton>
        </div>
        <Code label="Or in ~/.cursor/mcp.json">{`{
  "mcpServers": {
    "splitpro": { "url": "${mcpUrl}" }
  }
}`}</Code>

        <H3>VS Code (GitHub Copilot)</H3>
        <div className="mt-3">
          <InstallButton href={vscodeLink}>Install in VS Code</InstallButton>
        </div>

        <H3>Codex</H3>
        <Code label="~/.codex/config.toml">{`[mcp_servers.splitpro]
url = "${mcpUrl}"`}</Code>
        <P>
          Then run <C>codex mcp login splitpro</C> to sign in. To use an API key instead, add{' '}
          <C>bearer_token_env_var = &quot;SPLITPRO_API_KEY&quot;</C>.
        </P>

        <H3>Gemini CLI, Zed, Windsurf and others</H3>
        <Code label="Gemini CLI: ~/.gemini/settings.json">{`{ "mcpServers": { "splitpro": { "httpUrl": "${mcpUrl}" } } }`}</Code>
        <Code label="Zed: settings.json">{`{ "context_servers": { "splitpro": { "url": "${mcpUrl}" } } }`}</Code>
        <P>
          Anything else that supports remote MCP servers over Streamable HTTP: add the URL. It finds
          the sign-in on its own, or send an API key as <C>Authorization: Bearer sp_…</C>.
        </P>

        <H2 id="auth">Authentication</H2>
        <P>
          <strong className="text-foreground">API keys</strong> are for scripts, the REST API and
          assistants that take a header. Create one in SplitPro under{' '}
          <Link href="/account/api" className="text-primary hover:underline">
            Account › API &amp; AI
          </Link>
          , read only or read and write. It is shown once and starts with <C>sp_</C>. Send it as{' '}
          <C>Authorization: Bearer sp_…</C>, never in a URL. Each key acts as you: keep it secret,
          and revoke it there when you no longer need it.
        </P>
        <P>
          <strong className="text-foreground">Sign in (OAuth 2.1)</strong> is what connectors like
          Claude and ChatGPT use. You see which app is asking, and choose read only or read and
          write. Connected apps are listed under Account › API &amp; AI, where you can disconnect
          them. Sign-in tokens work with the MCP server only; the REST API takes API keys.
        </P>

        <H2 id="money">Amounts and money</H2>
        <P>
          Send amounts as decimal strings like <C>&quot;12.50&quot;</C>, never as JSON numbers, with
          at most 2 decimals. SplitPro keeps every currency to the hundredth, like the app, so ¥1
          split two ways is ¥0.50 each, and any balance can be settled exactly. Every amount you get
          back looks like <C>{'{ "currency": "EUR", "amount": "12.50", "minor": 1250 }'}</C>, where{' '}
          <C>minor</C> is the same amount in hundredths (SplitPro stores every currency that way).
          Currencies are never converted.
        </P>
        <P>
          You say who shares an expense and how (<C>equal</C>, <C>percent</C>, <C>shares</C> or{' '}
          <C>exact</C>), and SplitPro computes each person&apos;s share exactly, like the app does.
          Only exact splits take amounts per person, and they must add up to the total to the cent:
          otherwise nothing is saved and the error says by how much they are off. Use{' '}
          <C>preview_expense</C> to see the split before saving it. In balances, a positive amount
          means they owe you; negative means you owe them.
        </P>

        <H2 id="errors">Errors</H2>
        <P>
          Every error has the same shape, with a message that says what to fix. Over REST it comes
          with the HTTP status below (and <C>Retry-After</C> on 429). Over MCP, problems with a tool
          call come back as a tool result with <C>isError: true</C>, this object in{' '}
          <C>structuredContent</C> and the message as text, so the assistant can correct itself.
          Unknown tools and malformed requests are JSON-RPC errors, and missing or invalid
          credentials are HTTP 401.
        </P>
        <Code>{`{
  "error": {
    "code": "amounts_do_not_add_up",
    "message": "The exact amounts add up to 59.99 but the expense amount is 60.00 (short by 0.01). …",
    "retryable": false,
    "details": { "field": "split.participants", "difference": { "currency": "USD", "amount": "-0.01", "minor": -1 } }
  }
}`}</Code>
        <div className="mt-4 overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-foreground/80">
              <tr>
                <th className="px-3 py-2 font-medium">Code</th>
                <th className="px-3 py-2 font-medium">HTTP</th>
                <th className="px-3 py-2 font-medium">Retry?</th>
                <th className="px-3 py-2 font-medium">Meaning</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground/80">
              {errors.map((error) => (
                <tr key={error.code}>
                  <td className="px-3 py-2 align-top">
                    <C>{error.code}</C>
                  </td>
                  <td className="px-3 py-2 align-top">{error.status}</td>
                  <td className="px-3 py-2 align-top">{error.retryable ? 'Yes' : 'No'}</td>
                  <td className="px-3 py-2 align-top">{error.summary.replace(/`/g, '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <H2 id="idempotency">Retries and idempotency</H2>
        <P>
          Networks fail, and assistants retry. Give every change a key you make up (a UUID is fine)
          and reuse the same key when you retry it: SplitPro does it only once and returns the first
          result again. Over REST send it as the <C>Idempotency-Key</C> header (a replay has{' '}
          <C>Idempotent-Replayed: true</C>); over MCP pass it as the <C>idempotency_key</C>{' '}
          argument. The same key with a different request is refused with{' '}
          <C>idempotency_key_reused</C>. Keys are kept for 24 hours.
        </P>

        <H2 id="limits">Rate limits</H2>
        <P>
          120 calls a minute per API key or connected app, and 30 changes a minute per account. Over
          that you get <C>rate_limited</C> with how many seconds to wait.
        </P>

        <H2 id="operations">Operations</H2>
        <P>
          Each operation is an MCP tool with the same name and a REST route under{' '}
          <C>{restBaseUrl}</C>. The full schemas are in the{' '}
          <a href={`${restBaseUrl}/openapi.json`} className="text-primary hover:underline">
            OpenAPI document
          </a>
          .
        </P>
        <div className="mt-4 space-y-3">
          {operations.map((op) => (
            <section key={op.name} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <C>{op.name}</C>
                <span className="text-sm text-muted-foreground">
                  {op.method} {op.path}
                </span>
                {op.write ? (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-400">
                    read and write
                  </span>
                ) : null}
              </div>
              <div className="mt-2 font-medium text-foreground">{op.title}</div>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{op.description}</p>
            </section>
          ))}
        </div>

        <H2 id="examples">Examples</H2>
        <Code label="Who owes whom">{`curl ${restBaseUrl}/balances \\
  -H "Authorization: Bearer $SPLITPRO_API_KEY"`}</Code>
        <Code label="Find a friend's id">{`curl "${restBaseUrl}/people?query=ana" \\
  -H "Authorization: Bearer $SPLITPRO_API_KEY"`}</Code>
        <Code label="Add 60.00 split equally in a group, safely retryable">{`curl ${restBaseUrl}/expenses \\
  -H "Authorization: Bearer $SPLITPRO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{
    "name": "Dinner",
    "amount": "60.00",
    "group_id": 42,
    "split": { "type": "equal" }
  }'`}</Code>
        <Code label="Exact amounts that add up">{`{
  "name": "Groceries",
  "amount": "45.67",
  "currency": "USD",
  "split": {
    "type": "exact",
    "participants": [
      { "user_id": 7, "amount": "20.00" },
      { "user_id": 9, "amount": "25.67" }
    ]
  }
}`}</Code>
        <Code label="Record that Ana paid you back 25.00 (no money is moved)">{`curl ${restBaseUrl}/settlements \\
  -H "Authorization: Bearer $SPLITPRO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{ "from_user_id": 7, "to_user_id": 3, "amount": "25.00", "currency": "USD" }'`}</Code>
        <P>
          Over MCP, an assistant calls the same operations as tools, for example{' '}
          <C>create_expense</C> with the body above as its arguments plus an <C>idempotency_key</C>.
        </P>
        <P>
          SplitPro only keeps track of shared expenses and who owes whom. It never moves money:
          recording a settle-up only notes that a payment happened.
        </P>
      </article>
    </SiteLayout>
  );
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ res }) => {
  res.setHeader('cache-control', 'public, max-age=300');
  const mcpUrl = getMcpUrl();
  return {
    props: {
      mcpUrl,
      // One-click installs: the server URL only, never a key
      cursorLink: `cursor://anysphere.cursor-deeplink/mcp/install?name=splitpro&config=${Buffer.from(
        JSON.stringify({ url: mcpUrl }),
      ).toString('base64')}`,
      vscodeLink: `https://vscode.dev/redirect?url=${encodeURIComponent(
        `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'splitpro', type: 'http', url: mcpUrl }))}`,
      )}`,
      restBaseUrl: getRestBaseUrl(),
      operations: OPERATIONS.map((op) => ({
        name: op.name,
        title: op.title,
        description: op.description,
        method: op.rest.method,
        path: op.rest.path,
        write: 'write' === op.scope,
      })),
      errors: Object.entries(API_ERROR_CODES).map(([code, info]) => ({
        code,
        status: info.status,
        retryable: info.retryable,
        summary: info.summary,
      })),
    },
  };
};
