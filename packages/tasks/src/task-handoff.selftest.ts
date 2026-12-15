import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { answerAndDeliver, askDecision, getDecision } from "./decisions.ts";
import { openTaskStore, TaskConflictError } from "./store.ts";

const [, , mode, stateDir, contentDir, id, revision] = process.argv;
if (mode) {
  const store = openTaskStore({ stateDir, contentDir });
  try {
    if (mode === "handoff") answerAndDeliver(store, stateDir, id, "yes", "replacement");
    else store.update(id, { body: "competing edit" }, revision);
    console.log("saved");
  } catch (error) {
    if ((error as { errcode?: number })?.errcode !== 5) throw error;
    console.log("busy");
  }
} else {
  const root = fs.mkdtempSync(join(tmpdir(), "dodd-task-handoff-"));
  const stateDir = join(root, ".dodd"), contentDir = join(root, "content");
  const store = openTaskStore({ stateDir, contentDir });
  const child = (mode: string, id: string, revision = "") => {
    const result = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), mode, stateDir, contentDir, id, revision],
      { encoding: "utf8", timeout: 15_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const ask = (ref: string) => askDecision(stateDir, {
    question: "Ship on Friday?", options: ["yes", "no"], asked_by: { kind: "task", ref },
  });
  const rename = fs.renameSync;
  const update = store.update;
  try {
    const task = store.create({ title: "Competing full handoffs" }, "Original notes");
    const q = ask(task.id);
    let raced = false;
    store.update = (...args) => {
      raced = true;
      assert.equal(child("handoff", q.id), "busy", "a second full handoff must not save and acknowledge an erasable note");
      return update(...args);
    };
    assert.ok(answerAndDeliver(store, stateDir, q.id, "no", "original").delivered_at);
    assert.ok(raced);
    store.update = update;
    assert.equal(child("handoff", q.id), "saved");
    const body = store.get(task.id)!.body;
    assert.match(body.trimStart(), /^Original notes/);
    assert.match(body, /-> no \(original\)/);
    assert.match(body, /-> yes \(replacement\)/);
    assert.equal(getDecision(stateDir, q.id)!.answer!.note, "replacement");
    assert.ok(getDecision(stateDir, q.id)!.delivered_at);
    console.log("PASS two full handoffs contend, retry, and retain both durable notes");

    // A normal task edit can land after the handoff read. Retry from its new
    // revision, preserving the edit instead of replacing it with stale notes.
    const stale = store.create({ title: "Stale task revision" }, "Initial notes");
    const staleQ = ask(stale.id);
    let edited = false;
    store.update = (...args) => {
      if (!edited) { edited = true; update(stale.id, { body: "Newer notes" }); }
      return update(...args);
    };
    assert.ok(answerAndDeliver(store, stateDir, staleQ.id, "yes").delivered_at);
    store.update = update;
    assert.match(store.get(stale.id)!.body.trimStart(), /^Newer notes\s+\*\*Answered/);

    // Hand-written older tasks can have no updated field. An explicitly empty
    // revision still means "the version I read", not an unconditional patch.
    const legacy = store.create({ title: "Older task without a timestamp" }, "Old task notes");
    const legacyPath = join(contentDir, legacy.path);
    fs.writeFileSync(legacyPath, fs.readFileSync(legacyPath, "utf8").replace(/^updated:.*\r?\n/m, ""));
    assert.equal(store.get(legacy.id)!.updated, "");
    const legacyQ = ask(legacy.id);
    edited = false;
    store.update = (...args) => {
      if (!edited) { edited = true; update(legacy.id, { body: "New notes on old task" }); }
      return update(...args);
    };
    assert.ok(answerAndDeliver(store, stateDir, legacyQ.id, "yes").delivered_at);
    store.update = update;
    assert.match(store.get(legacy.id)!.body.trimStart(), /^New notes on old task\s+\*\*Answered/);

    // A cooperative writer must not slip into update's compare/rename window.
    const before = store.get(stale.id)!;
    let atRename = false;
    fs.renameSync = (from, to) => {
      if (to === join(contentDir, before.path)) {
        atRename = true;
        assert.equal(child("edit", stale.id, before.updated), "busy");
      }
      rename(from, to);
    };
    syncBuiltinESMExports();
    update(stale.id, { title: "Changed title" }, before.updated);
    fs.renameSync = rename;
    syncBuiltinESMExports();
    assert.ok(atRename);
    assert.throws(() => update(stale.id, { body: "stale notes" }, before.updated), TaskConflictError);
    const clock = Date.now;
    try {
      const one = store.get(stale.id)!;
      const tick = Date.parse(one.updated);
      Date.now = () => tick;
      const two = update(stale.id, { priority: "p2" }, one.updated);
      assert.notEqual(one.updated, two.updated);
      assert.notEqual(update(stale.id, { priority: "p1" }, two.updated).updated, two.updated);
      assert.throws(() => update(stale.id, { body: "same-tick stale" }, one.updated), TaskConflictError);
    } finally { Date.now = clock; }
    // Older callers may still patch without ifUpdated, including replacing
    // notes intentionally. Fields omitted from their patch stay intact.
    update(stale.id, { body: "Legacy caller notes" });
    assert.equal(store.get(stale.id)!.body.trim(), "Legacy caller notes");
    assert.equal(store.get(stale.id)!.title, "Changed title");
    console.log("PASS task compare/write exclusion, stale revisions and legacy revisionless notes");

    const partial = store.create({ title: "Partial handoff" }, "Before failure");
    const partialQ = ask(partial.id);
    const failure = new Error("fixture task write failed");
    fs.renameSync = (from, to) => {
      if (to === join(contentDir, partial.path)) throw failure;
      rename(from, to);
    };
    syncBuiltinESMExports();
    assert.throws(() => answerAndDeliver(store, stateDir, partialQ.id, "yes"), error => error === failure);
    assert.equal(getDecision(stateDir, partialQ.id)!.delivered_at, undefined);
    assert.equal(store.get(partial.id)!.body.trim(), "Before failure");
    fs.renameSync = rename;
    syncBuiltinESMExports();
    assert.ok(answerAndDeliver(store, stateDir, partialQ.id, "yes").delivered_at);

    const ack = ask(partial.id);
    fs.renameSync = (from, to) => {
      if (to === join(stateDir, "decisions", `${ack.id}.json`) && JSON.parse(fs.readFileSync(from, "utf8")).delivered_at) throw failure;
      rename(from, to);
    };
    syncBuiltinESMExports();
    assert.throws(() => answerAndDeliver(store, stateDir, ack.id, "no", "durable before ack"), error => error === failure);
    assert.match(store.get(partial.id)!.body, /-> no \(durable before ack\)/);
    assert.equal(getDecision(stateDir, ack.id)!.delivered_at, undefined);
    fs.renameSync = rename;
    syncBuiltinESMExports();
    assert.ok(answerAndDeliver(store, stateDir, ack.id, "no", "durable before ack").delivered_at);
    assert.match(store.get(partial.id)!.body.trimStart(), /^Before failure/);
    // Sustained task conflicts exhaust the bounded retry without acknowledging.
    const conflictQ = ask(partial.id);
    let conflicts = 0;
    store.update = () => { conflicts++; throw new TaskConflictError(partial.id, "fixture-newer"); };
    assert.throws(() => answerAndDeliver(store, stateDir, conflictQ.id, "yes"), TaskConflictError);
    assert.equal(conflicts, 3);
    assert.equal(getDecision(stateDir, conflictQ.id)!.delivered_at, undefined);
    store.update = update;
    assert.ok(answerAndDeliver(store, stateDir, conflictQ.id, "yes").delivered_at);
    const missing = ask("T-9999");
    assert.equal(answerAndDeliver(store, stateDir, missing.id, "yes").delivered_at, undefined);
    console.log("PASS durable-write-before-ack, partial failure/retry and absent task");
  } finally {
    store.update = update;
    fs.renameSync = rename;
    syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
