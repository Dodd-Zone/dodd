// Intake regression checks: disposable local workspaces and fake gh only.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { askCandidateChanges, mutateQueue, readQueue, rejectCandidate, runIntake } from "./queue.mjs";
import { markProposalDone, openProposalIssues, readProposals, rejectProposal, runProposalsIntake } from "./proposals.mjs";
import { withQueueLock } from "./queue-state.mjs";
import { runGh } from "../../../ops/scripts/lib/gh.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[2] === "--writer") {
  for (let i = 0; i < 12; i++) mutateQueue(process.argv[3], (q) => {
    const n = q.testCounter ?? 0;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3);
    q.testCounter = n + 1;
  });
} else {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-intake-integrity-"));
  let checks = 0;
  const ok = (condition, message) => { assert.ok(condition, message); checks++; };
  const workspace = (name) => {
    const ws = path.join(root, name);
    fs.mkdirSync(path.join(ws, "content/missions/general/sessions/2026-01-01-review"), { recursive: true });
    return ws;
  };
  const rel = "missions/general/sessions/2026-01-01-review/interaction-log.md";
  const file = (ws) => path.join(ws, "content", rel);
  let stamp = Date.now();
  const write = (ws, lessons = [], ideas = [], extra = "") => {
    fs.writeFileSync(file(ws), `---\ndate: 2026-01-01\n---\n\`\`\`yaml\nlesson-candidates: ${JSON.stringify(lessons)}\nimprovement-candidates: ${JSON.stringify(ideas)}\n\`\`\`\n${extra}`);
    fs.utimesSync(file(ws), new Date(stamp += 1000), new Date(stamp));
  };
  const a = { title: "First candidate", summary: "Original draft" };
  const b = { title: "Second candidate", summary: "Another draft" };
  try {
    const ws = workspace("inputs");
    write(ws, [a, { title: "Missing summary" }], [{ title: "Idea", summary: "Valid idea", layer: "core" }, { title: "Invalid idea" }], "\n```yaml\nbroken: [\n```\n");
    const lessons = runIntake(ws);
    const proposals = runProposalsIntake(ws);
    ok(lessons.candidates === 1 && lessons.errors.length === 2, "valid lesson retained alongside candidate and parse errors");
    ok(proposals.added === 1 && proposals.errors.length === 2, "valid proposal retained alongside candidate and parse errors");
    ok(!readQueue(ws).seen[rel] && !readProposals(ws).seen[rel], "invalid sources are not consumed");
    ok(runIntake(ws).errors.length === 2 && runIntake(ws).candidates === 0, "invalid sources retry without duplicate valid candidates");

    const lean = workspace("lean-summary");
    const leanFile = path.join(lean, "content/missions/general/sessions/2026-01-01-review/summary.md");
    fs.writeFileSync(leanFile, `---\ntype: session\nschema: 3\ndate: 2026-01-01\nsession_id: aaaa1111-2222-3333-4444-555566667777\n---\n\`\`\`yaml\nlesson-candidates: ${JSON.stringify([a, { title: "Missing lean summary" }])}\nimprovement-candidates: ${JSON.stringify([{ title: "Lean idea", summary: "Review a lean source", layer: "core" }, { title: "Bad lean idea" }])}\n\`\`\`\n`);
    const leanLessons = runIntake(lean);
    const leanProposals = runProposalsIntake(lean);
    ok(leanLessons.candidates === 1 && leanLessons.errors.length === 1 && leanProposals.added === 1 && leanProposals.errors.length === 1, "schema 3 summaries collect valid entries and expose invalid entries in both queues");
    ok(readQueue(lean).items[0].source.path.endsWith("summary.md") && !readQueue(lean).sourceDigests?.["missions/general/sessions/2026-01-01-review/summary.md"], "invalid lean summaries retain source provenance and remain retryable");

    write(ws, [a, b], [{ title: "Idea", summary: "Valid idea", layer: "core" }]);
    ok(runIntake(ws).candidates === 1 && runProposalsIntake(ws).errors.length === 0, "repair adds missing valid entry");
    const firstId = readQueue(ws).items.find((i) => i.draft.title === a.title).cid;
    rejectCandidate(ws, firstId);
    write(ws, [b, a]);
    runIntake(ws);
    ok(readQueue(ws).items.length === 2 && readQueue(ws).items.find((i) => i.cid === firstId).status === "rejected", "reorder preserves candidate identity and decision");
    write(ws, [b, { ...a, summary: "Revised draft" }]);
    runIntake(ws);
    const revision = readQueue(ws).items.find((i) => i.draft.summary === "Revised draft");
    ok(revision?.status === "pending" && revision.revises === firstId && readQueue(ws).items.find((i) => i.cid === firstId).status === "rejected", "changed draft gets a visible revision without inherited rejection");
    const expired = readQueue(ws).items.find((i) => i.draft.title === b.title);
    const expiredCount = () => readQueue(ws).items.filter((i) => i.status === "expired").length;
    const expiredBefore = expiredCount();
    runIntake(ws, { now: Date.parse(expired.expiresAt) + 1 });
    ok(expiredCount() === expiredBefore + 1 && readQueue(ws).items.find((i) => i.cid === expired.cid).status === "expired", "pending candidate expiry is durable and does not re-enter review");

    const legacy = workspace("legacy");
    write(legacy, [b, a]);
    const lq = path.join(legacy, ".dodd/lessons/queue.json");
    fs.mkdirSync(path.dirname(lq), { recursive: true });
    fs.writeFileSync(lq, JSON.stringify({ version: 1, items: [{ cid: `log:${rel}#candidate-0`, status: "accepted", source: { kind: "log", path: rel }, draft: a, created: "2026-01-01" }], seen: { [rel]: 1 } }));
    runIntake(legacy);
    ok(readQueue(legacy).items.length === 2 && readQueue(legacy).items.find((i) => i.draft.title === a.title).status === "accepted", "legacy exact draft is adopted after reorder without reoffering");
    fs.writeFileSync(lq, "{bad json");
    assert.throws(() => runIntake(legacy), /Invalid queue JSON/); checks++;
    ok(fs.readFileSync(lq, "utf8") === "{bad json", "corrupt lessons queue is never overwritten");
    for (const key of ["recurrences", "escalations"]) {
      const invalid = JSON.stringify({ version: 1, items: [], [key]: [] });
      fs.writeFileSync(lq, invalid);
      assert.throws(() => runIntake(legacy), /Unsupported or invalid/);
      ok(fs.readFileSync(lq, "utf8") === invalid, `array-shaped ${key} map is refused without overwriting the queue`);
    }
    const pq = path.join(legacy, ".dodd/proposals/queue.json");
    fs.mkdirSync(path.dirname(pq), { recursive: true });
    fs.writeFileSync(pq, JSON.stringify({ version: 99, items: [] }));
    assert.throws(() => runProposalsIntake(legacy), /Unsupported or invalid/); checks++;
    ok(JSON.parse(fs.readFileSync(pq, "utf8")).version === 99, "unsupported proposals version preserved");

    const dup = workspace("duplicates");
    const ideas = [{ title: "Improve shared queue handling with stable source data integrity", summary: "First idea", layer: "core" }, { title: "Improve shared queue handling with stable source data integrity for deployment", summary: "A distinct idea", layer: "core" }];
    write(dup, [], ideas);
    runProposalsIntake(dup, { openIssues: [{ title: ideas[0].title, url: "https://github.com/example/repo/issues/1" }] });
    const dq = readProposals(dup);
    ok(dq.items.length === 2 && dq.items[1].possibleDuplicates?.includes(dq.items[0].cid), "similar title is a hint, never automatic merge");
    rejectProposal(dup, dq.items[0].cid);
    write(dup, [], ideas.toReversed());
    runProposalsIntake(dup);
    ok(readProposals(dup).items.length === 2, "proposal reorder preserves source identities");

    // Editing the idea's text in the log, then running intake again, never queues it twice: not when it is
    // still pending, and not when it was decided (done, rejected). Only a new title is a new idea.
    const edited = workspace("proposal-edit");
    const idea = (title, summary) => ({ title, summary, layer: "core" });
    write(edited, [], [idea("Cache the brief", "First wording."), idea("Retire the old job", "First wording."), idea("Keep waiting", "First wording.")]);
    runProposalsIntake(edited);
    const byTitle = (title) => readProposals(edited).items.filter((i) => i.draft.title === title);
    markProposalDone(edited, byTitle("Cache the brief")[0].cid, { note: "built", ref: "release" });
    rejectProposal(edited, byTitle("Retire the old job")[0].cid, "no");
    const before = readProposals(edited).items.map((i) => ({ cid: i.cid, status: i.status, summary: i.draft.summary }));
    write(edited, [], [idea("Cache the brief", "Second wording."), idea("Retire the old job", "Second wording."), idea("Keep waiting", "Second wording.")]);
    const again = runProposalsIntake(edited);
    ok(again.added === 0 && again.mentions === 3 && again.errors.length === 0, `an edited draft adds nothing (${JSON.stringify(again)})`);
    ok(JSON.stringify(readProposals(edited).items.map((i) => ({ cid: i.cid, status: i.status, summary: i.draft.summary }))) === JSON.stringify(before), "decided and pending items keep their status and wording");
    write(edited, [], [idea("cache the brief!", "Third wording."), idea("Retire the old job", "Third wording."), idea("Keep waiting", "Third wording."), idea("A new idea", "Brand new.")]);
    const third = runProposalsIntake(edited);
    ok(third.added === 1 && third.mentions === 3 && readProposals(edited).items.length === 4, `a retitled-by-case-or-punctuation draft is the same idea; a new title is new (${JSON.stringify(third)})`);
    ok(runProposalsIntake(edited).read === 0 && readProposals(edited).items.length === 4, "an unchanged log is not read again");

    // Two different ideas under one title in the same log are two items, and stay two after both are edited.
    const twins = workspace("proposal-twins");
    write(twins, [], [idea("Fix the tests", "The flaky one."), idea("Fix the tests", "The slow one.")]);
    const first = runProposalsIntake(twins);
    ok(first.added === 2 && readProposals(twins).items.length === 2, `two ideas with one title in one source are both kept (${JSON.stringify(first)})`);
    write(twins, [], [idea("Fix the tests", "The flaky one, edited."), idea("Fix the tests", "The slow one, edited.")]);
    const twinsAgain = runProposalsIntake(twins);
    ok(twinsAgain.added === 0 && twinsAgain.mentions === 2 && readProposals(twins).items.length === 2, `editing both adds nothing (${JSON.stringify(twinsAgain)})`);
    // A new idea written ABOVE an unchanged one under the same title is a new item, not a mention of the old one.
    const above = workspace("proposal-twin-above");
    write(above, [], [idea("Fix the tests", "The flaky one.")]);
    runProposalsIntake(above);
    write(above, [], [idea("Fix the tests", "The slow one."), idea("Fix the tests", "The flaky one.")]);
    const aboveRun = runProposalsIntake(above);
    ok(aboveRun.added === 1 && aboveRun.mentions === 0 && readProposals(above).items.map((i) => i.draft.summary).sort().join("|") === "The flaky one.|The slow one.", `a same-title idea added above an unchanged one is kept (${JSON.stringify(aboveRun)})`);
    ok(readProposals(above).items.every((i) => !i.revises && !i.supersededBy), "a same-title twin is not labelled a revision of the other idea");
    // The same, with the old one edited in the same go: the nearest text is the edited idea, wherever it stands.
    for (const [name, old, edit, other] of [
      ["words", "The login test waits too long for the page.", "The login test waits far too long for the start page.", "Payment mocks answer in the wrong currency."],
      ["no-spaces", "登录测试等待页面的时间太长", "登录测试等待首页的时间实在太长", "付款模拟返回了错误的货币"],
    ]) for (const newFirst of [true, false]) {
      const both = workspace(`proposal-edit-and-new-${name}-${newFirst}`);
      write(both, [], [idea("Fix the tests", old)]);
      runProposalsIntake(both);
      rejectProposal(both, readProposals(both).items[0].cid, "no");
      write(both, [], (newFirst ? [other, edit] : [edit, other]).map((text) => idea("Fix the tests", text)));
      const run = runProposalsIntake(both), [first, ...added] = readProposals(both).items;
      ok(run.added === 1 && run.mentions === 1 && first.status === "rejected" && added.map((i) => i.draft.summary).join("|") === other, `a new idea beside an edited, rejected one with its title is the one that is added (${name}, new ${newFirst ? "above" : "below"}: ${JSON.stringify(added.map((i) => i.draft.summary))})`);
      // Lesson candidates: the edit replaces the draft it was made from, as ever, and the new one stands beside it.
      const lesson = (summary) => ({ title: "Wait for the page", summary });
      const twin = workspace(`lesson-edit-and-new-${name}-${newFirst}`);
      const waiting = () => readQueue(twin).items.filter((i) => !i.supersededBy).map((i) => i.draft.summary).sort();
      write(twin, [lesson(old)]);
      runIntake(twin);
      rejectCandidate(twin, readQueue(twin).items[0].cid);
      write(twin, (newFirst ? [other, edit] : [edit, other]).map(lesson));
      runIntake(twin);
      const items = readQueue(twin).items;
      ok(waiting().join("|") === [edit, other].sort().join("|") && items.find((i) => i.draft.summary === edit).revises === items[0].cid && !items.find((i) => i.draft.summary === other).revises, `a new lesson candidate beside an edited one with its title is kept (${name}, new ${newFirst ? "above" : "below"}: ${JSON.stringify(waiting())})`);
      write(twin, [lesson(edit), lesson(`${other}!!`)]);
      runIntake(twin);
      ok(waiting().join("|") === [edit, `${other}!!`].sort().join("|"), `a later edit of one of them replaces only that one (${JSON.stringify(waiting())})`);
    }
    // Two lesson candidates with one title: each edit replaces the text it was made from, and takes over the owner's note on that one only.
    {
      const [one, two] = ["The login test waits too long for the page.", "Payment mocks answer in the wrong currency."];
      const [oneEdited, twoEdited] = ["The login test waits far too long for the start page.", "Mocks of payments return a currency nobody expects."];
      const lesson = (summary) => ({ title: "Wait for the page", summary });
      const from = (ws, summary) => { const { items } = readQueue(ws); return items.find((i) => i.cid === items.find((x) => x.draft.summary === summary).revises)?.draft.summary; };
      const pair = workspace("lesson-two-edited");
      write(pair, [lesson(one), lesson(two)]);
      runIntake(pair);
      askCandidateChanges(pair, readQueue(pair).items.find((i) => i.draft.summary === two).cid, "name the currency");
      write(pair, [lesson(oneEdited), lesson(twoEdited)]);
      runIntake(pair);
      ok(from(pair, oneEdited) === one && from(pair, twoEdited) === two, "two edited candidates with one title each replace their own text");
      ok(readQueue(pair).items.filter((i) => i.changesAsked && !i.supersededBy).map((i) => i.draft.summary).join("|") === twoEdited, "the owner's note stays with the text that it is about");
      const gone = workspace("lesson-edited-and-removed");
      write(gone, [lesson(one), lesson(two)]);
      runIntake(gone);
      write(gone, [lesson(oneEdited)]);
      runIntake(gone);
      ok(from(gone, oneEdited) === one && readQueue(gone).items.filter((i) => !i.supersededBy).map((i) => i.draft.summary).sort().join("|") === [oneEdited, two].sort().join("|"), "an edited candidate does not wait beside its own old text when its twin was removed");
    }
    // A new candidate beside one that was edited in an earlier run replaces no draft, so it waits for a place of its own.
    const places = workspace("lesson-new-beside-earlier-edit");
    const page = (summary) => ({ title: "Wait for the page", summary });
    write(places, [page("The login test waits too long.")]);
    runIntake(places, { maxNewPerWeek: 1 });
    write(places, [page("The login test waits far too long.")]);
    runIntake(places, { maxNewPerWeek: 1 });
    write(places, [page("The login test waits far too long."), page("Payment mocks answer in the wrong currency.")]);
    runIntake(places, { maxNewPerWeek: 1 });
    const beside = readQueue(places).items;
    ok(beside.length === 3 && beside[0].supersededBy === beside[1].cid && beside[1].status === "pending" && beside[2].status === "deferred" && !beside[2].revises, `a new candidate beside an earlier edited one keeps to the weekly limit (${JSON.stringify(beside.map((i) => [i.status, !!i.revises]))})`);
    // The same title in another Unicode normalization form is the same idea.
    const nfc = workspace("proposal-nfc");
    write(nfc, [], [idea("Caf\u00e9 brief", "First.")]);
    runProposalsIntake(nfc);
    write(nfc, [], [idea("Cafe\u0301 brief", "Second.")]);
    const nfcRun = runProposalsIntake(nfc);
    ok(nfcRun.added === 0 && nfcRun.mentions === 1, `NFC and NFD titles are one idea (${JSON.stringify(nfcRun)})`);
    const failure = openProposalIssues("example/repo", () => ({ status: 1, stdout: "", stderr: "offline" }));
    runProposalsIntake(dup, { openIssues: failure });
    ok(readProposals(dup).items[1].openIssue && readProposals(dup).items[1].issueLookup.status === "error", "issue failure preserves last-known matching hint with stale metadata");
    ok(readProposals(dup).intake.errors.some((e) => e.path === "GitHub proposal issues"), "issue lookup failure visible in intake status");
    runProposalsIntake(dup, { openIssues: openProposalIssues("example/repo", () => ({ status: 0, stdout: "[]", stderr: "" })) });
    ok(!readProposals(dup).items[1].openIssue, "successful empty lookup clears old hint");

    const memoryWs = workspace("memory");
    const memoryDir = path.join(memoryWs, "memories");
    fs.mkdirSync(memoryDir);
    runIntake(memoryWs, { memDir: memoryDir, now: Date.now() - 20000 });
    const mf = path.join(memoryDir, "feedback.md");
    fs.writeFileSync(mf, "---\nname: feedback\ndescription: first\ntype: feedback\n---\nOriginal memory");
    runIntake(memoryWs, { memDir: memoryDir });
    const mi = readQueue(memoryWs).items[0];
    rejectCandidate(memoryWs, mi.cid);
    fs.writeFileSync(mf, "---\nname: feedback\ndescription: revised\ntype: feedback\n---\nChanged memory");
    runIntake(memoryWs, { memDir: memoryDir });
    ok(readQueue(memoryWs).items.length === 2 && readQueue(memoryWs).items[1].revises === mi.cid, "edited decided memory is a separate reviewable revision");

    const race = workspace("concurrency");
    await Promise.all(Array.from({ length: 3 }, () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--writer", race], { windowsHide: true, stdio: "ignore" });
      child.on("error", reject);
      child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`queue writer failed ${code}`)));
    })));
    ok(readQueue(race).testCounter === 36, "concurrent cooperating transactions lose no writes");

    // A writer that is killed leaves its lock: the next one takes it away. Only a lock of a process that is gone, on this system.
    const killed = workspace("killed-writer");
    const list = path.join(killed, ".dodd", "lessons", "queue.json"), lock = `${list}.lock`;
    const end = spawnSync(process.execPath, ["--input-type=module", "-e", `
      const { withQueueLock } = await import(process.argv[1]);
      withQueueLock(process.argv[2], () => process.kill(process.pid, "SIGKILL"));`, new URL("./queue-state.mjs", import.meta.url).href, list], { windowsHide: true, encoding: "utf8" });
    ok(end.status !== 0 && fs.existsSync(lock), `the killed writer left its lock (${end.stderr})`);
    const dead = JSON.parse(fs.readFileSync(lock, "utf8"));
    ok(withQueueLock(list, () => "written", { waitMs: 300 }) === "written" && !fs.existsSync(lock), "the lock of a killed writer is taken away");
    for (const [whose, text] of [
      ["a living writer", JSON.stringify({ ...dead, pid: process.pid })],
      ["a writer on another system, whose process can't be seen from here", JSON.stringify({ ...dead, on: "elsewhere" })],
      ["a writer in another container or sandbox with the same host name", JSON.stringify({ ...dead, on: `linux:${os.hostname()}:pid:[1]` })],
      ["a writer that hasn't said yet who it is", ""],
    ]) {
      fs.writeFileSync(lock, text);
      assert.throws(() => withQueueLock(list, () => {}, { waitMs: 60 }), { code: "QUEUE_LOCKED" }, `the lock of ${whose} stays`);
      ok(fs.readFileSync(lock, "utf8") === text && !fs.existsSync(`${lock}.takeover.lock`), `the lock of ${whose} stays as it is`);
    }
    fs.rmSync(lock);
    if (process.platform === "linux") ok(dead.on.endsWith(fs.readlinkSync("/proc/self/ns/pid")), "the lock says in which process namespace its writer runs");

    const fake = path.join(root, "fake-gh.mjs");
    fs.writeFileSync(fake, "setTimeout(() => console.log('[]'), 5000);\n");
    const timeout = runGh(["issue", "list"], { env: { ...process.env, DODD_GH_BIN: fake }, timeoutMs: 50 });
    ok(timeout.status === null && /ETIMEDOUT/.test(timeout.stderr), "GitHub lookup timeout is bounded and explicit");
    const cli = workspace("cli");
    write(cli, [{ title: "bad" }], [{ title: "bad" }]);
    const fakeOk = path.join(root, "fake-ok-gh.mjs");
    fs.writeFileSync(fakeOk, "console.log('[]');\n");
    const job = (name, ws) => spawnSync(process.execPath, [path.resolve(here, `../../../modules/dodd-improve/jobs/${name}/intake.mjs`)], { encoding: "utf8", windowsHide: true, env: { ...process.env, DODD_WORKSPACE_ROOT: ws, DODD_GH_BIN: fakeOk } });
    // Bad input in some sources is a warning (exit 0), so one bad log does not mark the job broken.
    const li = job("lessons-intake", cli);
    ok(li.status === 0 && /summary.*required/.test(li.stderr) && /warning: partial intake/.test(li.stdout), "lessons-intake public entry point warns on bad input and exits 0");
    const pi = job("proposals-intake", cli);
    ok(pi.status === 1 && /summary.*required/.test(pi.stderr) && /partial intake/.test(pi.stderr), "proposals-intake public entry point fails visibly on bad input");

    // The 0.52 case: one log with free-text recurrence-of beside a valid log.
    const mixed = path.join(root, "mixed");
    fs.cpSync(path.join(here, "fixtures/partial-intake"), mixed, { recursive: true });
    const badRel = "missions/general/sessions/2026-01-02-bad-log/summary.md";
    const goodRel = "missions/general/sessions/2026-01-03-good-log/summary.md";
    const mr = job("lessons-intake", mixed);
    const mq = readQueue(mixed);
    ok(mr.status === 0 && /1 input error\(s\) in 1 source\(s\)/.test(mr.stdout) && /recurrence-of must be a lesson id/.test(mr.stderr), "a free-text recurrence-of is a warning, not a failed run");
    ok(mq.items.some((i) => i.source.path === goodRel) && mq.sourceDigests?.[goodRel] && !mq.sourceDigests?.[badRel], "the valid log is read and the bad one stays retryable");
    ok(mq.intake.errors.length === 1 && mq.intake.errors[0].path === badRel, "the bad log is recorded for the Lessons page and Today");
    // A run that cannot record its queue (here `.dodd` is a file) is a failed run.
    const blocked = workspace("blocked");
    fs.writeFileSync(path.join(blocked, ".dodd"), "");
    ok(job("lessons-intake", blocked).status !== 0, "a run that cannot write its queue still exits non-zero");
    // Backfill of older summaries: a first run that failed part-way is repeated, and a summary may have changed in between.
    {
      const bf = workspace("backfill-retry");
      const sessions = path.join(bf, "content/missions/general/sessions");
      const summary = (points) => fs.writeFileSync(path.join(sessions, "2026-01-01-review/summary.md"), `---\ndate: 2026-01-01\n---\n# S\n\n## Dodd Improvements\n\n${points.map((p) => `- **Cache the brief** — ${p}`).join("\n")}\n`);
      const run = () => { const { added, mentions, fromSummaries } = runProposalsIntake(bf, { backfill: true }); return { added, mentions, fromSummaries }; };
      const texts = () => readProposals(bf).items.map((i) => i.draft.summary).sort();
      // A folder in place of the file can't be read, whoever runs this.
      const broken = path.join(sessions, "2026-01-02-broken/summary.md");
      fs.mkdirSync(broken, { recursive: true });
      const nothing = { added: 0, mentions: 0, fromSummaries: 0 };

      summary(["old text"]);
      assert.deepEqual(run(), { added: 1, mentions: 0, fromSummaries: 1 });
      ok(!readProposals(bf).backfilled, "a backfill that could not read every summary is repeated");
      const old = readProposals(bf).items[0].cid;
      rejectProposal(bf, old, "not now");
      const steps = [
        ["a new point above an old one with the same title is added", ["new above", "old text"], 1],
        ["a new point below the old ones is added", ["new above", "old text", "new below"], 1],
        ["two new points above, with the same title, are both added", ["second", "third", "new above", "old text", "new below"], 2],
      ];
      for (const [name, points, added] of steps) {
        summary(points);
        assert.deepEqual(run(), { added, mentions: 0, fromSummaries: added }, name);
        assert.deepEqual(texts(), [...points].sort(), name);
        assert.deepEqual(run(), nothing, `${name}, once`);
        checks += 3;
      }
      ok(readProposals(bf).items.find((i) => i.cid === old).status === "rejected", "the decided point keeps its decision");
      summary(["edited old text"]);
      assert.deepEqual(run(), { added: 0, mentions: 1, fromSummaries: 0 }, "an edited point stays a mention");
      fs.rmdirSync(broken);
      run();
      ok(!!readProposals(bf).backfilled, "a complete run ends the backfill");
      assert.deepEqual(run(), nothing);
      checks += 2;
    }
    console.log(`${checks} intake integrity regression checks passed`);
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(root, { recursive: true, force: true });
  }
}
