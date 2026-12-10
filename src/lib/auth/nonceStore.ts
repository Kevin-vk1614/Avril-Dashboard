/**
 * Persistencia de nonces SIWE en Convex (server-only).
 * El navegador nunca ve el secreto del servidor.
 */

import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

function config() {
  const url = process.env.CONVEX_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL ?? '';
  const serverSecret = process.env.CONVEX_SERVER_SECRET ?? '';
  if (!url || !serverSecret) {
    throw new Error('CONVEX_NOT_CONFIGURED');
  }
  return { url, serverSecret };
}

function client() {
  return new ConvexHttpClient(config().url);
}

export async function issueNonce(address: string, nonce: string): Promise<{ expiresAt: number }> {
  const { serverSecret } = config();
  const result = (await client().mutation(anyApi.authNonce.createAuthNonceServer, {
    serverSecret,
    address,
    nonce,
  })) as { expiresAt: number };
  return { expiresAt: result.expiresAt };
}

export async function consumeNonce(
  address: string,
  nonce: string,
): Promise<{ ok: true } | { ok: false; reason: 'unknown_nonce' | 'expired' }> {
  const { serverSecret } = config();
  const result = (await client().mutation(anyApi.authNonce.consumeAuthNonceServer, {
    serverSecret,
    address,
    nonce,
  })) as { ok: boolean; reason?: 'unknown_nonce' | 'expired' };
  return result.ok ? { ok: true } : { ok: false, reason: result.reason ?? 'unknown_nonce' };
}
