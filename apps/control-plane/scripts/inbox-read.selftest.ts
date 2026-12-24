// @selftest react-server
// Self-test: what the Inbox page reads (lib/data/inbox.ts, lib/pages/inbox.ts), over a made-up workspace.
//   - a note that waits has the text and the order that readNotes of @dodd/tasks gives it, its source, and its title, whole where capturing cut it;
//   - processed and archived notes keep the address they had, unless another note has it now;
//   - what can't be read is named, without a path of this PC, and the rest stays;
//   - one note is read with its text and its projects, by its old address and by its file; one that is not there is missing, in the trash or can't be read;
//   - nothing is written.
// Run: node --conditions=react-server --import tsx scripts/inbox-read.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-inbox-read-"));
process.env.DODD_HOME = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));
const content = path.join(root, "content");
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(content, file)), { recursive: true });
  fs.writeFileSync(path.join(content, file), text);
};
const note = (fields: Record<string, unknown>, body = "") => `---\n${Object.entries({ type: "inbox", ...fields }).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n\n${body}\n`;
const files = () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = path.join(e.parentPath, e.name); return [f, fs.statSync(f).mtimeMs]; });

put("inbox/2026-12-10-ledger.md", note({ title: "Ledger", captured: "2026-12-10T08:00:00Z", source: "capture bar", project: "ATLAS" }, "ask the accountant\nand the bank"));
put("inbox/2026-12-11-long.md", note({ title: "A long first line that is cut…", captured: "2026-12-11T08:00:00Z", source: "session 41 in atlas" }, "A long first line that is cut and goes on"));
put("inbox/2026-12-12-by-hand.md", "# Written by hand\n\nNo header at all\n");
put("inbox/2026-12-12-day.md", note({ title: "Only a day", captured: "2026-12-12" }));
put("inbox/notes.txt", "not a note");
put("inbox/triaged/2026-11/2026-11-02-old.md", note({ title: "From before triaged_from", captured: "2026-11-02T08:00:00Z", became: ["T-0001", "T-0009"], triaged: "2026-11-03T08:00:00Z" }));
put("inbox/triaged/2026-12/2026-12-10-ledger.md", note({ title: "An earlier ledger", captured: "2026-12-01T08:00:00Z", triaged: "2026-12-02T08:00:00Z", triaged_from: "inbox/2026-12-10-ledger.md", triage_reason: "Archived from the Inbox without creating a task" }));
put("inbox/triaged/2026-12/2026-12-05-twice.md", note({ title: "First of two", captured: "2026-12-05T08:00:00Z", triaged: "2026-12-05T09:00:00Z", triaged_from: "inbox/2026-12-05-twice.md" }));
put("inbox/triaged/2026-12/2026-12-05-twice-2.md", note({ title: "Second of two", captured: "2026-12-05T10:00:00Z", triaged: "2026-12-05T11:00:00Z", triaged_from: "inbox/2026-12-05-twice.md" }));
put("tasks/T-0001-old.md", "---\nid: T-0001\nkey: ATLAS-7\ntitle: The task it became\nstatus: done\nowner: me\n---\n");

test("the Inbox is read once and as it is", async () => {
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { readInbox } = await import("../lib/data/inbox");
  const { loadInboxPage } = await import("../lib/pages/inbox");
  const { readNotes } = await import("@dodd/tasks");

  const before = files();
  const { rows, partial, error } = await loadInboxPage();
  assert.deepEqual([files(), partial, error], [before, [], undefined]);

  const waiting = rows.filter((n) => n.status === "waiting");
  const known = readNotes(content).notes;
  assert.deepEqual(waiting.map(({ id, title, text }) => ({ id, title, text })), known.map(({ id, title, text }) => ({ id, title: title.replace("cut…", "cut and goes on"), text })), "as @dodd/tasks reads them, with the whole first line for a title");
  assert.ok(rows.every((n) => !("body" in n)), "the list takes no text twice");
  assert.deepEqual(waiting.map((n) => n.source).filter(Boolean), ["session 41 in atlas", "capture bar"]);
  assert.equal(waiting.find((n) => n.title === "Only a day")!.when, "2026-12-12", "a day by hand gets no hour");

  const left = Object.fromEntries(rows.filter((n) => n.status !== "waiting").map((n) => [n.title, n]));
  assert.deepEqual(left["From before triaged_from"]!.became, [{ id: "T-0001", key: "ATLAS-7", title: "The task it became", gone: false }, { id: "T-0009", key: undefined, title: undefined, gone: true }]);
  assert.deepEqual(Object.values(left).map((n) => [n.title, n.status, n.id]), [
    ["Second of two", "archived", "inbox/2026-12-05-twice.md"],
    ["First of two", "archived", "inbox/triaged/2026-12/2026-12-05-twice.md"],
    ["An earlier ledger", "archived", "inbox/triaged/2026-12/2026-12-10-ledger.md"],
    ["From before triaged_from", "processed", "inbox/2026-11-02-old.md"],
  ]);
  assert.equal(new Set(rows.map((n) => n.id)).size, rows.length, "no two notes have one address");
  assert.equal(left["An earlier ledger"]!.reason, "Archived from the Inbox without creating a task");

  // One note, for its panel.
  const { loadNote } = await import("../lib/pages/inbox");
  const ledger = await loadNote("inbox/2026-12-10-ledger.md");
  assert.deepEqual([ledger.status, ledger.body, ledger.captured, ledger.project, ledger.partial, ledger.projects.map((p) => p.value)], ["waiting", "ask the accountant\nand the bank", "2026-12-10T08:00:00Z", "ATLAS", [], []]);
  assert.match(ledger.html, /ask the accountant<br>\s*and the bank/, "a line ends where it ends in the note");
  for (const at of ["inbox/2026-11-02-old.md", "inbox/triaged/2026-11/2026-11-02-old.md"]) assert.deepEqual((await loadNote(at)).became.map((t) => [t.id, t.key, t.gone]), [["T-0001", "ATLAS-7", false], ["T-0009", undefined, true]], at);
  assert.deepEqual([(await loadNote("inbox/never.md")).missing, (await loadNote("../../secret.md")).missing, (await loadNote("")).missing], [true, true, true]);
  put(".trash/inbox/2026-12-01-thrown.md", note({ title: "Thrown away" }));
  put(".trash/inbox/2026-12-01-damaged.md", "---\ntitle: [\n---\n");
  assert.deepEqual([(await loadNote("inbox/2026-12-01-thrown.md")).trashed, (await loadNote("inbox/triaged/2026-12/2026-12-01-thrown.md")).trashed, (await loadNote("inbox/2026-12-01-damaged.md")).trashed], ["Thrown away", "Thrown away", "2026-12-01-damaged.md"]);
  // One that was filed as another kind is processed, and names its document as long as that is there.
  put("vault/learnings/ledgers/README.md", "# Ledgers\n");
  put("inbox/triaged/2026-12/2026-12-03-filed.md", note({ title: "Filed", captured: "2026-12-03T08:00:00Z", triaged: "2026-12-03T09:00:00Z", triaged_from: "inbox/2026-12-03-filed.md", filed_as: "vault/learnings/ledgers/README.md", filed_kind: "learning" }, "How ledgers work"));
  const filed = await loadNote("inbox/2026-12-03-filed.md");
  assert.deepEqual([filed.status, filed.filed, filed.filedGone, filed.body], ["processed", { id: "vault/learnings/ledgers/README.md", kind: "learning" }, undefined, "How ledgers work"]);
  fs.rmSync(path.join(content, "vault"), { recursive: true });
  assert.equal((await loadNote("inbox/2026-12-03-filed.md")).filedGone, true);
  fs.rmSync(path.join(content, "inbox/triaged/2026-12/2026-12-03-filed.md"));
  // The text of one that has left is in the list as far as the search looks, and whole in its panel.
  put("inbox/triaged/2026-12/2026-12-04-long.md", note({ title: "Long", captured: "2026-12-04T08:00:00Z", triaged: "2026-12-04T09:00:00Z", triaged_from: "inbox/2026-12-04-long.md" }, "word ".repeat(600)));
  const listed = (await loadInboxPage()).rows.find((n) => n.title === "Long")!;
  assert.deepEqual([listed.text.length, (await loadNote(listed.id)).body.length], [1000, 2999]);
  fs.rmSync(path.join(content, "inbox/triaged/2026-12/2026-12-04-long.md"));
  // Without the tasks a note can still be processed and archived.
  fs.renameSync(path.join(content, "tasks"), path.join(root, "tasks-away"));
  put("tasks", "");
  const cut = await loadNote("inbox/2026-12-10-ledger.md");
  assert.deepEqual([cut.status, cut.error, cut.partial.map((p) => p.name)], ["waiting", undefined, ["Tasks"]]);
  fs.rmSync(path.join(content, "tasks"));
  fs.renameSync(path.join(root, "tasks-away"), path.join(content, "tasks"));

  // What can't be read, in every place it can be.
  put("inbox/quick-idea.md", "---\ntitle: Idea: with a colon\n---\n\ntext\n");
  put("inbox/triaged/2026-12/untitled-3.md", "---\ntitle: [\n---\n");
  fs.mkdirSync(path.join(content, "inbox", "folder.md"));
  const { notes, unreadable } = readInbox();
  assert.equal(notes.length, rows.length, "the others stay");
  assert.deepEqual(unreadable.map((u) => [u.name, u.item]), [["folder.md", true], ["quick-idea.md", true], ["untitled-3.md", true]]);
  assert.match(unreadable[0]!.reason, /^content\/inbox\/folder\.md can't be read: the system says E[A-Z]+\. Check the file/);
  assert.match(unreadable[1]!.reason, /^content\/inbox\/quick-idea\.md can't be read: a text with a colon needs quotes \(line 2\)\. Correct the file/);
  assert.match(unreadable[2]!.reason, /untitled-3\.md can't be read: the lines at the top of the file are not valid \(line \d\)\. Correct the file/);
  for (const { reason } of unreadable) assert.ok(!reason.includes(root) && !reason.includes("\n"), reason);

  // Such a note was not deleted, and one that is not found may stand in a folder that can't be read.
  assert.match((await loadNote("inbox/quick-idea.md")).error!.reason, /quick-idea\.md can't be read: a text with a colon needs quotes/);
  assert.equal((await loadNote("inbox/never.md")).missing, true, "a damaged file says nothing about another note");

  // The folder of the processed ones is gone, or a file: they are named as a whole. Without the Inbox itself there is nothing to show.
  fs.renameSync(path.join(content, "inbox", "triaged"), path.join(root, "away"));
  assert.equal(readInbox().notes.length, waiting.length);
  put("inbox/triaged", "");
  const half = readInbox();
  assert.deepEqual([half.notes.length, half.unreadable.at(-1)!.name], [waiting.length, "Processed and archived notes"]);
  const maybe = await loadNote("inbox/2026-11-02-old.md");
  assert.deepEqual([maybe.missing, Boolean(maybe.error)], [undefined, true]);
  fs.renameSync(path.join(content, "inbox"), path.join(root, "away-2"));
  assert.deepEqual(readInbox(), { notes: [], unreadable: [] }, "no Inbox yet is an empty one");
  put("inbox", "");
  assert.throws(() => readInbox(), /^Error: The folder content\/inbox can't be read: the system says ENOTDIR\. Check it, then retry\.$/);
  assert.match((await loadNote("inbox/2026-12-10-ledger.md")).error!.reason, /The folder content\/inbox can't be read/);
});
