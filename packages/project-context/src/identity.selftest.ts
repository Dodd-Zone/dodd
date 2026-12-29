import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { stringify } from "yaml";
import { place, processBirth } from "@dodd/core-lib/lock-owner";
import {
  MACHINE_FILE, ProjectManifestSchema, ProjectRegistryError, readMachineRegistry, readProjectDocuments,
  updateProjectMetadata, withProjectRegistryLock, writeMachineRegistry,
} from "@dodd/core-lib/project-identity";
import { DEFAULT_SETTINGS, openTaskStore } from "@dodd/tasks";
import { createProjectContextService, ProjectContextError } from "./index.ts";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-identity-")));
const clone = path.join(root, "software clone");
const documents = path.join(root, "reference documents");
const manifestFile = "content/projects/sample-app/project.yaml";
const app = {
  version: 1, key: "APP", name: "Sample App", aliases: ["engineering", "common"], kind: "software",
  branding: { logo: "assets/logo.svg", accent: "#336699", fonts: { display: "Fixture" } }, knowledge: { primary: ["README.md"] },
  packs: { "fixture-pack": { choices: ["complete", { enabled: false, count: 0, note: null }] } },
  repos: [{ id: "application", remote: "sample/application", packs: { "fixture-pack": { checks: ["pnpm run check"] }, worktrees: {} } }],
};
const doc = { version: 1, key: "DOC", name: "Workbook", aliases: ["common"], kind: "spreadsheet" };
function put(relative: string, value: unknown) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : stringify(value));
}
function fails(operation: () => unknown, code: ProjectRegistryError["code"]) {
  assert.throws(operation, (error) => error instanceof ProjectRegistryError && error.code === code);
}

try {
  fs.mkdirSync(clone);
  fs.mkdirSync(documents);
  put(manifestFile, app);
  put("content/projects/sample-doc/project.yaml", doc);
  put("content/projects/sample-app/README.md", "# Sample App\nTest source.\n");
  put("content/tasks/settings.yaml", { projects: [{ key: "APP", name: "Old App" }, { key: "OPS", name: "Operations" }], defaultProject: "DOC" });
  put("project-context.yaml", { version: 1, projects: { APP: { aliases: ["old-name"] } },
    sources: [{ id: "guide", path: "projects/sample-app/README.md", owner: "APP" }] });
  const git = (...args: string[]) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(git("init", "-q").status, 0);
  const machine = { version: 1, projects: {
    APP: { repos: { application: { base: clone, ghUser: "sample-user" } } },
    DOC: { dirs: [documents] },
  }, providers: { "sample-provider": { account: "profile-a" } }, packs: { "fixture-pack": { keep: true } } };
  assert.equal(readMachineRegistry(root).revision, null);
  fails(() => writeMachineRegistry(root, machine, null), "invalid");
  put(".gitignore", "/.dodd/\n");
  const saved = writeMachineRegistry(root, machine, null);
  assert.deepEqual(saved.registry, machine);
  assert.equal(git("check-ignore", "-q", MACHINE_FILE).status, 0);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(root, MACHINE_FILE)).mode & 0o777, 0o600);
  const reloaded = writeMachineRegistry(root, { ...machine, agentHomes: { codex: { home: documents } } }, saved.revision);
  fails(() => writeMachineRegistry(root, machine, saved.revision), "conflict");
  fails(() => withProjectRegistryLock(root, () => writeMachineRegistry(root, machine, reloaded.revision)), "busy");
  assert.deepEqual(readMachineRegistry(root), reloaded);
  // A killed writer's lock whose number another process has by now (a container that was started again).
  const registryLock = path.join(root, ".dodd", "locks", "project-identity.lock");
  const leave = (holder: object) => fs.writeFileSync(registryLock, JSON.stringify(holder));
  for (const holder of [{ pid: process.pid }, { pid: process.pid, birth: processBirth(process.pid) }, { pid: process.pid, birth: "another start", at: "linux another-host pid:[1]" }, { pid: "x" }, {}]) {
    leave(holder);
    assert.throws(() => withProjectRegistryLock(root, () => assert.fail("a held lock was taken")), /(that process isn't Dodd, and no Dodd runs|no Dodd runs here,) on another computer .*safe to delete \.dodd\/locks\/project-identity\.lock/);
  }
  leave({ pid: process.pid, birth: "another start", at: place() });
  assert.equal(withProjectRegistryLock(root, () => "taken"), "taken");
  // The same name in another process namespace: this container before it was started again, or a second one of that name that lives.
  const again = { pid: process.pid, birth: "another start", at: place()!.replace(/ pid:.*$/, "") + " pid:[1]" };
  leave({ ...again, started: Date.now() - 5_000 });
  assert.throws(() => withProjectRegistryLock(root, () => assert.fail("a held lock was taken")), /Try again/);
  leave({ ...again, started: Date.now() - 61_000 });
  assert.equal(withProjectRegistryLock(root, () => "taken"), "taken");
  // Another computer of the same host name has the same `at`; only the boot in the start tells that it can be one.
  if (process.platform === "linux") {
    const far = { pid: process.pid, at: place(), birth: "linux:another-boot:1" };
    leave({ ...far, started: Date.now() - 5_000 });
    assert.throws(() => withProjectRegistryLock(root, () => assert.fail("a held lock was taken")), /Try again/);
    leave({ ...far, started: Date.now() - 61_000 });
    assert.equal(withProjectRegistryLock(root, () => "taken"), "taken");
  }
  withProjectRegistryLock(root, () => {
    const { started, ...holder } = JSON.parse(fs.readFileSync(registryLock, "utf8"));
    assert(Math.abs(Date.now() - started) < 10_000);
    assert.deepEqual(holder, { pid: process.pid, at: place(), ...(process.platform === "linux" && { birth: processBirth(process.pid) }) });
  });
  assert.equal(fs.existsSync(registryLock), false);

  const service = createProjectContextService({ workspaceRoot: root });
  assert(service.validate().machinePresent);
  for (const [projects, message] of [
    [{ ZZ: { repos: { application: { base: clone } } } }, /Machine binding for ZZ has no project manifest/],
    [{ APP: { repos: { missing: { base: clone } } } }, /Machine binding for APP\/missing has no manifest repository/],
    [{ APP: { repos: { APPLICATION: { base: clone } } } }, /APP\/APPLICATION must match the manifest spelling application/],
  ] as const) {
    put(MACHINE_FILE, { version: 1, projects });
    assert.throws(() => service.validate(), message);
  }
  put(MACHINE_FILE, reloaded.registry);
  put("software clone/docs/setup.md", "# Local setup\nSoftwareclone evidence.\n");
  put("reference documents/guide.md", "# Document guide\nDocumentroot evidence.\n");
  put("reference documents/passwords.md", "Excluded credential document.\n");
  put("content/projects/sample-app/notes.md", "# App notes\nManifestroot evidence.\n");
  put("content/projects/sample-doc/private-notes/readme.md", "Workspace-private marker.\n");
  put("dodd.config.yaml", { contentIndex: { ownerPrivateFolders: ["projects/sample-doc/private-notes"] } });
  assert.equal(service.get("old-name").project.key, "APP");
  const rootDetail = service.get({ localPath: documents });
  assert.equal(rootDetail.project.key, "DOC");
  assert.deepEqual(rootDetail.sources.map(({ path }) => path), ["guide.md"]);
  assert(!JSON.stringify(rootDetail).includes(documents));
  const aliasDetail = service.get({ project: "engineering" });
  assert(aliasDetail.sources.some(({ path }) => path === "projects/sample-app/notes.md"));
  const cloneSource = aliasDetail.sources.find(({ rootId }) => rootId === "repo:application")!;
  assert.equal(cloneSource.path, "docs/setup.md");
  assert.equal(service.context({ project: "APP" }).results[0].source.relation, "primary");
  assert.equal(service.search({ localPath: clone, query: "Softwareclone" }).results[0].source.rootId, "repo:application");
  assert.throws(() => service.get({ project: "common" }), (error) =>
    error instanceof ProjectContextError && error.code === "project_ambiguous" &&
    (error.details?.candidates as { key: string }[]).map(({ key }) => key).join(",") === "APP,DOC");
  assert.throws(() => service.get({ project: "DOC", localPath: clone }), /signals must identify one project/);
  assert.equal(service.get("Old App").project.name, "Sample App");
  assert.equal(service.get("DOC").project.kind, "spreadsheet");
  assert.equal(service.get("OPS").project.key, "OPS");
  const consistent = service.resolveTarget({ project: "engineering", linkedProjects: ["APP"], localPath: clone });
  assert.equal(consistent.status, "resolved");
  if (consistent.status === "resolved") assert.deepEqual(consistent.repository, { id: "application", remote: "sample/application" });
  const conflict = service.resolveTarget({ project: "APP", linkedProjects: ["DOC"], localPath: clone });
  assert.equal(conflict.status, "conflict");
  assert.deepEqual(conflict.candidates?.map(({ key, reasons }) => [key, reasons]), [["APP", ["explicit", "local_root"]], ["DOC", ["linked_work"]]]);
  assert(!JSON.stringify(conflict).includes(clone));
  assert(!JSON.stringify(consistent).includes("sample-user"));
  assert.equal(service.resolveTarget({ project: "common" }).status, "ambiguous");
  assert.equal(service.resolveTarget({ localPath: documents }).status, "resolved");
  const junction = path.join(root, "content/projects/sample-doc/linked-clone");
  fs.symlinkSync(clone, junction, "junction");
  assert.equal(service.resolveTarget({ project: "DOC", localPath: junction }).status, "conflict");
  assert.equal(service.resolveTarget({ project: "APP", linkedProjects: ["ZZ"] }).status, "conflict");
  const weak = service.resolveTarget({ text: "Check the workbook entries" });
  assert.equal(weak.status, "unknown");
  if (weak.status === "unknown") assert.deepEqual(weak.suggestions, [{ key: "DOC", name: "Workbook" }]);

  const tasks = openTaskStore({ contentDir: path.join(root, "content"), stateDir: path.join(root, ".dodd") });
  assert.throws(() => tasks.create({ title: "Ambiguous", project: "common" }), /Ambiguous project/);
  const task = tasks.create({ title: "Code work", project: "engineering" });
  assert.equal(task.id, "T-0001");
  assert.equal(task.key, "APP-1");
  assert.equal(service.get({ taskId: task.id }).project.key, "APP");
  assert.throws(() => service.get({ taskId: task.id, project: "DOC" }), /signals must identify one project/);
  assert.equal(tasks.create({ title: "Document work" }).project, "DOC");
  const settings = tasks.settings();
  tasks.saveSettings({ projects: settings.projects, defaultProject: "DOC", statuses: DEFAULT_SETTINGS.statuses, priorities: DEFAULT_SETTINGS.priorities }, settings.mtime);
  const legacy = fs.readFileSync(path.join(root, "content/tasks/settings.yaml"), "utf8");
  assert(!legacy.includes("Workbook") && !legacy.includes("Sample App") && !legacy.includes(clone));
  assert.equal(tasks.get(task.id)?.key, "APP-1");

  const manifest = readProjectDocuments(root).canonical.find(({ manifest }) => manifest.key === "APP")!;
  const accented = updateProjectMetadata(root, "APP", { branding: { accent: "#112233" } }, manifest.revision);
  assert.deepEqual(accented.manifest.branding, { ...app.branding, accent: "#112233" });
  const renamed = updateProjectMetadata(root, "APP", { name: "Renamed App", aliases: ["application project"], branding: { fonts: { body: "Body" } } }, accented.revision);
  assert.deepEqual(renamed.manifest.branding?.fonts, { display: "Fixture", body: "Body" });
  assert.deepEqual(renamed.manifest.packs, app.packs);
  assert.deepEqual(renamed.manifest.repos, app.repos);
  assert.equal(service.resolve("Sample App").key, "APP");
  assert.equal(service.resolve("engineering").key, "APP");
  fails(() => updateProjectMetadata(root, "APP", { name: "Stale edit" }, manifest.revision), "conflict");
  fails(() => updateProjectMetadata(root, "APP", { aliases: ["DOC"] }, renamed.revision), "conflict");
  assert(!ProjectManifestSchema.safeParse({ ...app, repos: [{ ...app.repos[0], ghUser: "sample-user" }] }).success);
  assert(!ProjectManifestSchema.safeParse({ ...app, packs: { example: { command: "node C:/fixture/script.js" } } }).success);
  assert(!ProjectManifestSchema.safeParse({ ...app, branding: { logo: "../shared/logo.svg" } }).success);
  assert(!ProjectManifestSchema.safeParse({ ...app, version: 2 }).success);

  const overlap = writeMachineRegistry(root, { ...machine, projects: { ...machine.projects, DOC: { dirs: [documents, clone] } } }, reloaded.revision);
  assert.equal(service.resolveTarget({ project: "APP", localPath: clone }).status, "conflict");
  assert.throws(() => service.read({ project: "APP", sourceId: cloneSource.id, offset: 8 }), /Source is not available/);
  assert.equal(readMachineRegistry(root).revision, overlap.revision);
  // A project file is kept while it stays the same: once it is old enough, an edit, a damaged and a missing one show at once.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2200);
  const named = () => readProjectDocuments(root).canonical.map(({ manifest }) => manifest.name);
  const whole = named();
  readProjectDocuments(root).canonical[0]!.manifest.name = "Changed by a caller";
  assert.deepEqual(named(), whole);
  put("content/projects/sample-doc/project.yaml", { ...doc, name: "Workbook, renamed" });
  assert.deepEqual(named(), whole.map((name) => (name === "Workbook" ? "Workbook, renamed" : name)));
  put("content/projects/sample-doc/project.yaml", "key: [\n");
  for (let again = 0; again < 2; again += 1) fails(named, "invalid");
  fs.rmSync(path.join(root, "content/projects/sample-doc/project.yaml"));
  assert.deepEqual(named(), whole.filter((name) => name !== "Workbook"));
  put("content/projects/sample-doc/project.yaml", doc);
  assert.deepEqual(named(), whole);
  put("content/projects/copy/project.yaml", app);
  fails(() => readProjectDocuments(root), "conflict");
  assert.throws(() => tasks.create({ title: "Duplicate", project: "APP" }), /Duplicate project key/);
  fs.rmSync(path.join(root, "content/projects/copy/project.yaml"));
  put(MACHINE_FILE, "version: 2\n");
  fails(() => readMachineRegistry(root), "invalid");
  assert.throws(() => service.resolveTarget({ localPath: clone }), /private machine registry/);
  console.log("Project identity fixtures passed (portable and legacy reads, immutable task keys, private CAS, conflict guards and pack round trip).");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
