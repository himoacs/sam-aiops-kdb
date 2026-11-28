# Design

See [architecture.md](architecture.md) for the diagrams, ports and ticket flow.

## Why each piece
- **q processes expose their own `/metrics` and `/ops/*`** (`infra/kdb/q/common.q`). The default `?expr` HTTP handler is replaced, so nothing evaluates arbitrary q over HTTP.
- **Metric contract:** `kdb_up`, uptime, `.Q.w[]` memory against the `-w` limit, handle count, plus process-specific ones (feed rate/staleness, gateway latency). See `configs/skills/kdb-metrics-queries`.
- **Logs:** one line per event, `ts LEVEL proc=x msg="..." k=v`, to stdout; Alloy adds `component` and `level` labels.
- **kdb-ops MCP:** the operational questions Prometheus cannot answer (subscriber queue depth, table freshness, journal size). Each tool is one fixed GET; no q eval, no write path.
- **Read-only everywhere:** agents propose actions for a human and label them not executed.
- **Swapping the logs/metrics backend** (Splunk, ELK, Datadog) changes only the corresponding MCP and connector.
- **Ticket portal:** see `ticket-portal/README.md`. Tickets become SAM tasks; the draft reply is visible only to the reviewer until approved.

## Where things run
EC2 host: kdb+ estate, Prometheus, Loki, Alloy, the three MCP servers (loopback only). Laptop: SAM Desktop, a small local Solace broker for the portal (VPN `kdb-portal`), the portal. SAM reaches the MCPs through `scripts/tunnel.sh`; the portal events reach SAM through the broker's SMF port.
