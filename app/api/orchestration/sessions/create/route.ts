import { NextResponse } from 'next/server';
import { createSessionFromScratch } from '@/src/lib/convexServer';
import { forbiddenResponse, orgRequiredResponse, readActiveOrg, unauthorizedResponse } from '@/src/lib/orgSession';

type Body = { name?: string; purpose?: string };

/**
 * Crea una sesión de trabajo desde cero en el workspace activo (Flujo 03).
 *
 * - La organización sale de la sesión firmada, nunca del body.
 * - El rol se revalida en Convex contra la membresía (operator+).
 * - Crea el orquestador nativo por defecto; no activa los cuatro arneses.
 * - No genera blueprints, no aprovisiona infraestructura, no invoca el launcher.
 */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role === 'viewer') return forbiddenResponse('Tu rol no permite crear sesiones.');

  const body = (await req.json().catch(() => ({}))) as Body;
  const name = (body.name ?? '').trim();
  const purpose = (body.purpose ?? '').trim();
  if (name.length < 2) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'El nombre debe tener al menos 2 caracteres.' } },
      { status: 400 },
    );
  }

  try {
    const created = await createSessionFromScratch({
      organizationId: org.organizationId,
      actorAddress: org.address,
      name,
      purpose: purpose || undefined,
    });
    return NextResponse.json({ ok: true, ...created }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo crear la sesión.';
    const forbidden = /not_a_member|insufficient_role|forbidden/i.test(message);
    return NextResponse.json(
      { ok: false, error: { code: forbidden ? 'FORBIDDEN' : 'CREATE_FAILED', message } },
      { status: forbidden ? 403 : 500 },
    );
  }
}
