// @selftest react-server
// Self-test: the project pages (G2a, G2b; contract U6-U8). The loader reads a disposable workspace with
// three kinds of project (a manifest, a legacy task-settings row, a manifest that does not validate); the
// a read writes nothing; the list's numbers are those of Tasks. The markup of the list is projects-list.selftest.ts.
// Run: node --conditions=react-server --import tsx scripts/project-hub.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-project-hub-")));
process.env.DODD_HOME = root;
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
/** Every file under the workspace, with its hash: a page read must leave this unchanged. */
const snapshot = () => {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else out.push(`${path.relative(root, f)}:${createHash("sha256").update(fs.readFileSync(f)).digest("hex")}`);
    }
  };
  walk(root);
  return out.sort().join("\n");
};

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/projects/atlas/project.yaml", [
    "version: 1", "key: ATL", "name: Atlas deployment platform with a deliberately long display name", "kind: software",
    "purpose: Deployment reliability and recovery readiness.", "branding:", '  accent: "#f3b15d"',
    "repos:", "  - { id: atlas-core, remote: acme/atlas-core }", "  - { id: atlas-infra, remote: acme/atlas-infra }", "",
  ].join("\n"));
  put("content/projects/ledger/project.yaml", "version: 1\nkey: LDG\nname: Ledger\nstatus: paused\n");
  put("content/projects/broken/project.yaml", "version: 1\nkey: BRK\nname: Broken\nbranding:\n  accent: red\n");
  put("content/tasks/settings.yaml", "projects:\n  - { key: WEB, name: Website, description: A legacy row with no manifest }\n");
  const { openTaskStore, askDecision } = await import("@dodd/tasks");
  const store = openTaskStore({ contentDir: path.join(root, "content"), stateDir: path.join(root, ".dodd") });
  const tasks = Array.from({ length: 15 }, (_, i) => store.create({
    title: `Provider health checks: verify the staging rollback dry-run before the maintenance window opens (${i + 1})`,
    project: ["ATL", "ATL", "LDG", "WEB", undefined][i % 5], status: i % 4 === 3 ? "done" : "todo", ...(i % 6 === 0 ? { due: "2020-01-01" } : {}),
  }, "Notes.\n"));
  // Due today, under a former name, and under the project whose file is not valid.
  store.create({ title: "Call the provider", project: "ATL", status: "todo", due: new Date().toLocaleDateString("sv") }, "Notes.\n");
  put("content/tasks/T-0900-broken.md", "---\nid: T-0900\ntitle: Under the broken project\nstatus: todo\nowner: me\nproject: brk\n---\n");
  // A free-text label no project claims: the store keeps it as typed, and the Tasks page still counts the task (V60-22).
  const stray = store.create({ title: "Side work under a label no project claims", project: "side-project", status: "todo" }, "Notes.\n");
  put("content/missions/2026-12-01-hardening/README.md", '---\ntype: mission\nschema_version: 1\nstatus: active\ncreated: "2026-12-01"\npriority: P1\ntags: []\nproject: ATL\n---\n\n# Mission: Deployment hardening\n\n## Objective\n\nHarden.\n');
  // A task-settings-only project (WEB) with a mission and a recorded session of its own.
  put("content/missions/2026-12-02-site/README.md", '---\ntype: mission\nschema_version: 1\nstatus: active\ncreated: "2026-12-02"\npriority: P1\ntags: []\nproject: WEB\n---\n\n# Mission: Relaunch the site\n\n## Objective\n\nShip.\n');
  put("content/missions/2026-12-02-site/sessions/2026-12-03-first-pass/summary.md", '---\nschema: 3\ntitle: "Session: First pass on the site"\ndate: "2026-12-03"\n---\n\n# First pass\n\nDone.\n');
  askDecision(path.join(root, ".dodd"), { question: "Approve the evidence retention policy?", options: ["yes", "no"], asked_by: { kind: "task", ref: tasks[0].id } }, { resolveTask: (ref: string) => store.get(ref)?.id ?? null });

  const { loadProjects } = await import("../lib/data/projects");
  const { buildProjects } = await import("../lib/projects-model");
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { loadProjectsPage, projectState, projectWeight } = await import("../lib/pages/projects");
  const { resolveNav, activeDestinationId } = await import("../lib/nav");

  let passed = 0;
  const failed: string[] = [];
  const check = async (name: string, fn: () => void | Promise<void>) => {
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  FAIL  ${name}\n${String((err as Error)?.stack ?? err).split("\n").slice(0, 12).join("\n")}`);
    }
  };

  const before = snapshot();
  const read = await loadProjects();
  assert.ok(read.ok);
  const { detail, ...model } = (read as Extract<typeof read, { ok: true }>).model;

  await check("U6/U7: a manifest, a task-settings row and a project with no manifest are listed; the invalid file is named, the rest load", () => {
    assert.deepEqual(model.projects.map((p) => [p.key, p.source]).sort(), [["ATL", "manifest"], ["LDG", "manifest"], ["WEB", "tasks"]]);
    assert.deepEqual(model.invalid.map((i) => i.file), ["content/projects/broken/project.yaml"]);
    assert.deepEqual(model.invalid.map((i) => [i.key, i.open]), [["BRK", 1]], "its open task is named with it, not as an unknown label");
    const atlas = model.projects.find((p) => p.key === "ATL")!;
    assert.deepEqual([atlas.open, atlas.closed, atlas.late, atlas.questions, atlas.accent], [6, 1, 2, 1, "#f3b15d"]);
    assert.deepEqual(atlas.repos, ["atlas-core", "atlas-infra"]);
    assert.deepEqual(atlas.missions.map((m) => m.title), ["Deployment hardening"]);
    assert.equal(model.projects.find((p) => p.key === "LDG")!.status, "paused");
    assert.equal(model.projects.find((p) => p.key === "WEB")!.status, "active", "a row with no manifest counts as active");
    assert.equal(model.unassigned, 3, "tasks with no project");
  });

  await check("the list says the numbers of Tasks and of the project's page, and every open task is in one of them", async () => {
    const { countScope, inProject, projectKeyOfChoices } = await import("@dodd/tasks/selectors");
    const { projectChoices, workspaceToday } = await import("../lib/data/tasks");
    const all = store.list();
    const projectOf = projectKeyOfChoices(projectChoices(all)); // as the Tasks page does it in the browser
    const inTasks = (filter: { project?: string; unfiled?: boolean }) => (["open", "overdue", "due-today"] as const).map((s) => countScope(all.filter((t) => inProject(t, filter, projectOf)), s, workspaceToday()));
    const view = await loadProjectsPage();
    assert.equal(view.error, undefined);
    for (const p of view.rows) {
      assert.deepEqual([p.open, p.overdue, p.dueToday], inTasks({ project: p.key }), p.key);
      const page = detail(p.key)!;
      assert.deepEqual([p.open, p.overdue, p.decisions], [page.open, page.late, page.questions], p.key);
    }
    assert.equal(view.rows.find((p) => p.key === "ATL")!.dueToday, 1);
    assert.equal(view.counts.unfiled, inTasks({ unfiled: true })[0]);
    assert.deepEqual(view.labels, [{ label: "side-project", open: 1 }], "a label no project claims is counted, not dropped");
    assert.equal(view.labels[0]!.open, inTasks({ project: "side-project" })[0]);
    assert.deepEqual(view.partial.map((p) => [p.name, p.item, p.reason.includes("content/projects/broken/project.yaml")]), [["BRK", true, true]]);
    const sum = view.rows.reduce((n, p) => n + p.open, 0) + view.counts.unfiled! + view.labels[0]!.open + model.invalid[0]!.open;
    assert.equal(sum, countScope(all, "open"));
  });

  await check("one request reads each task file once", async () => {
    // The store does not read a file again that has been unchanged for two seconds, so after a slow start it would read
    // none here. With a date ahead of now it reads every file each time it is asked. The Library's own reading of the
    // new dates comes first, so only the store is counted.
    const { bumpContentGeneration } = await import("../lib/content-watch");
    const ahead = new Date(Date.now() + 3_600_000);
    for (const t of store.list()) fs.utimesSync(path.join(root, "content", t.path), ahead, ahead);
    bumpContentGeneration();
    await loadProjects();
    const real = fs.readFileSync;
    const seen = new Map<string, number>();
    fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...rest: []) => {
      const name = path.basename(String(file));
      if (/^T-\d+/.test(name)) seen.set(name, (seen.get(name) ?? 0) + 1);
      return real(file, ...rest);
    }) as typeof fs.readFileSync;
    syncBuiltinESMExports();
    await loadProjectsPage();
    fs.readFileSync = real;
    syncBuiltinESMExports();
    assert.equal(seen.size, store.list().length);
    assert.deepEqual([...new Set(seen.values())], [1]);
  });

  await check("how a project stands follows one rule, and what is not known is not called quiet", () => {
    const today = "2026-12-15";
    const at = (iso: string) => Date.parse(iso);
    const state = (over: object) => projectState({ status: "active", overdue: 0, dueToday: 0, decisions: 0, lastActivity: null, ...over }, today, "UTC");
    assert.equal(state({ decisions: 1 }), "Needs attention");
    assert.equal(state({ overdue: 1, decisions: null }), "Needs attention");
    assert.equal(state({ decisions: null, dueToday: 1 }), "Unknown");
    assert.equal(state({ dueToday: 1 }), "On track");
    assert.equal(state({ lastActivity: at("2026-12-14T00:10:00Z") }), "On track", "changed yesterday");
    assert.equal(state({ lastActivity: at("2026-12-13T23:50:00Z") }), "Quiet", "changed the day before");
    assert.equal(projectState({ status: "active", overdue: 0, dueToday: 0, decisions: 0, lastActivity: at("2026-12-13T23:50:00Z") }, today, "Asia/Tokyo"), "On track", "the day is the workspace's");
    assert.equal(state({}), "Quiet");
    assert.deepEqual([state({ status: "paused", overdue: 3 }), state({ status: "archived", decisions: 1 })], ["Paused", "Archived"]);
    assert.deepEqual([state({ tasksUnread: true, dueToday: 1 }), state({ tasksUnread: true, overdue: 1 })], ["Unknown", "Needs attention"]);
    assert.deepEqual([state({ activityUnread: true }), state({ activityUnread: true, dueToday: 1 })], ["Unknown", "On track"]);
    const weight = (decisions: number | null, overdue: number, dueToday: number) => projectWeight({ status: "active", decisions, overdue, dueToday, lastActivity: null });
    assert.deepEqual([weight(1, 0, 0), weight(0, 1, 0), weight(0, 0, 1), weight(2, 3, 4), weight(null, 1, 0)], [3, 2, 1, 16, 2]);
  });

  await check("decisions that can't be read are no number, and no project is called quiet for it", async () => {
    const real = path.join(root, ".dodd", "decisions");
    fs.renameSync(real, `${real}-away`);
    fs.writeFileSync(real, "not a folder");
    const view = await loadProjectsPage();
    fs.rmSync(real);
    fs.renameSync(`${real}-away`, real);
    assert.ok(view.rows.every((p) => p.decisions === null && ["Needs attention", "Unknown", "Paused"].includes(p.state)), JSON.stringify(view.rows.map((p) => p.state)));
    assert.equal(view.counts.attention, null);
    assert.match(view.partial.find((p) => p.name === "Decisions")!.reason, /^Which decisions wait for you is not known\. Check the folder \.dodd\/decisions, then retry\. The system says: ./);
  });

  await check("a key that two project files share: nothing is listed, and both files are named", async () => {
    put("content/projects/twin/project.yaml", 'version: 1\nkey: "ATL" # copied\nname: Twin\n');
    const view = await loadProjectsPage();
    fs.rmSync(path.join(root, "content/projects/twin"), { recursive: true });
    assert.deepEqual([view.rows, view.error?.reason], [[], "content/projects/atlas/project.yaml and content/projects/twin/project.yaml use the same key, ATL. Give each project a key of its own, then retry."]);
  });

  await check("a task file that can't be read is named, is no task without a project, and its project is not called quiet", async () => {
    put("content/projects/solo/project.yaml", "version: 1\nkey: SOLO\nname: Solo\n");
    const file = "content/tasks/T-0901-late.md";
    const task = (labels: string) => `---\nid: T-0901\nkey: SOLO-1\ntitle: Late\nstatus: todo\nowner: me\nproject: SOLO\ndue: "2020-01-01"\nlabels: ${labels}\n---\n`;
    const solo = async () => {
      const view = await loadProjectsPage();
      const { open, overdue, state } = view.rows.find((p) => p.key === "SOLO")!;
      return { view, is: [open, overdue, state] };
    };
    put(file, task("[a]"));
    const good = await solo();
    assert.deepEqual(good.is, [1, 1, "Needs attention"]);
    put(file, task("[a"));
    const { view, is } = await solo();
    assert.deepEqual(is, [0, 0, "Unknown"]);
    assert.equal(view.counts.unfiled, good.view.counts.unfiled);
    assert.equal(view.counts.attention, null, "one more may need attention");
    const named = view.partial.find((p) => p.name === "Task T-0901");
    assert.ok(named?.reason.startsWith(`${file} can't be read: `) && named.reason.endsWith("Correct the file, then retry."), JSON.stringify(view.partial));
    assert.equal(view.partial.length, good.view.partial.length + 1);
    fs.rmSync(path.join(root, file));
    fs.rmSync(path.join(root, "content/projects/solo"), { recursive: true });
  });

  await check("with task settings that can't be used, no label is called unknown, and the alert says what that does to the numbers", async () => {
    const file = path.join(root, "content/tasks/settings.yaml");
    const was = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, "projects: [\n");
    const view = await loadProjectsPage();
    fs.writeFileSync(file, was);
    assert.deepEqual(view.labels, []);
    assert.match(view.partial.find((p) => p.name === "Task settings")!.reason, /^content\/tasks\/settings\.yaml can't be used: .*numbers can be too high/);
  });

  await check("U8: a project's detail, and no detail for an unknown key", () => {
    const d = detail("ATL")!;
    assert.equal(d.openTasks.length, 6);
    assert.equal(d.recentClosed.length, 1);
    assert.equal(d.questionList.length, 1);
    assert.match(d.openTasks[0].title, /Provider health checks/);
    assert.ok(d.revision, "a manifest project carries its revision");
    assert.equal(detail("WEB")!.revision, undefined);
    assert.equal(detail("ZZZ"), null);
    assert.equal(detail("atl"), null, "keys are exact");
  });

  await check("Recent work holds tasks, missions and sessions, newest first, for a project with no manifest too", () => {
    const web = detail("WEB")!;
    assert.equal(web.source, "tasks");
    assert.deepEqual([...new Set(web.recent.map((r) => r.kind))].sort(), ["mission", "session", "task"]);
    assert.ok(web.recent.every((r, i) => i === 0 || web.recent[i - 1].when >= r.when), "newest first");
    const mission = web.recent.find((r) => r.kind === "mission")!;
    const session = web.recent.find((r) => r.kind === "session")!;
    assert.equal(mission.title, "Relaunch the site");
    assert.equal(session.title, "First pass on the site");
    assert.match(session.meta, /^Session · site · /);
    assert.match(session.href, /^\/library\?item=missions%2F2026-12-02-site%2Fsessions/);
    assert.equal(new Date(mission.when).toISOString().slice(0, 7), "2026-12", "the day the mission was recorded for, not the date of its file");
    assert.deepEqual([...new Set(detail("ATL")!.recent.map((r) => r.kind))], ["task"], "seven tasks of today come before a mission of December 1, also when its file is new");
  });

  await check("a page read writes nothing", () => {
    detail("ATL");
    assert.equal(snapshot(), before);
  });

  await check("the empty workspace has no projects and no failure", () => {
    const empty = buildProjects({ manifests: [], invalid: [], settingsProjects: [], tasks: [], projectOf: () => null, statusLabels: {}, missions: [], sessions: [], questions: [], today: "2026-12-14" });
    assert.deepEqual([empty.projects, empty.invalid, empty.unassigned, empty.otherLabels], [[], [], 0, []]);
    assert.equal(empty.detail("ATL"), null);
  });

  await check("Projects is a destination of its own, and each project belongs to it", () => {
    const { destinations } = resolveNav();
    assert.deepEqual(destinations.find((d) => d.id === "work")!.children.map((c) => c.id).slice(0, 2), ["tasks", "missions"]);
    assert.equal(activeDestinationId(destinations, "/projects"), "projects");
    assert.equal(activeDestinationId(destinations, "/projects/ATL"), "projects");
  });

  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\nproject hub selftest: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
