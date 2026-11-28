#!/usr/bin/env bash
# LAPTOP side: start the local Solace broker (ticket events), provision it, start the ticket portal.
# Needs: Docker Desktop, infra/.env.local, ticket-portal/.env (from their .example files).
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose --env-file infra/.env.local -f infra/docker-compose.local.yaml up -d
(cd ticket-portal && ./scripts/setup-broker.sh | tail -3)
(cd ticket-portal && docker compose up -d --build)
echo "portal: http://localhost:47180   (SAM Desktop must be running: http://127.0.0.1:8800)"
