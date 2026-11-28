// Service desk: the human in the loop. Sees every event in the domain,
// including SAM's drafts, and decides what the requester gets to see.
//
// Each decision is an event on the broker:
//   approve / edit & approve -> aiops/ticketing/reply/approved/v1/{category}/{ticketId}
//   request changes / retry  -> aiops/ticketing/reply/revisionRequested/v1/...  (SAM redrafts)
//   reject                   -> aiops/ticketing/reply/rejected/v1/...
import { esc, markdown, statusPill, prioTag, timeAgo, timeline, CATEGORY_LABEL, investigationStart, elapsed, clock } from "./ui.js";

const GROUPS = [
  { title: "Needs review", statuses: ["pendingReview"] },
  { title: "SAM investigating", statuses: ["investigating"] },
  { title: "Needs follow-up", statuses: ["failed", "rejected"] },
  { title: "Resolved", statuses: ["resolved"] },
];

const ICON_EYE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>`;

export function createReviewerView(ctx) {
  const { state } = ctx;
  const listEl = document.getElementById("reviewer-list");
  const detailEl = document.getElementById("reviewer-detail");
  const nameEl = document.getElementById("reviewer-name");
  let selected = null;
  let lastDetailKey = "";
  // { ticketId, mode: "edit" | "feedback", text }
  let editing = null;
  let busy = false;
  let error = "";

  try {
    nameEl.value = localStorage.getItem("aiops-portal-reviewer") || ctx.state.reviewerName || "Himanshu Gupta";
  } catch {
    nameEl.value = ctx.state.reviewerName || "Himanshu Gupta";
  }
  nameEl.addEventListener("change", () => {
    try {
      localStorage.setItem("aiops-portal-reviewer", nameEl.value.trim());
    } catch {
      /* ignore */
    }
  });
  const reviewer = () => nameEl.value.trim() || "Service desk";

  listEl.addEventListener("click", (e) => {
    const id = e.target.closest("[data-ticket]")?.dataset.ticket;
    if (!id) return;
    selected = id;
    editing = null;
    error = "";
    render(true);
  });

  detailEl.addEventListener("input", (e) => {
    if (e.target.matches("[data-edit-text]") && editing) editing.text = e.target.value;
  });

  detailEl.addEventListener("click", async (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (!action || busy) return;
    const t = state.reviewer.tickets[selected];
    if (!t) return;
    const draft = t.drafts.at(-1);
    const at = new Date().toISOString();

    const run = async (fn) => {
      busy = true;
      error = "";
      render(true);
      try {
        await fn();
        editing = null;
      } catch (err) {
        error = `The broker did not accept the event: ${err.message}`;
      } finally {
        busy = false;
        render(true);
      }
    };

    switch (action) {
      case "edit":
        editing = { ticketId: t.ticketId, mode: "edit", text: draft?.text ?? "" };
        return render(true);
      case "feedback":
        editing = { ticketId: t.ticketId, mode: "feedback", text: "" };
        return render(true);
      case "cancel":
        editing = null;
        return render(true);
      case "approve": {
        const text = editing?.mode === "edit" ? editing.text.trim() : draft?.text;
        if (!text) return;
        const edited = editing?.mode === "edit" && text !== draft.text.trim();
        return run(() =>
          ctx.publish("reviewer", "replyApproved", t.category, t.ticketId, {
            ticketId: t.ticketId,
            text,
            reviewer: reviewer(),
            edited,
            revision: t.revision,
            // Context for downstream consumers (e.g. a future notifier) so they
            // need no lookup of their own.
            summary: t.summary,
            requester: t.requester,
            priority: t.priority,
            at,
          }),
        );
      }
      case "send-feedback":
      case "retry": {
        const feedback =
          action === "retry"
            ? "The previous attempt did not complete. Please investigate the ticket again."
            : (editing?.text ?? "").trim();
        if (!feedback) {
          error = "Tell SAM what to change.";
          return render(true);
        }
        return run(() =>
          ctx.publish("reviewer", "replyRevisionRequested", t.category, t.ticketId, {
            ticketId: t.ticketId,
            category: t.category,
            priority: t.priority,
            summary: t.summary,
            description: t.description,
            broker: t.broker,
            requester: t.requester,
            revision: t.revision + 1,
            reviewer: reviewer(),
            feedback,
            previousDraft: draft?.text ?? "(no previous draft - the earlier attempt failed)",
            at,
          }),
        );
      }
      case "reject":
        if (!confirm(`Reject SAM's draft for ${t.ticketId}? The requester will be told the service desk is following up.`)) return;
        return run(() =>
          ctx.publish("reviewer", "replyRejected", t.category, t.ticketId, { ticketId: t.ticketId, reviewer: reviewer(), at }),
        );
    }
  });

  function renderList(tickets) {
    if (!tickets.length) {
      listEl.innerHTML = `<div class="empty">The queue is empty. Raise a ticket from the requester portal.</div>`;
      return;
    }
    listEl.innerHTML = GROUPS.map((g) => {
      const items = tickets.filter((t) => g.statuses.includes(t.status));
      if (!items.length) return "";
      return `<div class="list-group">${esc(g.title)} · ${items.length}</div><ul class="ticket-list">${items
        .map(
          (t) => `<li><button class="ticket-item" data-ticket="${esc(t.ticketId)}" aria-current="${t.ticketId === selected}">
            <div class="ticket-item__top"><span class="ticket-item__id">${esc(t.ticketId)}</span>${statusPill(t.status)}</div>
            <div class="ticket-item__summary">${esc(t.summary)}</div>
            <div class="ticket-item__meta">${prioTag(t.priority)}<span>${esc(t.requester)}</span><span>· ${esc(timeAgo(t.updatedAt))}</span></div>
          </button></li>`,
        )
        .join("")}</ul>`;
    }).join("");
  }

  function draftSection(t) {
    const draft = t.drafts.at(-1);
    if (t.status === "investigating") {
      const start = investigationStart(t);
      return `<div class="card status-card">
        <div class="status-card__icon"><span class="spinner"></span></div>
        <div><h3>SAM is drafting${t.revision ? ` revision ${t.revision}` : " a reply"}</h3>
        <p>The orchestrator is delegating to its specialist agents. The draft arrives on <code>aiops/ticketing/reply/drafted/v1/${esc(t.category)}/${esc(t.ticketId)}</code>.</p></div>
        <span class="elapsed" data-elapsed-from="${esc(start)}">${esc(elapsed(start))}</span>
      </div>`;
    }
    if (t.status === "failed") {
      return `<div class="notice"><b>SAM could not complete this investigation.</b><br/><span class="mono">${esc(t.lastError ?? "")}</span>
        <div class="draft-card__actions" style="padding:12px 0 0;border:0;background:none">
          <button class="btn btn--primary" data-action="retry" ${busy ? "disabled" : ""}>Ask SAM to retry</button>
        </div></div>`;
    }
    if (t.status === "resolved" && t.reply) {
      return `<div class="card reply-card">
        <div class="reply-card__by"><span class="avatar avatar--human">✓</span>
        <div>Published to the requester · ${t.reply.edited ? "edited and approved" : "approved"} by <b>${esc(t.reply.approvedBy)}</b> at ${esc(clock(t.reply.approvedAt))}</div></div>
        <div class="md">${markdown(t.reply.text)}</div></div>`;
    }
    if (t.status === "rejected") {
      return `<div class="notice">Draft rejected — this ticket is being followed up manually. The requester sees “With the service desk”.</div>`;
    }
    if (t.status !== "pendingReview" || !draft) return "";

    const isEdit = editing?.ticketId === t.ticketId && editing.mode === "edit";
    const isFeedback = editing?.ticketId === t.ticketId && editing.mode === "feedback";
    const dis = busy ? "disabled" : "";
    return `<div class="card draft-card">
      <div class="draft-card__banner">${ICON_EYE} SAM draft — not visible to the requester
        <span class="mono">revision ${esc(draft.revision)} · ${esc(clock(draft.at))}</span></div>
      <div class="draft-card__body">${
        isEdit
          ? `<textarea class="textarea" data-edit-text rows="18">${esc(editing.text)}</textarea>`
          : `<div class="md">${markdown(draft.text)}</div>`
      }</div>
      ${
        isFeedback
          ? `<div class="feedback-box">
              <label class="field"><span>What should SAM change?</span>
              <textarea class="textarea" data-edit-text rows="4" placeholder="e.g. Keep it shorter and add the exact CLI command to check redundancy status.">${esc(editing.text)}</textarea></label>
              <div class="feedback-box__actions">
                <button class="btn btn--ghost" data-action="cancel" ${dis}>Cancel</button>
                <button class="btn btn--warn" data-action="send-feedback" ${dis}>Send back to SAM</button>
              </div></div>`
          : `<div class="draft-card__actions">
              <button class="btn btn--primary" data-action="approve" ${dis}>${isEdit ? "Approve edited reply" : "Approve & publish"}</button>
              ${isEdit ? `<button class="btn btn--ghost" data-action="cancel" ${dis}>Discard edits</button>` : `<button class="btn btn--secondary" data-action="edit" ${dis}>Edit</button>`}
              <span class="spacer"></span>
              <button class="btn btn--warn" data-action="feedback" ${dis}>Request changes</button>
              <button class="btn btn--ghost" data-action="reject" ${dis}>Reject</button>
            </div>`
      }
    </div>`;
  }

  function history(t) {
    const earlier = t.status === "pendingReview" ? t.drafts.slice(0, -1) : t.drafts;
    if (!earlier.length) return "";
    return `<details class="card history"><summary>Earlier drafts (${earlier.length})</summary>${earlier
      .map(
        (d) => `<div class="md">${markdown(d.text)}</div>${
          d.feedback ? `<div class="fb"><b>${esc(d.feedback.reviewer)}</b> asked for changes: ${esc(d.feedback.text)}</div>` : ""
        }`,
      )
      .join("")}</details>`;
  }

  function renderDetail(t) {
    if (!t) {
      detailEl.innerHTML = `<div class="welcome"><span class="overline">Human in the loop</span><h2>Nothing reaches a requester unreviewed</h2>
        <p>SAM's drafts land here as internal work notes. Approve, edit, send back with feedback, or reject. The requester's broker session can't even subscribe to draft topics; the broker's ACLs enforce that, not this UI.</p></div>`;
      return;
    }
    detailEl.innerHTML = `<div class="detail">
      <div class="detail__head">
        <span class="overline">${esc(t.ticketId)} · ${esc(CATEGORY_LABEL[t.category] ?? t.category)}</span>
        <div class="detail__title"><h1>${esc(t.summary)}</h1>${statusPill(t.status)}</div>
        <div class="detail__meta">
          <span>Priority ${prioTag(t.priority)}</span>
          <span>Raised by <b>${esc(t.requester)}</b> ${esc(timeAgo(t.createdAt))}</span>
          ${t.broker ? `<span>Broker <b>${esc(t.broker)}</b></span>` : ""}
        </div>
      </div>
      ${error ? `<div class="notice">${esc(error)}</div>` : ""}
      ${draftSection(t)}
      <div class="card"><div class="section-title"><h2>Description</h2></div><div class="detail__desc">${esc(t.description)}</div></div>
      ${history(t)}
      <div class="card"><div class="section-title"><h2>Activity</h2></div>${timeline(t.activity)}</div>
    </div>`;
  }

  function render(force = false) {
    const tickets = Object.values(state.reviewer.tickets).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (!selected && tickets.length) selected = tickets.find((t) => t.status === "pendingReview")?.ticketId ?? null;
    renderList(tickets);
    const t = selected ? state.reviewer.tickets[selected] : null;
    // Don't clobber a reviewer mid-edit just because another event arrived;
    // re-render the detail only when this ticket actually changed.
    const key = `${selected}|${t?.updatedAt}|${t?.status}|${t?.drafts.length}`;
    if (force || key !== lastDetailKey) {
      lastDetailKey = key;
      if (editing && t && editing.ticketId === t.ticketId && t.status !== "pendingReview") editing = null;
      renderDetail(t);
      const ta = detailEl.querySelector("[data-edit-text]");
      if (ta && force && editing) ta.focus();
    }
  }

  function select(id) {
    selected = id;
    editing = null;
    render(true);
  }

  // After "Clear all": drop the selection (and any edit in progress) so the
  // next ticket that needs review is picked up again.
  function reset() {
    selected = null;
    editing = null;
    render(true);
  }

  return { render: () => render(false), select, reset };
}
