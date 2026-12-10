#!/usr/bin/env bash
# Instala/actualiza el Avril MCP (solo lectura) en el plano enterprise (vps-avril0t).
#
#   ./mcp/deploy.sh            # copia el código/servicio y reinicia
#   ./mcp/deploy.sh --dry-run
#
# Requisitos: ssh vps-avril0t con sudo sin contraseña y
# /home/gerry/avril-mcp/{mcp.env,tokens.json} ya creados (0600).
set -euo pipefail

HOST="${MCP_HOST_NAME:-vps-avril0t}"
REMOTE_DIR="${MCP_REMOTE_DIR:-/home/gerry/avril-mcp}"
DRY=0
[[ "${1:-}" == "--dry-run" ]] && DRY=1

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/avril-mcp.mjs"
SERVICE="$HERE/avril-mcp.service"

echo "==> target: $HOST:$REMOTE_DIR"
if [[ "$DRY" -eq 1 ]]; then
  echo "[dry-run] scp avril-mcp.mjs -> $REMOTE_DIR/avril-mcp.mjs"
  echo "[dry-run] scp avril-mcp.service -> /tmp/avril-mcp.service"
  echo "[dry-run] sudo install -m 644 ... && systemctl daemon-reload && enable --now && restart"
  exit 0
fi

scp "$SRC" "$HOST:$REMOTE_DIR/avril-mcp.mjs"
scp "$SERVICE" "$HOST:/tmp/avril-mcp.service"
ssh "$HOST" "sudo install -m 644 /tmp/avril-mcp.service /etc/systemd/system/avril-mcp.service && rm -f /tmp/avril-mcp.service"
ssh "$HOST" "sudo systemctl daemon-reload && sudo systemctl enable --now avril-mcp && sudo systemctl restart avril-mcp && sleep 1 && systemctl is-active avril-mcp"
ssh "$HOST" "curl -s http://127.0.0.1:4020/health"
echo
