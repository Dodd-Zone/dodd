// Self-test: the small pieces of Review in lib/review-index.ts and its reader (lib/review-reader.ts). Pins:
//   - which knowledge update waits: a set applied and then changed doesn't, because applying again is impossible;
//   - the decision requests among the rows of Inbound, one for each identity;
//   - the cache with no timer: it drops when its stamp changes, never keeps a failed read, and does not trust a
//     result built from files that changed within two seconds of the read;
//   - the stamp: it follows the proposals folder, the registry, the settings file, the approval file and a lesson;
//   - that a source which can't be read, or a list that was cut, is named and never read as "nothing waiting";
//   - through the REAL engine, that a file deleted, a registry changed and a set reverted by hand move an update
//     out of what waits, and that the shared counter watches those files;
//   - how the count reaches the menu.
// Run: node --import tsx scripts/review-index.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createProjectContextService } from "@dodd/project-context";
import { activationsFile } from "@dodd/lessons";
import { approveCurrentGroups } from "@dodd/activation";
import { createReviewCache, inboundDecisionItems, isOpen, type ReviewInput } from "../lib/review-index";
import { readReviewInput, reviewStamp } from "../lib/review-reader";
import { withDeadline } from "../lib/deadline";

void (async () => {
let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failed.push(name); console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 10).join("\n")}`); }
};

type U = ReviewInput["updates"][number];

check("an update waits while something can still be done: a set applied and then changed can't be applied again", () => {
  const open = (status: U["status"], receipt?: "applied") => isOpen({ status, ...(receipt ? { receipt } : {}) } as U);
  assert.deepEqual([open("proposed"), open("interrupted"), open("conflict")], [true, true, true]);
  assert.deepEqual([open("conflict", "applied"), open("applied"), open("declined"), open("unavailable")], [false, false, false, false]);
});

check("a decision request in Inbound: one for each identity, not archived, with the words of its row", () => {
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
  assert.deepEqual(items[0], { key: "inbound:github:o/r#1", title: "T o/r#1", word: "Review requested", where: "GitHub", when: "2026-12-01T00:00:00Z" });
  assert.equal(inboundDecisionItems(src, [row("o/r#1", { decision }), row("o/r#1", { decision, title: "again" })]).length, 1, "one item per identity, even if rows repeat");
  assert.equal(inboundDecisionItems(src, [row("o/r#6", { decision: { kind: "review-request", label: null } })])[0].word, "Decision requested");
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

// ---- The stamp and the reader ----

/** Sets a file or folder's modification time to an hour ago plus k seconds: old enough to be trusted, and distinct. */
let clockK = 0;
/** An empty activation baseline: nothing is paused, so these checks see only what they are about. */
const baseline = (root: string) => { fs.mkdirSync(path.join(root, "content"), { recursive: true }); approveCurrentGroups(root, { expected: {} }); };
const past = (file: string) => { const t = new Date(Date.now() - 3_600_000 + (++clockK) * 1000); fs.utimesSync(file, t, t); };
const ageTree = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) ageTree(p); else past(p); } past(dir); };

check("the stamp stays while nothing changed, and moves with each store that Review reads", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-stamp-"));
  const proposals = path.join(root, ".dodd", "knowledge-updates");
  const lessons = path.join(root, "content", "vault", "lessons");
  fs.mkdirSync(proposals, { recursive: true });
  fs.mkdirSync(path.join(lessons, "alpha"), { recursive: true });
  const readme = path.join(lessons, "alpha", "README.md");
  fs.writeFileSync(readme, "---\ntype: lesson\nid: alpha\n---\n");
  ageTree(root);
  let last = reviewStamp(root).key;
  const moved = (what: string, change: () => void) => {
    change();
    const key = reviewStamp(root).key;
    assert.notEqual(key, last, what);
    assert.equal(reviewStamp(root).key, key, `${what}: and then it stays`);
    last = key;
  };
  assert.equal(reviewStamp(root).key, last, "nothing changed");
  const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); past(file); };
  moved("a record added to the proposals folder", () => { fs.writeFileSync(path.join(proposals, "11111111-1111-4111-8111-111111111111.json"), "{}"); past(proposals); });
  moved("the proposals folder touched (a receipt replaced a file)", () => past(proposals));
  // A coarse or restored timestamp must not hide a new record: the entry count moves even when the folder's date does not.
  moved("a record added while the folder's date stays the same", () => {
    const folder = fs.statSync(proposals);
    fs.writeFileSync(path.join(proposals, "22222222-2222-4222-8222-222222222222.json"), "{}");
    fs.utimesSync(proposals, folder.atime, folder.mtime);
  });
  moved("the lesson approval file appeared", () => put(activationsFile(root), "{}"));
  moved("and when it changes", () => past(activationsFile(root)));
  moved("a lesson edited", () => past(readme));
  moved("the registry appeared", () => put(path.join(root, "project-context.yaml"), "version: 1\n"));
  moved("the registered projects appeared", () => put(path.join(root, "content", "tasks", "settings.yaml"), "projects: []\n"));
  fs.rmSync(root, { recursive: true, force: true });
});

check("a source that can't be read fails the read and is named; a list that was cut is named, and is no failure", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-reader-failed-"));
  baseline(root);
  const broken = readReviewInput(root, { listAllUpdates: () => { throw new Error("a broken workspace"); } });
  assert.deepEqual([broken.failed, broken.updates, broken.unread], [true, [], [{ source: "update", reason: "The knowledge updates can't be read." }]], "and no item is invented");
  const read = (total: number, truncated: boolean) => readReviewInput(root, { listAllUpdates: () => ({ updates: [], total, truncated }) });
  const cutShort = [{ source: "update", reason: "Not every knowledge update is listed: there are too many to read at once." }];
  assert.deepEqual([read(7, true).unread, read(7, true).failed], [cutShort, false], "a partial list is not a failure");
  assert.deepEqual(read(0, true).unread, cutShort, "the engine's own read limit is named too");
  assert.deepEqual(read(0, false).unread, []);
  fs.rmSync(root, { recursive: true, force: true });
});

// ---- Through the real engine ----

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-real-"));
  const put = (rel: string, text: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  const registryOf = (ids: string[]) => JSON.stringify({ version: 1, sources: ids.map((id) => ({ id, path: `projects/atlas/${id}.md`, owner: "AA" })) });
  const settings = "projects:\n  - {key: AA, name: Atlas}\n";
  put("content/tasks/settings.yaml", settings);
  baseline(root);
  const source = (id: string) => put(`content/projects/atlas/${id}.md`, `# ${id}\nOriginal.\n`);
  const read = () => { const r = readReviewInput(root); return { open: r.updates.filter(isOpen).length, statuses: r.updates.map((u) => u.status), failed: r.failed, first: r.updates[0] }; };
  return { root, put, registryOf, settings, source, service: () => createProjectContextService({ workspaceRoot: root }), read };
}
/** One update that waits, for the source "notes". */
function waiting() {
  const w = workspace();
  const file = w.source("notes"), registry = w.put("project-context.yaml", w.registryOf(["notes"]));
  w.service().proposeUpdate({ project: "AA", sourceId: "notes", expectedDigest: sha(fs.readFileSync(file, "utf8")), text: "# notes\nChanged.\n", reason: "A real proposal" });
  assert.equal(w.read().open, 1, "pending: it needs a decision");
  return { ...w, file, registry };
}

check("through the real engine: a source file deleted makes a pending update unavailable, with the reason", () => {
  const w = waiting();
  fs.unlinkSync(w.file);
  const after = w.read();
  assert.deepEqual([after.open, after.statuses], [0, ["unavailable"]]);
  assert.match(String(after.first.unavailableReason), /readable|available/i);
  fs.rmSync(w.root, { recursive: true, force: true });
});

check("through the real engine: the registry decides whether a source is placed, both ways", () => {
  const w = waiting();
  fs.writeFileSync(w.registry, w.registryOf([]));
  assert.equal(w.read().open, 0, "removed from the registry");
  fs.writeFileSync(w.registry, w.registryOf(["notes"]));
  assert.equal(w.read().open, 1, "added back: it waits again");
  fs.rmSync(w.root, { recursive: true, force: true });
});

check("through the real engine: a broken settings file is a failed read, not an empty list; fixing it brings the update back", () => {
  const w = waiting();
  w.put("content/tasks/settings.yaml", "projects: [unclosed\n");
  assert.deepEqual([w.read().failed, w.read().open], [true, 0]);
  w.put("content/tasks/settings.yaml", w.settings);
  assert.deepEqual([w.read().failed, w.read().open], [false, 1]);
  fs.rmSync(w.root, { recursive: true, force: true });
});

check("through the real engine: a set applied and then reverted by hand has nothing left to decide", () => {
  const w = workspace();
  const files = [w.source("first"), w.source("second")]; w.put("project-context.yaml", w.registryOf(["first", "second"]));
  const set = w.service().proposeRelatedUpdate({ project: "AA", reason: "A set", files: files.map((f, i) => ({ sourceId: ["first", "second"][i], expectedDigest: sha(fs.readFileSync(f, "utf8")), text: `${fs.readFileSync(f, "utf8")}- Added.\n` })) });
  w.service().applyRelatedUpdate({ project: "AA", proposalId: set.id, reviewedDigest: set.revisionSetDigest, confirmed: true });
  assert.deepEqual([w.read().open, w.read().statuses], [0, ["applied"]]);
  assert.deepEqual([...w.read().first.paths].sort(), ["projects/atlas/first.md", "projects/atlas/second.md"], "both files are named, so that the counter can watch them");
  fs.writeFileSync(files[1], "# second\nOriginal.\n");
  const after = w.read();
  assert.deepEqual([after.open, after.statuses, after.first.receipt], [0, ["conflict"], "applied"], "the second file, not the first, was reverted");
  fs.rmSync(w.root, { recursive: true, force: true });
});

check("the count is wired from the server signals to the rail badge, partial or absent", () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
  assert.match(read("lib/data/server.ts"), /reviewItems: counts\.status === "fulfilled" \? counts\.value\.total\.waiting\.now : null/, "the shared counter, which counts the rows of the Review page");
  assert.match(read("lib/data/server.ts"), /reviewPartial: counts\.status === "fulfilled" && counts\.value\.total\.waiting\.partial/);
  const shell = read("components/shell/Shell.tsx");
  assert.ok(shell.includes("const waiting = arrived ? { review: { count: arrived.reviewItems, partial: arrived.reviewPartial } } : {};"), "the count and the partial flag, once, and nothing before they arrive");
  const railNav = shell.match(/<RailNav\b[\s\S]*?\/>/)?.[0] ?? "";
  assert.ok(railNav.includes("counts={waiting}"), "the rail gets both");
  const phoneTabs = shell.match(/<PhoneTabs\b[\s\S]*?\/>/)?.[0] ?? "";
  assert.ok(phoneTabs.includes("waiting={waiting}"), "and so do the phone tabs");
  assert.match(read("app/review/page.tsx"), /waiting = history \? undefined : loadReviewPage\(\);/, "History reads nothing of what waits");
  assert.match(read("app/review/page.tsx"), /<ReviewHistory view=\{loadHistoryPage\(\)\} \/> : <ReviewQueue view=\{waiting\} recent=\{waiting\?\.then\(\(\) => loadRecentDecisions\(\)\)\} \/>/, "each tab has its own reader, and the last decisions wait for the list");
  assert.match(read("app/review/page.tsx"), /renamedItem\(query\);\s+if \(moved\) redirect\(moved\);/, "a link from 0.65.0 goes on to the item");
  assert.match(read("app/review/[kind]/[...id]/page.tsx"), /currentReviewId\(/, "also on the item's own page");
  // The read is one listAllUpdates call: listUpdates per project took about 18 s on a real workspace and blocks the process.
  const loader = read("lib/review-reader.ts");
  assert.ok(loader.includes(".listAllUpdates({"), "the loader lists every project in one call");
  assert.ok(!loader.includes(".listUpdates("), "and never per project");
  assert.ok(loader.includes("activationsFile(workspaceRoot)") && loader.includes('"project-context.yaml"') && loader.includes('"settings.yaml"'), "the stamp watches the approval file, the registry and the settings");
  const counter = read("lib/data/counts.ts");
  assert.ok(counter.includes("into.files = [...new Set(shared.updates.flatMap((u) => u.paths))];") && counter.includes("dates(last.files).join() === last.dates"), "and the counter the files that the updates concern");
  assert.ok(counter.includes("last.trusted && !last.failed"), "a failed read is never kept");
});

console.log(`\nreview-index selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(`failed: ${failed.join("; ")}`); process.exit(1); }
})();
