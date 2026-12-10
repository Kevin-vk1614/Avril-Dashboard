'use client';

/**
 * Registro de firmantes. Orden = preferencia de fallback.
 * F1 solo trae WaaP e inyectada; Privy y thirdweb se añaden en F2 sin tocar
 * consumidores (ya están en `WalletProviderId`).
 */

import { injectedSigner } from './injectedSigner';
import type { WalletProviderId, WalletSigner } from './types';
import { waapSigner } from './waapSigner';

export const WALLET_SIGNERS: WalletSigner[] = [waapSigner, injectedSigner];

export function availableSigners(): WalletSigner[] {
  return WALLET_SIGNERS.filter((signer) => signer.isAvailable());
}

export function resolveSigner(preferred?: WalletProviderId | null): WalletSigner | null {
  if (preferred) {
    const hit = WALLET_SIGNERS.find((signer) => signer.id === preferred);
    if (hit?.isAvailable()) return hit;
  }
  return availableSigners()[0] ?? null;
}
