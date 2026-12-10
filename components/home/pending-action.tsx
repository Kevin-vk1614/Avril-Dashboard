'use client';

import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Action that is part of the interface but has no backend yet.
 * Rendered disabled with the pending reason as a tooltip.
 *
 * `shortLabel` is what narrow cards show; the full label stays as the accessible
 * name so screen readers and desktop still get the complete wording.
 */
export function PendingActionButton({
  icon: Icon,
  label,
  shortLabel,
  hint,
  variant = 'ghost',
  className,
}: {
  icon: LucideIcon;
  label: string;
  shortLabel?: string;
  hint: string;
  variant?: 'ghost' | 'primary';
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled
      title={hint}
      aria-label={label}
      aria-disabled="true"
      className={cn(
        'inline-flex cursor-not-allowed items-center gap-1 rounded-full border font-heading opacity-70 sm:gap-1.5',
        variant === 'primary'
          ? 'border-brand/30 bg-brand/10 px-3 py-1.5 text-[11px] text-brand/70'
          : 'border-border/70 bg-surface/50 px-2 py-1 text-[10px] text-muted-foreground sm:px-2.5',
        className
      )}
    >
      <Icon size={variant === 'primary' ? 13 : 11} aria-hidden />
      {shortLabel ? (
        <>
          <span className="lg:hidden">{shortLabel}</span>
          <span className="hidden lg:inline">{label}</span>
        </>
      ) : (
        label
      )}
    </button>
  );
}
