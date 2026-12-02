import 'server-only';

import {
  compactSearchResults,
  connectMcp,
  sanitizeMessage,
  validateArgs,
  YOU_MCP_FREE_ENDPOINT,
} from './mcpClient';
import type { McpConnection, McpErrorKind, McpErrorSource, McpResult, McpTool } from './mcpClient';
import { executeYouSearch } from './sharedMcpExecutor';

const ALLOWED_ENDPOINTS = new Set([YOU_MCP_FREE_ENDPOINT]);
const ALLOWED_TOOLS = new Set(['you-search', 'you-extract', 'you-discover']);
const MAX_RESULT_DEPTH = 4;
const MAX_RESULT_ITEMS = 20;
const MAX_RESULT_STRING = 500;
const SAFE_ERROR_MESSAGES: Record<McpErrorKind, string> = {
  rate_limited: 'MCP rate limit exceeded.',
  validation: 'MCP request validation failed.',
  auth: 'MCP authorization failed.',
  timeout: 'MCP request timed out.',
  network: 'MCP network request failed.',
  protocol: 'MCP protocol request failed.',
  tool_error: 'MCP tool execution failed.',
};

export type McpToolExecutorInput = {
  endpointUrl: string;
  toolName: string;
  arguments: Record<string, unknown>;
  apiKey?: string;
};

export type McpToolExecutorOutput = { httpStatus?: number; result: unknown };
export type McpToolExecutor = (input: McpToolExecutorInput) => Promise<McpToolExecutorOutput>;

export class McpToolExecutorError extends Error {
  readonly kind: McpErrorKind;
  readonly httpStatus?: number;
  readonly errorSource?: McpErrorSource;
  readonly rpcCode?: number;

  constructor(
    kind: McpErrorKind,
    message: string,
    httpStatus?: number,
    metadata: { errorSource?: McpErrorSource; rpcCode?: number } = {},
  ) {
    super(sanitizeExecutorText(message));
    this.name = 'McpToolExecutorError';
    this.kind = kind;
    this.httpStatus = httpStatus;
    this.errorSource = metadata.errorSource;
    this.rpcCode = metadata.rpcCode;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeExecutorText(raw: unknown): string {
  return sanitizeMessage(raw)
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:password|passwd|session(?:id)?|auth|cookie|credential|signature|sig)=)[^&#\s]+/gi, '$1[redacted]')
    .replace(/(^|[\r\n])(\s*(?:authorization|proxy-authorization|x-api-key|api[-_]?key|cookie|set-cookie)\s*:\s*)[^\r\n]*/gi, '$1$2[redacted]')
    .replace(/(["']?\b(?:access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|client[_-]?secret|password|passwd|cookie|set-cookie|authorization|credential|private[_-]?key)\b["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}&]+)/gi, '$1[redacted]')
    .replace(/\b(?:eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(?:sk|ghp|gho|github_pat|ya29)[-_][A-Za-z0-9_-]{12,})\b/g, '[redacted-token]')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi, '[redacted-private-key]')
    .slice(0, MAX_RESULT_STRING);
}

function safeEndpoint(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 2048) {
    throw new McpToolExecutorError('validation', 'MCP endpoint URL is invalid.');
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new McpToolExecutorError('validation', 'MCP endpoint URL is invalid.');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.hash ||
    !ALLOWED_ENDPOINTS.has(parsed.href)
  ) {
    throw new McpToolExecutorError('auth', 'MCP endpoint is not an authorized HTTPS destination.');
  }
  return parsed.href;
}

function compactValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return sanitizeExecutorText(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (depth >= MAX_RESULT_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_RESULT_ITEMS)
      .map((entry) => compactValue(entry, depth + 1))
      .filter((entry) => entry !== undefined);
  }
  if (!isRecord(value)) return undefined;

  const compacted: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value).slice(0, MAX_RESULT_ITEMS)) {
    if (/token|secret|password|credential|authorization|cookie|header|session|api.?key|private.?key|full.?page|raw|response|body/i.test(key)) continue;
    const safe = compactValue(entry, depth + 1);
    if (safe !== undefined) compacted[key.slice(0, 100)] = safe;
  }
  return compacted;
}

function throwFailure<T>(result: McpResult<T>): T {
  if (result.ok) return result.data;
  throw new McpToolExecutorError(result.kind, SAFE_ERROR_MESSAGES[result.kind], result.httpStatus, {
    errorSource: result.errorSource,
    rpcCode: result.rpcCode,
  });
}

export const executeMcpTool: McpToolExecutor = async (input) => {
    if (!isRecord(input)) throw new McpToolExecutorError('validation', 'MCP executor input is invalid.');
    if (Object.hasOwn(input, 'apiKey') && input.apiKey !== undefined) {
      throw new McpToolExecutorError('auth', 'MCP API keys are not accepted by this executor.');
    }
    if (typeof input.toolName !== 'string' || !ALLOWED_TOOLS.has(input.toolName)) {
      throw new McpToolExecutorError('auth', 'MCP tool is not authorized.');
    }
    if (!isRecord(input.arguments)) {
      throw new McpToolExecutorError('validation', 'MCP tool arguments must be an object.');
    }
    const endpoint = safeEndpoint(input.endpointUrl);
    if (endpoint === YOU_MCP_FREE_ENDPOINT && input.toolName === 'you-search') {
      const query = input.arguments.query;
      if (typeof query !== 'string' || !query.trim()) {
        throw new McpToolExecutorError('validation', 'You.com search query is required.');
      }
      let searchOutcome: Awaited<ReturnType<typeof executeYouSearch>>;
      try {
        searchOutcome = await executeYouSearch(query);
      } catch {
        throw new McpToolExecutorError('network', SAFE_ERROR_MESSAGES.network);
      }
      if (!searchOutcome.ok) {
        throw new McpToolExecutorError(
          searchOutcome.kind,
          SAFE_ERROR_MESSAGES[searchOutcome.kind],
          searchOutcome.httpStatus,
          { errorSource: searchOutcome.errorSource, rpcCode: searchOutcome.rpcCode },
        );
      }
      const search = searchOutcome.data;
      const compactResults = compactSearchResults({ results: { web: search.results } }, 3);
      return {
        httpStatus: searchOutcome.httpStatus,
        result: {
          results: compactResults.map((result) => ({
            title: sanitizeExecutorText(result.title),
            url: sanitizeExecutorText(result.url),
            description: sanitizeExecutorText(result.description),
          })),
          ...(search.requestId ? { requestId: sanitizeExecutorText(search.requestId) } : {}),
        },
      };
    }

    let connectionResult: McpResult<McpConnection>;
    try {
      connectionResult = await connectMcp(endpoint);
    } catch {
      throw new McpToolExecutorError('network', 'Unable to connect to the MCP endpoint.');
    }
    const connection = throwFailure(connectionResult);

    let discovery: McpResult<McpTool[]>;
    try {
      discovery = await connection.listTools();
    } catch {
      throw new McpToolExecutorError('network', 'Unable to discover MCP tools.');
    }
    const tools = throwFailure(discovery);
    const tool = tools.find((candidate) => candidate.name === input.toolName);
    if (!tool) throw new McpToolExecutorError('auth', 'MCP tool is not authorized.');
    if (!tool.inputSchema || !isRecord(tool.inputSchema) || !isRecord(tool.inputSchema.properties)) {
      throw new McpToolExecutorError('protocol', 'MCP tool did not provide a usable input schema.');
    }
    if (tool.annotations?.readOnlyHint !== true) {
      throw new McpToolExecutorError('auth', 'Only explicitly read-only MCP tools are permitted.');
    }
    if (validateArgs(tool.inputSchema, input.arguments)) {
      throw new McpToolExecutorError('validation', SAFE_ERROR_MESSAGES.validation);
    }

    let invocation: McpResult<{ structured: unknown; text: string; requestId?: string }>;
    try {
      invocation = await connection.callTool(input.toolName, input.arguments, tools);
    } catch {
      throw new McpToolExecutorError('network', 'MCP tool invocation failed.');
    }
    if (!invocation.ok) {
      throw new McpToolExecutorError(
        invocation.kind,
        SAFE_ERROR_MESSAGES[invocation.kind],
        invocation.httpStatus,
        { errorSource: invocation.errorSource, rpcCode: invocation.rpcCode },
      );
    }
    const data = invocation.data;
    const result = data.structured !== undefined ? data.structured : data.text;
    return { httpStatus: invocation.httpStatus, result: compactValue(result) ?? null };
};
