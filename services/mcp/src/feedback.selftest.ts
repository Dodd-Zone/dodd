// feedback_report as an agent calls it: the report waits, nothing but its text is taken, and at most 20
// wait at a time. Temp workspace only.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { decideFeedback, feedbackDigest, readFeedback } from "@dodd/tasks/feedback";
import { createDoddServer } from "./server.ts";

const ws = mkdtempSync(join(tmpdir(), "dodd-mcp-feedback-"));
const contentDir = join(ws, "content"), stateDir = join(ws, ".dodd");
mkdirSync(contentDir, { recursive: true });
process.env.CLAUDE_CODE_SESSION_ID = "11111111-2222-4333-8444-555555555555";
try {
  const server = createDoddServer({ contentDir, stateDir });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "selftest", version: "0" });
  await client.connect(ct);
  const report = async (args: Record<string, unknown>) => {
    const res = (await client.callTool({ name: "feedback_report", arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { isError: !!res.isError, text: res.content[0]!.text };
  };

  const first = await report({ kind: "doesnt-work", happened: "The list is empty", record: "/tasks", state: "kept", image: { data: "eA==" }, by: { who: "me" } });
  assert.equal(first.isError, false, first.text);
  const { id, state } = JSON.parse(first.text);
  assert.equal(state, "waiting");
  const [kept] = readFeedback(stateDir).reports;
  assert.deepEqual([kept!.id, kept!.state, kept!.image, kept!.by], [id, "waiting", null, { who: "agent", label: "claude", session: `claude:${process.env.CLAUDE_CODE_SESSION_ID}` }]);
  const away = await report({ kind: "idea", happened: "x", record: "https://example.com" });
  assert.deepEqual([away.isError, /address of the dashboard/.test(away.text)], [true, true]);

  for (let n = 2; n <= 20; n++) assert.equal((await report({ kind: "idea", happened: `Number ${n}` })).isError, false);
  const full = await report({ kind: "idea", happened: "One too many" });
  assert.deepEqual([full.isError, /20 reports already wait/.test(full.text)], [true, true]);
  assert.equal(readFeedback(stateDir).reports.length, 20);

  // Deciding one makes room again.
  const [a, b] = readFeedback(stateDir).reports;
  decideFeedback(stateDir, a!.id, "keep", feedbackDigest(a!));
  decideFeedback(stateDir, b!.id, "reject", feedbackDigest(b!));
  assert.equal((await report({ kind: "idea", happened: "Room again" })).isError, false);
  assert.equal((await report({ kind: "idea", happened: "And again" })).isError, false);
  assert.equal((await report({ kind: "idea", happened: "Full again" })).isError, true);

  await client.close();
  await server.close();
  console.log("[feedback selftest] OK   an agent's report waits, takes text only, and at most 20 wait");
} finally {
  rmSync(ws, { recursive: true, force: true });
}
