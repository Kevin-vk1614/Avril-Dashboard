# P1 — Avril Data (V1 vertical)

**Estado:** implementado y verificado en dev. **Sin deploy a producción.**
**Fecha:** 2026-12-05 · **Rama:** `feat/dashboard-consolidation`
**Alcance:** capa de datos compartida por workspace, con CRM/waitlist como primeros casos.
**No confundir con:** el “Punto 1” de I01 (herramientas/capacidades) ni con P2 (registro de capacidades/extensions).

---

## 1. Qué se implementó

Una capa de datos genérica sobre Convex, con una vertical funcional:

```text
crear colección (plantilla o propia)
  → registrar datos desde el chat (agente autorizado)
  → consultarlos desde otro agente
  → visualizarlos y editarlos en /data
  → medir un objetivo con una agregación determinista
```

Incluye:

- **5 tablas** y **13 índices** (no 10 tablas / 27 índices de la propuesta inicial).
- **8 tools** de agente, compactas y con descubrimiento de esquema bajo demanda.
- **Plantillas CRM** (`companies`, `contacts`, `deals`, `interactions`) y **waitlist** (`waitlist_signups`).
- **Colecciones personalizables** con campos tipados, dedup configurable y retención.
- **Escrituras directas de agentes** con `agentAccess`, dedup, procedencia y topes.
- **Propuestas estructurales** reutilizando `agentToolProposals` y la confirmación existente.
- **Medición de objetivos** con `dataMetrics` → `objectiveMeasurements` → `objectives.metric.current`.
- **Página `/data`** para listar, filtrar, crear/editar registros, ver esquema, métricas y trazabilidad.
- **Preparación MCP** por diseño (DSL y tools estables), sin integraciones externas todavía.

### Lo que se dejó fuera a propósito

| Pieza de la propuesta original | Decisión V1 | Motivo |
|---|---|---|
| `dataProposals` | Reutilizar `agentToolProposals` | Ya tiene claim atómico, expiración y UI de confirmación |
| `dataCollectionRevisions` | Reutilizar `auditLogs.metadata` | Los cambios estructurales son raros; no justifican tabla |
| `dataTokens` | Rutas `/api/data` con cookie firmada | La UI refresca tras cada acción; sin realtime en V1 |
| `dataLinks` | Relaciones vía `dataRecordIndex` | La relación inversa ya se resuelve con el índice invertido |
| `dataRecordKeys` | `dataRecords.dedupKey` + índice | Una sola clave compuesta cubre dedup y upsert V1 |
| Flags `pii`/`sensitivity` | **No se almacenan datos sensibles** | Decisión explícita del usuario para V1 |
| Full-text search | Prefijo sobre índice de texto | Evita el coste de un índice global multi-org |
| Cron de métricas/retention | Medición manual + purga manual | Menos superficie; el usuario controla |
| MCP de datos | Solo preparación | No se implementan integraciones externas aún |

---

## 2. Revisión de la arquitectura existente

| Pieza existente | Uso en Avril Data |
|---|---|
| `organizations`, `memberships` | Frontera de tenancy; `organizationId` en todas las filas |
| `orchestrationSessions`, `orchestrationAgents` | Contexto del actor agente; los datos son del workspace |
| `toolCatalog`, `executeAgentTool` | Registro, gating y ejecución de tools |
| `agentToolProposals` | Propuestas de colecciones (cambio estructural) |
| `agentToolCalls` | Traza de cada tool de datos |
| `objectives`, `objectiveMeasurements` | Medición real de objetivos |
| `auditLogs` | Creación de colecciones, métricas y purgas |
| `harnessActivities` | Origen de datos vía `sourceActivityId` |
| `avril-mcp.mjs` | Punto de extensión futuro para tools de datos |

Huecos que cierra:

- Los contratos de `prospecting`/`b2b` marcan el CRM interno como `partial` implementado y
  `waitlist_backend` como implementado; el prompt deja de decir que no hay CRM.

- El CRM estaba declarado `not_connected` y el orquestador respondía que no había CRM.
- El arnés B2B producía JSON/CSV de CRM sin destino persistente.
- La waitlist no tenía backend ni fuente medible para el objetivo de 100 personas.

Restricciones de Convex respetadas:

- Esquema estático: las colecciones son metadatos, no tablas nuevas.
- Índices estáticos: los campos filtrables se declaran (`indexed: true`).
- Límites por transacción: sets de filtros ≤ 3 000, agregados ≤ 10 000 filas, páginas ≤ 50.
- Aislamiento serializable: el `check-then-insert` de dedup es seguro.
- Cada índice es una copia: solo 13 índices, no un índice por campo.

---

## 3. Modelo de datos (5 tablas)

### 3.1 `dataCollections`

Metadatos + campos embebidos. Una lectura devuelve el esquema completo.

```ts
dataCollections: defineTable({
  organizationId: v.id('organizations'),
  key: v.string(),                    // slug único por org
  name: v.string(),
  description: v.optional(v.string()),
  status: v.union(v.literal('active'), v.literal('archived')),
  fields: v.array(dataFieldValidator),
  dedup: v.optional(dataDedupValidator),
  displayField: v.string(),
  agentAccess: v.union(v.literal('none'), v.literal('read'), v.literal('read_write')),
  retentionDays: v.optional(v.number()),
  recordCount: v.number(),            // activos
  lastRecordAt: v.optional(v.string()),
  template: v.optional(v.string()),
  createdBy: v.string(),
  createdAt: v.string(),
  updatedAt: v.string(),
}).index('by_org_key', ['organizationId', 'key']),
```

Campos: `key` inmutable, `label`, `type` (14 tipos), `required`, `indexed`, `options`, `relation`, `currency`, `defaultValue`, `helpText`. Máximo 64 campos, 8 indexados.

### 3.2 `dataRecords`

```ts
dataRecords: defineTable({
  organizationId: v.id('organizations'),
  collectionId: v.id('dataCollections'),
  values: v.any(),                    // fuente de verdad
  dedupKey: v.optional(v.string()),
  status: v.union(v.literal('active'), v.literal('archived')),
  source: v.object({
    kind: v.union(v.literal('human'), v.literal('agent'), v.literal('import'),
                  v.literal('integration'), v.literal('system')),
    ref: v.optional(v.string()),      // activityId / taskId
    agentKey: v.optional(v.string()),
    sessionId: v.optional(v.string()),
  }),
  createdBy: v.string(),
  updatedBy: v.string(),
  createdAt: v.string(),
  updatedAt: v.string(),
  version: v.number(),
})
  .index('by_collection_status_updated', ['collectionId', 'status', 'updatedAt'])
  .index('by_collection_status_created', ['collectionId', 'status', 'createdAt'])
  .index('by_collection_dedup', ['collectionId', 'dedupKey']),
```

### 3.3 `dataRecordIndex`

Read model transaccional para filtros y agregados. Una fila por valor indexado + dos filas de sistema.

```ts
dataRecordIndex: defineTable({
  organizationId: v.id('organizations'),
  collectionId: v.id('dataCollections'),
  fieldKey: v.string(),
  recordId: v.id('dataRecords'),
  textValue: v.optional(v.string()),
  numberValue: v.optional(v.number()),
  dateValue: v.optional(v.number()),
  recordCreatedAt: v.string(),
})
  .index('by_collection_field_text', ['collectionId', 'fieldKey', 'textValue'])
  .index('by_collection_field_number', ['collectionId', 'fieldKey', 'numberValue'])
  .index('by_collection_field_date', ['collectionId', 'fieldKey', 'dateValue'])
  .index('by_record', ['recordId']),
```

Filas de sistema por registro:

| `fieldKey` | Valor | Uso |
|---|---|---|
| `$createdAt` | `dateValue = createdAt` | filtros de fecha / ventanas |
| `$source` | `textValue = kind:ref`, `dateValue = createdAt` | atribución por actividad/agente |

Ventajas:

- Filtros `eq`/`in`/`prefix`/rango usan índices.
- Varios filtros se resuelven por intersección de `recordId` en memoria.
- Relación inversa: `contacts.company = <companyId>` se consulta como
  `fieldKey='company', textValue=<companyId>`; no hace falta tabla de enlaces.
- La página se hidrata con `db.get` solo para los IDs finales.

### 3.4 `dataEvents`

```ts
dataEvents: defineTable({
  organizationId: v.id('organizations'),
  collectionId: v.id('dataCollections'),
  recordId: v.optional(v.id('dataRecords')),
  kind: v.union(
    v.literal('record.created'), v.literal('record.updated'),
    v.literal('record.archived'), v.literal('record.purged'),
    v.literal('metric.measured'),
  ),
  actorKind: v.union(v.literal('human'), v.literal('agent'), v.literal('system')),
  actorRef: v.string(),
  sourceKind: v.union(v.literal('ui'), v.literal('agent_tool'), v.literal('activity'),
                      v.literal('import'), v.literal('system')),
  sourceRef: v.optional(v.string()),
  changedFields: v.optional(v.array(v.string())),
  before: v.optional(v.any()),
  after: v.optional(v.any()),
  createdAt: v.string(),
})
  .index('by_record_createdAt', ['recordId', 'createdAt'])
  .index('by_collection_createdAt', ['collectionId', 'createdAt']),
```

### 3.5 `dataMetrics`

```ts
dataMetrics: defineTable({
  organizationId: v.id('organizations'),
  collectionId: v.id('dataCollections'),
  key: v.string(),
  name: v.string(),
  unit: v.string(),
  op: v.union(v.literal('count'), v.literal('sum'), v.literal('avg'),
              v.literal('min'), v.literal('max')),
  fieldKey: v.optional(v.string()),
  filters: v.array(dataFilterValidator),
  objectiveId: v.id('objectives'),    // 1:1 en V1
  lastValue: v.optional(v.number()),
  lastComputedAt: v.optional(v.string()),
  createdBy: v.string(),
  createdAt: v.string(),
  updatedAt: v.string(),
})
  .index('by_org_key', ['organizationId', 'key'])
  .index('by_collection', ['collectionId'])
  .index('by_objective', ['objectiveId']),
```

---

## 4. Tipos y validación

| Tipo | Valor canónico | Índice |
|---|---|---|
| `text` / `longtext` | string (500 / 20 000) | texto |
| `number` / `currency` | número finito; currency redondea a 2 | número |
| `boolean` | `true/false` | texto (`'true'/'false'`) |
| `date` / `datetime` | `YYYY-MM-DD` / ISO UTC | fecha (ms) |
| `email` | lowercase + formato | texto |
| `phone` | dígitos + prefijo | texto |
| `url` | http/https normalizada | texto |
| `select` / `multiselect` | key de opción / array ≤ 10 | texto |
| `relation` | recordId(s) ≤ 50, misma org y colección | texto |
| `user` | address/userId ≤ 120 | texto |

Reglas:

- Claves desconocidas se rechazan.
- Sin coerción silenciosa (`"42"` no es `42`).
- Requeridos solo en create; update es parcial.
- Desactivar/activar opciones no rompe valores históricos.
- Relaciones se validan contra registros activos de la misma organización.
- Tamaño del registro ≤ 64 KB.
- **No se almacenan datos sensibles** (salud, financieros, credenciales) en V1.

---

## 5. Consultas, filtros y agregados

DSL:

```json
{
  "collection": "contacts",
  "filters": [
    { "field": "stage", "op": "eq", "value": "qualified" },
    { "field": "company", "op": "eq", "value": "..." }
  ],
  "limit": 25,
  "offset": 0
}
```

- Campos filtrables: solo `indexed: true` o sistema `$createdAt`/`$source`.
- Operadores: `eq`, `in` (≤ 20), `prefix`, `gte`, `lte`, `gt`, `lt`.
- Máximo 4 filtros; set por filtro ≤ 3 000; páginas ≤ 50 (agente 25).
- Filtro no indexado → `DATA_FIELD_NOT_INDEXED`; no hay scan silencioso.
- Filtro demasiado amplio → `DATA_QUERY_TOO_BROAD`.

Ejecución:

```text
sin filtros  → dataRecords.by_collection_status_updated (cursor/offset)
con filtros  → por cada filtro, leer dataRecordIndex y construir Map<recordId>
             → intersecar
             → ordenar por createdAt (o campo indexado)
             → paginar y hidratar solo la página
```

Agregados:

- `count`: tamaño del set (o `collection.recordCount`).
- `sum/avg/min/max`: campo numérico indexado; hasta 10 000 filas.
- `groupBy`: campo indexado; hasta 50 grupos.
- Si se supera el tope: `partial: true`; **no se registra como medición de objetivo**.

---

## 6. Deduplicación y upsert

- `dedup` configurable por colección: campos + modo `block | warn | merge`.
- `dedupKey` compuesta normalizada; se indexa en `dataRecords`.
- `data_upsert_record`:
  - `mode=create`: respeta la política (bloquear, avisar o fusionar campos vacíos).
  - `mode=upsert`: actualiza el registro existente con los campos enviados.
  - Sin clave de dedup en `upsert` → error explícito.
- `check-then-insert` es seguro por aislamiento serializable de Convex.
- V1 no soporta múltiples claves (email + LinkedIn + externalId) ni idempotency keys;
  se puede añadir `dataRecordKeys` después sin cambiar la API.

---

## 7. Procedencia y trazabilidad

| Nivel | Dónde |
|---|---|
| Registro | `source` (`human/agent/activity/...`, `ref`, `agentKey`, `sessionId`) |
| Evento | `dataEvents`: created/updated/archived/purged/measured, campos cambiados |
| Tool | `agentToolCalls` (args, ok/error) |
| Actividad | `source.ref = activityId`; la UI muestra el timeline |
| Gobierno | `auditLogs` para colecciones, métricas y purgas |

- Toda escritura de agente lleva `agentKey` y `sessionId`.
- `sourceActivityId`/`sourceTaskId` se aceptan en `data_upsert_record`.
- Un update guarda solo el diff de campos.
- La timeline del registro está disponible en `/data → registro → Trazabilidad`.

---

## 8. Permisos, propuestas y límites

### Roles humanos

| Acción | viewer | operator | admin/owner |
|---|---|---|---|
| Leer colecciones/registros | ✅ | ✅ | ✅ |
| Crear/editar/archivar registros | ❌ | ✅ | ✅ |
| Crear/alterar colecciones | ❌ | ❌ | ✅ |
| Vincular métrica / purgar | ❌ | ❌ | ✅ |
| Medir objetivo | ❌ | ✅ | ✅ |

La organización sale de la cookie firmada; el body no la elige.

### Agentes

- `collection.agentAccess`: `none | read | read_write`.
- Lectura: cualquier agente de la sesión.
- Escritura: solo `read_write` **y** turno humano `operator+`
  (`actorRole` se pasa al ejecutor; un viewer no puede dirigir escrituras).
- Tools de escritura directa: `data_upsert_record`, `data_update_record`, `data_measure_objective`.
- `data_create_collection` es una **propuesta**: crea `agentToolProposals` y requiere
  confirmación de admin/owner; al confirmar se aplica y queda en `auditLogs`.
- Sin tools de borrado/merge en V1; archivar/purgar son acciones humanas.
- Topes: 25 registros por consulta, 4 filtros, 10 000 filas por agregado,
  64 KB por registro, límites de loop del chat para escrituras directas.

---

## 9. Tools de agente (8)

| Tool | Tipo | Uso |
|---|---|---|
| `data_list_collections` | read | Descubrir colecciones, conteo, dedup y acceso |
| `data_get_collection` | read | Esquema completo bajo demanda |
| `data_query_records` | read | Filtrar/paginar; devuelve IDs, valores y etiquetas de relación |
| `data_aggregate` | read | `count/sum/avg/min/max/groupBy` deterministas |
| `data_upsert_record` | write direct | Crear/actualizar con dedup y procedencia |
| `data_update_record` | write direct | Actualización parcial con `expectedVersion` |
| `data_create_collection` | write propuesta | Cambio estructural; lo aprueba un humano |
| `data_measure_objective` | write direct | Solo orquestador; el servidor calcula |

El descubrimiento **no** se inyecta en el prompt: el agente llama `data_list_collections`
y `data_get_collection` cuando lo necesita. Las descripciones son compactas.

---

## 10. Medición de objetivos

```text
registro (source real)
  → dataMetrics (op + filtros + campo)
  → aggregateInternal (servidor)
  → objectiveMeasurements (source='data:<key>', evidence)
  → objectives.metric.current + measurementStatus='available'
```

- `objectives.metric.sourceKind` admite `'data'` (cambio aditivo).
- `dataMetrics.objectiveId` es 1:1 en V1.
- `data_measure_objective` **no acepta un valor** del modelo; calcula y registra.
- Si la agregación es parcial o no hay métrica, la medición se rechaza.
- La UI de `/data` permite vincular un objetivo sin métrica y muestra el valor.

Ejemplo waitlist:

```text
waitlist_signups (email único, status)
métrica: count(status=confirmed) → objetivo 100 personas
```

Ejemplo CRM:

```text
deals (amount, stage)
métrica: sum(amount, stage=proposal) → objetivo pipeline MXN
```

---

## 11. Plantillas

### `waitlist_signups`

`email` (email, required, indexed, dedup), `name`, `source`, `referral_code`,
`consent`, `status` (indexed), `signed_up_at`.

### CRM

- **companies**: `name` (indexed), `domain` (indexed, dedup warn), `industry`, `size`,
  `country`, `owner`, `source`, `notes`.
- **contacts**: `full_name` (indexed), `email` (indexed, dedup merge), `phone`,
  `company` (relación companies), `role`, `stage` (indexed), `owner` (indexed),
  `consent`, `source`, `last_touch` (indexed), `notes`.
- **deals**: `title` (indexed), `company`/`contact` (relaciones), `amount`
  (currency MXN, indexed), `stage` (indexed), `probability`, `expected_close`,
  `won_at` (indexed), `owner` (indexed), `next_step`, `source`.
- **interactions**: `kind` (indexed), `contact`/`deal` (relaciones), `occurred_at`
  (indexed), `summary`, `outcome`, `activity_ref`, `owner`.

Las plantillas se siembran con `seedTemplatesServer`; solo crea las que faltan.
Para colecciones propias se admiten campos escalares; las relaciones se crean desde
las plantillas CRM en V1.

---

## 12. API y UI

### Rutas

| Ruta | Métodos | Rol |
|---|---|---|
| `/api/data/collections` | GET, POST (create/seed) | lectura / admin |
| `/api/data/records` | GET, POST (upsert/update/archive) | lectura / operator |
| `/api/data/metrics` | GET, POST (create/measure) | lectura / admin, measure operator |
| `/api/data/objectives` | GET | lectura |
| `/api/data/purge` | POST | admin |

Todas usan cookie firmada, rate limit y validación de payload. No exponen
`CONVEX_SERVER_SECRET`.

### `/data`

- Lista de colecciones + conteo + plantillas.
- Tabla con filtros indexados, paginación, alta/edición de registros.
- Drawer de registro con valores, fuente y timeline de `dataEvents`.
- Panel de esquema (campos, tipos, requeridos, indexados, relaciones, dedup).
- Panel de métricas: vincular objetivo, medir ahora.
- Purga manual si la colección tiene `retentionDays`.
- Navegación: sidebar → **Datos**, acceso directo en el topbar y botón global **← Office** (desde Office, **← Workspace**).

---

## 13. Consumo de Convex

| Operación | Lecturas | Escrituras |
|---|---|---|
| Esquema | 1 doc | 0 |
| Listar 25 sin filtro | 1 rango + 25 gets | 0 |
| Listar 25 con 2 filtros | 2 sets ≤ 3 000 + 25 gets | 0 |
| Agregado | ≤ 10 000 filas de índice | 0 |
| Crear registro | 1 colección + dedup | 1 record + ≤ 10 índices + 1 evento + contador |
| Update | 1 record + dedup | 1 record + índices cambiados + 1 evento |
| Import | por lotes (no hay UI de import en V1) | — |

Decisiones de coste:

- Sin full-text search global (se factura por tamaño completo del índice).
- Sin contadores por filtro; `recordCount` es de activos.
- Sin cron: las métricas se miden bajo demanda; la purga es manual.
- Sin polling en `/data`: se recarga tras cada acción y con el botón Actualizar.
- 13 índices en total; cada uno debe pagar su coste en una consulta real.

---

## 14. Privacidad y retención

- **V1 no almacena datos sensibles** por decisión de alcance; la UI lo advierte.
- `retentionDays` configurable por colección (1–3650).
- Purga manual por lotes (`purgeExpiredRecordsServer`), con evento y `auditLogs`.
- Archivar conserva valores y los saca de consultas; la purga borra registro e índices.
- No hay cifrado por campo ni ACL por campo en V1.
- El email/teléfono del CRM son datos de contacto operativos; no se usan para
  categorías sensibles.

---

## 15. Preparación para MCP (sin implementar)

El diseño queda listo para exponer las mismas operaciones por MCP:

- Nombres y args estables: `data_list_collections`, `data_get_collection`,
  `data_query_records`, `data_aggregate`, `data_upsert_record`.
- Token MCP futuro resolverá `(sessionId, agentKey)`; la organización saldrá de la
  sesión, no del payload.
- Lectura primero; escritura después con scope explícito e idempotencia.
- El servidor MCP existente (`mcp/avril-mcp.mjs`) es el punto de extensión.
- No se registran integraciones externas ni se modifica el worker en V1.

---

## 16. Verificación ejecutada

```sh
npm run data:tools:check     # 6/6  (tools, plantillas, parseo, gating)
npm run data:check           # 25/25 (CRUD, dedup, filtros, relaciones, agregados, métricas, purga, aislamiento)
npm run data:chat:check      # 3/3  (chat real: escritura, consulta y propuesta estructural)
npm run data:ui:check        # 3/3  (Chrome real: /data lista y crea registro)
npm run agents:check         # 58/58
npm run tasks:check          # 10/10
npm run contracts:check      # 8/8  (CRM interno y waitlist marcados como implementados)
npx tsc --noEmit             # 0
npx next lint                # 0 errores (warnings preexistentes)
```

Evidencia conversacional real:

- `prospecting` llamó `data_get_collection` → `data_upsert_record` y creó el registro.
- `marketing` llamó `data_query_records` y leyó el registro creado por otro agente.
- `prospecting` propuso `data_create_collection`; la propuesta se confirmó y la
  colección `suppliers` se creó (con normalización de campos omitidos por el modelo).

`data:chat:check` requiere proveedor de inferencia y consume tokens; `data:ui:check` requiere Chrome (Playwright).

Screenshot: `.harness-runs/data-ui.png`.

---

## 17. Limitaciones conocidas y siguientes pasos

| Tema | Estado |
|---|---|
| Realtime en `/data` | No; recarga manual/tras mutación. Se puede añadir token efímero como el tablero. |
| Import CSV/JSON | No hay UI; la API acepta registros uno a uno. |
| Multi-dedup / externalId / idempotency | Solo una clave compuesta. |
| Relaciones en colecciones propias | Solo desde plantillas CRM en V1. |
| Edición de esquema | Solo creación; alterar campos requiere una fase siguiente. |
| Borrado/merge | Archivar y purgar; no merge manual todavía. |
| Cron de métricas/retention | Manual. |
| MCP de datos | Preparado, no expuesto. |
| Datos sensibles | Fuera de alcance por decisión explícita. |
| UI de propuestas | Usa la bandeja/confirmación existente de Agent Office. |

Siguiente corte sugerido:

1. Realtime `/data` con token de lectura (patrón `boardTokens`).
2. Import con preview + idempotencia por `externalId`.
3. Edición de esquema con propuesta y backfill de índices.
4. MCP de lectura.
5. Cron de métricas y retención.

---

## 18. Archivos principales

| Archivo | Rol |
|---|---|
| `convex/schema.ts` | 5 tablas + 13 índices + `sourceKind='data'` |
| `convex/lib/dataTypes.ts` | Tipos, plantillas y constantes puras |
| `convex/lib/data.ts` | Validación, normalización, dedup e índice |
| `convex/data.ts` | Colecciones, registros, consultas, agregados, métricas y purga |
| `src/lib/dataServer.ts` | Cliente server-side de Convex |
| `src/lib/dataApi.ts` | Errores, roles y parsing de rutas |
| `app/api/data/*` | API de colecciones, registros, métricas, objetivos y purga |
| `src/components/data/DataWorkspace.tsx` | Página `/data` completa |
| `app/(app)/data/page.tsx` | Entrada de la página |
| `src/components/Sidebar.tsx` | Navegación “Datos” |
| `src/modules/agents/toolCatalog.ts` | 8 tools de datos |
| `src/modules/agents/executeAgentTool.ts` | Ejecución lectura/escritura + `actorRole` |
| `script/data-tools-check.mjs` | Pruebas puras |
| `script/data-check.mjs` | E2E determinista |
| `script/data-chat-check.mjs` | E2E conversacional real |
| `script/data-ui-check.mjs` | E2E de UI con Chrome |

---

**Cierre:** V1 demuestra la cadena completa con 5 tablas y 8 tools: un agente registra
datos con dedup y procedencia, otro los consulta, el humano los ve en `/data`, y un
objetivo se mide con una agregación determinista. No es un sistema completo de gestión
de bases de datos y no se desplegó a producción.
