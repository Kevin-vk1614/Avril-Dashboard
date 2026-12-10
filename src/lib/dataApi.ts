import { NextResponse } from 'next/server';
import { DataServerError } from '@/src/lib/dataServer';
import type { DataFilter } from '@/convex/lib/dataTypes';
import type { OrgRole } from '@/src/lib/sessionAuth';

export function isAdminRole(role: OrgRole) {
  return role === 'admin' || role === 'owner';
}

export function isOperatorRole(role: OrgRole) {
  return role === 'operator' || role === 'admin' || role === 'owner';
}

export function dataErrorResponse(error: unknown) {
  const raw = error instanceof Error ? error.message : 'No se pudo completar la operación.';
  const parsed = raw.match(/(DATA_[A-Z_]+)\s*:\s*([\s\S]*)$/);
  const code = error instanceof DataServerError ? error.code : parsed?.[1] ?? 'DATA_ERROR';
  const message = error instanceof DataServerError ? error.message : parsed?.[2]?.trim() || raw;
  const status =
    code === 'DATA_NOT_FOUND'
      ? 404
      : code === 'DATA_ACCESS_DENIED'
        ? 403
        : code === 'DATA_DUPLICATE'
          ? 409
          : code === 'DATA_QUERY_TOO_BROAD' || code === 'DATA_INSUFFICIENT_COVERAGE'
            ? 422
            : code === 'DATA_SERVER_AUTH'
              ? 500
              : 400;
  return NextResponse.json({ ok: false, error: { code, message } }, { status });
}

export function parseFiltersParam(raw: string | null): DataFilter[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new DataServerError('DATA_VALIDATION', 'El parámetro filters no es JSON válido.');
  }
  if (!Array.isArray(parsed)) {
    throw new DataServerError('DATA_VALIDATION', 'filters debe ser una lista.');
  }
  return parsed as DataFilter[];
}

export async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new DataServerError('DATA_VALIDATION', 'El cuerpo debe ser un objeto JSON.');
    }
    return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof DataServerError) throw error;
    throw new DataServerError('DATA_VALIDATION', 'JSON inválido.');
  }
}
