import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import {
  createBlueprint,
  getWorkspaceBlueprint,
  importBlueprintFromFounder,
  listBlueprints,
  renameBlueprint,
  saveBlueprintSection,
  setSessionBlueprint,
} from '@/src/lib/blueprintServer';
import { isBlueprintSectionKey, isKnowledgeStatus } from '@/convex/lib/blueprint';

/**
 * Company Blueprint del workspace activo (I03).
 *
 * GET  → blueprint vigente + huecos.
 * POST → acción del usuario: save | mark_unknown | import.
 *
 * La organización sale de la cookie firmada; el body nunca la elige.
 */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`blueprint:get:${getClientIp(req)}`, 120)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
  }

  try {
    const params = new URL(req.url).searchParams;
    const sessionId = params.get('sessionId')?.trim() || undefined;
    const blueprintId = params.get('blueprintId')?.trim() || undefined;
    const [data, profiles] = await Promise.all([
      getWorkspaceBlueprint({
        organizationId: org.organizationId,
        ...(sessionId ? { sessionId } : {}),
        ...(blueprintId ? { blueprintId } : {}),
      }),
      listBlueprints({ organizationId: org.organizationId }),
    ]);
    return NextResponse.json({ ok: true, ...data, ...profiles, role: org.role });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'BLUEPRINT_FETCH_FAILED',
          message: error instanceof Error ? error.message : 'No se pudo cargar el Blueprint.',
        },
      },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`blueprint:post:${getClientIp(req)}`, 60)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'JSON inválido.' } }, { status: 400 });
  }

  const action = typeof body.action === 'string' ? body.action : '';
  const blueprintId = typeof body.blueprintId === 'string' ? body.blueprintId.trim() : undefined;
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : undefined;
  let sessionBlueprintId = blueprintId;
  if (!sessionBlueprintId && sessionId) {
    const sessionBlueprint = await getWorkspaceBlueprint({ organizationId: org.organizationId, sessionId });
    sessionBlueprintId = sessionBlueprint.blueprint.id;
  }

  try {
    if (action === 'create') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (name.length < 2) {
        return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Nombre inválido.' } }, { status: 400 });
      }
      const copyFromId = typeof body.copyFromId === 'string' ? body.copyFromId.trim() : undefined;
      const result = await createBlueprint({
        organizationId: org.organizationId,
        actorAddress: org.address,
        name,
        ...(copyFromId ? { copyFromId } : {}),
      });
      return NextResponse.json({ ok: true, blueprint: result });
    }

    if (action === 'rename') {
      if (!sessionBlueprintId) {
        return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Falta blueprintId.' } }, { status: 400 });
      }
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (name.length < 2) {
        return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Nombre inválido.' } }, { status: 400 });
      }
      const blueprint = await renameBlueprint({
        organizationId: org.organizationId,
        blueprintId: sessionBlueprintId,
        actorAddress: org.address,
        name,
      });
      return NextResponse.json({ ok: true, blueprint });
    }

    if (action === 'selectSession') {
      if (!sessionId) {
        return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Falta sessionId.' } }, { status: 400 });
      }
      const result = await setSessionBlueprint({
        sessionId,
        ...(blueprintId ? { blueprintId } : {}),
        actorAddress: org.address,
      });
      return NextResponse.json({ ...result, ok: true });
    }

    if (action === 'import') {
      const result = await importBlueprintFromFounder({
        organizationId: org.organizationId,
        actorAddress: org.address,
        ...(sessionBlueprintId ? { blueprintId: sessionBlueprintId } : {}),
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === 'save' || action === 'mark_unknown') {
      const key = typeof body.key === 'string' ? body.key.trim() : '';
      if (!isBlueprintSectionKey(key)) {
        return NextResponse.json(
          { ok: false, error: { code: 'BAD_REQUEST', message: 'Sección desconocida.' } },
          { status: 400 }
        );
      }
      const status =
        action === 'mark_unknown'
          ? 'unknown'
          : typeof body.status === 'string' && isKnowledgeStatus(body.status)
            ? body.status
            : null;
      if (!status) {
        return NextResponse.json(
          { ok: false, error: { code: 'BAD_REQUEST', message: 'Estado de conocimiento inválido.' } },
          { status: 400 }
        );
      }
      const values = Array.isArray(body.values)
        ? body.values.filter((value): value is string => typeof value === 'string')
        : [];
      const result = await saveBlueprintSection({
        organizationId: org.organizationId,
        actorAddress: org.address,
        ...(sessionBlueprintId ? { blueprintId: sessionBlueprintId } : {}),
        key,
        values: action === 'mark_unknown' ? [] : values,
        status,
        ...(typeof body.notes === 'string' ? { notes: body.notes } : {}),
        ...(typeof body.sourceUrl === 'string' ? { sourceUrl: body.sourceUrl } : {}),
      });
      return NextResponse.json({ ok: true, ...result });
    }

    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'Acción no reconocida.' } },
      { status: 400 }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo guardar el Blueprint.';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      { ok: false, error: { code: forbidden ? 'FORBIDDEN' : 'BLUEPRINT_SAVE_FAILED', message } },
      { status: forbidden ? 403 : 500 }
    );
  }
}
