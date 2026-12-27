// Next writes next-env.d.ts at its project root even with a custom tsconfigPath.
// Selected-port stock launches therefore need a private project root as well as
// a private dist directory. Default launch and adapter build contracts stay put.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DEFAULT_DASHBOARD_PORT, nextDashboardArgs } from './launch-port.mjs';
const projects = new Map();

/**
 * Next's CLI for the dashboard. A source tree's pnpm install links it into the dashboard's
 * own node_modules; a release artifact's install is hoisted, so it sits in the core's root
 * node_modules and is found by Node's resolution from the dashboard folder. It must be the
 * artifact's own: a Next that resolution finds above the core folder is refused.
 */
export function nextBin(dashboard, dist = 'source', { resolve = (from, id) => createRequire(from).resolve(id) } = {}) {
  const local = path.join(dashboard, 'node_modules', 'next', 'dist', 'bin', 'next');
  if (dist !== 'artifact') return local;
  // Both sides as canonical real paths: the core may stand behind a link (the versions layout) or
  // on a mapped (subst) drive, which Node's resolution keeps but the native real path resolves.
  const core = fs.realpathSync.native(path.resolve(dashboard, '..', '..'));
  let found;
  try {
    found = fs.realpathSync.native(resolve(path.join(dashboard, 'package.json'), 'next/dist/bin/next'));
  } catch {
    throw new Error('Next is not installed in this release artifact: reinstall this release');
  }
  const rel = path.relative(core, found);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Next resolves outside this release artifact (${found}): reinstall this release`);
  return found;
}

/**
 * The dashboard's web process: { command, args, cwd }. A source tree runs `next dev`
 * (from a private project root on a selected port); a release artifact runs `next start`
 * on its shipped build from the dashboard folder itself: it has no sources to mirror
 * and no compiler, and `next start` writes no next-env.d.ts.
 */
export function nextWebCommand(dashboard, env, port, dist = 'source') {
  return {
    command: process.execPath,
    args: [nextBin(dashboard, dist), ...nextDashboardArgs(port, dist)],
    cwd: dist === 'artifact' ? dashboard : nextProject(dashboard, env, port),
  };
}

// The end of a folder's path, whatever stands before it: a junction reads as an absolute path,
// at times with \\?\ before it or a backslash after it.
const linkTail = (p) => p.split(/[\\/]+/).filter(Boolean).slice(-3).join('/').toLowerCase();

function leadsTo(source, target, io) {
  try { return io.realpathSync.native(target) === io.realpathSync.native(source); }
  catch { return false; }
}

/**
 * Make `target` a link to the dashboard folder `source`. The links are absolute, so after the core was
 * renamed or moved those of an earlier start point to nothing, or to another core that stands there now:
 * such a link is made anew. Only the link itself is ever removed (unlink, never a recursive removal), and
 * only one that Dodd made: it ends like `source` (apps/control-plane/<name>). Anything else stops the start.
 * A link that already leads to `source` is left alone, because a running dashboard may use it.
 * `io` is for tests.
 */
export function linkFolder(source, target, io = fs) {
  const wanted = io.existsSync(source);
  for (let attempt = 1; ; attempt++) {
    try {
      // lstat, not exists: a link to a folder that is gone does not "exist".
      const there = io.lstatSync(target, { throwIfNoEntry: false });
      if (there) {
        if (wanted && leadsTo(source, target, io)) return;
        if (!there.isSymbolicLink() || linkTail(io.readlinkSync(target)) !== linkTail(source)) {
          if (!wanted) return;
          throw new Error(`${target} is in the way: Dodd needs a link to ${source} there and did not make what is there now, so move it away and start again`);
        }
        io.unlinkSync(target); // removes a junction too, and refuses a real folder
      }
      if (wanted) io.symlinkSync(source, target, 'junction');
      return;
    } catch (error) {
      // Another start changed the link in between: look again.
      if (attempt >= 5 || !['EEXIST', 'ENOENT', 'EINVAL'].includes(error.code)) throw error;
    }
  }
}

export function nextProject(dashboard, env, port) {
  if (port === DEFAULT_DASHBOARD_PORT) return dashboard;
  const project = path.join(dashboard, `.next-launch-${port}`);
  if (projects.has(project)) return project;
  fs.mkdirSync(project, { recursive: true });
  for (const name of ['components', 'lib', 'public', 'node_modules', 'scripts']) {
    linkFolder(path.join(dashboard, name), path.join(project, name));
  }
  // Next's route watcher does not traverse a junction used as its app root.
  // Mirror source directories and watch additions, deletions and atomic editor
  // saves. Each launcher owns one mirror; generated files never flow back.
  const sources = ['app', 'instrumentation.ts', 'middleware.ts', 'package.json', 'views.yaml'];
  const sync = (source, target) => {
    // Every removable target is below the selected, generated project root.
    if (!path.resolve(target).startsWith(path.resolve(project) + path.sep)) throw new Error('invalid Next mirror target');
    if (!fs.existsSync(source)) { fs.rmSync(target, { recursive: true, force: true }); return; }
    if (fs.statSync(source).isDirectory()) {
      fs.mkdirSync(target, { recursive: true });
      const names = fs.readdirSync(source);
      for (const name of names) sync(path.join(source, name), path.join(target, name));
      for (const name of fs.readdirSync(target)) if (!names.includes(name)) sync(path.join(source, name), path.join(target, name));
    } else if (!fs.existsSync(target) || !fs.readFileSync(source).equals(fs.readFileSync(target))) fs.copyFileSync(source, target);
  };
  const refresh = () => { for (const name of sources) sync(path.join(dashboard, name), path.join(project, name)); };
  refresh();
  let pending;
  const changed = (_event, name) => {
    if (name && String(name).startsWith('.next')) return;
    clearTimeout(pending);
    pending = setTimeout(() => {
      try { refresh(); }
      catch (error) { console.error(`[dodd] Next source mirror: ${error.message}`); }
    }, 50);
    pending.unref();
  };
  const watchers = [];
  // Watch only source trees, never node_modules or any server's build output.
  watchers.push(fs.watch(dashboard, (_event, name) => {
    if (!name || sources.includes(String(name))) changed(_event, name);
  }));
  for (const name of sources) {
    const source = path.join(dashboard, name);
    if (fs.existsSync(source) && fs.statSync(source).isDirectory()) {
      try { watchers.push(fs.watch(source, { recursive: true }, changed)); }
      catch (error) {
        if (error.code !== 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM') throw error;
        // Linux/WSL Node does not implement recursive fs.watch. The root watch
        // still covers normal app pages; nested files are refreshed on launch.
        watchers.push(fs.watch(source, changed));
      }
    }
  }
  for (const watcher of watchers) watcher.unref();
  projects.set(project, () => { clearTimeout(pending); for (const watcher of watchers) watcher.close(); projects.delete(project); });
  const distDir = path.relative(project, path.resolve(dashboard, env.DODD_DIST_DIR || `.next-port-${port}`)).split(path.sep).join('/');
  fs.writeFileSync(path.join(project, 'next.config.mjs'), `import config from '../next.config.mjs';
export default { ...config, distDir: ${JSON.stringify(distDir)}, typescript: { ...config.typescript, tsconfigPath: 'tsconfig.json' } };
`);
  // Do not inherit includes: those would pull in the shared next-env and other
  // servers' generated validators. Next adds only this project's route inputs.
  fs.writeFileSync(path.join(project, 'tsconfig.json'), JSON.stringify({
    extends: '../tsconfig.json', compilerOptions: { tsBuildInfoFile: './tsconfig.tsbuildinfo' },
    include: ['app/**/*.ts', 'app/**/*.tsx', 'components/**/*.tsx', 'lib/**/*.ts', 'next-env.d.ts', `${distDir}/types/**/*.ts`],
    exclude: ['node_modules'],
  }, null, 2) + '\n');
  return project;
}

export function closeNextProject(project) { projects.get(project)?.(); }
