// A decision applies to the item as it was shown (shown-state.mjs), on disposable workspaces:
//   - the digest covers every stored field a decision puts into effect;
//   - a changed or decided item is refused with its reason, and no file changes;
//   - edits don't replace the check; a newer draft and a changed merge target are refused too;
//   - without `expected` every decision works as before;
//   - a lock that could not be filled, as on a full disk, is not left behind, and nobody else's is taken away.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LESSONS_DIR, NOTE_MAX, ShownStateError, acceptCandidate, addCandidate, admitCandidate, askCandidateChanges, askProposalChanges, changesAskedOf, issueDigest, markProposalDone, mergeCandidate, mergeProposal, mutateQueue,
  proposalIssue, proposalToIssue, proposalToLesson, proposalToTask, readProposals, readQueue, rejectCandidate, rejectProposal, rejectionOutcomeOf, runIntake, shownDigest,
} from "./index.mjs";
import { sourceCandidate } from "./queue-state.mjs";

const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "dodd-shown-state-"));
let n = 0, passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`  ok  ${name}`); };
const DRAFT = { title: "Check the port", summary: "Check the port first.", detail: "Longer.", category: "action", severity: "low", triggers: { tools: ["^Bash$"], input: ["port"] }, always: false, guard: "ask", id: "check-port" };

/** A workspace with one offered candidate (c), one held back (h), two lessons and two ideas. */
function workspace() {
  const ws = path.join(root, `ws-${++n}`);
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true }); fs.writeFileSync(path.join(ws, rel), text); };
  put("dodd.config.yaml", "{}\n");
  for (const id of ["alpha", "beta"]) put(`${LESSONS_DIR}/${id}/README.md`, `---\ntype: lesson\nid: ${id}\ntitle: ${id}\nsummary: About ${id}.\ncategory: action\nstatus: active\nseverity: low\ntriggers:\n  prompt: [${id}]\ncreated: 2026-10-01\nlast_verified: 2026-10-01\nsources: []\n---\n\nBody.\n`);
  const candidate = (cid, status, more = {}) => ({ cid, status, source: { kind: "log", path: "missions/m/sessions/s/summary.md" }, draft: structuredClone(DRAFT), why: "It failed twice", created: "2026-12-01T09:00:00.000Z", ...more });
  put(".dodd/lessons/queue.json", JSON.stringify({ version: 1, seen: {}, items: [candidate("c", "pending"), candidate("h", "deferred", { draft: { ...DRAFT, id: "held", title: "Held" } })], recurrences: {}, escalations: {}, memoryBaseline: null }));
  const idea = (cid, title) => ({ cid, key: cid, status: "pending", source: { kind: "log", path: "missions/m/sessions/s/summary.md", session: "s", date: "2026-12-01" }, draft: { title, summary: `${title}.`, layer: "core", evidence: ["Seen once"], detail: "The long case." }, mentions: [], created: "2026-12-01T09:00:00.000Z" });
  put(".dodd/proposals/queue.json", JSON.stringify({ version: 1, seen: {}, items: [idea("p", "Cache the brief"), idea("q", "Name the ports")], backfilled: null }));
  const lesson = (id) => path.join(ws, LESSONS_DIR, id, "README.md");
  const edit = (queue, cid, change) => {
    const file = path.join(ws, ".dodd", queue, "queue.json"), q = JSON.parse(fs.readFileSync(file, "utf8"));
    change(q.items.find((i) => i.cid === cid));
    fs.writeFileSync(file, JSON.stringify(q));
  };
  return {
    ws, lesson, edit,
    c: (cid = "c") => readQueue(ws).items.find((i) => i.cid === cid),
    p: (cid = "p") => readProposals(ws).items.find((i) => i.cid === cid),
    text: (id) => fs.readFileSync(lesson(id), "utf8"),
    files: () => Object.fromEntries(fs.readdirSync(ws, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => [path.join(e.parentPath, e.name), fs.readFileSync(path.join(e.parentPath, e.name), "utf8")])),
  };
}
/** The call is refused for `reason`, and no file of the workspace is added, changed or removed. */
function refused(w, reason, fn, at) {
  const before = w.files();
  assert.throws(fn, (e) => {
    assert.ok(e instanceof ShownStateError, `${e.stack}`);
    assert.equal(e.reason, reason);
    if (at !== undefined) assert.equal(e.at, at);
    assert.match(e.message, /^[A-Z][^:\\/]+\.$/, "one or two plain sentences without a path");
    return true;
  });
  assert.deepEqual(w.files(), before, "nothing is written");
}

const gh = (posted) => (args) => { posted.push(args); return { status: 0, stdout: "https://example.org/o/r/issues/1\n", stderr: "" }; };
const clean = () => ({ findings: 0, lines: [] });
/** Every decision on the candidate and the idea, with the options it is given. */
const CANDIDATE = {
  accept: (w, o) => acceptCandidate(w.ws, "c", {}, o),
  "accept with edits": (w, o) => acceptCandidate(w.ws, "c", { title: "My own title", summary: "Mine.", triggers: { tools: ["^Read$"] } }, o),
  merge: (w, o) => mergeCandidate(w.ws, "c", "alpha", o),
  reject: (w, o) => rejectCandidate(w.ws, "c", o),
};
const IDEA = {
  reject: (w, o) => rejectProposal(w.ws, "p", "No", o),
  merge: (w, o) => mergeProposal(w.ws, "p", "q", o),
  lesson: (w, o) => proposalToLesson(w.ws, "p", {}, o),
  task: (w, o) => proposalToTask(w.ws, "p", "T-0001", o),
  "a task it makes": (w, o) => proposalToTask(w.ws, "p", (i) => `T-${i.draft.title.length}`, o),
  done: (w, o) => markProposalDone(w.ws, "p", { note: "#1", ...o }),
  issue: (w, o) => proposalToIssue(w.ws, "p", { repo: "o/r", runGh: gh([]), scan: clean, ...o }),
};

try {
  check("the digest covers every stored field a decision writes, unshortened, and leaves out advice", () => {
    const w = workspace(), was = shownDigest("candidate", w.c());
    const long = "x".repeat(5000);
    for (const change of [
      (i) => { i.draft.title += "."; }, (i) => { i.draft.summary += " "; }, (i) => { i.draft.detail = long; }, (i) => { i.draft.id = "other"; }, (i) => { i.draft.category = "topic"; }, (i) => { i.draft.severity = "high"; },
      (i) => { i.draft.always = true; }, (i) => { i.draft.guard = "deny"; }, (i) => { delete i.draft.guard; }, (i) => { i.draft.triggers.tools.push("^Read$"); }, (i) => { i.draft.portable = true; }, (i) => { i.draft.later = 1; },
      (i) => { i.why = "Another reason"; }, (i) => { i.source.path = "other.md"; }, (i) => { i.source.kind = "memory"; }, (i) => { i.source.memFile = "m.md"; }, (i) => { i.supersededBy = "c2"; },
    ]) {
      const item = structuredClone(w.c());
      change(item);
      assert.notEqual(shownDigest("candidate", item), was, String(change));
    }
    const long1 = { ...w.c(), draft: { ...DRAFT, detail: `${long}1` } }, long2 = { ...w.c(), draft: { ...DRAFT, detail: `${long}2` } };
    assert.notEqual(shownDigest("candidate", long1), shownDigest("candidate", long2));
    const advice = { ...w.c(), status: "deferred", suggestion: { action: "reject", note: "x", at: "" }, evidence: [], expiresAt: "2027-01-01" };
    assert.equal(shownDigest("candidate", advice), was);
    assert.equal(shownDigest("candidate", { ...w.c(), draft: Object.fromEntries(Object.entries(DRAFT).reverse()) }), was, "the order of the keys doesn't count");
    const idea = w.p(), before = shownDigest("proposal", idea);
    assert.notEqual(shownDigest("proposal", { ...idea, mentions: [{ cid: "q", path: "x", date: null }] }), before, "its mentions go into the issue and the task");
    assert.notEqual(shownDigest("candidate", idea), before, "a digest holds for one kind only");
    assert.match(before, /^[0-9a-f]{64}$/);
  });

  check("a changed candidate or idea is refused, also when the owner sent edits; nothing is written", () => {
    for (const [name, decide] of Object.entries(CANDIDATE)) {
      const w = workspace(), expected = shownDigest("candidate", w.c());
      w.edit("lessons", "c", (i) => { i.draft.always = true; i.draft.guard = "deny"; });
      refused(w, "changed", () => decide(w, { expected }), null);
      assert.ok(decide(w, { expected: shownDigest("candidate", w.c()) }), `${name}: the item as it is now is taken`);
    }
    for (const [name, decide] of Object.entries(IDEA)) {
      const w = workspace(), expected = shownDigest("proposal", w.p());
      w.edit("proposals", "p", (i) => { i.draft.detail = "Something else."; });
      refused(w, "changed", () => decide(w, { expected }), null);
      assert.ok(decide(w, { expected: shownDigest("proposal", w.p()) }), `${name}: the item as it is now is taken`);
    }
  });

  check("one that was decided meanwhile says so with its time, also when it changed too; one that is gone or expired is changed", () => {
    for (const [name, decide] of Object.entries(CANDIDATE)) {
      const w = workspace(), expected = shownDigest("candidate", w.c());
      mergeCandidate(w.ws, "c", "beta");
      w.edit("lessons", "c", (i) => { i.draft.title = "Changed as well"; });
      refused(w, "decided", () => decide(w, { expected }), w.c().decidedAt);
      w.edit("lessons", "c", (i) => { delete i.decidedAt; });
      refused(w, "decided", () => decide(w, { expected }), null);
      w.edit("lessons", "c", (i) => { i.status = "expired"; });
      refused(w, "changed", () => decide(w, { expected }), null);
      w.edit("lessons", "c", (i) => { i.cid = "gone"; });
      refused(w, "changed", () => decide(w, { expected }), null);
      assert.throws(() => decide(w), (e) => !(e instanceof ShownStateError) && /no candidate/.test(e.message), name);
    }
    for (const decide of Object.values(IDEA)) {
      const w = workspace(), expected = shownDigest("proposal", w.p());
      proposalToTask(w.ws, "p", "T-0009");
      refused(w, "decided", () => decide(w, { expected }), w.p().decided);
      w.edit("proposals", "p", (i) => { i.cid = "gone"; });
      refused(w, "changed", () => decide(w, { expected }), null);
    }
  });

  check("an idea with an issue or a task is marked done as it was shown; a changed one, and one that is done, is refused", () => {
    const sent = (send) => { const w = workspace(); send(w); return { w, expectedSent: shownDigest("sent-proposal", w.p()) }; };
    const issue = (w) => proposalToIssue(w.ws, "p", { repo: "o/r", runGh: gh([]), scan: clean }), task = (w) => proposalToTask(w.ws, "p", "T-0009");
    for (const send of [issue, task]) {
      const { w, expectedSent } = sent(send), was = w.p();
      const done = markProposalDone(w.ws, "p", { note: "#12", expectedSent });
      assert.deepEqual([done.status, done.outcome], ["done", { ref: was.outcome.ref, note: "#12", was: was.status }]);
      refused(w, "decided", () => markProposalDone(w.ws, "p", { note: "#13", expectedSent }), w.p().decided);
      for (const change of [(i) => { i.draft.summary = "Another."; }, (i) => { i.outcome.ref = "T-0010"; }, (i) => { i.status = "pending"; delete i.outcome; }, (i) => { i.cid = "gone"; }]) {
        const other = sent(send);
        other.w.edit("proposals", "p", change);
        refused(other.w, "changed", () => markProposalDone(other.w.ws, "p", { note: "#12", expectedSent: other.expectedSent }));
      }
      // The digest of one that waits is another one: a page from before it was sent can't close it.
      const early = workspace(), expected = shownDigest("proposal", early.p());
      send(early);
      refused(early, "decided", () => markProposalDone(early.ws, "p", { note: "#12", expected }));
    }
  });

  check("a rejection that is sent twice is one rejection; a changed or otherwise decided item isn't one", () => {
    const w = workspace(), expected = shownDigest("candidate", w.c());
    rejectCandidate(w.ws, "c", { expected });
    const once = w.files();
    assert.deepEqual(rejectCandidate(w.ws, "c", { expected }), { cid: "c" });
    assert.deepEqual(w.files(), once);
    w.edit("lessons", "c", (i) => { i.draft.title = "Another"; });
    refused(w, "decided", () => rejectCandidate(w.ws, "c", { expected }));
  });

  check("a held candidate: the digest holds from Admit to Accept, and Admit is refused for a changed one", () => {
    const w = workspace(), expected = shownDigest("candidate", w.c("h"));
    admitCandidate(w.ws, "h", { expected });
    const before = w.files();
    assert.equal(admitCandidate(w.ws, "h", { expected }).status, "pending", "offered meanwhile: what the click asks for is done");
    assert.deepEqual(w.files(), before, "and nothing is written");
    assert.throws(() => admitCandidate(w.ws, "h"), /already pending/, "without expected as before");
    assert.equal(acceptCandidate(w.ws, "h", {}, { expected }).lesson, "held");
    refused(w, "decided", () => admitCandidate(w.ws, "h", { expected }));
    const other = workspace();
    other.edit("lessons", "h", (i) => { i.draft.summary = "Another."; });
    refused(other, "changed", () => admitCandidate(other.ws, "h", { expected }));
    assert.equal(admitCandidate(other.ws, "h").status, "pending");
  });

  check("a newer draft of the same source: neither the older item nor the newer one takes the old digest", () => {
    const w = workspace(), expected = shownDigest("candidate", w.c());
    const newer = mutateQueue(w.ws, (q) => { const { item } = sourceCandidate(q, { source: w.c().source, draft: { ...DRAFT, guard: "deny" } }); q.items.push(item); return item.cid; });
    assert.equal(w.c().supersededBy, newer);
    refused(w, "changed", () => acceptCandidate(w.ws, "c", {}, { expected }));
    refused(w, "changed", () => acceptCandidate(w.ws, newer, {}, { expected }));
  });

  check("a merge is bound to what it goes into: the lesson's fields and text, or the other idea and its state", () => {
    for (const change of [(t) => t.replace("About alpha", "About all"), (t) => t.replace("Body.", "Another body."), (t) => t.replace("severity: low", "severity: low\nguard: ask"), () => "---\n: [\n---\n", null]) {
      const w = workspace(), into = { expected: shownDigest("candidate", w.c()), expectedInto: shownDigest("lesson-target", w.text("alpha")) };
      if (change) fs.writeFileSync(w.lesson("alpha"), change(w.text("alpha")));
      else fs.rmSync(w.lesson("alpha"));
      if (change?.toString().includes(": [")) assert.throws(() => mergeCandidate(w.ws, "c", "alpha", into), /parse/); // it can't be edited at all
      else refused(w, "changed", () => mergeCandidate(w.ws, "c", "alpha", into));
      assert.equal(w.c().status, "pending");
    }
    const w = workspace(), expectedInto = shownDigest("lesson-target", w.text("alpha"));
    addCandidate(w.ws, { source: { kind: "log", path: "x.md" }, draft: { title: "Another one", summary: "S.", category: "topic" } }, { maxNewPerWeek: 50 });
    mergeCandidate(w.ws, readQueue(w.ws).items.at(-1).cid, "alpha");
    assert.equal(mergeCandidate(w.ws, "c", "alpha", { expected: shownDigest("candidate", w.c()), expectedInto }).lesson, "alpha", "another merge into it changes only its sources");

    for (const change of [(i) => { i.draft.title = "Other"; }, (i) => { i.status = "rejected"; }, (i) => { i.cid = "gone"; }]) {
      const v = workspace(), given = { expected: shownDigest("proposal", v.p()), expectedInto: shownDigest("proposal-target", v.p("q")) };
      v.edit("proposals", "q", change);
      refused(v, "changed", () => mergeProposal(v.ws, "p", "q", given));
    }
    const v = workspace();
    assert.equal(mergeProposal(v.ws, "p", "q", { expected: shownDigest("proposal", v.p()), expectedInto: shownDigest("proposal-target", v.p("q")) }).cid, "q");
  });

  check("a task is made from the stored idea, once; a refused one makes no task", () => {
    const w = workspace(), made = [], make = (i) => { made.push(i.draft.title); return "T-0002"; };
    const expected = shownDigest("proposal", w.p());
    w.edit("proposals", "p", (i) => { i.draft.title = "Another"; });
    refused(w, "changed", () => proposalToTask(w.ws, "p", make, { expected }));
    assert.deepEqual(made, []);
    assert.equal(proposalToTask(w.ws, "p", make, { expected: shownDigest("proposal", w.p()) }).outcome.ref, "T-0002");
    assert.throws(() => proposalToTask(w.ws, "p", make), /already task/);
    assert.deepEqual(made, ["Another"]);
    const v = workspace();
    assert.throws(() => proposalToTask(v.ws, "p", () => { throw new Error("the task store is busy"); }), /busy/);
    assert.equal(v.p().status, "pending", "no task, no decision");
  });

  check("an issue is posted only with the text of the preview, also when the scan's findings are confirmed", () => {
    const w = workspace(), posted = [], opts = { repo: "o/r", runGh: gh(posted), scan: () => ({ findings: 1, lines: ["line 1"] }), force: true };
    const issue = proposalIssue(w.p()), expectedText = issueDigest({ repo: "o/r", ...issue });
    for (const other of [{ title: "Another title" }, { repo: "o/other" }, { instance: "home" }]) refused(w, "changed", () => proposalToIssue(w.ws, "p", { ...opts, expectedText, ...other }));
    assert.deepEqual(posted, []);
    assert.throws(() => proposalToIssue(w.ws, "p", { ...opts, force: false, expectedText }), /confirm to post anyway/);
    assert.equal(proposalToIssue(w.ws, "p", { ...opts, expectedText, expected: shownDigest("proposal", w.p()) }).status, "issue");
    assert.equal(posted[0][posted[0].indexOf("--body") + 1], issue.body);
  });

  check("without `expected` every decision takes the item as it is stored, as before", () => {
    for (const [name, decide] of Object.entries(CANDIDATE)) {
      const w = workspace();
      w.edit("lessons", "c", (i) => { i.draft.summary = "Edited since."; });
      decide(w);
      assert.notEqual(w.c().status, "pending", name);
      if (name === "accept") assert.match(w.text("check-port"), /summary: Edited since\./);
    }
    for (const [name, decide] of Object.entries(IDEA)) {
      const w = workspace();
      w.edit("proposals", "p", (i) => { i.draft.summary = "Edited since."; });
      decide(w);
      assert.notEqual(w.p().status, "pending", name);
      assert.throws(() => decide(w), (e) => !(e instanceof ShownStateError) && /is already/.test(e.message), name);
    }
  });
  check("a rejection keeps the owner's reason and who took it; without them the record is as before", () => {
    const w = workspace(), plain = workspace();
    rejectCandidate(w.ws, "c", { note: "  Too narrow.  ", decidedBy: "me" });
    rejectProposal(w.ws, "p", " Not now. ", { decidedBy: "me" });
    assert.deepEqual([w.c().decisionNote, w.c().decidedBy, w.p().outcome, w.p().decidedBy], ["Too narrow.", "me", { note: "Not now." }, "me"]);
    const once = w.files();
    assert.deepEqual(rejectCandidate(w.ws, "c", { note: "Another reason." }), { cid: "c" });
    assert.deepEqual(w.files(), once, "a second rejection changes neither the reason nor who decided");
    assert.ok(!JSON.stringify(rejectionOutcomeOf(w.ws, "c")).includes("narrow"), "the reason stays out of the tracked outcome");
    rejectCandidate(plain.ws, "c");
    rejectProposal(plain.ws, "p");
    assert.deepEqual(["decidedBy", "decisionNote"].filter((k) => k in plain.c() || k in plain.p()), [], "nobody is named by default");
    assert.deepEqual(plain.p().outcome, {});
    const before = plain.files();
    for (const decidedBy of ["agent", "", null, true]) assert.throws(() => rejectProposal(plain.ws, "q", "", { decidedBy }), /decidedBy/);
    assert.throws(() => rejectCandidate(plain.ws, "h", { decidedBy: "agent" }), /decidedBy/);
    assert.deepEqual(plain.files(), before);
  });

  check("a reason or note over the limit is refused with a sentence and never cut", () => {
    const w = workspace(), whole = "a".repeat(NOTE_MAX), long = `${whole}a`, before = w.files();
    const over = new RegExp(`must be at most ${NOTE_MAX} characters; this one has ${NOTE_MAX + 1}\\.$`);
    for (const act of [() => rejectCandidate(w.ws, "c", { note: long }), () => rejectProposal(w.ws, "p", long), () => askCandidateChanges(w.ws, "c", long), () => askProposalChanges(w.ws, "p", long)]) assert.throws(act, over);
    for (const act of [() => askCandidateChanges(w.ws, "c", "  "), () => askProposalChanges(w.ws, "p", "")]) assert.throws(act, /note is required/);
    assert.deepEqual(w.files(), before);
    askCandidateChanges(w.ws, "c", whole);
    rejectProposal(w.ws, "p", whole);
    assert.deepEqual([changesAskedOf("candidate", w.c()).note, w.p().outcome.note], [whole, whole]);
  });

  check("asking for changes decides nothing: the item waits, its digest stays, a second note replaces the first and both are kept", () => {
    for (const [kind, of, ask, cid, status] of [["candidate", "c", askCandidateChanges, "c", "pending"], ["candidate", "c", askCandidateChanges, "h", "deferred"], ["proposal", "p", askProposalChanges, "p", "pending"]]) {
      const w = workspace(), item = () => w[of](cid), expected = shownDigest(kind, item());
      assert.equal(changesAskedOf(kind, item()), null);
      ask(w.ws, cid, " Shorter, please. ", { expected });
      const first = changesAskedOf(kind, item());
      assert.deepEqual([first.note, item().status, shownDigest(kind, item())], ["Shorter, please.", status, expected]);
      const once = JSON.stringify(item());
      ask(w.ws, cid, "Shorter, please.", { expected });
      assert.equal(JSON.stringify(item()), once, "the same note again is the same note");
      ask(w.ws, cid, "And name the port.", { expected });
      assert.equal(changesAskedOf(kind, item()).note, "And name the port.");
      assert.deepEqual(item().history.map((e) => [e.event, e.note]), [["changes-asked", "Shorter, please."], ["changes-asked", "And name the port."]]);
      w.edit(kind === "candidate" ? "lessons" : "proposals", cid, (i) => { i.draft.summary = "Another."; });
      assert.equal(changesAskedOf(kind, item()), null, "about an earlier version");
      assert.equal(item().changesAsked.note, "And name the port.", "the store keeps it");
      refused(w, "changed", () => ask(w.ws, cid, "Once more.", { expected }));
    }
    const w = workspace(), candidate = shownDigest("candidate", w.c()), idea = shownDigest("proposal", w.p());
    rejectCandidate(w.ws, "c"); rejectProposal(w.ws, "p");
    refused(w, "decided", () => askCandidateChanges(w.ws, "c", "Late.", { expected: candidate }));
    refused(w, "decided", () => askProposalChanges(w.ws, "p", "Late.", { expected: idea }));
    assert.throws(() => askCandidateChanges(w.ws, "c", "Late."), /already rejected/);
  });

  check("a candidate whose source is edited after a note reads as new, and still has the note", () => {
    const w = workspace(), dir = path.join(w.ws, "content/missions/general/sessions/2026-12-01-ports");
    const log = (summary) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "interaction-log.md"), `---\ndate: 2026-12-01\nsession_id: one\n---\n\`\`\`yaml\nlesson-candidates: ${JSON.stringify([{ title: "Read the log", summary, category: "action", triggers: { prompt: ["log"] } }])}\n\`\`\`\n`); };
    const waiting = () => readQueue(w.ws).items.filter((i) => i.draft.title === "Read the log" && !i.supersededBy);
    log("Read it first.");
    runIntake(w.ws);
    const [first] = waiting();
    askCandidateChanges(w.ws, first.cid, "Say which log.");
    log("Read the job's log first.");
    runIntake(w.ws);
    const [next, ...rest] = waiting();
    assert.deepEqual([rest.length, next.revises, next.status], [0, first.cid, first.status]);
    assert.notEqual(shownDigest("candidate", next), shownDigest("candidate", first));
    assert.equal(changesAskedOf("candidate", next), null, "the note was about the earlier version");
    assert.deepEqual([next.changesAsked.note, next.changesAsked.shown, next.history.map((e) => e.note)], ["Say which log.", shownDigest("candidate", first), ["Say which log."]]);
  });
  check("merging another idea into one with a note keeps the note; one about an earlier version stays that", () => {
    const w = workspace(), before = shownDigest("proposal", w.p());
    askProposalChanges(w.ws, "p", "Say why.");
    mergeProposal(w.ws, "q", "p");
    assert.notEqual(shownDigest("proposal", w.p()), before, "it is another version now");
    assert.equal(changesAskedOf("proposal", w.p()).note, "Say why.");
    const old = workspace();
    askProposalChanges(old.ws, "p", "Say why.");
    old.edit("proposals", "p", (i) => { i.draft.summary = "Another."; });
    mergeProposal(old.ws, "q", "p");
    assert.equal(changesAskedOf("proposal", old.p()), null);
  });

  check("a queue that stays locked is an error with a code, after the wait the caller gave", () => {
    const w = workspace();
    for (const [dir, reject] of [["lessons", () => rejectCandidate(w.ws, "c", { waitMs: 30 })], ["proposals", () => rejectProposal(w.ws, "p", "", { waitMs: 30 })]]) {
      const lock = path.join(w.ws, ".dodd", dir, "queue.json.lock"), from = Date.now();
      fs.writeFileSync(lock, "{}");
      assert.throws(reject, { code: "QUEUE_LOCKED" });
      assert.ok(Date.now() - from < 5000);
      fs.rmSync(lock);
      reject();
    }
  });
  check("a lock that was made and not filled goes again, also when closing it fails, and one of somebody else stays", () => {
    const w = workspace(), lock = path.join(w.ws, ".dodd", "proposals", "queue.json.lock"), list = path.join(w.ws, ".dodd", "proposals", "queue.json");
    const before = fs.readFileSync(list, "utf8"), { openSync, writeFileSync, closeSync } = fs;
    const full = (code, call) => { throw Object.assign(new Error(`${code}: refused, ${call}`), { code, syscall: call }); };
    /** The system makes the lock and refuses its content, or refuses to close it. `meanwhile`: what happens in between. */
    const trying = (refuse, code = "ENOSPC", meanwhile = () => {}) => {
      let made, times = 0;
      fs.openSync = (file, ...how) => { const fd = openSync(file, ...how); if (file === lock) { made = fd; times += 1; } return fd; };
      fs.writeFileSync = (file, data, how) => {
        if (refuse !== "write" || (file !== lock && file !== made)) return writeFileSync(file, data, how);
        if (file === lock) writeFileSync(file, "", how);
        meanwhile();
        full(code, "write");
      };
      fs.closeSync = (fd) => { closeSync(fd); if (refuse !== "write" && fd === made) { made = undefined; full(code, "close"); } };
      try { assert.throws(() => rejectProposal(w.ws, "p", "", { waitMs: 300 }), { code }); }
      finally { Object.assign(fs, { openSync, writeFileSync, closeSync }); }
      return times;
    };
    // EACCES and EPERM mean "somebody holds it" only where the lock can't be made.
    for (const code of ["ENOSPC", "EACCES", "EPERM"]) for (const call of ["write", "close"]) {
      assert.equal(trying(call, code), 1, `${code} of ${call} is said at once`);
      assert.equal(fs.existsSync(lock), false, `${code} of ${call}: nothing is left`);
    }
    assert.equal(fs.readFileSync(list, "utf8"), before);
    // Somebody took it away by hand in that moment, and another writer has made a lock of its own.
    trying("write", "ENOSPC", () => { fs.renameSync(lock, `${lock}.gone`); writeFileSync(lock, "theirs"); });
    assert.equal(fs.readFileSync(lock, "utf8"), "theirs");
    fs.rmSync(lock);
    rejectProposal(w.ws, "p");
    assert.equal(w.p().status, "rejected", "the next try works at once");
  });
  console.log(`shown state: ${passed} passed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
