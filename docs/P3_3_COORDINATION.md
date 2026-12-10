# P3.3 — Coordinación y chat observable

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **Slice:** S3 del `docs/SDD_CHAT_ORCHESTRATION.md`
- **Estado:** implementado y verificado en dev. Sin merge a main, sin producción.

## 1. Objetivo del slice

Que el orquestador **coordine de verdad** y que el operador pueda supervisar el
run sin confundirlo con la conversación humana:

- una charla normal no crea actividad ni delegación;
- una orden real ejecuta `delegate_to_agent` y despierta al especialista;
- el padre recibe el resultado y decide si queda trabajo autorizado;
- si falta permiso/presupuesto, lo dice en vez de inventar;
- el run es visible/recuperable desde las superficies existentes.

## 2. Cambios

### 2.1 Prompt del orquestador

`src/modules/agents/buildAgentSystemPrompt.ts`:

- **Protocolo de coordinación** (sólo orquestador): delega con
  `delegate_to_agent`; una tarea de Kanban, un mensaje de inbox o decir
  “delegué” no crean un run; cápsula mínima (objetivo, criterio, entradas,
  restricciones); espera la reanudación; verifica criterios; delega el siguiente
  paso si queda trabajo autorizado; se detiene al cumplirse; reporta bloqueos;
  no usa el chat del especialista como transcript; profundidad 1.
- **Bloque de misión**: título, objetivo, estado, presupuesto autorizado/
  consumido/reservado/disponible, criterios, autorizaciones y restricciones.
  La regla explícita es no ampliar presupuesto/permisos y pedir intervención si
  no alcanza.
- Se carga la misión **antes** de construir el prompt (no después), para que el
  agente decida con el saldo real.

### 2.2 Cierre honesto de una delegación pendiente

`src/modules/agents/turnClosing.ts`:

- `delegate_to_agent` se reconoce como capacidad pendiente (`queued`/`running`).
- El cierre muestra `delegationId`, `activityId` y el especialista, y afirma que
  **no** está completada. Antes el cierre genérico hablaba de “lectura”.

### 2.3 Reanudación con criterio

`app/api/orchestration/delegations/run/route.ts` (`resumeMessage`):

- el padre recibe el resultado y debe verificar los criterios;
- puede delegar el siguiente paso si queda trabajo autorizado y saldo;
- debe detenerse si se cumplió;
- no reabre ni repite el run sin un objetivo nuevo.

### 2.4 Guard de cierre con escrituras exigidas (S4)

La certificación S4 mostró que el especialista podía cerrar tras una lectura o
repetir una consulta aunque la cápsula pidiera escribir. En vez de añadir más
prompts, el harness usa la cápsula como contrato:

- `capsule.escrituras_minimas` (o `escrituras.length`) declara cuántas
  escrituras debe ejecutar el run;
- `capsule.herramienta_escritura` y `capsule.escrituras` pueden indicar la tool
  y la llamada exacta;
- si el modelo termina o repite una consulta antes de cumplirlas, el loop
  fuerza `tool_choice` a esa tool (máx. 2 intentos) y continúa el mismo turno.

La escritura la ejecuta la tool real (`data_upsert_record`), en el mismo chat,
checkpoint y presupuesto. La deduplicación de la colección impide duplicados
aunque el modelo reintente. Evidencia: `npm run s4:certify` → 3 emails únicos,
0 duplicados, sin intervención manual.

### 2.5 Observabilidad en la superficie existente

- `GET /api/orchestration/delegations?sessionId=&delegationId=` devuelve el
  detalle recuperable de un run: delegación, chat operativo, mensajes, tool
  calls y checkpoint. Valida organización/sesión y que la delegación pertenezca
  a la sesión.
- `src/components/office/AgentDelegationsPanel.tsx` (panel ya existente):
  - muestra `delegationId`, `activityId`, `childChatId`, reserva, checkpoint y
    `parentResumedAt`;
  - botón **Ver run** que expande el transcript del run (mensajes + tools +
    checkpoint) sin abrir una pantalla nueva;
  - el polling de 4 s sigue mostrando las transiciones
    queued → running → completed/failed/blocked/cancelled.
- No se añadieron pantallas ni se mezcló el transcript operativo con el chat
  humano.

## 3. Evidencia

### Conversation normal vs. run real

`npm run orchestrator:delegation:check` → **S3 OK**:

```text
PASS  Conversación normal sin actividad falsa
PASS  El orquestador ejecutó delegate_to_agent
PASS  Run real, reanudación del padre y chat humano intacto
PASS  Transcript del run recuperable — 2 mensaje(s)
PASS  Misión liquidada — consumed=41561 reserved=0
```

El test usa organización/sesión nuevas, activa prospecting, crea una misión de
80k y:

1. envía una conversación normal con modelo `mock` → cero delegaciones;
2. envía una orden explícita con modelo real → `toolCalls` incluye
   `delegate_to_agent` con éxito;
3. espera el run real, verifica `completed`, actividad `completed`,
   `parentResumedAt` y el mensaje `[Sistema · delegación completada]` en el chat
   del orquestador;
4. verifica que el chat humano del especialista sigue vacío;
5. recupera el transcript por el endpoint de detalle;
6. verifica reserva 0 y consumo contabilizado.

### Regresiones

- `npm run orchestrator:check`: 12/12 (incluye protocolo de delegación y bloque
  de misión).
- `npm run turn:closing:check`: 4/4 (delegación pendiente no se declara
  completada).
- `npm run typecheck`: OK.
- `npm run data:ui:check`: PASS.
- `npm run chat:ui:check`: **16/17**. El fallo
  “El borrador sobrevive al cambiar de agente y no se mezcla” es **preexistente**:
  el componente `OfficeAgentChat` no se tocó en este SDD y el mismo test ya
  fallaba con el código anterior. Se registra como deuda de UI, no como
  regresión de P3.3.

## 4. Límites

- La coordinación de varios pasos (delegar → resultado → delegar el siguiente)
  se apoya en el prompt y en la reanudación reactiva; la certificación con una
  misión de 3 prospectos se hace en S4.
- El bloqueo por presupuesto/permiso se comunica cuando la tool devuelve el
  error y el prompt de misión muestra el saldo; no se inventa un estado de
  “misión completada”.
- El panel muestra el transcript con un tope de 120 mensajes y 10 tools; el
  historial completo sigue en `messages`/`agentToolCalls`.
- Sin nuevas pantallas, sin deploy, sin merge a main.
