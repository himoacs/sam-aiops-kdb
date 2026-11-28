#!/usr/bin/env bash
# Shared helpers for fault scenarios. Run ON THE EC2 HOST from the repo root (needs docker + sudo).
# Faults use real mechanisms (control ports, stopping containers, load), never mocked metrics.
set -euo pipefail
FAULTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA="$(cd "$FAULTS_DIR/../infra" && pwd)"
set -a; . "$INFRA/.env"; set +a
D="sudo docker"

ctr() { echo "kdb-estate-$1-1"; }          # tp | rdb | hdb | gw | feed -> container name

# Run a q expression on a process over IPC:  qx feed:5014 '.feed.pause[]'   (prints the result, if any)
qx() { # host:port expression
  $D run --rm --network kdb-net -e H="$1" -e E="$2" -e QHOME=/kx -e QLIC=/kx \
    -v "$KX_HOME:/kx:ro" -v "$FAULTS_DIR/qx.q:/qx.q:ro" debian:12-slim /kx/bin/q /qx.q -q
}

# Prometheus helpers
prom() { curl -s --data-urlencode "query=$1" localhost:9090/api/v1/query | python3 -c "import sys,json;r=json.load(sys.stdin)['data']['result'];print(json.dumps([[x['metric'],x['value'][1]] for x in r]))"; }
firing() { curl -s localhost:9090/api/v1/alerts | python3 -c "import sys,json;print(sorted({a['labels']['alertname'] for a in json.load(sys.stdin)['data']['alerts'] if a['state']=='firing'}))"; }
log() { echo "[fault] $*"; }
