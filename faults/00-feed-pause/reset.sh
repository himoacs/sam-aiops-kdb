#!/usr/bin/env bash
source "$(dirname "$0")/../lib.sh"
log "resuming the feed handler"
qx feed:5014 '.feed.resume[]'
log "firing now: $(firing)"
