import { forbiddenResponse, orgRequiredResponse, readActiveOrg, sessionBelongsToOrg } from '@/src/lib/orgSession';
import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, rejectLargePayload, requireDashboardToken } from '@/src/lib/apiSecurity';
import { getDefaultOrganizationId } from '@/src/lib/convexServer';
import { runOpenClawSpawn } from '@/src/lib/runOpenClawSpawn';

type SpawnBody = {
  chatId?: string;
  prompt?: string;
  organizationId?: string;
};

export async function POST(req: Request) {
  try {
    if (!requireDashboardToken(req)) {
      return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 });
    }
    const ip = getClientIp(req);
    if (hitRateLimit(`orchestration:spawn:${ip}`, 20)) {
      return NextResponse.json(
        { ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } },
        { status: 429 }
      );
    }
    if (rejectLargePayload(req, 16 * 1024)) {
      return NextResponse.json(
        { ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Payload too large' } },
        { status: 413 }
      );
    }

    const body = (await req.json()) as SpawnBody;
    const chatId = body.chatId?.trim();
    const prompt = body.prompt?.trim();
    if (!chatId || !prompt) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'chatId and prompt are required' } },
        { status: 400 }
      );
    }

    const org = readActiveOrg(req);
    if (!org) return orgRequiredResponse();
    const organizationId = org.organizationId;
    const result = await runOpenClawSpawn({
      organizationId,
      chatId,
      prompt,
      source: 'manual_prompt',
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: result.code, message: result.message },
          ...(result.sessionId ? { sessionId: result.sessionId } : {}),
        },
        { status: result.httpStatus }
      );
    }

    return NextResponse.json({
      ok: true,
      sessionId: result.sessionId,
      status: 'active',
      spawnRequestId: result.spawnRequestId,
      vpsRef: result.vpsRef,
      containerRef: result.containerRef,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Unknown error',
        },
      },
      { status: 500 }
    );
  }
}
