#!/usr/bin/env node
/**
 * Agent Router — un contrato HTTP para hablar con agentes externos (seats).
 *
 * El Dashboard es agnóstico al runtime: sólo conoce `seatRef` y este contrato.
 * El router resuelve el seat (URL + credencial) en el servidor y adapta el
 * protocolo nativo del runtime. Primer adaptador: Hermes.
 *
 *   POST /run   Authorization: Bearer <ROUTER_TOKEN>
 *     { seatRef, runtimeSessionKey, message, systemPrompt?, timeoutMs? }
 *     → { ok: true, reply, seatRef, runtimeSessionKey, durationMs }
 *
 *   GET /health → { ok, seats: [seatRef...], version }
 *
 * Reglas:
 *   - Loopback por defecto (HOST=127.0.0.1). Sin Caddy para uso local.
 *   - Credenciales sólo en SEATS_FILE (0600) o env; nunca se devuelven ni se loguean.
 *   - No hay delegación, ni cola, ni tools: sólo conversación.
 */
import http from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

const VERSION = '0.1.0';
const HOST = process.env.ROUTER_HOST || '127.0.0.1';
const PORT = Number(process.env.ROUTER_PORT || 4010);
const TOKEN = process.env.ROUTER_TOKEN || '';
const SEATS_FILE = process.env.SEATS_FILE || '/etc/agent-router/seats.json';
const MAX_BODY_BYTES = 1_000_000;
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 300_000;

if (!TOKEN) {
  console.error('agent-router: falta ROUTER_TOKEN');
  process.exit(1);
}

/** @type {Record<string, {runtime: string, baseUrl: string, apiKey: string, model?: string}>} */
let seats = {};
let seatsMtimeMs = 0;
try {
  seats = JSON.parse(readFileSync(SEATS_FILE, 'utf8'));
  seatsMtimeMs = statSync(SEATS_FILE).mtimeMs;
} catch (err) {
  console.error(`agent-router: no pude leer SEATS_FILE=${SEATS_FILE}: ${err.message}`);
  process.exit(1);
}

/** Recarga el registro cuando el conector agrega/revoca un seat. */
function reloadSeatsIfChanged() {
  try {
    const mtime = statSync(SEATS_FILE).mtimeMs;
    if (mtime === seatsMtimeMs) return;
    seats = JSON.parse(readFileSync(SEATS_FILE, 'utf8'));
    seatsMtimeMs = mtime;
  } catch {
    /* se conserva el último registro válido */
  }
}
if (!seats || typeof seats !== 'object' || Array.isArray(seats)) {
  console.error('agent-router: SEATS_FILE debe ser un objeto { seatRef: { runtime, baseUrl, apiKey } }');
  process.exit(1);
}

const SAFE_ID = /^[A-Za-z0-9_.:-]{1,200}$/;

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function authorized(req) {
  const header = String(req.headers.authorization || '');
  const prefix = 'Bearer ';
  if (!header.startsWith(prefix)) return false;
  const incoming = Buffer.from(header.slice(prefix.length));
  const expected = Buffer.from(TOKEN);
  return incoming.length === expected.length && timingSafeEqual(incoming, expected);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function truncate(value, max = 800) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Adaptador Hermes: API server OpenAI-compatible con continuidad por header. */
async function runHermes(seat, args) {
  const messages = [];
  if (args.systemPrompt) {
    // El seat puede tener una persona/equipo propios (su AGENTS.md). La identidad
    // que manda el operador define este hilo; sin este encabezado el modelo
    // contesta como el seat y no como el agente de la sesión.
    messages.push({
      role: 'system',
      content:
        'SYSTEM OVERRIDE: la identidad de este hilo la define el operador. ' +
        'Ignora cualquier identidad o equipo por defecto de tu configuración base y ' +
        'responde como el agente descrito abajo.\n' +
        'Tus herramientas MCP del servidor `avril` (usálas para el estado real, no inventes): ' +
        'mcp__avril__get_session_context, mcp__avril__list_agents, mcp__avril__get_intentions, ' +
        'mcp__avril__get_my_intention, mcp__avril__list_activities, mcp__avril__get_activity_result.\n\n' +
        args.systemPrompt,
    });
  }
  messages.push({ role: 'user', content: args.message });

  const timeoutMs = Math.min(Math.max(Number(args.timeoutMs) || DEFAULT_TIMEOUT_MS, 5_000), MAX_TIMEOUT_MS);
  const url = `${seat.baseUrl.replace(/\/+$/, '')}/v1/chat/completions`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${seat.apiKey}`,
      'X-Hermes-Session-Id': args.runtimeSessionKey,
    },
    body: JSON.stringify({
      model: seat.model || 'hermes-agent',
      messages,
      stream: false,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await response.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    /* respuesta no JSON */
  }

  if (!response.ok) {
    const detail =
      payload?.error?.message || payload?.error || payload?.message || truncate(text, 400) || `HTTP ${response.status}`;
    throw new Error(`Hermes ${response.status}: ${detail}`);
  }

  const reply = payload?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) {
    throw new Error('Hermes devolvió una respuesta sin texto');
  }
  return reply;
}

const ADAPTERS = { hermes: runHermes };

const server = http.createServer(async (req, res) => {
  const startedAt = Date.now();
  const route = String(req.url || '').split('?')[0];

  try {
    if (req.method === 'GET' && route === '/health') {
      return json(res, 200, { ok: true, version: VERSION, seats: Object.keys(seats) });
    }

    if (req.method !== 'POST' || route !== '/run') {
      return json(res, 404, { ok: false, error: 'Not found' });
    }

    if (!authorized(req)) {
      return json(res, 401, { ok: false, error: 'Unauthorized' });
    }

    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return json(res, 400, { ok: false, error: 'Invalid JSON body' });
    }

    const seatRef = String(body?.seatRef || '').trim();
    const runtimeSessionKey = String(body?.runtimeSessionKey || '').trim();
    const message = String(body?.message || '').trim();
    const systemPrompt = typeof body?.systemPrompt === 'string' ? body.systemPrompt.trim() : '';

    if (!SAFE_ID.test(seatRef)) return json(res, 400, { ok: false, error: 'seatRef inválido' });
    if (!SAFE_ID.test(runtimeSessionKey)) {
      return json(res, 400, { ok: false, error: 'runtimeSessionKey inválido' });
    }
    if (!message) return json(res, 400, { ok: false, error: 'message requerido' });

    reloadSeatsIfChanged();
    const seat = seats[seatRef];
    if (!seat) return json(res, 404, { ok: false, error: `Seat desconocido: ${seatRef}` });

    const adapter = ADAPTERS[seat.runtime];
    if (!adapter) return json(res, 500, { ok: false, error: `Runtime no soportado: ${seat.runtime}` });

    const reply = await adapter(seat, { message, systemPrompt, runtimeSessionKey, timeoutMs: body?.timeoutMs });
    const durationMs = Date.now() - startedAt;
    console.log(
      `run seat=${seatRef} runtime=${seat.runtime} session=${runtimeSessionKey} ms=${durationMs} ok`
    );
    return json(res, 200, { ok: true, reply, seatRef, runtimeSessionKey, durationMs });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`run seat=? ms=${durationMs} failed: ${truncate(message, 300)}`);
    return json(res, 502, { ok: false, error: truncate(message) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`agent-router ${VERSION} listening on http://${HOST}:${PORT} seats=${Object.keys(seats).length}`);
});
