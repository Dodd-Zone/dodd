// The GitHub side of release.mjs: which gh account it runs as, the draft of the GitHub
// release it makes for a pushed tag, and the wait until .github/workflows/release-artifacts.yml
// has filled and published that draft. docs/shipping.md, "Releasing", has the rules.
//
// Account, in this order (the first that applies wins):
//   1. --gh-user <login>: that account's token, whatever the environment says.
//   2. DODD_GH_ACCOUNTS (docs/configuration.md) mapping the origin's owner to a login.
//   3. GH_TOKEN already in the environment.
//   4. gh's active account.
// 1 and 2 fail closed: when `gh auth token --user <login>` gives no token the
// release stops before it changes anything, never falling back to the active
// account. The token is passed in the environment and never printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseGhAccounts } from '../../../packages/core-lib/src/gh-accounts.mjs';
import { runGh } from './gh.mjs';
import { sleepSync } from './release-flow.mjs';

/** The workflow that a release tag starts: it builds the files and publishes the draft. */
export const RELEASE_WORKFLOW_FILE = 'release-artifacts.yml';

/** The login release.mjs must run gh as, and why: { user, source } or { user: null, source }. */
export function releaseGhAccount({ flagUser, repo, env = process.env }) {
  const flag = String(flagUser ?? '').trim();
  if (flag) return { user: flag, source: '--gh-user' };
  const owner = String(repo ?? '').split('/')[0].toLowerCase();
  const mapped = owner ? parseGhAccounts(env.DODD_GH_ACCOUNTS).get(owner) : undefined;
  if (mapped && !env.GH_TOKEN) return { user: mapped, source: `DODD_GH_ACCOUNTS (${owner}=${mapped})` };
  if (env.GH_TOKEN) return { user: null, source: 'GH_TOKEN from the environment' };
  return { user: null, source: "gh's active account" };
}

/**
 * The environment every gh call of the release runs with. For a named user:
 * env plus that user's GH_TOKEN (GITHUB_TOKEN dropped), or an Error naming the
 * user, never the token. `run` is runGh (tests pass a stub through DODD_GH_BIN).
 */
export function releaseGhEnv(user, env = process.env, run = runGh) {
  if (!user) return env;
  const clean = { ...env };
  delete clean.GH_TOKEN;
  delete clean.GITHUB_TOKEN;
  delete clean.DODD_GH_ACCOUNTS; // the lookup itself must not be re-routed
  const r = run(['auth', 'token', '--user', user], { env: clean });
  const token = r.status === 0 ? r.stdout.trim() : '';
  if (!token || /\s/.test(token)) {
    throw new Error(`gh has no token for the account '${user}' on this machine (gh auth token --user ${user} failed). ` +
      'Sign it in with `gh auth login` (check with `gh auth status`), or pass another --gh-user. Nothing was changed.');
  }
  return { ...clean, GH_TOKEN: token };
}

/**
 * The gh arguments that create the draft for v<version>, or edit it when it exists. Never
 * --latest or --draft=false: publishing is the workflow's last step.
 */
export function ghReleaseArgs({ action, repo, version, title, notesFile }) {
  const tag = `v${version}`;
  return action === 'edit'
    ? ['release', 'edit', tag, '--repo', repo, '--verify-tag', '--title', title, '--notes-file', notesFile]
    : ['release', 'create', tag, '--repo', repo, '--verify-tag', '--draft', '--title', title, '--notes-file', notesFile];
}

// Double quotes keep a Windows path's backslashes as they are (bash and PowerShell).
const quote = (a) => (/^[\w./:@=-]+$/.test(a) ? a : `"${String(a).replace(/(["$`])/g, '\\$1')}"`);

/** The command to rerun by hand, with the token as a lookup, never its value. */
export function rerunCommand(args, user) {
  return `${user ? `GH_TOKEN=$(gh auth token --user ${user}) ` : ''}gh ${args.map(quote).join(' ')}`;
}

/**
 * Make the draft of the GitHub release for an already pushed tag. Creates it, or edits it when
 * it exists (a rerun is safe). A release that is published already is left as it is
 * (action 'published'). The notes go through a temp file, removed on
 * success and kept on failure so the printed command still works.
 * dryRun: no gh call, only the plan.
 * Returns { ok, action, args, command, notesFile, error }.
 */
export function draftGithubRelease({ repo, version, title, notes, user = null, env = process.env, dryRun = false, run = runGh }) {
  if (dryRun) {
    const args = ghReleaseArgs({ action: 'create', repo, version, title, notesFile: '<the release notes>' });
    return { ok: true, action: 'plan', args, command: rerunCommand(args, user), notesFile: null, error: null };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-release-notes-'));
  const notesFile = path.join(dir, `v${version}.md`);
  fs.writeFileSync(notesFile, `${String(notes ?? '').trim()}\n`);
  const done = (res) => {
    if (res.ok) fs.rmSync(dir, { recursive: true, force: true });
    return { ...res, notesFile: res.ok ? null : notesFile };
  };
  const view = run(['release', 'view', `v${version}`, '--repo', repo, '--json', 'tagName,isDraft'], { env });
  let action;
  if (view.status === 0) {
    if (parsed(view.stdout)?.isDraft === false) return done({ ok: true, action: 'published', args: [], command: '', error: null });
    action = 'edit';
  }
  else if (/release not found/i.test(view.stderr)) action = 'create';
  else {
    const args = ghReleaseArgs({ action: 'create', repo, version, title, notesFile });
    return done({ ok: false, action: 'view', args, command: rerunCommand(args, user), error: firstLine(view.stderr) || `gh exited ${view.status}` });
  }
  const args = ghReleaseArgs({ action, repo, version, title, notesFile });
  const r = run(args, { env });
  if (r.status === 0) return done({ ok: true, action, args, command: rerunCommand(args, user), error: null });
  return done({ ok: false, action, args, command: rerunCommand(args, user), error: firstLine(r.stderr) || `gh exited ${r.status}` });
}

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const isRed = (job) => ['failure', 'cancelled', 'timed_out'].includes(job.state);

/**
 * Whether a run of the release workflow publishes with files for Macs: 'with', 'without' or 'unknown'.
 * `jobs`: all jobs of the run as gh lists them, the skipped ones too. A tag's push always has them. By
 * hand GitHub does not say what was chosen, only which jobs the run has: the Mac jobs carry their
 * system's name once they are part of the run; left out, `mac` stays one skipped job beside the builds.
 * A run that stopped before its jobs were settled tells nothing.
 */
function macsOfRun(run, jobs) {
  if (run.event === 'push') return 'with';
  if (jobs.some((j) => /^mac \(darwin-[a-z0-9]+\)$/.test(j.name))) return 'with';
  const left = jobs.some((j) => /^mac( \(\$\{\{[^}]*\}\}\))?$/.test(j.name) && j.conclusion === 'skipped');
  const tagged = jobs.some((j) => j.name === 'tag' && j.conclusion === 'success');
  const built = jobs.some((j) => /^build \((win32|linux)-[a-z0-9]+\)$/.test(j.name));
  return left && tagged && built ? 'without' : 'unknown';
}

/**
 * Wait until the release workflow has published v<version>.
 * Returns { state, url, run, jobs, mac, error }:
 *   published  the release is out with its files; `mac`: it has files for Macs
 *   bare       it is public without files (an older release.mjs made it)
 *   failed     every run for the tag has ended and the release is still a draft; `jobs`: the red ones
 *   stuck      a run still goes, but a job of it is red, so it can't publish any more; `jobs` as for timeout.
 *              Said as soon as nothing of it runs, only waits: a Mac can wait for a day
 *   timeout    a run still goes; `jobs`: those that have not passed yet
 *   ending     the time is up while a run is closing: all of it that has not passed is red
 *   norun      no run started within `startMs`
 *   nodraft    the tag has no release and no draft, `tries` times in a row (a new one can take a moment to show)
 *   error      gh failed `tries` times in a row
 * `red`, with stuck, timeout and ending: a newer run that has ended red, as { run, jobs }, else null.
 * `others`, with the same: the other runs that still go. Every run given back has `macs` (macsOfRun).
 * The runs are read before the release: a run that ended has published by then, or never will.
 */
export function waitForRelease({ repo, version, env = process.env, timeoutMs = 60 * 60_000, startMs = 5 * 60_000, intervalMs = 20_000, tries = 5, log = () => {}, run = runGh, sleep = sleepSync, now = Date.now }) {
  const tag = `v${version}`;
  const start = now();
  let errors = 0;
  let absent = 0;
  let said = null;
  let ended = false;
  const ask = (args) => {
    const r = run(args, { env });
    const value = r.status === 0 ? parsed(r.stdout) : null;
    return { value, error: value ? null : firstLine(r.stderr) || (r.status === 0 ? 'unreadable gh output' : `gh exited ${r.status}`) };
  };
  // A run, what it publishes, and those of its jobs that have not passed.
  const look = (one) => {
    const all = ask(['run', 'view', String(one.databaseId), '--repo', repo, '--json', 'jobs']).value?.jobs ?? [];
    const jobs = all.filter((j) => !(j.status === 'completed' && ['success', 'skipped', 'neutral'].includes(j.conclusion)))
      .map((j) => ({ name: j.name, state: j.status === 'completed' ? j.conclusion : j.status }));
    return { run: { ...one, macs: macsOfRun(one, all) }, jobs };
  };
  // Said while it waits, too: a run without the Macs may publish before the time is up.
  const macsNote = ({ run: r }) => ({
    with: '',
    without: `\n  CAREFUL: ${r.url} was started without the Mac: it can publish a release without files for Macs, and that can't be undone. To stop it, cancel that run there`,
    unknown: `\n  CAREFUL: GitHub does not tell (yet) whether ${r.url} was started without the Mac. If it was, the release has no files for Macs, and that can't be undone. To stop it, cancel that run there`,
  })[r.macs];
  for (;;) {
    const listed = ask(['run', 'list', '--repo', repo, '--workflow', RELEASE_WORKFLOW_FILE, '--branch', tag, '--json', 'databaseId,status,conclusion,event,headBranch,url']);
    const rel = ask(['release', 'view', tag, '--repo', repo, '--json', 'isDraft,url,assets']);
    const missing = /release not found/i.test(rel.error ?? '');
    const error = listed.error ?? (missing ? null : rel.error);
    const names = (rel.value?.assets ?? []).map((a) => a.name);
    const base = { url: rel.value?.url ?? null, run: null, jobs: [], mac: names.some((n) => /-darwin-[a-z0-9]+\.tar\.gz$/.test(n)), error: null };
    if (rel.value && !rel.value.isDraft) return { ...base, state: names.includes('SHA256SUMS') ? 'published' : 'bare' };
    errors = error ? errors + 1 : 0;
    if (errors >= tries) return { ...base, state: 'error', error };
    absent = missing ? absent + 1 : 0;
    if (absent >= tries) return { ...base, state: 'nodraft' };
    if (!error && !missing) {
      // The tag's own runs, newest first. One by hand on a branch is a dry run.
      const runs = listed.value.filter((r) => r.headBranch === tag && ['push', 'workflow_dispatch'].includes(r.event)).sort((a, b) => b.databaseId - a.databaseId);
      const going = runs.find((r) => r.status !== 'completed');
      const waited = now() - start;
      let live = [];
      // A run that passed a moment ago may not show in the release yet: look once more.
      const lookAgain = runs.length && !going && runs[0].conclusion === 'success' && !ended;
      ended = runs.length > 0 && !going;
      if (ended && !lookAgain) return { ...base, state: 'failed', ...look(runs[0]) };
      if (going) {
        live = runs.filter((r) => r.status !== 'completed').map(look);
        const { run: seen, jobs } = live[0];
        const dead = jobs.some(isRed);
        const onlyWaits = live.length === 1 && !jobs.some((j) => j.state === 'in_progress') && !jobs.every(isRed);
        if ((dead && onlyWaits) || waited >= timeoutMs) {
          const red = runs[0].status === 'completed' && runs[0].conclusion !== 'success' ? look(runs[0]) : null;
          const others = live.slice(1).map((l) => l.run);
          const state = !dead ? 'timeout' : jobs.every(isRed) ? 'ending' : 'stuck';
          return { ...base, state, run: seen, jobs, red, others };
        }
      }
      if (!runs.length && waited >= Math.min(startMs, timeoutMs)) return { ...base, state: 'norun' };
      const line = lookAgain ? said : going ? `  ${RELEASE_WORKFLOW_FILE} builds and tests the files (${going.url}); waiting...${live.map(macsNote).join('')}` : `  waiting for ${RELEASE_WORKFLOW_FILE} to start on ${tag}...`;
      if (line !== said) log(line);
      said = line;
    } else if (error && now() - start >= timeoutMs) return { ...base, state: 'error', error };
    sleep(intervalMs);
  }
}

/**
 * What stands on GitHub after waitForRelease gave up, and how to go on: the lines to print.
 * `resume`: the release.mjs command that goes on; `gh`: how gh is called (with the account's token).
 */
export function releaseStandLines({ result, repo, version, commit, resume, gh = 'gh' }) {
  const tag = `v${version}`;
  const { state, run, jobs, red, others = [] } = result;
  const on = `--repo ${repo}`;
  const byHand = (what) => `${gh} workflow run ${RELEASE_WORKFLOW_FILE} ${on} --ref ${tag} -f "what=${what}"`;
  const textOf = (list) => list.map((j) => `${j.name}: ${j.state}`).join(', ');
  const jobText = textOf(jobs);
  // What goes behind every line that lets a run publish.
  const macsOf = (r) => r.macs ?? (r.event === 'push' ? 'with' : 'unknown');
  const final = "the release then has no files for Macs, and that can't be undone";
  const warning = (r) => ({
    with: '',
    without: `. CAREFUL: that run was started without the Mac: ${final}`,
    unknown: `. CAREFUL: GitHub does not tell whether that run was started without the Mac. If it was, ${final}`,
  })[macsOf(r)];
  // A run that still goes and may publish without the Macs can be first: a new or a waiting run then changes nothing.
  const early = [...(state === 'timeout' ? [run] : []), ...others].filter(warning);
  const first = early.length ? '. CAREFUL: end the runs named above first, or one of them can publish before this one' : '';
  const withMacs = `  - to publish with the files for Macs for certain, start a new run${early.length ? ' when those have ended' : state === 'stuck' ? ' when that one has ended' : ''}: ${byHand('publish')}`;
  // A run that was cancelled was ended on purpose, or by GitHub: it is not offered again beside one that goes.
  const again = red && red.run.conclusion !== 'cancelled' ? red : null;
  const isMac = (j) => /^mac\b/.test(j.name);
  // The files are built; only the last job stopped, for example because there was no draft yet.
  const lastOnly = jobs.length > 0 && jobs.every((j) => j.name === 'publish');
  const macOnly = jobs.length > 0 && jobs.every((j) => isMac(j) || ['sums', 'publish'].includes(j.name)) && jobs.some(isMac);
  if (state === 'bare') {
    return [
      `${tag} is PUBLIC, but without its files. What stands:`,
      `  - the tag ${tag} on ${commit.slice(0, 7)}`,
      `  - the release ${result.url}: an install finds nothing to download there`,
      'How to go on: make it a draft again, then start the build by hand:',
      `  ${gh} release edit ${tag} ${on} --draft=true`,
      `  ${byHand('publish')}`,
      `Then run this again: ${resume}`,
    ];
  }
  const lines = [
    `${tag} is NOT published. What stands:`,
    `  - the tag ${tag} on ${commit.slice(0, 7)}, pushed`,
    state === 'nodraft' ? '  - no draft of the GitHub release' : `  - the release as a draft, which only maintainers see${result.url ? `: ${result.url}` : ''}`,
  ];
  if (state === 'failed') lines.push(`  - the run ${run.url} ended ${run.conclusion === 'success' ? 'without publishing (a dry run?)' : `red${jobText ? `: ${jobText}` : ''}`}`);
  if (state === 'timeout' || state === 'stuck') lines.push(`  - the run ${run.url} still goes${state === 'stuck' ? ", but it can't publish any more" : ''}${jobText ? `: ${jobText}` : ''}`);
  if (state === 'ending') lines.push(`  - the run ${run.url} still goes, but it is ending and can't publish any more${jobText ? `: ${jobText}` : ''}`);
  if (red) lines.push(`  - the newer run ${red.run.url} ${again ? 'ended red' : 'was cancelled, so it is not offered again'}${red.jobs.length ? `: ${textOf(red.jobs)}` : ''}`);
  for (const other of others) if (warning(other)) lines.push(`  - the run ${other.url} still goes too${warning(other)}`);
  if (state === 'norun') lines.push(`  - no run of ${RELEASE_WORKFLOW_FILE} for the tag`);
  if (state === 'error') lines.push(`  - the build: not known, gh did not answer (${result.error})`);
  lines.push('How to go on:');
  if (early.length) {
    lines.push('  - FIRST, to keep the files for Macs: end every run that still goes and may publish without them. What it publishes stays for good:');
    lines.push(...early.map((r) => `      ${gh} run cancel ${r.databaseId} ${on}`));
  }
  // Whoever does the first thing that stands here keeps the files for Macs: what may publish without them comes last.
  const last = [];
  const onlyIf = '  - or, without files for Macs:';
  if (again) {
    const repeat = `repeat the red jobs of the newer run: ${gh} run rerun ${again.run.databaseId} --failed ${on}`;
    if (warning(again.run)) last.push(`${onlyIf} ${repeat}${warning(again.run)}`);
    else lines.push(`  - ${repeat}${first}`);
  }
  if (state === 'timeout') {
    const waits = `${red ? 'the run that still goes' : 'the run'} publishes the release by itself when all of its jobs have passed`;
    if (warning(run)) last.push(`${onlyIf} end nothing and wait: ${waits}${warning(run)}`);
    else lines.push(`  - ${again && !warning(again.run) ? 'or wait' : 'wait'}: ${waits}${first}`);
  }
  if (state === 'ending') lines.push('  - give it a moment to end: the next look says what can be repeated');
  if (state === 'stuck') {
    lines.push(`  - end the run, because only the jobs of an ended run can be repeated: ${gh} run cancel ${run.databaseId} ${on}`);
    if (warning(run)) lines.push(withMacs);
    if (warning(run)) last.push(`${onlyIf} when it has ended, repeat them: ${gh} run rerun ${run.databaseId} --failed ${on}${warning(run)}`);
    else lines.push(`    When it has ended, repeat them: ${gh} run rerun ${run.databaseId} --failed ${on}${first}`);
    if (!macOnly) lines.push(`  - the code is at fault: end the run, delete the draft (${gh} release delete ${tag} ${on}) and release the next patch: this version can't be repaired, since tags never move`);
  }
  if (state === 'failed' && run.conclusion !== 'success') {
    const repeat = `${lastOnly ? 'the files are built, only the last step stopped' : 'the runner or the network was at fault'}: repeat the red jobs: ${gh} run rerun ${run.databaseId} --failed ${on}`;
    if (warning(run)) lines.push(withMacs);
    if (warning(run)) last.push(`${onlyIf} ${repeat}${warning(run)}`);
    else lines.push(`  - ${repeat}`);
    if (!warning(run)) lines.push(`  - if the run is older than 7 days, its files are gone: build all again: ${byHand('publish')}`);
    if (!macOnly && !lastOnly) lines.push(`  - the code is at fault: this version can't be repaired, since tags never move. Delete the draft (${gh} release delete ${tag} ${on}) and release the next patch`);
  } else if (state === 'norun' || state === 'failed') lines.push(`  - start the build by hand: ${byHand('publish')}`);
  if (last.length && !lines.includes(withMacs)) lines.push(withMacs);
  lines.push(...last);
  if (macOnly && !again && !early.length && state !== 'ending') lines.push(`  - without the Mac: ${byHand('publish without Mac')}  (${final}; its text says so)`);
  else if (macOnly && !again && early.length && state !== 'ending') lines.push('  - without the Mac: not offered now, as a run named above still goes and may publish without the files for Macs. When it has ended, run this again: it says then how to go on');
  lines.push(`  Then run this again; it goes on from here: ${resume}`);
  return lines;
}

function firstLine(s) {
  return String(s ?? '').trim().split('\n')[0];
}
