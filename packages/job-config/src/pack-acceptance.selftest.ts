// Package 2.4 acceptance over the contract pack fixture (packages/core-lib/src/fixtures/contract-pack):
// contributions take effect in discovery, artifact identity, required and optional dependencies, disable and
// re-enable without data loss, invalid config, host incompatibility, and a core update inside the tested range
// with no pack re-release. Synthetic workspace in the OS temp folder.
//
//   node --import tsx src/pack-acceptance.selftest.ts      (from packages/job-config)

import fs from "node:fs";
import path from "node:path";
import { installedIdentity } from "@dodd/core-lib/pack-gate";
import { parsePackManifest, stringifyPacksLock } from "@dodd/core-lib/pack-host";
// @ts-expect-error plain ESM fixture without type declarations
import { CONTRACT_PACK_ID, installContractPack, installSiblingPack, writeMachineFile } from "../../core-lib/src/fixtures/contract-pack-fixture.mjs";
import { discoverModules, listModules, moduleContributions } from "./modules.ts";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

const fx = installContractPack("dodd-pack-acceptance-");
const ws: string = fx.ws;
const packDir: string = fx.packDir;
const manifestFile = path.join(packDir, "dodd.pack.yaml");
const original = fs.readFileSync(manifestFile, "utf8");
const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const setCore = (version: string) => write("core/package.json", JSON.stringify({ name: "core", version }));
const extraRoots: string[] = [];
const roots = () => [fx.moduleRoot, ...extraRoots];
const list = (coreVersion = "0.41.1") => listModules(roots(), { coreVersion, workspaceRoot: ws, coreRoot: path.join(ws, "core") });
const jobs = () => discoverModules({ moduleRoots: roots(), codeRoot: path.join(ws, "core"), workspaceRoot: ws }).jobs.map((j) => j.name).join(",");
const notes = (r: ReturnType<typeof list>) => r.modules.find((m) => m.name === "fx-notes");
const pages = (r: ReturnType<typeof list>) => { const m = notes(r); return m ? moduleContributions(m).pages.map((p) => p.id).join(",") : ""; };
const services = (r: ReturnType<typeof list>) => { const m = notes(r); return m ? moduleContributions(m).services.map((s) => s.id).join(",") : ""; };
const pack = (r: ReturnType<typeof list>) => r.packs.find((p) => p.id === CONTRACT_PACK_ID);
const codes = (r: ReturnType<typeof list>) => pack(r)?.reasons.map((x) => x.code).join(",") ?? "";
const errorText = (r: ReturnType<typeof list>) => r.errors.map((e) => e.message).join(" | ");
const editManifest = (from: string, to: string) => fs.writeFileSync(manifestFile, original.replace(from, to));
const restoreManifest = () => fs.writeFileSync(manifestFile, original);

try {
  setCore("0.41.1");

  // 1. Contributions take effect: only declared, active parts load.
  let r = list();
  check("active: the pack resolves active", pack(r)?.state === "active", codes(r));
  check("active: declared provider loads", notes(r)?.manifest.dashboardProvider?.entry === "dist/provider.cjs");
  check("active: declared startup loads", notes(r)?.manifest.dashboardStartup?.entry === "dist/startup.cjs");
  check("active: only the declared job is discovered", jobs() === "notes-digest", jobs());
  check("active: only the declared page with its dependency shows", pages(r) === "notes", pages(r));
  check("active: only the declared service registers", services(r) === "notes-sync", services(r));
  check("active: each undeclared part is its own error", ["page 'notes-extra'", "job 'notes-stray'", "service 'notes-stray'"].every((s) => r.errors.some((e) => e.job === `module:fx-notes ${s}` && e.message.includes(s))), r.errors.map((e) => e.job).join(" | "));
  check("active: a part off for a missing optional pack is a note, not an error", r.notes.some((n) => n.id === CONTRACT_PACK_ID && n.message === "module 'fx-notes': page 'charts' is off: optional pack 'fx-charts' is not installed") && !errorText(r).includes("charts"), r.notes.map((n) => n.message).join(" | "));

  // A job folder reached through a junction (Windows) or symlink is mapped like any other: undeclared, it is reported.
  const linkedTarget = path.join(ws, "elsewhere", "notes-linked");
  fs.cpSync(path.join(fx.moduleDir, "jobs", "notes-stray"), linkedTarget, { recursive: true });
  fs.writeFileSync(path.join(linkedTarget, "config.yaml"), fs.readFileSync(path.join(linkedTarget, "config.yaml"), "utf8").replace("name: notes-stray", "name: notes-linked"));
  const linkedJob = path.join(fx.moduleDir, "jobs", "notes-linked");
  fs.symlinkSync(linkedTarget, linkedJob, process.platform === "win32" ? "junction" : "dir");
  r = list();
  check("linked job folder: an undeclared one is reported and not discovered", errorText(r).includes("job 'notes-linked' is not a job contribution") && jobs() === "notes-digest", `${jobs()} | ${errorText(r)}`);
  fs.rmSync(linkedJob, { recursive: false, force: true });
  fs.rmSync(path.join(ws, "elsewhere"), { recursive: true, force: true });

  // 2. Artifact identity: the lock pins the manifest and every entry; editing a declared job config holds the pack.
  const parsed = parsePackManifest(original).manifest!;
  const artifact = installedIdentity(packDir, parsed)!;
  const lockFile = path.join(ws, "dodd.packs.lock.json");
  fs.writeFileSync(lockFile, stringifyPacksLock({ schema: "dodd.packs.lock/1", packs: new Map([[CONTRACT_PACK_ID, { version: "1.0.0", source: "fixture", artifact, enabled: true }]]) }));
  check("identity: the pinned pack is active", pack(list())?.state === "active", codes(list()));
  const jobConfig = path.join(fx.moduleDir, "jobs/notes-digest/config.yaml");
  const jobBytes = fs.readFileSync(jobConfig);
  fs.appendFileSync(jobConfig, "# changed after install\n");
  r = list();
  check("identity: a changed job config holds the pack (artifact-mismatch)", pack(r)?.state === "broken" && codes(r).includes("artifact-mismatch") && !notes(r), codes(r));
  check("identity: and its job is not discovered", jobs() === "", jobs());
  fs.writeFileSync(jobConfig, jobBytes);
  check("identity: restored bytes run again", pack(list())?.state === "active" && jobs() === "notes-digest");
  fs.rmSync(lockFile);

  // 3. Required dependency: missing holds the pack; installing it brings it back.
  editManifest("dependencies:\n", 'dependencies:\n  required:\n    fx-base: ">=1.0.0 <2.0.0"\n');
  r = list();
  check("required missing: the pack is broken and loads nothing", pack(r)?.state === "broken" && codes(r).includes("missing-required-dependency") && !notes(r) && jobs() === "", codes(r));
  extraRoots.push(installSiblingPack(ws, "fx-base", "1.0.0").moduleRoot);
  r = list();
  check("required installed: the pack is active again", pack(r)?.state === "active" && jobs() === "notes-digest", codes(r));
  extraRoots.length = 0;
  fs.rmSync(path.join(ws, "packs/fx-base"), { recursive: true, force: true });
  restoreManifest();

  // 4. Optional dependency: missing turns off only the contribution that needs it.
  check("optional missing: the pack stays active, the charts page is off", pack(list())?.state === "active" && pages(list()) === "notes");
  extraRoots.push(installSiblingPack(ws, "fx-charts", "1.0.0").moduleRoot);
  check("optional installed: the charts page shows", pages(list()) === "notes,charts", pages(list()));
  extraRoots.length = 0;
  fs.rmSync(path.join(ws, "packs/fx-charts"), { recursive: true, force: true });

  // 5. Disable and re-enable write only the private override: every other file in the workspace, the pack's
  // configuration, caches, pack state, the run store and history included, stays byte-identical. Turning a pack off is
  // a discovery decision; nothing prunes or moves its data (the scheduler's run store, .dodd/jobs/run-state.db, has no
  // prune). Stand-in bytes at the real paths: what matters is that neither discovery path writes or deletes them.
  write("dodd.config.yaml", "modules:\n  fx-notes:\n    config:\n      folder: notes\njobs:\n  notes-digest:\n    enabled: true\n");
  write(".dodd/cache/fx-notes/feed.json", '{"rows":[1,2,3]}\n');
  write(`.dodd/packs/${CONTRACT_PACK_ID}/state.json`, '{"cursor":"c-42"}\n');
  write(".dodd/jobs/run-state.db", "stand-in for the SQLite run store\n");
  write("content/ops-runs/notes-digest/2026-12/2026-12-01-notes-digest.md", "# Notes digest\n");
  const machineRel = path.join(".dodd", "machine.yaml");
  const snapshot = () => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (path.relative(ws, full) !== machineRel) out.push(`${path.relative(ws, full)}:${fs.readFileSync(full).toString("base64")}`);
      }
    };
    walk(ws);
    return out.join("\n");
  };
  const before = snapshot();
  writeMachineFile(ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);
  r = list();
  check("disable: the pack is disabled and contributes nothing", pack(r)?.state === "disabled" && !notes(r) && jobs() === "", codes(r));
  check("disable: not an error", r.errors.length === 0, errorText(r));
  check("disable: discovery and the scheduler's discovery leave every other workspace file byte-identical", snapshot() === before);
  writeMachineFile(ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: true }\n`);
  r = list();
  check("re-enable: every declared part returns", pack(r)?.state === "active" && jobs() === "notes-digest" && pages(r) === "notes" && services(r) === "notes-sync" && !!notes(r)?.manifest.dashboardStartup);
  check("re-enable: every other workspace file still byte-identical", snapshot() === before);
  fs.rmSync(path.join(ws, ".dodd/machine.yaml"));

  // 6. Invalid config: a damaged config schema and an invalid override both hold the pack and are reported.
  editManifest("scope: workspace", "scope: galaxy");
  r = list();
  check("invalid config schema: held as invalid-manifest", !notes(r) && codes(r).includes("invalid-manifest") && /scope/.test(errorText(r)), `${codes(r)} ${errorText(r)}`);
  restoreManifest();
  writeMachineFile(ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: sometimes }\n`);
  r = list();
  check("invalid override: held (fail closed) and reported", !notes(r) && jobs() === "" && /packOverrides/.test(errorText(r)), errorText(r));
  fs.rmSync(path.join(ws, ".dodd/machine.yaml"));

  // 7. Host incompatibility: a core above the tested range, or another platform.
  r = list("1.2.0");
  check("host: a core outside host.core is incompatible", pack(r)?.state === "incompatible" && codes(r).includes("core-out-of-range") && !notes(r), codes(r));
  const other = process.platform === "win32" ? "linux" : "win32";
  editManifest("packApi: 1\n", `packApi: 1\nplatforms: [${other}]\n`);
  r = list();
  check("host: an unsupported platform is incompatible", pack(r)?.state === "incompatible" && codes(r).includes("platform-unsupported"), codes(r));
  restoreManifest();

  // 8. A core update inside the tested range needs no pack re-release: same manifest bytes, same lock pin.
  fs.writeFileSync(lockFile, stringifyPacksLock({ schema: "dodd.packs.lock/1", packs: new Map([[CONTRACT_PACK_ID, { version: "1.0.0", source: "fixture", artifact, enabled: true }]]) }));
  const pinBefore = fs.readFileSync(lockFile, "utf8");
  setCore("0.41.1");
  const old = jobs();
  setCore("0.58.3");
  r = list("0.58.3");
  check("core update in range: the unchanged pack stays active", pack(r)?.state === "active" && fs.readFileSync(manifestFile, "utf8") === original, codes(r));
  check("core update in range: same parts load", old === "notes-digest" && jobs() === old && pages(r) === "notes" && services(r) === "notes-sync", `${old} ${jobs()}`);
  check("core update in range: the lock pin is unchanged", fs.readFileSync(lockFile, "utf8") === pinBefore);
} finally {
  fx.cleanup();
}

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exit(1);
