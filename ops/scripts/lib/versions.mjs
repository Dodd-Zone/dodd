// Side-by-side release folders ("the versions layout", docs/shipping.md, "Updating
// without closing sessions"). Each release of the core and of each pack is installed
// once, in its own folder, and never changed or moved after that:
//
//   <org>/dodd-core          -> junction to versions/dodd-core@0.26.0   (the path everything names)
//   <org>/packages/dodd-acme   -> junction to versions/dodd-acme@0.8.0
//   <org>/versions/
//     state.json             each repo: its kind (git | artifact), link, store, current and previous version
//     cache/                 downloaded release artifacts (lib/release-fetch.mjs); GC keeps current and previous
//     dodd-core.git/          bare clone: every core version is a detached worktree of it
//     dodd-core@0.25.0/       the previous release, kept while anything may still run from it
//     dodd-core@0.26.0/       the current release
//     dodd-core@0.24.0-legacy the single checkout from before the layout (kept for `undo`)
//     dodd-core@0.61.0/       a release artifact (kind artifact): dodd-release.json, .dodd-release-receipt.json, no .git
//                            (Dodd-Zone/dodd-cli installs the first one the same way)
//     leases/<pid>.json       a running Dodd MCP server's version folder (written by services/mcp)
//
// An update installs the new release into a new folder while everything keeps running,
// then moves the junctions. A process that already runs keeps its own folder: Node
// resolved its files to the real path when it loaded them. New processes (new Claude
// sessions, the restarted dashboard, every hook call) get the new release.
//
// Why folders are never moved: pnpm links node_modules with absolute junctions to the
// folder's own path. Why the version folders sit directly under <org>/versions: a pack's
// link:../../../../dodd-core/... dependency must still land on <org>/dodd-core.
// Why GC is careful: Windows refuses to delete a loaded .node file or a running .exe,
// and a recursive delete of a folder in use stops part-way after deleting its JS files.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { MANIFEST_FILE, RECEIPT_FILE, linkDestination, readManifest, sha256File, verifyTree, writeEntries } from './release-artifact.mjs';
import { REPAIRABLE_NATIVE, isRuntimeExtra } from './doctor-artifact.mjs';
import { fetchRelease, lockFileFor, verifyCached } from './release-fetch.mjs';
import { pruneTombstones, readLock, releaseLock, retrying, takeLock } from '../../../packages/core-lib/src/locks.mjs';

export const VERSIONS = 'versions';
const STATE = 'state.json';
const LEASES = 'leases';
const VERSION_DIR = /^(.+)@(\d+\.\d+\.\d+)(-legacy)?$/;

const win = process.platform === 'win32';
const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
/** Same path, compared on the native real path (junctions and 8.3 short names resolved). */
export const samePath = (a, b) => !!a && !!b && real(a).toLowerCase() === real(b).toLowerCase();
const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();

/** `dodd-core@0.25.0` -> { name: 'dodd-core', version: '0.25.0', legacy: false }; null for any other name. */
export function parseVersionDir(dir) {
  const m = VERSION_DIR.exec(path.basename(dir));
  return m ? { name: m[1], version: m[2], legacy: !!m[3] } : null;
}
export const versionDirName = (name, version) => `${name}@${version}`;

/** The versions folder of an org: <org>/versions. */
export const versionsRoot = (org) => path.join(org, VERSIONS);

/** The versions root a version folder belongs to (its parent, when that holds state.json), else null. */
export function rootOf(dir) {
  const d = real(dir);
  if (!parseVersionDir(d)) return null;
  const parent = path.dirname(d);
  return fs.existsSync(path.join(parent, STATE)) ? parent : null;
}

export function readState(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, STATE), 'utf8'));
  } catch {
    return null;
  }
}

/** Write state.json atomically (temp file, then rename, retried while Windows holds it). */
export function writeState(root, state) {
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, STATE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...state, schema: 1, updated: new Date().toISOString() }, null, 2) + '\n');
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || i >= 8) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
    }
  }
}

/**
 * For a checkout path (a version folder, a junction, or a plain checkout): which repo of
 * the versions layout it is. Returns { root, name, version, link, dir, legacy } or null
 * when it is not part of one (a single checkout, a dev clone, a worktree).
 */
export function versionInfo(p) {
  const dir = real(p);
  const root = rootOf(dir);
  if (!root) return null;
  const v = parseVersionDir(dir);
  const repo = readState(root)?.repos?.[v.name];
  if (!repo) return null;
  return { root, name: v.name, version: v.version, legacy: v.legacy, link: repo.link, dir };
}

/** The path the rest of Dodd names for a checkout: the junction for a version folder, else the folder itself. */
export function installPath(p) {
  return versionInfo(p)?.link ?? path.resolve(p);
}

/** The repo name of a checkout: `dodd-acme` for versions/dodd-acme@0.7.0, else the folder name. */
export const repoName = (p) => parseVersionDir(real(p))?.name ?? path.basename(path.resolve(p));

export function isJunction(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Point `link` at `target`. On Windows a directory junction cannot be swapped
 * atomically (renaming over it is EPERM), so it is unlink + create: about 2 ms in which
 * the link does not exist. Each step is tried again while a scanner holds the folder, so the
 * link does not stay away. Elsewhere a new symlink is renamed over the old one (atomic).
 */
export function flipLink(link, target) {
  if (fs.existsSync(link) && !isJunction(link)) throw new Error(`${link} is a real folder, not a junction: refusing to replace it`);
  if (!win) {
    const tmp = `${link}.flip-${process.pid}`;
    fs.rmSync(tmp, { force: true });
    fs.symlinkSync(target, tmp, 'dir');
    fs.renameSync(tmp, link);
    return;
  }
  if (isJunction(link)) retrying(() => fs.unlinkSync(link));
  retrying(() => fs.symlinkSync(target, link, 'junction'));
}

/** The folder a link points at now (native real path), or null. */
export function linkTarget(link) {
  try {
    return fs.realpathSync.native(link);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ leases

/**
 * Record that this process runs from a version folder (the Dodd MCP server does, at start).
 * GC keeps a version folder while a live process has a lease on it. Returns a remover.
 */
export function writeLease(codeRoot, { kind = 'process', pid = process.pid } = {}) {
  const root = rootOf(codeRoot);
  if (!root) return () => {};
  const dir = path.join(root, LEASES);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pid}.json`);
  fs.writeFileSync(file, JSON.stringify({ pid, kind, dir: real(codeRoot), startedAt: new Date().toISOString() }) + '\n');
  return () => fs.rmSync(file, { force: true });
}

const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Leases of live processes: [{ pid, kind, dir }]; by default, dead leases are removed. */
export function liveLeases(root, { isAlive = alive, pruneDead = true } = {}) {
  const dir = path.join(root, LEASES);
  const out = [];
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const file = path.join(dir, f);
    let l;
    try {
      l = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (isAlive(l.pid)) out.push(l);
    else if (pruneDead) fs.rmSync(file, { force: true });
  }
  return out;
}

// ------------------------------------------------------------------ install and remove

/** What to do about a release folder that is not the one to install. gc keeps every folder that is in use. */
export const REDO_HINT = 'run node ops/scripts/versions.mjs gc --ws <workspace> to see which release folders nothing uses, gc --ws <workspace> --yes to remove them (any change made in them is deleted), then run the update again. A folder that gc keeps is in use: leave it. One that it keeps only as "previous (rollback)" you can delete yourself, if no program runs from it';

/**
 * Git options for a checkout with the release's exact bytes. With core.autocrlf=true (the default of Git for Windows)
 * every text file would come out with CRLF, and a pack would no longer count as its own release. Given to the one
 * command, never written to a store: a folder made earlier with CRLF would then look changed.
 */
export const RELEASE_BYTES = ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf'];

/**
 * Create versions/<name>@<version> as a detached worktree of the repo's bare store at
 * v<version>, then run `install(dir)` (pnpm install, ensure-native). Returns the folder.
 * A folder that already exists from an earlier, finished prepare is reused; one left by a
 * failed prepare (no .dodd-prepared marker) is removed and made again.
 */
export function prepareVersion(root, repo, version, { install = () => {}, log = () => {}, revision } = {}) {
  const dir = path.join(root, versionDirName(repo.name, version));
  const marker = path.join(dir, 'node_modules', '.dodd-prepared');
  if (fs.existsSync(dir) && fs.existsSync(marker)) {
    if (revision && git(['rev-parse', '--verify', 'HEAD'], { cwd: dir }) !== revision) {
      throw new Error(`prepared release for ${repo.name} differs from the planned revision (${dir}): ${REDO_HINT}`);
    }
    log(`${path.basename(dir)}: already prepared`);
    return dir;
  }
  if (fs.existsSync(dir)) {
    // Only a git prepare that failed is removed here: never a release artifact (it may be the previous
    // release, after a rollback from git) and never a folder state.json names as current or previous.
    const named = readState(root)?.repos?.[repo.name];
    if (folderKind(dir) === 'artifact') throw coded('exists', `${dir} is the release artifact of ${version}: it is not replaced by a git checkout (to go forward on release artifacts, update with --dist artifact)`);
    if (named && [named.current, named.previous].includes(version)) throw coded('exists', `${dir} is ${repo.name}'s ${named.current === version ? 'current' : 'previous'} release, but has no finished install: leaving it alone`);
    removeVersionDir(repo.store, dir);
  }
  // A folder that was deleted by hand is still noted in the store, and git would refuse to make it again.
  git(['--git-dir', repo.store, 'worktree', 'prune']);
  git([...RELEASE_BYTES, '--git-dir', repo.store, 'worktree', 'add', '--detach', dir, revision ?? `v${version}`]);
  log(`${path.basename(dir)}: checked out v${version}`);
  install(dir);
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, new Date().toISOString() + '\n');
  return dir;
}

// ------------------------------------------------------------------ release artifacts

/** The installer's receipt schema, the same as the bootstrap CLI's (Dodd-Zone/dodd-cli src/install.mjs). */
export const INSTALL_RECEIPT_SCHEMA = 'dodd.install-receipt/1';
/** Downloaded artifacts: versions/cache/<name>-<version>-<platform>-<arch>/ (lib/release-fetch.mjs). */
export const CACHE = 'cache';
/**
 * One installer or switch at a time per versions folder: an artifact install, an update's switch (commit,
 * rollback, recovery), versions.mjs rollback and gc, and the bootstrap CLI's `dodd setup`, which holds the
 * same file for its whole run (Dodd-Zone/dodd-cli src/install.mjs).
 */
export const INSTALL_LOCK = '.install.lock';
const coded = (code, message) => Object.assign(new Error(message), { code });

// Re-entrant within one process: a switch that holds the lock may install from the cache or roll back.
const heldInstallLocks = new Map();

/**
 * An exact identity of process `pid`'s start that never depends on the wall clock, or null when it cannot be
 * read: Windows its creation FILETIME; Linux the boot id and its start in clock ticks since boot (no btime
 * arithmetic: btime moves when the clock steps); elsewhere `ps -o lstart` read in the C locale and UTC.
 * Two reads for the same process are equal; a reused pid gives another value.
 */
export function processBirth(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
      const boot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
      return /^\d+$/.test(ticks ?? '') && boot ? `linux:${boot}:${ticks}` : null;
    }
    if (win) {
      const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToFileTimeUtc()`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 15000 }).trim();
      return /^\d+$/.test(out) ? `win:${out}` : null;
    }
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }).trim();
    return out ? `ps:${out}` : null;
  } catch {
    return null;
  }
}
let ownBirth;
const myBirth = () => (ownBirth === undefined ? (ownBirth = processBirth(process.pid)) : ownBirth);

/**
 * Whether an install lock's holder is gone: an unreadable record, or a pid that is not running, as the
 * bootstrap CLI's lock.mjs judges it. A record the core wrote also carries its holder's `birth`
 * (processBirth): a running pid whose birth now differs exactly is another process (a reused pid). A record
 * without one (the CLI's) is judged by its pid alone, and a birth that cannot be read keeps the lock.
 */
export function installHolderGone(h, { birthOf = processBirth } = {}) {
  if (h.unreadable || !alive(h.pid)) return true;
  if (typeof h.birth !== 'string') return false;
  const now = birthOf(h.pid);
  return now !== null && now !== h.birth;
}

/**
 * Take versions/.install.lock (the core's locks.mjs protocol; the record { pid, startedAt, by }, stale once
 * its process is gone, as the bootstrap CLI's lock.mjs judges it; the core adds its `birth`: installHolderGone). Returns the function that releases it;
 * throws `busy` while another process holds it. Taking it again in the same process only counts.
 */
export function takeInstallLock(root, { by = 'dodd-core' } = {}) {
  const key = real(root);
  const file = path.join(root, INSTALL_LOCK);
  if (!heldInstallLocks.has(key)) {
    let taken;
    try {
      const birth = myBirth();
      taken = takeLock(file, { pid: process.pid, startedAt: new Date().toISOString(), by, ...(birth && { birth }) }, { isStale: (h) => installHolderGone(h) });
    } catch (e) {
      if (e.code === 'EISDIR') throw coded('busy', `${file} is a folder, not a lock: delete it, then run this again`);
      throw e;
    }
    if (!taken.ok) throw coded('busy', `another install, update or rollback runs in ${root} (process ${taken.holder?.pid ?? 'unknown'}${taken.holder?.by ? `, ${taken.holder.by}` : ''}, ${taken.why}): wait for it, or delete ${file} if none runs`);
  }
  heldInstallLocks.set(key, (heldInstallLocks.get(key) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = heldInstallLocks.get(key) - 1;
    if (left > 0) return void heldInstallLocks.set(key, left);
    heldInstallLocks.delete(key);
    // Only our own record: one taken over meanwhile belongs to its new holder. Never throws: the work is done.
    try {
      if (readLock(file)?.pid === process.pid) releaseLock(file);
      pruneTombstones(root);
    } catch { /* an unreadable lock path: the next taker judges it */ }
  };
}

/**
 * What a version folder holds: 'git' (a worktree), 'artifact' (an installed release artifact), or null.
 * A folder with only one of the receipt and the manifest is neither: refused (`incomplete`), so nothing
 * treats it as a failed git prepare to remove, or reads its revision from git.
 */
export function folderKind(dir) {
  if (fs.existsSync(path.join(dir, '.git'))) return 'git';
  const receipt = fs.existsSync(path.join(dir, RECEIPT_FILE));
  const manifest = fs.existsSync(path.join(dir, MANIFEST_FILE));
  if (receipt && manifest) return 'artifact';
  if (receipt || manifest) throw coded('incomplete', `${dir} has ${receipt ? `an install receipt but no ${MANIFEST_FILE}` : `${MANIFEST_FILE} but no install receipt`}: it is not a finished release artifact, so it is left alone (reinstall that release, or remove the folder)`);
  return null;
}

/** An artifact folder's install receipt, or null. */
export function readReceipt(dir) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, RECEIPT_FILE), 'utf8'));
    return r?.schema === INSTALL_RECEIPT_SCHEMA ? r : null;
  } catch {
    return null;
  }
}

/**
 * For the update journal and its saved selections: an artifact folder's { name, sha256 } (the artifact
 * name and its tarball digest, from the receipt), the anchor a rollback re-checks the cache against; else null.
 */
export function artifactOf(dir) {
  // A lookup: half an artifact (folderKind's `incomplete`) has no anchor, and must not stop a rollback away from it.
  let kind = null;
  try { kind = folderKind(dir); } catch { /* incomplete */ }
  const r = kind === 'artifact' ? readReceipt(dir) : null;
  const hex = (x) => /^[0-9a-f]{64}$/.test(x ?? '');
  return r && typeof r.name === 'string' && hex(r.assets?.tarball?.sha256)
    ? { name: r.name, sha256: r.assets.tarball.sha256, ...(hex(r.manifestSha256) && { manifestSha256: r.manifestSha256 }) }
    : null;
}

/**
 * The commit a version folder holds: a git folder's HEAD, else the commit its manifest names. Never git
 * for a folder without .git: git would answer for a repository around it.
 */
export function folderRevision(dir) {
  if (fs.existsSync(path.join(dir, '.git'))) return git(['rev-parse', 'HEAD'], { cwd: dir });
  if (fs.existsSync(path.join(dir, MANIFEST_FILE))) return readManifest(dir).commit;
  throw coded('no-revision', `${dir} is neither a git checkout nor a release artifact`);
}

/** Run the release's own ensure-native (it replaces better-sqlite3's binary only on another Node ABI). */
function runEnsureNative(dir, log) {
  const script = path.join(dir, 'ops', 'scripts', 'ensure-native.mjs');
  if (!fs.existsSync(script)) return;
  const r = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8', windowsHide: true });
  for (const line of `${r.stdout ?? ''}${r.stderr ?? ''}`.split(/\r?\n/).filter(Boolean)) log(line);
  if (r.status !== 0) throw coded('native', `ensure-native failed in ${dir}`);
}

/** A manifest link inside `tmp`, right once `tmp` is renamed to `final`: a junction aimed at `final` on Windows, else relative. */
function createLinkFor(tmp, final, link) {
  const dest = linkDestination(link);
  if (!dest) throw coded('verify', `link ${link.path} leaves the release folder`);
  const abs = path.join(tmp, ...link.path.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (win && link.type === 'dir') fs.symlinkSync(path.join(final, ...dest.split('/')), abs, 'junction');
  else fs.symlinkSync(link.target, abs, link.type);
}

/**
 * Why a verifyTree result is not the release, as lines. `natives` ({ dir, repaired }): a changed native file
 * passes only when the receipt's `repaired` names its digest (null: the caller judges native files itself).
 */
const treeProblems = (v, { links = true, natives = null } = {}) => [
  ...(v.invalid ?? []),
  ...(natives ? v.nativeChanged.filter((f) => natives.repaired?.[f] !== sha256File(path.join(natives.dir, ...f.split('/')))).map((f) => `${f} changed (native)`) : []), ...(['ok', 'not-checked'].includes(v.manifestFile) ? [] : [`${MANIFEST_FILE} ${v.manifestFile}`]),
  ...v.missing.map((p) => `${p} missing`), ...v.extra.map((p) => `${p} not in the release`), ...v.extraDirs.map((p) => `${p}/ not in the release`),
  ...v.changed.map((c) => `${c.path} changed (${c.why})`),
  ...(links ? [...v.links.missing, ...v.links.wrong, ...v.links.extra].map((p) => `link ${p}`) : []),
];

/**
 * Why an installed artifact folder is not its release (`manifest`, pinned by `manifestSha256`), as lines.
 * A recorded repair counts only for better-sqlite3's binary, and what the running core wrote into its
 * folder (doctor's rule) is no change.
 */
function inspectInstalled(dir, manifest, manifestSha256, receipt) {
  const repaired = receipt?.repaired?.[REPAIRABLE_NATIVE] ? { [REPAIRABLE_NATIVE]: receipt.repaired[REPAIRABLE_NATIVE] } : {};
  const v = verifyTree(dir, manifest, { manifestSha256, repaired });
  v.extra = v.extra.filter((f) => !isRuntimeExtra(dir, manifest, f));
  v.extraDirs = v.extraDirs.filter((d) => !isRuntimeExtra(dir, manifest, `${d}/`));
  const problems = treeProblems(v, { natives: { dir, repaired } });
  // This is a candidate for replacement only. Never probe, pin or reuse the changed file.
  const empty = receipt.repaired && typeof receipt.repaired === 'object' && !Array.isArray(receipt.repaired)
    && Object.keys(receipt.repaired).length === 0;
  const unrecordedRepair = problems.length === 1 && v.nativeChanged.length === 1
    && v.nativeChanged[0] === REPAIRABLE_NATIVE && empty && manifest.kind === 'core'
    && /^\d+$/.test(manifest.node.abi) && manifest.node.abi !== process.versions.modules
    && receipt.name === manifest.name && receipt.version === manifest.version && receipt.commit === manifest.commit
    && receipt.assets?.manifest?.sha256 === manifestSha256;
  return { problems, unrecordedRepair };
}

/**
 * Before a rollback switches to an installed artifact folder: why it is no longer its release, as lines
 * ([] when it verifies). Its receipt must be there and name the tarball (`sha256`) and pin the manifest
 * (`manifestSha256`) recorded elsewhere (the update's journal, or the cached release), when given; every
 * file must match the manifest it pins, as when an install reuses a folder. Without those anchors the
 * receipt is trusted: a receipt and manifest replaced together pass.
 */
export function inspectArtifactFolder(dir, { sha256 = null, manifestSha256 = null, revision = null } = {}) {
  const rc = readReceipt(dir);
  if (!rc) return { problems: ['no install receipt'] };
  if (sha256 && rc.assets?.tarball?.sha256 !== sha256) return { problems: ['its receipt names another tarball than the one recorded'] };
  if (manifestSha256 && rc.manifestSha256 !== manifestSha256) return { problems: ['its receipt pins another manifest than the one recorded'] };
  let manifest;
  try { manifest = readManifest(dir); } catch { return { problems: [`${MANIFEST_FILE} unreadable`] }; }
  if (revision && manifest?.commit !== revision) return { problems: ['its manifest names another revision than the one recorded'] };
  return inspectInstalled(dir, manifest, rc.manifestSha256, rc);
}

export function artifactFolderProblems(dir, pins) {
  return inspectArtifactFolder(dir, pins).problems;
}

/** Changed release folders --reextract set aside and could not remove or put back: versions/.<name>@<version>.changed-*. */
export function changedAsides(root) {
  return (fs.existsSync(root) ? fs.readdirSync(root) : []).filter((n) => /^\..+@\d+\.\d+\.\d+\.changed-/.test(n)).map((n) => path.join(root, n));
}

/** Temporary folders (or stray files) of interrupted artifact installs: versions/.<name>@<version>.extract-*. */
export function extractLeftovers(root) {
  return (fs.existsSync(root) ? fs.readdirSync(root) : []).filter((n) => /^\..+@\d+\.\d+\.\d+\.extract-/.test(n)).map((n) => path.join(root, n));
}

/**
 * Remove them; the caller holds versions/.install.lock, so no install is writing one. Best effort: one a
 * process still holds (Windows) is skipped, never a reason to stop. Returns { removed, kept: [{ path, why }] }.
 */
export function removeExtractLeftovers(root) {
  const out = { removed: [], kept: [] };
  for (const f of extractLeftovers(root)) {
    try { rmTree(f); out.removed.push(f); } catch (e) { out.kept.push({ path: f, why: e.code ?? e.message }); }
  }
  return out;
}

/**
 * Install a verified release artifact (`got`: what fetchRelease or verifyCached returns) as
 * versions/<name>@<version>. An installed folder is reused only when its receipt names the same
 * tarball and the tree still verifies. Otherwise: extract into a temporary sibling, create the
 * manifest's links, run ensure-native, check every file against the manifest (a changed native
 * binary passes only when it is better-sqlite3's, and its digest goes into the receipt's
 * `repaired`), write the receipt, and rename the folder into place: the rename is the commit
 * point, so a crash leaves either no folder or a complete one. The links are checked after it.
 * The caller holds versions/.install.lock (prepareArtifactVersion takes it).
 * `hooks` (tests): afterExtract(tmp), beforeRename(tmp), rename(tmp) (inside the retried rename). Returns { dir, reused, receipt }.
 */
export function installArtifact(root, name, got, { log = () => {}, ensureNative = runEnsureNative, installedBy = 'dodd-core upgrade', hooks = {}, now = () => new Date() } = {}) {
  const { version } = got.receipt;
  const dir = path.join(root, versionDirName(name, version));
  const manifestSha256 = got.receipt.assets.manifest.sha256;
  if (fs.existsSync(dir)) {
    // The git release folder of the same version (it may be the previous release): there is nothing to remove.
    if (folderKind(dir) === 'git') throw coded('exists', `${dir} is the git release folder of ${version}; a release artifact of the same version cannot be installed beside it (the move to release artifacts happens at the next release)`);
    const old = readReceipt(dir);
    if (!old) throw coded('unfinished', `${dir} exists without an install receipt, so no installer finished it: remove it and run again`);
    if (old.assets?.tarball?.sha256 !== got.receipt.assets.tarball.sha256 || old.manifestSha256 !== manifestSha256) throw coded('exists', `${dir} holds another build of ${version}; leaving it alone: ${REDO_HINT}`);
    // Checked against the manifest digest this run verified, not the folder's own receipt.
    const { problems: bad } = inspectInstalled(dir, got.manifest, manifestSha256, old);
    if (bad.length) throw coded('verify', `${dir} no longer matches its release (${bad.slice(0, 3).join(', ')}): remove it and run again`);
    log(`${path.basename(dir)}: already installed, and it verifies`);
    return { dir, reused: true, receipt: old };
  }
  // Leftovers of interrupted installs, of any release: the caller holds versions/.install.lock, so none is in use.
  for (const k of removeExtractLeftovers(root).kept) log(`${path.basename(k.path)}: left by an interrupted install, still in use (${k.why}); skipped`);
  let tmp = path.join(root, `.${versionDirName(name, version)}.extract-${process.pid}`);
  if (fs.existsSync(tmp)) tmp = `${tmp}-${Date.now()}`; // a leftover of a process with our pid that could not be removed
  let receipt;
  try {
    writeEntries(tmp, got.entries);
    for (const l of got.manifest.links) createLinkFor(tmp, dir, l);
    log(`${path.basename(dir)}: extracted ${got.entries.length} files and ${got.manifest.links.length} links`);
    hooks.afterExtract?.(tmp);
    ensureNative(tmp, log);
    // The links point at the final folder, which does not exist yet: they are checked after the rename.
    const v = verifyTree(tmp, got.manifest, { manifestSha256 });
    const repaired = {};
    const refused = [];
    for (const p of v.nativeChanged) {
      if (p === REPAIRABLE_NATIVE) repaired[p] = sha256File(path.join(tmp, ...p.split('/')));
      else refused.push(`${p} changed`);
    }
    const bad = [...treeProblems(v, { links: false }), ...refused];
    if (bad.length) throw coded('verify', `the extracted ${path.basename(dir)} does not match its release (${bad.slice(0, 3).join(', ')})`);
    receipt = {
      ...got.receipt, schema: INSTALL_RECEIPT_SCHEMA, fetchReceipt: got.receipt.schema, kind: 'artifact', installedBy,
      manifestSha256, repaired, installedAt: now().toISOString(),
    };
    fs.writeFileSync(path.join(tmp, RECEIPT_FILE), `${JSON.stringify(receipt, null, 2)}\n`);
    hooks.beforeRename?.(tmp);
    // The commit point. Windows refuses it for a moment while a scanner reads the new files: retried.
    retrying(() => { hooks.rename?.(tmp); fs.renameSync(tmp, dir); }, { retries: 6 });
  } catch (e) {
    // Best effort: what keeps the folder from being renamed may keep it from being removed too. The error
    // is the install's; a temporary folder left here goes at the next install or versions.mjs gc --yes.
    try { if (fs.existsSync(tmp)) rmTree(tmp); } catch (c) { log(`${path.basename(tmp)} could not be removed (${c.code ?? c.message}); the next install or gc removes it`); }
    throw e;
  }
  const links = treeProblems(verifyTree(dir, got.manifest, { manifestSha256, repaired: receipt.repaired }), { natives: { dir, repaired: receipt.repaired } });
  if (links.length) {
    rmTree(dir); // ours, renamed a moment ago, and nothing has run from it
    throw coded('verify', `${path.basename(dir)} does not verify after the install (${links.slice(0, 3).join(', ')})`);
  }
  log(`${path.basename(dir)}: every file matches dodd-release.json; receipt written`);
  return { dir, reused: false, receipt };
}

/**
 * The artifact counterpart of prepareVersion: fetch and verify release `version` (lib/release-fetch.mjs:
 * GitHub, or `from`, a folder of downloaded files) into versions/cache/, then installArtifact. `expect`
 * ({ commit, sha256, manifestSha256 }) is what the plan recorded: a release that differs is refused. When the folder
 * was removed (GC) but its release is still in the cache, `cacheOnly` installs it from there,
 * offline (verifyCached). One install at a time per versions folder: versions/.install.lock
 * (takeInstallLock; re-entrant for a rollback that already holds it). Returns { dir, reused, receipt }.
 */
export async function prepareArtifactVersion(root, { name, artifact = name, repo }, version, { from = null, cacheOnly = false, expect = {}, fetchOpts = {}, ...opts } = {}) {
  const release = takeInstallLock(root);
  try {
    const cacheDir = path.join(root, CACHE);
    const got = cacheOnly
      ? await verifyCached({ cacheDir, name: artifact, version, expect, ...('platform' in fetchOpts && { platform: fetchOpts.platform, arch: fetchOpts.arch }) })
      : await fetchRelease({ repo, name: artifact, tag: `v${version}`, from, cacheDir, ...fetchOpts });
    if (expect.commit && got.receipt.commit !== expect.commit) throw coded('plan-changed', `release ${version} of ${repo ?? artifact} is commit ${got.receipt.commit}, not the planned ${expect.commit}`);
    if (expect.sha256 && got.receipt.assets.tarball.sha256 !== expect.sha256) throw coded('plan-changed', `release ${version} of ${repo ?? artifact} is not the build that was planned`);
    if (expect.manifestSha256 && got.receipt.assets.manifest.sha256 !== expect.manifestSha256) throw coded('plan-changed', `release ${version} of ${repo ?? artifact} has a different manifest than planned`);
    return installArtifact(root, name, got, opts);
  } finally {
    release();
  }
}

/**
 * Replace a changed release-artifact folder with a fresh copy of its release from versions/cache (offline,
 * checked against `artifact`, { name, sha256 }, and `revision` when given). The folder is moved aside
 * first and put back when the extraction fails, so a failure leaves it as it was. The caller holds
 * versions/.install.lock (re-entrant). `opts` go to installArtifact (tests: hooks). Returns { dir, ... }.
 */
export async function replaceFromCache(root, { name, artifact, version, revision = null }, { log = () => {}, requireRepair = false, ...opts } = {}) {
  const dir = path.join(root, versionDirName(name, version));
  const aside = path.join(root, `.${versionDirName(name, version)}.changed-${process.pid}`);
  try {
    retrying(() => fs.renameSync(dir, aside));
  } catch (e) {
    throw coded('in-use', `${dir} cannot be moved aside (${e.code}: a process has its working folder or a file in it); nothing was changed`);
  }
  let got;
  try {
    const expect = { commit: revision, sha256: artifact.sha256, manifestSha256: artifact.manifestSha256 };
    got = await prepareArtifactVersion(root, { name, artifact: artifact.name }, version, { cacheOnly: true, expect, log, ...opts });
    if (requireRepair && (got.reused || !got.receipt.repaired?.[REPAIRABLE_NATIVE])) {
      throw coded('native', 'the fresh install did not record a better-sqlite3 repair for this Node ABI');
    }
  } catch (e) {
    try {
      if (fs.existsSync(dir)) rmTree(dir);
      fs.renameSync(aside, dir);
      e.message += `; ${path.basename(dir)} is back as it was`;
    } catch (back) {
      e.message += `; the changed folder could not be put back and is at ${aside} (${back.code ?? back.message})`;
    }
    throw e;
  }
  const rm = removeVersionDir(null, aside);
  if (!rm.removed) log(`${path.basename(aside)}: the changed copy could not be removed (${rm.why}); delete it by hand`);
  return got;
}

/**
 * Cached artifacts nothing needs: versions/cache/<artifact>-<version>[-<platform>-<arch>] folders whose
 * version is not a current or previous version (or `keep`, [{ name, version }]) of a repo. Returns [dir].
 */
export function cacheGcPlan(root, { keep = [] } = {}) {
  const cache = path.join(root, CACHE);
  const state = readState(root);
  const wanted = [...Object.values(state?.repos ?? {}).flatMap((r) => [r.current, r.previous]), ...keep.map((k) => k.version)].filter(Boolean);
  const out = [];
  for (const e of fs.existsSync(cache) ? fs.readdirSync(cache, { withFileTypes: true }) : []) {
    const m = /^(.+?)-(\d+\.\d+\.\d+)(?:-[a-z0-9]+-[a-z0-9]+)?$/.exec(e.name);
    // A fetch that holds its lock (lib/release-fetch.mjs lockFileFor) is never cleaned up under it.
    if (e.isDirectory() && m && !wanted.includes(m[2]) && !readLock(lockFileFor(cache, e.name))) out.push(path.join(cache, e.name));
  }
  return out;
}

/** Native files a running process keeps locked: a probe for "in use" before deleting. */
function lockedFiles(dir) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 12) return;
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue; // never follow pnpm's junctions out of the folder
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.(node|exe|dll)$/i.test(e.name)) out.push(p);
    }
  };
  walk(dir, 0);
  return out;
}

/**
 * Remove a version folder, only when nothing uses it. Returns { removed, why }.
 * Order: rename the folder aside (fails with EBUSY when a process has its cwd inside),
 * then delete its native files (fail with EPERM while loaded or running); on any
 * failure it is renamed back untouched. Only then is the rest deleted and, for a git
 * worktree, the store's worktree list pruned. An artifact folder has no store to prune: its
 * links are deleted as links, never followed.
 */
export function removeVersionDir(store, dir) {
  if (!fs.existsSync(dir)) return { removed: true, why: 'already gone' };
  let worktree;
  try { worktree = folderKind(dir) === 'git'; } catch (e) { return { removed: false, why: e.message }; }
  const aside = path.join(path.dirname(dir), `.gc-${path.basename(dir)}-${process.pid}`);
  try {
    fs.renameSync(dir, aside);
  } catch (e) {
    return { removed: false, why: `in use (${e.code}: a process has its working folder in it)` };
  }
  for (const f of lockedFiles(aside)) {
    try {
      fs.unlinkSync(f);
    } catch (e) {
      // A loaded native file: put everything that is left back where it was.
      fs.renameSync(aside, dir);
      return { removed: false, why: `in use (${path.relative(aside, f)} is loaded by a running process)` };
    }
  }
  rmTree(aside);
  if (worktree && store && fs.existsSync(store)) {
    try {
      git(['--git-dir', store, 'worktree', 'prune']);
    } catch {
      /* the store's bookkeeping only */
    }
  }
  return { removed: true, why: 'removed' };
}

/** Delete a tree without following junctions out of it (pnpm's node_modules links point into it, or into the store). */
function rmTree(dir) {
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink()) return removeLink(dir);
  if (!st.isDirectory()) return fs.rmSync(dir, { force: true }); // a plain file where a folder was expected
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) removeLink(p);
    else if (e.isDirectory()) rmTree(p);
    else fs.rmSync(p, { force: true });
  }
  fs.rmdirSync(dir);
}

/** Remove a link itself: a junction or folder symlink with rmdir on Windows, a file symlink (or any link elsewhere) with unlink. */
function removeLink(p) {
  if (!win) return fs.unlinkSync(p);
  try {
    fs.rmdirSync(p);
  } catch (e) {
    if (!['ENOTDIR', 'ENOENT', 'EINVAL'].includes(e.code)) throw e;
    fs.unlinkSync(p);
  }
}

// ------------------------------------------------------------------ the plan for GC

/**
 * Which version folders GC may remove: everything but each repo's current and previous
 * version, the legacy folder (kept for `undo` until removed on purpose), and any folder
 * a live lease names, and any folder in `named` ([{ dir, why }]: the update transaction's saved
 * selections). Returns { keep: [{dir, why}], remove: [{dir, store}] }.
 */
export function gcPlan(root, { includeLegacy = false, isAlive, named = [] } = {}) {
  const state = readState(root);
  const leased = new Set(liveLeases(root, isAlive ? { isAlive } : {}).map((l) => real(l.dir).toLowerCase()));
  const keep = [];
  const remove = [];
  for (const e of fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }) : []) {
    if (!e.isDirectory()) continue;
    const v = parseVersionDir(e.name);
    if (!v) continue;
    const repo = state?.repos?.[v.name];
    const dir = path.join(root, e.name);
    const why = named.find((n) => real(n.dir).toLowerCase() === real(dir).toLowerCase())?.why
      ?? (!repo
      ? 'not in state.json'
      : v.legacy && !includeLegacy
        ? 'the single checkout from before the layout (undo needs it; gc --include-legacy removes it)'
        : !v.legacy && v.version === repo.current
          ? 'current'
          : !v.legacy && v.version === repo.previous
            ? 'previous (rollback)'
            : leased.has(real(dir).toLowerCase())
              ? 'a running process uses it (lease)'
              : null);
    if (why) keep.push({ dir, why });
    else remove.push({ dir, store: repo?.store });
  }
  return { keep, remove };
}

// ------------------------------------------------------------------ smoke test

/**
 * Start the Dodd MCP server of a core folder against the workspace and check that it
 * answers initialize and tools/list. Returns { ok, tools, error }. Read-only.
 */
export function smokeMcp(coreDir, ws, { timeoutMs = 90000 } = {}) {
  const entry = path.join(coreDir, 'services', 'mcp', 'bin', 'dodd-mcp.mjs');
  if (!fs.existsSync(entry)) return { ok: false, error: `no ${entry}` };
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'dodd-versions-smoke', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  ].map((m) => JSON.stringify(m)).join('\n') + '\n';
  // stdin stays open until the answers are in: a small wrapper feeds it and waits.
  // It finishes, and clears its timer, at the first of: a complete tools/list answer
  // line (one answer can arrive over several pipe reads: the real one is ~54 KB), the
  // server exiting (a crash fails at once instead of after the timeout), or the timeout.
  const wrapper = [
    "const { spawn } = require('node:child_process');",
    `const p = spawn(process.execPath, [${JSON.stringify(entry)}], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, DODD_HOME: ${JSON.stringify(ws)}, DODD_VERSIONS_SMOKE: '1' } });`,
    "p.stdin.on('error', () => {});",
    "let out = ''; let done = false;",
    `const timer = setTimeout(() => finish(3), ${timeoutMs});`,
    "const finish = (code) => { if (done) return; done = true; clearTimeout(timer); p.kill(); process.stdout.write(out, () => process.exit(code)); };",
    "const answered = () => out.includes('\"id\":2') && out.split('\\n').slice(0, -1).some((l) => { try { return JSON.parse(l).id === 2; } catch { return false; } });",
    "p.stdout.on('data', (d) => { out += d; if (answered()) finish(0); });",
    "p.on('close', () => finish(4));",
    "p.on('error', () => finish(5));",
    `p.stdin.write(${JSON.stringify(input)});`,
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', wrapper], { encoding: 'utf8', timeout: timeoutMs + 5000, windowsHide: true });
  const lines = (r.stdout || '').split('\n').filter((l) => l.trim().startsWith('{'));
  let tools = null;
  let init = null;
  for (const l of lines) {
    try {
      const m = JSON.parse(l);
      if (m.id === 1) init = m;
      if (m.id === 2) tools = m.result?.tools?.length ?? null;
    } catch {
      /* partial line */
    }
  }
  if (!init?.result) return { ok: false, error: `no initialize answer${init?.error ? `: ${init.error.message}` : ''}` };
  if (!tools) return { ok: false, error: 'no tools/list answer' };
  return { ok: true, tools };
}
