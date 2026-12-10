import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { LandingPage } from '@/components/marketing/landing-page';
import { SESSION_COOKIE, readSessionToken } from '@/src/lib/sessionAuth';

/**
 * Entrada única (Flujo 01).
 *
 * `/` es la única URL de entrada:
 * - con sesión válida → /home (workspace)
 * - sin sesión → landing pública
 */
export default function EntryPage() {
  const session = readSessionToken(cookies().get(SESSION_COOKIE)?.value);
  if (session) redirect('/home');
  return <LandingPage />;
}
