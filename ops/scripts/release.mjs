#!/usr/bin/env node
// Release the core in two steps, through a reviewed PR from stage into main.
// docs/shipping.md, "Releasing", has the flow; lib/release-flow.mjs the checks.
//
//   node ops/scripts/release.mjs <version> --prepare [--ws <workspace>] [--candidate-ref <ref>] [--gh-user <login>] [--dry-run] [--no-smoke] [--ci-timeout <minutes>]
//   node ops/scripts/release.mjs <version> --finish  [--gh-user <login>] [--dry-run] [--bundle <dir>] [--ci-timeout <minutes>]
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
//   4. waits for CI on that commit (it must pass), then gathers evidence: doctor
//      --quick on the staging workspace copy, what an upgrade of the prod checkout
//      would do and what would block it, and a smoke check of the staging
//      dashboard started from this checkout (each skipped, with a note, when
//      there is nothing to check);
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
//   already on the release commit and its PR while CI on the merge still runs. Then
//   tags it v<version> (annotated, the changelog section), pushes the tag, makes
//   the GitHub release ("Dodd <version>", marked Latest; edited when it exists;
//   its notes are the short summary lib/release-notes.mjs builds from the section
//   and the PRs merged since the previous tag, previewed in the release PR),
//   and fast-forwards origin/stage to main. When stage moved on meanwhile it
//   says how to bring main into stage instead and exits 1 (the tag and the
//   GitHub release are done by then). When the workspace sets release.publishRepos,
//   it then runs publish-release.mjs for each (a history-free snapshot of the
//   release, docs/shipping.md "Publishing to a release repo"); a failure is
//   reported at the end like the GitHub release and never undoes the tag
//   (--no-publish skips it). --bundle <dir> also writes
//   <dir>/dodd-core-<version>.bundle and UPGRADE.md, for a PC that cannot reach
//   the remote (upgrade.mjs --from <bundle>).
// --dry-run checks everything and prints the plan, changing nothing.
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
import { publishGithubRelease, releaseGhAccount, releaseGhEnv } from './lib/gh-release.mjs';
import { pluginSinceRelease } from './lib/plugin-drift.mjs';
import { previousTag, releaseNotes, releasePrs } from './lib/release-notes.mjs';
import { releasePackEvidence } from './lib/release-packs.mjs';
import { MAIN, STAGE, blockingReleasePr, describeReleaseLock, doctorReleaseEvidence, endedBadly, evidence, gitIn, notCheckedRows, prodBlockers, reusablePushRun, releaseLockName, releaseLockVerdict, releaseCommitPassed, releaseMerge, releasePrBody, waitForCi } from './lib/release-flow.mjs';
import { MARKER, SERVING_FILE, STAGING_PORT, layoutOf, pidAlive, resolveOrg, samePath } from './lib/staging.mjs';
import { stateDirOf } from './lib/legacy-names.mjs';
import { scanOutward } from './lib/leak-rules.mjs';
import { configuredRepos } from './publish-release.mjs';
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
const USAGE = 'usage: release.mjs <version> --prepare|--finish [--ws <workspace>] [--candidate-ref <ref>] [--gh-user <login>] [--session <id>] [--dry-run] [--no-smoke] [--no-publish] [--bundle <dir>] [--ci-timeout <minutes>] [--dir <checkout>] [--remote <name>] [--repo <owner/name>]';

for (const n of ['--gh-user', '--dir', '--remote', '--repo', '--bundle', '--ci-timeout', '--session', '--ws', '--candidate-ref']) if (flag(n) && !opt(n)) fail(`${n} needs a value`);
const version = argv.find((a) => parseVersion(a)) || fail(USAGE);
const PREPARE = flag('--prepare');
const FINISH = flag('--finish');
if (PREPARE && FINISH) fail('pass --prepare or --finish, not both');
if (!PREPARE && (flag('--ws') || flag('--candidate-ref'))) fail('--ws and --candidate-ref go with --prepare');
if (!PREPARE && !FINISH) {
  console.error([
    `release: the one-shot release on main is retired. A release now goes stage -> main through a reviewed PR (docs/shipping.md, "Releasing"):`,
    `  1. in a checkout of ${STAGE}:  node ops/scripts/release.mjs ${version} --prepare --dry-run, then without --dry-run`,
    `     (commits "Release ${version}" on ${STAGE}, waits for CI, opens the PR "Release ${version}" into ${MAIN} with the evidence)`,
    `  2. the maintainer reviews, tests on staging and merges the PR with a merge commit`,
    `  3. node ops/scripts/release.mjs ${version} --finish  (tags the merge, makes the GitHub release, fast-forwards ${STAGE})`,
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
const ciTimeoutMs = (Number(opt('--ci-timeout')) || 45) * 60_000;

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

/** The workspace folder (DODD_HOME, else the org layout's prod workspace), or null. */
function workspaceRootDir() {
  const isWs = (d) => {
    try {
      return !!d && fs.statSync(path.join(d, 'content')).isDirectory() && !samePath(d, DIR) && !samePath(d, SELF);
    } catch {
      return false;
    }
  };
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
      console.log(`  ${fragments.length} changelog fragment(s) to fold in${unreleased === null ? '' : ` with ${UNRELEASED_FILE}`}`);
    } else {
      const problem = stepsProblem(unreleased);
      if (problem) fail(`no upgrade steps for ${version}: ${problem}. Nothing was changed.`);
      for (const w of stepsShapeWarnings(upgradeSteps(unreleased))) console.log(`  warning: the upgrade steps in ${UNRELEASED_FILE}: ${w}`);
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
    console.log(!holder ? `  local lock: free (${LOCK})` : verdict.stale ? `  local lock: ${describeReleaseLock(holder)}, would be taken over (${verdict.why})` : `  local lock: HELD, ${verdict.why}; --prepare would refuse`);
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
  const where = resolveOrg(DIR);
  const L = where.error ? null : layoutOf(where.base, undefined, { org: where.org });
  // An explicit preview workspace never redirects the release lock or notices.
  const ws = opt('--ws') ? path.resolve(opt('--ws')) : workspaceRootDir();
  const packPlan = async (ref, prodCore) => {
    const row = await releasePackEvidence({ ws, prodCore, target: version, ref, log: console.log });
    console.log(`  ${row.check}: ${row.result} (${row.detail.split('\n')[0]})`);
    return row;
  };

  if (DRY) {
    step('Pack compatibility preview (read-only)');
    const preview = notCheckedRows([plugin, await packPlan(head, L?.prodCore)]);
    if (preview.length) console.log(`\n  note: NOT everything was checked: ${preview.join(', ')}. The output above says why.`);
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
    for (const phase of ['Release commit', 'Stage push', 'Release CI wait', 'Evidence', 'Release PR']) skipTiming(phase, 'dry run');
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
      const dated = cutRelease(changelog, version, today);
      fs.writeFileSync(changelogFile, withPointer(dated, version, pointerBlock(version, upgradeSteps(unreleased), releaseFileUrl())));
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

  step('Staging and prod evidence (informational, nothing changes)');
  beginTiming('Evidence');
  const releasedChangelog = fs.readFileSync(changelogFile, 'utf8');
  // Fresh prepares fold fragments after reading Unreleased; resume already has
  // the dated section. Render both paths from the written release body.
  const releasedBody = sections(releasedChangelog).find((s) => s.version === version && !s.unreleased)?.body ?? section.body;
  if (!L) {
    rows.push(evidence('doctor --quick on the staging copy', 'skipped', 'not an org layout (no <org>/dev, <org>/dodd-core)'));
    rows.push(evidence('prod upgrade plan', 'skipped', 'not an org layout'));
    rows.push(evidence('staging smoke check', 'skipped', 'not an org layout'));
  } else {
    rows.push(doctorStaging(L));
    rows.push(prodPlan(L, releaseCommit, releasedChangelog));
    rows.push(flag('--no-smoke') ? evidence('staging smoke check', 'skipped', '--no-smoke') : await smokeStaging(L));
  }
  const evidenceRows = rows.slice(-3);
  const [doctor, prod, smoke] = evidenceRows.map((r) => r.result);
  // The pack check judges the prod core itself: what the prod plan found must not silence it.
  rows.push(await packPlan(releaseCommit, L?.prodCore));
  endTiming(`doctor ${doctor}, prod plan ${prod}, smoke ${smoke}`);
  for (const r of evidenceRows) console.log(`  ${r.check}: ${r.result}${r.detail ? ` (${r.detail.split('\n')[0]})` : ''}`);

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
    stagingCommand: L ? `node ops/scripts/staging.mjs refresh, then node ops/scripts/staging.mjs start --core <a checkout of ${STAGE}> (http://localhost:${STAGING_PORT})` : '',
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
  const failedRows = rows.filter((r) => r.result === 'failed');
  if (failedRows.length) console.log(`\n  note: ${failedRows.map((r) => r.check).join(', ')} FAILED; it is in the PR body for the review.`);
  const notChecked = notCheckedRows(rows);
  if (notChecked.length) console.log(`\n  note: NOT everything was checked: ${notChecked.join(', ')}. The PR body says why; decide before you merge.`);
  console.log(`\nRelease PR: ${url}`);
  console.log(`Next: review, test on staging, merge with a merge commit; then ${finishCommand}`);
}

/** This install's folders that may appear in outward text, as placeholders (redactLocal). */
function outwardRoots(L) {
  const roots = [[DIR, '<checkout>'], [SELF, '<core checkout>']];
  if (L) roots.push([L.org, '<org>']);
  else {
    const where = resolveOrg(DIR);
    if (!where.error) roots.push([layoutOf(where.base, undefined, { org: where.org }).org, '<org>']);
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
  const name = 'doctor --quick on the staging copy';
  if (!fs.existsSync(path.join(L.stagingWs, MARKER))) return evidence(name, 'skipped', `no staging copy at ${L.stagingWs} (node ops/scripts/staging.mjs refresh)`);
  const r = spawnSync(process.execPath, [path.join(DIR, 'ops', 'scripts', 'doctor.mjs'), '--ws', L.stagingWs, '--quick'], { cwd: DIR, encoding: 'utf8', timeout: 180_000, windowsHide: true });
  return doctorReleaseEvidence(r);
}

/** What upgrading the prod checkout to this release would do, and what would block it (read-only). */
function prodPlan(L, releaseCommit, changelogText) {
  const name = 'prod upgrade plan (read-only)';
  let prodVersion = '?';
  try {
    prodVersion = readJson(path.join(L.prodCore, 'package.json')).version;
  } catch {
    /* unreadable: '?' */
  }
  const { absent, notChecked, layout, state, blockers } = prodBlockers(L.prodCore, { release: g, releaseCommit, prodVersion });
  if (absent) return evidence(name, 'skipped', `no prod checkout at ${L.prodCore}`);
  if (notChecked) return evidence(name, 'unchecked', `${L.prodCore}: not checked: ${notChecked}`);
  const between = parseVersion(prodVersion) ? sectionsBetween(changelogText, prodVersion, version) : [];
  const withNotes = collectUpgradeNotes(between, { readFile: (v) => g.try('show', `${releaseCommit}:${releaseFile(v)}`) }).map((n) => n.version);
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
  const name = 'staging smoke check';
  if (!fs.existsSync(path.join(L.stagingWs, MARKER))) return evidence(name, 'skipped', `no staging copy at ${L.stagingWs} (node ops/scripts/staging.mjs refresh)`);
  if (!fs.existsSync(path.join(DIR, 'apps', 'control-plane', 'node_modules', 'next'))) return evidence(name, 'skipped', `no node_modules in ${DIR} (pnpm install there first)`);
  const port = STAGING_PORT;
  if (await portBusy(port)) return evidence(name, 'skipped', `port ${port} is in use (another staging dashboard?); not replaced`);
  const logFile = path.join(os.tmpdir(), `dodd-release-smoke-${version}-${process.pid}.log`);
  const fd = fs.openSync(logFile, 'w');
  const win = process.platform === 'win32';
  const child = spawn(process.execPath, [path.join(DIR, 'ops', 'scripts', 'staging.mjs'), 'start', '--core', DIR], { cwd: DIR, stdio: ['ignore', fd, fd], windowsHide: true, detached: !win });
  let exited = null;
  child.on('exit', (code) => (exited = code ?? 0));
  const results = [];
  try {
    const deadline = Date.now() + 5 * 60_000;
    for (const p of ['/status', '/api/brief']) {
      let status = null;
      while (Date.now() < deadline && exited === null) {
        try {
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
    fs.closeSync(fd);
    // A killed start leaves its serving record; drop it when it is this run's.
    const serving = path.join(L.stagingWs, SERVING_FILE);
    try {
      if (readJson(serving).pid === child.pid) fs.rmSync(serving, { force: true });
    } catch {
      /* none */
    }
  }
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
  const localTag = g.try('rev-parse', '--verify', '--quiet', `refs/tags/v${version}^{commit}`);
  if (localTag && localTag !== m.sha) fail(`tag v${version} exists and points at ${localTag.slice(0, 7)}, not the merge ${short}`);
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
  const stageFf = stageTip === m.sha ? 'level' : stageTip && isAncestor(stageTip, m.sha) ? 'ff' : 'moved';

  if (DRY) {
    step('Dry run: stopping before any change');
    console.log(`  would ${localTag ? 'reuse the tag' : 'tag'} v${version} on ${short} and push it to ${REMOTE},`);
    const plan = publishGithubRelease({ repo, version, title: `Dodd ${version}`, notes, user: account.user, dryRun: true });
    console.log(`  make the GitHub release (or edit it if it exists):\n    ${plan.command}`);
    console.log(`  with these notes:\n${notes.trimEnd().split('\n').map((l) => `    ${l}`).join('\n')}`);
    console.log(stageFf === 'level' ? `  ${stageRef} is already at ${short}.` : stageFf === 'ff' ? `  fast-forward ${stageRef} to ${short}.` : `  NOT fast-forward ${stageRef}: it has commits that ${MAIN} does not (it would say how to merge ${MAIN} into ${STAGE}).`);
    if (publishTargets().length) console.log(`  publish a history-free snapshot of v${version} to the release repo(s) (publish-release.mjs, after the tag exists).`);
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
  const ghRelease = publishGithubRelease({ repo, version, title: `Dodd ${version}`, notes, user: account.user, env: ghEnv });
  if (ghRelease.ok) console.log(`  GitHub release v${version} ${ghRelease.action === 'edit' ? 'updated (it existed)' : 'created'}, marked Latest`);
  else problems.push(`the GitHub release failed (${ghRelease.error}). Make it by hand (the notes file is kept for this):\n  ${ghRelease.command}\nIf the release exists by then, use "gh release edit" with the same arguments.`);

  // Release-only repos (release.publishRepos): a snapshot of this release. Its own script, so its failure
  // is reported like the GitHub release's and never undoes the tag.
  let snapshots = flag('--no-publish') ? 'skipped by --no-publish' : 'skipped without targets';
  if (publishTargets().length) {
    step('Publish to the release repo(s)');
    const pub = spawnSync(process.execPath, [path.join(SELF, 'ops', 'scripts', 'publish-release.mjs'), version, '--dir', DIR, '--remote', REMOTE, ...publishArgs()], { stdio: 'inherit' });
    snapshots = pub.status === 0 ? 'published' : 'failed';
    if (pub.status !== 0) problems.push(`publishing to the release repo failed (see above). The tag is not affected: rerun node ops/scripts/publish-release.mjs ${version}`);
  }

  step(`Fast-forward ${STAGE} to ${MAIN}`);
  if (stageFf === 'level') console.log(`  ${stageRef} is already at ${short}`);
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

  endTiming(`${problems.length ? 'failed' : 'completed'} (tag ${localTag ? 'reused' : 'created'}, snapshots ${snapshots})`);
  if (problems.length) {
    console.error(`\nrelease: v${version} is tagged and pushed, but:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nDone: v${version}. Update local checkouts with git pull --ff-only; prod: Update now on System > Versions and updates, or node ops/scripts/upgrade.mjs --ws <workspace> --check, then upgrade.mjs --ws <workspace>.`);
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
    notice('release.done', { version }, `Core ${version} of ${repo} is released; merges into ${STAGE} are open again.`);
  } catch (e) {
    console.log(`  note: could not remove the release lock (${e.message}): ${LOCK}`);
  }
}

function mergeMainIntoStage() {
  return `Bring ${MAIN} into ${STAGE} with a PR from ${MAIN} into ${STAGE}, merged with a merge commit (${ghAs}gh pr create --repo ${repo} --base ${STAGE} --head ${MAIN} --title "Merge ${MAIN} into ${STAGE} after ${version}"), so the next release PR has no conflict.`;
}
