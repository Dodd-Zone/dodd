// The feed's pure part (feed.ts): what a line of the log becomes and who it names, bursts and folded runs,
// installed releases, the filters, and paging that neither repeats nor skips a row.
//   node --import tsx src/feed.selftest.ts      (from packages/tasks)

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  buildFeed, feedAsOf, feedLogRows, feedReleaseRows, feedRunRows, feedSessionRows, feedSources, feedTaskStatus, feedWindows, isFeedReceipt, noPaths, parseFeedQuery, statusWord,
  type FeedAbout, type FeedDraft, type FeedQuery, type FeedRow,
} from "./feed.ts";
import { cutAtWord, plainWords, plainWordsOfCut } from "./excerpt.ts";

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`[feed selftest] OK   ${name}`); };

const NOW = new Date("2026-12-10T12:00:00.000Z");
const at = (day: number, time = "09:00:00") => `2026-12-${String(day).padStart(2, "0")}T${time}.000Z`;
type Line = { at: string; kind: string; ref?: string; title?: string; detail?: string; href?: string; actor?: string; via?: string };
const log = (lines: (Line | string)[]) => feedLogRows(lines.map((l) => (typeof l === "string" ? l : JSON.stringify({ title: l.kind, ...l }))).join("\n"));
const none = () => null;
const feed = (drafts: FeedDraft[], query: FeedQuery = {}, projectOf: (a: FeedAbout) => string | null = none) => buildFeed(drafts, [], query, projectOf, NOW);
const pick = (r: FeedRow) => [r.type, r.who, r.whoLabel, r.href];

check("each kind of line gets its type, who and address; a cut line and an unknown kind are left out", () => {
  const rows = feed(log([
    { at: at(1), kind: "task.created", ref: "T-0001", actor: "dashboard", via: "page" },
    { at: at(1, "09:01:00"), kind: "task.status", ref: "T-0001", actor: "dashboard" },
    { at: at(1, "09:02:00"), kind: "task.comment", ref: "T-0001", actor: "reviewer", via: "mcp" },
    { at: at(1, "09:03:00"), kind: "mission.status", ref: "2026-12-01-launch", actor: "claude" },
    { at: at(1, "09:04:00"), kind: "roadmap.step", ref: "plan#core", href: "/roadmaps/plan#stream-core", actor: "codex", via: "mcp" },
    { at: at(1, "09:05:00"), kind: "decision.answered", ref: "D-1", actor: "api" },
    { at: at(1, "09:06:00"), kind: "decision.asked", ref: "D-2", detail: "by job nightly", actor: "dashboard" },
    { at: at(1, "09:07:00"), kind: "review.approved", ref: "lesson:alpha", actor: "dashboard", via: "page" },
    { at: at(1, "09:08:00"), kind: "inbox.captured", ref: "inbox/note.md", actor: "remote-grok" },
    { at: at(1, "09:09:00"), kind: "session.started", ref: "abc", title: "Session abc started (codex) in repo", actor: "hook" },
    { at: at(1, "09:10:00"), kind: "job.enabled", ref: "nightly", actor: "cli" },
    { at: at(1, "09:11:00"), kind: "task.comment", ref: "T-0001", actor: "dodd", via: "mcp" },
    { at: at(1, "09:12:00"), kind: "jobs.paused", actor: "scheduler" },
    { at: at(1, "09:13:00"), kind: "moon.landed", actor: "dashboard", via: "page" },
    '{"at":"2026-12-01T09:14:00.000Z","kind":"task.created","ti',
  ])).rows.reverse();
  assert.deepEqual(rows.map(pick), [
    ["task", "me", null, "/tasks?task=T-0001"],
    ["task", null, null, "/tasks?task=T-0001"],
    ["task", "agent", "reviewer", "/tasks?task=T-0001"],
    ["mission", "agent", "Claude Code", "/missions/2026-12-01-launch"],
    ["roadmap", "agent", "Codex", "/roadmaps/plan#stream-core"],
    ["review", null, "API", "/review?tab=history&item=question%3AD-1"],
    ["review", "job", "nightly", "/review"],
    ["review", "me", null, "/review?tab=history&item=lesson%3Aalpha"],
    ["inbox", "agent", "Grok", "/inbox?note=inbox%2Fnote.md"],
    ["session", "agent", "Codex", "/sessions?session=codex:abc"],
    ["job", null, "Command line", "/system?job=nightly"],
    ["task", null, "Dodd", "/tasks?task=T-0001"],
    ["job", "job", "Scheduler", "/system"],
  ]);
});

check("a burst of edits to one task is one row, split by who, and its id stays as the burst grows", () => {
  const edit = (time: string, detail: string, via?: string) => ({ at: at(2, time), kind: "task.edited", ref: "T-0002", detail, actor: via ? "claude" : "dashboard", ...(via ? { via } : {}) });
  const first = log([edit("09:00:00", "title"), edit("09:05:00", "notes"), edit("09:14:00", "title")]);
  assert.deepEqual(first.map((r) => [r.at, r.detail]), [[at(2, "09:00:00"), "title, notes"]]);
  const grown = log([edit("09:00:00", "title"), edit("09:05:00", "notes"), edit("09:14:00", "title"), edit("09:14:30", "due"), edit("09:16:00", "tags")]);
  assert.deepEqual([grown[0]!.id, grown[0]!.at], [first[0]!.id, first[0]!.at]);
  assert.deepEqual(grown.map((r) => r.detail), ["title, notes, due", "tags"]);
  assert.equal(log([edit("09:00:00", "title"), edit("09:01:00", "notes", "mcp")]).length, 2);
});

check("a due date that moved has its dates, over a burst from the first to the last, and none where a line doesn't say them", () => {
  const edit = (time: string, detail: string, due?: unknown) => ({ at: at(2, time), kind: "task.edited", ref: "T-0002", detail, actor: "claude", ...(due === undefined ? {} : { due }) }) as Line;
  const change = (...lines: Line[]) => { const rows = log(lines); assert.equal(rows.length, 1); return rows[0]!.change; };
  const first = edit("09:00:00", "due, notes", { from: "2026-12-20", to: "2026-12-22" }), second = edit("09:02:00", "due", { from: "2026-12-22", to: "2026-12-24" });
  assert.deepEqual(change(first), { fields: ["due", "notes"], due: { from: "2026-12-20", to: "2026-12-22" } });
  assert.deepEqual(change(first, edit("09:01:00", "title"), second), { fields: ["due", "notes", "title"], due: { from: "2026-12-20", to: "2026-12-24" } });
  assert.deepEqual(change(edit("08:59:00", "title"), second), { fields: ["title", "due"], due: { from: "2026-12-22", to: "2026-12-24" } });
  assert.deepEqual(change(first, edit("09:03:00", "due", { from: "2026-12-22", to: null })), { fields: ["due", "notes"], due: { from: "2026-12-20", to: null } });
  assert.deepEqual([change(first, edit("09:03:00", "due")), change(edit("08:59:00", "due"), second)], [{ fields: ["due", "notes"] }, { fields: ["due"] }], "one of the two is a line of an older version");
  for (const odd of ["2026-12-24", null, {}, { from: null }, { from: null, to: "soon" }, { from: 1, to: "2026-12-24" }, { from: null, to: "2026-13-41" }, { from: "soon", to: "2026-12-24" }, { from: "", to: "2026-12-24" }, { from: "2026-12-20", to: "2026-02-30" }, { from: "2026-13-41", to: null }]) assert.deepEqual(change(edit("09:00:00", "due", odd)), { fields: ["due"] }, JSON.stringify(odd));
  assert.deepEqual(change(edit("09:00:00", "notes", { from: null, to: "2026-12-24" })), { fields: ["notes"] });
});

check("a search finds the words in which the page shows a row, too, over all rows and not only those of a page", () => {
  const lines = log([{ at: at(1), kind: "task.edited", ref: "T-0001", title: "T-0001 Work", detail: "due" }, { at: at(2), kind: "task.created", ref: "T-0002", title: "T-0002 Else" }]);
  const said = (row: Omit<FeedRow, "project">) => (row.change && "fields" in row.change ? "Changed: Due Date" : "created");
  const found = (q: string, says?: typeof said) => buildFeed(lines, [], { q, limit: 1 }, none, NOW, undefined, undefined, says).rows.map((r) => r.ref);
  assert.deepEqual([found("due date", said), found("due date"), found("created", said), found("work", said)], [["T-0001"], [], ["T-0002"], ["T-0001"]]);
});

check("a repeated rejection is one row; a repeated start of a session is the store's row", () => {
  const rows = [...feedSessionRows([{ sessionId: "s1", agent: "claude", at: at(3), label: "Plan the launch" }, { sessionId: "s2", agent: "claude", at: at(3, "10:00:00"), hidden: true }]), ...log([
    { at: at(3), kind: "review.rejected", ref: "candidate:c1", actor: "dashboard" },
    { at: at(3, "09:00:05"), kind: "review.rejected", ref: "candidate:c1", actor: "dashboard" },
    { at: at(3, "09:00:09"), kind: "session.started", ref: "s1", title: "Session s1 started (claude-code) in repo", actor: "hook" },
    { at: at(3, "10:00:09"), kind: "session.started", ref: "s2", title: "Session s2 started (claude-code) in repo", actor: "hook" },
    { at: at(3, "11:00:00"), kind: "session.started", ref: "s3", title: "Session s3 started (claude-code) in repo", actor: "hook" },
  ])];
  assert.deepEqual(feed(rows).rows.map((r) => r.title).sort(), ["Plan the launch", "Session s3 started (claude-code) in repo", "review.rejected"]);
});

check("clean runs of a job fold by the hour of the day, whatever window was read; other runs stand alone", () => {
  const run = (id: number, time: string, over: object = {}) => ({ id, job: "scan", name: "Scan", status: "success", trigger: "cron", at: at(4, time), ...over });
  const all = [run(1, "06:00:00"), run(2, "06:30:00"), run(3, "07:00:00", { status: "failed", error: "no network\nstack" }), run(4, "07:30:00", { trigger: "manual" }), run(5, "12:30:00")];
  const rows = feed(feedRunRows(all)).rows;
  assert.deepEqual(rows.map((r) => [r.title, r.who, r.whoLabel]), [["Scan ran", "job", "scan"], ["Scan ran", "job", "scan"], ["Scan failed", "job", "scan"], ["Scan ran 2 times", "job", "scan"]]);
  assert.equal(rows[2]!.detail, "no network");
  assert.equal(rows[3]!.href, "/system?job=scan&run=2");
  assert.equal(feedRunRows(all.slice(1)).find((r) => r.at === at(4, "06:30:00"))!.id, rows[3]!.id);
});

check("runs that failed with the same words are one row for a span; another error, and good runs in between, stay", () => {
  const run = (id: number, time: string, over: object = {}) => ({ id, job: "sync", name: "Sync", status: "failed", trigger: "cron", error: "exit 1\nstack " + id, at: at(4, time), ...over });
  const good = { status: "success", error: null };
  const said = (runs: ReturnType<typeof run>[]) => feed(feedRunRows(runs)).rows.map((r) => [r.title, r.detail, r.event, r.href]);
  const clock = (time: string) => new Date(at(4, time)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const minutes = Array.from({ length: 41 }, (_, i) => run(i + 1, `07:${String(i).padStart(2, "0")}:00`));
  assert.deepEqual(said(minutes), [["Sync failed 41 times", `since ${clock("07:00:00")}: exit 1`, "job.failed", "/system?job=sync"]]);
  // A good run on the way: its own row, and the failures say that they were not all.
  assert.deepEqual(said([run(1, "07:00:00"), run(2, "07:01:00", good), run(3, "07:02:00", good), run(4, "07:03:00")]), [
    ["Sync failed 2 of 4 times", `since ${clock("07:00:00")}: exit 1`, "job.failed", "/system?job=sync"],
    ["Sync ran 2 times", `since ${clock("07:01:00")}`, "job.ran", "/system?job=sync&run=3"],
  ]);
  // Good runs after the last failure are no part of it.
  assert.equal(said([run(1, "07:00:00"), run(2, "07:01:00"), run(3, "07:02:00", good)])[1]![0], "Sync failed 2 times");
  // Another error, another kind of ending, another job and another span are rows of their own.
  assert.deepEqual(said([run(1, "07:00:00"), run(2, "07:01:00", { error: "exit 2" }), run(3, "07:02:00", { status: "skipped", error: "exit 1" }), run(4, "07:03:00", { ...good, degraded: true, error: "exit 1" }), run(5, "07:04:00", { job: "scan", name: "Scan" }), run(6, "13:00:00")]).map(([title, detail]) => `${title}: ${detail}`), [
    "Sync failed: exit 1", "Scan failed: exit 1", "Sync ran degraded: exit 1", "Sync skipped: exit 1", "Sync failed: exit 2", "Sync failed: exit 1",
  ]);
  // The end of a long error is cut from what is shown, not from what tells two errors apart.
  const long = "x".repeat(320);
  assert.equal(said([run(1, "07:00:00", { error: `${long}a` }), run(2, "07:01:00", { error: `${long}b` })]).length, 2);
  // Nor is the folder of a path, which the row leaves out.
  assert.deepEqual(said([run(1, "07:00:00", { error: "ENOENT: open '/w/a/README.md'" }), run(2, "07:01:00", { error: "ENOENT: open '/w/b/README.md'" })]).map((r) => r[1]), ["ENOENT: open 'README.md'", "ENOENT: open 'README.md'"]);
  // A first line that is empty or only announces the next one says nothing yet.
  assert.deepEqual(said([
    run(1, "07:00:00", { error: "Command failed:\ndisk full\nstack 1" }), run(2, "07:01:00", { error: "Command failed:\n\n  login expired" }), run(3, "07:02:00", { error: "Command failed:\ndisk full\nstack 3" }),
    run(4, "07:03:00", { error: "\n---\nexit 1" }), run(5, "07:04:00", { error: "exit 1" }), run(6, "07:05:00", { error: "Command failed:" }), run(7, "07:06:00", { error: null }),
  ]).map((r) => r.slice(0, 2)), [
    ["Sync failed", null], ["Sync failed", "Command failed:"], ["Sync failed 2 times", `since ${clock("07:03:00")}: exit 1`],
    ["Sync failed 2 of 3 times", `since ${clock("07:00:00")}: Command failed: disk full`], ["Sync failed", "Command failed: login expired"],
  ]);
  // The row keeps its id while it grows, from the first failure on.
  assert.deepEqual(new Set([1, 2, 41].map((n) => feedRunRows(minutes.slice(0, n))[0]!.id)).size, 1);
});

check("a change and a folder are read from one line alone, and a very long text holds nothing up", () => {
  const change = (detail: string) => log([{ at: at(3), kind: "task.status", ref: "T-0001", detail }])[0]!.change;
  const where = (title: string) => log([{ at: at(3), kind: "session.started", ref: "s", title, actor: "hook" }])[0]!.where;
  assert.deepEqual(["a -> b", "a -> b -> c", " -> a -> b"].map(change), [{ from: "a", to: "b" }, { from: "a", to: "b -> c" }, { from: " -> a", to: "b" }]);
  assert.deepEqual(["a", "a -> ", " -> b", "a -> b\n", "a -> b\nc -> d", "a\nb -> c"].map(change), Array(6).fill(null));
  assert.deepEqual(["Session s started (codex) in a", "S started (x) in a started (y) in b", "S started (x) in a\nS started (y) in b", "S started (x) in a\r\n", "S ", ""].map(where), ["a", "a started (y) in b", "b", undefined, undefined, undefined]);
  // A read takes some tens of milliseconds, and ten times that where the machine is busy. With the patterns that end in
  // "$" and read the whole text it takes most of a minute or more: the limit is far from both.
  const quick = (what: string, read: () => void) => {
    let ms = Infinity; // the best of three tries: another program may hold up one of them
    for (let i = 0; i < 3 && ms >= 2000; i += 1) {
      const start = performance.now();
      read();
      ms = Math.min(ms, performance.now() - start);
    }
    assert.ok(ms < 2000, `${what}: ${Math.round(ms)} ms`);
  };
  quick("arrows", () => assert.equal(change(`a${" -> ".repeat(100_000)}b\n`), null));
  quick("started", () => assert.equal(where(`${" started (x) in ".repeat(100_000)}\n`), undefined));
});

check("sessions that nothing names are one row for a span; one with a title, a search and Type: Session show each", () => {
  const start = (id: string, time: string, where = "acme/atlas", harness = "claude-code") => ({ at: at(4, time), kind: "session.started", ref: id, title: `Session ${id} started (${harness}) in ${where}`, actor: "hook" });
  const clock = (time: string) => new Date(at(4, time)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const lines = Array.from({ length: 12 }, (_, i) => start(`s${i}`, `07:${String(i * 4).padStart(2, "0")}:00`));
  const store = feedSessionRows([
    { sessionId: "s3", agent: "claude", at: at(4, "07:12:00"), label: "Plan the launch" },
    { sessionId: "s4", agent: "claude", at: at(4, "07:16:00"), label: "Short", unlisted: true },
    { sessionId: "s5", agent: "claude", at: at(4, "07:20:00"), label: "(empty session)", unlisted: true },
    { sessionId: "other", agent: "claude", at: at(4, "07:21:00"), label: "Not in the log", unlisted: true },
  ]);
  const drafts = [...store, ...log(lines)];
  const rows = feed(drafts).rows;
  assert.deepEqual(rows.map((r) => [r.title, r.detail, r.who, r.whoLabel, r.ref, r.href]), [
    ["10 sessions started in acme/atlas", `since ${clock("07:00:00")}`, "agent", "Claude Code", null, null],
    ["Short", null, "agent", "Claude Code", "s4", "/sessions?session=claude:s4"],
    ["Plan the launch", null, "agent", "Claude Code", "s3", "/sessions?session=claude:s3"],
  ]);
  assert.equal(rows[0]!.at, at(4, "07:44:00"));
  assert.deepEqual([feed(drafts, { type: ["session"] }).rows.length, feed(drafts, { type: ["session", "job"] }).rows.length, feed(drafts, { q: "acme" }).rows.length], [12, 12, 10]);
  assert.equal(feed(drafts, { who: ["agent"] }).rows.length, 3);
  // One alone is itself; another repository or agent leaves the words that no longer hold for all.
  assert.deepEqual(feed(log([start("s1", "07:00:00"), start("s2", "13:00:00")])).rows.map((r) => r.ref), ["s2", "s1"]);
  assert.deepEqual(feed(log([start("s1", "07:00:00"), start("s2", "07:01:00", "acme/nova", "codex")])).rows.map((r) => [r.title, r.whoLabel]), [["2 sessions started", null]]);
  // With a project chosen only its own are counted, and the row has the project that all of them have.
  const inProject = (a: FeedAbout) => (["s0", "s1", "s2"].includes(a.ref) ? "AA" : null);
  assert.deepEqual(feed(log(lines), { project: ["AA"] }, inProject).rows.map((r) => [r.title, r.project]), [["3 sessions started in acme/atlas", "AA"]]);
  assert.deepEqual(feed(log(lines), {}, inProject).rows.map((r) => r.project), [null]);
  // Two projects in one span: every session is counted once, also when no project is that of all.
  const inTwo = (a: FeedAbout) => (["s0", "s1", "s2"].includes(a.ref) ? "AA" : ["s4", "s5"].includes(a.ref) ? "BB" : null);
  for (const more of [{}, { who: ["agent"] }, { since: "30d" }, { who: ["agent"], since: "30d" }] as FeedQuery[]) {
    assert.deepEqual(feed(log(lines), { project: ["AA", "BB"], ...more }, inTwo).rows.map((r) => [r.title, r.project]), [["5 sessions started in acme/atlas", null]], JSON.stringify(more));
    assert.deepEqual(feed(log(lines), { project: ["AA", "none"], ...more }, inTwo).rows.map((r) => r.title), ["10 sessions started in acme/atlas"]);
    assert.deepEqual(feed(log(lines), { project: ["CC"], ...more }, inTwo).rows, []);
  }
  assert.equal(feed(log(lines), { project: ["AA", "BB"], type: ["session"] }, inTwo).rows.length, 5);
  // What a harness wrote is no title.
  for (const label of ["Caveat: The messages below were generated by the user while running local commands.", "[Request interrupted by user]", "[Request interrupted by user for tool use]", "<command-name>"])
    assert.equal(feedSessionRows([{ sessionId: "s1", agent: "claude", at: at(4), label }])[0]!.untitled, true, label);
  // One that the agents' list leaves out has no row, also when its file lies in two folders; one that it shows has.
  const twice = (...unlisted: boolean[]) => feed(feedSessionRows(unlisted.map((u, i) => ({ sessionId: "s1", agent: "claude", at: at(4, `07:0${i}:00`), label: "Short", ...(u ? { unlisted: true } : {}) })))).rows.length;
  assert.deepEqual([twice(true), twice(true, true), twice(true, false), twice(false, true)], [0, 0, 1, 1]);
  // What a record is called now comes from the caller, and a session that gets a title so is its own row.
  const named = buildFeed(log(lines), [], {}, none, NOW, undefined, (d) => (d.ref === "s7" ? { ...d, title: "Named by its log", untitled: false } : d));
  assert.deepEqual(named.rows.map((r) => r.title), ["11 sessions started in acme/atlas", "Named by its log"]);
});

check("pages of single sessions, runs and rows for several give each row once, also while more come", () => {
  const start = (i: number, minute: number) => ({ at: at(8, `07:${String(minute).padStart(2, "0")}:00`), kind: "session.started", ref: `s${i}`, title: `Session s${i} started (claude-code) in acme/atlas`, actor: "hook" });
  const run = (id: number, status: string, minute: number) => ({ id, job: "sync", name: "Sync", status, trigger: "cron", error: status === "failed" ? "exit 1" : null, at: at(8, `07:${String(minute).padStart(2, "0")}:30`) });
  const lines: Line[] = [...[1, 2, 3].map((i) => start(i, i * 10)), ...[5, 15, 25, 35].map((m) => ({ at: at(8, `07:${String(m).padStart(2, "0")}:00`), kind: "inbox.captured", ref: `inbox/${m}.md`, title: `Note ${m}`, actor: "claude" }))];
  const runs = [run(1, "failed", 1), run(2, "success", 2), run(3, "failed", 31), run(4, "success", 32)];
  const page = (before: string | null, now: Date) => {
    const query = { limit: 1, before };
    return buildFeed([...log(lines), ...feedRunRows(runs, feedAsOf(query, now))], [], query, none, now);
  };
  const seen: string[] = [];
  let got = page(null, new Date(at(8, "07:40:00")));
  lines.push(start(9, 45));
  runs.push(run(5, "failed", 46));
  for (seen.push(got.rows[0]!.title); got.next; seen.push(got.rows[0]!.title)) got = page(got.next, new Date(at(8, "08:00:00")));
  assert.deepEqual(seen, ["Note 35", "Sync ran 2 times", "Sync failed 2 of 3 times", "3 sessions started in acme/atlas", "Note 25", "Note 15", "Note 5"]);
  // At the edge of what was read a row still counts all of its span.
  const edge = buildFeed(log(lines), [], {}, none, new Date(at(8, "08:00:00")), at(8, "07:25:00"));
  assert.deepEqual(edge.rows.map((r) => r.title), ["4 sessions started in acme/atlas", "Note 35", "Note 25"]);
});

check("a search finds a task by its number, too, and a name from a file is cut as the log's titles are", () => {
  const lines = log([
    { at: at(1), kind: "task.created", ref: "T-0001", title: "T-0001 Work" },
    { at: at(2), kind: "inbox.triaged", ref: "inbox/a.md", title: "A thought", detail: "became T-0001" },
    { at: at(3), kind: "mission.status", ref: "2026-12-01-launch", title: "2026-12-01-launch", detail: "draft -> active" },
    { at: at(4), kind: "task.created", ref: "T-0002", title: "T-0002 Else" },
  ]);
  const now = (d: FeedDraft): FeedDraft => (d.ref === "T-0001" ? { ...d, title: "AA-1 Work" } : d.event === "inbox.triaged" ? { ...d, detail: "became AA-1 Work" } : d.type === "mission" ? { ...d, title: "Launch ".repeat(80) } : d);
  const found = (q: string) => buildFeed(lines, [], { q }, none, NOW, undefined, now).rows.map((r) => r.event);
  assert.deepEqual([found("T-0001"), found("aa-1"), found("t-0002"), found("12-01-launch")], [["inbox.triaged", "task.created"], ["inbox.triaged", "task.created"], ["task.created"], ["mission.status"]]);
  for (const query of [{}, { q: "launch" }]) {
    const title = buildFeed(lines, [], query, none, NOW, undefined, now).rows.find((r) => r.type === "mission")!.title;
    assert.ok(title.length <= 300 && title.endsWith("Launch…"), title);
  }
});

check("a long word is cut inside, a picture is named, and a long text is read only at its beginning", () => {
  const url = `https://example.com/${"a".repeat(200)}`;
  assert.equal(cutAtWord(`See ${url}`, 40), `See ${url.slice(0, 35)}…`);
  assert.equal(cutAtWord("あ".repeat(50), 20), `${"あ".repeat(19)}…`);
  assert.equal(cutAtWord("one two three four", 15), "one two three…");
  assert.equal(cutAtWord(`${"a".repeat(18)}😀😀`, 20), `${"a".repeat(18)}…`);
  assert.equal(plainWordsOfCut(`See ${url}`), `See ${url}…`);
  assert.deepEqual(["![](a.png)", "![The new page](a.png)", "Look: ![the page](a.png)", "[![](a.png)](/x)", ""].map(plainWords), ["a picture", "The new page", "Look: the page", "a picture", ""]);
  // Marks around code, before a sign and over a line break go; stars that are no marks stay.
  for (const [text, words] of [
    ["**The `retry` job (since December 23).** Reviews: two", "The retry job (since December 23). Reviews: two"],
    ["**`npm test`** passed", "npm test passed"],
    ["**#12** and **✅ Done** and **Done**✅", "#12 and ✅ Done and Done✅"],
    ["**One\nsentence** here", "One sentence here"],
    ["**One\r\nsentence** here", "One sentence here"],
    ["*-old.ts and src/* go", "*-old.ts and src/* go"],
    ["**One\n\nTwo** here", "**One Two** here"],
    ["2 * 3 * 4, *.ts,*.js, src/**/*.ts, **/*.md and **/*.mjs, __init__", "2 * 3 * 4, *.ts,*.js, src/**/*.ts, **/*.md and **/*.mjs, __init__"],
    ["**.env** is missing, **/api/items** answers 404", ".env is missing, /api/items answers 404"],
    ["**Fix**/**Improve** it, **A**→**B**, a —**Done**— b, state:**Done**", "Fix/Improve it, A→B, a —Done— b, state:Done"],
    ["***all* of** it, *b **a***, **a *b***, ***c***", "all of it, b a, a b, c"],
    ["x**2 + y**2, **/a.ts,**/b.ts, **/a/** and b/**, *_test.go,*_spec.rb, lib/*_a.ts, app/*_b.ts", "x**2 + y**2, **/a.ts,**/b.ts, **/a/** and b/**, *_test.go,*_spec.rb, lib/*_a.ts, app/*_b.ts"],
    ["`a` - b, `**not bold**` and `x`**y**", "a - b, **not bold** and xy"],
    ["[the `plan`](/x) of ![`it`](y.png)", "the plan of it"],
  ] as const) assert.equal(plainWords(text), words);
  assert.deepEqual(["![](data:image/png", "![The new pa"].map(plainWordsOfCut), ["a picture…", "The new…"]);
  const long = plainWords(`**Done** ${"word ".repeat(5000)}`);
  assert.ok(long.startsWith("Done word") && long.length <= 2000 && long.endsWith("word…"), long.slice(-20));
});

check("a comment is plain words, cut at a word with a sign; a status is written as people read it", () => {
  const said = (detail: string) => log([{ at: at(1), kind: "task.comment", ref: "T-1", detail, actor: "codex" }])[0]!.detail;
  assert.equal(said("codex: **Done:** the `retry` guard in [the plan](/x) is *on*, see `src/**/*.ts`"), "codex: Done: the retry guard in the plan is on, see src/**/*.ts");
  // As older versions wrote it: 140 characters, and nothing to say that there were more.
  const words = "The **retry** guard " + "keeps every payout once ".repeat(8);
  assert.equal(said(`codex: ${words.slice(0, 140)}`), "codex: The retry guard keeps every payout once keeps every payout once keeps every payout once keeps every payout once keeps every payout once…");
  assert.ok(said(`dodd: answer to Q-1 (revision 2): ${words.slice(0, 120)}`)!.endsWith("payout once keeps every payout once…"));
  assert.equal(said("me: Short one"), "me: Short one");
  const cut = said(`me: ${"word ".repeat(100)}`)!;
  assert.ok(cut.length <= 300 && cut.endsWith("word…"), cut);
  const own = [{ id: "on-hold", label: "Paused" }];
  assert.deepEqual([statusWord("on-hold"), statusWord("doing"), statusWord("on-hold", own), statusWord("")], ["On hold", "Doing", "Paused", ""]);
});

check("an update that left two receipts is one release; a failed one and a nested upgrade are none", () => {
  const repos = (core: string, pack: string) => [{ name: "core", version: core }, { name: "dodd-pack-x", version: pack }];
  const rows = feed(feedReleaseRows([
    { source: "updater", state: "installing", attempt: "a1", startedAt: at(5), at: at(5, "09:01:00"), what: ["core 0.1.0 -> 0.2.0"] },
    { source: "updater", state: "updated", attempt: "a1", startedAt: at(5), at: at(5, "09:05:00"), what: ["core 0.1.0 -> 0.2.0", "dodd-pack-x 1.0.0 -> 1.1.0"] },
    { source: "cli", state: "updated", parentAttempt: "a1", at: at(5, "09:03:00"), before: repos("0.1.0", "1.0.0"), after: repos("0.2.0", "1.1.0") },
    { source: "cli", state: "updated", parentAttempt: null, at: at(5, "09:04:00"), before: repos("0.1.0", "1.0.0"), after: repos("0.2.0", "1.1.0") },
    { source: "cli", state: "updated", parentAttempt: null, at: at(6), before: repos("0.2.0", "1.1.0"), after: repos("0.2.0", "1.2.0") },
    { source: "cli", state: "failed", parentAttempt: null, at: at(7), before: repos("0.2.0", "1.2.0"), after: repos("0.3.0", "1.2.0") },
    { source: "cli", state: "up-to-date", parentAttempt: null, at: at(7), before: repos("0.2.0", "1.2.0"), after: repos("0.2.0", "1.2.0") },
  ])).rows;
  assert.deepEqual(rows.map((r) => [r.title, r.detail, r.who]), [
    ["Installed dodd-pack-x 1.2.0", "dodd-pack-x 1.1.0 -> 1.2.0", null],
    ["Installed core 0.2.0", "core 0.1.0 -> 0.2.0, dodd-pack-x 1.0.0 -> 1.1.0", null],
  ]);
});

check("pages neither repeat nor skip a row, with equal times, across a month end and with new rows in between", () => {
  const line = (month: string, i: number) => ({ at: `${month}T23:59:0${i % 3}.000Z`, kind: "inbox.captured", ref: `inbox/${month}-${i}.md`, title: `Note ${month} ${i}`, actor: "claude" });
  const october = log([0, 1, 2, 3, 4, 5].map((i) => line("2026-11-30", i))), december = log([0, 1, 2, 3, 4, 5].map((i) => line("2026-12-01", i)));
  const seen: string[] = [];
  let before: string | null = null, drafts = [...december, ...october];
  for (let page = 0; page < 20; page++) {
    const got: ReturnType<typeof feed> = feed(drafts, { limit: 5, before });
    seen.push(...got.rows.map((r) => r.title));
    drafts = [...log([{ at: at(9, `10:00:0${page}`), kind: "inbox.captured", ref: `inbox/new-${page}.md`, title: "New", actor: "claude" }]), ...drafts];
    if (!(before = got.next)) break;
  }
  assert.equal(seen.length, 12);
  assert.equal(new Set(seen).size, 12);
});

check("a row below the first page stays there when its burst or its run of runs grows", () => {
  const edit = (time: string) => ({ at: at(8, time), kind: "task.edited", ref: "T-7", title: "Grows", detail: "notes", actor: "claude" });
  const note = { at: at(8, "09:05:00"), kind: "inbox.captured", ref: "inbox/between.md", title: "Between", actor: "claude" };
  const run = (id: number, time: string) => ({ id, job: "scan", name: "Scan", status: "success", trigger: "cron", at: at(8, time) });
  const pages = (lines: Line[], runs: ReturnType<typeof run>[], before: string | null, now: Date) => {
    const query = { limit: 1, before };
    return buildFeed([...log(lines), ...feedRunRows(runs, feedAsOf(query, now))], [], query, none, now);
  };
  const then = new Date(at(8, "09:10:00")), later = new Date(at(8, "09:20:00"));
  const lines = [edit("09:00:00"), note], runs = [run(1, "06:30:00"), run(2, "07:00:00")];
  const seen: string[] = [];
  let page = pages(lines, runs, null, then);
  const grown = [...lines, edit("09:12:00")], more = [...runs, run(3, "09:15:00")];
  for (seen.push(...page.rows.map((r) => r.title)); page.next; seen.push(...page.rows.map((r) => r.title))) page = pages(grown, more, page.next, later);
  assert.deepEqual(seen, ["Between", "Grows", "Scan ran 2 times"]);
});

check("of a repeated decision the newest line counts, so that no page shows it again", () => {
  const rejected = (when: string) => ({ at: when, kind: "review.rejected", ref: "candidate:c1", actor: "dashboard" });
  const drafts = [...log([rejected("2026-10-01T09:00:00.000Z")]), ...log([rejected(at(9))])];
  assert.deepEqual(feed(drafts).rows.map((r) => r.at), [at(9)]);
});

check("a line or a receipt with a field of the wrong type drops alone", () => {
  const rows = log([{ at: at(1), kind: "roadmap.step", ref: 7 as never, actor: "claude" }, { at: at(1), kind: "task.created", ref: "T-1", actor: "claude" }]);
  assert.deepEqual(rows.map((r) => r.title), ["task.created"]);
  for (const bad of [null, [], { after: {} }, { before: [null] }, { what: "core" }]) assert.equal(isFeedReceipt(bad), false, JSON.stringify(bad));
  assert.ok(isFeedReceipt({ source: "cli", state: "failed" }));
});

check("the filters together, and since", () => {
  const rows = log([
    { at: at(1), kind: "task.created", ref: "T-1", title: "Port the parser", actor: "claude" },
    { at: at(9), kind: "task.created", ref: "T-1", title: "Port the writer", actor: "claude" },
    { at: at(9), kind: "task.created", ref: "T-2", title: "Port the other", actor: "claude" },
    { at: at(9), kind: "task.created", ref: "T-1", title: "Port by me", actor: "dashboard", via: "page" },
    { at: at(9), kind: "inbox.captured", ref: "inbox/port.md", title: "Port", actor: "claude" },
  ]);
  const projects = (a: FeedAbout) => (a.ref === "T-1" ? "AA" : null);
  assert.deepEqual(feed(rows, { type: ["task"], who: ["agent"], project: ["AA"], q: "PORT", since: "7d" }, projects).rows.map((r) => r.title), ["Port the writer"]);
  assert.deepEqual(feed(rows, { project: ["none"] }, projects).rows.map((r) => r.title).sort(), ["Port", "Port the other"]);
});

check("only the stores a query can use are read, and the windows reach back to its start", () => {
  assert.deepEqual(feedSources({ who: ["me"] }), { log: true, runs: false, sessions: false, releases: false });
  assert.deepEqual(feedSources({ type: ["release"] }), { log: false, runs: false, sessions: false, releases: true });
  assert.deepEqual(feedWindows({ since: "24h" }, NOW), ["2026-12-09T12:00:00.000Z"]);
  assert.deepEqual(feedWindows({}, NOW).map((d) => d.slice(0, 10)), ["2026-11-09", "2026-09-08", "2025-12-09", "1970-01-01"]);
});

check("the route's query is refused when it asks for what the feed doesn't have", () => {
  const parsed = (q: string) => parseFeedQuery(new URLSearchParams(q));
  assert.ok("query" in parsed("type=task,review&project=AA&who=me&since=7d&q=x&limit=100"));
  for (const bad of ["type=note", "who=you", "since=1h", "limit=101", "limit=0", "before=nonsense"]) assert.ok("error" in parsed(bad), bad);
});

check("a row says what happened, to which record and what changed", () => {
  const line = (time: string, kind: string, ref: string | undefined, detail?: string) => ({ at: at(1, time), kind, ...(ref === undefined ? {} : { ref }), ...(detail ? { detail } : {}), actor: "claude" });
  const rows = feed([...log([
    line("09:00:00", "task.comment", "T-1", "me: -> done"),
    line("09:01:00", "task.status", "T-1", "doing -> done"),
    line("09:02:00", "task.edited", "T-2", "title"),
    line("09:03:00", "task.edited", "T-2", "notes, title"),
    line("09:04:00", "inbox.edited", "inbox/a.md", "status, renamed from b"),
    line("09:05:00", "mission.status", "2026-12-01-launch", "none -> active"),
    line("09:06:00", "roadmap.step", "plan#core", "todo -> in-progress"),
    line("09:07:00", "jobs.paused", undefined),
  ]), ...feedReleaseRows([{ source: "updater", state: "updated", attempt: "a1", at: at(1, "09:08:00"), what: ["core 0.1.0 -> 0.2.0"] }]),
  ...feedSessionRows([{ sessionId: "s1", agent: "claude", at: at(1, "09:09:00") }])]).rows.reverse();
  assert.deepEqual(rows.map((r) => [r.event, r.ref, r.change]), [
    ["task.comment", "T-1", null],
    ["task.status", "T-1", { from: "doing", to: "done" }],
    ["task.edited", "T-2", { fields: ["title", "notes"] }],
    ["inbox.edited", "inbox/a.md", null],
    ["mission.status", "2026-12-01-launch", { from: "none", to: "active" }],
    ["roadmap.step", "plan#core", { from: "todo", to: "in-progress" }],
    ["jobs.paused", null, null],
    ["release.installed", "a1", null],
    ["session.started", "s1", null],
  ]);
});

check("a change of status that closes a task or opens it again says so; between two open ones it doesn't", () => {
  const today = (status: string) => ({ todo: "open", doing: "active", done: "closed", dropped: "closed" })[status];
  const event = (detail: string, more: object = {}, kind = "task.status") => feedTaskStatus(log([{ at: at(1), kind, ref: "T-1", detail, ...more }])[0]!, today).event;
  assert.deepEqual(["doing -> done", "done -> todo", "todo -> doing", "done -> dropped"].map((d) => event(d)), ["task.closed", "task.reopened", "task.status", "task.status"]);
  assert.equal(event("doing -> done", {}, "mission.status"), "mission.status");
  // A status that left the settings says nothing; what the line stored counts, not today's settings.
  assert.deepEqual(["done -> shipped", "shipped -> todo"].map((d) => event(d)), ["task.status", "task.status"]);
  assert.equal(event("doing -> done", { categories: { from: "open", to: "waiting" } }), "task.status");
  assert.equal(event("todo -> shipped", { categories: { from: "open", to: "closed" } }), "task.closed");
  assert.equal(event("done -> todo", { categories: { to: "open" } }), "task.status");
});

check("a question and an answer of several lines, or a very long one, keep no marks", () => {
  const said = (title: string, detail: string) => feed(log([{ at: at(1), kind: "decision.answered", ref: "D-1", title, detail, outcome: "answered" } as Line])).rows.map((r) => [r.title, r.detail])[0]!;
  assert.deepEqual(said("## Which plan?\n\n**A** or `**B**`", "Take plan A.\n\n## Why\n\n- it is *cheaper*"), ["Which plan? A or **B**", "Take plan A. Why it is cheaper"]);
  assert.match(said("Which?", `**${"long words ".repeat(40)}end**`)[1]!, /^long words .*…$/);
});

check("an older line claims no more than it can know", () => {
  const rows = (lines: (Omit<Line, "at"> & { outcome?: string; fields?: string[] })[]) => feed(log(lines.map((l, i) => ({ at: at(1, `09:0${i}:00`), actor: "claude", ...l })))).rows.reverse();
  assert.deepEqual(rows([
    { kind: "job.enabled", ref: "a", title: "Scan switched off" },
    { kind: "job.enabled", ref: "a", title: "Switched off lights switched on" },
    { kind: "decision.answered", ref: "D-1", detail: "Yes" },
    { kind: "decision.answered", ref: "D-1", detail: "Yes", outcome: "answered" },
  ]).map((r) => r.event), ["job.disabled", "job.enabled", "decision.closed", "decision.answered"]);
  assert.deepEqual(rows([
    { kind: "inbox.edited", ref: "inbox/a.md", detail: "title, content, mood" },
    { kind: "inbox.edited", ref: "inbox/a.md", detail: "content, renamed from a, b" },
    { kind: "inbox.edited", ref: "inbox/a.md", detail: "renamed from c", fields: ["property:renamed", "name"] },
  ]).map((r) => r.change), [{ fields: ["title", "text", "property:mood"] }, null, { fields: ["property:renamed", "name"] }]);
});

check("each run says how it ended; an error keeps only the last name of a path", () => {
  const run = (id: number, status: string, over: object = {}) => ({ id, job: "scan", name: "Scan", status, trigger: "manual", at: at(2, `09:0${id}:00`), ...over });
  const rows = feed(feedRunRows([run(1, "success"), run(2, "success", { degraded: true }), run(3, "skipped", { error: "paused" }), run(4, "failed", { error: "no file\nstack" })])).rows.reverse();
  assert.deepEqual(rows.map((r) => [r.event, r.ref, r.change]), ["job.ran", "job.degraded", "job.skipped", "job.failed"].map((e) => [e, "scan", null]));
  assert.equal(noPaths("ENOENT: no such file or directory, open 'C:\\Users\\name\\my files\\a.json'"), "ENOENT: no such file or directory, open 'a.json'");
  assert.equal(noPaths("open '/home/user/ws/b.json' failed"), "open 'b.json' failed");
  assert.equal(noPaths("cannot read \\\\server\\share\\dir\\c.txt"), "cannot read c.txt");
  assert.equal(noPaths("imported from file:///home/user/d.mjs"), "imported from d.mjs");
  assert.equal(noPaths("imported from file:///C:/Users/name/d.mjs"), "imported from d.mjs");
  assert.equal(noPaths("ENOENT: open 'D:\\work\\O'Brien\\e.txt'"), "ENOENT: open 'e.txt'");
  assert.equal(noPaths("HOME=/home/user/f: GET https://example.com/a/b gave 500"), "HOME=b gave 500");
  assert.equal(noPaths("GET https://example.com/a/b gave 500"), "GET https://example.com/a/b gave 500");
});

check("but for the three fields, the rows are what they were before they had them", () => {
  const rows = feed([...feedSessionRows([{ sessionId: "s1", agent: "codex", at: at(3), label: "Plan" }]),
    ...feedRunRows([{ id: 1, job: "scan", name: "Scan", status: "failed", trigger: "cron", error: "no network\nstack", at: at(3, "10:00:00") }]),
    ...feedReleaseRows([{ source: "cli", state: "updated", at: at(3, "11:00:00"), before: [{ name: "core", version: "0.1.0" }], after: [{ name: "core", version: "0.2.0" }] }]),
    ...log([
      { at: at(3, "12:00:00"), kind: "task.created", ref: "T-1", title: "T-1 Port the parser", actor: "dashboard", via: "page" },
      { at: at(3, "12:01:00"), kind: "task.edited", ref: "T-1", title: "T-1 Port the parser", detail: "title", actor: "claude" },
      { at: at(3, "12:02:00"), kind: "task.edited", ref: "T-1", title: "T-1 Port the writer", detail: "notes, title", actor: "claude" },
      { at: at(3, "12:03:00"), kind: "review.rejected", ref: "candidate:c1", title: "Guess", detail: "rejected", actor: "dashboard" },
      { at: at(3, "12:04:00"), kind: "decision.asked", ref: "D-1", title: "Keep it?", detail: "by job nightly", actor: "dashboard" },
    ])]).rows.map(({ event, ref, change, ...row }) => (row.type === "job" ? { ...row, id: "run:scan:1" } : row));
  // The hash of the same rows from the code before this change. A failed run's id was the run's own then; now it is its span's.
  assert.equal(createHash("sha1").update(JSON.stringify(rows)).digest("hex"), "d7123481fdc6dd41a4ee6f7da6cee995ea9d4ee9");
});

console.log(`[feed selftest] ${passed} passed`);
