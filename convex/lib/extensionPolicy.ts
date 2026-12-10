/**
 * Política de capacidades (P2): registro, asignación y autorización.
 *
 * Módulo puro, sin imports de Convex ni de servidor: lo comparten las funciones
 * de `convex/extensions.ts` y los tests (`script/extensions-policy-check.mjs`).
 *
 * Reglas:
 * - El aislamiento es por `(organizationId, sessionId, agentKey)`.
 * - Un endpoint MCP solo es válido si está en la allowlist (heredada del
 *   ejecutor de S01: You.com Free). No hay endpoints arbitrarios.
 * - Una tool MCP solo es válida si está en la allowlist de tools.
 * - Toda tool `write` exige aprobación humana explícita.
 * - `decideExtensionInvocation` no ejecuta nada: solo decide.
 */

export const EXTENSION_TYPES = ['mcp', 'api', 'tool', 'skill'] as const;
export type ExtensionType = (typeof EXTENSION_TYPES)[number];

export const TOOL_PERMISSIONS = ['read', 'write'] as const;
export type ToolPermission = (typeof TOOL_PERMISSIONS)[number];

/** Restricción de endpoints heredada de `sharedMcpToolExecutor` (S01). */
export const ALLOWED_MCP_ENDPOINTS = ['https://api.you.com/mcp/free'] as const;

/**
 * V1 P2: el endpoint ya no está limitado a una allowlist global. Cualquier
 * organización puede registrar un MCP HTTPS; la protección SSRF se hace al
 * conectar (DNS + IP pinneada) y el admin aprueba las tools descubiertas.
 */

/** Restricción de tools heredada de `sharedMcpToolExecutor` (S01). */
export const ALLOWED_MCP_TOOLS = ['you-search', 'you-extract', 'you-discover'] as const;

/** Modos de autenticación preparados para P2. El gestor de secretos es posterior. */
export const MCP_AUTH_MODES = ['none', 'api_key'] as const;
export type McpAuthMode = (typeof MCP_AUTH_MODES)[number];

const SAFE_HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{1,63}$/;

export function isMcpAuthMode(value: unknown): value is McpAuthMode {
  return typeof value === 'string' && (MCP_AUTH_MODES as readonly string[]).includes(value);
}

export function isSafeAuthHeader(value: unknown): boolean {
  return typeof value === 'string' && SAFE_HEADER_NAME.test(value) && !/^(host|content-length|cookie|set-cookie)$/i.test(value);
}

/**
 * Capacidades nativas (sin endpoint externo): se ejecutan en el worker con
 * código nuestro. `web-fetch` reutiliza la validación anti-SSRF de Iván (PR #9).
 */
export const NATIVE_CAPABILITIES = {
  'web-fetch': { tools: ['fetch_url'] },
} as const;

export const ALLOWED_NATIVE_TOOLS = ['fetch_url'] as const;

export function isNativeCapability(key: unknown): boolean {
  return typeof key === 'string' && Object.keys(NATIVE_CAPABILITIES).includes(key);
}

const SAFE_NAME = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const SAFE_KEY = /^[a-z0-9][a-z0-9-]{1,40}$/;
const SAFE_CREDENTIAL_REF = /^[A-Z][A-Z0-9_]{2,60}$/;

export type ExtensionTool = {
  name: string;
  permission: ToolPermission;
  requiresHumanApproval: boolean;
};

export type ExtensionDefinition = {
  key: string;
  name: string;
  type: ExtensionType;
  endpointUrl?: string;
  tools: ExtensionTool[];
};

export type ExtensionRecord = ExtensionDefinition & { enabled: boolean; organizationId: string };

export type AssignmentRecord = {
  organizationId: string;
  sessionId: string;
  agentKey: string;
  enabled: boolean;
  allowedTools: string[];
};

export type InvocationContext = {
  organizationId: string;
  sessionId: string;
  agentKey: string;
  sessionBelongsToOrganization: boolean;
  agentExistsInSession: boolean;
};

export type InvocationDecision = {
  allowed: boolean;
  code:
    | 'allowed_read'
    | 'allowed_write_requires_proposal'
    | 'session_org_mismatch'
    | 'extension_org_mismatch'
    | 'agent_not_in_session'
    | 'extension_disabled'
    | 'not_assigned'
    | 'assignment_scope_mismatch'
    | 'assignment_disabled'
    | 'tool_not_registered'
    | 'tool_not_allowed'
    | 'endpoint_not_allowed';
  requiresProposal: boolean;
  tool?: ExtensionTool;
};

export function isExtensionType(value: unknown): value is ExtensionType {
  return typeof value === 'string' && (EXTENSION_TYPES as readonly string[]).includes(value);
}

export function isToolPermission(value: unknown): value is ToolPermission {
  return typeof value === 'string' && (TOOL_PERMISSIONS as readonly string[]).includes(value);
}

export function isSafeCredentialRef(value: unknown): boolean {
  return typeof value === 'string' && SAFE_CREDENTIAL_REF.test(value);
}

/**
 * Normaliza un endpoint: exige https, rechaza credenciales embebidas, hash y
 * query, y elimina el slash final. Devuelve `null` si no es utilizable.
 */
export function normalizeEndpoint(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return `https://${url.host.toLowerCase()}${path}`;
}

export function isAllowedEndpoint(raw: unknown): boolean {
  // Solo sintaxis segura aquí; la validación de IP/DNS ocurre al conectar.
  return normalizeEndpoint(raw) !== null;
}

export function isAllowedMcpTool(name: unknown): boolean {
  return typeof name === 'string' && (ALLOWED_MCP_TOOLS as readonly string[]).includes(name);
}

function isSafeToolName(name: unknown): name is string {
  return typeof name === 'string' && SAFE_NAME.test(name);
}

export type ValidationResult = { ok: boolean; errors: string[] };

export function validateExtensionDefinition(input: {
  key: unknown;
  name: unknown;
  type: unknown;
  endpointUrl?: unknown;
  tools: unknown;
  authMode?: unknown;
  authHeaderName?: unknown;
}): ValidationResult {
  const errors: string[] = [];

  if (typeof input.key !== 'string' || !SAFE_KEY.test(input.key)) {
    errors.push('key: debe coincidir con ^[a-z0-9][a-z0-9-]{1,40}$');
  }
  if (typeof input.name !== 'string' || input.name.trim().length < 2 || input.name.trim().length > 80) {
    errors.push('name: longitud entre 2 y 80 caracteres');
  }
  if (!isExtensionType(input.type)) {
    errors.push(`type: debe ser uno de ${EXTENSION_TYPES.join(', ')}`);
  }

  if (input.type === 'tool') {
    if (!isNativeCapability(input.key)) {
      errors.push(`key: capacidad nativa desconocida para type=tool (${input.key})`);
    }
    if (input.endpointUrl !== undefined && input.endpointUrl !== null) {
      errors.push('endpointUrl: no aplica a una capacidad nativa');
    }
  } else if (input.type === 'mcp') {
    if (input.endpointUrl === undefined || input.endpointUrl === null) {
      errors.push('endpointUrl: obligatorio para type=mcp');
    } else if (!isAllowedEndpoint(input.endpointUrl)) {
      errors.push(`endpointUrl: no permitido (${ALLOWED_MCP_ENDPOINTS.join(', ')})`);
    }
  } else if (input.endpointUrl !== undefined && input.endpointUrl !== null && !isAllowedEndpoint(input.endpointUrl)) {
    errors.push('endpointUrl: no permitido');
  }

  if (input.type === 'mcp') {
    const authMode = input.authMode ?? 'none';
    if (!isMcpAuthMode(authMode)) errors.push(`authMode: debe ser ${MCP_AUTH_MODES.join(' | ')}`);
    if (authMode === 'api_key') {
      if (!isSafeAuthHeader(input.authHeaderName)) {
        errors.push('authHeaderName: header inválido para api_key');
      }
    } else if (input.authHeaderName !== undefined && input.authHeaderName !== null) {
      errors.push('authHeaderName: solo aplica a authMode=api_key');
    }
  }

  if (!Array.isArray(input.tools) || input.tools.length === 0) {
    errors.push('tools: al menos una tool');
    return { ok: errors.length === 0, errors };
  }

  const seen = new Set<string>();
  for (const raw of input.tools) {
    if (!raw || typeof raw !== 'object') {
      errors.push('tools: entrada inválida');
      continue;
    }
    const tool = raw as Record<string, unknown>;
    const name = tool.name;
    if (!isSafeToolName(name)) {
      errors.push('tools[].name: nombre inválido');
      continue;
    }
    if (seen.has(name)) {
      errors.push(`tools[].name: duplicado (${name})`);
      continue;
    }
    seen.add(name);

    if (!isToolPermission(tool.permission)) {
      errors.push(`tools[${name}].permission: debe ser read o write`);
      continue;
    }
    if (tool.permission === 'write' && tool.requiresHumanApproval !== true) {
      errors.push(`tools[${name}]: una tool write exige requiresHumanApproval=true`);
    }
      if (input.type === 'tool' && !(ALLOWED_NATIVE_TOOLS as readonly string[]).includes(name)) {
      errors.push(`tools[${name}]: tool nativa no permitida (${ALLOWED_NATIVE_TOOLS.join(', ')})`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/** Interseca las tools pedidas con las registradas, conservando el orden del registro. */
export function sanitizeAllowedTools(extension: ExtensionDefinition, requested: unknown): string[] {
  const requestedSet = new Set(
    Array.isArray(requested) ? requested.filter((value): value is string => typeof value === 'string') : [],
  );
  return extension.tools.filter((tool) => requestedSet.has(tool.name)).map((tool) => tool.name);
}

/**
 * Decide si una invocación está autorizada. No ejecuta ni escribe nada.
 * El orden de las comprobaciones es intencional: primero el aislamiento,
 * después el estado y por último la tool.
 */
export function decideExtensionInvocation(input: {
  context: InvocationContext;
  extension: ExtensionRecord;
  assignment: AssignmentRecord | null;
  toolId: unknown;
}): InvocationDecision {
  const { context, extension, assignment, toolId } = input;

  if (!context.sessionBelongsToOrganization) {
    return { allowed: false, code: 'session_org_mismatch', requiresProposal: false };
  }
  if (extension.organizationId !== context.organizationId) {
    return { allowed: false, code: 'extension_org_mismatch', requiresProposal: false };
  }
  if (!context.agentExistsInSession) {
    return { allowed: false, code: 'agent_not_in_session', requiresProposal: false };
  }
  if (!extension.enabled) {
    return { allowed: false, code: 'extension_disabled', requiresProposal: false };
  }
  if (!assignment) {
    return { allowed: false, code: 'not_assigned', requiresProposal: false };
  }
  if (
    assignment.organizationId !== context.organizationId ||
    assignment.sessionId !== context.sessionId ||
    assignment.agentKey !== context.agentKey
  ) {
    return { allowed: false, code: 'assignment_scope_mismatch', requiresProposal: false };
  }
  if (!assignment.enabled) {
    return { allowed: false, code: 'assignment_disabled', requiresProposal: false };
  }

  const tool = extension.tools.find((candidate) => candidate.name === toolId);
  if (!tool) {
    return { allowed: false, code: 'tool_not_registered', requiresProposal: false };
  }
  if (!assignment.allowedTools.includes(tool.name)) {
    return { allowed: false, code: 'tool_not_allowed', requiresProposal: false };
  }
  if (extension.type === 'mcp' && !isAllowedEndpoint(extension.endpointUrl)) {
    return { allowed: false, code: 'endpoint_not_allowed', requiresProposal: false };
  }
  if (tool.permission === 'write') {
    return {
      allowed: true,
      code: 'allowed_write_requires_proposal',
      requiresProposal: true,
      tool,
    };
  }
  return { allowed: true, code: 'allowed_read', requiresProposal: false, tool };
}
