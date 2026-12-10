import { createGetUrl } from 'fumadocs-core/source';

export const appName = 'SplitPro Docs';
// The site is served under the `/docs` base path, so pages live at its root
export const basePath = '/docs';
export const docsRoute = '/';
export const docsImageRoute = '/og';

export const gitConfig = {
  user: 'oss-apps',
  repo: 'split-pro-cloud',
  branch: 'main',
};

// Metadata URLs don't get the base path from Next, so it's added here
const getImageUrl = createGetUrl(`${basePath}${docsImageRoute}`);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, 'image.png'];

  return { segments, url: getImageUrl(segments, page.locale) };
}
