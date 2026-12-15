// Self-test: how module discovery identifies a pack folder, and every way that identity can be
// uncertain (v0.50 package 2.4). One throwaway workspace per row; row ids match the identification
// table in docs/modules-and-packs.md and the PR. Synthetic packs only.
//
//   node --import tsx src/pack-identity.selftest.ts      (from packages/job-config)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { installedIdentity } from "@dodd/core-lib/pack-gate";
import { readPackManifestFile } from "@dodd/core-lib/pack-host";
import { listModules } from "./modules.ts";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

interface Fx { ws: string; core: string; links: string[] }
const CONTRIBUTIONS = "contributions:\n  - { id: main, type: job }\n";

function fixture(): Fx {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-id-"));
  const fx = { ws, core: path.join(ws, "core"), links: [] as string[] };
  put(fx, "core/package.json", JSON.stringify({ name: "core", version: "0.41.1" }));
  put(fx, "core/modules/core-mod/dodd.module.yaml", JSON.stringify({ name: "core-mod" }));
  return fx;
}
function put(fx: Fx, rel: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(fx.ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(fx.ws, rel), text);
}
const manifestText = (id: string) =>
  ["schema: dodd.pack/1", `id: ${id}`, "version: 1.0.0", "packApi: 1", 'host: { core: ">=0.41.0 <1.0.0" }', ""].join("\n") + CONTRIBUTIONS;
/** A pack folder under packs/<folder> with one module. */
function pack(fx: Fx, folder: string, opts: { manifest?: string | null; pkg?: boolean; module?: string } = {}) {
  if (opts.manifest) put(fx, `packs/${folder}/dodd.pack.yaml`, opts.manifest);
  if (opts.pkg !== false) put(fx, `packs/${folder}/package.json`, JSON.stringify({ name: folder }));
  const mod = opts.module ?? folder;
  put(fx, `packs/${folder}/modules/${mod}/dodd.module.yaml`, JSON.stringify({ name: mod }));
}
function lock(fx: Fx, pins: Record<string, string | null>, modules: Record<string, string[]> = {}) {
  const packs: Record<string, unknown> = {};
  for (const [id, folder] of Object.entries(pins)) {
    const m = folder ? readPackManifestFile(path.join(fx.ws, "packs", folder, "dodd.pack.yaml")).manifest : undefined;
    const artifact = m ? installedIdentity(path.join(fx.ws, "packs", folder!), m)! : { algorithm: "sha256", digest: "0".repeat(64), bytes: 1 };
    packs[id] = { version: "1.0.0", source: "synthetic", ...(modules[id] ? { modules: modules[id] } : {}), artifact };
  }
  put(fx, "dodd.packs.lock.json", JSON.stringify({ schema: "dodd.packs.lock/1", packs }));
}
/** A junction (a directory symlink elsewhere) at rel pointing to target; removed before cleanup. */
function junction(fx: Fx, rel: string, target: string) {
  const at = path.join(fx.ws, rel);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, "junction");
  fx.links.push(at);
}
function done(fx: Fx) {
  for (const link of fx.links.reverse()) {
    try { fs.unlinkSync(link); } catch { fs.rmdirSync(link); }
  }
  fs.rmSync(fx.ws, { recursive: true, force: true });
}
function list(fx: Fx, folders: string[], extraRoots: string[] = []) {
  const roots = [path.join(fx.core, "modules"), ...folders.map((f) => path.join(fx.ws, "packs", f, "modules")), ...extraRoots];
  return listModules(roots, { coreVersion: "0.41.1", workspaceRoot: fx.ws, coreRoot: fx.core } as Parameters<typeof listModules>[1]);
}
const names = (r: ReturnType<typeof list>) => r.modules.map((m) => m.name).sort().join(",");
const errors = (r: ReturnType<typeof list>) => r.errors.map((e) => e.message).join(" | ");
function row(id: string, name: string, body: (fx: Fx) => [boolean, string]) {
  const fx = fixture();
  try {
    const [ok, detail] = body(fx);
    check(`${id} ${name}`, ok, detail);
  } catch (e) {
    check(`${id} ${name}`, false, `threw: ${(e as Error).message}`);
  } finally {
    done(fx);
  }
}

// I1-I3: the three ways a folder states its id: contract manifest, naming file `id`, folder name.
row("R1", "manifest deleted, package.json kept, lock pins the id: held", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed" });
  lock(fx, { "acme-feed": "feed-pack" });
  fs.rmSync(path.join(fx.ws, "packs/feed-pack/dodd.pack.yaml"));
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod" && /acme-feed/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R2", "manifest deleted, packOverrides turns the id off (no lock): held", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed" });
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  fs.rmSync(path.join(fx.ws, "packs/feed-pack/dodd.pack.yaml"));
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod", `${names(r)} / ${errors(r)}`];
});
row("R3", "manifest deleted, no package.json (no pack folder found), lock pins the id: held", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed", pkg: false });
  lock(fx, { "acme-feed": "feed-pack" });
  fs.rmSync(path.join(fx.ws, "packs/feed-pack/dodd.pack.yaml"));
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod" && /acme-feed/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R4", "manifest replaced by a naming file without id, lock pins the old id: held", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed" });
  lock(fx, { "acme-feed": "feed-pack" });
  put(fx, "packs/feed-pack/dodd.pack.yaml", "label: Feed\n");
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod", `${names(r)} / ${errors(r)}`];
});
row("R5", "manifest id changed away from the locked id: the renamed pack and manifest-less folders are held", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed" });
  pack(fx, "plain", { module: "plain-mod" });
  lock(fx, { "acme-feed": "feed-pack" });
  put(fx, "packs/feed-pack/dodd.pack.yaml", manifestText("acme-other"));
  const r = list(fx, ["feed-pack", "plain"]);
  return [names(r) === "core-mod" && /acme-feed/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
// Duplicates are found before module de-duplication.
row("R6", "two contract packs with one id, each with module 'same': both held as duplicates", (fx) => {
  pack(fx, "dup-a", { manifest: manifestText("dup-pack"), module: "same" });
  pack(fx, "dup-b", { manifest: manifestText("dup-pack"), module: "same" });
  const r = list(fx, ["dup-a", "dup-b"]);
  const dupErrors = r.errors.filter((e) => /duplicate/i.test(e.message)).length;
  return [names(r) === "core-mod" && dupErrors >= 2, `${names(r)} / ${errors(r)}`];
});
row("R7", "two naming files claiming one id: both held as duplicates", (fx) => {
  pack(fx, "twin-a", { manifest: "id: twin\n", module: "m1" });
  pack(fx, "twin-b", { manifest: "id: twin\n", module: "m2" });
  const r = list(fx, ["twin-a", "twin-b"]);
  return [names(r) === "core-mod" && /duplicate/i.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R8", "a manifest-less folder named like a contract pack's id: the folder is held, the pack loads", (fx) => {
  pack(fx, "c1", { manifest: manifestText("acme-feed"), module: "a1" });
  pack(fx, "acme-feed", { module: "a2" });
  const r = list(fx, ["c1", "acme-feed"]);
  return [names(r) === "a1,core-mod", `${names(r)} / ${errors(r)}`];
});
// I7: module names.
row("R9", "a copy of a held pack's module in another folder: held with it", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed" });
  pack(fx, "copy", { module: "feed" });
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const r = list(fx, ["feed-pack", "copy"]);
  return [names(r) === "core-mod", `${names(r)} / ${errors(r)}`];
});
// Damage modes of dodd.pack.yaml beyond pack-gate.selftest.ts (empty, comments, YAML, duplicate keys, schema value).
row("R10", "dodd.pack.yaml is a directory: held", (fx) => {
  pack(fx, "feed-pack", { module: "feed" });
  fs.mkdirSync(path.join(fx.ws, "packs/feed-pack/dodd.pack.yaml"));
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod", `${names(r)} / ${errors(r)}`];
});
row("R11", "dodd.pack.yaml is a dangling link, lock pins the id: held", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed" });
  lock(fx, { "acme-feed": "feed-pack" });
  fs.rmSync(path.join(fx.ws, "packs/feed-pack/dodd.pack.yaml"));
  fs.mkdirSync(path.join(fx.ws, "gone"));
  junction(fx, "packs/feed-pack/dodd.pack.yaml", path.join(fx.ws, "gone"));
  fs.rmdirSync(path.join(fx.ws, "gone"));
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod", `${names(r)} / ${errors(r)}`];
});
row("R12", "manifest with a UTF-8 BOM is read as the same contract manifest", (fx) => {
  pack(fx, "feed-pack", { manifest: "﻿" + manifestText("acme-feed"), module: "feed" });
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod" && r.packs.some((p) => p.id === "acme-feed" && p.state === "disabled"), `${names(r)} / ${JSON.stringify(r.packs)}`];
});
// I10: path identity. A folder reached through a junction is the same folder.
row("R13", "the same pack listed directly and through a junction is one pack, not a duplicate", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed" });
  junction(fx, "alias", path.join(fx.ws, "packs/feed-pack"));
  const r = list(fx, ["feed-pack"], [path.join(fx.ws, "alias/modules")]);
  return [names(r) === "core-mod,feed" && !/duplicate/i.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
// I13: the core's own modules are never a pack.
row("R14", "core modules load even when a stale lock entry makes identity uncertain", (fx) => {
  pack(fx, "plain", { module: "plain-mod" });
  lock(fx, { "acme-gone": null });
  const r = list(fx, ["plain"]);
  return [names(r) === "core-mod" && /acme-gone/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
// Today's installs: a valid naming-only manifest and a folder with no manifest, no lock, no overrides.
row("R15", "released packs (naming file; no manifest) load exactly as before, no errors", (fx) => {
  pack(fx, "dodd-remote", { manifest: "id: remote\nlabel: Remote\ndescription: Remote access.\n", module: "remote-access" });
  pack(fx, "plain", { module: "plain-mod" });
  const r = list(fx, ["dodd-remote", "plain"]);
  const ungated = listModules([path.join(fx.core, "modules"), ...["dodd-remote", "plain"].map((f) => path.join(fx.ws, "packs", f, "modules"))], { coreVersion: "0.41.1" });
  return [names(r) === names(ungated) && names(r) === "core-mod,plain-mod,remote-access" && r.errors.length === 0, `${names(r)} / ${errors(r)}`];
});

// N1: a lock entry for a pack that is not installed on this machine must not hold unrelated packs. The lock
// records the module names a pack contributes, so only a folder holding one of them could be that pack.
const notInstalledHere = (r: ReturnType<typeof list>) => ((r as { notes?: { message: string }[] }).notes ?? []).map((n) => n.message).join(" | ");
row("R16", "lock pins a pack installed on another machine (modules recorded): nothing else is held, and it is noted", (fx) => {
  pack(fx, "github", { module: "github" });
  pack(fx, "workspace-automation", { module: "workspace-automation" });
  lock(fx, { "other-machine-pack": null }, { "other-machine-pack": ["omp"] });
  const r = list(fx, ["github", "workspace-automation"]);
  return [names(r) === "core-mod,github,workspace-automation" && r.errors.length === 0 && /other-machine-pack.*not installed here/.test(notInstalledHere(r)), `${names(r)} / ${errors(r)} / ${notInstalledHere(r)}`];
});
row("R17", "lock records modules and one folder holds one of them: only that folder is held", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed"), module: "feed" });
  pack(fx, "plain", { module: "plain-mod" });
  lock(fx, { "acme-feed": "feed-pack" }, { "acme-feed": ["feed"] });
  fs.rmSync(path.join(fx.ws, "packs/feed-pack/dodd.pack.yaml"));
  const r = list(fx, ["feed-pack", "plain"]);
  return [names(r) === "core-mod,plain-mod" && /acme-feed/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R18", "a packOverrides enabled:true entry for an id no folder declares holds nothing", (fx) => {
  pack(fx, "plain", { module: "plain-mod" });
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  somewhere-else: { enabled: true }\n");
  const r = list(fx, ["plain"]);
  return [names(r) === "core-mod,plain-mod" && r.errors.length === 0, `${names(r)} / ${errors(r)}`];
});
// N2: nearest manifest wins, independent of package.json; a manifest out of reach holds.
row("R19", "package.json in modules/ does not hide the manifest one level up (out-of-range pack stays held)", (fx) => {
  put(fx, "packs/nest/dodd.pack.yaml", manifestText("nest").replace(">=0.41.0 <1.0.0", ">=9.0.0 <10.0.0"));
  put(fx, "packs/nest/modules/package.json", "{}");
  put(fx, "packs/nest/modules/nested/dodd.module.yaml", JSON.stringify({ name: "nested" }));
  const r = list(fx, ["nest"]);
  return [names(r) === "core-mod" && /nest.*incompatible/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R20", "module root more than four levels below its manifest: held, not loaded as an unpacked folder", (fx) => {
  put(fx, "packs/deep/dodd.pack.yaml", manifestText("deep"));
  put(fx, "packs/deep/a/b/c/d/e/modules/deep-mod/dodd.module.yaml", JSON.stringify({ name: "deep-mod" }));
  const r = listModules([path.join(fx.core, "modules"), path.join(fx.ws, "packs/deep/a/b/c/d/e/modules")], { coreVersion: "0.41.1", workspaceRoot: fx.ws, coreRoot: fx.core });
  return [names(r) === "core-mod" && /levels below|too deep/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
// N3: a mapping that has contract keys but no valid schema key is a damaged contract manifest.
row("R21", "capitalised `Schema:` key: held even with no lock", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed").replace(/^schema:/m, "Schema:").replace(">=0.41.0 <1.0.0", ">=9.0.0 <10.0.0"), module: "feed" });
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod" && /schema/i.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R22", "contract keys (packApi, contributions) with no schema key at all: held", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed").replace(/^schema:.*\n/m, ""), module: "feed" });
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod" && /schema/i.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
// N5: the core exemption covers the core's own modules folder only.
row("R23", "a pack folder inside the core checkout (not its modules/) is still gated", (fx) => {
  put(fx, "core/extras/dodd.pack.yaml", manifestText("extras").replace(">=0.41.0 <1.0.0", ">=9.0.0 <10.0.0"));
  put(fx, "core/extras/modules/extra-mod/dodd.module.yaml", JSON.stringify({ name: "extra-mod" }));
  const r = listModules([path.join(fx.core, "modules"), path.join(fx.core, "extras/modules")], { coreVersion: "0.41.1", workspaceRoot: fx.ws, coreRoot: fx.core });
  return [names(r) === "core-mod" && /extras.*incompatible/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
// N7: mutation guards.
row("R24", "dodd.pack.yaml that is a symlink to a valid manifest: held (not a regular file)", (fx) => {
  pack(fx, "feed-pack", { module: "feed" });
  put(fx, "elsewhere/real.yaml", manifestText("acme-feed"));
  try {
    fs.symlinkSync(path.join(fx.ws, "elsewhere/real.yaml"), path.join(fx.ws, "packs/feed-pack/dodd.pack.yaml"), "file");
  } catch (e) {
    console.log(`SKIP R24 (cannot create file symlinks here: ${(e as NodeJS.ErrnoException).code})`);
    total--;
    return [true, ""];
  }
  fx.links.push(path.join(fx.ws, "packs/feed-pack/dodd.pack.yaml"));
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod", `${names(r)} / ${errors(r)}`];
});
row("R25", "manifest over the size cap is held even though it is valid", (fx) => {
  pack(fx, "feed-pack", { manifest: manifestText("acme-feed") + "# " + "x".repeat(1024 * 1024 + 10) + "\n", module: "feed" });
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod" && /larger than/.test(errors(r)), `${names(r)} / ${errors(r).slice(0, 200)}`];
});
row("R26", "unparseable machine.yaml that names packOverrides holds every pack folder", (fx) => {
  pack(fx, "plain", { module: "plain-mod" });
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides: {\n  a: [\n");
  const r = list(fx, ["plain"]);
  return [names(r) === "core-mod" && /packOverrides/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});

// Review round 4: the gate sees every module folder before listModules drops any, and compares module names
// the way discovery and services do (manifest name too, case-insensitively).
row("R27", "a recorded module that listModules skips (requires.core) still holds its lost-manifest folder", (fx) => {
  put(fx, "packs/lost/package.json", "{}");
  put(fx, "packs/lost/modules/bar/dodd.module.yaml", 'name: bar\nrequires:\n  core: ">=9.0.0"\n');
  put(fx, "packs/lost/modules/baz/dodd.module.yaml", "name: baz\n");
  lock(fx, { foo: null }, { foo: ["bar"] });
  const r = list(fx, ["lost"]);
  return [names(r) === "core-mod" && /foo/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R28", "a module folder whose manifest name is the recorded one holds the folder, though discovery drops it for the mismatch", (fx) => {
  put(fx, "packs/lost/package.json", "{}");
  put(fx, "packs/lost/modules/baz/dodd.module.yaml", "name: bar\n");
  put(fx, "packs/lost/modules/qux/dodd.module.yaml", "name: qux\n");
  lock(fx, { foo: null }, { foo: ["bar"] });
  const r = list(fx, ["lost"]);
  return [names(r) === "core-mod" && /foo/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R29", "a recorded module is matched case-insensitively", (fx) => {
  put(fx, "packs/lost/package.json", "{}");
  put(fx, "packs/lost/modules/Bar/dodd.module.yaml", "name: Bar\n");
  lock(fx, { foo: null }, { foo: ["bar"] });
  const r = list(fx, ["lost"]);
  return [names(r) === "core-mod" && /foo/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R30", "a mixed-case module name in the lock keeps the lock valid, and its folder is still found", (fx) => {
  put(fx, "packs/lost/package.json", "{}");
  put(fx, "packs/lost/modules/MyMod/dodd.module.yaml", "name: MyMod\n");
  put(fx, "packs/plain/package.json", "{}");
  put(fx, "packs/plain/modules/plain-mod/dodd.module.yaml", "name: plain-mod\n");
  lock(fx, { foo: null }, { foo: ["MyMod"] });
  const r = list(fx, ["lost", "plain"]);
  return [names(r) === "core-mod,plain-mod" && !/is invalid/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});
row("R31", "`Schema:` with only an id (no other contract key) is held", (fx) => {
  pack(fx, "feed-pack", { manifest: "Schema: dodd.pack/1\nid: acme-feed\n", module: "feed" });
  const r = list(fx, ["feed-pack"]);
  return [names(r) === "core-mod" && /Schema/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});

// Review round 5: a module root that is a link into a pack, and the core's own modules.
row("R32", "a moduleRoots entry that is a junction into <pack>/modules is gated like the pack itself", (fx) => {
  put(fx, "packs/p/dodd.pack.yaml", manifestText("p").replace(">=0.41.0 <1.0.0", ">=9.0.0 <10.0.0"));
  put(fx, "packs/p/package.json", "{}");
  put(fx, "packs/p/modules/c/dodd.module.yaml", JSON.stringify({ name: "c" }));
  junction(fx, "links/p-modules", path.join(fx.ws, "packs/p/modules"));
  const direct = listModules([path.join(fx.core, "modules"), path.join(fx.ws, "packs/p/modules")], { coreVersion: "0.41.1", workspaceRoot: fx.ws, coreRoot: fx.core });
  const linked = listModules([path.join(fx.core, "modules"), path.join(fx.ws, "links/p-modules")], { coreVersion: "0.41.1", workspaceRoot: fx.ws, coreRoot: fx.core });
  return [names(direct) === "core-mod" && names(linked) === "core-mod", `direct=${names(direct)} linked=${names(linked)} / ${errors(linked)}`];
});
row("R33", "a held pack that ships a module named like a core module does not hold the core's module", (fx) => {
  put(fx, "packs/shadow/dodd.pack.yaml", manifestText("shadow").replace(">=0.41.0 <1.0.0", ">=9.0.0 <10.0.0"));
  put(fx, "packs/shadow/package.json", "{}");
  put(fx, "packs/shadow/modules/core-mod/dodd.module.yaml", JSON.stringify({ name: "core-mod" }));
  const r = list(fx, ["shadow"]);
  const core = r.modules.find((m) => m.name === "core-mod");
  return [Boolean(core) && core!.dir.startsWith(fx.core), `${names(r)} ${core?.dir ?? "none"} / ${errors(r)}`];
});

// Turning a pack off and then removing it leaves `packOverrides.<id>.enabled: false` behind. With no folder that
// could be that pack, that is a note naming the key, not an identity error that holds everything.
const notes = (r: ReturnType<typeof list>) => r.notes.filter((n) => n.kind === "stale-override").map((n) => n.message).join(" | ");
row("R34", "a leftover off override for a pack that was removed is a note naming the key, not an error", (fx) => {
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const r = list(fx, []);
  return [names(r) === "core-mod" && r.errors.length === 0 && r.packErrors.length === 0 && /packOverrides\.acme-feed/.test(notes(r)) && /delete that key/.test(notes(r)),
    `${names(r)} / ${errors(r)} / ${notes(r)}`];
});
row("R35", "...and holds no other pack: a plain pack with a manifest and one with a naming file both load", (fx) => {
  pack(fx, "other", { manifest: manifestText("other-pack"), module: "other-mod" });
  put(fx, "packs/named/dodd.pack.yaml", "id: named-pack\n");
  put(fx, "packs/named/package.json", "{}");
  put(fx, "packs/named/modules/named-mod/dodd.module.yaml", JSON.stringify({ name: "named-mod" }));
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const r = list(fx, ["other", "named"]);
  return [names(r) === "core-mod,named-mod,other-mod" && r.errors.length === 0 && /acme-feed/.test(notes(r)), `${names(r)} / ${errors(r)}`];
});
row("R36", "a leftover off override still fails closed when a manifest-less folder could be that pack", (fx) => {
  pack(fx, "plain", { module: "plain-mod" });
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const r = list(fx, ["plain"]);
  return [names(r) === "core-mod" && /acme-feed/.test(errors(r)) && notes(r) === "", `${names(r)} / ${errors(r)} / ${notes(r)}`];
});
row("R37", "the validate command (doctor's job-definitions check) exits 0 and prints the leftover key as a warning", (fx) => {
  put(fx, "dodd.config.yaml", "{}\n");
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const r = spawnSync(process.execPath, ["--import", "tsx", path.join(import.meta.dirname, "validate-cli.ts")], { env: { ...process.env, DODD_HOME: fx.ws }, encoding: "utf8", timeout: 60_000 });
  return [r.status === 0 && /^warning: .*packOverrides\.acme-feed/m.test(r.stdout) && !/invalid job config/.test(r.stderr), `${r.status} ${r.stdout.slice(-300)} ${r.stderr.slice(0, 300)}`];
});
// A folder that carries the id (a lost or damaged manifest) is held with its own error; telling the user to delete the
// key could bring the turned-off pack back as a legacy folder.
row("R39", "an off override whose id a held folder carries (lost manifest) gets no delete-the-key note", (fx) => {
  pack(fx, "acme-feed", { module: "feed" });
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const r = list(fx, ["acme-feed"]);
  return [names(r) === "core-mod" && /acme-feed/.test(errors(r)) && notes(r) === "", `${names(r)} / ${errors(r)} / ${notes(r)}`];
});
row("R40", "...nor when that folder's manifest is invalid", (fx) => {
  pack(fx, "acme-feed", { manifest: "schema: [", module: "feed" });
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const r = list(fx, ["acme-feed"]);
  return [names(r) === "core-mod" && /acme-feed/.test(errors(r)) && notes(r) === "", `${names(r)} / ${errors(r)} / ${notes(r)}`];
});
row("R41", "a lock entry without modules for a removed pack is an error; deleting the entry clears it (Remove a pack, step 3)", (fx) => {
  lock(fx, { "acme-feed": null });
  const before = list(fx, []);
  fs.rmSync(path.join(fx.ws, "dodd.packs.lock.json"));
  const after = list(fx, []);
  return [/acme-feed/.test(errors(before)) && after.errors.length === 0 && after.packErrors.length === 0, `${errors(before)} / ${errors(after)}`];
});
row("R38", "an unreadable overrides file still holds every pack folder (unchanged)", (fx) => {
  put(fx, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  acme-feed: { enabled: maybe }\n");
  pack(fx, "plain", { module: "plain-mod" });
  const r = list(fx, ["plain"]);
  return [names(r) === "core-mod" && /packOverrides/.test(errors(r)), `${names(r)} / ${errors(r)}`];
});

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exitCode = 1;
