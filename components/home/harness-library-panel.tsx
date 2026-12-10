'use client';

import {
  Bot,
  Building2,
  Handshake,
  Layers,
  LifeBuoy,
  Megaphone,
  Microscope,
  Plus,
  Radar,
  Settings2,
  type LucideIcon,
} from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { HARNESS_CATALOG, type HarnessType } from '@/convex/lib/harnessActivities';
import type { HomeCopy } from '@/lib/home-copy';
import { cn } from '@/lib/utils';
import { PendingActionButton } from './pending-action';

const HARNESS_ICONS: Record<HarnessType, LucideIcon> = {
  marketing: Megaphone,
  prospecting: Radar,
  b2b: Handshake,
  support: LifeBuoy,
  research: Microscope,
};

function Badge({ children, tone }: { children: React.ReactNode; tone: 'brand' | 'muted' }) {
  return (
    <span
      className={cn(
        'rounded-full border px-2 py-0.5 font-heading text-[9px] uppercase tracking-wide',
        tone === 'brand'
          ? 'border-brand/30 bg-brand/10 text-brand'
          : 'border-border/70 bg-surface/50 text-muted-foreground'
      )}
    >
      {children}
    </span>
  );
}

/**
 * Catalog of the four native harnesses plus the prepared slot for custom ones.
 * Capabilities come from the shared harness catalog, so the list never drifts
 * from what actually executes.
 */
export function HarnessLibraryPanel({ t }: { t: HomeCopy }) {
  const h = t.harnesses;

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 className={cn(avrilTypography.section, 'text-lg md:text-xl')}>{h.title}</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{h.subtitle}</p>
        </div>
        <PendingActionButton
          icon={Plus}
          label={h.add}
          hint={h.actionPending}
          variant="primary"
          className="shrink-0"
        />
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-heading text-xs uppercase tracking-[0.12em] text-brand">
            {h.providedTitle}
          </h3>
          <Badge tone="brand">{h.providedBadge}</Badge>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {h.items.map((item) => {
            const Icon = HARNESS_ICONS[item.key];
            const capabilities = HARNESS_CATALOG[item.key].activities.map((activity) => activity.key);

            return (
              <GlassPanel key={item.key} className="flex flex-col gap-3 p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-raised">
                    <Icon size={15} className="text-brand" aria-hidden />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <h4 className={cn(avrilTypography.card, 'text-sm text-foreground')}>
                      {item.name}
                    </h4>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="font-heading text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    {h.capabilities}
                  </p>
                  <ul className="flex flex-wrap gap-1.5">
                    {capabilities.map((capability) => (
                      <li
                        key={capability}
                        className="rounded-full border border-border/60 bg-surface/50 px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                      >
                        {capability}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 font-heading text-[10px] text-brand">
                    {h.runtimeNative}
                  </span>
                  <span className="rounded-full border border-border/60 bg-surface/50 px-2 py-0.5 font-heading text-[10px] text-muted-foreground">
                    {h.runtimeExternal}
                  </span>
                </div>

                <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                  <PendingActionButton
                    icon={Settings2}
                    label={h.actions.configure}
                    hint={h.actionPending}
                  />
                  <PendingActionButton
                    icon={Building2}
                    label={h.actions.assignOrg}
                    shortLabel={h.actions.assignOrgShort}
                    hint={h.actionPending}
                  />
                  <PendingActionButton
                    icon={Bot}
                    label={h.actions.assignAgent}
                    shortLabel={h.actions.assignAgentShort}
                    hint={h.actionPending}
                  />
                </div>
              </GlassPanel>
            );
          })}
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-heading text-xs uppercase tracking-[0.12em] text-brand">
            {h.customTitle}
          </h3>
          <Badge tone="muted">{h.customBadge}</Badge>
        </div>

        <GlassPanel className="flex flex-col items-start gap-3 border-dashed bg-surface/30 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-raised">
              <Layers size={15} className="text-brand" aria-hidden />
            </div>
            <div className="space-y-0.5">
              <h4 className={cn(avrilTypography.card, 'text-sm text-foreground')}>
                {h.customEmptyTitle}
              </h4>
              <p className="max-w-lg text-[11px] leading-relaxed text-muted-foreground">
                {h.customEmptyBody}
              </p>
            </div>
          </div>
          <PendingActionButton
            icon={Plus}
            label={h.add}
            hint={h.actionPending}
            variant="primary"
            className="shrink-0"
          />
        </GlassPanel>
      </div>

      <p className="rounded-xl border border-border/60 bg-surface/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        {h.pending}
      </p>
    </section>
  );
}
