// Intake admission, claims, expiry and reopen (gh-contract 3.1 to 3.3, tests Q1 to Q9).
// Disposable workspaces only; time is the `now` the intake takes, so no test waits.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { acceptCandidate, addCandidate, admitCandidate, mutateQueue, readQueue, rejectCandidate, runIntake } from "./queue.mjs";
import { admit, claimKey, heldOrder } from "./queue-state.mjs";

const CLI = fileURLToPath(new URL("../../../ops/scripts/lessons.mjs", import.meta.url));

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-14T08:00:00.000Z");

if (process.argv[2] === "--child") {
  // Intake-side writer: admit one held-back item while the parent decides another.
  const [ws, cid] = process.argv.slice(3);
  for (let i = 0; i < 20; i++) mutateQueue(ws, (q) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2); q.testCounter = (q.testCounter ?? 0) + 1; });
  admitCandidate(ws, cid, { now: T0 });
} else {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-intake-admission-"));
  let checks = 0;
  const ok = (condition, message) => { assert.ok(condition, message); checks++; };
  const workspace = (name) => {
    const ws = path.join(root, name);
    fs.mkdirSync(path.join(ws, "content", "vault", "lessons"), { recursive: true });
    fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
    return ws;
  };
  const sessionLog = (ws, name, date, candidates) => {
    const dir = path.join(ws, "content/missions/general/sessions", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "interaction-log.md"), `---\n${date ? `date: ${date}\n` : ""}session_id: ${name}\n---\n\`\`\`yaml\nlesson-candidates: ${JSON.stringify(candidates)}\n\`\`\`\n`);
  };
  const TOPICS = ["junction target", "stale lock file", "CRLF in hooks", "port already bound", "heredoc quoting", "long path limit", "detached HEAD push", "locked node_modules", "token in output", "browser tab opened", "wrong worktree", "squash merge", "GraphQL rate limit", "case-insensitive path", "orphaned child process"];
  const LONG = "When the failure happens the agent keeps retrying the same call and each retry makes the state worse, so the lesson has to say what to check first, which command shows the real cause, and which tempting fix to avoid. ".repeat(6);
  // A realistic candidate: long title and summary, every optional field filled in.
  const cand = (j, over = {}) => ({
    title: `Before you touch ${TOPICS[j % TOPICS.length]} (case ${j}) read the real error first, then change one thing at a time`,
    summary: `Seen again in case ${j}: the first error is not the cause. Read it in full, name the cause in one line, and only then change anything. ${"More detail. ".repeat(8)}`.slice(0, 230),
    category: ["action", "topic", "behaviour", "preference", "reference"][j % 5],
    severity: ["high", "medium", "low"][j % 3],
    triggers: { tools: ["^Bash$"], input: [`${TOPICS[j % TOPICS.length]}`], prompt: [TOPICS[j % TOPICS.length].split(" ")[0]] },
    detail: LONG,
    ...over,
  });
  const queue = (ws) => readQueue(ws);
  const by = (ws, status) => queue(ws).items.filter((i) => i.status === status);
  const titled = (ws, title) => queue(ws).items.find((i) => i.draft.title === title);

  try {
    // ---- Q1: 15 candidates in one week, five offered, ten held back with their evidence
    const ws = workspace("fifteen");
    for (let s = 0; s < 5; s++) sessionLog(ws, `2026-12-1${s}-session-${s}`, `2026-12-1${s}`, [0, 1, 2].map((k) => cand(s * 3 + k)));
    const first = runIntake(ws, { now: T0 });
    ok(first.candidates === 15 && first.admitted === 5 && first.held === 10, `15 collected, 5 admitted, 10 held: ${JSON.stringify(first)}`);
    ok(by(ws, "pending").length === 5 && by(ws, "deferred").length === 10, "five pending, ten deferred");
    ok(queue(ws).items.every((i) => i.claimKey && i.evidence.length === 1 && i.evidence[0].source.path && i.evidence[0].draftDigest), "every item has its claim key and one piece of evidence");
    ok(by(ws, "pending").every((i) => i.admittedAt === new Date(T0).toISOString() && i.expiresAt === new Date(T0 + 30 * DAY).toISOString()), "an admitted item has admittedAt and a 30 day clock from admission");
    ok(by(ws, "deferred").every((i) => !i.admittedAt && i.expiresAt === new Date(T0 + 30 * DAY).toISOString()), "a held item keeps its evidence and its 30 day clock from creation");
    ok(by(ws, "deferred").every((i) => i.draft.detail === LONG && i.draft.summary.length > 100), "nothing of a held candidate is cut");
    const again = runIntake(ws, { now: T0 + 1000 });
    ok(again.admitted === 0 && again.candidates === 0 && by(ws, "pending").length === 5, "a second run changes nothing");

    // ---- a rolling window, not a week start
    ok(runIntake(ws, { now: T0 + 6 * DAY }).admitted === 0, "no room before the window has passed");
    ok(runIntake(ws, { now: T0 + 7 * DAY + 1 }).admitted === 5 && by(ws, "pending").length === 10, "the window frees five places after seven days");
    ok(runIntake(ws, { now: T0 + 14 * DAY + 2 }).admitted === 5 && by(ws, "deferred").length === 0, "nothing is dropped: all fifteen are offered in the end");
    // The first five were admitted at T0 + 0: they expire 30 days after admission, the later ones later.
    runIntake(ws, { now: T0 + 30 * DAY + 3 });
    ok(by(ws, "expired").length === 5 && by(ws, "pending").length === 10, "expiry counts from each item's admission");

    // ---- the empty case
    const empty = workspace("empty");
    const none = runIntake(empty, { now: T0 });
    ok(none.candidates === 0 && none.admitted === 0 && none.held === 0 && queue(empty).items.length === 0, "an empty workspace has nothing to admit and does not fail");
    ok(admit([], { now: T0 }).length === 0, "admit of no items is empty");

    // ---- Q2 and the old queue: pending items before admission existed
    const legacy = workspace("legacy");
    const lq = path.join(legacy, ".dodd/lessons/queue.json");
    fs.mkdirSync(path.dirname(lq), { recursive: true });
    const old = (n, extra = {}) => ({ cid: `log:old/${n}.md#draft-x${n}`, status: "pending", source: { kind: "log", path: `old/${n}.md`, session: `old-${n}`, date: "2026-11-01" }, draft: cand(n + 30), why: "", created: "2026-11-01T00:00:00.000Z", ...extra });
    fs.writeFileSync(lq, JSON.stringify({ version: 1, seen: {}, items: [old(1, { expiresAt: "2026-12-01T00:00:00.000Z" }), old(2, { expiresAt: "2026-12-20T00:00:00.000Z" }), old(3), old(4, { status: "accepted", lesson: "kept", decidedAt: "2026-11-02T00:00:00.000Z" })], recurrences: {}, escalations: {} }));
    for (let s = 0; s < 2; s++) sessionLog(legacy, `2026-12-0${s + 1}-new-${s}`, `2026-12-0${s + 1}`, [0, 1, 2].map((k) => cand(s * 3 + k)));
    const lr = runIntake(legacy, { now: T0 });
    ok(lr.admitted === 5 && lr.held === 1, "old pending items do not use the new budget: five of the six new ones are admitted");
    const items1 = queue(legacy).items;
    const o1 = items1.find((i) => i.cid.endsWith("x1")), o3 = items1.find((i) => i.cid.endsWith("x3"));
    ok(o1.status === "expired" && o1.expiredFrom === "pending", "an old item past its expiry expires as before");
    ok(!o3.expiresAt && !o3.admittedAt && o3.status === "pending", "an old item with no expiresAt still has none and was not admitted");
    ok(items1.find((i) => i.cid.endsWith("x2")).status === "pending" && !items1.find((i) => i.cid.endsWith("x2")).admittedAt, "an old pending item stays pending, not counted");
    const snapshot = JSON.stringify(queue(legacy).items);
    runIntake(legacy, { now: T0 });
    ok(JSON.stringify(queue(legacy).items) === snapshot, "the second run on the old queue changes no item");
    ok(items1.every((i) => i.evidence?.length === 1 && "claimKey" in i), "old items are backfilled once with a claim key and their evidence");
    const listed = spawnSync(process.execPath, [CLI, "queue", "--ws", legacy], { encoding: "utf8", env: { ...process.env, DODD_HOME: "", DODD_NO_BROWSER: "1" } });
    ok(listed.stdout.split("never expires").length === 2 && /x3\n.*\n.*\n\s+never expires/.test(listed.stdout), `queue says of the one item without expiresAt that it never expires (${listed.stderr})`);

    // ---- Q3: one claim, several pieces of evidence
    const claims = workspace("claims");
    sessionLog(claims, "2026-12-01-first", "2026-12-01", [cand(0), cand(1), cand(2)]);
    runIntake(claims, { now: T0 });
    const original = titled(claims, cand(0).title);
    // Same claim, another source: different case and punctuation, a different summary.
    sessionLog(claims, "2026-12-02-second", "2026-12-02", [{ ...cand(0), title: cand(0).title.toUpperCase() + "!!", summary: "Said another way." }]);
    const second = runIntake(claims, { now: T0 + DAY });
    ok(second.candidates === 0 && second.claims === 1 && second.claimOf[0].into === original.cid, "the same claim from another source is no new item and names the earlier one");
    ok(titled(claims, cand(0).title).evidence.length === 2 && queue(claims).items.length === 3, "evidence was added to the first item");
    ok(titled(claims, cand(0).title).evidence.map((e) => e.source.session).join() === "2026-12-01-first,2026-12-02-second", "evidence names both sessions");
    ok(runIntake(claims, { now: T0 + 2 * DAY }).claims === 0 && titled(claims, cand(0).title).evidence.length === 2, "re-reading the same source adds nothing");
    ok(claimKey({ title: "A  b!", category: "topic" }) === claimKey({ title: "a B", category: "topic" }) && claimKey({ title: "a b", category: "action" }) !== claimKey({ title: "a b", category: "topic" }) && claimKey({ title: "?!" }) === null, "claim key: normalised title and category; nothing left is no claim");

    // accepted: a recurrence of its lesson
    const accepted = acceptCandidate(claims, original.cid, { id: "read-error-first" });
    sessionLog(claims, "2026-12-03-third", "2026-12-03", [{ ...cand(0), summary: "A third telling." }]);
    const third = runIntake(claims, { now: T0 + 3 * DAY });
    const recs = queue(claims).recurrences[accepted.lesson] ?? [];
    ok(third.claims === 1 && recs.length === 1 && recs[0].path.includes("2026-12-03-third") && titled(claims, cand(0).title).status === "accepted", "a claim seen again after its lesson was accepted is recorded as a recurrence of that lesson");
    ok(runIntake(claims, { now: T0 + 4 * DAY }).recurrences === 0 && (queue(claims).recurrences[accepted.lesson] ?? []).length === 1, "and only once");
    // rejected: stays rejected, evidence counted
    const rejected = titled(claims, cand(1).title);
    rejectCandidate(claims, rejected.cid);
    sessionLog(claims, "2026-12-04-fourth", "2026-12-04", [{ ...cand(1), summary: "Same idea again." }]);
    runIntake(claims, { now: T0 + 5 * DAY });
    ok(titled(claims, cand(1).title).status === "rejected" && titled(claims, cand(1).title).evidence.length === 2 && by(claims, "pending").length === 1, "a rejected claim stays rejected and counts its sightings");

    // ---- Q4 and Q5: expiry, then reopen only on distinct evidence after the expiry
    const reopen = workspace("reopen");
    sessionLog(reopen, "2026-12-01-origin", "2026-12-01", [cand(5)]);
    runIntake(reopen, { now: T0 });
    const expiryAt = T0 + 31 * DAY;
    runIntake(reopen, { now: expiryAt });
    let item = titled(reopen, cand(5).title);
    ok(item.status === "expired" && item.expiredFrom === "pending" && item.expiredAt === new Date(expiryAt).toISOString(), "a pending item expires 30 days after admission and stays in the queue");
    // Evidence from a new session, but dated before the expiry: appended, not reopened.
    sessionLog(reopen, "2026-12-20-before", "2026-12-20", [{ ...cand(5), summary: "Seen before it expired." }]);
    runIntake(reopen, { now: expiryAt + DAY, maxNewPerWeek: 0 });
    item = titled(reopen, cand(5).title);
    ok(item.status === "expired" && item.evidence.length === 2, "evidence dated before the expiry does not reopen it");
    // The same source and the same session again: never.
    sessionLog(reopen, "2026-12-01-origin", "2026-12-01", [cand(5), cand(6)]);
    runIntake(reopen, { now: expiryAt + 2 * DAY, maxNewPerWeek: 0 });
    ok(titled(reopen, cand(5).title).status === "expired" && titled(reopen, cand(5).title).evidence.length === 2, "re-reading the same source never reopens it");
    // New session, new source, dated after the expiry: reopened, held, first in line.
    sessionLog(reopen, "2027-01-20-after", "2027-01-20", [{ ...cand(5), summary: "Back again, after it expired." }]);
    const reopened = runIntake(reopen, { now: expiryAt + 10 * DAY, maxNewPerWeek: 0 });
    item = titled(reopen, cand(5).title);
    ok(reopened.reopened === 1 && item.status === "deferred" && item.reopens === 1 && item.reopenedAt && item.evidence.length === 3, "distinct evidence after the expiry reopens it as deferred");
    ok(item.history.length === 1 && item.history[0].event === "expired" && item.history[0].at === new Date(expiryAt).toISOString() && !item.expiredAt, "the earlier expiry is kept in history");
    ok(Date.parse(item.expiresAt) > expiryAt + 10 * DAY, "a reopened item gets a new clock, not the old one that has already passed");
    const plain = titled(reopen, cand(6).title);
    ok(heldOrder(queue(reopen).items)[0].cid === item.cid, "the reopened item is first in line");
    ok(admit(queue(reopen).items, { now: expiryAt + 10 * DAY, max: 1 }).length === 1 && admit(queue(reopen).items, { now: expiryAt + 10 * DAY, max: 1 })[0].cid === item.cid && plain.status === "deferred", "with one place left it is admitted before an older plain candidate");
    runIntake(reopen, { now: expiryAt + 10 * DAY, maxNewPerWeek: 1 });
    ok(titled(reopen, cand(5).title).status === "pending", "and it needs budget like everything else");

    // ---- Q6: a changed source of a decided item needs budget and ranks second
    const rev = workspace("revision");
    sessionLog(rev, "2026-12-01-rev", "2026-12-01", [cand(7), cand(8)]);
    runIntake(rev, { now: T0 });
    rejectCandidate(rev, titled(rev, cand(7).title).cid);
    sessionLog(rev, "2026-12-01-rev", "2026-12-01", [{ ...cand(7), summary: "Revised draft of a rejected idea." }, cand(8)]);
    runIntake(rev, { now: T0 + DAY, maxNewPerWeek: 0 });
    const revision = queue(rev).items.find((i) => i.draft.summary === "Revised draft of a rejected idea.");
    ok(revision.status === "deferred" && revision.revises && queue(rev).items.find((i) => i.cid === revision.revises).status === "rejected", "a revision of a rejected item is held back, the decision stays");
    ok(heldOrder([...queue(rev).items, { ...revision, cid: "z", revises: undefined, evidence: [...revision.evidence, ...revision.evidence.map((e) => ({ ...e, source: { ...e.source, session: "other" } }))] }])[0].cid === revision.cid, "a revision of a decided item ranks before a plain item with more evidence");
    // A revision of an item that is still waiting takes its place: status and clock.
    sessionLog(rev, "2026-12-01-rev", "2026-12-01", [{ ...cand(7), summary: "Revised draft of a rejected idea." }, { ...cand(8), summary: "Second telling of the waiting one." }]);
    runIntake(rev, { now: T0 + 2 * DAY });
    const waiting = queue(rev).items.filter((i) => i.draft.title === cand(8).title);
    ok(waiting.length === 2 && waiting[1].status === waiting[0].status && waiting[1].expiresAt === waiting[0].expiresAt && !waiting[1].admittedAt, "a revision of a waiting item takes its status and clock and is not counted twice");

    // ---- Q7: Admit now
    const over = workspace("override");
    for (let j = 0; j < 7; j++) addCandidate(over, { source: { kind: "migration", path: `migrate/${j}`, date: "2026-12-14" }, draft: cand(j + 50) }, { now: T0 });
    ok(by(over, "pending").length === 5 && by(over, "deferred").length === 2, "addCandidate holds back like any other source: six or seven in a week, five offered");
    const heldCid = by(over, "deferred")[0].cid;
    admitCandidate(over, heldCid, { now: T0 + DAY });
    ok(titled(over, queue(over).items.find((i) => i.cid === heldCid).draft.title).status === "pending", "Admit now offers it over the budget");
    ok(admit(queue(over).items, { now: T0 + 6 * DAY }).length === 0 && queue(over).items.filter((i) => i.admittedAt).length === 6, "and it counts in the window");
    assert.throws(() => admitCandidate(over, heldCid), /already pending/); checks++;
    assert.throws(() => admitCandidate(over, "nope"), /no candidate/); checks++;

    // ---- Q8: version 1 readers
    const q8 = JSON.parse(fs.readFileSync(path.join(over, ".dodd/lessons/queue.json"), "utf8"));
    ok(q8.version === 1 && Array.isArray(q8.items) && q8.items.every((i) => typeof i.cid === "string" && typeof i.status === "string"), "the queue is still version 1 with the same required keys");
    ok(q8.items.filter((i) => i.status === "pending").length === 6, "a reader that lists pending items sees the admitted ones and ignores the held");

    // ---- Q9: intake and a decision at the same time
    const race = workspace("race");
    for (let j = 0; j < 7; j++) addCandidate(race, { source: { kind: "migration", path: `migrate/${j}`, date: "2026-12-14" }, draft: cand(j + 70) }, { now: T0 });
    const toAdmit = by(race, "deferred")[0].cid;
    const toReject = by(race, "pending")[0].cid;
    const child = new Promise((resolve, reject) => {
      const c = spawn(process.execPath, [fileURLToPath(import.meta.url), "--child", race, toAdmit], { windowsHide: true, stdio: "ignore" });
      c.on("error", reject);
      c.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`child failed ${code}`))));
    });
    for (let i = 0; i < 5; i++) mutateQueue(race, (q) => { q.parentCounter = (q.parentCounter ?? 0) + 1; });
    rejectCandidate(race, toReject);
    await child;
    const rq = queue(race);
    ok(rq.items.find((i) => i.cid === toAdmit).status === "pending" && rq.items.find((i) => i.cid === toReject).status === "rejected" && rq.parentCounter === 5 && rq.testCounter === 20, "one lock: both effects are kept");

    // ---- facts: an expired signature comes back after three sessions fail the same way again
    const facts = workspace("facts");
    const writeFacts = (session, at) => {
      const dir = path.join(facts, ".dodd/sessions", session);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "facts.jsonl"), `${JSON.stringify({ v: 1, at: new Date(at).toISOString(), session, errors: [{ tool: "Bash", sig: "EBUSY resource busy or locked", n: 3 }] })}\n`);
    };
    for (const s of ["a", "b", "c"]) writeFacts(`fact-${s}`, T0 - DAY);
    runIntake(facts, { now: T0 });
    const factItem = () => queue(facts).items.find((i) => i.cid.startsWith("facts:error:"));
    ok(factItem().claimKey === factItem().cid && factItem().status === "pending", "a facts candidate is its own claim, by its signature");
    runIntake(facts, { now: T0 + 31 * DAY });
    ok(factItem().status === "expired", "facts candidate expires like the others");
    writeFacts("fact-d", T0 + 32 * DAY); writeFacts("fact-e", T0 + 32 * DAY);
    runIntake(facts, { now: T0 + 33 * DAY, maxNewPerWeek: 0 });
    ok(factItem().status === "expired", "two later sessions are not enough to reopen it");
    writeFacts("fact-f", T0 + 32 * DAY);
    runIntake(facts, { now: T0 + 33 * DAY + 1, maxNewPerWeek: 0 });
    ok(factItem().status === "deferred" && factItem().reopens === 1, "three sessions after the expiry reopen it");

    // ---- council round: settings outside the job, revisions that keep their evidence, superseded drafts, retitles, undated evidence
    const set = workspace("settings");
    sessionLog(set, "2026-12-01-set", "2026-12-01", [cand(40)]);
    runIntake(set, { now: T0, maxNewPerWeek: 0, expiryDays: 10 });
    for (let j = 0; j < 3; j++) addCandidate(set, { source: { kind: "migration", path: `migrate/set-${j}`, date: "2026-12-14" }, draft: cand(j + 41) });
    const setItems = queue(set).items.filter((i) => i.source.kind === "migration");
    ok(setItems.every((i) => i.status === "deferred" && Date.parse(i.expiresAt) - Date.parse(i.created) === 10 * DAY), "addCandidate takes the recorded budget and expiry when the caller gives none");
    runIntake(set, { now: T0 + 1000 });
    ok(queue(set).intake.maxNewPerWeek === 0 && queue(set).intake.expiryDays === 10 && by(set, "pending").length === 0, "a plain intake keeps the recorded settings instead of the defaults");

    const rev2 = workspace("revision-evidence");
    sessionLog(rev2, "2026-12-01-one", "2026-12-01", [cand(45)]);
    sessionLog(rev2, "2026-12-02-two", "2026-12-02", [cand(45)]);
    runIntake(rev2, { now: T0, maxNewPerWeek: 0 });
    ok(titled(rev2, cand(45).title).evidence.length === 2, "a held claim is seen in two sessions");
    const ownerSession = titled(rev2, cand(45).title).source.session; // the source that made the item, not the one that only added evidence
    sessionLog(rev2, ownerSession, ownerSession.slice(0, 10), [{ ...cand(45), summary: "Edited in its first source." }]);
    const heldRun = runIntake(rev2, { now: T0 + DAY, maxNewPerWeek: 0 });
    const edited = queue(rev2).items.find((i) => i.draft.summary === "Edited in its first source.");
    ok(edited.status === "deferred" && edited.evidence.length === 3 && new Set(edited.evidence.map((e) => e.source.session)).size === 2, "a revision of a waiting item carries its evidence, so its rank stays");
    const older = queue(rev2).items.find((i) => i.cid === edited.revises);
    ok(heldRun.held === 1 && heldOrder(queue(rev2).items).length === 1 && heldOrder(queue(rev2).items)[0].cid === edited.cid, "the superseded draft is not counted as held");
    assert.throws(() => admitCandidate(rev2, older.cid), /superseded/); checks++;
    ok(queue(rev2).items.find((i) => i.cid === older.cid).status === "deferred", "and Admit now refused it without changing it");
    const cli = spawnSync(process.execPath, [CLI, "queue", "--held", "--ws", rev2], { encoding: "utf8", env: { ...process.env, DODD_HOME: "", DODD_NO_BROWSER: "1" } });
    ok(cli.status === 0 && cli.stdout.includes(edited.cid) && !cli.stdout.includes(older.cid) && /1 held back/.test(cli.stdout), "queue --held lists only the draft that replaced it");
    // A reopened item that is edited stays reopened and first in line.
    const rr = titled(reopen, cand(5).title);
    sessionLog(reopen, "2027-01-20-after", "2027-01-20", [{ ...cand(5), summary: "Back again, edited." }]);
    runIntake(reopen, { now: expiryAt + 11 * DAY, maxNewPerWeek: 0 });
    const reopenedRev = queue(reopen).items.find((i) => i.draft.summary === "Back again, edited.");
    ok(rr && reopenedRev.reopens === 1 && reopenedRev.history.length === 1 && reopenedRev.evidence.length >= 3, "a revision of a reopened item keeps its reopens, history and evidence");

    // A retitle in the same source is a revision, not a claim against itself.
    const retitle = workspace("retitle");
    sessionLog(retitle, "2026-12-01-retitle", "2026-12-01", [cand(50)]);
    runIntake(retitle, { now: T0 });
    sessionLog(retitle, "2026-12-01-retitle", "2026-12-01", [{ ...cand(50), title: cand(50).title.toUpperCase(), summary: "Improved wording." }]);
    runIntake(retitle, { now: T0 + DAY });
    const live = queue(retitle).items.filter((i) => !i.supersededBy);
    ok(live.length === 1 && live[0].draft.summary === "Improved wording." && live[0].revises && live[0].status === "pending", "a retitle in the same source replaces the draft instead of being dropped");

    // Evidence with no date never reopens an item.
    const undated = workspace("undated");
    sessionLog(undated, "2026-12-01-undated", "2026-12-01", [cand(55)]);
    runIntake(undated, { now: T0 });
    runIntake(undated, { now: T0 + 31 * DAY });
    sessionLog(undated, "2026-12-09-nodate", null, [{ ...cand(55), summary: "Seen in a log without a date." }]);
    runIntake(undated, { now: T0 + 40 * DAY, maxNewPerWeek: 0 });
    ok(titled(undated, cand(55).title).status === "expired" && titled(undated, cand(55).title).evidence.length === 2, "undated evidence is kept but never reopens an expired claim");

    console.log(`${checks} intake admission checks passed`);
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(root, { recursive: true, force: true });
  }
}
