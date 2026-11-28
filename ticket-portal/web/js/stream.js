// Event stream: a live tap of aiops/ticketing/> (through the reviewer
// session) plus a flow diagram that lights up the hop each event represents.
import { parseEventTopic } from "../shared/topics.js";
import { esc, clock } from "./ui.js";

const NODES = [
  { id: "requester", title: "Requester portal", sub: "browser · requester ACL" },
  { id: "broker", title: "Solace broker", sub: "aiops/ticketing/>", cls: "flow__node--broker" },
  { id: "sam", title: "SAM AIOps", sub: "entrypoints → orchestrator" },
  { id: "store", title: "Ticket store", sub: "durable queue · request/reply" },
  { id: "desk", title: "Service desk", sub: "browser · reviewer ACL" },
];

// Which nodes an event touches: publisher -> broker -> consumers.
const HOPS = {
  ticketCreated: ["requester", "broker", "sam", "store"],
  replyDrafted: ["sam", "broker", "store", "desk"],
  replyFailed: ["sam", "broker", "store", "desk"],
  replyRevisionRequested: ["desk", "broker", "sam", "store"],
  replyApproved: ["desk", "broker", "store", "requester"],
  replyRejected: ["desk", "broker", "store"],
  ticketUpdated: ["store", "broker", "requester", "desk"],
  snapshot: ["broker", "store"],
  clearRequest: ["requester", "broker", "store"],
  cleared: ["store", "broker", "requester", "desk"],
};

const LABELS = {
  ticketCreated: "Ticket raised",
  ticketUpdated: "Status published",
  replyDrafted: "SAM draft",
  replyFailed: "SAM failed",
  replyRevisionRequested: "Revision requested",
  replyApproved: "Reply approved",
  replyRejected: "Draft rejected",
  snapshot: "Snapshot request",
  clearRequest: "Clear requested",
  cleared: "Tickets cleared",
};

// Request/reply and list-level topics (not per-ticket events).
const LIST_KEYS = [
  ["/ticketList/requested/", "snapshot"],
  ["/ticketList/clearRequested/", "clearRequest"],
  ["/ticketList/cleared/", "cleared"],
];

const MAX_EVENTS = 300;

export function createStreamView() {
  const flowEl = document.getElementById("flow");
  const listEl = document.getElementById("stream-list");
  const countEl = document.getElementById("stream-count");
  let count = 0;
  const timers = new Map();

  flowEl.innerHTML = NODES.map(
    (n) => `<div class="flow__node ${n.cls ?? ""}" data-node="${n.id}"><b>${esc(n.title)}</b><span>${esc(n.sub)}</span></div>`,
  ).join("");
  listEl.innerHTML = `<li class="empty">Waiting for events…</li>`;

  function clearList() {
    listEl.innerHTML = `<li class="empty">Waiting for events…</li>`;
    count = 0;
    countEl.textContent = "0 events";
  }
  document.getElementById("stream-clear").addEventListener("click", clearList);

  function pulse(nodes) {
    for (const id of nodes) {
      const el = flowEl.querySelector(`[data-node="${id}"]`);
      if (!el) continue;
      el.classList.add("is-active");
      clearTimeout(timers.get(id));
      timers.set(
        id,
        setTimeout(() => el.classList.remove("is-active"), 1400),
      );
    }
  }

  function push(m) {
    const ev = parseEventTopic(m.topic);
    const key = ev?.eventKey ?? LIST_KEYS.find(([part]) => m.topic.includes(part))?.[1] ?? "other";
    pulse(HOPS[key] ?? ["broker"]);
    if (key === "cleared") clearList(); // "Clear all" is a clean start - the reset event stays as the first entry

    listEl.querySelector(".empty")?.remove();
    const pretty = m.payload ? JSON.stringify(m.payload, null, 2) : m.text;
    const li = document.createElement("li");
    li.className = `ev ev--${key}`;
    li.innerHTML = `<details><summary>
        <span class="ev__time">${esc(clock(m.receivedAt.toISOString()))}</span>
        <span class="ev__kind">${esc(LABELS[key] ?? "Event")}</span>
        <span class="ev__topic">${esc(m.topic)}</span>
        <span class="ev__meta">${(m.text.length / 1024).toFixed(1)} KB</span>
      </summary><pre>${esc(pretty.length > 20000 ? `${pretty.slice(0, 20000)}\n… (truncated)` : pretty)}</pre></details>`;
    listEl.prepend(li);
    while (listEl.children.length > MAX_EVENTS) listEl.lastElementChild.remove();
    count += 1;
    countEl.textContent = `${count} event${count === 1 ? "" : "s"}`;
  }

  return { push };
}
