// Numbered task answers reach their task once, as an immutable record beside its
// comments, and only for the current revision. Real child processes compete,
// crash between the record and its marker, and write comments the old way.
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { loadSqlite } from "@dodd/core-lib/scheduler-lease";
import { addComment, listComments } from "./comments.ts";
import { answerDecision, answerPreconditionOf, askDecision, claimAnswer, claimWithdrawal, getDecision, listDecisions, taskResolver, type Decision } from "./decisions.ts";
import { openTaskStore } from "./store.ts";
import { answersDirOf, deliverPendingTaskAnswers, deliverTaskAnswer, deliverTaskAnswersFor, deliveryHooks } from "./task-delivery.ts";
import { StoreBusyError, withStoreWrite } from "./write-lock.ts";

const self = fileURLToPath(import.meta.url);
const [, , mode, childState, childContent, childId, startAt] = process.argv;
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
if (mode === "deliver" || mode === "crash-before-marker") {
  if (startAt) {
    // Start together, and hold the window between "no record yet" and publishing
    // open, so every child would see no record if the lock did not serialize them.
    sleep(Number(startAt) - Date.now());
    deliveryHooks.beforePublish = () => sleep(150);
  }
  if (mode === "crash-before-marker") {
    const link = fs.linkSync;
    fs.linkSync = (from, to) => { if (String(to).endsWith(".delivered")) process.kill(process.pid, "SIGKILL"); link(from, to); }; syncBuiltinESMExports();
  }
  for (;;) {
    try {
      console.log(deliverTaskAnswer({ stateDir: childState, contentDir: childContent }, childId).status);
      break;
    } catch (error) {
      if (!(error instanceof StoreBusyError)) throw error;
    }
  }
} else if (mode === "old-comments") {
  // An older core's comment writer: read-modify-write of <T>.jsonl with no lock at all.
  const file = join(childContent, "tasks", "comments", `${childId}.jsonl`);
  for (let i = 0; i < 15; i++) {
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trimEnd() : "";
    writeFileAtomic(file, `${before ? `${before}\n` : ""}${JSON.stringify({ id: `C-${process.pid}-${i}`, at: new Date().toISOString(), author: { kind: "agent", name: "old" }, text: `old writer ${process.pid} #${i}` })}\n`);
  }
} else {
  const root = fs.mkdtempSync(join(tmpdir(), "dodd-task-delivery-"));
  const stateDir = join(root, ".dodd"), contentDir = join(root, "content"), ctx = { stateDir, contentDir };
  fs.mkdirSync(contentDir, { recursive: true });
  const store = openTaskStore({ stateDir, contentDir });
  const resolveTask = taskResolver(store);
  let n = 0;
  const ask = (ref: string) => askDecision(stateDir, { question: "Ship on Friday?", options: ["yes", "no"], asked_by: { kind: "task", ref } }, { resolveTask });
  const claim = (q: Pick<Decision, "id">, choice = "yes") => claimAnswer(stateDir, q.id, { expected: answerPreconditionOf(getDecision(stateDir, q.id)!), requestId: `delivery-${++n}`, choice }, { resolveTask });
  const records = (taskId: string) => fs.existsSync(answersDirOf(contentDir, taskId)) ? fs.readdirSync(answersDirOf(contentDir, taskId)).filter((f) => f.endsWith(".json")) : [];
  const child = (m: string, id: string, startAt = "") => spawn(process.execPath, [...process.execArgv, self, m, stateDir, contentDir, id, startAt], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const done = (p: ReturnType<typeof child>) => new Promise<string>((resolve, reject) => {
    let out = "", err = "";
    p.stdout!.on("data", (d) => (out += d)); p.stderr!.on("data", (d) => (err += d));
    p.on("exit", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(`child exit ${code}: ${err}`))));
  });
  const pass = (name: string) => console.log(`PASS ${name}`);
  const main = async () => {
    const task = store.create({ title: "Receives answers" });
    addComment(store, contentDir, stateDir, task.id, { text: "before the answer", author: { kind: "me", name: "me" } });

    const q = ask(task.id);
    const r1 = claim(q);
    assert.ok(listDecisions(stateDir, { undelivered: true }).some((x) => x.id === q.id));
    assert.equal(deliverTaskAnswer(ctx, q.id).status, "written");
    const bytes = fs.readFileSync(join(answersDirOf(contentDir, task.id), `${q.id}.r1.json`));
    assert.equal(deliverTaskAnswer(ctx, q.id).status, "delivered");
    assert.ok(bytes.equals(fs.readFileSync(join(answersDirOf(contentDir, task.id), `${q.id}.r1.json`))), "a retry never rewrites the record");
    assert.ok(getDecision(stateDir, q.id)!.delivered_at);
    assert.ok(!listDecisions(stateDir, { undelivered: true }).some((x) => x.id === q.id));
    addComment(store, contentDir, stateDir, task.id, { text: "after the answer", author: { kind: "me", name: "me" } });
    const texts = listComments(contentDir, task.id).map((c) => c.text);
    assert.deepEqual(texts, ["before the answer", `Answered ${q.id}: Ship on Friday? -> yes`, "after the answer"]);
    assert.equal(listComments(contentDir, task.id)[1].decision?.claim_digest, r1.answer!.claim_digest);
    pass("a numbered answer is delivered once, as a record among the task's comments, and settles the question");

    const sup = ask(task.id);
    claim(sup, "no");
    claim(sup, "yes");
    assert.equal(deliverTaskAnswer(ctx, sup.id, { rev: 1 }).status, "superseded");
    assert.deepEqual(records(task.id).filter((f) => f.startsWith(sup.id)), []);
    assert.equal(deliverTaskAnswer(ctx, sup.id).status, "written");
    assert.deepEqual(records(task.id).filter((f) => f.startsWith(sup.id)), [`${sup.id}.r2.json`]);
    const wd = ask(task.id);
    claim(wd);
    claimWithdrawal(stateDir, wd.id, { expected: answerPreconditionOf(getDecision(stateDir, wd.id)!), requestId: "delivery-withdraw", reason: "moved on" });
    assert.equal(deliverTaskAnswer(ctx, wd.id).status, "withdrawn");
    assert.equal(deliverTaskAnswer(ctx, wd.id, { rev: 1 }).status, "superseded");
    const legacy = ask(task.id);
    answerDecision(stateDir, legacy.id, "yes");
    assert.equal(deliverTaskAnswer(ctx, legacy.id).status, "legacy");
    const nobody = ask("ZZZ-404");
    claim(nobody);
    assert.equal(deliverTaskAnswer(ctx, nobody.id).status, "no-task");
    assert.ok(listDecisions(stateDir, { undelivered: true }).some((x) => x.id === nobody.id), "an answer with no task stays pending, never falsely delivered");
    assert.equal(records(task.id).filter((f) => [wd.id, legacy.id].some((id) => f.startsWith(id))).length, 0);
    pass("superseded, withdrawn, legacy and no-task answers are never delivered");

    const race = ask(task.id);
    claim(race);
    const startAt = String(Date.now() + 4000);
    const statuses = (await Promise.all(Array.from({ length: 6 }, () => done(child("deliver", race.id, startAt))))).sort();
    assert.deepEqual(statuses, ["delivered", "delivered", "delivered", "delivered", "delivered", "written"], "exactly one process saw no record and wrote it");
    assert.deepEqual(records(task.id).filter((f) => f.startsWith(race.id)), [`${race.id}.r1.json`]);
    pass("six processes delivering the same answer at once write one record");

    const crash = ask(task.id);
    claim(crash);
    const killed = spawnSync(process.execPath, [...process.execArgv, self, "crash-before-marker", stateDir, contentDir, crash.id], { encoding: "utf8", windowsHide: true });
    assert.notEqual(killed.status, 0);
    assert.deepEqual(records(task.id).filter((f) => f.startsWith(crash.id)), [`${crash.id}.r1.json`]);
    assert.equal(getDecision(stateDir, crash.id)!.delivered_at, undefined, "a record without its marker is still pending");
    assert.deepEqual(deliverPendingTaskAnswers(ctx).map((r) => [r.id, r.status]).filter(([id]) => id === crash.id), [[crash.id, "delivered"]]);
    assert.ok(getDecision(stateDir, crash.id)!.delivered_at);
    assert.equal(listComments(contentDir, task.id).filter((c) => c.decision?.id === crash.id).length, 1);
    pass("a crash between the record and its marker is completed by the next reader, with one record");

    const torn = ask(task.id);
    claim(torn);
    const tornFile = join(answersDirOf(contentDir, task.id), `${torn.id}.r1.json`);
    fs.writeFileSync(tornFile, '{"id":"');
    assert.equal(listComments(contentDir, task.id).filter((c) => c.decision?.id === torn.id).length, 0);
    assert.equal(getDecision(stateDir, torn.id)!.delivered_at, undefined);
    assert.equal(deliverTaskAnswer(ctx, torn.id).status, "written");
    assert.equal(listComments(contentDir, task.id).filter((c) => c.decision?.id === torn.id).length, 1);
    assert.ok(fs.readdirSync(answersDirOf(contentDir, task.id)).some((f) => f.startsWith(`${torn.id}.r1.json.damaged-`)), "the torn bytes are kept beside it");
    const tornMarker = join(stateDir, "decisions", `${torn.id}.revs`, "1.delivered");
    fs.writeFileSync(tornMarker, '{"schema":1,');
    assert.equal(getDecision(stateDir, torn.id)!.delivered_at, undefined, "a truncated marker does not count as delivered");
    assert.equal(deliverTaskAnswer(ctx, torn.id).status, "delivered");
    assert.ok(getDecision(stateDir, torn.id)!.delivered_at);
    pass("a truncated record or marker is pending, shown nowhere, and repaired by the next delivery");

    // After the marker settled it: a damaged or removed record is published again
    // when the task is read, and the answer never counts as delivered without it.
    const later = ask(task.id);
    claim(later);
    deliverTaskAnswer(ctx, later.id);
    const laterFile = join(answersDirOf(contentDir, task.id), `${later.id}.r1.json`);
    fs.writeFileSync(laterFile, '{"id":"');
    assert.equal(listComments(contentDir, task.id).filter((c) => c.decision?.id === later.id).length, 0);
    assert.ok(deliverTaskAnswersFor(ctx, task.id).some((r) => r.id === later.id && r.status === "written"));
    assert.equal(listComments(contentDir, task.id).filter((c) => c.decision?.id === later.id).length, 1);
    fs.unlinkSync(laterFile);
    assert.ok(deliverTaskAnswersFor(ctx, task.id).some((r) => r.id === later.id && r.status === "written"));
    assert.equal(listComments(contentDir, task.id).filter((c) => c.decision?.id === later.id).length, 1);
    assert.equal(deliverTaskAnswer(ctx, later.id).status, "delivered");
    pass("a record damaged or removed after its marker is republished when the task is read");

    // An unreadable question file keeps the pending hint; once repaired the answer arrives.
    const unreadable = ask(task.id);
    claim(unreadable);
    const mirror = join(stateDir, "decisions", `${unreadable.id}.json`), good = fs.readFileSync(mirror);
    fs.writeFileSync(mirror, "{ torn");
    assert.ok(deliverPendingTaskAnswers(ctx).some((r) => r.id === unreadable.id && r.status === "unanswered"));
    assert.ok(fs.existsSync(join(stateDir, "decisions", ".pending-task-delivery", unreadable.id)), "the hint survives");
    fs.writeFileSync(mirror, good);
    assert.ok(deliverPendingTaskAnswers(ctx).some((r) => r.id === unreadable.id && r.status === "written"));
    assert.ok(!fs.existsSync(join(stateDir, "decisions", ".pending-task-delivery", unreadable.id)));
    pass("an unreadable question keeps its pending hint and is delivered after repair");

    // A withdrawal reaches a task that already received an answer, and only then.
    const retract = ask(task.id);
    const delivered = claim(retract);
    deliverTaskAnswer(ctx, retract.id);
    claimWithdrawal(stateDir, retract.id, { expected: answerPreconditionOf(delivered), requestId: "delivery-retract", reason: "no longer needed" });
    assert.ok(deliverPendingTaskAnswers(ctx).some((r) => r.id === retract.id && r.status === "written"));
    const retraction = listComments(contentDir, task.id).filter((c) => c.decision?.id === retract.id).map((c) => c.text);
    assert.deepEqual(retraction, [`Answered ${retract.id}: Ship on Friday? -> yes`, `Withdrew ${retract.id}: Ship on Friday? (no longer needed)`]);
    assert.equal(deliverTaskAnswer(ctx, retract.id).status, "withdrawn");
    pass("a withdrawal after a delivered answer reaches the task once; one never delivered stays silent");

    // An edited record that still parses is not the delivery: it is kept aside and republished.
    const edited = ask(task.id);
    claim(edited);
    deliverTaskAnswer(ctx, edited.id);
    const editedFile = join(answersDirOf(contentDir, task.id), `${edited.id}.r1.json`);
    const original = fs.readFileSync(editedFile);
    fs.writeFileSync(editedFile, original.toString().replace("-> yes", "-> no"));
    assert.ok(deliverTaskAnswersFor(ctx, task.id).some((r) => r.id === edited.id && r.status === "written"));
    assert.ok(fs.readFileSync(editedFile).equals(original));
    pass("an edited but parseable record is republished from the answer");

    // Settled answers with intact records need no lock: reading the task while
    // another process holds the decision lock still succeeds without waiting.
    // Only the time is retried (one stall on a busy machine is not a lock wait, which
    // slows all three). Every attempt's results are checked and every try at a store
    // lock is counted, so a wait in the first attempt alone cannot hide behind a later one.
    const sqlite = loadSqlite()!;
    const held = withStoreWrite(stateDir, "decision", () => {
      const exec = sqlite.DatabaseSync.prototype.exec;
      let lockTries = 0;
      sqlite.DatabaseSync.prototype.exec = function (sql: string) {
        if (sql.includes("BEGIN IMMEDIATE")) lockTries++;
        return exec.call(this, sql);
      };
      try {
        const reads: ReturnType<typeof deliverTaskAnswersFor>[] = [];
        let ms = Infinity;
        for (let attempt = 0; attempt < 3 && ms >= 450; attempt++) {
          const start = performance.now();
          reads.push(deliverTaskAnswersFor(ctx, task.id));
          ms = Math.min(ms, performance.now() - start);
        }
        return { reads, ms, lockTries };
      } finally {
        sqlite.DatabaseSync.prototype.exec = exec;
      }
    });
    assert.ok(held.reads.every((results) => results.length > 5 && results.every((r) => ["delivered", "withdrawn", "no-task"].includes(r.status))), JSON.stringify(held.reads));
    assert.ok(held.ms < 450, `no lock wait: ${Math.round(held.ms)} ms`);
    assert.equal(held.lockTries, 0, "reading settled answers tried a store lock");
    pass("reading a task with settled, intact answers takes no lock");

    // An answer that reaches no task keeps being reported to every reader.
    assert.equal(deliverPendingTaskAnswers(ctx).filter((r) => r.id === nobody.id && r.status === "no-task").length, 1);
    assert.equal(deliverPendingTaskAnswers(ctx).filter((r) => r.id === nobody.id && r.status === "no-task").length, 1);
    pass("a no-task answer stays reported");

    const ignore = fs.readFileSync(join(answersDirOf(contentDir, task.id), ".gitignore"), "utf8");
    const git = spawnSync("git", ["init", "-q", contentDir], { encoding: "utf8" });
    if (git.status === 0) {
      const scratch = [`${answersDirOf(contentDir, task.id)}/.tmp-0f0e`, `${tornFile}.damaged-abc`];
      const checked = spawnSync("git", ["-C", contentDir, "check-ignore", ...scratch], { encoding: "utf8" });
      assert.equal(checked.stdout.trim().split(/\r?\n/).length, 2, checked.stdout + checked.stderr);
      assert.notEqual(spawnSync("git", ["-C", contentDir, "check-ignore", tornFile], { encoding: "utf8" }).status, 0, "records themselves are tracked");
    }
    assert.match(ignore, /\.tmp-\*/);
    pass("staging files and damaged backups stay out of git; records do not");

    const other = store.create({ title: "Old writers" });
    const qs = Array.from({ length: 8 }, () => ask(other.id));
    for (const x of qs) claim(x);
    const writers = [child("old-comments", other.id), child("old-comments", other.id)];
    const deliverers = qs.map((x) => child("deliver", x.id));
    await Promise.all([...writers, ...deliverers].map(done));
    const all = listComments(contentDir, other.id);
    // Only the delivery records are under test: every one survives. The old writers
    // race each other with no lock and may lose each other's lines; all that is sure
    // is that the last write of all holds its own line, some writer's last.
    assert.equal(all.filter((c) => c.decision).length, qs.length);
    assert.ok(all.some((c) => c.author.name === "old" && c.text.endsWith("#14")));
    fs.writeFileSync(join(contentDir, "tasks", "comments", `${other.id}.jsonl`), "");
    assert.equal(listComments(contentDir, other.id).filter((c) => c.decision).length, qs.length, "an old full rewrite of the comments file cannot drop a delivered answer");
    pass("old comment writers running alongside delivery lose no delivered answer");

    // Measured large queue: 1,000 task answers, the last 50 saved but not yet
    // delivered (a crashed dashboard). Readers scan only the pending hints.
    const bench = join(root, "bench"), benchState = join(bench, ".dodd"), dir = join(benchState, "decisions");
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 1000; i++) {
      const id = `Q-bench${String(i).padStart(6, "0")}`, at = "2026-12-01T00:00:00.000Z";
      const claimBytes = `${JSON.stringify({ schema: 1, id, rev: 1, at, expected: "unanswered", requestId: "bench-request", target: "T-0001", kind: "answer", choice: "yes" })}\n`;
      const digest = createHash("sha256").update(claimBytes).digest("hex");
      fs.writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, question: "Queue fixture?", options: ["yes", "no"], allow_other: false, asked_by: { kind: "task", ref: "T-0001" }, task_id: "T-0001", created: at }));
      const rd = join(dir, `${id}.revs`); fs.mkdirSync(rd);
      fs.writeFileSync(join(rd, "1"), claimBytes);
      if (i < 950) fs.writeFileSync(join(rd, "1.delivered"), JSON.stringify({ schema: 1, id, rev: 1, claim_digest: digest, at }));
      else { fs.mkdirSync(join(dir, ".pending-task-delivery"), { recursive: true }); fs.writeFileSync(join(dir, ".pending-task-delivery", id), `${id}\n`); }
    }
    const times: number[] = [], reads: number[] = [], benchCtx = { stateDir: benchState, contentDir: join(bench, "content") };
    const readFile = fs.readFileSync;
    let questionReads = 0;
    fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...args: unknown[]) => { if (String(file).startsWith(dir) && /Q-bench\d+(\.json|\.revs)/.test(String(file))) questionReads++; return (readFile as Function)(file, ...args); }) as typeof fs.readFileSync;
    syncBuiltinESMExports();
    try {
      for (let i = 0; i < 3; i++) {
        questionReads = 0;
        const start = performance.now();
        const results = deliverPendingTaskAnswers(benchCtx);
        times.push(Math.round(performance.now() - start));
        reads.push(questionReads);
        assert.equal(results.filter((r) => r.status === "written").length, i === 0 ? 50 : 0);
      }
    } finally { fs.readFileSync = readFile; syncBuiltinESMExports(); }
    // Cost scales with pending answers, not the queue: the 950 settled ones are never read.
    assert.ok(reads[0] > 0 && reads[0] <= 50 * 10, `first pass read ${reads[0]} question files`);
    assert.deepEqual(reads.slice(1), [0, 0]);
    assert.equal(fs.readdirSync(answersDirOf(benchCtx.contentDir, "T-0001")).filter((f) => f.endsWith(".json")).length, 50);
    assert.equal(listDecisions(benchState, { undelivered: true }).length, 0);
    console.log(JSON.stringify({ queue: "task answers", rows: 1000, pending: 50, ms: times, questionFileReads: reads }));
    pass("a 1,000-answer queue delivers its 50 pending answers once and then has no work");
  };
  main().then(() => fs.rmSync(root, { recursive: true, force: true }), (error) => { console.error(error); process.exitCode = 1; });
}
