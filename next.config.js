/* eslint-disable @typescript-eslint/ban-ts-comment */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
await import('./src/env.js');

/** @type {import("next").NextConfig} */

import pwa from 'next-pwa';

// eslint-disable-next-line @typescript-eslint/no-unsafe-call
const withPwa = pwa({
  dest: 'public',
  // Next 15 emits this build-only manifest; it isn't served, so precaching it breaks SW install
  buildExcludes: [/dynamic-css-manifest\.json$/],
  // Translations are fetched on demand, so most users never download them
  publicExcludes: ['!noprecache/**/*', '!locales/**/*', '!docs/**/*'],
  // disable: process.env.NODE_ENV === 'development',
});

const config = {
  reactStrictMode: true,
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
  // Analytics runs on our own origin. Umami derives its collect endpoint from the directory the
  // script was loaded from, so /stats/script.js fixes the second path.
  async rewrites() {
    return [
      { source: '/stats/script.js', destination: '/api/stats/script' },
      { source: '/stats/api/send', destination: '/api/stats/send' },
      // The MCP server's public URL (see MCP_URL), and OAuth discovery and domain checks
      { source: '/mcp', destination: '/api/mcp' },
      { source: '/.well-known/:path*', destination: '/api/well-known/:path*' },
      // The docs site (docs/) is a static export in public/docs. Its pages are .html files; these
      // apply only when no file matches, so its assets are served as they are.
      { source: '/docs', destination: '/docs/index.html' },
      { source: '/docs/:path+', destination: '/docs/:path+.html' },
    ];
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
