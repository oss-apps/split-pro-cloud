import { type GetServerSideProps } from 'next';
import { QUICK_SPLIT_PATH, SITE_URL } from '~/components/Site/constants';
import { getAllPosts } from '~/lib/blog';
import { isApiEnabled } from '~/server/api/public/config';

const STATIC_PAGES = [
  { path: '/', priority: '1.0' },
  { path: QUICK_SPLIT_PATH, priority: '0.9' },
  { path: '/faq', priority: '0.8' },
  { path: '/blog', priority: '0.8' },
  { path: '/privacy', priority: '0.3' },
  { path: '/terms', priority: '0.3' },
] as const;

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const urls = [
    ...STATIC_PAGES.map((page) => ({ loc: `${SITE_URL}${page.path}`, priority: page.priority })),
    ...(isApiEnabled() ? [{ loc: `${SITE_URL}/docs/api`, priority: '0.5' }] : []),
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
