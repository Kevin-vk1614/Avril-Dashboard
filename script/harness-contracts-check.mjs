/**
 * I04 — Harness Contracts: verificaciones específicas.
 *
 * Cubre integridad de los cinco contratos, motor determinista (estados de
 * conocimiento, defaults sintéticos, faltantes, extras del orquestador,
 * no-bloqueo por actividad) y la API/Team. No corre la suite completa.
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import {
  HARNESS_CONTRACTS,
  HARNESS_CONTRACT_LIST,
} from '../convex/lib/harnessContracts.ts';
import { emptyBlueprint } from '../convex/lib/blueprint.ts';
import { assessHarnessReadiness } from '../src/modules/harness/readiness.ts';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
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

function blueprintWith(entries) {
  const blueprint = emptyBlueprint('org_test', new Date().toISOString());
  blueprint.sections = blueprint.sections.map((section) => {
    const next = entries[section.key];
    if (!next) return section;
    return {
      ...section,
      values: next.values,
      status: next.status,
      sources: [{ kind: next.status === 'confirmed' ? 'user' : 'url', label: 'test', at: new Date().toISOString() }],
    };
  });
  return blueprint;
}

const webFetch = [{ key: 'web-fetch', enabled: true, type: 'tool' }];
const noCapabilities = [];
const noConfig = { nvidiaApiKey: false, githubToken: false };

section('1. Integridad de los cinco contratos');

try {
  assert.equal(HARNESS_CONTRACT_LIST.length, 5);
  for (const contract of HARNESS_CONTRACT_LIST) {
    assert.ok(contract.domains.length >= 4, `${contract.harnessType}: dominios`);
    assert.ok(contract.mission.length > 30);
    assert.ok(contract.capabilities.some((c) => c.status === 'not_connected'), `${contract.harnessType}: oportunidades futuras`);
    const activityKeys = new Set(contract.activities.map((a) => a.activity));
    const capabilityKeys = new Set(contract.capabilities.map((c) => c.key));
    const inputKeys = new Set(contract.inputs.map((i) => i.key));
    for (const activity of contract.activities) {
      for (const capability of activity.capabilities) {
        assert.ok(capabilityKeys.has(capability), `${contract.harnessType}/${activity.activity}: capacidad ${capability}`);
      }
      for (const input of activity.inputs) {
        assert.ok(inputKeys.has(input), `${contract.harnessType}/${activity.activity}: input ${input}`);
      }
    }
    for (const rule of contract.dynamicRules) {
      for (const activity of rule.activities) {
        assert.ok(activityKeys.has(activity), `${contract.harnessType}/${rule.id}: actividad ${activity}`);
      }
      for (const capability of rule.addsCapabilities ?? []) {
        assert.ok(capabilityKeys.has(capability), `${contract.harnessType}/${rule.id}: capacidad ${capability}`);
      }
    }
  }
  assert.ok(HARNESS_CONTRACTS.marketing.domains.some((d) => d.implemented === 'none'));
  pass('Contratos completos, actividades, capacidades e inputs consistentes');
} catch (error) {
  fail('Contratos completos, actividades, capacidades e inputs consistentes', error);
}

section('2. Waitlist: preparación con estados diferenciados');

try {
  const blueprint = blueprintWith({
    identity: { status: 'confirmed', values: ['Avril Systems', 'Agentic Business OS'] },
    value_proposition: { status: 'researched', values: ['Flujos agénticos con control humano.'] },
    ideal_customer: { status: 'hypothesis', values: ['Equipos pequeños de producto.'] },
    website: { status: 'researched', values: ['https://avril.systems'] },
  });
  const readiness = assessHarnessReadiness({
    harnessType: 'marketing',
    blueprint,
    capabilities: webFetch,
    intentions: {
      strategic: 'Conseguir 100 personas en la waitlist de Avril.',
      harness: { marketing: 'Auditar la landing y proponer mejoras de conversión para la waitlist.' },
    },
    config: noConfig,
  });
  const audit = readiness.activities.find((a) => a.activity === 'site_audit');
  assert.equal(readiness.status, 'partial');
  assert.equal(audit.status, 'startable_with_caveats');
  assert.equal(audit.countsAsReal, false, 'una hipótesis no cuenta como resultado real');
  assert.ok(audit.researchable.some((r) => r.key === 'channels'));
  assert.ok(audit.caveats.some((r) => r.key === 'ideal_customer' && r.status === 'hypothesis'));
  assert.ok(readiness.provisional.some((r) => r.key === 'value_proposition'));
  assert.equal(readiness.expansion.some((e) => e.key === 'waitlist_backend'), false, 'waitlist ya está implementada en Avril Data');
  pass('Marketing puede auditar, pero marca hipótesis y huecos', readiness.summary.headline);
} catch (error) {
  fail('Marketing puede auditar, pero marca hipótesis y huecos', error);
}

section('3. No bloquear indiscriminadamente');

try {
  const blueprint = blueprintWith({
    identity: { status: 'confirmed', values: ['Avril Systems'] },
    website: { status: 'unknown', values: [] },
  });
  const readiness = assessHarnessReadiness({
    harnessType: 'marketing',
    blueprint,
    capabilities: noCapabilities,
    intentions: {
      strategic: 'Conseguir 100 personas en la waitlist de Avril.',
      harness: { marketing: 'Auditar la landing para la waitlist.' },
    },
    config: noConfig,
  });
  const audit = readiness.activities.find((a) => a.activity === 'site_audit');
  assert.equal(audit.status, 'needs_human');
  assert.ok(audit.humanNeeds.some((need) => /Sitio web|web-fetch/i.test(need)));
  const campaign = readiness.activities.find((a) => a.activity === 'marketing_campaign');
  assert.equal(campaign.status, 'not_triggered', 'otra actividad no debe bloquearse por este hueco');
  pass('Solo se bloquea la actividad que depende del hueco');
} catch (error) {
  fail('Solo se bloquea la actividad que depende del hueco', error);
}

section('4. Defaults sintéticos y configuración');

try {
  const blueprint = blueprintWith({
    ideal_customer: { status: 'researched', values: ['PyMEs'] },
    value_proposition: { status: 'researched', values: ['Automatización'] },
    business_model: { status: 'researched', values: ['Suscripción'] },
  });
  const readiness = assessHarnessReadiness({
    harnessType: 'b2b',
    blueprint,
    capabilities: noCapabilities,
    intentions: { strategic: 'Clasificar solicitudes B2B entrantes.' },
    config: noConfig,
  });
  const intake = readiness.activities.find((a) => a.activity === 'b2b_intake_original');
  assert.equal(intake.status, 'demo_only');
  assert.equal(intake.countsAsReal, false);
  assert.ok(intake.defaultsUsed.length >= 2);
  pass('Los defaults sintéticos se marcan como demo, no como resultado real');
} catch (error) {
  fail('Los defaults sintéticos se marcan como demo, no como resultado real', error);
}

try {
  const blueprint = blueprintWith({
    value_proposition: { status: 'researched', values: ['Automatización'] },
    ideal_customer: { status: 'researched', values: ['Equipos'] },
    products_services: { status: 'researched', values: ['Lab'] },
    channels: { status: 'researched', values: ['Comunidades'] },
  });
  const readiness = assessHarnessReadiness({
    harnessType: 'marketing',
    blueprint,
    capabilities: noCapabilities,
    intentions: {
      strategic: 'Crear una campaña de contenido para la waitlist.',
      harness: { marketing: 'Campaña de contenido y copy para la waitlist.' },
    },
    config: noConfig,
  });
  const campaign = readiness.activities.find((a) => a.activity === 'marketing_campaign');
  assert.equal(campaign.status, 'needs_human');
  assert.ok(campaign.humanNeeds.some((need) => /NVIDIA_API_KEY/.test(need)));
  pass('La falta de configuración se identifica sin fingir disponibilidad');
} catch (error) {
  fail('La falta de configuración se identifica sin fingir disponibilidad', error);
}

section('5. Extras del orquestador y oportunidades futuras');

try {
  const blueprint = blueprintWith({
    website: { status: 'researched', values: ['https://avril.systems'] },
  });
  const base = {
    harnessType: 'marketing',
    blueprint,
    capabilities: webFetch,
    intentions: {
      strategic: 'Conseguir 100 personas en la waitlist.',
      harness: { marketing: 'Auditar la landing para la waitlist.' },
    },
    config: noConfig,
  };
  const advisory = assessHarnessReadiness({
    ...base,
    additionalRequirements: [{ kind: 'capability', key: 'email_platform', reason: 'Secuencia de bienvenida' }],
  });
  const auditAdvisory = advisory.activities.find((a) => a.activity === 'site_audit');
  assert.notEqual(auditAdvisory.status, 'needs_human');
  assert.ok(advisory.expansion.some((entry) => entry.key === 'email_platform'));

  const required = assessHarnessReadiness({
    ...base,
    additionalRequirements: [
      { kind: 'capability', key: 'email_platform', reason: 'Secuencia de bienvenida', required: true },
    ],
  });
  const auditRequired = required.activities.find((a) => a.activity === 'site_audit');
  assert.equal(auditRequired.status, 'needs_human');
  assert.ok(required.notConnected.some((entry) => entry.key === 'email_platform'));
  pass('Un extra es advisory por defecto; required lo bloquea y se identifica como futuro');
} catch (error) {
  fail('Un extra es advisory por defecto; required lo bloquea y se identifica como futuro', error);
}

section('6. API de Team y tool del orquestador');

let cookie = null;
let sessionId = null;
try {
  const wallet = Wallet.createRandom();
  cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Contratos ${Date.now().toString(36)}` }),
  });
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Contratos QA' }),
  });
  sessionId = session.body.sessionId;
  for (const kind of ['orchestrator', 'marketing', 'prospecting', 'b2b', 'support']) {
    await api('/api/orchestration/agents/native', cookie, {
      method: 'POST',
      body: JSON.stringify({ sessionId, kind }),
    });
  }
  await api('/api/orchestration/intentions', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, strategic: 'Conseguir 100 personas en la waitlist de Avril.' }),
  });
  await api('/api/orchestration/blueprint', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'save',
      key: 'website',
      values: ['https://avril.systems'],
      status: 'researched',
      sourceUrl: 'https://avril.systems',
    }),
  });

  const contracts = await api(`/api/orchestration/harness-contracts?sessionId=${sessionId}`, cookie);
  assert.equal(contracts.status, 200);
  assert.equal(contracts.body.harnesses.length, 5);
  const marketing = contracts.body.harnesses.find((h) => h.harnessType === 'marketing');
  assert.ok(['ready', 'partial', 'blocked', 'not_triggered'].includes(marketing.status));
  const prospecting = contracts.body.harnesses.find((h) => h.harnessType === 'prospecting');
  assert.equal(prospecting.status, 'not_triggered');
  pass('API de Team devuelve los cinco contratos y su preparación');

  let response = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    response = await api('/api/chat/respond', cookie, {
      method: 'POST',
      body: JSON.stringify({
        sessionId,
        agentKey: 'swarm-strategy',
        message:
          'Usa la herramienta get_harness_contract con harnessType "marketing" y dime el estado y qué falta. Responde con el bloque tool.',
      }),
    });
    if (response.status === 200) break;
    const transient = response.status === 502 && /429|overload|retry|timeout/i.test(JSON.stringify(response.body));
    if (!transient || attempt === 3) break;
    await sleep(4000 * attempt);
  }
  assert.equal(response.status, 200, JSON.stringify(response.body?.error ?? response.body).slice(0, 300));
  const calls = Array.isArray(response.body.toolCalls) ? response.body.toolCalls : [];
  assert.ok(calls.some((call) => call.tool === 'get_harness_contract' && call.ok === true));
  pass('El orquestador consulta el contrato desde el chat');
} catch (error) {
  fail('API de Team y tool del orquestador', error);
}

const failures = results.filter((result) => !result.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
if (sessionId) console.log(`Sesión de prueba: ${sessionId}`);
process.exit(failures.length === 0 ? 0 : 1);
