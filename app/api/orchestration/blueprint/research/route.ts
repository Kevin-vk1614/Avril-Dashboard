import { NextResponse } from 'next/server';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
  sessionBelongsToOrg,
} from '@/src/lib/orgSession';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { researchBlueprint } from '@/src/lib/blueprintResearch';

export const runtime = 'nodejs';

/**
 * Investigación automática y acotada del Company Blueprint.
 *
 * Reutiliza web-fetch, la inferencia configurada y
 * `workspaceBlueprint:saveAgentSectionsServer` (que nunca pisa secciones
 * confirmadas). Devuelve NDJSON para que la tarjeta muestre progreso real.
 */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role === 'viewer') {
    return forbiddenResponse('Tu rol no permite investigar el Blueprint.');
  }

  const ip = getClientIp(req);
  if (hitRateLimit(`blueprint:research:${ip}`, 6)) {
    return NextResponse.json(
      { ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas investigaciones. Espera un momento.' } },
      { status: 429 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    sessionId?: string;
    blueprintId?: string;
    force?: boolean;
  };
  const sessionId = String(body?.sessionId ?? '').trim();
  const blueprintId = String(body?.blueprintId ?? '').trim();
  const force = body?.force === true;

  if (sessionId && !(await sessionBelongsToOrg(sessionId, org.organizationId))) {
    return forbiddenResponse('La sesión no pertenece a tu workspace.');
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // El cliente cerró la conexión; el lock se libera en el finally.
        }
      };

      try {
        const result = await researchBlueprint({
          organizationId: org.organizationId,
          ...(sessionId ? { sessionId } : {}),
          ...(blueprintId ? { blueprintId } : {}),
          ...(force ? { force: true } : {}),
          onProgress: (progress) => send({ type: 'progress', ...progress }),
        });

        if (result.status === 'skipped') {
          send({ type: 'done', status: 'skipped', reason: result.reason });
        } else {
          send({
            type: 'done',
            status: 'completed',
            applied: result.applied,
            skipped: result.skipped,
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'research_failed';
        const code =
          message === 'research_in_progress'
            ? 'RESEARCH_IN_PROGRESS'
            : message === 'url_invalid'
              ? 'URL_INVALID'
              : message === 'no_url_or_description'
                ? 'NO_CONTEXT'
                : message === 'blueprint_not_found'
                  ? 'BLUEPRINT_NOT_FOUND'
                  : 'RESEARCH_FAILED';
        const readable =
          code === 'RESEARCH_IN_PROGRESS'
            ? 'Ya hay una investigación en curso para este Blueprint.'
            : code === 'URL_INVALID'
              ? 'La URL del Blueprint no es válida.'
              : code === 'NO_CONTEXT'
                ? 'No hay URL ni descripción para investigar.'
                : code === 'BLUEPRINT_NOT_FOUND'
                  ? 'Primero guarda el contexto inicial del Blueprint.'
                  : `La investigación falló: ${message}`;
        send({ type: 'error', code, message: readable });
      } finally {
        try {
          controller.close();
        } catch {
          // already closed / client disconnected
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
