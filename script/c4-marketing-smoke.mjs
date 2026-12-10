/** C4 — caso genérico de Marketing (no hardcodeado a prospección). */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
process.loadEnvFile?.('.env.local');
const BASE = 'http://127.0.0.1:3000';
function cookieOf(res) {
  return (res.headers.getSetCookie?.() ?? []).find((v) => v.startsWith('ad_session='))?.split(';')[0] || null;
}
async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}) } });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}
async function login(wallet) {
  const address = wallet.address.toLowerCase();
  const nonce = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
  const signature = await wallet.signMessage(nonce.message);
  const res = await fetch(`${BASE}/api/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: nonce.message, signature, authProvider: 'injected' }) });
  return cookieOf(res);
}
const wallet = Wallet.createRandom();
let cookie = await login(wallet);
let res = await api('/api/organizations', cookie, { method: 'POST', body: JSON.stringify({ name: `Marketing smoke ${Date.now().toString(36)}` }) });
cookie = res.cookie || cookie;
res = await api('/api/orchestration/sessions/create', cookie, { method: 'POST', body: JSON.stringify({ name: 'Marketing genérico' }) });
const sessionId = res.body.sessionId;
for (const [key, values] of [
  ['identity', ['Avril Systems', 'Avril Lab']],
  ['website', ['https://avril.systems']],
  ['value_proposition', ['Infraestructura para la empresa agéntica; Avril Lab permite experimentar con agentes sin administrar infraestructura.']],
  ['ideal_customer', ['Desarrolladores y AI builders interesados en experimentar con agentes.']],
]) {
  await api('/api/orchestration/blueprint', cookie, { method: 'POST', body: JSON.stringify({ action: 'save', key, values, status: key === 'identity' ? 'confirmed' : 'researched' }) });
}
res = await api('/api/orchestration/agents/native', cookie, { method: 'POST', body: JSON.stringify({ sessionId, kind: 'marketing' }) });
assert.equal(res.status, 200);
res = await api('/api/chat/respond', cookie, {
  method: 'POST',
  body: JSON.stringify({
    sessionId,
    agentKey: 'marketing',
    model: 'auto',
    message: 'Analizá el Company Blueprint y devolvé 3 riesgos de mensaje para la allowlist de Avril Lab. No escribas, no publiques y no contactes a nadie.',
  }),
});
assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
const calls = Array.isArray(res.body?.toolCalls) ? res.body.toolCalls : [];
const forbidden = new Set(['data_upsert_record', 'invoke_extension', 'assign_activity', 'delegate_to_agent', 'send_agent_message']);
assert.ok(calls.every((call) => !forbidden.has(call.tool)), JSON.stringify(calls));
assert.ok(String(res.body?.reply ?? '').trim().length > 20, 'respuesta vacía');
console.log(`PASS  Marketing genérico ejecutó ${calls.map((call) => call.tool).join(', ') || 'solo texto'} sin acciones externas`);
