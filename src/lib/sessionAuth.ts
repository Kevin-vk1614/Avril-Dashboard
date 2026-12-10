import crypto from 'crypto';

const NONCE_COOKIE = 'ad_nonce';
const SESSION_COOKIE = 'ad_session';

export type OrgRole = 'owner' | 'admin' | 'operator' | 'viewer';

export type SessionPayload = {
  address: string;
  human: boolean;
  exp: number;
  /** Versión del esquema de sesión. v2 = emitida tras SIWE (F1). */
  v: 2;
  /** Proveedor que produjo la firma; metadato, no lógica. */
  authProvider?: 'waap' | 'injected' | 'privy' | 'thirdweb' | 'external' | null;
  /** Organización activa (F4). El isolation por organización sale de aquí. */
  organizationId?: string | null;
  role?: OrgRole | null;
  plan?: string;
  luckIdeaId?: string;
};

function b64url(input: string) {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function fromB64url(input: string) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function parseCookies(req: Request) {
  const raw = req.headers.get('cookie') || '';
  return raw.split(';').reduce<Record<string, string>>((acc, part) => {
    const [k, ...rest] = part.trim().split('=');
    if (!k) return acc;
    acc[k] = decodeURIComponent(rest.join('='));
    return acc;
  }, {});
}

function getSecret() {
  return process.env.DASHBOARD_SESSION_SECRET || '';
}

function sign(value: string) {
  const secret = getSecret();
  if (!secret) return null;
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

export function hasSessionSecret() {
  return !!getSecret();
}

export function makeNonce() {
  return crypto.randomBytes(16).toString('hex');
}

export function getNonceFromRequest(req: Request) {
  const cookies = parseCookies(req);
  return cookies[NONCE_COOKIE] || null;
}

export function buildNonceCookie(nonce: string) {
  return `${NONCE_COOKIE}=${encodeURIComponent(nonce)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`;
}

export function clearNonceCookie() {
  return `${NONCE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function createSessionToken(
  address: string,
  options?: {
    human?: boolean;
    plan?: string;
    luckIdeaId?: string;
    exp?: number;
    authProvider?: SessionPayload['authProvider'];
    organizationId?: string | null;
    role?: OrgRole | null;
  }
) {
  const payload: SessionPayload = {
    address: address.toLowerCase(),
    human: options?.human === true,
    v: 2,
    exp: options?.exp ?? Date.now() + 1000 * 60 * 60 * 12,
    ...(options?.authProvider ? { authProvider: options.authProvider } : {}),
    ...(options?.organizationId ? { organizationId: options.organizationId } : {}),
    ...(options?.role ? { role: options.role } : {}),
    ...(options?.plan ? { plan: options.plan } : {}),
    ...(options?.luckIdeaId ? { luckIdeaId: options.luckIdeaId } : {}),
  };
  const body = b64url(JSON.stringify(payload));
  const sig = sign(body);
  if (!sig) return null;
  return `${body}.${sig}`;
}

export function buildSessionCookie(token: string) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function readSession(req: Request): SessionPayload | null {
  const cookies = parseCookies(req);
  return readSessionToken(cookies[SESSION_COOKIE]);
}

/** Verifica un token de sesión ya extraído (cookies() de Next o una cabecera). */
export function readSessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;

  const [body, sig] = token.split('.');
  if (!body || !sig) return null;

  const expected = sign(body);
  if (!expected) return null;

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(fromB64url(body)) as SessionPayload;
    if (!parsed?.address || typeof parsed.exp !== 'number') return null;
    // v1 (nonce sin mensaje EIP-4361) queda invalidada a propósito.
    if (parsed.v !== 2) return null;
    if (Date.now() > parsed.exp) return null;
    return { ...parsed, human: parsed.human === true };
  } catch {
    return null;
  }
}

export function refreshSessionToken(session: SessionPayload, patch: Partial<Pick<SessionPayload, 'plan' | 'luckIdeaId' | 'human'>>) {
  return createSessionToken(session.address, {
    human: patch.human ?? session.human,
    plan: patch.plan ?? session.plan,
    luckIdeaId: patch.luckIdeaId ?? session.luckIdeaId,
    authProvider: session.authProvider ?? undefined,
    organizationId: session.organizationId ?? undefined,
    role: session.role ?? undefined,
    exp: session.exp,
  });
}

export function requireSession(req: Request) {
  return !!readSession(req);
}

export function requireOwnerSession(req: Request) {
  const owner = (process.env.NEXT_PUBLIC_OWNER_WALLET || '').toLowerCase();
  const session = readSession(req);
  if (!session) return false;
  if (!owner) return true;
  return session.address === owner;
}

export function requireHumanSession(req: Request) {
  const session = readSession(req);
  return !!session?.human;
}

export { NONCE_COOKIE, SESSION_COOKIE };
