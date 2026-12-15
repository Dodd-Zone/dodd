import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { previewConversion } from "./conversion-preview.mjs";

const cli = fileURLToPath(new URL("conversion-preview.mjs", import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-conversion-"));
const absolute = (...parts) => path.join(root, ...parts);
// Keep the marker synthetic and avoid embedding anything resembling a live token.
const secret = "unprinted-fixture-value";
const credentialRemote = "https://user:" + secret + "@github.com/sample/leaky.git";

function put(workspace, relative, value) {
  const file = path.join(workspace, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
}

function treeHash(workspace) {
  const hash = createHash("sha256");
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const full = path.join(dir, entry.name);
      hash.update(JSON.stringify([path.relative(workspace, full), entry.isDirectory(), entry.isSymbolicLink()]));
      if (entry.isDirectory()) walk(full);
      else if (entry.isSymbolicLink()) hash.update(fs.readlinkSync(full));
      else hash.update(fs.readFileSync(full));
    }
  }
  walk(workspace);
  return hash.digest("hex");
}

function run(workspace, ...flags) {
  const result = spawnSync(process.execPath, [cli, "--ws", workspace, ...flags], { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return result.stdout;
}

try {
  const workspace = absolute("four-sources");
  const worktreeRoot = absolute("trees");
  const appClone = absolute("clones", "app");
  const provisionalAppClone = absolute("alternate", "app");
  const docsClone = absolute("clones", "docs");
  const docsDir = absolute("data", "docs");
  put(workspace, "content/tasks/settings.yaml", {
    projects: [
      { key: "APP", name: "Earlier App", aliases: ["shared", "DOC"], dir: appClone },
      { key: "OLDAPP", name: "Old App", aliases: ["former name"] },
      { key: "DOC", name: "Documentation", dirs: [docsDir] },
    ],
  });
  put(workspace, "project-context.yaml", { version: 1, projects: { DOC: { aliases: [" @Shared ", "guide"] } } });
  put(workspace, "content/projects/app/project.yaml", {
    version: 1, key: "APP", name: "Application", aliases: ["OLDAPP"],
    repos: [{ id: "app", remote: "sample/app", packs: { "fixture-pack": { token: secret } } }],
  });
  put(workspace, "profiles/OLDAPP.yaml", {
    repos: [{ name: "app", remote: "git@github.com:sample/app.git", base: provisionalAppClone, ghUser: "account-one",
      verify: { quick: ["echo " + secret] } }],
  });
  put(workspace, "content/projects/docs-profile.yaml", {
    project: "DOC", repos: [{ name: "docs", remote: "https://github.com/sample/docs.git", base: docsClone,
      ghUser: "account-doc", worktrees: false }],
  });
  put(workspace, "profiles/_defaults.yaml", { wtRoot: worktreeRoot });
  put(workspace, ".dodd/machine.yaml", {
    version: 1,
    projects: {
      APP: { repos: { app: { base: appClone, ghUser: "account-two" }, retired: { base: absolute("retired") } } },
      LOST: { dirs: [absolute("orphan")], packs: { "fixture-pack": { token: secret } } },
    },
    providers: { "fixture-provider": { credentials: [secret] } },
  });
  put(workspace, ".dodd/mystery/value", secret);
  put(workspace, ".dodd/packs/NOT-VALID/state", secret);
  put(workspace, ".dodd/remote/tunnel-token", secret);
  put(workspace, ".env", secret);
  const before = treeHash(workspace);
  const summary = run(workspace);
  const json = run(workspace, "--json");
  const detailed = run(workspace, "--detail");
  const report = JSON.parse(json);
  assert.deepEqual(JSON.parse(JSON.stringify(await previewConversion(workspace))), report);
  assert.equal(run(workspace, "--json"), json);
  assert.equal(treeHash(workspace), before);
  assert.equal(report.schema, "dodd.conversion-preview/1");
  assert.deepEqual(report.projects.map(project => project.key), ["APP", "DOC"]);
  const [app, docs] = report.projects;
  assert.equal(app.manifestPath, "content/projects/app/project.yaml");
  assert.equal(docs.manifestPath, "content/projects/doc/project.yaml");
  assert.deepEqual(app.manifest.repos.map(repo => [repo.id, repo.remote]), [["app", "sample/app"]]);
  assert(app.manifest.aliases.includes("OLDAPP"));
  assert(app.manifest.aliases.includes("former name"));
  assert(!app.manifest.aliases.includes("DOC"));
  assert(!app.manifest.aliases.includes("shared"));
  assert.deepEqual(docs.manifest.aliases, ["guide"]);
  assert.equal(docs.manifest.repos[0].packs.worktrees.worktrees, false);
  assert.equal(report.machineRegistry.content.projects.DOC.repos.docs.base, docsClone);
  assert.equal(report.machineRegistry.content.projects.DOC.repos.docs.ghUser, "account-doc");
  assert.deepEqual(report.machineRegistry.content.projects.DOC.dirs, [docsDir]);
  assert.equal(report.machineRegistry.content.projects.APP.repos, undefined);
  assert.equal(report.machineRegistry.content.projects.LOST, undefined);
  assert.equal(report.machineRegistry.content.packs.worktrees.wtRoot, worktreeRoot);
  const questions = report.ownerQuestions.map(question => question.code);
  assert.equal(questions.filter(code => code === "identity-collision").length, 2);
  for (const code of ["clone-conflict", "account-conflict", "orphan-machine-project", "orphan-machine-repo"]) assert(questions.includes(code));
  assert(report.ownership.some(row => row.kind === "key" && row.value === "OLDAPP" && row.to?.field === "aliases" && row.to.project === "APP"));
  assert(report.ownership.some(row => row.kind === "clone" && row.value === provisionalAppClone && row.to === null));
  assert(report.ownership.some(row => row.kind === "clone" && row.value === docsClone && row.to?.file === ".dodd/machine.yaml"));
  assert(report.ownership.some(row => row.kind === "dir" && row.value === docsDir && row.from.file === "content/tasks/settings.yaml" && row.to?.project === "DOC"));
  assert(report.retained.some(row => row.source.field === "repos.0.verify"));
  assert(report.retained.some(row => row.source.field === "providers"));
  assert.deepEqual(report.unknownPaths, [".dodd/mystery", ".dodd/packs/NOT-VALID"]);
  assert(!summary.includes(root));
  assert(detailed.includes(json));
  for (const output of [summary, json, detailed]) assert(!output.includes(secret));
  assert(!fs.existsSync(path.join(workspace, docs.manifestPath)));

  const legacy = absolute("legacy-only");
  put(legacy, "content/projects/notes/project.yaml", {
    project: "NOTES", repos: [
      { name: "notes", remote: "sample/notes", base: absolute("notes") },
      { name: "leaky", remote: credentialRemote, base: absolute("leaky") },
    ],
  });
  const oldHash = treeHash(legacy);
  const legacyJson = run(legacy, "--json");
  const old = JSON.parse(legacyJson);
  assert.equal(old.projects[0].manifestPath, "content/projects/notes/project.yaml");
  assert.deepEqual(old.projects[0].manifest.repos.map(repo => repo.id), ["notes"]);
  assert.equal(old.machineRegistry.content.projects.NOTES.repos.notes.base, absolute("notes"));
  assert(old.ownerQuestions.some(question => question.code === "invalid-remote"));
  assert(!legacyJson.includes(secret));
  assert(!fs.existsSync(path.join(legacy, ".dodd")));
  assert.equal(treeHash(legacy), oldHash);

  const partial = absolute("partial");
  put(partial, "content/projects/wrong/project.yaml", "invalid: [\n" + secret);
  put(partial, "content/projects/right/project.yaml", { version: 1, key: "RIGHT", name: "Right" });
  put(partial, "profiles/WRONG.yaml", { repos: [{ name: "wrong", remote: "sample/wrong", base: absolute("wrong") }] });
  const partialJson = run(partial, "--json");
  const partialReport = JSON.parse(partialJson);
  assert.equal(partialReport.projects.find(project => project.key === "RIGHT").manifest.key, "RIGHT");
  assert.equal(partialReport.projects.find(project => project.key === "WRONG").manifest, null);
  assert(partialReport.unknownPaths.includes("content/projects/wrong/project.yaml"));
  assert(!partialJson.includes(secret));

  const linked = absolute("linked");
  const outside = absolute("outside");
  put(linked, "content/tasks/settings.yaml", { projects: [{ key: "NOTES", name: "Notes" }] });
  put(outside, "machine.yaml", { version: 1, projects: { NOTES: { dirs: [absolute("unread-binding")] } } });
  fs.symlinkSync(outside, path.join(linked, ".dodd"), process.platform === "win32" ? "junction" : "dir");
  const linkedBefore = treeHash(linked);
  const outsideBefore = treeHash(outside);
  const linkedReport = JSON.parse(run(linked, "--json"));
  assert(linkedReport.unknownPaths.includes(".dodd"));
  assert.equal(linkedReport.machineRegistry.content.projects, undefined);
  assert.equal(treeHash(linked), linkedBefore);
  assert.equal(treeHash(outside), outsideBefore);

  const invalid = spawnSync(process.execPath, [cli, "--ws", "--json"], { encoding: "utf8", windowsHide: true });
  assert.equal(invalid.status, 2);
  console.log("conversion-preview: synthetic reconciliation, redaction and read-only checks passed");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
