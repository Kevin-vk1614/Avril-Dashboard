'use client';

/**
 * Puente entre la UI y la capa SIWE (F1).
 *
 * Conserva la API pública que ya usaban WaaPProvider y las páginas, pero por
 * dentro ya no construye mensajes ni firma por su cuenta: resuelve un
 * `WalletSigner` y delega en `establishSiweSession`.
 */

import { establishSiweSession } from '@/src/lib/siwe/client';
import { resolveSigner } from '@/src/lib/wallet/registry';

export type WalletSession = {
  address: string;
  plan?: string;
  luckIdeaId?: string;
};

export async function fetchWalletSession(): Promise<WalletSession | null> {
  const res = await fetch('/api/auth/session', { credentials: 'include' });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    ok?: boolean;
    address?: string;
    plan?: string;
    luckIdeaId?: string;
  };
  if (!data.ok || !data.address) return null;
  return {
    address: data.address,
    plan: data.plan,
    luckIdeaId: data.luckIdeaId,
  };
}

export async function clearWalletSession(): Promise<void> {
  await fetch('/api/auth/session', { method: 'DELETE', credentials: 'include' });
}

/**
 * Autentica la wallet con SIWE. `address` es la dirección ya conectada por la
 * UI; si no se pasa, el firmante la resuelve.
 */
export async function establishWalletSession(address?: string): Promise<void> {
  const normalized = address?.toLowerCase();
  const existing = await fetchWalletSession();
  if (normalized && existing?.address === normalized) return;

  const signer = resolveSigner();
  if (!signer) {
    throw new Error('No hay ninguna wallet disponible en este navegador.');
  }

  await establishSiweSession(signer, normalized ? { address: normalized } : {});
}

export async function resolveConnectedWalletAddress(fallbackAddress?: string | null): Promise<string> {
  const fromFallback = (fallbackAddress || '').toLowerCase();
  if (fromFallback) return fromFallback;

  const signer = resolveSigner();
  if (signer) return signer.getAddress();

  throw new Error('Wallet connected but no address was returned. Try again.');
}

/** Conecta la wallet (login del proveedor) y luego abre sesión SIWE. */
export async function signInWithWallet(login: () => Promise<void>, fallbackAddress?: string | null): Promise<string> {
  await login();
  const address = await resolveConnectedWalletAddress(fallbackAddress);
  await establishWalletSession(address);
  return address;
}
