---
name: kdb-health-check
description: >-
  Procedure and tiers for kdb+ estate health questions: what to ask each specialist, how to score each area.
  Loaded by the orchestrator for "is anything wrong" questions.
tags: [kdb, health, procedure]
---

# kdb+ health check

## Tiers
- **Quick (default):** one parallel round. Metrics Agent: `up{job="kdb"}`, firing alerts. State Agent: `list_processes`, `table_freshness`.
- **Full (only when asked):** add Metrics (heap vs limit, handles, feed rate, gateway latency, host disk/memory), State (`tp_subscribers`, `tp_journal`, `feed_status`), Logs (ERROR/WARN in the last 60 minutes by component).

## Areas and scoring
| Area | Healthy | Degraded | Critical |
|---|---|---|---|
| Processes | all 5 up | one non-core down (feed/gw) | tp, rdb or hdb down |
| Data freshness | newest row < 10 s | 10-60 s | > 60 s or table empty |
| Tickerplant queues | queued_bytes ~0, RDB subscribed | growing | RDB not subscribed |
| Memory | used < 80% of -w | 80-95% | > 95% |
| Gateway | latency < 1 s | 1-5 s | queries piling up |
| Host | disk > 15% free, mem > 10% free | below | exhausted |

Report: overall verdict, then a table (area, status, evidence with citation). Say explicitly which areas you did not check in the quick tier.
