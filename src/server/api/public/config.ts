import { env } from '~/env';

/** Where the app is served, e.g. https://splitpro.app. */
export const getAppUrl = () => (env.NEXTAUTH_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

export const getRestBaseUrl = () => `${getAppUrl()}/api/v1`;

/**
 * The MCP URL people are told to add: MCP_URL (e.g. https://mcp.splitpro.app/mcp) once that host
 * points here, else the app's own /mcp, which always works.
 */
export const getMcpUrl = () => (env.MCP_URL ?? `${getAppUrl()}/mcp`).replace(/\/+$/, '');

/**
 * Every URL the MCP server answers on, each a valid OAuth resource: the app's /mcp, the same on
 * the mcp. subdomain (so it works as soon as that domain is routed here), and MCP_URL.
 */
export const getMcpUrls = () => {
  const app = new URL(getAppUrl());
  return [...new Set([`${app.origin}/mcp`, `${app.protocol}//mcp.${app.host}/mcp`, getMcpUrl()])];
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
