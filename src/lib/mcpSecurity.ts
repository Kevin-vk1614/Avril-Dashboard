/**
 * Seguridad de endpoints MCP.
 *
 * El endpoint lo elige un admin de organización, así que no podemos confiar en
 * la URL. Este módulo:
 *   - exige HTTPS y rechaza userinfo/query/hash;
 *   - resuelve DNS una vez y valida TODAS las IPs;
 *   - conecta a la IP validada (lookup pinneado), conservando SNI/Host;
 *   - no sigue redirects;
 *   - limita tamaño y tiempo de respuesta.
 *
 * El pinneo de IP es lo que evita DNS rebinding: aunque el DNS cambie entre la
 * validación y la conexión, el socket usa la IP que ya validamos.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

export class McpSecurityError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'McpSecurityError';
    this.code = code;
  }
}

export type McpHttpResponse = {
  ok: boolean;
  status: number;
  headers: Headers;
  text(): Promise<string>;
};

export type McpTransport = (url: string, init: RequestInit) => Promise<McpHttpResponse>;

const MAX_RESPONSE_BYTES = 2_000_000;
const DEFAULT_TIMEOUT_MS = 30_000;

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function inCidr4(ip: number, base: string, bits: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ip & mask) === (baseInt & mask);
}

/** Reserved/private/loopback/link-local/multicast IPv4. */
function isForbiddenIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return true;
  return [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ].some(([base, bits]) => inCidr4(value, String(base), Number(bits)));
}

/** Reserved/private/loopback/link-local/multicast IPv6. */
function isForbiddenIpv6(raw: string): boolean {
  const ip = raw.toLowerCase().split('%')[0];
  if (ip === '::' || ip === '::1') return true;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isForbiddenIpv4(mapped[1]);
  const first = ip.split(':')[0] ?? '';
  if (/^f[cd]/.test(first)) return true; // fc00::/7 unique local
  if (/^fe[89ab]/.test(first)) return true; // fe80::/10 link local
  if (/^ff/.test(first)) return true; // multicast
  if (ip.startsWith('2001:db8:')) return true; // documentation
  if (ip.startsWith('2001:10:')) return true; // ORCHID
  if (ip.startsWith('2002:')) return true; // 6to4
  if (ip.startsWith('64:ff9b:')) return true; // NAT64 (may embed private v4)
  return false;
}

export function isForbiddenIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isForbiddenIpv4(ip);
  if (family === 6) return isForbiddenIpv6(ip);
  return true;
}

export function assertSafeMcpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new McpSecurityError('INVALID_ENDPOINT', 'El endpoint MCP no es una URL válida.');
  }
  if (url.protocol !== 'https:') throw new McpSecurityError('INSECURE_ENDPOINT', 'El endpoint MCP debe usar HTTPS.');
  if (url.username || url.password) throw new McpSecurityError('ENDPOINT_CREDENTIALS', 'El endpoint no puede incluir credenciales.');
  if (url.search || url.hash) throw new McpSecurityError('ENDPOINT_QUERY', 'El endpoint no puede incluir query ni fragmento.');
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new McpSecurityError('PRIVATE_HOST', 'El endpoint apunta a un host local.');
  }
  return url;
}

export type ResolvedMcpEndpoint = {
  url: URL;
  address: string;
  family: 4 | 6;
};

/** Resuelve una sola vez y devuelve una IP pública validada. */
export async function resolveSafeMcpEndpoint(raw: string): Promise<ResolvedMcpEndpoint> {
  const url = assertSafeMcpUrl(raw);
  const literalFamily = isIP(url.hostname);
  let addresses: Array<{ address: string; family: number }>;
  if (literalFamily) {
    addresses = [{ address: url.hostname, family: literalFamily }];
  } else {
    try {
      addresses = await dnsLookup(url.hostname, { all: true, verbatim: true });
    } catch {
      throw new McpSecurityError('DNS_FAILED', 'No se pudo resolver el host del endpoint MCP.');
    }
  }
  if (!addresses.length) throw new McpSecurityError('DNS_EMPTY', 'El host del endpoint MCP no resolvió.');
  // Si cualquier respuesta es privada, se rechaza: no elegimos "la pública"
  // entre una mezcla, porque eso facilita rebinding y configuraciones ambiguas.
  for (const entry of addresses) {
    if (isForbiddenIp(entry.address)) {
      throw new McpSecurityError('PRIVATE_IP', 'El endpoint MCP resuelve a una IP privada o reservada.');
    }
  }
  const ipv4 = addresses.find((entry) => entry.family === 4);
  const chosen = ipv4 ?? addresses[0];
  return {
    url,
    address: chosen.address,
    family: chosen.family === 6 ? 6 : 4,
  };
}

/** Transporte HTTPS con IP pinneada; compatible con la forma de `fetch`. */
export const safeMcpTransport: McpTransport = async (rawUrl, init) => {
  const resolved = await resolveSafeMcpEndpoint(rawUrl);
  const { url, address, family } = resolved;
  const body = typeof init.body === 'string' ? init.body : '';
  const headers = new Headers(init.headers);
  headers.set('Host', url.host);
  if (body) headers.set('Content-Length', String(Buffer.byteLength(body)));

  return await new Promise<McpHttpResponse>((resolve, reject) => {
    let settled = false;
    const finishReject = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const request = httpsRequest(
      {
        protocol: 'https:',
        hostname: address,
        family,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: init.method ?? 'POST',
        headers: Object.fromEntries(headers.entries()),
        servername: url.hostname,
        rejectUnauthorized: true,
        // La IP ya está validada; el lookup no vuelve a consultar DNS.
        lookup: (_hostname, _options, callback) => callback(null, address, family),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            response.destroy();
            finishReject(new McpSecurityError('RESPONSE_TOO_LARGE', 'La respuesta MCP excede el tamaño permitido.'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          if (settled) return;
          settled = true;
          const text = Buffer.concat(chunks).toString('utf8');
          const status = response.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            headers: new Headers(
              Object.entries(response.headers).flatMap(([key, value]) =>
                value === undefined ? [] : [[key, Array.isArray(value) ? value.join(', ') : value]],
              ),
            ),
            text: async () => text,
          });
        });
        response.on('error', finishReject);
      },
    );

    const timer = setTimeout(() => {
      request.destroy();
      finishReject(new McpSecurityError('TIMEOUT', 'El endpoint MCP agotó el tiempo de conexión.'));
    }, DEFAULT_TIMEOUT_MS);
    request.on('close', () => clearTimeout(timer));
    request.on('error', finishReject);

    if (init.signal) {
      if (init.signal.aborted) {
        request.destroy();
        finishReject(new McpSecurityError('ABORTED', 'La solicitud MCP fue cancelada.'));
      } else {
        init.signal.addEventListener('abort', () => {
          request.destroy();
          finishReject(new McpSecurityError('ABORTED', 'La solicitud MCP fue cancelada.'));
        }, { once: true });
      }
    }

    if (body) request.write(body);
    request.end();
  });
};
