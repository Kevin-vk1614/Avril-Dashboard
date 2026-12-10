import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeMcpUrl,
  isForbiddenIp,
  resolveSafeMcpEndpoint,
  safeMcpTransport,
} from '../src/lib/mcpSecurity.ts';

test('bloquea IPv4/IPv6 privadas, loopback, link-local y reservadas', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
  ]) {
    assert.equal(isForbiddenIp(ip), true, ip);
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111']) {
    assert.equal(isForbiddenIp(ip), false, ip);
  }
});

test('endpoint MCP: HTTPS, sin userinfo/query/hash ni hosts locales', () => {
  assert.ok(assertSafeMcpUrl('https://mcp.exa.ai/mcp'));
  for (const raw of [
    'http://mcp.exa.ai/mcp',
    'https://user:pass@mcp.exa.ai/mcp',
    'https://mcp.exa.ai/mcp?token=abc',
    'https://mcp.exa.ai/mcp#fragment',
    'https://localhost/mcp',
    'https://foo.localhost/mcp',
    'https://foo.local/mcp',
    'not-a-url',
  ]) {
    assert.throws(() => assertSafeMcpUrl(raw), undefined, raw);
  }
});

test('resuelve Exa a una IP pública validada y pinneable', async () => {
  const resolved = await resolveSafeMcpEndpoint('https://mcp.exa.ai/mcp');
  assert.equal(resolved.url.hostname, 'mcp.exa.ai');
  assert.ok(resolved.family === 4 || resolved.family === 6);
  assert.equal(isForbiddenIp(resolved.address), false, resolved.address);
});

test('rechaza un host que resuelve a loopback', async () => {
  await assert.rejects(() => resolveSafeMcpEndpoint('https://localhost/mcp'));
});

test('el transporte rechaza una IP privada literal antes de conectar', async () => {
  await assert.rejects(
    () => safeMcpTransport('https://127.0.0.1/mcp', { method: 'POST', body: '{}' }),
    /IP privada|privada o reservada/,
  );
});
