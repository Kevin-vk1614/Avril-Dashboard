'use client';

import { Building2, Sprout } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { CosmicButton } from '@/components/ui/cosmic-button';
import { useLanguage } from './language-context';
import { MarketingBrandButton } from './marketing-brand-button';

const DOOR_ICONS = [Sprout, Building2];

export function MarketingDoors() {
  const { t } = useLanguage();
  const d = t.doors;

  return (
    <section id="doors" className="relative border-b border-border bg-background py-16 md:py-20">
      <div className="relative z-10 mx-auto max-w-7xl px-6">
        <div className="mb-10 text-center md:mb-12">
          <p className="font-heading text-xs font-medium uppercase tracking-[0.14em] text-brand">{d.label}</p>
          <h2 className="mt-2 text-balance text-3xl tracking-tight md:text-4xl">{d.title}</h2>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {d.items.map((item, index) => {
            const Icon = DOOR_ICONS[index] ?? Sprout;
            return (
              <GlassPanel key={item.title} className="flex flex-col gap-5 p-6 md:p-8">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-raised">
                  <Icon size={20} className="text-brand" />
                </div>
                <div className="space-y-3">
                  <h3 className="text-xl text-foreground">{item.title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">{item.description}</p>
                </div>
                <div className="mt-auto pt-2">
                  {item.primary ? (
                    <CosmicButton href={item.href}>{item.cta}</CosmicButton>
                  ) : (
                    <MarketingBrandButton label={item.cta} href={item.href} motion="calm" />
                  )}
                </div>
              </GlassPanel>
            );
          })}
        </div>
      </div>
    </section>
  );
}
