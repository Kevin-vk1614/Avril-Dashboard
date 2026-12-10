import { getAddress, isAddress, verifyMessage } from 'ethers';
import { SiweMessage } from 'siwe';
import { NextResponse } from 'next/server';
import { consumeNonce } from '@/src/lib/auth/nonceStore';
import {
  buildSessionCookie,
  clearSessionCookie,
  createSessionToken,
  hasSessionSecret,
  readSession,
} from '@/src/lib/sessionAuth';
import { listMyOrganizations } from '@/src/lib/organizationsServer';
import { assertAllowedSiweDomain } from '@/src/lib/siwe/domain';
import { isWalletProviderId, type WalletProviderId } from '@/src/lib/wallet/types';

const MAX_MESSAGE_AGE_MS = 10 * 60 * 1000;

type Body = {
  message?: string;
  signature?: string;
  authProvider?: string;
};

function unauthorized(error: string) {
  return NextResponse.json({ ok: false, error }, { status: 401 });
}

/**
 * Verifica un mensaje SIWE y mintea la sesión (F1).
 *
 * - Parsea con `siwe` (EIP-4361), pero recupera la firma con ethers:
 *   `SiweMessage.verify` rechaza firmas válidas de WaaP.
 * - El dominio debe estar en la allowlist del servidor.
 * - El nonce es de un solo uso y se consume aquí.
 */
export async function POST(req: Request) {
  if (!hasSessionSecret()) {
    return NextResponse.json(
      { ok: false, error: 'Missing DASHBOARD_SESSION_SECRET in server environment.' },
      { status: 500 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as Body;
  const message = (body.message ?? '').trim();
  const signature = (body.signature ?? '').trim();
  if (!message || !signature) {
    return NextResponse.json({ ok: false, error: 'message and signature are required.' }, { status: 400 });
  }

  let siwe: SiweMessage;
  try {
    siwe = new SiweMessage(message);
  } catch {
    return unauthorized('Invalid sign-in message format.');
  }

  try {
    assertAllowedSiweDomain(siwe.domain);
  } catch {
    return unauthorized('Sign-in domain is not allowed.');
  }

  if (!siwe.nonce) return unauthorized('Missing nonce in sign-in message.');
  if (!isAddress(siwe.address)) return unauthorized('Invalid address in sign-in message.');

  const issuedAt = Date.parse(siwe.issuedAt ?? '');
  if (!Number.isFinite(issuedAt) || Math.abs(Date.now() - issuedAt) > MAX_MESSAGE_AGE_MS) {
    return unauthorized('Sign-in message expired. Try again.');
  }
  if (siwe.expirationTime) {
    const expiration = Date.parse(siwe.expirationTime);
    if (Number.isFinite(expiration) && expiration <= Date.now()) {
      return unauthorized('Sign-in message expired. Try again.');
    }
  }

  let recovered: string;
  try {
    recovered = verifyMessage(message, signature);
  } catch {
    return unauthorized('Invalid signature format.');
  }

  if (getAddress(recovered) !== getAddress(siwe.address)) {
    return unauthorized('Signature does not match the wallet address.');
  }

  const consumed = await consumeNonce(siwe.address.toLowerCase(), siwe.nonce).catch(() => null);
  if (!consumed) {
    return NextResponse.json({ ok: false, error: 'Could not validate the sign-in nonce.' }, { status: 503 });
  }
  if (!consumed.ok) {
    return unauthorized(consumed.reason === 'expired' ? 'Sign-in expired. Try again.' : 'Unknown or reused nonce.');
  }

  const authProvider: WalletProviderId | null = isWalletProviderId(body.authProvider) ? body.authProvider : null;

  // Organización activa: la primera membresía de la wallet (si existe).
  let activeOrganizationId: string | null = null;
  let activeRole: 'owner' | 'admin' | 'operator' | 'viewer' | null = null;
  try {
    const organizations = await listMyOrganizations(recovered.toLowerCase());
    if (organizations.length > 0) {
      activeOrganizationId = organizations[0].organizationId;
      activeRole = organizations[0].role;
    }
  } catch {
    // Si Convex no responde, la sesión se emite sin organización y la UI pedirá elegir.
  }

  const token = createSessionToken(recovered, { authProvider, organizationId: activeOrganizationId, role: activeRole });
  if (!token) {
    return NextResponse.json({ ok: false, error: 'Session secret missing.' }, { status: 500 });
  }

  const res = NextResponse.json({ ok: true, address: recovered.toLowerCase(), authProvider });
  res.headers.append('Set-Cookie', buildSessionCookie(token));
  return res;
}

export async function GET(req: Request) {
  const session = readSession(req);
  if (!session) return NextResponse.json({ ok: false });
  return NextResponse.json({
    ok: true,
    address: session.address,
    authProvider: session.authProvider ?? null,
    organizationId: session.organizationId ?? null,
    role: session.role ?? null,
    plan: session.plan ?? null,
    luckIdeaId: session.luckIdeaId ?? null,
  });
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.headers.append('Set-Cookie', clearSessionCookie());
  return res;
}
