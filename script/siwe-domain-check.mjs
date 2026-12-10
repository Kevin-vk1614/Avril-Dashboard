import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowedSiweDomains,
  assertAllowedSiweDomain,
  getSiweChainId,
  getSiweStatement,
  resolveSiweDomain,
} from '../src/lib/siwe/domain.ts';

const KEYS = ['NEXT_PUBLIC_APP_URL', 'SIWE_ALLOWED_DOMAINS', 'SIWE_CHAIN_ID', 'SIWE_STATEMENT'];
const ORIGINAL = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

function reset() {
  for (const key of KEYS) {
    const original = ORIGINAL[key];
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
}

test('dominio permitido: app URL, extra y localhost en dev', () => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.avril.life';
  process.env.SIWE_ALLOWED_DOMAINS = 'staging.avril.life, otro.example';
  const hosts = allowedSiweDomains();
  assert.equal(hosts.has('app.avril.life'), true);
  assert.equal(hosts.has('staging.avril.life'), true);
  assert.equal(hosts.has('otro.example'), true);
  assert.equal(hosts.has('evil.example'), false);
  assert.equal(hosts.has('localhost:3000'), true);
  reset();
});

test('assertAllowedSiweDomain acepta permitidos y rechaza el resto', () => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.avril.life';
  assert.doesNotThrow(() => assertAllowedSiweDomain('APP.avril.life'));
  assert.throws(() => assertAllowedSiweDomain('evil.example'), /SIWE_DOMAIN_NOT_ALLOWED/);
  reset();
});

test('en dev el mensaje usa el host real, no la URL de producción', () => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.avril.life';
  const req = new Request('http://localhost:3000/api/auth/nonce', { headers: { host: 'localhost:3000' } });
  assert.equal(resolveSiweDomain(req), 'localhost:3000');
  reset();
});

test('chain y statement tienen defaults estables', () => {
  reset();
  assert.equal(getSiweChainId(), 42220);
  assert.equal(getSiweStatement(), 'Sign in to Avril Dashboard');
  process.env.SIWE_CHAIN_ID = '44787';
  process.env.SIWE_STATEMENT = 'Entrar a Avril';
  assert.equal(getSiweChainId(), 44787);
  assert.equal(getSiweStatement(), 'Entrar a Avril');
  reset();
});
