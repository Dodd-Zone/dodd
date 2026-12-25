// Where the modules lie. Plain ESM without dependencies: the launchers load it before an install.
import fs from "node:fs";
import path from "node:path";
import { parseSimpleYaml } from "./models.mjs";

/** The module roots discovery uses: the core's own `modules/` and the workspace's `moduleRoots`. */
export function moduleRootsOf(workspaceRoot, coreRoot) {
  const roots = coreRoot ? [path.join(coreRoot, "modules")] : [];
  const file = path.join(workspaceRoot, "dodd.config.yaml");
  if (fs.existsSync(file)) {
    try {
      const cfg = parseSimpleYaml(fs.readFileSync(file, "utf8"));
      if (Array.isArray(cfg?.moduleRoots)) {
        for (const r of cfg.moduleRoots) if (typeof r === "string" && r.trim()) roots.push(path.resolve(workspaceRoot, r.trim()));
      }
    } catch {
      // a malformed config declares no roots
    }
  }
  return [...new Set(roots)].filter((r) => fs.existsSync(r));
}
