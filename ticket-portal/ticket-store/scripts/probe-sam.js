// End-to-end probe of the SAM event_mesh entrypoint, outside the portal:
//   1. checks the requester ACL really refuses draft topics,
//   2. publishes one PERSISTENT ticket-created event as the requester,
//   3. waits for SAM's drafted/failed event (seen through the reviewer persona)
//      and saves the raw payload so the reply shape can be inspected.
//
// Usage: node scripts/probe-sam.js [outDir]   (reads ../.env for credentials)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connect, subscribe, publishPersistent, decode, solace } from "../lib/solace.js";
import { eventTopic, parseEventTopic, SUBSCRIPTIONS } from "../../shared/topics.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(here, "../../.env"), "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const outDir = process.argv[2] || ".";
const url = `ws://${env.BROKER_HOST}:${env.BROKER_WS_PORT}`;
const vpnName = env.BROKER_VPN;

const requester = await connect({ url, vpnName, userName: "aiops-ticketing-requester", password: env.REQUESTER_PASSWORD });
const reviewer = await connect({ url, vpnName, userName: "aiops-ticketing-reviewer", password: env.REVIEWER_PASSWORD });
console.log("connected as requester + reviewer");

try {
  await subscribe(requester, "aiops/ticketing/reply/drafted/v1/>");
  console.log("ACL CHECK FAILED: requester was allowed to subscribe to drafts");
} catch (e) {
  console.log("ACL check ok - requester refused draft subscription:", e.message);
}

for (const t of SUBSCRIPTIONS.reviewer) await subscribe(reviewer, t);

const ticketId = `INC${String(Date.now() % 1e7).padStart(7, "0")}`;
const category = "question";
const started = Date.now();
const done = new Promise((resolve) => {
  reviewer.on(solace.SessionEventCode.MESSAGE, (message) => {
    const m = decode(message);
    const parsed = parseEventTopic(m.topic);
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`[+${secs}s] ${m.deliveryMode} ${m.topic} (${m.text.length} chars)`);
    if (parsed?.ticketId === ticketId && (parsed.eventKey === "replyDrafted" || parsed.eventKey === "replyFailed")) {
      const file = path.join(outDir, `probe-${parsed.verb}-${ticketId}.json`);
      fs.writeFileSync(file, m.text);
      console.log(`saved ${file}; messageType=${message.getType()}`);
      resolve();
    }
  });
});

const payload = {
  ticketId,
  category,
  priority: "p4",
  summary: process.env.PROBE_SUMMARY || "How does Solace HA redundancy work?",
  description:
    process.env.PROBE_DESCRIPTION || "Probe ticket. Briefly explain how high-availability redundancy works on a Solace event broker (active/standby, failover). Keep it under 150 words; no broker data is needed.",
  broker: process.env.PROBE_COMPONENT || "",
  requester: "Probe Script",
  createdAt: new Date().toISOString(),
};
await publishPersistent(requester, eventTopic("ticketCreated", category, ticketId), payload);
console.log(`published ticket ${ticketId}; waiting for SAM (up to 15 min) ...`);

let timer;
const timeout = new Promise((_, reject) => {
  timer = setTimeout(() => reject(new Error("timed out waiting for SAM")), 15 * 60 * 1000);
});
try {
  await Promise.race([done, timeout]);
} finally {
  clearTimeout(timer);
  requester.disconnect();
  reviewer.disconnect();
}
