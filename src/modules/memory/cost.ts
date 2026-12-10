/**
 * Coste estimado por inferencia. Es telemetría separada del presupuesto de
 * contexto: la caché puede abaratar el costo sin reducir los tokens de entrada.
 * Los precios son opcionales; si no se configuran, el costo es 0 y no se finge.
 */
export type InferencePrices = {
  inputPerMillionUsd: number;
  cachedInputPerMillionUsd: number;
  outputPerMillionUsd: number;
};

export type UsageForCost = {
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
};

function price(env: NodeJS.ProcessEnv, key: string): number {
  const value = Number(env[key]);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

export function readInferencePrices(env: NodeJS.ProcessEnv = process.env): InferencePrices {
  return {
    inputPerMillionUsd: price(env, 'INFERENCE_COST_INPUT_PER_M'),
    cachedInputPerMillionUsd: price(env, 'INFERENCE_COST_CACHED_PER_M'),
    outputPerMillionUsd: price(env, 'INFERENCE_COST_OUTPUT_PER_M'),
  };
}

export function inferenceCostUsd(usage: UsageForCost, prices: InferencePrices): number {
  const prompt = Math.max(0, usage.promptTokens);
  const cached = Math.min(Math.max(0, usage.cachedTokens ?? 0), prompt);
  const uncached = Math.max(0, prompt - cached);
  const output = Math.max(0, usage.completionTokens);
  return (
    (uncached / 1_000_000) * prices.inputPerMillionUsd +
    (cached / 1_000_000) * prices.cachedInputPerMillionUsd +
    (output / 1_000_000) * prices.outputPerMillionUsd
  );
}
