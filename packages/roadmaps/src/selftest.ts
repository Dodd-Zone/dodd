import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { askDecision, claimAnswer, getDecision, openTaskStore, taskResolver } from "@dodd/tasks";
import { hasProof } from "./proof.ts";
import { auditRoadmaps, countsAsWaiting, getRoadmap, listRoadmaps, roadmapReader, roadmapsBriefLine, sumWaiting, syncRoadmap, tallyWaiting, updateRoadmapStep, waitingText } from "./index.ts";

const ws = mkdtempSync(join(tmpdir(), "dodd-roadmaps-test-"));
const contentDir = join(ws, "content");
const stateDir = join(ws, ".dodd");
mkdirSync(contentDir, { recursive: true });
mkdirSync(stateDir, { recursive: true });

try {
  const store = openTaskStore({ contentDir, stateDir });
  const t1 = store.create({ title: "Done task", status: "done", owner: "ai", project: "META" });
  const t2 = store.create({ title: "Open umbrella", status: "doing", owner: "ai", project: "META" });
  const t3 = store.create({ title: "Still open single", status: "doing", owner: "me", project: "META" });

  const rmDir = join(contentDir, "roadmaps", "2026-test-program");
  mkdirSync(join(rmDir, "streams"), { recursive: true });

  writeFileSync(
    join(rmDir, "README.md"),
    `---\ntype: roadmap\ntitle: Test Program\nstatus: active\n---\n\n# Test Program\n`,
  );

  writeFileSync(
    join(rmDir, "streams", "alpha.yaml"),
    `stream: alpha
title: Alpha stream
updated: "2026-11-24T10:00:00Z"
owner_actions:
  - title: Approve cutover
    task: ${t3.id}
    why: blocks phase 2
phases:
  - id: "1"
    title: Foundation
    items:
      - step: "1.1"
        title: Closed task auto-reconciles
        status: doing
        task: ${t1.id}
      - step: "1.2"
        title: Umbrella step done while umbrella open
        status: done
        task: ${t2.id}
      - step: "1.3"
        title: Umbrella step doing
        status: doing
        task: ${t2.id}
      - step: "1.4"
        title: Single task marked done prematurely
        status: done
        task: ${t3.id}
`,
  );

  const summaries = listRoadmaps(contentDir, stateDir);
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].title, "Test Program");
  assert.equal(summaries[0].streamCount, 1);
  assert.equal(summaries[0].waitingCount, 1);
  // 1.1 (closed task vs doing) + 1.4 (single open task vs done) = 2 drifts; 1.2 (umbrella) is NOT flagged.
  assert.equal(summaries[0].driftCount, 2);

  const detail = getRoadmap(contentDir, stateDir, "2026-test-program");
  assert.ok(detail);
  const items = detail.streams[0].phases[0].items;
  assert.equal(items[0].effectiveStatus, "done");
  assert.ok(items[0].drift?.includes(t1.id));
  assert.equal(items[1].drift, undefined);
  assert.ok(items[3].drift?.includes(t3.id));
  assert.equal(detail.counts.done, 3);
  assert.equal(detail.counts.doing, 1);
  assert.equal(detail.counts.total, 4);

  assert.equal(getRoadmap(contentDir, stateDir, "../escape"), null);

  // Path traversal in roadmap.yaml streams[].file must be blocked
  const travDir = join(contentDir, "roadmaps", "2026-traversal-check");
  mkdirSync(travDir, { recursive: true });
  writeFileSync(
    join(travDir, "roadmap.yaml"),
    `title: Traversal Check\nstreams:\n  - file: ../../.env\n`,
  );
  const trav = getRoadmap(contentDir, stateDir, "2026-traversal-check");
  assert.ok(trav);
  assert.ok(trav.streams[0]?.error?.includes("escapes"));

  // Custom markdown sections (inline + file + traversal guard) and taskKey on waitingOnOwner
  writeFileSync(join(rmDir, "notes.md"), "### Linked Notes\n\n- Verified **file** section.\n");
  writeFileSync(
    join(rmDir, "roadmap.yaml"),
    `title: Test Program
sections:
  - title: Inline Summary
    content: "Hello **world**"
  - title: External Notes
    file: notes.md
    open: false
  - title: Escaping Section
    file: ../../.env
streams:
  - file: streams/alpha.yaml
`,
  );
  const withSec = getRoadmap(contentDir, stateDir, "2026-test-program");
  assert.ok(withSec);
  assert.equal(withSec.sections.length, 3);
  assert.equal(withSec.sections[0].open, true);
  assert.ok(withSec.sections[0].markdown.includes("Hello **world**"));
  assert.equal(withSec.sections[1].open, false);
  assert.ok(withSec.sections[1].markdown.includes("Linked Notes"));
  assert.ok(withSec.sections[2].error?.includes("escapes"));
  assert.equal(withSec.waitingOnOwner[0]?.taskKey, t3.key);
  {
    // The answer buttons send the state the page shows: unanswered, or the actual
    // damaged revision (never a hard-coded 0 that would always conflict).
    const ask = () => askDecision(stateDir, { question: "Cut over now?", options: ["yes", "no"], asked_by: { kind: "task", ref: t3.id } }, { resolveTask: taskResolver(store) });
    const open = ask(), damaged = ask();
    const revs = join(stateDir, "decisions", `${damaged.id}.revs`);
    mkdirSync(revs, { recursive: true });
    writeFileSync(join(revs, "1"), "{ torn");
    const offered = (id: string) => getRoadmap(contentDir, stateDir, "2026-test-program")!.waitingOnOwner.find((w) => w.decisionId === id)?.decisionExpected;
    assert.equal(offered(open.id), "unanswered");
    // A question asked by a stream step's task waits in that stream: the stream card, the register and the
    // brief all count it with the owner action (one tally), never "0 waiting on you" above the question.
    const rm = getRoadmap(contentDir, stateDir, "2026-test-program")!;
    assert.equal(rm.waitingOnOwner.find((w) => w.decisionId === open.id)?.streamId, "alpha");
    assert.deepEqual(tallyWaiting(rm.waitingOnOwner, "alpha"), { actions: 1, decisions: 2, total: 3 });
    assert.equal(waitingText(tallyWaiting(rm.waitingOnOwner, "alpha")), "1 action and 2 decisions for you");
    assert.equal(waitingText(tallyWaiting(rm.waitingOnOwner, "no-such-stream")), "nothing waiting on you");
    const listed = listRoadmaps(contentDir, stateDir).find((r) => r.slug === "2026-test-program")!;
    assert.deepEqual(listed.waiting, { actions: 1, decisions: 2, total: 3 });
    assert.equal(listed.waitingCount, 3);
    const expected = offered(damaged.id)!;
    assert.match(expected, /^damaged:1:[a-f0-9]{64}$/);
    assert.equal(claimAnswer(stateDir, damaged.id, { expected, requestId: "roadmap-click-1", choice: "yes" }).answer?.rev, 2);
    assert.equal(getDecision(stateDir, damaged.id)!.answer?.task_id, t3.id);
    assert.equal(offered(damaged.id), undefined, "an answered question leaves the page");
    // A question bound to no task when asked is never placed under a task that holds its ref now.
    const unbound = ask();
    const file = join(stateDir, "decisions", `${unbound.id}.json`);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), task_id: null }));
    assert.equal(offered(unbound.id), undefined);
  }
  assert.equal(withSec.status, "active");
  assert.equal(summaries[0].streams[0]?.title, "Alpha stream");

  // Derived status: draft when all todo, complete when all done
  const draftDir = join(contentDir, "roadmaps", "2026-draft-rm");
  mkdirSync(draftDir, { recursive: true });
  writeFileSync(
    join(draftDir, "roadmap.yaml"),
    `title: Draft Roadmap\nphases:\n  - id: "1"\n    title: P1\n    items:\n      - title: Not started\n        status: todo\n`,
  );
  assert.equal(getRoadmap(contentDir, stateDir, "2026-draft-rm")?.status, "draft");

  const doneDir = join(contentDir, "roadmaps", "2026-done-rm");
  mkdirSync(doneDir, { recursive: true });
  writeFileSync(
    join(doneDir, "roadmap.yaml"),
    `title: Done Roadmap\nphases:\n  - id: "1"\n    title: P1\n    items:\n      - title: Finished\n        status: done\n`,
  );
  assert.equal(getRoadmap(contentDir, stateDir, "2026-done-rm")?.status, "complete");

  // A blocked step becomes ready when its blocking task or dependency closes (derived; the file is not rewritten).
  {
    // A registered project gives its tasks keys (META-1), which a blocker may name.
    writeFileSync(join(contentDir, "tasks", "settings.yaml"), "projects:\n  - key: META\n    name: Meta\n");
    const blocker = store.create({ title: "Vendor approval", status: "waiting", owner: "me", project: "META" });
    const other = store.create({ title: "Second approval", status: "todo", owner: "me", project: "META" });
    const rdDir = join(contentDir, "roadmaps", "2026-ready-rm");
    mkdirSync(join(rdDir, "streams"), { recursive: true });
    const streamFile = join(rdDir, "streams", "main.yaml");
    writeFileSync(
      streamFile,
      `stream: main
title: Main
phases:
  - id: "1"
    title: Gate
    items:
      - step: "1.1"
        title: Prepare the cutover
        status: todo
        task: ${other.id}
      - step: "1.2"
        title: Cut over
        status: blocked
        blocked_by: [${blocker.id}]
      - step: "1.3"
        title: Announce
        status: blocked
        depends_on: ["1.1"]
      - step: "1.4"
        title: Two blockers
        status: blocked
        blocked_by: [${blocker.id}, ${other.key}]
      - step: "1.5"
        title: Typo in the blocker
        status: blocked
        blocked_by: [T-9999]
      - step: "1.6"
        title: Blocked with no declared blocker
        status: blocked
      - step: "1.7"
        title: Already started
        status: doing
        blocked_by: [${blocker.id}]
`,
    );
    const text = readFileSync(streamFile, "utf8");
    assert.ok(other.key, "the second task has a project key");
    const items = () => getRoadmap(contentDir, stateDir, "2026-ready-rm")!.streams[0].phases[0].items;
    const byStep = (step: string) => items().find((i) => i.step === step)!;
    assert.ok(!items().some((i) => i.ready), "nothing is ready while its blockers are open");
    assert.equal(byStep("1.2").effectiveStatus, "blocked");
    assert.equal(byStep("1.2").blockers?.[0].resolved, false);
    assert.equal(getRoadmap(contentDir, stateDir, "2026-ready-rm")!.readyCount, 0);

    store.update(blocker.id, { status: "done" });
    assert.equal(byStep("1.2").ready, true, "the blocking task closed");
    assert.equal(byStep("1.2").effectiveStatus, "todo", "a step stored as blocked reports todo once ready");
    assert.equal(byStep("1.2").blockers?.[0].resolved, true);
    assert.equal(byStep("1.3").ready, undefined, "a dependency step that is not done keeps its dependents blocked");
    assert.equal(byStep("1.4").ready, undefined, "one open blocker among two keeps the step blocked");
    assert.equal(byStep("1.5").ready, undefined, "an unknown blocker never releases a step");
    assert.equal(byStep("1.6").ready, undefined, "a blocked step with no declared blocker is not ready");
    assert.equal(byStep("1.7").ready, undefined, "a started step is not reported ready");
    assert.equal(listRoadmaps(contentDir, stateDir).find((r) => r.slug === "2026-ready-rm")!.readyCount, 1);
    assert.equal(getRoadmap(contentDir, stateDir, "2026-ready-rm")!.streams[0].readyCount, 1);

    store.update(other.id, { status: "done" });
    assert.equal(byStep("1.3").ready, true, "the dependency step is done through its closed task");
    assert.equal(byStep("1.4").ready, true, "a task key resolves and both blockers are closed");
    assert.equal(getRoadmap(contentDir, stateDir, "2026-ready-rm")!.readyCount, 3);
    assert.equal(readFileSync(streamFile, "utf8"), text, "readiness is derived: the stream file is not rewritten");
  }

  // Review findings: unquoted numbers, invalid entries, self-references, ambiguous ids, task keys in
  // `task:`, and the roadmap's status once its only blocked step is released.
  {
    const gate = store.create({ title: "Gate task", status: "todo", owner: "me", project: "META" });
    const closedLinked = store.create({ title: "Linked by key", status: "done", owner: "me", project: "META" });
    const closedSelf = store.create({ title: "Same id as a step", status: "done", owner: "me" });
    assert.ok(closedLinked.key, "a registered project gives a key");
    const dir = join(contentDir, "roadmaps", "2026-review-rm");
    mkdirSync(join(dir, "streams"), { recursive: true });
    writeFileSync(join(dir, "README.md"), `---\ntype: roadmap\ntitle: Review\n---\n`);
    writeFileSync(
      join(dir, "streams", "a.yaml"),
      `stream: a
title: A
phases:
  - id: "1"
    title: P
    items:
      - step: 1.1
        title: One point one
        status: done
      - step: 1.10
        title: One point ten
        status: todo
      - step: 1.2
        title: Unquoted step
        status: todo
      - step: 2.1
        title: Gate and an unquoted step
        status: blocked
        blocked_by: [${gate.id}, 1.2]
      - step: 2.2
        title: Names 1.10, not 1.1
        status: blocked
        blocked_by: [1.10]
      - step: 2.3
        title: Gate and an invalid entry
        status: blocked
        blocked_by: [${gate.id}, {x: 1}]
      - id: ${closedSelf.id}
        title: Names itself, a closed task has the same id
        status: blocked
        blocked_by: [${closedSelf.id}]
      - step: 2.5
        title: Duplicate id in two other streams
        status: blocked
        depends_on: [dup]
      - step: 2.6
        title: Qualified ref
        status: blocked
        depends_on: ["b:dup"]
      - step: 2.7
        title: Linked by a lower-case key
        status: todo
        task: ${closedLinked.key!.toLowerCase()}
`,
    );
    writeFileSync(join(dir, "streams", "b.yaml"), `stream: b\ntitle: B\nphases:\n  - id: "1"\n    title: P\n    items:\n      - id: dup\n        title: Done dup\n        status: done\n`);
    writeFileSync(join(dir, "streams", "c.yaml"), `stream: c\ntitle: C\nphases:\n  - id: "1"\n    title: P\n    items:\n      - id: dup\n        title: Open dup\n        status: todo\n`);
    const rm = () => getRoadmap(contentDir, stateDir, "2026-review-rm")!;
    const step = (s: string) => rm().streams.find((x) => x.id === "a")!.phases[0].items.find((i) => i.step === s || i.id === s)!;

    store.update(gate.id, { status: "done" });
    const s21 = step("2.1");
    assert.equal(s21.blockers?.map((b) => b.ref).join(), `${gate.id},1.2`, "an unquoted 1.2 is kept as a step ref");
    assert.equal(s21.ready, undefined, "an unquoted step that is not done keeps the step blocked after the task closes");
    assert.equal(step("1.10").title, "One point ten", "an unquoted step 1.10 keeps its trailing zero");
    assert.equal(step("2.2").ready, undefined, "blocked_by 1.10 names step 1.10 (todo), not step 1.1 (done)");
    const s23 = step("2.3");
    assert.equal(s23.ready, undefined, "an invalid blocker entry never releases a step");
    assert.equal(s23.blockers?.find((b) => b.kind === "unknown")?.reason, "is not a step or task reference");
    const self = step(closedSelf.id);
    assert.equal(self.ready, undefined, "a step that names itself is not released by a closed task with the same id");
    assert.equal(self.blockers?.[0].reason, "names this step itself");
    const s25 = step("2.5");
    assert.equal(s25.ready, undefined, "an id two other streams share is ambiguous: the step stays blocked");
    assert.match(s25.blockers?.[0].reason ?? "", /matches 2 steps/);
    assert.equal(step("2.6").ready, true, "<stream>:<step> picks one of the duplicates");
    const s27 = step("2.7");
    assert.equal(s27.effectiveStatus, "done", "a closed task linked by its key in any case marks the step done");
    assert.equal(s27.linkedTask?.id, closedLinked.id);
    const missing = () => auditRoadmaps(contentDir, stateDir).filter((p) => p.slug === "2026-review-rm" && p.kind === "missing-task").map((p) => p.taskId);
    assert.deepEqual(missing(), [], "Health finds the task that the page finds");
    const streamA = join(dir, "streams", "a.yaml"), asWritten = readFileSync(streamA, "utf8");
    writeFileSync(streamA, asWritten.replace(`task: ${closedLinked.key!.toLowerCase()}`, "task: T-9998"));
    assert.deepEqual(missing(), ["T-9998"], "and still names one that is missing");
    writeFileSync(streamA, asWritten);
    const twin = join(contentDir, "tasks", "T-9002-twin.md");
    writeFileSync(twin, `---\nid: T-9002\nkey: ${closedLinked.key}\ntitle: Same key\nstatus: todo\nowner: me\n---\n`);
    assert.equal(step("2.7").linkedTask, undefined, "a key that two tasks carry is neither's");
    const said = auditRoadmaps(contentDir, stateDir).find((p) => p.slug === "2026-review-rm" && p.kind === "missing-task")?.message ?? "";
    assert.ok(said.includes(`2 tasks have that key (${closedLinked.id}, T-9002)`), `Health names both tasks: ${said}`);
    rmSync(twin);

    // Round 2: a query stream that lists a closed task does not make that task's blocker ambiguous, and a
    // step id with a colon resolves as written unless a different <stream>:<step> also matches.
    {
      const closedGate = store.create({ title: "Closed gate in a query", status: "done", owner: "me", labels: ["rd2-query"] });
      const qdir = join(contentDir, "roadmaps", "2026-review2-rm");
      mkdirSync(join(qdir, "streams"), { recursive: true });
      writeFileSync(join(qdir, "README.md"), `---\ntype: roadmap\ntitle: Review 2\n---\n`);
      writeFileSync(
        join(qdir, "streams", "main.yaml"),
        `stream: main
title: Main
phases:
  - id: "1"
    title: P
    items:
      - id: "qa:signoff"
        title: Literal colon id
        status: done
      - step: "w1"
        title: Waits on a closed task a query also lists
        status: blocked
        blocked_by: [${closedGate.id}]
      - step: "w2"
        title: Waits on a literal colon id
        status: blocked
        blocked_by: ["qa:signoff"]
      - step: "w3"
        title: Waits on a colon id that is also <stream>:<step>
        status: blocked
        blocked_by: ["rel:ship"]
      - id: "rel:ship"
        title: Literal rel:ship
        status: done
`,
      );
      writeFileSync(join(qdir, "streams", "query.yaml"), `stream: query\ntitle: Query\nquery:\n  labels: [rd2-query]\n  includeClosed: true\n`);
      writeFileSync(join(qdir, "streams", "rel.yaml"), `stream: rel\ntitle: Rel\nphases:\n  - id: "1"\n    title: P\n    items:\n      - id: ship\n        title: Rel ship\n        status: done\n`);
      const rm2 = getRoadmap(contentDir, stateDir, "2026-review2-rm")!;
      assert.ok(rm2.streams.find((x) => x.id === "query")!.phases[0].items.some((i) => i.id === closedGate.id), "the query stream lists the closed task");
      const st = (s: string) => rm2.streams.find((x) => x.id === "main")!.phases[0].items.find((i) => i.step === s || i.id === s)!;
      assert.equal(st("w1").ready, true, `a closed task's blocker is not ambiguous because a query stream lists it: ${JSON.stringify(st("w1").blockers)}`);
      assert.equal(st("w1").blockers?.[0].kind, "task");
      assert.equal(st("w2").ready, true, `a literal step id with a colon resolves: ${JSON.stringify(st("w2").blockers)}`);
      assert.equal(st("w3").ready, undefined, "a ref that is both a literal id and a different <stream>:<step> stays blocked");
      assert.match(st("w3").blockers?.[0].reason ?? "", /names both step rel:ship and step ship in stream rel/);
    }

    // Status: a roadmap whose only blocked step is released stays active.
    const solo = join(contentDir, "roadmaps", "2026-solo-rm");
    mkdirSync(solo, { recursive: true });
    const soloGate = store.create({ title: "Solo gate", status: "todo", owner: "me" });
    writeFileSync(join(solo, "roadmap.yaml"), `title: Solo\nphases:\n  - id: "1"\n    title: P\n    items:\n      - title: Waits\n        status: blocked\n        blocked_by: [${soloGate.id}]\n      - title: Later\n        status: todo\n`);
    assert.equal(getRoadmap(contentDir, stateDir, "2026-solo-rm")!.status, "active");
    store.update(soloGate.id, { status: "done" });
    assert.equal(getRoadmap(contentDir, stateDir, "2026-solo-rm")!.readyCount, 1);
    assert.equal(getRoadmap(contentDir, stateDir, "2026-solo-rm")!.status, "active", "releasing the only blocked step keeps the roadmap active");
    assert.equal(listRoadmaps(contentDir, stateDir).find((r) => r.slug === "2026-solo-rm")!.status, "active");
    assert.match(roadmapsBriefLine(listRoadmaps(contentDir, stateDir)), /\d+ steps? ready/, "the brief line counts ready steps");
  }

  // updateRoadmapStep, syncRoadmap, and auditRoadmaps
  const upd = updateRoadmapStep({
    contentDir,
    stateDir,
    slug: "2026-test-program",
    streamId: "alpha",
    stepId: "1.3",
    status: "done",
    note: "Updated via MCP helper. Proof: opened the page",
  });
  assert.equal(upd.updated, true);
  const alphaFile = join(rmDir, "streams", "alpha.yaml");
  const beforeRefusal = readFileSync(alphaFile, "utf8");
  for (const note of [undefined, "Merged in #12", "Waterproof: yes", "Proof:  ", "No proof: nobody has tried it", "Needs proof: TBD", "Proof: none yet", "Proof: TBD", "Proof: pending release", "Proof: not yet", "Proof: not checked by anyone", "Proof: -", "Not proof: merged", "**Proof:** pending release", "Proof: `none`", "Proof: not released", "Proof: awaiting release", "Proof: missing", "Proof: no", "Proof: pending release of 0.64.1 next week", "Proof: https://example.com/pull/1"]) {
    assert.throws(
      () => updateRoadmapStep({ contentDir, stateDir, slug: "2026-test-program", streamId: "alpha", stepId: "1.1", status: "done", note }),
      /needs proof/, `done without proof is refused: ${note}`,
    );
  }
  assert.equal(readFileSync(alphaFile, "utf8"), beforeRefusal, "a refused update writes nothing");
  for (const note of ["Proof: opened the page", "Proof: pending release. Released; Proof: installed and opened", "Proof: pending list is empty, checked in the page", "Proof: TODO page shows 3 rows, opened it", "Proof:\n40 of 40 tests pass", "**Proof:** opened it", "Proof: pending tab shows 3", "Proof: no errors in 40 runs", "Proof: https://example.com/x opened, 3 rows"]) {
    assert.equal(hasProof(note), true, `real proof counts: ${note}`);
  }
  const synced = syncRoadmap({ contentDir, stateDir, slug: "2026-test-program" });
  assert.equal(synced.updatedCount, 1); // step 1.1 had closed task t1 while stream said doing
  const afterSync = getRoadmap(contentDir, stateDir, "2026-test-program")!.streams[0].phases[0].items;
  assert.equal(afterSync[0].status, "done");
  assert.equal(afterSync[0].unproven, true, "a task that closed does not prove its step");
  assert.equal(afterSync[2].unproven, undefined, "a note with Proof: does");

  // Dropped is neither done nor open: no count treats it as progress, and it releases nothing by itself.
  {
    const dropped = store.create({ title: "Dropped task", status: "dropped", owner: "ai", project: "META" });
    const dir = join(contentDir, "roadmaps", "2026-dropped");
    const file = join(dir, "roadmap.json");
    mkdirSync(dir, { recursive: true });
    const items = [
      { step: "1", title: "Its task was dropped", status: "doing", task: dropped.id },
      { step: "2", title: "An older sync wrote done", status: "done", task: dropped.id },
      { step: "3", title: "Done on its own proof", status: "done", task: dropped.id, note: "Proof: tried it" },
      { step: "4", title: "Dropped by hand", status: "dropped" },
      { step: "5", title: "Waits on a dropped step", status: "blocked", blocked_by: ["1"] },
      { step: "6", title: "Waits on a dropped task", status: "todo", blocked_by: [dropped.id] },
    ];
    writeFileSync(file, JSON.stringify({ title: "Dropped", phases: [{ id: "1", title: "One", items }] }));
    const read = () => getRoadmap(contentDir, stateDir, "2026-dropped")!;
    const rm = read();
    const got = rm.streams[0].phases[0].items;
    assert.deepEqual(got.map((i) => i.effectiveStatus), ["dropped", "dropped", "done", "dropped", "blocked", "todo"]);
    assert.deepEqual([rm.counts.done, rm.counts.dropped, rm.counts.total, rm.counts.pct], [1, 3, 3, 33]);
    assert.equal(rm.driftCount, 2, "steps 1 and 2 disagree with their dropped task");
    assert.equal(rm.unprovenCount, 0);
    assert.ok(!got[4].ready && !got[5].ready);
    for (const i of [4, 5]) assert.match(got[i].blockers![0].reason!, /was dropped/);
    assert.equal(rm.status, "active");

    assert.deepEqual(syncRoadmap({ contentDir, stateDir, slug: "2026-dropped" }), { updatedCount: 2, remainingDrifts: 0 });
    assert.deepEqual(read().streams[0].phases[0].items.map((i) => i.status), ["dropped", "dropped", "done", "dropped", "blocked", "todo"]);

    // Every way a step and its task can disagree is a drift, or is settled by the step's own proof. Never silent.
    {
      const at = { contentDir, stateDir, slug: "2026-dropped" };
      const lone = (status: string, task: string, extra: object = {}) => ({ step: "1", title: "Lone", status, task, ...extra });
      const put = (...steps: object[]) => writeFileSync(file, JSON.stringify({ title: "Dropped", phases: [{ id: "1", title: "One", items: steps }] }));
      const seen = () => read().streams[0].phases[0].items.map((i) => [i.effectiveStatus, i.drift?.replace(/T-\d+/, "T") ?? null]);
      const t = store.create({ title: "Changes its mind", owner: "ai", project: "META" });
      const task = (status: string) => store.update(t.id, { status });
      const dropped = "but this step is dropped: mark it done with proof, or remove the task from it";
      const reopened = ["dropped", "The plan says dropped, but task T is still doing"];
      const finished = ["dropped", `Task T is done, ${dropped}`];
      const two = { ...lone("doing", t.id), step: "2", title: "Shares it" };
      const proven = lone("done", t.id, { note: "Proof: tried it" });
      const query = (more: object = {}) => ({ id: "2", title: "Query", query: { project: "META", ...more } });
      // What each step shows when its task is dropped and synced, then reopened, then finished, then reopened again.
      for (const [name, steps, synced, afterReopen, afterFinish, more] of [
        ["one step", [lone("doing", t.id)], 1, [reopened], [finished]],
        ["two steps, both dropped", [lone("doing", t.id), two], 2, [reopened, reopened], [finished, finished]],
        // The finished step speaks for the task only while the task is finished too.
        ["two steps, one done with proof", [proven, two], 1, [["done", null], reopened], [["done", null], ["dropped", null]]],
        ["a step and a query row", [lone("doing", t.id)], 1, [reopened], [finished], query()],
        ["a step and a query row of closed tasks too", [lone("doing", t.id)], 1, [reopened], [finished], query({ includeClosed: true })],
      ] as [string, object[], number, unknown[][], unknown[][], object?][]) {
        const drifts = (rows: unknown[][]) => rows.filter((r) => r[1]).length;
        const putAll = () => writeFileSync(file, JSON.stringify({ title: "Dropped", phases: [{ id: "1", title: "One", items: steps }, ...(more ? [more] : [])] }));
        task("dropped"); putAll();
        assert.deepEqual(syncRoadmap(at), { updatedCount: synced, remainingDrifts: 0 }, name);
        task("doing");
        assert.deepEqual(seen(), afterReopen, `${name}: dropped, then reopened`);
        task("done");
        assert.deepEqual(seen(), afterFinish, `${name}: then finished`);
        assert.deepEqual(syncRoadmap(at), { updatedCount: 0, remainingDrifts: drifts(afterFinish) }, `${name}: a sync does not settle it`);
        task("doing");
        assert.deepEqual(seen(), afterReopen, `${name}: reopened again`);
        assert.equal(read().driftCount, drifts(afterReopen), `${name}: counted`);
      }
      task("done"); put(lone("done", t.id));
      task("dropped");
      assert.deepEqual(seen(), [["dropped", "Task T is dropped, but the plan says done"]], "finished, then dropped");
      put(lone("done", t.id, { note: "Proof: tried it" }));
      assert.deepEqual(seen(), [["done", null]], "finished with its own proof, then dropped");
      task("doing");
      assert.deepEqual(seen(), [["done", "The plan says done, but task T is still doing"]], "finished, then reopened");
      for (const status of ["todo", "done", "dropped"]) {
        put(lone(status, "T-9999"));
        assert.deepEqual(seen(), [[status, null]], "a task that is gone leaves the step as written");
        assert.ok(auditRoadmaps(contentDir, stateDir).some((p) => p.slug === "2026-dropped" && /T-9999/.test(p.message)), `and Health names it: ${status}`);
      }
    }

    // A step dropped by hand stays dropped when the task it shares with another step is done.
    const shared = store.create({ title: "Shared and done", status: "done", owner: "ai", project: "META" });
    const byHand = [
      { step: "1", title: "Its half was done", status: "done", task: shared.id, note: "No proof needed for the spec. Proof: tried it" },
      { step: "2", title: "The other half was dropped", status: "dropped", task: shared.id, note: "Dropped by the owner" },
      { step: "3", title: "Waits on the dropped half", status: "blocked", blocked_by: ["2"] },
    ];
    writeFileSync(file, JSON.stringify({ title: "Dropped", phases: [{ id: "1", title: "One", items: byHand }] }));
    const stored = readFileSync(file, "utf8");
    const kept = read();
    assert.deepEqual(kept.streams[0].phases[0].items.map((i) => i.effectiveStatus), ["done", "dropped", "blocked"]);
    assert.deepEqual([kept.counts.done, kept.counts.total, kept.unprovenCount, kept.driftCount], [1, 2, 0, 0]);
    assert.deepEqual(syncRoadmap({ contentDir, stateDir, slug: "2026-dropped" }), { updatedCount: 0, remainingDrifts: 0 });
    assert.equal(readFileSync(file, "utf8"), stored, "a sync leaves the drop alone");

    writeFileSync(file, JSON.stringify({ title: "Dropped", phases: [{ id: "1", title: "One", items: items.slice(0, 4) }] }));
    assert.equal(read().status, "complete", "nothing is left to do");
    assert.equal(read().streams[0].phases[0].complete, true);

    // A query row is the task itself: it has no note, so it is never asked for proof.
    writeFileSync(file, JSON.stringify({ title: "Query", phases: [{ id: "1", title: "One", query: { project: "META", includeClosed: true } }] }));
    const rows = read().streams[0].phases[0].items;
    assert.equal(rows.find((r) => r.id === dropped.id)?.effectiveStatus, "dropped");
    assert.equal(rows.find((r) => r.id === t1.id)?.effectiveStatus, "done");
    assert.ok(rows.every((r) => !r.unproven));
  }

  // An owner action whose task is closed is not waiting any more: Health names it, no count does.
  {
    const open = store.create({ title: "Still open", owner: "me", project: "META" });
    const closed = store.create({ title: "Closed", status: "done", owner: "me", project: "META" });
    const dir = join(contentDir, "roadmaps", "2026-stale-actions");
    const file = join(dir, "roadmap.json");
    mkdirSync(join(dir, "streams"), { recursive: true });
    const owner_actions = [{ title: "Old", task: closed.id }, { title: "Current", task: open.id }, { title: "No task" }, { title: "Typo", task: "T-9999" }];
    const write = (extra = {}) => writeFileSync(file, JSON.stringify({ title: "Stale actions", owner_actions, ...extra }));
    write();
    writeFileSync(join(dir, "streams", "one.json"), JSON.stringify({
      stream: "one", title: "One",
      owner_actions: [{ title: "Old in a stream", task: closed.key }],
      phases: [{ id: "1", title: "One", items: [{ id: "a", title: "A", status: "doing" }] }],
    }));
    const rm = getRoadmap(contentDir, stateDir, "2026-stale-actions")!;
    assert.deepEqual(rm.waitingOnOwner.map((w) => w.title), ["Current", "No task", "Typo"]);
    assert.deepEqual(rm.staleOwnerActions.map((w) => [w.title, w.streamId, w.taskStatus]), [["Old", undefined, "done"], ["Old in a stream", "one", "done"]]);
    assert.equal(tallyWaiting(rm.waitingOnOwner).actions, 3);
    const stale = () => auditRoadmaps(contentDir, stateDir).filter((p) => p.slug === "2026-stale-actions" && p.kind === "stale-action");
    assert.equal(stale().length, 2);
    assert.match(stale()[0].message, /"Old" names a closed task/);
    write({ status: "archived" });
    assert.equal(stale().length, 0, "an archived roadmap asks for nothing");
  }

  // Two steps can share a task and have no id: a sync writes both, and an update never guesses between them.
  {
    const shared = store.create({ title: "Shared", status: "done", owner: "ai", project: "META" });
    const dir = join(contentDir, "roadmaps", "2026-shared-task");
    const file = join(dir, "roadmap.json");
    mkdirSync(dir, { recursive: true });
    const items = [
      { title: "First half", status: "doing", task: shared.id },
      { title: "Second half", status: "todo", task: shared.id },
      { id: shared.id, title: "Its id is that task's", status: "todo" },
      { title: "Twin", status: "todo" },
      { title: "Twin", status: "todo" },
    ];
    writeFileSync(file, JSON.stringify({ title: "Shared", phases: [{ id: "1", title: "One", items }] }));
    const at = { contentDir, stateDir, slug: "2026-shared-task" };
    const stored = () => (JSON.parse(readFileSync(file, "utf8")).phases[0].items as { status: string }[]).map((i) => i.status);
    assert.deepEqual(syncRoadmap(at), { updatedCount: 2, remainingDrifts: 0 });
    assert.deepEqual(stored(), ["done", "done", "todo", "todo", "todo"]);
    const synced = readFileSync(file, "utf8");
    assert.deepEqual(syncRoadmap(at), { updatedCount: 0, remainingDrifts: 0 });
    assert.equal(readFileSync(file, "utf8"), synced, "a sync with nothing to change does not write");

    // A roadmap in one file can carry an id of its own, which is then its stream's id.
    writeFileSync(file, JSON.stringify({ id: "shared-work", title: "Shared", phases: [{ id: "1", title: "One", items }] }));
    assert.deepEqual(syncRoadmap(at), { updatedCount: 2, remainingDrifts: 0 });
    assert.deepEqual(stored(), ["done", "done", "todo", "todo", "todo"]);

    const streamId = getRoadmap(contentDir, stateDir, at.slug)!.streams[0].id;
    updateRoadmapStep({ ...at, streamId, stepId: shared.id, status: "waiting" });
    assert.deepEqual(stored(), ["done", "done", "waiting", "todo", "todo"], "an id wins over a task link");
    assert.throws(() => updateRoadmapStep({ ...at, streamId, stepId: "Twin", status: "doing" }), /names 2 steps/);
    writeFileSync(file, JSON.stringify({ id: "shared-work", title: "Shared", phases: [{ id: "1", title: "One", items: items.slice(0, 2) }] }));
    assert.throws(() => updateRoadmapStep({ ...at, streamId, stepId: shared.id, status: "waiting" }), /"First half", "Second half"/);
    updateRoadmapStep({ ...at, streamId, stepId: "Second half", status: "waiting" });
    assert.deepEqual(stored(), ["doing", "waiting"]);
  }

  // A write lands only in a file the roadmap reads: the listed ones, past one that can't be parsed.
  {
    const dir = join(contentDir, "roadmaps", "2026-listed");
    mkdirSync(join(dir, "streams"), { recursive: true });
    const done = store.create({ title: "Listed", status: "done", owner: "ai", project: "META" });
    const stream = (items: object[]) => JSON.stringify({ stream: "one", title: "One", phases: [{ id: "1", title: "One", items }] });
    const put = (name: string, text: string) => writeFileSync(join(dir, name), text);
    const status = (name: string) => (JSON.parse(readFileSync(join(dir, name), "utf8")).phases[0].items as { status: string }[]).map((i) => i.status);
    put("roadmap.json", JSON.stringify({ title: "Listed", streams: [{ file: "broken.json" }, { file: "live.json" }] }));
    put("broken.json", "{ half written");
    put("live.json", stream([{ step: "2", title: "By number", status: "todo", task: done.id }, { id: "2", title: "By id", status: "todo" }]));
    put("streams/old.json", stream([{ step: "2", title: "Left behind", status: "todo", task: done.id }]));
    const at = { contentDir, stateDir, slug: "2026-listed" };
    const { skipped, ...synced } = syncRoadmap(at);
    assert.deepEqual(synced, { updatedCount: 1, remainingDrifts: 0 });
    assert.deepEqual(skipped?.map((s) => [s.stream, s.file]), [["broken", "broken.json"]], "a sync says which stream it could not read");
    assert.equal(readFileSync(join(dir, "broken.json"), "utf8"), "{ half written");
    assert.deepEqual([status("live.json"), status("streams/old.json")], [["done", "todo"], ["todo"]]);
    // roadmap_get shows "2" for both steps, so "2" is refused, nothing is written, and the title decides.
    const before = readFileSync(join(dir, "live.json"), "utf8");
    assert.throws(() => updateRoadmapStep({ ...at, streamId: "one", stepId: "2", status: "waiting", note: "Whose?" }), /names 2 steps.*"By number".*"By id"/);
    assert.equal(readFileSync(join(dir, "live.json"), "utf8"), before);
    updateRoadmapStep({ ...at, streamId: "one", stepId: "By id", status: "waiting" });
    assert.deepEqual(status("live.json"), ["done", "waiting"]);
    put("live.json", stream([{ id: "x", step: "2", title: "Has its own id", status: "todo" }, { id: "2", title: "By id", status: "todo" }]));
    updateRoadmapStep({ ...at, streamId: "one", stepId: "2", status: "waiting" });
    assert.deepEqual(status("live.json"), ["todo", "waiting"], "an id wins over the number of a step that has its own id");
    // Two steps with number 2, one of them shown by it and the other by its id: "2" could mean either.
    put("live.json", stream([{ step: "2", title: "Shown as 2", status: "todo", note: "Mine." }, { id: "b", step: 2, title: "Shown as b", status: "todo" }]));
    const shared = readFileSync(join(dir, "live.json"), "utf8");
    assert.throws(() => updateRoadmapStep({ ...at, streamId: "one", stepId: "2", note: "For b." }), /names 2 steps.*"Shown as 2".*"Shown as b" \(b\)/);
    assert.equal(readFileSync(join(dir, "live.json"), "utf8"), shared);
    updateRoadmapStep({ ...at, streamId: "one", stepId: "b", status: "waiting" });
    updateRoadmapStep({ ...at, streamId: "one", stepId: "Shown as 2", status: "doing" });
    assert.deepEqual(status("live.json"), ["doing", "waiting"]);
  }

  // Stalled: active, and neither its files nor a task its steps link to moved for 14 days.
  {
    const dir = join(contentDir, "roadmaps", "2026-stalled");
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const write = (updated: string | undefined, extra: object = {}, item: object = {}) => {
      mkdirSync(dir, { recursive: true });
      const phases = [{ id: "1", title: "One", items: [{ id: "a", title: "A", status: "doing", ...item }] }];
      writeFileSync(join(dir, "roadmap.json"), JSON.stringify({ title: "Stalled", ...(updated ? { updated } : {}), phases, ...extra }));
      return listRoadmaps(contentDir, stateDir).find((r) => r.slug === "2026-stalled")!;
    };
    const line = () => roadmapsBriefLine(listRoadmaps(contentDir, stateDir));
    const old = ago(15);
    assert.equal(write(old).stalledSince, old);
    assert.match(line(), /, 1 stalled \(2026-stalled\)/);
    assert.equal(getRoadmap(contentDir, stateDir, "2026-stalled")!.stalledSince, old);
    const moving = [
      ["edited 13 days ago", write(ago(13))],
      ["a linked task moved today", write(old, {}, { task: store.create({ title: "Moves", owner: "ai", project: "META" }).id })],
      ["no date to judge by", write(undefined)],
      ["on hold", write(old, { status: "on-hold" })],
      ["finished", write(old, {}, { status: "done", note: "Proof: tried it" })],
    ] as const;
    for (const [why, r] of moving) assert.equal(r.stalledSince, undefined, why);
    write(ago(1));
    assert.doesNotMatch(line(), /stalled/);
    const named = (n: number) => roadmapsBriefLine(Array.from({ length: n }, (_, i) => ({ ...write(old), slug: `r${i + 1}` })));
    assert.match(named(3), /3 stalled \(r1, r2, …\)/);
    rmSync(dir, { recursive: true, force: true });
  }

  // Where a file or a task can't be read, it may be the one that moved: then it isn't said that the roadmap stands still.
  {
    const dir = join(contentDir, "roadmaps", "2026-unsure");
    const put = (file: string, text: string) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    };
    const step = (task?: string) => `stream: a\ntitle: A\nupdated: 2020-01-05\nphases:\n  - { id: "1", title: One, items: [{ id: a, title: A, status: doing${task ? `, task: ${task}` : ""} }] }\n`;
    const since = () => getRoadmap(contentDir, stateDir, "2026-unsure")!.stalledSince;
    put("roadmap.yaml", "title: Unsure\nupdated: 2020-01-05\n");
    put("streams/a.yaml", step());
    assert.equal(since(), "2020-01-05", "the day as it was written");
    // A time written by hand without a zone is a moment with one; a value that is no time says nothing.
    put("roadmap.yaml", "title: Unsure\nupdated: 2020-02-10 10:00\n");
    assert.equal(since(), new Date("2020-02-10T10:00").toISOString());
    put("roadmap.yaml", "title: Unsure\nupdated: last spring\n");
    put("streams/a.yaml", step().replace("2020-01-05", "soon"));
    assert.equal(since(), undefined, "no date to judge by");
    put("roadmap.yaml", "title: Unsure\nupdated: 2020-01-05\n");
    put("streams/a.yaml", step());
    put("streams/b.yaml", "stream: [\n");
    assert.equal(since(), undefined, "a stream can't be read");
    rmSync(join(dir, "streams", "b.yaml"));
    put("roadmap.yaml", "title: [\n");
    assert.equal(since(), undefined, "the roadmap's file can't be read");
    put("roadmap.yaml", "title: Unsure\nupdated: 2020-01-05\n");
    put("README.md", "---\ntitle: [\n---\n");
    assert.equal(since(), undefined, "the README can't be read");
    rmSync(join(dir, "README.md"));
    const damaged = join(contentDir, "tasks", "T-9001-damaged.md");
    writeFileSync(damaged, "---\nid: T-9001\ntitle: [\n---\n");
    assert.equal(since(), "2020-01-05", "a damaged task that no step names says nothing about it");
    for (const task of ["T-9001", "T-9002"]) {
      put("streams/a.yaml", step(task));
      assert.equal(since(), undefined, `${task}: a step's task can't be read, or may be the one that can't`);
    }
    rmSync(damaged);
    assert.equal(since(), "2020-01-05", "a task that is just not there");
    rmSync(dir, { recursive: true, force: true });
  }

  // Which project a roadmap belongs to, and which stream files can't be read.
  {
    const root = join(ws, "projects-ws");
    const content = join(root, "content");
    const state = join(root, ".dodd");
    const put = (path: string, text: string) => {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    };
    put("content/tasks/settings.yaml", "projects:\n  - key: META\n    name: Meta\n    aliases: [Dodd]\n  - key: OPS\n    name: Operations\n");
    put("content/projects/storefront/project.yaml", "version: 1\nkey: SHOP\nname: Storefront\n");
    const mission = (slug: string, project?: string) => put(`content/missions/${slug}/README.md`, `---\nstatus: active\n${project ? `project: ${project}\n` : ""}---\n\n# ${slug}\n`);
    mission("meta-a", "META");
    mission("meta-b", "dodd");
    mission("shop", "Storefront");
    mission("none");
    mission("stranger", "Nobody");
    // Outside the content folder: by a relative path, and by a link from inside it.
    put("outside/README.md", "---\nproject: META\n---\n");
    symlinkSync(join(root, "outside"), join(content, "missions", "linked"), "junction");

    const steps = "phases:\n  - id: \"1\"\n    title: P\n    items:\n      - title: A\n        status: todo\n";
    const roadmap = (slug: string, yaml: string, readme = "") => {
      put(`content/roadmaps/${slug}/roadmap.yaml`, `title: ${slug}\n${yaml}${steps}`);
      if (readme) put(`content/roadmaps/${slug}/README.md`, `---\n${readme}\n---\n`);
    };
    const missions = (...refs: string[]) => `missions: [${refs.join(", ")}]\n`;
    roadmap("yaml-first", "project: SHOP\n", "project: META");
    roadmap("from-readme", missions("missions/shop/README.md"), "project: OPS");
    roadmap("by-name", "project: operations\n");
    roadmap("by-alias", "project: Dodd\n");
    roadmap("shared", missions("missions/meta-a/README.md", "content/missions/meta-b/README.md", "meta-a", "missions/meta-b"));
    roadmap("shared-manifest", "", "missions:\n  - missions/shop/README.md");
    roadmap("empty-line", `project:\n${missions("meta-a")}`);
    roadmap("two-projects", missions("meta-a", "shop"));
    roadmap("one-without", missions("meta-a", "none"));
    roadmap("one-unknown", missions("meta-a", "stranger"));
    roadmap("one-missing", missions("meta-a", "missions/gone/README.md"));
    roadmap("no-mission", "");
    roadmap("leaves", missions("../outside/README.md"));
    roadmap("leaves-by-content", missions("content/../outside/README.md"));
    roadmap("leaves-by-link", missions("missions/linked/README.md"));
    roadmap("unknown-name", `project: Nobody\n${missions("meta-a")}`);
    roadmap("not-a-name", `project: [META, SHOP]\n${missions("meta-a")}`);
    // The mission of a stream counts like a listed one.
    put("content/roadmaps/stream-mission/streams/a.yaml", `stream: a\ntitle: A\nmission: content/missions/shop/README.md\n${steps}`);
    // A roadmap file that can't be parsed may name a project of its own.
    put("content/roadmaps/unparsed/roadmap.yaml", "title: [\n");
    put("content/roadmaps/unparsed/streams/a.yaml", `stream: a\nmission: meta-a\n${steps}`);

    // A stream, a README or a list of missions that can't be read in full may name another project or mission.
    put("content/roadmaps/stream-unread/streams/a.yaml", `stream: a\nmission: meta-a\n${steps}`);
    put("content/roadmaps/stream-unread/streams/b.yaml", "stream: b\ntitle: a: b\nmission: shop\n");
    roadmap("stream-unread-named", "project: META\nstreams:\n  - file: streams/gone.yaml\n");
    roadmap("readme-unread", missions("meta-a"), "title: a: b\nproject: SHOP");
    roadmap("mission-not-text", "missions: [meta-a, {path: missions/shop}]\n");
    roadmap("missions-not-a-list", "missions: missions/shop\n", "missions: [meta-a]");
    put("content/roadmaps/readme-bom/README.md", "\uFEFF---\nproject: SHOP\n---\n");
    put("content/roadmaps/readme-bom/roadmap.yaml", `${missions("meta-a")}${steps}`);

    const expected: Record<string, string | undefined> = {
      "stream-unread": undefined, "stream-unread-named": "META", "readme-unread": undefined, "mission-not-text": undefined,
      "missions-not-a-list": undefined, "readme-bom": "SHOP",
      "yaml-first": "SHOP", "from-readme": "OPS", "by-name": "OPS", "by-alias": "META", shared: "META", "shared-manifest": "SHOP",
      "empty-line": "META", "stream-mission": "SHOP", "two-projects": undefined, "one-without": undefined, "one-unknown": undefined,
      "one-missing": undefined, "no-mission": undefined, leaves: undefined, "leaves-by-content": undefined, "leaves-by-link": undefined,
      "unknown-name": undefined, "not-a-name": undefined, unparsed: undefined,
    };
    const listed = listRoadmaps(content, state);
    assert.deepEqual(Object.fromEntries(listed.map((r) => [r.slug, r.project])), expected);
    for (const r of listed) assert.equal(r.projectUnread, getRoadmap(content, state, r.slug)!.projectUnread, `${r.slug}: the list says it, too`);
    assert.deepEqual(listed.filter((r) => r.projectUnread).map((r) => r.slug).sort(), ["mission-not-text", "missions-not-a-list", "readme-unread", "stream-unread", "unparsed"], "what would say it can't be read");
    for (const [slug, project] of Object.entries(expected)) {
      const one = getRoadmap(content, state, slug)!;
      assert.equal(one.project, project, slug);
      assert.equal("project" in one, !!project, `${slug}: absent, not undefined`);
    }
    const unknown = getRoadmap(content, state, "unknown-name")!;
    assert.equal(unknown.error, undefined, "an unknown project does not make the roadmap unreadable");
    assert.equal(unknown.counts.total, 1, "the roadmap shows as before");
    const named = auditRoadmaps(content, state).filter((p) => p.kind === "unknown-project");
    assert.deepEqual(named.map((p) => p.slug).sort(), ["not-a-name", "unknown-name"]);
    assert.match(named.find((p) => p.slug === "unknown-name")!.message, /"Nobody"/);
    assert.deepEqual(listed.filter((r) => "streamErrors" in r).map((r) => r.slug).sort(), ["stream-unread", "stream-unread-named"], "a healthy roadmap gives no stream error");

    // The project settings are read once for all roadmaps, each mission file at most once. (The task store reads the
    // settings once for itself.)
    const read = fs.readFileSync;
    const reads: string[] = [];
    fs.readFileSync = ((path: fs.PathOrFileDescriptor, options?: never) => {
      reads.push(String(path).replace(/\\/g, "/"));
      return read(path, options);
    }) as typeof fs.readFileSync;
    syncBuiltinESMExports();
    try {
      listRoadmaps(content, state);
    } finally {
      fs.readFileSync = read;
      syncBuiltinESMExports();
    }
    const times = (end: string) => reads.filter((p) => p.endsWith(end)).length;
    assert.equal(times("tasks/settings.yaml"), 2);
    assert.deepEqual(["meta-a", "meta-b", "shop", "none", "stranger"].map((m) => times(`missions/${m}/README.md`)), [1, 1, 1, 1, 1]);
    assert.equal(times("linked/README.md") + times("outside/README.md"), 0, "nothing outside the content folder is read");

    put("content/roadmaps/broken/streams/healthy.yaml", `stream: healthy\n${steps}`);
    put("content/roadmaps/broken/streams/torn.yaml", "stream: torn\ntitle: a: b\n");
    put("content/roadmaps/broken/streams/list.json", "[]");
    mkdirSync(join(content, "roadmaps", "broken", "streams", "folder.yaml"));
    put("content/roadmaps/listed/roadmap.yaml", [
      "title: listed", "streams:", "  - file: streams/gone.yaml", "  - file: ../../.env", `  - file: '${join(root, "outside", "secret.yaml")}'`,
      "  - just text", "  - stream: inline", "    title: Inline", '  - file: "streams/a\\0b.yaml"', "",
    ].join("\n"));
    const errors = (slug: string) => listRoadmaps(content, state).find((r) => r.slug === slug)!.streamErrors!;
    const broken = errors("broken");
    assert.deepEqual(broken.map((e) => [e.stream, e.file]), [["folder", "streams/folder.yaml"], ["list", "streams/list.json"], ["torn", "streams/torn.yaml"]]);
    assert.match(broken[0].reason, /^File can't be read \(E[A-Z]+\)$/);
    assert.equal(broken[1].reason, "Stream file must be a mapping");
    assert.match(broken[2].reason, /at line 2, column \d+$/);
    assert.deepEqual(errors("listed"), [
      { stream: "gone", file: "streams/gone.yaml", reason: "File not found" },
      { stream: ".env", file: "../../.env", reason: "Stream path escapes roadmap folder" },
      { stream: "secret", file: "secret.yaml", reason: "Stream path escapes roadmap folder" },
      { stream: "stream-4", reason: "Stream file must be a mapping" },
      { stream: "a\0b", file: "streams/a\0b.yaml", reason: "File can't be read" },
    ]);
    for (const e of [...broken, ...errors("listed")]) assert.ok(!e.reason.includes(basename(ws)) && !(e.file ?? "").includes(basename(ws)), e.reason);
  }

  // Closed by hand: `status: complete` with a `closed` date reads as complete, also with open steps.
  {
    const root = join(ws, "closed-ws");
    const content = join(root, "content");
    const state = join(root, ".dodd");
    const gone = openTaskStore({ contentDir: content, stateDir: state }).create({ title: "Gone", status: "done", owner: "me" });
    // An open step last touched long ago, an owner action, and an owner action whose task is closed.
    const stream = `stream: a\ntitle: A\nupdated: "2026-11-01T00:00:00Z"\nowner_actions:\n  - title: Decide\n  - title: Old\n    task: ${gone.id}\nphases:\n  - id: "1"\n    title: P\n    items:\n      - title: Built\n        status: done\n      - title: Left open\n        status: doing\n`;
    const roadmap = (slug: string, yaml: string, readme = "") => {
      const dir = join(content, "roadmaps", slug);
      mkdirSync(join(dir, "streams"), { recursive: true });
      writeFileSync(join(dir, "roadmap.yaml"), `title: ${slug}\n${yaml}`);
      if (readme) writeFileSync(join(dir, "README.md"), `---\n${readme}\n---\n`);
      writeFileSync(join(dir, "streams", "a.yaml"), stream);
    };
    const day = "closed: 2026-12-19\n";
    roadmap("in-yaml", `status: complete\n${day}`);
    roadmap("in-readme", "", "status: complete\nclosed: 2026-12-19");
    roadmap("one-each", "status: complete\n", "closed: 2026-12-19");
    roadmap("no-date", "status: complete\n");
    roadmap("not-a-date", "status: complete\nclosed: soon\n");
    roadmap("no-such-day", "status: complete\nclosed: 2026-02-30\n");
    roadmap("yaml-date-wins", "status: complete\nclosed: soon\n", "closed: 2026-12-19");
    roadmap("yaml-status-wins", "status: active\n", "status: complete\nclosed: 2026-12-19");
    roadmap("date-only", day);
    roadmap("on-hold", `status: on-hold\n${day}`);
    roadmap("archived", `status: archived\n${day}`);

    const listed = listRoadmaps(content, state);
    const closedByHand = ["in-readme", "in-yaml", "one-each"];
    const expected: Record<string, string> = {
      "in-yaml": "complete", "in-readme": "complete", "one-each": "complete", "no-date": "active", "not-a-date": "active",
      "no-such-day": "active", "yaml-date-wins": "active", "yaml-status-wins": "active", "date-only": "active",
      "on-hold": "on-hold", archived: "archived",
    };
    assert.deepEqual(Object.fromEntries(listed.map((r) => [r.slug, r.status])), expected);
    for (const slug of closedByHand) {
      const row = listed.find((r) => r.slug === slug)!;
      assert.deepEqual([row.counts.done, row.counts.doing, row.counts.total], [1, 1, 2], `${slug}: the open step stays counted`);
      assert.equal(row.stalledSince, undefined, `${slug}: a closed roadmap is never stalled`);
      assert.equal(row.waitingCount, 1, `${slug}: its own row still shows the owner action`);
      assert.equal(countsAsWaiting(row), false, slug);
      assert.equal(getRoadmap(content, state, slug)!.streams[0].phases[0].items.length, 2, `${slug}: the open step stays on its page`);
    }
    assert.ok(listed.find((r) => r.slug === "no-date")!.stalledSince, "the same roadmap without the date is stalled");
    assert.equal(sumWaiting(listed.filter((r) => closedByHand.includes(r.slug))).total, 0);
    assert.equal(roadmapsBriefLine(listed.filter((r) => closedByHand.includes(r.slug))), "");
    const problems = auditRoadmaps(content, state);
    assert.deepEqual(problems.filter((p) => closedByHand.includes(p.slug)), [], "no stale stream or owner action to clean up");
    assert.ok(problems.some((p) => p.slug === "no-date" && p.kind === "stale-action"));
  }

  // A sync writes a task's status into its step, so it reads the task from its file, not from what list() kept.
  // Dates, size and file number are held still here, which makes the rare stale case happen every time.
  {
    const content = join(ws, "kept", "content");
    const state = join(ws, "kept", ".dodd");
    const tasks = openTaskStore({ contentDir: content, stateDir: state });
    const task = tasks.create({ title: "Finished while kept", status: "doing", owner: "ai", project: "META" });
    const roadmap = join(content, "roadmaps", "2026-kept", "roadmap.json");
    mkdirSync(dirname(roadmap), { recursive: true });
    writeFileSync(roadmap, JSON.stringify({ title: "Kept", phases: [{ id: "1", title: "One", items: [{ step: "1", title: "A step", status: "doing", task: task.id }] }] }));
    const file = join(content, task.path!);
    const realNow = Date.now;
    const realStat = fs.statSync;
    // The types call it read-only; syncBuiltinESMExports() hands what is set here to the store's own import.
    const disk = fs as { statSync: typeof fs.statSync };
    Date.now = () => realNow() + 10_000; // old enough to be kept
    try {
      tasks.list();
      const held = realStat(file, { bigint: true });
      disk.statSync = ((path: string, options?: { bigint?: boolean }) =>
        path === file && options?.bigint ? held : (realStat as (...a: unknown[]) => unknown)(path, options)) as typeof fs.statSync;
      syncBuiltinESMExports();
      writeFileSync(file, readFileSync(file, "utf8").replace("status: doing", "status: done"));
      assert.equal(tasks.list()[0].status, "doing", "the kept list is behind here");
      assert.deepEqual(syncRoadmap({ contentDir: content, stateDir: state, slug: "2026-kept" }), { updatedCount: 1, remainingDrifts: 0 }, "what is left is told by the files too");
      assert.equal(JSON.parse(readFileSync(roadmap, "utf8")).phases[0].items[0].status, "done");
    } finally {
      disk.statSync = realStat;
      syncBuiltinESMExports();
      Date.now = realNow;
    }
  }

  // Roadmaps changed at the same time stand by name, and a number in a name by its value.
  {
    const at = new Date("2030-01-01T00:00:00Z");
    for (const n of [10, 2, 1]) {
      const file = join(contentDir, "roadmaps", `wave-${n}`, "roadmap.yaml");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `title: Wave ${n}\n`);
      fs.utimesSync(file, at, at);
    }
    const waves = listRoadmaps(contentDir, stateDir).filter((r) => r.slug.startsWith("wave-"));
    assert.deepEqual(waves.map((r) => r.title), ["Wave 1", "Wave 2", "Wave 10"]);
    for (const { slug } of waves) rmSync(join(contentDir, "roadmaps", slug), { recursive: true, force: true });
  }

  // Several roadmaps for one answer: each as getRoadmap has it, and what they share is read once.
  {
    const realRead = fs.readFileSync, slugs = readdirSync(join(contentDir, "roadmaps"));
    let sessions = 0;
    mkdirSync(join(stateDir, "presence"), { recursive: true });
    writeFileSync(join(stateDir, "presence", "session-one.json"), JSON.stringify({ session: "session-one", lastSeen: new Date().toISOString(), lastEvent: "tool" }));
    const later = new Date("2030-01-01T00:00:00Z");
    fs.utimesSync(join(stateDir, "presence", "session-one.json"), later, later); // a file as new as that is never kept, however long this takes
    (fs as { readFileSync: unknown }).readFileSync = (file: unknown, ...rest: unknown[]) => { if (String(file).endsWith("session-one.json")) sessions += 1; return (realRead as (...a: unknown[]) => unknown)(file, ...rest); };
    syncBuiltinESMExports();
    try {
      const read = roadmapReader(contentDir, stateDir);
      assert.equal(read("no-such-roadmap"), null);
      assert.equal(sessions, 0, "a roadmap that isn't there has nothing read for it");
      assert.ok(slugs.length > 1);
      for (const slug of slugs) assert.deepEqual(read(slug), getRoadmap(contentDir, stateDir, slug));
      assert.equal(sessions, 1 + slugs.length, "once for the reader, and once for each getRoadmap");
    } finally {
      (fs as { readFileSync: unknown }).readFileSync = realRead;
      syncBuiltinESMExports();
    }
    // The next answer sees what was written since.
    const file = join(rmDir, "streams", "alpha.yaml"), was = readFileSync(file, "utf8");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2200);
    const title = () => getRoadmap(contentDir, stateDir, "2026-test-program")!.streams.find((s) => s.id === "alpha")!.title;
    const before = title();
    writeFileSync(file, was.replace("title: Alpha stream", "title: Alpha renamed"));
    assert.equal(title(), "Alpha renamed");
    writeFileSync(file, was);
    assert.equal(title(), before);
  }

  // What a write keeps, and writes by several processes at once.
  await (await import("./selftest-writes.ts")).checkWrites(join(ws, "writes"));

  // A new roadmap: whole or not at all, and never over something that exists.
  (await import("./selftest-create.ts")).checkCreate(join(ws, "create"));

  const probs = auditRoadmaps(contentDir, stateDir);
  assert.ok(probs.some((p) => p.slug === "2026-traversal-check" && p.kind === "error"));

  console.log("roadmaps selftest: all checks passed");
} finally {
  rmSync(ws, { recursive: true, force: true });
}
