// The feed's pure part (feed.ts): what a line of the log becomes and who it names, bursts and folded runs,
// installed releases, the filters, and paging that neither repeats nor skips a row.
//   node --import tsx src/feed.selftest.ts      (from packages/tasks)

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  buildFeed, feedAsOf, feedLogRows, feedReleaseRows, feedRunRows, feedSessionRows, feedSources, feedTaskStatus, feedWindows, isFeedReceipt, noPaths, parseFeedQuery,
  type FeedAbout, type FeedDraft, type FeedQuery, type FeedRow,
} from "./feed.ts";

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
    ])]).rows.map(({ event, ref, change, ...row }) => row);
  // The hash of the same rows from the code before this change.
  assert.equal(createHash("sha1").update(JSON.stringify(rows)).digest("hex"), "d7123481fdc6dd41a4ee6f7da6cee995ea9d4ee9");
});

console.log(`[feed selftest] ${passed} passed`);
