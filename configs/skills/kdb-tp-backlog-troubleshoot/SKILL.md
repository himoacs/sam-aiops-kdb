---
name: kdb-tp-backlog-troubleshoot
description: >-
  Diagnostic procedure for a backing-up tickerplant or stale data: slow subscriber vs stopped feed vs dead RDB,
  using queue depth, freshness, feed rate and logs. Loaded by the orchestrator.
tags: [kdb, tickerplant, backlog, procedure]
---

# Stale data or tickerplant backlog

Run these in parallel, then decide:
1. State Agent: `table_freshness` (rdb), `tp_subscribers`, `feed_status`, `list_processes`.
2. Metrics Agent: `kdb_feed_last_publish_age_seconds`, `rate(kdb_feed_rows_sent_total[1m])`, `kdb_mem_used_bytes{component="tp"}`.
3. Logs Agent: WARN/ERROR for `tp`, `rdb`, `feed` in the last 30 minutes, including `handle closed` lines.

## Decision table
| Evidence | Likely cause |
|---|---|
| Feed publish age growing, feed rate 0 or flat, tp queues ~0 | Feed paused/stopped (upstream). Data is stale because nothing is arriving. |
| Feed publishing, tp `queued_bytes` growing for one handle | Slow subscriber; tickerplant memory grows until it disconnects the handle. |
| RDB missing from `tp_subscribers`, rdb process up | RDB lost its subscription (restart/reconnect not completed). |
| RDB process DOWN | RDB crashed; recovery replays the journal (`tp_journal`). |
| Everything flowing, only the gateway is slow | Not a backlog: look at gateway latency and the queries in flight. |

State the cause as an inference, with the evidence that supports it and what would distinguish it from the next candidate. Propose actions for a human (labeled not executed).
