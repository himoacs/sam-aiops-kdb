# Adding a fault scenario

The repo ships only the plumbing and one smoke scenario (`faults/00-feed-pause`). Everything else is up to you: you know which kdb+ failures matter to your audience.

## Steps
1. `cp -r faults/_template faults/NN-your-scenario`
2. Edit `inject.sh` to use a **real** mechanism, not mocked metrics. Helpers from `faults/lib.sh`:
   - `qx <host:port> '<q expr>'` runs q on a process over IPC (operator tooling only: the agents have no such tool). Ports: tp 5010, rdb 5011, hdb 5012, gw 5013, feed 5014.
   - `$D stop|start "$(ctr tp)"` for container-level faults; `$D exec` for anything else.
   - The feed handler has control functions: `.feed.pause[]`, `.feed.resume[]`, `.feed.setrate[n]` (see `infra/kdb/q/feed.q`).
3. Edit `reset.sh` to undo it completely and idempotently.
4. Fill in `EXPECTED.md`: evidence per source, the correct conclusion, the traps.
5. Run on the host: `faults/fault.sh NN-your-scenario inject`, ask the agents, then `... reset`.

## Making the fault visible to the agents
The agents can only see what the estate exposes. If your scenario needs a signal that is not there yet:
- **A metric:** register it in the relevant q file with `.m.reg[`name;"help";"gauge";{...}]` (see `infra/kdb/q/common.q`), add it to `configs/skills/kdb-metrics-queries/SKILL.md`, and an alert in `infra/prometheus/rules/kdb-alerts.yml` if it deserves one.
- **An operational view:** register `.ops.reg[`name;{...}]` (returns a table or dict; served as JSON on `/ops/name`), add a tool in `infra/mcp/kdb-ops/server.py` and to the connector's `allow_list`, then document it in `kdb-state-queries`.
- **A log line:** use `.log.i`, `.log.w`, `.log.e` or `.log.kv[`WARN;"msg";"k=v"]`.

Re-sync with `scripts/sync.sh`, restart the affected container, and re-apply SAM config (`scripts/sam-apply.sh apply`) after changing skills or connectors.

## Ideas that kdb+ estates commonly hit (not implemented here)
Slow subscriber and tickerplant `'wsfull`, RDB memory growth, end-of-day save pressure, journal replay after a restart, a long gateway query blocking others, disk filling with tplog/HDB.
