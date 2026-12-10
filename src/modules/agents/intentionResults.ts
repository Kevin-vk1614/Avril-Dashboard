/**
 * Resumen determinista de un cambio de intención con resultados parciales.
 *
 * Se usa cuando el backend guardó la intención general y/o algunas particulares
 * y omitió otras (p. ej. arneses sin agente activo). El mensaje debe decir
 * exactamente qué se guardó y qué no.
 */
export function summarizeStrategyChange(data: {
  strategic?: unknown;
  strategicUpdated?: unknown;
  appliedHarnessIntentions?: unknown;
  skippedHarnessIntentions?: unknown;
  note?: unknown;
}): string {
  const strategic = typeof data.strategic === 'string' && data.strategic.trim() ? data.strategic : '—';
  const applied = Array.isArray(data.appliedHarnessIntentions)
    ? data.appliedHarnessIntentions.filter((entry): entry is string => typeof entry === 'string')
    : [];
  const skipped = Array.isArray(data.skippedHarnessIntentions)
    ? data.skippedHarnessIntentions
        .map((entry) =>
          entry && typeof entry === 'object' && typeof (entry as { harnessType?: unknown }).harnessType === 'string'
            ? (entry as { harnessType: string }).harnessType
            : null
        )
        .filter((entry): entry is string => Boolean(entry))
    : [];

  const strategicUpdated = data.strategicUpdated !== false;
  return [
    strategicUpdated
      ? `Intención general actualizada: ${strategic}`
      : 'Intención general sin cambios.',
    applied.length ? `Particulares aplicadas: ${applied.join(', ')}.` : 'Sin particulares aplicadas.',
    skipped.length ? `Omitidas sin agente activo: ${skipped.join(', ')}.` : '',
    typeof data.note === 'string' && data.note.trim() ? data.note.trim() : '',
  ]
    .filter(Boolean)
    .join(' ');
}
