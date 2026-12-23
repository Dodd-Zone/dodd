import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { answerDecision, answerPreconditionOf, askDecision, claimAnswer, claimWithdrawal, DecisionConflictError, DecisionFilesystemError, DecisionPartialWriteError, getDecision, listDecisions, markDelivered, shownQuestionDigest, withdrawDecision, type Decision } from "./decisions.ts";

const [, , mode, childState, childId] = process.argv;
if (mode) {
  if (mode === "crash-mirror" || mode === "crash-repair") {
    const target = mode === "crash-mirror" ? join(childState, "decisions", `${childId}.json`) : join(childState, "decisions", `${childId}.revs`, "1.delivered");
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => { if (to === target) process.kill(process.pid, "SIGKILL"); rename(from, to); }; syncBuiltinESMExports();
  }
  if (mode === "crash-marker") {
    const link = fs.linkSync;
    fs.linkSync = (from, to) => { link(from, to); if (String(to).endsWith(".delivered")) process.kill(process.pid, "SIGKILL"); }; syncBuiltinESMExports();
  }
  if (mode === "crash-marker" || mode === "crash-repair") { markDelivered(childState, [getDecision(childState, childId)!]); process.exit(2); }
  try {
    claimAnswer(childState, childId, { expected: "unanswered", requestId: "child-request", choice: "no" });
    console.log("saved");
  } catch (error) {
    if ((error as { errcode?: number }).errcode === 5) console.log("busy");
    else if (error instanceof DecisionConflictError) console.log("conflict");
    else throw error;
  }
} else {
  const root = fs.mkdtempSync(join(tmpdir(), "dodd-numbered-")), stateDir = join(root, ".dodd");
  const ask = (kind: "job" | "session" | "task" = "session") => askDecision(stateDir, { question: "Ship on Friday?", options: ["yes", "no"], allow_other: false, asked_by: { kind, ref: "fixture" } });
  const file = (q: Decision) => join(stateDir, "decisions", `${q.id}.json`);
  const revs = (q: Decision) => join(stateDir, "decisions", `${q.id}.revs`);
  const marker = (q: Decision) => join(revs(q), `${q.answer!.rev}.delivered`);
  const save = (q: Decision, requestId = "fixture-request", choice = "yes") => claimAnswer(stateDir, q.id, { expected: answerPreconditionOf(q), requestId, choice });
  const read = (q: Decision) => getDecision(stateDir, q.id)!;
  const rename = fs.renameSync, link = fs.linkSync, write = fs.writeSync, readFile = fs.readFileSync;
  const restore = () => { fs.renameSync = rename; fs.linkSync = link; fs.writeSync = write; fs.readFileSync = readFile; syncBuiltinESMExports(); };
  try {
    const legacy = ask();
    const before = fs.readFileSync(file(legacy));
    getDecision(stateDir, legacy.id); listDecisions(stateDir); assert.equal(fs.existsSync(revs(legacy)), false);
    assert.ok(before.equals(fs.readFileSync(file(legacy))));
    const old = answerDecision(stateDir, legacy.id, "no");
    assert.equal(fs.existsSync(revs(legacy)), false);
    const r1 = save(old);
    markDelivered(stateDir, [old]); assert.equal(read(r1).delivered_at, undefined);
    const legacyMirror = { ...old, delivered_at: new Date().toISOString() };
    fs.writeFileSync(file(old), JSON.stringify(legacyMirror));
    assert.equal(read(r1).answer!.rev, 1); assert.equal(read(r1).delivered_at, undefined);
    assert.throws(() => answerDecision(stateDir, old.id, "yes"), DecisionConflictError);
    assert.throws(() => withdrawDecision(stateDir, old.id), DecisionConflictError);
    assert.throws(() => save(ask("task")));
    for (const input of [{ choice: "yes" }, { expected: "unanswered", choice: "yes" }, { expected: "r:9007199254740992:" + "0".repeat(64), requestId: "valid-request", choice: "yes" }]) assert.throws(() => claimAnswer(stateDir, ask().id, input));
    const request = { expected: answerPreconditionOf(old), requestId: "fixture-request", choice: "yes" };
    const claimBytes = fs.readFileSync(join(revs(r1), "1"));
    assert.equal(claimAnswer(stateDir, r1.id, request).answer!.rev, 1);
    assert.ok(claimBytes.equals(fs.readFileSync(join(revs(r1), "1"))));
    assert.throws(() => claimAnswer(stateDir, r1.id, { ...request, choice: "no" }), DecisionConflictError);
    const r2 = save(read(r1), "second-request", "no");
    assert.throws(() => claimAnswer(stateDir, r1.id, request), DecisionConflictError);
    for (const snapshot of [r1, { ...r2, answer: { ...r2.answer!, rev: undefined } }, { ...r2, answer: { ...r2.answer!, choice: "yes" } }]) markDelivered(stateDir, [snapshot]);
    assert.equal(read(r2).delivered_at, undefined);
    markDelivered(stateDir, [r2]); assert.ok(read(r2).delivered_at);
    const withdraw = { expected: answerPreconditionOf(r2), requestId: "withdraw-request", reason: "no longer needed" };
    const done = claimWithdrawal(stateDir, r2.id, withdraw);
    assert.equal(done.answer!.rev, 3); assert.ok(done.withdrawn); assert.ok(done.delivered_at);
    assert.equal(claimWithdrawal(stateDir, r2.id, withdraw).answer!.rev, 3);
    assert.throws(() => save(r2, "stale-answer"), DecisionConflictError);
    console.log("PASS dormant/no migration, exact legacy identity, explicit claims, retries, supersession and withdrawal");

    const change = (q: Decision, more: object) => fs.writeFileSync(file(q), JSON.stringify({ ...JSON.parse(fs.readFileSync(file(q), "utf8")), ...more }));
    for (const more of [{ question: "Drop it on Friday?" }, { options: ["yes", "never"] }, { options: ["no", "maybe"] }, { allow_other: true }, { context: "It can't be undone." }, { references: ["docs/other.md"] }, { sessions: ["another"] }, { asked_by: { kind: "job", ref: "fixture" } }]) {
      const asked = ask(), bound = { expected: "unanswered", requestId: "shown-request", shown: shownQuestionDigest(asked) };
      change(asked, more);
      for (const act of [() => claimAnswer(stateDir, asked.id, { ...bound, choice: "yes" }), () => claimWithdrawal(stateDir, asked.id, { ...bound, reason: "dismissed" })]) assert.throws(act, DecisionConflictError, JSON.stringify(more));
      assert.equal(fs.existsSync(revs(asked)), false, "nothing is written");
    }
    const asked = ask(), bound = { expected: "unanswered", requestId: "shown-request", shown: shownQuestionDigest(asked), choice: "yes" };
    assert.throws(() => claimAnswer(stateDir, asked.id, { ...bound, shown: "x" }));
    const given = claimAnswer(stateDir, asked.id, bound);
    assert.equal(given.answer!.rev, 1);
    assert.ok(!fs.readFileSync(join(revs(given), "1"), "utf8").includes("shown\":"), "the claim's format stays as it was");
    change(given, { question: "Something else?" });
    assert.equal(claimAnswer(stateDir, asked.id, bound).answer!.rev, 1, "the same request again is the same answer");
    assert.throws(() => claimAnswer(stateDir, asked.id, { ...bound, requestId: "another-request" }), DecisionConflictError);
    const unbound = ask();
    change(unbound, { question: "Something else?" });
    assert.equal(save(unbound).answer!.rev, 1, "without `shown` only the answer state counts, as before");
    console.log("PASS an answer or a withdrawal applies to the question as it was shown");

    const corrupt = save(ask()); markDelivered(stateDir, [corrupt]);
    const good = JSON.parse(fs.readFileSync(marker(corrupt), "utf8"));
    for (const bad of ["", "{", JSON.stringify({ ...good, at: "not-a-date" }), JSON.stringify({ ...good, rev: 2 }), JSON.stringify({ ...good, id: legacy.id }), JSON.stringify({ ...good, claim_digest: "0".repeat(64) }), JSON.stringify({ rev: 1, at: good.at })]) {
      fs.writeFileSync(marker(corrupt), bad);
      assert.equal(read(corrupt).delivered_at, undefined);
      assert.ok(listDecisions(stateDir, { undelivered: true }).some(q => q.id === corrupt.id));
      markDelivered(stateDir, [corrupt]); assert.ok(read(corrupt).delivered_at);
    }
    fs.writeFileSync(marker(corrupt), "{");
    const failure = new Error("fixture publication failure");
    fs.renameSync = (from, to) => { if (to === marker(corrupt)) throw failure; rename(from, to); }; syncBuiltinESMExports();
    assert.throws(() => markDelivered(stateDir, [corrupt]), error => error === failure); restore();
    assert.equal(read(corrupt).delivered_at, undefined); markDelivered(stateDir, [corrupt]); assert.ok(read(corrupt).delivered_at);
    assert.ok(fs.readdirSync(revs(corrupt)).some(name => name.includes(".damaged-")));
    const damaged = save(ask()); fs.writeFileSync(join(revs(damaged), "2"), "{");
    assert.equal(read(damaged).answer, undefined); assert.equal(read(damaged).damaged!.rev, 2);
    assert.ok(listDecisions(stateDir, { open: true }).some(q => q.id === damaged.id));
    assert.equal(save(read(damaged), "repair-request").answer!.rev, 3);
    const schemaQ = save(ask()), schemaFile = join(revs(schemaQ), "1"), validClaim = JSON.parse(fs.readFileSync(schemaFile, "utf8"));
    for (const bad of [{ ...validClaim, schema: 2 }, { ...validClaim, id: legacy.id }, { ...validClaim, rev: 2 }, { ...validClaim, at: "bad" }, { ...validClaim, expected: "unanswered", rev: 2 }, { ...validClaim, requestId: undefined }, { ...validClaim, choice: " " }, { ...validClaim, extra: true }]) {
      fs.writeFileSync(schemaFile, JSON.stringify(bad)); assert.equal(read(schemaQ).answer, undefined); assert.equal(read(schemaQ).damaged!.rev, 1);
      markDelivered(stateDir, [schemaQ]); assert.equal(fs.existsSync(marker(schemaQ)), false);
    }
    console.log("PASS strict marker identity/schema, corruption, failed repair and safe reentry; damaged top claim remains reserved");

    const partial = ask();
    const partialInput = { expected: "unanswered", requestId: "partial-request", choice: "yes" };
    fs.renameSync = (from, to) => { if (to === file(partial)) throw failure; rename(from, to); }; syncBuiltinESMExports();
    assert.throws(() => claimAnswer(stateDir, partial.id, partialInput), error => error instanceof DecisionPartialWriteError && error.decision.answer?.rev === 1); restore();
    assert.equal(read(partial).answer!.rev, 1); assert.equal(claimAnswer(stateDir, partial.id, partialInput).answer!.rev, 1);
    const unsupported = ask(); fs.linkSync = () => { throw Object.assign(new Error("fixture no links"), { code: "ENOTSUP" }); }; syncBuiltinESMExports();
    assert.throws(() => save(unsupported), DecisionFilesystemError); restore();
    assert.equal(read(unsupported).answer, undefined); assert.equal(fs.existsSync(join(revs(unsupported), "1")), false); save(unsupported);
    const short = ask(); fs.writeSync = (() => 0) as typeof fs.writeSync; syncBuiltinESMExports();
    assert.throws(() => save(short), /no progress/); restore(); assert.equal(read(short).answer, undefined);
    fs.writeSync = ((fd: number, bytes: Buffer, offset: number, length: number) => write(fd, bytes, offset, Math.min(3, length))) as typeof fs.writeSync; syncBuiltinESMExports();
    save(short); restore(); assert.equal(read(short).answer!.rev, 1);
    const race = ask();
    const child = () => { const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "claim", stateDir, race.id], { encoding: "utf8", timeout: 15_000, windowsHide: true }); assert.ifError(r.error); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
    let raced = false;
    fs.linkSync = (from, to) => { if (to === join(revs(race), "1")) { raced = true; assert.equal(child(), "busy"); } link(from, to); }; syncBuiltinESMExports();
    save(race); restore(); assert.ok(raced); assert.equal(child(), "conflict");
    console.log("PASS claim/mirror partial publication, no-hard-link refusal, short writes and real competing process");

    const crash = (mode: string, q: Decision) => {
      const result = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), mode, stateDir, q.id], { encoding: "utf8", timeout: 15_000, windowsHide: true });
      assert.ifError(result.error);
      assert.ok(result.signal === "SIGKILL" || (process.platform === "win32" && result.status === 1), JSON.stringify(result));
    };
    const killedClaim = ask(); crash("crash-mirror", killedClaim);
    assert.equal(read(killedClaim).answer!.rev, 1); assert.equal(read(killedClaim).delivered_at, undefined);
    assert.equal(claimAnswer(stateDir, killedClaim.id, { expected: "unanswered", requestId: "child-request", choice: "no" }).answer!.rev, 1);
    const killedMarker = save(ask()); crash("crash-marker", killedMarker);
    assert.ok(read(killedMarker).delivered_at);
    const markerBytes = fs.readFileSync(marker(killedMarker)); markDelivered(stateDir, [killedMarker]); assert.ok(markerBytes.equals(fs.readFileSync(marker(killedMarker))));
    fs.writeFileSync(marker(killedMarker), "{"); crash("crash-repair", killedMarker);
    assert.equal(read(killedMarker).delivered_at, undefined); markDelivered(stateDir, [killedMarker]); assert.ok(read(killedMarker).delivered_at);
    console.log("PASS killed writers after claim publication, after marker publication and before damaged-marker repair; lock and snapshot reentry");

    // Timings are observations, not flaky wall-clock gates. Assert the stronger
    // invariant: neither legacy nor numbered unrelated rows read any marker.
    for (const numbered of [false, true]) {
      const bench = join(root, numbered ? "numbered" : "legacy"), dir = join(bench, "decisions"); fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < 1000; i++) {
        const id = `Q-bench${String(i).padStart(6, "0")}`, q = { id, question: "Queue fixture?", options: ["yes", "no"], allow_other: false, asked_by: { kind: "session", ref: "other" }, created: "2026-12-01T00:00:00.000Z" };
        fs.writeFileSync(join(dir, `${id}.json`), JSON.stringify({ ...q, answer: { choice: "yes", at: q.created } }));
        if (numbered) { const rd = join(dir, `${id}.revs`); fs.mkdirSync(rd); fs.writeFileSync(join(rd, "1"), JSON.stringify({ schema: 1, id, rev: 1, kind: "answer", choice: "yes", at: q.created, expected: "unanswered", requestId: "bench-request" })); fs.writeFileSync(join(rd, "1.delivered"), "{"); }
      }
      let markerReads = 0;
      fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...args: unknown[]) => { if (String(file).endsWith(".delivered")) markerReads++; return (readFile as Function)(file, ...args); }) as typeof fs.readFileSync; syncBuiltinESMExports();
      const times = [];
      for (let i = 0; i < 3; i++) { const start = performance.now(); assert.equal(listDecisions(bench, { undelivered: true, asked_by: { kind: "job", ref: "fixture" } }).length, 0); times.push(Math.round(performance.now() - start)); }
      restore(); assert.equal(markerReads, 0);
      console.log(JSON.stringify({ queue: numbered ? "numbered" : "legacy", rows: 1000, ms: times, markerReads }));
    }
  } finally { restore(); fs.rmSync(root, { recursive: true, force: true }); }
}
