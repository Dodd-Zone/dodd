// Workspace paths. Keep the existing package export for callers of these helpers.
import { existsSync } from "node:fs";
import { join } from "node:path";

export function stateDirOf(root: string): string {
  return join(root, ".dodd");
}

export function configFileOf(root: string): string {
  return join(root, "dodd.config.yaml");
}

export function manifestFileOf(dir: string): { path: string; exists: boolean } {
  const path = join(dir, "dodd.module.yaml");
  return { path, exists: existsSync(path) };
}
