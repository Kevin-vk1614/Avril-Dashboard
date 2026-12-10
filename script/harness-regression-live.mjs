/**
 * Regresión viva del Agent Harness contra el dev server + Convex dev.
 *
 * Uso:
 *   HARNESS_LIVE=1 npm run harness:regression:live
 *
 * Cubre:
 *   1. El turno problemático de Blueprint (08:34) sin "Sección desconocida".
 *   2. El turno "continuar" (08:35) sin repetir lecturas.
 *   3. Una escritura empresarial real en contacts + lectura verificada.
 *
 * No corre en CI por defecto: requiere dev server, Convex dev y credenciales.
 */
import assert from 'node:assert/strict';
import { createSessionToken } from '../src/lib/sessionAuth.ts';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { validateToolArgs } from '../src/modules/agents/toolSchema.ts';
import { getAgentTool } from '../src/modules/agents/toolCatalog.ts';

process.loadEnvFile?.('.env.local');

if (process.env.HARNESS_LIVE !== '1') {
  console.log('SKIP: define HARNESS_LIVE=1 para ejecutar la regresión viva.');
  process.exit(0);
}

const BASE = process.env.HARNESS_BASE_URL || 'http://127.0.0.1:3000';
const organizationId = process.env.HARNESS_ORG_ID || 'md7494ne7q39wzm0zm31q02aa98kfnnr';
const sessionId = process.env.HARNESS_SESSION_ID || 'm971refpk07888wtcf261m1jdd8kf7mq';
const agentKey = process.env.HARNESS_AGENT_KEY || 'swarm-strategy';
const chatId = process.env.HARNESS_CHAT_ID || 'jx76bfdvb6dwnvtmrj3shr0dkn8kfe6f';
const cookie = `ad_session=${createSessionToken(
  process.env.HARNESS_ADMIN_ADDRESS || '0xd0563bba8e42b6ab0ecdfc1f0ea1486c5c28ba3b',
  { organizationId, role: 'owner', authProvider: 'injected' },
)}`;

async function turn(message) {
  const started = Date.now();
  const res = await fetch(`${BASE}/api/chat/respond`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, agentKey, message }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body).slice(0, 500));
  return { ...body, latencyMs: Date.now() - started };
}

const blueprint = getAgentTool('save_company_blueprint');
assert.ok(blueprint);
const invalid = validateToolArgs(blueprint, {
  sections: [{ content: 'texto', source: 'url', status: 'researched', title: 'Sitio web' }],
});
assert.equal(invalid.ok, false);
assert.match(invalid.ok ? '' : invalid.path, /key/);
console.log('OK 1/4: payload viejo del Blueprint señala sections[0].key, no "Sección desconocida".');

const a = await turn(
  'El worker ya está operativo. Actualiza el Blueprint con lo que ya verificamos y dime qué falta. No repitas lecturas completadas.',
);
assert.doesNotMatch(String(a.reply ?? ''), /Sección desconocida/);
assert.ok(!String(a.reply ?? '').includes('No llegué a una respuesta final'));
console.log('OK 2/4: turno Blueprint sin error de sección; calls=', a.meta?.budget?.calls, 'input=', a.meta?.budget?.inputTokens);

const b = await turn('continuar');
const repeated = (Array.isArray(b.toolCalls) ? b.toolCalls : []).filter(
  (call) => call.tool === 'get_company_blueprint' || call.tool === 'invoke_extension' || call.tool === 'data_upsert_record',
);
assert.equal(repeated.length, 0, `continuar repitió una tool ya completada: ${repeated.map((c) => c.tool).join(', ')}`);
console.log('OK 3/4: "continuar" retoma checkpoint sin repetir lecturas/escrituras; calls=', b.meta?.budget?.calls);

const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const email = `harness.regression+${stamp}@example.invalid`;
const c = await turn(
  `Ejecuta una escritura real en contacts y luego léela: {full_name:"Harness Regression ${stamp}", email:"${email}", source:"outbound", notes:"Regresión E2E Agent Harness; no contactar."}. Usa data_upsert_record y data_query_records; confirma el id.`,
);
const calls = Array.isArray(c.toolCalls) ? c.toolCalls : [];
assert.ok(calls.some((call) => call.tool === 'data_upsert_record' && call.ok));
let query = calls.find((call) => call.tool === 'data_query_records' && call.ok);
if (!query) {
  const d = await turn(
    `Lee en contacts el registro con email ${email} y confirma su id. Usa data_query_records con el filtro email.`,
  );
  query = (Array.isArray(d.toolCalls) ? d.toolCalls : []).find(
    (call) => call.tool === 'data_query_records' && call.ok,
  );
}
assert.ok(query, 'falta la lectura de verificación');
assert.ok(String(c.reply ?? '').includes('Harness Regression'));

const client = new ConvexHttpClient(process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL);
const result = await client.query(anyApi.data.queryRecordsServer, {
  serverSecret: process.env.CONVEX_SERVER_SECRET,
  organizationId,
  collectionKey: 'contacts',
  limit: 100,
});
const records = Array.isArray(result) ? result : (result.records ?? []);
const created = records.find((record) => record.values?.email === email);
assert.ok(created, 'el registro no quedó persistido en Convex');
console.log('OK 4/4: escritura empresarial real verificada:', created._id, email);
console.log('REGRESIÓN VIVA COMPLETA');
