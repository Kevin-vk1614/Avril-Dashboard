'use client';

/**
 * Cliente SIWE (F1). Agnóstico del proveedor: recibe un `WalletSigner` y no
 * sabe si es WaaP, una wallet inyectada o el SDK futuro.
 *
 * El mensaje NO se construye aquí: lo emite el servidor con dominio, uri,
 * chain y nonce propios. El cliente solo lo firma y lo devuelve.
 */

import type { WalletProviderId, WalletSigner } from '@/src/lib/wallet/types';

const SIGN_TIMEOUT_MS = 90_000;

export type SiweSessionResult = {
  address: string;
  authProvider: WalletProviderId | null;
};

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  }) as Promise<T>;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || fallback;
}

export async function establishSiweSession(
  signer: WalletSigner,
  options: { address?: string } = {},
): Promise<SiweSessionResult> {
  const address = (options.address ?? (await signer.getAddress())).toLowerCase();

  const nonceRes = await fetch(`/api/auth/nonce?address=${encodeURIComponent(address)}`, {
    credentials: 'include',
    cache: 'no-store',
  });
  if (!nonceRes.ok) {
    throw new Error(await readError(nonceRes, 'No se pudo iniciar el desafío de firma.'));
  }
  const { message } = (await nonceRes.json()) as { message?: string };
  if (!message) throw new Error('El servidor no devolvió el mensaje de firma.');

  const signature = await withTimeout(
    signer.signMessage(address, message),
    SIGN_TIMEOUT_MS,
    'La firma tardó demasiado. Revisa si hay un popup de wallet bloqueado e inténtalo de nuevo.',
  );

  const sessionRes = await fetch('/api/auth/session', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, signature, authProvider: signer.id }),
  });
  if (!sessionRes.ok) {
    throw new Error(await readError(sessionRes, 'La firma fue rechazada.'));
  }

  const data = (await sessionRes.json().catch(() => ({}))) as { authProvider?: WalletProviderId | null };
  return { address, authProvider: data.authProvider ?? signer.id };
}
