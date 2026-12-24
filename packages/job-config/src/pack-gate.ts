// Pack host gate in module discovery (v0.50 package 2.4, runtime slice).
//
// The decision (pack folder identity, duplicates, lock, private override, resolution, held module
// names) lives in @dodd/core-lib/pack-gate, shared with ops/scripts/pack-services.mjs and the Antigravity
// plugin sync. This adapter applies it in two steps:
//   gateCandidates      every module folder, BEFORE listModules drops any for requires.core, a parse error or a
//                       name mismatch, so a module the lock records is seen even when discovery would skip it;
//   applyContributionGate  after discovery, in an active contract pack a module's provider, startup, jobs, pages
//                       and services load only when the manifest declares them as active contributions.
//
// Selftests (from packages/job-config): node --import tsx src/pack-gate.selftest.ts, src/pack-identity.selftest.ts,
// src/pack-acceptance.selftest.ts

import fs from "node:fs";
import path from "node:path";
import { isVolumeFolder, manifestFileOf } from "@dodd/core-lib";
import { applyModuleParts, mapModuleParts } from "@dodd/core-lib/pack-contributions";
import { folderKey, gatePacks, type GateError, type PackFolder } from "@dodd/core-lib/pack-gate";
import type { PackState, Reason } from "@dodd/core-lib/pack-host";
import type { JobConfigError } from "./load.ts";
import type { ModuleInfo } from "./modules.ts";

export { HOST_CAPABILITIES, PACK_MANIFEST_FILE, installedIdentity, moduleNamesOfFolder, packGateFiles } from "@dodd/core-lib/pack-gate";

export interface PackStatus {
  id: string;
  version: string | null;
  dir: string;
  state: PackState | "legacy";
  reasons: Reason[];
  /** Module names found for the pack folder. */
  modules: string[];
  /** How the pack's id was found: from a contract manifest, a naming file, the folder name, or a damaged manifest. */
  idSource: PackFolder["idSource"];
}

/** Not an error: a lock entry for a pack that is not installed on this machine. */
export interface PackNote { id: string; message: string; /** A `packOverrides` entry that outlived its pack: doctor warns about it. */ kind?: "stale-override" }

export interface PackGateOptions {
  workspaceRoot: string;
  coreRoot?: string | null;
  coreVersion?: string | null;
  platform?: string;
  capabilities?: readonly string[];
  /** A lock file read instead of the workspace's (the updater's candidate lock); see gatePacks. */
  lockFile?: string | null;
}

/** A module folder before discovery has looked inside it. `aliases` are the other names it goes by (its manifest name). */
export interface GateCandidate { name: string; root: string; dir: string; aliases?: string[] }

export interface GateResult {
  /** Whether a module folder's pack holds it, by module folder. */
  byDir: Map<string, { held: boolean; folder: PackFolder }>;
  errors: GateError[];
  notes: PackNote[];
  packs: PackStatus[];
}

/** Decide, for every module folder, whether its pack lets it load. Never throws on bad input. */
export function gateCandidates(candidates: GateCandidate[], opts: PackGateOptions): GateResult {
  if (!candidates.length) return { byDir: new Map(), errors: [], notes: [], packs: [] };
  const { decisions, folders, errors, notes } = gatePacks({
    ...opts,
    modules: candidates.map((c) => ({ name: c.name, root: c.root, aliases: c.aliases })),
  });
  const byDir = new Map<string, { held: boolean; folder: PackFolder }>();
  candidates.forEach((c, i) => byDir.set(folderKey(c.dir), { held: decisions[i].held, folder: decisions[i].folder }));
  const packs: PackStatus[] = folders
    .filter((f) => f.kind === "contract" || f.held)
    .map((f) => ({
      id: f.id, version: f.version, dir: f.dir, state: f.state as PackStatus["state"], reasons: f.reasons, idSource: f.idSource,
      modules: candidates.filter((_, i) => decisions[i].folder === f).map((c) => c.name),
    }));
  return { byDir, errors, notes, packs };
}

/** The job folders (with a config.yaml) under a module's jobs/ folder. */
function jobFolders(moduleDir: string): string[] {
  const dir = path.join(moduleDir, "jobs");
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      // statSync follows links, as discoverJobs does, so a job folder reached through a junction or symlink is mapped too.
      .filter((d) => {
        if (isVolumeFolder(d.name)) return false;
        try {
          return fs.statSync(path.join(dir, d.name)).isDirectory() && fs.existsSync(path.join(dir, d.name, "config.yaml"));
        } catch {
          return false; // a dangling link
        }
      })
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * In an active contract pack, keep only the module parts the manifest declares as active contributions
 * (@dodd/core-lib/pack-contributions): dashboardProvider, dashboardStartup, pages and services leave the manifest,
 * and `jobs` lists the job folders that may load. Modules outside contract packs pass unchanged.
 */
export function applyContributionGate(modules: ModuleInfo[], gate: GateResult): { modules: ModuleInfo[]; errors: JobConfigError[]; notes: PackNote[] } {
  const errors: JobConfigError[] = [];
  const notes: PackNote[] = [];
  const kept: ModuleInfo[] = [];
  for (const m of modules) {
    const decision = gate.byDir.get(folderKey(m.dir));
    const f = decision?.folder;
    if (!f || decision?.held || f.kind !== "contract") {
      kept.push(m);
      continue;
    }
    const mapping = mapModuleParts({ folder: f, moduleDir: m.dir, manifestFile: manifestFileOf(m.dir).path, manifest: m.manifest, jobs: jobFolders(m.dir) });
    for (const p of mapping.problems) {
      // A part switched off because an optional dependency is missing is the pack working as declared: a note,
      // not an error. Everything else is a declaration problem, one error per part (a key per part, so a
      // listing keyed by job shows each of them).
      if (/optional-dependency/.test(p.code)) {
        notes.push({ id: f.id, message: `module '${m.name}': ${p.part} is off: ${p.reason ?? "an optional pack it needs is unavailable"}` });
      } else errors.push({ job: `module:${m.name} ${p.part}`, configPath: f.file!, message: p.message, part: true });
    }
    kept.push({ ...m, manifest: applyModuleParts(m.manifest, mapping), jobs: mapping.jobs });
  }
  return { modules: kept, errors, notes };
}

/** Keep the loaded modules the gate allows. For callers that already hold a ModuleInfo list. */
export function gateModules(modules: ModuleInfo[], opts: PackGateOptions): { modules: ModuleInfo[]; errors: JobConfigError[]; packs: PackStatus[]; notes: PackNote[] } {
  const gate = gateCandidates(modules.map((m) => ({ name: m.name, root: m.root, dir: m.dir })), opts);
  const allowed = modules.filter((m) => !gate.byDir.get(folderKey(m.dir))?.held);
  const parts = applyContributionGate(allowed, gate);
  return { modules: parts.modules, errors: [...gate.errors, ...parts.errors], packs: gate.packs, notes: [...gate.notes, ...parts.notes] };
}
