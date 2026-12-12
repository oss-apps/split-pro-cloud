import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { gitConfig } from './shared';

// The stub mark (public/brand/mark.svg in the app)
const MARK_PATH =
  'M12 6H84V90L72 80 60 90 48 80 36 90 24 80 12 90ZM68 33H56C55.6 28.7 52.6 26.5 47.6 26.5C43 26.5 40 28.4 40 31.3C40 34.4 43.2 35.5 50.6 37C64.2 39.8 69.2 44.4 69.2 53C69.2 63.4 60.8 70 48 70C34.7 70 26.7 63.5 26.3 52H39C39.6 57.3 42.9 59.6 48.4 59.6C53.6 59.6 56.7 57.6 56.7 54.5C56.7 51.3 53.6 50.1 45.3 48.3C33.1 45.6 27.7 41.1 27.7 32.6C27.7 22.9 36 16 48 16C60.6 16 67.6 22.1 68 33Z';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <>
          <svg viewBox="12 6 72 84" aria-hidden width={19} height={22} fill="currentColor">
            <path fillRule="evenodd" d={MARK_PATH} />
          </svg>
          <span className="text-lg font-semibold tracking-[-0.045em]">SplitPro</span>
        </>
      ),
    },
    links: [{ text: 'Open SplitPro', url: 'https://splitpro.app', external: true }],
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
  };
}
