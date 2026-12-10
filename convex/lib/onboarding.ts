/**
 * Capacidad mínima de onboarding: lectura web para investigar la URL inicial.
 *
 * Es una capacidad ya existente (web-fetch/fetch_url); no crea infraestructura.
 * Idempotente por organización, sesión y agente.
 */
export async function ensureWebFetchCapability(
  ctx: any,
  organizationId: any,
  sessionId: any,
  agentKey: string,
  actor: string,
  now: string
) {
  let webFetch = await ctx.db
    .query('extensions')
    .withIndex('by_org_key', (q: any) => q.eq('organizationId', organizationId).eq('key', 'web-fetch'))
    .first();
  if (!webFetch) {
    const extensionId = await ctx.db.insert('extensions', {
      organizationId,
      key: 'web-fetch',
      name: 'Fetch Web',
      type: 'tool',
      tools: [{ name: 'fetch_url', permission: 'read', requiresHumanApproval: false }],
      enabled: true,
      createdBy: actor,
      createdAt: now,
      updatedAt: now,
    });
    webFetch = await ctx.db.get(extensionId);
  }
  if (!webFetch) return;
  const assignment = await ctx.db
    .query('agentExtensionAssignments')
    .withIndex('by_scope_extension', (q: any) =>
      q.eq('sessionId', sessionId).eq('agentKey', agentKey).eq('extensionId', webFetch._id)
    )
    .first();
  if (!assignment) {
    await ctx.db.insert('agentExtensionAssignments', {
      organizationId,
      sessionId,
      agentKey,
      extensionId: webFetch._id,
      enabled: true,
      allowedTools: ['fetch_url'],
      updatedBy: actor,
      createdAt: now,
      updatedAt: now,
    });
  }
}
