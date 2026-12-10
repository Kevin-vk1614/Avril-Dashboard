'use client';

/**
 * S1 — una sola lectura de actividades por sesión para Team y el organigrama.
 *
 * Antes cada componente pedía su propia lista (y con `includeResult=true`).
 * Este hook comparte la consulta base, descarta respuestas de la sesión
 * anterior y no sondea con la pestaña oculta.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HarnessActivityItem } from '@/src/components/office/HarnessActivityPanel';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
const POLL_MS = 5_000;

export function useSessionActivities(
  sessionId: string,
  options: { limit?: number } = {},
) {
  const limit = options.limit ?? 50;
  const [activities, setActivities] = useState<HarnessActivityItem[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const epochRef = useRef(0);

  const load = useCallback(async () => {
    if (!sessionId) return;
    const requestedEpoch = epochRef.current;
    try {
      const headers: Record<string, string> = DASHBOARD_TOKEN
        ? { 'x-dashboard-token': DASHBOARD_TOKEN }
        : {};
      const response = await fetch(
        `/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&includeResult=false&limit=${limit}`,
        { credentials: 'include', cache: 'no-store', headers },
      );
      const body = await response.json().catch(() => ({}));
      if (requestedEpoch !== epochRef.current) return;
      if (!response.ok || body?.ok !== true) {
        setError('No se pudieron leer las actividades de la sesión.');
        return;
      }
      setActivities(Array.isArray(body.activities) ? (body.activities as HarnessActivityItem[]) : []);
      setError('');
    } catch {
      if (requestedEpoch !== epochRef.current) return;
      setError('No se pudieron leer las actividades de la sesión.');
    }
  }, [sessionId, limit]);

  useEffect(() => {
    epochRef.current += 1;
    setActivities([]);
    setError('');
    setLoading(true);
    void load().finally(() => setLoading(false));
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  return { activities, error, loading, reload: load };
}
