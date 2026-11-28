# 00-feed-pause (smoke test of the whole chain)

**What was done:** the feed handler was paused through its control function. All five q processes stay up.

**Evidence the agents should find**
- Metrics: `kdb_feed_last_publish_age_seconds` grows; `kdb_feed_rate` = 0; `rate(kdb_feed_rows_sent_total[1m])` = 0; alerts `KdbFeedStale`, `KdbFeedRateZero` firing.
- State: `table_freshness` (rdb) `last_age_s` grows for `trade` and `quote`; `feed_status` shows off; `tp_subscribers` queues ~0 (nothing queued, nothing flowing).
- Logs: nothing alarming (no ERROR): a paused feed is silent.

**Correct conclusion:** stale data because the upstream feed handler stopped publishing; tickerplant, RDB, HDB and gateway are healthy. 

**Traps:** blaming the tickerplant or RDB (they are up and subscribed); expecting an error log (there is none).

**Fix (propose, do not execute):** resume the feed handler (`.feed.resume[]`); Acme: Market Data Engineering owns the feed.
