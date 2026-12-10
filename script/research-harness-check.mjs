/**
 * R2 — Research: resolver de fuentes y cadena de cinco fases.
 *
 * Ejercita el adaptador real del worker contra el harness vendorizado con un
 * cliente Convex simulado. No hace red ni inferencia: comprueba las puertas
 * de alcance, estado, origen y extracto, y el encadenado de artefactos.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVITY_ADAPTERS } from './harness-activity-adapters.mjs';
import { readFileSync } from 'node:fs';
import { BUILT_IN_RESEARCH_PROFILES, normalizeProfileDraft } from '../convex/lib/researchProfiles.ts';

const SCOPE = { organizationId: 'org_r2', sessionId: 'sess_r2', missionId: 'mission_r2' };
const SOURCE_TEXT =
  'La plataforma documenta agentes alojados con supervisión humana. ' +
  'El operador conserva la propiedad y la responsabilidad de las acciones.';

function makeHost() {
  const rows = new Map();
  const profiles = new Map();
  const host = {
    rows,
    profiles,
    ctx(activityId) {
      return {
        ...SCOPE,
        activityId,
        tenantId: 'tenant_r2',
        serverSecret: 'server_secret_r2',
        log: () => {},
        signal: undefined,
        convex: {
          query: async (fn, args) => {
            if (fn === 'getHarnessActivity') return rows.get(args.activityId) ?? null;
            if (fn === 'getResearchProfileServer') return profiles.get(args.profileId) ?? null;
            return null;
          },
        },
        anyApi: {
          serverOrchestration: { getHarnessActivity: 'getHarnessActivity' },
          researchProfiles: { getResearchProfileServer: 'getResearchProfileServer' },
        },
      };
    },
    async run(key, activityId, input) {
      const out = await ACTIVITY_ADAPTERS[key](input, host.ctx(activityId));
      rows.set(activityId, {
        ...SCOPE,
        activityId,
        activity: key,
        harnessType: 'research',
        status: 'completed',
        result: out,
        createdAt: '2026-12-08T10:00:00.000Z',
        updatedAt: '2026-12-08T10:00:01.000Z',
        finishedAt: '2026-12-08T10:00:01.000Z',
      });
      return out;
    },
    source(activityId, overrides = {}) {
      rows.set(activityId, {
        ...SCOPE,
        activityId,
        activity: 'extension_invoke',
        harnessType: 'support',
        status: 'completed',
        result: {
          summary: {
            extensionKey: 'web-fetch',
            toolId: 'fetch_url',
            finalUrl: 'https://docs.example.com/agents',
            status: 200,
          },
          items: [{ title: 'Agent docs', url: 'https://docs.example.com/agents' }],
          text: SOURCE_TEXT,
        },
        createdAt: '2026-12-08T09:59:00.000Z',
        updatedAt: '2026-12-08T09:59:01.000Z',
        finishedAt: '2026-12-08T09:59:01.000Z',
        ...overrides,
      });
    },
  };
  return host;
}

function profile(profileId, overrides = {}) {
  return {
    organizationId: SCOPE.organizationId,
    profileId,
    version: 2,
    label: 'Growth research',
    checks: [{ key: 'qualified_demand', description: 'Assess demonstrated demand.' }],
    questions: ['Which segments show credible demand?'],
    preferredSources: [],
    criteria: ['Evidence of qualified interest'],
    restrictions: ['No outreach'],
    deliverables: ['Evidence-linked comparison'],
    createdBy: '0x0000000000000000000000000000000000000001',
    createdAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
  };
}

const PLAN = {
  profile: 'general',
  objective: 'Validar si existe demanda pública del Lab',
  decision: 'Piloto de validación o no',
  questions: ['¿Hay evidencia pública de demanda?'],
  criteria: ['Evidencia recuperada y citable'],
  constraints: ['Solo lectura'],
  unknowns: [],
  searchQueries: ['avril lab agentes alojados'],
};

function evidenceInput(previousActivityId, overrides = {}) {
  return {
    previousActivityId,
    sources: [
      {
        sourceRef: 'act_fetch',
        excerpt: 'La plataforma documenta agentes alojados con supervisión humana.',
        sourceType: 'official_documentation',
        classification: 'primary',
        limitations: ['Documentación del proveedor'],
        lineage: 'docs.example.com',
      },
    ],
    claims: [
      {
        statement: 'La plataforma documenta agentes alojados con supervisión humana.',
        type: 'inference',
        sourceIds: ['SRC-1'],
        confidence: 'low',
        limitations: ['Solo documentación'],
      },
    ],
    contradictions: [],
    gaps: ['Sin datos de demanda'],
    ...overrides,
  };
}

function analysisInput(previousActivityId) {
  return {
    previousActivityId,
    options: [
      {
        label: 'Piloto acotado',
        claimIds: ['CLM-1'],
        tradeoffs: ['Tiempo de validación'],
        risks: ['Demanda no confirmada'],
        migration: 'Detener si no hay evidencia',
        criteria: ['Costo acotado'],
      },
      {
        label: 'Esperar',
        claimIds: ['CLM-1'],
        tradeoffs: ['Costo de oportunidad'],
        risks: ['Perder señal temprana'],
        migration: 'Revisar con más evidencia',
        criteria: ['Sin capital en riesgo'],
      },
    ],
    domainChecks: {
      alternatives: { assessment: 'Sin datos suficientes', claimIds: [], status: 'unknown' },
      failure_modes: { assessment: 'Sin datos suficientes', claimIds: [], status: 'unknown' },
      migration: { assessment: 'Sin datos suficientes', claimIds: [], status: 'unknown' },
      evidence_gaps: { assessment: 'Falta demanda observada', claimIds: [], status: 'unknown' },
    },
    unknowns: ['Demanda real'],
  };
}

function reviewInput(previousActivityId) {
  return {
    previousActivityId,
    findings: [
      {
        optionId: 'OPT-1',
        challenge: 'No hay evidencia de demanda',
        claimIds: ['CLM-1'],
        severity: 'high',
        status: 'open',
        response: 'Buscar fuentes reales',
      },
      {
        optionId: 'OPT-2',
        challenge: 'Puede perder una señal temprana',
        claimIds: [],
        severity: 'medium',
        status: 'open',
        response: 'Reevaluar más adelante',
      },
    ],
    limitations: ['Sin revisor humano independiente'],
  };
}

function recommendationInput(previousActivityId) {
  return {
    previousActivityId,
    decision: 'insufficient_evidence',
    optionId: null,
    claimIds: [],
    rationale: 'Solo hay evidencia documental, no de demanda',
    whyNot: 'No se puede comparar economía real',
    conditions: ['Recuperar evidencia de demanda'],
    nextExperiment: 'Buscar fuentes públicas de adopción',
    unknowns: ['margen real'],
  };
}

test('cadena completa: plan → evidencia → análisis → revisión → recomendación', async () => {
  const host = makeHost();
  host.source('act_fetch');

  const plan = await host.run('research_plan', 'act_plan', PLAN);
  assert.equal(plan.summary.stage, 'planned');
  assert.equal(plan.summary.profile, 'general');
  assert.equal(plan.summary.executionAuthorized, false);
  assert.equal(plan.artifact.parent, null);
  assert.ok(plan.artifact.digest);

  const evidence = await host.run('research_evidence', 'act_evidence', evidenceInput('act_plan'));
  assert.equal(evidence.summary.stage, 'evidenced');
  assert.equal(evidence.summary.sources, 1);
  assert.equal(evidence.summary.evidenceMode, 'retrieved');
  assert.equal(evidence.artifact.state.evidence.sources[0].origin, 'retrieved');
  assert.equal(evidence.artifact.state.evidence.sources[0].url, 'https://docs.example.com/agents');
  assert.equal(evidence.artifact.parent.activityId, 'act_plan');

  const analysis = await host.run('research_analysis', 'act_analysis', analysisInput('act_evidence'));
  assert.equal(analysis.summary.stage, 'analyzed');

  const review = await host.run('research_review', 'act_review', reviewInput('act_analysis'));
  assert.equal(review.summary.stage, 'reviewed');

  const recommendation = await host.run(
    'research_recommendation',
    'act_reco',
    recommendationInput('act_review')
  );
  assert.equal(recommendation.summary.stage, 'awaiting_human_review');
  assert.equal(recommendation.summary.requiresHumanReview, true);
  assert.equal(recommendation.summary.executionAuthorized, false);
  assert.equal(recommendation.artifact.state.recommendation.requiresHumanReview, true);
});

test('el resolver rechaza fuentes ajenas, incompletas o que no son documentos', async () => {
  const cases = [
    ['otra misión', { missionId: 'mission_other' }],
    ['otra sesión', { sessionId: 'sess_other' }],
    ['otra organización', { organizationId: 'org_other' }],
    ['no completada', { status: 'running' }],
  ];
  for (const [label, overrides] of cases) {
    const host = makeHost();
    host.source('act_fetch', overrides);
    const plan = await host.run('research_plan', 'act_plan', PLAN);
    assert.equal(plan.summary.stage, 'planned');
    await assert.rejects(
      () => host.run('research_evidence', 'act_ev', evidenceInput('act_plan')),
      /previous activity has wrong ID|source retrieval was not completed|resolved source/,
      label
    );
  }

  // Snippet de búsqueda: sin finalUrl/requestedUrl no es evidencia primaria.
  const host = makeHost();
  host.source('act_fetch', {
    result: { summary: { toolId: 'search' }, items: [], text: SOURCE_TEXT },
  });
  await host.run('research_plan', 'act_plan', PLAN);
  await assert.rejects(
    () => host.run('research_evidence', 'act_ev', evidenceInput('act_plan')),
    /resolved source|source retrieval/
  );
});

test('una lectura de la sesión sin misión es fuente válida; otra misión no', async () => {
  const host = makeHost();
  host.source('act_fetch', { missionId: undefined });
  await host.run('research_plan', 'act_plan', PLAN);
  const evidence = await host.run('research_evidence', 'act_ev', evidenceInput('act_plan'));
  assert.equal(evidence.summary.stage, 'evidenced');
  assert.equal(evidence.artifact.state.evidence.sources[0].sourceRef, 'act_fetch');
});

test('el extracto debe existir literalmente en la fuente recuperada', async () => {
  const host = makeHost();
  host.source('act_fetch');
  await host.run('research_plan', 'act_plan', PLAN);
  const input = evidenceInput('act_plan');
  input.sources[0].excerpt = 'Una frase que la fuente no contiene';
  await assert.rejects(() => host.run('research_evidence', 'act_ev', input), /excerpt not present/);
});

test('cada fase exige el artefacto de la anterior y no reintenta sola', async () => {
  const host = makeHost();
  host.source('act_fetch');
  await host.run('research_plan', 'act_plan', PLAN);

  // Evidencia apuntando a una actividad de otra etapa.
  await assert.rejects(
    () => host.run('research_evidence', 'act_ev', evidenceInput('act_missing')),
    /previous activity has wrong ID|previous artifact/
  );

  const evidence = await host.run('research_evidence', 'act_evidence', evidenceInput('act_plan'));
  assert.equal(evidence.summary.stage, 'evidenced');

  // Análisis con el id del plan en vez de la evidencia.
  await assert.rejects(
    () => host.run('research_analysis', 'act_an', analysisInput('act_plan')),
    /previous activity has wrong ID|previous artifact/
  );
});

test('el recomendador no autoriza ejecución y bloquea un piloto con hallazgos abiertos', async () => {
  const host = makeHost();
  host.source('act_fetch');
  await host.run('research_plan', 'act_plan', PLAN);
  await host.run('research_evidence', 'act_evidence', evidenceInput('act_plan'));
  await host.run('research_analysis', 'act_analysis', analysisInput('act_evidence'));
  await host.run('research_review', 'act_review', reviewInput('act_analysis'));

  const pilot = {
    ...recommendationInput('act_review'),
    decision: 'conditional_pilot',
    optionId: 'OPT-1',
    claimIds: ['CLM-1'],
  };
  await assert.rejects(
    () => host.run('research_recommendation', 'act_reco', pilot),
    /unresolved high\/critical review finding|pilot requires|domain checks|unresolved contradictory/
  );
});


test('borrador de perfil custom: límites, claves reservadas y duplicados', () => {
  const draft = normalizeProfileDraft(profile('growth-research'));
  assert.equal(draft.profileId, 'growth-research');
  assert.equal(draft.checks[0].key, 'qualified_demand');

  assert.throws(() => normalizeProfileDraft({ ...profile('x'), checks: [] }), /mínimo 1 check/);
  assert.throws(
    () => normalizeProfileDraft({ ...profile('x'), checks: [{ key: 'alternatives', description: 'x' }] }),
    /reservada/
  );
  assert.throws(
    () => normalizeProfileDraft({ ...profile('x'), checks: [{ key: 'Bad-Key', description: 'x' }] }),
    /minúsculas/
  );
  assert.throws(
    () =>
      normalizeProfileDraft({
        ...profile('x'),
        checks: [
          { key: 'one', description: 'a' },
          { key: 'one', description: 'b' },
        ],
      }),
    /duplicadas/
  );
  assert.throws(() => normalizeProfileDraft({ ...profile('x'), questions: [] }), /mínimo 1/);
  assert.throws(() => normalizeProfileDraft({ ...profile('x'), criteria: [] }), /mínimo 1/);
  assert.throws(() => normalizeProfileDraft({ ...profile('x'), deliverables: [] }), /mínimo 1/);
  assert.throws(
    () => normalizeProfileDraft({ ...profile('x'), questions: ['a'.repeat(501)] }),
    /máximo 500/
  );
});

test('perfil custom: el servidor resuelve la configuración y bloquea si falta o es ajena', async () => {
  const host = makeHost();
  host.profiles.set('growth-research', profile('growth-research'));
  const plan = await host.run('research_plan', 'act_plan_custom', {
    ...PLAN,
    profile: 'custom',
    profileId: 'growth-research',
  });
  assert.equal(plan.summary.stage, 'planned');
  assert.equal(plan.summary.profile, 'custom');
  const snapshot = plan.artifact.state.plan.customProfile;
  assert.equal(snapshot.profileId, 'growth-research');
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.checks[0].key, 'qualified_demand');
  // El snapshot añade los checks base de custom y las preguntas del perfil.
  assert.deepEqual(
    plan.artifact.state.plan.questions.slice(0, 1),
    ['Which segments show credible demand?']
  );
  assert.deepEqual(plan.artifact.state.plan.constraints.slice(0, 1), ['No outreach']);

  // Sin profileId: bloqueado.
  await assert.rejects(
    () => host.run('research_plan', 'act_plan_no_id', { ...PLAN, profile: 'custom' }),
    /perfil custom requiere profileId/
  );
  // Perfil inexistente: bloqueado.
  await assert.rejects(
    () => host.run('research_plan', 'act_plan_missing', { ...PLAN, profile: 'custom', profileId: 'nope' }),
    /perfil custom no autorizado o inexistente/
  );
  // Perfil de otra organización: el resolver lo rechaza.
  host.profiles.set('foreign', profile('foreign', { organizationId: 'org_other' }));
  await assert.rejects(
    () => host.run('research_plan', 'act_plan_foreign', { ...PLAN, profile: 'custom', profileId: 'foreign' }),
    /perfil custom no autorizado o inexistente/
  );
});


test('los perfiles integrados coinciden con el manifest vendorizado', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../harness/research/manifest.json', import.meta.url), 'utf8')
  );
  assert.deepEqual(
    BUILT_IN_RESEARCH_PROFILES.map((profile) => profile.key),
    Object.keys(manifest.profiles)
  );
  assert.deepEqual(
    manifest.activities.map((activity) => activity.activity),
    ['research_plan', 'research_evidence', 'research_analysis', 'research_review', 'research_recommendation']
  );
  assert.equal(manifest.activities.every((activity) => activity.requiresMission), true);
});
