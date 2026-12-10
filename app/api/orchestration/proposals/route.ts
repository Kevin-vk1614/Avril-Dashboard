import { NextResponse } from 'next/server';
import { getOrchestrationSession, listAgentToolProposals } from '@/src/lib/convexServer';
import { forbiddenResponse, orgRequiredResponse, readActiveOrg, sessionBelongsToOrg } from '@/src/lib/orgSession';

/** Aprobaciones pendientes de la sesión (para "Requiere tu atención"). */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();

  const sessionId = new URL(req.url).searchParams.get('sessionId')?.trim();
  if (!sessionId) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio.' } },
      { status: 400 },
    );
  }
  if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) return forbiddenResponse();

  try {
    const session = await getOrchestrationSession({ sessionId });
    if (!session?.chatId) return NextResponse.json({ ok: true, proposals: [] });
    const proposals = await listAgentToolProposals({ chatId: String(session.chatId), status: 'pending', limit: 20 });
    return NextResponse.json({ ok: true, proposals });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'PROPOSALS_FAILED', message: error instanceof Error ? error.message : 'No se pudieron cargar.' },
      },
      { status: 500 },
    );
  }
}
