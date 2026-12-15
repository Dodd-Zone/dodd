// Workspace resolution: where a Dodd instance keeps its content and state.
//
// Dodd separates CODE (this repo: packages, services, job definitions, the
// dashboard) from the WORKSPACE (content/, plus machine state under .dodd/).
// Today both are the same folder, so by default the workspace root is the code
// root. Setting DODD_HOME points every service at a different workspace
// folder without touching the code.
//
//   <workspace>/content/          markdown content tier
//   <workspace>/.dodd/jobs/     scheduler state: run-state.db, logs/, jobs.lock,
//                                 scheduler.log, per-job state (e.g. inbox-digest/)
//   <workspace>/.dodd/cache/    rebuildable caches: inbound/, ci/, <pack>/,
//                                 oauth/, upstream/, ...
//
// Plain-JS scripts under ops/scripts/ mirror this contract in
// ops/scripts/lib/workspace.mjs (they run under bare node and cannot import TS);
// keep the two in step.

import { isAbsolute, join, resolve } from "node:path";
import { stateDirOf } from "./legacy-names.ts";

export interface WorkspacePaths {
  /** Workspace root: DODD_HOME (or the old JARVIS_HOME) if set, else the code root. */
  root: string;
  /** <root>/content */
  contentDir: string;
  /** <root>/.dodd (the old <root>/.jarvis while only that exists) */
  stateDir: string;
  /** <root>/.dodd/jobs */
  jobsDir: string;
  /** <root>/.dodd/cache */
  cacheDir: string;
}

export function resolveWorkspace(
  codeRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): WorkspacePaths {
  // DODD_HOME, or the pre-rename JARVIS_HOME (legacy-names.ts).
  const home = (env.DODD_HOME ?? env.JARVIS_HOME)?.trim();
  // resolve() normalizes separators, so the root reads the same however the
  // caller spelled the code root (it is rendered into prompts as {{workspace.root}}).
  const root = home ? (isAbsolute(home) ? resolve(home) : resolve(codeRoot, home)) : resolve(codeRoot);
  const stateDir = stateDirOf(root);
  return {
    root,
    contentDir: join(root, "content"),
    stateDir,
    jobsDir: join(stateDir, "jobs"),
    cacheDir: join(stateDir, "cache"),
  };
}
