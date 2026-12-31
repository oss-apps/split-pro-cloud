import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

import {
  ANDROID_PLAY_STORE_URL,
  IOS_APP_STORE_URL,
  MCP_URL,
  SITE_URL,
} from '~/components/Site/constants';
import { getPostSlugs } from '~/lib/blog';
import { getServerSideProps as llmsTxt } from '~/pages/llms.txt';
import { getServerSideProps as sitemap } from '~/pages/sitemap.xml';

const bodyOf = async (page: typeof sitemap) => {
  let body = '';
  const res = {
    setHeader: () => undefined,
    write: (chunk: string) => (body += chunk),
    end: () => undefined,
  };
  await page({ res } as unknown as Parameters<typeof sitemap>[0]);
  return body;
};

/** The docs are their own site, served from public/docs: a page is there if its source is. */
const docsPageExists = (path: string) => {
  const file = `docs/content${path}`;
  return existsSync(`${file}.mdx`) || existsSync(`${file}/index.mdx`);
};

void test('the sitemap lists every post and only docs pages that exist, each once', async () => {
  const urls = [...(await bodyOf(sitemap)).matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, url = '']) => url,
  );
  assert.equal(new Set(urls).size, urls.length);
  getPostSlugs().forEach((slug) => assert.ok(urls.includes(`${SITE_URL}/blog/${slug}`), slug));

  const docs = urls
    .map((url) => url.slice(SITE_URL.length))
    .filter((path) => path.startsWith('/docs'));
  assert.ok(docs.includes('/docs/connect/claude'));
  docs.forEach((path) => assert.ok(docsPageExists(path), path));
});

void test('llms.txt links the apps, the MCP server and both ways to leave Splitwise', async () => {
  const body = await bodyOf(llmsTxt);
  [
    IOS_APP_STORE_URL,
    ANDROID_PLAY_STORE_URL,
    MCP_URL,
    'Built-in Splitwise import',
    `${SITE_URL}/blog/import-splitwise-history-with-claude`,
  ].forEach((text) => assert.ok(body.includes(text), text));
});
