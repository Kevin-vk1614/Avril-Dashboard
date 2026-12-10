'use client';

/**
 * Adaptador para wallet inyectada (MetaMask y compatibles EIP-1193).
 * Es el fallback cuando WaaP no está presente.
 */

import { BrowserProvider } from 'ethers';
import type { Eip1193Provider, WalletSigner } from './types';

function getInjected(): Eip1193Provider | null {
  if (typeof window === 'undefined') return null;
  const ethereum = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  return ethereum && typeof ethereum.request === 'function' ? ethereum : null;
}

export const injectedSigner: WalletSigner = {
  id: 'injected',
  label: 'Wallet del navegador',
  isAvailable: () => getInjected() !== null,
  getAddress: async () => {
    const ethereum = getInjected();
    if (!ethereum) throw new Error('No hay wallet inyectada en este navegador.');
    const provider = new BrowserProvider(ethereum as never);
    const signer = await provider.getSigner();
    const address = await signer.getAddress();
    if (!address) throw new Error('La wallet no devolvió una dirección.');
    return address.toLowerCase();
  },
  signMessage: async (_address, message) => {
    const ethereum = getInjected();
    if (!ethereum) throw new Error('No hay wallet inyectada en este navegador.');
    const provider = new BrowserProvider(ethereum as never);
    const signer = await provider.getSigner();
    return signer.signMessage(message);
  },
};
