'use client';

/**
 * Adaptador WaaP 1.2 (human.tech). Es el proveedor principal por ahora.
 * Aislado aquí para que migrar a `@celomx/wallet-embed` no toque nada más.
 */

import type { Eip1193Provider, WalletSigner } from './types';

type WaapGlobal = Eip1193Provider & {
  isWaaP?: boolean;
  login?: () => Promise<unknown>;
  logout?: () => Promise<unknown>;
};

let waapUnavailable = false;

/** Marca WaaP como no disponible tras un timeout/error de su iframe. */
export function markWaapUnavailable(): void {
  waapUnavailable = true;
}

/** Solo tests o un reconnect explícito. */
export function resetWaapAvailability(): void {
  waapUnavailable = false;
}

function getWaap(): WaapGlobal | null {
  if (typeof window === 'undefined') return null;
  const waap = (window as unknown as { waap?: WaapGlobal }).waap;
  return waap && typeof waap.request === 'function' ? waap : null;
}

export const waapSigner: WalletSigner = {
  id: 'waap',
  label: 'human.tech',
  isAvailable: () => !waapUnavailable && getWaap() !== null,
  getAddress: async () => {
    const waap = getWaap();
    if (!waap) throw new Error('WaaP no está disponible en este navegador.');
    let accounts: unknown;
    try {
      accounts = await waap.request({ method: 'eth_requestAccounts' });
    } catch (error) {
      markWaapUnavailable();
      throw error;
    }
    const address = Array.isArray(accounts) ? String(accounts[0] ?? '') : '';
    if (!address) throw new Error('WaaP no devolvió una dirección.');
    return address.toLowerCase();
  },
  signMessage: async (address, message) => {
    const waap = getWaap();
    if (!waap) throw new Error('WaaP no está disponible en este navegador.');
    let signature: unknown;
    try {
      signature = await waap.request({ method: 'personal_sign', params: [message, address] });
    } catch (error) {
      markWaapUnavailable();
      throw error;
    }
    if (typeof signature !== 'string' || !signature) {
      throw new Error('WaaP no devolvió una firma.');
    }
    return signature;
  },
};
