import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { configFileOf } from './legacy-names.mjs';
import { yamlLib } from './migrations.mjs';
import { isStagingWorkspace } from './staging.mjs';

const runtime = fileURLToPath(new URL('../../../', import.meta.url));

export class HeldLaunchAdapterError extends Error {}

// Stock workspace templates shipped before the shared CLI. Local replacements can
// own a build receipt or a public route; never substitute next dev for those.
const previous = {
  'start.bat': '5213e88e1a0ad7b8c60597ae888442e8cd8b7b00b99fa4df8cb7feac8d6cdcfb',
  'start.sh': '6f354c2643425910e817a67fcf4a364ad1038152a4851c5980645f5746fdbd82',
  'open.bat': 'd9a690326f77c98638e89728d67fbd9470aed1d877e2438ebeca856afb6507ac',
  'open.sh': '8df86f452e0c5e11a6c3d57970497c139a05576f751fd8eca17a26480ad7ae6f',
};
function fingerprint(file) {
  return createHash('sha256').update(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trimEnd()).digest('hex');
}

/**
 * The first launcher in `ws` that is not one of Dodd's, or null: { name, file, error? }. Line ends and blank
 * lines at the end do not count, the launchers from before the shared CLI are Dodd's own, a missing one is none.
 */
export function foreignLauncher(ws) {
  for (const [name, old] of Object.entries(previous)) {
    const file = path.join(ws, name);
    if (!fs.existsSync(file)) continue;
    let hash, own = null;
    try { hash = fingerprint(file); } catch (error) { return { name, file, error }; }
    try { own = fingerprint(path.join(runtime, 'templates/workspace', name)); } catch { /* an incomplete Dodd knows only the old ones */ }
    if (hash !== old && hash !== own) return { name, file };
  }
  return null;
}

/** What a person reads about it. Renaming comes first: nothing here may cost somebody their changes. */
export const launcherSentence = ({ name, file, error }) => (error
  ? `Dodd can't read the launcher ${file} (${error.code ?? 'error'}), so it does nothing here: make it a file that you can read, then run this again.`
  : `${file} is not a launcher that this Dodd knows (it was edited, or another version wrote it), so Dodd does nothing here: rename it, which keeps your changes, then copy ${path.join(runtime, 'templates', 'workspace', name)} to its place.`);

function containedEntry(dir, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || path.win32.parse(rel).root ||
      rel.split('/').some(part => part === '..' || part === '')) throw new Error('invalid-adapter-path');
  const root = fs.realpathSync(dir);
  const file = fs.realpathSync(path.join(root, rel));
  const relative = path.relative(root, file);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
      !/\.(mjs|cjs|js)$/.test(file) || !fs.statSync(file).isFile()) throw new Error('invalid-adapter-path');
  return file;
}

const DECLARATION = 'launch-adapter.json';

/**
 * Whether `start` may skip the separate `check`: the adapter's own `launch-adapter.json`, beside its entry, says
 * its `start` makes the same checks, and both that file and the entry are among the bytes the pack lock pins.
 * So a launcher outside a contract pack, without a lock, or with a pin that does not cover the two keeps the
 * separate round. The bytes are compared with the pin here again: the gate compares nothing for a pack that is
 * also the core folder, and a file can change after it. The declaration is read before that comparison and
 * again after it, and counts only when both reads gave the same text. Any doubt or error: false.
 */
async function pinnedChecksOnStart(ws, root, entry) {
  try {
    const file = path.join(path.dirname(entry), DECLARATION);
    const stat = fs.lstatSync(file); // never follows a link
    if (!stat.isFile() || stat.size > 4096) return false;
    const text = fs.readFileSync(file, 'utf8');
    const said = JSON.parse(text);
    if (said?.schema !== 'dodd.launch-adapter/1' || said.checksOnStart !== true) return false;
    const gateFile = createRequire(path.join(runtime, 'packages/job-config/package.json')).resolve('@dodd/core-lib/pack-gate');
    const gate = await import(pathToFileURL(gateFile).href);
    const host = await import(pathToFileURL(path.join(path.dirname(gateFile), 'pack-host.mjs')).href);
    const pack = gate.packDirOf(root);
    const manifest = pack && gate.classifyPackFolder(pack).manifest;
    if (!manifest) return false;
    const lock = host.readPacksLockFile(path.join(ws, host.LOCK_FILE_NAME));
    const pinned = lock.ok ? lock.lock.packs.get(manifest.id)?.artifact : undefined;
    const installed = pinned && gate.installedIdentity(pack, manifest);
    if (!installed || !['algorithm', 'digest', 'bytes'].every(k => installed[k] === pinned[k])) return false;
    if (fs.readFileSync(file, 'utf8') !== text) return false;
    const covered = new Set(gate.identityFiles(pack, manifest).files);
    const real = fs.realpathSync(pack);
    return [entry, file].every(f => covered.has(path.relative(real, f).split(path.sep).join('/')));
  } catch {
    return false;
  }
}

export async function launchStrategy(ws, core, { allowWorkspaceShim = false, target } = {}) {
  const cfgPath = configFileOf(ws);
  let cfg;
  try {
    cfg = fs.existsSync(cfgPath) ? yamlLib(runtime).parse(fs.readFileSync(cfgPath, 'utf8')) ?? {} : {};
  } catch { throw new Error('unreadable-workspace-config'); }
  const staging = cfg.instance?.staging === true || isStagingWorkspace(ws);
  if (cfg.launch === undefined) {
    if (staging) return { name: 'staging' };
    if (allowWorkspaceShim) return { name: 'standard' };
    const launcher = foreignLauncher(ws);
    if (launcher) throw Object.assign(launcher.error ?? new Error('custom-launcher-use-workspace-shim'), { launcher });
    return { name: 'standard' };
  }
  if (staging) throw new Error('staging-refuses-launch-adapter');
  const name = cfg.launch?.strategy;
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name) || Object.keys(cfg.launch).length !== 1) {
    throw new Error('invalid-launch-strategy');
  }
  // Use the same schema, manifest identity and core compatibility checks as jobs.
  const require = createRequire(path.join(runtime, 'packages/job-config/package.json'));
  const { tsImport } = require('tsx/esm/api');
  const { listModules } = await tsImport(pathToFileURL(path.join(runtime, 'packages/job-config/src/modules.ts')).href, import.meta.url);
  let roots = (cfg.moduleRoots ?? []).map(r => path.resolve(ws, r));
  // The updater's view of the planned files, and the pack lock the update would write (null: the workspace's).
  let lockFile = null;
  if (target) ({ core, roots, lockFile = null } = await target(roots));
  const { modules, errors, packs, packErrors } = listModules([path.join(core, 'modules'), ...roots], {
    coreVersion: JSON.parse(fs.readFileSync(path.join(core, 'package.json'))).version,
    workspaceRoot: ws,
    coreRoot: core,
    lockFile,
  });
  const mod = modules.find(m => m.name === name);
  if (!mod) {
    const held = packs.find(p => p.state !== 'active' && p.state !== 'legacy' && p.modules.includes(name));
    if (held) {
      const reason = held.reasons[0].message.replace(/\s+/g, ' ').trim();
      throw new HeldLaunchAdapterError(
        `Launch strategy '${name}' cannot run: pack '${held.id}' is held (${reason}). Enable or fix the pack, or change launch.strategy.`,
      );
    }
  }
  // The gate can report an excluded copy under the selected module name. Use the
  // module that survived discovery and still reject its manifest or duplicate errors.
  const problem = errors.find(e => e.job === 'module:' + name && !packErrors.includes(e));
  if (!mod?.manifest.launchAdapter || problem) {
    throw new Error(target ? problem?.message ?? `launch strategy '${name}' has no valid adapter in the planned modules` : 'invalid-launch-adapter');
  }
  const { entry, buildEntry } = mod.manifest.launchAdapter;
  const adapter = containedEntry(mod.dir, entry);
  return {
    name: 'adapter/' + name,
    entry: adapter,
    ...(buildEntry !== undefined ? { buildEntry: containedEntry(mod.dir, buildEntry) } : {}),
    // The updater's preflight (`target`) reads planned copies and starts nothing.
    ...(!target && await pinnedChecksOnStart(ws, mod.root, adapter) ? { checksOnStart: true } : {}),
  };
}
