import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { answerAndDeliver, answerDecision, askDecision, getDecision, markDelivered, withdrawDecision } from "./decisions.ts";
import { openTaskStore } from "./store.ts";

const [, , mode, childState, childId] = process.argv;
if (mode === "answer" || mode === "withdraw") {
  try {
    if (mode === "answer") answerDecision(childState, childId, "yes");
    else withdrawDecision(childState, childId);
    console.log("saved");
  } catch (error) {
    if ((error as { errcode?: number })?.errcode !== 5) throw error;
    console.log("busy");
  }
} else {
  const root = fs.mkdtempSync(join(tmpdir(), "dodd-decision-write-"));
  const stateDir = join(root, ".dodd");
  const ask = (asked_by: { kind: "job" | "task"; ref: string }) =>
    askDecision(stateDir, { question: "Ship on Friday?", options: ["yes", "no"], asked_by });
  const child = (action: "answer" | "withdraw", id: string) => {
    const result = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), action, stateDir, id],
      { encoding: "utf8", timeout: 15_000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    const q = ask({ kind: "job", ref: "sample-job" });
    const saved = answerDecision(stateDir, q.id, "no", "hold");
    const answer = saved.answer!;
    for (const mismatch of [{ at: "2000-01-01T00:00:00.000Z" }, { choice: "yes" }, { note: "later" }]) {
      markDelivered(stateDir, [{ id: q.id, answer: { ...answer, ...mismatch } }]);
      assert.equal(getDecision(stateDir, q.id)?.delivered_at, undefined);
    }

    const at = Date.now;
    const tick = Date.parse(answer.at);
    try {
      Date.now = () => tick;
      const samePayload = answerDecision(stateDir, q.id, "no", "hold");
      assert.equal(Date.parse(samePayload.answer!.at), tick + 1);
      markDelivered(stateDir, [saved]);
      assert.equal(getDecision(stateDir, q.id)?.delivered_at, undefined);
      const different = answerDecision(stateDir, q.id, "yes");
      const repeats = answerDecision(stateDir, q.id, "no", "hold");
      assert.equal(Date.parse(repeats.answer!.at), tick + 3);
      markDelivered(stateDir, [samePayload, different]);
      assert.equal(getDecision(stateDir, q.id)?.delivered_at, undefined);
    } finally {
      Date.now = at;
    }

    // Pause the acknowledgment after its comparison, just before the atomic
    // rename. Both compatible writers must be blocked for this whole window.
    const current = getDecision(stateDir, q.id)!;
    const file = join(stateDir, "decisions", `${q.id}.json`);
    const rename = fs.renameSync;
    let reached = false;
    try {
      fs.renameSync = (from, to) => {
        if (to === file) {
          reached = true;
          assert.equal(child("answer", q.id), "busy");
          assert.equal(child("withdraw", q.id), "busy");
        }
        rename(from, to);
      };
      syncBuiltinESMExports();
      markDelivered(stateDir, [current]);
    } finally {
      fs.renameSync = rename;
      syncBuiltinESMExports();
    }
    assert.equal(reached, true);
    assert.ok(getDecision(stateDir, q.id)?.delivered_at);
    assert.equal(child("answer", q.id), "saved");
    assert.equal(getDecision(stateDir, q.id)?.answer?.choice, "yes");
    assert.equal(getDecision(stateDir, q.id)?.delivered_at, undefined);
    assert.equal(child("withdraw", q.id), "saved");
    assert.ok(getDecision(stateDir, q.id)?.delivered_at);

    // A pre-fix writer can bypass coordination. Its replacement observed before
    // acknowledgment must still stay pending; arbitrary mixed-version races
    // inside compare/rename remain outside the cooperative guarantee.
    const store = openTaskStore({ stateDir, contentDir: join(root, "content") });
    const task = store.create({ title: "Sample task" });
    const inline = ask({ kind: "task", ref: task.id });
    const update = store.update.bind(store);
    store.update = (...args) => {
      const old = getDecision(stateDir, inline.id)!;
      fs.writeFileSync(join(stateDir, "decisions", `${inline.id}.json`), JSON.stringify({
        ...old, answer: { choice: "yes", note: "replacement", at: new Date(Date.parse(old.answer!.at) + 1).toISOString() },
      }));
      return update(...args);
    };
    const result = answerAndDeliver(store, stateDir, inline.id, "no", "original");
    assert.match(store.get(task.id)!.body, /-> no \(original\)/);
    assert.equal(result.answer?.note, "replacement");
    assert.equal(result.delivered_at, undefined);
    // The same legacy answer sent again (a double submit) saves nothing and adds no second note;
    // a different answer is still a change of answer.
    const plain = openTaskStore({ stateDir, contentDir: join(root, "content") }); // store.update above is patched
    const dupTask = plain.create({ title: "Double submit" });
    const dup = ask({ kind: "task", ref: dupTask.id });
    const first = answerAndDeliver(plain, stateDir, dup.id, "yes", "same");
    assert.ok(first.delivered_at);
    const notes = () => plain.get(dupTask.id)!.body.split("(" + dup.id + ")").length - 1;
    assert.equal(notes(), 1);
    const again = answerAndDeliver(plain, stateDir, dup.id, "yes", " same ");
    assert.deepEqual(getDecision(stateDir, dup.id), first, "a repeat leaves the answer and its delivery untouched");
    assert.deepEqual(again, first);
    assert.equal(notes(), 1, "a repeat adds no second note");
    answerAndDeliver(plain, stateDir, dup.id, "no", "changed");
    assert.equal(notes(), 2, "a different answer is a change and is noted");
    console.log("Decision identity, cross-process writes and legacy task-note handoff passed.");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
