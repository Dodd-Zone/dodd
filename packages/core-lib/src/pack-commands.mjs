// Pack CLI commands (v0.50 pack host): the `command` contribution.
//
// A contract pack declares a command in dodd.pack.yaml:
//
//   contributions:
//     - { id: fx-echo, type: command, entry: dist/fx-echo.mjs }
//
// The contribution id is the command name; `entry` is a Node script inside the
// pack, run with the arguments after the name. A command exists only while the
// gate (pack-gate.mjs) reports its pack active and the contribution itself is
// active (an optional dependency it `needs` is present). A held, disabled,
// incompatible or broken pack has no commands. Because `entry` is a contribution
// entry, a lock's installed identity covers the command file.
//
// resolvePackCommand answers one name; runPackCommand runs it with
// DODD_CORE_ROOT, DODD_WORKSPACE_ROOT (and DODD_HOME) and DODD_PACK_ROOT set,
// inheriting stdio, and returns its exit code. Two active packs declaring the
// same command name is a conflict: neither runs. A pack is found through its
// module roots (moduleRoots), as for every other contribution.
// Selftest: node packages/core-lib/src/pack-commands.selftest.mjs

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseSimpleYaml } from "./models.mjs";
import { gatePacks } from "./pack-gate.mjs";

const MODULE_MANIFESTS = ["dodd.module.yaml", "jarvis.module.yaml"];
const CONFIG_FILES = ["dodd.config.yaml", "jarvis.config.yaml"];

/** The module roots discovery uses: the core's own `modules/` and the workspace's `moduleRoots`. */
export function moduleRootsOf(workspaceRoot, coreRoot) {
  const roots = coreRoot ? [path.join(coreRoot, "modules")] : [];
  for (const name of CONFIG_FILES) {
    const file = path.join(workspaceRoot, name);
    if (!fs.existsSync(file)) continue;
    try {
      const cfg = parseSimpleYaml(fs.readFileSync(file, "utf8"));
      if (Array.isArray(cfg?.moduleRoots)) {
        for (const r of cfg.moduleRoots) if (typeof r === "string" && r.trim()) roots.push(path.resolve(workspaceRoot, r.trim()));
      }
    } catch {
      // a malformed config declares no roots
    }
    break;
  }
  return [...new Set(roots)].filter((r) => fs.existsSync(r));
}

/** Every module folder under the roots, as the gate takes them. */
export function moduleCandidates(roots) {
  const out = [];
  for (const root of roots) {
    let entries = [];
    try {
      entries = fs.readdirSync(root).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const dir = path.join(root, entry);
      const mf = MODULE_MANIFESTS.map((n) => path.join(dir, n)).find((p) => fs.existsSync(p));
      if (!mf) continue;
      let name = entry;
      try {
        const m = parseSimpleYaml(fs.readFileSync(mf, "utf8"));
        if (typeof m?.name === "string" && m.name.trim()) name = m.name.trim();
      } catch {
        // the gate decides about a module that does not parse
      }
      out.push({ name: entry, root, aliases: name === entry ? [] : [name] });
    }
  }
  return out;
}

/**
 * Every command the installed packs declare, with its state.
 * Returns { commands: [{ name, pack, packDir, file, state, reason }], errors } where `state` is
 * "active" or "off" and `reason` says why a command is off (the pack's or the contribution's reason).
 */
export function listPackCommands({ workspaceRoot, coreRoot = null, coreVersion = null, moduleRoots = null }) {
  const roots = moduleRoots ?? moduleRootsOf(workspaceRoot, coreRoot);
  const modules = moduleCandidates(roots);
  if (!modules.length) return { commands: [], packs: [], errors: [] };
  const version = coreVersion ?? readCoreVersion(coreRoot);
  const { decisions, errors } = gatePacks({ workspaceRoot, coreRoot, coreVersion: version, modules });
  const commands = [];
  const packs = [];
  const seen = new Set();
  for (const { folder } of decisions) {
    if (!folder || folder.kind === "core" || seen.has(folder)) continue;
    seen.add(folder);
    packs.push({ id: folder.id, dir: folder.dir, kind: folder.kind, state: folder.state, held: !!folder.held, reason: folder.reasons?.[0] ?? null });
    if (folder.kind !== "contract" || !folder.manifest) continue;
    for (const c of folder.manifest.contributions) {
      if (c.type !== "command") continue;
      const file = c.entry ? path.resolve(folder.dir, c.entry) : null;
      const contribution = folder.contributions?.get(c.id);
      let state = "active";
      let reason = null;
      if (folder.held) {
        state = "off";
        reason = folder.reasons?.[0] ?? { code: folder.state, message: `pack '${folder.id}' is ${folder.state}` };
      } else if (contribution && contribution.state !== "active") {
        state = "off";
        reason = contribution.reason ?? { code: "disabled", message: `command '${c.id}' is off` };
      } else if (!file || !isFileInside(file, folder.dir)) {
        state = "off";
        reason = { code: "entry-missing", message: `command '${c.id}' names no runnable file inside pack '${folder.id}'` };
      }
      commands.push({ name: c.id, pack: folder.id, packDir: folder.dir, file, state, reason });
    }
  }
  return { commands, packs, errors };
}

/** Whether a pack folder is the expected pack: its id, or a folder named after it (a damaged manifest has no id). */
function isPack(p, pack) {
  const folder = path.basename(p.dir).toLowerCase();
  return p.id === pack || folder === pack || folder === `dodd-pack-${pack}`;
}

/**
 * The command `name`: { ok: true, command } when exactly one active pack provides it; otherwise
 * { ok: false, code, message, declared } with code "not-installed" (no pack declares it),
 * "off" (declared, but every declaring pack or contribution is off) or "conflict" (more than one
 * active pack declares it). `declared` is true when any pack declares the name.
 *
 * `pack` names the only pack that may provide it (a core command name such as `wt`): the same
 * name from another pack is never run. A held folder of that pack (a damaged manifest included,
 * matched by its id or its folder name) counts as declared and off, so a caller does not fall back.
 */
export function resolvePackCommand({ name, pack = null, ...opts }) {
  const { commands, packs } = listPackCommands(opts);
  const all = commands.filter((c) => c.name === name);
  const named = pack ? all.filter((c) => c.pack === pack) : all;
  const foreign = all.filter((c) => !named.includes(c));
  const ignored = foreign.length ? `; ${foreign.map((c) => `pack '${c.pack}'`).join(", ")} also declares '${name}', which only pack '${pack}' may provide` : "";
  const active = named.filter((c) => c.state === "active");
  if (active.length === 1) return { ok: true, command: active[0] };
  if (active.length > 1) {
    return { ok: false, code: "conflict", declared: true, message: `command '${name}' is declared by more than one active pack (${active.map((c) => c.pack).join(", ")}); turn one off` };
  }
  if (named.length) {
    return { ok: false, code: "off", declared: true, message: named.map((c) => `pack '${c.pack}': ${c.reason?.message ?? "off"}`).join("; ") + ignored };
  }
  const held = pack ? packs.find((p) => p.held && isPack(p, pack)) : null;
  if (held) {
    return { ok: false, code: "off", declared: true, message: `pack '${pack}' is installed but held: ${held.reason?.message ?? "its identity is uncertain"}${ignored}` };
  }
  return { ok: false, code: "not-installed", declared: false, message: `no installed pack provides the command '${name}'${ignored}` };
}

/** Run a resolved command with the pack environment; returns its exit code. */
export function runPackCommand(command, args, { workspaceRoot, coreRoot, env = process.env, stdio = "inherit" } = {}) {
  const r = spawnSync(process.execPath, [command.file, ...args], {
    stdio,
    env: {
      ...env,
      DODD_CORE_ROOT: coreRoot,
      DODD_WORKSPACE_ROOT: workspaceRoot,
      DODD_HOME: workspaceRoot,
      DODD_PACK_ROOT: command.packDir,
    },
    windowsHide: true,
  });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

export function readCoreVersion(coreRoot) {
  if (!coreRoot) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(coreRoot, "package.json"), "utf8")).version ?? null;
  } catch {
    return null;
  }
}

/** Whether `file` resolves (links followed) to a regular file strictly inside `dir`. */
export function isFileInside(file, dir) {
  try {
    const real = fs.realpathSync.native(file);
    const root = fs.realpathSync.native(dir);
    const rel = path.relative(root, real);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel) && fs.statSync(real).isFile();
  } catch {
    return false;
  }
}
