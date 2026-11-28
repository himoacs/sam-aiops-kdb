# kdb+ AIOps demo

A small kdb+ tick estate monitored by a team of AI agents in **Solace Agent Mesh (SAM)**, with a **ticket portal** where an AI-drafted reply is approved by a human before the requester sees it. The agents only have **read-only** access to the estate, through MCP servers.

```mermaid
flowchart LR
  A["Operator / ticket"] --> B["SAM Desktop<br/>orchestrator + metrics, logs, state agents"]
  B -- "MCP over SSH tunnel" --> C["Linux host: kdb+ estate<br/>+ Prometheus, Loki, MCP servers"]
```

Full diagrams, ports and the ticket flow: [docs/architecture.md](docs/architecture.md).

## What you get

| Piece | Where |
|---|---|
| kdb+ estate: feed, tickerplant, RDB, HDB, gateway (KDB-X Community) | `infra/docker-compose.kdb.yaml`, `infra/kdb/` |
| Prometheus, Loki, Alloy, node-exporter, 10 alert rules | `infra/docker-compose.observability.yaml`, `infra/prometheus/`, `infra/alloy/` |
| MCP servers: kdb-ops (new, read-only), Prometheus, Loki | `infra/docker-compose.mcp.yaml`, `infra/mcp/` |
| SAM agents, skills, connectors, ticket entrypoint, prompts | `configs/` |
| Ticket portal and its local Solace broker | `ticket-portal/`, `infra/docker-compose.local.yaml` |
| Fault plumbing and one smoke scenario | `faults/` |

No curated kdb+ incident scenarios ship here: you know which failures matter to your audience. [docs/adding-a-fault.md](docs/adding-a-fault.md) shows how to add one in minutes.

## Get started

You need two machines: your **laptop** (runs SAM Desktop and the portal) and a **Linux host** you can SSH to (runs the kdb+ estate). Any Linux x86_64 or aarch64 box works; the stack is small (about 300 MB of RAM and 2 GB of disk for images; it was built and tested on an Amazon Linux EC2 instance with a macOS laptop).

### 0. Prerequisites

| Where | What |
|---|---|
| Laptop | **SAM Desktop** (step 1), **Docker Desktop**, `bash`, `ssh`, `curl`. Node 20+ only if you want to run the portal's unit tests or the probe script |
| Host | SSH access with sudo, Docker with the Compose plugin (instructions in [docs/setup.md](docs/setup.md)) |
| Accounts | A free **KX Developer Center** account for KDB-X Community Edition ([install page](https://code.kx.com/kdb-x/get_started/kdb-x-install.html)); an **LLM** reachable from SAM (configured in SAM Desktop) |

Check the KDB-X Community terms for your use (for example hosting in the cloud, or showing it to customers) before you share a running demo.

### 1. Download and start SAM Desktop

Download **Solace Agent Mesh** for your OS from **https://solace.com/products/agent-mesh/download/** (it is free to try and evaluate), install it and start it. Wait about a minute until http://127.0.0.1:8800 loads. In the app, complete onboarding and configure an LLM; the agents here use the app's `general` and `planning` models (if your Desktop has no models by that name, see step 7).

This repo drives the Desktop through the CLI inside the app. `scripts/sam-apply.sh` expects it at the macOS default `/Applications/Solace Agent Mesh.app/Contents/MacOS/sam-desktop`; on another OS set `SAM_BIN` to the equivalent binary.

> If this Desktop already hosts other demos, `scripts/sam-apply.sh plan` first and read it. The apply only creates `kdb_*` / `kdb-*` resources and never deletes.

### 2. Get KDB-X on the host

Sign in to the KX Developer Center, open "Install KDB-X", choose Linux and your architecture, and run the command it shows **on the host**, adding `-y` to the `install_kdb.sh` call to skip the prompts. It installs to `~/.kx`. Keep the token and licence key it shows secret. Details: [docs/setup.md](docs/setup.md).

### 3. Bring up the host side

```bash
git clone <this repo> && cd <repo>
cp infra/.env.example infra/.env                 # set KX_HOME to the KDB-X directory on the host
export EC2_HOST=ec2-user@<host-address>  EC2_KEY=~/.ssh/<key>.pem
scripts/sync.sh                                  # copies the repo to the host (never .env files, keys or licences)
scp -i $EC2_KEY infra/.env $EC2_HOST:sam-aiops-kdb/infra/.env
ssh -i $EC2_KEY $EC2_HOST 'cd ~/sam-aiops-kdb/infra && ./scripts/up.sh'
```

`up.sh` starts the estate, observability and MCP servers, and is safe to re-run (also after a host stop/start; the address may change, so update `EC2_HOST`). It ends with a list of running containers.

### 4. Open the tunnel (laptop)

```bash
scripts/tunnel.sh        # MCP servers on localhost:19301-19303, Prometheus UI on localhost:19390
```

Check one MCP server answers: `bash infra/scripts/mcp-smoke.sh http://localhost:19301/mcp list_processes` should list `tp rdb hdb gw feed` as `up`.

### 5. Start the portal and its broker (laptop)

```bash
cp infra/.env.local.example infra/.env.local             # set SOLACE_ADMIN_PASSWORD
cp ticket-portal/.env.example ticket-portal/.env         # set every <set-me> password; SEMP_ADMIN_PASSWORD = the one above
cp configs/secrets/.env.example configs/secrets/.env     # AIOPS_TICKETING_SAM_BROKER_PASSWORD = SAM_ENTRYPOINT_PASSWORD
scripts/local-up.sh                                      # broker (VPN kdb-portal) + portal -> http://localhost:47180
```

Pick any passwords; they only protect the local broker.

### 6. Load the agents into SAM Desktop

```bash
scripts/sam-apply.sh plan      # should list only "+ ... create" lines for kdb_* resources
scripts/sam-apply.sh apply     # creates and deploys the agents, skills, connectors, entrypoint and prompts
```

Give the agents about a minute to register. In SAM Desktop, look for the agent described as *"Primary entry point for kdb+ monitoring and troubleshooting"* (agents appear under generated ids). Optional: `scripts/sam-apply.sh prune` makes the Desktop show **only** this demo; it backs up first and asks you to type `prune`.

### 7. Fresh Desktop with no models

If `apply` fails or the agents have no model, your Desktop has no LLM models named `general` and `planning`. Put `LLM_SERVICE_ENDPOINT`, `LLM_SERVICE_API_KEY` and the two `LLM_SERVICE_*_MODEL_NAME` values in `configs/secrets/.env` (see the comments in the example file) and run `scripts/sam-apply.sh apply --with-models`. This overwrites same-named models, so do not use it on a Desktop whose models you rely on.

### 8. Try it

1. **Chat:** in SAM Desktop pick the kdb orchestrator and use a starter prompt such as *Tick estate health* or *Is the RDB current?*. Answers carry `[Source: ...]` citations.
2. **Break something safely:** the smoke scenario pauses the feed handler.
   ```bash
   ssh -i $EC2_KEY $EC2_HOST 'cd ~/sam-aiops-kdb && faults/fault.sh 00-feed-pause inject'
   ```
   After about a minute `KdbFeedStale` fires. Ask *Is the RDB current?* again: the agents should blame the feed handler, not the tickerplant. `faults/fault.sh 00-feed-pause expected` shows what a correct answer contains. Undo with `... reset`.
3. **Ticket:** open http://localhost:47180, raise a ticket in the requester view (use Quick Fill), then switch to the reviewer view. A drafted reply appears after one to two minutes. Approve it or request changes.

### Troubleshooting

| Symptom | Check |
|---|---|
| `sam-apply.sh` says SAM is not running | Start SAM Desktop and wait about a minute; http://127.0.0.1:8800 must load |
| Agents never answer, or tools fail | Is the tunnel up (`scripts/tunnel.sh status`)? After a host restart the address changed: update `EC2_HOST`, rerun `up.sh` and the tunnel |
| `up.sh` stops at "KDB-X not found" | `KX_HOME` in the host's `infra/.env` must be the directory that contains `bin/q` |
| Portal stays on "waiting" for a draft | The entrypoint needs the broker: `docker ps` shows `kdb-local-solace-broker-1`; `AIOPS_TICKETING_SAM_BROKER_PASSWORD` must equal `SAM_ENTRYPOINT_PASSWORD`; rerun `scripts/sam-apply.sh apply` after changing it |
| Port already in use | The laptop uses 8088, 8018, 55574, 47180 and 19301-19303, 19390; the host uses 9090, 3100, 9201-9203 (loopback) |
| A q process restarts in a loop | `sudo docker logs kdb-estate-<name>-1` on the host; the feed and gateway retry until the tickerplant and RDB are up |

### Tear down

Laptop: `docker compose -f infra/docker-compose.local.yaml down` and `(cd ticket-portal && docker compose down)`; `scripts/tunnel.sh stop`. Host: `docker compose -f docker-compose.{mcp,observability,kdb}.yaml down` from `infra/`. To remove the agents from SAM Desktop, delete the `kdb_*` / `kdb-*` resources in the app.

## More

- [docs/walkthrough.md](docs/walkthrough.md): screenshots of the prompts, a ticket, live events and SAM's answer
- [docs/architecture.md](docs/architecture.md): diagrams, ports, ticket flow
- [docs/setup.md](docs/setup.md): host and laptop setup in detail
- [docs/design.md](docs/design.md): why each piece exists
- [docs/adding-a-fault.md](docs/adding-a-fault.md): add your own incident
- [ticket-portal/README.md](ticket-portal/README.md): the portal
