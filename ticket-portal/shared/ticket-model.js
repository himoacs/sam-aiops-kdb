// Event -> ticket state. Shared by ticket-store (system of record) and the
// browser views so all three agree on what an event means.
//
// A ticket's lifecycle:
//   investigating -> pendingReview -> resolved
//                       |  \-> (revision requested) -> investigating
//                       \-> rejected (handed to the service desk)
//   investigating -> failed  (SAM could not produce a draft)
//
// Every reducer step is idempotent: the store may redeliver after a restart,
// and the browsers merge a snapshot with live events that can overlap it.
import { parseEventTopic } from "./topics.js";

export const STATUS = {
  investigating: { label: "SAM investigating", requesterLabel: "Being investigated" },
  pendingReview: { label: "Draft pending review", requesterLabel: "Awaiting review" },
  resolved: { label: "Resolved", requesterLabel: "Resolved" },
  rejected: { label: "Draft rejected — manual follow-up", requesterLabel: "With the service desk" },
  failed: { label: "SAM could not process", requesterLabel: "With the service desk" },
};

// SAM's event_mesh entrypoint publishes the full A2A task object
// (successOutput.responseType: full). The reply text is in the final status
// message's text parts; the task's state says whether it actually succeeded -
// successOutput fires even for a failed task.
export function extractSamReply(payload) {
  const status = payload?.status ?? payload?.result?.status ?? {};
  const parts = status?.message?.parts ?? payload?.artifacts?.flatMap((a) => a.parts ?? []) ?? [];
  const text = parts
    .map((p) => p?.text ?? (p?.kind === "text" ? p.text : null) ?? (p?.data ? JSON.stringify(p.data, null, 2) : null))
    .filter(Boolean)
    .join("\n\n")
    .trim();
  const state = status?.state ?? "unknown";
  return {
    text,
    state,
    ok: state === "completed" && text.length > 0,
    taskId: payload?.id ?? payload?.taskId ?? null,
    contextId: payload?.contextId ?? null,
  };
}

function errorText(payload) {
  if (!payload) return "Unknown error";
  if (typeof payload === "string") return payload;
  return (
    payload.error?.message ??
    payload.message ??
    payload.status?.message?.parts?.map((p) => p.text).filter(Boolean).join(" ") ??
    JSON.stringify(payload).slice(0, 500)
  );
}

function newTicket(p, at) {
  return {
    ticketId: p.ticketId,
    category: p.category,
    priority: p.priority ?? "p3",
    summary: p.summary ?? "",
    description: p.description ?? "",
    broker: p.broker ?? "",
    requester: p.requester ?? "",
    createdAt: p.createdAt ?? at,
    updatedAt: at,
    status: "investigating",
    revision: 0,
    drafts: [], // reviewer-only
    reply: null, // the approved, published reply
    lastError: null, // reviewer-only
    activity: [],
  };
}

function log(ticket, entry) {
  ticket.activity.push(entry);
  ticket.updatedAt = entry.at;
}

// When an event happened. Portal events carry their own `at`/`createdAt`;
// SAM's task object carries a status timestamp. Using the event's own time
// (not the receive time) keeps the store and every browser in agreement.
// Normalized to one ISO format, because SAM stamps "…+00:00" with microseconds
// while the portal stamps "…Z" with milliseconds, and the two are compared as strings.
function eventTime(eventKey, payload, fallback) {
  const raw = eventKey === "ticketCreated" ? payload?.createdAt : (payload?.at ?? payload?.status?.timestamp);
  const ms = Date.parse(raw ?? "");
  return Number.isNaN(ms) ? fallback : new Date(ms).toISOString();
}

// Apply one event. `topic` is the broker topic, `payload` the decoded JSON.
// `audience` is "reviewer" for the full-fidelity views (store, service desk)
// and "requester" for the sanitized one. Returns { ticket, changed }.
export function applyEvent(tickets, topic, payload, { audience = "reviewer", now = new Date().toISOString() } = {}) {
  const ev = parseEventTopic(topic);
  if (!ev) return { ticket: null, changed: false };
  const { eventKey, ticketId, category } = ev;
  const at = eventTime(eventKey, payload, now);
  let t = tickets[ticketId];

  if (eventKey === "ticketCreated") {
    if (t) return { ticket: t, changed: false };
    t = tickets[ticketId] = newTicket({ ...payload, ticketId, category }, at);
    log(t, { at, kind: "created", actor: t.requester || "Requester", topic, note: "Ticket raised" });
    log(t, { at, kind: "routed", actor: "Event mesh", topic, note: "Routed to SAM AIOps for investigation" });
    return { ticket: t, changed: true };
  }

  if (eventKey === "ticketUpdated") {
    // The store's sanitized view of a ticket. Authoritative for the requester,
    // who cannot see the underlying reply events; ignored by full-fidelity
    // views that already derive richer state from those events.
    if (t && audience === "reviewer") return { ticket: t, changed: false };
    if (t && payload.updatedAt && payload.updatedAt < t.updatedAt) return { ticket: t, changed: false };
    tickets[ticketId] = { ...(t ?? {}), ...payload, ticketId, category, drafts: [], lastError: null };
    return { ticket: tickets[ticketId], changed: true };
  }

  if (!t) return { ticket: null, changed: false }; // reply event for an unknown ticket

  switch (eventKey) {
    case "replyDrafted": {
      const r = extractSamReply(payload);
      if (r.taskId && t.drafts.some((d) => d.taskId === r.taskId)) return { ticket: t, changed: false };
      if (!r.ok) {
        t.status = "failed";
        t.lastError = r.text || `SAM task ended in state "${r.state}"`;
        log(t, { at, kind: "failed", actor: "SAM AIOps", topic, note: "SAM could not complete the investigation" });
        return { ticket: t, changed: true };
      }
      t.drafts.push({ revision: t.revision, text: r.text, at, taskId: r.taskId });
      t.status = "pendingReview";
      t.lastError = null;
      log(t, { at, kind: "drafted", actor: "SAM AIOps", topic, note: `Draft reply ready for review (revision ${t.revision})` });
      return { ticket: t, changed: true };
    }
    case "replyFailed": {
      if (t.status === "failed" && t.lastError) return { ticket: t, changed: false };
      t.status = "failed";
      t.lastError = errorText(payload);
      log(t, { at, kind: "failed", actor: "SAM AIOps", topic, note: "SAM could not complete the investigation" });
      return { ticket: t, changed: true };
    }
    case "replyRevisionRequested": {
      if ((payload.revision ?? 0) <= t.revision) return { ticket: t, changed: false };
      t.revision = payload.revision;
      t.status = "investigating";
      const d = t.drafts.at(-1);
      if (d) d.feedback = { reviewer: payload.reviewer, text: payload.feedback, at };
      log(t, { at, kind: "revisionRequested", actor: payload.reviewer || "Reviewer", topic, note: "Reviewer asked SAM to revise the draft" });
      return { ticket: t, changed: true };
    }
    case "replyApproved": {
      if (t.reply) return { ticket: t, changed: false };
      t.reply = {
        text: payload.text,
        approvedBy: payload.reviewer,
        approvedAt: at,
        edited: Boolean(payload.edited),
        revision: payload.revision ?? t.revision,
      };
      t.status = "resolved";
      log(t, {
        at,
        kind: "approved",
        actor: payload.reviewer || "Reviewer",
        topic,
        note: payload.edited ? "Reply approved with edits and published" : "Reply approved and published",
      });
      return { ticket: t, changed: true };
    }
    case "replyRejected": {
      if (t.status === "rejected") return { ticket: t, changed: false };
      t.status = "rejected";
      log(t, { at, kind: "rejected", actor: payload.reviewer || "Reviewer", topic, note: "Draft rejected — service desk will follow up" });
      return { ticket: t, changed: true };
    }
    default:
      return { ticket: t, changed: false };
  }
}

// What a requester is allowed to see: no drafts, no reviewer feedback, no
// internal error details, and activity notes that do not leak draft content.
export function requesterView(t) {
  const hidden = new Set(["revisionRequested"]);
  return {
    ticketId: t.ticketId,
    category: t.category,
    priority: t.priority,
    summary: t.summary,
    description: t.description,
    broker: t.broker,
    requester: t.requester,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    status: t.status,
    revision: t.revision,
    drafts: [],
    reply: t.reply,
    lastError: null,
    activity: t.activity
      .filter((a) => !hidden.has(a.kind))
      .map((a) => (a.kind === "drafted" ? { ...a, note: "Response prepared — awaiting service-desk review" } : a)),
  };
}

// "Clear all" demo reset. Empties the map in place - the store's map and the
// views' maps are held by reference - and returns how many tickets it removed.
// Replies SAM drafts later for a cleared ticket are ignored by applyEvent()
// (unknown ticket), so nothing comes back.
export function clearTickets(tickets) {
  const ids = Object.keys(tickets);
  for (const id of ids) delete tickets[id];
  return ids.length;
}

export function snapshot(tickets, audience) {
  const list = Object.values(tickets).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return audience === "reviewer" ? list : list.map(requesterView);
}
