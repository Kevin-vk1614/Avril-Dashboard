import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { getSwarmyConfig, isSafeId } from './swarmyServer';
import { YOU_MCP_FREE_ENDPOINT } from './mcpClient';
import { executeMcpTool } from './sharedMcpToolExecutor';

export type ExtensionToolSpec = {
  id: string;
  name: string;
  description?: string;
  permission: 'read' | 'write';
  requiresHumanApproval?: boolean;
  inputSchema?: Record<string, unknown>;
};

export type ExtensionCatalogInput = {
  extensionId: string;
  name: string;
  description?: string;
  type: 'MCP' | 'API' | 'tool' | 'skill';
  harnessOrigin: string;
  codeUrl?: string;
  endpointUrl?: string;
  config?: Record<string, unknown>;
  tools: ExtensionToolSpec[];
  instructions?: string;
  defaultCredentialRef?: string;
};

export type InvokeExtensionInput = {
  agentKey: string;
  runId: string;
  requestId?: string;
  extensionId: string;
  toolId: string;
  args?: Record<string, unknown>;
  humanApproved?: boolean;
  /** Marca eventos de ensayo simulado como isMock: true en Runs (default false). */
  isMock?: boolean;
  /** Overrides opcionales para pruebas de aislamiento multi-tenant/workspace */
  tenantIdOverride?: string;
  workspaceIdOverride?: string;
};

export type InvokeExtensionOutcome =
  | {
      ok: true;
      runId: string;
      eventId: string;
      extensionId: string;
      toolId: string;
      harnessOrigin: string;
      codeUrl: string | null;
      data: unknown;
    }
  | {
      ok: false;
      runId: string;
      eventId?: string;
      extensionId: string;
      toolId: string;
      error: { code: string; message: string };
    };

export type McpToolExecutor = (params: {
  endpointUrl: string;
  toolName: string;
  arguments: Record<string, unknown>;
  apiKey?: string;
}) => Promise<{ httpStatus?: number; result: unknown }>;

/** Catálogo inicial W46 (Iván: Fetch + Filesystem sandbox; Valeria: You.com Free). */
export const DEFAULT_W46_EXTENSIONS: ExtensionCatalogInput[] = [
  {
    extensionId: 'ext-ivan-fetch',
    name: 'Fetch Web (Sandbox W46)',
    description: 'Consulta URLs públicas HTTP(S) de solo lectura con bloqueo de redes privadas.',
    type: 'tool',
    harnessOrigin: 'Iván · Fetch Sandbox (W46)',
    codeUrl: 'https://github.com/Avril-Systems/Avril-Dashboard/blob/feat/swarmy-s01/src/lib/swarmyExtensions.ts',
    config: { sandbox: true, maxBytes: 16384 },
    tools: [
      {
        id: 'fetch_url',
        name: 'Fetch URL pública',
        description: 'Obtiene título y extracto de texto de una URL pública https://.',
        permission: 'read',
        requiresHumanApproval: false,
        inputSchema: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } },
      },
    ],
  },
  {
    extensionId: 'ext-ivan-fs',
    name: 'Filesystem Sandbox (W46)',
    description: 'Lista y lee archivos dentro del directorio sandbox autorizado (solo lectura).',
    type: 'tool',
    harnessOrigin: 'Iván · Filesystem Sandbox (W46)',
    codeUrl: 'https://github.com/Avril-Systems/Avril-Dashboard/blob/feat/swarmy-s01/src/lib/swarmyExtensions.ts',
    config: { sandbox: true, rootAlias: 'docs' },
    tools: [
      {
        id: 'fs_list',
        name: 'Listar archivos del sandbox',
        description: 'Lista archivos y carpetas dentro del sandbox.',
        permission: 'read',
        requiresHumanApproval: false,
        inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      },
      {
        id: 'fs_read',
        name: 'Leer archivo del sandbox',
        description: 'Lee contenido UTF-8 de un archivo dentro del sandbox.',
        permission: 'read',
        requiresHumanApproval: false,
        inputSchema: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } },
      },
    ],
  },
  {
    extensionId: 'ext-valeria-youcom',
    name: 'You.com Search (MCP Free W46)',
    description: 'Búsqueda web en tiempo real usando el servidor MCP gratuito de You.com.',
    type: 'MCP',
    harnessOrigin: 'Valeria · You.com MCP (W46)',
    codeUrl: 'https://github.com/Avril-Systems/Avril-Dashboard/pull/6',
    endpointUrl: 'https://api.you.com/mcp/free',
    config: { sandbox: true, provider: 'you.com', profile: 'free', remoteToolName: 'you-search' },
    tools: [
      {
        id: 'you_search',
        name: 'Búsqueda web You.com',
        description: 'Consulta resultados web verificados en You.com.',
        permission: 'read',
        requiresHumanApproval: false,
        inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
      },
    ],
  },
];

function getClient(overrides?: { tenantId?: string; workspaceId?: string }) {
  const cfg = getSwarmyConfig();
  return {
    client: new ConvexHttpClient(cfg.url),
    serverSecret: cfg.serverSecret,
    tenantId: overrides?.tenantId ?? cfg.tenantId,
    workspaceId: overrides?.workspaceId ?? cfg.workspaceId,
  };
}

function redactSecrets(text: string, secrets: Array<string | undefined>): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join('[REDACTED]');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cliente común MCP (JSON-RPC 2.0 sobre HTTP + delegado compartido de Valeria)
// ---------------------------------------------------------------------------

let sharedMcpExecutor: McpToolExecutor | null = null;

/** Conecta el cliente MCP común de Valeria (mcpClient.ts) sin duplicar protocolo. */
export function registerSharedMcpExecutor(executor: McpToolExecutor | null) {
  sharedMcpExecutor = executor;
}

export function isYouFreeEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    const free = new URL(YOU_MCP_FREE_ENDPOINT);
    return u.origin === free.origin && u.pathname.replace(/\/+$/, '') === free.pathname.replace(/\/+$/, '');
  } catch {
    return false;
  }
}

export async function dispatchSharedMcp(params: Parameters<McpToolExecutor>[0]) {
  if (isYouFreeEndpoint(params.endpointUrl) && params.toolName === 'you-search') {
    if (params.apiKey) {
      throw Object.assign(
        new Error('You.com Free no admite credenciales; la asignaci�n no debe incluir credentialRef.'),
        { kind: 'validation' },
      );
    }
    return executeMcpTool(params);
  }
  const mcp = await mcpJsonRpc(
    params.endpointUrl,
    'tools/call',
    { name: params.toolName, arguments: params.arguments },
    params.apiKey,
  );
  return { httpStatus: mcp.httpStatus, result: mcp.result };
}

registerSharedMcpExecutor(dispatchSharedMcp);

async function mcpJsonRpc(
  endpointUrl: string,
  method: 'tools/list' | 'tools/call',
  params: Record<string, unknown>,
  apiKey?: string
) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}`, 'X-API-Key': apiKey } : {}),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: `swarmy_${Date.now()}`,
      method,
      params,
    }),
    signal: AbortSignal.timeout(20_000),
  });

  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`MCP HTTP ${res.status}: ${raw.slice(0, 300)}`);
  }

  let parsed: any = null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    parsed = JSON.parse(trimmed);
  } else {
    // Soporte básico SSE (`data: {...}`)
    const dataLine = trimmed
      .split(/\r?\n/)
      .reverse()
      .find((line) => line.startsWith('data:') && line.includes('{'));
    if (dataLine) parsed = JSON.parse(dataLine.slice(5).trim());
  }

  if (!parsed) throw new Error('Respuesta MCP no válida (no JSON-RPC).');
  if (parsed.error) {
    throw new Error(`MCP error ${parsed.error.code ?? ''}: ${parsed.error.message ?? 'fallo remoto'}`);
  }
  return { httpStatus: res.status, result: parsed.result };
}

export async function discoverMcpTools(endpointUrl: string, credentialRef?: string | null) {
  const apiKey = credentialRef ? process.env[credentialRef]?.trim() : undefined;
  return await mcpJsonRpc(endpointUrl, 'tools/list', {}, apiKey);
}

// ---------------------------------------------------------------------------
// Ejecutores reales W46 (Fetch sandbox, Filesystem sandbox, You.com)
// ---------------------------------------------------------------------------

function assertSafePublicUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('URL inválida.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Solo se permiten URLs http:// o https://.');
  }
  const host = url.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error(`Host bloqueado por sandbox de seguridad: '${host}'.`);
  }
  return url;
}

async function runFetchSandbox(args: Record<string, unknown>, config: Record<string, unknown>) {
  const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
  if (!rawUrl) throw new Error("Falta el argumento obligatorio 'url'.");
  const url = assertSafePublicUrl(rawUrl);

  const allowedHosts = Array.isArray(config.allowedHosts) ? config.allowedHosts.map(String) : [];
  if (allowedHosts.length > 0 && !allowedHosts.includes(url.hostname)) {
    throw new Error(`Host '${url.hostname}' no está en allowedHosts.`);
  }

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: { 'User-Agent': 'Avril-Swarmy-S01/1.0' },
    signal: AbortSignal.timeout(15_000),
  });
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 200) : null;
  const textSnippet = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2000);

  return {
    httpStatus: res.status,
    output: {
      url: res.url,
      status: res.status,
      contentType: res.headers.get('content-type') ?? null,
      title,
      snippet: textSnippet,
    },
  };
}

async function runFilesystemSandbox(toolId: string, args: Record<string, unknown>) {
  const sandboxBase = path.resolve(process.env.SWARMY_FS_SANDBOX_ROOT || path.join(process.cwd(), 'docs'));
  const realRoot = await fs.realpath(sandboxBase);
  const relPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.';
  if (relPath.includes('\0')) throw new Error('Ruta inválida.');

  const candidate = path.resolve(realRoot, relPath);
  const realTarget = await fs.realpath(candidate);
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
    throw new Error('Acceso denegado: la ruta sale del directorio sandbox.');
  }

  if (toolId === 'fs_list') {
    const entries = await fs.readdir(realTarget, { withFileTypes: true });
    return {
      httpStatus: 200,
      output: {
        sandboxRoot: path.basename(realRoot),
        path: relPath,
        entries: entries.slice(0, 50).map((e) => ({
          name: e.name,
          kind: e.isDirectory() ? 'dir' : 'file',
        })),
      },
    };
  }

  if (toolId === 'fs_read') {
    const stat = await fs.stat(realTarget);
    if (!stat.isFile()) throw new Error('La ruta indicada no es un archivo.');
    const content = await fs.readFile(realTarget, 'utf8');
    return {
      httpStatus: 200,
      output: {
        path: relPath,
        bytes: stat.size,
        content: content.slice(0, 12_000),
        truncated: content.length > 12_000,
      },
    };
  }

  throw new Error(`Tool de filesystem desconocida: '${toolId}'.`);
}

async function runYouComSearch(
  args: Record<string, unknown>,
  endpointUrl: string | null,
  apiKey?: string,
  config?: Record<string, unknown>
) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) throw new Error("Falta el argumento obligatorio 'query'.");

  const remoteToolName =
    typeof config?.remoteToolName === 'string' && config.remoteToolName.trim()
      ? config.remoteToolName.trim()
      : 'you-search';

  // Delegar al cliente MCP común si está registrado, o usar JSON-RPC estándar hacia You.com Free
  if (endpointUrl) {
    if (!sharedMcpExecutor) {
      throw Object.assign(
        new Error('El ejecutor MCP compartido no esta registrado; You.com Free no admite transporte alternativo.'),
        { kind: 'protocol', errorSource: 'transport' },
      );
    }
    const delegated = await sharedMcpExecutor({
      endpointUrl,
      toolName: remoteToolName,
      arguments: { query },
      apiKey,
    });
    return { httpStatus: delegated.httpStatus ?? 200, output: delegated.result };
  }

  if (!apiKey) {
    throw new Error('Falta variable de entorno YOU_API_KEY en el servidor para You.com.');
  }

  const searchUrl = new URL('https://api.ydc-index.io/search');
  searchUrl.searchParams.set('query', query);
  const res = await fetch(searchUrl.toString(), {
    method: 'GET',
    headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`You.com API HTTP ${res.status}: ${raw.slice(0, 250)}`);
  }
  const data = JSON.parse(raw);
  const hits = Array.isArray(data?.hits)
    ? data.hits.slice(0, 5).map((h: any) => ({
        title: h.title ?? null,
        url: h.url ?? null,
        description: h.description ?? h.snippets?.[0] ?? null,
      }))
    : data;

  return { httpStatus: res.status, output: { query, hits } };
}

// ---------------------------------------------------------------------------
// Operaciones públicas del puente (CRUD para UI + Ejecución auditada en Runs)
// ---------------------------------------------------------------------------

export async function seedDefaultW46Extensions(overrides?: { tenantId?: string; workspaceId?: string }) {
  const { client, serverSecret, tenantId, workspaceId } = getClient(overrides);
  const results = [];
  for (const ext of DEFAULT_W46_EXTENSIONS) {
    const res = await client.mutation(anyApi.serverOrchestration.upsertExtension, {
      serverSecret,
      tenantId,
      workspaceId,
      ...ext,
    });
    results.push(res);
  }
  return results;
}

export async function listWorkspaceExtensionsServer(
  agentKey?: string,
  overrides?: { tenantId?: string; workspaceId?: string }
) {
  const { client, serverSecret, tenantId, workspaceId } = getClient(overrides);
  return await client.query(anyApi.serverOrchestration.listWorkspaceExtensions, {
    serverSecret,
    tenantId,
    workspaceId,
    ...(agentKey ? { agentKey } : {}),
  });
}

export async function setAgentExtensionEnabledServer(input: {
  agentKey: string;
  extensionId: string;
  enabled: boolean;
  updatedBy?: string;
  tenantIdOverride?: string;
  workspaceIdOverride?: string;
}) {
  const { client, serverSecret, tenantId, workspaceId } = getClient({
    tenantId: input.tenantIdOverride,
    workspaceId: input.workspaceIdOverride,
  });
  return await client.mutation(anyApi.serverOrchestration.setAgentExtensionEnabled, {
    serverSecret,
    tenantId,
    workspaceId,
    agentKey: input.agentKey,
    extensionId: input.extensionId,
    enabled: input.enabled,
    ...(input.updatedBy ? { updatedBy: input.updatedBy } : {}),
  });
}

export async function invokeExtensionCapability(input: InvokeExtensionInput): Promise<InvokeExtensionOutcome> {
  if (!isSafeId(input.agentKey) || !isSafeId(input.runId) || !isSafeId(input.extensionId) || !isSafeId(input.toolId)) {
    return {
      ok: false,
      runId: input.runId || 'invalid_run',
      extensionId: input.extensionId || 'unknown',
      toolId: input.toolId || 'unknown',
      error: { code: 'INVALID_ARGS', message: 'Identificadores inválidos en la invocación.' },
    };
  }

  const { client, serverSecret, tenantId, workspaceId } = getClient({
    tenantId: input.tenantIdOverride,
    workspaceId: input.workspaceIdOverride,
  });
  const isMockRun = input.isMock === true || process.env.SWARMY_DRYRUN_MOCK === 'true';
  const requestId =
    input.requestId && isSafeId(input.requestId)
      ? input.requestId
      : `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // 1. Validar autorización, aislamiento de workspace y estado enabled en Convex
  const authz = (await client.query(anyApi.serverOrchestration.authorizeExtensionInvocation, {
    serverSecret,
    tenantId,
    workspaceId,
    agentKey: input.agentKey,
    extensionId: input.extensionId,
    toolId: input.toolId,
    humanApproved: input.humanApproved === true,
  })) as any;

  if (!authz?.authorized) {
    const code = String(authz?.code ?? 'UNAUTHORIZED');
    const reason = String(authz?.reason ?? 'Invocación rechazada por el servidor.');
    const ingested = (await client.mutation(anyApi.serverOrchestration.ingestEvent, {
      serverSecret,
      version: 'v1.0',
      tenantId,
      workspaceId,
      runId: input.runId,
      eventType: 'error.reported',
      payload: {
        status: 'BLOCKED',
        code,
        reason,
        extension: input.extensionId,
        extensionId: input.extensionId,
        tool: input.toolId,
        agentKey: input.agentKey,
        harnessOrigin: authz?.harnessOrigin ?? null,
        codeUrl: authz?.codeUrl ?? null,
        isMock: isMockRun,
      },
      idempotencyKey: `ext_blocked_${input.runId}_${requestId}`,
      humanApprovalRequired: code === 'APPROVAL_REQUIRED',
    })) as { eventId: string };

    return {
      ok: false,
      runId: input.runId,
      eventId: ingested.eventId,
      extensionId: input.extensionId,
      toolId: input.toolId,
      error: { code, message: reason },
    };
  }

  // 2. Resolver secreto SOLO en servidor (nunca se envía a Convex ni se persiste)
  const credRef: string | null =
    typeof authz.effectiveCredentialRef === 'string' && authz.effectiveCredentialRef.trim()
      ? authz.effectiveCredentialRef.trim()
      : null;

  if (credRef && isYouFreeEndpoint(authz.extension?.endpointUrl ?? '')) {
    const code = 'CREDENTIAL_NOT_SUPPORTED';
    const reason = 'You.com Free no admite credenciales configuradas (credentialRef debe estar vacio).';
    const ingested = (await client.mutation(anyApi.serverOrchestration.ingestEvent, {
      serverSecret,
      version: 'v1.0',
      tenantId,
      workspaceId,
      runId: input.runId,
      eventType: 'error.reported',
      payload: {
        status: 'BLOCKED',
        code,
        reason,
        extension: authz.extension.extensionId,
        extensionId: authz.extension.extensionId,
        tool: input.toolId,
        agentKey: input.agentKey,
        harnessOrigin: authz.extension.harnessOrigin ?? null,
        codeUrl: authz.extension.codeUrl ?? null,
        requestId,
        provider: 'you.com',
        isMock: isMockRun,
      },
      idempotencyKey: `ext_blocked_${input.runId}_${requestId}`,
      humanApprovalRequired: false,
    })) as { eventId: string };

    return {
      ok: false,
      runId: input.runId,
      eventId: ingested.eventId,
      extensionId: authz.extension.extensionId,
      toolId: input.toolId,
      error: { code, message: reason },
    };
  }

  const resolvedSecret = credRef ? process.env[credRef]?.trim() : undefined;
  const startedAt = Date.now();
  const provider = isYouFreeEndpoint(authz.extension?.endpointUrl ?? '') ? ('you.com' as const) : undefined;

  try {
    if (credRef && !resolvedSecret) {
      throw new Error(`Falta la variable de entorno '${credRef}' en el servidor.`);
    }

    const args = input.args ?? {};
    const ext = authz.extension;
    let execResult: { httpStatus: number; output: unknown };

    if (ext.extensionId === 'ext-ivan-fetch' || input.toolId === 'fetch_url') {
      execResult = await runFetchSandbox(args, ext.config ?? {});
    } else if (ext.extensionId === 'ext-ivan-fs' || input.toolId === 'fs_list' || input.toolId === 'fs_read') {
      execResult = await runFilesystemSandbox(input.toolId, args);
    } else if (ext.extensionId === 'ext-valeria-youcom' || input.toolId === 'you_search') {
      execResult = await runYouComSearch(args, ext.endpointUrl ?? null, resolvedSecret, ext.config ?? {});
    } else if (ext.type === 'MCP' && ext.endpointUrl) {
      if (sharedMcpExecutor) {
        const delegated = await sharedMcpExecutor({
          endpointUrl: ext.endpointUrl,
          toolName: input.toolId,
          arguments: args,
          apiKey: resolvedSecret,
        });
        execResult = { httpStatus: delegated.httpStatus ?? 200, output: delegated.result };
      } else {
        const mcp = await mcpJsonRpc(
          ext.endpointUrl,
          'tools/call',
          { name: input.toolId, arguments: args },
          resolvedSecret
        );
        execResult = { httpStatus: mcp.httpStatus, output: mcp.result };
      }
    } else {
      throw new Error(`No hay adaptador configurado para '${ext.extensionId}/${input.toolId}'.`);
    }

    const serialized = JSON.stringify(execResult.output ?? null);
    const responseHash = crypto.createHash('sha256').update(serialized).digest('hex');

    // 3. Persistir resultado real en orchestratorEvents (compatible con S00 + Runs)
    const ingested = (await client.mutation(anyApi.serverOrchestration.ingestEvent, {
      serverSecret,
      version: 'v1.0',
      tenantId,
      workspaceId,
      runId: input.runId,
      eventType: 'tool.call.completed',
      payload: {
        // 9 campos obligatorios S00
        extension: ext.extensionId,
        harnessType: ext.harnessOrigin,
        tool: input.toolId,
        requestId,
        httpStatus: execResult.httpStatus,
        responseHash,
        credentialRef: credRef ?? 'NONE',
        isMock: isMockRun,
        sandbox: true,
        // Metadatos observables S01 para UI de Kevin (origen del arnés + enlace a código + salida)
        extensionId: ext.extensionId,
        extensionName: ext.name,
        extensionType: ext.type,
        harnessOrigin: ext.harnessOrigin,
        codeUrl: ext.codeUrl ?? null,
        agentKey: input.agentKey,
        latencyMs: Math.max(0, Date.now() - startedAt),
        ...(provider ? { provider } : {}),
        output: execResult.output,
      },
      idempotencyKey: `ext_ok_${input.runId}_${requestId}`,
      humanApprovalRequired: false,
    })) as { eventId: string };

    return {
      ok: true,
      runId: input.runId,
      eventId: ingested.eventId,
      extensionId: ext.extensionId,
      toolId: input.toolId,
      harnessOrigin: ext.harnessOrigin,
      codeUrl: ext.codeUrl ?? null,
      data: execResult.output,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Error ejecutando la extensión.';
    const safeMsg = redactSecrets(rawMsg, [serverSecret, resolvedSecret]).slice(0, 1000);
    const meta = (err ?? {}) as {
      kind?: unknown;
      httpStatus?: unknown;
      errorSource?: unknown;
      rpcCode?: unknown;
    };

    const ingested = (await client.mutation(anyApi.serverOrchestration.ingestEvent, {
      serverSecret,
      version: 'v1.0',
      tenantId,
      workspaceId,
      runId: input.runId,
      eventType: 'error.reported',
      payload: {
        status: 'FAILED',
        code: 'EXECUTION_ERROR',
        reason: safeMsg,
        extension: authz.extension.extensionId,
        extensionId: authz.extension.extensionId,
        tool: input.toolId,
        agentKey: input.agentKey,
        harnessOrigin: authz.extension.harnessOrigin,
        codeUrl: authz.extension.codeUrl ?? null,
        requestId,
        latencyMs: Math.max(0, Date.now() - startedAt),
        ...(provider ? { provider } : {}),
        ...(typeof meta.kind === 'string' ? { errorKind: meta.kind } : {}),
        ...(typeof meta.httpStatus === 'number' ? { httpStatus: meta.httpStatus } : {}),
        ...(typeof meta.errorSource === 'string' ? { errorSource: meta.errorSource } : {}),
        ...(typeof meta.rpcCode === 'number' ? { rpcCode: meta.rpcCode } : {}),
        isMock: isMockRun,
      },
      idempotencyKey: `ext_err_${input.runId}_${requestId}`,
      humanApprovalRequired: false,
    })) as { eventId: string };

    return {
      ok: false,
      runId: input.runId,
      eventId: ingested.eventId,
      extensionId: authz.extension.extensionId,
      toolId: input.toolId,
      error: { code: 'EXECUTION_ERROR', message: safeMsg },
    };
  }
}