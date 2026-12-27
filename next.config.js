/* eslint-disable @typescript-eslint/ban-ts-comment */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
await import('./src/env.js');

/** @type {import("next").NextConfig} */

import { resolve } from 'node:path';
import pwa from 'next-pwa';
// @ts-expect-error next-pwa ships its default runtime rules without declarations.
import defaultCaching from 'next-pwa/cache.js';

// eslint-disable-next-line @typescript-eslint/no-unsafe-call
const withPwa = pwa({
  dest: 'public',
  // It would wipe what is being typed. React Query asks for the data again by itself, and _app.tsx
  // reloads a page that opened offline.
  reloadOnOnline: false,
  // Signed-in answers, the app consent page (it shows your email), receipts and profile pictures
  // must not stay on the device: they would outlive the session.
  runtimeCaching: [
    {
      urlPattern: (/** @type {{ url: URL }} */ { url }) =>
        self.origin !== url.origin ||
        /^\/api\/(?!auth\/)|\/oauth\/authorize/.test(url.pathname) ||
        url.searchParams.has('X-Amz-Signature'),
      handler: 'NetworkOnly',
    },
    // Its stale-while-revalidate rule for page data keeps the empty answer a link prefetch gets and
    // serves it to the click, so the page opens without its props. The .json rule asks first.
    ...defaultCaching.filter(
      (/** @type {{ options?: { cacheName?: string } }} */ rule) =>
        'next-data' !== rule.options?.cacheName,
    ),
  ],
  // Next 15 emits this build-only manifest; it isn't served, so precaching it breaks SW install
  buildExcludes: [/dynamic-css-manifest\.json$/],
  // Translations are fetched on demand, so most users never download them
  // Images of the public site and What's New are kept once shown, so nobody downloads them all.
  publicExcludes: [
    '!noprecache/**/*',
    '!locales/**/*',
    '!docs/**/*',
    '!paper/**/*',
    '!images/**/*',
    '!icons/ios/**/*',
    '!og-image.png',
    '!hero.webp',
    '!Desktop.webp',
  ],
  // disable: process.env.NODE_ENV === 'development',
});

const escapeRegex = (/** @type {string} */ value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const urlOf = (/** @type {string | undefined} */ value) => {
  try {
    return value ? new URL(value) : null;
  } catch {
    return null;
  }
};
const appHost = urlOf(process.env.NEXTAUTH_URL)?.hostname.toLowerCase();
const mcpUrl = urlOf(process.env.MCP_URL);
// MCP_URL's host, when MCP_URL is a root URL on a host of its own
const mcpUrlHost =
  mcpUrl && '/' === mcpUrl.pathname && mcpUrl.hostname.toLowerCase() !== appHost
    ? mcpUrl.hostname.toLowerCase()
    : null;
/**
 * The MCP host serves the MCP server at its root: mcp.<anything>, or MCP_URL's host when MCP_URL is
 * a root URL set at build time (a custom MCP host not named mcp.* needs it then). Never the app's
 * own host. Matched on the Host header and, behind a proxy, x-forwarded-host (its first value, as
 * src/middleware.ts reads it). The middleware first sends browsers opening it to the docs, and the
 * rest of the host to the app.
 */
const MCP_ROOT_HOST = `(?:mcp\\..+${mcpUrlHost ? `|${escapeRegex(mcpUrlHost)}` : ''})`;
const notAppHost = appHost ? [{ type: 'host', value: escapeRegex(appHost) }] : [];
const mcpRootRewrites = [
  { type: 'host', value: MCP_ROOT_HOST },
  {
    type: 'header',
    key: 'x-forwarded-host',
    value: `\\s*${MCP_ROOT_HOST}(?::\\d+)?\\s*(?:,.*)?`,
  },
].map((condition) => ({
  source: '/',
  has: [condition],
  missing: notAppHost,
  // mcp_root tells src/pages/api/mcp.ts which resource the request is for
  destination: '/api/mcp?mcp_root=1',
}));

/**
 * Next tells the browser which paths src/middleware.ts covers (all of them), and the browser then
 * asks the server before opening any page it hasn't prefetched. The middleware only acts on the MCP
 * host, where no page of ours ever loads, so the browser doesn't need to know. A narrower matcher or
 * a `has` condition can't do this: the MCP host needs every path, and the browser ignores `has`.
 * The server still runs the middleware on every request.
 */
const hideMiddlewareFromBrowser = (
  /** @type {{ plugins: { definitions?: Record<string, string> }[] }} */ { plugins },
) => {
  const key = 'process.env.__NEXT_MIDDLEWARE_MATCHERS';
  const definitions = plugins.map((plugin) => plugin.definitions).find((d) => d && key in d);
  if (!definitions) {
    throw new Error(`Next no longer defines ${key}: see hideMiddlewareFromBrowser`);
  }
  definitions[key] = '[]';
};

if (process.env.TURBOPACK && 'production' === process.env.NODE_ENV) {
  throw new Error('Build with webpack: Turbopack skips the webpack() changes in next.config.js');
}

const config = {
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
          },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
      {
        source: '/paper/v3/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        // The docs' own build: hashed names, like the app's /_next/static
        source: '/docs/_next/static/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
  output: process.env.DOCKER_OUTPUT ? 'standalone' : undefined,
  /**
   * If you are using `appDir` then you must comment the below `i18n` config out.
   *
   * @see https://github.com/vercel/next.js/issues/41980
   */
  i18n: {
    locales: ['en'],
    defaultLocale: 'en',
  },
  transpilePackages: ['geist'],
  webpack(
    /** @type {any} */ webpackConfig,
    /** @type {{ buildId: string, dev: boolean, isServer: boolean, webpack: any }} */
    { buildId, dev, isServer, webpack },
  ) {
    if (isServer) {
      // For src/pages/api/build-id.ts
      webpackConfig.plugins.push(
        new webpack.DefinePlugin({ 'process.env.APP_BUILD_ID': JSON.stringify(buildId) }),
      );
    }
    // Tells worker/index.ts which build it belongs to: next-pwa passes these on to it
    webpackConfig.plugins.push(
      new webpack.DefinePlugin({ 'process.env.BUILD_ID': JSON.stringify(buildId) }),
    );
    if (!isServer && !dev) {
      hideMiddlewareFromBrowser(webpackConfig);
    }
    if (!isServer) {
      webpackConfig.resolve.alias['@prisma/client$'] = resolve('./src/lib/prismaBrowser.ts');
      // An enum missing there would otherwise only be a warning, and undefined in the browser
      webpackConfig.module.parser.javascript = {
        ...webpackConfig.module.parser.javascript,
        exportsPresence: 'error',
      };
    }
    return webpackConfig;
  },
  // Analytics runs on our own origin. Umami derives its collect endpoint from the directory the
  // script was loaded from, so /stats/script.js fixes the second path.
  async rewrites() {
    return {
      // Before pages: / is the landing page everywhere else
      beforeFiles: mcpRootRewrites,
      afterFiles: [
        { source: '/stats/script.js', destination: '/api/stats/script' },
        { source: '/stats/api/send', destination: '/api/stats/send' },
        // The MCP server's public URL (see MCP_URL), and OAuth discovery and domain checks
        { source: '/mcp', destination: '/api/mcp' },
        { source: '/.well-known/:path*', destination: '/api/well-known/:path*' },
        // The docs site (docs/) is a static export in public/docs. Its pages are .html files; these
        // apply only when no file matches, so its assets are served as they are.
        { source: '/docs', destination: '/docs/index.html' },
        { source: '/docs/:path+', destination: '/docs/:path+.html' },
      ],
    };
  },
  async redirects() {
    return [{ source: '/docs/api', destination: '/docs/api-reference', permanent: true }];
  },
  images: {
    // Images are static assets or user-uploaded receipts; never run them through the optimizer
    unoptimized: true,
  },
};

// @ts-ignore
export default withPwa(config);
