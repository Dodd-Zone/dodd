// Self-test: the one counter (counts.ts). The same input gives the same numbers, the list and the project rows
// add up to the totals, an unreadable source is named and never counted as 0, and history follows the stored
// times in the owner's zone across a month end and a clock change.
//   node --import tsx src/counts.selftest.ts   (from packages/tasks)
import assert from "node:assert/strict";
import { buildCounts, COUNT_DAYS, type CountJob, type CountRun, type CountsInput, type CountTask, type CountWaiting } from "./counts.ts";
import { addDays } from "./derive.ts";
import { countScope } from "./selectors.ts";

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => { n += 1; assert.deepEqual(a, b, m); };
const ok = (c: unknown, m: string) => { n += 1; assert.ok(c, m); };

// Berlin moves its clocks on 28 March 2027 (02:00 -> 03:00); the 14 days up to 2 April cross that and a month end.
const zone = "Europe/Berlin";
const now = new Date("2027-04-02T10:00:00Z");
const today = "2027-04-02";
const day = (i: number) => addDays(today, i - COUNT_DAYS + 1);
const index = (d: string) => Array.from({ length: COUNT_DAYS }, (_, i) => day(i)).indexOf(d);

const task = (over: Partial<CountTask>): CountTask => ({ status: "todo", owner: "me", body: "", created: "2027-01-05T09:00:00.000Z", updated: "2027-01-05T09:00:00.000Z", ...over });
const tasks: CountTask[] = [
  task({ project: "WEB", due: "2027-03-20" }),
  task({ project: "WEB", due: today, owner: "ai" }),
  task({ project: "OPS", due: today }),
  task({ project: "OPS", due: "2027-04-03" }),
  task({ due: "2027-03-31" }),
  // Done at 23:30 Berlin time on 31 March, which is 21:30 UTC: still the 31st there.
  task({ project: "WEB", status: "done", due: "2027-03-31", done_at: "2027-03-31T21:30:00.000Z" }),
  // Done without done_at: `updated` says when (00:30 on 1 April in Berlin, the 31st in UTC).
  task({ project: "OPS", status: "done", updated: "2027-03-31T22:30:00.000Z" }),
  task({ project: "OPS", status: "dropped", due: "2027-03-27", done_at: "2027-03-30T08:00:00.000Z" }),
  // Created at 23:30 UTC on 27 March: 28 March in Berlin, the day of the clock change.
  task({ project: "WEB", created: "2027-03-27T23:30:00.000Z", updated: "2027-03-27T23:30:00.000Z" }),
];
const waiting: CountWaiting[] = [
  { kind: "question", project: "WEB", opened: "2027-04-01T08:00:00.000Z" },
  { kind: "question", project: null, opened: "2027-03-25T08:00:00.000Z" },
  { kind: "lesson", project: "OPS", opened: null },
  { kind: "question", project: "WEB", opened: "2027-03-22T08:00:00.000Z", closed: "2027-04-01T09:00:00.000Z", decided: true },
  { kind: "question", project: "WEB", opened: "2027-03-22T08:00:00.000Z", closed: "2027-03-23T09:00:00.000Z" }, // withdrawn
  { kind: "activation", project: "WEB", opened: "2027-03-22T08:00:00.000Z", closed: "2027-03-23T09:00:00.000Z", decided: true },
];
const run = (id: number, status: CountRun["status"], startedAt: string, endedAt: string | null = startedAt, lockBusy = false): CountRun => ({ id, status, startedAt, endedAt, lockBusy });
const jobs: CountJob[] = [
  { job: "digest", label: "Digest", enabled: true, runs: [run(1, "success", "2027-03-27T06:00:00Z"), run(2, "failed", "2027-03-30T06:00:00Z"), run(3, "success", "2027-04-01T06:00:00Z"), run(7, "failed", "2027-04-02T06:00:00Z", "2027-04-02T06:05:00Z"), run(8, "failed", "2027-04-02T07:00:00Z", undefined, true)] },
  // Started before midnight, failed after it: failing from the 1st on.
  { job: "backup", label: "Backup", enabled: true, runs: [run(4, "failed", "2027-03-31T21:50:00Z", "2027-03-31T22:10:00Z")] },
  { job: "off", label: "Off", enabled: false, runs: [run(5, "failed", "2027-04-01T06:00:00Z")] },
];
const input: CountsInput = { now, zone, tasks: { items: tasks }, waiting: { items: waiting }, jobs: { items: jobs }, projects: ["IDLE", "WEB", "OPS"] };
const c = buildCounts(input);
const row = (key: string) => c.projects.find((p) => p.key === key)!;

// One input, one answer: whatever order the stores list their records in.
eq(buildCounts({ ...input, tasks: { items: [...tasks].reverse() }, waiting: { items: [...waiting].reverse() }, jobs: { items: [...jobs].reverse() } }), c, "the order of the input changes nothing");

// The badge, the list and the project rows agree.
const list = waiting.filter((w) => !w.closed);
eq(c.total.waiting.now, list.length, "the badge is the length of the list");
eq(c.projects.reduce((s, p) => s + p.waiting.now!, 0) + list.filter((w) => !w.project).length, c.total.waiting.now, "project waiting adds up");
for (const k of ["open", "overdue", "dueToday"] as const) {
  for (let i = 0; i < COUNT_DAYS; i++) {
    const unfiled = buildCounts({ ...input, tasks: { items: tasks.filter((t) => !t.project) } }).total[k].days[i]!;
    eq(c.projects.reduce((s, p) => s + p[k].days[i]!, 0) + unfiled, c.total[k].days[i], `project ${k} adds up on day ${i}`);
  }
}
eq(c.detail.waitingByKind, [{ kind: "question", count: 2 }, { kind: "lesson", count: 1 }], "kinds, largest first, only those with something");
eq(c.detail.waitingByKind.reduce((s, k) => s + k.count, 0), c.total.waiting.now, "the kinds add up to waiting");

// Now is what /tasks lists for the same filter.
eq([c.total.open.now, c.total.overdue.now, c.total.dueToday.now], [countScope(tasks, "open", today), countScope(tasks, "overdue", today), countScope(tasks, "due-today", today)], "the Tasks scopes");
eq(c.detail.oldestOverdue, "2027-03-20", "the oldest overdue date");
eq(c.detail.dueToday, { agent: 1, tomorrow: 1 }, "of today's one is an agent's, one is due tomorrow");
for (const s of Object.values(c.total)) eq([s.days.length, s.days[13], s.days[12], s.partial], [COUNT_DAYS, s.now, s.yesterday, false], "14 days, today last, yesterday before it");

// History, in Berlin days.
const open = (d: string) => c.total.open.days[index(d)];
eq(open("2027-03-27"), 8, "before the task of the 28th; the dropped and both done ones still open");
eq(open("2027-03-28"), 9, "made on the day of the clock change");
eq(open("2027-03-30"), 8, "the dropped one left on the 30th");
eq(open("2027-03-31"), 7, "done at 23:30 Berlin time: not open at the end of the 31st");
eq(open("2027-04-01"), 6, "without done_at, `updated` says it left on the 1st");
eq(c.total.overdue.days[index("2027-03-20")], 0, "not overdue on its due day");
eq(c.total.overdue.days[index("2027-03-21")], 1, "overdue the day after");
eq([c.total.overdue.days[index("2027-03-29")], c.total.overdue.days[index("2027-03-30")]], [2, 1], "a dropped task leaves on the day it was dropped");
eq(c.total.dueToday.days[index("2027-03-31")], 1, "still open and due at the end of the 31st: only the unfiled one");
eq([c.total.waiting.days[index("2027-03-20")], c.total.waiting.days[index("2027-03-22")], c.total.waiting.days[index("2027-03-23")], c.total.waiting.yesterday], [1, 4, 2, 3], "waiting by opening and closing; no opening date means all along");

eq(c.detail.perDay.due[index("2027-03-31")], 2, "tasks due on a day: the finished one is in");
eq(c.detail.perDay.due[index("2027-03-27")], 0, "the dropped one is not");
eq(c.detail.perDay.due[13], 2, "today");

eq(c.flow!.find((f) => f.day === "2027-03-28"), { day: "2027-03-28", opened: 1, closed: 0 }, "flow: opened on its local day");
eq(c.flow!.find((f) => f.day === "2027-03-31"), { day: "2027-03-31", opened: 0, closed: 1 }, "flow: closed by done_at");
eq(c.flow!.find((f) => f.day === "2027-04-01"), { day: "2027-04-01", opened: 0, closed: 1 }, "flow: closed by updated");

// Failing jobs: the latest run at that moment; a lock refusal and a switched-off job don't count.
eq([c.total.failingJobs.now, c.total.failingJobs.yesterday], [2, 1], "two failing now, one yesterday");
eq(["2027-03-29", "2027-03-30", "2027-03-31", "2027-04-01"].map((d) => c.total.failingJobs.days[index(d)]), [0, 1, 1, 1], "fails on the 30th, is fine on the 1st while the other one starts failing");
eq(c.detail.latestFailure, { job: "digest", label: "Digest", at: "2027-04-02T06:05:00Z", run: "7" }, "the latest failure");
eq(["2027-03-30", "2027-03-31", "2027-04-01", "2027-04-02"].map((d) => c.detail.perDay.failedRuns[index(d)]), [1, 0, 1, 1], "failed runs on the day they ended");

// Runs that were cut off or cleaned up: unknown, never 0.
const cut = buildCounts({ ...input, jobs: { items: [{ ...jobs[0], runs: jobs[0].runs.slice(2), older: true }] } });
eq(cut.total.failingJobs.days.slice(index("2027-03-31"), index("2027-04-01") + 1), [null, 0], "no runs that far back");
eq(cut.detail.perDay.failedRuns.slice(index("2027-04-01"), index("2027-04-02") + 1), [null, 1], "the first held day may miss runs");

// A run from long before the days shown still says how the job stood on each of them.
const old = buildCounts({ ...input, jobs: { items: [{ job: "weekly", label: "Weekly", enabled: true, older: true, runs: [run(1, "failed", "2027-01-10T06:00:00Z")] }] } });
eq(old.total.failingJobs.days, Array(COUNT_DAYS).fill(1), "failing all along");
eq(old.detail.perDay.failedRuns, Array(COUNT_DAYS).fill(0), "and no run failed on any of these days");

// Ranking: 3 x waiting + 2 x overdue + due today, then the latest activity; a listed project with nothing stays.
eq(c.projects.map((p) => [p.key, p.score]), [["WEB", 3 + 2 + 1], ["OPS", 3 + 1], ["IDLE", 0]], "ranking");
eq([row("WEB").decided, row("OPS").decided], [1, 0], "decided: a withdrawn one and another kind don't count");
eq(row("WEB").lastActivity, "2027-04-01T09:00:00.000Z", "the latest change");
eq(buildCounts({ ...input, activity: [{ project: "OPS", at: "2027-04-02T09:00:00Z" }, { project: "IDLE", at: "2099-01-01T00:00:00Z" }] }).projects.map((p) => p.lastActivity), [row("WEB").lastActivity, "2027-04-02T09:00:00.000Z", null], "other activity counts, a time in the future doesn't");
const tie = buildCounts({ ...input, tasks: { items: [task({ project: "A" }), task({ project: "B", updated: "2027-02-01T00:00:00Z" })] }, waiting: { items: [] }, projects: [] });
eq(tie.projects.map((p) => p.key), ["B", "A"], "same score: newest activity first");
const aliased = buildCounts({ ...input, projectOf: (p) => (p === "OPS" ? "WEB" : p ?? null) });
eq(aliased.projects.map((p) => p.key), ["WEB", "IDLE"], "a label counts under its project");
eq(aliased.projects[0].open.now, row("WEB").open.now! + row("OPS").open.now!, "with its tasks");

// Read in part: "at least", and named. A stand-in for a broken file counts as open, as /tasks shows it.
const partial = buildCounts({ ...input, tasks: { items: [...tasks, task({ broken: "bad yaml", created: "", updated: "unreadable" })] }, waiting: { items: waiting, unread: [{ source: "activation", reason: "Activation can't be read." }] } });
eq([partial.total.open.now, partial.total.open.partial, partial.total.waiting.partial, partial.total.failingJobs.partial], [c.total.open.now! + 1, true, true, false], "partial");
eq(partial.total.open.days[0], c.total.open.days[0]! + 1, "there all along");
eq(partial.unread.map((u) => u.source), ["activation", "tasks"], "both named");
ok(partial.projects.every((p) => p.open.partial && p.waiting.partial), "the rows too");

// Not read at all: null, never 0.
const none = buildCounts({ ...input, tasks: { items: null, unread: [{ source: "tasks", reason: "The folder can't be read." }] }, waiting: { items: null }, jobs: { items: null } });
for (const s of Object.values(none.total)) eq(s, { now: null, yesterday: null, days: Array(COUNT_DAYS).fill(null), partial: false }, "unknown");
eq(none.unread.map((u) => u.source), ["tasks", "waiting", "jobs"], "each source named");
eq([none.flow, none.detail.oldestOverdue, none.detail.latestFailure, none.detail.waitingByKind], [null, null, null, []], "details are empty");
eq([...none.detail.perDay.due, ...none.detail.perDay.failedRuns], Array(2 * COUNT_DAYS).fill(null), "and the lines are unknown");

console.log(`counts.selftest: ${n} checks passed`);
