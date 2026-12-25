import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import fs, {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync,
  rmdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readMachineRegistry } from "@dodd/core-lib/project-identity";
import { createStateBackup, restoreState, verifyStateBackup } from "@dodd/core-lib/state-backup";
import { bindInstalledTaskGet, installedTaskSubject, type InstalledTaskGrant } from "./installed-actions.ts";
import { InstalledGrantStoreError, openInstalledTaskGrantStore } from "./installed-grants.ts";
import { openTaskStore } from "./store.ts";

const script = fileURLToPath(import.meta.url);
const packId = "fixture-pack";
const coreRoot = fileURLToPath(new URL("../../../", import.meta.url));
const code = (expected: string) => (error: unknown) =>
  error instanceof InstalledGrantStoreError && error.code === expected;
const denied = { code: "out-of-scope", message: "out-of-scope" };

if (process.argv[2] === "--writer") {
  process.once("message", (message: { root: string; grant: InstalledTaskGrant; revision: string }) => {
    let result = "written";
    try {
      openInstalledTaskGrantStore(message.root).write({ packId, grant: message.grant, ifRevision: message.revision });
    } catch (error) {
      result = error instanceof InstalledGrantStoreError ? error.code : "unexpected";
    }
    process.send!(result, () => process.disconnect());
  });
  process.send!("ready");
} else {
  await main();
}

function startWriter(root: string, grant: InstalledTaskGrant, revision: string) {
  const child = fork(script, ["--writer"]);
  const finished = new Promise<void>((resolve) => { child.once("exit", () => resolve()); });
  let ready: () => void;
  const started = new Promise<void>((resolve) => { ready = resolve; });
  const result = new Promise<unknown>((resolve, reject) => {
    child.once("error", reject);
    child.on("message", (message) => {
      if (message === "ready") ready(); else resolve(message);
    });
    child.once("exit", () => reject(new Error("Grant writer exited without a result.")));
  });
  return { started, result, finished, go: () => child.send({ root, grant, revision }) };
}

function git(root: string, ...args: string[]) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), "dodd private grants "));
  try {
    const root = join(tmp, "workspace");
    const stateDir = join(root, ".dodd");
    const contentDir = join(root, "content");
    mkdirSync(contentDir, { recursive: true });
    const store = openInstalledTaskGrantStore(root);
    assert.deepEqual(store.snapshot(), { revision: null, grants: [] });
    assert.equal(existsSync(stateDir), false);
    const tasks = openTaskStore({ contentDir, stateDir });
    tasks.addProject({ key: "ORBIT", name: "Orbit" });
    tasks.addProject({ key: "OTHER", name: "Other" });
    const allowed = tasks.create({ title: "Allowed task", project: "ORBIT" });
    const unrelated = tasks.create({ title: "Unrelated task", project: "OTHER" });
    const task = tasks.get(allowed.id)!;
    const taskPath = join(contentDir, task.path);
    const taskBytes = readFileSync(taskPath);
    const moduleRoot = join(root, "fixture-pack", "modules");
    const moduleDir = join(moduleRoot, "fixture");
    mkdirSync(moduleDir, { recursive: true });
    writeFileSync(join(moduleDir, "dodd.module.yaml"), "name: fixture\n");
    const manifestPath = join(moduleRoot, "..", "dodd.pack.yaml");
    const entry = join(moduleRoot, "..", "provider.mjs");
    const manifest = {
      schema: "dodd.pack/1", id: packId, version: "1.0.0", packApi: 1,
      host: { core: ">=0.50.0 <1.0.0" },
      contributions: [{ id: "fixture", type: "provider", entry: "provider.mjs" }],
    };
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(entry, "export default 1;\n");
    const host = {
      workspaceRoot: root, coreRoot, coreVersion: "0.50.1",
      readCandidates: () => [{ name: "fixture", root: moduleRoot }],
    };
    const subject = installedTaskSubject(host, packId);
    assert.ok(subject);
    const grant: InstalledTaskGrant = { ...subject, action: "task.get", projects: ["ORBIT"] };
    const handle = bindInstalledTaskGet(host, packId, () => store.readGrant(packId));
    const request = { id: task.id, if_updated: task.updated };
    const inaccessible = () => {
      assert.equal(handle.available(), false);
      assert.throws(() => handle.invoke(request), denied);
    };
    const write = (value: InstalledTaskGrant | null, ifRevision: string | null) =>
      store.write({ packId, grant: value, ifRevision });
    const grantFile = join(stateDir, "pack-grants.json");
    const gitIgnore = join(root, ".gitignore");
    for (const stateName of [".dodd", ".jarvis"]) {
      const standalone = join(tmp, `standalone-${stateName}`);
      mkdirSync(join(standalone, "content"), { recursive: true });
      mkdirSync(join(standalone, stateName));
      const standaloneSubject = installedTaskSubject({ ...host, workspaceRoot: standalone }, packId);
      if (stateName === ".jarvis") {
        assert.equal(standaloneSubject, null, "old state cannot establish a grant identity");
        assert.equal(existsSync(join(standalone, ".dodd")), false);
        continue;
      }
      assert.ok(standaloneSubject);
      const standaloneStore = openInstalledTaskGrantStore(standalone);
      const localGrant = { ...grant, ...standaloneSubject };
      const saved = standaloneStore.write({ packId, grant: localGrant, ifRevision: null });
      assert.deepEqual(standaloneStore.readGrant(packId), localGrant);
      assert.ok(existsSync(join(standalone, ".dodd", "pack-grants.json")));
      assert.equal(existsSync(join(standalone, ".jarvis", "pack-grants.json")), false);
      assert.deepEqual(standaloneStore.write({ packId, grant: null, ifRevision: saved.revision }).grants, []);
    }
    console.log("Standalone workspaces use private state with Git available and no repository.");
    git(root, "init", "--quiet");
    writeFileSync(gitIgnore, "");
    assert.throws(() => write(grant, null), code("invalid"));
    assert.equal(existsSync(grantFile), false);
    writeFileSync(gitIgnore, ".dodd/\n");
    git(root, "add", ".gitignore", "content", "fixture-pack");
    const beforeGit = git(root, "status", "--porcelain=v1", "--untracked-files=all");
    inaccessible();
    assert.throws(() => write({ ...grant, workspace: "0".repeat(64) }, null), code("invalid"));
    assert.throws(() => write({ ...grant, action: "task.update" }, null), code("invalid"));
    assert.throws(() => write({ ...grant, projects: ["ORBIT", "ORBIT"] }, null), code("invalid"));
    const first = write(grant, null);
    assert.ok(first.revision);
    assert.deepEqual(openInstalledTaskGrantStore(root).snapshot(), first, "reopen reads exact authority");
    assert.equal(write(grant, first.revision).revision, first.revision, "idempotent write");
    if (process.platform !== "win32") assert.equal(statSync(grantFile).mode & 0o777, 0o600);
    assert.equal(handle.invoke(request).value.id, task.id);
    const rollbackCore = process.env.DODD_A2_BASE_CORE;
    const oldBackupPath = join(tmp, "old-private-backup");
    if (rollbackCore) {
      const before = readFileSync(grantFile);
      const rollback = spawnSync(process.execPath, [
        join(rollbackCore, "ops", "scripts", "dodd.mjs"), "task-get", "--core", rollbackCore, "--ws", root, task.id,
      ], { cwd: root, encoding: "utf8", windowsHide: true });
      assert.equal(rollback.status, 0, rollback.stderr);
      assert.equal(JSON.parse(rollback.stdout).value.id, task.id);
      assert.deepEqual(readFileSync(grantFile), before);
      const oldBackup = await import(pathToFileURL(join(rollbackCore, "packages/core-lib/src/state-backup.mjs")).href);
      assert.equal(oldBackup.backupRuleOf("pack-grants.json").backup, "preserve");
      await oldBackup.createStateBackup(stateDir, oldBackupPath);
      assert.ok(verifyStateBackup(oldBackupPath).files.some(({ path }) => path === "pack-grants.json"));
      assert.deepEqual(readFileSync(join(oldBackupPath, "state", "pack-grants.json")), before);
      assert.equal(handle.invoke(request).value.id, task.id);
      console.log("A1 CLI preserves the grant file and A1 backup carries it as unknown private state.");
    }
    assert.throws(() => handle.invoke({ id: unrelated.id, if_updated: task.updated }), denied);
    assert.throws(() => write(null, null), code("conflict"));

    const writers = [
      startWriter(root, { ...grant, projects: ["OTHER"] }, first.revision),
      startWriter(root, { ...grant, projects: ["ORBIT", "OTHER"] }, first.revision),
    ];
    const outcomes = Promise.all(writers.map(({ result }) => result));
    await Promise.all(writers.map(({ started }) => started));
    writers.forEach((writer) => writer.go());
    const results = await outcomes;
    await Promise.all(writers.map(({ finished }) => finished));
    assert.equal(results.filter((result) => result === "written").length, 1);
    assert.ok(results.every((result) => ["written", "conflict", "busy"].includes(String(result))));
    assert.throws(() => write(grant, first.revision), code("conflict"));
    const reissued = write(grant, store.snapshot().revision);
    assert.notEqual(reissued.revision, first.revision, "returning to the same grants cannot reuse a revision");
    assert.equal(handle.invoke(request).value.id, task.id);
    console.log("Private grant CAS admits one of two processes and rejects the stale revision.");

    writeFileSync(entry, "export default 2;\n");
    inaccessible();
    assert.equal(bindInstalledTaskGet(host, packId, () => store.readGrant(packId)).available(), false);
    writeFileSync(entry, "export default 1;\n");
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: "2.0.0" }));
    inaccessible();
    assert.equal(bindInstalledTaskGet(host, packId, () => store.readGrant(packId)).available(), false);
    writeFileSync(manifestPath, JSON.stringify(manifest));

    const bytes = readFileSync(grantFile);
    for (const bad of ["{", Buffer.from([0xff]), Buffer.alloc(256 * 1024 + 1), JSON.stringify({ version: 2 })]) {
      writeFileSync(grantFile, bad);
      inaccessible();
      assert.throws(() => store.snapshot(), code("invalid"));
      assert.throws(() => write(grant, null), code("invalid"));
      assert.deepEqual(readFileSync(grantFile), Buffer.from(bad));
    }
    rmSync(grantFile);
    inaccessible();
    assert.deepEqual(store.snapshot(), { revision: null, grants: [] });
    mkdirSync(grantFile);
    inaccessible();
    rmdirSync(grantFile);
    writeFileSync(grantFile, bytes, { mode: 0o600 });
    if (process.platform !== "win32") {
      chmodSync(grantFile, 0o644);
      inaccessible();
      chmodSync(grantFile, 0o600);
    }
    const linkedFile = join(tmp, "hardlink");
    linkSync(grantFile, linkedFile);
    inaccessible();
    rmSync(linkedFile);
    assert.equal(handle.invoke(request).value.id, task.id);

    // Another file takes its place while it is opened, on a drive whose file numbers need all 64 bits.
    const other = join(tmp, "other grants");
    writeFileSync(other, bytes, { mode: 0o600 });
    type Stat = (target: unknown, o?: { bigint?: boolean }) => { ino: bigint | number };
    const disk = fs as unknown as { lstatSync: Stat; fstatSync: Stat; openSync: (file: unknown, ...rest: unknown[]) => number };
    const real = { lstatSync: disk.lstatSync, fstatSync: disk.fstatSync, openSync: disk.openSync }, numbers = new Map<unknown, bigint>();
    for (const name of ["lstatSync", "fstatSync"] as const) {
      disk[name] = (target, o) => {
        const stat = real[name](target, o), { ino } = real[name](target, { bigint: true });
        if (!numbers.has(ino)) numbers.set(ino, 2n ** 62n + BigInt(numbers.size)); // as plain numbers they are all the same
        return Object.assign(stat, { ino: o?.bigint ? numbers.get(ino) : Number(numbers.get(ino)) });
      };
    }
    disk.openSync = (file, ...rest) => {
      if (file === grantFile && existsSync(other)) renameSync(other, grantFile);
      return real.openSync(file, ...rest);
    };
    syncBuiltinESMExports();
    try {
      assert.throws(() => store.snapshot(), code("invalid"));
      assert.equal(existsSync(other), false);
      assert.equal(store.snapshot().grants.length, 1, "nothing changes while it is opened");
    } finally {
      Object.assign(disk, real);
      syncBuiltinESMExports();
    }

    const twin = join(tmp, "different workspace");
    mkdirSync(join(twin, "content"), { recursive: true });
    symlinkSync(stateDir, join(twin, ".dodd"), "junction");
    try {
      const twinStore = openInstalledTaskGrantStore(twin);
      assert.equal(twinStore.readGrant(packId), null);
      assert.throws(() => twinStore.write({ packId, grant, ifRevision: null }), code("invalid"));
    } finally { rmSync(join(twin, ".dodd"), { recursive: false }); }
    mkdirSync(join(twin, ".dodd"));
    writeFileSync(join(twin, ".dodd", "pack-grants.json"), bytes, { mode: 0o600 });
    assert.equal(openInstalledTaskGrantStore(twin).readGrant(packId), null, "copying a grant cannot transfer authority");

    const privateRevision = store.snapshot().revision;
    git(root, "add", "-f", "--", ".dodd/pack-grants.json");
    const indexOverride = process.env.GIT_INDEX_FILE;
    try {
      process.env.GIT_INDEX_FILE = join(tmp, "unrelated-index");
      inaccessible();
      assert.throws(() => write(null, privateRevision), code("invalid"));
    } finally {
      if (indexOverride === undefined) delete process.env.GIT_INDEX_FILE;
      else process.env.GIT_INDEX_FILE = indexOverride;
    }
    git(root, "rm", "--cached", "--quiet", "--", ".dodd/pack-grants.json");
    git(stateDir, "init", "--quiet");
    try {
      inaccessible();
      assert.throws(() => write(null, privateRevision), code("invalid"));
    } finally { renameSync(join(stateDir, ".git"), join(tmp, "nested-git")); }
    assert.deepEqual(readFileSync(grantFile), bytes);
    const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
    const searchPath = process.env[pathKey];
    try {
      process.env[pathKey] = tmp;
      inaccessible();
      assert.throws(() => write(null, privateRevision), code("invalid"));
      assert.equal(tasks.get(task.id)?.id, task.id);
    } finally {
      if (searchPath === undefined) delete process.env[pathKey];
      else process.env[pathKey] = searchPath;
    }

    const machine = join(stateDir, "machine.yaml");
    writeFileSync(machine, "version: 1\npackOverrides: {}\n", { mode: 0o600 });
    const machineBefore = readMachineRegistry(root);
    const backup = join(tmp, "private-backup");
    await createStateBackup(stateDir, backup);
    const saved = verifyStateBackup(backup);
    assert.equal(saved.ok, true);
    assert.equal(saved.files.some(({ path }) => path === "pack-grants.json"), false);
    assert.ok(saved.files.some(({ path }) => path === "machine.yaml"));
    const revoked = write(null, store.snapshot().revision);
    assert.notEqual(revoked.revision, reissued.revision);
    inaccessible();
    assert.deepEqual(revoked.grants, []);
    if (rollbackCore) {
      const oldRestore = restoreState(oldBackupPath, stateDir, { merge: true });
      assert.equal(oldRestore.ok, false);
      assert.ok(oldRestore.conflicts.includes("pack-grants.json"));
    }
    assert.equal(restoreState(backup, stateDir, { merge: true }).ok, true);
    assert.deepEqual(store.snapshot(), revoked);
    assert.deepEqual(readMachineRegistry(root), machineBefore, "existing machine reader ignores this store");
    assert.deepEqual(readFileSync(taskPath), taskBytes);
    assert.equal(git(root, "status", "--porcelain=v1", "--untracked-files=all"), beforeGit);

    renameSync(stateDir, join(tmp, "retained state"));
    assert.equal(restoreState(backup, stateDir).ok, true);
    assert.deepEqual(store.snapshot(), { revision: null, grants: [] });
    inaccessible();
    assert.equal(tasks.get(task.id)?.id, task.id);
    assert.deepEqual(readMachineRegistry(root), machineBefore);
    console.log("Private grant persistence passed: scoped reads, revoke, drift, corruption, Git exclusion and restore.");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
