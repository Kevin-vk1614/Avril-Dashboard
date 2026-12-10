/**
 * Pruebas deterministas del fetch web (P4): SSRF, redirecciones, tamaño y
 * conversión a texto. No tocan la red: se inyectan `fetch` y `lookup`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FetchBlockedError,
  extractTitle,
  fetchPublicUrl,
  htmlToText,
  isPrivateOrLoopbackIp,
  validatePublicUrl,
} from '../src/lib/webFetch.ts';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const privateLookup = async () => [{ address: '10.0.0.7', family: 4 }];

test('isPrivateOrLoopbackIp cubre rangos privados, loopback, link-local, CGNAT y IPv6', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.5', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', 'fe80::1', 'fd00::1']) {
    assert.equal(isPrivateOrLoopbackIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '93.184.216.34', '172.32.0.1', '2606:4700::1111']) {
    assert.equal(isPrivateOrLoopbackIp(ip), false, ip);
  }
});

test('validatePublicUrl bloquea protocolos, credenciales, puertos y hosts internos', async () => {
  assert.equal((await validatePublicUrl('file:///etc/passwd', { lookup: publicLookup })).ok, false);
  assert.equal((await validatePublicUrl('https://user:pass@example.com/', { lookup: publicLookup })).ok, false);
  assert.equal((await validatePublicUrl('https://example.com:8080/', { lookup: publicLookup })).ok, false);
  assert.equal((await validatePublicUrl('http://localhost/', { lookup: publicLookup })).ok, false);
  assert.equal((await validatePublicUrl('http://api.local/', { lookup: publicLookup })).ok, false);
  assert.equal((await validatePublicUrl('http://192.168.0.10/', { lookup: publicLookup })).ok, false);
  assert.equal((await validatePublicUrl('https://example.com/', { lookup: publicLookup })).ok, true);
});

test('validatePublicUrl rechaza un dominio que resuelve a IP privada (DNS rebinding)', async () => {
  const result = await validatePublicUrl('https://interno.example/', { lookup: privateLookup });
  assert.equal(result.ok, false);
  assert.match(result.error, /anti-SSRF/);
});

test('allowlist opcional por dominio', async () => {
  const allowed = await validatePublicUrl('https://example.com/', { lookup: publicLookup, allowedDomains: 'example.com' });
  assert.equal(allowed.ok, true);
  const blocked = await validatePublicUrl('https://otro.com/', { lookup: publicLookup, allowedDomains: 'example.com' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /allowlist/);
});

test('una redirección hacia IP privada se bloquea antes de seguirla', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
  };

  await assert.rejects(
    () => fetchPublicUrl({ url: 'https://example.com/' }, { fetchImpl, lookup: publicLookup }),
    (error) => error instanceof FetchBlockedError && error.code === 'url_blocked',
  );
  assert.equal(calls.length, 1, 'no debe hacerse la segunda petición');
});

test('más de 3 redirecciones se rechaza', async () => {
  const fetchImpl = async () => new Response(null, { status: 302, headers: { location: 'https://example.com/next' } });
  await assert.rejects(
    () => fetchPublicUrl({ url: 'https://example.com/' }, { fetchImpl, lookup: publicLookup }),
    (error) => error.code === 'too_many_redirects',
  );
});

test('seguimiento de una redirección pública válida', async () => {
  const visited = [];
  const fetchImpl = async (url) => {
    visited.push(String(url));
    if (visited.length === 1) {
      return new Response(null, { status: 301, headers: { location: 'https://example.com/final' } });
    }
    return new Response('<html><head><title>Final</title></head><body><p>Hola</p></body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  };
  const result = await fetchPublicUrl({ url: 'https://example.com/' }, { fetchImpl, lookup: publicLookup });
  assert.equal(result.redirects, 1);
  assert.equal(result.finalUrl, 'https://example.com/final');
  assert.equal(result.title, 'Final');
  assert.match(result.text, /Hola/);
  assert.deepEqual(visited, ['https://example.com/', 'https://example.com/final']);
});

test('tope de bytes: corta la lectura y marca truncated', async () => {
  const big = 'x'.repeat(200_000);
  const fetchImpl = async () =>
    new Response(big, { status: 200, headers: { 'content-type': 'text/plain' } });
  const result = await fetchPublicUrl({ url: 'https://example.com/', maxBytes: 2048, maxChars: 1000 }, { fetchImpl, lookup: publicLookup });
  assert.equal(result.truncated, true);
  assert.ok(result.bytes <= 8192, `bytes=${result.bytes}`);
  assert.ok(result.text.length <= 1000);
});

test('rechaza tipos de contenido no textuales', async () => {
  const fetchImpl = async () =>
    new Response(new Uint8Array([0, 1, 2]), { status: 200, headers: { 'content-type': 'image/png' } });
  await assert.rejects(
    () => fetchPublicUrl({ url: 'https://example.com/' }, { fetchImpl, lookup: publicLookup }),
    (error) => error.code === 'unsupported_content_type',
  );
});

test('htmlToText y extractTitle', () => {
  const html = '<html><head><title>  Título &amp; más </title></head><body><script>x()</script><h1>Hola</h1><p>mundo</p></body></html>';
  assert.equal(extractTitle(html), 'Título & más');
  const text = htmlToText(html);
  assert.doesNotMatch(text, /x\(\)/);
  assert.match(text, /Hola mundo/);
});
