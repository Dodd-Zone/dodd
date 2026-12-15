// Where job definitions come from, for a code root and its workspace.
//
//   <code root>/modules/              modules that ship with the core
//   dodd.config.yaml moduleRoots:   extra roots, relative to the workspace
//                                     (e.g. an org pack checked out beside it)
//   <code root>/services/jobs/definitions/   legacy bare job folders, while
//                                     definitions move into modules
//
// The scheduler and the dashboard both call this, so they always agree on the
// set of jobs. Nothing here names a particular org: extra roots come only from
// the workspace config.

import { join, resolve } from "node:path";
import { resolveWorkspace } from "@dodd/core-lib";
import { discoverModules, loadWorkspaceConfig, type DiscoverModulesOptions, type ModuleDiscovery } from "@dodd/job-config";

export function jobSources(repoRoot: string, workspaceRoot?: string, workspaceConfigPath?: string): DiscoverModulesOptions {
  const wsRoot = workspaceRoot ?? resolveWorkspace(repoRoot).root;
  const ws = loadWorkspaceConfig(wsRoot, workspaceConfigPath);
  const extra = (ws.config.moduleRoots ?? []).map((r) => resolve(wsRoot, r));
  return {
    moduleRoots: [join(repoRoot, "modules"), ...extra],
    legacyJobDirs: [join(repoRoot, "services", "jobs", "definitions")],
    codeRoot: repoRoot,
    workspaceRoot: wsRoot,
  };
}

export function discoverJobDefinitions(
  repoRoot: string,
  workspaceRoot?: string,
  workspaceConfigPath?: string,
): ModuleDiscovery {
  return discoverModules(jobSources(repoRoot, workspaceRoot, workspaceConfigPath));
}
