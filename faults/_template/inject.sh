#!/usr/bin/env bash
# Copy this directory to faults/NN-your-scenario/ and fill in. Use a REAL mechanism so metrics, logs and state are genuine:
#   qx rdb:5011 '<q expression>'          run q on a process over IPC (operator tooling; agents never get this)
#   $D stop "$(ctr tp)"                   stop / start a container ($D = sudo docker, ctr = container name helper)
#   $D exec "$(ctr feed)" ...             anything else
source "$(dirname "$0")/../lib.sh"
log "TODO: inject the fault"
