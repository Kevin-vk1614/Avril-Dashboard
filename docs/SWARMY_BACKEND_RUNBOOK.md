# Runbook — Backend de Orquestación Swarmy (Convex)

## 1. Arquitectura y Contrato (`v1.0`)
- **Esquema (`convex/schema.ts`):**
  - `orchestratorEvents`: Contrato versionado (`v1.0`), aislado por `tenantId`, con índice compuesto `by_tenant_idempotency` para deduplicación y `by_tenant_run` para consultas por ejecución.
  - `orchestratorConnections`: Registro *stateless* de latidos (*heartbeats*) por `tenantId` y `connectionId` (`support`, `b2b`, `prospecting`, `marketing`) con ventana activa de 60 segundos.
- **Autenticación y Aislamiento (`convex/serverOrchestration.ts`):**
  - Todas las mutaciones (`ingestEvent`, `pingConnection`) y consultas (`getEventsByRun`, `listEventsByTenant`, `getActiveConnections`) exigen `serverSecret` validado contra `CONVEX_SERVER_SECRET` y filtran obligatoriamente por `tenantId`.

## 2. Configuración del Entorno (Local / Staging)
1. Copia `.env.example` a `.env.local` y configura la URL de tu deployment de Convex (`NEXT_PUBLIC_CONVEX_URL` / `CONVEX_URL`).
2. Configura el secreto del servidor en Convex (nunca lo subas al repositorio):
   ```bash
   npx convex env set CONVEX_SERVER_SECRET "<tu-secreto-seguro>"
## 3. Actividades por arnés (cola durable)
- **Tabla:** `harnessActivities` con `activityId`, `runId`, `harnessType`, `executionHarnessType`,
  `agentKey`, `idempotencyKey`, `activity`, `input`, `status`
  (`queued/running/completed/failed/blocked/cancelled`) y `result`.
- **Atribución vs ejecución:** `harnessType` identifica al agente/arnés que pidió el trabajo
  (puede ser `orchestrator`). `executionHarnessType` es siempre uno de los cuatro carriles reales
  (`support`, `b2b`, `prospecting`, `marketing`). Un agente especializado no crea un carril nuevo.
- **Mutaciones:** `assignHarnessActivity`, `claimNextHarnessActivity` (claim atómico por
  tenant+carril de ejecución), `completeHarnessActivity` y
  `recoverLegacyActivityExecutionLanes` (rellena carril/agente/idempotencia en filas legadas sin
  borrar ni cambiar su atribución).
- **Consultas:** `listHarnessActivities` (con `includeResult` opcional), `getHarnessActivity`,
  `nextQueuedActivities` (cabeza por carril de ejecución).
- **Idempotencia:** `extension_invoke` calcula una clave estable por sesión+agente+capacidad+tool+args
  y reutiliza una actividad `queued` o `running` equivalente. Una solicitud terminada no bloquea
  una nueva ejecución; `forceNew` permite repetir mientras hay una activa. `claim` y `complete`
  siguen siendo atómicos.
- **Eventos:** `activity.assigned`, `activity.started`, `activity.completed`, `activity.failed`,
  `activity.blocked`, `activity.recovered` y `prospecto.verificado`.
- **Ejecución:** `script/harness-worker.mjs` (proceso aparte) reclama y ejecuta con
  `script/harness-adapters.mjs`. Sin worker, la actividad queda `queued`. Para el modo reactivo:
  `npm run harness:worker:reactive` desde la raíz.

Contrato, variables y evidencia real: [`SWARMY_ACTIVITIES.md`](./SWARMY_ACTIVITIES.md).


## 4. Operadores y worker en producción

- **Acceso Swarmy:** `DASHBOARD_APP_TOKEN` (automatización/ops) o sesión cuyo wallet esté en
  `SWARMY_OPERATOR_WALLETS` (coma-separado). Sin allowlist, las sesiones no son operadoras y
  reciben `403 OPERATOR_REQUIRED`. No se permite el bypass de demo.
- **Worker:** ejecutar `npm run harness:worker` desde la raíz con `CONVEX_URL`,
  `CONVEX_SERVER_SECRET`, `SWARMY_TENANT_ID`, `SWARMY_WORKSPACE_ID`, `GITHUB_TOKEN` (opcional) y
  las claves de los adapters que se usen (`NVIDIA_API_KEY`, `BRAVE_API_KEY`, `ANTHROPIC_API_KEY`).
  El intérprete Python sale de `HARNESS_PYTHON` o `.harness-venv/bin/python`.
- **Delegaciones (P3.2):** el worker nuevo lanza `script/delegation-runner.mjs` como proceso hijo.
  Requiere `DELEGATION_APP_URL` (o `NEXT_PUBLIC_APP_URL`/`METACOGNITION_APP_URL`) y
  `DELEGATION_RUNNER_SECRET` (o `CONVEX_SERVER_SECRET`) compartidos con Next. El host debe poder
  alcanzar `/api/orchestration/delegations/run` por HTTP y permitir procesos hijos.
  `DELEGATION_STALE_MS` ajusta la reconciliación (default 20 min). Node 22+.
- **Orden de despliegue:** Convex (schema/funciones) → Next → worker. El worker nuevo envía
  `executionHarnessType` al claim y llama a funciones nuevas; no es compatible con un backend
  anterior. Pausar actividades nuevas durante la ventana.
- **Scheduler de metacognición:** el mismo worker llama a
  `${NEXT_PUBLIC_APP_URL|METACOGNITION_APP_URL}/api/orchestration/metacognition/run` con
  `DASHBOARD_APP_TOKEN`, cada `METACOGNITION_INTERVAL_MS` (default 1 h; cadencia por agente 24 h).
  Si faltan URL/token, el worker sigue ejecutando actividades y solo omite el scheduler.
- **Convex:** `CONVEX_SERVER_SECRET` debe coincidir con el deployment de producción; no usar el
  de dev. `npx convex deploy` es un paso aparte y no se ejecutó en esta rama.
- **Producción observada:** `app.avril.life` sirve desde Vercel y su bundle público apunta a
  `happy-otter-123.convex.cloud`; el deployment dev de esta rama es `academic-chinchilla-476`.
  No confundirlos. La configuración de secretos de producción no es legible desde el repo.
