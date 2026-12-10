/**
 * Presupuesto de contexto de la memoria conversacional (I02).
 *
 * Todo es configurable por entorno para poder ajustar el punto de compactación
 * sin tocar código. Los valores son cotas de seguridad, no ventanas rígidas:
 * la selección real la hace `selectRecentMessages` con tokens estimados.
 *
 * Desde el endurecimiento de I02 hay DOS presupuestos distintos:
 *   - `maxContextTokens`: historial que se selecciona para una inferencia.
 *   - `turnInputBudgetTokens`: suma de entrada de TODAS las inferencias del
 *     turno (el loop de herramientas reenvía el prompt completo en cada paso).
 * `maxInferenceTokens` acota cada llamada concreta; si el turno la excede, se
 * cierra con una nota explícita en vez de truncar en silencio.
 */

export type MemoryConfig = {
  /** Presupuesto del historial seleccionado para una inferencia. */
  maxContextTokens: number;
  /** Tope de entrada de UNA inferencia (incluye sistema + resumen + historial + loop). */
  maxInferenceTokens: number;
  /** Tope acumulado de entrada de TODAS las inferencias de un turno. */
  turnInputBudgetTokens: number;
  /**
   * P3.2 — Tope acumulado de entrada + salida del turno cuando existe un
   * presupuesto autorizado externo (misión/delegación). `0` = no aplica.
   */
  turnTotalBudgetTokens: number;
  /** Presupuesto total propio del modo conversacional; no consume misión. */
  conversationTotalBudgetTokens: number;
  /** Tope de tokens de una observación de herramienta; el resto va a artefacto. */
  observationMaxTokens: number;
  /** Umbral a partir del cual el resultado completo se guarda como artefacto. */
  artifactThresholdTokens: number;
  /** Caracteres de preview que se muestran cuando hay artefacto. */
  artifactPreviewChars: number;
  /** Tokens mínimos de historial reciente que se conservan verbatim. */
  recentMinTokens: number;
  /** Backlog mínimo de mensajes sin resumir para justificar una compactación. */
  minCompactTokens: number;
  /** Tokens máximos del resumen acumulativo. */
  summaryMaxTokens: number;
  /** Ratio del presupuesto a partir del cual se compacta (0–1). */
  compactAtRatio: number;
  /** Tope de tokens por mensaje individual (solo para mensajes gigantes). */
  messageMaxTokens: number;
  /** Cota de seguridad de mensajes que se leen por turno. */
  recentMessageLimit: number;
  /** Tope de tokens del tramo que se envía al compactador. */
  compactionInputMaxTokens: number;
  /** Tope del Company Blueprint inyectado en el prompt. */
  blueprintMaxTokens: number;
  /** Reserva de entrada apartada para la síntesis final del turno. */
  synthesisReserveTokens: number;
};

function intFromEnv(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const raw = Number(env[key]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

function floatFromEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = Number(env[key]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(0.95, Math.max(0.5, raw));
}

export function readMemoryConfig(env: NodeJS.ProcessEnv = process.env): MemoryConfig {
  const maxContextTokens = intFromEnv(env, 'MEMORY_MAX_CONTEXT_TOKENS', 12_000, 2_000, 200_000);
  // El techo por inferencia debe caber sistema + historial + loop. Si es igual
  // al presupuesto de historial, el primer paso del loop ya no cabe.
  const defaultInferenceTokens = Math.max(maxContextTokens + 8_000, 20_000);
  const turnInputBudgetTokens = intFromEnv(env, 'MEMORY_TURN_INPUT_BUDGET', 48_000, 4_000, 400_000);
  const maxInferenceTokens = intFromEnv(
    env,
    'MEMORY_MAX_INFERENCE_TOKENS',
    defaultInferenceTokens,
    2_000,
    200_000
  );

  return {
    maxContextTokens,
    maxInferenceTokens,
    turnInputBudgetTokens: Math.max(turnInputBudgetTokens, maxInferenceTokens),
    turnTotalBudgetTokens: intFromEnv(env, 'MEMORY_TURN_TOTAL_BUDGET', 0, 0, 4_000_000),
    conversationTotalBudgetTokens: intFromEnv(
      env,
      'MEMORY_CONVERSATION_TOTAL_BUDGET',
      60_000,
      4_000,
      1_000_000
    ),
    observationMaxTokens: intFromEnv(env, 'MEMORY_OBSERVATION_MAX_TOKENS', 1_500, 300, 20_000),
    artifactThresholdTokens: intFromEnv(env, 'MEMORY_ARTIFACT_THRESHOLD_TOKENS', 2_000, 400, 50_000),
    artifactPreviewChars: intFromEnv(env, 'MEMORY_ARTIFACT_PREVIEW_CHARS', 600, 200, 4_000),
    recentMinTokens: intFromEnv(env, 'MEMORY_RECENT_MIN_TOKENS', 2_000, 400, 100_000),
    minCompactTokens: intFromEnv(env, 'MEMORY_MIN_COMPACT_TOKENS', 800, 100, 50_000),
    summaryMaxTokens: intFromEnv(env, 'MEMORY_SUMMARY_MAX_TOKENS', 900, 200, 8_000),
    compactAtRatio: floatFromEnv(env, 'MEMORY_COMPACT_AT_RATIO', 0.8),
    messageMaxTokens: intFromEnv(env, 'MEMORY_MESSAGE_MAX_TOKENS', 4_000, 300, 50_000),
    recentMessageLimit: intFromEnv(env, 'MEMORY_RECENT_MESSAGE_LIMIT', 120, 20, 200),
    compactionInputMaxTokens: intFromEnv(env, 'MEMORY_COMPACTION_INPUT_TOKENS', 8_000, 1_000, 100_000),
    blueprintMaxTokens: intFromEnv(env, 'MEMORY_BLUEPRINT_MAX_TOKENS', 700, 100, 4_000),
    synthesisReserveTokens: intFromEnv(env, 'MEMORY_SYNTHESIS_RESERVE_TOKENS', 8_000, 0, 24_000),
  };
}
