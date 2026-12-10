import type { MetricGridBlock } from '@/src/modules/generativeUi/schema';
import { cn } from '@/lib/utils';
import { BlockShell } from './block-shell';
import { ToneChip } from './tones';

const COLUMNS: Record<number, string> = {
  2: 'grid-cols-2',
  3: 'grid-cols-2 md:grid-cols-3',
  4: 'grid-cols-2 md:grid-cols-4',
};

function renderValue(value: number | string): string {
  return typeof value === 'number' ? String(value) : value;
}

export function MetricGrid({ block }: { block: MetricGridBlock }) {
  const { title, columns, items } = block.props;
  const grid = COLUMNS[columns ?? (items.length >= 3 ? 3 : 2)] ?? COLUMNS[2];

  return (
    <BlockShell title={title} sources={block.sources}>
      <dl className={cn('mt-2 grid gap-1.5', grid)}>
        {items.map((item, index) => (
          <div
            key={`${item.label}-${index}`}
            className="min-w-0 rounded-xl border border-border/50 bg-background/30 px-2.5 py-2"
          >
            <dt className="truncate text-[9px] uppercase tracking-wide text-muted-foreground">{item.label}</dt>
            <dd className="mt-0.5 flex flex-wrap items-baseline gap-1">
              <span className="font-heading text-xl font-semibold tabular-nums leading-none text-foreground">
                {renderValue(item.value)}
              </span>
              {item.unit && <span className="text-[10px] text-muted-foreground">{item.unit}</span>}
              {item.delta && <ToneChip tone={item.tone ?? 'neutral'}>{item.delta}</ToneChip>}
            </dd>
            {item.hint && <p className="mt-1 truncate text-[9px] text-muted-foreground">{item.hint}</p>}
          </div>
        ))}
      </dl>
    </BlockShell>
  );
}
