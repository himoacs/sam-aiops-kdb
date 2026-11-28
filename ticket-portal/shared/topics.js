// Single source of truth for every topic the AIOps Ticket Portal publishes or
// subscribes to. Imported by the browser (served at /shared/topics.js) and by
// ticket-store, so the two can never drift apart.
//
// Taxonomy follows the Solace Topic Architecture Best Practices
// (https://docs.solace.com/Messaging/Topic-Architecture-Best-Practices.htm):
//
//   Domain              / Noun   / Verb (past tense) / Version / Properties
//   aiops/ticketing     / ticket / created           / v1      / {category}/{ticketId}
//
// - Domain is dataSystem/applicationDomain.
// - Every event carries the same properties, least -> most specific:
//   {category} (low cardinality, usable for routing) then {ticketId}.
//   Because the schema is uniform, `aiops/ticketing/*/*/v1/*/{ticketId}`
//   selects every event of one ticket.
// - camelCase levels; no environment names or tracing ids in topics.
// - Never publish '*', '>' or '!' - ids and categories are validated below
//   before they are ever put into a topic.
//
// The ACL profiles in scripts/setup-broker.sh and the event rules in
// configs/entrypoints/aiops_ticketing_events.yaml are written against these
// exact strings - change them together.

export const DOMAIN = "aiops/ticketing";
export const VERSION = "v1";

export const CATEGORIES = ["incident", "healthCheck", "question", "configChange"];
export const PRIORITIES = ["p1", "p2", "p3", "p4"];
export const TICKET_ID_PATTERN = /^INC\d{7}$/;

// noun -> verbs, per the table in docs/ticket-portal.md
export const EVENTS = {
  ticketCreated: { noun: "ticket", verb: "created" },            // requester -> SAM, store
  ticketUpdated: { noun: "ticket", verb: "updated" },            // store -> views (sanitized status)
  replyDrafted: { noun: "reply", verb: "drafted" },              // SAM -> store, reviewer
  replyFailed: { noun: "reply", verb: "failed" },                // SAM -> store, reviewer
  replyRevisionRequested: { noun: "reply", verb: "revisionRequested" }, // reviewer -> SAM, store
  replyApproved: { noun: "reply", verb: "approved" },            // reviewer -> store, requester
  replyRejected: { noun: "reply", verb: "rejected" },            // reviewer -> store
};

export const AUDIENCES = ["requester", "reviewer"];

export function assertTopicSafe(category, ticketId) {
  if (!CATEGORIES.includes(category)) throw new Error(`invalid category: ${category}`);
  if (!TICKET_ID_PATTERN.test(ticketId)) throw new Error(`invalid ticketId: ${ticketId}`);
}

// Concrete topic to publish an event on.
export function eventTopic(eventKey, category, ticketId) {
  const e = EVENTS[eventKey];
  if (!e) throw new Error(`unknown event: ${eventKey}`);
  assertTopicSafe(category, ticketId);
  return `${DOMAIN}/${e.noun}/${e.verb}/${VERSION}/${category}/${ticketId}`;
}

// Parse any event topic back into its parts; null if it is not one of ours.
export function parseEventTopic(topic) {
  const parts = topic.split("/");
  // aiops / ticketing / noun / verb / v1 / category / ticketId
  if (parts.length !== 7 || `${parts[0]}/${parts[1]}` !== DOMAIN || parts[4] !== VERSION) return null;
  const [, , noun, verb, , category, ticketId] = parts;
  const eventKey = Object.keys(EVENTS).find((k) => EVENTS[k].noun === noun && EVENTS[k].verb === verb);
  if (!eventKey) return null;
  return { eventKey, noun, verb, category, ticketId };
}

// Request/reply: snapshot of the ticket list, filtered for an audience. The
// {audience} level exists for access control - each persona's ACL may only
// publish its own audience's request topic.
export function ticketListRequestTopic(audience) {
  if (!AUDIENCES.includes(audience)) throw new Error(`invalid audience: ${audience}`);
  return `${DOMAIN}/ticketList/requested/${VERSION}/${audience}`;
}

// Request/reply: Quick Fill entries for the "Raise a ticket" form, built by
// ticket-store from SAM's prompt library. {audience} scopes it for ACLs, like
// the ticket list request above.
export function promptLibraryRequestTopic(audience) {
  if (!AUDIENCES.includes(audience)) throw new Error(`invalid audience: ${audience}`);
  return `${DOMAIN}/promptLibrary/requested/${VERSION}/${audience}`;
}

// Demo reset ("Clear all" in the requester portal). The request goes to
// ticket-store (request/reply); once the store has emptied itself it publishes
// the cleared event so every open view resets. {audience} is the persona that
// asked - it scopes the ACLs, like the requests above.
export function ticketListClearRequestTopic(audience) {
  if (!AUDIENCES.includes(audience)) throw new Error(`invalid audience: ${audience}`);
  return `${DOMAIN}/ticketList/clearRequested/${VERSION}/${audience}`;
}

export function ticketListClearedTopic(audience) {
  if (!AUDIENCES.includes(audience)) throw new Error(`invalid audience: ${audience}`);
  return `${DOMAIN}/ticketList/cleared/${VERSION}/${audience}`;
}

export const isTicketListCleared = (topic) => topic.startsWith(`${DOMAIN}/ticketList/cleared/${VERSION}/`);

export const SUBSCRIPTIONS = {
  // Browser - requester persona. Its ACL cannot subscribe to drafts at all.
  requester: [`${DOMAIN}/ticket/>`, `${DOMAIN}/reply/approved/>`, `${DOMAIN}/ticketList/cleared/${VERSION}/*`],
  // Browser - reviewer persona; also feeds the event-stream tap.
  reviewer: [`${DOMAIN}/>`],
  // ticket-store - direct subscription for snapshot requests.
  storeRequests: `${DOMAIN}/ticketList/requested/${VERSION}/*`,
  // ticket-store - direct subscription for prompt-library (Quick Fill) requests.
  storePromptRequests: `${DOMAIN}/promptLibrary/requested/${VERSION}/*`,
  // ticket-store - direct subscription for "clear all tickets" requests.
  storeClearRequests: `${DOMAIN}/ticketList/clearRequested/${VERSION}/*`,
};

export const STORE_QUEUE = "aiops-ticketing-store";
