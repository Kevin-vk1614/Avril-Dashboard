'use client';

/**
 * Destino tras un login correcto (Flujo 01).
 *
 * Regla: /home por defecto. Se respetan los enlaces profundos ya autenticados
 * y un `returnTo` explícito (p. ej. aceptar una invitación), siempre que sea
 * una ruta relativa del mismo origen.
 */

function safeRelative(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/')) return null;
  if (trimmed.startsWith('//')) return null;
  return trimmed;
}

const DEEP_LINK_PREFIXES = ['/agents', '/chats', '/wallets', '/profile', '/founder', '/startup-agent-generator', '/join'];

export function resolvePostLoginTarget(): string {
  if (typeof window === 'undefined') return '/home';

  const params = new URLSearchParams(window.location.search);
  const explicit = safeRelative(params.get('returnTo'));
  if (explicit) return explicit;

  const { pathname, search } = window.location;
  if (DEEP_LINK_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return `${pathname}${search}`;
  }

  return '/home';
}
