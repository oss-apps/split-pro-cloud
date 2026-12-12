import { ACTION_CLASS, BODY_CLASS, CtaBand, Faq, SiteLink, WRAP } from '~/components/Site/blocks';
import { ALL_FAQS } from '~/components/Site/faqs';
import { Seo, faqJsonLd } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { cn } from '~/lib/utils';

export default function FaqPage() {
  return (
    <SiteLayout>
      <Seo
        title="SplitPro FAQ: limits, offline use, currencies, API, and export"
        description="Direct answers about SplitPro: cost, limits, offline support, currencies, debt simplification, API and AI assistants, and data export."
        path="/faq"
        jsonLd={faqJsonLd(ALL_FAQS)}
      />
      <section
        className={cn(
          WRAP,
          'grid items-start gap-10 pb-24 pt-10 md:grid-cols-[40fr_60fr] md:gap-11 md:pt-16 lg:gap-[76px]',
        )}
      >
        <div>
          <h1 className="text-balance text-[clamp(42px,11vw,64px)] font-medium leading-[1.02] tracking-[-0.048em]">
            Questions
          </h1>
          <p className={cn(BODY_CLASS, 'mt-5')}>
            Limits, offline support, currencies, API and AI assistants, and exporting your data.
          </p>
          <SiteLink
            href="/blog/move-from-splitwise-to-splitpro"
            className={cn(ACTION_CLASS, 'mt-3')}
          >
            Moving from Splitwise
          </SiteLink>
        </div>
        <Faq items={ALL_FAQS} />
      </section>
      <CtaBand />
    </SiteLayout>
  );
}
