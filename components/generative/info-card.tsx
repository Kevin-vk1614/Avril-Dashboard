import type { InfoCardBlock } from '@/src/modules/generativeUi/schema';
import { BlockShell } from './block-shell';
import { ToneChip, statusTone } from './tones';

export function InfoCard({ block }: { block: InfoCardBlock }) {
  const { title, subtitle, fields, footer } = block.props;
  return (
    <BlockShell title={title} subtitle={subtitle} sources={block.sources}>
      <dl className="mt-2 divide-y divide-border/40">
        {fields.map((field, index) => (
          <div key={`${field.label}-${index}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-1.5 first:pt-0 last:pb-0">
            <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{field.label}</dt>
            <dd className="flex min-w-0 items-center gap-1.5 text-right text-[11px] text-foreground/90">
              <span className="break-words">{field.value}</span>
              {field.status && <ToneChip tone={statusTone(field.status)}>{field.status}</ToneChip>}
            </dd>
          </div>
        ))}
      </dl>
      {footer && <p className="mt-2 border-t border-border/40 pt-1.5 text-[10px] leading-relaxed text-muted-foreground">{footer}</p>}
    </BlockShell>
  );
}
