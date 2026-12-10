import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type BlockShellProps = {
  title?: string;
  subtitle?: string;
  sources?: Array<{ label: string }>;
  /** Contenido del componente. */
  children: ReactNode;
  className?: string;
  /** Borde superior de color para estados (aprobación, error). */
  accent?: 'default' | 'approval' | 'danger';
};

const ACCENT: Record<NonNullable<BlockShellProps['accent']>, string> = {
  default: 'border-border/60',
  approval: 'border-approval-line',
  danger: 'border-danger-line',
};

/**
 * Contenedor común de los bloques generativos. Usa los tokens de superficie del
 * chat (`bg-chat-raised`) para separarse de la burbuja sin salir del sistema.
 */
export function BlockShell({ title, subtitle, sources, children, className, accent = 'default' }: BlockShellProps) {
  return (
    <section
      className={cn(
        'rounded-2xl border bg-chat-raised/70 p-3 text-foreground shadow-[inset_0_1px_0_oklch(1_0_0/0.04)]',
        ACCENT[accent],
        className
      )}
    >
      {(title || subtitle) && (
        <header className="min-w-0">
          {title && <h4 className="font-heading text-sm leading-snug text-foreground">{title}</h4>}
          {subtitle && <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{subtitle}</p>}
        </header>
      )}
      {children}
      {sources && sources.length > 0 && (
        <p className="mt-2 border-t border-border/40 pt-1.5 text-[9px] text-muted-foreground">
          Fuentes: {sources.map((source) => source.label).join(' · ')}
        </p>
      )}
    </section>
  );
}
