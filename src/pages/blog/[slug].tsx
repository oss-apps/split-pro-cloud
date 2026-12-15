import { ArrowLeft } from 'lucide-react';
import { type GetStaticPaths, type GetStaticProps } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { PrimaryLink, SecondaryLink } from '~/components/Site/blocks';
import {
  AUTHOR_URL,
  DEFAULT_OG_IMAGE,
  QUICK_SPLIT_PATH,
  SITE_URL,
} from '~/components/Site/constants';
import { PostCard, formatPostDate } from '~/components/Site/PostCard';
import { Seo } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { type Post, type PostMeta, getAllPosts, getPost } from '~/lib/blog';

const BlogPost: React.FC<{ post: Post; related: PostMeta[] }> = ({ post, related }) => (
  <SiteLayout>
    <Seo
      title={`${post.title} | SplitPro`}
      description={post.description}
      path={post.path}
      type="article"
      jsonLd={{
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: post.title,
        inLanguage: post.lang,
        description: post.description,
        datePublished: post.date,
        dateModified: post.updated ?? post.date,
        author: {
          '@type': 'Person',
          name: post.author,
          url: AUTHOR_URL,
          image: `${SITE_URL}/images/authors/koushik.webp`,
        },
        publisher: { '@type': 'Organization', name: 'SplitPro', url: SITE_URL },
        mainEntityOfPage: `${SITE_URL}${post.path}`,
        image: DEFAULT_OG_IMAGE,
      }}
    />
    <div className="mx-auto max-w-6xl px-5 pt-12 sm:pt-16 lg:px-8">
      <Link
        href="/blog"
        className="inline-flex items-center gap-1.5 text-sm text-ink-soft transition-colors hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All posts
      </Link>
      <div className="mt-8 grid gap-12 xl:grid-cols-[minmax(0,1fr)_220px]">
        <article lang={post.lang} className="mx-auto w-full max-w-3xl xl:mx-0">
          <header>
            {post.tags.length ? (
              <p className="text-sm text-ink-soft">{post.tags.join(' · ')}</p>
            ) : null}
            <h1 className="mt-3 text-balance text-3xl font-medium leading-tight tracking-[-0.04em] text-ink sm:text-4xl">
              {post.title}
            </h1>
            {post.description ? (
              <p className="mt-4 text-pretty text-lg leading-relaxed text-ink-soft">
                {post.description}
              </p>
            ) : null}
            <div
              lang="en"
              className="mt-8 flex items-center gap-3 border-b border-ink/10 pb-8 text-sm"
            >
              <Image
                src="/images/authors/koushik.webp"
                alt=""
                width={40}
                height={40}
                className="h-10 w-10 rounded-full"
              />
              <div>
                <p className="font-medium text-ink">{post.author}</p>
                <p className="text-ink-soft">
                  <time dateTime={post.date}>{formatPostDate(post.date)}</time> ·{' '}
                  {post.readingMinutes} min read
                </p>
              </div>
            </div>
          </header>
          <div
            className="prose prose-lg mt-10 max-w-none prose-headings:scroll-mt-24 prose-headings:font-semibold prose-headings:tracking-tight prose-h2:mt-14 prose-h2:text-[1.65rem] prose-p:leading-[1.8] prose-p:text-ink/85 prose-a:font-normal prose-a:text-tone prose-a:underline-offset-4 prose-blockquote:border-ink/20 prose-blockquote:font-normal prose-blockquote:not-italic prose-blockquote:text-ink/85 prose-strong:text-ink prose-li:text-ink/85 prose-li:marker:text-ink-soft prose-table:text-base prose-th:text-ink prose-td:text-ink/85 prose-hr:border-ink/10"
            dangerouslySetInnerHTML={{ __html: post.html }}
          />
          <aside lang="en" className="mt-16 rounded-xl border border-ink/10 p-6 sm:p-8">
            <p className="text-xl font-semibold text-ink">
              Try SplitPro for your next group expense
            </p>
            <p className="mt-2 text-ink-soft">Free, open source, and no daily limit on expenses.</p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <PrimaryLink href="/auth/signin">Start splitting for free</PrimaryLink>
              <SecondaryLink href={QUICK_SPLIT_PATH}>Try a quick split</SecondaryLink>
            </div>
          </aside>
        </article>
        {post.headings.length > 2 ? (
          <nav aria-label="On this page" className="hidden xl:block">
            <div className="sticky top-24">
              <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-soft">
                On this page
              </p>
              <ul lang={post.lang} className="mt-4 space-y-2.5 border-l border-ink/10 text-sm">
                {post.headings.map((heading) => (
                  <li key={heading.id} className={3 === heading.depth ? 'pl-7' : 'pl-4'}>
                    <a
                      href={`#${heading.id}`}
                      className="block leading-snug text-ink-soft transition-colors hover:text-ink"
                    >
                      {heading.text}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </nav>
        ) : null}
      </div>
      {related.length ? (
        <section className="mt-28">
          <h2 className="text-2xl font-medium tracking-[-0.04em] text-ink">Keep reading</h2>
          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {related.map((item) => (
              <PostCard key={item.slug} post={item} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  </SiteLayout>
);

export const getStaticPaths: GetStaticPaths = () => ({
  paths: getAllPosts()
    .filter(({ lang }) => 'en' === lang)
    .map(({ slug }) => ({ params: { slug } })),
  fallback: false,
});

export const getStaticProps: GetStaticProps<{ post: Post; related: PostMeta[] }> = ({ params }) => {
  const slug = typeof params?.slug === 'string' ? params.slug : '';
  const post = getPost(slug);
  if (!post || post.lang !== (params?.lang ?? 'en')) {
    return { notFound: true };
  }
  const others = getAllPosts().filter(
    (p) => p.slug !== slug && (p.lang === post.lang || 'en' === p.lang),
  );
  const sameTag = others.filter((p) => p.tags.some((tag) => post.tags.includes(tag)));
  const related = [...sameTag, ...others.filter((p) => !sameTag.includes(p))].slice(0, 3);
  return { props: { post, related } };
};

export default BlogPost;
