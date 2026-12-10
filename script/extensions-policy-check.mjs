import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALLOWED_MCP_ENDPOINTS,
  ALLOWED_MCP_TOOLS,
  decideExtensionInvocation,
  isAllowedEndpoint,
  isAllowedMcpTool,
  isNativeCapability,
  isSafeCredentialRef,
  normalizeEndpoint,
  sanitizeAllowedTools,
  validateExtensionDefinition,
} from '../convex/lib/extensionPolicy.ts';

const searchTool = { name: 'you-search', permission: 'read', requiresHumanApproval: false };
const extractTool = { name: 'you-extract', permission: 'read', requiresHumanApproval: false };

const baseExtension = {
  key: 'you-free',
  name: 'You.com Free',
  type: 'mcp',
  endpointUrl: 'https://api.you.com/mcp/free',
  tools: [searchTool, extractTool],
  enabled: true,
  organizationId: 'org-1',
};

const baseContext = {
  organizationId: 'org-1',
  sessionId: 'sess-1',
  agentKey: 'support',
  sessionBelongsToOrganization: true,
  agentExistsInSession: true,
};

const baseAssignment = {
  organizationId: 'org-1',
  sessionId: 'sess-1',
  agentKey: 'support',
  enabled: true,
  allowedTools: ['you-search', 'you-extract'],
};

test('normalizeEndpoint exige https y descarta credenciales, query y hash', () => {
  assert.equal(normalizeEndpoint('https://api.you.com/mcp/free/'), 'https://api.you.com/mcp/free');
  assert.equal(normalizeEndpoint('https://API.you.com/mcp/free'), 'https://api.you.com/mcp/free');
  assert.equal(normalizeEndpoint('http://api.you.com/mcp/free'), null);
  assert.equal(normalizeEndpoint('https://user:pass@api.you.com/mcp/free'), null);
  assert.equal(normalizeEndpoint('https://api.you.com/mcp/free?key=abc'), null);
  assert.equal(normalizeEndpoint('https://api.you.com/mcp/free#x'), null);
  assert.equal(normalizeEndpoint('no es una url'), null);
  assert.equal(normalizeEndpoint(42), null);
});

test('endpoint MCP: sintaxis HTTPS, sin allowlist global', () => {
  assert.deepEqual([...ALLOWED_MCP_ENDPOINTS], ['https://api.you.com/mcp/free']);
  assert.equal(isAllowedEndpoint('https://api.you.com/mcp/free'), true);
  assert.equal(isAllowedEndpoint('https://api.you.com/mcp/free/'), true);
  assert.equal(isAllowedEndpoint('https://mcp.exa.ai/mcp'), true);
  assert.equal(isAllowedEndpoint('https://acme.example/mcp'), true);
  assert.equal(isAllowedEndpoint('http://api.you.com/mcp/free'), false);
  assert.equal(isAllowedEndpoint('https://user:pass@acme.example/mcp'), false);
});

test('tools MCP: compatibilidad legacy y nombres dinámicos', () => {
  assert.deepEqual([...ALLOWED_MCP_TOOLS], ['you-search', 'you-extract', 'you-discover']);
  assert.equal(isAllowedMcpTool('you-search'), true);
  assert.equal(isAllowedMcpTool('fetch_url'), false);
  // La validación ya no usa esta allowlist; el descubrimiento admin decide.
  assert.equal(validateExtensionDefinition({ ...baseExtension, tools: [{ name: 'web_search_exa', permission: 'read', requiresHumanApproval: false }] }).ok, true);
});

test('validateExtensionDefinition acepta una definición válida', () => {
  const result = validateExtensionDefinition(baseExtension);
  assert.equal(result.ok, true, result.errors.join('; '));
});

test('validateExtensionDefinition acepta tools MCP dinámicas', () => {
  const result = validateExtensionDefinition({
    ...baseExtension,
    tools: [{ name: 'web_search_exa', permission: 'read', requiresHumanApproval: false }],
  });
  assert.equal(result.ok, true, result.errors.join('; '));
});

test('validateExtensionDefinition exige aprobación en tools write', () => {
  const result = validateExtensionDefinition({
    ...baseExtension,
    tools: [{ name: 'you-search', permission: 'write', requiresHumanApproval: false }],
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /requiresHumanApproval=true/);
});

test('validateExtensionDefinition rechaza duplicados, endpoints y claves inválidas', () => {
  const duplicated = validateExtensionDefinition({
    ...baseExtension,
    tools: [searchTool, { ...searchTool }],
  });
  assert.equal(duplicated.ok, false);
  assert.match(duplicated.errors.join(' '), /duplicado/);

  const noEndpoint = validateExtensionDefinition({ ...baseExtension, endpointUrl: undefined });
  assert.equal(noEndpoint.ok, false);
  assert.match(noEndpoint.errors.join(' '), /obligatorio/);

  const badEndpoint = validateExtensionDefinition({ ...baseExtension, endpointUrl: 'http://evil.example/mcp' });
  assert.equal(badEndpoint.ok, false);

  const badKey = validateExtensionDefinition({ ...baseExtension, key: 'Mal Key!' });
  assert.equal(badKey.ok, false);
});

test('authMode preparado: none/api_key con header seguro', () => {
  assert.equal(validateExtensionDefinition({ ...baseExtension, authMode: 'none' }).ok, true);
  assert.equal(
    validateExtensionDefinition({ ...baseExtension, authMode: 'api_key', authHeaderName: 'x-api-key' }).ok,
    true,
  );
  assert.equal(
    validateExtensionDefinition({ ...baseExtension, authMode: 'api_key', authHeaderName: 'Host' }).ok,
    false,
  );
});

test('sanitizeAllowedTools intersecta con lo registrado y conserva el orden', () => {
  assert.deepEqual(sanitizeAllowedTools(baseExtension, ['you-extract', 'unknown', 'you-search']), [
    'you-search',
    'you-extract',
  ]);
  assert.deepEqual(sanitizeAllowedTools(baseExtension, []), []);
  assert.deepEqual(sanitizeAllowedTools(baseExtension, 'you-search'), []);
});

test('isSafeCredentialRef solo acepta nombres de variable', () => {
  assert.equal(isSafeCredentialRef('YOU_API_KEY'), true);
  assert.equal(isSafeCredentialRef('sk-live-123'), false);
  assert.equal(isSafeCredentialRef('lower_case'), false);
  assert.equal(isSafeCredentialRef(''), false);
});

test('decideExtensionInvocation: aislamiento por organización y sesión', () => {
  assert.equal(
    decideExtensionInvocation({
      context: { ...baseContext, sessionBelongsToOrganization: false },
      extension: baseExtension,
      assignment: baseAssignment,
      toolId: 'you-search',
    }).code,
    'session_org_mismatch',
  );

  assert.equal(
    decideExtensionInvocation({
      context: baseContext,
      extension: { ...baseExtension, organizationId: 'org-2' },
      assignment: baseAssignment,
      toolId: 'you-search',
    }).code,
    'extension_org_mismatch',
  );

  assert.equal(
    decideExtensionInvocation({
      context: { ...baseContext, agentExistsInSession: false },
      extension: baseExtension,
      assignment: baseAssignment,
      toolId: 'you-search',
    }).code,
    'agent_not_in_session',
  );

  assert.equal(
    decideExtensionInvocation({
      context: baseContext,
      extension: baseExtension,
      assignment: { ...baseAssignment, sessionId: 'sess-2' },
      toolId: 'you-search',
    }).code,
    'assignment_scope_mismatch',
  );

  assert.equal(
    decideExtensionInvocation({
      context: baseContext,
      extension: baseExtension,
      assignment: { ...baseAssignment, agentKey: 'marketing' },
      toolId: 'you-search',
    }).code,
    'assignment_scope_mismatch',
  );
});

test('decideExtensionInvocation: estado de extensión y asignación', () => {
  assert.equal(
    decideExtensionInvocation({
      context: baseContext,
      extension: { ...baseExtension, enabled: false },
      assignment: baseAssignment,
      toolId: 'you-search',
    }).code,
    'extension_disabled',
  );

  assert.equal(
    decideExtensionInvocation({ context: baseContext, extension: baseExtension, assignment: null, toolId: 'you-search' })
      .code,
    'not_assigned',
  );

  assert.equal(
    decideExtensionInvocation({
      context: baseContext,
      extension: baseExtension,
      assignment: { ...baseAssignment, enabled: false },
      toolId: 'you-search',
    }).code,
    'assignment_disabled',
  );
});

test('decideExtensionInvocation: tools registradas y asignadas', () => {
  assert.equal(
    decideExtensionInvocation({ context: baseContext, extension: baseExtension, assignment: baseAssignment, toolId: 'nope' })
      .code,
    'tool_not_registered',
  );

  assert.equal(
    decideExtensionInvocation({
      context: baseContext,
      extension: baseExtension,
      assignment: { ...baseAssignment, allowedTools: ['you-search'] },
      toolId: 'you-extract',
    }).code,
    'tool_not_allowed',
  );

  const denied = decideExtensionInvocation({
    context: baseContext,
    extension: { ...baseExtension, endpointUrl: 'http://evil.example/mcp' },
    assignment: baseAssignment,
    toolId: 'you-search',
  });
  assert.equal(denied.code, 'endpoint_not_allowed');
  assert.equal(denied.allowed, false);
});

test('decideExtensionInvocation: lectura permitida y escritura exige propuesta', () => {
  const read = decideExtensionInvocation({
    context: baseContext,
    extension: baseExtension,
    assignment: baseAssignment,
    toolId: 'you-search',
  });
  assert.equal(read.allowed, true);
  assert.equal(read.code, 'allowed_read');
  assert.equal(read.requiresProposal, false);
  assert.equal(read.tool?.name, 'you-search');

  const writeExtension = {
    ...baseExtension,
    tools: [{ name: 'you-search', permission: 'write', requiresHumanApproval: true }],
  };
  const write = decideExtensionInvocation({
    context: baseContext,
    extension: writeExtension,
    assignment: baseAssignment,
    toolId: 'you-search',
  });
  assert.equal(write.allowed, true);
  assert.equal(write.code, 'allowed_write_requires_proposal');
  assert.equal(write.requiresProposal, true);
});

test('capacidad nativa web-fetch: sin endpoint y solo fetch_url', () => {
  const valid = validateExtensionDefinition({
    key: 'web-fetch',
    name: 'Fetch Web',
    type: 'tool',
    tools: [{ name: 'fetch_url', permission: 'read', requiresHumanApproval: false }],
  });
  assert.equal(valid.ok, true, valid.errors.join('; '));
  assert.equal(isNativeCapability('web-fetch'), true);
  assert.equal(isNativeCapability('fs-sandbox'), false);

  const withEndpoint = validateExtensionDefinition({
    key: 'web-fetch',
    name: 'Fetch Web',
    type: 'tool',
    endpointUrl: 'https://api.you.com/mcp/free',
    tools: [{ name: 'fetch_url', permission: 'read', requiresHumanApproval: false }],
  });
  assert.equal(withEndpoint.ok, false);

  const unknownKey = validateExtensionDefinition({
    key: 'fs-sandbox',
    name: 'Filesystem',
    type: 'tool',
    tools: [{ name: 'fs_read', permission: 'read', requiresHumanApproval: false }],
  });
  assert.equal(unknownKey.ok, false);
  assert.match(unknownKey.errors.join(' '), /desconocida/);
});

test('decideExtensionInvocation: una capacidad nativa no exige endpoint', () => {
  const native = {
    key: 'web-fetch',
    name: 'Fetch Web',
    type: 'tool',
    tools: [{ name: 'fetch_url', permission: 'read', requiresHumanApproval: false }],
    enabled: true,
    organizationId: 'org-1',
  };
  const decision = decideExtensionInvocation({
    context: baseContext,
    extension: native,
    assignment: { ...baseAssignment, allowedTools: ['fetch_url'] },
    toolId: 'fetch_url',
  });
  assert.equal(decision.allowed, true);
  assert.equal(decision.code, 'allowed_read');
});
