/**
 * P3.0 — punto único de ejecución de un turno de agente.
 *
 * El endpoint HTTP y la delegación usan exactamente el mismo runner; no hay un
 * segundo loop de herramientas. El proceso de delegación lo invoca desde un
 * proceso aislado para no bloquear al worker.
 */
export { POST as runAgentTurn } from '@/app/api/chat/respond/route';
