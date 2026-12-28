// @selftest react-server, slow
// Self-test: the big made-up workspace (e2e/fixtures/lab-size.mjs, mode `lab` of the generator).
//   - the same time gives the same files, byte for byte;
//   - every count that it promises is what the dashboard's own readers find, and so are its uneven spots;
//   - each scenario changes one thing, and the reader of that thing reports it.
// Run: node --conditions=react-server --import tsx scripts/lab-size.selftest.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-lab-size-")));
const NOW = Date.now();
const generate = (name: string) => {
  const args = ["--import", "tsx", "e2e/fixtures/e2e-workspace.ts", "lab", path.join(tmp, name)];
  return JSON.parse(execFileSync(process.execPath, args, { cwd: path.join(import.meta.dirname, ".."), encoding: "utf8", env: { ...process.env, E2E_NOW: new Date(NOW).toISOString() } })) as Record<string, string>;
};
const { root, ...homes } = generate("a");
assert.equal(homes.DODD_SCHEDULER, "0", "a dashboard on it starts none of its jobs");
Object.assign(process.env, homes, { DODD_HOME: root });
// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

/** Every file by its place, with its content; where the workspace lies is taken out of it. */
const files = (name: string) => new Map([name, `${name}-homes`].flatMap((dir) => fs.readdirSync(path.join(tmp, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
  const file = path.join(e.parentPath, e.name);
  const text = fs.readFileSync(file).toString("latin1").replaceAll(JSON.stringify(path.join(tmp, dir)).slice(1, -1), "");
  return [path.relative(path.join(tmp, dir), file), createHash("sha256").update(text).digest("hex")] as const;
})));

test("the big workspace", { timeout: 180_000 }, async (t) => {
  // @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
  const { COUNTS, NAMES, scenario } = await import("../e2e/fixtures/lab-size.mjs");
  const { taskStore } = await import("../lib/data/tasks");
  const { isOpen, isOverdue } = await import("@dodd/tasks/derive");
  const { getItems } = await import("../lib/data/server");
  const { getLessonsState } = await import("../lib/data/lessons");
  const { readInbox } = await import("../lib/data/inbox");
  const { sessionTreeHomes, sessionTrees } = await import("../lib/data/sessions");
  const { loadRoadmaps } = await import("../lib/data/roadmaps");
  const { streamsByMission } = await import("../lib/mission-checkpoints");
  const { loadRoadmap } = await import("../lib/data/roadmaps");
  const { getJobsService, jobsWithState } = await import("../lib/jobs");
  const { jobFails } = await import("../lib/job-health");
  const { contributions } = await import("../lib/data/contributions");
  const { releasesWaiting } = await import("../lib/data/install");
  const { bumpContentGeneration, closeContentWatchers } = await import("../lib/content-watch");
  const { readProposals } = await import("@dodd/lessons");
  const { createProjectContextService } = await import("@dodd/project-context");
  after(() => {
    getJobsService().close();
    closeContentWatchers();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  await t.test("the same time, the same files", () => {
    generate("b");
    const [one, two] = [files("a"), files("b")];
    assert.deepEqual([...one].filter(([file, hash]) => two.get(file) !== hash).map(([file]) => file), []);
    assert.equal(one.size, two.size);
  });

  const items = await getItems();
  const missions = items.filter((i) => i.kind === "mission");
  const tasks = taskStore().list();
  const open = tasks.filter(isOpen);

  await t.test("the counts that it promises", async () => {
    const proposals = readProposals(root).items as { status: string }[];
    // No page reads next steps any more, so they are counted in the files: the open boxes under that heading, of missions and their sessions.
    const written = fs.readdirSync(path.join(root, "content", "missions"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(root, "content", "missions", f), "utf8"));
    const nextSteps = written.reduce((n, text) => n + (/^## Next steps\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(text)?.[1].match(/^- \[ \]/gm)?.length ?? 0), 0);
    assert.deepEqual({
      openTasks: open.filter((x) => x.id !== "T-0900").length, closedTasks: tasks.filter((x) => !isOpen(x)).length, nextSteps, proposals: proposals.filter((p) => p.status === "pending").length,
      sessions: (await sessionTrees(sessionTreeHomes())).reduce((n, tree) => n + tree.rows.length, 0), activeMissions: missions.filter((m) => m.status === "active").length, missions: missions.length,
      roadmaps: loadRoadmaps().length, notes: readInbox().notes.length, lessons: getLessonsState().lessons.length,
    }, COUNTS);
    assert.ok(items.length > 400, `${items.length} documents in the Library`);
    assert.ok(jobsWithState().length >= 16, "the jobs of two packs and those of the core that every install lists");
  });

  await t.test("uneven on purpose", () => {
    const by = new Map<string, number>();
    for (const x of open) by.set(x.project ?? "", (by.get(x.project ?? "") ?? 0) + 1);
    assert.ok(by.get("ATLAS")! > 60 && by.get("LUMEN") === 1 && !by.has("ZEPHYR"), "one busy project, some quiet ones, one with nothing");
    assert.ok(open.some((x) => x.title.length > 150) && open.some((x) => x.title.length > 80 && !x.title.includes(" ")), "long titles, also without a space");
    const due = open.map((x) => Date.parse(x.due ?? "")).filter(Number.isFinite);
    assert.ok(Math.min(...due) < NOW - 300 * 864e5 && Math.max(...due) > NOW + 300 * 864e5, "old and future dates");
    assert.ok(taskStore().get("T-0900")?.broken, "one task file can't be read");
    assert.ok(missions.some((m) => /^## Objective\s+## /m.test(fs.readFileSync(path.join(root, "content", "missions", m.slug!, "README.md"), "utf8"))), "a mission with an empty section");
    const streams = streamsByMission(loadRoadmaps().map((r) => loadRoadmap(r.slug)!));
    assert.deepEqual([...streams.values()].map((list) => list.reduce((n, s) => n + s.steps.length, 0)).sort((a, b) => a - b), [1, 12], "a mission with one checkpoint and one with twelve");
  });

  const jobFailing = () => jobsWithState().filter(jobFails).map((j) => j.name);
  const drifting = () => loadRoadmaps().filter((r) => r.driftCount).map((r) => r.slug);
  const stale = () => createProjectContextService({ workspaceRoot: root }).listUpdates({ project: "ATLAS" }).updates.filter((u) => u.status === "conflict").length;
  const waiting = async () => (await releasesWaiting()).filter((r) => r.name !== "Dodd core").map((r) => `${r.name} ${r.from} ${r.to}`);
  const overdue = () => taskStore().list().filter((x) => isOverdue(x) && x.id === "T-0902").map((x) => x.title);
  const cases: Record<string, [before: unknown, after: unknown, read: () => unknown]> = {
    "job-fails": [["content-review"], ["content-health", "content-review"], () => jobFailing().sort()],
    "step-drifts": [[], ["drifting"], drifting],
    "proposal-stale": [0, 1, stale],
    "release-waits": [[], ["studio-tools 1.0.0 1.1.0"], waiting],
    "task-overdue": [[], ["Send the numbers to the auditor"], overdue],
    // What is wrong with a pack is remembered for a while, so this is looked at once.
    "pack-breaks": [null, 1, () => contributions().problems.overview.filter((p) => p.startsWith("studio-tools")).length],
  };
  assert.deepEqual(Object.keys(cases), NAMES, "each scenario has a check");
  for (const [name, [before, then, read]] of Object.entries(cases)) await t.test(`scenario ${name}`, async () => {
    if (before !== null) assert.deepEqual(await read(), before, "before it");
    // As if started from a git hook, whose environment leads to the repository of the hook.
    const hook = path.join(tmp, "hook");
    Object.assign(process.env, { GIT_DIR: path.join(hook, ".git"), GIT_WORK_TREE: hook, GIT_INDEX_FILE: path.join(hook, "index") });
    try { await scenario(name, root, NOW); } finally { for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete process.env[key]; }
    assert.ok(!fs.existsSync(hook), "nothing is written into the repository of the hook");
    bumpContentGeneration();
    assert.deepEqual(await read(), then, "with it");
  });
});
