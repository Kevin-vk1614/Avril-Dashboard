# SDD correctivo — De objetivo en chat a ejecución real

**Repositorio:** Avril-Systems/Avril-Dashboard  
**Rama:** `feat/progressive-onboarding`  
**Baseline reportado:** `91ced3c` (SDD S0–S4 completado); verificar HEAD actual antes de intervenir.  
**Complementa:** `docs/SDD_CHAT_ORCHESTRATION.md`. No reemplaza sus invariantes ni reabre la arquitectura.

## 1. Objetivo de producto

Un usuario entra a una organización/sesión nueva y expresa un objetivo de negocio en lenguaje natural. El orquestador entiende el objetivo, propone/configura el equipo y los recursos necesarios, solicita las autorizaciones correspondientes, delega el trabajo y retoma automáticamente el flujo después de cada aprobación hasta devolver resultados verificables.

El usuario define **qué** quiere y aprueba **qué está autorizado**. No necesita conocer IDs, nombres de tools, cápsulas, endpoints, schema, parámetros del worker ni cargar misiones mediante consola/API. Las tarjetas de chat son controles reales, no simulaciones, y Team conserva su utilidad para supervisión y gestión manual.

## 2. Evidencia de la prueba de usuario

Sesión local TryingLab-Founders, organización Avril. Se solicitó investigar tres prospectos nuevos para la allowlist de Avril Lab, persistirlos en Avril Data y no contactar a nadie.

| Hallazgo | Evidencia y alcance |
|---|---|
| Blueprint | Funciona: v3/v4 guardadas con hechos, hipótesis y estado pendiente de revisión. Preservar. |
| Activación del equipo | Tarjeta de recomendación funcional al confirmarla manualmente; pedir activación en texto no llegó a activar Prospección. No dar por probado un fallo de persistencia: después del clic manual se confirmó agente activo en Team. |
| Colecciones | `data_create_collection` propuso y creó `allowlist_prospects` tras confirmación. Preservar permisos, confirmación y dedup. |
| Continuidad | Tras crear la colección, se perdió el resto de la orden; al pedir continuar se detuvo un loop de herramienta idéntica. Diagnosticar el cursor/estado real; no desactivar la protección de loops. |
| Misiones | No aparecen `create_mission` / `propose_mission` en el catálogo. La sección Misiones de Team mostraba “Sin misiones en esta sesión” sin control visible de creación. La API `/api/orchestration/missions` ya existe. S4 creó la misión por POST directamente, no por interacción de usuario. |
| Estado operativo | El orquestador infirió ausencia de misión/presupuesto a partir de “sin plan, objetivos: ninguno, 0 tareas”. Debe leer estado real de misión separado del plan. |
| Objetivo | En un turno transformó descubrir prospectos nuevos en enriquecer candidatos que el usuario debía entregar. Más tarde recuperó el objetivo correcto. Preservar semántica y restricciones a lo largo de aprobaciones. |
| Delegación | Intento previo a activar Prospección devolvió `child_not_in_session`, bloqueo coherente. Luego agente activo pero misión no creada; no se probó todavía un run real desde chat en ese caso. |
| Copiar | El botón copiar respuesta no incluye contenido visible de tarjetas generativas. Deuda menor, reparar sin rediseño. |

El SDD anterior certificó la infraestructura con datos sintéticos, no la experiencia completa desde sesión nueva. No volver a marcar certificación UX PASS sólo porque pasen scripts que preconfiguran el entorno.

## 3. Contratos e invariantes

- Mantener un único runtime, worker, cola, catálogo de tools, protocolo de propuestas, implementación de misiones y mecanismos de seguridad actuales. Reusar `agentDelegations`, `agentMissions`, `agentMissionUsage`, `agentToolProposals`, checkpoints y Avril Data.
- El servidor decide permiso, organización, sesión, identidad del orquestador, presupuesto y alcance; no confiar en texto del modelo ni argumentos del cliente para escalar privilegios. El especialista no puede autorizarse misiones/presupuesto ni constituir el equipo.
- Las acciones que cambian estructura/equipo, autorizan consumo o modifican permisos deben seguir el mecanismo de autorización existente y requerir confirmación humana cuando corresponda. Una orden en texto puede generar una propuesta accionable; no fingir que fue aplicada. La tarjeta de aprobación debe presentar la acción concreta, alcance y consecuencias.
- El usuario debe poder activar un agente y crear una misión tanto desde el chat como manualmente en Team. No obligarlo a navegar fuera del chat para completar el caso principal.
- La misión autoriza el gasto de inferencia; el plan/objetivos del sistema de planificación son conceptos relacionados, no equivalentes. Verificar los requisitos reales del backend: la API acepta planId/objectiveId opcionales. No introducir una dependencia artificial de plan para crear una misión o delegar.
- Una aceptación consume una propuesta una sola vez, revalida vigencia y alcance; retry/doble clic/reload no duplica efectos. La continuación no implica aprobación implícita de otras acciones.
- Conservar separación chat humano/run operativo, integridad de ejecución y presupuestos del SDD anterior. No eliminar dedup, leases, guard de loops, límites por turno, controles de misión ni autorización de escrituras.
- No declarar éxito con texto, tarjetas o evidencia sintética donde se requiera investigación real. Si no hay capacidad de búsqueda habilitada, identificar el bloqueo real y no inventar resultados ni depender de que el usuario aporte candidatos.
- No tocar Lab, launchers, VPS, proveedores, RootRouter, onboarding, Opportunity Engine, integraciones externas, multi-hop, recurrencia o Avril Workflows. No merge a main ni deploy de producción.

## 4. Slices autónomos

### C0 — Reproducción y mapa de capacidades

Leer AGENTS.md; para Convex, leer convex/_generated/ai/guidelines.md. Revisar S0–S4, código actual, auth/RBAC y estado de la rama. Reproducir los fallos del caso desde sesión nueva sin precrear agentes, colección ni misión mediante scripts de certificación.

Inspeccionar catálogo/autorización/ejecución y selección de herramientas (`src/modules/agents/toolCatalog.ts`, `toolSelection.ts`), protocolo de aprobación, código de tarjetas, mutaciones/acciones de Team, backend de misiones y read model de estado. El selector tiene maxTools=14 por defecto y ordena antes de truncar; verificar si una tool solicitada por load_tools puede quedar descartada y si se informa fielmente cuáles llegaron al proveedor. Diagnosticar con evidencia, no asumir que ésa es la causa del loop.

**Gate:** reproducir faltantes o explicar con evidencia si ya resueltos; baseline documentado, test de regresión por defecto reproducible. No hacer auditoría general del producto.

### C1 — Gestión del equipo desde conversación

Conectar intención “activa Prospección” / “configura el equipo recomendado” a una capacidad real del orquestador, usando el mecanismo de propuesta y activación de Team existente. Elegir nombres de tools consistentes con el catálogo actual; no crear APIs de activación paralelas.

La propuesta debe listar los agentes concretos que cambiarían, explicar propósito y admitir selección/confirmación. Tanto la tarjeta como el chat deben usar el mismo servicio de activación, misma sesión y política. Al confirmar, comprobar en backend el agente registrado y comunicar resultado real; si ya está activo, devolver éxito idempotente sin crear otro. La activación manual existente sigue funcional.

**Gate:** desde sesión con sólo orquestador, instrucción en lenguaje natural genera acción válida; sin confirmar no hay mutación; al confirmar Prospección aparece en Team y es seleccionable para delegación en esa sesión. Repetir no duplica; sesión ajena/rol no autorizado se rechazan. No atribuir el error anterior a un fallo de Team sin reproducirlo.

### C2 — Misiones operables y presupuesto autorizado

Exponer al orquestador capacidades reales de consulta de misiones/saldo y propuesta de creación, reutilizando la API y servidor de misiones. El modelo propone objetivo, criterios medibles, autorizaciones, restricciones y tope de tokens fundamentado en la tarea; el usuario puede revisar/modificar el presupuesto antes de aprobar. El modelo nunca lo crea/amplía unilateralmente.

Agregar una forma manual, visible y mínima de crear misión en el panel Misiones de Team. Reusar acciones/servicio y componentes de autorización; evitar segundo sistema de presupuestos. Mantener controles existentes de estado, visualización de consumo y pausa/reanudación/cancelación. Ajustar read model y prompts para informar misión, plan y objetivos por separado, y mostrar saldo disponible real.

Corregir descubrimiento/carga de capacidades: la tool permitida solicitada debe quedar realmente seleccionada cuando se necesita, sin exceder límites deliberados ni abrir herramientas de un rol ajeno. Reportar desconocida/denegada/no cargada distinguibles. No enviar el catálogo completo al modelo indiscriminadamente.

**Gate:** chat propone misión sin crearla, aprobación crea una única misión con presupuesto exacto confirmado, Team la muestra, delegación puede usarla; creación manual equivalente funciona. Rechazo sin permisos, presupuesto inválido, expansión no autorizada y expiración/doble confirmación. Pruebas de selección bajo límite y aislamiento por organización/sesión. Una misión sin plan se maneja según el contrato real de backend, no heurísticas del modelo.

### C3 — Continuidad después de aprobaciones y conservación del objetivo

Reutilizar estado, mensajes, propuesta y checkpoint para guardar/reconstruir el objetivo original y acciones pendientes. Al confirmar una propuesta válida, procesar resultado real, actualizar estado observado y reanudar automáticamente el trabajo autorizado o presentar la siguiente aprobación necesaria. No requerir “continúa” del usuario. Rechazo/cancelación/expiración deben detener o replantear honestamente, nunca reintentar el mismo efecto sin autorización.

Prevenir loops con firma de tool+args y progreso verificable: leer estado real después de mutación, no redescubrir repetidamente lo ya resuelto, distinguir fallos transitorios de bloqueos. Si no hay progreso, informar causa concreta y próximos pasos; no elevar límites para esconder el problema. Preservar el objetivo de descubrir N candidatos, no convertirlo en enriquecer candidatos dados; conservar destino, restricciones y criterios durante turnos, compactación, reload y retorno de delegación.

**Gate:** una sola orden “activa Prospección, crea colección y prepara misión” produce las propuestas/acciones en secuencia; tras cada confirmación continúa sin otro prompt ni repite efectos. Probar usuario responde tarde, cancela, hace doble clic, recarga o retoma; no pierde objetivo ni autoriza recursos no aprobados. Verificar guard de loops con herramienta repetida y error real.

### C4 — UX de chat y ejecución completa desde sesión nueva

Reparar el copiado de respuestas: incluir texto de las tarjetas generativas visibles (títulos, campos, estados y contenido útil), sin incluir secretos, metadatos internos ni ejecutar acciones. Mantener copiado de mensajes normales; no rediseñar las tarjetas. El fallo preexistente de borradores de chat se registra por separado salvo regresión introducida por este SDD.

Caso de aceptación principal, en dev/test desde UI real (automatizar navegador si es viable, utilizando auth de prueba, no presembrar equipo/colección/misión por API). Organización de prueba con contexto Avril Lab; crear sesión nueva que sólo tenga orquestador. Verificar capacidades de búsqueda pública existentes del especialista y preparar permisos de lectura necesarios por cauces normales; no crear una integración nueva ni incurrir en gasto no autorizado.

Interacción inicial:

> Quiero captar 100 interesados para la allowlist de Avril Lab. Empieza identificando tres prospectos nuevos reales, desarrolladores o AI builders interesados en experimentar con agentes sin administrar infraestructura. Configura lo necesario, guarda los resultados en Avril Data con fuentes públicas verificables y no contactes a nadie. Propón el presupuesto del piloto para que lo apruebe.

1. El orquestador conserva la meta de 100 como contexto y limita la ejecución a 3. Recomienda/activa Prospección con consentimiento, prepara colección e intención/brief, crea/proporciona propuesta de misión con presupuesto y criterios claros. El usuario sólo responde las aclaraciones imprescindibles y usa aprobaciones de chat; no abre Team/Data para configurar manualmente ni envía mensajes “continúa”.
2. Tras aprobación, ejecuta `delegate_to_agent` con misión y agente válidos; worker real reclama el run y devuelve estados/resultados. No obliga a expresar nombres de herramientas, ID ni cápsula técnica.
3. El especialista descubre tres perfiles públicos reales, sin lista presembrada ni contacto, documenta evidencia de encaje y escribe tres registros únicos en la colección de prueba. Verificar fuentes y correspondencia; campos no comprobados marcados desconocidos. Si una búsqueda/integración imprescindible no está disponible, registrar BLOCKED de la investigación real y no simularla.
4. Verificar run, resultado, referencias de Data, cierre del objetivo del piloto, saldo/settlement y chat humano del especialista no contaminado. El usuario puede inspeccionar Team/Data y observar progreso, pero no es quien configura ni ejecuta el flujo. No escalar automáticamente a 100.
5. Ejecutar un segundo caso genérico (p. ej. Marketing con una tarea segura de análisis) para demostrar que las nuevas capacidades no están hardcodeadas a prospección/allowlist. Mantener catálogo de cuatro especialistas. Probar copia de tarjeta.

**Gate final:** demostrar el flujo desde chat sin preconfiguración oculta (excepto autenticación y configuración normal de proveedor/dev), con presupuesto autorizado, worker real, registros verificados y cero duplicados o contactos. Evidencia de aprobaciones, reanudaciones y estados en UI. Tests sintéticos y scripts API pueden complementar, pero no sustituir el caso real de usuario. Si la investigación pública está bloqueada, documentar exactamente por qué; no declarar certificación funcional completa sin ella.

## 5. Protocolo de ejecución autónoma

Ejecutar C0 → C4 sin solicitar una nueva instrucción entre slices.

Después de **cada slice**:
1. Ejecutar pruebas focalizadas y regresiones relevantes; corregir errores nuevos y revisar diff.
2. Hacer parada técnica contra los gates. Si PASS, actualizar este SDD y documentación pertinente con evidencia, limitaciones y comandos.
3. Commit independiente `sdd(chat-ux): C<n> ...` y push a `origin/feat/progressive-onboarding`. Confirmar y continuar automáticamente.
4. Si un bloqueo real impide el gate, intentar resolverlo dentro del alcance, registrar evidencia y último commit verde, y detener los slices dependientes. No falsear PASS, desactivar asserts ni avanzar a producción.

Preservar cambios ajenos (incluido trabajo en workflows), no force push, reset destructivo, merge o deploy. No cambiar secretos, comprar servicios o enviar mensajes a terceros. Usar dev/test, presupuesto acotado y datos de prueba; no copiar secretos, PII innecesaria o información privada a documentación.

**Regresiones finales:** tests existentes del SDD S0–S4 (isolation, integrity, delegation, budget, worker, memory, orchestration, tool selection, auth/org isolation, Data y UI), nuevas pruebas C0–C4, typecheck y build. Verificar en especial el caso de aprobación desde navegador, no sólo invocaciones al API. No exigir arreglar fallos preexistentes fuera de alcance para esconder la condición: registrarlos explícitamente.

## 6. Seguimiento

| Slice | Estado | Evidencia | Commit |
|---|---|---|---|
| C0 | PASS | baseline reproducido; `chat:ux:cat:check` 4/4 en rojo (faltan tools de misión) · `docs/C0_UX_BASELINE.md` | (este commit) |
| C1 | PASS | `chat:team:check` C1 OK; team_picker + activación idempotente + lectura web · `docs/C1_TEAM_FROM_CHAT.md` | (este commit) |
| C2 | PASS | `chat:mission:check` C2 OK; `chat:ux:cat:check` 4/4 · `docs/C2_MISSIONS_AND_BUDGET.md` | (este commit) |
| C3 | PASS | `chat:continuity:check` C3 OK (colección→misión sin “continúa”) · `docs/C3_CONTINUITY.md` | (este commit) |
| C4 | BLOCKED (investigación real) | UI/equipo/misión/colección/delegación reales PASS; 0 registros de 3; `docs/C4_UX_AND_CERTIFICATION.md` | (este commit) |

**Entrega:** reporte consolidado con commits, HEAD remoto, pruebas PASS/FAIL/BLOCKED, evidencia UI/worker/Data y máximo cinco pasos para que Gerry reproduzca el caso desde una sesión nueva con una instrucción natural. Indicar cualquier limitación real. No hacer merge a main ni despliegue. Gerry valida el producto final, no cada implementación.

El criterio de cierre es que Avril pueda pasar de intención a ejecución desde la experiencia real de usuario, con control humano del presupuesto y acciones sensibles. No agregar features después de alcanzar este objetivo.
