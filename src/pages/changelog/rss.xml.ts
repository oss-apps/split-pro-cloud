import { type GetServerSideProps } from 'next';
import { SITE_URL } from '~/components/Site/constants';
import { getChangelog } from '~/lib/changelog';

const escapeXml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Relative links and images in an entry's HTML, made absolute for feed readers. */
const absolute = (html: string) => html.replace(/(href|src)="\//g, `$1="${SITE_URL}/`);

const buildFeed = () => {
  const entries = getChangelog();
  const items = entries.map((entry) => {
    const image = entry.images[0] ? `<p><img src="${SITE_URL}${entry.images[0]}" alt=""></p>` : '';
    const body = entry.items.length
      ? `<ul>${entry.items.map((item) => `<li>${escapeXml(item)}</li>`).join('')}</ul>`
      : absolute(entry.html);
    const url = `${SITE_URL}/changelog#${entry.slug}`;
    return [
      '    <item>',
      `      <title>${escapeXml(entry.title)}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      `      <pubDate>${new Date(`${entry.date}T12:00:00Z`).toUTCString()}</pubDate>`,
      `      <category>${entry.tag}</category>`,
      `      <description><![CDATA[${image}${body}]]></description>`,
      '    </item>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>SplitPro changelog</title>',
    `    <link>${SITE_URL}/changelog</link>`,
    '    <description>New features, improvements and fixes in SplitPro.</description>',
    '    <language>en</language>',
    `    <atom:link href="${SITE_URL}/changelog/rss.xml" rel="self" type="application/rss+xml"/>`,
    entries[0]
      ? `    <lastBuildDate>${new Date(`${entries[0].date}T12:00:00Z`).toUTCString()}</lastBuildDate>`
      : '',
    ...items,
    '  </channel>',
    '</rss>',
  ]
    .filter(Boolean)
    .join('\n');
};

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.write(buildFeed());
  res.end();

  return { props: {} };
};

export default function ChangelogRss() {
  return null;
}
