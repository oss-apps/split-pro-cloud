import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { basePath, gitConfig } from './shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${basePath}/logo.svg`} alt="" width={24} height={24} className="rounded-md" />
          <span className="font-semibold">SplitPro</span>
        </>
      ),
    },
    links: [{ text: 'Open SplitPro', url: 'https://splitpro.app', external: true }],
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
  };
}
