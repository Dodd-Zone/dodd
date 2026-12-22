// Self-test: the Review destination's lists and the count cache (contract-review.md, 3.3c-2). Pins:
//   - what is in Needs decision and in what order: the paused-lessons item first, then
//     interrupted, blocked and pending updates (newest first within a group), then lesson
//     approvals; a set applied and then changed is in History ("Changed since applied"),
//     because applying again is impossible and there is nothing to decide;
//   - that a paused machine is exactly one item, however many lessons are held back, and that a
//     damaged approval state says so;
//   - History: applied, unavailable (with the engine's reason) and changed-since-applied updates,
//     newest first, bounded; the status words (never "Skipped" or "Failed"); each item's link;
//   - that an unreadable or cut source is named, never read as "nothing waiting";
//   - the rendered list: the title is the link, the word has a glyph;
//   - the count cache: no timer; it drops when its stamp changes, never keeps a failed read, and
//     does not trust a result built from files that changed within two seconds of the read;
//   - the reader through the REAL engine: the count follows the proposals folder, a source file
//     deleted or reverted by hand, the registry, the settings file, the lesson approval file and a
//     lesson; and with a counting stub, a second request with nothing changed makes no read.
// Run: node --import tsx scripts/review-index.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createProjectContextService } from "@dodd/project-context";
import { activationsFile } from "@dodd/lessons";
import { approveCurrentGroups } from "@dodd/activation";
import { statusTag, HISTORY_LIMIT, buildReviewIndex, createReviewCache, inboundDecisionItems, reviewCount, withInboundDecisions, type ReviewInput } from "../lib/review-index";
import { createReviewReader } from "../lib/review-reader";
import { withDeadline } from "../lib/deadline";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { ReviewList, KIND_LABEL, shortWhen } = await import("../app/review/ReviewList");
const { ReviewScreen } = await import("../app/review/ReviewScreen");
const { RoleTag, LESSON_KIND_WORD } = await import("../app/review/RoleTag");
const { PENDING_KIND } = await import("../components/library/PendingLesson");

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failed.push(name); console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 10).join("\n")}`); }
};

type U = ReviewInput["updates"][number];
const u = (project: string, id: string, status: U["status"], createdAt: string, extra: Partial<U> = {}): U => ({ id, project, sourceId: "s", path: `projects/${id}.md`, paths: [`projects/${id}.md`], reason: `Reason ${id}`, createdAt, status, ...extra });
const lessonApproval = (id: string, kind: "new" | "change" | "removal" | "damaged" | "too-large" = "change") => ({ id, kind, title: `Lesson ${id}` });

const mixed: ReviewInput = {
  updates: [
    u("ATL", "a-pending-old", "proposed", "2026-12-01T10:00:00Z"), u("ATL", "a-int", "interrupted", "2026-12-02T10:00:00Z"), u("ATL", "a-applied", "applied", "2026-12-03T10:00:00Z", { appliedAt: "2026-12-04T10:00:00Z" }),
    u("BCN", "b-blocked", "conflict", "2026-12-05T10:00:00Z"), u("BCN", "b-pending-new", "proposed", "2026-12-06T10:00:00Z"), u("BCN", "b-gone", "unavailable", "2026-11-01T10:00:00Z", { unavailableReason: "The source must be readable before it can be updated." }),
    u("BCN", "b-changed", "conflict", "2026-12-03T11:00:00Z", { receipt: "applied" }),
  ],
  lessons: { paused: 0, approvals: [lessonApproval("alpha"), lessonApproval("beta", "new")] },
};

check("Needs decision: interrupted, blocked, pending (newest first), then lesson approvals", () => {
  const { needs } = buildReviewIndex(mixed);
  assert.deepEqual(needs.map((i) => i.key), [
    "update:ATL:a-int", "update:BCN:b-blocked", "update:BCN:b-pending-new", "update:ATL:a-pending-old", "lesson:alpha", "lesson:beta",
  ]);
});

check("Inbound decision requests follow the lesson approvals, newest first, with the row's identity", () => {
  const src = { id: "github", label: "GitHub" };
  const row = (key: string, extra: object = {}) => ({ key, id: `github:${key}`, title: `T ${key}`, age_iso: "2026-12-01T00:00:00Z", ...extra });
  const decision = { kind: "review-request", label: "Review requested" };
  const items = inboundDecisionItems(src, [
    row("o/r#1", { decision }),
    row("o/r#2", { decision, age_iso: "2026-12-05T00:00:00Z" }),
    row("o/r#3"), // routine: Inbound only
    row("o/r#4", { decision, archived: true }), // done in Inbound
    { key: "o/r#5", decision }, // no identity
  ]);
  assert.deepEqual(items.map((i) => i.key), ["inbound:github:o/r#1", "inbound:github:o/r#2"]);
  assert.equal(inboundDecisionItems(src, [row("o/r#1", { decision }), row("o/r#1", { decision, title: "again" })]).length, 1, "one item per identity, even if rows repeat");
  const merged = withInboundDecisions(buildReviewIndex(mixed), items, ["GitHub: rate limited"]);
  assert.deepEqual(merged.needs.slice(-2).map((i) => i.key), ["inbound:github:o/r#2", "inbound:github:o/r#1"]);
  assert.equal(merged.needs.slice(0, 6).map((i) => i.kind).join(), "update,update,update,update,lesson,lesson", "existing items keep their place");
  assert.equal(merged.needs.at(-1)!.href, "/inbound?tab=github");
  assert.equal(merged.needs.at(-1)!.word, "Review requested");
  assert.ok(merged.partial && merged.unchecked.includes("GitHub: rate limited"), "a failing source is named and the list is partial");
  assert.equal(inboundDecisionItems(src, [row("o/r#6", { decision: { kind: "review-request", label: null } })])[0].word, "Decision requested");
  assert.equal(withInboundDecisions(buildReviewIndex(mixed), []).partial, false);
});

check("the rail count is the Needs decision items plus Inbound decision requests; null when the read failed; partial when either part is", () => {
  const base = buildReviewIndex(mixed);
  const n = base.needs.length;
  assert.deepEqual(reviewCount(base, { items: [], unchecked: [] }), { count: n, partial: false });
  assert.deepEqual(reviewCount(base, { items: [1, 2], unchecked: [] }), { count: n + 2, partial: false }, "Inbound decision requests are counted");
  assert.deepEqual(reviewCount(base, { items: [1], unchecked: ["GitHub: down"] }), { count: n + 1, partial: true }, "a failing Inbound source makes the count at least");
  assert.equal(reviewCount({ ...base, partial: true }, { items: [], unchecked: [] }).partial, true);
  assert.deepEqual(reviewCount({ ...base, failed: true }, { items: [1], unchecked: [] }), { count: null, partial: false });
});

try {
  await assert.rejects(withDeadline("Inbound feed", new Promise(() => {}), 20), /Inbound feed did not respond within 20ms/);
  assert.equal(await withDeadline("x", Promise.resolve(7), 1000), 7);
  await assert.rejects(withDeadline("x", Promise.reject(new Error("boom")), 1000), /boom/);
  passed += 1;
  console.log("  ok  a deadline ends the wait for work that never settles, and passes through work that does");
} catch (err) {
  failed.push("deadline");
  console.log("  FAIL  deadline: " + String(err));
}

check("a set applied and then changed is History, not a decision: applying again is impossible", () => {
  const { needs, history } = buildReviewIndex(mixed);
  assert.ok(!needs.some((i) => i.key === "update:BCN:b-changed"));
  const item = history.find((i) => i.key === "update:BCN:b-changed")!;
  assert.equal(item.word, "Changed since applied");
  assert.equal(item.role, "warn");
});

check("a paused machine is exactly one item, first, and stands for every held-back lesson", () => {
  const { needs } = buildReviewIndex({ ...mixed, lessons: { paused: 12, approvals: [lessonApproval("alpha"), lessonApproval("beta")] } });
  assert.equal(needs.filter((i) => i.kind === "lessons-paused").length, 1);
  assert.equal(needs.filter((i) => i.kind === "lesson").length, 0, "individual approvals are folded into the paused item");
  assert.equal(needs[0].key, "lessons-paused");
  assert.equal(needs[0].word, "Lessons paused: not approved on this machine");
  assert.equal(needs[0].href, "/review/lessons");
  assert.match(needs[0].detail, /Approving again restores lesson delivery\./);
  assert.equal(needs.length, 1 + 4, "the paused item plus the four open updates");
});

check("a damaged approval state is the same single item and says so", () => {
  const { needs } = buildReviewIndex({ ...mixed, lessons: { paused: -1, approvals: [] } });
  const p = needs.filter((i) => i.kind === "lessons-paused");
  assert.equal(p.length, 1);
  assert.equal(p[0].word, "Lessons paused: the approval state is damaged");
});

check("not paused: no paused item, and a machine with no lessons adds nothing", () => {
  assert.ok(!buildReviewIndex(mixed).needs.some((i) => i.kind === "lessons-paused"));
  assert.equal(buildReviewIndex({ updates: [], lessons: { paused: 0, approvals: [] } }).needs.length, 0);
  assert.equal(buildReviewIndex({ updates: [], lessons: null }).needs.length, 0);
});

check("History: applied, unavailable and changed-since-applied, newest first (by applied time when there is one)", () => {
  const { history } = buildReviewIndex(mixed);
  assert.deepEqual(history.map((i) => i.key), ["update:ATL:a-applied", "update:BCN:b-changed", "update:BCN:b-gone"]);
});

check("an unavailable update gives the engine's reason; no other row does", () => {
  const { needs, history } = buildReviewIndex(mixed);
  assert.match(history.find((i) => i.key === "update:BCN:b-gone")!.detail, /BCN · projects\/b-gone\.md · The source must be readable before it can be updated\./);
  for (const i of [...needs, ...history].filter((x) => x.key !== "update:BCN:b-gone")) assert.doesNotMatch(i.detail, /must be readable/);
});

check("History is bounded", () => {
  const list = Array.from({ length: HISTORY_LIMIT + 7 }, (_, i) => u("ATL", `h${i}`, "applied", `2026-11-${String((i % 28) + 1).padStart(2, "0")}T10:00:00Z`));
  assert.equal(buildReviewIndex({ updates: list, lessons: null }).history.length, HISTORY_LIMIT);
});

check("status words: never Skipped or Failed; blocked is told from changed-since-applied", () => {
  const { needs, history } = buildReviewIndex(mixed);
  const word = (k: string) => [...needs, ...history].find((i) => i.key === k)!.word;
  assert.equal(word("update:ATL:a-pending-old"), "Pending: not attempted");
  assert.equal(word("update:BCN:b-blocked"), "Blocked: base changed");
  assert.equal(word("update:BCN:b-changed"), "Changed since applied");
  assert.equal(word("update:ATL:a-int"), "Interrupted: needs reconciling");
  assert.equal(word("update:ATL:a-applied"), "Applied");
  assert.equal(word("lesson:alpha"), "Change waiting for approval");
  for (const i of [...needs, ...history]) assert.doesNotMatch(i.word, /skipped|failed/i);
});

check("each item links to its own page", () => {
  const { needs } = buildReviewIndex(mixed);
  const href = (k: string) => needs.find((i) => i.key === k)!.href;
  assert.equal(href("update:ATL:a-int"), "/review/updates?project=ATL&proposalId=a-int");
  assert.equal(href("lesson:alpha"), "/review/lessons?lesson=alpha");
});

check("what could not be read is named and makes the lists partial; a failed read says so", () => {
  const idx = buildReviewIndex({ updates: [], lessons: null, unchecked: ["lessons", "knowledge updates for ATL"] });
  assert.deepEqual(idx.unchecked, ["lessons", "knowledge updates for ATL"]);
  assert.equal(idx.partial, true);
  assert.equal(idx.failed, false);
  const failed = buildReviewIndex({ updates: [], lessons: null, unchecked: ["knowledge updates"], failed: true });
  assert.equal(failed.failed, true);
  assert.equal(failed.partial, true);
  const whole = buildReviewIndex(mixed);
  assert.equal(whole.unchecked.length, 0);
  assert.equal(whole.partial, false);
});

check("the result lists every source file it concerns, so a cache can watch them", () => {
  const idx = buildReviewIndex({ updates: [u("ATL", "set", "proposed", "2026-12-01T10:00:00Z", { paths: ["projects/a.md", "projects/b.md"] }), u("ATL", "one", "applied", "2026-12-02T10:00:00Z", { paths: ["projects/a.md"] })], lessons: null });
  assert.deepEqual(idx.sources, ["projects/a.md", "projects/b.md"]);
});

check("the list: the title is the link, the word has a glyph, an empty list says so", () => {
  const { needs } = buildReviewIndex(mixed);
  const out = renderToStaticMarkup(h(ReviewList, { items: needs, empty: "Nothing.", label: "Needs decision", now: new Date("2026-12-10T12:00:00Z") }));
  assert.match(out, /<a class="rv-row-title" href="\/review\/updates\?project=ATL&amp;proposalId=a-int">Reason a-int<\/a>/);
  // D27: the status is a kit tag with the short word; the sentence moves to the detail line (and the tag's title).
  assert.match(out, /<span class="c-tag rv-status" data-tone="blocked" data-role="danger" title="Interrupted: needs reconciling"><span class="c-tag-glyph" aria-hidden="true">■<\/span><span class="c-tag-word">Interrupted<\/span><\/span>/);
  assert.match(out, /<span class="rv-row-detail">Interrupted: needs reconciling · ATL · projects\/a-int\.md<\/span>/);
  assert.equal(statusTag({ kind: "lesson", word: "New lesson: waiting for approval" }), "New");
  assert.equal(statusTag({ kind: "lesson", word: "Change waiting for approval" }), "Changed");
  assert.equal(statusTag({ kind: "update", word: "Pending: not attempted" }), "Pending");
  assert.equal(statusTag({ kind: "activation", word: "Removal waiting for approval" }), "Removed");
  assert.equal(statusTag({ kind: "lessons-paused", word: "Lessons paused: not approved on this machine" }), "Paused");
  // v0.61 S4: one status vocabulary. Pending waits on you (amber ◷); New, Changed and Removed are to do (○); none is blue.
  const tag = (word: string) => renderToStaticMarkup(h(RoleTag, { role: "info", glyph: "○", word }));
  assert.match(tag("Pending"), /data-tone="waiting".*◷/);
  for (const w of ["New", "Changed", "Removed", "New: waiting for approval"]) assert.match(tag(w), /data-tone="todo".*○/, w);
  assert.match(tag("Decision requested"), /data-tone="waiting".*◷/, "a decision request waits on you");
  assert.match(tag("Running"), /data-tone="doing"/, "other info words keep their role");
  // The Lessons queue and its inspector say the same lesson in the same tone as /review.
  for (const kind of ["new", "change", "removal"] as const) {
    const k = LESSON_KIND_WORD[kind];
    assert.match(renderToStaticMarkup(h(RoleTag, { role: k.role, glyph: k.glyph, word: k.word })), /data-tone="todo".*○/, `lessons queue: ${kind}`);
    assert.equal(PENDING_KIND[kind].tone, "todo", `lesson inspector: ${kind}`);
  }
  assert.equal(LESSON_KIND_WORD.damaged.role, "danger");
  // A short time that never wraps; the full time is its title.
  assert.match(out, /<time class="rv-row-when" dateTime="2026-12-02T10:00:00Z" title="2026-12-02 10:00">Dec 2<\/time>/);
  assert.match(out, /<code class="rv-row-ref">a-int<\/code>/, "the record key is shown before the title");
  assert.match(out, /<span class="rv-row-where">ATL<\/span>/, "where it applies");
  assert.match(out, /<div class="rv-thead" aria-hidden="true">/, "a column header, hidden from assistive technology (each row says it all)");
  const now = new Date("2026-12-10T12:00:00Z");
  assert.equal(shortWhen("2026-12-10T11:25:00Z", now), "35m");
  assert.equal(shortWhen("2026-12-10T07:00:00Z", now), "5h");
  assert.equal(shortWhen("2026-11-30T07:00:00Z", now), "Nov 30");
  assert.equal(shortWhen("2025-11-30T07:00:00Z", now), "2025-11-30");
  assert.match(renderToStaticMarkup(h(ReviewList, { items: [], empty: "Nothing is waiting for a decision.", label: "x" })), /Nothing is waiting for a decision\./);
});

check("the page on the frame: heading, page tabs with counts, one list; the other tab's list is not drawn", () => {
  const idx = buildReviewIndex(mixed);
  const needs = renderToStaticMarkup(h(ReviewScreen, { tab: "needs", index: idx }));
  assert.match(needs, /<h1 class="pf-title">Review<\/h1>/);
  assert.match(needs, /<nav aria-label="Review lists" class="pf-tabs c-tablist rv-tabs"><a class="c-tab" aria-current="page" href="\/review">/);
  assert.match(needs, /<a class="c-tab" href="\/review\/activation"><span>Activation<\/span>/, "Activation is one of Review's tabs");
  assert.match(needs, /href="\/review\?tab=history"/);
  assert.equal(needs.match(/aria-current="page"/g)?.length, 1, "exactly one current tab");
  assert.match(needs, new RegExp(`<span class="c-tab-badge">${idx.needs.length}</span>`));
  assert.match(needs, new RegExp(`<span class="c-tab-badge">${idx.history.length}</span>`));
  assert.match(needs, /<section class="pf-register-list" role="region" aria-label="Needs decision register"/);
  assert.match(needs, /<ul class="rv-list" aria-label="Needs decision">/);
  assert.ok(!needs.includes('aria-label="History"'), "History is not drawn on the Needs decision tab");
  assert.ok(needs.includes('data-item-id="update:ATL:a-int"') && !needs.includes('data-item-id="update:BCN:b-changed"'));
  assert.ok(!needs.includes("c-inspector"), "no inspector on Needs decision: a row opens its own page");
  // The Later queue needs an engine (Q87): a placeholder tab, not a link.
  assert.match(needs, /<span class="c-tab rv-tab-later"[^>]*><span>Later<\/span>/);
  assert.ok(!/href="[^"]*later/i.test(needs), "Later is not a link");
  // The kind filter: one chip per kind with items, with counts; ?kind= keeps only that kind.
  assert.match(needs, /<nav aria-label="Filter by kind" class="rv-filter"><a class="rv-filter-chip" aria-current="true" href="\/review">All <span>6<\/span><\/a>/);
  assert.match(needs, /href="\/review\?kind=lesson">Lesson <span>2<\/span>/);
  const lessons = renderToStaticMarkup(h(ReviewScreen, { tab: "needs", index: idx, kind: "lesson" }));
  assert.ok(lessons.includes('data-item-id="lesson:alpha"') && !lessons.includes('data-item-id="update:ATL:a-int"'), "?kind=lesson shows lessons only");
  assert.match(lessons, /aria-current="true" href="\/review\?kind=lesson"/);
  const hist = renderToStaticMarkup(h(ReviewScreen, { tab: "history", index: idx }));
  assert.match(hist, /<a class="c-tab" aria-current="page" href="\/review\?tab=history">/);
  assert.match(hist, /<ul class="rv-list" aria-label="History">/);
  assert.ok(hist.includes('data-item-id="update:BCN:b-changed"') && !hist.includes('data-item-id="update:ATL:a-int"'));
  // A History row opens its receipt in the inspector (?item=), keeping the tab.
  assert.match(hist, /href="\/review\?tab=history&amp;item=update%3ABCN%3Ab-changed"/);
});

check("a row keeps its selectors and says what kind of record it is", () => {
  const out = renderToStaticMarkup(h(ReviewList, { items: buildReviewIndex({ ...mixed, lessons: { paused: 3, approvals: [] } }).needs, empty: "x", label: "Needs decision" }));
  assert.match(out, /<li class="rv-row" data-kind="lessons-paused" data-item-id="lessons-paused"><span class="rv-row-kind"><span class="rv-tag" data-kind="notice">Notice<\/span><\/span><a class="rv-row-title" href="\/review\/lessons">Lessons paused on this machine<\/a>/);
  assert.match(out, /<span class="rv-tag" data-kind="update">Knowledge update<\/span>/);
  for (const kind of ["update", "lesson", "lessons-paused", "inbound"] as const) assert.ok(KIND_LABEL[kind], `${kind} has a label`);
});

check("what could not be read is a partial block above the list, and an empty list says why it may be empty", () => {
  const partial = renderToStaticMarkup(h(ReviewScreen, { tab: "needs", index: { needs: [], history: [], unchecked: ["broken: Synthetic read failed", "Inbound: slow"] } }));
  assert.match(partial, /data-state="partial"[^>]*role="status"/);
  assert.match(partial, /These could not be read in full: broken: Synthetic read failed; Inbound: slow\./);
  assert.match(partial, /data-state="empty"/);
  assert.match(partial, /Nothing found in what could be read\./);
  assert.ok(!partial.includes("Nothing is waiting for a decision."), "a partial read is never worded as nothing waiting");
  const clean = renderToStaticMarkup(h(ReviewScreen, { tab: "needs", index: { needs: [], history: [], unchecked: [] } }));
  assert.match(clean, /Nothing is waiting for a decision\./);
  assert.ok(!clean.includes('data-state="partial"'));
  assert.match(renderToStaticMarkup(h(ReviewScreen, { tab: "history", index: { needs: [], history: [], unchecked: [] } })), /No decided updates yet\./);
});

check("a message that ends in a period does not leave two", () => {
  const out = renderToStaticMarkup(h(ReviewScreen, { tab: "needs", index: { needs: [], history: [], unchecked: ["Inbound: Dashboard provider returned an invalid source result."] } }));
  assert.match(out, /invalid source result\.">|invalid source result\.</);
  assert.ok(!out.includes("result.."), "one period at the end of the sentence");
});

// ---- The cache ----

check("the count cache has no timer: it holds until the stamp changes, and fresh recomputes", () => {
  let calls = 0, key = "a";
  const cache = createReviewCache({ compute: () => ++calls, stamp: () => ({ key, newest: 0 }) });
  assert.equal(cache.get(), 1);
  assert.equal(cache.get(), 1, "nothing changed");
  assert.equal(cache.get(), 1, "however long it has been");
  key = "b"; assert.equal(cache.get(), 2, "the stamp changed");
  assert.equal(cache.get(), 2);
  assert.equal(cache.get(true), 3, "fresh always recomputes");
  assert.equal(cache.get(), 3, "and replaces the cached value");
});

check("the stamp may depend on the cached value (the files it was built from)", () => {
  let calls = 0; const seen: (number | undefined)[] = [];
  const cache = createReviewCache({ compute: () => ++calls, stamp: (v) => { seen.push(v); return { key: "k", newest: 0 }; } });
  cache.get(); cache.get();
  assert.deepEqual(seen, [1, 1], "it is asked about the value it built, and about the cached one on the next request");
});

check("a failed read is never cached", () => {
  let calls = 0;
  const cache = createReviewCache({ compute: () => (++calls === 1 ? 0 : calls), stamp: () => ({ key: "k", newest: 0 }), cacheable: (v) => v !== 0 });
  assert.equal(cache.get(), 0);
  assert.equal(cache.get(), 2, "the next request reads again");
  assert.equal(cache.get(), 2, "and a good read is kept");
  assert.equal(calls, 2);
});

check("a result built from files that changed within two seconds of the read is read again once", () => {
  let calls = 0, now = 10_000;
  const cache = createReviewCache({ compute: () => ++calls, stamp: () => ({ key: "k", newest: 9_000 }), now: () => now, settleMs: 2000 });
  assert.equal(cache.get(), 1);
  assert.equal(cache.get(), 2, "a coarse timestamp or a change during the read could hide a change: not trusted");
  now = 20_000;
  assert.equal(cache.get(), 3, "read again once, now that the change is older than the window");
  assert.equal(cache.get(), 3, "and then trusted");
  const future = createReviewCache({ compute: () => ++calls, stamp: () => ({ key: "k", newest: 99_000 }), now: () => 20_000 });
  const before = calls; future.get(); future.get();
  assert.equal(calls, before + 2, "a modification time in the future is never trusted either");
});

// ---- The reader: with a counting stub ----

/** Sets a file or folder's modification time to an hour ago plus k seconds: old enough to be trusted, and distinct. */
let clockK = 0;
/** An empty activation baseline: nothing is paused, so these checks count only what they are about (activation has its own, scripts/activation-page.selftest.ts). */
const baseline = (root: string) => { fs.mkdirSync(path.join(root, "content"), { recursive: true }); approveCurrentGroups(root, { expected: {} }); };
const past = (file: string) => { const t = new Date(Date.now() - 3_600_000 + (++clockK) * 1000); fs.utimesSync(file, t, t); };
const ageTree = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) ageTree(p); else past(p); } past(dir); };

check("the reader: a second request with nothing changed does not call listAllUpdates; a real change does", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-reader-"));
  const proposals = path.join(root, ".dodd", "knowledge-updates");
  const lessons = path.join(root, "content", "vault", "lessons");
  fs.mkdirSync(proposals, { recursive: true });
  fs.mkdirSync(path.join(lessons, "alpha"), { recursive: true });
  const readme = path.join(lessons, "alpha", "README.md");
  fs.writeFileSync(readme, "---\ntype: lesson\nid: alpha\n---\n");
  let calls = 0;
  const reader = createReviewReader({ workspaceRoot: root, service: { listAllUpdates: () => { calls++; return { updates: [], total: 0, truncated: false }; } } });
  ageTree(root);

  reader.get(); assert.equal(calls, 1, "the first request reads");
  reader.get(); reader.get(); assert.equal(calls, 1, "a second and third with nothing changed do not");

  fs.writeFileSync(path.join(proposals, "11111111-1111-4111-8111-111111111111.json"), "{}"); past(proposals);
  reader.get(); assert.equal(calls, 2, "a record added to the proposals folder");
  reader.get(); assert.equal(calls, 2);

  past(proposals);
  reader.get(); assert.equal(calls, 3, "the proposals folder touched (a receipt replaced a file)");
  reader.get(); assert.equal(calls, 3);

  // A coarse or restored timestamp must not hide a new record: the entry count moves even when the folder's mtime does not.
  const folder = fs.statSync(proposals);
  fs.writeFileSync(path.join(proposals, "22222222-2222-4222-8222-222222222222.json"), "{}");
  fs.utimesSync(proposals, folder.atime, folder.mtime);
  reader.get(); assert.equal(calls, 4, "a record added while the folder's mtime stays the same");
  reader.get(); assert.equal(calls, 4);

  fs.mkdirSync(path.dirname(activationsFile(root)), { recursive: true });
  fs.writeFileSync(activationsFile(root), "{}"); past(activationsFile(root));
  reader.get(); assert.equal(calls, 5, "the lesson approval file appeared");
  past(activationsFile(root));
  reader.get(); assert.equal(calls, 6, "and when it changes");
  reader.get(); assert.equal(calls, 6);

  past(readme);
  reader.get(); assert.equal(calls, 7, "a lesson edited");
  reader.get(); assert.equal(calls, 7);

  fs.writeFileSync(path.join(root, "project-context.yaml"), "version: 1\n"); past(path.join(root, "project-context.yaml"));
  reader.get(); assert.equal(calls, 8, "the registry appeared");
  fs.mkdirSync(path.join(root, "content", "tasks"), { recursive: true });
  fs.writeFileSync(path.join(root, "content", "tasks", "settings.yaml"), "projects: []\n"); past(path.join(root, "content", "tasks", "settings.yaml"));
  reader.get(); assert.equal(calls, 9, "the registered projects appeared");
  reader.get(); assert.equal(calls, 9);

  reader.get(true); assert.equal(calls, 10, "fresh (the Review page) always reads");
  reader.get(); assert.equal(calls, 10, "and the rail then agrees with it without reading again");
  fs.rmSync(root, { recursive: true, force: true });
});

check("the reader: a failed read is not cached, and is flagged; a cut listing is partial and is named", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-reader-failed-"));
  baseline(root);
  ageTree(root);
  let n = 0;
  const flaky = createReviewReader({ workspaceRoot: root, service: { listAllUpdates: () => { n++; if (n === 1) throw new Error("a broken workspace"); return { updates: [], total: 0, truncated: false }; } } });
  const first = flaky.get();
  assert.equal(first.failed, true);
  assert.deepEqual(first.unchecked, ["knowledge updates"]);
  assert.equal(first.needs.length, 0, "and no item is invented");
  const second = flaky.get();
  assert.equal(second.failed, false, "the next request reads again");
  assert.equal(n, 2);
  flaky.get(); assert.equal(n, 2, "and a good read is kept");

  const cut = createReviewReader({ workspaceRoot: root, service: { listAllUpdates: () => ({ updates: [], total: 7, truncated: true }) } }).get(true);
  assert.deepEqual(cut.unchecked, ["knowledge updates: the newest 0 of 7 are listed"]);
  assert.equal(cut.partial, true);
  assert.equal(cut.failed, false, "a partial list is not a failure");
  const budget = createReviewReader({ workspaceRoot: root, service: { listAllUpdates: () => ({ updates: [], total: 0, truncated: true }) } }).get(true);
  assert.deepEqual(budget.unchecked, ["knowledge updates: the list was cut at the engine's read limit"], "the engine's own read limit is named too");
  assert.equal(budget.partial, true);
  fs.rmSync(root, { recursive: true, force: true });
});

// ---- The reader: through the real engine ----

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-real-"));
  const put = (rel: string, text: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  const registryOf = (ids: string[]) => JSON.stringify({ version: 1, sources: ids.map((id) => ({ id, path: `projects/atlas/${id}.md`, owner: "AA" })) });
  const settings = "projects:\n  - {key: AA, name: Atlas}\n";
  put("content/tasks/settings.yaml", settings);
  baseline(root);
  const source = (id: string) => put(`content/projects/atlas/${id}.md`, `# ${id}\nOriginal.\n`);
  return { root, put, registryOf, settings, source, service: () => createProjectContextService({ workspaceRoot: root }), reader: () => createReviewReader({ workspaceRoot: root }), file: (...p: string[]) => path.join(root, ...p) };
}

check("through the real engine: a source file deleted makes a pending update unavailable, and the rail count follows", () => {
  const w = workspace();
  const file = w.source("notes"); w.put("project-context.yaml", w.registryOf(["notes"]));
  w.service().proposeUpdate({ project: "AA", sourceId: "notes", expectedDigest: sha(fs.readFileSync(file, "utf8")), text: "# notes\nChanged.\n", reason: "A real proposal" });
  ageTree(w.root);
  const reader = w.reader();
  assert.equal(reader.get().needs.length, 1, "pending: it needs a decision");
  fs.unlinkSync(file);
  const after = reader.get();
  assert.equal(after.needs.length, 0, "the source is gone: nothing to decide (a stale cache would still say 1)");
  assert.equal(after.history[0].word, "Unavailable");
  assert.match(after.history[0].detail, /readable|available/i, "and the engine's reason is shown");
  fs.rmSync(w.root, { recursive: true, force: true });
});

check("through the real engine: the registry decides whether a source is placed, and the count follows both ways", () => {
  const w = workspace();
  const file = w.source("notes"); const registry = w.put("project-context.yaml", w.registryOf(["notes"]));
  w.service().proposeUpdate({ project: "AA", sourceId: "notes", expectedDigest: sha(fs.readFileSync(file, "utf8")), text: "# notes\nChanged.\n", reason: "A real proposal" });
  ageTree(w.root);
  const reader = w.reader();
  assert.equal(reader.get().needs.length, 1);
  fs.writeFileSync(registry, w.registryOf([])); past(registry);
  assert.equal(reader.get().needs.length, 0, "removed from the registry: unavailable (a stale cache would still say 1)");
  fs.writeFileSync(registry, w.registryOf(["notes"])); past(registry);
  assert.equal(reader.get().needs.length, 1, "added back: it waits again (a stale cache would still say 0)");
  fs.rmSync(w.root, { recursive: true, force: true });
});

check("through the real engine: a broken settings file hides the count and is not cached; fixing it restores the count", () => {
  const w = workspace();
  const file = w.source("notes"); w.put("project-context.yaml", w.registryOf(["notes"]));
  w.service().proposeUpdate({ project: "AA", sourceId: "notes", expectedDigest: sha(fs.readFileSync(file, "utf8")), text: "# notes\nChanged.\n", reason: "A real proposal" });
  ageTree(w.root);
  const reader = w.reader();
  assert.equal(reader.get().needs.length, 1);
  const settings = w.file("content", "tasks", "settings.yaml");
  fs.writeFileSync(settings, "projects: [unclosed\n"); past(settings);
  const broken = reader.get();
  assert.equal(broken.failed, true, "the registered projects cannot be read: a failed read, not an empty list");
  assert.equal(broken.needs.length, 0);
  assert.equal(reader.get().failed, true, "and still failed, not cached as nothing waiting");
  fs.writeFileSync(settings, w.settings); past(settings);
  const fixed = reader.get();
  assert.equal(fixed.failed, false);
  assert.equal(fixed.needs.length, 1, "fixed: the update waits again");
  fs.rmSync(w.root, { recursive: true, force: true });
});

check("through the real engine: a set applied and then reverted by hand moves to History as 'Changed since applied' (a later file watched too)", () => {
  const w = workspace();
  const files = [w.source("first"), w.source("second")]; w.put("project-context.yaml", w.registryOf(["first", "second"]));
  const set = w.service().proposeRelatedUpdate({ project: "AA", reason: "A set", files: files.map((f, i) => ({ sourceId: ["first", "second"][i], expectedDigest: sha(fs.readFileSync(f, "utf8")), text: `${fs.readFileSync(f, "utf8")}- Added.\n` })) });
  w.service().applyRelatedUpdate({ project: "AA", proposalId: set.id, reviewedDigest: set.revisionSetDigest, confirmed: true });
  ageTree(w.root);
  const reader = w.reader();
  const applied = reader.get();
  assert.equal(applied.needs.length, 0);
  assert.equal(applied.history[0].word, "Applied");
  fs.writeFileSync(files[1], "# second\nOriginal.\n"); past(files[1]);
  const after = reader.get();
  assert.equal(after.history[0].word, "Changed since applied", "the second file, not the first, was reverted (a stale cache would still say Applied)");
  assert.equal(after.needs.length, 0, "and there is nothing to decide: applying again is impossible");
  fs.rmSync(w.root, { recursive: true, force: true });
});

check("the count is wired from the server signals to the rail badge, partial or absent", () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
  assert.match(read("lib/data/server.ts"), /reviewBadge\(\)/);
  assert.match(read("lib/data/server.ts"), /reviewItems: count, reviewPartial: partial/);
  const shell = read("components/shell/Shell.tsx");
  assert.match(shell, /review: signals\.reviewItems/);
  const railNav = shell.match(/<RailNav\b[\s\S]*?\/>/)?.[0] ?? "";
  assert.ok(railNav.includes("counts={{ review: { count: signals.reviewItems, partial: signals.reviewPartial } }}"), "the rail gets the count and the partial flag");
  const phoneTabs = shell.match(/<PhoneTabs\b[\s\S]*?\/>/)?.[0] ?? "";
  assert.ok(phoneTabs.includes("partial={{ review: signals.reviewPartial }}"), "and so do the phone tabs");
  assert.match(read("app/review/page.tsx"), /await getReviewIndex\(\)/);
  const data = read("lib/data/review.ts");
  assert.ok(data.includes("createReviewReader({ workspaceRoot: WORKSPACE_ROOT })"), "the dashboard binds the reader to this workspace");
  assert.ok(data.includes("reader.get(true)"), "the Review page reads fresh");
  assert.ok(data.includes("const r = reader.get();"), "and the rail reads through the cache");
  assert.ok(data.includes("return reviewCount(r, inbound);"), "the rail count adds the Inbound decision requests (reviewCount: no number when the read failed)");
  assert.ok(data.includes("withDeadline(\"Inbound feed\", buildInboundFeed(), INBOUND_WAIT_MS)"), "the page never waits on the Inbound feed without a bound");
  // The read is one listAllUpdates call: listUpdates per project took about 18 s on a real workspace and blocks the process.
  const loader = read("lib/review-reader.ts");
  assert.ok(loader.includes(".listAllUpdates({"), "the loader lists every project in one call");
  assert.ok(!loader.includes(".listUpdates("), "and never per project");
  assert.ok(loader.includes("if (r.total > r.updates.length) unchecked.push(") && loader.includes("else if (r.truncated) unchecked.push("), "a cut listing is named, by count and by the engine's read limit");
  assert.ok(loader.includes("cacheable: (value) => !value.failed"), "a failed read is never kept");
  assert.ok(loader.includes("activationsFile(workspaceRoot)") && loader.includes('"project-context.yaml"') && loader.includes('"settings.yaml"'), "the stamp watches the approval file, the registry and the settings");
  assert.ok(loader.includes("value?.sources"), "and the source files the result was built from");
  assert.ok(!/setTimeout|setInterval|ttl/i.test(loader), "no timer decides when the count is read again");
});

console.log(`\nreview-index selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(`failed: ${failed.join("; ")}`); process.exit(1); }
})();
