import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { upsertExtension } from '@/src/lib/swarmyServer';
import { MONID_BASE_URL, MONID_TOOLS } from '@/src/lib/monid';

/**
 * M1 — Registra Monid como capacidad API de solo lectura para la organización
 * activa, reutilizando el registro y la asignación de extensiones existentes.
 *
 * La clave nunca viaja al cliente: el worker la resuelve desde el entorno con
 * `defaultCredentialRef` (`MONID_API_KEY`). Descubrir/inspeccionar no concede
 * permiso de ejecución: eso lo decide la política de extensiones ya existente.
 */
export async function POST(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión de wallet.' } },
      { status: 401 },
    );
  }
  if (session.role === 'viewer') {
    return NextResponse.json(
      { ok: false, error: { code: 'FORBIDDEN', message: 'Tu rol no permite registrar capacidades.' } },
      { status: 403 },
    );
  }

  const tools = MONID_TOOLS.map((name) => ({
    name,
    permission: 'read' as const,
    requiresHumanApproval: false,
  }));

  try {
    const saved = await upsertExtension({
      organizationId: session.organizationId,
      key: 'monid',
      name: 'Monid',
      type: 'api',
      endpointUrl: MONID_BASE_URL,
      authMode: 'api_key',
      authHeaderName: 'Authorization',
      defaultCredentialRef: 'MONID_API_KEY',
      tools,
      enabled: true,
      actorAddress: session.address,
    });
    return NextResponse.json({
      ok: true,
      ...saved,
      tools,
      note: 'Monid registrado en solo lectura (discover/inspect/run). Asígnalo a un agente con el toggle existente y configura MONID_API_KEY en el worker.',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo registrar Monid.';
    const forbidden = /forbidden|rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: { code: forbidden ? 'FORBIDDEN' : 'MONID_REGISTER_FAILED', message: message.slice(0, 300) },
      },
      { status: forbidden ? 403 : 400 },
    );
  }
}
