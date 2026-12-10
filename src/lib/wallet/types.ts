/**
 * Contrato de firmante (F1). Deliberadamente independiente del proveedor:
 * la aplicación y el servidor solo ven `WalletSigner`, nunca WaaP, Privy ni
 * thirdweb. Sustituir el proveedor = añadir un adaptador a `registry.ts`.
 */

export type WalletProviderId = 'waap' | 'injected' | 'privy' | 'thirdweb' | 'external';

export const WALLET_PROVIDER_IDS: WalletProviderId[] = ['waap', 'injected', 'privy', 'thirdweb', 'external'];

export function isWalletProviderId(value: unknown): value is WalletProviderId {
  return typeof value === 'string' && (WALLET_PROVIDER_IDS as string[]).includes(value);
}

/** Lo mínimo de EIP-1193 que necesitamos. */
export type Eip1193Provider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
};

export type WalletSigner = {
  id: WalletProviderId;
  label: string;
  /** ¿El proveedor está presente en este navegador? */
  isAvailable: () => boolean;
  /** Dirección activa, conectando si hace falta. */
  getAddress: () => Promise<string>;
  /** personal_sign de un mensaje de texto (nunca binario). */
  signMessage: (address: string, message: string) => Promise<string>;
};
