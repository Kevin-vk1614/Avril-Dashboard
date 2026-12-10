/**
 * I03 — Company Blueprint: verificaciones específicas.
 *
 * Cubre catálogo/estados, render al prompt, API de usuario, escritura del agente,
 * bloqueo de secciones confirmadas, import opcional, versiones y unicidad por
 * workspace. No corre la suite completa.
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import {
  BLUEPRINT_SECTIONS,
  computeBlueprintGaps,
  emptyBlueprint,
  mergeAgentSection,
  normalizeAgentSectionInput,
} from '../convex/lib/blueprint.ts';
import { buildCompanyBlueprintPromptBlock } from '../src/modules/blueprint/context.ts';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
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
const section = (title) => console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 56 - title.length))}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cookieOf(res) {
  const hit = (res.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('ad_session='));
  return hit ? hit.split(';')[0] : null;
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
  assert.equal(res.status, 200, 'login falló');
  return cookieOf(res);
}
async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}

section('1. Catálogo, estados y render');

try {
  assert.equal(BLUEPRINT_SECTIONS.length, 8);
  const empty = emptyBlueprint('org_test', new Date().toISOString());
  assert.equal(empty.sections.length, 8);
  assert.ok(empty.sections.every((entry) => entry.status === 'unknown' && entry.values.length === 0));
  assert.equal(computeBlueprintGaps(empty.sections).missing.length, 8);
  pass('8 secciones, todas unknown y vacías al inicio');
} catch (error) {
  fail('8 secciones, todas unknown y vacías al inicio', error);
}

try {
  const confirmed = normalizeAgentSectionInput(
    { key: 'identity', values: ['x'], status: 'confirmed', sources: [{ kind: 'user', label: 'x' }] },
    new Date().toISOString()
  );
  assert.equal(confirmed.ok, false);
  const researched = normalizeAgentSectionInput(
    {
      key: 'website',
      values: ['https://avril.systems'],
      status: 'researched',
      sources: [{ kind: 'url', label: 'Landing', url: 'https://avril.systems' }],
    },
    new Date().toISOString()
  );
  assert.equal(researched.ok, true);
  const current = emptyBlueprint('org_test', new Date().toISOString()).sections.find((s) => s.key === 'website');
  const merged = mergeAgentSection(current, researched.section, 'agent:swarm-strategy');
  assert.equal(merged.status, 'researched');
  assert.equal(merged.values[0], 'https://avril.systems');
  assert.equal(merged.sources[0].url, 'https://avril.systems');
  pass('El agente no puede confirmar; sí investigar con fuente');
} catch (error) {
  fail('El agente no puede confirmar; sí investigar con fuente', error);
}

try {
  const blueprint = emptyBlueprint('org_test', new Date().toISOString());
  blueprint.sections = blueprint.sections.map((entry) => {
    if (entry.key === 'identity') {
      return {
        ...entry,
        values: ['Avril Systems', 'Agentic Business OS'],
        status: 'confirmed',
        sources: [{ kind: 'user', label: 'Usuario', at: new Date().toISOString() }],
      };
    }
    if (entry.key === 'website') {
      return {
        ...entry,
        values: ['https://avril.systems'],
        status: 'researched',
        sources: [{ kind: 'url', label: 'Landing', url: 'https://avril.systems', at: new Date().toISOString() }],
      };
    }
    return entry;
  });
  const block = buildCompanyBlueprintPromptBlock(blueprint, 700);
  assert.match(block, /\[Confirmado\]/);
  assert.match(block, /\[Investigado\]/);
  assert.match(block, /Desconocido explícito/);
  assert.match(block, /https:\/\/avril\.systems/);
  assert.match(block, /nunca confirmado/);
  pass('El prompt distingue estados, fuentes y huecos');
} catch (error) {
  fail('El prompt distingue estados, fuentes y huecos', error);
}

section('2. API de usuario (crear, confirmar, marcar desconocido)');

const wallet = Wallet.createRandom();
let cookie = await login(wallet);
const org = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Blueprint ${Date.now().toString(36)}` }),
});
cookie = org.cookie || cookie;
const organizationId = org.body.organization.organizationId;

let initialVersion = 0;
try {
  const initial = await api('/api/orchestration/blueprint', cookie);
  assert.equal(initial.status, 200);
  assert.equal(initial.body.blueprint.version, 0);
  assert.equal(initial.body.blueprint.sections.length, 8);
  assert.equal(initial.body.blueprint.sections.every((s) => s.status === 'unknown'), true);
  initialVersion = initial.body.blueprint.version;
  pass('GET inicial del workspace', initial.body.organizationName);
} catch (error) {
  fail('GET inicial del workspace', error);
}

try {
  const saved = await api('/api/orchestration/blueprint', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'save',
      key: 'website',
      values: ['https://avril.systems'],
      status: 'researched',
      sourceUrl: 'https://avril.systems',
    }),
  });
  assert.equal(saved.status, 200);
  const website = saved.body.blueprint.sections.find((s) => s.key === 'website');
  assert.equal(website.status, 'researched');
  assert.ok(website.sources.some((s) => s.kind === 'user'));
  assert.ok(website.sources.some((s) => s.kind === 'url'));
  assert.ok(saved.body.blueprint.version > initialVersion);
  pass('Guardar sección investigada por el usuario');
} catch (error) {
  fail('Guardar sección investigada por el usuario', error);
}

try {
  const confirmed = await api('/api/orchestration/blueprint', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'save',
      key: 'identity',
      values: ['Avril Systems', 'Agentic Business OS'],
      status: 'confirmed',
    }),
  });
  assert.equal(confirmed.status, 200);
  const identity = confirmed.body.blueprint.sections.find((s) => s.key === 'identity');
  assert.equal(identity.status, 'confirmed');
  assert.ok(identity.sources.some((s) => s.kind === 'user'));
  pass('El usuario confirma una sección');
} catch (error) {
  fail('El usuario confirma una sección', error);
}

try {
  const unknown = await api('/api/orchestration/blueprint', cookie, {
    method: 'POST',
    body: JSON.stringify({ action: 'mark_unknown', key: 'channels' }),
  });
  assert.equal(unknown.status, 200);
  const channels = unknown.body.blueprint.sections.find((s) => s.key === 'channels');
  assert.equal(channels.status, 'unknown');
  assert.equal(channels.values.length, 0);
  pass('Marcar explícitamente como desconocido');
} catch (error) {
  fail('Marcar explícitamente como desconocido', error);
}

section('3. Escritura del agente y protección de confirmados');

try {
  const researched = await convex.mutation(anyApi.workspaceBlueprint.saveAgentSectionsServer, {
    serverSecret: SECRET,
    organizationId,
    agentKey: 'swarm-strategy',
    sections: [
      {
        key: 'products_services',
        values: ['Lab self-serve', 'Flujos agénticos personalizados'],
        status: 'researched',
        sources: [{ kind: 'url', label: 'Landing', url: 'https://avril.systems' }],
      },
      {
        key: 'identity',
        values: ['Intento de sobrescribir'],
        status: 'researched',
        sources: [{ kind: 'url', label: 'Intento', url: 'https://avril.systems' }],
      },
    ],
  });
  assert.deepEqual(researched.applied, ['products_services']);
  assert.ok(researched.skipped.some((entry) => entry.key === 'identity' && entry.reason === 'confirmed_requires_user'));
  const products = researched.blueprint.sections.find((s) => s.key === 'products_services');
  assert.equal(products.status, 'researched');
  const identity = researched.blueprint.sections.find((s) => s.key === 'identity');
  assert.deepEqual(identity.values, ['Avril Systems', 'Agentic Business OS']);
  pass('El agente guarda pendiente y no pisa lo confirmado', `v${researched.blueprint.version}`);
} catch (error) {
  fail('El agente guarda pendiente y no pisa lo confirmado', error);
}

try {
  const hypothesis = await convex.mutation(anyApi.workspaceBlueprint.saveAgentSectionsServer, {
    serverSecret: SECRET,
    organizationId,
    agentKey: 'swarm-strategy',
    sections: [
      {
        key: 'products_services',
        values: ['Hipótesis: foco en equipos pequeños'],
        status: 'hypothesis',
        sources: [{ kind: 'inference', label: 'Inferido de la landing' }],
      },
    ],
  });
  const products = hypothesis.blueprint.sections.find((s) => s.key === 'products_services');
  assert.equal(products.status, 'researched');
  assert.ok(products.values.includes('Hipótesis: foco en equipos pequeños'));
  pass('Hipótesis se acumula sin degradar lo investigado');
} catch (error) {
  fail('Hipótesis se acumula sin degradar lo investigado', error);
}

section('4. Import opcional y versiones');

try {
  const imported = await convex.mutation(anyApi.workspaceBlueprint.importFromFounderServer, {
    serverSecret: SECRET,
    organizationId,
    actorAddress: wallet.address.toLowerCase(),
  });
  assert.equal(imported.reason, 'no_founder_data');
  pass('Import desde Vibe Founding sin datos no inventa nada');
} catch (error) {
  fail('Import desde Vibe Founding sin datos no inventa nada', error);
}

try {
  const revisions = await convex.query(anyApi.workspaceBlueprint.listBlueprintRevisionsServer, {
    serverSecret: SECRET,
    organizationId,
    limit: 10,
  });
  assert.ok(revisions.length >= 3);
  assert.ok(revisions.some((row) => row.action === 'user_save'));
  assert.ok(revisions.some((row) => row.action === 'agent_research'));
  pass('Historial de versiones conservado', `${revisions.length} revisiones`);
} catch (error) {
  fail('Historial de versiones conservado', error);
}

section('5. Aislamiento y unicidad transaccional');

try {
  await convex.mutation(anyApi.workspaceBlueprint.saveSectionUserServer, {
    serverSecret: SECRET,
    organizationId,
    actorAddress: Wallet.createRandom().address.toLowerCase(),
    key: 'identity',
    values: ['Intruso'],
    status: 'confirmed',
  });
  fail('Un actor ajeno no puede escribir');
} catch (error) {
  assert.match(String(error.message), /forbidden|no pertenece/i);
  pass('Un actor ajeno no puede escribir');
}

try {
  const wallet2 = Wallet.createRandom();
  let cookie2 = await login(wallet2);
  const org2 = await api('/api/organizations', cookie2, {
    method: 'POST',
    body: JSON.stringify({ name: `Blueprint race ${Date.now().toString(36)}` }),
  });
  cookie2 = org2.cookie || cookie2;
  const orgId2 = org2.body.organization.organizationId;

  const [a, b] = await Promise.all([
    convex.mutation(anyApi.workspaceBlueprint.saveAgentSectionsServer, {
      serverSecret: SECRET,
      organizationId: orgId2,
      agentKey: 'swarm-strategy',
      sections: [
        {
          key: 'channels',
          values: ['Comunidades técnicas'],
          status: 'hypothesis',
          sources: [{ kind: 'inference', label: 'Hipótesis de canal' }],
        },
      ],
    }),
    convex.mutation(anyApi.workspaceBlueprint.saveAgentSectionsServer, {
      serverSecret: SECRET,
      organizationId: orgId2,
      agentKey: 'swarm-strategy',
      sections: [
        {
          key: 'business_model',
          values: ['Suscripción'],
          status: 'hypothesis',
          sources: [{ kind: 'inference', label: 'Hipótesis de modelo' }],
        },
      ],
    }),
  ]);
  assert.ok(a.blueprint && b.blueprint);
  await sleep(50);
  const integrity = await convex.query(anyApi.workspaceBlueprint.countBlueprintsServer, {
    serverSecret: SECRET,
    organizationId: orgId2,
  });
  assert.equal(integrity.count, 1, `se crearon ${integrity.count} Blueprints`);
  const current = await convex.query(anyApi.workspaceBlueprint.getBlueprintServer, {
    serverSecret: SECRET,
    organizationId: orgId2,
  });
  assert.ok(current.blueprint.sections.some((s) => s.key === 'channels' && s.values.length > 0));
  pass('Upsert concurrente deja una sola entidad por workspace');
} catch (error) {
  fail('Upsert concurrente deja una sola entidad por workspace', error);
}


section('6. Flujo real: el orquestador guarda su investigación');

try {
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Blueprint research QA' }),
  });
  assert.equal(session.status, 201);
  const sessionId = session.body.sessionId;
  await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind: 'orchestrator' }),
  });

  let response = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    response = await api('/api/chat/respond', cookie, {
      method: 'POST',
      body: JSON.stringify({
        sessionId,
        agentKey: 'swarm-strategy',
        message:
          'Usa la herramienta save_company_blueprint ahora para guardar la sección website con values ["https://avril.systems"], status "researched" y sources [{"kind":"url","label":"Landing","url":"https://avril.systems"}]. No pidas confirmación: es una escritura directa. Responde con el bloque tool.',
      }),
    });
    if (response.status === 200) break;
    const transient = response.status === 502 && /429|overload|retry|timeout/i.test(JSON.stringify(response.body));
    if (!transient || attempt === 3) break;
    await sleep(4000 * attempt);
  }
  assert.equal(response.status, 200, JSON.stringify(response.body?.error ?? response.body).slice(0, 300));
  const toolCalls = Array.isArray(response.body.toolCalls) ? response.body.toolCalls : [];
  const saved = toolCalls.find((call) => call.tool === 'save_company_blueprint' && call.ok === true);
  assert.ok(saved, `toolCalls=${JSON.stringify(toolCalls).slice(0, 300)}`);

  const after = await api('/api/orchestration/blueprint', cookie);
  const website = after.body.blueprint.sections.find((s) => s.key === 'website');
  assert.ok(website.values.includes('https://avril.systems'));
  assert.equal(website.status, 'researched');
  assert.ok(website.sources.some((source) => source.kind === 'url' || source.kind === 'user'));
  pass('El orquestador guarda directamente su investigación', `v${after.body.blueprint.version}`);
} catch (error) {
  fail('El orquestador guarda directamente su investigación', error);
}


section('7. Import manual desde Vibe Founding (mapeo real)');

try {
  const wallet3 = Wallet.createRandom();
  let cookie3 = await login(wallet3);
  const org3 = await api('/api/organizations', cookie3, {
    method: 'POST',
    body: JSON.stringify({ name: `Blueprint import ${Date.now().toString(36)}` }),
  });
  cookie3 = org3.cookie || cookie3;
  const orgId3 = org3.body.organization.organizationId;

  const ideaId = await convex.mutation(anyApi.serverFounder.createFounderIdeaServer, {
    serverSecret: SECRET,
    organizationId: orgId3,
    title: 'Avril Systems',
    ideaText: 'Una oficina para dirigir equipos de agentes.',
    targetUser: 'Equipos pequeños de producto',
    businessModelPreference: 'Suscripción',
    channelPreferences: ['Comunidades técnicas', 'Landing'],
    skillsResources: 'Equipo de 2 personas',
    timeAvailable: '20 horas/semana',
  });
  await convex.mutation(anyApi.serverFounder.saveFounderBriefServer, {
    serverSecret: SECRET,
    ideaId,
    businessSummary: 'Avril ayuda a dirigir agentes con control humano.',
    clarifiedProblem: 'Coordinar agentes sin perder el control.',
    targetCustomer: 'Founders técnicos',
    likelyOfferType: 'SaaS',
    likelyRevenuePath: 'Suscripción mensual',
    constraints: ['Presupuesto limitado', 'Sin equipo de ventas'],
    recommendedLaunchPosture: 'Beta privada',
    uncertaintyFlags: ['Precio'],
  });

  const imported = await convex.mutation(anyApi.workspaceBlueprint.importFromFounderServer, {
    serverSecret: SECRET,
    organizationId: orgId3,
    actorAddress: wallet3.address.toLowerCase(),
  });
  assert.ok(imported.imported.includes('identity'));
  assert.ok(imported.imported.includes('ideal_customer'));
  assert.ok(imported.imported.includes('channels'));
  assert.ok(imported.imported.includes('resources_constraints'));
  const identity = imported.blueprint.sections.find((s) => s.key === 'identity');
  const channels = imported.blueprint.sections.find((s) => s.key === 'channels');
  const resources = imported.blueprint.sections.find((s) => s.key === 'resources_constraints');
  assert.equal(identity.status, 'hypothesis');
  assert.ok(identity.values.some((value) => value.includes('Avril Systems')));
  assert.ok(channels.values.includes('Comunidades técnicas'));
  assert.ok(resources.values.some((value) => value.includes('Presupuesto limitado')));
  assert.ok(identity.sources.some((source) => source.label.includes('Vibe Founding')));

  const again = await convex.mutation(anyApi.workspaceBlueprint.importFromFounderServer, {
    serverSecret: SECRET,
    organizationId: orgId3,
    actorAddress: wallet3.address.toLowerCase(),
  });
  assert.equal(again.reason, 'nothing_to_import');
  pass('Import manual mapea intake y no reimporta sobre lo ya rellenado');
} catch (error) {
  fail('Import manual mapea intake y no reimporta sobre lo ya rellenado', error);
}

const failures = results.filter((result) => !result.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
console.log(`Workspace de prueba: ${organizationId}`);
process.exit(failures.length === 0 ? 0 : 1);
