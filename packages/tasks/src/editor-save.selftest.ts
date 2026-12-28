// Self-test: what an editor saves between Dodd's read of a file and its write stays. An editor knows none of Dodd's
// locks, so it is played by a save at the last step before the file is replaced or removed.
// Run: node --import tsx src/editor-save.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { againWhenChanged, FileChangedError, replaceFile } from "@dodd/core-lib/fs-atomic";
import { archiveNote, openTaskStore, readNote, TaskConflictError, unarchiveNote, updateNote } from "./index.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-editor-save-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const contentDir = path.join(root, "content");
const at = (id: string) => path.join(contentDir, ...id.split("/"));
const read = (id: string) => fs.readFileSync(at(id), "utf8");
const put = (id: string, text: string) => {
  fs.mkdirSync(path.dirname(at(id)), { recursive: true });
  fs.writeFileSync(at(id), text);
};

/** Runs `go` while an editor saves: `save` runs once Dodd's new text is on the disk beside the file, the first `times` times. */
function whileSaving<T>(save: (n: number) => void, go: () => T, times = 1): T {
  const real = fs.fsyncSync;
  let n = 0;
  fs.fsyncSync = (fd) => {
    real(fd);
    if (n < times) save(++n);
  };
  syncBuiltinESMExports();
  try {
    return go();
  } finally {
    fs.fsyncSync = real;
    syncBuiltinESMExports();
    assert.equal(n, times, "the editor had its turn");
  }
}
const adds = (id: string, line: string) => () => fs.appendFileSync(at(id), `${line}\n`);
const leftovers = () => (fs.readdirSync(contentDir, { recursive: true }) as string[]).filter((f) => f.endsWith(".tmp"));

const store = openTaskStore({ contentDir, stateDir: path.join(root, ".dodd") });
const made = store.create({ title: "Order" }, "Two boxes.\n");
const FILE = made.path;

test("a task keeps the line that an editor saves while its status changes", () => {
  const next = whileSaving(adds(FILE, "Ask Ann first."), () => store.update(made.id, { status: "doing" }));
  assert.equal(next.status, "doing");
  assert.match(read(FILE), /status: doing[\s\S]*Two boxes\.[\s\S]*Ask Ann first\./);
  whileSaving((n) => adds(FILE, `Line ${n}.`)(), () => store.linkSession(made.id, "11110000-0000-4000-8000-000000000000"), 3);
  assert.match(read(FILE), /11110000[\s\S]*Line 1\.\nLine 2\.\nLine 3\./);
});

test("a line added to the notes goes behind the one of the editor", () => {
  whileSaving(adds(FILE, "From the editor."), () => store.update(made.id, (t: { body: string }) => ({ body: `${t.body.trimEnd()}\nFrom an agent.\n` })));
  assert.match(read(FILE), /From the editor\.\nFrom an agent\./);
});

test("a change made from an older version is refused, and the editor's text stays", () => {
  const seen = store.get(made.id)!;
  assert.throws(() => whileSaving((n) => put(FILE, read(FILE).replace("title: Order", `title: Order ${n}`).replace(/updated: .*/, "updated: 2099-01-01T00:00:00.000Z")),
    () => store.update(made.id, { body: "Only mine.\n" }, seen.updated)), TaskConflictError);
  assert.match(read(FILE), /title: Order 1[\s\S]*From the editor\./);
});

test("a task that is deleted meanwhile is not made again", () => {
  const gone = store.create({ title: "Gone" }, "x\n");
  assert.throws(() => whileSaving(() => fs.rmSync(at(gone.path)), () => store.update(gone.id, { status: "doing" })), /T-0002/);
  assert.equal(fs.existsSync(at(gone.path)), false);
});

test("a file that changes all the time is left alone, and the answer says so", () => {
  const before = read(FILE);
  assert.throws(() => whileSaving((n) => adds(FILE, `Again ${n}.`)(), () => store.update(made.id, { status: "todo" }), 5), FileChangedError);
  assert.match(read(FILE), /Again 5\./);
  assert.ok(read(FILE).startsWith(before));
});

const NOTE = "---\ntitle: Lease\n---\n\nCall Ann.\n";
test("a note keeps what an editor saves while it is renamed, archived and taken back", () => {
  put("inbox/a.md", NOTE);
  whileSaving(adds("inbox/a.md", "On Monday."), () => updateNote(contentDir, "inbox/a.md", { title: "The lease" }));
  assert.match(read("inbox/a.md"), /The lease[\s\S]*Call Ann\.\nOn Monday\./);
  whileSaving(adds("inbox/a.md", "In the morning."), () => updateNote(contentDir, "inbox/a.md", { name: "lease" }));
  assert.match(read("inbox/lease.md"), /On Monday\.\nIn the morning\./);
  assert.deepEqual(fs.readdirSync(at("inbox")).filter((f) => f.endsWith(".md")), ["lease.md"]);
  const archived = whileSaving(adds("inbox/lease.md", "Bring the contract."), () => archiveNote(contentDir, "inbox/lease.md", { reason: "done" }));
  assert.match(read(archived), /Bring the contract\./);
  assert.equal(fs.existsSync(at("inbox/lease.md")), false);
  const back = whileSaving(adds(archived, "Not done."), () => unarchiveNote(contentDir, archived));
  assert.match(read(back), /Bring the contract\.\nNot done\./);
  assert.equal(fs.existsSync(at(archived)), false);
});

test("a note edited from an older version is refused", () => {
  put("inbox/b.md", NOTE);
  const seen = readNote(contentDir, "inbox/b.md");
  assert.throws(() => whileSaving(() => { put("inbox/b.md", `${NOTE}From the editor.\n`); fs.utimesSync(at("inbox/b.md"), new Date(), new Date(Date.now() + 60_000)); },
    () => updateNote(contentDir, "inbox/b.md", { body: "Only mine." }, seen.mtime)), /changed since it was read/);
  assert.match(read("inbox/b.md"), /From the editor\./);
});

test("replaceFile compares bytes and leaves nothing beside the file", () => {
  put("x.md", "a\r\n");
  assert.throws(() => replaceFile(at("x.md"), "a\n", "b\n"), FileChangedError);
  replaceFile(at("x.md"), "a\r\n", "b\n");
  assert.equal(read("x.md"), "b\n");
  assert.throws(() => replaceFile(at("missing.md"), "", "b\n"), FileChangedError);
  let runs = 0;
  assert.throws(() => againWhenChanged(() => { runs++; throw new Error("other"); }), /other/);
  assert.equal(runs, 1);
  assert.deepEqual(leftovers(), []);
});
