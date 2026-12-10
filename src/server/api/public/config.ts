import { env } from '~/env';

/** Where the app is served, e.g. https://splitpro.app. */
export const getAppUrl = () => (env.NEXTAUTH_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

export const getRestBaseUrl = () => `${getAppUrl()}/api/v1`;

/**
 * The MCP URL people are told to add: MCP_URL (e.g. https://mcp.splitpro.app, served at the root
 * of its own host) once that host points here, else the app's own /mcp, which always works.
 */
export const getMcpUrl = () => (env.MCP_URL ?? `${getAppUrl()}/mcp`).replace(/\/+$/, '');

/**
 * Every URL the MCP server answers on, each a valid OAuth resource: the app's /mcp, and on the MCP
 * host (mcp.<app host>, and MCP_URL's host) both its root and /mcp, so URLs people connected with
 * before keep working.
 */
export const getMcpUrls = () => {
  const app = new URL(getAppUrl());
  const mcpOrigins = [`${app.protocol}//mcp.${app.host}`, new URL(getMcpUrl()).origin].filter(
    (origin) => origin !== app.origin,
  );
  return [
    ...new Set([
      getMcpUrl(),
      `${app.origin}/mcp`,
      ...mcpOrigins.flatMap((origin) => [origin, `${origin}/mcp`]),
    ]),
  ];
};

/** Browser origins allowed to call /mcp: ours, plus MCP_ALLOWED_ORIGINS. */
export const getAllowedMcpOrigins = () =>
  new Set([
    ...getMcpUrls().map((url) => new URL(url).origin),
    ...(env.MCP_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  ]);
