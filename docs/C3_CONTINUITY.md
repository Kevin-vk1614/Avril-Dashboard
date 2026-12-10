# C3 — Continuidad tras aprobaciones y conservación del objetivo

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **Slice:** C3 de `docs/SDD_CHAT_OPERATIVE_UX.md`
- **Estado:** verificado en dev; sin merge a main ni deploy.

## 1. Continuación automática

Al confirmar una propuesta exitosa, el endpoint de chat:

1. ejecuta la acción una sola vez (claim atómico existente);
2. persiste el resultado real en el hilo;
3. construye un mensaje `[Sistema · propuesta confirmada]` con la acción, el
   resultado y el **objetivo original del usuario** (último mensaje humano que no
   sea “Confirmo:” ni un mensaje de sistema);
4. invoca de nuevo el mismo Agent Harness para el orquestador, en el mismo chat,
   con la instrucción de continuar, no repetir la acción y presentar la
   siguiente propuesta si hace falta.

No se pide “continúa”. El usuario solo aprueba/niega la siguiente tarjeta.

El fallo de la continuación **no invalida** la acción confirmada: el resultado
ya está persistido y se devuelve un aviso. La respuesta incluye
`continuation: { ok, reply, requiresConfirmation, proposal }` para diagnóstico.

### Guard de continuación

Si el turno de continuación cierra con texto y **no hay misión activa**, el
harness fuerza `propose_mission` con `tool_choice` (máx. 2 intentos) en el mismo
turno. Así no se acepta “propongo la misión” como texto sin tarjeta real. Es un
guard de estado, no un prompt adicional al flujo normal.

## 2. Secuencia verificada

`npm run chat:continuity:check` → **C3 OK**:

```text
PASS  Acción propuesta: data_create_collection
PASS  Colección confirmada y continuación automática ejecutada
PASS  La continuación propone la misión sin pedir “continúa”
PASS  Misión creada con el presupuesto y continuación posterior
PASS  Objetivo conservado y doble confirmación sin duplicar
```

El test parte de una sesión con orquestador + Prospección, pide “3 prospectos
para la allowlist” y confirma la colección; la continuación propone la misión
sin otro mensaje del usuario. Al confirmar la misión con 120.000 tokens, el
hilo conserva el objetivo de allowlist/3 prospectos y la doble confirmación
devuelve 409 sin duplicar.

## 3. Invariantes preservadas

- Un claim consume la propuesta una sola vez; doble clic/reload no duplica.
- La continuación no aprueba implícitamente otras acciones: si hace falta otra
  escritura, genera una nueva propuesta y espera confirmación.
- Se conservan los límites por turno, el guard de loops, el aislamiento
  chat/run, los checkpoints y el presupuesto de misión.
- Un fallo transitorio no reintenta el mismo efecto sin autorización.

## 4. Límites

- La continuación es síncrona dentro de la confirmación (puede tardar el turno
  del modelo); el `maxDuration` de la ruta es 300 s.
- Si el objetivo original no está en los últimos 20 mensajes, se usa el de la
  conversación/misión; el historial completo sigue disponible.
- El guard de loops existente sigue cortando repeticiones idénticas; C3 no lo
  desactiva.
