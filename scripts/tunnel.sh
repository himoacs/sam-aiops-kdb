#!/usr/bin/env bash
# Opens SSH tunnels from your laptop to the EC2 host (nothing is exposed in the security group beyond SSH):
#   kdb-ops MCP   -> localhost:19301     Prometheus MCP -> localhost:19302     Loki MCP -> localhost:19303
#   Prometheus UI -> http://localhost:19390 (optional debugging)
# SAM Desktop's connectors point at the three MCP ports.
# Usage: scripts/tunnel.sh [start|stop|status]     Env: EC2_HOST (required), EC2_KEY (default ~/.ssh/id_rsa)
set -euo pipefail
HOST="${EC2_HOST:?set EC2_HOST=ec2-user@<public-dns of the host>}"
KEY="${EC2_KEY:-$HOME/.ssh/id_rsa}"
PAT="ssh .*-L 19301:127.0.0.1:9201"
case "${1:-start}" in
  start)
    pgrep -f "$PAT" >/dev/null && { echo "tunnel already running"; exit 0; }
    ssh -i "$KEY" -f -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
      -L 19301:127.0.0.1:9201 -L 19302:127.0.0.1:9202 -L 19303:127.0.0.1:9203 -L 19390:127.0.0.1:9090 "$HOST"
    echo "tunnel up: MCPs on localhost:19301-19303 | prometheus http://localhost:19390" ;;
  stop) pkill -f "$PAT" && echo stopped || echo "not running" ;;
  status) pgrep -fl "$PAT" >/dev/null && echo running || echo "not running" ;;
esac
