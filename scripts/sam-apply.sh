#!/usr/bin/env bash
# Plan or apply configs/ to SAM Desktop (http://127.0.0.1:8800) with the app's embedded CLI, then import prompts.
# `apply` never prunes. `prune` makes this Desktop show ONLY the kdb demo: it deletes every connector, skill, agent,
# workflow and entrypoint that is not in the manifest (models are untouched), after a backup and a typed confirmation.
# Usage: scripts/sam-apply.sh [plan|apply|prune] [--with-models]   (default plan)
#   --with-models  also create the LLM models `general` and `planning` (fresh Desktop with none); overwrites same-named models.
#   SAM_BIN        path to the SAM Desktop CLI if it is not at the macOS default location.
# Needs: SAM Desktop running, configs/secrets/.env (LLM key etc.; never printed).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT/configs"
SAM="${SAM_BIN:-/Applications/Solace Agent Mesh.app/Contents/MacOS/sam-desktop}"
export SAM_URL="${SAM_URL:-http://127.0.0.1:8800}" SAM_PLATFORM_TOKEN="${SAM_PLATFORM_TOKEN:-local-dev}"
set -a; [ -f secrets/.env ] && . secrets/.env; set +a
curl -s -m 5 -o /dev/null "$SAM_URL/api/v1/config" || { echo "SAM is not running at $SAM_URL: start the SAM Desktop app and wait about a minute" >&2; exit 1; }
MANIFEST=manifests/desktop.yaml; [ "${2:-}" = "--with-models" ] && MANIFEST=manifests/desktop-with-models.yaml
case "${1:-plan}" in
  plan)  "$SAM" config plan  --manifest "$MANIFEST" 2>&1 | grep -v "level=" ;;
  apply) "$SAM" config apply --manifest "$MANIFEST" 2>&1 | grep -v "level="
         sh prompts/import-prompts.sh "$SAM_URL" | tail -3 ;;
  prune) B="${SAM_BACKUP_DIR:-$HOME/sam-desktop-backup-$(date +%Y%m%d-%H%M%S)}"
         for k in model connector skill agent entrypoint workflow; do mkdir -p "$B/$k"; "$SAM" config pull --url "$SAM_URL" -o "$B/$k" --only kind=$k >/dev/null 2>&1 || true; done
         echo "backup of the current Desktop config: $B"
         "$SAM" config plan --prune --manifest "$MANIFEST" 2>&1 | grep -v "level=" | grep -E "^\s+- |^[a-z]+/"
         printf 'Delete everything listed above (marked "-")? Type "prune" to continue: '; read -r ans; [ "$ans" = prune ] || { echo aborted; exit 1; }
         "$SAM" config apply --prune --force --manifest "$MANIFEST" 2>&1 | grep -v "level=" | tail -5
         echo "Note: built-in agents such as 'Activity Monitor' are also pruned; restore with: sam config apply on the backup's agent/agents file." ;;
  *) echo "usage: $0 plan|apply|prune" >&2; exit 2 ;;
esac
