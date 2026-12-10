import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { connectMcp } from '@/src/lib/mcpClient';
import { upsertExtension } from '@/src/lib/swarmyServer';

type Body = {
  key?: string;
  name?: string;
  endpointUrl?: string;
  authMode?: 'none' | 'api_key';
  authHeaderName?: string;
};

/**
 * Conecta y descubre un MCP de la organización.
 *
 * - Solo un admin puede registrar (lo revalida Convex).
 * - No asigna tools automáticamente: el admin las revisa y luego usa el toggle
 *   existente para asignarlas a un agente.
 * - Las tools write se registran con aprobación humana.
 * - El endpoint pasa por la protección SSRF al conectar.
 */
export async function POST(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión con organización activa.' } },
      { status: 401 },
    );
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'JSON inválido.' } }, { status: 400 });
  }

  const key = body.key?.trim();
  const name = body.name?.trim();
  const endpointUrl = body.endpointUrl?.trim();
  if (!key || !name || !endpointUrl) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'key, name y endpointUrl son obligatorios.' } },
      { status: 400 },
    );
  }
  const authMode = body.authMode ?? 'none';
  if (authMode === 'api_key') {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MCP_AUTH_NOT_IMPLEMENTED',
          message: 'api_key requiere el gestor de secretos por organización, todavía no implementado. Usa authMode=none (Exa keyless).',
        },
      },
      { status: 501 },
    );
  }

  const connection = await connectMcp(endpointUrl, 12_000);
  if (!connection.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MCP_DISCOVERY_FAILED',
          message: connection.message,
          kind: connection.kind,
        },
      },
      { status: 502 },
    );
  }

  const listed = await connection.data.listTools();
  if (!listed.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'MCP_DISCOVERY_FAILED', message: listed.message, kind: listed.kind },
      },
      { status: 502 },
    );
  }

  const discovered = listed.data
    .filter((tool) => tool.name.trim())
    .map((tool) => {
      const readOnly = tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true;
      return {
        name: tool.name,
        permission: readOnly ? ('read' as const) : ('write' as const),
        requiresHumanApproval: !readOnly,
      };
    });

  if (!discovered.length) {
    return NextResponse.json(
      { ok: false, error: { code: 'MCP_NO_TOOLS', message: 'El servidor MCP no expuso tools.' } },
      { status: 422 },
    );
  }

  try {
    const saved = await upsertExtension({
      organizationId: session.organizationId,
      key,
      name,
      type: 'mcp',
      endpointUrl,
      authMode,
      ...(body.authHeaderName ? { authHeaderName: body.authHeaderName } : {}),
      tools: discovered,
      enabled: true,
      actorAddress: session.address,
    });
    return NextResponse.json({
      ok: true,
      extensionId: saved.extensionId,
      created: saved.created,
      tools: discovered,
      note: 'Tools descubiertas y registradas. Revisa permisos y asígnalas a un agente con el toggle existente.',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo registrar la extensión.';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      { ok: false, error: { code: forbidden ? 'FORBIDDEN' : 'MCP_REGISTER_FAILED', message: message.slice(0, 300) } },
      { status: forbidden ? 403 : 400 },
    );
  }
}
