#!/usr/bin/env node
// The versions layout: each core and pack release in its own folder, behind a junction at
// today's path, so an update never rewrites files a running process uses (lib/versions.mjs
// says how; docs/shipping.md, "Updating without closing sessions").
//
//   node ops/scripts/versions.mjs status   [--ws <workspace>] [--json]
//   node ops/scripts/versions.mjs adopt    --ws <workspace> [--yes]   move today's single checkouts into the layout
//   node ops/scripts/versions.mjs undo     [--ws <workspace>] [--yes] put the single checkouts back (the -legacy folders)
//   node ops/scripts/versions.mjs rollback [--ws <workspace>] [--revert-migrations] [--reextract] [--yes]
//                                                                     back to the previous committed selection
//                                                                     (or, before any, each repo's previous release)
//   node ops/scripts/versions.mjs gc       [--include-legacy] [--yes] remove release folders nothing uses
//   every command takes --org <org folder> (default: the folder the core's link is in),
//   --core <checkout> (default: the core this script is in) and --port <dashboard port> (38472)
//
// Without --yes, adopt, undo, rollback and gc show what they would do and change nothing.
// adopt, undo and rollback refuse while the dashboard runs (its port: --port, else 38472): it runs from the
// folders being switched. rollback and gc --yes hold versions/.install.lock, as an update's switch and the
// bootstrap CLI's dodd setup do (lib/versions.mjs takeInstallLock): they refuse while one of those runs.
// Before rollback switches to a release artifact folder it checks the folder against its receipt and
// manifest. --reextract replaces a changed folder from the cache. An unrecorded SQLite repair
// alone can trigger the same replacement automatically when the saved selection pins the cache.
// gc also lists (and with --yes removes) the temporary folders of interrupted artifact installs.
// Open Claude sessions may stay open: a session's Dodd MCP server keeps the release folder it
// started from; new sessions get the new one.
// upgrade.mjs installs releases into this layout once it is adopted.
//
// With a workspace whose updates committed a selection (.dodd/updates/selections, v0.52), rollback is an
// update transaction of kind `rollback` (contract 4.6, B8): it moves exactly the repos whose release
// differs from the previous committed selection, puts that selection's dodd.packs.lock.json bytes back,
// and refuses (prev-missing) when a folder of it is gone. Migrations stay applied unless
// --revert-migrations reverts the run the rolled-back transaction made. It refuses right after a
// rollback (a second one would roll forward) and when the previous selection is from before a pack moved
// into the layout (dodd packs add or install). An unfinished transaction blocks every command but status
// until upgrade.mjs --recover.

import './lib/no-background-compile.mjs'; // first: it starts this command again
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from '../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { commandHelp } from './lib/command-options.mjs';
import { revertMigrationRun, yamlLib } from './lib/migrations.mjs';
import { rulesTwice } from './lib/core-rules-said.mjs';
import { advance, begin, checkSelection, ensureSelection, loadSelection, lockLegacyRollback, pendingNotice, pendingTransaction, recoverCommand, txnRoot } from './lib/update-transaction.mjs';
import { conflictingDashboardPort } from './lib/dashboard-ownership.mjs';
import { rollbackTxn, selectionDirs, stateAfter } from './lib/upgrade-txn.mjs';
import { packRepos, repoState } from './lib/releases.mjs';
import { installRelease } from './lib/pnpm.mjs';
import {
  artifactOf, cacheGcPlan, changedAsides, extractLeftovers, flipLink, folderKind, folderRevision, gcPlan, inspectArtifactFolder, isJunction, linkTarget, liveLeases, parseVersionDir,
  prepareArtifactVersion, prepareVersion, readState, removeExtractLeftovers, removeVersionDir, replaceFromCache, smokeMcp, takeInstallLock, versionDirName, versionInfo,
  samePath, versionsRoot, writeState,
} from './lib/versions.mjs';
import { verifyCached } from './lib/release-fetch.mjs';

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) { console.log(commandHelp('versions')); process.exit(0); }
const cmd = argv[0];
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
// --core: another core checkout than the one this script is in (the selftest's fake org).
const SCRIPT_CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SELF_CORE = opt('--core') ? fs.realpathSync.native(path.resolve(opt('--core'))) : SCRIPT_CORE;
const YES = flag('--yes');
const say = (s = '') => console.log(s);
const fail = (msg, code = 1) => {
  console.error(`versions: ${msg}`);
  process.exit(code);
};
const wsArg = opt('--ws') || process.env.DODD_HOME;
// A workspace has content/ or its config (a new one may not have content/ yet).
const isWorkspace = (d) => ['content', 'dodd.config.yaml'].some((f) => fs.existsSync(path.join(d, f)));
const WS = wsArg && isWorkspace(wsArg) ? path.resolve(wsArg) : null;
const PORT = Number(opt('--port') || 38472);

// The core's link: for a version folder the junction state.json names; for a single checkout the folder itself.
const selfInfo = versionInfo(SELF_CORE);
const CORE_LINK = selfInfo?.link ?? SELF_CORE;
const ORG = path.resolve(opt('--org') || path.dirname(CORE_LINK));
const ROOT = versionsRoot(ORG);
/** The workspace's start launcher on this system. */
const START = process.platform === 'win32' ? 'start.bat' : 'start.sh';

const portBusy = (port) =>
  new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });
async function refuseWhileDashboardRuns() {
  let port = await portBusy(PORT) ? PORT : null;
  // This workspace's own dashboard on another port runs from these folders too.
  if (port === null && WS) try { port = conflictingDashboardPort(WS, PORT); } catch { /* no claim to read */ }
  if (port !== null) fail(`the dashboard is running (port ${port}): it runs from the folders being switched. Stop it (close its window, or dodd stop${port === 38472 ? '' : ` --port ${port}`}), then run this again; ${START} starts it afterwards.`);
}
/** versions/.install.lock for the rest of this run (released on exit, fail() included). */
function holdInstallLock() {
  let release;
  try { release = takeInstallLock(ROOT); } catch (e) { fail(`${e.message}. Nothing was changed.`); }
  process.on('exit', release);
}
/**
 * The artifact folders a rollback would switch to that no longer match their release: [{ t, problems, cached, recover }].
 * The anchors are what the update's journal recorded (tarball and, since this check, manifest digest), else
 * the receipt; a cached release (versions/cache, checked against the tarball digest) also pins the manifest.
 * `cached`: --reextract can replace the folder from there.
 */
async function changedArtifacts(targets) {
  const out = [];
  for (const t of targets) {
    if (!fs.existsSync(t.dir)) continue;
    let kind;
    try { kind = folderKind(t.dir); } catch (e) { fail(`${e.message}; nothing was changed`); }
    if (kind !== 'artifact') {
      if (t.artifact) fail(`${t.name}: the saved selection names an artifact but its folder is not an installed artifact. Nothing was changed.`);
      continue;
    }
    const anchor = t.artifact ?? artifactOf(t.dir);
    let cached = null;
    if (anchor) try {
      cached = (await verifyCached({ cacheDir: path.join(ROOT, 'cache'), name: anchor.name, version: t.version, expect: { sha256: anchor.sha256 } })).receipt;
    } catch { /* not in the cache, or changed there */ }
    if (cached && ((t.revision && cached.commit !== t.revision)
      || (t.artifact?.manifestSha256 !== undefined && cached.assets.manifest.sha256 !== t.artifact.manifestSha256))) {
      fail(`${t.name}: the saved revision or manifest pin disagrees with the verified cache. Nothing was changed.`);
    }
    const { problems, unrecordedRepair } = inspectArtifactFolder(t.dir, {
      sha256: t.artifact?.sha256, manifestSha256: cached?.assets.manifest.sha256 ?? t.artifact?.manifestSha256, revision: t.revision,
    });
    if (!problems.length) continue;
    // 0.61.0 saved the commit and tarball digest only. verifyCached requires the
    // manifest asset to match the one inside that exact tarball byte for byte.
    // A folder's own receipt alone cannot authorize automatic replacement.
    const recover = unrecordedRepair && cached && t.role === 'core' && t.name === 'dodd-core'
      && t.artifact?.name === t.name && t.artifact.sha256 === cached.assets.tarball.sha256
      && t.revision && t.revision === cached.commit;
    const artifact = cached ? { ...anchor, manifestSha256: cached.assets.manifest.sha256 } : anchor;
    out.push({ t: { ...t, artifact }, problems, cached: !!cached, recover });
  }
  return out;
}
function checkReplacements(replacements, state) {
  if (!replacements.length) return;
  const leases = liveLeases(ROOT, { pruneDead: false });
  for (const { t } of replacements) {
    const target = path.join(ROOT, versionDirName(t.name, t.version));
    const link = t.role === 'core' ? path.join(ORG, t.name) : path.join(ORG, 'packages', t.name);
    const registered = state.repos[t.name]?.link;
    const entry = fs.lstatSync(target, { throwIfNoEntry: false });
    if (path.relative(ROOT, path.dirname(target)) || path.relative(target, t.dir)
      || !registered || !t.link || path.relative(link, t.link) || path.relative(link, registered)
      || !isJunction(link) || !entry?.isDirectory() || entry.isSymbolicLink()) {
      throw new Error(`${t.name}: refusing to replace a release outside its registered versions layout`);
    }
    if ([link, SCRIPT_CORE, SELF_CORE].some((dir) => samePath(dir, target))) {
      throw new Error(`${t.name}: refusing to replace an active core or pack folder`);
    }
    if (leases.some((lease) => samePath(lease.dir, target))) {
      throw new Error(`${t.dir} is still in use by a Dodd session. Close the session using that release before replacing it.`);
    }
  }
}

/** Decide every replacement before moving any folder, including in a preview. */
function judgeChanged(changed, state) {
  for (const c of changed) {
    const action = c.recover ? ': unrecorded SQLite repair, will replace the folder from the verified cache'
      : flag('--reextract') && c.cached ? ': it is replaced by a fresh copy from the cached release artifact' : '';
    say(`  ${path.basename(c.t.dir)} no longer matches its release (${c.problems.slice(0, 3).join(', ')})${action}`);
  }
  const stuck = changed.filter((c) => !c.recover && (!flag('--reextract') || !c.cached));
  if (stuck.length) {
    const offer = stuck.filter((c) => c.cached);
    fail(`not rolling back to a changed release folder: ${stuck.map((c) => c.t.dir).join(', ')}. Nothing was changed. ${offer.length && !flag('--reextract')
      ? 'Run the rollback again with --reextract --yes (dodd rollback --reextract --yes) to replace it with a fresh copy from the cached release artifact (the changed folder is deleted).'
      : `Its release artifact is not in versions/cache with the recorded digest. Download and check it into the cache (node ops/scripts/fetch-release.mjs --org "${ORG}" --tag v${stuck[0].t.version}, or --from <folder of downloaded files>), then run the rollback again with --reextract --yes; or put the folder's files back as its dodd-release.json lists them.`}`);
  }
  try { checkReplacements(changed, state); }
  catch (error) { fail(`${error.message} Nothing was changed.`); }
  return changed;
}
/** Replace from the cache under the install lock, putting the original back on failure. */
async function reextract(list, state) {
  for (const replacement of list) {
    const { t, recover } = replacement;
    try {
      checkReplacements([replacement], state);
      await replaceFromCache(ROOT, t, { requireRepair: recover, log: (s) => say(`  ${s}`) });
    } catch (e) {
      throw new Error(`${t.dir} could not be replaced from the cache (${e.message})`, { cause: e });
    }
  }
}
const tag = (dir) => {
  try {
    return execFileSync('git', ['-C', dir, 'describe', '--tags', '--exact-match', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().replace(/^v/, '');
  } catch {
    return null;
  }
};
const originUrl = (dir) => {
  try {
    return execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};

/** Install a release folder: the packages it needs, from its lockfile; in the core, the native SQLite binary too. */
function install(dir) {
  installRelease(dir);
  const native = path.join(dir, 'ops', 'scripts', 'ensure-native.mjs');
  if (fs.existsSync(native)) execFileSync(process.execPath, [native], { cwd: dir, stdio: 'inherit' });
}

function status() {
  const state = readState(ROOT);
  if (!state) {
    const out = { layout: 'single', org: ORG, core: SELF_CORE };
    if (flag('--json')) return say(JSON.stringify(out, null, 2));
    say(`Single checkouts (no ${ROOT}\\state.json). The core runs from ${SELF_CORE}.`);
    say('node ops/scripts/versions.mjs adopt --ws <workspace> shows how it would move into the versions layout.');
    return;
  }
  const leases = liveLeases(ROOT);
  const plan = gcPlan(ROOT);
  const repos = Object.entries(state.repos).map(([name, r]) => ({ name, kind: r.kind ?? 'git', link: r.link, target: linkTarget(r.link), junction: isJunction(r.link), current: r.current, previous: r.previous ?? null, legacy: r.legacy ?? null }));
  if (flag('--json')) return say(JSON.stringify({ layout: 'versions', org: ORG, root: ROOT, repos, leases, keep: plan.keep, removable: plan.remove.map((r) => r.dir) }, null, 2));
  say(`Versions layout in ${ROOT}`);
  for (const r of repos) say(`  ${r.name}: ${r.link} -> ${r.target ?? 'MISSING'}${r.junction ? '' : ' (NOT a junction)'}; current ${r.current}, previous ${r.previous ?? '-'}; ${r.kind === 'artifact' ? 'release artifacts' : 'git'}`);
  say('Release folders:');
  for (const k of plan.keep) say(`  keep   ${path.basename(k.dir)}: ${k.why}`);
  for (const r of plan.remove) say(`  unused ${path.basename(r.dir)} (gc --yes removes it)`);
  say(`Running Dodd MCP servers by folder: ${leases.length ? [...new Set(leases.map((l) => path.basename(l.dir)))].map((d) => `${d} x${leases.filter((l) => path.basename(l.dir) === d).length}`).join(', ') : 'none recorded'}`);
}

/** What adopt would move: the core and each pack checkout behind the workspace's moduleRoots. */
function adoptPlan() {
  const problems = [];
  const repos = [{ name: path.basename(SELF_CORE), dir: SELF_CORE }];
  try {
    if (WS) for (const p of packRepos(WS, yamlLib(SCRIPT_CORE))) repos.push({ name: p.name, dir: p.dir });
  } catch (e) {
    problems.push(e.message);
  }
  for (const r of repos) {
    const st = repoState(r.dir, { name: r.name });
    r.version = tag(r.dir);
    r.origin = originUrl(r.dir);
    if (isJunction(r.dir)) problems.push(`${r.dir} is already a junction`);
    if (!r.version) problems.push(`${r.dir} is not exactly at a release tag (prod takes only releases)`);
    if (st.dirtyUnread) problems.push(`whether ${r.dir} has uncommitted changes is not known: git status failed (${st.dirtyUnread})`);
    else if (st.dirty.length) problems.push(`${r.dir} has uncommitted changes`);
    if (!r.origin) problems.push(`${r.dir} has no origin remote`);
    if (r.dir.toLowerCase().includes(`${path.sep}dev${path.sep}`)) problems.push(`${r.dir} is a dev clone: only prod checkouts move into the versions layout`);
    // A pack's link:../../../../dodd-core dependency needs the same depth under the org folder.
    const depth = path.relative(ORG, r.dir).split(path.sep).length;
    const want = r.dir === SELF_CORE ? 1 : 2;
    if (path.relative(ORG, r.dir).startsWith('..') || depth !== want) problems.push(`${r.dir} is not at <org>/${r.dir === SELF_CORE ? '<core>' : 'packages/<pack>'} (org ${ORG}): its release folders would sit at another depth`);
  }
  return { repos, problems };
}

async function adopt() {
  if (selfInfo) fail(`already adopted: this core runs from ${SELF_CORE} (versions.mjs status)`);
  if (readState(ROOT)) fail(`${ROOT}\\state.json exists: the layout is already set up (versions.mjs status), or a previous adopt stopped part-way (versions.mjs undo --yes)`);
  if (!WS) fail('--ws <workspace> is required (its moduleRoots name the packs that move too)');
  const { repos, problems } = adoptPlan();
  say(`Adopt the versions layout in ${ROOT}:`);
  for (const r of repos) say(`  ${r.name} v${r.version ?? '?'}: ${r.dir} -> junction to ${path.join(ROOT, versionDirName(r.name, r.version ?? '?'))}; the folder itself is kept as ${versionDirName(r.name, r.version ?? "?")}-legacy (for undo)`);
  if (problems.length) fail(`not adopting:\n- ${problems.join('\n- ')}`);
  say('Each release folder is a new install (git worktree of a bare clone, pnpm install); nothing in the checkouts changes until the switch at the end.');
  say('Claude sessions may stay open: their Dodd MCP servers keep running; new sessions start from the new folders.');
  if (!YES) return say('\nNothing changed. Run again with --yes to adopt.');
  await refuseWhileDashboardRuns();
  process.chdir(ORG); // this process must not hold a cwd inside a folder it renames
  fs.mkdirSync(ROOT, { recursive: true });
  const state = { repos: {}, phase: 'preparing' };
  // 1. prepare every repo before touching any checkout
  for (const r of repos) {
    const store = path.join(ROOT, `${r.name}.git`);
    if (!fs.existsSync(store)) {
      say(`\n${r.name}: bare store ${store}`);
      execFileSync('git', ['clone', '--bare', '--quiet', r.dir, store], { stdio: 'inherit' });
      execFileSync('git', ['--git-dir', store, 'remote', 'set-url', 'origin', r.origin]);
    }
    const dir = prepareVersion(ROOT, { name: r.name, store }, r.version, { install, log: (s) => say(`  ${s}`) });
    state.repos[r.name] = { link: r.dir, store, current: r.version, previous: null, legacy: path.join(ROOT, `${versionDirName(r.name, r.version)}-legacy`), history: [] };
    r.newDir = dir;
  }
  const smoke = smokeMcp(repos[0].newDir, WS);
  if (!smoke.ok) fail(`the Dodd MCP server of ${repos[0].newDir} did not start: ${smoke.error}. Nothing was switched. Run adopt --yes again after a fix (prepared folders are reused), or delete ${ROOT} to drop them.`);
  say(`\nSmoke test: the new folder's Dodd MCP server answers (${smoke.tools} tools).`);
  writeState(ROOT, state);
  // 2. switch: each checkout aside as -legacy, a junction in its place; on a failure, put back what moved
  const moved = [];
  for (const r of repos) {
    const legacy = state.repos[r.name].legacy;
    try {
      fs.renameSync(r.dir, legacy);
    } catch (e) {
      for (const m of moved.reverse()) { fs.unlinkSync(m.dir); fs.renameSync(state.repos[m.name].legacy, m.dir); }
      fail(`could not move ${r.dir} aside (${e.code}): ${e.code === 'EBUSY' ? 'a process has its working folder inside it (a terminal, an editor, the dashboard). cd out of it or close it, then run adopt --yes again (the prepared folders are reused).' : e.message}. Every checkout is back as it was.`);
    }
    flipLink(r.dir, r.newDir);
    moved.push(r);
    state.repos[r.name].history.push({ at: new Date().toISOString(), from: 'single checkout', to: r.version });
    say(`${r.name}: ${r.dir} -> ${r.newDir}`);
  }
  state.phase = 'adopted';
  writeState(ROOT, state);
  say(`\nAdopted. Start the dashboard (${START}). Updates now install side by side; versions.mjs undo --yes goes back.`);
}

async function undo() {
  const state = readState(ROOT);
  if (!state) fail(`no ${ROOT}\\state.json: nothing to undo`);
  const list = Object.entries(state.repos).filter(([, r]) => r.legacy);
  say('Undo the versions layout:');
  for (const [name, r] of list) {
    const has = fs.existsSync(r.legacy);
    say(`  ${name}: ${r.link} becomes the folder ${has ? path.basename(r.legacy) : '(MISSING: removed by gc --include-legacy)'} again${r.current !== parseVersionDir(r.legacy).version ? ` (release ${parseVersionDir(r.legacy).version}; the junction is at ${r.current} now, and the workspace migrations since stay applied)` : ''}`);
    if (!has) fail(`${r.legacy} is gone: undo needs it. Reinstall the single checkout by hand (docs/setup.md).`);
  }
  say(`  ${ROOT} stays (release folders and stores): delete it once nothing runs from it.`);
  if (!YES) return say('\nNothing changed. Run again with --yes to undo.');
  await refuseWhileDashboardRuns();
  process.chdir(ORG);
  for (const [name, r] of list) {
    if (isJunction(r.link)) fs.unlinkSync(r.link);
    if (fs.existsSync(r.link)) fail(`${r.link} exists and is not a junction: left as it is`);
    fs.renameSync(r.legacy, r.link);
    say(`${name}: ${r.link} is the single checkout again`);
  }
  fs.renameSync(path.join(ROOT, 'state.json'), path.join(ROOT, `state.undone-${Date.now()}.json`));
  say(`\nUndone. Start the dashboard (${START}).`);
}

/** The saved selections of the workspace's update transactions, or null before the first commit. */
function savedSelections() {
  if (!WS) return null;
  const dir = path.join(WS, '.dodd', 'updates', 'selections');
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f)); } catch { return null; } };
  const previous = read('previous.json');
  return previous ? { previous: JSON.parse(previous), current: JSON.parse(read('current.json') ?? 'null'), previousLock: read('previous.lock.json') } : null;
}

function checkArtifactPins(targets) {
  const digest = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  for (const { name, artifact } of targets) {
    if (artifact == null) continue;
    if (typeof artifact.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(artifact.name)
      || !digest(artifact.sha256) || (Object.hasOwn(artifact, 'manifestSha256') && !digest(artifact.manifestSha256))) {
      fail(`${name}: invalid artifact pins in the saved selection. Nothing was changed.`);
    }
  }
}

/** 4.6: back to the previous committed selection, as one transaction of kind rollback. */
async function selectionRollback(state, sel) {
  // Rolling back twice would roll forward: the rollback's own commit saved the selection it left as "previous".
  let lastKind = null;
  try { lastKind = JSON.parse(fs.readFileSync(path.join(txnRoot(WS), sel.current?.txn ?? '-', 'journal.json'), 'utf8')).kind; } catch { /* no journal */ }
  if (lastKind === 'rollback') fail('already at the previous selection: the last transaction was a rollback. Update (upgrade.mjs) moves forward again; nothing was changed');
  const to = sel.previous.repos.map((r) => ({ ...r }));
  checkArtifactPins(to);
  // A repo with no link in that selection was not in the layout yet (dodd packs add or install moved it in since).
  const unlinked = to.filter((t) => !t.link);
  // A repo with a legacy folder had one before it moved in; one without was new at its install.
  const moved = unlinked.filter((t) => state.repos[t.name]?.legacy);
  if (moved.length) fail(`the previous selection is from before ${moved.map((t) => t.name).join(', ')} moved into the versions layout (dodd packs add or install): there is no release folder to go back to, so nothing was changed. Its old folder is ${moved.map((t) => path.join(ROOT, `${versionDirName(t.name, t.version)}-legacy`)).join(', ')}`);
  if (unlinked.length) fail(`Dodd cannot go back past this pack install: ${unlinked.map((t) => t.name).join(', ')} was newly installed by the last change (dodd packs install). Nothing was changed.`);
  const rev = (dir) => { try { return folderRevision(dir); } catch { return null; } };
  const from = to.map(({ artifact: _target, ...t }) => {
    const reg = state.repos[t.name];
    if (!reg) fail(`${t.name} is in the previous selection but not in state.json`);
    const dir = path.join(ROOT, versionDirName(t.name, reg.current));
    const expected = linkTarget(dir);
    if (!expected || !isJunction(reg.link) || linkTarget(reg.link) !== expected) {
      fail(`${t.name}: the registered link ${reg.link} does not point to its current release ${dir}. Restore the current link before rolling back. Nothing was changed.`);
    }
    const artifact = artifactOf(dir);
    return { ...t, link: reg.link, version: reg.current, dir, revision: rev(dir) ?? t.revision, ...(artifact && { artifact }) };
  });
  if (sel.previous.lock.present && !sel.previousLock) fail('the previous selection had a pack lock, but its saved bytes are missing');
  const moving = to.filter((t) => { const f = from.find((x) => x.name === t.name); return f.version !== t.version || f.revision !== t.revision; });
  say(`Roll back to the selection before transaction ${sel.current?.txn ?? '?'}:`);
  for (const t of moving) say(`  ${t.name}: ${from.find((x) => x.name === t.name).version} -> ${t.version} (${fs.existsSync(t.dir) ? t.dir : 'MISSING'})`);
  if (!moving.length) say('  (every repo is at its release in that selection)');
  say(`  dodd.packs.lock.json: ${sel.previous.lock.present ? 'the bytes of that selection' : 'none, as in that selection'}`);
  // A release artifact folder GC removed comes back from versions/cache, offline, re-hashed against the
  // digest the update recorded (the cache's own receipt is not trusted for it); a git folder cannot.
  const fromCache = moving.filter((t) => !fs.existsSync(t.dir) && t.artifact?.sha256);
  for (const t of fromCache) say(`  ${path.basename(t.dir)} was removed: it is extracted again from the cached release artifact`);
  const gone = moving.filter((t) => !fs.existsSync(t.dir) && !fromCache.includes(t));
  if (gone.length) fail(`prev-missing: ${gone.map((t) => t.dir).join(', ')} ${gone.length > 1 ? 'are' : 'is'} gone; nothing was changed`);
  const toLock = sel.previous.lock.present ? sel.previousLock : null;
  try { checkSelection({ repos: to, lock: sel.previous.lock, lockBytes: toLock }, ROOT, { allowMissing: fromCache.map((t) => t.dir) }); }
  catch (error) { fail(`${error.message}. Nothing was changed.`); }
  // A release artifact folder is checked before anything switches to it: a changed one is refused.
  const replace = judgeChanged(await changedArtifacts(moving), state);
  say(flag('--revert-migrations') ? 'The migration run of that transaction is reverted too.' : 'Workspace migrations stay applied (--revert-migrations reverts the run of the transaction you leave).');
  if (!YES) return say('\nNothing changed. Run again with --yes to roll back.');
  await refuseWhileDashboardRuns();
  let b;
  // begin() writes the journal; a disk that refuses it must end in a sentence, not a stack trace (update-acceptance --faults, f-journal-write)
  try { b = begin({ workspace: WS, root: ROOT, kind: 'rollback', from: { repos: from } }); }
  catch (error) { fail(error.code === 'txn-write' ? `${error.message}. Nothing was switched, and the half-made journal was removed.` : error.message); }
  if (!b.ok) fail(`${b.code}: ${b.message}`);
  const { txn } = b;
  try {
    await reextract(replace, state);
    for (const t of fromCache) {
      try {
        await prepareArtifactVersion(ROOT, { name: t.name, artifact: t.artifact.name }, t.version, { cacheOnly: true, expect: { commit: t.revision, sha256: t.artifact.sha256, manifestSha256: t.artifact.manifestSha256 }, log: (s) => say(`  ${s}`) });
      } catch (error) {
        throw new Error(`prev-missing: ${t.dir} is gone and cannot be extracted again from the cache (${error.message})${t.name === 'dodd-core' ? `. Download that release again, then roll back again: node "${path.join(CORE_LINK, 'ops/scripts/fetch-release.mjs')}" --org "${ORG}" --tag v${t.version}` : ''}`, { cause: error });
      }
    }
    advance(txn, 'prepared', { to: { repos: to }, toLock });
  } catch (error) {
    advance(txn, 'abandoned', { result: { code: 'rollback-prepare-failed' } });
    fail(`${error.message}. Nothing was switched.`);
  }
  advance(txn, 'switching');
  try {
    const target = loadSelection(txn, 'to');
    target.state = stateAfter(ROOT, from, to, { rollback: true });
    ensureSelection(target, { workspace: WS, root: ROOT, order: 'switch' });
    for (const s of ['switched', 'migrated', 'verified']) advance(txn, s);
    advance(txn, 'committed', { result: { code: 'committed' } });
  } catch (e) {
    const back = rollbackTxn(txn);
    fail(`${e.message}; ${back.state === 'rolled-back' ? 'nothing changed' : `the rollback ended ${back.state}: run ${recoverCommand(WS)}`}`);
  }
  for (const t of moving) say(`${t.name}: ${t.link} -> ${t.dir}`);
  if (flag('--revert-migrations') && sel.current?.txn) {
    let run = null;
    try { run = JSON.parse(fs.readFileSync(path.join(txnRoot(WS), sel.current.txn, 'journal.json'), 'utf8')).migrationRun; } catch { /* no journal */ }
    if (run) {
      const r = revertMigrationRun(WS, run);
      say(r.state === 'reverted' ? `Migration run ${run} reverted.` : `Migration run ${run} is partial; changed since, left alone: ${r.conflicts.join(', ')}`);
      const twice = r.state === 'reverted' ? null : rulesTwice(WS, SCRIPT_CORE);
      if (twice) say(twice);
      if (r.state !== 'reverted') process.exitCode = 1;
    } else say('That transaction ran no migrations.');
  }
  say(`\nRolled back. Start the dashboard (${START}).`);
}

async function rollback() {
  // A workspace named but not one (no content/, no config) would silently skip its saved selections.
  if (wsArg && !WS) fail(`${path.resolve(wsArg)} is not a Dodd workspace (no content/ folder and no dodd.config.yaml): rollback needs the workspace whose update it undoes; nothing was changed`);
  // The plan is made under the lock: no dodd setup or update moves a link or state.json meanwhile.
  if (YES) holdInstallLock();
  const state = readState(ROOT);
  if (!state) fail('not in the versions layout: rollback needs it');
  const sel = savedSelections();
  if (sel) return selectionRollback(state, sel);
  // Before the first committed transaction there is no selection: each repo goes back to its own previous release.
  const moves = Object.entries(state.repos).filter(([, r]) => r.previous);
  if (!moves.length) fail('no previous release recorded for any repo');
  say('Roll back:');
  for (const [name, r] of moves) {
    const dir = path.join(ROOT, versionDirName(name, r.previous));
    say(`  ${name}: ${r.current} -> ${r.previous} (${fs.existsSync(dir) ? dir : 'MISSING'})`);
    if (!fs.existsSync(dir)) fail(`${dir} is gone`);
  }
  const targets = moves.map(([name, r]) => ({
    name, version: r.previous, dir: path.join(ROOT, versionDirName(name, r.previous)),
    role: name === 'dodd-core' ? 'core' : 'pack', link: r.link, artifact: null, revision: null,
  }));
  const replace = judgeChanged(await changedArtifacts(targets), state);
  say('Workspace migrations are not undone; check the upgrade notes of the release you leave.');
  if (!YES) return say('\nNothing changed. Run again with --yes to roll back.');
  await refuseWhileDashboardRuns();
  const held = lockLegacyRollback({ workspace: WS, root: ROOT });
  if (!held.ok) fail(`${held.code}: ${held.message}`);
  process.on('exit', held.release);
  try { await reextract(replace, state); }
  catch (error) { fail(`${error.message}. Nothing was switched.`); }
  // The new state first, before anything moves (state.json written by the bootstrap CLI has no history);
  // then the links, each put back if a later one fails; then state.json, as the update transaction orders it.
  const next = structuredClone(state);
  for (const [name, r] of moves) {
    const n = next.repos[name];
    n.history = [...(r.history ?? []), { at: new Date().toISOString(), from: r.current, to: r.previous, rollback: true }];
    let kind;
    try { kind = folderKind(path.join(ROOT, versionDirName(name, r.previous))); } catch (e) { fail(`${e.message}; nothing was changed`); }
    n.kind = kind ?? r.kind;
    [n.current, n.previous] = [r.previous, r.current];
  }
  const touched = []; // every link this rollback may have changed, the one whose own flip failed included
  let step = null;
  try {
    for (const [name, r] of moves) {
      step = `move ${r.link}`;
      touched.push([name, r]);
      flipLink(r.link, path.join(ROOT, versionDirName(name, r.previous)));
    }
    step = `write ${path.join(ROOT, 'state.json')}`;
    writeState(ROOT, next);
  } catch (e) {
    // Put each link back to the release state.json still names, each on its own: one that fails does not stop the rest.
    const stuck = [];
    for (const [name, r] of touched.reverse()) {
      try { flipLink(r.link, path.join(ROOT, versionDirName(name, r.current))); } catch (back) { stuck.push(`${r.link} (${back.code ?? back.message})`); }
    }
    fail(`could not ${step} (${e.code ?? e.message}). ${stuck.length
      ? `These links could not be put back and still point at the release rolled back to, while state.json names the one before: ${stuck.join(', ')}. Point each at its current release in ${ROOT} by hand (versions.mjs status shows them).`
      : 'Every link is back on its current release and state.json is unchanged: nothing was rolled back.'}`);
  }
  say(`\nRolled back. Start the dashboard (${START}).`);
}

function gc() {
  if (!readState(ROOT)) fail('not in the versions layout');
  // Under versions/.install.lock: no install reuses, or writes, what gc removes.
  if (YES) holdInstallLock();
  const named = WS ? selectionDirs(WS) : [];
  const plan = gcPlan(ROOT, { includeLegacy: flag('--include-legacy'), named });
  // Cached release artifacts of the current and previous releases stay (a rollback re-extracts from them).
  const cache = cacheGcPlan(ROOT, { keep: named.map((n) => parseVersionDir(n.dir)).filter(Boolean) }).map((dir) => ({ dir, store: null }));
  const leftovers = extractLeftovers(ROOT);
  for (const k of plan.keep) say(`keep   ${path.basename(k.dir)}: ${k.why}`);
  // Never removed by gc: it may be the only copy of that release left (a put-back that failed).
  for (const a of changedAsides(ROOT)) say(`keep   ${path.basename(a)}: a changed release folder --reextract set aside; delete it by hand once you no longer need it`);
  if (!plan.remove.length && !cache.length && !leftovers.length) return say('Nothing to remove.');
  for (const r of [...plan.remove, ...cache]) say(`remove ${path.relative(ROOT, r.dir)}`);
  for (const f of leftovers) say(`remove ${path.basename(f)} (left by an interrupted install)`);
  if (!YES) return say('\nNothing changed. Run again with --yes to remove them.');
  for (const r of [...plan.remove, ...cache]) {
    const res = removeVersionDir(r.store, r.dir);
    say(`${path.relative(ROOT, r.dir)}: ${res.why}`);
  }
  const left = removeExtractLeftovers(ROOT);
  for (const f of left.removed) say(`${path.basename(f)}: removed`);
  for (const k of left.kept) say(`${path.basename(k.path)}: still in use (${k.why}), kept`);
}

const commands = { status, adopt, undo, rollback, gc };
if (!commands[cmd]) fail('usage: versions.mjs <status|adopt|undo|rollback|gc> [--ws <workspace>] [--yes] (see the header)', 2);
// 4.6: an unfinished update transaction blocks everything but its recovery.
const pendingTxn = WS ? pendingTransaction(WS) : null;
if (pendingTxn && cmd !== 'status') fail(`txn-pending: ${pendingNotice(pendingTxn, WS)}`);
await commands[cmd]();
