// The Review page's one list, its pure part (lib/review-queue.ts): what an item of each kind says and offers in the
// states a made-up workspace can't easily reach, the count, damaged records, ids, the owner's input, and the owner
// actions of roadmaps. The reads and the real routes are in review-queue-route.selftest.ts.
//
//   node --import tsx scripts/review-queue.selftest.ts
import assert from "node:assert/strict";
import {
  ADAPTERS, buildReviewQueue, isKnownAction, parseReviewId, REVIEW_KINDS, reviewItem, reviewRequest, roadmapOwnerActions,
  type CandidateRecord, type InboundRecord, type ProposalRecord, type ReviewAction, type ReviewRecord,
} from "../lib/review-queue";

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`  ok  ${name}`); };
const D = (c: string) => c.repeat(64);
const DAY = (n: number) => `2026-12-${String(n).padStart(2, "0")}T09:00:00.000Z`;
/** Fixtures hold the fields the adapters read, not whole records. */
const as = <T>(v: unknown) => v as T;

const question = (more: object = {}): ReviewRecord => ({ kind: "question", record: {
  question: { id: "Q-abc123", question: "Ship it?", options: ["Yes", "No"], allow_other: true, asked_by: { kind: "task", ref: "T-0001" }, created: DAY(3), ...more },
  expected: "unanswered", requestId: "r-1", askedBy: { kind: "task", ref: "T-0001", label: "AA-1", href: "/tasks?task=T-0001" }, project: "AA",
} });
const candidate = (item: object = {}, more: Partial<CandidateRecord> = {}): ReviewRecord => ({ kind: "candidate", record: {
  item: as({ cid: "c1", status: "pending", source: { kind: "log", path: "x" }, draft: { title: "Check first", summary: "s" }, why: "", created: DAY(1), ...item }),
  held: false, lesson: "check-first", exists: false, valid: true, lessonsOn: true, askedBy: null, ...more,
} });
const lesson = (more: object = {}): ReviewRecord => ({ kind: "lesson", record: { changedAt: DAY(4), review: as({
  id: "alpha", kind: "change", title: "Alpha", current: { always: false, guard: null }, approved: { always: false, guard: null }, changed: ["summary"], currentDigest: D("a"), approvedDigest: D("b"), approvedAt: DAY(1), errors: [], ...more,
}) } });
const update = (status: string, review: object | undefined, more: object = {}): ReviewRecord => ({ kind: "update", record: { project: "AA", update: as({
  id: "u-1", project: "AA", sourceId: "s", path: "projects/aa/a.md", paths: ["projects/aa/a.md"], reason: "New port", createdAt: DAY(2), status,
  ...(review ? { review: { set: false, digest: D("c"), complete: true, changedElsewhere: false, ...review } } : {}), ...more,
}) } });
const group = (state: string, more: object = {}): ReviewRecord => ({ kind: "activation", record: { project: null, group: as({
  group: "skill:claude/one", kind: "skill", state, approved: { revision: 2, digest: D("d"), effectiveDigest: D("d"), approvedAt: DAY(1), origin: "approve" }, current: { digest: D("e"), problem: null, bytes: 1 }, history: [], ...more,
}) } });
const proposal = (item: object = {}, more: Partial<ProposalRecord> = {}): ReviewRecord => ({ kind: "proposal", record: {
  item: as({ cid: "log:a/b.md#1", status: "pending", source: { kind: "log", path: "x" }, draft: { title: "Cache it", summary: "s", layer: "core", evidence: [] }, mentions: [], created: DAY(5), ...item }), repo: "o/r", askedBy: null, ...more,
} });
const inbound = (more: Partial<InboundRecord> = {}): ReviewRecord => ({ kind: "inbound", record: { source: "feed", sourceLabel: "Feed", key: "a:b/1", title: "Approve the deploy", ask: "Approve", url: "https://example.org/1", activityAt: DAY(6), ...more } });

const ids = (r: ReviewRecord) => reviewItem(r).actions.map((a) => a.id);
const action = (r: ReviewRecord, id: string) => reviewItem(r).actions.find((a) => a.id === id)!;
const bodyOf = (a: ReviewAction) => ("href" in a.call ? {} : a.call.body);

const EVERY: ReviewRecord[] = [
  question(), question({ allow_other: false }), question({ damaged: { rev: 1, digest: D("f") } }),
  candidate(), candidate({}, { exists: true }), candidate({}, { valid: false }), candidate({}, { held: true }), candidate({ source: { kind: "memory", path: "m.md" } }),
  lesson(), lesson({ kind: "new", approvedDigest: null, approved: null }), lesson({ kind: "removal", current: null, currentDigest: null }), lesson({ kind: "damaged" }), lesson({ kind: "too-large" }), lesson({ errors: ["x"] }),
  update("proposed", {}), update("proposed", { complete: false }), update("conflict", { changedElsewhere: true }), update("interrupted", {}), update("interrupted", { set: true }), update("interrupted", { changedElsewhere: true }), update("proposed", undefined),
  group("new", { approved: null }), group("change"), group("removal", { current: null }), group("invalid", { current: { digest: null, problem: "too-large", bytes: 1 } }), group("damaged"),
  group("restore", { restore: { toRevision: 1, requestedAt: DAY(7), targetDigest: D("9"), available: true } }), group("restore", { restore: { toRevision: 1, requestedAt: DAY(7), targetDigest: null, available: false } }),
  proposal(), proposal({}, { repo: null }), proposal({ suggestion: { action: "issue", note: "", at: "" } }), proposal({ suggestion: { action: "keep", note: "", at: "" } }),
  inbound(), inbound({ url: null }),
];

check("every item: its id leads back to it, one main choice, and an effect that is the main choice's own", () => {
  assert.deepEqual([...new Set(EVERY.map((r) => r.kind))].sort(), REVIEW_KINDS.filter((k) => k !== "feedback").sort(), "every kind that has a store is covered");
  for (const r of EVERY) {
    const i = reviewItem(r);
    assert.deepEqual(parseReviewId(i.id), { kind: r.kind, ref: (ADAPTERS[r.kind].id as (x: unknown) => string)(r.record) }, i.id);
    assert.equal(i.decidable, i.actions.length > 0, i.id);
    assert.equal(i.actions.filter((a) => a.primary).length, i.decidable ? 1 : 0, `${i.id} ${i.state.word}`);
    assert.equal(new Set(i.actions.map((a) => a.id)).size, i.actions.length, "action ids are unique");
    if (i.decidable) assert.equal(i.effect, i.actions.find((a) => a.primary)!.effect);
    else assert.ok(i.effect.length > 20, `${i.id} says why: ${i.effect}`);
    assert.ok(i.actions.every((a) => isKnownAction(i.kind, a)));
  }
});

check("an unknown kind, call or address never gets through", () => {
  for (const id of ["", "question", "question:", ":x", "other:x", "Question:x"]) assert.equal(parseReviewId(id), null, id);
  const known = action(proposal(), "task");
  const call = (path: string, body: object = { action: "approve" }) => ({ ...known, call: { method: "POST" as const, path, body: { ...body } } });
  assert.ok(isKnownAction("proposal", known));
  assert.ok(!isKnownAction("candidate", known), "another kind's route");
  assert.ok(!isKnownAction("proposal", call("/api/proposals", { action: "purge" })), "an action the route doesn't name");
  assert.ok(!isKnownAction("lesson", call("/api/lessons/../jobs")), "a path that leaves the route");
  assert.ok(!isKnownAction("proposal", { ...known, first: { method: "POST", path: "/api/jobs/run", body: {} } }), "the first call counts too");
  assert.ok(!isKnownAction("inbound", { ...known, call: { href: "javascript:alert(1)" } }));
  assert.deepEqual(ids(inbound({ url: "javascript:alert(1)" })), ["archive"], "an address that isn't http is not offered");
  assert.throws(() => reviewItem(lesson({ id: "../../jobs" })), /unknown action/);
});

check("questions: the options, an own answer and Dismiss, all bound to the answer state that was read", () => {
  assert.deepEqual(ids(question()), ["answer-1", "answer-2", "answer-other", "withdraw"]);
  assert.deepEqual(ids(question({ allow_other: false })), ["answer-1", "answer-2", "withdraw"]);
  for (const a of reviewItem(question()).actions) assert.deepEqual([bodyOf(a).expected, bodyOf(a).request_id], ["unanswered", "r-1"]);
  assert.equal(reviewItem(question({ damaged: { rev: 1, digest: D("f") } })).state.role, "warn");
});

check("candidates: Accept or Merge as the main choice, held ones admit first and can't be rejected", () => {
  assert.deepEqual(ids(candidate()), ["accept", "merge", "reject"]);
  assert.deepEqual(ids(candidate({}, { valid: false })), ["merge", "reject"]);
  assert.match(reviewItem(candidate()).effect, /approves it/);
  for (const held of [false, true]) assert.equal(reviewItem(candidate({}, { held, lessonsOn: false })).effect, "Writes the lesson. Agents get it only once lessons are switched on.");
  assert.deepEqual(bodyOf(action(candidate({}, { exists: true }), "merge")), { cid: "c1", action: "merge", into: "check-first" }, "the lesson that exists is the target");
  assert.deepEqual(bodyOf(action(candidate({ suggestion: { action: "merge", target: "other", note: "", at: "" } }), "merge")).into, "other");
  const held = reviewItem(candidate({}, { held: true }));
  assert.deepEqual(held.actions.map((a) => a.id), ["accept", "merge"]);
  for (const a of held.actions) assert.deepEqual(a.first, { method: "POST", path: "/api/lessons/candidates", body: { cid: "c1", action: "admit" } });
  assert.deepEqual([held.rejectTogether, reviewItem(candidate()).rejectTogether, reviewItem(proposal()).rejectTogether, reviewItem(question()).rejectTogether], [false, true, true, false]);
  assert.equal(reviewItem(candidate({ source: { kind: "memory", path: "m.md" } })).risk, "outside");
});

check("lessons: more reach is called an escalation; a file that isn't valid or is too large offers nothing", () => {
  assert.match(reviewItem(lesson()).title, /^Change the lesson/);
  assert.match(reviewItem(lesson({ current: { always: true, guard: null } })).title, /^Escalate/);
  assert.match(reviewItem(lesson({ current: { always: false, guard: "ask" } })).title, /^Escalate/);
  assert.deepEqual([ids(lesson({ kind: "too-large" })), ids(lesson({ errors: ["x"] }))], [[], []]);
  assert.equal(action(lesson({ kind: "removal", current: null, currentDigest: null }), "approve").label, "Approve removal");
});

check("updates: Apply only what was shown in full and still fits; a base that changed stays listed without a choice", () => {
  assert.deepEqual(bodyOf(action(update("proposed", {}), "apply")), { action: "apply", project: "AA", proposalId: "u-1", reviewedDigest: D("c"), confirmed: true });
  assert.deepEqual(ids(update("interrupted", { set: true })), ["reconcile"]);
  for (const r of [update("proposed", { complete: false }), update("conflict", { changedElsewhere: true }), update("interrupted", { changedElsewhere: true }), update("proposed", undefined)]) assert.deepEqual(ids(r), []);
  const q = buildReviewQueue({ records: [update("conflict", { changedElsewhere: true }), update("applied", {}, { id: "u-2" }), update("conflict", { changedElsewhere: true }, { id: "u-3", receipt: "applied" })] });
  assert.deepEqual([q.items.map((i) => i.id), q.count, q.items[0].decidable], [["update:AA/u-1"], 0, false], "applied ones and sets changed after applying aren't waiting");
});

check("activation: a restore is bound to the recorded revision, also when that is a removal", () => {
  const removed = group("restore", { approved: { revision: 3, digest: D("7"), effectiveDigest: null, approvedAt: DAY(1), origin: "approve" }, restore: { toRevision: 1, requestedAt: DAY(7), targetDigest: D("9"), available: true } });
  assert.equal(bodyOf(action(removed, "approve-restore")).expectedApprovedDigest, D("7"));
  assert.equal(reviewItem(removed).id, "activation:skill:claude/one|restore");
  assert.equal(bodyOf(action(group("change"), "approve")).expectedCurrentDigest, D("e"));
  assert.deepEqual(ids(group("invalid", { current: { digest: null, problem: "too-large", bytes: 1 } })), []);
});

check("proposals: the suggested choice is the main one; an issue needs a repository, a preview and a yes", () => {
  const main = (r: ReviewRecord) => reviewItem(r).actions.find((a) => a.primary)!.id;
  assert.deepEqual([main(proposal()), main(proposal({ suggestion: { action: "done", note: "", at: "" } })), main(proposal({ suggestion: { action: "keep", note: "", at: "" } }))], ["task", "done", "task"]);
  assert.ok(!ids(proposal({}, { repo: null })).includes("issue"));
  const issue = action(proposal(), "issue");
  assert.deepEqual([issue.needs, issue.first?.body.action, bodyOf(issue).force], [["confirm"], "preview", undefined]);
  assert.deepEqual([reviewItem(proposal()).risk, reviewItem(proposal({ suggestion: { action: "issue", note: "", at: "" } })).risk], [null, "public"]);
});

check("the owner's input goes into the field the route reads, and a missing one stops the call", () => {
  assert.equal(reviewRequest(action(question(), "answer-other"), { text: " Later " }).body.choice, "Later");
  assert.equal(reviewRequest(action(proposal(), "reject"), { reason: "Too small" }).body.note, "Too small");
  assert.equal(reviewRequest(action(proposal(), "done"), { note: "#12" }).body.note, "#12");
  assert.equal(reviewRequest(action(candidate(), "merge"), { target: "alpha" }).body.into, "alpha");
  assert.equal(reviewRequest(action(candidate({}, { exists: true }), "merge")).body.into, "check-first", "a suggested target stands when none is given");
  for (const [r, id] of [[question(), "answer-other"], [proposal(), "reject"], [proposal(), "done"], [candidate(), "merge"], [lesson(), "approve"], [proposal(), "issue"]] as [ReviewRecord, string][]) assert.throws(() => reviewRequest(action(r, id)), /missing/, id);
  assert.throws(() => reviewRequest(action(inbound(), "open")), /opens a page/);
  const shown = action(proposal(), "reject");
  reviewRequest(shown, { reason: "x" });
  assert.equal(bodyOf(shown).note, undefined, "the item itself stays as it was");
});

check("the list: oldest first, no date last, counted by what can be decided; one damaged record hides nothing", () => {
  const q = buildReviewQueue({ records: [inbound(), group("change"), question(), candidate(), candidate({ cid: "c2" }, { held: true }), update("conflict", { changedElsewhere: true }), { kind: "proposal", record: as({ item: { cid: "broken" }, repo: null, askedBy: null }) }] });
  assert.deepEqual(q.items.map((i) => i.kind), ["candidate", "update", "question", "inbound", "activation"]);
  assert.deepEqual([q.count, q.held.map((i) => i.id), q.partial, q.unread], [4, ["candidate:c2"], true, [{ source: "proposal", reason: "1 idea can't be read." }]]);
  assert.deepEqual([buildReviewQueue({ records: [], unread: [{ source: "roadmap", reason: "x" }] }).partial, buildReviewQueue({ records: [], unread: [{ source: "question", reason: "x" }] }).partial], [false, true], "owner actions are never counted, so a roadmap doesn't make the count partial");
});

check("owner actions: the newest roadmap first, one entry for a shared task, complete ones left out, unreadable ones named", () => {
  const road = (slug: string, mtime: number, more: object = {}) => ({ slug, title: slug.toUpperCase(), status: "active", mtime, waiting: { actions: 1, decisions: 0, total: 1 }, ...more });
  const shared = { kind: "action", title: "Sign", task: "T-0001", taskKey: "AA-1", taskTitle: "The task" };
  const full: Record<string, object[]> = { old: [{ ...shared, task: "AA-1" },{ kind: "action", title: "Call", why: "Blocks it" }], fresh: [shared, { kind: "decision", title: "Which?", decisionId: "Q-1" }, { kind: "action", title: "Call" }, { kind: "action", title: "Gone", task: "T-9999" }], done: [shared] };
  const r = roadmapOwnerActions(as([road("old", 1), road("fresh", 2, { project: "AA" }), road("done", 3, { status: "complete" }), road("bad", 0, { waiting: { actions: 0, decisions: 0, total: 0 }, error: "C:/x" }), road("lost", 0)]), (slug) => as(slug === "lost" ? null : { waitingOnOwner: full[slug] ?? [] }), (ref) => (["T-0001", "AA-1"].includes(ref) ? "T-0001" : null));
  assert.deepEqual(r.ownerActions.map((a) => [a.roadmap.slug, a.title, a.project, a.task?.key ?? null, a.why]), [["fresh", "Sign", "AA", "AA-1", null], ["fresh", "Call", "AA", null, null], ["fresh", "Gone", "AA", null, null], ["old", "Call", null, null, "Blocks it"]]);
  assert.equal(r.ownerActions[0].task?.href, "/tasks?task=T-0001");
  assert.deepEqual(r.unread.map((u) => u.reason), ["The roadmap bad can't be read in full.", "The roadmap lost can't be read in full."]);
});

console.log(`review queue: ${passed} passed`);
