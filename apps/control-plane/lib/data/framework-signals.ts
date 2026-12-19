import fs from "node:fs";
import path from "node:path";
import { makeLogger } from "../logger";

const log = makeLogger("pulse");
const volumeFolders = new Set(["system volume information", "$recycle.bin", "_devdrive-check"]);

interface FrameworkSignals {
  skillsRoot: string | null;
  pluginCount: number | null;
  skillCount: number | null;
}

export function frameworkSignals(): FrameworkSignals {
  // A skill framework's plugins folder (one subfolder per plugin, each with
  // skills/), set by the workspace when it uses one. Unset = no framework panel.
  const configured = process.env.DODD_FRAMEWORK_PLUGINS_DIR?.trim();
  if (!configured) return { skillsRoot: null, pluginCount: null, skillCount: null };
  const skillsRoot = path.resolve(configured);
  let pluginCount: number | null = null;
  let skillCount: number | null = null;
  try {
    if (fs.existsSync(skillsRoot)) {
      const plugins = fs.readdirSync(skillsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !volumeFolders.has(d.name.toLowerCase()));
      pluginCount = plugins.length;
      let skills = 0;
      for (const p of plugins) {
        const sd = path.join(skillsRoot, p.name, "skills");
        try {
          skills += fs.readdirSync(sd, { withFileTypes: true }).filter((d) => d.isDirectory()).length;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ENOENT") continue;
          if (code !== "EPERM" && code !== "EACCES") throw error;
          log.warn("skipped unreadable plugin skills", { plugin: p.name, code });
        }
      }
      skillCount = skills;
    }
  } catch (err) {
    log.warn("framework read failed", { error: (err as Error).message });
  }
  return {
    skillsRoot: pluginCount != null ? skillsRoot : null,
    pluginCount,
    skillCount,
  };
}
