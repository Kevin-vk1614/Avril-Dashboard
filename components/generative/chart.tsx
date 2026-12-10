import type { ChartBlock } from '@/src/modules/generativeUi/schema';
import { BlockShell } from './block-shell';
import { toneColor } from './tones';

function linePath(values: number[], min: number, max: number): string {
  if (values.length === 0) return '';
  const span = max - min || 1;
  const step = values.length > 1 ? 100 / (values.length - 1) : 100;
  return values
    .map((value, index) => {
      const x = index * step;
      const y = 38 - ((value - min) / span) * 34;
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(' ');
}

function axisLabels(labels: string[]): { first: string; last: string } {
  if (labels.length === 1) return { first: labels[0], last: '' };
  return { first: labels[0], last: labels[labels.length - 1] };
}

export function Chart({ block }: { block: ChartBlock }) {
  const props = block.props;

  if (props.kind === 'progress') {
    return (
      <BlockShell title={props.title} sources={block.sources}>
        <div className="mt-2 flex items-baseline justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">{props.label ?? 'Progreso'}</span>
          <span className="font-heading text-sm tabular-nums text-foreground">{Math.round(props.value)}%</span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-border/40">
          <div
            className="h-full rounded-full"
            style={{ width: `${Math.min(100, Math.max(0, props.value))}%`, backgroundColor: toneColor(props.tone) }}
          />
        </div>
      </BlockShell>
    );
  }

  const labels = axisLabels(props.labels);
  const pointCount = Math.max(...props.series.map((series) => series.values.length), 1);
  const allValues = props.series.flatMap((series) => series.values);
  const domainMin = Math.min(...allValues);
  const domainMax = Math.max(...allValues);
  const barMax = Math.max(...allValues, 1);

  return (
    <BlockShell title={props.title} sources={block.sources}>
      {props.kind === 'line' ? (
        <div className="mt-2">
          <svg
            viewBox="0 0 100 40"
            preserveAspectRatio="none"
            className="h-24 w-full"
            role="img"
            aria-label={props.title ?? 'Gráfica de líneas'}
          >
            <line x1="0" y1="38" x2="100" y2="38" stroke="var(--color-border)" strokeWidth="0.5" />
            {props.series.map((series, index) => (
              <path
                key={index}
                d={linePath(series.values, domainMin, domainMax)}
                fill="none"
                stroke={toneColor(series.tone)}
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
          </svg>
        </div>
      ) : (
        <div className="mt-2 flex h-24 items-end gap-1" role="img" aria-label={props.title ?? 'Gráfica de barras'}>
          {Array.from({ length: pointCount }, (_, index) => (
            <div key={index} className="flex h-full flex-1 items-end justify-center gap-0.5">
              {props.series.map((series, seriesIndex) => {
                const value = series.values[index] ?? 0;
                return (
                  <div
                    key={seriesIndex}
                    className="w-full max-w-[12px] rounded-t-sm"
                    style={{
                      height: `${Math.max(2, (value / barMax) * 100)}%`,
                      backgroundColor: toneColor(series.tone),
                    }}
                  />
                );
              })}
            </div>
          ))}
        </div>
      )}

      <div className="mt-1 flex items-center justify-between gap-2 text-[9px] text-muted-foreground">
        <span className="truncate">{labels.first}</span>
        <span className="flex items-center gap-2">
          {props.series.length > 1 &&
            props.series.map((series, index) => (
              <span key={index} className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: toneColor(series.tone) }} />
                {series.label ?? `Serie ${index + 1}`}
              </span>
            ))}
          <span className="truncate">{labels.last}</span>
        </span>
      </div>
    </BlockShell>
  );
}
