/**
 * Cliente del conector Enterprise (endpoint aditivo del launcher Hermes).
 *
 * El Dashboard no conoce el runtime: pide listar/conectar/desconectar seats y el
 * conector aplica MCP + router + credenciales en el plano Enterprise.
 * Credenciales sólo server-side.
 */

export type EnterpriseSeat = {
  companyId: string;
  name: string;
  engine: 'hermes';
  status: string;
  url: string | null;
  apiPort: number | null;
  binding: { sessionId: string; agentKey: string } | null;
};

export type ConnectorResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

function config() {
  const base = (process.env.ENTERPRISE_CONNECTOR_URL ?? '').trim().replace(/\/+$/, '');
  const token = (process.env.ENTERPRISE_CONNECTOR_TOKEN ?? '').trim();
  return { base, token };
}

export function isEnterpriseConnectorConfigured(): boolean {
  const { base, token } = config();
  return Boolean(base && token);
}

async function call<T>(
  path: string,
  init: RequestInit,
  timeoutMs: number
): Promise<ConnectorResult<T>> {
  const { base, token } = config();
  if (!base || !token) return { ok: false, status: 503, error: 'ENTERPRISE_CONNECTOR_NOT_CONFIGURED' };

  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await res.json().catch(() => null)) as any;
    if (!res.ok || !data?.success) {
      const detail = (typeof data?.error === 'string' && data.error) || `Conector HTTP ${res.status}`;
      return { ok: false, status: res.status, error: detail };
    }
    return { ok: true, data: data as T };
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function listEnterpriseSeats(): Promise<ConnectorResult<{ seats: EnterpriseSeat[] }>> {
  return await call<{ seats: EnterpriseSeat[] }>('/api/enterprise/seats', { method: 'GET' }, 15_000);
}

export async function connectEnterpriseSeat(input: {
  companyId: string;
  sessionId: string;
  agentKey: string;
}): Promise<ConnectorResult<{ companyId: string; sessionId: string; agentKey: string; seatRef: string }>> {
  return await call(
    `/api/enterprise/seats/${encodeURIComponent(input.companyId)}/connect`,
    {
      method: 'POST',
      body: JSON.stringify({ sessionId: input.sessionId, agentKey: input.agentKey }),
    },
    300_000
  );
}

export async function disconnectEnterpriseSeat(input: {
  companyId: string;
  sessionId: string;
  agentKey: string;
}): Promise<ConnectorResult<{ companyId: string; seatRef: string }>> {
  return await call(
    `/api/enterprise/seats/${encodeURIComponent(input.companyId)}/disconnect`,
    {
      method: 'POST',
      body: JSON.stringify({ sessionId: input.sessionId, agentKey: input.agentKey }),
    },
    300_000
  );
}
