#!/usr/bin/env bash
# Fetch the vanilla KX tickerplant code (Apache-2.0) into infra/kdb/tick. Not vendored in git.
set -euo pipefail
D="$(cd "$(dirname "$0")/.." && pwd)/infra/kdb/tick"; mkdir -p "$D/tick"
B=https://raw.githubusercontent.com/KxSystems/kdb-tick/master
for f in tick.q tick/r.q tick/u.q; do curl -fsSL "$B/$f" -o "$D/$f"; done
# Demo schema (our feed publishes matching shapes)
cat > "$D/tick/sym.q" <<'Q'
trade:([] time:`timespan$(); sym:`symbol$(); price:`float$(); size:`int$())
quote:([] time:`timespan$(); sym:`symbol$(); bid:`float$(); ask:`float$(); bsize:`int$(); asize:`int$())
Q
echo "fetched into $D"; ls -R "$D"
