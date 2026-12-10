/**
 * Render del Company Blueprint para el prompt de un agente (I03).
 *
 * Se apoya en el presupuesto de I02: el bloque va dentro del systemPrompt, así
 * que `estimateTokens(systemPrompt)` ya lo descuenta del historial. No hay una
 * segunda memoria ni una consulta por sección.
 */
import {
  BLUEPRINT_SECTIONS,
  STATUS_LABELS,
  computeBlueprintGaps,
  getSectionDef,
} from '../../../convex/lib/blueprint.ts';
import type { BlueprintSource, WorkspaceBlueprint } from '../../../convex/lib/blueprint.ts';
import { estimateTokens } from '../memory/context.ts';

function sourceLabel(source: BlueprintSource | undefined): string {
  if (!source) return '';
  const detail = source.url || source.activityId || source.tool || source.label;
  return detail ? ` · fuente: ${detail}` : '';
}

/**
 * Bloque compacto y priorizado. Devuelve null si no hay blueprint que mostrar
 * (el llamador decide si omite el bloque).
 */
export function buildCompanyBlueprintPromptBlock(
  blueprint: WorkspaceBlueprint | null | undefined,
  maxTokens: number,
  options: { canSave?: boolean } = {}
): string {
  const canSave = options.canSave !== false;
  const header = 'Company Blueprint (memoria empresarial; prevalece sobre el historial):';
  const rule = canSave
    ? 'Reglas: no inventes; lo confirmado prevalece; guarda hallazgos como researched/hypothesis, nunca confirmado.'
    : 'Reglas: no inventes; lo confirmado prevalece; no puedes modificarlo.';

  if (!blueprint) {
    return [
      header,
      '- Sin completar. Faltan las 8 secciones: identidad, sitio web, propuesta de valor, cliente ideal, productos/servicios, modelo de negocio, canales y recursos.',
      rule,
    ].join('\n');
  }

  const gaps = computeBlueprintGaps(blueprint.sections);
  const lines: string[] = [header];
  let used = estimateTokens(header) + estimateTokens(rule);

  for (const def of BLUEPRINT_SECTIONS) {
    const section = blueprint.sections.find((entry) => entry.key === def.key);
    if (!section || section.status === 'unknown' || section.values.length === 0) continue;

    const values = section.values.join(' · ');
    const clipped = values.length > 260 ? `${values.slice(0, 257)}…` : values;
    const line = `- ${def.label} [${STATUS_LABELS[section.status]}]: ${clipped}`;
    const cost = estimateTokens(line);
    if (used + cost > maxTokens) {
      lines.push('- … (más secciones omitidas por presupuesto; usa `get_company_blueprint`).');
      break;
    }
    lines.push(line);
    used += cost;
  }

  const missing = gaps.missing.map((key) => getSectionDef(key).short);
  const pending = gaps.pendingReview.map((key) => getSectionDef(key).short);
  lines.push(`- Desconocido explícito: ${missing.length ? missing.join(', ') : '—'}.`);
  if (pending.length) lines.push(`- Pendiente de revisión: ${pending.join(', ')}.`);
  lines.push(rule);

  return lines.join('\n');
}
