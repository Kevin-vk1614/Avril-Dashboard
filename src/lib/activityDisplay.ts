/**
 * S2/S3 — nombres humanos para actividades y resultados.
 *
 * La UI no debe mostrar claves internas (`invoke_extension`, `fetch_url`) como
 * título principal. El catálogo ya declara la etiqueta del arnés y de la
 * actividad; este módulo la resuelve sin inventar datos de resultado.
 */
import { HARNESS_CATALOG, isHarnessType } from '../../convex/lib/harnessActivities.ts';

export type ActivityDisplayItem = {
  harnessType: string;
  activity: string;
  title?: string;
  input?: unknown;
  summary?: unknown;
  result?: unknown;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function humanActivityName(item: ActivityDisplayItem): string {
  if (isHarnessType(item.harnessType)) {
    const harness = HARNESS_CATALOG[item.harnessType];
    const definition = harness.activities.find((activity) => activity.key === item.activity);
    if (definition?.label) return definition.label;
  }
  return item.title?.trim() || item.activity;
}

export function humanActivityLabel(item: ActivityDisplayItem): string {
  if (isHarnessType(item.harnessType)) {
    const harness = HARNESS_CATALOG[item.harnessType];
    return `${harness.label} · ${humanActivityName(item)}`;
  }
  return item.title?.trim() || item.activity;
}

/** Dato pertinente y verificable del input/summary, sin afirmar un resultado. */
export function activityResultSubject(item: ActivityDisplayItem): string {
  const summary = asRecord(item.summary);
  const result = asRecord(item.result);
  const input = asRecord(item.input);
  const candidates: unknown[] = [
    summary.title,
    summary.name,
    summary.url,
    summary.finalUrl,
    summary.domain,
    summary.query,
    result.title,
    result.name,
    result.url,
    result.finalUrl,
    result.domain,
    input.url,
    input.domain,
    input.query,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      const value = candidate.trim();
      return value.length > 80 ? `${value.slice(0, 77)}…` : value;
    }
  }
  const count = summary.discovered ?? summary.verified ?? summary.completed ?? summary.pieces ?? summary.targets;
  if (typeof count === 'number' && Number.isFinite(count)) return `${count} resultado(s)`;
  if (Array.isArray(count)) return `${count.length} resultado(s)`;
  return '';
}

/** Título legible de un resultado real; si no hay dato, sólo la actividad. */
export function humanResultTitle(item: ActivityDisplayItem): string {
  const subject = activityResultSubject(item);
  return subject ? `${humanActivityName(item)} · ${subject}` : humanActivityName(item);
}
