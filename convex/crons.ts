import { cronJobs } from 'convex/server';

/**
 * Sin cron de memoria: la compactación es acumulativa y se activa por la
 * necesidad real del contexto de un turno (ver `src/modules/memory/`).
 */
const crons = cronJobs();

export default crons;
