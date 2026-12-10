/**
 * Runner de una delegación P3.0.
 *
 * Proceso separado del worker: llama al endpoint interno de delegación, que a
 * su vez usa el Agent Harness existente. Así el worker queda libre para atender
 * las actividades MCP que el hijo encola y no hay deadlock.
 */
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');

const arg = process.argv.find((value) => value.startsWith('--delegation-id='));
const delegationId = arg ? arg.slice('--delegation-id='.length) : '';
if (!delegationId) {
  console.error('delegation-runner: falta --delegation-id');
  process.exit(2);
}

const appUrl =
  process.env.DELEGATION_APP_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  process.env.METACOGNITION_APP_URL ||
  'http://127.0.0.1:3000';
const secret = process.env.DELEGATION_RUNNER_SECRET || process.env.CONVEX_SERVER_SECRET || '';
const convex = new ConvexHttpClient(process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '');
const serverSecret = process.env.CONVEX_SERVER_SECRET || '';

async function expire(reason) {
  try {
    await convex.mutation(anyApi.agentDelegations.completeAgentDelegationServer, {
      serverSecret,
      delegationId,
      status: 'failed',
      error: String(reason ?? 'delegation_runner_failed').slice(0, 2_000),
    });
  } catch {
    // El proceso no debe seguir vivo si no puede reportar.
  }
}

try {
  const res = await fetch(`${appUrl.replace(/\/$/, '')}/api/orchestration/delegations/run`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-delegation-secret': secret,
    },
    body: JSON.stringify({ delegationId }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    await expire(`delegation_endpoint_${res.status}:${body.slice(0, 300)}`);
    process.exit(1);
  }
  console.log(`delegation-runner: ${delegationId} OK`);
} catch (error) {
  await expire(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
