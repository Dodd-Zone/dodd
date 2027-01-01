// The install move (v0.52 E+F contract 3.2): every pack becomes a Git-backed install in the versions
// layout, <org>/packages/<repo> a link to versions/<repo>@<version>, a worktree of the bare store
// versions/<repo>.git whose origin is the trusted repository. `dodd packs add <path>` and
// `dodd packs install <id>` (packs.mjs) plan with planAdd / planInstall and act with applyMove.
//
//   add      case B: a clean Git checkout exactly at a release tag, not yet in the layout. It is
//            registered at the same version: its bytes must equal the release folder's (no local changes).
//   install  case C: a pack the catalog names (pack-catalog.json). Its highest release whose host.core
//            holds the running core replaces the folder at <org>/packages/<repo> (a non-Git copy), or is
//            installed fresh. The new release must keep every module the old folder had.
// The move is one update transaction of kind `install`: the old folder is renamed to
// versions/<repo>@<version>-legacy, the link and the state.json entry are made, and the lock gains or
// moves the pin when there is one. A failure after the rename puts the folder back (restoreMoved).
// The -legacy folder stays until versions.mjs gc --include-legacy. Needs the versions layout.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import { classifyPackFolder, installedIdentity } from '../../../packages/core-lib/src/pack-gate.mjs';
import { HOST_PACK_APIS, TRUSTED_SOURCES } from '../../../packages/core-lib/src/pack-host.mjs';
import { satisfiesRange } from '../../../packages/core-lib/src/version.mjs';
import { parseOriginUrl, trustedOrigin, verifyRelease } from './pack-provenance.mjs';
import { MAIN_REF, fetchTags, releaseTagState, repoState } from './releases.mjs';
import { advance, begin, ensureSelection, loadSelection, recoverCommand, rollback } from './update-transaction.mjs';
import { candidateLock, restoreMoved } from './upgrade-txn.mjs';
import { MANIFEST_FILE, readManifest } from './release-artifact.mjs';
import { changeList } from './git-status.mjs';
import { folderRevision, prepareVersion, readState, removeVersionDir, samePath, takeInstallLock, versionDirName, versionInfo } from './versions.mjs';
import { yamlLib } from './migrations.mjs';
import { configFileOf } from './legacy-names.mjs';

const CATALOG = new URL('../../../packages/core-lib/src/pack-catalog.json', import.meta.url);
export const readCatalog = () => JSON.parse(fs.readFileSync(CATALOG, 'utf8'));

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const tryGit = (...a) => { try { return git(...a); } catch { return null; } };
const refuse = (code, message) => ({ ok: false, code, message });
const moduleNames = (dir) => { try { return fs.readdirSync(path.join(dir, 'modules'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { return []; } };
const versionOf = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version ?? null; } catch { return null; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

/** The versions layout around this core: { root, org, state }, or a refusal. */
function layout(coreRoot) {
  const info = versionInfo(coreRoot);
  if (!info) return refuse('no-layout', 'the core is not in the versions layout: run versions.mjs adopt first (a single checkout installs a pack as a plain clone at its tag)');
  return { ok: true, root: info.root, org: path.dirname(info.root), state: readState(info.root) ?? { repos: {} } };
}

/** Every store the installer makes or touches gives the tag's exact bytes on every machine (1.3). */
function lineEndingKeys(store) {
  git('--git-dir', store, 'config', 'core.autocrlf', 'false');
  git('--git-dir', store, 'config', 'core.eol', 'lf');
}

/** Case B: plan registering the checkout at `dir` in the layout at its own version. */
export function planAdd({ coreRoot, dir, sources = TRUSTED_SOURCES }) {
  const l = layout(coreRoot);
  if (!l.ok) return l;
  const at = path.resolve(dir);
  const repo = path.basename(at);
  if (path.resolve(path.dirname(at)) !== path.join(l.org, 'packages')) return refuse('wrong-place', `${at} must sit at ${path.join(l.org, 'packages', repo)} (the link depth the layout needs)`);
  if (l.state.repos[repo]) return refuse('already-in-layout', `${repo} is already in the versions layout`);
  if (isLink(at)) return refuse('wrong-place', `${at} is a link, not a checkout`);
  const st = repoState(at, { name: repo });
  if (!st.hasOrigin) return refuse('no-origin', `${at} has no origin remote`);
  if (st.dirtyUnread) return refuse('tree-unknown', `whether ${at} has uncommitted changes is not known: git status failed (${st.dirtyUnread})`);
  if (st.dirty.length) return refuse('tree-dirty', `${at} has uncommitted changes:\n${changeList(st.dirty)}`);
  if (!st.atTag || st.atTag !== st.current) return refuse('not-at-tag', `${at} is not exactly at its release tag v${st.current}`);
  const c = classifyPackFolder(at);
  if (!c.manifest) return refuse('not-contract', `${at} has no valid dodd.pack/1 manifest${c.invalid ? ` (${c.invalid})` : ''}: install its converted release instead`);
  const v = verifyRelease({ dir: at, id: c.manifest.id, version: st.current, sources });
  if (!v.ok) return refuse(v.code, `${at} is not a verified release: ${v.message}`);
  return { ok: true, kind: 'add', root: l.root, org: l.org, repo, id: c.manifest.id, version: st.current, revision: v.commit, oldDir: at, oldVersion: st.current, manifest: c.manifest, url: git('-C', at, 'config', '--get', 'remote.origin.url') };
}

/**
 * The clone URL for a catalog entry, or null when this core may not say it.
 * A Git checkout: its own origin with the repository name replaced (D23); a foreign owner gives nothing.
 * A core without a Git origin (a release artifact, `npx @dodd-zone/dodd setup`): the address of the
 * entry's trusted source, unless the release manifest names a foreign repository. Git is asked only about
 * a checkout: in a plain folder it would answer for a repository around it.
 */
function cloneUrl(coreRoot, entry, sources) {
  const trusted = (owner) => Object.values(sources).some((s) => s.owner.toLowerCase() === owner.toLowerCase());
  const url = fs.existsSync(path.join(coreRoot, '.git')) ? tryGit('-C', coreRoot, 'config', '--get', 'remote.origin.url') : null;
  if (url) {
    const parsed = parseOriginUrl(url);
    return parsed && trusted(parsed.owner) ? url.replace(/([/:])[^/:]+?(\.git)?\/?$/, `$1${entry.repo}$2`) : null;
  }
  const manifest = path.join(coreRoot, MANIFEST_FILE);
  if (fs.existsSync(manifest)) {
    let repository = null;
    try { repository = readManifest(coreRoot).repo; } catch { /* unreadable: not trusted */ }
    if (typeof repository !== 'string' || !trusted(repository.split('/')[0])) return null;
  }
  const source = sources[entry.source];
  return source?.kind === 'github' ? `https://${source.host}/${source.owner}/${entry.repo}.git` : null;
}

/**
 * Case C: plan installing pack `id` from the catalog. Fetches the store (making it when missing) and
 * picks the highest release on main whose manifest is this id, a pack API this core runs and a
 * host.core range holding `coreVersion`.
 */
export function planInstall({ coreRoot, coreVersion, id, url = null, sources = TRUSTED_SOURCES, catalog = readCatalog(), preview = false }) {
  const l = layout(coreRoot);
  if (!l.ok) return l;
  const entry = Object.hasOwn(catalog.packs, id) ? catalog.packs[id] : null;
  if (!entry) return refuse('not-in-catalog', `no pack '${id}' in the catalog (known: ${Object.keys(catalog.packs).join(', ')})`);
  const { repo } = entry;
  const link = path.join(l.org, 'packages', repo);
  if (l.state.repos[repo]) return refuse('already-in-layout', `${repo} is already in the versions layout; update it with the updater`);
  const oldDir = fs.existsSync(link) ? link : null;
  if (oldDir && (isLink(oldDir) || fs.existsSync(path.join(oldDir, '.git')))) return refuse('use-add', `${oldDir} is ${isLink(oldDir) ? 'a link' : 'a Git checkout'}: register it with dodd packs add ${oldDir}`);
  // A preview that has to clone does it under a name of its own: an install that begins meanwhile
  // never takes up a store the preview is about to remove.
  const real = path.join(l.root, `${repo}.git`);
  const store = preview && !fs.existsSync(real) ? path.join(l.root, `.gc-preview-${process.pid}-${repo}.git`) : real;
  const origin = url ?? cloneUrl(coreRoot, entry, sources);
  if (!origin && !fs.existsSync(store)) return refuse('needs-url', `the core's origin is not a trusted source, so the clone URL for ${repo} is unknown: pass --url`);
  const madeStore = !fs.existsSync(store);
  // Every address about to be used is a trusted source's before anything is fetched from it.
  const stored = madeStore ? null : tryGit('--git-dir', store, 'config', '--get-all', 'remote.origin.url') ?? '';
  if (stored?.includes('\n')) return refuse('untrusted-origin', `${store} has more than one address; nothing was fetched: delete that folder and run this again`);
  for (const [whose, address] of [[`${store} fetches from`, stored], ['the address is', url ?? (madeStore ? origin : null)]]) {
    if (address === null) continue;
    const t = trustedOrigin(address, { sources });
    if (!t.ok) return refuse('untrusted-origin', `${whose} ${t.where}, which is not a trusted source; nothing was fetched${whose.startsWith(store) ? ': delete that folder and run this again' : ''}`);
  }
  if (madeStore) {
    try { git('clone', '--quiet', '--bare', origin, store); } catch (e) { return refuse('clone-failed', `could not clone ${repo}: ${String(e.stderr || e.message).trim().split('\n')[0]}`); }
  }
  // A refused plan leaves no store it cloned itself: the next run clones again, from the address it has then.
  const drop = (code, message) => refuse(code, message + staying(madeStore ? [removeStore(store)] : []));
  lineEndingKeys(store);
  const f = fetchTags(store);
  if (!f.ok && !tryGit('--git-dir', store, 'rev-parse', '--verify', '--quiet', MAIN_REF)) return drop('fetch-failed', `could not fetch ${repo}'s releases: ${f.error}`);
  const yaml = yamlLib(coreRoot);
  const skipped = [];
  let pick = null;
  let platforms = [];
  const listed = releaseTagState(store);
  if (listed.unread) return drop('tags-unread', `git could not list the releases of ${repo}, so whether one supports core ${coreVersion} is not known; nothing was installed`);
  for (const v of [...listed.tags].reverse()) {
    let m = null;
    try { m = yaml.parse(git('--git-dir', store, 'show', `refs/tags/v${v}:dodd.pack.yaml`)); } catch { /* no manifest */ }
    const range = typeof m?.host?.core === 'string' ? m.host.core : null;
    let fits = false;
    try { fits = m?.schema === 'dodd.pack/1' && m.id === id && HOST_PACK_APIS.includes(m.packApi) && range !== null && satisfiesRange(coreVersion, range); } catch { /* bad range */ }
    if (fits) { pick = v; platforms = [m.platforms ?? []].flat(); break; }
    skipped.push(`v${v}${m?.schema === 'dodd.pack/1' ? ` supports core ${range}` : ' has no contract manifest'}`);
  }
  if (!pick) return drop('no-compatible-release', `no release of ${repo} supports core ${coreVersion}${skipped.length ? ` (${skipped.join('; ')})` : ''}`);
  // The pack gate would hold it (checkHostCompatibility in pack-host.mjs): say so before anything is installed.
  if (platforms.length && !platforms.includes(process.platform)) return drop('platform-unsupported', `the pack '${id}' runs only on ${platforms.map((p) => ({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' })[p] ?? p).join(', ')}, not on this system; nothing was installed`);
  return { ok: true, kind: 'install', root: l.root, org: l.org, repo, id, version: pick, revision: git('--git-dir', store, 'rev-parse', `refs/tags/v${pick}^{commit}`), oldDir, oldVersion: oldDir ? versionOf(oldDir) ?? '0.0.0' : null, url: origin, store, link, madeStore };
}

/**
 * Do a planned move: make the store (add) and the release folder, check it (add: same bytes as the
 * checkout; install: a verified release that keeps every module), build the lock, then the
 * transaction. `fault(point)` is for tests. Returns { ok, code?, message, dir, moduleRoot? }.
 * A move that stops before the switch removes the release folder and the store this install made.
 */
export async function applyMove(plan, options) {
  const store = plan.store ?? path.join(plan.root, `${plan.repo}.git`);
  const dir = path.join(plan.root, versionDirName(plan.repo, plan.version));
  const made = { store: plan.kind === 'add' ? !fs.existsSync(store) : !!plan.madeStore, dir: !fs.existsSync(dir) };
  const progress = { switching: false };
  let result = null;
  let error = null;
  try {
    result = await moveSteps(plan, options, progress);
  } catch (e) {
    if (e.refusal) result = refuse(e.refusal, e.message);
    else error = e;
  }
  // The clean-up never replaces the first reason: it only adds what it could not remove.
  const left = progress.switching ? '' : staying(removeMade({ store, dir, made, fault: options.fault }));
  if (error) { error.message += left; throw error; }
  return result.ok ? result : { ...result, message: result.message + left };
}

/** What could not be removed, as the end of a message. */
function staying(left) {
  const names = left.filter(Boolean);
  return names.length ? `; could not remove ${names.join(', ')}: delete it by hand` : '';
}

/** Remove a store: renamed aside first, so one that a program holds stays whole. Returns what stays, or null. */
function removeStore(store, fault = () => {}) {
  if (!fs.existsSync(store)) return null;
  const aside = path.join(path.dirname(store), `.gc-${path.basename(store)}-${process.pid}`);
  let at = store;
  try {
    fault('cleanup');
    fs.renameSync(store, aside);
    at = aside;
    fs.rmSync(aside, { recursive: true, force: true, maxRetries: 3 });
    return null;
  } catch (e) {
    return `${at} (${e.code ?? e.message})`;
  }
}

/** Remove the release folder and then the store, each only if this install made it. */
function removeMade({ store, dir, made, fault }) {
  // A folder that stays keeps its store: both are named, each by the name it has now.
  const stays = (why) => {
    const aside = path.join(path.dirname(dir), `.gc-${path.basename(dir)}-${process.pid}`);
    return [`${fs.existsSync(dir) ? dir : aside} (${why})`, ...(made.store && fs.existsSync(store) ? [store] : [])];
  };
  if (made.dir) {
    try {
      fault?.('cleanup:release');
      const r = removeVersionDir(store, dir);
      if (!r.removed) return stays(r.why);
    } catch (e) {
      return stays(e.code ?? e.message);
    }
  }
  return made.store ? [removeStore(store, fault)] : [];
}

/** After a preview, or a move that never began: the store the plan cloned goes again. */
export function discardPlan(plan) {
  return plan.madeStore ? staying([removeStore(plan.store)]) : '';
}

async function moveSteps(plan, { ws, coreRoot, coreVersion, install = () => {}, sources = TRUSTED_SOURCES, fault = () => {}, log = () => {} }, progress) {
  const { root, repo, id, version } = plan;
  const store = plan.store ?? path.join(root, `${repo}.git`);
  const link = plan.link ?? plan.oldDir;
  if (plan.kind === 'add' && !fs.existsSync(store)) {
    git('clone', '--quiet', '--bare', plan.oldDir, store);
    lineEndingKeys(store);
    git('--git-dir', store, 'remote', 'set-url', 'origin', plan.url);
    // origin's main, as the checkout last saw it: the reference a release tag is checked against.
    const main = tryGit('-C', plan.oldDir, 'rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main') ?? tryGit('-C', plan.oldDir, 'rev-parse', '--verify', '--quiet', MAIN_REF);
    if (main) git('--git-dir', store, 'fetch', '--quiet', '--no-tags', plan.oldDir, `+${main}:${MAIN_REF}`);
  }
  lineEndingKeys(store);
  // The release is checked before its packages are installed, too: an install runs the pack's own scripts.
  const checkedInstall = (folder) => {
    const v = verifyRelease({ dir: folder, id: plan.id, version, sources });
    if (!v.ok) throw Object.assign(new Error(`the prepared release ${folder} does not verify: ${v.message}`), { refusal: v.code });
    install(folder);
  };
  const dir = prepareVersion(root, { name: repo, store }, version, { revision: plan.revision, install: checkedInstall, log });
  if (plan.kind === 'add') {
    const a = installedIdentity(plan.oldDir, plan.manifest);
    const b = installedIdentity(dir, plan.manifest);
    if (!a || !b || a.digest !== b.digest) return refuse('local-changes', `${plan.oldDir} differs from release v${version} (its covered files are not the tag's bytes): commit or drop the changes first; nothing was moved`);
  } else {
    const v = verifyRelease({ dir, id, version, sources });
    if (!v.ok) return refuse(v.code, `the prepared release ${dir} does not verify: ${v.message}`);
    const lost = plan.oldDir ? moduleNames(plan.oldDir).filter((m) => !moduleNames(dir).includes(m)) : [];
    if (lost.length) return refuse('modules-missing', `release v${version} of ${repo} lacks module(s) the installed folder has: ${lost.join(', ')}; nothing was replaced`);
  }
  let toLock = null;
  try { toLock = fs.readFileSync(path.join(ws, 'dodd.packs.lock.json')); } catch { /* no lock */ }
  if (toLock) {
    const cfg = yamlLib(coreRoot).parse(fs.readFileSync(configFileOf(ws), 'utf8')) ?? {};
    const roots = (cfg.moduleRoots ?? []).filter((r) => typeof r === 'string').map((r) => {
      const at = path.resolve(ws, r);
      const rel = path.relative(link, at);
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) ? path.join(dir, rel) : at;
    });
    toLock = await candidateLock({ ws, toCore: { dir: coreRoot, version: coreVersion }, moduleRoots: [path.join(coreRoot, 'modules'), ...roots, ...(plan.oldDir ? [] : [path.join(dir, 'modules')])], add: [id] });
  }
  // The switch holds versions/.install.lock, as an update's does: no dodd setup moves the core link or
  // writes state.json meanwhile (lib/versions.mjs takeInstallLock).
  let release;
  try { release = takeInstallLock(root); } catch (e) { return refuse(e.code, `${e.message}; nothing was moved`); }
  try {
    progress.switching = true;
    return switchMove({ ws, root, repo, id, version, store, link, dir, plan, toLock, fault });
  } finally {
    release();
  }
}

/** applyMove's transaction, under versions/.install.lock. */
function switchMove({ ws, root, repo, id, version, store, link, dir, plan, toLock, fault }) {
  // The transaction (kind install): from the folder (or nothing) at the link path, to the release behind a
  // link. It names the whole selection, every registered repo unchanged, so the selections it saves on
  // commit stay a complete "what runs together" for versions.mjs rollback.
  const state = readState(root) ?? { repos: {} };
  const org = path.dirname(root);
  const unchanged = Object.entries(state.repos).flatMap(([name, r]) => {
    const at = path.join(root, versionDirName(name, r.current));
    if (name === repo || !isLink(r.link) || !samePath(r.link, at)) return [];
    return [{ name, role: samePath(path.dirname(r.link), path.join(org, 'packages')) ? 'pack' : 'core', packId: null, link: r.link, dir: at, version: r.current, revision: (() => { try { return folderRevision(at); } catch { return null; } })() }]; // a release artifact core: its manifest's commit
  });
  const from = { name: repo, role: 'pack', packId: id, link: null, dir: link, version: plan.oldVersion ?? version, revision: plan.kind === 'add' ? plan.revision : null };
  const to = { name: repo, role: 'pack', packId: id, link, dir, version, revision: plan.revision };
  const b = begin({ workspace: ws, root, kind: 'install', from: { repos: [...unchanged, from] } });
  if (!b.ok) return refuse(b.code, b.message);
  const { txn } = b;
  advance(txn, 'prepared', { to: { repos: [...unchanged, to] }, toLock });
  advance(txn, 'switching');
  const legacy = path.join(root, `${versionDirName(repo, from.version)}-legacy`);
  try {
    fault('before:rename');
    if (plan.oldDir && fs.existsSync(plan.oldDir) && !isLink(plan.oldDir)) fs.renameSync(plan.oldDir, legacy);
    fault('after:rename');
    const target = loadSelection(txn, 'to');
    target.state = { ...state.repos, [repo]: { link, store, current: version, previous: null, ...(plan.oldDir ? { legacy } : {}), history: [{ at: new Date().toISOString(), from: plan.oldVersion, to: version, install: plan.kind }] } };
    ensureSelection(target, { workspace: ws, root, order: 'switch', fault });
    for (const s of ['switched', 'migrated', 'verified']) advance(txn, s);
    advance(txn, 'committed', { result: { code: 'committed' } });
  } catch (e) {
    let back;
    try { back = rollback(txn, { restore: restoreMoved }).state; } catch (r) { back = `not finished (${r.message}): run ${recoverCommand(ws)}`; }
    return refuse(e.code ?? 'move-failed', `${e.message}; the move was rolled back (${back})`);
  }
  return { ok: true, code: plan.kind === 'add' ? 'added' : 'installed', dir, moduleRoot: plan.oldDir ? null : path.relative(ws, path.join(link, 'modules')).split(path.sep).join('/'),
    message: `${repo} ${version}: ${link} -> ${dir}${plan.oldDir ? `; the old folder is ${legacy}` : ''}` };
}
