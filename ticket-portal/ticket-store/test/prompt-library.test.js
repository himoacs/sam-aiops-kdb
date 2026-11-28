import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { promptToQuickFill, toQuickFill, fetchPromptGroups } from "../lib/prompt-library.js";
import { promptLibraryRequestTopic } from "../../shared/topics.js";

// The real prompt exports kept in configs/prompts/, reshaped the way SAM's
// GET /api/v1/prompts/groups/all returns them.
const dir = new URL("../../../configs/prompts/", import.meta.url);
const groups = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(fs.readFileSync(new URL(f, dir))).prompt)
  .map((p) => ({ name: p.name, command: p.command, productionPrompt: { promptText: p.promptText, command: p.command } }));
const byCommand = Object.fromEntries(toQuickFill(groups).map((q) => [q.command, q]));

test("request topic follows the taxonomy", () => {
  assert.equal(promptLibraryRequestTopic("requester"), "aiops/ticketing/promptLibrary/requested/v1/requester");
  assert.throws(() => promptLibraryRequestTopic("admin"));
});

test("every prompt becomes a Quick Fill entry; Jira-style prompts are dropped", () => {
  assert.equal(Object.keys(byCommand).length, groups.length);
  assert.equal(promptToQuickFill({ name: "j", productionPrompt: { promptText: "Raise a Jira ticket for this" } }), null);
});

test("commandPrefix limits Quick Fill to the kdb demo prompts", () => {
  const demo = toQuickFill(groups, "kdb-demo-");
  assert.equal(demo.length, groups.length);
  assert.ok(demo.every((q) => q.command.startsWith("kdb-demo-")));
  assert.equal(toQuickFill(groups, "other-").length, 0);
});

test("fields are inferred sensibly from the prompt text", () => {
  assert.equal(byCommand["kdb-demo-health-status"].category, "healthCheck");
  assert.equal(byCommand["kdb-demo-errors"].category, "incident");
  assert.equal(byCommand["kdb-demo-memory"].category, "question");
  assert.equal(byCommand["kdb-demo-data-freshness"].broker, "rdb");
  assert.equal(byCommand["kdb-demo-tp-subscribers"].broker, "tp");
  assert.equal(byCommand["kdb-demo-gateway"].broker, "gw");
  assert.equal(byCommand["kdb-demo-feed"].broker, "feed");
});

test("empty or malformed groups are skipped", () => {
  assert.equal(promptToQuickFill({ name: "x", productionPrompt: { promptText: "  " } }), null);
  assert.equal(promptToQuickFill(null), null);
});

test("fetchPromptGroups calls the SAM API and caches the result", async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    assert.equal(url, "http://sam:8800/api/v1/prompts/groups/all");
    return { ok: true, json: async () => ({ data: groups }) };
  };
  assert.equal((await fetchPromptGroups("http://sam:8800/", { fetchImpl, ttlMs: 60000 })).length, groups.length);
  await fetchPromptGroups("http://sam:8800/", { fetchImpl, ttlMs: 60000 });
  assert.equal(calls, 1);
});
