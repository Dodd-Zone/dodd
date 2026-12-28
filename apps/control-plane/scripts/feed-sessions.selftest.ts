// @selftest react-server
// Self-test: which name the Feed gives a session that the log says has started (lib/data/feed.ts), on a made-up workspace: a title from the
// agent's file, the same one as in the Sessions list, or from the session's own log, with the page of each. Those that nothing
// names are one row, and single ones for who asks for sessions. The rules of the counting: packages/tasks/src/feed.selftest.ts.
// Run: node --conditions=react-server --import tsx scripts/feed-sessions.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-feed-sessions-")));
for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"]) process.env[name] = path.join(root, "homes", name);
const ws = path.join(root, "ws");
Object.assign(process.env, { DODD_HOME: ws, DODD_SCHEDULER: "0" });
for (const name of ["DODD_ACTOR", "DODD_WORKSPACE"]) delete process.env[name];
process.on("exit", () => {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (err) {
    if (process.platform !== "win32") throw err; // Windows keeps a watched folder until the process has ended
  }
});
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};

test("the names of sessions in the Feed", async () => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/missions/2026-12-01-refunds/README.md", "---\ntype: mission\ntitle: Refund flow cleanup\nstatus: active\n---\n");
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const tasks = await import("@dodd/tasks");
  const { FOLD_MS } = tasks;
  const { loadFeedPage } = await import("../lib/pages/feed");
  const { plain } = await import("../lib/pages/feed-words");
  const id = (n: number) => `${41654000 + n}-0000-4000-8000-000000000001`;
  // The beginning of one of the clock's six hours, so that all of them are in one.
  const from = Math.floor(Date.now() / FOLD_MS - 1) * FOLD_MS;
  const further = path.join(root, "homes", "further");
  const transcript = (n: number, said: unknown, home = process.env.CLAUDE_CONFIG_DIR!, before: object[] = []) => {
    const file = path.join(home, "projects", "atlas", `${id(n)}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const line = { type: "user", sessionId: id(n), cwd: ws, timestamp: new Date(from + n).toISOString(), message: { role: "user", content: said } };
    fs.writeFileSync(file, [...before, line].map((r) => `${JSON.stringify(r)}\n`).join(""));
    return file;
  };
  transcript(1, "Reconcile the ledger with the file of the bank");
  transcript(2, "Fix the flaky test");
  const log = "missions/2026-12-01-refunds/sessions/2026-12-20-payout-limits";
  put(`content/${log}/summary.md`, `---\nschema: 3\nsession_id: ${id(3)}\n---\n\n# Payout limits for new shops\n`);
  const started = (n: number) => tasks.recordActivity(path.join(ws, ".dodd"), { at: new Date(from + n).toISOString(), kind: "session.started", ref: id(n), title: `Session ${id(n).slice(0, 8)} started (claude-code) in avery/atlas`, actor: "hook" });
  for (const n of [1, 2, 3, 4, 5, 6]) started(n);
  const says = async (query: string) => {
    const view = await loadFeedPage(query);
    assert.deepEqual([view.error, view.partial], [undefined, []]);
    return view.rows.map((r) => `${plain(r.say)} | ${r.href ?? "-"}`).reverse();
  };
  const { forgetSessions, loadSessionList } = await import("../lib/data/session-list");
  const page = (n: number) => `/sessions?session=claude-code:${id(n)}`;
  const titled = [`"Reconcile the ledger with the file of the bank" started | ${page(1)}`, `"Fix the flaky test" started | ${page(2)}`, `"Payout limits for new shops" started | /library?item=${encodeURIComponent(`${log}/summary.md`)}`];
  const all = await says("");
  assert.deepEqual(all.slice(0, 3), titled);
  assert.equal(all.length, 4);
  assert.match(all[3]!, /^3 sessions started in avery\/atlas since \d\d:\d\d \| -$/);
  assert.deepEqual(await says("type=session"), [...titled, ...[4, 5, 6].map((n) => `Session ${id(n).slice(0, 8)} started in avery/atlas | -`)]);
  tasks.recordActivity(path.join(ws, ".dodd"), { kind: "session.dismissed", ref: id(1), title: "session 41654001 dismissed", detail: "done" });
  assert.ok((await says("type=session")).includes(`"Reconcile the ledger with the file of the bank" dismissed: done | ${page(1)}`));

  // Every session of the Sessions list is in the Feed with the title it has there, whatever its first message is and wherever its file lies.
  put(".dodd/machine.yaml", `version: 1\nagentHomes:\n  claude:\n    extraHomes: [${JSON.stringify(further)}]\n`);
  transcript(9, "Not in the log");
  transcript(10, "<command-message>deploy-check</command-message>\n<command-name>/deploy-check</command-name>\n<command-args>the ledger</command-args>", undefined, [{ type: "assistant", sessionId: id(10), cwd: ws, timestamp: new Date(from).toISOString(), message: { role: "assistant", content: [{ type: "text", text: "Done." }] } }]);
  transcript(11, [{ type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(200_000) } }, { type: "text", text: "Read the report and list what is missing" }]);
  transcript(12, '<pasted_content id="a1">The export stops after ten rows</pasted_content id="a1"> Find out why');
  transcript(13, "<Button> does not show its label on a narrow screen");
  // Resumed: the file begins with a line of the session before it.
  transcript(14, "Now write the comparison into one table", undefined, [{ type: "progress", sessionId: id(20), cwd: ws, timestamp: new Date(from).toISOString() }]);
  // In two folders, and gone on in the further one.
  const old = transcript(15, "Fix the rounding of the totals");
  fs.utimesSync(old, new Date(from), new Date(from));
  transcript(15, "Then check the negative amounts, too", further);
  for (const n of [10, 11, 12, 13, 14, 15]) started(n);
  forgetSessions();
  const list = await loadSessionList({ by: "all", limit: 100 });
  assert.equal(list.rows.length, 9);
  const inFeed = new Set(await says("type=session"));
  for (const row of list.rows) assert.ok(inFeed.has(`"${row.title}" started | /sessions?session=${row.id}`), row.title);
  for (const title of ["/deploy-check the ledger", "Read the report and list what is missing", "The export stops after ten rows Find out why", "Then check the negative amounts, too"]) assert.ok(list.rows.some((r) => r.title === title), title);

  // A comment and an answer are plain words, and what stands in backticks stays, all the way from who wrote it.
  const store = tasks.openTaskStore({ contentDir: path.join(ws, "content"), stateDir: path.join(ws, ".dodd") });
  const task = store.create({ title: "Shelf plan" });
  tasks.addComment(store, path.join(ws, "content"), path.join(ws, ".dodd"), task.id, { text: "**The line** `**Status:**` is missing, `[[shelf-plan]]` leads nowhere", author: { kind: "agent", name: "claude" } });
  tasks.recordActivity(path.join(ws, ".dodd"), { kind: "decision.asked", ref: "Q-shelf001", title: "Use **one** shelf or `two`?" });
  const words = (await loadFeedPage("type=task,review")).rows.map((r) => plain(r.say));
  assert.ok(words.some((w) => w.endsWith(": The line **Status:** is missing, [[shelf-plan]] leads nowhere")), words.join("\n"));
  assert.ok(words.includes('Asked "Use one shelf or two?"'), words.join("\n"));
});
