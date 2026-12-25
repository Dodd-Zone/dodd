import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ActionError, bindActionGrant, type ActionActor } from "@dodd/core-lib/actions";
import { moduleRootsOf } from "@dodd/core-lib/pack-commands";
import { stringifyPacksLock } from "@dodd/core-lib/pack-host";
import { taskActionContext, taskGetAction, taskUpdateAction } from "./actions.ts";
import { bindInstalledTaskGet, installedTaskSubject, type InstalledTaskGrant } from "./installed-actions.ts";
import { openTaskStore, revisionOf } from "./store.ts";

const workspace = mkdtempSync(join(tmpdir(), "dodd shared actions "));
const contentDir = join(workspace, "content");
const stateDir = join(workspace, ".dodd");
const paths = { contentDir, stateDir };
const core = fileURLToPath(new URL("../../../", import.meta.url));
const stale = "2000-01-01T00:00:00.000Z";
const code = (expected: ActionError["code"]) => (e: unknown) => e instanceof ActionError && e.code === expected;
const cli = (...args: string[]) => spawnSync(process.execPath, [
  join(core, "ops", "scripts", "dodd.mjs"), "task-get", "--core", core, "--ws", workspace, ...args,
], { cwd: workspace, encoding: "utf8", windowsHide: true });

function checkInstalledTaskGrant(
  request: { id: string; if_updated: string },
  key: string,
  unrelated: string,
  unassigned: string,
  unrelatedFile: string,
) {
  const packId = "fixture-pack";
  const packDir = join(workspace, "packs", packId);
  const moduleRoot = join(packDir, "modules");
  const moduleDir = join(moduleRoot, "fixture");
  mkdirSync(moduleDir, { recursive: true });
  writeFileSync(join(moduleDir, "dodd.module.yaml"), "name: fixture\n");
  const manifest = join(packDir, "dodd.pack.yaml");
  writeFileSync(manifest, JSON.stringify({
    schema: "dodd.pack/1", id: packId, version: "1.0.0", packApi: 1,
    host: { core: ">=0.50.0 <1.0.0" },
    contributions: [{ id: "fixture", type: "provider", entry: "provider.mjs" }],
  }));
  const artifactFile = join(packDir, "provider.mjs");
  const original = "export default 'synthetic pack';\n";
  writeFileSync(artifactFile, original);
  const config = "moduleRoots:\n  - '" + moduleRoot.replaceAll("\\", "/") + "'\n";
  writeFileSync(join(workspace, "dodd.config.yaml"), config);

  const host = {
    workspaceRoot: workspace, coreRoot: core,
    coreVersion: JSON.parse(readFileSync(join(core, "package.json"), "utf8")).version as string,
    readCandidates: (root: string) => moduleRootsOf(root).flatMap((moduleRoot) =>
      readdirSync(moduleRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(moduleRoot, entry.name, "dodd.module.yaml")))
        .map(({ name }) => ({ name, root: moduleRoot }))),
  };
  const subject = installedTaskSubject(host, packId);
  assert.ok(subject, "active lockless pack with an installed identity");
  const approved = { ...subject, action: "task.get", projects: ["ORBIT"] };
  let grant: InstalledTaskGrant | null = null;
  const pack = bindInstalledTaskGet(host, packId, () => grant);
  const denied = (error: unknown) => {
    assert.deepEqual(error, new ActionError("out-of-scope"));
    assert.deepEqual(Object.keys(error as ActionError), ["code"]);
    return true;
  };
  const inaccessible = (handle = pack) => {
    assert.equal(handle.available(), false);
    assert.throws(() => handle.invoke(request), denied);
  };

  inaccessible();
  grant = approved;
  assert.equal(pack.available(), true);
  const allowed = pack.invoke(request);
  assert.deepEqual(allowed.receipt, { action: "task.get", target: request.id, revision: request.if_updated });
  assert.deepEqual(pack.invoke({ id: key }), allowed);
  assert.throws(() => pack.invoke({ ...request, if_updated: stale }), code("stale"));
  for (const id of [unrelated, unassigned, "T-9999"]) {
    assert.throws(() => pack.invoke({ id, if_updated: stale, actor: { kind: "dashboard" } }), denied);
  }
  const saved = readFileSync(unrelatedFile);
  writeFileSync(unrelatedFile, "---\ntitle: [unterminated\nproject: OTHER\n---\n");
  assert.throws(() => pack.invoke({ id: unrelated }), denied);
  assert.deepEqual(pack.invoke({ id: key }), allowed);
  writeFileSync(unrelatedFile, saved);

  for (const wrong of [
    { ...approved, projects: [] }, { ...approved, action: "task.update" },
    { ...approved, packId: "another-pack" }, { ...approved, version: "2.0.0" },
  ]) {
    grant = wrong;
    inaccessible();
  }
  inaccessible(bindInstalledTaskGet(host, packId, () => { throw new Error("private grant store path"); }));
  grant = null;
  inaccessible();
  grant = approved;

  const twin = join(workspace, "second workspace");
  mkdirSync(join(twin, "content", "tasks"), { recursive: true });
  writeFileSync(join(twin, "dodd.config.yaml"), config);
  symlinkSync(stateDir, join(twin, ".dodd"), "junction");
  const twinHost = { ...host, workspaceRoot: twin };
  const twinSubject = installedTaskSubject(twinHost, packId);
  assert.ok(twinSubject);
  assert.notEqual(twinSubject.workspace, subject.workspace);
  inaccessible(bindInstalledTaskGet(twinHost, packId, () => approved));
  const alias = join(twin, "workspace alias");
  symlinkSync(workspace, alias, "junction");
  try {
    const fromAlias = bindInstalledTaskGet({ ...host, workspaceRoot: alias }, packId, () => approved);
    assert.deepEqual(fromAlias.invoke(request), allowed);
    if (process.platform === "win32" && existsSync(workspace.toLowerCase())) {
      const caseAlias = bindInstalledTaskGet({ ...host, workspaceRoot: workspace.toLowerCase() }, packId, () => approved);
      assert.deepEqual(caseAlias.invoke(request), allowed);
    }
  } finally {
    // The link points to an ancestor. Remove the link itself before tree cleanup.
    rmSync(alias, { recursive: false });
  }

  const machine = join(stateDir, "machine.yaml");
  writeFileSync(machine, "version: 1\npackOverrides:\n  fixture-pack: { enabled: false }\n");
  assert.equal(installedTaskSubject(host, packId), null);
  inaccessible();
  rmSync(machine);
  assert.equal(pack.available(), true);
  writeFileSync(join(workspace, "dodd.config.yaml"), "{}");
  inaccessible();
  writeFileSync(join(workspace, "dodd.config.yaml"), config);
  assert.equal(pack.available(), true);

  const lock = join(workspace, "dodd.packs.lock.json");
  writeFileSync(lock, stringifyPacksLock({ schema: "dodd.packs.lock/1", packs: new Map([
    [packId, { version: subject.version, source: "synthetic", artifact: subject.artifact, modules: ["fixture"], enabled: true }],
  ]) }));
  assert.deepEqual(pack.invoke(request), allowed);
  writeFileSync(artifactFile, "export default 'different bytes, same release';\n");
  assert.equal(installedTaskSubject(host, packId), null, "lock mismatch holds the pack");
  inaccessible();
  rmSync(lock);
  const replacement = installedTaskSubject(host, packId);
  assert.ok(replacement);
  assert.notEqual(replacement.artifact.digest, subject.artifact.digest);
  inaccessible();
  grant = { ...replacement, action: "task.get", projects: ["ORBIT"] };
  inaccessible();
  assert.deepEqual(bindInstalledTaskGet(host, packId, () => grant).invoke(request), allowed);
  writeFileSync(artifactFile, original);
  grant = approved;
  assert.deepEqual(pack.invoke(request), allowed);

  const siblingTasks = join(workspace, "linked-out tasks");
  const taskDir = join(contentDir, "tasks");
  renameSync(taskDir, siblingTasks);
  symlinkSync(siblingTasks, taskDir, "junction");
  try {
    assert.throws(() => pack.invoke(request), denied);
  } finally {
    rmSync(taskDir, { recursive: false });
    renameSync(siblingTasks, taskDir);
  }
  assert.deepEqual(pack.invoke(request), allowed);
  assert.deepEqual(readFileSync(unrelatedFile), saved);
  console.log("Installed pack task.get grants passed across identity, project and workspace scope, revocation and gate transitions.");
}

try {
  mkdirSync(contentDir);
  const store = openTaskStore(paths);
  store.addProject({ key: "ORBIT", name: "Orbit" });
  store.addProject({ key: "OTHER", name: "Other" });
  const created = store.create({ title: "Orbit task", project: "ORBIT" }, "Task notes.");
  const allowed = store.get(created.id);
  assert.ok(allowed);
  assert.ok(allowed.key);
  const denied = store.create({ title: "Other project", project: "OTHER" });
  const unassigned = store.create({ title: "Unassigned task" });
  const before = readFileSync(join(contentDir, allowed.path));
  const request = { id: allowed.id, if_updated: allowed.updated };

  const result = cli(allowed.id, "--if-updated", allowed.updated);
  assert.equal(result.status, 0, result.stderr);
  const receipt = { action: "task.get", target: allowed.id, revision: allowed.updated };
  assert.deepEqual(JSON.parse(result.stdout), { value: JSON.parse(JSON.stringify(allowed)), receipt });
  const staleCli = cli(allowed.id, "--if-updated", stale);
  assert.equal(staleCli.status, 1);
  assert.equal(staleCli.stdout, "");
  assert.equal(JSON.parse(staleCli.stderr).code, "stale");

  let grant: Extract<ActionActor, { kind: "granted" }> | null = {
    kind: "granted", id: "fixture-pack", workspace: contentDir, actions: ["task.get"], projects: ["ORBIT"],
  };
  const { actor: _, ...context } = taskActionContext(paths, null);
  const pack = bindActionGrant(taskGetAction, context, () => grant);
  assert.equal(pack.available(), true);
  assert.deepEqual(pack.invoke(request).receipt, receipt);
  assert.throws(() => pack.invoke({ ...request, if_updated: stale }), code("stale"));
  // The version with the mark, as the MCP tools give it, is good for a granted read and update, and the answer has the same form.
  const other = store.create({ title: "Changed by a view", project: "ORBIT" }, "One");
  const update = bindActionGrant(taskUpdateAction, context, () => grant && { ...grant, actions: ["task.update"] });
  assert.equal(pack.invoke({ id: other.id, if_updated: revisionOf(store.get(other.id)!) }).value.id, other.id);
  const first = update.invoke({ id: other.id, if_updated: revisionOf(store.get(other.id)!), patch: { body: "Two" } });
  const second = update.invoke({ id: other.id, if_updated: first.receipt.revision, patch: { body: "Three" } });
  assert.equal(second.receipt.revision, revisionOf(store.get(other.id)!));
  assert.throws(() => update.invoke({ id: other.id, if_updated: first.receipt.revision, patch: { body: "Late" } }), code("stale"));
  for (const id of [denied.id, unassigned.id, "T-9999"]) {
    assert.throws(() => pack.invoke({ id, actor: { kind: "dashboard" }, workspace: "elsewhere" }), code("out-of-scope"));
  }
  const deniedTask = store.get(denied.id);
  assert.ok(deniedTask);
  const deniedFile = join(contentDir, deniedTask.path);
  const saved = readFileSync(deniedFile);
  writeFileSync(deniedFile, "---\ntitle: [unterminated\nproject: OTHER\n---\n");
  assert.throws(() => pack.invoke({ id: denied.id }), code("out-of-scope"));
  assert.deepEqual(pack.invoke({ id: allowed.key }).receipt, receipt);
  writeFileSync(deniedFile, saved);
  assert.deepEqual(pack.invoke(request).receipt, receipt);
  grant = { ...grant, workspace: join(workspace, "different-workspace") };
  assert.equal(pack.available(), false);
  assert.throws(() => pack.invoke(request), code("out-of-scope"));
  grant = { ...grant, workspace: contentDir, actions: [] };
  assert.equal(pack.available(), false);
  assert.throws(() => pack.invoke(request), code("out-of-scope"));
  grant = null;
  assert.equal(pack.available(), false);
  assert.throws(() => pack.invoke(request), code("unauthenticated"));
  assert.deepEqual(readFileSync(join(contentDir, allowed.path)), before);

  checkInstalledTaskGrant({ id: allowed.id, if_updated: allowed.updated }, allowed.key, denied.id, unassigned.id, deniedFile);
  assert.deepEqual(readFileSync(join(contentDir, allowed.path)), before);

  grant = { kind: "granted", id: "fixture-pack", workspace: contentDir, actions: ["task.get"], projects: ["ORBIT"] };
  const siblingTasks = join(workspace, "sibling-tasks");
  renameSync(join(contentDir, "tasks"), siblingTasks);
  symlinkSync(siblingTasks, join(contentDir, "tasks"), "junction");
  assert.throws(() => pack.invoke(request), code("out-of-scope"));
  console.log("Shared task reads passed through the CLI and granted pack adapter.");
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
