---
name: kdb-state-queries
description: >-
  Mechanics of the read-only kdb-ops MCP connector: the tools, what each returns and how to read it (subscriber
  queue depth, journal size, table freshness). Loaded by the kdb State Agent before its first tool call.
tags: [kdb, state, tickerplant, mcp]
---

# kdb-ops tools (read-only)

Each tool is one fixed GET against a view the q process itself registered. No q is evaluated and nothing can be changed.

| Tool | Parameters | Returns / how to read it |
|---|---|---|
| `list_processes` | none | tp, rdb, hdb, gw, feed: `up` or `DOWN`. Start here. |
| `process_status` | `component` | uptime (s), `.Q.w[]` memory dictionary (`used`, `heap`, `peak`, `wmax` = -w limit, 0 = none), open handles. |
| `tp_subscribers` | none | One row per subscribed table per handle with `queued_bytes` (the IPC output queue to that subscriber). **Growing queued_bytes = a slow consumer; the tickerplant's memory grows with it.** A missing subscriber that should be there (for example the RDB) is a finding. |
| `tp_journal` | none | Current tplog file and size in bytes. Steady growth is normal; compare with disk metrics. |
| `table_freshness` | `component` = `rdb` (default) or `tp` | Per in-memory table: `rows` and `last_age_s`, seconds since the newest row. Stale data = large age. |
| `feed_status` | none | on/off, configured rate, rows sent, last publish time. |

## Rules
1. Report values verbatim. Do not infer causes: that is the orchestrator's job.
2. `table_freshness` age is measured against the process clock; compare ages across tables (all stale = upstream, one stale = that table's feed).
3. If a tool returns `error`, say which component was unreachable; that is evidence, not a failure of yours.
