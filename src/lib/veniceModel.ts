/**
 * Modelo Venice por defecto de Avril.
 *
 * El identificador está verificado contra el catálogo de Venice y responde
 * correctamente. No hay fallback silencioso: si el modelo no está disponible,
 * el llamador recibe el error real.
 */
export const DEFAULT_VENICE_MODEL = 'deepseek-v4-1-flash-1017';

export function resolveVeniceModel(): string {
  return process.env.VENICE_MODEL?.trim() || DEFAULT_VENICE_MODEL;
}

export function veniceModelLabel(model = resolveVeniceModel()): string {
  if (model === DEFAULT_VENICE_MODEL) return 'DeepSeek V4.1 Flash 1017 · Venice';
  return `${model} · Venice`;
}
