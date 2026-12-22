// Is the dodd plugin Claude Code installed the one this core ships? Claude Code
// reads skills, agents and the hook list from the copy in its plugin cache, so a core upgrade
// changes those only after `claude plugin update`; the hook code runs from the core. Read-only: doctor.mjs calls this, and so can a release check.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The files that make a plugin's hooks behave: its `hooks/` folder and `run-hook.mjs`. */
const HOOK_FILES = ['hooks', 'run-hook.mjs'];

function listFiles(dir, rel = '') {
  let entries;
  try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return []; }
  const files = [];
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) files.push(...listFiles(dir, r));
    else if (e.isFile()) files.push(r);
  }
  return files;
}

/** sha256 over the sorted relative paths and contents (CRLF read as LF), or null when there is no hooks folder. */
export function hooksHash(pluginDir) {
  const files = HOOK_FILES.flatMap((name) => {
    const full = path.join(pluginDir, name);
    let stat;
    try { stat = fs.statSync(full); } catch { return []; }
    return stat.isDirectory() ? listFiles(pluginDir, name) : [name];
  }).sort();
  if (!files.some((f) => f.startsWith('hooks/'))) return null;
  const hash = crypto.createHash('sha256');
  for (const f of files) {
    hash.update(`${f}\0`);
    hash.update(fs.readFileSync(path.join(pluginDir, f)).toString('latin1').replace(/\r\n/g, '\n'));
    hash.update('\0');
  }
  return hash.digest('hex');
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/;

/**
 * Compare one installed copy with the core's plugin folder.
 * Returns { state, installed, core } where state is
 *   'current'  same version and same hooks,
 *   'stale'    another version,
 *   'drifted'  same version, different hooks (files changed without a version bump),
 *   'unknown'  the core's or the copy's version cannot be read (nothing to compare).
 */
export function comparePlugin({ corePluginDir, installPath, registeredVersion }) {
  const core = readJson(path.join(corePluginDir, '.claude-plugin', 'plugin.json'))?.version;
  const fromCopy = readJson(path.join(installPath, '.claude-plugin', 'plugin.json'))?.version;
  const installed = [fromCopy, registeredVersion].find((v) => typeof v === 'string' && SEMVER.test(v));
  if (!core || !installed) return { state: 'unknown', installed: installed ?? null, core: core ?? null };
  if (installed !== core) return { state: 'stale', installed, core };
  const [a, b] = [hooksHash(corePluginDir), hooksHash(installPath)];
  if (a && a !== b) return { state: 'drifted', installed, core };
  return { state: 'current', installed, core };
}
