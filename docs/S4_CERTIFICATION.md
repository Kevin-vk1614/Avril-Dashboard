# S4 — Certificación integral y entrega

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **Slice:** S4 del `docs/SDD_CHAT_ORCHESTRATION.md`
- **Entorno:** Next dev local + Convex dev (`academic-chinchilla-476`) + worker reactivo local.
- **Estado:** certificado en dev/test. **Sin merge a main. Sin despliegue a producción.**

## 1. Resultado de la certificación

`npm run s4:certify` → **S4 OK**

```text
── 1. Workspace, colección y misión de prueba ──
PASS  Colección creada: s4_prospects_mxb0mlgn
PASS  Candidato Ana ya existe (dedup por email)
PASS  Misión creada: sh7b7y7pag… · 250k

── 2. El orquestador inicia la delegación de prospección ──
PASS  Orquestador ejecutó delegate_to_agent
PASS  Run real completado: 32880+997 tok · checkpoint s573hdk96k…

── 3. Verificación de Avril Data ──
PASS  3 registros, 3 emails únicos, 0 duplicados

── 4. Segunda delegación independiente (solo lectura) ──
PASS  Segunda delegación aislada; sin escrituras adicionales

── 5. Redelivery del runner (idempotencia) ──
PASS  Redelivery no re-ejecutó ni duplicó

── 6. Cierre de misión ──
PASS  Misión completada · consumed=158599 reserved=0

── 7. Smoke de los 4 especialistas (solo lectura) ──
PASS  Los 4 especialistas y el orquestador siguen registrados
PASS  support: lectura segura get_operating_state
PASS  b2b: lectura segura data_list_collections
PASS  marketing: lectura segura get_company_blueprint

── 8. UI de operador (Office + transcript + Data) ──
PASS  Chat del orquestador visible con el mensaje de la misión
PASS  Chat del especialista limpio (sin mensajes operativos)
PASS  Panel de Delegaciones, transcript del run y vínculo a Data

Evidencia: .harness-runs/s4-evidence.json
S4 OK
```

### Evidencia reproducible (IDs saneados)

Archivo local: `.harness-runs/s4-evidence.json` · captura: `.harness-runs/s4-office.png`.

| Elemento | Valor |
|---|---|
| Delegación 1 | `s97fjpyrc4…` · completed · 32.880 in + 997 out |
| Chat operativo 1 | `jx7emgp22h…` |
| Checkpoint 1 | `s573hdk96k…` |
| Actividad 1 | completed (cerrada por el runner, no al lanzar) |
| Delegación 2 | `s97e4mm3c3…` · completed · chat distinto |
| Registros | 3 totales · 3 emails únicos · 0 duplicados |
| Redelivery | HTTP 200 · `duplicate: true` · total sigue en 3 |
| Misión | completed · consumed 158.599 / 250.000 · reserved 0 |
| UI | chat orquestador, chat especialista limpio, transcript y link a Data |

## 2. Qué hizo posible el cierre

La certificación expuso que el modelo del especialista se detenía tras la
primera escritura o repetía la consulta. No se resolvió subiendo límites ni
apilando prompts: se añadió un **guard de cierre basado en la cápsula**.

- La cápsula declara `escrituras_minimas` y, opcionalmente, `escrituras` con la
  llamada exacta y `herramienta_escritura`.
- Si el run delegado termina (o repite una consulta) antes de cumplir las
  escrituras, el Agent Harness:
  1. añade una instrucción de cierre única,
  2. **fuerza `tool_choice`** a la tool de escritura (`data_upsert_record`),
  3. continúa el mismo turno (máx. 2 intentos).
- La ejecución sigue siendo la tool real, en el mismo chat/checkpoint y con el
  mismo presupuesto. No hay un segundo runtime ni escrituras simuladas.
- `data_upsert_record` conserva la deduplicación de la colección (`block` por
  email): aunque el modelo reintente, no crea duplicados.

Prueba aislada del guard: una cápsula con 2 escrituras produjo
`3 emails únicos (Ana preexistente + Bruno + Carla)`, 0 duplicados, y el
especialista devolvió un resumen verificable.

## 3. Correcciones de regresión incluidas

| Hallazgo | Corrección |
|---|---|
| `data_create_collection` fallaba si el modelo añadía claves extra (`name`) en un campo | whitelist de campos del contrato antes de llamar a Convex (`src/modules/agents/executeAgentTool.ts`) |
| `consult_agent` devolvía vacío con preguntas largas (presupuesto de salida 600) | `CONSULT_REPLY_MAX_TOKENS` 1.500 y timeout 45 s; comms 6/6 |
| Marketing/support necesitaban `load_tools` para lecturas base y a veces no las ejecutaban en el mismo turno | `get_operating_state` y `get_company_blueprint` entran en el set base de los arneses (`toolSelection.ts`) |
| `data_upsert_record` se detenía tras la primera escritura en runs con 2 candidatos | guard de cierre + `tool_choice` forzado |

## 4. Matriz de regresiones (dev/test)

| Check | Resultado |
|---|---|
| `npm run chat:isolation:check` | **8/8 PASS** |
| `npm run delegation:integrity:check` | **9/9 PASS** |
| `npm run delegation:live:check` | **LIVE OK** |
| `npm run orchestrator:delegation:check` | **S3 OK** (5 PASS) |
| `npm run s4:certify` | **S4 OK** |
| `npm run agents:check` | 58/58 |
| `npm run harness:delegation:check` | 5/5 |
| `npm run harness:budget:check` | 4/4 |
| `npm run harness:check` | 14/14 |
| `npm run harness:checkpoint:check` | OK |
| `npm run harness:native:check` | PASS |
| `npm run worker:reactive:check` | exit 0 |
| `npm run memory:check` | 16/16 |
| `npm run memory:hardening:check` | PASS |
| `npm run orchestrator:check` | 12/12 |
| `npm run tools:check` | 9/9 |
| `npm run extensions:check` | PASS |
| `npm run comms:check` | 6/6 |
| `npm run tasks:check` | 10/10 |
| `npm run data:tools:check` | PASS |
| `npm run data:check` | 25/25 |
| `npm run data:chat:check` | 3/3 |
| `npm run data:ui:check` | PASS |
| `npm run org:check` | 13/13 |
| `npm run chat:ui:check` | **16/17** — ver limitación |
| `npm run typecheck` | PASS |
| `npm run build` | PASS |

### Limitación conocida (preexistente, no introducida por este SDD)

`chat:ui:check` falla en “El borrador sobrevive al cambiar de agente y no se
mezcla”. El componente `OfficeAgentChat` no se modificó en este SDD y el fallo
se reproduce con el código anterior. Queda como deuda de UI; no afecta el flujo
de chat, delegación, presupuesto ni datos certificado aquí.

## 5. Cómo probar el producto final (máximo 5 pasos)

Requisitos: `.env.local` con Convex dev, Venice y secretos de servidor.

1. **Arrancar**: en una terminal `npm run dev`; en otra
   `npm run harness:worker:reactive`. Verificar `http://127.0.0.1:3000/api/health`.
2. **Preparar**: entrar a `/agents/office`, crear una sesión, activar
   Prospección en Team y crear una misión (presupuesto ≥ 100k) con objetivo y
   criterios.
3. **Delegar**: en el chat del orquestador pedir un run a prospección con una
   cápsula que incluya colección, candidatos, criterios,
   `escrituras_minimas` y `herramienta_escritura: "data_upsert_record"`.
4. **Supervisar**: en Team → Delegaciones ver queued → running → completed,
   abrir **Ver run** para el transcript/checkpoint y confirmar que el chat
   humano del especialista sigue vacío. En `/data`, verificar los registros
   únicos y la deduplicación por email.
5. **Certificar de nuevo** (opcional, consume inferencia acotada):
   `npm run s4:certify`. Revisar `.harness-runs/s4-evidence.json` y
   `.harness-runs/s4-office.png`.

### Comandos de la suite

```bash
npm run chat:isolation:check
npm run delegation:integrity:check
npm run delegation:live:check
npm run orchestrator:delegation:check
npm run s4:certify

npm run agents:check && npm run harness:check && npm run orchestrator:check
npm run memory:check && npm run tools:check && npm run data:check
npm run comms:check && npm run tasks:check && npm run org:check
npm run typecheck && npm run build
```

## 6. Límites honestos

- El guard fuerza la tool de escritura declarada; no sustituye el juicio del
  especialista para decidir **qué** escribir. La cápsula debe ser explícita.
- La primera inferencia de un run no se recorta; el piso de 8k cubre el prompt
  observado. Un prompt mayor se registra como consumo real y puede agotar la
  misión (se reporta, no se oculta).
- La cancelación es cooperativa; un run ya en inferencia termina y no reanuda
  al padre.
- Sin exactly-once universal para side effects externos: la garantía es
  idempotencia lógica por delegación/turno + dedup de Data + reconciliación.
- Los candidatos de la certificación son de prueba (`example.test`); no se
  usaron datos reales ni servicios externos de prospección.
- **No se hizo merge a main, force push, deploy, cambio de VPS ni de secretos.**
