// Workspace paths for plain Node scripts. See packages/core-lib/src/legacy-names.ts.
import path from 'node:path';

export function stateDirOf(root) {
  return path.join(root, '.dodd');
}

export function configFileOf(root) {
  return path.join(root, 'dodd.config.yaml');
}
