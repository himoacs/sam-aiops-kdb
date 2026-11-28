# AIOps Ticket Portal (kdb+ demo)

A static web app and a ticket store, talking to a Solace broker over WebSocket (VPN `kdb-portal`). SAM Desktop's event-mesh entrypoint (`configs/entrypoints/kdb_ticketing_events.yaml`) turns each ticket into a task for `kdb_orchestrator_agent` and publishes the answer as a **draft** that only the reviewer identity can see; a human approves it, edits it or sends it back for changes.

Everything here runs on the laptop. From the repo root, `scripts/local-up.sh` starts the broker (`infra/docker-compose.local.yaml`), provisions it with `scripts/setup-broker.sh` (identities, ACLs and queues; idempotent) and starts the portal. Open http://localhost:47180.

- **Configuration:** copy `.env.example` to `.env` and set every `<set-me>`. `SAM_ENTRYPOINT_PASSWORD` must equal `AIOPS_TICKETING_SAM_BROKER_PASSWORD` in `configs/secrets/.env`.
- **Quick Fill chips** come from the SAM prompt library (prompts whose command starts with `kdb-demo-`); SAM Desktop must be running at `http://127.0.0.1:8800`.
- **Probe without the UI:** `cd ticket-store && npm ci && node scripts/probe-sam.js <outDir>` publishes a ticket as the requester, checks the requester cannot see drafts, and waits for the draft. `PROBE_SUMMARY`, `PROBE_DESCRIPTION` and `PROBE_COMPONENT` set the ticket text.
- **Tests:** `cd ticket-store && npm test`.
- **Topics:** `aiops/ticketing/...`; the dedicated VPN keeps them isolated from other demos on the same machine.
