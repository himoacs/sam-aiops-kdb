#!/usr/bin/env bash
# Usage (on the EC2 host, repo root):  faults/fault.sh <scenario> inject|reset|expected
# Example: faults/fault.sh 00-feed-pause inject
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
S="${1:?scenario, e.g. 00-feed-pause}"; A="${2:?inject|reset|expected}"
case "$A" in
  inject|reset) exec bash "$HERE/$S/$A.sh" ;;
  expected) cat "$HERE/$S/EXPECTED.md" ;;
  *) echo "unknown action $A" >&2; exit 1 ;;
esac
