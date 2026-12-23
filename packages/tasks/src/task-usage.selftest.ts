// Task usage and the moves of a settings save, on made-up workspaces: the numbers are those the Tasks page
// shows; a removed status, priority or project moves its tasks; a task that is locked, broken or changed by
// someone else stops no other one; and saving once more finishes the move.
//
//   node --import tsx src/task-usage.selftest.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_SETTINGS, inProject, loadTaskSettings, openTaskStore, projectChoices, projectKeyOfChoices, taskUsage, type TaskSettings } from "./index.ts";

const PROJECTS = [{ key: "AA", name: "Atlas" }, { key: "BB", name: "Beacon" }];
const BASE: TaskSettings = { ...DEFAULT_SETTINGS, projects: PROJECTS };
/** What a form sends after the owner removed blocked, p3 and Beacon. */
const LESS: TaskSettings = {
  projects: [PROJECTS[0]],
  statuses: BASE.statuses.filter((s) => s.id !== "blocked"),
  priorities: BASE.priorities.filter((p) => p.id !== "p3"),
};
const REMAP = { statuses: { blocked: "waiting" }, priorities: { p3: "p2" }, projects: { BB: "AA" } };

const at = (ws: string) => ({ contentDir: path.join(ws, "content"), stateDir: path.join(ws, ".dodd") });
const open = (ws: string) => openTaskStore(at(ws));

// The part that runs with injected faults (ops/scripts/lib/fault-preload.mjs): one save, its answer printed.
if (process.env.USAGE_SAVE) {
  const { ws, input, remap } = JSON.parse(process.env.USAGE_SAVE) as { ws: string; input: TaskSettings; remap: object };
  try {
    const { moved, movedBy, notMoved } = open(ws).saveSettings(input, undefined, remap);
    console.log(JSON.stringify({ moved, movedBy, notMoved }));
  } catch (e) {
    console.log(JSON.stringify({ threw: (e as NodeJS.ErrnoException).code ?? (e as Error).message }));
  }
  process.exit(0);
}

type Saved = ReturnType<ReturnType<typeof open>["saveSettings"]> & { threw?: string };
function saveWith(faults: object[], ws: string, input: TaskSettings, remap: object = {}): Saved {
  const self = fileURLToPath(import.meta.url);
  const preload = pathToFileURL(path.join(path.dirname(self), "../../../ops/scripts/lib/fault-preload.mjs")).href;
  const run = spawnSync(process.execPath, ["--import", preload, "--import", "tsx", self], {
    cwd: path.dirname(path.dirname(self)), encoding: "utf8", windowsHide: true,
    env: { ...process.env, DODD_FAULTS: JSON.stringify(faults), USAGE_SAVE: JSON.stringify({ ws, input, remap }) },
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as Saved;
}

const made: string[] = [];
const put = (ws: string, rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const taskFile = (ws: string, n: number) => path.join(ws, "content", "tasks", `T-${String(n).padStart(4, "0")}-x.md`);
const task = (ws: string, n: number, fields: Record<string, string>) =>
  put(ws, path.relative(ws, taskFile(ws, n)), `---\n${Object.entries({ id: `T-${String(n).padStart(4, "0")}`, title: `Task ${n}`, ...fields }).map(([k, v]) => `${k}: ${v}`).join("\n")}\nupdated: 2026-01-01T00:00:00.000Z\n---\nNotes.\n`);
const pendingFile = (ws: string) => path.join(ws, ".dodd", "tasks", "pending-moves.json");

function workspace(tasks: Record<string, string>[] = []): string {
  const ws = fs.mkdtempSync(path.join(tmpdir(), "dodd-task-usage-"));
  made.push(ws);
  open(ws).saveSettings(BASE);
  tasks.forEach((fields, i) => task(ws, i + 1, fields));
  return ws;
}
const fieldsOf = (ws: string) => open(ws).list().sort((a, b) => a.id.localeCompare(b.id)).map((t) => [t.status, t.priority ?? "-", t.project ?? "-"].join(" "));
/** Three tasks that use everything LESS removes, one that uses none of it. */
const USING: Record<string, string>[] = [
  { status: "blocked", priority: "p3", project: "BB", key: "BB-1" },
  { status: "blocked" },
  { status: "todo", priority: "p3", project: "Beacon" },
  { status: "doing", project: "AA", key: "AA-1" },
];

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`  ok  ${name}`); };

try {
  check("usage counts every case, and the numbers are those of the Tasks page's filters", () => {
    const ws = workspace([
      { status: "todo", priority: "p1", project: "AA" }, { status: "done", priority: "p1", project: "Atlas" }, { status: "doing", project: "ORB", key: "ORB-1" },
      { status: "todo", project: "Satellite" }, { status: "todo", project: "OLD" }, { status: "done", project: "OLD" }, { status: "waiting", project: "X" },
      { status: "review" }, { status: "done", priority: "p2" },
    ]);
    put(ws, "content/projects/orbit/project.yaml", "version: 1\nkey: ORB\nname: Orbit\naliases: [Satellite]\n");
    put(ws, "content/tasks/T-0010-x.md", "");
    const tasks = open(ws).list();
    const usage = taskUsage(tasks, loadTaskSettings(at(ws).contentDir));
    assert.deepEqual(usage, {
      statuses: { todo: 3, doing: 1, blocked: 0, waiting: 1, done: 3, dropped: 0 },
      priorities: { p1: 2, p2: 1, p3: 0 },
      unknownStatuses: [{ id: "review", count: 1 }],
      unknownProjects: [{ label: "OLD", open: 1, total: 2 }, { label: "X", open: 1, total: 1 }],
      withoutProject: { open: 1, total: 2 },
      broken: 1,
      unread: [{ source: "content/tasks/T-0010-x.md", reason: "the file is empty" }],
    });
    // The Tasks page files a broken task under the default status and no project; here it is only in `broken`.
    const good = tasks.filter((t) => !t.broken);
    const projectOf = projectKeyOfChoices(projectChoices(at(ws).contentDir, good));
    for (const [id, n] of Object.entries(usage.statuses)) assert.equal(good.filter((t) => t.status === id).length, n, id);
    for (const p of usage.unknownProjects) assert.equal(good.filter((t) => inProject(t, { project: p.label }, projectOf)).length, p.total, p.label);
    assert.equal(good.filter((t) => inProject(t, { unfiled: true }, projectOf)).length, usage.withoutProject.total);
  });

  check("a removed status, priority and project move their tasks in the same save", () => {
    const ws = workspace(USING);
    // A task that got the removed status after the form was read.
    const form = open(ws).settings();
    task(ws, 5, { status: "blocked" });
    const r = open(ws).saveSettings(LESS, form.mtime, REMAP);
    assert.deepEqual(fieldsOf(ws), ["waiting p2 AA", "waiting - -", "todo p2 AA", "doing - AA", "waiting - -"]);
    assert.equal(r.moved, 4);
    assert.deepEqual(r.notMoved, []);
    assert.deepEqual(r.movedBy, [
      { kind: "status", from: "blocked", to: "waiting", count: 3 },
      { kind: "priority", from: "p3", to: "p2", count: 2 },
      { kind: "project", from: "BB", to: "AA", count: 2 },
    ]);
    assert.ok(!fs.existsSync(pendingFile(ws)), "nothing is left to remember");
  });

  check("without a remap a task gets the default status, no priority and no project", () => {
    const ws = workspace(USING);
    const r = open(ws).saveSettings(LESS);
    assert.deepEqual(fieldsOf(ws), ["todo - -", "todo - -", "todo - -", "doing - AA"]);
    assert.deepEqual(r.movedBy.map((m) => m.to), ["todo", null, null]);
  });

  check("a locked task and a broken file are named, the others move, and saving again finishes the locked one", () => {
    const ws = workspace(USING);
    put(ws, "content/tasks/T-0005-x.md", "");
    const first = saveWith([{ op: "renameSync", match: "T-0001-x.md", code: "EBUSY", times: 100 }], ws, LESS, REMAP);
    assert.equal(first.moved, 2);
    assert.deepEqual(first.notMoved.map((n) => n.id), ["T-0005", "T-0001"]);
    assert.equal(first.notMoved[1].reason, "in use by another program (EBUSY)");
    assert.match(first.notMoved[0].reason, /the file is empty/);
    assert.ok(!JSON.stringify(first).includes(path.basename(ws)), "no path of this computer");
    assert.equal(fieldsOf(ws)[0], "blocked p3 BB");
    // Saved again with the same settings and no remap: the removed entries are no longer in them.
    const second = open(ws).saveSettings(LESS);
    assert.equal(second.moved, 1);
    assert.equal(fieldsOf(ws)[0], "waiting p2 AA");
    assert.deepEqual(second.notMoved.map((n) => n.id), ["T-0005"]);
    assert.equal(fs.readFileSync(taskFile(ws, 5), "utf8"), "", "a broken file is never written");
    // Repaired: the next save takes it where the others went.
    task(ws, 5, { status: "blocked", project: "BB" });
    const third = open(ws).saveSettings(LESS);
    assert.equal(fieldsOf(ws)[4], "waiting - AA");
    assert.deepEqual(third.notMoved, []);
    assert.ok(!fs.existsSync(pendingFile(ws)));
  });

  check("a task that someone else changed during the save keeps that change", () => {
    const ws = workspace(USING);
    const real = fs.renameSync;
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
      real(from, to);
      // Right after the first task is written, the second one is finished elsewhere.
      if (String(to).endsWith("T-0001-x.md")) fs.writeFileSync(taskFile(ws, 2), fs.readFileSync(taskFile(ws, 2), "utf8").replace("status: blocked", "status: done"));
    }) as typeof real;
    syncBuiltinESMExports();
    let r;
    try { r = open(ws).saveSettings(LESS, undefined, REMAP); } finally { fs.renameSync = real; syncBuiltinESMExports(); }
    assert.equal(fieldsOf(ws)[1], "done - -");
    assert.equal(r.moved, 2);
    assert.equal(r.movedBy.find((m) => m.kind === "status")?.count, 1);
  });

  check("a memory of open moves that is damaged or not allowed moves no task to a guessed place", () => {
    for (const fault of ["damaged", "not allowed"]) {
      const ws = workspace(USING);
      saveWith([{ op: "renameSync", match: "T-0001-x.md", code: "EBUSY", times: 100 }], ws, LESS, REMAP);
      const kept = fs.readFileSync(pendingFile(ws), "utf8");
      if (fault === "damaged") fs.writeFileSync(pendingFile(ws), "{ not json");
      const r = fault === "damaged" ? open(ws).saveSettings(LESS) : saveWith([{ op: "readFileSync", match: "pending-moves.json", code: "EACCES", times: 100 }], ws, LESS);
      assert.equal(r.moved, 0, fault);
      assert.deepEqual(r.notMoved.map((n) => n.id), ["T-0001"], fault);
      assert.match(r.notMoved[0].reason, fault === "damaged" ? /it is damaged/ : /not allowed \(EACCES\)/);
      assert.equal(fs.readFileSync(pendingFile(ws), "utf8"), fault === "damaged" ? "{ not json" : kept, "it is not written over");
      fs.writeFileSync(pendingFile(ws), kept);
      assert.equal(open(ws).saveSettings(LESS).moved, 1);
      assert.equal(fieldsOf(ws)[0], "waiting p2 AA");
    }
  });

  check("settings that may not be read are named, and the save writes nothing", () => {
    const ws = workspace(USING);
    const file = path.join(at(ws).contentDir, "tasks", "settings.yaml");
    const before = fs.readFileSync(file, "utf8");
    const r = saveWith([{ op: "statSync", match: "settings.yaml", code: "EACCES", times: 100 }], ws, LESS, REMAP);
    assert.equal(r.threw, "EACCES");
    assert.equal(fs.readFileSync(file, "utf8"), before);
    assert.equal(fieldsOf(ws)[0], "blocked p3 BB");
    assert.ok(!fs.existsSync(pendingFile(ws)));
  });
} finally {
  for (const ws of made) fs.rmSync(ws, { recursive: true, force: true });
}
console.log(`task usage selftest: ${passed} passed`);
