'use client';

import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { useLanguage } from './language-context';

export function MarketingOptional() {
  const { t } = useLanguage();
  const o = t.optional;

  return (
    <section
      id="optional"
      className="relative border-b border-border bg-[var(--avril-canvas)] py-16 md:py-20"
    >
      <div className="relative z-10 mx-auto max-w-5xl px-6">
        <div className="mb-10 text-center">
          <p className="font-heading text-xs font-medium uppercase tracking-[0.14em] text-brand">{o.label}</p>
          <h2 className="mt-2 text-balance text-2xl tracking-tight md:text-3xl">{o.title}</h2>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {o.items.map((item) => (
            <GlassPanel key={item.title} className="flex flex-col gap-3 p-6">
              <h3 className="text-lg text-foreground">{item.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{item.description}</p>
              <Link
                href={item.href}
                className="mt-auto inline-flex items-center gap-1.5 pt-2 text-sm font-medium text-brand transition-colors hover:text-foreground"
              >
                {item.cta}
                <ArrowUpRight size={15} aria-hidden />
              </Link>
            </GlassPanel>
          ))}
        </div>
      </div>
    </section>
  );
}
