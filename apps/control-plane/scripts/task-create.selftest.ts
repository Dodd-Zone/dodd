// @selftest react-server
// Self-test: a new task, from the form to its file (components/tasks/create/new-task.ts, lib/pages/new-task.ts, lib/data/free-steps.ts,
// app/api/tasks/route.ts), over a made-up workspace.
//   - what of the form is sent, and at which field something refused is shown;
//   - what a task can be linked to: only missions and steps that are not over, and no step that has a task;
//   - each source missing, damaged and unreadable: only a missing one is empty, and one that can't be read leaves the other one as it is;
//   - the task and its step are both written; a step that is taken by now makes no task.
// Run: node --conditions=react-server --import tsx scripts/task-create.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fieldsOf, NEW_TASK, problemsOf, projectOf, typedInto } from "../components/tasks/create/new-task";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-task-create-")));
process.env.DODD_HOME = root;
delete process.env.DODD_TRUSTED_HOSTS;
after(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  fs.rmSync(root, { recursive: true, force: true });
});
const at = (file: string) => path.join(root, file);
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text); };
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
const STREAM = "content/roadmaps/year/streams/main.yaml";
function workspace() {
  for (const part of ["content", ".dodd"]) fs.rmSync(at(part), { recursive: true, force: true });
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas }\n");
  put("content/tasks/T-0001-there.md", "---\nid: T-0001\ntitle: There\nstatus: todo\nowner: me\ncreated: 2026-12-01T08:00:00Z\nupdated: 2026-12-01T08:00:00.000Z\n---\n");
  for (const [slug, status] of [["payouts", "active"], ["old", "archived"]]) put(`content/missions/${slug}/README.md`, `---\ntitle: The ${slug}\nstatus: ${status}\n---\n`);
  put("content/roadmaps/year/README.md", "---\ntype: roadmap\ntitle: The year\n---\n");
  put(STREAM, "stream: main\ntitle: Main\nphases:\n  - id: \"1\"\n    title: Work\n    items:\n      - { id: a, title: Free }\n      - { id: b, title: Taken, task: T-0001 }\n      - { id: c, title: Over, status: done }\n");
}
const links = async () => {
  (await import("../lib/content-watch")).bumpContentGeneration(); // the files change here faster than a watcher tells of it
  return (await import("../lib/pages/new-task")).loadTaskLinks();
};
const post = async (body: unknown) => {
  const { POST } = await import("../app/api/tasks/route");
  const res = await POST(new Request("http://localhost:38472/api/tasks", { method: "POST", body: JSON.stringify(body) }));
  return { ...((await res.json()) as { id: string; error?: string; stepError?: string; issues?: { field: string; message: string }[] }), code: res.status };
};
const files = () => fs.readdirSync(at("content/tasks")).filter((name) => /^T-/.test(name));

test("what is sent, and where something refused is shown", () => {
  const usual = { project: "ATLAS", byDefault: "", status: "todo" };
  assert.deepEqual(fieldsOf({ ...NEW_TASK, title: " One " }, usual), { title: "One", status: "todo", owner: "me", project: "ATLAS" });
  assert.deepEqual(
    fieldsOf({ title: "Two", notes: "Text\n", project: "", status: "doing", priority: "p1", due: "2027-01-02", labels: "a\nb", mission: "payouts", step: "year/main:a", refs: "x\ny z" }, usual),
    { title: "Two", status: "doing", owner: "me", priority: "p1", due: "2027-01-02", labels: ["a", "b"], links: ["[[missions/payouts]]"], refs: ["x", "y z"], body: "Text\n", step: "year/main:a" },
    "no project, and chosen so",
  );
  const byDefault = (project: string | null, filtered = "") => fieldsOf({ ...NEW_TASK, title: "Three", project }, { ...usual, project: filtered, byDefault: "NOVA" }).project;
  assert.deepEqual([byDefault(null), byDefault(null, "ATLAS"), byDefault("", "ATLAS"), byDefault("ATLAS")], ["NOVA", "ATLAS", "NOVA", "ATLAS"], "with a default project the form says what the file will have");
  // What was begun for one project stays with it on the page of another. An empty form belongs to none.
  const orbit = { ...usual, project: "ORBIT" }, begun = typedInto(NEW_TASK, "title", "Four", usual);
  assert.deepEqual([projectOf(begun, usual), projectOf(begun, orbit), projectOf(typedInto(begun, "due", "2027-01-02", orbit), orbit)], ["ATLAS", "ATLAS", "ATLAS"]);
  assert.deepEqual(typedInto(begun, "title", "", usual), NEW_TASK);
  assert.deepEqual([typedInto(begun, "title", "", orbit).project, typedInto(begun, "project", "", usual).project], ["ATLAS", ""], "what somebody sees or chose is not changed");
  assert.equal(typedInto(NEW_TASK, "title", "Five", { ...usual, project: "" }).project, null, "without a project it takes the one of the list it is made in");
  assert.deepEqual(problemsOf([{ field: "due", message: "no date" }, { field: "links.0", message: "gone" }, { field: "id", message: "odd" }, { field: "", message: "The settings can't be read" }]), { fields: { due: "no date", mission: "gone" }, rest: ["id: odd", "The settings can't be read"] });
});

test("what a new task can be linked to", async () => {
  workspace();
  const { missions, steps, partial, error } = await links();
  assert.deepEqual([missions, steps, partial, error], [[{ slug: "payouts", title: "The payouts" }], [{ key: "year/main:a", title: "Free", roadmap: "The year" }], [], undefined]);
});

test("each source that can't be read is named, and leaves the other one as it is", async () => {
  for (const [folder, other] of [["content/missions", "steps"], ["content/roadmaps", "missions"]] as const) {
    workspace();
    fs.rmSync(at(folder), { recursive: true });
    const none = await links();
    assert.deepEqual([none.partial, none[other].length, none.missions.length + none.steps.length], [[], 1, 1], `${folder} is not there, which is no fault`);
    put(folder, "");
    const blocked = await links();
    assert.ok(blocked.partial.some((p) => p.name.startsWith(folder)), `${folder} blocked: ${JSON.stringify(blocked.partial)}`);
    assert.equal(blocked[other].length, 1);
    assert.doesNotMatch(JSON.stringify(blocked.partial), new RegExp(root.replace(/[\\/]/g, "[\\\\/]+")), "no path of this PC");
  }
  for (const how of ["damaged", "blocked"]) {
    workspace();
    fs.rmSync(at(STREAM));
    if (how === "damaged") put(STREAM, "stream: [\n"); else fs.mkdirSync(at(STREAM));
    const view = await links();
    assert.ok(view.partial.some((p) => p.name.startsWith("content/roadmaps")), `a stream ${how}: ${JSON.stringify(view.partial)}`);
    assert.equal(view.missions.length, 1);
  }
  // A damaged roadmap file is said in plain words.
  workspace();
  put(STREAM, "phases: [\n");
  assert.match(JSON.stringify((await links()).partial), /Correct the file, then retry\. .*is not valid YAML at line \d+/);
});

test("a new task and its step", async () => {
  workspace();
  const made = await post({ title: "New", owner: "me", project: "ATLAS", step: "year/main:a" });
  assert.deepEqual([made.code, made.stepError], [201, undefined]);
  assert.match(fs.readFileSync(at(STREAM), "utf8"), /title: Free[^}]*task: (ATLAS-1|T-0002)/);
  assert.deepEqual((await links()).steps, [], "nobody else can take it now");

  // Taken by now, never there, or a way out of the folder: no task is made, and it is said at the field.
  const before = files();
  for (const step of ["year/main:a", "year/main:zz", "none/main:a", "../year/main:a", 7]) {
    const no = await post({ title: "Second", step });
    assert.deepEqual([no.code, no.issues?.map((i) => i.field)], [400, ["step"]], String(step));
  }
  assert.deepEqual(files(), before);

  // Taken by another program a moment ago.
  workspace();
  assert.equal((await links()).steps.length, 1);
  put(STREAM, fs.readFileSync(at(STREAM), "utf8").replace("title: Free", "title: Free, task: T-0001"));
  assert.equal((await post({ title: "Second", step: "year/main:a" })).code, 400);
  // A name that two steps share is no address.
  put(STREAM, "stream: main\ntitle: Main\nphases:\n  - id: \"1\"\n    title: Work\n    items:\n      - { step: 1, title: One }\n      - { step: 2, title: Two }\n  - id: \"2\"\n    title: More\n    items:\n      - { step: 1, title: Another }\n");
  assert.deepEqual((await links()).steps.map((s) => s.title), ["Two"]);
});

test("with a default project the form shows the project that the file gets", async () => {
  workspace();
  put("content/tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas }\n  - { key: NOVA, name: Nova }\ndefaultProject: ATLAS\n");
  const usual = { project: "NOVA", byDefault: "ATLAS", status: "todo" }; // the list is filtered by NOVA
  for (const project of [null, "", "NOVA"]) {
    const form = { ...NEW_TASK, title: "New", project };
    const made = await post(fieldsOf(form, usual));
    const text = fs.readFileSync(at(`content/tasks/${files().find((name) => name.startsWith(made.id))}`), "utf8");
    assert.equal(/^project: (.*)$/m.exec(text)?.[1], projectOf(form, usual), String(project));
  }
});

test("with damaged task settings no task is made, and the project's field says which file to repair", async () => {
  workspace();
  put("content/tasks/settings.yaml", "projects: [\n");
  const before = files();
  // With and without a project: the default would be missing, or the key would be lost. The form keeps what was typed.
  for (const project of ["ATLAS", undefined]) {
    const no = await post({ title: "New", owner: "me", project, due: "2027-01-02" });
    assert.deepEqual([no.code, no.issues?.map((i) => i.field)], [400, ["project"]], String(project));
    assert.match(no.issues![0].message, /content\/tasks\/settings\.yaml/);
  }
  assert.deepEqual(files(), before);
});
