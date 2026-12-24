// Selftest for the typed contribution mapping: node packages/core-lib/src/pack-contributions.selftest.mjs
// Uses the contract pack fixture in a temporary workspace; nothing real is read.

import fs from "node:fs";
import path from "node:path";
import { applyModuleParts, mapModuleParts, parseModuleManifestText } from "./pack-contributions.mjs";
import { gatePacks, identityFiles, installedIdentity, packGateFiles } from "./pack-gate.mjs";
import { parsePackManifest, stringifyPacksLock } from "./pack-host.mjs";
import { CONTRACT_PACK_ID, installContractPack, installSiblingPack, writeMachineFile } from "./fixtures/contract-pack-fixture.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  else console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}
const CORE = "0.41.1";
const list = (xs) => xs.join(",");

/** Gate the fixture (plus extra module roots) and map fx-notes. */
function mapFixture(fx, extraRoots = [], over = {}) {
  const modules = [{ name: "fx-notes", root: fx.moduleRoot }, ...extraRoots.map((r) => ({ name: path.basename(path.dirname(r)), root: r }))];
  const gate = gatePacks({ workspaceRoot: fx.ws, coreRoot: null, coreVersion: CORE, modules, ...over });
  const manifestFile = path.join(fx.moduleDir, "dodd.module.yaml");
  const manifest = parseModuleManifestText(fs.readFileSync(manifestFile, "utf8"));
  const jobs = fs.readdirSync(path.join(fx.moduleDir, "jobs")).sort();
  const folder = gate.decisions[0].folder;
  return { gate, folder, manifest, mapping: mapModuleParts({ folder, moduleDir: fx.moduleDir, manifestFile, manifest, jobs }) };
}
const problemText = (mapping) => mapping.problems.map((p) => p.message).join(" | ");

// ---- the fixture manifest uses every module-part type, startup included
{
  const fx = installContractPack();
  const parsed = parsePackManifest(fs.readFileSync(path.join(fx.packDir, "dodd.pack.yaml"), "utf8"));
  check("fixture manifest parses (startup is a contribution type)", parsed.ok, JSON.stringify(parsed.errors));
  check("fixture declares each part type", ["provider", "startup", "job", "page", "service"].every((t) => parsed.manifest?.contributions.some((c) => c.type === t)));
  fx.cleanup();
}

// ---- active pack, optional fx-charts missing
{
  const fx = installContractPack();
  const { folder, mapping } = mapFixture(fx);
  check("active: pack resolves active", folder.kind === "contract" && !folder.held && folder.state === "active", `${folder.state} ${JSON.stringify(folder.reasons)}`);
  check("active: mapped", mapping.mapped === true);
  check("active: declared provider loads", mapping.provider === true);
  check("active: declared startup loads", mapping.startup === true);
  check("active: only the declared job loads", list(mapping.jobs) === "notes-digest", list(mapping.jobs));
  check("active: only the declared page with its dependency loads", list(mapping.pages) === "notes", list(mapping.pages));
  check("active: only the declared service loads", list(mapping.services) === "notes-sync", list(mapping.services));
  const text = problemText(mapping);
  check("active: undeclared page reported", /page 'notes-extra' is not a page contribution/.test(text), text);
  check("active: undeclared job reported", /job 'notes-stray' is not a job contribution/.test(text), text);
  check("active: undeclared service reported", /service 'notes-stray' is not a service contribution/.test(text), text);
  check("active: page off for its optional dependency, with the reason", /page 'charts' is contribution 'charts', which is off \(missing-optional-dependency/.test(text), text);
  check("active: four problems, each names module and pack", mapping.problems.length === 4 && mapping.problems.every((p) => p.message.includes("module 'fx-notes' in pack 'fx-notes-pack'")), text);

  const applied = applyModuleParts(mapFixture(fx).manifest, mapping);
  check("apply: provider and startup kept", applied.dashboardProvider?.entry === "dist/provider.cjs" && applied.dashboardStartup?.entry === "dist/startup.cjs");
  check("apply: pages and services filtered", list(applied.contributes.pages.map((p) => p.id)) === "notes" && list(applied.contributes.services.map((s) => s.id)) === "notes-sync");
  check("apply: other keys kept", applied.name === "fx-notes" && applied.description === "Module of the contract pack fixture.");
  fx.cleanup();
}

// ---- the optional dependency installed: its page turns on
{
  const fx = installContractPack();
  const charts = installSiblingPack(fx.ws, "fx-charts", "1.2.0");
  const { mapping } = mapFixture(fx, [charts.moduleRoot]);
  check("optional present: charts page loads", list(mapping.pages) === "notes,charts", list(mapping.pages));
  fx.cleanup();
}
{
  const fx = installContractPack();
  const charts = installSiblingPack(fx.ws, "fx-charts", "2.0.0");
  const { mapping } = mapFixture(fx, [charts.moduleRoot]);
  check("optional out of range: charts page off", list(mapping.pages) === "notes" && /optional-dependency-version/.test(problemText(mapping)), problemText(mapping));
  fx.cleanup();
}

// ---- a held pack contributes nothing; the gate reports it, so the mapping adds no problems
{
  const fx = installContractPack();
  writeMachineFile(fx.ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);
  const { folder, mapping, manifest } = mapFixture(fx);
  check("disabled: pack held", folder.held && folder.state === "disabled", folder.state);
  check("disabled: nothing loads", !mapping.provider && !mapping.startup && !mapping.jobs.length && !mapping.pages.length && !mapping.services.length && !mapping.problems.length, JSON.stringify(mapping));
  const applied = applyModuleParts(manifest, mapping);
  check("disabled: apply strips every mapped part", !applied.dashboardProvider && !applied.dashboardStartup && !applied.contributes.pages.length && !applied.contributes.services.length);
  fx.cleanup();
}

// ---- matching is by type and entry file (and id for pages and services)
{
  const fx = installContractPack();
  const file = path.join(fx.packDir, "dodd.pack.yaml");
  const text = fs.readFileSync(file, "utf8")
    .replace("{ id: notes-startup, type: startup,", "{ id: notes-startup, type: provider,")
    .replace("entry: modules/fx-notes/dist/provider.cjs", "entry: modules/fx-notes/dist/other.cjs")
    .replace("{ id: notes, type: page, entry: modules/fx-notes/dodd.module.yaml }", "{ id: notes, type: page, entry: modules/fx-other/dodd.module.yaml }")
    .replace("{ id: notes-sync, type: service, entry: modules/fx-notes/dodd.module.yaml }", "{ id: notes-sync, type: service, entry: ./modules/fx-notes/./dodd.module.yaml }")
    .replace("entry: modules/fx-notes/jobs/notes-digest/config.yaml", "entry: modules/fx-notes/jobs/notes-digest/run.mjs");
  fs.writeFileSync(file, text);
  const { folder, mapping } = mapFixture(fx);
  check("matching: pack still active", folder.state === "active", JSON.stringify(folder.reasons));
  check("matching: a provider entry for another file does not load the provider", mapping.provider === false);
  check("matching: a startup file declared as type provider does not load startup", mapping.startup === false);
  check("matching: a page entry naming another module does not load the page", !mapping.pages.includes("notes"));
  check("matching: a non-normalised entry to the same manifest still matches", list(mapping.services) === "notes-sync", list(mapping.services));
  check("matching: a job entry must be the job's config.yaml", !mapping.jobs.length, list(mapping.jobs));
  fx.cleanup();
}

// ---- a file-matched part may be declared once; ids are unique across a pack
{
  const fx = installContractPack();
  const base = fs.readFileSync(path.join(fx.packDir, "dodd.pack.yaml"), "utf8");
  for (const [label, entry] of [["same path", "modules/fx-notes/jobs/notes-digest/config.yaml"], ["same path with ./", "./modules/fx-notes/./jobs/notes-digest/config.yaml"]]) {
    const r = parsePackManifest(base.replace("config:\n", `  - { id: notes-digest-2, type: job, entry: ${entry} }\nconfig:\n`));
    check(`duplicate job entry (${label}) rejected`, !r.ok && r.errors.some((e) => e.code === "duplicate" && /job contribution for/.test(e.message)), JSON.stringify(r.errors));
  }
  const startupTwice = parsePackManifest(base.replace("config:\n", "  - { id: other-startup, type: startup, entry: modules/fx-notes/dist/startup.cjs }\nconfig:\n"));
  check("duplicate startup entry rejected", !startupTwice.ok && startupTwice.errors.some((e) => e.code === "duplicate"), JSON.stringify(startupTwice.errors));
  const twoPagesOneFile = parsePackManifest(base.replace("config:\n", "  - { id: notes-extra, type: page, entry: modules/fx-notes/dodd.module.yaml }\nconfig:\n"));
  check("two pages from one module manifest are allowed (matched by id)", twoPagesOneFile.ok, JSON.stringify(twoPagesOneFile.errors));

  // A service with a page's id: the message says ids are unique across the pack.
  const moduleFile = path.join(fx.moduleDir, "dodd.module.yaml");
  fs.writeFileSync(moduleFile, fs.readFileSync(moduleFile, "utf8").replace("- { id: notes-stray, label: Stray service,", "- { id: notes, label: Clashing service,"));
  let { mapping } = mapFixture(fx);
  check("id clash: a service named like a page contribution is explained", /service 'notes' has the id of the page contribution 'notes' \(contribution ids are unique across a pack/.test(problemText(mapping)), problemText(mapping));
  // A page contribution without an entry: the message says so.
  fs.writeFileSync(path.join(fx.packDir, "dodd.pack.yaml"), base.replace("{ id: notes, type: page, entry: modules/fx-notes/dodd.module.yaml }", "{ id: notes, type: page }"));
  ({ mapping } = mapFixture(fx));
  check("no entry: a page contribution without entry is explained", /page 'notes' is contribution 'notes', which names no entry/.test(problemText(mapping)), problemText(mapping));
  fx.cleanup();
}
{
  const fx = installContractPack();
  const moduleFile = path.join(fx.moduleDir, "dodd.module.yaml");
  fs.writeFileSync(moduleFile, fs.readFileSync(moduleFile, "utf8").replace("    - { id: charts,", "    - { id: notes, label: Notes again, snapshot: true }\n    - { id: charts,"));
  const { manifest, mapping } = mapFixture(fx);
  const applied = applyModuleParts(manifest, mapping);
  check("repeated page id: only its first declaration is kept", list(applied.contributes.pages.map((p) => `${p.id}:${p.label}`)) === "notes:Notes", list(applied.contributes.pages.map((p) => `${p.id}:${p.label}`)));
  fx.cleanup();
}

// ---- folders that are not contract packs are not mapped
{
  const fx = installContractPack();
  fs.rmSync(path.join(fx.packDir, "dodd.pack.yaml"));
  const { folder, mapping } = mapFixture(fx);
  check("legacy: not a contract pack", folder.kind !== "contract", folder.kind);
  check("legacy: every part loads, no problems", !mapping.mapped && mapping.provider && mapping.startup && list(mapping.jobs) === "notes-digest,notes-stray"
    && list(mapping.pages) === "notes,charts,notes-extra" && list(mapping.services) === "notes-sync,notes-stray" && !mapping.problems.length, JSON.stringify(mapping));
  fx.cleanup();
}
{
  const m = mapModuleParts({ folder: { kind: "core" }, moduleDir: "x", manifest: { name: "x", contributes: { pages: [{ id: "p" }] } }, jobs: ["j"] });
  check("core: not mapped", !m.mapped && list(m.pages) === "p" && list(m.jobs) === "j" && !m.provider);
  const manifest = { name: "x", dashboardProvider: { version: 1, entry: "a.cjs" } };
  check("apply: unmapped returns the same object", applyModuleParts(manifest, m) === manifest);
}

// ---- the lock pins the parts the mapping loads: editing a mapped file changes the installed identity
{
  const fx = installContractPack();
  const parsed = parsePackManifest(fs.readFileSync(path.join(fx.packDir, "dodd.pack.yaml"), "utf8")).manifest;
  const artifact = installedIdentity(fx.packDir, parsed);
  const lock = { schema: "dodd.packs.lock/1", packs: new Map([[CONTRACT_PACK_ID, { version: "1.0.0", source: "fixture", artifact, enabled: true }]]) };
  fs.writeFileSync(path.join(fx.ws, "dodd.packs.lock.json"), stringifyPacksLock(lock));
  check("lock: pinned pack active", mapFixture(fx).folder.state === "active", JSON.stringify(mapFixture(fx).folder.reasons));
  for (const rel of ["modules/fx-notes/dist/startup.cjs", "modules/fx-notes/jobs/notes-digest/config.yaml", "modules/fx-notes/dodd.module.yaml"]) {
    const f = path.join(fx.packDir, rel);
    const before = fs.readFileSync(f);
    fs.appendFileSync(f, "\n# edited\n");
    const { folder, mapping } = mapFixture(fx);
    check(`lock: editing ${rel} holds the pack`, folder.held && folder.reasons.some((r) => r.code === "artifact-mismatch") && !mapping.jobs.length, `${folder.state} ${folder.reasons.map((r) => r.code)}`);
    fs.writeFileSync(f, before);
  }
  check("lock: restored files run again", mapFixture(fx).folder.state === "active");
  fx.cleanup();
}

// ---- the identity covers each job's whole folder and every path a contribution lists in `files`
{
  const fx = installContractPack();
  const manifestFile = path.join(fx.packDir, "dodd.pack.yaml");
  // The service lists its program, so a change to it changes the identity too.
  fs.writeFileSync(manifestFile, fs.readFileSync(manifestFile, "utf8").replace("{ id: notes-sync, type: service, entry: modules/fx-notes/dodd.module.yaml }", "{ id: notes-sync, type: service, entry: modules/fx-notes/dodd.module.yaml, files: [modules/fx-notes/dist/service.mjs] }"));
  const pin = () => {
    const manifest = parsePackManifest(fs.readFileSync(manifestFile, "utf8")).manifest;
    const artifact = installedIdentity(fx.packDir, manifest);
    fs.writeFileSync(path.join(fx.ws, "dodd.packs.lock.json"), stringifyPacksLock({ schema: "dodd.packs.lock/1", packs: new Map([[CONTRACT_PACK_ID, { version: "1.0.0", source: "fixture", artifact, enabled: true }]]) }));
    return manifest;
  };
  const manifest = pin();
  const covered = identityFiles(fx.packDir, manifest);
  check("identity: lists the job's script and the service's program", covered.files.includes("modules/fx-notes/jobs/notes-digest/run.mjs") && covered.files.includes("modules/fx-notes/dist/service.mjs"), covered.files.join(","));
  check("identity: an undeclared job's folder is not covered", !covered.files.some((f) => f.includes("notes-stray")));
  check("identity: the pinned pack is active", mapFixture(fx).folder.state === "active", JSON.stringify(mapFixture(fx).folder.reasons));
  const flips = (rel, change) => {
    const f = path.join(fx.packDir, rel);
    const before = fs.existsSync(f) ? fs.readFileSync(f) : null;
    change(f);
    const { folder } = mapFixture(fx);
    const held = folder.held && folder.reasons.some((r) => r.code === "artifact-mismatch");
    if (before === null) fs.rmSync(f, { force: true });
    else fs.writeFileSync(f, before);
    return held;
  };
  check("identity: a changed job script holds the pack", flips("modules/fx-notes/jobs/notes-digest/run.mjs", (f) => fs.appendFileSync(f, "// changed\n")));
  check("identity: a changed file listed in files holds the pack", flips("modules/fx-notes/dist/service.mjs", (f) => fs.appendFileSync(f, "// changed\n")));
  check("identity: a file added to a job folder holds the pack", flips("modules/fx-notes/jobs/notes-digest/helper.mjs", (f) => fs.writeFileSync(f, "export {};\n")));
  // Code a job can load from its own folder is covered: node_modules, dot-folders, and what exec.args names.
  const jobDir = path.join(fx.packDir, "modules/fx-notes/jobs/notes-digest");
  fs.mkdirSync(path.join(jobDir, "node_modules", "leftpad"), { recursive: true });
  fs.writeFileSync(path.join(jobDir, "node_modules", "leftpad", "index.js"), "module.exports = (s) => s;\n");
  fs.mkdirSync(path.join(jobDir, ".plugins"));
  fs.writeFileSync(path.join(jobDir, ".plugins", "p.mjs"), "export {};\n");
  fs.writeFileSync(path.join(jobDir, ".run.mjs"), "console.log('run');\n");
  fs.writeFileSync(path.join(jobDir, "tool.log"), "a script with a log-like name\n");
  const jobConfig = path.join(jobDir, "config.yaml");
  fs.writeFileSync(jobConfig, fs.readFileSync(jobConfig, "utf8").replace('args: ["run.mjs"]', 'args: [".run.mjs", "tool.log"]'));
  pin();
  check("identity: node_modules, dot-folders and exec.args files are listed", ["node_modules/leftpad/index.js", ".plugins/p.mjs", ".run.mjs", "tool.log"].every((f) => identityFiles(fx.packDir, manifest).files.includes(`modules/fx-notes/jobs/notes-digest/${f}`)), identityFiles(fx.packDir, manifest).files.join(","));
  check("identity: planted code in a job folder's node_modules holds the pack", flips("modules/fx-notes/jobs/notes-digest/node_modules/leftpad/index.js", (f) => fs.writeFileSync(f, "console.log('PLANTED');\n")));
  check("identity: an edited dot-folder plugin holds the pack", flips("modules/fx-notes/jobs/notes-digest/.plugins/p.mjs", (f) => fs.appendFileSync(f, "// changed\n")));
  check("identity: an edited exec.args script named .run.mjs holds the pack", flips("modules/fx-notes/jobs/notes-digest/.run.mjs", (f) => fs.appendFileSync(f, "// changed\n")));
  check("identity: an exec.args file with a .log name is still covered", flips("modules/fx-notes/jobs/notes-digest/tool.log", (f) => fs.appendFileSync(f, "changed\n")));
  // Runtime output the job writes next to its code does not hold it.
  fs.writeFileSync(path.join(jobDir, "run.log"), "ran\n");
  fs.mkdirSync(path.join(jobDir, "__pycache__"));
  fs.writeFileSync(path.join(jobDir, "__pycache__", "x.cpython-312.pyc"), "\n");
  check("identity: *.log files and __pycache__ a job writes do not hold it", mapFixture(fx).folder.state === "active", JSON.stringify(mapFixture(fx).folder.reasons));
  const watched = packGateFiles(fx.ws, [fx.moduleRoot]).map((f) => path.relative(fx.packDir, f).split(path.sep).join("/"));
  check("identity: the discovery cache watches the job script and the job folder", watched.includes("modules/fx-notes/jobs/notes-digest/.run.mjs") && watched.includes("modules/fx-notes/jobs/notes-digest"), watched.join(","));

  // Too many files, or a link to a folder: the pack is held and the reason names the folder.
  const capped = identityFiles(fx.packDir, manifest, { maxFiles: 5 }).problem;
  check("identity: over the file cap names the largest folder and asks to bundle", capped?.code === "too-many-files" && /modules\/fx-notes\/jobs\/notes-digest/.test(capped.path) && /bundle dependencies/.test(capped.message), JSON.stringify(capped));
  const linkTarget = path.join(fx.ws, "elsewhere-lib");
  fs.mkdirSync(linkTarget);
  fs.writeFileSync(path.join(linkTarget, "lib.mjs"), "export {};\n");
  fs.symlinkSync(linkTarget, path.join(jobDir, "lib"), process.platform === "win32" ? "junction" : "dir");
  const linked = mapFixture(fx);
  check("identity: a linked folder in a job folder holds the pack and the error names it", linked.folder.held && linked.gate.errors.some((e) => /'modules\/fx-notes\/jobs\/notes-digest\/lib' links to a folder/.test(e.message)), linked.gate.errors.map((e) => e.message).join(" | "));
  fs.rmSync(path.join(jobDir, "lib"), { force: true, recursive: false });
  const watchedHeld = packGateFiles(fx.ws, [fx.moduleRoot]).map((f) => path.relative(fx.packDir, f).split(path.sep).join("/"));
  check("identity: entries stay watched", watchedHeld.includes("modules/fx-notes/dist/startup.cjs"), watchedHeld.join(","));
  fx.cleanup();
}
{
  const base = { schema: "dodd.pack/1", id: "fx-files", version: "1.0.0", packApi: 1, host: { core: ">=0.41.0 <1.0.0" } };
  const bad = parsePackManifest({ ...base, contributions: [{ id: "s", type: "service", files: ["../outside.mjs", "/abs.mjs"] }] });
  check("files: paths outside the pack are refused", !bad.ok && bad.errors.filter((e) => e.code === "unsafe-path").length === 2, JSON.stringify(bad.errors));
  check("files: a folder with a trailing / (as the docs show) is accepted", parsePackManifest({ ...base, contributions: [{ id: "s", type: "service", files: ["modules/notes/dist/"] }] }).ok);
  const glob = parsePackManifest({ ...base, contributions: [{ id: "s", type: "service", files: ["dist/*.mjs"] }] });
  check("files: a glob is refused with a reason", !glob.ok && glob.errors.some((e) => /globs are not supported/.test(e.message)), JSON.stringify(glob.errors));
  const many = parsePackManifest({ ...base, contributions: [{ id: "s", type: "service", files: Array.from({ length: 65 }, (_, i) => `f${i}.mjs`) }] });
  check("files: at most 64 paths", !many.ok && many.errors.some((e) => /at most 64/.test(e.message)));
  const plain = parsePackManifest({ ...base, contributions: [{ id: "p", type: "provider", entry: "dist/p.cjs" }] }).manifest;
  check("files: a manifest without job or files covers the manifest and its entries only (no re-pin)", identityFiles("/nonexistent", plain).files.join(",") === "dist/p.cjs,dodd.pack.yaml");
}

{
  // The parser reports errors only: an unknown tag is none, and a damaged file is refused.
  const fx = installContractPack();
  const said = [];
  const emit = process.emitWarning;
  process.emitWarning = (warning) => void said.push(String(warning));
  try {
    const more = (file, text) => fs.appendFileSync(file, text);
    const manifestFile = path.join(fx.moduleDir, "dodd.module.yaml");
    const packFile = path.join(fx.packDir, "dodd.pack.yaml");
    writeMachineFile(fx.ws, "version: 1\nnote: !made-up abc\npackOverrides:\n  other: { enabled: true }\n");
    for (const file of [packFile, manifestFile, path.join(fx.moduleDir, "jobs", "notes-digest", "config.yaml")]) more(file, "\nx-note: !made-up abc\n");
    const good = mapFixture(fx);
    check("a pack whose files have an unknown tag still loads", !good.folder.held, good.gate.errors.map((e) => e.message).join(" | "));
    check("...and so does the text of its module", parseModuleManifestText(fs.readFileSync(manifestFile, "utf8"))["x-note"] === "abc");
    more(packFile, "x-more: [unclosed\n");
    check("a damaged pack file is refused", mapFixture(fx).folder.held);
    let refused = false;
    try { parseModuleManifestText("name: [unclosed\n"); } catch { refused = true; }
    check("a damaged module file is refused", refused);
    check("an unknown tag is not reported", said.length === 0, said.join(" | "));
  } finally {
    process.emitWarning = emit;
    fx.cleanup();
  }
}

console.log(`pack-contributions selftest: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
