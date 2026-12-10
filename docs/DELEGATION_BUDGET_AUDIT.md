# Auditoría — `delegation_budget_exceeded` en MotusDAO

**Alcance:** solo diagnóstico y propuesta. No se cambiaron límites ni código.
**Sesión:** `m971refpk07888wtcf261m1jdd8kf7mq`
**Padre:** `swarm-strategy` · **Hijo:** `prospecting`

## 1. Líneas de presupuesto reales

| Delegación | Global de la fila | Cap del hijo | Input real | Output real | Total real | Calls |
|---|---:|---:|---:|---:|---:|---:|
| `s978y5hs579npp905mfddx24pd8kgpsv` | 64.000 | 32.000 | 35.672 | 1.925 | 37.597 | 5 |
| `s973dsr573nm78wxjkwdt494td8khpqz` | 96.000 | 48.000 | 8.332 | 3 | 8.335 | 1 |
| `s97c0ge4asj0ybv1thsn37yvjx8kgt5c` | 96.000 | 48.000 | 28.886 | 961 | 29.847 | 3 |
| **Total** | — | **128.000** | **72.890** | **2.889** | **75.779** | **9** |

- El total real de los hijos es **75.779 tokens**.
- Con el global más reciente de 96.000, quedan **20.221** si se cuentan input + output.
- Si se cuenta solo input, quedan **23.110**.
- Los caps de los hijos suman **128.000**, pero no son una reserva persistente.

### La comprobación que hace el servidor

`createAgentDelegationServer` calcula:

```text
spent = suma(input + output) de TODAS las delegaciones de la sesión
reserve = childBudgetTokens de la NUEVA delegación
rechaza si spent + reserve > globalBudgetTokens de la NUEVA delegación
```

No hay una fila de misión, no hay reserva, no hay release.

## 2. Por qué salió `delegation_budget_exceeded`

En el intento corto posterior, el modelo mandó `globalBudgetTokens: 4.000`. Para ese momento:

```text
spent = 75.779
childBudget solicitado = 4.000
75.779 + 4.000 > 4.000  →  rechazo inmediato
```

Con los defaults actuales también habría fallado:

```text
75.779 + 48.000 = 123.779 > 96.000  →  rechazo
```

No fue un problema de “quedan pocos tokens” en abstracto: fue la combinación de **consumo histórico acumulado + cap completo del nuevo hijo** contra un global elegido por el modelo y distinto en cada fila.

## 3. ¿Las delegaciones completadas liberan lo no usado?

**No hay nada que liberar, porque nunca se reservó.**

- `childBudgetTokens` es un **tope**, no una reserva.
- Al completar, se guarda el consumo real; el remanente del cap no se devuelve a ningún pool.
- Una nueva delegación no puede reutilizar el “sobrante” de una anterior; solo se compara el consumo real histórico contra su propio global.
- Por eso el presupuesto se comporta como un **contador de consumo de sesión con un techo por solicitud**, no como un presupuesto de misión.

Ejemplo: `s973` consumió 8.335 de un cap de 48.000. Los 39.665 no usados no están disponibles como reserva; simplemente no se gastaron. Pero el siguiente hijo sigue necesitando que su cap completo quepa contra el acumulado.

## 4. ¿A qué pertenece el presupuesto?

| Entidad | ¿Tiene presupuesto? | Realidad |
|---|---|---|
| Turno del padre | Sí, `TurnBudget` 48k | Independiente de la delegación |
| Turno del hijo | Sí, `TurnBudget` 48k | Se ejecuta dentro del chat del hijo |
| Chat | No | El chat solo almacena memoria |
| Sesión | Solo como suma de filas | `create` suma todas las delegaciones de la sesión |
| Plan | No | No hay `planId` en `agentDelegations` |
| Mandato operativo | No | Solo existe el `objective`/cápsula, sin presupuesto |

`globalBudgetTokens` vive en **cada fila de delegación**. No hay una entidad superior que autorice una misión de varias delegaciones.

### Consumo del padre no contabilizado

La reanudación del padre también consume presupuesto. En la última delegación:

```text
chat de reanudación del padre: 21.863 input + 1.043 output = 22.906
```

Ese consumo **no se suma** a `agentDelegations`; queda solo en `inferenceUsage` del chat del padre. Si se sumara al trabajo real:

```text
75.779 + 22.906 = 98.685 > 96.000
```

Es decir, el trabajo completo ya supera el global de 96k, pero el ledger de delegaciones no lo refleja.

## 5. Por qué Prospección consumió 28.886 tokens para una fuente

La delegación `s97c...` hizo **3 inferencias**:

| # | Prompt | Completion | Cached | System | Tools | History | Message | Loop | Overhead |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 8.816 | 95 | 7.808 | 2.881 | 1.079 | 2.263 | 438 | 0 | 700 |
| 2 | 9.875 | 354 | 8.704 | 2.881 | 1.079 | 2.263 | 438 | 779 | 700 |
| 3 | 10.195 | 512 | 9.856 | 2.881 | 1.079 | 2.263 | 438 | 1.063 | 700 |
| **Total** | **28.886** | **961** | **26.368** | **8.643** | **3.237** | **6.789** | **1.314** | **1.842** | **2.100** |

La suma de componentes es ~23.925; el resto (~4.961) es diferencia de tokenización/estimación.

Lectura:

- **System + tools** = 11.880 tokens (~41%): la persona, reglas y 14 schemas nativos se reenvían completos en cada paso.
- **Historial del chat del hijo** = 6.789 (~23%): Prospección arrastra conversaciones de delegaciones anteriores; no es una memoria aislada por run.
- **Cápsula de trabajo** = 1.314 (~4,5%): la instrucción real de la misión es pequeña comparada con el resto.
- **Loop de observaciones** = 1.842 (~6%): resultados de Exa/Data reenviados.
- **Overhead** = 2.100 y residual de tokenización.
- **Caché** = 26.368 (~91% del prompt), pero el `TurnBudget` cuenta el prompt completo; la caché no reduce el presupuesto.

No fueron 28k por “una fuente”: fueron **tres prompts completos** con system/tools/history, más el loop. Una sola búsqueda y una escritura obligan a una inferencia inicial, una inferencia tras la búsqueda y otra tras la escritura; el modelo no puede hacerlo en una sola llamada con el protocolo actual.

### Comparación con la corrida de 35.672

La delegación `s978...` hizo **5 inferencias**:

```text
7.206 + 7.745 + 7.951 + 8.440 + 4.330 = 35.672
```

Incluyó un intento fallido de `web_fetch_exa` (`Missing required argument "urls"`), cuatro tool calls y una síntesis compacta de 4.330. El fallo de validación costó una inferencia completa; no fue solo el tamaño de Exa.

## 6. Evidencia de que el cap del hijo no siempre se aplicó

La fila `s978...` tiene:

```text
childBudgetTokens = 32.000
result.budget.limit = 48.000
inputTokens reales = 35.672
```

El hijo consumió **3.672 tokens más que su cap declarado**. Esa corrida precedió al cableado de `delegationBudgetTokens` en el runner; el límite quedó registrado, pero no aplicado. Las corridas posteriores sí usan el límite de 48k y quedaron por debajo.

Esto demuestra que hoy el presupuesto es **declarativo en la fila** y **efectivo solo si el runner recibe el override**; no es una autorización transaccional.

## 7. Propuesta mínima: misión con ledger

No aumentar los límites. Introducir una entidad de **misión/mandato** que agrupe varias delegaciones y reanudaciones.

### Modelo

```text
agentMissions
  organizationId, sessionId, parentAgentKey
  planId? / objective
  status: active | exhausted | completed | cancelled
  totalBudgetTokens        // autorizado por humano
  consumedInputTokens
  consumedOutputTokens
  reservedTokens           // suma de caps de hijos activos
  createdAt, updatedAt, expiresAt?

agentDelegations
  + missionId
  + reservedTokens         // lo reservado para este hijo
```

### Reglas

1. **Autorización humana de la misión**, no del modelo: el operador fija `totalBudgetTokens`; el modelo solo puede delegar dentro de la misión.
2. Al crear una delegación:
   ```text
   available = total - consumed - reserved
   si childCap > available → delegation_budget_exceeded con detalle
   reserva childCap en la misión (atómico)
   ```
3. Al completar:
   ```text
   consumed += actualInput + actualOutput
   reserved -= childCap
   (el remanente del cap se libera implícitamente)
   ```
4. Al fallar/cancelar: `reserved -= childCap`; no se consume el cap completo.
5. La reanudación del padre se carga a la **misma misión** como consumo de supervisión; no queda fuera del ledger.
6. El cap por hijo sigue existiendo (máx. 48k) y el `TurnBudget` por turno no cambia.
7. El error devuelve:
   ```json
   {
     "code": "DELEGATION_BUDGET_EXCEEDED",
     "missionId": "...",
     "total": 96000,
     "consumed": 75779,
     "reserved": 0,
     "available": 20221,
     "requested": 48000
   }
   ```
8. La reserva/settlement debe ser una mutation atómica en Convex para evitar que dos delegaciones concurrentes sobrevendan el mismo presupuesto.

### Flujo de misión

```text
Operador autoriza misión 96k
  → delegación 1: reserva 24k, consume 9k, libera 15k
  → delegación 2: reserva 24k, consume 18k, libera 6k
  → padre reanuda y consume 20k
  → delegación 3: disponible = 96 - 47 - 20 = 29k; puede reservar 24k
```

No se reservan los 48k completos por defecto si la misión no los necesita; el cap es un techo, la reserva es una decisión explícita.

### Fases mínimas

1. **Fase 0:** tabla `agentMissions`, `missionId`/`reservedTokens` en delegaciones; backfill de filas existentes como misión legacy.
2. **Fase 1:** reserve/settle/release atómico; conectar `createAgentDelegationServer` y `completeAgentDelegationServer`.
3. **Fase 2:** cargar reanudaciones del padre a la misión; UI de misión con total/consumido/reservado/disponible.
4. **Fase 3:** autorización de misión desde el operador y límites por plan; cancelación libera reserva.

### Criterios de aceptación

- Tres delegaciones de 48k de cap caben en una misión de 96k si el consumo real + reservas no excede 96k.
- Una delegación completada con 8k de 48k libera 40k para la siguiente.
- Una cancelación libera el 100% de su reserva.
- Dos delegaciones concurrentes no pueden reservar el mismo saldo.
- La reanudación del padre aparece en el consumo de la misión.
- El error incluye total, consumido, reservado, disponible y solicitado.
- Los límites de 48k por turno no cambian.

## 8. Conclusión

El error no significa que MotusDAO haya consumido 96k en una sola operación. Significa que el sistema compara **consumo histórico real + cap completo del siguiente hijo** contra un global elegido por el modelo, sin una misión ni una reserva liberable.

El consumo real de los hijos es **75.779**; el padre añade al menos **22.906** en la última reanudación. El trabajo completo ya supera 96k, pero el ledger no lo muestra.

La solución mínima es una **misión con presupuesto autorizado, reserva atómica por delegación, settlement con release y contabilización de la reanudación del padre**. Sin cambiar los 48k por turno ni aumentar límites.
