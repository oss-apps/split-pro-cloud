import { createMDX } from 'fumadocs-mdx/next';

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  output: 'export',
  // Served by the SplitPro app from public/docs, at splitpro.app/docs
  basePath: '/docs',
  reactStrictMode: true,
  // The app's lockfile is one level up; this is its own project
  turbopack: { root: import.meta.dirname },
};

export default withMDX(config);
