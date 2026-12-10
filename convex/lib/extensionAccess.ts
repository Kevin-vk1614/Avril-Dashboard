/**
 * Autorización por membresía y rol de organización (P3).
 *
 * El rol no lo declara el llamador: se resuelve en servidor desde
 * `users.walletAddress` → `memberships(organizationId, userId)`. Así, una ruta
 * o un script no pueden "afirmar" ser admin.
 */

import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';

type Ctx = QueryCtx | MutationCtx;

export const ROLE_ORDER = { viewer: 0, operator: 1, admin: 2, owner: 3 } as const;
export type OrgRole = keyof typeof ROLE_ORDER;

export function isOrgRole(value: unknown): value is OrgRole {
  return typeof value === 'string' && value in ROLE_ORDER;
}

export function atLeast(role: OrgRole, minimum: OrgRole): boolean {
  return ROLE_ORDER[role] >= ROLE_ORDER[minimum];
}

async function findUserByWallet(ctx: Ctx, actorAddress: string) {
  const candidates = Array.from(new Set([actorAddress.toLowerCase(), actorAddress]));
  for (const candidate of candidates) {
    const user = await ctx.db
      .query('users')
      .withIndex('by_wallet', (q) => q.eq('walletAddress', candidate))
      .first();
    if (user) return user;
  }
  return null;
}

/** Devuelve el rol del actor en la organización, o `null` si no es miembro. */
export async function resolveActorRole(
  ctx: Ctx,
  organizationId: Id<'organizations'>,
  actorAddress: unknown,
): Promise<OrgRole | null> {
  if (typeof actorAddress !== 'string' || actorAddress.trim() === '') return null;

  const user = await findUserByWallet(ctx, actorAddress.trim());
  if (!user) return null;

  const membership = await ctx.db
    .query('memberships')
    .withIndex('by_org_user', (q) => q.eq('organizationId', organizationId).eq('userId', user._id))
    .first();

  return membership && isOrgRole(membership.role) ? membership.role : null;
}

/**
 * Exige un rol mínimo. Lanza `unauthorized` si el actor no es miembro y
 * `forbidden` si es miembro pero su rol no alcanza.
 */
export async function requireOrgRole(
  ctx: Ctx,
  organizationId: Id<'organizations'>,
  actorAddress: unknown,
  minimum: OrgRole,
): Promise<OrgRole> {
  if (typeof actorAddress !== 'string' || actorAddress.trim() === '') {
    throw new ConvexError({ code: 'unauthorized', message: 'Falta la identidad del operador.' });
  }

  const role = await resolveActorRole(ctx, organizationId, actorAddress);
  if (!role) {
    throw new ConvexError({
      code: 'forbidden',
      message: 'El operador no pertenece a la organización.',
    });
  }
  if (!atLeast(role, minimum)) {
    throw new ConvexError({
      code: 'forbidden',
      message: `Rol insuficiente: se requiere ${minimum} o superior (actual: ${role}).`,
    });
  }
  return role;
}
