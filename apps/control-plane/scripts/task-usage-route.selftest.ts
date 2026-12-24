// @selftest react-server
// GET /api/tasks/usage and PUT /api/tasks/settings on a made-up workspace:
//   - every source (tasks folder, a task file, settings.yaml, the projects folder, a project.yaml) once missing,
//     damaged and not allowed, then fine again: only missing counts as empty, the others are named without a path,
//     and the good sources stay;
//   - the save answers settings and moved as before, plus movedBy and notMoved;
//   - a write from anything but the dashboard's own page is refused.
//
//   node --conditions=react-server --import tsx scripts/task-usage-route.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { TaskUsage } from "@dodd/tasks";

const SELF = fileURLToPath(import.meta.url);
const APP = path.join(path.dirname(SELF), "..");

// The child that reads with an injected fault (ops/scripts/lib/fault-preload.mjs); DODD_HOME is its workspace.
if (process.env.USAGE_READ) {
  void import("../app/api/tasks/usage/route").then(async ({ GET }) => console.log(JSON.stringify(await (await GET()).json())));
} else {
  void main();
}

async function main() {
  const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-task-usage-route-"));
  Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
  for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];
  const at = (rel: string) => path.join(workspace, rel);
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  };
  const SETTINGS = "content/tasks/settings.yaml", MANIFEST = "content/projects/orbit/project.yaml", TASK = "content/tasks/T-0001-x.md";
  const task = (id: string, fields: string) => `---\nid: ${id}\ntitle: ${id}\n${fields}\n---\n`;
  put("dodd.config.yaml", "{}\n");
  put(SETTINGS, "projects:\n  - {key: AA, name: Atlas}\nstatuses:\n  - {id: todo, label: To do, category: open}\n  - {id: parked, label: Parked, category: waiting}\n  - {id: done, label: Done, category: closed}\n");
  put(MANIFEST, "version: 1\nkey: ORB\nname: Orbit\n");
  put(TASK, task("T-0001", "status: parked\nproject: AA"));
  put("content/tasks/T-0002-x.md", task("T-0002", "status: todo\nproject: ORB\nkey: ORB-1"));
  put("content/tasks/T-0003-x.md", task("T-0003", "status: todo\nproject: OLD"));

  const { GET } = await import("../app/api/tasks/usage/route");
  const read = async () => (await GET()).json() as Promise<TaskUsage>;
  const faulted = (op: string, match: string): TaskUsage => {
    const preload = pathToFileURL(path.join(APP, "../../ops/scripts/lib/fault-preload.mjs")).href;
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", preload, "--import", "tsx", SELF], {
      cwd: APP, encoding: "utf8", windowsHide: true,
      env: { ...process.env, USAGE_READ: "1", DODD_FAULTS: JSON.stringify([{ op, match, code: "EACCES", times: 1000 }]) },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as TaskUsage;
  };
  const sources = (u: TaskUsage) => u.unread.map((s) => s.source);
  const noPath = (u: TaskUsage) => assert.ok(!JSON.stringify(u).includes(path.basename(workspace)), JSON.stringify(u.unread));
  let passed = 0;
  const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };
  /** Breaks one file or folder, reads, puts it back and reads again. */
  const without = async (rel: string, broken: (() => void) | null, then: (u: TaskUsage) => void) => {
    fs.renameSync(at(rel), at(`${rel}.away`));
    try { broken?.(); then(await read()); }
    finally { fs.rmSync(at(rel), { recursive: true, force: true }); fs.renameSync(at(`${rel}.away`), at(rel)); }
    assert.deepEqual(await read(), fine, `${rel} is fine again`);
  };

  const fine = await read();
  try {
    await check("the usage of the workspace", () => {
      assert.deepEqual(fine, {
        statuses: { todo: 2, parked: 1, done: 0 }, priorities: { p1: 0, p2: 0, p3: 0 }, unknownStatuses: [], unknownPriorities: [],
        unknownProjects: [{ label: "OLD", open: 1, total: 1 }], withoutProject: { open: 0, total: 0 }, broken: 0, unread: [],
      });
    });

    await check("settings.yaml: missing is the defaults; damaged and not allowed are named and call nothing unknown", async () => {
      await without(SETTINGS, null, (u) => { assert.deepEqual(u.unread, []); assert.deepEqual(u.unknownStatuses, [{ id: "parked", count: 1 }]); });
      const unusable = (u: TaskUsage) => {
        assert.deepEqual(sources(u), [SETTINGS]);
        assert.deepEqual([u.statuses, u.priorities, u.unknownStatuses, u.unknownProjects, u.withoutProject.open], [{ parked: 1, todo: 2 }, {}, [], [], null]);
        noPath(u);
      };
      await without(SETTINGS, () => put(SETTINGS, "statuses: [not: closed"), unusable);
      await without(SETTINGS, () => fs.mkdirSync(at(SETTINGS)), unusable);
      for (const op of ["statSync", "readFileSync"]) {
        const u = faulted(op, "settings.yaml");
        unusable(u);
        assert.equal(u.unread[0].reason, "not allowed (EACCES)");
      }
      assert.deepEqual(await read(), fine);
    });

    await check("the tasks folder: missing is no tasks; damaged and not allowed are named and give no numbers", async () => {
      await without("content/tasks", null, (u) => { assert.deepEqual(u.unread, []); assert.equal(u.statuses.todo, 0); });
      const none = (u: TaskUsage) => {
        assert.ok(sources(u).includes("content/tasks"), JSON.stringify(u.unread));
        assert.deepEqual([u.statuses, u.priorities, u.unknownProjects], [{}, {}, []]);
        noPath(u);
      };
      await without("content/tasks", () => put("content/tasks", "not a folder"), none);
      none(faulted("readdirSync", "content/tasks"));
      assert.deepEqual(await read(), fine);
    });

    await check("one task file: missing is no task; damaged and not allowed are one broken task, the others stay", async () => {
      await without(TASK, null, (u) => assert.deepEqual([u.statuses.parked, u.statuses.todo, u.broken, u.unread], [0, 2, 0, []]));
      const one = (u: TaskUsage) => {
        assert.deepEqual([u.statuses.parked, u.statuses.todo, u.broken, sources(u)], [0, 2, 1, [TASK]]);
        noPath(u);
      };
      await without(TASK, () => put(TASK, ""), one);
      one(faulted("readFileSync", "T-0001-x.md"));
      assert.deepEqual(await read(), fine);
    });

    await check("a project file: missing is no project; while one is damaged or not allowed it is named and no label is unknown", async () => {
      await without(MANIFEST, null, (u) => assert.deepEqual([u.unknownProjects.map((p) => p.label), u.unread], [["OLD", "ORB"], []]));
      const named = (u: TaskUsage) => {
        assert.deepEqual([u.unknownProjects, sources(u), u.statuses], [[], [MANIFEST], fine.statuses]);
        noPath(u);
      };
      await without(MANIFEST, () => put(MANIFEST, "key: [unclosed"), named);
      named(faulted("readFileSync", "project.yaml"));
      assert.deepEqual(await read(), fine);
    });

    await check("the projects folder: missing is no projects; damaged and not allowed are named and call no label unknown", async () => {
      await without("content/projects", null, (u) => assert.deepEqual([u.unknownProjects.map((p) => p.label), u.unread], [["OLD", "ORB"], []]));
      const none = (u: TaskUsage) => {
        assert.deepEqual([u.unknownProjects, sources(u), u.statuses], [[], ["content/projects"], fine.statuses]);
        noPath(u);
      };
      await without("content/projects", () => put("content/projects", "not a folder"), none);
      const closed = faulted("readdirSync", "content/projects");
      none(closed);
      assert.equal(closed.unread[0].reason, "not allowed (EACCES)");
      assert.deepEqual(await read(), fine);
    });

    const { NextRequest } = await import("next/server");
    const { middleware } = await import("../middleware");
    const { PUT } = await import("../app/api/tasks/settings/route");
    const HOST = "127.0.0.1:38472";
    await check("a write from anything but the dashboard's own page is refused", () => {
      const put_ = (headers: Record<string, string>) => middleware(new NextRequest(`http://${HOST}/api/tasks/settings`, { method: "PUT", headers })).status;
      assert.equal(put_({ host: HOST, origin: `http://${HOST}` }), 200);
      assert.equal(put_({ host: HOST, origin: "https://example.org" }), 403);
      assert.equal(put_({ host: "dash.example.org", origin: "https://dash.example.org" }), 403);
      assert.equal(put_({ host: "dash.example.org" }), 403);
    });

    await check("the save answers as before, with movedBy and notMoved", async () => {
      const { taskStore } = await import("../lib/data/tasks");
      const s = taskStore().settings();
      const settings = { projects: s.projects.filter((p) => p.key === "AA"), statuses: s.statuses.filter((x) => x.id !== "parked"), priorities: s.priorities };
      const res = await PUT(new Request(`http://${HOST}/api/tasks/settings`, { method: "PUT", body: JSON.stringify({ settings, ifMtime: s.mtime, ifIdentity: s.identityRevision, remap: { statuses: { parked: "done" } } }) }));
      const body = await res.json() as Record<string, unknown>;
      assert.equal(res.status, 200, JSON.stringify(body));
      assert.deepEqual(Object.keys(body), ["settings", "moved", "movedBy", "notMoved", "readAt"]);
      assert.deepEqual([body.moved, body.movedBy, body.notMoved], [1, [{ kind: "status", from: "parked", to: "done", count: 1 }], []]);
    });
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
  console.log(`task usage route selftest: ${passed} passed`);
  process.exit(0);
}
