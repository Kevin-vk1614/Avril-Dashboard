/**
 * Generative UI (v1) · pruebas puras del contrato.
 *
 * No llaman al modelo ni a la red: validan que el fence se extrae, que los
 * bloques inválidos se descartan, que el modelo NO puede emitir aprobaciones y
 * que el servidor las inyecta solo con un proposalId real.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GENUI_MAX_BLOCKS,
  GENUI_MAX_BYTES,
  genUiByteLength,
  parseGenUiDocument,
} from '../src/modules/generativeUi/schema.ts';
import { extractGenUi, hasGenUiFence, stripGenUiBlocks } from '../src/modules/generativeUi/protocol.ts';
import { buildTurnGenUi, canDecideProposals } from '../src/modules/generativeUi/turn.ts';
import { buildGenerativeUiInstructions } from '../src/modules/generativeUi/prompt.ts';

function wrap(doc) {
  return `Antes del bloque.\n\n\`\`\`ui\n${JSON.stringify(doc)}\n\`\`\`\n\nDespués del bloque.`;
}

const validDocument = {
  v: 1,
  blocks: [
    {
      id: 'resumen',
      type: 'metric_grid',
      props: {
        title: 'Waitlist',
        items: [{ label: 'Altas', value: 62, delta: '+18', tone: 'success' }],
      },
    },
    {
      id: 'canales',
      type: 'table',
      props: {
        columns: [
          { key: 'canal', label: 'Canal' },
          { key: 'altas', label: 'Altas', align: 'right', format: 'number' },
        ],
        rows: [{ canal: 'LinkedIn', altas: 24 }],
      },
    },
    {
      id: 'plan',
      type: 'steps',
      props: { items: [{ label: 'Auditar la landing', status: 'active' }] },
    },
    {
      id: 'progreso',
      type: 'chart',
      props: { kind: 'progress', value: 62, label: 'Objetivo' },
    },
    {
      id: 'ficha',
      type: 'info_card',
      props: { title: 'Avril', fields: [{ label: 'Mercado', value: 'México' }] },
    },
  ],
};

test('extrae un documento válido y separa texto de componentes', () => {
  const text = wrap(validDocument);
  assert.equal(hasGenUiFence(text), true);
  const { blocks, rejected } = extractGenUi(text);
  assert.equal(rejected, 0);
  assert.equal(blocks.length, 5);
  assert.equal(blocks[0].type, 'metric_grid');

  const visible = stripGenUiBlocks(text);
  assert.equal(visible.includes('```ui'), false);
  assert.equal(visible.includes('"blocks"'), false);
  assert.ok(visible.includes('Antes del bloque.'));
  assert.ok(visible.includes('Después del bloque.'));
});

test('team_picker valida claves de Team y no ejecuta nada por sí solo', () => {
  const text = wrap({
    v: 1,
    blocks: [
      {
        id: 'equipo',
        type: 'team_picker',
        props: {
          title: 'Equipo recomendado',
          options: [
            { key: 'marketing', name: 'Marketing', recommended: true },
            { key: 'prospecting', name: 'Prospección' },
          ],
        },
      },
    ],
  });
  const { blocks, rejected } = extractGenUi(text);
  assert.equal(rejected, 0);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'team_picker');

  const invalid = wrap({
    v: 1,
    blocks: [{ id: 'equipo', type: 'team_picker', props: { title: 'Equipo', options: [{ key: 'crm', name: 'CRM' }] } }],
  });
  assert.equal(extractGenUi(invalid).blocks.length, 0);
});

test('rechaza tipos fuera del catálogo sin romper el resto', () => {
  const text = wrap({
    v: 1,
    blocks: [
      { id: 'ok', type: 'info_card', props: { title: 'Avril', fields: [{ label: 'País', value: 'MX' }] } },
      { id: 'malo', type: 'html', props: { html: '<script>alert(1)</script>' } },
    ],
  });
  const { blocks, rejected } = extractGenUi(text);
  assert.equal(blocks.length, 1);
  assert.equal(rejected, 1);
  assert.equal(blocks[0].id, 'ok');
});

test('el modelo no puede emitir tarjetas de aprobación', () => {
  const text = wrap({
    v: 1,
    blocks: [
      {
        id: 'approval',
        type: 'approval',
        props: { proposalId: 'prop_inventado', tool: 'assign_activity', title: 'Aprobar', summary: 'x' },
      },
    ],
  });
  const { blocks, rejected } = extractGenUi(text);
  assert.equal(blocks.length, 0);
  assert.equal(rejected, 1);
});

test('descarta ids repetidos y bloques de más', () => {
  const repeated = wrap({
    v: 1,
    blocks: [
      { id: 'same', type: 'info_card', props: { title: 'A', fields: [{ label: 'x', value: '1' }] } },
      { id: 'same', type: 'info_card', props: { title: 'B', fields: [{ label: 'x', value: '2' }] } },
    ],
  });
  assert.equal(extractGenUi(repeated).blocks.length, 1);
  assert.equal(extractGenUi(repeated).rejected, 1);

  const many = wrap({
    v: 1,
    blocks: Array.from({ length: GENUI_MAX_BLOCKS + 2 }, (_, index) => ({
      id: `b${index}`,
      type: 'info_card',
      props: { title: `T${index}`, fields: [{ label: 'x', value: '1' }] },
    })),
  });
  const result = extractGenUi(many);
  assert.equal(result.blocks.length, GENUI_MAX_BLOCKS);
  assert.equal(result.rejected, 2);
});

test('rechaza tablas con columnas desconocidas o mal formadas', () => {
  const text = wrap({
    v: 1,
    blocks: [
      {
        id: 'tabla',
        type: 'table',
        props: {
          columns: [{ key: 'canal', label: 'Canal' }],
          rows: [{ canal: 'LinkedIn', extra: 'no declarada' }],
        },
      },
      {
        id: 'tabla2',
        type: 'table',
        props: { columns: [{ key: 'Canal', label: 'Canal' }], rows: [] },
      },
    ],
  });
  const { blocks, rejected } = extractGenUi(text);
  assert.equal(blocks.length, 0);
  assert.equal(rejected, 2);
});

test('JSON roto o fence sin cierre no deja código crudo', () => {
  const broken = 'Texto.\n\n```ui\n{ esto no es json }\n```\n\nFin.';
  assert.equal(extractGenUi(broken).blocks.length, 0);
  assert.equal(extractGenUi(broken).rejected, 1);
  assert.equal(stripGenUiBlocks(broken), 'Texto.\n\nFin.');

  const unterminated = 'Texto.\n\n```ui\n{"v":1,"blocks":[]}\n';
  const visible = stripGenUiBlocks(unterminated);
  assert.equal(visible.includes('```ui'), false);
  assert.equal(visible.includes('"blocks"'), false);
});

test('tolera ruido y caracteres de control crudos dentro del fence', () => {
  const raw =
    'Texto.\n\n```ui\nnota: {"v":1,"blocks":[{"id":"x","type":"info_card","props":{"title":"A\tB","fields":[{"label":"y","value":"z"}]}}]}\n```\n\nFin.';
  const { blocks, rejected } = extractGenUi(raw);
  assert.equal(rejected, 0);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].props.title, 'A B');
});

test('descarta claves desconocidas (no se convierten en DOM)', () => {
  const text = wrap({
    v: 1,
    blocks: [
      {
        id: 'ok',
        type: 'info_card',
        props: {
          title: 'Avril',
          fields: [{ label: 'País', value: 'MX' }],
          malicious: '<script>alert(1)</script>',
        },
      },
    ],
  });
  const { blocks } = extractGenUi(text);
  assert.equal(blocks.length, 1);
  assert.equal('malicious' in blocks[0].props, false);
});

test('el servidor inyecta la aprobación con el proposalId real, al final', () => {
  const extraction = extractGenUi(wrap(validDocument));
  const { doc, rejected } = buildTurnGenUi({
    blocks: extraction.blocks,
    rejected: extraction.rejected,
    proposal: {
      id: 'prop_real_123',
      tool: 'assign_activity',
      summary: 'Auditar la landing de Avril',
      expiresAt: Date.now() + 600_000,
    },
  });
  assert.ok(doc);
  assert.equal(doc.blocks.length, 6);
  const last = doc.blocks[doc.blocks.length - 1];
  assert.equal(last.type, 'approval');
  assert.equal(last.props.proposalId, 'prop_real_123');
  assert.equal(last.props.destructive, false);
  assert.equal(rejected, 0);
});

test('con 6 bloques del modelo la aprobación se conserva y se recorta uno', () => {
  const blocks = Array.from({ length: GENUI_MAX_BLOCKS }, (_, index) => ({
    id: `m${index}`,
    type: 'info_card',
    props: { title: `T${index}`, fields: [{ label: 'x', value: '1' }] },
  }));
  const { doc, rejected } = buildTurnGenUi({
    blocks,
    proposal: { id: 'prop_x', tool: 'assign_activity', summary: 'Auditar' },
  });
  assert.ok(doc);
  assert.equal(doc.blocks.length, GENUI_MAX_BLOCKS);
  assert.equal(doc.blocks[doc.blocks.length - 1].type, 'approval');
  assert.equal(rejected, 1);
});

test('respeta el tope de 8 KB y no devuelve documentos gigantes', () => {
  const hugeRow = 'x'.repeat(400);
  const { doc } = buildTurnGenUi({
    blocks: [
      {
        id: 'tabla_grande',
        type: 'table',
        props: {
          columns: [{ key: 'a', label: 'A' }],
          rows: Array.from({ length: 50 }, () => ({ a: hugeRow })),
        },
      },
    ],
  });
  assert.ok(doc === null || genUiByteLength(doc) <= GENUI_MAX_BYTES);
  const parsed = doc ? parseGenUiDocument(doc) : { ok: true };
  assert.equal(parsed.ok, true);
});

test('la aprobación exige operator o superior', () => {
  assert.equal(canDecideProposals('viewer'), false);
  assert.equal(canDecideProposals(null), false);
  assert.equal(canDecideProposals(undefined), false);
  assert.equal(canDecideProposals('operator'), true);
  assert.equal(canDecideProposals('admin'), true);
  assert.equal(canDecideProposals('owner'), true);
});

test('el prompt de todos los agentes nativos incluye el protocolo', async () => {
  const { buildAgentSystemPrompt } = await import('../src/modules/agents/buildAgentSystemPrompt.ts');
  const { resolveAgentIdentity } = await import('../src/modules/agents/agentPersonas.ts');
  const { toolsForAgent } = await import('../src/modules/agents/toolCatalog.ts');

  const cases = [
    { agentKey: 'swarm-strategy', role: 'orchestrator', harness: null, orchestrator: true },
    { agentKey: 'marketing', role: 'marketing', harness: 'marketing', orchestrator: false },
    { agentKey: 'helper', role: 'assistant', harness: null, orchestrator: false },
  ];

  for (const entry of cases) {
    const identity = resolveAgentIdentity({
      agentKey: entry.agentKey,
      name: entry.agentKey,
      role: entry.role,
      meta: {},
    });
    const prompt = buildAgentSystemPrompt(identity, {
      tools: toolsForAgent(entry.harness, { authorized: true, orchestrator: entry.orchestrator }),
      sessionId: 'ses_test',
    });
    assert.ok(prompt.includes('Interfaz generativa'), `${entry.agentKey} sin instrucciones generativas`);
    assert.ok(prompt.includes('```ui'), `${entry.agentKey} sin ejemplo de fence`);
    assert.ok(prompt.includes('No emitas bloques `approval`'), `${entry.agentKey} sin regla de aprobación`);
  }
});

test('el prompt enseña el catálogo y prohíbe inventar aprobaciones', () => {
  const instructions = buildGenerativeUiInstructions();
  for (const type of ['info_card', 'metric_grid', 'table', 'chart', 'steps']) {
    assert.ok(instructions.includes(type), `falta ${type} en el prompt`);
  }
  assert.ok(instructions.includes('No emitas bloques `approval`'));
  assert.ok(instructions.includes('proposalId'));
});
