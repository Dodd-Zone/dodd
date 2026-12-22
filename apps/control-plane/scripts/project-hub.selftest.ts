// @selftest react-server
// Self-test: the project pages (G2a, G2b; contract U6-U8). The loader reads a disposable workspace with
// three kinds of project (a manifest, a legacy task-settings row, a manifest that does not validate); the
// a read writes nothing; the rail lists Projects under Work. The markup is project-register.selftest.ts.
// Run: node --conditions=react-server --import tsx scripts/project-hub.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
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
  // A free-text label no project claims: the store keeps it as typed, and the Tasks page still counts the task (V60-22).
  const stray = store.create({ title: "Side work under a label no project claims", project: "side-project", status: "todo" }, "Notes.\n");
  put("content/missions/2026-12-01-hardening/README.md", '---\ntype: mission\nschema_version: 1\nstatus: active\ncreated: "2026-12-01"\npriority: P1\ntags: []\nproject: ATL\n---\n\n# Mission: Deployment hardening\n\n## Objective\n\nHarden.\n');
  // A task-settings-only project (WEB) with a mission and a recorded session of its own.
  put("content/missions/2026-12-02-site/README.md", '---\ntype: mission\nschema_version: 1\nstatus: active\ncreated: "2026-12-02"\npriority: P1\ntags: []\nproject: WEB\n---\n\n# Mission: Relaunch the site\n\n## Objective\n\nShip.\n');
  put("content/missions/2026-12-02-site/sessions/2026-12-03-first-pass/summary.md", '---\nschema: 3\ntitle: "Session: First pass on the site"\ndate: "2026-12-03"\n---\n\n# First pass\n\nDone.\n');
  askDecision(path.join(root, ".dodd"), { question: "Approve the evidence retention policy?", options: ["yes", "no"], asked_by: { kind: "task", ref: tasks[0].id } }, { resolveTask: (ref: string) => store.get(ref)?.id ?? null });

  const { loadProjects } = await import("../lib/data/projects");
  const { buildProjects } = await import("../lib/projects-model");
  const { resolveNav, activePageId } = await import("../lib/nav");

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
    const atlas = model.projects.find((p) => p.key === "ATL")!;
    assert.deepEqual([atlas.open, atlas.closed, atlas.late, atlas.questions, atlas.accent], [5, 1, 2, 1, "#f3b15d"]);
    assert.deepEqual(atlas.repos, ["atlas-core", "atlas-infra"]);
    assert.deepEqual(atlas.missions.map((m) => m.title), ["Deployment hardening"]);
    assert.equal(model.projects.find((p) => p.key === "LDG")!.status, "paused");
    assert.equal(model.projects.find((p) => p.key === "WEB")!.status, "active", "a row with no manifest counts as active");
    assert.equal(model.unassigned.open, 3, "tasks with no project");
  });

  await check("V60-22: the total is every open task, and its parts (in projects, none, other labels) add up to it", async () => {
    const { isOpen } = await import("@dodd/tasks/derive");
    const everyOpen = [...tasks, stray].filter(isOpen).length; // what the Tasks page lists as open
    assert.equal(model.openTotal, everyOpen);
    assert.deepEqual(model.otherLabels, [{ label: "side-project", open: 1 }], "a label no project claims is counted, not dropped");
    const inProjects = model.projects.reduce((n, p) => n + p.open, 0);
    assert.equal(inProjects + model.unassigned.open + model.otherLabels.reduce((n, o) => n + o.open, 0), model.openTotal);
  });

  await check("U8: a project's detail, and no detail for an unknown key", () => {
    const d = detail("ATL")!;
    assert.equal(d.openTasks.length, 5);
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
    assert.ok(detail("ATL")!.recent.some((r) => r.kind === "mission" && r.title === "Deployment hardening"));
  });

  await check("a page read writes nothing", () => {
    detail("ATL");
    assert.equal(snapshot(), before);
  });

  await check("the empty workspace has no projects and no failure", () => {
    const empty = buildProjects({ manifests: [], invalid: [], settingsProjects: [], tasks: [], projectOf: () => null, statusLabels: {}, missions: [], sessions: [], questions: [], today: "2026-12-14" });
    assert.deepEqual([empty.projects, empty.invalid, empty.unassigned, empty.openTotal, empty.otherLabels], [[], [], { open: 0, tasks: [] }, 0, []]);
    assert.equal(empty.detail("ATL"), null);
  });

  await check("Work lists Projects first (frame 0149), and its pages belong to it", () => {
    const { destinations } = resolveNav();
    assert.deepEqual(destinations.find((d) => d.id === "work")!.children.map((c) => c.id).slice(0, 3), ["projects", "tasks", "missions"]);
    const pages = destinations.flatMap((d) => d.children);
    assert.equal(activePageId(pages, "/projects"), "projects");
    assert.equal(activePageId(pages, "/projects/ATL"), "projects");
  });

  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\nproject hub selftest: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
