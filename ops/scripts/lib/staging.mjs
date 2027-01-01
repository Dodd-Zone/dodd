// The local release pipeline's folders and the staging copy (staging.mjs).
//
//   <org>/dodd            the prod workspace: your real content; prod dashboard on 38472
//   <org>/dodd-core       the prod core: at a release tag, never edited
//   <org>/packages/<pack> prod packs: at a release tag, never edited
//   <org>/dev/dodd-core   the dev core: its own clone, feature branches
//   <org>/dev/packages/   dev packs: their own clones
//   <org>/dev/dodd        the staging workspace: a copy of <org>/dodd; staging dashboard on 38473
//
// dev/ mirrors the org folder, so every relative reference (start.bat's
// ..\dodd-core, CLAUDE.md's @../dodd-core imports, moduleRoots ../packages/...,
// a pack's link:../../../../dodd-core/...) points at the dev copies unchanged.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import { claudeKey, makeRewriter } from './path-rewrite.mjs';
import { windowsPowerShell } from '../../../packages/core-lib/src/program-paths.mjs';
import { instanceValue } from '../../../packages/core-lib/src/linear-text.mjs';
import { isVolumeFolder, isVolumeRoot } from '../../../packages/core-lib/src/volume-folders.mjs';
import { listenerPids } from './dashboard-ownership.mjs';
import { GIT_MAX_BUFFER } from './git-status.mjs';
import { installPath, versionInfo } from './versions.mjs';

export const STAGING_PORT = 38473;
/** The prod dashboard's port: staging never binds it, stops it or replaces it. */
export const PROD_PORT = 38472;
export const MARKER = path.join('.dodd', 'staging.json');
/** Which checkout the running staging dashboard serves (written by start, removed when it stops). */
export const SERVING_FILE = path.join('.dodd', 'staging-serving.json');

/** A path in one spelling: resolved, and through realpath when it exists (git prints
 *  long folder names, while Node's temp dir can come as an 8.3 short name). */
const real = (p) => {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync.native(abs);
  } catch {
    return abs;
  }
};

/** Same folder, ignoring case, separators, trailing slashes and 8.3 short names. */
export function samePath(a, b) {
  if (!a || !b) return false;
  return real(a).toLowerCase() === real(b).toLowerCase();
}

export const inside = (p, base) => {
  const rel = path.relative(real(base), real(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

function withoutNamespace(p) {
  return process.platform === 'win32'
    ? p.replace(/^[\\/]{2}\?[\\/]UNC[\\/]/i, '\\\\').replace(/^[\\/]{2}\?[\\/]([a-z]:[\\/])/i, '$1')
    : p;
}

/** Keep the configured spelling and the real spelling of the longest existing prefix. */
function moduleRootPath(root, ws = process.cwd()) {
  const configured = path.resolve(withoutNamespace(ws), withoutNamespace(root));
  const links = new Set();
  const tail = [];
  let prefix = configured;
  for (;;) {
    try {
      const ancestor = withoutNamespace(fs.realpathSync.native(prefix));
      return { configured, canonical: path.join(ancestor, ...tail), ancestor };
    } catch {
      // A link itself may be present even if its target or a child went missing.
    }
    if (!links.has(prefix)) {
      try {
        const target = withoutNamespace(fs.readlinkSync(prefix));
        links.add(prefix);
        prefix = path.resolve(path.dirname(prefix), target);
        continue;
      } catch {
        // This prefix is not a readable link.
      }
    }
    const parent = path.dirname(prefix);
    if (parent === prefix) return { configured, canonical: path.join(prefix, ...tail), ancestor: null };
    tail.unshift(path.basename(prefix));
    prefix = parent;
  }
}

function relativeWithin(dir, base) {
  const rel = path.relative(base, dir);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel) ? rel : null;
}

/** A missing root still belongs to its checkout, but a link out of the checkout does not. */
export function moduleRootInside(root, workspace, checkout) {
  return relativeWithin(moduleRootPath(root, workspace).canonical, real(checkout)) !== null;
}

function moduleRootRelative(root, base) {
  return relativeWithin(root.configured, base.configured) ?? relativeWithin(root.canonical, base.canonical);
}

/** git in `cwd`, trimmed stdout, or null when it fails. */
export function tryGit(cwd, ...args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_MAX_BUFFER }).trim();
  } catch {
    return null;
  }
}

/** A checkout's top folder and the clone it belongs to: the clone itself, or for a
 *  worktree the clone its git-common-dir lives in. null when it is not a git checkout. */
export function checkoutOf(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  const top = tryGit(dir, 'rev-parse', '--show-toplevel');
  const common = tryGit(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (!top || !common) return null;
  const base = path.basename(common).toLowerCase() === '.git' ? path.dirname(path.resolve(common)) : path.resolve(common);
  return { top: path.resolve(top), base, worktree: !samePath(top, base) };
}

/**
 * The org folder for a core checkout. An explicit `org` wins. Otherwise it comes
 * from the clone the checkout belongs to (for a worktree in <wtRoot>, the dev clone
 * its git-common-dir points into, never the worktree's own location): <org>/dev/dodd-core
 * or <org>/dodd-core. A release folder of the versions layout (<org>/versions/dodd-core@<version>,
 * where a script run through the <org>/dodd-core junction finds itself) is the prod core:
 * its junction, not the bare store its git-common-dir points into.
 * Returns { org, base, worktree } or { error }.
 */
export function resolveOrg(core, { org } = {}) {
  const release = versionInfo(core);
  const co = release ? null : checkoutOf(core);
  const base = release?.link ?? co?.base ?? path.resolve(core);
  if (org) return { org: path.resolve(org), base, worktree: !!co?.worktree };
  const parent = path.dirname(base);
  const found = path.basename(parent).toLowerCase() === 'dev' ? path.dirname(parent) : parent;
  const looksLikeOrg = fs.existsSync(path.join(found, 'dodd-core')) || fs.existsSync(path.join(found, 'dev', 'dodd-core'));
  if (!looksLikeOrg) return { error: `cannot find the org folder from ${core} (its clone is ${base}); pass --org <org folder>` };
  return { org: found, base, worktree: !!co?.worktree };
}

const VALUE_OPTS = ['--ws', '--port', '--core', '--pack', '--org', '--artifact', '--copy'];
const FLAG_OPTS = ['--replace'];

/** staging.mjs's arguments: { cmd, ws, port, core, packs, artifacts, org, copy, replace, errors }. */
export function parseArgs(argv) {
  const out = { cmd: undefined, ws: undefined, port: STAGING_PORT, core: undefined, packs: [], artifacts: [], org: undefined, copy: undefined, replace: false, errors: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (FLAG_OPTS.includes(a)) {
      out.replace = true;
    } else if (VALUE_OPTS.includes(a)) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) {
        out.errors.push(`${a} needs a value`);
        continue;
      }
      i += 1;
      if (a === '--pack') out.packs.push(v);
      else if (a === '--artifact') {
        const at = v.indexOf('=');
        const name = at < 0 ? v : v.slice(0, at);
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) out.errors.push(`--artifact ${v}: the pack name must be one folder name under packages/`);
        else out.artifacts.push({ name, source: at < 0 || at === v.length - 1 ? null : v.slice(at + 1) });
      }
      else if (a === '--port') out.port = Number(v);
      else out[a.slice(2)] = v;
    } else if (a.startsWith('--')) {
      out.errors.push(`unknown option ${a}`);
    } else if (out.cmd === undefined) {
      out.cmd = a;
    } else {
      out.errors.push(`unexpected argument ${a}`);
    }
  }
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) out.errors.push(`--port must be a port number`);
  else if (out.port === PROD_PORT) out.errors.push(`--port ${PROD_PORT} is the prod dashboard; staging never uses it`);
  return out;
}

/**
 * The core checkout the staging dashboard serves. `requested` (--core) must be the
 * dev clone or a worktree of it; without it, the checkout staging.mjs runs from when
 * that is the dev clone or one of its worktrees, else the dev clone. Never the prod
 * core: next dev would write .next into the checkout the prod dashboard runs from.
 * `anyClone` (start --copy) also takes a checkout that is not the dev clone's.
 * Returns { core } or { error }.
 */
export function servingCore(L, self, requested, { anyClone = false } = {}) {
  const pick = requested ? path.resolve(requested) : null;
  if (pick) {
    const co = checkoutOf(pick);
    if (!co) return { error: `--core ${pick} is not a git checkout` };
    if (samePath(co.top, L.prodCore) || samePath(co.base, L.prodCore)) return { error: `--core ${pick} is the prod core (or a worktree of it); staging serves the dev clone or a worktree of it` };
    if (!anyClone && !samePath(co.base, L.devCore)) return { error: `--core ${pick} belongs to ${co.base}, not to the dev clone ${L.devCore}` };
    return { core: co.top };
  }
  // --copy serves the checkout the script runs from: the folder beside a copy may hold the installed core.
  if (anyClone) return servingCore(L, self, self, { anyClone });
  const own = checkoutOf(self);
  if (own && samePath(own.base, L.devCore)) return { core: own.top };
  return { core: L.devCore };
}

/** A --pack checkout: a dev pack clone (<org>/dev/...) or a worktree of one. Returns { base, top } or { error }. */
export function packCheckout(L, dir) {
  const co = checkoutOf(path.resolve(dir));
  if (!co) return { error: `--pack ${dir} is not a git checkout` };
  if (!inside(co.base, L.dev) || samePath(co.base, L.devCore)) return { error: `--pack ${dir} belongs to ${co.base}, which is not a dev pack clone under ${L.dev}` };
  return { base: co.base, top: co.top };
}

/**
 * The prod workspace's packs: each moduleRoots folder's git checkout under the org
 * folder, named by the path the install uses for it. In the versions layout git
 * reports a pack's top folder as its release folder (<org>/versions/<pack>@<version>);
 * installPath maps that back to its junction (<org>/packages/<pack>), whose dev clone
 * is devOf's <org>/dev/packages/<pack>. `roots` is the parsed moduleRoots list.
 */
export function prodPacks(L, roots) {
  const out = new Map();
  for (const r of roots) {
    const top = tryGit(path.resolve(L.prodWs, withoutNamespace(r)), 'rev-parse', '--show-toplevel');
    if (!top) continue;
    const dir = installPath(top);
    if (!inside(dir, L.org) || samePath(dir, L.prodWs)) continue; // the workspace's own modules: refresh copies them
    out.set(dir.toLowerCase(), dir);
  }
  return [...out.values()];
}

/**
 * The packs the prod workspace configures that are installed from an artifact: a moduleRoots entry inside
 * <org>/packages/<pack> that is not one of `gitPacks` (prodPacks). Each is { name, prod, dev, inner }: `inner`
 * lists the configured module roots relative to the pack folder (for example "modules"), and `dev` is where
 * staging expects the pack, <org>/dev/packages/<pack>. Setup cannot clone these.
 */
export function artifactPacks(L, roots, gitPacks = []) {
  const packages = moduleRootPath(path.join(L.org, 'packages'));
  const out = new Map();
  for (const r of Array.isArray(roots) ? roots : []) {
    if (typeof r !== 'string') continue;
    const rel = moduleRootRelative(moduleRootPath(r, L.prodWs), packages);
    const [name, ...inner] = rel ? rel.split(path.sep) : [];
    if (!name) continue;
    const prod = path.join(L.org, 'packages', name);
    if (gitPacks.some((g) => samePath(g, prod))) continue;
    const pack = out.get(name) ?? { name, prod, dev: path.join(L.dev, 'packages', name), inner: [] };
    pack.inner.push(inner.join('/'));
    out.set(name, pack);
  }
  return [...out.values()];
}

/**
 * Copy an artifact pack into the staging package tree, from `source` (an unpacked build you chose) or, when
 * none is given, the installed prod folder. The source is only read. It must hold every configured module root,
 * contain no link (a link could point outside it), and the destination must not exist. The copy is made beside
 * the destination and renamed into place, so a failure leaves nothing half-provisioned. Returns the source used.
 */
export function provisionArtifact(pack, source) {
  const from = fs.realpathSync(path.resolve(source ?? pack.prod));
  if (!fs.statSync(from).isDirectory()) throw new Error(`${from} is not a folder`);
  for (const inner of pack.inner) {
    if (inner && !fs.statSync(path.join(from, inner), { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`${from} has no '${inner}' folder (the workspace's moduleRoots names it)`);
    }
  }
  if (fs.existsSync(pack.dev)) throw new Error(`${pack.dev} already exists; it is not replaced`);
  if (inside(pack.dev, from) || inside(from, pack.dev)) throw new Error(`${from} overlaps the staging destination`);
  const temp = `${pack.dev}.provisioning-${process.pid}`;
  fs.mkdirSync(path.dirname(pack.dev), { recursive: true });
  try {
    fs.cpSync(from, temp, {
      recursive: true,
      dereference: false,
      filter: (file) => {
        if (fs.lstatSync(file).isSymbolicLink()) throw new Error(`${path.relative(from, file)} is a link; an artifact to stage holds plain files only`);
        return true;
      },
    });
    fs.renameSync(temp, pack.dev);
  } catch (error) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  return from;
}

/** Provider files an artifact's modules name (dashboardProvider.entry) that are not in the folder: a source clone with no build.
 *  `parse` reads YAML text. Returns paths relative to the pack folder. */
export function missingProviderEntries(pack, parse) {
  const missing = [];
  for (const inner of pack.inner) {
    const root = path.join(pack.dev, inner);
    for (const dir of fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
      const manifest = path.join(root, dir.name, 'dodd.module.yaml');
      let entry;
      try {
        entry = parse(fs.readFileSync(manifest, 'utf8'))?.dashboardProvider?.entry;
      } catch {
        continue;
      }
      if (typeof entry === 'string' && !fs.existsSync(path.resolve(root, dir.name, entry))) {
        missing.push(path.relative(pack.dev, path.resolve(root, dir.name, entry)).split(path.sep).join('/'));
      }
    }
  }
  return missing;
}

/** What to do for artifact packs that staging could not find or provision (the message setup stops with). */
export function artifactInstructions(packs, L) {
  return packs.map((p) => `pack '${p.name}' is installed from an artifact (no git checkout), so setup cannot clone it, and staging needs it at ${p.dev}.`
    + `\n  - copy the installed prod folder (read only; prod is not changed): staging.mjs setup --artifact ${p.name}`
    + `\n  - or copy an unpacked build you trust: staging.mjs setup --artifact ${p.name}=<folder>`
    + `\n  - or build it from its repository and place it at ${path.relative(L.org, p.dev)}`).join('\n');
}

/** Map absolute production package roots after YAML parsing. Relative paths
 * already point into the staging tree when read from the staging workspace. */
export function stagingModuleRoots(L, roots) {
  if (!Array.isArray(roots)) return roots;
  const prod = moduleRootPath(path.join(L.org, 'packages'));
  return roots.map((root) => {
    if (typeof root !== 'string' || !path.isAbsolute(withoutNamespace(root))) return root;
    const rel = moduleRootRelative(moduleRootPath(root), prod);
    return rel === null ? root : path.join(L.dev, 'packages', rel).split(path.sep).join('/');
  });
}

/** Missing roots in the staging tree or tied to one of its Git pack checkouts. */
export function missingStagingModuleRoots(L, roots, selected = roots, managed = [], priorPacks = []) {
  if (!Array.isArray(roots)) return [];
  const bases = [path.join(L.dev, 'packages'), ...priorPacks].map((dir) => moduleRootPath(dir));
  const missing = new Set();
  for (const [i, root] of roots.entries()) {
    if (typeof root !== 'string') continue;
    const target = moduleRootPath(selected[i], L.stagingWs);
    const source = selected[i] === root ? target : moduleRootPath(root, L.stagingWs);
    if (!managed[i] && !bases.some((base) => moduleRootRelative(source, base) !== null || moduleRootRelative(target, base) !== null)) continue;
    try {
      if (fs.statSync(target.configured).isDirectory()) continue;
    } catch {
      // A missing or unreadable root cannot be discovered.
    }
    missing.add(target.configured);
  }
  return [...missing];
}

/**
 * The staging copy's moduleRoots, pointed at the checkouts to serve: a root inside a
 * pack clone (or a worktree of it) goes to the --pack checkout of that clone when
 * one is given, else back to the clone itself. An existing ancestor identifies
 * the checkout of a missing root only when it belongs to the staging package tree.
 * Paths are written relative to the workspace. managed[i] records Git pack ownership.
 */
export function moduleRootsFor(roots, ws, packs = [], packageTree) {
  let changed = false;
  const managed = [];
  const packages = packageTree && moduleRootPath(packageTree);
  const out = roots.map((r, i) => {
    const root = moduleRootPath(r, ws);
    const co = checkoutOf(root.ancestor);
    if (!co) return r;
    managed[i] = !!packages && moduleRootRelative(moduleRootPath(co.base), packages) !== null;
    if (root.ancestor !== root.canonical && !managed[i]) return r;
    const withinCheckout = relativeWithin(root.canonical, real(co.top));
    if (withinCheckout === null) return r;
    const target = packs.find((p) => samePath(p.base, co.base))?.top ?? co.base;
    const next = path.join(target, withinCheckout);
    if (samePath(next, root.canonical)) return r;
    changed = true;
    const rel = path.relative(real(ws), next);
    return (path.isAbsolute(rel) ? next : rel).split(path.sep).join('/');
  });
  return { roots: out, changed, managed };
}

/** The listener's ancestry, with inaccessible or incomplete trees left unverified. */
function ancestry(pid, processes) {
  const chain = [];
  const seen = new Set();
  while (processes.has(pid) && !seen.has(pid)) {
    const info = processes.get(pid);
    chain.push(info);
    seen.add(pid);
    pid = info.ppid;
  }
  return chain;
}

/** Next dev's worker owns the port. Check its ancestry through the recorded
 * Next CLI and launcher; a live or reused launcher PID alone is insufficient. */
export function identifyListener({ pids, processes, record, port, workspace, reportedWorkspace }) {
  const unknown = { kind: 'unknown', pids };
  if (pids.length !== 1) return unknown;
  const chain = ancestry(pids[0], processes);
  const child = chain.findIndex((p) => p.pid === record?.childPid);
  const launcher = chain[child + 1];
  const nextCli = /(?:^|[\\/\s])next[\\/]dist[\\/]bin[\\/]next(?=["\s]|$)/i;
  if (record?.port === port && typeof record.core === 'string'
    && (!record.workspace || samePath(record.workspace, workspace))
    && child >= 0 && launcher?.pid === record.pid && /\bstaging\.mjs"?\s+start(?:\s|$)/i.test(launcher.cmd)
    && nextCli.test(chain[child].cmd)
    && chain[child].cmd.replaceAll('\\', '/').toLowerCase().includes(`${record.core.replaceAll('\\', '/').toLowerCase()}/apps/control-plane/`)) {
    return { kind: 'staging', pids };
  }
  const dashboard = chain.some((p) => nextCli.test(p.cmd) || /^next-server(?:\s|$)/i.test(p.cmd));
  if (!dashboard) return unknown;
  if (!reportedWorkspace) return { ...unknown, dashboard };
  // A workspace inside the copy (a preview under its .dodd/) or around it is replaced with it.
  const overlaps = samePath(reportedWorkspace, workspace) || inside(reportedWorkspace, workspace) || inside(workspace, reportedWorkspace);
  return { kind: overlaps ? 'copy' : 'other', pids };
}

/** Capture only local process metadata. Unavailable tools or access leave the
 * result unverified. Never print a process command line (it can contain secrets). */
export function listenerProcesses(port, { platform = process.platform, run = execFileSync, linuxPids = listenerPids } = {}) {
  const read = (cmd, args) => run(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 6000, windowsHide: true }).trim();
  let pids = [];
  const processes = new Map();
  try {
    if (platform === 'win32') {
      const query = [
        `$listeners = @(Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Where-Object LocalAddress -in @('0.0.0.0', '127.0.0.1', '::', '::ffff:127.0.0.1'))`,
        '$all = @{}; Get-CimInstance Win32_Process | ForEach-Object { $all[[int]$_.ProcessId] = $_ }',
        '$rows = @(foreach ($l in $listeners) {',
        '  $cur = $all[[int]$l.OwningProcess]; $seen = @{}',
        '  while ($cur -and -not $seen.ContainsKey([int]$cur.ProcessId)) {',
        '    $seen[[int]$cur.ProcessId] = $true; $parent = $all[[int]$cur.ParentProcessId]',
        '    if ($parent -and $parent.CreationDate -gt $cur.CreationDate) { $parent = $null }',
        '    @{ pid = [int]$cur.ProcessId; ppid = [int]$parent.ProcessId; cmd = [string]$cur.CommandLine }',
        '    $cur = $parent',
        '  }',
        '})',
        '@{ pids = @($listeners | ForEach-Object { [int]$_.OwningProcess }); processes = $rows } | ConvertTo-Json -Compress',
      ].join('\n');
      const data = JSON.parse(read(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', query]));
      pids = data.pids;
      for (const row of data.processes) processes.set(row.pid, row);
    } else {
      pids = platform === 'linux' ? linuxPids(port) : read('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).split(/\s+/).map(Number);
      for (const line of read('ps', ['-axww', '-o', 'pid=,ppid=,command=']).split('\n')) {
        const row = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
        if (row) processes.set(Number(row[1]), { pid: Number(row[1]), ppid: Number(row[2]), cmd: row[3] });
      }
    }
  } catch {
    // The TCP probe already established that the port is busy.
  }
  return { pids: [...new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0))], processes };
}

const pidText = ({ pids }) => pids.length ? ` (pid ${pids.join(', ')})` : '';

export function refreshBlocker(listener, port) {
  if (listener.kind === 'free' || listener.kind === 'other') return null;
  if (listener.kind === 'unknown') return `port ${port} is in use${pidText(listener)}; cannot verify which workspace it serves. Stop the listener first or identify it before refreshing.`;
  return `the staging dashboard is using the staging copy on ${port}${pidText(listener)}; stop it first (its window, or Ctrl-C).`;
}

/** Only a verified staging launch can be replaced. */
export function servingDecision({ listener, record, core, packs = [], port, replace }) {
  if (listener.kind === 'free') return { action: 'start' };
  if (listener.kind !== 'staging') {
    const detail = listener.kind === 'unknown' ? '; cannot verify which workspace it serves' : '';
    return { action: 'refuse', message: `port ${port} is already in use${pidText(listener)}${detail}; stop the listener yourself` };
  }
  const samePacks = (record.packs ?? []).length === packs.length && packs.every((p) => (record.packs ?? []).some((q) => samePath(p, q)));
  const sameCode = samePath(record.core, core) && samePacks;
  const who = `${record.core}${record.branch ? ` (${record.branch})` : ''}${(record.packs ?? []).length ? ` with ${record.packs.join(', ')}` : ''}, pid ${record.pid}, since ${record.startedAt}`;
  if (replace) return { action: 'replace', message: `stopping the staging dashboard serving ${who}` };
  if (sameCode) return { action: 'refuse', message: `the staging dashboard already serves this checkout: http://localhost:${port} (${who})` };
  return { action: 'refuse', message: `the staging dashboard on ${port} is serving ${who}. The staging copy is shared: take turns (ask whoever runs it, or wait), or pass --replace to stop it and serve yours` };
}

/** The serving record in a staging copy, or null. */
export function readServing(ws) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ws, SERVING_FILE), 'utf8'));
  } catch {
    return null;
  }
}

/** Is a process running? */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}
// Files to carry over a refresh: one workspace-relative path per line in the staging
// copy's staging-keep.txt (# comments allowed). The list keeps itself.
export const KEEP_FILE = 'staging-keep.txt';

/**
 * What a refresh would lose: the staging copy's own top-level files (not in prod),
 * and the files its staging-keep.txt lists. Returns { keep: {rel: Buffer}, dropped: [rel] }.
 * Kept files are written back after the copy; dropped ones are saved under
 * .staging-dropped/ in the new copy, so nothing made on staging disappears silently.
 */
export function stagingOwnFiles(stagingWs, prodWs) {
  const keep = {}, dropped = [], refused = [];
  if (!fs.existsSync(stagingWs)) return { keep, dropped, refused };
  const root = fs.realpathSync.native(stagingWs);
  const listFile = path.join(stagingWs, KEEP_FILE);
  const listed = fs.existsSync(listFile)
    ? fs.readFileSync(listFile, 'utf8').split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
    : [];
  for (const rel of [KEEP_FILE, ...listed]) {
    const norm = path.normalize(rel);
    if (path.isAbsolute(norm) || norm.startsWith('..')) continue;
    const f = path.join(stagingWs, norm);
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
    // Judged by the listed name and by the file it really is: a link, or a Windows short name,
    // can lead to a machine-only folder, and a link can lead out of the copy.
    const target = path.relative(root, fs.realpathSync.native(f));
    if (target.split(path.sep)[0] === '..' || path.isAbsolute(target) || machineOnly(norm) || machineOnly(target)) refused.push(norm);
    else keep[norm] = fs.readFileSync(f);
  }
  for (const e of fs.readdirSync(stagingWs, { withFileTypes: true })) {
    if (!e.isFile() || keep[e.name] || fs.existsSync(path.join(prodWs, e.name))) continue;
    if (/^(start|open)\.(bat|sh)$/i.test(e.name)) continue; // regenerated for staging
    keep[`.staging-dropped/${e.name}`] = fs.readFileSync(path.join(stagingWs, e.name));
    dropped.push(e.name);
  }
  return { keep, dropped, refused };
}

/** The folders around a core: whichever of prod or dev it is. `ws` names the prod
 *  workspace; without it, <org>/dodd. `opts.org` names the org folder instead of
 *  deriving it from the core's own path (resolveOrg finds it for a worktree).
 *  `opts.prodCore` and `opts.staging` name an installed core and a staging copy that lie elsewhere. */
export function layoutOf(core, ws, opts = {}) {
  const parent = path.dirname(core);
  const org = opts.org ? path.resolve(opts.org) : path.basename(parent).toLowerCase() === 'dev' ? path.dirname(parent) : parent;
  const inDev = samePath(path.dirname(core), path.join(org, 'dev'));
  const dev = opts.staging ? path.dirname(path.resolve(opts.staging)) : path.join(org, 'dev');
  const prodWs = path.resolve(ws || path.join(org, 'dodd'));
  return {
    org,
    dev,
    inDev,
    prodWs,
    prodCore: path.resolve(opts.prodCore || path.join(org, 'dodd-core')),
    devCore: path.join(dev, 'dodd-core'),
    stagingWs: path.resolve(opts.staging || path.join(dev, path.basename(prodWs))),
    /** <org>/<rel> in prod is <org>/dev/<rel> in dev. A path git printed can spell the org
     *  folder by its real path (macOS /private/var for /var): then <rel> is taken from that. */
    devOf: (prodPath) => {
      let rel = path.relative(org, prodPath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        const viaReal = path.relative(real(org), prodPath);
        if (!viaReal.startsWith('..') && !path.isAbsolute(viaReal)) rel = viaReal;
      }
      return path.join(dev, rel);
    },
  };
}

/**
 * The folders of the install that a release is checked against (release.mjs --prepare).
 * A checkout in the org layout has its install around it. One that lies anywhere else says
 * nothing about it: there the known workspace leads to it, because the installed core is
 * `dodd-core` beside the workspace. `core` and `staging` name folders that lie elsewhere.
 * Returns layoutOf's folders and `inOrg` (the checkout is in that layout), or null when nothing leads to an install.
 */
export function installOf(checkout, ws, { core, staging } = {}) {
  const where = resolveOrg(checkout);
  const own = where.error ? null : layoutOf(where.base, undefined, { org: where.org });
  // Given the staging copy itself, its install is one folder up.
  const copy = ws && isStagingWorkspace(ws) && path.basename(path.dirname(ws)).toLowerCase() === 'dev';
  const org = copy ? path.dirname(path.dirname(ws)) : path.dirname(ws || installPath(core || checkout));
  // Its own workspace may be a link, or be named through one: then the folder around that name says nothing.
  const mine = own && ws ? [path.join(own.org, path.basename(ws)), own.prodWs].find((p) => samePath(p, ws)) : undefined;
  const beside = !!own && !!ws && (!!mine || samePath(org, own.org));
  // The checkout's own layout counts only for a workspace in it. For one somewhere else it is another install.
  const inOrg = !!own && (!ws || beside);
  if (inOrg) return { ...layoutOf(where.base, beside ? mine ?? path.join(own.org, path.basename(ws)) : undefined, { org: own.org, prodCore: core, staging }), inOrg };
  if (!ws && !core) return null;
  return { ...layoutOf(where.base ?? checkout, copy ? path.join(org, path.basename(ws)) : ws, { org, prodCore: core, staging }), inOrg };
}

/** Is this workspace the staging copy? Its marker file, or instance.staging in its config. */
export function isStagingWorkspace(ws) {
  if (fs.existsSync(path.join(ws, MARKER))) return true;
  try {
    return instanceValue(fs.readFileSync(path.join(ws, 'dodd.config.yaml'), 'utf8'), 'staging', /(true)\b/, { acrossLines: true }) !== undefined;
  } catch {
    return false;
  }
}

// Never copied into staging: a repo (nothing in staging may push to the real
// workspace repo), dependencies and build output, run locks, and SQLite's side
// files (each database is copied whole through its online backup instead).
const SKIP_DIRS = new Set(['.git', 'node_modules', '.next']);
const SKIP_FILE = /(-wal|-shm|-journal|\.lock|\.pid)$/i;
const DB_FILE = /\.(db|sqlite3?)$/i;

/** A folder under .dodd/ that is itself a workspace copy (it holds its own .dodd/ or
 *  dodd.config.yaml): an upgrade backup, a staging preview. The state backup leaves
 *  these out too, and their paths nest deeper than the copy can always write. */
const isNestedCopy = (dir) => ['.dodd', '.jarvis', 'dodd.config.yaml', 'jarvis.config.yaml'].some((n) => fs.existsSync(path.join(dir, n)));

/** State folders that belong to the running workspace on this machine and never go into a
 *  copy: remote/ holds its remote access; run/ and services/ hold what its processes write
 *  about themselves (owner, control, lease and process ID files), so a command on the copy
 *  could stop the real ones. Dodd creates run/ and services/ again when it needs them.
 *  cache/kept/ holds the running dashboard's copy of titles and first paragraphs: not copied either.
 *  cache/ is built again too, and can hold private text of this machine's sessions
 *  (the session search index), which must not lie in a second place. */
const MACHINE_ONLY = new Set(['remote', 'run', 'services', 'cache']);

/** Is this path one of those folders, or inside one? At any depth: a workspace can hold
 *  an older copy of itself. */
export const machineOnly = (file) => {
  const names = path.normalize(file).toLowerCase().split(path.sep);
  return names.some((name, i) => (name === '.dodd' || name === '.jarvis')
    && (MACHINE_ONLY.has(names[i + 1]) || (names[i + 1] === 'cache' && names[i + 2] === 'kept')));
};

/** Copy a workspace. Returns { files, dbs, skipped, nested, machine }. `backupDb(src, dest)` copies one
 *  database consistently while another process writes it (better-sqlite3's backup).
 *  Nested workspace copies under .dodd/ (upgrade-backups/ and the like) are not copied;
 *  `nested` lists them. `machine` lists the machine-only state folders left out. */
export async function copyWorkspace(src, dest, { backupDb } = {}) {
  const mounted = isVolumeRoot(src);
  const stats = { files: 0, dbs: 0, skipped: [], nested: [], machine: [] };
  const walk = async (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const a = path.join(from, e.name);
      const b = path.join(to, e.name);
      if (e.isSymbolicLink()) {
        stats.skipped.push(path.relative(src, a));
        continue;
      }
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        if (mounted && from === src && isVolumeFolder(e.name)) {
          stats.skipped.push(e.name);
          continue;
        }
        const rel = path.relative(src, a).split(path.sep);
        if (machineOnly(rel.join(path.sep))) {
          stats.machine.push(rel.join('/'));
          continue;
        }
        if (rel[0] === '.dodd' && rel.length > 1 && (e.name === 'upgrade-backups' || isNestedCopy(a))) {
          stats.nested.push(rel.join('/'));
          continue;
        }
        await walk(a, b);
      } else if (e.isFile()) {
        if (SKIP_FILE.test(e.name)) continue;
        if (DB_FILE.test(e.name) && backupDb) {
          await backupDb(a, b);
          stats.dbs += 1;
        } else {
          fs.copyFileSync(a, b);
          stats.files += 1;
        }
      }
    }
  };
  await walk(src, dest);
  return stats;
}

/** better-sqlite3's online backup, loaded from a core's own dependencies. */
export function sqliteBackup(core) {
  let Database;
  try {
    Database = createRequire(path.join(core, 'packages', 'run-state', 'package.json'))('better-sqlite3');
  } catch {
    return null;
  }
  return async (src, dest) => {
    // SQLite cannot open a destination of about 255 characters or more on Windows
    // (SQLITE_CANTOPEN): back up to a short temporary path, then move the file in
    // with the \\?\ prefix, which Node's fs accepts at any length.
    const long = process.platform === 'win32' && path.resolve(dest).length >= LONG_PATH;
    const tmp = long ? fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-backup-')) : null;
    const db = new Database(src, { readonly: true, fileMustExist: true });
    try {
      await db.backup(tmp ? path.join(tmp, 'db') : dest);
      if (tmp) fs.copyFileSync(path.join(tmp, 'db'), `\\\\?\\${path.resolve(dest)}`);
    } finally {
      db.close();
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
  };
}

/** A destination this long goes through a short temporary path (sqliteBackup). */
export const LONG_PATH = 240;

/** Put a finished copy in place of the old one. The old folder is renamed aside first
 *  and put back if the new one cannot take its place, so a failure keeps the old copy.
 *  Returns { leftover } when the old copy could not be deleted afterwards. */
export function swapIn(fresh, dest) {
  const current = fs.lstatSync(dest, { throwIfNoEntry: false });
  if (!current) {
    fs.renameSync(fresh, dest);
    return {};
  }
  if (!current.isDirectory()) throw new Error(`${dest} is not a staging directory`);
  let old = `${dest}.old`;
  // A previous interrupted refresh may have left a recovery copy here.
  while (fs.lstatSync(old, { throwIfNoEntry: false })) old += '.old';
  fs.renameSync(dest, old);
  try {
    fs.renameSync(fresh, dest);
  } catch (e) {
    fs.renameSync(old, dest);
    throw e;
  }
  try {
    fs.rmSync(old, { recursive: true, force: true });
    return {};
  } catch {
    return { leftover: old };
  }
}

/** The total rows in a SQLite database's own tables, with better-sqlite3 from a
 *  core's own dependencies; null when the driver or the file cannot be read. It
 *  reads a temporary copy of the file and its -wal, so the state folder is never
 *  written (opening a WAL database in place would create its -shm there). */
export function sqliteRowCount(core) {
  let Database;
  try {
    Database = createRequire(path.join(core, 'packages', 'run-state', 'package.json'))('better-sqlite3');
  } catch {
    return null;
  }
  return (file) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-rowcount-'));
    let db;
    try {
      fs.copyFileSync(file, path.join(dir, 'db'));
      if (fs.existsSync(`${file}-wal`)) fs.copyFileSync(`${file}-wal`, path.join(dir, 'db-wal'));
      db = new Database(path.join(dir, 'db'), { fileMustExist: true });
      const tables = db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").all();
      return tables.reduce((n, t) => n + db.prepare(`select count(*) as c from "${t.name.replace(/"/g, '""')}"`).get().c, 0);
    } catch {
      return null;
    } finally {
      db?.close();
      fs.rmSync(dir, { recursive: true, force: true }); // our own temp copy: plain files
    }
  };
}

/** Staging's dodd.config.yaml: its own instance name, marked staging, every
 *  scheduled job paused. `yaml` is the yaml library (comments are kept). */
export function stagingConfig(text, yaml, { prodName }) {
  const doc = yaml.parseDocument(text);
  if (doc.errors.length) throw new Error(`dodd.config.yaml does not parse: ${doc.errors[0].message.split('\n')[0]}`);
  const base = String(doc.getIn(['instance', 'name']) ?? prodName ?? 'dodd').replace(/-staging$/, '');
  doc.setIn(['instance', 'name'], `${base}-staging`);
  doc.setIn(['instance', 'staging'], true);
  doc.delete('launch'); // The copy always uses its isolated dev server.
  doc.setIn(['scheduler', 'paused'], true);
  doc.commentBefore = ' STAGING copy of the workspace (staging.mjs refresh): scheduled jobs are paused, and\n anything that would reach outside this copy (issues, memory files) is refused.\n Changes here are thrown away at the next refresh.' + (doc.commentBefore ? `\n${doc.commentBefore}` : '');
  return String(doc);
}

/** The launchers written into the staging copy, in place of the prod ones (which
 *  would stop the prod dashboard on 38472 and start a new one there). */
export function stagingLaunchers() {
  const files = {};
  for (const action of ['start', 'open']) {
    files[action + '.bat'] = `@echo off\r\nsetlocal DisableDelayedExpansion\r\nnode "%~dp0..\\dodd-core\\ops\\scripts\\dodd.mjs" ${action} --ws "%~dp0." %*\r\nexit /b %ERRORLEVEL%\r\n`;
    files[action + '.sh'] = `#!/usr/bin/env bash\nset -eu\nws="$(cd "$(dirname "$0")" && pwd)"\nexec node "$ws/../dodd-core/ops/scripts/dodd.mjs" ${action} --ws "$ws" "$@"\n`;
  }
  return files;
}

/** Text files in the copy that name prod paths, rewritten to the dev ones. Not
 *  .claude/: the staging copy is for the staging dashboard, not for Claude
 *  sessions, and a session opened there with its marketplace paths pointed at
 *  the dev core could repoint the user-level dodd plugin. */
export const REWRITE_FILES = ['CLAUDE.md', 'dodd.config.yaml', 'content.yaml'];

/** Every config file of a copy that can hold a prod path (workspace-relative, forward
 *  slashes): REWRITE_FILES, the workspace's other top-level yaml and json files, the
 *  task settings (project `dir`) and each project.yaml (repo `base`). A write through
 *  a path in one of these could reach prod, so refresh rewrites them all and then
 *  checks them (prodPathsLeft). Prose (mission and session logs, evidence) and
 *  .claude/ are history and read-only references: not rewritten, not checked. */
export function configFiles(ws) {
  const out = new Set(REWRITE_FILES.filter((r) => fs.existsSync(path.join(ws, r))));
  for (const e of fs.readdirSync(ws, { withFileTypes: true })) if (e.isFile() && /.(ya?ml|json)$/i.test(e.name)) out.add(e.name);
  if (fs.existsSync(path.join(ws, 'content', 'tasks', 'settings.yaml'))) out.add('content/tasks/settings.yaml');
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(ws, rel), { withFileTypes: true })) {
      if (e.isDirectory() && !SKIP_DIRS.has(e.name)) walk(`${rel}/${e.name}`);
      else if (e.isFile() && e.name === 'project.yaml') out.add(`${rel}/${e.name}`);
    }
  };
  if (fs.existsSync(path.join(ws, 'content', 'projects'))) walk('content/projects');
  return [...out];
}

/** A rewriter from prod paths (the workspace, the core, packs: anything under the
 *  org folder) to their dev copies, plus the Claude project key of the workspace
 *  (memory and transcript folders are named after it). */
export function prodToDev(L) {
  const rw = makeRewriter([
    { from: L.prodWs, to: L.stagingWs },
    { from: L.prodCore, to: L.devCore },
    { from: path.join(L.org, 'packages'), to: path.join(L.dev, 'packages') },
  ]);
  const fromKey = claudeKey(L.prodWs);
  const toKey = claudeKey(L.stagingWs);
  return (text) => rw.text(text).split(fromKey).join(toKey);
}

/** The copy's config files (configFiles) that still name the prod workspace after the
 *  rewrite: a write through such a path would reach prod. Empty when the copy is clean. */
export function prodPathsLeft(ws, L) {
  const probe = makeRewriter([{ from: L.prodWs, to: L.stagingWs }]);
  return configFiles(ws).filter((rel) => {
    const text = fs.readFileSync(path.join(ws, rel), 'utf8');
    return probe.text(text) !== text;
  });
}

/** The port the dashboard of this staging copy answers on: the live serving record's,
 *  else the one its marker recorded at refresh, else STAGING_PORT. */
export function copyPort(ws) {
  const rec = readServing(ws);
  if (rec && Number.isInteger(rec.port) && pidAlive(rec.pid)) return rec.port;
  try {
    const port = JSON.parse(fs.readFileSync(path.join(ws, MARKER), 'utf8')).port;
    if (Number.isInteger(port) && port > 0 && port <= 65535 && port !== PROD_PORT) return port;
  } catch {
    /* no marker */
  }
  return STAGING_PORT;
}
