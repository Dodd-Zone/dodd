// @selftest react-server, slow
// What the page of one project reads (lib/pages/project.ts), on a made-up workspace: which project it is, its state, repositories,
// numbers, ties and missions, the parts of its Overview, never those of another project, and each source missing, damaged and not allowed: only "missing" may look
// empty. Every answer is a read in a child process of this file; "not allowed" is ops/scripts/lib/fault-preload.mjs.
// What is drawn of it: e2e/specs/38-project-page.spec.mjs.
// A read starts a process, so a few copies of this file share the checks out, each with a workspace of its own: a copy takes
// the next check that no other one has taken.
//
//   node --conditions=react-server --import tsx scripts/project-page.selftest.ts
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The child's part: the project it is asked for. */
const ASKED = process.env.PROJECT_PAGE_ASK;
/** A copy's part: the folder where the copies mark the checks they take. */
const CLAIMS = process.env.PROJECT_PAGE_CLAIMS;
const workspace = ASKED ? process.env.DODD_HOME! : fs.mkdtempSync(path.join(tmpdir(), "dodd-project-page-"));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_WORKSPACE", "DODD_STAGING", "DODD_GH_ACCOUNTS"]) delete process.env[key];

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
};

// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

let passed = 0, failed = 0, checks = 0;
const check = async (name: string, fn: () => unknown) => {
  const mine = checks++;
  try {
    if (CLAIMS) fs.writeFileSync(path.join(CLAIMS, String(mine)), "", { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return;
    throw error;
  }
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    process.exitCode = 1;
    console.log(`  FAIL  ${name}\n${(error as Error).message.split("\n").slice(0, 12).join("\n")}`);
  }
};

/** All that the page of `key` reads. */
async function read(key: string) {
  const { findProject, loadProjectFacts, loadProjectFigures, loadProjectMissions, loadProjectTies } = await import("../lib/pages/project");
  const { loadOverview } = await import("../app/projects/[key]/tabs/overview/load");
  const { loadTasksTab } = await import("../app/projects/[key]/tabs/tasks/load");
  const { loadMissionsPage } = await import("../lib/pages/missions");
  const { facts: values, missions: _shared, ...parts } = await loadOverview(key);
  const overview = { values: await values, roadmaps: await parts.roadmaps, tasks: await parts.tasks, worktrees: await parts.worktrees, activity: await parts.activity };
  return { tabs: { tasks: await loadTasksTab(key), missions: await loadProjectMissions(key), allMissions: await loadMissionsPage() }, found: findProject(key), overview, facts: await loadProjectFacts(key), figures: await loadProjectFigures(key), missions: await loadProjectMissions(key), ties: await loadProjectTies(key) };
}
type Answer = Awaited<ReturnType<typeof read>>;
const PARTS = ["facts", "figures", "missions", "ties"] as const;

const ONE = "2026-01-01-one", TWO = "2026-01-02-two", OTHER = "2026-01-03-other", LOOSE = "2026-01-04-loose";

async function main() {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n  - {key: CC, name: Coral, description: Only in the settings}\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\npurpose: What it is for\nrepos:\n  - {id: core, remote: Example/Atlas}\n  - {id: tools, remote: Example/Tools}\n  - {id: site, remote: Example/Site}\nui:\n  widgets:\n    - {id: lag, label: Lag, source: {file: lag.json}}\n    - {id: empty, label: Not yet, source: {file: empty.json}}\n");
  put("content/projects/beacon/project.yaml", "version: 1\nkey: BB\nname: Beacon\n");
  const here = at("repos/core");
  fs.mkdirSync(here, { recursive: true });
  put(".dodd/machine.yaml", `version: 1\nprojects:\n  AA:\n    repos:\n      core: {base: ${JSON.stringify(here)}}\n      tools: {base: ${JSON.stringify(at("repos/gone"))}}\n`);
  const mission = (slug: string, project: string, status = "active") => put(`content/missions/${slug}/README.md`, `---\nstatus: ${status}\nproject: ${project}\n---\n\n# The mission ${slug.slice(11)}\n`);
  put("content/projects/atlas/_local/widgets/lag.json", { value: 1.8, unit: "days", label: "Settlement lag", updatedAt: "2026-01-03T06:00:00Z" });
  mission(ONE, "AA");
  mission(TWO, "AA", "on-hold");
  mission(OTHER, "BB");
  mission(LOOSE, "");
  put("content/roadmaps/plan/roadmap.json", { title: "Plan", project: "AA", status: "active" });
  const steps = (slug: string, ...status: string[]) => put(`content/roadmaps/plan/streams/${slug.slice(11)}.json`, { mission: slug, phases: [{ id: "1", title: "One", items: status.map((s, i) => ({ id: `${s}${i}`, title: s, status: s })) }] });
  steps(ONE, "done", "doing", "dropped");
  steps(OTHER, "todo");

  const tasks = await import("@dodd/tasks");
  const stateDir = at(".dodd"), store = tasks.openTaskStore({ contentDir: at("content"), stateDir });
  const late = store.create({ title: "Late", project: "AA", due: "2026-01-05", links: [`[[${ONE}]]`, `[[${LOOSE}]]`] });
  store.create({ title: "Open", project: "AA" });
  store.update(store.create({ title: "Finished", project: "AA" }).id, { status: "done" });
  store.update(store.create({ title: "Dropped", project: "AA" }).id, { status: "dropped" });
  const foreign = store.create({ title: "Elsewhere", project: "BB", links: [`[[${OTHER}]]`] });
  for (const task of [late, foreign]) tasks.askDecision(stateDir, { question: `About ${task.title}?`, options: ["Yes", "No"], asked_by: { kind: "task", ref: task.id } }, { resolveTask: tasks.taskResolver(store) });
  for (const [session, task] of [["agent-0001", late.id], ["agent-0002", foreign.id]] as const) {
    put(`.dodd/presence/${session}.json`, { session, harness: "claude-code", lastSeen: new Date().toISOString(), lastEvent: "tool", branch: "main", task });
  }

  put(`.dodd/activity/${new Date().toISOString().slice(0, 7)}.jsonl`, [["AA", late], ["BB", foreign]].map(([, t]) => JSON.stringify({ at: new Date().toISOString(), actor: "codex", via: "mcp", kind: "task.created", ref: (t as { id: string }).id, title: `${(t as { key: string }).key} ${(t as { title: string }).title}` })).join("\n") + "\n");

  const preload = new URL("../../../ops/scripts/lib/fault-preload.mjs", pathToFileURL(process.argv[1]!)).href;
  const ask = (key = "AA", faults: { op: string; match: string }[] = []): Answer => {
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, process.argv[1]!], {
      encoding: "utf8", windowsHide: true,
      env: { ...process.env, PROJECT_PAGE_ASK: key, DODD_FAULTS: JSON.stringify(faults.map((f) => ({ code: "EACCES", times: 10_000, op: f.op, match: at(f.match) }))) },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as Answer;
  };
  /** What an answer says went wrong, by part. */
  const wrong = (answer: Answer): Partial<Record<(typeof PARTS)[number], string[]>> => Object.fromEntries(PARTS.flatMap((part) => {
    const { error, partial } = answer[part];
    const names = [...(error ? [error.name] : []), ...partial.map((p) => p.name)];
    return names.length ? [[part, names]] : [];
  }));
  /** `rel` as `text` says while `fn` runs; null takes it away. */
  const changed = (rel: string, text: string | null, fn: () => void) => {
    const kept = `${workspace}-kept-${path.basename(path.dirname(rel))}`; // one inside another may hold a second file
    fs.renameSync(at(rel), kept);
    try {
      if (text !== null) fs.writeFileSync(at(rel), text);
      fn();
    } finally {
      fs.rmSync(at(rel), { recursive: true, force: true });
      fs.renameSync(kept, at(rel));
    }
  };

  const whole = ask();
  await check("the project, its state, its repositories and its numbers", () => {
    assert.deepEqual(wrong(whole), {});
    assert.ok("project" in whole.found);
    assert.deepEqual([whole.found.project.name, whole.found.project.purpose], ["Atlas", "What it is for"]);
    assert.deepEqual([whole.facts.state, whole.facts.missions], ["Needs attention", 1]);
    assert.ok(whole.facts.lastActivity);
    assert.deepEqual(whole.facts.repos.map((r) => [r.id, r.path, r.state]), [["core", here, "ok"], ["tools", at("repos/gone"), "missing"], ["site", null, "unset"]]);
    const { open, overdue, waiting, done } = whole.figures.figures!;
    assert.deepEqual([open.now, overdue.now, waiting.now], [2, 1, 1]);
    assert.deepEqual([done!.now, done!.before, done!.days.length], [1, 0, 14], "a dropped task isn't done");
  });
  await check("its missions with their checkpoints, and who works on what", () => {
    assert.deepEqual(whole.missions.rows.map((m) => [m.slug, m.status]).sort(), [[ONE, "active"], [TWO, "on-hold"]]);
    const progress = (slug: string) => whole.missions.rows.find((m) => m.slug === slug)!.progress;
    assert.deepEqual(progress(ONE), { total: 2, done: 1, running: 1, waiting: 0, blocked: 0 });
    assert.equal(progress(TWO).total, 0);
    assert.deepEqual([whole.ties.waiting.map((w) => w.title), whole.ties.working.map((a) => a.session)], [["About Late?"], ["agent-0001"]]);
    assert.deepEqual(Object.keys(whole.ties.missions).sort(), [ONE, LOOSE], "also of a mission without a project that one of its tasks names");
  });
  await check("the lists of its tabs: its own rows, all choices, and each source that can't be read", () => {
    const { tasks: list, missions } = whole.tabs;
    assert.deepEqual([list.rows.map((t) => t.title).sort(), list.partial, list.error ?? null], [["Dropped", "Finished", "Late", "Open"], [], null]);
    assert.deepEqual(list.projects.map((p) => p.value).sort(), ["AA", "BB", "CC"], "a new task can go to another project");
    assert.deepEqual([missions.rows.map((m) => [m.slug, m.project, typeof m.lastActivity]).sort(), missions.partial], [[[ONE, "AA", "string"], [TWO, "AA", "string"]], []]);
    assert.ok(missions.statuses.includes("complete"));
    // A file that can't be read is this project's only when its key doesn't say another one.
    put("content/tasks/T-9001-mine.md", "---\nid: [\n---\n");
    const named = (key: string) => ask(key).tabs.tasks.partial.map((p) => [p.name, p.item]);
    assert.deepEqual(named("AA"), [["T-9001", true]]);
    // A former key says whose it is, too.
    put("content/tasks/T-9001-mine.md", "---\nkey: OLDAA-4\nid: [\n---\n");
    changed("content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\naliases: [OLDAA]\n", () => assert.deepEqual([named("AA"), named("BB")], [[["OLDAA-4", true]], []]));
    fs.rmSync(at("content/tasks/T-9001-mine.md"));
    const shut = ask("AA", [{ op: "readdirSync", match: "content/tasks" }]);
    assert.match(shut.tabs.tasks.error?.reason ?? "", /content\/tasks can't be read/);
    assert.deepEqual([...new Set([...shut.facts.partial, ...shut.figures.partial].map((p) => p.name))], ["Tasks"], "the page calls it what the tab does, which says it then");
    // The missions are there without the tasks, as on the Missions page. What is missing is said once, above the tab.
    assert.deepEqual([shut.tabs.missions.rows.map((m) => m.slug).sort(), shut.tabs.missions.partial], [[ONE, TWO], []]);
    // A mission of no project belongs to the one whose `link` it is: in both lists, and in the number of the header.
    changed("content/tasks/settings.yaml", `projects:\n  - {key: AA, name: Atlas}\n  - {key: CC, name: Coral, link: missions/${LOOSE}}\n  - {key: BB, name: Beacon, link: missions/${ONE}}\n`, () => {
      const { tabs, facts } = ask("CC");
      assert.deepEqual([tabs.missions.rows.map((m) => m.slug), tabs.allMissions.rows.filter((m) => m.project === "CC").map((m) => m.slug), facts.missions], [[LOOSE], [LOOSE], 1]);
      assert.deepEqual(ask("BB").tabs.missions.rows.map((m) => m.slug), [OTHER], "one that names its project is that project's");
    });
    // A header that only the strict reader of the Missions page refuses: the tab names it as that page does, once.
    changed(`content/missions/${TWO}/README.md`, "---\nstatus: active\nproject: AA\ntags:\n\t- x\n---\n\n# Two\n", () => {
      const { missions: own, allMissions } = ask().tabs;
      assert.deepEqual([own.rows.map((m) => m.slug), own.partial.map((p) => p.name), allMissions.partial.map((p) => p.name)], [[ONE], [TWO], [TWO]]);
    });
    // The settings are damaged: one name for them, as on the Missions page, also beside the tasks of the Overview.
    changed("content/tasks/settings.yaml", "projects: [", () => {
      const { tabs, overview } = ask();
      assert.deepEqual([tabs.missions, overview.tasks].map(({ partial }) => partial.map((p) => p.name)), [["Task settings"], ["Task settings"]]);
    });
    assert.match(ask("AA", [{ op: "readdirSync", match: "content/missions" }]).tabs.missions.error?.reason ?? "", /content\/missions can't be read/);
    changed(`content/missions/${TWO}/README.md`, "---\nproject: [\n---\n", () => {
      const { rows, partial } = ask().tabs.missions;
      assert.deepEqual([rows.map((m) => m.slug), partial.map((p) => p.name)], [[ONE], [TWO]]);
    });
  });
  /** The missions of the project in its tab, which are those of the list of all, and as many as its header counts. All of them are active. */
  const counts = (key: string, faults: Parameters<typeof ask>[1] = []) => {
    const { tabs, facts } = ask(key, faults);
    const own = tabs.missions.rows.map((m) => m.slug);
    assert.deepEqual([tabs.allMissions.rows.filter((m) => m.project === key).map((m) => m.slug), facts.missions, facts.lostMissions], [own, own.length, tabs.missions.partial.filter((p) => p.item).length], key);
    return own;
  };
  const two = `content/missions/${TWO}/README.md`;
  const linked = (cc: string, dd: string) => `projects:\n  - {key: AA, name: Atlas}\n  - {key: CC, name: Coral, link: ${cc}}\n  - {key: DD, name: Delta, link: ${dd}}\n`;
  await check("a mission that is the `link` of two projects is one's, in the list and in the number", () =>
    changed("content/tasks/settings.yaml", linked(`missions/${LOOSE}`, `missions/${LOOSE}`), () => assert.deepEqual([counts("DD"), counts("CC")], [[LOOSE], []])));
  await check("a `link` with a slash before it says the same as without", () =>
    changed("content/tasks/settings.yaml", linked("missions/none", `/missions/${LOOSE}/`), () => assert.deepEqual(counts("DD"), [LOOSE])));
  await check("a header that only the Missions page's reader takes: the mission is listed and counted, and not also called unreadable", () =>
    changed(two, "---\nstatus: active\nproject: AA\nextra: !thing y\n---\n\n# Two\n", () => assert.deepEqual(counts("AA").sort(), [ONE, TWO])));
  await check("a header without its last line names no project, in the list and in the number", () =>
    changed(two, "---\nstatus: active\nproject: AA\n", () => assert.deepEqual(counts("AA"), [ONE])));
  await check("a mission that names its project by a former key stays with it while no task can be read", () =>
    changed("content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\naliases: [OLDAA]\n", () => changed(two, "---\nstatus: active\nproject: OLDAA\n---\n\n# Two\n", () =>
      assert.deepEqual(ask("AA", [{ op: "readdirSync", match: "content/tasks" }]).tabs.missions.rows.map((m) => m.slug).sort(), [ONE, TWO]))));
  await check("the parts of its Overview", () => {
    const { values, roadmaps, tasks: recent, worktrees, activity } = whole.overview;
    for (const [part, view] of Object.entries(whole.overview)) assert.deepEqual([view.error ?? null, view.partial], [null, []], part);
    assert.deepEqual(values.facts.map((f) => [f.label, f.state, f.value ?? null, f.unit ?? null]), [["Settlement lag", "ok", "1.8", "days"], ["Not yet", "none", null, null]]);
    assert.equal(values.feeds, null);
    assert.deepEqual(roadmaps.rows.map((r) => [r.slug, r.counts.done]), [["plan", 1]]);
    assert.deepEqual(recent.rows.map((t) => t.title).sort(), ["Dropped", "Finished", "Late", "Open"]);
    assert.equal(worktrees.worktrees, null, "no pack brings any");
    assert.deepEqual([activity.rows.length > 0, activity.rows.every((r) => !JSON.stringify(r).includes("BB"))], [true, true]);
  });
  await check("a source of the Overview that is damaged or shut is said in its own part only", () => {
    const parts = (answer: Answer) => Object.entries(answer.overview).flatMap(([part, { error, partial }]) => (error || partial.length ? [part] : []));
    changed("content/projects/atlas/_local/widgets/lag.json", "{", () => {
      const { values } = ask().overview;
      assert.deepEqual([values.facts[0]!.state, values.partial.map((p) => p.name)], ["invalid", ["Lag"]]);
    });
    // What the project says of a value comes along, also where it has none; and one without a value is not a damaged one.
    for (const [value, status, state] of [[41, "warn", "ok"], [0, "danger", "ok"], [false, "ok", "ok"], [null, "danger", "none"], [" ", undefined, "none"]] as const) {
      changed("content/projects/atlas/_local/widgets/lag.json", JSON.stringify({ value, status, updatedAt: "2026-01-03T06:00:00Z" }), () => {
        const { values } = ask().overview;
        assert.deepEqual([values.facts[0]!.state, values.facts[0]!.status, values.partial], [state, status, []], String(value));
      });
    }
    changed("content/roadmaps/plan/roadmap.json", "{", () => assert.deepEqual(parts(ask()), ["roadmaps"]));
    assert.deepEqual(parts(ask("AA", [{ op: "readdirSync", match: "content/roadmaps" }])), ["roadmaps"]);
    changed(".dodd/activity", null, () => assert.deepEqual([parts(ask()), ask().overview.activity.rows.filter((r) => r.type === "task")], [[], []]));
    assert.deepEqual(parts(ask("AA", [{ op: "readdirSync", match: ".dodd/activity" }])), ["activity"]);
    const shut = ask("AA", [{ op: "readdirSync", match: "content/tasks" }]);
    assert.ok(shut.overview.tasks.error, JSON.stringify(shut.overview.tasks));
    assert.deepEqual([shut.overview.values.error ?? null, shut.overview.roadmaps.error?.reason], [null, "The folder content/tasks can't be read. Check who may open it, then retry."], "the steps take their state from their tasks");
  });
  await check("a roadmap that has its project from a mission: named while that isn't known", () => {
    put("content/roadmaps/shared/roadmap.json", { title: "Shared", status: "active", missions: [ONE] });
    put("content/roadmaps/shared/streams/a.json", { phases: [{ id: "1", title: "One", items: [{ id: "a", title: "A", status: "doing" }] }] });
    const seen = ({ overview: { roadmaps } }: Answer) => [roadmaps.rows.map((r) => r.slug).sort(), roadmaps.partial.map((p) => p.name).filter((name) => name === "shared")];
    assert.deepEqual(seen(ask()), [["plan", "shared"], []]);
    const readme = `content/missions/${ONE}/README.md`;
    changed(readme, "---\nproject: [\n---\n", () => assert.deepEqual(seen(ask()), [["plan"], ["shared"]]));
    assert.deepEqual(seen(ask("AA", [{ op: "readFileSync", match: readme }])), [["plan"], ["shared"]]);
    changed("content/roadmaps/shared/streams/a.json", "{", () => assert.deepEqual(seen(ask()), [["plan"], ["shared"]]));
    fs.rmSync(at("content/roadmaps/shared"), { recursive: true });
  });
  await check("nothing of another project", () => {
    /** The names of all projects are choices of a new task; the rows are its own. */
    const said = ({ tabs, ...rest }: Answer) => JSON.stringify([rest, tabs.tasks.rows, tabs.missions]);
    assert.doesNotMatch(said(whole), /Beacon|Elsewhere|agent-0002|2026-01-03-other/);
    const other = ask("BB");
    assert.doesNotMatch(said(other), /Atlas|About Late|agent-0001|2026-01-01-one/);
    assert.deepEqual(other.missions.rows.map((m) => m.slug), [OTHER]);
  });
  await check("a project that only the settings know, and one that nobody knows", () => {
    const coral = ask("CC");
    assert.ok("project" in coral.found);
    assert.deepEqual([coral.found.project.name, coral.found.project.purpose, coral.found.project.record], ["Coral", "Only in the settings", null]);
    assert.deepEqual([wrong(coral), coral.facts.repos, coral.missions.rows, coral.figures.figures?.open.now], [{}, [], [], 0]);
    assert.deepEqual(ask("ZZ").found, { none: true });
  });

  await check("the project's file: without it the settings still know the project; damaged and not allowed say so", () => {
    changed("content/projects/atlas", null, () => assert.ok("project" in ask().found));
    changed("content/projects/atlas/project.yaml", "key: AA\nname: [", () => {
      const { found } = ask();
      assert.ok("unread" in found && found.unread.name.includes("atlas"), JSON.stringify(found));
      assert.ok("project" in ask("BB").found, "its neighbour stays");
    });
    for (const fault of [{ op: "readFileSync", match: "content/projects/atlas/project.yaml" }, { op: "readdirSync", match: "content/projects" }]) {
      const { found } = ask("AA", [fault]);
      assert.ok("unread" in found, `${fault.op}: ${JSON.stringify(found)}`);
    }
  });
  await check("a project without a file, and one whose file has the form of before", () => {
    const oldFile = (answer: Answer) => ("project" in answer.found ? answer.found.project.oldFile ?? null : "not found");
    assert.equal(oldFile(ask("CC")), null);
    fs.mkdirSync(at("content/projects/cedar"));
    put("content/projects/cedar/project.yaml", "project: CC\nname: Cedar\n");
    assert.equal(oldFile(ask("CC")), "content/projects/cedar/project.yaml");
    // The hint on Settings names what a project file needs. One word less, and the project can't be read at all.
    put("content/projects/cedar/project.yaml", "key: CC\nname: Cedar\n");
    assert.ok("unread" in ask("CC").found, "without its version");
    put("content/projects/cedar/project.yaml", "version: 1\nkey: CC\nname: Cedar\nrepos:\n  - {id: core, remote: example/core}\n");
    const { found } = ask("CC");
    assert.deepEqual("project" in found && [found.project.name, found.project.oldFile ?? null, found.project.repos.map((r) => r.id)], ["Cedar", null, ["core"]]);
    fs.rmSync(at("content/projects/cedar"), { recursive: true });
  });
  await check("the task settings: a project of theirs is not called gone while they can't be read", () => {
    const unread = (answer: Answer, what: string) => assert.ok("unread" in answer.found, `${what}: ${JSON.stringify(answer.found)}`);
    changed("content/tasks/settings.yaml", "projects: [", () => unread(ask("CC"), "damaged"));
    unread(ask("CC", [{ op: "readFileSync", match: "content/tasks/settings.yaml" }]), "the file is shut");
    unread(ask("CC", [{ op: "readdirSync", match: "content/tasks" }]), "the folder is shut");
  });
  await check("tasks: a damaged and a shut one are said, and no number is a plain one then", () => {
    const file = `content/tasks/${fs.readdirSync(at("content/tasks")).find((name) => name.startsWith(late.id))}`;
    const cut = (answer: Answer, what: string) => {
      const { figures, facts } = answer;
      assert.match(figures.short.tasks, /^1 task file can't be read$/, what);
      assert.equal(wrong(answer).figures, undefined, "the number says it, no alert");
      assert.ok(!figures.figures || figures.figures.open.partial || figures.figures.open.now === null, `${what}: ${JSON.stringify(figures.figures)}`);
      assert.ok(!["On track", "Quiet"].includes(facts.state), `${what}: ${facts.state}`);
    };
    changed(file, "---\nkey: [\n", () => cut(ask(), "damaged"));
    cut(ask("AA", [{ op: "readFileSync", match: file }]), "the file is shut");
    const shut = ask("AA", [{ op: "readdirSync", match: "content/tasks" }]);
    assert.deepEqual([shut.figures.figures, shut.facts.state], [null, "Unknown"]);
    assert.ok(wrong(shut).facts && wrong(shut).figures);
  });
  await check("missions: none is an empty list; a shut folder and a shut file are said", () => {
    changed("content/missions", null, () => {
      const none = ask();
      assert.deepEqual([none.missions.rows, none.missions.error ?? null, none.facts.missions], [[], null, 0]);
    });
    const shut = ask("AA", [{ op: "readdirSync", match: "content/missions" }]);
    assert.deepEqual([shut.missions.rows, shut.missions.error?.name, shut.facts.missions], [[], "Missions", null]);
    const file = `content/missions/${ONE}/README.md`;
    const lost = (answer: Answer) => assert.deepEqual([answer.missions.rows.map((m) => m.slug), answer.facts.missions, wrong(answer).missions, wrong(answer).facts], [[TWO], 0, [ONE], undefined]);
    assert.deepEqual([ask("AA", [{ op: "readFileSync", match: file }]).facts.lostMissions, whole.facts.lostMissions], [1, 0]);
    lost(ask("AA", [{ op: "readFileSync", match: file }]));
    changed(file, "---\nstatus: [\n---\n\n# One\n", () => lost(ask()));
    changed(file, null, () => assert.deepEqual(wrong(ask()), {}, "a folder without a README is no mission"));
  });
  await check("roadmaps: none is no checkpoints; a damaged and a shut one are said on the missions", () => {
    changed("content/roadmaps", null, () => assert.deepEqual(wrong(ask()), {}));
    changed("content/roadmaps/plan/roadmap.json", "{", () => assert.deepEqual(wrong(ask()).missions, ["Roadmaps: plan"]));
    for (const [name, fault] of [["Roadmaps: plan", { op: "readFileSync", match: "content/roadmaps/plan/roadmap.json" }], ["Roadmaps", { op: "readdirSync", match: "content/roadmaps" }]] as const) {
      const { rows, partial } = ask("AA", [fault]).missions;
      assert.deepEqual([rows.length, partial.map((p) => p.name)], [2, [name]], fault.op);
    }
  });
  await check("agents and questions: none is nobody; damaged and shut are said", () => {
    changed(".dodd/presence", null, () => {
      const none = ask();
      assert.deepEqual([wrong(none), none.ties.working], [{}, []]);
    });
    changed(".dodd/presence/agent-0001.json", "{", () => assert.deepEqual(wrong(ask()), { ties: ["Agents"] }));
    // An agent is found through the task it names, or through the repositories of a project's file.
    const file = `content/tasks/${fs.readdirSync(at("content/tasks")).find((name) => name.startsWith(late.id))}`;
    const without = (answer: Answer, name: string) => assert.deepEqual([answer.ties.working, answer.ties.partial.map((p) => p.name)], [[], [name]], JSON.stringify(answer.ties.partial));
    changed(file, "---\nid: [\n---\n", () => without(ask(), "Tasks"));
    without(ask("AA", [{ op: "readFileSync", match: file }]), "Tasks");
    const shutTasks = ask("AA", [{ op: "readdirSync", match: "content/tasks" }]).ties;
    assert.ok(!shutTasks.working.length && shutTasks.partial.some((p) => p.name === "Tasks"), JSON.stringify(shutTasks));
    changed("content/projects/beacon/project.yaml", "version: 1\nkey: BB\nname: [\n", () => assert.deepEqual(ask().ties.partial.map((p) => p.name), ["content/projects"]));
    assert.deepEqual(wrong(ask("AA", [{ op: "readdirSync", match: ".dodd/presence" }])), { ties: ["Agents"] });
    const shut = ask("AA", [{ op: "readdirSync", match: ".dodd/decisions" }]);
    assert.ok(wrong(shut).facts?.includes("Questions"), JSON.stringify(wrong(shut)));
    assert.ok(shut.figures.short.waiting || wrong(shut).figures?.includes("Waiting on me"), JSON.stringify(shut.figures));
    assert.ok(shut.figures.figures!.waiting.now === null || shut.figures.figures!.waiting.partial);
  });
  await check("the folders of this PC: no file sets none; damaged and shut are said", () => {
    const states = (answer: Answer) => [wrong(answer), [...new Set(answer.facts.repos.map((r) => r.state))]];
    changed(".dodd/machine.yaml", null, () => assert.deepEqual(states(ask()), [{}, ["unset"]]));
    changed(".dodd/machine.yaml", "projects: [", () => assert.deepEqual(states(ask()), [{ facts: [".dodd/machine.yaml"] }, ["unread"]]));
    assert.deepEqual(states(ask("AA", [{ op: "readFileSync", match: ".dodd/machine.yaml" }])), [{ facts: [".dodd/machine.yaml"] }, ["unread"]]);
    assert.equal(ask("AA", [{ op: "stat", match: "repos/core" }]).facts.repos[0]!.state, "unread");
  });
  await check("no reason holds a path of this PC", () => {
    const shut = ask("AA", ["content/tasks", "content/missions", "content/roadmaps", ".dodd/presence", ".dodd/decisions"].map((match) => ({ op: "readdirSync", match })));
    const machine = ask("AA", [{ op: "readFileSync", match: ".dodd/machine.yaml" }]);
    const said = JSON.stringify([shut, machine].flatMap((answer) => [...PARTS.map((part) => answer[part]), ...Object.values(answer.overview)].map(({ error, partial }) => [error, partial])));
    assert.ok(!said.includes(path.basename(workspace)), said);
  });

  const { waitingWords } = await import("../lib/pages/words");
  const { doneThisWeek } = await import("../lib/pages/project");
  await check("what waits, in words; nothing where the items are not the ones that were counted", () => {
    const items = [{ kind: "question" }, { kind: "candidate" }, { kind: "lesson" }, { kind: "feedback" }, { kind: "owner" }] as const;
    assert.equal(waitingWords(items, 5), "1 question · 2 lessons · 1 feedback · 1 action");
    assert.deepEqual([waitingWords(items, 6), waitingWords(items, null), waitingWords([], 0)], ["", "", ""]);
  });
  const { pageAddress } = await import("../lib/pages/project-records");
  await check("the address: an open record and the form of an open source are no other page; a tab, a source and what is searched for are", () => {
    const at = (query: string) => pageAddress(new URLSearchParams(query));
    assert.deepEqual([at("tab=context&item=plan&view=raw"), at("tab=missions&mission=x&q=pay"), at("tab=tasks&task=T-1&view=board")], ["tab=context&item=plan", "tab=missions&q=pay", "tab=tasks&view=board"]);
    assert.equal(new Set(["tab=context", "tab=context&item=plan", "tab=context&q=plan"].map(at)).size, 3);
  });
  await check("done this week: today and the six days before it, against the seven before", () => {
    const flow = Array.from({ length: 14 }, (_, i) => ({ day: `2026-01-${i + 1}`, opened: 0, closed: 9, done: i < 7 ? 1 : 2 }));
    const { now, before } = doneThisWeek(flow)!;
    assert.deepEqual([now, before, doneThisWeek(null)], [14, 7, null]);
  });
  console.log(`RAN ${passed} ${failed} ${checks}`);
}

/** Starts the copies and adds up what they ran: a copy that ends early, or a check that none ran, fails the file. */
async function shareOut() {
  const count = Math.max(1, Math.min(4, availableParallelism())), claims = `${workspace}-claims`;
  fs.mkdirSync(claims);
  const runs = await Promise.all(Array.from({ length: count }, () => new Promise<{ error: Error | null; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [...process.execArgv, process.argv[1]!], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, PROJECT_PAGE_CLAIMS: claims } },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }));
  })));
  fs.rmSync(claims, { recursive: true, force: true });
  let ran = 0, lost = 0, all = 0;
  for (const { error, stdout, stderr } of runs) {
    const sum = /^RAN (\d+) (\d+) (\d+)$/m.exec(stdout);
    process.stdout.write(stdout.replace(/^RAN .*\n/m, ""));
    if (error || !sum) {
      process.exitCode = 1;
      console.error(stderr || error);
    }
    if (!sum) continue;
    ran += Number(sum[1]);
    lost += Number(sum[2]);
    all = Number(sum[3]);
  }
  if (!all || ran + lost !== all) process.exitCode = 1;
  console.log(`project page: ${ran} checks passed${lost ? `, ${lost} FAILED` : ""}${ran + lost === all ? "" : `, ${all - ran - lost} NOT RUN`}`);
}

if (ASKED) {
  read(ASKED).then((answer) => process.stdout.write(`\n${JSON.stringify(answer)}\n`, () => process.exit(0)), (err) => { console.error(err); process.exit(1); });
} else {
  (CLAIMS ? main() : shareOut()).catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
    process.exit();
  });
}
