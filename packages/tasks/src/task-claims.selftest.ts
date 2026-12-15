// Numbered task answers: which task receives the answer is decided once, at ask
// time when the ref names a task, else by the first claim, and never by a task
// that takes the key later.
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerPreconditionOf, askDecision, claimAnswer, claimWithdrawal, DecisionConflictError, getDecision, listDecisions, taskResolver, type Decision } from "./decisions.ts";
import { TaskValidationError } from "./schema.ts";
import { openTaskStore } from "./store.ts";

const root = fs.mkdtempSync(join(tmpdir(), "dodd-task-claims-"));
const stateDir = join(root, ".dodd"), contentDir = join(root, "content");
fs.mkdirSync(contentDir, { recursive: true });
let passed = 0;
const check = (name: string, run: () => void) => { run(); passed++; console.log(`PASS ${name}`); };
try {
  const store = openTaskStore({ stateDir, contentDir });
  store.addProject({ key: "BIL", name: "Billing" });
  store.addProject({ key: "OPS", name: "Ops" });
  store.addProject({ key: "NEW", name: "Later" });
  const resolveTask = taskResolver(store);
  const ask = (ref: string, bind = true) => askDecision(stateDir, { question: "Ship on Friday?", options: ["yes", "no"], asked_by: { kind: "task", ref } }, bind ? { resolveTask } : {});
  let n = 0;
  const claim = (q: Decision, choice = "yes", withResolver = true) => claimAnswer(stateDir, q.id, { expected: answerPreconditionOf(getDecision(stateDir, q.id)!), requestId: `task-claim-${++n}`, choice }, withResolver ? { resolveTask } : {});
  const revs = (q: Decision) => join(stateDir, "decisions", `${q.id}.revs`);

  check("a key is bound at ask time; the task keeps the answer after its key changes", () => {
    const first = store.create({ title: "First", project: "BIL" });
    assert.equal(first.key, "BIL-1");
    const q = ask("BIL-1");
    assert.equal(q.task_id, first.id);
    store.update(first.id, { project: "OPS" }, store.get(first.id)!.updated);
    assert.equal(resolveTask("BIL-1"), null, "fixture: the old key names no task now");
    assert.equal(claim(q).answer!.task_id, first.id);
    assert.equal(claim(q, "no").answer!.task_id, first.id, "r2 keeps r1's task");
  });

  check("an unresolved key binds to no task, now and after a task takes it", () => {
    const q = ask("NEW-1");
    assert.equal(q.task_id, null);
    const later = store.create({ title: "Later", project: "NEW" });
    assert.equal(later.key, "NEW-1");
    assert.equal(claim(q).answer!.task_id, null);
    assert.equal(claim(q, "no").answer!.task_id, null);
    const withdrawn = claimWithdrawal(stateDir, q.id, { expected: answerPreconditionOf(getDecision(stateDir, q.id)!), requestId: "task-withdraw-1", reason: "moved on" });
    assert.equal(withdrawn.answer!.task_id, null);
  });

  check("a question an older Dodd asked binds at its first claim, then keeps that task", () => {
    const now = store.create({ title: "Named now", project: "OPS" });
    const q = ask(now.key!, false);
    assert.equal("task_id" in q, false);
    assert.throws(() => claim(q, "yes", false), TaskValidationError, "no store, no guess");
    assert.equal(fs.existsSync(revs(q)), false);
    assert.equal(claim(q).answer!.task_id, now.id);
    store.update(now.id, { project: "BIL" }, store.get(now.id)!.updated);
    store.create({ title: "Took the old key", project: "OPS" });
    assert.equal(claim(q, "no", false).answer!.task_id, now.id, "later claims need no resolver and ignore the new holder");
  });

  check("an unreadable store at ask time fails the ask; nothing is left to bind later", () => {
    const before = listDecisions(stateDir).length;
    assert.throws(() => askDecision(stateDir, { question: "Ship?", options: ["yes", "no"], asked_by: { kind: "task", ref: "NEW-2" } }, { resolveTask: () => { throw new Error("settings unreadable"); } }), /settings unreadable/);
    assert.equal(listDecisions(stateDir).length, before);
  });

  check("an older Dodd's question never binds to a task created after it was asked", () => {
    const q = ask("NEW-9", false);
    const later = store.create({ title: "Created after the question", project: "NEW" });
    assert.ok(later.created > q.created);
    assert.equal(resolveTask(later.key!), later.id);
    assert.equal(resolveTask(later.key!, q.created), null);
    const byKey = askDecision(stateDir, { question: "Ship?", options: ["yes", "no"], asked_by: { kind: "task", ref: later.key! } });
    // Pretend the question is older than the task: an older Dodd asked it before the task existed.
    const file = join(stateDir, "decisions", `${byKey.id}.json`);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), created: q.created }));
    assert.equal(claim(byKey).answer!.task_id, null);
    assert.equal(claim(q).answer!.task_id, null);
  });

  check("a stale mirror rewrite cannot move the target; the claim is authoritative", () => {
    const t = store.create({ title: "Mirror", project: "OPS" });
    const q = ask(t.id);
    const r1 = claim(q);
    const file = join(stateDir, "decisions", `${q.id}.json`);
    const { task_id: _gone, ...stale } = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...stale, task_id: "T-9999", answer: { choice: "no", at: new Date().toISOString() } }));
    const read = getDecision(stateDir, q.id)!;
    assert.equal(read.answer!.task_id, t.id);
    assert.equal(read.answer!.claim_digest, r1.answer!.claim_digest);
    assert.equal(claim(q, "no").answer!.task_id, t.id);
  });

  check("stale and superseded task claims conflict; an exact retry returns the saved answer", () => {
    const t = store.create({ title: "Retry", project: "OPS" });
    const q = ask(t.id);
    const request = { expected: "unanswered", requestId: "task-retry-0001", choice: "yes" };
    const r1 = claimAnswer(stateDir, q.id, request, { resolveTask });
    assert.deepEqual(claimAnswer(stateDir, q.id, request, { resolveTask }), r1);
    assert.throws(() => claimAnswer(stateDir, q.id, { ...request, choice: "no" }, { resolveTask }), DecisionConflictError);
    assert.throws(() => claimAnswer(stateDir, q.id, { ...request, requestId: "task-retry-0002" }, { resolveTask }), DecisionConflictError);
    claimAnswer(stateDir, q.id, { expected: answerPreconditionOf(r1), requestId: "task-retry-0003", choice: "no" }, { resolveTask });
    assert.throws(() => claimAnswer(stateDir, q.id, request, { resolveTask }), DecisionConflictError, "a superseded retry never overwrites r2");
    assert.equal(getDecision(stateDir, q.id)!.answer!.choice, "no");
  });

  check("a task claim without a target, or a job claim with one, is damaged, never delivered", () => {
    const write = (q: Decision, extra: object) => {
      fs.mkdirSync(revs(q), { recursive: true });
      fs.writeFileSync(join(revs(q), "1"), `${JSON.stringify({ schema: 1, id: q.id, rev: 1, at: new Date().toISOString(), expected: "unanswered", requestId: "hand-written", kind: "answer", choice: "yes", ...extra })}\n`);
    };
    const task = ask(store.create({ title: "Damaged", project: "OPS" }).id);
    write(task, {});
    const job = askDecision(stateDir, { question: "Run?", options: ["yes", "no"], asked_by: { kind: "job", ref: "fixture" } });
    write(job, { target: null });
    for (const q of [task, job]) {
      const read = getDecision(stateDir, q.id)!;
      assert.equal(read.answer, undefined);
      assert.equal(read.damaged?.rev, 1);
      assert.ok(listDecisions(stateDir, { open: true }).some((x) => x.id === q.id));
    }
    assert.equal(claimAnswer(stateDir, task.id, { expected: answerPreconditionOf(getDecision(stateDir, task.id)!), requestId: "task-repair-01", choice: "no" }, { resolveTask }).answer!.rev, 2);
  });
  check("a damaged highest claim keeps the earlier claim's task, never re-resolving the ref", () => {
    const first = store.create({ title: "Earlier target", project: "BIL" });
    const q = ask(first.key!, false); // an older Dodd's question: bound only by its claims
    claim(q);
    fs.writeFileSync(join(revs(q), "2"), "{ torn");
    store.update(first.id, { project: "OPS" }, store.get(first.id)!.updated);
    const repaired = claimAnswer(stateDir, q.id, { expected: answerPreconditionOf(getDecision(stateDir, q.id)!), requestId: "task-damaged-top", choice: "no" }, { resolveTask });
    assert.equal(repaired.answer!.rev, 3);
    assert.equal(repaired.answer!.task_id, first.id);
  });

  check("a later revision's time never precedes an earlier one's, even if the clock steps back", () => {
    const q = ask(store.create({ title: "Clock", project: "OPS" }).id);
    const future = new Date(Date.now() + 3_600_000).toISOString();
    fs.mkdirSync(revs(q), { recursive: true });
    fs.writeFileSync(join(revs(q), "1"), `${JSON.stringify({ schema: 1, id: q.id, rev: 1, at: future, expected: "unanswered", requestId: "future-clock", target: q.task_id, kind: "answer", choice: "yes" })}\n`);
    const r2 = claim(q, "no");
    assert.ok(r2.answer!.at > future, `${r2.answer!.at} after ${future}`);
  });

  check("a missing or unreadable created time fails closed", () => {
    const t = store.create({ title: "Old enough", project: "OPS" });
    assert.equal(resolveTask(t.id, "not a time"), null);
    assert.equal(resolveTask(t.id, ""), null);
    for (const loose of ["2099", "x 2099", "1", "2099-01-01", "2099-01-01T00:00:00+04:00"]) assert.equal(resolveTask(t.id, loose), null, loose);
    assert.equal(resolveTask(t.id, "2099-01-01T00:00:00.000Z"), t.id);
    const q = ask(t.id, false);
    const file = join(stateDir, "decisions", `${q.id}.json`);
    const { created: _c, ...noCreated } = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...noCreated, created: "garbage" }));
    assert.equal(claim(q).answer!.task_id, null);
  });

  check("an earlier target is found across a large revision gap without counting down", () => {
    const t = store.create({ title: "Gap", project: "OPS" });
    const q = ask(t.id);
    claim(q);
    fs.writeFileSync(join(revs(q), "5000000"), "{ torn");
    const start = performance.now();
    const next = claim(q, "no");
    assert.equal(next.answer!.rev, 5000001);
    assert.equal(next.answer!.task_id, t.id);
    assert.ok(performance.now() - start < 2000);
  });

  check("one question's unreadable store does not hide the others", () => {
    const bad = ask(store.create({ title: "Bad store", project: "OPS" }).id);
    const good = ask(store.create({ title: "Good store", project: "OPS" }).id);
    fs.mkdirSync(revs(bad), { recursive: true });
    fs.writeFileSync(join(revs(bad), "007"), ""); // an unsupported revision filename
    assert.throws(() => getDecision(stateDir, bad.id));
    const open = listDecisions(stateDir, { open: true }).map((x) => x.id);
    assert.ok(open.includes(good.id) && !open.includes(bad.id));
  });
  console.log(`${passed} task claim checks passed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
