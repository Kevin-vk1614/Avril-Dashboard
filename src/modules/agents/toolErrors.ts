/**
 * Errores de herramientas: lo que ve el usuario/modelo vs lo que se audita.
 *
 * El error crudo de Convex/HTTP se conserva en `agentToolCalls` para depurar,
 * pero nunca debe persistirse en el mensaje del chat. Este módulo es puro y lo
 * comparten los summaries, el turno y los tests.
 */

const MAX_USER_ERROR_CHARS = 320;

export function sanitizeToolError(raw: unknown): string {
  let text = String(raw ?? '')
    .replace(/\[Request ID:[^\]]*\]/gi, ' ')
    .replace(/\bServer Error\b/gi, ' ')
    .replace(/\bUncaught Error:\s*/gi, ' ')
    .replace(/\r/g, '\n');

  // Quita el stack: líneas que empiezan por "at " o "    at ".
  text = text
    .split('\n')
    .filter((line) => !/^\s*at\s+/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  const missingHarness = text.match(/No hay agente (?:activo )?para el arnés\s+([a-z]+)/i);
  if (missingHarness) {
    return `El arnés ${missingHarness[1]} no tiene un agente activo en esta sesión. Actívalo en Team antes de volver a intentarlo.`;
  }
  const missingHarness2 = text.match(/El arnés\s+([a-z]+)\s+no tiene un agente activo/i);
  if (missingHarness2) {
    return `El arnés ${missingHarness2[1]} no tiene un agente activo en esta sesión. Actívalo en Team antes de volver a intentarlo.`;
  }

  if (/Arnés no válido/i.test(text)) return 'El arnés indicado no es válido.';
  if (/no pertenece a la (organización|sesión)/i.test(text)) {
    return 'El recurso no pertenece a este workspace o a esta sesión.';
  }
  if (/write_requires_proposal/i.test(text)) {
    return 'Las escrituras externas requieren una propuesta y aprobación humana.';
  }
  if (!text) return 'La herramienta no pudo completar la operación.';
  return text.length > MAX_USER_ERROR_CHARS ? `${text.slice(0, MAX_USER_ERROR_CHARS)}…` : text;
}

/** Mensaje determinista para el turno cuando una tool no se ejecutó. */
export function describeToolFailureForUser(tool: string, raw: unknown): string {
  return `No se ejecutó ${tool}: ${sanitizeToolError(raw)}`;
}

/** Vocabulario operativo: una cola no es una actividad en curso. */
export function activityStatusLabel(status: unknown): string {
  switch (String(status ?? '')) {
    case 'queued':
      return 'en cola (no iniciada)';
    case 'running':
      return 'en curso';
    case 'completed':
      return 'completada';
    case 'failed':
      return 'fallida';
    case 'blocked':
      return 'bloqueada';
    case 'cancelled':
      return 'cancelada';
    default:
      return 'estado desconocido';
  }
}
