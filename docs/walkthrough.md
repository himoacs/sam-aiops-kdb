# Walkthrough

What the demo looks like end to end, using the starter prompts and the `00-feed-pause` smoke scenario (the feed handler is paused, so the data goes stale while every kdb+ process stays up). Screenshots were taken from a running instance. Part A is the SAM Desktop chat; Part B is the ticket portal.

## Part A: SAM Desktop

### A1. Starter prompts and agents

The chat opens on the kdb orchestrator with three starter chips (the same prompts as the first three below):

![SAM chat with the kdb orchestrator and starter chips](images/sam-chat-welcome.png)

The ten `kdb-demo-*` prompts live in **Assets → Prompts**:

![Prompt library filtered to kdb](images/sam-prompts.png)

Picking a chip, or typing `/`, fills the prompt box:

![Prompt in the chat box](images/sam-chat-prompt.png)

### A2. The answer, and live activity

The orchestrator announces its plan, loads its skills, and asks the specialists in parallel:

![Orchestrator planning and loading skills](images/sam-chat-working.png)

The answer is built from tool results and every claim carries a `[Source: ...]` citation. With the feed paused it finds the data 6 minutes stale, the tickerplant queue empty (so not a backlog), and `KdbFeedStale` / `KdbFeedRateZero` firing on the feed:

![The orchestrator's answer with citations](images/sam-chat-response.png)

The **Activity** panel draws what happened: the orchestrator loads skills, then the metrics agent runs PromQL while the state agent calls `list_processes`, `table_freshness` and `tp_subscribers`.

![Activity graph of the run](images/sam-activity.png)

### A3. What is deployed

**Builder → Agent Management**: the four `kdb_*` agents, running (the others are SAM built-ins and sample agents):

![Agent Management](images/sam-agents.png)

**Builder → Connectors**: the three MCP connectors the agents use:

![Connectors](images/sam-connectors.png)

**Builder → Entrypoints**: the ticket entrypoint that turns portal tickets into tasks:

![Entrypoints](images/sam-entrypoints.png)

This demo defines no SAM workflows: tickets go from the entrypoint straight to the orchestrator.

## Part B: Ticket portal

### B1. Starter prompts

The portal's *Raise a ticket* form offers the kdb+ starter prompts from the SAM prompt library as Quick Fill chips (`kdb-demo-*`). The same prompts are in SAM Desktop's prompt library for chat.

![Quick Fill chips on the new-ticket form](images/portal-quickfill.png)

Picking a chip fills the summary, category, priority, affected process and description:

![Ticket filled in from the "Is the RDB current?" prompt](images/portal-ticket-filled.png)

### B2. SAM investigates

The ticket is published to the Solace broker and routed to the SAM entrypoint. The requester sees that it is being investigated, and nothing else, until a human has reviewed the draft:

![Requester view while SAM investigates](images/portal-requester-waiting.png)

### B3. Live activity

The *Event stream* tab taps the ticketing topics on the broker, so you can watch the lifecycle as it happens: the ticket is raised, SAM drafts a reply, the store publishes the new status.

![Live events on aiops/ticketing/>](images/portal-event-stream-complete.png)

### B4. The response

The orchestrator asked its specialists in parallel (metrics, logs, live state) and wrote the draft. Visible only to the reviewer, it lists findings with `[Source: ...]` citations for each tool call, a proposed action (labelled *not executed*), the owning team and runbook from the Acme knowledge skill, and its assumptions. The diagnosis is the correct one for this scenario: the feed handler stopped publishing, and the tickerplant and RDB are healthy.

![Reviewer view of SAM's draft reply](images/portal-reviewer-draft-full.png)

The reviewer can approve, edit, request changes (SAM redrafts with the feedback) or reject.

### B5. What the agents saw

The same fault from the Prometheus side: `KdbFeedStale` and `KdbFeedRateZero` firing on the feed process, while the other eight alert rules stay quiet.

![Prometheus alerts during the feed-pause scenario](images/prometheus-alerts.png)

Run it yourself:

```bash
ssh -i $EC2_KEY $EC2_HOST 'cd ~/sam-aiops-kdb && faults/fault.sh 00-feed-pause inject'    # ...wait about a minute...
ssh -i $EC2_KEY $EC2_HOST 'cd ~/sam-aiops-kdb && faults/fault.sh 00-feed-pause reset'
```
