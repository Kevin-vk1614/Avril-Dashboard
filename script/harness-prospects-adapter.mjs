/**
 * O1 — descubrimiento general de prospectos.
 *
 * Una sola actividad:
 *   1. resuelve la capacidad de búsqueda habilitada para el agente (Exa o You.com),
 *   2. busca y lee resultados públicos,
 *   3. pide al LLM una extracción estructurada SOLO con evidencia textual,
 *   4. valida contra el esquema de la colección destino,
 *   5. persiste por la mutación de Avril Data con procedencia y dedup,
 *   6. respeta la misión y su presupuesto.
 *
 * No contacta a nadie, no crea colecciones y no decide ACL/destino.
 */
import { connectMcp } from '../src/lib/mcpClient.ts';
import { callOpenAICompatible, resolveAutoInferenceConfig } from '../src/lib/inference.ts';
import { normalizePublicUrl } from '../src/lib/harnessInput.ts';
import { AdapterBlockedError } from './harness-adapters.mjs';

const MAX_SEARCH_RESULTS = 20;
const MAX_FETCH_URLS = 8;
const MAX_TEXT_PER_CANDIDATE = 600;
const MAX_OBJECTIVE_CHARS = 400;
const DEFAULT_LLM_MAX_TOKENS = 6_000;

function normalizeWhitespace(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeCanonicalUrl(value) {
  try {
    const normalized = normalizePublicUrl(value);
    const url = new URL(normalized);
    url.hash = '';
    const path = url.pathname.replace(/\/+$/, '') || '/';
    return `${url.protocol}//${url.hostname.toLowerCase()}${path}${url.search}`;
  } catch {
    return null;
  }
}

export function canonicalProfileUrl(value) {
  return safeCanonicalUrl(value);
}

export function isPersonProfileUrl(value, entityType = 'person') {
  if (entityType !== 'person') return true;
  const canonical = safeCanonicalUrl(value);
  if (!canonical) return false;
  const url = new URL(canonical);
  const host = url.hostname.replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'github.com') {
    if (parts[0] === 'orgs' || parts[0] === 'topics' || parts[0] === 'collections') return false;
    return parts.length === 1;
  }
  if (host === 'linkedin.com') {
    return parts[0] === 'in' && parts.length >= 2;
  }
  if (host === 'x.com' || host === 'twitter.com') {
    return parts.length === 1 && !['i', 'intent', 'status', 'search'].includes(parts[0]);
  }
  if (host === 'crunchbase.com') return parts[0] === 'person';
  if (host === 'medium.com') return parts[0]?.startsWith('@') === true;
  return true;
}

function collectStructuredResults(node, out, depth = 0) {
  if (depth > 4 || node === null || node === undefined) return;
  if (Array.isArray(node)) {
    for (const item of node) collectStructuredResults(item, out, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const row = node;
  const url = typeof row.url === 'string' ? row.url : typeof row.link === 'string' ? row.link : '';
  if (url) {
    out.push({
      title: typeof row.title === 'string' ? row.title : '',
      url,
      text: String(row.text ?? row.description ?? row.snippet ?? row.content ?? ''),
    });
    return;
  }
  for (const key of ['results', 'web', 'news', 'items', 'data', 'organic', 'pages']) {
    if (row[key] !== undefined) collectStructuredResults(row[key], out, depth + 1);
  }
}

/** Normaliza la salida heterogénea de Exa/You.com a candidatos con URL y texto. */
export function parseSearchResults(result) {
  const candidates = [];
  if (result?.structured) collectStructuredResults(result.structured, candidates);

  const text = String(result?.text ?? '');
  const titleMatches = [...text.matchAll(/^Title:\s*(.+)$/gm)];
  for (let index = 0; index < titleMatches.length; index += 1) {
    const start = titleMatches[index].index ?? 0;
    const end = titleMatches[index + 1]?.index ?? text.length;
    const block = text.slice(start, end);
    const url = block.match(/^URL:\s*(https?:\/\/\S+)/m)?.[1] ?? '';
    if (!url) continue;
    const body = block
      .replace(/^Title:.*$/m, '')
      .replace(/^URL:.*$/m, '')
      .replace(/^Published:.*$/m, '')
      .replace(/^Author:.*$/m, '')
      .trim();
    candidates.push({ title: titleMatches[index][1].trim(), url, text: body });
  }

  for (const url of result?.citations ?? []) {
    if (typeof url === 'string') candidates.push({ title: '', url, text: '' });
  }

  const byUrl = new Map();
  for (const candidate of candidates) {
    const canonical = canonicalProfileUrl(candidate.url);
    if (!canonical) continue;
    const existing = byUrl.get(canonical);
    if (existing) {
      if (!existing.title && candidate.title) existing.title = candidate.title;
      if (candidate.text.length > existing.text.length) existing.text = candidate.text;
      continue;
    }
    byUrl.set(canonical, { ...candidate, canonicalUrl: canonical });
  }
  return [...byUrl.values()];
}

export function buildSearchArgs(capability, input, query, numResults) {
  const objective = normalizeWhitespace(
    `${input.objective}. ${input.icp ?? ''} Prioriza personas u organizaciones reales con perfil y evidencia pública; excluye repositorios, empresas sin persona y páginas de listados.`,
  ).slice(0, MAX_OBJECTIVE_CHARS * 3);
  if (capability.searchTool === 'web_search_exa') {
    return { query, objective, numResults };
  }
  if (capability.searchTool === 'you-search') {
    return { query, count: numResults };
  }
  return { query };
}

export function buildSearchQuery(input) {
  const entity =
    input.entityType === 'organization'
      ? 'organizaciones y empresas reales'
      : input.entityType === 'person'
        ? 'personas individuales con perfil profesional público'
        : 'personas u organizaciones reales';
  return normalizeWhitespace(`${input.objective}. ${input.icp ?? ''} ${entity}`).slice(0, 700);
}

function estimateTokens(value) {
  return Math.max(1, Math.ceil(String(value ?? '').length / 4));
}

/**
 * Reserva conservadora para una llamada: prompt estimado (chars/3) + salida
 * máxima + margen. Se exige ANTES de invocar al proveedor. Si no cabe, la
 * actividad se bloquea sin iniciar inferencia.
 */
export function computeInferenceReservation(promptChars, maxOutputTokens = DEFAULT_LLM_MAX_TOKENS) {
  const chars = Math.max(0, Number(promptChars) || 0);
  const output = Math.max(1, Math.trunc(Number(maxOutputTokens) || DEFAULT_LLM_MAX_TOKENS));
  const promptTokens = Math.ceil(chars / 3);
  return Math.max(1, promptTokens + output + 1_000);
}

function parseJsonObject(raw) {
  const text = String(raw ?? '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? text;
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(fenced.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeFieldValue(field, value) {
  if (value === undefined || value === null) return { ok: false, reason: 'missing' };
  if (field.type === 'number') {
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(number)) return { ok: false, reason: 'invalid_number' };
    return { ok: true, value: number };
  }
  if (field.type === 'boolean') {
    if (typeof value === 'boolean') return { ok: true, value };
    if (value === 'true' || value === 'false') return { ok: true, value: value === 'true' };
    return { ok: false, reason: 'invalid_boolean' };
  }
  if (field.type === 'select') {
    const raw = String(value).trim();
    const hit = (field.options ?? []).find((option) => option.key === raw || option.label === raw);
    return hit ? { ok: true, value: hit.key } : { ok: false, reason: 'invalid_option' };
  }
  if (field.type === 'url') {
    try {
      return { ok: true, value: normalizePublicUrl(value) };
    } catch {
      return { ok: false, reason: 'invalid_url' };
    }
  }
  const text = String(value).trim();
  if (!text) return { ok: false, reason: 'empty' };
  return { ok: true, value: text.slice(0, 2_000) };
}

/**
 * Valida una propuesta del LLM contra el esquema real de la colección.
 * Rechaza evidencia que no exista en las fuentes leídas.
 */
export function validateCandidate({ raw, collection, candidatesByUrl, fetchedText, defaults = {} }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'invalid_shape' };
  const sourceUrl = safeCanonicalUrl(raw.sourceUrl ?? raw.source_url ?? raw.url);
  if (!sourceUrl || !candidatesByUrl.has(sourceUrl)) return { ok: false, reason: 'source_url_not_in_results' };
  const evidence = normalizeWhitespace(raw.evidence);
  if (evidence.length < 20) return { ok: false, reason: 'evidence_too_short' };
  const sourceText = normalizeWhitespace(`${candidatesByUrl.get(sourceUrl)?.text ?? ''} ${fetchedText ?? ''}`);
  const probe = evidence.slice(0, Math.min(120, evidence.length));
  if (!sourceText.includes(probe) && !sourceText.includes(evidence.slice(0, 60))) {
    return { ok: false, reason: 'evidence_not_found_in_source' };
  }
  if (!isPersonProfileUrl(sourceUrl, raw.entityType ?? 'person')) {
    return { ok: false, reason: 'not_a_person_profile' };
  }

  const values = raw.values && typeof raw.values === 'object' && !Array.isArray(raw.values) ? raw.values : {};
  const fields = Array.isArray(collection.fields) ? collection.fields : [];
  const fieldByKey = new Map(fields.map((field) => [field.key, field]));
  const normalized = {};
  for (const [key, value] of Object.entries(values)) {
    const field = fieldByKey.get(key);
    if (!field) continue;
    const parsed = normalizeFieldValue(field, value);
    if (!parsed.ok) {
      if (field.required) return { ok: false, reason: `invalid_field:${key}:${parsed.reason}` };
      continue;
    }
    normalized[key] = parsed.value;
  }

  const urlField = fields.find((field) => field.type === 'url' && /(^|_)(url|profile|website|site)$/.test(field.key));
  if (!urlField) return { ok: false, reason: 'collection_without_url_field' };
  if (!normalized[urlField.key]) normalized[urlField.key] = sourceUrl;

  const evidenceField = fields.find((field) => field.key === 'evidence' || field.key === 'evidencia');
  if (evidenceField && !normalized[evidenceField.key]) normalized[evidenceField.key] = evidence;

  // Procedencia y defaults deterministas del servidor: nunca inventan identidad.
  for (const [key, value] of Object.entries(defaults)) {
    const field = fieldByKey.get(key);
    if (!field || value === undefined || value === null || value === '') continue;
    const parsed = normalizeFieldValue(field, value);
    if (parsed.ok && (normalized[key] === undefined || normalized[key] === '')) normalized[key] = parsed.value;
  }

  for (const field of fields) {
    if (!field.required) continue;
    if (normalized[field.key] === undefined || normalized[field.key] === '') {
      return { ok: false, reason: `missing_required:${field.key}` };
    }
  }

  const contactedField = fields.find((field) => field.key === 'contacted');
  if (contactedField) normalized[contactedField.key] = false;

  return { ok: true, values: normalized, sourceUrl, evidence };
}

function candidatePromptPayload(candidate) {
  return {
    url: candidate.canonicalUrl,
    title: candidate.title,
    text: normalizeWhitespace(candidate.text).slice(0, MAX_TEXT_PER_CANDIDATE),
  };
}

function collectionPromptPayload(collection) {
  return (collection.fields ?? []).map((field) => ({
    key: field.key,
    label: field.label,
    type: field.type,
    required: field.required === true,
    ...(field.options?.length ? { options: field.options.map((option) => option.key) } : {}),
  }));
}

async function resolveMission(ctx) {
  if (!ctx.missionId) {
    throw new AdapterBlockedError('discover_prospects: la actividad no tiene misión activa; no se autorizó consumo.');
  }
  const mission = await ctx.convex.query(ctx.anyApi.agentMissions.getAgentMissionServer, {
    serverSecret: ctx.serverSecret,
    missionId: ctx.missionId,
  });
  if (!mission) throw new AdapterBlockedError('discover_prospects: la misión no existe.');
  if (String(mission.organizationId) !== String(ctx.organizationId)) {
    throw new AdapterBlockedError('discover_prospects: la misión no pertenece a la organización de la actividad.');
  }
  if (String(mission.sessionId) !== String(ctx.sessionId)) {
    throw new AdapterBlockedError('discover_prospects: la misión no pertenece a la sesión de la actividad.');
  }
  if (mission.status !== 'active') {
    throw new AdapterBlockedError(`discover_prospects: la misión está ${mission.status}; no se consume presupuesto.`);
  }
  return mission;
}

async function resolveCollection(ctx, collectionKey) {
  let collection;
  try {
    collection = await ctx.convex.query(ctx.anyApi.data.getCollectionServer, {
      serverSecret: ctx.serverSecret,
      organizationId: ctx.organizationId,
      collectionKey,
    });
  } catch (error) {
    throw new AdapterBlockedError(
      `discover_prospects: la colección "${collectionKey}" no existe o no pertenece a la organización (${error.message}).`,
    );
  }
  if (!collection) throw new AdapterBlockedError(`discover_prospects: la colección "${collectionKey}" no existe.`);
  if (collection.agentAccess !== 'read_write') {
    throw new AdapterBlockedError(
      `discover_prospects: la colección "${collectionKey}" no autoriza escritura de agentes (${collection.agentAccess}).`,
    );
  }
  if (!Array.isArray(collection.fields) || !collection.fields.length) {
    throw new AdapterBlockedError(`discover_prospects: la colección "${collectionKey}" no tiene esquema.`);
  }
  if (!collection.fields.some((field) => field.type === 'url')) {
    throw new AdapterBlockedError(`discover_prospects: la colección "${collectionKey}" necesita un campo URL de identidad.`);
  }
  return collection;
}

async function reserveBudget(ctx, estimatedTokens) {
  const required = Math.max(1, Math.trunc(estimatedTokens));
  const result = await ctx.convex.mutation(ctx.anyApi.agentMissions.reserveAgentMissionActivityServer, {
    serverSecret: ctx.serverSecret,
    activityId: ctx.activityId,
    missionId: ctx.missionId,
    estimatedTokens: required,
  });
  if (result?.blocked) {
    throw new AdapterBlockedError(
      result.blocked === 'mission_budget_exhausted'
        ? `discover_prospects: presupuesto insuficiente (disponible ${result.available ?? 0}, requerido ${result.requested ?? required}). No se inició inferencia.`
        : `discover_prospects: la misión no permite consumo (${result.blocked}). No se inició inferencia.`,
    );
  }
  return result?.reserved ?? 0;
}

async function settleBudget(ctx, usage) {
  await ctx.convex.mutation(ctx.anyApi.agentMissions.settleAgentMissionActivityServer, {
    serverSecret: ctx.serverSecret,
    activityId: ctx.activityId,
    inputTokens: usage.promptTokens,
    outputTokens: usage.completionTokens,
  });
}

async function releaseBudget(ctx) {
  try {
    await ctx.convex.mutation(ctx.anyApi.agentMissions.releaseAgentMissionActivityServer, {
      serverSecret: ctx.serverSecret,
      activityId: ctx.activityId,
    });
  } catch {
    // best effort: la actividad se cierra igualmente con su error real
  }
}

async function fetchEvidence(connection, tools, capability, urls) {
  if (!capability.fetchTool || !urls.length) return '';
  const args =
    capability.fetchTool === 'web_fetch_exa'
      ? { urls: urls.slice(0, MAX_FETCH_URLS), maxCharacters: 4_000 }
      : { urls: urls.slice(0, MAX_FETCH_URLS) };
  const result = await connection.callTool(capability.fetchTool, args, tools, { timeoutMs: 45_000 });
  if (!result.ok) return '';
  return String(result.data?.text ?? '');
}

export async function runDiscoverProspects(input, ctx) {
  const objective = String(input?.objective ?? '').trim();
  const collectionKey = String(input?.collectionKey ?? '').trim();
  if (!objective || !collectionKey) {
    throw new AdapterBlockedError('discover_prospects: faltan objective o collectionKey.');
  }
  const entityType = ['person', 'organization', 'auto'].includes(input?.entityType)
    ? input.entityType
    : 'person';
  const quantity = Math.min(10, Math.max(1, Number(input?.quantity) || 3));
  const maxSearches = Math.min(5, Math.max(1, Number(input?.maxSearches) || 5));
  const maxCandidates = Math.min(20, Math.max(1, Number(input?.maxCandidates) || 20));
  const agentKey = ctx.agentKey || 'prospecting';

  const mission = await resolveMission(ctx);
  const collection = await resolveCollection(ctx, collectionKey);
  if (mission.availableTokens <= 0) {
    throw new AdapterBlockedError('discover_prospects: la misión no tiene tokens disponibles.');
  }

  const capability = await ctx.convex.query(ctx.anyApi.extensions.resolveSearchCapabilityServer, {
    serverSecret: ctx.serverSecret,
    organizationId: ctx.organizationId,
    sessionId: ctx.sessionId,
    agentKey,
    ...(input?.sourceKey ? { preferredKey: input.sourceKey } : {}),
  });
  if (!capability?.allowed) {
    throw new AdapterBlockedError(
      `discover_prospects: no hay fuente de búsqueda habilitada (${capability?.code ?? 'unknown'}): ${capability?.message ?? ''}`.trim(),
    );
  }

  ctx.log(`fuente ${capability.extensionKey} · ${capability.searchTool} · colección ${collectionKey}`);
  const connection = await connectMcp(capability.endpointUrl, 30_000);
  if (!connection.ok) {
    throw new AdapterBlockedError(`discover_prospects: no se pudo conectar la fuente (${connection.kind}: ${connection.message}).`);
  }
  const tools = await connection.data.listTools();
  if (!tools.ok) {
    throw new AdapterBlockedError(`discover_prospects: la fuente no listó tools (${tools.kind}: ${tools.message}).`);
  }
  if (!tools.data.some((tool) => tool.name === capability.searchTool)) {
    throw new AdapterBlockedError(`discover_prospects: la fuente no expone ${capability.searchTool}.`);
  }

  let searches = 0;
  let candidates = [];
  const query = buildSearchQuery({ objective, icp: input?.icp, entityType });
  const numResults = Math.min(MAX_SEARCH_RESULTS, Math.max(quantity * 4, 10), maxCandidates * 2);
  const searchArgs = buildSearchArgs(capability, { objective, icp: input?.icp, entityType }, query, numResults);
  const searchResult = await connection.data.callTool(capability.searchTool, searchArgs, tools.data, {
    timeoutMs: 60_000,
  });
  searches += 1;
  if (!searchResult.ok) {
    throw new AdapterBlockedError(
      `discover_prospects: búsqueda falló (${searchResult.kind ?? 'error'}: ${searchResult.message}). No se inventaron resultados.`,
    );
  }
  candidates = parseSearchResults(searchResult.data);
  ctx.log(`búsqueda ${searches}/${maxSearches}: ${candidates.length} candidatos con URL`);

  const personCandidates = candidates.filter((candidate) => isPersonProfileUrl(candidate.canonicalUrl, entityType));
  const reviewPool = personCandidates.slice(0, Math.min(8, maxCandidates));
  if (!reviewPool.length) {
    return {
      kind: 'discover_prospects',
      summary: {
        requested: quantity,
        entityType,
        collectionKey,
        source: capability.extensionKey,
        searchTool: capability.searchTool,
        searches,
        candidates: candidates.length,
        reviewed: 0,
        verified: 0,
        created: 0,
        updated: 0,
        recordIds: [],
        tokens: 0,
        stopReason: 'no_person_candidates',
        partial: true,
      },
      items: [],
      note: 'La búsqueda no devolvió personas con perfil público; no se persistió nada.',
    };
  }

  const fetchedText = await fetchEvidence(
    connection.data,
    tools.data,
    capability,
    reviewPool.map((candidate) => candidate.canonicalUrl),
  );

  const inference = resolveAutoInferenceConfig();
  if (!inference.ok) {
    throw new AdapterBlockedError(
      `discover_prospects: falta configuración de inferencia (${inference.missing.join(', ')}).`,
    );
  }

  const systemPrompt = [
    'Eres un investigador de prospección. Trabajas SOLO con la evidencia textual entregada.',
    'Devuelve JSON estricto, sin markdown: {"candidates":[{"values":{},"sourceUrl":"","evidence":"","confidence":0.0}]}.',
    'Reglas:',
    '- No inventes URLs, nombres, cargos ni señales. Si un dato no está en la fuente, omítelo.',
    '- sourceUrl debe ser exactamente una de las URLs entregadas.',
    '- evidence debe ser una cita textual (20+ caracteres) copiada de la fuente de ese sourceUrl.',
    '- Descarta repositorios, organizaciones, listados y páginas que no sean el perfil de una persona cuando entityType=person.',
    '- No incluyas emails, teléfonos ni datos de contacto. No contactes a nadie.',
    `- Devuelve como máximo ${Math.min(quantity * 3, 12)} candidatos; prioriza los que cumplan mejor el ICP.`,
    '- Si no hay evidencia suficiente, devuelve {"candidates":[]}.',
  ].join('\n');
  const userPrompt = JSON.stringify({
    objective,
    icp: input?.icp ?? '',
    entityType,
    collection: collection.key,
    fields: collectionPromptPayload(collection),
    sources: reviewPool.map(candidatePromptPayload),
  });
  const reservation = computeInferenceReservation(systemPrompt.length + userPrompt.length, DEFAULT_LLM_MAX_TOKENS);
  const reserved = await reserveBudget(ctx, reservation);
  ctx.log(`reserva de inferencia ${reserved} tokens (prompt ${systemPrompt.length + userPrompt.length} chars, salida ${DEFAULT_LLM_MAX_TOKENS})`);
  let settled = false;
  try {
    const llm = await callOpenAICompatible({
      config: inference.config,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.1,
      maxTokens: DEFAULT_LLM_MAX_TOKENS,
      timeoutMs: 90_000,
    });
    if (!llm.ok) {
      ctx.log(`inferencia falló: ${llm.code} · ${String(llm.message).slice(0, 200)}`);
      if (llm.usage && reserved > 0) {
        try {
          await settleBudget(ctx, llm.usage);
          settled = true;
          ctx.log(`usage de fallo liquidado · ${JSON.stringify(llm.usage)}`);
        } catch (settleError) {
          ctx.log(`no se pudo liquidar el usage de fallo: ${settleError.message}`);
        }
      }
      throw new Error(`inference_failed:${llm.code}:${llm.message}`);
    }
    ctx.log(`inferencia ok · ${String(llm.text).length} chars · ${JSON.stringify(llm.usage ?? null)}`);
    const usage = llm.usage ?? {
      promptTokens: estimateTokens(`${systemPrompt}\n${userPrompt}`),
      completionTokens: estimateTokens(llm.text),
      totalTokens: estimateTokens(`${systemPrompt}\n${userPrompt}`) + estimateTokens(llm.text),
    };
    if (usage.totalTokens > reserved) {
      ctx.log(`INCIDENTE: consumo real ${usage.totalTokens} > reserva ${reserved}; se reporta sin ocultarlo.`);
    }
    await settleBudget(ctx, usage);
    settled = true;

    const parsed = parseJsonObject(llm.text);
    const proposed = Array.isArray(parsed?.candidates) ? parsed.candidates : [];
    const candidatesByUrl = new Map(reviewPool.map((candidate) => [candidate.canonicalUrl, candidate]));
    const rejected = [];
    const accepted = [];
    for (const raw of proposed) {
      const validation = validateCandidate({
        raw: { ...raw, entityType },
        collection,
        candidatesByUrl,
        fetchedText,
        defaults: {
          ...(collection.fields?.some((field) => field.key === 'agent_key') ? { agent_key: agentKey } : {}),
          ...(collection.fields?.some((field) => field.key === 'activity_id') ? { activity_id: ctx.activityId } : {}),
          ...(collection.fields?.some((field) => field.key === 'source_query')
            ? { source_query: `${objective}${input?.icp ? ` | ${input.icp}` : ''}`.slice(0, 2_000) }
            : {}),
          ...(collection.fields?.some((field) => field.key === 'captured_at')
            ? { captured_at: new Date().toISOString() }
            : {}),
          ...(collection.fields?.some((field) => field.key === 'qualification')
            ? { qualification: 'qualified' }
            : {}),
        },
      });
      if (!validation.ok) {
        rejected.push({ sourceUrl: raw?.sourceUrl ?? null, reason: validation.reason });
        continue;
      }
      accepted.push({ ...validation, confidence: Number(raw?.confidence) || 0 });
    }
    accepted.sort((a, b) => b.confidence - a.confidence);

    const persisted = [];
    let createdCount = 0;
    let updatedCount = 0;
    for (const candidate of accepted) {
      if (createdCount >= quantity) break;
      const result = await ctx.convex.mutation(ctx.anyApi.data.upsertRecordServer, {
        serverSecret: ctx.serverSecret,
        organizationId: ctx.organizationId,
        collectionKey,
        values: candidate.values,
        mode: 'upsert',
        actor: agentKey,
        actorKind: 'agent',
        agentKey,
        sessionId: ctx.sessionId,
        sourceActivityId: ctx.activityId,
      });
      if (result?.created) createdCount += 1;
      else if (result?.updated) updatedCount += 1;
      persisted.push({
        recordId: result?.recordId ?? null,
        created: result?.created === true,
        sourceUrl: candidate.sourceUrl,
        values: candidate.values,
        evidence: candidate.evidence,
      });
    }

    const partial = createdCount < quantity;
    const stopReason = createdCount >= quantity ? 'target_reached' : 'insufficient_valid_candidates';
    return {
      kind: 'discover_prospects',
      summary: {
        requested: quantity,
        entityType,
        collectionKey,
        source: capability.extensionKey,
        searchTool: capability.searchTool,
        searches,
        candidates: candidates.length,
        reviewed: accepted.length + rejected.length,
        verified: accepted.length,
        created: createdCount,
        updated: updatedCount,
        rejected: rejected.length,
        recordIds: persisted.filter((row) => row.recordId).map((row) => row.recordId),
        tokens: {
          input: usage.promptTokens,
          output: usage.completionTokens,
          total: usage.totalTokens,
        },
        missionId: String(ctx.missionId),
        stopReason,
        partial,
      },
      items: persisted,
      rejected,
      note: partial
        ? `Se guardaron ${createdCount} de ${quantity} registros nuevos; el resto no tenía evidencia válida o estaba duplicado.`
        : `Se guardaron ${createdCount} registros nuevos en ${collectionKey}.`,
    };
  } finally {
    if (!settled && reserved > 0) await releaseBudget(ctx);
  }
}
