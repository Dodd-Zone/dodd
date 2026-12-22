// Self-test for Today's work plan (lib/data/today-plan.ts) and side panel
// (lib/data/today-side.ts). Both are pure: fixtures only, no workspace.
// Run: pnpm --filter @dodd/control-plane selftest (or node --import tsx this file).
import assert from "node:assert/strict";
import { buildBrief, type Task } from "@dodd/tasks";
import { buildWorkPlan, liveByTask } from "../lib/data/today-plan.ts";
import { buildSide, type SideInput } from "../lib/data/today-side.ts";
import { filterTasks, groupTasks, tasksPageView, type TaskScope } from "../lib/tasks-view.ts";
import { countScope, projectCounts, projectKeyOfChoices, scopeHref } from "@dodd/tasks/selectors";
import type { AttentionItem } from "../lib/data/attention.ts";
import { buildAgenda } from "../lib/data/today-agenda.ts";
import { answersOf, decisionIdOf, isShortAnswer } from "../lib/today-answer.ts";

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
  const opened = (href: string) => {
    const u = new URL(href, "http://x");
    return filterTasks(all, { project: "", label: "", owner: "", q: "", scope: (u.searchParams.get("scope") ?? "") as TaskScope }, TODAY).map((t) => t.id).sort();
  };
  check("overdue count: the plan's list is the overdue-workable scope, and its link opens those records", () => {
    assert.equal(plan.links.overdue, "/tasks?view=list&scope=overdue-workable");
    assert.deepEqual(opened(plan.links.overdue), plan.overdue.map((t) => t.id).sort());
    assert.equal(plan.load.overdue, opened(plan.links.overdue).length);
  });
  check("overdue including waiting or blocked is its own scope: it holds the waiting task Today leaves out", () => {
    assert.deepEqual(filterTasks(all, { project: "", label: "", owner: "", q: "", scope: "overdue" }, TODAY).map((t) => t.title).sort(), ["late 13", "late 6", "waiting late"]);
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
    const u = new URL(scopeHref("open", { project: "OPS" }), "http://x");
    const listed = filterTasks(ops, { project: u.searchParams.get("project") ?? "", label: "", owner: "", q: "", scope: (u.searchParams.get("scope") ?? "") as TaskScope }, TODAY);
    assert.equal(counted, 1);
    assert.equal(listed.length, counted);
  });

  // After APP absorbed OLDAPP as an alias, OLDAPP tasks count and list under APP; a project named "none" is not the unfiled tasks.
  const px = [task({ title: "app", project: "APP" }), task({ title: "old app", project: "OLDAPP" }), task({ title: "named none", project: "none" }), task({ title: "unfiled" })];
  const choices = [{ value: "APP", group: "project", name: "App", open: 2, labels: ["OLDAPP"] }, { value: "none", group: "used", name: "none", open: 1 }];
  const keyOf = projectKeyOfChoices(choices);
  const listedBy = (href: string) => {
    const u = new URL(href, "http://x");
    return filterTasks(px, { project: u.searchParams.get("project") ?? "", unfiled: u.searchParams.get("unfiled") === "1", label: "", owner: "", q: "", scope: (u.searchParams.get("scope") ?? "") as TaskScope }, TODAY, keyOf).map((t) => t.title).sort();
  };
  check("per-project count: every row (alias folded in, a project named none, no project) equals the records its link lists", () => {
    const rows = projectCounts(px, "open", TODAY, keyOf);
    assert.deepEqual(rows, [{ project: "APP", count: 2 }, { project: "none", count: 1 }, { project: null, count: 1 }]);
    for (const r of rows) assert.equal(listedBy(scopeHref("open", r.project === null ? { unfiled: true } : { project: r.project })).length, r.count);
    assert.deepEqual(listedBy(scopeHref("open", { project: "APP" })), ["app", "old app"]);
    assert.deepEqual(listedBy(scopeHref("open", { unfiled: true })), ["unfiled"]);
  });
  check("group by project puts an alias's tasks in its project's lane", () => {
    const lanes = groupTasks(px, "project", { statuses: [], priorities: [], projects: choices });
    assert.deepEqual(lanes.map((g) => [g.id, g.tasks.length]), [["APP", 2], ["none", 1], ["", 1]]);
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

// ---------------------------------------------------------------- side
const att = (f: Partial<AttentionItem> & { id: string; source: string }): AttentionItem => ({ severity: "attention", title: f.id, reason: "", href: "/", ...f });
const base: SideInput = {
  attention: [
    att({ id: "task:T-0001:overdue", source: "tasks" }),
    att({ id: "question:Q-1", source: "question", title: "PR merged, mark done?", reason: "asked by T-0002", actions: [{ label: "Yes", post: { url: "/a" } }] }),
    att({ id: "github:reviews", source: "github", title: "4 pull requests awaiting review" }),
    att({ id: "lesson:a:recurred", source: "lessons", title: "Lesson A" }),
    att({ id: "lesson:b:recurred", source: "lessons", title: "Lesson B" }),
    att({ id: "sessions:untracked", source: "sessions", severity: "notice", title: "59 untracked sessions" }),
  ],
  agentRunning: [],
  agentReady: [],
  agentReadyTotal: 0,
  unreleased: [{ name: "dodd-acme", count: 2, base: "0.8.0", prepared: null, titles: ["#22 a", "#21 b"] }, { name: "dodd-core", count: 0, base: "0.28.0", prepared: null, titles: [] }],
  releases: [],
  releaseCheckedAt: "2026-11-12T08:44:00Z",
  jobs: { on: 15, failing: 0 },
  reportsToday: ["tc-sync-health-check"],
  notices: [{ at: "2026-11-12T08:32:00Z", kind: "release.done", text: "Core 0.28.0 is released" }],
  today: TODAY,
};
const tabs = buildSide(base);
const tab = (id: string) => tabs.find((t) => t.id === id)!;
const groupIds = (id: string) => tab(id).groups.map((g) => `${g.id}:${g.rows.length}`);

check("tasks never reach the side panel", () => assert.ok(!tabs.some((t) => t.groups.some((g) => g.rows.some((r) => r.id.startsWith("task:"))))));
check("needs you: decide, review, then a calm empty Broken", () => assert.deepEqual(groupIds("need"), ["decide:1", "review:1", "broken:0"]));
check("a question keeps its buttons always visible and links its task", () => {
  const q = tab("need").groups[0].rows[0];
  assert.equal(q.always, true);
  assert.equal(q.task, "T-0002");
});
check("a failing job puts Broken first and turns the tab red", () => {
  const t = buildSide({ ...base, attention: [...base.attention, att({ id: "job:ci:failing", source: "jobs", severity: "critical" })] });
  assert.equal(t[0].groups[0].id, "broken");
  assert.equal(t[0].tone, "danger");
});
check("a broken task file is the one task row the panel shows", () => {
  const rows = ["task:T-0099:broken", "task:T-0098:overdue"].map((id) => att({ id, source: "tasks", severity: "attention" }));
  const t = buildSide({ ...base, attention: rows });
  assert.deepEqual(t.flatMap((x) => x.groups.flatMap((g) => g.rows.filter((r) => r.id.startsWith("task:")).map((r) => `${g.id} ${r.id}`))), ["broken task:T-0099:broken"]);
});
check("dodd: release ready, cleanup, learning loop, FYI folded", () => {
  // Cleanup holds untracked sessions only: worktrees are the Worktrees pack's (Needs you, when one needs the owner).
  assert.deepEqual(groupIds("dodd"), ["release:1", "cleanup:1", "learning:1", "fyi:2"]);
  assert(!JSON.stringify(tab("dodd")).includes("safe to remove"), "no worktree cleanup row");
  assert.equal(tab("dodd").groups.at(-1)!.fyi, true);
});
check("recurred lessons fold into one row that lists them", () => assert.deepEqual(tab("dodd").groups[2].rows[0].expand, ["Lesson A", "Lesson B"]));
check("nothing unreleased says so once, quietly", () => {
  const t = buildSide({ ...base, unreleased: [{ name: "dodd-core", count: 0, base: "0.28.0", prepared: null, titles: [] }] });
  assert.equal(t[2].groups[0].rows[0].id, "release:current");
});
check("tab tones: needs you and dodd have actions, agents is FYI", () => assert.deepEqual(tabs.map((t) => t.tone), ["accent", "none", "accent"]));

{
  // The Agents panel's ready preview, its "and N more" total and that row's link are one scope: `ready`.
  // A ready task that the plan files as overdue used to drop out of the preview while the total kept it,
  // and the link opened bare /tasks.
  const brief = "## Brief\nDo it.";
  const readyLate = task({ title: "ready late", owner: "ai", body: brief, due: "2026-11-01" });
  const readyA = task({ title: "ready a", owner: "ai", body: brief });
  const readyB = task({ title: "ready b", owner: "ai", body: brief });
  const ready = [readyLate, readyA, readyB, task({ title: "mine", owner: "me" })];
  const p = buildWorkPlan(ready, TODAY, [], { openLimit: 2 });
  const side = buildSide({ ...base, agentReady: p.agent, agentReadyTotal: p.readyTotal });
  const rows = side.find((t) => t.id === "agents")!.groups.flatMap((g) => g.rows).filter((r) => r.id.startsWith("ready:"));
  const more = rows.find((r) => r.id === "ready:more")!;
  const opens = (href: string) => {
    const u = new URL(href, "http://x");
    return filterTasks(ready, { project: "", label: "", owner: "", q: "", scope: (u.searchParams.get("scope") ?? "") as TaskScope }, TODAY).map((t) => t.id).sort();
  };
  check("agents: the ready preview is the ready scope, overdue ones included, most urgent first", () => assert.deepEqual(p.agent.map((t) => t.title), ["ready late", "ready a"]));
  check("agents: the ready total is the scope's count and the more row opens exactly those records", () => {
    assert.equal(p.readyTotal, 3);
    assert.equal(more.title, "and 1 more ready");
    assert.equal(more.actions[0].href, scopeHref("ready"));
    assert.equal(opens(more.actions[0].href!).length, p.readyTotal);
  });
}

{
  // Tasks counts against the workspace's date the server sent, not the browser's clock: with a date far from
  // the real one, a task due the day before is overdue.
  const due = [task({ title: "due eve", due: "2031-01-01" }), task({ title: "due day", due: "2031-01-02" })];
  check("tasks: counts use the date the page data carries", () => {
    const v = tasksPageView({ tasks: due, today: "2031-01-02" }, { project: "", label: "", owner: "", q: "" });
    assert.equal(v.today, "2031-01-02");
    assert.equal(v.overdue, 1);
    assert.equal(tasksPageView({ tasks: due, today: "2031-01-02" }, { project: "", label: "", owner: "", q: "", scope: "due-today" }).shown.length, 1);
  });
}

{
  // Today's Open agenda (frame 0111): Now is the first of the plan, "All open" groups the rest without it,
  // the other views are flat and include it; a short question is one tap (Q91), a long one opens a sheet.
  const agenda = buildAgenda(plan);
  check("agenda: Now is the first overdue, and All open leaves it out", () => {
    assert.equal(agenda.now?.title, "late 13");
    assert.ok(!agenda.groups.all.some((g) => g.tasks.some((t) => t.id === agenda.now?.id)));
  });
  check("agenda: All open keeps the plan's groups, waiting or blocked folded last", () => {
    assert.deepEqual(agenda.groups.all.map((g) => [g.id, g.folded ?? false]), [["overdue", false], ["doing", false], ["open", false], ["stuck", true]]);
  });
  check("agenda: the view counts match their rows", () => {
    for (const v of agenda.views.filter((x) => x.id !== "all")) assert.equal(v.count, agenda.groups[v.id].reduce((n, g) => n + g.tasks.length, 0), v.id);
  });
  check("agenda: Planned today is a planned day on or before today", () => {
    assert.deepEqual(agenda.groups.planned.flatMap((g) => g.tasks.map((t) => t.title)), ["due fri"]);
  });
  // V60-13 and V60-54: each count is the records its name says, from the scope Tasks and the Board use.
  const brief = "## Brief\nDo it.";
  const counted = [
    ...Array.from({ length: 7 }, (_, i) => task({ title: `plan check ${i + 1}`, scheduled: TODAY, priority: "p3" })),
    task({ title: "pick a" }), task({ title: "pick b" }),
    task({ title: "agent planned", owner: "ai", body: brief, scheduled: TODAY }),
    task({ title: "later", scheduled: "2026-12-01" }),
    task({ title: "on hold", status: "waiting" }),
    task({ title: "stuck", status: "blocked", category: "blocked" } as Partial<Task> & { title: string }),
    task({ title: "closed", status: "done", category: "closed" } as Partial<Task> & { title: string }),
  ];
  const cPlan = buildWorkPlan(counted, TODAY, []);
  const cAgenda = buildAgenda(cPlan);
  const view = (id: string) => cAgenda.views.find((v) => v.id === id)!;
  check("agenda: Planned today lists every planned task, not only the top five picks", () => {
    const planned = cAgenda.groups.planned.flatMap((g) => g.tasks.map((t) => t.title)).sort();
    assert.deepEqual(planned, [...Array.from({ length: 7 }, (_, i) => `plan check ${i + 1}`), "agent planned"].sort());
    assert.equal(view("planned").count, 8);
  });
  check("agenda: All open is the Tasks page's open count; the cut is named with what is not listed", () => {
    const tasksPage = tasksPageView({ tasks: counted, today: TODAY }, { project: "", label: "", owner: "", q: "" });
    assert.equal(view("all").count, tasksPage.allOpen);
    assert.equal(view("all").count, 13);
    // The header the page renders: the five picks are the four rows plus the one Now shows.
    const canWork = cAgenda.groups.all.find((g) => g.id === "open")!;
    assert.equal(`${canWork.title} · ${canWork.tasks.length} · ${canWork.detail}`, "Can work on · 4 · top 5 of 9, 1 shown as Now");
    const withLate = buildAgenda(buildWorkPlan([task({ title: "late", due: "2026-11-01" }), ...counted], TODAY, [])).groups.all.find((g) => g.id === "open")!;
    assert.equal(`${withLate.title} · ${withLate.tasks.length} · ${withLate.detail}`, "Can work on · 5 · top 5 of 9", "Now is the overdue task, not a pick");
    assert.equal(cAgenda.omitted?.count, 6);
    assert.equal(cAgenda.omitted?.text, "Showing 7 of 13 open tasks. Not listed here: 4 more you can work on beyond the top 5, and 2 ready for an agent or planned for a later day.");
    assert.equal(cAgenda.omitted?.href, scopeHref("open"));
    assert.equal(buildAgenda(buildWorkPlan([task({ title: "only" })], TODAY, [])).omitted, null, "nothing cut, nothing said");
  });
  check("agenda: the combined filter says so and splits into the Board's Waiting and Blocked", () => {
    assert.equal(view("blocked").label, "Waiting or blocked");
    assert.equal(view("blocked").count, countScope(counted, "waiting", TODAY) + countScope(counted, "blocked", TODAY));
    assert.equal(cAgenda.groups.blocked[0].detail, `${countScope(counted, "waiting", TODAY)} waiting · ${countScope(counted, "blocked", TODAY)} blocked`);
    assert.equal(cAgenda.groups.blocked[0].detail, "1 waiting · 1 blocked");
  });
  check("agenda: Planned today, the brief and /tasks?scope=planned count the same tasks, in any open status", () => {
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
    const agendaCount = buildAgenda(buildWorkPlan(mixed, TODAY, [])).views.find((v) => v.id === "planned")!.count;
    const brief = buildBrief({ now: new Date(`${TODAY}T12:00:00`), tasks: mixed, decisions: [], missions: [], jobs: [], paused: false, untracked: null, needsYou: [], source: "selftest" });
    const briefCount = Number(/^Planned for today: (\d+)/m.exec(brief)?.[1]);
    const listed = filterTasks(mixed, { project: "", label: "", owner: "", q: "", scope: "planned" }, TODAY).length;
    assert.deepEqual([agendaCount, briefCount, listed], [5, 5, 5], brief);
  });
  check("answers: two or three options of a few words are short; long or many are not", () => {
    assert.ok(isShortAnswer(["yes", "no", "later"]));
    assert.ok(isShortAnswer(["Friday", "wait"]));
    assert.ok(!isShortAnswer(["Hot tier for 30 days, then cool", "Cool tier from day one (cheaper, slower restore)"]));
    assert.ok(!isShortAnswer(["a", "b", "c", "d"]));
    assert.ok(!isShortAnswer([]));
  });
  check("answers: the options leave out Other... and Dismiss, and the decision id comes from the URL", () => {
    const url = "/api/decisions/Q%2D7";
    const actions = [
      { label: "yes", post: { url: `${url}/answer`, body: { choice: "yes" } } },
      { label: "Other...", post: { url: `${url}/answer` }, input: { field: "choice", placeholder: "Your answer" } },
      { label: "Dismiss", post: { url: `${url}/withdraw` } },
    ];
    assert.deepEqual(answersOf(actions).map((a) => a.label), ["yes"]);
    assert.equal(decisionIdOf(actions), "Q-7");
    assert.equal(decisionIdOf([{ label: "Open", href: "/x" }]), null);
  });
}

console.log(`\n${passed} today checks passed`);
