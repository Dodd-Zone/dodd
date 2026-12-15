// Old names from before the Jarvis -> Dodd rename (core 0.2.0). Remove in 0.5.0 (moved from 0.4.0: the personal install migrates after 0.4.0).
// Twin of packages/core-lib/src/legacy-names.ts for this dependency-free package
// (the plugin hooks import it with no build step); keep them in step.
import fs from "node:fs";
import path from "node:path";

/** Copy every JARVIS_* variable to its DODD_* name when that is unset. */
export function aliasLegacyEnv(env = process.env) {
  for (const [key, value] of Object.entries(env)) {
    if (!key.toUpperCase().startsWith("JARVIS_") || value === undefined) continue;
    const name = "DODD_" + key.slice("JARVIS_".length);
    if (env[name] === undefined) env[name] = value;
  }
}

/** <ws>/.dodd, or <ws>/.jarvis while only the old folder exists. */
export function stateDirOf(ws) {
  const next = path.join(ws, ".dodd");
  const old = path.join(ws, ".jarvis");
  return !fs.existsSync(next) && fs.existsSync(old) ? old : next;
}

/** True when the folder has a workspace config under the new or the old name. */
export function hasWorkspaceConfig(dir) {
  return fs.existsSync(path.join(dir, "dodd.config.yaml")) || fs.existsSync(path.join(dir, "jarvis.config.yaml"));
}
