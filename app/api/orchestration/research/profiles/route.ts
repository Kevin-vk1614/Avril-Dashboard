import { NextResponse } from 'next/server';
import { forbiddenResponse, orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import { listResearchProfiles, saveResearchProfile } from '@/src/lib/convexServer';
import { BUILT_IN_RESEARCH_PROFILES, normalizeProfileDraft } from '@/convex/lib/researchProfiles';

export const runtime = 'nodejs';

/**
 * GET  /api/orchestration/research/profiles
 * POST /api/orchestration/research/profiles
 *
 * Perfiles de Research: los ocho integrados salen del pin del manifest; los
 * Custom son de la organización activa y están versionados en el servidor.
 */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();

  try {
    const custom = await listResearchProfiles(org.organizationId);
    return NextResponse.json({ ok: true, builtIns: BUILT_IN_RESEARCH_PROFILES, custom });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'RESEARCH_PROFILES_FAILED',
          message: error instanceof Error ? error.message : 'No se pudieron leer los perfiles.',
        },
      },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role === 'viewer') return forbiddenResponse('Tu rol no permite editar perfiles de investigación.');

  const body = await req.json().catch(() => ({}));
  let draft;
  try {
    draft = normalizeProfileDraft(body);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'BAD_INPUT',
          message: error instanceof Error ? error.message : 'Perfil inválido.',
        },
      },
      { status: 400 },
    );
  }

  try {
    const saved = await saveResearchProfile({
      organizationId: org.organizationId,
      actorAddress: org.address,
      ...draft,
    });
    return NextResponse.json({ ok: true, profile: saved }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo guardar el perfil.';
    const forbidden = /not_a_member|insufficient_role|forbidden/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: { code: forbidden ? 'FORBIDDEN' : 'RESEARCH_PROFILE_SAVE_FAILED', message },
      },
      { status: forbidden ? 403 : 500 },
    );
  }
}
