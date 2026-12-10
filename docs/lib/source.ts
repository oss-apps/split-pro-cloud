import { llms, loader } from 'fumadocs-core/source';
import { basePath, docsRoute } from './shared';
import { defineDocs } from 'fumadocs-mdx/macro';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { openapi } from './openapi';

const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    schema: pageSchema,
  },
  meta: {
    schema: metaSchema,
  },
});

// See https://fumadocs.dev/docs/headless/source-api for more info
export const source = loader(
  {
    docs: docs.toFumadocsSource(),
    openapi: await openapi.staticSource({ baseDir: 'api-reference' }),
  },
  {
    baseUrl: docsRoute,
    plugins: [openapi.loaderPlugin()],
  },
);

/** `/index.md` for the home page, `/quickstart.md` for others: the Markdown of a page. */
export const getMarkdownPath = (url: string) => `${'/' === url ? '/index' : url}.md`;

export const docsLlms = llms(source, {
  renderPage: async (page) => {
    if (page.type === 'openapi') {
      return `# ${page.data.title} (${basePath}${page.url})

${page.data.description ?? ''}

The full schema is in the OpenAPI document: https://splitpro.app/api/v1/openapi.json`;
    }

    return `# ${page.data.title} (${basePath}${page.url})

${await page.data.getText('processed')}`;
  },
  // link to the files under `/llms.mdx`
  renderUrl: (item) =>
    `${basePath}${/^\/.*\.(md|txt)$/.test(item.url) ? `/llms.mdx${item.url}` : item.url}`,
});
