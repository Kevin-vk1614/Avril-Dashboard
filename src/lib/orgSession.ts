/**
 * Lectura de la organización activa desde la cookie firmada (F4).
 * Todas las rutas de proyectos deben usarla en lugar de un organizationId
 * que venga del navegador o del "default".
 */

import { NextResponse } from 'next/server';
import { readSession, type OrgRole } from '@/src/lib/sessionAuth';

export type ActiveOrgSession = {
  address: string;
  organizationId: string;
  role: OrgRole;
};

export function readActiveOrg(req: Request): ActiveOrgSession | null {
  const session = readSession(req);
  if (!session?.organizationId || !session.role) return null;
  return {
    address: session.address,
    organizationId: session.organizationId,
    role: session.role,
  };
}

export function orgRequiredResponse() {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: 'ORGANIZATION_REQUIRED',
        message: 'Selecciona o crea una organización para continuar.',
      },
    },
    { status: 409 },
  );
}

export function unauthorizedResponse() {
  return NextResponse.json(
    { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión de wallet.' } },
    { status: 401 },
  );
}

export function forbiddenResponse(message = 'La sesión no pertenece a tu organización.') {
  return NextResponse.json(
    { ok: false, error: { code: 'FORBIDDEN', message } },
    { status: 403 },
  );
}

/** ¿La sesión de orquestación pertenece a la organización activa? */
export async function sessionBelongsToOrg(sessionId: string, organizationId: string): Promise<boolean> {
  const { getOrchestrationSession } = await import('@/src/lib/convexServer');
  const session = await getOrchestrationSession({ sessionId });
  if (!session) return false;
  return String(session.organizationId) === organizationId;
}
