/**
 * Nonces SIWE de un solo uso (F1).
 *
 * - `createAuthNonceServer`: deja UN nonce vigente por address (borra el previo
 *   y los vencidos).
 * - `consumeAuthNonceServer`: valida address + nonce + expiración y lo borra.
 *   Sin esto, SIWE sería decorativo: la firma podría reutilizarse.
 */

import { mutation } from './_generated/server';
import { v } from 'convex/values';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';
const NONCE_TTL_MS = 5 * 60 * 1000;
const MAX_CLEANUP = 100;

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

function normalizeAddress(value: string) {
  const address = value.trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(address)) {
    throw new Error('invalid_address');
  }
  return address;
}

export const createAuthNonceServer = mutation({
  args: {
    serverSecret: v.string(),
    address: v.string(),
    nonce: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);
    const nonce = args.nonce.trim();
    if (!/^[a-f0-9]{16,64}$/i.test(nonce)) {
      throw new Error('invalid_nonce');
    }

    const now = Date.now();
    const expiresAt = now + NONCE_TTL_MS;

    const previous = await ctx.db
      .query('authNonces')
      .withIndex('by_address', (q) => q.eq('address', address))
      .collect();
    for (const row of previous) {
      await ctx.db.delete(row._id);
    }

    const expired = await ctx.db
      .query('authNonces')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(MAX_CLEANUP);
    for (const row of expired) {
      await ctx.db.delete(row._id);
    }

    await ctx.db.insert('authNonces', { address, nonce, expiresAt });
    return { address, nonce, expiresAt };
  },
});

export const consumeAuthNonceServer = mutation({
  args: {
    serverSecret: v.string(),
    address: v.string(),
    nonce: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);
    const nonce = args.nonce.trim();

    const rows = await ctx.db
      .query('authNonces')
      .withIndex('by_address', (q) => q.eq('address', address))
      .collect();

    const match = rows.find((row) => row.nonce === nonce);
    if (!match) return { ok: false as const, reason: 'unknown_nonce' as const };

    // Se borra siempre: un nonce usado o vencido no puede volver a intentarse.
    await ctx.db.delete(match._id);
    if (match.expiresAt <= Date.now()) {
      return { ok: false as const, reason: 'expired' as const };
    }

    return { ok: true as const };
  },
});
