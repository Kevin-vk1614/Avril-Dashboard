#!/usr/bin/env node
/**
 * Avril MCP — servidor MCP de SOLO LECTURA sobre el plano de control (Convex).
 *
 * Runtime-agnóstico: cualquier agente externo (Hermes, OpenClaw, DSH, …) que
 * hable MCP puede consultar la sesión a la que está atado su token.
 *
 *   POST /mcp   Authorization: Bearer <agent-token>   (JSON-RPC 2.0)
 *   GET  /health                                       (sin datos)
 *
 * Aislamiento:
 *   - El token resuelve (sessionId, agentKey) en MCP_TOKENS_FILE (sha256).
 *   - No hay parámetro `sessionId`: el cliente no puede pedir otra sesión.
 *   - Actividades/resultados: sólo las vinculadas a la sesión vía
 *     `agentToolCalls.activityId` (misma fuente que usa el Dashboard).
 *
 * Sin dependencias propias: reutiliza el cliente `convex/browser` del repo.
 */
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';

const VERSION = '0.1.0';
const HOST = process.env.MCP_HOST || '127.0.0.1';
const PORT = Number(process.env.MCP_PORT || 4020);
const CONVEX_URL = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT_ID = process.env.SWARMY_TENANT_ID || '';
const TOKENS_FILE = process.env.MCP_TOKENS_FILE || '/home/gerry/avril-mcp/tokens.json';
const REPO_JSON = process.env.CONVEX_REPO_JSON || '/home/gerry/apps/Avril-Dashboard/package.json';
const MAX_BODY_BYTES = 256_000;
const MAX_RESULT_CHARS = 16_000;
const MAX_LINKED_ACTIVITIES = 20;

if (!CONVEX_URL || !SERVER_SECRET || !TENANT_ID) {
  console.error('avril-mcp: faltan CONVEX_URL, CONVEX_SERVER_SECRET o SWARMY_TENANT_ID');
  process.exit(1);
}

let tokens = {};
let tokensMtimeMs = 0;
try {
  tokens = JSON.parse(readFileSync(TOKENS_FILE, 'utf8'));
  tokensMtimeMs = statSync(TOKENS_FILE).mtimeMs;
} catch (err) {
  console.error(`avril-mcp: no pude leer MCP_TOKENS_FILE=${TOKENS_FILE}: ${err.message}`);
  process.exit(1);
}

/** Recarga el registro cuando el conector lo reescribe (connect/disconnect). */
function reloadTokensIfChanged() {
  try {
    const mtime = statSync(TOKENS_FILE).mtimeMs;
    if (mtime === tokensMtimeMs) return;
    tokens = JSON.parse(readFileSync(TOKENS_FILE, 'utf8'));
    tokensMtimeMs = mtime;
  } catch {
    /* si el fichero está en transición, se conserva el último registro válido */
  }
}

let lastAuthAt = 0;
let lastToolsListAt = 0;

const { ConvexHttpClient } = createRequire(REPO_JSON)('convex/browser');
const client = new ConvexHttpClient(CONVEX_URL);

// ── Identidad ───────────────────────────────────────────────────────────────

const sha256 = (value) => createHash('sha256').update(String(value)).digest('hex');

function resolveIdentity(req) {
  reloadTokensIfChanged();
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const identity = tokens[sha256(token)];
  if (!identity || typeof identity.sessionId !== 'string' || typeof identity.agentKey !== 'string') {
    return null;
  }
  lastAuthAt = Date.now();
  return identity;
}

// ── Convex ──────────────────────────────────────────────────────────────────

async function q(path, args) {
  return await client.query(path, { ...args, serverSecret: SERVER_SECRET });
}

async function loadLinkedActivities(identity) {
  const agents = await q('serverOrchestration:listSessionAgentsServer', {
    sessionId: identity.sessionId,
  });

  const activityIds = new Set();
  for (const agent of agents) {
    let chat = null;
    try {
      chat = await q('serverAgentChats:getAgentChatServer', {
        sessionId: identity.sessionId,
        agentKey: agent.agentKey,
      });
    } catch {
      chat = null;
    }
    if (!chat?.chatId) continue;
    const calls = await q('serverAgentChats:listAgentToolCallsServer', {
      chatId: chat.chatId,
      limit: 50,
    });
    for (const call of calls) {
      if (typeof call.activityId === 'string' && call.activityId) activityIds.add(call.activityId);
    }
  }

  const rows = [];
  for (const activityId of [...activityIds].slice(0, MAX_LINKED_ACTIVITIES)) {
    const row = await q('serverOrchestration:getHarnessActivity', { activityId, tenantId: TENANT_ID });
    if (row) rows.push(row);
  }
  rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return { agents, rows };
}

function activitySummary(row) {
  const result = row.result && typeof row.result === 'object' ? row.result : {};
  return {
    activityId: row.activityId,
    runId: row.runId,
    harnessType: row.harnessType,
    activity: row.activity,
    title: row.title,
    status: row.status,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt ?? null,
    summary: result.summary ?? null,
    error: row.error ?? null,
  };
}

function truncate(value, max = MAX_RESULT_CHARS) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}\n…(truncado)` : text;
}

// ── Herramientas ────────────────────────────────────────────────────────────

const TOOLS = [
  {
    name: 'get_session_context',
    description:
      'Contexto de la empresa/sesión a la que está atado tu token: nombre, estado, agentes (con rol/arnés), intenciones vigentes y últimas actividades con su resumen real. Úsala al empezar para saber qué está pasando.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_agents',
    description:
      'Lista los agentes de tu sesión: agentKey, nombre, rol, si es orquestador, arnés nativo y si es externo.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_intentions',
    description:
      'Intención estratégica vigente de la sesión y las intenciones particulares por arnés. Es el rumbo, no una orden de ejecución.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_my_intention',
    description:
      'Tu intención particular (según tu agentKey/arnés) más la intención estratégica de la sesión.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_activities',
    description:
      'Actividades reales de tu sesión (sólo las vinculadas a la sesión): estado, arnés, título y resumen. No incluye el resultado completo.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['queued', 'running', 'completed', 'failed', 'blocked', 'cancelled'],
        },
        harnessType: { type: 'string', enum: ['support', 'b2b', 'prospecting', 'marketing', 'research'] },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_activity_result',
    description:
      'Resultado completo de UNA actividad de tu sesión, por activityId. Falla si el activityId no pertenece a tu sesión.',
    inputSchema: {
      type: 'object',
      properties: { activityId: { type: 'string' } },
      required: ['activityId'],
      additionalProperties: false,
    },
  },
];

async function callTool(identity, name, args) {
  switch (name) {
    case 'get_session_context': {
      const session = await q('serverOrchestration:getSessionServer', { sessionId: identity.sessionId });
      const [intentions, linked] = await Promise.all([
        q('serverIntentions:getIntentionsServer', { sessionId: identity.sessionId }),
        loadLinkedActivities(identity),
      ]);
      return {
        you: { agentKey: identity.agentKey, label: identity.label ?? null },
        company: {
          sessionId: identity.sessionId,
          name: session?.companyName ?? session?.chatTitle ?? null,
          status: session?.status ?? null,
        },
        agents: linked.agents.map((agent) => ({
          agentKey: agent.agentKey,
          name: agent.name,
          role: agent.role ?? null,
          orchestrator: isOrchestrator(agent),
          harnessType: metaOf(agent).harnessType ?? null,
          external: Boolean(metaOf(agent).external),
          status: agent.status,
        })),
        intentions: {
          strategic: intentions?.strategic ?? null,
          harness: intentions?.harness ?? {},
          updatedAt: intentions?.updatedAt ?? null,
        },
        recentActivities: linked.rows.slice(0, 5).map(activitySummary),
        activityCount: linked.rows.length,
      };
    }

    case 'list_agents': {
      const agents = await q('serverOrchestration:listSessionAgentsServer', { sessionId: identity.sessionId });
      return {
        agents: agents.map((agent) => ({
          agentKey: agent.agentKey,
          name: agent.name,
          role: agent.role ?? null,
          orchestrator: isOrchestrator(agent),
          harnessType: metaOf(agent).harnessType ?? null,
          external: Boolean(metaOf(agent).external),
          status: agent.status,
        })),
      };
    }

    case 'get_intentions': {
      const intentions = await q('serverIntentions:getIntentionsServer', { sessionId: identity.sessionId });
      return {
        strategic: intentions?.strategic ?? null,
        harness: intentions?.harness ?? {},
        updatedAt: intentions?.updatedAt ?? null,
      };
    }

    case 'get_my_intention': {
      const [intentions, agents] = await Promise.all([
        q('serverIntentions:getIntentionsServer', { sessionId: identity.sessionId }),
        q('serverOrchestration:listSessionAgentsServer', { sessionId: identity.sessionId }),
      ]);
      const me = agents.find((agent) => agent.agentKey === identity.agentKey) ?? null;
      const meta = metaOf(me);
      const harnessType = typeof meta.harnessType === 'string' ? meta.harnessType : null;
      return {
        agentKey: identity.agentKey,
        orchestrator: me ? isOrchestrator(me) : false,
        harnessType,
        strategic: intentions?.strategic ?? null,
        mine: harnessType ? (intentions?.harness?.[harnessType] ?? null) : null,
      };
    }

    case 'list_activities': {
      const linked = await loadLinkedActivities(identity);
      const status = typeof args?.status === 'string' ? args.status : '';
      const harnessType = typeof args?.harnessType === 'string' ? args.harnessType : '';
      const limit = Math.min(Math.max(Number(args?.limit) || 10, 1), 20);
      const rows = linked.rows
        .filter((row) => (status ? row.status === status : true))
        .filter((row) => (harnessType ? row.harnessType === harnessType : true))
        .slice(0, limit)
        .map(activitySummary);
      return { activities: rows, totalLinked: linked.rows.length };
    }

    case 'get_activity_result': {
      const activityId = String(args?.activityId || '').trim();
      if (!activityId) throw new Error('activityId requerido');
      const linked = await loadLinkedActivities(identity);
      const match = linked.rows.find((row) => row.activityId === activityId);
      if (!match) {
        throw new Error(
          `La actividad ${activityId} no pertenece a tu sesión (${identity.sessionId}); no se devuelve nada.`
        );
      }
      return {
        activity: activitySummary(match),
        result: truncate(match.result ?? null),
      };
    }

    default:
      throw new Error(`Herramienta desconocida: ${name}`);
  }
}

function metaOf(agent) {
  const meta = agent?.meta;
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
}

function isOrchestrator(agent) {
  const meta = metaOf(agent);
  const role = String(agent?.role || '').toLowerCase();
  return (
    meta.orchestrator === true ||
    ['orchestrator', 'orquestador'].includes(role) ||
    ['swarm-strategy', 'swarm-growth', 'swarm-operations'].includes(String(agent?.agentKey || ''))
  );
}

// ── JSON-RPC / MCP ──────────────────────────────────────────────────────────

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

async function handleRpc(identity, request) {
  const { id, method, params } = request ?? {};

  if (method === 'initialize') {
    const requested = String(params?.protocolVersion || '');
    const protocolVersion = /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : '2025-03-26';
    return rpcResult(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'avril-dashboard-mcp', version: VERSION },
      instructions:
        'Lectura del plano de control de Avril (empresa, agentes, intenciones y resultados). ' +
        'Tu token determina la sesión; no puedes consultar otras.',
    });
  }

  if (method === 'ping') return rpcResult(id, {});

  if (method === 'tools/list') {
    lastToolsListAt = Date.now();
    return rpcResult(id, { tools: TOOLS });
  }

  if (method === 'tools/call') {
    const name = String(params?.name || '');
    const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    try {
      const payload = await callTool(identity, name, args);
      return rpcResult(id, {
        content: [{ type: 'text', text: truncate(payload) }],
        isError: false,
      });
    } catch (err) {
      return rpcResult(id, {
        content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        isError: true,
      });
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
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

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function wantsSse(req) {
  const accept = String(req.headers.accept || '');
  return accept.includes('text/event-stream') && !accept.includes('application/json');
}

function sendSse(res, body) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
  });
  res.end(`event: message\ndata: ${JSON.stringify(body)}\n\n`);
}

const server = http.createServer(async (req, res) => {
  const startedAt = Date.now();
  const route = String(req.url || '').split('?')[0];

  if (req.method === 'GET' && route === '/health') {
    return sendJson(res, 200, { ok: true, version: VERSION, tools: TOOLS.length, lastAuthAt, lastToolsListAt });
  }
  if (route !== '/mcp') return sendJson(res, 404, { error: 'Not found' });
  if (req.method === 'GET') {
    // Stream de servidor→cliente (MCP Streamable HTTP). Sin eventos, sólo
    // keepalive: evita que el cliente entre en un bucle de reconexión 405.
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    const timer = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* cerrado */
      }
    }, 15_000);
    req.on('close', () => clearInterval(timer));
    return;
  }
  if (req.method === 'DELETE') {
    res.writeHead(204);
    return res.end();
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    return res.end();
  }

  const identity = resolveIdentity(req);
  if (!identity) return sendJson(res, 401, rpcError(null, -32001, 'Unauthorized'));

  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, rpcError(null, -32700, 'Parse error'));
  }

  const isBatch = Array.isArray(body);
  const requests = isBatch ? body : [body];
  const notifications = requests.filter((item) => item && item.id === undefined);
  const calls = requests.filter((item) => item && item.id !== undefined);

  // Notificaciones (p. ej. notifications/initialized): sin cuerpo.
  if (calls.length === 0) {
    res.writeHead(202);
    return res.end();
  }

  const responses = [];
  for (const request of calls) {
    responses.push(await handleRpc(identity, request));
  }

  const payload = isBatch ? responses : responses[0];
  const headers = { 'Mcp-Session-Id': randomUUID() };
  console.log(
    `mcp agent=${identity.agentKey} session=${identity.sessionId} batch=${isBatch} n=${requests.length} ` +
      `notifications=${notifications.length} ms=${Date.now() - startedAt}`
  );
  if (wantsSse(req)) return sendSse(res, payload);
  return sendJson(res, 200, payload, headers);
});

server.listen(PORT, HOST, () => {
  console.log(`avril-mcp ${VERSION} listening on http://${HOST}:${PORT} tools=${TOOLS.length}`);
});
