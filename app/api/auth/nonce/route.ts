import { randomBytes } from 'crypto';
import { NextResponse } from 'next/server';
import { SiweMessage } from 'siwe';
import { getAddress, isAddress } from 'ethers';
import { issueNonce } from '@/src/lib/auth/nonceStore';
import { hasSessionSecret } from '@/src/lib/sessionAuth';
import {
  SIWE_NONCE_TTL_MS,
  getSiweChainId,
  getSiweStatement,
  resolveSiweDomain,
  resolveSiweUri,
} from '@/src/lib/siwe/domain';

export const dynamic = 'force-dynamic';

/**
 * Emite el challenge SIWE (F1). El servidor decide dominio, uri, chain y nonce:
 * el cliente solo firma. El nonce queda persistido y es de un solo uso.
 */
export async function GET(req: Request) {
  if (!hasSessionSecret()) {
    return NextResponse.json(
      { error: 'Missing DASHBOARD_SESSION_SECRET in server environment.' },
      { status: 500 },
    );
  }

  const { searchParams } = new URL(req.url);
  const rawAddress = searchParams.get('address')?.trim() ?? '';
  if (!isAddress(rawAddress)) {
    return NextResponse.json({ error: 'Valid wallet address is required.' }, { status: 400 });
  }

  // EIP-4361 exige dirección con checksum EIP-55 en el mensaje.
  const address = getAddress(rawAddress);
  const nonce = randomBytes(16).toString('hex');
  const domain = resolveSiweDomain(req);
  const uri = resolveSiweUri(req);
  const issuedAt = new Date().toISOString();
  const expiresAt = Date.now() + SIWE_NONCE_TTL_MS;
  const expirationTime = new Date(expiresAt).toISOString();

  const message = new SiweMessage({
    domain,
    address,
    statement: getSiweStatement(),
    uri,
    version: '1',
    chainId: getSiweChainId(),
    nonce,
    issuedAt,
    expirationTime,
  }).prepareMessage();

  try {
    await issueNonce(address.toLowerCase(), nonce);
  } catch {
    return NextResponse.json({ error: 'Could not persist the sign-in nonce.' }, { status: 503 });
  }

  return NextResponse.json(
    { message, nonce, address: address.toLowerCase(), domain, chainId: getSiweChainId(), expiresAt },
    { headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
  );
}
