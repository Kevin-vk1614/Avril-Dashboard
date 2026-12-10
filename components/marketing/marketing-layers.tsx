'use client';

import { Cpu, FlaskConical, LayoutDashboard } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { useLanguage } from './language-context';

const LAYER_ICONS = [LayoutDashboard, Cpu, FlaskConical];

export function MarketingLayers() {
  const { t } = useLanguage();
  const l = t.layers;

  return (
    <section
      id="layers"
      className="relative overflow-hidden border-b border-border bg-[var(--avril-canvas)] py-16 md:py-20"
    >
      <div className="relative z-10 mx-auto max-w-7xl px-6">
        <div className="mb-10 text-center md:mb-12">
          <p className="font-heading text-xs font-medium uppercase tracking-[0.14em] text-brand">{l.label}</p>
          <h2 className="mx-auto mt-2 max-w-3xl text-balance text-3xl tracking-tight md:text-4xl">{l.title}</h2>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {l.items.map((layer, index) => {
            const Icon = LAYER_ICONS[index] ?? LayoutDashboard;
            return (
              <GlassPanel key={layer.name} className="flex flex-col gap-4 p-6">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-raised">
                  <Icon size={20} className="text-brand" />
                </div>
                <div>
                  <h3 className="text-lg text-foreground">{layer.name}</h3>
                  <p className="mt-1 font-heading text-[11px] uppercase tracking-[0.14em] text-brand">
                    {layer.role}
                  </p>
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{layer.description}</p>
                </div>
              </GlassPanel>
            );
          })}
        </div>
      </div>
    </section>
  );
}
