import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { applyEvent, extractSamReply, requesterView, snapshot, clearTickets } from "../../shared/ticket-model.js";
import {
  eventTopic,
  parseEventTopic,
  ticketListRequestTopic,
  ticketListClearRequestTopic,
  ticketListClearedTopic,
  isTicketListCleared,
  SUBSCRIPTIONS,
} from "../../shared/topics.js";

// A real successOutput payload captured from SAM's event_mesh entrypoint.
const samTask = JSON.parse(fs.readFileSync(new URL("./fixtures/sam-drafted-task.json", import.meta.url)));

const ID = "INC0000042";
const CAT = "question";
const created = {
  ticketId: ID,
  category: CAT,
  priority: "p3",
  summary: "How does HA work?",
  description: "Explain HA.",
  broker: "",
  requester: "Dana",
  createdAt: "2026-10-06T10:00:00.000Z",
};
const topic = (k) => eventTopic(k, CAT, ID);

test("topics follow Domain/Noun/Verb/Version/Properties and round-trip", () => {
  assert.equal(topic("ticketCreated"), "aiops/ticketing/ticket/created/v1/question/INC0000042");
  assert.equal(topic("replyRevisionRequested"), "aiops/ticketing/reply/revisionRequested/v1/question/INC0000042");
  assert.deepEqual(parseEventTopic(topic("replyDrafted")), {
    eventKey: "replyDrafted",
    noun: "reply",
    verb: "drafted",
    category: CAT,
    ticketId: ID,
  });
  assert.equal(ticketListRequestTopic("requester"), "aiops/ticketing/ticketList/requested/v1/requester");
});

test("topic builder refuses values that would inject wildcards or extra levels", () => {
  assert.throws(() => eventTopic("ticketCreated", "question", "INC1/>"));
  assert.throws(() => eventTopic("ticketCreated", "*", ID));
  assert.throws(() => ticketListRequestTopic("admin"));
});

test("extractSamReply reads the full A2A task SAM publishes", () => {
  const r = extractSamReply(samTask);
  assert.equal(r.state, "completed");
  assert.ok(r.ok);
  assert.match(r.text, /HA/);
  assert.equal(r.taskId, samTask.id);
});

test("a failed SAM task is not treated as a draft", () => {
  const failedTask = structuredClone(samTask);
  failedTask.status.state = "failed";
  const tickets = {};
  applyEvent(tickets, topic("ticketCreated"), created);
  applyEvent(tickets, topic("replyDrafted"), failedTask);
  assert.equal(tickets[ID].status, "failed");
  assert.equal(tickets[ID].drafts.length, 0);
});

test("full lifecycle with a revision, and idempotent redelivery", () => {
  const tickets = {};
  applyEvent(tickets, topic("ticketCreated"), created);
  assert.equal(tickets[ID].status, "investigating");

  applyEvent(tickets, topic("replyDrafted"), samTask);
  assert.equal(tickets[ID].status, "pendingReview");
  // redelivery of the same SAM task changes nothing
  assert.equal(applyEvent(tickets, topic("replyDrafted"), samTask).changed, false);

  applyEvent(tickets, topic("replyRevisionRequested"), { revision: 1, reviewer: "Sam R", feedback: "Shorter", at: "2026-10-06T10:05:00.000Z" });
  assert.equal(tickets[ID].status, "investigating");
  assert.equal(tickets[ID].drafts[0].feedback.text, "Shorter");

  const second = structuredClone(samTask);
  second.id = "task-2";
  second.status.timestamp = "2026-10-06T10:06:00.000Z";
  applyEvent(tickets, topic("replyDrafted"), second);
  assert.equal(tickets[ID].drafts.length, 2);
  assert.equal(tickets[ID].drafts[1].revision, 1);

  applyEvent(tickets, topic("replyApproved"), { text: "Final", reviewer: "Sam R", edited: true, revision: 1, at: "2026-10-06T10:07:00.000Z" });
  assert.equal(tickets[ID].status, "resolved");
  assert.equal(tickets[ID].reply.text, "Final");
  assert.equal(applyEvent(tickets, topic("replyApproved"), { text: "again" }).changed, false);
});

test("the requester view never contains draft text or reviewer feedback", () => {
  const tickets = {};
  applyEvent(tickets, topic("ticketCreated"), created);
  applyEvent(tickets, topic("replyDrafted"), samTask);
  applyEvent(tickets, topic("replyRevisionRequested"), { revision: 1, reviewer: "Sam R", feedback: "secret feedback" });
  const v = requesterView(tickets[ID]);
  const serialized = JSON.stringify(v);
  assert.equal(v.drafts.length, 0);
  assert.ok(!serialized.includes("secret feedback"));
  assert.ok(!serialized.includes(extractSamReply(samTask).text.slice(0, 40)));
  assert.equal(snapshot(tickets, "requester")[0].drafts.length, 0);
  assert.equal(snapshot(tickets, "reviewer")[0].drafts.length, 1);
});

test("ticketUpdated is authoritative for the requester, ignored by the reviewer", () => {
  const full = {};
  applyEvent(full, topic("ticketCreated"), created);
  applyEvent(full, topic("replyDrafted"), samTask);
  const update = requesterView(full[ID]);

  const requesterTickets = {};
  applyEvent(requesterTickets, topic("ticketUpdated"), update, { audience: "requester" });
  assert.equal(requesterTickets[ID].status, "pendingReview");

  const reviewerTickets = structuredClone(full);
  assert.equal(applyEvent(reviewerTickets, topic("ticketUpdated"), update, { audience: "reviewer" }).changed, false);
  assert.equal(reviewerTickets[ID].drafts.length, 1);
});

test("clear-all topics follow the taxonomy and are not per-ticket events", () => {
  assert.equal(ticketListClearRequestTopic("requester"), "aiops/ticketing/ticketList/clearRequested/v1/requester");
  assert.equal(ticketListClearedTopic("requester"), "aiops/ticketing/ticketList/cleared/v1/requester");
  assert.throws(() => ticketListClearRequestTopic(">"));
  assert.ok(isTicketListCleared(ticketListClearedTopic("reviewer")));
  assert.ok(!isTicketListCleared(ticketListClearRequestTopic("requester")));
  assert.equal(parseEventTopic(ticketListClearedTopic("requester")), null);
  // The requester session must hear the reset; it cannot use a domain-wide wildcard.
  assert.ok(SUBSCRIPTIONS.requester.includes("aiops/ticketing/ticketList/cleared/v1/*"));
});

test("clearTickets empties the map in place, and late SAM drafts do not resurrect tickets", () => {
  const tickets = {};
  applyEvent(tickets, topic("ticketCreated"), created);
  const ref = tickets;
  assert.equal(clearTickets(tickets), 1);
  assert.equal(ref, tickets);
  assert.deepEqual(tickets, {});
  // SAM finishes an investigation that was already running when the store was cleared.
  assert.deepEqual(applyEvent(tickets, topic("replyDrafted"), samTask), { ticket: null, changed: false });
  assert.deepEqual(snapshot(tickets, "reviewer"), []);
  assert.equal(clearTickets(tickets), 0);
});
