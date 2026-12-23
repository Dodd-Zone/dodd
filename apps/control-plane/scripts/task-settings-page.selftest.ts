// @selftest react-server
// The loader of Task settings (lib/pages/task-settings.ts) on a made-up workspace: when a record was deleted, and every source (the settings, the
// task folder, both folders of the trash, one file in each) once missing, damaged or not allowed: only missing is empty, the others are named.
//   node --conditions=react-server --import tsx scripts/task-settings-page.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PageView } from "../lib/pages/page-view";
import type { TaskSettingsPage } from "../lib/pages/task-settings-view";

type View = PageView<TaskSettingsPage>;
const SELF = fileURLToPath(import.meta.url);
const APP = path.join(path.dirname(SELF), "..");
// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
const load = async () => (await import("../lib/pages/task-settings")).loadTaskSettingsPage();

// The child that reads with an injected fault (ops/scripts/lib/fault-preload.mjs); DODD_HOME is its workspace.
if (process.env.PAGE_READ) void load().then((view) => console.log(JSON.stringify(view)));
else void main();

async function main() {
  const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-task-settings-page-"));
  Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
  for (const key of ["DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];
  const at = (rel: string) => path.join(workspace, rel);
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  };
  const faulted = (op: string, match: string): View => {
    const preload = pathToFileURL(path.join(APP, "../../ops/scripts/lib/fault-preload.mjs")).href;
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", preload, "--import", "tsx", SELF], {
      cwd: APP, encoding: "utf8", windowsHide: true,
      env: { ...process.env, PAGE_READ: "1", DODD_FAULTS: JSON.stringify([{ op, match, code: "EACCES", times: 1000 }]) },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as View;
  };
  const named = (view: View) => view.partial.map((p) => p.name);
  const titles = (view: View) => view.trash?.map((r) => r.title);
  let passed = 0;
  const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };

  put("dodd.config.yaml", "{}\n");
  put("content/tasks/T-0001-x.md", "---\nid: T-0001\ntitle: Here\nstatus: todo\n---\n");
  try {
    await check("a workspace without a trash has an empty one", async () => {
      const view = await load();
      assert.deepEqual([view.trash, view.partial, view.error], [[], [], undefined]);
      assert.equal(view.usage?.statuses.todo, 1);
      assert.equal(view.settings?.statuses.length, 6);
    });

    // Edited long ago and moved here now, as the trash does it.
    const old = new Date("2026-01-02T03:04:05Z");
    put("content/old-task.md", "---\nid: T-0002\nkey: AA-2\ntitle: Old refund export\nstatus: done\n---\n");
    put("content/old-note.md", "---\ntitle: A deleted note\n---\nText\n");
    fs.mkdirSync(at("content/.trash/tasks"), { recursive: true });
    fs.mkdirSync(at("content/.trash/inbox"), { recursive: true });
    const from = Date.now() - 1000;
    for (const [name, to] of [["old-task.md", "tasks/T-0002-x.md"], ["old-note.md", "inbox/old-note.md"]] as const) {
      fs.utimesSync(at(`content/${name}`), old, old);
      fs.renameSync(at(`content/${name}`), at(`content/.trash/${to}`));
    }

    await check("a record says when it was deleted, not when it was last edited", async () => {
      const view = await load();
      assert.deepEqual(view.trash?.map(({ kind, id, recordKey }) => [kind, id, recordKey]).sort(), [["note", "inbox/old-note.md", undefined], ["task", "T-0002", "AA-2"]]);
      for (const record of view.trash!) assert.ok(Date.parse(record.deleted) >= from, `${record.id}: ${record.deleted}`);
    });

    await check("a trash that can't be read is named, and the other half stays", () => {
      const tasks = faulted("readdirSync", ".trash/tasks"), notes = faulted("readdirSync", ".trash/inbox");
      assert.deepEqual([named(tasks), titles(tasks)], [["The deleted tasks"], ["A deleted note"]]);
      assert.deepEqual([named(notes), titles(notes)], [["The deleted notes"], ["Old refund export"]]);
      assert.equal(faulted("readdirSync", ".trash").trash, null, "nothing is known, so it is not empty");
      // The other half is there and has nothing in it.
      const note = at("content/.trash/inbox/old-note.md"), away = at("content/old-note.md");
      fs.renameSync(note, away);
      const half = faulted("readdirSync", ".trash/tasks");
      fs.renameSync(away, note);
      assert.equal(half.trash, null, "what can't be read may hold something");
      assert.equal(half.partial.length, 1);
    });

    await check("one task in the trash that can't be opened says so in its row", () => {
      const view = faulted("readFileSync", "T-0002-x.md");
      assert.deepEqual([named(view), titles(view)?.sort()], [[], ["A deleted note", "Broken task file: T-0002-x.md"]]);
    });

    await check("tasks that can't be counted are named, and the settings stay", () => {
      const view = faulted("readdirSync", "content/tasks");
      assert.ok(named(view).includes("content/tasks"), named(view).join());
      assert.equal(view.settings?.statuses.length, 6);
    });

    await check("a damaged settings file is its own alert, not one of the parts", async () => {
      put("content/tasks/settings.yaml", "statuses: [\n");
      const view = await load();
      assert.ok(view.settings?.error);
      assert.deepEqual(named(view), []);
      assert.ok(!JSON.stringify([view.partial, view.trash]).includes(path.basename(workspace)), "no path of this PC");
    });
    console.log(`task-settings-page: ${passed} checks passed`);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}
