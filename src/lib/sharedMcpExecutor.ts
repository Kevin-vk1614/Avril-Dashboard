import 'server-only';

import {
  compactSearchResults,
  connectMcp,
  YOU_MCP_FREE_ENDPOINT,
} from './mcpClient';
import type { McpErrorKind, McpResult } from './mcpClient';

const YOU_SEARCH_TOOL = 'you-search';
const SEARCH_RESULT_LIMIT = 3;

type YouSearchData = {
  results: ReturnType<typeof compactSearchResults>;
  requestId?: string;
};

function failure<T>(
  kind: McpErrorKind,
  message: string,
  latencyMs: number,
  httpStatus?: number,
): McpResult<T> {
  return {
    ok: false,
    kind,
    message,
    latencyMs,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
  };
}

/**
 * Execute You.com Free search using the shared MCP client.
 * One connection is used for initialization, tool discovery, and invocation.
 */
export async function executeYouSearch(
  query: string,
  options: { timeoutMs?: number } = {},
): Promise<McpResult<YouSearchData>> {
  const normalizedQuery = typeof query === 'string' ? query.trim() : '';
  if (!normalizedQuery) {
    return failure('validation', 'Search query is required.', 0);
  }

  const connection = await connectMcp(YOU_MCP_FREE_ENDPOINT, options.timeoutMs);
  if (!connection.ok) return connection;

  let elapsedMs = connection.latencyMs;
  const discovered = await connection.data.listTools();
  elapsedMs += discovered.latencyMs;
  if (!discovered.ok) {
    return { ...discovered, latencyMs: elapsedMs };
  }

  const youSearch = discovered.data.find((tool) => tool.name === YOU_SEARCH_TOOL);
  if (!youSearch) {
    return failure(
      'protocol',
      'You.com Free did not advertise the you-search tool.',
      elapsedMs,
      discovered.httpStatus,
    );
  }

  const schema = youSearch.inputSchema;
  const properties = schema?.properties;
  const querySchema = properties?.query;
  const schemaType = schema?.type;
  const queryType = querySchema?.type;
  const usableSchema =
    !!schema &&
    (schemaType === 'object' || (Array.isArray(schemaType) && schemaType.includes('object'))) &&
    !!properties &&
    typeof properties === 'object' &&
    !Array.isArray(properties) &&
    !!querySchema &&
    (queryType === 'string' || (Array.isArray(queryType) && queryType.includes('string'))) &&
    (schema.required === undefined ||
      (Array.isArray(schema.required) && schema.required.every((field) => typeof field === 'string')));

  if (!usableSchema) {
    return failure(
      'protocol',
      'You.com Free advertised you-search without a usable input schema.',
      elapsedMs,
      discovered.httpStatus,
    );
  }

  const invoked = await connection.data.callTool(
    YOU_SEARCH_TOOL,
    {
      query: normalizedQuery,
      count: SEARCH_RESULT_LIMIT,
      extraction: 'none',
    },
    discovered.data,
    options,
  );
  elapsedMs += invoked.latencyMs;
  if (!invoked.ok) {
    return { ...invoked, latencyMs: elapsedMs };
  }

  return {
    ok: true,
    data: {
      results: compactSearchResults(invoked.data.structured, SEARCH_RESULT_LIMIT),
      ...(invoked.data.requestId ? { requestId: invoked.data.requestId } : {}),
    },
    latencyMs: elapsedMs,
    httpStatus: invoked.httpStatus,
  };
}
