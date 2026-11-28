// ticket-store: the portal's system of record, and a pure broker client.
//
// - Consumes the durable queue `aiops-ticketing-store` (ticket + reply events),
//   applies each event with the shared reducer, persists, and only then acks -
//   so nothing is lost while this service is down.
// - Publishes a sanitized `aiops/ticketing/ticket/updated/v1/...` event after
//   every change, which is how the requester learns about status changes it
//   is not allowed to see the underlying events for (drafts, revisions).
// - Answers `aiops/ticketing/ticketList/requested/v1/{audience}` requests with
//   a snapshot filtered for that audience (request/reply over the broker).
// - Answers `aiops/ticketing/promptLibrary/requested/v1/{audience}` requests
//   with Quick Fill entries built from SAM's prompt library (SAM_API_URL).
// - Answers `aiops/ticketing/ticketList/clearRequested/v1/{audience}` (the
//   portal's "Clear all" demo reset): empties the store, persists, publishes
//   `aiops/ticketing/ticketList/cleared/v1/{audience}` so every view resets.
import fs from "node:fs";
import path from "node:path";
import { connect, subscribe, publishDirect, reply, decode, solace } from "./lib/solace.js";
import { fetchPromptGroups, toQuickFill } from "./lib/prompt-library.js";
import { eventTopic, ticketListClearedTopic, SUBSCRIPTIONS, STORE_QUEUE, AUDIENCES } from "../shared/topics.js";
import { applyEvent, requesterView, snapshot, clearTickets } from "../shared/ticket-model.js";

const cfg = {
  url: process.env.BROKER_URL || "ws://localhost:8008",
  vpnName: process.env.BROKER_VPN || "default",
  userName: process.env.STORE_USERNAME || "aiops-ticketing-store",
  password: process.env.STORE_PASSWORD || "",
  dataFile: process.env.DATA_FILE || path.resolve("data/tickets.json"),
  samApiUrl: process.env.SAM_API_URL || "http://127.0.0.1:8800",
  quickFillPrefix: process.env.QUICKFILL_COMMAND_PREFIX || "",
};

const logInfo = (...a) => console.log(new Date().toISOString(), "[ticket-store]", ...a);

function load() {
  try {
    return JSON.parse(fs.readFileSync(cfg.dataFile, "utf8")).tickets ?? {};
  } catch (e) {
    if (e.code !== "ENOENT") logInfo("could not read", cfg.dataFile, "- starting empty:", e.message);
    return {};
  }
}

function persist(tickets) {
  fs.mkdirSync(path.dirname(cfg.dataFile), { recursive: true });
  const tmp = `${cfg.dataFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ tickets }, null, 2));
  fs.renameSync(tmp, cfg.dataFile); // atomic replace
}

const tickets = load();
logInfo(`loaded ${Object.keys(tickets).length} ticket(s) from ${cfg.dataFile}`);

const session = await connect({ ...cfg, clientName: `aiops-ticket-store/${process.pid}` });
logInfo(`connected to ${cfg.url} (vpn ${cfg.vpnName}) as ${cfg.userName}`);

// --- request/reply: ticket snapshots, Quick Fill prompts, clear all ----------
async function answerPromptLibrary(message) {
  try {
    const prompts = toQuickFill(await fetchPromptGroups(cfg.samApiUrl), cfg.quickFillPrefix);
    reply(session, message, { ok: true, source: "sam-prompt-library", prompts });
  } catch (e) {
    reply(session, message, { ok: false, error: e.message, prompts: [] });
    logInfo(`prompt library unavailable from ${cfg.samApiUrl}: ${e.message}`);
  }
}

// Persist first, then tell every view, then confirm to the caller.
function clearAll(message, audience, payload) {
  const at = new Date().toISOString();
  try {
    const cleared = clearTickets(tickets);
    persist(tickets);
    publishDirect(session, ticketListClearedTopic(audience), { cleared, by: payload?.by || audience, at });
    reply(session, message, { ok: true, cleared, at });
    logInfo(`cleared ${cleared} ticket(s) at the request of ${payload?.by || audience}`);
  } catch (e) {
    reply(session, message, { ok: false, error: e.message });
    logInfo("clear all failed:", e.message);
  }
}

await subscribe(session, SUBSCRIPTIONS.storeRequests);
await subscribe(session, SUBSCRIPTIONS.storePromptRequests);
await subscribe(session, SUBSCRIPTIONS.storeClearRequests);
session.on(solace.SessionEventCode.MESSAGE, (message) => {
  const { topic, payload } = decode(message);
  const audience = topic.split("/").at(-1);
  if (!AUDIENCES.includes(audience) || !message.getReplyTo()) return;
  if (topic.includes("/promptLibrary/requested/")) {
    answerPromptLibrary(message);
    return;
  }
  if (topic.includes("/ticketList/clearRequested/")) {
    clearAll(message, audience, payload);
    return;
  }
  reply(session, message, { audience, at: new Date().toISOString(), tickets: snapshot(tickets, audience) });
});
logInfo(
  `answering ticket snapshot, prompt library and clear requests (${SUBSCRIPTIONS.storeRequests}, ${SUBSCRIPTIONS.storePromptRequests}, ${SUBSCRIPTIONS.storeClearRequests})`,
);

// --- durable queue consumer ---------------------------------------------------
const consumer = session.createMessageConsumer({
  queueDescriptor: { name: STORE_QUEUE, type: solace.QueueType.QUEUE },
  acknowledgeMode: solace.MessageConsumerAcknowledgeMode.CLIENT,
  createIfMissing: false,
});

consumer.on(solace.MessageConsumerEventName.MESSAGE, (message) => {
  const { topic, payload } = decode(message);
  try {
    const { ticket, changed } = applyEvent(tickets, topic, payload ?? {}, { audience: "reviewer" });
    if (changed && ticket) {
      persist(tickets);
      const view = requesterView(ticket);
      publishDirect(session, eventTopic("ticketUpdated", ticket.category, ticket.ticketId), view);
      logInfo(`${topic} -> ${ticket.ticketId} is now ${ticket.status}`);
    } else {
      logInfo(`${topic} -> no change`);
    }
  } catch (e) {
    // A malformed event must not wedge the queue: log it and move on.
    logInfo(`could not apply ${topic}:`, e.message);
  }
  message.acknowledge();
});
consumer.on(solace.MessageConsumerEventName.UP, () => logInfo(`bound to queue ${STORE_QUEUE}`));
consumer.on(solace.MessageConsumerEventName.CONNECT_FAILED_ERROR, (e) => {
  logInfo(`could not bind to queue ${STORE_QUEUE}:`, e.infoStr || e);
  process.exit(1);
});
consumer.on(solace.MessageConsumerEventName.DOWN_ERROR, (e) => logInfo("queue consumer down:", e.infoStr || e));
consumer.connect();

session.on(solace.SessionEventCode.DISCONNECTED, () => logInfo("disconnected"));
session.on(solace.SessionEventCode.RECONNECTING_NOTICE, () => logInfo("reconnecting ..."));
session.on(solace.SessionEventCode.RECONNECTED_NOTICE, () => logInfo("reconnected"));

let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    logInfo(`${sig} - disconnecting`);
    try {
      consumer.disconnect();
      session.disconnect();
    } finally {
      setTimeout(() => process.exit(0), 300);
    }
  });
}
