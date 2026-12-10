/**
 * Verificación viva de Exa MCP keyless a través del cliente/transporte real.
 * Consume una búsqueda del rate limit gratuito; no requiere API key.
 */
import assert from 'node:assert/strict';
import { connectMcp } from '../src/lib/mcpClient.ts';

const endpoint = process.env.EXA_MCP_URL || 'https://mcp.exa.ai/mcp';
const connection = await connectMcp(endpoint, 20_000);
assert.equal(connection.ok, true, connection.ok ? '' : `${connection.kind}: ${connection.message}`);

const listed = await connection.data.listTools();
assert.equal(listed.ok, true, listed.ok ? '' : listed.message);
const names = listed.data.map((tool) => tool.name).sort();
assert.deepEqual(names, ['web_fetch_exa', 'web_search_exa']);
const search = listed.data.find((tool) => tool.name === 'web_search_exa');
assert.ok(search);
assert.equal(search.annotations?.readOnlyHint, true);
assert.ok(search.inputSchema?.required?.includes('query'));
assert.ok(search.inputSchema?.required?.includes('objective'));

const result = await connection.data.callTool(
  'web_search_exa',
  {
    query: 'Model Context Protocol official specification',
    objective: 'Find the official specification URL and a short description',
    numResults: 2,
  },
  listed.data,
);
assert.equal(result.ok, true, result.ok ? '' : `${result.kind}: ${result.message}`);
assert.ok(result.data.text.length > 300, 'el texto no debe quedar truncado a 300 chars');
assert.ok(result.data.citations.length > 0, 'debe extraer al menos una URL');
console.log(JSON.stringify({
  endpoint,
  protocol: connection.data.protocolVersion,
  tools: names,
  textChars: result.data.text.length,
  bytes: result.data.bytes,
  citations: result.data.citations.slice(0, 3),
  structured: result.data.structured === undefined ? null : typeof result.data.structured,
}, null, 2));
