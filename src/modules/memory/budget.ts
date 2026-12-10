/**
 * Presupuesto de tokens de un turno (I02 endurecido).
 *
 * El loop de herramientas reenvía el prompt COMPLETO en cada paso: el costo de
 * un turno es la suma de todas las inferencias, no el de la primera. Este módulo
 * es puro (sin Convex, sin red) y lleva esa contabilidad:
 *
 *   - `reserve()` se llama ANTES de cada inferencia y decide si se puede hacer.
 *   - `record()` se llama DESPUÉS con los tokens reales del proveedor (`usage`).
 *   - Si no se puede continuar, el turno se cierra con una nota explícita; nunca
 *     se recorta el contexto en silencio.
 *
 * La primera inferencia de un turno no se bloquea: puede incluir un mensaje largo
 * del usuario (briefs de hasta 56 KB) y recortarlo cambiaría la petición. Esa
 * primera llamada fija el techo real de las siguientes.
 */
import type { MemoryConfig } from './config.ts';
import { estimateTokens } from './context.ts';

/**
 * Ajusta el presupuesto del turno al saldo autorizado. En presupuestos
 * pequeños la reserva de síntesis no puede consumir todo el tope; si no, la
 * primera inferencia se rechaza antes de empezar. La reserva se reduce de
 * forma proporcional y se elimina en topes mínimos.
 */
export function withAuthorizedTurnBudget(base: MemoryConfig, effectiveBudget: number): MemoryConfig {
  const budget = Math.max(1, Math.trunc(effectiveBudget));
  const reserve =
    budget <= 5_000
      ? 0
      : Math.min(base.synthesisReserveTokens, Math.max(0, Math.floor(budget * 0.25)));
  return {
    ...base,
    turnInputBudgetTokens: Math.min(base.turnInputBudgetTokens, Math.max(4_000, budget)),
    turnTotalBudgetTokens: budget,
    maxInferenceTokens: Math.min(base.maxInferenceTokens, 20_000),
    synthesisReserveTokens: reserve,
  };
}

export type TurnStopReason =
  | 'final'
  | 'turn_budget'
  | 'inference_limit'
  | 'max_steps'
  | 'timeout'
  | 'error';

export type InferenceCallKind =
  | 'chat'
  | 'tool_followup'
  | 'interpretation'
  | 'compaction'
  | 'synthesis';

export type BudgetDecision =
  | { ok: true; firstCall: boolean; overBudget: boolean }
  | { ok: false; reason: 'turn_budget' | 'inference_limit'; message: string };

/** Margen por mensajes, roles y metadatos que el proveedor añade al prompt. */
export const PROMPT_TOKEN_OVERHEAD = 700;

export type PromptParts = {
  system?: string | null;
  summary?: string | null;
  contextNote?: string | null;
  intentionReminder?: string | null;
  message?: string | null;
  history?: Array<{ content: string }> | null;
  loop?: Array<{ content: string }> | null;
};

/** Estimación del prompt completo de una inferencia (misma heurística que I02). */
export function estimatePromptTokens(parts: PromptParts, overhead = PROMPT_TOKEN_OVERHEAD): number {
  let total = overhead;
  total += estimateTokens(parts.system ?? '');
  total += estimateTokens(parts.summary ?? '');
  total += estimateTokens(parts.contextNote ?? '');
  total += estimateTokens(parts.intentionReminder ?? '');
  total += estimateTokens(parts.message ?? '');
  for (const message of parts.history ?? []) total += estimateTokens(message.content) + 6;
  for (const message of parts.loop ?? []) total += estimateTokens(message.content) + 6;
  return total;
}

export type TurnBudgetSummary = {
  inputTokens: number;
  outputTokens: number;
  calls: number;
  limit: number;
  /** P3.2 — tope total (input+output) cuando hay presupuesto autorizado; 0 = no aplica. */
  totalLimit: number;
  reserveTokens: number;
  calibrationRatio: number;
  costUsd: number;
  elapsedMs: number;
  overBudget: boolean;
  stopReason: TurnStopReason;
};

export class TurnBudget {
  private inputSpent = 0;
  private outputSpent = 0;
  private calls = 0;
  private firstCallSeen = false;
  private inferenceCeiling: number;
  private overBudget = false;
  private stopReason: TurnStopReason = 'final';
  /** Ratio observado actual/estimado; solo puede crecer para no ser optimista. */
  private estimateRatio = 1;
  private costUsd = 0;
  private elapsedMs = 0;

  private readonly config: MemoryConfig;

  constructor(config: MemoryConfig) {
    this.config = config;
    this.inferenceCeiling = config.maxInferenceTokens;
  }

  get inputTokens(): number {
    return this.inputSpent;
  }

  get outputTokens(): number {
    return this.outputSpent;
  }

  get callCount(): number {
    return this.calls;
  }

  get remainingTurnTokens(): number {
    return Math.max(0, this.config.turnInputBudgetTokens - this.inputSpent);
  }

  /** P3.2 — lo que queda del presupuesto total autorizado (input+output). */
  get remainingTotalTokens(): number {
    const total = this.config.turnTotalBudgetTokens;
    if (!total) return Number.POSITIVE_INFINITY;
    return Math.max(0, total - this.inputSpent - this.outputSpent);
  }

  get synthesisReserveTokens(): number {
    return this.config.synthesisReserveTokens;
  }

  get calibrationRatio(): number {
    return this.estimateRatio;
  }

  get cost(): number {
    return this.costUsd;
  }

  /** Lo que queda para tools si se aparta la reserva de síntesis. */
  get remainingSpendableTokens(): number {
    return Math.max(0, this.remainingTurnTokens - this.config.synthesisReserveTokens);
  }

  get inferenceLimit(): number {
    return this.inferenceCeiling;
  }

  /** Decide si cabe una inferencia más. No consume presupuesto. */
  reserve(
    estimatedTokens: number,
    options: { kind?: InferenceCallKind; useSynthesisReserve?: boolean } = {},
  ): BudgetDecision {
    const rawEstimate = Math.max(0, Math.trunc(estimatedTokens));
    const estimate = Math.max(1, Math.ceil(rawEstimate * this.estimateRatio));
    const reserve =
      options.useSynthesisReserve && options.kind !== 'synthesis' ? this.config.synthesisReserveTokens : 0;

    const firstCall = !this.firstCallSeen;
    if (firstCall) {
      this.firstCallSeen = true;
      // La primera llamada ya no es una excepción: fija el techo de las
      // siguientes, pero debe caber en el presupuesto como cualquier otra.
      this.inferenceCeiling = Math.max(this.config.maxInferenceTokens, estimate);
      if (estimate > this.config.turnInputBudgetTokens) this.overBudget = true;
    }

    if (estimate > this.inferenceCeiling) {
      return {
        ok: false,
        reason: 'inference_limit',
        message:
          `La siguiente inferencia necesitaría ~${estimate} tokens y el techo por inferencia es ` +
          `${this.inferenceCeiling}.`,
      };
    }

    // P3.2 — presupuesto autorizado (misión/delegación): input + output reales.
    // La salida de la próxima llamada es desconocida; se acota por la entrada y
    // `record` marca overBudget si el total real excede.
    const totalLimit = this.config.turnTotalBudgetTokens;
    if (totalLimit > 0 && this.inputSpent + this.outputSpent + estimate > totalLimit) {
      return {
        ok: false,
        reason: 'turn_budget',
        message:
          `La siguiente inferencia necesitaría ~${estimate} tokens más; el presupuesto ` +
          `del turno ya usó ${this.inputSpent + this.outputSpent} de ${totalLimit}.`,
      };
    }

    if (this.inputSpent + estimate + reserve > this.config.turnInputBudgetTokens) {
      return {
        ok: false,
        reason: 'turn_budget',
        message:
          `La siguiente inferencia necesitaría ~${estimate} tokens más` +
          `${reserve > 0 ? ` (reserva de síntesis ${reserve})` : ''}; el turno ya usó ` +
          `${this.inputSpent} de ${this.config.turnInputBudgetTokens}.`,
      };
    }

    return { ok: true, firstCall, overBudget: this.overBudget };
  }

  /** Registra una inferencia ya ejecutada. `actualInput` manda sobre la estimación. */
  record(actualInput: number, actualOutput: number, estimatedInput = actualInput): void {
    const input = Number.isFinite(actualInput) && actualInput > 0 ? Math.trunc(actualInput) : Math.trunc(estimatedInput);
    const output = Number.isFinite(actualOutput) && actualOutput > 0 ? Math.trunc(actualOutput) : 0;
    this.inputSpent += Math.max(0, input);
    this.outputSpent += Math.max(0, output);
    this.calls += 1;
    if (estimatedInput > 0 && input > 0) {
      const ratio = input / estimatedInput;
      if (Number.isFinite(ratio) && ratio > this.estimateRatio) {
        this.estimateRatio = Math.min(2, Math.max(1, ratio));
      }
    }
    if (this.inputSpent > this.config.turnInputBudgetTokens) this.overBudget = true;
    const totalLimit = this.config.turnTotalBudgetTokens;
    if (totalLimit > 0 && this.inputSpent + this.outputSpent > totalLimit) this.overBudget = true;
  }

  stop(reason: TurnStopReason): void {
    this.stopReason = reason;
  }

  recordCost(costUsd: number): void {
    if (Number.isFinite(costUsd) && costUsd > 0) this.costUsd += costUsd;
  }

  setElapsed(ms: number): void {
    if (Number.isFinite(ms) && ms >= 0) this.elapsedMs = Math.trunc(ms);
  }

  get currentStopReason(): TurnStopReason {
    return this.stopReason;
  }

  summary(): TurnBudgetSummary {
    return {
      inputTokens: this.inputSpent,
      outputTokens: this.outputSpent,
      calls: this.calls,
      limit: this.config.turnInputBudgetTokens,
      totalLimit: this.config.turnTotalBudgetTokens,
      reserveTokens: this.config.synthesisReserveTokens,
      calibrationRatio: this.estimateRatio,
      costUsd: this.costUsd,
      elapsedMs: this.elapsedMs,
      overBudget: this.overBudget,
      stopReason: this.stopReason,
    };
  }

  /** Nota legible para cerrar el turno sin interrumpir en silencio. */
  closingNote(reason: TurnStopReason, detail?: string): string {
    const spent = `entrada ${this.inputSpent}/${this.config.turnInputBudgetTokens} tokens, ${this.calls} inferencia(s)`;
    const why =
      reason === 'turn_budget'
        ? 'se alcanzó el presupuesto acumulado del turno'
        : reason === 'inference_limit'
          ? 'la siguiente inferencia superaba el contexto permitido por llamada'
          : reason === 'timeout'
            ? 'se alcanzó el tiempo máximo del loop'
            : reason === 'max_steps'
              ? 'se alcanzó el máximo de pasos del loop'
              : 'el turno se cerró';
    return [
      `_(Turno cerrado: ${why} · ${spent}. La traza y los resultados ya ejecutados quedaron guardados._${detail ? ` ${detail}` : ''})_`,
    ].join('');
  }
}
