/**
 * Agent Router — llamada server-side a un agente externo (seat).
 *
 * El Dashboard sólo conoce el contrato del router (`POST /run`); el router
 * resuelve la URL del seat y su credencial. Nada de secretos en el cliente:
 * `AGENT_ROUTER_TOKEN` vive sólo en el entorno del servidor.
 *
 * Ver `router/README.md`. Primer adaptador: Hermes.
 */

export type AgentRouterCall = {
  seatRef: string;
  runtimeSessionKey: string;
  message: string;
  systemPrompt?: string;
  timeoutMs?: number;
};

export type AgentRouterResult =
  | { ok: true; reply: string; durationMs?: number }
  | { ok: false; status: number; error: string };

const DEFAULT_TIMEOUT_MS = 120_000;

export function isAgentRouterConfigured(): boolean {
  return Boolean((process.env.AGENT_ROUTER_URL ?? '').trim() && (process.env.AGENT_ROUTER_TOKEN ?? '').trim());
}

export async function callAgentRouter(call: AgentRouterCall): Promise<AgentRouterResult> {
  const base = (process.env.AGENT_ROUTER_URL ?? '').trim().replace(/\/+$/, '');
  const token = (process.env.AGENT_ROUTER_TOKEN ?? '').trim();
  if (!base || !token) {
    return { ok: false, status: 503, error: 'AGENT_ROUTER_NOT_CONFIGURED' };
  }

  const timeoutMs = Math.min(Math.max(Number(call.timeoutMs) || DEFAULT_TIMEOUT_MS, 5_000), 300_000);

  try {
    const res = await fetch(`${base}/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        seatRef: call.seatRef,
        runtimeSessionKey: call.runtimeSessionKey,
        message: call.message,
        ...(call.systemPrompt ? { systemPrompt: call.systemPrompt } : {}),
        timeoutMs,
      }),
      signal: AbortSignal.timeout(timeoutMs + 5_000),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const detail =
        (typeof data?.error === 'string' && data.error) || `Agent Router respondió HTTP ${res.status}`;
      return { ok: false, status: res.status, error: detail };
    }

    const reply = typeof data.reply === 'string' ? data.reply.trim() : '';
    if (!reply) return { ok: false, status: 502, error: 'El runtime externo devolvió una respuesta vacía.' };
    return { ok: true, reply, durationMs: typeof data.durationMs === 'number' ? data.durationMs : undefined };
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}
