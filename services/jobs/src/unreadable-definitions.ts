// Which places of job definitions can't be looked at. Discovery asks with existsSync, which also says "no" to "not
// allowed", so a folder without rights takes its jobs out of the list without a word. Discovery stays as it is (the
// scheduler, the updater and the pack check act on its answer); this walks the same places and only counts.

import { lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { isVolumeFolder } from "@dodd/core-lib";
import { jobSources } from "./discover.ts";

/** What stands at a path. "nothing" only when nothing is there: a refusal, a file in the way or a link that leads
 *  nowhere is "hidden". */
export function standsAt(path: string): "folder" | "file" | "nothing" | "hidden" {
  try {
    return statSync(path).isDirectory() ? "folder" : "file";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return "hidden";
    try {
      lstatSync(path); // the link itself
      return "hidden";
    } catch (at) {
      return (at as NodeJS.ErrnoException).code === "ENOENT" ? "nothing" : "hidden";
    }
  }
}

/** Takes what discoverJobDefinitions takes. Never throws. */
export function unreadableDefinitions(repoRoot: string, workspaceRoot?: string, workspaceConfigPath?: string): number {
  let count = 0;
  /** The entries of a folder that holds definitions. `wanted`: the folder was named, so it has to be there. */
  const inside = (dir: string, wanted = false): string[] => {
    const at = standsAt(dir);
    if (at === "folder") {
      try {
        return readdirSync(dir).filter((entry) => !isVolumeFolder(entry));
      } catch {
        count++;
      }
    } else if (at !== "nothing" || wanted) count++;
    return [];
  };
  // A file among the folders is a stray file, not a module or a job.
  const jobs = (dir: string) => {
    for (const entry of inside(dir)) {
      const job = join(dir, entry);
      const at = standsAt(job);
      if (at === "hidden" || (at === "folder" && standsAt(join(job, "config.yaml")) === "hidden")) count++;
    }
  };
  try {
    const { moduleRoots, legacyJobDirs = [] } = jobSources(repoRoot, workspaceRoot, workspaceConfigPath);
    // The first root is the core's own modules/; the rest are named in the settings.
    moduleRoots.forEach((root, index) => {
      for (const entry of inside(root, index > 0)) {
        const dir = join(root, entry);
        const at = standsAt(dir);
        const manifest = at === "folder" ? standsAt(join(dir, "dodd.module.yaml")) : null;
        if (at === "hidden" || manifest === "hidden") count++;
        if (manifest === "file") jobs(join(dir, "jobs"));
      }
    });
    for (const dir of legacyJobDirs) jobs(dir);
  } catch {
    count++;
  }
  return count;
}
