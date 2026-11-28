// AIOps Service Portal - bootstraps the two persona sessions and the views.
//
// Everything except loading these static files goes over the Solace broker:
//   - the requester and the reviewer each hold their own broker session, under
//     their own client username, so the broker's ACLs (not this UI) decide who
//     may receive SAM's unreviewed drafts;
//   - current state comes from ticket-store via request/reply, live changes via
//     topic subscriptions - including ticketList/cleared, the store's "Clear
//     all" reset, which empties every open view.
import { BrokerSession } from "./broker.js";
import { SUBSCRIPTIONS, ticketListRequestTopic, eventTopic, isTicketListCleared, TICKET_ID_PATTERN } from "../shared/topics.js";
import { applyEvent, clearTickets } from "../shared/ticket-model.js";
import { createRequesterView } from "./requester.js";
import { createReviewerView } from "./reviewer.js";
import { createStreamView } from "./stream.js";
import { esc, elapsed } from "./ui.js";

const cfg = window.PORTAL_CONFIG;

const state = {
  view: "requester",
  requester: { tickets: {}, name: cfg?.requesterName || "Alex Morgan" },
  reviewerName: cfg?.reviewerName || "Himanshu Gupta",
  reviewer: { tickets: {} },
  store: "unknown", // unknown | online | offline
  sessions: {},
};

const ctx = {
  state,
  scheduleRender,
  newTicketId: () => `INC${String(Date.now()).slice(-7)}`,
  publish: (persona, eventKey, category, ticketId, payload) =>
    state.sessions[persona].publishPersistent(eventTopic(eventKey, category, ticketId), payload),
  request: (persona, topic, payload, timeoutMs) => {
    const s = state.sessions[persona];
    return s && s.status === "connected" ? s.request(topic, payload, timeoutMs) : Promise.reject(new Error("not connected"));
  },
};

const views = {
  requester: createRequesterView(ctx),
  reviewer: createReviewerView(ctx),
  stream: createStreamView(ctx),
};

// ---- rendering ---------------------------------------------------------------
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    views.requester.render();
    views.reviewer.render();
    renderChrome();
  });
}

function renderChrome() {
  const pending = Object.values(state.reviewer.tickets).filter((t) => t.status === "pendingReview").length;
  const badge = document.getElementById("review-badge");
  badge.textContent = pending;
  badge.hidden = pending === 0;

  const chip = (label, s, user) =>
    `<span class="chip" title="${esc(user || "")}"><span class="dot dot--${esc(s.status)}"></span>${esc(label)} <code>${esc(s.status)}</code></span>`;
  const sess = state.sessions;
  const storeStatus = { online: "connected", offline: "error", unknown: "connecting" }[state.store];
  document.getElementById("conn").innerHTML = [
    sess.requester ? chip("Requester", sess.requester, sess.requester.cfg.userName) : "",
    sess.reviewer ? chip("Service desk", sess.reviewer, sess.reviewer.cfg.userName) : "",
    `<span class="chip"><span class="dot dot--${storeStatus}"></span>Ticket store <code>${esc(state.store)}</code></span>`,
  ].join("");
}

// Elapsed-time counters tick without a full re-render.
setInterval(() => {
  for (const el of document.querySelectorAll("[data-elapsed-from]")) el.textContent = elapsed(el.dataset.elapsedFrom);
}, 1000);

// ---- tabs ----------------------------------------------------------------------
function showView(view) {
  state.view = view;
  for (const tab of document.querySelectorAll(".tab")) tab.setAttribute("aria-selected", String(tab.dataset.view === view));
  for (const section of document.querySelectorAll(".view")) section.hidden = section.dataset.view !== view;
  try {
    localStorage.setItem("aiops-portal-view", view);
  } catch {
    /* storage unavailable - not important */
  }
}
for (const tab of document.querySelectorAll(".tab")) tab.addEventListener("click", () => showView(tab.dataset.view));
try {
  const saved = localStorage.getItem("aiops-portal-view");
  if (saved && views[saved]) showView(saved);
} catch {
  /* ignore */
}

// ---- persona sessions --------------------------------------------------------
function mergeSnapshot(tickets, list) {
  for (const t of list) {
    const local = tickets[t.ticketId];
    if (!local || (t.updatedAt ?? "") >= (local.updatedAt ?? "")) tickets[t.ticketId] = t;
  }
}

async function startPersona(audience, creds) {
  const session = new BrokerSession(audience, { url: cfg.brokerUrl, vpnName: cfg.vpnName, ...creds });
  state.sessions[audience] = session;
  const tickets = state[audience].tickets;
  session.onStatus(() => scheduleRender());

  // Live events that arrive while the snapshot request is in flight are
  // buffered and replayed on top of it (the reducer is idempotent).
  let synced = false;
  const buffer = [];
  const apply = (m) => {
    if (isTicketListCleared(m.topic)) {
      clearTickets(tickets);
      views[audience].reset();
      scheduleRender();
      return;
    }
    if (applyEvent(tickets, m.topic, m.payload ?? {}, { audience }).changed) scheduleRender();
  };
  session.onMessage((m) => {
    if (audience === "reviewer") views.stream.push(m); // the reviewer sees the whole domain
    if (!synced) buffer.push(m);
    else apply(m);
  });

  await session.connect();
  for (const topic of SUBSCRIPTIONS[audience]) session.subscribe(topic);

  const fetchSnapshot = async () => {
    const snap = await session.request(ticketListRequestTopic(audience), { audience, at: new Date().toISOString() });
    mergeSnapshot(tickets, snap?.tickets ?? []);
    state.store = "online";
  };
  try {
    await fetchSnapshot();
  } catch (e) {
    console.warn(`[${audience}] ticket-store snapshot unavailable:`, e.message);
    state.store = "offline";
    // Keep trying in the background; live events still flow meanwhile.
    const retry = setInterval(async () => {
      try {
        await fetchSnapshot();
        clearInterval(retry);
        scheduleRender();
      } catch {
        /* still offline */
      }
    }, 10000);
  }
  synced = true;
  buffer.splice(0).forEach(apply);
  scheduleRender();
}

// Deep links such as http://localhost:47180/#INC0012345 (handy for sharing a
// ticket) open that ticket.
function openFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!TICKET_ID_PATTERN.test(id)) return;
  showView("requester");
  views.requester.select(id);
  views.reviewer.select(id);
}
window.addEventListener("hashchange", openFromHash);

if (!cfg?.brokerUrl) {
  document.querySelector(".app-main").innerHTML =
    `<div class="welcome"><h2>Missing configuration</h2><p>config.js did not load. Start the portal with <code>docker compose up</code> in <code>ticket-portal/</code>.</p></div>`;
} else {
  scheduleRender();
  Promise.all([
    startPersona("requester", cfg.requester).catch((e) => console.error("requester session failed:", e)),
    startPersona("reviewer", cfg.reviewer).catch((e) => console.error("reviewer session failed:", e)),
  ]).then(() => {
    openFromHash();
    scheduleRender();
  });
}
