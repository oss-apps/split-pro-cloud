export const SITE_URL = 'https://splitpro.app';
export const SITE_NAME = 'SplitPro';
export const DEFAULT_OG_IMAGE = `${SITE_URL}/og-image.png`;

export const GITHUB_URL = 'https://github.com/oss-apps/split-pro';
export const ISSUES_URL = 'https://github.com/oss-apps/split-pro-cloud/issues';
export const SPONSOR_URL = 'https://github.com/sponsors/KMKoushik';
export const TWITTER_URL = 'https://x.com/koushik';
export const AUTHOR_URL = 'https://koushik.dev';

export const QUICK_SPLIT_PATH = '/split';
export const DOCS_PATH = '/docs';
export const DOCS_CONNECT_PATH = '/docs/connect';
export const MCP_URL = 'https://mcp.splitpro.app';
export const API_REFERENCE_PATH = '/docs/api-reference';
export const MCP_REGISTRY_URL =
  'https://registry.modelcontextprotocol.io/v0.1/servers/app.splitpro%2Fsplitpro/versions/latest';

// Native app store listings, linked from the landing page, the Balances page and the "Download App" drawer.
export const IOS_APP_STORE_URL = 'https://apps.apple.com/app/id6829118222';
export const ANDROID_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=app.splitpro';

// Same-origin on purpose; see the /stats rewrites in next.config.js.
export const UMAMI_SCRIPT = {
  defer: true,
  src: '/stats/script.js',
  'data-website-id': '03b9ce4c-7a18-4a26-8439-6a4453cde189',
  'data-domains': 'splitpro.app',
  'data-do-not-track': 'true',
};
