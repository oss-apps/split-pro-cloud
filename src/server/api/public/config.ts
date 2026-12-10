import { env } from '~/env';

/**
 * Settings of the public API and MCP server. Read when used, so tests can change them.
 */

/** Everything public (REST, MCP, the settings section) is behind `API_ENABLED`. */
export const isApiEnabled = () => true === env.API_ENABLED;

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, '');

/** Where the app is served, e.g. https://splitpro.app. */
export const getAppUrl = () => withoutTrailingSlash(env.NEXTAUTH_URL ?? 'http://localhost:3000');

/** The REST API's base URL, e.g. https://splitpro.app/api/v1. */
export const getRestBaseUrl = () => `${getAppUrl()}/api/v1`;

/**
 * The MCP server's canonical URL (its OAuth resource identifier), e.g. https://mcp.splitpro.app/mcp.
 * Every host routed to this app serves the MCP endpoint, but only this URL is advertised.
 */
export const getMcpUrl = () => withoutTrailingSlash(env.MCP_URL ?? `${getAppUrl()}/mcp`);

/** Browser origins allowed to call the MCP endpoint: the app's and the MCP URL's, plus extras. */
export const getAllowedMcpOrigins = () =>
  new Set([
    new URL(getAppUrl()).origin,
    new URL(getMcpUrl()).origin,
    ...(env.MCP_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  ]);

export const SERVER_NAME = 'splitpro';
export const SERVER_TITLE = 'SplitPro';
export const API_VERSION = '1.0.0';
