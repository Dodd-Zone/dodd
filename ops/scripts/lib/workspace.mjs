// Workspace resolution for plain-JS scripts (they run under bare node and cannot
// import the TS source of @dodd/core-lib). Same contract as
// packages/core-lib/src/workspace.ts; keep the two in step.
//
//   <workspace>/content/        markdown content tier
//   <workspace>/.dodd/jobs/     scheduler state and per-job state
//   <workspace>/.dodd/cache/    rebuildable caches
//
// The workspace root is DODD_HOME (or the pre-rename JARVIS_HOME) if set, else the
// code root; the state folder falls back to .jarvis/ (legacy-names.mjs).
import path from 'node:path';
import { stateDirOf } from './legacy-names.mjs';

export function resolveWorkspace(codeRoot, env = process.env) {
  const home = (env.DODD_HOME ?? env.JARVIS_HOME)?.trim();
  const root = home ? path.resolve(codeRoot, home) : codeRoot;
  const stateDir = stateDirOf(root);
  return {
    root,
    contentDir: path.join(root, 'content'),
    stateDir,
    jobsDir: path.join(stateDir, 'jobs'),
    cacheDir: path.join(stateDir, 'cache'),
  };
}
