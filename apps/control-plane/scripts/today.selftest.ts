// Self-test for which task a live session works on (lib/data/today-plan.ts) and for the links that a count opens on Tasks.
// Pure: fixtures only, no workspace.
// Run: pnpm --filter @dodd/control-plane selftest (or node --import tsx this file).
import assert from "node:assert/strict";
import { buildBrief, type Task } from "@dodd/tasks";
import { liveByTask } from "../lib/data/today-plan.ts";
import { tasksAt } from "./lib/tasks-at.ts";
import { countScope, projectCounts, projectKeyOfChoices, scopeHref } from "@dodd/tasks/selectors";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const TODAY = "2026-11-12";
let n = 0;
const task = (f: Partial<Task> & { title: string }): Task =>
  ({ id: `T-${String(++n).padStart(4, "0")}`, status: "todo", owner: "me", body: "", created: "2026-11-01T00:00:00Z", updated: "2026-11-01T00:00:00Z", category: f.status === "doing" ? "active" : f.status === "waiting" ? "waiting" : undefined, ...f }) as unknown as Task;

const late13 = task({ title: "late 13", due: "2026-10-30", priority: "p1", status: "doing" });
const late6 = task({ title: "late 6", due: "2026-11-06", priority: "p2" });
const waiting = task({ title: "waiting late", due: "2026-11-04", status: "waiting" });
const started = task({ title: "started", status: "doing" });
const dueToday = task({ title: "due today", due: TODAY });
const dueFri = task({ title: "due fri", due: "2026-11-13", scheduled: "2026-11-11" });
const due19 = task({ title: "due day 7", due: "2026-11-19" });
const plannedTue = task({ title: "planned tue", scheduled: "2026-11-17", due: "2026-12-10" });
const far = task({ title: "far", due: "2026-12-20" });
const nodate = task({ title: "no date", priority: "p1" });
const live = task({ title: "live todo" });
const all = [late13, late6, waiting, started, dueToday, dueFri, due19, plannedTue, far, nodate, live];

// ---------------------------------------------------------------- counts and the records their links open
{
  // A count is the shared scope's count, and its link lists the same records on Tasks.
  const listed = (href: string, rows = all) => tasksAt(href, rows, TODAY).map((t) => t.title).sort();
  const same = (scope: Parameters<typeof scopeHref>[0], rows: Task[], titles: string[]) => {
    assert.deepEqual(listed(scopeHref(scope), rows), titles);
    assert.equal(countScope(rows, scope, TODAY), titles.length);
  };
  check("overdue-workable: its link opens those records, waiting left out", () => {
    assert.equal(scopeHref("overdue-workable"), "/tasks?view=list&scope=overdue-workable");
    same("overdue-workable", all, ["late 13", "late 6"]);
  });
  check("overdue including waiting or blocked is its own scope: it holds the waiting task", () => {
    assert.deepEqual(listed("/tasks?scope=overdue"), ["late 13", "late 6", "waiting late"]);
  });
  check("in progress counts every started task, late ones too, and its link opens them", () => same("in-progress", all, ["late 13", "started"]));
  check("due this week: the count and the link are the same records", () => same("due-week", all, ["due day 7", "due fri", "due today"]));
  check("due this week includes started and agent-ready deadlines and excludes planned-only and blocked tasks", () => {
    const activeDue = task({ title: "active due", status: "doing", due: TODAY });
    const agentDue = task({ title: "agent due", owner: "ai", body: "## Brief\nRun tests", due: TODAY });
    const blockedDue = task({ title: "blocked due", status: "blocked", due: TODAY });
    same("due-week", [activeDue, agentDue, blockedDue, plannedTue, due19], ["active due", "agent due", "due day 7"]);
  });
}

{
  // The project table on Tasks, Settings counted every task (finished ones too) but linked to the open list: 3 for 1.
  const ops = [task({ title: "ops open", project: "OPS" }), task({ title: "ops done", project: "OPS", status: "done", category: "closed" }), task({ title: "ops done 2", project: "OPS", status: "done", category: "closed" })];
  check("per-project count: the open count equals the records the project link lists", () => {
    const counted = projectCounts(ops, "open", TODAY).find((c) => c.project === "OPS")?.count;
    const listed = tasksAt(scopeHref("open", { project: "OPS" }), ops, TODAY, [{ value: "OPS", group: "project", name: "Ops", open: 1 }]);
    assert.equal(counted, 1);
    assert.equal(listed.length, counted);
  });

  // After APP absorbed OLDAPP as an alias, OLDAPP tasks count and list under APP.
  const px = [task({ title: "app", project: "APP" }), task({ title: "old app", project: "OLDAPP" }), task({ title: "a name", project: "misc" }), task({ title: "unfiled" })];
  const choices = [{ value: "APP", group: "project", name: "App", open: 2, labels: ["OLDAPP"] }, { value: "misc", group: "used", name: "misc", open: 1 }];
  const keyOf = projectKeyOfChoices(choices);
  const listedBy = (href: string) => tasksAt(href, px, TODAY, choices).map((t) => t.title).sort();
  check("per-project count: every row (alias folded in, a project only tasks name, no project) equals the records its link lists", () => {
    const rows = projectCounts(px, "open", TODAY, keyOf);
    assert.deepEqual(rows, [{ project: "APP", count: 2 }, { project: "misc", count: 1 }, { project: null, count: 1 }]);
    for (const r of rows) assert.equal(listedBy(scopeHref("open", r.project === null ? { unfiled: true } : { project: r.project })).length, r.count);
    assert.deepEqual(listedBy(scopeHref("open", { project: "APP" })), ["app", "old app"]);
    // The short links of a project's page and of Overview: every open task of it, also a later one.
    assert.deepEqual([listedBy("/tasks?project=APP"), listedBy("/tasks?unfiled=1")], [["app", "old app"], ["unfiled"]]);
    assert.deepEqual(listedBy(scopeHref("open", { unfiled: true })), ["unfiled"]);
  });
}

// ---------------------------------------------------------------- live sessions
{
  const named = task({ title: "named" });
  const worked = task({ title: "worked", worker: { session: "s-worker", harness: "claude-code" } } as Partial<Task> & { title: string });
  const wt = task({ title: "in a worktree", worktree: "C:\\wt\\core\\slug", branch: "feat/slug" } as Partial<Task> & { title: string });
  const closed = task({ title: "closed", status: "done", category: "closed", worker: { session: "s-closed", harness: "claude-code" } } as Partial<Task> & { title: string });
  const ts = [named, worked, wt, closed];
  const m = liveByTask(
    [
      { session: "s-named", state: "working", task: named.id, branch: "main" },
      { session: "s-worker", state: "working", branch: "main" },
      { session: "s-wt", state: "working", branch: "main", worktree: "D:/ws/dodd", targets: [{ worktree: "c:/wt/core/slug/", branch: "feat/slug" }] },
      { session: "s-idle", state: "idle", task: wt.id },
      { session: "s-closed", state: "working" },
    ],
    ts,
  );
  check("live: a session's own task", () => assert.equal(m.get(named.id)?.session, "s-named"));
  check("live: the task's worker session (most sessions name no task)", () => assert.equal(m.get(worked.id)?.session, "s-worker"));
  check("live: a worktree the session pushed from, case and slashes ignored, with the task's branch", () => assert.deepEqual(m.get(wt.id), { session: "s-wt", branch: "feat/slug" }));
  check("live: idle sessions and closed tasks are not live", () => assert.ok(!m.has(closed.id) && m.size === 3));
}

{
  // The total and the link are one scope: `ready`. An overdue task is in it too.
  const brief = "## Brief\nDo it.";
  const readyLate = task({ title: "ready late", owner: "ai", body: brief, due: "2026-11-01" });
  const readyA = task({ title: "ready a", owner: "ai", body: brief });
  const readyB = task({ title: "ready b", owner: "ai", body: brief });
  const ready = [readyLate, readyA, readyB, task({ title: "mine", owner: "me" })];
  check("agents: the ready total is the scope's count, and its link opens exactly those records", () => {
    assert.equal(countScope(ready, "ready", TODAY), 3);
    assert.deepEqual(tasksAt(scopeHref("ready"), ready, TODAY).map((t) => t.title).sort(), ["ready a", "ready b", "ready late"]);
  });
  check("agents: work planned for later is not ready today", () => {
    assert.equal(countScope([task({ title: "agent later", owner: "ai", body: brief, scheduled: "2026-11-17" })], "ready", TODAY), 0);
  });
}

{
  // Tasks counts against the workspace's date the server sent, not the browser's clock: with a date far from
  // the real one, a task due the day before is overdue.
  const due = [task({ title: "due eve", due: "2031-01-01" }), task({ title: "due day", due: "2031-01-02" })];
  check("tasks: counts use the date the page data carries", () => {
    assert.deepEqual(["overdue", "today"].map((when) => tasksAt(`/tasks?due=${when}`, due, "2031-01-02").map((t) => t.title)), [["due eve"], ["due day"]]);
  });
}

{
  check("planned: the brief and /tasks?scope=planned count the same tasks, in any open status", () => {
    const st = (status: string, category: string) => ({ status, category }) as Partial<Task>;
    const mixed = [
      task({ title: "todo today", scheduled: TODAY }),
      task({ title: "doing today", scheduled: TODAY, ...st("doing", "active") }),
      task({ title: "waiting today", scheduled: TODAY, ...st("waiting", "waiting") }),
      task({ title: "blocked today", scheduled: TODAY, ...st("blocked", "blocked") }),
      task({ title: "todo earlier", scheduled: "2026-11-02" }),
      task({ title: "tomorrow", scheduled: "2026-11-13" }),
      task({ title: "done today", scheduled: TODAY, ...st("done", "closed") }),
    ];
    const brief = buildBrief({ now: new Date(`${TODAY}T12:00:00`), tasks: mixed, decisions: [], missions: [], jobs: [], paused: false, untracked: null, needsYou: [], source: "selftest" });
    const briefCount = Number(/^Planned for today: (\d+)/m.exec(brief)?.[1]);
    const listed = tasksAt("/tasks?scope=planned", mixed, TODAY).length;
    assert.deepEqual([briefCount, listed], [5, 5], brief);
  });
}

console.log(`\n${passed} today checks passed`);
