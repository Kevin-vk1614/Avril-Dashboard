import type { StepsBlock } from '@/src/modules/generativeUi/schema';
import { cn } from '@/lib/utils';
import { BlockShell } from './block-shell';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Pendiente',
  active: 'En curso',
  done: 'Hecho',
  blocked: 'Bloqueado',
};

const STATUS_CLASS: Record<string, string> = {
  pending: 'border-neutral-line bg-neutral-soft text-neutral-text',
  active: 'border-active-line bg-active-soft text-active-text',
  done: 'border-success-line bg-success-soft text-success-text',
  blocked: 'border-danger-line bg-danger-soft text-danger-text',
};

export function Steps({ block }: { block: StepsBlock }) {
  const { title, items } = block.props;
  return (
    <BlockShell title={title} sources={block.sources}>
      <ol className="mt-2 space-y-2 border-l border-border/50 pl-4">
        {items.map((item, index) => {
          const status = item.status ?? 'pending';
          return (
            <li key={`${item.label}-${index}`} className="relative">
              <span
                className={cn(
                  'absolute -left-[22px] grid h-4 w-4 place-items-center rounded-full border text-[9px] font-heading',
                  STATUS_CLASS[status] ?? STATUS_CLASS.pending
                )}
                aria-hidden
              >
                {index + 1}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-[11px] leading-snug text-foreground">{item.label}</p>
                {item.status && (
                  <span className="text-[9px] uppercase tracking-wide text-muted-foreground">
                    {STATUS_LABEL[status] ?? status}
                  </span>
                )}
              </div>
              {item.detail && <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">{item.detail}</p>}
            </li>
          );
        })}
      </ol>
    </BlockShell>
  );
}
