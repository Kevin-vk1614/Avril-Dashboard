/**
 * Formato determinista del contrato de arneses para el modelo/chat.
 *
 * Distingue arnés activo/inactivo y capacidades implementadas, conectables y
 * no desarrolladas. Es puro: se puede probar con la respuesta real del API de
 * contratos sin pasar por Convex ni por el modelo.
 */
type ContractRequirementLike = {
  kind?: string;
  status?: string;
  key?: string;
  label?: string;
  humanAction?: string;
  activityKeys?: string[];
};

type ContractActivityLike = {
  activity?: string;
  label?: string;
  status?: string;
  requirements?: ContractRequirementLike[];
};

export type HarnessContractLike = {
  harnessType?: string;
  label?: string;
  status?: string;
  active?: boolean;
  agentStatus?: string | null;
  summary?: { headline?: string };
  startable?: Array<{ activity?: string; status?: string; countsAsReal?: boolean }>;
  researchable?: Array<{ label?: string; key?: string }>;
  needsHuman?: ContractRequirementLike[];
  missing?: Array<{ label?: string; key?: string }>;
  activities?: ContractActivityLike[];
  hypothesis?: Array<{ label?: string; key?: string }>;
  expansion?: Array<{ label?: string }>;
  capabilities?: Array<{ key?: string; label?: string; status?: string }>;
};

const statusLabel = (status: string | undefined): string => {
  if (status === 'not_triggered') return 'no recomendada por la intención';
  if (status === 'startable') return 'ejecutable';
  if (status === 'startable_with_caveats') return 'ejecutable con salvedades';
  if (status === 'needs_human') return 'no ejecutable';
  return status ?? '?';
};

const labelList = (entries: Array<{ label?: string; key?: string }> | undefined, limit = 5): string =>
  (entries ?? [])
    .slice(0, limit)
    .map((entry) => entry.label ?? entry.key ?? '')
    .filter(Boolean)
    .join(', ');

export function formatHarnessContracts(data: { harnesses?: HarnessContractLike[] }): string {
  const harnesses = Array.isArray(data.harnesses) ? data.harnesses : [];
  if (!harnesses.length) return 'No hay contratos de arnés para evaluar.';

  return harnesses
    .map((harness) => {
      const startable = (harness.startable ?? []).map(
        (activity) =>
          `${activity.activity ?? '?'} (${activity.status ?? '?'}${activity.countsAsReal ? '' : ', sin datos reales'})`
      );
      const human = (harness.needsHuman ?? []).map((entry) => entry.humanAction ?? entry.label ?? '');
      const future = (harness.expansion ?? []).map((entry) => entry.label ?? '').filter(Boolean);
      const capabilities = Array.isArray(harness.capabilities) ? harness.capabilities : [];
      const capLabels = (status: string) =>
        capabilities
          .filter((entry) => entry.status === status)
          .slice(0, 8)
          .map((entry) => entry.label ?? entry.key ?? '')
          .filter(Boolean)
          .join(', ');
      const active = harness.active;
      const configGaps = (harness.needsHuman ?? []).filter((entry) => entry.kind === 'config');
      const activityLines = (harness.activities ?? []).slice(0, 8).map((activity) => {
        const label = activity.label ?? activity.activity ?? '?';
        const status = activity.status;
        const configPending = (activity.requirements ?? []).some(
          (requirement) => requirement.kind === 'config' && requirement.status === 'needs_human'
        );
        const readiness = active === false ? 'sin agente activo' : status === 'not_triggered'
          ? 'no recomendada; evalúa esta actividad explícitamente si el usuario la pide'
          : statusLabel(status);
        return `${label}: implementada · ${readiness} · config ${configPending ? 'pendiente' : 'sin pendientes declarados'}`;
      });

      return [
        `${harness.label ?? harness.harnessType ?? 'Arnés'} [${statusLabel(harness.status)}]${
          active === false
            ? ' [SIN AGENTE ACTIVO — no asignable]'
            : active === true
              ? ' [AGENTE ACTIVO]'
              : ' [AGENTE NO VERIFICADO — usa list_agents]'
        } — ${harness.summary?.headline ?? ''}`,
        `  Membresía: ${
          active === true
            ? 'activo'
            : active === false
              ? 'sin agente activo'
              : 'no verificada'
        }${harness.agentStatus ? ` · estado ${harness.agentStatus}` : ''}.`,
        `  Implementadas (estáticas): ${capLabels('implemented') || 'ninguna'}.`,
        configGaps.length
          ? `  Configuración pendiente: ${configGaps
              .slice(0, 5)
              .map((entry) => entry.humanAction ?? entry.label ?? entry.key ?? '')
              .filter(Boolean)
              .join('; ')}.`
          : '  Configuración de capacidades implementadas: sin pendientes declarados.',
        `  Conectables (requieren asignación o conexión): ${capLabels('connectable') || 'ninguna'}.`,
        `  No desarrolladas (declaradas, sin implementación): ${capLabels('not_connected') || 'ninguna'}.`,
        startable.length ? `  Ejecutables ahora: ${startable.join('; ')}.` : '  Sin actividades recomendadas listas ahora; evalúa la actividad solicitada con get_harness_contract(activity). El trabajo interno autorizado sigue disponible.',
        activityLines.length ? `  Actividades: ${activityLines.join('; ')}.` : '',
        (harness.researchable ?? []).length
          ? `  Investigable: ${labelList(harness.researchable)}.`
          : '',
        human.length ? `  Necesita humano: ${human.slice(0, 5).join('; ')}.` : '',
        (harness.missing ?? []).length ? `  Falta: ${labelList(harness.missing)}.` : '',
        (harness.hypothesis ?? []).length
          ? `  Hipótesis (no confirmado): ${labelList(harness.hypothesis)}.`
          : '',
        future.length ? `  Capacidades futuras: ${future.slice(0, 6).join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}
