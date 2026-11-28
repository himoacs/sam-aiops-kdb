---
name: kdb-metrics-queries
description: >-
  Verified Prometheus metric names, labels and PromQL patterns for the kdb+ estate, plus the Prometheus MCP
  tool parameters. Loaded by the kdb Metrics Agent before its first query.
tags: [kdb, prometheus, metrics, promql]
---

# kdb+ metric contract

Every q process serves its own `GET /metrics` (see `infra/kdb/q/common.q`). Prometheus scrapes job `kdb` and adds `component` = `tp | rdb | hdb | gw | feed`. The q-side label `proc` carries the same value.

| Metric | Type | Meaning |
|---|---|---|
| `kdb_up` | gauge | 1 if the process answers. Use `up{job="kdb"}` to detect a process that does NOT answer. |
| `kdb_uptime_seconds` | gauge | Process uptime. A small value after a long time = it restarted. |
| `kdb_mem_used_bytes` / `kdb_mem_heap_bytes` / `kdb_mem_peak_bytes` | gauge | `.Q.w[]` used / heap / peak. |
| `kdb_mem_limit_bytes` | gauge | The `-w` limit. **0 = no limit.** Utilisation = used / limit, only where limit > 0. |
| `kdb_connections` | gauge | Open IPC handles (`count .z.W`). |
| `kdb_feed_rows_sent_total` | counter | Rows the feed handler published. Use `rate(...[1m])`. |
| `kdb_feed_last_publish_age_seconds` | gauge | Seconds since the feed last published. Growing = feed stalled or paused. |
| `kdb_feed_rate` | gauge | Configured feed rate (0 = paused). |
| `kdb_gw_inflight_queries` / `kdb_gw_queries_total` | gauge / counter | Gateway queries running now / served. |
| `kdb_gw_last_query_ms` / `kdb_gw_max_query_ms` | gauge | Latest and worst gateway query latency (ms). |
| `kdb_hdb_tables` | gauge | Tables visible in the HDB. |

Host: `node_*` (job `node`): `node_memory_MemAvailable_bytes`, `node_filesystem_avail_bytes{mountpoint="/"}`, `node_cpu_seconds_total`.

Alerts (rule names): `KdbProcessDown`, `KdbMemoryHigh`, `KdbMemoryCritical`, `KdbFeedStale`, `KdbFeedRateZero`, `KdbConnectionsHigh`, `KdbGatewaySlowQueries`, `KdbGatewayQueriesPiling`, `HostDiskLow`, `HostMemoryLow`.

## Useful queries

- Down processes: `up{job="kdb"} == 0`
- Heap utilisation: `kdb_mem_used_bytes / (kdb_mem_limit_bytes > 0)`
- Feed throughput: `rate(kdb_feed_rows_sent_total[1m])`
- Firing alerts: `ALERTS{alertstate="firing"}`

## Prometheus MCP tools
`execute_query` (instant; `query`), `execute_range_query` (`query`, `start`, `end`, `step`), `list_metrics`, `get_metric_metadata`, `get_targets`, `health_check`.

## Traps
- Tickerplant/RDB queue depth and table freshness are **not** Prometheus metrics: they come from the kdb-ops tools (`tp_subscribers`, `table_freshness`). Do not look for them here.
- A metric that exists but is flat at 0 is a finding too; say which it is.
