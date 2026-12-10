import type { GenUiTone } from '@/src/modules/generativeUi/schema';
import { cn } from '@/lib/utils';

const CHIP: Record<GenUiTone, string> = {
  info: 'border-active-line bg-active-soft text-active-text',
  success: 'border-success-line bg-success-soft text-success-text',
  warning: 'border-step-line bg-step-soft text-step-text',
  danger: 'border-danger-line bg-danger-soft text-danger-text',
  neutral: 'border-neutral-line bg-neutral-soft text-neutral-text',
  muted: 'border-neutral-line bg-neutral-soft text-neutral-text',
};

const COLOR: Record<GenUiTone, string> = {
  info: 'var(--sem-active)',
  success: 'var(--sem-success)',
  warning: 'var(--sem-step)',
  danger: 'var(--sem-danger)',
  neutral: 'var(--sem-neutral)',
  muted: 'var(--sem-neutral)',
};

export function toneChipClass(tone?: GenUiTone): string {
  return CHIP[tone ?? 'neutral'];
}

export function toneColor(tone?: GenUiTone): string {
  return COLOR[tone ?? 'info'];
}

/** Traduce estados libres del modelo a un tono semántico conocido. */
export function statusTone(value: string): GenUiTone {
  const normalized = value.trim().toLowerCase();
  if (/^(success|ok|done|active|activo|confirmed|confirmado|completed|completado|hecho)$/.test(normalized)) {
    return 'success';
  }
  if (/^(warning|pending|pendiente|hypothesis|hipótesis|review|revisión|en curso)$/.test(normalized)) {
    return 'warning';
  }
  if (/^(danger|error|failed|fallido|blocked|bloqueado|cancelled|cancelado|caducado)$/.test(normalized)) {
    return 'danger';
  }
  if (/^(info|new|nuevo|researched|investigado|abierto)$/.test(normalized)) return 'info';
  return 'neutral';
}

export function ToneChip({ tone, children }: { tone?: GenUiTone; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] uppercase tracking-wide',
        toneChipClass(tone)
      )}
    >
      {children}
    </span>
  );
}
