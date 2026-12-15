import { type GetStaticPaths } from 'next';
import { getAllPosts } from '~/lib/blog';

export { default, getStaticProps } from '../../blog/[slug]';

export const getStaticPaths: GetStaticPaths = () => ({
  paths: getAllPosts()
    .filter(({ lang }) => 'en' !== lang)
    .map(({ lang, slug }) => ({ params: { lang, slug } })),
  fallback: false,
});
