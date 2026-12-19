// Self-test for the pack host gate in module discovery (v0.50 package 2.4, runtime slice).
// Synthetic packs in a throwaway workspace; no real pack, path or secret.
//
//   node --import tsx src/pack-gate.selftest.ts      (from packages/job-config)

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gatePacks } from "@dodd/core-lib/pack-gate";
import { discoverModules, listModules } from "./modules.ts";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-gate-"));
const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const PROVIDER = "exports.version = 1;\nexports.createDashboardProvider = () => ({ presentRows: (id, s) => s });\n";

function contractPack(id: string, extra: string, opts: { provider?: boolean; module?: string } = {}) {
  const contributions = opts.provider === false ? "  - { id: main, type: job }" : "  - { id: inbound, type: provider, entry: dist/provider.cjs }";
  write(`packs/${id}/dodd.pack.yaml`, [
    "schema: dodd.pack/1", `id: ${id}`, "version: 1.0.0", "packApi: 1", 'host: { core: ">=0.41.0 <1.0.0" }',
    extra, "contributions:", contributions, "",
  ].join("\n"));
  write(`packs/${id}/package.json`, JSON.stringify({ name: id }));
  if (opts.provider !== false) write(`packs/${id}/dist/provider.cjs`, PROVIDER);
  const mod = opts.module ?? id;
  write(`packs/${id}/modules/${mod}/dodd.module.yaml`, JSON.stringify({
    name: mod,
    ...(opts.provider === false ? {} : { dashboardProvider: { version: 1, entry: "../../dist/provider.cjs" } }),
    config: { site: { default: "example.invalid" } },
  }));
}

// The installed identity, computed independently of the gate: sorted files, each framed as
// "<path>\n<bytes>\n" + content + "\n", over the manifest and every contribution entry.
function identity(id: string, files: string[]) {
  const parts: Buffer[] = [];
  for (const f of [...files].sort()) {
    const b = fs.readFileSync(path.join(ws, "packs", id, f));
    parts.push(Buffer.from(`${f}\n${b.length}\n`), b, Buffer.from("\n"));
  }
  const all = Buffer.concat(parts);
  return { algorithm: "sha256", digest: createHash("sha256").update(all).digest("hex"), bytes: all.length };
}
function writeJob() {
  write("packs/acme-feed/modules/acme-feed/jobs/acme-sync/config.yaml", [
    "name: acme-sync", "type: cache-writer", "description: Synthetic.", "frequency: hourly", 'time: ":15"', "timezone: UTC",
    'display: { name: "Acme Sync", label: "AS", color: "#22d3ee" }', "runner: node",
    'exec: { command: node, args: ["sync.mjs"], base: job }', "allowedTools: []", "model: none", "timeoutMin: 5",
    "enabled: false", "ingestsExternalContent: false", "managedBy: jobs", "outputs: [.dodd/cache/acme-feed.json]", "",
  ].join("\n"));
  write("packs/acme-feed/modules/acme-feed/jobs/acme-sync/sync.mjs", "");
  // A contract pack declares each job it runs (pack-contributions).
  fs.appendFileSync(path.join(ws, "packs/acme-feed/dodd.pack.yaml"), "  - { id: acme-sync, type: job, entry: modules/acme-feed/jobs/acme-sync/config.yaml }\n");
}
const lockWith = (packs: Record<string, unknown>) => write("dodd.packs.lock.json", JSON.stringify({ schema: "dodd.packs.lock/1", packs }));
const overrides = (text: string) => write(".dodd/machine.yaml", text);
const clear = (rel: string) => fs.rmSync(path.join(ws, rel), { force: true });

const roots = () => ["acme-feed", "legacy", "acme-extra", "acme-opt"].map((p) => path.join(ws, "packs", p, "modules")).filter((r) => fs.existsSync(r));
const list = (coreVersion = "0.41.1") => listModules(roots(), { coreVersion, workspaceRoot: ws });
const names = (r: ReturnType<typeof list>) => r.modules.map((m) => m.name).sort().join(",");
const packOf = (r: ReturnType<typeof list>, id: string) => (r as { packs?: { id: string; state: string; reasons: { code: string }[] }[] }).packs?.find((p) => p.id === id);
const codes = (r: ReturnType<typeof list>, id: string) => packOf(r, id)?.reasons.map((x) => x.code).join(",") ?? "";
const errorText = (r: ReturnType<typeof list>) => r.errors.map((e) => e.message).join(" | ");

try {
  contractPack("acme-feed", "");
  // Today's pack: a naming dodd.pack.yaml (no schema) and a package.json.
  write("packs/legacy/dodd.pack.yaml", "id: legacy\nlabel: Legacy pack\n");
  write("packs/legacy/package.json", JSON.stringify({ name: "legacy" }));
  write("packs/legacy/modules/legacy-mod/dodd.module.yaml", JSON.stringify({ name: "legacy-mod" }));

  // 1. No lock and no overrides: the contract pack is active; the legacy pack is untouched.
  let r = list();
  check("no lock: contract and legacy modules load", names(r) === "acme-feed,legacy-mod", names(r));
  check("no lock: contract pack resolves active", packOf(r, "acme-feed")?.state === "active", JSON.stringify(packOf(r, "acme-feed")));
  check("legacy naming dodd.pack.yaml is not a contract pack", !packOf(r, "legacy"));
  check("no errors for a healthy workspace", r.errors.length === 0, errorText(r));
  check("ungated call (no workspaceRoot) keeps today's result", names(listModules(roots(), { coreVersion: "0.41.1" })) === "acme-feed,legacy-mod");

  // 2. Disable through the private override, keep data, re-enable.
  write("dodd.config.yaml", "modules:\n  acme-feed:\n    config: { site: kept.invalid }\n");
  write(".dodd/cache/acme-feed.json", '{"fetchedAt":"2026-12-07T00:00:00Z","rows":[]}');
  write(".dodd/packs/acme-feed/state.json", '{"cursor":42}');
  const data = ["dodd.config.yaml", ".dodd/cache/acme-feed.json", ".dodd/packs/acme-feed/state.json"];
  const snapshot = () => data.map((f) => fs.readFileSync(path.join(ws, f), "utf8")).join("\0");
  const before = snapshot();
  overrides("version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  r = list();
  check("override disables: contract modules leave discovery", names(r) === "legacy-mod", names(r));
  check("override disables: state disabled, reason disabled", packOf(r, "acme-feed")?.state === "disabled" && codes(r, "acme-feed") === "disabled", codes(r, "acme-feed"));
  check("a disabled pack is not an error", r.errors.length === 0, errorText(r));
  check("discovery writes nothing on disable: config, cache and pack state byte-identical", snapshot() === before);
  // The scheduler's discovery sees the same gate: a disabled pack's jobs are not registered.
  writeJob();
  write("core/package.json", JSON.stringify({ name: "core", version: "0.41.1" }));
  const jobs = () => discoverModules({ moduleRoots: roots(), codeRoot: path.join(ws, "core"), workspaceRoot: ws }).jobs.map((j) => j.name).join(",");
  check("scheduler discovery: disabled pack registers no jobs", jobs() === "", jobs());
  check("the job is otherwise valid (ungated discovery sees it)", discoverModules({ moduleRoots: roots(), codeRoot: path.join(ws, "core") }).jobs.some((j) => j.name === "acme-sync"));
  check("scheduler discovery with the pack off writes nothing", snapshot() === before);
  overrides("version: 1\npackOverrides:\n  acme-feed: { enabled: true }\n");
  r = list();
  check("re-enable: modules return", names(r) === "acme-feed,legacy-mod", names(r));
  check("re-enable: data still byte-identical", snapshot() === before);
  check("scheduler discovery: re-enabled pack registers its job", jobs() === "acme-sync", jobs());
  const volume = path.join(ws, "volume");
  const jobSource = fs.readFileSync(path.join(ws, "packs/acme-feed/modules/acme-feed/jobs/acme-sync/config.yaml"), "utf8");
  for (const name of ["system VOLUME Information", "$Recycle.Bin", "_DevDrive-Check", "visible"]) {
    write(`volume/${name}/dodd.module.yaml`, JSON.stringify({ name }));
    write(`volume/visible/jobs/${name}/config.yaml`, jobSource.replace("acme-sync", name));
    write(`volume/visible/jobs/${name}/sync.mjs`, "");
  }
  const discovered = discoverModules({ moduleRoots: [volume], codeRoot: path.join(ws, "core") });
  check("reserved module and job definitions are never probed or loaded", discovered.errors.length === 0 &&
    discovered.jobs.length === 1 && discovered.jobs[0].name === "visible" && names(listModules([volume])) === "visible", JSON.stringify(discovered.errors));
  // Unrelated entries under configured roots need not permit stat.
  for (const root of [roots()[0], path.join(ws, "packs/acme-feed/modules/acme-feed/jobs")]) {
    const denied = path.join(root, "blocked");
    fs.mkdirSync(denied);
    const stat = fs.statSync;
    try {
      const probe = new Proxy(stat, { apply(target, self, args) {
        if (args[0] === denied) throw Object.assign(new Error("denied"), { code: "EPERM" });
        return Reflect.apply(target, self, args);
      } });
      Object.assign(fs, { statSync: probe });
      syncBuiltinESMExports();
      check(`unrelated protected folders in ${path.basename(root)} do not stop discovery`, jobs() === "acme-sync");
    } finally {
      Object.assign(fs, { statSync: stat });
      syncBuiltinESMExports();
      fs.rmdirSync(denied);
    }
  }
  fs.rmSync(path.join(ws, "packs/acme-feed/modules/acme-feed/jobs"), { recursive: true, force: true });
  contractPack("acme-feed", "");

  // 3. Lock: pinned identity, mismatch, unlisted pack, portable enabled default.
  const pinned = identity("acme-feed", ["dodd.pack.yaml", "dist/provider.cjs"]);
  clear(".dodd/machine.yaml");
  lockWith({ "acme-feed": { version: "1.0.0", source: "synthetic", artifact: pinned } });
  r = list();
  check("lock pins the installed identity: active", packOf(r, "acme-feed")?.state === "active", codes(r, "acme-feed"));
  write("packs/acme-feed/dist/provider.cjs", PROVIDER + "// changed\n");
  r = list();
  check("changed provider bytes: broken artifact-mismatch", packOf(r, "acme-feed")?.state === "broken" && codes(r, "acme-feed").includes("artifact-mismatch"), codes(r, "acme-feed"));
  check("broken pack: modules left out and reported", names(r) === "legacy-mod" && /acme-feed.*broken/.test(errorText(r)), errorText(r));
  write("packs/acme-feed/dist/provider.cjs", PROVIDER);
  lockWith({});
  r = list();
  check("pack missing from an existing lock: not-locked", codes(r, "acme-feed").includes("not-locked"), codes(r, "acme-feed"));
  lockWith({ "acme-feed": { version: "1.0.0", source: "synthetic", artifact: pinned, enabled: false } });
  r = list();
  check("lock enabled:false is the portable default", packOf(r, "acme-feed")?.state === "disabled", codes(r, "acme-feed"));
  overrides("version: 1\npackOverrides:\n  acme-feed: { enabled: true }\n");
  r = list();
  check("private override wins over the lock default", packOf(r, "acme-feed")?.state === "active", codes(r, "acme-feed"));

  // 4. Invalid lock or machine registry: contract packs fail closed, legacy packs keep working.
  write("dodd.packs.lock.json", "{ not json");
  r = list();
  check("invalid lock: identity cannot be checked, every pack folder held", names(r) === "" && codes(r, "acme-feed") === "lock-invalid" && codes(r, "legacy") === "lock-invalid", `${names(r)} ${codes(r, "acme-feed")}`);
  check("invalid lock is reported with its file", r.errors.some((e) => e.configPath.endsWith("dodd.packs.lock.json")), errorText(r));
  clear("dodd.packs.lock.json");
  overrides("version: 1\npackOverrides:\n  acme-feed: { enabled: maybe }\n");
  r = list();
  check("invalid packOverrides: every pack folder held (fail closed)", names(r) === "" && codes(r, "acme-feed") === "overrides-unreadable", `${names(r)} ${codes(r, "acme-feed")}`);
  overrides("version: 2\nprojects: [not, the, registry, shape]\n");
  r = list();
  check("a machine registry that cannot hold packOverrides holds nothing", names(r) === "acme-feed,legacy-mod" && r.errors.length === 0, `${names(r)} ${errorText(r)}`);
  clear(".dodd/machine.yaml");

  // 5. Invalid manifest: held and reported; nothing else affected.
  const good = fs.readFileSync(path.join(ws, "packs/acme-feed/dodd.pack.yaml"), "utf8");
  write("packs/acme-feed/dodd.pack.yaml", good + "surprise: 1\n");
  r = list();
  check("invalid manifest: modules held, error names the manifest", names(r) === "legacy-mod" && r.errors.some((e) => e.configPath.endsWith("dodd.pack.yaml") && /unknown key/.test(e.message)), errorText(r));
  write("packs/acme-feed/dodd.pack.yaml", good);

  // 5b. A damaged contract manifest must not turn the gate off. The owner has turned the pack off.
  overrides("version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  const damaged: [string, string, string][] = [
    ["duplicate key", good + "id: acme-feed\n", "invalid-manifest"],
    ["syntax error", good.replace("packApi: 1", "packApi: [1"), "invalid-manifest"],
    ["emptied file", "", "invalid-manifest"],
    ["comments only (half-written)", "# writing\n", "invalid-manifest"],
    ["schema line deleted (contract keys remain)", good.replace(/^schema:.*\n/m, ""), "invalid-manifest"],
  ];
  for (const [label, text, code] of damaged) {
    write("packs/acme-feed/dodd.pack.yaml", text);
    r = list();
    check(`damaged manifest (${label}): pack held, not loaded`, names(r) === "legacy-mod" && codes(r, "acme-feed").includes(code), `${names(r)} ${codes(r, "acme-feed")}`);
  }
  clear(".dodd/machine.yaml");
  write("packs/acme-feed/dodd.pack.yaml", good.replace(/^schema:.*\n/m, ""));
  r = list();
  check("schema line deleted, contract keys remain, no lock: held, not a naming file", names(r) === "legacy-mod" && codes(r, "acme-feed") === "invalid-manifest", `${names(r)} ${codes(r, "acme-feed")}`);
  write("packs/acme-feed/dodd.pack.yaml", "id: acme-feed\nlabel: Feed\n");
  r = list();
  check("a real naming file with no lock or override loads as a naming file", names(r) === "acme-feed,legacy-mod", names(r));
  lockWith({ "acme-feed": { version: "1.0.0", source: "synthetic", artifact: pinned } });
  r = list();
  check("schema line deleted while the lock pins the id: held and reported", names(r) === "legacy-mod" && codes(r, "acme-feed") === "contract-manifest-missing" && /pinned in dodd\.packs\.lock\.json/.test(errorText(r)), `${names(r)} ${errorText(r)}`);
  // A manifest that declares its own artifact can never match the identity that covers it.
  write("packs/acme-feed/dodd.pack.yaml", good + `artifact: { algorithm: sha256, digest: "${pinned.digest}", bytes: ${pinned.bytes} }\n`);
  r = list();
  check("manifest declaring its own artifact under a lock: artifact-mismatch", codes(r, "acme-feed").includes("artifact-mismatch"), codes(r, "acme-feed"));
  clear("dodd.packs.lock.json");
  write("packs/acme-feed/dodd.pack.yaml", good);

  // 5c. Naming files: valid ones load as before; a schema value or unparseable text is held (decision: fail closed).
  write("packs/legacy/dodd.pack.yaml", "id: legacy\nlabel: Legacy pack\nschema: v2\n");
  r = list();
  check("naming file with a schema value: held as an invalid contract manifest", !names(r).includes("legacy-mod") && r.errors.some((e) => /legacy/.test(e.configPath) && /invalid/.test(e.message)), `${names(r)} ${errorText(r)}`);
  write("packs/legacy/dodd.pack.yaml", "id: [legacy\n");
  r = list();
  check("unparseable naming file: held and reported", !names(r).includes("legacy-mod") && /not valid YAML/.test(errorText(r)), `${names(r)} ${errorText(r)}`);
  write("packs/legacy/dodd.pack.yaml", "id: legacy\nlabel: Legacy pack\n");
  overrides("version: 1\npackOverrides:\n  acme-feed: { enabled: true }\n");
  r = list();
  check("valid naming file, unpinned, overrides for other packs: loads as before", names(r) === "acme-feed,legacy-mod" && r.errors.length === 0, `${names(r)} ${errorText(r)}`);
  clear(".dodd/machine.yaml");

  // 5d. Lock /2 (E1, G1). A pin with `modules: []` for a pack not installed here holds nothing; under /1 the same
  // entry holds every folder whose identity is only its name, as before. `lockFile` checks a candidate lock instead.
  write("packs/loose/package.json", JSON.stringify({ name: "loose" }));
  write("packs/loose/modules/loose-mod/dodd.module.yaml", JSON.stringify({ name: "loose-mod" }));
  const looseRoots = () => [...roots(), path.join(ws, "packs/loose/modules")];
  const listLoose = () => listModules(looseRoots(), { coreVersion: "0.41.1", workspaceRoot: ws });
  const feedPin = identity("acme-feed", ["dodd.pack.yaml", "dist/provider.cjs"]);
  const feedV2 = { version: "1.0.0", source: "dodd-zone", repo: "dodd-pack-acme-feed", commit: "b".repeat(40), origin: "release", modules: ["acme-feed"], artifact: feedPin };
  const ghostV2 = { version: "0.1.0", source: "local", origin: "adopted", modules: [], artifact: feedPin };
  const lockV2 = (packs: Record<string, unknown>) => JSON.stringify({ schema: "dodd.packs.lock/2", packs });
  write("dodd.packs.lock.json", lockV2({ "acme-feed": feedV2, ghost: ghostV2 }));
  r = listLoose();
  check("G1: /2 pin with modules [] not installed here holds nothing", names(r) === "acme-feed,legacy-mod,loose-mod" && r.errors.length === 0, `${names(r)} ${errorText(r)}`);
  check("G1: it is a note naming the pack", r.notes.some((n) => n.id === "ghost" && /not installed here; it contributes no modules/.test(n.message)), JSON.stringify(r.notes));
  check("G1: the /2 release pin keeps its pack active", packOf(r, "acme-feed")?.state === "active", codes(r, "acme-feed"));
  lockWith({ "acme-feed": { version: "1.0.0", source: "synthetic", artifact: feedPin }, ghost: { version: "0.1.0", source: "synthetic", modules: [], artifact: feedPin } });
  r = listLoose();
  check("G1: under /1 the same entry still holds every folder-identity pack", names(r) === "acme-feed,legacy-mod" && /no installed pack folder declares 'ghost'/.test(errorText(r)), `${names(r)} ${errorText(r)}`);
  // `lockFile`: the gate reads the candidate, not the workspace's lock.
  const candidate = path.join(ws, ".dodd", "updates", "candidate.lock.json");
  fs.mkdirSync(path.dirname(candidate), { recursive: true });
  fs.writeFileSync(candidate, lockV2({ "acme-feed": feedV2, ghost: ghostV2 }));
  const gateWith = (lockFile?: string) => gatePacks({ workspaceRoot: ws, coreVersion: "0.41.1", lockFile, modules: [{ name: "acme-feed", root: path.join(ws, "packs/acme-feed/modules") }, { name: "loose-mod", root: path.join(ws, "packs/loose/modules") }] });
  check("lockFile: without it the workspace's /1 lock holds the loose folder", gateWith().decisions[1].held === true);
  check("lockFile: a valid candidate replaces the workspace lock", gateWith(candidate).decisions.every((d) => !d.held), JSON.stringify(gateWith(candidate).errors));
  const relative = gateWith(path.relative(ws, candidate));
  check("lockFile: a relative path is resolved against the workspace, not the cwd", relative.decisions.every((d) => !d.held), JSON.stringify(relative.errors));
  const absent = gateWith(path.join(ws, ".dodd", "updates", "never-written.lock.json"));
  check("lockFile: a named lock that does not exist is lock-invalid, not 'no lock'", absent.decisions.every((d) => d.held && d.reason?.code === "lock-invalid") && absent.errors.some((e) => /does not exist/.test(e.message)), JSON.stringify(absent.errors));
  fs.writeFileSync(candidate, JSON.stringify({ schema: "dodd.packs.lock/1", packs: { ghost: { version: "0.1.0", source: "synthetic", artifact: feedPin } } }));
  const identityErr = gateWith(candidate).errors.find((e) => e.job === "packs:identity");
  check("lockFile: a broad identity hold names the candidate lock as its configPath", identityErr?.configPath === candidate, JSON.stringify(identityErr));
  fs.writeFileSync(candidate, JSON.stringify({ schema: "dodd.packs.lock/3", packs: {} }));
  const invalid = gateWith(candidate);
  check("lockFile: an invalid candidate holds every pack and names the candidate", invalid.decisions.every((d) => d.held && d.reason?.code === "lock-invalid") && invalid.errors.some((e) => e.configPath === candidate), JSON.stringify(invalid.errors));
  clear("dodd.packs.lock.json");
  fs.rmSync(path.join(ws, "packs/loose"), { recursive: true, force: true });
  fs.rmSync(path.dirname(candidate), { recursive: true, force: true });

  // 6. Host range: below is incompatible; a later core inside the tested range needs no re-release.
  r = list("0.40.0");
  check("core below the tested range: incompatible", packOf(r, "acme-feed")?.state === "incompatible" && codes(r, "acme-feed") === "core-out-of-range", codes(r, "acme-feed"));
  r = list("0.50.0");
  check("core update inside the range: same pack still active", packOf(r, "acme-feed")?.state === "active", codes(r, "acme-feed"));
  r = list("1.0.0");
  check("core past the range: incompatible", packOf(r, "acme-feed")?.state === "incompatible");

  // 7. Capabilities and platforms the host does not offer.
  contractPack("acme-extra", "requires: { capabilities: [task.get] }", { provider: false });
  r = list();
  check("required capability not offered: incompatible", codes(r, "acme-extra") === "capability-missing", codes(r, "acme-extra"));
  const other = process.platform === "win32" ? "linux" : "win32";
  contractPack("acme-extra", `platforms: [${other}]`, { provider: false });
  r = list();
  check("platform not listed: incompatible", codes(r, "acme-extra") === "platform-unsupported", codes(r, "acme-extra"));

  // 8. Dependencies: a missing required one breaks the dependent; an optional one turns off only its contribution.
  contractPack("acme-extra", 'dependencies: { required: { acme-core: ">=1.0.0" } }', { provider: false });
  r = list();
  check("missing required dependency: broken, modules held", codes(r, "acme-extra") === "missing-required-dependency" && !names(r).includes("acme-extra"), codes(r, "acme-extra"));
  fs.rmSync(path.join(ws, "packs/acme-extra"), { recursive: true, force: true });
  contractPack("acme-opt", 'dependencies: { optional: { acme-charts: ">=1.0.0" } }');
  const optManifest = fs.readFileSync(path.join(ws, "packs/acme-opt/dodd.pack.yaml"), "utf8").replace("entry: dist/provider.cjs }", "entry: dist/provider.cjs, needs: [acme-charts] }");
  write("packs/acme-opt/dodd.pack.yaml", optManifest);
  r = list();
  const opt = r.modules.find((m) => m.name === "acme-opt");
  check("optional gap: pack active, module still listed", packOf(r, "acme-opt")?.state === "active" && Boolean(opt), names(r));
  check("optional gap: its provider is not loaded", opt !== undefined && opt.manifest.dashboardProvider === undefined);
  const noteText = r.notes.map((n) => n.message).join(" | ");
  check("optional gap: reported as a note, not an error", /dashboardProvider is off: optional pack 'acme-charts' is not installed/.test(noteText) && !/acme-charts/.test(errorText(r)), `${noteText} || ${errorText(r)}`);

  // 9. A module provider the manifest does not declare is not loaded.
  write("packs/acme-opt/dodd.pack.yaml", optManifest.replace(/contributions:[\s\S]*$/, "contributions:\n  - { id: main, type: job }\n"));
  r = list();
  const undeclared = r.modules.find((m) => m.name === "acme-opt");
  check("undeclared provider entry: provider dropped and reported", undeclared?.manifest.dashboardProvider === undefined && /not a provider contribution/.test(errorText(r)), errorText(r));
  fs.rmSync(path.join(ws, "packs/acme-opt"), { recursive: true, force: true });

  // 10. The validate CLI (pnpm --filter @dodd/job-config validate) lists jobs through the same gate.
  writeJob();
  write("dodd.config.yaml", `moduleRoots: [${JSON.stringify(path.join(ws, "packs/acme-feed/modules"))}]\n`);
  const validate = () => spawnSync(process.execPath, ["--import", "tsx", "src/validate-cli.ts"], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), encoding: "utf8", windowsHide: true,
    env: { ...process.env, DODD_HOME: ws },
  }).stdout ?? "";
  check("validate CLI: an enabled pack's job is listed", /acme-sync/.test(validate()));
  overrides("version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
  check("validate CLI: a disabled pack's job is not listed", !/acme-sync/.test(validate()));
} finally {
  fs.rmSync(ws, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exitCode = 1;
