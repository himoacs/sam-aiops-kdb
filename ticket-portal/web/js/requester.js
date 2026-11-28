// Requester portal: raise tickets, follow their status, read approved replies.
// This persona's broker session cannot receive SAM's drafts at all (ACL), so
// everything here is built from ticket/* events and approved replies.
import { CATEGORIES, PRIORITIES, promptLibraryRequestTopic, ticketListClearRequestTopic } from "../shared/topics.js";
import { esc, markdown, statusPill, prioTag, timeAgo, timeline, CATEGORY_LABEL, investigationStart, elapsed } from "./ui.js";

// Quick Fill comes from SAM's prompt library (configs/prompts/, imported into
// SAM), fetched by ticket-store over the broker each time the form opens.
// These built-in samples are only the fallback when SAM is unreachable. Each is
// scoped to a single topic or group (or none) so a demo run stays fast and cheap.
const FALLBACK_SAMPLES = [
  {
    label: "Tick estate health",
    category: "healthCheck",
    priority: "p4",
    broker: "kdb-estate",
    summary: "Is the tick estate healthy right now?",
    description:
      "Give me a health check of the tick estate: are the tickerplant, RDB, HDB, gateway and feed handler all up, is the RDB still subscribed to the tickerplant, and is any alert firing?",
  },
  {
    label: "Is the RDB current?",
    category: "question",
    priority: "p3",
    broker: "rdb",
    summary: "Is the trade table on the RDB receiving fresh ticks?",
    description:
      "For the trade and quote tables on the RDB show the row count and the age of the newest row, and say whether the feed handler is publishing.",
  },
  {
    label: "Tickerplant subscribers",
    category: "question",
    priority: "p3",
    broker: "tp",
    summary: "Is any tickerplant subscriber falling behind?",
    description:
      "Who is subscribed to the tickerplant (.u.w) and is any subscriber's output queue growing? Show queued bytes per handle and per table.",
  },
];

const ICON_REVIEW = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;

export function createRequesterView(ctx) {
  const { state } = ctx;
  const listEl = document.getElementById("requester-list");
  const detailEl = document.getElementById("requester-detail");
  const form = document.getElementById("ticket-form");
  const formError = document.getElementById("form-error");
  let selected = null;
  let lastDetailKey = "";

  const openForm = () => {
    selected = null;
    form.hidden = false;
    formError.textContent = "";
    form.elements.summary.focus();
    loadPromptLibrary();
    render();
  };
  const closeForm = () => {
    form.hidden = true;
    form.reset();
    render();
  };

  document.getElementById("new-ticket-btn").addEventListener("click", openForm);
  document.getElementById("cancel-ticket-btn").addEventListener("click", closeForm);

  const chipsEl = document.getElementById("sample-chips");
  const chipsLabel = document.getElementById("sample-label");
  let samples = FALLBACK_SAMPLES;

  function renderChips(fromSam) {
    chipsLabel.textContent = fromSam ? "Quick fill from SAM prompts:" : "Quick fill:";
    chipsEl.innerHTML = samples
      .map((s, i) => {
        const tip = `${s.command ? `/${s.command} - ` : ""}${s.description.slice(0, 240)}`;
        return `<button type="button" class="sample-chip" data-sample="${i}" title="${esc(tip)}">${esc(s.label)}</button>`;
      })
      .join("");
  }

  // Ask ticket-store (request/reply over the broker) for SAM's prompt library.
  async function loadPromptLibrary() {
    try {
      const r = await ctx.request("requester", promptLibraryRequestTopic("requester"), { at: new Date().toISOString() }, 6000);
      if (r?.ok && r.prompts?.length) {
        samples = r.prompts;
        renderChips(true);
        return;
      }
    } catch {
      /* fall back to the built-in samples */
    }
    samples = FALLBACK_SAMPLES;
    renderChips(false);
  }
  renderChips(false);

  // "Clear all" - a demo reset. ticket-store empties itself and publishes
  // ticketList/cleared, which is what actually resets this and every other
  // open view (app.js); the reply only confirms the store did it.
  const clearBtn = document.getElementById("clear-tickets-btn");
  const clearDialog = document.getElementById("clear-dialog");
  const clearConfirm = document.getElementById("clear-confirm-btn");
  const clearError = document.getElementById("clear-dialog-error");

  clearBtn.addEventListener("click", () => {
    const n = Object.keys(state.requester.tickets).length;
    document.getElementById("clear-dialog-text").textContent =
      `This removes ${n === 1 ? "the only ticket" : `all ${n} tickets`} from the ticket store and from every open portal view. It can't be undone.`;
    clearError.textContent = "";
    clearDialog.showModal();
  });

  clearConfirm.addEventListener("click", async () => {
    clearConfirm.disabled = true;
    clearConfirm.textContent = "Clearing…";
    try {
      const r = await ctx.request(
        "requester",
        ticketListClearRequestTopic("requester"),
        { by: state.requester.name, at: new Date().toISOString() },
        6000,
      );
      if (!r?.ok) throw new Error(r?.error || "no confirmation");
      clearDialog.close();
    } catch (err) {
      clearError.textContent = `The ticket store did not clear the tickets: ${err.message}`;
    } finally {
      clearConfirm.disabled = false;
      clearConfirm.textContent = "Clear all tickets";
    }
  });

  chipsEl.addEventListener("click", (e) => {
    const s = samples[e.target.closest("[data-sample]")?.dataset.sample];
    if (!s) return;
    for (const k of ["summary", "category", "priority", "broker", "description"]) form.elements[k].value = s[k] ?? "";
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    const summary = f.summary.trim();
    const description = f.description.trim();
    if (!summary || !description) {
      formError.textContent = "Please add a summary and a description.";
      return;
    }
    if (!CATEGORIES.includes(f.category) || !PRIORITIES.includes(f.priority)) return;
    const ticketId = ctx.newTicketId();
    const payload = {
      ticketId,
      category: f.category,
      priority: f.priority,
      summary,
      description,
      broker: f.broker.trim(),
      requester: state.requester.name,
      createdAt: new Date().toISOString(),
    };
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    btn.textContent = "Publishing…";
    try {
      await ctx.publish("requester", "ticketCreated", f.category, ticketId, payload);
      selected = ticketId;
      closeForm();
    } catch (err) {
      formError.textContent = `The broker did not accept the ticket: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Submit ticket";
    }
  });

  listEl.addEventListener("click", (e) => {
    const id = e.target.closest("[data-ticket]")?.dataset.ticket;
    if (!id) return;
    selected = id;
    form.hidden = true;
    render();
  });

  function renderList(tickets) {
    if (!tickets.length) {
      listEl.innerHTML = `<li class="empty">No tickets yet.</li>`;
      return;
    }
    listEl.innerHTML = tickets
      .map(
        (t) => `<li><button class="ticket-item" data-ticket="${esc(t.ticketId)}" aria-current="${t.ticketId === selected}">
          <div class="ticket-item__top"><span class="ticket-item__id">${esc(t.ticketId)}</span>${statusPill(t.status, "requester")}</div>
          <div class="ticket-item__summary">${esc(t.summary)}</div>
          <div class="ticket-item__meta">${prioTag(t.priority)}<span>${esc(CATEGORY_LABEL[t.category] ?? t.category)}</span><span>· ${esc(timeAgo(t.createdAt))}</span></div>
        </button></li>`,
      )
      .join("");
  }

  function statusCard(t) {
    if (t.status === "resolved") return "";
    const copy = {
      investigating: [
        "SAM AIOps is investigating",
        "Your ticket was published to the event mesh and picked up by the SAM AIOps agents. Their response will appear here once the service desk has reviewed it.",
      ],
      pendingReview: [
        "A response is ready — awaiting service-desk review",
        "SAM AIOps has prepared a response. A service-desk engineer reviews every AI-drafted reply before it is published to you.",
      ],
      rejected: ["The service desk will follow up", "An engineer is handling this ticket personally and will be in touch."],
      failed: ["The service desk will follow up", "The automated investigation could not complete, so an engineer will pick this up."],
    }[t.status] ?? ["", ""];
    const busy = t.status === "investigating";
    return `<div class="card status-card status-card--${esc(t.status)}">
      <div class="status-card__icon">${busy ? '<span class="spinner"></span>' : ICON_REVIEW}</div>
      <div><h3>${esc(copy[0])}</h3><p>${esc(copy[1])}</p></div>
      ${busy ? `<span class="elapsed" data-elapsed-from="${esc(investigationStart(t))}">${esc(elapsed(investigationStart(t)))}</span>` : ""}
    </div>`;
  }

  function replyCard(t) {
    if (!t.reply) return "";
    return `<div class="card reply-card">
      <div class="reply-card__by">
        <span class="avatar">AI</span>
        <div><b>Service Desk</b> · prepared by SAM AIOps, reviewed and ${t.reply.edited ? "edited" : "approved"} by <b>${esc(t.reply.approvedBy)}</b><br/>${esc(timeAgo(t.reply.approvedAt))}</div>
      </div>
      <div class="md">${markdown(t.reply.text)}</div>
    </div>`;
  }

  function renderDetail(t) {
    if (!form.hidden) {
      detailEl.innerHTML = "";
      return;
    }
    if (!t) {
      detailEl.innerHTML = `<div class="welcome">
        <span class="overline">Event-driven service desk</span>
        <h2>Raise a ticket and watch it flow</h2>
        <p>Every ticket is an event on the Solace broker. SAM AIOps investigates it, a service-desk engineer approves the answer, and it lands back here — live.</p>
        <ol><li>Raise a ticket (try a quick-fill sample)</li><li>Switch to <b>Service desk</b> to review SAM's draft</li><li>Open <b>Event stream</b> to see every hop on the broker</li></ol>
      </div>`;
      return;
    }
    detailEl.innerHTML = `<div class="detail">
      <div class="detail__head">
        <span class="overline">${esc(t.ticketId)} · ${esc(CATEGORY_LABEL[t.category] ?? t.category)}</span>
        <div class="detail__title"><h1>${esc(t.summary)}</h1>${statusPill(t.status, "requester")}</div>
        <div class="detail__meta">
          <span>Priority ${prioTag(t.priority)}</span>
          <span>Raised by <b>${esc(t.requester)}</b> ${esc(timeAgo(t.createdAt))}</span>
          ${t.broker ? `<span>Affected <b>${esc(t.broker)}</b></span>` : ""}
        </div>
      </div>
      ${statusCard(t)}
      ${replyCard(t)}
      <div class="card"><div class="section-title"><h2>Description</h2></div><div class="detail__desc">${esc(t.description)}</div></div>
      <div class="card"><div class="section-title"><h2>Activity</h2></div>${timeline(t.activity)}</div>
    </div>`;
  }

  function render() {
    const tickets = Object.values(state.requester.tickets).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    clearBtn.disabled = tickets.length === 0;
    renderList(tickets);
    const t = selected ? state.requester.tickets[selected] : null;
    const key = `${form.hidden}|${selected}|${t?.updatedAt}|${t?.status}`;
    if (key !== lastDetailKey) {
      lastDetailKey = key;
      renderDetail(t);
    }
  }

  function select(id) {
    selected = id;
    form.hidden = true;
    render();
  }

  // After "Clear all": the selected ticket is gone. An open form stays open.
  function reset() {
    selected = null;
    render();
  }

  return { render, select, reset };
}
