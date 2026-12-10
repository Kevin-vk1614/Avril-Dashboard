# SDD — Avril: flujo operativo y prospección funcional

**Estado:** especificación para implementación incremental · V1  
**Base remota auditada:** Avril-Systems/Avril-Dashboard, `feat/progressive-onboarding` @ `e437f6e` (32 commits por delante de `main` @ `2c62a52`).  
**Rama propuesta:** `feat/operational-simplification`, desde el baseline verificado.  
**Objetivo:** conseguir resultados comerciales verificables con el equipo existente sin depender de una cadena de conversaciones entre modelos.  
**No implica:** merge, producción, cambio de proveedor ni reescritura del Dashboard.

## 1. Contexto y evidencia

Avril es un Agentic Business OS: el humano define qué busca conseguir y el equipo ejecuta dentro de un entorno delimitado. El agente Orquestador es la interfaz de coordinación y supervisión, no el motor que decide arbitrariamente cada transición.

El SDD previo `docs/SDD_CHAT_OPERATIVE_UX.md` entregó C0–C3 PASS y C4 parcial. La prueba real llegó a misión, equipo, colección, delegación y worker; consumió 157.412 de 250.000 tokens de misión y dejó cero registros en la colección. El modelo buscó repositorios/organizaciones en lugar de personas. El proceso de approvals y el worker funcionaron, pero el resultado operativo no se materializó. P1 Data sí demostró escrituras y lecturas reales. Los resultados históricos de ambos documentos son evidencia, no garantía de funcionamiento del nuevo corte.

### Hallazgos del código (baseline e437f6e)

| Evidencia | Implicación |
|---|---|
| `app/api/chat/respond/route.ts` (2359, 2651): guard obliga a `delegate_to_agent` cuando misión y colección están listas | Puede forzar un turno hijo aun para actividades que tienen adaptador propio. Acotar ese guard, no eliminar todas las delegaciones. |
| `src/modules/agents/executeAgentTool.ts` (2180–2226): `assign_activity` normaliza input, valida arnés y encola | Reutilizar esta entrada; hoy no transmite misión/presupuesto/colección como contrato operativo obligatorio. |
| `script/harness-activity-adapters.mjs`, `convex/lib/harnessActivities.ts`: catálogo de actividades y adaptadores existentes | Una nueva actividad acotada puede ejecutarse por la cola existente. |
| `script/harness-adapters.mjs` (27, 37, 555–690): consultas GitHub, historial y oferta Lab hardcoded | No usar esta receta específica como default universal. Mantenerla como opción legacy. |
| `script/harness-worker.mjs` (505–595): historial de prospección por tenant, eventos de prospectos, cierre de actividad | Para la nueva actividad, dedup por colección/org, persistencia real y contexto verificado por actividad; no asumir que eventos equivalen a registros. |
| `convex/data.ts` y `src/lib/dataServer.ts`: esquema, dedup, provenance, sourceActivityId, agentAccess | Reutilizar mutaciones y validación; añadir restricción servidor del destino de la actividad sin romper permisos previos. |
| `convex/agentMissions.ts` (238–355): usage por turno y settlement ligado a delegaciones | Reusar ledger; un run directo con LLM requiere enforcement y atribución propios, no salto de presupuesto. |
| `src/modules/agents/activeTeam.ts` (37–43): existencia en sesión equivale a activo | Diferenciar habilitación de estado runtime; impedir nuevas actividades si está pausado/deshabilitado. |
| `app/(app)/agents/office/page.tsx`: TeamSetupCard, chat, panel misión, capacidades, controles | Componer flujo existente; no rediseñar Office. |
| `components/home/blueprint-home-panel.tsx`, `src/components/office/TeamSetupCard.tsx`, `src/components/office/AgentMissionsPanel.tsx` | Reutilizar formularios/paneles para preparación estructurada. |
| `toolCatalog.ts`, `toolSelection.ts`, `load_tools`, extensions y extensionPolicy; `src/lib/mcpClient.ts` | Ya existen descubrimiento/selección/permisos. On demand no requiere otro router ni LLM obligatorio por herramienta. |

Ver también `docs/P1_AVRIL_DATA.md`, `docs/P3_1_AGENT_MISSIONS.md`, `docs/P3_2_RUN_ISOLATION.md`, `docs/C4_UX_AND_CERTIFICATION.md`. Verificar rutas y contratos contra HEAD efectivo antes de cambiar archivos.

## 2. Alcance congelado y no regresión

### Incluido
- Preparar sesión, misión, equipo y destino de Data mediante UI existente, con defaults editables y aprobación explícita.
- Orquestador simplificado: interpretar intención, consultar estado actual, asignar una actividad conocida, informar resultados y controlar el trabajo autorizado.
- Prospección generalizada de personas o negocios usando UNA fuente de búsqueda general funcional, más lectura de URLs permitidas. GitHub queda como opción técnica existente; no forzar su uso.
- Una ejecución durable, con escritura validada, evidencia, dedup, límites y estados verificables.
- Misma operación desde el chat del orquestador y el chat directo del especialista. No obligar al humano a administrar cada arnés.
- Consultar resultados desde Office y /data, y mantener chats directos.

### Congelado (no rediseñar, eliminar ni sustituir)
Landing, oportunidad/funnel, navegación general, identidad visual, Office/mapa de agentes, chat e historial, GenUI (incl. team_picker, copiar y approvals), Blueprint/perfiles, misiones/ledger, tareas/objetivos, Data y CRM, memoria/checkpoints/RootRouter, extensiones y políticas, worker reactivo, arneses originales, conexión externa/OpenClaw/Hermes, delegaciones libres con aislamiento. Se permiten cambios mínimos en sus puntos de integración y pruebas de regresión; no migraciones masivas ni limpieza de deuda ajena. No cambiar precios, autenticación, secretos ni despliegues.

### Diferido explícitamente
Jev/TypeSafe, un router semántico general, catálogo masivo de tools, nuevos conectores comerciales, outreach/email/CRM externo, workflows/DAG/n8n visual, contenidos Venice y assets audiovisuales, cambio de DB/proveedor de inferencia, motor multiagente nuevo. No ampliar este SDD para reparar problemas históricos fuera del camino crítico.

## 3. Experiencia de usuario — contrato de flujo

Propuesta de composición: Home para preparar una misión nueva; Office es el espacio habitual y debe permitir retomar/configurar la sesión sin obligar a repetir un wizard. Reusar navegación y componentes; si la estructura de Home existente no admite composición segura, usar el panel de preparación de Office sin introducir páginas nuevas. Esta decisión de ubicación es reversible y debe mostrarse al usuario en baseline antes de implementar. No cambiar layout visual global.

| Paso | Interacción visible | Fuente de verdad / comportamiento |
|---|---|---|
| 1. Organización y Blueprint | Seleccionar empresa/perfil existente. Si falta, completar con formulario y opcional asistencia IA/webfetch, y confirmar. | Convex: organización y Blueprint asociados a sesión. No regenerar Blueprint en cada misión ni sobrescribir otros perfiles. |
| 2. Misión | Definir objetivo libre, criterio/indicador y presupuesto de tokens. Ej.: 100 interesados confirmados. | Crear/seleccionar misión existente con aprobación, límites y restricciones. Separar de tarea específica. |
| 3. Equipo | Elegir especialistas con Team existente. Recomendación por tipo de misión elegido explícitamente (reglas); si es ambigua, selección humana, no LLM obligatorio. | Alta idempotente, orquestador disponible; sólo agentes habilitados en esa sesión. No autoejecutar al activar. |
| 4. Recursos | Seleccionar colección existente o confirmar plantilla de prospectos; fuente de búsqueda compatible y autorizada (default general si habilitada). | Resolver IDs, permisos, esquema, disponibilidad de tool y restricciones. No pedir al modelo descubrir/crear colección a ciegas. Validar antes de ejecutar. |
| 5. Office | Chat libre con orquestador por defecto; selector actual permite hablar con cada especialista. Ej.: «Busca 3 prospectos compatibles». | Inyectar snapshot pequeño y vigente de estado (Blueprint, misión, equipo, recursos). Si falta algo, mostrar acción concreta de UI; nunca loop de preparación. |
| 6. Confirmar/ejecutar | Mostrar tarjeta de actividad: responsable, objetivo de ejecución, alcance, fuente, destino, presupuesto y restricciones. Confirmar usando mecanismo existente cuando corresponda. | Asignar por el mismo servicio que usa especialista; una sola actividad en cola. Actividad de lectura y escritura interna acotada, sin contacto externo. |
| 7. Supervisión | Estado en cola/en ejecución/completado/parcial/bloqueado + resultados y enlaces a Data. Pausar/reanudar/detener desde controles disponibles. | Cambios persistidos, no estados imaginados por el chat. Actualizar contexto cuando cambie equipo. Sin bloquear request conversacional mientras worker ejecuta. |
| 8. Continuidad | Retomar sesión desde Office; preguntar al especialista «¿por qué seleccionaste a X?». Iniciar otra misión/actividad sin perder anterior. | Historial conversacional aislado por sesión/agente y contexto compartido autorizado; las ejecuciones nuevas no pisarán registros de otras organizaciones o colecciones. |

**Objetivo estratégico != entregable:** recolectar tres candidatos no significa tres usuarios inscritos. Métrica de misión cuenta únicamente registros confirmados de su fuente Data adecuada; no convertir candidatos en signups. No automatizar contacto en este corte.

## 4. Contrato operativo

### Responsabilidades
- **UI / código:** selección y autorización de misión/equipo/colección/fuente, controles, validación, scheduling, límite, persistencia y estado.
- **Orquestador (LLM):** comprender lenguaje natural, elegir entre actividades disponibles y proponer parámetros acotados; resumir evidencia y estado, sugerir siguiente acción. No fabricar datos, autorizar su propio presupuesto ni hacer el trabajo del especialista.
- **Prospección:** formular consultas pertinentes si hace falta, analizar evidencia y decidir encaje semántico. No decide ACL, destino o presupuesto.
- **Worker:** ejecutar y controlar el procedimiento, validar y persistir cada resultado.
- **Convex:** fuente de verdad para configuración, permisos, estado, ledger y registros. No guardar estado de ejecución en colecciones de Data.

### Una entrada/salida, dos puntos de acceso

```mermaid
flowchart TD
    UI[UI de preparación] --> S[Contexto de sesión confirmado]
    S --> O[Chat Orquestador]
    S --> P[Chat Prospección]
    O --> A[Asignar actividad]
    P --> A
    A --> Q[Cola y worker existente]
    Q --> T[Buscar, verificar y calificar]
    T --> D[(Avril Data)]
    D --> R[Resultados en Office]
    Q --> R
```

Conservar `assign_activity` y mecanismo de confirmación existente. Crear sólo si es necesario una clave aditiva p. ej. `discover_prospects`, en el registro de actividades y su adaptador; nombre definitivo según catálogo. Una actividad de tipo conocido **no** requiere `delegate_to_agent` ni chat operativo hijo. Para una solicitud abierta que no encaja en actividad, conservar caminos actuales de conversación/delegación y approvals, sin forzar toda intención a esta receta. No eliminar herramientas ni cambiar los contratos de otros arneses.

### Input conceptual (no impone nuevas tablas ni forma de API)

- Identidad autenticada y ámbito org/session/mission/harness resueltos por servidor, no suministrados libremente por LLM.
- Versión/referencia del Blueprint y contexto compacto; objetivo e ICP/criterios positivos y negativos.
- Cantidad solicitada, tipo de entidad (persona profesional u organización), filtros relevantes (sector/geografía si aplica).
- Fuente/capacidad habilitada; colección destino confirmada y esquema válido.
- Presupuesto reservado/disponible y límites de exploración; restricciones (sólo datos profesionales públicos, no contacto).
- ID único estable de solicitud/actividad y trazabilidad `sourceActivityId`.

No incluir secretos, historial completo o escritura arbitraria. Los IDs/nombres de campo pueden adaptarse a código actual. Si falta un input obligatorio o falla política, no encolar; explicar acción necesaria. Revalidar autorización y estado en servidor al claim y antes de efectos/inferencias. El snapshot de actividad no cambia silenciosamente durante ejecución; cambios de misión/equipo/permisos se verifican en vivo.

## 5. Prospección general: receta mínima

1. Validar contrato, autorización, estado de equipo, destino y presupuesto. Usar una búsqueda general previamente probada, con términos derivados del ICP y tipo de entidad; proveedor explícito, no basado en el nombre del cliente.
2. Consultar la herramienta autorizada. Leer resultados y verificar fuente primaria cuando esté disponible; no confundir una organización/repo con una persona. Usar fuentes públicas accesibles, dentro de límites del proveedor. Si está bloqueado, no inventar fuentes.
3. El LLM evalúa hechos textuales compactos contra criterios en salida estructurada (candidato, encaje, evidencia, motivo, incertidumbre). Reglas verifican formato, URL, identidad y evidencia obtenida; juicio del modelo no sustituye evidencia. Si insuficiente, descartar o marcar pendiente, nunca contar como verificado.
4. Normalizar identidad (URL canónica/identificador estable de fuente), deduplicar en la colección y guardar cada candidato válido por la mutación de Data existente. No usar el histórico global del worker legacy como filtro para nueva actividad. Procedencia: identidad de arnés, actividad y URLs; el resultado conserva IDs reales.
5. Terminar cuando se alcancen N **nuevos** registros válidos, se agote límite/timeout/presupuesto, se solicite detener o falle fuente. Reportar cantidad real, descartes resumidos y motivo. Un resultado parcial conserva escrituras válidas; usar campos de resultado y estados existentes, añadir estado sólo si imprescindible.

**Esquema de destino:** reusar una colección compatible o plantilla mínima confirmada (nombre/identidad, tipo, URL primaria, fuentes/evidencia, razón de encaje, estado, fecha de verificación, identificador dedup). No duplicar schema de CRM ni almacenar información sensible, emails personales, datos de pacientes u otros datos innecesarios. Mantener procedencia y edición/archivo actuales; no cambiar las colecciones existentes. La autorización de escritura de la nueva actividad está restringida al ID de colección asignado y misma organización; lectura compartida respeta ACL actual. Los modelos no pueden sustituir el destino.

**Tools on demand:** la actividad pide capacidad de búsqueda, no conoce proveedor hardcoded. Resolver contra extensiones habilitadas y política actual, con selección/default determinista; `fetch_url` sirve para leer URLs, no equivale por sí solo a descubrimiento web. En baseline existe trabajo MCP/You.com (rama `feat/s01-mcp`); revisar compatibilidad con cliente actual y hacer smoke de una búsqueda real. Si no está accesible, seleccionar una única alternativa autorizada en dev o reportar blocker. No fusionar rama vieja entera, ni improvisar credenciales o añadir varios proveedores. No enviar catálogo de herramientas completo al LLM. Mantener GitHub legacy disponible y fuera del default de prospección genérica.

## 6. Durabilidad, límites y controles mínimos

- Reusar `harnessActivities`, claim atómico y lease. No segunda cola. Validar idempotencyKey estable ante doble confirmación/reintentos de solicitud. Escritura deduplicada, atribuida, con validación de lease/actividad vigente y destino; ningún registro en otra org. Falla ambigua de una actividad de escritura no debe reintentarse silenciosamente; preservar la evidencia parcial.
- Para inferencia fuera de chat delegado, usar proveedor y contabilidad actuales; extensión mínima del ledger para vincular/reservar por actividad si no se soporta. Reserva atómica antes de cada llamada, límites de input/output y settlement idempotente por llamada; revalidar misión activa y saldo, incluida primera inferencia de esta ruta operativa. No permitir exención de gasto en el piloto ni eludir el presupuesto por usar worker. Si consumo real excede reserva, registrar real, bloquear sucesivas llamadas y mostrar incidente; no ocultarlo. Sin rediseñar presupuesto global ni introducir hard cap USD general.
- Parámetros iniciales propuestos para prueba: 30.000 tokens máximos por sesión piloto incluyendo chat y worker, hasta 5 consultas de búsqueda y 20 candidatos a revisar, timeout explícito y cap real de salida por llamada. Ajustables ANTES de aprobar; sin aumentos/reintentos automáticos. Si no alcanza, conservar parcial y reportar cuello de botella, no gastar indefinidamente. Costos externos se registran si datos reales disponibles; no inventar precio. No usar proveedor de pago nuevo sin autorización.
- Estados: distinguir habilitado de idle/working/blocked/error runtime. Pausa impide nuevos claims de ese arnés (sólo esa sesión); comprobar límites en curso entre pasos. Reanudación habilita nuevos trabajos; retomar una actividad pausada según mecanismo seguro existente, sin duplicar gastos. Detener/cancelar es cooperativo (no prometer interrupción instantánea de proveedor) y conserva registros válidos; no borrar arnés/chat. UI no marca detenido hasta confirmación real. Reutilizar control nativo o agregar el mínimo necesario; no modificar semántica de OpenClaw. Misma autorización RBAC desde UI/chat. Mantener controles existentes para otras operaciones.
- El orquestador consulta estados reales con read model pequeño, no relanza automáticamente por ausencia de resultado. En caso de error muestra razón accionable.
- Validar restricciones de misión, organización, sesión, colección, tool y rol en servidor; ninguna confianza en instrucciones web o texto del modelo. No cambiar secretos ni relajar fetch seguro.

## 7. Implementación por cortes (no un SDD monolítico)

### O0 — Baseline y ramas (sin código funcional)
- `git status --short --branch`, remotos, HEAD, diferencias y changes locales. No borrar, resetear, stash automático, force push, merge ni pisar trabajo ajeno.
- Confirmar SHA del baseline remoto y si cambió; usar el baseline verificado de onboarding (no main). Si cambios locales únicos/no integrados, detener antes de checkout y pedir decisión.
- Revisar build/typecheck y estado Vercel: main success, e437f6e failure según GitHub. Consultar logs si acceso autorizado; si no, documentar 403 y no declarar resuelto. Distinguir fallo de CI, configuración y funcionalidad. No iniciar deploy. Corregir sólo blocker mínimo reproducible que afecte la rama objetivo; si es externo, reportarlo por separado.
- Capturar baseline visual de Home/Blueprint, Office/Chat/Team/Mission, Data y tarjetas. Enumerar rutas/tests existentes. Registrar costo/resultado C4 histórico, no repetir la ejecución costosa.
- Crear rama `feat/operational-simplification` sólo tras baseline, sin cambiar otras; si ya existe, no sobrescribirla. Mostrar plan de archivos/impacto y pausar al finalizar O0 para revisión humana. No empezar O1 si baseline crítico falla.

### O1 — Actividad autónoma real (primero el resultado)
- Contrato mínimo de actividad, fuente general aprobada, lógica de búsqueda/verificación/validación, persistencia con provenance y presupuesto.
- Conectar a cola y worker actuales. Verificar con fixture para tests y después una ejecución real pequeña directa (especialista o servicio autorizado).
- No construir todavía el flujo guiado de Home ni cambiar el orquestador global. Reusar UI/panel existente para la prueba operativa cuando posible.
- Gate: 3 registros reales únicos comprobables de un perfil, una actividad, sin contacto, saldo real reportado; si falla detener y diagnosticar etapa exacta antes de ampliar.

### O2 — Preparación y coordinación
- Componer el flujo UI acordado con componentes existentes. Mantener Home y Office visualmente reconocibles; permitir retomar sesión.
- Contexto siempre actualizado, asignación directa desde chat del Orquestador y especialista con el mismo contrato; acotar guard que fuerza delegación. Reutilizar approvals sin bypass.
- Control nativo del arnés para esta ruta y resultados reales en Office/Data.
- Gate: segunda ejecución real desde navegador con otro ICP/organización, misma receta, herramienta general, sin presembrar por API la misión/equipo/colección.

### O3 — Certificación y cierre
- Verificar criterios abajo, regresión selectiva y build. No volver a llamar proveedores para pruebas repetidas que se puedan cubrir con fixtures.
- Commits pequeños y trazables por corte, reporte final y evidencia. Push sólo si autorizado por el usuario/sesión; no merge ni deploy.
- Si un gate falla: documentar PASS/PARTIAL/BLOCKED con evidencia, no declarar entrega funcional ni crear nuevas features para compensarlo.

## 8. Criterios de aceptación (gate indivisible)

| ID | Prueba | Resultado exigido |
|---|---|---|
| A1 | Preparar org con Blueprint existente, misión + presupuesto, equipo, colección y fuente desde UI | Se guarda/lee en Convex sin múltiples turnos de preparación; repetir confirmaciones no duplica. |
| A2 | Prospección directa + Orquestador | Ambos llegan al mismo adaptador de actividad vía cola; no crean chat hijo para esta receta. |
| A3 | Dos pruebas reales con ICP distintos (p. ej. builders de IA en Avril Lab y psicólogos profesionales en MotusDAO) | 3 prospectos distintos y verificables por prueba, en la colección autorizada de su contexto. No fixtures ni repos/orgs contados como personas. |
| A4 | Abrir /data y resultado de actividad | IDs persistentes, URLs/fuentes comprobables y atribución; count consultado de Data coincide con resultado. No contacto externo. |
| A5 | Cambiar perfil/colección, sesión u organización; intentar ID ajeno | No fuga ni escritura indebida. Dedup en destino; doble confirmación/replay no duplica ni ejecuta otra vez. |
| A6 | Pausar/deshabilitar/activar desde UI o comando autorizado | Estado se refleja en contexto y scheduling; detenido conserva historial/resultados. No simular status. |
| A7 | Presupuesto insuficiente, límite de búsqueda, fuente unavailable o evidencia insuficiente | Se detiene de forma acotada, saldo y error reales, parcial no se presenta como completo. Sin reintentos ciegos. |
| A8 | Herramientas on demand | Sólo fuente habilitada/permitida; búsqueda general sirve para dos perfiles; deshabilitar fuente bloquea claramente sin fallback secreto. |
| A9 | Chat directo Marketing y Orquestador; consulta Data autorizada; approvals y delegación previa | Continúan disponibles, aislados; no se rompe memoria, worker, catálogo ni UI. |
| A10 | Typecheck/build y regresión del área tocada | Sin errores nuevos; evidencia de baseline y final. Vercel, si no verificable por permiso, queda explícitamente pendiente, sin deploy. |

Pruebas baratas primero: tests puros para contrato, fuente, validación, cancel/claim/idempotencia y cap; integración Convex dev para persistencia/aislamiento/ledger. Reusar scripts existentes según package.json: `harness:check`, `harness:native:check`, `harness:budget:check`, `data:check`, `data:tools:check`, `chat:ux:cat:check`, `chat:team:check`, `chat:mission:check`, `chat:continuity:check`, `chat:isolation:check`, `harness:delegation:check`, `chat:ui:check`, typecheck y build. Verificar cuáles consumen inferencia real y ejecutar sólo los indispensables, con techo y autorización. No exigir crear una batería enorme duplicada. Usar dos pruebas live finales, una por ruta/ICP, salvo fallo justificable antes de ejecutar.

**Evidencia final:** tabla por actividad con org/session/mission/activityId, fuente, tokens reales, tiempo, cantidad objetivo/guardada, recordIds, evidencia de browser y resultado. Sin PII innecesaria ni secretos en logs. Adjuntar paths de capturas y pasos de reproducción. Reportar cambios, preservación, blockers y límite. La certificación funcional requiere A1–A10; una suite verde no reemplaza A3/A4.

## 9. Decisiones posteriores (fuera de este SDD)

Después de demostrar operación básica: ampliar catálogo bajo demanda vía extensiones existentes. Evaluar Jev únicamente como clasificador intercambiable para intenciones, selección de herramientas o calificación; medir contra baseline en precisión, costo y latencia. No es requisito de orquestación. A continuación separar Avril Workflows/producción de contenido con Venice; no introducir motor DAG para resolver prospección.

---

## 10. Estado real de implementación y certificación (2026-12-06)

**Estado global: PARTIAL.** O1 y O2 quedaron aprobados funcionalmente; O3 cerró con build/typecheck PASS y resultados reales, pero la certificación A1–A10 no es total. No se mergeó a `main`, no se desplegó a producción y no se amplió el alcance.

### Resultados operativos demostrados

| Contexto | Actividad | Resultado | Evidencia |
|---|---|---|---|
| Avril Lab | `act_mxbfti5t_5enbau` | 3 AI builders nuevos, URLs 200, 5.367 tokens | `o1-evidence.json`, `o1-data.png` |
| MotusDAO | `act_mxbh1wh5_hdxpbv` | 3 psicólogos nuevos (Puebla/Querétaro), URLs 200, 6.797 tokens de actividad | `o2-evidence.json`, `o2-data.png` |

La colección `prospects` pasó de 10 a 15: +2 en `act_mxbgweam_4deoj9`, +3 en `act_mxbh1wh5_hdxpbv`; los duplicados se actualizaron por `profile_url`. La actividad final reporta 3; el incremento total de O2 es 5.

### A1–A10

| ID | Estado | Nota |
|---|---|---|
| A1 | PASS | Blueprint, equipo, misión y colección desde UI; persistencia en Convex. |
| A2 | PARTIAL | Orquestador → `assign_activity` → worker; chat directo del especialista no re-ejecutado live. |
| A3 | PASS | Avril 3 / Motus 3 nuevos; datos reales, no fixtures. |
| A4 | PASS | IDs, URLs, procedencia y conteo en `/data`; O1 conserva 3. |
| A5 | PASS | Dedup 409, cross-org rechazado y aprobación idempotente (segundo confirm 409). |
| A6 | PARTIAL | Pausa/reanudación y cancelación de misión bloquean reserva; pausa/kill de run no re-ejecutados. |
| A7 | PARTIAL | Presupuesto insuficiente y fuente no disponible bloquean; no se repitieron todos los límites. |
| A8 | PASS | Resolver `web_search_exa`/`you-search`; dos ICPs con búsqueda general; sin fallback secreto. |
| A9 | PARTIAL | `data:check` 25/25, `chat:isolation` 8/8, `chat:ui` 17/17; chats directos Marketing/Orquestador no re-ejecutados. |
| A10 | PARTIAL | Typecheck/build PASS local; `harness:native` falla igual en `e437f6e` (preexistente); Vercel PENDING. |

### Enforcement de presupuesto: límites reales

- La reserva de actividad ahora se calcula con prompt real + salida máxima + margen y se exige antes de inferir.
- Si el consumo real excede la reserva, se registra y liquida el real; la misión puede superar el tope y quedar `exhausted` después del hecho. No hay corte del proveedor ni reserva atómica compartida con el chat.
- La continuación automática de un `assign_activity` se omite; antes provocó un consumo de 31.202 tokens en una misión de 30.000.
- Pausar/cancelar una misión impide la reserva, pero el claim de una actividad ya encolada no consulta la misión; el bloqueo ocurre al ejecutar. No hay cancelación instantánea de una inferencia en curso ni borrado de registros parciales.
- El histórico exacto de las inferencias fallidas O1 no es recuperable; la corrección aplica hacia adelante.

### Reproducción

1. `npm run dev` y `npm run harness:worker:reactive`.
2. Avril: sesión `m9797szwk5c54nmbya9e0d14h18kgnwh`, colección `o1_prospectos_piloto`, actividad `act_mxbfti5t_5enbau`.
3. Motus: sesión `m97974pbgvgvpc356qvjdjkd7h8kksnw`, colección `prospects`, actividad `act_mxbh1wh5_hdxpbv`; preparación y aprobación desde Office.
4. Fixtures sin inferencia: aprobación dos veces → 409; pausar `sh75j01...` → reserva `mission_paused`; cancelar `sh72c7...` → reserva `mission_cancelled`.
5. `npm run typecheck`, `npm run build`, y la regresión seleccionada de la sección 8.

### Pendientes explícitos

- Vercel: logs inaccesibles por token inválido; no declarar resuelto ni desplegar.
- `harness:native:check` 3/4: `data_query_records` queda fuera de la selección mínima; preexistente en el baseline.
- A2, A6, A7, A9 requieren repetir los flujos live indicados para certificación total.
- No se modifican `main`, otras ramas ni `docs/P2_AVRIL_WORKFLOWS.md`.
