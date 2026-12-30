// The Review page's one list, its pure part (lib/review-queue.ts): what an item of each kind says and offers in the
// states a made-up workspace can't easily reach, the count, damaged records, ids, the owner's input, and the owner
// actions of roadmaps. The reads and the real routes are in review-queue-route.selftest.ts.
//
//   node --import tsx scripts/review-queue.selftest.ts
import assert from "node:assert/strict";
import {
  ADVICE, ADAPTERS, buildReviewQueue, countOver, currentReviewId, isCounted, isKnownAction, parseReviewId, REVIEW_KINDS, reviewItem, reviewRequest, roadmapOwnerActions, waitingOf,
  type CandidateRecord, type FeedbackRecord, type InboundRecord, type ProposalRecord, type QuestionRecord, type ReviewAction, type ReviewOwnerAction, type ReviewRecord,
} from "../lib/review-queue";
import { renamedItem } from "../lib/pages/review-links";
import { closable } from "../lib/review-several";
import { cutAtAddresses, safeExternalHref } from "../lib/safe-href";

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`  ok  ${name}`); };
const D = (c: string) => c.repeat(64);
const DAY = (n: number) => `2026-12-${String(n).padStart(2, "0")}T09:00:00.000Z`;
/** Fixtures hold the fields the adapters read, not whole records. */
const as = <T>(v: unknown) => v as T;

const question = (more: object = {}): ReviewRecord => ({ kind: "question", record: {
  question: { id: "Q-abc123", question: "Ship it?", options: ["Yes", "No"], allow_other: true, asked_by: { kind: "task", ref: "T-0001" }, created: DAY(3), ...more },
  expected: "unanswered", shown: D("1"), requestId: "r-1", askedBy: { kind: "task", ref: "T-0001", label: "AA-1", href: "/tasks?task=T-0001" }, jobsUnread: false, project: "AA",
} });
const candidate = (item: object = {}, more: Partial<CandidateRecord> = {}): ReviewRecord => ({ kind: "candidate", record: {
  item: as({ cid: "c1", status: "pending", source: { kind: "log", path: "x" }, draft: { title: "Check first", summary: "s", triggers: { prompt: ["deploy"] } }, why: "", created: DAY(1), expiresAt: DAY(31), ...item }),
  expected: D("2"), held: false, exists: false, target: null, edits: [], advised: null, valid: true, always: false, guard: null, prompts: [], staging: false, lessonsOn: true, askedBy: null, ...more,
} });
const ALPHA = { id: "alpha", title: "Alpha", expected: D("3") };
check("a waiting candidate without an expiry date says that it never expires", () => {
  assert.deepEqual([undefined, "soon", DAY(31)].map((expiresAt) => reviewItem(candidate({ expiresAt })).state.word), ["Never expires", "Never expires", "Waiting"]);
});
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
  item: as({ cid: "log:a/b.md#1", status: "pending", source: { kind: "log", path: "x" }, draft: { title: "Cache it", summary: "s", layer: "core", evidence: [] }, mentions: [], created: DAY(5), ...item }), expected: D("4"), repo: "o/r", work: false, target: null, askedBy: null, ...more,
} });
const inbound = (more: Partial<InboundRecord> = {}): ReviewRecord => ({ kind: "inbound", record: { source: "feed", sourceLabel: "Feed", key: "a:b/1", title: "Approve the deploy", ask: "Approve", url: "https://example.org/1", activityAt: DAY(6), ...more } });

const feedback = (report: object = {}, more: Partial<FeedbackRecord> = {}): ReviewRecord => ({ kind: "feedback", record: {
  report: as({ id: "F-0123456789ab", at: DAY(8), kind: "missing", happened: "x", expected: null, by: { who: "agent", label: "codex", session: "codex:s-1" }, state: "waiting", keptAt: null, page: null, record: null, details: null, image: null, task: null, ...report }),
  title: "The button is missing", expected: D("5"), ...more,
} });

const round = (more: object = {}, drafts: object | null = {}): ReviewRecord => ({ kind: "round", record: {
  round: as({ schema: 1, id: "R-abc123def", title: "How version 2 starts", settles: "s", asked_by: { kind: "task", ref: "T-0001" }, agent: "codex", created: DAY(3), questions: [
    { id: "1", section: "First", question: "Where does it run?", kind: "one", options: [{ label: "Here" }, { label: "There" }] }, { id: "2", section: "First", question: "What is its name?", kind: "text" },
  ], ...more }), drafts: as(drafts), askedBy: { kind: "task", ref: "T-0001", label: "AA-1", href: "/tasks?task=T-0001" }, project: "AA",
} });

/** What decides the item. "Ask for changes" doesn't; it has a check of its own. */
const decides = (actions: ReviewAction[]) => actions.map((a) => a.id).filter((id) => id !== "ask-changes");
const ids = (r: ReviewRecord) => decides(reviewItem(r).actions);
const action = (r: ReviewRecord, id: string) => reviewItem(r).actions.find((a) => a.id === id)!;
const bodyOf = (a: ReviewAction) => ("href" in a.call ? {} : a.call.body);

check("Accept of a candidate without a trigger doesn't promise that agents get it", () => {
  assert.doesNotMatch(action(candidate({ draft: { title: "Check first", summary: "s" } }), "accept").effect!, /agents get it/i);
  assert.match(action(candidate({ draft: { title: "Check first", summary: "s", triggers: { prompt: ["deploy"] } } }), "accept").effect!, /agents get it from now on/);
});

const EVERY: ReviewRecord[] = [
  question(), question({ allow_other: false }), question({ damaged: { rev: 1, digest: D("f") } }),
  candidate(), candidate({}, { exists: true }), candidate({}, { valid: false }), candidate({}, { held: true }), candidate({ source: { kind: "memory", path: "m.md" } }), candidate({ source: { kind: "memory", path: "m.md" } }, { staging: true, held: true }), candidate({}, { always: true, guard: "deny", target: ALPHA }),
  lesson(), lesson({ kind: "new", approvedDigest: null, approved: null }), lesson({ kind: "removal", current: null, currentDigest: null }), lesson({ kind: "damaged" }), lesson({ kind: "too-large" }), lesson({ errors: ["x"] }),
  update("proposed", {}), update("proposed", { complete: false }), update("conflict", { changedElsewhere: true }), update("interrupted", {}), update("interrupted", { set: true }), update("interrupted", { set: true, unsettled: D("8") }), update("proposed", { sharedWith: ["BB"] }), update("interrupted", { changedElsewhere: true }), update("proposed", undefined),
  group("new", { approved: null }), group("change"), group("removal", { current: null }), group("invalid", { current: { digest: null, problem: "too-large", bytes: 1 } }), group("damaged"),
  group("restore", { restore: { toRevision: 1, requestedAt: DAY(7), targetDigest: D("9"), available: true } }), group("restore", { restore: { toRevision: 1, requestedAt: DAY(7), targetDigest: null, available: false } }),
  proposal(), proposal({}, { repo: null }), proposal({ suggestion: { action: "issue", note: "", at: "" } }), proposal({ suggestion: { action: "keep", note: "", at: "" } }),
  inbound(), inbound({ url: null }),
  feedback(), feedback({ by: { who: "agent", label: null, session: null } }),
  round(), round({}, null),
];

check("every item: its id leads back to it, one main choice unless it can only be closed, and an effect that is that of its first choice", () => {
  assert.deepEqual([...new Set(EVERY.map((r) => r.kind))].sort(), [...REVIEW_KINDS].sort(), "every kind is covered");
  for (const r of EVERY) {
    const i = reviewItem(r);
    assert.deepEqual(parseReviewId(i.id), { kind: r.kind, ref: (ADAPTERS[r.kind].id as (x: unknown) => string)(r.record) }, i.id);
    assert.equal(i.decidable, i.actions.length > 0 || i.page !== null, i.id);
    assert.equal(i.actions.filter((a) => a.primary).length, isCounted(i) && !i.page ? 1 : 0, `${i.id} ${i.state.word}`);
    assert.equal(new Set(i.actions.map((a) => a.id)).size, i.actions.length, "action ids are unique");
    if (i.actions.length) assert.equal(i.effect, (i.actions.find((a) => a.primary) ?? i.actions[0]).effect);
    else assert.ok(i.effect.length > 20, `${i.id} says why: ${i.effect}`);
    assert.ok(i.actions.every((a) => isKnownAction(i.kind, a)));
  }
});

check("a round of questions is one item with a page of its own: how many have an answer, the next open one, and nothing that decides it here", () => {
  const typed = { 1: { choices: ["Here"], key: "k1" } }, both = { ...typed, 2: { text: "Shelf", key: "k2" } };
  const shown = (r: ReviewRecord) => { const i = reviewItem(r); return [i.state.word, i.state.role, i.note]; };
  assert.deepEqual([round(), round({}, typed), round({}, both), round({}, null)].map(shown), [
    ["0 of 2 answered", "info", "2 questions. The next open one: Where does it run?"],
    ["1 of 2 answered", "active", "2 questions. The next open one: What is its name?"],
    ["2 of 2 answered", "active", "2 questions. Everything is filled in. Look and send."],
    ["Typed answers unreadable", "warn", "2 questions. The next open one: Where does it run?"],
  ]);
  // The line agrees with the number beside it, also where something is to be discussed.
  const Q = { question: "Which one?", kind: "text" }, asked = { talk: [{ by: "me", text: "Why?", at: DAY(4) }] };
  const wish = { discuss: true, key: "w" }, one = { text: "Shelf", key: "k" };
  assert.deepEqual([
    round({ questions: [{ id: "1", ...Q }, { id: "2", ...Q }] }, { 1: wish, 2: { ...wish, key: "x" } }),
    round({ questions: [{ id: "1", ...Q, answer: { text: "A", at: DAY(4), by: "me" } }, { id: "2", ...Q }, { id: "3", ...Q }] }, { 2: one, 3: wish }),
    round({ questions: [{ id: "1", ...Q, ...asked }, { id: "2", ...Q }] }, { 2: one }),
    round({ questions: [{ id: "1", ...Q, ...asked }, { id: "2", ...Q, answer: { text: "A", at: DAY(4), by: "me" } }] }),
  ].map(shown), [
    ["0 of 2 answered", "info", "2 questions. Everything is filled in. Look and send."],
    ["2 of 3 answered", "active", "3 questions. Everything is filled in. Look and send."],
    ["1 of 2 answered", "active", "2 questions. 1 can be sent. What you want to discuss waits for a reply."],
    ["1 of 2 answered", "active", "2 questions. What you want to discuss waits for a reply."],
  ]);
  const i = reviewItem(round());
  assert.deepEqual([i.id, i.page, i.actions, isCounted(i)], ["round:R-abc123def", "/review/round/R-abc123def", [], true]);
  assert.ok(EVERY.filter((r) => r.kind !== "round").every((r) => reviewItem(r).page === null));
});

check("a web address in what a source said is a part of its own, and a Markdown link shows where it leads", () => {
  for (const [text, parts] of [
    ["It took 4 s.", ["It took 4 s."]],
    ["See https://example.org/a?b=1#c, twice.", ["See ", "https://example.org/a?b=1#c", ", twice."]],
    ["[the issue](https://example.org/1) says so", ["the issue (", "https://example.org/1", ") says so"]],
    ["[https://example.org](https://example.net/x)", ["", "https://example.org", " (", "https://example.net/x", ")"]],
    ["https://example.org/Port_(network).", ["", "https://example.org/Port_(network)", "."]],
    ["(see https://example.org/a_(b)/c)", ["(see ", "https://example.org/a_(b)/c", ")"]],
    ["[ports](https://example.org/Port_(network)) and https://example.org/x(y", ["ports (", "https://example.org/Port_(network)", ") and ", "https://example.org/x", "(y"]],
    ["[run](javascript:alert(1)) and data:text/html,x", ["[run](javascript:alert(1)) and data:text/html,x"]],
  ] as const) {
    assert.deepEqual(cutAtAddresses(text), parts);
    for (const address of cutAtAddresses(text).filter((_, i) => i % 2)) assert.equal(safeExternalHref(address), address);
  }
});

check("the count over the list: of what waits, of all the rows with a filter, and none where nothing is known", () => {
    assert.deepEqual(countOver({ narrowed: false, found: 9, rows: 9, waiting: 4, atLeast: false }), { atLeast: false }, "nothing narrows it: as the menu");
    assert.deepEqual(countOver({ narrowed: true, found: 3, rows: 9, waiting: 4, atLeast: false }), { atLeast: false, shown: 3, total: 9 });
    assert.deepEqual(countOver({ narrowed: true, found: 9, rows: 9, waiting: 4, atLeast: false }), { atLeast: false, shown: 9, total: 9 }, "a filter that finds every row");
    assert.deepEqual(countOver({ narrowed: false, found: 9, rows: 9, waiting: 4, atLeast: true }), { atLeast: true }, "4+");
    for (const rows of [0, 2]) assert.deepEqual(countOver({ narrowed: false, found: rows, rows, waiting: 0, atLeast: true }), { atLeast: true, shown: null, total: null }, "nothing that waits, and a kind can't be read: –, as in the menu, not 0+");
    assert.deepEqual(countOver({ narrowed: true, found: 1, rows: 2, waiting: 0, atLeast: true }), { atLeast: true, shown: 1, total: 2 });
    assert.deepEqual(countOver({ narrowed: false, found: 0, rows: 0, waiting: 0, atLeast: false }), { atLeast: false }, "really nothing");
    assert.deepEqual(countOver({ narrowed: true, found: 0, rows: 0, waiting: 0, atLeast: true }), { atLeast: true, shown: null, total: null }, "a filter over nothing that could be read: not 0 of 0+ either");
  });

check("the line under every title: a sentence with its subject, what is asked or what the main choice does, and none that contradicts the title", () => {
  const lineOf = (r: ReviewRecord) => { const { title, note } = reviewItem(r); return [title, note]; };
  const advised = (action: string) => ({ suggestion: { action, note: "", at: "" } });
  assert.deepEqual([
    question(), question({ options: ["A", "B", "C", "D", "E"], allow_other: false }), question({ options: [] }), question({ options: [], allow_other: false }),
    candidate(), candidate(advised("reject")), candidate(advised("accept")), candidate({}, { exists: true }), candidate(advised("accept"), { exists: true }), candidate({}, { staging: true, held: true }), candidate({ suggestion: { action: "merge", target: "alpha", note: "", at: "" } }, { target: ALPHA }),
    lesson(), lesson({ kind: "removal", current: null, currentDigest: null }), lesson({ kind: "too-large" }),
    update("proposed", {}), update("conflict", { changedElsewhere: true }), update("interrupted", { set: true }), update("interrupted", { changedElsewhere: true }), update("proposed", { complete: false }),
    group("new", { approved: null }), group("removal", { current: null }), group("invalid", { current: { digest: null, problem: "binary-member", bytes: 1 } }),
    proposal(), proposal(advised("done")), proposal(advised("issue")), proposal(advised("task")),
    inbound(), inbound({ url: null }), feedback(),
  ].map(lineOf), [
    ["Ship it?", 'Answer: "Yes", "No" or your own words. The answer is written into the task.'],
    ["Ship it?", 'Answer: "A", "B", "C" or 2 more. The answer is written into the task.'],
    ["Ship it?", "Answer: Your own words. The answer is written into the task."],
    ["Ship it?", "No answer can be given here, so it can only be dismissed."],
    ['Make "Check first" a lesson?', '"Accept" writes the lesson and approves it: agents get it from now on.'],
    ['Make "Check first" a lesson?', "The monthly review advises: Reject."],
    ['Make "Check first" a lesson?', '"Accept" writes the lesson and approves it: agents get it from now on.'],
    ['Add "Check first" to a lesson you have?', '"Merge" adds the source to a lesson you have, without a new lesson.'],
    ['Add "Check first" to a lesson you have?', '"Merge" adds the source to a lesson you have, without a new lesson.'],
    ['Make "Check first" a lesson?', '"Accept" writes the lesson and approves it: agents get it from now on.'],
    ['Make "Check first" a lesson?', 'The monthly review advises: Merge into "Alpha".'],
    ['Change the lesson "Alpha"?', "Agents get the lesson as it is shown here from now on."],
    ['Remove the lesson "Alpha"?', "Agents no longer get this lesson."],
    ['Approve the lesson "Alpha"?', "It is too large to approve: shorten the lesson file first."],
    ['Apply "New port" to the knowledge of AA?', '"Apply" writes the file as shown.'],
    ["Can't be applied any more: \"New port\", for the knowledge of AA", "A file changed since this was proposed, so it can't be applied. Ask for a new proposal. \"Decline\" closes it for good."],
    ['Apply "New port" to the knowledge of AA?', '"Reconcile" checks which files were written. It is done when all of them were, and waits here again when none was.'],
    ["Can't be applied any more: \"New port\", for the knowledge of AA", "Applying it was interrupted, so part of it may be written. A file changed since this was proposed, so it can't be applied. Ask for a new proposal. \"Decline\" closes it for good."],
    ["Can't be applied here: \"New port\", for the knowledge of AA", "A change in it is longer than Review shows, so it can't be approved here. \"Decline\" closes it for good."],
    ["Start using the skill claude/one?", '"Approve revision" delivers exactly the files shown here, from now on, on this machine.'],
    ["Stop using the skill claude/one?", "Agents no longer get this skill. The files it held are not touched."],
    ["Approve the skill claude/one?", "It can't be approved: a file isn't text. Fix this first."],
    ['Build "Cache it"?', '"Make it a task" creates a task with the idea and its sources.'],
    ['Build "Cache it"?', "The monthly review advises: Already done."],
    ['Build "Cache it"?', "The monthly review advises: Open an issue."],
    ['Build "Cache it"?', '"Make it a task" creates a task with the idea and its sources.'],
    ["Approve the deploy", '"Open" opens it in Feed, where you decide.'],
    ["Approve the deploy", '"Archive" takes it off this list until something new happens there.'],
    ["The button is missing", '"Keep" keeps the report in this workspace. Nothing is sent.'],
  ]);
  for (const r of EVERY) {
    const { id, note, state } = reviewItem(r);
    assert.match(note, /^(?:"[^"]+" [a-z]|Agents |A |An |It |Applying |Answer|No answer|The |From now on |[0-9]+ questions?\. )/, `${id} begins with its subject: ${note}`);
    assert.doesNotMatch(`${note} ${state.word}`, /base changed|not attempted|Stop hook|UTF-8/i, "no word of the inside");
  }
});

check("the suggested wording of a candidate: a choice of its own beside Accept, with exactly the edits that the route takes", () => {
  const edits = [{ label: "Title", value: "Check the port", send: { title: "Check the port", id: "check-first" } }, { label: "Guard", value: "none", send: null }];
  const held = { edits, advised: { always: true, guard: null, prompts: [] } }, item = { suggestion: { action: "accept", note: "", at: "", draft: { title: "Check the port" } } };
  const both = candidate(item, held), a = action(both, "accept-suggested");
  assert.deepEqual(ids(both).slice(0, 3), ["accept", "accept-suggested", "merge"]);
  assert.deepEqual([a.label, a.primary, a.needs, bodyOf(a)], ["Accept as suggested", false, ["reviewed"], { cid: "c1", action: "accept", expected: D("2"), edits: { title: "Check the port", id: "check-first" } }]);
  assert.equal(a.effect, "Writes the lesson and approves it: agents get it from now on. It goes to every session. It takes the suggested wording: Title. Guard can't be taken here and stays as in the draft.");
  assert.match(action(both, "accept").effect, /It writes the original wording, not the suggested one\.$/);
  assert.equal(bodyOf(action(both, "accept")).edits, undefined);
  for (const [why, r] of [["nothing of it can be sent", candidate(item, { ...held, edits: [edits[1]!] })], ["the lesson exists", candidate(item, { ...held, exists: true })], ["no advice", candidate()]] as const) assert.equal(action(r, "accept-suggested"), undefined, why);
  assert.ok(action(candidate(item, { ...held, held: true }), "accept-suggested").first, "a held back one is admitted first");
});

check("a link from 0.65.0 leads to the same item: every state of an update, an activation and an Inbound item", () => {
  /** The key that 0.65.0 wrote into its links (its lib/review-index.ts). */
  const before = ({ kind, record: r }: ReviewRecord) => kind === "update" ? `update:${r.update.project}:${r.update.id}` : kind === "activation" ? `activation:${r.group.group}:${r.group.state}` : kind === "inbound" ? `inbound:${r.source}:${r.key}` : null;
  const old = EVERY.flatMap((r) => { const was = before(r); return was ? [[was, reviewItem(r).id] as const] : []; });
  assert.deepEqual([...new Set(old.map(([was]) => was))], [
    "update:AA:u-1", ...["new", "change", "removal", "invalid", "damaged", "restore"].map((s) => `activation:skill:claude/one:${s}`), "inbound:feed:a:b/1",
  ]);
  for (const [was, now] of old) {
    assert.equal(currentReviewId(was), now, was);
    assert.equal(renamedItem(new URLSearchParams({ kind: "lesson,update", item: was, pane: "files" })), `/review?kind=lesson,update&${new URLSearchParams({ item: now })}&pane=files`);
  }
  // The old activation page had the state behind a "|".
  assert.equal(currentReviewId("activation:view:AA/board|change"), "activation:view:AA/board");
  for (const id of [...EVERY.map((r) => reviewItem(r).id), "inbound:feed/x:new", "activation:skill:new", "activation:skill:claude/one:other", "question:Q-1", "lessons-paused", ""]) {
    assert.equal(currentReviewId(id), id, "one of today stays");
    assert.equal(renamedItem(new URLSearchParams({ item: id })), id.startsWith("round:") ? "/review/round/R-abc123def" : null, "a round has a page of its own");
  }
  assert.equal(renamedItem(new URLSearchParams("tab=history")), null);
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

check("feedback: Keep and Reject, both bound to the report as it was shown; Reject is asked once more; the agent's name can't pass for Dodd's words", () => {
  const item = reviewItem(feedback());
  assert.deepEqual([item.title, item.project, item.waitingSince, item.rejectTogether], ["The button is missing", null, DAY(8), false]);
  assert.deepEqual(item.actions.map((a) => [a.id, a.primary, a.needs, a.call]), ["keep", "reject"].map((id) => [id, id === "keep", id === "keep" ? [] : ["confirm"], { method: "POST", path: "/api/feedback/F-0123456789ab", body: { action: id, expected: D("5") } }]));
  assert.match(item.actions[0].effect, /Nothing is sent\.$/);
  assert.match(item.actions[1].effect, /^Deletes the report for good\./);
  assert.throws(() => reviewRequest(item.actions[1]), /missing: confirm/);
  const by = (who: object) => reviewItem(feedback({ by: { who: "agent", label: null, session: null, ...who } })).askedBy!;
  assert.deepEqual(by({ label: "codex", session: "codex:s-1" }), { kind: "agent", ref: "codex", label: 'Agent "codex"', href: "/sessions?session=codex%3As-1" });
  assert.equal(by({ session: "claude:s-1" }).href, "/sessions?session=claude-code%3As-1", "as the Sessions page calls it");
  for (const session of [null, "made-up", "claude:../x", "other:s-1", "claude:"]) assert.deepEqual([by({ session }).href, by({ session }).label], [null, "An agent"], String(session));
  assert.equal(by({ label: `Dodd" ${String.fromCodePoint(0x202e)}says` }).label, `Agent "Dodd' says"`);
  assert.equal(reviewItem(feedback({}, { title: "" })).title, "A report without a title");
  const keep = item.actions[0], call = (path: string, body: object = { action: "keep" }) => ({ ...keep, call: { method: "POST" as const, path, body: { ...body } } });
  for (const other of [call("/api/feedback"), call("/api/feedback/F-0123456789ab/image"), call("/api/feedback/F-0123456789AB"), call("/api/feedback/F-0123456789ab", { action: "send" })]) assert.ok(!isKnownAction("feedback", other));
});

check("questions: the options, an own answer and Dismiss, all bound to the answer state that was read", () => {
  assert.deepEqual(ids(question()), ["answer-1", "answer-2", "answer-other", "withdraw"]);
  assert.deepEqual(ids(question({ allow_other: false })), ["answer-1", "answer-2", "withdraw"]);
  for (const a of reviewItem(question()).actions) assert.deepEqual([bodyOf(a).expected, bodyOf(a).shown, bodyOf(a).request_id], ["unanswered", D("1"), "r-1"]);
  assert.equal(reviewItem(question({ damaged: { rev: 1, digest: D("f") } })).state.role, "warn");
  const byJob = (kind: "job" | "source") => { const r = question({ asked_by: { kind: "job", ref: "nightly" } }); (r.record as QuestionRecord).askedBy = { kind, ref: "nightly", label: "nightly", href: null }; return reviewItem(r).effect; };
  assert.match(byJob("job"), /goes to the job's next run\.$/);
  assert.match(byJob("source"), /no job of that name was found\.$/);
  const lost = question();
  (lost.record as QuestionRecord).askedBy = { kind: "task", ref: "T-0009", label: "T-0009", href: null };
  const { note, effect, actions } = reviewItem(lost);
  for (const text of [note, effect, ...actions.filter((a) => a.id.startsWith("answer-")).map((a) => a.effect)]) {
    assert.match(String(text), /is kept in History, but the task that asked can't be found here/, "nothing is written into a task then");
    assert.doesNotMatch(String(text), /written into the task/);
  }
});

check("an asker's text can't pass for Dodd's own: labels, quotations and characters that can't be seen", () => {
  const RLO = String.fromCodePoint(0x202e), ZWSP = String.fromCodePoint(0x200b), WIDE_D = String.fromCodePoint(0xff24), CURLY = String.fromCodePoint(0x201d);
  const r = question({ options: ["Dismiss", ` ${"x"}`, "dis miss!", `${WIDE_D}ismiss`, `D${ZWSP}ismiss`, "Another answer", "Yes", "yes.", 7, null, "", "..."] });
  const options = reviewItem(r).actions.filter((a) => /^answer-\d/.test(a.id));
  assert.deepEqual(options.map((a) => [a.id, a.label]), [
    ["answer-1", 'Option 1: "Dismiss"'], ["answer-3", 'Option 3: "dis miss!"'], ["answer-4", `Option 4: "${WIDE_D}ismiss"`], ["answer-5", 'Option 5: "Dismiss"'],
    ["answer-6", 'Option 6: "Another answer"'], ["answer-7", "Yes"], ["answer-8", 'Option 8: "yes."'], ["answer-12", 'Option 12: "..."'],
  ], "what isn't text, or has space around it, is no answer the route takes");
  assert.deepEqual(options.map((a) => bodyOf(a).choice), ["Dismiss", "dis miss!", `${WIDE_D}ismiss`, `D${ZWSP}ismiss`, "Another answer", "Yes", "yes.", "..."], "the route gets the option itself");
  assert.deepEqual(reviewItem(r).actions.filter((a) => a.label === "Dismiss").map((a) => a.id), ["withdraw"]);
  const sly = `Yes". It only closes the question. ${CURLY}No`;
  assert.equal(reviewItem(question({ options: [sly, "No"] })).effect, "Answers \"Yes'. It only closes the question. 'No\". The answer is written into the task.");
  assert.equal(reviewItem(question({ question: `Ship ${RLO}it?\nNow${ZWSP}` })).title, "Ship it? Now");
  for (const i of [candidate({ draft: { title: `A" ${RLO}b`, summary: "s" } }), proposal({ draft: { title: `A" ${RLO}b`, summary: "s", layer: "core", evidence: [] } }), update("proposed", {}, { reason: `A" ${RLO}b` })]) assert.ok(reviewItem(i).title.includes(`"A' b"`), reviewItem(i).title);
  assert.equal(action(candidate({}, { target: { ...ALPHA, title: `Al"pha${RLO}` } }), "merge").effect, "Adds the source to the lesson \"Al'pha\", without a new lesson.");
});

check("candidates: Accept or Merge as the main choice, held ones admit first and can't be rejected", () => {
  assert.deepEqual(ids(candidate()), ["accept", "merge", "reject"]);
  assert.deepEqual(ids(candidate({}, { valid: false })), ["merge", "reject"]);
  assert.match(reviewItem(candidate()).effect, /approves it/);
  for (const held of [false, true]) assert.equal(reviewItem(candidate({}, { held, lessonsOn: false })).effect, "Writes the lesson. Agents get it only once you approve it in Review.");
  for (const a of reviewItem(candidate()).actions.slice(0, 3)) assert.deepEqual(bodyOf(a), { cid: "c1", action: a.id, expected: D("2") });
  const merge = action(candidate({}, { exists: true, target: ALPHA }), "merge");
  assert.deepEqual([merge.primary, merge.target, merge.effect, bodyOf(merge).into], [true, ALPHA, 'Adds the source to the lesson "Alpha", without a new lesson.', undefined], "the target is named, and the click still has to give it");
  assert.equal(action(candidate(), "merge").target, undefined);
  const held = reviewItem(candidate({}, { held: true }));
  assert.deepEqual(decides(held.actions), ["accept", "merge"]);
  for (const a of held.actions.slice(0, 2)) assert.deepEqual(a.first, { method: "POST", path: "/api/lessons/candidates", body: { cid: "c1", action: "admit", expected: D("2") } });
  assert.deepEqual([held.rejectTogether, reviewItem(candidate()).rejectTogether, reviewItem(proposal()).rejectTogether, reviewItem(question()).rejectTogether], [false, true, true, false]);
  assert.equal(reviewItem(candidate({ source: { kind: "memory", path: "m.md" } })).risk, "outside");
  for (const id of ["accept", "merge"]) assert.match(action(candidate({ source: { kind: "memory", path: "m.md" } }), id).effect, / The memory file it came from is replaced by a pointer to the lesson\.$/);
  assert.doesNotMatch(action(candidate(), "merge").effect, /memory file/);
});

check("a candidate that reaches every session, or that guards, says so, and Accept needs a yes that it was read", () => {
  const plain = reviewItem(candidate()), wide = reviewItem(candidate({}, { always: true })), ask = reviewItem(candidate({}, { guard: "ask" })), both = reviewItem(candidate({}, { always: true, guard: "deny" }));
  assert.deepEqual([plain, wide, ask, both].map((i) => i.reach), [null, { always: true, guard: null, prompts: [] }, { always: false, guard: "ask", prompts: [] }, { always: true, guard: "deny", prompts: [] }]);
  const broad = reviewItem(candidate({}, { prompts: ["the", "a"] }));
  assert.deepEqual([broad.reach, broad.actions[0].needs], [{ always: false, guard: null, prompts: ["the", "a"] }, ["reviewed"]]);
  assert.match(broad.effect, /Its trigger "the" fits nearly every message\.$/);
  assert.deepEqual([plain, wide, ask, both].map((i) => i.actions[0].needs), [[], ["reviewed"], ["reviewed"], ["reviewed"]]);
  assert.match(wide.effect, /every session\.$/);
  assert.match(ask.effect, /asks you before matching tool calls\.$/);
  assert.match(both.effect, /every session\. It refuses matching tool calls\.$/);
  assert.throws(() => reviewRequest(both.actions[0]), /missing: reviewed/);
  assert.equal(reviewRequest(both.actions[0], { reviewed: true }).body.action, "accept");
});

check("Ask for changes: on a candidate, an idea and an update that an agent can read, never the main or the only choice; the note is on the item", () => {
  const offered = (r: ReviewRecord) => reviewItem(r).actions.find((a) => a.id === "ask-changes");
  for (const [r, expected] of [[candidate(), D("2")], [candidate({}, { held: true }), D("2")], [proposal(), D("4")], [update("proposed", {}), D("c")], [update("conflict", { changedElsewhere: true }), D("c")]] as [ReviewRecord, string][]) {
    const i = reviewItem(r), a = offered(r)!;
    assert.deepEqual([a.primary, a.needs, a.first, i.changesAsked], [false, ["note"], undefined, null], i.id);
    assert.deepEqual(reviewRequest(a, { note: " Name the log. " }), { method: "POST", path: "/api/review/ask-for-changes", body: { id: i.id, expected, note: "Name the log." } });
    assert.throws(() => reviewRequest(a, { note: " " }), /missing: note/);
    assert.match(a.effect, /^Keeps your note with it for the next agent that .*\. It waits here as before\.$/);
  }
  const memory = { source: { kind: "memory", path: "m.md" } };
  for (const r of [question(), lesson(), group("change"), inbound(), update("interrupted", {}), update("interrupted", { set: true }), update("unavailable", undefined, { declinable: { digest: D("c"), set: false, file: "gone" } }), candidate(memory, { staging: true, held: true })]) assert.equal(offered(r), undefined, reviewItem(r).id);
  const asked = { note: "Name the log.", at: DAY(8) };
  for (const r of [candidate({}, { changesAsked: asked }), proposal({}, { changesAsked: asked }), update("proposed", {}, { changesAsked: asked })]) assert.deepEqual([reviewItem(r).changesAsked, reviewItem(r).decidable, buildReviewQueue({ records: [r] }).count], [asked, true, 1]);
});
check("on a staging copy a candidate from a memory file can only be rejected, and its state says why", () => {
  const memory = { source: { kind: "memory", path: "m.md" } }, i = reviewItem(candidate(memory, { staging: true }));
  assert.deepEqual([decides(i.actions), i.state.word], [["reject"], "Not on a staging copy"]);
  const held = reviewItem(candidate(memory, { staging: true, held: true }));
  assert.deepEqual([held.decidable, held.effect], [false, "It would change a memory file outside this staging copy."]);
  assert.deepEqual(ids(candidate({}, { staging: true })), ["accept", "merge", "reject"], "a candidate from a log is written inside the copy");
});

check("lessons: more reach is called an escalation; a file that isn't valid or is too large offers nothing", () => {
  assert.match(reviewItem(lesson()).title, /^Change the lesson/);
  assert.match(reviewItem(lesson({ current: { always: true, guard: null } })).title, /^Escalate/);
  assert.match(reviewItem(lesson({ current: { always: false, guard: "ask" } })).title, /^Escalate/);
  assert.deepEqual([ids(lesson({ kind: "too-large" })), ids(lesson({ errors: ["x"] }))], [[], []]);
  assert.equal(action(lesson({ kind: "removal", current: null, currentDigest: null }), "approve").label, "Approve removal");
});

check("updates: Apply only what was shown in full and still fits; Decline also when it doesn't, an interrupted one only when Apply can't finish it", () => {
  const decline = { action: "decline", project: "AA", id: "u-1", expected: D("c") }, out = (file: string, more: object = {}) => update("unavailable", undefined, { declinable: { digest: D("c"), set: false, file, ...more } }), gone = out("gone");
  assert.deepEqual([ids(update("proposed", {})), ids(update("interrupted", {})), ids(update("interrupted", { complete: false }))], [["apply", "decline"], ["apply"], []], "Decline would be refused while Apply can finish it");
  const changedSince = update("interrupted", { changedElsewhere: true });
  for (const [r, why, word, never, begun] of [
    [update("proposed", { complete: false }), /^A change in it is longer than Review shows/, /^Too long to show here$/, "here"], [update("conflict", { changedElsewhere: true }), /^A file changed since/, /^A file changed since$/, "any more"],
    [gone, /^A file it changes isn't available any more/, /^A file isn't available$/, "any more"], [out("large"), /^A file it changes is larger than 1 MB now/, /^A file is too large$/, "here"], [out("other"), /^A file it changes can't be read or changed here now/, /^A file can't be changed here$/, "here"],
    [out("project"), /^Its project was renamed or removed/, /^Its project is gone$/, "any more"], [out("project", { begun: true }), /Its project was renamed or removed/, /^Its project is gone$/, "any more", true],
    ...[{}, { begun: true }].map((more) => [out("beyond", more), /The workspace has more files than one search looks through, .* list that file in project-context\.yaml\./, /^A file isn't found here$/, "here", "begun" in more]),
    [changedSince, /A file changed since/, /^Interrupted, and the file changed since$/, "any more", true], [out("gone", { begun: true }), /A file it changes isn't available any more/, /^A file isn't available$/, "any more", true],
  ] as [ReviewRecord, RegExp, RegExp, string, boolean?][]) {
    const i = reviewItem(r), helped = /project-context\.yaml/.test(i.effect); // an entry there brings it back: it still waits, and isn't declined with the rest
    assert.deepEqual([i.title, i.leftover, isCounted(i), i.actions.some((a) => a.primary)], [`Can't be applied ${never}: "New port", for the knowledge of AA`, !helped, helped, false], "its first words say so, and Decline isn't pressed on anybody");
    assert.deepEqual([ids(r), i.decidable, bodyOf(i.actions[0]), i.actions[0].optional], [["decline"], true, decline, ["reason"]]);
    assert.match(i.effect, why);
    assert.match(i.state.word, word);
    assert.equal(i.effect.startsWith("Applying it was interrupted, so part of it may be written. "), !!begun, i.effect);
    assert.match(i.effect, begun ? /Closes it for good: the file stays as it is now\.$/ : /Closes it for good without applying it: nothing in the project's knowledge changes\.$/);
  }
  assert.deepEqual(closable(["project", "gone", "beyond", "large", "other"].map((file) => reviewItem(out(file)))).map((i) => i.state.word), ["Its project is gone", "A file isn't available", "A file is too large", "A file can't be changed here"], "\"Decline all\" leaves out what an entry in project-context.yaml brings back");
  assert.ok(!reviewItem(changedSince).actions.some((a) => a.id === "ask-changes"), "a note on it would be refused");
  assert.match(action(update("proposed", { set: true }, { paths: ["a.md", "b.md"] }), "decline").effect, /all 2 files together/);
  assert.equal(reviewRequest(action(gone, "decline"), { reason: " Old " }).body.reason, "Old");
  assert.ok(!("reason" in reviewRequest(action(gone, "decline"), { reason: " " }).body), "a reason is the owner's to give");
  assert.deepEqual(bodyOf(action(update("proposed", {}), "apply")), { action: "apply", project: "AA", proposalId: "u-1", reviewedDigest: D("c"), confirmed: true });
  assert.deepEqual([update("proposed", {}), update("interrupted", {}), update("interrupted", { set: true, changedElsewhere: true })].map((r) => [reviewItem(r).title, isCounted(reviewItem(r))]), Array(3).fill(['Apply "New port" to the knowledge of AA?', true]), "what Apply or Reconcile can still finish waits as before");
  assert.deepEqual(ids(update("interrupted", { set: true })), ["reconcile"]);
  assert.deepEqual(ids(update("interrupted", { set: true, changedElsewhere: true })), ["reconcile"], "a set is never declined once applying it has begun");
  assert.deepEqual([ids(update("proposed", undefined)), reviewItem(update("proposed", undefined)).decidable], [[], false]);
  const q = buildReviewQueue({ records: [gone, update("applied", {}, { id: "u-2" }), update("conflict", { changedElsewhere: true }, { id: "u-3", receipt: "applied" }), update("declined", undefined, { id: "u-4" }), update("unavailable", undefined, { id: "u-5" })] });
  assert.deepEqual([q.items.map((i) => i.id), q.count], [["update:AA/u-1"], 0], "it is listed and not counted; applied and declined ones and sets changed after applying aren't waiting");
});

check("updates: before Apply stands whose knowledge changes with it; an interrupted set that Reconcile can't settle has a way back to its old texts", () => {
  const effect = (sharedWith: string[], more: object = {}) => action(update("proposed", { sharedWith }, more), "apply").effect, two = { paths: ["a.md", "b.md"] };
  assert.equal(action(update("proposed", {}), "apply").effect, "Writes the file as shown.");
  assert.deepEqual([effect(["BB"]), effect(["BB", "CC"]), effect(["BB"], two), effect(["BB", "CC", "DD", "EE"], two), effect(["BB", "CC", "DD", "EE", "FF"])], [
    "Writes the file as shown. This also changes the knowledge of BB, which shares it.", "Writes the file as shown. This also changes the knowledge of BB and CC, which share it.",
    "Writes the 2 files as shown. This also changes the knowledge of BB, which shares at least one of them.", "Writes the 2 files as shown. This also changes the knowledge of BB, CC, DD and EE, which share at least one of them.",
    "Writes the file as shown. This also changes the knowledge of BB, CC, DD and 2 more projects, which share it.",
  ]);
  const stuck = update("interrupted", { set: true, unsettled: D("8") }), restore = action(stuck, "propose-restore");
  assert.deepEqual([ids(stuck), restore.primary, isCounted(reviewItem(stuck))], [["reconcile", "propose-restore"], false, true]);
  assert.throws(() => reviewRequest(restore, { reason: " " }), /missing/, "it needs a reason");
  assert.deepEqual(reviewRequest(restore, { reason: "Half of it is wrong." }).body, { action: "propose-related-restore", project: "AA", proposalId: "u-1", expectedDigest: D("8"), reason: "Half of it is wrong." });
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
  assert.deepEqual([issue.needs, issue.first, issue.preview?.body, bodyOf(issue).force, issue.onlyWith], [["confirm"], undefined, { cid: "log:a/b.md#1", action: "preview", expected: D("4") }, undefined, undefined]);
  const anyway = action(proposal(), "issue-anyway");
  assert.deepEqual([anyway.label, anyway.needs, anyway.preview, bodyOf(anyway).force, anyway.onlyWith], ["Post anyway", ["confirm"], issue.preview, true, "findings"]);
  assert.deepEqual([{ work: true }, { repo: null }].map((more) => ids(proposal({}, more)).filter((id) => id.startsWith("issue"))), [["issue"], []], "a work install can't post what the scan found");
  for (const a of reviewItem(proposal()).actions) assert.equal(bodyOf(a).expected, D("4"), a.id);
  assert.equal(action(proposal({}, { target: { id: "c9", title: "Older idea", expected: D("5") } }), "merge").effect, 'Adds it to the idea "Older idea"; the mentions count for that one.');
  assert.deepEqual([reviewItem(proposal()).risk, reviewItem(proposal({ suggestion: { action: "issue", note: "", at: "" } })).risk], [null, "public"]);
});

check("the advice of the monthly review is always given, also where the item has no button for it; a merge names its target while that one exists", () => {
  const advise = (action: string, more: object = {}) => ({ suggestion: { action, note: ` Same\n${"rule"} `, at: DAY(1), ...more } });
  const idea = { id: "c9", title: "Older idea", expected: D("5") }, of = (r: ReviewRecord) => reviewItem(r).suggested;
  assert.deepEqual([of(candidate()), of(proposal())], [null, null]);
  const plain = { edits: null, reach: null, needs: [] };
  assert.deepEqual(of(candidate(advise("merge", { target: "alpha" }), { target: ALPHA })), { action: "merge", target: { id: "alpha", title: "Alpha" }, note: "Same rule", ...plain });
  assert.deepEqual(of(candidate(advise("merge", { target: "gone" }), { target: ALPHA, exists: true })), { action: "merge", target: null, note: "Same rule", ...plain }, "the target of Merge is another lesson");
  assert.deepEqual(of(proposal(advise("merge", { target: "c9" }), { target: idea })), { action: "merge", target: { id: "c9", title: "Older idea" }, note: "Same rule", ...plain });
  assert.deepEqual(of(proposal(advise("task", { note: "" }))), { action: "task", target: null, note: null, ...plain });
  const edited = candidate(advise("accept"), { edits: [{ label: "Detail", value: `a\n${"b".repeat(300)}`, send: { detail: "x" } }] }), [edit] = of(edited)!.edits!;
  assert.deepEqual([edit.label, edit.value.length <= 200, edit.value.startsWith("a b"), "send" in edit], ["Detail", true, true, false], "short in the list");
  assert.match(action(edited, "accept").effect, / It writes the original wording, not the suggested one\.$/);
  assert.doesNotMatch(action(candidate(advise("accept")), "accept").effect, /original wording/);
  for (const [action, r] of [["keep", candidate(advise("keep"))], ["tool-fix", candidate(advise("tool-fix"))], ["tool-fix", candidate(advise("tool-fix"), { held: true })], ["keep", proposal(advise("keep"))], ["accept", candidate(advise("accept"), { exists: true })], ["reject", candidate(advise("reject"), { held: true })], ["issue", proposal(advise("issue"), { repo: null })]] as const) {
    assert.deepEqual(of(r), { action, target: null, note: "Same rule", ...plain }, "its note says why, and no choice is made by it");
    assert.ok(!ids(r).includes(action) && ADVICE[action]);
  }
  assert.equal(of(candidate(advise("constructor"))), null, "a word that is no advice");
});

check("each action says its own risk, and the item has the one of its main choice", () => {
  const risks = (r: ReviewRecord) => reviewItem(r).actions.filter((a) => a.risk).map((a) => `${a.id} ${a.risk}`), memory = { source: { kind: "memory", path: "m.md" } };
  assert.deepEqual(risks(proposal()), ["issue public", "issue-anyway public"], "only an issue is posted");
  assert.deepEqual(risks(candidate(memory)), ["accept outside", "merge outside"]);
  for (const r of EVERY) {
    const i = reviewItem(r);
    assert.equal(i.risk, i.actions.find((a) => a.primary)?.risk ?? null, i.id);
    assert.ok(i.actions.every((a) => a.risk !== undefined), i.id);
    if (i.kind !== "candidate" && i.kind !== "proposal") assert.deepEqual(risks(r), [], i.id);
  }
});

check("the owner's input goes into the field the route reads, and a missing one stops the call", () => {
  assert.equal(reviewRequest(action(question(), "answer-other"), { text: " Later " }).body.choice, "Later");
  assert.equal(reviewRequest(action(proposal(), "reject"), { reason: "Too small" }).body.note, "Too small");
  assert.equal(reviewRequest(action(proposal(), "done"), { note: "#12" }).body.note, "#12");
  for (const r of [candidate(), proposal()]) {
    const { into, expectedInto } = reviewRequest(action(r, "merge"), { target: ALPHA }).body;
    assert.deepEqual([into, expectedInto], ["alpha", D("3")]);
  }
  for (const target of [undefined, { id: "alpha", expected: "" }, { id: "", expected: D("3") }]) assert.throws(() => reviewRequest(action(candidate({}, { exists: true, target: ALPHA }), "merge"), { target }), /missing: target/, "a suggested target is no choice");
  for (const id of ["issue", "issue-anyway"]) {
    assert.throws(() => reviewRequest(action(proposal(), id), { confirm: true }), /missing: preview/);
    assert.throws(() => reviewRequest(action(proposal(), id), { preview: D("6") }), /missing: confirm/);
    assert.equal(reviewRequest(action(proposal(), id), { confirm: true, preview: D("6") }).body.expectedText, D("6"), "bound to the text that was read");
  }
  for (const [r, id] of [[question(), "answer-other"], [proposal(), "reject"], [proposal(), "done"], [candidate(), "merge"], [lesson(), "approve"], [proposal(), "issue"]] as [ReviewRecord, string][]) assert.throws(() => reviewRequest(action(r, id)), /missing/, id);
  assert.throws(() => reviewRequest(action(inbound(), "open")), /opens a page/);
  const shown = action(proposal(), "reject");
  reviewRequest(shown, { reason: "x" });
  assert.equal(bodyOf(shown).note, undefined, "the item itself stays as it was");
});

check("where a request is, as its source names it: a repository with its number, or a ticket, and no number of the source's own", () => {
  for (const [key, where] of [["acme/orbit#17", "acme/orbit#17"], ["ABC-12", "ABC-12"], ["deploy-1", null], ["a:b/1", null], ["CgkIx8-2", null]]) assert.equal(reviewItem(inbound({ key: key! })).where, where, key!);
  assert.equal(reviewItem(question()).where, null);
});

check("the list: oldest first, no date last, counted by what can be decided; one damaged record hides nothing", () => {
  const q = buildReviewQueue({ records: [inbound(), group("change"), question(), candidate(), candidate({ cid: "c2" }, { held: true }), update("conflict", { changedElsewhere: true }), { kind: "proposal", record: as({ item: { cid: "broken" }, repo: null, askedBy: null }) }] });
  assert.deepEqual(q.items.map((i) => i.kind), ["candidate", "update", "question", "inbound", "activation"]);
  assert.deepEqual([q.count, q.held.map((i) => i.id), q.partial, q.unread], [4, ["candidate:c2"], true, [{ source: "proposal", reason: "1 idea can't be read." }]]);
  assert.deepEqual((["roadmap", "project", "question"] as const).map((source) => buildReviewQueue({ records: [], unread: [{ source, reason: "x" }] }).partial), [true, false, true], "owner actions are counted, and without the projects' settings no item is missing");
});

check("what waits, said once: the items that can be decided and the owner's actions, each with its project", () => {
  const ownerActions = as<ReviewOwnerAction[]>([{ id: "owner:launch:0", title: "Sign", project: "BB" }, { id: "owner:launch:1", title: "Call", project: null }]);
  const q = buildReviewQueue({ records: [question(), group("invalid", { current: { digest: null, problem: "too-large", bytes: 1 } }), candidate({}, { held: true }), update("conflict", { changedElsewhere: true })], ownerActions });
  assert.deepEqual(waitingOf(q), [{ kind: "question", project: "AA", opened: DAY(3) }, { kind: "owner", project: "BB", opened: null }, { kind: "owner", project: null, opened: null }]);
  assert.equal(q.count, 3);
});

check("owner actions: the newest roadmap first, one entry for a shared task, complete ones left out, unreadable ones named", () => {
  const road = (slug: string, mtime: number, more: object = {}) => ({ slug, title: slug.toUpperCase(), status: "active", mtime, waiting: { actions: 1, decisions: 0, total: 1 }, ...more });
  const shared = { kind: "action", title: "Sign", task: "T-0001", taskKey: "AA-1", taskTitle: "The task" };
  const full: Record<string, object[]> = { old: [{ ...shared, task: "AA-1" },{ kind: "action", title: "Call", why: "Blocks it", streamId: "two.b" }], fresh: [shared, { kind: "decision", title: "Which?", decisionId: "Q-1" }, { kind: "action", title: "Call" }, { kind: "action", title: "Gone", task: "T-9999" }], done: [shared] };
  const r = roadmapOwnerActions(as([road("old", 1), road("fresh", 2, { project: "AA" }), road("done", 3, { status: "complete" }), road("bad", 0, { waiting: { actions: 0, decisions: 0, total: 0 }, error: "C:/x" }), road("lost", 0)]), (slug) => as(slug === "lost" ? null : { waitingOnOwner: full[slug] ?? [] }), (ref) => (["T-0001", "AA-1"].includes(ref) ? { id: "T-0001", project: "BB" } : null));
  assert.deepEqual(r.ownerActions.map((a) => [a.id, a.title, a.project, a.task?.key ?? null, a.why]), [["owner:fresh:0", "Sign", "BB", "AA-1", null], ["owner:fresh:2", "Call", "AA", null, null], ["owner:fresh:3", "Gone", "AA", null, null], ["owner:old:1", "Call", null, null, "Blocks it"]], "the project of its task, else its roadmap's");
  assert.equal(r.ownerActions[0].task?.href, "/tasks?task=T-0001");
  assert.deepEqual(r.ownerActions.slice(2).map((a) => a.roadmap.href), ["/roadmaps/fresh", "/roadmaps/old#stream-two-b"], "an action of a stream leads to the stream");
  assert.deepEqual(r.unread.map((u) => u.reason), ["The roadmap bad can't be read in full.", "The roadmap lost can't be read in full."]);
});

console.log(`review queue: ${passed} passed`);
