# Architecture

Two places: your **laptop** (SAM Desktop, the ticket portal and a small Solace broker) and a **Linux host** (the kdb+ estate and its observability). They are joined by one SSH tunnel. Everything the agents can reach is **read-only**.

## System view

```mermaid
flowchart LR
  subgraph L["Laptop"]
    direction TB
    U(["Operator / requester / reviewer"])
    subgraph SAMD["SAM Desktop app :8800"]
      direction TB
      ORCH["kdb_orchestrator_agent"]
      MET["kdb_metrics_agent"]
      LOGA["kdb_logs_agent"]
      STA["kdb_state_agent"]
      EP["kdb_ticketing_events entrypoint"]
      ORCH --> MET
      ORCH --> LOGA
      ORCH --> STA
      EP --> ORCH
    end
    subgraph DL["Docker on the laptop"]
      direction TB
      WEB["Ticket portal web :47180"]
      STORE["ticket-store"]
      BRK[("Solace broker<br/>VPN kdb-portal<br/>SMF 55574 / WS 8018")]
      WEB -- "WebSocket" --> BRK
      STORE -- "WebSocket" --> BRK
    end
    U --> WEB
    U --> SAMD
    EP -- "SMF: ticket events and drafts" --> BRK
  end

  TUN{{"SSH tunnel<br/>19301 / 19302 / 19303"}}
  STA -- "MCP" --> TUN
  MET -- "MCP" --> TUN
  LOGA -- "MCP" --> TUN

  subgraph H["Linux host (Docker network kdb-net)"]
    direction TB
    subgraph MCPS["MCP servers (127.0.0.1 only)"]
      direction TB
      KOPS["kdb-ops-mcp :9201"]
      PMCP["prometheus-mcp :9202"]
      LMCP["loki-mcp :9203"]
    end
    subgraph OBS["Observability"]
      direction TB
      PROM["Prometheus"]
      LOKI["Loki"]
      ALLOY["Alloy"]
      NODE["node-exporter"]
    end
    subgraph KDB["kdb+ tick estate (KDB-X, q)"]
      direction TB
      FEED["feed :5014"]
      TP["tickerplant :5010<br/>+ tplog"]
      RDB["RDB :5011"]
      HDB["HDB :5012"]
      GW["gateway :5013"]
      FEED --> TP
      TP --> RDB
      RDB -. "end of day" .-> HDB
      GW --> RDB
      GW --> HDB
    end
    KOPS -- "GET /ops/*" --> KDB
    PMCP --> PROM
    LMCP --> LOKI
    PROM -- "GET /metrics" --> KDB
    PROM --> NODE
    ALLOY -- "docker logs" --> KDB
    ALLOY --> LOKI
  end

  TUN --> KOPS
  TUN --> PMCP
  TUN --> LMCP
```

**Reading it**
- Every q process serves its own `GET /metrics` (Prometheus text) and `GET /ops/*` (read-only JSON), and writes structured logs to stdout. No exporter sidecars.
- The three MCP servers are the only door the agents have into the estate. Each tool is a fixed query; none evaluates q or changes anything.
- SAM Desktop runs on the laptop and reaches the MCP servers through the tunnel. The host exposes nothing but SSH.
- The ticket portal and its broker run beside SAM Desktop. The broker is only the event bus for tickets, not part of what is being monitored.

## Ticket flow

```mermaid
sequenceDiagram
  autonumber
  actor Req as Requester
  participant Web as Portal web
  participant B as Solace broker (kdb-portal)
  participant St as ticket-store
  participant EP as SAM entrypoint
  participant O as kdb_orchestrator_agent
  participant S as Specialists + MCP servers
  actor Rev as Reviewer

  Req->>Web: raise ticket
  Web->>B: ticket/created (persistent)
  B->>St: store ticket
  B->>EP: ticket/created
  EP->>O: task with ticket text
  O->>S: metrics, logs, state (parallel, read-only)
  S-->>O: evidence with citations
  O-->>EP: reply
  EP->>B: reply/drafted
  B->>St: store draft
  B-->>Rev: draft visible (requester is denied by ACL)
  Rev->>B: approve, or request revision
  B->>EP: revisionRequested (reviewer feedback)
  B->>Web: approved reply
  Web-->>Req: reply shown
```

A draft is visible only to the reviewer identity; the broker's ACLs refuse the requester a subscription to draft topics. A "request changes" from the reviewer goes back to the orchestrator with the previous draft and the feedback, and a new draft comes back.

## Components and ports

| Component | Runs on | Port | Notes |
|---|---|---|---|
| feed, tp, rdb, hdb, gw | host | 5014, 5010, 5011, 5012, 5013 | q processes (KDB-X); same port serves IPC and HTTP `/metrics`, `/ops/*` |
| Prometheus, Loki | host | 9090, 3100 | loopback only |
| kdb-ops, Prometheus, Loki MCP | host | 9201, 9202, 9203 | loopback only |
| SSH tunnel | laptop | 19301, 19302, 19303 (MCPs), 19390 (Prometheus UI) | `scripts/tunnel.sh` |
| SAM Desktop | laptop | 8800 | web UI and platform API |
| Solace broker | laptop (Docker) | 8088 SEMP, 8018 WebSocket, 55574 SMF | VPN `kdb-portal` |
| Ticket portal | laptop (Docker) | 47180 | requester and reviewer views |

## Design choices
- **Own `/metrics` and `/ops/*` in q** (`infra/kdb/q/common.q`): the default `?expr` HTTP handler is replaced, so nothing evaluates arbitrary q over HTTP.
- **kdb-ops MCP** answers what Prometheus cannot: subscriber queue depth, table freshness, journal size.
- **Read-only everywhere:** agents propose actions for a human and label them "not executed".
- **Swapping logs or metrics backends** (Splunk, ELK, Datadog) changes only that MCP server and its connector.
- **q is not baked into images:** the installed KDB-X directory is mounted read-only into the containers.
