import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSearchArgs,
  buildSearchQuery,
  canonicalProfileUrl,
  computeInferenceReservation,
  isPersonProfileUrl,
  parseSearchResults,
  validateCandidate,
} from './harness-prospects-adapter.mjs';

const EXA_TEXT = `
Title: Jane Doe
URL: https://janedoe.dev/
Published: 2026-01-01
Author: N/A
Highlights:
Jane Doe is an AI builder and founder of AgentLab. She builds agents with MCP and writes about AI infrastructure.

---

Title: Acme Corp
URL: https://acme.example/
Published: N/A
Author: N/A
Highlights:
Acme Corp sells observability software to enterprises.
`;

test('parseSearchResults: extrae bloques Title/URL de Exa y deduplica', () => {
  const rows = parseSearchResults({ text: EXA_TEXT, citations: ['https://janedoe.dev/'] });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].canonicalUrl, 'https://janedoe.dev/');
  assert.match(rows[0].text, /AI builder/);
  assert.equal(rows[1].canonicalUrl, 'https://acme.example/');
});

test('parseSearchResults: acepta la forma estructurada de You.com', () => {
  const rows = parseSearchResults({
    structured: {
      results: {
        web: [
          { title: 'Jane', url: 'https://janedoe.dev/about', description: 'AI builder' },
          { title: 'Jane duplicate', url: 'https://janedoe.dev/about', description: 'same url' },
        ],
      },
    },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Jane');
});

test('isPersonProfileUrl: descarta repos y páginas de empresa', () => {
  assert.equal(isPersonProfileUrl('https://github.com/janedoe', 'person'), true);
  assert.equal(isPersonProfileUrl('https://github.com/janedoe/agent-repo', 'person'), false);
  assert.equal(isPersonProfileUrl('https://github.com/orgs/acme', 'person'), false);
  assert.equal(isPersonProfileUrl('https://www.linkedin.com/in/janedoe', 'person'), true);
  assert.equal(isPersonProfileUrl('https://www.linkedin.com/company/acme', 'person'), false);
  assert.equal(isPersonProfileUrl('https://acme.com/', 'person'), true);
  assert.equal(isPersonProfileUrl('https://acme.com/', 'organization'), true);
});

test('canonicalProfileUrl: normaliza host/path y rechaza hosts privados', () => {
  assert.equal(canonicalProfileUrl('https://JaneDoe.dev/about/?x=1#bio'), 'https://janedoe.dev/about?x=1');
  assert.equal(canonicalProfileUrl('http://localhost:3000/private'), null);
});

test('buildSearchArgs: adapta Exa y You.com sin acoplar la actividad', () => {
  const input = { objective: 'Encontrar AI builders', icp: 'fundadores técnicos', entityType: 'person' };
  const exa = buildSearchArgs({ searchTool: 'web_search_exa' }, input, 'query', 10);
  assert.equal(exa.numResults, 10);
  assert.ok(exa.objective.includes('AI builders'));
  const you = buildSearchArgs({ searchTool: 'you-search' }, input, 'query', 10);
  assert.equal(you.count, 10);
  assert.equal(you.query, 'query');
  assert.match(buildSearchQuery(input), /personas individuales/);
});

test('validateCandidate: exige evidencia textual y URL de la fuente', () => {
  const collection = {
    fields: [
      { key: 'name', type: 'text', required: true },
      { key: 'profile_url', type: 'url', required: true },
      { key: 'evidence', type: 'text', required: true },
      { key: 'status', type: 'select', required: true, options: [{ key: 'nuevo', label: 'nuevo' }] },
      { key: 'contacted', type: 'boolean', required: false },
    ],
  };
  const candidatesByUrl = new Map([
    [
      'https://janedoe.dev/',
      {
        canonicalUrl: 'https://janedoe.dev/',
        text: 'Jane Doe is an AI builder and founder of AgentLab.',
      },
    ],
  ]);
  const valid = validateCandidate({
    collection,
    candidatesByUrl,
    fetchedText: '',
    raw: {
      sourceUrl: 'https://janedoe.dev/',
      evidence: 'Jane Doe is an AI builder and founder of AgentLab.',
      entityType: 'person',
      values: { name: 'Jane Doe', status: 'nuevo' },
    },
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.values.profile_url, 'https://janedoe.dev/');
  assert.equal(valid.values.contacted, false);

  const noEvidence = validateCandidate({
    collection,
    candidatesByUrl,
    fetchedText: '',
    raw: {
      sourceUrl: 'https://janedoe.dev/',
      evidence: 'Esta frase no existe en la fuente.',
      entityType: 'person',
      values: { name: 'Jane Doe', status: 'nuevo' },
    },
  });
  assert.equal(noEvidence.ok, false);
  assert.match(noEvidence.reason, /evidence_not_found/);

  const repo = validateCandidate({
    collection,
    candidatesByUrl: new Map([
      ['https://github.com/janedoe/repo', { canonicalUrl: 'https://github.com/janedoe/repo', text: 'Jane Doe is an AI builder and founder of AgentLab.' }],
    ]),
    fetchedText: '',
    raw: {
      sourceUrl: 'https://github.com/janedoe/repo',
      evidence: 'Jane Doe is an AI builder and founder of AgentLab.',
      entityType: 'person',
      values: { name: 'Jane Doe', status: 'nuevo' },
    },
  });
  assert.equal(repo.ok, false);
  assert.match(repo.reason, /not_a_person_profile/);
});


test('reserva de inferencia: cubre prompt + salida máxima y bloquea el caso 9.802/10.000', () => {
  const reservation = computeInferenceReservation(12_000, 6_000);
  assert.ok(reservation >= 4_000 + 6_000 + 1_000);
  // El caso real de O2 tenía 9.802 disponibles; la reserva conservadora no cabe.
  assert.equal(reservation <= 9_802, false);
  assert.ok(computeInferenceReservation(3_000, 1_000) < reservation);
});
