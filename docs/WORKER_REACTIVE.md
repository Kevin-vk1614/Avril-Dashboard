# Worker reactivo de arneses (híbrido)

Estado: implementado en `feat/worker-reactive`, probado contra el deployment dev
`academic-chinchilla-476`. **No desplegado a producción.**

## 1. Qué cambia

La cola durable sigue siendo `harnessActivities`. El worker deja de hacer
`claimNextHarnessActivity` cada 2 s y se suscribe a una query reactiva que
devuelve la cabeza de cola por arnés:

```
operador asigna → activity.assigned + harnessActivities(queued)
      → nextQueuedActivities (suscripción) notifica al worker
      → claimNextHarnessActivity (atómico) + lease
      → activity.started → adaptador real → activity.completed/failed
      → si queda cola, la suscripción vuelve a notificar
```

El polling no desaparece: queda como **fallback de reconciliación** cada 5 min
y como modo `polling` para rollback.

## 2. Garantías

| Garantía | Implementación |
|---|---|
| Cola durable | `harnessActivities` con estados `queued/running/completed/failed/blocked/cancelled` |
| Claim atómico | `claimNextHarnessActivity` con comprobación de `status === "queued"`; Convex serializa |
| Idempotencia | `completeHarnessActivity` devuelve `idempotent: true` si ya está cerrada con el mismo estado; no duplica eventos |
| Lease | `claimedBy`, `leaseExpiresAt`, `attempt`; el claim fija el lease (default 10 min) |
| Recuperación | Solo lectura: `requeueExpiredActivities` reencola `running` vencidas (o del mismo `WORKER_ID` al arrancar) y emite `error.reported/LEASE_EXPIRED`. Escrituras/desconocidas pasan a `blocked` con `activity.blocked` |
| Heartbeat | `pingConnections` actualiza los 4 arneses en una sola mutation cada 45 s |
| Reconexión | `ConvexClient` reconecta con backoff y re-sincroniza la suscripción; además, reconciliación cada 5 min |
| Trazabilidad | `orchestratorEvents` conserva `activity.*` y añade `workerId`, `attempt`, `leaseExpiresAt`; el heartbeat mantiene `orchestratorConnections` |

## 3. Política de recuperación: lectura vs escritura

La recuperación automática **solo** aplica a actividades de la allowlist de
lectura definida en `convex/lib/harnessActivities.ts` (`READ_ONLY_ACTIVITY_KEYS`):

`support_ticket_triage`, `b2b_intake_original`, `github_discovery_original`,
`marketing_campaign`, `incident_triage`, `account_qualification`,
`github_discovery`, `site_audit`.

Todas leen fuentes externas y/o escriben artefactos temporales en un directorio
efímero; ninguna publica, envía ni muta un sistema externo.

Si una actividad **no** está en la allowlist (escritura o clave desconocida), al
detectarse una interrupción:

- **no se reencola**;
- pasa a `status: "blocked"`;
- se emite `activity.blocked` con
  `code: "RECOVERY_REQUIRES_HUMAN_REVIEW"` y `requiresHumanReview: true`;
- queda con el `claimedBy`/`attempt` originales para auditoría.

El operador debe verificar el sistema externo y desbloquearla manualmente. Hoy no
hay una UI/mutación dedicada para ese desbloqueo; se hace desde la consola de
Convex o con una herramienta administrativa futura.

## 4. Configuración

```sh
# Modo (default polling para rollback)
WORKER_MODE=reactive

# Identidad estable: permite recuperar al reiniciar el mismo worker
WORKER_ID=worker-avril-prod-1

# Tiempos
WORKER_HEARTBEAT_MS=45000
WORKER_FALLBACK_MS=300000
WORKER_LEASE_MS=600000

# Rollback
WORKER_BATCH_HEARTBEAT=false   # vuelve a pingConnection individual
WORKER_RECLAIM=false           # no ejecuta el barrido de leases
WORKER_INTERVAL_MS=2000        # solo polling
```

También se aceptan flags `--mode=reactive|polling`, `--heartbeat`, `--fallback`,
`--lease`, `--worker-id`, `--interval`.

El modo `reactive` requiere WebSocket global (Node 22+). El repo ya declara `ws`
para entornos más viejos.

## 5. Rollback

1. `WORKER_MODE=polling` (o `--mode=polling`).
2. Si el backend aún no tiene `pingConnections`, el worker cae automáticamente a
   `pingConnection` al detectar “Could not find public function”; también se
   puede forzar con `WORKER_BATCH_HEARTBEAT=false`.
3. Si el backend no tiene `requeueExpiredActivities`, usar `WORKER_RECLAIM=false`.
4. El modo polling conserva el comportamiento anterior y no requiere cambios de
   schema.

## 6. Pruebas reales (dev)

`node script/worker-reactive-check.mjs` contra `academic-chinchilla-476`.

| Prueba | Resultado |
|---|---|
| Actividad normal | claim 283–323 ms; cierre 555–712 ms; 1 started / 1 completed |
| Complete duplicado | `idempotent: true`; sigue habiendo 1 completed |
| Claim concurrente | 1 ganador de 2 |
| Lease/worker muerto | 1 reencolada; 2 started (claim muerto + reclaim); 1 completed; 1 `LEASE_EXPIRED` |
| Lease vencido real (30 s) | 1 reencolada y estado `queued` |
| Política escritura/desconocida | fila `future_write_action`: `blocked`, 0 reencoladas, `activity.blocked/RECOVERY_REQUIRES_HUMAN_REVIEW` |
| Política lectura | fila `incident_triage`: `queued`, 1 reencolada |
| Política en arranque del worker | log `bloqueadas 1`; `worker stats.blocked: 1` |
| Dos workers | cada actividad 1 started / 1 completed |
| WebSocket reconnect (SIGSTOP 70 s) | desconectado → reconectado `connectionCount=2`; actividad completada en 686 ms |
| Rollback polling + heartbeat legacy | actividad completed |

Consumo idle medido con contadores locales:

| Modo | Ventana | Claims | Heartbeats | Reconciles | Llamadas aprox. |
|---|---:|---:|---:|---:|---:|
| Reactivo | 65 s | 0 | 2 | 2 | ~8 |
| Polling (1 arnés) | 62 s | 30 | 2 | 1 | ~34 |
| Polling (4 arneses, extrapolado) | 60 s | 120 | 1–2 | 0 | ~122 |

En régimen, el worker reactivo idle queda en **~2,500 calls/día** (heartbeat
1,920 + fallback 576 aprox.), frente a **~170,000/día** del polling de 4 arneses.

## 7. Pendiente antes de producción

- Desplegar schema/funciones a producción (`npx convex deploy`) **solo** tras
  revisión.
- **Requisito pendiente S01 (idempotencia de efectos externos):** la allowlist
  actual evita reejecutar automáticamente actividades de escritura, pero el
  sistema **no sabe** si una acción externa se aplicó antes de que el worker
  muriera. Antes de habilitar tools/actividades de escritura en S01 hay que
  implementar, como mínimo:
  - idempotency key estable por efecto (activityId + clave de efecto) y
    soporte del proveedor externo;
  - outbox o registro de “efecto iniciado/confirmado” con reconciliación;
  - o confirmación humana explícita para acciones no idempotentes.
  Hasta entonces, una actividad de escritura interrumpida queda `blocked` y
  requiere verificación manual; no se debe añadir a `READ_ONLY_ACTIVITY_KEYS`.
- Definir `WORKER_ID` único y estable por worker (no compartir entre procesos).
- Fijar `WORKER_LEASE_MS` por encima del adaptador más lento.
- Validar reconexión en el host real (red del VPS) y monitorizar
  `connectionCount`/`connectionRetries`.
- Reducir polling de UI y consultas de sesión (fuera de este cambio).
- No tocar S01.
