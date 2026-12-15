// Old names from before the Jarvis -> Dodd rename (core 0.2.0). Remove in 0.5.0 (moved from 0.4.0: the personal install migrates after 0.4.0).
//
// Every lookup prefers the new name and falls back to the old one, so a
// workspace or an environment that has not been migrated yet keeps working.
// None of these ever creates the new name next to an existing old one: two
// state folders (two lockfiles) or two config files would split state between
// old and new code.
//
// Plain-JS twins: ops/scripts/lib/legacy-names.mjs and
// packages/lessons/src/names.mjs (they cannot import TS); keep the three in step.

import { existsSync } from "node:fs";
import { join } from "node:path";

const OLD_ENV = "JARVIS_";
const NEW_ENV = "DODD_";

/** Copy every JARVIS_* variable to its DODD_* name when that is unset. Call once
 *  at a process entry point, before anything reads the environment. */
export function aliasLegacyEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const [key, value] of Object.entries(env)) {
    if (!key.toUpperCase().startsWith(OLD_ENV) || value === undefined) continue;
    const name = NEW_ENV + key.slice(OLD_ENV.length);
    if (env[name] === undefined) env[name] = value;
  }
}

/** A child-process environment that also carries the old JARVIS_* name of every
 *  DODD_* variable, for scripts in packs not yet renamed. */
export function withLegacyEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const [key, value] of Object.entries(env)) {
    if (!key.toUpperCase().startsWith(NEW_ENV) || value === undefined) continue;
    const old = OLD_ENV + key.slice(NEW_ENV.length);
    if (out[old] === undefined) out[old] = value;
  }
  return out;
}

/** <root>/.dodd, or <root>/.jarvis while only the old folder exists. */
export function stateDirOf(root: string): string {
  const next = join(root, ".dodd");
  const old = join(root, ".jarvis");
  return !existsSync(next) && existsSync(old) ? old : next;
}

/** <root>/dodd.config.yaml, or <root>/jarvis.config.yaml while only that exists.
 *  Reads and writes both go through this, so a write never creates a second file. */
export function configFileOf(root: string): string {
  const next = join(root, "dodd.config.yaml");
  const old = join(root, "jarvis.config.yaml");
  return !existsSync(next) && existsSync(old) ? old : next;
}

/** A module folder's manifest: dodd.module.yaml or the old jarvis.module.yaml.
 *  `both` is true when the folder has the two, which is an error to report. */
export function manifestFileOf(dir: string): { path: string; exists: boolean; both: boolean } {
  const next = join(dir, "dodd.module.yaml");
  const old = join(dir, "jarvis.module.yaml");
  const hasNext = existsSync(next);
  const hasOld = existsSync(old);
  return { path: hasNext || !hasOld ? next : old, exists: hasNext || hasOld, both: hasNext && hasOld };
}
