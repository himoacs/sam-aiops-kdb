// Quick Fill for the requester's "Raise a ticket" form, sourced from SAM's
// prompt library (the same prompts users pick from in SAM's chat UI).
// fetchPromptGroups() talks to the SAM web API; toQuickFill() is pure.
import { CATEGORIES } from "../../shared/topics.js";

// Prompts that ask SAM to raise a Jira ticket make no sense as a portal ticket:
// the portal's entrypoint tells SAM never to touch Jira.
const EXCLUDE = /\bjira\b/i;

const BROKER_STOPWORDS = new Set([
  "you", "the", "is", "by", "in", "that", "this", "and", "has", "to", "for", "with",
  "a", "an", "our", "my", "your", "each", "every", "any", "solace", "event", "same",
]);

function inferCategory(text) {
  if (/health/i.test(text)) return "healthCheck";
  if (/(error|exception|fail|warn|\b5\d\d\b|quota|down|disconnect|not receiving|outage|lag|rebalanc|skew|imbalance|timed out|behind)/i.test(text)) return "incident";
  if (/\b(config|configuration|changed?)\b/i.test(text)) return "configChange";
  return "question";
}

// "broker solaceec2" or "solaceec2 broker", skipping words that aren't names.
function inferBroker(text) {
  for (const re of [/\bbroker\s+([A-Za-z0-9_.-]+)/gi, /([A-Za-z0-9_.-]+)\s+broker\b/gi]) {
    for (const m of text.matchAll(re)) {
      const name = m[1].replace(/[.?!,;:]+$/, "");
      if (name && !BROKER_STOPWORDS.has(name.toLowerCase())) return name;
    }
  }
  const k = text.match(/\b(tickerplant|rdb|hdb|gateway|feed handler)\b/i)?.[1]?.toLowerCase();
  return k ? { tickerplant: "tp", gateway: "gw", "feed handler": "feed" }[k] ?? k : "";
}

function inferPriority(text, category) {
  if (/\b(p1|critical|outage)\b|\bis down\b/i.test(text)) return "p1";
  return category === "incident" ? "p2" : "p3";
}

// A short one-line prompt is itself a good summary, or else its first sentence.
// Long pasted logs are not: use the prompt's name.
function summarize(firstLine, multiLine, name) {
  if (multiLine) return name;
  if (firstLine.length <= 120) return firstLine;
  const sentence = firstLine.match(/^.+?[.?!](?=\s|$)/)?.[0] ?? "";
  return sentence && sentence.length <= 120 ? sentence : name;
}

// One SAM prompt group -> the ticket-form fields; null when it doesn't fit a ticket.
export function promptToQuickFill(group) {
  const p = group?.productionPrompt ?? {};
  const text = String(p.promptText ?? "").trim();
  const name = String(group?.name ?? p.name ?? "").trim();
  if (!text || !name || EXCLUDE.test(text)) return null;
  const firstLine = text.split("\n")[0].trim();
  const multiLine = text.includes("\n");
  const category = inferCategory(`${name}\n${text}`);
  return {
    label: name,
    command: group.command ?? p.command ?? "",
    category: CATEGORIES.includes(category) ? category : "question",
    priority: inferPriority(text, category),
    broker: inferBroker(text),
    summary: summarize(firstLine, multiLine, name),
    description: text,
  };
}

// commandPrefix (optional) limits Quick Fill to prompts whose /command starts with it, e.g. "demo-".
export function toQuickFill(groups, commandPrefix = "") {
  return (groups ?? [])
    .filter((g) => !commandPrefix || String(g?.command ?? g?.productionPrompt?.command ?? "").startsWith(commandPrefix))
    .map(promptToQuickFill)
    .filter(Boolean)
    .sort((a, b) => a.label.localeCompare(b.label));
}

// GET {samUrl}/api/v1/prompts/groups/all - cached briefly so opening the form
// repeatedly doesn't hammer SAM.
let cache = { at: 0, data: null };
export async function fetchPromptGroups(samUrl, { ttlMs = 30000, fetchImpl = fetch } = {}) {
  if (cache.data && Date.now() - cache.at < ttlMs) return cache.data;
  const res = await fetchImpl(`${samUrl.replace(/\/$/, "")}/api/v1/prompts/groups/all`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`SAM prompt library returned HTTP ${res.status}`);
  const body = await res.json();
  cache = { at: Date.now(), data: body.data ?? [] };
  return cache.data;
}
