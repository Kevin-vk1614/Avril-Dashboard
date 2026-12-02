import { connectMcp, YOU_MCP_FREE_ENDPOINT, compactSearchResults } from '../src/lib/mcpClient.ts';

function logFailure(stage, result) {
  console.error(JSON.stringify({
    stage,
    kind: result.kind,
    errorSource: result.errorSource,
    rpcCode: result.rpcCode,
    httpStatus: result.httpStatus,
  }));
}

const connection = await connectMcp(YOU_MCP_FREE_ENDPOINT);
if (!connection.ok) {
  logFailure('initialize', connection);
  process.exit(1);
}
console.log(`initialize: OK (HTTP ${connection.httpStatus}, protocol ${connection.data.protocolVersion}, session ${connection.data.sessionId ? 'stateful' : 'stateless'})`);

const listed = await connection.data.listTools();
if (!listed.ok) {
  logFailure('tools/list', listed);
  process.exit(1);
}
console.log(`tools/list: OK (HTTP ${listed.httpStatus}) · ${listed.data.map((tool) => tool.name).join(', ')}`);

const search = await connection.data.callTool(
  'you-search',
  { query: 'Model Context Protocol specification', count: 2, extraction: 'none' },
  listed.data,
);
if (!search.ok) {
  logFailure('tools/call', search);
  process.exit(1);
}
console.log(`you-search: OK (HTTP ${search.httpStatus}, ${search.latencyMs} ms)`);
console.log(compactSearchResults(search.data.structured, 2));

const invalid = await connection.data.callTool('you-search', {}, listed.data);
console.log(`local argument validation: ${invalid.ok ? 'UNEXPECTED SUCCESS' : `[${invalid.kind}] ${invalid.message}`}`);
