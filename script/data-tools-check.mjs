import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DATA_TEMPLATES,
  FIELD_TYPE_LABELS,
  TEMPLATE_BUNDLES,
  defaultDisplayField,
  isDataFieldType,
  slugifyDataKey,
} from '../convex/lib/dataTypes.ts';
import {
  getAgentTool,
  isDirectWrite,
  isToolAllowedForAgent,
  toolsForAgent,
} from '../src/modules/agents/toolCatalog.ts';
import { describeToolProposal, parseToolCall } from '../src/modules/agents/toolProtocol.ts';

test('data: los tipos de campo son estables', () => {
  assert.equal(isDataFieldType('email'), true);
  assert.equal(isDataFieldType('rich_text'), false);
  assert.ok(FIELD_TYPE_LABELS.currency.length > 0);
});

test('data: slugify produce keys válidas', () => {
  assert.equal(slugifyDataKey('Proveedores 2026'), 'proveedores_2026');
  assert.equal(slugifyDataKey('Áreas / ventas'), 'areas_ventas');
  assert.match(slugifyDataKey('---'), /^[a-z]/);
});

test('data: las plantillas CRM y waitlist son coherentes', () => {
  assert.deepEqual(TEMPLATE_BUNDLES.crm, ['companies', 'contacts', 'deals', 'interactions']);
  for (const key of TEMPLATE_BUNDLES.all) {
    const template = DATA_TEMPLATES[key];
    assert.ok(template, `falta ${key}`);
    assert.ok(template.fields.length > 0);
    assert.ok(template.fields.filter((field) => field.indexed).length <= 8);
    assert.ok(template.fields.some((field) => field.key === defaultDisplayField(template.fields)));
    for (const field of template.fields) {
      assert.ok(isDataFieldType(field.type), `${key}.${field.key}`);
      assert.ok(field.label.length > 0);
    }
    for (const field of template.fields.filter((entry) => entry.type === 'relation')) {
      assert.ok(field.relation?.targetKey, `relación sin target: ${key}.${field.key}`);
      assert.ok(TEMPLATE_BUNDLES.crm.includes(field.relation.targetKey), `target no incluido en CRM: ${field.relation.targetKey}`);
    }
  }
});

test('data: tools visibles para orquestador y arneses', () => {
  const orchestrator = toolsForAgent(null);
  for (const tool of [
    'data_list_collections',
    'data_get_collection',
    'data_query_records',
    'data_aggregate',
    'data_upsert_record',
    'data_update_record',
    'data_create_collection',
    'data_measure_objective',
  ]) {
    assert.ok(orchestrator.some((entry) => entry.name === tool), `orquestador sin ${tool}`);
  }
  const prospecting = toolsForAgent('prospecting');
  assert.ok(prospecting.some((entry) => entry.name === 'data_query_records'));
  assert.ok(prospecting.some((entry) => entry.name === 'data_upsert_record'));
  assert.ok(prospecting.some((entry) => entry.name === 'data_create_collection'));
  assert.equal(prospecting.some((entry) => entry.name === 'data_measure_objective'), false);
  assert.equal(isToolAllowedForAgent('data_query_records', 'marketing'), true);
});

test('data: escrituras directas y propuesta estructural', () => {
  assert.equal(isDirectWrite('data_upsert_record'), true);
  assert.equal(isDirectWrite('data_update_record'), true);
  assert.equal(isDirectWrite('data_create_collection'), false);
  assert.equal(getAgentTool('data_create_collection')?.kind, 'write');
  assert.match(
    describeToolProposal({
      tool: 'data_create_collection',
      args: { key: 'suppliers', name: 'Proveedores', fields: [{ key: 'name' }], rationale: 'Compras' },
    }),
    /suppliers/,
  );
});

test('data: parseo de tool y args obligatorios', () => {
  const invalid = parseToolCall('```tool\n{"tool":"data_query_records","arguments":{}}\n```');
  assert.equal(invalid.kind, 'invalid');
  const valid = parseToolCall(
    '```tool\n{"tool":"data_query_records","arguments":{"collection":"contacts","filters":[{"field":"stage","op":"eq","value":"qualified"}],"limit":10}}\n```',
  );
  assert.equal(valid.kind, 'call');
  if (valid.kind === 'call') {
    assert.equal(valid.call.tool, 'data_query_records');
    assert.equal(valid.call.args.collection, 'contacts');
  }
});
