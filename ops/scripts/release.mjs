#!/usr/bin/env node
// Release the core in two steps, through a reviewed PR from stage into main.
// docs/shipping.md, "Releasing", has the flow; lib/release-flow.mjs the checks.
//
//   node ops/scripts/release.mjs <version> --prepare [--ws <workspace>] [--installed-core <folder>] [--staging <folder>] [--candidate-ref <ref>] [--gh-user <login>] [--dry-run] [--no-smoke] [--ci-timeout <minutes>]
//   node ops/scripts/release.mjs <version> --finish  [--accept-skipped <check,...>] [--gh-user <login>] [--dry-run] [--bundle <dir>] [--ci-timeout <minutes>] [--release-timeout <minutes>]
//   both also take --dir <checkout> (default: this script's), --remote <name> (default
//   origin) and --repo <owner/name> (default: read from the remote's URL)
//
// --prepare, in a checkout of stage that is clean and level with origin/stage:
//   1. refuses unless <version> is above package.json's, "## Unreleased" has
//      content or changelog/unreleased/ has fragments (all valid), the tag is new
//      and stage contains main; without fragments, also unless
//      changelog/unreleased.md has filled "## Upgrade steps" ("None." counts). In both
//      cases also when the dodd plugin changed since the last release and its version
//      didn't go up;
//   2. runs the leak scan with --untracked --require-denylist and checks the current
//      HEAD: reuse a passed stage push of ci.yml, or run the CI commands locally;
//   3. sets the version in package.json, dates the changelog section, and either
//      (fragments) writes their "- **<type>:** <summary>" lines into that section
//      and changelog/<version>.md from their "## What changed" and "## Upgrade
//      steps" (folding in the old changelog/unreleased.md and the lines already
//      under "## Unreleased"), then git rm's the fragments and that file, or
//      (none) renames changelog/unreleased.md to changelog/<version>.md (its
//      heading dated; a fresh unreleased.md from changelog/_template.md); ends the
//      dated section with the "### Upgrade notes" pointer to that file (unless it has a block),
//      commits "Release <version>" on stage and pushes stage;
//   4. waits for CI on that commit (it must pass), then runs the four checks of
//      the install, which only read it, except that the dashboard of smoke writes its
//      run database and serving record into the staging copy: doctor (doctor --quick
//      on the staging copy), upgrade-plan (what an upgrade of the installed core would do and what
//      would block it), smoke (the staging dashboard, started from this checkout) and
//      packs (do the installed packs fit). A checkout in <org>/dev has its install
//      around it. For any other checkout --ws, else DODD_HOME, names the workspace:
//      the installed core is dodd-core beside it, the staging copy <org>/dev/<its
//      name>. --installed-core and --staging name folders that lie elsewhere. A
//      check that has something to check and did not run stands at the top of the
//      output and of the PR, with the reason. With nothing installed, or no packs,
//      there is nothing to check;
//   5. opens the PR stage -> main titled "Release <version>" (or refreshes the body
//      of the open one with that title), the evidence and a checklist as its body,
//      assigned to the gh account, and prints its URL.
//   Before step 2 it takes the release lock: it refuses when a stage -> main PR
//   for another version is open (it never retitles one), and takes
//   <workspace>/.dodd/locks/release-<owner>-<name>.json with one winner (a second
//   --prepare on this machine refuses and names the holder; a lock left by a dead
//   run is taken over). The lock moves through the phases checks, pushed and
//   pr-open, and --finish removes it. Taking it writes a release.hold notice for
//   sibling sessions ("hold merges into stage"); --finish writes release.done.
//   --session <id> names the session in the lock (default CLAUDE_CODE_SESSION_ID).
//   A rerun after a failure picks up where it stopped: a checkout whose HEAD is
//   already "Release <version>" skips steps 1 and 3.
// --finish, after the PR is merged with a merge commit (any clean checkout):
//   refuses unless origin/main's tip is a merge whose second parent is the stage
//   commit "Release <version>" with the same content, and CI passed: on the merge, or
//   already on the release commit and its PR while CI on the merge still runs. It
//   also refuses while the text of the release PR names a check of the install that
//   did not run, unless --accept-skipped names it (doctor, upgrade-plan, smoke, packs;
//   several with commas). A text that does not say, from an older release.mjs, counts
//   as all four. Then tags it v<version> (annotated, the changelog section), pushes the tag, makes
//   a draft of the GitHub release ("Dodd <version>"; edited when it exists, left alone when it
//   is published; its notes are the short summary lib/release-notes.mjs builds from the section
//   and the PRs merged since the previous tag, previewed in the release PR),
//   and fast-forwards origin/stage to main. When stage moved on meanwhile it
//   says how to bring main into stage instead and exits 1 at the end. The tag starts
//   .github/workflows/release-artifacts.yml, which builds and tests the files, puts them into
//   the draft and publishes it as its last step. --finish waits for that (--release-timeout,
//   60 minutes). If the release does not come out, it says what stands, which job is red and how
//   to go on, and exits 1; the same command then goes on from there. When the workspace sets
//   release.publishRepos, it runs publish-release.mjs for each (a history-free snapshot of the
//   release, docs/shipping.md "Publishing to a release repo") once the release is out; a
//   failure is reported at the end and never undoes the tag
//   (--no-publish skips it). --bundle <dir> also writes
//   <dir>/dodd-core-<version>.bundle and UPGRADE.md, for a PC that cannot reach
//   the remote (upgrade.mjs --from <bundle>).
// --dry-run checks everything and prints the plan, changing nothing. With --prepare it
// runs the checks of the install too, the smoke check included (--no-smoke leaves it out).
// --gh-user <login> runs every gh call as that account; without it DODD_GH_ACCOUNTS
// decides (lib/gh-release.mjs has the order). The PR is assigned to that account
// (@me without one). A named account without a token stops before anything changes.
//
// The old one-shot `release.mjs <version>` on main is retired: it prints these steps.
// This script runs git itself, so the git guard (which denies pushes to main of
// dodd-zone/dodd) does not see it; --finish pushes only the tag and stage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { commandHelp } from './lib/command-options.mjs';
import { assembleRelease, listFragments } from './lib/changelog-fragments.mjs';
import { TEMPLATE_FILE, UNRELEASED_FILE, collectUpgradeNotes, compareVersions, cutRelease, freshUnreleased, localDate, parseVersion, pointerBlock, releaseFile, sections, sectionsBetween, stampRelease, stepsProblem, stepsShapeWarnings, upgradeNotes, upgradeSteps, withPointer } from './lib/changelog.mjs';
import { CI_FILE, ciCommands, parseCiCommands, runCiCommand } from './lib/ci-commands.mjs';
import { runGh } from './lib/gh.mjs';
import { RELEASE_WORKFLOW_FILE, draftGithubRelease, releaseGhAccount, releaseGhEnv, releaseStandLines, waitForRelease } from './lib/gh-release.mjs';
import { pluginSinceRelease } from './lib/plugin-drift.mjs';
import { previousTag, releaseNotes, releasePrs } from './lib/release-notes.mjs';
import { releasePackEvidence } from './lib/release-packs.mjs';
import { INSTALL_CHECKS, MAIN, STAGE, blockingReleasePr, describeReleaseLock, doctorReleaseEvidence, endedBadly, evidence, gitIn, installedFolder, notCheckedRows, prodBlockers, reusablePushRun, releaseLockName, releaseLockVerdict, releaseCommitPassed, releaseMerge, releasePrBody, skippedChecks, skippedInBody, waitForCi } from './lib/release-flow.mjs';
import { MARKER, SERVING_FILE, STAGING_PORT, installOf, layoutOf, pidAlive, resolveOrg, samePath } from './lib/staging.mjs';
import { configFileOf, stateDirOf } from './lib/legacy-names.mjs';
import { scanOutward } from './lib/leak-rules.mjs';
import { configuredRepos } from './publish-release.mjs';
import { layoutPaths, readInstalls } from './setup.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { redactLocal } from '../../packages/core-lib/src/redact-local.mjs';
import { repoFromRemoteUrl } from '../../packages/core-lib/src/gh-accounts.mjs';
import { pruneTombstones, readLock, releaseLock, takeLock, updateLock } from '../../packages/core-lib/src/locks.mjs';

const SELF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) { console.log(commandHelp('release')); process.exit(0); }
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const fail = (msg) => {
  console.error(`release: ${msg}`);
  process.exit(2);
};
const step = (t) => console.log(`\n== ${t}`);
const USAGE = 'usage: release.mjs <version> --prepare|--finish [--ws <workspace>] [--installed-core <folder>] [--staging <folder>] [--accept-skipped <check,...>] [--candidate-ref <ref>] [--gh-user <login>] [--session <id>] [--dry-run] [--no-smoke] [--no-publish] [--bundle <dir>] [--ci-timeout <minutes>] [--release-timeout <minutes>] [--dir <checkout>] [--remote <name>] [--repo <owner/name>]';

for (const n of ['--gh-user', '--dir', '--remote', '--repo', '--bundle', '--ci-timeout', '--release-timeout', '--session', '--ws', '--candidate-ref', '--installed-core', '--staging', '--accept-skipped']) if (flag(n) && !opt(n)) fail(`${n} needs a value`);
const version = argv.find((a) => parseVersion(a)) || fail(USAGE);
const PREPARE = flag('--prepare');
const FINISH = flag('--finish');
if (PREPARE && FINISH) fail('pass --prepare or --finish, not both');
if (!PREPARE && ['--ws', '--candidate-ref', '--installed-core', '--staging'].some(flag)) fail('--ws, --installed-core, --staging and --candidate-ref go with --prepare');
for (const n of ['--accept-skipped', '--release-timeout']) if (!FINISH && flag(n)) fail(`${n} goes with --finish`);
const accepted = argv.flatMap((a, i) => (a === '--accept-skipped' ? (argv[i + 1] ?? '').split(',') : [])).map((x) => x.trim()).filter(Boolean);
for (const id of accepted) if (!Object.hasOwn(INSTALL_CHECKS, id)) fail(`--accept-skipped ${id}: there is no such check. The checks are ${Object.keys(INSTALL_CHECKS).join(', ')}`);
if (!PREPARE && !FINISH) {
  console.error([
    `release: the one-shot release on main is retired. A release now goes stage -> main through a reviewed PR (docs/shipping.md, "Releasing"):`,
    `  1. in a checkout of ${STAGE}:  node ops/scripts/release.mjs ${version} --prepare --dry-run, then without --dry-run`,
    `     (commits "Release ${version}" on ${STAGE}, waits for CI, opens the PR "Release ${version}" into ${MAIN} with the evidence)`,
    `  2. the maintainer reviews, tests on staging and merges the PR with a merge commit`,
    `  3. node ops/scripts/release.mjs ${version} --finish  (tags the merge, makes a draft of the GitHub release, fast-forwards ${STAGE}, waits until the draft is built and published)`,
  ].join('\n'));
  process.exit(2);
}
if (flag('--bundle') && !FINISH) fail('--bundle goes with --finish (the bundle carries the tag)');
for (const n of ['--no-push', '--skip-ci']) if (flag(n)) fail(`${n} is gone with the stage flow: CI must pass, and --dry-run shows the plan without changing anything`);

const DRY = flag('--dry-run');
const DIR = path.resolve(opt('--dir') ?? SELF);
const REMOTE = opt('--remote') ?? 'origin';
const today = localDate();
const g = gitIn(DIR);
const pollMs = Number(process.env.DODD_RELEASE_POLL_MS) || 20_000;
// Another port only for the self-test: the real one may be in use beside it.
const smokePort = Number(process.env.DODD_RELEASE_SMOKE_PORT) || STAGING_PORT;
const ciTimeoutMs = (Number(opt('--ci-timeout')) || 45) * 60_000;
const releaseTimeoutMs = (Number(opt('--release-timeout')) || 60) * 60_000;

if (g.try('rev-parse', '--show-toplevel') === null) fail(`${DIR} is not a git checkout`);
if (!g.run('remote').split('\n').includes(REMOTE)) fail(`no "${REMOTE}" remote in ${DIR}`);
const remoteUrl = g.run('remote', 'get-url', REMOTE);
const repo = opt('--repo') ?? repoFromRemoteUrl(remoteUrl);
if (!repo) fail(`${REMOTE} (${remoteUrl}) is not a GitHub repo: pass --repo <owner/name>`);

// gh: settle the account before anything changes.
const account = releaseGhAccount({ flagUser: opt('--gh-user'), repo });
let ghEnv;
try {
  ghEnv = releaseGhEnv(account.user);
} catch (e) {
  fail(e.message);
}
if (account.user) {
  const who = runGh(['api', 'user', '--jq', '.login'], { env: ghEnv });
  const login = who.stdout.trim();
  if (who.status !== 0) fail(`could not check the gh account '${account.user}' (${who.stderr.trim().split('\n')[0]})`);
  if (login.toLowerCase() !== account.user.toLowerCase()) fail(`the token for '${account.user}' signs in as '${login}': fix gh auth first`);
}
const ghAs = account.user ? `GH_TOKEN=$(gh auth token --user ${account.user}) ` : '';
const ghUserArg = account.user ? ` --gh-user ${account.user}` : '';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
/** A file's text, or null when it does not exist. */
const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};
/** The "## Upgrade steps" of `version`'s release file at commit `rev` (or on disk with no rev), or null. */
const releaseSteps = (rev) => {
  const text = rev ? g.try('show', `${rev}:${releaseFile(version)}`) : readText(path.join(DIR, releaseFile(version)));
  return text == null ? null : upgradeSteps(text);
};
/** The release file at its tag on GitHub. */
const releaseFileUrl = () => `https://github.com/${repo}/blob/v${version}/${releaseFile(version)}`;
/** What an install must do for this version: the release file's steps, else the section's "### Upgrade notes". */
const installSteps = (rev, body) => releaseSteps(rev) ?? upgradeNotes(body);
const isAncestor = (a, b) => g.try('merge-base', '--is-ancestor', a, b) !== null;
const INSTALL = 'Update now on System > Versions and updates (on 0.65.0 and earlier: Dodd status), or `node ops/scripts/upgrade.mjs --ws <workspace>`';

/** The GitHub release page for `version` from its changelog section and the PRs merged up to `to` (lib/release-notes.mjs). */
function pageNotes(to, body) {
  const prevTag = previousTag((g.try('tag', '--no-column', '--list', 'v*') ?? '').split('\n'), version);
  const { prs, releasePr } = releasePrs((...a) => g.try(...a), { from: prevTag, to, stage: STAGE, main: MAIN });
  const steps = releaseSteps(to);
  return releaseNotes({ version, prevTag, body, prs, releasePr, repo, install: INSTALL, steps, stepsUrl: steps === null ? '' : releaseFileUrl() });
}

// ------------------------------------------------- release lock and notices
// The local layer of the release lock (design 2026-11-08-agent-coordination,
// section 5): <workspace>/.dodd/locks/release-<owner>-<name>.json, taken with one
// winner before --prepare changes anything, kept through the PR, removed by
// --finish. The workspace is DODD_HOME, else the org layout's prod workspace;
// with neither the local layer is skipped (the GitHub check still runs).
const SESSION = opt('--session') ?? process.env.CLAUDE_CODE_SESSION_ID ?? null;
const STATE = workspaceStateDir();
const LOCK = STATE ? path.join(STATE, 'locks', releaseLockName(repo)) : null;
/** This run's lock record while it holds the lock. */
let lockRecord = null;

/** Move the held lock to the next phase (pushed, pr-open), with any extra fields. */
function lockPhase(phase, extra = {}) {
  if (!LOCK || !lockRecord) return;
  lockRecord = { ...lockRecord, ...extra, phase, updatedAt: new Date().toISOString() };
  try {
    updateLock(LOCK, lockRecord);
  } catch (e) {
    console.log(`  note: could not update the release lock (${e.message})`);
  }
}

function workspaceStateDir() {
  const ws = workspaceRootDir();
  return ws ? stateDirOf(ws) : null;
}

/** True when a release repo is configured for --finish (release.publishRepos, or DODD_RELEASE_PUBLISH_REPOS); false with --no-publish. */
function publishTargets() {
  if (flag('--no-publish')) return [];
  try {
    const env = (process.env.DODD_RELEASE_PUBLISH_REPOS ?? '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
    return env.length ? env : configuredRepos(workspaceRootDir(), yamlLib(SELF));
  } catch (e) {
    console.log(`  note: release.publishRepos not read (${e.message}): nothing published`);
    return [];
  }
}
/** The workspace to hand publish-release.mjs, so it reads the same config. */
const publishArgs = () => (workspaceRootDir() ? ['--ws', workspaceRootDir()] : []);

function isWs(d) {
  try {
    return !!d && fs.statSync(path.join(d, 'content')).isDirectory() && !samePath(d, DIR) && !samePath(d, SELF);
  } catch {
    return false;
  }
}

/** The workspace folder (DODD_HOME, else the org layout's prod workspace), or null. */
function workspaceRootDir() {
  const home = process.env.DODD_HOME?.trim();
  if (home && isWs(path.resolve(home))) return path.resolve(home);
  const where = resolveOrg(DIR);
  if (!where.error) {
    const L = layoutOf(where.base, undefined, { org: where.org });
    if (isWs(L.prodWs)) return L.prodWs;
  }
  return null;
}

/** Append one notice for sibling sessions (.dodd/notices/<YYYY-MM>.jsonl; delivered by the dodd plugin hooks). Never fails the release. */
function notice(kind, data, text) {
  if (!STATE) return;
  try {
    const now = new Date();
    const iso = now.toISOString();
    const id = `N-${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 16).replace(':', '')}-${Math.random().toString(16).slice(2, 6)}`;
    const line = { id, at: iso, kind, repo, data, text, by: 'release.mjs', session: SESSION, expires: new Date(now.getTime() + 7 * 86_400_000).toISOString() };
    const dir = path.join(STATE, 'notices');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${iso.slice(0, 7)}.jsonl`), `${JSON.stringify(line)}\n`);
  } catch (e) {
    console.log(`  note: could not write the ${kind} notice (${e.message})`);
  }
}

/** The open PRs stage -> main ({ number, title, url }). Stops the release when gh cannot list them. */
function openReleasePrs() {
  const r = runGh(['pr', 'list', '--repo', repo, '--base', MAIN, '--head', STAGE, '--state', 'open', '--json', 'number,url,title'], { env: ghEnv });
  if (r.status !== 0) fail(`could not list the open PRs ${STAGE} -> ${MAIN} (${r.stderr.trim().split('\n')[0]})`);
  try {
    return JSON.parse(r.stdout || '[]');
  } catch (e) {
    return fail(`unreadable gh pr list output (${e.message})`);
  }
}

/** The state of the PR "Release <v>" stage -> main: open, merged, closed, none or unknown. */
function releasePrState(v) {
  const r = runGh(['pr', 'list', '--repo', repo, '--base', MAIN, '--head', STAGE, '--state', 'all', '--search', `"Release ${v}" in:title`, '--json', 'number,title,state'], { env: ghEnv });
  if (r.status !== 0) return 'unknown';
  try {
    const pr = JSON.parse(r.stdout || '[]').find((p) => p.title === `Release ${v}`);
    return pr ? String(pr.state).toLowerCase() : 'none';
  } catch {
    return 'unknown';
  }
}

function lockContext() {
  return {
    alive: pidAlive,
    selfPid: process.pid,
    session: SESSION,
    tagExists: (v) => !!g.try('rev-parse', '--verify', '--quiet', `refs/tags/v${v}`),
    prState: releasePrState,
  };
}

// Keep timings local to the CLI. A synchronous exit write preserves them even
// when fail() stops a phase and stdout is piped to a file.
const timingStarted = performance.now();
const timings = [];
let activeTiming;
const seconds = (ms) => `${(ms / 1000).toFixed(3)} s`;

function beginTiming(name) {
  activeTiming = { name, started: performance.now() };
}

function endTiming(outcome) {
  const { name, started } = activeTiming;
  timings.push(`  ${name}: ${outcome} (${seconds(performance.now() - started)})`);
  activeTiming = null;
}

function skipTiming(name, why) {
  timings.push(`  ${name}: skipped (${why})`);
}

process.once('exit', (code) => {
  if (activeTiming) endTiming('failed');
  const mode = PREPARE ? 'prepare' : 'finish';
  const outcome = code === 0 ? 'completed' : `failed, exit ${code}`;
  const total = `  Total: ${outcome} (${seconds(performance.now() - timingStarted)})`;
  fs.writeSync(process.stdout.fd, `\n== ${mode} timings${DRY ? ' (dry run)' : ''}\n${[...timings, total].join('\n')}\n`);
});

if (PREPARE) await prepare();
else await finish();

// ------------------------------------------------------------------ --prepare

async function prepare() {
  const install = findInstall();
  const early = skippedChecks(Object.values(await heldBack(install)));
  if (early.length) {
    step(`${early.length} of the ${Object.keys(INSTALL_CHECKS).length} checks of the install will not run`);
    for (const s of early) console.log(`  ${s.id}, ${s.check}: ${s.why}`);
    console.log(`  Put that right and start again. If you go on, the release PR says it at its top, and --finish refuses without --accept-skipped ${early.map((s) => s.id).join(',')}.`);
  }
  step('Preconditions');
  const branch = g.run('branch', '--show-current');
  if (branch !== STAGE) {
    fail(`on ${branch ? `branch ${branch}` : 'a detached HEAD'}: --prepare runs in a checkout of ${STAGE}. Make one from the dev clone:\n` +
      `  git -C <dev clone> fetch origin\n  git -C <dev clone> worktree add <worktree root>/dodd-core/release-${version} ${STAGE}\n` +
      `then install it (pnpm install --frozen-lockfile) and run this script there.`);
  }
  const dirty = g.run('status', '--porcelain');
  if (dirty) fail(`uncommitted changes:\n${dirty}\nCommit them on a feature branch (a PR into ${STAGE}), or remove them.`);
  g.run('fetch', '--quiet', '--tags', REMOTE);
  const remoteStage = g.try('rev-parse', `${REMOTE}/${STAGE}`) ?? fail(`${REMOTE}/${STAGE} does not exist`);
  const remoteMain = g.try('rev-parse', `${REMOTE}/${MAIN}`) ?? fail(`${REMOTE}/${MAIN} does not exist`);
  const head = g.run('rev-parse', 'HEAD');
  const candidate = opt('--candidate-ref');
  if (candidate && g.try('rev-parse', '--verify', '--end-of-options', `${candidate}^{commit}`) !== head) {
    fail('--candidate-ref must resolve to the checked stage HEAD');
  }
  const pkg = readJson(path.join(DIR, 'package.json'));
  const changelogFile = path.join(DIR, 'CHANGELOG.md');
  const changelog = fs.readFileSync(changelogFile, 'utf8');
  const fragments = listFragments(DIR);

  if (!isAncestor(remoteMain, head)) {
    fail(`${REMOTE}/${MAIN} (${remoteMain.slice(0, 7)}) has commits that ${STAGE} does not: bring them into ${STAGE} first (a PR from ${MAIN} into ${STAGE}, merged with a merge commit), so the release PR carries only reviewed changes`);
  }

  // A rerun: HEAD is already the release commit (pushed, or not yet).
  const resumed = g.run('log', '-1', '--format=%s') === `Release ${version}` && pkg.version === version;
  let section;
  /** What the release commit will hold, for the dry run: the changelog and this version's release file. */
  let planned = null;
  const datedChangelog = (unreleased) => withPointer(cutRelease(changelog, version, today), version, pointerBlock(version, upgradeSteps(unreleased), releaseFileUrl()));
  if (resumed) {
    const parent = g.try('rev-parse', 'HEAD~1');
    if (head !== remoteStage && parent !== remoteStage) fail(`HEAD is "Release ${version}" but neither it nor its parent is ${REMOTE}/${STAGE} (${remoteStage.slice(0, 7)}): ${STAGE} moved on. Start again from a fresh ${STAGE}.`);
    section = sections(changelog).find((s) => s.version === version && !s.unreleased);
    if (!section) fail(`CHANGELOG.md has no "## ${version}" section, though HEAD is "Release ${version}"`);
    console.log(`  resuming: HEAD ${head.slice(0, 7)} is already "Release ${version}"${head === remoteStage ? ' (pushed)' : ' (not pushed yet)'}`);
    if (readText(path.join(DIR, releaseFile(version))) === null) console.log(`  note: the release commit has no ${releaseFile(version)}`);
  } else {
    if (head !== remoteStage) fail(`${STAGE} (${head.slice(0, 7)}) is not level with ${REMOTE}/${STAGE} (${remoteStage.slice(0, 7)}): git -C "${DIR}" pull --ff-only, or push first`);
    if (compareVersions(version, pkg.version) <= 0) fail(`${version} is not above the current version ${pkg.version}`);
    section = sections(changelog).find((s) => s.unreleased);
    if (!section) fail('CHANGELOG.md has no "## Unreleased" section');
    if (!section.body && !fragments.length) fail('the "## Unreleased" section of CHANGELOG.md is empty and changelog/unreleased/ has no fragment: say what changed first');
    if (section.version && section.version !== version) fail(`CHANGELOG.md says "Unreleased (${section.version})" but you asked for ${version}`);
    // What another install must do for this version (docs/shipping.md, "Upgrade notes for other installs").
    const unreleased = readText(path.join(DIR, UNRELEASED_FILE));
    if (fragments.length) {
      const folded = assembleRelease({ changelog, version, date: today, fragments, legacy: unreleased, url: releaseFileUrl() });
      if (folded.problems.length) fail(`cannot assemble ${version} from changelog/unreleased/:\n  ${folded.problems.join('\n  ')}\nNothing was changed.`);
      planned = { changelog: folded.changelog, releaseText: folded.releaseText };
      console.log(`  ${fragments.length} changelog fragment(s) to fold in${unreleased === null ? '' : ` with ${UNRELEASED_FILE}`}`);
    } else {
      const problem = stepsProblem(unreleased);
      if (problem) fail(`no upgrade steps for ${version}: ${problem}. Nothing was changed.`);
      for (const w of stepsShapeWarnings(upgradeSteps(unreleased))) console.log(`  warning: the upgrade steps in ${UNRELEASED_FILE}: ${w}`);
      planned = { changelog: datedChangelog(unreleased), releaseText: unreleased };
    }
  }
  if (g.try('rev-parse', '--verify', '--quiet', `refs/tags/v${version}`)) fail(`tag v${version} already exists: that release is made (--finish, if it is not finished)`);
  // Only tags on main are releases. This script never raises the plugin's version itself.
  // --no-column: with column.ui=always in the user's Git several tags share a line, and none is found.
  const lastRelease = previousTag(g.run('tag', '--no-column', '--list', 'v*', '--merged', remoteMain).split('\n'), version);
  const since = pluginSinceRelease(g, { tag: lastRelease });
  const plugin = evidence('dodd plugin version', since.result, since.detail);
  if (plugin.result === 'failed') fail(`the dodd plugin: ${plugin.detail}\nAn installed copy changes only with a new version: raise "version" in plugins/dodd/.claude-plugin/plugin.json by a PR into ${STAGE} (docs/shipping.md, "Versions"). Nothing was changed.`);
  console.log(`  ${plugin.check}: ${plugin.result} (${plugin.detail})`);
  console.log(`  ${resumed ? '' : `${pkg.version} -> `}${version}, ${STAGE} at ${head.slice(0, 7)}, gh as ${account.user ?? account.source}, repo ${repo}`);

  step('Release lock (GitHub, then this machine)');
  // Another release in review: preparing now would add this release's commits to
  // its PR (two sessions both prepared 0.19.0 that way). Refuse, never retitle it.
  const other = blockingReleasePr(openReleasePrs(), version);
  if (other) fail(`another ${STAGE} -> ${MAIN} PR is open: #${other.number} "${other.title}" (${other.url}). Merge it and run its --finish, or close it, before preparing ${version}`);
  console.log(`  GitHub: no other ${STAGE} -> ${MAIN} PR is open`);
  if (!LOCK) console.log('  warning: no workspace found (DODD_HOME, or the org layout\'s prod workspace): the local release lock is skipped');
  else if (DRY) {
    const holder = readLock(LOCK);
    const verdict = holder ? releaseLockVerdict(holder, version, lockContext()) : null;
    console.log(!holder ? `  local lock: free (${LOCK})` : verdict.stale ? `  local lock: ${describeReleaseLock(holder)}, would be taken over (${verdict.why})` : `  local lock: HELD, ${verdict.why} (${LOCK}); --prepare would refuse`);
  } else {
    const record = { kind: 'release', repo, version, session: SESSION, pid: process.pid, host: os.hostname(), startedAt: new Date().toISOString(), phase: resumed && head === remoteStage ? 'pushed' : 'checks' };
    const ctx = lockContext();
    const got = takeLock(LOCK, record, { isStale: (h) => releaseLockVerdict(h, version, ctx) });
    if (!got.ok) fail(`the release lock is held: ${got.why === 'held' ? describeReleaseLock(got.holder) : got.why} (${LOCK}). Wait for that release to finish; a lock left by a killed run is taken over by itself once its process is gone`);
    pruneTombstones(path.dirname(LOCK));
    lockRecord = got.record;
    console.log(`  local lock: taken${got.previous ? ` over from ${describeReleaseLock(got.previous)}` : ''} (${LOCK})`);
    // Nothing changed yet if a check fails now: give the lock back on the way out.
    process.on('exit', () => {
      if (!lockRecord || lockRecord.phase !== 'checks') return;
      try {
        if (readLock(LOCK)?.pid === process.pid) releaseLock(LOCK);
        notice('release.done', { version, aborted: true }, `Core release ${version} was not prepared after all (its checks stopped it); merges into ${STAGE} are open again.`);
      } catch {
        /* best effort */
      }
    });
    if (!(got.previous && got.previous.version === version)) {
      notice('release.hold', { version, phase: record.phase }, `Core release ${version} of ${repo} is being prepared${SESSION ? ` by session ${SESSION.slice(0, 8)}` : ''}. Do not merge PRs into ${STAGE} until it is merged and finished.`);
    }
  }

  step('Checks (the leak scan with the denylist and the CI commands)');
  // A resumed commit may contain edits besides release metadata. Check HEAD itself.
  const rows = [...runChecks(head), plugin];
  const { L } = install;

  if (DRY) {
    rows.push(...await checkInstall(install, { ref: head, changelogText: planned?.changelog ?? changelog, releaseText: planned?.releaseText }));
    sayResults(rows, 'The output above says why.');
    // The real run scans this text after its push: say it here, while nothing is changed.
    refuseLeaks(redactLocal(releasePrBody({ version, releaseCommit: head, rows, stagingCommand: stagingCommand(L) }), { roots: outwardRoots(L) }), 'what the release PR would say about this install');
    step('Dry run: stopping before any change');
    if (!resumed) {
      if (fragments.length) {
        console.log(`  would set ${version} in package.json, date the changelog section ${today}, write ${releaseFile(version)} and the CHANGELOG lines from ${fragments.length} fragment(s),`);
        console.log(`  git rm them${readText(path.join(DIR, UNRELEASED_FILE)) === null ? '' : ` and ${UNRELEASED_FILE}`} (the "### Upgrade notes" pointer in CHANGELOG.md) and commit "Release ${version}" on ${STAGE},`);
      } else {
        console.log(`  would set ${version} in package.json, date the changelog section ${today}, rename ${UNRELEASED_FILE} to ${releaseFile(version)}`);
        console.log(`  (a fresh ${UNRELEASED_FILE} from ${TEMPLATE_FILE}; the "### Upgrade notes" pointer in CHANGELOG.md) and commit "Release ${version}" on ${STAGE},`);
      }
    }
    console.log(`  push ${STAGE} to ${REMOTE}, wait for CI on that commit (up to ${ciTimeoutMs / 60_000} min), gather the staging and prod evidence${flag('--no-smoke') ? ' (no smoke check)' : ''},`);
    console.log(`  then open (or update) the PR ${STAGE} -> ${MAIN} "Release ${version}" on ${repo}, assigned to ${account.user ?? '@me'}.`);
    for (const phase of ['Release commit', 'Stage push', 'Release CI wait', 'Release PR']) skipTiming(phase, 'dry run');
    return;
  }

  step(`Release commit on ${STAGE}`);
  if (!resumed) {
    beginTiming('Release commit');
    const setVersion = (file) => {
      const text = fs.readFileSync(file, 'utf8');
      const next = text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
      if (next === text) fail(`no "version" field in ${file}`);
      fs.writeFileSync(file, next);
    };
    // Only the core's version: the dodd plugin keeps its own (docs/shipping.md, "Versions").
    setVersion(path.join(DIR, 'package.json'));
    // changelog/unreleased.md becomes changelog/<version>.md (dated), a fresh one
    // takes its place, and the dated CHANGELOG section points to the file.
    if (fragments.length) {
      // Fragments: folded into CHANGELOG.md and the release file, then removed with the old unreleased.md.
      const legacy = readText(path.join(DIR, UNRELEASED_FILE));
      const folded = assembleRelease({ changelog, version, date: today, fragments, legacy, url: releaseFileUrl() });
      if (folded.problems.length) fail(`cannot assemble ${version}:\n  ${folded.problems.join('\n  ')}`);
      fs.writeFileSync(path.join(DIR, releaseFile(version)), folded.releaseText);
      fs.writeFileSync(changelogFile, folded.changelog);
      g.run('rm', '-q', '--', ...fragments.map((x) => x.file), ...(g.try('ls-files', '--error-unmatch', UNRELEASED_FILE) === null ? [] : [UNRELEASED_FILE]));
      g.run('add', 'package.json', 'CHANGELOG.md', releaseFile(version));
    } else {
      const unreleased = fs.readFileSync(path.join(DIR, UNRELEASED_FILE), 'utf8');
      g.run('mv', UNRELEASED_FILE, releaseFile(version));
      fs.writeFileSync(path.join(DIR, releaseFile(version)), stampRelease(unreleased, { name: 'Dodd core', version, date: today }));
      fs.writeFileSync(path.join(DIR, UNRELEASED_FILE), freshUnreleased(readText(path.join(DIR, TEMPLATE_FILE)), 'Dodd core'));
      fs.writeFileSync(changelogFile, datedChangelog(unreleased));
      g.run('add', 'package.json', 'CHANGELOG.md', UNRELEASED_FILE, releaseFile(version));
    }
    g.run('commit', '-q', '-m', `Release ${version}`);
    endTiming('created');
  } else skipTiming('Release commit', 'resuming an existing commit');
  const releaseCommit = g.run('rev-parse', 'HEAD');
  if (releaseCommit !== g.try('rev-parse', `${REMOTE}/${STAGE}`)) {
    beginTiming('Stage push');
    g.run('push', '--quiet', REMOTE, `HEAD:refs/heads/${STAGE}`);
    endTiming('pushed');
    console.log(`  committed and pushed "Release ${version}" (${releaseCommit.slice(0, 7)}) to ${REMOTE}/${STAGE}`);
  } else {
    skipTiming('Stage push', 'release commit already on remote stage');
    console.log(`  "Release ${version}" (${releaseCommit.slice(0, 7)}) is on ${REMOTE}/${STAGE}`);
  }
  lockPhase('pushed', { releaseCommit });

  step(`CI on ${releaseCommit.slice(0, 7)}`);
  beginTiming('Release CI wait');
  const ci = waitForCi({ repo, sha: releaseCommit, env: ghEnv, timeoutMs: ciTimeoutMs, intervalMs: pollMs, log: console.log });
  endTiming(ci.state);
  const ciUrl = ci.runs?.[0]?.url ?? '';
  if (ci.state !== 'passed') {
    const why = ci.state === 'failed' ? `CI failed${ciUrl ? ` (${ciUrl})` : ''}` : ci.state === 'timeout' ? `CI did not finish in ${ciTimeoutMs / 60_000} min (last: ${ci.last})` : `could not read CI (${ci.error})`;
    fail(`${why}. "Release ${version}" is on ${STAGE} (pushed, not tagged). ` +
      `A flake or a slow run: re-run the job on GitHub, then rerun this command to resume. ` +
      `A real failure: merge the fix into ${STAGE} by a PR and prepare the next patch version instead (package.json already says ${version}, so ${version} cannot be prepared again; its dated changelog section stays, untagged, and upgrade.mjs reads only tags).`);
  }
  console.log(`  CI passed${ciUrl ? ` (${ciUrl})` : ''}`);
  rows.unshift(evidence(`CI on the release commit ${releaseCommit.slice(0, 7)}`, 'ok', ciUrl));

  const releasedChangelog = fs.readFileSync(changelogFile, 'utf8');
  // Fresh prepares fold fragments after reading Unreleased; resume already has
  // the dated section. Render both paths from the written release body.
  const releasedBody = sections(releasedChangelog).find((s) => s.version === version && !s.unreleased)?.body ?? section.body;
  rows.push(...await checkInstall(install, { ref: releaseCommit, changelogText: releasedChangelog }));

  step(`PR ${STAGE} -> ${MAIN}`);
  beginTiming('Release PR');
  const commits = (g.try('log', '--first-parent', '--format=%h %s', `${REMOTE}/${MAIN}..${releaseCommit}`) ?? '').split('\n').filter(Boolean).slice(0, 150);
  const finishCommand = `node ops/scripts/release.mjs ${version} --finish${ghUserArg}`;
  // The evidence rows quote local command output (doctor, the prod plan): this
  // machine's paths become <org>/<checkout>/<home> before the text leaves it.
  const rawBody = releasePrBody({
    version,
    releaseCommit,
    rows,
    commits,
    notes: installSteps(releaseCommit, releasedBody),
    changelog: releasedBody,
    releaseNotes: pageNotes(releaseCommit, releasedBody),
    stagingCommand: stagingCommand(L),
  });
  const body = redactLocal(rawBody, { roots: outwardRoots(L) });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-release-pr-'));
  const bodyFile = path.join(tmp, `release-${version}.md`);
  fs.writeFileSync(bodyFile, body);
  const title = `Release ${version}`;
  // Nothing is posted while the text still carries a path, this machine's name or a
  // denylisted term: the leak scan's --text rules (lib/leak-rules.mjs, scanOutward).
  refuseLeaks(`${title}\n\n${body}`, `the release PR body (kept in ${bodyFile})`);
  // The tag message is this section as written (not redacted): --finish refuses it
  // too, but only after the merge, so catch it here while nothing is merged.
  refuseLeaks(releasedBody, `the CHANGELOG section for ${version} (the tag message)`);
  const assignee = account.user ?? '@me';
  const open = runGh(['pr', 'list', '--repo', repo, '--base', MAIN, '--head', STAGE, '--state', 'open', '--json', 'number,url,title'], { env: ghEnv });
  if (open.status !== 0) fail(`could not list open PRs (${open.stderr.trim().split('\n')[0]}); the body is in ${bodyFile}:\n  ${ghAs}gh pr create --repo ${repo} --base ${MAIN} --head ${STAGE} --title "${title}" --body-file "${bodyFile}" --assignee ${assignee}`);
  const openPrs = JSON.parse(open.stdout || '[]');
  // Checked again here: a PR for another version may have opened during the CI wait.
  const otherNow = blockingReleasePr(openPrs, version);
  if (otherNow) fail(`another ${STAGE} -> ${MAIN} PR opened meanwhile: #${otherNow.number} "${otherNow.title}" (${otherNow.url}). It is not edited. "Release ${version}" is on ${STAGE}; settle that PR with whoever opened it. The body is in ${bodyFile}`);
  const existing = openPrs.find((p) => p.title === title);
  let url;
  if (existing) {
    // A rerun of the same version: refresh its body (the title is already right).
    const r = runGh(['pr', 'edit', String(existing.number), '--repo', repo, '--body-file', bodyFile, '--add-assignee', assignee], { env: ghEnv });
    if (r.status !== 0) fail(`could not update PR #${existing.number} (${r.stderr.trim().split('\n')[0]}); the body is in ${bodyFile}`);
    url = existing.url;
    console.log(`  updated the body of the open PR #${existing.number} "${existing.title}"`);
  } else {
    const r = runGh(['pr', 'create', '--repo', repo, '--base', MAIN, '--head', STAGE, '--title', title, '--body-file', bodyFile, '--assignee', assignee], { env: ghEnv });
    if (r.status !== 0) fail(`gh pr create failed (${r.stderr.trim().split('\n')[0]}); the body is in ${bodyFile}:\n  ${ghAs}gh pr create --repo ${repo} --base ${MAIN} --head ${STAGE} --title "${title}" --body-file "${bodyFile}" --assignee ${assignee}`);
    url = r.stdout.trim().split('\n').pop();
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  lockPhase('pr-open', { prUrl: url });
  endTiming('posted');
  sayResults(rows, 'The PR body says why; decide before you merge.');
  console.log(`\nRelease PR: ${url}`);
  console.log(`Next: review, test on staging, merge with a merge commit; then ${finishCommand}`);
}

/** The install this release is checked against: { L } with its folders (lib/staging.mjs, installOf), or { missing } when one is there and was not named. */
function findInstall() {
  const [core, staging] = ['--installed-core', '--staging'].map((n) => opt(n) && path.resolve(opt(n)));
  const named = opt('--ws') && path.resolve(opt('--ws'));
  if (named && !isWs(named)) fail(`--ws ${named} is not a Dodd workspace: it has no content folder`);
  if (core && installedFolder(core).kind === 'absent') fail(`--installed-core ${core} does not exist`);
  if (staging && !fs.existsSync(path.join(staging, MARKER))) fail(`--staging ${staging} is not a staging copy (staging.mjs refresh makes one)`);
  // --ws only says what to check: it never moves the release lock or the notices.
  const home = workspaceRootDir();
  const L = installOf(DIR, named ?? home, { core, staging });
  const found = L && { L, ws: L.prodWs };
  if (found && (named || home || core || staging)) return found;
  if (staging) return { missing: '--staging alone does not say which install it belongs to. Name its workspace with --ws <workspace>' };
  // Folders around the checkout with no workspace in them prove no install: is there one elsewhere?
  if (process.env.DODD_HOME?.trim()) return { missing: 'DODD_HOME names no Dodd workspace. Name it with --ws <workspace>' };
  try {
    // The record that setup keeps of each install on this computer.
    const { installs } = readInstalls(layoutPaths({ home: os.homedir(), core: SELF }).installs);
    if (!installs.length || (found && installs.some((i) => samePath(i?.org, L.org)))) return found ?? {};
  } catch {
    return { missing: 'the list of installs on this computer cannot be read. Name the workspace with --ws <workspace>' };
  }
  return { missing: 'this computer has an install, and nothing says where. Name its workspace with --ws <workspace>' };
}

/** What keeps the checks of the install from running, before any of them starts: { <id>: evidence row }, without those that can run. */
async function heldBack({ L, ws, missing }) {
  const rows = {};
  const hold = (ids, result, why) => {
    for (const id of ids) rows[id] ??= evidence(INSTALL_CHECKS[id], result, why);
  };
  const all = Object.keys(INSTALL_CHECKS);
  const core = L ? installedFolder(L.prodCore) : { kind: 'absent' };
  const copy = !!L && fs.existsSync(path.join(L.stagingWs, MARKER));
  if (missing) hold(all, 'not run', missing);
  else if (core.kind === 'absent' && !copy && !isWs(L?.prodWs)) hold(all, 'skipped', 'nothing is installed here');
  if (Object.keys(rows).length) return rows;
  if (core.kind === 'absent') hold(['upgrade-plan', 'packs'], 'not run', `no installed core at ${L.prodCore} (--installed-core <folder> names another)`);
  else if (core.why) hold(['upgrade-plan', 'packs'], 'unchecked', `core: ${core.why}`);
  if (!ws || !fs.existsSync(configFileOf(ws))) hold(['packs'], 'not run', 'no workspace with a dodd.config.yaml (--ws <workspace> names one)');
  if (flag('--no-smoke')) hold(['smoke'], 'not run', '--no-smoke');
  if (!copy) hold(['doctor', 'smoke'], 'not run', `no staging copy at ${L.stagingWs} (${L.inOrg ? 'node ops/scripts/staging.mjs refresh makes one' : 'docs/shipping.md, "Releasing", says how to make one'}; --staging <folder> names another)`);
  else {
    // Its marker names the workspace that refresh copied.
    let from;
    try { from = readJson(path.join(L.stagingWs, MARKER)).from; } catch { /* does not say */ }
    if (from && !samePath(from, L.prodWs)) hold(['doctor', 'smoke'], 'not run', `the staging copy at ${L.stagingWs} is of another workspace (staging.mjs refresh makes a new one)`);
  }
  if (!fs.existsSync(path.join(DIR, 'apps', 'control-plane', 'node_modules', 'next'))) hold(['smoke'], 'not run', `no node_modules in ${DIR} (pnpm install there first)`);
  if (await portBusy(smokePort)) hold(['smoke'], 'not run', `port ${smokePort} is in use (another staging dashboard?); not replaced`);
  return rows;
}

/** Run the four checks of the install, for the dry run and the real one: their evidence rows. */
async function checkInstall(install, { ref, changelogText, releaseText }) {
  step('Staging and prod evidence (informational, nothing changes)');
  beginTiming('Evidence');
  const { L, ws } = install;
  const held = await heldBack(install);
  const doctor = held.doctor ?? doctorStaging(L);
  const prod = held['upgrade-plan'] ?? prodPlan(L, ref, changelogText, releaseText);
  const smoke = held.smoke ?? await smokeStaging(L);
  // The pack check judges the prod core itself: what the prod plan found must not silence it.
  const packs = held.packs ?? await releasePackEvidence({ ws, prodCore: L.prodCore, target: version, ref, log: console.log });
  endTiming(`doctor ${doctor.result}, prod plan ${prod.result}, smoke ${smoke.result}`);
  const found = [doctor, prod, smoke, packs];
  for (const r of found) console.log(`  ${r.check}: ${r.result}${r.detail ? ` (${r.detail.split('\n')[0]})` : ''}`);
  return found;
}

/** The last word on the evidence: what failed, what was not checked, and what --finish will ask for. */
function sayResults(rows, where) {
  const failedRows = rows.filter((r) => r.result === 'failed');
  if (failedRows.length) console.log(`\n  note: ${failedRows.map((r) => r.check).join(', ')} FAILED. ${where}`);
  const infoRows = rows.filter((r) => r.result === 'info');
  if (infoRows.length) console.log(`\n  note: look at ${infoRows.map((r) => r.check).join(', ')}: not a clean result. ${where}`);
  const notChecked = notCheckedRows(rows);
  if (notChecked.length) console.log(`\n  note: NOT everything was checked: ${notChecked.join(', ')}. ${where}`);
  const skipped = skippedChecks(rows);
  if (!skipped.length) return;
  console.log(`\n  note: ${skipped.length} of the ${Object.keys(INSTALL_CHECKS).length} checks of the install did not run to the end:`);
  for (const s of skipped) console.log(`    ${s.id}, ${s.check}: ${s.why}`);
  console.log(`  --finish refuses without --accept-skipped ${skipped.map((s) => s.id).join(',')}.`);
}

/** How to try the release on the staging copy, for the checklist of the PR. */
function stagingCommand(L) {
  // Without options staging.mjs takes <org>/dodd and its copy.
  const usual = L?.inOrg && L.stagingWs === path.join(L.org, 'dev', 'dodd');
  return L ? `node ops/scripts/staging.mjs refresh${usual ? '' : ` --org "${L.org}" --ws "${L.prodWs}"`}, then node ops/scripts/staging.mjs start${usual ? '' : ` --org "${L.org}" --copy "${L.stagingWs}"`} --core <a checkout of ${STAGE}> (http://localhost:${STAGING_PORT})` : '';
}

/** This install's folders that may appear in outward text, as placeholders (redactLocal). */
function outwardRoots(L) {
  const roots = [[DIR, '<checkout>'], [SELF, '<core checkout>']];
  if (L) {
    roots.push([L.org, '<org>']);
    // <org> can stand for it only under its usual name, and not when the org folder is the root of a drive.
    if (L.prodCore !== path.join(L.org, 'dodd-core') || path.dirname(L.org) === L.org) roots.push([L.prodCore, '<installed core>']);
    // Always, also inside the org: the name of a workspace can be a person's or a company's.
    roots.push([L.stagingWs, '<staging copy>'], [L.prodWs, '<workspace>']);
  }
  else {
    const where = resolveOrg(DIR);
    if (!where.error) roots.push([layoutOf(where.base, undefined, { org: where.org }).org, '<org>']);
  }
  // A program may print the real path of a folder that was named through a link.
  for (const [p, name] of [...roots]) {
    try {
      const real = fs.realpathSync.native(p);
      if (real !== p) roots.push([real, name]);
    } catch {
      /* not there */
    }
  }
  return roots;
}

/** Stop before posting `text` when the outward leak scan finds anything (matches masked). */
function refuseLeaks(text, what) {
  const hits = scanOutward(text, DIR);
  if (!hits.length) return;
  fail(`the leak scan refuses ${what}: ${hits.length} finding(s), nothing was posted:\n${hits.slice(0, 20).map((h) => `  line ${h.line}  ${h.rule}  ${h.shown}`).join('\n')}\nFix the source (a placeholder such as <org>, <home>), or rerun; LEAK_SCAN_IDENTITY=0 drops only the machine-name rules.`);
}

/** Run the denylist scan and verify that the CI commands passed on this checkout. */
function runChecks(head) {
  beginTiming('Denylist leak scan');
  const leak = spawnSync(process.execPath, [path.join(SELF, 'ops', 'scripts', 'leak-scan.mjs'), '--root', DIR, '--untracked', '--require-denylist'], { cwd: DIR, stdio: 'inherit' });
  if (leak.status !== 0) fail('the leak scan found something (or found no denylist: set LEAK_SCAN_DENYLIST_FILE)');
  endTiming('passed');

  // The same list ci-local.mjs runs (lib/ci-commands.mjs), all of it.
  beginTiming('Prepare checks');
  let commands;
  try {
    commands = ciCommands(DIR);
  } catch (e) {
    fail(e.message);
  }
  // A merge train's landing reuses the train's run (the same tree, lib/release-flow.mjs, trainCandidate), a merge-queue landing the group's run (the same commit).
  const run = reusablePushRun({ g, repo, sha: head, commands, env: ghEnv });
  const reused = Boolean(run);
  const from = run?.event === 'merge_group' ? `merge-queue CI on ${run.sha.slice(0, 7)}, the commit pushed to stage`
    : run && run.branch !== STAGE ? `${run.branch} push CI on ${run.sha.slice(0, 7)}, the same tree as ${head.slice(0, 7)}` : `stage push CI on ${head.slice(0, 7)}`;
  if (reused) {
    console.log(`  reusing passed ${from}`);
  } else {
    console.log(`  no passing stage push CI evidence for ${head.slice(0, 7)}; running checks locally`);
    for (const c of commands) {
      console.log(`  $ ${c}`);
      if (runCiCommand(c, { cwd: DIR }) !== 0) fail(`check failed: ${c}`);
    }
  }
  endTiming(reused ? 'reused exact-stage CI' : 'passed locally');
  return [
    evidence(reused ? `CI commands, reused from stage (${commands.length})` : `CI commands, run locally (${commands.length})`, 'ok', reused ? `checks passed in ${from}` : 'typecheck and every self-test in .github/workflows/ci.yml'),
    evidence('leak scan --untracked --require-denylist', 'ok', ''),
  ];
}

/** doctor.mjs --quick on the staging copy of the workspace. */
function doctorStaging(L) {
  const r = spawnSync(process.execPath, [path.join(DIR, 'ops', 'scripts', 'doctor.mjs'), '--ws', L.stagingWs, '--quick'], { cwd: DIR, encoding: 'utf8', timeout: 180_000, windowsHide: true });
  return doctorReleaseEvidence(r);
}

/** What upgrading the prod checkout to this release would do, and what would block it (read-only). */
function prodPlan(L, releaseCommit, changelogText, releaseText) {
  const name = INSTALL_CHECKS['upgrade-plan'];
  let prodVersion = '?';
  try {
    prodVersion = readJson(path.join(L.prodCore, 'package.json')).version;
  } catch {
    /* unreadable: '?' */
  }
  const { notChecked, layout, state, blockers } = prodBlockers(L.prodCore, { release: g, releaseCommit, prodVersion });
  if (notChecked) return evidence(name, 'unchecked', `${L.prodCore}: not checked: ${notChecked}`);
  const between = parseVersion(prodVersion) ? sectionsBetween(changelogText, prodVersion, version) : [];
  const withNotes = collectUpgradeNotes(between, { readFile: (v) => (v === version && releaseText) || g.try('show', `${releaseCommit}:${releaseFile(v)}`) }).map((n) => n.version);
  const detail = `${L.prodCore} (${layout === 'versions' ? 'versions layout' : 'single checkout'}, ${state}): ${prodVersion} -> ${version} (${between.length} release section${between.length === 1 ? '' : 's'}${withNotes.length ? `; upgrade notes in ${withNotes.join(', ')}` : ', no upgrade notes'}); ` +
    `blockers: ${blockers.length ? blockers.join('; ') : 'none'}. Prod takes it after --finish (Update now, or upgrade.mjs).`;
  return evidence(name, blockers.length ? 'failed' : 'ok', detail);
}

async function portBusy(port) {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port });
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });
}

/** Start the staging dashboard from this checkout, load /status and /api/brief, stop it (its process tree, by pid). */
async function smokeStaging(L) {
  const name = INSTALL_CHECKS.smoke;
  const port = smokePort;
  // Outside the org layout this checkout is not the dev clone's: --copy lets it serve the staging copy.
  const from = ['--org', L.org, '--ws', L.prodWs, ...(L.inOrg && !opt('--staging') ? [] : ['--copy', L.stagingWs])];
  const logFile = path.join(os.tmpdir(), `dodd-release-smoke-${version}-${process.pid}.log`);
  const fd = fs.openSync(logFile, 'w');
  const win = process.platform === 'win32';
  const child = spawn(process.execPath, [path.join(DIR, 'ops', 'scripts', 'staging.mjs'), 'start', '--core', DIR, '--port', String(port), ...from], { cwd: DIR, stdio: ['ignore', fd, fd], windowsHide: true, detached: !win });
  let exited = null;
  // staging.mjs says this once the port and the copy are free, right before it starts Next: until then another program may answer.
  const started = () => /^Staging dashboard: /m.test(readText(logFile) ?? '');
  child.on('exit', (code) => (exited = code ?? 0));
  const results = [];
  const stop = () => {
    if (exited === null) {
      if (win) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
      else {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          /* gone */
        }
      }
    }
    // A killed start leaves its serving record; drop it when it is this run's.
    const serving = path.join(L.stagingWs, SERVING_FILE);
    try {
      if (readJson(serving).pid === child.pid) fs.rmSync(serving, { force: true });
    } catch {
      /* none */
    }
  };
  // The dashboard has its own process group: Ctrl+C here does not reach it.
  const signals = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
  const onSignal = (signal) => {
    stop();
    process.exit(signals[signal]);
  };
  for (const s of Object.keys(signals)) process.on(s, onSignal);
  try {
    const deadline = Date.now() + 5 * 60_000;
    for (const p of ['/status', '/api/brief']) {
      let status = null;
      while (Date.now() < deadline && exited === null) {
        if (started()) try {
          const res = await fetch(`http://127.0.0.1:${port}${p}`, { signal: AbortSignal.timeout(90_000), redirect: 'manual' });
          status = res.status;
          if (status < 500) break;
        } catch {
          /* not listening yet */
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      results.push(`${p} ${status ?? (exited !== null ? `(start exited ${exited})` : 'no answer in 5 min')}`);
    }
  } finally {
    stop();
    for (const s of Object.keys(signals)) process.off(s, onSignal);
    fs.closeSync(fd);
  }
  if (!started()) return evidence(name, 'not run', `staging.mjs did not start the dashboard (${exited === null ? 'no answer in 5 min' : `exit ${exited}`}); log: ${logFile}`);
  const ok = results.every((r) => /^\S+ [23]\d\d$/.test(r));
  return evidence(name, ok ? 'ok' : 'failed', `${results.join(', ')} on http://localhost:${port}, started from this checkout${ok ? '' : `; log: ${logFile}`}`);
}

// ------------------------------------------------------------------ --finish

async function finish() {
  step('Preconditions');
  g.run('fetch', '--quiet', '--tags', REMOTE);
  const mainRef = `${REMOTE}/${MAIN}`;
  const stageRef = `${REMOTE}/${STAGE}`;
  const m = releaseMerge(g, { ref: mainRef, stageRef, version });
  if (m.problems.length) fail(`${mainRef} is not the merged release PR for ${version}:\n${m.problems.map((p) => `  - ${p}`).join('\n')}`);
  const short = m.sha.slice(0, 7);
  console.log(`  ${mainRef} ${short} merges "Release ${version}" (${m.releaseCommit.slice(0, 7)})`);
  requireNamedSkips(m.sha);
  const localTag = g.try('rev-parse', '--verify', '--quiet', `refs/tags/v${version}^{commit}`);
  if (localTag && localTag !== m.sha) fail(`tag v${version} exists and points at ${localTag.slice(0, 7)}, not the merge ${short}`);
  requireTagWorkflow(m.sha, short);
  const changelog = g.run('show', `${m.sha}:CHANGELOG.md`);
  const section = sections(changelog).find((s) => s.version === version && !s.unreleased);
  if (!section) fail(`CHANGELOG.md at ${short} has no "## ${version}" section`);
  // The release page is the short summary (docs/shipping.md, "Release notes"); the tag keeps the full section.
  // Both are scanned before the tag is pushed, so a refusal leaves nothing half done.
  const notes = redactLocal(pageNotes(m.sha, section.body), { roots: outwardRoots(null) });
  refuseLeaks(notes, `the GitHub release notes for v${version}`);
  refuseLeaks(section.body, `the CHANGELOG section for ${version} (the tag message)`);

  console.log(`  CI on ${short}:`);
  beginTiming('Finish CI wait');
  // The same content already passed as the release commit and as its PR: then a run on the merge
  // that is still going is not waited for. One that failed stops the release either way, and a rerun is waited for.
  const commands = parseCiCommands(g.try('show', `${m.sha}:${CI_FILE.replaceAll('\\', '/')}`) ?? '');
  const tested = releaseCommitPassed({ repo, sha: m.releaseCommit, commands, env: ghEnv });
  const ci = waitForCi({ repo, sha: m.sha, merge: { tested }, env: ghEnv, timeoutMs: ciTimeoutMs, intervalMs: pollMs, log: console.log });
  const early = ci.state === 'tested';
  endTiming(early ? 'not waited for, the release commit passed' : ci.state);
  if (early) {
    console.log(`  not waiting: the same content passed CI as ${m.releaseCommit.slice(0, 7)}, on ${STAGE} and in the release PR.`);
    console.log(`  Look at the run on ${short} when it ends: ${ci.runs[0]?.url ?? `https://github.com/${repo}/commit/${m.sha}/checks`}`);
  } else if (ci.state !== 'passed') {
    const url = (ci.runs?.find(endedBadly) ?? ci.runs?.[0])?.url;
    fail(ci.state === 'failed' ? `CI failed on ${short}${url ? ` (${url})` : ''}: fix it before tagging` : ci.state === 'timeout' ? `CI on ${short} did not finish in ${ciTimeoutMs / 60_000} min (last: ${ci.last}): rerun later` : `could not read CI for ${short} (${ci.error})`);
  }
  if (!early) console.log(`  CI passed${ci.runs?.[0]?.url ? ` (${ci.runs[0].url})` : ''}`);

  const stageTip = g.try('rev-parse', stageRef);
  // `contains`: an earlier --finish moved it up already, and more was merged since.
  const stageFf = stageTip === m.sha ? 'level' : stageTip && isAncestor(m.sha, stageTip) ? 'contains' : stageTip && isAncestor(stageTip, m.sha) ? 'ff' : 'moved';

  if (DRY) {
    step('Dry run: stopping before any change');
    console.log(`  would ${localTag ? 'reuse the tag' : 'tag'} v${version} on ${short} and push it to ${REMOTE},`);
    const plan = draftGithubRelease({ repo, version, title: `Dodd ${version}`, notes, user: account.user, dryRun: true });
    console.log(`  make a draft of the GitHub release (or edit it if it exists):\n    ${plan.command}`);
    console.log(`  with these notes:\n${notes.trimEnd().split('\n').map((l) => `    ${l}`).join('\n')}`);
    console.log(stageFf === 'level' || stageFf === 'contains' ? `  ${stageRef} ${stageFf === 'level' ? 'is already at' : 'already contains'} ${short}.` : stageFf === 'ff' ? `  fast-forward ${stageRef} to ${short}.` : `  NOT fast-forward ${stageRef}: it has commits that ${MAIN} does not (it would say how to merge ${MAIN} into ${STAGE}).`);
    console.log(`  wait up to ${releaseTimeoutMs / 60_000} min for ${RELEASE_WORKFLOW_FILE}, which the tag starts: it builds and tests the files, puts them into the draft and publishes it.`);
    if (publishTargets().length) console.log(`  publish a history-free snapshot of v${version} to the release repo(s) (publish-release.mjs, once the release is out).`);
    if (opt('--bundle')) console.log(`  write the bundle and UPGRADE.md into ${path.resolve(opt('--bundle'))}.`);
    const holder = LOCK ? readLock(LOCK) : null;
    console.log(!LOCK ? '  (no workspace found: no local release lock to remove)' : !holder ? '  the local release lock is free.' : holder.version === version ? `  remove the local release lock (${describeReleaseLock(holder)}) and tell sibling sessions merges are open again.` : `  leave the local release lock alone: it is ${describeReleaseLock(holder)}.`);
    skipTiming('Publication', 'dry run');
    return;
  }

  beginTiming('Publication');
  step(`Tag v${version}`);
  if (!localTag) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-release-tag-'));
    const tagMsg = path.join(tmp, `v${version}.txt`);
    fs.writeFileSync(tagMsg, `Dodd core ${version} (${section.date ?? today})\n\n${section.body}\n`);
    g.run('tag', '-a', `v${version}`, m.sha, '-F', tagMsg);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  g.run('push', '--quiet', REMOTE, `refs/tags/v${version}`);
  console.log(`  tagged ${short} v${version} and pushed the tag`);
  finishLock();

  // The tag is pushed whatever happens below: failures are reported at the end.
  const problems = [];
  const ghRelease = draftGithubRelease({ repo, version, title: `Dodd ${version}`, notes, user: account.user, env: ghEnv });
  if (ghRelease.action === 'published') console.log(`  the GitHub release v${version} is published already: left as it is`);
  else if (ghRelease.ok) console.log(`  draft of the GitHub release v${version} ${ghRelease.action === 'edit' ? 'updated (it existed)' : 'created'}; only maintainers see it`);
  else problems.push(`the draft of the GitHub release failed (${ghRelease.error}), so nothing can be published yet. The build runs all the same. Run this again: ${resumeCommand()}\n  Or make the draft by hand (the notes file is kept for this):\n  ${ghRelease.command}`);

  step(`Fast-forward ${STAGE} to ${MAIN}`);
  if (stageFf === 'level') console.log(`  ${stageRef} is already at ${short}`);
  else if (stageFf === 'contains') console.log(`  ${stageRef} already contains ${short}`);
  else if (stageFf === 'ff') {
    // No force: if stage moved since the check, git refuses the push.
    const r = spawnSync('git', ['push', '--quiet', REMOTE, `${m.sha}:refs/heads/${STAGE}`], { cwd: DIR, encoding: 'utf8' });
    if (r.status === 0) console.log(`  ${stageRef} fast-forwarded to ${short}`);
    else problems.push(`${STAGE} could not be fast-forwarded (${(r.stderr || '').trim().split('\n')[0]}): it moved meanwhile. ${mergeMainIntoStage()}`);
  } else problems.push(`${STAGE} has commits that ${MAIN} does not (merged after "Release ${version}"), so it cannot be fast-forwarded. ${mergeMainIntoStage()}`);

  if (opt('--bundle')) {
    const dir = path.resolve(opt('--bundle'));
    fs.mkdirSync(dir, { recursive: true });
    const bundle = path.join(dir, `dodd-core-${version}.bundle`);
    // main goes in with the tags: upgrade.mjs --from accepts a tag only when it is on main (S-15).
    g.run('bundle', 'create', bundle, '--tags', mainRef);
    g.run('bundle', 'verify', '--quiet', bundle);
    const steps = installSteps(m.sha, section.body);
    const notes = steps && steps.trim() !== 'None.' ? steps : '';
    // The folder is copied to another PC, so name the bundle relative to this file.
    const bundleName = path.basename(bundle);
    fs.writeFileSync(path.join(dir, 'UPGRADE.md'), [
      `# Dodd core ${version} (${section.date ?? today})`,
      '',
      `For a PC that cannot reach the core remote. \`${bundleName}\` sits next to this file:`,
      'copy the folder over, and replace `<this folder>` below with where it is on that PC.',
      'Run the commands in the core checkout, with Claude and the dashboard closed:',
      '',
      '```',
      `node ops/scripts/upgrade.mjs --from "<this folder>\\${bundleName}" --ws <workspace> --check`,
      `node ops/scripts/upgrade.mjs --from "<this folder>\\${bundleName}" --ws <workspace>`,
      '```',
      '',
      notes ? `## Upgrade notes\n\n${notes}\n` : 'No upgrade notes: nothing to do by hand.\n',
      `## What changed\n\n${section.body}\n`,
    ].join('\n'));
    console.log(`  bundle: ${bundle} (verified), notes: ${path.join(dir, 'UPGRADE.md')}`);
  }

  step('Build, test and publish');
  let out = { state: 'nodraft' };
  if (ghRelease.ok) out = waitForRelease({ repo, version, env: ghEnv, timeoutMs: releaseTimeoutMs, intervalMs: pollMs, log: console.log });
  const published = out.state === 'published';
  if (published) console.log(`  v${version} is published${out.mac ? '' : ', WITHOUT files for Macs'}: ${out.url}`);
  else {
    console.log('  not published');
    // The draft's own failure says all of this already.
    if (ghRelease.ok) problems.push(releaseStandLines({ result: out, repo, version, commit: m.sha, resume: resumeCommand(), gh: `${ghAs}gh` }).join('\n    '));
  }

  // Release-only repos (release.publishRepos): a snapshot of this release, once it is out. Its own script, so
  // its failure is reported at the end and never undoes the tag.
  let snapshots = flag('--no-publish') ? 'skipped by --no-publish' : 'skipped without targets';
  if (publishTargets().length && !published) snapshots = 'waiting for the release';
  else if (publishTargets().length) {
    step('Publish to the release repo(s)');
    const pub = spawnSync(process.execPath, [path.join(SELF, 'ops', 'scripts', 'publish-release.mjs'), version, '--dir', DIR, '--remote', REMOTE, ...publishArgs()], { stdio: 'inherit' });
    snapshots = pub.status === 0 ? 'published' : 'failed';
    if (pub.status !== 0) problems.push(`publishing to the release repo failed (see above). The release is not affected: rerun node ops/scripts/publish-release.mjs ${version}`);
  }

  endTiming(`${problems.length ? 'failed' : 'completed'} (tag ${localTag ? 'reused' : 'created'}, release ${published ? 'published' : 'not published'}, snapshots ${snapshots})`);
  if (problems.length) {
    console.error(`\nrelease: v${version} is tagged and pushed${published ? ' and the release is out' : ''}, but:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nDone: v${version}. Update local checkouts with git pull --ff-only; prod: Update now on System > Versions and updates, or node ops/scripts/upgrade.mjs --ws <workspace> --check, then upgrade.mjs --ws <workspace>.`);
}

/** The command that goes on where this --finish stopped. */
function resumeCommand() {
  const kept = ['--dir', '--remote', '--repo', '--release-timeout', '--ci-timeout', '--bundle'].filter(opt).map((n) => ` ${n} ${/\s/.test(opt(n)) ? `"${opt(n)}"` : opt(n)}`);
  const more = [accepted.length ? ` --accept-skipped ${accepted.join(',')}` : '', flag('--no-publish') ? ' --no-publish' : '', ...kept].join('');
  return `node ops/scripts/release.mjs ${version} --finish${ghUserArg}${more}`;
}

/** Stop --finish before the tag when the merged release has a workflow that does not start on it: the draft would stay a draft. */
function requireTagWorkflow(sha, short) {
  let tags;
  try {
    tags = yamlLib(SELF).parse(g.try('show', `${sha}:.github/workflows/${RELEASE_WORKFLOW_FILE}`) ?? '')?.on?.push?.tags;
  } catch {
    /* not readable: no trigger */
  }
  if (!tags?.length) fail(`${RELEASE_WORKFLOW_FILE} at ${short} does not start on a tag, so nothing would build and publish this release. Nothing was changed. Run --finish with the release.mjs of that commit: git switch --detach ${short}, then pnpm install --frozen-lockfile`);
}

/** Stop --finish while the release PR names a check of the install that did not run and --accept-skipped does not. */
function requireNamedSkips(merge) {
  const r = runGh(['pr', 'list', '--repo', repo, '--base', MAIN, '--head', STAGE, '--state', 'merged', '--json', 'number,url,body,mergeCommit'], { env: ghEnv });
  let prs;
  try {
    prs = r.status === 0 ? JSON.parse(r.stdout || '[]') : null;
  } catch {
    prs = null;
  }
  if (!prs) fail(`could not read the merged release PR (${r.stderr.trim().split('\n')[0] || 'unreadable gh output'}): it says which checks ran. Try again`);
  const pr = prs.find((p) => p.mergeCommit?.oid === merge);
  const said = pr ? skippedInBody(pr.body) : null;
  const open = (said ?? Object.keys(INSTALL_CHECKS)).filter((id) => !accepted.includes(id));
  const which = pr ? `PR #${pr.number} (${pr.url})` : `GitHub shows no merged PR for ${merge.slice(0, 7)}, so nothing`;
  if (open.length) {
    fail([
      said ? `${which} says that these checks did not run to the end:` : pr
        ? `${which} does not say which checks of the install ran. An older release.mjs opened it, or its text was changed. Its table "Evidence" has the results:`
        : `${which} says which checks of the install ran:`,
      ...open.map((id) => `  - ${id}, ${INSTALL_CHECKS[id]}`),
      `Nothing was changed. To finish without them, name them all:`,
      `  node ops/scripts/release.mjs ${version} --finish${ghUserArg} --accept-skipped ${(said ?? Object.keys(INSTALL_CHECKS)).join(',')}`,
    ].join('\n'));
  }
  const names = (said ?? Object.keys(INSTALL_CHECKS)).join(', ');
  console.log(names ? `  going on without these checks, as --accept-skipped says: ${names}` : '  the checks of the install ran, or there was nothing to check');
}

/** After the tag: remove this version's release lock and tell sibling sessions (release.done). */
function finishLock() {
  if (!LOCK) return;
  try {
    const holder = readLock(LOCK);
    if (holder && !holder.unreadable && holder.version !== version) {
      console.log(`  the local release lock is ${describeReleaseLock(holder)}: left alone`);
      return;
    }
    if (holder) {
      releaseLock(LOCK);
      console.log('  removed the local release lock');
    }
    notice('release.done', { version }, `Core ${version} of ${repo} is tagged; merges into ${STAGE} are open again. The release comes out when its files are built and tested.`);
  } catch (e) {
    console.log(`  note: could not remove the release lock (${e.message}): ${LOCK}`);
  }
}

function mergeMainIntoStage() {
  return `Bring ${MAIN} into ${STAGE} with a PR from ${MAIN} into ${STAGE}, merged with a merge commit (${ghAs}gh pr create --repo ${repo} --base ${STAGE} --head ${MAIN} --title "Merge ${MAIN} into ${STAGE} after ${version}"), so the next release PR has no conflict.`;
}
