import fs from "node:fs";
import path from "node:path";
import * as moduleBuiltin from "node:module";
import { coreVersion } from "@dodd/core-lib";
import { childEnv, moduleNeeds, settingsNotes } from "@dodd/core-lib/child-process";
import { jobSources, listModules } from "@dodd/jobs";

const requireExtension: NodeJS.Require = Reflect.get(moduleBuiltin, "createRequire")(import.meta.url);
const ran = new Set<string>();

export function startDashboardExtensions(coreRoot: string, workspace: string, port: number) {
  const { moduleRoots } = jobSources(coreRoot, workspace);
  const { modules } = listModules(moduleRoots, { coreVersion: coreVersion(coreRoot), workspaceRoot: workspace, coreRoot });
  for (const module of modules) {
    const startup = module.manifest.dashboardStartup;
    if (!startup || ran.has(module.name)) continue;
    try {
      const root = fs.realpathSync(module.dir);
      const entry = fs.realpathSync(path.resolve(root, startup.entry));
      if (!entry.startsWith(root + path.sep) || path.extname(entry) !== ".cjs") {
        throw new Error("Startup entry must be a .cjs file inside its module.");
      }
      const extension = requireExtension(entry);
      if (typeof extension.startDashboard !== "function") {
        throw new Error("Startup entry must export startDashboard.");
      }
      ran.add(module.name);
      const made = childEnv({ needs: moduleNeeds(module.dir) });
      for (const line of settingsNotes(`the extension ${module.name}`, made)) console.warn(`[dodd] ${line}`);
      const outcome = extension.startDashboard({
        coreRoot, workspace, port, moduleRoot: root, node: process.execPath,
        platform: process.platform, env: made.env,
      });
      void Promise.resolve(outcome).catch(error => {
        ran.delete(module.name);
        console.error(`[dodd] dashboard extension ${module.name} failed to start:`, error);
      });
    } catch (error) {
      ran.delete(module.name);
      console.error(`[dodd] dashboard extension ${module.name} failed to start:`, error);
    }
  }
}
