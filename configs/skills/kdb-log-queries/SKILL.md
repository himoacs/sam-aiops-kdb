---
name: kdb-log-queries
description: >-
  Loki labels, the structured q log line format, LogQL patterns and Loki MCP parameters for the kdb+ estate.
  Loaded by the kdb Logs Agent before its first query.
tags: [kdb, loki, logs, logql]
---

# kdb+ logs in Loki

q processes log to stdout; Alloy ships them to Loki. Line format:

`2026.11.28D10:00:00.123456789 WARN proc=gw msg="slow query" ms=1450`

Labels: `platform="kdb"`, `component` (`tp|rdb|hdb|gw|feed`), `level` (`DEBUG|INFO|WARN|ERROR|FATAL`), `cluster="demo-kdb"`. Fields after the level are `key=value`; parse with `| logfmt`.

Normal INFO lines: `common.q loaded`, `handle opened`, `handle closed`, `gateway ready`. Handle open/close lines show who connects to a process and when subscribers drop.

## Patterns
- Errors anywhere: `{platform="kdb", level=~"ERROR|FATAL"}`
- One component: `{platform="kdb", component="gw"} |= "slow"`
- Parsed fields: `{platform="kdb", component="gw"} | logfmt | ms > 1000`
- Rate of errors: `sum by (component) (count_over_time({platform="kdb", level="ERROR"}[5m]))`

## Loki MCP tools
`query` (instant), **`query_range`** (`query`, `start`, `end`, `limit`; use it for anything over a window), `labels`, `label_values`, `series`. Pass `start`/`end` as RFC3339 or nanosecond epoch; keep `limit` modest (50-200).

## Traps
- q has no log framework: absence of a log line is not proof nothing happened. A process that crashes may log nothing; combine with `up{job="kdb"}` from metrics.
- Timestamps are the process's UTC clock.
