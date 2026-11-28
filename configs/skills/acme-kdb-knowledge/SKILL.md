---
name: acme-kdb-knowledge
description: >-
  Fictional Acme Global Bank institutional knowledge for the demo kdb+ trading-data platform: topology, owners,
  severity and escalation, runbooks, known risks. Not live data: join it with what the specialists find.
tags: [acme, kdb, ownership, runbooks]
---

# Acme Global Bank: kdb+ market-data platform (demo content, fictional)

## Topology
Feed handler -> tickerplant (tp, journal on local disk) -> RDB (intraday, 1 GB heap cap) and HDB (history); a gateway (gw) fronts RDB+HDB for users. One host, Docker Compose.

## Owners and escalation
| Component | Owning team | Contact | 
|---|---|---|
| feed | Market Data Engineering | #mde-oncall |
| tp, rdb, hdb | Data Platform | #dataplatform-oncall |
| gw | Quant Platform | #quant-platform |

| Severity | Definition | Response |
|---|---|---|
| P1 | No fresh market data during trading hours | Page Data Platform on-call, 15 min |
| P2 | One component degraded, data still flowing | Same day |
| P3 | Questions, access, non-urgent | Best effort |

## Runbooks (summaries)
- **Stale data:** confirm feed publishing; confirm RDB subscribed; if the feed is paused, Market Data Engineering resumes it. Never restart the tickerplant during trading hours without Data Platform approval (subscribers must resubscribe).
- **RDB memory high:** check table row counts and the heap cap; end-of-day save frees memory. Raising the cap needs Data Platform approval.
- **Slow gateway queries:** identify the query and its owner; do not kill sessions without the owner's agreement.

## Policy
All agent actions are read-only. Any change goes through a change ticket approved by the owning team.
