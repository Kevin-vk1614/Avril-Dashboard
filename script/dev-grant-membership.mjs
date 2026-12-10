/**
 * Utilidad de desarrollo: crea (si falta) el usuario de una wallet y su
 * membresía en la organización por defecto.
 *
 * No es parte del producto: no hay endpoint de administración de membresías
 * todavía. Escribe vía `npx convex import` en el deployment configurado en
 * .env.local (dev).
 *
 * Uso:
 *   node script/dev-grant-membership.mjs 0xWALLET [viewer|operator|admin|owner]
 *   npm run dev:grant -- 0xWALLET admin
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.loadEnvFile?.('.env.local');

const { ConvexHttpClient } = await import('convex/browser');
const { anyApi } = await import('convex/server');

const ROLES = ['viewer', 'operator', 'admin', 'owner'];
const walletArg = (process.argv[2] || '').trim().toLowerCase();
const role = (process.argv[3] || 'admin').trim().toLowerCase();

if (!/^0x[a-f0-9]{40}$/.test(walletArg)) {
  console.error('ERROR: wallet inválida. Uso: node script/dev-grant-membership.mjs 0x… [viewer|operator|admin|owner]');
  process.exit(2);
}
if (!ROLES.includes(role)) {
  console.error(`ERROR: rol inválido. Usa uno de: ${ROLES.join(', ')}`);
  process.exit(2);
}

const url = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const serverSecret = process.env.CONVEX_SERVER_SECRET || '';
if (!url || !serverSecret) {
  console.error('ERROR: faltan NEXT_PUBLIC_CONVEX_URL o CONVEX_SERVER_SECRET en .env.local');
  process.exit(2);
}

const client = new ConvexHttpClient(url);

const userId = await client.mutation(anyApi.serverUsers.ensureWalletUserServer, {
  walletAddress: walletArg,
  serverSecret,
});
const organizationId = await client.query(anyApi.bootstrap.getDefaultOrganizationId, { serverSecret });

let existing = '';
try {
  existing = execFileSync('npx', ['convex', 'data', 'memberships', '--limit', '500'], { encoding: 'utf8' });
} catch {
  existing = '';
}

if (existing.includes(String(userId)) && existing.includes(String(organizationId))) {
  console.log(`OK  ${walletArg} ya tiene membresía en ${organizationId}`);
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), 'avril-membership-'));
const file = join(dir, 'memberships.json');
writeFileSync(
  file,
  JSON.stringify([{ userId: String(userId), organizationId: String(organizationId), role }], null, 2),
);

execFileSync('npx', ['convex', 'import', '--table', 'memberships', '--append', file], { stdio: 'inherit' });
console.log(`OK  ${walletArg} → ${role} en ${organizationId}`);
