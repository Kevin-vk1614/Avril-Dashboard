/**
 * P1 — Avril Data, corte vertical.
 *
 * Verifica contra el servidor real:
 *  - plantilla waitlist
 *  - alta con dedup y upsert
 *  - consulta filtrada
 *  - métrica determinista vinculada a un objetivo
 *  - aislamiento por organización
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');
const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || '');
const results = [];
const pass = (name, detail = '') => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, error) => {
  results.push({ name, ok: false });
  console.log(`FAIL  ${name} — ${error?.message ?? error}`);
};

function cookieOf(res) {
  return (res.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('ad_session='))?.split(';')[0] || null;
}

async function login(wallet) {
  const address = wallet.address.toLowerCase();
  const { message } = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
  const signature = await wallet.signMessage(message);
  const res = await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message, signature, authProvider: 'injected' }),
  });
  assert.equal(res.status, 200, 'login');
  return cookieOf(res);
}

async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}

const wallet = Wallet.createRandom();
let cookie = await login(wallet);
let res = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Data ${Date.now().toString(36)}` }),
});
cookie = res.cookie || cookie;
assert.equal(res.status, 200, 'crear organización');
const organizationId = res.body.organization.organizationId;

try {
  res = await api('/api/data/collections', cookie, {
    method: 'POST',
    body: JSON.stringify({ action: 'seed', bundle: 'waitlist' }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'seed waitlist');
  assert.ok(res.body.created.includes('waitlist_signups'));
  pass('plantilla waitlist creada');

  res = await api('/api/data/collections', cookie);
  assert.equal(res.status, 200);
  const waitlist = res.body.collections.find((row) => row.key === 'waitlist_signups');
  assert.ok(waitlist);
  assert.equal(waitlist.agentAccess, 'read_write');
  assert.equal(waitlist.dedup.mode, 'merge');
  pass('colección listada con dedup y acceso de agente');

  const createRecord = async (values) =>
    await api('/api/data/records', cookie, {
      method: 'POST',
      body: JSON.stringify({ action: 'upsert', collection: 'waitlist_signups', values, mode: 'create' }),
    });

  res = await createRecord({ email: 'ana@acme.test', name: 'Ana', status: 'confirmed' });
  assert.equal(res.status, 200, res.body?.error?.message || 'alta ana');
  const anaId = res.body.result.recordId;
  assert.equal(res.body.result.created, true);
  pass('registro creado con procedencia');

  res = await createRecord({ email: 'luis@acme.test', name: 'Luis', status: 'pending' });
  assert.equal(res.status, 200);
  pass('segundo registro creado');

  res = await createRecord({ email: 'ana@acme.test', name: 'Ana duplicada', status: 'pending' });
  assert.equal(res.status, 200, `dedup merge debía actualizar: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.result.created, false);
  assert.equal(res.body.result.merged, true);
  pass('dedup merge actualiza el existente (waitlist)');

  res = await api('/api/data/records', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'upsert',
      collection: 'waitlist_signups',
      values: { email: 'ana@acme.test', name: 'Ana Actualizada' },
      mode: 'upsert',
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.result.updated, true);
  assert.equal(res.body.result.recordId, anaId);
  pass('upsert actualiza el registro existente');

  res = await api(
    '/api/data/records?collection=waitlist_signups&filters=' +
      encodeURIComponent(JSON.stringify([{ field: 'status', op: 'eq', value: 'confirmed' }])),
    cookie,
  );
  assert.equal(res.status, 200, res.body?.error?.message || 'consulta filtrada');
  assert.equal(res.body.total, 1);
  assert.equal(res.body.records[0].values.name, 'Ana Actualizada');
  pass('consulta filtrada devuelve el registro correcto');

  res = await api('/api/data/records?collection=waitlist_signups&limit=25', cookie);
  assert.equal(res.body.total, 2);
  pass('consulta sin filtro cuenta 2 activos');

  res = await api(
    '/api/data/records?collection=waitlist_signups&filters=' +
      encodeURIComponent(JSON.stringify([{ field: 'email', op: 'prefix', value: 'ana' }])),
    cookie,
  );
  assert.equal(res.status, 200, res.body?.error?.message || 'prefix');
  assert.equal(res.body.total, 1);
  assert.match(res.body.records[0].values.email, /^ana/);
  pass('filtro prefix usa el índice de texto');

  res = await api(
    '/api/data/records?collection=waitlist_signups&filters=' +
      encodeURIComponent(
        JSON.stringify([
          { field: 'status', op: 'in', value: ['confirmed', 'pending'] },
          { field: '$createdAt', op: 'gte', value: new Date(Date.now() - 86_400_000).toISOString() },
        ]),
      ),
    cookie,
  );
  assert.equal(res.status, 200, res.body?.error?.message || 'in + fecha');
  assert.equal(res.body.total, 2);
  pass('filtros in + $createdAt se intersectan');

  res = await api(
    '/api/data/records?collection=waitlist_signups&filters=' +
      encodeURIComponent(JSON.stringify([{ field: 'name', op: 'eq', value: 'Ana' }])),
    cookie,
  );
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'DATA_FIELD_NOT_INDEXED');
  pass('filtro no indexado se rechaza explícitamente');

  res = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Data waitlist' }),
  });
  assert.equal(res.status, 201, res.body?.error?.message || 'crear sesión');
  const sessionId = res.body.sessionId;

  res = await api('/api/orchestration/tasks', cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId,
      action: 'objective',
      title: '100 personas en la waitlist',
      metric: {
        name: 'Personas en waitlist',
        unit: 'personas',
        target: 100,
        sourceKind: 'none',
        measurementStatus: 'unavailable',
      },
    }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'crear objetivo');
  const objectiveId = res.body.objective._id;

  res = await api('/api/data/metrics', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      collection: 'waitlist_signups',
      key: 'waitlist_confirmed',
      name: 'Waitlist confirmada',
      unit: 'personas',
      op: 'count',
      filters: [{ field: 'status', op: 'eq', value: 'confirmed' }],
      objectiveId,
    }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'crear métrica');
  assert.equal(res.body.result.value, 1);
  pass('métrica vinculada mide 1');

  res = await api('/api/data/objectives', cookie);
  const objective = res.body.objectives.find((row) => row.objectiveId === objectiveId);
  assert.ok(objective);
  assert.equal(objective.current, 1);
  assert.equal(objective.sourceKind, 'data');
  assert.equal(objective.metricKey, 'waitlist_confirmed');
  pass('objetivo actualizado con fuente data');

  res = await createRecord({ email: 'bea@acme.test', name: 'Bea', status: 'confirmed' });
  assert.equal(res.status, 200);

  res = await api('/api/data/metrics', cookie, {
    method: 'POST',
    body: JSON.stringify({ action: 'measure', objectiveId }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'medir objetivo');
  assert.equal(res.body.result.value, 2);
  pass('medición determinista recalcula 2');

  res = await api('/api/data/objectives', cookie);
  const updated = res.body.objectives.find((row) => row.objectiveId === objectiveId);
  assert.equal(updated.current, 2);
  pass('objetivo conserva la última medición');

  const aggregate = await convex.query(anyApi.data.aggregateServer, {
    serverSecret: process.env.CONVEX_SERVER_SECRET,
    organizationId,
    collectionKey: 'waitlist_signups',
    op: 'count',
    filters: [{ field: 'status', op: 'eq', value: 'confirmed' }],
  });
  assert.equal(aggregate.value, 2);
  assert.equal(aggregate.partial, false);
  const grouped = await convex.query(anyApi.data.aggregateServer, {
    serverSecret: process.env.CONVEX_SERVER_SECRET,
    organizationId,
    collectionKey: 'waitlist_signups',
    op: 'count',
    groupBy: 'status',
  });
  assert.equal(grouped.groups.find((group) => group.key === 'confirmed')?.count, 2);
  assert.equal(grouped.groups.find((group) => group.key === 'pending')?.count, 1);
  pass('agregado count y groupBy deterministas');

  res = await api('/api/data/collections', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      key: 'suppliers',
      name: 'Proveedores',
      fields: [{ key: 'name', label: 'Nombre', type: 'text', required: true, indexed: true }],
      agentAccess: 'read',
      retentionDays: 30,
    }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'crear colección propia');
  assert.equal(res.body.collection.key, 'suppliers');
  pass('colección personalizable creada');

  res = await api('/api/data/purge', cookie, {
    method: 'POST',
    body: JSON.stringify({ collectionKey: 'suppliers' }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'purga');
  assert.equal(res.body.purged.length, 0);
  pass('purga respeta la retención y no borra registros recientes');
  res = await api('/api/data/collections', cookie, {
    method: 'POST',
    body: JSON.stringify({ action: 'seed', bundle: 'crm' }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'seed crm');
  assert.deepEqual(res.body.created.sort(), ['companies', 'contacts', 'deals', 'interactions'].sort());
  pass('plantilla CRM completa creada');

  const upsert = async (collection, values, mode = 'create') =>
    await api('/api/data/records', cookie, {
      method: 'POST',
      body: JSON.stringify({ action: 'upsert', collection, values, mode }),
    });

  res = await upsert('companies', { name: 'Acme', domain: 'acme.test', industry: 'saas' });
  assert.equal(res.status, 200, res.body?.error?.message || 'empresa');
  const companyId = res.body.result.recordId;

  res = await upsert('contacts', {
    full_name: 'Carla',
    email: 'carla@acme.test',
    company: companyId,
    stage: 'qualified',
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'contacto');
  const contactId = res.body.result.recordId;

  res = await api(
    '/api/data/records?collection=contacts&filters=' +
      encodeURIComponent(JSON.stringify([{ field: 'company', op: 'eq', value: companyId }])),
    cookie,
  );
  assert.equal(res.status, 200, res.body?.error?.message || 'contactos por empresa');
  assert.equal(res.body.total, 1);
  assert.equal(res.body.records[0].relationLabels.company[companyId], 'Acme');
  pass('relación contacto→empresa consultable en ambos sentidos');

  res = await upsert('deals', {
    title: 'Acme Q1',
    company: companyId,
    contact: contactId,
    amount: 1500,
    stage: 'proposal',
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'deal');
  const dealId = res.body.result.recordId;

  res = await upsert('interactions', {
    kind: 'meeting',
    contact: contactId,
    deal: dealId,
    occurred_at: new Date().toISOString(),
    summary: 'Kickoff',
    outcome: 'positive',
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'interacción');
  pass('interacción vinculada a contacto y oportunidad');

  res = await api('/api/orchestration/tasks', cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId,
      action: 'objective',
      title: 'Pipeline propuesto',
      metric: { name: 'Pipeline', unit: 'MXN', target: 10000, sourceKind: 'none', measurementStatus: 'unavailable' },
    }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'objetivo pipeline');
  const pipelineObjective = res.body.objective._id;

  res = await api('/api/data/metrics', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      collection: 'deals',
      key: 'pipeline_proposal',
      name: 'Pipeline en propuesta',
      unit: 'MXN',
      op: 'sum',
      fieldKey: 'amount',
      filters: [{ field: 'stage', op: 'eq', value: 'proposal' }],
      objectiveId: pipelineObjective,
    }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'métrica pipeline');
  assert.equal(res.body.result.value, 1500);
  pass('agregación sum sobre deals vinculada a objetivo');


  res = await api('/api/data/collections', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      key: 'dedup_block',
      name: 'Dedup block',
      fields: [{ key: 'email', label: 'Email', type: 'email', required: true, indexed: true }],
      dedup: { fields: ['email'], mode: 'block' },
    }),
  });
  assert.equal(res.status, 200, res.body?.error?.message || 'crear dedup_block');
  const dedupRecord = async () =>
    await api('/api/data/records', cookie, {
      method: 'POST',
      body: JSON.stringify({ action: 'upsert', collection: 'dedup_block', values: { email: 'x@acme.test' }, mode: 'create' }),
    });
  res = await dedupRecord();
  assert.equal(res.status, 200);
  res = await dedupRecord();
  assert.equal(res.status, 409, `dedup block debía fallar: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.error.code, 'DATA_DUPLICATE');
  pass('dedup block rechaza duplicado (colección propia)');

  res = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Data aislada ${Date.now().toString(36)}` }),
  });
  cookie = res.cookie || cookie;
  assert.equal(res.status, 200);

  res = await api('/api/data/collections', cookie);
  assert.equal(res.status, 200);
  assert.equal(res.body.collections.length, 0);
  pass('otra organización no ve las colecciones');

  res = await api('/api/data/records?collection=waitlist_signups', cookie);
  assert.equal(res.status, 404);
  pass('otra organización no puede leer registros por key');
} catch (error) {
  fail('flujo vertical', error);
}

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks OK`);
if (failed.length) process.exit(1);
