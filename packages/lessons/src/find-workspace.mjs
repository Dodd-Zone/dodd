// Which folder is the workspace. On its own with no heavy imports: the stop check and the model
// advisor need only this, so a damaged lesson module cannot switch them off.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasWorkspaceConfig } from "./names.mjs";

/** The core checkout: packages/lessons/src -> <core>. */
export const CORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** The workspace root: DODD_HOME when it holds
 *  content/, else the nearest folder above `cwd` with both a workspace config
 *  (dodd.config.yaml) and content/. Null when there is none. */
export function findWorkspace(cwd, env = process.env) {
  const isWorkspace = (dir) => {
    try {
      return fs.statSync(path.join(dir, "content")).isDirectory();
    } catch {
      return false;
    }
  };
  const homeVar = env.DODD_HOME;
  if (homeVar) {
    const home = path.resolve(homeVar);
    // The core checkout is never a workspace (the MCP server applies the same rule).
    if (isWorkspace(home) && path.relative(CORE_ROOT, home) !== "") return home;
  }
  let dir = cwd ? path.resolve(cwd) : null;
  while (dir) {
    if (hasWorkspaceConfig(dir) && isWorkspace(dir) && path.relative(CORE_ROOT, dir) !== "") return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}
