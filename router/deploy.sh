#!/usr/bin/env bash
# Instala/actualiza el Agent Router en el plano enterprise (vps-avril0t).
#
#   ./router/deploy.sh            # copia el código/servicio y reinicia
#   ./router/deploy.sh --dry-run  # sólo muestra qué haría
#
# Requisitos: ssh vps-avril0t con sudo sin contraseña y
# /home/gerry/agent-router/{router.env,seats.json} ya creados (0600).
set -euo pipefail

HOST="${ROUTER_HOST_NAME:-vps-avril0t}"
REMOTE_DIR="${ROUTER_REMOTE_DIR:-/home/gerry/agent-router}"
DRY=0
[[ "${1:-}" == "--dry-run" ]] && DRY=1

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/agent-router.mjs"
SERVICE="$HERE/agent-router.service"

echo "==> target: $HOST:$REMOTE_DIR"
if [[ "$DRY" -eq 1 ]]; then
  echo "[dry-run] scp agent-router.mjs -> $REMOTE_DIR/agent-router.mjs"
  echo "[dry-run] scp agent-router.service -> /tmp/agent-router.service"
  echo "[dry-run] sudo install -m 644 /tmp/agent-router.service /etc/systemd/system/agent-router.service"
  echo "[dry-run] sudo systemctl daemon-reload && enable --now && restart"
  exit 0
fi

scp "$SRC" "$HOST:$REMOTE_DIR/agent-router.mjs"
scp "$SERVICE" "$HOST:/tmp/agent-router.service"
ssh "$HOST" "sudo install -m 644 /tmp/agent-router.service /etc/systemd/system/agent-router.service && rm -f /tmp/agent-router.service"
ssh "$HOST" "sudo systemctl daemon-reload && sudo systemctl enable --now agent-router && sudo systemctl restart agent-router && sleep 1 && systemctl is-active agent-router"
ssh "$HOST" "curl -s http://127.0.0.1:4010/health"
echo
