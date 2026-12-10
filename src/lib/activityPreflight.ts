/**
 * S2 — preflight de una actividad concreta para un agente concreto.
 *
 * Módulo puro: defaults del catálogo, prefill desde Blueprint, requisitos
 * faltantes y decisión de confirmación. La ruta y el servidor siguen siendo la
 * autoridad final; esto sólo evita enviar formularios incompletos.
 */
import {
  HARNESS_CATALOG,
  getActivityDef,
  isHarnessType,
  type ActivityDef,
  type HarnessType,
} from '../../convex/lib/harnessActivities.ts';

export type BlueprintSectionLite = {
  key: string;
  status?: string;
  values?: string[];
};

export type PreflightDecisionInput = {
  missingCount: number;
  blockedReason: string | null;
  requiresMission: boolean;
  missionId: string;
  busy: boolean;
};

export function defaultActivityValues(harnessType: HarnessType, activityKey: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of getActivityDef(harnessType, activityKey).inputFields) {
    values[field.key] = field.defaultValue !== undefined ? String(field.defaultValue) : '';
  }
  return values;
}

/** Sólo datos confirmados del Blueprint; hipótesis/desconocido no prellenan. */
export function blueprintPrefill(
  sections: BlueprintSectionLite[],
): Record<string, Record<string, string>> {
  const known = (key: string) => {
    const section = sections.find((entry) => entry.key === key);
    if (!section || section.status === 'unknown' || section.status === 'hypothesis') return [];
    return (section.values ?? []).filter((value) => typeof value === 'string' && value.trim());
  };
  const website = known('website').find((value) => /^https?:\/\//i.test(value.trim()))?.trim();
  const idealCustomer = known('ideal_customer').join(' · ').trim();
  const values: Record<string, Record<string, string>> = {};
  if (website) values['site_audit:site_audit'] = { url: website };
  if (idealCustomer) values['discover_prospects:discover_prospects'] = { icp: idealCustomer };
  return values;
}

export function activityInitialValues(input: {
  harnessType: HarnessType;
  activityKey: string;
  sections?: BlueprintSectionLite[];
}): Record<string, string> {
  const prefill = blueprintPrefill(input.sections ?? [])[`${input.harnessType}:${input.activityKey}`];
  return { ...defaultActivityValues(input.harnessType, input.activityKey), ...(prefill ?? {}) };
}

function isValidUrl(value: string): boolean {
  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const parsed = new URL(candidate);
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

/** Campos obligatorios reales del catálogo; no inventa requisitos. */
export function missingRequiredFields(
  activity: ActivityDef,
  values: Record<string, string>,
): ActivityDef['inputFields'] {
  return activity.inputFields.filter((field) => {
    if (field.required !== true) return false;
    const value = String(values[field.key] ?? '').trim();
    if (!value) return true;
    if (field.type === 'url') return !isValidUrl(value);
    if (field.type === 'number') {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return true;
      if (field.min !== undefined && numeric < field.min) return true;
      if (field.max !== undefined && numeric > field.max) return true;
    }
    return false;
  });
}

export function activityDisplayLabel(harnessType: HarnessType, activityKey: string): string {
  return getActivityDef(harnessType, activityKey).label;
}

export function isActivityKey(harnessType: HarnessType, activityKey: string): boolean {
  return HARNESS_CATALOG[harnessType].activities.some((activity) => activity.key === activityKey);
}

/** Confirmación explícita: sin faltantes, sin bloqueo, con misión si se exige. */
export function canSubmitPreflight(input: PreflightDecisionInput): boolean {
  if (input.busy) return false;
  if (input.blockedReason) return false;
  if (input.missingCount > 0) return false;
  if (input.requiresMission && !input.missionId) return false;
  return true;
}

export function missionRequirementMessage(requiresMission: boolean, missionCount: number): string | null {
  if (!requiresMission) return null;
  if (missionCount === 0) {
    return 'Esta actividad requiere una misión existente. Créala desde Office (Misiones); no se crea automáticamente.';
  }
  return 'Selecciona la misión autorizada que financiará esta actividad.';
}

export function harnessOfAgentLike(agent: { agentKey: string; role?: string | null }): HarnessType | null {
  if (isHarnessType(agent.agentKey)) return agent.agentKey;
  if (isHarnessType(agent.role)) return agent.role;
  return null;
}
