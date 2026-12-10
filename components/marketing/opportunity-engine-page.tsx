'use client';

import { useLanguage } from './language-context';
import { MarketingNavbar } from './marketing-navbar';
import { MarketingOptional } from './marketing-optional';
import { MarketingHeritage } from './marketing-heritage';
import { Eyebrow } from '@/components/patterns/eyebrow';
import { SectionBackdrop } from '@/components/patterns/section-backdrop';
import { MarketingBrandButton } from './marketing-brand-button';

/**
 * Origin chapter of the product: the optional starting points (opportunity engine,
 * business blueprint) and the "built while building companies" story.
 * The expanded origin story is still being organized — hence the closing note.
 */
export function OpportunityEnginePage() {
  const { t } = useLanguage();
  const p = t.opportunityEngine;

  return (
    <main className="min-h-screen bg-[var(--avril-canvas)] text-foreground">
      <MarketingNavbar />

      <SectionBackdrop variant="hero" className="bg-[var(--avril-canvas)] pb-4 pt-28 md:pt-32">
        <div className="mx-auto max-w-3xl px-6 text-center">
          <div className="flex justify-center">
            <Eyebrow>{p.eyebrow}</Eyebrow>
          </div>
          <h1 className="mt-5 text-balance text-3xl tracking-tight md:text-4xl lg:text-5xl">{p.title}</h1>
          <p className="mt-4 text-pretty text-base leading-relaxed text-muted-foreground md:text-lg">
            {p.intro}
          </p>
        </div>
      </SectionBackdrop>

      <MarketingOptional />
      <MarketingHeritage showCta={false} />

      <section className="bg-[var(--avril-canvas)] py-14">
        <div className="mx-auto flex max-w-3xl flex-col items-center gap-4 px-6 text-center">
          <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">{p.note}</p>
          <MarketingBrandButton label={p.back} href="/" motion="calm" />
        </div>
      </section>
    </main>
  );
}
