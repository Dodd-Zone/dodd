#!/usr/bin/env node
// Compatibility entry point for the GitHub pack's upstream watch command.
import fs from "node:fs";
import path from "node:path";
import { moduleNeeds, spawnSync } from "../../packages/core-lib/src/child-process.mjs";
import { fileURLToPath } from "node:url";
import { resolveWorkspace } from "./lib/workspace.mjs";
import { configFileOf } from "./lib/legacy-names.mjs";
import { yamlLib } from "./lib/migrations.mjs";

const core = fileURLToPath(new URL("../..", import.meta.url));
const workspace = resolveWorkspace(core).root;
try {
  const file = configFileOf(workspace);
  const config = fs.existsSync(file) ? yamlLib(core).parse(fs.readFileSync(file, "utf8")) : {};
  const roots = Array.isArray(config?.moduleRoots) ? config.moduleRoots : [];
  const moduleRoot = roots.filter(root => typeof root === "string")
    .map(root => path.resolve(workspace, root))
    .find(root => fs.existsSync(path.join(root, "upstream-watch/dodd.module.yaml")) &&
      fs.existsSync(path.join(root, "../dist/upstream-watch.mjs")));
  if (!moduleRoot) throw new Error("Install and register the GitHub pack to run upstream watch.");
  const result = spawnSync(process.execPath, [path.join(moduleRoot, "../dist/upstream-watch.mjs"), ...process.argv.slice(2)], {
    stdio: "inherit", env: { ...process.env, DODD_CORE_ROOT: core, DODD_WORKSPACE_ROOT: workspace }, windowsHide: true,
    needs: moduleNeeds(path.join(moduleRoot, "upstream-watch")), // the pack's own program, not a script of Dodd
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) {
  console.error(`upstream-watch: ${error.message}`);
  process.exitCode = 1;
}
