/**
 * Acceso a organizaciones desde Next (server-only).
 * La identidad es la wallet de la sesión; el rol lo resuelve Convex.
 */

import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

export type OrgRole = 'owner' | 'admin' | 'operator' | 'viewer';

export type OrganizationRow = {
  organizationId: string;
  name: string;
  slug: string;
  role: OrgRole;
  createdAt: string;
};

function config() {
  const url = process.env.CONVEX_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL ?? '';
  const serverSecret = process.env.CONVEX_SERVER_SECRET ?? '';
  if (!url || !serverSecret) throw new Error('CONVEX_NOT_CONFIGURED');
  return { url, serverSecret };
}

function client() {
  return new ConvexHttpClient(config().url);
}

export async function listMyOrganizations(address: string): Promise<OrganizationRow[]> {
  const { serverSecret } = config();
  return (await client().query(anyApi.organizations.listMyOrganizationsServer, {
    serverSecret,
    address,
  })) as OrganizationRow[];
}

export async function createOrganization(address: string, name: string) {
  const { serverSecret } = config();
  return (await client().mutation(anyApi.organizations.createOrganizationServer, {
    serverSecret,
    address,
    name,
  })) as { organizationId: string; name: string; slug: string; role: OrgRole };
}

export async function createInvite(input: {
  address: string;
  organizationId: string;
  role: OrgRole;
  expiresInHours?: number;
}) {
  const { serverSecret } = config();
  return (await client().mutation(anyApi.organizations.createInviteServer, {
    serverSecret,
    address: input.address,
    organizationId: input.organizationId,
    role: input.role,
    expiresInHours: input.expiresInHours,
  })) as { token: string; expiresAt: number; role: OrgRole };
}

export async function acceptInvite(address: string, token: string) {
  const { serverSecret } = config();
  return (await client().mutation(anyApi.organizations.acceptInviteServer, {
    serverSecret,
    address,
    token,
  })) as { organizationId: string; name: string; role: OrgRole; alreadyMember: boolean };
}

export async function listOrganizationMembers(address: string, organizationId: string) {
  const { serverSecret } = config();
  return (await client().query(anyApi.organizations.listOrganizationMembersServer, {
    serverSecret,
    address,
    organizationId,
  })) as Array<{ userId: string; role: OrgRole; walletAddress: string | null; email: string | null }>;
}

/** Renombra el workspace (admin/owner). */
export async function updateOrganization(input: {
  address: string;
  organizationId: string;
  name: string;
}) {
  const { serverSecret } = config();
  return (await (client() as any).mutation('organizations:updateOrganizationServer', {
    serverSecret,
    address: input.address,
    organizationId: input.organizationId,
    name: input.name,
  })) as { ok: true; organizationId: string; name: string };
}

/** Danger Zone: borra el workspace completo (owner, confirmando el nombre). */
export async function deleteOrganization(input: {
  address: string;
  organizationId: string;
  confirmName: string;
}) {
  const { serverSecret } = config();
  return (await (client() as any).mutation('organizations:deleteOrganizationServer', {
    serverSecret,
    address: input.address,
    organizationId: input.organizationId,
    confirmName: input.confirmName,
  })) as { ok: true; organizationId: string; counts: Record<string, number> };
}
