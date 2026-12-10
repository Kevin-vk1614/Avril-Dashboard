/**
 * Recorrido funcional de la UI de capacidades (P5) por HTTP real:
 * sesión de wallet → listar capacidades → habilitar/deshabilitar → ejecuciones.
 *
 * Usa el dev server de Next y una cookie de sesión firmada con el mismo
 * secreto del servidor. No hay tokens en el navegador: la cookie ES la identidad.
 *
 * Uso: node script/agent-extensions-ui-check.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';

process.loadEnvFile?.('.env.local');
const { createSessionToken } = await import('../src/lib/sessionAuth.ts');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SESSION = 'm97277rgqhezjj37a16w7rr6gd8k1m0c';
const AGENT = 'swarm-strategy';
const ADMIN = '0xeeae6ccf3da51ff3531414fd1960a843ad3c5296';
const VIEWER = '0xe2e00000000000000000000000000000000000e2';

const results = [];
const pass = (name, detail = '') => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, error) => {
  results.push({ name, ok: false });
  console.log(`FAIL  ${name} — ${error?.message ?? error}`);
};

function cookieFor(address) {
  const token = createSessionToken(address, { human: false });
  assert.ok(token, 'no se pudo firmar la sesión (¿falta DASHBOARD_SESSION_SECRET?)');
  return `ad_session=${token}`;
}

async function call(path, { cookie, method = 'GET', body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    cache: 'no-store',
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

const capPath = `/api/orchestration/extensions?sessionId=${SESSION}&agentKey=${AGENT}`;
const runsPath = `/api/orchestration/extensions/runs?sessionId=${SESSION}&agentKey=${AGENT}`;

// 1. Sin sesión no hay datos.
const anonymous = await call(capPath);
if (anonymous.status === 401) pass('Sin cookie de wallet → 401');
else fail('Sin cookie de wallet → 401', new Error(`status ${anonymous.status}`));

const adminCookie = cookieFor(ADMIN);

// 2. Listado con sesión.
const list = await call(capPath, { cookie: adminCookie });
if (list.status === 200 && Array.isArray(list.body.capabilities)) {
  const keys = list.body.capabilities.map((row) => row.key).sort();
  pass('Listado de capacidades', keys.join(', '));
  if (!keys.includes('you-free') || !keys.includes('web-fetch')) {
    fail('Catálogo esperado', new Error(`keys=${keys.join(',')}`));
  } else {
    pass('Catálogo incluye MCP y nativa');
  }
} else {
  fail('Listado de capacidades', new Error(JSON.stringify(list.body).slice(0, 200)));
}

// 3. Habilitar/deshabilitar (admin).
const target = (list.body.capabilities ?? []).find((row) => row.key === 'you-free');
if (!target) {
  fail('Capacidad you-free presente', new Error('no está en el listado'));
} else {
  const off = await call('/api/orchestration/extensions/toggle', {
    cookie: adminCookie,
    method: 'POST',
    body: { sessionId: SESSION, agentKey: AGENT, extensionId: target.extensionId, enabled: false },
  });
  const afterOff = await call(capPath, { cookie: adminCookie });
  const offRow = (afterOff.body.capabilities ?? []).find((row) => row.key === 'you-free');
  if (off.status === 200 && offRow?.assignmentEnabled === false) pass('Deshabilitar capacidad');
  else fail('Deshabilitar capacidad', new Error(`status=${off.status} enabled=${offRow?.assignmentEnabled}`));

  const on = await call('/api/orchestration/extensions/toggle', {
    cookie: adminCookie,
    method: 'POST',
    body: { sessionId: SESSION, agentKey: AGENT, extensionId: target.extensionId, enabled: true },
  });
  const afterOn = await call(capPath, { cookie: adminCookie });
  const onRow = (afterOn.body.capabilities ?? []).find((row) => row.key === 'you-free');
  if (on.status === 200 && onRow?.assignmentEnabled === true) pass('Habilitar capacidad');
  else fail('Habilitar capacidad', new Error(`status=${on.status} enabled=${onRow?.assignmentEnabled}`));

  // 4. Un viewer no puede administrar.
  const viewerCookie = cookieFor(VIEWER);
  const forbidden = await call('/api/orchestration/extensions/toggle', {
    cookie: viewerCookie,
    method: 'POST',
    body: { sessionId: SESSION, agentKey: AGENT, extensionId: target.extensionId, enabled: false },
  });
  if (forbidden.status === 403) pass('Viewer no administra (403)', forbidden.body?.error?.message?.slice(0, 80));
  else fail('Viewer no administra (403)', new Error(`status ${forbidden.status}`));
}

// 5. Ejecuciones reales.
const runs = await call(runsPath, { cookie: adminCookie });
if (runs.status === 200 && Array.isArray(runs.body.runs)) {
  const completed = runs.body.runs.filter((row) => row.status === 'completed');
  if (runs.body.runs.length > 0) {
    pass('Ejecuciones reales', `${runs.body.runs.length} registros · ${completed.length} completadas`);
  } else {
    // La sesión fixture puede no tener ejecuciones. La API devuelve una lista
    // vacía válida; este caso no es un defecto de producto.
    console.log('SKIP  Ejecuciones reales — la sesión fixture no tiene ejecuciones previas');
  }
  const simulated = runs.body.runs.filter((row) => row.summary?.isMock === true);
  if (simulated.length === 0) pass('Sin datos simulados en la lista');
  else fail('Sin datos simulados en la lista', new Error(`${simulated.length} marcados isMock`));
} else {
  fail('Ejecuciones reales', new Error(JSON.stringify(runs.body).slice(0, 200)));
}

const failures = results.filter((row) => !row.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
process.exit(failures.length === 0 ? 0 : 1);
