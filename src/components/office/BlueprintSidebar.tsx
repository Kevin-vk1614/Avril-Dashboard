'use client';

import { ArrowUpRight, ChevronsLeft, ChevronsRight, Compass } from 'lucide-react';
import CompanyBlueprintCard from './CompanyBlueprintCard';
import { cn } from '@/lib/utils';

export default function BlueprintSidebar({
  intention,
  onEditIntention,
  onAskOrchestrator,
  collapsed = false,
  onToggle,
  sessionId,
}: {
  intention: string;
  onEditIntention: () => void;
  onAskOrchestrator: (prompt: string) => void;
  collapsed?: boolean;
  onToggle?: () => void;
  sessionId?: string;
}) {
  if (collapsed) {
    return (
      <aside
        className="flex w-full items-center gap-3 rounded-2xl border px-3 py-2 xl:flex-col xl:px-0 xl:py-3"
        style={{
          backgroundColor: 'color-mix(in oklab, var(--brand) 26%, #071018)',
          borderColor: 'color-mix(in oklab, var(--brand) 55%, transparent)',
        }}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-label="Expandir Company Blueprint"
          title="Expandir Company Blueprint"
          className="rounded-lg border border-brand/35 bg-brand/15 p-1.5 text-brand hover:bg-brand/20"
        >
          <ChevronsLeft size={14} aria-hidden />
        </button>
        <span className="text-[10px] font-heading uppercase tracking-[0.24em] text-brand/75 xl:[writing-mode:vertical-rl]">
          Blueprint
        </span>
      </aside>
    );
  }

  return (
    <aside className="space-y-3 self-start xl:sticky xl:top-4">
      <section
        className="rounded-2xl border p-3.5"
        style={{
          backgroundColor: 'color-mix(in oklab, var(--brand) 26%, #071018)',
          borderColor: 'color-mix(in oklab, var(--brand) 55%, transparent)',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-heading text-[10px] uppercase tracking-[0.16em] text-brand">North Star</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">La intención que dirige esta sesión</p>
          </div>
          <div className="flex items-center gap-1.5">
            <Compass className="h-4 w-4 shrink-0 text-brand/80" />
            <button
              type="button"
              onClick={onToggle}
              aria-label="Contraer Company Blueprint"
              title="Contraer Company Blueprint"
              className="rounded-md border border-brand/30 bg-brand/15 p-1 text-brand hover:bg-brand/20"
            >
              <ChevronsRight size={13} aria-hidden />
            </button>
          </div>
        </div>
        <p className={cn('mt-2 text-sm leading-relaxed', intention.trim() ? 'text-foreground' : 'text-muted-foreground')}>
          {intention.trim() || 'Todavía no hay una intención definida.'}
        </p>
        <button
          type="button"
          onClick={onEditIntention}
          className="mt-2 inline-flex items-center gap-1 rounded-full border border-brand/35 bg-brand/15 px-2.5 py-1 text-[10px] text-brand hover:bg-brand/20"
        >
          Editar intención <ArrowUpRight className="h-3 w-3" />
        </button>
      </section>

      <CompanyBlueprintCard variant="sidebar" sessionId={sessionId} onAskOrchestrator={onAskOrchestrator} />

      <p className="px-1 text-[9px] leading-relaxed text-muted-foreground/70">
        Fuente de verdad del workspace. La tarjeta es editable y se comparte entre sesiones; no se vuelve a preguntar.
      </p>
    </aside>
  );
}
