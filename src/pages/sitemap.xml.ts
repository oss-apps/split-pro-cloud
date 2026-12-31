import { type GetServerSideProps } from 'next';
import {
  API_REFERENCE_PATH,
  DOCS_CONNECT_PATH,
  DOCS_PATH,
  QUICK_SPLIT_PATH,
  SITE_URL,
} from '~/components/Site/constants';
import { getAllPosts } from '~/lib/blog';

const STATIC_PAGES = [
  { path: '/', priority: '1.0' },
  { path: QUICK_SPLIT_PATH, priority: '0.9' },
  { path: '/faq', priority: '0.8' },
  { path: '/blog', priority: '0.8' },
  { path: '/changelog', priority: '0.6' },
  { path: DOCS_PATH, priority: '0.5' },
  { path: `${DOCS_PATH}/quickstart`, priority: '0.5' },
  { path: DOCS_CONNECT_PATH, priority: '0.6' },
  { path: `${DOCS_CONNECT_PATH}/claude`, priority: '0.6' },
  { path: `${DOCS_CONNECT_PATH}/chatgpt`, priority: '0.6' },
  { path: `${DOCS_CONNECT_PATH}/claude-code`, priority: '0.5' },
  { path: `${DOCS_CONNECT_PATH}/cursor`, priority: '0.5' },
  { path: `${DOCS_PATH}/guides/receipts`, priority: '0.4' },
  { path: API_REFERENCE_PATH, priority: '0.5' },
  { path: '/privacy', priority: '0.3' },
  { path: '/terms', priority: '0.3' },
] as const;

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const urls = [
    ...STATIC_PAGES.map((page) => ({ loc: `${SITE_URL}${page.path}`, priority: page.priority })),
    ...getAllPosts().map((post) => ({
      loc: `${SITE_URL}/blog/${post.slug}`,
      priority: '0.7',
      lastmod: post.updated ?? post.date,
    })),
  ];

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(
      (url) =>
        `  <url><loc>${url.loc}</loc>${'lastmod' in url ? `<lastmod>${url.lastmod}</lastmod>` : ''}<priority>${url.priority}</priority></url>`,
    ),
    '</urlset>',
  ].join('\n');

  res.setHeader('Content-Type', 'application/xml');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.write(xml);
  res.end();

  return { props: {} };
};

export default function Sitemap() {
  return null;
}
