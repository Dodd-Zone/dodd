// Is the dodd plugin Claude Code installed the one this core ships? Claude Code
// reads skills, agents and the hook list from the copy in its plugin cache, so a core upgrade
// changes those only after `claude plugin update`; the hook code runs from the core. Read-only: doctor.mjs calls this,
// and release.mjs asks whether the plugin changed since the last release without a new version.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { compareVersions, parseVersion } from './changelog.mjs';

/** The files that make a plugin's hooks behave: its `hooks/` folder and `run-hook.mjs`. */
const HOOK_FILES = ['hooks', 'run-hook.mjs'];

/** A self-test of the hooks: it travels with the plugin, but no session loads it, so it needs no new version. */
const isHookTest = (rel) => /^hooks\/.*\.(selftest|test)\.[cm]?[jt]sx?$/.test(rel);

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
  }).filter((f) => !isHookTest(f)).sort();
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

const STATUS = { A: 'added', D: 'deleted' };

/**
 * Has the plugin in `dir` changed between the release `tag` and `ref` without a higher version?
 * Everything in the folder counts except the hooks' self-tests, and nothing outside it: Claude Code
 * copies this folder alone (docs/shipping.md, "Versions"). A renamed file is one deleted and one added.
 * `g` is gitIn() of the checkout. Returns { result, detail }, as an evidence row has them:
 *   'ok', 'failed' (the release must stop), 'skipped' (no plugin), 'unchecked' (nothing to compare with).
 */
export function pluginSinceRelease(g, { tag, ref = 'HEAD', dir = 'plugins/dodd' }) {
  const manifest = `${dir}/.claude-plugin/plugin.json`;
  const has = (rev) => g.run('ls-tree', rev, '--', dir) !== '';
  const versionAt = (rev) => {
    try { return JSON.parse(g.run('show', `${rev}:${manifest}`)).version; } catch { return null; }
  };
  try {
    const old = tag && `refs/tags/${tag}`;
    if (!has(ref) && !(old && has(old))) return { result: 'skipped', detail: `no ${dir}` };
    if (!old) return { result: 'unchecked', detail: 'not checked: no earlier release tag to compare with' };
    // diff-tree, not diff: it reads no diff settings of the user. -z: names come as they are.
    const parts = g.run('diff-tree', '-r', '-z', '--no-renames', '--name-status', old, ref, '--', dir).split('\0');
    const changed = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      if (!isHookTest(parts[i + 1].slice(dir.length + 1))) changed.push(`${STATUS[parts[i]] ?? 'changed'} ${parts[i + 1]}`);
    }
    if (!changed.length) return { result: 'ok', detail: `unchanged since ${tag}${parts.length > 1 ? ', except for self-tests' : ''}` };
    const now = versionAt(ref);
    const before = versionAt(old);
    const files = changed.map((f) => `\n  ${f}`).join('');
    if (!parseVersion(now)) return { result: 'failed', detail: `it changed since ${tag}, and ${manifest} has no readable version:${files}` };
    if (!has(old)) return { result: 'ok', detail: `${now}, new since ${tag}` };
    if (!parseVersion(before)) return { result: 'unchecked', detail: `not checked: its version in ${tag} cannot be read` };
    const order = compareVersions(now, before);
    if (order > 0) return { result: 'ok', detail: `${before} -> ${now} since ${tag}:${files}` };
    return { result: 'failed', detail: `it changed since ${tag}, but its version ${order ? `went down from ${before} to ${now}` : `is still ${now}`}:${files}` };
  } catch (e) {
    return { result: 'failed', detail: `git could not compare it with ${tag ?? 'the last release'}: ${String(e.stderr || e.message).trim().split('\n')[0]}` };
  }
}
