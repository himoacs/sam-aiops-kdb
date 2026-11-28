// Small rendering helpers shared by the views.
import { STATUS } from "../shared/ticket-model.js";

export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// SAM replies are markdown; render, then sanitize before it touches the DOM.
export function markdown(text) {
  const html = window.marked.parse(String(text ?? ""), { gfm: true, breaks: false });
  return window.DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

export const CATEGORY_LABEL = {
  incident: "Incident",
  healthCheck: "Health check",
  question: "Question",
  configChange: "Config change",
};

export function statusPill(status, audience = "reviewer") {
  const s = STATUS[status] ?? { label: status, requesterLabel: status };
  return `<span class="pill pill--${esc(status)}">${esc(audience === "requester" ? s.requesterLabel : s.label)}</span>`;
}

export const prioTag = (p) => `<span class="prio prio--${esc(p)}">${esc(String(p).toUpperCase())}</span>`;

export function timeAgo(iso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function elapsed(fromIso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(fromIso).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function initials(name) {
  return (
    String(name || "?")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join("") || "?"
  );
}

// When the current SAM investigation started: the ticket's creation, or the
// latest revision request.
export function investigationStart(t) {
  const last = [...t.activity].reverse().find((a) => a.kind === "revisionRequested" || a.kind === "created");
  return last?.at ?? t.createdAt;
}

export function timeline(activity, { showTopics = true } = {}) {
  if (!activity?.length) return "";
  return `<ol class="timeline">${activity
    .map(
      (a) => `<li class="k-${esc(a.kind)}"><b>${esc(a.actor)}</b> — ${esc(a.note)}<span class="timeline__when">${esc(clock(a.at))}</span>${
        showTopics && a.topic ? `<span class="timeline__topic">${esc(a.topic)}</span>` : ""
      }</li>`,
    )
    .join("")}</ol>`;
}
