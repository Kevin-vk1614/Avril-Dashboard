/** Registro único de actividades -> ejecutor real. Originales + adicionales. */
import { compactSearchResults, connectMcp, extractTextItems } from '../src/lib/mcpClient.ts';
import { spawn } from 'node:child_process';
import { FetchBlockedError, fetchPublicUrl } from '../src/lib/webFetch.ts';
import { AdapterBlockedError } from './harness-adapters.mjs';
import { MonidBlocked, runMonidTool } from '../src/lib/monid.ts';
import { ResearchBlocked, executeActivity } from '../harness/research/index.mjs';
import { runB2B, runMarketing, runProspecting, runSupport } from './harness-adapters.mjs';
import { runDiscoverProspects } from './harness-prospects-adapter.mjs';
import {
  runOriginalB2B,
  runOriginalMarketing,
  runOriginalProspecting,
  runOriginalSupport,
} from './harness-original-adapters.mjs';

export const ACTIVITY_ADAPTERS = {
  // Originales (código vendorizado de los estudiantes)
  github_discovery_original: runOriginalProspecting,
  b2b_intake_original: runOriginalB2B,
  support_ticket_triage: runOriginalSupport,
  marketing_campaign: runOriginalMarketing,
  // Adicionales (capacidades que ya funcionaban en el Dashboard)
  github_discovery: runProspecting,
  discover_prospects: runDiscoverProspects,
  account_qualification: runB2B,
  site_audit: runMarketing,
  incident_triage: runSupport,
  // Actividad del sistema: invocación de una capacidad asignada (P3).
  extension_invoke: runExtensionInvocation,
  agent_delegate_turn: runAgentDelegation,
  // Research (Avril-Research-Harness v0.2, cinco fases ordenadas)
  research_plan: (input, ctx) => runResearchPhase(input, ctx, 'research_plan'),
  research_evidence: (input, ctx) => runResearchPhase(input, ctx, 'research_evidence'),
  research_analysis: (input, ctx) => runResearchPhase(input, ctx, 'research_analysis'),
  research_review: (input, ctx) => runResearchPhase(input, ctx, 'research_review'),
  research_recommendation: (input, ctx) => runResearchPhase(input, ctx, 'research_recommendation'),
};

const EXTENSION_MAX_ITEMS = 5;

/**
 * Ejecuta una tool de una capacidad asignada usando el cliente MCP como único
 * transporte. Revalida la autorización en ejecución: si la asignación fue
 * revocada o la extensión deshabilitada, no se llama al servidor externo.
 */
/**
 * Lanza un turno de agente independiente en un proceso aparte.
 *
 * El worker queda libre para atender las actividades MCP/actividades que el
 * hijo encola durante su turno. El proceso hijo usa el endpoint de chat
 * existente (Agent Harness completo) y actualiza `agentDelegations`.
 */
async function runAgentDelegation(input, ctx) {
  const delegationId = String(input?.delegationId ?? '');
  if (!delegationId) throw new Error('agent_delegate_turn: falta delegationId.');
  const delegation = await ctx.convex.query(ctx.anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: ctx.serverSecret,
    delegationId,
  });
  if (!delegation) throw new Error('agent_delegate_turn: delegación inexistente.');
  if (delegation.status === 'cancelled') {
    return { summary: { delegationId, status: 'cancelled' }, items: [], text: null };
  }

  ctx.log(`delegación ${delegationId} → ${delegation.childAgentKey} (proceso aislado)`);
  let child;
  try {
    child = spawn(
      process.execPath,
      ['script/delegation-runner.mjs', `--delegation-id=${delegationId}`],
      {
        cwd: process.cwd(),
        env: { ...process.env },
        detached: true,
        stdio: 'ignore',
      },
    );
    // Espera corta: confirma que el proceso existe antes de diferir la actividad.
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
  } catch (error) {
    const message = `delegation_spawn_failed:${error instanceof Error ? error.message : String(error)}`;
    // Sin proceso no habrá runner que cierre: se falla la delegación y se libera
    // la reserva; el worker cierra la actividad como fallida.
    await ctx.convex
      .mutation(ctx.anyApi.agentDelegations.completeAgentDelegationServer, {
        serverSecret: ctx.serverSecret,
        delegationId,
        status: 'failed',
        error: message.slice(0, 2_000),
      })
      .catch(() => {});
    if (delegation.missionId) {
      await ctx.convex
        .mutation(ctx.anyApi.agentMissions.settleAgentMissionDelegationServer, {
          serverSecret: ctx.serverSecret,
          delegationId,
        })
        .catch(() => {});
    }
    throw new Error(message);
  }
  child.unref();
  return {
    summary: { delegationId, status: 'running', childAgentKey: delegation.childAgentKey },
    items: [],
    text: null,
    /** P3.2 — el runner cierra la actividad cuando termina el run. */
    deferredActivity: true,
  };
}

async function runExtensionInvocation(input, ctx) {
  const extensionId = String(input?.extensionId ?? '');
  const toolId = String(input?.toolId ?? '');
  const sessionId = String(input?.sessionId ?? '');
  const agentKey = String(input?.agentKey ?? '');
  if (!extensionId || !toolId || !sessionId || !agentKey) {
    throw new Error('extension_invoke: input incompleto.');
  }

  const plan = await ctx.convex.query(ctx.anyApi.extensions.resolveExtensionInvocationServer, {
    serverSecret: ctx.serverSecret,
    organizationId: input.organizationId,
    sessionId,
    agentKey,
    extensionId,
    toolId,
  });
  if (!plan?.allowed) throw new Error(`extension_denied:${plan?.code ?? 'unknown'}`);

  // Monid: transporte HTTP fijo con clave de servidor y guardas de precio/input.
  if (plan.kind === 'api') {
    if (plan.extensionKey !== 'monid') throw new Error(`api_transport_not_supported:${plan.extensionKey}`);
    try {
      const result = await runMonidTool({
        plan,
        toolId,
        args: input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {},
      });
      ctx.log(`monid ${toolId} · ${result?.summary?.runId ?? result?.summary?.count ?? 'ok'}`);
      return result;
    } catch (error) {
      if (error instanceof MonidBlocked) throw new AdapterBlockedError(error.message);
      throw error;
    }
  }

  // Capacidad nativa: se ejecuta con código nuestro, sin servidor MCP externo.
  if (plan.kind === 'native') {
    if (toolId !== 'fetch_url') throw new Error(`native_tool_not_supported:${toolId}`);
    const requestedUrl = String(input.args?.url ?? '').trim();
    try {
      const fetched = await fetchPublicUrl({
        url: requestedUrl,
        maxChars: typeof input.args?.max_length === 'number' ? input.args.max_length : undefined,
      });
      const internalLinks = fetched.links.filter((link) => link.internal).length;
      const externalLinks = fetched.links.length - internalLinks;
      return {
        requestedUrl: fetched.requestedUrl,
        finalUrl: fetched.finalUrl,
        status: fetched.status,
        summary: {
          extensionKey: plan.extensionKey ?? null,
          toolId,
          requestedUrl: fetched.requestedUrl,
          finalUrl: fetched.finalUrl,
          status: fetched.status,
          bytes: fetched.bytes,
          redirects: fetched.redirects,
          truncated: fetched.truncated,
          linkCount: fetched.links.length,
          internalLinks,
          externalLinks,
          linkDiscovery: fetched.links.length
            ? 'Enlaces reales disponibles en `links`.'
            : 'No se descubrieron enlaces <a>; no inventes rutas.',
        },
        // Compatibilidad: el item self se conserva. Los enlaces reales van en `links`.
        items: [{ title: fetched.title, url: fetched.finalUrl, description: null }],
        links: fetched.links,
        ...(fetched.links.length
          ? { note: 'Enlaces reales del HTML en `links`; no inventes rutas fuera de ellos.' }
          : {
              note: 'No se descubrieron enlaces <a> en el HTML. No inventes rutas; si hace falta, pide otra fuente o un sitemap.',
            }),
        text: fetched.text,
      };
    } catch (error) {
      if (error instanceof FetchBlockedError) {
        throw new Error(
          `fetch_blocked:${error.code}:${error.message} [requestedUrl=${error.requestedUrl ?? requestedUrl} finalUrl=${error.finalUrl ?? requestedUrl} status=${error.status ?? 'n/a'}]`,
        );
      }
      throw new Error(
        `fetch_failed:${error instanceof Error ? error.message : String(error)} [requestedUrl=${requestedUrl}]`,
      );
    }
  }

  if (!plan.endpointUrl) throw new Error('extension_missing_endpoint');
  if (plan.authMode === 'api_key') {
    // La arquitectura de credenciales por organización está preparada, pero el
    // gestor de secretos aún no existe. Falla honestamente en vez de llamar sin auth.
    throw new Error('auth_required:secret_manager_not_implemented');
  }

  ctx.log(`MCP ${plan.extensionKey ?? extensionId} · ${toolId}`);
  const connection = await connectMcp(plan.endpointUrl);
  if (!connection.ok) throw new Error(`mcp_initialize_failed:${connection.kind ?? 'error'}`);

  const listed = await connection.data.listTools();
  if (!listed.ok) throw new Error(`mcp_tools_failed:${listed.kind ?? 'error'}`);
  const tool = listed.data.find((candidate) => candidate.name === toolId);
  if (!tool) throw new Error(`mcp_tool_missing:${toolId}`);

  const called = await connection.data.callTool(toolId, input.args ?? {}, listed.data);
  if (!called.ok) throw new Error(`mcp_call_failed:${called.kind ?? 'error'}:${String(called.message ?? '')}`);

  const structured = called.data?.structured ?? null;
  // You.com sigue usando su forma `results.web`; Exa y otros devuelven texto.
  const legacyItems = compactSearchResults(structured, EXTENSION_MAX_ITEMS);
  const text = typeof called.data?.text === 'string' ? called.data.text : null;
  const items = legacyItems.length ? legacyItems : extractTextItems(text ?? '', EXTENSION_MAX_ITEMS);
  const citations = Array.isArray(called.data?.citations) ? called.data.citations : [];
  return {
    summary: {
      extensionKey: plan.extensionKey ?? null,
      toolId,
      latencyMs: called.latencyMs ?? null,
      httpStatus: called.httpStatus ?? null,
      resultCount: items.length,
      citationCount: citations.length,
      bytes: typeof called.data?.bytes === 'number' ? called.data.bytes : text?.length ?? 0,
      truncated: called.data?.truncated === true,
    },
    items,
    ...(text ? { text } : {}),
    ...(citations.length ? { citations } : {}),
  };
}

// ---------------------------------------------------------------------------
// Research — adapta el harness vendorizado al worker existente.
// ---------------------------------------------------------------------------

/**
 * Carga el artefacto de una fase anterior SOLO si pertenece a la misma
 * organización, sesión y misión, está completada y aporta un artefacto.
 * No hace red y no confía en nada que venga del input del modelo.
 */
async function loadResearchArtifact(ctx, artifactActivityId, expected) {
  const row = await ctx.convex
    .query(ctx.anyApi.serverOrchestration.getHarnessActivity, {
      serverSecret: ctx.serverSecret,
      tenantId: ctx.tenantId,
      activityId: artifactActivityId,
    })
    .catch(() => null);
  if (!row) return undefined;
  if (row.organizationId !== expected.organizationId) return undefined;
  if (row.sessionId !== expected.sessionId) return undefined;
  if (row.missionId !== expected.missionId) return undefined;
  if (row.status !== 'completed') return undefined;
  const artifact = row?.result?.artifact;
  return artifact && typeof artifact === 'object' && !Array.isArray(artifact) ? artifact : undefined;
}


/**
 * Resuelve una fuente autorizada a partir de una actividad de lectura ya
 * completada. Solo acepta `extension_invoke` con una descarga real de
 * documento (`finalUrl`/`requestedUrl` + texto), de la misma organización,
 * sesión y misión. Un snippet de búsqueda no es evidencia primaria.
 */
async function loadResearchSource(ctx, sourceRef, expected) {
  try {
    const row = await ctx.convex.query(ctx.anyApi.serverOrchestration.getHarnessActivity, {
      serverSecret: ctx.serverSecret,
      tenantId: ctx.tenantId,
      activityId: sourceRef,
    });
    if (!row) return undefined;
    if (row.organizationId !== expected.organizationId) return undefined;
    if (row.sessionId !== expected.sessionId) return undefined;
    // Las lecturas del agente no siempre llevan misión: una lectura sin misión
    // pertenece a la sesión; una lectura de OTRA misión se rechaza.
    if (row.missionId !== undefined && row.missionId !== expected.missionId) return undefined;
    if (row.status !== 'completed') return undefined;
    if (row.activity !== 'extension_invoke') return undefined;
    const result = row.result && typeof row.result === 'object' ? row.result : {};
    const summary = result.summary && typeof result.summary === 'object' ? result.summary : {};
    const text = typeof result.text === 'string' ? result.text : '';
    const url =
      typeof summary.finalUrl === 'string'
        ? summary.finalUrl
        : typeof summary.requestedUrl === 'string'
          ? summary.requestedUrl
          : '';
    if (!text.trim() || !url) return undefined;
    let organization = '';
    try {
      organization = new URL(url).hostname;
    } catch {
      return undefined;
    }
    const item = Array.isArray(result.items) ? result.items[0] : null;
    return {
      scope: {
        organizationId: expected.organizationId,
        sessionId: expected.sessionId,
        missionId: expected.missionId,
      },
      sourceRef,
      status: 'completed',
      origin: 'retrieved',
      url,
      title:
        typeof item?.title === 'string' && item.title.trim()
          ? item.title.trim().slice(0, 400)
          : organization,
      organization: organization.slice(0, 400),
      accessedAt: row.finishedAt ?? row.updatedAt ?? row.createdAt,
      text: text.slice(0, 200_000),
    };
  } catch {
    return undefined;
  }
}


/**
 * Resuelve el perfil Custom autorizado de la organización. La configuración
 * nunca viaja en el input del modelo: solo el `profileId`, y el servidor lee la
 * última versión de la organización autenticada.
 */
async function loadResearchProfile(ctx, profileId) {
  try {
    const row = await ctx.convex.query(ctx.anyApi.researchProfiles.getResearchProfileServer, {
      serverSecret: ctx.serverSecret,
      organizationId: ctx.organizationId,
      profileId,
    });
    if (!row) return undefined;
    if (row.organizationId !== ctx.organizationId) return undefined;
    return {
      organizationId: ctx.organizationId,
      profileId: row.profileId,
      version: row.version,
      label: row.label,
      checks: row.checks,
      questions: row.questions,
      preferredSources: row.preferredSources,
      criteria: row.criteria,
      restrictions: row.restrictions,
      deliverables: row.deliverables,
    };
  } catch {
    return undefined;
  }
}

/**
 * Ejecuta una fase de Research con el contexto de confianza del worker.
 * `ResearchBlocked` se mapea a `AdapterBlockedError` para que el worker cierre
 * la actividad como `blocked`, nunca como completada.
 */
async function runResearchPhase(input, ctx, activity) {
  const phaseInput =
    input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : {};
  const requestedProfile = typeof phaseInput.profile === 'string' ? phaseInput.profile.trim() : '';
  const requestedProfileId =
    typeof phaseInput.profileId === 'string' ? phaseInput.profileId.trim() : '';
  // El id del perfil es una referencia de servidor, no parte del input del harness.
  delete phaseInput.profileId;

  let customProfile;
  if (activity === 'research_plan' && requestedProfile === 'custom') {
    if (!requestedProfileId) {
      throw new AdapterBlockedError('research plan: el perfil custom requiere profileId.');
    }
    customProfile = await loadResearchProfile(ctx, requestedProfileId);
    if (!customProfile) {
      throw new AdapterBlockedError('research plan: perfil custom no autorizado o inexistente.');
    }
  }

  const trusted = {
    organizationId: ctx.organizationId,
    sessionId: ctx.sessionId,
    missionId: ctx.missionId,
    activityId: ctx.activityId,
    signal: ctx.signal,
    allowSynthetic: false,
    loadArtifact: (activityId, expected) => loadResearchArtifact(ctx, activityId, expected),
    loadSource: (sourceRef, expected) => loadResearchSource(ctx, sourceRef, expected),
    ...(customProfile ? { customProfile } : {}),
  };
  try {
    const result = await executeActivity(activity, phaseInput, trusted);
    ctx.log(`research ${activity} · ${result?.summary?.stage ?? 'sin etapa'} · ${result?.summary?.profile ?? 'sin perfil'}`);
    return result;
  } catch (error) {
    if (error instanceof ResearchBlocked) {
      throw new AdapterBlockedError(`research ${activity}: ${error.message}`);
    }
    throw error;
  }
}
