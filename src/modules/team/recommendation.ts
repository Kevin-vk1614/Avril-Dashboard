/**
 * Recomendación base de equipo por intención y, opcionalmente, Blueprint.
 *
 * Vive fuera de la tarjeta de Team para que la UI y el orquestador usen la
 * misma heurística y no den recomendaciones contradictorias. Es orientativa:
 * el orquestador puede ajustarla con contratos, capacidades y equipo activo.
 */
import type { HarnessType } from '../../../convex/lib/harnessActivities.ts';

export type HarnessRecommendation = { key: HarnessType; reason: string };

export function recommendHarnesses(
  intention: string,
  blueprintContext = ''
): HarnessRecommendation[] {
  // La misma heurística determinista, enriquecida con el contexto del
  // Blueprint. Los llamadores del chat siguen pasando solo la intención.
  const text = `${String(intention ?? '')}\n${String(blueprintContext ?? '')}`.toLowerCase();
  if (/investig|research|evidencia|comparar|comparaci[oó]n|alternativas|due diligence|estudio|an[aá]lisis/.test(text)) {
    return [
      { key: 'research', reason: 'La intención pide evidencia, comparación o análisis antes de decidir.' },
      { key: 'marketing', reason: 'Marketing puede aportar contexto público y mensaje mientras investigas.' },
    ];
  }
  if (/waitlist|registro|registros|lead|captaci[oó]n|interesad/.test(text)) {
    return [
      { key: 'marketing', reason: 'La intención es captar registros: mensaje, landing y campaña.' },
      { key: 'prospecting', reason: 'Necesitas encontrar y priorizar audiencias afines.' },
    ];
  }
  if (/cliente|venta|cuenta|b2b|empresa/.test(text)) {
    return [
      { key: 'b2b', reason: 'La intención apunta a cuentas y conversaciones comerciales.' },
      { key: 'marketing', reason: 'Marketing prepara el mensaje y la evidencia pública.' },
    ];
  }
  if (/soporte|ticket|incidencia|cliente existente/.test(text)) {
    return [
      { key: 'support', reason: 'La intención requiere triaje y respuesta a clientes.' },
      { key: 'b2b', reason: 'B2B puede cubrir la relación con cuentas.' },
    ];
  }
  return [
    { key: 'marketing', reason: 'Marketing suele ser el primer arnés para validar mensaje y audiencia.' },
    { key: 'prospecting', reason: 'Prospección ayuda a encontrar las primeras oportunidades.' },
  ];
}
