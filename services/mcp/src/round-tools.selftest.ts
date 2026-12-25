// The tools for rounds as an agent calls them: it asks, reads, replies and withdraws, and can't answer. Temp workspace only.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { draftOf } from "@dodd/tasks/round-model";
import { lookDigest, readDrafts, saveDraft, sendAnswers } from "@dodd/tasks/round-owner";
import { getRound, roundFile } from "@dodd/tasks/rounds";
import { registerRoundTools } from "./round-tools.ts";

const ws = mkdtempSync(join(tmpdir(), "dodd-mcp-rounds-")), stateDir = join(ws, ".dodd");
try {
  const server = new McpServer({ name: "selftest", version: "0" });
  registerRoundTools(server, stateDir, { harness: "codex", runAct: (fn) => fn() });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "selftest", version: "0" });
  await client.connect(ct);
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    let value: any = res.content[0]!.text; // eslint-disable-line @typescript-eslint/no-explicit-any -- a tool's JSON
    try { value = JSON.parse(value); } catch { /* the SDK's own words for a wrong field */ }
    return { isError: !!res.isError, value };
  };
  const owner = (id: string, question: string, input: Parameters<typeof saveDraft>[4]) => {
    saveDraft(stateDir, id, question, null, input);
    const q = getRound(stateDir, id).questions.find((x) => x.id === question)!;
    sendAnswers(stateDir, id, { [question]: lookDigest(q, draftOf(q, readDrafts(stateDir, id))) });
  };

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["round_ask", "round_get", "round_reply", "round_withdraw"]);

  const options = [{ label: "Yes", recommended: true }, { label: "No" }];
  const asked = await call("round_ask", { title: "Version 2", settles: "What comes first.", asked_by: { kind: "session", ref: "s-1" }, questions: [{ question: "Ship it?", kind: "one", options }, { question: "And the name?", kind: "text" }] });
  assert.equal(asked.isError, false, JSON.stringify(asked.value));
  const { id, page } = asked.value;
  assert.equal(page, `/review/round/${id}`);

  // An agent can't put an answer into a question, whatever it sends.
  const forged = await call("round_ask", { title: "Version 2", settles: "What comes first.", asked_by: { kind: "session", ref: "s-1" }, questions: [{ question: "Ship it?", kind: "one", options, answer: { choices: ["Yes"], by: "me", at: "2026-01-01T00:00:00Z" } }] });
  assert.equal(forged.isError, true);
  const source = readFileSync(new URL("./round-tools.ts", import.meta.url), "utf8"), server_ts = readFileSync(new URL("./server.ts", import.meta.url), "utf8");
  for (const text of [source, server_ts]) assert.doesNotMatch(text, /round-owner["'`]/, "the owner's side isn't within reach of a tool");

  // What is typed and not sent stays the owner's.
  saveDraft(stateDir, id, "2", null, { text: "Shelf" });
  const early = await call("round_get", { id });
  assert.deepEqual([early.value.waiting, early.value.done, JSON.stringify(early.value).includes("Shelf")], [2, false, false]);

  owner(id, "1", { choices: ["Yes"], note: "today" });
  const list = await call("round_get", {});
  assert.deepEqual([list.value.total, list.value.rounds[0].waiting, JSON.stringify(list.value).includes("today")], [1, 1, false]);
  assert.equal(getRound(stateDir, id).questions[0]!.answer!.read, undefined, "the list isn't a reading");
  const read = await call("round_get", { id });
  assert.deepEqual([read.value.questions[0].state, read.value.questions[0].answer.choices, read.value.questions[0].answer.note], ["answered", ["Yes"], "today"]);
  assert.equal(getRound(stateDir, id).questions[0]!.answer!.read!.by, "codex");

  // Where the reading can't be written down, nothing is handed out.
  const file = roundFile(stateDir, id), good = readFileSync(file, "utf8");
  writeFileSync(file, good.replace('"schema": 1', '"schema": 9'));
  const newer = await call("round_get", { id }), none = await call("round_get", {});
  assert.deepEqual([newer.isError, newer.value.code, none.value.total, none.value.not_read[0].id], [true, "newer", 0, id]);
  writeFileSync(file, good);

  const reply = await call("round_reply", { id, question: "2", text: "Any name works." });
  assert.equal(reply.isError, false);
  assert.equal((await call("round_reply", { id, question: "1", text: "Late" })).value.code, "closed");
  const gone = await call("round_withdraw", { id, reason: "Decided elsewhere" });
  assert.deepEqual([gone.value.done, gone.value.waiting], [true, 0]);
  assert.deepEqual([(await call("round_get", {})).value.total, (await call("round_get", { include_done: true, asked_by_ref: "s-1" })).value.total, (await call("round_get", { include_done: true, asked_by_ref: "s-2" })).value.total], [0, 1, 0]);
  assert.equal((await call("round_get", { id: "R-unknown00" })).value.code, "missing");
  assert.ok(readdirSync(join(stateDir, "decisions")).every((name) => name.startsWith(id)));

  // An answer that wasn't read yet is in no other tool's result: it would be known without a record of the reading.
  const two = (await call("round_ask", { title: "Version 3", settles: "What comes next.", asked_by: { kind: "session", ref: "s-3" }, questions: [{ question: "The name?", kind: "text" }, { question: "The day?", kind: "text" }, { question: "The place?", kind: "text" }] })).value.id;
  owner(two, "1", { text: "Unread words" });
  for (const said of [await call("round_reply", { id: two, question: "2", text: "Any day." }), await call("round_withdraw", { id: two, question: "3", reason: "Settled" }), await call("round_reply", { id: two, question: "1", text: "Late" })]) assert.doesNotMatch(JSON.stringify(said.value), /Unread words/);

  // What the system says names folders of this computer; the agent gets words without them.
  const blocked = new McpServer({ name: "selftest", version: "0" }), notAFolder = join(ws, "a-file");
  writeFileSync(notAFolder, "");
  registerRoundTools(blocked, notAFolder, { harness: "codex", runAct: (fn) => fn() });
  const [bc, bs] = InMemoryTransport.createLinkedPair(), other = new Client({ name: "selftest", version: "0" });
  await blocked.connect(bs);
  await other.connect(bc);
  const failed = (await other.callTool({ name: "round_ask", arguments: { title: "Version 4", settles: "Nothing.", asked_by: { kind: "session", ref: "s-4" }, questions: [{ question: "The name?", kind: "text" }] } })) as { isError?: boolean; content: { text: string }[] };
  assert.equal(failed.isError, true);
  assert.equal(JSON.parse(failed.content[0]!.text).code, "failed");
  assert.ok(!/a-file|dodd-mcp-rounds/.test(failed.content[0]!.text), failed.content[0]!.text);
  await other.close();
  await blocked.close();

  await client.close();
  await server.close();
  console.log("[round tools selftest] OK   ask, read, reply and withdraw; no way to answer");
} finally {
  rmSync(ws, { recursive: true, force: true });
}
