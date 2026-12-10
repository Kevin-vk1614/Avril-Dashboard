/**
 * Monid (SDD M0–M3) — capacidad de lectura acotada.
 *
 * Transporte elegido: HTTP API fija en `https://api.monid.ai` con clave de
 * servidor. El MCP hospedado exige OAuth, que el cliente MCP actual no soporta.
 *
 * Este módulo es puro salvo `monidFetch`: las guardas se prueban offline.
 * Nunca acepta URLs arbitrarias, endpoints de pago, escrituras, mensajería ni
 * recolección de credenciales/datos personales.
 */
export const MONID_BASE_URL = 'https://api.monid.ai';
export const MONID_EXTENSION_KEY = 'monid';
export const MONID_TOOLS = ['discover', 'inspect', 'run'] as const;
export type MonidTool = (typeof MONID_TOOLS)[number];

export const MONID_MAX_RESULTS = 5;
export const MONID_MAX_INPUT_BYTES = 8_192;
export const MONID_TIMEOUT_MS = 15_000;
export const MONID_POLL_TIMEOUT_MS = 60_000;

const FORBIDDEN_INPUT_KEY =
  /(pass(word)?|secret|token|api[_-]?key|credential|auth|cookie|session|email|phone|address|message|dm|send|post|comment|reply|follow|like|subscribe|purchase|pay|transfer|withdraw|delete|update|create)/i;

export class MonidBlocked extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MonidBlocked';
  }
}

export type MonidPlan = {
  kind?: string;
  extensionKey?: string | null;
  endpointUrl?: string | null;
  authMode?: string | null;
  credentialRef?: string | null;
};

/** Solo la extensión `monid` por transporte api; nada más usa este adaptador. */
export function assertMonidPlan(plan: MonidPlan, toolId: string): MonidTool {
  if (plan.kind !== 'api' || plan.extensionKey !== MONID_EXTENSION_KEY) {
    throw new MonidBlocked('monid: la capacidad no es la extensión Monid por transporte api.');
  }
  if (plan.endpointUrl && plan.endpointUrl.replace(/\/$/, '') !== MONID_BASE_URL) {
    throw new MonidBlocked('monid: endpoint no permitido; solo la API fija de Monid.');
  }
  if (!(MONID_TOOLS as readonly string[]).includes(toolId)) {
    throw new MonidBlocked(`monid: tool no permitida (${toolId}).`);
  }
  return toolId as MonidTool;
}

/**
 * La API real devuelve `amount` como número (docs) o como `{value, currency}`
 * (discover/inspect en vivo). Se aceptan ambas formas, siempre exigiendo 0 USD.
 */
function moneyOf(raw: unknown): { amount: number; currency: string } {
  if (typeof raw === 'number') return { amount: raw, currency: '' };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    return {
      amount: typeof record.value === 'number' ? record.value : Number.NaN,
      currency: typeof record.currency === 'string' ? record.currency : '',
    };
  }
  return { amount: Number.NaN, currency: '' };
}

/** Precio debe ser cero demostrable, en USD, sin tarifa plana oculta. */
export function assertFreePrice(price: unknown): { type: string; amount: number; currency: string } {
  if (!price || typeof price !== 'object' || Array.isArray(price)) {
    throw new MonidBlocked('monid: precio desconocido; no se ejecuta.');
  }
  const record = price as Record<string, unknown>;
  const amountField = moneyOf(record.amount);
  const amount = amountField.amount;
  const currency =
    amountField.currency || (typeof record.currency === 'string' ? record.currency : '');
  const flatFee =
    record.flatFee === null || record.flatFee === undefined ? 0 : moneyOf(record.flatFee).amount;
  const type = typeof record.type === 'string' ? record.type : '';
  if (!Number.isFinite(amount) || amount !== 0) throw new MonidBlocked('monid: endpoint de pago; solo free.');
  if (!Number.isFinite(flatFee) || flatFee !== 0) throw new MonidBlocked('monid: tarifa plana no free.');
  if (currency !== 'USD') throw new MonidBlocked('monid: moneda no verificable; solo USD free.');
  return { type, amount, currency };
}

/** Input acotado: objeto pequeño, sin claves de escritura/contacto/credenciales. */
export function sanitizeRunInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new MonidBlocked('monid: input debe ser un objeto.');
  }
  const record = input as Record<string, unknown>;
  const rejected = Object.keys(record).filter((key) => FORBIDDEN_INPUT_KEY.test(key));
  if (rejected.length) throw new MonidBlocked(`monid: input con claves no permitidas (${rejected.join(', ')}).`);
  if (JSON.stringify(record).length > MONID_MAX_INPUT_BYTES) throw new MonidBlocked('monid: input demasiado grande.');

  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === 'maxItems' || key === 'limit' || key === 'max_results') {
      const numeric = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(numeric)) throw new MonidBlocked(`monid: ${key} debe ser numérico.`);
      clean[key] = Math.min(MONID_MAX_RESULTS, Math.max(1, Math.trunc(numeric)));
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

/** `status` es el ciclo de vida; los errores del proveedor van aparte. */
export function providerError(providerResponse: unknown): string | null {
  if (!providerResponse || typeof providerResponse !== 'object') return null;
  const status = (providerResponse as Record<string, unknown>).httpStatus;
  if (typeof status !== 'number' || status < 400) return null;
  const error = (providerResponse as Record<string, unknown>).error;
  const message =
    error && typeof error === 'object' && typeof (error as Record<string, unknown>).message === 'string'
      ? String((error as Record<string, unknown>).message)
      : `HTTP ${status}`;
  return message.slice(0, 300);
}

/** Redacta la clave y cualquier cabecera sensible de un mensaje de error. */
export function redactMonidError(message: string, key?: string | null): string {
  let clean = message;
  if (key) clean = clean.split(key).join('[redacted]');
  return clean.replace(/monid_live_[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 300);
}

async function monidFetch(
  path: string,
  body: unknown,
  key: string,
  options: { allowAccepted?: boolean } = {}
): Promise<{ status: number; data: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MONID_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${MONID_BASE_URL}${path}`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    throw new MonidBlocked(
      redactMonidError(
        `monid: ${path} sin respuesta concluyente (${error instanceof Error ? error.message : String(error)}); no se reenvía.`,
        key
      )
    );
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 401 || response.status === 402 || response.status === 403) {
    throw new MonidBlocked(`monid: acceso denegado (HTTP ${response.status}).`);
  }
  if (response.status === 202) {
    if (!options.allowAccepted) throw new MonidBlocked('monid: respuesta asíncrona inesperada.');
    return { status: 202, data: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  }
  if (!response.ok) {
    const detail = redactMonidError(await response.text().catch(() => ''), key);
    throw new Error(`monid_http_${response.status}:${detail.slice(0, 200)}`);
  }
  return { status: response.status, data: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}

async function monidGet(path: string, key: string): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MONID_TIMEOUT_MS);
  try {
    const response = await fetch(`${MONID_BASE_URL}${path}`, {
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 402 || response.status === 403) {
      throw new MonidBlocked(`monid: acceso denegado (HTTP ${response.status}).`);
    }
    if (!response.ok) throw new Error(`monid_http_${response.status}`);
    return (await response.json().catch(() => ({}))) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

function resultItems(output: unknown): unknown[] {
  if (Array.isArray(output)) return output.slice(0, MONID_MAX_RESULTS);
  if (output && typeof output === 'object') {
    const record = output as Record<string, unknown>;
    for (const key of ['items', 'results', 'data', 'posts', 'videos']) {
      if (Array.isArray(record[key])) return (record[key] as unknown[]).slice(0, MONID_MAX_RESULTS);
    }
  }
  return output ? [output] : [];
}

/**
 * Ejecuta una tool Monid. Devuelve metadatos y contenido del proveedor; no
 * produce `text` de documento, así que no satisface la evidencia de Research.
 */
export async function runMonidTool(input: {
  plan: MonidPlan;
  toolId: string;
  args: Record<string, unknown>;
  env?: Record<string, string | undefined>;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}): Promise<Record<string, unknown>> {
  const tool = assertMonidPlan(input.plan, input.toolId);
  const env = input.env ?? process.env;
  const credentialRef = input.plan.credentialRef || 'MONID_API_KEY';
  const key = env[credentialRef];
  if (!key) throw new MonidBlocked(`monid: falta la clave de servidor (${credentialRef}).`);
  const wait = input.wait ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = input.now ?? (() => Date.now());
  const args = input.args ?? {};

  if (tool === 'discover') {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query || query.length > 300) throw new MonidBlocked('monid: discover requiere query (1–300).');
    const limit = Math.min(MONID_MAX_RESULTS, Math.max(1, Number(args.limit) || MONID_MAX_RESULTS));
    const { data } = await monidFetch('/v1/discover', { query, limit }, key);
    const results = Array.isArray(data.results) ? data.results.slice(0, MONID_MAX_RESULTS) : [];
    return {
      summary: { provider: 'monid', toolId: 'discover', count: results.length },
      items: results,
    };
  }

  if (tool === 'inspect') {
    const provider = typeof args.provider === 'string' ? args.provider.trim() : '';
    const endpoint = typeof args.endpoint === 'string' ? args.endpoint.trim() : '';
    if (!provider || !endpoint) throw new MonidBlocked('monid: inspect requiere provider y endpoint.');
    const { data } = await monidFetch('/v1/inspect', { provider, endpoint }, key);
    const price = assertFreePrice(data.price);
    return {
      summary: { provider: 'monid', toolId: 'inspect', endpointProvider: provider, endpoint, price },
      items: [],
    };
  }

  const provider = typeof args.provider === 'string' ? args.provider.trim() : '';
  const endpoint = typeof args.endpoint === 'string' ? args.endpoint.trim() : '';
  if (!provider || !endpoint) throw new MonidBlocked('monid: run requiere provider y endpoint.');

  // Revalidación inmediata antes de enviar: precio free demostrable.
  const inspected = await monidFetch('/v1/inspect', { provider, endpoint }, key);
  assertFreePrice(inspected.data.price);
  const payload = sanitizeRunInput(args.input);

  const started = await monidFetch('/v1/run', { provider, endpoint, input: payload }, key, {
    allowAccepted: true,
  });
  let run = started.data;
  if (started.status === 202) {
    const runId = typeof run.runId === 'string' ? run.runId : '';
    if (!runId) throw new MonidBlocked('monid: 202 sin runId; no se reenvía.');
    const deadline = now() + MONID_POLL_TIMEOUT_MS;
    for (;;) {
      if (now() >= deadline) {
        throw new MonidBlocked(`monid: run ${runId} sin terminar; revisa el runId, no se reenvió.`);
      }
      await wait(2_000);
      run = await monidGet(`/v1/runs/${encodeURIComponent(runId)}`, key);
      const status = String(run.status ?? '');
      if (status === 'COMPLETED' || status === 'FAILED') break;
    }
  }

  const status = String(run.status ?? '');
  if (status === 'FAILED') throw new Error('monid: el proveedor falló a nivel de infraestructura.');
  const providerFailure = providerError(run.providerResponse);
  return {
    summary: {
      provider: 'monid',
      toolId: 'run',
      runId: typeof run.runId === 'string' ? run.runId : null,
      endpointProvider: provider,
      endpoint,
      status,
      httpStatus:
        run.providerResponse && typeof run.providerResponse === 'object'
          ? (run.providerResponse as Record<string, unknown>).httpStatus ?? null
          : null,
      resultCount: typeof run.resultCount === 'number' ? run.resultCount : resultItems(run.output).length,
      price: run.price ?? null,
      billing: run.billing ?? null,
      providerError: providerFailure,
      createdAt: run.createdAt ?? null,
      completedAt: run.completedAt ?? null,
      provenance: 'monid_api',
    },
    items: resultItems(run.output),
    ...(providerFailure ? { note: `Error del proveedor: ${providerFailure}. No cuenta como evidencia.` } : {}),
  };
}
