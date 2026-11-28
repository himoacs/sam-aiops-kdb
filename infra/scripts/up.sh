#!/usr/bin/env bash
# HOST side: idempotent bring-up of the kdb+ estate, observability and MCP servers. Safe to re-run (also after an
# EC2 stop/start). Prereqs on the host: docker + compose; KDB-X installed (docs/setup-aws.md); repo synced
# (scripts/sync.sh); infra/.env created from infra/.env.example.
set -euo pipefail
cd "$(dirname "$0")/.."; set -a; . ./.env; set +a
DC="sudo docker compose"
say() { echo; echo "== $*"; }
wait_for() { local d=$1; shift; for i in $(seq 1 60); do "$@" >/dev/null 2>&1 && { echo "   ok: $d"; return 0; }; sleep 5; done; echo "   TIMEOUT: $d" >&2; return 1; }
prom_up() { curl -s 'localhost:9090/api/v1/query?query=count(up%7Bjob%3D%22kdb%22%7D%3D%3D1)' | grep -q '"1","5"\|,"5"\]'; }

[ -x "$KX_HOME/bin/q" ] || { echo "KDB-X not found at KX_HOME=$KX_HOME (see docs/setup-aws.md)" >&2; exit 1; }
[ -f kdb/tick/tick.q ] || ../scripts/fetch-tick.sh
sudo docker network inspect kdb-net >/dev/null 2>&1 || sudo docker network create kdb-net >/dev/null

say "1/3 kdb+ estate (tp, rdb, hdb, gw, feed)"; $DC --env-file .env -f docker-compose.kdb.yaml up -d
say "2/3 Observability";  $DC -f docker-compose.observability.yaml up -d; wait_for "prometheus sees 5 kdb targets up" prom_up
say "3/3 MCP servers";    $DC -f docker-compose.mcp.yaml up -d --build
echo; sudo docker ps --format '{{.Names}}\t{{.Status}}' | sort | awk 'BEGIN{FS="\t"}{printf "  %-44s %s\n",$1,$2}'
echo; echo "Next, on your laptop: scripts/tunnel.sh, then scripts/local-up.sh and scripts/sam-apply.sh"
