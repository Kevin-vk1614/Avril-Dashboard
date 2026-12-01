import { NextResponse } from 'next/server';
import {
  errorResponse,
  guardRequest,
  isSafeId,
} from '@/src/lib/swarmyServer';
import {
  listWorkspaceExtensionsServer,
  seedDefaultW46Extensions,
  setAgentExtensionEnabledServer,
} from '@/src/lib/swarmyExtensions';

export async function GET(req: Request) {
  const denied = guardRequest(req, 'extensions-list', 120);
  if (denied) return denied;

  try {
    const agentKey = new URL(req.url).searchParams.get('agentKey')?.trim();
    if (agentKey && !isSafeId(agentKey)) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'agentKey inválido.' } }, { status: 400 });
    }
    const extensions = await listWorkspaceExtensionsServer(agentKey || undefined);
    return NextResponse.json({ ok: true, extensions });
  } catch (err) {
    return errorResponse(err, 'EXTENSIONS_LIST_FAILED');
  }
}

export async function POST(req: Request) {
  const denied = guardRequest(req, 'extensions-write', 60);
  if (denied) return denied;

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : '';

    if (action === 'seed_defaults') {
      const seeded = await seedDefaultW46Extensions();
      return NextResponse.json({ ok: true, seeded });
    }

    if (action === 'toggle') {
      const agentKey = typeof body.agentKey === 'string' ? body.agentKey.trim() : '';
      const extensionId = typeof body.extensionId === 'string' ? body.extensionId.trim() : '';
      const enabled = body.enabled === true;

      if (!isSafeId(agentKey) || !isSafeId(extensionId)) {
        return NextResponse.json(
          { ok: false, error: { code: 'BAD_REQUEST', message: 'agentKey y extensionId son obligatorios.' } },
          { status: 400 }
        );
      }

      const result = await setAgentExtensionEnabledServer({
        agentKey,
        extensionId,
        enabled,
        updatedBy: 'dashboard:operator',
      });
      return NextResponse.json(result);
    }

    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'Acción no soportada (usa seed_defaults o toggle).' } },
      { status: 400 }
    );
  } catch (err) {
    return errorResponse(err, 'EXTENSIONS_MUTATION_FAILED');
  }
}