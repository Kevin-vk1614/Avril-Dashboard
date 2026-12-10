#!/usr/bin/env node
/**
 * Adjunta (o retira) el seat externo de un agente en una sesión de orquestación.
 *
 *   node script/attach-external-seat.mjs \
 *     --session-id=<sessionId> --agent-key=marketing,support \
 *     --seat-ref="hermes:enterprise:hermes_test_01"
 *
 *   node script/attach-external-seat.mjs ... --remove
 *
 * Escribe sólo `orchestrationAgents.meta.external.seatRef`; conserva el resto del
 * meta (harnessType, orchestrator, …). No toca chats, intenciones ni actividades.
 * Usa el Convex de `.env.local` (dev salvo que definas CONVEX_URL explícito).
 */
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

if (!process.env.CONVEX_URL && !process.env.NEXT_PUBLIC_CONVEX_URL) {
  try {
    process.loadEnvFile('.env.local');
  } catch {
    // Sin archivo: se usan las variables del entorno.
  }
}

function argValue(name) {
  const prefix = `${name}=`;
  const hit = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

const hasFlag = (name) => process.argv.includes(name);

const sessionId = argValue('--session-id').trim();
const agentKeys = argValue('--agent-key')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const seatRef = argValue('--seat-ref').trim();
const remove = hasFlag('--remove');
const dryRun = hasFlag('--dry-run');

if (!sessionId || agentKeys.length === 0 || (!remove && !seatRef)) {
  console.error(
    'ERROR: usa --session-id, --agent-key (coma-separado) y --seat-ref (o --remove).'
  );
  process.exit(1);
}
if (!remove && !/^[A-Za-z0-9_.:-]{1,200}$/.test(seatRef)) {
  console.error('ERROR: --seat-ref inválido (sólo [A-Za-z0-9_.:-], máx. 200).');
  process.exit(1);
}

const url = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
const serverSecret = process.env.CONVEX_SERVER_SECRET;
if (!url || !serverSecret) {
  console.error('ERROR: faltan CONVEX_URL/NEXT_PUBLIC_CONVEX_URL y CONVEX_SERVER_SECRET.');
  process.exit(1);
}

const client = new ConvexHttpClient(url);
console.log(`Convex: ${new URL(url).host} · session=${sessionId}${dryRun ? ' · dry-run' : ''}`);

const agents = await client.query('serverOrchestration:listSessionAgentsServer', {
  sessionId,
  serverSecret,
});

for (const agentKey of agentKeys) {
  const agent = agents.find((entry) => entry.agentKey === agentKey);
  if (!agent) {
    console.error(`- ${agentKey}: NO EXISTE en la sesión (no se modifica)`);
    continue;
  }

  const currentMeta =
    agent.meta && typeof agent.meta === 'object' && !Array.isArray(agent.meta)
      ? { ...agent.meta }
      : {};

  if (remove) {
    delete currentMeta.external;
  } else {
    currentMeta.external = {
      ...(currentMeta.external && typeof currentMeta.external === 'object' ? currentMeta.external : {}),
      connector: 'agent-router',
      seatRef,
    };
  }

  if (dryRun) {
    console.log(`- ${agentKey}: meta.external → ${remove ? '(retirado)' : seatRef} [dry-run]`);
    continue;
  }

  await client.mutation('serverOrchestration:updateAgentStatusServer', {
    sessionId,
    agentKey,
    status: agent.status,
    meta: currentMeta,
    serverSecret,
  });
  console.log(`- ${agentKey}: meta.external → ${remove ? '(retirado)' : seatRef}`);
}

console.log('Listo. El cambio aplica al siguiente turno (no requiere reiniciar el server).');
