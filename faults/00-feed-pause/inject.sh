#!/usr/bin/env bash
# Smoke scenario: pause the feed handler. Nothing is broken in kdb+; data simply stops arriving.
source "$(dirname "$0")/../lib.sh"
log "pausing the feed handler (control: .feed.pause[] on feed:5014)"
qx feed:5014 '.feed.pause[]'
log "expect KdbFeedStale (> 30 s) and KdbFeedRateZero (1 min) to fire; RDB table ages grow"
