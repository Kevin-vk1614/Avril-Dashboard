# Arnés de Soporte en el Dashboard — integración, pruebas y límites

- **Autor:** Kevin
- **Rama:** `prueba-s01-final` · **Commit:** `6277736`
- **Fecha:** 2026-12-08 / 2026-12-09
- **Entorno:** worker local contra Convex `next-ox-775…`, tenant `AVRIL_STAGING_TENANT`, workspace `ws_staging_01` (confirmar que es el entorno de prueba autorizado), datos sintéticos. No se tocó producción. Sin credenciales en este documento.
- **Repositorio (fork de Kevin):** https://github.com/Kevin-vk1614/Avril-Dashboard/tree/prueba-s01-final (rama `prueba-s01-final`; sin permiso de escritura en `Avril-Systems/Avril-Dashboard`, error 403)
- **Commit del código probado:** `6277736` · **Commit de este documento:** el que indica el enlace de entrega

## 1. Qué es

El arnés de Soporte (repo original `Kevin-vk1614/avril-support-harness`, vendorizado en `harness/original/support/`, ver `SOURCE.md`) toma un ticket de Avril Lab, lo clasifica, enmascara secretos/PII, decide si escalar y genera un handoff para dev y un borrador FAQ **sin enviar**. No usa red, llaves ni modelos: es determinista.

Soporte aporta **dos actividades** al Dashboard:

| Actividad | Origen | Qué hace |
|---|---|---|
| `support_ticket_triage` | original (arnés de Kevin) | Triaje de un `SupportTicketRecord` (objeto o arreglo) |
| `incident_triage` | adicional (Dashboard) | Agrupa errores y actividades fallidas/bloqueadas del tenant en una ventana de horas |

## 2. Contrato

El catálogo vive en `convex/lib/harnessActivities.ts` y lo comparten UI, API y Convex. Una actividad solo existe si tiene ejecutor real en `script/harness-activity-adapters.mjs`.

### 2.1 Inputs

**`support_ticket_triage`** — campo `ticket` (JSON, objeto o arreglo):

```json
{
  "scope": "avril.lab.support_ticket",
  "ticketId": "LAB-20261125-A001",
  "createdAt": "2026-11-25T12:00:00.000Z",
  "email": "buyer@example.com",
  "category": "not_ready",
  "message": "Pagué el trial hace 40 minutos y sigue en espera, no está listo mi agente.",
  "stripeSessionId": "cs_test_example",
  "labSlug": null,
  "locale": "es",
  "clientIp": "203.0.113.10"
}
```

Validación (`src/lib/harnessInput.ts`, `normalizeActivityInput`): máx. 20 tickets y 60 000 caracteres; cada ticket debe ser objeto con `message` no vacío y `ticketId` (o el alias legado `id`). Si falla, la API rechaza la actividad con `HarnessInputError`.

**`incident_triage`**

| Campo | Tipo | Default | Rango |
|---|---|---|---|
| `lookbackHours` | número | 24 | 1–168 |
| `severity` | texto (opcional) | — | filtra por `payload.severity` |

### 2.2 Outputs

**`support_ticket_triage`** (esquema `avril.support-triage/v1`, uno por ticket):

| Campo | Significado |
|---|---|
| `category` / `severity` | p. ej. `paid_not_ready`, `refund`, `secrets_exposed`, `faq`, `no_match` |
| `mustEscalate` + `escalationReasons` | `true` siempre que no sea FAQ confirmada |
| `handoffSummary` | texto corto para "Handoff a dev" |
| `devHandoff` | síntoma redactado, `stripeSessionId`/`labSlug`, faltantes, hipótesis, siguiente paso, runbook |
| `publicReplyDraft` | solo FAQ confirmada; `requiresHumanApproval: true`, `sendStatus: "NOT_SENT"` |
| `followUpProposal` | propuesta de fila de seguimiento; nunca se escribe en Lab |
| `redactions` / `safety` | secretos enmascarados y banderas de seguridad |

Envoltorio del adaptador (lo que se guarda en Convex): `kind: "support_original"`, `summary { tickets, valid, errors, escalated, faqResolved, critical, high, durationMs }`, `items[]`, `logs`.

**`incident_triage`**: `kind: "support"`, `summary { windowHours, severity, errorEvents, failedActivities, blockedActivities, groups, latestAt, scannedEvents }`, `items[]` (grupos con `key`, `count`, `lastAt`, `examples`) y `findings[]`. Con ventana sin incidentes, `items` y `findings` quedan vacíos (no inventa).

## 3. Adaptador y worker

```
Dashboard (UI/API)  POST /api/orchestration/harness/activities
        │  normalizeActivityInput  → Convex: harnessActivities (status: queued) + evento activity.assigned
        ▼
script/harness-worker.mjs   (proceso aparte; heartbeat cada 15 s)
        │  claimNextHarnessActivity (claim atómico)
        │  ACTIVITY_ADAPTERS[activity]  (script/harness-activity-adapters.mjs)
        ▼
 support_ticket_triage → runOriginalSupport  (script/harness-original-adapters.mjs)
                          spawn: node harness/original/support/src/cli.js -   (ticket por stdin, timeout 60 s, dir temporal)
 incident_triage       → runSupport          (script/harness-adapters.mjs)
                          lee eventos `error.reported` + actividades failed/blocked del tenant
        ▼
completeHarnessActivity → status completed | failed | blocked  (+ result o error) → evento activity.*
```

Archivos clave: `convex/lib/harnessActivities.ts` (catálogo), `src/lib/harnessInput.ts` (validación), `script/harness-activity-adapters.mjs` (registro), `script/harness-original-adapters.mjs` (adaptador del arnés original), `script/harness-adapters.mjs` (`runSupport`), `script/harness-worker.mjs` (worker), `src/components/office/HarnessActivityPanel.tsx` (panel de estado).

Reglas: el Dashboard no ejecuta nada, solo encola y muestra. Un estado pasa a `completed` solo si el worker terminó y guardó resultado; si falla algo queda `failed` o `blocked` con motivo. Los secretos no se guardan en Convex ni en eventos; el input nunca acepta API keys.

## 4. Recorrido de Team a Runs

1. Abrir la pantalla de asignación (`/agents/swarmy`, acceso **Runs** en el menú) y elegir el arnés **Soporte**.
2. Elegir la actividad: **Triaje de ticket de soporte (original)** o **Triar incidentes del tenant (adicional)**. El formulario trae un ticket sintético por defecto.
3. Pulsar **Asignar actividad** → se crea un `runId` y la actividad queda `queued`.
4. El worker la reclama (`running`) y la cierra (`completed` / `failed` / `blocked`).
5. La vista del run muestra actividad, eventos, estado real y resultado (la UI pide `includeResult=true`). El panel **Harnesses** muestra `Conectado / Ejecutando / Stale`; sin worker, `Stale` y la actividad sigue en cola.

## 5. Comandos para reproducir

```bash
# Dependencias (una vez)
npm install

# Worker (necesita .env.local con CONVEX_URL, CONVEX_SERVER_SECRET, SWARMY_TENANT_ID, SWARMY_WORKSPACE_ID)
npm run harness:worker            # continuo
npm run harness:worker:once       # procesa la cola y termina
node script/harness-worker.mjs --once --harness=support   # solo Soporte

# Pruebas automáticas
npm run harness:check             # catálogo, adaptadores, normalización (13 tests; 15 tras actualizar con main)
cd harness/original/support && npm test    # arnés de Soporte (60 tests)

# Un ticket sin Dashboard
cd harness/original/support
node src/cli.js fixtures/example-ticket.json
```

## 6. Resultados de pruebas

Estados: **PASS** = ejecutado y verificado hoy; **PENDIENTE** = aún no ejecutado (no cuenta como PASS); **BLOQUEADO** = no se puede ejecutar, con motivo.

| # | Prueba | Resultado | Evidencia | Pasos para repetir |
|---|---|---|---|---|
| 1 | Catálogo: 4 arneses, 8 actividades, cada actividad con ejecutor y viceversa | **PASS** | `evidencia-harness-check.txt` (13/13) | `npm run harness:check` |
| 2 | Validación de input de Soporte: acepta objeto o arreglo, acota ventana y severidad, rechaza par arnés/actividad inválido | **PASS** | mismos 13/13 | ídem |
| 3 | Arnés de Soporte (lógica): clasificación, severidad, escalamiento, redacción de secretos/PII, handoff, FAQ, no envía nada, determinista | **PASS** | `evidencia-support-tests.txt` (60/60) | `cd harness/original/support && npm test` |
| 4 | `support_ticket_triage` con ticket sintético, de punta a punta (Dashboard → worker → Runs) | **PASS** (con una nota de enmascarado, ver abajo) | Dos corridas. (a) `act_mx6ie6v6_zzzs7c` (2026-12-08). (b) Repetición `act_mxfk3uw5_snib31` (2026-12-09 03:16Z, log del worker): `tickets:1, valid:1, errors:0, escalated:1, faqResolved:0, critical:0, high:1`. Runs (capturas): `COMPLETADO`, `LAB-20261125-A001` · `PAID_NOT_READY` · `HIGH` · `ESCALAR`, `handoffSummary` visible, motivos `paid_not_ready, user_selected_not_ready`; *Dev handoff* con `doNot` e `hypotheses` del runbook. `sendStatus`/`publicReplyDraft` no aparecen: el ticket se escala (no es FAQ), así que no se prepara ninguna respuesta pública y no hay nada que enviar | Asignar Soporte → Triaje original con el ticket sintético → `node script/harness-worker.mjs --once --harness=support` → abrir el run en Runs |
| 5 | `incident_triage` con eventos conocidos | **PASS** | Falla controlada: `marketing_campaign` (`act_mxff56eg_9o2ziu`) quedó `blocked` por falta de `NVIDIA_API_KEY` (2026-12-09 01:02:16Z). Luego `incident_triage` (`act_mxffbv5j_q7co67`): `blockedActivities:1, failedActivities:0, errorEvents:0, groups:1, latestAt:01:02:16Z, scannedEvents:108`, coherente con el bloqueo. Runs (captura): grupo `marketing: marketing_campaign` · 1 incidente(s), mensaje de falta de `NVIDIA_API_KEY`, `run_marketing_mxff56eg_9o2ziu` | Asignar Marketing original sin `NVIDIA_API_KEY` → `node script/harness-worker.mjs --once --harness=marketing` → asignar `incident_triage` → `--once --harness=support` |
| 6 | `incident_triage` con ventana vacía no inventa incidentes | **PASS** | `act_mxfegpcg_gqb2nf` (2026-12-09 00:51Z): ventana 24 h sin fallas, `errorEvents:0, failedActivities:0, blockedActivities:0, groups:0, scannedEvents:102`, estado `completed` | Asignar `incident_triage` cuando no haya fallas en la ventana → `node script/harness-worker.mjs --once --harness=support` |
| 7 | Conectar/desconectar agente de prueba desde Team conserva sesión, identidad y estado real | **BLOQUEADO** — requiere el conector Enterprise, no configurado en el entorno de prueba | El flujo no existe en `prueba-s01-final` ni en `main`; vive en `origin/feat/agent-connect-enterprise` (diálogo *Add Agent* en `/agents/office`, endpoints `agents/connect` y `agents/disconnect`, `src/lib/enterpriseConnector.ts`). Probado en copia aparte (puerto 3001): el diálogo muestra *"No hay seats Enterprise listos"* y *"Agentes externos conectados: Ninguno todavía"* (captura). `connect` devuelve `CONNECTOR_NOT_CONFIGURED` (503) sin `ENTERPRISE_CONNECTOR_URL` y `ENTERPRISE_CONNECTOR_TOKEN`; ninguna de las dos está en el `.env.local` de prueba. El conector es un servicio aparte (repo LaunchHermes, rama `feat/enterprise-seat-connector`) desplegado en un host remoto y accesible por túnel; Alejandro confirmó que no hay conector de staging en su deployment. El `HANDOFF.md` de esa rama declara además conectar **INESTABLE** y desconectar **no validado end-to-end**. No se verificó sesión, identidad ni estado | `git worktree add ..\Avril-Dashboard-connect origin/feat/agent-connect-enterprise` → copiar `.env.local` → `npm install` → `npm run dev -- -p 3001` → abrir `/agents/office` → *Add Agent* |

Evidencia previa (no revalidada hoy, citada de `docs/SWARMY_ACTIVITIES.md`, 2026-11-25, dev): `run_support_mwwspamo_7dqn7g` — 1 ticket `paid_not_ready`, severidad alta, escalado, `handoffSummary` y `devHandoff` generados, secretos/PII enmascarados, estado `completed`.

Observaciones: el 2026-12-08 se arrancó una vez el worker completo (`npm run harness:worker`) y procesó actividades en cola de B2B (`act_mx6wewo4_r0uzj9`) y Prospección (`act_mx5ekpny_06ya5z`) del tenant de staging; no modificó código ni datos fuera de esas ejecuciones. En las pruebas siguientes se usó siempre `--harness=<arnés>`. La actividad de la prueba 4 estaba en cola desde 2026-12-02 y se procesó el 2026-12-08. Las pruebas 5 y 6 usaron la ventana por defecto (24 h). Node avisa `MODULE_TYPELESS_PACKAGE_JSON` al cargar `convex/lib/harnessActivities.ts` (solo rendimiento, no falla); npm avisa de nueva versión mayor (irrelevante).

**Nota de enmascarado (prueba 4):** en *Ver JSON completo* aparecen `buyer@example.com` y `203.0.113.10`, que son los datos **sintéticos** del ticket de entrada. El enmascarado de la salida lo verifica la suite del arnés (`salida nunca contiene email ni clientIp completos`, 60/60). Consecuencia práctica: el Dashboard muestra y guarda el *input* tal cual se asigna, por eso solo deben asignarse tickets sintéticos o anonimizados.

## 7. Pasos de las pruebas pendientes

**7.1 `support_ticket_triage` extremo a extremo**
1. Levantar worker: `node script/harness-worker.mjs --once --harness=support` (o `npm run harness:worker` en otra terminal).
2. En el Dashboard: Soporte → Triaje de ticket (original) → dejar el ticket sintético → Asignar actividad.
3. Ejecutar el worker y abrir el run.
4. **Esperado:** estado `completed`; `category: paid_not_ready`, `mustEscalate: true`, `handoffSummary` y `devHandoff` presentes; email y `clientIp` no aparecen completos; `sendStatus` nunca `SENT`. Anotar `runId`.

**7.2 `incident_triage` con datos conocidos**
1. En Runs, contar las actividades `failed`/`blocked` del tenant de prueba dentro de la ventana (p. ej. 168 h).
2. Asignar Soporte → Triar incidentes con `lookbackHours = 168`; ejecutar worker.
3. **Esperado:** `summary.failedActivities + blockedActivities` igual al conteo del paso 1 y un grupo `arnés: actividad` por cada tipo, con `count` coherente.

**7.3 `incident_triage` con ventana vacía**
1. Asignar `incident_triage` con `lookbackHours = 1` en un momento sin fallas recientes.
2. **Esperado:** `groups: 0`, `items: []`, `findings: []`, estado `completed`. Por lectura de `runSupport`, el código no genera entradas sin datos; falta confirmarlo ejecutando.

**7.4 Conectar/desconectar agente (con Alejandro) — resultado: BLOQUEADO (ver tabla)**
1. En Team, conectar el agente de prueba; anotar identidad y estado.
2. Desconectar y reconectar; verificar que conserva sesión, identidad y estado real.
3. Si falla o el flujo no existe: registrar **BLOQUEADO** con el paso exacto, el error y el archivo implicado. Un bloqueo documentado permite entregar, pero no cuenta como funcional.

## 8. Límites conocidos

- El worker no se arranca desde el navegador: sin worker las actividades quedan `queued` y la UI lo indica.
- Soporte original procesa tickets individuales o arreglos (máx. 20); no escribe en Lab, no envía correos, no procesa pagos.
- Los borradores FAQ requieren aprobación humana; con `locale: en` se marca `needsTranslation`.
- La base FAQ cubre 6 temas; lo demás escala (comportamiento intencional).
- `incident_triage` lee como máximo 500 eventos y 100 actividades `failed` y 100 `blocked`.
- No hay cancelación de una actividad en `running`; si el worker muere a mitad, queda `running` hasta reiniciar o reasignar.
- El input de la actividad se guarda y se muestra sin enmascarar: no asignar tickets reales sin anonimizarlos. Los datos de prueba son sintéticos; para tickets reales usar `scripts/anonymize-jsonl.js` y revisar a mano.
- Conectar/desconectar depende del conector Enterprise (servicio externo, otro repo). Para desbloquear: `ENTERPRISE_CONNECTOR_URL` y `ENTERPRISE_CONNECTOR_TOKEN` de un conector de staging autorizado (o levantar el de LaunchHermes con un token de prueba propio). Sugerencia: el diálogo *Add Agent* muestra el mismo texto ("No hay seats Enterprise listos") cuando falta configuración y cuando no hay seats; conviene distinguirlos.
- Avril Lab MCP (opcional): **no implementado**; queda como opcional pendiente.

## 9. Revalidación tras actualizar la rama con `main` (2026-12-09)

Por indicación del ingeniero se integró `origin/main` en `prueba-s01-final` conservando el trabajo local (stash `stash@{0}` creado antes y conservado como respaldo).

| Paso | Resultado |
|---|---|
| `git merge origin/main` | 10 archivos en conflicto, **ninguno del arnés de Soporte** (`agents/office/page.tsx`, `api/chat/respond/route.ts`, `convex/schema.ts`, `script/agent-tool-protocol-check.mjs`, `script/mcp-client-tests.mjs`, `src/lib/mcpClient.ts`, `src/modules/agents/{buildAgentSystemPrompt,executeAgentTool,toolCatalog,toolProtocol}.ts`). En todos se tomó la versión de `main` (superconjunto de lo que exportaba/definía la rama). Commit del merge: `8d864d1` |
| `npm run typecheck` tras el merge | 70 errores, todos en `convex/serverOrchestration.ts` (bloque de extensiones S01 y tipos de evento que `main` ya no tiene). Se alineó el archivo con `main`: commit `359eb1c`. Después: **sin errores** |
| `npm run harness:check` | **PASS 15/15** (antes 13: `main` añadió el arnés de Research; el catálogo pasó a 5 arneses y 14 actividades). Las pruebas de Soporte siguen en PASS |
| Suite del arnés de Soporte (`harness/original/support`, `npm test`) | **PASS 60/60** |
| Pruebas de punta a punta (Dashboard + worker + Runs): ticket, `incident_triage`, conectar/desconectar | **PENDIENTES**: falta confirmar con el ingeniero qué deployment de Convex usar y si ya tiene el esquema de `main`. No se desplegó nada |

Consecuencias del merge:
- La línea S01 de extensiones (tabla `extensionRegistry`, `propose_extension_write`, ejecutores de You.com en `src/lib/`) queda sin uso en la rama: `main` la sustituyó por el modelo `extensions`. No afecta al arnés de Soporte.
- `main` ya incluye los endpoints `agents/connect`, `agents/disconnect` y `agents/available`; la prueba 7 se puede reintentar, y seguirá bloqueada mientras falte el conector Enterprise.
- Commit de este documento tras la revalidación: el que indique el enlace de entrega.

---

## 10. Revalidación E2E en entorno dev (`resilient-bat-513`) sobre `kevin-e2e-main`

Tras consolidarse la integración en `origin/main` (`92cc051`), se creó la rama `kevin-e2e-main` y se ejecutaron las pruebas de punta a punta contra el deployment dev de prueba (`dev:resilient-bat-513`, tenant `kevin-s01-dev`, workspace `ws_kevin_01`).

### Resultados E2E

| Prueba | Actividad / Run | Resultado | Evidencia y observaciones |
| :--- | :--- | :--- | :--- |
| `incident_triage` (ventana vacía) | `act_mxi9dlfc_ve4r4r` / `run_support_mxi9dlfc_ve4r4r` | **PASS** | Estado `COMPLETADO`, ventana `24` h, `5` eventos leídos, `0` bloqueadas, `0` errores, `0` fallidas, `0` grupos. No inventó incidentes. |
| Falla controlada (`marketing_campaign`) | `act_mxi9ilqw_zcfwq4` / `run_marketing_mxi9ilqw_zcfwq4` | **PASS** (bloqueo esperado) | Actividad bloqueada por falta de `NVIDIA_API_KEY` en el entorno del worker. *Observación menor:* el resumen de salida de `harness-worker.mjs --once` reportó `blocked: 0, completed: 1` aunque la actividad quedó correctamente en `blocked` en Convex y Runs. |
| `incident_triage` (datos conocidos) | `act_mxi9jaui_45xwqv` / `run_support_mxi9jaui_45xwqv` | **PASS** | Estado `COMPLETADO`, ventana `24` h, `11` eventos leídos, `1` bloqueada, `1` grupo (`marketing: marketing_campaign`, `1 INCIDENTE(S)` apuntando a `run_marketing_mxi9ilqw_zcfwq4`). |
| `support_ticket_triage` (ticket sintético) | `act_mxi9koxp_q8wjej` / `run_support_mxi9koxp_q8wjej` | **PASS** | Ticket `LAB-20261125-A001` clasificado como `PAID_NOT_READY`, severidad `HIGH`, `ESCALAR` (`mustEscalate: true`, motivos `paid_not_ready`, `user_selected_not_ready`). `Dev handoff` completo con `runbook: docs/guides/lab-paid-not-ready.md`, contacto enmascarado (`b***@e***.com`), `publicReplyDraft: null` y `safety` con envío autónomo y llamadas externas en `false`. |
| Conectar / desconectar agentes (`Team` / `Add Agent`) | Modal `ADD AGENT` en `/agents/office` | **BLOQUEADO** | El código requiere `ENTERPRISE_CONNECTOR_URL` y `ENTERPRISE_CONNECTOR_TOKEN` (ausentes en `.env.local`). En la interfaz solo aparece `EQUIPO NATIVO DE AVRIL`; no aparece ninguna sección de agentes Enterprise/externos. No se conectó ni desconectó ningún agente.
