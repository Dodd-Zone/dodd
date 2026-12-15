// Old names from before the Jarvis -> Dodd rename (core 0.2.0). Remove in 0.5.0 (moved from 0.4.0: the personal install migrates after 0.4.0).
// Plain-JS twin of packages/core-lib/src/legacy-names.ts; keep the two in step.
// New names win; old ones are a fallback; nothing creates a new name next to an
// existing old one (two state folders or config files would split state).
import fs from 'node:fs';
import path from 'node:path';

const OLD_ENV = 'JARVIS_';
const NEW_ENV = 'DODD_';

/** Copy every JARVIS_* variable to its DODD_* name when that is unset. */
export function aliasLegacyEnv(env = process.env) {
  for (const [key, value] of Object.entries(env)) {
    if (!key.toUpperCase().startsWith(OLD_ENV) || value === undefined) continue;
    const name = NEW_ENV + key.slice(OLD_ENV.length);
    if (env[name] === undefined) env[name] = value;
  }
}

/** <root>/.dodd, or <root>/.jarvis while only the old folder exists. */
export function stateDirOf(root) {
  const next = path.join(root, '.dodd');
  const old = path.join(root, '.jarvis');
  return !fs.existsSync(next) && fs.existsSync(old) ? old : next;
}

/** <root>/dodd.config.yaml, or <root>/jarvis.config.yaml while only that exists. */
export function configFileOf(root) {
  const next = path.join(root, 'dodd.config.yaml');
  const old = path.join(root, 'jarvis.config.yaml');
  return !fs.existsSync(next) && fs.existsSync(old) ? old : next;
}
