# C1 — Gestión del equipo desde conversación

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **Slice:** C1 de `docs/SDD_CHAT_OPERATIVE_UX.md`
- **Estado:** verificado en dev; sin merge a main ni deploy.

## 1. Decisión

No se creó una API paralela. Se reutiliza el mecanismo existente:

- el orquestador emite una tarjeta **`team_picker`** (GenUI) con los agentes
  concretos, su propósito y recomendación;
- la tarjeta NO muta por texto: el usuario selecciona y pulsa **Activar y
  continuar**;
- el clic llama al endpoint existente `/api/orchestration/agents/native`, el
  mismo que usa Team;
- el servidor revalida organización, sesión, membresía y rol (`operator+`), y la
  activación es idempotente (`created: false` si ya existe).

## 2. Cambio de capacidad de lectura

Al activar un especialista se le asigna la capacidad **existente** de lectura
web (`web-fetch/fetch_url`, solo lectura) de la organización. Es necesaria para
investigar con fuentes públicas y evita que el usuario tenga que abrir Team para
configurarla. No se crea ninguna integración, extensión ni gasto nuevo.

La tarjeta lo informa: «La activación incluye la capacidad existente de lectura
web (`fetch_url`)… no habilita escrituras externas».

La activación del agente es la confirmación humana de ese permiso de lectura.
La capacidad se crea/asiigna de forma idempotente por organización, sesión y
agente (`ensureWebFetchCapability`).

## 3. Evidencia

`npm run chat:team:check` → **C1 OK**:

```text
PASS  Instrucción natural genera team_picker sin mutar
PASS  Confirmación activa Prospección y es idempotente
PASS  Prospección recibe lectura web (fetch_url) existente
PASS  Otra organización no puede activar agentes en la sesión
```

El test parte de una sesión nueva con **solo el orquestador** y contexto de
empresa (Blueprint). La instrucción natural genera la tarjeta; antes de
confirmar, `listSessionAgentsServer` sigue devolviendo solo `swarm-strategy`.
Tras confirmar aparecen `swarm-strategy` y `prospecting`; repetir no duplica.

## 4. Límites

- La selección/confirmación real de la tarjeta desde navegador se certifica en
  C4 (Playwright). C1 valida el contrato y el mismo endpoint que usa la tarjeta.
- El rol `viewer` sigue rechazado por `atLeast(operator)` en Convex (cubierto por
  las pruebas de organización/RBAC existentes); C1 añade la prueba de sesión de
  otra organización.
- No se cambió el comportamiento de Team manual.
