# Walkthrough

What the demo looks like end to end, using the starter prompts and the `00-feed-pause` smoke scenario (the feed handler is paused, so the data goes stale while every kdb+ process stays up). Screenshots were taken from a running instance.

## 1. Starter prompts

The portal's *Raise a ticket* form offers the kdb+ starter prompts from the SAM prompt library as Quick Fill chips (`kdb-demo-*`). The same prompts are in SAM Desktop's prompt library for chat.

![Quick Fill chips on the new-ticket form](images/portal-quickfill.png)

Picking a chip fills the summary, category, priority, affected process and description:

![Ticket filled in from the "Is the RDB current?" prompt](images/portal-ticket-filled.png)

## 2. SAM investigates

The ticket is published to the Solace broker and routed to the SAM entrypoint. The requester sees that it is being investigated, and nothing else, until a human has reviewed the draft:

![Requester view while SAM investigates](images/portal-requester-waiting.png)

## 3. Live activity

The *Event stream* tab taps the ticketing topics on the broker, so you can watch the lifecycle as it happens: the ticket is raised, SAM drafts a reply, the store publishes the new status.

![Live events on aiops/ticketing/>](images/portal-event-stream-complete.png)

## 4. The response

The orchestrator asked its specialists in parallel (metrics, logs, live state) and wrote the draft. Visible only to the reviewer, it lists findings with `[Source: ...]` citations for each tool call, a proposed action (labelled *not executed*), the owning team and runbook from the Acme knowledge skill, and its assumptions. The diagnosis is the correct one for this scenario: the feed handler stopped publishing, and the tickerplant and RDB are healthy.

![Reviewer view of SAM's draft reply](images/portal-reviewer-draft-full.png)

The reviewer can approve, edit, request changes (SAM redrafts with the feedback) or reject.

## 5. What the agents saw

The same fault from the Prometheus side: `KdbFeedStale` and `KdbFeedRateZero` firing on the feed process, while the other eight alert rules stay quiet.

![Prometheus alerts during the feed-pause scenario](images/prometheus-alerts.png)

Run it yourself:

```bash
ssh -i $EC2_KEY $EC2_HOST 'cd ~/sam-aiops-kdb && faults/fault.sh 00-feed-pause inject'    # ...wait about a minute...
ssh -i $EC2_KEY $EC2_HOST 'cd ~/sam-aiops-kdb && faults/fault.sh 00-feed-pause reset'
```
