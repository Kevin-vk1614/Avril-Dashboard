'use client';

import { Eyebrow } from '@/components/patterns/eyebrow';
import { useLanguage } from './language-context';
import { MarketingBrandButton } from './marketing-brand-button';

export function MarketingHeritage({ showCta = true }: { showCta?: boolean }) {
  const { t } = useLanguage();
  const h = t.heritage;

  return (
    <section
      id="heritage"
      className="relative border-b border-border bg-[var(--avril-canvas)] py-16 md:py-20"
    >
      <div className="relative z-10 mx-auto flex max-w-3xl flex-col items-center gap-5 px-6 text-center">
        <Eyebrow>{h.eyebrow}</Eyebrow>
        <h2 className="text-balance text-2xl tracking-tight md:text-3xl">{h.title}</h2>
        <p className="text-pretty text-base leading-relaxed text-muted-foreground">{h.body}</p>
        {showCta && <MarketingBrandButton label={h.cta} href={h.href} motion="calm" className="mt-2" />}
      </div>
    </section>
  );
}
