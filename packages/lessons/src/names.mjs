// Workspace paths for dependency-free hooks.
import fs from "node:fs";
import path from "node:path";

export function stateDirOf(ws) {
  return path.join(ws, ".dodd");
}

export function hasWorkspaceConfig(dir) {
  return fs.existsSync(path.join(dir, "dodd.config.yaml"));
}
