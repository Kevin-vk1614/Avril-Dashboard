/**
 * Política compartida de recomendación de actividades.
 *
 * No ejecuta ni asigna nada: clasifica qué prototipos no deben recomendarse
 * automáticamente y define el contrato de salida del recomendador acotado.
 * La usan el selector de Office y el endpoint de recomendaciones.
 */
import { HARNESS_CATALOG } from '../../../convex/lib/harnessActivities';
import type { HarnessType } from '../../../convex/lib/harnessActivities';
import { HARNESS_CONTRACTS } from '../../../convex/lib/harnessContracts';

export const ACTIVITY_RECOMMENDATION_VERSION = 1;

export type ActivityRecommendationResult = {
  harnessType: HarnessType;
  activity: string;
  reason: string;
  /** Solo valores validados contra el contexto permitido; nunca inventados. */
  parameters: Record<string, string>;
  expectedResult: string;
};

export type ActivityRecommendationUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

export type ActivityRecommendationResponse = {
  ok: true;
  recommendations: ActivityRecommendationResult[];
  fallback: boolean;
  contextKey: string;
  reason?: string;
  provider?: string;
  model?: string;
  usage?: ActivityRecommendationUsage;
};

/** Devuelve la advertencia si el prototipo no debe recomendarse automáticamente. */
export function activityRecommendationCaution(
  harnessType: HarnessType,
  activityKey: string
): string | null {
  const activity = HARNESS_CATALOG[harnessType].activities.find((entry) => entry.key === activityKey);
  if (!activity) return 'Actividad fuera del catálogo.';
  const contract = HARNESS_CONTRACTS[harnessType];
  const contractActivity = contract.activities.find((entry) => entry.activity === activityKey);
  const synthetic =
    contractActivity?.supportsDefaults === true &&
    /sint[eé]tic|synthetic/i.test(contractActivity.defaultDataLabel ?? '');
  if (synthetic) {
    return 'Prototipo con datos sintéticos por defecto: no se recomienda sin datos propios.';
  }
  if (activity.origin === 'original' && activity.inputFields.length === 0) {
    return 'Objetivo y pipeline fijos del prototipo: no se recomienda para esta sesión.';
  }
  return null;
}

export function isRecommendableActivity(harnessType: HarnessType, activityKey: string): boolean {
  return activityRecommendationCaution(harnessType, activityKey) === null;
}

/** Nombre para el usuario; no expone la etiqueta técnica original/adicional. */
export function naturalActivityLabel(label: string): string {
  return label.replace(/\s*\((?:original|adicional)\)\s*$/i, '').trim();
}
