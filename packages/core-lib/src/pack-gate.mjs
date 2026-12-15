// Pack host gate (v0.50 package 2.4, runtime slice): which installed modules may load.
//
// Plain ESM so TypeScript discovery (@dodd/job-config listModules) and bare-node scripts
// (ops/scripts/pack-services.mjs) share one decision. It runs on every candidate module before
// module-name de-duplication.
//
// Pack folder: the nearest folder (up to four levels) above a module root that has a dodd.pack.yaml
// or package.json entry of any type (the Packs rail rule). Folders are compared by real path, so a
// pack reached through a junction is the same pack. The core's own folder is never a pack.
//
// Identity of a folder, from most to least certain:
//   manifest  dodd.pack.yaml is a valid contract manifest (`schema: dodd.pack/1`): its `id`.
//   naming    dodd.pack.yaml is a mapping with no `schema` key and an `id`: that id (packs before v0.50).
//   folder    no dodd.pack.yaml, a naming file without `id`, or no pack folder at all: the folder name.
//   damaged   dodd.pack.yaml is not a regular file, is empty, unparseable or not a mapping, or is an
//             invalid contract manifest: no identity. Always held.
//
// One rule: a folder whose identity is uncertain is held, not loaded, and its status says why.
//   - Every folder claiming an id another folder claims (manifest or naming) is held: duplicate-pack.
//   - A naming or folder identity equal to an id the lock pins, packOverrides names, or a contract
//     manifest claims is held: a contract manifest was lost or a stale copy is installed.
//   - While the lock or packOverrides names an id that no manifest or naming file claims, every
//     folder-identity folder is held: any of them could be the pack whose manifest was lost.
//   - A lock or packOverrides that cannot be read holds every non-core folder.
//   - A module whose name belongs to a held folder is held in every other folder too.
// Contract packs that pass are resolved through pack-host.mjs resolvePacks and load only while active.
// Inputs: dodd.packs.lock.json (optional, tracked), .dodd/machine.yaml packOverrides (private).
// Nothing here writes.
//
// Selftests: packages/job-config/src/pack-gate.selftest.ts, pack-identity.selftest.ts;
// ops/scripts/pack-services.selftest.mjs.

import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import {
  LOCK_FILE_NAME, MAX_DOCUMENT_BYTES, artifactIdentityOf, isValidPackId, parsePackManifest, readPacksLockFile, resolvePacks,
} from "./pack-host.mjs";

export const PACK_MANIFEST_FILE = "dodd.pack.yaml";
export const MACHINE_FILE = ".dodd/machine.yaml";
/** Capabilities this host offers packs. None until pack action registration (package 2.3) is built. */
export const HOST_CAPABILITIES = Object.freeze([]);
const MAX_MACHINE_BYTES = 256 * 1024;
/** Top-level keys only a contract manifest has. A naming file (id, label, description) has none of them. */
const CONTRACT_KEYS = new Set(["packApi", "host", "contributions", "dependencies", "platforms", "requires", "config", "issues", "artifact"]);

const isMapping = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const lexists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
/** A key for a folder: its real path (junctions resolved), case-insensitive on Windows only. */
export function folderKey(dir) {
  let p = path.resolve(dir);
  try {
    p = fs.realpathSync.native(p);
  } catch {
    // a missing folder keeps its resolved path
  }
  return process.platform === "win32" ? p.toLowerCase() : p;
}
const normalizeId = (s) => s.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-");

const MAX_UP = 4;
const MAX_SCAN = 16;

/**
 * Where a module root's pack folder is. The nearest dodd.pack.yaml within four levels wins, whatever
 * package.json files lie in between (a package.json in modules/ must not hide the manifest above it).
 * Without a manifest, the nearest package.json within four levels is the folder. A manifest that exists
 * above four levels but out of reach is { tooDeep }: the module root cannot be tied to it, so it is held.
 * Returns null when nothing is found.
 */
export function locatePackFolder(root) {
  let dir = path.resolve(root);
  try {
    // A moduleRoots entry may be a junction or symlink into a pack; walk up from where it really is.
    dir = fs.realpathSync.native(dir);
  } catch {
    // a missing root has nothing to find above it
  }
  let pkg = null;
  let deepManifest = null;
  for (let i = 0; i <= MAX_SCAN; i++) {
    if (lexists(path.join(dir, PACK_MANIFEST_FILE))) {
      if (i < MAX_UP) return { dir };
      deepManifest = { dir, levels: i };
      break;
    }
    if (pkg === null && i < MAX_UP && lexists(path.join(dir, "package.json"))) pkg = { dir };
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (deepManifest) return { dir: deepManifest.dir, tooDeep: deepManifest.levels };
  return pkg;
}

/** The pack folder around a module root, or null. */
export function packDirOf(root) {
  return locatePackFolder(root)?.dir ?? null;
}

/** The name a folder identity uses: the pack folder's name, or for a bare `<x>/modules` root, `<x>`. */
function folderNameOf(dir, isRoot) {
  const base = path.basename(dir);
  return normalizeId(isRoot && base === "modules" ? path.basename(path.dirname(dir)) : base);
}

/** Classify a pack folder by its dodd.pack.yaml. Never throws. */
export function classifyPackFolder(dir) {
  const file = path.join(dir, PACK_MANIFEST_FILE);
  const damaged = (why) => ({ kind: "contract", dir, file, invalid: `${PACK_MANIFEST_FILE} ${why}` });
  let st;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    if (e.code === "ENOENT") return { kind: "legacy", dir, file: null, idSource: "folder", namingId: folderNameOf(dir, false) };
    return damaged(`cannot be inspected (${e.code ?? "error"})`);
  }
  if (!st.isFile()) return damaged("is not a regular file");
  if (st.size > MAX_DOCUMENT_BYTES) return damaged(`is larger than ${MAX_DOCUMENT_BYTES} bytes`);
  let raw;
  try {
    raw = YAML.parse(fs.readFileSync(file, "utf8"), { schema: "core", uniqueKeys: true });
  } catch (e) {
    return damaged(e.syscall ? `cannot be read (${e.code})` : `is not valid YAML: ${String(e.message).split("\n")[0]}`);
  }
  if (!isMapping(raw)) return damaged(raw === null || raw === undefined ? "is empty" : "is not a mapping");
  if (!Object.prototype.hasOwnProperty.call(raw, "schema")) {
    // A naming file has id, label and description. Anything that looks like a contract manifest without a
    // valid `schema` key is a damaged one, not a naming file.
    const contractish = Object.keys(raw).filter((k) => k.toLowerCase() === "schema" || CONTRACT_KEYS.has(k));
    if (contractish.length) return damaged(`has contract keys (${contractish.slice(0, 3).join(", ")}) but no \`schema: dodd.pack/1\` key`);
    const named = typeof raw.id === "string" && raw.id.trim();
    return { kind: "legacy", dir, file, idSource: named ? "naming" : "folder", namingId: named ? normalizeId(raw.id) : folderNameOf(dir, false) };
  }
  const parsed = parsePackManifest(raw);
  if (!parsed.ok) return { kind: "contract", dir, file, invalid: parsed.errors.slice(0, 3).map((e) => `${e.path}: ${e.message}`).join("; ") };
  return { kind: "contract", dir, file, manifest: parsed.manifest };
}

/**
 * Read only `packOverrides` from .dodd/machine.yaml: { ok, overrides } or { ok: false, message }.
 * A file that is absent, or that cannot hold the key, gives no overrides; the rest of the registry
 * is validated by its own readers.
 */
export function readPackOverrides(workspaceRoot) {
  const fail = (message) => ({ ok: false, overrides: {}, message });
  const file = path.join(workspaceRoot, MACHINE_FILE);
  let text;
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MAX_MACHINE_BYTES) return fail("The private machine registry must be a regular file within 256 KiB.");
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    return e.code === "ENOENT" ? { ok: true, overrides: {} } : fail("The private machine registry cannot be read.");
  }
  const mentions = /packOverrides/.test(text);
  let raw;
  try {
    raw = YAML.parse(text, { uniqueKeys: true });
  } catch {
    return mentions ? fail("The private machine registry is not valid YAML, and it names packOverrides.") : { ok: true, overrides: {} };
  }
  if (!isMapping(raw) || raw.packOverrides === undefined) {
    return mentions && !isMapping(raw) ? fail("The private machine registry is not a mapping, and it names packOverrides.") : { ok: true, overrides: {} };
  }
  if (!isMapping(raw.packOverrides)) return fail("packOverrides must map a pack id to { enabled: true | false }.");
  const overrides = {};
  for (const [id, v] of Object.entries(raw.packOverrides)) {
    if (!isValidPackId(id) || !isMapping(v) || Object.keys(v).some((k) => k !== "enabled") || typeof v.enabled !== "boolean") {
      return fail(`packOverrides.${isValidPackId(id) ? id : "<invalid id>"} must be { enabled: true | false }.`);
    }
    overrides[id] = { enabled: v.enabled };
  }
  return { ok: true, overrides };
}

/**
 * Runtime output skipped inside a job folder or a `files` folder (not one a `tool` lists): `*.log` files and `__pycache__` folders. Nothing
 * else is skipped; node_modules and dot-folders are code a job can load, so they are hashed (bundle dependencies to
 * keep a pack small). A file the job's config names in `exec.args` is hashed even when its name matches.
 */
export const IDENTITY_SKIPPED = Object.freeze({ files: ["*.log"], folders: ["__pycache__"] });
export const MAX_IDENTITY_FILES = 5000;

/** The files a job's config.yaml names in exec.args, as pack-relative paths inside its job folder. */
function execArgFiles(packDir, folder) {
  let config;
  try {
    config = YAML.parse(fs.readFileSync(path.join(packDir, folder, "config.yaml"), "utf8"));
  } catch {
    return [];
  }
  const args = Array.isArray(config?.exec?.args) ? config.exec.args : [];
  const out = [];
  for (const a of args) {
    if (typeof a !== "string" || !a || a.startsWith("-")) continue;
    const rel = path.posix.normalize(`${folder}/${a.replace(/\\/g, "/")}`);
    if (!rel.startsWith(`${folder}/`)) continue; // outside the job folder: list it in `files`
    try {
      if (fs.statSync(path.join(packDir, rel)).isFile()) out.push(rel);
    } catch {
      /* not a file in the pack */
    }
  }
  return out;
}

/**
 * What the installed identity covers, as pack-relative paths with "/" (so it is the same on every platform):
 * dodd.pack.yaml; each contribution's `entry`; every file in the folder of each `job` contribution's entry (its
 * config.yaml, script, prompt, node_modules, dot-folders...) except runtime output (IDENTITY_SKIPPED), plus the
 * files its config names in `exec.args`; and each contribution's `files` (a file, or every file in a folder). A
 * folder a `tool` contribution lists skips nothing: its *.log files and __pycache__ folders are covered too.
 * `dirs` are the folders walked, for callers that watch for added or removed files. `problem` is set, and the
 * identity cannot be computed, when the list passes `maxFiles` or a covered folder holds a link to a folder (which
 * is not followed): { code, path, message }.
 */
export function identityFiles(packDir, manifest, { maxFiles = MAX_IDENTITY_FILES } = {}) {
  const files = new Set([PACK_MANIFEST_FILE]);
  const dirs = new Set();
  let problem = null;
  const perDir = new Map();
  // `all`: a folder a `tool` contribution lists, where nothing is skipped (a handler can load a *.log
  // file or a __pycache__ entry as code); elsewhere runtime output (IDENTITY_SKIPPED) is skipped.
  const walk = (rel, all = false) => {
    dirs.add(rel);
    let entries;
    try {
      entries = fs.readdirSync(path.join(packDir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const child = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (all || !IDENTITY_SKIPPED.folders.includes(e.name)) walk(child, all);
      } else if (e.isSymbolicLink()) {
        let target = null;
        try {
          target = fs.statSync(path.join(packDir, child));
        } catch {
          /* dangling: listed, so reading it fails */
        }
        if (target?.isDirectory()) problem ??= { code: "linked-folder", path: child, message: `'${child}' links to a folder, which the identity does not follow; replace the link with the files` };
        else files.add(child);
      } else if (e.isFile() && (all || !e.name.endsWith(".log"))) {
        files.add(child);
        perDir.set(rel, (perDir.get(rel) ?? 0) + 1);
      }
    }
  };
  const addPath = (rel, all = false) => {
    const clean = rel.split("/").filter((x) => x && x !== ".").join("/");
    let st = null;
    try {
      st = fs.statSync(path.join(packDir, clean));
    } catch {
      /* missing: listed, so reading it fails and the identity is unverified */
    }
    if (st?.isDirectory()) walk(clean, all);
    else files.add(clean);
  };
  for (const c of manifest.contributions) {
    if (c.entry) {
      files.add(c.entry);
      if (c.type === "job") {
        const folder = c.entry.split("/").filter((x) => x && x !== ".").slice(0, -1).join("/");
        if (folder) {
          walk(folder);
          for (const f of execArgFiles(packDir, folder)) files.add(f);
        }
      }
    }
    for (const f of c.files ?? []) addPath(f, c.type === "tool");
  }
  if (!problem && files.size > maxFiles) {
    const [where, count] = [...perDir].sort((a, b) => b[1] - a[1])[0] ?? [".", files.size];
    problem = { code: "too-many-files", path: where, message: `the identity would cover ${files.size} files (more than ${maxFiles}); ${count} are in '${where}': bundle dependencies instead of shipping node_modules` };
  }
  return { files: [...files].sort(), dirs: [...dirs].sort(), problem };
}

/**
 * The identity a lock pins for an installed pack: sha256 and length over the files identityFiles lists, sorted by
 * path, each framed as "<path>\n<length>\n" + bytes + "\n". A manifest with no `job` contribution and no `files`
 * covers dodd.pack.yaml and its entries only, as before. The coverage is a floor, not proof: a file outside the
 * list (a skipped name, a dependency nothing lists) can change without changing the identity. Undefined when a
 * listed file is unreadable or the list is too long.
 */
export function installedIdentity(packDir, manifest) {
  const { files, problem } = identityFiles(packDir, manifest);
  if (problem) return undefined;
  const parts = [];
  try {
    for (const f of files) {
      const bytes = fs.readFileSync(path.join(packDir, f));
      parts.push(Buffer.from(`${f}\n${bytes.length}\n`), bytes, Buffer.from("\n"));
    }
  } catch {
    return undefined;
  }
  return artifactIdentityOf(Buffer.concat(parts));
}

/** Files whose change can change the gate's result, for callers that cache discovery. */
export function packGateFiles(workspaceRoot, moduleRoots) {
  const lockFile = path.join(workspaceRoot, LOCK_FILE_NAME);
  const files = [lockFile, path.join(workspaceRoot, MACHINE_FILE)];
  const locked = lexists(lockFile);
  for (const root of moduleRoots) {
    const dir = packDirOf(root);
    if (!dir) continue;
    files.push(path.join(dir, PACK_MANIFEST_FILE), path.join(dir, "package.json"));
    // With a lock, the pinned identity covers the files identityFiles lists; their folders are watched too, so an
    // added or removed file in a job folder is noticed.
    if (locked) {
      const c = classifyPackFolder(dir);
      for (const x of c.manifest?.contributions ?? []) if (x.entry) files.push(path.join(dir, x.entry));
      const covered = c.manifest ? identityFiles(dir, c.manifest) : null;
      for (const rel of [...(covered?.files ?? []), ...(covered?.dirs ?? [])]) files.push(path.join(dir, rel));
    }
  }
  return files;
}

/**
 * Every name a module goes by: its folder name and its manifest name (they differ when the manifest is wrong),
 * lower-cased, so recorded module names, held names and duplicates compare the way discovery and services see them.
 */
function namesOf(m) {
  return [m.name, ...(m.aliases ?? [])].filter((n) => typeof n === "string" && n).map((n) => n.toLowerCase());
}

/**
 * The names of the module in a module folder: the folder's own name and the `name` in its dodd.module.yaml (or the
 * pre-rename jarvis.module.yaml). Reads the manifest tolerantly: an unreadable or invalid one only has the folder name.
 */
export function moduleNamesOfFolder(moduleDir) {
  const names = [path.basename(moduleDir)];
  for (const f of ["dodd.module.yaml", "jarvis.module.yaml"]) {
    try {
      const raw = YAML.parse(fs.readFileSync(path.join(moduleDir, f), "utf8"));
      if (isMapping(raw) && typeof raw.name === "string" && raw.name.trim()) names.push(raw.name.trim());
      break;
    } catch (e) {
      if (e.code !== "ENOENT") break;
    }
  }
  return names;
}

/**
 * Decide which candidate modules may load. Input { workspaceRoot, coreRoot?, coreVersion, platform?,
 * capabilities?, lockFile?, modules: [{ name, root, aliases? }] } with every candidate, before module-name
 * de-duplication. `lockFile` replaces <workspaceRoot>/dodd.packs.lock.json, so the updater can check a candidate lock;
 * a relative one is resolved against workspaceRoot, and a missing one is `lock-invalid`. Trusted callers only: never
 * pass a path taken from a request, a configuration value or a pack.
 * Returns { decisions, folders, errors }: decisions[i] = { held, folder, reason? } for modules[i];
 * folders: every folder seen, as { dir, file, kind, id, idSource, version, state, reasons, held,
 * manifest?, contributions? }; errors: [{ job, configPath, message }].
 */
export function gatePacks({ workspaceRoot, coreRoot = null, coreVersion, platform = process.platform, capabilities = HOST_CAPABILITIES, lockFile = null, modules }) {
  const errors = [];
  const report = (job, configPath, message) => errors.push({ job, configPath, message });
  const byKey = new Map();
  const folderOfRoot = new Map();
  for (const m of modules) {
    const rootKey = folderKey(m.root);
    if (folderOfRoot.has(rootKey)) continue;
    let f;
    if (coreRoot && folderKey(m.root) === folderKey(path.join(coreRoot, "modules"))) f = byKey.get("core:") ?? { dir: coreRoot, file: null, kind: "core", id: "core", idSource: "core" };
    else {
      const loc = locatePackFolder(m.root);
      const dir = loc?.dir ?? null;
      const key = loc?.tooDeep ? `deep:${rootKey}` : dir ? folderKey(dir) : `root:${rootKey}`;
      f = byKey.get(key);
      if (!f) {
        if (loc?.tooDeep) {
          f = { dir, file: path.join(dir, PACK_MANIFEST_FILE), kind: "contract", id: path.basename(dir), idSource: "damaged",
            invalid: `the module root is ${loc.tooDeep} levels below its ${PACK_MANIFEST_FILE} (the limit is ${MAX_UP}), so it cannot be tied to that pack` };
        } else if (dir) {
          const c = classifyPackFolder(dir);
          f = c.kind === "legacy"
            ? { dir, file: c.file ?? path.join(dir, PACK_MANIFEST_FILE), kind: "legacy", id: c.namingId, idSource: c.idSource }
            : c.invalid
              ? { dir, file: c.file, kind: "contract", id: path.basename(dir), idSource: "damaged", invalid: c.invalid }
              : { dir, file: c.file, kind: "contract", id: c.manifest.id, idSource: "manifest", manifest: c.manifest };
        } else f = { dir: path.resolve(m.root), file: path.join(path.resolve(m.root), PACK_MANIFEST_FILE), kind: "unpacked", id: folderNameOf(m.root, true), idSource: "folder" };
        byKey.set(key, f);
      }
    }
    if (f.kind === "core") byKey.set("core:", f);
    folderOfRoot.set(rootKey, f);
  }
  const folders = [...new Set(byKey.values())];
  const hold = (f, state, reason, reportIt = true) => {
    if (f.held) return;
    Object.assign(f, { state, reasons: [reason], held: true });
    if (reportIt) report(`pack:${f.id}`, f.file, `${reason.message}; its modules are not loaded, and their configuration, state and history are kept`);
  };
  for (const f of folders) Object.assign(f, { state: f.kind === "contract" ? "active" : "legacy", reasons: [], held: false, version: f.manifest?.version ?? null });
  const core = folders.find((f) => f.kind === "core");
  if (core) core.state = "core";
  const packs = folders.filter((f) => f.kind !== "core");

  // Damaged manifests: no identity.
  for (const f of packs.filter((x) => x.idSource === "damaged")) hold(f, "broken", { code: "invalid-manifest", message: `pack manifest is invalid (${f.invalid})` });

  // Workspace-wide evidence of contract packs.
  // A relative `lockFile` is inside the workspace, never the process's cwd. A named lock that is missing is invalid,
  // not "no lock": a candidate that was never written must not let every pack run unpinned.
  const lockPath = lockFile ? path.resolve(workspaceRoot, lockFile) : path.join(workspaceRoot, LOCK_FILE_NAME);
  let lock = readPacksLockFile(lockPath);
  if (lockFile && lock.missing) lock = { ok: false, errors: [{ path: "$", code: "missing-file", message: "the lock file named by lockFile does not exist" }] };
  const ov = readPackOverrides(workspaceRoot);
  if (!lock.ok || !ov.ok) {
    const reason = !lock.ok
      ? { code: "lock-invalid", message: `${LOCK_FILE_NAME} is invalid: ${lock.errors.slice(0, 3).map((e) => `${e.path}: ${e.message}`).join("; ")}` }
      : { code: "overrides-unreadable", message: ov.message };
    report(!lock.ok ? "packs:lock" : "packs:overrides", !lock.ok ? lockPath : path.join(workspaceRoot, MACHINE_FILE),
      `${reason.message} Pack identity cannot be checked, so no pack folder is loaded.`);
    for (const f of packs) hold(f, "broken", reason, false);
  }
  // Evidence of a contract pack: a lock entry, or an override that turns a pack off. An override that turns
  // a pack on restricts nothing, so it is not evidence.
  // A /2 entry's `modules` is the pack's full module set (`exact`); a /1 entry's list may be absent or partial.
  const evidence = new Map(); // id -> { where, modules, exact? }
  const exact = lock.ok && lock.lock.schema !== "dodd.packs.lock/1";
  if (lock.ok && !lock.missing) for (const [id, e] of lock.lock.packs) evidence.set(id, { where: `pinned in ${LOCK_FILE_NAME}`, modules: e.modules ?? null, exact });
  if (ov.ok) for (const [id, o] of Object.entries(ov.overrides)) if (o.enabled === false && !evidence.has(id)) evidence.set(id, { where: "turned off in packOverrides", modules: null, override: true });
  const moduleNamesOf = new Map();
  for (const m of modules) {
    const f = folderOfRoot.get(folderKey(m.root));
    const set = moduleNamesOf.get(f) ?? new Set();
    for (const n of namesOf(m)) set.add(n);
    moduleNamesOf.set(f, set);
  }

  // Claims: a manifest or naming-file id. Every folder claiming an id another folder claims is held.
  const claims = new Map();
  for (const f of packs.filter((x) => x.idSource === "manifest" || x.idSource === "naming")) claims.set(f.id, [...(claims.get(f.id) ?? []), f]);
  for (const [id, group] of claims) {
    if (group.length > 1) for (const f of group) hold(f, "broken", { code: "duplicate-pack", message: `duplicate pack id '${id}': claimed by ${group.length} folders` });
  }
  const contractIds = new Set(packs.filter((x) => x.idSource === "manifest").map((x) => x.id));
  // A naming file or folder name equal to a contract or evidenced id: a lost manifest or a stale copy.
  for (const f of packs.filter((x) => x.idSource === "naming" || x.idSource === "folder")) {
    if (evidence.has(f.id)) hold(f, "broken", { code: "contract-manifest-missing", message: `pack '${f.id}' is ${evidence.get(f.id).where}, but its folder has no ${PACK_MANIFEST_FILE} contract manifest` });
    else if (contractIds.has(f.id)) hold(f, "broken", { code: "identity-conflict", message: `folder identity '${f.id}' is also the id of an installed contract pack` });
  }
  // An evidenced id that no manifest or naming file claims. Its pack may be installed on another machine
  // (the lock is shared), or its folder may have lost the manifest. The lock records the module names a
  // pack contributes: a folder holding one of them could be it, and only that folder is held. With nothing
  // recorded to go on, every folder whose identity is only its name is held (fail closed).
  const notes = [];
  const broad = [];
  const looseFolders = packs.filter((x) => (x.idSource === "folder" || x.idSource === "naming") && !x.held);
  for (const id of [...evidence.keys()].filter((i) => !claims.has(i)).sort()) {
    const ev = evidence.get(id);
    // A leftover "off" override (the pack's moduleRoots line was removed) and no manifest-less folder that
    // could be that pack: nothing is uncertain and nothing needs holding. Say which key to delete. Not when a
    // folder, held or not, carries that id (a lost or damaged manifest): deleting the key would bring it back.
    if (!ev.modules?.length && ev.override && !packs.some((f) => f.id === id) && !looseFolders.some((f) => f.idSource === "folder")) {
      notes.push({ id, kind: "stale-override", message: `'${id}' is not installed here, but packOverrides.${id} (turned off) is still in ${MACHINE_FILE}: delete that key` });
      continue;
    }
    // A /2 pin with `modules: []` that no folder claims: there is no module a folder could hold for it, so nothing is held.
    if (ev.exact && ev.modules?.length === 0) {
      notes.push({ id, message: `'${id}' (${ev.where}) is not installed here; it contributes no modules` });
      continue;
    }
    if (!ev.modules?.length) {
      broad.push(id);
      continue;
    }
    const hits = looseFolders.filter((f) => ev.modules.some((n) => moduleNamesOf.get(f)?.has(n.toLowerCase())));
    for (const f of hits) {
      hold(f, "broken", { code: "identity-uncertain", message: `this folder holds a module that ${LOCK_FILE_NAME} records for '${id}', but no folder declares '${id}'` });
    }
    if (!hits.length) notes.push({ id, message: `'${id}' (${ev.where}) is not installed here: no folder holds its modules (${ev.modules.join(", ")})` });
  }
  if (broad.length) {
    const named = broad.map((id) => `'${id}' (${evidence.get(id).where})`).join(", ");
    report("packs:identity", lock.ok && !lock.missing ? lockPath : path.join(workspaceRoot, MACHINE_FILE),
      `no installed pack folder declares ${named}, and nothing records where its modules are; folders without a pack manifest are not loaded until its manifest is restored or the entry is removed`);
    for (const f of packs.filter((x) => x.idSource === "folder")) {
      hold(f, "broken", { code: "identity-uncertain", message: `this folder has no pack manifest, and ${named} is not declared by any folder` }, false);
    }
  }

  // Contract packs still standing: resolve against the host, lock and overrides.
  const valid = packs.filter((f) => f.idSource === "manifest" && !f.held);
  if (valid.length) {
    const resolved = resolvePacks({
      host: { coreVersion: coreVersion ?? "", platform, capabilities: [...capabilities] },
      installed: valid.map((f) => {
        const enabled = ov.overrides[f.manifest.id]?.enabled;
        const artifact = lock.missing ? undefined : installedIdentity(f.dir, f.manifest);
        // Consumers binding authority must use the bytes this gate checked against the lock.
        if (artifact) f.artifact = artifact;
        return {
          manifest: f.manifest,
          ...(artifact ? { artifact } : {}),
          ...(enabled === undefined ? {} : { enabled }),
        };
      }),
      lock: lock.missing ? null : lock.lock,
    });
    for (const f of valid) {
      const r = resolved.packs.get(f.manifest.id);
      Object.assign(f, { state: r.state, reasons: r.reasons, held: r.state !== "active", contributions: r.contributions });
      if (r.state === "incompatible" || r.state === "broken") {
        const why = r.reasons.some((x) => x.code === "artifact-unverified") ? identityFiles(f.dir, f.manifest).problem : null;
        report(`pack:${r.id}`, f.file,
          `pack '${r.id}' is ${r.state} (${r.reasons.map((x) => x.code).join(", ")}): ${r.reasons.map((x) => x.message).join("; ")}${why ? ` (${why.message})` : ""}; its modules are not loaded, and their configuration, state and history are kept`);
      }
    }
  }

  // Module names of held folders are held everywhere else too (a copy of a held pack's module).
  const heldNames = new Map();
  modules.forEach((m) => {
    const f = folderOfRoot.get(folderKey(m.root));
    if (f.held) for (const n of namesOf(m)) if (!heldNames.has(n)) heldNames.set(n, f);
  });
  const decisions = modules.map((m) => {
    const folder = folderOfRoot.get(folderKey(m.root));
    if (folder.held) return { held: true, folder, reason: folder.reasons[0] };
    const owner = folder.kind === "core" ? undefined : namesOf(m).map((n) => heldNames.get(n)).find(Boolean);
    if (owner) {
      const reason = { code: "module-name-held", message: `module '${m.name}' also belongs to held pack '${owner.id}'` };
      report(`module:${m.name}`, path.join(path.resolve(m.root), m.name), `${reason.message}; this copy is not loaded`);
      return { held: true, folder, reason };
    }
    return { held: false, folder };
  });
  return { decisions, folders, errors, notes };
}
