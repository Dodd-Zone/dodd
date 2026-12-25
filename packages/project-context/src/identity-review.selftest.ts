// Review fixes for project identity, on a synthetic workspace with a disposable Git clone.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { stringify } from "yaml";
import { ProjectManifestSchema, writeMachineRegistry } from "@dodd/core-lib/project-identity";
import { openTaskStore, TaskSettingsConflictError } from "@dodd/tasks";
import { mayReport, showPath } from "./conversion-inputs.ts";
import { createProjectContextService, ProjectContextError } from "./index.ts";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-identity-review-")));
const clone = path.join(root, "software clone");
const trees = path.join(root, "trees");
const documents = path.join(root, "reference documents");
const legacyDir = path.join(root, "legacy directory");
const put = (relative: string, value: unknown) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : stringify(value));
};
const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", ["-C", cwd, "-c", "user.name=Fixture", "-c", "user.email=fixture", ...args], { encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const refused = (operation: () => unknown, code: string) =>
  assert.throws(operation, (error) => error instanceof ProjectContextError && error.code === code);
let passed = 0;
const check = (name: string, run: () => void) => { run(); passed++; console.log(`ok ${passed}: ${name}`); };

try {
  for (const dir of [clone, trees, documents, legacyDir]) fs.mkdirSync(dir, { recursive: true });
  put("content/projects/sample-app/project.yaml", { version: 1, key: "APP", name: "Sample App", aliases: ["engineering", "OLDAPP"], kind: "software",
    repos: [{ id: "application", remote: "sample/application" }] });
  put("content/projects/sample-doc/project.yaml", { version: 1, key: "DOC", name: "Workbook", kind: "spreadsheet" });
  put("content/projects/sample-app/README.md", "# Sample App\nOriginal guide.\n");
  put("content/tasks/settings.yaml", { projects: [{ key: "OLDAPP", name: "Legacy App" }, { key: "OPS", name: "Operations", dir: legacyDir, dirs: [documents] }] });
  put("project-context.yaml", { version: 1, sources: [{ id: "guide", path: "projects/sample-app/README.md", owner: "APP" }] });
  put(".gitignore", "/.dodd/\n");
  git(root, "init", "-q");
  fs.writeFileSync(path.join(clone, "README.md"), "fixture\n");
  git(clone, "init", "-q", "-b", "main");
  git(clone, "add", "-A");
  git(clone, "commit", "-q", "-m", "init");
  writeMachineRegistry(root, { version: 1, projects: { APP: { repos: { application: { base: clone } } }, DOC: { dirs: [documents] } } }, null);
  const service = createProjectContextService({ workspaceRoot: root });
  const contentDir = path.join(root, "content");

  check("project output carries no machine paths, including a legacy project's directories", () => {
    for (const output of [service.get("OPS"), service.resolve("OPS"), service.context({ project: "OPS" }), service.relationships("OPS"),
      service.search({ project: "OPS", query: "guide" }), service.resolveTarget({ project: "OPS" })]) {
      const text = JSON.stringify(output);
      assert(!text.includes(legacyDir) && !text.includes(documents) && !text.includes("reference documents"), text.slice(0, 200));
    }
  });

  check("portable pack maps and custom data refuse paths after separators and in keys", () => {
    const base = { version: 1, key: "APP", name: "Sample App" };
    for (const bad of ["a,C:/fixture/area", "list: /srv/fixture/data", "x;~/private", "[\\\\host\\share]", "see=/var/data/file"]) {
      assert(!ProjectManifestSchema.safeParse({ ...base, custom: { note: bad } }).success, bad);
    }
    assert(!ProjectManifestSchema.safeParse({ ...base, packs: { example: { "C:/fixture/file": 1 } } }).success);
    assert(!ProjectManifestSchema.safeParse({ ...base, custom: { "a:/home/example": true } }).success);
    assert(ProjectManifestSchema.safeParse({ ...base, custom: { docs: "https://example.com/a/b", ratio: "1/2", note: "read and/or write" } }).success);
  });

  check("a linked worktree outside every bound root resolves to its repository, and a forged .git file does not", () => {
    const tree = path.join(trees, "feature");
    git(clone, "worktree", "add", "-q", "-b", "feat/sample", tree);
    const resolved = service.resolveTarget({ project: "APP", localPath: tree });
    assert.equal(resolved.status, "resolved");
    if (resolved.status === "resolved") assert.deepEqual(resolved.repository, { id: "application", remote: "sample/application" });
    assert.equal(service.resolveTarget({ localPath: path.join(tree, "nested", "..") }).status, "resolved");
    assert.equal(service.resolveTarget({ project: "DOC", localPath: tree }).status, "conflict");
    const forged = path.join(trees, "forged");
    fs.mkdirSync(forged);
    fs.writeFileSync(path.join(forged, ".git"), `gitdir: ${path.join(clone, ".git", "worktrees", "missing")}\n`);
    assert.equal(service.resolveTarget({ localPath: forged }).status, "unknown");
    assert(!JSON.stringify(resolved).includes(tree) && !JSON.stringify(resolved).includes(clone));
  });

  check("a proposal keeps its original project evidence and is refused once that evidence turns ambiguous", () => {
    const digest = service.read({ project: "APP", sourceId: "guide" }).source.provenance!.digest;
    const proposed = service.proposeUpdate({ project: "engineering", linkedProjects: ["APP"], localPath: clone, sourceId: "guide", expectedDigest: digest,
      text: "# Sample App\nRevised guide.\n", reason: "Fixture change." });
    const stored = fs.readFileSync(path.join(root, ".dodd", "knowledge-updates", `${proposed.id}.json`), "utf8");
    assert.deepEqual(JSON.parse(stored).evidence.localPaths, [clone], "the private record retains the local binding");
    assert(stored.includes("engineering"));
    const detail = service.getUpdate({ project: "APP", proposalId: proposed.id });
    assert.equal(detail.status, "proposed");
    for (const output of [proposed, detail, service.listUpdates({ project: "APP" })]) {
      assert(!JSON.stringify(output).includes(JSON.stringify(clone).slice(1, -1)), "the local binding stays in the private record");
    }
    // Another project now claims the same alias: the name the proposal was made under is no longer unique.
    put("content/projects/sample-doc/project.yaml", { version: 1, key: "DOC", name: "Workbook", aliases: ["engineering"], kind: "spreadsheet" });
    const before = fs.readFileSync(path.join(contentDir, "projects/sample-app/README.md"), "utf8");
    refused(() => service.getUpdate({ project: "APP", proposalId: proposed.id }), "project_conflict");
    refused(() => service.applyUpdate({ project: "APP", proposalId: proposed.id, reviewedDigest: proposed.nextDigest, confirmed: true }), "project_conflict");
    refused(() => service.proposeRestore({ project: "APP", proposalId: proposed.id, expectedDigest: digest, reason: "Undo." }), "project_conflict");
    assert.equal(fs.readFileSync(path.join(contentDir, "projects/sample-app/README.md"), "utf8"), before);
    assert(!fs.existsSync(path.join(root, ".dodd", "knowledge-updates", `${proposed.id}.receipt.json`)));
    put("content/projects/sample-doc/project.yaml", { version: 1, key: "DOC", name: "Workbook", kind: "spreadsheet" });
    const originalBindings = { version: 1, projects: { APP: { repos: { application: { base: clone } } }, DOC: { dirs: [documents] } } };
    put(".dodd/machine.yaml", { ...originalBindings, projects: { ...originalBindings.projects, DOC: { dirs: [documents, clone] } } });
    assert.equal(service.resolveTarget({ project: "APP", localPath: clone }).status, "conflict");
    refused(() => service.getUpdate({ project: "APP", proposalId: proposed.id }), "project_conflict");
    refused(() => service.applyUpdate({ project: "APP", proposalId: proposed.id, reviewedDigest: proposed.nextDigest, confirmed: true }), "project_conflict");
    refused(() => service.proposeRestore({ project: "APP", proposalId: proposed.id, expectedDigest: digest, reason: "Undo." }), "project_conflict");
    assert.equal(fs.readFileSync(path.join(contentDir, "projects/sample-app/README.md"), "utf8"), before);
    assert(!fs.existsSync(path.join(root, ".dodd", "knowledge-updates", `${proposed.id}.receipt.json`)));
    put(".dodd/machine.yaml", originalBindings);
    const applied = service.applyUpdate({ project: "APP", proposalId: proposed.id, reviewedDigest: proposed.nextDigest, confirmed: true });
    assert.equal(applied.status, "applied");
    const restore = service.proposeRestore({ project: "APP", proposalId: proposed.id, expectedDigest: service.read({ project: "APP", sourceId: "guide" }).source.provenance!.digest, reason: "Undo." });
    const restoreFile = fs.readFileSync(path.join(root, ".dodd", "knowledge-updates", `${restore.id}.json`), "utf8");
    assert(restoreFile.includes("engineering"), "the original evidence carries into the restore proposal");
    assert.deepEqual(JSON.parse(restoreFile).evidence.localPaths, [clone]);
  });

  check("a task-settings form loaded before a project was retired cannot restore it", () => {
    const tasks = openTaskStore({ contentDir, stateDir: path.join(root, ".dodd") });
    const form = tasks.settings();
    assert(form.projects.some(({ key }) => key === "DOC"));
    fs.rmSync(path.join(root, "content/projects/sample-doc/project.yaml"));
    const { mtime, error: _e, identityError: _i, identityRevision, ...settings } = form;
    const before = fs.readFileSync(path.join(contentDir, "tasks/settings.yaml"), "utf8");
    assert.throws(() => tasks.saveSettings(settings, mtime, {}, identityRevision), TaskSettingsConflictError);
    assert.equal(fs.readFileSync(path.join(contentDir, "tasks/settings.yaml"), "utf8"), before);
    assert(!tasks.settings().projects.some(({ key }) => key === "DOC"));
    const fresh = tasks.settings();
    tasks.saveSettings({ ...settings, projects: fresh.projects }, fresh.mtime, {}, fresh.identityRevision);
  });

  check("a legacy label that a manifest names as an alias files new tasks under the registered key and survives a save", () => {
    const tasks = openTaskStore({ contentDir, stateDir: path.join(root, ".dodd") });
    const task = tasks.create({ title: "Former label", project: "OLDAPP" });
    assert.equal(task.project, "APP");
    assert.equal(task.key, "APP-1");
    assert.equal(tasks.create({ title: "Former name", project: "Legacy App" }).project, "APP");
    const form = tasks.settings();
    assert(!form.projects.some(({ key }) => key === "OLDAPP"));
    const { mtime, error: _e, identityError: _i, identityRevision, ...settings } = form;
    tasks.saveSettings(settings, mtime, {}, identityRevision);
    assert(fs.readFileSync(path.join(contentDir, "tasks/settings.yaml"), "utf8").includes("OLDAPP"));
    assert.equal(tasks.create({ title: "After save", project: "OLDAPP" }).project, "APP");
  });

  check("the task settings name the projects a manifest registers, and refuse an edit to them (the form shows them read-only)", () => {
    const tasks = openTaskStore({ contentDir, stateDir: path.join(root, ".dodd") });
    const form = tasks.settings();
    assert.match(form.registered?.APP ?? "", /^content\/projects\//);
    assert(!Object.keys(form.registered ?? {}).includes("OLDAPP"), "an absorbed legacy label is not a registered project");
    const { mtime, error: _e, identityError: _i, identityRevision, ...settings } = form;
    const renamed = { ...settings, projects: settings.projects.map((p) => (p.key === "APP" ? { ...p, name: "Renamed here" } : p)) };
    assert.throws(() => tasks.saveSettings(renamed, mtime, {}, identityRevision), /Edit canonical project metadata/);
  });

  check("an old key a manifest absorbed as an alias resolves as linked work, and a display name does not", () => {
    const linked = service.resolveTarget({ project: "APP", linkedProjects: ["OLDAPP"] });
    assert.equal(linked.status, "resolved");
    const digest = service.read({ project: "APP", sourceId: "guide" }).source.provenance!.digest;
    const proposed = service.proposeUpdate({ project: "APP", linkedProjects: ["OLDAPP"], sourceId: "guide", expectedDigest: digest,
      text: "# Sample App\nLinked through the old key.\n", reason: "Fixture change." });
    assert.equal(service.getUpdate({ project: "APP", proposalId: proposed.id }).status, "proposed");
    assert.notEqual(service.resolveTarget({ project: "APP", linkedProjects: ["Sample App"] }).status, "resolved");
  });

  check("invalid manifests block only affected or ambiguous task writes and remain visible in diagnostics", () => {
    const file = "content/projects/sample-doc/project.yaml";
    const manifest = { version: 1, key: "DOC", name: "Workbook", aliases: ["old-workbook"] };
    const invalid = /Project manifest content\/projects\/sample-doc\/project\.yaml is invalid(?: \(line \d+\))?\./;
    put(file, manifest);
    const tasks = openTaskStore({ contentDir, stateDir: path.join(root, ".dodd") });
    const workbook = tasks.create({ title: "Workbook task", project: "DOC" });
    put(file, "version: 1\nkey: DOC\nname: Workbook\naliases: [old-workbook]\nbranding: [\n");

    const app = tasks.create({ title: "Healthy project task", project: "APP" });
    const unfiled = tasks.create({ title: "Unfiled task" });
    assert.equal(tasks.update(app.id, { status: "doing" }).project, "APP");
    assert.equal(tasks.update(unfiled.id, { status: "doing" }).project, undefined);
    assert.equal(tasks.get(workbook.key!)?.project, "DOC");
    assert.equal(tasks.settings().projects.find(({ key }) => key === "APP")?.name, "Sample App");
    assert.match(tasks.settings().identityError ?? "", invalid);
    assert.throws(() => service.validate(), invalid);
    for (const project of ["DOC", "Workbook", "old-workbook"]) {
      assert.throws(() => tasks.create({ title: "Blocked create", project }), invalid);
      assert.throws(() => tasks.update(app.id, { project }), invalid);
    }
    assert.throws(() => tasks.update(workbook.id, { status: "doing" }), invalid);
    assert.equal(tasks.update(workbook.id, { project: "APP" }).project, "APP");

    put(file, { ...manifest, version: 2, aliases: ["old-workbook", "engineering"] });
    assert.throws(() => tasks.create({ title: "Ambiguous alias", project: "engineering" }), invalid);
    assert.equal(tasks.create({ title: "Unrelated free text", project: "a new topic" }).project, "a new topic");
    put(file, { ...manifest, version: 2, aliases: ["old-workbook", "APP"] });
    assert.equal(tasks.create({ title: "Exact key takes precedence", project: "APP" }).project, "APP");
    assert.equal(tasks.create({ title: "Healthy alias", project: "engineering" }).project, "APP");

    put("content/tasks/settings.yaml", { defaultProject: "DOC" });
    assert.throws(() => tasks.validate({ title: "Invalid default" }), invalid);
    assert.throws(() => tasks.create({ title: "Invalid default" }), invalid);
    assert.equal(tasks.create({ title: "Override invalid default", project: "APP" }).project, "APP");
    put("content/tasks/settings.yaml", {});

    put(file, "key: [\n");
    assert.throws(() => tasks.create({ title: "Uncertain project", project: "DOC" }), invalid);
    assert.throws(() => tasks.create({ title: "Uncertain alias", project: "engineering" }), invalid);
    assert.equal(tasks.create({ title: "Unambiguous key", project: "APP" }).project, "APP");
    assert.equal(tasks.create({ title: "No project to resolve" }).project, undefined);

    put(file, { ...manifest, version: 2, key: "APP" });
    assert.throws(() => tasks.create({ title: "Conflicting key", project: "APP" }), invalid);
    assert.throws(() => tasks.create({ title: "Alias of conflicting key", project: "engineering" }), invalid);
    assert.throws(() => tasks.update(unfiled.id, { project: "engineering" }), invalid);
  });

  check("a value that holds a token is withheld, and ordinary names are not", () => {
    const prefix = ["gh", "s_", "1234567", "_ey", "J"].join("");
    const token = [prefix, "fakeHeader-1.ey", "JfakePayload_2.fakeSignature-3"].join("");
    const places = ["", "a/", "'", "https://x-access:", "https://git.example.org/a?v=", "https://git.example.org/a?v%3D", "first\\n"];
    for (const before of places) for (let cut = prefix.length; cut <= token.length; cut++) {
      assert.equal(showPath(`${before}${token.slice(0, cut)}`), "<withheld>", `${before} cut at ${cut}`);
    }
    const former = /\beyJ[\w-]+\.[\w-]+\./i;
    for (const value of ["eyJa.b.", "EYJa.b.c", "x-eyja.b.", "a.eyJ-.-.", "xeyJa.b.", "eyJ.b.", "eyJa..", "eyJa.b", "eyjafjord.example", "atlas", "acme/web.app.docs"]) {
      assert.equal(mayReport(value), !former.test(value), value);
    }
  });

  console.log(`Project identity review fixtures passed (${passed} checks).`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
