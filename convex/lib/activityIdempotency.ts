/**
 * Claves estables para idempotencia de encolado.
 *
 * No se guardan argumentos: solo un hash estable de los args. La clave incluye
 * sesión + agente + capacidad + tool, de modo que dos agentes distintos no se
 * pisan y el mismo agente puede repetir una ejecución de forma intencional.
 */

export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

export function hashStable(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function buildExtensionIdempotencyKey(input: {
  sessionId: string;
  agentKey: string;
  extensionId: string;
  toolId: string;
  args: unknown;
}): string {
  const payload = stableStringify(input.args ?? {});
  return `ext:${input.sessionId}:${input.agentKey}:${input.extensionId}:${input.toolId}:${hashStable(payload)}`.slice(
    0,
    240,
  );
}
