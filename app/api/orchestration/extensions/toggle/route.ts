import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import {
  assignExtensionToAgent,
  listAgentCapabilities,
  setAssignmentEnabled,
} from '@/src/lib/swarmyServer';

type Body = {
  sessionId?: string;
  agentKey?: string;
  extensionId?: string;
  enabled?: boolean;
};

/**
 * Habilita o deshabilita una capacidad para un agente concreto.
 *
 * - Si no existía asignación, la crea con todas las tools registradas.
 * - El rol se resuelve en Convex desde la membresía: esta ruta no lo afirma.
 */
export async function POST(req: Request) {
  const session = readSession(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión de wallet.' } },
      { status: 401 },
    );
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'JSON inválido.' } },
      { status: 400 },
    );
  }

  const sessionId = body.sessionId?.trim();
  const agentKey = body.agentKey?.trim();
  const extensionId = body.extensionId?.trim();
  const enabled = body.enabled === true;
  if (!sessionId || !agentKey || !extensionId) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId, agentKey y extensionId son obligatorios.' } },
      { status: 400 },
    );
  }

  try {
    const capabilities = await listAgentCapabilities({ sessionId, agentKey, actorAddress: session.address });
    const capability = capabilities.find((row) => row.extensionId === extensionId);
    if (!capability) {
      return NextResponse.json(
        { ok: false, error: { code: 'NOT_FOUND', message: 'La capacidad no existe en esta organización.' } },
        { status: 404 },
      );
    }

    if (!capability.assigned) {
      if (!enabled) {
        return NextResponse.json({ ok: true, enabled: false, assigned: false });
      }
      const allowedTools = capability.tools.map((tool) => tool.name);
      const assigned = await assignExtensionToAgent({
        sessionId,
        agentKey,
        extensionId,
        enabled: true,
        allowedTools,
        actorAddress: session.address,
      });
      return NextResponse.json({ ok: true, enabled: true, assigned: true, assignmentId: assigned.assignmentId });
    }

    const assignmentId = capability.assignmentId;
    if (!assignmentId) {
      return NextResponse.json(
        { ok: false, error: { code: 'INCONSISTENT', message: 'Asignación sin identificador.' } },
        { status: 500 },
      );
    }
    await setAssignmentEnabled({ assignmentId, enabled, actorAddress: session.address });
    return NextResponse.json({ ok: true, enabled, assigned: true, assignmentId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar la capacidad.';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      { ok: false, error: { code: forbidden ? 'FORBIDDEN' : 'TOGGLE_FAILED', message: message.slice(0, 300) } },
      { status: forbidden ? 403 : 500 },
    );
  }
}
