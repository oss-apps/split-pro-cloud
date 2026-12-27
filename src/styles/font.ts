import { Inter_Tight } from 'next/font/google';

// The brand typeface, close to Helvetica Neue. `subsets` is only what every page preloads: its
// other letters, like the Czech, Hungarian and Polish ones, load when a page has them.
export const brandFont = Inter_Tight({ subsets: ['latin'] });
