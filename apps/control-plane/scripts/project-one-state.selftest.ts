// @selftest react-server
// Self-test: a project has one state and one number on every page (lib/pages/projects.ts, `listedProject`). One made-up workspace is read
// by the loaders of Overview, of the Projects list and of the project's page, and the three are compared for each project while it is
// quiet, has something that waits, has a file that can't be read, while a file of another project can't be read, and once it is archived.
// Run: node --conditions=react-server --import tsx scripts/project-one-state.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { calmZone } from "./lib/calm-zone";

const workspace = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-one-state-")));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", TZ: calmZone() });
for (const key of ["DODD_STAGING", "DODD_WORKSPACE", "DODD_GH_ACCOUNTS"]) delete process.env[key];
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
};

let passed = 0, failed = 0;
const check = async (name: string, fn: () => unknown) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL  ${name}\n${(error as Error).message.split("\n").slice(0, 14).join("\n")}`);
  }
};

const KEYS = ["AA", "BB", "CC"];
const OLD = "2020-01-02T08:00:00.000Z";
const project = (key: string, status = "active") => put(`content/projects/${key.toLowerCase()}/project.yaml`, `version: 1\nkey: ${key}\nname: The project ${key}\nstatus: ${status}\n`);
const mission = (key: string, header = "") => put(`content/missions/2020-01-01-${key.toLowerCase()}/README.md`, `---\nstatus: active\nproject: ${key}\ncreated: "2020-01-01"\n${header}---\n\n# Mission: Of ${key}\n`);
const session = (key: string) => `content/missions/2020-01-01-${key.toLowerCase()}/sessions/2020-01-02-once/summary.md`;
/** A task file as the store writes it, last changed long ago, so a project is quiet with it. */
const task = (key: string, n: number, over: { due?: string; labels?: string } = {}) => {
  const file = `content/tasks/T-0${n}-of-${key.toLowerCase()}.md`;
  put(file, `---\nid: T-0${n}\nkey: ${key}-${n}\ntitle: Task ${n}\nstatus: todo\nowner: me\nproject: ${key}\ncreated: "${OLD}"\nupdated: "${OLD}"\n${over.due ? `due: "${over.due}"\n` : ""}labels: ${over.labels ?? "[]"}\n---\n`);
  return file;
};

async function main() {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/settings.yaml", "projects: []\n");
  for (const [i, key] of KEYS.entries()) {
    project(key);
    mission(key);
    put(session(key), '---\nschema: 3\ntitle: "Session: Once"\ndate: "2020-01-02"\n---\n\n# Once\n');
    task(key, 101 + i);
  }

  const { askDecision, openTaskStore, taskResolver } = await import("@dodd/tasks");
  const { closeContentWatchers } = await import("../lib/content-watch");
  const { workspaceToday } = await import("../lib/data/tasks");
  const { loadOverviewPage } = await import("../lib/pages/overview");
  const { loadProjectFacts, loadProjectFigures } = await import("../lib/pages/project");
  const { loadProjectsPage } = await import("../lib/pages/projects");
  const { numberIn, rowNumbers } = await import("../lib/pages/words");
  const store = () => openTaskStore({ contentDir: at("content"), stateDir: at(".dodd") });
  const ask = (ref: string) => askDecision(at(".dodd"), { question: `About ${ref}?`, options: ["Yes", "No"], asked_by: { kind: "task", ref } }, { resolveTask: taskResolver(store()) });

  /** A number as it is drawn: "3+", and "–" for one that isn't known. */
  const drawn = ({ count, atLeast }: { count: number | null; atLeast?: boolean }) => (count === null ? "–" : `${count}${atLeast ? "+" : ""}`);
  /** Each project's state, then open, overdue and waiting, once the three pages have said the same. Overview has a row only for what needs somebody. */
  const said = async () => {
    closeContentWatchers(); // a write reaches the watchers a moment later
    const [list, overview] = [await loadProjectsPage(), await loadOverviewPage()];
    assert.deepEqual([list.error, overview.error], [undefined, undefined]);
    const answer: Record<string, string> = {};
    for (const key of KEYS) {
      const row = list.rows.find((p) => p.key === key)!, own = rowNumbers(row);
      answer[key] = [row.state, drawn(own.open), drawn(own.overdue), drawn(own.decisions)].join(" ");
      const { state, lastActivity } = await loadProjectFacts(key), { open, overdue, waiting } = (await loadProjectFigures(key)).figures!;
      assert.equal([state, ...[open, overdue, waiting].map((n) => drawn(numberIn(n.now, n.partial)))].join(" "), answer[key], `${key}: its page and the list`);
      assert.equal(lastActivity, row.lastActivity, `${key}: the last activity`);
      const first = overview.projects!.rows.find((p) => p.key === key);
      assert.equal(Boolean(first), row.weight > 0, `${key}: a row on Overview`);
      if (first) assert.deepEqual(first, row, `${key}: Overview and the list`);
    }
    return { answer, list, overview };
  };
  const QUIET = "Quiet 1 0 0", ALL_QUIET = { AA: QUIET, BB: QUIET, CC: QUIET };
  /** `rel` as `text` says while the pages are read. */
  const during = async (rel: string, text: string, look: (now: Awaited<ReturnType<typeof said>>) => unknown) => {
    const was = fs.existsSync(at(rel)) ? fs.readFileSync(at(rel), "utf8") : null;
    put(rel, text);
    try {
      await look(await said());
    } finally {
      if (was === null) fs.rmSync(at(rel)); else put(rel, was);
    }
  };

  await check("quiet", async () => {
    const { answer, overview } = await said();
    assert.deepEqual(answer, ALL_QUIET);
    assert.deepEqual([overview.projects!.rows, overview.projects!.quiet], [[], 3]);
  });
  await check("something waits: a question, an action of a roadmap, an overdue task", async () => {
    const question = ask("AA-101");
    put("content/roadmaps/launch/roadmap.json", { title: "Launch", project: "BB", owner_actions: [{ title: "Call the provider" }, { title: "Sign" }] });
    const late = task("CC", 201, { due: "2020-02-01" });
    const { answer, overview } = await said();
    assert.deepEqual(answer, { AA: "Needs attention 1 0 1", BB: "Needs attention 1 0 2", CC: "Needs attention 2 1 0" });
    assert.deepEqual(overview.projects!.rows.map((p) => p.key), ["BB", "AA", "CC"], "in the order of the list");
    fs.rmSync(at("content/roadmaps"), { recursive: true });
    fs.rmSync(at(late));
    fs.rmSync(at(`.dodd/decisions/${question.id}.json`));
  });
  await check("a question that can't be read: at least as many wait in its project, and nothing is said of the others", async () => {
    const [kept, lost] = [ask("AA-101"), ask("AA-101")], other = ask("BB-102");
    for (const { id } of [lost, other]) put(`.dodd/decisions/${id}.revs/007`, "{");
    assert.deepEqual((await said()).answer, { AA: "Needs attention 1 0 1+", BB: "Unknown 1 0 –", CC: QUIET });
    assert.equal((await loadProjectFigures("BB")).short.waiting, `The question ${other.id} can't be shown`, "its own, and no other");
    // The file can't say whose it is: it may be any project's.
    await during(".dodd/decisions/Q-damaged1.json", "{", ({ answer }) => assert.deepEqual(answer, { AA: "Needs attention 1 0 1+", BB: "Unknown 1 0 –", CC: "Unknown 1 0 –" }));
    for (const { id } of [lost, other]) fs.rmSync(at(`.dodd/decisions/${id}.revs`), { recursive: true });
    for (const { id } of [kept, lost, other]) fs.rmSync(at(`.dodd/decisions/${id}.json`));
  });
  await check("a question of a task whose file can't be read waits in the project of the task's key", async () => {
    const first = ask("BB-102"), file = "content/tasks/T-0102-of-bb.md", damaged = fs.readFileSync(at(file), "utf8").replace("labels: []", "labels: [a");
    await during(file, damaged, ({ answer }) => assert.deepEqual(answer, { AA: QUIET, BB: "Unknown – – –", CC: QUIET }));
    task("BB", 202);
    const second = ask("BB-202");
    await during(file, damaged, async ({ answer }) => {
      assert.deepEqual(answer, { AA: QUIET, BB: "Needs attention 1+ – 1+", CC: QUIET });
      assert.deepEqual((await loadProjectFigures("BB")).short, { tasks: "1 task file can't be read", waiting: `The task that asked the question ${first.id} can't be read` });
    });
    fs.rmSync(at("content/tasks/T-0202-of-bb.md"));
    for (const { id } of [first, second]) fs.rmSync(at(`.dodd/decisions/${id}.json`));
  });
  await check("a task file that can't be read: its project's numbers miss something, and nothing is said of the others", async () => {
    const file = task("BB", 202, { labels: "[a" }), due = task("CC", 203, { due: workspaceToday() });
    assert.deepEqual((await said()).answer, { AA: QUIET, BB: "Unknown 1+ – 0", CC: "On track 2 0 0" });
    assert.equal((await loadProjectFigures("BB")).short.tasks, "1 task file can't be read");
    assert.equal((await loadProjectFigures("AA")).short.tasks, "", "its own numbers miss nothing");
    fs.rmSync(at(file));
    fs.rmSync(at(due));
    await during("content/tasks/T-0204-lost.md", "---\nid: T-0204\nlabels: [a\n---\n", ({ answer }) => assert.deepEqual(answer, { AA: "Unknown 1+ – 0", BB: "Unknown 1+ – 0", CC: "Unknown 1+ – 0" }));
  });
  await check("a session log or a mission that can't be read: only its project may have changed since", async () => {
    const log = at(session("BB")), real = fs.readFileSync;
    fs.utimesSync(log, new Date(OLD), new Date(OLD)); // a new date: it is read again
    fs.readFileSync = ((file: string, ...more: []) => {
      if (path.resolve(String(file)) === log) throw Object.assign(new Error("EACCES: made up"), { code: "EACCES" });
      return real(file, ...more);
    }) as typeof fs.readFileSync;
    syncBuiltinESMExports();
    try {
      assert.deepEqual((await said()).answer, { AA: QUIET, BB: "Unknown 1 0 0", CC: QUIET });
      assert.match((await loadProjectFacts("BB")).partial.map((p) => `${p.name}: ${p.reason}`).join(), /^Sessions: .*2020-01-02-once\/summary\.md/, "its page names the file");
      assert.deepEqual((await loadProjectFacts("AA")).partial, []);
    } finally {
      fs.readFileSync = real;
      syncBuiltinESMExports();
    }
    // Whose mission it is stands in its file.
    await during("content/missions/2020-01-01-bb/README.md", "---\nstatus: [active\n---\n\n# Of BB\n", (now) => assert.deepEqual(now.answer, { AA: "Unknown 1 0 0", BB: "Unknown 1 0 0", CC: "Unknown 1 0 0" }));
  });
  await check("paused and archived stay that, whatever waits", async () => {
    const question = ask("AA-101");
    project("AA", "archived");
    project("BB", "paused");
    assert.deepEqual((await said()).answer, { AA: "Archived 1 0 1", BB: "Paused 1 0 0", CC: QUIET });
    project("AA");
    project("BB");
    fs.rmSync(at(`.dodd/decisions/${question.id}.json`));
  });
  await check("and all is well again after the repair", async () => assert.deepEqual((await said()).answer, ALL_QUIET));
  closeContentWatchers();
  // The counter opened the run history. Windows deletes no folder with an open file in it.
  (await import("../lib/jobs")).getJobsService().store.close();
  console.log(`one state: ${passed} checks passed${failed ? `, ${failed} FAILED` : ""}`);
}

main().catch((error) => { console.error(error); failed += 1; }).finally(() => {
  fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(failed ? 1 : 0);
});
