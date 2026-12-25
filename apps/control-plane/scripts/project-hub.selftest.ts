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
import { pathToFileURL } from "node:url";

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
  put("dodd.config.yaml", "moduleRoots: [mods]\n");
  // An Inbound source that nothing here loads, as after each start of the dashboard. It says nothing about a project.
  put("mods/remote/dodd.module.yaml", "name: remote\ncontributes:\n  inbound:\n    - { id: pulls, label: Pull requests, reader: gh-search, renderer: github }\n");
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

  // The shared counter, with a switch to have it fail as a whole.
  const noCounter = { on: false };
  const counter = await import("../lib/data/counts");
  (globalThis as { doddCounter?: unknown }).doddCounter = { loadCounts: (now?: Date) => (noCounter.on ? Promise.reject(new Error("made up")) : counter.loadCounts(now)), loadOpenItems: counter.loadOpenItems, someRefused: counter.someRefused };
  const stubs = fs.mkdtempSync(path.join(tmpdir(), "dodd-project-hub-stub-"));
  const stub = path.join(stubs, "counts.cjs");
  fs.writeFileSync(stub, "module.exports = globalThis.doddCounter;\n");
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => (name === "@/lib/data/counts" ? { url: pathToFileURL(stub).href, shortCircuit: true } : next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context)) });
  const { loadProjects } = await import("../lib/data/projects");
  const { buildProjects } = await import("../lib/projects-model");
  const { attentionWords, loadProjectsPage, projectState, projectWeight } = await import("../lib/pages/projects");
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

  // The shared counter opens the run history and keeps its caches on its first read, as it does for every page's rail.
  await counter.loadCounts();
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
    // new dates comes first, so only the store is counted. The shared counter, which every page's rail asks too, reads
    // the store its own way: it is left out here.
    const { bumpContentGeneration } = await import("../lib/content-watch");
    const ahead = new Date(Date.now() + 3_600_000);
    for (const t of store.list()) fs.utimesSync(path.join(root, "content", t.path), ahead, ahead);
    bumpContentGeneration();
    noCounter.on = true;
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
    noCounter.on = false;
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

  await check("the line beside the title: how many need attention, that it may be more, and that none is known to", () => {
    const said = (attention: number | null, attentionAtLeast = attention) => attentionWords({ attention, attentionAtLeast });
    assert.deepEqual([said(0), said(1), said(3), said(null, 1), said(null, 0)], ["", "1 needs attention", "3 need attention", "1+ need attention", "none known to need attention"]);
  });
  await check("decisions that can't be read are no number, and no project is called quiet for it", async () => {
    const real = path.join(root, ".dodd", "decisions");
    // Node's folder watcher on Linux throws where nobody can catch it when a folder under it becomes a file.
    (await import("../lib/content-watch")).closeContentWatchers();
    fs.renameSync(real, `${real}-away`);
    fs.writeFileSync(real, "not a folder");
    const view = await loadProjectsPage();
    fs.rmSync(real);
    fs.renameSync(`${real}-away`, real);
    assert.ok(view.rows.every((p) => p.decisions === null && ["Needs attention", "Unknown", "Paused"].includes(p.state)), JSON.stringify(view.rows.map((p) => p.state)));
    assert.equal(view.counts.attention, null);
    assert.equal(view.counts.attentionAtLeast, view.rows.filter((p) => p.state === "Needs attention").length, "what is known is still counted");
    assert.ok(view.counts.attentionAtLeast! > 0);
    assert.match(view.partial.find((p) => p.name === "Decisions")!.reason, /^Which decisions wait for you is not known\. Check the folder \.dodd\/decisions, then retry\. The system says: ./);
  });

  // Before the checks below, which add files of their own.
  await check("a page read writes nothing", () => {
    detail("ATL");
    assert.equal(snapshot(), before);
  });

  // ---- what can't be read, and one state and one number for a project everywhere

  const { loadProjectFacts, loadProjectFigures, loadProjectMissions } = await import("../lib/pages/project");
  const { activationsFile } = await import("@dodd/lessons");
  const { observeCheck, requestsFile, stateFile } = await import("@dodd/activation");
  const { createProjectContextService } = await import("@dodd/project-context");
  const at = (rel: string) => path.join(root, rel);
  // While a project file is not valid the knowledge updates can't be read at all, so it is put aside for these checks.
  fs.renameSync(at("content/projects/broken"), at("broken-away"));
  // Two projects with nothing in them: what is said of them comes from what can't be read.
  put("content/projects/solo/project.yaml", "version: 1\nkey: SOLO\nname: Solo\n");
  put("content/projects/duo/project.yaml", "version: 1\nkey: DUO\nname: Duo\n");
  const listed = async () => {
    const view = await loadProjectsPage();
    assert.equal(view.error, undefined);
    const of = (key: string) => view.rows.find((p) => p.key === key)!;
    return { view, of, is: (key: string) => [of(key).decisions, of(key).state] };
  };
  /** The project's page says the state of the list, and the number of its header is the list's. All three pages: project-one-state.selftest.ts. */
  const samePage = async (...keys: string[]) => {
    const { of } = await listed();
    for (const key of keys) {
      assert.equal((await loadProjectFacts(key)).state, of(key).state, `the state of ${key}`);
      const { figures } = await loadProjectFigures(key);
      assert.deepEqual([of(key).decisions, Boolean(of(key).atLeast)], [figures!.waiting.now, figures!.waiting.partial], `the number of ${key}`);
    }
  };
  /** `fn` while the file or folder may not be opened. Where that can't be arranged (root, Windows), nothing is checked. */
  const shut = async (rel: string, fn: () => Promise<void>) => {
    const mode = fs.statSync(at(rel)).mode;
    fs.chmodSync(at(rel), 0);
    try {
      let open = true;
      try { if (fs.statSync(at(rel)).isDirectory()) fs.readdirSync(at(rel)); else fs.readFileSync(at(rel)); } catch { open = false; }
      if (open) console.log(`  --  ${rel} can't be shut here`);
      else await fn();
    } finally {
      fs.chmodSync(at(rel), mode);
    }
  };
  const ask = (question: string, ref: string, kind: "task" | "job" = "task") =>
    askDecision(path.join(root, ".dodd"), { question, options: ["yes", "no"], asked_by: { kind, ref } }, { resolveTask: (r: string) => store.get(r)?.id ?? null });
  /** The sources of the shared counter that miss something. */
  const missing = async () => (await counter.loadCounts()).unread.map((u) => u.source).sort();
  const named = (view: Awaited<ReturnType<typeof listed>>["view"], id: string) => view.partial.find((p) => p.name === `Question ${id}`)?.reason ?? "";

  await check("a question that can't be read: its project's number is not known, or of every project when the file can't say, and the file is named", async () => {
    const quiet = await listed();
    assert.deepEqual([quiet.is("SOLO"), quiet.is("DUO")], [[0, "Quiet"], [0, "Quiet"]]);
    assert.deepEqual(await missing(), ["inbound"]);
    assert.deepEqual(quiet.view.rows.filter((p) => p.atLeast), [], "a source that isn't loaded yet makes no project's number short");
    await samePage("SOLO", "DUO", "ATL");
    // Missing is empty: no folder, no question.
    fs.renameSync(at(".dodd/decisions"), at("decisions-away"));
    const none = await listed();
    assert.deepEqual([none.is("SOLO"), none.of("ATL").decisions, none.view.partial.some((p) => p.name.startsWith("Question"))], [[0, "Quiet"], 0, false]);
    fs.renameSync(at("decisions-away"), at(".dodd/decisions"));

    // A damaged file that can't say whose it is: any project could have asked it.
    put(".dodd/decisions/Q-damaged1.json", "{");
    const damaged = await listed();
    assert.deepEqual([damaged.is("SOLO"), damaged.is("DUO")], [[null, "Unknown"], [null, "Unknown"]]);
    assert.deepEqual([damaged.of("ATL").decisions, damaged.of("ATL").atLeast, damaged.of("ATL").state], [1, true, "Needs attention"], "what is known to wait is at least that");
    assert.match(named(damaged.view, "Q-damaged1"), /^\.dodd\/decisions\/Q-damaged1\.json can't be read: its file can't be read\./);
    assert.equal(damaged.view.counts.attention, null);
    await samePage("SOLO", "DUO", "ATL");
    fs.rmSync(at(".dodd/decisions/Q-damaged1.json"));

    // Not allowed is the same as damaged, never as missing.
    const hidden = ask("Hidden?", "nightly", "job");
    await shut(`.dodd/decisions/${hidden.id}.json`, async () => {
      const view = await listed();
      assert.deepEqual([view.is("SOLO"), view.is("DUO")], [[null, "Unknown"], [null, "Unknown"]]);
      assert.ok(named(view.view, hidden.id).includes(`.dodd/decisions/${hidden.id}.json`));
    });
    await shut(".dodd/decisions", async () => {
      const view = await listed();
      assert.deepEqual([view.is("SOLO"), view.of("ATL").decisions], [[null, "Unknown"], null]);
      assert.ok(view.view.partial.some((p) => p.name === "Decisions"));
    });

    // The question says who asked it, and only its answer is damaged: only the asker's project is concerned.
    const task = store.create({ title: "Old", project: "SOLO", status: "done" }, "Notes.\n");
    const own = ask("Which port?", task.id);
    put(`.dodd/decisions/${own.id}.revs/007`, "{");
    const one = await listed();
    assert.deepEqual([one.of("SOLO").decisions, one.of("DUO").decisions, one.of("DUO").state], [null, 0, "Quiet"]);
    assert.equal(one.view.counts.attention, null, "it may be one more");
    // A paused project needs no attention, whatever waits in it: the number is known.
    const solo = fs.readFileSync(at("content/projects/solo/project.yaml"), "utf8");
    put("content/projects/solo/project.yaml", `${solo}status: paused\n`);
    const paused = await listed();
    assert.deepEqual([paused.is("SOLO"), paused.view.counts.attention], [[null, "Paused"], one.view.counts.attentionAtLeast]);
    put("content/projects/solo/project.yaml", solo);
    assert.match(named(one.view, own.id), /its answer record is damaged/);
    await samePage("DUO");
    fs.rmSync(at(`.dodd/decisions/${own.id}.revs`), { recursive: true });
    fs.rmSync(at(`.dodd/decisions/${own.id}.json`));
    // A job's question belongs to no project.
    put(`.dodd/decisions/${hidden.id}.revs/007`, "{");
    const job = await listed();
    assert.deepEqual([job.of("SOLO").decisions, job.of("DUO").decisions], [0, 0]);
    assert.ok(named(job.view, hidden.id), "it is named all the same");
    fs.rmSync(at(`.dodd/decisions/${hidden.id}.revs`), { recursive: true });
    fs.rmSync(at(`.dodd/decisions/${hidden.id}.json`));
    fs.rmSync(path.join(root, "content", task.path));
  });

  await check("missions and sessions that can't be read are said, and no project is called quiet for it", async () => {
    const said = (view: Awaited<ReturnType<typeof listed>>["view"]) => view.partial.find((p) => p.name === "Missions and sessions")?.reason ?? "";
    const readme = "content/missions/2020-01-01-old/README.md";
    const log = "content/missions/2020-01-01-old/sessions/2020-01-02-once/summary.md";
    put(readme, '---\ntype: mission\nstatus: active\nproject: SOLO\n---\n\n# Old\n');
    put(log, '---\nschema: 3\ntitle: "Session: Once"\ndate: "2020-01-02"\n---\n\n# Once\n');
    const good = await listed();
    assert.deepEqual([said(good.view), good.of("DUO").state], ["", "Quiet"]);

    put(readme, "---\nstatus: [active\n---\n\n# Old\n");
    const damaged = await listed();
    assert.match(said(damaged.view), /^A project may have changed later than its last activity says\./, "the other missions still count");
    assert.ok(said(damaged.view).includes(readme), said(damaged.view));
    assert.equal(damaged.of("DUO").state, "Unknown", "whose mission it is isn't known");
    await samePage("DUO", "SOLO");
    put(readme, '---\ntype: mission\nstatus: active\nproject: SOLO\n---\n\n# Old\n');

    await shut(readme, async () => {
      const view = await listed();
      assert.ok(said(view.view).includes(readme), said(view.view));
      assert.equal(view.of("DUO").state, "Unknown");
      await samePage("DUO");
    });
    await shut(log, async () => {
      const view = await listed();
      assert.ok(said(view.view).includes(log), said(view.view));
      assert.deepEqual([view.of("SOLO").state, view.of("DUO").state], ["Unknown", "Quiet"], "the mission says whose the log is");
      // The other missions stay listed on the project's Missions tab.
      const tab = await loadProjectMissions("SOLO");
      assert.deepEqual([tab.error, tab.rows.map((m) => m.slug)], [undefined, ["2020-01-01-old"]]);
    });

    // A roadmap that is named by its title and can't be read whole: the Missions tab still says that checkpoints may be missing.
    put("content/roadmaps/half/roadmap.yaml", "title: Half of it\nstatus: active\n");
    put("content/roadmaps/half/streams/a.yaml", "phases: [");
    const half = (await loadProjectMissions("SOLO")).partial?.find((p) => p.name === "Half of it");
    assert.match(half?.reason ?? "", /content\/roadmaps\/half .*Checkpoints may be missing/);
    fs.rmSync(at("content/roadmaps/half"), { recursive: true });

    // Missing is empty: no missions folder, no alert.
    fs.renameSync(at("content/missions"), at("missions-away"));
    const none = await listed();
    assert.deepEqual([said(none.view), none.of("DUO").state], ["", "Quiet"]);
    fs.renameSync(at("missions-away"), at("content/missions"));
    fs.rmSync(at("content/missions/2020-01-01-old"), { recursive: true });
  });

  await check("a damaged task file whose project isn't known: the list says what the project's page says", async () => {
    put("content/tasks/T-0902-lost.md", "---\nid: T-0902\nlabels: [a\n---\n");
    const view = await listed();
    assert.deepEqual([view.of("SOLO").state, view.of("DUO").state], ["Unknown", "Unknown"]);
    await samePage("SOLO", "DUO", "ATL");
    fs.rmSync(at("content/tasks/T-0902-lost.md"));
  });

  await check("the number of a project is the shared counter's: everything that waits, not only questions", async () => {
    put("content/projects/solo/one.md", "# One\n");
    put("project-context.yaml", "version: 1\nsources:\n  - { id: one, path: projects/solo/one.md, owner: SOLO }\nprojects: {}\ndiscover: { frontmatter: false }\n");
    const service = createProjectContextService({ workspaceRoot: root });
    const digest = createHash("sha256").update(fs.readFileSync(at("content/projects/solo/one.md"), "utf8")).digest("hex");
    const update = service.proposeUpdate({ project: "SOLO", sourceId: "one", expectedDigest: digest, text: "# More\n", reason: "Says more" });
    const view = await listed();
    assert.deepEqual([view.is("SOLO"), view.is("DUO")], [[1, "Needs attention"], [0, "Quiet"]]);
    await samePage("SOLO", "DUO", "ATL");
    // Its project is gone: the update can only be declined, or isn't even that with a damaged receipt. Neither says anything about the projects that are there.
    fs.renameSync(at("content/projects/solo"), at("solo-away"));
    fs.renameSync(at("project-context.yaml"), at("context-away.yaml"));
    const left = await listed();
    assert.deepEqual(await missing(), ["inbound"]);
    const receipt = `.dodd/knowledge-updates/${update.id}.receipt.json`;
    put(receipt, "not a receipt");
    assert.deepEqual(await missing(), ["inbound", "update"]);
    assert.deepEqual([left.is("DUO"), left.of("DUO").atLeast, left.of("ATL").atLeast], [[0, "Quiet"], undefined, undefined]);
    assert.ok(!left.view.partial.some((p) => p.name === "Waiting on me"), JSON.stringify(left.view.partial));
    await samePage("DUO", "ATL");
    fs.rmSync(at(receipt));
    fs.renameSync(at("solo-away"), at("content/projects/solo"));
    fs.renameSync(at("context-away.yaml"), at("project-context.yaml"));
    service.declineUpdate({ project: "SOLO", proposalId: update.id, expected: service.getStoredUpdate({ project: "SOLO", proposalId: update.id }).digest });
    assert.deepEqual((await listed()).is("SOLO"), [0, "Quiet"]);

    // A store that holds nothing of a project is damaged: no project's number is short by it.
    put(".dodd/feedback/F-0123456789ab/report.json", "{");
    const feedback = await listed();
    assert.deepEqual(await missing(), ["feedback", "inbound"]);
    assert.deepEqual([feedback.is("DUO"), feedback.view.rows.filter((p) => p.atLeast)], [[0, "Quiet"], []]);
    await samePage("SOLO", "DUO", "ATL");
    fs.rmSync(at(".dodd/feedback"), { recursive: true });
    // The set of approved skills belongs to no project, so damaged it takes no project's number either.
    for (const file of [stateFile(root), activationsFile(root)]) fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(stateFile(root), "{");
    const skills = await listed();
    assert.ok((await missing()).includes("activation"));
    assert.deepEqual([skills.is("SOLO"), skills.is("DUO"), skills.view.partial.filter((p) => p.name === "Waiting on me")], [[0, "Quiet"], [0, "Quiet"], []]);
    await samePage("SOLO", "DUO", "ATL");
    // But it holds the apps and checks of projects, too: none found is not none for a project with an app, or whose check it names.
    put("content/projects/solo/app/index.html", "<p>Made up</p>\n");
    const app = await listed();
    assert.deepEqual([app.is("SOLO"), app.is("DUO")], [[null, "Unknown"], [0, "Quiet"]]);
    // Said once, above the rows, and not as something a retry could read.
    assert.equal(app.view.uncounted, true, JSON.stringify(app.view.partial));
    assert.ok(!app.view.partial.some((p) => /Activation is paused/.test(p.reason)), JSON.stringify(app.view.partial));
    assert.match((await loadProjectFigures("SOLO")).short.waiting, /^What waits for you can't be counted/);
    await samePage("SOLO", "DUO", "ATL");
    fs.rmSync(at("content/projects/solo/app"), { recursive: true });
    // Named in the record, also in lower case, or only in the requests beside a record that is empty.
    for (const record of ['{"groups":{"check:DUO/verify":', '{"groups":{"check:duo/verify":', ""]) {
      if (!record) observeCheck(root, { key: "check:DUO/verify", commands: [{ label: "verify", command: "pnpm test" }] });
      fs.writeFileSync(stateFile(root), record);
      const check = await listed();
      assert.deepEqual([check.is("SOLO"), check.is("DUO")], [[0, "Quiet"], [null, "Unknown"]], record || "empty");
      await samePage("SOLO", "DUO");
    }
    // Both of them damaged: a check that waits stands only in the requests, so it may be any project's.
    fs.writeFileSync(requestsFile(root), "{");
    assert.deepEqual((await listed()).is("SOLO"), [null, "Unknown"]);
    fs.rmSync(requestsFile(root));
    // Where it can't even be opened, nobody knows whose it names.
    fs.rmSync(stateFile(root));
    fs.mkdirSync(stateFile(root));
    assert.deepEqual((await listed()).is("SOLO"), [null, "Unknown"]);
    await samePage("SOLO", "DUO");
    fs.rmdirSync(stateFile(root));

    // The counter itself can't be read: no number, never 0.
    noCounter.on = true;
    try {
      const gone = await listed();
      assert.ok(gone.view.rows.every((p) => p.decisions === null), JSON.stringify(gone.view.rows.map((p) => p.decisions)));
      assert.deepEqual([gone.of("SOLO").state, gone.of("ATL").state], ["Unknown", "Needs attention"]);
      assert.equal(gone.view.counts.attention, null);
      assert.match(gone.view.partial.find((p) => p.name === "Waiting on me")!.reason, /can't be read/);
    } finally {
      noCounter.on = false;
    }
  });
  await check("with a project file that is not valid, the updates that wait are not known, so no project is said to have none", async () => {
    fs.renameSync(at("broken-away"), at("content/projects/broken"));
    const { is, view } = await listed();
    assert.deepEqual(is("DUO"), [null, "Unknown"]);
    assert.ok(view.partial.some((p) => p.name === "Waiting on me"), JSON.stringify(view.partial));
    await samePage("DUO");
  });
  if (fs.existsSync(at("broken-away"))) fs.renameSync(at("broken-away"), at("content/projects/broken"));
  fs.rmSync(at("project-context.yaml"));
  fs.rmSync(at("content/projects/solo"), { recursive: true });
  fs.rmSync(at("content/projects/duo"), { recursive: true });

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

  // The counter opened the run history. Windows deletes no folder with an open file in it.
  (await import("../lib/jobs")).getJobsService().close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  fs.rmSync(stubs, { recursive: true, force: true });
  console.log(`\nproject hub selftest: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
