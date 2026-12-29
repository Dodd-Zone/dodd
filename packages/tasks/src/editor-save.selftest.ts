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
import { answerAndDeliver, archiveNote, askDecision, getDecision, openTaskStore, readNote, revisionOf, StoreBusyError, TaskConflictError, taskResolver, triageNote, unarchiveNote, updateNote } from "./index.ts";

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
    if (times < Infinity) assert.equal(n, times, "the editor had its turn");
  }
}
/** Runs `go` with other file functions. */
function withFs<T>(other: Partial<typeof fs>, go: () => T): T {
  const real = Object.fromEntries(Object.keys(other).map((k) => [k, fs[k as keyof typeof fs]]));
  Object.assign(fs, other);
  syncBuiltinESMExports();
  try {
    return go();
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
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

test("a whole new text is refused, and what the editor saved stays, also when `updated` is the same", () => {
  // An editor doesn't change `updated`. The version for agents (revisionOf) tells its save, the plain time doesn't.
  const now = () => store.get(made.id)!;
  for (const [n, version] of [() => undefined, () => now().updated, () => revisionOf(now())].entries()) {
    const seen = version();
    assert.throws(() => whileSaving(adds(FILE, `Saved ${n}.`), () => store.update(made.id, { body: "Only mine.\n", status: "todo" }, seen)), TaskConflictError);
    assert.match(read(FILE), new RegExp(`status: doing[^]*From the editor\\.[^]*Saved ${n}\\.`));
  }
  // A function that doesn't look at the notes is no better, and a third run neither.
  assert.throws(() => whileSaving(adds(FILE, "Saved 3."), () => store.update(made.id, () => ({ body: "Only mine.\n" }))), TaskConflictError);
  assert.match(read(FILE), /Saved 3\./);
  // The editor saved the very same notes: nothing gets lost.
  whileSaving(() => put(FILE, read(FILE).replace(/Two boxes[^]*/, "The same.\n")), () => store.update(made.id, { body: "The same.\n" }));
  // The header alone changed: nothing of the notes gets lost, so both changes are in the file.
  whileSaving(() => put(FILE, read(FILE).replace("title: Order", "title: Orders")), () => store.update(made.id, { body: "All new.\n" }));
  assert.match(read(FILE), /title: Orders[^]*All new\./);
});

test("a task that is deleted meanwhile is not made again", () => {
  const gone = store.create({ title: "Gone" }, "x\n");
  assert.throws(() => whileSaving(() => fs.rmSync(at(gone.path)), () => store.update(gone.id, { status: "doing" })), /T-0002/);
  assert.equal(fs.existsSync(at(gone.path)), false);
});

test("a file that changes all the time is left alone, and the answer says so", () => {
  const before = read(FILE);
  assert.throws(() => whileSaving((n) => adds(FILE, `Again ${n}.`)(), () => store.update(made.id, { status: "todo" }), Infinity), (e) => e instanceof StoreBusyError && /changed by another program/.test(e.message));
  assert.match(read(FILE), /Again 2\./);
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

test("a whole new text of a note is refused, with and without its time", () => {
  for (const timed of [true, false]) {
    put("inbox/b.md", NOTE);
    const seen = readNote(contentDir, "inbox/b.md");
    assert.throws(() => whileSaving(() => { put("inbox/b.md", `${NOTE}From the editor.\n`); fs.utimesSync(at("inbox/b.md"), new Date(), new Date(Date.now() + 60_000)); },
      () => updateNote(contentDir, "inbox/b.md", { body: "Only mine." }, timed ? seen.mtime : undefined)), /changed since it was read/);
    assert.match(read("inbox/b.md"), /From the editor\./);
  }
});

test("what is saved while the rename waits for a busy file stays", () => {
  const { renameSync } = fs;
  let tries = 0;
  withFs({ renameSync: (from, to) => {
    if (String(to).endsWith(path.basename(FILE)) && !tries++) {
      adds(FILE, "While it waited.")();
      throw Object.assign(new Error("busy"), { code: "EPERM" });
    }
    renameSync(from, to);
  } }, () => store.update(made.id, { status: "doing" }));
  assert.ok(tries >= 2);
  assert.match(read(FILE), /status: doing[^]*While it waited\./);
});

test("what is saved between two reads of the same change stays", () => {
  const { readFileSync, statSync } = fs;
  /** Saves right after the first look at the file, whichever of the two it is. */
  const afterFirstLook = (id: string, save: () => void, go: () => unknown) => {
    let looks = 0;
    const look = (f: unknown) => { if (String(f).endsWith(path.basename(id)) && !looks++) save(); };
    withFs({
      readFileSync: ((...args: Parameters<typeof readFileSync>) => { const got = readFileSync(...args); look(args[0]); return got; }) as typeof readFileSync,
      statSync: ((...args: Parameters<typeof statSync>) => { const got = statSync(...args); look(args[0]); return got; }) as typeof statSync,
    }, go);
  };
  const task = store.create({ title: "Twice" }, "x\n");
  const save = () => fs.appendFileSync(at(task.path), "Between.\n");
  afterFirstLook(task.path, save, () => store.update(task.id, { status: "doing" }));
  assert.match(read(task.path), /status: doing[^]*Between\./);
  assert.throws(() => afterFirstLook(task.path, () => fs.appendFileSync(at(task.path), "And again.\n"), () => store.update(task.id, { body: "Only mine.\n" })), TaskConflictError);
  assert.match(read(task.path), /Between\.\nAnd again\./);
  put("inbox/c.md", NOTE);
  const seen = readNote(contentDir, "inbox/c.md");
  assert.throws(() => afterFirstLook("inbox/c.md", () => { fs.appendFileSync(at("inbox/c.md"), "Between.\n"); fs.utimesSync(at("inbox/c.md"), new Date(), new Date(Date.now() + 60_000)); },
    () => updateNote(contentDir, "inbox/c.md", { body: "Only mine." }, seen.mtime)), /changed since it was read/);
  assert.match(read("inbox/c.md"), /Between\./);
});

/** Runs `go`; the file holds `half` when it is read for the first time, and `then` right after that look. */
function whileHalfSaved(id: string, half: string | Buffer, then: () => void, go: () => unknown): void {
  const { readFileSync } = fs;
  let n = 0;
  fs.writeFileSync(at(id), half);
  withFs({ readFileSync: ((...args: Parameters<typeof readFileSync>) => {
    const got = readFileSync(...args);
    if (String(args[0]).endsWith(path.basename(id)) && ++n === 1) then();
    return got;
  }) as typeof readFileSync }, go);
  assert.ok(n, "the editor had its turn");
}

test("a paragraph for the end waits when an editor saves between the two looks, and the same call works later", () => {
  const task = store.create({ title: "Paragraph" }, "One.\n");
  const adding = () => store.update(task.id, (t: { body: string }) => ({ body: `${t.body.trimEnd()}\n\nFrom an agent.\n` }));
  const whole = read(task.path);
  // Its whole text, or the first part of it: nobody can tell which.
  for (const saved of [`${whole}From the editor.\n`, whole.slice(0, whole.indexOf("ne."))]) {
    assert.throws(() => whileHalfSaved(task.path, whole, () => fs.writeFileSync(at(task.path), saved), adding), StoreBusyError);
    assert.equal(read(task.path), saved);
  }
  fs.writeFileSync(at(task.path), `${whole}From the editor.\n`);
  adding();
  assert.match(read(task.path), /One\.\nFrom the editor\.\n\nFrom an agent\.\n$/);
  assert.equal(read(task.path).match(/From an agent/g)!.length, 1);
  // Notes that don't look at the editor's are still refused, given as they are or by a function.
  for (const patch of [{ body: "Only mine.\n" }, () => ({ body: "Only mine.\n" })]) {
    assert.throws(() => whileHalfSaved(task.path, read(task.path), adds(task.path, "Once more."), () => store.update(task.id, patch)), TaskConflictError);
    assert.match(read(task.path), /From an agent\.[^]*Once more\.\n$/);
  }
});

test("an answer that is saved while its task's file is being saved is not called unsaved", () => {
  const task = store.create({ title: "Asked" }, "One.\n"), stateDir = path.join(root, ".dodd");
  const q = askDecision(stateDir, { question: "Go on?", options: ["yes", "no"], asked_by: { kind: "task", ref: task.id } }, { resolveTask: taskResolver(store) });
  const answering = () => answerAndDeliver(store, stateDir, q.id, "yes");
  assert.throws(() => whileHalfSaved(task.path, read(task.path), adds(task.path, "From the editor."), answering), (e: Error) => e instanceof StoreBusyError && /the task was not changed/.test(e.message) && !/nothing was saved/.test(e.message));
  assert.equal(getDecision(stateDir, q.id)!.answer!.choice, "yes");
  answering();
  assert.match(read(task.path), /From the editor\.\n\n\*\*Answered /);
});

test("a change with a version is refused when the second look isn't that version, also if the old text is back a moment later", () => {
  const { wait } = Atomics;
  for (const patch of [{ status: "doing" }, { body: "Only mine.\n" }]) {
    const task = store.create({ title: "In parts" }, "One.\nTwo.\n"), whole = read(task.path), cut = whole.indexOf("Two.");
    let fd = -1;
    // Through the file it has opened, like an editor: a part, by the next run all of the old text, and its own line at the end.
    Atomics.wait = (() => { fs.writeSync(fd, whole.slice(cut)); return "timed-out"; }) as typeof wait;
    try {
      assert.throws(() => whileHalfSaved(task.path, whole, () => { fd = fs.openSync(at(task.path), "w"); fs.writeSync(fd, whole.slice(0, cut)); }, () => store.update(task.id, patch, revisionOf(task))), TaskConflictError);
    } finally {
      Atomics.wait = wait;
      fs.writeSync(fd, "From the editor.\n");
      fs.closeSync(fd);
    }
    assert.match(read(task.path), /One\.\n[^]*From the editor\.\n$/);
  }
});

/** Runs `go`; when it waits for its new look at a file (`any`: at any wait), the editor writes `next`. */
function editorGoesOn(id: string, next: string, go: () => unknown, any = false): void {
  const { wait } = Atomics;
  let n = 0;
  Atomics.wait = ((...args: Parameters<typeof wait>) => {
    if (args[3] !== 100 && !any) return wait(...args);
    n++;
    fs.writeFileSync(at(id), next);
    return "timed-out";
  }) as typeof wait;
  try {
    go();
  } finally {
    Atomics.wait = wait;
    assert.equal(n, 1, "one new look");
  }
}

test("a file that an editor has saved by half is never written, and the same call works later", () => {
  const task = store.create({ title: "Half \u00fc" }, "One.\nTwo.\n");
  const whole = read(task.path), later = `${whole}From the editor.\n`;
  const halves = { "no closing line": whole.slice(0, whole.indexOf("status")), "a quote left open": whole.replace(/title: .*/, 'title: "Ha'), empty: "", "half a letter": Buffer.from(whole).subarray(0, Buffer.from(whole).indexOf(0xc3) + 1) };
  const scoped = openTaskStore({ contentDir, stateDir: path.join(root, ".dodd"), scopedReads: true });
  const patches = [{ status: "doing" }, { body: "Only mine.\n" }, (t: { body: string }) => ({ body: `${t.body.trimEnd()}\nAdded.\n` })];
  for (const [what, half] of Object.entries(halves)) {
    // By the second look it holds everything, only the header, or the header and a part of the notes: nobody can tell which.
    for (const next of [later, whole.slice(0, whole.indexOf("One.")), whole.slice(0, whole.indexOf("Two."))]) {
      for (const by of [store, scoped]) {
        for (const patch of patches) {
          fs.writeFileSync(at(task.path), half);
          assert.throws(() => editorGoesOn(task.path, next, () => by.update(task.id, patch)), StoreBusyError, what);
          assert.equal(read(task.path), next, what);
        }
      }
    }
    // One that stays like this is refused as before, and nothing is written.
    fs.writeFileSync(at(task.path), half);
    assert.throws(() => store.update(task.id, { status: "doing" }), /can't be read|isn't saved as UTF-8/, what);
    assert.deepEqual(fs.readFileSync(at(task.path)), Buffer.from(half), what);
  }
  // Half saved between the read and the write of one update: the same.
  const half = () => fs.writeFileSync(at(task.path), halves["no closing line"]);
  fs.writeFileSync(at(task.path), whole);
  assert.throws(() => editorGoesOn(task.path, later, () => whileSaving(half, () => store.update(task.id, { status: "doing" }))), StoreBusyError);
  assert.equal(read(task.path), later);
  // Emptied right after the first read: the header that is there by the next look is not taken for the whole file.
  const header = whole.slice(0, whole.indexOf("One."));
  assert.throws(() => editorGoesOn(task.path, header, () => whileHalfSaved(task.path, whole, () => fs.writeFileSync(at(task.path), ""), () => store.update(task.id, { status: "doing" })), true), StoreBusyError);
  assert.equal(read(task.path), header);
  fs.writeFileSync(at(task.path), later);
  store.update(task.id, { status: "doing" });
  assert.match(read(task.path), /status: doing[^]*Two\.\nFrom the editor\.\n$/);
});

test("a note that an editor has just emptied waits for its new text", () => {
  // The editor empties the file while Dodd writes, and fills it right before Dodd's third look, or never.
  const whileEmptied = (id: string, fills: boolean, go: () => unknown) => {
    const { readFileSync } = fs;
    let looks = -1;
    whileSaving(() => { fs.writeFileSync(at(id), ""); looks = 0; }, () => withFs({ readFileSync: ((...args: Parameters<typeof readFileSync>) => {
      if (fills && String(args[0]).endsWith(path.basename(id)) && looks >= 0 && looks++ === 2) fs.writeFileSync(at(id), `${NOTE}New text.\n`);
      return readFileSync(...args);
    }) as typeof readFileSync }, go));
  };
  const moves: [string, (id: string) => string][] = [
    ["inbox/d.md", (id) => archiveNote(contentDir, id, { reason: "done" })],
    ["inbox/e.md", (id) => updateNote(contentDir, id, { name: `${path.basename(id, ".md")}-new` }).id],
    ["inbox/triaged/2026-12/f.md", (id) => unarchiveNote(contentDir, id)],
  ];
  for (const [id, go] of moves) {
    put(id, NOTE);
    let to = "";
    whileEmptied(id, true, () => { to = go(id); });
    assert.match(read(to), /Call Ann\.\nNew text\./, id);
    assert.equal(fs.existsSync(at(id)), false);
    fs.rmSync(at(to));
    put(id, NOTE);
    const before = fs.readdirSync(contentDir, { recursive: true }).length;
    assert.throws(() => whileEmptied(id, false, () => go(id)), StoreBusyError, id);
    assert.equal(fs.readdirSync(contentDir, { recursive: true }).length, before, "no copy stays");
  }
});

test("a note that is emptied while its task is written is not archived empty", () => {
  put("inbox/g.md", NOTE);
  const { warning, tasks } = whileSaving(() => fs.writeFileSync(at("inbox/g.md"), ""), () => triageNote(store, contentDir, "inbox/g.md", [{ fields: { title: "Call Ann" } }]));
  assert.match(warning!, /^The note is still in the Inbox/);
  put("inbox/g.md", `${NOTE}New text.\n`);
  const again = triageNote(store, contentDir, "inbox/g.md", [{ fields: { title: "Call Ann" } }]);
  assert.deepEqual(again.tasks.map((t) => t.id), tasks.map((t) => t.id), "no second task");
  assert.match(read(again.archivedAs), /Call Ann\.\nNew text\./);
});

test("a note that stays empty after its task was written makes no second task", () => {
  put("inbox/h.md", NOTE.replace("---\n", "---\ncaptured: 2026-12-01T10:00:00.000Z\n"));
  const inputs = [{ fields: { title: "Call Ben" } }];
  const first = whileSaving(() => fs.writeFileSync(at("inbox/h.md"), ""), () => triageNote(store, contentDir, "inbox/h.md", inputs));
  assert.match(first.warning!, /no second task is made/);
  const again = triageNote(store, contentDir, "inbox/h.md", inputs);
  assert.deepEqual(again.tasks.map((t) => t.id), first.tasks.map((t) => t.id));
  assert.equal(again.warning, undefined);
});

test("a task that moves to a project takes one number, however often it is written", () => {
  store.addProject({ key: "ATLAS", name: "Atlas" });
  const moved = store.create({ title: "Moves" }, "x\n");
  assert.equal(whileSaving((n) => adds(moved.path, `Line ${n}.`)(), () => store.update(moved.id, { project: "ATLAS" }), 3).key, "ATLAS-1");
  assert.equal(store.create({ title: "Next", project: "ATLAS" }, "").key, "ATLAS-2");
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
