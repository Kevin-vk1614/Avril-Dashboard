/**
 * Fetch web de solo lectura (P4), inspirado en la validación anti-SSRF de Iván
 * (PR #9, `src/modules/agents/s01Extensions.ts`).
 *
 * Se reutiliza su parte útil (validación de protocolo, hosts internos, IP
 * privadas, resolución DNS y allowlist opcional por dominio) y se descarta la
 * ejecución vía MCP stdio, que queda fuera de esta integración.
 *
 * Restricciones que se conservan y se refuerzan:
 * - Solo http/https, sin credenciales embebidas y solo puertos 80/443.
 * - Bloqueo de localhost, .local, .internal y de IP literal privada/loopback.
 * - Resolución DNS: si CUALQUIER registro cae en rango privado, se bloquea.
 * - Redirecciones manuales: cada salto se revalida (máximo 3).
 * - Tope de bytes leídos y tope de caracteres devueltos.
 * - Timeout con AbortSignal.
 *
 * Sin dependencias de Next: lo usa el worker.
 */

import * as dns from 'node:dns';
import * as net from 'node:net';

export type UrlValidation = { ok: true; url: URL } | { ok: false; error: string };

const MAX_REDIRECTS = 3;
const MAX_LINKS = 50;
const MAX_LINK_TEXT_CHARS = 200;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_MAX_CHARS = 8_000;
const ALLOWED_PORTS = new Set(['', '80', '443']);
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export function isPrivateOrLoopbackIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();

  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('fe80')) return true;

  const ipv4 = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (!net.isIPv4(ipv4)) return false;

  const [a, b] = ipv4.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

function allowedDomainList(explicit?: string): string[] {
  const raw = explicit ?? process.env.SWARMY_FETCH_ALLOWED_DOMAINS ?? '';
  return raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

export async function validatePublicUrl(
  rawUrl: string,
  options: { allowedDomains?: string; lookup?: typeof dns.promises.lookup } = {},
): Promise<UrlValidation> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl ?? '').trim());
  } catch {
    return { ok: false, error: 'URL inválida: debe incluir http:// o https://.' };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, error: `Protocolo no autorizado (${parsed.protocol}).` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL no autorizada: credenciales embebidas.' };
  }
  if (!ALLOWED_PORTS.has(parsed.port)) {
    return { ok: false, error: `Puerto no autorizado (${parsed.port}). Solo 80 y 443.` };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) return { ok: false, error: 'URL sin host.' };

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { ok: false, error: `Acceso bloqueado (anti-SSRF): host interno (${hostname}).` };
  }
  if (net.isIP(hostname) && isPrivateOrLoopbackIp(hostname)) {
    return { ok: false, error: `Acceso bloqueado (anti-SSRF): IP privada (${hostname}).` };
  }

  const allowlist = allowedDomainList(options.allowedDomains);
  if (allowlist.length > 0) {
    const allowed = allowlist.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
    if (!allowed) {
      return { ok: false, error: `Dominio fuera de la allowlist (${hostname}).` };
    }
  }

  const lookup = options.lookup ?? dns.promises.lookup;
  try {
    const records = await lookup(hostname, { all: true });
    for (const record of records) {
      if (isPrivateOrLoopbackIp(record.address)) {
        return {
          ok: false,
          error: `Acceso bloqueado (anti-SSRF): ${hostname} resuelve a ${record.address}.`,
        };
      }
    }
  } catch {
    return { ok: false, error: `No se pudo resolver el dominio (${hostname}).` };
  }

  return { ok: true, url: parsed };
}

const TEXTUAL_CONTENT = /^(text\/|application\/(json|xml|xhtml\+xml|ld\+json))/i;

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/** Convierte HTML en texto plano legible. Deliberadamente simple: sin parser. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return null;
  const title = decodeEntities(match[1]).replace(/\s+/g, ' ').trim();
  return title ? title.slice(0, 200) : null;
}

function firstHref(attributes: string): string | null {
  const match = attributes.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? '').trim() : null;
}

function pageBaseUrl(html: string, finalUrl: string): string {
  const match = html.match(/<base\b([^>]*)>/i);
  if (!match) return finalUrl;
  const href = firstHref(match[1]);
  if (!href) return finalUrl;
  try {
    const base = new URL(href, finalUrl);
    return base.protocol === 'http:' || base.protocol === 'https:' ? base.toString() : finalUrl;
  } catch {
    return finalUrl;
  }
}

/**
 * Extrae anchors estáticos del HTML. No ejecuta JavaScript ni sigue enlaces.
 * Los relativos se resuelven contra <base> o contra la URL final.
 */
export function extractLinks(html: string, finalUrl: string): ExtractedLink[] {
  const base = pageBaseUrl(html, finalUrl);
  let origin: string;
  try {
    origin = new URL(finalUrl).origin;
  } catch {
    origin = '';
  }
  const seen = new Set<string>();
  const links: ExtractedLink[] = [];
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    if (links.length >= MAX_LINKS) break;
    const href = firstHref(match[1]);
    if (!href) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    if (resolved.port && resolved.port !== '80' && resolved.port !== '443') continue;
    if (resolved.username || resolved.password) continue;
    resolved.hash = '';
    if (
      resolved.hostname === 'localhost' ||
      resolved.hostname.endsWith('.localhost') ||
      resolved.hostname.endsWith('.local') ||
      resolved.hostname.endsWith('.internal') ||
      isPrivateOrLoopbackIp(resolved.hostname)
    ) {
      continue;
    }
    const absolute = resolved.toString();
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    const text = htmlToText(match[2]).slice(0, MAX_LINK_TEXT_CHARS).trim();
    links.push({
      url: absolute,
      text: text || absolute,
      internal: origin ? resolved.origin === origin : false,
    });
  }
  return links;
}

export type ExtractedLink = {
  url: string;
  text: string;
  internal: boolean;
};

export type FetchResult = {
  requestedUrl: string;
  status: number;
  finalUrl: string;
  contentType: string;
  bytes: number;
  truncated: boolean;
  title: string | null;
  text: string;
  redirects: number;
  links: ExtractedLink[];
};

export class FetchBlockedError extends Error {
  code: string;
  requestedUrl?: string;
  finalUrl?: string;
  status?: number | null;
  constructor(
    code: string,
    message: string,
    details: { requestedUrl?: string; finalUrl?: string; status?: number | null } = {},
  ) {
    super(message);
    this.name = 'FetchBlockedError';
    this.code = code;
    this.requestedUrl = details.requestedUrl;
    this.finalUrl = details.finalUrl;
    this.status = details.status;
  }
}

/**
 * Descarga una URL pública con redirecciones manuales y revalidadas.
 * `deps` permite inyectar `fetch` y `lookup` en pruebas sin cambiar el comportamiento.
 */
export async function fetchPublicUrl(
  input: { url: string; maxChars?: number; maxBytes?: number; timeoutMs?: number; allowedDomains?: string },
  deps: {
    fetchImpl?: typeof fetch;
    lookup?: typeof dns.promises.lookup;
  } = {},
): Promise<FetchResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const requestedUrl = String(input.url ?? '').trim();
  const timeoutMs = Math.max(1_000, Math.min(30_000, input.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const maxBytes = Math.max(1_024, Math.min(2 * 1024 * 1024, input.maxBytes ?? DEFAULT_MAX_BYTES));
  const maxChars = Math.max(200, Math.min(50_000, input.maxChars ?? DEFAULT_MAX_CHARS));

  let current = input.url;
  let redirects = 0;
  const signal = AbortSignal.timeout(timeoutMs);

  for (;;) {
    const validation = await validatePublicUrl(current, {
      allowedDomains: input.allowedDomains,
      lookup: deps.lookup,
    });
    if (!validation.ok) {
      throw new FetchBlockedError('url_blocked', validation.error, {
        requestedUrl,
        finalUrl: current,
        status: null,
      });
    }

    let response: Response;
    try {
      response = await fetchImpl(validation.url, {
        redirect: 'manual',
        signal,
        headers: {
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          'user-agent': 'AvrilDashboard/1.0 (+fetch capability)',
        },
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'AbortError';
      throw new FetchBlockedError(
        timedOut ? 'timeout' : 'network_error',
        timedOut
          ? 'La lectura excedió el tiempo máximo.'
          : error instanceof Error
            ? error.message
            : 'No se pudo completar la lectura.',
        {
          requestedUrl,
          finalUrl: validation.url.toString(),
          status: null,
        },
      );
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new FetchBlockedError('redirect_without_location', 'Redirección sin Location.', {
          requestedUrl,
          finalUrl: validation.url.toString(),
          status: response.status,
        });
      }
      if (redirects >= MAX_REDIRECTS) {
        throw new FetchBlockedError('too_many_redirects', `Más de ${MAX_REDIRECTS} redirecciones.`, {
          requestedUrl,
          finalUrl: validation.url.toString(),
          status: response.status,
        });
      }
      redirects += 1;
      current = new URL(location, validation.url).toString();
      continue;
    }

    if (!response.ok) {
      throw new FetchBlockedError('http_error', `El servidor respondió ${response.status}.`, {
        requestedUrl,
        finalUrl: validation.url.toString(),
        status: response.status,
      });
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !TEXTUAL_CONTENT.test(contentType)) {
      throw new FetchBlockedError('unsupported_content_type', `Tipo de contenido no permitido (${contentType}).`, {
        requestedUrl,
        finalUrl: validation.url.toString(),
        status: response.status,
      });
    }

    let received = 0;
    let truncated = false;
    const chunks: Uint8Array[] = [];
    const reader = response.body?.getReader();
    if (reader) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          if (received + value.byteLength > maxBytes) {
            truncated = true;
            const remaining = Math.max(0, maxBytes - received);
            if (remaining > 0) chunks.push(value.subarray(0, remaining));
            received = maxBytes;
            await reader.cancel().catch(() => {});
            break;
          }
          received += value.byteLength;
          chunks.push(value);
        }
      } catch (error) {
        throw new FetchBlockedError(
          'read_error',
          error instanceof Error ? error.message : 'No se pudo leer el cuerpo de la respuesta.',
          {
            requestedUrl,
            finalUrl: validation.url.toString(),
            status: response.status,
          },
        );
      }
    }

    const combined = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const raw = new TextDecoder('utf-8', { fatal: false }).decode(combined);
    const isHtml = /html/i.test(contentType);
    const text = (isHtml ? htmlToText(raw) : raw.replace(/\s+/g, ' ').trim()).slice(0, maxChars);
    const links = isHtml ? extractLinks(raw, validation.url.toString()) : [];

    return {
      requestedUrl,
      status: response.status,
      finalUrl: validation.url.toString(),
      contentType,
      bytes: received,
      truncated: truncated || text.length >= maxChars,
      title: isHtml ? extractTitle(raw) : null,
      text,
      redirects,
      links,
    };
  }
}
