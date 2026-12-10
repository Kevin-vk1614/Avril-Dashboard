import test from 'node:test';
import assert from 'node:assert/strict';
import { genUiToPlainText } from '../src/modules/generativeUi/copyText.ts';

test('C4: el copiado incluye títulos, campos y estados de las tarjetas', () => {
  const text = genUiToPlainText({
    v: 1,
    blocks: [
      {
        id: 'resumen',
        type: 'info_card',
        props: {
          title: 'Allowlist Avril Lab',
          subtitle: 'Piloto de 3 prospectos',
          fields: [
            { label: 'Objetivo', value: '3 prospectos reales', status: 'activo' },
            { label: 'Contacto', value: 'Ninguno' },
          ],
          footer: 'Sin contacto externo',
        },
      },
      {
        id: 'equipo',
        type: 'team_picker',
        props: {
          title: 'Activar Prospección',
          subtitle: 'Necesaria para investigar',
          options: [{ key: 'prospecting', name: 'Prospección', reason: 'Descubrimiento público', recommended: true }],
        },
      },
    ],
  });
  assert.match(text, /Allowlist Avril Lab/);
  assert.match(text, /3 prospectos reales/);
  assert.match(text, /activo/);
  assert.match(text, /Prospección/);
  assert.match(text, /recomendado/);
  assert.match(text, /Sin contacto externo/);
});

test('C4: la aprobación copia resumen y tool, sin IDs internos', () => {
  const text = genUiToPlainText({
    v: 1,
    blocks: [
      {
        id: 'approval',
        type: 'approval',
        props: {
          proposalId: 'nx_internal_secret',
          tool: 'propose_mission',
          title: 'Crear misión y autorizar presupuesto',
          summary: 'Crear misión «Piloto» y autorizar 120.000 tokens.',
          expiresAt: 9999999999999,
        },
      },
    ],
  });
  assert.match(text, /Crear misión y autorizar presupuesto/);
  assert.match(text, /120\.000 tokens/);
  assert.match(text, /propose_mission/);
  assert.doesNotMatch(text, /nx_internal_secret/);
  assert.doesNotMatch(text, /9999999999999/);
});

test('C4: un documento vacío no inventa texto', () => {
  assert.equal(genUiToPlainText(null), '');
  assert.equal(genUiToPlainText({ v: 1, blocks: [] }), '');
});
