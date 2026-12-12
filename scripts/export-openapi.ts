/**
 * Writes the public API's OpenAPI document to docs/openapi.json, for the docs site's API reference
 * and MCP tools list. Runs before every docs build, so the docs can't drift from the operations.
 * The URLs in it are always splitpro.app's, whatever the build environment says.
 */
import { writeFileSync } from 'node:fs';
import { UMAMI_SCRIPT } from '~/components/Site/constants';

process.env.SKIP_ENV_VALIDATION = '1';
process.env.NEXTAUTH_URL = 'https://splitpro.app';
delete process.env.MCP_URL;

const { buildOpenApiDocument } = await import('~/server/api/public/openapi');

const target = new URL('../docs/openapi.json', import.meta.url);
writeFileSync(target, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`);
console.info(`Wrote ${target.pathname}`);

// The standalone docs build can't import modules outside docs/.
writeFileSync(new URL('../docs/umami.json', import.meta.url), JSON.stringify(UMAMI_SCRIPT));
