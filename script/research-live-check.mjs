/**
 * R4 — Certificación live (dev) de Research con worker real.
 *
 * Flujo normal del host por HTTP (los mismos endpoints que usa la UI):
 * workspace → sesión → activar Research → misión → plan → fetch real →
 * evidencia → análisis → revisión → recomendación. Incluye aislamiento entre
 * organizaciones y una regresión de un arnés existente. Sin inferencia.
 *
 * Requiere: `npm run dev`, `npm run harness:worker:reactive` y Convex dev.
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';

process.loadEnvFile?.('.env.local');

const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || '');
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT_ID = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE_ID = process.env.SWARMY_WORKSPACE_ID || '';

async function enqueueExtensionInvocation(input) {
  return await convex.mutation('extensions:enqueueExtensionInvocationServer', {
    serverSecret: SERVER_SECRET,
    actorAddress: input.actorAddress,
    tenantId: TENANT_ID,
    workspaceId: WORKSPACE_ID,
    organizationId: input.organizationId,
    sessionId: input.sessionId,
    agentKey: input.agentKey,
    extensionId: input.extensionId,
    toolId: input.toolId,
    args: input.args,
    harnessType: input.harnessType,
  });
}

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
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}

async function workspace(label) {
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Research live ${label} ${Date.now().toString(36)}` }),
  });
  assert.equal(org.status, 200, `workspace ${label}: ${JSON.stringify(org.body)}`);
  cookie = org.cookie || cookie;
  const organizationId = org.body.organization.organizationId;
  const sessions = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Research ${label}`, purpose: 'certificación research' }),
  });
  assert.equal(sessions.status, 201, `sesión ${label}: ${JSON.stringify(sessions.body)}`);
  return { wallet, cookie, organizationId, sessionId: sessions.body.sessionId };
}

async function activate(ctx, kind) {
  const res = await api('/api/orchestration/agents/native', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, kind }),
  });
  assert.equal(res.status, 200, `activar ${kind}: ${JSON.stringify(res.body)}`);
}

async function mission(ctx) {
  const res = await api('/api/orchestration/missions', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      sessionId: ctx.sessionId,
      objective: 'Validar con evidencia pública si el Lab de Avril tiene demanda',
      successCriteria: ['Al menos una fuente real recuperada y citada'],
      authorizations: ['leer fuentes públicas de solo lectura'],
      restrictions: ['sin contacto', 'sin escrituras externas'],
      authorizedBudgetTokens: 20_000,
    }),
  });
  assert.equal(res.status, 200, `misión: ${JSON.stringify(res.body)}`);
  return res.body.mission._id ?? res.body.mission.id;
}

async function assign(ctx, harnessType, activity, input, missionId) {
  const res = await api('/api/orchestration/harness/activities', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: ctx.sessionId,
      harnessType,
      activity,
      ...(missionId ? { missionId } : {}),
      input,
    }),
  });
  assert.equal(res.status, 201, `assign ${activity}: ${JSON.stringify(res.body)}`);
  return res.body.activityId;
}

async function getActivity(ctx, activityId) {
  const res = await api(
    `/api/orchestration/harness/activities?activityId=${encodeURIComponent(activityId)}&sessionId=${encodeURIComponent(ctx.sessionId)}`,
    ctx.cookie,
  );
  if (res.status !== 200) return null;
  return res.body.activity ?? null;
}

async function waitTerminal(ctx, activityId, timeoutMs = 120_000) {
  const started = Date.now();
  for (;;) {
    const row = await getActivity(ctx, activityId);
    if (row && ['completed', 'failed', 'blocked', 'cancelled'].includes(row.status)) return row;
    if (Date.now() - started > timeoutMs) return row;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
}

function planInput() {
  return {
    plan: {
      profile: 'general',
      objective: 'Validar si existe evidencia pública de demanda del Lab',
      decision: 'Piloto de validación o no',
      questions: ['¿La fuente pública sostiene una propuesta de valor?'],
      criteria: ['Fuente recuperada y citable'],
      constraints: ['Solo lectura'],
      unknowns: ['Demanda observada'],
      searchQueries: ['avril lab agentes alojados'],
    },
  };
}

function generalChecks() {
  return {
    alternatives: { assessment: 'Sin datos suficientes', claimIds: [], status: 'unknown' },
    failure_modes: { assessment: 'Sin datos suficientes', claimIds: [], status: 'unknown' },
    migration: { assessment: 'Sin datos suficientes', claimIds: [], status: 'unknown' },
    evidence_gaps: { assessment: 'Falta demanda observada', claimIds: [], status: 'unknown' },
  };
}

async function main() {
  const a = await workspace('A');
  await activate(a, 'research');
  pass('Workspace y sesión con Research activo', a.sessionId);

  const missionId = await mission(a);
  pass('Misión autorizada', missionId);

  const planActivityId = await assign(a, 'research', 'research_plan', planInput(), missionId);
  const plan = await waitTerminal(a, planActivityId);
  assert.equal(plan?.status, 'completed', `plan: ${plan?.status} ${plan?.error ?? ''}`);
  assert.equal(plan.result.artifact.stage, 'planned');
  pass('Fase 1 plan completada por el worker', planActivityId);

  // Fuente real: capacidad web-fetch asignada automáticamente al activar el arnés.
  const caps = await api(`/api/orchestration/extensions?sessionId=${encodeURIComponent(a.sessionId)}&agentKey=research`, a.cookie);
  const webFetch = (caps.body.capabilities ?? []).find((row) => row.key === 'web-fetch');
  assert.ok(webFetch, 'web-fetch no asignada al agente research');
  const fetched = await enqueueExtensionInvocation({
    organizationId: a.organizationId,
    sessionId: a.sessionId,
    agentKey: 'research',
    extensionId: webFetch.extensionId,
    toolId: 'fetch_url',
    args: { url: 'https://example.com' },
    actorAddress: a.wallet.address,
    harnessType: 'research',
  });
  const fetchRow = await waitTerminal(a, fetched.activityId);
  assert.equal(fetchRow?.status, 'completed', `fetch: ${fetchRow?.status} ${fetchRow?.error ?? ''}`);
  const sourceText = String(fetchRow.result.text ?? '');
  const anchor = sourceText.indexOf('Example Domain');
  assert.ok(anchor >= 0, 'la fuente no contiene el texto esperado');
  const excerpt = sourceText.slice(anchor, anchor + 60);
  pass('Fuente real recuperada por web-fetch', `${fetched.activityId} · ${sourceText.length} chars`);

  const evidenceActivityId = await assign(
    a,
    'research',
    'research_evidence',
    {
      evidence: {
        previousActivityId: planActivityId,
        sources: [
          {
            sourceRef: fetched.activityId,
            excerpt,
            sourceType: 'official_documentation',
            classification: 'primary',
            limitations: ['Página de ejemplo de IANA'],
            lineage: 'example.com',
          },
        ],
        claims: [
          {
            statement: excerpt,
            type: 'inference',
            sourceIds: ['SRC-1'],
            confidence: 'low',
            limitations: ['Solo ejemplo'],
          },
        ],
        contradictions: [],
        gaps: ['Sin datos de demanda'],
      },
    },
    missionId,
  );
  const evidence = await waitTerminal(a, evidenceActivityId);
  assert.equal(evidence?.status, 'completed', `evidencia: ${evidence?.status} ${evidence?.error ?? ''}`);
  assert.equal(evidence.result.artifact.stage, 'evidenced');
  assert.equal(evidence.result.artifact.evidenceMode, 'retrieved');
  assert.equal(evidence.result.artifact.state.evidence.sources[0].origin, 'retrieved');
  pass('Fase 2 evidencia con origen retrieved', evidenceActivityId);

  const analysisActivityId = await assign(
    a,
    'research',
    'research_analysis',
    {
      analysis: {
        previousActivityId: evidenceActivityId,
        options: [
          {
            label: 'Piloto acotado',
            claimIds: ['CLM-1'],
            tradeoffs: ['Tiempo'],
            risks: ['Demanda no confirmada'],
            migration: 'Detener si no hay evidencia',
            criteria: ['Costo acotado'],
          },
          {
            label: 'Esperar',
            claimIds: ['CLM-1'],
            tradeoffs: ['Costo de oportunidad'],
            risks: ['Perder señal'],
            migration: 'Revisar después',
            criteria: ['Sin capital en riesgo'],
          },
        ],
        domainChecks: generalChecks(),
        unknowns: ['Demanda real'],
      },
    },
    missionId,
  );
  const analysis = await waitTerminal(a, analysisActivityId);
  assert.equal(analysis?.status, 'completed', `análisis: ${analysis?.status} ${analysis?.error ?? ''}`);
  assert.equal(analysis.result.artifact.stage, 'analyzed');
  pass('Fase 3 análisis completada', analysisActivityId);

  const reviewActivityId = await assign(
    a,
    'research',
    'research_review',
    {
      review: {
        previousActivityId: analysisActivityId,
        findings: [
          {
            optionId: 'OPT-1',
            challenge: 'La fuente no demuestra demanda',
            claimIds: ['CLM-1'],
            severity: 'high',
            status: 'open',
            response: 'Buscar fuentes de demanda',
          },
          {
            optionId: 'OPT-2',
            challenge: 'Puede perder señal temprana',
            claimIds: [],
            severity: 'medium',
            status: 'open',
            response: 'Reevaluar',
          },
        ],
        limitations: ['Sin revisor humano'],
      },
    },
    missionId,
  );
  const review = await waitTerminal(a, reviewActivityId);
  assert.equal(review?.status, 'completed', `revisión: ${review?.status} ${review?.error ?? ''}`);
  assert.equal(review.result.artifact.stage, 'reviewed');
  pass('Fase 4 revisión adversarial completada', reviewActivityId);

  const recoActivityId = await assign(
    a,
    'research',
    'research_recommendation',
    {
      recommendation: {
        previousActivityId: reviewActivityId,
        decision: 'insufficient_evidence',
        optionId: null,
        claimIds: [],
        rationale: 'Solo hay evidencia documental, no de demanda',
        whyNot: 'No se puede comparar economía real',
        conditions: ['Recuperar evidencia de demanda'],
        nextExperiment: 'Buscar fuentes públicas de adopción',
        unknowns: ['margen real'],
      },
    },
    missionId,
  );
  const reco = await waitTerminal(a, recoActivityId);
  assert.equal(reco?.status, 'completed', `recomendación: ${reco?.status} ${reco?.error ?? ''}`);
  assert.equal(reco.result.artifact.stage, 'awaiting_human_review');
  assert.equal(reco.result.summary.requiresHumanReview, true);
  assert.equal(reco.result.summary.executionAuthorized, false);
  pass('Fase 5 recomendación pendiente de revisión humana', recoActivityId);

  // Regresión: un arnés existente sigue ejecutando en el worker.
  await activate(a, 'support');
  const incidentActivityId = await assign(a, 'support', 'incident_triage', { lookbackHours: 1 }, missionId);
  const incident = await waitTerminal(a, incidentActivityId);
  assert.equal(incident?.status, 'completed', `incident_triage: ${incident?.status} ${incident?.error ?? ''}`);
  pass('Regresión: incident_triage de Soporte completado', incidentActivityId);

  // Aislamiento entre organizaciones.
  const b = await workspace('B');
  await activate(b, 'research');
  const crossRead = await api(
    `/api/orchestration/harness/activities?activityId=${encodeURIComponent(planActivityId)}&sessionId=${encodeURIComponent(b.sessionId)}`,
    b.cookie,
  );
  assert.ok([403, 404].includes(crossRead.status), `lectura cruzada devolvió ${crossRead.status}`);
  pass('Aislamiento HTTP: otra organización no lee la actividad', `HTTP ${crossRead.status}`);

  const bMission = await mission(b);
  const crossEvidence = await assign(
    b,
    'research',
    'research_evidence',
    {
      evidence: {
        previousActivityId: planActivityId,
        sources: [
          {
            sourceRef: fetched.activityId,
            excerpt,
            sourceType: 'official_documentation',
            classification: 'primary',
            limitations: ['ajena'],
            lineage: 'example.com',
          },
        ],
        claims: [],
        contradictions: [],
        gaps: [],
      },
    },
    bMission,
  );
  const blocked = await waitTerminal(b, crossEvidence);
  assert.equal(blocked?.status, 'blocked', `artefacto ajeno: ${blocked?.status} ${blocked?.error ?? ''}`);
  pass('Aislamiento worker: artefacto de otra organización bloqueado', crossEvidence);
}

main()
  .then(() => {
    const failed = results.filter((row) => !row.ok).length;
    console.log(`\n${results.filter((row) => row.ok).length}/${results.length} comprobaciones en verde`);
    process.exit(failed ? 1 : 0);
  })
  .catch((error) => {
    fail('Certificación', error);
    console.log(`\n${results.filter((row) => row.ok).length}/${results.length} comprobaciones en verde`);
    process.exit(1);
  });
