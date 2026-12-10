'use client';

/**
 * Aceptación de invitación (F4). Requiere sesión SIWE: si no hay, pide entrar
 * con la wallet y vuelve a este mismo link.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';

export default function JoinPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = typeof params?.token === 'string' ? params.token : '';
  const [state, setState] = useState<'working' | 'ok' | 'auth' | 'error'>('working');
  const [message, setMessage] = useState('');

  const accept = useCallback(async () => {
    if (!token) return;
    const res = await fetch('/api/organizations/invites/accept', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      setState('auth');
      return;
    }
    if (res.ok && body?.ok) {
      setState('ok');
      setMessage(body.name ?? '');
      setTimeout(() => router.push('/home'), 1200);
      return;
    }
    setState('error');
    setMessage(body?.error?.message ?? 'No se pudo aceptar la invitación.');
  }, [token, router]);

  useEffect(() => {
    void accept();
  }, [accept]);

  return (
    <main className="grid min-h-screen place-items-center bg-[var(--avril-canvas)] p-6">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-black/30 p-6 text-center">
        <p className="font-heading text-lg text-foreground">Invitación a una organización</p>
        {state === 'working' && <p className="mt-2 text-sm text-muted-foreground">Validando…</p>}
        {state === 'ok' && (
          <p className="mt-2 text-sm text-emerald-300">Te uniste a {message || 'la organización'}. Entrando…</p>
        )}
        {state === 'auth' && (
          <div className="mt-3 space-y-2">
            <p className="text-sm text-muted-foreground">Primero inicia sesión con tu wallet.</p>
            <Link
              href={`/home?returnTo=${encodeURIComponent(`/join/${token}`)}`}
              className="inline-block rounded-lg border border-white/10 px-3 py-1.5 text-xs text-foreground"
            >
              Ir a iniciar sesión
            </Link>
          </div>
        )}
        {state === 'error' && <p className="mt-2 text-sm text-rose-300">{message}</p>}
      </div>
    </main>
  );
}
