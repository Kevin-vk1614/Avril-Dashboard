import { NextResponse } from 'next/server';
import { addNativeAgent } from '@/src/lib/convexServer';
import { forbiddenResponse, orgRequiredResponse, readActiveOrg, sessionBelongsToOrg } from '@/src/lib/orgSession';

const KINDS = ['orchestrator', 'support', 'b2b', 'prospecting', 'marketing', 'research'] as const;
type Kind = (typeof KINDS)[number];

/**
 * Añade el orquestador nativo o un arnés concreto a una sesión del workspace
 * activo. La organización sale de la cookie; el rol se revalida en Convex.
 */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role === 'viewer') return forbiddenResponse('Tu rol no permite añadir agentes.');

  const body = (await req.json().catch(() => ({}))) as { sessionId?: string; kind?: string };
  const sessionId = (body.sessionId ?? '').trim();
  const kind = (body.kind ?? '').trim() as Kind;
  if (!sessionId || !KINDS.includes(kind)) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId y kind válidos son obligatorios.' } },
      { status: 400 },
    );
  }

  if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) return forbiddenResponse();

  try {
    const result = await addNativeAgent({ sessionId, kind, actorAddress: org.address });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo añadir el agente.';
    const forbidden = /not_a_member|insufficient_role|forbidden/i.test(message);
    return NextResponse.json(
      { ok: false, error: { code: forbidden ? 'FORBIDDEN' : 'ADD_FAILED', message } },
      { status: forbidden ? 403 : 500 },
    );
  }
}
