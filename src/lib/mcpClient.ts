/**
 * Minimal Streamable HTTP MCP client for S01. Supports JSON and SSE replies,
 * initializes before every connection, and never sends cookies or credentials.
 */

import { safeMcpTransport, type McpTransport } from './mcpSecurity.ts';

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  items?: JsonSchema;
};

export type McpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: JsonSchema;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
};

export type McpErrorKind =
  | 'rate_limited'
  | 'validation'
  | 'auth'
  | 'timeout'
  | 'network'
  | 'protocol'
  | 'tool_error';

export type McpErrorSource = 'http_error' | 'jsonrpc_error' | 'tool_isError';

export type McpResult<T> =
  | { ok: true; data: T; latencyMs: number; httpStatus: number }
  | {
      ok: false;
      kind: McpErrorKind;
      message: string;
      latencyMs: number;
      httpStatus?: number;
      errorSource?: McpErrorSource;
      rpcCode?: number;
    };

export const YOU_MCP_FREE_ENDPOINT = 'https://api.you.com/mcp/free';
const MCP_PROTOCOL_VERSION = '2025-03-26';
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_MESSAGE_CHARS = 300;
const MAX_RESULT_ITEMS = 5;
let nextId = 1;
let mcpTransport: McpTransport = safeMcpTransport;

/** Solo tests: permite sustituir el transporte HTTPS por un mock. */
export function __setMcpTransportForTests(transport: McpTransport | null): void {
  mcpTransport = transport ?? safeMcpTransport;
}

function compactText(raw: unknown, max: number): string {
  let value = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** Removes common bearer, cookie, API-key and URL credential values from messages/results. */
export function sanitizeMessage(raw: unknown): string {
  let text = String(raw ?? '');
  text = text.replace(/Report this issue:[\s\S]*$/i, '');
  text = text.replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [redacted]');
  text = text.replace(/\b(cookie|set-cookie)\s*[:=]\s*[^\r\n,;]+/gi, '$1=[redacted]');
  text = text.replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*[:=]\s*[^\s,;&"']+/gi, '$1=[redacted]');
  text = text.replace(/([?&](?:key|token|access_token|api_key|secret)=)[^&#\s]+/gi, '$1[redacted]');
  text = text.replace(/mailto:\S+/gi, '[redacted]');
  text = text.replace(/\s+/g, ' ').trim();
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}...` : text;
}

/** Redacción de secretos sin truncar el contenido útil (máx. 200k). */
export function sanitizeText(raw: unknown, max = 200_000): string {
  let text = String(raw ?? '');
  text = text.replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [redacted]');
  text = text.replace(/\b(cookie|set-cookie)\s*[:=]\s*[^\r\n,;]+/gi, '$1=[redacted]');
  text = text.replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*[:=]\s*[^\s,;&"']+/gi, '$1=[redacted]');
  text = text.replace(/([?&](?:key|token|access_token|api_key|secret)=)[^&#\s]+/gi, '$1[redacted]');
  text = text.replace(/mailto:\S+/gi, '[redacted]');
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  if (text.length > max) return `${text.slice(0, max)}\n[Resultado truncado por tamaño; el original queda en la actividad.]`;
  return text;
}

export function classifyToolError(text: string): McpErrorKind {
  if (/rate.?limit|too many requests|quota exceeded/i.test(text)) return 'rate_limited';
  if (/timed?\s*out|timeout|deadline exceeded/i.test(text)) return 'timeout';
  if (/unauthori[sz]ed|oauth|authentication required|forbidden|invalid credentials|missing.*scope/i.test(text)) return 'auth';
  if (/input validation|invalid (arguments|params|url|input)|validation error|required field|missing required/i.test(text)) return 'validation';
  return 'tool_error';
}

function classifyRpcError(error: any): McpErrorKind {
  if (typeof error?.code === 'number' && Number.isFinite(error.code)) {
    if (error.code === -32602 || error.code === -32600) return 'validation';
    if (error.code === 429 || error.code === -32029) return 'rate_limited';
    if (error.code === 408 || error.code === 504 || error.code === -32008) return 'timeout';
    if (error.code === 401 || error.code === 403 || error.code === -32001) return 'auth';
    return 'protocol';
  }

  const text = `${error?.message ?? ''} ${typeof error?.data === 'string' ? error.data : JSON.stringify(error?.data ?? '')}`;
  return classifyToolError(text);
}

/** Extract JSON objects from `data:` lines in an SSE response. */
export function parseSse(raw: string): unknown[] {
  const out: unknown[] = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      out.push(JSON.parse(data));
    } catch {
      // Ignore non-JSON SSE messages.
    }
  }
  return out;
}

type RpcReply = { result?: Record<string, any>; error?: Record<string, any> };
type RpcSuccess = { reply: RpcReply; sessionId?: string; latencyMs: number; httpStatus: number };

type McpFailureMetadata = { errorSource?: McpErrorSource; rpcCode?: number };

function failed<T>(
  kind: McpErrorKind,
  message: string,
  latencyMs: number,
  httpStatus?: number,
  metadata: McpFailureMetadata = {},
): McpResult<T> {
  return {
    ok: false,
    kind,
    message: sanitizeMessage(message),
    latencyMs,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...metadata,
  };
}

async function postRpc(
  endpoint: string,
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number,
  session?: { id?: string; protocolVersion?: string },
  authHeaders: Record<string, string> = {},
): Promise<McpResult<RpcSuccess>> {
  const id = nextId++;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (session?.protocolVersion) headers['MCP-Protocol-Version'] = session.protocolVersion;
    if (session?.id) headers['MCP-Session-Id'] = session.id;
    const res = await mcpTransport(endpoint, {
      method: 'POST',
      headers: { ...headers, ...authHeaders },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: controller.signal,
      redirect: 'error',
    });
    const raw = await res.text();
    const latencyMs = Date.now() - started;
    const sessionId = res.headers.get('mcp-session-id') ?? session?.id;
    if (session && sessionId) session.id = sessionId;

    if (res.status === 401 || res.status === 403) return failed('auth', 'HTTP authentication failed.', latencyMs, res.status, { errorSource: 'http_error' });
    if (res.status === 429) return failed('rate_limited', 'HTTP 429: rate limit exceeded', latencyMs, 429, { errorSource: 'http_error' });
    if (res.status === 408 || res.status === 504) return failed('timeout', 'HTTP request timed out.', latencyMs, res.status, { errorSource: 'http_error' });
    if (!res.ok) return failed('protocol', 'HTTP request failed.', latencyMs, res.status, { errorSource: 'http_error' });

    const type = res.headers.get('content-type') ?? '';
    let messages: unknown[];
    if (type.includes('text/event-stream')) {
      messages = parseSse(raw);
    } else {
      try {
        messages = [JSON.parse(raw)];
      } catch {
        return failed('protocol', 'Response is not valid JSON.', latencyMs, res.status);
      }
    }
    const reply = messages.find((m: any) => m && typeof m === 'object' && m.id === id) as RpcReply | undefined;
    if (!reply) return failed('protocol', 'Server did not return a response for this request.', latencyMs, res.status);
    if (reply.error) {
      const kind = classifyRpcError(reply.error);
      const rpcCode = typeof reply.error.code === 'number' && Number.isFinite(reply.error.code)
        ? reply.error.code
        : undefined;
      return failed(
        kind,
        'JSON-RPC request failed.',
        latencyMs,
        res.status,
        { errorSource: 'jsonrpc_error', ...(rpcCode !== undefined ? { rpcCode } : {}) },
      );
    }
    return { ok: true, data: { reply, sessionId, latencyMs, httpStatus: res.status }, latencyMs, httpStatus: res.status };
  } catch (err) {
    const latencyMs = Date.now() - started;
    if ((err as any)?.name === 'AbortError') return failed('timeout', 'MCP request timed out.', latencyMs);
    return failed('network', 'MCP network request failed.', latencyMs);
  } finally {
    clearTimeout(timer);
  }
}

async function postInitializedNotification(
  endpoint: string,
  timeoutMs: number,
  session: { id?: string; protocolVersion: string },
  authHeaders: Record<string, string> = {},
): Promise<McpResult<null>> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': session.protocolVersion,
    };
    if (session.id) headers['MCP-Session-Id'] = session.id;
    const res = await mcpTransport(endpoint, {
      method: 'POST',
      headers: { ...headers, ...authHeaders },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }),
      signal: controller.signal,
      redirect: 'error',
    });
    const latencyMs = Date.now() - started;
    const responseSessionId = res.headers.get('mcp-session-id');
    if (responseSessionId) session.id = responseSessionId;
    if (res.status === 401 || res.status === 403) return failed('auth', 'HTTP authentication failed.', latencyMs, res.status, { errorSource: 'http_error' });
    if (res.status === 429) return failed('rate_limited', 'HTTP 429: rate limit exceeded', latencyMs, 429, { errorSource: 'http_error' });
    if (!res.ok) return failed('protocol', 'HTTP initialization notification failed.', latencyMs, res.status, { errorSource: 'http_error' });
    return { ok: true, data: null, latencyMs, httpStatus: res.status };
  } catch (err) {
    const latencyMs = Date.now() - started;
    if ((err as any)?.name === 'AbortError') return failed('timeout', 'MCP request timed out.', latencyMs);
    return failed('network', 'MCP network request failed.', latencyMs);
  } finally {
    clearTimeout(timer);
  }
}

export type McpConnection = {
  endpoint: string;
  protocolVersion: string;
  sessionId?: string;
  listTools(): Promise<McpResult<McpTool[]>>;
  callTool(name: string, args: Record<string, unknown>, tools: McpTool[], options?: { timeoutMs?: number; skipValidation?: boolean }): Promise<McpResult<ToolCallData>>;
};

/** Initialize a server session, then send the required initialized notification. */
export async function connectMcp(
  endpoint = YOU_MCP_FREE_ENDPOINT,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  connectionOptions: { headers?: Record<string, string> } = {},
): Promise<McpResult<McpConnection>> {
  const init = await postRpc(endpoint, 'initialize', {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'avril-swarmy', version: '1.0.0' },
  }, timeoutMs, undefined, connectionOptions.headers);
  if (!init.ok) return init;
  const negotiated = init.data.reply.result?.protocolVersion;
  if (typeof negotiated !== 'string') return failed('protocol', 'Initialize response did not include protocolVersion.', init.latencyMs, init.httpStatus);
  const session = { id: init.data.sessionId, protocolVersion: negotiated };
  const notification = await postInitializedNotification(endpoint, timeoutMs, session, connectionOptions.headers);
  if (!notification.ok) return notification;

  const connection: McpConnection = {
    endpoint,
    protocolVersion: negotiated,
    ...(session.id ? { sessionId: session.id } : {}),
    async listTools() {
      const res = await postRpc(endpoint, 'tools/list', {}, timeoutMs, session, connectionOptions.headers);
      if (!res.ok) return res;
      const tools = Array.isArray(res.data.reply.result?.tools) ? res.data.reply.result.tools as McpTool[] : [];
      return { ok: true, data: tools, latencyMs: res.latencyMs, httpStatus: res.httpStatus };
    },
    async callTool(name, args, tools, options = {}) {
      const tool = tools.find((candidate) => candidate.name === name);
      if (!tool) return failed('validation', `Unknown tool: ${name}.`, 0);
      if (!options.skipValidation) {
        const problem = validateArgs(tool.inputSchema, args);
        if (problem) return failed('validation', problem, 0);
      }
      const res = await postRpc(endpoint, 'tools/call', { name, arguments: args }, options.timeoutMs ?? timeoutMs, session, connectionOptions.headers);
      if (!res.ok) return res;
      const result = res.data.reply.result ?? {};
      const content = Array.isArray(result.content)
        ? result.content
            .filter((block: any) => block && typeof block === 'object')
            .map((block: any) => ({
              type: typeof block.type === 'string' ? block.type : 'text',
              ...(typeof block.text === 'string' ? { text: block.text } : {}),
            }))
        : [];
      const rawText = content
        .filter((block: McpContentBlock) => block.type === 'text' && typeof block.text === 'string')
        .map((block: McpContentBlock) => String(block.text))
        .join('\n\n');
      if (result.isError) {
        return failed(
          classifyToolError(rawText),
          'MCP tool returned an error.',
          res.latencyMs,
          res.httpStatus,
          { errorSource: 'tool_isError' },
        );
      }
      let structured: unknown = result.structuredContent;
      if (structured === undefined && rawText) {
        try { structured = JSON.parse(rawText); } catch { structured = undefined; }
      }
      const text = sanitizeText(rawText);
      const urls = new Set<string>();
      for (const match of rawText.matchAll(/https?:\/\/[^\s"'<>)\]}]+/gi)) {
        if (match[0]) urls.add(match[0]);
      }
      const requestId = (structured as any)?.metadata?.search_uuid;
      return {
        ok: true,
        data: {
          structured,
          text,
          content,
          citations: Array.from(urls).slice(0, 50),
          bytes: Buffer.byteLength(rawText, 'utf8'),
          truncated: rawText.length > text.length,
          requestId: typeof requestId === 'string' ? requestId : undefined,
        },
        latencyMs: res.latencyMs,
        httpStatus: res.httpStatus,
      };
    },
  };
  return { ok: true, data: connection, latencyMs: init.latencyMs + notification.latencyMs, httpStatus: init.httpStatus };
}

/** Backwards-compatible helper. Creates and initializes a connection before discovery. */
export async function listTools(endpoint = YOU_MCP_FREE_ENDPOINT, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<McpResult<McpTool[]>> {
  const connection = await connectMcp(endpoint, timeoutMs);
  if (!connection.ok) return connection;
  return connection.data.listTools();
}

/** Minimal validation against an MCP inputSchema. */
export function validateArgs(schema: JsonSchema | undefined, args: Record<string, unknown>): string | null {
  if (!schema) return null;
  const props = schema.properties ?? {};
  for (const key of schema.required ?? []) {
    const value = args[key];
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return `Missing required argument "${key}".`;
  }
  for (const [key, value] of Object.entries(args)) {
    const def = props[key];
    if (!def) return `Argument not allowed: "${key}".`;
    const types = Array.isArray(def.type) ? def.type : def.type ? [def.type] : [];
    if (types.length && !types.some((one) => {
      if (one === 'integer') return Number.isInteger(value);
      if (one === 'number') return typeof value === 'number' && Number.isFinite(value);
      if (one === 'array') return Array.isArray(value);
      if (one === 'object') return !!value && typeof value === 'object' && !Array.isArray(value);
      return typeof value === one;
    })) return `Argument "${key}" must be ${types.join(' | ')}.`;
    if (def.enum && !def.enum.includes(value)) return `"${key}" must be one of: ${def.enum.join(', ')}.`;
    if (typeof value === 'number') {
      if (def.minimum !== undefined && value < def.minimum) return `"${key}" must be >= ${def.minimum}.`;
      if (def.maximum !== undefined && value > def.maximum) return `"${key}" must be <= ${def.maximum}.`;
    }
    if (typeof value === 'string') {
      if (def.minLength !== undefined && value.length < def.minLength) return `"${key}" is too short.`;
      if (def.maxLength !== undefined && value.length > def.maxLength) return `"${key}" is too long.`;
    }
  }
  return null;
}

export type McpContentBlock = { type: string; text?: string };

export type ToolCallData = {
  structured: unknown;
  text: string;
  content: McpContentBlock[];
  citations: string[];
  bytes: number;
  truncated: boolean;
  requestId?: string;
};

/** Backwards-compatible call helper; performs initialize before tools/call. */
export async function callTool(
  endpoint: string,
  tools: McpTool[],
  name: string,
  args: Record<string, unknown>,
  options: { timeoutMs?: number; skipValidation?: boolean } = {},
): Promise<McpResult<ToolCallData>> {
  const connection = await connectMcp(endpoint, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  if (!connection.ok) return connection;
  return connection.data.callTool(name, args, tools, options);
}

function safeResultUrl(raw: unknown): string {
  try {
    const url = new URL(String(raw ?? ''));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    url.username = '';
    url.password = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/token|key|secret|auth|session|cookie/i.test(key)) url.searchParams.set(key, '[redacted]');
    }
    return compactText(url.toString(), 500);
  } catch {
    return '';
  }
}

/** At most five short, sanitized snippets. Never returns full page content. */
/** Extrae pares título/URL de texto MCP (Exa y otros servidores sin structuredContent). */
export function extractTextItems(text: string, max = 10): Array<{ title: string; url: string; description: null }> {
  const items: Array<{ title: string; url: string; description: null }> = [];
  const pattern = /(?:^|\n)Title:\s*([^\n]+)\nURL:\s*(https?:\/\/[^\s]+)/gi;
  for (const match of text.matchAll(pattern)) {
    if (items.length >= max) break;
    const title = sanitizeMessage(match[1]);
    const url = safeResultUrl(match[2]);
    if (title && url) items.push({ title, url, description: null });
  }
  return items;
}

export function compactSearchResults(structured: unknown, max = 3) {
  const web = (structured as any)?.results?.web;
  if (!Array.isArray(web)) return [];
  const limit = Math.min(MAX_RESULT_ITEMS, Math.max(0, Math.trunc(Number.isFinite(max) ? max : 3)));
  return web.slice(0, limit).map((result: any) => ({
    title: sanitizeMessage(compactText(result?.title, 200)),
    url: safeResultUrl(result?.url),
    description: sanitizeMessage(compactText(result?.description, 300)),
  }));
}
