// Self-test for the work plan (lib/data/today-plan.ts: the week of Tasks, and which task a live session works on) and for the
// links that a count opens on Tasks. Pure: fixtures only, no workspace.
// Run: pnpm --filter @dodd/control-plane selftest (or node --import tsx this file).
import assert from "node:assert/strict";
import { buildBrief, type Task } from "@dodd/tasks";
import { buildWorkPlan, liveByTask } from "../lib/data/today-plan.ts";
import { groupTasks } from "../lib/tasks-view.ts";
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

const plan = buildWorkPlan(all, TODAY, [], {
  live: new Map([[live.id, { session: "s-1", branch: "feat/x" }]]),
  questions: new Map([[late6.id, { question: "T-0002: PR merged on 2026-11-04, mark done?", actions: [{ label: "Yes", post: { url: "/x" } }] }]]),
});

check("overdue: by deadline, waiting left out", () => assert.deepEqual(plan.overdue.map((t) => t.title), ["late 13", "late 6"]));
check("in progress: started, and a task with a live session even at todo", () => assert.deepEqual(plan.doing.map((t) => t.title).sort(), ["live todo", "started"]));
check("can work on: close deadlines first, then a far deadline, then no dates", () => assert.deepEqual(plan.open.map((t) => t.title).slice(0, 5), ["due today", "due fri", "due day 7", "far", "no date"]));
check("the question rides on its task", () => assert.equal(plan.overdue[1].signal?.kind, "question"));
check("live is marked and listed", () => assert.deepEqual(plan.live.map((t) => t.title), ["live todo"]));
check("waiting or blocked tasks are set aside", () => assert.deepEqual(plan.stuck.map((t) => t.title), ["waiting late"]));
check("focus is the first overdue", () => assert.equal(plan.focus?.title, "late 13"));

const days = Object.fromEntries(plan.horizon.days.map((d) => [d.date, d.tasks.map((t) => t.title)]));
check("strip: today always shows", () => assert.deepEqual(days[TODAY], ["due today"]));
check("strip: a close deadline sits on its due day, not its planned day", () => assert.deepEqual(days["2026-11-13"], ["due fri"]));
check("strip: day 7 is inside the window", () => assert.deepEqual(days["2026-11-19"], ["due day 7"]));
check("strip: a far deadline with a plan inside the window sits on the planned day, marked", () => {
  assert.deepEqual(days["2026-11-17"], ["planned tue"]);
  assert.deepEqual(plan.horizon.days.find((d) => d.date === "2026-11-17")?.planned, [plannedTue.id]);
});
check("strip: days with nothing are left out", () => assert.equal(days["2026-11-14"], undefined));
check("strip: dated beyond the window appears under Later; no dates stay off", () => assert.deepEqual(plan.horizon.later.map((t) => t.id), [far.id]));
check("due this week includes started and agent-ready deadlines and excludes planned-only and blocked tasks", () => {
  const activeDue = task({ title: "active due", status: "doing", due: TODAY });
  const agentDue = task({ title: "agent due", owner: "ai", body: "## Brief\nRun tests", due: TODAY });
  const blockedDue = task({ title: "blocked due", status: "blocked", due: TODAY });
  const scoped = buildWorkPlan([activeDue, agentDue, blockedDue, plannedTue, due19], TODAY, []);
  assert.equal(scoped.load.soon, 3);
  assert.deepEqual(scoped.dueThisWeek.map((t) => t.id).sort(), [activeDue.id, agentDue.id, due19.id].sort());
});
check("strip: agent work planned for later is not ready today, and shows as agent work on its day", () => {
  const laterAgent = task({ title: "agent later", owner: "ai", body: "## Brief\nRun tests", scheduled: "2026-11-17" });
  const p = buildWorkPlan([laterAgent], TODAY, []);
  assert.equal(p.readyTotal, 0);
  assert.equal(p.horizon.days.find((d) => d.date === "2026-11-17")?.tasks[0]?.bucket, "agent");
  // Due within the week it was offered to the owner, before their own work.
  const mine = task({ title: "mine" });
  const due = buildWorkPlan([{ ...laterAgent, due: "2026-11-18" }, mine], TODAY, []);
  assert.deepEqual(due.open.map((t) => t.id), [mine.id]);
  assert.equal(due.horizon.days.find((d) => d.date === "2026-11-18")?.tasks[0]?.bucket, "agent");
});
check("strip labels", () => assert.deepEqual(plan.horizon.days.map((d) => d.label), ["Today", "Fri 13", "Tue 17", "Thu 19"]));

// ---------------------------------------------------------------- counts and the records their links open
{
  // Each headline count is the shared scope's count, and its link lists the same records on Tasks.
  const opened = (href: string) => tasksAt(href, all, TODAY).map((t) => t.id).sort();
  check("overdue count: the plan's list is the overdue-workable scope, and its link opens those records", () => {
    assert.equal(plan.links.overdue, "/tasks?view=list&scope=overdue-workable");
    assert.deepEqual(opened(plan.links.overdue), plan.overdue.map((t) => t.id).sort());
    assert.equal(plan.load.overdue, opened(plan.links.overdue).length);
  });
  check("overdue including waiting or blocked is its own scope: it holds the waiting task the plan leaves out", () => {
    assert.deepEqual(tasksAt("/tasks?scope=overdue", all, TODAY).map((t) => t.title).sort(), ["late 13", "late 6", "waiting late"]);
  });
  check("in progress counts every started task, late ones too, and its link opens them", () => {
    assert.deepEqual(plan.inProgress.map((t) => t.title).sort(), ["late 13", "started"]);
    assert.equal(plan.load.doing, plan.inProgress.length);
    assert.deepEqual(opened(plan.links.inProgress), plan.inProgress.map((t) => t.id).sort());
  });
  check("due this week: the count, the dialog list and the link are the same records", () => {
    assert.equal(plan.load.soon, plan.dueThisWeek.length);
    assert.deepEqual(opened(plan.links.dueThisWeek), plan.dueThisWeek.map((t) => t.id).sort());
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
  check("group by project puts an alias's tasks in its project's lane", () => {
    const lanes = groupTasks(px, "project", { statuses: [], priorities: [], projects: choices });
    assert.deepEqual(lanes.map((g) => [g.id, g.tasks.length]), [["APP", 2], ["misc", 1], ["", 1]]);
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
  // The ready preview, its total and the link are one scope: `ready`. A ready task that the plan files as overdue is in all three.
  const brief = "## Brief\nDo it.";
  const readyLate = task({ title: "ready late", owner: "ai", body: brief, due: "2026-11-01" });
  const readyA = task({ title: "ready a", owner: "ai", body: brief });
  const readyB = task({ title: "ready b", owner: "ai", body: brief });
  const ready = [readyLate, readyA, readyB, task({ title: "mine", owner: "me" })];
  const p = buildWorkPlan(ready, TODAY, [], { openLimit: 2 });
  check("agents: the ready preview is the ready scope, overdue ones included, most urgent first", () => assert.deepEqual(p.agent.map((t) => t.title), ["ready late", "ready a"]));
  check("agents: the ready total is the scope's count, and its link opens exactly those records", () => {
    assert.equal(p.readyTotal, 3);
    assert.equal(tasksAt(scopeHref("ready"), ready, TODAY).length, p.readyTotal);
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
