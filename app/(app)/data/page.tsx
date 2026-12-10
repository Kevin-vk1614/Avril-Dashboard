import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import DataWorkspace from '@/src/components/data/DataWorkspace';
import { SESSION_COOKIE, readSessionToken } from '@/src/lib/sessionAuth';

/**
 * Data es una vista de workspace. Sin organización activa no hay colecciones
 * que mostrar: se vuelve a Home, donde se crea o se activa un workspace
 * (incluida la unión por invitación).
 */
export default function DataPage() {
  const session = readSessionToken(cookies().get(SESSION_COOKIE)?.value);
  if (!session?.organizationId) redirect('/home');
  return <DataWorkspace />;
}
