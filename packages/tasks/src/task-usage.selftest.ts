// Task usage, the moves of a settings save, and a settings file that can't be used, on made-up workspaces:
// the numbers are those the Tasks page shows; a removed status, priority or project moves its tasks; every
// task left behind is named and the same remap finishes it; and nothing writes over a damaged settings file.
//
//   node --import tsx src/task-usage.selftest.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFAULT_SETTINGS, inProject, loadTaskSettings, openTaskStore, plainReason, projectChoices, projectKeyOfChoices, saveTaskSettings, taskUsage,
  TaskSettingsInvalidError, TaskValidationError, type SettingsRemap, type TaskSettings,
} from "./index.ts";

const PROJECTS = [{ key: "AA", name: "Atlas" }, { key: "BB", name: "Beacon" }];
const BASE: TaskSettings = { ...DEFAULT_SETTINGS, projects: PROJECTS };
/** What a form sends after the owner removed blocked, p3 and Beacon. */
const LESS: TaskSettings = {
  projects: [PROJECTS[0]],
  statuses: BASE.statuses.filter((s) => s.id !== "blocked"),
  priorities: BASE.priorities.filter((p) => p.id !== "p3"),
};
const REMAP: SettingsRemap = { statuses: { blocked: "waiting" }, priorities: { p3: "p2" }, projects: { BB: "AA" } };

const at = (ws: string) => ({ contentDir: path.join(ws, "content"), stateDir: path.join(ws, ".dodd") });
const open = (ws: string) => openTaskStore(at(ws));
const settingsFile = (ws: string) => path.join(at(ws).contentDir, "tasks", "settings.yaml");
const attempt = (fn: () => unknown): string => {
  try { fn(); return "done"; }
  catch (e) { return e instanceof TaskSettingsInvalidError || e instanceof TaskValidationError ? e.message : `threw ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`; }
};

/** Everything that must refuse a settings file that can't be used, and the one thing that still works. */
function tried(ws: string) {
  const store = open(ws);
  const has = fs.existsSync(path.join(at(ws).contentDir, "tasks", "T-0001-x.md"));
  return {
    error: store.settings().error,
    save: attempt(() => store.saveSettings(LESS, undefined, REMAP)),
    addProject: attempt(() => store.addProject({ key: "CC", name: "Cairn" })),
    create: attempt(() => store.create({ title: "New" })),
    move: has ? attempt(() => store.update("T-0001", { project: "Elsewhere" })) : "no task",
    rename: has ? attempt(() => store.update("T-0001", { title: "Still editable" })) : "no task",
  };
}

// The part that runs with injected faults (ops/scripts/lib/fault-preload.mjs).
if (process.env.USAGE_CHILD) {
  const { ws, run } = JSON.parse(process.env.USAGE_CHILD) as { ws: string; run: "tried" | "save" };
  if (run === "tried") console.log(JSON.stringify(tried(ws)));
  else {
    const { moved, notMoved } = open(ws).saveSettings(LESS, undefined, REMAP);
    console.log(JSON.stringify({ moved, notMoved }));
  }
  process.exit(0);
}

function child<T>(faults: object[], ws: string, run: "tried" | "save"): T {
  const self = fileURLToPath(import.meta.url);
  const preload = pathToFileURL(path.join(path.dirname(self), "../../../ops/scripts/lib/fault-preload.mjs")).href;
  const out = spawnSync(process.execPath, ["--import", preload, "--import", "tsx", self], {
    cwd: path.dirname(path.dirname(self)), encoding: "utf8", windowsHide: true,
    env: { ...process.env, DODD_FAULTS: JSON.stringify(faults), USAGE_CHILD: JSON.stringify({ ws, run }) },
  });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout.trim().split("\n").at(-1)!) as T;
}

/** Runs `fn` with `after` called behind every rename that puts a file in place. */
function duringWrites<T>(after: (to: string) => void, fn: () => T): T {
  const { renameSync, readFileSync } = fs;
  fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { renameSync(from, to); after(String(to)); }) as typeof renameSync;
  syncBuiltinESMExports();
  try { return fn(); }
  finally { fs.renameSync = renameSync; fs.readFileSync = readFileSync; syncBuiltinESMExports(); }
}

const made: string[] = [];
const put = (ws: string, rel: string, text: string | Uint8Array) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const idOf = (n: number) => `T-${String(n).padStart(4, "0")}`;
const taskFile = (ws: string, n: number) => path.join(ws, "content", "tasks", `${idOf(n)}-x.md`);
const task = (ws: string, n: number, fields: Record<string, string>, name = `${idOf(n)}-x.md`) =>
  put(ws, `content/tasks/${name}`, `---\n${Object.entries({ id: idOf(n), title: `Task ${n}`, ...fields }).map(([k, v]) => `${k}: ${v}`).join("\n")}\nupdated: 2026-01-01T00:00:00.000Z\n---\nNotes.\n`);

function workspace(tasks: Record<string, string>[] = []): string {
  const ws = fs.mkdtempSync(path.join(tmpdir(), "dodd-task-usage-"));
  made.push(ws);
  open(ws).saveSettings(BASE);
  tasks.forEach((fields, i) => task(ws, i + 1, fields));
  return ws;
}
const fieldsOf = (ws: string) => open(ws).list().sort((a, b) => a.path.localeCompare(b.path)).map((t) => [t.status, t.priority ?? "-", t.project ?? "-"].join(" "));
/** Three tasks that use everything LESS removes, one that uses none of it. */
const USING: Record<string, string>[] = [
  { status: "blocked", priority: "p3", project: "BB", key: "BB-1" },
  { status: "blocked" },
  { status: "todo", priority: "p3", project: "Beacon" },
  { status: "doing", project: "AA", key: "AA-1" },
];
const MOVED = ["waiting p2 AA", "waiting - -", "todo p2 AA", "doing - AA"];

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`  ok  ${name}`); };

try {
  check("usage counts every case, and the numbers are those of the Tasks page's filters", () => {
    const ws = workspace([
      { status: "todo", priority: "p1", project: "AA" }, { status: "done", priority: "p1", project: "Atlas" }, { status: "doing", project: "ORB", key: "ORB-1" },
      { status: "todo", project: "Satellite" }, { status: "todo", project: "OLD" }, { status: "done", project: "OLD" }, { status: "waiting", project: "X" },
      { status: "review", priority: "p9" }, { status: "done", priority: "p2" },
    ]);
    put(ws, "content/projects/orbit/project.yaml", "version: 1\nkey: ORB\nname: Orbit\naliases: [Satellite]\n");
    put(ws, "content/tasks/T-0010-x.md", "");
    const tasks = open(ws).list();
    const usage = taskUsage(tasks, loadTaskSettings(at(ws).contentDir));
    assert.deepEqual(usage, {
      statuses: { todo: 3, doing: 1, blocked: 0, waiting: 1, done: 3, dropped: 0 },
      priorities: { p1: 2, p2: 1, p3: 0 },
      unknownStatuses: [{ id: "review", count: 1 }],
      unknownPriorities: [{ id: "p9", count: 1 }],
      unknownProjects: [{ label: "OLD", open: 1, total: 2 }, { label: "X", open: 1, total: 1 }],
      withoutProject: { open: 1, total: 2 },
      broken: 1,
      unread: [{ source: "content/tasks/T-0010-x.md", reason: "it is damaged" }],
    });
    // The Tasks page files a broken task under the default status and no project; here it is only in `broken`.
    const good = tasks.filter((t) => !t.broken);
    const projectOf = projectKeyOfChoices(projectChoices(at(ws).contentDir, good));
    for (const [id, n] of Object.entries(usage.statuses)) assert.equal(good.filter((t) => t.status === id).length, n, id);
    for (const p of usage.unknownProjects) assert.equal(good.filter((t) => inProject(t, { project: p.label }, projectOf)).length, p.total, p.label);
    assert.equal(good.filter((t) => inProject(t, { unfiled: true }, projectOf)).length, usage.withoutProject.total);
  });

  check("a reason is one of a fixed set of sentences, never a text of an error or a file", () => {
    assert.equal(plainReason(Object.assign(new Error("EACCES: permission denied, open 'C:\\x'"), { code: "EACCES" })), "not allowed (EACCES)");
    assert.equal(plainReason("EISDIR: illegal operation on a directory, read"), "a folder stands in its place (EISDIR)");
    assert.equal(plainReason("settings.yaml can't be read (EPERM)"), "not allowed (EPERM)");
    assert.equal(plainReason(Object.assign(new Error("database is locked"), { errcode: 5 })), "another task write is in progress");
    for (const text of ["Nested mappings are not allowed: secret text of the file", "the file is empty", "EWHATEVER: words"]) assert.equal(plainReason(text), "it is damaged");
  });

  check("a removed status, priority and project move their tasks in the same save", () => {
    const ws = workspace(USING);
    const form = open(ws).settings();
    task(ws, 5, { status: "blocked" }); // got the removed status after the form was read
    const r = open(ws).saveSettings(LESS, form.mtime, REMAP);
    assert.deepEqual(fieldsOf(ws), [...MOVED, "waiting - -"]);
    assert.deepEqual([r.moved, r.notMoved], [4, []]);
    assert.deepEqual(r.movedBy, [
      { kind: "status", from: "blocked", to: "waiting", count: 3 },
      { kind: "priority", from: "p3", to: "p2", count: 2 },
      { kind: "project", from: "BB", to: "AA", count: 2 },
    ]);
  });

  check("without a remap a task gets the default status, no priority and no project", () => {
    const ws = workspace(USING);
    const r = open(ws).saveSettings(LESS);
    assert.deepEqual(fieldsOf(ws), ["todo - -", "todo - -", "todo - -", "doing - AA"]);
    assert.deepEqual(r.movedBy.map((m) => m.to), ["todo", null, null]);
  });

  check("a locked task and a broken file are named with where they go, and the same remap finishes them", () => {
    const ws = workspace(USING);
    put(ws, "content/tasks/T-0005-x.md", "");
    const first = child<{ moved: number; notMoved: { id: string; reason: string; moves: unknown[] }[] }>([{ op: "renameSync", match: "T-0001-x.md", code: "EBUSY", times: 100 }], ws, "save");
    assert.equal(first.moved, 2);
    assert.deepEqual(first.notMoved, [
      { id: "T-0001", reason: "in use by another program (EBUSY)", moves: [{ kind: "status", from: "blocked", to: "waiting" }, { kind: "priority", from: "p3", to: "p2" }, { kind: "project", from: "BB", to: "AA" }] },
      { id: "T-0005", reason: "content/tasks/T-0005-x.md can't be read: it is damaged", moves: [] },
    ]);
    // Saved again with the same remap, although no setting has the removed ids any more.
    const second = open(ws).saveSettings(LESS, undefined, REMAP);
    assert.equal(second.moved, 1);
    assert.deepEqual(fieldsOf(ws).slice(0, 4), MOVED);
    assert.deepEqual(second.notMoved.map((n) => n.id), ["T-0005"]);
    assert.equal(fs.readFileSync(taskFile(ws, 5), "utf8"), "", "a broken file is never written");
    assert.ok(!fs.existsSync(path.join(ws, ".dodd", "tasks", "pending-moves.json")), "nothing is stored for later");
    // A save that removes and moves nothing does not list the broken file.
    assert.deepEqual(open(ws).saveSettings(LESS).notMoved, []);
  });

  check("without a turn to write no task is called damaged", () => {
    const reasons = (spoil: (run: string) => void) => {
      const ws = workspace(USING), run = path.join(ws, ".dodd", "run"), store = open(ws);
      fs.rmSync(run, { recursive: true, force: true });
      spoil(run);
      return [...new Set(store.saveSettings(LESS, undefined, REMAP).notMoved.map((n) => n.reason))];
    };
    const why = ["Dodd can't write in its folder .dodd"];
    assert.deepEqual(reasons((run) => fs.mkdirSync(path.join(run, "task-writes.sqlite"), { recursive: true })), why, "a folder in place of the database");
    assert.deepEqual(reasons((run) => fs.writeFileSync(run, "")), why, "a file in place of the folder run");
    assert.deepEqual(reasons((run) => fs.symlinkSync(path.join(run, "..", "nowhere"), run, "junction")), why, "a link to nowhere");
    assert.deepEqual(reasons((run) => { fs.mkdirSync(run); fs.writeFileSync(path.join(run, "task-writes.sqlite"), "no database, ".repeat(100)); }), why, "a damaged database");
  });

  check("tasks that can't be listed after the save don't make it a failed one", () => {
    const { readdirSync } = fs;
    /** Every listing after the write of `behind` fails, or only the first `times`. */
    const saved = (behind: string, times = Infinity, settings = LESS, remap: SettingsRemap | undefined = REMAP) => {
      const ws = workspace(USING);
      let left = times;
      const list = ((...args: Parameters<typeof readdirSync>) => { if (left-- > 0) throw Object.assign(new Error(`EACCES: permission denied, scandir '${ws}'`), { code: "EACCES" }); return readdirSync(...args); }) as typeof readdirSync;
      try {
        const { settings: now, moved, notMoved, unlisted } = duringWrites((to) => { if (to.endsWith(behind)) { fs.readdirSync = list; syncBuiltinESMExports(); } }, () => open(ws).saveSettings(settings, undefined, remap));
        return [now.statuses.some((s) => s.id === "blocked"), moved, notMoved.map((n) => [n.id, n.reason]), unlisted];
      } finally {
        fs.readdirSync = readdirSync;
        syncBuiltinESMExports();
      }
    };
    assert.deepEqual(saved("settings.yaml"), [false, 0, [], "not allowed (EACCES)"], "saved, and nobody knows which tasks are left");
    assert.deepEqual(saved("T-0003-x.md"), [false, 3, [], "not allowed (EACCES)"], "nor after they were moved");
    const why = "the tasks could not be listed: not allowed (EACCES)";
    assert.deepEqual(saved("settings.yaml", 1), [false, 0, [["T-0001", why], ["T-0002", why], ["T-0003", why]], undefined], "listed again, they are named");
    assert.deepEqual(saved("settings.yaml", Infinity, { ...BASE, defaultProject: "AA" }, undefined), [true, 0, [], undefined], "nothing was removed, so no task is left with it");
  });

  check("a project removed without a replacement is cleared by a second save that names it with an empty target", () => {
    const ws = workspace(USING);
    saveTaskSettings(at(ws).contentDir, LESS);
    open(ws).saveSettings(LESS, undefined, { projects: { BB: "" } });
    assert.equal(fieldsOf(ws)[0], "blocked p3 -", "only what the request names");
    assert.equal(fieldsOf(ws)[2], "todo p3 Beacon", "a label the request does not name is free text");
  });

  check("a status or a priority that is in no list moves only when the request names it", () => {
    const strays: Record<string, string>[] = [{ status: "parked" }, { status: "review" }, { status: "todo", priority: "p9" }, { status: "blocked" }];
    const ws = workspace(strays);
    const before = [1, 2, 3].map((n) => fs.readFileSync(taskFile(ws, n), "utf8"));
    const renamed = { ...BASE, statuses: BASE.statuses.map((s) => (s.id === "todo" ? { ...s, label: "Next" } : s)) };
    const rename = open(ws).saveSettings(renamed);
    assert.deepEqual([rename.moved, rename.movedBy, rename.notMoved], [0, [], []], "a new name moves nothing");
    const removed = open(ws).saveSettings({ ...LESS, projects: BASE.projects }, undefined, { statuses: { blocked: "waiting" } });
    assert.deepEqual(removed.movedBy, [{ kind: "status", from: "blocked", to: "waiting", count: 1 }]);
    assert.deepEqual([1, 2, 3].map((n) => fs.readFileSync(taskFile(ws, n), "utf8")), before, "not one letter of the others changed");
    const moved = open(ws).saveSettings({ ...LESS, projects: BASE.projects }, undefined, { statuses: { parked: "done" } });
    assert.deepEqual([moved.moved, moved.notMoved], [1, []]);
    assert.deepEqual(fieldsOf(ws), ["done - -", "review - -", "todo p9 -", "waiting - -"]);
    open(ws).saveSettings({ ...LESS, projects: BASE.projects }, undefined, { priorities: { p9: "" } });
    assert.deepEqual(fieldsOf(ws), ["done - -", "review - -", "todo - -", "waiting - -"]);
  });

  check("a file whose id is not its own is named, and no other task is written because of it", () => {
    const ws = workspace([{ status: "blocked" }, { status: "doing" }]);
    task(ws, 77, { status: "blocked" }, "T-0003-x.md");
    task(ws, 2, { status: "blocked" }, "T-0004-copy.md"); // carries the id of T-0002, which needs no move
    const copies = () => ["T-0003-x.md", "T-0004-copy.md", "T-0002-x.md"].map((f) => fs.readFileSync(path.join(at(ws).contentDir, "tasks", f), "utf8"));
    const before = copies();
    const r = open(ws).saveSettings(LESS, undefined, REMAP);
    assert.equal(r.moved, 1);
    assert.deepEqual(copies(), before);
    assert.deepEqual(r.notMoved.map((n) => [n.id, n.reason]), [
      ["T-0003", "content/tasks/T-0003-x.md is not the file of the id it names; correct it by hand"],
      ["T-0004", "content/tasks/T-0004-copy.md is not the file of the id it names; correct it by hand"],
    ]);
  });

  check("a free-text project keeps its label, also one with the name of a project removed earlier", () => {
    const ws = workspace(USING);
    open(ws).saveSettings(LESS, undefined, REMAP);
    task(ws, 5, { status: "todo", project: "Beacon" });
    task(ws, 6, { status: "todo", project: "OLD" });
    open(ws).saveSettings({ ...LESS, statuses: LESS.statuses.filter((s) => s.id !== "doing") });
    assert.deepEqual(fieldsOf(ws).slice(4), ["todo - Beacon", "todo - OLD"]);
  });

  check("a project that only has a new name keeps its tasks and their keys", () => {
    const ws = workspace([{ status: "todo", project: "Atlas", key: "AA-4" }, { status: "todo", project: "Old Atlas" }, { status: "todo", project: "AA", key: "AA-2" }]);
    saveTaskSettings(at(ws).contentDir, { ...BASE, projects: [{ key: "AA", name: "Atlas", aliases: ["Old Atlas"] }, PROJECTS[1]] });
    const r = open(ws).saveSettings({ ...BASE, projects: [{ key: "AA", name: "Aurora" }, PROJECTS[1]] });
    assert.deepEqual(open(ws).list().sort((a, b) => a.id.localeCompare(b.id)).map((t) => [t.project, t.key?.slice(0, 3)]), [["AA", "AA-"], ["AA", "AA-"], ["AA", "AA-"]]);
    assert.equal(open(ws).get("T-0001")?.key, "AA-4");
    assert.deepEqual([r.moved, r.notMoved], [2, []]);
  });

  check("a task changed or made during the save keeps the change, and one that still holds a removed value is named", () => {
    const ws = workspace(USING);
    let once = false;
    const r = duringWrites((to) => {
      if (once || !to.endsWith("T-0001-x.md")) return;
      once = true;
      fs.writeFileSync(taskFile(ws, 2), fs.readFileSync(taskFile(ws, 2), "utf8").replace("status: blocked", "status: done"));
      task(ws, 9, { status: "blocked" });
    }, () => open(ws).saveSettings(LESS, undefined, REMAP));
    assert.equal(fieldsOf(ws)[1], "done - -");
    assert.equal(r.moved, 2);
    assert.deepEqual(r.notMoved, [{ id: "T-0009", reason: "it was changed or made during the save", moves: [{ kind: "status", from: "blocked", to: "waiting" }] }]);
  });

  check("a save cut short after the settings is finished by the same save, with the same remap and mtime", () => {
    const ws = workspace(USING);
    const form = open(ws).settings();
    saveTaskSettings(at(ws).contentDir, LESS, form.mtime); // the process ended before the first task
    assert.equal(open(ws).saveSettings(LESS, form.mtime, { ...REMAP, projects: { BB: "AA", Beacon: "AA" } }).notMoved.length, 0);
    assert.deepEqual(fieldsOf(ws), MOVED);
    assert.throws(() => open(ws).saveSettings(BASE, form.mtime), /changed since they were read/);
  });

  check("when the settings can't be read back, no task moves and the same save finishes it", () => {
    const ws = workspace(USING);
    const form = open(ws).settings();
    const read = fs.readFileSync;
    const failed = duringWrites((to) => {
      if (!to.endsWith("settings.yaml")) return;
      fs.readFileSync = ((...args: Parameters<typeof read>) => {
        if (args[0] === settingsFile(ws)) throw Object.assign(new Error("EACCES: injected"), { code: "EACCES" });
        return read(...args);
      }) as typeof read;
      syncBuiltinESMExports();
    }, () => attempt(() => open(ws).saveSettings(LESS, form.mtime, REMAP)));
    assert.match(failed, /^threw The settings are saved in content\/tasks\/settings\.yaml, but it can't be read back, so no task was moved/);
    assert.equal(fieldsOf(ws)[0], "blocked p3 BB");
    assert.equal(open(ws).saveSettings(LESS, form.mtime, REMAP).moved, 3);
    // A limit: a task that stores the removed project's name, not its key, is not found by the same remap, as no
    // setting links the two any more. It stays as free text until a save names the label.
    assert.deepEqual(fieldsOf(ws), [MOVED[0], MOVED[1], "todo p2 Beacon", MOVED[3]]);
    open(ws).saveSettings(LESS, undefined, { projects: { Beacon: "AA" } });
    assert.deepEqual(fieldsOf(ws), MOVED);
  });

  check("whichever single read of the settings file fails, a save and Add project write nothing or keep everything", () => {
    // A registered project with directories of this machine in its row, and an old row that its aliases claim.
    const registered = () => {
      const ws = workspace([{ status: "todo", project: "BB" }]);
      put(ws, "content/tasks/settings.yaml", "projects:\n  - { key: AA, name: Atlas, dir: /made/up, dirs: [/made/other] }\n  - { key: OLDA, name: Old Atlas }\n  - { key: BB, name: Beacon }\n");
      put(ws, "content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\naliases: [OLDA]\n");
      return ws;
    };
    let named = 0;
    const writes: [string, (ws: string) => () => unknown][] = [
      ["save", (ws) => {
        const form = open(ws).settings();
        const input = { projects: form.projects.filter((p) => p.key !== "BB"), statuses: form.statuses, priorities: form.priorities };
        return () => { named = open(ws).saveSettings(input, form.mtime, { projects: { BB: "" } }, form.identityRevision).notMoved.length; };
      }],
      ["add project", (ws) => () => open(ws).addProject({ key: "CC", name: "Cairn" })],
    ];
    for (const [what, prepare] of writes) {
      let nth = 1;
      for (; ; nth += 1) {
        const ws = registered(), write = prepare(ws), before = fs.readFileSync(settingsFile(ws), "utf8");
        const read = fs.readFileSync;
        let reads = 0;
        fs.readFileSync = ((...args: Parameters<typeof read>) => {
          if (args[0] === settingsFile(ws) && ++reads === nth) throw Object.assign(new Error("EBUSY: injected"), { code: "EBUSY" });
          return read(...args);
        }) as typeof read;
        syncBuiltinESMExports();
        let result: string;
        try { result = attempt(write); }
        finally { fs.readFileSync = read; syncBuiltinESMExports(); }
        if (reads < nth) break;
        const after = fs.readFileSync(settingsFile(ws), "utf8");
        if (after !== before) for (const kept of ["/made/up", "/made/other", "OLDA"]) assert.ok(after.includes(kept), `${what}, read ${nth}: ${kept} is kept`);
        // A save that goes through has moved the task of the removed project, or names it.
        if (what === "save" && result === "done") assert.ok(fieldsOf(ws)[0] === "todo - -" || named === 1, `${what}, read ${nth}: ${fieldsOf(ws)[0]}`);
      }
      assert.ok(nth > 3, `${what} reads the file several times`);
    }
  });

  const text = fs.readFileSync(settingsFile(workspace()), "utf8");
  const refused = (r: ReturnType<typeof tried>, what: string) => {
    assert.ok(r.error, `${what}: load names it`);
    assert.match(r.save, /content\/tasks\/settings\.yaml/, `${what}: save`);
    assert.match(r.addProject, /content\/tasks\/settings\.yaml/, `${what}: add project`);
    assert.match(r.create, /content\/tasks\/settings\.yaml can't be used/, `${what}: create`);
    if (r.move !== "no task") assert.deepEqual([/can't be used/.test(r.move), r.rename], [true, "done"], `${what}: a task`);
  };

  check("every form of a settings file that isn't a good one is named, and nothing writes over it", () => {
    const BAD: [string, string | Uint8Array][] = [
      ["empty", ""], ["zero bytes inside", `${text}\0\0`], ["UTF-16", Buffer.from(`\uFEFF${text}`, "utf16le")], ["not UTF-8", Buffer.from("projects:\n  - {key: AA, name: Caf\xe9}\n", "latin1")],
      ["a list", "- a\n- b\n"], ["a bare word", "projects\n"], ["a lone CR after a comment", "# saved\rprojects: []\n"], ["projects not a list", "projects: none\n"],
      ["statuses not a list", "statuses: all\n"], ["statuses with nothing under it", "projects: []\nstatuses:\n"], ["not YAML", "statuses: [this is: not"],
    ];
    for (const [what, bad] of BAD) {
      const ws = workspace([{ status: "blocked", project: "BB", key: "BB-1" }]);
      put(ws, "content/tasks/settings.yaml", bad);
      refused(tried(ws), what);
      assert.deepEqual(fs.readFileSync(settingsFile(ws)), Buffer.from(bad as string), what);
      const left = fs.readFileSync(taskFile(ws, 1), "utf8");
      for (const line of ["status: blocked", "project: BB", "key: BB-1"]) assert.ok(left.includes(`\n${line}\n`), `${what}: no task moved (${line})`);
    }
    const folder = workspace();
    fs.rmSync(settingsFile(folder));
    fs.mkdirSync(settingsFile(folder));
    refused(tried(folder), "a folder in its place");
    const file = workspace();
    fs.rmSync(path.join(file, "content", "tasks"), { recursive: true });
    put(file, "content/tasks", "not a folder");
    refused(tried(file), "a file in place of content/tasks");
    const locked = workspace([{ status: "blocked" }]);
    for (const op of ["statSync", "lstatSync", "readFileSync"]) refused(child<ReturnType<typeof tried>>([{ op, match: "settings.yaml", code: "EACCES", times: 1000 }], locked, "tried"), `not allowed: ${op}`);
    assert.equal(fs.readFileSync(settingsFile(locked), "utf8"), text);
    assert.equal(tried(locked).error, undefined, "fine again");
  });

  check("a good file and a missing one are read and written as before", () => {
    const GOOD: [string, string | null][] = [
      ["missing", null], ["only comments", "# nothing set\n\n"], ["with a byte order mark", `\uFEFF${text}`], ["an empty projects list", "projects:\n"], ["CRLF line ends", text.replace(/\n/g, "\r\n")],
    ];
    for (const [what, good] of GOOD) {
      const ws = workspace();
      if (good === null) fs.rmSync(settingsFile(ws));
      else put(ws, "content/tasks/settings.yaml", good);
      const r = tried(ws);
      assert.deepEqual([r.error, r.save, r.addProject, r.create], [undefined, "done", "done", "done"], what);
    }
  });
} finally {
  for (const ws of made) fs.rmSync(ws, { recursive: true, force: true });
}
console.log(`task usage selftest: ${passed} passed`);
