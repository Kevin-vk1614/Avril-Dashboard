# C4 — UX de chat y ejecución desde sesión nueva

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **Slice:** C4 de `docs/SDD_CHAT_OPERATIVE_UX.md`
- **Resultado:** **PARCIAL / BLOCKED en la investigación real de 3 prospectos.**
  La UX y la cadena chat→misiones→equipo→colección→delegación→worker sí se
  ejecutaron desde navegador; la persistencia de 3 prospectos reales no se
  completó y **no se simula**.

## 1. Cambios de UX y coordinación

- **Copiar tarjetas:** `genUiToPlainText` incluye títulos, campos, filas, pasos y
  aprobaciones visibles; excluye `proposalId`, expiración y metadatos internos.
  Cableado en el botón Copiar de `OfficeAgentChat`.
- **Team picker por estado:** si el orquestador necesita un especialista y no
  hay ninguno activo, el servidor inyecta la tarjeta `team_picker` existente
  aunque el modelo no la emita. No crea una API paralela.
- **Guard de siguiente acción:** tras una aprobación/activación, si el estado
  real exige misión, colección o delegación y el turno cierra con texto, el
  harness fuerza la tool correspondiente (`propose_mission`,
  `data_create_collection`, `delegate_to_agent`) con `tool_choice`.
- **Misión agotada:** un turno no-hijo no se ejecuta si la misión está
  pausada/agotada/cancelada o sin saldo. Evita seguir consumiendo después del
  tope autorizado.
- **Actividades de lectura en runs delegados:** si la cápsula autoriza una
  actividad de lectura (`github_discovery`, etc.) en `actividad_sugerida`,
  `actividades_autorizadas` o `actividades_disponibles`, el run hijo la ejecuta
  con el worker real y espera el resultado; las escrituras/destructivas siguen
  requiriendo propuesta. El prompt del hijo lo indica explícitamente.
- **Precondición de colección:** `delegate_to_agent` rechaza una delegación que
  pide persistir en Avril Data si el workspace no tiene ninguna colección, para
  no descubrir datos sin destino.
- **Normalización:** argumentos nativos anidados (`{"arguments":{...}}`) y tipos
  de campo (`string`→`text`) se aceptan sin relajar la validación de contenido.

## 2. Evidencia del recorrido real (navegador)

Sesión nueva `m979jtv2dcwevqxeg47jvrkx2s8kjbyf`, organización
`md743p3yn797t355tttrga3an18kj237`, solo orquestador + contexto Avril Lab
(Blueprint). No se presembraron equipo, colección ni misión por API.

| Paso | Evidencia |
|---|---|
| Instrucción natural en el compositor | mensaje del SDD enviado desde UI |
| Misión propuesta | tarjeta `propose_mission`; 60k propuestos, editados a **250.000** en la tarjeta |
| Aprobación de misión | misión `sh743gpy59cx3pwaw1d1kpeec58kk6a8`, 250.000 autorizados, sin plan |
| Equipo | tarjeta `team_picker`; Prospección activada; `prospecting` en sesión |
| Colección | `avril_lab_allowlist_prospects` creada por aprobación, dedup por email/public_identifier |
| Delegación | `s97dqq3gr7w3n2s09hb6kcmkhd8kjgg1`, worker real, chat operativo `jx7escwxcbjh0havx850wfnwkx8kjfdj` |
| Run hijo | 43.409 in + 3.862 out; dos consultas reales a GitHub API vía `web-fetch` (`act_mxb4sh9r…`, `act_mxb4so5h…`, HTTP 200) |
| Registros | **0** en la colección; el hijo declaró incompleto y no inventó recordIds |
| Misión final | active · consumido 157.412 / 250.000 · reservado 0 · disponible 92.588 |

Captura: `.harness-runs/c4-ui-driver.png` · log: `.harness-runs/c4-ui-driver.json`.

### Por qué no se cerró la investigación

- El hijo usó búsqueda de **repositorios** (`search/repositories`), que devolvió
  organizaciones/vendors y respuestas truncadas; no cambió a `search/users` ni
  leyó los artefactos completos con `read_artifact`.
- Sin handles/URLs de builders individuales con evidencia textual, no ejecutó
  `data_upsert_record`; reportó 0 registros y el bloqueo, sin inventar datos.
- En un run anterior sí verificó **2 perfiles reales** (`@Shubhamsaboo`,
  `@coleam00`) con la API de GitHub, pero en ese momento no existía la colección;
  no se persistieron.
- No se desactivó ningún guard ni se simuló un resultado para “cerrar” el gate.

**Estado C4: BLOCKED (investigación real de 3 prospectos incompleta).** El flujo
de producto y la infraestructura quedan probados; la receta de descubrimiento
autónomo de 3 builders con evidencia + persistencia aún no es fiable con el
modelo/herramientas actuales.

## 3. Pruebas PASS

| Check | Resultado |
|---|---|
| `genui:copy:check` | 3/3 |
| `genui:copy:ui:check` | PASS (mensaje + tarjeta en portapapeles) |
| `c4:marketing:smoke` | PASS (marketing usa Blueprint, sin acciones externas) |
| `chat:team:check` | C1 OK |
| `chat:mission:check` | C2 OK |
| `chat:continuity:check` | C3 OK |
| `chat:ux:cat:check` | 4/4 |

## 4. Cómo reproducir el caso (máximo 5 pasos)

1. `npm run dev` y `npm run harness:worker:reactive`.
2. Crear organización/sesión nueva con contexto Avril Lab; no añadir agentes,
   colección ni misión.
3. En Office → Chat, enviar la instrucción natural del SDD (allowlist, 3
   prospectos reales, sin contacto, propón presupuesto).
4. Aprobar la misión (editar tope), activar el `team_picker` de Prospección,
   confirmar la colección y esperar la delegación/worker.
5. Revisar chat, Team → Delegaciones → Ver run y Avril Data. Para el gate
   completo deben quedar 3 registros únicos con fuente; hoy el run real devuelve
   BLOCKED y 0 registros.

## 5. Limitaciones abiertas

- Descubrimiento autónomo de **personas** (no repos/orgs) con doble fuente y
  persistencia: requiere una receta/actividad más determinista o un modelo más
  fuerte; no se resolvió en este SDD.
- Las aprobaciones de propuestas creadas dentro de un run hijo no tienen una
  superficie de confirmación en el panel de Delegaciones; por eso las
  actividades de lectura autorizadas por cápsula se ejecutan directas, pero las
  de escritura quedan bloqueadas.
- El presupuesto del padre puede consumir de más en el primer turno por la
  exención de la primera inferencia; el guard de misión agotada evita seguir,
  pero no recupera el exceso.
- Las últimas iteraciones de navegador crearon misiones de 60k (el input editable
  no siempre quedó en 250k) y no llegaron a delegación; la evidencia principal
  del recorrido completo es la sesión `m979jtv…` con 250k y run real.
- `chat:ui:check` quedó **17/17** en la última ejecución; el fallo de borradores
  registrado antes no se reprodujo.
