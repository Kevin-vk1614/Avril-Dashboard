/**
 * Dominios permitidos en el mensaje SIWE (F1).
 *
 * Nunca se confía en `x-forwarded-host` por sí solo: los dominios aceptables
 * salen de configuración y, en desarrollo, de localhost.
 */

const DEV_HOSTS = ['localhost:3000', '127.0.0.1:3000'];

function normalizeHost(value: string): string {
  return value.trim().toLowerCase();
}

export function getSiweChainId(): number {
  const raw = Number(process.env.SIWE_CHAIN_ID);
  return Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 42220;
}

export function getSiweStatement(): string {
  return process.env.SIWE_STATEMENT?.trim() || 'Sign in to Avril Dashboard';
}

export function allowedSiweDomains(): Set<string> {
  const hosts = new Set<string>();

  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      hosts.add(normalizeHost(new URL(appUrl).host));
    } catch {
      // env malformado: se ignora
    }
  }

  for (const entry of (process.env.SIWE_ALLOWED_DOMAINS ?? '').split(',')) {
    const host = normalizeHost(entry);
    if (host) hosts.add(host);
  }

  if (process.env.NODE_ENV !== 'production') {
    for (const host of DEV_HOSTS) hosts.add(host);
  }

  return hosts;
}

/** Dominio que se escribe en el mensaje. En dev respeta el host real. */
export function resolveSiweDomain(request: Request): string {
  const hosts = allowedSiweDomains();

  if (process.env.NODE_ENV !== 'production') {
    const host = normalizeHost(request.headers.get('host') ?? '');
    if (host && (hosts.has(host) || host.startsWith('localhost:') || host.startsWith('127.0.0.1:'))) {
      return host;
    }
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      return normalizeHost(new URL(appUrl).host);
    } catch {
      // cae al default
    }
  }

  return 'localhost:3000';
}

export function resolveSiweUri(request: Request): string {
  const proto = request.headers.get('x-forwarded-proto') ?? (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  return `${proto}://${resolveSiweDomain(request)}`;
}

/** Lanza si el dominio del mensaje no está permitido. */
export function assertAllowedSiweDomain(domain: string): void {
  const normalized = normalizeHost(domain);
  if (!allowedSiweDomains().has(normalized)) {
    throw new Error('SIWE_DOMAIN_NOT_ALLOWED');
  }
}

export const SIWE_NONCE_TTL_MS = 5 * 60 * 1000;
