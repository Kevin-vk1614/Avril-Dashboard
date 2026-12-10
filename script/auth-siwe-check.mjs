/**
 * Prueba E2E de SIWE (F1) contra el dev server:
 * challenge emitido por el servidor, firma, sesión, y los rechazos que
 * importan (replay de nonce, firma de otra wallet, dominio ajeno, mensaje viejo).
 *
 * Uso: node script/auth-siwe-check.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { SiweMessage } from 'siwe';

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');

const results = [];
const pass = (name, detail = '') => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, error) => {
  results.push({ name, ok: false });
  console.log(`FAIL  ${name} — ${error?.message ?? error}`);
};

const walletA = Wallet.createRandom();
const walletB = Wallet.createRandom();
const addressA = walletA.address.toLowerCase();

async function getNonce(address) {
  const res = await fetch(`${BASE}/api/auth/nonce?address=${address}`, { cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function postSession(payload, cookie) {
  const res = await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  const setCookie = res.headers.getSetCookie?.() ?? [];
  return { status: res.status, body, setCookie };
}

// 1. El servidor emite un mensaje EIP-4361 completo.
const issued = await getNonce(addressA);
if (issued.status === 200 && typeof issued.body.message === 'string') {
  const message = issued.body.message;
  const checks = {
    'EIP-4361': message.includes('wants you to sign in with your Ethereum account:'),
    'chain 42220': message.includes('Chain ID: 42220'),
    'URI': /URI: https?:\/\//.test(message),
    'Version: 1': message.includes('Version: 1'),
    'nonce': /Nonce: [a-f0-9]{32}/.test(message),
    'issuedAt': /Issued At: /.test(message),
    'expiration': /Expiration Time: /.test(message),
  };
  const missing = Object.entries(checks).filter(([, ok]) => !ok).map(([key]) => key);
  if (missing.length === 0) pass('Challenge EIP-4361 completo', issued.body.domain);
  else fail('Challenge EIP-4361 completo', new Error(`faltan: ${missing.join(', ')}`));
} else {
  fail('Challenge EIP-4361 completo', new Error(`status ${issued.status}`));
}

// 2. Firma correcta → sesión.
const signature = await walletA.signMessage(issued.body.message);
const login = await postSession({ message: issued.body.message, signature, authProvider: 'injected' });
const cookieHeader = login.setCookie.find((value) => value.startsWith('ad_session='));
if (login.status === 200 && cookieHeader) {
  const flagsOk = /HttpOnly/i.test(cookieHeader) && /SameSite=Lax/i.test(cookieHeader);
  pass('Login SIWE crea sesión', flagsOk ? 'HttpOnly + SameSite=Lax' : 'cookie sin flags esperados');
  if (!flagsOk) fail('Flags de cookie', new Error(cookieHeader.slice(0, 120)));
} else {
  fail('Login SIWE crea sesión', new Error(`status ${login.status} body=${JSON.stringify(login.body)}`));
}
const cookie = cookieHeader ? cookieHeader.split(';')[0] : '';

// 3. La sesión se puede leer y corresponde a la wallet.
const me = await fetch(`${BASE}/api/auth/session`, { headers: { cookie }, cache: 'no-store' });
const meBody = await me.json().catch(() => ({}));
if (meBody.ok === true && meBody.address === addressA) pass('Sesión legible', meBody.authProvider ?? '—');
else fail('Sesión legible', new Error(JSON.stringify(meBody)));

// 4. Replay del mismo mensaje → 401 (nonce consumido).
const replay = await postSession({ message: issued.body.message, signature });
if (replay.status === 401) pass('Replay del nonce rechazado', replay.body.error);
else fail('Replay del nonce rechazado', new Error(`status ${replay.status}`));

// 5. Firma de otra wallet → 401.
const issued2 = await getNonce(addressA);
const wrongSignature = await walletB.signMessage(issued2.body.message);
const wrongSigner = await postSession({ message: issued2.body.message, signature: wrongSignature });
if (wrongSigner.status === 401) pass('Firma de otra wallet rechazada', wrongSigner.body.error);
else fail('Firma de otra wallet rechazada', new Error(`status ${wrongSigner.status}`));

// 6. Dominio ajeno → 401.
const issued3 = await getNonce(addressA);
const evil = new SiweMessage({
  domain: 'evil.example',
  address: walletA.address,
  statement: 'Sign in to Avril Dashboard',
  uri: 'https://evil.example',
  version: '1',
  chainId: 42220,
  nonce: issued3.body.nonce,
  issuedAt: new Date().toISOString(),
  expirationTime: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
}).prepareMessage();
const evilSignature = await walletA.signMessage(evil);
const evilAttempt = await postSession({ message: evil, signature: evilSignature });
if (evilAttempt.status === 401) pass('Dominio ajeno rechazado', evilAttempt.body.error);
else fail('Dominio ajeno rechazado', new Error(`status ${evilAttempt.status}`));

// 7. Mensaje con issuedAt viejo → 401.
const issued4 = await getNonce(addressA);
const stale = new SiweMessage({
  domain: issued4.body.domain,
  address: walletA.address,
  statement: 'Sign in to Avril Dashboard',
  uri: `http://${issued4.body.domain}`,
  version: '1',
  chainId: 42220,
  nonce: issued4.body.nonce,
  issuedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  expirationTime: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
}).prepareMessage();
const staleSignature = await walletA.signMessage(stale);
const staleAttempt = await postSession({ message: stale, signature: staleSignature });
if (staleAttempt.status === 401) pass('Mensaje viejo rechazado', staleAttempt.body.error);
else fail('Mensaje viejo rechazado', new Error(`status ${staleAttempt.status}`));

// 8. Sin cookie no hay sesión.
const anonymous = await fetch(`${BASE}/api/auth/session`, { cache: 'no-store' });
const anonymousBody = await anonymous.json().catch(() => ({}));
if (anonymousBody.ok === false) pass('Sin cookie no hay sesión');
else fail('Sin cookie no hay sesión', new Error(JSON.stringify(anonymousBody)));

const failures = results.filter((row) => !row.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
process.exit(failures.length === 0 ? 0 : 1);
