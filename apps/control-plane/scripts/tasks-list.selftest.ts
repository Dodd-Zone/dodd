// Self-test: the Tasks list (components/tasks/TasksList.tsx, lib/pages/task-fields.ts), drawn without a browser.
//   - open tasks first, by project; "N of M" is the number of rows, and a group counts all of its tasks;
//   - every parameter of the address, several values at once, and those that only a link sets, each as a chip;
//   - a file that can't be read is a row that says so, without a date, before the others in every order; no filter counts it;
//   - the board: a card for each found task, a handle on those of the owner only; groups by due date in the list;
//   - what waits is not "Overdue"; a finished task has no date; days are the workspace's.
// The rest is in e2e/specs/30-tasks-list.spec.mjs. Run: node --import tsx scripts/tasks-list.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS, labelChoices, type Task } from "@dodd/tasks";
import type { TasksView } from "../lib/pages/task-fields";

const NOW = "2026-12-15T21:30:00Z";
/** In Yerevan, where the workspace is, the next day has begun. */
const ZONE = "Asia/Yerevan";
const TODAY = "2026-12-16";
const FILE = "content/tasks/T-0008-notes.md";
const category = { todo: "open", doing: "active", waiting: "waiting", blocked: "blocked", done: "closed", dropped: "closed" } as const;
let n = 0;
const task = (title: string, status: keyof typeof category, over: Partial<Task> = {}): Task => ({
  id: `T-${String(++n).padStart(4, "0")}`, title, status, category: category[status], owner: "me", created: "2026-12-01T08:00:00Z", updated: "2026-12-01T08:00:00Z", body: "", path: `tasks/T-${n}.md`, extra: {}, ...over,
});
const ROWS = [
  task("Rotate keys", "todo", { project: "ATLAS", key: "ATLAS-1", due: "2026-12-15", priority: "p1", priority_rank: 0, labels: ["ops"] }),
  task("Draft the notes", "doing", { project: "ATLAS", due: TODAY, owner: "ai" }),
  task("Vendor answer", "waiting", { project: "Old atlas", due: "2026-12-14", updated: "2026-12-10T08:00:00Z" }),
  task("Ship it", "done", { project: "ATLAS", due: "2026-12-02", done_at: "2026-12-09T21:00:00Z" }),
  task("Second pipeline", "dropped", { project: "ATLAS", done_at: "2026-11-20T08:00:00Z" }),
  task("Renew the domain", "todo", { body: "At the registrar." }),
  task("Plan the week", "todo", { project: "HOME", due: "2026-12-23", priority: "p2", priority_rank: 1, scheduled: "2026-12-16", labels: ["ops", "home"] }),
  task("Broken task file: T-0008-notes.md", "todo", { path: "tasks/T-0008-notes.md", created: "", updated: "unreadable", broken: "it starts with a Git conflict" }),
  task("Run the checks", "todo", { project: "HOME", owner: "ai", body: "## Brief\nRun them.\n", created: "2026-12-12T08:00:00Z" }),
];

test("the Tasks list", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { TaskRows, TasksList } = await import("../components/tasks/TasksList");
  const { useRecordPanel } = await import("../components/page/RecordPanel");
  const { TASK } = await import("../components/tasks/task/TaskPanel");
  const { WorkspaceClock } = await import("../components/shell/WorkspaceClock");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  /** `project`: the list on that project's own page. */
  const draw = (query = "", rows = ROWS, over: Partial<TasksView> = {}, project?: string) => {
    const view = {
      rows, today: TODAY, timeZone: ZONE, statuses: DEFAULT_SETTINGS.statuses, priorities: DEFAULT_SETTINGS.priorities, labels: labelChoices(rows), problems: [],
      projects: [{ value: "ATLAS", group: "project", name: "Atlas app", open: 3, labels: ["Old atlas"] }, { value: "HOME", group: "project", name: "Home", open: 2 }],
      partial: [], counts: {}, asOf: NOW, ...over,
    };
    const Own = () => h(TaskRows, { view, project, task: useRecordPanel(TASK) });
    const page = h(PathnameContext.Provider, { value: project ? `/projects/${project}` : "/tasks" }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, h(WorkspaceClock, { timeZone: ZONE, offsetMinutes: 240, children: project ? h(Own) : h(TasksList, { view }) })));
    const html = renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, page));
    const cut = (part: string) => html.split(part).slice(1);
    return {
      html,
      rows: cut('class="dodd-row dodd-row-dated'),
      titles: cut('class="dodd-row dodd-row-dated').map((row) => /data-part="name"[^>]*>([^<]*)/.exec(row)![1]),
      count: /data-part="count"[^>]*>([^<]*)/.exec(html)?.[1],
      groups: cut('data-variant="group"').map((g) => /data-part="label".*?<\/h2>/.exec(g)![0].replace(/^[^>]*>|<[^>]*>/g, "").replace("&#x27;", "'")),
      chips: [...html.matchAll(/aria-label="([^"]*), remove this filter"/g)].map((m) => m[1]),
      chosen: [...html.matchAll(/<button [^>]*aria-label="(?:Project|Owner|Status|Sort)" role="combobox".*?<svg/g)].map((m) => m[0].replace(/<[^>]*>|<svg$/g, "")),
    };
  };
  const listed = (query: string) => draw(query).titles;
  const OPEN = ["Rotate keys", "Draft the notes", "Vendor answer", "Plan the week", "Run the checks", "Renew the domain", FILE];

  // First look: what is open, by date. What is late stands before everything else, whichever project it is of.
  const plain = draw();
  assert.deepEqual([[...plain.titles].sort(), plain.count], [[...OPEN].sort(), "7 of 9"]);
  assert.deepEqual(plain.groups, ["Can't be read · 1", "Overdue · 2", "This week · 2", "No date · 2"]);
  assert.deepEqual(plain.titles.slice(1, 3), ["Vendor answer", "Rotate keys"]);
  assert.deepEqual([draw("q=rotate").groups, draw("sort=due").groups], [["Overdue · 1"], plain.groups], "the header counts what is found, as the toolbar does");
  // In any other order, or where it is asked for: by project in the order of the settings, and those without one last.
  const byProject = draw("group=project");
  for (const { groups } of [byProject, draw("sort=title")]) assert.deepEqual(groups, ["Can't be read · 1", "ATLAS · 3", "HOME · 2", "No project · 1"]);
  assert.match(byProject.html, /1 of 4/, "the progress of ATLAS: one of four is done, and the dropped one is not among them");
  // By due date the project with the earliest one comes first, also "No project"; in any other order they stand as in the settings.
  const late = [...ROWS, task("Pay the hosting", "todo", { project: "HOME", due: "2026-12-10" }), task("Return the parcel", "todo", { due: "2026-12-12" })];
  assert.deepEqual(draw("group=project", late).groups, ["Can't be read · 1", "HOME · 3", "No project · 2", "ATLAS · 3"]);
  const same = [task("Newer", "todo", { project: "HOME", due: "2026-12-14", updated: "2026-12-15T08:00:00Z" }), ...ROWS];
  assert.deepEqual(draw("group=project", same).groups, ["Can't be read · 1", "ATLAS · 3", "HOME · 3", "No project · 1"], "on the same date as in the settings, whatever changed last");
  assert.deepEqual(draw("sort=priority", late).groups, ["Can't be read · 1", "ATLAS · 3", "HOME · 3", "No project · 2"]);
  assert.deepEqual(draw("group=owner", late).groups, ["Can't be read · 1", "Me · 6", "Agent · 2"], "the other groups keep their own order");
  assert.deepEqual(plain.chosen, ["Project: All", "Owner: All", "Status: Open", "Sort: Due date"]);
  assert.ok(plain.rows.every((row) => row.match(/<a /g)?.length === 1), "one row is one link");
  assert.ok(plain.rows[0]!.includes('href="/tasks?task=T-0003"') || plain.html.includes('href="/tasks?task=T-0001"'));

  // What a row says.
  const row = (query: string, title: string) => draw(query).rows.find((r) => r.includes(title))!;
  assert.match(row("", "Rotate keys"), /ATLAS-1.*P1.*data-kind="late".*Overdue/s, "due yesterday in the workspace's zone, though not in UTC");
  assert.match(row("", "Vendor answer"), /data-kind="waiting".*Waiting/s, "what waits is not called overdue");
  assert.match(row("", "Draft the notes"), /Agent.*data-kind="running".*Doing/s);
  assert.doesNotMatch(row("status=done", "Ship it"), /overdue|2 Dec/i, "a finished task has no date");
  const broken = row("", FILE);
  assert.match(broken, /File can&#x27;t be read/);
  assert.doesNotMatch(broken, /data-part="cell"|To do/, "nothing is said that is not known");
  const kept = draw("project=ATLAS", ROWS.map((t) => (t.broken ? { ...t, broken: "EACCES: permission denied, open '/w/content/tasks/T-0008-notes.md'" } : t))).html;
  assert.match(kept, /the system does not allow it \(EACCES\)\. Its project, owner and status are not known\. Check the file\./);
  assert.doesNotMatch(kept, /'\/w\/|&#x27;\/w\/|by hand/, "one that the system keeps back is not called damaged, and no path of this computer is shown");

  // Orders: the file that can't be read is first in each.
  const sorted = (by: string) => listed(`group=none&sort=${by}`);
  for (const by of ["due", "priority", "updated", "created", "title"]) assert.equal(sorted(by)[0], FILE, by);
  assert.deepEqual(sorted("due").slice(1, 5), ["Vendor answer", "Rotate keys", "Draft the notes", "Plan the week"]);
  assert.deepEqual(sorted("priority").slice(1, 3), ["Rotate keys", "Plan the week"]);
  assert.deepEqual([sorted("updated")[1], sorted("created")[1]], ["Vendor answer", "Run the checks"]);
  assert.deepEqual(sorted("title").slice(1, 3), ["Draft the notes", "Plan the week"]);

  // Every filter from an address, one and several.
  const query: [string, string[]][] = [
    ["project=ATLAS", ["Rotate keys", "Draft the notes", "Vendor answer"]],
    ["project=none", ["Renew the domain"]],
    ["project=HOME,none", ["Plan the week", "Run the checks", "Renew the domain"]],
    ["owner=me", ["Rotate keys", "Vendor answer", "Renew the domain", "Plan the week"]],
    ["status=todo", ["Rotate keys", "Renew the domain", "Plan the week", "Run the checks"]],
    ["project=Old+atlas", ["Rotate keys", "Draft the notes", "Vendor answer"]],
    ["owner=agent", ["Draft the notes", "Run the checks"]],
    ["status=doing,waiting", ["Draft the notes", "Vendor answer"]],
    ["status=done", ["Ship it"]],
    ["status=closed", ["Ship it", "Second pipeline"]],
    ["status=dropped", ["Second pipeline"]],
    ["q=registrar", ["Renew the domain"]],
    ["q=atlas+rotate", ["Rotate keys"]],
    ["due=overdue", ["Rotate keys", "Vendor answer"]],
    ["due=today", ["Draft the notes"]],
    ["due=week", ["Draft the notes", "Plan the week"]],
    ["due=none", ["Run the checks", "Renew the domain"]],
    ["status=done&closed=7d", ["Ship it"]],
    ["status=closed&closed=30d", ["Ship it", "Second pipeline"]],
    ["label=ops", ["Rotate keys", "Plan the week"]],
    ["only=planned", ["Plan the week"]],
    ["owner=agent&status=todo&only=ready", ["Run the checks"]],
  ];
  for (const [q, titles] of query) assert.deepEqual([listed(q).sort(), draw(q).count], [[...titles].sort(), `${titles.length} of 9`], q);
  assert.equal(draw("status=all").count, "9 of 9");
  // Which project a file that can't be read belongs to is not known: no filter counts it, and the page names it instead.
  for (const q of ["project=none", "project=ATLAS", "owner=me", "status=doing", "due=none", "view=board&owner=me"]) assert.match(draw(q).html, /1 task file can&#x27;t be read: content\/tasks\/T-0008-notes\.md.*Git conflict/s, q);
  for (const q of ["", "q=rotate", "status=all", "sort=title"]) assert.doesNotMatch(draw(q).html, /task file can/, q);
  assert.deepEqual(draw("status=doing,waiting&project=ATLAS,none").chosen, ["Project: ATLAS, No project", "Owner: All", "Status: Doing, Waiting", "Sort: Due date"]);
  assert.match(draw("status=doing,waiting").html, /<button [^>]*title="Doing, Waiting"[^>]*aria-label="Status"/); // several can be too long for the button

  // What has no control says what it is, and can be taken away.
  assert.deepEqual(draw("due=overdue&label=ops").chips, ["Due: overdue", "Label: ops"]);
  assert.deepEqual([draw("status=done").chosen[2], draw("status=closed").chosen[2]], ["Status: Done", "Status: Closed"]);
  assert.deepEqual(draw("status=done&closed=14d").chips, ["Closed: last 14 days"]);
  assert.deepEqual([draw("only=ready").chips, draw("project=ATLAS").chips], [["Only: ready for an agent"], []]);

  // Groups.
  assert.deepEqual(draw("group=status&status=all").groups, ["Can't be read · 1", "To do · 4", "Doing · 1", "Waiting · 1", "Done · 1", "Dropped · 1"]);
  assert.deepEqual(draw("group=priority").groups, ["Can't be read · 1", "P1 (urgent) · 1", "P2 · 1", "No priority · 4"]);
  assert.deepEqual(draw("group=owner").groups, ["Can't be read · 1", "Me · 4", "Agent · 2"]);
  assert.deepEqual(draw("group=none").groups, []);
  // Under a status filter a header counts the rows it shows: they need not be open ones.
  assert.deepEqual(["status=closed", "status=doing", "status=all&project=ATLAS"].map((q) => draw(`group=project&${q}`).groups), [["ATLAS · 2"], ["ATLAS · 1"], ["ATLAS · 5"]]);

  // More than one page of rows, and a link to a task far down: its row is there.
  const many = Array.from({ length: 130 }, (_, i) => task(`Task ${i}`, "todo", { project: i < 70 ? "ATLAS" : "HOME", due: `2027-01-${String(1 + (i % 28)).padStart(2, "0")}` }));
  const long = draw("group=project", many);
  assert.deepEqual([long.rows.length, long.count, long.groups], [50, "130 of 130", ["ATLAS · 70"]]);
  const last = many[69]!;
  const linked = draw(`group=none&sort=title&task=${last.id}`, many);
  assert.ok(linked.rows.some((r) => r.includes("data-selected") && r.includes(last.id)) || linked.html.includes(`${last.id}</`), "the open task's row is drawn");
  assert.deepEqual([linked.rows.length % 50, linked.count], [0, "130 of 130"]);

  // Nothing at all, nothing found, and settings that were ignored.
  assert.match(draw("", []).html, /No tasks yet.*<button[^>]*>.*Create task/s);
  assert.match(draw("q=zzz").html, /No tasks match these filters.*Clear filters/s);
  assert.match(draw("", ROWS, { problems: [{ text: "The task settings can't be read", name: "content/tasks/settings.yaml", reason: "line 2" }] }).html, /task settings can(&#x27;|')t be read[\s\S]*settings\.yaml[\s\S]*line 2/);
  // By due date: what is late, then the next seven days, whatever the project.
  for (const q of ["", "group=due", "group=due&sort=title"]) assert.deepEqual(draw(q, late).groups, ["Can't be read · 1", "Overdue · 4", "This week · 2", "No date · 2"], q);
  assert.deepEqual(draw("group=due&status=all", [...late, task("Next year", "todo", { due: "2027-01-10" })]).groups, ["Can't be read · 1", "Overdue · 4", "This week · 2", "Later · 1", "No date · 2", "Closed · 2"]);
  // The views are links to the same list, and today's date is marked.
  const views = (query: string) => [...draw(query).html.matchAll(/<a ([^>]*)>(?:<svg.*?<\/svg>)(List|Board)</g)].map(([, tag, name]) => [name, /href="([^"]*)"/.exec(tag!)![1]!.replaceAll("&amp;", "&"), tag!.includes('aria-current="page"')]);
  assert.deepEqual(views("owner=me"), [["List", "/tasks?owner=me", true], ["Board", "/tasks?owner=me&view=board", false]]);
  assert.deepEqual(views("view=board&group=owner"), [["List", "/tasks", false], ["Board", "/tasks?view=board", true]]);
  const dated = ROWS.map((t) => (t.title === "Plan the week" ? { ...t, due: TODAY } : t));
  assert.equal(draw("", dated).html.match(/dodd-row-today/g)?.length, 2);
  // The board draws the same found tasks as cards and says its own counts. Its columns are its groups: another one in the address changes nothing.
  const board = draw("view=board&owner=agent");
  const columns = (html: string) => [...html.matchAll(/data-part="name" dir="auto">([^<]*)<\/h2>.*?data-part="count">(\d+)</g)].map(([, name, n]) => `${name} · ${n}`);
  assert.deepEqual([/ of 9</.test(board.html), board.rows.length, columns(board.html), board.chosen[2]], [false, 0, ["To do · 1", "Doing · 1", "Blocked · 0", "Waiting · 0", "Done · 0"], "Status: All"]);
  const all = draw("view=board&group=owner&task=T-0001");
  assert.deepEqual(columns(all.html), ["To do · 4", "Doing · 1", "Blocked · 0", "Waiting · 1", "Done · 1"]);
  assert.deepEqual([...all.html.matchAll(/aria-label="Move ([^"]*)"/g)].map((m) => m[1]).sort(), ["ATLAS-1", "T-0003", "T-0004", "T-0006", "T-0007"], "an agent's card has no handle");
  assert.equal(all.html.match(/aria-label="Read-only"/g)?.length, 2);
  assert.match(all.html, /data-card="T-0001"[^>]*data-selected="true"/);
  assert.match(all.html, /Not on the board: .*href="\/tasks\?status=dropped"[^>]*>(?:<[^>]*>)*1 with the status Dropped</s);
  assert.match(all.html, /1 task file can&#x27;t be read: content\/tasks\/T-0008-notes\.md/, "it has no column");

  // On a project's own page: the rows of ?project=, counted inside the project, without its filter and its groups.
  const own = (query = "", rows = ROWS.filter((t) => !t.broken), over = {}) => draw(`tab=tasks${query && `&${query}`}`, rows, over, "ATLAS");
  for (const q of ["", "status=all", "owner=agent", "q=rotate", "due=overdue", "status=done&closed=7d", "sort=title", "group=owner", "group=project"]) assert.deepEqual([...own(q).titles].sort(), draw(`${q}&project=ATLAS`).titles.sort(), q);
  assert.deepEqual([own().count, own().chosen, own().groups, own("group=project").groups], ["3 of 5", ["Owner: All", "Status: Open", "Sort: Due date"], [], []]);
  assert.deepEqual(own("group=owner").groups, ["Me · 2", "Agent · 1"]);
  assert.deepEqual([own("due=overdue").chips, own("project=HOME").count], [["Due: overdue"], "3 of 5"], "another project in the address changes nothing");
  assert.deepEqual(columns(own("view=board").html), ["To do · 1", "Doing · 1", "Blocked · 0", "Waiting · 1", "Done · 1"]);
  assert.match(own("view=board").html, /Not on the board: .*href="\/projects\/ATLAS\?tab=tasks&amp;status=dropped"/s);
  assert.doesNotMatch(own("view=board").html, /None found/, "the tab is no filter");
  // Nothing there, nothing that matches, and only closed ones are three sentences.
  assert.match(own("", ROWS.filter((t) => t.project === "HOME")).html, /No tasks yet.*Create task/s);
  // A file that can't be read and may be this project's is named, and then nobody says that there are none.
  const lost = own("", [], { partial: [{ name: "ATLAS-8", reason: "content/tasks/T-0008.md can't be read: it is cut off", item: true }] }).html;
  assert.match(lost, /1 task can&#x27;t be read: ATLAS-8/);
  assert.doesNotMatch(lost, /No tasks/);
  assert.match(own("q=zzz").html, /No tasks match these filters.*Clear filters/s);
  assert.match(own("", ROWS.filter((t) => t.title === "Ship it")).html, /No tasks match these filters.*Show all tasks/s);
});
