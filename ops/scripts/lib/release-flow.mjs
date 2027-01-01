// The stage -> main release flow of release.mjs (docs/shipping.md, "Releasing"):
// the checks a release PR into main must pass, the merge release.mjs --finish
// tags, waiting for CI, and the evidence written into the release PR. Pure apart
// from git and gh, which take a directory or an injectable runner, so the
// selftests run them against temp repos and a stub gh.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runGh } from './gh.mjs';
import { readManifest, validateManifest } from './release-artifact.mjs';
import { folderKind, inspectArtifactFolder, readReceipt, samePath, versionInfo } from './versions.mjs';
import { ELSEWHERE } from '../../../packages/core-lib/src/lock-owner.mjs';

/** The release PR title, and the subject of the release commit on stage. */
export const RELEASE_TITLE = /^Release (\d+\.\d+\.\d+)$/;
/** The branch every change lands in, and the branch only releases reach. */
export const STAGE = 'stage';
export const MAIN = 'main';

/** git in one directory: run (throws) and try (null on failure). */
export function gitIn(dir) {
  const run = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).trim();
  const tryRun = (...a) => {
    try {
      return run(...a);
    } catch {
      return null;
    }
  };
  return { run, try: tryRun };
}

/**
 * Why a pull request into main is not a release PR, or [] when it is. Only PRs
 * whose base is main are gated: the head must be this repo's stage branch and the
 * title "Release x.y.z". The CI job release-pr runs this (release-pr-check.mjs).
 */
export function releasePrProblems({ baseRef, headRef, headRepo, repo, title }) {
  if (baseRef && baseRef !== MAIN) return [];
  const problems = [];
  if (headRef !== STAGE) problems.push(`the head branch is "${headRef ?? ''}": only ${STAGE} merges into ${MAIN}. Open the PR into ${STAGE} instead (every change lands there first; docs/shipping.md).`);
  if (repo && headRepo && headRepo.toLowerCase() !== repo.toLowerCase()) problems.push(`the head branch comes from ${headRepo}, not ${repo}`);
  if (!RELEASE_TITLE.test(String(title ?? ''))) problems.push(`the title "${title ?? ''}" is not "Release x.y.z": release PRs are opened by release.mjs <version> --prepare`);
  return problems;
}

/**
 * The merge release.mjs --finish tags: <ref> (origin/main) must be a merge commit
 * whose second parent is the stage commit "Release <version>", on <stageRef>,
 * with the same content (main takes nothing that is not on stage).
 * Returns { sha, releaseCommit, problems }.
 */
export function releaseMerge(g, { ref, stageRef, version }) {
  const line = g.try('rev-list', '--parents', '-n', '1', ref);
  if (!line) return { sha: null, releaseCommit: null, problems: [`cannot read ${ref}: fetch it first`] };
  const [sha, ...parents] = line.split(/\s+/);
  const short = sha.slice(0, 7);
  if (parents.length !== 2) {
    const subject = g.try('log', '-1', '--format=%s', sha);
    return {
      sha,
      releaseCommit: null,
      problems: [`${ref} (${short} "${subject}") is not a merge commit (${parents.length} parent${parents.length === 1 ? '' : 's'}). ` +
        `The release PR is merged with "Create a merge commit" (not squash or rebase), and only after that does --finish run.`],
    };
  }
  const rel = parents[1];
  const problems = [];
  const subject = g.try('log', '-1', '--format=%s', rel);
  if (subject !== `Release ${version}`) {
    problems.push(`the branch merged into ${ref} (${short}) ends in ${rel.slice(0, 7)} "${subject}", not "Release ${version}": merge the PR that release.mjs ${version} --prepare opened`);
  }
  let pkgVersion = null;
  try {
    pkgVersion = JSON.parse(g.try('show', `${sha}:package.json`) ?? '{}').version ?? null;
  } catch {
    pkgVersion = null;
  }
  if (pkgVersion !== version) problems.push(`package.json at ${short} says ${pkgVersion ?? 'nothing'}, not ${version}`);
  if (g.try('merge-base', '--is-ancestor', rel, stageRef) === null) problems.push(`${rel.slice(0, 7)} is not on ${stageRef}: the merged branch was not ${STAGE}`);
  if (g.try('rev-parse', `${sha}^{tree}`) !== g.try('rev-parse', `${rel}^{tree}`)) {
    problems.push(`${ref} (${short}) does not have the same content as the release commit ${rel.slice(0, 7)}: ${MAIN} had changes that are not on ${STAGE}. ` +
      `Bring them to ${STAGE} through a PR, then prepare the release again.`);
  }
  return { sha, releaseCommit: rel, problems };
}

/**
 * The open stage -> main PR that stops a --prepare of <version>: one whose title
 * is not "Release <version>" (another release is in review; preparing now would
 * add this release's commits to it). The same title is a rerun, which resumes.
 * `prs` are gh pr list rows ({ number, title, url }). Returns the row or null.
 */
export function blockingReleasePr(prs, version) {
  return (prs ?? []).find((p) => String(p?.title ?? '') !== `Release ${version}`) ?? null;
}

/** The local release lock's file name for a repo: release-<owner>-<name>.json. */
export function releaseLockName(repo) {
  return `release-${String(repo).toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}.json`;
}

/** "release 0.23.0 by session abc12345 (pid 123, phase checks, since ...)": who holds a release lock. */
export function describeReleaseLock(h) {
  if (!h) return 'nobody';
  if (h.unreadable) return `an unreadable lock file (modified ${new Date(h.mtimeMs).toISOString()})`;
  const who = h.session ? `session ${String(h.session).slice(0, 8)}` : 'a session with no id';
  return `release ${h.version ?? '?'} by ${who} (pid ${h.pid ?? '?'}${h.host ? ` on ${h.host}` : ''}, phase ${h.phase ?? '?'}, since ${h.startedAt ?? '?'})`;
}

/**
 * May a --prepare of <version> take over the release lock `holder`? (design
 * 2026-11-08-agent-coordination, section 5, "Release lock")
 *   - a live holder process (not this one) holds it, whatever the version;
 *   - a dead holder of the same version is a rerun: taken over (resume);
 *   - a dead holder of another version that stopped before its PR opened
 *     (phase checks or pushed) is stale;
 *   - one whose PR opened (phase pr-open) holds it while that PR is open, or is
 *     merged but not finished (no tag); a closed PR or a finished release frees it.
 * ctx: { alive(pid), selfPid, session, tagExists(version), prState(version) -> open | merged | closed | none | unknown }.
 * Returns { stale, why }.
 */
export function releaseLockVerdict(holder, version, ctx) {
  if (!holder) return { stale: true, why: 'no lock' };
  if (holder.unreadable) return { stale: true, why: 'the lock file is unreadable and not being written' };
  const desc = describeReleaseLock(holder);
  // The same session rerunning the same version resumes, even when Windows has
  // already handed the old run's pid to another process.
  if (holder.version === version && holder.session && ctx.session && holder.session === ctx.session) return { stale: true, why: `a rerun of ${version} by the same session` };
  if (holder.pid && holder.pid !== ctx.selfPid && ctx.alive(holder.pid)) return { stale: false, why: `${desc} is running now. If process ${holder.pid} isn't a release, and none runs ${ELSEWHERE}, it is safe to delete the lock file` };
  if (holder.version === version) return { stale: true, why: `a rerun of ${version} (its last --prepare stopped in phase ${holder.phase ?? '?'})` };
  if (holder.phase !== 'pr-open') return { stale: true, why: `${desc} stopped before its PR opened` };
  if (ctx.tagExists(holder.version)) return { stale: true, why: `release ${holder.version} is finished (tag v${holder.version})` };
  const pr = ctx.prState(holder.version);
  if (pr === 'open') return { stale: false, why: `${desc}: its PR "Release ${holder.version}" is open. Merge it and run --finish, or close it, first` };
  if (pr === 'merged') return { stale: false, why: `${desc}: its PR is merged but the release is not finished. Run release.mjs ${holder.version} --finish first` };
  if (pr === 'unknown') return { stale: false, why: `${desc}: could not read the state of its PR from GitHub` };
  return { stale: true, why: `the PR "Release ${holder.version}" was closed without a merge` };
}

/** The state of the "ci" workflow from gh run list rows: missing, running, failed or passed. */
export function ciState(runs, name = 'ci') {
  const ci = (runs ?? []).filter((r) => r.name === name);
  if (!ci.length) return 'missing';
  if (ci.some((r) => r.status !== 'completed')) return 'running';
  if (ci.some((r) => r.conclusion !== 'success')) return 'failed';
  return 'passed';
}

/** A run that is over and did not succeed. */
export const endedBadly = (run) => run.status === 'completed' && run.conclusion !== 'success';

/** Block the thread (the release scripts are sequential). */
export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
}

/**
 * Wait for the "ci" workflow on <sha> to finish. A run takes a few seconds to
 * appear after a push, so "missing" is waited for too, up to timeoutMs.
 * `merge` is for the run on the release merge: one run that ended without success is
 * "failed" at once, also while another one still goes. With merge.tested (the same
 * content already passed, releaseCommitPassed) a first run is not waited for
 * ("tested"); a rerun is, because the attempt before it may have failed.
 * Returns { state: passed | failed | tested | timeout | error, runs, error, waited }.
 */
export function waitForCi({ repo, sha, merge = null, env = process.env, timeoutMs = 45 * 60_000, intervalMs = 20_000, log = () => {}, run = runGh, sleep = sleepSync, now = Date.now }) {
  const start = now();
  let last = null;
  for (;;) {
    const r = run(['run', 'list', '--repo', repo, '--commit', sha, '--json', 'name,status,conclusion,event,url,attempt'], { env });
    if (r.status !== 0) return { state: 'error', runs: [], error: firstLine(r.stderr) || `gh exited ${r.status}`, waited: now() - start };
    let runs;
    try {
      runs = JSON.parse(r.stdout || '[]');
    } catch (e) {
      return { state: 'error', runs: [], error: `unreadable gh output (${e.message})`, waited: now() - start };
    }
    const ci = runs.filter((x) => x.name === 'ci');
    const state = merge && ci.some(endedBadly) ? 'failed' : ciState(runs);
    if (state === 'passed' || state === 'failed') return { state, runs: ci, error: null, waited: now() - start };
    if (merge?.tested && !ci.some((x) => x.attempt > 1)) return { state: 'tested', runs: ci, error: null, waited: now() - start };
    if (now() - start >= timeoutMs) return { state: 'timeout', last: state, runs: ci, error: null, waited: now() - start };
    if (state !== last) log(state === 'missing' ? `  waiting for CI to start on ${sha.slice(0, 7)}...` : `  CI is running on ${sha.slice(0, 7)}${ci[0]?.url ? ` (${ci[0].url})` : ''}; waiting...`);
    last = state;
    sleep(intervalMs);
  }
}

/**
 * Did CI already pass on the content that --finish is about to tag? The merge into
 * main has the same content as the release commit (releaseMerge refuses it otherwise),
 * so CI on the merge repeats what the release commit went through. True only when all
 * ci runs on the release commit passed, one of them for the release PR (it has the
 * jobs that run only for main, such as macOS), and its stage push ran every command.
 */
export function releaseCommitPassed({ repo, sha, commands, env, run = runGh }) {
  const r = run(['run', 'list', '--repo', repo, '--commit', sha, '--json', 'name,status,conclusion,event'], { env });
  let runs;
  try {
    runs = r.status === 0 ? JSON.parse(r.stdout || '[]') : [];
  } catch {
    return false;
  }
  return ciState(runs) === 'passed' && runs.some((x) => x.name === 'ci' && x.event === 'pull_request') &&
    passedPushChecks({ repo, branch: STAGE, sha, commands, env });
}

/**
 * One bounded attempt to confirm that a push of <sha> to <branch> (stage, or a
 * merge train's train/<n>) ran every command in passed ci.yml jobs. With
 * event 'merge_group', the same for the merge-queue run of <sha> (its branch is
 * gh-readonly-queue/<branch>/pr-...): the queue merges that exact commit into
 * <branch>, so a passed group run covers the push.
 */
export function passedPushChecks({ repo, branch, sha, commands, env, event = 'push' }) {
  // No commands would make "every command passed" true of any run.
  if (!Array.isArray(commands) || !commands.length) return false;
  const root = `repos/${repo}/actions`;
  const lookup = (endpoint) => {
    const r = runGh(['api', endpoint], { env, timeoutMs: 5_000 });
    if (r.status !== 0) return null;
    try {
      return JSON.parse(r.stdout);
    } catch {
      return null;
    }
  };
  const group = event === 'merge_group';
  const query = group ? `event=merge_group&head_sha=${sha}` : `branch=${encodeURIComponent(branch)}&event=push&head_sha=${sha}`;
  const runs = lookup(`${root}/workflows/ci.yml/runs?${query}&per_page=1`)?.workflow_runs;
  const run = Array.isArray(runs) ? runs[0] : null;
  const passed = (item) => item?.status === 'completed' && item.conclusion === 'success';
  const branchOk = group ? String(run?.head_branch).startsWith(`gh-readonly-queue/${branch}/`) : run?.head_branch === branch;
  if (!passed(run) || run.path !== '.github/workflows/ci.yml' || run.event !== event ||
      !branchOk || run.head_sha !== sha ||
      !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt)) return false;

  // ci.yml splits the commands over parallel jobs (checks, checks-scripts,
  // checks-dashboard, checks-dashboard-2, checks-dashboard-scripts), so collect the passed steps of every passed job of this
  // commit. The default page (30 jobs) holds every job ci.yml defines.
  const jobs = lookup(`${root}/runs/${run.id}/attempts/${run.run_attempt}/jobs`)?.jobs;
  if (!Array.isArray(jobs)) return false;
  const ran = jobs.filter((job) => job?.head_sha === sha && passed(job) && Array.isArray(job.steps));
  // Unnamed GitHub Actions run steps are labeled "Run <command>". If a step is
  // skipped, moved, or relabeled, fall back to the checkout's local replay.
  const steps = new Set(ran.flatMap((job) => job.steps.filter(passed).map((step) => step.name)));
  return commands.every((command) => steps.has(`Run ${command}`));
}

/**
 * The merge-train run that may stand for <sha> (docs/shipping.md, "Merge train"):
 * a train landing "Merge train/<n>: ..." whose second parent (the train head) has
 * the same tree, or a train head itself ("Merge #<pr> (...) into train/<n>").
 * Returns { branch, sha } or null. The subject only names the branch to look up;
 * passedPushChecks then needs a passed full run of that exact commit, and the tree
 * check means it tested the same content.
 */
export function trainCandidate(g, sha) {
  const subject = g.try('log', '-1', '--format=%s', sha) ?? '';
  const landing = /^Merge train\/([A-Za-z0-9][A-Za-z0-9._-]*): /.exec(subject);
  if (landing) {
    const head = g.try('rev-parse', '--verify', '--quiet', `${sha}^2`);
    if (!head || g.try('rev-parse', `${sha}^{tree}`) !== g.try('rev-parse', `${head}^{tree}`)) return null;
    return { branch: `train/${landing[1]}`, sha: head };
  }
  const member = / into train\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(subject);
  return member ? { branch: `train/${member[1]}`, sha } : null;
}

/**
 * The passed full run that covers <sha>: its own stage push, else the merge
 * train it landed from, else the merge-queue run of the same commit (the queue
 * fast-forwards stage to the group commit it tested). Returns { branch, sha } of
 * the run (plus event: 'merge_group' for a queue run), or null.
 */
export function reusablePushRun({ g, repo, sha, commands, env, stage = true }) {
  if (stage && passedPushChecks({ repo, branch: STAGE, sha, commands, env })) return { branch: STAGE, sha };
  const train = trainCandidate(g, sha);
  if (train && passedPushChecks({ repo, branch: train.branch, sha: train.sha, commands, env })) return train;
  if (passedPushChecks({ repo, branch: STAGE, sha, commands, env, event: 'merge_group' })) return { branch: STAGE, sha, event: 'merge_group' };
  return null;
}

/**
 * What an installed core or pack folder is, for the release checks (read-only). A downloaded
 * release has no .git, so it is judged by its manifest and install receipt, never by git.
 * The kind is one of:
 *   - git: { dirty }, a checkout or worktree git can read, with its uncommitted changes;
 *   - downloaded: { commit, version, changed }, `changed` being how it differs from its manifest;
 *   - absent: nothing is there;
 *   - plain: a folder with neither .git nor a release manifest;
 *   - unreadable: a damaged checkout or download, or a link that leads nowhere.
 * plain and unreadable carry `why`, which names no path: it goes into the release PR.
 */
export function installedFolder(dir) {
  const unreadable = (why) => ({ kind: 'unreadable', why });
  try {
    if (!fs.existsSync(dir)) {
      if (!fs.lstatSync(dir, { throwIfNoEntry: false })) return { kind: 'absent' };
      // A link into a folder that may not be read leads somewhere.
      try { fs.statSync(dir); } catch (e) { if (e.code !== 'ENOENT') return unreadable(`it may not be read (${e.code})`); }
      return unreadable('it is a link that leads nowhere');
    }
    if (fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false })) {
      const g = gitIn(dir);
      // With a broken .git, git answers for a repository around the folder.
      const top = g.try('rev-parse', '--show-toplevel');
      const ok = top && samePath(top, dir) && g.try('rev-parse', '--verify', '--quiet', 'HEAD');
      // A cut or forbidden index fails only here: that is no list of changes, not an empty one.
      // --no-optional-locks: a plain status writes the index, and this is read-only.
      const status = ok ? g.try('--no-optional-locks', 'status', '--porcelain') : null;
      return status === null ? unreadable('git cannot read its .git') : { kind: 'git', dirty: status.split('\n').filter(Boolean) };
    }
    let kind;
    try {
      kind = folderKind(dir);
    } catch (e) {
      if (e.code !== 'incomplete') throw e;
      return unreadable('an unfinished download: the release manifest or the install receipt is missing');
    }
    if (!kind) return { kind: 'plain', why: 'it has no .git and no release manifest' };
    let manifest;
    try {
      manifest = readManifest(dir);
    } catch {
      return unreadable('its release manifest cannot be read');
    }
    if (validateManifest(manifest).length) return unreadable('its release manifest is not valid');
    const receipt = readReceipt(dir);
    if (!receipt) return unreadable('its install receipt cannot be read');
    // Without the digest an edited manifest would pass.
    if (!/^[0-9a-f]{64}$/.test(receipt.manifestSha256 ?? '')) return unreadable('its install receipt has no manifest digest');
    return { kind: 'downloaded', commit: manifest.commit, version: manifest.version, changed: inspectArtifactFolder(dir).problems };
  } catch (e) {
    return unreadable(`it cannot be inspected (${e.code ?? e.name})`);
  }
}

/**
 * What would keep the prod core checkout at `dir` from taking a release (read-only).
 * `release` is a gitIn() of the release checkout, `releaseCommit` the release commit,
 * `prodVersion` the version in the prod checkout's package.json.
 *
 * A single checkout must be on main: upgrade.mjs fast-forwards it. In the versions
 * layout (lib/versions.mjs) the prod path is a junction to versions/<name>@<version>,
 * a worktree detached at v<version>: that is its normal state, so there HEAD must sit
 * exactly on the tag v<prodVersion> instead. Either way uncommitted changes and a HEAD
 * the release does not contain block it. A downloaded release (no .git) must match its
 * manifest, sit in the versions layout and be built from the tag v<prodVersion>.
 * Returns { layout: 'versions' | 'single', state, blockers }, or { notChecked: why } for a
 * folder that neither git nor a manifest can vouch for, or { absent: true }.
 */
export function prodBlockers(dir, { release, releaseCommit, prodVersion }) {
  const installed = installedFolder(dir);
  if (installed.kind === 'absent') return { absent: true, blockers: [] };
  if (installed.why) return { notChecked: installed.why, blockers: [] };
  const blockers = [];
  const folder = versionInfo(dir);
  const layout = folder && !folder.legacy ? 'versions' : 'single';
  const tag = `v${prodVersion}`;
  let head;
  let state;
  if (installed.kind === 'downloaded') {
    head = installed.commit;
    state = `downloaded release ${installed.version}`;
    if (installed.changed.length) blockers.push(`${installed.changed.length} difference(s) from its downloaded release`);
    if (layout !== 'versions') blockers.push('a downloaded release outside the versions layout, where an update cannot install');
    if (installed.version !== prodVersion || (layout === 'versions' && folder.version !== installed.version)) {
      blockers.push(`its manifest says ${installed.version}, its folder or package.json another version`);
    } else if (release.try('rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`) !== head) {
      blockers.push(`its release is built from ${head.slice(0, 7)}, not from the tag ${tag}`);
    }
  } else {
    const pg = gitIn(dir);
    if (installed.dirty.length) blockers.push(`${installed.dirty.length} uncommitted change(s)`);
    const branch = pg.try('branch', '--show-current');
    head = pg.try('rev-parse', 'HEAD');
    state = branch ? `on ${branch}` : 'detached';
    if (layout === 'versions') {
      // Peeled: release tags are annotated, so the tag object itself is not HEAD.
      const tagCommit = pg.try('rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`);
      if (branch) blockers.push(`a release folder on branch ${branch}, not detached at ${tag}`);
      else if (!head || tagCommit !== head) blockers.push(`a release folder whose HEAD ${head ? head.slice(0, 7) : '?'} is not at ${tag}${tagCommit ? '' : ` (no tag ${tag})`}`);
      else state = `detached at ${tag}`;
    } else if (branch !== MAIN) blockers.push(`on ${branch ? `branch ${branch}` : 'a detached HEAD'}, not ${MAIN}`);
  }
  if (head && release.try('cat-file', '-e', `${head}^{commit}`) === null) blockers.push(`its HEAD ${head.slice(0, 7)} is not in this repo (local commits there?)`);
  else if (head && release.try('merge-base', '--is-ancestor', head, releaseCommit) === null) blockers.push(`its HEAD ${head.slice(0, 7)} is not contained in the release, so it cannot fast-forward`);
  return { layout, state, blockers };
}

/** The checks of the install: the name that --accept-skipped takes, and the name in the evidence. */
export const INSTALL_CHECKS = {
  doctor: 'doctor --quick on the staging copy',
  'upgrade-plan': 'prod upgrade plan (read-only)',
  smoke: 'staging smoke check',
  packs: 'pack compatibility',
};

/**
 * One evidence row: { check, result: ok | failed | skipped | not run | info | unchecked, detail }.
 * skipped: there is nothing to check. not run: there is, and the check did not start. unchecked: it
 * started, and could not check it. A row that failed for one part and could not check another also
 * carries `unchecked: true`.
 */
export const evidence = (check, result, detail = '') => ({ check, result, detail: String(detail ?? '').trim() });

/** Format Doctor evidence before Markdown escaping or the outward scan. */
export function doctorReleaseEvidence(result) {
  const lines = `${result.stdout ?? ''}${result.stderr ?? ''}`.split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const summary = lines.filter((line) => /\d+ failed, \d+ warning/.test(line)).pop() ?? lines.at(-1) ?? '';
  const fails = lines.filter((line) => /^FAIL\b/.test(line)).slice(0, 6);
  // Without its summary line Doctor did not get to its end: that is no result.
  if (!/\d+ failed, \d+ warning/.test(summary)) return evidence(INSTALL_CHECKS.doctor, 'unchecked', `doctor stopped before its end (exit ${result.status ?? 'none'}): ${summary}`);
  // A nonzero Doctor exit on the staging copy is informational for the release reviewer.
  return evidence(INSTALL_CHECKS.doctor, result.status === 0 ? 'ok' : 'info', [`exit ${result.status ?? 'none'}: ${summary}`, ...fails].join('\n'));
}

const MARK = { ok: 'ok', failed: 'FAILED', skipped: 'skipped', 'not run': 'NOT RUN', info: 'info', unchecked: 'NOT CHECKED' };

/** The names of the checks that did not check everything they should have. */
export const notCheckedRows = (rows) => rows.filter((r) => r.result === 'unchecked' || r.unchecked).map((r) => r.check);

/** The checks of the install that gave no full answer: [{ id, check, why }]. --finish wants each one named. */
export const skippedChecks = (rows) => Object.entries(INSTALL_CHECKS).flatMap(([id, check]) => {
  const row = rows.find((r) => r.check === check && (r.result === 'not run' || r.result === 'unchecked' || r.unchecked));
  return row ? [{ id, check, why: row.detail.replace(/\s*\r?\n\s*/g, '; ') }] : [];
});

// Read by --finish from the top of the release PR. A text without it is from an older release.mjs.
const SKIPPED_LINE = /^<!-- release checks skipped: ([a-z, -]+) -->\r?$/m;

/** The top of the release PR: the checks of the install that gave no full answer, for people and for --finish. */
function skippedBlock(rows, version) {
  const skipped = skippedChecks(rows);
  const ids = skipped.map((s) => s.id).join(',');
  const line = `<!-- release checks skipped: ${ids || 'none'} -->`;
  if (!ids) return [line, ''];
  return [
    line,
    `**${skipped.length} of the ${Object.keys(INSTALL_CHECKS).length} checks of the install did not run to the end:**`,
    '',
    ...skipped.map((s) => `- **${s.id}**, ${s.check}: \`${s.why.replaceAll('`', "'")}\``),
    '',
    `Check that by hand before you merge, or prepare again. \`release.mjs ${version} --finish\` refuses unless you add \`--accept-skipped ${ids}\`.`,
    '',
  ];
}

/**
 * The checks that a release PR's text says were skipped: names from INSTALL_CHECKS, [] for none, or null
 * when the text does not say. Only the part above the evidence counts: commits and notes below may quote the line.
 */
export function skippedInBody(body) {
  const found = SKIPPED_LINE.exec(String(body ?? '').split(/^## /m)[0])?.[1];
  if (!found) return null;
  const ids = found.split(',').map((s) => s.trim());
  if (ids.length === 1 && ids[0] === 'none') return [];
  return ids.every((id) => Object.hasOwn(INSTALL_CHECKS, id)) ? ids : null;
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

/**
 * The body of the release PR stage -> main: what is in it, the evidence, and the
 * checklist for the reviewer. The command uses the operator's local account settings.
 */
export function releasePrBody({ version, releaseCommit, rows, commits = [], notes = '', changelog = '', releaseNotes = '', stagingCommand = '' }) {
  const found = rows.filter((r) => r.result === 'failed' || r.result === 'info').map((r) => r.check);
  const lines = [
    ...skippedBlock(rows, version),
    `Release ${version}: merges \`${STAGE}\` (${String(releaseCommit).slice(0, 7)}, "Release ${version}") into \`${MAIN}\`.`,
    'Opened by `release.mjs --prepare`; docs/shipping.md, "Releasing", has the flow.',
    '',
    ...(notCheckedRows(rows).length ? [`**Not everything was checked: ${notCheckedRows(rows).join(', ')}.** The evidence below says why; decide before you merge.`, ''] : []),
    ...(found.length ? [`**Look at these results before you merge: ${found.join(', ')}.**`, ''] : []),
    '## Evidence',
    '',
    '| Check | Result | Detail |',
    '| --- | --- | --- |',
    ...rows.map((r) => `| ${cell(r.check)} | ${MARK[r.result] ?? cell(r.result)} | ${cell(r.detail)} |`),
    '',
  ];
  if (commits.length) lines.push(`## Changes since the last release (${commits.length})`, '', ...commits.map((c) => `- ${c}`), '');
  if (notes) lines.push('## Upgrade notes', '', notes.trim(), '');
  if (releaseNotes) {
    lines.push('<details><summary>GitHub release notes (preview: <code>--finish</code> publishes these, with this PR\'s number added as the release PR)</summary>', '', releaseNotes.trim(), '', '</details>', '');
  }
  if (changelog) lines.push('<details><summary>Changelog section</summary>', '', changelog.trim(), '', '</details>', '');
  lines.push(
    '## Checklist for the reviewer',
    '',
    '- [ ] Review the diff (`main...stage`) and the evidence above.',
    `- [ ] Test it on staging${stagingCommand ? `: \`${stagingCommand}\`` : ''}, then the pages and jobs this release touches.`,
    `- [ ] Hold merges into \`${STAGE}\` until this PR is merged and \`--finish\` ran: a merge into \`${STAGE}\` now adds unreviewed commits to this PR (and \`--finish\` then refuses, or cannot fast-forward \`${STAGE}\`).`,
    '- [ ] Approve, then merge with **Create a merge commit** (not squash or rebase: `main` keeps the reviewed commits, and `--finish` checks for the merge).',
    `- [ ] After the merge: \`node ops/scripts/release.mjs ${version} --finish\` (tags the merge, makes a draft of the GitHub release, fast-forwards \`${STAGE}\` to \`${MAIN}\`, and waits until the files are built and the release is published). See the account selection instructions in docs/shipping.md if you need a local override.`,
  );
  return `${lines.join('\n')}\n`;
}

function firstLine(s) {
  return String(s ?? '').trim().split('\n')[0];
}
