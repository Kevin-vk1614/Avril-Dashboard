/**
 * Lógica PURA del detalle de nodo del Agent Office (S01 · Kevin): General / Extensions / Runs.
 * Sin red ni React. Compatible con Node type stripping (sin enums) para probarla con node --test.
 *
 * Contrato consumido (Alejandro · feat/s01-backend):
 *   GET  /api/orchestration/swarmy/extensions?agentKey=  -> { ok, extensions: ExtensionItem[] }
 *   POST /api/orchestration/swarmy/extensions            -> { action:'toggle', agentKey, extensionId, enabled }
 *   Runs: eventos orchestratorEvents con payload.extensionId
 *         ('tool.call.completed' = ok, 'error.reported' = BLOCKED | FAILED).
 *
 * Reglas: nunca mostrar secretos; nunca inventar estados; origen mock/real siempre explícito.
 */

export type ExtensionTool = {
  id: string;
  name: string;
  description?: string;
  permission: 'read' | 'write';
  requiresHumanApproval?: boolean;
};

export type ExtensionItem = {
  extensionId: string;
  name: string;
  description: string | null;
  type: 'MCP' | 'API' | 'tool' | 'skill';
  harnessOrigin: string;
  codeUrl: string | null;
  tools: ExtensionTool[];
  hasCredentialRef: boolean;
  assigned: boolean;
  enabled: boolean;
  updatedAt?: string;
};

export type RunEventLike = {
  _id?: string;
  type: string;
  createdAt: string;
  runId?: string;
  payload?: unknown;
};

export type ExtensionRunStatus = 'ok' | 'failed' | 'blocked';

export type ExtensionRun = {
  id: string;
  runId: string;
  at: string;
  agentKey: string;
  extensionId: string;
  extensionName: string;
  tool: string;
  status: ExtensionRunStatus;
  origin: 'real' | 'mock' | 'unknown';
  harnessOrigin?: string;
  codeUrl?: string;
  httpStatus?: number;
  code?: string;
  /** Proveedor que atendió la llamada (p. ej. 'you.com'). Solo si el backend lo envía. */
  provider?: string;
  /** Clasificación del error (p. ej. 'rate_limited', 'auth', 'protocol'). Solo si el backend la envía. */
  errorKind?: string;
  /** Origen del error (p. ej. 'provider', 'mcp', 'gateway'). Solo si el backend lo envía. */
  errorSource?: string;
  /** Código JSON-RPC cuando existe. */
  rpcCode?: number | string;
  /** Correlación con el proveedor (p. ej. search_uuid). */
  requestId?: string;
  latencyMs?: number;
  /** Aclaración cuando el estado mostrado difiere del evento (p. ej. HTTP 200 con error del proveedor). */
  note?: string;
  /** Resultado real (ya sin secretos y truncado). Solo si status === 'ok'. */
  output?: string;
  /** Error real (ya sin secretos y truncado). Solo si status !== 'ok'. */
  error?: string;
};

export const MAX_OUTPUT_CHARS = 1500;
export const HIDDEN = '(oculto)';

// ---------------------------------------------------------------------------
// Secretos
// ---------------------------------------------------------------------------

const SECRET_KEY =
  /^(api[_-]?key|apikey|token|secret|password|passwd|authorization|credential|credentials|private[_-]?key|access[_-]?token|refresh[_-]?token|bearer|cookie|serversecret|credentialref)$/i;

const SECRET_TEXT = new RegExp(
  [
    'sk-[A-Za-z0-9_-]{16,}',
    'ghp_[A-Za-z0-9]{20,}',
    'github_pat_[A-Za-z0-9_]{20,}',
    'xox[abp]-[A-Za-z0-9-]{10,}',
    'AIza[0-9A-Za-z_-]{20,}',
    'Bearer\\s+[A-Za-z0-9._~+/=-]{8,}',
    '(?:api[_-]?key|token|secret|password)["\']?\\s*[:=]\\s*["\']?[^\\s"\',;}]{4,}',
  ].join('|'),
  'gi'
);

export function redactText(text: string): string {
  return text.replace(SECRET_TEXT, HIDDEN);
}

export function redactValue(value: unknown, key?: string, depth = 0): unknown {
  if (depth > 8) return HIDDEN;
  if (key && SECRET_KEY.test(key)) return HIDDEN;
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, undefined, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactValue(v, k, depth + 1);
    }
    return out;
  }
  return value;
}

function truncate(text: string, max = MAX_OUTPUT_CHARS): string {
  return text.length > max ? `${text.slice(0, max)} …` : text;
}

/** Convierte cualquier salida a texto legible, sin secretos y acotado. */
export function safeDisplay(value: unknown): string {
  if (value === undefined || value === null) return '';
  const redacted = redactValue(value);
  const text = typeof redacted === 'string' ? redacted : JSON.stringify(redacted, null, 2);
  return truncate(text ?? '');
}

/** Solo enlaces http(s): evita javascript: u otros esquemas en href. */
export function safeHttpUrl(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function ms(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Extrae de los eventos las ejecuciones de EXTENSIONES de un agente.
 * - tool.call.completed + payload.extensionId   -> ok (resultado real en payload.output)
 *     …salvo que traiga payload.errorKind o payload.isError === true -> failed (p. ej. rate_limited con HTTP 200)
 * - error.reported (BLOCKED)                    -> blocked (rechazada: deshabilitada/permisos/aprobación)
 * - error.reported (otro) / tool.call.failed    -> failed
 * Ignora eventos de otros agentes o que no sean de extensiones. Más reciente primero.
 */
export function extensionRunsFromEvents(events: RunEventLike[], agentKey: string): ExtensionRun[] {
  const seen = new Set<string>();
  const runs: ExtensionRun[] = [];

  for (const e of events) {
    const p = asRecord(e.payload);
    const extensionId = str(p.extensionId) ?? str(p.extension);
    if (!extensionId) continue;
    if (str(p.agentKey) !== agentKey) continue;

    const errorKind = str(p.errorKind);
    let status: ExtensionRunStatus | null = null;
    let note: string | undefined;
    if (e.type === 'tool.call.completed') {
      // Un "completed" que trae un error clasificado NO es un éxito (p. ej. rate_limited con HTTP 200).
      if (errorKind || p.isError === true) {
        status = 'failed';
        note = 'El servidor respondió sin error de transporte, pero el proveedor reportó un error.';
      } else {
        status = 'ok';
      }
    } else if (e.type === 'tool.call.failed') status = 'failed';
    else if (e.type === 'error.reported') {
      status = String(p.status ?? '').toUpperCase() === 'BLOCKED' ? 'blocked' : 'failed';
    }
    if (!status) continue;

    const runId = str(e.runId) ?? 'sin-run';
    const id = e._id ?? `${runId}:${e.type}:${e.createdAt}:${extensionId}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const origin = p.isMock === true ? 'mock' : p.isMock === false ? 'real' : 'unknown';
    const httpStatus = typeof p.httpStatus === 'number' ? p.httpStatus : undefined;
    const rpcCode =
      typeof p.rpcCode === 'number' ? p.rpcCode : str(p.rpcCode) !== undefined ? redactText(str(p.rpcCode) as string) : undefined;
    const clean = (v: unknown): string | undefined => {
      const t = str(v);
      return t ? truncate(redactText(t), 120) : undefined;
    };

    runs.push({
      id,
      runId,
      at: e.createdAt,
      agentKey,
      extensionId,
      extensionName: str(p.extensionName) ?? extensionId,
      tool: str(p.tool) ?? 'desconocida',
      status,
      origin,
      harnessOrigin: str(p.harnessOrigin),
      codeUrl: safeHttpUrl(p.codeUrl),
      httpStatus,
      code: str(p.code),
      provider: clean(p.provider),
      errorKind: clean(errorKind),
      errorSource: clean(p.errorSource),
      rpcCode,
      requestId: clean(p.requestId),
      latencyMs: typeof p.latencyMs === 'number' && Number.isFinite(p.latencyMs) ? Math.round(p.latencyMs) : undefined,
      note,
      ...(status === 'ok'
        ? { output: safeDisplay(p.output) }
        : {
            error: truncate(
              redactText(str(p.reason) ?? str(p.error) ?? str(p.errorMessage) ?? (errorKind ? `Error del proveedor: ${errorKind}` : 'Sin detalle del error.'))
            ),
          }),
    });
  }

  return runs.sort((a, b) => ms(b.at) - ms(a.at));
}

// ---------------------------------------------------------------------------
// Extensions
// ---------------------------------------------------------------------------

/** Normaliza la respuesta del backend sin asumir que todos los campos llegan. */
export function normalizeExtensions(raw: unknown): ExtensionItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ExtensionItem[] = [];
  for (const r of raw) {
    const o = asRecord(r);
    const extensionId = str(o.extensionId);
    if (!extensionId) continue;
    const type = o.type === 'MCP' || o.type === 'API' || o.type === 'tool' || o.type === 'skill' ? o.type : 'tool';
    out.push({
      extensionId,
      name: str(o.name) ?? extensionId,
      description: str(o.description) ?? null,
      type,
      harnessOrigin: str(o.harnessOrigin) ?? 'Sin origen declarado',
      codeUrl: safeHttpUrl(o.codeUrl) ?? null,
      tools: Array.isArray(o.tools)
        ? o.tools.flatMap((t): ExtensionTool[] => {
            const to = asRecord(t);
            const id = str(to.id);
            if (!id) return [];
            return [
              {
                id,
                name: str(to.name) ?? id,
                description: str(to.description),
                permission: to.permission === 'write' ? 'write' : 'read',
                requiresHumanApproval: to.requiresHumanApproval === true,
              },
            ];
          })
        : [],
      hasCredentialRef: o.hasCredentialRef === true,
      assigned: o.assigned === true,
      enabled: o.enabled === true,
      updatedAt: str(o.updatedAt),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// General
// ---------------------------------------------------------------------------

export type IntentionsLike = { strategic?: string | null; harness?: Record<string, string> | null } | null;

/** Intención del agente: la de su arnés si existe; si no, la estratégica de la sesión. */
export function pickIntent(
  intentions: IntentionsLike,
  harnessType?: string
): { text: string; scope: 'harness' | 'strategic' } | null {
  if (!intentions) return null;
  const h = harnessType ? intentions.harness?.[harnessType] : undefined;
  if (h && h.trim()) return { text: h.trim(), scope: 'harness' };
  if (intentions.strategic && intentions.strategic.trim()) return { text: intentions.strategic.trim(), scope: 'strategic' };
  return null;
}

/** Texto de error legible para mensajes de la API (nunca expone secretos). */
export function apiErrorMessage(body: unknown, fallback: string): string {
  const err = asRecord(asRecord(body).error);
  const msg = str(err.message);
  return redactText(msg ?? fallback);
}
