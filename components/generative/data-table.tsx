import type { TableBlock } from '@/src/modules/generativeUi/schema';
import { cn } from '@/lib/utils';
import { BlockShell } from './block-shell';
import { ToneChip, statusTone } from './tones';

function cellText(value: string | number | null): string {
  if (value === null) return '—';
  return String(value);
}

export function DataTable({ block }: { block: TableBlock }) {
  const { title, columns, rows, caption } = block.props;

  return (
    <BlockShell title={title} sources={block.sources}>
      {rows.length === 0 ? (
        <p className="mt-2 rounded-xl border border-dashed border-border/60 bg-surface/20 px-3 py-3 text-[11px] text-muted-foreground">
          Sin filas para mostrar.
        </p>
      ) : (
        <div className="mt-2 overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full border-collapse text-[11px]">
            <thead className="bg-surface/40">
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className={cn(
                      'whitespace-nowrap px-2 py-1.5 font-heading text-[9px] font-normal uppercase tracking-wide text-muted-foreground',
                      column.align === 'right' && 'text-right',
                      column.align === 'center' && 'text-center',
                      (!column.align || column.align === 'left') && 'text-left'
                    )}
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-t border-border/40 align-top">
                  {columns.map((column) => {
                    const value = row[column.key] ?? null;
                    const isStatus = column.format === 'status' && value !== null;
                    return (
                      <td
                        key={column.key}
                        className={cn(
                          'px-2 py-1.5 text-foreground/90',
                          column.align === 'right' && 'text-right tabular-nums',
                          column.align === 'center' && 'text-center',
                          column.format === 'number' && 'text-right tabular-nums'
                        )}
                      >
                        {isStatus ? <ToneChip tone={statusTone(cellText(value))}>{cellText(value)}</ToneChip> : cellText(value)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {caption && <p className="mt-1.5 text-[10px] text-muted-foreground">{caption}</p>}
    </BlockShell>
  );
}
