#!/usr/bin/env node
// Upgrade this core checkout, and the workspace's packs, to their newest
// releases. Run from the core checkout. docs/shipping.md has the process.
//
//   node ops/scripts/upgrade.mjs --check [--json]   # what is new, changes nothing but the fetch
//   node ops/scripts/upgrade.mjs [--to <version>] [--ws <workspace>] [--yes]
//   node ops/scripts/upgrade.mjs --only <pack id> --ws <workspace> [...]   # one pack: the core and the other
//                                                   packs stay, and only that pack's pin changes
//   node ops/scripts/upgrade.mjs --from <bundle> [...]   # no remote: a bundle from release.mjs --bundle
//   --stop-mcp   when the only processes holding the checkouts are Dodd MCP servers
//                (open Claude sessions, idle or not), stop them instead of refusing;
//                those sessions lose the Dodd tools until restarted
//   --port <n>   the dashboard's port (default 38472): it must not be running
//
// It fetches the release tags of the core and of each pack (the git checkouts
// behind the workspace's moduleRoots: lib/releases.mjs), shows the changelogs
// between each one's version and its newest release (with each release's upgrade
// steps, from changelog/<version>.md at the target tag, else the CHANGELOG's
// "### Upgrade notes"; the core's and every pack's), and, after your yes:
// 1. refuses over uncommitted changes, local commits a release does not contain
//    (push them as a branch first), a checkout not on main, and processes running
//    from these checkouts (the dashboard, the Dodd MCP server of open Claude
//    sessions): installing over files they hold open fails on Windows;
// 2. fast-forwards each to its release tag, then runs pnpm install (and, in the
//    core, ensure-native);
// 3. runs the new release's workspace migrations (migrate.mjs: it shows them and
//    asks, unless --yes, which still only applies the automatic ones) and its
//    doctor.mjs, then prints the upgrade steps that need a person; a log goes to
//    <workspace>/.dodd/upgrades/.
// --to picks the core's version. Each pack goes to its newest release whose dodd.pack.yaml
// host.core range holds the target core (lib/upgrade-launch.mjs selectPackReleases), or stays.
// A pack that no release fits blocks the upgrade before anything stops, unless the owner passes
// --allow-stopped <pack id> (repeatable): the pack then stays installed at its version and the
// gate holds it on the new core, with its settings, state and history kept. Its pin in
// dodd.packs.lock.json still names that version. Name it again for each update until a release fits.
// --check --json lists `blockers` (text) and `problems` ({ code, pack?, message }) beside them.
//
// In the versions layout (versions.mjs adopt; lib/versions.mjs), steps 1 and 2 differ:
// nothing is installed over a running checkout. Each moving repo's new release goes into
// its own folder (versions/<name>@<version>: a worktree of the repo's bare store, pnpm
// install, ensure-native) while everything runs; the core's Dodd MCP server is smoke-
// tested from it; only then do the junctions move. Open Claude sessions are no blocker:
// each keeps the release folder its Dodd MCP server started from, and new sessions get
// the new one. Only the dashboard must be stopped (update.mjs does that). Afterwards the
// release folders nothing uses are removed (current, previous and leased ones are kept);
// versions.mjs rollback --yes points the junctions back.
//
// Release artifacts (docs/shipping.md, "Release artifacts"): a core installed from one (dodd setup, or
// the bootstrap CLI) updates from GitHub Releases that carry this platform's artifact, and its new
// release goes into versions/<name>@<version> as a verified artifact (lib/versions.mjs
// prepareArtifactVersion: no git, no pnpm install). --dist artifact moves a git core of the versions
// layout to release artifacts at its next release; the git folder stays as the previous release.
// --from <folder> is then a folder of downloaded release files instead of a bundle.
//
// The update transaction (v0.52 E+F contract 4.3; lib/upgrade-txn.mjs): an apply is one journaled
// transaction under <workspace>/.dodd/updates/txn/<id>/, so a failure or a crash always leaves one
// consistent selection (core and pack links, dodd.packs.lock.json, state.json, migrated files).
//   --phase prepare --expected-plan <id> --ws <ws>   install and check everything while the dashboard
//                                                   runs; prints {"txn":"<id>"} as its last line
//   --phase commit   --txn <id> --ws <ws>            dashboard stopped: switch, migrate, verify (V1-V3)
//   --phase finalize --txn <id> --ws <ws>            record the commit, remove unused release folders
//   --phase rollback --txn <id> --ws <ws>            back to the *from* selection
//   --recover --ws <ws> [--yes] [--keep-changes]     finish a crashed transaction (never a forward step);
//                                                   --keep-changes ends a rollback-incomplete one, keeping
//                                                   the files changed since its migration run
//   --owner-pid <pid>                                the driver holding the update lock (update.mjs's pid)
// Without --phase an apply runs every phase in one go, with the dashboard stopped, as before. An
// apply needs a workspace (the journal lives there). A failed switch, migration run (V3) or check of
// the to-core's gate (V2) rolls back before this command exits.
import './lib/no-background-compile.mjs'; // first: it starts this command again
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { execFileSync, spawnSync } from '../../packages/core-lib/src/child-process.mjs';
import { maskSecrets } from '../../packages/core-lib/src/mask-secrets.mjs';
import { windowsPowerShell } from '../../packages/core-lib/src/program-paths.mjs';
import { fileURLToPath } from 'node:url';
import { commandHelp } from './lib/command-options.mjs';
import { compareVersions, localDate, sectionsBetween } from './lib/changelog.mjs';
import { runTee } from './lib/tee.mjs';
import { configFileOf, stateDirOf } from './lib/legacy-names.mjs';
import { checkPnpmVersion, installRelease, needsPackages, PnpmVersionError, runPnpm } from './lib/pnpm.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { stopDashboardExtensions } from './lib/dashboard-extension-stop.mjs';
import { listenerPids, liveDashboardClaim } from './lib/dashboard-ownership.mjs';
import { psQuote, writePsFile } from './lib/powershell.mjs';
import { MAIN_REF, artifactRepoState, changelogBetween, fastForward, fetchTags, packRepos, repoState, upgradeNotesBetween, upgradeNotesFromFolder, upgradeProblems } from './lib/releases.mjs';
import { GIT_MAX_BUFFER, gitFailure } from './lib/git-status.mjs';
import { keepChanges, keepCommits, undoHalfway } from './lib/way-back.mjs';
import { installedRevision, recordCliUpgrade, writeReceiptAtomic } from './lib/update-receipts.mjs';
import { codexMisfits, codexText } from './lib/codex-doctor-rows.mjs';
import { rulesNews } from './lib/core-rules-said.mjs';
import { cacheGcPlan, gcPlan, liveLeases, parseVersionDir, prepareArtifactVersion, prepareVersion, readState, removeExtractLeftovers, removeVersionDir, samePath, smokeMcp, takeInstallLock, versionDirName, versionInfo } from './lib/versions.mjs';
import { CORE_REPO, readManifest } from './lib/release-artifact.mjs';
import { nodeFloor } from './lib/node-floor.mjs';
import { checkPinsStay, checkTargetLaunch, checkTargetPackRanges, selectPackReleases, upgradeRevisions } from './lib/upgrade-launch.mjs';
import { pagesShown } from './lib/page-check.mjs';
import { pendingNotice, pendingTransaction, recoverCommand, stillRun } from './lib/update-transaction.mjs';
import { coreDist } from '../../packages/core-lib/src/core-dist.mjs';
import { instanceValue } from '../../packages/core-lib/src/linear-text.mjs';
import { commit, dashboardOnTo, finalize, fromRepos, listening, phaseTxn, prepare, recoverWs, rollbackTxn, runOfTxn, selectionDirs } from './lib/upgrade-txn.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// The versions layout: this core runs from versions/<name>@<version> behind a junction.
const VINFO = versionInfo(CORE);
const LAYOUT = VINFO ? 'versions' : 'single';
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) { console.log(commandHelp('upgrade')); process.exit(0); }
const flag = (n) => argv.includes(n);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const opts = (n) => argv.flatMap((a, i) => (a === n && argv[i + 1] !== undefined ? [argv[i + 1]] : []));
const ALLOW_STOPPED = [...new Set(opts('--allow-stopped'))].sort();
const PHASE = opt('--phase');
// --only <pack id> (checked below): an empty or missing id must never read as "everything".
const ONLY = flag('--only') ? opt('--only') ?? '' : null;
// Tests only: DODD_UPGRADE_FAULT=<point> ends this process at one of update-transaction.mjs's fault
// points (before:<step>, after:<step>, gap:<repo>, rollback:migrations; artifact:extracted and
// artifact:receipt inside a release artifact's install), as a crash would. artifact:rename-busy is no
// crash: the artifact's commit rename fails twice with EBUSY, as Windows does while a scanner reads the folder.
const fault = (point) => {
  if (point !== process.env.DODD_UPGRADE_FAULT) return;
  console.error(`upgrade: fault injected at ${point}`);
  process.exit(70);
};
/** The rename-busy fault: the first two commit renames fail with EBUSY (retried by lib/versions.mjs). */
const renameBusy = () => {
  let n = 0;
  return () => {
    if (process.env.DODD_UPGRADE_FAULT !== 'artifact:rename-busy' || n++ >= 2) return;
    console.error('upgrade: fault injected: EBUSY at the commit rename');
    throw Object.assign(new Error('EBUSY: resource busy or locked (injected)'), { code: 'EBUSY' });
  };
};
if (PHASE && !['prepare', 'commit', 'finalize', 'rollback'].includes(PHASE)) {
  console.error(`upgrade: unknown --phase ${PHASE} (prepare, commit, finalize or rollback)`);
  process.exit(2);
}
const JSON_OUT = flag('--json');
// The dashboard's port: it runs from the core, so it must be stopped (update.mjs passes its --port).
const DASH_PORT = Number(opt('--port') || 38472);
let receiptError = null;
// The log, the receipt and what update.mjs reads all come from the lines below, so keys and passwords are hidden there.
const hidden = (text) => maskSecrets(text, () => '<redacted>', { ids: true });
const fail = (said) => {
  const msg = hidden(said);
  receiptError = msg;
  if (JSON_OUT) console.log(JSON.stringify({ error: msg }));
  else console.error(`upgrade: ${msg}`);
  process.exit(2);
};
if (ONLY !== null) {
  if (!ONLY || ONLY.startsWith('-')) fail('--only needs a pack id');
  if (ONLY === 'core') fail('the core cannot be updated alone: it moves together with its packs (run without --only)');
  if (opt('--to')) fail('--to picks the core\'s version, which --only leaves as it is');
}
// The release source (lib/releases.mjs): a core installed from a release artifact updates from
// release artifacts; --dist artifact moves a git core of the versions layout to them at its next
// release (the git folder it leaves stays as previous, so versions.mjs rollback goes back to it).
const ARTIFACT_CORE = coreDist(CORE) === 'artifact';
if (opt('--dist') && !['git', 'artifact'].includes(opt('--dist'))) fail(`unknown --dist ${opt('--dist')} (git or artifact)`);
if (ARTIFACT_CORE && opt('--dist') === 'git') fail('this core is a release artifact: it updates from release artifacts only (versions.mjs rollback goes back to a git release folder you had)');
const DIST = ARTIFACT_CORE || opt('--dist') === 'artifact' ? 'artifact' : 'git';
// adopt moves git checkouts at a release tag: an artifact core outside the layout is reinstalled instead.
if (ARTIFACT_CORE && !VINFO) fail(`this core is a release artifact outside the versions layout (no versions/state.json names ${CORE}), so it cannot update in place, and versions.mjs adopt takes only git checkouts: reinstall it. Move ${CORE} aside, then run npx @dodd-zone/dodd@latest setup --org "${path.dirname(CORE)}" (it installs the newest release into the versions layout and links ${path.basename(CORE)} to it); your workspace stays as it is`);
if (DIST === 'artifact' && !VINFO) fail('release artifacts install only into the versions layout: run versions.mjs adopt first');
const git = (...a) => execFileSync('git', a, { cwd: CORE, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER }).trim();
/** The files of a pack folder that were changed or added since its release; null when Git can't say. What Git ignores and installed packages are left out. */
const ownFiles = (dir) => { try { return [...new Set([['diff', '--name-only', '-z', 'HEAD'], ['ls-files', '--others', '--exclude-standard', '--exclude=node_modules', '-z']]
  // autocrlf=input: a folder that differs only in its Windows line endings has no edit, whatever the Git setting is now.
  .flatMap((args) => execFileSync('git', ['-C', dir, '-c', 'core.autocrlf=input', ...args], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 }).split('\0')).filter(Boolean))]; } catch { return null; } };
const out = [];
const say = (text = '') => { const line = hidden(text); if (!JSON_OUT) console.log(line); out.push(line); };
// A Node below the floor is a warning on stderr (stdout stays clean for --json), never a stop.
const nodeNote = nodeFloor();
if (nodeNote.level !== 'ok') console.error(`upgrade: warning: Node ${nodeNote.text}`);

const current = JSON.parse(fs.readFileSync(path.join(CORE, 'package.json'), 'utf8')).version;
const wsArg = opt('--ws') || process.env.DODD_HOME;
const WS = wsArg && fs.existsSync(path.join(wsArg, 'content')) ? path.resolve(wsArg) : null;
const receiptStarted = new Date().toISOString();
const receiptRepos = [installedRevision(CORE)];
// The versions layout installs a moving repo in a new release folder and moves its junction
// there: from the moment the junction moves, the receipt's "after" is read in that folder.
// Keyed by the folder in "before" (the core's receipt name is "core", not its repo name).
const movedTo = new Map();
let receiptState = 'failed';
// Exit also covers preflight/install failures. --check never writes a receipt.
// A phase or recovery run is one step of a driver (update.mjs), which keeps its own record.
if (WS && !flag('--check') && !PHASE && !flag('--recover')) {
  process.on('uncaughtExceptionMonitor', (e) => { receiptError = hidden(e.message); });
  process.on('exit', (code) => {
    try {
      recordCliUpgrade(stateDirOf(WS), {
        state: code ? 'failed' : receiptState, startedAt: receiptStarted, at: new Date().toISOString(),
        parentAttempt: opt('--update-attempt') || null, before: receiptRepos,
        after: receiptRepos.map((repo) => installedRevision(movedTo.get(repo.dir) ?? repo.dir, repo.name)),
        error: receiptError || (code ? `upgrade exited ${code}` : null),
      }, [...out, ...(receiptError ? [receiptError] : [])].join('\n'));
    } catch (e) { console.error(`upgrade: could not save completion receipt: ${e.message}`); }
  });
}
const instance = (() => {
  if (!WS) return null;
  const p = configFileOf(WS);
  if (!fs.existsSync(p)) return null;
  return instanceValue(fs.readFileSync(p, 'utf8'), 'name', /([\w-]+)/, { acrossLines: true }) ?? null;
})();

// ------------------------------------------------------------------ transaction steps

/** The npm packages and, in a core, ensure-native. A release folder gets what it needs to run; a single checkout
 *  (`frozen: false`) may be somebody's working copy, so it gets its author's tools too. */
function installDeps(dir, { frozen = true } = {}) {
  if (frozen) installRelease(dir);
  else if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml')) && runPnpm(['install', '--config.confirm-modules-purge=false'], { cwd: dir }) !== 0) throw new Error(`pnpm install failed in ${dir}`);
  const native = path.join(dir, 'ops', 'scripts', 'ensure-native.mjs');
  if (fs.existsSync(native) && spawnSync(process.execPath, [native], { stdio: 'inherit' }).status !== 0) throw new Error(`ensure-native failed in ${dir}`);
}
const moved = (j) => j.to.repos.filter((t) => j.from.repos.find((f) => f.name === t.name)?.revision !== t.revision);
const coreMovedIn = (j) => moved(j).some((r) => r.role === 'core');

/** Probe beside the target manifest so Corepack sees the new pin, even across a major upgrade. */
function checkTargetPnpm({ dir, revision }) {
  const files = git('-C', dir, 'ls-tree', '--name-only', revision, '--', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml').split('\n');
  if (!files.includes('pnpm-lock.yaml') || !files.includes('package.json')) return;
  if (VINFO && !needsPackages((f) => (files.includes(f) ? git('-C', dir, 'show', `${revision}:${f}`) : null))) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-upgrade-pnpm-'));
  try {
    fs.writeFileSync(path.join(scratch, 'package.json'), git('-C', dir, 'show', `${revision}:package.json`));
    checkPnpmVersion(scratch);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Only the current switch can prove which checkout stopped before install. Recovery cannot assume it.
let refusedBeforeInstall;
/** D24: a single checkout moves by fast-forward, then installs. */
function switchSingle(j) {
  for (const t of moved(j)) {
    const was = j.from.repos.find((f) => f.name === t.name).revision;
    fastForward(t.dir, t.version, t.revision);
    say(`\n${t.role === 'core' ? 'Core' : `Pack ${t.name}`} at v${t.version} (${t.revision.slice(0, 7)}, was ${was.slice(0, 7)}).`);
    try { installDeps(t.dir, { frozen: false }); } catch (e) {
      if (e instanceof PnpmVersionError) refusedBeforeInstall = t.dir;
      throw e;
    }
  }
}
/** What the way back had to save, for the last line. */
let keptNote = '';
/** Its rollback: each checkout back at its *from* revision and installed again. Idempotent. A change made since the update
 *  looked is copied into the workspace first; what a fast-forward that stopped halfway wrote is taken back. */
function restoreSingle(j) {
  const note = (text) => { say(text); keptNote += ` ${text}`; };
  const some = (files) => `${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}`;
  for (const f of j.from.repos) {
    const base = path.join(stateDirOf(WS), 'updates', 'kept', j.id, f.name);
    const up = path.dirname(base);
    const earlier = fs.existsSync(up) ? fs.readdirSync(up).filter((n) => n === f.name || (n.startsWith(`${f.name}-`) && /^\d+$/.test(n.slice(f.name.length + 1)))) : [];
    if (earlier.length) note(`An earlier try to go back copied files of ${f.name} to ${earlier.map((n) => path.join(up, n)).join(' and ')}.`);
    const head = execFileSync('git', ['-C', f.dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const to = j.to?.repos.find((t) => t.name === f.name)?.revision;
    if (head === f.revision) {
      const torn = to && to !== f.revision ? undoHalfway(f.dir, f.revision, to, base) : undefined;
      if (torn) note(`${torn.files.length} file(s) of ${f.name} held only the beginning of the new version. The update was stopped while it wrote them, or somebody shortened them since: copied to ${torn.kept}: ${some(torn.files)}.`);
      continue;
    }
    const { files, kept } = keepChanges(f.dir, head, f.revision, base);
    const commits = keepCommits(f.dir, head, to, j.id);
    if (files.length) note(`${files.length} file(s) of ${f.name} were changed since the update looked, copied to ${kept}: ${some(files)}.`);
    if (commits) note(`${f.name} was at a commit that is not of this update (${head.slice(0, 7)}): git keeps it as ${commits} in ${f.dir}.`);
    execFileSync('git', ['-C', f.dir, 'reset', '--quiet', '--hard', f.revision]);
    say(`${f.name}: back at ${f.revision.slice(0, 7)}`);
    if (f.dir === refusedBeforeInstall) continue;
    try { installDeps(f.dir, { frozen: false }); } catch (e) {
      if (!(e instanceof PnpmVersionError)) throw e;
      console.error(`upgrade: restored Git but dependencies may have changed. ${e.message} Run pnpm install in ${f.dir} before restarting.`);
    }
  }
}
/** The to-core's migrations (V3), journaled under this transaction; only when the core moves. */
async function migrateWith(toCore, txnId, coreMoved) {
  if (!coreMoved) return { ok: true, run: null };
  say(`\nMigrating the workspace ${WS}:`);
  // stdin stays the terminal's (a migration may ask); what it prints is shown as it comes and kept for the log.
  const mig = await runTee(process.execPath, [path.join(toCore, 'ops', 'scripts', 'migrate.mjs'), '--ws', WS, '--apply', '--txn', txnId, '--rules-later', ...(flag('--yes') ? ['--yes'] : [])]);
  for (const line of mig.output.replace(/\r/g, '').trimEnd().split('\n')) if (line.trim()) out.push(hidden(`  ${line}`));
  say(mig.status === 0 ? '  migrations: done (any that need your yes are listed above)' : `  migrations: FAILED (exit ${mig.status}, see above)`);
  return { ok: mig.status === 0, run: runOfTxn(WS, txnId), error: `workspace migrations exited ${mig.status}` };
}
/** doctor.mjs of the to-core: a report, never a rollback (D17). */
let codexRows = [];
/** Said last, so it is not lost in the middle of doctor's table. */
function sayCodex() {
  if (codexRows.length) say(codexText(codexRows));
}
/** What the update did to Dodd's rules in the workspace; only now, when nothing before the commit goes back any more. */
const rulesOf = (j) => (coreMovedIn(j) ? rulesNews(WS, j.to.repos.find((r) => r.role === 'core').dir, j.migrationRun) : []);
function doctorWith(toCore) {
  say('\nChecking the install (doctor.mjs):');
  const doc = spawnSync(process.execPath, [path.join(toCore, 'ops', 'scripts', 'doctor.mjs'), '--ws', WS, ...(opt('--port') ? ['--port', String(DASH_PORT)] : [])], { encoding: 'utf8' });
  for (const line of `${doc.stdout || ''}${doc.stderr || ''}`.trimEnd().split('\n')) say(line);
  codexRows = codexMisfits(doc.stdout);
  if (doc.status !== 0) {
    // Name the failed rows, so the Updates card says what to fix, not just the exit code.
    const fails = [...(doc.stdout || '').matchAll(/^\s*FAIL\s+([^:\n]+):/gm)].map((m) => m[1].trim());
    receiptError = [receiptError, `doctor exited ${doc.status ?? 1}${fails.length ? ` (failed: ${fails.join(', ')})` : ''}; versions.mjs rollback --yes goes back`].filter(Boolean).join('; ');
    process.exitCode = 1;
  }
}
/** Release folders nothing uses any more: current, previous, legacy and leased ones stay. Only after a commit. */
function gcNow(root) {
  if (!root) return;
  // Under versions/.install.lock: no dodd setup reuses or installs a folder while it goes. Skipped while one runs.
  let release;
  try { release = takeInstallLock(root); } catch (e) { return say(`Old release folders kept for now: ${e.message}`); }
  try {
    const named = selectionDirs(WS);
    for (const r of gcPlan(root, { named }).remove) say(`Old release folder ${path.basename(r.dir)}: ${removeVersionDir(r.store, r.dir).why}`);
    // Cached artifacts of the current and previous releases stay: a rollback re-extracts a removed folder from them.
    const keep = named.map((n) => parseVersionDir(n.dir)).filter(Boolean);
    for (const dir of cacheGcPlan(root, { keep })) say(`Old cached artifact ${path.basename(dir)}: ${removeVersionDir(null, dir).why}`);
    const left = removeExtractLeftovers(root);
    for (const f of left.removed) say(`Removed ${path.basename(f)}, left by an interrupted install`);
    for (const k of left.kept) say(`Kept ${path.basename(k.path)}, left by an interrupted install: still in use (${k.why})`);
  } catch (e) {
    // After the commit: clean-up that fails is reported, never a failed update. versions.mjs gc --yes tries again.
    say(`Old release folders: clean-up stopped (${e.message}); versions.mjs gc --yes tries again`);
  } finally {
    release();
  }
}
/** Commit with the dashboard stopped; a failure has rolled back when this fails. */
async function commitTxn(txn) {
  if (await listening(DASH_PORT)) {
    rollbackTxn(txn); // nothing switched yet: abandoned
    fail(`the dashboard still listens on port ${DASH_PORT}: stop it first. Nothing was switched.`);
  }
  // Stop detached desktop extensions before replacing their installed code.
  stopDashboardExtensions(WS, yamlLib(CORE), say);
  try {
    const j = await commit(txn, { migrate: (toCore, j) => migrateWith(toCore, txn.id, coreMovedIn(j)), switchSingle, restoreSingle, fault, log: (s) => say(`  ${s}`) });
    for (const t of moved(j)) if (t.link) { movedTo.set(path.resolve(j.from.repos.find((f) => f.name === t.name).dir), t.dir); say(`${t.name}: ${t.link} -> ${t.dir}`); }
    return j;
  } catch (e) {
    const back = e.rolledBack;
    fail(`${hidden(e.message)}. ${back?.state === 'abandoned' ? 'Nothing was switched; the running release is unchanged.'
      : back?.state === 'rolled-back' ? `Rolled back: the previous release set is back in place.${keptNote}`
      : back?.state === 'rollback-incomplete' ? `Rolled back, except files changed since the migration ran: ${back.result?.conflicts?.join(', ') || back.result?.message}.${keptNote}`
        : `The rollback did not finish (${hidden(e.rollbackError?.message ?? 'unknown')}): run ${recoverCommand(WS)}`}`);
  }
}

// ------------------------------------------------------------------ phase commands and recovery

if (flag('--recover') || (PHASE && PHASE !== 'prepare')) {
  if (!WS) fail('pass --ws <workspace>');
  if (flag('--recover')) {
    const pending = pendingTransaction(WS);
    if (pending && !flag('--yes')) {
      say(`Transaction ${pending.id} is ${pending.state}. Recovery ${['preparing', 'prepared'].includes(pending.state) ? 'abandons it (nothing was switched)'
        : pending.state === 'rollback-incomplete' ? `tries the rollback again; files changed since the migration ran stay as they are unless restored first. ${pending.result?.message ?? ''} With --keep-changes it records them and finishes as rolled-back`
          : 'rolls it back to the selection it started from, or commits it if it had finished and its dashboard runs'}. Run again with --yes.`);
      process.exit(0);
    }
    // A driver (update.mjs) has stopped the dashboard itself. By hand, one that runs is found on its own port, and
    // nothing is moved under it. A finished update whose dashboard runs is only recorded, and the other states move no link.
    // A launcher that has claimed its port and does not answer yet runs from these folders too.
    let claim = null;
    if (!opt('--port')) try { claim = liveDashboardClaim(WS); } catch { /* no claim to read */ }
    const port = claim?.port ?? DASH_PORT;
    if (pending && !opt('--owner-pid') && !['preparing', 'prepared', 'rollback-incomplete', 'invalid'].includes(pending.state)
      && (claim || await listening(port)) && !(pending.state === 'verified' && dashboardOnTo(WS, port)(pending))) {
      // No --port and no claim: the default port may be another program's, or another workspace's. That must not block this for good.
      if (!claim && !opt('--port')) fail(`something answers on port ${port}. If it is this workspace's dashboard, it runs from the folders this moves: stop it first (dodd stop), then run this again. If it is something else, run this again with --port and the port this workspace's dashboard uses, or any free one. Nothing was changed.`);
      fail(`the dashboard runs on port ${port}, from the folders this moves. Stop it first (dodd stop${port === 38472 ? '' : ` --port ${port}`}), then run this again. Nothing was changed.`);
    }
    // A driver that died may not have asked the new dashboard for a page. Recovery asks before it records the update as done.
    // One that still runs asks by itself, and the recovery below refuses.
    if (pending?.state === 'verified' && !stillRun(pending) && !opt('--owner-pid') && dashboardOnTo(WS, port)(pending)) {
      say('Asking the dashboard for a page (up to 3 minutes).');
      const seen = await pagesShown(port, { timeoutMs: 180_000 });
      if (!seen.ok) fail(`the dashboard on port ${port} does not show its pages (${seen.why}). Stop it (dodd stop${port === 38472 ? '' : ` --port ${port}`}), then run this again${port === 38472 ? '' : ` with --port ${port}`}: that goes back to the previous version. Nothing was changed.`);
    }
    const r = recoverWs(WS, { port, restoreSingle, fault, keepChanges: flag('--keep-changes'), ownerPid: Number(opt('--owner-pid')) || process.pid });
    if (!r.ok) fail(`${r.code}: ${r.message}`);
    say(pending ? `Transaction ${pending.id}: ${r.action}.${keptNote}` : `Nothing to recover${r.selections === 'saved' ? ' (saved the selections of the last commit)' : ''}.`);
    if (r.journal?.result?.conflicts?.length) say(r.journal.result.message ?? `Left alone, changed since the migration ran: ${r.journal.result.conflicts.join(', ')}`);
    if (r.journal?.result?.keptChanges?.length) say(`Finished as rolled-back; kept as they are: ${r.journal.result.keptChanges.join(', ')}`);
    process.exit(r.action === 'rollback-incomplete' ? 1 : 0);
  }
  if (!opt('--txn')) fail(`--phase ${PHASE} needs --txn <id>`);
  let t;
  try { t = phaseTxn(WS, opt('--txn')); } catch (e) { fail(e.message); }
  const want = { commit: 'prepared', finalize: 'verified' }[PHASE];
  if (want && t.journal.state !== want) fail(`transaction ${t.txn.id} is ${t.journal.state}, not ${want}`);
  if (PHASE === 'commit') {
    const j = await commitTxn(t.txn);
    doctorWith(j.to.repos.find((r) => r.role === 'core').dir);
    // D17: a failing doctor row is a report, not a failed commit. The driver must still start and finalize.
    if (receiptError) say(`Doctor found problems (the update is not affected): ${receiptError}`);
    process.exitCode = 0;
    sayCodex();
    for (const line of rulesOf(j)) say(line);
    say(`Transaction ${t.txn.id} verified: start the dashboard, then --phase finalize.`);
  } else if (PHASE === 'finalize') {
    finalize(t.txn, { gc: () => gcNow(t.txn.root) });
    say(`Transaction ${t.txn.id} committed.`);
  } else {
    let j;
    try {
      j = rollbackTxn(t.txn, { restoreSingle, fault });
    } catch (e) {
      if (e.code !== 'busy') throw e;
      fail(`${hidden(e.message)}. Nothing was moved; transaction ${t.txn.id} is still ${t.journal.state}: once the other installer has finished, run ${recoverCommand(WS)}`);
    }
    say(`Transaction ${t.txn.id}: ${j.state}.${keptNote}`);
    if (j.result?.message) say(j.result.message);
    if (j.state !== 'rolled-back' && j.state !== 'abandoned') process.exit(1);
  }
  process.exit(process.exitCode ?? 0);
}

// ------------------------------------------------------------------ fetch and choose

// --from: a git bundle (release.mjs --bundle) for the git source; a folder of downloaded release files
// (the tarball, its .dodd-release.json and SHA256SUMS) for the artifact source.
const bundle = DIST === 'git' ? opt('--from') : null;
const artifactsFrom = DIST === 'artifact' && opt('--from') ? path.resolve(opt('--from')) : null;
let coreState;
if (DIST === 'artifact') {
  coreState = await artifactRepoState(CORE, { name: VINFO.name, from: artifactsFrom, want: opt('--to')?.replace(/^v/, '') ?? null });
  if (coreState.fetchError) fail(`could not list the release artifacts: ${coreState.fetchError}`);
} else if (bundle) {
  if (!fs.existsSync(bundle)) fail(`no bundle at ${bundle}`);
  git('bundle', 'verify', '--quiet', path.resolve(bundle));
  // A tag counts as a release only on main (S-15): a bundle made since then carries main too.
  const mainHead = git('bundle', 'list-heads', path.resolve(bundle)).split('\n').map((l) => l.trim().split(/\s+/)[1]).find((r) => r === 'refs/heads/main' || r === 'refs/remotes/origin/main');
  if (!mainHead) fail('bundle has no main ref; create a release bundle that includes main before upgrading');
  git('fetch', '--quiet', path.resolve(bundle), '+refs/tags/*:refs/tags/*');
  git('fetch', '--quiet', '--no-tags', path.resolve(bundle), `+${mainHead}:${MAIN_REF}`);
} else {
  if (!git('remote').split('\n').includes('origin')) fail('no "origin" remote: add it (docs/shipping.md), or pass --from <bundle>');
  const f = fetchTags(CORE);
  if (!f.ok) fail(`could not fetch the releases from origin: ${f.error}`);
}
coreState ??= repoState(CORE);
const tags = coreState.tags;
const target = opt('--to') ? opt('--to').replace(/^v/, '') : tags[tags.length - 1];
if (coreState.tagsUnread) fail('git could not list the release tags, so whether there is a newer release is not known');
if (!target) fail(coreState.rejected.length ? `no release tags on main found (${coreState.rejected[0].reason})` : 'no release tags found');
if (!tags.includes(target)) {
  const bad = coreState.rejected.find((r) => r.version === target);
  fail(bad ? `v${target} is not a release: ${bad.reason}` : `no release v${target} (known: ${tags.join(', ') || 'none'})${coreState.rejected.length ? `; not on main, so not releases: ${coreState.rejected.map((r) => `v${r.version}`).join(', ')}` : ''}`);
}
// --only: one pack. The core stays where it is, and so does every other pack.
const coreMoves = !ONLY && compareVersions(target, current) > 0;
if (DIST === 'artifact' && coreMoves && !coreState.commits[target]) fail(`release ${target} could not be checked to be on main${coreState.rejected.find((r) => r.version === target) ? ` (${coreState.rejected.find((r) => r.version === target).reason})` : ''}`);
// An artifact core has no git: its manifest names its commit.
const coreHead = ARTIFACT_CORE ? readManifest(CORE).commit : undefined;

// Every problem has a stable code (4.2); `blockers` stays their text for the dashboard.
const problems = [];
const problem = (code, message, pack) => problems.push({ code, ...(pack && { pack }), message });
const messages = () => problems.map((p) => p.message);

// Packs: each goes to the newest release that fits the target core (4.2 check 5). One that cannot
// be fetched is planned from the tags it already has.
const packs = [];
let packDirs = [];
try { packDirs = WS ? packRepos(WS, yamlLib(CORE)) : []; } catch (e) { fail(e.message); }
for (const p of packDirs) {
  const f = bundle ? { ok: false, error: 'not fetched (bundle mode)' } : fetchTags(p.dir);
  const st = repoState(p.dir, { name: p.name });
  packs.push({ ...st, fetchError: !f.ok ? f.error : st.tagsUnread ? 'git could not list its release tags' : null, target: null });
  receiptRepos.push(installedRevision(p.dir, p.name));
}
let packRows = [];
let lockPins = new Map();
if (packs.length) {
  try {
    const chosen = await selectPackReleases(WS, packs, { target: coreMoves ? target : current, coreMoves, allowStopped: ALLOW_STOPPED, only: ONLY, newestCore: tags[tags.length - 1] });
    packRows = chosen.rows;
    lockPins = chosen.pins;
    problems.push(...chosen.problems);
    for (const r of packRows) packs.find((p) => p.dir === r.dir).target = r.target;
  } catch (error) {
    problem('preflight', `Pack version selection: ${error.message}`);
  }
}
const packMoves = packs.filter((p) => p.target);
if (ONLY && !problems.length && !packRows.some((r) => r.id === ONLY)) problem('preflight', `no pack '${ONLY}' is installed here`);
// A pack whose releases could not be fetched, and whose tags show nothing to install, is not known to be up to date.
if (ONLY && !bundle) {
  const row = packRows.find((r) => r.id === ONLY);
  const repo = row && packs.find((p) => p.dir === row.dir);
  if (repo?.fetchError && !repo.target) problem('fetch-failed', `pack '${ONLY}' could not be checked for a newer release: ${repo.fetchError}`, ONLY);
}
const VSTATE = VINFO ? readState(VINFO.root) : null;
// 4.2 check 1: an unfinished transaction blocks everything but its recovery.
const pendingTxn = WS ? pendingTransaction(WS) : null;
if (pendingTxn) problem('txn-pending', pendingNotice(pendingTxn, WS));
if (VINFO) {
  // Nothing is installed over a checkout: only each moving repo must be part of the layout.
  for (const p of packMoves) {
    const registered = VSTATE?.repos?.[p.name];
    if (!registered) problem('not-in-layout', `pack ${p.name} (${p.dir}) is not in the versions layout (${path.join(VINFO.root, 'state.json')}): register it with dodd packs add ${p.dir}, with the dashboard stopped`, p.name);
    else if (!(() => { try { return fs.lstatSync(registered.link).isSymbolicLink(); } catch { return false; } })()) problem('link-not-link', `pack ${p.name}: ${registered.link} is not a link; the versions layout needs a junction or symlink there`, p.name);
    else if (!fs.existsSync(registered.store)) problem('store-missing', `pack ${p.name}: its store ${registered.store} is missing`, p.name);
    else if (!samePath(registered.link, p.dir)) problem('not-at-link', `pack ${p.name} (${p.dir}) is not the release at its registered install link (${registered.link})`, p.name);
  }
} else {
  // The candidate lock is built from the prepared release folders, which a single checkout does not have.
  for (const r of packRows.filter((x) => x.target && lockPins.has(x.id))) {
    problem('lock-needs-layout', `pack '${r.id}' is pinned in dodd.packs.lock.json and would move to ${r.target}: in a single checkout the updater cannot re-pin it; adopt the versions layout (versions.mjs adopt), or update the pack by hand and run dodd packs lock`, r.id);
  }
  if (coreMoves) for (const m of upgradeProblems(coreState, target)) problem('checkout', m);
  for (const p of packMoves) for (const m of upgradeProblems(p, p.target)) problem('checkout', m, p.name);
}

let selection;
const stoppedNow = () => packRows.filter((r) => r.choice === 'stopped').map((r) => r.id).sort();
// Packs with no tested core range: nothing checks them against the target core.
let unprotected = [];
if (!problems.length && (coreMoves || packMoves.length)) {
  try {
    selection = upgradeRevisions(
      { name: VINFO?.name ?? 'core', dir: CORE, current, target: coreMoves ? target : null, head: coreHead,
        ...(DIST === 'artifact' && coreMoves && { dist: 'artifact', revision: coreState.commits[target] }) },
      packs, VINFO && { root: VINFO.root, repos: VSTATE.repos },
    );
    if (WS) {
      // Before anything stops or moves: a pack the target core is outside of would be held at the next start.
      // The planned files, judged by the gate itself. A pack the selection already refused is not repeated.
      const ranges = await checkTargetPackRanges(WS, selection, { allowStopped: ALLOW_STOPPED });
      const refused = new Set(problems.filter((p) => p.pack).map((p) => p.pack));
      problems.push(...ranges.problems.filter((p) => !refused.has(p.pack)));
      if (coreMoves) unprotected = ranges.unprotected;
      // A pack outside any git checkout has no row yet: the gate found it, the owner let it stop.
      for (const id of ranges.stopped) if (!packRows.some((r) => r.id === id)) packRows.push({ id, name: id, dir: null, current: null, target: null, choice: 'stopped', reason: `held on core v${target} (--allow-stopped)` });
    }
    // The to-core validates the transaction (packs.mjs check): a core before v0.52 cannot.
    // (Release artifacts exist from v0.61 on, and prepare refuses a to-core without packs.mjs anyway.)
    if (coreMoves && DIST === 'git') {
      const where = selection.core.install ? ['--git-dir', selection.core.install.store] : [];
      try { execFileSync('git', ['-C', CORE, ...where, 'cat-file', '-e', `${selection.core.revision}:ops/scripts/packs.mjs`], { stdio: 'ignore' }); } catch {
        problem('to-core-unsupported', `core v${target} has no packs.mjs check, so it cannot validate an update transaction; update to v0.52 or later`);
      }
    }
    // A pinned pack that moves is re-pinned by the update: the launch preflight reads that candidate lock.
    const inputs = WS && await checkTargetLaunch(WS, selection, { followLock: packRows.some((r) => r.target && lockPins.has(r.id)), stopped: stoppedNow() });
    if (inputs) selection.id = createHash('sha256').update(selection.id + inputs).digest('hex');
  } catch (error) {
    problem('preflight', error.message);
  }
}
const stoppedIds = stoppedNow();
// --only: the new pack lock may differ from the present one in that pack's pin alone (lib/upgrade-launch.mjs).
const checkOnlyPin = async () => { if (ONLY && VINFO) await checkPinsStay(WS, selection, ONLY, stoppedIds); };
if (selection && !problems.length) {
  try { await checkOnlyPin(); } catch (error) { problem('lock-other-pins', error.message); }
}
// The plan id covers each pack's choice and the owner's consents, not only the revisions.
if (selection) selection.id = createHash('sha256').update(JSON.stringify([selection.id, packRows.map((r) => [r.id, r.choice, r.target]), stoppedIds, [...lockPins]])).digest('hex');
if (flag('--expected-plan') && (!selection || opt('--expected-plan') !== selection.id)) {
  problem('plan-changed', 'The upgrade plan changed after preflight. Run the update again to review the new plan.');
}

// A consent the plan doesn't use names a pack that needs none, or none at all: a misspelt id. The gate names every installed
// pack, also one outside a git checkout, which has no row. If it can't tell, no id is called wrong.
const unused = ALLOW_STOPPED.filter((id) => !stoppedIds.includes(id));
let noPack = [];
if (unused.length && WS) {
  const installed = new Set(packRows.map((r) => r.id));
  try {
    await checkTargetPackRanges(WS, { core: { name: 'core', dir: CORE, current }, packs: [] }, { allowStopped: unused, onFolder: (f) => installed.add(f.id) });
    noPack = unused.filter((id) => !installed.has(id));
  } catch { /* the packs can't be read: the plan's own checks say so */ }
}

const warnings = [
  ...(coreMoves && !WS ? ['no workspace: pack ranges not checked (pass --ws <workspace>)'] : []),
  ...unprotected.map((name) => `${name} is unprotected: it has no dodd.pack.yaml host.core range, so nothing checks it against core v${target}`),
  ...unused.map((id) => `--allow-stopped ${id}: ${noPack.includes(id) ? `no pack '${id}' is installed here` : 'not needed, the plan does not stop that pack'}`),
  // The versions layout moves to a new folder, so an edit in this one stops working, and gc removes it with the folder at a later update.
  ...(VINFO ? packMoves : [])
    .map((p) => ({ p, own: ownFiles(p.dir) })).filter(({ own }) => !own || own.length)
    .map(({ p, own }) => !own ? `Git can't read pack ${p.name}, so files you changed or added there are not listed. Look in ${fs.realpathSync.native(p.dir)} before you update: a later update removes that folder` : `you changed or added files in pack ${p.name} (${own.slice(0, 5).join(', ')}${own.length > 5 ? ` and ${own.length - 5} more` : ''}): they are not in ${p.target}. Copy them out of ${fs.realpathSync.native(p.dir)}: a later update removes that folder`),
];

if (JSON_OUT && flag('--check')) {
  console.log(JSON.stringify({
    // notes: where the core's changelog and upgrade steps come from: the release tag (in-plan), or the
    // artifact itself, so they are shown only after it is downloaded (after-download); null when it stays.
    core: { dir: CORE, current, latest: tags[tags.length - 1], target: coreMoves ? target : null, notes: !coreMoves ? null : DIST === 'artifact' ? 'after-download' : 'in-plan' },
    packs: packs.map((p) => {
      const row = packRows.find((r) => r.dir === p.dir);
      return { name: p.name, dir: p.dir, current: p.current, latest: p.latest, target: p.target, fetchError: p.fetchError, ...(row && { id: row.id, choice: row.choice, reason: row.reason }) };
    }).concat(packRows.filter((r) => !r.dir).map(({ id, name, current, target: t, choice, reason }) => ({ id, name, current, target: t, choice, reason }))),
    // With --only a refusal is not "up to date": the caller shows the blocker.
    upToDate: !coreMoves && !packMoves.length && !(ONLY && problems.length),
    ...(ONLY && { only: ONLY }),
    layout: LAYOUT,
    // Where the core's releases come from (lib/releases.mjs releaseSource), and what it is now.
    dist: { current: ARTIFACT_CORE ? 'artifact' : 'git', source: DIST, ...(DIST === 'artifact' && { from: artifactsFrom ? 'folder' : 'github', rejected: coreState.rejected }) },
    blockers: messages(),
    problems,
    consents: { stopped: stoppedIds },
    // The pins that follow their pack (the prepare phase builds the new lock from the prepared folders).
    lock: { present: Boolean(WS) && fs.existsSync(path.join(WS, 'dodd.packs.lock.json')), changes: packRows.filter((r) => r.target && lockPins.has(r.id)).map((r) => ({ id: r.id, from: lockPins.get(r.id), to: r.target })) },
    warnings,
    ...(selection && { planId: selection.id }),
    ...(process.platform === 'win32' && { processCheck: 'run-only' }),
  }, null, 2));
  process.exit(0);
}

say(`Dodd core: ${current} here${instance ? ` (instance ${instance})` : ''}, latest release ${tags[tags.length - 1]}${target !== tags[tags.length - 1] ? `, upgrading to ${target}` : ''}.`);
for (const p of packs) {
  const row = packRows.find((r) => r.dir === p.dir);
  const plan = !row ? '' : row.choice === 'update' ? `; installing ${row.target}` : row.choice === 'unprotected' && row.target ? `; installing ${row.target} (unprotected)` : row.choice === 'stopped' ? `; stays installed and held (--allow-stopped): ${row.reason}` : row.reason !== 'no newer release' ? `; keeping it: ${row.reason}` : '';
  say(`Pack ${p.name}: ${p.current ?? '?'} here, latest release ${p.latest ?? 'none'}${p.fetchError ? ` (${p.fetchError})` : ''}${plan}.`);
}
for (const r of packRows.filter((x) => !x.dir)) say(`Pack ${r.id}: stays installed and held (--allow-stopped).`);
for (const w of warnings) say(`Warning: ${w}.`);
if (!coreMoves && !packMoves.length && !(ONLY && problems.length)) {
  const unchecked = bundle ? [] : packs.filter((p) => p.fetchError).map((p) => `pack ${p.name} (${p.fetchError})`);
  say(ONLY ? `Up to date: no newer release of pack '${ONLY}'.` : unchecked.length ? `Nothing to install, but whether there is a newer release is not known for ${unchecked.join(', ')}.` : 'Up to date.');
  receiptState = 'up-to-date';
  process.exit(0);
}
// A release artifact's changelog is read from its folder once it is installed (below, after prepare).
let between = [];
// What needs a person, per release of the core and of each pack: changelog/<v>.md's
// "## Upgrade steps" at the target tag, else the CHANGELOG's "### Upgrade notes".
const notes = [];
const packSections = new Map();
// Nothing has moved yet. Steps that can't be read may not pass for "nothing to do by hand", so it ends here.
try {
  if (coreMoves && DIST === 'git') {
    between = sectionsBetween(git('show', `v${target}:CHANGELOG.md`), current, target);
    notes.push(...upgradeNotesBetween(CORE, current, target, { name: 'core', sections: between }));
  }
} catch (e) {
  fail(`the changelog of core v${target} could not be read, so what it needs from you is not known (${gitFailure(e)}). Nothing was changed`);
}
for (const p of packMoves) {
  try {
    packSections.set(p, changelogBetween(p.dir, p.current, p.target));
    notes.push(...upgradeNotesBetween(p.dir, p.current, p.target, { name: p.name, sections: packSections.get(p) }));
  } catch (e) {
    fail(`the changelog of pack ${p.name} v${p.target} could not be read, so what it needs from you is not known (${gitFailure(e)}). Nothing was changed`);
  }
}
if (coreMoves && DIST === 'artifact') say(`\nCore ${target} comes as a release artifact${ARTIFACT_CORE ? '' : ' (this install moves from git to release artifacts; its git folder stays as the previous release)'}: its changelog and upgrade steps are shown once it is downloaded and checked.`);
say('');
for (const s of between) say(`## ${s.heading}\n\n${s.body}\n`);
for (const [p, sections] of packSections) for (const s of sections) say(`## ${p.name} ${s.heading}\n\n${s.body}\n`);
if (flag('--check')) {
  if (coreMoves && DIST === 'artifact') say('Core upgrade notes: not known yet. A release artifact carries its changelog and upgrade steps inside; the update shows them once it has downloaded and checked it, before anything switches.');
  say(notes.length ? `Upgrade notes in: ${notes.map((n) => n.label).join(', ')}.` : coreMoves && DIST === 'artifact' ? 'No pack upgrade notes.' : 'No upgrade notes.');
  if (problems.length) say(`Upgrade blockers:\n- ${messages().join('\n- ')}`);
  if (process.platform === 'win32') say('Windows process holders are checked during the upgrade.');
  if (!problems.length) say('Run without --check to upgrade.');
  process.exit(0);
}

// ------------------------------------------------------------------ process preflight

if (problems.length) fail(`not upgrading:\n- ${messages().join('\n- ')}`);
const moves = [selection.core, ...selection.packs].filter((repo) => repo.target);
// Check all in-place installs before --stop-mcp or a journal write. Versions prepare in separate folders.
if (!VINFO) {
  try { for (const repo of moves) checkTargetPnpm(repo); } catch (e) { fail(e.message); }
}
// --phase prepare touches nothing that runs (and runs beside the dashboard): its driver checks holders before the stop.
if (process.platform === 'win32' && PHASE !== 'prepare') {
  // Anything running from these checkouts holds files that pnpm install replaces.
  // This process and the shells that started it are skipped (their command lines name the core).
  const dirs = [...(coreMoves ? [CORE] : []), ...packMoves.map((p) => p.dir)];
  const leasedStdio = VINFO && coreMoves ? liveLeases(VINFO.root, { pruneDead: false }).filter((l) =>
    l.kind === 'dodd-mcp' && Number.isInteger(l.pid) && l.pid > 0 && typeof l.dir === 'string'
      && samePath(l.dir, CORE) && Number.isFinite(Date.parse(l.startedAt))) : [];
  const ps = [
    `$dirs = @(${dirs.map(psQuote).join(', ')})`,
    '$all = @{}; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine,CreationDate | ForEach-Object { $all[[int]$_.ProcessId] = $_ }',
    `$skip = @{}; $cur = $all[${process.pid}]; while ($cur -and -not $skip.ContainsKey([int]$cur.ProcessId)) { $skip[[int]$cur.ProcessId] = 1; $cur = $all[[int]$cur.ParentProcessId] }`,
    // tsx starts an esbuild service under legacy stdio. Only exempt that helper
    // when its live ancestry reaches a leased launcher in the retained release.
    `$core = ${psQuote(CORE)}`,
    `$coreLink = ${psQuote(VINFO?.link || CORE)}`,
    `$leases = @{${leasedStdio.map((l) => `${l.pid} = [datetime]${psQuote(new Date(l.startedAt).toISOString())}`).join('; ')}}`,
    'function Test-LeasedStdioHelper($proc) {',
    "  if ($leases.Count -eq 0 -or $proc.Name -ne 'esbuild.exe' -or $proc.CommandLine -notmatch '\\s--service=' -or $proc.CommandLine.IndexOf($core, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }",
    '  while ($proc.CreationDate) {',
    '    $parent = $all[[int]$proc.ParentProcessId]',
    '    if (-not $parent.CreationDate -or $parent.CreationDate -ge $proc.CreationDate) { return $false }',
    '    $leasedAt = $leases[[int]$parent.ProcessId]',
    "    if ($leasedAt -and $parent.CreationDate.ToUniversalTime() -le $leasedAt.ToUniversalTime() -and $parent.CommandLine -match '[\\\\/]services[\\\\/]mcp[\\\\/]bin[\\\\/]dodd-mcp\\.mjs') {",
    '      $cmd = $parent.CommandLine',
    '      if ($cmd.IndexOf($core, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or $cmd.IndexOf($coreLink, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }',
    '    }',
    '    $proc = $parent',
    '  }',
    '  return $false',
    '}',
    // The health widget pack is not a blocker: it is stopped below, and the dashboard starts it again.
    "$p = @($all.Values | Where-Object { $c = $_.CommandLine; -not $skip.ContainsKey([int]$_.ProcessId) -and $c -and $c -notlike '*dodd-health.ps1*' -and @($dirs | Where-Object { $c.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count -gt 0 -and -not (Test-LeasedStdioHelper $_) } | ForEach-Object { \"$($_.ProcessId)`t$($_.Name)`t$($_.CommandLine)\" })",
    "$p -join \"`n\"",
  ].join('\n');
  const file = path.join(os.tmpdir(), `dodd-upgrade-${process.pid}.ps1`);
  if (dirs.length) writePsFile(file, ps);
  const scan = () => {
    const rows = dirs.length
      ? execFileSync(windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean)
        .map((l) => { const [pid, name, ...rest] = l.split('\t'); const cmd = rest.join('\t'); return { pid: Number(pid), name, mcp: /[\\/]services[\\/]mcp[\\/]bin[\\/]dodd-mcp\.mjs/i.test(cmd) }; })
      : [];
    try {
      if (listenerPids(DASH_PORT).length) rows.push({ pid: 0, name: `the dashboard (port ${DASH_PORT})`, mcp: false });
    } catch { /* fallback if listener check unavailable */ }
    return rows;
  };
  try {
    // In the versions layout a running Dodd MCP server keeps its own release folder: not a blocker.
    let busy = scan().filter((b) => !(VINFO && b.mcp));
    // Dodd MCP servers are the Claude sessions' own; stop them only when asked, and only when nothing else blocks.
    if (busy.length && flag('--stop-mcp') && busy.every((b) => b.mcp)) {
      for (const b of busy) { try { process.kill(b.pid); say(`Stopped the Dodd MCP server pid ${b.pid} (its Claude session loses the Dodd tools until restarted).`); } catch { /* gone already */ } }
      await new Promise((r) => setTimeout(r, 500));
      busy = scan();
    }
    const mcpOnly = busy.length > 0 && busy.every((b) => b.mcp);
    if (busy.length) problem('holders', `these run from the checkouts being upgraded; stop them (the dashboard window; Claude sessions, which start the Dodd MCP server)${mcpOnly ? ', or pass --stop-mcp to stop these Dodd MCP servers' : ''}:\n${busy.map((b) => `  ${b.mcp ? 'Dodd MCP server, ' : ''}${b.name}${b.pid ? ` (pid ${b.pid})` : ''}`).join('\n')}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
}
if (problems.length) fail(`not upgrading:\n- ${messages().join('\n- ')}`);

if (!flag('--yes') && PHASE !== 'prepare') {
  const what = [...(coreMoves ? [`core ${current} -> ${target}`] : []), ...packMoves.map((p) => `${p.name} ${p.current} -> ${p.target}`)].join(', ');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`Upgrade ${what}? [y/N] `)).trim().toLowerCase();
  rl.close();
  if (a !== 'y') { receiptState = 'cancelled'; console.log('Nothing changed.'); process.exit(0); }
}

// ------------------------------------------------------------------ upgrade: the transaction

if (!WS) fail('pass --ws <workspace> (or set DODD_HOME): the update transaction keeps its journal in the workspace');
// The overrides or the pack lock may change while releases install: check the ranges again just before the switch.
const recheckRanges = async () => {
  const ranges = await checkTargetPackRanges(WS, selection, { allowStopped: ALLOW_STOPPED });
  if (ranges.blockers.length) throw new Error(`not upgrading:\n- ${ranges.blockers.join('\n- ')}`);
  await checkOnlyPin();
};
let txn;
try {
  const from = fromRepos({ core: selection.core, packs: selection.packs, root: VINFO?.root ?? null, state: VSTATE, packIds: new Map(packRows.filter((r) => r.dir).map((r) => [r.dir, r.id])) });
  let lockBytes = null;
  try { lockBytes = fs.readFileSync(path.join(WS, 'dodd.packs.lock.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  txn = await prepare({
    ws: WS, root: VINFO?.root ?? null, planId: selection.id, from, moves, consents: { stopped: stoppedIds },
    ownerPid: Number(opt('--owner-pid')) || process.pid, lockBytes, yaml: yamlLib(CORE),
    // 1. install each moving repo's release in its own folder, while everything keeps running
    install: async (m) => {
      say(`\nInstalling ${m.name} ${m.target} in ${path.join(VINFO.root, versionDirName(m.name, m.target))} (nothing running is touched):`);
      if (m.dist === 'artifact') {
        // Download (or read --from) and verify into versions/cache, extract, links, ensure-native, verify, receipt, rename.
        const r = await prepareArtifactVersion(VINFO.root, { name: m.name, repo: CORE_REPO }, m.target, {
          from: artifactsFrom, expect: { commit: m.revision }, log: (line) => say(`  ${line}`),
          hooks: { afterExtract: () => fault('artifact:extracted'), beforeRename: () => fault('artifact:receipt'), rename: renameBusy() },
        });
        say(`  verified: SHA-256 ok, on main: ${r.receipt.onMain}, attestation: ${r.receipt.attestation?.result ?? 'not-checked'}${r.receipt.attestation?.reason ? ` (${r.receipt.attestation.reason})` : ''}`);
        const fromFolder = upgradeNotesFromFolder(r.dir, current, m.target, { name: 'core' });
        for (const s of fromFolder.sections) say(`## ${s.heading}\n\n${s.body}\n`);
        notes.unshift(...fromFolder.notes);
        return r.dir;
      }
      return prepareVersion(VINFO.root, { name: m.name, store: m.install.store }, m.target, { revision: m.revision, install: installDeps, log: (line) => say(`  ${line}`) });
    },
    smoke: (dir) => {
      const smoke = smokeMcp(dir, WS);
      if (!smoke.ok) throw new Error(`the new release's Dodd MCP server did not start (${smoke.error})`);
      say(`  smoke test: its Dodd MCP server answers (${smoke.tools} tools)`);
    },
    recheck: recheckRanges, log: (line) => say(`  ${line}`),
  });
} catch (e) {
  fail(`${e.message}. Nothing was switched; the running release is unchanged. Run upgrade again after a fix (finished folders are reused).`);
}
say(`Prepared update transaction ${txn.id}.`);
if (PHASE === 'prepare') {
  console.log(JSON.stringify({ txn: txn.id }));
  process.exit(0);
}
// 2. switch, migrate and verify (about 2 ms per link), then the report and the commit
const committed = await commitTxn(txn);
if (VINFO) say('Open Claude sessions keep the release they started with; new sessions (and the dashboard after its restart) use the new one.');
doctorWith(committed.to.repos.find((r) => r.role === 'core').dir);
finalize(txn, { gc: () => {} });

say('');
const rules = rulesOf(committed);
if (notes.length) {
  say('Do these by hand (upgrade notes):');
  for (const n of notes) say(`\n### ${n.label}${n.source === 'CHANGELOG.md' ? '' : ` (${n.source})`}\n\n${n.notes}`);
} else say(codexRows.length || rules.length ? 'No upgrade notes.' : 'No upgrade notes: nothing to do by hand.');
sayCodex();
for (const line of rules) say(line);
gcNow(VINFO?.root);
say('\nThen restart the dashboard (dodd start --restart).');
receiptState = receiptError ? 'failed' : 'updated';

if (WS) {
  const dir = path.join(stateDirOf(WS), 'upgrades');
  fs.mkdirSync(dir, { recursive: true });
  const name = coreMoves ? `${current}-to-${target}` : packMoves.map((p) => `${p.name}-${p.current}-to-${p.target}`).join('_');
  const log = path.join(dir, `${localDate()}-${name}.log`);
  writeReceiptAtomic(log, out.join('\n') + '\n');
  console.log(`Log: ${log}`);
}
// The last line on purpose: update.mjs reports it as the error.
if (receiptError) console.log(`Upgrade problem: ${receiptError}`);
